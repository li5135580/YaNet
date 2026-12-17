/**
 * Sub-Store 精简稳定版 Mihomo 覆写脚本（完整服务规则组版）
 */

function stringToArray(val) {
  if (Array.isArray(val)) return val
  if (typeof val !== 'string') return []
  return val
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function makeFlagEmoji(code) {
  const upper = String(code || '').toUpperCase()
  if (upper === 'XK') return '🇽🇰'
  if (!/^[A-Z]{2}$/.test(upper)) return ''
  return String.fromCodePoint(...upper.split('').map((ch) => 127397 + ch.charCodeAt(0)))
}

// ==========================================
// 1. 默认参数与配置
// ==========================================

const _skipIps =
  '10.0.0.0/8;100.64.0.0/10;127.0.0.0/8;169.254.0.0/16;172.16.0.0/12;192.168.0.0/16;198.18.0.0/16;FC00::/7;FE80::/10;::/128;::1/128;FF00::/8'

const _proxyProviders = {}

const _chinaDohDns = 'https://doh.pub/dns-query;https://dns.alidns.com/dns-query'
const _chinaIpDns = '223.5.5.5;119.29.29.29'

const args =
  typeof $arguments !== 'undefined' && $arguments && typeof $arguments === 'object'
    ? $arguments
    : {}

const enable = args.enable ?? true
const ruleSet = args.ruleSet ?? 'all'
const regionSet = args.regionSet ?? 'all'
const excludeHighPercentage = args.excludeHighPercentage ?? true
const globalRatioLimit = Number(args.globalRatioLimit ?? 2)
const allowLan = Boolean(args.allowLan ?? false)
const ipv6 = Boolean(args.ipv6 ?? true)
const logLevel = args.logLevel ?? 'error'
const githubProxy = args.githubProxy ?? 'https://ghfast.top/'
const subscriptions =
  args.subscriptions && typeof args.subscriptions === 'object'
    ? args.subscriptions
    : _proxyProviders

const checkInterval = Number(args.checkInterval ?? 900)
const lazy = Boolean(args.lazy ?? true)
const enablePrimaryNode = Boolean(args.enablePrimaryNode ?? true)
const enableAdguardHome = Boolean(args.enableAdguardHome ?? false)
const adguardHomeDNS = args.adguardHomeDNS ?? '192.168.10.1:5335'

const defaultResidentialFilter =
  '(?:家宽|家用宽带|家庭宽带|住宅(?:IP)?|住宅线路|家用IP|家庭IP|Residential(?:\\s*IP)?|Home\\s*(?:Broadband|IP)|Static\\s*Residential|ISP[-_ ]?Residential)'

let residentialRegex
try {
  const rawFilter = String(args.residentialFilter ?? defaultResidentialFilter).replace(/^\(\?i\)/i, '')
  residentialRegex = new RegExp(rawFilter, 'i')
} catch (_) {
  residentialRegex = new RegExp(defaultResidentialFilter, 'i')
}

const skipIps = stringToArray(args.skipIps ?? _skipIps)
const defaultDNS = stringToArray(args.defaultDNS ?? _chinaIpDns)
let directDNS = stringToArray(args.directDNS ?? _chinaIpDns)
let chinaDNS = stringToArray(args.chinaDNS ?? _chinaDohDns)

if (enableAdguardHome && adguardHomeDNS) {
  chinaDNS = [adguardHomeDNS, ...chinaDNS]
  directDNS = [adguardHomeDNS, ...directDNS]
}

const ruleOptions = {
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

if (ruleSet !== 'all' && typeof ruleSet === 'string') {
  Object.keys(ruleOptions).forEach((k) => {
    ruleOptions[k] = false
  })
  ruleSet
    .split(';')
    .map((s) => s.trim())
    .forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(ruleOptions, key)) {
        ruleOptions[key] = true
      }
    })
}

// ==========================================
// 2. 地区定义
// ==========================================

const REGION_TABLE = [
  { code: 'HK', cn: '香港', aliases: ['香港', '港区', '中国香港', 'Hong Kong', 'HongKong', 'HKG'] },
  { code: 'MO', cn: '澳门', aliases: ['澳门', '澳門', '中国澳门', 'Macao', 'Macau', 'MFM'] },
  { code: 'TW', cn: '台湾', aliases: ['台湾', '台灣', '中国台湾', '中國台灣', 'Taiwan'] },
  { code: 'US', cn: '美国', aliases: ['美国', '美國', '美西', '美东', 'USA', 'United States', 'United States of America'] },
  { code: 'JP', cn: '日本', aliases: ['日本', '东京', '東京', '大阪', 'Japan', 'Tokyo', 'Osaka'] },
  { code: 'KR', cn: '韩国', aliases: ['韩国', '韓國', '南韩', '南韓', 'Korea', 'South Korea'] },
  { code: 'SG', cn: '新加坡', aliases: ['新加坡', '狮城', '獅城', 'Singapore'] },
  { code: 'GB', cn: '英国', aliases: ['英国', '英國', 'UK', 'Britain', 'Great Britain', 'England', 'United Kingdom'] },
  { code: 'DE', cn: '德国', aliases: ['德国', '德國', 'Germany'] },
  { code: 'MY', cn: '马来西亚', aliases: ['马来西亚', '馬來西亞', 'Malaysia'] },
  { code: 'TR', cn: '土耳其', aliases: ['土耳其', 'Türkiye', 'Turkey'] },
  { code: 'CA', cn: '加拿大', aliases: ['加拿大', 'Canada'] },
  { code: 'AU', cn: '澳大利亚', aliases: ['澳大利亚', '澳洲', '澳大利亞', 'Australia', 'Sydney', 'Melbourne'] },
  { code: 'FR', cn: '法国', aliases: ['法国', '法國', 'France'] },
  { code: 'NL', cn: '荷兰', aliases: ['荷兰', '荷蘭', 'Netherlands'] },
  { code: 'RU', cn: '俄罗斯', aliases: ['俄罗斯', '俄羅斯', 'Russia'] },
  { code: 'CN', cn: '中国', aliases: ['中国', '中國', '大陆', '大陸', 'China', 'Mainland China'] },
]

function buildRegions() {
  const selected =
    regionSet === 'all'
      ? null
      : new Set(
          stringToArray(regionSet).map((c) => {
            const up = String(c).trim().toUpperCase()
            return up === 'UK' ? 'GB' : up
          })
        )

  return REGION_TABLE.filter((r) => !selected || selected.has(r.code)).map((r) => {
    const emoji = makeFlagEmoji(r.code)
    const parts = [
      ...r.aliases.map((a) =>
        /[\u3400-\u9fff]/.test(a)
          ? escapeRegex(a)
          : `(?:^|[^A-Za-z0-9])${escapeRegex(a).replace(/\s+/g, '\\s*')}(?:$|[^A-Za-z0-9])`
      ),
      `(?:^|[^A-Za-z0-9])${escapeRegex(r.code)}(?:[0-9]+)?(?:$|[^A-Za-z])`,
      ...(emoji ? [escapeRegex(emoji)] : []),
    ]
    const filter = `(?i)(?:${parts.join('|')})`
    return {
      code: r.code,
      name: `${r.code}${r.cn}`,
      filter,
      regex: new RegExp(filter),
      icon: `https://flagcdn.com/w80/${r.code.toLowerCase()}.png`,
    }
  })
}

// ==========================================
// 3. 服务规则与节点过滤辅助函数
// ==========================================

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
  return adInfoKeywords.some((kw) => name.includes(kw)) || adInfoRegex.test(name)
}

const serviceConfigs = [
  {
    key: 'ads',
    name: '广告过滤',
    icon: 'https://raw.githubusercontent.com/Lanlan13-14/Icon-for-webui/main/block.png',
    reject: true,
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
        behavior: 'classical',
      },
      {
        key: 'category-ads-all_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.mrs`,
        path: './ruleset/metacubex/category-ads-all.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
  },
  {
    key: 'microsoft',
    name: '微软服务',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Microsoft.png',
    url: 'https://www.msftconnecttest.com/connecttest.txt',
    rules: [
      'RULE-SET,microsoft_cn_mrs,国内网站',
      'RULE-SET,microsoft_mrs,微软服务',
    ],
    providers: [
      {
        key: 'microsoft_cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/microsoft@cn.mrs`,
        path: './ruleset/metacubex/microsoft_cn.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
      {
        key: 'microsoft_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/microsoft.mrs`,
        path: './ruleset/metacubex/microsoft.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
    ],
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
      'RULE-SET,category-ai-chat-not-cn_mrs,国外AI',
    ],
    providers: [
      {
        key: 'ai_rules',
        url: `${githubProxy}https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/OpenAI/OpenAI.yaml`,
        path: './ruleset/blackmatrix7/openai.yaml',
        format: 'yaml',
        behavior: 'classical',
      },
      {
        key: 'jetbrains-ai_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/jetbrains-ai.mrs`,
        path: './ruleset/metacubex/jetbrains-ai.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
      {
        key: 'category-ai-not-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.mrs`,
        path: './ruleset/metacubex/category-ai-not-cn.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
      {
        key: 'category-ai-chat-not-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-chat-!cn.mrs`,
        path: './ruleset/metacubex/category-ai-chat-not-cn.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
    ],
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
        behavior: 'classical',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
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
        behavior: 'domain',
      },
    ],
  },
  {
    key: 'telegram',
    name: 'Telegram',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Telegram.png',
    url: 'https://www.telegram.org/img/website_icon.svg',
    rules: [
      'RULE-SET,telegram_domain_mrs,Telegram',
      'RULE-SET,telegram_ip_mrs,Telegram,no-resolve',
    ],
    providers: [
      {
        key: 'telegram_domain_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/telegram.mrs`,
        path: './ruleset/metacubex/telegram_domain.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
      {
        key: 'telegram_ip_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geoip/telegram.mrs`,
        path: './ruleset/metacubex/telegram_ip.mrs',
        format: 'mrs',
        behavior: 'ipcidr',
      },
    ],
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
        behavior: 'domain',
      },
    ],
  },
  {
    key: 'games',
    name: '游戏专用',
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Game.png',
    rules: [
      'RULE-SET,category-games-cn_mrs,国内网站',
      'RULE-SET,category-games_mrs,游戏专用',
    ],
    providers: [
      {
        key: 'category-games-cn_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-games@cn.mrs`,
        path: './ruleset/metacubex/category-games-cn.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
      {
        key: 'category-games_mrs',
        url: `${githubProxy}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-games.mrs`,
        path: './ruleset/metacubex/category-games.mrs',
        format: 'mrs',
        behavior: 'domain',
      },
    ],
  },
]

// ==========================================
// 4. 主处理函数
// ==========================================

function main(config) {
  if (!enable) return config || {}

  const cfg = config && typeof config === 'object' ? { ...config } : {}
  cfg.proxies = Array.isArray(cfg.proxies) ? [...cfg.proxies] : []
  cfg['proxy-providers'] =
    cfg['proxy-providers'] && typeof cfg['proxy-providers'] === 'object'
      ? { ...cfg['proxy-providers'] }
      : {}

  const validSubs = Object.entries(subscriptions).filter(
    ([, sub]) => sub && typeof sub.url === 'string' && /^https?:\/\//.test(sub.url)
  )

  for (const [key, sub] of validSubs) {
    cfg['proxy-providers'][key] = {
      type: sub.type || 'http',
      url: sub.url,
      interval: Number(sub.interval || 86400),
      'health-check': {
        enable: true,
        url: 'https://www.gstatic.com/generate_204',
        interval: checkInterval,
      },
      ...(sub.override && sub.override['additional-prefix']
        ? { override: { 'additional-prefix': sub.override['additional-prefix'] } }
        : {}),
    }
  }

  const providerKeys = Object.keys(cfg['proxy-providers'])
  const hasProviders = providerKeys.length > 0

  if (cfg.proxies.length === 0 && !hasProviders) {
    throw new Error('未找到任何可用代理节点或有效订阅提供者')
  }

  cfg['allow-lan'] = allowLan
  cfg['bind-address'] = allowLan ? '*' : '127.0.0.1'
  cfg.mode = 'rule'
  cfg.ipv6 = ipv6
  cfg['mixed-port'] = Number(cfg['mixed-port'] || 7890)
  cfg['unified-delay'] = true
  cfg['tcp-concurrent'] = true

  cfg.dns = {
    enable: true,
    listen: ipv6 ? ':53' : '0.0.0.0:53',
    ipv6,
    'independent-cache': true,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.0/16',
    ...(ipv6 ? { 'fake-ip-range6': 'fdfe:dcba:9876::1/64' } : {}),
    'fake-ip-filter': [
      '*.lan',
      '*.local',
      '+.msftconnecttest.com',
      '+.msftncsi.com',
      'geosite:private',
    ],
    nameserver: ['https://1.1.1.1/dns-query'],
    'default-nameserver': defaultDNS,
    'direct-nameserver': directDNS,
    'proxy-server-nameserver': chinaDNS,
    'nameserver-policy': {
      'geosite:private': 'system',
      'geosite:tld-cn,cn': chinaDNS,
    },
  }

  cfg.tun = {
    enable: true,
    stack: 'system',
    'auto-route': true,
    'auto-redirect': true,
    'auto-detect-interface': true,
    'strict-route': true,
    mtu: 1500,
    'route-exclude-address': skipIps.filter((ip) => ip !== '198.18.0.0/16'),
    'dns-hijack': ['any:53', 'tcp://any:53'],
  }

  if (!cfg.proxies.some((p) => p && p.name === '直连')) {
    cfg.proxies.push({ name: '直连', type: 'direct', udp: true })
  }

  const regions = buildRegions()
  const regionMap = new Map(regions.map((r) => [r.name, []]))
  const residentialProxies = []
  const otherProxies = []
  const acceptedNames = []
  const primaryRegex = /(?:自建|free)/i

  for (const proxy of cfg.proxies) {
    const name = proxy && proxy.name
    if (!name || typeof name !== 'string' || name === '直连') continue
    if (isAdInfoNode(name)) continue

    if (excludeHighPercentage) {
      const match = multiplierRegex.exec(name)
      if (match) {
        const ratio = parseFloat(match[1] || match[2])
        if (!Number.isNaN(ratio) && ratio > globalRatioLimit) continue
      }
    }

    acceptedNames.push(name)
    const isRes = residentialRegex.test(name)
    if (isRes) residentialProxies.push(name)

    let matched = false
    for (const r of regions) {
      if (r.regex.test(name)) {
        regionMap.get(r.name).push(name)
        matched = true
        break
      }
    }

    if (!matched && !isRes) {
      otherProxies.push(name)
    }
  }

  const unique = (arr) => [...new Set(arr.filter(Boolean))]
  const allLocalNames = unique(acceptedNames)
  const localResNames = unique(residentialProxies)
  const hasRes = localResNames.length > 0 || hasProviders
  const hasOther = otherProxies.length > 0 || hasProviders

  const groupBase = {
    interval: checkInterval,
    timeout: 3000,
    url: 'https://www.gstatic.com/generate_204',
    lazy,
    'max-failed-times': 3,
    hidden: false,
  }

  const regionGroups = []
  const regionGroupNames = []

  for (const r of regions) {
    const localNodes = unique(regionMap.get(r.name) || [])
    if (localNodes.length > 0 || hasProviders) {
      const grp = {
        ...groupBase,
        name: r.name,
        type: 'url-test',
        tolerance: 0,
        icon: r.icon,
      }
      if (localNodes.length > 0) grp.proxies = localNodes
      if (hasProviders) {
        grp.use = providerKeys
        grp.filter = r.filter
      }
      regionGroups.push(grp)
      regionGroupNames.push(r.name)
    }
  }

  if (hasOther) {
    const otherGrp = {
      ...groupBase,
      name: '其他节点',
      type: 'select',
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png',
    }
    if (otherProxies.length > 0) otherGrp.proxies = unique(otherProxies)
    if (hasProviders) otherGrp.use = providerKeys
    regionGroups.push(otherGrp)
  }

  const functionalGroups = []
  const primaryProxies = allLocalNames.filter((n) => primaryRegex.test(n))
  const hasPrimary = enablePrimaryNode && (primaryProxies.length > 0 || hasProviders)

  if (hasPrimary) {
    const pGrp = {
      ...groupBase,
      name: '主节点',
      type: 'url-test',
      tolerance: 50,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/United_States.png',
    }
    if (primaryProxies.length > 0) pGrp.proxies = primaryProxies
    if (hasProviders) {
      pGrp.use = providerKeys
      pGrp.filter = '(?i)自建|free'
    }
    functionalGroups.push(pGrp)
  }

  const backupCandidates = unique([
    ...regionGroupNames,
    ...(hasOther ? ['其他节点'] : []),
    ...(regionGroupNames.length === 0 && !hasOther ? ['直连'] : []),
  ])

  functionalGroups.push({
    ...groupBase,
    name: '备用节点',
    type: 'url-test',
    tolerance: 0,
    proxies: backupCandidates,
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Proxy.png',
  })

  functionalGroups.push({
    ...groupBase,
    name: '默认节点',
    type: 'fallback',
    proxies: unique([
      ...(hasPrimary ? ['主节点'] : []),
      '备用节点',
      ...(hasRes ? ['家宽住宅'] : []),
    ]),
    icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Proxy.png',
  })

  if (hasRes) {
    const resGrp = {
      ...groupBase,
      name: '家宽住宅',
      type: 'url-test',
      tolerance: 0,
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/Global.png',
    }
    if (localResNames.length > 0) resGrp.proxies = localResNames
    if (hasProviders) {
      resGrp.use = providerKeys
      resGrp.filter = residentialRegex.source
    }
    functionalGroups.push(resGrp)
  }

  const rules = ['GEOSITE,private,直连']
  const ruleProviders = {}

  for (const svc of serviceConfigs) {
    if (!ruleOptions[svc.key]) continue
    rules.push(...svc.rules)
    for (const p of svc.providers || []) {
      ruleProviders[p.key] = {
        type: 'http',
        format: p.format,
        behavior: p.behavior,
        interval: 86400,
        url: p.url,
        path: p.path,
      }
    }

    const baseProxies = svc.reject
      ? ['REJECT', '直连', '默认节点', '备用节点']
      : svc.key === 'openai' || svc.key === 'crypto'
        ? unique([
            '默认节点',
            '备用节点',
            ...(hasRes ? ['家宽住宅'] : []),
            ...(hasPrimary ? ['主节点'] : []),
            ...regionGroupNames,
            ...(hasOther ? ['其他节点'] : []),
            '直连',
          ])
        : unique([
            '默认节点',
            '备用节点',
            ...(hasRes ? ['家宽住宅'] : []),
            ...regionGroupNames,
            ...(hasOther ? ['其他节点'] : []),
            '直连',
          ])

    functionalGroups.push({
      ...groupBase,
      name: svc.name,
      type: 'select',
      icon: svc.icon,
      ...(svc.url ? { url: svc.url } : {}),
      proxies: baseProxies,
      ...(hasProviders ? { use: providerKeys } : {}),
    })
  }

  rules.push(
    'GEOIP,private,直连,no-resolve',
    'GEOSITE,cn,国内网站',
    'GEOIP,cn,国内网站,no-resolve',
    'MATCH,其他外网'
  )

  functionalGroups.push(
    {
      ...groupBase,
      name: '其他外网',
      type: 'select',
      proxies: unique(['默认节点', '备用节点', ...(hasRes ? ['家宽住宅'] : []), '国内网站', ...allLocalNames]),
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Dark/GlobalMedia.png',
      ...(hasProviders ? { use: providerKeys } : {}),
    },
    {
      ...groupBase,
      name: '国内网站',
      type: 'select',
      proxies: unique(['直连', '默认节点', '备用节点', ...(hasRes ? ['家宽住宅'] : []), ...allLocalNames]),
      url: 'https://wifi.vivo.com.cn/generate_204',
      icon: 'https://raw.githubusercontent.com/Koolson/Qure/master/IconSet/Color/China_Map.png',
      ...(hasProviders ? { use: providerKeys } : {}),
    }
  )

  cfg['proxy-groups'] = [...functionalGroups, ...regionGroups]
  cfg.rules = rules
  cfg['rule-providers'] = ruleProviders

  return cfg
}

// ==========================================
// 5. Sub-Store 兼容入口
// ==========================================

async function operator(input) {
  if (Array.isArray(input)) {
    throw new Error('$content is not defined')
  }

  if (input && (input.$files || input.$content)) {
    const { $files, $options, $file } = input
    let $content = input.$content

    if (['mihomoConfig', 'mihomoProfile'].includes($file && $file.type)) {
      let config = {}
      if ($content) {
        config = ProxyUtils.yaml.safeLoad($content)
      }
      $content = ProxyUtils.yaml.safeDump(main(config))
    }

    return { $content, $files, $options, $file }
  }

  return main(input || {})
}
