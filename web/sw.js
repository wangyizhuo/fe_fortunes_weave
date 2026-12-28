/* 万紫千红养成规划台 · Service Worker（按单文件 SHA-256 指纹增量差量缓存 + 全站离线运行） */
/* global self, caches, fetch, Response, Request, URL, importScripts */
importScripts("./js/core/offline_logic.js");
try {
  importScripts("./sw-assets.js");
} catch (_) {
  // 允许直接预览未构建的 web/ 目录，回退到 offline_logic 内置基础清单
}

const OL = self.FE.offlineLogic;
const SCRIPT_PREC = OL.buildPrecacheList(self.__FE_SW_MANIFEST__);
let ACTIVE_PREC = SCRIPT_PREC;
const NAMES = OL.buildCacheNames(SCRIPT_PREC.version);
let HAS_MANUAL_REFRESH = false;
let OWN_LAST_SYNC = null;

function scopeUrlOf(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

function metaEntryUrl() {
  return scopeUrlOf("./__fe_sw_cache_meta__.json");
}

async function readCacheMeta() {
  try {
    const metaCache = await caches.open(NAMES.metaCache);
    const res = await metaCache.match(metaEntryUrl());
    if (res && res.ok) {
      const parsed = await res.json();
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    }
  } catch (_) {}
  return { version: "", builtAt: "", assetHashes: {}, lastSync: null };
}

async function writeCacheMeta(metaObj) {
  try {
    const metaCache = await caches.open(NAMES.metaCache);
    await metaCache.put(
      metaEntryUrl(),
      new Response(JSON.stringify(metaObj), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      })
    );
  } catch (_) {}
}

async function migrateLegacyV1CachesIfNeeded(stCache, dtCache) {
  const [stKeys, dtKeys] = await Promise.all([stCache.keys(), dtCache.keys()]);
  if (stKeys.length > 0 || dtKeys.length > 0) return;
  try {
    const allNames = await caches.keys();
    for (const cname of allNames) {
      if (cname === NAMES.staticCache || cname === NAMES.dataCache || cname === NAMES.metaCache || cname === NAMES.fontCache) {
        continue;
      }
      if (cname.startsWith("fe-fw-static-")) {
        const oldC = await caches.open(cname);
        for (const req of await oldC.keys()) {
          const hit = await oldC.match(req);
          if (hit) await stCache.put(req, hit.clone());
        }
      } else if (cname.startsWith("fe-fw-data-")) {
        const oldC = await caches.open(cname);
        for (const req of await oldC.keys()) {
          const hit = await oldC.match(req);
          if (hit) await dtCache.put(req, hit.clone());
        }
      }
    }
  } catch (_) {}
}

async function cacheAssetList(cache, relPaths, fetchMode, assetHashes) {
  const failed = [];
  const succeeded = [];
  if (!relPaths.length) return { cached: 0, succeeded, failed };
  let cursor = 0;
  const concurrency = 6;
  const worker = async () => {
    while (cursor < relPaths.length) {
      const rel = relPaths[cursor++];
      const fullUrl = scopeUrlOf(rel);
      const fileHash = assetHashes && assetHashes[rel] ? assetHashes[rel] : "";
      const fetchUrl = OL.buildVersionedAssetUrl(fullUrl, fileHash);
      try {
        const req = new Request(fetchUrl, { cache: fetchMode || "no-store" });
        const res = await fetch(req);
        if (res && res.ok) {
          await cache.put(fullUrl, res.clone());
          succeeded.push(rel);
        } else {
          failed.push(rel);
        }
      } catch (_) {
        failed.push(rel);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, relPaths.length)) }, worker));
  return { cached: succeeded.length, succeeded, failed };
}

async function pruneAssetList(cache, relPaths) {
  if (!relPaths || !relPaths.length) return;
  await Promise.all(relPaths.map(rel => cache.delete(scopeUrlOf(rel)).catch(() => false)));
}

async function fetchLatestPrecacheManifest() {
  try {
    const bustUrl = OL.buildVersionedAssetUrl(scopeUrlOf("./sw-assets.js"), String(Date.now()));
    const res = await fetch(new Request(bustUrl, { cache: "no-store" }));
    if (res && res.ok) {
      const txt = await res.text();
      const parsed = OL.parseSwManifestScript(txt);
      if (parsed) {
        ACTIVE_PREC = OL.buildPrecacheList(parsed);
        HAS_MANUAL_REFRESH = true;
        return ACTIVE_PREC;
      }
    }
  } catch (_) {}
  return ACTIVE_PREC;
}

/**
 * 增量同步本地缓存：
 * 对比已有 __fe_sw_cache_meta__.json 的逐文件 SHA-256 与实际 Cache Storage 键列表，
 * 仅拉取有版本/内容变化或缺失的文件，其余未变本地缓存（地图大图、未变模块 JSON、未变脚本）100% 直接复用。
 */
async function syncCacheIncrementally(prec, opts) {
  const target = prec || ACTIVE_PREC;
  const forceAll = Boolean(opts && opts.forceAll);
  const [stCache, dtCache, prevMeta] = await Promise.all([
    caches.open(NAMES.staticCache),
    caches.open(NAMES.dataCache),
    readCacheMeta(),
  ]);
  await migrateLegacyV1CachesIfNeeded(stCache, dtCache);

  const [stKeys, dtKeys] = await Promise.all([stCache.keys(), dtCache.keys()]);
  const scopeHref = self.registration.scope;
  const cachedStaticRels = stKeys.map(r => OL.urlToScopeRel(r.url, scopeHref)).filter(Boolean);
  const cachedDataRels = dtKeys.map(r => OL.urlToScopeRel(r.url, scopeHref)).filter(Boolean);

  const plan = OL.planIncrementalCacheSync({
    prevHashes: prevMeta.assetHashes || {},
    nextHashes: target.assetHashes || {},
    assetSizes: target.assetSizes || {},
    staticAssets: target.staticAssets,
    dataAssets: target.dataAssets,
    cachedStaticRels,
    cachedDataRels,
    moduleLabels: target.moduleLabels,
    forceAll,
  });

  const [stRes, dtRes] = await Promise.all([
    cacheAssetList(stCache, plan.fetchStatic, "no-store", target.assetHashes),
    cacheAssetList(dtCache, plan.fetchData, "no-store", target.assetHashes),
    pruneAssetList(stCache, plan.pruneStatic),
    pruneAssetList(dtCache, plan.pruneData),
  ]);

  const appliedHashes = {};
  const nextHashes = target.assetHashes || {};
  const prevHashes = prevMeta.assetHashes || {};
  for (const rel of [...plan.reuseStatic, ...plan.reuseData]) {
    if (nextHashes[rel]) appliedHashes[rel] = nextHashes[rel];
  }
  for (const rel of [...stRes.succeeded, ...dtRes.succeeded]) {
    if (nextHashes[rel]) appliedHashes[rel] = nextHashes[rel];
  }
  for (const rel of [...stRes.failed, ...dtRes.failed]) {
    if (prevHashes[rel]) appliedHashes[rel] = prevHashes[rel];
  }

  const fetchedCount = stRes.cached + dtRes.cached;
  const failed = [...stRes.failed, ...dtRes.failed];
  const prevSync = prevMeta && prevMeta.lastSync && typeof prevMeta.lastSync === "object" ? prevMeta.lastSync : null;
  const preservePrevSameVer =
    plan.mode === "noop" &&
    fetchedCount === 0 &&
    prevSync &&
    prevSync.version === target.version &&
    Number(prevSync.fetchedCount || 0) > 0;
  const lastSync = preservePrevSameVer
    ? { ...prevSync, at: prevSync.at || new Date().toISOString() }
    : {
        at: new Date().toISOString(),
        version: target.version,
        builtAt: target.builtAt,
        mode: plan.mode,
        fetchedCount,
        reusedCount: plan.reusedCount,
        totalCount: plan.totalCount,
        fetchedBytes: plan.fetchedBytes,
        reusedBytes: plan.reusedBytes,
        updatedDataModules: plan.updatedDataModules,
        reusedDataModules: plan.reusedDataModules,
        updatedStaticCount: stRes.cached,
        updatedDataRels: dtRes.succeeded,
        summaryText: plan.summaryText,
      };
  OWN_LAST_SYNC = lastSync;

  await writeCacheMeta({
    version: target.version,
    builtAt: target.builtAt,
    assetHashes: appliedHashes,
    lastSync,
  });

  return {
    ...lastSync,
    failed,
  };
}

async function fetchWithTimeout(request, timeoutMs) {
  if (!timeoutMs || typeof AbortController === "undefined") {
    return fetch(request);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractMetaVersionFromJson(obj) {
  if (!obj || typeof obj !== "object") return "";
  return String(obj.version || obj.currentVersion || "").trim();
}

async function readResponseMetaVersion(res) {
  if (!res || !res.ok) return "";
  try {
    const parsed = await res.clone().json();
    return extractMetaVersionFromJson(parsed);
  } catch (_) {
    return "";
  }
}

async function handleNavigate(request) {
  const staticCache = await caches.open(NAMES.staticCache);
  const indexUrl = scopeUrlOf("./index.html");
  const rootUrl = scopeUrlOf("./");
  const cachedFallback =
    (await staticCache.match(request.url, { ignoreSearch: true })) ||
    (await staticCache.match(indexUrl)) ||
    (await staticCache.match(rootUrl)) ||
    (await caches.match(indexUrl));

  try {
    const netRes = cachedFallback
      ? await fetchWithTimeout(new Request(request.url, { cache: "no-cache" }), 4000)
      : await fetch(request);
    if (netRes && netRes.ok) {
      staticCache.put(indexUrl, netRes.clone()).catch(() => {});
      return netRes;
    }
    if (cachedFallback) return cachedFallback;
    return netRes;
  } catch (_) {
    if (cachedFallback) return cachedFallback;
    return new Response(
      "<!DOCTYPE html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>离线未缓存</title><body style=\"font-family:sans-serif;padding:24px\"><h1>当前处于离线状态</h1><p>本页尚未完成离线缓存，请重新联网后刷新一次页面即可离线使用。</p></body></html>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

async function handleDataJson(request) {
  const dataCache = await caches.open(NAMES.dataCache);
  const cleanUrl = new URL(request.url);
  cleanUrl.hash = "";
  const cacheKey = cleanUrl.href;
  const rel = OL.urlToScopeRel(cacheKey, self.registration.scope);
  const cached = (await dataCache.match(cacheKey)) || (await caches.match(cacheKey));
  const isFreshMeta =
    cleanUrl.pathname.endsWith("/data/manifest.json") ||
    cleanUrl.pathname.endsWith("manifest.json") ||
    cleanUrl.pathname.endsWith("/data/changelog.json") ||
    cleanUrl.pathname.endsWith("changelog.json");

  // 大体量数据模块（route/explore/items/affinity/classes/skills）：
  // 若本地已缓存且其 SHA-256 指纹已与当前版本校验一致，直接 0 流量命中本地缓存，绝不每次打开页面都在后台重下 6MB+ JSON！
  if (!isFreshMeta && cached) {
    const meta = await readCacheMeta();
    const expectedHash = rel && ACTIVE_PREC.assetHashes ? ACTIVE_PREC.assetHashes[rel] : "";
    const verifiedHash = rel && meta && meta.assetHashes ? meta.assetHashes[rel] : "";
    if (!expectedHash || expectedHash !== verifiedHash) {
      const fetchUrl = OL.buildVersionedAssetUrl(cacheKey, expectedHash);
      fetch(new Request(fetchUrl, { cache: "no-cache" }))
        .then(res => {
          if (res && res.ok) dataCache.put(cacheKey, res.clone()).catch(() => {});
        })
        .catch(() => null);
    }
    return cached;
  }

  try {
    const fetchCacheMode = isFreshMeta ? "no-store" : "no-cache";
    const netRes = cached
      ? await fetchWithTimeout(new Request(cacheKey, { cache: fetchCacheMode }), isFreshMeta ? 2500 : 3500)
      : await fetch(new Request(cacheKey, { cache: fetchCacheMode }));
    if (netRes && netRes.ok) {
      if (isFreshMeta) {
        const netVer = await readResponseMetaVersion(netRes);
        const cachedVer = cached ? await readResponseMetaVersion(cached) : "";
        const swFloor = ACTIVE_PREC.semver || SCRIPT_PREC.semver || "";
        let floorVer = swFloor;
        if (cachedVer && (!floorVer || OL.isMetaVersionStale(floorVer, cachedVer))) {
          floorVer = cachedVer;
        }
        // 拦截 GitHub Pages Fastly CDN (max-age=600) 边缘节点滞后返回旧版 manifest/changelog 导致版本号倒退！
        if (floorVer && OL.isMetaVersionStale(netVer, floorVer)) {
          const expectedHash = (rel && ACTIVE_PREC.assetHashes && ACTIVE_PREC.assetHashes[rel]) || String(Date.now());
          const bustUrl = OL.buildVersionedAssetUrl(cacheKey, expectedHash);
          try {
            const retryRes = await fetchWithTimeout(new Request(bustUrl, { cache: "no-store" }), 3000);
            if (retryRes && retryRes.ok) {
              const retryVer = await readResponseMetaVersion(retryRes);
              if (!OL.isMetaVersionStale(retryVer, floorVer)) {
                dataCache.put(cacheKey, retryRes.clone()).catch(() => {});
                return retryRes;
              }
            }
          } catch (_) {}
          if (cached && !OL.isMetaVersionStale(cachedVer, swFloor)) {
            return cached;
          }
        }
      }
      dataCache.put(cacheKey, netRes.clone()).catch(() => {});
      return netRes;
    }
    if (cached) return cached;
    return netRes;
  } catch (_) {
    if (cached) return cached;
    return new Response(JSON.stringify({ error: "offline_uncached" }), {
      status: 503,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}

async function handleStatic(request) {
  const staticCache = await caches.open(NAMES.staticCache);
  const cleanUrl = new URL(request.url);
  cleanUrl.hash = "";
  const cacheKey = cleanUrl.href;
  const cached = (await staticCache.match(cacheKey)) || (await caches.match(cacheKey));
  if (cached) return cached;

  try {
    const netRes = await fetch(request);
    if (netRes && netRes.ok && netRes.type === "basic") {
      staticCache.put(cacheKey, netRes.clone()).catch(() => {});
    }
    return netRes;
  } catch (_) {
    return new Response("", { status: 504 });
  }
}

async function handleFont(request) {
  const fontCache = await caches.open(NAMES.fontCache);
  const cached = await fontCache.match(request);
  if (cached) return cached;

  try {
    const netRes = await fetchWithTimeout(request, 3500);
    if (netRes && (netRes.ok || netRes.type === "opaque")) {
      fontCache.put(request, netRes.clone()).catch(() => {});
    }
    return netRes;
  } catch (_) {
    const isCss = request.url.indexOf("fonts.googleapis.com") !== -1;
    return new Response("", {
      status: isCss ? 200 : 504,
      headers: isCss ? { "Content-Type": "text/css; charset=utf-8" } : undefined,
    });
  }
}

async function collectStatus() {
  const [stCache, dtCache, meta] = await Promise.all([
    caches.open(NAMES.staticCache),
    caches.open(NAMES.dataCache),
    readCacheMeta(),
  ]);
  const [stKeys, dtKeys] = await Promise.all([stCache.keys(), dtCache.keys()]);
  const cachedCount = stKeys.length + dtKeys.length;
  const totalCount = ACTIVE_PREC.staticAssets.length + ACTIVE_PREC.dataAssets.length;
  const hasAllData = dtKeys.length >= ACTIVE_PREC.dataAssets.length && ACTIVE_PREC.dataAssets.length > 0;
  const hasShell = stKeys.length >= Math.min(3, ACTIVE_PREC.staticAssets.length);
  const reportedVersion = HAS_MANUAL_REFRESH ? ACTIVE_PREC.version : SCRIPT_PREC.version;
  const reportedBuiltAt = HAS_MANUAL_REFRESH
    ? (ACTIVE_PREC.builtAt || (meta && meta.builtAt) || SCRIPT_PREC.builtAt)
    : (SCRIPT_PREC.builtAt || (meta && meta.builtAt) || "");
  const effectiveLastSync = OWN_LAST_SYNC || (meta && meta.lastSync) || null;
  return {
    version: reportedVersion,
    swScriptVersion: SCRIPT_PREC.version,
    swSemver: SCRIPT_PREC.semver,
    cacheVersion: (meta && meta.version) || ACTIVE_PREC.version,
    builtAt: reportedBuiltAt,
    staticCached: stKeys.length,
    dataCached: dtKeys.length,
    cachedCount,
    totalCount,
    ready: hasAllData && hasShell,
    lastSync: effectiveLastSync,
  };
}

self.addEventListener("install", event => {
  event.waitUntil(syncCacheIncrementally(SCRIPT_PREC, { forceAll: false }));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const obsolete = OL.findObsoleteCacheNames(keys, NAMES);
    await Promise.all(obsolete.map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const kind = OL.classifyRequest(
    event.request.url,
    self.registration.scope,
    event.request.mode === "navigate"
  );
  if (kind === "passthrough") return;
  if (kind === "navigate") {
    event.respondWith(handleNavigate(event.request));
  } else if (kind === "data") {
    event.respondWith(handleDataJson(event.request));
  } else if (kind === "font") {
    event.respondWith(handleFont(event.request));
  } else {
    event.respondWith(handleStatic(event.request));
  }
});

self.addEventListener("message", event => {
  const msg = event.data || {};
  const reply = payload => {
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(payload);
    } else if (event.source && event.source.postMessage) {
      event.source.postMessage(payload);
    }
  };
  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (msg.type === "GET_STATUS") {
    event.waitUntil(collectStatus().then(reply));
    return;
  }
  if (msg.type === "REFRESH_CACHE") {
    event.waitUntil(
      fetchLatestPrecacheManifest()
        .then(latestPrec => syncCacheIncrementally(latestPrec, { forceAll: Boolean(msg.forceAll) }))
        .then(async res => {
          const st = await collectStatus();
          reply({ type: "REFRESH_DONE", ok: res.failed.length === 0, ...res, ...st });
        })
        .catch(err => reply({ type: "REFRESH_DONE", ok: false, error: String(err) }))
    );
  }
});
