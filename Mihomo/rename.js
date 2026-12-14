/**
 * Ultimate Sub-Store Rename Script
 * IP.SB GeoIP 全国家/地区 IPv4 + IPv6 增强版
 *
 * 功能：
 * 1. 通过 IP.SB 查询 IPv4 / IPv6 节点服务器国家/地区代码
 * 2. GeoIP 查询结果优先于原节点名称、SNI、Host
 * 3. 自动识别全部 249 个 ISO 3166-1 alpha-2 国家/地区代码
 * 4. 动态生成国家/地区国旗，无需手动维护国旗映射
 * 5. 支持 HK、TW、MO 等特殊地区及 ISO 非标准扩展代码
 * 6. 提取节点名称中 # 后至第一个 - 之间的内容
 * 7. 兼容 Sub-Store 已剥离 # 的场景
 * 8. 保留「国旗 自建丨节点名称 丨 协议」命名格式
 * 9. 自动对重名节点追加序号（01、02...）
 * 10. 保留信息节点过滤、协议识别、缓存、并发去重
 * 11. 查询失败时回退到原有名称识别逻辑
 *
 * 注意：
 * - Sub-Store 节点操作中的函数式脚本
 * - 需要后端支持 $substore.http.get
 * - 域名不请求 IP.SB，仅查询 IP 类型 server
 * - 支持压缩 IPv6、完整 IPv6、IPv4-mapped IPv6
 * - 支持方括号和 zone ID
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

  const lower = (value) =>
    String(value || "").toLowerCase();

  const decodeURIComponentSafe = (str) => {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return str;
    }
  };

  // 提取节点名称中 # 后面到第一个 - 之间的内容。
  // 若不存在 # 或 -，兼容 Sub-Store 已剥离 # 的场景。
  const extractNodeName = (name) => {
    const decoded = decodeURIComponentSafe(name || "").trim();

    if (!decoded) return "Node";

    const hashIndex = decoded.indexOf("#");

    const afterHash = (
      hashIndex !== -1
        ? decoded.slice(hashIndex + 1)
        : decoded
    ).trim();

    if (!afterHash) return "Node";

    const dashIndex = afterHash.indexOf("-");

    if (dashIndex > 0) {
      return afterHash.slice(0, dashIndex).trim() || afterHash;
    }

    return afterHash;
  };


  // ==================== 2. 信息节点过滤 ====================

  const nameClearRegex =
    /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;


  // ==================== 3. 国旗映射 ====================

  // 原有地区关键词识别使用的国旗映射。
  // 保留用于 GeoIP 查询失败时的回退识别。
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


  // ==================== 4. 全球国家/地区代码 ====================

  /**
   * 当前 ISO 3166-1 alpha-2 正式分配的 249 个代码。
   *
   * 包含：
   * - 主权国家
   * - 海外领地
   * - 特别行政区
   * - 特殊地理区域
   *
   * 通过国家代码动态生成对应国旗。
   */

  const ISO_ALPHA2_CODES = new Set(`
    AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
    BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT
    BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
    CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER
    ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL
    GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID
    IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI
    KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV
    LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS
    MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR
    NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY
    QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL
    SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK
    TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC
    VE VG VI VN VU WF WS YE YT ZA ZM ZW
  `.trim().split(/\s+/));


  /**
   * 特殊代码兼容。
   *
   * UK：英国的常见非 ISO 别名
   * XK：科索沃，常见非正式 GeoIP 代码
   * EU：欧盟
   * UN：联合国
   * AC：阿森松岛
   * TA：特里斯坦-达库尼亚群岛
   */

  const SPECIAL_COUNTRY_FLAGS = new Map([
    ["UK", "🇬🇧"],
    ["XK", "🇽🇰"],
    ["EU", "🇪🇺"],
    ["UN", "🇺🇳"],
    ["AC", "🇦🇨"],
    ["TA", "🇹🇦"]
  ]);


  /**
   * 根据 ISO Alpha-2 国家代码自动生成国旗。
   *
   * 例如：
   * CA -> 🇨🇦
   * DE -> 🇩🇪
   * FR -> 🇫🇷
   * JP -> 🇯🇵
   * SG -> 🇸🇬
   * HK -> 🇭🇰
   * TW -> 🇹🇼
   *
   * 不需要为每个国家单独配置国旗。
   */

  const countryCodeToFlag = (countryCode) => {

    const code = String(countryCode || "")
      .trim()
      .toUpperCase();

    if (!/^[A-Z]{2}$/.test(code)) {
      return "";
    }

    // 特殊代码优先处理。
    if (SPECIAL_COUNTRY_FLAGS.has(code)) {
      return SPECIAL_COUNTRY_FLAGS.get(code);
    }

    // 只接受正式 ISO 国家/地区代码。
    if (!ISO_ALPHA2_CODES.has(code)) {
      return "";
    }

    // ISO 两字母代码转换为 Unicode 区域指示符。
    const base = 0x1F1E6;

    const first = base + code.charCodeAt(0) - 65;
    const second = base + code.charCodeAt(1) - 65;

    return String.fromCodePoint(first, second);
  };


  // ==================== 5. 原有地区关键词识别 ====================

  const REGION_PATTERNS = [

    {
      region: "香港",
      patterns: [/hong.?kong|\bhk\b|香港/i]
    },

    {
      region: "日本",
      patterns: [/japan|tokyo|osaka|\bjp\b|日本/i]
    },

    {
      region: "韩国",
      patterns: [/korea|seoul|\bkr\b|韩国/i]
    },

    {
      region: "台湾",
      patterns: [/taiwan|\btw\b|台湾/i]
    },

    {
      region: "新加坡",
      patterns: [/singapore|\bsg\b|新加坡/i]
    },

    {
      region: "美国",
      patterns: [/united.?states|america|\bus\b|洛杉矶/i]
    },

    {
      region: "英国",
      patterns: [/united.?kingdom|\buk\b|英国/i]
    }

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


  // ==================== 6. IPv4 / IPv6 地址处理 ====================

  // 去除 IPv6 URL 方括号与 zone ID。
  // 例如：
  // [2607:e0c0:6:4::30f]
  // fe80::1%eth0
  // [fe80::1%eth0]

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


  /**
   * 将 IPv6 转成 8 组 4 位十六进制数。
   *
   * 支持：
   * - 压缩 IPv6
   * - 完整 IPv6
   * - IPv4 嵌入 IPv6
   *
   * 非法地址返回 null。
   */

  const parseIPv6 = (value) => {

    if (typeof value !== "string") {
      return null;
    }

    let ip = stripIPv6Decorations(value).toLowerCase();

    if (!ip || ip.indexOf(":") === -1) {
      return null;
    }

    // IPv4-mapped / IPv4-embedded IPv6。
    // 将末尾 IPv4 转成两个 hextet。

    if (ip.includes(".")) {

      const lastColon = ip.lastIndexOf(":");

      if (lastColon < 0) {
        return null;
      }

      const ipv4 = ip.slice(lastColon + 1);

      if (!isValidIPv4(ipv4)) {
        return null;
      }

      const octets = ipv4.split(".").map(Number);

      const high = (
        (octets[0] << 8) | octets[1]
      ).toString(16);

      const low = (
        (octets[2] << 8) | octets[3]
      ).toString(16);

      ip =
        ip.slice(0, lastColon + 1) +
        high +
        ":" +
        low;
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

      const left = leftText
        ? leftText.split(":")
        : [];

      const right = rightText
        ? rightText.split(":")
        : [];

      if (
        [...left, ...right].some(
          part => !/^[0-9a-f]{1,4}$/.test(part)
        )
      ) {
        return null;
      }

      const missing = 8 - left.length - right.length;

      // :: 必须至少压缩一组。
      if (missing < 1) {
        return null;
      }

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

    if (groups.length !== 8) {
      return null;
    }

    return groups.map(
      part => part.padStart(4, "0")
    );
  };


  /**
   * 统一 IPv4 / IPv6 地址格式。
   *
   * 同一个 IPv6 地址无论压缩或完整格式，
   * 最终都会得到相同的标准化地址。
   */

  const normalizeIP = (value) => {

    const ip = stripIPv6Decorations(value);

    if (isValidIPv4(ip)) {
      return ip;
    }

    const groups = parseIPv6(ip);

    if (!groups) {
      return "";
    }

    // IPv4-mapped IPv6 转换为原生 IPv4 查询。
    const numericGroups = groups.map(
      part => parseInt(part, 16)
    );

    const isIPv4Mapped =
      numericGroups.slice(0, 5).every(
        value => value === 0
      ) &&
      numericGroups[5] === 0xffff;

    if (isIPv4Mapped) {

      const a = numericGroups[6] >> 8;
      const b = numericGroups[6] & 0xff;

      const c = numericGroups[7] >> 8;
      const d = numericGroups[7] & 0xff;

      return `${a}.${b}.${c}.${d}`;
    }

    return groups.join(":");
  };


  // 是否为有效 IPv6 地址。

  const isValidIPv6 = (ip) =>
    parseIPv6(ip) !== null;


  /**
   * 排除不适合 GeoIP 查询的保留地址。
   *
   * 需要保留：
   * - 普通公网 IPv6
   *
   * 排除：
   * - ::/128
   * - ::1
   * - fc00::/7
   * - fe80::/10
   * - ff00::/8
   * - 2001:db8::/32
   * - fec0::/10
   */

  const isGeoIPEligibleIP = (ip) => {

    if (isValidIPv4(ip)) {
      return true;
    }

    const groups = parseIPv6(ip);

    if (!groups) {
      return false;
    }

    const values = groups.map(
      part => parseInt(part, 16)
    );

    const allZero = values.every(
      value => value === 0
    );

    const loopback =
      values.slice(0, 7).every(
        value => value === 0
      ) &&
      values[7] === 1;

    const uniqueLocal =
      (values[0] & 0xfe00) === 0xfc00;

    const linkLocal =
      (values[0] & 0xffc0) === 0xfe80;

    const multicast =
      (values[0] & 0xff00) === 0xff00;

    const documentation =
      values[0] === 0x2001 &&
      values[1] === 0x0db8;

    const deprecatedSiteLocal =
      (values[0] & 0xffc0) === 0xfec0;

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


  // ==================== 7. IP.SB GeoIP 查询 ====================

  const GEOIP_CACHE_PREFIX = "rename-ip-sb-geoip:";

  const GEOIP_CACHE_TTL =
    7 * 24 * 60 * 60 * 1000;

  const GEOIP_TIMEOUT = 5000;

  const GEOIP_CONCURRENCY = 8;

  const geoipCache = new Map();

  const http = $substore && $substore.http;


  /**
   * 查询国家/地区代码。
   *
   * API：
   * https://api.ip.sb/geoip/IPv4
   * https://api.ip.sb/geoip/IPv6
   *
   * 注意：
   * IPv6 路径保留冒号，不使用 encodeURIComponent。
   */

  const getCountryCode = async (ip) => {

    const normalizedIP = normalizeIP(ip);

    if (
      !normalizedIP ||
      !isGeoIPEligibleIP(normalizedIP)
    ) {
      return "";
    }

    // 内存缓存。
    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    const cacheKey =
      GEOIP_CACHE_PREFIX + normalizedIP;


    // 持久化缓存。
    try {

      if (typeof scriptResourceCache !== "undefined") {

        const cached = scriptResourceCache.get(cacheKey);

        if (
          cached &&
          /^[A-Z]{2}$/.test(String(cached))
        ) {

          geoipCache.set(
            normalizedIP,
            String(cached)
          );

          return String(cached);
        }
      }

    } catch (e) {
      // 缓存不可用时继续请求。
    }


    if (!http || typeof http.get !== "function") {

      console.log(
        "[GeoIP] $substore.http.get 不可用：" +
        normalizedIP
      );

      geoipCache.set(normalizedIP, "");

      return "";
    }


    try {

      const response = await http.get({

        // IPv6 地址必须保留冒号。
        url:
          "https://api.ip.sb/geoip/" +
          normalizedIP,

        timeout: GEOIP_TIMEOUT,

        headers: {
          "Accept": "application/json",
          "User-Agent":
            "Sub-Store-IP-GeoIP-Rename/2.0"
        }

      });


      const statusCode = Number(
        response && response.statusCode
      );

      if (
        statusCode &&
        (statusCode < 200 || statusCode >= 300)
      ) {
        throw new Error("HTTP " + statusCode);
      }


      let data = response && response.body;

      if (typeof data === "string") {

        data = JSON.parse(data);

      } else if (
        data &&
        typeof data === "object" &&
        data.data
      ) {

        data = data.data;
      }


      const countryCode = String(
        data && (
          data.country_code ||
          data.countryCode ||
          data.country_code2
        ) || ""
      )
        .trim()
        .toUpperCase();


      if (!/^[A-Z]{2}$/.test(countryCode)) {

        throw new Error(
          "IP.SB 未返回有效 country_code"
        );
      }


      // 内存缓存。
      geoipCache.set(
        normalizedIP,
        countryCode
      );


      // 持久化缓存。
      try {

        if (typeof scriptResourceCache !== "undefined") {

          scriptResourceCache.set(
            cacheKey,
            countryCode,
            GEOIP_CACHE_TTL
          );
        }

      } catch (e) {
        // 缓存写入失败不影响结果。
      }


      console.log(
        "[GeoIP] " +
        normalizedIP +
        " -> " +
        countryCode +
        " -> " +
        (countryCodeToFlag(countryCode) || "未知地区")
      );

      return countryCode;


    } catch (error) {

      console.log(
        "[GeoIP] 查询失败 " +
        normalizedIP +
        "：" +
        String(error && error.message || error)
      );

      geoipCache.set(normalizedIP, "");

      return "";
    }
  };


  // ==================== 8. 协议识别 ====================

  const detectFeature = (p) => {

    const net = lower(
      get(p, ["network", "type"])
    );

    const sec = lower(
      get(p, ["security"])
    );

    const flow = lower(
      get(p, ["flow"])
    );


    if (flow.includes("vision")) {

      return net.includes("grpc")
        ? "Vision-gRPC"
        : "Vision";
    }


    if (net.includes("grpc")) {

      return sec === "reality"
        ? "Reality-gRPC"
        : "gRPC";
    }


    if (net.includes("ws")) {

      return sec === "reality"
        ? "Reality-WS"
        : "WS";
    }


    if (sec === "reality") {
      return "Reality";
    }


    return net
      ? net.toUpperCase()
      : "Node";
  };


  // ==================== 9. 主处理逻辑 ====================

  // 过滤信息节点。
  const filteredProxies = proxies.filter(p => {

    return (
      p &&
      !nameClearRegex.test(
        String(p.name || "")
      )
    );
  });


  // 收集所有唯一 IPv4 / IPv6。
  // 标准化后进行去重。

  const uniqueIPs = [
    ...new Set(

      filteredProxies

        .map(p =>
          normalizeIP(p.server || "")
        )

        .filter(ip =>
          ip &&
          isGeoIPEligibleIP(ip)
        )

    )
  ];


  console.log(
    "[GeoIP] 待查询唯一 IPv4 / IPv6 数量：" +
    uniqueIPs.length
  );


  // 分批并发查询。
  for (
    let i = 0;
    i < uniqueIPs.length;
    i += GEOIP_CONCURRENCY
  ) {

    const batch = uniqueIPs.slice(
      i,
      i + GEOIP_CONCURRENCY
    );

    await Promise.all(
      batch.map(ip => getCountryCode(ip))
    );
  }


  // ==================== 10. 生成基础节点名称 ====================

  const namedProxies = filteredProxies.map(p => {

    const decodedName =
      decodeURIComponentSafe(p.name || "");


    const text = lower([

      decodedName,
      p.server,
      p.sni,
      p.host

    ].join(" "));


    // 标准化服务器 IP。
    const serverIP = normalizeIP(
      p.server || ""
    );


    // 优先使用 IP.SB 查询结果。
    const countryCode = serverIP
      ? (geoipCache.get(serverIP) || "")
      : "";


    // 所有 ISO 国家/地区动态生成国旗。
    const geoFlag = countryCode
      ? countryCodeToFlag(countryCode)
      : "";


    // GeoIP 优先。
    // GeoIP 未识别时回退原名称关键词识别。
    const fallbackRegion = detectRegion(text);

    const fallbackFlag =
      FLAG_MAP.get(fallbackRegion) || "🌍";

    const flag = geoFlag || fallbackFlag;


    // 提取 # 后至第一个 - 之间的节点名称。
    const nodeName = extractNodeName(
      p.name
    );


    // 协议类型。
    const feature = detectFeature(p);


    // 最终基础命名格式。
    const baseName =
      `${flag} 自建丨${nodeName} 丨 ${feature}`;


    return {
      proxy: p,
      baseName
    };

  });


  // ==================== 11. 重名自动编号 ====================

  const nameCounts = new Map();


  // 统计重名数量。
  for (const item of namedProxies) {

    nameCounts.set(
      item.baseName,
      (nameCounts.get(item.baseName) || 0) + 1
    );
  }


  const nameIndex = new Map();

  const usedNames = new Set();


  // 生成最终节点名称。
  return namedProxies.map(({ proxy, baseName }) => {

    const total =
      nameCounts.get(baseName) || 1;

    let finalName = baseName;


    if (total > 1) {

      let idx =
        (nameIndex.get(baseName) || 0) + 1;

      nameIndex.set(baseName, idx);

      finalName =
        `${baseName} ${String(idx).padStart(2, "0")}`;


      while (usedNames.has(finalName)) {

        idx += 1;

        nameIndex.set(baseName, idx);

        finalName =
          `${baseName} ${String(idx).padStart(2, "0")}`;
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

      finalName =
        `${baseName} ${String(idx).padStart(2, "0")}`;
    }


    usedNames.add(finalName);

    proxy.name = finalName;

    return proxy;

  });

}


// ==================== 12. 加载日志 ====================

console.log(
  "Ultimate Sub-Store Rename Script（全国家/地区 IPv4 + IPv6 GeoIP 增强版）加载完成"
);
