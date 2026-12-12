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
