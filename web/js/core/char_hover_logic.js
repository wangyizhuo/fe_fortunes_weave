/* 全站角色悬浮图鉴卡片（#charHoverCard）与多源 Tier List 纯核心逻辑（零 DOM 依赖，Node.js 可直接单元测试） */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FE = root.FE || {};
    root.FE.charHoverLogic = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  "use strict";

  const REDDIT_TIER_ORDER = ["S+", "S", "A+", "A", "B+", "B", "C+", "C", "D", "F"];

  const REDDIT_TIER_CLASS = {
    "S+": "rd-sp",
    "S": "rd-s",
    "A+": "rd-ap",
    "A": "rd-a",
    "B+": "rd-bp",
    "B": "rd-b",
    "C+": "rd-cp",
    "C": "rd-c",
    "D": "rd-d",
    "F": "rd-f",
  };

  const GROWTH_COLS = [
    ["hp", "HP"],
    ["str", "力"],
    ["mag", "魔"],
    ["spd", "速"],
    ["dex", "技"],
    ["def", "防"],
    ["res", "魔防"],
    ["lck", "幸"],
    ["cha", "魅"],
  ];

  const ROUTE_SHORT = [
    ["凯伊", "凯"],
    ["迪托利希", "迪"],
    ["赛奥朵拉", "赛"],
    ["蕾达", "蕾"],
  ];

  function redditTierClass(tier) {
    const t = String(tier || "").trim().toUpperCase();
    return REDDIT_TIER_CLASS[t] || "rd-none";
  }

  function formatRedditTierLabel(tier, rank, opts) {
    const o = opts || {};
    const t = String(tier || "").trim();
    if (!t) return o.showUnranked ? "Reddit 未上榜" : "";
    const rk = (rank != null && Number.isFinite(Number(rank))) ? ` #${Number(rank)}` : "";
    const prefix = o.prefix === false ? "" : "Reddit ";
    return `${prefix}${t}${rk}`;
  }

  function priorityToneClass(prio) {
    if (prio === "P0") return "r1";
    if (prio === "P1") return "r2";
    if (prio === "P2") return "r3";
    return "r4";
  }

  /**
   * 跨数据源（skills.characters + route.chars + 实体注册表）解析单个角色记录。
   * 支持全名、英文名、常见简称（如「迪」「艾丝」「诺克」）、带括号附注与 URL 编码串。
   */
  function resolveCharEntry(rawName, skillsChars, routeChars, registry, linksLogic) {
    let raw = String(rawName || "").trim();
    if (!raw) return { charObj: null, routeObj: null, canonName: "" };
    if (raw.includes("%")) {
      try { raw = decodeURIComponent(raw); } catch (_) {}
    }
    raw = raw.replace(/^★\s*/, "").trim();
    const sList = Array.isArray(skillsChars) ? skillsChars : [];
    const rList = Array.isArray(routeChars) ? routeChars : [];

    let canon = "";
    if (registry && linksLogic && typeof linksLogic.resolveEntity === "function") {
      canon = linksLogic.resolveEntity(registry, "char", raw) || "";
    }
    if (!canon) {
      const stripped = raw.replace(/[（(][^）)]*[）)]\s*$/, "").trim();
      const lower = stripped.toLowerCase();
      const hit = sList.find(c => c && (
        c.name === stripped ||
        String(c.enName || "").toLowerCase() === lower ||
        String(c.enName || "").toLowerCase().split(/\s+/)[0] === lower
      )) || rList.find(c => c && (
        c.name === stripped ||
        String(c.enName || "").toLowerCase() === lower
      ));
      canon = hit ? hit.name : stripped;
    }

    const charObj = sList.find(c => c && c.name === canon) || sList.find(c => c && c.name === raw) || null;
    const routeObj = rList.find(c => c && c.name === canon) || rList.find(c => c && c.name === raw) || null;
    return { charObj, routeObj, canonName: (charObj && charObj.name) || (routeObj && routeObj.name) || canon };
  }

  /**
   * 为全局角色 Hovercard（#charHoverCard）构建规范化数据模型（纯函数，零 DOM）。
   * 覆盖：角色名称/中英双语、迪线 P 级、综合/憨色/Reddit 多源 Tier List、独有特技（个人特技）、
   * 个人成长率亮点、四线招募概况、综合评价与 Reddit 对比简评。
   */
  function buildCharHoverModel(charObj, opts) {
    const o = opts || {};
    const routeChar = o.routeChar || null;
    const skillsList = Array.isArray(o.skillsList) ? o.skillsList : [];
    const base = charObj || routeChar;
    if (!base || !base.name) return null;

    const name = String(base.name);
    const enName = String((charObj && charObj.enName) || (routeChar && routeChar.enName) || "");
    const role = String((charObj && charObj.role) || (routeChar && routeChar.role) || "");
    const faction = String((charObj && charObj.faction) || "");
    const startClass = String((charObj && charObj.startClass) || "");

    const strengthTier = String((charObj && charObj.strengthTier) || (routeChar && routeChar.strengthTier) || "");
    const pserTier = String((charObj && charObj.pserTier) || (routeChar && routeChar.pserTier) || "");
    const redditTier = String((charObj && charObj.redditTier) || (routeChar && routeChar.redditTier) || "");
    const rawRank = (charObj && charObj.redditRank != null) ? charObj.redditRank : (routeChar ? routeChar.redditRank : null);
    const redditRank = rawRank != null && Number.isFinite(Number(rawRank)) ? Number(rawRank) : null;
    const redditNote = String((charObj && charObj.redditNote) || (routeChar && routeChar.redditNote) || "");

    const dietrichPriority = (charObj && charObj.dietrichPriority) || (routeChar && routeChar.tier) || "";
    const defaultPriority = String((charObj && charObj.defaultPriority) || (routeChar && routeChar.defaultPriority) || "");
    const priority = dietrichPriority || defaultPriority || "";
    const priorityLabel = dietrichPriority ? `迪线 ${dietrichPriority}` : (defaultPriority ? `基准 ${defaultPriority}` : "");
    const priorityTone = priority ? priorityToneClass(priority) : "r4";
    const priorityNote = String((charObj && charObj.priorityNote) || (routeChar && routeChar.priorityNote) || "");

    // 多源 Tier List 列表（综合评级 + 憨色 Pser + Reddit Tier List）
    const tierLists = [];
    if (strengthTier) {
      tierLists.push({
        source: "comprehensive",
        label: "综合",
        value: strengthTier,
        cls: `ctier ctier-${strengthTier}`,
        text: `综合 ${strengthTier}`,
      });
    }
    if (pserTier) {
      tierLists.push({
        source: "pser",
        label: "憨色",
        value: pserTier,
        cls: "cat-pill chh-pser-pill",
        text: `憨色 ${pserTier}`,
      });
    }
    tierLists.push({
      source: "reddit",
      label: "Reddit",
      value: redditTier,
      rank: redditRank,
      cls: `rd-pill ${redditTierClass(redditTier)}`,
      text: redditTier ? formatRedditTierLabel(redditTier, redditRank) : "Reddit 未上榜",
    });

    // 独有特技（个人特技 + 技能图鉴评级/英文补全）
    let personalSkill = null;
    const rawPs = charObj && charObj.personalSkill;
    if (rawPs && rawPs.name) {
      const skRef = skillsList.find(s => s && s.name === rawPs.name) || null;
      personalSkill = {
        name: String(rawPs.name),
        enName: String((skRef && skRef.enName) || rawPs.enName || ""),
        text: String(rawPs.text || (skRef && skRef.effect) || ""),
        rating: String((skRef && skRef.rating) || ""),
      };
    }

    // 个人成长率摘要（高亮 >=45% 优势维）
    const gObj = (charObj && charObj.growth && typeof charObj.growth === "object") ? charObj.growth : null;
    let growth = null;
    if (gObj) {
      const stats = GROWTH_COLS.map(([k, label]) => {
        const val = Number(gObj[k] || 0);
        return { key: k, label, val, isHigh: val >= 45 };
      });
      const total = Number(charObj.growthTotal || stats.reduce((a, b) => a + b.val, 0));
      growth = { total, stats };
    }

    // 四线招募概况
    const rr = (charObj && charObj.recruitRoutes && typeof charObj.recruitRoutes === "object") ? charObj.recruitRoutes : null;
    const recruitChips = rr
      ? ROUTE_SHORT.map(([full, short]) => {
          const info = rr[full];
          const ok = Boolean(info && info.recruitable);
          return {
            route: full,
            short,
            ok,
            isAuto: Boolean(info && info.isAuto),
            status: String((info && info.status) || (ok ? "可招" : "不可")),
          };
        })
      : [];

    const recruited = Boolean(charObj && charObj.recruited);
    const dietrichRoute = Boolean(charObj && charObj.dietrichRoute);
    const liveLv = routeChar && routeChar.level != null ? Number(routeChar.level) : null;
    const liveClass = routeChar && routeChar.curClass ? String(routeChar.curClass) : "";
    const statusText = liveLv != null
      ? `迪线已招 Lv${liveLv}${liveClass ? " " + liveClass : ""}`
      : (recruited ? "迪线已招" : (dietrichRoute ? "迪线可招" : "他线角色"));

    const summary = String((charObj && charObj.tierSummary) || (routeChar && routeChar.tierSummary) || "");
    const detailHref = `#chars/${encodeURIComponent(name)}`;

    return {
      name,
      enName,
      role,
      faction,
      startClass,
      priority,
      dietrichPriority: String(dietrichPriority || ""),
      defaultPriority,
      priorityLabel,
      priorityTone,
      priorityNote,
      strengthTier,
      pserTier,
      redditTier,
      redditRank,
      redditNote,
      tierLists,
      personalSkill,
      growth,
      recruitChips,
      recruited,
      dietrichRoute,
      liveLv,
      liveClass,
      statusText,
      summary,
      detailHref,
      hasFullCodex: Boolean(charObj),
    };
  }

  return {
    REDDIT_TIER_ORDER,
    REDDIT_TIER_CLASS,
    redditTierClass,
    formatRedditTierLabel,
    priorityToneClass,
    resolveCharEntry,
    buildCharHoverModel,
  };
});
