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

test("reconcileClientEvents：版本更新后语义去重已同步事件，并保留/重锚定服务端尚无的本地事件", () => {
  const s0 = 2015491172;
  const s1 = EL.nextSeed31(s0);
  const s2 = EL.nextSeed31(s1);

  const clientEvents = [
    // 1) s0 升级已被服务端推进至 s1 吸收 → 去重
    EL.createEvent({ char: "迪托利希", type: "level_up", source: "client_local", seq: 1, seedBefore: s0, levelBefore: 30, levelAfter: 31, classAfter: "剑客", stepKey: "1" }),
    // 2) s1 仍在服务端未来窗口（新 stepKey 变为 "1"）→ 保留并重锚定 stepKey "2" → "1"
    EL.createEvent({ char: "迪托利希", type: "level_up", source: "client_local", seq: 2, seedBefore: s1, levelBefore: 31, levelAfter: 32, classAfter: "斗士", stepKey: "2" }),
    // 3) 0 乱数换职为当前服务端已是 "剑客" → 去重
    EL.createEvent({ char: "迪托利希", type: "change_class", source: "client_local", seq: 3, seedBefore: s1, levelBefore: 31, levelAfter: 31, classAfter: "剑客" }),
    // 4) 0 乱数换职为 "斗士"（服务端仍 "剑客"）→ 保留
    EL.createEvent({ char: "迪托利希", type: "change_class", source: "client_local", seq: 4, seedBefore: s1, levelBefore: 31, levelAfter: 31, classAfter: "斗士" }),
    // 5) 技能更新：剑术 B+（服务端已是 B+ → 去重），枪术 C+（服务端仅 C → 仅保留枪术）
    EL.createEvent({ char: "迪托利希", type: "skill_update", source: "client_local", seq: 5, seedBefore: s1, levelBefore: 31, levelAfter: 31, skillsDelta: { 剑术: "B+", 枪术: "C+" } }),
  ];

  const routeChars = [
    {
      name: "迪托利希",
      level: 31,
      curClass: "剑客",
      owned: ["平民", "剑客", "斗士"],
      skills: { 剑术: "B+", 枪术: "C" },
      curSeed: s1,
      steps: [
        { key: 1, seed: s1, roll: EL.examRollPct(s1) },
        { key: 2, seed: s2, roll: EL.examRollPct(s2) },
      ],
    },
  ];

  const rec = EL.reconcileClientEvents([], clientEvents, null, routeChars);
  assert.equal(rec.prunedCount, 2, "应去重已被服务端吸收的 s0 升级与同职 change_class");
  assert.equal(rec.rebasedCount, 1, "未吸收的 s1 升级应重锚定 stepKey");
  assert.equal(rec.active.length, 3);
  const lvEv = rec.active.find(e => e.type === "level_up");
  assert.equal(lvEv.stepKey, "1");
  const swEv = rec.active.find(e => e.type === "change_class");
  assert.equal(swEv.classAfter, "斗士");
  const skEv = rec.active.find(e => e.type === "skill_update");
  assert.deepEqual(skEv.skillsDelta, { 枪术: "C+" });
});
