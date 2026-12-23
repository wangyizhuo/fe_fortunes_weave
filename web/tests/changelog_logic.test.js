const test = require("node:test");
const assert = require("node:assert/strict");
const CL = require("../js/core/changelog_logic.js");

const SAMPLE_ENTRIES = [
  { version: "25931f0", date: "2026-12-23", title: "迪托利希侍道与纯本机Hook", category: "路线规划", tags: ["新功能"], decisions: [] },
  { version: "bb347e3", date: "2026-12-22", title: "同步 12-22 实机快照与穆入队", category: "快照与进度", tags: [], decisions: [{ scope: "全员", rule: "同步 shot_1222" }] },
  { version: "9804916", date: "2026-12-22", title: "迪托利希 Lv35-45 上级优化与低乱数高亮", category: "路线规划", tags: ["新功能"], decisions: [] },
  { version: "ed25d4e", date: "2026-12-21", title: "全站地图切换 fireemblem.top", category: "探索与地图", tags: ["新功能", "explore"], decisions: [] },
];

test("normalizeVersionId strips SW content hash suffix and leading v", () => {
  assert.equal(CL.normalizeVersionId("25931f0-a1b2c3d4e5"), "25931f0");
  assert.equal(CL.normalizeVersionId("vBB347E3"), "bb347e3");
  assert.equal(CL.normalizeVersionId("local"), "");
  assert.equal(CL.normalizeVersionId(""), "");
  assert.equal(CL.formatVersionLabel("25931f0-deadbeef00"), "v25931f0");
});

test("computeVersionDiff accurately extracts multi-version offline updates", () => {
  const diff = CL.computeVersionDiff(SAMPLE_ENTRIES, "ed25d4e-1111111111", "25931f0-2222222222");
  assert.equal(diff.status, "updated");
  assert.equal(diff.fromShort, "ed25d4e");
  assert.equal(diff.toShort, "25931f0");
  assert.equal(diff.count, 3);
  assert.deepEqual(diff.entries.map(e => e.version), ["25931f0", "bb347e3", "9804916"]);
  assert.equal(diff.isTruncated, false);
  const headline = CL.formatUpdateHeadline(diff);
  assert.match(headline, /ved25d4e → v25931f0/);
  assert.match(headline, /新增 3 个版本变化/);
});

test("computeVersionDiff distinguishes content_refreshed, up_to_date, and first_install", () => {
  const sameShaNewBuild = CL.computeVersionDiff(SAMPLE_ENTRIES, "25931f0-aaaaaaaaaa", "25931f0-bbbbbbbbbb");
  assert.equal(sameShaNewBuild.status, "content_refreshed");
  assert.equal(sameShaNewBuild.count, 0);
  assert.match(CL.formatUpdateHeadline(sameShaNewBuild), /25931f0-aaaaaaaaaa → 25931f0-bbbbbbbbbb/);

  const upToDate = CL.computeVersionDiff(SAMPLE_ENTRIES, "25931f0-aaaaaaaaaa", "25931f0-aaaaaaaaaa");
  assert.equal(upToDate.status, "up_to_date");
  assert.equal(upToDate.entries.length, 0);
  assert.match(CL.formatUpdateHeadline(upToDate), /当前已是最新版本 v25931f0/);

  const first = CL.computeVersionDiff(SAMPLE_ENTRIES, "", "25931f0-aaaaaaaaaa");
  assert.equal(first.status, "first_install");
  assert.equal(first.count, 1);
  assert.equal(first.latestEntry.version, "25931f0");
});

test("appendVersionHistory deduplicates rapid duplicates and caps list length", () => {
  const t0 = "2026-12-23T08:00:00.000Z";
  const t1 = "2026-12-23T08:00:05.000Z";
  const t2 = "2026-12-23T08:05:00.000Z";
  let hist = CL.appendVersionHistory([], {
    at: t0,
    trigger: "apply_update",
    status: "updated",
    fromRaw: "bb347e3-111",
    toRaw: "25931f0-222",
    count: 1,
    latestTitle: "迪托利希侍道",
  }, 3);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].triggerLabel, "点击「立即切换新版」");
  // 15 秒内完全相同事件去重
  hist = CL.appendVersionHistory(hist, {
    at: t1,
    trigger: "apply_update",
    status: "updated",
    fromRaw: "bb347e3-111",
    toRaw: "25931f0-222",
    count: 1,
  }, 3);
  assert.equal(hist.length, 1);
  // 新的刷新事件正常追加
  hist = CL.appendVersionHistory(hist, {
    at: t2,
    trigger: "manual_refresh",
    status: "up_to_date",
    fromRaw: "25931f0-222",
    toRaw: "25931f0-222",
    count: 0,
  }, 3);
  assert.equal(hist.length, 2);
  assert.equal(hist[0].status, "up_to_date");
});

test("filterChangelogEntries and summarizeChangelogCategories filter by category and keyword", () => {
  const cats = CL.summarizeChangelogCategories(SAMPLE_ENTRIES);
  assert.equal(cats[0].name, "路线规划");
  assert.equal(cats[0].count, 2);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { category: "快照与进度" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "shot_1222" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "fireemblem.top" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { category: "路线规划", query: "侍道" }).length, 1);
});
