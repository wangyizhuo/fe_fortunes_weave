const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SL = require("../js/core/stargaze_logic.js");
const gd = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../levelup/rng/growth_data.json"), "utf8")
);

test("nextSeed 与 examRoll 与 Python fe_growth.py 逐位一致", () => {
  const expected = [
    [1060419758, 879411642, 16844],
    [325626779, 1398459503, 961068],
    [1696380973, 211658994, 772696],
    [1320706839, 2011691196, 111221],
    [0, 1900725608, 725064],
    [1, 128212549, 693140],
    [2147483647, 1507036647, 804313],
  ];
  for (const [seed, nxt, ex] of expected) {
    assert.equal(SL.nextSeed(seed), nxt, `nextSeed(${seed})`);
    assert.equal(SL.examRoll(seed), ex, `examRoll(${seed})`);
  }
  assert.equal(SL.advanceSeed(1060419758, 0), 1060419758);
  assert.equal(SL.advanceSeed(1060419758, 1), 879411642);
  assert.equal(SL.advanceSeed(1060419758, 2), SL.nextSeed(879411642));
  assert.equal(SL.examRollPct(1060419758), 1.68);
});

test("calcEffectiveGrowth 与 levelUp（含坐骑双倍加成、重抽、保底补点与 >100% 成长）与 Python 逐位一致", () => {
  const cases = [
    ["努蒂奴", "士兵", 15, null, 0, 1060419758, 2, [55, 45, 30, 40, 45, 40, 25, 35, 35], [1, 1, 0, 1, 1, 1, 1, 1, 0], 1, []],
    ["迪托利希", "剑客", 27, null, 0, 1320706839, 2, [60, 45, 30, 65, 70, 40, 30, 55, 65], [0, 1, 0, 1, 1, 0, 0, 1, 1], 1, []],
    ["伊欧", "战车兵", 21, "RID_ロシナン", 4, 325626779, 2, [65, 45, 20, 40, 70, 60, 35, 40, 45], [1, 0, 0, 1, 1, 1, 0, 0, 0], 1, []],
    ["乌尔坦德", "斗士", 19, null, 0, 325626779, 2, [55, 50, 40, 35, 40, 35, 45, 55, 50], [1, 0, 0, 1, 1, 1, 0, 0, 0], 1, []],
    ["米迦艾拉", "牧师", 20, null, 0, 1696380973, 2, [55, 40, 40, 45, 40, 30, 40, 45, 50], [0, 0, 1, 0, 1, 1, 1, 1, 0], 1, []],
    ["诺克裘拉", "斗拳手", 20, null, 0, 1234567, 2, [65, 55, 15, 55, 45, 50, 20, 35, 35], [0, 1, 0, 1, 0, 0, 0, 0, 1], 1, []],
    ["哥莱亚斯", "重装步兵", 20, null, 0, 7654321, 0, [65, 70, 0, 10, 35, 75, 15, 35, 25], [1, 1, 0, 0, 0, 1, 0, 0, 0], 1, []],
  ];
  for (const [ch, cls, lv, mid, mlv, seed, ms, expG, expGains, expRounds, expFloor] of cases) {
    const g = SL.calcEffectiveGrowth(gd, ch, cls, lv, mid, mlv);
    assert.deepEqual(g, expG, `growth ${ch} ${cls}`);
    const r = SL.levelUp(seed, g, ms);
    assert.deepEqual(r.gains, expGains, `gains ${ch} ${cls}`);
    assert.equal(r.rounds, expRounds, `rounds ${ch} ${cls}`);
    assert.deepEqual(r.filledByFloor, expFloor, `floor ${ch} ${cls}`);
  }

  // 触发 4 轮重抽 + 保底加权补点
  const fl = SL.levelUp(0, [10, 10, 10, 10, 10, 10, 10, 10, 10], 2);
  assert.deepEqual(fl.gains, [0, 0, 0, 0, 0, 0, 0, 1, 1]);
  assert.equal(fl.rounds, 4);
  assert.deepEqual(fl.filledByFloor, [7, 8]);

  // 成长率 >=100% 和 0% 混合情况
  const over = SL.levelUp(987654, [115, 100, 0, 50, 30, 20, 10, 40, 25], 2);
  assert.deepEqual(over.gains, [1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(over.rounds, 1);
  assert.deepEqual(over.filledByFloor, []);
});

test("locateInSeedChain 能在已知种子链中毫秒级定位精确偏移（含中间跳过考试）", () => {
  const baseSeed = 1320706839;
  const trueOffset = 4;
  const sAt4 = SL.advanceSeed(baseSeed, trueOffset);
  const sAt5 = SL.nextSeed(sAt4);
  const sAt7 = SL.advanceSeed(sAt5, 2); // 中间空过 1 次考试

  const g27 = SL.calcEffectiveGrowth(gd, "迪托利希", "剑客", 27);
  const g28 = SL.calcEffectiveGrowth(gd, "迪托利希", "恶棍", 28);
  const g29 = SL.calcEffectiveGrowth(gd, "迪托利希", "剑客", 29);

  const obs = [
    { cls: "剑客", lv: 27, gains: SL.levelUp(sAt4, g27, 2).gains },
    { cls: "恶棍", lv: 28, gains: SL.levelUp(sAt5, g28, 2).gains },
    { skip: true },
    { cls: "剑客", lv: 29, gains: SL.levelUp(sAt7, g29, 2).gains },
  ];

  const hits = SL.locateInSeedChain(baseSeed, obs, gd, "迪托利希", { startLevel: 27, minStats: 2, maxOffset: 20 });
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].offset, trueOffset);
  assert.equal(hits[0].seedAtOffset, sAt4);
  assert.equal(hits[0].seedAfter, SL.nextSeed(sAt7));
  assert.equal(hits[0].mismatches, 0);
});

test("searchSeedRange 支持连续多级、同级换职对照(sameSeedAsPrev)与容错=1 反推精确种子", () => {
  const targetSeed = 502345;
  const s1 = SL.nextSeed(targetSeed);
  const s2 = SL.nextSeed(s1);
  const gA = SL.calcEffectiveGrowth(gd, "诺克裘拉", "斗拳手", 20);
  const gB = SL.calcEffectiveGrowth(gd, "诺克裘拉", "平民", 20);
  const gC = SL.calcEffectiveGrowth(gd, "诺克裘拉", "斗拳手", 21);
  const gD = SL.calcEffectiveGrowth(gd, "诺克裘拉", "斗拳手", 22);

  const obs = [
    { cls: "斗拳手", lv: 20, gains: SL.levelUp(targetSeed, gA, 2).gains },
    { cls: "平民", lv: 20, gains: SL.levelUp(targetSeed, gB, 2).gains, sameSeedAsPrev: true },
    { cls: "斗拳手", lv: 21, gains: SL.levelUp(s1, gC, 2).gains },
    { cls: "斗拳手", lv: 22, gains: SL.levelUp(s2, gD, 2).gains },
  ];

  const prepared = SL.prepareSolveSteps(obs, gd, "诺克裘拉", { startLevel: 20, minStats: 2 });
  assert.equal(prepared[1].advanceBefore, false);
  assert.equal(prepared[2].advanceBefore, true);

  const hits = SL.searchSeedRange(500000, 510000, prepared, 2, 0, 20);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].seed, targetSeed);
  assert.equal(hits[0].seedAfter, SL.nextSeed(s2));
  assert.equal(hits[0].consumedSeeds, 3);
  assert.equal(hits[0].mismatches, 0);

  // 故意改错 1 项，验证 tolerance=1 仍能找回种子
  const badObs = obs.map((x, idx) => (idx === 0 ? { ...x, gains: x.gains.map((v, j) => (j === 2 ? (v ? 0 : 1) : v)) } : x));
  const prepBad = SL.prepareSolveSteps(badObs, gd, "诺克裘拉", { startLevel: 20, minStats: 2 });
  const hitsTol = SL.searchSeedRange(500000, 510000, prepBad, 2, 1, 20);
  assert.ok(hitsTol.some(h => h.seed === targetSeed && h.mismatches === 1));
});

test("forecastSeeds 正确顺延考试/跳过步并生成同级对比职业组", () => {
  const rows = SL.forecastSeeds(1320706839, gd, "迪托利希", {
    stepsCount: 5,
    startLevel: 27,
    defaultClass: "剑客",
    compareClasses: ["剑客", "恶棍", "平民"],
    stepOverrides: {
      1: { action: "exam" },
      2: { action: "level", cls: "恶棍" },
    },
    minStats: 2,
    weights: [2, 5, 1, 5, 3, 2, 2, 2, 1],
  });
  assert.equal(rows.length, 5);
  assert.equal(rows[0].lv, 27);
  assert.equal(rows[0].toLv, 28);
  assert.equal(rows[1].action, "exam");
  assert.equal(rows[1].lv, 28);
  assert.equal(rows[1].toLv, null);
  // 考试不升级，下一步仍从 Lv28 开始，且采用恶棍
  assert.equal(rows[2].lv, 28);
  assert.equal(rows[2].toLv, 29);
  assert.equal(rows[2].cls, "恶棍");
  // 之后延续恶棍职业
  assert.equal(rows[3].cls, "恶棍");
  assert.equal(rows[3].lv, 29);
  assert.equal(rows[3].seed, SL.advanceSeed(1320706839, 3));
  assert.ok(rows[0].groups.length >= 1);
});

test("estimateExpectedCandidates 随观星步数增加单调收敛", () => {
  const s0 = 1234567;
  const g0 = SL.calcEffectiveGrowth(gd, "诺克裘拉", "斗拳手", 20);
  const obs1 = [{ cls: "斗拳手", lv: 20, gains: SL.levelUp(s0, g0, 2).gains }];
  const obs5 = [];
  let cur = s0;
  for (let i = 0; i < 5; i++) {
    obs5.push({ cls: "斗拳手", lv: 20 + i, gains: SL.levelUp(cur, g0, 2).gains });
    cur = SL.nextSeed(cur);
  }
  const e1 = SL.estimateExpectedCandidates(obs1, gd, "诺克裘拉", { startLevel: 20 });
  const e5 = SL.estimateExpectedCandidates(obs5, gd, "诺克裘拉", { startLevel: 20 });
  assert.ok(e1.expectedCandidates > 100000);
  assert.ok(e5.expectedCandidates < 100);
});
