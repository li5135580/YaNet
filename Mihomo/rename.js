
/**
 * Ultimate Sub-Store Rename Script
 *
 * 最终格式：
 * 🇨🇦Solare01 01丨2607..:102
 *
 * 规则：
 * 1. 提取 URI 中 # 后第一个 - 之前的全部内容。
 * 2. 原始节点名称中的数字完整保留。
 * 3. 自动重复编号独立生成，从 01 开始。
 * 4. 国家后缀优先于 GeoIP。
 * 5. 国家后缀无法识别时使用 GeoIP。
 * 6. GeoIP 失败时使用节点名称关键词。
 * 7. IPv6 显示首尾段，例如 2607..:102。
 * 8. IPv4 显示首尾段，例如 1.2..4。
 * 9. 最终只显示一个国旗，不显示协议类型。
 * 10. 支持 IPv4 / IPv6、域名解析、缓存及并发去重。
 */

async function operator(proxies = [], targetPlatform, context) {

  // =========================================================
  // 1. 配置
  // =========================================================

  const CONFIG = {
    IPWHO_TIMEOUT: 5000,
    IPSB_TIMEOUT: 5000,
    DNS_TIMEOUT: 5000,

    GEOIP_CONCURRENCY: 8,
    DNS_CONCURRENCY: 5,

    DNS_ENABLE: true,
    SHOW_IP: true,

    CACHE_TTL: 7 * 24 * 60 * 60 * 1000,
    CACHE_KEY: "ultimate_substore_rename_cache_v7",

    SEPARATOR: "丨"
  };

  // =========================================================
  // 2. 基础工具
  // =========================================================

  const cleanText = value => {
    if (value === undefined || value === null) return "";
    return String(value).trim();
  };

  const safeDecode = value => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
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

    if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
      ip = ip.replace(/:\d+$/, "");
    }

    if (isIPv4(ip) || isIPv6(ip)) {
      return ip.toLowerCase();
    }

    return "";
  };

  const isPublicIP = value => {
    const ip = normalizeIP(value);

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
      if (/^fe[89ab]/i.test(lower)) return false;
      if (lower.startsWith("ff")) return false;

      return true;
    }

    return false;
  };

  // =========================================================
  // 3. 国家代码与国旗
  // =========================================================

  const COUNTRY_ALIASES = {
    UK: "GB",
    USA: "US",
    ENGLAND: "GB",
    KOREA: "KR",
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

  const countryCodeToFlag = code => {
    code = normalizeCountryCode(code);

    if (!code) return "";

    return String.fromCodePoint(
      ...[...code].map(char => 127397 + char.charCodeAt(0))
    );
  };

  // =========================================================
  // 4. 国家关键词备用识别
  // =========================================================

  const COUNTRY_KEYWORDS = [
    { code: "US", patterns: [/美国/i, /\bUSA\b/i, /\bUS\b/i, /United States/i] },
    { code: "CA", patterns: [/加拿大/i, /\bCanada\b/i] },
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
    { code: "CH", patterns: [/瑞士/i, /\bSwitzerland\b/i] },
    { code: "IT", patterns: [/意大利/i, /\bItaly\b/i] },
    { code: "ES", patterns: [/西班牙/i, /\bSpain\b/i] },
    { code: "SE", patterns: [/瑞典/i, /\bSweden\b/i] },
    { code: "NO", patterns: [/挪威/i, /\bNorway\b/i] },
    { code: "FI", patterns: [/芬兰/i, /\bFinland\b/i] },
    { code: "IE", patterns: [/爱尔兰/i, /\bIreland\b/i] },
    { code: "BR", patterns: [/巴西/i, /\bBrazil\b/i] },
    { code: "MX", patterns: [/墨西哥/i, /\bMexico\b/i] }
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
  // 5. 节点名称解析
  // =========================================================

  /**
   * 示例：
   *
   * Solare01-us
   * name        = Solare01
   * countryCode = US
   *
   * Solare01-jp
   * name        = Solare01
   * countryCode = JP
   *
   * Solare-us
   * name        = Solare
   * countryCode = US
   *
   * 重要：
   * 不删除节点名称末尾数字。
   * 自动重复编号在后续独立生成。
   */

  const parseFragment = fragment => {
    let raw = safeDecode(cleanText(fragment));

    raw = raw.replace(/^#+/, "").trim();

    if (!raw) {
      return {
        name: "未命名节点",
        countryCode: ""
      };
    }

    // 只使用第一个 - 作为分界
    const dashIndex = raw.indexOf("-");

    let rawName = raw;
    let suffix = "";

    if (dashIndex >= 0) {
      rawName = raw.substring(0, dashIndex);
      suffix = raw.substring(dashIndex + 1);
    }

    // 从后缀第一个分段提取两位国家代码
    const suffixMatch = suffix.match(/^([a-z]{2})(?:[-_]|$)/i);

    const countryCode = suffixMatch
      ? normalizeCountryCode(suffixMatch[1])
      : "";

    // 完整保留原始节点名称，包括末尾数字
    let name = cleanText(rawName);

    name = name.replace(
      /^[\s|丨\-_,;]+|[\s|丨\-_,;]+$/g,
      ""
    );

    name = name.replace(/\s+/g, " ").trim();

    if (!name) {
      name = "未命名节点";
    }

    return {
      name,
      countryCode
    };
  };

  // =========================================================
  // 6. 提取 URI
  // =========================================================

  const collectStrings = (obj, output = [], depth = 0) => {
    if (depth > 6 || obj === null || obj === undefined) {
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

  const PROTOCOL_REGEX =
    /^(?:ss|ssr|vmess|vless|trojan|hysteria2?|tuic|socks5?|http|https):\/\//i;

  const extractURI = proxy => {
    const strings = collectStrings(proxy);

    return strings.find(value =>
      PROTOCOL_REGEX.test(cleanText(value))
    ) || "";
  };

  const extractURIFragment = uri => {
    if (!uri) return "";

    const index = uri.lastIndexOf("#");

    if (index < 0) return "";

    return safeDecode(uri.substring(index + 1)).trim();
  };

  // =========================================================
  // 7. 获取节点名称
  // =========================================================

  const extractNodeInfo = proxy => {
    const uri = extractURI(proxy);
    const fragment = extractURIFragment(uri);

    if (fragment) {
      return parseFragment(fragment);
    }

    // URI fragment 不存在时使用 Sub-Store 常见字段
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

      if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(value)) {
        continue;
      }

      if (/^[0-9a-f:]+$/i.test(value) && value.includes(":")) {
        continue;
      }

      return parseFragment(value);
    }

    return {
      name: "未命名节点",
      countryCode: ""
    };
  };

  // =========================================================
  // 8. 提取服务器 IP 或域名
  // =========================================================

  const extractServerFromURI = uri => {
    if (!uri) return "";

    let text = uri.trim();

    text = text.split("#")[0];
    text = text.split("?")[0];

    const atIndex = text.lastIndexOf("@");

    if (atIndex >= 0) {
      text = text.substring(atIndex + 1);
    } else {
      text = text.replace(/^[a-z0-9+.-]+:\/\//i, "");

      if (text.includes("@")) {
        text = text.substring(text.lastIndexOf("@") + 1);
      }
    }

    text = text.split("/")[0];

    // IPv6：[2607:e0c0:6:4::102]:25736
    const ipv6Match = text.match(
      /^\[([0-9a-f:]+)\](?::\d+)?$/i
    );

    if (ipv6Match) {
      return normalizeIP(ipv6Match[1]);
    }

    // IPv4: 1.2.3.4:443
    const ipv4Match = text.match(
      /^((?:\d{1,3}\.){3}\d{1,3})(?::\d+)?$/
    );

    if (ipv4Match) {
      return normalizeIP(ipv4Match[1]);
    }

    const directIP = normalizeIP(text);

    if (directIP) return directIP;

    const domainMatch = text.match(
      /^([a-z0-9.-]+)(?::\d+)?$/i
    );

    if (domainMatch) {
      return domainMatch[1].toLowerCase();
    }

    return "";
  };

  const extractServer = proxy => {
    const uri = extractURI(proxy);
    const fromURI = extractServerFromURI(uri);

    if (fromURI) return fromURI;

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
  // 9. IP 简略显示
  // =========================================================

  const shortenIP = value => {
    const ip = normalizeIP(value);

    if (!ip) return "";

    if (isIPv6(ip)) {
      const parts = ip.split(":").filter(Boolean);

      if (!parts.length) return "";

      return `${parts[0]}..:${parts[parts.length - 1]}`;
    }

    if (isIPv4(ip)) {
      const parts = ip.split(".");

      return `${parts[0]}.${parts[1]}..${parts[3]}`;
    }

    return "";
  };

  // =========================================================
  // 10. HTTP 请求
  // =========================================================

  const httpGet = (url, timeout = 5000) => {
    return new Promise(resolve => {
      let completed = false;
      let timer = null;

      const finish = value => {
        if (completed) return;

        completed = true;

        if (timer) clearTimeout(timer);

        resolve(value);
      };

      timer = setTimeout(() => finish(null), timeout);

      const callback = (error, response, body) => {
        if (error) {
          finish(null);
          return;
        }

        let result = body;

        if (!result && response && response.body) {
          result = response.body;
        }

        try {
          if (typeof result === "string") {
            finish(JSON.parse(result));
          } else {
            finish(result || null);
          }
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
                "User-Agent": "Sub-Store-Rename/7.0",
                "Accept": "application/json"
              }
            },
            callback
          );

          return;
        }

        if (typeof fetch === "function") {
          fetch(url)
            .then(response => {
              if (!response.ok) throw new Error("HTTP error");
              return response.json();
            })
            .then(data => finish(data))
            .catch(() => finish(null));

          return;
        }

        finish(null);
      } catch {
        finish(null);
      }
    });
  };

  // =========================================================
  // 11. 持久化缓存
  // =========================================================

  const memoryCache = new Map();
  const pendingGeoIP = new Map();
  const pendingDNS = new Map();

  const loadCache = () => {
    try {
      if (
        typeof $persistentStore !== "undefined" &&
        $persistentStore &&
        typeof $persistentStore.read === "function"
      ) {
        const raw = $persistentStore.read(CONFIG.CACHE_KEY);

        if (!raw) return;

        const parsed = JSON.parse(raw);

        if (parsed && typeof parsed === "object") {
          for (const [key, value] of Object.entries(parsed)) {
            memoryCache.set(key, value);
          }
        }
      }
    } catch {
      // 忽略缓存读取错误
    }
  };

  const saveCache = () => {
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
      // 忽略缓存写入错误
    }
  };

  loadCache();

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
  // 12. DNS 查询
  // =========================================================

  const resolveDomain = async domain => {
    if (!CONFIG.DNS_ENABLE || !domain) return [];

    domain = cleanText(domain).toLowerCase();

    if (!domain || isIPv4(domain) || isIPv6(domain)) {
      return [];
    }

    if (pendingDNS.has(domain)) {
      return pendingDNS.get(domain);
    }

    const task = (async () => {
      const cacheKey = `dns:${domain}`;
      const cached = getCache(cacheKey);

      if (cached) return cached;

      const urls = [
        `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`,
        `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=AAAA`
      ];

      const responses = await Promise.all(
        urls.map(url => httpGet(url, CONFIG.DNS_TIMEOUT))
      );

      const ips = [];

      for (const response of responses) {
        if (!response || !Array.isArray(response.Answer)) {
          continue;
        }

        for (const answer of response.Answer) {
          const ip = normalizeIP(answer.data);

          if (ip && isPublicIP(ip)) {
            ips.push(ip);
          }
        }
      }

      const result = unique(ips);

      if (result.length) {
        setCache(cacheKey, result);
      }

      return result;
    })();

    pendingDNS.set(domain, task);

    try {
      return await task;
    } finally {
      pendingDNS.delete(domain);
    }
  };

  // =========================================================
  // 13. IPWho.is 主查询
  // =========================================================

  const queryIPWho = async ip => {
    const url =
      `https://ipwho.is/${encodeURIComponent(ip)}`;

    const result = await httpGet(url, CONFIG.IPWHO_TIMEOUT);

    if (!result || result.success === false) {
      return null;
    }

    const code = normalizeCountryCode(
      result.country_code || result.countryCode
    );

    if (!code) return null;

    return {
      code,
      country: result.country || "",
      source: "IPWho.is"
    };
  };

  // =========================================================
  // 14. IP.SB 备用查询
  // =========================================================

  const queryIPSB = async ip => {
    const url =
      `https://api.ip.sb/geoip/${encodeURIComponent(ip)}`;

    const result = await httpGet(url, CONFIG.IPSB_TIMEOUT);

    if (!result) return null;

    const code = normalizeCountryCode(
      result.country_code || result.countryCode
    );

    if (!code) return null;

    return {
      code,
      country: result.country || "",
      source: "IP.SB"
    };
  };

  // =========================================================
  // 15. GeoIP 查询与并发去重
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
      let result = await queryIPWho(ip);

      if (!result) {
        result = await queryIPSB(ip);
      }

      if (result) {
        setCache(cacheKey, result);
        return result;
      }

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
  // 16. 并发控制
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
  // 17. 收集节点信息
  // =========================================================

  const nodeData = proxies.map((proxy, index) => {
    const nodeInfo = extractNodeInfo(proxy);
    const server = extractServer(proxy);

    return {
      proxy,
      index,
      name: nodeInfo.name,
      suffixCountry: nodeInfo.countryCode,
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
        item.ip =
          ips.find(isIPv4) ||
          ips.find(isIPv6) ||
          "";
      }
    }
  }

  // =========================================================
  // 19. GeoIP 查询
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
    // 第一优先级：节点名称中的国家后缀
    if (item.suffixCountry) {
      return item.suffixCountry;
    }

    // 第二优先级：服务器 IP 的 GeoIP 结果
    const geo = item.ip ? geoMap.get(item.ip) : null;

    if (geo && geo.code) {
      return geo.code;
    }

    // 第三优先级：节点名称国家关键词
    return detectCountryFromText(item.name);
  };

  // =========================================================
  // 21. 独立生成重复编号
  // =========================================================

  /**
   * 以完整基础名称分组，不删除原始名称中的数字。
   *
   * Solare01-us -> 基础名称 Solare01
   * Solare01-us -> 基础名称 Solare01
   * Solare02-us -> 基础名称 Solare02
   *
   * 最终：
   * Solare01 01
   * Solare01 02
   * Solare02 01
   */

  const nameCounter = new Map();

  const numberedNodes = nodeData.map(item => {
    const key = item.name.toLowerCase();

    const current = (nameCounter.get(key) || 0) + 1;

    nameCounter.set(key, current);

    return {
      ...item,
      duplicateNumber: String(current).padStart(2, "0")
    };
  });

  // =========================================================
  // 22. 生成最终名称
  // =========================================================

  const result = numberedNodes.map(item => {
    const countryCode = getCountryCode(item);

    // 只生成一个国旗
    const flag = countryCodeToFlag(countryCode);

    const ipText = CONFIG.SHOW_IP
      ? shortenIP(item.ip)
      : "";

    // 保留原始节点名称，独立追加重复编号
    const numberedName =
      `${item.name} ${item.duplicateNumber}`;

    let finalName = `${flag}${numberedName}`;

    if (ipText) {
      finalName += `${CONFIG.SEPARATOR}${ipText}`;
    }

    return {
      ...item.proxy,
      name: finalName,
      remarks: finalName
    };
  });

  // =========================================================
  // 23. 保存缓存并返回
  // =========================================================

  saveCache();

  return result;
}
