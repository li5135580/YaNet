/**
 * Ultimate Sub-Store Rename Script（IP.SB GeoIP 增强版）
 *
 * 功能：
 * 1. 通过 IP.SB 自动查询 IPv4 / IPv6 节点服务器的国家/地区代码
 * 2. GeoIP 查询结果优先于原节点名称、SNI、Host 中的地区关键词
 * 3. 根据查询到的地区更新国旗
 * 4. 提取节点名称中“#”后至第一个“-”之间的内容作为节点名称（兼容 Sub-Store 已剥离“#”的场景）
 * 5. 保留「国旗 自建丨节点名称| 协议」命名格式，移除 IP 节选展示
 * 6. 自动对重名节点追加序号（01、02...），避免客户端报 duplicate name 错误
 * 7. 保留信息节点过滤、协议类型识别、内存与持久化缓存去重
 * 8. 查询失败时回退到原有名称识别逻辑，不影响节点输出
 *
 * 注意：
 * - 本脚本是 Sub-Store「节点操作」中的函数式脚本。
 * - 需要 Sub-Store 后端支持 $substore.http.get。
 * - GeoIP 查询节点的 IPv4 / IPv6 server；域名不请求 IP.SB。
 * - 支持压缩 IPv6、完整 IPv6、IPv4-mapped IPv6、方括号和 zone ID。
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

  // 提取节点名称中 "#" 后面到第一个 "-" 之间的内容；若不存在 "-" 则保留原名称
  const extractNodeName = (name) => {
    const decoded = decodeURIComponentSafe(name || "").trim();
    if (!decoded) return "Node";

    const hashIndex = decoded.indexOf("#");
    const afterHash = (hashIndex !== -1 ? decoded.slice(hashIndex + 1) : decoded).trim();
    if (!afterHash) return "Node";

    const dashIndex = afterHash.indexOf("-");
    if (dashIndex > 0) {
      return afterHash.slice(0, dashIndex).trim() || afterHash;
    }

    return afterHash;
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

  // ==================== IP 处理 ====================

  // 去除 IPv6 URL 方括号与 zone ID（如 [fe80::1%eth0]）。
  const stripIPv6Decorations = (value) => {
    let ip = String(value || "").trim();

    if (ip.startsWith("[") && ip.endsWith("]")) {
      ip = ip.slice(1, -1);
    }

    const zoneIndex = ip.indexOf("%");
    if (zoneIndex !== -1) {
      ip = ip.slice(0, zoneIndex);
    }

    return ip;
  };

  // 严格验证 IPv4。
  const isValidIPv4 = (ip) => {
    if (typeof ip !== "string" || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
      return false;
    }

    return ip.split(".").every(part => {
      const n = Number(part);
      return n >= 0 && n <= 255;
    });
  };

  // 将 IPv6 转成 8 组 4 位十六进制数；非法地址返回 null。
  // 同时支持 :: 压缩写法和 IPv4 嵌入写法（如 ::ffff:192.0.2.1）。
  const parseIPv6 = (value) => {
    if (typeof value !== "string") return null;

    let ip = stripIPv6Decorations(value).toLowerCase();
    if (!ip || ip.indexOf(":") === -1) return null;

    // IPv4-mapped / IPv4-embedded IPv6：将末尾 IPv4 转为两个 hextet。
    if (ip.includes(".")) {
      const lastColon = ip.lastIndexOf(":");
      if (lastColon < 0) return null;

      const ipv4 = ip.slice(lastColon + 1);
      if (!isValidIPv4(ipv4)) return null;

      const octets = ipv4.split(".").map(Number);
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
      // :: 必须至少压缩一组，不能用它代替完整的 8 组地址。
      if (missing < 1) return null;

      groups = [
        ...left,
        ...Array(missing).fill("0"),
        ...right
      ];
    } else {
      groups = ip.split(":");
      if (groups.length !== 8 || groups.some(part => !/^[0-9a-f]{1,4}$/.test(part))) {
        return null;
      }
    }

    if (groups.length !== 8) return null;
    return groups.map(part => part.padStart(4, "0"));
  };

  // 统一格式，压缩/完整写法的同一个 IPv6 地址只会请求一次。
  const normalizeIP = (value) => {
    const ip = stripIPv6Decorations(value);
    if (isValidIPv4(ip)) return ip;

    const groups = parseIPv6(ip);
    if (!groups) return "";

    // IPv4-mapped IPv6（::ffff:a.b.c.d）按原生 IPv4 查询，避免 API 对映射地址识别不一致。
    const numericGroups = groups.map(part => parseInt(part, 16));
    const isIPv4Mapped = numericGroups.slice(0, 5).every(value => value === 0)
      && numericGroups[5] === 0xffff;
    if (isIPv4Mapped) {
      const a = numericGroups[6] >> 8;
      const b = numericGroups[6] & 0xff;
      const c = numericGroups[7] >> 8;
      const d = numericGroups[7] & 0xff;
      return `${a}.${b}.${c}.${d}`;
    }

    return groups.join(":");
  };

  // 本地/保留 IPv6 地址不送 GeoIP API，避免无意义请求；普通公网 IPv6 正常查询。
  const isGeoIPEligibleIP = (ip) => {
    if (isValidIPv4(ip)) return true;

    const groups = parseIPv6(ip);
    if (!groups) return false;

    const values = groups.map(part => parseInt(part, 16));
    const allZero = values.every(value => value === 0);
    const loopback = values.slice(0, 7).every(value => value === 0) && values[7] === 1;
    const uniqueLocal = (values[0] & 0xfe00) === 0xfc00; // fc00::/7
    const linkLocal = (values[0] & 0xffc0) === 0xfe80; // fe80::/10
    const multicast = (values[0] & 0xff00) === 0xff00; // ff00::/8
    const documentation = values[0] === 0x2001 && values[1] === 0x0db8; // 2001:db8::/32
    const deprecatedSiteLocal = (values[0] & 0xffc0) === 0xfec0; // fec0::/10

    return !(allZero || loopback || uniqueLocal || linkLocal || multicast || documentation || deprecatedSiteLocal);
  };

  // ==================== IP.SB GeoIP 查询 ====================

  const GEOIP_CACHE_PREFIX = "rename-ip-sb-geoip:";
  const GEOIP_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const GEOIP_TIMEOUT = 5000;
  const GEOIP_CONCURRENCY = 8;

  const geoipCache = new Map();
  const http = $substore && $substore.http;

  const getCountryCode = async (ip) => {
    const normalizedIP = normalizeIP(ip);
    if (!normalizedIP || !isGeoIPEligibleIP(normalizedIP)) return "";

    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    const cacheKey = GEOIP_CACHE_PREFIX + normalizedIP;

    // 读取持久化缓存
    try {
      if (typeof scriptResourceCache !== "undefined") {
        const cached = scriptResourceCache.get(cacheKey);
        if (cached && /^[A-Z]{2}$/.test(String(cached))) {
          geoipCache.set(normalizedIP, String(cached));
          return String(cached);
        }
      }
    } catch (e) {
      // 缓存不可用时继续请求
    }

    if (!http || typeof http.get !== "function") {
      console.log("[GeoIP] $substore.http.get 不可用：" + normalizedIP);
      geoipCache.set(normalizedIP, "");
      return "";
    }

    try {
      const response = await http.get({
        url: "https://api.ip.sb/geoip/" + encodeURIComponent(normalizedIP),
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

      geoipCache.set(normalizedIP, countryCode);

      try {
        if (typeof scriptResourceCache !== "undefined") {
          scriptResourceCache.set(cacheKey, countryCode, GEOIP_CACHE_TTL);
        }
      } catch (e) {
        // 缓存写入失败不影响结果
      }

      console.log("[GeoIP] " + normalizedIP + " -> " + countryCode);
      return countryCode;

    } catch (error) {
      console.log("[GeoIP] 查询失败 " + normalizedIP + "：" + String(error && error.message || error));
      geoipCache.set(normalizedIP, "");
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

  // 收集所有唯一 IPv4 / IPv6，并通过标准化形式去重。
  const uniqueIPs = [...new Set(
    filteredProxies
      .map(p => normalizeIP(p.server || ""))
      .filter(ip => ip && isGeoIPEligibleIP(ip))
  )];

  console.log("[GeoIP] 待查询唯一 IPv4 / IPv6 数量：" + uniqueIPs.length);

  // 分批并发查询
  for (let i = 0; i < uniqueIPs.length; i += GEOIP_CONCURRENCY) {
    const batch = uniqueIPs.slice(i, i + GEOIP_CONCURRENCY);
    await Promise.all(batch.map(ip => getCountryCode(ip)));
  }

  // 第一步：生成基础名称
  const namedProxies = filteredProxies.map(p => {
    const decodedName = decodeURIComponentSafe(p.name || "");

    const text = lower([
      decodedName,
      p.server,
      p.sni,
      p.host
    ].join(" "));

    // 优先使用 IP.SB 查询结果
    const serverIP = normalizeIP(p.server || "");
    const countryCode = serverIP
      ? (geoipCache.get(serverIP) || "")
      : "";

    const geoRegion = countryCode
      ? (COUNTRY_CODE_TO_REGION.get(countryCode) || "其他")
      : "";

    // 查询失败时回退原有关键词识别
    const region = geoRegion || detectRegion(text);

    // 国旗
    const flag = FLAG_MAP.get(region) || "🌍";

    // 提取 # 后至第一个 - 之间的节点名称
    const nodeName = extractNodeName(p.name);

    // 协议类型
    const feature = detectFeature(p);

    // 最终基础格式：国旗 自建丨节点名称| 协议
    const baseName = `${flag} 自建丨${nodeName} 丨 ${feature}`;

    return { proxy: p, baseName };
  });

  // 第二步：统计重名并自动追加序号去重
  const nameCounts = new Map();
  for (const item of namedProxies) {
    nameCounts.set(item.baseName, (nameCounts.get(item.baseName) || 0) + 1);
  }

  const nameIndex = new Map();
  const usedNames = new Set();

  return namedProxies.map(({ proxy, baseName }) => {
    const total = nameCounts.get(baseName) || 1;
    let finalName = baseName;

    if (total > 1) {
      let idx = (nameIndex.get(baseName) || 0) + 1;
      nameIndex.set(baseName, idx);
      finalName = `${baseName} ${String(idx).padStart(2, "0")}`;
      while (usedNames.has(finalName)) {
        idx += 1;
        nameIndex.set(baseName, idx);
        finalName = `${baseName} ${String(idx).padStart(2, "0")}`;
      }
    } else if (usedNames.has(finalName)) {
      let idx = 2;
      while (usedNames.has(`${baseName} ${String(idx).padStart(2, "0")}`)) {
        idx += 1;
      }
      finalName = `${baseName} ${String(idx).padStart(2, "0")}`;
    }

    usedNames.add(finalName);
    proxy.name = finalName;
    return proxy;
  });
}

console.log("Ultimate Sub-Store Rename Script（IP.SB GeoIP 增强版）加载完成");
