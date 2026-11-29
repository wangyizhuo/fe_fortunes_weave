const test = require("node:test");
const assert = require("node:assert/strict");
const CL = require("../js/core/classes_logic.js");

const SAMPLE_CLASSES = [
  {
    name: "斗士",
    tier: "初级",
    unitType: "步兵",
    usableSkills: ["剑术", "斧术", "格斗术", "步兵术"],
    innate: [],
    mastery: "攻击的基本",
    requirement: "任选其一 剑术 D 斧术 D 格斗术 D",
    minStats: { hp: 20, str: 8, def: 3 },
  },
  {
    name: "轻骑兵",
    tier: "中级",
    unitType: "骑兵",
    usableSkills: ["剑术", "枪术", "马术"],
    innate: ["乘降术"],
    mastery: "体力强化",
    requirement: "主要 马术 D · 任选其一 剑术 C 枪术 C",
    minStats: { hp: 25, str: 10, spd: 8 },
  },
  {
    name: "天翼兵",
    tier: "中级",
    unitType: "飞行",
    limit: "女性",
    usableSkills: ["剑术", "枪术", "飞行术"],
    innate: ["乘降术"],
    mastery: "天马的护翼",
    requirement: "主要 飞行术 D · 任选其一 剑术 C 枪术 C",
    minStats: { hp: 25, spd: 10, res: 10 },
  },
  {
    name: "萨满巫师",
    tier: "中级",
    unitType: "步兵",
    usableSkills: ["黑魔术", "白魔术", "步兵术"],
    innate: ["黑魔术的探究"],
    mastery: "技巧咒缚",
    requirement: "主要 黑魔术 C",
    minStats: { hp: 20, mag: 10, res: 8 },
  },
  {
    name: "神鸵兵",
    tier: "上级",
    unitType: "骑兵",
    usableSkills: ["剑术", "枪术", "黑魔术", "马术"],
    innate: ["乘降术", "黑魔术的探究"],
    mastery: "驰骋",
    requirement: "主要 黑魔术 B 马术 D",
    minStats: { hp: 25, mag: 12, spd: 12 },
  },
];

test("filterClasses filters by tier", () => {
  const mid = CL.filterClasses(SAMPLE_CLASSES, { tier: "中级" });
  assert.deepEqual(mid.map(c => c.name), ["轻骑兵", "天翼兵", "萨满巫师"]);
  assert.equal(CL.filterClasses(SAMPLE_CLASSES, { tier: "全部" }).length, 5);
});

test("filterClasses supports AND (all) and OR (any) usableSkills checkboxes", () => {
  const andRes = CL.filterClasses(SAMPLE_CLASSES, {
    selectedSkills: ["剑术", "马术"],
    matchMode: "all",
  });
  assert.deepEqual(andRes.map(c => c.name), ["轻骑兵", "神鸵兵"]);

  const andMagicMount = CL.filterClasses(SAMPLE_CLASSES, {
    selectedSkills: ["黑魔术", "马术"],
    matchMode: "all",
  });
  assert.deepEqual(andMagicMount.map(c => c.name), ["神鸵兵"]);

  const orRes = CL.filterClasses(SAMPLE_CLASSES, {
    selectedSkills: ["飞行术", "格斗术"],
    matchMode: "any",
  });
  assert.deepEqual(orRes.map(c => c.name), ["斗士", "天翼兵"]);
});

test("filterClasses matches keyword across mastery, limit, innate, and skill names", () => {
  assert.deepEqual(CL.filterClasses(SAMPLE_CLASSES, { query: "女性" }).map(c => c.name), ["天翼兵"]);
  assert.deepEqual(CL.filterClasses(SAMPLE_CLASSES, { query: "驰骋" }).map(c => c.name), ["神鸵兵"]);
});

test("groupClassesByTier keeps canonical progression order and skips empty tiers", () => {
  const groups = CL.groupClassesByTier(SAMPLE_CLASSES);
  assert.deepEqual(groups.map(g => g.tier), ["初级", "中级", "上级"]);
  assert.equal(groups[1].classes.length, 3);
});

test("summarizeClasses counts totals per tier and per skill", () => {
  const s = CL.summarizeClasses(SAMPLE_CLASSES, ["剑术", "马术", "重装术"]);
  assert.equal(s.total, 5);
  assert.equal(s.tierCounts["中级"], 3);
  assert.equal(s.skillCounts["剑术"], 4);
  assert.equal(s.skillCounts["马术"], 2);
  assert.equal(s.skillCounts["重装术"], 0);
});

test("formatMinStats formats non-zero promotion floor stats compactly", () => {
  assert.equal(CL.formatMinStats({ hp: 25, str: 10, mag: 0, def: 8 }), "HP25 力10 防8");
  assert.equal(CL.formatMinStats({ hp: 0, str: 0 }), "—");
});

test("filterClasses supports advantageStats checkbox filtering (AND/OR) and advantageCounts", () => {
  const withAdv = [
    { name: "重装步兵", tier: "中级", usableSkills: ["枪术", "重装术"], advantageStats: ["防", "力", "HP"], disadvantageStats: ["速", "魔防", "魔"] },
    { name: "天翼兵", tier: "中级", usableSkills: ["枪术", "飞行术"], advantageStats: ["魔防", "速", "魅"], disadvantageStats: [] },
    { name: "土匪", tier: "中级", usableSkills: ["斧术", "步兵术"], advantageStats: ["力", "HP"], disadvantageStats: ["魔防", "魔"] },
  ];
  assert.deepEqual(
    CL.filterClasses(withAdv, { selectedStats: ["力", "防"], matchMode: "all" }).map(c => c.name),
    ["重装步兵"]
  );
  assert.deepEqual(
    CL.filterClasses(withAdv, { selectedStats: ["力", "魔防"], matchMode: "any" }).map(c => c.name),
    ["重装步兵", "天翼兵", "土匪"]
  );
  const sum = CL.summarizeClasses(withAdv, ["枪术"]);
  assert.equal(sum.advantageCounts["力"], 2);
  assert.equal(sum.advantageCounts["防"], 1);
  assert.equal(sum.advantageCounts["魔防"], 1);
});

test("nextSortState cycles desc -> asc -> default and sortLabelOf formats labels", () => {
  assert.deepEqual(CL.nextSortState("", "desc", "min:def"), { key: "min:def", dir: "desc" });
  assert.deepEqual(CL.nextSortState("min:def", "desc", "min:def"), { key: "min:def", dir: "asc" });
  assert.deepEqual(CL.nextSortState("min:def", "asc", "min:def"), { key: "", dir: "desc" });
  assert.deepEqual(CL.nextSortState("min:def", "asc", "min:spd"), { key: "min:spd", dir: "desc" });
  assert.equal(CL.sortLabelOf("min:def"), "职业保底 · 防");
  assert.equal(CL.sortLabelOf("min:total"), "职业保底 · 合计");
  assert.equal(CL.sortLabelOf("growth:spd"), "成长率补正 · 速");
});

test("groupClassesByTier sorts strictly within each tier without mixing tiers", () => {
  const mixed = [
    { name: "斗士", tier: "初级", minStats: { hp: 20, str: 8, def: 3 }, growth: { str: 5 }, growthTotal: 10 },
    { name: "士兵", tier: "初级", minStats: { hp: 20, str: 5, def: 5 }, growth: { str: 0 }, growthTotal: 10 },
    { name: "诅咒师", tier: "初级", minStats: { hp: 20, str: 0, def: 0 }, growth: { mag: 10 }, growthTotal: 10 },
    { name: "恶棍", tier: "中级", minStats: { hp: 23, str: 5, def: 3 }, growth: { spd: 10 }, growthTotal: 20 },
    { name: "重装步兵", tier: "中级", minStats: { hp: 25, str: 10, def: 10 }, growth: { def: 15 }, growthTotal: 20 },
    { name: "巨型重甲兵", tier: "上级", minStats: { hp: 27, str: 12, def: 13 }, growth: { def: 20 }, growthTotal: 30 },
  ];
  const descGroups = CL.groupClassesByTier(mixed, null, { key: "min:def", dir: "desc" });
  assert.deepEqual(descGroups.map(g => g.tier), ["初级", "中级", "上级"]);
  assert.deepEqual(descGroups[0].classes.map(c => c.name), ["士兵", "斗士", "诅咒师"]);
  assert.deepEqual(descGroups[1].classes.map(c => c.name), ["重装步兵", "恶棍"]);
  assert.deepEqual(descGroups[2].classes.map(c => c.name), ["巨型重甲兵"]);

  const ascGroups = CL.groupClassesByTier(mixed, null, { key: "min:def", dir: "asc" });
  assert.deepEqual(ascGroups[0].classes.map(c => c.name), ["诅咒师", "斗士", "士兵"]);
  assert.deepEqual(ascGroups[1].classes.map(c => c.name), ["恶棍", "重装步兵"]);

  assert.equal(CL.minStatsTotal(mixed[4].minStats), 45);
});

test("filterClasses filters by family and summarizeClasses counts familyCounts", () => {
  const withFam = [
    { name: "斗士", tier: "初级", family: "斗士系", usableSkills: ["剑术"] },
    { name: "天翼兵", tier: "中级", family: "飞行系", usableSkills: ["枪术", "飞行术"] },
    { name: "飞鸵兵", tier: "初级", family: "飞行系", usableSkills: ["枪术", "飞行术"] },
    { name: "萨满巫师", tier: "中级", family: "魔道系", usableSkills: ["黑魔术"] },
  ];
  assert.deepEqual(
    CL.filterClasses(withFam, { family: "飞行系" }).map(c => c.name),
    ["天翼兵", "飞鸵兵"]
  );
  const sum = CL.summarizeClasses(withFam, ["枪术"]);
  assert.equal(sum.familyCounts["飞行系"], 2);
  assert.equal(sum.familyCounts["魔道系"], 1);
  assert.equal(sum.familyCounts["斗士系"], 1);
});

test("filterClasses matches official English class names case-insensitively", () => {
  const sample = [
    { name: "剑客", enName: "Myrmidon", tier: "中级", usableSkills: ["剑术"] },
    { name: "瓦尔基里姆", enName: "Valkyrium", tier: "最上级", usableSkills: ["黑魔术"] },
  ];
  assert.deepEqual(CL.filterClasses(sample, { query: "myrmidon" }).map(c => c.name), ["剑客"]);
  assert.deepEqual(CL.filterClasses(sample, { query: "VALKYRIUM" }).map(c => c.name), ["瓦尔基里姆"]);
});

test("applyMountBonusToClasses applies 1x to horse cavalry, 2x double bonus to Chariot, ignores infantry, and updates sort order", () => {
  const rosinante = {
    id: "RID_ロシナン",
    name: "罗西南",
    type: "马",
    growthStages: [
      { hp: 0, str: 0, mag: 0, spd: 0, dex: 5, def: 5, res: 0, lck: 0, cha: 0 },
      { hp: 0, str: 0, mag: 0, spd: 5, dex: 5, def: 5, res: 0, lck: 0, cha: 0 },
      { hp: 0, str: 0, mag: 0, spd: 5, dex: 5, def: 5, res: 5, lck: 0, cha: 0 },
      { hp: 5, str: 0, mag: 0, spd: 5, dex: 5, def: 5, res: 5, lck: 0, cha: 0 },
      { hp: 5, str: 0, mag: 0, spd: 5, dex: 5, def: 10, res: 5, lck: 0, cha: 0 },
    ],
  };
  const sample = [
    { name: "恶棍", tier: "中级", mountType: "", mountMultiplier: 0, growth: { hp: 0, spd: 10, dex: 5, def: 0, res: 0 }, growthTotal: 15 },
    { name: "轻骑兵", tier: "中级", mountType: "马", mountMultiplier: 1, growth: { hp: 5, spd: 0, dex: 5, def: 5, res: 0 }, growthTotal: 15 },
    { name: "战车兵", tier: "中级", mountType: "马", mountMultiplier: 2, growth: { hp: 5, spd: -5, dex: 5, def: 5, res: 0 }, growthTotal: 10 },
  ];

  // 罗西南 亲密 4 -> 轻骑兵 +25% (HP/速/技/防/魔防各+5), 战车兵 ×2 双倍 +50% (各+10), 恶棍不受影响
  const enriched = CL.applyMountBonusToClasses(sample, [rosinante], { mountId: "RID_ロシナン", bondLevel: 4 });
  const rogue = enriched.find(c => c.name === "恶棍");
  const cav = enriched.find(c => c.name === "轻骑兵");
  const chariot = enriched.find(c => c.name === "战车兵");

  assert.equal(rogue.mountApplied, false);
  assert.equal(rogue.effectiveGrowthTotal, 15);

  assert.equal(cav.mountApplied, true);
  assert.equal(cav.mountAppliedMultiplier, 1);
  assert.equal(cav.mountBonusTotal, 25);
  assert.equal(cav.effectiveGrowth.spd, 5);
  assert.equal(cav.effectiveGrowthTotal, 40);

  assert.equal(chariot.mountApplied, true);
  assert.equal(chariot.mountAppliedMultiplier, 2);
  assert.equal(chariot.mountBonusTotal, 50);
  assert.equal(chariot.effectiveGrowth.hp, 15);
  assert.equal(chariot.effectiveGrowth.spd, 5); // -5 + 10 = +5
  assert.equal(chariot.effectiveGrowth.dex, 15);
  assert.equal(chariot.effectiveGrowthTotal, 60);

  // Sorting by growth:total ranks Chariot (60) > Cavalry (40) > Rogue (15)
  const sorted = CL.groupClassesByTier(enriched, null, { key: "growth:total", dir: "desc" });
  assert.deepEqual(sorted[0].classes.map(c => c.name), ["战车兵", "轻骑兵", "恶棍"]);
});


