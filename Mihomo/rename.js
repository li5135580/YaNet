/**
 * Ultimate Sub-Store Rename Script（增强版，支持URL编码国旗 + IP.SB 自动查归属地替换 # 与首个 - 之间内容）
 * 功能：
 * 1. 自动识别地区（中/英/关键词 + URL编码国旗）
 * 2. 自动提取IP前两段 / 域名简化
 * 3. 自动识别协议类型（Vision / Reality / WS / gRPC / TCP）
 * 4. 自动过滤信息节点
 * 5. 自动通过 IP.SB 查询节点 IP 归属地，并将 "#"（及后续内容）到第一个 "-" 之间的段替换为小写地区代码（如 jp）
 * 6. 输出统一格式：🇯🇵 自建| 123.45 | Vision-gRPC
 */

async function operator(proxies = []) {
  // ==================== 基础工具函数 ====================

  const get = (obj, keys) => {
    for (const k of keys) {
      if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
        return String(obj[k]);
      }
    }
    return "";
  };

  const lower = (v) => String(v || "").toLowerCase();

  const decodeURIComponentSafe = (str) => {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return str;
    }
  };

  const isIPv4 = (str) => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(str || "").trim());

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

  const CODE_TO_REGION = new Map([
    ["HK", "香港"],
    ["JP", "日本"],
    ["KR", "韩国"],
    ["TW", "台湾"],
    ["SG", "新加坡"],
    ["US", "美国"],
    ["GB", "英国"]
  ]);

  // ==================== 地区识别规则 ====================

  const REGION_PATTERNS = [
    { region: "香港", patterns: [/hong.?kong|\bhk\b|香港/i] },
    { region: "日本", patterns: [/japan|tokyo|osaka|\bjp\b|日本/i] },
    { region: "韩国", patterns: [/korea|seoul|\bkr\b|韩国/i] },
    { region: "台湾", patterns: [/taiwan|\btw\b|台湾/i] },
    { region: "新加坡", patterns: [/singapore|\bsg\b|新加坡/i] },
    { region: "美国", patterns: [/united.?states|america|\bus\b|洛杉矶/i] },
    { region: "英国", patterns: [/united.?kingdom|\buk\b|英国/i] }
  ];

  // ==================== IP.SB 归属地查询（带缓存与超时） ====================

  const ipRegionCache = new Map();

  const queryIpSbRegionCode = async (ip) => {
    const cleanIp = String(ip || "").trim();
    if (!isIPv4(cleanIp)) return "";

    if (ipRegionCache.has(cleanIp)) {
      return ipRegionCache.get(cleanIp);
    }

    if (typeof fetch !== "function") {
      return "";
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;

    try {
      const resp = await fetch(`https://api.ip.sb/geoip/${encodeURIComponent(cleanIp)}`, {
        headers: {
          "User-Agent": "Mozilla/5.0 Sub-Store"
        },
        signal: controller ? controller.signal : undefined
      });
      if (!resp.ok) {
        ipRegionCache.set(cleanIp, "");
        return "";
      }
      const data = await resp.json();
      const code = lower(data && (data.country_code || data.country_code_iso3 || ""));
      ipRegionCache.set(cleanIp, code);
      return code;
    } catch (e) {
      ipRegionCache.set(cleanIp, "");
      return "";
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  /**
   * 将字符串中 "#" 到第一个 "-" 之间的内容替换为指定地区代码
   * 若字符串中没有 "#"，则在末尾追加 "#<code>-"
   * 若 "#" 后没有 "-"，则替换为 "#<code>"
   */
  const replaceHashBeforeFirstDash = (str, regionCode) => {
    if (!regionCode) return str;
    const text = String(str || "");
    const hashIdx = text.indexOf("#");
    if (hashIdx === -1) {
      return `${text}#${regionCode}`;
    }
    const afterHash = text.slice(hashIdx + 1);
    const dashIdx = afterHash.indexOf("-");
    if (dashIdx === -1) {
      return `${text.slice(0, hashIdx + 1)}${regionCode}`;
    }
    return `${text.slice(0, hashIdx + 1)}${regionCode}${afterHash.slice(dashIdx)}`;
  };

  // ==================== 地区识别函数 ====================

  const detectRegion = (text, ipCountryCode = "") => {
    const emojiMatch = text.match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g);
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

    const upperCode = String(ipCountryCode || "").toUpperCase();
    if (upperCode && CODE_TO_REGION.has(upperCode)) {
      return CODE_TO_REGION.get(upperCode);
    }

    return "其他";
  };

  // ==================== IP / 域名处理 ====================

  const DOMAIN_SUFFIXES = /\.(com|net|org|xyz|io|co|cn)$/i;

  const simplifyEntry = (server) => {
    let s = String(server || "").toLowerCase().trim();

    if (!s) return "unknown";

    if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
      const parts = s.split(".");
      return `${parts[0]}.${parts[1]}`;
    }

    return s
      .replace(/^www\./, "")
      .replace(DOMAIN_SUFFIXES, "")
      .split(".")[0];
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

  const filteredProxies = proxies.filter(p => !nameClearRegex.test(p.name));

  return await Promise.all(
    filteredProxies.map(async (p) => {
      const decodedName = decodeURIComponentSafe(p.name || "");
      const serverIp = isIPv4(p.server) ? p.server.trim() : "";
      const ipCode = serverIp ? await queryIpSbRegionCode(serverIp) : "";

      const text = lower([
        decodedName,
        ipCode,
        p.server,
        p.sni,
        p.host
      ].join(" "));

      // 1️⃣ 地区识别
      const region = detectRegion(text, ipCode);

      // 2️⃣ 国旗
      const flag = FLAG_MAP.get(region) || "🌍";

      // 3️⃣ IP/入口
      const entry = simplifyEntry(p.server || p.sni);

      // 4️⃣ 协议
      const feature = detectFeature(p);

      // 5️⃣ 最终名称：固定“自建”
      p.name = `${flag} 自建| ${entry} | ${feature}`;

      // 6️⃣ 若节点对象附带了原始分享链接/片段字段，同步替换 "#" 到第一个 "-" 之间的地区代码
      if (ipCode) {
        for (const rawKey of ["url", "uri", "raw", "_raw", "link"]) {
          if (typeof p[rawKey] === "string" && p[rawKey].includes("#")) {
            p[rawKey] = replaceHashBeforeFirstDash(p[rawKey], ipCode);
          }
        }
      }

      return p;
    })
  );
}

console.log("增强版脚本加载完成");
