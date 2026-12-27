const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CL = require("../js/core/chapter_logic.js");

const SAMPLE_CP = {
  id: "dietrich_p1_ch9",
  routeName: "迪托利希篇",
  part: "第 1 部",
  title: "第 9 章 · 白卵传说",
  freeTurns: 160,
  dateRange: "8/10 → 9/19",
  deployLimit: 7,
  currentRenown: 7,
  criticalAlerts: [
    { id: "a1", severity: "bad", title: "先踩费扎恩关", body: "拿绿勾防卡关" },
  ],
  phases: [
    { id: "p1_west", label: "阶段 1 · 西线", color: "#dc2626" },
    { id: "p2_ne", label: "阶段 2 · 东北线", color: "#ea580c" },
  ],
  trips: [
    {
      id: "trip_1_west",
      order: 1,
      code: "第 1 趟",
      shortLabel: "① 西线踩绿勾",
      title: "西线踩费扎恩关",
      phase: "p1_west",
      color: "#dc2626",
      window: "8/10",
      estTurns: 8,
      estTurnsLabel: "~8 回合",
      travelMode: "teleport",
      departure: "神道之门西传",
      prepInTown: ["确认西传"],
      nodeIds: ["n1", "n2"],
      focusNodeIds: ["n1", "n2"],
      steps: [{ nodeId: "n2", action: "踩绿勾" }],
      rewards: ["防卡关"],
      tip: "务必二踩",
    },
    {
      id: "trip_2_ne",
      order: 2,
      code: "第 2 趟",
      shortLabel: "② 东北线",
      title: "东北线顺路",
      phase: "p2_ne",
      color: "#ea580c",
      window: "8 月",
      estTurns: 20,
      estTurnsLabel: "~20 回合",
      travelMode: "walk",
      departure: "神道之门",
      prepInTown: [],
      nodeIds: ["n1", "n3", "n4"],
      focusNodeIds: ["n3", "n4"],
      steps: [
        { nodeId: "n3", action: "交拉朗" },
        { nodeId: "n4", action: "已完成点", defaultDone: true },
      ],
      rewards: ["6000G"],
      tip: "",
    },
  ],
  mapNodes: [
    { id: "n1", step: 1, name: "帝都鞑古席翁", x: 1595, y: 1134, phase: "p2_ne", phaseLabel: "阶段 2 · 东北线", phaseColor: "#ea580c", kind: "大本营/外传", priority: "P0", window: "全程", shortTag: "接外传", summary: "大本营", actions: ["换雷电剑"], region: "帝都周边", nearestStation: "东阿玛尔忒娅站", readyBarter: [{ item: "雷电剑", costText: "尤那魅 1/1" }] },
    { id: "n2", step: 2, name: "费扎恩关", x: 550, y: 1104, phase: "p1_west", phaseLabel: "阶段 1 · 西线", phaseColor: "#dc2626", kind: "主线前置", priority: "P0", window: "8/10", shortTag: "先踩绿勾", summary: "主线入口", actions: ["神道之门西传"], region: "帝都正西", nearestStation: "马兹神殿", readyBarter: [] },
    { id: "n3", step: 3, name: "帕恩朵拉港都", x: 2098, y: 778, phase: "p2_ne", phaseLabel: "阶段 2 · 东北线", phaseColor: "#ea580c", kind: "招募支线", priority: "P0", window: "8 月", shortTag: "交拉朗", summary: "神明吃的东西", actions: ["交拉朗"], region: "帝都东北", nearestStation: "艾欧希德站", readyBarter: [] },
    { id: "n4", step: 4, name: "迪欧涅堡垒", x: 2110, y: 760, phase: "p2_ne", phaseLabel: "阶段 2 · 东北线", phaseColor: "#ea580c", kind: "挑战状", priority: "P2", defaultDone: true, window: "已完成", shortTag: "已清", summary: "已清", actions: [], region: "帝都东北", nearestStation: "艾欧希德站", readyBarter: [] },
  ],
  routeSegments: [
    { phase: "p1_west", tripId: "trip_1_west", travelMode: "teleport", color: "#dc2626", from: "n1", to: "n2", x1: 1595, y1: 1134, x2: 550, y2: 1104, label: "西传" },
    { phase: "p2_ne", tripId: "trip_2_ne", travelMode: "walk", color: "#ea580c", from: "n1", to: "n3", x1: 1595, y1: 1134, x2: 2098, y2: 778, label: "东北线" },
  ],
  calendarMarks: [
    { id: "cal1", date: "9/17", markLevel: "critical", chapterTag: "第 9 章", title: "贝特兰外传", where: "帝都大斗技场前", detail: "仅此一天" },
  ],
  paralogues: [
    { id: "p1", code: "#03", title: "布里基特王的友谊赛", owner: "贝特兰", chapter: "第 9 章", acceptWindow: "9/17", deadline: "9/17", calendarTip: "9/16回城", npcAndPlace: "加百列", battlePlace: "帝都", rewards: "20,000G", unlocks: "盖茨", scope: "current" },
    { id: "p5", code: "#05", title: "黄金色的秘密", owner: "安娜", chapter: "第 10 章", acceptWindow: "9/29~10/5", deadline: "10/5", calendarTip: "10/4前清", npcAndPlace: "安娜", battlePlace: "帝都", rewards: "奥利哈刚", unlocks: "安娜夜店", scope: "upcoming" },
  ],
  quests: [
    { id: "q1", kind: "必做支线", priority: "P0", title: "亡妹的饰物", deadline: "10/4", acceptAt: "奇里克", place: "亚库席翁溪谷", rewards: "奇里克&内森入队" },
    { id: "q_done", kind: "挑战状", priority: "P2", defaultDone: true, title: "已完成挑战", deadline: "已完成", acceptAt: "悬赏屋", place: "迪欧涅堡垒", rewards: "卫士" },
  ],
  recruits: [
    { id: "rec_杰斯塔", name: "杰斯塔", group: "now", tier: "必招", renown: 6, support: 3, cond: "清支线1-3", statusLabel: "可立刻挖角", isRecruited: false, note: "立刻挖" },
    { id: "rec_乌修拉", name: "乌修拉", group: "prep", tier: "必招", renown: 7, support: 3, cond: "清谭利穆恩外传", statusLabel: "名声/支援已够 · 等外传或支线", isRecruited: false, note: "10章挖" },
    { id: "rec_盖茨", name: "盖茨", group: "future", tier: "必招", renown: 10, support: 3, cond: "清贝特兰外传", statusLabel: "等名声 Lv10", isRecruited: false, note: "12章挖" },
  ],
  readyBarterNow: [{ priority: "P0", item: "雷电剑", place: "帝都鞑古席翁", costText: "太阳果 14/10 + 尤那魅 1/1" }],
  bossPrep: { battleName: "昆仑之乡之战", deployLimit: 7, tips: ["优先击破召唤师"] },
};

test("KIND_ORDER 包含招募支线与招募采集，且 filterChapterNodes/Segments 支持趟次与 defaultDone", () => {
  assert.ok(CL.KIND_ORDER.includes("招募支线"));
  assert.ok(CL.KIND_ORDER.includes("招募采集"));

  const west = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { phase: "p1_west" });
  assert.deepEqual(west.map(n => n.id), ["n2"]);
  const segWest = CL.filterChapterSegments(SAMPLE_CP.routeSegments, west, "p1_west");
  assert.equal(segWest.length, 1);
  assert.equal(segWest[0].to, "n2");

  const byTrip = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { tripId: "trip_1_west", trips: SAMPLE_CP.trips });
  assert.deepEqual(byTrip.map(n => n.id), ["n1", "n2"]);
  const segTrip = CL.filterChapterSegments(SAMPLE_CP.routeSegments, byTrip, { tripId: "trip_1_west" });
  assert.equal(segTrip.length, 1);
  assert.equal(segTrip[0].travelMode, "teleport");

  const byQuery = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { query: "雷电剑" });
  assert.deepEqual(byQuery.map(n => n.id), ["n1"]);

  // defaultDone=true 的 n4 在 hideDone 时自动隐藏；显式覆盖 false 时可重新显现
  const hideDone = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { hideDone: true, doneMap: { "node:n2": true } });
  assert.deepEqual(hideDone.map(n => n.id), ["n1", "n3"]);
  const overrideFalse = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { hideDone: true, doneMap: { "node:n4": false } });
  assert.ok(overrideFalse.some(n => n.id === "n4"));
});

test("summarizeChapterProgress、summarizeTripProgress 与 summarizeTurnBudget 精确汇总", () => {
  const s0 = CL.summarizeChapterProgress(SAMPLE_CP, {});
  assert.equal(s0.paralogues.total, 1);
  assert.equal(s0.quests.total, 2);
  assert.equal(s0.quests.done, 1, "defaultDone 挑战状应自动计入已完成");
  assert.equal(s0.nodes.done, 1, "defaultDone 地图节点应自动计入已完成");
  assert.equal(s0.recruits.total, 2);
  assert.equal(s0.coreTotal, 5);
  assert.equal(s0.coreDone, 1);

  const s1 = CL.summarizeChapterProgress(SAMPLE_CP, { "para:p1": true, "quest:q1": true });
  assert.equal(s1.coreDone, 3);
  assert.equal(s1.pct, 60);

  const nodesById = Object.fromEntries(SAMPLE_CP.mapNodes.map(n => [n.id, n]));
  const tp = CL.summarizeTripProgress(SAMPLE_CP.trips[1], {}, nodesById);
  assert.equal(tp.done, 1);
  assert.equal(tp.total, 2);
  assert.equal(tp.pct, 50);

  const budget = CL.summarizeTurnBudget(SAMPLE_CP.trips, 160);
  assert.equal(budget.actionTurns, 28);
  assert.equal(budget.bufferTurns, 132);

  const grps = CL.groupRecruits(SAMPLE_CP.recruits);
  assert.equal(grps.now.length, 1);
  assert.equal(grps.prep.length, 1);
  assert.equal(grps.future.length, 1);
});

test("computeCurvedSegmentPath 区分传送弧线与徒步实线并避让圆点端点", () => {
  const tp = CL.computeCurvedSegmentPath(SAMPLE_CP.routeSegments[0], { index: 0 });
  assert.equal(tp.isTeleport, true);
  assert.match(tp.d, /^M \d+ \d+ Q \d+ \d+ \d+ \d+$/);

  const wk = CL.computeCurvedSegmentPath(SAMPLE_CP.routeSegments[1], { index: 1 });
  assert.equal(wk.isTeleport, false);
  assert.match(wk.d, /^M \d+ \d+ Q \d+ \d+ \d+ \d+$/);
});

test("layoutChapterMapLabels 对高密度簇与真实第 9 章全图 21 节点实现零标签重叠", () => {
  // 1) 极端高密度 6 点挤在同一小片区，也必须零重叠
  const dense = [
    { id: "d1", step: 5, name: "达玛先海岬", x: 1850, y: 720, priority: "P1", shortTag: "天下无双2" },
    { id: "d2", step: 6, name: "菲那礁岩", x: 1960, y: 780, priority: "P1", shortTag: "换追击宝珠" },
    { id: "d3", step: 7, name: "低语岩", x: 2010, y: 750, priority: "P0", shortTag: "杰斯塔#3" },
    { id: "d4", step: 8, name: "封咒祭坛", x: 2040, y: 840, priority: "P0", shortTag: "名声7挑战" },
    { id: "d5", step: 10, name: "帕恩朵拉港都", x: 2098, y: 778, priority: "P1", shortTag: "逛港补给" },
    { id: "d6", step: 11, name: "地图上没有的岛", x: 2150, y: 660, priority: "P1", shortTag: "Lv30迷宫" },
  ];
  const layout = CL.layoutChapterMapLabels(dense, { mode: "detail", selectedId: "d3" });
  const boxes = Object.values(layout);
  assert.equal(boxes.length, 6);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox <= 0 || oy <= 0, `标签 ${a.text} 与 ${b.text} 发生重叠`);
    }
  }

  // 2) 若 out/data/explore.json 已构建，直接验证全部真实第 9 章点位零重叠
  const expPath = path.join(__dirname, "..", "..", "out", "data", "explore.json");
  if (fs.existsSync(expPath)) {
    const exp = JSON.parse(fs.readFileSync(expPath, "utf8"));
    const cp = exp.chapterPlan;
    if (cp && cp.mapNodes && cp.mapNodes.length) {
      const realLayout = CL.layoutChapterMapLabels(cp.mapNodes, { mode: "compact", selectedId: cp.mapNodes[0].id });
      const realBoxes = Object.values(realLayout);
      for (let i = 0; i < realBoxes.length; i++) {
        for (let j = i + 1; j < realBoxes.length; j++) {
          const a = realBoxes[i], b = realBoxes[j];
          const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          assert.ok(ox <= 0 || oy <= 0, `真实第9章总览标签 ${a.text} 与 ${b.text} 发生重叠`);
        }
      }
    }
  }
});

test("computeChapterFitViewBox、buildChapterPlainText 与 buildChapterStandaloneMapHtml 输出合法完整", () => {
  const vb = CL.computeChapterFitViewBox(SAMPLE_CP.mapNodes, [210, 230, 2900, 2100], 3328, 2560);
  assert.equal(vb.length, 4);
  assert.ok(vb[0] >= 0 && vb[1] >= 0 && vb[0] + vb[2] <= 3328 && vb[1] + vb[3] <= 2560);

  const md = CL.buildChapterPlainText(SAMPLE_CP, { "para:p1": true });
  assert.match(md, /第 9 章 · 白卵传说/);
  assert.match(md, /分趟次实操路线规划/);
  assert.match(md, /第 1 趟 · 西线踩费扎恩关/);
  assert.match(md, /\[x\] #03 《布里基特王的友谊赛》/);
  assert.match(md, /亡妹的饰物/);
  assert.match(md, /雷电剑/);

  const html = CL.buildChapterStandaloneMapHtml({
    chapterPlan: SAMPLE_CP,
    nodes: SAMPLE_CP.mapNodes,
    segments: SAMPLE_CP.routeSegments,
    doneMap: { "node:n2": true },
  });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /费扎恩关/);
  assert.match(html, /stroke-dasharray/);
  assert.match(html, /<path d="M /);
});

test("源配置 config/chapter_plan.json 结构完整、160 回合分趟严丝合缝且零日文假名", () => {
  const cfgPath = path.join(__dirname, "..", "..", "config", "chapter_plan.json");
  const raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const cp = (raw.chapters || []).find(c => c.id === raw.activeChapterId);
  assert.ok(cp && cp.id === "dietrich_p1_ch9");
  assert.ok(cp.mapNodes.length >= 12);
  assert.ok(cp.routeSegments.length >= 10);
  assert.ok(Array.isArray(cp.trips) && cp.trips.length >= 7, "应包含完整分趟次实操路线 trips");
  const sumTurns = cp.trips.reduce((acc, t) => acc + Number(t.estTurns || 0), 0);
  assert.equal(sumTurns, cp.freeTurns, `分趟回合预算合计(${sumTurns})应恰好等于本章自由行动回合(${cp.freeTurns})`);
  for (const seg of cp.routeSegments) {
    assert.ok(
      seg.travelMode === "teleport" || seg.travelMode === "carriage" || seg.travelMode === "walk",
      `路线段应明确 travelMode: ${seg.label}`
    );
    assert.ok(seg.tripId, `路线段应关联 tripId: ${seg.label}`);
  }
  assert.equal(cp.paralogues.filter(p => p.scope === "current").length, 4);
  const displayCopy = JSON.stringify({
    title: cp.title,
    summary: cp.summary,
    criticalAlerts: cp.criticalAlerts,
    levelingMilestones: cp.levelingMilestones,
    trips: cp.trips,
    weeklySchedule: cp.weeklySchedule,
    calendarMarks: cp.calendarMarks,
    paralogues: cp.paralogues,
    quests: cp.quests,
    mapNodes: cp.mapNodes.map(n => ({ name: n.name, shortTag: n.shortTag, summary: n.summary, actions: n.actions })),
  });
  assert.equal(/[\u3040-\u30ff]/.test(displayCopy), false, "章节展示文案不应包含日文假名");
  assert.equal(
    /神道之门\s*[→\->传]+\s*(卡拉|芙托娜|柯雷尔|茱拉|史米尔诺斯|欧若拉)/.test(displayCopy),
    false,
    "第 1 部迪线仅能使用马兹神道之门，禁止误写其他神殿神道之门传送"
  );

  // 第 9 章每周半价训练与周日出发->周六回城排期 & 招募/成长纪律校验
  assert.ok(cp.weeklySchedule && Array.isArray(cp.weeklySchedule.cycles));
  assert.equal(cp.weeklySchedule.cycles.length, 5);
  const wkSum = CL.summarizeWeeklySchedule(cp.weeklySchedule, {});
  assert.equal(wkSum.total, 5);
  assert.equal(wkSum.done, 1, "W0~W2 前期已完成（defaultDone=true）应自动计为已完成");

  const recNames = cp.recruitTargets.map(r => r.name);
  assert.equal(recNames.includes("绯亚娜"), false, "迪线不招募绯亚娜");
  assert.equal(recNames.includes("希蒙"), false, "迪线不招募希蒙");
  assert.ok(recNames.includes("穆"), "应保留已招募的穆记录");
  assert.ok(recNames.indexOf("奥琳琵娅") < recNames.indexOf("杰斯塔"), "杰斯塔不着急应排在奥琳琵娅之后");
  const southOrder = cp.trips.findIndex(t => t.id === "trip_3_south");
  const dadaOrder = cp.trips.findIndex(t => t.id === "trip_2a_dada");
  assert.ok(southOrder > 0 && southOrder < dadaOrder, "南线高优采集招募应排在杰斯塔之前");
  assert.ok(cp.levelingMilestones.some(m => m.includes("迪托利希") && m.includes("0 考试")), "迪托利希里程碑应写明 0 考试");

  const plainWithWeek = CL.buildChapterPlainText({ ...SAMPLE_CP, weeklySchedule: cp.weeklySchedule }, { "week:w0_open": true });
  assert.match(plainWithWeek, /\[x\] \*\*✅ W0~W2 已完成\*\*/);

  // T 数缩略总表 & 逐步 T 数守恒 & 用户决策一致性（跳过安娜 / 迪 0 考试 / 每趟具备 stageRoute）
  const tbl = CL.buildTurnScheduleTable(cp.trips, cp.freeTurns);
  assert.equal(tbl.totalTurns, 160);
  assert.equal(tbl.allocatedTurns, 160);
  assert.equal(tbl.rows.length, 8);
  assert.equal(tbl.rows[0].estTurns + tbl.rows[1].estTurns, 66, "前期+奥琳#2 已完成实机进度应精确为已耗 66T（余 94T）");
  assert.equal(tbl.rows[2].estTurns + tbl.rows[3].estTurns, 22, "8/27 2:21 出发 W3 两趟（碧晶招奥琳 13T + 封咒开黑翼 9T）应精准等于 22T（卡准 9/1 周六回城）");
  assert.equal(tbl.rows[tbl.rows.length - 1].remTurns, 0);
  for (const tr of cp.trips) {
    assert.ok(tr.stageRoute && Array.isArray(tr.stageRoute.waypoints) && tr.stageRoute.waypoints.length >= 2, `${tr.id} 应配置 stageRoute 航点`);
    const stepSum = (tr.steps || []).reduce((acc, st) => acc + (Number(st.estTurns) || 0), 0);
    assert.equal(stepSum, tr.estTurns, `${tr.id} 逐步 T 数之和 (${stepSum}) 必须等于本趟 estTurns (${tr.estTurns})`);
  }

  const anna = cp.paralogues.find(p => p.id === "para_05_anna");
  assert.ok(anna && anna.skippedByChoice === true, "安娜外传应按用户选择标记为迪线跳过");
  const kunlun = cp.mapNodes.find(n => n.id === "ch9_kunlun");
  assert.equal((kunlun.actions || []).join(" ").includes("Lv31 恶棍"), false, "昆仑之乡战前准备不应残留过时的 Lv31 恶棍");

  // 顶部筛选同步作用于分趟图文卡片
  const nodesById = Object.fromEntries(cp.mapNodes.map(n => [n.id, n]));
  assert.equal(CL.filterChapterTrips(cp.trips, { tripId: "trip_1_west", nodesById }).length, 1);
  assert.equal(CL.filterChapterTrips(cp.trips, { phase: "p2_ne", nodesById }).length, 3);
  assert.ok(CL.filterChapterTrips(cp.trips, { query: "拜纳绿洲", nodesById }).some(t => t.id === "trip_1_west"));

  // 单阶段专属地图自动视野裁切
  const vb = CL.computeStageMapViewBox([{ x: 542.5, y: 1286 }, { x: 1595.4, y: 1134.2 }]);
  assert.equal(vb.length, 4);
  assert.ok(vb[2] >= 960 && vb[3] >= 500 && vb[0] >= 0 && vb[1] >= 0);
});
