/* 万紫千红养成规划台 · Service Worker（全站 7 大模块离线缓存与自动更新） */
/* global self, caches, fetch, Response, Request, URL, importScripts */
importScripts("./js/core/offline_logic.js");
try {
  importScripts("./sw-assets.js");
} catch (_) {
  // 允许直接预览未构建的 web/ 目录，回退到 offline_logic 内置基础清单
}

const OL = self.FE.offlineLogic;
const PREC = OL.buildPrecacheList(self.__FE_SW_MANIFEST__);
const NAMES = OL.buildCacheNames(PREC.version);

function scopeUrlOf(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function cacheAssetList(cacheName, relPaths, fetchMode) {
  const cache = await caches.open(cacheName);
  const failed = [];
  let cached = 0;
  let cursor = 0;
  const concurrency = 6;
  const worker = async () => {
    while (cursor < relPaths.length) {
      const rel = relPaths[cursor++];
      const fullUrl = scopeUrlOf(rel);
      try {
        const req = new Request(fullUrl, { cache: fetchMode || "reload" });
        const res = await fetch(req);
        if (res && res.ok) {
          await cache.put(fullUrl, res.clone());
          cached += 1;
        } else {
          failed.push(rel);
        }
      } catch (_) {
        failed.push(rel);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, relPaths.length)) }, worker));
  return { cached, failed };
}

async function precacheAll() {
  const [stRes, dtRes] = await Promise.all([
    cacheAssetList(NAMES.staticCache, PREC.staticAssets, "reload"),
    cacheAssetList(NAMES.dataCache, PREC.dataAssets, "reload"),
  ]);
  return {
    staticCached: stRes.cached,
    dataCached: dtRes.cached,
    cachedCount: stRes.cached + dtRes.cached,
    totalCount: PREC.staticAssets.length + PREC.dataAssets.length,
    failed: [...stRes.failed, ...dtRes.failed],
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
  const cached = (await dataCache.match(cacheKey)) || (await caches.match(cacheKey));
  const isFreshMeta =
    cleanUrl.pathname.endsWith("/data/manifest.json") ||
    cleanUrl.pathname.endsWith("manifest.json") ||
    cleanUrl.pathname.endsWith("/data/changelog.json") ||
    cleanUrl.pathname.endsWith("changelog.json");

  const revalidate = () =>
    fetch(new Request(cacheKey, { cache: "no-cache" }))
      .then(res => {
        if (res && res.ok) {
          dataCache.put(cacheKey, res.clone()).catch(() => {});
        }
        return res;
      })
      .catch(() => null);

  // 大体量数据模块（route/explore/items/affinity/classes/skills）：已缓存时走 Stale-While-Revalidate 秒开
  if (!isFreshMeta && cached) {
    revalidate();
    return cached;
  }

  try {
    const netRes = cached
      ? await fetchWithTimeout(new Request(cacheKey, { cache: "no-cache" }), isFreshMeta ? 2000 : 3500)
      : await fetch(new Request(cacheKey, { cache: "no-cache" }));
    if (netRes && netRes.ok) {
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
  const [stCache, dtCache] = await Promise.all([
    caches.open(NAMES.staticCache),
    caches.open(NAMES.dataCache),
  ]);
  const [stKeys, dtKeys] = await Promise.all([stCache.keys(), dtCache.keys()]);
  const cachedCount = stKeys.length + dtKeys.length;
  const totalCount = PREC.staticAssets.length + PREC.dataAssets.length;
  const hasAllData = dtKeys.length >= PREC.dataAssets.length && PREC.dataAssets.length > 0;
  const hasShell = stKeys.length >= Math.min(3, PREC.staticAssets.length);
  return {
    version: PREC.version,
    builtAt: PREC.builtAt,
    staticCached: stKeys.length,
    dataCached: dtKeys.length,
    cachedCount,
    totalCount,
    ready: hasAllData && hasShell,
  };
}

self.addEventListener("install", event => {
  event.waitUntil(precacheAll());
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
      precacheAll()
        .then(async res => {
          const st = await collectStatus();
          reply({ type: "REFRESH_DONE", ok: res.failed.length === 0, ...res, ...st });
        })
        .catch(err => reply({ type: "REFRESH_DONE", ok: false, error: String(err) }))
    );
  }
});
