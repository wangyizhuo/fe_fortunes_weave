const test = require("node:test");
const assert = require("node:assert/strict");
const OL = require("../js/core/offline_logic.js");

test("buildCacheNames and findObsoleteCacheNames isolate managed caches and preserve active/font caches", () => {
  const names = OL.buildCacheNames("6d52e10-abc1234567");
  assert.equal(names.staticCache, "fe-fw-static-6d52e10-abc1234567");
  assert.equal(names.dataCache, "fe-fw-data-6d52e10-abc1234567");
  assert.equal(names.fontCache, "fe-fw-fonts-v1");

  const existing = [
    "fe-fw-static-old1",
    "fe-fw-data-old1",
    "fe-fw-static-6d52e10-abc1234567",
    "fe-fw-data-6d52e10-abc1234567",
    "fe-fw-fonts-v1",
    "unrelated-third-party-cache",
  ];
  const obsolete = OL.findObsoleteCacheNames(existing, names);
  assert.deepEqual(obsolete, ["fe-fw-static-old1", "fe-fw-data-old1"]);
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

