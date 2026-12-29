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

test("非阵容角色支持每条观星独立切换职业与坐骑（含战车×2/飞马/欧鲁尼乌斯）并精确反推种子", () => {
  const targetSeed = 812345;
  const s1 = SL.nextSeed(targetSeed);
  const gChariot = SL.calcEffectiveGrowth(gd, "蕾达", "战车兵", 25, "RID_ロシナン", 4);
  const gPeg = SL.calcEffectiveGrowth(gd, "蕾达", "天翼兵", 25, "RID_ダークペガサス", 5);
  const gOst = SL.calcEffectiveGrowth(gd, "蕾达", "飞鸵兵", 26, "RID_赤羽のメガニウス", 5);

  const obs = [
    { cls: "战车兵", lv: 25, mountId: "RID_ロシナン", mountLevel: 4, gains: SL.levelUp(targetSeed, gChariot, 2).gains },
    { cls: "天翼兵", lv: 25, mountId: "RID_ダークペガサス", mountLevel: 5, sameSeedAsPrev: true, gains: SL.levelUp(targetSeed, gPeg, 2).gains },
    { cls: "飞鸵兵", lv: 26, mountId: "RID_赤羽のメガニウス", mountLevel: 5, gains: SL.levelUp(s1, gOst, 2).gains },
  ];

  const prepared = SL.prepareSolveSteps(obs, gd, "蕾达", { startLevel: 25, minStats: 2 });
  assert.deepEqual(prepared[0].growths, gChariot);
  assert.deepEqual(prepared[1].growths, gPeg);
  assert.deepEqual(prepared[2].growths, gOst);

  const hits = SL.searchSeedRange(810000, 815000, prepared, 2, 0, 10);
  assert.ok(hits.some(h => h.seed === targetSeed && h.mismatches === 0));
});

test("checkMountCompatibility 与 forecastSeeds 支持按坐骑类别 mountByType 及单步覆盖", () => {
  const cMatch = SL.checkMountCompatibility(gd, "战车兵", "RID_ロシナン", 4);
  assert.equal(cMatch.status, "matched");
  assert.equal(cMatch.mountX, 2);
  assert.match(cMatch.bonusText, /HP\+10%/);

  const cMis = SL.checkMountCompatibility(gd, "天翼兵", "RID_ロシナン", 4);
  assert.equal(cMis.status, "mismatch");
  assert.equal(cMis.reqType, "飞马");

  const cFoot = SL.checkMountCompatibility(gd, "剑客", "RID_ロシナン", 4);
  assert.equal(cFoot.status, "foot");

  const rows = SL.forecastSeeds(325626779, gd, "蕾达", {
    stepsCount: 3,
    startLevel: 25,
    defaultClass: "战车兵",
    compareClasses: ["战车兵", "天翼兵", "战象兵"],
    mountByType: {
      马: { id: "RID_ロシナン", level: 4 },
      飞马: { id: "RID_ダークペガサス", level: 5 },
      战象: { id: "RID_ダグザンゾウ", level: 5 },
    },
    stepOverrides: {
      1: { cls: "天翼兵", mountId: "RID_ファルコン", mountLevel: 5 },
    },
  });
  assert.equal(rows[0].mountId, "RID_ロシナン");
  assert.equal(rows[0].mountCompat.status, "matched");
  assert.equal(rows[1].cls, "天翼兵");
  assert.equal(rows[1].mountId, "RID_ファルコン");
  assert.equal(rows[1].mountLevel, 5);
});

test("filterStargazeChars、groupClassesForPicker、groupMountsForPicker 与 resolveCompareClasses 保证阵容内优先且覆盖全图鉴", () => {
  const charMeta = {
    迪托利希: { inRoster: true, hasSeed: true, strengthTier: "S", enName: "Dietrich" },
    伊修玛尔: { inRoster: false, hasSeed: false, strengthTier: "SS", alias: "救世主", enName: "Eshmel" },
    蕾达: { inRoster: false, hasSeed: false, strengthTier: "SS", enName: "Leda" },
    安娜: { inRoster: false, hasSeed: false, strengthTier: "", enName: "" },
  };
  const allRes = SL.filterStargazeChars(Object.keys(charMeta), charMeta, "");
  assert.deepEqual(allRes.roster.map(x => x.name), ["迪托利希"]);
  assert.equal(allRes.others.length, 3);
  assert.equal(allRes.others[0].strengthTier, "SS");

  const aliasHit = SL.filterStargazeChars(Object.keys(charMeta), charMeta, "救世主");
  assert.equal(aliasHit.totalMatched, 1);
  assert.equal(aliasHit.others[0].name, "伊修玛尔");

  const classMeta = {
    平民: { tier: "基础", mount: "", mountX: 1, dismounted: false },
    剑客: { tier: "中级", mount: "", mountX: 1, dismounted: false },
    战车兵: { tier: "中级", mount: "马", mountX: 2, dismounted: false },
    天翼兵: { tier: "中级", mount: "飞马", mountX: 1, dismounted: false },
    圣天翼兵: { tier: "最上级", mount: "飞马", mountX: 1, dismounted: false },
    "战车兵（下马）": { tier: "下马", mount: "", mountX: 1, dismounted: true },
  };
  const clsGroups = SL.groupClassesForPicker(Object.keys(classMeta), classMeta, ["剑客", "平民"]);
  assert.equal(clsGroups[0].key, "owned");
  assert.deepEqual(clsGroups[0].items.map(x => x.name), ["剑客", "平民"]);
  assert.ok(clsGroups.some(g => g.key === "下马"));

  const mGroups = SL.groupMountsForPicker(gd.mounts, "飞马", [{ id: "RID_ロシナン", name: "罗西南", type: "马", bondLevel: 4, owner: "伊欧" }]);
  assert.equal(mGroups[0].key, "roster");
  assert.equal(mGroups[0].items[0].name, "罗西南");
  assert.equal(mGroups[1].key, "match:飞马");
  assert.ok(mGroups[1].items.every(x => x.type === "飞马"));

  const mountedPool = SL.resolveCompareClasses("mounted", Object.keys(classMeta), classMeta, ["平民"], "剑客", []);
  assert.ok(mountedPool.includes("战车兵") && mountedPool.includes("天翼兵") && mountedPool.includes("圣天翼兵"));
  const allPool = SL.resolveCompareClasses("all", Object.keys(classMeta), classMeta, ["平民"], "剑客", []);
  assert.equal(allPool.length, Object.keys(classMeta).length);
});

test("computeLongOutlook 与 Python longview.json 全员 11 人逐位一致，且杨界牧师力成长为 30%（个人 35% - 5%）", () => {
  const lvPath = path.join(__dirname, "..", "..", "levelup", "rng", "longview.json");
  const longMap = JSON.parse(fs.readFileSync(lvPath, "utf8"));
  const names = Object.keys(longMap);
  assert.ok(names.length >= 11);

  for (const name of names) {
    const py = longMap[name];
    const js = SL.computeLongOutlook({
      seed: py.seed,
      level: py.level,
      target: py.target,
      baseClass: py.baseClass,
      personal: py.personal,
      classMod: py.classMod,
      weights: py.w,
      skipRule: py.skipRule,
    });
    assert.deepEqual(js.growth, py.growth, `${name} growth 应一致`);
    assert.equal(js.got, py.got, `${name} got 应一致`);
    assert.equal(js.exp, py.exp, `${name} exp 应一致`);
    assert.equal(js.wrec, py.wrec, `${name} wrec 应一致`);
    assert.equal(js.wcur[js.wrec].sc, py.wcur[py.wrec].sc, `${name} 建议跳后加权分应一致`);
    assert.deepEqual(js.stats.map(s => s.got), py.stats.map(s => s.got), `${name} 逐项不跳点数应一致`);
  }

  // 验证杨界真实成长率：shot_1228 当前为重装步兵（个人力 35% + 重装 +10% = 45%）；切个人基础为 35%，切牧师为 30%
  const yk = longMap["杨界"];
  assert.equal(yk.baseClass, "重装步兵");
  assert.equal(yk.stats[1].k, "力");
  assert.equal(yk.stats[1].personal, 35);
  assert.equal(yk.stats[1].classMod, 10);
  assert.equal(yk.stats[1].rate, 45);

  const ykPersonal = SL.computeLongOutlook({
    seed: yk.seed, level: yk.level, target: yk.target,
    baseClass: "个人基础", personal: yk.personal, classMod: [0,0,0,0,0,0,0,0,0],
    weights: yk.w, skipRule: yk.skipRule,
  });
  assert.equal(ykPersonal.stats[1].rate, 35);

  const ykPriest = SL.computeLongOutlook({
    seed: yk.seed, level: yk.level, target: yk.target,
    baseClass: "牧师", personal: yk.personal, classMod: gd.classes["牧师"].mod,
    weights: yk.w, skipRule: yk.skipRule,
  });
  assert.equal(ykPriest.stats[1].rate, 30);
});

test("TDD: 迪线第1部无野生马（仅伊欧自带罗西南为例外，第3部救世篇解锁）坐骑可用性与快捷选配逻辑", () => {
  const rulesP1 = {
    currentRoute: "dietrich",
    currentPart: 1,
    part1WildMountsAvailable: false,
    wildHorseUnlockPart: 3,
    part1DietrichExceptions: { 伊欧: ["RID_ロシナン"] },
  };
  const rosterMounts = [{ id: "RID_ロシナン", name: "罗西南", type: "马", bondLevel: 5, owner: "伊欧", ownerExclusive: true }];

  // 1) classifyMountAvailability：逐坐骑逐角色判定
  const ioRoci = SL.classifyMountAvailability("RID_ロシナン", gd.mounts["RID_ロシナン"], { charName: "伊欧", routeMountRules: rulesP1 });
  assert.equal(ioRoci.available, true);
  assert.equal(ioRoci.scope, "part1_personal");

  const nutRoci = SL.classifyMountAvailability("RID_ロシナン", gd.mounts["RID_ロシナン"], { charName: "努蒂奴", routeMountRules: rulesP1 });
  assert.equal(nutRoci.available, false);
  assert.equal(nutRoci.scope, "other_owner");
  assert.match(nutRoci.label, /伊欧/);

  for (const mid of ["RID_馬", "RID_汗血馬", "RID_ユニコーン", "RID_黒馬"]) {
    const res = SL.classifyMountAvailability(mid, gd.mounts[mid], { charName: "努蒂奴", routeMountRules: rulesP1 });
    assert.equal(res.available, false, `${mid} 在迪线第1部必须不可用`);
    assert.equal(res.scope, "part3_or_kai");
    assert.match(res.label, /第3部.*无马|迪线第1部无马/);
  }

  const defHorse = SL.classifyMountAvailability("RID_デフォルト騎馬", gd.mounts["RID_デフォルト騎馬"], { charName: "努蒂奴", routeMountRules: rulesP1 });
  assert.equal(defHorse.available, true);
  assert.equal(defHorse.scope, "default");

  // 切到第 3 部救世篇后，野生马/汗血马全部开放
  const rulesP3 = { ...rulesP1, currentPart: 3, part1WildMountsAvailable: true };
  const nutP3 = SL.classifyMountAvailability("RID_汗血馬", gd.mounts["RID_汗血馬"], { charName: "努蒂奴", routeMountRules: rulesP3 });
  assert.equal(nutP3.available, true);

  // 2) selectQuickMountsForChar：伊欧在战车兵只推罗西南，不误推野生马/汗血马；努蒂奴/奇洛伊卡在战车兵零野生马快捷按钮并给出明确无马说明
  const qIo = SL.selectQuickMountsForChar(gd.mounts, "马", { charName: "伊欧", rosterMounts, routeMountRules: rulesP1 });
  assert.deepEqual(qIo.buttons.map(b => b.id), ["RID_ロシナン"]);
  assert.equal(qIo.unavailableNotice, "");

  const qNut = SL.selectQuickMountsForChar(gd.mounts, "马", { charName: "努蒂奴", rosterMounts, routeMountRules: rulesP1 });
  assert.deepEqual(qNut.buttons, [], "迪线第1部努蒂奴不得推荐野生马/汗血马/伊欧罗西南作为第1部快捷坐骑");
  assert.match(qNut.unavailableNotice, /迪线第1部无马/);
  assert.match(qNut.unavailableNotice, /伊欧/);
  assert.match(qNut.unavailableNotice, /第3部/);

  // 第 3 部模式下，努蒂奴选马类职业正常显示野生马/汗血马快捷选项
  const qNutP3 = SL.selectQuickMountsForChar(gd.mounts, "马", { charName: "努蒂奴", rosterMounts, routeMountRules: rulesP3 });
  assert.ok(qNutP3.buttons.some(b => b.id === "RID_馬" || b.id === "RID_汗血馬"));

  // 3) groupMountsForPicker：带 charName + routeMountRules 时，野生马标为第3部/凯伊篇限定，且为非伊欧角色区分伊欧专属
  const gNut = SL.groupMountsForPicker(gd.mounts, "马", rosterMounts, { charName: "努蒂奴", routeMountRules: rulesP1 });
  const matchGrp = gNut.find(g => g.key === "match:马");
  assert.ok(matchGrp, "仍应保留马类下拉分组以供第3部模拟");
  assert.match(matchGrp.label, /第3部|迪线第1部无马/);
  const bonusHorses = matchGrp.items.filter(it => it.hasBonus);
  assert.ok(bonusHorses.length >= 4);
  assert.ok(bonusHorses.every(it => it.part1Available === false));
  const defHorseItem = matchGrp.items.find(it => it.id === "RID_デフォルト騎馬");
  assert.ok(defHorseItem && defHorseItem.part1Available === true, "默认马（0 加成）第1部仍可作为基础坐骑使用");
});


