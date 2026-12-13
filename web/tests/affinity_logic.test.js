const test = require("node:test");
const assert = require("node:assert/strict");
const AL = require("../js/core/affinity_logic.js");

const SAMPLE_AFFINITY = {
  lord: "迪托利希",
  dishes: [
    {
      dish: "糖浆炖梨",
      perfect: true,
      options: [
        { who: ["迪托利希", "丹提", "奥琳"], perfect: true, score: 5, sparkle: [1, 1, 1], pairs: [["迪托利希", "丹提"]] },
        { who: ["蕾达", "绯亚娜", "丹提"], perfect: true, score: 2, sparkle: [2, 2, 0], pairs: [["蕾达", "绯亚娜"]] },
      ],
    },
    {
      dish: "岩盐火腿",
      perfect: false,
      options: [
        { who: ["迪托利希", "丹提", "甲"], perfect: false, score: 3, sparkle: [1, 1, 0], pairs: [["迪托利希", "丹提"]] },
      ],
    },
  ],
  weights: [
    { lord: "迪托利希", target: "丹提", score: 4, support: 2, currentSupport: 1 },
    { lord: "蕾达", target: "绯亚娜", score: 1, support: 3, currentSupport: 2 },
  ],
};

test("summarizeAffinity counts total and perfect dishes", () => {
  assert.deepEqual(AL.summarizeAffinity(SAMPLE_AFFINITY), { totalDishes: 2, perfectCount: 1 });
});

test("listSupportTwoTargets filters support==2 for current lord only", () => {
  const res = AL.listSupportTwoTargets(SAMPLE_AFFINITY);
  assert.equal(res.length, 1);
  assert.equal(res[0].target, "丹提");
});

test("buildTargetDishMatrix splits perfect and fallback dishes per pair", () => {
  const m = AL.buildTargetDishMatrix(SAMPLE_AFFINITY);
  assert.deepEqual(m[0].perfectDishes, ["糖浆炖梨"]);
  assert.deepEqual(m[0].fallbackDishes, ["岩盐火腿"]);
  assert.equal(m[0].currentSupport, 1);
  assert.deepEqual(m[1].perfectDishes, ["糖浆炖梨"]);
  assert.deepEqual(m[1].fallbackDishes, []);
  assert.equal(m[1].currentSupport, 2);
});

test("filterDishes filters by query and onlyPerfect", () => {
  assert.equal(AL.filterDishes(SAMPLE_AFFINITY, "", true).length, 1);
  assert.equal(AL.filterDishes(SAMPLE_AFFINITY, "绯亚娜", false).length, 1);
  assert.equal(AL.filterDishes(SAMPLE_AFFINITY, "不存在", false).length, 0);
});

const SAMPLE_ROSTER = [
  { name: "迪托利希", jpName: "ディートリヒ", isLord: true, isImportant: true, statusKey: "recruited", dietTier: "主角", dietAffinityReason: "已入队", favoriteDishes: ["糖浆炖梨"] },
  { name: "哥莱亚斯", jpName: "ゴライアス", isLord: false, isImportant: true, statusKey: "met", dietTier: "必招", dietAffinityReason: "好感已满", favoriteDishes: ["烤肉"] },
  { name: "丹提", jpName: "ダンテ", isLord: false, isImportant: true, statusKey: "todo", dietTier: "可选", dietAffinityReason: "待刷（需支援 2）", favoriteDishes: ["糖浆炖梨"] },
  { name: "大刀", jpName: "ダイトウ", isLord: false, isImportant: false, statusKey: "other_route", dietTier: "别线更易", dietAffinityReason: "别线更易", favoriteDishes: [] },
];

test("summarizeRoster counts statuses accurately", () => {
  assert.deepEqual(AL.summarizeRoster(SAMPLE_ROSTER), {
    total: 4,
    recruited: 1,
    dietMet: 1,
    dietTodo: 1,
    importantTotal: 3,
    otherRoute: 1,
  });
});

test("filterRoster filters by status tab and search query", () => {
  assert.equal(AL.filterRoster(SAMPLE_ROSTER, "important", "").length, 3);
  assert.deepEqual(AL.filterRoster(SAMPLE_ROSTER, "met", "").map(x => x.name), ["哥莱亚斯"]);
  assert.deepEqual(AL.filterRoster(SAMPLE_ROSTER, "todo", "").map(x => x.name), ["丹提"]);
  assert.deepEqual(AL.filterRoster(SAMPLE_ROSTER, "recruited", "").map(x => x.name), ["迪托利希"]);
  assert.deepEqual(AL.filterRoster(SAMPLE_ROSTER, "other", "").map(x => x.name), ["大刀"]);
  assert.deepEqual(AL.filterRoster(SAMPLE_ROSTER, "all", "烤肉").map(x => x.name), ["哥莱亚斯"]);
});

test("selectLordRoute switches between four lord routes and falls back cleanly", () => {
  const multi = {
    lord: "迪托利希",
    currentRenown: 6,
    dishes: SAMPLE_AFFINITY.dishes,
    weights: SAMPLE_AFFINITY.weights,
    roster: SAMPLE_ROSTER,
    routePlans: {
      "迪托利希": { lord: "迪托利希", isCurrentSave: true, currentRenown: 6, dishes: SAMPLE_AFFINITY.dishes, weights: SAMPLE_AFFINITY.weights, roster: SAMPLE_ROSTER, goals: ["迪线规则"] },
      "蕾达": { lord: "蕾达", isCurrentSave: false, currentRenown: null, dishes: [{ dish: "岩盐火腿", perfect: true, options: [{ who: ["蕾达", "米迦艾拉", "绯亚娜"], perfect: true, score: 7, sparkle: [1, 2, 2], pairs: [["蕾达", "米迦艾拉"], ["蕾达", "绯亚娜"]] }] }], weights: [{ lord: "蕾达", target: "米迦艾拉", score: 3, support: 3 }], roster: [{ name: "米迦艾拉", statusKey: "todo", isImportant: true }], goals: ["蕾达规则"], hatedDishes: ["玛达津"] },
    },
  };
  const def = AL.selectLordRoute(multi, "");
  assert.equal(def.lord, "迪托利希");
  assert.equal(def.isCurrentSave, true);

  const leda = AL.selectLordRoute(multi, "蕾达");
  assert.equal(leda.lord, "蕾达");
  assert.equal(leda.isCurrentSave, false);
  assert.deepEqual(leda.hatedDishes, ["玛达津"]);
  assert.equal(AL.summarizeAffinity(leda).perfectCount, 1);

  // Unknown lord falls back to default lord
  const fallback = AL.selectLordRoute(multi, "不存在的主角");
  assert.equal(fallback.lord, "迪托利希");

  // Legacy data without routePlans still works
  const legacy = AL.selectLordRoute(SAMPLE_AFFINITY, "凯伊");
  assert.equal(legacy.lord, "迪托利希");
  assert.equal(legacy.dishes.length, 2);
});

