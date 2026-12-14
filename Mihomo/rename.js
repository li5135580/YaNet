/**
 * Ultimate Sub-Store Rename Script
 * IPWho.is 主查询 + IP.SB 备用的全国家/地区 IPv4 / IPv6 GeoIP 版本
 *
 * 功能：
 * 1. 优先通过 IPWho.is 查询节点服务器 IPv4 / IPv6 的国家/地区及国旗
 * 2. IPWho.is 失败或返回无效结果时，自动切换 IP.SB
 * 3. 不硬编码国家/地区列表；优先直接使用 API 返回的 flag.emoji
 * 4. IP.SB 未提供国旗时，根据 ISO 3166-1 alpha-2 代码动态生成国旗
 * 5. GeoIP 结果优先于节点名称、SNI、Host 中的地区关键词
 * 6. 提取节点名称中「#」后至第一个「-」之间的内容
 * 7. 兼容 Sub-Store 已剥离「#」的场景
 * 8. 保留「国旗 自建丨节点名称 丨 协议」命名格式，不展示 IP 节选
 * 9. 自动对重名节点追加序号（01、02...）
 * 10. 保留信息节点过滤、协议识别、内存缓存、持久化缓存和并发去重
 * 11. 查询失败时回退到原有名称关键词识别，不影响节点输出
 *
 * 注意：
 * - 本脚本用于 Sub-Store「节点操作」中的函数式脚本。
 * - 需要 Sub-Store 后端支持 $substore.http.get。
 * - 域名类型 server 不请求 GeoIP API，仅查询 IP 地址。
 * - 支持压缩 IPv6、完整 IPv6、IPv4-mapped IPv6、方括号和 zone ID。
 * - IPWho.is 免费接口官方标注 1,000 次/天；IP.SB 免费接口有速率限制。
 */

async function operator(proxies = [], targetPlatform, context) {

  // ==================== 1. 基础工具函数 ====================

  const get = (obj, keys) => {
    for (const key of keys) {
      if (
        obj &&
        obj[key] !== undefined &&
        obj[key] !== null &&
        obj[key] !== ""
      ) {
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

  // 提取 # 后至第一个 - 之间的节点名称。
  // 若 Sub-Store 已剥离 #，则直接从当前名称中提取。
  const extractNodeName = (name) => {
    const decoded = decodeURIComponentSafe(name || "").trim();
    if (!decoded) return "Node";

    const hashIndex = decoded.indexOf("#");
    const afterHash = (
      hashIndex !== -1 ? decoded.slice(hashIndex + 1) : decoded
    ).trim();

    if (!afterHash) return "Node";

    const dashIndex = afterHash.indexOf("-");
    if (dashIndex > 0) {
      return afterHash.slice(0, dashIndex).trim() || afterHash;
    }

    return afterHash;
  };


  // ==================== 2. 信息节点过滤 ====================

  const nameClearRegex = /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;


  // ==================== 3. 国旗与国家代码处理 ====================

  // 仅保留常见地区关键词回退时使用的映射，不维护全球国家清单。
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

  // 对 IP.SB 的国家代码结果动态生成区域旗帜。
  // 正式 ISO 两字母代码不需要逐个硬编码。
  const countryCodeToFlag = (countryCode) => {
    const code = String(countryCode || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return "";

    // 少量常见非标准/特殊代码兼容。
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


  // ==================== 4. 原有地区关键词识别 ====================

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
    const emojiMatch = String(text || "").match(
      /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g
    );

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


  // ==================== 5. IPv4 / IPv6 地址处理 ====================

  // 去除 IPv6 方括号和 zone ID，例如 [fe80::1%eth0]。
  const stripIPDecorations = (value) => {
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
    if (
      typeof ip !== "string" ||
      !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)
    ) {
      return false;
    }

    return ip.split(".").every(part => {
      const n = Number(part);
      return n >= 0 && n <= 255;
    });
  };

  // 将 IPv6 转换为 8 组 4 位十六进制数；非法地址返回 null。
  // 支持压缩写法、完整写法和末尾嵌入 IPv4 的写法。
  const parseIPv6 = (value) => {
    if (typeof value !== "string") return null;

    let ip = stripIPDecorations(value).toLowerCase();
    if (!ip || ip.indexOf(":") === -1) return null;

    // IPv4-embedded IPv6 转成两个 hextet。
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
    if (
      compressionIndex !== -1 &&
      compressionIndex !== ip.lastIndexOf("::")
    ) {
      return null;
    }

    let groups;

    if (compressionIndex !== -1) {
      const leftText = ip.slice(0, compressionIndex);
      const rightText = ip.slice(compressionIndex + 2);
      const left = leftText ? leftText.split(":") : [];
      const right = rightText ? rightText.split(":") : [];

      if (
        [...left, ...right].some(
          part => !/^[0-9a-f]{1,4}$/.test(part)
        )
      ) {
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

  // 统一 IP 格式，压缩/完整 IPv6 写法会被标准化为同一个地址。
  const normalizeIP = (value) => {
    const ip = stripIPDecorations(value);

    if (isValidIPv4(ip)) return ip;

    const groups = parseIPv6(ip);
    if (!groups) return "";

    // IPv4-mapped IPv6 转换为原生 IPv4，减少不同 API 的兼容性问题。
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

  // 本地、链路本地、组播及文档示例 IPv6 不进行 GeoIP 查询。
  const isGeoIPEligibleIP = (ip) => {
    if (isValidIPv4(ip)) return true;

    const groups = parseIPv6(ip);
    if (!groups) return false;

    const values = groups.map(part => parseInt(part, 16));
    const allZero = values.every(value => value === 0);
    const loopback =
      values.slice(0, 7).every(value => value === 0) &&
      values[7] === 1;
    const uniqueLocal = (values[0] & 0xfe00) === 0xfc00; // fc00::/7
    const linkLocal = (values[0] & 0xffc0) === 0xfe80; // fe80::/10
    const multicast = (values[0] & 0xff00) === 0xff00; // ff00::/8
    const documentation =
      values[0] === 0x2001 && values[1] === 0x0db8; // 2001:db8::/32
    const deprecatedSiteLocal =
      (values[0] & 0xffc0) === 0xfec0; // fec0::/10

    return !(
      allZero ||
      loopback ||
      uniqueLocal ||
      linkLocal ||
      multicast ||
      documentation ||
      deprecatedSiteLocal
    );
  };


  // ==================== 6. GeoIP API 配置与缓存 ====================

  const GEOIP_CACHE_PREFIX = "rename-ip-geoip-v3:";
  const GEOIP_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  const GEOIP_TIMEOUT = 5000;
  const GEOIP_CONCURRENCY = 4;

  const geoipCache = new Map();

  const http =
    typeof $substore !== "undefined" &&
    $substore &&
    $substore.http
      ? $substore.http
      : null;

  // 兼容 Sub-Store 返回字符串、对象或带 data 包装的数据。
  const parseHTTPResponse = (response, providerName) => {
    const statusCode = Number(response && response.statusCode);

    if (
      statusCode &&
      (statusCode < 200 || statusCode >= 300)
    ) {
      throw new Error(`${providerName} HTTP ${statusCode}`);
    }

    let body = response && response.body !== undefined
      ? response.body
      : response;

    if (typeof body === "string") {
      body = JSON.parse(body);
    }

    if (
      body &&
      typeof body === "object" &&
      body.data &&
      typeof body.data === "object" &&
      !body.country_code
    ) {
      body = body.data;
    }

    if (!body || typeof body !== "object") {
      throw new Error(`${providerName} 返回内容为空或格式错误`);
    }

    return body;
  };

  const requestJSON = async (url, providerName) => {
    if (!http || typeof http.get !== "function") {
      throw new Error("$substore.http.get 不可用");
    }

    const response = await http.get({
      url,
      timeout: GEOIP_TIMEOUT,
      headers: {
        "Accept": "application/json",
        "User-Agent": "Sub-Store-IP-GeoIP-Rename/3.0"
      }
    });

    return parseHTTPResponse(response, providerName);
  };

  // 从 API 返回结果中整理统一的数据结构。
  const normalizeGeoData = (countryCode, country, flag) => {
    const code = String(countryCode || "").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return null;

    const resolvedFlag =
      (typeof flag === "string" && flag.trim()) ||
      countryCodeToFlag(code) ||
      "🌍";

    return {
      countryCode: code,
      country: String(country || "").trim(),
      flag: resolvedFlag
    };
  };

  // 读取持久化缓存。只接受有效国家代码和可用国旗。
  const readPersistentCache = (cacheKey) => {
    try {
      if (typeof scriptResourceCache === "undefined") return null;

      const cached = scriptResourceCache.get(cacheKey);
      if (!cached) return null;

      let data = cached;

      if (typeof cached === "string") {
        try {
          data = JSON.parse(cached);
        } catch (e) {
          // 兼容同版本缓存中仅存国家代码的情况。
          data = { countryCode: cached };
        }
      }

      if (!data || typeof data !== "object") return null;

      return normalizeGeoData(
        data.countryCode || data.country_code,
        data.country || "",
        data.flag || ""
      );
    } catch (e) {
      return null;
    }
  };

  // 写入持久化缓存；只在查询成功后调用。
  const writePersistentCache = (cacheKey, data) => {
    try {
      if (typeof scriptResourceCache !== "undefined") {
        scriptResourceCache.set(
          cacheKey,
          JSON.stringify(data),
          GEOIP_CACHE_TTL
        );
      }
    } catch (e) {
      // 持久化缓存不可用不影响本次结果。
    }
  };


  // ==================== 7. IPWho.is 主查询 ====================

  const queryIPWho = async (ip) => {
    // IPv6 冒号保留在路径中；IPWho.is 支持 IPv4 和 IPv6 路径查询。
    const url = `https://ipwho.is/${ip}`;
    const data = await requestJSON(url, "IPWho.is");

    if (data.success === false) {
      throw new Error(
        String(data.message || "IPWho.is 查询失败")
      );
    }

    const countryCode = String(
      data.country_code || data.countryCode || ""
    ).trim().toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error("IPWho.is 未返回有效 country_code");
    }

    const apiFlag =
      data.flag && typeof data.flag === "object"
        ? data.flag.emoji
        : "";

    const result = normalizeGeoData(
      countryCode,
      data.country || "",
      apiFlag
    );

    if (!result) {
      throw new Error("IPWho.is 返回的国家/地区数据无效");
    }

    return result;
  };


  // ==================== 8. IP.SB 备用查询 ====================

  const queryIPSB = async (ip) => {
    // IP.SB 官方 IPv6 示例使用原始冒号路径，不编码 IPv6 冒号。
    const url = `https://api.ip.sb/geoip/${ip}`;
    const data = await requestJSON(url, "IP.SB");

    const countryCode = String(
      data.country_code || data.countryCode || data.country_code2 || ""
    ).trim().toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error("IP.SB 未返回有效 country_code");
    }

    const result = normalizeGeoData(
      countryCode,
      data.country || "",
      "" // IP.SB GeoIP 响应不保证提供 emoji，统一根据代码动态生成。
    );

    if (!result) {
      throw new Error("IP.SB 返回的国家/地区数据无效");
    }

    return result;
  };


  // ==================== 9. 统一 GeoIP 查询入口 ====================

  const getGeoData = async (ip) => {
    const normalizedIP = normalizeIP(ip);

    if (
      !normalizedIP ||
      !isGeoIPEligibleIP(normalizedIP)
    ) {
      return null;
    }

    // 内存缓存，包括本次运行中查询失败的结果，避免重复请求。
    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    const cacheKey = GEOIP_CACHE_PREFIX + normalizedIP;

    // 持久化缓存。
    const cached = readPersistentCache(cacheKey);
    if (cached) {
      geoipCache.set(normalizedIP, cached);
      return cached;
    }

    let result = null;

    // 第一优先级：IPWho.is。
    try {
      result = await queryIPWho(normalizedIP);
      console.log(
        `[GeoIP] IPWho.is ${normalizedIP} -> ${result.countryCode} ${result.flag}`
      );
    } catch (error) {
      console.log(
        `[GeoIP] IPWho.is 失败 ${normalizedIP}：${String(error && error.message || error)}`
      );
    }

    // 第二优先级：IP.SB。
    if (!result) {
      try {
        result = await queryIPSB(normalizedIP);
        console.log(
          `[GeoIP] IP.SB 备用成功 ${normalizedIP} -> ${result.countryCode} ${result.flag}`
        );
      } catch (error) {
        console.log(
          `[GeoIP] IP.SB 备用失败 ${normalizedIP}：${String(error && error.message || error)}`
        );
      }
    }

    // 仅缓存成功结果，接口故障不会被持久化七天。
    if (result) {
      geoipCache.set(normalizedIP, result);
      writePersistentCache(cacheKey, result);
      return result;
    }

    // 失败结果只保存在本次运行的内存中，不写入持久化缓存。
    geoipCache.set(normalizedIP, null);
    return null;
  };


  // ==================== 10. 协议识别 ====================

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


  // ==================== 11. 主处理逻辑 ====================

  // 过滤信息节点。
  const filteredProxies = proxies.filter(p => {
    return p && !nameClearRegex.test(String(p.name || ""));
  });

  // 收集唯一 IPv4 / IPv6，并在标准化后去重。
  const uniqueIPs = [
    ...new Set(
      filteredProxies
        .map(p => normalizeIP(p.server || ""))
        .filter(ip => ip && isGeoIPEligibleIP(ip))
    )
  ];

  console.log(
    `[GeoIP] 待查询唯一 IPv4 / IPv6 数量：${uniqueIPs.length}`
  );

  // 分批并发查询。并发设为 4，降低备用 API 被瞬时突发请求触发限流的概率。
  for (let i = 0; i < uniqueIPs.length; i += GEOIP_CONCURRENCY) {
    const batch = uniqueIPs.slice(i, i + GEOIP_CONCURRENCY);
    await Promise.all(batch.map(ip => getGeoData(ip)));
  }


  // ==================== 12. 生成基础名称 ====================

  const namedProxies = filteredProxies.map(p => {
    const decodedName = decodeURIComponentSafe(p.name || "");

    const text = lower([
      decodedName,
      p.server,
      p.sni,
      p.host
    ].join(" "));

    const serverIP = normalizeIP(p.server || "");
    const geoData = serverIP
      ? (geoipCache.get(serverIP) || null)
      : null;

    // GeoIP 返回的 flag.emoji 优先；备用接口根据 country_code 动态生成。
    const geoFlag = geoData && geoData.flag
      ? geoData.flag
      : "";

    // 两个 GeoIP 接口均失败时，回退原有关键词识别。
    const fallbackRegion = detectRegion(text);
    const fallbackFlag = FLAG_MAP.get(fallbackRegion) || "🌍";
    const flag = geoFlag || fallbackFlag;

    // 提取 # 后至第一个 - 之间的节点名称。
    const nodeName = extractNodeName(p.name);

    // 协议类型。
    const feature = detectFeature(p);

    // 最终基础格式：国旗 自建丨节点名称 丨 协议。
    const baseName = `${flag} 自建丨${nodeName} 丨 ${feature}`;

    return { proxy: p, baseName };
  });


  // ==================== 13. 重名自动编号 ====================

  const nameCounts = new Map();

  for (const item of namedProxies) {
    nameCounts.set(
      item.baseName,
      (nameCounts.get(item.baseName) || 0) + 1
    );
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

      while (
        usedNames.has(
          `${baseName} ${String(idx).padStart(2, "0")}`
        )
      ) {
        idx += 1;
      }

      finalName = `${baseName} ${String(idx).padStart(2, "0")}`;
    }

    usedNames.add(finalName);
    proxy.name = finalName;
    return proxy;
  });
}


// ==================== 14. 加载日志 ====================

console.log(
  "Ultimate Sub-Store Rename Script（IPWho.is 主查询 + IP.SB 备用 GeoIP 版）加载完成"
);
