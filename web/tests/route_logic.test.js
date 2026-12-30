const test = require("node:test");
const assert = require("node:assert/strict");
const U = require("../js/core/utils.js");
const RL = require("../js/core/route_logic.js");

const SAMPLE_CHAR = {
  name: "迪托利希",
  level: 23,
  curClass: "剑客",
  stats: [37, 25, 17, 26, 29, 16, 6, 21, 25],
  weights: [3, 5, 1, 5, 5, 3, 2, 2, 1],
  owned: ["剑客", "斗士", "士兵", "平民"],
  skills: { 剑术: "B+" },
  str0: 24,
  planFrom: 23,
  steps: [
    {
      key: "1", src: "plan", exam: true, cls: "恶棍", roll: 12.5, pct: 100,
      train: ["斧术 D→C"], trainOk: true, trainLv: 23,
      opts: [{ classes: ["剑客"], owned: [true], gains: ["力"], cnt: 1, score: 5 }],
    },
    {
      key: "2", src: "plan", exam: false, cls: "恶棍", frm: 23,
      gains: ["力", "速", "技"], cnt: 3, score: 15, eq: ["恶棍", "剑客"],
      opts: [
        { classes: ["恶棍", "剑客"], owned: [true, true], gains: ["力", "速", "技"], cnt: 3, score: 15 },
        { classes: ["斗士"], owned: [true], gains: ["HP", "力", "速"], cnt: 3, score: 13 },
      ],
    },
  ],
};

test("walk tracks exam acquisition, level progression, and done states", () => {
  const w = RL.walk(SAMPLE_CHAR, {}, {});
  assert.equal(w.endLevel, 24);
  assert.equal(w.rows.length, 2);
  assert.equal(w.rows[0].r.exam, true);
  assert.equal(w.rows[0].fail, false);
  assert.equal(w.rows[1].missing, undefined);
  assert.equal(RL.eqName(w.rows[1]), "恶棍 / 剑客");
  // 跨阶级（中级+初级+基础）所有成长相同的已有职业都应完整列出（如努蒂奴 重装步兵 / 飞鸵兵 / 平民）
  const crossTierRow = {
    choice: "重装步兵",
    ownedBefore: ["重装步兵", "飞鸵兵", "平民"],
    s: { cls: "重装步兵", eq: ["重装步兵", "飞鸵兵", "平民"] },
    r: { exam: false, classes: ["重装步兵", "飞鸵兵", "平民", "斗士"], owned: [true, true, true, false] },
  };
  assert.equal(RL.eqName(crossTierRow), "重装步兵 / 飞鸵兵 / 平民");
  const manualPickRow = {
    choice: "飞鸵兵",
    ownedBefore: ["重装步兵", "飞鸵兵", "平民"],
    s: { cls: "重装步兵", eq: ["重装步兵"] },
    r: { exam: false, classes: ["重装步兵", "飞鸵兵", "平民", "斗士"], owned: [true, true, true, false] },
  };
  assert.equal(RL.eqName(manualPickRow), "飞鸵兵 / 重装步兵 / 平民");
});

test("walk flags missing class when exam fails via user-entered low chance", () => {
  const prog = { "dietrich-1": { chance: 10 } }; // roll 12.5 >= 10 -> fail
  const w = RL.walk(SAMPLE_CHAR, prog, {});
  assert.equal(w.rows[0].fail, true);
  assert.equal(w.rows[1].missing, true);
});

test("remain adds +3 physique bonus when strength crosses multiple of 5", () => {
  const w = RL.walk(SAMPLE_CHAR, {}, {});
  const rm = RL.remain(SAMPLE_CHAR, w);
  // str0=24, gains 力+1 -> 25 (crosses multiple of 5 => +3)
  assert.equal(rm.cnt, 3);
  assert.equal(rm.tg, 3);
  assert.equal(rm.sc, 18);
  assert.equal(rm.lv, 1);
});

test("compactRouteSegments merges consecutive level-ups of same class", () => {
  const segs = RL.compactRouteSegments([
    { lv: 23, cls: "剑客", score: 12 },
    { lv: 24, cls: "剑客", score: 15 },
    { lv: 25, exam: "恶棍" },
    { lv: 25, cls: "恶棍", score: 18 },
  ]);
  assert.deepEqual(segs, [
    { kind: "up", cls: "剑客", from: 23, to: 25, sc: 27 },
    { kind: "exam", lv: 25, exam: "恶棍" },
    { kind: "up", cls: "恶棍", from: 25, to: 26, sc: 18 },
  ]);
});

test("stepName includes training reminder when trainOk is true", () => {
  assert.match(RL.stepName(SAMPLE_CHAR.steps[0]), /Lv23 考前练好 斧术 D→C/);
  assert.equal(RL.stepName({ exam: true, cls: "" }), "跳过");
});

test("buildSheetValues outputs rectangular table rows", () => {
  const routeData = { stats: U.DEFAULT_STATS, skills: ["剑术"], chars: [SAMPLE_CHAR] };
  const vals = RL.buildSheetValues(routeData, {}, {}, "2026-11-26");
  const widths = new Set(vals.map(r => r.length));
  assert.equal(widths.size, 1);
  assert.ok(vals.length >= 6);
});

test("examVerdict enforces strict roll < chance boundary", () => {
  const step = SAMPLE_CHAR.steps[0]; // roll = 12.5
  assert.equal(RL.examVerdict(SAMPLE_CHAR, step, { "dietrich-1": { chance: 12.5 } }).pass, false);
  assert.equal(RL.examVerdict(SAMPLE_CHAR, step, { "dietrich-1": { chance: 12.51 } }).pass, true);
  assert.equal(RL.examVerdict(SAMPLE_CHAR, step, {}).pass, null);
});

test("walk auto-marks steps done when character level advances in infoMap", () => {
  const w = RL.walk(SAMPLE_CHAR, {}, { dietrich: { level: 24 } });
  assert.equal(w.rows[0].done, true);
  assert.equal(w.rows[1].done, true);
  assert.equal(w.cur, "恶棍");
});

test("findDecisions detects tied score options with different stat gains", () => {
  const c = {
    ...SAMPLE_CHAR,
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "剑客", frm: 23,
        gains: ["力", "速"], cnt: 2, score: 10,
        opts: [
          { classes: ["剑客"], owned: [true], gains: ["力", "速"], cnt: 2, score: 10 },
          { classes: ["斗士"], owned: [true], gains: ["力", "技"], cnt: 2, score: 10 },
        ],
      },
    ],
  };
  const decs = RL.findDecisions([c], {}, {}, "");
  assert.equal(decs.length, 1);
  assert.equal(decs[0].kind, "加权分一样，加点不同");
});

test("skipLevelsFor maps seed skip indices to exact character levels", () => {
  assert.deepEqual(RL.skipLevelsFor(20, 2, [0, 3]), [20, 22]);
});

test("resolveRoutePick, summarizeRoutePicks and formatRoutePicksExport track user, default, and pending states", () => {
  const proposals = [
    {
      name: "努蒂奴",
      tier: "P2",
      status: "pending",
      defaultPick: null,
      options: [
        { id: "new_best", title: "Lv16 考重装步兵", net: 253.0, diffVsBaseline: { net: 11.0, statDiffText: "HP+1、力+1、防+3" } },
        { id: "safe_fallback", title: "Lv18 考重装步兵", net: 248.0, diffVsBaseline: { net: 6.0, statDiffText: "防+2" } },
      ],
    },
    {
      name: "伊欧",
      tier: "P0",
      status: "confirmed_default",
      defaultPick: "new_best",
      options: [
        { id: "new_best", title: "Lv23 考飞鸵兵", net: 230.2, diffVsBaseline: { net: 23.8, statDiffText: "HP+2、速+1" } },
      ],
    },
  ];
  const s0 = RL.summarizeRoutePicks(proposals, {});
  assert.equal(s0.pending, 1);
  assert.equal(s0.defaultConfirmed, 1);
  assert.equal(s0.confirmed, 1);

  const picks = { "努蒂奴": { optionId: "safe_fallback", note: "先稳过", at: "2026-11-26T23:00:00Z" } };
  const r = RL.resolveRoutePick(proposals[0], picks);
  assert.equal(r.source, "user");
  assert.equal(r.optionId, "safe_fallback");
  assert.equal(r.note, "先稳过");

  const s1 = RL.summarizeRoutePicks(proposals, picks);
  assert.equal(s1.pending, 0);
  assert.equal(s1.userPicked, 1);
  const txt = RL.formatRoutePicksExport(proposals, picks);
  assert.match(txt, /努蒂奴 \[P2\]（网页已选）：Lv18 考重装步兵/);
  assert.match(txt, /备注：先稳过/);
});

test("summarizeNextActions sorts by P0→P1→P2 and extracts next exam, switch, skip, and train steps", () => {
  const chars = [
    {
      name: "努蒂奴",
      tier: "P2",
      strengthTier: "B",
      level: 16,
      curClass: "弓手",
      owned: ["弓手"],
      planFrom: 16,
      trainPlan: [],
      steps: [
        { key: "1", src: "plan", exam: false, cls: "弓手", frm: 16, gains: ["力"], cnt: 1, score: 5, opts: [] },
        { key: "2", src: "plan", exam: true, cls: "", roll: 50, opts: [] },
      ],
    },
    {
      name: "伊欧",
      tier: "P1",
      strengthTier: "B",
      level: 23,
      curClass: "轻骑兵",
      owned: ["轻骑兵", "剑客"],
      planFrom: 23,
      trainPlan: [],
      steps: [
        { key: "1", src: "plan", exam: false, cls: "剑客", frm: 23, gains: ["速"], cnt: 1, score: 5, opts: [] },
      ],
    },
    {
      ...SAMPLE_CHAR,
      tier: "P0",
      strengthTier: "S",
      trainPlan: [{ key: "1", lv: 23, cls: "恶棍", train: ["斧术 D→C"], ranks: 2 }],
    },
  ];
  const rows = RL.summarizeNextActions(chars, {}, {});
  assert.deepEqual(rows.map(r => r.name), ["迪托利希", "伊欧", "努蒂奴"]);
  assert.deepEqual(rows.map(r => r.tier), ["P0", "P1", "P2"]);

  // 迪托利希: immediate exam + step 2 恶棍/剑客同成长（可选转职，非必须停下）+ trainPlan
  assert.equal(rows[0].immediate.kind, "exam");
  assert.equal(rows[0].nextExam.cls, "恶棍");
  assert.equal(rows[0].nextExam.stepsAway, 0);
  assert.equal(rows[0].nextStop.kind, "exam");
  assert.equal(rows[0].nextStop.stepsAway, 0);
  assert.equal(rows[0].followingStop, null);
  assert.equal(rows[0].nextSwitch, null);
  assert.equal(rows[0].nextOptionalSwitch.fromCls, "剑客");
  assert.equal(rows[0].nextOptionalSwitch.toCls, "恶棍");
  assert.equal(rows[0].nextOptionalSwitch.stepsAway, 1);
  assert.equal(rows[0].nextTrain.cls, "恶棍");
  assert.equal(rows[0].nextSkip, null);

  // 伊欧: immediate class switch 轻骑兵 -> 剑客（含升级数值）
  assert.equal(rows[1].immediate.kind, "switch");
  assert.deepEqual(rows[1].immediate.gains, ["速"]);
  assert.equal(rows[1].immediate.cnt, 1);
  assert.equal(rows[1].immediate.score, 5);
  assert.equal(rows[1].nextStop.kind, "switch");
  assert.equal(rows[1].nextStop.stepsAway, 0);
  assert.equal(rows[1].nextSwitch.fromCls, "轻骑兵");
  assert.equal(rows[1].nextSwitch.toCls, "剑客");

  // 努蒂奴: immediate level up（含升级数值）, nextSkip 1 step away -> nextStop is skip at Lv17 (1 step away)
  assert.equal(rows[2].immediate.kind, "level");
  assert.deepEqual(rows[2].immediate.gains, ["力"]);
  assert.equal(rows[2].immediate.cnt, 1);
  assert.equal(rows[2].immediate.score, 5);
  assert.equal(rows[2].nextStop.kind, "skip");
  assert.equal(rows[2].nextStop.lv, 17);
  assert.equal(rows[2].nextStop.stepsAway, 1);
  assert.equal(rows[2].nextSkip.lv, 17);
  assert.equal(rows[2].nextSkip.stepsAway, 1);

  // 严格按 当前主角 -> P -> 强度 -> 名字（zh-CN 拼音）排序
  const mixed = [
    { name: "米迦艾拉", tier: "P0", strengthTier: "A" },
    { name: "迪托利希", tier: "P0", strengthTier: "S", isLord: true },
    { name: "艾丝梅拉尔达", tier: "P0", strengthTier: "S" },
    { name: "法毕欧", tier: "P1", strengthTier: "S" },
    { name: "乌尔坦德", tier: "P3", strengthTier: "B" },
    { name: "努蒂奴", tier: "P2", strengthTier: "B" },
  ];
  assert.deepEqual(
    RL.sortCharsByTier(mixed, "迪托利希").map(c => c.name),
    ["迪托利希", "艾丝梅拉尔达", "米迦艾拉", "法毕欧", "努蒂奴", "乌尔坦德"]
  );
  const groups = RL.groupCharsByTier(mixed, "迪托利希");
  assert.deepEqual(groups.map(g => g.tier), ["P0", "P1", "P2", "P3"]);
  assert.deepEqual(groups[0].chars.map(c => c.name), ["迪托利希", "艾丝梅拉尔达", "米迦艾拉"]);
  assert.deepEqual(groups[1].chars.map(c => c.name), ["法毕欧"]);
  assert.deepEqual(groups[2].chars.map(c => c.name), ["努蒂奴"]);
  assert.deepEqual(groups[3].chars.map(c => c.name), ["乌尔坦德"]);
});

test("summarizeOptionHighlights ranks top core-stat pair and single stats including baseline and floorOnly", () => {
  const optObj = {
    options: [
      { cls: "重装步兵", ok: true, lv: 16, floor: ["防 7→10"], toT: { g: [0, 2, -1, -4, 2, 7, -1, 1, 2], total: 20, gold: 500, endA: 34, endB: 35, levelDiff: -1, extraSeeds: [{ step: 2 }] } },
      { cls: "重装步兵", ok: true, floorOnly: true, lv: 22, floor: ["防 8→10"], toT: { g: [0, 0, 0, 0, 0, 1, 0, -1, -1], total: 0, gold: 500, endA: 34, endB: 35, levelDiff: -1, extraSeeds: [{ step: 8 }] } },
      { cls: "斗士", ok: true, lv: 21, floor: [], toT: { g: [0, 1, 0, -1, 0, 0, 0, -1, 0], total: -2, gold: 300, endA: 35, endB: 35, levelDiff: 0, extraSeeds: [] } },
      { cls: "猎兵", ok: true, lv: 26, floor: [], toT: { g: [0, -1, 0, 0, 0, 0, 0, 0, 0], total: -8, gold: 300, endA: 35, endB: 35, levelDiff: 0, extraSeeds: [] } },
    ],
  };
  const hi = RL.summarizeOptionHighlights(optObj, [1, 5, 1, 5, 3, 2, 1, 1, 1]);
  assert.equal(hi.statA, "力");
  assert.equal(hi.statB, "速");
  assert.equal(hi.pairBest, 0);
  assert.equal(hi.pairTop[0].cls, "不考新职业（基准）");
  assert.equal(hi.pairTop[0].levelDiff, 0);
  const fo = hi.pairTop.find(x => x.floorOnly && x.cls === "重装步兵（仅吃转职保底）" && x.baseCls === "重装步兵");
  assert.ok(fo);
  assert.equal(fo.levelDiff, -1);
  assert.equal(fo.endA, 34);
  assert.equal(fo.endB, 35);
  assert.equal(fo.extraSeeds.length, 1);
  assert.equal(hi.statATop[0].cls, "重装步兵");
  assert.equal(hi.statATop[0].levelDiff, -1);
  assert.equal(hi.weightedTop[0].cls, "重装步兵");
});

test("diffOptionGains computes stat-by-stat deltas against preselected option", () => {
  const d = RL.diffOptionGains(["力", "速", "技", "防", "魔防"], ["HP", "力", "速", "防"]);
  assert.equal(d.text, "HP-1 技+1 魔防+1");
  assert.deepEqual(d.diffItems, [
    { stat: "HP", delta: -1 },
    { stat: "技", delta: 1 },
    { stat: "魔防", delta: 1 },
  ]);
  assert.equal(RL.diffOptionGains(["力", "速"], ["力", "速"]).text, "与预选相同");
});

test("walk supports custom exam:<cls> choices and findEarlyExamSlot picks worst earlier RNG step", () => {
  const char = {
    name: "杨界",
    level: 20,
    curClass: "诅咒师",
    owned: ["诅咒师", "平民"],
    planFrom: 20,
    steps: [
      { key: "1", src: "plan", exam: false, cls: "诅咒师", frm: 20, gains: ["魔", "速", "技"], cnt: 3, score: 18, roll: 15.26, routes: { exams: [{ cls: "牧师", pct: 100, pass: true }] }, opts: [{ classes: ["诅咒师"], owned: [true], gains: ["魔", "速", "技"], cnt: 3, score: 18 }] },
      { key: "2", src: "plan", exam: false, cls: "平民", frm: 21, gains: ["HP", "幸"], cnt: 2, score: 7, roll: 36.85, routes: { exams: [{ cls: "牧师", pct: 100, pass: true }] }, opts: [{ classes: ["平民"], owned: [true], gains: ["HP", "幸"], cnt: 2, score: 7 }] },
      { key: "3", src: "plan", exam: false, cls: "诅咒师", frm: 22, gains: ["魔", "技"], cnt: 2, score: 14, roll: 78.03, routes: { exams: [{ cls: "牧师", pct: 100, pass: true }] }, opts: [
        { classes: ["牧师"], owned: [false], gains: ["HP", "魔", "速", "技", "幸"], cnt: 5, score: 22 },
        { classes: ["诅咒师"], owned: [true], gains: ["魔", "技"], cnt: 2, score: 14 },
      ] },
    ],
  };
  const w0 = RL.walk(char, {}, {});
  assert.deepEqual(RL.passableExamChoices(char.steps[1], w0.rows[1].ownedBefore).map(e => e.cls), ["牧师"]);
  const slot = RL.findEarlyExamSlot(char, w0, "3", "牧师");
  assert.equal(slot.key, "2");
  assert.equal(slot.score, 7);

  // Applying early exam on step 2 + using 牧师 on step 3 clears missing flag
  const U = require("../js/core/utils.js");
  const prog = {
    [U.keyOf(char, char.steps[1])]: { choice: "exam:牧师" },
    [U.keyOf(char, char.steps[2])]: { choice: "牧师" },
  };
  const w1 = RL.walk(char, prog, {});
  assert.equal(w1.rows[1].r.exam, true);
  assert.equal(w1.rows[1].r.examCls, "牧师");
  assert.equal(w1.rows[2].choice, "牧师");
  assert.equal(Boolean(w1.rows[2].missing), false);
});

test("passableExamChoices preserves tier and collectEarlyExamShortcuts filters out non-improving classes", () => {
  const char = {
    name: "测试角色",
    level: 34,
    curClass: "剑客",
    owned: ["剑客"],
    planFrom: 34,
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "剑客", frm: 34, gains: ["HP", "幸"], cnt: 2, score: 8, roll: 20.0,
        routes: { exams: [{ cls: "侍道", tier: "上级", pct: 100, pass: true }, { cls: "猎兵", tier: "中级", pct: 100, pass: true }, { cls: "重装步兵", tier: "中级", pct: 100, pass: true }] },
        opts: [{ classes: ["剑客"], owned: [true], gains: ["HP", "幸"], cnt: 2, score: 8 }],
      },
      {
        key: "2", src: "plan", exam: false, cls: "剑客", frm: 35, gains: ["力", "速"], cnt: 2, score: 12, roll: 50.0,
        routes: { exams: [{ cls: "侍道", tier: "上级", pct: 100, pass: true }] },
        opts: [
          { classes: ["重装步兵"], owned: [false], gains: ["力", "速", "防"], cnt: 3, score: 16 },
          { classes: ["剑客", "猎兵"], owned: [true, false], gains: ["力", "速"], cnt: 2, score: 12 },
        ],
      },
    ],
  };
  const w = RL.walk(char, {}, {});
  const pass = RL.passableExamChoices(char.steps[1], w.rows[1].ownedBefore);
  assert.equal(pass[0].cls, "侍道");
  assert.equal(pass[0].tier, "上级");

  // 猎兵 is tied with 剑客 (12分/2点) so must be excluded; 重装步兵 is strictly better (+4分/+1点) so included
  const baseG = char.steps[1].opts[1];
  const scs = RL.collectEarlyExamShortcuts(char, w, char.steps[1], baseG, w.rows[1].ownedBefore);
  assert.deepEqual(scs.map(x => x.cls), ["重装步兵"]);
  assert.equal(scs[0].dScore, 4);
  assert.equal(scs[0].dCnt, 1);
  assert.equal(scs[0].diffText, "防+1");
  assert.equal(scs[0].slot.key, "1");
});

test("summarizeExamPasses and summarizeL45ExamPasses count passes by tier, character, level, and done state", () => {
  const chars = [
    {
      name: "迪托利希", tier: "P0", level: 25, curClass: "剑客", owned: ["剑客"], planFrom: 25,
      steps: [
        { key: "1", src: "plan", exam: false, cls: "剑客", frm: 25, gains: ["力"], cnt: 1, score: 5, opts: [{ classes: ["剑客"], owned: [true], gains: ["力"], cnt: 1, score: 5 }] },
        { key: "2", src: "plan", exam: true, cls: "恶棍", pct: 100, roll: 40.0, opts: [] },
      ],
      l45: { steps: [{ lv: 26, exam: "恶棍" }, { lv: 35, exam: "侍道" }] },
    },
    {
      name: "米迦艾拉", tier: "P0", level: 29, curClass: "斗士", owned: ["斗士"], planFrom: 29,
      steps: [
        { key: "1", src: "plan", exam: true, cls: "剑客", pct: 100, roll: 17.8, opts: [] },
        { key: "2", src: "plan", exam: true, cls: "", pct: null, roll: 52.8, opts: [] },
      ],
      stopAdv: { lv: 34, reason: "留作上级转职" },
      l45: { steps: [{ lv: 29, exam: "剑客" }, { lv: 33, exam: "跳过" }, { lv: 35, exam: "锻造师" }] },
    },
  ];
  const classTierMap = { "恶棍": "中级", "剑客": "中级", "侍道": "上级", "锻造师": "上级" };
  const s1 = RL.summarizeExamPasses(chars, {}, {}, { classTierMap });
  assert.equal(s1.total, 3);
  assert.equal(s1.remaining, 3);
  assert.equal(s1.byTier["中级"].total, 2);
  assert.equal(s1.byTier["初级"].total, 1);
  assert.equal(s1.totalGold, 1300);
  assert.deepEqual(s1.entries.map(e => `${e.name}@Lv${e.lv}:${e.passTier}`), [
    "迪托利希@Lv26:中级",
    "米迦艾拉@Lv29:中级",
    "米迦艾拉@Lv29:初级",
  ]);
  assert.equal(s1.reservedAdv.length, 1);
  assert.equal(s1.reservedAdv[0].lv, 34);

  // Ticking one exam done decrements remaining count and remainingGold
  const U = require("../js/core/utils.js");
  const prog = { [U.keyOf(chars[0], chars[0].steps[1])]: { done: true } };
  const s2 = RL.summarizeExamPasses(chars, prog, {}, { classTierMap });
  assert.equal(s2.total, 3);
  assert.equal(s2.done, 1);
  assert.equal(s2.remaining, 2);
  assert.equal(s2.remainingGold, 800);

  // Lv45 summary includes Advanced Licenses (3000G each)
  const l45 = RL.summarizeL45ExamPasses(chars, { classTierMap });
  assert.equal(l45.total, 5);
  assert.equal(l45.byTier["初级"].total, 1);
  assert.equal(l45.byTier["中级"].total, 2);
  assert.equal(l45.byTier["上级"].total, 2);
  assert.equal(l45.totalGold, 7300);

  // Stale localStorage prog choice replacing an exam step must not reduce canonical planned pass demand
  const progStale = { [U.keyOf(chars[0], chars[0].steps[1])]: { choice: "剑客" } };
  const sStale = RL.summarizeExamPasses(chars, progStale, {}, { classTierMap, inventory: { "初级": 8, "中级": 1, "上级": 1 } });
  assert.equal(sStale.total, 3);
  assert.equal(sStale.byTier["中级"].total, 2);
  assert.equal(sStale.byTier["中级"].shortageWithReserved, 1);

  // Inventory shortage / surplus calculation (e.g., 初8 / 中1 / 上1)
  const sInv = RL.summarizeExamPasses(chars, {}, {}, { classTierMap, inventory: { "初级": 8, "中级": 1, "上级": 1 } });
  assert.equal(sInv.hasInventory, true);
  assert.equal(sInv.byTier["初级"].shortageWithReserved, 0);
  assert.equal(sInv.byTier["初级"].surplus, 7);
  assert.equal(sInv.byTier["中级"].shortageWithReserved, 1);
  assert.equal(sInv.byTier["中级"].buyGoldWithReserved, 500);
  assert.equal(sInv.byTier["上级"].reserved, 1);
  assert.equal(sInv.byTier["上级"].shortageWithReserved, 0);
  assert.equal(sInv.totalShortageWithReserved, 1);
  assert.equal(sInv.totalBuyGoldWithReserved, 500);
});

test("partitionNextActions splits immediate-action vs direct-level rows with strict disjointness", () => {
  const sample = [
    { name: "迪托利希", tier: "P0", immediate: { kind: "level" } },
    { name: "艾丝梅拉尔达", tier: "P0", immediate: { kind: "exam" } },
    { name: "米迦艾拉", tier: "P0", immediate: { kind: "switch" } },
    { name: "法毕欧", tier: "P1", immediate: { kind: "skip" } },
    { name: "奇洛伊卡", tier: "P1", immediate: { kind: "missing" } },
    { name: "伊欧", tier: "P1", immediate: { kind: "done" } },
    // Intentional duplicate name should be deduplicated and never appear in both tables
    { name: "艾丝梅拉尔达", tier: "P0", immediate: { kind: "level" } },
  ];
  const { immediate, direct } = RL.partitionNextActions(sample);
  assert.deepEqual(immediate.map(r => r.name), ["艾丝梅拉尔达", "米迦艾拉", "法毕欧", "奇洛伊卡"]);
  assert.deepEqual(direct.map(r => r.name), ["迪托利希", "伊欧"]);
  const immSet = new Set(immediate.map(r => r.name));
  for (const r of direct) {
    assert.equal(immSet.has(r.name), false, `${r.name} must not appear in both tables`);
  }
});

test("sanitizeStaleProg prunes legacy broken overrides and cross-snapshot step overrides", () => {
  const c = {
    name: "杨界",
    slug: "yokai",
    level: 25,
    planFrom: 25,
    curClass: "诅咒师",
    owned: ["诅咒师", "平民"],
    steps: [
      { key: "6", src: "plan", frm: 25, exam: false, cls: "诅咒师", opts: [{ classes: ["诅咒师"], owned: [true], gains: ["魔"], cnt: 1, score: 5 }] },
      { key: "7", src: "plan", frm: 26, exam: true, cls: "萨满巫师", roll: 36.85, pct: 100, opts: [{ classes: ["诅咒师", "萨满巫师"], owned: [true, false], gains: ["魔"], cnt: 1, score: 5 }] },
      { key: "8", src: "plan", frm: 26, exam: false, cls: "萨满巫师", opts: [{ classes: ["萨满巫师"], owned: [false], gains: ["魔", "技"], cnt: 2, score: 10 }] },
    ],
  };
  const key7 = U.keyOf(c, c.steps[1]);
  const brokenLegacyProg = { [key7]: { choice: "诅咒师" } };

  // Legacy broken override (no savedShotKey) causing missing class gets pruned automatically
  const resLegacy = RL.sanitizeStaleProg([c], brokenLegacyProg, {}, null, "shot_1125");
  assert.equal(resLegacy.changed, true);
  assert.deepEqual(resLegacy.prunedKeys, [key7]);
  assert.deepEqual(resLegacy.prog, {});
  assert.equal(RL.walk(c, resLegacy.prog, {}).rows.some(r => r.missing), false);

  // Cross-snapshot upgrade clears old relative step keys
  const resCross = RL.sanitizeStaleProg([c], { [key7]: { done: true } }, {}, "shot_1124", "shot_1125");
  assert.equal(resCross.changed, true);
  assert.deepEqual(resCross.prog, {});

  // Same snapshot preserves user's intentional edits
  const resSame = RL.sanitizeStaleProg([c], brokenLegacyProg, {}, "shot_1125", "shot_1125");
  assert.equal(resSame.changed, false);
  assert.equal(resSame.prog[key7].choice, "诅咒师");

  // summarizeNextActions exposes firstStepKey and firstActionLabel
  const rows = RL.summarizeNextActions([c], {}, {});
  assert.equal(rows[0].firstStepKey, "6");
  assert.match(rows[0].firstActionLabel, /Lv25→26/);
});

test("examSeedOpportunityCost computes best currently-owned level-up on exam/skip seeds and flows into summaries", () => {
  const stepExam1 = {
    key: "1",
    src: "plan",
    frm: 23,
    exam: true,
    cls: "恶棍",
    roll: 78.12,
    pct: 100,
    opts: [
      { classes: ["剑客", "恶棍"], owned: [false, false], gains: ["速", "技", "魔防", "幸"], cnt: 4, score: 17 },
      { classes: ["轻骑兵", "平民"], owned: [true, true], gains: ["速", "技", "魔防"], cnt: 3, score: 15 },
    ],
  };
  const stepExam2 = {
    key: "2",
    src: "plan",
    frm: 24,
    exam: true,
    cls: "战车兵",
    roll: 58.16,
    pct: 100,
    opts: [
      { classes: ["恶棍"], owned: [false], gains: ["速", "技", "幸"], cnt: 3, score: 12 },
      { classes: ["轻骑兵"], owned: [true], gains: ["防", "魔防", "魅"], cnt: 3, score: 10 },
    ],
  };

  // Before acquiring 恶棍: ownedBest is 轻骑兵/平民 (15), while allBest is higher (17)
  const sb1 = RL.examSeedOpportunityCost(stepExam1, ["轻骑兵", "平民"]);
  assert.equal(sb1.best.score, 15);
  assert.equal(sb1.best.cnt, 3);
  assert.deepEqual(sb1.best.classes, ["轻骑兵", "平民"]);
  assert.deepEqual(sb1.best.gains, ["速", "技", "魔防"]);
  assert.equal(sb1.hasHigherUnowned, true);

  // After acquiring 恶棍 dynamically: ownedBest uses 恶棍 (12) on step 2
  const sb2 = RL.examSeedOpportunityCost(stepExam2, ["轻骑兵", "平民", "恶棍"]);
  assert.equal(sb2.best.score, 12);
  assert.deepEqual(sb2.best.classes, ["恶棍"]);
  assert.equal(sb2.hasHigherUnowned, false);

  // Flows cleanly into summarizeExamPasses and summarizeNextActions
  const ch = {
    name: "伊欧",
    slug: "io",
    tier: "P0",
    level: 23,
    planFrom: 23,
    curClass: "轻骑兵",
    owned: ["轻骑兵", "平民"],
    steps: [stepExam1, stepExam2],
  };
  const passSum = RL.summarizeExamPasses([ch], {}, {}, { classTierMap: { 恶棍: "中级", 战车兵: "中级" } });
  assert.equal(passSum.entries.length, 2);
  assert.equal(passSum.entries[0].seedBest.best.score, 15);
  assert.deepEqual(passSum.entries[0].seedBest.best.classes, ["轻骑兵", "平民"]);
  assert.equal(passSum.entries[1].seedBest.best.score, 12);
  assert.deepEqual(passSum.entries[1].seedBest.best.classes, ["恶棍"]);

  const nextSum = RL.summarizeNextActions([ch], {}, {});
  assert.equal(nextSum[0].immediate.kind, "exam");
  assert.equal(nextSum[0].immediate.seedBest.best.score, 15);
  assert.deepEqual(nextSum[0].nextExam.seedBest.best.gains, ["速", "技", "魔防"]);
});

test("sanitizeStaleProg clears stale per-character info/prog when character snapshot advances", () => {
  const yangNew = {
    name: "杨界",
    slug: "yokai",
    level: 21,
    planFrom: 21,
    curClass: "平民",
    owned: ["诅咒师", "牧师", "平民"],
    steps: [
      { key: "1", src: "plan", frm: 21, exam: false, cls: "平民", roll: 56.33, opts: [{ classes: ["平民"], owned: [true], gains: ["HP"], cnt: 1, score: 2 }] },
      { key: "2", src: "plan", frm: 22, exam: false, cls: "牧师", roll: 92.64, opts: [{ classes: ["牧师"], owned: [true], gains: ["魔"], cnt: 1, score: 5 }] },
    ],
  };
  const oldInfo = { yokai: { level: 22, owned: ["诅咒师", "平民", "牧师"] }, other: { level: 24, owned: ["剑客"] } };
  const oldProg = { "yokai-2": { done: true } };

  const resShift = RL.sanitizeStaleProg([yangNew], oldProg, oldInfo, "shot_1125", "shot_1125", null);
  assert.equal(resShift.changed, true);
  assert.equal(resShift.info.yokai, undefined);
  assert.deepEqual(resShift.info.other, { level: 24, owned: ["剑客"] });
  assert.equal(resShift.prog["yokai-2"], undefined);

  const resSig = RL.sanitizeStaleProg([yangNew], { "yokai-1": { choice: "诅咒师" } }, oldInfo, "shot_1125", "shot_1125", { yokai: "20|诅咒师|诅咒师,平民|15.26" });
  assert.equal(resSig.changed, true);
  assert.equal(resSig.info.yokai, undefined);
  assert.equal(resSig.prog["yokai-1"], undefined);
});

test("formatRoutePicksExport({ changedOnly: true }) omits unchanged confirmed picks and exports only diffs", () => {
  const proposals = [
    {
      name: "迪托利希",
      tier: "P0",
      status: "confirmed",
      defaultPick: "new_best",
      options: [
        { id: "new_best", title: "Lv31 考恶棍", net: 247, diffVsBaseline: { net: 0, statDiffText: "9 项能力完全相同" } },
      ],
    },
    {
      name: "伊欧",
      tier: "P0",
      status: "confirmed",
      defaultPick: "old_baseline",
      options: [
        { id: "old_baseline", title: "战车+恶棍", net: 214, diffVsBaseline: { net: 0, statDiffText: "9 项能力完全相同" } },
        { id: "new_best", title: "仅战车", net: 218, diffVsBaseline: { net: 4, statDiffText: "速+1" } },
      ],
    },
  ];
  assert.equal(
    RL.formatRoutePicksExport(proposals, { 迪托利希: { optionId: "new_best" } }, { changedOnly: true }),
    ""
  );
  const diffTxt = RL.formatRoutePicksExport(
    proposals,
    { 迪托利希: { optionId: "new_best" }, 伊欧: { optionId: "new_best" } },
    { changedOnly: true }
  );
  assert.doesNotMatch(diffTxt, /迪托利希/);
  assert.match(diffTxt, /伊欧 \[P0\]（网页改选：old_baseline → new_best）/);
});

test("parseFloorVec parses arrow and plus floor strings into 9-stat vectors", () => {
  assert.deepEqual(RL.parseFloorVec(["力 8→10", "防 9→10"]), [0, 2, 0, 0, 0, 1, 0, 0, 0]);
  assert.deepEqual(RL.parseFloorVec(["魔防 9->10", "HP+3"]), [3, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.deepEqual(RL.parseFloorVec([]), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("buildStepMatrixData builds 9-stat matrix rows, alt class diffs, exam floor and opportunity cost", () => {
  const c = {
    name: "法毕欧",
    level: 20,
    curClass: "诅咒师",
    owned: ["诅咒师", "平民"],
    str0: 9,
    weights: [2, 1, 4, 5, 5, 2, 2, 3, 1],
    stats: [33, 8, 29, 13, 18, 9, 19, 12, 10],
    hist: { now: { raw: [33, 8, 26, 13, 18, 9, 17, 12, 10] } },
    targets: ["萨满巫师"],
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "诅咒师", frm: 20,
        gains: ["力", "魔", "速"], cnt: 3, score: 10,
        opts: [
          { classes: ["诅咒师"], owned: [true], gains: ["力", "魔", "速"], cnt: 3, score: 10 },
          { classes: ["平民"], owned: [true], gains: ["HP", "魔", "速"], cnt: 3, score: 11 },
          { classes: ["萨满巫师"], owned: [false], gains: ["魔", "速", "技"], cnt: 3, score: 14 },
        ],
        routes: { roll: 40, exams: [{ cls: "重装步兵", tier: "中级", pct: 60, curPct: 45, train: ["斧术 E→C"], pass: true }] },
      },
      {
        key: "2", src: "plan", exam: true, cls: "重装步兵", roll: 35, pct: 80, curPct: 50,
        train: ["斧术 E→C"], trainOk: true, trainLv: 21, floor: ["力 8→10", "防 9→10"],
        use: [2, "防+2", 4, 1, 1],
        opts: [
          { classes: ["诅咒师", "平民"], owned: [true, true], gains: ["技", "幸"], cnt: 2, score: 8 },
          { classes: ["萨满巫师"], owned: [false], gains: ["魔", "技", "幸"], cnt: 3, score: 12 },
        ],
        routes: {
          roll: 35,
          exams: [
            { cls: "重装步兵", tier: "中级", pct: 80, curPct: 50, train: ["斧术 E→C"], pass: true },
            { cls: "萨满巫师", tier: "中级", pct: 30, curPct: 30, pass: false },
          ],
        },
      },
    ],
  };
  const w = RL.walk(c, {}, {});
  const mx = RL.buildStepMatrixData(c, w, { 法毕欧: { options: [{ cls: "重装步兵", floor: ["力 8→10", "防 9→10"] }] } });

  assert.equal(mx.baseRow.isBare, true);
  assert.equal(mx.baseRow.vec[2], 26);
  assert.equal(mx.stepRows.length, 2);

  const r0 = mx.stepRows[0];
  assert.deepEqual(r0.vec, [0, 1, 1, 1, 0, 0, 0, 0, 0]);
  assert.equal(r0.buildBonus, 3);
  assert.equal(r0.altGroups.length, 3);
  const altCommoner = r0.altGroups.find(g => g.classes.includes("平民"));
  assert.deepEqual(altCommoner.diffVec, [1, -1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(altCommoner.dScore, 1);
  assert.equal(r0.bestOtherOwned.val, "平民");
  assert.equal(r0.bestOtherUnowned.val, "萨满巫师");

  const r1 = mx.stepRows[1];
  assert.equal(r1.isExam, true);
  assert.deepEqual(r1.floorVec, [0, 2, 0, 0, 0, 1, 0, 0, 0]);
  assert.equal(r1.floorPts, 3);
  assert.deepEqual(r1.opp.best.vec, [0, 0, 0, 0, 1, 0, 0, 1, 0]);
  assert.deepEqual(r1.opp.allBest.vec, [0, 0, 1, 0, 1, 0, 0, 1, 0]);
  assert.equal(r1.failTargets.length, 1);
  assert.equal(r1.failTargets[0].cls, "萨满巫师");

  assert.equal(mx.examSummary.length, 1);
  assert.equal(mx.examSummary[0].cls, "重装步兵");
  assert.equal(mx.remain.cnt, 3);
  assert.equal(mx.remain.score, 13);
  assert.equal(mx.remain.statScore, 10);
  assert.equal(mx.remain.tg, 3);
  assert.equal(mx.baseRow.score + mx.remain.statScore, mx.endRow.score);
  assert.equal(mx.endRow.vec[1], 9);
});

test("buildStepMatrixData fixes P0 regressions: exam alt val, done conservation, step-level floor, and record steps", () => {
  const c = {
    name: "努蒂奴",
    level: 19,
    curClass: "飞鸵兵",
    owned: ["飞鸵兵", "重装步兵", "士兵"],
    str0: 14,
    weights: [2, 3, 1, 4, 4, 4, 2, 2, 1],
    stats: [35, 14, 7, 15, 13, 16, 9, 10, 8],
    hist: { now: { raw: [34, 14, 7, 14, 13, 15, 9, 10, 8] } },
    targets: ["天翼兵"],
    steps: [
      {
        key: "r0", src: "record", exam: false, cls: "士兵", seenCls: "士兵", frm: 18,
        gains: ["力", "防"], cnt: 2, score: 7,
        opts: [
          { classes: ["士兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 7 },
          { classes: ["巨型重甲兵"], owned: [false], gains: ["HP", "力", "防"], cnt: 3, score: 9 },
        ],
      },
      {
        key: "1", src: "plan", exam: false, cls: "飞鸵兵", frm: 19,
        gains: ["力", "速", "防"], cnt: 3, score: 11,
        promoFloorVsLevel: {
          candidates: [{ cls: "天翼兵", floorStats: ["魔防+1"], floorPts: 1, floorW: 2 }],
        },
        opts: [
          { classes: ["飞鸵兵"], owned: [true], gains: ["力", "速", "防"], cnt: 3, score: 11 },
        ],
        routes: {
          roll: 30,
          exams: [{ cls: "天翼兵", tier: "中级", pct: 60, curPct: 35, train: ["枪术 D+→C"], pass: true }],
        },
      },
      {
        key: "2", src: "plan", exam: true, cls: "天翼兵", roll: 25, pct: 60, curPct: 35,
        train: ["枪术 D+→C"], trainOk: true, trainLv: 20, floor: [],
        promoFloorVsLevel: { candidates: [] },
        opts: [
          // 同时包含未拥有的考试目标职业「天翼兵」与已有职业「飞鸵兵」
          { classes: ["天翼兵", "飞鸵兵", "士兵"], owned: [false, true, true], gains: ["速", "防"], cnt: 2, score: 8 },
        ],
        routes: {
          roll: 25,
          exams: [{ cls: "天翼兵", tier: "中级", pct: 60, curPct: 35, train: ["枪术 D+→C"], pass: true }],
        },
      },
    ],
  };

  // 1) P0-5 历史记录步不把未拥有的「巨型重甲兵」当已有职业，也不生成 opp
  // 2) P0-1 考试步（s.exam=true, s.cls="天翼兵"）的 altGroup.val 必须选已有职业「飞鸵兵」而不是未拥有的「天翼兵」
  const optsMap = { 努蒂奴: { options: [{ cls: "天翼兵", lv: 23, floor: [] }, { cls: "天翼兵", lv: 19, floor: ["魔防 9→10"] }] } };
  const w0 = RL.walk(c, {}, {});
  const mx0 = RL.buildStepMatrixData(c, w0, optsMap);
  assert.equal(mx0.stepRows[0].isRecord, true);
  assert.equal(mx0.stepRows[0].bestOtherOwned, null);
  assert.equal(mx0.stepRows[0].opp, null);
  assert.equal(mx0.stepRows[2].altGroups[0].val, "飞鸵兵");
  assert.deepEqual(mx0.stepRows[2].altGroups[0].have, ["飞鸵兵", "士兵"]);
  assert.deepEqual(mx0.stepRows[2].altGroups[0].need, ["天翼兵"]);

  // 3) P0-4 在 step 1（Lv19）手动改考天翼兵时，必须命中步级 promoFloorVsLevel 的「魔防+1」（不能命中 options[0] 的 lv:23 空保底）
  const k1 = U.keyOf(c, c.steps[1]);
  const progExam1 = { [k1]: { choice: "exam:天翼兵" } };
  const wExam = RL.walk(c, progExam1, {});
  const mxExam = RL.buildStepMatrixData(c, wExam, optsMap);
  assert.deepEqual(mxExam.stepRows[1].floorList, ["魔防+1"]);
  assert.equal(mxExam.stepRows[1].floorPts, 1);
  assert.equal(mxExam.examSummary[0].curPassesWithoutTrain, true);

  // 4) P0-3 勾选第 1 个规划步为 done 后，baseRow 自动累加该步裸能力，endRow 严格守恒（不凭空掉点）
  const progDone = { [k1]: { done: true } };
  const wDone = RL.walk(c, progDone, {});
  const mxDone = RL.buildStepMatrixData(c, wDone, optsMap);
  assert.equal(mxDone.baseRow.donePlanLevels, 1);
  assert.equal(mxDone.baseRow.lv, 20);
  assert.deepEqual(mxDone.endRow.vec, mx0.endRow.vec);
  assert.equal(mxDone.endRow.pts, mx0.endRow.pts);
  assert.equal(mxDone.endRow.score, mx0.endRow.score);
  assert.equal(mxDone.baseRow.score + mxDone.remain.statScore, mxDone.endRow.score);
});

test("sortClassesByTier and buildStepMatrixData altRows separate owned vs need rows sorted by tier descending", () => {
  const tierMap = {
    平民: "基础",
    斗士: "初级",
    士兵: "初级",
    剑客: "中级",
    恶棍: "中级",
    重装步兵: "中级",
    侍道: "上级",
    刀剑将领: "最上级",
    刃辉神将: "神将",
  };
  assert.deepEqual(
    RL.sortClassesByTier(["平民", "斗士", "侍道", "士兵", "剑客", "刃辉神将", "刀剑将领"], tierMap),
    ["刃辉神将", "刀剑将领", "侍道", "剑客", "斗士", "士兵", "平民"]
  );

  const c = {
    name: "迪托利希",
    level: 24,
    curClass: "剑客",
    owned: ["剑客", "斗士", "士兵", "平民"],
    str0: 25,
    weights: [2, 5, 1, 5, 5, 3, 3, 2, 1],
    stats: [36, 25, 17, 25, 25, 17, 7, 22, 26],
    hist: { now: { raw: [36, 25, 17, 25, 25, 17, 7, 22, 26] } },
    targets: ["恶棍"],
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "剑客", frm: 24,
        gains: ["力", "速", "技"], cnt: 3, score: 15,
        opts: [
          // 同一成长组同时混有不同阶级的已有职业与未考职业（故意乱序输入）
          {
            classes: ["平民", "斗士", "恶棍", "剑客", "士兵", "侍道"],
            owned: [true, true, false, true, true, false],
            gains: ["力", "速", "技"], cnt: 3, score: 15,
          },
          {
            classes: ["重装步兵"],
            owned: [false],
            gains: ["力", "速", "技", "防"], cnt: 4, score: 18,
          },
        ],
        routes: {
          roll: 20,
          exams: [
            { cls: "斗士", tier: "初级", pct: 100, pass: true },
            { cls: "恶棍", tier: "中级", pct: 95, pass: true },
            { cls: "侍道", tier: "上级", pct: 60, pass: true },
          ],
        },
      },
    ],
  };
  const w = RL.walk(c, {}, {});
  const mx = RL.buildStepMatrixData(c, w, null, undefined, tierMap);
  const s0 = mx.stepRows[0];

  // 已有行与要先考试行拆开，且已有行排在前面
  assert.equal(s0.ownedAltCount, 1);
  assert.equal(s0.needAltCount, 2);
  assert.equal(s0.altRows.length, 3);
  assert.equal(s0.altRows[0].kind, "owned");
  assert.equal(s0.altRows[0].isCurrent, true);
  assert.deepEqual(s0.altRows[0].classes, ["剑客", "斗士", "士兵", "平民"]);

  assert.equal(s0.altRows[1].kind, "need");
  assert.deepEqual(s0.altRows[1].classes, ["重装步兵"]); // score 18 在前
  assert.equal(s0.altRows[2].kind, "need");
  assert.deepEqual(s0.altRows[2].classes, ["侍道", "恶棍"]); // 上级 侍道 排在 中级 恶棍 前面

  // passExams 也按阶级从高到低排序（上级 侍道 -> 中级 恶棍 -> 初级 斗士，已有的斗士会被过滤掉）
  assert.deepEqual(s0.passExams.map(e => e.cls), ["侍道", "恶棍"]);
  // 未考行自动附带本步可考摘要 passInfo（重装步兵本步不在 passExams 中故为 null；侍道/恶棍命中高成功率项）
  assert.equal(s0.altRows[1].passInfo, null);
  assert.ok(s0.altRows[2].passInfo);
  assert.equal(s0.altRows[2].passInfo.cls, "恶棍");
  assert.equal(s0.altRows[2].passInfo.pct, 95);
  assert.equal(s0.altRows[2].passInfo.count, 2);
});

test("computeCharGrowthSummary computes personal, plannedMax, and level/sex/route-gated theoreticalMax", () => {
  const classesList = [
    { name: "平民", tier: "基础", growth: { hp: 0, str: 0, mag: 0, spd: 0, dex: 0, def: 0, res: 0, lck: 0, cha: 0 } },
    { name: "斗士", tier: "初级", growth: { hp: 10, str: 10, mag: 0, spd: 0, dex: 0, def: 0, res: 0, lck: 0, cha: 0 } },
    { name: "士兵", tier: "初级", growth: { hp: 10, str: 0, mag: 0, spd: 0, dex: 5, def: 10, res: 0, lck: 0, cha: 0 } },
    { name: "剑客", tier: "中级", growth: { hp: 10, str: 5, mag: 0, spd: 15, dex: 10, def: 0, res: 0, lck: 5, cha: 5 } },
    { name: "恶棍", tier: "中级", growth: { hp: 10, str: 5, mag: 0, spd: 10, dex: 10, def: 0, res: 5, lck: 5, cha: 5 } },
    { name: "土匪", tier: "中级", growth: { hp: 20, str: 15, mag: 0, spd: 0, dex: 0, def: 0, res: 0, lck: 0, cha: 0 } },
    { name: "天翼兵", tier: "中级", limit: "女性", growth: { hp: 10, str: 0, mag: 0, spd: 15, dex: 0, def: 0, res: 15, lck: 10, cha: 5 } },
    { name: "侍道", tier: "上级", growth: { hp: 15, str: 10, mag: 0, spd: 15, dex: 15, def: 0, res: 0, lck: 5, cha: 5 } },
    { name: "勇士", tier: "上级", growth: { hp: 20, str: 20, mag: 0, spd: 5, dex: 5, def: 5, res: 0, lck: 0, cha: 0 } },
    { name: "狙击手", tier: "上级", growth: { hp: 10, str: 10, mag: 0, spd: 5, dex: 20, def: 0, res: 0, lck: 10, cha: 5 } },
    { name: "铁甲骑兵", tier: "上级", unlock: "赛奥朵拉篇", growth: { hp: 30, str: 30, mag: 0, spd: 0, dex: 0, def: 30, res: 0, lck: 0, cha: 0 } },
    { name: "刀剑将领", tier: "最上级", unlock: "救世篇", growth: { hp: 25, str: 25, mag: 0, spd: 25, dex: 25, def: 15, res: 10, lck: 10, cha: 10 } },
  ];

  // 1) 男性 Lv37（>= Lv35 计入迪线可解锁上级，排除女性限定天翼兵、他线铁甲骑兵与救世篇刀剑将领）
  const dietrich = {
    name: "迪托利希",
    level: 24,
    planTo: 37,
    owned: ["剑客", "斗士", "士兵", "平民"],
    classChoices: ["恶棍", "土匪"],
    growth: [50, 45, 30, 50, 60, 40, 30, 50, 60],
    weights: [2, 5, 1, 5, 5, 3, 3, 2, 1],
    route: [["exam", "恶棍", 81.24]],
  };
  const gsD = RL.computeCharGrowthSummary(dietrich, { endLevel: 37, ci: { owned: dietrich.owned }, rows: [{ r: { exam: true, examCls: "恶棍" } }] }, classesList);
  assert.equal(gsD.personalTotal, 415);
  assert.equal(gsD.includesAdv, true);
  assert.equal(gsD.isFemale, false);
  assert.equal(gsD.scopeShort, "≤Lv37 含上级");
  assert.deepEqual(gsD.plannedPool, ["剑客", "斗士", "士兵", "平民", "恶棍"]);
  // 力：已有+已规划最高 55%(斗士)，理论上限 65%(勇士，排除他线铁甲骑兵与最上级刀剑将领)
  assert.equal(gsD.plannedMax[1].val, 55);
  assert.equal(gsD.plannedMax[1].topClass, "斗士");
  assert.equal(gsD.plannedMax[1].atCap, false);
  assert.equal(gsD.theoreticalMax[1].val, 65);
  assert.equal(gsD.theoreticalMax[1].topClass, "勇士");
  assert.equal(gsD.theoreticalMax[1].gap, 10);
  // 速：剑客与侍道均为 65%，理论上限同分优先已有职业剑客
  assert.equal(gsD.plannedMax[3].val, 65);
  assert.equal(gsD.plannedMax[3].atCap, true);
  assert.equal(gsD.theoreticalMax[3].val, 65);
  assert.equal(gsD.theoreticalMax[3].topClass, "剑客");
  assert.equal(gsD.theoreticalMax[3].gap, 0);
  // 魔防：排除女性限定天翼兵(+15%)，已有恶棍(+5%)即达理论上限 35%
  assert.equal(gsD.theoreticalMax[6].val, 35);
  assert.equal(gsD.theoreticalMax[6].topClass, "恶棍");

  // 若用户在网页中把恶棍考试改为升级（w.rows 无考试），plannedPool 应动态移除恶棍
  const gsDNoExam = RL.computeCharGrowthSummary(dietrich, { endLevel: 37, ci: { owned: dietrich.owned }, rows: [{ r: { exam: false } }] }, classesList);
  assert.deepEqual(gsDNoExam.plannedPool, ["剑客", "斗士", "士兵", "平民"]);
  assert.equal(gsDNoExam.plannedMax[6].val, 30);

  // 2) 女性 Lv34（< Lv35 不含上级，包含女性限定天翼兵）
  const esme = {
    name: "艾丝梅拉尔达",
    level: 21,
    planTo: 34,
    owned: ["士兵", "平民"],
    classChoices: ["天翼兵", "土匪"],
    growth: [50, 55, 20, 35, 35, 50, 25, 35, 25],
    weights: [2, 5, 1, 5, 5, 3, 3, 2, 1],
    route: [],
  };
  const gsE = RL.computeCharGrowthSummary(esme, { endLevel: 34, ci: { owned: esme.owned }, rows: [] }, classesList);
  assert.equal(gsE.includesAdv, false);
  assert.equal(gsE.isFemale, true);
  assert.equal(gsE.scopeShort, "≤Lv34 不含上级");
  // 力：不含上级勇士(+20%)，最高为中级土匪(+15% -> 70%)
  assert.equal(gsE.theoreticalMax[1].val, 70);
  assert.equal(gsE.theoreticalMax[1].topClass, "土匪");
  // 魔防：女性可考中级天翼兵(+15% -> 40%)
  assert.equal(gsE.theoreticalMax[6].val, 40);
  assert.equal(gsE.theoreticalMax[6].topClass, "天翼兵");
});

test("summarizeNextActions exposes levelsToAction and sortNextActionsByUrgency orders by nearest action then lower level", () => {
  const sample = [
    { name: "迪托利希", tier: "P0", strengthTier: "SS", curLv: 24, levelsToAction: 7, remainingCount: 14, immediate: { kind: "level" }, char: { isLord: true } },
    { name: "伊欧", tier: "P0", strengthTier: "A", curLv: 23, levelsToAction: 2, remainingCount: 15, immediate: { kind: "level" } },
    { name: "法毕欧", tier: "P1", strengthTier: "S", curLv: 20, levelsToAction: 2, remainingCount: 15, immediate: { kind: "level" } },
    { name: "努蒂奴", tier: "P2", strengthTier: "B", curLv: 16, levelsToAction: 2, remainingCount: 20, immediate: { kind: "level" } },
    { name: "杨界", tier: "P1", strengthTier: "S", curLv: 21, levelsToAction: 1, remainingCount: 16, immediate: { kind: "level" } },
    { name: "米迦艾拉", tier: "P0", strengthTier: "SS", curLv: 21, levelsToAction: 1, remainingCount: 16, immediate: { kind: "level" } },
    { name: "奇洛伊卡", tier: "P1", strengthTier: "S", curLv: 15, levelsToAction: 0, remainingCount: 21, immediate: { kind: "exam" } },
    { name: "乌尔坦德", tier: "P2", strengthTier: "C", curLv: 19, levelsToAction: 0, remainingCount: 17, immediate: { kind: "switch" } },
    { name: "艾丝梅拉尔达", tier: "P0", strengthTier: "S", curLv: 18, levelsToAction: null, remainingCount: 12, immediate: { kind: "level" } },
    { name: "路人甲", tier: "P2", strengthTier: "C", curLv: 10, levelsToAction: null, remainingCount: 0, immediate: { kind: "done" } },
    // Duplicate entry should be deduplicated
    { name: "努蒂奴", tier: "P2", strengthTier: "B", curLv: 99, levelsToAction: 99, remainingCount: 1, immediate: { kind: "level" } },
  ];
  const snapshotBefore = sample.map(x => x.name);
  const sorted = RL.sortNextActionsByUrgency(sample, "迪托利希");
  // Pure function: does not mutate original array
  assert.deepEqual(sample.map(x => x.name), snapshotBefore);
  assert.deepEqual(sorted.map(r => r.name), [
    // 0 级立刻行动：Lv15 奇洛伊卡 < Lv19 乌尔坦德
    "奇洛伊卡",
    "乌尔坦德",
    // 1 级后：同为 Lv21，按 P0 米迦艾拉 > P1 杨界
    "米迦艾拉",
    "杨界",
    // 2 级后：按当前等级升序 Lv16 努蒂奴 < Lv20 法毕欧 < Lv23 伊欧（即便 P 级不同也以等级低优先）
    "努蒂奴",
    "法毕欧",
    "伊欧",
    // 7 级后：迪托利希
    "迪托利希",
    // 无后续行动：全程直升未完成（艾丝梅拉尔达）排在全部完成（路人甲）之前
    "艾丝梅拉尔达",
    "路人甲",
  ]);

  // Verify summarizeNextActions populates levelsToAction directly from steps
  const chars = [
    {
      name: "直行者",
      tier: "P1",
      level: 15,
      planFrom: 15,
      curClass: "士兵",
      owned: ["士兵"],
      steps: [
        { key: "1", src: "plan", frm: 15, exam: false, cls: "士兵", opts: [{ classes: ["士兵"], owned: [true], gains: ["力"], cnt: 1, score: 5 }] },
        { key: "2", src: "plan", frm: 16, exam: false, cls: "士兵", opts: [{ classes: ["士兵"], owned: [true], gains: ["速"], cnt: 1, score: 5 }] },
      ],
    },
    {
      name: "两级考",
      tier: "P2",
      level: 18,
      planFrom: 18,
      curClass: "斗士",
      owned: ["斗士"],
      steps: [
        { key: "1", src: "plan", frm: 18, exam: false, cls: "斗士", opts: [{ classes: ["斗士"], owned: [true], gains: ["力"], cnt: 1, score: 5 }] },
        { key: "2", src: "plan", frm: 19, exam: false, cls: "斗士", opts: [{ classes: ["斗士"], owned: [true], gains: ["速"], cnt: 1, score: 5 }] },
        { key: "3", src: "plan", frm: 20, exam: true, cls: "恶棍", roll: 30, pct: 100, opts: [] },
      ],
    },
  ];
  const sum = RL.summarizeNextActions(chars, {}, {});
  const byName = new Map(sum.map(r => [r.name, r]));
  assert.equal(byName.get("直行者").levelsToAction, null);
  assert.equal(byName.get("两级考").levelsToAction, 2);
  const ord = RL.sortNextActionsByUrgency(sum);
  assert.deepEqual(ord.map(r => r.name), ["两级考", "直行者"]);
});

test("classifyClassSwitch, summarizeNextActions, and annotateRouteSwitches distinguish optional (same-growth) vs mandatory switches", () => {
  const michaelaLike = {
    name: "米迦艾拉",
    tier: "P0",
    strengthTier: "SS",
    level: 21,
    planFrom: 21,
    curClass: "平民",
    owned: ["斗士", "士兵", "平民"],
    route: [
      ["up", "斗士", 21, 22],
      ["up", "平民", 22, 23],
      ["up", "士兵", 23, 24],
      ["up", "斗士", 24, 26],
      ["up", "士兵", 26, 27],
    ],
    steps: [
      {
        key: "1", src: "plan", frm: 21, exam: false, cls: "斗士",
        eq: ["斗士", "士兵", "平民"],
        opts: [
          { classes: ["斗士", "士兵", "平民"], owned: [true, true, true], gains: ["HP", "力", "技", "防"], cnt: 4, score: 18 },
        ],
      },
      {
        key: "2", src: "plan", frm: 22, exam: false, cls: "平民",
        eq: ["平民"],
        opts: [
          { classes: ["平民"], owned: [true], gains: ["HP", "力", "速", "技", "防", "魅"], cnt: 6, score: 24 },
          { classes: ["斗士", "士兵"], owned: [true, true], gains: ["力", "速"], cnt: 2, score: 10 },
        ],
      },
      {
        key: "3", src: "plan", frm: 23, exam: false, cls: "士兵",
        eq: ["士兵"],
        opts: [
          { classes: ["士兵"], owned: [true], gains: ["HP", "力", "技", "防", "魔防"], cnt: 5, score: 20 },
          { classes: ["平民", "斗士"], owned: [true, true], gains: ["力", "技", "魔防"], cnt: 3, score: 12 },
        ],
      },
      {
        key: "4", src: "plan", frm: 24, exam: false, cls: "斗士",
        eq: ["斗士", "士兵", "平民"],
        opts: [
          { classes: ["斗士", "士兵", "平民"], owned: [true, true, true], gains: ["力", "速", "防", "魅"], cnt: 4, score: 16 },
        ],
      },
      {
        key: "5", src: "plan", frm: 25, exam: false, cls: "斗士",
        eq: ["斗士", "士兵", "平民"],
        opts: [
          { classes: ["斗士", "士兵", "平民"], owned: [true, true, true], gains: ["HP", "力", "防"], cnt: 3, score: 11 },
        ],
      },
      {
        key: "6", src: "plan", frm: 26, exam: false, cls: "士兵",
        eq: ["士兵"],
        opts: [
          { classes: ["士兵"], owned: [true], gains: ["HP", "力", "速", "技", "防", "魅"], cnt: 6, score: 24 },
          { classes: ["斗士", "平民"], owned: [true, true], gains: ["HP", "力", "速", "防", "魅"], cnt: 5, score: 19 },
        ],
      },
    ],
  };

  // Direct unit check on classifyClassSwitch
  const w = RL.walk(michaelaLike, {}, {});
  const swOpt = RL.classifyClassSwitch(w.rows[0], "平民");
  assert.equal(swOpt.isSwitch, true);
  assert.equal(swOpt.optional, true);
  assert.equal(swOpt.mandatory, false);
  assert.equal(swOpt.sameGrowth, true);
  assert.deepEqual(swOpt.altClasses, ["斗士", "士兵"]);
  assert.equal(swOpt.scoreDiff, 0);

  const swMand = RL.classifyClassSwitch(w.rows[2], "平民");
  assert.equal(swMand.isSwitch, true);
  assert.equal(swMand.optional, false);
  assert.equal(swMand.mandatory, true);
  assert.deepEqual(swMand.addedStats, ["HP", "防"]);
  assert.deepEqual(swMand.removedStats, []);
  assert.equal(swMand.cntDiff, 2);
  assert.equal(swMand.scoreDiff, 8);

  // summarizeNextActions: Lv21->22 optional switch is NOT a mandatory immediate stop;
  // keeping effective class 平民 skips Lv22->23 (already 平民) and lands on Lv23 平民->士兵 (2 levels away)
  const [row] = RL.summarizeNextActions([michaelaLike], {}, {});
  assert.equal(row.immediate.kind, "level");
  assert.equal(row.immediate.mandatory, false);
  assert.equal(row.immediate.optional, true);
  assert.equal(row.immediate.cls, "平民");
  assert.equal(row.immediate.optionalSwitch.toCls, "斗士");
  assert.deepEqual(row.immediate.optionalSwitch.altClasses, ["斗士", "士兵"]);
  assert.equal(RL.isImmediateActionRow(row), false);
  assert.equal(row.levelsToAction, 2);
  assert.equal(row.nextStop.kind, "switch");
  assert.equal(row.nextStop.mandatory, true);
  assert.equal(row.nextStop.lv, 23);
  assert.equal(row.nextStop.fromCls, "平民");
  assert.equal(row.nextStop.toCls, "士兵");
  assert.equal(row.nextStop.switchInfo.scoreDiff, 8);
  assert.equal(row.nextOptionalSwitch.lv, 21);
  assert.equal(row.nextOptionalSwitch.toCls, "斗士");

  // Trade-off switch (same cnt, different stats, even lower raw score due to balance rule) must still be mandatory
  const tradeoffChar = {
    name: "奇洛伊卡",
    tier: "P1",
    level: 20,
    planFrom: 20,
    curClass: "猎兵",
    owned: ["猎兵", "平民"],
    steps: [
      {
        key: "1", src: "plan", frm: 20, exam: false, cls: "平民",
        eq: ["平民"],
        opts: [
          { classes: ["猎兵"], owned: [true], gains: ["HP", "技"], cnt: 2, score: 7 },
          { classes: ["平民"], owned: [true], gains: ["HP", "力"], cnt: 2, score: 6 },
        ],
      },
    ],
  };
  const [tRow] = RL.summarizeNextActions([tradeoffChar], {}, {});
  assert.equal(tRow.immediate.kind, "switch");
  assert.equal(tRow.immediate.mandatory, true);
  assert.equal(tRow.levelsToAction, 0);
  assert.deepEqual(tRow.immediate.switchInfo.addedStats, ["力"]);
  assert.deepEqual(tRow.immediate.switchInfo.removedStats, ["技"]);
  assert.equal(tRow.immediate.switchInfo.scoreDiff, -1);

  // All-optional route yields levelsToAction === null (no mandatory stop)
  const allOptChar = {
    name: "纯可选",
    tier: "P2",
    level: 10,
    planFrom: 10,
    curClass: "平民",
    owned: ["平民", "斗士"],
    steps: [
      {
        key: "1", src: "plan", frm: 10, exam: false, cls: "斗士",
        eq: ["斗士", "平民"],
        opts: [{ classes: ["斗士", "平民"], owned: [true, true], gains: ["HP", "力"], cnt: 2, score: 6 }],
      },
    ],
  };
  const [optOnly] = RL.summarizeNextActions([allOptChar], {}, {});
  assert.equal(optOnly.immediate.kind, "level");
  assert.equal(optOnly.levelsToAction, null);
  assert.equal(optOnly.nextStop, null);
  assert.equal(optOnly.nextOptionalSwitch.toCls, "斗士");

  // annotateRouteSwitches accurately marks optional vs mandatory segments and skip-optional back-switches
  const ann = RL.annotateRouteSwitches(michaelaLike);
  assert.deepEqual(
    ann.map(a => [a.frm, a.to, a.cls, a.switchKind, a.alreadyIfSkippedOpt ? a.alreadyIfSkippedOpt.lv : null]),
    [
      [21, 22, "斗士", "optional", null],
      [22, 23, "平民", "mandatory", 21],
      [23, 24, "士兵", "mandatory", null],
      [24, 26, "斗士", "optional", null],
      [26, 27, "士兵", "mandatory", 24],
    ]
  );
});

test("isLowExamRoll and summarizeLowExamRolls highlight <20% exam rolls on level-ups and next overview", () => {
  assert.equal(RL.LOW_EXAM_ROLL_THRESHOLD, 20);
  assert.equal(RL.isLowExamRoll(0), true);
  assert.equal(RL.isLowExamRoll(15.49), true);
  assert.equal(RL.isLowExamRoll(19.99), true);
  assert.equal(RL.isLowExamRoll(20), false);
  assert.equal(RL.isLowExamRoll(20.01), false);
  assert.equal(RL.isLowExamRoll(null), false);
  assert.equal(RL.isLowExamRoll(""), false);

  const c = {
    name: "测试角色",
    level: 30,
    curClass: "剑客",
    owned: ["剑客", "斗士"],
    weights: [2, 5, 1, 5, 5, 3, 3, 2, 1],
    steps: [
      {
        key: "1", src: "plan", frm: 30, to: 31, cls: "剑客", roll: 15.49,
        opts: [{ classes: ["剑客"], owned: [true], gains: ["力", "速"], cnt: 2, score: 10 }],
      },
      {
        key: "2", src: "plan", frm: 31, to: 32, cls: "斗士", roll: 53.42,
        opts: [{ classes: ["斗士"], owned: [true], gains: ["HP", "力"], cnt: 2, score: 7 }],
      },
      {
        key: "3", src: "plan", frm: 32, to: 33, cls: "剑客", roll: 19.45,
        opts: [{ classes: ["剑客"], owned: [true], gains: ["速", "技"], cnt: 2, score: 10 }],
      },
    ],
  };
  const w = RL.walk(c, {}, {});
  const mx = RL.buildStepMatrixData(c, w);
  assert.equal(mx.stepRows[0].isLowExamRoll, true);
  assert.equal(mx.stepRows[1].isLowExamRoll, false);
  assert.equal(mx.stepRows[2].isLowExamRoll, true);
  assert.equal(mx.lowRollSummary.count, 2);
  assert.equal(mx.lowRollSummary.levelUpCount, 2);
  assert.deepEqual(mx.lowRollSummary.steps.map(s => s.lv), [30, 32]);

  const [nextRow] = RL.summarizeNextActions([c], {}, {});
  assert.equal(nextRow.immediate.kind, "level");
  assert.equal(nextRow.immediate.roll, 15.49);
  assert.equal(nextRow.immediate.isLowExamRoll, true);
});

test("computeDynamicStrWeight and stepWeightsAt enforce per-level dynamic STR=5 equation across all boundaries", () => {
  // 1) 余数 0..6 永不触发（跨 0~9、10~19、20~29）
  for (const base of [0, 10, 20]) {
    for (let rem = 0; rem <= 6; rem++) {
      const res = RL.computeDynamicStrWeight(2, base + rem, [0, 0, 0, 0, 0]);
      assert.equal(res.active, false);
      assert.equal(res.locked, false);
      assert.equal(res.weight, 2);
      assert.equal(res.remainder, rem);
    }
  }

  // 2) 余数 7..9：未来 5 级正常可达整十阈值时不触发，达不到时力权重恒为 5
  const miss10 = RL.computeDynamicStrWeight(1, 8, [1, 0, 0, 0, 0]);
  assert.equal(miss10.active, true);
  assert.equal(miss10.locked, true);
  assert.equal(miss10.weight, 5);
  assert.equal(miss10.nextThreshold, 10);
  assert.equal(miss10.projectedStr, 9);
  assert.match(miss10.note, /1→5/);

  const hit10 = RL.computeDynamicStrWeight(1, 8, [1, 0, 0, 0, 1]);
  assert.equal(hit10.active, false);
  assert.equal(hit10.weight, 1);
  assert.equal(hit10.projectedStr, 10);

  // 第 6 级才涨力（超出 5 级窗口）仍应触发
  const sixthLvOnly = RL.computeDynamicStrWeight(3, 19, [0, 0, 0, 0, 0, 1]);
  assert.equal(sixthLvOnly.active, true);
  assert.equal(sixthLvOnly.weight, 5);

  // 基础权重已是 5 且无法达标时，同样标记 active/locked = true（锁定为 5）
  const locked5 = RL.computeDynamicStrWeight(5, 27, [1, 1, 0, 0, 0]);
  assert.equal(locked5.active, true);
  assert.equal(locked5.locked, true);
  assert.equal(locked5.weight, 5);
  assert.match(locked5.note, /锁定 5/);

  const sw = RL.stepWeightsAt([2, 3, 1, 5, 4, 4, 3, 2, 1], 18, [0, 0, 0, 0, 1]);
  assert.deepEqual(sw.weights, [2, 5, 1, 5, 4, 4, 3, 2, 1]);
  assert.equal(sw.strInfo.active, true);
});

test("walk and buildStepMatrixData dynamically recompute per-level STR weights and preserve score conservation on user edits", () => {
  const c = {
    name: "杨界",
    level: 25,
    curClass: "牧师",
    owned: ["牧师", "重装步兵"],
    str0: 17,
    weights: [2, 3, 1, 5, 4, 4, 3, 2, 1],
    stats: [40, 17, 20, 22, 18, 18, 22, 15, 15],
    hist: { now: { raw: [40, 17, 18, 22, 18, 18, 20, 15, 15] } },
    dynamicStrRule: { enabled: true, modBase: 10, remainders: [7, 8, 9], lookaheadLevels: 5, forcedWeight: 5 },
    steps: [
      {
        // step 1: curStr=17, 未来 5 级正常最多 +2 到 19 < 20 -> 力权重=5（烘焙时已按 5 算：力+防 = 5+4 = 9 分；牧师 速+魔防 = 5+3 = 8 分）
        key: "1", src: "plan", exam: false, cls: "重装步兵", frm: 25,
        gains: ["力", "防"], cnt: 2, score: 9, strWeight: 5, dynStrActive: true,
        opts: [
          { classes: ["重装步兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 9 },
          { classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 },
        ],
      },
      {
        // step 2: 原路线 curStr=18 -> 仍达不到 20，力权重=5；重装步兵涨力+防=9 分，若切牧师在 step1 未涨力则 curStr=17 仍为 5
        key: "2", src: "plan", exam: false, cls: "重装步兵", frm: 26,
        gains: ["力", "防"], cnt: 2, score: 9, strWeight: 5, dynStrActive: true,
        opts: [
          { classes: ["重装步兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 9 },
          { classes: ["牧师"], owned: [true], gains: ["速", "技"], cnt: 2, score: 9 },
        ],
      },
      {
        // step 3: 原路线 curStr=19；且 lookahead 第 1 项可涨力 -> 正常 5 级可达 20！原烘焙 strWeight=3（重装 力+防 = 3+4 = 7 分）
        // 但如果用户在 step 1 手动改用「牧师」（少涨 1 点力），则到 step 3 时 curStr=18，未来 5 级仅 +1 到 19 < 20，
        // 此时 step 3 必须实时动态触发力权重 3->5，把重装步兵的得分从 7 动态重算为 9！
        key: "3", src: "plan", exam: false, cls: "重装步兵", frm: 27,
        gains: ["力", "防"], cnt: 2, score: 7, strWeight: 3, dynStrActive: false,
        opts: [
          { classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 },
          { classes: ["重装步兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 7 },
        ],
      },
    ],
    lookaheadOpts: [
      { step: 4, lv: 28, opts: [{ classes: ["重装步兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 7 }] },
      { step: 5, lv: 29, opts: [{ classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 }] },
      { step: 6, lv: 30, opts: [{ classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 }] },
      { step: 7, lv: 31, opts: [{ classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 }] },
      { step: 8, lv: 32, opts: [{ classes: ["牧师"], owned: [true], gains: ["速", "魔防"], cnt: 2, score: 8 }] },
    ],
  };

  // 默认路线：step 1 & 2 力权重=5，step 3 因 curStr=19 且 lookahead[0] 涨力可达 20 -> 力权重恢复为 3
  const w0 = RL.walk(c, {}, {});
  assert.equal(w0.rows[0].dynStr.weight, 5);
  assert.equal(w0.rows[1].dynStr.weight, 5);
  assert.equal(w0.rows[2].dynStr.weight, 3);
  assert.equal(w0.rows[2].r.score, 7);
  const mx0 = RL.buildStepMatrixData(c, w0);
  assert.equal(mx0.baseRow.score + mx0.remain.statScore, mx0.endRow.score);

  // 勾选第 1 步 done：含动态力权重加分（9 分而非静态 7 分）的 baseRow 与 endRow 依然严格守恒！
  const k1 = U.keyOf(c, c.steps[0]);
  const wDone1 = RL.walk(c, { [k1]: { done: true } }, {});
  const mxDone1 = RL.buildStepMatrixData(c, wDone1);
  assert.equal(mxDone1.endRow.score, mx0.endRow.score);
  assert.equal(mxDone1.baseRow.score + mxDone1.remain.statScore, mxDone1.endRow.score);

  // 用户在 step 1 改选「牧师」（不涨力）：step 3 的 curStr 变为 18（18+1=19<20），动态触发力权重 3->5，重装步兵从 7 分实时升为 9 分！
  const wEdit = RL.walk(c, { [k1]: { choice: "牧师" } }, {});
  assert.equal(wEdit.rows[2].dynStr.active, true);
  assert.equal(wEdit.rows[2].dynStr.weight, 5);
  assert.equal(wEdit.rows[2].r.score, 9);
  const mxEdit = RL.buildStepMatrixData(c, wEdit);
  assert.equal(mxEdit.baseRow.score + mxEdit.remain.statScore, mxEdit.endRow.score);
});

test("classifyClassSwitch extracts reasonTag and reasonNote for balance/build/dynamic-str mandatory switches", () => {
  // 1) 均衡补技（如努蒂奴 Lv18 飞鸵兵 → 重装步兵，+技 −速，-1 分）
  const balRow = {
    choice: "重装步兵",
    ownedBefore: ["重装步兵", "飞鸵兵", "平民"],
    r: { classes: ["重装步兵"], gains: ["HP", "技", "防", "魅"], cnt: 4, score: 10 },
    s: {
      cls: "重装步兵",
      note: "均衡：速20 比 力15 高 5；速20 比 技16 高 4，所以用重装步兵换飞鸵兵（多 技、少 速）",
      balanceDetail: {
        shortTag: "均衡补技",
        rawWeightsText: "力5/速5/技4",
        effWeightsText: "速5→4.25、技4→4.25",
        statsGapText: "裸速20>力15(+5)、裸速20>技16(+4)",
        gapThreshold: 3,
        balScorePick: 10.25,
        balScoreOrig: 10.25,
        isBalTie: true,
        tieRule: "同分按中级>初级破平选重装步兵",
      },
      opts: [
        { classes: ["飞鸵兵", "平民"], gains: ["HP", "速", "防", "魅"], cnt: 4, score: 11 },
        { classes: ["重装步兵"], gains: ["HP", "技", "防", "魅"], cnt: 4, score: 10 },
      ],
    },
  };
  const swBal = RL.classifyClassSwitch(balRow, "飞鸵兵");
  assert.equal(swBal.mandatory, true);
  assert.equal(swBal.scoreDiff, -1);
  assert.equal(swBal.reasonTag, "均衡补技");
  assert.match(swBal.reasonSummary, /原始 力5\/速5\/技4/);
  assert.match(swBal.reasonSummary, /速5→4\.25、技4→4\.25/);
  assert.match(swBal.reasonSummary, /10\.25=10\.25 平·同分按中级>初级破平选重装步兵/);
  assert.match(swBal.reasonNote, /均衡：速20/);

  // 2) 均衡 + 凑体格（复合标签）
  const comboRow = {
    choice: "平民",
    ownedBefore: ["猎兵", "平民"],
    r: { classes: ["平民"], gains: ["HP", "力"], cnt: 2, score: 6 },
    s: {
      cls: "平民",
      note: "均衡：速23 比 力16 高 7；体格：这一级比最高分少 1 分，换 1 点力量",
      opts: [
        { classes: ["猎兵"], gains: ["HP", "技"], cnt: 2, score: 7 },
        { classes: ["平民"], gains: ["HP", "力"], cnt: 2, score: 6 },
      ],
    },
  };
  const swCombo = RL.classifyClassSwitch(comboRow, "猎兵");
  assert.equal(swCombo.reasonTag, "均衡补力·凑体格");

  // 3) 动态力权重（含结构化 dynStrInfo）
  const dynRow = {
    choice: "重装步兵",
    ownedBefore: ["牧师", "重装步兵"],
    r: { classes: ["重装步兵"], gains: ["力", "防"], cnt: 2, score: 9 },
    s: {
      cls: "重装步兵",
      note: "动态力权重：当前裸力 17（÷10 余 7），未来 5 级正常 +1 仅到 18<20，力权重 3→5",
      dynStrInfo: {
        curStr: 17, remainder: 7, lookaheadLevels: 5, gainInWindow: 1,
        projectedStr: 18, nextThreshold: 20, baseWeight: 3, weight: 5,
      },
      opts: [
        { classes: ["牧师"], gains: ["速", "魔防"], cnt: 2, score: 8 },
        { classes: ["重装步兵"], gains: ["力", "防"], cnt: 2, score: 9 },
      ],
    },
  };
  const swDyn = RL.classifyClassSwitch(dynRow, "牧师");
  assert.equal(swDyn.reasonTag, "动态力权重");
  assert.match(swDyn.reasonSummary, /裸力17\(÷10余7\)/);
  assert.match(swDyn.reasonSummary, /力权重 3→5/);
});

test("applyClassSwitchOnly updates current class without leveling up, clearing immediate switch while keeping next level-up intact", () => {
  const nut = {
    name: "努蒂奴",
    tier: "P2",
    strengthTier: "B",
    level: 18,
    curClass: "飞鸵兵",
    owned: ["飞鸵兵", "重装步兵", "平民"],
    planFrom: 18,
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "重装步兵", frm: 18,
        gains: ["HP", "技", "防", "魅"], cnt: 4, score: 10,
        opts: [
          { classes: ["飞鸵兵"], owned: [true], gains: ["HP", "速", "防", "魅"], cnt: 4, score: 11 },
          { classes: ["重装步兵"], owned: [true], gains: ["HP", "技", "防", "魅"], cnt: 4, score: 10 },
        ],
      },
      {
        key: "2", src: "plan", exam: false, cls: "飞鸵兵", frm: 19,
        gains: ["HP", "力", "速"], cnt: 3, score: 12,
        opts: [
          { classes: ["飞鸵兵"], owned: [true], gains: ["HP", "力", "速"], cnt: 3, score: 12 },
          { classes: ["重装步兵"], owned: [true], gains: ["HP", "力", "防"], cnt: 3, score: 10 },
        ],
      },
    ],
  };

  // 初始：Lv18 飞鸵兵 -> 当级必须换职 重装步兵
  const w0 = RL.walk(nut, {}, {});
  assert.equal(w0.cur, "飞鸵兵");
  const s0 = RL.summarizeNextActions([nut], {}, {})[0];
  assert.equal(s0.immediate.kind, "switch");
  assert.equal(s0.levelsToAction, 0);

  // 仅确认已换职（未升级）：等级保持 Lv18，当前职业变为重装步兵，立刻要做变为「直升 Lv18→19」，下次停下变为「1 级后 Lv19 换飞鸵兵」
  const nextCi = RL.applyClassSwitchOnly(nut, w0, "重装步兵");
  assert.equal(nextCi.level, 18);
  assert.equal(nextCi.curClass, "重装步兵");
  assert.equal(nextCi.curClassLv, 18);

  const infoMap = { [U.slug(nut)]: nextCi };
  const w1 = RL.walk(nut, {}, infoMap);
  assert.equal(w1.cur, "重装步兵");
  assert.equal(w1.rows[0].done, false);
  const s1 = RL.summarizeNextActions([nut], {}, infoMap)[0];
  assert.equal(s1.curLv, 18);
  assert.equal(s1.curClass, "重装步兵");
  assert.equal(s1.immediate.kind, "level");
  assert.equal(s1.levelsToAction, 1);
  assert.equal(s1.nextStop.kind, "switch");
  assert.equal(s1.nextStop.lv, 19);
  assert.equal(s1.nextStop.toCls, "飞鸵兵");
});

test("analyzeStepHighWeightTradeoffs lists weight>=4 tradeoffs only when current choice does not dominate all alternatives", () => {
  // 权重：[HP=2, 力=5, 魔=1, 速=5, 技=5, 防=2, 魔防=2, 幸=2, 魅=1] -> 权重≥4 为 力/速/技
  const w = [2, 5, 1, 5, 5, 2, 2, 2, 1];
  const vec = gains => U.statVec(gains);

  // 1) 当前选项全包其他所有选项（所有 9 维均 ≥ 备选）-> dominatesAll=true, hasTradeoff=false
  const domRes = RL.analyzeStepHighWeightTradeoffs(
    vec(["HP", "力", "速", "技", "防"]),
    [
      { kind: "owned", isCurrent: true, classes: ["弓箭手"], vec: vec(["HP", "力", "速", "技", "防"]), dScore: 0 },
      { kind: "owned", isCurrent: false, classes: ["斗士"], vec: vec(["HP", "力", "速"]), dScore: -7 },
      { kind: "need", isCurrent: false, classes: ["剑客"], vec: vec(["速", "技"]), dScore: -9 },
    ],
    w
  );
  assert.equal(domRes.dominatesAll, true);
  assert.equal(domRes.hasTradeoff, false);
  assert.deepEqual(domRes.all, []);

  // 2) 未全包但仅在低权重（<4，如 魅=1 / 幸=2）落后 -> dominatesAll=false 但无权重≥4 取舍
  const lowOnly = RL.analyzeStepHighWeightTradeoffs(
    vec(["HP", "速", "技", "防"]),
    [
      { kind: "owned", isCurrent: true, classes: ["弓箭手"], vec: vec(["HP", "速", "技", "防"]), dScore: 0 },
      { kind: "need", isCurrent: false, classes: ["轻骑兵"], vec: vec(["HP", "速", "技", "防", "魅"]), dScore: 1 },
    ],
    w
  );
  assert.equal(lowOnly.dominatesAll, false);
  assert.equal(lowOnly.hasTradeoff, false);
  assert.deepEqual(lowOnly.all, []);

  // 3) 经典权≥4 取舍 + 同桶 Pareto 精简 + 未考已被已有覆盖去重：
  //    当前选弓箭手(HP 速 技 防 幸)，已有斗士(+力 −技)，未考战车兵(+力，严格优于已有斗士，应保留)，
  //    未考士兵/重装(+力 −技，已被已有斗士覆盖，应去重)
  const mixed = RL.analyzeStepHighWeightTradeoffs(
    vec(["HP", "速", "技", "防", "幸"]),
    [
      { kind: "owned", isCurrent: true, classes: ["弓箭手"], vec: vec(["HP", "速", "技", "防", "幸"]), dScore: 0 },
      { kind: "owned", isCurrent: false, classes: ["斗士"], vec: vec(["HP", "力", "速", "防"]), dScore: -2 },
      { kind: "need", isCurrent: false, classes: ["战车兵"], vec: vec(["HP", "力", "速", "技", "防", "幸"]), dScore: 5 },
      { kind: "need", isCurrent: false, classes: ["轻骑兵"], vec: vec(["HP", "力", "速", "防", "幸"]), dScore: 0 },
      { kind: "need", isCurrent: false, classes: ["士兵", "重装步兵"], vec: vec(["HP", "力", "速", "防"]), dScore: -2 },
    ],
    w
  );
  assert.equal(mixed.dominatesAll, false);
  assert.equal(mixed.hasTradeoff, true);
  assert.deepEqual(mixed.highWeightStats, ["力", "速", "技"]);
  assert.equal(mixed.owned.length, 1);
  assert.equal(mixed.owned[0].clsShort, "斗士");
  assert.equal(mixed.owned[0].diffText, "+力 −技");
  assert.equal(mixed.owned[0].dScore, -2);
  assert.equal(mixed.unowned.length, 1);
  assert.equal(mixed.unowned[0].clsShort, "战车兵");
  assert.equal(mixed.unowned[0].diffText, "+力");
  assert.equal(mixed.unowned[0].dScore, 5);

  // 4) 同桶内严格高权支配精简：未考剑客/恶棍(+速+技 −魔) 支配 未考土匪(+技 −魔)
  const wMage = [2, 1, 4, 5, 5, 2, 2, 3, 1];
  const mageRes = RL.analyzeStepHighWeightTradeoffs(
    vec(["HP", "魔", "防", "魔防"]),
    [
      { kind: "owned", isCurrent: true, classes: ["萨满巫师"], vec: vec(["HP", "魔", "防", "魔防"]), dScore: 0 },
      { kind: "need", isCurrent: false, classes: ["剑客", "恶棍"], vec: vec(["速", "技", "防"]), dScore: -1 },
      { kind: "need", isCurrent: false, classes: ["土匪"], vec: vec(["技", "防"]), dScore: -3 },
    ],
    wMage
  );
  assert.equal(mageRes.unowned.length, 1);
  assert.equal(mageRes.unowned[0].clsShort, "剑客/恶棍");
  assert.equal(mageRes.unowned[0].diffText, "+速+技 −魔");

  // 5) buildStepMatrixData 集成：动态力权重 3→5 生效时，「力」应自动纳入权重≥4 取舍
  const cDyn = {
    name: "动态测试角色",
    level: 25,
    curClass: "牧师",
    owned: ["牧师", "重装步兵"],
    str0: 17,
    weights: [2, 3, 5, 5, 5, 3, 3, 2, 1],
    dynamicStrRule: { enabled: true, modBase: 10, remainders: [7, 8, 9], lookaheadLevels: 5, forcedWeight: 5 },
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "牧师", frm: 25,
        gains: ["速", "防"], cnt: 2, score: 8, strWeight: 5, dynStrActive: true,
        opts: [
          { classes: ["牧师"], owned: [true], gains: ["速", "防"], cnt: 2, score: 8 },
          { classes: ["重装步兵"], owned: [true], gains: ["力", "防"], cnt: 2, score: 8 },
        ],
      },
    ],
    lookaheadOpts: [],
  };
  const wDyn = RL.walk(cDyn, {}, {});
  const mxDyn = RL.buildStepMatrixData(cDyn, wDyn);
  const ht = mxDyn.stepRows[0].hwTradeoff;
  assert.equal(ht.hasTradeoff, true);
  assert.ok(ht.highWeightStats.includes("力"), "动态力权重升至 5 时应纳入权重≥4 属性");
  assert.equal(ht.owned[0].clsShort, "重装步兵");
  assert.equal(ht.owned[0].diffText, "+力 −速");
});

test("walk re-optimizes downstream steps and reflects newly examined class as owned on all subsequent rows", () => {
  // 模拟奇洛伊卡 Lv20：原规划 S1 猎兵升级、S2 斗士升级、S3 考弓箭手、S4 猎兵升级（若考了恶棍则恶棍 12分 > 猎兵 7分）
  const chiloica = {
    name: "奇洛伊卡",
    tier: "P1",
    level: 20,
    planFrom: 20,
    curClass: "猎兵",
    owned: ["猎兵", "斗士", "平民"],
    required: ["弓箭手"],
    tieOrder: ["恶棍", "弓箭手"],
    lockStrWeight: true,
    str0: 16,
    weights: [2, 5, 1, 5, 5, 2, 2, 2, 1],
    hist: { now: { raw: [36, 16, 8, 22, 19, 11, 7, 12, 7] } },
    dynamicStrRule: { enabled: true, modBase: 10, remainders: [7, 8, 9], lookaheadLevels: 5, forcedWeight: 5 },
    steps: [
      {
        key: "1", src: "plan", frm: 20, exam: false, cls: "猎兵", roll: 82.65,
        gains: ["HP", "技"], cnt: 2, score: 7, strWeight: 5,
        opts: [
          { classes: ["弓箭手", "战车兵"], owned: [false, false], gains: ["HP", "技", "防"], cnt: 3, score: 9 },
          { classes: ["猎兵", "恶棍"], owned: [true, false], gains: ["HP", "技"], cnt: 2, score: 7 },
        ],
        routes: { roll: 82.65, exams: [{ cls: "恶棍", tier: "中级", pct: 100, pass: true }, { cls: "弓箭手", tier: "中级", pct: 100, pass: true }] },
      },
      {
        key: "2", src: "plan", frm: 21, exam: false, cls: "猎兵", roll: 48.11,
        gains: ["HP", "速", "技", "防"], cnt: 4, score: 14, strWeight: 5,
        opts: [
          { classes: ["恶棍", "弓箭手", "猎兵"], owned: [false, false, true], gains: ["HP", "速", "技", "防"], cnt: 4, score: 14 },
        ],
      },
      {
        key: "3", src: "plan", frm: 22, exam: true, cls: "弓箭手", roll: 67.11, pct: 100,
        opts: [
          { classes: ["弓箭手", "恶棍", "猎兵"], owned: [false, false, true], gains: ["防", "魔防"], cnt: 2, score: 4 },
        ],
        routes: { roll: 67.11, exams: [{ cls: "弓箭手", tier: "中级", pct: 100, pass: true }, { cls: "恶棍", tier: "中级", pct: 100, pass: true }] },
      },
      {
        key: "4", src: "plan", frm: 22, exam: false, cls: "弓箭手", roll: 3.81,
        gains: ["HP", "力"], cnt: 2, score: 7, strWeight: 5,
        opts: [
          // 注意：烘焙时 g.owned 标记 弓箭手=true、恶棍=false
          { classes: ["恶棍"], owned: [false], gains: ["HP", "力", "速"], cnt: 3, score: 12 },
          { classes: ["弓箭手", "猎兵"], owned: [true, true], gains: ["HP", "力"], cnt: 2, score: 7 },
        ],
      },
    ],
  };

  // 1) 默认规划：S4 用弓箭手（7 分），恶棍在未考桶；永久锁力权重=5
  const w0 = RL.walk(chiloica, {}, {});
  assert.equal(w0.rows[0].dynStr.weight, 5);
  assert.equal(w0.rows[0].dynStr.locked, true);
  assert.equal(w0.rows[3].choice, "弓箭手");
  assert.equal(w0.rows[3].autoReoptimized, false);
  const mx0 = RL.buildStepMatrixData(chiloica, w0);
  assert.ok(mx0.stepRows[3].altGroups[0].need.includes("恶棍"));
  assert.equal(mx0.stepRows[3].altGroups[0].have.length, 0);

  // 2) 在 S1 手动改为「考试（到 恶棍）」：
  //    - S2..S4 的 ownedBefore 全部包含「恶棍」；
  //    - S2 同分升级因中级 恶棍 > 初级 猎兵 自动联动重算为 恶棍；
  //    - S3 仍未拥有弓箭手，保持考弓箭手；
  //    - S4 自动联动重算为「恶棍」(12 分 > 7 分)，且 altGroups 中恶棍显示在「已有」而非「要先考试」！
  const k1 = U.keyOf(chiloica, chiloica.steps[0]);
  const w1 = RL.walk(chiloica, { [k1]: { choice: "exam:恶棍" } }, {});
  assert.equal(w1.rows[0].userModified, true);
  assert.equal(w1.rows[0].r.exam, true);
  assert.equal(w1.rows[0].r.examCls, "恶棍");
  for (let i = 1; i < 4; i++) {
    assert.ok(w1.rows[i].ownedBefore.includes("恶棍"), `S${i + 1} 应显示恶棍为已有职业`);
  }
  assert.equal(w1.rows[1].choice, "恶棍");
  assert.equal(w1.rows[1].autoReoptimized, true);
  assert.equal(w1.rows[1].userModified, false);
  assert.equal(w1.rows[2].r.exam, true);
  assert.equal(w1.rows[2].r.examCls, "弓箭手");
  assert.equal(w1.rows[3].choice, "恶棍");
  assert.equal(w1.rows[3].r.score, 12);
  assert.equal(w1.rows[3].autoReoptimized, true);
  assert.equal(w1.rows[3].userModified, false);
  const mx1 = RL.buildStepMatrixData(chiloica, w1);
  assert.ok(mx1.stepRows[3].altGroups[0].have.includes("恶棍"));
  assert.equal(mx1.stepRows[3].altGroups[0].need.length, 0);

  // 3) 在 S1 手动提前考「弓箭手」：原定 S3 考弓箭手已重复 → S3 自动转为升级（不再重复考试）！
  const w2 = RL.walk(chiloica, { [k1]: { choice: "exam:弓箭手" } }, {});
  assert.ok(w2.rows[1].ownedBefore.includes("弓箭手"));
  assert.equal(Boolean(w2.rows[2].r.exam), false, "S3 原定弓箭手考试已被 S1 提前考过，应自动转为升级");
  assert.equal(w2.rows[2].choice, "弓箭手");
  assert.equal(w2.rows[2].autoReoptimized, true);

  // 4) 取消 S3 原定弓箭手考试（改为 猎兵 升级）：S4 烘焙的 g.owned[弓箭手]=true 不得再误把弓箭手标成「已有」，且 S4 自动切回已有 猎兵（不报 missing）！
  const k3 = U.keyOf(chiloica, chiloica.steps[2]);
  const w3 = RL.walk(chiloica, { [k3]: { choice: "猎兵" } }, {});
  assert.equal(w3.rows[3].ownedBefore.includes("弓箭手"), false);
  assert.equal(w3.rows[3].choice, "猎兵");
  assert.equal(Boolean(w3.rows[3].missing), false);
  const mx3 = RL.buildStepMatrixData(chiloica, w3);
  const s4Grp = mx3.stepRows[3].altGroups[1];
  assert.ok(s4Grp.have.includes("猎兵"));
  assert.ok(s4Grp.need.includes("弓箭手"), "取消前置弓箭手考试后，S4 弓箭手必须退回「要先考试」");
});

test("groupStepNoteSegments 按 状态→乱数→操作→收益→权重→取舍 分段并过滤空项", () => {
  const groups = RL.groupStepNoteSegments([
    { cat: "tradeoff", html: "<span>权≥4取舍</span>" },
    { cat: "seed", html: "<span>判定 10.75%</span>" },
    { cat: "weight", html: "" },
    { cat: "gain", html: "<span>体格+1</span>" },
    { cat: "status", html: "<span>⚡ 联动重算</span>" },
    { cat: "seed", html: "<span>估 18%</span>" },
    { cat: "action", html: "<span>⭐ 推荐转 卫士</span>" },
    { cat: "unknown_cat", html: "<span>自定义操作</span>" },
    null,
  ]);
  assert.deepEqual(
    groups.map(g => [g.id, g.label, g.items.length]),
    [
      ["status", "状态", 1],
      ["seed", "乱数", 2],
      ["action", "操作", 2],
      ["gain", "收益", 1],
      ["tradeoff", "取舍", 1],
    ]
  );
  assert.deepEqual(RL.groupStepNoteSegments([]), []);
});

test("inferTrainRanks / sortUnownedByReachability / formatClassGroupLabel 保证 0 训职业优先且不静默截断同分职业", () => {
  // 1) inferTrainRanks: 优先读取显式 trainRanks，否则解析「（N 段）」求和
  assert.equal(RL.inferTrainRanks({ trainRanks: 0, train: [] }), 0);
  assert.equal(RL.inferTrainRanks({ trainRanks: 4, train: ["格斗术 E→C（4 段）"] }), 4);
  assert.equal(RL.inferTrainRanks({ train: ["重装术 E→E+（1 段）", "枪术 E→C（4 段）（任选一项）"] }), 5);
  assert.equal(RL.inferTrainRanks({ train: [] }), 0);
  assert.equal(RL.inferTrainRanks(null), 0);

  // 2) sortUnownedByReachability: 艾丝 S2 实景——同为中级时 0 训 100% 骑甲鸵兵必须严格排在 4 训 8% 斗拳手之前，且上级依然排在中级之前
  const tierMap = { "勇士": "上级", "斗拳手": "中级", "骑甲鸵兵": "中级", "剑客": "中级", "士兵": "初级" };
  const routeExams = [
    { cls: "斗拳手", tier: "中级", pct: 100, curPct: 8, pass: true, train: ["格斗术 E→C（4 段）"], trainRanks: 4 },
    { cls: "骑甲鸵兵", tier: "中级", pct: 100, curPct: 100, pass: true, train: [], trainRanks: 0 },
    { cls: "剑客", tier: "中级", pct: 100, curPct: 50, pass: true, train: ["剑术 D+→C（1 段）"], trainRanks: 1 },
    { cls: "勇士", tier: "上级", pct: 50, curPct: 18, pass: false, train: ["斧术 C+→B（1 段）"], trainRanks: 1 },
    { cls: "士兵", tier: "初级", pct: 100, curPct: 100, pass: true, train: [], trainRanks: 0 },
  ];
  assert.deepEqual(
    RL.sortUnownedByReachability(["士兵", "斗拳手", "剑客", "骑甲鸵兵", "勇士"], routeExams, 96.19, tierMap),
    ["勇士", "骑甲鸵兵", "剑客", "斗拳手", "士兵"],
    "必须保持 阶级降序 → 不练即过(curPass) → 可过(pass) → 训练段数升序"
  );

  // 3) formatClassGroupLabel: ≤3 职完整并列，≥4 职标明「等N职」且保留完整 full
  assert.deepEqual(RL.formatClassGroupLabel(["骑甲鸵兵", "斗拳手"]), {
    short: "骑甲鸵兵 / 斗拳手",
    full: "骑甲鸵兵 / 斗拳手",
    hiddenCount: 0,
    total: 2,
  });
  assert.deepEqual(RL.formatClassGroupLabel(["骑甲鸵兵", "剑客", "斗拳手"]), {
    short: "骑甲鸵兵 / 剑客 / 斗拳手",
    full: "骑甲鸵兵 / 剑客 / 斗拳手",
    hiddenCount: 0,
    total: 3,
  });
  assert.deepEqual(RL.formatClassGroupLabel(["轻骑兵", "骑甲鸵兵", "天翼兵", "飞鸵兵"]), {
    short: "轻骑兵 / 骑甲鸵兵 / 天翼兵 等4职",
    full: "轻骑兵 / 骑甲鸵兵 / 天翼兵 / 飞鸵兵",
    hiddenCount: 1,
    total: 4,
  });

  // 4) buildStepMatrixData & collectEarlyExamShortcuts 集成：同分未考组把 0 训骑甲鸵兵排首位且快捷试改 0 训优先
  const esm = {
    name: "艾丝梅拉尔达",
    level: 24,
    planFrom: 24,
    curClass: "飞鸵兵",
    owned: ["飞鸵兵", "天翼兵", "平民"],
    weights: [2, 5, 1, 5, 4, 3, 2, 2, 1],
    steps: [
      {
        key: "1", src: "plan", frm: 24, exam: false, cls: "飞鸵兵", roll: 96.19,
        gains: ["速", "技"], cnt: 2, score: 9,
        opts: [{ classes: ["飞鸵兵"], owned: [true], gains: ["速", "技"], cnt: 2, score: 9 }],
        routes: {
          roll: 96.19,
          exams: [
            { cls: "斗拳手", tier: "中级", pct: 100, curPct: 8, pass: true, train: ["格斗术 E→C（4 段）"], trainRanks: 4 },
            { cls: "骑甲鸵兵", tier: "中级", pct: 100, curPct: 100, pass: true, train: [], trainRanks: 0 },
          ],
        },
      },
      {
        key: "2", src: "plan", frm: 25, exam: false, cls: "飞鸵兵", roll: 40.0,
        gains: ["HP", "力", "速", "技", "幸"], cnt: 5, score: 20,
        opts: [
          { classes: ["斗拳手", "骑甲鸵兵"], owned: [false, false], gains: ["HP", "力", "速", "技", "防", "幸"], cnt: 6, score: 23 },
          { classes: ["飞鸵兵", "天翼兵"], owned: [true, true], gains: ["HP", "力", "速", "技", "幸"], cnt: 5, score: 20 },
        ],
        routes: {
          roll: 40.0,
          exams: [
            { cls: "斗拳手", tier: "中级", pct: 100, curPct: 8, pass: true, train: ["格斗术 E→C（4 段）"], trainRanks: 4 },
            { cls: "骑甲鸵兵", tier: "中级", pct: 100, curPct: 100, pass: true, train: [], trainRanks: 0 },
          ],
        },
      },
    ],
  };
  const wEsm = RL.walk(esm, {}, {});
  const mxEsm = RL.buildStepMatrixData(esm, wEsm, null, U.DEFAULT_STATS, tierMap);
  const s2Row = mxEsm.stepRows[1];
  assert.deepEqual(s2Row.bestOtherUnowned.need, ["骑甲鸵兵", "斗拳手"]);
  const needRow = s2Row.altRows.find(r => r.kind === "need");
  assert.deepEqual(needRow.passInfo.classes, ["骑甲鸵兵", "斗拳手"]);
  assert.equal(needRow.passInfo.label.short, "骑甲鸵兵 / 斗拳手");
  assert.equal(needRow.passInfo.trainRanks, 0);
  const shortcuts = RL.collectEarlyExamShortcuts(esm, wEsm, esm.steps[1], s2Row.altGroups.find(g => g.isCurrent), s2Row.row.ownedBefore);
  assert.deepEqual(shortcuts.map(x => x.cls), ["骑甲鸵兵", "斗拳手"], "同分快捷联动试改应把 0 训骑甲鸵兵排在 4 训斗拳手前面");
  assert.equal(shortcuts[0].trainRanks, 0);
  assert.equal(shortcuts[1].trainRanks, 4);

  // 5) analyzeStepHighWeightTradeoffs: 3 职全展、4 职标明「等4职」
  const vec = gs => U.DEFAULT_STATS.map(st => (gs.includes(st) ? 1 : 0));
  const hw4 = RL.analyzeStepHighWeightTradeoffs(
    vec(["HP", "速"]),
    [
      { kind: "owned", isCurrent: true, classes: ["飞鸵兵"], vec: vec(["HP", "速"]), dScore: 0 },
      { kind: "need", isCurrent: false, classes: ["轻骑兵", "骑甲鸵兵", "天翼兵"], vec: vec(["HP", "力", "速"]), dScore: 5 },
      { kind: "need", isCurrent: false, classes: ["剑客", "恶棍", "土匪", "斗拳手"], vec: vec(["HP", "技", "速"]), dScore: 4 },
    ],
    [2, 5, 1, 5, 4, 3, 2, 2, 1]
  );
  assert.equal(hw4.unowned[0].clsShort, "轻骑兵/骑甲鸵兵/天翼兵");
  assert.equal(hw4.unowned[1].clsShort, "剑客/恶棍/土匪等4职");
});

test("buildStepMatrixData 剔除单纯变差（被当前选择9维支配）的已有职业，并准确标注 allOthersSameOrWorse", () => {
  const c = {
    name: "支配测试角色",
    level: 30,
    planFrom: 30,
    curClass: "斗士",
    owned: ["斗士", "剑客", "平民"],
    weights: [2, 5, 1, 5, 4, 3, 2, 2, 1],
    steps: [
      // S1: 斗士 9 维严格支配所有已有与未考职业（其余全为相同或单纯变差）
      {
        key: "1", src: "plan", frm: 30, exam: false, cls: "斗士", roll: 50,
        gains: ["HP", "力", "技", "幸", "魅"], cnt: 5, score: 14,
        opts: [
          { classes: ["斗士"], owned: [true], gains: ["HP", "力", "技", "幸", "魅"], cnt: 5, score: 14 },
          { classes: ["剑客", "平民"], owned: [true, true], gains: ["HP", "技", "幸", "魅"], cnt: 4, score: 9 },
          { classes: ["弓箭手"], owned: [false], gains: ["HP", "技"], cnt: 2, score: 6 },
        ],
      },
      // S2: 已有职业存在真实互换取舍（+魅 −防，非单纯变差），应保留 bestOtherOwned 且 allOthersSameOrWorse=false
      {
        key: "2", src: "plan", frm: 31, exam: false, cls: "斗士", roll: 50,
        gains: ["HP", "力", "防"], cnt: 3, score: 10,
        opts: [
          { classes: ["斗士"], owned: [true], gains: ["HP", "力", "防"], cnt: 3, score: 10 },
          { classes: ["剑客"], owned: [true], gains: ["HP", "力", "魅"], cnt: 3, score: 8 },
          { classes: ["平民"], owned: [true], gains: ["HP", "力"], cnt: 2, score: 7 },
        ],
      },
      // S3: 全职业同成长
      {
        key: "3", src: "plan", frm: 32, exam: false, cls: "斗士", roll: 50,
        gains: ["HP", "力"], cnt: 2, score: 7,
        opts: [
          { classes: ["斗士", "剑客", "平民", "弓箭手"], owned: [true, true, true, false], gains: ["HP", "力"], cnt: 2, score: 7 },
        ],
      },
    ],
  };
  const w = RL.walk(c, {}, {});
  const mx = RL.buildStepMatrixData(c, w);

  // S1: 剑客/平民只是少了力，属单纯变差，不应进入 bestOtherOwned；全职业相同或严格更差 -> allOthersSameOrWorse=true
  assert.equal(mx.stepRows[0].bestOtherOwned, null, "单纯变差的已有职业不应放进 bestOtherOwned");
  assert.equal(mx.stepRows[0].bestOtherUnowned, null);
  assert.equal(mx.stepRows[0].allOthersSameOrWorse, true);

  // S2: 剑客多魅少防属于真实取舍，应保留为 bestOtherOwned；平民纯少防不入选
  assert.ok(mx.stepRows[1].bestOtherOwned, "存在真实属性互换的已有职业应保留");
  assert.deepEqual(mx.stepRows[1].bestOtherOwned.have, ["剑客"]);
  assert.equal(mx.stepRows[1].allOthersSameOrWorse, false);

  // S3: 全职业同成长
  assert.equal(mx.stepRows[2].bestOtherOwned, null);
  assert.equal(mx.stepRows[2].allOthersSameOrWorse, true);
});

test("collectNonDominatedTradeoffs 显性保留全部9维非支配互换（含低权未考项）并执行9维Pareto精简与已有支配去重", () => {
  assert.equal(typeof RL.collectNonDominatedTradeoffs, "function", "route_logic 应导出 collectNonDominatedTradeoffs");
  const vec = gs => U.DEFAULT_STATS.map(st => (gs.includes(st) ? 1 : 0));

  // 1) 模拟诺克裘拉 S8：战车兵(+魅 −HP · -2分) 9维严格支配 天翼兵/轻骑兵(+魅 −HP−防 · -5分)，仅保留战车兵
  const resPareto = RL.collectNonDominatedTradeoffs(
    vec(["HP", "力", "速", "防"]),
    [
      { kind: "owned", isCurrent: true, classes: ["斗拳手"], vec: vec(["HP", "力", "速", "防"]), dScore: 0, dCnt: 0 },
      { kind: "owned", isCurrent: false, classes: ["平民"], vec: vec(["HP", "力", "速"]), dScore: -3, dCnt: -1 },
      { kind: "need", isCurrent: false, classes: ["战车兵"], vec: vec(["力", "速", "防", "魅"]), dScore: -2, dCnt: 0 },
      { kind: "need", isCurrent: false, classes: ["天翼兵", "轻骑兵"], vec: vec(["力", "速", "魅"]), dScore: -5, dCnt: -1 },
    ]
  );
  assert.equal(resPareto.hasAny, true);
  assert.deepEqual(resPareto.owned, [], "单纯少防的平民应被剔除");
  assert.equal(resPareto.unowned.length, 1, "被战车兵9维严格支配的天翼兵/轻骑兵应被Pareto精简");
  assert.equal(resPareto.unowned[0].clsShort, "战车兵");
  assert.equal(resPareto.unowned[0].diffText, "+魅 −HP");
  assert.equal(resPareto.unowned[0].dScore, -2);

  // 2) 模拟哥莱亚斯 S5：已有 平民(+魔防+幸 −技 · +1分) 与未考6职同9维向量，未考应被已有去重不刷屏
  const resOwnDom = RL.collectNonDominatedTradeoffs(
    vec(["HP", "力", "技", "防", "魅"]),
    [
      { kind: "owned", isCurrent: true, classes: ["重装步兵"], vec: vec(["HP", "力", "技", "防", "魅"]), dScore: 0, dCnt: 0 },
      { kind: "owned", isCurrent: false, classes: ["平民"], vec: vec(["HP", "力", "防", "魔防", "幸", "魅"]), dScore: 1, dCnt: 1 },
      { kind: "need", isCurrent: false, classes: ["剑客", "恶棍", "弓箭手", "士兵"], vec: vec(["HP", "力", "防", "魔防", "幸", "魅"]), dScore: 1, dCnt: 1 },
    ]
  );
  assert.equal(resOwnDom.owned.length, 1);
  assert.equal(resOwnDom.owned[0].clsShort, "平民");
  assert.equal(resOwnDom.owned[0].diffText, "+魔防+幸 −技");
  assert.equal(resOwnDom.unowned.length, 0, "与已有职业完全同9维（或被已有支配）的未考职业应去重");

  // 3) 模拟杨界 S11 低权互换：主教(+魔防 −防 · 0分) 必须显性产出，且全职更差时 hasAny=false
  const resLow = RL.collectNonDominatedTradeoffs(
    vec(["HP", "速", "技", "防"]),
    [
      { kind: "owned", isCurrent: true, classes: ["重装步兵"], vec: vec(["HP", "速", "技", "防"]), dScore: 0, dCnt: 0 },
      { kind: "need", isCurrent: false, classes: ["主教"], vec: vec(["HP", "速", "技", "魔防"]), dScore: 0, dCnt: 0 },
    ]
  );
  assert.equal(resLow.hasAny, true);
  assert.equal(resLow.unowned.length, 1);
  assert.equal(resLow.unowned[0].clsShort, "主教");
  assert.equal(resLow.unowned[0].diffText, "+魔防 −防");

  // 4) 全站真实 route.json 不变量：每一步升级均严格满足 nonDomTradeoffs.hasAny === !allOthersSameOrWorse
  const fs = require("fs");
  const path = require("path");
  const routePath = path.join(__dirname, "..", "..", "out", "data", "route.json");
  if (fs.existsSync(routePath)) {
    const route = JSON.parse(fs.readFileSync(routePath, "utf8"));
    let checked = 0;
    for (const ch of route.chars || []) {
      const w = RL.walk(ch, {}, {});
      const mx = RL.buildStepMatrixData(ch, w, route.options, route.stats);
      for (const it of mx.stepRows) {
        if (it.isRecord || it.isExam) continue;
        checked++;
        assert.ok(it.nonDomTradeoffs, `${ch.name} S${it.s.key} 应包含 nonDomTradeoffs`);
        assert.equal(
          it.nonDomTradeoffs.hasAny,
          !it.allOthersSameOrWorse,
          `${ch.name} S${it.s.key} nonDomTradeoffs.hasAny 必须与 !allOthersSameOrWorse 严格等价`
        );
      }
    }
    assert.ok(checked > 50, "应至少校验 50 步真实规划升级");
  }
});

test("estimateExamRate、minRanksToBeatRoll、parseTrainNeedItem 与 summarizeSkillTrainingPlan 全面覆盖必练、非100%非本命考试告知与本地技能联动", () => {
  assert.equal(typeof RL.estimateExamRate, "function", "route_logic 应导出 estimateExamRate");
  assert.equal(typeof RL.minRanksToBeatRoll, "function", "route_logic 应导出 minRanksToBeatRoll");
  assert.equal(typeof RL.parseTrainNeedItem, "function", "route_logic 应导出 parseTrainNeedItem");
  assert.equal(typeof RL.summarizeSkillTrainingPlan, "function", "route_logic 应导出 summarizeSkillTrainingPlan");

  // 0) 考试成功率公式与 planner.py#exam_rate 精确一致
  assert.equal(RL.estimateExamRate(0, 0), 100);
  assert.equal(RL.estimateExamRate(0, 1), 50);
  assert.equal(RL.estimateExamRate(0, 2), 32);
  assert.equal(RL.estimateExamRate(0, 3), 18);
  assert.equal(RL.estimateExamRate(-1, 0), 50);
  assert.equal(RL.estimateExamRate(-1, 1), 35);
  assert.equal(RL.estimateExamRate(-1, 2), 22);
  assert.equal(RL.estimateExamRate(-1, 3), 13);
  assert.equal(RL.estimateExamRate(-3, 1), 13);
  assert.equal(RL.minRanksToBeatRoll(0, 1, 17.87), 0, "50% > 17.87% 应 0 训可过");
  assert.equal(RL.minRanksToBeatRoll(0, 2, 48.63), 1, "32% <= 48.63% < 50% 最低练 1 段即可过");
  assert.equal(RL.minRanksToBeatRoll(-1, 2, 30.74), 1, "Lv34 主教 22% <= 30.74% < 35% 最低练 1 段");
  assert.equal(RL.minRanksToBeatRoll(-1, 3, 30.74), 2, "Lv34 先知 13%/22% <= 30.74% < 35% 最低练 2 段");

  // 1) 字符串解析与实时技能重算
  const p1 = RL.parseTrainNeedItem("箭术 D+→C（1 段）");
  assert.deepEqual(p1, { skill: "箭术", curRank: "D+", targetRank: "C", gapRanks: 1, origGapRanks: 1, optionalAny: false });
  const p2 = RL.parseTrainNeedItem("黑魔术 E+→D（1 段）（任选一项）", { 黑魔术: "D" });
  assert.equal(p2.gapRanks, 0, "当前技能已升至目标等级时 gapRanks 应为 0");
  assert.equal(p2.optionalAny, true);

  // 2) 合成角色：区分「roll >= curPct 真必练」与「roll < curPct 非100%非本命告知」、合并上级本命、P2权5去重与0训达标识别
  const chars = [
    {
      name: "米迦艾拉", slug: "michaela", tier: "P0", level: 27, planFrom: 27, curClass: "士兵",
      owned: ["斗士", "士兵", "平民"],
      skills: { 箭术: "D+", 枪术: "C+", 斧术: "B+", 重装术: "C", 飞行术: "D" },
      steps: [
        { key: "1", src: "plan", frm: 27, exam: false, cls: "士兵", opts: [{ classes: ["士兵"], owned: [true], gains: ["力"], cnt: 1, score: 5 }] },
        { key: "2", src: "plan", frm: 28, exam: false, cls: "士兵", opts: [{ classes: ["士兵"], owned: [true], gains: ["力"], cnt: 1, score: 5 }] },
        {
          key: "3", src: "plan", frm: 29, exam: true, cls: "弓箭手", roll: 17.87, pct: 100, curPct: 50,
          train: ["箭术 D+→C（1 段）"], trainOk: true, trainLv: 29,
          opts: [{ classes: ["士兵"], owned: [true], gains: ["HP", "力"], cnt: 2, score: 8 }],
        },
      ],
      l45: {
        futureAdv: {
          part1RoleTopCls: "巨型重甲兵",
          rolePlan: { primaryPart1: ["巨型重甲兵", "勇士", "卫士"], laterIdeal: ["驭龙兵"] },
          candidates: [
            { cls: "巨型重甲兵", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "迪线第1部可开", trainRanks: 0, trainNeed: [], bestExam: { examLv: 36, examRoll: 90.21 } },
            { cls: "卫士", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "已解锁 ✓", trainRanks: 1, trainNeed: ["枪术 C+→B（1 段）"], bestExam: { examLv: 36, examRoll: 90.21 } },
            { cls: "驭龙兵", roleFit: "later_role", isPart1Dietrich: false, availLabel: "须他线", trainRanks: 2, trainNeed: ["飞行术 D→C（2 段）"], bestExam: { examLv: 36, examRoll: 90.21 } },
          ],
        },
      },
    },
    {
      name: "诺克裘拉", slug: "nocturna", tier: "P1", level: 22, planFrom: 22, curClass: "平民",
      owned: ["平民"],
      skills: { 箭术: "E+" },
      steps: [
        {
          key: "1", src: "plan", frm: 22, exam: true, cls: "弓箭手", roll: 14.55, pct: 18, curPct: 18,
          train: ["箭术 E+→C（3 段）"], trainOk: false, trainLv: 22,
          opts: [{ classes: ["平民"], owned: [true], gains: ["速"], cnt: 1, score: 5 }],
        },
      ],
      l45: {
        futureAdv: {
          part1RoleTopCls: "勇士",
          rolePlan: { primaryPart1: ["勇士"], laterIdeal: [] },
          candidates: [
            { cls: "勇士", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "迪线第1部可开", trainRanks: 0, trainNeed: [], bestExam: { examLv: 35, examRoll: 40 } },
          ],
        },
      },
    },
    {
      name: "必练样例", slug: "musttrain", tier: "P0", level: 24, planFrom: 24, curClass: "斗士",
      owned: ["斗士", "平民"],
      skills: { 箭术: "D+" },
      steps: [
        {
          key: "1", src: "plan", frm: 24, exam: true, cls: "弓箭手", roll: 72.5, pct: 100, curPct: 50,
          train: ["箭术 D+→C（1 段）"], trainOk: true, trainLv: 24,
          opts: [{ classes: ["斗士"], owned: [true], gains: ["力"], cnt: 1, score: 5 }],
        },
      ],
    },
    {
      name: "奇洛伊卡", slug: "chiloica", tier: "P1", level: 21, planFrom: 21, curClass: "弓箭手",
      owned: ["猎兵", "斗士", "弓箭手", "平民"],
      skills: { 箭术: "C", 马术: "E" },
      steps: [],
      l45: {
        futureAdv: {
          part1RoleTopCls: "游侠",
          rolePlan: { primaryPart1: ["游侠", "狙击手"], laterIdeal: [] },
          candidates: [
            { cls: "游侠", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "名声Lv10", trainRanks: 2, trainNeed: ["箭术 C→B（2 段）（任选一项）"], bestExam: { examLv: 35, examRoll: 48.63 } },
            { cls: "狙击手", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "名声Lv8", trainRanks: 2, trainNeed: ["箭术 C→B（2 段）"], bestExam: { examLv: 35, examRoll: 48.63 } },
          ],
        },
      },
    },
    {
      name: "乌尔坦德", slug: "urtand", tier: "P2", level: 22, planFrom: 22, curClass: "牧师",
      owned: ["诅咒师", "牧师", "平民"],
      skills: { 白魔术: "C", 黑魔术: "D+" },
      steps: [],
      l45: {
        futureAdv: {
          part1RoleTopCls: "主教",
          rolePlan: { primaryPart1: ["主教", "先知"], laterIdeal: ["游唱诗人", "贤士"], p2PrimaryOnly: true },
          candidates: [
            { cls: "主教", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "名声Lv8", trainRanks: 2, trainNeed: ["白魔术 C→B（2 段）"], bestExam: { examLv: 34, examRoll: 30.74 } },
            { cls: "先知", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "名声Lv8", trainRanks: 3, trainNeed: ["黑魔术 D+→B（3 段）"], bestExam: { examLv: 34, examRoll: 30.74 } },
          ],
        },
      },
      p2W5Notice: {
        w5Stats: ["魔"],
        advMustBePrimary: true,
        trainedCandidates: [
          { cls: "先知", tier: "上级", gold: 3000, trainRanks: 3, trainSkills: ["黑魔术 D+→B（3 段）"], scope: "Lv32~45 上级窗口", w5Steps: [{ lv: 37, gainsW5: ["魔"], dScore: 7 }] },
        ],
      },
    },
    {
      name: "迪托利希", slug: "dietrich", tier: "P0", level: 31, planFrom: 31, curClass: "剑客",
      owned: ["剑客", "斗士", "士兵", "平民"],
      skills: { 剑术: "A+" },
      steps: [],
      l45: {
        futureAdv: {
          part1RoleTopCls: "侍道",
          rolePlan: { primaryPart1: ["侍道", "游侠"], laterIdeal: [] },
          candidates: [
            { cls: "侍道", roleFit: "role_primary", isPart1Dietrich: true, availLabel: "名声Lv8", trainRanks: 0, trainNeed: [], bestExam: { examLv: 36, examRoll: 88.94 } },
          ],
        },
      },
    },
  ];

  const sum = RL.summarizeSkillTrainingPlan(chars, {}, {});
  // 只有 roll >= curPct 的「必练样例」进入主路线必练，米迦艾拉(17.87%<50%)与诺克裘拉(14.55%<18%)进入 examGapNotices
  assert.equal(sum.counts.mainExam, 1, "仅当前技能考不过的考试才计入主路线必练");
  assert.equal(sum.items[0].category, "main_exam");
  assert.equal(sum.items[0].name, "必练样例");
  assert.equal(sum.items[0].examRoll, 72.5);
  assert.equal(sum.items[0].curPct, 50);

  assert.equal(sum.counts.examGapNotice, 2, "诺克裘拉与米迦艾拉的非100%非本命0训可过考试应进入 examGapNotices");
  assert.equal(sum.examGapNotices[0].name, "诺克裘拉", "当级(0级后)且偏险应排在最前");
  assert.equal(sum.examGapNotices[0].targetLv, 22);
  assert.equal(sum.examGapNotices[0].examRoll, 14.55);
  assert.equal(sum.examGapNotices[0].curPct, 18);
  assert.equal(sum.examGapNotices[0].isTightMargin, true);
  assert.equal(sum.examGapNotices[0].nextRankPct, 32);

  assert.equal(sum.examGapNotices[1].name, "米迦艾拉");
  assert.equal(sum.examGapNotices[1].cls, "弓箭手");
  assert.equal(sum.examGapNotices[1].targetLv, 29);
  assert.equal(sum.examGapNotices[1].levelsLeft, 2);
  assert.equal(sum.examGapNotices[1].examRoll, 17.87);
  assert.equal(sum.examGapNotices[1].curPct, 50);
  assert.equal(sum.examGapNotices[1].fullPct, 100);
  assert.equal(sum.examGapNotices[1].isTightMargin, false);

  // 米迦艾拉主路线已 0 训可过 + 第1部首选本命巨型重甲兵 0 训达标 → 进入 zeroTrainChars
  assert.ok(sum.zeroTrainChars.some(z => z.name === "米迦艾拉"), "米迦艾拉主路线 0 训可过且首选本命 0 训应归入 zeroTrainChars");

  // 奇洛伊卡 游侠 + 狙击手 合并为同一条 箭术 C→B，且标注最低练 1 段→50% 可过
  const chiloRows = sum.items.filter(x => x.name === "奇洛伊卡" && x.skill === "箭术");
  assert.equal(chiloRows.length, 1, "同角色同技能的多个第1部本命上级应合并去重");
  assert.deepEqual(chiloRows[0].targetClasses, ["游侠", "狙击手"]);
  assert.equal(chiloRows[0].gapRanks, 2);
  assert.equal(chiloRows[0].minRanksToPass, 1);
  assert.match(chiloRows[0].reason, /最低练 1 段→50% 可过/);

  // 乌尔坦德 先知 黑魔术 D+→B 在 adv_primary 与 p2W5Notice 中重合，不重复生成两条，且带 P2 权5 与最低练 2 段标注
  const urtBlk = sum.items.filter(x => x.name === "乌尔坦德" && x.skill === "黑魔术");
  assert.equal(urtBlk.length, 1, "与本命上级重合的 P2 权5 技能不应重复建行");
  assert.match(urtBlk[0].reason, /权5|魔/);
  assert.equal(urtBlk[0].minRanksToPass, 2);

  // 迪托利希无任何技能训练需求 -> 归入 zeroTrainChars
  assert.ok(sum.zeroTrainChars.some(z => z.name === "迪托利希"), "全程 0 训的迪托利希应进入 zeroTrainChars");

  // 3) 本地技能更新联动：米迦艾拉练到 C 后告知消失；诺克裘拉练 1 段到 D 后当前通过率动态升至 32%
  const sumTrained = RL.summarizeSkillTrainingPlan(chars, {}, {
    michaela: { skills: { 箭术: "C" } },
    noctula: { skills: { 箭术: "D" } },
  });
  assert.equal(sumTrained.examGapNotices.filter(x => x.name === "米迦艾拉").length, 0, "米迦艾拉箭术练满 C 后非100%告知应自动消解");
  const nocAfter = sumTrained.examGapNotices.find(x => x.name === "诺克裘拉");
  assert.ok(nocAfter);
  assert.equal(nocAfter.curPct, 32, "诺克裘拉箭术 E+→D 后当前成功率应动态从 18% 重算为 32%");
  assert.equal(nocAfter.isTightMargin, false);

  // 4) 全站真实 route.json (shot_1228) 完整性与 P2 本命约束校验
  const fs = require("fs");
  const path = require("path");
  const routePath = path.join(__dirname, "..", "..", "out", "data", "route.json");
  if (fs.existsSync(routePath)) {
    const route = JSON.parse(fs.readFileSync(routePath, "utf8"));
    const realSum = RL.summarizeSkillTrainingPlan(route.chars || [], {}, {});
    assert.equal(realSum.counts.mainExam, 1, "杨界拍板 S6 Lv32 考弓箭手（判 55.66% 需练满箭术 D→C 2 段）后，主路线必练应仅含杨界 1 项");
    const ykMain = realSum.items.find(x => x.name === "杨界" && x.category === "main_exam");
    assert.ok(ykMain && ykMain.skill === "箭术" && ykMain.targetRank === "C" && ykMain.gapRanks === 2, "主路线必练应准确列出杨界箭术 D→C（2 段）");
    assert.ok(!realSum.items.some(x => x.name === "诺克裘拉" && x.category === "main_exam"), "诺克裘拉已转牧师，主路线必练不应再列白魔术");
    assert.ok(!realSum.items.some(x => x.name === "努蒂奴" && x.category === "main_exam"), "方案 B 努蒂奴严格 0 训，主路线必练不应再列牧师/战车兵");
    const nocHeavy = realSum.items.find(x => x.name === "诺克裘拉" && x.category === "adv_primary" && x.skill === "重装术");
    assert.ok(nocHeavy && nocHeavy.targetRank === "D" && nocHeavy.gapRanks === 2, "应明确标记诺克裘拉后续重装术 E→D（2段，巨型重甲兵）");
    assert.ok(nocHeavy.reason.includes("要塞") && nocHeavy.reason.includes("续练至 C"), `诺克裘拉重装术应附带最上级要塞续练标注: ${nocHeavy.reason}`);
    const nocAxe = realSum.items.find(x => x.name === "诺克裘拉" && x.category === "adv_primary" && x.skill === "斧术");
    assert.ok(nocAxe && nocAxe.targetRank === "B" && nocAxe.gapRanks === 4, "应明确标记诺克裘拉后续斧术 D→B（4段，巨型重甲兵）");
    assert.ok(nocAxe.reason.includes("要塞") && nocAxe.reason.includes("续练至 A"), `诺克裘拉斧术应附带最上级要塞续练标注: ${nocAxe.reason}`);
    assert.equal(realSum.counts.examGapNotice, 3, "shot_1228 非100%非本命考试告知应包含 3 项（米迦艾拉/奇洛伊卡/法毕欧）");
    assert.deepEqual(
      realSum.examGapNotices.map(x => [x.name, x.cls, x.targetLv, x.examRoll, x.curPct]),
      [
        ["米迦艾拉", "弓箭手", 29, 17.87, 50],
        ["奇洛伊卡", "战车兵", 25, 3.81, 32],
        ["法毕欧", "斗士", 32, 30.96, 50],
      ],
      "3 项非100%非本命考试告知的预计等级、乱数、当前通过率%与排序必须精确匹配"
    );
    assert.ok(realSum.items.length >= 10, `真实全员未来技能训练需求应覆盖至少 10 项，实得 ${realSum.items.length}`);
    assert.ok(realSum.items.some(x => x.name === "奇洛伊卡" && x.skill === "箭术" && x.targetRank === "B" && x.minRanksToPass === 2));
    assert.ok(realSum.items.some(x => x.name === "伊欧" && x.skill === "重装术" && x.targetRank === "E+"));
    assert.ok(realSum.items.some(x => x.name === "努蒂奴" && x.skill === "箭术" && x.targetRank === "B" && x.targetClasses.includes("森林骑士")), "P2 努蒂奴未来本命上级训练应包含森林骑士（箭术→B）");
    const urtRows = realSum.items.filter(x => x.name === "乌尔坦德");
    assert.ok(urtRows.length >= 2, "P3 乌尔坦德应包含本命上级训练项（主教/先知）");
    for (const row of urtRows) {
      assert.ok(!row.targetClasses.includes("锻造师") && !row.targetClasses.includes("游侠") && !row.targetClasses.includes("侍道"), `P3 乌尔坦德不得包含非本命高级职业: ${row.targetClasses}`);
    }
    assert.ok(realSum.zeroTrainChars.some(z => z.name === "迪托利希"));
    assert.ok(realSum.zeroTrainChars.some(z => z.name === "艾丝梅拉尔达"));
    assert.ok(realSum.zeroTrainChars.some(z => z.name === "米迦艾拉"));
    assert.ok(!realSum.zeroTrainChars.some(z => z.name === "诺克裘拉"), "诺克裘拉第1部首选本命巨型重甲兵需练重装术/斧术，不归入 0 训达标名单");
    assert.ok(!realSum.zeroTrainChars.some(z => z.name === "努蒂奴"), "努蒂奴第1部本命上级仍需技能训练，不归入 0 训达标名单");
  }
});

test("TDD: isNativeClass / resolveExamBenefit / buildExamBenefitModel 与跨 #next/#plan/#opts 同构契约", () => {
  const ioBenefit = {
    cls: "恶棍",
    tier: "中级",
    lv: 27,
    step: 3,
    isNative: false,
    roleTag: "非本命",
    intendedRole: "高技必杀 + 双防战车/铁骑控场核",
    planTo: 37,
    used: 7,
    usedStrict: 2,
    usedTied: 5,
    strictLvs: [27, 31],
    useDiff: "速+2",
    useScore: 10,
    floor: [],
    floorPts: 0,
    floorW: 0,
    l45Use: { endLv: 45, usedLevels: 9 },
    vsDrop: {
      seeds: 13,
      altLabel: "不考它",
      endA: 37,
      endB: 38,
      levelDiff: -1,
      g: [0, 0, 0, 1, -1, 0, 0, -1, 0],
      pts: -1,
      w: -2,
      floorW: 0,
      gold: 500,
      train: 0,
      extraSeeds: [{ step: 3, roll: 97.44, nonLevelLv: 27, line: "第 3 颗乱数（考恶棍在 Lv27 未升级）" }],
      seedDiffDetail: { levelDiff: -1, endA: 37, endB: 38, headline: "同 13 乱数，考恶棍少升 1 级", items: [] },
    },
  };
  const ioChar = {
    name: "伊欧",
    tier: "P2",
    level: 25,
    planFrom: 25,
    planTo: 37,
    curClass: "战车兵",
    owned: ["轻骑兵", "平民", "战车兵"],
    nativeClasses: ["轻骑兵", "战车兵", "卫士", "荣光骑士", "森林骑士", "铁甲骑兵", "英勇骑士", "奥利哈铁骑"],
    weights: [3, 3, 1, 5, 5, 5, 5, 2, 1],
    steps: [
      {
        key: "1", src: "plan", exam: false, cls: "战车兵", frm: 25, roll: 50.0,
        gains: ["技", "防"], cnt: 2, score: 10,
        opts: [
          { classes: ["战车兵"], owned: [true], gains: ["技", "防"], cnt: 2, score: 10 },
          { classes: ["平民"], owned: [true], gains: ["HP", "幸"], cnt: 2, score: 5 },
        ],
      },
      {
        key: "2", src: "plan", exam: false, cls: "平民", frm: 26, roll: 60.0,
        gains: ["速", "防"], cnt: 2, score: 10,
        opts: [
          { classes: ["平民"], owned: [true], gains: ["速", "防"], cnt: 2, score: 10 },
          { classes: ["战车兵"], owned: [true], gains: ["防"], cnt: 1, score: 5 },
        ],
      },
      {
        key: "3", src: "plan", exam: true, cls: "恶棍", roll: 97.44, pct: 100, curPct: 100,
        train: ["剑术 D→C（2 段）"], trainOk: false,
        use: [7, "速+2", 10, 2, 5],
        floor: [],
        examBenefit: ioBenefit,
        opts: [
          { classes: ["战车兵"], owned: [true], gains: ["速", "技", "幸"], cnt: 3, score: 12 },
        ],
      },
    ],
  };

  // 1) 本命判定纯函数
  assert.equal(RL.isNativeClass(ioChar, "战车兵"), true);
  assert.equal(RL.isNativeClass(ioChar, "恶棍"), false);
  assert.equal(RL.isNativeClass(ioChar, "平民"), false);

  // 2) resolveExamBenefit 直接复用规范数据源 + buildExamBenefitModel 输出完整展示模型
  const resolved = RL.resolveExamBenefit(ioChar, ioChar.steps[2]);
  assert.deepEqual(resolved, ioBenefit);
  const model = RL.buildExamBenefitModel(resolved);
  assert.equal(model.isNative, false);
  assert.equal(model.roleTag, "非本命");
  assert.match(model.roleBadgeText, /非本命/);
  assert.match(model.upgradeText, /速\+2/);
  assert.match(model.upgradeText, /\+10\s*分/);
  assert.match(model.upgradeText, /Lv27\/31/);
  assert.match(model.l45Text, /Lv45.*9\s*级/);
  assert.equal(model.vsDrop.levelDiff, -1);

  // 3) #next (summarizeNextActions) 与 #plan (buildStepMatrixData) 共享 100% 同一 examBenefit 数据源
  const w = RL.walk(ioChar, {}, {});
  const nextRows = RL.summarizeNextActions([ioChar], {}, {});
  const mx = RL.buildStepMatrixData(ioChar, w);
  assert.deepEqual(nextRows[0].nextExam.examBenefit, ioBenefit);
  assert.deepEqual(nextRows[0].followingStop.examBenefit, ioBenefit);
  assert.deepEqual(mx.examSummary[0].examBenefit, ioBenefit);
  assert.deepEqual(mx.stepRows[2].examBenefit, ioBenefit);

  // 4) 必须换职（非本命职业如 平民）：classifyClassSwitch 携带 isNative=false 与统一收益文本
  const sw = RL.classifyClassSwitch(w.rows[1], "战车兵", ioChar);
  assert.equal(sw.mandatory, true);
  assert.equal(sw.isNative, false);
  assert.equal(sw.roleTag, "非本命");
  const swTxt = RL.formatSwitchBenefitText(sw);
  assert.match(swTxt, /\+速/);
  assert.match(swTxt, /\+5\s*分/);
});

test("TDD: 4 档优先级（P0/P1/P2/P3）排序与 P3 权重5 告知兼容", () => {
  assert.equal(RL.tierOrderOf("P0"), 0);
  assert.equal(RL.tierOrderOf("P1"), 1);
  assert.equal(RL.tierOrderOf("P2"), 2);
  assert.equal(RL.tierOrderOf("P3"), 3);
  assert.ok(RL.tierOrderOf("P2") < RL.tierOrderOf("P3"));
  assert.ok(RL.tierOrderOf("P3") < RL.tierOrderOf("P9"));

  const sorted = RL.sortCharsByTier([
    { name: "伊欧", tier: "P3", strengthTier: "B" },
    { name: "杨界", tier: "P2", strengthTier: "C" },
    { name: "法毕欧", tier: "P1", strengthTier: "S" },
    { name: "迪托利希", tier: "P0", strengthTier: "S" },
  ], "迪托利希");
  assert.deepEqual(sorted.map(c => c.name), ["迪托利希", "法毕欧", "杨界", "伊欧"]);
  assert.match(RL.SKILL_TRAIN_CAT_META.p2_w5_opt.label, /P3/);
});

test("TDD: countSwitchesBeforeLv 与 formatSwitchCountCell 精确统计 Lv36 前换职/考试次数", () => {
  const route = [
    ["up", "重装步兵", 20, 21],
    ["exam", "", 21, 71.63],
    ["up", "飞鸵兵", 21, 24],
    ["up", "重装步兵", 24, 25],
    ["up", "飞鸵兵", 25, 29],
    ["up", "重装步兵", 29, 35],
    ["up", "飞鸵兵", 35, 36],
    ["up", "重装步兵", 36, 37], // Lv36 起不计入 Lv36 前
  ];
  const s36 = RL.countSwitchesBeforeLv(route, "重装步兵", 36);
  assert.equal(s36.switches, 5);
  assert.equal(s36.exams, 0);
  assert.equal(s36.skips, 1);

  const s35 = RL.countSwitchesBeforeLv(route, "重装步兵", 35);
  assert.equal(s35.switches, 4);

  assert.deepEqual(RL.formatSwitchCountCell({ switchesBefore36: 4, switchDiff: -2 }), {
    main: "4 次", sub: "少 2 次", tone: "ok",
  });
  assert.deepEqual(RL.formatSwitchCountCell({ switchesBefore36: 6, switchDiff: 1 }), {
    main: "6 次", sub: "多 1 次", tone: "bad",
  });
  assert.deepEqual(RL.formatSwitchCountCell({ switchesBefore36: 4, switchDiff: 0 }), {
    main: "4 次", sub: "同基准", tone: "muted",
  });
  assert.deepEqual(RL.formatSwitchCountCell(null), {
    main: "—", sub: "", tone: "muted",
  });
});


