
/**
 * Ultimate Sub-Store Rename Script
 *
 * 最终格式：
 * 🇨🇦Solare 01丨2607..:102
 *
 * 功能：
 * 1. 从节点 URI 的 #fragment 提取原始节点名称。
 * 2. Solare01-us -> Solare 01，-us 只用于国家代码备用判断。
 * 3. IPWho.is 主 GeoIP，IP.SB 备用 GeoIP。
 * 4. 支持 IPv4 / IPv6。
 * 5. 支持域名通过 DNS over HTTPS 解析 IP。
 * 6. GeoIP 国家结果优先于节点名称中的国家后缀。
 * 7. IP 简略显示：IPv6 2607..:102，IPv4 1.2..4。
 * 8. 自动生成国家旗帜。
 * 9. 重复节点名称自动编号，避免最终名称冲突。
 * 10. 内存缓存、持久化缓存、并发请求去重。
 * 11. 不在最终名称中显示协议类型。
 */

async function operator(proxies = [], targetPlatform, context) {
  // =========================================================
  // 1. 配置
  // =========================================================

  const CONFIG = {
    // GeoIP
    IPWHO_TIMEOUT: 5000,
    IPSB_TIMEOUT: 5000,

    // DNS
    DNS_TIMEOUT: 5000,
    DNS_ENABLE: true,

    // 缓存有效期
    CACHE_TTL: 7 * 24 * 60 * 60 * 1000,

    // 并发限制
    GEOIP_CONCURRENCY: 8,
    DNS_CONCURRENCY: 5,

    // 是否显示简略 IP
    SHOW_IP: true,

    // 是否保留无法识别 IP 的节点
    KEEP_NODE_WITHOUT_IP: true,

    // 持久化缓存名称
    CACHE_KEY: "ultimate_substore_geoip_cache_v5",

    // 节点名称分隔符
    SEPARATOR: "丨",

    // 是否给完全重名的节点增加编号
    ENABLE_DUPLICATE_NUMBER: true
  };

  // =========================================================
  // 2. 基础工具
  // =========================================================

  const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

  const safeDecode = value => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };

  const cleanText = value => {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  };

  const unique = array => [...new Set(array.filter(Boolean))];

  const isIPv4 = ip => {
    const parts = String(ip).split(".");
    if (parts.length !== 4) return false;

    return parts.every(part => {
      if (!/^\d{1,3}$/.test(part)) return false;
      const n = Number(part);
      return n >= 0 && n <= 255;
    });
  };

  const isIPv6 = ip => {
    ip = String(ip || "").replace(/^\[|\]$/g, "");

    if (!ip.includes(":")) return false;
    if (!/^[0-9a-f:.]+$/i.test(ip)) return false;

    // IPv4-mapped IPv6
    if (ip.includes(".")) {
      const last = ip.substring(ip.lastIndexOf(":") + 1);
      if (!isIPv4(last)) return false;
    }

    return ip.split(":").length <= 8;
  };

  const normalizeIP = value => {
    let ip = cleanText(value);

    ip = ip.replace(/^\[|\]$/g, "");
    ip = ip.replace(/^https?:\/\//i, "");
    ip = ip.split("/")[0];
    ip = ip.split("?")[0];
    ip = ip.split("#")[0];

    // IPv4:port
    if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
      ip = ip.replace(/:\d+$/, "");
    }

    if (isIPv4(ip) || isIPv6(ip)) {
      return ip.toLowerCase();
    }

    return "";
  };

  const isPublicIP = ip => {
    ip = normalizeIP(ip);
    if (!ip) return false;

    if (isIPv4(ip)) {
      const p = ip.split(".").map(Number);
      const [a, b] = p;

      if (a === 0 || a === 10 || a === 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a >= 224) return false;

      return true;
    }

    if (isIPv6(ip)) {
      const lower = ip.toLowerCase();

      if (lower === "::" || lower === "::1") return false;
      if (lower.startsWith("fc") || lower.startsWith("fd")) return false;
      if (lower.startsWith("fe8") ||
          lower.startsWith("fe9") ||
          lower.startsWith("fea") ||
          lower.startsWith("feb")) return false;
      if (lower.startsWith("ff")) return false;

      return true;
    }

    return false;
  };

  // =========================================================
  // 3. 国家代码与国旗
  // =========================================================

  const countryCodeToFlag = code => {
    code = cleanText(code).toUpperCase();

    if (!/^[A-Z]{2}$/.test(code)) return "";

    return String.fromCodePoint(
      ...[...code].map(char => 127397 + char.charCodeAt(0))
    );
  };

  const COUNTRY_ALIASES = {
    UK: "GB",
    USA: "US",
    UKINGDOM: "GB",
    ENGLAND: "GB",
    KOREA: "KR",
    SOUTH_KOREA: "KR",
    NORTH_KOREA: "KP",
    RUSSIA: "RU",
    VIETNAM: "VN",
    TURKEY: "TR",
    UAE: "AE"
  };

  const normalizeCountryCode = code => {
    code = cleanText(code).toUpperCase();

    if (!code) return "";

    if (COUNTRY_ALIASES[code]) {
      return COUNTRY_ALIASES[code];
    }

    return /^[A-Z]{2}$/.test(code) ? code : "";
  };

  // =========================================================
  // 4. 节点名称处理
  // =========================================================

  /**
   * 先从原始名称中提取 -xx 国家代码，
   * 再清理显示名称。
   *
   * 例如：
   * Solare01-us
   * name        = Solare 01
   * countryCode = US
   */
  const splitNodeLabel = value => {
    let raw = cleanText(value);

    raw = safeDecode(raw);
    raw = raw.replace(/^#+/, "").trim();

    let countryCode = "";

    const suffixMatch = raw.match(/^(.*?)-([a-z]{2})$/i);

    if (suffixMatch) {
      countryCode = normalizeCountryCode(suffixMatch[2]);
      raw = suffixMatch[1].trim();
    }

    return {
      name: cleanNodeLabel(raw),
      countryCode
    };
  };

  /**
   * 清理节点名称，但不再负责识别国家后缀。
   */
  const cleanNodeLabel = value => {
    let name = cleanText(value);

    name = safeDecode(name);

    // 移除 URI 前缀
    name = name.replace(
      /^(?:ss|ssr|vmess|vless|trojan|hysteria2?|tuic|socks5?|http|https):\/\//i,
      ""
    );

    // 清理两端特殊字符
    name = name.replace(/^[\s|丨\-_,;]+|[\s|丨\-_,;]+$/g, "");

    // Solare01 -> Solare 01
    name = name.replace(
      /^([a-z\u4e00-\u9fa5]+)(\d+)$/i,
      "$1 $2"
    );

    // 英文字母和数字之间增加空格
    name = name.replace(
      /([a-zA-Z])(\d+)/g,
      "$1 $2"
    );

    // 连续空格整理
    name = name.replace(/\s+/g, " ").trim();

    return name;
  };

  // =========================================================
  // 5. 从节点对象中提取 URI
  // =========================================================

  const collectStrings = (obj, output = [], depth = 0) => {
    if (depth > 5 || obj === null || obj === undefined) {
      return output;
    }

    if (typeof obj === "string") {
      output.push(obj);
      return output;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) {
        collectStrings(item, output, depth + 1);
      }
      return output;
    }

    if (typeof obj === "object") {
      for (const value of Object.values(obj)) {
        collectStrings(value, output, depth + 1);
      }
    }

    return output;
  };

  const extractURI = proxy => {
    const strings = collectStrings(proxy);

    const protocols =
      /^(?:ss|ssr|vmess|vless|trojan|hysteria2?|tuic|socks5?|http|https):\/\//i;

    return strings.find(value => protocols.test(value.trim())) || "";
  };

  const extractURIFragment = uri => {
    if (!uri || typeof uri !== "string") return "";

    const index = uri.lastIndexOf("#");

    if (index < 0) return "";

    return safeDecode(uri.substring(index + 1)).trim();
  };

  // =========================================================
  // 6. 提取节点名称
  // =========================================================

  const extractNodeName = proxy => {
    const uri = extractURI(proxy);
    const fragment = extractURIFragment(uri);

    if (fragment) {
      return splitNodeLabel(fragment);
    }

    const candidates = [
      proxy.remarks,
      proxy.remark,
      proxy.tag,
      proxy.displayName,
      proxy.nodeName,
      proxy.alias,
      proxy.name,
      proxy.ps
    ];

    for (const candidate of candidates) {
      const value = cleanText(candidate);

      if (!value) continue;

      // 避免把服务器地址当成节点名称
      if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(value)) {
        continue;
      }

      if (/^[0-9a-f:]+$/i.test(value) && value.includes(":")) {
        continue;
      }

      return splitNodeLabel(value);
    }

    return {
      name: "未命名节点",
      countryCode: ""
    };
  };

  // =========================================================
  // 7. 提取服务器地址
  // =========================================================

  const extractServerFromURI = uri => {
    if (!uri) return "";

    let text = uri.trim();

    // 去掉 fragment
    text = text.split("#")[0];

    // 去掉 query
    text = text.split("?")[0];

    // VLESS / Trojan / HY2 等 URI
    const atIndex = text.lastIndexOf("@");

    if (atIndex >= 0) {
      text = text.substring(atIndex + 1);
    } else {
      text = text.replace(/^[a-z0-9+.-]+:\/\//i, "");

      // SS 链接可能是 base64 格式，无法直接提取时返回空
      if (text.includes("@")) {
        text = text.substring(text.lastIndexOf("@") + 1);
      }
    }

    // 去除路径
    text = text.split("/")[0];

    // [IPv6]:port
    const ipv6Match = text.match(/^\[([0-9a-f:]+)\](?::\d+)?$/i);

    if (ipv6Match) {
      return normalizeIP(ipv6Match[1]);
    }

    // IPv4:port
    const ipv4Match = text.match(/^((?:\d{1,3}\.){3}\d{1,3})(?::\d+)?$/);

    if (ipv4Match) {
      return normalizeIP(ipv4Match[1]);
    }

    // 不带端口的 IP
    const directIP = normalizeIP(text);

    if (directIP) return directIP;

    // 域名
    const domainMatch = text.match(/^([a-z0-9.-]+)(?::\d+)?$/i);

    if (domainMatch) {
      return domainMatch[1].toLowerCase();
    }

    return "";
  };

  const extractServer = proxy => {
    const uri = extractURI(proxy);
    const uriServer = extractServerFromURI(uri);

    if (uriServer) return uriServer;

    const candidates = [
      proxy.server,
      proxy.address,
      proxy.host,
      proxy.hostname,
      proxy.ip
    ];

    for (const candidate of candidates) {
      const value = cleanText(candidate);
      if (!value) continue;

      const ip = normalizeIP(value);
      if (ip) return ip;

      if (/^[a-z0-9.-]+$/i.test(value)) {
        return value.toLowerCase();
      }
    }

    return "";
  };

  // =========================================================
  // 8. IP 简略显示
  // =========================================================

  const shortenIP = value => {
    const ip = normalizeIP(value);

    if (!ip) return "";

    if (isIPv6(ip)) {
      const parts = ip.split(":").filter(Boolean);

      if (parts.length === 0) return ip;

      const first = parts[0];
      const last = parts[parts.length - 1];

      return `${first}..:${last}`;
    }

    if (isIPv4(ip)) {
      const parts = ip.split(".");

      return `${parts[0]}.${parts[1]}..${parts[3]}`;
    }

    return "";
  };

  // =========================================================
  // 9. HTTP 请求
  // =========================================================

  const httpGet = (url, timeout = 5000) => {
    return new Promise(resolve => {
      let completed = false;

      const finish = value => {
        if (completed) return;
        completed = true;
        resolve(value);
      };

      const timer = setTimeout(() => finish(null), timeout);

      const callback = (error, response, body) => {
        clearTimeout(timer);

        if (error) {
          finish(null);
          return;
        }

        let result = body;

        if (typeof result !== "string") {
          result = cleanText(result);
        }

        if (!result && response && response.body) {
          result = response.body;
        }

        try {
          finish(
            typeof result === "string"
              ? JSON.parse(result)
              : result
          );
        } catch {
          finish(null);
        }
      };

      try {
        if (
          typeof $httpClient !== "undefined" &&
          $httpClient &&
          typeof $httpClient.get === "function"
        ) {
          $httpClient.get(
            {
              url,
              timeout,
              headers: {
                "User-Agent": "Sub-Store-Rename/5.0",
                "Accept": "application/json"
              }
            },
            callback
          );

          return;
        }

        if (typeof fetch === "function") {
          fetch(url, {
            method: "GET",
            signal: AbortSignal.timeout
              ? AbortSignal.timeout(timeout)
              : undefined
          })
            .then(response => response.json())
            .then(data => {
              clearTimeout(timer);
              finish(data);
            })
            .catch(() => {
              clearTimeout(timer);
              finish(null);
            });

          return;
        }

        clearTimeout(timer);
        finish(null);
      } catch {
        clearTimeout(timer);
        finish(null);
      }
    });
  };

  // =========================================================
  // 10. 持久化缓存
  // =========================================================

  const memoryCache = new Map();
  const pendingGeoIP = new Map();
  const pendingDNS = new Map();

  const loadPersistentCache = () => {
    try {
      if (
        typeof $persistentStore !== "undefined" &&
        $persistentStore &&
        typeof $persistentStore.read === "function"
      ) {
        const raw = $persistentStore.read(CONFIG.CACHE_KEY);

        if (raw) {
          const parsed = JSON.parse(raw);

          if (parsed && typeof parsed === "object") {
            for (const [key, value] of Object.entries(parsed)) {
              memoryCache.set(key, value);
            }
          }
        }
      }
    } catch {
      // 缓存读取失败不影响脚本运行
    }
  };

  const savePersistentCache = () => {
    try {
      if (
        typeof $persistentStore !== "undefined" &&
        $persistentStore &&
        typeof $persistentStore.write === "function"
      ) {
        const data = {};

        for (const [key, value] of memoryCache.entries()) {
          data[key] = value;
        }

        $persistentStore.write(
          JSON.stringify(data),
          CONFIG.CACHE_KEY
        );
      }
    } catch {
      // 缓存写入失败不影响脚本运行
    }
  };

  loadPersistentCache();

  const getCache = key => {
    const item = memoryCache.get(key);

    if (!item) return null;

    if (Date.now() - item.time > CONFIG.CACHE_TTL) {
      memoryCache.delete(key);
      return null;
    }

    return item.value;
  };

  const setCache = (key, value) => {
    memoryCache.set(key, {
      time: Date.now(),
      value
    });
  };

  // =========================================================
  // 11. 域名解析
  // =========================================================

  const resolveDomain = async domain => {
    if (!CONFIG.DNS_ENABLE || !domain) return [];

    const normalized = cleanText(domain).toLowerCase();

    if (!normalized || isIPv4(normalized) || isIPv6(normalized)) {
      return [];
    }

    if (pendingDNS.has(normalized)) {
      return pendingDNS.get(normalized);
    }

    const task = (async () => {
      const cacheKey = `dns:${normalized}`;
      const cached = getCache(cacheKey);

      if (cached) return cached;

      const urls = [
        `https://dns.google/resolve?name=${encodeURIComponent(normalized)}&type=A`,
        `https://dns.google/resolve?name=${encodeURIComponent(normalized)}&type=AAAA`
      ];

      const results = await Promise.all(
        urls.map(url => httpGet(url, CONFIG.DNS_TIMEOUT))
      );

      const ips = [];

      for (const result of results) {
        if (!result || !Array.isArray(result.Answer)) continue;

        for (const answer of result.Answer) {
          const ip = normalizeIP(answer.data);

          if (ip && isPublicIP(ip)) {
            ips.push(ip);
          }
        }
      }

      const output = unique(ips);

      if (output.length) {
        setCache(cacheKey, output);
      }

      return output;
    })();

    pendingDNS.set(normalized, task);

    try {
      return await task;
    } finally {
      pendingDNS.delete(normalized);
    }
  };

  // =========================================================
  // 12. IPWho.is GeoIP
  // =========================================================

  const queryIPWho = async ip => {
    const url =
      `https://ipwho.is/${encodeURIComponent(ip)}`;

    const result = await httpGet(url, CONFIG.IPWHO_TIMEOUT);

    if (!result || result.success === false) {
      return null;
    }

    const code = normalizeCountryCode(
      result.country_code ||
      result.countryCode
    );

    if (!code) return null;

    return {
      code,
      country: result.country || "",
      source: "IPWho.is"
    };
  };

  // =========================================================
  // 13. IP.SB 备用 GeoIP
  // =========================================================

  const queryIPSB = async ip => {
    const url =
      `https://api.ip.sb/geoip/${encodeURIComponent(ip)}`;

    const result = await httpGet(url, CONFIG.IPSB_TIMEOUT);

    if (!result) return null;

    const code = normalizeCountryCode(
      result.country_code ||
      result.countryCode
    );

    if (!code) return null;

    return {
      code,
      country: result.country || "",
      source: "IP.SB"
    };
  };

  // =========================================================
  // 14. GeoIP 查询与并发去重
  // =========================================================

  const queryGeoIP = async ip => {
    ip = normalizeIP(ip);

    if (!ip || !isPublicIP(ip)) return null;

    const cacheKey = `geo:${ip}`;
    const cached = getCache(cacheKey);

    if (cached) return cached;

    if (pendingGeoIP.has(ip)) {
      return pendingGeoIP.get(ip);
    }

    const task = (async () => {
      // 主查询：IPWho.is
      let result = await queryIPWho(ip);

      // 备用查询：IP.SB
      if (!result) {
        result = await queryIPSB(ip);
      }

      if (result) {
        setCache(cacheKey, result);
        return result;
      }

      // 失败也短暂缓存，避免反复请求
      setCache(cacheKey, {
        code: "",
        country: "",
        source: "failed"
      });

      return null;
    })();

    pendingGeoIP.set(ip, task);

    try {
      return await task;
    } finally {
      pendingGeoIP.delete(ip);
    }
  };

  // =========================================================
  // 15. 并发任务控制
  // =========================================================

  const runWithConcurrency = async (
    items,
    concurrency,
    worker
  ) => {
    const results = new Array(items.length);
    let index = 0;

    const workers = Array.from(
      {
        length: Math.min(concurrency, items.length)
      },
      async () => {
        while (true) {
          const current = index++;

          if (current >= items.length) break;

          try {
            results[current] = await worker(
              items[current],
              current
            );
          } catch {
            results[current] = null;
          }
        }
      }
    );

    await Promise.all(workers);

    return results;
  };

  // =========================================================
  // 16. 节点名称国家关键词备用识别
  // =========================================================

  const COUNTRY_KEYWORDS = [
    { code: "US", patterns: [/美国/i, /\bUSA\b/i, /\bUS\b/i, /United States/i] },
    { code: "CA", patterns: [/加拿大/i, /\bCanada\b/i, /\bCA\b/i] },
    { code: "GB", patterns: [/英国/i, /\bUK\b/i, /\bGB\b/i, /United Kingdom/i] },
    { code: "JP", patterns: [/日本/i, /\bJapan\b/i, /\bJP\b/i] },
    { code: "KR", patterns: [/韩国/i, /南韩/i, /\bKorea\b/i, /\bKR\b/i] },
    { code: "SG", patterns: [/新加坡/i, /\bSingapore\b/i, /\bSG\b/i] },
    { code: "HK", patterns: [/香港/i, /\bHong Kong\b/i, /\bHK\b/i] },
    { code: "TW", patterns: [/台湾/i, /台灣/i, /\bTaiwan\b/i, /\bTW\b/i] },
    { code: "DE", patterns: [/德国/i, /\bGermany\b/i, /\bDE\b/i] },
    { code: "FR", patterns: [/法国/i, /\bFrance\b/i, /\bFR\b/i] },
    { code: "NL", patterns: [/荷兰/i, /\bNetherlands\b/i, /\bNL\b/i] },
    { code: "RU", patterns: [/俄罗斯/i, /\bRussia\b/i, /\bRU\b/i] },
    { code: "AU", patterns: [/澳大利亚/i, /澳洲/i, /\bAustralia\b/i, /\bAU\b/i] },
    { code: "NZ", patterns: [/新西兰/i, /\bNew Zealand\b/i, /\bNZ\b/i] },
    { code: "IN", patterns: [/印度/i, /\bIndia\b/i, /\bIN\b/i] },
    { code: "TR", patterns: [/土耳其/i, /\bTurkey\b/i, /\bTR\b/i] },
    { code: "AE", patterns: [/阿联酋/i, /\bUAE\b/i, /\bAE\b/i] },
    { code: "TH", patterns: [/泰国/i, /\bThailand\b/i, /\bTH\b/i] },
    { code: "VN", patterns: [/越南/i, /\bVietnam\b/i, /\bVN\b/i] },
    { code: "MY", patterns: [/马来西亚/i, /\bMalaysia\b/i, /\bMY\b/i] },
    { code: "ID", patterns: [/印度尼西亚/i, /印尼/i, /\bIndonesia\b/i, /\bID\b/i] },
    { code: "PH", patterns: [/菲律宾/i, /\bPhilippines\b/i, /\bPH\b/i] },
    { code: "CH", patterns: [/瑞士/i, /\bSwitzerland\b/i, /\bCH\b/i] },
    { code: "IT", patterns: [/意大利/i, /\bItaly\b/i, /\bIT\b/i] },
    { code: "ES", patterns: [/西班牙/i, /\bSpain\b/i, /\bES\b/i] },
    { code: "SE", patterns: [/瑞典/i, /\bSweden\b/i, /\bSE\b/i] },
    { code: "NO", patterns: [/挪威/i, /\bNorway\b/i, /\bNO\b/i] },
    { code: "FI", patterns: [/芬兰/i, /\bFinland\b/i, /\bFI\b/i] },
    { code: "IE", patterns: [/爱尔兰/i, /\bIreland\b/i, /\bIE\b/i] },
    { code: "BR", patterns: [/巴西/i, /\bBrazil\b/i, /\bBR\b/i] },
    { code: "MX", patterns: [/墨西哥/i, /\bMexico\b/i, /\bMX\b/i] }
  ];

  const detectCountryFromText = text => {
    text = cleanText(text);

    if (!text) return "";

    for (const item of COUNTRY_KEYWORDS) {
      if (item.patterns.some(pattern => pattern.test(text))) {
        return item.code;
      }
    }

    return "";
  };

  // =========================================================
  // 17. 生成最终节点信息
  // =========================================================

  const nodeData = proxies.map((proxy, index) => {
    const nodeInfo = extractNodeName(proxy);
    const server = extractServer(proxy);

    return {
      proxy,
      index,
      name: nodeInfo.name || "未命名节点",
      suffixCountry: nodeInfo.countryCode || "",
      server,
      ip: normalizeIP(server)
    };
  });

  // =========================================================
  // 18. 域名解析
  // =========================================================

  const domains = unique(
    nodeData
      .filter(item => item.server && !normalizeIP(item.server))
      .map(item => item.server)
  );

  const domainResults = await runWithConcurrency(
    domains,
    CONFIG.DNS_CONCURRENCY,
    async domain => ({
      domain,
      ips: await resolveDomain(domain)
    })
  );

  const domainIPMap = new Map();

  for (const result of domainResults) {
    if (result) {
      domainIPMap.set(result.domain, result.ips || []);
    }
  }

  for (const item of nodeData) {
    if (!item.ip && item.server) {
      const ips = domainIPMap.get(item.server) || [];

      if (ips.length) {
        // 优先 IPv4；没有 IPv4 时使用 IPv6
        item.ip =
          ips.find(isIPv4) ||
          ips.find(isIPv6) ||
          "";
      }
    }
  }

  // =========================================================
  // 19. 批量 GeoIP 查询
  // =========================================================

  const allIPs = unique(
    nodeData
      .map(item => item.ip)
      .filter(ip => ip && isPublicIP(ip))
  );

  const geoResults = await runWithConcurrency(
    allIPs,
    CONFIG.GEOIP_CONCURRENCY,
    async ip => ({
      ip,
      geo: await queryGeoIP(ip)
    })
  );

  const geoMap = new Map();

  for (const result of geoResults) {
    if (result && result.geo) {
      geoMap.set(result.ip, result.geo);
    }
  }

  // =========================================================
  // 20. 国家识别优先级
  // =========================================================

  const getCountryCode = item => {
    // 第一优先级：真实 IP GeoIP 结果
    const geo = item.ip ? geoMap.get(item.ip) : null;

    if (geo && geo.code) {
      return geo.code;
    }

    // 第二优先级：节点名称末尾国家代码
    if (item.suffixCountry) {
      return item.suffixCountry;
    }

    // 第三优先级：节点名称关键词
    return detectCountryFromText(item.name);
  };

  // =========================================================
  // 21. 生成最终名称
  // =========================================================

  const outputNames = [];
  const duplicateCounter = new Map();
  const usedNames = new Set();

  for (const item of nodeData) {
    const countryCode = getCountryCode(item);
    const flag = countryCodeToFlag(countryCode);

    const ipText = CONFIG.SHOW_IP
      ? shortenIP(item.ip)
      : "";

    let output =
      `${flag}${item.name}`;

    if (ipText) {
      output += `${CONFIG.SEPARATOR}${ipText}`;
    }

    // 不追加协议类型字段
    // 最终格式：🇨🇦Solare 01丨2607..:102

    if (CONFIG.ENABLE_DUPLICATE_NUMBER) {
      const base = output;
      let count = (duplicateCounter.get(base) || 0) + 1;

      duplicateCounter.set(base, count);

      if (usedNames.has(output)) {
        do {
          const suffix = String(count).padStart(2, "0");
          output = `${base} ${suffix}`;
          count++;
        } while (usedNames.has(output));

        duplicateCounter.set(base, count - 1);
      }
    }

    usedNames.add(output);
    outputNames.push(output);
  }

  // =========================================================
  // 22. 返回结果
  // =========================================================

  const result = proxies.map((proxy, index) => {
    const newName = outputNames[index];

    return {
      ...proxy,
      name: newName,
      remarks: newName
    };
  });

  // 保存 GeoIP 缓存
  savePersistentCache();

  return result;
}
