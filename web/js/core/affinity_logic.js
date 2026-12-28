/* 友好度培养 · 纯前端核心逻辑（零 DOM 依赖，完全可单元测试） */
(function (root, factory) {
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  const api = factory(pl);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.affinityLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (PL) {
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));

  function summarizeAffinity(data) {
    const dishes = (data && data.dishes) || [];
    const perfectCount = dishes.filter(d => d.perfect).length;
    return { totalDishes: dishes.length, perfectCount };
  }

  function summarizeRoster(roster) {
    const list = roster || [];
    const recruited = list.filter(x => x.statusKey === "recruited").length;
    const dietMet = list.filter(x => x.statusKey === "met").length;
    const dietTodo = list.filter(x => x.statusKey === "todo").length;
    const importantTotal = list.filter(x => x.isImportant).length;
    const otherRoute = list.filter(x => x.statusKey === "other_route").length;
    return {
      total: list.length,
      recruited,
      dietMet,
      dietTodo,
      importantTotal,
      otherRoute,
    };
  }

  function filterRoster(roster, filterKey, query) {
    const q = String(query || "").trim();
    const fk = filterKey || "important";
    return (roster || []).filter(x => {
      if (fk === "important" && !x.isImportant) return false;
      if (fk === "met" && x.statusKey !== "met") return false;
      if (fk === "todo" && x.statusKey !== "todo") return false;
      if (fk === "recruited" && x.statusKey !== "recruited") return false;
      if (fk === "other" && x.statusKey !== "other_route") return false;
      if (!q) return true;
      const hay = [
        x.name, x.enName, x.jpName, x.dietTier, x.condition, x.easiestRoute, x.secondRoute,
        x.dietAffinityReason, ...(x.favoriteDishes || []),
      ].join(" ");
      return matchQ(hay, q);
    });
  }

  function listSupportTwoTargets(data) {
    const weights = (data && data.weights) || [];
    const lord = data && data.lord;
    return weights.filter(x => x.support === 2 && x.lord === lord);
  }

  function buildTargetDishMatrix(data) {
    const dishes = (data && data.dishes) || [];
    const weights = (data && data.weights) || [];
    return weights.map(x => {
      const matched = dishes.filter(r =>
        (r.options || []).some(t => (t.pairs || []).some(([a, b]) => a === x.lord && b === x.target))
      );
      const perfectDishes = matched.filter(r =>
        (r.options || []).some(t => t.perfect && (t.pairs || []).some(([a, b]) => a === x.lord && b === x.target))
      );
      const fallbackDishes = matched.filter(r => !perfectDishes.includes(r));
      return {
        lord: x.lord,
        target: x.target,
        score: x.score,
        support: x.support,
        currentSupport: x.currentSupport != null ? x.currentSupport : null,
        perfectDishes: perfectDishes.map(r => r.dish),
        fallbackDishes: fallbackDishes.map(r => r.dish),
      };
    });
  }

  function filterDishes(data, query, onlyPerfect) {
    const q = String(query || "").trim();
    const dishes = (data && data.dishes) || [];
    return dishes.filter(r => {
      if (onlyPerfect && !r.perfect) return false;
      if (!q) return true;
      if (matchQ(r.dish, q)) return true;
      return (r.options || []).some(t => (t.who || []).some(n => matchQ(n, q)));
    });
  }

  function selectLordRoute(data, selectedLord) {
    const D = data || {};
    const defaultLord = D.lord || "迪托利希";
    const rpMap = D.routePlans || null;
    const picked = selectedLord && rpMap && rpMap[selectedLord]
      ? selectedLord
      : (rpMap && rpMap[defaultLord] ? defaultLord : defaultLord);
    if (rpMap && rpMap[picked]) {
      const rp = rpMap[picked];
      return {
        lord: rp.lord || picked,
        isCurrentSave: !!rp.isCurrentSave,
        currentRenown: rp.currentRenown != null ? rp.currentRenown : (rp.isCurrentSave ? D.currentRenown : null),
        supportSnapshot: rp.supportSnapshot || D.supportSnapshot || null,
        dishes: rp.dishes || [],
        weights: rp.weights || [],
        roster: rp.roster || [],
        goals: rp.goals || [],
        pairsDone: rp.pairsDone || [],
        maxed: rp.maxed || [],
        absent: rp.absent || [],
        storyAuto: rp.storyAuto || [],
        hatedDishes: rp.hatedDishes || [],
      };
    }
    return {
      lord: defaultLord,
      isCurrentSave: true,
      currentRenown: D.currentRenown ?? null,
      supportSnapshot: D.supportSnapshot || null,
      dishes: D.dishes || [],
      weights: D.weights || [],
      roster: D.roster || [],
      goals: D.goals || [],
      pairsDone: D.pairsDone || [],
      maxed: D.maxed || [],
      absent: D.absent || [],
      storyAuto: [],
      hatedDishes: [],
    };
  }

  return {
    selectLordRoute,
    summarizeAffinity,
    summarizeRoster,
    filterRoster,
    listSupportTwoTargets,
    buildTargetDishMatrix,
    filterDishes,
  };
});
