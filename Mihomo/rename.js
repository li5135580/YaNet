
/**
 * Ultimate Sub-Store Rename Script（IP.SB GeoIP 增强版）
 *
 * 功能：
 * 1. 通过 IP.SB 自动查询 IPv4 节点服务器的国家/地区代码
 * 2. GeoIP 查询结果优先于原节点名称、SNI、Host 中的地区关键词
 * 3. 根据查询到的地区更新国旗
 * 4. 保留原有「国旗 自建| 入口 | 协议」命名格式
 * 5. 保留信息节点过滤、入口 IP 简化、协议类型识别
 * 6. 相同 IP 使用内存缓存并在本次运行中去重，减少 API 请求
 * 7. 查询失败时回退到原有名称识别逻辑，不影响节点输出
 *
 * 注意：
 * - 本脚本是 Sub-Store「节点操作」中的函数式脚本。
 * - 需要 Sub-Store 后端支持 $substore.http.get。
 * - GeoIP 只查询节点的 IPv4 server；域名、IPv6 不请求 IP.SB。
 */

async function operator(proxies = [], targetPlatform, context) {
  // ==================== 基础工具函数 ====================

  const get = (obj, keys) => {
    for (const key of keys) {
      if (obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== "") {
        return String(obj[key]);
      }
    }
    return "";
  };

  const lower = (value) => String(value || "").toLowerCase();

  const decodeURIComponentSafe = (str) => {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return str;
    }
  };

  // ==================== 信息节点过滤 ====================

  const nameClearRegex = /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;

  // ==================== 国旗映射 ====================

  const FLAG_MAP = new Map([
    ["香港", "🇭🇰"],
    ["日本", "🇯🇵"],
    ["韩国", "🇰🇷"],
    ["台湾", "🇹🇼"],
    ["新加坡", "🇸🇬"],
    ["美国", "🇺🇸"],
    ["英国", "🇬🇧"],
    ["其他", "🌍"]
  ]);

  const EMOJI_TO_REGION = new Map([
    ["🇭🇰", "香港"],
    ["🇯🇵", "日本"],
    ["🇰🇷", "韩国"],
    ["🇹🇼", "台湾"],
    ["🇸🇬", "新加坡"],
    ["🇺🇸", "美国"],
    ["🇬🇧", "英国"]
  ]);

  // IP.SB 返回的 ISO 3166-1 alpha-2 国家/地区代码映射
  const COUNTRY_CODE_TO_REGION = new Map([
    ["HK", "香港"],
    ["JP", "日本"],
    ["KR", "韩国"],
    ["TW", "台湾"],
    ["SG", "新加坡"],
    ["US", "美国"],
    ["GB", "英国"],
    ["UK", "英国"]
  ]);

  // ==================== 原有地区识别规则 ====================

  const REGION_PATTERNS = [
    { region: "香港", patterns: [/hong.?kong|\bhk\b|香港/i] },
    { region: "日本", patterns: [/japan|tokyo|osaka|\bjp\b|日本/i] },
    { region: "韩国", patterns: [/korea|seoul|\bkr\b|韩国/i] },
    { region: "台湾", patterns: [/taiwan|\btw\b|台湾/i] },
    { region: "新加坡", patterns: [/singapore|\bsg\b|新加坡/i] },
    { region: "美国", patterns: [/united.?states|america|\bus\b|洛杉矶/i] },
    { region: "英国", patterns: [/united.?kingdom|\buk\b|英国/i] }
  ];

  const detectRegion = (text) => {
    const emojiMatch = String(text || "").match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g);

    if (emojiMatch) {
      for (const emoji of emojiMatch) {
        if (EMOJI_TO_REGION.has(emoji)) {
          return EMOJI_TO_REGION.get(emoji);
        }
      }
    }

    for (const { region, patterns } of REGION_PATTERNS) {
      if (patterns.some(pattern => pattern.test(text))) {
        return region;
      }
    }

    return "其他";
  };

  // ==================== IP / 域名处理 ====================

  const DOMAIN_SUFFIXES = /\.(com|net|org|xyz|io|co|cn)$/i;

  const simplifyEntry = (server) => {
    const s = String(server || "").toLowerCase().trim();

    if (!s) return "unknown";

    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) {
      const parts = s.split(".");
      return `${parts[0]}.${parts[1]}`;
    }

    return s
      .replace(/^www\./, "")
      .replace(DOMAIN_SUFFIXES, "")
      .split(".")[0];
  };

  // 严格验证 IPv4
  const isValidIPv4 = (ip) => {
    if (typeof ip !== "string" || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
      return false;
    }

    return ip.split(".").every(part => {
      const n = Number(part);
      return n >= 0 && n <= 255;
    });
  };

  // ==================== IP.SB GeoIP 查询 ====================

  const GEOIP_CACHE_PREFIX = "rename-ip-sb-geoip:";
  const GEOIP_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const GEOIP_TIMEOUT = 5000;
  const GEOIP_CONCURRENCY = 8;

  const geoipCache = new Map();
  const http = $substore && $substore.http;

  const getCountryCode = async (ip) => {
    if (!isValidIPv4(ip)) return "";

    if (geoipCache.has(ip)) {
      return geoipCache.get(ip);
    }

    const cacheKey = GEOIP_CACHE_PREFIX + ip;

    // 读取持久化缓存
    try {
      if (typeof scriptResourceCache !== "undefined") {
        const cached = scriptResourceCache.get(cacheKey);
        if (cached && /^[A-Z]{2}$/.test(String(cached))) {
          geoipCache.set(ip, String(cached));
          return String(cached);
        }
      }
    } catch (e) {
      // 缓存不可用时继续请求
    }

    if (!http || typeof http.get !== "function") {
      console.log("[GeoIP] $substore.http.get 不可用：" + ip);
      geoipCache.set(ip, "");
      return "";
    }

    try {
      const response = await http.get({
        url: "https://api.ip.sb/geoip/" + encodeURIComponent(ip),
        timeout: GEOIP_TIMEOUT,
        headers: {
          "Accept": "application/json",
          "User-Agent": "Sub-Store-IP-GeoIP-Rename/1.0"
        }
      });

      const statusCode = Number(response && response.statusCode);
      if (statusCode && (statusCode < 200 || statusCode >= 300)) {
        throw new Error("HTTP " + statusCode);
      }

      let data = response && response.body;

      if (typeof data === "string") {
        data = JSON.parse(data);
      } else if (data && typeof data === "object" && data.data) {
        data = data.data;
      }

      const countryCode = String(
        data && (data.country_code || data.countryCode || data.country_code2) || ""
      ).trim().toUpperCase();

      if (!/^[A-Z]{2}$/.test(countryCode)) {
        throw new Error("IP.SB 未返回有效 country_code");
      }

      geoipCache.set(ip, countryCode);

      try {
        if (typeof scriptResourceCache !== "undefined") {
          scriptResourceCache.set(cacheKey, countryCode, GEOIP_CACHE_TTL);
        }
      } catch (e) {
        // 缓存写入失败不影响结果
      }

      console.log("[GeoIP] " + ip + " -> " + countryCode);
      return countryCode;

    } catch (error) {
      console.log("[GeoIP] 查询失败 " + ip + "：" + String(error && error.message || error));
      geoipCache.set(ip, "");
      return "";
    }
  };

  // ==================== 协议识别 ====================

  const detectFeature = (p) => {
    const net = lower(get(p, ["network", "type"]));
    const sec = lower(get(p, ["security"]));
    const flow = lower(get(p, ["flow"]));

    if (flow.includes("vision")) {
      return net.includes("grpc") ? "Vision-gRPC" : "Vision";
    }

    if (net.includes("grpc")) {
      return sec === "reality" ? "Reality-gRPC" : "gRPC";
    }

    if (net.includes("ws")) {
      return sec === "reality" ? "Reality-WS" : "WS";
    }

    if (sec === "reality") return "Reality";

    return net ? net.toUpperCase() : "Node";
  };

  // ==================== 主处理逻辑 ====================

  const filteredProxies = proxies.filter(p => {
    return p && !nameClearRegex.test(String(p.name || ""));
  });

  // 收集所有唯一 IPv4
  const uniqueIPs = [...new Set(
    filteredProxies
      .map(p => String(p.server || "").trim())
      .filter(isValidIPv4)
  )];

  console.log("[GeoIP] 待查询唯一 IPv4 数量：" + uniqueIPs.length);

  // 分批并发查询
  for (let i = 0; i < uniqueIPs.length; i += GEOIP_CONCURRENCY) {
    const batch = uniqueIPs.slice(i, i + GEOIP_CONCURRENCY);
    await Promise.all(batch.map(ip => getCountryCode(ip)));
  }

  // 统一命名
  return filteredProxies.map(p => {
    const decodedName = decodeURIComponentSafe(p.name || "");

    const text = lower([
      decodedName,
      p.server,
      p.sni,
      p.host
    ].join(" "));

    // 优先使用 IP.SB 查询结果
    const serverIP = String(p.server || "").trim();
    const countryCode = isValidIPv4(serverIP)
      ? (geoipCache.get(serverIP) || "")
      : "";

    const geoRegion = countryCode
      ? (COUNTRY_CODE_TO_REGION.get(countryCode) || "其他")
      : "";

    // 查询失败时回退原有关键词识别
    const region = geoRegion || detectRegion(text);

    // 国旗
    const flag = FLAG_MAP.get(region) || "🌍";

    // 入口 IP / 域名简化
    const entry = simplifyEntry(p.server || p.sni);

    // 协议类型
    const feature = detectFeature(p);

    // 保留原脚本命名格式
    p.name = `${flag} 自建| ${entry} | ${feature}`;

    return p;
  });
}

console.log("Ultimate Sub-Store Rename Script（IP.SB GeoIP 增强版）加载完成");
