/**
 * Ultimate Sub-Store Rename Script (Strict Node Name Edition)
 *
 * 功能：
 * 1. 输出格式：国旗节点名称丨简略 IP（无 IP 时仅输出国旗和节点名称）
 * 2. GeoIP 主查询 IPWho.is，失败后使用 IP.SB 备用
 * 3. 支持 IPv4、IPv6、IPv4-Mapped IPv6
 * 4. 过滤非公网/特殊用途地址，避免无效 GeoIP 请求
 * 5. 域名节点可使用 Sub-Store 已解析的 _IP / _IPv4 / _IPv6 / _resolved_ips
 * 6. 地区识别优先级：GeoIP > 原始节点名称 > server > SNI > Host
 * 7. 严格提取节点名称：# 后或原名中第一个连字符（-）之前的内容（例：#自建绿云nat-V6-UUID -> 自建绿云nat）
 * 8. 简略地址提高区分度
 * 9. 重名严格编号（01、02...），并预留天然名称，避免编号覆盖其他节点名称
 * 10. 仅持久化成功缓存；失败不持久化，下一次执行重新查询；支持并发控制和请求限速
 * 11. 识别 Sub-Store 解析器兜底自动名（URI 丢失 #fragment 时生成，如 "Hysteria2 [IP]:端口"），
 *     简化为协议名，避免完整地址与简略 IP 重复出现
 */

async function operator(proxies = [], targetPlatform, context) {

  // ============================================================
  // 1. 基础配置
  // ============================================================

  const GEOIP_CACHE_PREFIX = "rename-ip-geoip-v5:";
  const GEOIP_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const GEOIP_TIMEOUT = 3500;
  const GEOIP_CONCURRENCY = 4;
  const GEOIP_MAX_UNIQUE_IPS = 60;
  const IPSB_MIN_INTERVAL = 250;
  const QUERY_RESOLVED_DOMAIN_IP = true;

  const nameClearRegex = /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;

  const safeString = (value) => {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  };

  const lower = (value) => safeString(value).toLowerCase();

  const decodeURIComponentSafe = (value) => {
    const text = safeString(value);
    try {
      return decodeURIComponent(text);
    } catch (error) {
      return text;
    }
  };

  const log = (message) => {
    try {
      console.log(`[Rename] ${message}`);
    } catch (error) {}
  };


  // ============================================================
  // 2. 国家代码、国旗和地区识别
  // ============================================================

  const countryCodeToFlag = (countryCode) => {
    const code = safeString(countryCode).toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return "";

    const specialFlags = {
      UK: "🇬🇧",
      XK: "🇽🇰"
    };

    if (specialFlags[code]) return specialFlags[code];

    const base = 0x1F1E6;
    const first = base + code.charCodeAt(0) - 65;
    const second = base + code.charCodeAt(1) - 65;

    return String.fromCodePoint(first, second);
  };

  const flagToCountryCode = (flag) => {
    const text = safeString(flag);
    if (text.length !== 4) return "";

    const first = text.charCodeAt(1);
    const second = text.charCodeAt(3);

    if (
      text.charCodeAt(0) !== 0xD83C ||
      text.charCodeAt(2) !== 0xD83C ||
      first < 0xDDE6 || first > 0xDDFF ||
      second < 0xDDE6 || second > 0xDDFF
    ) {
      return "";
    }

    return String.fromCharCode(
      65 + first - 0xDDE6,
      65 + second - 0xDDE6
    );
  };

  const COUNTRY_RULES = [
    { code: "HK", country: "香港", patterns: [/香港/i, /hong\s*kong/i, /\bhk\b/i] },
    { code: "JP", country: "日本", patterns: [/日本/i, /japan/i, /tokyo/i, /osaka/i, /saitama/i, /\bjp\b/i] },
    { code: "KR", country: "韩国", patterns: [/韩国/i, /南韩/i, /korea/i, /seoul/i, /\bkr\b/i] },
    { code: "TW", country: "台湾", patterns: [/台湾/i, /台灣/i, /taiwan/i, /taipei/i, /\btw\b/i] },
    { code: "SG", country: "新加坡", patterns: [/新加坡/i, /singapore/i, /\bsg\b/i] },
    { code: "US", country: "美国", patterns: [/美国/i, /美國/i, /united\s*states/i, /usa/i, /america/i, /los\s*angeles/i, /san\s*francisco/i, /new\s*york/i, /seattle/i, /\bus\b/i] },
    { code: "GB", country: "英国", patterns: [/英国/i, /英國/i, /united\s*kingdom/i, /great\s*britain/i, /london/i, /manchester/i, /\buk\b/i] },
    { code: "CA", country: "加拿大", patterns: [/加拿大/i, /canada/i, /toronto/i, /vancouver/i, /montreal/i, /\bca\b/i] },
    { code: "DE", country: "德国", patterns: [/德国/i, /德國/i, /germany/i, /frankfurt/i, /berlin/i, /\bde\b/i] },
    { code: "FR", country: "法国", patterns: [/法国/i, /法國/i, /france/i, /paris/i, /\bfr\b/i] },
    { code: "NL", country: "荷兰", patterns: [/荷兰/i, /荷蘭/i, /netherlands/i, /holland/i, /amsterdam/i, /\bnl\b/i] },
    { code: "CH", country: "瑞士", patterns: [/瑞士/i, /switzerland/i, /zurich/i, /geneva/i, /\bch\b/i] },
    { code: "AU", country: "澳大利亚", patterns: [/澳大利亚/i, /澳洲/i, /australia/i, /sydney/i, /melbourne/i, /\bau\b/i] },
    { code: "NZ", country: "新西兰", patterns: [/新西兰/i, /new\s*zealand/i, /auckland/i, /\bnz\b/i] },
    { code: "MY", country: "马来西亚", patterns: [/马来西亚/i, /malaysia/i, /kuala\s*lumpur/i, /\bmy\b/i] },
    { code: "TH", country: "泰国", patterns: [/泰国/i, /泰國/i, /thailand/i, /bangkok/i, /\bth\b/i] },
    { code: "VN", country: "越南", patterns: [/越南/i, /vietnam/i, /hanoi/i, /ho\s*chi\s*minh/i, /\bvn\b/i] },
    { code: "ID", country: "印度尼西亚", patterns: [/印度尼西亚/i, /印尼/i, /indonesia/i, /jakarta/i, /\bid\b/i] },
    { code: "PH", country: "菲律宾", patterns: [/菲律宾/i, /菲律賓/i, /philippines/i, /manila/i, /\bph\b/i] },
    { code: "IN", country: "印度", patterns: [/印度/i, /india/i, /mumbai/i, /delhi/i, /bengaluru/i] },
    { code: "RU", country: "俄罗斯", patterns: [/俄罗斯/i, /俄羅斯/i, /russia/i, /moscow/i, /\bru\b/i] },
    { code: "UA", country: "乌克兰", patterns: [/乌克兰/i, /烏克蘭/i, /ukraine/i, /kyiv/i, /\bua\b/i] },
    { code: "TR", country: "土耳其", patterns: [/土耳其/i, /turkey/i, /türkiye/i, /istanbul/i, /\btr\b/i] },
    { code: "AE", country: "阿联酋", patterns: [/阿联酋/i, /阿聯酋/i, /united\s*arab\s*emirates/i, /dubai/i, /\bae\b/i] },
    { code: "IL", country: "以色列", patterns: [/以色列/i, /israel/i, /tel\s*aviv/i, /\bil\b/i] },
    { code: "SA", country: "沙特阿拉伯", patterns: [/沙特/i, /saudi\s*arabia/i, /riyadh/i, /\bsa\b/i] },
    { code: "BR", country: "巴西", patterns: [/巴西/i, /brazil/i, /sao\s*paulo/i, /\bbr\b/i] },
    { code: "AR", country: "阿根廷", patterns: [/阿根廷/i, /argentina/i, /buenos\s*aires/i, /\bar\b/i] },
    { code: "MX", country: "墨西哥", patterns: [/墨西哥/i, /mexico/i, /\bmx\b/i] },
    { code: "ES", country: "西班牙", patterns: [/西班牙/i, /spain/i, /madrid/i, /barcelona/i, /\bes\b/i] },
    { code: "IT", country: "意大利", patterns: [/意大利/i, /義大利/i, /italy/i, /milan/i, /rome/i] },
    { code: "SE", country: "瑞典", patterns: [/瑞典/i, /sweden/i, /stockholm/i, /\bse\b/i] },
    { code: "NO", country: "挪威", patterns: [/挪威/i, /norway/i, /oslo/i] },
    { code: "FI", country: "芬兰", patterns: [/芬兰/i, /芬蘭/i, /finland/i, /helsinki/i, /\bfi\b/i] },
    { code: "DK", country: "丹麦", patterns: [/丹麦/i, /丹麥/i, /denmark/i, /copenhagen/i, /\bdk\b/i] },
    { code: "PL", country: "波兰", patterns: [/波兰/i, /波蘭/i, /poland/i, /warsaw/i, /\bpl\b/i] },
    { code: "CZ", country: "捷克", patterns: [/捷克/i, /czech/i, /prague/i, /\bcz\b/i] },
    { code: "AT", country: "奥地利", patterns: [/奥地利/i, /奧地利/i, /austria/i, /vienna/i, /\bat\b/i] },
    { code: "BE", country: "比利时", patterns: [/比利时/i, /比利時/i, /belgium/i, /brussels/i, /\bbe\b/i] },
    { code: "IE", country: "爱尔兰", patterns: [/爱尔兰/i, /愛爾蘭/i, /ireland/i, /dublin/i, /\bie\b/i] },
    { code: "PT", country: "葡萄牙", patterns: [/葡萄牙/i, /portugal/i, /lisbon/i, /\bpt\b/i] },
    { code: "GR", country: "希腊", patterns: [/希腊/i, /希臘/i, /greece/i, /athens/i, /\bgr\b/i] },
    { code: "RO", country: "罗马尼亚", patterns: [/罗马尼亚/i, /羅馬尼亞/i, /romania/i, /bucharest/i, /\bro\b/i] },
    { code: "BG", country: "保加利亚", patterns: [/保加利亚/i, /保加利亞/i, /bulgaria/i, /sofia/i, /\bbg\b/i] },
    { code: "IS", country: "冰岛", patterns: [/冰岛/i, /冰島/i, /iceland/i, /reykjavik/i, /\bis\b/i] },
    { code: "ZA", country: "南非", patterns: [/南非/i, /south\s*africa/i, /johannesburg/i, /\bza\b/i] },
    { code: "EG", country: "埃及", patterns: [/埃及/i, /egypt/i, /cairo/i, /\beg\b/i] },
    { code: "NG", country: "尼日利亚", patterns: [/尼日利亚/i, /尼日利亞/i, /nigeria/i, /lagos/i, /\bng\b/i] },
    { code: "KE", country: "肯尼亚", patterns: [/肯尼亚/i, /肯尼亞/i, /kenya/i, /nairobi/i, /\bke\b/i] },
    { code: "CL", country: "智利", patterns: [/智利/i, /chile/i, /santiago/i, /\bcl\b/i] },
    { code: "CO", country: "哥伦比亚", patterns: [/哥伦比亚/i, /哥倫比亞/i, /colombia/i, /bogota/i, /\bco\b/i] },
    { code: "KZ", country: "哈萨克斯坦", patterns: [/哈萨克斯坦/i, /哈薩克斯坦/i, /kazakhstan/i, /almaty/i, /\bkz\b/i] },
    { code: "PK", country: "巴基斯坦", patterns: [/巴基斯坦/i, /pakistan/i, /karachi/i, /\bpk\b/i] },
    { code: "BD", country: "孟加拉国", patterns: [/孟加拉/i, /bangladesh/i, /dhaka/i, /\bbd\b/i] },
    { code: "LK", country: "斯里兰卡", patterns: [/斯里兰卡/i, /斯里蘭卡/i, /sri\s*lanka/i, /colombo/i, /\blk\b/i] },
    { code: "NP", country: "尼泊尔", patterns: [/尼泊尔/i, /尼泊爾/i, /nepal/i, /kathmandu/i, /\bnp\b/i] },
    { code: "KH", country: "柬埔寨", patterns: [/柬埔寨/i, /cambodia/i, /phnom\s*penh/i, /\bkh\b/i] },
    { code: "LA", country: "老挝", patterns: [/老挝/i, /老撾/i, /laos/i, /vientiane/i, /\bla\b/i] },
    { code: "MM", country: "缅甸", patterns: [/缅甸/i, /緬甸/i, /myanmar/i, /yangon/i, /\bmm\b/i] },
    { code: "MO", country: "澳门", patterns: [/澳门/i, /澳門/i, /macao/i, /macau/i, /\bmo\b/i] },
    { code: "XK", country: "科索沃", patterns: [/科索沃/i, /kosovo/i, /\bxk\b/i] }
  ];

  const detectCountryInText = (value) => {
    const text = safeString(value);
    if (!text) return null;

    const flags = text.match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g);
    if (flags) {
      for (const flag of flags) {
        const code = flagToCountryCode(flag);
        if (code) {
          const known = COUNTRY_RULES.find(item => item.code === code);
          return {
            countryCode: code,
            country: known ? known.country : "",
            flag: countryCodeToFlag(code) || flag
          };
        }
      }
    }

    let best = null;
    let bestIndex = Infinity;

    for (const rule of COUNTRY_RULES) {
      for (const pattern of rule.patterns) {
        const match = pattern.exec(text);
        if (match && match.index < bestIndex) {
          bestIndex = match.index;
          best = rule;
        }
      }
    }

    if (!best) return null;

    return {
      countryCode: best.code,
      country: best.country,
      flag: countryCodeToFlag(best.code) || "🌍"
    };
  };

  const detectFallbackCountry = (proxy) => {
    const sources = [
      proxy && proxy.name,
      proxy && proxy.server,
      proxy && proxy.sni,
      proxy && proxy.host
    ];

    for (const source of sources) {
      const result = detectCountryInText(source);
      if (result) return result;
    }

    return {
      countryCode: "",
      country: "其他",
      flag: "🌍"
    };
  };


  // ============================================================
  // 3. 节点名称严格提取
  // ============================================================

  const stripLeadingCountryFlags = (value) => {
    return safeString(value)
      .replace(/^(?:\s*[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]\s*)+/, "")
      .trim();
  };

  // Sub-Store 解析器在 URI 丢失 #fragment（如 URI 断行被截断）时生成的兜底名，
  // 形如 "Hysteria2 [2607:e0c0:6:4::102]:25736" / "SS 1.2.3.4:8388"（协议名 服务器:端口）。
  // 此类名称只保留协议名，避免完整地址与后面的简略地址重复。
  const substoreFallbackNameRegex = /^[A-Za-z][A-Za-z0-9]*\s+\[?[^\s\]]+\]?:\d+$/;

  // 严格规则：
  // 1) 若含 #，取 # 后内容；若不含 #，取原名；
  // 2) 严格截取第一个连字符（-）之前的部分（如 "自建绿云nat-V6-UUID" -> "自建绿云nat"）；
  // 3) 清理首尾国旗与多余分隔符；
  // 4) Sub-Store 兜底自动名直接返回协议名。
  const extractNodeName = (proxy) => {
    const rawName = decodeURIComponentSafe(proxy && proxy.name).trim();
    if (!rawName) return "Node";

    const hashIndex = rawName.indexOf("#");
    let candidate = hashIndex !== -1
      ? rawName.slice(hashIndex + 1).trim()
      : rawName;

    if (substoreFallbackNameRegex.test(candidate)) {
      return candidate.split(/\s+/)[0] || "Node";
    }

    const dashIndex = candidate.indexOf("-");
    if (dashIndex >= 0) {
      candidate = candidate.slice(0, dashIndex).trim();
    }

    candidate = stripLeadingCountryFlags(candidate)
      .replace(/^[\s丨|｜:：,，/]+/, "")
      .replace(/[\s丨|｜]+$/, "")
      .trim();

    return candidate || "Node";
  };


  // ============================================================
  // 4. IPv4 / IPv6 解析、标准化与公网地址过滤
  // ============================================================

  const stripIPDecorations = (value) => {
    let ip = safeString(value);
    if (!ip) return "";

    const bracketMatch = ip.match(/^\[([^\]]+)\](?::\d+)?$/);
    if (bracketMatch) ip = bracketMatch[1];

    const ipv4PortMatch = ip.match(/^((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})$/);
    if (ipv4PortMatch) ip = ipv4PortMatch[1];

    const zoneIndex = ip.indexOf("%");
    if (zoneIndex !== -1) ip = ip.slice(0, zoneIndex);

    return ip.trim();
  };

  const parseIPv4 = (value) => {
    const ip = stripIPDecorations(value);
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return null;

    const parts = ip.split(".").map(Number);
    if (parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
      return null;
    }

    return parts;
  };

  const isValidIPv4 = (ip) => !!parseIPv4(ip);

  const parseIPv6 = (value) => {
    if (typeof value !== "string") return null;

    let ip = stripIPDecorations(value).toLowerCase();
    if (!ip || ip.indexOf(":") === -1) return null;

    if (ip.includes(".")) {
      const lastColon = ip.lastIndexOf(":");
      if (lastColon < 0) return null;

      const ipv4 = ip.slice(lastColon + 1);
      const octets = parseIPv4(ipv4);
      if (!octets) return null;

      const high = ((octets[0] << 8) | octets[1]).toString(16);
      const low = ((octets[2] << 8) | octets[3]).toString(16);
      ip = ip.slice(0, lastColon + 1) + high + ":" + low;
    }

    const compressionIndex = ip.indexOf("::");
    if (compressionIndex !== -1 && compressionIndex !== ip.lastIndexOf("::")) {
      return null;
    }

    let groups;

    if (compressionIndex !== -1) {
      const leftText = ip.slice(0, compressionIndex);
      const rightText = ip.slice(compressionIndex + 2);
      const left = leftText ? leftText.split(":") : [];
      const right = rightText ? rightText.split(":") : [];

      if ([...left, ...right].some(part => !/^[0-9a-f]{1,4}$/.test(part))) {
        return null;
      }

      const missing = 8 - left.length - right.length;
      if (missing < 1) return null;

      groups = [
        ...left,
        ...Array(missing).fill("0"),
        ...right
      ];
    } else {
      groups = ip.split(":");
      if (
        groups.length !== 8 ||
        groups.some(part => !/^[0-9a-f]{1,4}$/.test(part))
      ) {
        return null;
      }
    }

    if (groups.length !== 8) return null;
    return groups.map(part => part.padStart(4, "0"));
  };

  const normalizeIP = (value) => {
    const ip = stripIPDecorations(value);
    const ipv4 = parseIPv4(ip);

    if (ipv4) return ipv4.join(".");

    const groups = parseIPv6(ip);
    if (!groups) return "";

    const values = groups.map(part => parseInt(part, 16));
    const isIPv4Mapped =
      values.slice(0, 5).every(value => value === 0) &&
      values[5] === 0xffff;

    if (isIPv4Mapped) {
      const a = values[6] >> 8;
      const b = values[6] & 0xff;
      const c = values[7] >> 8;
      const d = values[7] & 0xff;
      return `${a}.${b}.${c}.${d}`;
    }

    return groups.join(":");
  };

  const ipv4ToNumber = (ip) => {
    const parts = parseIPv4(ip);
    if (!parts) return null;
    return parts.reduce((result, part) => result * 256 + part, 0) >>> 0;
  };

  const ipv4InCIDR = (ip, cidr) => {
    const parts = cidr.split("/");
    const network = ipv4ToNumber(parts[0]);
    const address = ipv4ToNumber(ip);
    const bits = Number(parts[1]);

    if (network === null || address === null || !Number.isInteger(bits)) return false;

    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (address & mask) >>> 0 === (network & mask) >>> 0;
  };

  const IPV4_NON_PUBLIC_CIDRS = [
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.0.2.0/24",
    "192.88.99.0/24",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "224.0.0.0/4",
    "240.0.0.0/4"
  ];

  const isPublicIPv4 = (ip) => {
    if (!isValidIPv4(ip)) return false;
    return !IPV4_NON_PUBLIC_CIDRS.some(cidr => ipv4InCIDR(ip, cidr));
  };

  const ipv6StartsWith = (values, prefixGroups) => {
    return prefixGroups.every((value, index) => values[index] === value);
  };

  const isPublicIPv6 = (ip) => {
    const groups = parseIPv6(ip);
    if (!groups) return false;

    const values = groups.map(part => parseInt(part, 16));
    const first = values[0];

    if (first < 0x2000 || first > 0x3fff) return false;

    if (ipv6StartsWith(values, [0x2001, 0x0db8])) return false;
    if (ipv6StartsWith(values, [0x2001, 0x0000])) return false;
    if (values[0] === 0x2001 && values[1] === 0x0002) return false;
    if (values[0] === 0x2001 && (values[1] & 0xfff0) === 0x0010) return false;
    if (values[0] === 0x2001 && (values[1] & 0xfff0) === 0x0020) return false;
    if (values[0] === 0x3fff && (values[1] & 0xf000) === 0x0000) return false;

    return true;
  };

  const isGeoIPEligibleIP = (ip) => {
    const normalized = normalizeIP(ip);
    if (!normalized) return false;

    if (isValidIPv4(normalized)) return isPublicIPv4(normalized);
    return isPublicIPv6(normalized);
  };

  const formatShortAddress = (rawAddress) => {
    const normalized = normalizeIP(rawAddress);
    if (!normalized) return "";

    if (isValidIPv4(normalized)) {
      const parts = normalized.split(".");
      return `${parts[0]}*${parts[3]}`;
    }

    const groups = parseIPv6(normalized);
    if (!groups) return "";

    const shortGroup = (group) => group.replace(/^0+/, "") || "0";
    return `${shortGroup(groups[0])}:${shortGroup(groups[7])}`;
  };


  // ============================================================
  // 5. 为节点选择 GeoIP 查询地址
  // ============================================================

  const flattenIPValues = (value, output = []) => {
    if (value === undefined || value === null || value === "") return output;

    if (Array.isArray(value)) {
      for (const item of value) flattenIPValues(item, output);
      return output;
    }

    if (typeof value === "object") {
      if (value.ip) flattenIPValues(value.ip, output);
      else if (value.address) flattenIPValues(value.address, output);
      return output;
    }

    const text = safeString(value);
    if (text) output.push(text);
    return output;
  };

  const getProxyAddressInfo = (proxy) => {
    const rawServer = safeString(proxy && proxy.server);
    const directIP = normalizeIP(rawServer);

    if (directIP) {
      return {
        lookupIP: isGeoIPEligibleIP(directIP) ? directIP : "",
        displayAddress: directIP,
        isDomain: false
      };
    }

    if (QUERY_RESOLVED_DOMAIN_IP && proxy && proxy._resolved !== false) {
      const resolvedCandidates = [];
      flattenIPValues(proxy._IP, resolvedCandidates);
      flattenIPValues(proxy._IPv4, resolvedCandidates);
      flattenIPValues(proxy._IPv6, resolvedCandidates);
      flattenIPValues(proxy._resolved_ips, resolvedCandidates);

      const uniqueCandidates = [...new Set(
        resolvedCandidates.map(normalizeIP).filter(Boolean)
      )];

      for (const candidate of uniqueCandidates) {
        if (isGeoIPEligibleIP(candidate)) {
          return {
            lookupIP: candidate,
            displayAddress: "",
            isDomain: true
          };
        }
      }
    }

    return {
      lookupIP: "",
      displayAddress: "",
      isDomain: true
    };
  };


  // ============================================================
  // 6. GeoIP HTTP、响应解析与缓存
  // ============================================================

  const geoipCache = new Map();

  const http =
    typeof $substore !== "undefined" &&
    $substore &&
    $substore.http
      ? $substore.http
      : null;

  const parseHTTPResponse = (response, providerName) => {
    const statusCode = Number(response && response.statusCode);

    if (
      Number.isFinite(statusCode) &&
      statusCode > 0 &&
      (statusCode < 200 || statusCode >= 300)
    ) {
      throw new Error(`${providerName} HTTP ${statusCode}`);
    }

    let body = response && response.body !== undefined
      ? response.body
      : response;

    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch (error) {
        throw new Error(`${providerName} 返回的不是有效 JSON`);
      }
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new Error(`${providerName} 返回内容为空或格式错误`);
    }

    if (
      body.data &&
      typeof body.data === "object" &&
      !body.country_code &&
      !body.countryCode
    ) {
      body = body.data;
    }

    return body;
  };

  const requestJSON = async (url, providerName) => {
    if (!http || typeof http.get !== "function") {
      throw new Error("$substore.http.get 不可用");
    }

    const response = await Promise.race([
      http.get({
        url,
        timeout: GEOIP_TIMEOUT,
        headers: {
          "Accept": "application/json",
          "User-Agent": "Sub-Store-IP-GeoIP-Rename/5.0"
        }
      }),
      new Promise((_, reject) => {
        setTimeout(
          () => reject(new Error(`${providerName} 请求超时`)),
          GEOIP_TIMEOUT
        );
      })
    ]);

    return parseHTTPResponse(response, providerName);
  };

  const normalizeGeoData = (countryCode, country, flag) => {
    const code = safeString(countryCode).toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return null;

    const generatedFlag = countryCodeToFlag(code);
    const resolvedFlag =
      (typeof flag === "string" && flag.trim()) ||
      generatedFlag ||
      "🌍";

    return {
      countryCode: code,
      country: safeString(country),
      flag: resolvedFlag
    };
  };

  const readPersistentCache = (cacheKey) => {
    try {
      if (
        typeof scriptResourceCache === "undefined" ||
        !scriptResourceCache
      ) {
        return null;
      }

      const cached = scriptResourceCache.get(cacheKey);
      if (cached === undefined || cached === null || cached === "") {
        return null;
      }

      let data = cached;

      if (typeof cached === "string") {
        try {
          data = JSON.parse(cached);
        } catch (error) {
          return null;
        }
      }

      if (!data || typeof data !== "object") return null;

      if (data.status === "failure") return null;

      const rawGeoData =
        data.status === "success" && data.data
          ? data.data
          : data;

      const normalized = normalizeGeoData(
        rawGeoData.countryCode || rawGeoData.country_code,
        rawGeoData.country || "",
        rawGeoData.flag || ""
      );

      return normalized
        ? { status: "success", data: normalized }
        : null;

    } catch (error) {
      return null;
    }
  };

  const writePersistentCache = (cacheKey, value, ttl) => {
    try {
      if (
        typeof scriptResourceCache !== "undefined" &&
        scriptResourceCache
      ) {
        scriptResourceCache.set(cacheKey, JSON.stringify(value), ttl);
      }
    } catch (error) {}
  };


  // ============================================================
  // 7. GeoIP 主查询：IPWho.is
  // ============================================================

  const queryIPWho = async (ip) => {
    const data = await requestJSON(
      `https://ipwho.is/${encodeURIComponent(ip)}`,
      "IPWho.is"
    );

    if (data.success === false) {
      throw new Error(
        safeString(data.message) || "IPWho.is 查询失败"
      );
    }

    const countryCode = safeString(
      data.country_code ||
      data.countryCode ||
      (data.geoLocation && data.geoLocation.countryCode)
    ).toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error(`IPWho.is 未返回有效 country_code（${ip}）`);
    }

    const apiFlag =
      (
        data.flag &&
        typeof data.flag === "object" &&
        (data.flag.emoji || data.flag.flag_Icon)
      ) ||
      (
        data.geoLocation &&
        data.geoLocation.flag &&
        data.geoLocation.flag.flag_Icon
      ) ||
      (typeof data.flag === "string" ? data.flag : "");

    const result = normalizeGeoData(
      countryCode,
      data.country ||
      (data.geoLocation && data.geoLocation.country) ||
      "",
      apiFlag
    );

    if (!result) {
      throw new Error("IPWho.is 返回的国家/地区数据无效");
    }

    return result;
  };


  // ============================================================
  // 8. IP.SB 备用查询
  // ============================================================

  let ipSbSlotQueue = Promise.resolve();
  let ipSbNextStartAt = 0;

  const waitForIPSBSlot = async () => {
    let unlock;
    const previous = ipSbSlotQueue;

    ipSbSlotQueue = new Promise(resolve => {
      unlock = resolve;
    });

    await previous;

    const now = Date.now();
    const waitMs = Math.max(0, ipSbNextStartAt - now);

    if (waitMs > 0) {
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }

    ipSbNextStartAt = Date.now() + IPSB_MIN_INTERVAL;
    unlock();
  };

  const queryIPSB = async (ip) => {
    await waitForIPSBSlot();

    const encodedURL = `https://api.ip.sb/geoip/${encodeURIComponent(ip)}`;
    const rawURL = `https://api.ip.sb/geoip/${ip}`;

    let data;

    try {
      data = await requestJSON(encodedURL, "IP.SB");
    } catch (firstError) {
      if (isValidIPv4(ip)) throw firstError;

      log(
        `IP.SB IPv6 编码路径失败，尝试原始 IPv6 路径：` +
        `${safeString(firstError && firstError.message || firstError)}`
      );

      await waitForIPSBSlot();
      data = await requestJSON(rawURL, "IP.SB IPv6 备用路径");
    }

    const countryCode = safeString(
      data.country_code ||
      data.countryCode ||
      data.country_code2 ||
      (data.geoLocation && data.geoLocation.countryCode)
    ).toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error(`IP.SB 未返回有效 country_code（${ip}）`);
    }

    const result = normalizeGeoData(
      countryCode,
      data.country ||
      (data.geoLocation && data.geoLocation.country) ||
      "",
      data.flag || ""
    );

    if (!result) {
      throw new Error("IP.SB 返回的国家/地区数据无效");
    }

    return result;
  };


  // ============================================================
  // 9. 统一 GeoIP 查询入口
  // ============================================================

  const getGeoData = async (ip) => {
    const normalizedIP = normalizeIP(ip);

    if (
      !normalizedIP ||
      !isGeoIPEligibleIP(normalizedIP)
    ) {
      return null;
    }

    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    const cacheKey = GEOIP_CACHE_PREFIX + normalizedIP;
    const persistent = readPersistentCache(cacheKey);

    if (persistent) {
      const cachedValue = persistent.status === "success"
        ? persistent.data
        : null;

      geoipCache.set(normalizedIP, cachedValue);
      return cachedValue;
    }

    let result = null;

    try {
      result = await queryIPWho(normalizedIP);
      log(
        `IPWho.is ${normalizedIP} -> ` +
        `${result.countryCode} ${result.flag}`
      );
    } catch (error) {
      log(
        `IPWho.is 失败 ${normalizedIP}：` +
        `${safeString(error && error.message || error)}`
      );
    }

    if (!result) {
      try {
        result = await queryIPSB(normalizedIP);
        log(
          `IP.SB 备用成功 ${normalizedIP} -> ` +
          `${result.countryCode} ${result.flag}`
        );
      } catch (error) {
        log(
          `IP.SB 备用失败 ${normalizedIP}：` +
          `${safeString(error && error.message || error)}`
        );
      }
    }

    if (result) {
      geoipCache.set(normalizedIP, result);

      writePersistentCache(
        cacheKey,
        {
          status: "success",
          data: result
        },
        GEOIP_CACHE_TTL
      );

      return result;
    }

    geoipCache.set(normalizedIP, null);
    return null;
  };


  // ============================================================
  // 10. 过滤信息节点、收集 IP 并执行批量查询
  // ============================================================

  const inputProxies = Array.isArray(proxies) ? proxies : [];

  const filteredProxies = inputProxies.filter(proxy => {
    return (
      proxy &&
      typeof proxy === "object" &&
      !nameClearRegex.test(safeString(proxy.name))
    );
  });

  const proxyAddressInfos = filteredProxies.map(getProxyAddressInfo);

  const uniqueIPs = [...new Set(
    proxyAddressInfos
      .map(info => info.lookupIP)
      .filter(ip => ip && isGeoIPEligibleIP(ip))
  )];

  const uncachedIPs = [];

  for (const ip of uniqueIPs) {
    const cacheKey = GEOIP_CACHE_PREFIX + ip;
    const cached = readPersistentCache(cacheKey);

    if (cached) {
      geoipCache.set(
        ip,
        cached.status === "success" ? cached.data : null
      );
    } else {
      uncachedIPs.push(ip);
    }
  }

  const requestIPs = uncachedIPs.slice(0, GEOIP_MAX_UNIQUE_IPS);
  const skippedIPCount = Math.max(
    0,
    uncachedIPs.length - requestIPs.length
  );

  log(
    `节点数 ${filteredProxies.length}；` +
    `唯一公网 IP ${uniqueIPs.length}；` +
    `缓存未命中 ${uncachedIPs.length}；` +
    `本次查询 ${requestIPs.length}`
  );

  if (skippedIPCount > 0) {
    log(
      `达到单次 GeoIP 查询上限，跳过 ${skippedIPCount} 个未缓存 IP。`
    );
  }

  for (
    let i = 0;
    i < requestIPs.length;
    i += GEOIP_CONCURRENCY
  ) {
    const batch = requestIPs.slice(i, i + GEOIP_CONCURRENCY);
    await Promise.all(batch.map(ip => getGeoData(ip)));
  }


  // ============================================================
  // 11. 生成基础名称
  // ============================================================

  const namedProxies = filteredProxies.map((proxy, index) => {
    const addressInfo = proxyAddressInfos[index];
    const lookupIP = addressInfo.lookupIP;

    const geoData = lookupIP
      ? (geoipCache.get(lookupIP) || null)
      : null;

    const fallbackCountry = detectFallbackCountry(proxy);
    const country = geoData || fallbackCountry;
    const flag = country && country.flag ? country.flag : "🌍";

    const nodeName = extractNodeName(proxy);
    const shortAddress = formatShortAddress(addressInfo.displayAddress);

    const baseName = shortAddress
      ? `${flag}${nodeName}丨${shortAddress}`
      : `${flag}${nodeName}`;

    return {
      proxy,
      baseName,
      nodeName,
      flag,
      shortAddress,
      duplicateKey: lower(nodeName),
      stableSortKey: [
        normalizeIP(proxy.server || "") || lower(proxy.server),
        safeString(proxy.port),
        lower(proxy.type),
        lower(proxy.sni),
        lower(proxy.host),
        safeString(proxy.uuid),
        safeString(proxy.password),
        safeString(proxy.token),
        safeString(proxy.auth)
      ].join("|")
    };
  });


  // ============================================================
  // 12. 严格重复名称编号
  // ============================================================

  const groups = new Map();

  for (const item of namedProxies) {
    if (!groups.has(item.duplicateKey)) {
      groups.set(item.duplicateKey, []);
    }

    groups.get(item.duplicateKey).push(item);
  }

  const reservedBaseNames = new Set(
    namedProxies.map(item => item.baseName)
  );

  const usedNames = new Set();
  const finalNameByItem = new Map();

  const buildFinalName = (item, sequence) => {
    const numberedNodeName = sequence
      ? `${item.nodeName} ${String(sequence).padStart(2, "0")}`
      : item.nodeName;

    return item.shortAddress
      ? `${item.flag}${numberedNodeName}丨${item.shortAddress}`
      : `${item.flag}${numberedNodeName}`;
  };

  for (const [duplicateKey, items] of groups.entries()) {
    if (items.length === 1) {
      const item = items[0];

      finalNameByItem.set(item, item.baseName);
      usedNames.add(item.baseName);
    }
  }

  for (const [duplicateKey, items] of groups.entries()) {
    if (items.length <= 1) continue;

    const sortedItems = items.slice().sort((a, b) => {
      if (a.stableSortKey < b.stableSortKey) return -1;
      if (a.stableSortKey > b.stableSortKey) return 1;
      return 0;
    });

    let sequence = 1;

    for (const item of sortedItems) {
      let candidate = buildFinalName(item, sequence);

      while (
        usedNames.has(candidate) ||
        reservedBaseNames.has(candidate)
      ) {
        sequence += 1;
        candidate = buildFinalName(item, sequence);
      }

      finalNameByItem.set(item, candidate);
      usedNames.add(candidate);
      sequence += 1;
    }
  }

  const outputNames = new Set();

  return namedProxies.map(item => {
    let finalName =
      finalNameByItem.get(item) || item.baseName;

    if (outputNames.has(finalName)) {
      let sequence = 1;
      let candidate = buildFinalName(item, sequence);

      while (
        outputNames.has(candidate) ||
        reservedBaseNames.has(candidate)
      ) {
        sequence += 1;
        candidate = buildFinalName(item, sequence);
      }

      finalName = candidate;
    }

    outputNames.add(finalName);
    item.proxy.name = finalName;

    return item.proxy;
  });
}

console.log(
  "Ultimate Sub-Store Rename Script（严格节点名截取版）加载完成"
);
