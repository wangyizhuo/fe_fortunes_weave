const test = require("node:test");
const assert = require("node:assert/strict");

const SYNC = require("../js/core/sync_logic.js");
const U = require("../js/core/utils.js");

const SAMPLE_ROUTE = {
  chars: [
    {
      name: "迪托利希",
      level: 27,
      owned: ["平民", "剑客", "佣兵"],
      skills: { 剑术: "A", 枪术: "D" },
      steps: [
        { key: "p0", src: "plan", exam: false, cls: "剑客", frm: 27, cnt: 4, score: 15, opts: [{ classes: ["剑客"], cnt: 4, score: 15 }, { classes: ["佣兵"], cnt: 5, score: 18 }] },
        { key: "p1", src: "plan", exam: true, cls: "恶棍", frm: 28, roll: 61.2, opts: [] },
      ],
    },
  ],
  routeProposals: [
    {
      name: "迪托利希",
      defaultPick: "optA",
      options: [
        { id: "optA", title: "方案 A" },
        { id: "optB", title: "方案 B" },
      ],
    },
  ],
};

const SAMPLE_EXPLORE = {
  routes: {
    dietrich: {
      spots: [{ id: "sp1", name: "帕恩朵拉海岸" }],
    },
  },
};

test("summarizeOfflineChanges 准确汇总全部 8 类离线本地改动", () => {
  const sl = U.slug(SAMPLE_ROUTE.chars[0]);
  const state = {
    prog: {
      [U.keyOf(SAMPLE_ROUTE.chars[0], SAMPLE_ROUTE.chars[0].steps[0])]: { choice: "佣兵" },
      [U.keyOf(SAMPLE_ROUTE.chars[0], SAMPLE_ROUTE.chars[0].steps[1])]: { done: true, chance: 75 },
    },
    info: {
      [sl]: { level: 28, owned: ["平民", "剑客", "佣兵", "恶棍"], skills: { 剑术: "A+", 枪术: "D" } },
    },
    stargazeSaved: {
      诺克裘拉: {
        level: 20,
        curClass: "斗拳手",
        seed: 123456,
        seedAfter: 789012,
        observations: [{ cls: "斗拳手", lv: 20, gains: ["力", "魔"] }],
      },
    },
    routePicks: {
      迪托利希: { optionId: "optB", note: "优先速度" },
    },
    exploreVisited: { sp1: true },
    planComments: [
      { id: "c1", targetLabel: "迪托利希", text: "想改28级转职", resolved: false },
      { id: "c2", targetLabel: "已解决", text: "ok", resolved: true },
    ],
  };

  const sum = SYNC.summarizeOfflineChanges(state, SAMPLE_ROUTE, SAMPLE_EXPLORE);
  assert.equal(sum.hasChanges, true);
  assert.equal(sum.doneChanges.length, 1);
  assert.equal(sum.classOverrides.length, 1);
  assert.equal(sum.classOverrides[0].from, "剑客");
  assert.equal(sum.classOverrides[0].to, "佣兵");
  assert.equal(sum.examChances.length, 1);
  assert.equal(sum.examChances[0].pass, true);
  assert.equal(sum.charInfoEdits.length, 1);
  assert.equal(sum.stargazeSaved.length, 1);
  assert.equal(sum.routePickChanges.length, 1);
  assert.equal(sum.visitedSpots.length, 1);
  assert.equal(sum.visitedSpots[0].name, "帕恩朵拉海岸");
  assert.equal(sum.openComments.length, 1);
  assert.equal(sum.totalCount, 8);

  const md = SYNC.formatOfflineSyncMarkdown(sum, state, { version: "abc123", shotKey: "shot_1125" });
  assert.match(md, /离线进度同步包/);
  assert.match(md, /手动更改转职/);
  assert.match(md, /离线观星记录与 31 位种子/);
  assert.match(md, /诺克裘拉/);
  assert.match(md, /帕恩朵拉海岸/);
  assert.match(md, /```json/);
});

test("buildOfflineBackupPayload 与 parseOfflineBackupPayload 往返完整并拦截非法 JSON", () => {
  const origState = {
    prog: { "x:p0": { choice: "恶棍" } },
    progShotKey: "shot_1125",
    info: { x: { level: 29, owned: ["平民"], skills: {} } },
    routePicks: { 迪托利希: { optionId: "optB", note: "" } },
    planComments: [{ id: "c1", text: "hello", resolved: false }],
    exploreVisited: { sp1: true },
    stargazeSaved: { 哥莱亚斯: { level: 20, curClass: "重装步兵", seed: 42, observations: [] } },
  };
  const payload = SYNC.buildOfflineBackupPayload(origState, { version: "v1", shotKey: "shot_1125" });
  const jsonText = JSON.stringify(payload);
  const parsed = SYNC.parseOfflineBackupPayload(jsonText);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.prog, origState.prog);
  assert.deepEqual(parsed.data.stargazeSaved, origState.stargazeSaved);
  assert.deepEqual(parsed.data.exploreVisited, origState.exploreVisited);

  // 兼容裸 route-state2 JSON
  const rawParsed = SYNC.parseOfflineBackupPayload(JSON.stringify({ prog: { a: { done: true } } }));
  assert.equal(rawParsed.ok, true);
  assert.deepEqual(rawParsed.data.prog, { a: { done: true } });

  // 非法输入
  assert.equal(SYNC.parseOfflineBackupPayload("not-json").ok, false);
  assert.equal(SYNC.parseOfflineBackupPayload("{}").ok, false);
});

test("summarizeOfflineChanges 不把未操作的默认待选提案误算为本机待同步改动", () => {
  const routeWithPending = {
    chars: SAMPLE_ROUTE.chars,
    routeProposals: [
      ...SAMPLE_ROUTE.routeProposals,
      {
        name: "诺克裘拉",
        defaultPick: null,
        options: [
          { id: "new_best", title: "Lv30 考猎兵" },
          { id: "old_baseline", title: "Lv22 考弓箭手" },
        ],
      },
    ],
  };
  const emptySum = SYNC.summarizeOfflineChanges({}, routeWithPending, SAMPLE_EXPLORE);
  assert.equal(emptySum.totalCount, 0);
  assert.equal(emptySum.hasChanges, false);
  assert.equal(emptySum.routePickChanges.length, 0);

  const pickedSum = SYNC.summarizeOfflineChanges(
    { routePicks: { 诺克裘拉: { optionId: "new_best", note: "" } } },
    routeWithPending,
    SAMPLE_EXPLORE
  );
  assert.equal(pickedSum.totalCount, 1);
  assert.equal(pickedSum.routePickChanges.length, 1);
  assert.equal(pickedSum.routePickChanges[0].char, "诺克裘拉");
});

test("formatOfflineSyncMarkdown：仅有批注时不附多余 JSON；有结构化改动时仅附极简增量 JSON（无 charSigs / 空对象 / 未改动默认 routePicks）", () => {
  const commentOnlyState = {
    prog: {},
    progShotKey: "shot_1212",
    charSigs: { dietrich: "30|剑客|...", yokai: "25|牧师|..." },
    info: {},
    routePicks: { 迪托利希: { optionId: "optA", note: "" } }, // 与 defaultPick 一致，无实际改动
    planComments: [
      {
        id: "cmt-1",
        targetId: "long:杨界",
        targetLabel: "杨界（长线观星）",
        section: "long",
        viewHash: "#long",
        anchorId: "yokai",
        xpath: "//*[@id=\"yokai\"]/div[1]/ul[1]/li[3]",
        quote: "成长率 50%）",
        text: "杨界的力量成长是30，不是50",
        resolved: false,
      },
    ],
    exploreVisited: {},
    chapterDone: {},
    stargazeSaved: {},
  };

  const sumCmt = SYNC.summarizeOfflineChanges(commentOnlyState, SAMPLE_ROUTE, SAMPLE_EXPLORE);
  assert.equal(sumCmt.totalCount, 1);
  assert.equal(sumCmt.openComments.length, 1);
  assert.equal(SYNC.buildCompactSyncDelta(sumCmt, commentOnlyState, { version: "v1", shotKey: "shot_1212" }), null);

  const mdCmt = SYNC.formatOfflineSyncMarkdown(sumCmt, commentOnlyState, { version: "v1", shotKey: "shot_1212" });
  assert.match(mdCmt, /杨界（长线观星）/);
  assert.match(mdCmt, /引用：「成长率 50%）」/);
  assert.match(mdCmt, /视图 `#long`/);
  assert.doesNotMatch(mdCmt, /```json/, "仅有批注时不应输出多余 JSON 代码块");
  assert.doesNotMatch(mdCmt, /charSigs/, "同步报告绝不应倾倒内部 charSigs");

  // 存在 1 条探索已采改动时：仅输出该 1 项增量，不含 charSigs / 空字段 / 未改动 routePicks
  const oneSpotState = { ...commentOnlyState, exploreVisited: { sp1: true } };
  const sumSpot = SYNC.summarizeOfflineChanges(oneSpotState, SAMPLE_ROUTE, SAMPLE_EXPLORE);
  const delta = SYNC.buildCompactSyncDelta(sumSpot, oneSpotState, { version: "v1", shotKey: "shot_1212" });
  assert.deepEqual(Object.keys(delta.delta), ["exploreVisited"]);
  assert.deepEqual(delta.delta.exploreVisited, { sp1: true });
  const mdSpot = SYNC.formatOfflineSyncMarkdown(sumSpot, oneSpotState, { version: "v1", shotKey: "shot_1212" });
  assert.match(mdSpot, /```json/);
  assert.doesNotMatch(mdSpot, /charSigs/);
  assert.doesNotMatch(mdSpot, /"prog":\{\}/);
  assert.doesNotMatch(mdSpot, /"routePicks"/);
  // 极简增量 JSON 也可直接被 parseOfflineBackupPayload 识别导入
  const parsedDelta = SYNC.parseOfflineBackupPayload(JSON.stringify(delta));
  assert.equal(parsedDelta.ok, true);
  assert.deepEqual(parsedDelta.data.exploreVisited, { sp1: true });
});

test("summarizeOfflineChanges / buildCompactSyncDelta / backup 完整支持支线任务进度 questDone", () => {
  const exploreWithQuests = {
    ...SAMPLE_EXPLORE,
    sidequests: {
      quests: [
        { id: "SQ_1", name: "亡妹的饰品", done: false },
        { id: "SQ_2", name: "神明吃的东西", done: true },
      ],
    },
  };
  const st = {
    questDone: { SQ_1: true, SQ_2: false },
  };
  const sum = SYNC.summarizeOfflineChanges(st, SAMPLE_ROUTE, exploreWithQuests);
  assert.equal(sum.totalCount, 2);
  assert.deepEqual(sum.questDoneKeys, ["SQ_1", "SQ_2"]);
  assert.equal(sum.questDoneItems[0].name, "亡妹的饰品");
  assert.equal(sum.questDoneItems[0].done, true);

  const delta = SYNC.buildCompactSyncDelta(sum, st, { version: "v2", shotKey: "shot_1212" });
  assert.deepEqual(Object.keys(delta.delta), ["questDone"]);
  assert.deepEqual(delta.delta.questDone, { SQ_1: true, SQ_2: false });

  const md = SYNC.formatOfflineSyncMarkdown(sum, st, { version: "v2", shotKey: "shot_1212" });
  assert.match(md, /支线任务进度（2 项）/);
  assert.match(md, /亡妹的饰品/);
  assert.match(md, /```json/);

  const backup = SYNC.buildOfflineBackupPayload(st, { version: "v2", shotKey: "shot_1212" });
  const parsed = SYNC.parseOfflineBackupPayload(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.data.questDone, { SQ_1: true, SQ_2: false });

  const parsedDelta = SYNC.parseOfflineBackupPayload(JSON.stringify(delta));
  assert.equal(parsedDelta.ok, true);
  assert.deepEqual(parsedDelta.data.questDone, { SQ_1: true, SQ_2: false });
});

test("reconcileAuxiliaryLocalState 自动清理已被线上快照吸收的伪待同步项，同时完整保留真实本地改动", () => {
  const routeWithSeeds = {
    chars: [
      { ...SAMPLE_ROUTE.chars[0], level: 27, curSeed: 555000 },
      { name: "哥莱亚斯", level: 22, curSeed: 888999, owned: ["平民", "重装步兵"], steps: [] },
      { name: "诺克裘拉", level: 22, curSeed: 388766040, owned: ["平民", "斗拳手"], steps: [] },
    ],
    routeProposals: SAMPLE_ROUTE.routeProposals,
  };
  const exploreRich = {
    routes: {
      dietrich: {
        spots: [
          { id: "sp_done", name: "已默认采集点", defaultVisited: true },
          { id: "sp_todo", name: "帕恩朵拉海岸", defaultVisited: false },
        ],
      },
    },
    chapterPlan: {
      mapNodes: [
        { id: "lukka", name: "鲁卡关", kind: "关隘", defaultDone: true },
        { id: "canaan", name: "迦南", kind: "城镇", defaultDone: false },
      ],
      paralogues: [
        { id: "p_white_egg", code: "外传1", title: "白卵传说", defaultDone: false },
      ],
    },
    sidequests: {
      quests: [
        { id: "SQ_DONE", name: "已完成支线", done: true },
        { id: "SQ_OPEN", name: "进行中支线", done: false },
      ],
    },
  };

  const dirtyState = {
    chapterDone: {
      "node:lukka": true,        // 与 defaultDone: true 一致 -> 伪待同步，应自动清理
      "node:canaan": true,       // 与 defaultDone: false 不同 -> 真实改动，应保留
      "para:p_white_egg": false, // 与 defaultDone: false 一致 -> 伪待同步，应自动清理
    },
    questDone: {
      SQ_DONE: true,             // 与 done: true 一致 -> 应自动清理
      SQ_OPEN: true,             // 与 done: false 不同 -> 真实改动，应保留
    },
    exploreVisited: {
      sp_done: true,             // 已默认采集 -> 应自动清理
      sp_todo: true,             // 真实采集 -> 应保留
    },
    routePicks: {
      迪托利希: { optionId: "optA", note: "" }, // 与 defaultPick 一致且无备注 -> 应自动清理
    },
    stargazeSaved: {
      // 哥莱亚斯在 Lv20 保存过观星且 seedAfter=888999 已追平线上 curSeed -> 已吸收，应自动清理
      哥莱亚斯: { level: 20, curClass: "重装步兵", seed: 111222, seedAfter: 888999, observations: [] },
      // 迪托利希在当前等级 Lv27 刚点击「保存到离线同步包」 -> 尚未跨级吸收，应保留
      迪托利希: { level: 27, curClass: "剑客", seed: 555000, seedAfter: 555000, observations: [] },
      // 诺克裘拉虽记录为 Lv20，但种子 7654321 不在线上 curSeed 种子链上（重开新档反推的新种子） -> 绝不能误删，必须保留！
      诺克裘拉: { level: 20, curClass: "斗拳手", seed: 7654321, seedAfter: 7654321, observations: [] },
    },
  };

  const rec = SYNC.reconcileAuxiliaryLocalState(dirtyState, routeWithSeeds, exploreRich);
  assert.equal(rec.changed, true);
  assert.equal(rec.prunedCount, 6);
  assert.deepEqual(rec.chapterDone, { "node:canaan": true });
  assert.deepEqual(rec.questDone, { SQ_OPEN: true });
  assert.deepEqual(rec.exploreVisited, { sp_todo: true });
  assert.deepEqual(rec.routePicks, {});
  assert.deepEqual(Object.keys(rec.stargazeSaved).sort(), ["迪托利希", "诺克裘拉"].sort());

  // 即使在 reconcile 前直接调用 summarizeOfflineChanges，伪待同步项也不会混入计数
  const sumBefore = SYNC.summarizeOfflineChanges(dirtyState, routeWithSeeds, exploreRich);
  assert.equal(sumBefore.totalCount, 5);
  assert.deepEqual(sumBefore.chapterDoneKeys, ["node:canaan"]);
  assert.equal(sumBefore.chapterDoneItems[0].title, "迦南");
  assert.deepEqual(sumBefore.questDoneKeys, ["SQ_OPEN"]);
  assert.deepEqual(sumBefore.visitedSpots.map(s => s.id), ["sp_todo"]);
  assert.deepEqual(sumBefore.stargazeSaved.map(s => s.char).sort(), ["迪托利希", "诺克裘拉"].sort());
});

test("待同步安全盘 buildPendingSyncItems 与 revertPendingSyncItem 支持逐条精准定位和无损单条撤销", () => {
  const ch = SAMPLE_ROUTE.chars[0];
  const sl = U.slug(ch);
  const k0 = U.keyOf(ch, ch.steps[0]);
  const exploreRich = {
    ...SAMPLE_EXPLORE,
    chapterPlan: {
      mapNodes: [{ id: "canaan", name: "迦南", kind: "城镇", defaultDone: false }],
    },
    sidequests: {
      quests: [{ id: "SQ_1", name: "亡妹的饰品", done: false }],
    },
  };

  let curState = {
    prog: { [k0]: { choice: "佣兵", ok: true, done: true } },
    exploreVisited: { sp1: true },
    chapterDone: { "node:canaan": true },
    questDone: { SQ_1: true },
    planComments: [{ id: "cmt-9", targetLabel: "迪托利希", viewHash: "#plan", anchorId: "dietrich", text: "测试安全盘单条撤销", resolved: false }],
  };

  let sum = SYNC.summarizeOfflineChanges(curState, SAMPLE_ROUTE, exploreRich);
  assert.equal(sum.totalCount, 6);
  assert.equal(sum.pendingItems.length, 6);

  // 验证每一项都带有可读 badge / title / jump 定位目标与 revert 描述
  const byKind = Object.fromEntries(sum.pendingItems.map(it => [it.kind, it]));
  assert.equal(byKind.choice.jump.view, "plan");
  assert.equal(byKind.spot.jump.spotId, "sp1");
  assert.equal(byKind.chapter.jump.nodeId, "canaan");
  assert.equal(byKind.quest.jump.questId, "SQ_1");
  assert.equal(byKind.comment.jump.anchorId, "dietrich");

  // 逐条点击「撤销」直到全部清零，每次只减少 1 项且不影响其余项
  while (sum.pendingItems.length > 0) {
    const first = sum.pendingItems[0];
    const prevCount = sum.totalCount;
    const rev = SYNC.revertPendingSyncItem(curState, first.revert);
    assert.equal(rev.changed, true, `撤销 ${first.id} 应生效`);
    curState = rev.nextState;
    sum = SYNC.summarizeOfflineChanges(curState, SAMPLE_ROUTE, exploreRich);
    assert.equal(sum.totalCount, prevCount - 1);
  }
  assert.equal(sum.hasChanges, false);
  assert.deepEqual(curState.prog, {});
});

test("仅换职（info.curClass 变更、等级不变）接入安全盘与同步报告，且线上快照追平后自动消解", () => {
  const routeNut = {
    chars: [
      {
        name: "努蒂奴",
        level: 18,
        curClass: "飞鸵兵",
        owned: ["平民", "飞鸵兵", "重装步兵"],
        skills: { 斧术: "C" },
        steps: [],
      },
    ],
    routeProposals: [],
  };
  const sl = U.slug(routeNut.chars[0]);
  const st = {
    info: {
      [sl]: { level: 18, curClass: "重装步兵", curClassLv: 18, owned: ["平民", "飞鸵兵", "重装步兵"], skills: { 斧术: "C" } },
    },
  };
  const sum = SYNC.summarizeOfflineChanges(st, routeNut, SAMPLE_EXPLORE);
  assert.equal(sum.totalCount, 1);
  assert.equal(sum.charInfoEdits.length, 1);
  assert.deepEqual(sum.charInfoEdits[0].diffs, ["当前职业 飞鸵兵→重装步兵"]);
  assert.equal(sum.pendingItems[0].kind, "info");
  assert.match(sum.pendingItems[0].detail, /当前职业 飞鸵兵→重装步兵/);

  // 线上快照已更新为 curClass="重装步兵" 时，reconcileAuxiliaryLocalState 自动清理冗余 info，0 伪待同步
  const serverUpdatedRoute = {
    chars: [{ ...routeNut.chars[0], curClass: "重装步兵" }],
    routeProposals: [],
  };
  const rec = SYNC.reconcileAuxiliaryLocalState(st, serverUpdatedRoute, SAMPLE_EXPLORE);
  assert.equal(rec.changed, true);
  assert.deepEqual(rec.info, {});
});


