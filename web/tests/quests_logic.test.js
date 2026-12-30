const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const QL = require("../js/core/quests_logic.js");

const cfgPath = path.join(__dirname, "../../config/sidequests_data.json");
const rawCfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
// 模拟运行时已附加 renownMet / alreadyRecruited / readyInBag 字段
const sampleQuests = rawCfg.quests.map(q => ({
  ...q,
  renownMet: q.renownReq == null ? true : 7 >= q.renownReq,
  alreadyRecruited: q.recruitChar === "乌尔坦德",
  readyInBag: q.id === "SQID_パンドラの掘り出し物",
}));

test("config/sidequests_data.json 第 1 线过滤后共 72 个（迪线1线56+DLC1+救世15）且 52/56 跨章保留，隐藏 23 个 2/3 线追加支线", () => {
  const sum = QL.summarizeSidequests(sampleQuests, {});
  assert.equal(sum.total, 72);
  assert.equal(sum.hiddenCycle23Count, 23);
  assert.equal(sum.p1Total, 56);
  assert.equal(sum.crossChapterP1, 52);
  assert.equal(sum.sameChapterP1, 4);
  assert.equal(sum.urgent919Total, 8);
  assert.equal(sum.urgent1004Total, 4);
  assert.equal(sum.readyInBagTodo, 1);
  // 乌尔坦德已入队（1）+ 挑战书 1~5 已清（5）+ 奥琳琵娅 #1/#2/#3 全清入队（3）= 9 自动计入 doneCount
  assert.equal(sum.doneCount, 9);
  const olympia1 = sampleQuests.find(q => q.id === "SQID_オリンピア交渉1");
  const olympia2 = sampleQuests.find(q => q.id === "SQID_オリンピア交渉2");
  const olympia3 = sampleQuests.find(q => q.id === "SQID_オリンピア交渉3");
  assert.equal(QL.isQuestDone(olympia1, {}), true);
  assert.equal(QL.isQuestDone(olympia2, {}), true);
  assert.equal(QL.isQuestDone(olympia3, {}), true);
  const dione = sampleQuests.find(q => q.name === "寻求挑战者！飞枪的伊尔·伊拉");
  assert.equal(QL.isQuestDone(dione, {}), true);
  assert.equal(QL.isQuestDone(dione, { [dione.id]: false }), false);
});

test("filterSidequests 按范围、期限类型、状态与关键词精准过滤，且第 2/3 线任务严禁出现在第 1 线", () => {
  const active = QL.filterSidequests(sampleQuests, { scope: "active" }, {});
  assert.ok(active.some(q => q.name === "亡妹的饰品"));
  assert.ok(active.some(q => q.name === "神明吃的东西"));
  assert.ok(active.some(q => q.name === "寻求挑战者！猎剑骑士卡巴伊艾"));
  assert.ok(!active.some(q => q.name === "寻求挑战者！乾坤一射达米安"), "名声 8 挑战书不应混入当前名声 7 优先列表");

  const allFirstRoute = QL.filterSidequests(sampleQuests, { scope: "all" }, {});
  assert.equal(allFirstRoute.length, 72);
  assert.ok(allFirstRoute.every(q => Number(q.cycle || 0) === 0), "1 线全部列表严禁包含第 2/3 线才出现的任务");
  assert.equal(QL.filterSidequests(sampleQuests, { scope: "all", query: "鱼酱" }, {}).length, 0, "旅舍鱼酱(仅第2线)不得在1线搜索出现");
  assert.equal(QL.filterSidequests(sampleQuests, { scope: "all", query: "虫珍珠" }, {}).length, 0, "商会虫珍珠(仅第2线)不得在1线搜索出现");

  const chal = QL.filterSidequests(sampleQuests, { scope: "challenge" }, {});
  assert.equal(chal.length, 9);

  const rec = QL.filterSidequests(sampleQuests, { scope: "recruit" }, {});
  assert.equal(rec.length, 10);

  const p3 = QL.filterSidequests(sampleQuests, { scope: "part3" }, {});
  assert.equal(p3.length, 15);

  const ready = QL.filterSidequests(sampleQuests, { scope: "all", filter: "ready_bag" }, {});
  assert.equal(ready.length, 1);
  assert.equal(ready[0].name, "神明吃的东西");

  const search = QL.filterSidequests(sampleQuests, { scope: "all", query: "秘传·必杀碎" }, {});
  assert.equal(search.length, 1);
  assert.equal(search[0].dest, "封咒祭坛");

  // 勾选完成后状态筛选生效
  const doneMap = { "SQID_妹の形見": true };
  assert.equal(QL.isQuestDone(sampleQuests.find(q => q.name === "亡妹的饰品"), doneMap), true);
  const todoUrgent = QL.filterSidequests(sampleQuests, { scope: "active", filter: "urgent", status: "todo" }, doneMap);
  assert.equal(todoUrgent.length, 11);
});

test("groupSidequests 与 formatQuestSpan 输出顺序清晰且零异常", () => {
  const groups = QL.groupSidequests(QL.filterSidequests(sampleQuests, { scope: "all" }, {}));
  assert.equal(groups.length, 8);
  assert.equal(groups[0].key, "urgent_919");
  assert.equal(groups[groups.length - 1].key, "part3");

  const sister = sampleQuests.find(q => q.name === "亡妹的饰品");
  assert.equal(QL.formatQuestSpan(sister), "Ch9→Ch10 · 止 10/4 四");
  const p3q = sampleQuests.find(q => q.part === 3);
  assert.match(QL.formatQuestSpan(p3q), /^救世第 \d+→6 区分$/);
});
