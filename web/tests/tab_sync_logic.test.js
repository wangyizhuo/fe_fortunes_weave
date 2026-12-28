const test = require("node:test");
const assert = require("node:assert/strict");
const TSL = require("../js/core/tab_sync_logic.js");

test("profileDataKey / buildProfileEnvelope / parseProfileEnvelope 隔离存储协议", () => {
  assert.equal(TSL.profileDataKey("default"), "fe-fw-profile-data-v2:default");
  assert.equal(TSL.profileDataKey("player2"), "fe-fw-profile-data-v2:player2");

  const env = TSL.buildProfileEnvelope({
    profileId: "player2",
    rev: 4,
    baseRev: 3,
    writerTabId: "tab_a",
    data: {
      chapterDone: { "node:a": true },
      prog: { "dietrich-1": { done: true, seed: 123 } },
    },
  });
  assert.equal(env.schemaVersion, 2);
  assert.equal(env.profileId, "player2");
  assert.equal(env.rev, 4);
  assert.equal(env.writerTabId, "tab_a");
  assert.deepEqual(env.data.chapterDone, { "node:a": true });

  const parsed = TSL.parseProfileEnvelope(JSON.stringify(env));
  assert.deepEqual(parsed, env);
  assert.equal(TSL.parseProfileEnvelope("invalid json"), null);
});

test("mergeProfileThreeWay：多标签页并发修改不同域/不同角色/不同字段时 100% 无损合并、零冲突", () => {
  const base = TSL.extractProfileData({
    prog: { "dietrich-1": { done: true } },
    info: { dietrich: { level: 31, curClass: "剑客", owned: ["剑客"], skills: { 剑术: "B+" } } },
    chapterDone: { "node:start": true },
    questDone: {},
    exploreVisited: {},
    planComments: [{ id: "c1", targetLabel: "批注1", text: "旧内容", resolved: false, at: "2026-12-28T01:00:00Z" }],
  });

  // Tab A（local）：勾选任务 q1 + 给 dietrich-1 补实测概率 + 给 dietrich 剑术升 A + 新增批注 c2 + 把 c1 标已解决
  const local = TSL.extractProfileData({
    prog: {
      "dietrich-1": { done: true, chance: 85 },
      "esmeralda-1": { done: true },
    },
    info: {
      dietrich: { level: 31, curClass: "剑客", owned: ["剑客", "侍道"], skills: { 剑术: "A" } },
    },
    chapterDone: { "node:start": true, "node:cave": true },
    questDone: { q1: true },
    exploreVisited: {},
    planComments: [
      { id: "c1", targetLabel: "批注1", text: "旧内容", resolved: true, at: "2026-12-28T01:00:00Z" },
      { id: "c2", targetLabel: "批注2", text: "Tab A 批注", resolved: false, at: "2026-12-28T02:00:00Z" },
    ],
  });

  // Tab B（remote）：勾选探索点 sp1 + 改 dietrich-1 职业为斗士 + 给 dietrich 枪术升 C + 改 c1 文本 + 新增批注 c3
  const remote = TSL.extractProfileData({
    prog: {
      "dietrich-1": { done: true, choice: "斗士" },
      "yokai-1": { done: true },
    },
    info: {
      dietrich: { level: 31, curClass: "剑客", owned: ["剑客", "斗士"], skills: { 剑术: "B+", 枪术: "C" } },
    },
    chapterDone: { "node:start": true },
    questDone: { q2: true },
    exploreVisited: { sp1: true },
    planComments: [
      { id: "c1", targetLabel: "批注1", text: "Tab B 补充文本", resolved: false, at: "2026-12-28T01:00:00Z" },
      { id: "c3", targetLabel: "批注3", text: "Tab B 批注", resolved: false, at: "2026-12-28T03:00:00Z" },
    ],
  });

  const res = TSL.mergeProfileThreeWay(base, local, remote, { prefer: "local", localTabId: "tab_a", remoteTabId: "tab_b", remoteRev: 5 });
  assert.equal(res.conflicts.length, 0, `非重叠并发修改绝不应误报冲突: ${JSON.stringify(res.conflicts)}`);
  assert.deepEqual(res.merged.prog["dietrich-1"], { done: true, choice: "斗士", chance: 85 });
  assert.deepEqual(res.merged.prog["esmeralda-1"], { done: true });
  assert.deepEqual(res.merged.prog["yokai-1"], { done: true });
  assert.deepEqual(res.merged.info.dietrich.skills, { 剑术: "A", 枪术: "C" });
  assert.deepEqual(new Set(res.merged.info.dietrich.owned), new Set(["剑客", "侍道", "斗士"]));
  assert.deepEqual(res.merged.chapterDone, { "node:start": true, "node:cave": true });
  assert.deepEqual(res.merged.questDone, { q1: true, q2: true });
  assert.deepEqual(res.merged.exploreVisited, { sp1: true });
  assert.equal(res.merged.planComments.length, 3);
  const c1 = res.merged.planComments.find(c => c.id === "c1");
  assert.equal(c1.text, "Tab B 补充文本");
  assert.equal(c1.resolved, true);
});

test("mergeProfileThreeWay：同项同值收敛去重不报冲突；同项不同值精准检测冲突并完整保留 base/local/remote", () => {
  const base = TSL.extractProfileData({
    prog: { "dietrich-1": { choice: "剑客" } },
    info: { dietrich: { level: 31, curClass: "剑客", owned: ["剑客"], skills: { 剑术: "B+" } } },
    chapterDone: { "node:a": false },
    routePicks: { 迪托利希: { optionId: "opt0", note: "" } },
  });

  const local = TSL.extractProfileData({
    prog: { "dietrich-1": { choice: "斗士" } },
    info: { dietrich: { level: 32, curClass: "剑客", owned: ["剑客"], skills: { 剑术: "A" } } },
    chapterDone: { "node:a": true, "node:same": true },
    routePicks: { 迪托利希: { optionId: "optA", note: "本页方案" } },
  });

  const remote = TSL.extractProfileData({
    prog: { "dietrich-1": { choice: "恶棍" } },
    info: { dietrich: { level: 33, curClass: "剑客", owned: ["剑客"], skills: { 剑术: "A" } } },
    chapterDone: { "node:a": false, "node:same": true },
    routePicks: { 迪托利希: { optionId: "optB", note: "远端方案" } },
  });

  const res = TSL.mergeProfileThreeWay(base, local, remote, { prefer: "local", localTabId: "tab_a", remoteTabId: "tab_b", remoteRev: 8 });

  // node:same 与 skills.剑术=A 为同值收敛，绝不报冲突；node:a 仅 local 改动也不冲突
  assert.equal(res.merged.chapterDone["node:same"], true);
  assert.equal(res.merged.chapterDone["node:a"], true);
  assert.equal(res.merged.info.dietrich.skills.剑术, "A");

  // 恰好检测到 3 处真冲突：prog.dietrich-1.choice / info.dietrich.level / routePicks.迪托利希
  assert.equal(res.conflicts.length, 3);
  const byId = new Map(res.conflicts.map(c => [c.id, c]));

  const cfProg = byId.get("cf:prog:dietrich-1:choice");
  assert.ok(cfProg);
  assert.equal(cfProg.baseValue, "剑客");
  assert.equal(cfProg.localValue, "斗士");
  assert.equal(cfProg.remoteValue, "恶棍");

  const cfLv = byId.get("cf:info:dietrich:level");
  assert.ok(cfLv);
  assert.equal(cfLv.baseValue, 31);
  assert.equal(cfLv.localValue, 32);
  assert.equal(cfLv.remoteValue, 33);

  const cfPick = byId.get("cf:routePicks:迪托利希");
  assert.ok(cfPick);
  assert.equal(cfPick.localValue.optionId, "optA");
  assert.equal(cfPick.remoteValue.optionId, "optB");

  // 使用 resolveConflictEntry 分别选择 remote 与 local 精准收敛
  const r1 = TSL.resolveConflictEntry(res.merged, cfProg, "remote");
  assert.equal(r1.changed, true);
  assert.equal(r1.nextData.prog["dietrich-1"].choice, "恶棍");

  const r2 = TSL.resolveConflictEntry(r1.nextData, cfLv, "local");
  assert.equal(r2.nextData.info.dietrich.level, 32);

  const sm = TSL.formatConflictSummary(cfProg);
  assert.equal(sm.baseText, "剑客");
  assert.equal(sm.localText, "斗士");
  assert.equal(sm.remoteText, "恶棍");
});

test("mergeProfileThreeWay：同一乱数种子在两标签页并发做出不同动作（升级 vs 考试）显式检出冲突", () => {
  const base = TSL.extractProfileData({ eventLog: [] });
  const evLocal = { id: "ev-a", seq: 1, char: "诺克裘拉", type: "level_up", consumesSeed: true, seedBefore: 123456, classAfter: "平民", at: "2026-12-28T01:00:00Z" };
  const evRemote = { id: "ev-b", seq: 1, char: "诺克裘拉", type: "exam", consumesSeed: true, seedBefore: 123456, examTarget: "弓箭手", classAfter: "弓箭手", at: "2026-12-28T01:00:01Z" };

  const res = TSL.mergeProfileThreeWay(base, { eventLog: [evLocal] }, { eventLog: [evRemote] }, { prefer: "remote" });
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].domain, "eventLog");
  assert.match(res.conflicts[0].label, /同乱数并发决策/);
  assert.equal(res.merged.eventLog.length, 1);
  assert.equal(res.merged.eventLog[0].id, "ev-b");

  // 解决冲突切回 local
  const resolved = TSL.resolveConflictEntry(res.merged, res.conflicts[0], "local");
  assert.equal(resolved.nextData.eventLog.length, 1);
  assert.equal(resolved.nextData.eventLog[0].id, "ev-a");
});

test("detectDraftOverlaps：另一标签页保存了正在编辑的路线方案或批注时显式给出覆盖预警", () => {
  const prev = TSL.extractProfileData({
    routePicks: { 努蒂奴: { optionId: "opt0", note: "" } },
    planComments: [{ id: "c1", targetLabel: "迪托利希", text: "旧批注", resolved: false }],
  });
  const remote = TSL.extractProfileData({
    routePicks: { 努蒂奴: { optionId: "opt2", note: "另一标签页改选" } },
    planComments: [{ id: "c1", targetLabel: "迪托利希", text: "另一标签页改完的批注", resolved: false }],
  });

  const overlaps = TSL.detectDraftOverlaps(
    {
      routePickDrafts: { 努蒂奴: { optionId: "opt1", note: "本页未提交草稿" } },
      editingCommentId: "c1",
      editingCommentText: "本页正在输入的批注",
    },
    prev,
    remote,
    { localTabId: "tab_a", remoteTabId: "tab_b", remoteRev: 9 }
  );
  assert.equal(overlaps.length, 2);
  assert.equal(overlaps[0].domain, "draft_overlap");
  assert.match(overlaps[0].label, /努蒂奴/);
  assert.match(overlaps[1].label, /迪托利希/);
});
