const test = require("node:test");
const assert = require("node:assert/strict");
const CL = require("../js/core/comments_logic.js");

test("Plan Mode comments CRUD: add, update, resolve, delete", () => {
  let list = [];
  list = CL.addComment(list, {
    targetId: "char:法毕欧",
    targetLabel: "法毕欧 (P1)",
    section: "mine",
    quote: "s15 萨满巫师（用 0 级）",
    text: "我要萨满精通，倾向保留 s2",
    at: "2026-11-26T10:00:00Z",
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].resolved, false);
  const id = list[0].id;

  // Empty text is ignored
  assert.equal(CL.addComment(list, { targetId: "char:法毕欧", text: "   " }).length, 1);

  list = CL.updateComment(list, id, "改主意：还是先看转职保底和技+1", "2026-11-26T10:05:00Z");
  assert.match(list[0].text, /改主意/);

  list = CL.toggleResolveComment(list, id);
  assert.equal(list[0].resolved, true);
  assert.equal(CL.commentsForTarget(list, "char:法毕欧", { includeResolved: false }).length, 0);
  assert.equal(CL.commentsForTarget(list, "char:法毕欧", { includeResolved: true }).length, 1);

  const s = CL.summarizeComments(list);
  assert.equal(s.total, 1);
  assert.equal(s.open, 0);
  assert.equal(s.resolved, 1);

  list = CL.deleteComment(list, id);
  assert.equal(list.length, 0);
});

test("formatPlanReviewExport formats grouped quotes, locators, version, and route choices", () => {
  const comments = CL.addComment([], {
    targetId: "char:努蒂奴",
    targetLabel: "努蒂奴 (P2)",
    section: "plan",
    viewHash: "#plan",
    anchorId: "sec-midgain-nutinu",
    xpath: '//*[@id="sec-midgain-nutinu"]/h4[1]',
    version: "b09bf2a",
    quote: "转职保底 +3",
    text: "提前 S/L 测 Lv16 重装",
    at: "2026-11-26T10:00:00Z",
  });
  // 无任何用户选择时，不应把空的「二、当前路线方案选择汇总」塞进 prompt
  const mdNoPicks = CL.formatPlanReviewExport({
    comments,
    proposals: [{ name: "努蒂奴" }],
    routePicks: {},
    formatRoutePicksExport: () => "- 努蒂奴：Lv16 重装步兵",
    meta: { version: "b09bf2a", builtAt: "2026-11-27 02:10 UTC", shotKey: "shot_11_24", viewHash: "#plan" },
  });
  assert.match(mdNoPicks, /版本：`b09bf2a`/);
  assert.match(mdNoPicks, /### 努蒂奴 \(P2\)/);
  assert.match(mdNoPicks, /引用：「转职保底 \+3」/);
  assert.match(mdNoPicks, /定位：视图 `#plan` · id `#sec-midgain-nutinu` · XPath `\/\/\*\[@id="sec-midgain-nutinu"\]\/h4\[1\]` · 版本 `b09bf2a`/);
  assert.match(mdNoPicks, /批注：提前 S\/L 测 Lv16 重装/);
  assert.doesNotMatch(mdNoPicks, /二、当前路线方案选择汇总/);

  // 当用户网页选择与站内已确认 defaultPick 完全一致且无备注时，不应导出无用的路线汇总
  const proposalsConfirmed = [
    {
      name: "努蒂奴",
      tier: "P2",
      status: "confirmed",
      defaultPick: "new_best",
      options: [
        { id: "new_best", title: "不考新职业", net: 270, diffVsBaseline: { net: 0, statDiffText: "9 项能力完全相同" } },
        { id: "old_baseline", title: "旧基准", net: 265, diffVsBaseline: { net: -5, statDiffText: "防-1" } },
      ],
    },
  ];
  const RL = require("../js/core/route_logic.js");
  const mdSamePick = CL.formatPlanReviewExport({
    comments,
    proposals: proposalsConfirmed,
    routePicks: { 努蒂奴: { optionId: "new_best" } },
    formatRoutePicksExport: RL.formatRoutePicksExport,
    meta: { version: "b09bf2a", builtAt: "2026-11-27 02:10 UTC", shotKey: "shot_11_24", viewHash: "#plan" },
  });
  assert.doesNotMatch(mdSamePick, /二、/);
  assert.match(mdSamePick, /^# 万紫千红 · 全站 Plan Mode 批注导出/m);

  // 当用户在网页改选了与站内已确认方案不同的选项或写了备注时，仅导出变更项
  const mdChangedPick = CL.formatPlanReviewExport({
    comments,
    proposals: proposalsConfirmed,
    routePicks: { 努蒂奴: { optionId: "old_baseline", note: "保留旧版" } },
    formatRoutePicksExport: RL.formatRoutePicksExport,
    meta: { version: "b09bf2a", builtAt: "2026-11-27 02:10 UTC", shotKey: "shot_11_24", viewHash: "#plan" },
  });
  assert.match(mdChangedPick, /## 二、路线方案变更（仅列与站内已确认方案不同项）/);
  assert.match(mdChangedPick, /努蒂奴 \[P2\]（网页改选：new_best → old_baseline）/);
  assert.match(mdChangedPick, /备注：保留旧版/);
  assert.match(mdChangedPick, /^# 万紫千红 · 全站 Plan Mode 批注与路线变更导出/m);
});

test("defaultCommentTarget and isInlineCommentTarget distinguish route vs non-route views", () => {
  const routeViews = ["mine", "next", "plan", "past", "l45", "opts", "long"];
  assert.deepEqual(CL.defaultCommentTarget("mine", routeViews), {
    targetId: "general",
    targetLabel: "全局路线规划",
  });
  assert.deepEqual(CL.defaultCommentTarget("skills", routeViews), {
    targetId: "page:skills",
    targetLabel: "技能图鉴（全页）",
  });
  assert.equal(CL.isInlineCommentTarget("mine", "char:迪托利希", routeViews), true);
  assert.equal(CL.isInlineCommentTarget("mine", "general", routeViews), false);
  assert.equal(CL.isInlineCommentTarget("skills", "skill:传送", routeViews), false);
});

