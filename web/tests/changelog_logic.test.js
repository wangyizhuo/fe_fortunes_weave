const test = require("node:test");
const assert = require("node:assert/strict");
const CL = require("../js/core/changelog_logic.js");

const SAMPLE_ENTRIES = [
  { version: "1.38.0", commit: "25931f0", date: "2026-12-23", title: "迪托利希侍道与纯本机Hook", category: "路线规划", tags: ["新功能"], decisions: [] },
  { version: "1.37.1", commit: "bb347e3", date: "2026-12-22", title: "同步 12-22 实机快照与穆入队", category: "快照与进度", tags: [], decisions: [{ scope: "全员", rule: "同步 shot_1222" }] },
  { version: "1.37.0", commit: "9804916", date: "2026-12-22", title: "迪托利希 Lv35-45 上级优化与低乱数高亮", category: "路线规划", tags: ["新功能"], decisions: [] },
  { version: "1.36.0", commit: "ed25d4e", mergeCommits: ["ec775b8"], date: "2026-12-21", title: "全站地图切换 fireemblem.top", category: "探索与地图", tags: ["新功能", "explore"], decisions: [] },
];

test("SemVer 2.0.0 parsing, validation, comparison, and +build metadata normalization", () => {
  assert.equal(CL.isValidSemver("1.38.0", { strict: true }), true);
  assert.equal(CL.isValidSemver("1.38.0+a1b2c3d4e5", { strict: true }), true);
  assert.equal(CL.isValidSemver("2.0.0-rc.1+build.9", { strict: true }), true);
  assert.equal(CL.isValidSemver("v1.38.0", { strict: true }), false);
  assert.equal(CL.isValidSemver("v1.38.0"), true);
  assert.equal(CL.isValidSemver("01.2.3"), false);
  assert.equal(CL.isValidSemver("25931f0"), false);

  assert.equal(CL.compareSemver("1.9.9", "1.10.0"), -1);
  assert.equal(CL.compareSemver("1.38.0-rc.1", "1.38.0"), -1);
  assert.equal(CL.compareSemver("1.38.0+aaaa", "1.38.0+bbbb"), 0);
  assert.equal(CL.compareSemver("2.0.0", "1.99.9"), 1);

  assert.equal(CL.normalizeVersionId("1.38.0+a1b2c3d4e5"), "1.38.0");
  assert.equal(CL.normalizeVersionId("v1.38.0-rc.1+deadbeef00"), "1.38.0-rc.1");
  assert.equal(CL.normalizeVersionId("25931f0-a1b2c3d4e5"), "25931f0");
  assert.equal(CL.normalizeVersionId("vBB347E3"), "bb347e3");
  assert.equal(CL.normalizeVersionId("local"), "");
  assert.equal(CL.normalizeVersionId(""), "");
  assert.equal(CL.formatVersionLabel("1.38.0+deadbeef00"), "v1.38.0");
});

test("computeVersionDiff accurately extracts SemVer multi-version offline updates and resolves legacy git hashes seamlessly", () => {
  const diff = CL.computeVersionDiff(SAMPLE_ENTRIES, "1.36.0+1111111111", "1.38.0+2222222222");
  assert.equal(diff.status, "updated");
  assert.equal(diff.fromShort, "1.36.0");
  assert.equal(diff.toShort, "1.38.0");
  assert.equal(diff.count, 3);
  assert.deepEqual(diff.entries.map(e => e.version), ["1.38.0", "1.37.1", "1.37.0"]);
  assert.equal(diff.isTruncated, false);
  const headline = CL.formatUpdateHeadline(diff);
  assert.match(headline, /v1\.36\.0 → v1\.38\.0/);
  assert.match(headline, /新增 3 个版本变化/);

  // 向下兼容旧版浏览器 localStorage 中的 Git 短哈希（含合并节点哈希），自动映射为对应条目的 SemVer
  const legacyDiff = CL.computeVersionDiff(SAMPLE_ENTRIES, "ed25d4e-1111111111", "1.38.0+2222222222");
  assert.equal(legacyDiff.status, "updated");
  assert.equal(legacyDiff.fromShort, "1.36.0");
  assert.equal(legacyDiff.toShort, "1.38.0");
  assert.equal(legacyDiff.count, 3);

  const sameReleaseLegacy = CL.computeVersionDiff(SAMPLE_ENTRIES, "25931f0", "1.38.0");
  assert.equal(sameReleaseLegacy.status, "up_to_date");
  assert.equal(sameReleaseLegacy.count, 0);
});

test("computeVersionDiff distinguishes content_refreshed (+build change), up_to_date, and first_install", () => {
  const sameVerNewBuild = CL.computeVersionDiff(SAMPLE_ENTRIES, "1.38.0+aaaaaaaaaa", "1.38.0+bbbbbbbbbb");
  assert.equal(sameVerNewBuild.status, "content_refreshed");
  assert.equal(sameVerNewBuild.count, 0);
  assert.match(CL.formatUpdateHeadline(sameVerNewBuild), /1\.38\.0\+aaaaaaaaaa → 1\.38\.0\+bbbbbbbbbb/);

  const upToDate = CL.computeVersionDiff(SAMPLE_ENTRIES, "1.38.0+aaaaaaaaaa", "1.38.0+aaaaaaaaaa");
  assert.equal(upToDate.status, "up_to_date");
  assert.equal(upToDate.entries.length, 0);
  assert.match(CL.formatUpdateHeadline(upToDate), /当前已是最新版本 v1\.38\.0/);

  const first = CL.computeVersionDiff(SAMPLE_ENTRIES, "", "1.38.0+aaaaaaaaaa");
  assert.equal(first.status, "first_install");
  assert.equal(first.count, 1);
  assert.equal(first.latestEntry.version, "1.38.0");
});

test("appendVersionHistory deduplicates rapid duplicates and caps list length", () => {
  const t0 = "2026-12-23T08:00:00.000Z";
  const t1 = "2026-12-23T08:00:05.000Z";
  const t2 = "2026-12-23T08:05:00.000Z";
  let hist = CL.appendVersionHistory([], {
    at: t0,
    trigger: "apply_update",
    status: "updated",
    fromRaw: "1.37.1+111",
    toRaw: "1.38.0+222",
    count: 1,
    latestTitle: "迪托利希侍道",
  }, 3);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].fromShort, "1.37.1");
  assert.equal(hist[0].toShort, "1.38.0");
  assert.equal(hist[0].triggerLabel, "点击「立即切换新版」");
  hist = CL.appendVersionHistory(hist, {
    at: t1,
    trigger: "apply_update",
    status: "updated",
    fromRaw: "1.37.1+111",
    toRaw: "1.38.0+222",
    count: 1,
  }, 3);
  assert.equal(hist.length, 1);
  hist = CL.appendVersionHistory(hist, {
    at: t2,
    trigger: "manual_refresh",
    status: "up_to_date",
    fromRaw: "1.38.0+222",
    toRaw: "1.38.0+222",
    count: 0,
  }, 3);
  assert.equal(hist.length, 2);
  assert.equal(hist[0].status, "up_to_date");
});

test("filterChangelogEntries matches SemVer version, commit hash, category, planChanges, and keywords", () => {
  const cats = CL.summarizeChangelogCategories(SAMPLE_ENTRIES);
  assert.equal(cats[0].name, "路线规划");
  assert.equal(cats[0].count, 2);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { category: "快照与进度" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "1.37.1" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "v1.38.0" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "bb347e3" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { query: "shot_1222" }).length, 1);
  assert.equal(CL.filterChangelogEntries(SAMPLE_ENTRIES, { category: "路线规划", query: "侍道" }).length, 1);
});

test("collectDiffPlanChanges aggregates and prioritizes concrete replan & recommendation changes ahead of snapshot advances", () => {
  const entriesWithImpacts = [
    {
      version: "1.61.0",
      title: "统一单一数据源",
      ruleChanges: ["单一规划器入口"],
      planChanges: [
        { char: "迪托利希", kind: "replan", kindLabel: "路线变更", summary: "+考 Lv36 侍道；终点 Lv38→Lv37", detail: "点数 -4 · 加权 -11 分" },
      ],
    },
    {
      version: "1.60.1",
      title: "早转时效择时",
      planChanges: [
        { char: "法毕欧", kind: "snapshot", kindLabel: "快照推进", summary: "实机 Lv22→Lv23" },
        { char: "米迦艾拉", kind: "adv_plan", kindLabel: "Lv45早转择时", summary: "巨型重甲兵 Lv42→Lv35" },
      ],
    },
  ];
  assert.equal(CL.filterChangelogEntries(entriesWithImpacts, { query: "巨型重甲兵" }).length, 1);
  assert.equal(CL.filterChangelogEntries(entriesWithImpacts, { query: "单一规划器入口" }).length, 1);

  const agg = CL.collectDiffPlanChanges(entriesWithImpacts, 5);
  assert.equal(agg.totalCount, 3);
  assert.equal(agg.actionCount, 2);
  assert.equal(agg.snapshotCount, 1);
  assert.deepEqual(agg.items.map(x => x.char), ["迪托利希", "米迦艾拉", "法毕欧"]);
  assert.equal(agg.items[0].version, "1.61.0");
});

test("resolveVersionDisplayState prevents stale old version display and avoids premature/contradictory version during SW updates", () => {
  // 1) 正常已同步至 v1.66.0
  const ok = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.66.0",
    swVersion: "1.66.0+981c88bcda",
    swScriptVersion: "1.66.0+981c88bcda",
    hasUpdate: false,
  });
  assert.equal(ok.currentShort, "1.66.0");
  assert.equal(ok.currentLabel, "v1.66.0");
  assert.equal(ok.buildDisplay, "1.66.0+981c88bcda");
  assert.equal(ok.buildSuffix, "（+981c88bcda）");
  assert.equal(ok.hasPendingSwitch, false);
  assert.equal(ok.isRunningOlderThanRemote, false);

  // 2) 新版 SW 已激活 (1.66.0)，但 CDN / 超时返回了旧版 manifest (1.65.0) 与旧版 changelog (1.65.0)：绝不能倒退显示旧版 v1.65.0！
  const staleMeta = CL.resolveVersionDisplayState({
    manifestVersion: "1.65.0",
    changelogVersion: "1.65.0",
    swVersion: "1.66.0+981c88bcda",
    swScriptVersion: "1.66.0+981c88bcda",
    hasUpdate: false,
  });
  assert.equal(staleMeta.currentShort, "1.66.0");
  assert.equal(staleMeta.currentLabel, "v1.66.0");
  assert.equal(staleMeta.latestKnownShort, "1.66.0");

  // 3) 仅内存中的 changelogData.currentVersion 陈旧 (1.65.0)，manifest 与 SW 已是 1.66.0：#changelog 必须显示 v1.66.0
  const staleChg = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.65.0",
    swVersion: "1.66.0+981c88bcda",
    swScriptVersion: "1.66.0+981c88bcda",
    hasUpdate: false,
  });
  assert.equal(staleChg.currentShort, "1.66.0");
  assert.equal(staleChg.currentLabel, "v1.66.0");

  // 4) 旧版 SW (1.65.0+old) 仍在控场，新版 SW (1.66.0+new) 已安装处于 waiting，network-first manifest 已先拿到 1.66.0：
  //    切换前应诚实展示当前运行版 v1.65.0（+old）+ 待切换新版 v1.66.0，且 pendingFromVersion 为 1.65.0（避免切完丢 diff）
  const waiting = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.66.0",
    swVersion: "1.65.0+1111111111",
    swScriptVersion: "1.65.0+1111111111",
    waitingVersion: "1.66.0+2222222222",
    hasUpdate: true,
  });
  assert.equal(waiting.currentShort, "1.65.0");
  assert.equal(waiting.currentLabel, "v1.65.0");
  assert.equal(waiting.waitingShort, "1.66.0");
  assert.equal(waiting.waitingLabel, "v1.66.0");
  assert.equal(waiting.buildSuffix, "（+1111111111）");
  assert.equal(waiting.hasPendingSwitch, true);
  assert.equal(waiting.pendingFromVersion, "1.65.0");
  assert.equal(waiting.pendingFromSwVersion, "1.65.0+1111111111");
  assert.equal(waiting.isRunningOlderThanRemote, true);

  // 5) 重新打开页面瞬间：旧 SW (1.65.0+old) 控场，manifest 已返回 1.66.0，新 SW 尚未完成安装（hasUpdate 尚为 false）：
  //    标记 isRunningOlderThanRemote=true，保持当前运行版 v1.65.0，防止提前覆写 lastSeen 为 1.66.0
  const reopenRace = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.66.0",
    swVersion: "1.65.0+1111111111",
    swScriptVersion: "1.65.0+1111111111",
    hasUpdate: false,
  });
  assert.equal(reopenRace.currentShort, "1.65.0");
  assert.equal(reopenRace.latestKnownShort, "1.66.0");
  assert.equal(reopenRace.isRunningOlderThanRemote, true);
  assert.equal(reopenRace.pendingFromVersion, "1.65.0");

  // 6) 若旧 SW 已通过 REFRESH_CACHE 主动同步缓存到 1.66.0+2222222222（无 waiting SW）：
  //    此时 swVersion (cacheVersion) 已升级到 1.66.0，不再是运行落后状态
  const refreshedInPlace = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.66.0",
    swVersion: "1.66.0+2222222222",
    swScriptVersion: "1.65.0+1111111111",
    hasUpdate: false,
  });
  assert.equal(refreshedInPlace.currentShort, "1.66.0");
  assert.equal(refreshedInPlace.isRunningOlderThanRemote, false);

  // 7) 无 Service Worker 环境（file:// 或隐身禁用 SW）：取 manifest / changelog 中的最高 SemVer
  const noSw = CL.resolveVersionDisplayState({
    manifestVersion: "1.66.0",
    changelogVersion: "1.65.0",
    swVersion: "",
    hasUpdate: false,
  });
  assert.equal(noSw.currentShort, "1.66.0");
  assert.equal(noSw.buildDisplay, "v1.66.0");
  assert.equal(noSw.buildSuffix, "");
  assert.equal(noSw.isRunningOlderThanRemote, false);
});

