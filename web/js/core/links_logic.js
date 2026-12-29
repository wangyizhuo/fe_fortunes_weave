/* 纯实体超链接与哈希路由解析逻辑（零 DOM 依赖，Browser + Node.js 通用）
 * 统一管理全站「职业 / 技能 / 角色」三大实体的规范哈希、别名归一化与安全超链接生成。
 */
(function (root, factory) {
  const utils =
    typeof module === "object" && module.exports
      ? require("./utils.js")
      : root.FE.utils;
  const api = factory(utils);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.linksLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U) {
  const ENTITY_VIEWS = {
    char: "chars",
    class: "classes",
    skill: "skills",
    item: "items",
  };

  const ENTITY_LABELS = {
    char: "角色图鉴",
    class: "职业图鉴",
    skill: "技能图鉴",
    item: "道具百科",
  };

  const CLASS_ALIASES = {
    "飞驼兵": "飞鸵兵",
  };

  const CLASS_TIER_CODES = {
    "基础": "base",
    "初级": "basic",
    "中级": "mid",
    "上级": "adv",
    "高级": "adv",
    "最上级": "master",
    "神将": "hero",
  };

  const CHAR_ALIASES = {
    "迪": "迪托利希",
    "米迦": "米迦艾拉",
    "艾丝": "艾丝梅拉尔达",
    "奇洛": "奇洛伊卡",
  };

  function safeDecode(str) {
    try {
      return decodeURIComponent(str);
    } catch (_) {
      return str;
    }
  }

  /**
   * 解析 URL hash，支持 "#view" 以及 "#view/<entityTarget>" 两种格式。
   * 例如 "#chars/%E8%BF%AA%E6%89%98%E5%88%A9%E5%B8%8C" -> { view: "chars", target: "迪托利希" }
   */
  function parseRouteHash(hash, validViews, defaultView = "next") {
    const raw = String(hash || "").replace(/^#/, "").trim();
    if (!raw) return { view: defaultView, target: "" };
    const slash = raw.indexOf("/");
    const head = slash >= 0 ? raw.slice(0, slash) : raw;
    const tail = slash >= 0 ? safeDecode(raw.slice(slash + 1)).trim() : "";
    const view = Array.isArray(validViews) && validViews.includes(head) ? head : defaultView;
    return { view, target: view === head ? tail : "" };
  }

  /**
   * 构造稳定、可收藏/复用的规范实体哈希链接。
   */
  function buildEntityHref(kind, name) {
    const view = ENTITY_VIEWS[kind];
    if (!view || !name) return "#";
    return `#${view}/${encodeURIComponent(String(name).trim())}`;
  }

  /**
   * 根据模块数据构建全站实体规范索引表（职业 / 技能 / 角色 / 道具），缓存中英双语映射与职业阶级映射。
   */
  function buildEntityRegistry(sources) {
    const src = sources || {};
    const chars = new Set();
    const classes = new Set();
    const skills = new Set();
    const items = new Set();
    const itemAliases = new Map();
    const classTiers = new Map();
    const enNames = { char: new Map(), class: new Map(), skill: new Map(), item: new Map() };
    const enToCanon = { char: new Map(), class: new Map(), skill: new Map(), item: new Map() };

    const addEn = (kind, canon, en) => {
      const e = String(en || "").trim();
      if (!canon || !e) return;
      if (!enNames[kind].has(canon)) enNames[kind].set(canon, e);
      const low = e.toLowerCase();
      if (!enToCanon[kind].has(low)) enToCanon[kind].set(low, canon);
    };

    for (const c of src.characters || []) {
      if (c && c.name) {
        const n = String(c.name).trim();
        chars.add(n);
        addEn("char", n, c.enName);
      }
    }
    for (const c of src.classes || []) {
      if (c && c.name) {
        const n = String(c.name).trim();
        classes.add(n);
        if (c.tier) classTiers.set(n, String(c.tier).trim());
        addEn("class", n, c.enName);
      }
    }
    for (const s of src.skills || []) {
      if (s && s.name) {
        const n = String(s.name).trim();
        skills.add(n);
        addEn("skill", n, s.enName);
      }
    }
    for (const it of src.items || []) {
      if (it && it.name) {
        const n = String(it.name).trim();
        items.add(n);
        addEn("item", n, it.en || it.enName);
        if (it.id) itemAliases.set(String(it.id).trim(), n);
        for (const al of it.aliases || []) {
          if (al) itemAliases.set(String(al).trim(), n);
        }
      }
    }

    const sortedClasses = [...classes, ...Object.keys(CLASS_ALIASES)]
      .filter((v, i, a) => v && a.indexOf(v) === i)
      .sort((a, b) => b.length - a.length);

    return { chars, classes, skills, items, itemAliases, classTiers, sortedClasses, enNames, enToCanon };
  }

  /**
   * 将原始名称（含别名、英文名、括号附注如「哥莱亚斯（满好感）」）解析为图鉴内的规范名称；不存在则返回 null。
   */
  function resolveEntity(registry, kind, rawName) {
    if (!registry || !rawName) return null;
    const raw = String(rawName).trim();
    if (!raw) return null;
    const set =
      kind === "char" ? registry.chars
      : kind === "class" ? registry.classes
      : kind === "skill" ? registry.skills
      : kind === "item" ? registry.items
      : null;
    if (!set) return null;
    if (set.has(raw)) return raw;

    if (kind === "item" && registry.itemAliases && registry.itemAliases.has(raw)) {
      const hit = registry.itemAliases.get(raw);
      if (hit && set.has(hit)) return hit;
    }

    const aliasMap = kind === "class" ? CLASS_ALIASES : kind === "char" ? CHAR_ALIASES : null;
    if (aliasMap && aliasMap[raw] && set.has(aliasMap[raw])) return aliasMap[raw];

    const enMap = registry.enToCanon && registry.enToCanon[kind];
    if (enMap) {
      const hit = enMap.get(raw.toLowerCase());
      if (hit && set.has(hit)) return hit;
    }

    // 剥离尾部括号附注（如「哥莱亚斯（满好感）」）后再匹配
    const stripped = raw.replace(/[（(][^）)]*[）)]\s*$/, "").trim();
    if (stripped && stripped !== raw) {
      if (set.has(stripped)) return stripped;
      if (aliasMap && aliasMap[stripped] && set.has(aliasMap[stripped])) return aliasMap[stripped];
      if (kind === "item" && registry.itemAliases && registry.itemAliases.has(stripped)) {
        const hit = registry.itemAliases.get(stripped);
        if (hit && set.has(hit)) return hit;
      }
      if (enMap) {
        const hit = enMap.get(stripped.toLowerCase());
        if (hit && set.has(hit)) return hit;
      }
    }
    return null;
  }

  /**
   * 查询实体规范英文名（无则返回空字符串）。
   */
  function getEntityEnName(registry, kind, rawName) {
    if (!registry || !registry.enNames || !registry.enNames[kind]) return "";
    const canon = resolveEntity(registry, kind, rawName);
    if (!canon) return "";
    return registry.enNames[kind].get(canon) || "";
  }

  /**
   * 查询职业阶级（基础 / 初级 / 中级 / 上级 / 最上级 / 神将）；未知返回空字符串。
   */
  function getClassTier(registry, rawName) {
    if (!registry || !registry.classTiers) return "";
    const canon = resolveEntity(registry, "class", rawName);
    if (!canon) return "";
    return registry.classTiers.get(canon) || "";
  }

  /**
   * 将中文职业阶级映射为稳定 CSS 色标代号（base / basic / mid / adv / master / hero）。
   */
  function getClassTierCode(tier) {
    return CLASS_TIER_CODES[String(tier || "").trim()] || "";
  }

  /**
   * 格式化中英双语显示片段（中文主名 + 淡色英文副名）。
   */
  function formatBilingualHtml(registry, kind, rawName, opts) {
    const o = opts || {};
    const label = o.label != null ? String(o.label) : String(rawName ?? "").trim();
    if (o.bilingual === false) return U.esc(label);
    const en = o.enName != null ? String(o.enName).trim() : getEntityEnName(registry, kind, rawName);
    if (!en || label.toLowerCase().includes(en.toLowerCase())) return U.esc(label);
    const sep = o.breakLine ? "<br>" : " ";
    return `${U.esc(label)}${sep}<span class="ent-en">${U.esc(en)}</span>`;
  }

  /**
   * 渲染单个实体超链接；若实体不在图鉴索引中则退化为安全转义文本，绝不产生死链。
   * 引用的地方默认只显示中文以节省空间（英文名保留在悬浮 title / 技能悬浮卡片内）；
   * 图鉴主名与卡片标题可显式传入 opts.bilingual = true 展示中英双语；
   * 路线规划可传入 opts.tierBadge = true 为职业附加阶级色标（基础/初级/中级/上级等）。
   */
  function renderEntityLink(registry, kind, rawName, opts) {
    const o = opts || {};
    const raw = String(rawName ?? "").trim();
    const displayBase = o.label != null ? String(o.label) : raw;
    if (!raw) return U.esc(displayBase);

    const canon = resolveEntity(registry, kind, raw);
    if (!canon) return U.esc(displayBase);

    // 若未手动传入 label 且 raw 带有尾部括号附注（如「哥莱亚斯（满好感）」），把主体做成超链接、附注紧随其后
    let linkText = displayBase;
    let trailingNote = "";
    if (o.label == null) {
      const m = raw.match(/^(.*?)([（(][^）)]*[）)]\s*)$/);
      if (m && m[1].trim() && resolveEntity(registry, kind, m[1].trim()) === canon) {
        linkText = m[1].trim();
        trailingNote = m[2];
      }
    }

    const href = buildEntityHref(kind, canon);
    const clsTier = kind === "class" ? getClassTier(registry, canon) : "";
    const clsTierCode = clsTier ? getClassTierCode(clsTier) : "";
    const tierClasses = o.tierBadge && clsTierCode ? `cls-tier-badge cls-t-${clsTierCode}` : "";
    const cls = ["ent-link", `ent-${kind}`, tierClasses, o.className || ""].filter(Boolean).join(" ");
    const enName = getEntityEnName(registry, kind, canon);
    // 技能与角色链接均由全站自定义 Hover 卡片（#skillHoverCard / #charHoverCard）承接，默认不输出原生 title 以避免双 tooltip 互相遮挡
    const tierHint = clsTier ? `（${clsTier}）` : "";
    const defaultTitle = (kind === "skill" || kind === "char")
      ? ""
      : `查看${ENTITY_LABELS[kind] || "图鉴"}：${canon}${tierHint}${enName ? ` (${enName})` : ""}`;
    const title = o.title !== undefined ? o.title : defaultTitle;
    const titleAttr = title ? ` title="${U.esc(title)}"` : "";
    const tierAttr = clsTier ? ` data-cls-tier="${U.esc(clsTier)}"` : "";
    const inner = o.innerHtml != null
      ? o.innerHtml
      : formatBilingualHtml(registry, kind, canon, {
          label: linkText,
          enName,
          bilingual: o.bilingual === true,
          breakLine: o.breakLine,
        });
    const extra = o.extraAttrs ? " " + o.extraAttrs : "";
    return `<a href="${U.esc(href)}" class="${U.esc(cls)}" data-ent-kind="${U.esc(kind)}" data-ent-name="${U.esc(canon)}"${tierAttr}${titleAttr}${extra}>${inner}</a>${U.esc(trailingNote)}`;
  }

  /**
   * 将实体名称数组渲染为以 sep 连接的超链接串。
   */
  function linkifyList(registry, kind, items, sep = "、", optsFn) {
    return (items || [])
      .map((item, idx) => renderEntityLink(registry, kind, item, optsFn ? optsFn(item, idx) : undefined))
      .join(sep);
  }

  /**
   * 在结构化短句（如「轻步兵 / 士兵」「Lv20 弓箭手」）中将已收录职业名安全替换为超链接（最长优先匹配，其余文本原样转义）。
   */
  function linkifyClassText(registry, text, opts) {
    const s = String(text ?? "");
    if (!s || !registry || !registry.sortedClasses || !registry.sortedClasses.length) return U.esc(s);
    const escapedTokens = registry.sortedClasses.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const re = new RegExp(escapedTokens.join("|"), "g");
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out += U.esc(s.slice(last, m.index));
      const matched = m[0];
      out += renderEntityLink(registry, "class", matched, { ...(opts || {}), label: matched });
      last = m.index + matched.length;
    }
    if (last < s.length) out += U.esc(s.slice(last));
    return out;
  }

  return {
    ENTITY_VIEWS,
    ENTITY_LABELS,
    CLASS_ALIASES,
    CLASS_TIER_CODES,
    CHAR_ALIASES,
    parseRouteHash,
    buildEntityHref,
    buildEntityRegistry,
    resolveEntity,
    getEntityEnName,
    getClassTier,
    getClassTierCode,
    formatBilingualHtml,
    renderEntityLink,
    linkifyList,
    linkifyClassText,
  };
});
