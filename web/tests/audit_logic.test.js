const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const AL = require("../js/core/audit_logic.js");

const ROOT = path.resolve(__dirname, "..", "..");
const AUDIT_CFG = JSON.parse(fs.readFileSync(path.join(ROOT, "config/growth_audit_config.json"), "utf8"));
const GROWTH_DATA = JSON.parse(fs.readFileSync(path.join(ROOT, "levelup/rng/growth_data.json"), "utf8"));

function makeSampleChar(overrides) {
  const base = {
    name: "测试角色",
    enName: "Test",
    tier: "P0",
    strengthTier: "S",
    weights: [2, 6, 1, 6, 4, 3, 2, 1, 1],
    targetLevel: 35,
    skipRule: { cap: 8, pct: 0.35, or: true },
    owned: ["剑客", "平民"],
    required: ["恶棍"],
    excluded: [],
    mount: null,
    personal: [45, 50, 20, 50, 45, 35, 25, 35, 35],
    join: {
      baseLevel: 1,
      dietrichJoinLevel: 1,
      startClass: "平民",
      mode: "early_manual",
      note: "",
      baseStats: [25, 10, 5, 10, 10, 6, 5, 8, 8],
    },
    now: {
      level: 20,
      curClass: "剑客",
      displayStats: [35, 22, 10, 22, 20, 14, 10, 15, 15],
      classBonus: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      boost: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      boostNote: "无",
      rawStats: [35, 22, 10, 22, 20, 14, 10, 15, 15],
    },
    past: {
      gap: {
        levels: 9,
        actual: [4, 5, 2, 5, 4, 3, 2, 3, 3],
        expected: [4.0, 4.5, 1.8, 4.5, 4.0, 3.1, 2.2, 3.1, 3.1],
        diff: [0, 0.5, 0.2, 0.5, 0, -0.1, -0.2, -0.1, -0.1],
        totalActual: 31,
        totalExpected: 30.3,
        totalDiff: 0.7,
      },
      recorded: {
        levels: 10,
        actual: [6, 7, 3, 7, 6, 5, 3, 4, 4],
        expected: [5.0, 5.5, 2.0, 6.0, 5.0, 3.5, 2.5, 3.5, 3.5],
        diff: [1.0, 1.5, 1.0, 1.0, 1.0, 1.5, 0.5, 0.5, 0.5],
        totalActual: 45,
        totalExpected: 36.5,
        totalDiff: 8.5,
      },
      total: {
        levels: 19,
        actual: [10, 12, 5, 12, 10, 8, 5, 7, 7],
        expected: [9.0, 10.0, 3.8, 10.5, 9.0, 6.6, 4.7, 6.6, 6.6],
        diff: [1.0, 2.0, 1.2, 1.5, 1.0, 1.4, 0.3, 0.4, 0.4],
        totalActual: 76,
        totalExpected: 66.8,
        totalDiff: 9.2,
      },
    },
    future: {
      seed: 12345678,
      baseClass: "剑客",
      levels: 40,
      classMod: GROWTH_DATA.classes["剑客"].mod,
      mountBonus: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      growth: [50, 55, 20, 60, 50, 35, 25, 35, 35],
      got: [20, 22, 8, 24, 20, 14, 10, 14, 14],
      exp: [20, 22, 8, 24, 20, 14, 10, 14, 14],
      diff: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      seg: Array(9).fill([5, 5, 5, 5]),
      totalGot: 146,
      totalExp: 146,
      totalDiff: 0,
    },
    floorRescues: [],
    fourRoutes: {
      totalRoutes: 4,
      canFuse: true,
      bestOtherRoutes: [{ route: "蕾达", auto: false, renown: 6, difficulty: "中" }],
    },
    goal: {
      intendedRole: "高速物理主 C",
      purpose: "高速输出",
      buildType: "phys_fast",
      coreStats: ["力", "速", "技"],
      secondaryStats: ["HP", "防", "魔"],
      pivotCandidates: ["剑客", "恶棍", "侍道"],
    },
    quickClasses: ["剑客", "恶棍", "侍道", "个人基础"],
  };
  return { ...base, ...(overrides || {}) };
}

test("growth_audit_config.json 包含全部 11 名迪线角色的入队元数据与培养目标", () => {
  const names = Object.keys(AUDIT_CFG.joinMeta);
  assert.equal(names.length, 11);
  for (const n of names) {
    assert.ok(AUDIT_CFG.charGoals[n], `缺少 ${n} 的 charGoals`);
    assert.ok(AUDIT_CFG.charGoals[n].coreStats.length >= 2, `${n} 至少需 2 项 coreStats`);
  }
  assert.ok(AUDIT_CFG.fusionRules.mechanism.includes("最高值"));
});

test("computeCharFullAudit 支持实时切换「全盘口径 vs 纯手操口径」与「未来基准职业 + 坐骑×2」", () => {
  const ioLike = makeSampleChar({
    name: "伊欧",
    mount: {
      id: "RID_ロシナン",
      name: "罗西南",
      bondLevel: 4,
      growthBonus: [0, 5, 0, 10, 5, 5, 0, 0, 0],
      chariotBonus: [0, 10, 0, 20, 10, 10, 0, 0, 0],
    },
    goal: {
      intendedRole: "骑兵/战车主力",
      buildType: "phys_cav",
      coreStats: ["力", "速", "技"],
      secondaryStats: ["防", "HP", "魔防"],
      pivotCandidates: ["轻骑兵", "战车兵", "铁甲骑兵"],
    },
  });

  const auditRoot = { statBoosters: AUDIT_CFG.statBoosters, mountedClasses: ["轻骑兵", "战车兵", "铁甲骑兵"] };
  const fullGap = AL.computeCharFullAudit(ioLike, { includeGap: true, futureClass: "战车兵" }, auditRoot, GROWTH_DATA.classes);
  const recOnly = AL.computeCharFullAudit(ioLike, { includeGap: false, futureClass: "战车兵" }, auditRoot, GROWTH_DATA.classes);
  const personalOnly = AL.computeCharFullAudit(ioLike, { includeGap: true, futureClass: "个人基础" }, auditRoot, GROWTH_DATA.classes);

  assert.equal(fullGap.pastLevels, 19);
  assert.equal(recOnly.pastLevels, 10);
  assert.equal(fullGap.totalLevels, 59);
  assert.equal(recOnly.totalLevels, 50);
  assert.equal(fullGap.mountApplied, true, "战车兵应自动启用罗西南×2坐骑成长");
  assert.equal(personalOnly.mountApplied, false, "个人基础不应叠加坐骑成长");
  // 战车兵速度坐骑×2 = +20%，显著高于个人基础
  const spdChariot = fullGap.rows.find(r => r.stat === "速");
  const spdBase = personalOnly.rows.find(r => r.stat === "速");
  assert.equal(spdChariot.mountBonus, 20);
  assert.equal(spdBase.mountBonus, 0);
});

test("diagnoseCharacter 准确区分：独占主角 / 偏科推荐互补合成 / 全亏预警建议换线 / 天选核心", () => {
  const auditRoot = { statBoosters: AUDIT_CFG.statBoosters };

  // 1) 偏科高总点（类似伊欧：力 -5，技/防/魅大爆）-> 推荐多线互补合成 + 定位重构
  const skewed = makeSampleChar({
    name: "伊欧测试",
    goal: {
      intendedRole: "骑兵主力",
      buildType: "phys_cav",
      coreStats: ["力", "速", "技"],
      secondaryStats: ["防", "HP", "魔防"],
      pivotCandidates: ["轻骑兵", "战车兵", "铁甲骑兵"],
    },
    past: {
      gap: { levels: 0, actual: Array(9).fill(0), expected: Array(9).fill(0), diff: Array(9).fill(0), totalActual: 0, totalExpected: 0, totalDiff: 0 },
      recorded: { levels: 10, actual: [8, 2, 2, 6, 9, 8, 6, 7, 9], expected: [5, 7, 2, 5, 4, 4, 3, 4, 4], diff: [3, -5, 0, 1, 5, 4, 3, 3, 5], totalActual: 57, totalExpected: 38, totalDiff: 19 },
      total: { levels: 10, actual: [8, 2, 2, 6, 9, 8, 6, 7, 9], expected: [5, 7, 2, 5, 4, 4, 3, 4, 4], diff: [3, -5, 0, 1, 5, 4, 3, 3, 5], totalActual: 57, totalExpected: 38, totalDiff: 19 },
    },
    future: {
      seed: null,
      baseClass: "轻骑兵",
      levels: 40,
      classMod: Array(9).fill(0),
      mountBonus: Array(9).fill(0),
      growth: [50, 50, 20, 50, 50, 40, 30, 40, 40],
      got: [20, 20, 8, 20, 20, 16, 12, 16, 16],
      exp: [20, 20, 8, 20, 20, 16, 12, 16, 16],
      diff: Array(9).fill(0),
      seg: Array(9).fill([5, 5, 5, 5]),
      totalGot: 148,
      totalExp: 148,
      totalDiff: 0,
    },
  });
  const resSkewed = AL.computeCharFullAudit(skewed, { includeGap: true }, auditRoot, GROWTH_DATA.classes);
  assert.equal(resSkewed.diagnosis.cultivation.code, "pivot");
  assert.equal(resSkewed.diagnosis.fusion.code, "complement");
  assert.equal(resSkewed.diagnosis.roleShift.changed, true);
  assert.ok(resSkewed.diagnosis.pivotAdvice.boosters.some(b => b.item === "力量水滴"));

  // 2) 全周期偏亏 + 速度崩盘（类似诺克裘拉）-> 止损预警 + 建议换线重练 + 定位崩盘
  const collapsed = makeSampleChar({
    name: "诺克测试",
    goal: {
      intendedRole: "早来回避拳",
      buildType: "avoid_brawler",
      coreStats: ["速", "力", "HP"],
      secondaryStats: ["技", "防", "幸"],
      pivotCandidates: ["斗拳手", "重装步兵", "勇士"],
    },
    past: {
      gap: { levels: 13, actual: [6, 5, 2, 3, 4, 8, 2, 3, 2], expected: [7, 7, 2, 8, 5, 5, 3, 5, 4], diff: [-1, -2, 0, -5, -1, 3, -1, -2, -2], totalActual: 35, totalExpected: 46, totalDiff: -11 },
      recorded: { levels: 1, actual: [0, 0, 0, 0, 0, 1, 0, 0, 0], expected: [0.5, 0.5, 0.2, 0.5, 0.4, 0.4, 0.2, 0.4, 0.3], diff: [-0.5, -0.5, -0.2, -0.5, -0.4, 0.6, -0.2, -0.4, -0.3], totalActual: 1, totalExpected: 3.4, totalDiff: -2.4 },
      total: { levels: 14, actual: [6, 5, 2, 3, 4, 9, 2, 3, 2], expected: [7.5, 7.5, 2.2, 8.5, 5.4, 5.4, 3.2, 5.4, 4.3], diff: [-1.5, -2.5, -0.2, -5.5, -1.4, 3.6, -1.2, -2.4, -2.3], totalActual: 36, totalExpected: 49.4, totalDiff: -13.4 },
    },
    future: {
      seed: null,
      baseClass: "斗拳手",
      levels: 40,
      classMod: Array(9).fill(0),
      mountBonus: Array(9).fill(0),
      growth: [50, 45, 20, 45, 40, 40, 20, 35, 30],
      got: [20, 18, 8, 18, 16, 16, 8, 14, 12],
      exp: [20, 18, 8, 18, 16, 16, 8, 14, 12],
      diff: Array(9).fill(0),
      seg: Array(9).fill([5, 4, 2, 4]),
      totalGot: 130,
      totalExp: 130,
      totalDiff: 0,
    },
  });
  const resCol = AL.computeCharFullAudit(collapsed, { includeGap: true }, auditRoot, GROWTH_DATA.classes);
  assert.equal(resCol.diagnosis.cultivation.code, "warn");
  assert.equal(resCol.diagnosis.fusion.code, "redo_other");
  assert.equal(resCol.diagnosis.roleShift.code, "collapse");

  // 3) 独占主角（canFuse: false）-> exclusive
  const lord = makeSampleChar({
    name: "迪托利希测试",
    fourRoutes: { totalRoutes: 1, canFuse: false, bestOtherRoutes: [] },
  });
  const resLord = AL.computeCharFullAudit(lord, { includeGap: true }, auditRoot, GROWTH_DATA.classes);
  assert.equal(resLord.diagnosis.fusion.code, "exclusive");
  assert.equal(AL.matchesAuditFilter(resCol, "warn"), true);
  assert.equal(AL.matchesAuditFilter(resSkewed, "fusion"), true);

  // 4) 高魔低速 magic_support 必须严格校验真实魔法表：乌尔坦德无远程圣疗严禁推「远距大奶/超远圣疗」
  const urtandLike = makeSampleChar({
    name: "乌尔坦德测试",
    magicProfile: { spells: ["火焰", "火山爆焰", "圣疗", "天使", "魔法护盾", "辉光"], hasRemoteHeal: false, hasPhysic: false, hasFortify: false },
    goal: {
      intendedRole: "省资源 P2 近身工具奶",
      buildType: "magic_support",
      coreStats: ["魔", "魔防", "速"],
      secondaryStats: ["HP", "技", "幸"],
      pivotCandidates: ["诅咒师", "牧师", "萨满巫师", "先知"],
    },
    past: {
      gap: { levels: 0, actual: Array(9).fill(0), expected: Array(9).fill(0), diff: Array(9).fill(0), totalActual: 0, totalExpected: 0, totalDiff: 0 },
      recorded: { levels: 4, actual: [3, 1, 2, 2, 3, 2, 0, 0, 0], expected: [2, 1, 1.2, 1.4, 1.8, 1.2, 1.2, 1.2, 1], diff: [1, 0, 0.8, 0.6, 1.2, 0.8, -1.2, -1.2, -1], totalActual: 13, totalExpected: 12, totalDiff: 1 },
      total: { levels: 4, actual: [3, 1, 2, 2, 3, 2, 0, 0, 0], expected: [2, 1, 1.2, 1.4, 1.8, 1.2, 1.2, 1.2, 1], diff: [1, 0, 0.8, 0.6, 1.2, 0.8, -1.2, -1.2, -1], totalActual: 13, totalExpected: 12, totalDiff: 1 },
    },
    future: {
      seed: null,
      baseClass: "诅咒师",
      levels: 40,
      classMod: Array(9).fill(0),
      mountBonus: Array(9).fill(0),
      growth: [45, 30, 45, 40, 45, 30, 45, 35, 30],
      got: [24, 8, 25, 10, 22, 11, 25, 14, 8],
      exp: [18, 12, 18, 16, 18, 12, 18, 14, 12],
      diff: [6, -4, 7, -6, 4, -1, 7, 0, -4],
      seg: Array(9).fill([4, 4, 4, 4]),
      totalGot: 147,
      totalExp: 138,
      totalDiff: 9,
    },
  });
  const resNoRemote = AL.computeCharFullAudit(urtandLike, { includeGap: true }, auditRoot, GROWTH_DATA.classes);
  const txtNoRemote = `${resNoRemote.diagnosis.roleShift.label} ${resNoRemote.diagnosis.roleShift.recommendedRole} ${resNoRemote.diagnosis.roleShift.detail}`;
  assert.ok(txtNoRemote.includes("没有远程圣疗") || txtNoRemote.includes("无远程奶"), "无远程圣疗角色应明确提示无远程奶");
  assert.ok(!txtNoRemote.includes("远距大奶") && !txtNoRemote.includes("超远圣疗"), "严禁对乌尔坦德推荐远距大奶/超远圣疗");

  const withRemote = { ...urtandLike, magicProfile: { spells: ["圣疗", "远程圣疗"], hasRemoteHeal: true, hasPhysic: true, hasFortify: false } };
  const resWithRemote = AL.computeCharFullAudit(withRemote, { includeGap: true }, auditRoot, GROWTH_DATA.classes);
  assert.ok(resWithRemote.diagnosis.roleShift.recommendedRole.includes("远程圣疗"));
});

test("TDD: resolveFutureMountBonus 严格校验坐骑类型匹配且迪线第1部非伊欧无马匹加成", () => {
  const ioMount = {
    id: "RID_ロシナン",
    name: "罗西南",
    type: "马",
    level: 5,
    growthBonus: [5, 0, 0, 5, 5, 10, 5, 0, 0],
    chariotBonus: [10, 0, 0, 10, 10, 20, 10, 0, 0],
  };
  const ioChar = makeSampleChar({ name: "伊欧", mount: ioMount });
  const nutChar = makeSampleChar({ name: "努蒂奴", mount: null });
  const mountedSet = new Set(["飞鸵兵", "轻骑兵", "战车兵", "骑甲鸵兵", "天翼兵", "驭龙兵", "荣光骑士", "森林骑士", "铁甲骑兵"]);

  // 伊欧（马：罗西南）：战车兵 ×2、轻骑兵/森林骑士 ×1；但飞鸵兵/天翼兵不是马，严禁错误叠加罗西南！
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "战车兵", mountedSet, GROWTH_DATA.classes), [10, 0, 0, 10, 10, 20, 10, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "轻骑兵", mountedSet, GROWTH_DATA.classes), [5, 0, 0, 5, 5, 10, 5, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "森林骑士", mountedSet, GROWTH_DATA.classes), [5, 0, 0, 5, 5, 10, 5, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "飞鸵兵", mountedSet, GROWTH_DATA.classes), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "天翼兵", mountedSet, GROWTH_DATA.classes), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(ioChar, "恶棍", mountedSet, GROWTH_DATA.classes), [0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // 努蒂奴（迪线第 1 部无野生马，mount=null）：战车兵 / 轻骑兵均 0 坐骑成长加成
  assert.deepEqual(AL.resolveFutureMountBonus(nutChar, "战车兵", mountedSet, GROWTH_DATA.classes), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(AL.resolveFutureMountBonus(nutChar, "轻骑兵", mountedSet, GROWTH_DATA.classes), [0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // computeCharFullAudit 切换伊欧至飞鸵兵时 mountApplied 必须为 false
  const auditRoot = { mountedClasses: [...mountedSet] };
  const ioOstrich = AL.computeCharFullAudit(ioChar, { futureClass: "飞鸵兵", forceRecompute: true }, auditRoot, GROWTH_DATA.classes);
  assert.equal(ioOstrich.mountApplied, false, "伊欧切非马类骑乘职（飞鸵兵）不得应用马坐骑加成");
  const ioChariot = AL.computeCharFullAudit(ioChar, { futureClass: "战车兵", forceRecompute: true }, auditRoot, GROWTH_DATA.classes);
  assert.equal(ioChariot.mountApplied, true, "伊欧切战车兵应应用罗西南×2 加成");
});

