const test = require("node:test");
const assert = require("node:assert/strict");
const OL = require("../js/core/offline_logic.js");

test("buildCacheNames uses persistent shared v2 buckets across versions and findObsoleteCacheNames cleans legacy v1 buckets", () => {
  const namesA = OL.buildCacheNames("6d52e10-abc1234567");
  const namesB = OL.buildCacheNames("9f88c21-def9876543");
  assert.equal(namesA.version, "6d52e10-abc1234567");
  assert.equal(namesB.version, "9f88c21-def9876543");
  assert.equal(namesA.staticCache, "fe-fw-static-v2");
  assert.equal(namesA.dataCache, "fe-fw-data-v2");
  assert.equal(namesA.metaCache, "fe-fw-meta-v2");
  assert.equal(namesA.fontCache, "fe-fw-fonts-v1");
  assert.equal(namesA.staticCache, namesB.staticCache);
  assert.equal(namesA.dataCache, namesB.dataCache);

  const existing = [
    "fe-fw-static-old1",
    "fe-fw-data-old1",
    "fe-fw-static-6d52e10-abc1234567",
    "fe-fw-static-v2",
    "fe-fw-data-v2",
    "fe-fw-meta-v2",
    "fe-fw-fonts-v1",
    "unrelated-third-party-cache",
  ];
  const obsolete = OL.findObsoleteCacheNames(existing, namesA);
  assert.deepEqual(obsolete, [
    "fe-fw-static-old1",
    "fe-fw-data-old1",
    "fe-fw-static-6d52e10-abc1234567",
  ]);
});

test("parseSwManifestScript, urlToScopeRel, dataModuleIdOfRel, and planIncrementalCacheSync perform per-file SHA-256 delta updates", () => {
  const scope = "https://wangyizhuo.github.io/fe_fortunes_weave/";
  assert.equal(OL.urlToScopeRel("https://wangyizhuo.github.io/fe_fortunes_weave/", scope), "./");
  assert.equal(OL.urlToScopeRel("https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json", scope), "./data/route.json");
  assert.equal(OL.urlToScopeRel("https://example.com/data/route.json", scope), "");
  assert.equal(OL.dataModuleIdOfRel("./data/route.json"), "route");
  assert.equal(OL.dataModuleLabelOfRel("./data/changelog.json"), "版本更新日志");

  const parsed = OL.parseSwManifestScript('/* auto */\nself.__FE_SW_MANIFEST__ = {"schemaVersion":2,"version":"v2","assetHashes":{"./styles.css":"111111111111"}};\n');
  assert.equal(parsed.version, "v2");
  assert.equal(parsed.assetHashes["./styles.css"], "111111111111");
  assert.equal(OL.parseSwManifestScript("invalid script"), null);

  const staticAssets = ["./", "./index.html", "./styles.css", "./assets/world_map.jpg"];
  const dataAssets = ["./data/manifest.json", "./data/route.json", "./data/explore.json", "./data/skills.json"];
  const prevHashes = {
    "./": "h_idx",
    "./index.html": "h_idx",
    "./styles.css": "h_css",
    "./assets/world_map.jpg": "h_map",
    "./data/manifest.json": "h_man_1",
    "./data/route.json": "h_route_1",
    "./data/explore.json": "h_exp_1",
    "./data/skills.json": "h_sk_1",
  };
  const sizes = {
    "./": 4000,
    "./index.html": 4000,
    "./styles.css": 50000,
    "./assets/world_map.jpg": 266000,
    "./data/manifest.json": 1200,
    "./data/route.json": 3700000,
    "./data/explore.json": 1400000,
    "./data/skills.json": 1300000,
  };

  // 1) 冷启动首次全量安装
  const cold = OL.planIncrementalCacheSync({
    prevHashes: {},
    nextHashes: prevHashes,
    assetSizes: sizes,
    staticAssets,
    dataAssets,
    cachedStaticRels: [],
    cachedDataRels: [],
  });
  assert.equal(cold.mode, "initial_full");
  assert.equal(cold.fetchedCount, 8);
  assert.equal(cold.reusedCount, 0);

  // 2) 仅 route.json + manifest.json 发生更新：其余 6 个文件（含地图、explore、skills、CSS）全部原地复用
  const nextHashes = {
    ...prevHashes,
    "./data/manifest.json": "h_man_2",
    "./data/route.json": "h_route_2",
  };
  const inc = OL.planIncrementalCacheSync({
    prevHashes,
    nextHashes,
    assetSizes: sizes,
    staticAssets,
    dataAssets,
    cachedStaticRels: [...staticAssets, "./js/obsolete_old.js"],
    cachedDataRels: [...dataAssets, "./data/obsolete_old.json"],
  });
  assert.equal(inc.mode, "incremental");
  assert.deepEqual(inc.fetchStatic, []);
  assert.deepEqual(inc.fetchData, ["./data/manifest.json", "./data/route.json"]);
  assert.equal(inc.reusedCount, 6);
  assert.deepEqual(inc.pruneStatic, ["./js/obsolete_old.js"]);
  assert.deepEqual(inc.pruneData, ["./data/obsolete_old.json"]);
  assert.deepEqual(inc.updatedDataModules.map(m => m.id), ["route"]);
  assert.deepEqual(inc.reusedDataModules.map(m => m.id), ["explore", "skills"]);
  assert.equal(inc.fetchedBytes, 3701200);
  assert.equal(inc.reusedBytes, 4000 + 4000 + 50000 + 266000 + 1400000 + 1300000);
  assert.match(inc.summaryText, /仅增量更新 2 个变更文件/);
  assert.match(inc.summaryText, /路线规划/);
  assert.match(inc.summaryText, /直接复用 6 个未变更本地缓存/);

  // 3) 自愈：若某个未变更文件（如 world_map.jpg）被浏览器清理不在 Cache Storage 中，必须自动补拉
  const healed = OL.planIncrementalCacheSync({
    prevHashes: nextHashes,
    nextHashes,
    assetSizes: sizes,
    staticAssets,
    dataAssets,
    cachedStaticRels: ["./", "./index.html", "./styles.css"],
    cachedDataRels: dataAssets,
  });
  assert.deepEqual(healed.fetchStatic, ["./assets/world_map.jpg"]);
  assert.deepEqual(healed.fetchData, []);

  // 4) 完全无变更：0 个文件需重新下载
  const upToDate = OL.planIncrementalCacheSync({
    prevHashes: nextHashes,
    nextHashes,
    assetSizes: sizes,
    staticAssets,
    dataAssets,
    cachedStaticRels: staticAssets,
    cachedDataRels: dataAssets,
  });
  assert.equal(upToDate.mode, "up_to_date");
  assert.equal(upToDate.fetchedCount, 0);
  assert.equal(upToDate.reusedCount, 8);
  assert.match(upToDate.summaryText, /0 个文件需重新下载/);

  // 5) 强制全量重拉（forceAll: true）
  const forced = OL.planIncrementalCacheSync({
    prevHashes: nextHashes,
    nextHashes,
    assetSizes: sizes,
    staticAssets,
    dataAssets,
    cachedStaticRels: staticAssets,
    cachedDataRels: dataAssets,
    forceAll: true,
  });
  assert.equal(forced.mode, "force_full");
  assert.equal(forced.fetchedCount, 8);
  assert.equal(forced.reusedCount, 0);
});

test("classifyRequest routes GitHub Pages subdirectory URLs accurately across navigate/data/static/font/passthrough", () => {
  const scope = "https://wangyizhuo.github.io/fe_fortunes_weave/";

  // Navigation & HTML shell
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/", scope, true), "navigate");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/#next", scope, true), "navigate");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/index.html", scope, false), "navigate");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/growth-route.html", scope, false), "navigate");

  // Module JSON data files
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json", scope, false), "data");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/data/manifest.json", scope, false), "data");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/data/explore.json", scope, false), "data");

  // Static shell, scripts, styles, manifest, images
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/styles.css", scope, false), "static");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/js/app.js", scope, false), "static");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/assets/world_map.jpg", scope, false), "static");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/manifest.webmanifest", scope, false), "static");

  // SW script & manifest script must bypass SW fetch interception so browser update checks hit server
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/sw.js", scope, false), "passthrough");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/fe_fortunes_weave/sw-assets.js", scope, false), "passthrough");

  // Fonts & external domains
  assert.equal(OL.classifyRequest("https://fonts.googleapis.com/css2?family=Noto+Sans+SC", scope, false), "font");
  assert.equal(OL.classifyRequest("https://fonts.gstatic.com/s/notosanssc/v1/test.woff2", scope, false), "font");
  assert.equal(OL.classifyRequest("https://fireemblem.top/maps", scope, false), "passthrough");
  assert.equal(OL.classifyRequest("https://wangyizhuo.github.io/other_repo/index.html", scope, false), "passthrough");
});

test("buildPrecacheList deduplicates assets and falls back cleanly when manifest is omitted", () => {
  const fb = OL.buildPrecacheList(null);
  assert.equal(fb.version, "fallback");
  assert.ok(fb.staticAssets.includes("./index.html"));
  assert.ok(fb.dataAssets.includes("./data/route.json"));

  const custom = OL.buildPrecacheList({
    version: "abc123",
    builtAt: "2026-12-04 09:00 UTC",
    staticAssets: ["./", "./index.html", "./index.html", "./styles.css"],
    dataAssets: ["./data/manifest.json", "./data/route.json", "./data/route.json"],
  });
  assert.equal(custom.version, "abc123");
  assert.deepEqual(custom.staticAssets, ["./", "./index.html", "./styles.css"]);
  assert.deepEqual(custom.dataAssets, ["./data/manifest.json", "./data/route.json"]);
  assert.equal(custom.allAssets.length, 5);
});

test("shouldRegisterServiceWorker allows HTTPS and localhost/127.0.0.1 only", () => {
  assert.equal(OL.shouldRegisterServiceWorker({ protocol: "https:", hostname: "wangyizhuo.github.io" }), true);
  assert.equal(OL.shouldRegisterServiceWorker({ protocol: "http:", hostname: "localhost" }), true);
  assert.equal(OL.shouldRegisterServiceWorker({ protocol: "http:", hostname: "127.0.0.1" }), true);
  assert.equal(OL.shouldRegisterServiceWorker({ protocol: "file:", hostname: "" }), false);
  assert.equal(OL.shouldRegisterServiceWorker({ protocol: "http:", hostname: "example.com" }), false);
});

test("formatOfflineBadgeState and formatBytes cover online, offline, update, refreshing, and file:// modes", () => {
  const ready = OL.formatOfflineBadgeState({
    supported: true,
    online: true,
    cacheReady: true,
    cachedCount: 38,
    totalCount: 38,
    version: "v1",
  });
  assert.equal(ready.tone, "ok");
  assert.equal(ready.label, "离线可用");
  assert.equal(ready.showUpdateBtn, false);

  const offlineOk = OL.formatOfflineBadgeState({
    supported: true,
    online: false,
    cacheReady: true,
    cachedCount: 38,
    totalCount: 38,
  });
  assert.equal(offlineOk.tone, "opt");
  assert.equal(offlineOk.label, "离线模式");

  const hasUpd = OL.formatOfflineBadgeState({
    supported: true,
    online: true,
    cacheReady: true,
    hasUpdate: true,
  });
  assert.equal(hasUpd.tone, "warn");
  assert.equal(hasUpd.label, "发现新版本");
  assert.equal(hasUpd.showUpdateBtn, true);

  const fileMode = OL.formatOfflineBadgeState({ protocol: "file:", supported: false, online: false });
  assert.equal(fileMode.tone, "ok");
  assert.equal(fileMode.label, "本地离线文件");

  assert.equal(OL.formatBytes(512), "512 B");
  assert.equal(OL.formatBytes(2048), "2.0 KB");
  assert.equal(OL.formatBytes(5.7 * 1024 * 1024), "5.7 MB");
});

test("detectInstallMode and mobileNavGroupOf handle Android/Chrome prompt, iOS Safari, standalone, and mobile tabbar grouping", () => {
  const androidPrompt = OL.detectInstallMode({
    userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/128.0 Mobile",
    isStandalone: false,
    hasDeferredPrompt: true,
    protocol: "https:",
  });
  assert.equal(androidPrompt.mode, "prompt");
  assert.equal(androidPrompt.showButton, true);

  const iosSafari = OL.detectInstallMode({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
    isStandalone: false,
    hasDeferredPrompt: false,
    protocol: "https:",
  });
  assert.equal(iosSafari.mode, "ios");
  assert.equal(iosSafari.showButton, true);
  assert.match(iosSafari.guide, /添加到主屏幕/);

  const ipadDesktopUa = OL.detectInstallMode({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    maxTouchPoints: 5,
    isStandalone: false,
    hasDeferredPrompt: false,
    protocol: "https:",
  });
  assert.equal(ipadDesktopUa.mode, "ios");

  const installed = OL.detectInstallMode({
    userAgent: "iPhone",
    isStandalone: true,
    hasDeferredPrompt: true,
    protocol: "https:",
  });
  assert.equal(installed.mode, "installed");
  assert.equal(installed.showButton, false);

  assert.equal(OL.mobileNavGroupOf("route"), "route");
  assert.equal(OL.mobileNavGroupOf("affinity"), "affinity");
  assert.equal(OL.mobileNavGroupOf("explore"), "explore");
  assert.equal(OL.mobileNavGroupOf("items"), "items");
  assert.equal(OL.mobileNavGroupOf("classes"), "codex");
  assert.equal(OL.mobileNavGroupOf("skills"), "codex");
  assert.equal(OL.mobileNavGroupOf("chars"), "codex");
});

test("buildPrecacheList preserves semver, buildVersionedAssetUrl busts CDN max-age caches, and isMetaVersionStale blocks stale downgrades", () => {
  // 1) buildPrecacheList 必须保留显式 semver 或从 "1.66.0+hash" 自动剥离出 semver，供 SW 校验版本
  const explicit = OL.buildPrecacheList({
    version: "1.66.0+981c88bcda",
    semver: "1.66.0",
    builtAt: "2026-12-27 07:41 UTC",
  });
  assert.equal(explicit.semver, "1.66.0");

  const derived = OL.buildPrecacheList({
    version: "1.66.0+981c88bcda",
    builtAt: "2026-12-27 07:41 UTC",
  });
  assert.equal(derived.semver, "1.66.0");

  const fallback = OL.buildPrecacheList(null);
  assert.equal(fallback.semver, "");

  // 2) buildVersionedAssetUrl 为变更文件附加 ?v=<hash> 穿透 GitHub Pages Fastly CDN max-age=600
  assert.equal(
    OL.buildVersionedAssetUrl("https://wangyizhuo.github.io/fe_fortunes_weave/data/manifest.json", "abcd1234ef56"),
    "https://wangyizhuo.github.io/fe_fortunes_weave/data/manifest.json?v=abcd1234ef56"
  );
  assert.equal(
    OL.buildVersionedAssetUrl("https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json?foo=1#frag", "998877665544"),
    "https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json?foo=1&v=998877665544"
  );
  assert.equal(
    OL.buildVersionedAssetUrl("https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json", ""),
    "https://wangyizhuo.github.io/fe_fortunes_weave/data/route.json"
  );

  // 3) isMetaVersionStale 识别 CDN / 慢网返回的旧版 manifest/changelog 倒退，防止新版被旧版覆盖
  assert.equal(OL.isMetaVersionStale("1.65.0", "1.66.0"), true);
  assert.equal(OL.isMetaVersionStale("1.9.9", "1.10.0"), true);
  assert.equal(OL.isMetaVersionStale("1.66.0", "1.66.0"), false);
  assert.equal(OL.isMetaVersionStale("1.67.0", "1.66.0"), false);
  assert.equal(OL.isMetaVersionStale("1.65.0", "1.66.0+981c88bcda"), true);
  assert.equal(OL.isMetaVersionStale("1.66.0", ""), false);
  assert.equal(OL.isMetaVersionStale("", "1.66.0"), true);
});


