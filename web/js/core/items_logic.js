/* 道具 / 材料采集与全道具百科 · 纯前端核心逻辑（零 DOM 依赖，完全可单元测试） */
(function (root, factory) {
  const utils = (typeof module === "object" && module.exports) ? require("./utils.js") : root.FE.utils;
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  const api = factory(utils, pl);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.itemsLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U, PL) {
  const matchQ = (hay, q) => {
    const s = String(q || "").trim();
    if (!s) return true;
    return PL ? PL.matchesQuery(hay, s) : String(hay || "").toLowerCase().includes(s.toLowerCase());
  };

  const CATALOG_GROUPS = [
    { key: "全部", label: "全部道具", cats: null },
    { key: "武器", label: "⚔ 武器", cats: ["剑", "枪", "斧", "弓", "手甲", "杖"] },
    { key: "装备与饰品", label: "🛡 盾与饰品", cats: ["盾", "戒指", "宝珠", "面具", "护符"] },
    { key: "食材", label: "🌿 食材与渔获", cats: ["食材", "食材·甜味", "食材·辣味", "食材·苦味", "食材·珍馐"] },
    { key: "素材与钥匙", label: "💎 素材与钥匙", cats: ["素材", "钥匙"] },
    { key: "消耗品与箱", label: "🧪 消耗品与箱", cats: ["消耗品", "箱", "道具"] },
    { key: "档案与书证", label: "📜 档案与指南书", cats: ["档案", "指南书", "考试票证"] },
    { key: "礼物", label: "🎁 礼物", cats: ["礼物"] },
  ];

  const HERO_FILTERS = [
    { key: "全部", label: "全部路线" },
    { key: "全部主角", label: "✓ 全部主角可换" },
    { key: "迪托利希", label: "迪托利希" },
    { key: "凯伊", label: "凯伊" },
    { key: "赛奥朵拉", label: "赛奥朵拉" },
    { key: "蕾达", label: "蕾达" },
    { key: "仅限定", label: "⚠ 仅看主角限定" },
  ];

  function matchesCategory(itemCat, selectedCat) {
    if (!selectedCat || selectedCat === "全部") return true;
    if (itemCat === selectedCat) return true;
    if (selectedCat === "食材" && String(itemCat || "").startsWith("食材")) return true;
    if (selectedCat === "教本" && (itemCat === "指南书" || itemCat === "教本")) return true;
    if (selectedCat === "手形" && (itemCat === "考试票证" || itemCat === "手形")) return true;
    if (selectedCat === "道具" && (itemCat === "戒指" || itemCat === "宝珠" || itemCat === "面具" || itemCat === "护符" || itemCat === "消耗品" || itemCat === "道具")) {
      return true;
    }
    return false;
  }

  function matchesHeroFilter(entry, heroFilter) {
    const hf = heroFilter || "全部";
    if (hf === "全部") return true;
    const isAll = entry.allHeroes !== false;
    if (hf === "全部主角") return isAll;
    if (hf === "仅限定") return !isAll;
    // 特定主角：第3部全开或 heroes 列表包含该主角
    if (Array.isArray(entry.heroes) && entry.heroes.length) {
      return entry.heroes.includes(hf);
    }
    if (isAll) return true;
    return String(entry.heroBadge || "").includes(hf) || (hf === "迪托利希" && String(entry.heroBadge || "").includes("迪")) || (hf === "赛奥朵拉" && String(entry.heroBadge || "").includes("赛")) || (hf === "蕾达" && String(entry.heroBadge || "").includes("蕾"));
  }

  function stripDot(s) {
    return String(s || "").trim().replace(/[·・‧\s]/g, "").toLowerCase();
  }

  /**
   * 按道具 ID、规范名、别名或忽略中点名称在全道具百科中查找单条道具记录。
   */
  function findItemInCatalog(catalog, target) {
    const list = Array.isArray(catalog) ? catalog : [];
    const raw = String(target || "").trim();
    if (!raw || !list.length) return null;

    for (const it of list) {
      if (it.id === raw || it.name === raw) return it;
    }
    const low = raw.toLowerCase();
    for (const it of list) {
      if (it.en && it.en.toLowerCase() === low) return it;
      if (Array.isArray(it.aliases) && it.aliases.some(a => a === raw || a.toLowerCase() === low)) return it;
    }
    const norm = stripDot(raw);
    for (const it of list) {
      if (stripDot(it.name) === norm) return it;
      if (Array.isArray(it.aliases) && it.aliases.some(a => stripDot(a) === norm)) return it;
    }
    return null;
  }

  /**
   * 筛选全 527 件道具百科（支持分组、细分类、用途筛选与汉语拼音全拼/首字母搜索）。
   */
  function filterItemsCatalog(catalog, opts) {
    const list = Array.isArray(catalog) ? catalog : [];
    const o = opts || {};
    const groupKey = o.group || "全部";
    const category = o.category || "全部";
    const onlyUse = o.onlyUse || "all"; // all | barter | quest | rebuild | obtainBarter
    const q = String(o.query || "").trim();

    const grpDef = CATALOG_GROUPS.find(g => g.key === groupKey);
    const allowedCats = grpDef && grpDef.cats ? grpDef.cats : null;

    return list.filter(it => {
      if (allowedCats && !allowedCats.includes(it.cat)) return false;
      if (category !== "全部" && !matchesCategory(it.cat, category)) return false;
      if (onlyUse === "barter" && !(it.useBarterCnt > 0)) return false;
      if (onlyUse === "quest" && !(it.useQuestCnt > 0)) return false;
      if (onlyUse === "rebuild" && !(it.useRebuildCnt > 0)) return false;
      if (onlyUse === "obtainBarter" && !((it.obtain && it.obtain.barter && it.obtain.barter.length > 0))) return false;
      if (!q) return true;

      const barterTargets = ((it.uses && it.uses.barterFor) || []).map(x => `${x.targetName} ${x.placeCn} ${x.chapter} ${x.heroBadge}`).join(" ");
      const barterObtain = ((it.obtain && it.obtain.barter) || []).map(x => `${x.placeCn} ${x.cost} ${x.chapter} ${x.heroBadge}`).join(" ");
      const questUses = ((it.uses && it.uses.quests) || []).map(x => `${x.title} ${x.char || ""} ${x.detail || ""}`).join(" ");
      const hay = [
        it.id,
        it.name,
        ...(it.aliases || []),
        it.en || "",
        it.cat || "",
        it.text || "",
        it.weaponTier || "",
        it.weaponReason || "",
        barterTargets,
        barterObtain,
        questUses,
      ].join(" ");
      return matchQ(hay, q);
    });
  }

  function filterTowns(towns, category, query, weaponTier) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const wt = weaponTier && weaponTier !== "全部" ? weaponTier : "";
    const out = [];
    let totalItems = 0;
    for (const t of towns || []) {
      const townHit = q && matchQ(`${t.cn || ""} ${t.en || ""}`, q);
      const items = (t.items || []).filter(it =>
        (cat === "全部" || matchesCategory(it.cat, cat)) &&
        (!wt || it.weaponTier === wt) &&
        (!q || townHit || matchQ(`${it.cn || ""} ${it.en || ""} ${it.note || ""} ${it.weaponTier || ""} ${it.weaponReason || ""}`, q))
      );
      if (!items.length) continue;
      totalItems += items.length;
      out.push({ ...t, items });
    }
    return { towns: out, townCount: out.length, itemCount: totalItems };
  }

  function filterBarter(barter, category, query, weaponTier, heroFilter) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const wt = weaponTier && weaponTier !== "全部" ? weaponTier : "";
    return (barter || []).filter(x =>
      (cat === "全部" || matchesCategory(x.type, cat)) &&
      (!wt || x.weaponTier === wt) &&
      matchesHeroFilter(x, heroFilter) &&
      (!q || matchQ(
        `${x.cn || ""} ${x.en || ""} ${x.cost || ""} ${x.note || ""} ${x.location || ""} ${x.placeCn || ""} ${x.chapter || ""} ${x.heroBadge || ""} ${x.crossVal || ""} ${x.weaponTier || ""} ${x.weaponReason || ""}`,
        q
      ))
    );
  }

  function filterMaterials(materials, category, query, weaponTier, heroFilter) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const wt = weaponTier && weaponTier !== "全部" ? weaponTier : "";
    const out = [];
    for (const m of materials || []) {
      const matHit = q && matchQ(m.material || "", q);
      const usedIn = (m.usedIn || []).filter(u =>
        (cat === "全部" || matchesCategory(u.type, cat)) &&
        (!wt || u.weaponTier === wt) &&
        matchesHeroFilter(u, heroFilter) &&
        (!q || matHit || matchQ(
          `${u.cn || ""} ${u.en || ""} ${u.note || ""} ${u.location || ""} ${u.placeCn || ""} ${u.chapter || ""} ${u.heroBadge || ""} ${u.weaponTier || ""}`,
          q
        ))
      );
      if (!usedIn.length) continue;
      out.push({ ...m, usedIn });
    }
    return out;
  }

  function filterWeaponTiers(weapons, category, query, weaponTier) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const wt = weaponTier && weaponTier !== "全部" ? weaponTier : "";
    return (weapons || []).filter(w =>
      (cat === "全部" || w.type === cat) &&
      (!wt || w.tier === wt) &&
      (!q || matchQ(
        `${w.name || ""} ${w.en || ""} ${w.repoName || ""} ${w.type || ""} ${w.effect || ""} ${w.reason || ""} ${w.description || ""} ${(w.shopPlaces || []).join(" ")}`,
        q
      ))
    );
  }

  function highlightMatch(text, query) {
    if (PL && PL.highlightMatch) return PL.highlightMatch(text, query);
    const safe = U.esc(text);
    const q = String(query || "").trim();
    if (!q) return safe;
    const eq = U.esc(q);
    const idx = safe.toLowerCase().indexOf(eq.toLowerCase());
    if (idx < 0) return safe;
    return safe.slice(0, idx) + "<mark>" + safe.slice(idx, idx + eq.length) + "</mark>" + safe.slice(idx + eq.length);
  }

  return {
    CATALOG_GROUPS,
    HERO_FILTERS,
    matchesCategory,
    matchesHeroFilter,
    findItemInCatalog,
    filterItemsCatalog,
    filterTowns,
    filterBarter,
    filterMaterials,
    filterWeaponTiers,
    highlightMatch,
  };
});
