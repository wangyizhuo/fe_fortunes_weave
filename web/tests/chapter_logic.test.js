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
  mapNodes: [
    { id: "n1", step: 1, name: "帝都鞑古席翁", x: 1595, y: 1134, phase: "p2_ne", phaseLabel: "阶段 2 · 东北线", phaseColor: "#ea580c", kind: "大本营/外传", priority: "P0", window: "全程", shortTag: "接外传", summary: "大本营", actions: ["换雷电剑"], region: "帝都周边", nearestStation: "东阿玛尔忒娅站", readyBarter: [{ item: "雷电剑", costText: "尤那魅 1/1" }] },
    { id: "n2", step: 2, name: "费扎恩关", x: 550, y: 1104, phase: "p1_west", phaseLabel: "阶段 1 · 西线", phaseColor: "#dc2626", kind: "主线前置", priority: "P0", window: "8/10", shortTag: "先踩绿勾", summary: "主线入口", actions: ["神道之门西传"], region: "帝都正西", nearestStation: "马兹神殿", readyBarter: [] },
    { id: "n3", step: 3, name: "帕恩朵拉港都", x: 2098, y: 778, phase: "p2_ne", phaseLabel: "阶段 2 · 东北线", phaseColor: "#ea580c", kind: "支线", priority: "P0", window: "8 月", shortTag: "交拉朗", summary: "神明吃的东西", actions: ["交拉朗"], region: "帝都东北", nearestStation: "艾欧希德站", readyBarter: [] },
  ],
  routeSegments: [
    { phase: "p1_west", color: "#dc2626", from: "n1", to: "n2", x1: 1595, y1: 1134, x2: 550, y2: 1104, label: "西传" },
    { phase: "p2_ne", color: "#ea580c", from: "n1", to: "n3", x1: 1595, y1: 1134, x2: 2098, y2: 778, label: "东北线" },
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
  ],
  recruits: [
    { id: "rec_杰斯塔", name: "杰斯塔", group: "now", tier: "必招", renown: 6, support: 3, cond: "清支线1-3", statusLabel: "可立刻挖角", isRecruited: false, note: "立刻挖" },
    { id: "rec_乌修拉", name: "乌修拉", group: "prep", tier: "必招", renown: 7, support: 3, cond: "清谭利穆恩外传", statusLabel: "名声/支援已够 · 等外传或支线", isRecruited: false, note: "10章挖" },
    { id: "rec_盖茨", name: "盖茨", group: "future", tier: "必招", renown: 10, support: 3, cond: "清贝特兰外传", statusLabel: "等名声 Lv10", isRecruited: false, note: "12章挖" },
  ],
  readyBarterNow: [{ priority: "P0", item: "雷电剑", place: "帝都鞑古席翁", costText: "太阳果 14/10 + 尤那魅 1/1" }],
  bossPrep: { battleName: "昆仑之乡之战", deployLimit: 7, tips: ["优先击破召唤师"] },
};

test("filterChapterNodes 与 filterChapterSegments 按阶段/类型/关键词/已完成准确筛选", () => {
  const west = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { phase: "p1_west" });
  assert.deepEqual(west.map(n => n.id), ["n2"]);
  const segWest = CL.filterChapterSegments(SAMPLE_CP.routeSegments, west, "p1_west");
  assert.equal(segWest.length, 1);
  assert.equal(segWest[0].to, "n2");

  const byQuery = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { query: "雷电剑" });
  assert.deepEqual(byQuery.map(n => n.id), ["n1"]);

  const hideDone = CL.filterChapterNodes(SAMPLE_CP.mapNodes, { hideDone: true, doneMap: { "node:n2": true } });
  assert.deepEqual(hideDone.map(n => n.id), ["n1", "n3"]);
});

test("summarizeChapterProgress 与 groupRecruits 精确汇总章节进度", () => {
  const s0 = CL.summarizeChapterProgress(SAMPLE_CP, {});
  assert.equal(s0.paralogues.total, 1);
  assert.equal(s0.quests.total, 1);
  assert.equal(s0.recruits.total, 2);
  assert.equal(s0.coreTotal, 4);
  assert.equal(s0.coreDone, 0);

  const s1 = CL.summarizeChapterProgress(SAMPLE_CP, { "para:p1": true, "quest:q1": true });
  assert.equal(s1.coreDone, 2);
  assert.equal(s1.pct, 50);

  const grps = CL.groupRecruits(SAMPLE_CP.recruits);
  assert.equal(grps.now.length, 1);
  assert.equal(grps.prep.length, 1);
  assert.equal(grps.future.length, 1);
});

test("computeChapterFitViewBox、buildChapterPlainText 与 buildChapterStandaloneMapHtml 输出合法完整", () => {
  const vb = CL.computeChapterFitViewBox(SAMPLE_CP.mapNodes, [210, 230, 2900, 2100], 3328, 2560);
  assert.equal(vb.length, 4);
  assert.ok(vb[0] >= 0 && vb[1] >= 0 && vb[0] + vb[2] <= 3328 && vb[1] + vb[3] <= 2560);

  const md = CL.buildChapterPlainText(SAMPLE_CP, { "para:p1": true });
  assert.match(md, /第 9 章 · 白卵传说/);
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
});

test("源配置 config/chapter_plan.json 结构完整且展示字段零日文假名", () => {
  const cfgPath = path.join(__dirname, "..", "..", "config", "chapter_plan.json");
  const raw = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const cp = (raw.chapters || []).find(c => c.id === raw.activeChapterId);
  assert.ok(cp && cp.id === "dietrich_p1_ch9");
  assert.ok(cp.mapNodes.length >= 12);
  assert.ok(cp.routeSegments.length >= 10);
  assert.equal(cp.paralogues.filter(p => p.scope === "current").length, 4);
  const displayCopy = JSON.stringify({
    title: cp.title,
    summary: cp.summary,
    criticalAlerts: cp.criticalAlerts,
    calendarMarks: cp.calendarMarks,
    paralogues: cp.paralogues,
    quests: cp.quests,
    mapNodes: cp.mapNodes.map(n => ({ name: n.name, shortTag: n.shortTag, summary: n.summary, actions: n.actions })),
  });
  assert.equal(/[\u3040-\u30ff]/.test(displayCopy), false, "章节展示文案不应包含日文假名");
});
