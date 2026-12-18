/***
 * Clash Verge Rev / Mihomo Party / OpenClash 优化脚本
 * 优化点：
 * 1. 彻底移除 DNS 层 fallback 与 fallback-filter
 *    （策略组"默认节点"的 fallback 类型保留）
 * 2. 修复 telegram_ip_mrs 导致的 DNS 泄漏 (追加 no-resolve)
 * 3. 优化 Fake-IP 性能
 * 4. AdGuard Home 联动与加密 DoH 备路
 * 5. 国家/地区从 countries.dev 在线获取，Sub-Store 持久化缓存
 * 6. 国家地区分组采用 ISO 两位代码 + 中文名称
 * 7. 根据 ISO 代码生成国旗 Emoji 匹配；国家分组图标使用 Koolson/Qure IconSet（Color 主题）
 * 8. 家宽住宅独立测速，排在默认节点之后、广告过滤之前
 * 9. 备用节点动态聚合所有国家/地区测速组
 */

function stringToArray(val) {
  if (Array.isArray(val)) return val
  if (typeof val !== 'string') return []
  return val
    .split(';')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

// 订阅 URL 校验（唯一入口，前置统计与 Provider 创建共用，大小写一致）
const isValidHttpUrl = (value) =>
  typeof value === 'string' && /^https?:\/\//i.test(value.trim())

// ==========================================
// ⚙️ 1. 静态与核心配置区域
// ==========================================

const _skipIps =
  '10.0.0.0/8;100.64.0.0/10;127.0.0.0/8;169.254.0.0/16;172.16.0.0/12;192.168.0.0/16;198.18.0.0/16;FC00::/7;FE80::/10;::/128;::1/128;FF00::/8'

/**
 * 多订阅聚合配置
 */
const _proxyProviders = {
  P1: {
    type: 'http',
    url: '聚合订阅链接1',
    interval: 86400,
    override: {
      'additional-prefix': 'P1 | '
    }
  },

  P2: {
    type: 'http',
    url: '聚合订阅链接2',
    interval: 86400,
    override: {
      'additional-prefix': 'P2 | '
    }
  },
}

// DNS 配置
const _chinaDohDns =
  'https://doh.pub/dns-query;https://dns.alidns.com/dns-query'

const _chinaIpDns =
  '223.5.5.5;119.29.29.29'

/**
 * 所有参数的默认值（单一事实源）。
 * $arguments 缺失时的兜底对象与各变量 ?? 兜底都从这里读取，
 * 避免两处默认值不一致（checkInterval/lazy 曾出现 900/300、true/false 分歧）。
 */
const DEFAULT_ARGS = {
  enable: true,
  ruleSet: 'all',
  regionSet: 'all',
  excludeHighPercentage: true,
  globalRatioLimit: 2,
  skipIps: _skipIps,
  defaultDNS: _chinaIpDns,
  directDNS: _chinaIpDns,
  chinaDNS: _chinaDohDns,
  allowLan: false,
  ipv6: true,
  logLevel: 'error',
  githubProxy: 'https://ghfast.top/',
  subscriptions: _proxyProviders,

  checkInterval: 900,
  lazy: true,

  enablePrimaryNode: true,

  enableAdguardHome: true,
  adguardHomeDNS: '192.168.10.1:5335'
}

/**
 * 整个脚本的总开关与核心变量
 */
const args =
  typeof $arguments !== 'undefined'
    ? $arguments
    : DEFAULT_ARGS

let enable = args.enable ?? DEFAULT_ARGS.enable
let ruleSet = args.ruleSet ?? DEFAULT_ARGS.ruleSet
let regionSet = args.regionSet ?? DEFAULT_ARGS.regionSet
let excludeHighPercentage = args.excludeHighPercentage ?? DEFAULT_ARGS.excludeHighPercentage
let globalRatioLimit = args.globalRatioLimit ?? DEFAULT_ARGS.globalRatioLimit
let skipIps = args.skipIps ?? DEFAULT_ARGS.skipIps
let defaultDNS = args.defaultDNS ?? DEFAULT_ARGS.defaultDNS
let directDNS = args.directDNS ?? DEFAULT_ARGS.directDNS
let chinaDNS = args.chinaDNS ?? DEFAULT_ARGS.chinaDNS
let allowLan = args.allowLan ?? DEFAULT_ARGS.allowLan
let ipv6 = args.ipv6 ?? DEFAULT_ARGS.ipv6
let logLevel = args.logLevel ?? DEFAULT_ARGS.logLevel
let githubProxy = args.githubProxy ?? DEFAULT_ARGS.githubProxy
let subscriptions = args.subscriptions ?? DEFAULT_ARGS.subscriptions
let checkInterval = args.checkInterval ?? DEFAULT_ARGS.checkInterval
let lazy = args.lazy ?? DEFAULT_ARGS.lazy
let enablePrimaryNode = args.enablePrimaryNode ?? DEFAULT_ARGS.enablePrimaryNode
let enableAdguardHome = args.enableAdguardHome ?? DEFAULT_ARGS.enableAdguardHome
let adguardHomeDNS = args.adguardHomeDNS ?? DEFAULT_ARGS.adguardHomeDNS

const residentialFilter = String(
  args.residentialFilter ??
  '(?:家宽|家用宽带|家庭宽带|住宅(?:IP)?|住宅线路|家用IP|家庭IP|Residential(?:\\s*IP)?|Home\\s*(?:Broadband|IP)|Static\\s*Residential|ISP[-_ ]?Residential)'
).replace(/^\(\?i\)/i, '')

skipIps = stringToArray(skipIps)
defaultDNS = stringToArray(defaultDNS)
directDNS = stringToArray(directDNS)
chinaDNS = stringToArray(chinaDNS)

// 若开启 AdGuard Home：AGH 优选 + 加密 DoH 备路。
if (enableAdguardHome) {
  const backupDNS = chinaDNS
  chinaDNS = [adguardHomeDNS, ...backupDNS]
  directDNS = [adguardHomeDNS, ...backupDNS]
}

let ruleOptions = {
  ads: true,
  apple: false,
  microsoft: true,
  github: true,
  google: true,
  openai: true,
  crypto: true,
  spotify: true,
  youtube: true,
  netflix: false,
  tiktok: false,
  disney: false,
  telegram: true,
  line: false,
  games: true,
}

// ruleSet 语义：'all' 全开；显式列表（数组或分号字符串）为白名单——
// 先全部关闭，再启用指定项；空/缺省保持 ruleOptions 默认。
const ruleSetList = stringToArray(ruleSet)

if (ruleSet === 'all' || ruleSetList.includes('all')) {
  Object.keys(ruleOptions).forEach((key) => (ruleOptions[key] = true))
} else if (ruleSetList.length > 0) {
  Object.keys(ruleOptions).forEach((key) => (ruleOptions[key] = false))

  ruleSetList.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(ruleOptions, key)) {
      ruleOptions[key] = true
    } else {
      console.log(`[RULESET] 未知的规则集名称：${key}`)
    }
  })
}

// 局域网直连前置（基础规则在 main() 内每次全新创建，避免多次执行累积）
const BASE_RULES = [
  'PROCESS-NAME-REGEX,(?i).*cloudflared.*,直连',
  'GEOSITE,private,直连'
]

// ==========================================
// 🌍 在线全球国家/地区数据库 + 缓存
// ==========================================

const regionApiUrl = args.regionApiUrl ??
  'https://countries.dev/countries?fields=name,alpha2Code,alpha3Code,nativeName,altSpellings,translations,flag,flags'

const regionCacheTtlDays = Math.max(
  1,
  Number(args.regionCacheTtlDays ?? 7)
)

const regionStaleCacheDays = Math.max(
  regionCacheTtlDays,
  Number(args.regionStaleCacheDays ?? 180)
)

const regionRequestTimeout = Math.max(
  3000,
  Number(args.regionRequestTimeout ?? 8000)
)

const REGION_CACHE_KEY = 'mihomo_region_database_v5'
const REGION_FRESH_KEY = 'mihomo_region_database_fresh_v5'
const REGION_RETRY_KEY = 'mihomo_region_database_retry_v5'

const REGION_CACHE_TTL = regionCacheTtlDays * 86400000
const REGION_STALE_TTL = regionStaleCacheDays * 86400000
const REGION_RETRY_TTL = 6 * 60 * 60 * 1000

// 离线兜底：常用地区及之前反馈缺失的 14 个国家。
// 完整全球国家表优先从在线数据库获取。
const FALLBACK_REGION_DATA = [
  { name: 'Hong Kong', alpha2Code: 'HK', alpha3Code: 'HKG', nativeName: '香港', translations: { zho: { common: '香港' } }, flag: '🇭🇰' },
  { name: 'Macao', alpha2Code: 'MO', alpha3Code: 'MAC', nativeName: '澳门', translations: { zho: { common: '澳门' } }, flag: '🇲🇴' },
  { name: 'Taiwan', alpha2Code: 'TW', alpha3Code: 'TWN', nativeName: '台湾', translations: { zho: { common: '台湾' } }, flag: '🇹🇼' },
  { name: 'United States', alpha2Code: 'US', alpha3Code: 'USA', nativeName: '美国', translations: { zho: { common: '美国' } }, flag: '🇺🇸' },
  { name: 'Japan', alpha2Code: 'JP', alpha3Code: 'JPN', nativeName: '日本', translations: { zho: { common: '日本' } }, flag: '🇯🇵' },
  { name: 'Korea, Republic of', alpha2Code: 'KR', alpha3Code: 'KOR', nativeName: '韩国', translations: { zho: { common: '韩国' } }, flag: '🇰🇷' },
  { name: 'Singapore', alpha2Code: 'SG', alpha3Code: 'SGP', nativeName: '新加坡', translations: { zho: { common: '新加坡' } }, flag: '🇸🇬' },
  { name: 'United Kingdom', alpha2Code: 'GB', alpha3Code: 'GBR', nativeName: '英国', translations: { zho: { common: '英国' } }, flag: '🇬🇧' },
  { name: 'Germany', alpha2Code: 'DE', alpha3Code: 'DEU', nativeName: '德国', translations: { zho: { common: '德国' } }, flag: '🇩🇪' },
  { name: 'Malaysia', alpha2Code: 'MY', alpha3Code: 'MYS', nativeName: '马来西亚', translations: { zho: { common: '马来西亚' } }, flag: '🇲🇾' },
  { name: 'Türkiye', alpha2Code: 'TR', alpha3Code: 'TUR', nativeName: '土耳其', translations: { zho: { common: '土耳其' } }, flag: '🇹🇷' },
  { name: 'Canada', alpha2Code: 'CA', alpha3Code: 'CAN', nativeName: '加拿大', translations: { zho: { common: '加拿大' } }, flag: '🇨🇦' },
  { name: 'Australia', alpha2Code: 'AU', alpha3Code: 'AUS', nativeName: '澳大利亚', translations: { zho: { common: '澳大利亚' } }, flag: '🇦🇺' },
  { name: 'France', alpha2Code: 'FR', alpha3Code: 'FRA', nativeName: '法国', translations: { zho: { common: '法国' } }, flag: '🇫🇷' },
  { name: 'Netherlands', alpha2Code: 'NL', alpha3Code: 'NLD', nativeName: '荷兰', translations: { zho: { common: '荷兰' } }, flag: '🇳🇱' },
  { name: 'China', alpha2Code: 'CN', alpha3Code: 'CHN', nativeName: '中国', translations: { zho: { common: '中国' } }, flag: '🇨🇳' },
  { name: 'Russia', alpha2Code: 'RU', alpha3Code: 'RUS', nativeName: '俄罗斯', translations: { zho: { common: '俄罗斯' } }, flag: '🇷🇺' },

  { name: 'Austria', alpha2Code: 'AT', alpha3Code: 'AUT', nativeName: 'Österreich', translations: { zho: { common: '奥地利' } }, flag: '🇦🇹' },
  { name: 'Italy', alpha2Code: 'IT', alpha3Code: 'ITA', nativeName: 'Italia', translations: { zho: { common: '意大利' } }, flag: '🇮🇹' },
  { name: 'United Arab Emirates', alpha2Code: 'AE', alpha3Code: 'ARE', nativeName: '阿联酋', translations: { zho: { common: '阿联酋' } }, flag: '🇦🇪' },
  { name: 'Israel', alpha2Code: 'IL', alpha3Code: 'ISR', nativeName: '以色列', translations: { zho: { common: '以色列' } }, flag: '🇮🇱' },
  { name: 'Romania', alpha2Code: 'RO', alpha3Code: 'ROU', nativeName: 'România', translations: { zho: { common: '罗马尼亚' } }, flag: '🇷🇴' },
  { name: 'Azerbaijan', alpha2Code: 'AZ', alpha3Code: 'AZE', nativeName: 'Azərbaycan', translations: { zho: { common: '阿塞拜疆' } }, flag: '🇦🇿' },
  { name: 'Spain', alpha2Code: 'ES', alpha3Code: 'ESP', nativeName: 'España', translations: { zho: { common: '西班牙' } }, flag: '🇪🇸' },
  { name: 'South Africa', alpha2Code: 'ZA', alpha3Code: 'ZAF', nativeName: 'South Africa', translations: { zho: { common: '南非' } }, flag: '🇿🇦' },
  { name: 'Cameroon', alpha2Code: 'CM', alpha3Code: 'CMR', nativeName: 'Cameroun', translations: { zho: { common: '喀麦隆' } }, flag: '🇨🇲' },
  { name: 'Sri Lanka', alpha2Code: 'LK', alpha3Code: 'LKA', nativeName: '斯里兰卡', translations: { zho: { common: '斯里兰卡' } }, flag: '🇱🇰' },
  { name: 'Iraq', alpha2Code: 'IQ', alpha3Code: 'IRQ', nativeName: 'العراق', translations: { zho: { common: '伊拉克' } }, flag: '🇮🇶' },
  { name: 'Peru', alpha2Code: 'PE', alpha3Code: 'PER', nativeName: '秘鲁', translations: { zho: { common: '秘鲁' } }, flag: '🇵🇪' },
  { name: 'Kyrgyzstan', alpha2Code: 'KG', alpha3Code: 'KGZ', nativeName: 'Кыргызстан', translations: { zho: { common: '吉尔吉斯斯坦' } }, flag: '🇰🇬' },
  { name: 'Nigeria', alpha2Code: 'NG', alpha3Code: 'NGA', nativeName: 'Nigeria', translations: { zho: { common: '尼日利亚' } }, flag: '🇳🇬' }
]

// 国家/地区节点别名
const REGION_ALIAS_OVERRIDES = {
  HK: ['香港', '港区', '中国香港', 'Hong Kong', 'HongKong', 'HKG'],
  MO: ['澳门', '澳門', '中国澳门', 'Macao', 'Macau', 'MFM'],
  TW: ['台湾', '台灣', '中国台湾', '中國台灣', 'Taiwan'],
  US: ['美国', '美國', '美西', '美东', 'USA', 'United States of America'],
  GB: ['英国', '英國', 'UK', 'Britain', 'Great Britain', 'England'],
  KR: ['韩国', '韓國', '南韩', '南韓', 'South Korea'],
  KP: ['朝鲜', '北朝鲜', '北朝鮮', 'North Korea'],
  JP: ['日本', '东京', '東京', '大阪', 'Japan', 'Tokyo', 'Osaka'],
  SG: ['新加坡', '狮城', '獅城', 'Singapore'],
  DE: ['德国', '德國', 'Germany'],
  MY: ['马来西亚', '馬來西亞', 'Malaysia'],
  TR: ['土耳其', 'Türkiye', 'Turkey'],
  CA: ['加拿大', 'Canada'],
  AU: ['澳大利亚', '澳洲', '澳大利亞', 'Australia', 'Sydney', 'Melbourne'],
  RU: ['俄罗斯', '俄羅斯', 'Russia'],
  CN: ['中国', '中國', '大陆', '大陸', 'China', 'Mainland China'],
  AT: ['奥地利', '奧地利', 'Austria', 'Wien', 'Vienna', '维也纳', '維也納'],
  IT: ['意大利', '義大利', 'Italy', 'Italia', 'Rome', 'Roma', '罗马', '羅馬', 'Milan', 'Milano', '米兰', '米蘭'],
  AE: ['阿联酋', '阿聯酋', '阿拉伯联合酋长国', '阿拉伯聯合酋長國', 'UAE', 'Emirates', 'Dubai', '迪拜', '杜拜', 'DXB', 'Abu Dhabi', '阿布扎比'],
  IL: ['以色列', 'Israel', 'Tel Aviv', '特拉维夫', '特拉維夫', 'Jerusalem', '耶路撒冷'],
  RO: ['罗马尼亚', '羅馬尼亞', 'Romania', 'Rumania', 'Bucharest', 'Bucuresti', 'București', '布加勒斯特'],
  AZ: ['阿塞拜疆', '亞塞拜然', 'Azerbaijan', 'Baku', '巴库', '巴庫'],
  ES: ['西班牙', 'Spain', 'España', 'Espana', 'Madrid', '马德里', '馬德里', 'Barcelona', '巴塞罗那', '巴塞隆納'],
  ZA: ['南非', 'South Africa', 'Johannesburg', '约翰内斯堡', '約翰尼斯堡', 'Cape Town', '开普敦', '開普敦'],
  CM: ['喀麦隆', '喀麥隆', 'Cameroon', 'Douala', '杜阿拉', 'Yaounde', 'Yaoundé', '雅温得', '雅溫得'],
  LK: ['斯里兰卡', '斯里蘭卡', 'Sri Lanka', 'Ceylon', 'Colombo', '科伦坡', '可倫坡'],
  IQ: ['伊拉克', 'Iraq', 'Baghdad', '巴格达', '巴格達'],
  PE: ['秘鲁', '秘魯', 'Peru', 'Lima', '利马', '利馬'],
  KG: ['吉尔吉斯斯坦', '吉尔吉斯坦', '吉爾吉斯斯坦', '吉爾吉斯坦', '吉尔吉斯共和国', 'Kyrgyzstan', 'Kyrgyz Republic', 'Kirgizstan', 'Bishkek', '比什凯克', '比什凱克'],
  NG: ['尼日利亚', '尼日利亞', 'Nigeria', 'Lagos', '拉各斯', 'Abuja', '阿布贾', '阿布賈'],
  VN: ['越南', 'Vietnam'],
  ID: ['印度尼西亚', '印尼', 'Indonesia'],
  CZ: ['捷克', 'Czech Republic', 'Czechia'],
  CI: ['科特迪瓦', '象牙海岸', 'Ivory Coast'],
  CD: ['刚果金', '剛果金', '刚果（金）', 'DR Congo', 'DRC', 'Democratic Republic of the Congo'],
  CG: ['刚果布', '剛果布', '刚果（布）', 'Republic of the Congo'],
  PS: ['巴勒斯坦', 'Palestine'],
  MK: ['北马其顿', '北馬其頓', 'North Macedonia'],
  MM: ['缅甸', '緬甸', 'Burma', 'Myanmar'],
  LA: ['老挝', '寮國', 'Laos'],
  SY: ['叙利亚', '敘利亞', 'Syria'],
  BN: ['文莱', '汶萊', 'Brunei'],
  XK: ['科索沃', 'Kosovo']
}

// 国家/地区中文名全量映射。
// countries.dev 的 translations 字段不含中文（仅 br/de/es/fa/fr/hr/hu/it/ja/nl/pt），
// getChineseTranslation 取不到中文时会导致分组名回退英文；
// 故在此内置全量 250 国 ISO 代码 -> 中文名（底表来自 umpirsky/country-list zh_CN，
// 部分名称按使用习惯微调，如「阿联酋」「刚果（金）」「中国香港」简化为「香港」）。
const REGION_CHINESE_LABEL_OVERRIDES = {
  AD: '安道尔', AE: '阿联酋', AF: '阿富汗', AG: '安提瓜和巴布达', AI: '安圭拉', AL: '阿尔巴尼亚',
  AM: '亚美尼亚', AO: '安哥拉', AQ: '南极洲', AR: '阿根廷', AS: '美属萨摩亚', AT: '奥地利',
  AU: '澳大利亚', AW: '阿鲁巴', AX: '奥兰群岛', AZ: '阿塞拜疆', BA: '波斯尼亚和黑塞哥维那', BB: '巴巴多斯',
  BD: '孟加拉国', BE: '比利时', BF: '布基纳法索', BG: '保加利亚', BH: '巴林', BI: '布隆迪',
  BJ: '贝宁', BL: '圣巴泰勒米', BM: '百慕大', BN: '文莱', BO: '玻利维亚', BQ: '荷属加勒比区',
  BR: '巴西', BS: '巴哈马', BT: '不丹', BV: '布韦岛', BW: '博茨瓦纳', BY: '白俄罗斯',
  BZ: '伯利兹', CA: '加拿大', CC: '科科斯（基林）群岛', CD: '刚果（金）', CF: '中非共和国', CG: '刚果（布）',
  CH: '瑞士', CI: '科特迪瓦', CK: '库克群岛', CL: '智利', CM: '喀麦隆', CN: '中国',
  CO: '哥伦比亚', CR: '哥斯达黎加', CU: '古巴', CV: '佛得角', CW: '库拉索', CX: '圣诞岛',
  CY: '塞浦路斯', CZ: '捷克', DE: '德国', DJ: '吉布提', DK: '丹麦', DM: '多米尼克',
  DO: '多米尼加共和国', DZ: '阿尔及利亚', EC: '厄瓜多尔', EE: '爱沙尼亚', EG: '埃及', EH: '西撒哈拉',
  ER: '厄立特里亚', ES: '西班牙', ET: '埃塞俄比亚', FI: '芬兰', FJ: '斐济', FK: '福克兰群岛',
  FM: '密克罗尼西亚', FO: '法罗群岛', FR: '法国', GA: '加蓬', GB: '英国', GD: '格林纳达',
  GE: '格鲁吉亚', GF: '法属圭亚那', GG: '根西岛', GH: '加纳', GI: '直布罗陀', GL: '格陵兰',
  GM: '冈比亚', GN: '几内亚', GP: '瓜德罗普', GQ: '赤道几内亚', GR: '希腊', GS: '南乔治亚和南桑威奇群岛',
  GT: '危地马拉', GU: '关岛', GW: '几内亚比绍', GY: '圭亚那', HK: '香港', HM: '赫德岛和麦克唐纳群岛',
  HN: '洪都拉斯', HR: '克罗地亚', HT: '海地', HU: '匈牙利', ID: '印度尼西亚', IE: '爱尔兰',
  IL: '以色列', IM: '马恩岛', IN: '印度', IO: '英属印度洋领地', IQ: '伊拉克', IR: '伊朗',
  IS: '冰岛', IT: '意大利', JE: '泽西岛', JM: '牙买加', JO: '约旦', JP: '日本',
  KE: '肯尼亚', KG: '吉尔吉斯斯坦', KH: '柬埔寨', KI: '基里巴斯', KM: '科摩罗', KN: '圣基茨和尼维斯',
  KP: '朝鲜', KR: '韩国', KW: '科威特', KY: '开曼群岛', KZ: '哈萨克斯坦', LA: '老挝',
  LB: '黎巴嫩', LC: '圣卢西亚', LI: '列支敦士登', LK: '斯里兰卡', LR: '利比里亚', LS: '莱索托',
  LT: '立陶宛', LU: '卢森堡', LV: '拉脱维亚', LY: '利比亚', MA: '摩洛哥', MC: '摩纳哥',
  MD: '摩尔多瓦', ME: '黑山', MF: '法属圣马丁', MG: '马达加斯加', MH: '马绍尔群岛', MK: '北马其顿',
  ML: '马里', MM: '缅甸', MN: '蒙古', MO: '澳门', MP: '北马里亚纳群岛', MQ: '马提尼克',
  MR: '毛里塔尼亚', MS: '蒙特塞拉特', MT: '马耳他', MU: '毛里求斯', MV: '马尔代夫', MW: '马拉维',
  MX: '墨西哥', MY: '马来西亚', MZ: '莫桑比克', NA: '纳米比亚', NC: '新喀里多尼亚', NE: '尼日尔',
  NF: '诺福克岛', NG: '尼日利亚', NI: '尼加拉瓜', NL: '荷兰', NO: '挪威', NP: '尼泊尔',
  NR: '瑙鲁', NU: '纽埃', NZ: '新西兰', OM: '阿曼', PA: '巴拿马', PE: '秘鲁',
  PF: '法属波利尼西亚', PG: '巴布亚新几内亚', PH: '菲律宾', PK: '巴基斯坦', PL: '波兰', PM: '圣皮埃尔和密克隆群岛',
  PN: '皮特凯恩群岛', PR: '波多黎各', PS: '巴勒斯坦', PT: '葡萄牙', PW: '帕劳', PY: '巴拉圭',
  QA: '卡塔尔', RE: '留尼汪', RO: '罗马尼亚', RS: '塞尔维亚', RU: '俄罗斯', RW: '卢旺达',
  SA: '沙特阿拉伯', SB: '所罗门群岛', SC: '塞舌尔', SD: '苏丹', SE: '瑞典', SG: '新加坡',
  SH: '圣赫勒拿', SI: '斯洛文尼亚', SJ: '斯瓦尔巴和扬马延', SK: '斯洛伐克', SL: '塞拉利昂', SM: '圣马力诺',
  SN: '塞内加尔', SO: '索马里', SR: '苏里南', SS: '南苏丹', ST: '圣多美和普林西比', SV: '萨尔瓦多',
  SX: '荷属圣马丁', SY: '叙利亚', SZ: '斯威士兰', TC: '特克斯和凯科斯群岛', TD: '乍得', TF: '法属南部领地',
  TG: '多哥', TH: '泰国', TJ: '塔吉克斯坦', TK: '托克劳', TL: '东帝汶', TM: '土库曼斯坦',
  TN: '突尼斯', TO: '汤加', TR: '土耳其', TT: '特立尼达和多巴哥', TV: '图瓦卢', TW: '台湾',
  TZ: '坦桑尼亚', UA: '乌克兰', UG: '乌干达', UM: '美国本土外小岛屿', US: '美国', UY: '乌拉圭',
  UZ: '乌兹别克斯坦', VA: '梵蒂冈', VC: '圣文森特和格林纳丁斯', VE: '委内瑞拉', VG: '英属维尔京群岛', VI: '美属维尔京群岛',
  VN: '越南', VU: '瓦努阿图', WF: '瓦利斯和富图纳', WS: '萨摩亚', XK: '科索沃', YE: '也门',
  YT: '马约特', ZA: '南非', ZM: '赞比亚', ZW: '津巴布韦'
}

const REGION_CODE_ALIASES = { GB: ['UK'] }
const regionCodeAliases = { UK: 'GB' }

let allRegionDefinitions = []
let regionDefinitions = []

function regionCacheGet(key) {
  try {
    if (typeof scriptResourceCache !== 'undefined' && scriptResourceCache) {
      return scriptResourceCache.get(key)
    }
  } catch (_) {}
  return undefined
}

function regionCacheSet(key, value, ttl) {
  try {
    if (typeof scriptResourceCache !== 'undefined' && scriptResourceCache) {
      scriptResourceCache.set(key, value, ttl)
      return true
    }
  } catch (error) {
    console.log(`[REGION] 缓存写入失败: ${error.message ?? error}`)
  }
  return false
}
async function fetchRegionDataset() {
  // Sub-Store 官方 HTTP 客户端
  if (typeof $substore !== 'undefined' && $substore?.http?.get) {
    const response = await $substore.http.get({
      url: regionApiUrl,
      timeout: regionRequestTimeout,
      headers: { accept: 'application/json' }
    })

    if (Number(response?.statusCode) !== 200) {
      throw new Error(`countries.dev HTTP ${response?.statusCode ?? 'unknown'}`)
    }

    return typeof response.body === 'string'
      ? JSON.parse(response.body)
      : response.body
  }

  // 其他具备 fetch 的脚本环境
  if (typeof fetch === 'function') {
    const response = await fetch(regionApiUrl)
    if (!response.ok) {
      throw new Error(`countries.dev HTTP ${response.status}`)
    }
    return await response.json()
  }

  throw new Error('当前运行环境没有可用的 HTTP 客户端')
}

function validateRegionDataset(data) {
  const list = Array.isArray(data)
    ? data
    : (data?.countries || data?.data)

  if (!Array.isArray(list)) {
    throw new Error('国家数据库格式不是数组')
  }

  const valid = list.filter((item) =>
    item &&
    /^[A-Z]{2}$/i.test(String(item.alpha2Code || item.cca2 || '')) &&
    String(item.name || item.commonName || '').trim()
  )

  if (valid.length < 100) {
    throw new Error(`国家数据库条目不足: ${valid.length}`)
  }

  return valid
}

async function getRegionDataset() {
  const cached = regionCacheGet(REGION_CACHE_KEY)
  const fresh = regionCacheGet(REGION_FRESH_KEY)
  const retryBlocked = regionCacheGet(REGION_RETRY_KEY)

  if (Array.isArray(cached) && fresh) {
    return cached
  }

  if (retryBlocked) {
    return Array.isArray(cached) && cached.length >= 100
      ? cached
      : FALLBACK_REGION_DATA
  }

  try {
    const data = validateRegionDataset(
      await fetchRegionDataset()
    )

    regionCacheSet(REGION_CACHE_KEY, data, REGION_STALE_TTL)
    regionCacheSet(REGION_FRESH_KEY, true, REGION_CACHE_TTL)

    console.log(
      `[REGION] 在线国家/地区数据库更新成功：${data.length} 条`
    )

    return data
  } catch (error) {
    regionCacheSet(REGION_RETRY_KEY, true, REGION_RETRY_TTL)

    if (Array.isArray(cached) && cached.length >= 100) {
      console.log(
        `[REGION] 在线更新失败，使用历史缓存：${error.message ?? error}`
      )
      return cached
    }

    console.log(
      `[REGION] 在线数据和历史缓存不可用，使用兜底数据：${error.message ?? error}`
    )

    return FALLBACK_REGION_DATA
  }
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 将 ASCII 字母展开为字符类，使正则同时兼容 JavaScript RegExp 和 Mihomo/Go RE2。
// 不使用 Go 风格 (?i)，避免 Sub-Store 预览器按 JavaScript 正则编译时报 Invalid group。
function makePortableCaseInsensitivePattern(pattern) {
  const source = String(pattern || '')
  let output = ''
  let escaped = false
  let inCharacterClass = false

  for (const char of source) {
    if (escaped) {
      output += `\\${char}`
      escaped = false
      continue
    }

    if (char === '\\') {
      output += '\\'
      escaped = true
      continue
    }

    if (char === '[') {
      inCharacterClass = true
      output += char
      continue
    }

    if (char === ']') {
      inCharacterClass = false
      output += char
      continue
    }

    if (!inCharacterClass && /^[A-Za-z]$/.test(char)) {
      output += `[${char.toLowerCase()}${char.toUpperCase()}]`
    } else {
      output += char
    }
  }

  return output
}

// 通过 ISO 两位代码生成国旗，不依赖 API 的 flag 字段类型。
function makeFlagEmoji(countryCode) {
  const code = String(countryCode || '').toUpperCase()

  if (code === 'XK') return '🇽🇰'
  if (!/^[A-Z]{2}$/.test(code)) return ''

  return String.fromCodePoint(
    ...code.split('').map((char) =>
      127397 + char.charCodeAt(0)
    )
  )
}

function getChineseTranslation(translations) {
  if (!translations || typeof translations !== 'object') {
    return ''
  }

  const keys = ['zho', 'zh', 'zh-CN', 'zh-Hans', 'chi']

  for (const key of keys) {
    const value = translations[key]

    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (value && typeof value === 'object') {
      const name = value.common || value.official || value.name

      if (typeof name === 'string' && name.trim()) {
        return name.trim()
      }
    }
  }

  for (const [key, value] of Object.entries(translations)) {
    if (!/(^zho$|^chi$|^zh(?:-|$)|chinese)/i.test(key)) {
      continue
    }

    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }

    if (value && typeof value === 'object') {
      const name = value.common || value.official || value.name

      if (typeof name === 'string' && name.trim()) {
        return name.trim()
      }
    }
  }

  return ''
}

// 国家/地区图标统一使用 Koolson/Qure IconSet（Color 主题）。
// https://github.com/Koolson/Qure
// 说明：
// - GB 在 Qure 中文件名为 UK.png（非 ISO 标准，Qure 沿用惯用称呼）；
// - XK（科索沃）等 Qure 未收录的国家回退到 World_Map.png；
// - Qure 的 LA.png 是「洛杉矶」而非老挝，故 LA 不做映射，同样回退 World_Map.png；
// - 其余已收录国家使用全名文件（Hong_Kong.png / United_States.png 等），完整清单见 QURE_COUNTRY_ICONS。
const QURE_ICON_BASE =
  'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color'

const QURE_COUNTRY_ICONS = {
  AR: 'Argentina.png', AU: 'Australia.png', BR: 'Brazil.png',
  CA: 'Canada.png', CN: 'China.png', DE: 'Germany.png',
  EG: 'Egypt.png', FI: 'Finland.png', FR: 'France.png',
  GB: 'UK.png', HK: 'Hong_Kong.png', IN: 'India.png',
  JP: 'Japan.png', KR: 'Korea.png', MO: 'Macao.png',
  MY: 'Malaysia.png', PH: 'Philippines.png', RU: 'Russia.png',
  SG: 'Singapore.png', TH: 'Thailand.png', TR: 'Turkey.png',
  TW: 'Taiwan.png', UA: 'Ukraine.png', US: 'United_States.png'
}

function getRegionIcon(code) {
  const upperCode = String(code || '').toUpperCase()
  const fileName = QURE_COUNTRY_ICONS[upperCode]

  if (fileName) return `${QURE_ICON_BASE}/${fileName}`

  // Qure 未收录的国家（如 XK 科索沃、LA 老挝）统一使用世界地图图标。
  return `${QURE_ICON_BASE}/World_Map.png`
}

function buildRegionDefinition(record) {
  const code = String(
    record.alpha2Code || record.cca2 || ''
  ).toUpperCase()

  const alpha3 = String(
    record.alpha3Code || record.cca3 || ''
  ).toUpperCase()

  const englishName = String(
    record.name || record.commonName || ''
  ).trim()

  if (!/^[A-Z]{2}$/.test(code) || !englishName) {
    return null
  }

  const nativeName = typeof record.nativeName === 'string'
    ? record.nativeName
    : (
        record.nativeName?.common ||
        record.nativeName?.official ||
        ''
      )

  const chineseName = getChineseTranslation(record.translations)

  const altSpellings = Array.isArray(record.altSpellings)
    ? record.altSpellings
    : []

  const aliases = [
    englishName,
    nativeName,
    chineseName,
    ...altSpellings,
    ...(REGION_ALIAS_OVERRIDES[code] || [])
  ].filter((value) =>
    typeof value === 'string' &&
    value.trim() &&
    value.length <= 100
  )

  const patterns = []
  const seen = new Set()

  const addPattern = (pattern) => {
    if (pattern && !seen.has(pattern)) {
      seen.add(pattern)
      patterns.push(pattern)
    }
  }

  for (const alias of aliases) {
    const value = alias.trim()

    // 短代码单独处理，避免普通英文单词误命中。
    if (/^[A-Z]{2,3}$/i.test(value)) continue

    if (/[\u3400-\u9fff]/.test(value)) {
      addPattern(escapeRegex(value))
    } else {
      const words = escapeRegex(value).replace(/\s+/g, '\\s*')
      addPattern(
        `(?:^|[^A-Za-z0-9])${words}(?:$|[^A-Za-z0-9])`
      )
    }
  }

  const codeAliases = [
    code,
    alpha3,
    ...(REGION_CODE_ALIASES[code] || [])
  ].filter(Boolean)

  addPattern(
    `(?:^|[^A-Za-z0-9])(?:${codeAliases.map(escapeRegex).join('|')})(?:[0-9]+)?(?:$|[^A-Za-z])`
  )

  // 即使 API 返回旗帜图片 URL，也始终生成 Emoji 匹配规则。
  const flagEmoji = makeFlagEmoji(code)

  if (flagEmoji) {
    addPattern(escapeRegex(flagEmoji))
  }

  const label =
    REGION_CHINESE_LABEL_OVERRIDES[code] ||
    chineseName ||
    (/^[\u3400-\u9fff]/.test(nativeName)
      ? nativeName
      : englishName)

  return {
    code,
    alpha3,
    name: `${code}${label}`,
    englishName,
    regex: new RegExp(patterns.join('|'), 'i'),
    // 不使用 (?i)，避免 Sub-Store 预览器用 JS RegExp 编译失败。
    filter: makePortableCaseInsensitivePattern(`(?:${patterns.join('|')})`),
    icon: getRegionIcon(code)
  }
}

async function loadRegionDefinitions() {
  const data = await getRegionDataset()
  const byCode = new Map()

  data.map(buildRegionDefinition).filter(Boolean).forEach((region) => {
    if (!byCode.has(region.code)) byCode.set(region.code, region)
  })

  // Kosovo 使用 XK/XKX 非 ISO 正式分配代码，单独补入常见标记。
  if (!byCode.has('XK')) {
    const kosovo = buildRegionDefinition({
      name: 'Kosovo', alpha2Code: 'XK', alpha3Code: 'XKX',
      nativeName: 'Kosovo',
      translations: { zho: { common: '科索沃' } },
      altSpellings: ['Republic of Kosovo'], flag: '🇽🇰'
    })
    if (kosovo) byCode.set('XK', kosovo)
  }

  allRegionDefinitions = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code))

  if (regionSet === 'all') {
    regionDefinitions = allRegionDefinitions
  } else {
    const enabled = stringToArray(regionSet).map((value) => {
      const code = String(value).trim().toUpperCase()
      return regionCodeAliases[code] || code
    })
    regionDefinitions = allRegionDefinitions.filter((region) => enabled.includes(region.code))
  }

  console.log(`[REGION] 已加载 ${allRegionDefinitions.length} 个地区，当前启用 ${regionDefinitions.length} 个`)
}

// ==========================================
// 🚀 核心优化：纯净高速 Fake-IP DNS 模块
// ==========================================
const dnsConfig = {
  enable: true,
  listen: ipv6 ? ':53' : '0.0.0.0:53',
  ipv6: ipv6,

  // 注：mihomo 内核无 independent-cache/fallback-cache/cache-size 字段
  // （见 config.go RawDNS，缓存容量字段为 cache-max-size，默认 4096）
  'cache-max-size': 8192,

  'log-level': logLevel,
  'prefer-h3': false,
  'use-hosts': true,
  'use-system-hosts': true,
  'respect-rules': false,

  'enhanced-mode': 'fake-ip',
  'fake-ip-range': '198.18.0.0/16',
  ...(ipv6 ? { 'fake-ip-range6': 'fdfe:dcba:9876::1/64' } : {}),
  'fake-ip-filter-mode': 'blacklist',

  'fake-ip-filter': [
    '*.lan',
    '*.local',
    'localhost.ptlogin2.qq.com',
    'localhost.sec.qq.com',
    '+.msftconnecttest.com',
    '+.msftncsi.com',
    'router.asus.com',
    'routerlogin.net',
    'www.asusrouter.com',
    'printer',
    'nas',
    'time.*.com',
    'time.*.gov',
    'time.*.edu.cn',
    'ntp.*.com',
    'ntp.*.cn',
    'stun.*.*',
    'stun.*.*.*',
    '+.stun.*.*',
    '+.stun.*.*.*',
    '+.market.xiaomi.com',
    'geosite:private',
    'geosite:category-bank-jp',
  ],

  nameserver: ['https://1.1.1.1/dns-query#默认节点'],
  'default-nameserver': defaultDNS,
  'direct-nameserver': directDNS,
  'proxy-server-nameserver': chinaDNS,

  'nameserver-policy': {
    'geosite:private': 'system',
    'dns.alidns.com,doh.pub,dot.pub': defaultDNS,
    'geosite:tld-cn,cn,steam@cn,category-games@cn,microsoft@cn,apple@cn,category-game-platforms-download@cn,category-public-tracker':
      chinaDNS,
  },
}

const ruleProviderCommon = {
  type: 'http',
  format: 'yaml',
  interval: 86400
}

const groupBaseOption = {
  interval: checkInterval,
  timeout: 3000,
  url: 'https://www.gstatic.com/generate_204',
  lazy: lazy,
  'max-failed-times': 3,
  hidden: false,
}

// 注：原 applications Provider 无任何规则引用，已删除；
// ruleProviders 改为在 main() 内每次全新创建，避免重复执行累积。

const multiplierRegex =
  /(?:倍率[ :]*|(?:^|[\s\-_\[\]()])[xX✕✖⨉])\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:倍率|倍|[xX✕✖⨉](?:$|[\s\-_\[\]()]))/

const adInfoKeywords = [
  '导航网址', '距离下次重置', '剩余流量', '套餐到期', '网址导航', '官网',
  '订阅', '到期', '剩余', '重置', '流量', '已用', '总计', '续费'
]

const adInfoRegex =
  /\b(?:USE|USED|TOTAL|EXPIRE|EMAIL)\b|Panel|Channel|Author|Traffic|Reset|Expire|Renew|Support|Telegram|https?:\/\/|(?:\d+\.\d+)\s*(GB|TB|MB|KB)|\d{4}[-/]\d{2}[-/]\d{2}/i

function isAdInfoNode(name) {
  if (!name || typeof name !== 'string') return false
  if (adInfoKeywords.some((kw) => name.includes(kw))) return true
  if (adInfoRegex.test(name)) return true
  return false
}

// --- 2. 服务规则数据结构 ---
const serviceConfigs = [
  {
    key: 'ads',
    name: '广告过滤',
    icon: 'https://raw.githubusercontent.com/Lanlan13-14/Icon-for-webui/main/block.png',
    rules: [
      'RULE-SET,category-ads-all_mrs,广告过滤',
      'RULE-SET,awavenue_ads_yaml,广告过滤',
      'DOMAIN-SUFFIX,ad.ldmnq.com,广告过滤',
      'DOMAIN-SUFFIX,ads.ldmnq.com,广告过滤',
      'DOMAIN-SUFFIX,push.ldmnq.com,广告过滤',
      'DOMAIN-SUFFIX,stat.ldmnq.cn,广告过滤',
      'DOMAIN-SUFFIX,log.ldmnq.cn,广告过滤',
      'DOMAIN-SUFFIX,mnqlog.ldmnq.com,广告过滤',
    ],
    providers: [
      {
        key: 'awavenue_ads_yaml',
        url: 'https://gcore.jsdelivr.net/gh/TG-Twilight/AWAvenue-Ads-Rule@main/Filters/AWAvenue-Ads-Rule-Clash.yaml',
        path: './ruleset/awavenue/awavenue_ads.yaml',
        format: 'yaml',
        behavior: 'classical'
      },
      {
        key: 'category-ads-all_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.mrs`,
        path: './ruleset/metacubex/category-ads-all.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
    ],
    reject: true,
  },

  {
    key: 'github',
    name: 'Github',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/GitHub.png',
    url: 'https://github.com/robots.txt',
    rules: ['RULE-SET,github_mrs,Github'],
    providers: [
      {
        key: 'github_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/github.mrs`,
        path: './ruleset/metacubex/github.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'microsoft',
    name: '微软服务',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Microsoft.png',
    url: 'https://www.msftconnecttest.com/connecttest.txt',
    rules: [
      'RULE-SET,microsoft_cn_mrs,国内网站',
      'RULE-SET,microsoft_mrs,微软服务'
    ],
    providers: [
      {
        key: 'microsoft_cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/microsoft@cn.mrs`,
        path: './ruleset/metacubex/microsoft_cn.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
      {
        key: 'microsoft_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/microsoft.mrs`,
        path: './ruleset/metacubex/microsoft.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'openai',
    name: '国外AI',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/AI.png',
    url: 'https://chat.openai.com/cdn-cgi/trace',
    rules: [
      'RULE-SET,ai_rules,国外AI',
      'RULE-SET,jetbrains-ai_mrs,国外AI',
      'RULE-SET,category-ai-not-cn_mrs,国外AI',
      'RULE-SET,category-ai-chat-not-cn_mrs,国外AI'
    ],
    providers: [
      {
        key: 'ai_rules',
        url: `${githubProxy}https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/OpenAI/OpenAI.yaml`,
                path: './ruleset/blackmatrix7/openai.yaml',
        format: 'yaml',
        behavior: 'classical'
      },
      {
        key: 'jetbrains-ai_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/jetbrains-ai.mrs`,
        path: './ruleset/metacubex/jetbrains-ai.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
      {
        key: 'category-ai-not-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.mrs`,
        path: './ruleset/metacubex/category-ai-not-cn.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
      {
        key: 'category-ai-chat-not-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-chat-!cn.mrs`,
        path: './ruleset/metacubex/category-ai-chat-not-cn.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'crypto',
    name: '虚拟货币',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Cryptocurrency.png',
    url: 'https://www.binance.com/robots.txt',
    rules: ['RULE-SET,crypto_rules,虚拟货币'],
    providers: [
      {
        key: 'crypto_rules',
        url: `${githubProxy}https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Cryptocurrency/Cryptocurrency.yaml`,
        path: './ruleset/blackmatrix7/cryptocurrency.yaml',
        format: 'yaml',
        behavior: 'classical'
      }
    ]
  },

    {
    key: 'apple',
    name: '苹果服务',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Apple.png',
    url: 'https://www.apple.com/library/test/success.html',
    rules: ['RULE-SET,apple-cn_mrs,苹果服务'],
    providers: [
      {
        key: 'apple-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/apple-cn.mrs`,
        path: './ruleset/metacubex/apple-cn.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'google',
    name: '谷歌服务',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Google_Search.png',
    url: 'https://www.google.com/generate_204',
    rules: ['RULE-SET,google_mrs,谷歌服务'],
    providers: [
      {
        key: 'google_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/google.mrs`,
        path: './ruleset/metacubex/google.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'youtube',
    name: 'YouTube',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/YouTube.png',
    url: 'https://www.youtube.com/s/desktop/494dd881/img/favicon.ico',
    rules: ['RULE-SET,youtube_mrs,YouTube'],
    providers: [
      {
        key: 'youtube_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/youtube.mrs`,
        path: './ruleset/metacubex/youtube.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'disney',
    name: 'Disney+',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Disney.png',
    url: 'https://disney.api.edge.bamgrid.com/devices',
    rules: ['RULE-SET,disney_mrs,Disney+'],
    providers: [
      {
        key: 'disney_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/disney.mrs`,
        path: './ruleset/metacubex/disney.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'netflix',
    name: 'NETFLIX',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Netflix_Letter.png',
    url: 'https://api.fast.com/netflix/speedtest/v2?https=true',
    rules: ['RULE-SET,netflix_mrs,NETFLIX'],
    providers: [
      {
        key: 'netflix_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/netflix.mrs`,
        path: './ruleset/metacubex/netflix.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'tiktok',
    name: 'Tiktok',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/TikTok.png',
    url: 'https://www.tiktok.com/',
    rules: ['RULE-SET,tiktok_mrs,Tiktok'],
    providers: [
      {
        key: 'tiktok_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/tiktok.mrs`,
        path: './ruleset/metacubex/tiktok.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'spotify',
    name: 'Spotify',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Spotify.png',
    url: 'https://spclient.wg.spotify.com/signup/public/v1/account',
    rules: ['RULE-SET,spotify_mrs,Spotify'],
    providers: [
      {
        key: 'spotify_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/spotify.mrs`,
        path: './ruleset/metacubex/spotify.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'telegram',
    name: 'Telegram',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Telegram.png',
    url: 'https://www.telegram.org/img/website_icon.svg',
    rules: [
      'RULE-SET,telegram_domain_mrs,Telegram',
      'RULE-SET,telegram_ip_mrs,Telegram,no-resolve'
    ],
    providers: [
      {
        key: 'telegram_domain_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/telegram.mrs`,
        path: './ruleset/metacubex/telegram_domain.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
      {
        key: 'telegram_ip_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geoip/telegram.mrs`,
        path: './ruleset/metacubex/telegram_ip.mrs',
        format: 'mrs',
        behavior: 'ipcidr'
      }
    ]
  },

  {
    key: 'line',
    name: 'Line',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Line.png',
    url: 'https://line.me/page-data/app-data.json',
    rules: ['RULE-SET,line_mrs,Line'],
    providers: [
      {
        key: 'line_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/line.mrs`,
        path: './ruleset/metacubex/line.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },

  {
    key: 'games',
    name: '游戏专用',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Game.png',
    rules: [
      'RULE-SET,category-games-cn_mrs,国内网站',
      'RULE-SET,category-games_mrs,游戏专用'
    ],
    providers: [
      {
        key: 'category-games-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-games@cn.mrs`,
        path: './ruleset/metacubex/category-games-cn.mrs',
        format: 'mrs',
        behavior: 'domain'
      },
      {
        key: 'category-games_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-games.mrs`,
        path: './ruleset/metacubex/category-games.mrs',
        format: 'mrs',
        behavior: 'domain'
      }
    ]
  },
]

// --- 3. 主入口 ---

function main(config) {
  if (!enable) return config

  // 每次执行全新创建规则数组，避免模块级共享状态在多次执行间累积
  const rules = [...BASE_RULES]
  const ruleProviders = {}

  config = config && typeof config === 'object' ? config : {}
  config.proxies = Array.isArray(config?.proxies) ? config.proxies : []

  const proxies = config.proxies
  const proxyCount = proxies.length

  const proxyProviderCount =
    config['proxy-providers'] &&
    typeof config['proxy-providers'] === 'object' &&
    !Array.isArray(config['proxy-providers'])
      ? Object.keys(config['proxy-providers']).length
      : 0

  const configuredSubscriptionCount =
    subscriptions &&
    typeof subscriptions === 'object' &&
    !Array.isArray(subscriptions)
      ? Object.values(subscriptions).filter(
          (item) =>
            item &&
            isValidHttpUrl(item.url)
        ).length
      : 0

  if (
    proxyCount === 0 &&
    proxyProviderCount === 0 &&
    configuredSubscriptionCount === 0
  ) {
    throw new Error('配置文件中未找到任何代理或有效订阅')
  }

  config['allow-lan'] = allowLan
  config['bind-address'] = allowLan ? '*' : '127.0.0.1'
  config['mode'] = 'rule'
  config['ipv6'] = ipv6

  config['mixed-port'] = 7890
  config['redir-port'] = 7892
  config['tproxy-port'] = 7895

  config['external-ui'] = 'ui'
  config['external-ui-url'] =
    `${githubProxy}https://github.com/Zephyruso/zashboard/releases/latest/download/dist.zip`

  config['dns'] = dnsConfig

  config['profile'] = {
    'store-selected': true,
    'store-fake-ip': true
  }

  config['unified-delay'] = true
  config['tcp-concurrent'] = true
  config['keep-alive-interval'] = 1800
  config['find-process-mode'] = 'strict'
  config['geodata-mode'] = true
  config['geodata-loader'] = 'standard'
  config['geo-auto-update'] = true
  config['geo-update-interval'] = 24

  config['sniffer'] = {
    enable: true,
    'force-dns-mapping': true,
    'parse-pure-ip': false,
    'override-destination': true,

    sniff: {
      TLS: { ports: [443, 8443] },
      HTTP: { ports: [80, '8080-8880'] },
      QUIC: { ports: [443, 8443] }
    },

    'skip-src-address': skipIps,
    'skip-dst-address': skipIps,

    'force-domain': [
      'geosite:google',
      'geosite:youtube',
      'geosite:category-ai-!cn',
      'geosite:netflix',
      'geosite:facebook',
      'geosite:twitter'
    ],

    'skip-domain': ['Mijia Cloud', '+.oray.com'],
  }
    config['ntp'] = {
    enable: true,
    'write-to-system': false,
    server: 'cn.ntp.org.cn'
  }

  const tunConfig = {
    enable: true,
    stack: 'system',
    device: 'utun1999',
    'auto-route': true,
    'auto-redirect': true,
    'auto-detect-interface': true,
    'strict-route': true,
    mtu: 1500,
    gso: true,
    'gso-max-size': 65536,
    'exclude-interface': ['NodeBabyLink'],
    'route-exclude-address': skipIps.filter((ip) => ip !== '198.18.0.0/16'),
    'dns-hijack': ['any:53', 'tcp://any:53'],
  }

  if (ipv6) {
    tunConfig['inet6-address'] = ['fdfe:dcba:9876::1/126']
  }

  config['tun'] = tunConfig

  config['geox-url'] = {
    geoip: `${githubProxy}https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip-lite.dat`,
    geosite: `${githubProxy}https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geosite.dat`,
    mmdb: `${githubProxy}https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip.metadb`,
    asn: `${githubProxy}https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/GeoLite2-ASN.mmdb`,
  }

  // ==========================================
  // 3.2 多订阅聚合
  // ==========================================
  config['proxy-providers'] = config['proxy-providers'] || {}
  const providerKeys = Object.keys(config['proxy-providers'])

  if (
    typeof subscriptions === 'object' &&
    subscriptions !== null &&
    !Array.isArray(subscriptions)
  ) {
    const entries = Object.entries(subscriptions).filter(([, cfg]) => {
      const url = cfg && cfg.url
      return isValidHttpUrl(url)
    })

    if (entries.length > 0) {
      entries.forEach(([key, cfg]) => {
        if (!providerKeys.includes(key)) {
          providerKeys.push(key)
        }

        // 以订阅条目自身配置为底，脚本只补齐负责的字段，
        // 用户传入的 path/header/proxy/size-limit/override 等字段不再丢失
        const provider = {
          ...cfg,
          type: cfg.type || 'http',
          url: cfg.url,
          interval: cfg.interval || 86400,
          'health-check': {
            // 健康检查仅在用户未自定义时补默认值，不覆盖已有配置
            enable: true,
            url: 'https://www.gstatic.com/generate_204',
            interval: checkInterval,
            ...(cfg['health-check'] || {})
          }
        }

        // 字段级合并 override，保留 additional-suffix 等其他覆写项
        if (cfg.override && typeof cfg.override === 'object') {
          provider.override = { ...cfg.override }
        }

        config['proxy-providers'][key] = provider
      })
    }
  }

  if (!config.proxies.some((proxy) => proxy && proxy.name === '直连')) {
    config.proxies.push({
      name: '直连',
      type: 'direct',
      udp: true
    })
  }

  // ==========================================
  // 3.3 本地节点分类：国家/地区 + 家宽住宅双重归类
  // ==========================================
  const regionGroups = {}

  regionDefinitions.forEach((region) => {
    regionGroups[region.name] = {
      ...region,
      proxies: []
    }
  })

  let residentialRegex
  try {
    residentialRegex = new RegExp(residentialFilter, 'i')
  } catch (error) {
    throw new Error(`residentialFilter 正则无效：${error.message}`)
  }

  const residentialProxies = []
  const otherProxies = []
  const acceptedProxyNames = []
  const primaryRegex = /(?:自建|free)/i

  for (let i = 0; i < proxyCount; i++) {
    const proxy = proxies[i]
    const name = proxy && proxy.name

    if (!name || typeof name !== 'string' || name === '直连') {
      continue
    }

    if (isAdInfoNode(name)) continue

    if (excludeHighPercentage) {
      const match = multiplierRegex.exec(name)

      if (match) {
        const ratio = parseFloat(match[1] || match[2])

        if (!Number.isNaN(ratio) && ratio > globalRatioLimit) {
          continue
        }
      }
    }

    acceptedProxyNames.push(name)

    const isResidential = residentialRegex.test(name)

    if (isResidential) {
      residentialProxies.push(name)
    }

    // 同时检查全部地区，优先选择匹配文本更长的地区别名。
    // 例如“中国香港”应归入 HK香港，而不是先命中的 CN中国。
    let bestRegion = null
    let bestMatchLength = 0

    for (const region of regionDefinitions) {
      const match = region.regex.exec(name)
      if (!match) continue

      const matchLength = String(match[0] || '').length

      if (matchLength > bestMatchLength) {
        bestRegion = region
        bestMatchLength = matchLength
      }
    }

    const matchedRegion = Boolean(bestRegion)

    if (bestRegion) {
      regionGroups[bestRegion.name].proxies.push(name)
    }

    // 家宽住宅节点可以同时进入国家地区组；
    // 未识别地区的住宅节点不重复塞进其他节点。
    if (!matchedRegion && !isResidential) {
      otherProxies.push(name)
    }
  }

  const unique = (values) =>
    [...new Set(values.filter(Boolean))]

  const allLocalProxyNames = unique(acceptedProxyNames)
  const localResidentialNames = unique(residentialProxies)

  const hasProviders = providerKeys.length > 0

  const hasResidentialNodes =
    localResidentialNames.length > 0 || hasProviders

  const hasOtherNodes =
    otherProxies.length > 0 || hasProviders

  // ==========================================
  // 3.4 构建国家/地区策略组
  // ==========================================
  const generatedRegionGroups = []
  const regionGroupNames = []

  const allRegionKeywords = regionDefinitions
    .map((region) =>
      region.filter.replace(/^\(\?i\)/, '')
    )
    .filter(Boolean)
    .join('|')

  // 使用兼容 JavaScript/Mihomo 的正则，
  // 排除已经分类的国家/地区及家宽节点。
  const otherExcludeFilter = makePortableCaseInsensitivePattern(
    `(?:${[
      allRegionKeywords,
      residentialFilter
    ].filter(Boolean).join('|')})`
  )

  regionDefinitions.forEach((region) => {
    const localNodes = unique(
      regionGroups[region.name].proxies
    )

    if (localNodes.length > 0 || hasProviders) {
      const group = {
        ...groupBaseOption,
        name: region.name,
        type: 'url-test',
        tolerance: 0,
        icon: region.icon || getRegionIcon(region.code)
      }

      if (localNodes.length > 0) {
        group.proxies = localNodes
      }

      if (hasProviders) {
        group.use = providerKeys
        group.filter = region.filter
      }

      generatedRegionGroups.push(group)
      regionGroupNames.push(region.name)
    }
  })

  if (hasOtherNodes) {
    const otherGroup = {
      ...groupBaseOption,
      name: '其他节点',
      type: 'select',
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png'
    }

    if (otherProxies.length > 0) {
      otherGroup.proxies = unique(otherProxies)
    }

    if (hasProviders) {
      otherGroup.use = providerKeys
            otherGroup['exclude-filter'] = otherExcludeFilter
    }

    generatedRegionGroups.push(otherGroup)
  }

  // ==========================================
  // 3.5 构建功能策略组
  // 显示顺序：
  // 主节点 -> 备用节点 -> 默认节点 -> 家宽住宅 -> 广告过滤
  // ==========================================
  const functionalGroups = []

  // 1. 主节点
  const primaryProxies = allLocalProxyNames.filter(
    (name) => primaryRegex.test(name)
  )

  const hasPrimaryNode =
    enablePrimaryNode &&
    (primaryProxies.length > 0 || hasProviders)

  if (hasPrimaryNode) {
    const primaryGroup = {
      ...groupBaseOption,
      name: '主节点',
      type: 'url-test',
      tolerance: 50,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/United_States.png'
    }

    if (primaryProxies.length > 0) {
      primaryGroup.proxies = primaryProxies
    }

    if (hasProviders) {
      primaryGroup.use = providerKeys
      primaryGroup.filter = makePortableCaseInsensitivePattern('自建|free')
    }

    functionalGroups.push(primaryGroup)
  }

  // 2. 备用节点：聚合所有国家/地区测速组。
  // 每个地区组自动选择当前最快节点，再由备用组进行综合测速。
  // Mihomo 原生不支持各国家实时动态 Top-5 截取，不伪造静态排名。
  const backupCandidates = [...regionGroupNames]

  if (hasOtherNodes) {
    backupCandidates.push('其他节点')
  }

  if (backupCandidates.length === 0) {
    backupCandidates.push('直连')
  }

  const backupGroup = {
    ...groupBaseOption,
    name: '备用节点',
    type: 'url-test',
    tolerance: 0,
    proxies: unique(backupCandidates),
    // 日本国旗图标（与主节点同款 Qure IconSet URL 格式）
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Japan.png'
  }

  functionalGroups.push(backupGroup)

  // 3. 默认节点：主节点 -> 备用节点 -> 家宽住宅。
  const defaultCandidates = []

  if (hasPrimaryNode) {
    defaultCandidates.push('主节点')
  }

  defaultCandidates.push('备用节点')

  if (hasResidentialNodes) {
    defaultCandidates.push('家宽住宅')
  }

  const defaultNodeGroup = {
    ...groupBaseOption,
    name: '默认节点',
    type: 'fallback',
    proxies: defaultCandidates,
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Proxy.png'
  }

  functionalGroups.push(defaultNodeGroup)

  // 4. 家宽住宅：放在默认节点后，广告过滤前。
  if (hasResidentialNodes) {
    const residentialGroup = {
      ...groupBaseOption,
      name: '家宽住宅',
      type: 'url-test',
      tolerance: 0,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/China.png'
    }

    if (localResidentialNames.length > 0) {
      residentialGroup.proxies = localResidentialNames
    }

    if (hasProviders) {
      residentialGroup.use = providerKeys
      residentialGroup.filter = makePortableCaseInsensitivePattern(`(?:${residentialFilter})`)
    }

    functionalGroups.push(residentialGroup)
  }

  // 5. 服务策略组。
  // serviceConfigs 中广告过滤排第一，因此家宽住宅后面紧接广告过滤。
  serviceConfigs.forEach((svc) => {
    if (!ruleOptions[svc.key]) return

    rules.push(...svc.rules)

    if (Array.isArray(svc.providers)) {
      svc.providers.forEach((p) => {
        ruleProviders[p.key] = {
          ...ruleProviderCommon,
          behavior: p.behavior,
          format: p.format,
          url: p.url,
          path: p.path
        }
      })
    }

    let groupProxies

    if (svc.reject) {
      groupProxies = [
        'REJECT',
        '直连',
        '默认节点',
        '备用节点'
      ]
    } else if (svc.key === 'openai' || svc.key === 'crypto') {
      groupProxies = [
        '默认节点',
        '备用节点',
        ...(hasResidentialNodes ? ['家宽住宅'] : []),
        ...(hasPrimaryNode ? ['主节点'] : []),
        ...regionGroupNames,
        ...(hasOtherNodes ? ['其他节点'] : []),
        '直连'
      ]
    } else {
      groupProxies = [
        '默认节点',
        '备用节点',
        ...(hasResidentialNodes ? ['家宽住宅'] : []),
        ...regionGroupNames,
        ...(hasOtherNodes ? ['其他节点'] : []),
        '直连'
      ]
    }

    const group = {
      ...groupBaseOption,
      name: svc.name,
      type: 'select',
      proxies: groupProxies,
      icon: svc.icon
    }

    if (svc.url) {
      group.url = svc.url
    }

    // reject 拦截组保持候选范围（REJECT/直连/主备组），不挂订阅 Provider，
    // 避免普通节点混入广告/拦截策略组
    if (hasProviders && !svc.reject) {
      group.use = providerKeys
    }

    functionalGroups.push(group)
  })

  // ==========================================
  // 3.6 通用兜底策略组（IP 规则沉底）
  // ==========================================
  rules.push(
    'GEOSITE,category-public-tracker,直连',
    'GEOSITE,category-game-platforms-download@cn,直连',
    'GEOIP,private,直连,no-resolve',
    'GEOSITE,cn,国内网站',
    'GEOIP,cn,国内网站,no-resolve',
    'MATCH,其他外网'
  )

  const buildFixedGroup = (opts) => {
    const group = {
      ...groupBaseOption,
      ...opts
    }

    if (hasProviders) {
      group.use = providerKeys
    }

    return group
  }

  functionalGroups.push(
    buildFixedGroup({
      name: '其他外网',
      type: 'select',
      proxies: unique([
        '默认节点',
        '备用节点',
        ...(hasResidentialNodes ? ['家宽住宅'] : []),
        '国内网站',
        ...allLocalProxyNames
      ]),
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Dark/GlobalMedia.png'
    }),

    buildFixedGroup({
      name: '国内网站',
      type: 'select',
      proxies: unique([
        '直连',
        '默认节点',
        '备用节点',
        ...(hasResidentialNodes ? ['家宽住宅'] : []),
        ...allLocalProxyNames
      ]),
      url: 'https://wifi.vivo.com.cn/generate_204',
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/China_Map.png'
    })
  )

  // ==========================================
  // 3.7 组装最终结果
  // ==========================================
  config['proxy-groups'] = [
    ...functionalGroups,
    ...generatedRegionGroups
  ]

  config['rules'] = rules
  config['rule-providers'] = ruleProviders

  return config
}

// ==========================================
// 4. Sub-Store 运行器兼容层
// 使用 async operator，先获取在线国家/地区数据库，再生成 YAML。
// ==========================================
async function operator(input) {
  // 代理列表形态无法据此生成整份配置，原样透传给 Sub-Store 其他处理环节
  // （不再 throw：抛错会让本次操作整体失败，而不是跳过当前脚本）
  if (Array.isArray(input)) {
    return input
  }

  if (input && (input.$files || input.$content)) {
    const { $files, $options, $file } = input
    let $content = input.$content

    if (
      ['mihomoConfig', 'mihomoProfile'].includes(
        $file && $file.type
      )
    ) {
      // 仅在真正需要生成 Mihomo 配置时才加载在线地区数据库，
      // 避免无关文件类型也发起网络请求
      if (enable) {
        await loadRegionDefinitions()
      }
      let config

      if ($content) {
        try {
          config = ProxyUtils.yaml.safeLoad($content)
        } catch (error) {
          console.log(
            `[CONFIG] YAML 解析失败: ${error.message ?? error}`
          )
          throw error
        }
      }

      $content = ProxyUtils.yaml.safeDump(
        main(config || {})
      )
    }

    return {
      $content,
      $files,
      $options,
      $file
    }
  }

  // 直接传入配置对象的路径（Sub-Store Mihomo 覆写场景）
  if (enable) {
    await loadRegionDefinitions()
  }
  return main(input || {})
}
