
/**
 * Ultimate Sub-Store Rename Script
 *
 * IPWho.is 主查询 + IP.SB 备用
 * 全国家/地区 IPv4 / IPv6 GeoIP 增强修复版
 *
 * 功能：
 * 1. IPWho.is 优先查询 IPv4 / IPv6 国家及国旗
 * 2. IPWho.is 失败自动切换 IP.SB
 * 3. 不硬编码全球国家列表，动态生成 ISO 国家旗帜
 * 4. GeoIP 优先于节点名称、SNI、Host 地区识别
 * 5. 支持原始 URI #fragment 节点名称提取
 * 6. 兼容 Sub-Store 已剥离 # 的情况
 * 7. 修复 IPv6 [地址]:端口 提取问题
 * 8. 支持压缩 IPv6、完整 IPv6、IPv4-mapped IPv6
 * 9. 支持 IPv4:端口、IPv6 方括号和 zone ID
 * 10. 支持 -us、-jp、-hk 等 ISO 国家代码后缀
 * 11. 保留信息节点过滤
 * 12. 保留协议识别
 * 13. 保留内存缓存和持久化缓存
 * 14. 保留并发去重及分批查询
 * 15. 重名节点自动追加 01、02……
 *
 * 输出格式：
 * 🇺🇸 自建丨Solare01 丨 HYSTERIA2
 *
 * 适用：
 * Sub-Store 节点操作 / 函数式脚本
 */

async function operator(proxies = [], targetPlatform, context) {

  // ==================================================
  // 1. 基础工具函数
  // ==================================================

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

  const lower = value => String(value || "").toLowerCase();

  const decodeURIComponentSafe = str => {
    try {
      return decodeURIComponent(String(str || ""));
    } catch (e) {
      return String(str || "");
    }
  };

  const cleanText = value => {
    return decodeURIComponentSafe(value)
      .replace(/[\r\n\t]+/g, " ")
      .trim();
  };


  // ==================================================
  // 2. 原始 URI 恢复及节点名称提取
  // ==================================================

  /**
   * 从代理对象中递归收集可能存在的原始 URI。
   *
   * 某些 Sub-Store 解析场景中：
   * p.name 可能已经被替换为默认名称，
   * 原始 URI 可能保留在其他属性中。
   */

  const collectStrings = (obj, maxDepth = 4) => {
    const results = [];
    const visited = new WeakSet();

    const walk = (value, depth) => {
      if (results.length >= 150) return;

      if (typeof value === "string") {
        results.push(value);
        return;
      }

      if (!value || typeof value !== "object") return;
      if (depth > maxDepth) return;
      if (visited.has(value)) return;

      visited.add(value);

      if (Array.isArray(value)) {
        for (const item of value) {
          walk(item, depth + 1);
        }
        return;
      }

      for (const key of Object.keys(value)) {
        walk(value[key], depth + 1);
      }
    };

    walk(obj, 0);
    return results;
  };


  /**
   * 从原始 URI 提取 # 后面的 fragment。
   *
   * 示例：
   * hysteria2://uuid@[IPv6]:25736?...#Solare01-us
   *
   * 返回：
   * Solare01-us
   */

  const extractURIFragment = value => {
    const str = String(value || "").trim();

    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(str)) {
      return "";
    }

    const hashIndex = str.indexOf("#");

    if (hashIndex < 0) return "";

    let fragment = str.slice(hashIndex + 1);

    fragment = fragment
      .split(/[\r\n]/)[0]
      .trim();

    return cleanText(fragment);
  };


  /**
   * 判断是否属于 Sub-Store 自动生成的默认名称。
   */

  const isGeneratedName = value => {
    const name = cleanText(value);

    if (!name) return true;

    return (
      /^(hysteria2|hysteria|vmess|vless|trojan|ss|ssr|socks5|http|wireguard)\s*\[/i.test(name) ||
      /^(hysteria2|hysteria|vmess|vless|trojan)\s+\S+:\d+$/i.test(name)
    );
  };


  /**
   * 从候选名称中提取实际节点名称。
   *
   * 兼容：
   * Solare01-us
   * #Solare01-us
   * Solare01
   * %23Solare01-us
   */

  const cleanNodeLabel = value => {
    let name = cleanText(value);

    if (!name) return "";

    name = name.replace(/^#+/, "").trim();

    if (!name) return "";

    // 去除常见默认协议前缀。
    name = name.replace(
      /^(?:Hysteria2|Hysteria|VMess|VLESS|Trojan|Shadowsocks|SS|SSR)\s+/i,
      ""
    );

    // 去除 IPv6 / IPv4 地址及端口。
    name = name.replace(
      /\s*\[[0-9a-f:%.]+\](?::\d+)?/ig,
      ""
    );

    name = name.replace(
      /\s+\d{1,3}(?:\.\d{1,3}){3}:\d+/g,
      ""
    );

    name = name.replace(/\s+/g, " ").trim();

    return name;
  };


  /**
   * 提取节点名称。
   *
   * 优先级：
   * 1. 原始 URI fragment
   * 2. remarks / remark / ps / tag
   * 3. p.name
   * 4. 其他可用名称字段
   */

  const extractNodeName = proxy => {

    // 第一优先级：扫描原始 URI。
    const allStrings = collectStrings(proxy);

    for (const value of allStrings) {
      if (
        /^[a-z][a-z0-9+.-]*:\/\//i.test(
          String(value || "").trim()
        )
      ) {
        const fragment = extractURIFragment(value);

        if (fragment) {
          return cleanNodeLabel(fragment) || "Node";
        }
      }
    }

    // 第二优先级：可能保存原始名称的字段。
    const preferredFields = [
      "remarks",
      "remark",
      "ps",
      "tag",
      "displayName",
      "nodeName",
      "alias",
      "name"
    ];

    for (const key of preferredFields) {
      const value = proxy && proxy[key];

      if (typeof value !== "string") continue;

      const candidate = cleanText(value);

      if (!candidate || isGeneratedName(candidate)) {
        continue;
      }

      const fragment = extractURIFragment(candidate);

      if (fragment) {
        return cleanNodeLabel(fragment) || "Node";
      }

      return cleanNodeLabel(candidate) || "Node";
    }

    // 第三优先级：从其他字符串中恢复 fragment。
    for (const value of allStrings) {
      const fragment = extractURIFragment(value);

      if (fragment) {
        return cleanNodeLabel(fragment) || "Node";
      }
    }

    return "Node";
  };


  // ==================================================
  // 3. 信息节点过滤
  // ==================================================

  const nameClearRegex =
    /(套餐|到期|剩余|流量|订阅|官网|客服|测试|群|过期|工单)/i;


  // ==================================================
  // 4. 国家代码与国旗处理
  // ==================================================

  const FLAG_MAP = new Map([
    ["香港", "🇭🇰"],
    ["日本", "🇯🇵"],
    ["韩国", "🇰🇷"],
    ["台湾", "🇹🇼"],
    ["新加坡", "🇸🇬"],
    ["美国", "🇺🇸"],
    ["英国", "🇬🇧"],
    ["加拿大", "🇨🇦"],
    ["德国", "🇩🇪"],
    ["法国", "🇫🇷"],
    ["荷兰", "🇳🇱"],
    ["澳大利亚", "🇦🇺"],
    ["新西兰", "🇳🇿"],
    ["俄罗斯", "🇷🇺"],
    ["印度", "🇮🇳"],
    ["泰国", "🇹🇭"],
    ["越南", "🇻🇳"],
    ["马来西亚", "🇲🇾"],
    ["印度尼西亚", "🇮🇩"],
    ["菲律宾", "🇵🇭"],
    ["土耳其", "🇹🇷"],
    ["瑞士", "🇨🇭"],
    ["意大利", "🇮🇹"],
    ["西班牙", "🇪🇸"],
    ["瑞典", "🇸🇪"],
    ["芬兰", "🇫🇮"],
    ["挪威", "🇳🇴"],
    ["丹麦", "🇩🇰"],
    ["波兰", "🇵🇱"],
    ["巴西", "🇧🇷"],
    ["阿根廷", "🇦🇷"],
    ["墨西哥", "🇲🇽"],
    ["阿联酋", "🇦🇪"],
    ["以色列", "🇮🇱"],
    ["南非", "🇿🇦"],
    ["其他", "🌍"]
  ]);

  const EMOJI_TO_REGION = new Map();

  for (const [region, flag] of FLAG_MAP) {
    EMOJI_TO_REGION.set(flag, region);
  }


  /**
   * ISO 3166-1 alpha-2 动态生成国旗。
   */

  const countryCodeToFlag = countryCode => {
    const code = String(countryCode || "")
      .trim()
      .toUpperCase();

    if (!/^[A-Z]{2}$/.test(code)) return "";

    const specialFlags = {
      UK: "🇬🇧",
      XK: "🇽🇰"
    };

    if (specialFlags[code]) {
      return specialFlags[code];
    }

    const base = 0x1F1E6;

    return String.fromCodePoint(
      base + code.charCodeAt(0) - 65,
      base + code.charCodeAt(1) - 65
    );
  };


  /**
   * 国家代码后缀直接识别。
   *
   * Solare01-us -> US -> 🇺🇸
   * Tokyo-jp -> JP -> 🇯🇵
   */

  const detectCountryCodeSuffix = text => {
    const value = cleanText(text);

    const match = value.match(
      /(?:^|[-_ ])([a-z]{2})$/i
    );

    if (!match) return "";

    const code = match[1].toUpperCase();

    // ISO 两位代码格式验证。
    if (!/^[A-Z]{2}$/.test(code)) return "";

    return code;
  };


  // ==================================================
  // 5. 地区关键词识别
  // ==================================================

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
      patterns: [
        /united.?states|america|\bus\b|洛杉矶/i
      ]
    },
    {
      region: "英国",
      patterns: [/united.?kingdom|\buk\b|英国/i]
    },
    {
      region: "加拿大",
      patterns: [/canada|\bca\b|加拿大/i]
    },
    {
      region: "德国",
      patterns: [/germany|\bde\b|德国/i]
    },
    {
      region: "法国",
      patterns: [/france|\bfr\b|法国/i]
    },
    {
      region: "荷兰",
      patterns: [/netherlands|\bnl\b|荷兰/i]
    },
    {
      region: "澳大利亚",
      patterns: [/australia|\bau\b|澳大利亚/i]
    },
    {
      region: "新西兰",
      patterns: [/new.?zealand|\bnz\b|新西兰/i]
    },
    {
      region: "俄罗斯",
      patterns: [/russia|\bru\b|俄罗斯/i]
    },
    {
      region: "印度",
      patterns: [/india|\bin\b|印度/i]
    },
    {
      region: "泰国",
      patterns: [/thailand|\bth\b|泰国/i]
    },
    {
      region: "越南",
      patterns: [/vietnam|\bvn\b|越南/i]
    },
    {
      region: "马来西亚",
      patterns: [/malaysia|\bmy\b|马来西亚/i]
    },
    {
      region: "菲律宾",
      patterns: [/philippines|\bph\b|菲律宾/i]
    },
    {
      region: "土耳其",
      patterns: [/turkey|\btr\b|土耳其/i]
    },
    {
      region: "瑞士",
      patterns: [/switzerland|\bch\b|瑞士/i]
    },
    {
      region: "意大利",
      patterns: [/italy|\bit\b|意大利/i]
    },
    {
      region: "西班牙",
      patterns: [/spain|\bes\b|西班牙/i]
    }
  ];


  const detectRegion = text => {
    const value = String(text || "");

    const emojiMatch = value.match(
      /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g
    );

    if (emojiMatch) {
      for (const emoji of emojiMatch) {
        if (EMOJI_TO_REGION.has(emoji)) {
          return EMOJI_TO_REGION.get(emoji);
        }
      }
    }

    for (const item of REGION_PATTERNS) {
      if (
        item.patterns.some(pattern => pattern.test(value))
      ) {
        return item.region;
      }
    }

    return "其他";
  };


  // ==================================================
  // 6. IPv4 / IPv6 地址处理
  // ==================================================

  const stripIPDecorations = value => {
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


  const isValidIPv4 = ip => {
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
   * IPv6 解析为 8 组十六进制。
   */

  const parseIPv6 = value => {
    if (typeof value !== "string") return null;

    let ip = stripIPDecorations(value).toLowerCase();

    if (!ip || !ip.includes(":")) return null;

    // IPv4 embedded IPv6。
    if (ip.includes(".")) {
      const lastColon = ip.lastIndexOf(":");

      if (lastColon < 0) return null;

      const ipv4 = ip.slice(lastColon + 1);

      if (!isValidIPv4(ipv4)) return null;

      const octets = ipv4.split(".").map(Number);

      const high = (
        (octets[0] << 8) | octets[1]
      ).toString(16);

      const low = (
        (octets[2] << 8) | octets[3]
      ).toString(16);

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
        groups.some(
          part => !/^[0-9a-f]{1,4}$/.test(part)
        )
      ) {
        return null;
      }
    }

    if (groups.length !== 8) return null;

    return groups.map(part => part.padStart(4, "0"));
  };


  /**
   * 从 server 字段提取纯 IP。
   *
   * 支持：
   * [2607:e0c0:6:4::102]:25736
   * 2607:e0c0:6:4::102
   * 192.168.1.1:443
   * [fe80::1%eth0]:443
   */

  const extractServerIP = value => {
    let input = String(value || "").trim();

    if (!input) return "";

    // IPv6 方括号格式。
    const bracketMatch = input.match(
      /^\[([^\]]+)\](?::\d+)?$/
    );

    if (bracketMatch) {
      input = bracketMatch[1];
    } else if (
      !input.includes(":") ||
      isValidIPv4(input)
    ) {
      // IPv4 或其他不含冒号的地址。
      input = input;
    } else {
      // 兼容 IPv4:端口。
      const ipv4PortMatch = input.match(
        /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/
      );

      if (ipv4PortMatch) {
        input = ipv4PortMatch[1];
      }
    }

    input = stripIPDecorations(input);

    return normalizeIP(input);
  };


  /**
   * 统一 IP 格式。
   */

  const normalizeIP = value => {
    const ip = stripIPDecorations(value);

    if (isValidIPv4(ip)) {
      return ip;
    }

    const groups = parseIPv6(ip);

    if (!groups) return "";

    const values = groups.map(
      part => parseInt(part, 16)
    );

    const isIPv4Mapped =
      values.slice(0, 5).every(value => value === 0) &&
      values[5] === 0xffff;

    if (isIPv4Mapped) {
      return [
        values[6] >> 8,
        values[6] & 0xff,
        values[7] >> 8,
        values[7] & 0xff
      ].join(".");
    }

    return groups.join(":");
  };


  /**
   * 排除不能进行公网 GeoIP 查询的特殊地址。
   */

  const isGeoIPEligibleIP = ip => {

    if (isValidIPv4(ip)) {
      const parts = ip.split(".").map(Number);

      const a = parts[0];
      const b = parts[1];

      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0) ||
        (a === 198 && (b === 18 || b === 19))
      ) {
        return false;
      }

      return true;
    }

    const groups = parseIPv6(ip);

    if (!groups) return false;

    const values = groups.map(
      part => parseInt(part, 16)
    );

    const allZero = values.every(v => v === 0);

    const loopback =
      values.slice(0, 7).every(v => v === 0) &&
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

    const ipv4Mapped =
      values.slice(0, 5).every(v => v === 0) &&
      values[5] === 0xffff;

    return !(
      allZero ||
      loopback ||
      uniqueLocal ||
      linkLocal ||
      multicast ||
      documentation ||
      deprecatedSiteLocal ||
      ipv4Mapped
    );
  };


  // ==================================================
  // 7. GeoIP API 配置与缓存
  // ==================================================

  const GEOIP_CACHE_PREFIX = "rename-ip-geoip-v4:";

  const GEOIP_CACHE_TTL =
    7 * 24 * 60 * 60 * 1000;

  const GEOIP_TIMEOUT = 5000;

  const GEOIP_CONCURRENCY = 4;

  const geoipCache = new Map();

  const pendingGeoRequests = new Map();

  const http =
    typeof $substore !== "undefined" &&
    $substore &&
    $substore.http
      ? $substore.http
      : null;


  /**
   * 统一处理 HTTP 响应。
   */

  const parseHTTPResponse = (response, providerName) => {

    const statusCode = Number(
      response && (
        response.statusCode ||
        response.status
      )
    );

    if (
      statusCode &&
      (statusCode < 200 || statusCode >= 300)
    ) {
      throw new Error(
        `${providerName} HTTP ${statusCode}`
      );
    }

    let body =
      response && response.body !== undefined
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
      throw new Error(
        `${providerName} 返回内容为空或格式错误`
      );
    }

    return body;
  };


  const requestJSON = async (url, providerName) => {

    if (!http || typeof http.get !== "function") {
      throw new Error(
        "$substore.http.get 不可用"
      );
    }

    const response = await http.get({
      url,
      timeout: GEOIP_TIMEOUT,
      headers: {
        Accept: "application/json",
        "User-Agent": "Sub-Store-IP-GeoIP-Rename/4.0"
      }
    });

    return parseHTTPResponse(response, providerName);
  };


  /**
   * 统一 GeoIP 数据。
   */

  const normalizeGeoData = (
    countryCode,
    country,
    flag
  ) => {

    const code = String(countryCode || "")
      .trim()
      .toUpperCase();

    if (!/^[A-Z]{2}$/.test(code)) {
      return null;
    }

    const resolvedFlag =
      (
        typeof flag === "string" &&
        flag.trim()
      ) ||
      countryCodeToFlag(code) ||
      "🌍";

    return {
      countryCode: code,
      country: String(country || "").trim(),
      flag: resolvedFlag
    };
  };


  /**
   * 持久化缓存读取。
   */

  const readPersistentCache = cacheKey => {

    try {
      if (
        typeof scriptResourceCache === "undefined"
      ) {
        return null;
      }

      const cached = scriptResourceCache.get(cacheKey);

      if (!cached) return null;

      let data = cached;

      if (typeof cached === "string") {
        try {
          data = JSON.parse(cached);
        } catch (e) {
          data = {
            countryCode: cached
          };
        }
      }

      if (!data || typeof data !== "object") {
        return null;
      }

      return normalizeGeoData(
        data.countryCode || data.country_code,
        data.country || "",
        data.flag || ""
      );

    } catch (e) {
      return null;
    }
  };


  /**
   * 持久化缓存写入。
   */

  const writePersistentCache = (cacheKey, data) => {

    try {
      if (
        typeof scriptResourceCache !== "undefined"
      ) {
        scriptResourceCache.set(
          cacheKey,
          JSON.stringify(data),
          GEOIP_CACHE_TTL
        );
      }
    } catch (e) {
      // 缓存不可用不影响正常运行。
    }
  };


  // ==================================================
  // 8. IPWho.is 主查询
  // ==================================================

  const queryIPWho = async ip => {

    const url = `https://ipwho.is/${ip}`;

    const data = await requestJSON(
      url,
      "IPWho.is"
    );

    if (data.success === false) {
      throw new Error(
        String(data.message || "IPWho.is 查询失败")
      );
    }

    const countryCode = String(
      data.country_code ||
      data.countryCode ||
      ""
    ).trim().toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error(
        "IPWho.is 未返回有效 country_code"
      );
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
      throw new Error(
        "IPWho.is 返回的国家/地区数据无效"
      );
    }

    return result;
  };


  // ==================================================
  // 9. IP.SB 备用查询
  // ==================================================

  const queryIPSB = async ip => {

    const url = `https://api.ip.sb/geoip/${ip}`;

    const data = await requestJSON(
      url,
      "IP.SB"
    );

    const countryCode = String(
      data.country_code ||
      data.countryCode ||
      data.country_code2 ||
      ""
    ).trim().toUpperCase();

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new Error(
        "IP.SB 未返回有效 country_code"
      );
    }

    const result = normalizeGeoData(
      countryCode,
      data.country || "",
      ""
    );

    if (!result) {
      throw new Error(
        "IP.SB 返回的国家/地区数据无效"
      );
    }

    return result;
  };


  // ==================================================
  // 10. 统一 GeoIP 查询入口
  // ==================================================

  const getGeoData = async ip => {

    const normalizedIP = normalizeIP(ip);

    if (
      !normalizedIP ||
      !isGeoIPEligibleIP(normalizedIP)
    ) {
      return null;
    }

    // 内存缓存。
    if (geoipCache.has(normalizedIP)) {
      return geoipCache.get(normalizedIP);
    }

    // 并发请求去重。
    if (pendingGeoRequests.has(normalizedIP)) {
      return pendingGeoRequests.get(normalizedIP);
    }

    const requestPromise = (async () => {

      const cacheKey =
        GEOIP_CACHE_PREFIX + normalizedIP;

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

      if (result) {

        geoipCache.set(normalizedIP, result);

        writePersistentCache(cacheKey, result);

        return result;
      }

      // 查询失败不写入持久化缓存。
      geoipCache.set(normalizedIP, null);

      return null;

    })();

    pendingGeoRequests.set(
      normalizedIP,
      requestPromise
    );

    try {
      return await requestPromise;
    } finally {
      pendingGeoRequests.delete(normalizedIP);
    }
  };


  // ==================================================
  // 11. 协议识别
  // ==================================================

  const detectFeature = p => {

    const type = lower(
      get(p, ["type", "protocol"])
    );

    const net = lower(
      get(p, ["network", "transport"])
    );

    const sec = lower(
      get(p, ["security"])
    );

    const flow = lower(
      get(p, ["flow"])
    );

    // Hysteria 系列。
    if (
      type.includes("hysteria2") ||
      type.includes("hysteria-2") ||
      type === "hy2"
    ) {
      return "HYSTERIA2";
    }

    if (
      type.includes("hysteria")
    ) {
      return "HYSTERIA";
    }

    if (type.includes("tuic")) {
      return "TUIC";
    }

    if (type.includes("wireguard")) {
      return "WIREGUARD";
    }

    if (type.includes("shadowsocks")) {
      return "SS";
    }

    if (type.includes("trojan")) {
      return "TROJAN";
    }

    if (type.includes("vmess")) {
      return "VMESS";
    }

    if (type.includes("vless")) {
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

      return "VLESS";
    }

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

    return type
      ? type.toUpperCase()
      : net
        ? net.toUpperCase()
        : "Node";
  };


  // ==================================================
  // 12. 主处理逻辑
  // ==================================================

  if (!Array.isArray(proxies)) {
    return [];
  }

  // 过滤信息节点。
  const filteredProxies = proxies.filter(p => {

    if (!p || typeof p !== "object") {
      return false;
    }

    return !nameClearRegex.test(
      String(p.name || "")
    );
  });


  /**
   * 收集唯一公网 IP。
   *
   * 重要修复：
   * 不再直接使用 p.server。
   * 统一通过 extractServerIP 提取纯 IP。
   */

  const uniqueIPs = [
    ...new Set(
      filteredProxies
        .map(p => extractServerIP(p.server || ""))
        .filter(
          ip => ip && isGeoIPEligibleIP(ip)
        )
    )
  ];

  console.log(
    `[GeoIP] 待查询唯一 IPv4 / IPv6 数量：${uniqueIPs.length}`
  );


  // ==================================================
  // 13. 分批并发查询
  // ==================================================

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
      batch.map(ip => getGeoData(ip))
    );
  }


  // ==================================================
  // 14. 生成基础名称
  // ==================================================

  const namedProxies = filteredProxies.map(p => {

    const decodedName = cleanText(p.name || "");

    // 从名称、SNI、Host 等字段收集地区识别信息。
    const text = lower([
      decodedName,
      p.server,
      p.sni,
      p.host,
      p.servername,
      p.peer
    ].join(" "));

    // 正确提取 server IP。
    const serverIP = extractServerIP(
      p.server || ""
    );

    // GeoIP 数据。
    const geoData = serverIP
      ? (geoipCache.get(serverIP) || null)
      : null;

    // 节点名称。
    const nodeName = extractNodeName(p);

    // 国家代码后缀识别。
    const suffixCode = detectCountryCodeSuffix(
      nodeName
    );

    const suffixFlag = suffixCode
      ? countryCodeToFlag(suffixCode)
      : "";

    // 名称关键词识别。
    const fallbackRegion = detectRegion(text);

    const fallbackFlag =
      FLAG_MAP.get(fallbackRegion) || "🌍";

    /**
     * 地区优先级：
     *
     * 1. GeoIP 查询结果
     * 2. 节点名称 ISO 国家代码后缀
     * 3. 原有地区关键词
     */

    const flag =
      (geoData && geoData.flag) ||
      suffixFlag ||
      fallbackFlag;

    // 协议识别。
    const feature = detectFeature(p);

    // 最终名称。
    const baseName =
      `${flag} 自建丨${nodeName} 丨 ${feature}`;

    console.log(
      `[Rename] ${p.name || "Unknown"} -> ${baseName} | IP: ${serverIP || "Domain"} | GeoIP: ${geoData ? geoData.countryCode : "Unavailable"}`
    );

    return {
      proxy: p,
      baseName
    };
  });


  // ==================================================
  // 15. 重名自动编号
  // ==================================================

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


// ==================================================
// 16. 加载日志
// ==================================================

console.log(
  "Ultimate Sub-Store Rename Script（IPWho.is 主查询 + IP.SB 备用 GeoIP IPv4/IPv6 修复版）加载完成"
);
