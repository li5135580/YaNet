/***
 * Clash Verge Rev / Mihomo Party / OpenClash 优化脚本
 * 优化点：
 * 1. 彻底移除 DNS 层 fallback 与 fallback-filter，杜绝 5 秒 context deadline 超时
 *    （注意：策略组"默认节点"的 fallback 类型是另一概念，与此无关）
 * 2. 修复 telegram_ip_mrs 导致的 DNS 泄漏 (追加 no-resolve)
 * 3. 优化 Fake-IP 性能，关闭 prefer-h3 与 respect-rules 冲突
 * 4. 内置 AdGuard Home 开关与联动支持（地址填路由器 AGH 的 LAN 口）
 * 5. 四端通用（OpenClash/PC/移动端同配）：AGH 优选+加密 DoH 备路，境外域名真实解析经代理走 Cloudflare DoH（消除明文/并发泄露，低内存设备免 OOM）
 */

function stringToArray(val) {
  if (Array.isArray(val)) return val
  if (typeof val !== 'string') return []
  return val
    .split(';')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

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
 * 整个脚本的总开关与核心变量
 */
const args =
  typeof $arguments !== 'undefined'
    ? $arguments
    : {
        enable: true,
        ruleSet: 'all',
        regionSet: 'all',
        excludeHighPercentage: true,
        globalRatioLimit: 2,
        skipIps: _skipIps,
        defaultDNS: _chinaIpDns,
        directDNS: _chinaIpDns,
        chinaDNS: _chinaDohDns,
        allowLan: false, // 默认仅监听本机（PC/移动端安全默认）；家庭共享场景由路由器
        // 网关层承担，无需开放；确需开放时用客户端 GUI"允许局域网"开关（覆盖本值）
        ipv6: true, // 启用 IPv6 双栈；网络无可用 IPv6 时可设为 false
        logLevel: 'error',
        githubProxy: 'https://ghfast.top/',
        // ⚠️ 分享脚本或产物 YAML 前，务必先脱敏 subscriptions 里的订阅地址（含 Token）
        subscriptions: _proxyProviders,

        // 核心性能与耗电配置
        checkInterval: 900,
        lazy: true,

        // 主节点总开关
        enablePrimaryNode: true,

        // ⭐ AdGuard Home 联动开关：填路由器 AGH 的 LAN 地址，四端（OpenClash/PC/
        // 安卓/iOS）同一份配置通用；AGH 不可达时自动回落国内加密 DoH，解析不瘫
        enableAdguardHome: true,
        adguardHomeDNS: '192.168.10.1:5335',
      }

let enable = args.enable ?? true
let ruleSet = args.ruleSet ?? 'all'
let regionSet = args.regionSet ?? 'all'
let excludeHighPercentage = args.excludeHighPercentage ?? true
let globalRatioLimit = args.globalRatioLimit ?? 2
let skipIps = args.skipIps ?? _skipIps
let defaultDNS = args.defaultDNS ?? _chinaIpDns
let directDNS = args.directDNS ?? _chinaIpDns
let chinaDNS = args.chinaDNS ?? _chinaDohDns
let allowLan = args.allowLan ?? false
let ipv6 = args.ipv6 ?? true
let logLevel = args.logLevel ?? 'error'
let githubProxy = args.githubProxy ?? 'https://ghfast.top/'
let subscriptions = args.subscriptions ?? _proxyProviders
let checkInterval = args.checkInterval ?? 300
let lazy = args.lazy ?? false
let enablePrimaryNode = args.enablePrimaryNode ?? true
let enableAdguardHome = args.enableAdguardHome ?? true
let adguardHomeDNS = args.adguardHomeDNS ?? '192.168.10.1:5335'

// 在线国家/地区数据库：countries.dev，无需 API Key。
// 仅在 Sub-Store 脚本环境中通过 $substore.http 请求；其他运行环境自动回退。
const regionApiUrl = args.regionApiUrl ??
  'https://countries.dev/countries?fields=name,alpha2Code,alpha3Code,nativeName,altSpellings,translations,flag'
const regionCacheTtlDays = Math.max(1, Number(args.regionCacheTtlDays ?? 7))
const regionStaleCacheDays = Math.max(regionCacheTtlDays, Number(args.regionStaleCacheDays ?? 180))
const regionRequestTimeout = Math.max(3000, Number(args.regionRequestTimeout ?? 8000))
const residentialFilter = String(args.residentialFilter ??
  '(?i)(?:家宽|家用宽带|家庭宽带|住宅(?:IP)?|住宅线路|家用IP|家庭IP|Residential(?:\\s*IP)?|Home\\s*(?:Broadband|IP)|Static\\s*Residential|ISP[-_ ]?Residential)')
  .replace(/^\(\?i\)/i, '')

skipIps = stringToArray(skipIps)
defaultDNS = stringToArray(defaultDNS)
directDNS = stringToArray(directDNS)
chinaDNS = stringToArray(chinaDNS)

// 若开启 AdGuard Home：AGH 优选 + 加密 DoH 备路（并发竞速下局域网 AGH 通常最快，
// DNS 级广告过滤大概率保留；AGH 不可达时加密 DoH 接管，国内解析不瘫痪）。
// directDNS 的备路同时替换掉明文 _chinaIpDns，全链路无明文。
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

if (ruleSet === 'all') {
  Object.keys(ruleOptions).forEach((key) => (ruleOptions[key] = true))
} else if (typeof ruleSet === 'string') {
  ruleSet
    .split(';')
    .map((s) => s.trim())
    .forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(ruleOptions, key)) {
        ruleOptions[key] = true
      }
    })
}

// 局域网直连前置
const rules = [
  'PROCESS-NAME-REGEX,(?i).*cloudflared.*,直连',
  'GEOSITE,private,直连'
]

// ==========================================
// 🌍 在线全球国家/地区数据库 + 本地缓存 + 小型兜底
// ==========================================
const REGION_CACHE_KEY = 'mihomo_region_database_v3'
const REGION_FRESH_KEY = 'mihomo_region_database_fresh_v3'
const REGION_RETRY_KEY = 'mihomo_region_database_retry_v3'
const REGION_CACHE_TTL = regionCacheTtlDays * 24 * 60 * 60 * 1000
const REGION_STALE_TTL = regionStaleCacheDays * 24 * 60 * 60 * 1000
const REGION_RETRY_TTL = 6 * 60 * 60 * 1000

// 仅保留常用地区作为首次联网失败时的最小兜底，不再硬编码全球国家列表。
const FALLBACK_REGION_DATA = [
  { name: 'Hong Kong', alpha2Code: 'HK', alpha3Code: 'HKG', nativeName: '香港', flag: '🇭🇰' },
  { name: 'Macao', alpha2Code: 'MO', alpha3Code: 'MAC', nativeName: '澳门', flag: '🇲🇴' },
  { name: 'Taiwan', alpha2Code: 'TW', alpha3Code: 'TWN', nativeName: '台湾', flag: '🇹🇼' },
  { name: 'United States', alpha2Code: 'US', alpha3Code: 'USA', nativeName: '美国', flag: '🇺🇸' },
  { name: 'Japan', alpha2Code: 'JP', alpha3Code: 'JPN', nativeName: '日本', flag: '🇯🇵' },
  { name: 'Korea, Republic of', alpha2Code: 'KR', alpha3Code: 'KOR', nativeName: '韩国', flag: '🇰🇷' },
  { name: 'Singapore', alpha2Code: 'SG', alpha3Code: 'SGP', nativeName: '新加坡', flag: '🇸🇬' },
  { name: 'United Kingdom', alpha2Code: 'GB', alpha3Code: 'GBR', nativeName: '英国', flag: '🇬🇧' },
  { name: 'Germany', alpha2Code: 'DE', alpha3Code: 'DEU', nativeName: '德国', flag: '🇩🇪' },
  { name: 'Malaysia', alpha2Code: 'MY', alpha3Code: 'MYS', nativeName: '马来西亚', flag: '🇲🇾' },
  { name: 'Türkiye', alpha2Code: 'TR', alpha3Code: 'TUR', nativeName: '土耳其', flag: '🇹🇷' },
  { name: 'Canada', alpha2Code: 'CA', alpha3Code: 'CAN', nativeName: '加拿大', flag: '🇨🇦' },
    { name: 'Australia', alpha2Code: 'AU', alpha3Code: 'AUS', nativeName: '澳大利亚', flag: '🇦🇺' },
  { name: 'France', alpha2Code: 'FR', alpha3Code: 'FRA', nativeName: '法国', flag: '🇫🇷' },
  { name: 'Netherlands', alpha2Code: 'NL', alpha3Code: 'NLD', nativeName: '荷兰', flag: '🇳🇱' },
  { name: 'China', alpha2Code: 'CN', alpha3Code: 'CHN', nativeName: '中国', flag: '🇨🇳' },
  { name: 'Russia', alpha2Code: 'RU', alpha3Code: 'RUS', nativeName: '俄罗斯', flag: '🇷🇺' }
]

// 仅为常见机场节点命名补充少量人工别名；全球主体国家名和 ISO 代码来自在线数据。
const REGION_ALIAS_OVERRIDES = {
  HK: ['香港', '港区', '中国香港', 'Hong Kong', 'HongKong', 'HKG'],
  MO: ['澳门', '澳門', '中国澳门', 'Macao', 'Macau', 'MFM'],
  TW: ['台湾', '台灣', '中国台湾', '中國台灣', '中华台北', '中華台北', 'Taiwan', 'Chinese Taipei'],
  US: ['美国', '美國', '美西', '美东', '美東', 'USA', 'United States of America', 'America'],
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
  AE: ['阿联酋', '阿聯酋', '阿拉伯联合酋长国', 'UAE', 'Emirates'],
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

const REGION_LABEL_OVERRIDES = {
  HK: 'HK香港', MO: 'MO澳门', TW: 'TW台湾', US: 'US美国', GB: 'GB英国',
  KR: 'KR韩国', KP: 'KP朝鲜', JP: 'JP日本', SG: 'SG新加坡', DE: 'DE德国',
  MY: 'MY马来西亚', TR: 'TR土耳其', CA: 'CA加拿大', AU: 'AU澳大利亚',
  RU: 'RU俄罗斯', CN: 'CN中国'
}

const REGION_CODE_ALIASES = { GB: ['UK'] }
const regionCodeAliases = { UK: 'GB' }
let regionDefinitions = []
let allRegionDefinitions = []

function cacheGet(key) {
  try {
    if (typeof scriptResourceCache !== 'undefined' && scriptResourceCache) {
      return scriptResourceCache.get(key)
    }
  } catch (_) {}
  return undefined
}

function cacheSet(key, value, ttl) {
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
  // Sub-Store 官方 HTTP 客户端：文件脚本可通过异步 operator 调用。
  if (typeof $substore !== 'undefined' && $substore?.http?.get) {
    const response = await $substore.http.get({
      url: regionApiUrl,
      timeout: regionRequestTimeout,
      headers: { accept: 'application/json' }
    })
    if (Number(response?.statusCode) !== 200) {
      throw new Error(`countries.dev HTTP ${response?.statusCode ?? 'unknown'}`)
    }
    const body = response.body
    return typeof body === 'string' ? JSON.parse(body) : body
  }

  // 兼容具备标准 fetch 的脚本宿主；无网络 API 时由缓存/兜底继续工作。
  if (typeof fetch === 'function') {
    const response = await fetch(regionApiUrl)
    if (!response.ok) throw new Error(`countries.dev HTTP ${response.status}`)
    return await response.json()
  }

  throw new Error('当前运行环境没有可用的 HTTP 客户端')
}

function validateCountryDataset(data) {
  const list = Array.isArray(data) ? data : (data?.countries || data?.data)
  if (!Array.isArray(list)) throw new Error('国家数据库格式不是数组')
  const valid = list.filter((item) =>
    item && /^[A-Z]{2}$/i.test(String(item.alpha2Code || item.cca2 || '')) &&
    String(item.name || item.commonName || '').trim()
  )
  if (valid.length < 100) throw new Error(`国家数据库条目不足: ${valid.length}`)
  return valid
}

async function getCountryDataset() {
  const cached = cacheGet(REGION_CACHE_KEY)
  const isFresh = cacheGet(REGION_FRESH_KEY)
  const retryBlocked = cacheGet(REGION_RETRY_KEY)

  if (Array.isArray(cached) && isFresh) return cached
  if (retryBlocked) return Array.isArray(cached) && cached.length >= 100 ? cached : FALLBACK_REGION_DATA

  try {
    const downloaded = await fetchRegionDataset()
    const valid = validateCountryDataset(downloaded)
    cacheSet(REGION_CACHE_KEY, valid, REGION_STALE_TTL)
    cacheSet(REGION_FRESH_KEY, true, REGION_CACHE_TTL)
    console.log(`[REGION] 已更新在线国家/地区数据库，共 ${valid.length} 条`)
    return valid
  } catch (error) {
    cacheSet(REGION_RETRY_KEY, true, REGION_RETRY_TTL)
    if (Array.isArray(cached) && cached.length >= 100) {
      console.log(`[REGION] 在线更新失败，使用历史缓存: ${error.message ?? error}`)
      return cached
    }
    console.log(`[REGION] 在线数据与历史缓存不可用，使用最小兜底数据: ${error.message ?? error}`)
    return FALLBACK_REGION_DATA
  }
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function makeFlagEmoji(countryCode) {
  const code = String(countryCode || '').toUpperCase()
  if (code === 'XK') return '🇽🇰'
  if (!/^[A-Z]{2}$/.test(code)) return ''
  return String.fromCodePoint(...code.split('').map((char) => 127397 + char.charCodeAt(0)))
}

function collectTranslationNames(translations) {
  if (!translations || typeof translations !== 'object') return []
  const values = []
  for (const [key, value] of Object.entries(translations)) {
    if (!/(^zh|zho|chi|chinese)/i.test(key)) continue
    if (typeof value === 'string') values.push(value)
    else if (value && typeof value === 'object') {
      if (value.common) values.push(value.common)
      if (value.official) values.push(value.official)
      if (value.name) values.push(value.name)
    }
  }
  return values
}

function getNativeName(value) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  if (typeof value.common === 'string') return value.common
  if (typeof value.official === 'string') return value.official
  return ''
}

function buildCountryRegion(record) {
  const code = String(record.alpha2Code || record.cca2 || '').toUpperCase()
  const alpha3 = String(record.alpha3Code || record.cca3 || '').toUpperCase()
  const englishName = String(record.name || record.commonName || '').trim()
  if (!/^[A-Z]{2}$/.test(code) || !englishName) return null

  const nativeName = getNativeName(record.nativeName)
  const chineseNames = collectTranslationNames(record.translations)
  const aliases = [
    englishName,
    nativeName,
    ...(Array.isArray(record.altSpellings) ? record.altSpellings : []),
    ...chineseNames,
    ...(REGION_ALIAS_OVERRIDES[code] || [])
  ]

  // 避免台湾官方长名称中的“China”把台湾节点错误归入中国。
  const filteredAliases = aliases.filter((alias) => {
    if (typeof alias !== 'string') return false
    const value = alias.trim()
    if (!value || value.length < 2 || value.length > 100) return false
    if (code === 'TW' && /province of china|中国台湾|中國台灣/i.test(value)) return false
    return true
  })

  const seen = new Set()
  const patterns = []
  const addPattern = (pattern) => {
    if (pattern && !seen.has(pattern)) {
      seen.add(pattern)
            patterns.push(pattern)
    }
  }

  for (const alias of filteredAliases) {
    const value = alias.trim()
    if (/^[A-Z]{2,3}$/i.test(value)) continue
    if (/[\u3400-\u9fff]/.test(value)) {
      addPattern(escapeRegex(value))
    } else {
      const words = escapeRegex(value).replace(/\s+/g, '\\s*')
      addPattern(`(?:^|[^A-Za-z0-9])${words}(?:$|[^A-Za-z0-9])`)
    }
  }

  const codes = [code, alpha3, ...(REGION_CODE_ALIASES[code] || [])].filter(Boolean)
  addPattern(`(?:^|[^A-Za-z0-9])(?:${codes.map(escapeRegex).join('|')})(?:[0-9]+)?(?:$|[^A-Za-z])`)

  const flag = record.flag && String(record.flag).length <= 8 && /[\u{1F1E6}-\u{1F1FF}]/u.test(String(record.flag))
    ? String(record.flag)
    : makeFlagEmoji(code)
  if (flag) addPattern(escapeRegex(flag))

  const zhLabel = chineseNames[0] || nativeName || englishName
  const name = REGION_LABEL_OVERRIDES[code] || `${code}${zhLabel}`
  return {
    code,
    alpha3,
    name,
    englishName,
    regex: new RegExp(patterns.join('|'), 'i'),
    filter: `(?i)(?:${patterns.join('|')})`,
    icon: `https://flagcdn.com/w80/${code.toLowerCase()}.png`,
    aliases: filteredAliases
  }
}

async function loadRegionDefinitions() {
  const dataset = await getCountryDataset()
  const definitions = dataset
    .map(buildCountryRegion)
    .filter(Boolean)

  // Kosovo 使用 XK/XKX 非 ISO 正式分配代码，单独补充，避免在线数据源遗漏。
  if (!definitions.some((item) => item.code === 'XK')) {
    const kosovo = buildCountryRegion({
      name: 'Kosovo', alpha2Code: 'XK', alpha3Code: 'XKX',
      nativeName: '科索沃', flag: '🇽🇰', altSpellings: ['Republic of Kosovo']
    })
    if (kosovo) definitions.push(kosovo)
  }

  // 去重，API 偶尔包含别名条目或重复记录时避免生成重复策略组。
  const byCode = new Map()
  definitions.forEach((item) => {
    if (!byCode.has(item.code)) byCode.set(item.code, item)
  })
  allRegionDefinitions = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code))

  if (regionSet === 'all') {
    regionDefinitions = allRegionDefinitions
  } else {
    const enabledRegions = stringToArray(regionSet).map((value) => {
      const code = String(value).slice(0, 2).toUpperCase()
      return regionCodeAliases[code] || code
    })
    regionDefinitions = allRegionDefinitions.filter((region) => enabledRegions.includes(region.code))
  }

  console.log(`[REGION] 当前启用 ${regionDefinitions.length}/${allRegionDefinitions.length} 个国家/地区策略组`)
}

// ==========================================
// 🚀 核心优化：纯净高速 Fake-IP DNS 模块
// ==========================================
const dnsConfig = {
  enable: true,
  listen: ipv6 ? ':53' : '0.0.0.0:53', // :53 使用 IPv4/IPv6 通配监听
  ipv6: ipv6, // 与顶层 ipv6 开关联动，允许 AAAA 解析

  'independent-cache': true,
  'cache-size': 8192,
  'fallback-cache': false,

  'log-level': logLevel,
  'prefer-h3': false, // 关闭 H3，防止海外 QUIC DNS 超时
  'use-hosts': true,
  'use-system-hosts': true,
  'respect-rules': false, // Fake-IP 模式下设为 false 避免解析混乱

  'enhanced-mode': 'fake-ip',
  'fake-ip-range': '198.18.0.0/16',
  ...(ipv6 ? { 'fake-ip-range6': 'fdfe:dcba:9876::1/64' } : {}),
  'fake-ip-filter-mode': 'blacklist',

  'fake-ip-filter': [
    '*.lan',
    '*.local',
    '*.market.xiaomi.com',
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

  // 默认 nameserver 反转设计：境外域名真实解析（HTTPS-RR/TXT/SRV、fake-ip-filter
  // 白名单域名）经"默认节点"走 Cloudflare DoH，加密且不被污染。
  // 注意：不要改用 geosite:geolocation-!cn 的 policy 实现——该分类约 10 万域名，
  // 低内存路由器（<1GB，如 900MB ARM 设备）加载时必 OOM（已实测）
  nameserver: ['https://1.1.1.1/dns-query#默认节点'],
  'default-nameserver': defaultDNS,
  'direct-nameserver': directDNS,
  // 节点域名解析跟随 chinaDNS（AGH 优选+加密备路；关闭 AGH 时为纯 DoH，不再明文）
  'proxy-server-nameserver': chinaDNS,

  // 彻底移除 fallback 与 fallback-filter，杜绝 5 秒 context deadline 超时！

  'nameserver-policy': {
    'geosite:private': 'system',
    // DNS 服务商域名明文直解（bootstrap）：打断 AGH→mihomo→AGH 循环依赖，
    // 仅服务商自身域名，不含任何用户查询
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

const ruleProviders = {
  applications: {
    ...ruleProviderCommon,
    behavior: 'classical',
    format: 'text',
    url: `${githubProxy}https://github.com/DustinWin/ruleset_geodata/raw/refs/heads/mihomo-ruleset/applications.list`,
    path: './ruleset/DustinWin/applications.list',
  },
}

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
      // ⭐ 核心修复：必须添加 no-resolve，杜绝 DNS 泄漏！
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

  config.proxies = config?.proxies || []

  const proxies = config.proxies
  const proxyCount = proxies.length

  const proxyProviderCount =
    typeof config?.['proxy-providers'] === 'object'
      ? Object.keys(config['proxy-providers']).length
      : 0
  const configuredSubscriptionCount =
    subscriptions && typeof subscriptions === 'object'
      ? Object.values(subscriptions).filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)).length
      : 0

  if (proxyCount === 0 && proxyProviderCount === 0 && configuredSubscriptionCount === 0) {
    throw new Error('配置文件中未找到任何代理或有效订阅')
  }

  config['allow-lan'] = allowLan
  config['bind-address'] = allowLan ? '*' : '127.0.0.1'
  config['mode'] = 'rule'
  // 顶层开关同时控制 DNS AAAA、Fake-IP IPv6 地址与 TUN IPv6 接口。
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

  // IPv6 TUN 地址仅在启用双栈时写入，关闭 IPv6 时保持原有 IPv4 行为。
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
  const providerKeys = Object.keys(config['proxy-providers'] || {})

  if (typeof subscriptions === 'object' && subscriptions !== null) {
    const entries = Object.entries(subscriptions).filter(([, cfg]) => {
      const url = cfg && cfg.url
      return url && typeof url === 'string' && /^https?:\/\//.test(url)
    })

    if (entries.length > 0) {
      config['proxy-providers'] = config['proxy-providers'] || {}

      entries.forEach(([key, cfg]) => {
        if (!providerKeys.includes(key)) providerKeys.push(key)

        const provider = {
          type: cfg.type || 'http',
          url: cfg.url,
          interval: cfg.interval || 86400,
          'health-check': {
            enable: true,
            url: 'https://www.gstatic.com/generate_204',
            interval: checkInterval
          },
        }

        if (cfg.override && cfg.override['additional-prefix']) {
          provider.override = {
            'additional-prefix': cfg.override['additional-prefix']
          }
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
  // 3.3 本地代理分类：国家/地区 + 家宽/住宅 + 其他
  // ==========================================
  const regionGroups = {}
  regionDefinitions.forEach((region) => {
    regionGroups[region.name] = { ...region, proxies: [] }
  })

  const acceptedProxyNames = []
  const residentialProxies = []
  const otherProxies = []
  const primaryRegex = /(?:自建|free)/i
  const residentialRegex = new RegExp(residentialFilter, 'i')

  for (let i = 0; i < proxyCount; i++) {
    const proxy = proxies[i]
    const name = proxy && proxy.name
    if (!name || typeof name !== 'string') continue
    if (name === '直连' || isAdInfoNode(name)) continue

    if (excludeHighPercentage) {
      const match = multiplierRegex.exec(name)
      if (match) {
        const ratio = parseFloat(match[1] || match[2])
        if (!Number.isNaN(ratio) && ratio > globalRatioLimit) continue
      }
    }

    acceptedProxyNames.push(name)

    if (residentialRegex.test(name)) residentialProxies.push(name)

    let matched = false
    for (const region of regionDefinitions) {
      if (region.regex.test(name)) {
        regionGroups[region.name].proxies.push(name)
        matched = true
        break
      }
    }

    if (!matched) otherProxies.push(name)
  }

  const unique = (values) => [...new Set(values.filter(Boolean))]
  const allLocalProxyNames = unique(acceptedProxyNames)
  const localResidentialNames = unique(residentialProxies)
  const hasProviders = providerKeys.length > 0
  const hasResidentialNodes = localResidentialNames.length > 0 || hasProviders
  const hasOtherNodes = otherProxies.length > 0 || hasProviders

  // ==========================================
  // 3.4 构建全球国家/地区测速组
  // ==========================================
  const generatedRegionGroups = []
  const regionGroupNames = []
  const selectedRegionPattern = regionDefinitions
    .map((region) => `(?:${region.filter.replace(/^\(\?i\)/, '')})`)
    .join('|')
  const otherExcludeParts = []
  if (selectedRegionPattern) otherExcludeParts.push(`(?:${selectedRegionPattern})`)
  otherExcludeParts.push(`(?:${residentialFilter})`)
  const otherExcludeFilter = `(?i)(?:${otherExcludeParts.join('|')})`

  regionDefinitions.forEach((region) => {
    const localNames = unique(regionGroups[region.name].proxies)
    if (localNames.length > 0 || hasProviders) {
      const group = {
        ...groupBaseOption,
        name: region.name,
        type: 'url-test',
        tolerance: 0,
        icon: region.icon,
        proxies: localNames
      }
      if (hasProviders) {
        group.use = providerKeys
        group.filter = region.filter
      }
      generatedRegionGroups.push(group)
      regionGroupNames.push(region.name)
    }
  })

  // 其他节点排除已单独分组的地区节点和住宅节点；未选中的国家节点仍会留在此组。
  if (hasOtherNodes) {
    const otherGroup = {
      ...groupBaseOption,
      name: '其他节点',
      type: 'url-test',
      tolerance: 0,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png',
      proxies: unique(otherProxies)
    }
    if (hasProviders) {
      otherGroup.use = providerKeys
      otherGroup['exclude-filter'] = otherExcludeFilter
    }
    generatedRegionGroups.push(otherGroup)
  }

  // ==========================================
  // 3.5 构建功能策略组
  // ==========================================
  const functionalGroups = []

  // 1. 主节点：本地自建/free + 订阅中匹配自建/free 的节点。
  const primaryProxies = allLocalProxyNames.filter((name) => primaryRegex.test(name))
  const hasPrimaryNode = enablePrimaryNode && (primaryProxies.length > 0 || hasProviders)

  if (hasPrimaryNode) {
    const primaryGroup = {
      ...groupBaseOption,
      name: '主节点',
      type: 'url-test',
      tolerance: 50,
      proxies: primaryProxies,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/United_States.png'
    }
    if (hasProviders) {
      primaryGroup.use = providerKeys
      primaryGroup.filter = '(?i)自建|free'
    }
    functionalGroups.push(primaryGroup)
  }
    // 2. 家宽/住宅：本地和订阅节点统一进入该组，自动测速排序。
  if (hasResidentialNodes) {
    const residentialGroup = {
      ...groupBaseOption,
      name: '家宽/住宅',
      type: 'url-test',
      tolerance: 0,
      proxies: localResidentialNames,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png'
    }
    if (hasProviders) {
      residentialGroup.use = providerKeys
      residentialGroup.filter = `(?i)(?:${residentialFilter})`
    }
    functionalGroups.push(residentialGroup)
  }

  // 3. 备用节点：汇总所有国家/地区最快节点组，再由 url-test 比较地区延迟。
  // Mihomo 原生没有“每个国家实时提取前 N 个节点”的 top-N 策略组参数；
  // 此处用嵌套 url-test 组动态代表各地区当前最快节点，不伪造静态延迟排名。
  const backupCandidates = [...regionGroupNames]
  if (hasOtherNodes) backupCandidates.push('其他节点')
  if (backupCandidates.length === 0) backupCandidates.push('直连')

  const backupGroup = {
    ...groupBaseOption,
    name: '备用节点',
    type: 'url-test',
    tolerance: 0,
    proxies: unique(backupCandidates),
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png'
  }
  functionalGroups.push(backupGroup)

  // 4. 默认节点：主节点 -> 全球备用节点 -> 家宽/住宅。
  const defaultCandidates = []
  if (hasPrimaryNode) defaultCandidates.push('主节点')
  defaultCandidates.push('备用节点')
  if (hasResidentialNodes) defaultCandidates.push('家宽/住宅')

  const defaultNodeGroup = {
    ...groupBaseOption,
    name: '默认节点',
    type: 'fallback',
    proxies: defaultCandidates,
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Proxy.png'
  }
  functionalGroups.push(defaultNodeGroup)

  // 4. 服务策略组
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
      groupProxies = ['REJECT', '直连', '默认节点', '备用节点']
    } else if (svc.key === 'openai' || svc.key === 'crypto') {
      groupProxies = hasPrimaryNode
        ? ['默认节点', '备用节点', ...(hasResidentialNodes ? ['家宽/住宅'] : []), '主节点', ...regionGroupNames, ...(hasOtherNodes ? ['其他节点'] : []), '直连']
        : ['默认节点', '备用节点', ...(hasResidentialNodes ? ['家宽/住宅'] : []), ...regionGroupNames, ...(hasOtherNodes ? ['其他节点'] : []), '直连']
      svc._isStrictRegion = false
    } else {
      groupProxies = ['默认节点', '备用节点', ...(hasResidentialNodes ? ['家宽/住宅'] : []), ...regionGroupNames, ...(hasOtherNodes ? ['其他节点'] : []), '直连']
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

    if (hasProviders) {
      group.use = providerKeys
    }

    functionalGroups.push(group)
  })

  // ==========================================
  // 3.6 通用兜底策略组 (IP 规则沉底)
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
      proxies: unique(['默认节点', '备用节点', ...(hasResidentialNodes ? ['家宽/住宅'] : []), '国内网站', ...allLocalProxyNames]),
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Dark/GlobalMedia.png'
    }),

    buildFixedGroup({
      name: '国内网站',
      type: 'select',
      proxies: unique(['直连', '默认节点', '备用节点', ...(hasResidentialNodes ? ['家宽/住宅'] : []), ...allLocalProxyNames]),
      url: 'https://wifi.vivo.com.cn/generate_204',
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/China_Map.png'
    })
  )

  // ==========================================
  // 3.7 组装最终结果
  // ==========================================
  config['proxy-groups'] = [...functionalGroups, ...generatedRegionGroups]
  config['rules'] = rules
  config['rule-providers'] = ruleProviders

  return config
}

// ==========================================
// 4. Sub-Store 运行器兼容层
// 文件脚本必须使用 async operator，先获取/读取地区数据库，再生成 YAML。
// 非 Sub-Store 环境没有对应 HTTP/缓存 API 时自动使用兜底地区数据。
// ==========================================
async function operator(input) {
  if (Array.isArray(input)) throw new Error('$content is not defined')

  if (enable) await loadRegionDefinitions()

  if (input && (input.$files || input.$content)) {
    const { $files, $options, $file } = input
    let $content = input.$content

    if (['mihomoConfig', 'mihomoProfile'].includes($file && $file.type)) {
      let config
      if ($content) {
        try {
          config = ProxyUtils.yaml.safeLoad($content)
        } catch (error) {
          console.log(`[CONFIG] YAML 解析失败: ${error.message ?? error}`)
          throw error
        }
      }
      $content = ProxyUtils.yaml.safeDump(main(config || {}))
    }

    return { $content, $files, $options, $file }
  }

  return main(input || {})
}
