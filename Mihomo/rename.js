/**
 * Ultimate Sub-Store Rename Script (Custom Short IP Format)
 * 输出格式：国旗 自建丨节点名称丨简略可区分IP（重名自动追加 01、02...）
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

  // 提取节点名称：
  // 1) 优先取 # 后至第一个 - 之间的内容（如 Solare01-los-free01 -> Solare01）
  // 2) 若 p.name 已被改写成 "Hysteria2 [2607:...]:65031" 等默认名，尝试剥离协议与地址前缀
  const extractNodeName = (proxy) => {
    const rawName = decodeURIComponentSafe((proxy && proxy.name) || "").trim();
    if (!rawName) return "Node";

    const hashIndex = rawName.indexOf("#");
    const afterHash = (
      hashIndex !== -1 ? rawName.slice(hashIndex + 1) : rawName
    ).trim();

    if (!afterHash) return "Node";

    const dashIndex = afterHash.indexOf("-");
    if (dashIndex > 0) {
      return afterHash.slice(0, dashIndex).trim() || afterHash;
    }

    // 兼容上游把节点名改写为 "协议 [IPv6]:端口" 或 "协议 IP:端口" 的情况
    const cleaned = afterHash
      .replace(
        /^(?:hysteria2|hy2|vless|vmess|trojan|ss|ssr|tuic|anytls|wireguard|wg)\s+/i,
        ""
      )
      .replace(/\[[0-9a-fA-F:%]+\](?::\d+)?$/g, "")
      .replace(/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/g, "")
      .trim();

    if (cleaned) {
      const cleanedDash = cleaned.indexOf("-");
      return cleanedDash > 0 ? cleaned.slice(0, cleanedDash).trim() : cleaned;
    }

    return afterHash;
  };


  // ==================== 2. 信息节点过滤 ====================

  const nameClearRegex = /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;


  // ==================== 3. 国旗与国家代码处理 ====================

  const FLAG_MAP = new Map([
    ["香港", "🇭🇰"],
    ["日本", "🇯🇵"],
    ["韩国", "🇰🇷"],
    ["台湾", "🇹🇼"],
    ["新加坡", "🇸🇬"],
    ["美国", "🇺🇸"],
    ["英国", "🇬🇧"],
    ["加拿大", "🇨🇦"],
    ["其他", "🌍"]
  ]);

  const EMOJI_TO_REGION = new Map([
    ["🇭🇰", "香港"],
    ["🇯🇵", "日本"],
    ["🇰🇷", "韩国"],
    ["🇹🇼", "台湾"],
    ["🇸🇬", "新加坡"],
    ["🇺🇸", "美国"],
    ["🇬🇧", "英国"],
    ["🇨🇦", "加拿大"]
  ]);

  const countryCodeToFlag = (countryCode) => {
    const code = String(countryCode || "").trim().toUpperCase();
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


  // ==================== 4. 原有地区关键词识别 ====================

  const REGION_PATTERNS = [
    { region: "香港", patterns: [/hong.?kong|\bhk\b|香港/i] },
    { region: "日本", patterns: [/japan|tokyo|osaka|\bjp\b|日本/i] },
    { region: "韩国", patterns: [/korea|seoul|\bkr\b|韩国/i] },
    { region: "台湾", patterns: [/taiwan|\btw\b|台湾/i] },
    { region: "新加坡", patterns: [/singapore|\bsg\b|新加坡/i] },
    { region: "美国", patterns: [/united.?states|america|\bus\b|洛杉矶/i] },
    { region: "英国", patterns: [/united.?kingdom|\buk\b|英国/i] },
    { region: "加拿大", patterns: [/canada|toronto|vancouver|\bca\b|加拿大/i] }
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


  // ==================== 5. IPv4 / IPv6 地址处理与简略化 ====================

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

  const parseIPv6 = (value) => {
    if (typeof value !== "string") return null;

    let ip = stripIPDecorations(value).toLowerCase();
    if (!ip || ip.indexOf(":") === -1) return null;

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

  const normalizeIP = (value) => {
    const ip = stripIPDecorations(value);

    if (isValidIPv4(ip)) return ip;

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

  const isGeoIPEligibleIP = (ip) => {
    if (isValidIPv4(ip)) return true;

    const groups = parseIPv6(ip);
    if (!groups) return false;

    const values = groups.map(part => parseInt(part, 16));
    const allZero = values.every(value => value === 0);
    const loopback =
      values.slice(0, 7).every(value => value === 0) &&
      values[7] === 1;
    const uniqueLocal = (values[0] & 0xfe00) === 0xfc00;
    const linkLocal = (values[0] & 0xffc0) === 0xfe80;
    const multicast = (values[0] & 0xff00) === 0xff00;
    const documentation =
      values[0] === 0x2001 && values[1] === 0x0db8;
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

  // 生成简略且可区分的 IP/地址标识：
  // - IPv4（如 192.0.2.123）-> *.2.123（保留后两段，同网段节点易区分）
  // - IPv6（如 2607:e0c0:0006:0004:0000:0000:0000:0102）-> 2607..:102（保留首段与尾段去前导零）
  // - 域名 -> 主机/主域名简略形式
  const formatShortAddress = (rawServer) => {
    const cleanServer = stripIPDecorations(rawServer || "");
    if (!cleanServer) return "unknown";

    if (isValidIPv4(cleanServer)) {
      const parts = cleanServer.split(".");
      return `*.${parts[2]}.${parts[3]}`;
    }

    const groups = parseIPv6(cleanServer);
    if (groups) {
      const first = groups[0].replace(/^0+/, "") || "0";
      const last = groups[7].replace(/^0+/, "") || "0";
      return `${first}..:${last}`;
    }

    // 域名兜底：若过长则取首尾简写
    if (cleanServer.length > 20) {
      return `${cleanServer.slice(0, 8)}..${cleanServer.slice(-8)}`;
    }
    return cleanServer;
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

  const writePersistentCache = (cacheKey, data) => {
    try {
      if (typeof scriptResourceCache !== "undefined") {
        scriptResourceCache.set(
          cacheKey,
          JSON.stringify(data),
          GEOIP_CACHE_TTL
        );
      }
    } catch (e) {}
  };


  // ==================== 7. IPWho.is 主查询 ====================

  const queryIPWho = async (ip) => {
    const url = `https://ipwho.is/${ip}`;
    const data = await requestJSON(url, "IPWho.is");

    if (data.success === false) {
      throw new Error(String(data.message || "IPWho.is 查询失败"));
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
      ""
    );

    if (!result) {
      throw new Error("IP.SB 返回的国家/地区数据无效");
    }

    return result;
  };


  // ==================== 9. 统一 GeoIP 查询入口 ====================

  const getGeoData = async (ip) => {
    const normalizedIP = normalizeIP(ip);

    if (!normalizedIP || !isGeoIPEligibleIP(normalizedIP)) {
      return null;
    }

    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    const cacheKey = GEOIP_CACHE_PREFIX + normalizedIP;
    const cached = readPersistentCache(cacheKey);
    if (cached) {
      geoipCache.set(normalizedIP, cached);
      return cached;
    }

    let result = null;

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

    if (result) {
      geoipCache.set(normalizedIP, result);
      writePersistentCache(cacheKey, result);
      return result;
    }

    geoipCache.set(normalizedIP, null);
    return null;
  };


  // ==================== 10. 主处理逻辑 ====================

  const filteredProxies = proxies.filter(p => {
    return p && !nameClearRegex.test(String(p.name || ""));
  });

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

  for (let i = 0; i < uniqueIPs.length; i += GEOIP_CONCURRENCY) {
    const batch = uniqueIPs.slice(i, i + GEOIP_CONCURRENCY);
    await Promise.all(batch.map(ip => getGeoData(ip)));
  }


  // ==================== 11. 生成基础名称 ====================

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

    const geoFlag = geoData && geoData.flag
      ? geoData.flag
      : "";

    const fallbackRegion = detectRegion(text);
    const fallbackFlag = FLAG_MAP.get(fallbackRegion) || "🌍";
    const flag = geoFlag || fallbackFlag;

    const nodeName = extractNodeName(p);
    const shortIP = formatShortAddress(p.server);

    // 最终基础格式：国旗 自建丨节点名称丨简略可区分IP
    const baseName = `${flag} 自建丨${nodeName}丨${shortIP}`;

    return { proxy: p, baseName };
  });


  // ==================== 12. 重名自动编号 ====================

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

console.log(
  "Ultimate Sub-Store Rename Script（简略可区分 IP 版）加载完成"
);
