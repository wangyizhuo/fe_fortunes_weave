const test = require("node:test");
const assert = require("node:assert/strict");

const SYNC = require("../js/core/sync_logic.js");
const RL = require("../js/core/route_logic.js");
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

test("reconcileOnlineSnapshotReset：版本更新后语义去重——与服务端相同/已吸收的改动自动去重，仅保留服务端尚无的本地改动", () => {
  const ch = SAMPLE_ROUTE.chars[0];
  const sl = U.slug(ch);
  const s0 = ch.steps[0];
  const s1 = ch.steps[1];
  const k0 = U.keyOf(ch, s0);
  const k1 = U.keyOf(ch, s1);

  // 模拟：更新前浏览器有两类本地改动
  // A) 服务端新版已经包含的改动（应去重）：
  //    - chapterDone["node:ch9_fezzan"]=true（服务端已 defaultDone:true）
  //    - questDone["SQID_オリンピア交渉2"]=true（服务端已 done:true）
  //    - exploreVisited["sp_done"]=true（服务端已 defaultVisited:true）
  //    - info[sl] 中 level=30、curClass="佣兵"、owned=["平民","佣兵"] 与服务端一致，但 skills.剑术="A" 服务端尚未包含（应仅留技能差异）
  //    - stargazeSaved["迪托利希"] 已被服务端种子追平（去重）
  //    - routePicks["迪托利希"] 已是新版默认方案且无备注（去重）
  //    - prog[k0] 无锚点旧步且角色签名推进（剔除防错位），而 prog[k1] 带 seed 锚点且仍在新窗口内（保留并重锚定）
  // B) 服务端新版尚未包含的本地改动（应完整保留）：
  //    - chapterDone["node:ch9_crystal_cave"]=true（服务端仍 defaultDone:false）
  //    - questDone["SQ_CUSTOM"]=true（服务端仍 done:false）
  //    - exploreVisited["sp_todo"]=true（服务端仍 defaultVisited:false）
  //    - routePicks["努蒂奴"] 非默认+有备注
  //    - info[sl].skills.剑术="A"（服务端仅 "B"）
  //    - planComments 未处理批注
  const seed0 = 100001;
  const seed1 = 100002;
  const newRoute = {
    ...SAMPLE_ROUTE,
    chars: [
      {
        ...ch,
        level: 30,
        curClass: "佣兵",
        owned: ["平民", "佣兵"],
        skills: { 剑术: "B", 斧术: "C" },
        curSeed: seed1,
        steps: [
          { ...s1, key: 1, seed: seed1, roll: 55.12 },
        ],
      },
    ],
    rulesMeta: { shotKey: "shot_1227" },
    routeProposals: [
      { name: "迪托利希", defaultPick: "new_best", options: [{ id: "new_best", title: "最优" }] },
      { name: "努蒂奴", defaultPick: "new_best", options: [{ id: "new_best", title: "最优" }, { id: "alt_plan", title: "备选" }] },
    ],
  };
  const newExplore = {
    shotKey: "shot_1227",
    exploreSnapshotKey: "2026-12-27:newhash123",
    chapterPlan: {
      mapNodes: [
        { id: "ch9_fezzan", name: "费赞", defaultDone: true },
        { id: "ch9_crystal_cave", name: "水晶洞窟", defaultDone: false },
      ],
    },
    sidequests: {
      quests: [
        { id: "SQID_オリンピア交渉2", name: "奥琳琵娅2", done: true },
        { id: "SQ_CUSTOM", name: "未同步支线", done: false },
      ],
    },
    routes: {
      dietrich: {
        spots: [
          { id: "sp_done", name: "已同步点", defaultVisited: true },
          { id: "sp_todo", name: "服务端尚无的采集点", defaultVisited: false },
        ],
      },
    },
  };

  const dirtyOldState = {
    progShotKey: "shot_1222",
    exploreShotKey: "2026-12-22:oldhash000",
    charSigs: { [sl]: "29|佣兵|佣兵,平民|12.34" },
    prog: {
      [k0]: { done: true, seed: seed0 },
      [k1]: { choice: "剑圣", seed: seed1, roll: 55.12 },
    },
    info: { [sl]: { level: 30, curClass: "佣兵", owned: ["平民", "佣兵"], skills: { 剑术: "A", 斧术: "C" } } },
    stargazeSaved: { 迪托利希: { level: 29, seed: seed1, seedAfter: seed1, observations: [{ lv: 29 }] } },
    chapterDone: { "node:ch9_fezzan": true, "node:ch9_crystal_cave": true },
    questDone: { SQID_オリンピア交渉2: true, SQ_CUSTOM: true },
    exploreVisited: { sp_done: true, sp_todo: true },
    routePicks: {
      迪托利希: { optionId: "new_best", note: "" },
      努蒂奴: { optionId: "alt_plan", note: "手动改选保留" },
    },
    planComments: [
      { id: "cmt-keep-1", targetLabel: "迪托利希", viewHash: "#plan", text: "保留用户未处理批注", resolved: false },
    ],
  };

  // 1) route + explore 齐备时执行语义去重
  const res = SYNC.reconcileOnlineSnapshotReset(dirtyOldState, newRoute, newExplore);
  assert.equal(res.changed, true);
  assert.equal(res.resetTriggered, true);
  assert.equal(res.needsRouteForDedup, false);
  assert.equal(res.progShotKey, "shot_1227");
  assert.equal(res.exploreShotKey, "2026-12-27:newhash123");

  // 与服务端一致的 4 类标记被去重，服务端尚无的 3 类标记完整保留
  assert.deepEqual(res.chapterDone, { "node:ch9_crystal_cave": true });
  assert.deepEqual(res.questDone, { SQ_CUSTOM: true });
  assert.deepEqual(res.exploreVisited, { sp_todo: true });
  assert.equal("迪托利希" in res.routePicks, false);
  assert.equal(res.routePicks["努蒂奴"].optionId, "alt_plan");
  assert.deepEqual(res.stargazeSaved, {}, "已被服务端 curSeed 追平的观星记录应去重");

  // info：与服务端一致的 level/curClass/owned/斧术=C 已去重，仅保留服务端尚无的 剑术=A
  assert.ok(res.info[sl], "服务端尚无的 剑术=A 应保留在 info 中");
  assert.equal(res.info[sl].skills["剑术"], "A");
  assert.equal(res.info[sl].level, 30);

  // prog：已被消费/出窗的 k0 被剔除，仍在未来窗口的 seed1 自动重锚定到新步号 key=1 并保留 choice="剑圣"
  const rebasedKey = `${sl}-1`;
  assert.equal(Object.keys(res.prog).length, 1);
  assert.equal(res.prog[rebasedKey].choice, "剑圣");
  assert.equal(res.rebasedProgCount, 1);
  assert.match(res.notice, /版本更新去重/);
  assert.match(res.notice, /保留服务端尚未包含/);

  // 2) 首屏直开 #chapter（routeData 暂未加载）→ 立即去重 explore 侧，且标 needsRouteForDedup=true 绝不误清未同步的 prog/info
  const resExploreFirst = SYNC.reconcileOnlineSnapshotReset(dirtyOldState, null, newExplore);
  assert.equal(resExploreFirst.needsRouteForDedup, true);
  assert.equal(resExploreFirst.progShotKey, "shot_1222", "routeData 未加载前不提前推进 progShotKey，等待 route.json 到达后精准去重");
  assert.deepEqual(resExploreFirst.chapterDone, { "node:ch9_crystal_cave": true });
  assert.deepEqual(resExploreFirst.questDone, { SQ_CUSTOM: true });
  assert.deepEqual(resExploreFirst.exploreVisited, { sp_todo: true });
  assert.deepEqual(resExploreFirst.prog, dirtyOldState.prog, "routeData 未到前绝不误清空 prog");

  // 随后 route.json 到达，完成第二阶段精准去重
  const midState = {
    ...dirtyOldState,
    chapterDone: resExploreFirst.chapterDone,
    questDone: resExploreFirst.questDone,
    exploreVisited: resExploreFirst.exploreVisited,
    progShotKey: resExploreFirst.progShotKey,
    exploreShotKey: resExploreFirst.exploreShotKey,
  };
  const resRouteFollowup = SYNC.reconcileOnlineSnapshotReset(midState, newRoute, newExplore);
  assert.equal(resRouteFollowup.progShotKey, "shot_1227");
  assert.equal(resRouteFollowup.prog[rebasedKey].choice, "剑圣");
  assert.equal(resRouteFollowup.chapterDone["node:ch9_crystal_cave"], true);
});

test("reconcileOnlineSnapshotReset：同 shotKey 下 exploreSnapshotKey 推进仅去重与服务端相同标记，保留服务端未包含的标记与同快照 prog", () => {
  const ch = SAMPLE_ROUTE.chars[0];
  const sl = U.slug(ch);
  const k0 = U.keyOf(ch, ch.steps[0]);
  const baseRoute = { ...SAMPLE_ROUTE, rulesMeta: { shotKey: "shot_1227" } };
  const sig = RL.charSnapshotSig(ch);

  const curState = {
    progShotKey: "shot_1227",
    exploreShotKey: "2026-12-27:aaa1111111",
    charSigs: { [sl]: sig },
    prog: { [k0]: { done: true } },
    info: {},
    stargazeSaved: {},
    chapterDone: { "node:ch9_fezzan": true, "node:ch9_crystal_cave": true },
    questDone: { SQ_DONE: true, SQ_TODO: true },
    exploreVisited: { sp1: true, sp2: true },
    routePicks: {},
    planComments: [],
  };

  const updatedExplore = {
    shotKey: "shot_1227",
    exploreSnapshotKey: "2026-12-28:bbb2222222",
    chapterPlan: {
      mapNodes: [
        { id: "ch9_fezzan", name: "费赞", defaultDone: true },
        { id: "ch9_crystal_cave", name: "水晶洞窟", defaultDone: false },
      ],
    },
    sidequests: {
      quests: [
        { id: "SQ_DONE", name: "已同步支线", done: true },
        { id: "SQ_TODO", name: "未同步支线", done: false },
      ],
    },
    routes: {
      dietrich: {
        spots: [
          { id: "sp1", name: "已同步采集点", defaultVisited: true },
          { id: "sp2", name: "未同步采集点", defaultVisited: false },
        ],
      },
    },
  };

  const resExp = SYNC.reconcileOnlineSnapshotReset(curState, baseRoute, updatedExplore);
  assert.equal(resExp.resetTriggered, true);
  assert.equal(resExp.reason, "exploreSnapshotKey");
  assert.equal(resExp.exploreShotKey, "2026-12-28:bbb2222222");
  // 服务端已有项被去重，服务端尚无项完整保留
  assert.deepEqual(resExp.chapterDone, { "node:ch9_crystal_cave": true });
  assert.deepEqual(resExp.questDone, { SQ_TODO: true });
  assert.deepEqual(resExp.exploreVisited, { sp2: true });
  assert.equal(resExp.markCleared, 3);
  assert.equal(resExp.keptCounts.chapterDone, 1);
  assert.equal(resExp.keptCounts.questDone, 1);
  assert.equal(resExp.keptCounts.exploreVisited, 1);
  // 同 shotKey 且角色未变，保留本地升级步骤
  assert.equal(resExp.prog[k0].done, true);

  // 若服务端已全部同步且本地全部与服务端一致 → 清空至 0
  const allSyncedState = {
    ...curState,
    prog: {},
    chapterDone: { "node:ch9_fezzan": true },
    questDone: { SQ_DONE: true },
    exploreVisited: { sp1: true },
  };
  const resAll = SYNC.reconcileOnlineSnapshotReset(allSyncedState, baseRoute, updatedExplore);
  assert.deepEqual(resAll.chapterDone, {});
  assert.deepEqual(resAll.questDone, {});
  assert.deepEqual(resAll.exploreVisited, {});
  assert.equal(resAll.totalKept, 0);
  assert.match(resAll.notice, /均已同步至服务端，已自动清空/);
});

test("revertPendingSyncItem(info)：撤销角色状态还原等级时，同步清理来自 #next 的无 prog.done 支撑 level_up 与 change_class 事件", () => {
  const st = {
    info: { yokai: { level: 28, curClass: "牧师" } },
    prog: { "yokai-s9": { done: true } },
    clientEvents: [
      { id: "ev-up-next", slug: "yokai", type: "level_up", consumesSeed: true, stepKey: "s0" },
      { id: "ev-sw-next", slug: "yokai", type: "change_class", consumesSeed: false, stepKey: null },
      { id: "ev-up-prog", slug: "yokai", type: "level_up", consumesSeed: true, stepKey: "s9" },
      { id: "ev-other", slug: "dietrich", type: "change_class", consumesSeed: false, stepKey: null },
    ],
  };
  const out = SYNC.revertPendingSyncItem(st, { kind: "info", slug: "yokai" });
  assert.equal(out.changed, true);
  assert.deepEqual(out.nextState.info, {});
  assert.deepEqual(
    out.nextState.clientEvents.map(e => e.id),
    ["ev-up-prog", "ev-other"],
    "撤销 info:yokai 应同时清理无 prog.done 支撑的 level_up 与 change_class，保留 prog.done 支撑项及其他角色事件",
  );
});

