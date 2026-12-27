const test = require("node:test");
const assert = require("node:assert/strict");
const EL = require("../js/core/event_log_logic.js");

test("createEvent & validateEvent 遵循前后端 1:1 同构 Schema，仅 source 区分来源", () => {
  const srv = EL.createEvent({
    char: "艾丝梅拉尔达",
    type: "level_up",
    source: EL.SOURCE_SERVER,
    seq: 1,
    seedBefore: 138810815,
    levelBefore: 23,
    classBefore: "天翼兵",
    classAfter: "天翼兵",
    gains: ["HP", "力", "魔", "魔防", "幸"],
    shotKey: "shot_1227c",
    at: "2026-12-27T13:57:00Z",
  });
  const cli = EL.createEvent({
    char: "艾丝梅拉尔达",
    type: "level_up",
    source: EL.SOURCE_CLIENT,
    seq: 1,
    seedBefore: 138810815,
    levelBefore: 23,
    classBefore: "天翼兵",
    classAfter: "天翼兵",
    gains: ["HP", "力", "魔", "魔防", "幸"],
    shotKey: "shot_1227c",
    at: "2026-12-27T13:57:00Z",
  });
  assert.deepEqual(EL.validateEvent(srv), []);
  assert.deepEqual(EL.validateEvent(cli), []);
  assert.equal(srv.source, "server_data");
  assert.equal(cli.source, "client_local");
  assert.equal(srv.consumesSeed, true);
  assert.equal(srv.seedAfter, EL.nextSeed31(138810815));
  assert.equal(srv.seedAfter, cli.seedAfter);
  assert.equal(srv.roll, cli.roll);
  assert.deepEqual(srv.gainsVec, [1, 1, 1, 0, 0, 0, 1, 1, 0]);
  // 除 source 与默认 actor 外其余业务字段完全同构
  assert.deepEqual(Object.keys(srv).sort(), Object.keys(cli).sort());
});

test("replayEvents 准确重放 考试 / 改职(0乱数) / 升级 / 跳过 / 技能更新 完整链路", () => {
  const s0 = 138810815;
  const s1 = EL.nextSeed31(s0);
  const s2 = EL.nextSeed31(s1);
  const s3 = EL.nextSeed31(s2);
  const events = [
    EL.createEvent({
      char: "艾丝梅拉尔达", type: "exam", source: EL.SOURCE_CLIENT, seq: 1,
      seedBefore: s0, levelBefore: 24, classBefore: "天翼兵", classAfter: "骑甲鸵兵",
      examTarget: "骑甲鸵兵", examPassed: true, examChance: 100,
    }),
    EL.createEvent({
      char: "艾丝梅拉尔达", type: "change_class", source: EL.SOURCE_CLIENT, seq: 2,
      seedBefore: s1, levelBefore: 24, classBefore: "骑甲鸵兵", classAfter: "飞鸵兵",
    }),
    EL.createEvent({
      char: "艾丝梅拉尔达", type: "level_up", source: EL.SOURCE_CLIENT, seq: 3,
      seedBefore: s1, levelBefore: 24, classBefore: "飞鸵兵", classAfter: "骑甲鸵兵",
      gains: ["HP", "力", "速", "技", "防", "幸"],
    }),
    EL.createEvent({
      char: "艾丝梅拉尔达", type: "skill_update", source: EL.SOURCE_CLIENT, seq: 4,
      seedBefore: s2, levelBefore: 25, classBefore: "骑甲鸵兵", classAfter: "骑甲鸵兵",
      skillsDelta: { "斧术": "B" },
    }),
    EL.createEvent({
      char: "艾丝梅拉尔达", type: "skip", source: EL.SOURCE_CLIENT, seq: 5,
      seedBefore: s2, levelBefore: 25, classBefore: "骑甲鸵兵", classAfter: "骑甲鸵兵",
    }),
  ];
  for (const ev of events) assert.deepEqual(EL.validateEvent(ev), []);
  const proj = EL.replayEvents({
    char: "艾丝梅拉尔达", level: 24, curClass: "天翼兵",
    owned: ["天翼兵", "飞鸵兵", "平民"], skills: { "斧术": "C+" }, seed: s0,
  }, events);

  assert.equal(proj.level, 25);
  assert.equal(proj.curClass, "骑甲鸵兵");
  assert.ok(proj.owned.includes("骑甲鸵兵"));
  assert.equal(proj.skills["斧术"], "B");
  assert.equal(proj.seed, s3);
  assert.equal(proj.seedConsumedCount, 3, "exam + level_up + skip 耗 3 颗乱数；change_class + skill_update 不耗乱数");
  assert.equal(proj.eventCount, 5);
  assert.equal(proj.clientEventCount, 5);
  assert.deepEqual(proj.gainsTotal, [1, 1, 0, 1, 1, 1, 0, 1, 0]);
});

test("reconcileClientEvents 自动消解已被服务器同种子吸收的客户端事件并保留未吸收事件", () => {
  const s0 = 138810815;
  const s1 = EL.nextSeed31(s0);
  const srv = [
    EL.createEvent({ char: "艾丝梅拉尔达", type: "level_up", source: EL.SOURCE_SERVER, seq: 1, seedBefore: s0, levelBefore: 23, classBefore: "天翼兵", classAfter: "天翼兵", gains: ["HP", "力"] }),
  ];
  const cli = [
    EL.createEvent({ char: "艾丝梅拉尔达", type: "level_up", source: EL.SOURCE_CLIENT, seq: 1, seedBefore: s0, levelBefore: 23, classBefore: "天翼兵", classAfter: "天翼兵", gains: ["HP", "力"] }),
    EL.createEvent({ char: "艾丝梅拉尔达", type: "exam", source: EL.SOURCE_CLIENT, seq: 2, seedBefore: s1, levelBefore: 24, classBefore: "天翼兵", classAfter: "骑甲鸵兵", examTarget: "骑甲鸵兵", examPassed: true }),
  ];
  const rec = EL.reconcileClientEvents(srv, cli);
  assert.equal(rec.prunedCount, 1);
  assert.equal(rec.active.length, 1);
  assert.equal(rec.active[0].examTarget, "骑甲鸵兵");
  assert.equal(rec.active[0].source, EL.SOURCE_CLIENT);
});

test("createStepConfirmEvent & createClassSwitchEvent 生成带 source=client_local 的标准事件", () => {
  const c = { name: "艾丝梅拉尔达", level: 24, curClass: "天翼兵", curSeed: 2015491172, eventLog: [] };
  const rowExam = { frm: 24, to: 24, choice: "exam", fail: false, r: { exam: true, examCls: "骑甲鸵兵", gains: [] }, s: { key: "1", src: "plan", roll: 96.19, pct: 100 } };
  const w = { cur: "天翼兵", lv: 24, rows: [rowExam] };
  const evEx = EL.createStepConfirmEvent(c, w, rowExam, { profileId: "alice", shotKey: "shot_1227c" });
  assert.deepEqual(EL.validateEvent(evEx), []);
  assert.equal(evEx.type, "exam");
  assert.equal(evEx.source, "client_local");
  assert.equal(evEx.profileId, "alice");
  assert.equal(evEx.examTarget, "骑甲鸵兵");
  assert.equal(evEx.consumesSeed, true);

  const evSw = EL.createClassSwitchEvent(c, w, "飞鸵兵", { profileId: "alice", shotKey: "shot_1227c" });
  assert.deepEqual(EL.validateEvent(evSw), []);
  assert.equal(evSw.type, "change_class");
  assert.equal(evSw.consumesSeed, false);
  assert.equal(evSw.seedBefore, evSw.seedAfter);
  assert.equal(evSw.classAfter, "飞鸵兵");
});

test("多用户档案 createProfileStore / addProfile / switchProfile / removeProfile 严格隔离", () => {
  let st = EL.createProfileStore({});
  assert.equal(st.activeProfileId, "default");
  st = EL.addProfile(st, "Alice 二周目", "alice");
  assert.equal(st.activeProfileId, "alice");
  assert.ok(st.profiles.alice);
  assert.equal(st.profiles.alice.label, "Alice 二周目");
  st = EL.switchProfile(st, "default");
  assert.equal(st.activeProfileId, "default");
  st = EL.removeProfile(st, "default");
  assert.ok(st.profiles.default, "默认主档不允许删除");
  st = EL.removeProfile(st, "alice");
  assert.equal(st.profiles.alice, undefined);
});
