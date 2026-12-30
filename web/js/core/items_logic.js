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

  const WEAPON_TYPES = ["全部", "剑", "枪", "斧", "弓", "手甲", "杖"];

  const BARTER_GROUPS = [
    { key: "全部", label: "全部类型", cats: null },
    { key: "武器", label: "⚔ 武器", cats: ["剑", "枪", "斧", "弓", "手甲", "杖"] },
    { key: "装备与饰品", label: "🛡 盾与饰品", cats: ["盾", "戒指", "宝珠", "面具", "护符"] },
    { key: "档案与箱", label: "📜 档案与箱", cats: ["档案", "箱"] },
    { key: "消耗品", label: "🧪 消耗品", cats: ["消耗品", "道具"] },
    { key: "食材与素材", label: "🌿 食材与素材", cats: ["食材", "食材·甜味", "食材·辣味", "食材·苦味", "食材·珍馐", "素材"] },
  ];

  const SHOP_CATEGORIES = ["全部", "剑", "枪", "斧", "弓", "手甲", "盾", "教本", "手形", "箱", "道具"];

  const HERO_FILTERS = [
    { key: "全部", label: "全部路线" },
    { key: "全部主角", label: "✓ 全部主角可换" },
    { key: "迪托利希", label: "迪托利希" },
    { key: "凯伊", label: "凯伊" },
    { key: "赛奥朵拉", label: "赛奥朵拉" },
    { key: "蕾达", label: "蕾达" },
    { key: "仅限定", label: "⚠ 仅看主角限定" },
  ];

  const WEAPON_EFF_TYPES = [
    { key: "cavalry", label: "骑兵", desc: "枪系全员、斩马刀、长柄斧、屠马弓（有效×2）与骑士杀手（特效×3）" },
    { key: "armored", label: "重装", desc: "伏力萨、巨剑、斧枪、长戟（有效×2）与战锤、柯雷尔的大锤（特效×3）" },
    { key: "flying", label: "飞行", desc: "弓系全员（特效×3）" },
    { key: "beast", label: "兽", desc: "猎兽弓（有效×2）" },
    { key: "noboon", label: "破冥府", desc: "净化剑（使敌方「冥府加护」无效）" },
  ];

  function toggleEffFilter(currentList, targetKey) {
    const key = String(targetKey || "").trim();
    const list = Array.isArray(currentList) ? currentList.filter(Boolean) : [];
    if (!key) return [...list];
    if (list.includes(key)) return list.filter(x => x !== key);
    return [...list, key];
  }

  /**
   * 判定单件道具/武器是否命中当前勾选的兵种额外伤害筛选条件。
   * - 多选兵种为 OR 关系（勾选「骑兵」+「重装」显示对骑兵或重装有效的武器）；
   * - 勾选 onlySuperEff（仅看特效 ×3）与已选兵种取 AND（命中兵种中至少一项为 tier==="effplus"）。
   */
  function matchesWeaponEffectiveness(entry, effFilters, onlySuperEff) {
    const selected = Array.isArray(effFilters) ? effFilters.filter(Boolean) : [];
    const superOnly = Boolean(onlySuperEff);
    if (!selected.length && !superOnly) return true;
    const effs = Array.isArray(entry && entry.effectiveness) ? entry.effectiveness : [];
    if (!effs.length) return false;
    if (selected.length) {
      const hits = effs.filter(e => e && selected.includes(e.target));
      if (!hits.length) return false;
      return superOnly ? hits.some(e => e.tier === "effplus") : true;
    }
    return effs.some(e => e && e.tier === "effplus");
  }

  function effHaystack(entry) {
    const effs = Array.isArray(entry && entry.effectiveness) ? entry.effectiveness : [];
    return [
      ...effs.map(e => `${e.short || ""} ${e.label || ""}`),
      (entry && entry.forgeEff) || "",
      (entry && entry.artEff) || "",
    ].filter(Boolean).join(" ");
  }

  /**
   * 合并 items.json 自带的 placeMeta 与已加载的 explore.json，构造零等待地点注册表，
   * 让道具页即使在 explore.json 尚未懒加载时也能立即渲染全部 326 处地点的缩略图悬浮卡与双链。
   */
  function buildItemsPlaceRegistry(itemsData, exploreData, placeLinksLogic) {
    if (!placeLinksLogic || typeof placeLinksLogic.buildPlaceRegistry !== "function") return null;
    const mergedByName = new Map();
    const pm = (itemsData && itemsData.placeMeta) || {};
    for (const [keyName, raw] of Object.entries(pm)) {
      if (!raw || !Number.isFinite(Number(raw.x)) || !Number.isFinite(Number(raw.y))) continue;
      const canonName = String(raw.name || keyName).trim();
      if (canonName && !mergedByName.has(canonName)) {
        mergedByName.set(canonName, { ...raw, name: canonName });
      }
      if (keyName && keyName !== canonName && !mergedByName.has(keyName)) {
        mergedByName.set(keyName, { ...raw, name: keyName });
      }
    }
    const exp = exploreData || {};
    for (const ep of exp.placeIndex || []) {
      if (!ep || !ep.name) continue;
      const prev = mergedByName.get(ep.name);
      mergedByName.set(ep.name, prev ? { ...prev, ...ep, feMapUrl: ep.feMapUrl || prev.feMapUrl } : ep);
    }
    return placeLinksLogic.buildPlaceRegistry(
      {
        ...exp,
        mapImage: exp.mapImage || "./assets/world_map.jpg",
        mapWidth: exp.mapWidth || 3328,
        mapHeight: exp.mapHeight || 2560,
        placeIndex: Array.from(mergedByName.values()),
      },
      exp.defaultRoute || "dietrich"
    );
  }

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

  function matchesBarterGroup(itemCat, groupKey) {
    if (!groupKey || groupKey === "全部") return true;
    const grp = BARTER_GROUPS.find(g => g.key === groupKey);
    if (!grp || !grp.cats) return matchesCategory(itemCat, groupKey);
    return grp.cats.includes(itemCat);
  }

  function matchesPartFilter(entry, partFilter) {
    const pf = partFilter || "全部";
    if (pf === "全部") return true;
    const p = String((entry && entry.part) || "");
    const ch = String((entry && entry.chapter) || "");
    if (pf === "第1部") return p.includes("第1部") || ch.includes("第1部");
    if (pf === "第3部") return p === "第3部" || ch.startsWith("第3部");
    return true;
  }

  function matchesHeroFilter(entry, heroFilter) {
    const hf = heroFilter || "全部";
    if (hf === "全部") return true;
    const isAll = entry.allHeroes !== false;
    if (hf === "全部主角") return isAll;
    if (hf === "仅限定") return !isAll;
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
   * 筛选全 527 件道具百科（支持大类分组、大类内细分小类、用途筛选、武器兵种特攻与汉语拼音全拼/首字母搜索）。
   */
  function filterItemsCatalog(catalog, opts) {
    const list = Array.isArray(catalog) ? catalog : [];
    const o = opts || {};
    const groupKey = o.group || "全部";
    const subCat = o.subCat || "全部";
    const category = o.category || "全部";
    const onlyUse = o.onlyUse || "all"; // all | barter | quest | rebuild | obtainBarter
    const effFilters = Array.isArray(o.effFilters) ? o.effFilters : [];
    const onlySuperEff = Boolean(o.onlySuperEff);
    const q = String(o.query || "").trim();

    const grpDef = CATALOG_GROUPS.find(g => g.key === groupKey);
    const allowedCats = grpDef && grpDef.cats ? grpDef.cats : null;

    return list.filter(it => {
      if (allowedCats && !allowedCats.includes(it.cat)) return false;
      if (subCat !== "全部" && it.cat !== subCat) return false;
      if (category !== "全部" && !matchesCategory(it.cat, category)) return false;
      if (onlyUse === "barter" && !(it.useBarterCnt > 0)) return false;
      if (onlyUse === "quest" && !(it.useQuestCnt > 0)) return false;
      if (onlyUse === "rebuild" && !(it.useRebuildCnt > 0)) return false;
      if (onlyUse === "obtainBarter" && !((it.obtain && it.obtain.barter && it.obtain.barter.length > 0))) return false;
      if (!matchesWeaponEffectiveness(it, effFilters, onlySuperEff)) return false;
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
        effHaystack(it),
        barterTargets,
        barterObtain,
        questUses,
      ].join(" ");
      return matchQ(hay, q);
    });
  }

  function matchesWeaponTier(tierVal, wtFilter) {
    const wt = wtFilter && wtFilter !== "全部" ? wtFilter : "";
    if (!wt) return true;
    const t = String(tierVal || "").trim();
    if (wt === "已评级") return Boolean(t);
    if (wt === "未评级") return !t;
    return t === wt;
  }

  function filterTowns(towns, category, query, weaponTier, effFilters, onlySuperEff) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const out = [];
    let totalItems = 0;
    for (const t of towns || []) {
      const townHit = q && matchQ(`${t.cn || ""} ${t.placeCn || ""} ${t.en || ""}`, q);
      const items = (t.items || []).filter(it =>
        (cat === "全部" || matchesCategory(it.cat, cat)) &&
        matchesWeaponTier(it.weaponTier, weaponTier) &&
        matchesWeaponEffectiveness(it, effFilters, onlySuperEff) &&
        (!q || townHit || matchQ(`${it.cn || ""} ${it.en || ""} ${it.chapter || ""} ${it.note || ""} ${it.weaponTier || ""} ${it.weaponReason || ""} ${effHaystack(it)}`, q))
      );
      if (!items.length) continue;
      totalItems += items.length;
      out.push({ ...t, items });
    }
    return { towns: out, townCount: out.length, itemCount: totalItems };
  }

  function filterBarter(barter, category, query, weaponTier, heroFilter, effFilters, onlySuperEff, extraOpts) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const ex = extraOpts || {};
    const groupKey = ex.group || "全部";
    const partFilter = ex.part || "全部";
    const hideDone = Boolean(ex.hideDone);
    return (barter || []).filter(x =>
      (cat === "全部" || matchesCategory(x.type, cat)) &&
      matchesBarterGroup(x.type, groupKey) &&
      matchesPartFilter(x, partFilter) &&
      (!hideDone || !x.done) &&
      matchesWeaponTier(x.weaponTier, weaponTier) &&
      matchesHeroFilter(x, heroFilter) &&
      matchesWeaponEffectiveness(x, effFilters, onlySuperEff) &&
      (!q || matchQ(
        `${x.cn || ""} ${x.en || ""} ${x.cost || ""} ${x.note || ""} ${x.location || ""} ${x.placeCn || ""} ${x.chapter || ""} ${x.heroBadge || ""} ${x.crossVal || ""} ${x.weaponTier || ""} ${x.weaponReason || ""} ${effHaystack(x)}`,
        q
      ))
    );
  }

  function filterTavernDrinks(drinks, query) {
    const q = String(query || "").trim();
    if (!q) return Array.isArray(drinks) ? [...drinks] : [];
    return (drinks || []).filter(td =>
      matchQ(`${td.cn || ""} ${td.en || ""} ${td.cost || ""} ${td.chapter || ""} ${td.placeCn || ""}`, q)
    );
  }

  function filterMaterials(materials, category, query, weaponTier, heroFilter, effFilters, onlySuperEff, extraOpts) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    const ex = extraOpts || {};
    const groupKey = ex.group || "全部";
    const hideDone = Boolean(ex.hideDone);
    const out = [];
    for (const m of materials || []) {
      const matHit = q && matchQ(m.material || "", q);
      const usedIn = (m.usedIn || []).filter(u =>
        (cat === "全部" || matchesCategory(u.type, cat)) &&
        matchesBarterGroup(u.type, groupKey) &&
        (!hideDone || !u.done) &&
        matchesWeaponTier(u.weaponTier, weaponTier) &&
        matchesHeroFilter(u, heroFilter) &&
        matchesWeaponEffectiveness(u, effFilters, onlySuperEff) &&
        (!q || matHit || matchQ(
          `${u.cn || ""} ${u.en || ""} ${u.note || ""} ${u.location || ""} ${u.placeCn || ""} ${u.chapter || ""} ${u.heroBadge || ""} ${u.weaponTier || ""} ${effHaystack(u)}`,
          q
        ))
      );
      if (!usedIn.length) continue;
      out.push({ ...m, usedIn });
    }
    return out;
  }

  function filterWeaponTiers(weapons, category, query, weaponTier, effFilters, onlySuperEff) {
    const q = String(query || "").trim();
    const cat = category || "全部";
    return (weapons || []).filter(w =>
      (cat === "全部" || w.type === cat) &&
      matchesWeaponTier(w.tier, weaponTier) &&
      matchesWeaponEffectiveness(w, effFilters, onlySuperEff) &&
      (!q || matchQ(
        `${w.name || ""} ${w.altName || ""} ${w.en || ""} ${w.repoName || ""} ${w.type || ""} ${w.effect || ""} ${w.reason || ""} ${w.description || ""} ${effHaystack(w)} ${(w.shopPlaces || []).join(" ")}`,
        q
      ))
    );
  }

  const WEAPON_TIER_ORDER = { SS: 0, S: 1, A: 2, B: 3 };

  /**
   * 合并全量武器（itemsCatalog kind==="weapon" 共 106 件）与最强武器评级榜（weaponTiers 38 件）为单一权威武器总表：
   * - 已评级武器保留 SS/S/A/B 评级、强化数值与评级理由；
   * - 未入选评级榜的武器标记 tier:""（界面展示「未评级」），同时保留基础数值、兵种特效图标与全渠道获取地点/章节；
   * - 排序规则：SS → S → A → B（保留原榜序）→ 未评级（兵种特效×3 优先、再有效×2、再按图鉴原序）。
   */
  function buildUnifiedWeapons(itemsCatalog, weaponTiers) {
    const catalog = Array.isArray(itemsCatalog) ? itemsCatalog : [];
    const wtList = (weaponTiers && Array.isArray(weaponTiers.weapons)) ? weaponTiers.weapons : [];

    const wtById = new Map();
    const wtByName = new Map();
    wtList.forEach((w, idx) => {
      const wrapped = { ...w, _wtIdx: idx };
      if (w.itemId) wtById.set(w.itemId, wrapped);
      for (const k of [w.repoName, w.name]) {
        if (k && !wtByName.has(k)) wtByName.set(k, wrapped);
      }
    });

    const buildObtainPlaces = (it, wt) => {
      const places = [];
      const seen = new Set();
      const pushPlace = (place, label, chapter, kind) => {
        const p = String(place || "").trim();
        if (!p) return;
        const key = `${p}|${kind || ""}`;
        if (seen.has(key)) return;
        seen.add(key);
        places.push({ place: p, label: label || p, chapter: chapter || "", kind: kind || "" });
      };
      const obt = (it && it.obtain) || {};
      for (const b of obt.barter || []) {
        pushPlace(b.placeCn, `${b.placeCn}商会以物易物`, b.chapter, "barter");
      }
      for (const sh of obt.shops || []) {
        const lbl = sh.price ? `${sh.place}（${sh.price}）` : sh.place;
        pushPlace(sh.place, lbl, sh.chapter, sh.kind || "shop");
      }
      for (const dg of obt.dungeons || []) {
        const suffix = dg.note ? `(${dg.note})` : "";
        pushPlace(dg.place, `${dg.place}宝箱${suffix}`, dg.chapter, `dungeon-${dg.part || 1}`);
      }
      if (!places.length && wt && Array.isArray(wt.shopPlaceLinks)) {
        for (const po of wt.shopPlaceLinks) {
          pushPlace(po.place, po.label, po.chapter, "shop");
        }
      }
      return places;
    };

    const matchedWtIdx = new Set();
    const rows = [];

    catalog.forEach((it, catIdx) => {
      if (!it || it.kind !== "weapon") return;
      let wt = wtById.get(it.id) || wtByName.get(it.name) || null;
      if (!wt && Array.isArray(it.aliases)) {
        for (const al of it.aliases) {
          if (wtByName.has(al)) {
            wt = wtByName.get(al);
            break;
          }
        }
      }
      if (wt) matchedWtIdx.add(wt._wtIdx);
      const st = it.stats || {};
      const obt = it.obtain || {};
      const effList = (Array.isArray(it.effectiveness) && it.effectiveness.length)
        ? it.effectiveness
        : ((wt && Array.isArray(wt.effectiveness)) ? wt.effectiveness : []);
      const obtainPlaces = buildObtainPlaces(it, wt);
      const obtainQuests = (obt.quests || []).map(q => ({ title: q.title, chapter: q.chapter || "" }));
      const tier = (wt && wt.tier) || it.weaponTier || "";

      rows.push({
        id: it.id,
        itemId: it.id,
        name: it.name,
        altName: (wt && wt.name && wt.name !== it.name) ? wt.name : "",
        repoName: (wt && wt.repoName) || it.name,
        aliases: it.aliases || [],
        en: it.en || (wt && wt.en) || "",
        type: it.cat || (wt && wt.type) || "武器",
        tier,
        rated: Boolean(tier),
        rank: (wt && wt.rank) || st.rank || "",
        forge: (wt && wt.forge) || (it.forge && it.forge.maxLv ? `可锻+${it.forge.maxLv}` : ""),
        isForgedStats: Boolean(wt && wt.might != null),
        might: (wt && wt.might != null) ? wt.might : (st.might != null ? st.might : null),
        hit: (wt && wt.hit != null) ? wt.hit : (st.hit != null ? st.hit : null),
        crit: (wt && wt.crit != null) ? wt.crit : (st.crit != null ? st.crit : null),
        avoid: (wt && wt.avoid != null) ? wt.avoid : (st.avo != null ? st.avo : null),
        range: (wt && wt.range) || st.range || "",
        weight: (wt && wt.weight != null) ? wt.weight : (st.weight != null ? st.weight : null),
        durability: (wt && wt.durability != null) ? wt.durability : (st.dur != null ? st.dur : null),
        effect: (wt && wt.effect) || it.text || (wt && wt.description) || "",
        description: (wt && wt.description) || it.text || "",
        reason: (wt && wt.reason) || it.weaponReason || "",
        effectiveness: effList,
        forgeEff: it.forgeEff || "",
        artEff: it.artEff || "",
        obtainPlaces,
        obtainQuests,
        obtainOther: (obt.other || []).slice(0, 2),
        shopPlaces: obtainPlaces.map(p => p.label),
        _wtIdx: wt ? wt._wtIdx : 9999,
        _catIdx: catIdx,
      });
    });

    // 兜底：若 weaponTiers 中存在尚未关联 catalog 的独立条目，仍安全并入
    wtList.forEach((w, idx) => {
      if (matchedWtIdx.has(idx)) return;
      rows.push({
        id: w.itemId || w.name,
        itemId: w.itemId || "",
        name: w.name,
        altName: "",
        repoName: w.repoName || w.name,
        aliases: [],
        en: w.en || "",
        type: w.type || "武器",
        tier: w.tier || "",
        rated: Boolean(w.tier),
        rank: w.rank || "",
        forge: w.forge || "",
        isForgedStats: w.might != null,
        might: w.might != null ? w.might : null,
        hit: w.hit != null ? w.hit : null,
        crit: w.crit != null ? w.crit : null,
        avoid: w.avoid != null ? w.avoid : null,
        range: w.range || "",
        weight: w.weight != null ? w.weight : null,
        durability: w.durability != null ? w.durability : null,
        effect: w.effect || w.description || "",
        description: w.description || "",
        reason: w.reason || "",
        effectiveness: Array.isArray(w.effectiveness) ? w.effectiveness : [],
        forgeEff: "",
        artEff: "",
        obtainPlaces: Array.isArray(w.shopPlaceLinks) ? w.shopPlaceLinks : [],
        obtainQuests: [],
        obtainOther: [],
        shopPlaces: Array.isArray(w.shopPlaces) ? w.shopPlaces : [],
        _wtIdx: idx,
        _catIdx: 9999 + idx,
      });
    });

    const effRank = r => {
      const effs = r.effectiveness || [];
      if (!effs.length) return 2;
      return effs.some(e => e.tier === "effplus") ? 0 : 1;
    };

    rows.sort((a, b) => {
      const ta = WEAPON_TIER_ORDER[a.tier] ?? 9;
      const tb = WEAPON_TIER_ORDER[b.tier] ?? 9;
      if (ta !== tb) return ta - tb;
      if (a.rated) return a._wtIdx - b._wtIdx;
      const ea = effRank(a);
      const eb = effRank(b);
      if (ea !== eb) return ea - eb;
      return a._catIdx - b._catIdx;
    });

    return rows;
  }

  /**
   * 筛选统一的「武器评级与特效总表」：支持分类、评级（全部/已评级/SS/S/A/B/未评级）、兵种特效复选框与拼音关键词搜索。
   */
  function filterUnifiedWeapons(weapons, opts) {
    const o = opts || {};
    const cat = o.category || "全部";
    const wt = o.weaponTier && o.weaponTier !== "全部" ? o.weaponTier : "";
    const effFilters = Array.isArray(o.effFilters) ? o.effFilters : [];
    const onlySuperEff = Boolean(o.onlySuperEff);
    const q = String(o.query || "").trim();

    return (weapons || []).filter(w => {
      if (cat !== "全部" && w.type !== cat) return false;
      if (wt === "已评级" && !w.tier) return false;
      else if (wt === "未评级" && w.tier) return false;
      else if (wt && wt !== "已评级" && wt !== "未评级" && w.tier !== wt) return false;
      if (!matchesWeaponEffectiveness(w, effFilters, onlySuperEff)) return false;
      if (!q) return true;
      const placesTxt = (w.obtainPlaces || []).map(p => `${p.place} ${p.label} ${p.chapter}`).join(" ");
      const questsTxt = (w.obtainQuests || []).map(qu => `${qu.title} ${qu.chapter}`).join(" ");
      const hay = [
        w.name,
        w.altName || "",
        ...(w.aliases || []),
        w.en || "",
        w.type || "",
        w.tier || "未评级",
        w.effect || "",
        w.reason || "",
        w.description || "",
        effHaystack(w),
        placesTxt,
        questsTxt,
      ].join(" ");
      return matchQ(hay, q);
    });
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
    WEAPON_TYPES,
    BARTER_GROUPS,
    SHOP_CATEGORIES,
    HERO_FILTERS,
    WEAPON_EFF_TYPES,
    WEAPON_TIER_ORDER,
    toggleEffFilter,
    matchesWeaponEffectiveness,
    matchesWeaponTier,
    matchesBarterGroup,
    matchesPartFilter,
    buildItemsPlaceRegistry,
    buildUnifiedWeapons,
    filterUnifiedWeapons,
    matchesCategory,
    matchesHeroFilter,
    findItemInCatalog,
    filterItemsCatalog,
    filterTowns,
    filterBarter,
    filterTavernDrinks,
    filterMaterials,
    filterWeaponTiers,
    highlightMatch,
  };
});
