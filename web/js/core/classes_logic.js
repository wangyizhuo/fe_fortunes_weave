/* 职业图鉴 · 纯前端核心逻辑（零 DOM 依赖，UMD 导出，Node.js 可直接单测） */
(function (root, factory) {
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  const api = factory(pl);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.classesLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (PL) {
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));
  const TIER_ORDER = ["基础", "初级", "中级", "上级", "最上级", "神将"];
  const FAMILY_ORDER = ["斗士系", "猎兵系", "士兵系", "飞行系", "魔道系"];
  const STAT_KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"];
  const STAT_LABELS = ["HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅"];

  function filterClasses(classes, opts) {
    const list = classes || [];
    const o = opts || {};
    const tier = o.tier && o.tier !== "全部" ? o.tier : null;
    const family = o.family && o.family !== "全部" ? o.family : null;
    const selected = (o.selectedSkills || []).filter(Boolean);
    const selectedStats = (o.selectedStats || []).filter(Boolean);
    const matchMode = o.matchMode === "any" ? "any" : "all";
    const q = String(o.query || "").trim();

    return list.filter(c => {
      if (tier && c.tier !== tier) return false;
      if (family && c.family !== family) return false;
      const usable = c.usableSkills || [];
      if (selected.length) {
        if (matchMode === "all") {
          if (!selected.every(sk => usable.includes(sk))) return false;
        } else {
          if (!selected.some(sk => usable.includes(sk))) return false;
        }
      }
      const adv = c.advantageStats || [];
      if (selectedStats.length) {
        if (matchMode === "all") {
          if (!selectedStats.every(st => adv.includes(st))) return false;
        } else {
          if (!selectedStats.some(st => adv.includes(st))) return false;
        }
      }
      if (!q) return true;
      const hay = [
        c.name,
        c.enName,
        c.tier,
        c.unitType,
        c.family,
        c.limit,
        c.requirement,
        c.skillExp,
        c.mastery,
        c.unlock,
        ...(c.innate || []),
        ...usable,
        ...adv,
        ...(c.disadvantageStats || []),
      ].filter(Boolean).join(" ");
      return matchQ(hay, q);
    });
  }

  function minStatsTotal(minStats) {
    if (!minStats) return 0;
    let sum = 0;
    for (let i = 0; i < STAT_KEYS.length; i++) {
      const v = Number(minStats[STAT_KEYS[i]] || 0);
      if (v > 0) sum += v;
    }
    return sum;
  }

  function resolveMountBonus(cls, mountObj, bondLevel) {
    const zero = {};
    for (let i = 0; i < STAT_KEYS.length; i++) zero[STAT_KEYS[i]] = 0;
    const lv = Number(bondLevel || 0);
    if (!cls || !mountObj || !lv || lv < 1) {
      return { applied: false, multiplier: 0, bonus: zero, bonusTotal: 0, mountName: "", mountType: "", bondLevel: 0 };
    }
    const cType = cls.mountType || "";
    const mult = Number(cls.mountMultiplier || 0);
    if (!cType || mult <= 0 || mountObj.type !== cType) {
      return { applied: false, multiplier: 0, bonus: zero, bonusTotal: 0, mountName: mountObj.name || "", mountType: mountObj.type || "", bondLevel: lv };
    }
    const stages = mountObj.growthStages || [];
    if (!stages.length) {
      return { applied: false, multiplier: 0, bonus: zero, bonusTotal: 0, mountName: mountObj.name || "", mountType: mountObj.type || "", bondLevel: lv };
    }
    const idx = Math.max(0, Math.min(stages.length - 1, lv - 1));
    const st = stages[idx] || {};
    const bonus = {};
    let bonusTotal = 0;
    for (let i = 0; i < STAT_KEYS.length; i++) {
      const k = STAT_KEYS[i];
      const v = Number(st[k] || 0) * mult;
      bonus[k] = v;
      bonusTotal += v;
    }
    return {
      applied: true,
      multiplier: mult,
      bonus,
      bonusTotal,
      mountName: mountObj.name || mountObj.id || "",
      mountType: mountObj.type || "",
      bondLevel: idx + 1,
    };
  }

  function applyMountBonusToClass(cls, mountObj, bondLevel) {
    if (!cls) return cls;
    const mb = resolveMountBonus(cls, mountObj, bondLevel);
    const baseG = cls.growth || {};
    const effG = {};
    let effTotal = 0;
    for (let i = 0; i < STAT_KEYS.length; i++) {
      const k = STAT_KEYS[i];
      const v = Number(baseG[k] || 0) + (mb.bonus[k] || 0);
      effG[k] = v;
      effTotal += v;
    }
    return {
      ...cls,
      effectiveGrowth: effG,
      effectiveGrowthTotal: mb.applied ? effTotal : Number(cls.growthTotal || effTotal),
      mountBonus: mb.bonus,
      mountBonusTotal: mb.bonusTotal,
      mountApplied: mb.applied,
      mountAppliedMultiplier: mb.multiplier,
      mountAppliedName: mb.mountName,
      mountAppliedBond: mb.bondLevel,
    };
  }

  function applyMountBonusToClasses(classes, mounts, selection) {
    const list = classes || [];
    const sel = selection || {};
    const mid = sel.mountId || "";
    const bond = Number(sel.bondLevel || 0);
    const mountObj = mid ? (mounts || []).find(m => m && m.id === mid) || null : null;
    return list.map(c => applyMountBonusToClass(c, mountObj, bond));
  }

  function getSortValue(cls, sortKey) {
    if (!cls || !sortKey) return 0;
    const parts = String(sortKey).split(":");
    const kind = parts[0];
    const field = parts[1];
    if (kind === "min") {
      if (field === "total") return minStatsTotal(cls.minStats);
      return Number((cls.minStats || {})[field] || 0);
    }
    if (kind === "growth") {
      if (field === "total") return Number(cls.effectiveGrowthTotal != null ? cls.effectiveGrowthTotal : (cls.growthTotal || 0));
      const gMap = cls.effectiveGrowth || cls.growth || {};
      return Number(gMap[field] || 0);
    }
    return 0;
  }

  function nextSortState(curKey, curDir, clickedKey) {
    if (!clickedKey) return { key: "", dir: "desc" };
    if (curKey !== clickedKey) return { key: clickedKey, dir: "desc" };
    if (curDir === "desc") return { key: clickedKey, dir: "asc" };
    return { key: "", dir: "desc" };
  }

  function sortLabelOf(sortKey) {
    if (!sortKey) return "";
    const [kind, field] = String(sortKey).split(":");
    const groupLbl = kind === "min" ? "职业保底" : kind === "growth" ? "成长率补正" : "";
    if (!groupLbl) return "";
    if (field === "total") return `${groupLbl} · 合计`;
    const idx = STAT_KEYS.indexOf(field);
    return idx >= 0 ? `${groupLbl} · ${STAT_LABELS[idx]}` : "";
  }

  function sortClassesWithinTier(classes, sortKey, sortDir) {
    const arr = (classes || []).map((item, idx) => ({ item, idx }));
    if (!sortKey) return arr.map(x => x.item);
    const dirMul = sortDir === "asc" ? 1 : -1;
    const isMin = String(sortKey).startsWith("min:");
    arr.sort((a, b) => {
      const va = getSortValue(a.item, sortKey);
      const vb = getSortValue(b.item, sortKey);
      if (va !== vb) return (va - vb) * dirMul;
      const ta = isMin ? minStatsTotal(a.item.minStats) : Number(a.item.effectiveGrowthTotal != null ? a.item.effectiveGrowthTotal : (a.item.growthTotal || 0));
      const tb = isMin ? minStatsTotal(b.item.minStats) : Number(b.item.effectiveGrowthTotal != null ? b.item.effectiveGrowthTotal : (b.item.growthTotal || 0));
      if (ta !== tb) return (ta - tb) * dirMul;
      return a.idx - b.idx;
    });
    return arr.map(x => x.item);
  }

  function groupClassesByTier(classes, tierOrder, sortOpts) {
    const order = tierOrder && tierOrder.length ? tierOrder : TIER_ORDER;
    const sKey = (sortOpts && sortOpts.key) || "";
    const sDir = (sortOpts && sortOpts.dir) === "asc" ? "asc" : "desc";
    const buckets = new Map();
    for (const c of (classes || [])) {
      const t = c.tier || "其他";
      if (!buckets.has(t)) buckets.set(t, []);
      buckets.get(t).push(c);
    }
    const groups = [];
    for (const t of order) {
      if (buckets.has(t)) {
        groups.push({ tier: t, classes: sortClassesWithinTier(buckets.get(t), sKey, sDir) });
        buckets.delete(t);
      }
    }
    for (const [t, arr] of buckets.entries()) {
      groups.push({ tier: t, classes: sortClassesWithinTier(arr, sKey, sDir) });
    }
    return groups;
  }

  function summarizeClasses(classes, allSkills) {
    const list = classes || [];
    const tierCounts = {};
    const familyCounts = {};
    const skillCounts = {};
    const advantageCounts = {};
    for (const sk of (allSkills || [])) skillCounts[sk] = 0;
    for (const st of STAT_LABELS) advantageCounts[st] = 0;
    for (const fam of FAMILY_ORDER) familyCounts[fam] = 0;
    for (const c of list) {
      const t = c.tier || "其他";
      tierCounts[t] = (tierCounts[t] || 0) + 1;
      if (c.family) familyCounts[c.family] = (familyCounts[c.family] || 0) + 1;
      for (const sk of (c.usableSkills || [])) {
        skillCounts[sk] = (skillCounts[sk] || 0) + 1;
      }
      for (const st of (c.advantageStats || [])) {
        advantageCounts[st] = (advantageCounts[st] || 0) + 1;
      }
    }
    return { total: list.length, tierCounts, familyCounts, skillCounts, advantageCounts };
  }

  function formatMinStats(minStats) {
    if (!minStats) return "—";
    const parts = [];
    for (let i = 0; i < STAT_KEYS.length; i++) {
      const v = minStats[STAT_KEYS[i]];
      if (v && v > 0) parts.push(`${STAT_LABELS[i]}${v}`);
    }
    return parts.length ? parts.join(" ") : "—";
  }

  return {
    TIER_ORDER,
    FAMILY_ORDER,
    STAT_KEYS,
    STAT_LABELS,
    filterClasses,
    minStatsTotal,
    resolveMountBonus,
    applyMountBonusToClass,
    applyMountBonusToClasses,
    getSortValue,
    nextSortState,
    sortLabelOf,
    sortClassesWithinTier,
    groupClassesByTier,
    summarizeClasses,
    formatMinStats,
  };
});
