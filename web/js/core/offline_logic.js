/* 离线访问与 PWA 缓存核心逻辑（零 DOM 依赖，Node.js / 浏览器 / Service Worker 通用） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.offlineLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : window), function () {
  const CACHE_PREFIX = "fe-fw-";
  const STATIC_CACHE_NAME = "fe-fw-static-v2";
  const DATA_CACHE_NAME = "fe-fw-data-v2";
  const META_CACHE_NAME = "fe-fw-meta-v2";
  const FONT_CACHE_NAME = "fe-fw-fonts-v1";
  const FONT_ORIGINS = new Set([
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ]);
  const DATA_MODULE_LABELS = {
    route: "路线规划",
    explore: "探索与章节规划",
    items: "道具与材料采集",
    affinity: "友好度培养",
    classes: "职业图鉴",
    skills: "技能与角色图鉴",
    changelog: "版本更新日志",
    manifest: "版本清单",
  };
  const DEFAULT_STATIC_ASSETS = [
    "./",
    "./index.html",
    "./styles.css",
    "./manifest.webmanifest",
    "./assets/icon.svg",
    "./assets/icon-192.png",
    "./assets/icon-512.png",
    "./assets/icon-maskable-192.png",
    "./assets/icon-maskable-512.png",
    "./assets/apple-touch-icon.png",
    "./assets/world_map.jpg",
  ];
  const DEFAULT_DATA_ASSETS = [
    "./data/manifest.json",
    "./data/changelog.json",
    "./data/affinity.json",
    "./data/items.json",
    "./data/explore.json",
    "./data/classes.json",
    "./data/skills.json",
    "./data/route.json",
  ];

  function sanitizeVersion(version) {
    const raw = String(version || "dev").trim();
    const clean = raw.replace(/[^a-zA-Z0-9._+-]+/g, "-").replace(/^-+|-+$/g, "");
    return clean || "dev";
  }

  /**
   * 持久共享的 v2 缓存桶名称：
   * 每次版本更新不再整桶作废重拉全部 60+ 个文件，而是在稳定共享桶内按单文件 SHA-256 指纹做差量替换。
   */
  function buildCacheNames(version) {
    const v = sanitizeVersion(version);
    return {
      version: v,
      staticCache: STATIC_CACHE_NAME,
      dataCache: DATA_CACHE_NAME,
      metaCache: META_CACHE_NAME,
      fontCache: FONT_CACHE_NAME,
    };
  }

  function isManagedCacheName(name) {
    return typeof name === "string" && name.startsWith(CACHE_PREFIX);
  }

  function findObsoleteCacheNames(existingNames, activeNames) {
    const keep = new Set(
      [
        activeNames && activeNames.staticCache,
        activeNames && activeNames.dataCache,
        activeNames && activeNames.metaCache,
        activeNames && activeNames.fontCache,
      ].filter(Boolean)
    );
    return (existingNames || []).filter(name => isManagedCacheName(name) && !keep.has(name));
  }

  function normalizeScopeBase(scopeUrl) {
    try {
      const u = new URL(scopeUrl);
      if (!u.pathname.endsWith("/")) u.pathname += "/";
      u.search = "";
      u.hash = "";
      return u;
    } catch (_) {
      return null;
    }
  }

  function urlToScopeRel(fullUrl, scopeUrl) {
    const scope = normalizeScopeBase(scopeUrl);
    if (!scope) return "";
    try {
      const u = new URL(fullUrl, scope.href);
      if (u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return "";
      const sub = u.pathname.slice(scope.pathname.length);
      return sub ? `./${sub}` : "./";
    } catch (_) {
      return "";
    }
  }

  function dataModuleIdOfRel(relPath) {
    const s = String(relPath || "").trim();
    const m = s.match(/(?:^|\/)data\/([a-zA-Z0-9_-]+)\.json$/);
    return m ? m[1] : "";
  }

  function dataModuleLabelOfRel(relPath, customLabels) {
    const id = dataModuleIdOfRel(relPath);
    if (!id) return "";
    const labels = (customLabels && typeof customLabels === "object")
      ? { ...DATA_MODULE_LABELS, ...customLabels }
      : DATA_MODULE_LABELS;
    return labels[id] || id;
  }

  /**
   * 对任意 GET 请求分类，驱动 Service Worker 采用最优离线策略：
   *  - "font"        : Google Fonts 样式表与字体文件（Cache-First + 离线静默降级）
   *  - "passthrough" : 其他跨域或作用域外请求（外链地图、Google Sheets 等，不拦截）
   *  - "navigate"    : 同作用域 HTML 导航请求（Network-First + 离线回退 index.html）
   *  - "data"        : 同作用域 ./data/*.json 模块数据（SWR / Network-First + 离线缓存回退）
   *  - "static"      : 同作用域 CSS / JS / 图片 / 图标 / manifest（按内容指纹增量更新 + Cache-First）
   */
  function classifyRequest(requestUrl, scopeUrl, isNavigate) {
    let req;
    const scope = normalizeScopeBase(scopeUrl);
    try {
      req = new URL(requestUrl, scope ? scope.href : undefined);
    } catch (_) {
      return "passthrough";
    }
    if (req.protocol !== "http:" && req.protocol !== "https:") {
      return "passthrough";
    }
    if (FONT_ORIGINS.has(req.origin)) {
      return "font";
    }
    if (!scope || req.origin !== scope.origin || !req.pathname.startsWith(scope.pathname)) {
      return "passthrough";
    }
    const rel = req.pathname.slice(scope.pathname.length);
    // sw.js 与 sw-assets.js 始终直连网络，由浏览器 SW 更新机制与增量指纹比对接管
    if (rel === "sw.js" || rel === "sw-assets.js") {
      return "passthrough";
    }
    if (isNavigate || rel === "" || rel === "index.html" || rel === "growth-route.html") {
      return "navigate";
    }
    if (rel.startsWith("data/") && rel.endsWith(".json")) {
      return "data";
    }
    return "static";
  }

  function dedupeAssets(list) {
    const out = [];
    const seen = new Set();
    for (const item of list || []) {
      const s = String(item || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  const SEMVER_CORE_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

  function extractSemverCore(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    const m = SEMVER_CORE_RE.exec(s);
    if (!m) return "";
    const core = `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`;
    return m[4] ? `${core}-${m[4]}` : core;
  }

  function compareSimpleSemver(a, b) {
    const ma = SEMVER_CORE_RE.exec(String(a || "").trim());
    const mb = SEMVER_CORE_RE.exec(String(b || "").trim());
    if (!ma || !mb) return null;
    for (let i = 1; i <= 3; i++) {
      const na = Number(ma[i]);
      const nb = Number(mb[i]);
      if (na !== nb) return na < nb ? -1 : 1;
    }
    const pa = ma[4] || "";
    const pb = mb[4] || "";
    if (!pa && !pb) return 0;
    if (!pa) return 1;
    if (!pb) return -1;
    return pa === pb ? 0 : (pa < pb ? -1 : 1);
  }

  /**
   * 为增量同步拉取的资源 URL 附加 ?v=<sha256_12> 查询参数，穿透 GitHub Pages Fastly CDN 的 max-age=600 边缘缓存；
   * 写入 Cache Storage 时仍使用干净无参 fullUrl 作为键，保持零重复缓存。
   */
  function buildVersionedAssetUrl(fullUrl, fileHash) {
    const raw = String(fullUrl || "").trim();
    const h = String(fileHash || "").trim();
    if (!raw || !h) return raw;
    try {
      const u = new URL(raw);
      u.hash = "";
      u.searchParams.set("v", h);
      return u.href;
    } catch (_) {
      const noHash = raw.split("#")[0];
      const sep = noHash.includes("?") ? "&" : "?";
      return `${noHash}${sep}v=${encodeURIComponent(h)}`;
    }
  }

  /**
   * 判定网络返回的 manifest/changelog 版本是否比本地已知基准版本（SW 脚本版本或已缓存版本）更旧，
   * 用于拦截 CDN 边缘节点滞后导致的版本号倒退覆盖。
   */
  function isMetaVersionStale(netVersion, floorVersion) {
    const floor = extractSemverCore(floorVersion);
    if (!floor) return false;
    const net = extractSemverCore(netVersion);
    if (!net) return true;
    const cmp = compareSimpleSemver(net, floor);
    return cmp !== null && cmp < 0;
  }

  function buildPrecacheList(swManifest) {
    const m = swManifest && typeof swManifest === "object" ? swManifest : {};
    const version = sanitizeVersion(m.version || "fallback");
    const semver = extractSemverCore(m.semver) || extractSemverCore(m.version);
    const builtAt = String(m.builtAt || "");
    const staticAssets = dedupeAssets(
      Array.isArray(m.staticAssets) && m.staticAssets.length ? m.staticAssets : DEFAULT_STATIC_ASSETS
    );
    const dataAssets = dedupeAssets(
      Array.isArray(m.dataAssets) && m.dataAssets.length ? m.dataAssets : DEFAULT_DATA_ASSETS
    );
    const allAssets = dedupeAssets([...staticAssets, ...dataAssets]);
    const assetHashes = (m.assetHashes && typeof m.assetHashes === "object") ? { ...m.assetHashes } : {};
    const assetSizes = (m.assetSizes && typeof m.assetSizes === "object") ? { ...m.assetSizes } : {};
    const moduleLabels = (m.moduleLabels && typeof m.moduleLabels === "object")
      ? { ...DATA_MODULE_LABELS, ...m.moduleLabels }
      : { ...DATA_MODULE_LABELS };
    return {
      version,
      semver,
      builtAt,
      staticAssets,
      dataAssets,
      allAssets,
      assetHashes,
      assetSizes,
      moduleLabels,
    };
  }

  /**
   * 安全解析 sw-assets.js 文本（无需 eval），用于 REFRESH_CACHE 在线获取最新逐文件 SHA-256 指纹。
   */
  function parseSwManifestScript(scriptText) {
    const txt = String(scriptText || "");
    const idx = txt.indexOf("__FE_SW_MANIFEST__");
    if (idx < 0) return null;
    const braceStart = txt.indexOf("{", idx);
    const braceEnd = txt.lastIndexOf("}");
    if (braceStart < 0 || braceEnd <= braceStart) return null;
    try {
      const obj = JSON.parse(txt.slice(braceStart, braceEnd + 1));
      return obj && typeof obj === "object" ? obj : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * 按单文件 SHA-256 内容指纹规划「离线缓存增量更新」：
   *  - 仅当文件指纹变化或本地 Cache Storage 缺失该文件时才重新拉取；
   *  - 未变化的本地缓存（如 3.7MB route.json、1.3MB skills.json、world_map.jpg 与未改动的 JS/CSS）100% 原地复用；
   *  - 同时自动识别已从新清单移除的过期缓存项并输出清晰可读的模块级更新摘要。
   */
  function planIncrementalCacheSync(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const prevHashes = (o.prevHashes && typeof o.prevHashes === "object") ? o.prevHashes : {};
    const nextHashes = (o.nextHashes && typeof o.nextHashes === "object") ? o.nextHashes : {};
    const assetSizes = (o.assetSizes && typeof o.assetSizes === "object") ? o.assetSizes : {};
    const staticAssets = dedupeAssets(o.staticAssets || []);
    const dataAssets = dedupeAssets(o.dataAssets || []);
    const cachedStaticSet = new Set(o.cachedStaticRels || []);
    const cachedDataSet = new Set(o.cachedDataRels || []);
    const labels = (o.moduleLabels && typeof o.moduleLabels === "object")
      ? { ...DATA_MODULE_LABELS, ...o.moduleLabels }
      : DATA_MODULE_LABELS;
    const forceAll = Boolean(o.forceAll);
    const hasNextHashes = Object.keys(nextHashes).length > 0;

    const fetchStatic = [];
    const reuseStatic = [];
    for (const rel of staticAssets) {
      const isCached = cachedStaticSet.has(rel);
      const nextH = nextHashes[rel] || "";
      const prevH = prevHashes[rel] || "";
      const unchanged = !forceAll && isCached && hasNextHashes && Boolean(nextH) && nextH === prevH;
      if (unchanged) reuseStatic.push(rel);
      else fetchStatic.push(rel);
    }

    const fetchData = [];
    const reuseData = [];
    for (const rel of dataAssets) {
      const isCached = cachedDataSet.has(rel);
      const nextH = nextHashes[rel] || "";
      const prevH = prevHashes[rel] || "";
      const unchanged = !forceAll && isCached && hasNextHashes && Boolean(nextH) && nextH === prevH;
      if (unchanged) reuseData.push(rel);
      else fetchData.push(rel);
    }

    const staticTargetSet = new Set(staticAssets);
    const dataTargetSet = new Set(dataAssets);
    const pruneStatic = [...cachedStaticSet].filter(rel => rel && !staticTargetSet.has(rel));
    const pruneData = [...cachedDataSet].filter(rel => rel && !dataTargetSet.has(rel));

    const updatedDataModules = [];
    const reusedDataModules = [];
    let manifestUpdated = false;
    for (const rel of fetchData) {
      const id = dataModuleIdOfRel(rel);
      if (id === "manifest") {
        manifestUpdated = true;
      } else if (id) {
        updatedDataModules.push({ id, label: labels[id] || id, rel });
      }
    }
    for (const rel of reuseData) {
      const id = dataModuleIdOfRel(rel);
      if (id && id !== "manifest") {
        reusedDataModules.push({ id, label: labels[id] || id, rel });
      }
    }

    const sumSize = list => list.reduce((acc, rel) => acc + (Number(assetSizes[rel]) || 0), 0);
    const fetchedCount = fetchStatic.length + fetchData.length;
    const reusedCount = reuseStatic.length + reuseData.length;
    const totalCount = staticAssets.length + dataAssets.length;
    const fetchedBytes = sumSize(fetchStatic) + sumSize(fetchData);
    const reusedBytes = sumSize(reuseStatic) + sumSize(reuseData);

    let mode = "incremental";
    let summaryText = "";
    if (fetchedCount === 0) {
      mode = "up_to_date";
      summaryText = `本地缓存校验一致：全部 ${reusedCount} 个离线文件均为最新（0 个文件需重新下载）`;
    } else if (forceAll) {
      mode = "force_full";
      summaryText = `已强制全量重拉全部 ${fetchedCount} 个离线文件`;
    } else if (reusedCount === 0) {
      mode = "initial_full";
      summaryText = `首次建立完整离线缓存：共写入 ${fetchedCount} 个文件`;
    } else {
      const parts = [];
      if (updatedDataModules.length) {
        parts.push(`数据模块：${updatedDataModules.map(m => m.label).join("、")}`);
      } else if (manifestUpdated) {
        parts.push("版本清单 1 项");
      }
      if (fetchStatic.length) {
        parts.push(`静态资源 ${fetchStatic.length} 个`);
      }
      summaryText = `仅增量更新 ${fetchedCount} 个变更文件（${parts.join("；")}），直接复用 ${reusedCount} 个未变更本地缓存`;
    }

    return {
      mode,
      forceAll,
      fetchStatic,
      reuseStatic,
      fetchData,
      reuseData,
      pruneStatic,
      pruneData,
      fetchedCount,
      reusedCount,
      totalCount,
      fetchedBytes,
      reusedBytes,
      manifestUpdated,
      updatedDataModules,
      reusedDataModules,
      summaryText,
    };
  }

  function shouldRegisterServiceWorker(loc) {
    if (!loc || typeof loc !== "object") return false;
    const proto = String(loc.protocol || "").toLowerCase();
    const host = String(loc.hostname || "").toLowerCase();
    if (proto === "https:") return true;
    if (proto === "http:" && (host === "localhost" || host === "127.0.0.1" || host === "[::1]")) {
      return true;
    }
    return false;
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return "";
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatOfflineBadgeState(info) {
    const s = info && typeof info === "object" ? info : {};
    const online = s.online !== false;
    const protocol = String(s.protocol || "");
    const rawVer = String(s.version || "").trim();
    const coreVer = rawVer.split("+")[0];
    const fmtVer = coreVer
      ? (/^\d+\.\d+\.\d+/.test(coreVer) ? `v${coreVer}` : coreVer)
      : "";
    const version = fmtVer ? `版本 ${fmtVer}` : "";
    const builtAt = s.builtAt ? `构建 ${s.builtAt}` : "";
    const meta = [version, builtAt].filter(Boolean).join(" · ");
    const countTxt = s.cachedCount > 0
      ? (s.totalCount > 0 ? `已缓存 ${s.cachedCount}/${s.totalCount} 个文件` : `已缓存 ${s.cachedCount} 个文件`)
      : "";

    if (protocol === "file:") {
      return {
        tone: "ok",
        label: "本地离线文件",
        title: "当前以本地文件方式打开，无需联网即可完整使用",
        detail: "当前以本地 file:// 方式运行，无需联网即可完整使用全部模块。",
        showUpdateBtn: false,
      };
    }

    if (s.supported === false) {
      return {
        tone: "muted",
        label: online ? "浏览器不支持离线" : "当前离线",
        title: "当前浏览器环境不支持 Service Worker 离线缓存",
        detail: "当前浏览器或非 HTTPS 环境不支持 Service Worker 离线缓存，请使用 HTTPS 或现代浏览器访问。",
        showUpdateBtn: false,
      };
    }

    if (s.refreshing) {
      return {
        tone: "muted",
        label: "更新缓存中…",
        title: "正在拉取最新静态资源与全站数据并写入离线缓存",
        detail: "正在增量校验并刷新离线缓存…",
        showUpdateBtn: false,
      };
    }

    if (!online) {
      if (s.cacheReady) {
        return {
          tone: "opt",
          label: "离线模式",
          title: `当前无网络，已启用本地离线缓存${countTxt ? "（" + countTxt + "）" : ""}`,
          detail: "当前离线，正在使用本地缓存运行全站模块；勾选、概率与批注均保存在本机，联网后可随时同步。",
          showUpdateBtn: false,
        };
      }
      return {
        tone: "warn",
        label: "离线（未缓存）",
        title: "当前离线且本地缓存尚未就绪，请联网打开一次完成缓存",
        detail: "当前离线且尚未建立本地缓存；联网打开一次本页后即可断网使用。",
        showUpdateBtn: false,
      };
    }

    if (s.hasUpdate) {
      return {
        tone: "warn",
        label: "发现新版本",
        title: "已检测到站点新版本，点击即可切换到最新离线缓存",
        detail: "新版本已就绪，点击「立即切换新版」即可加载最新内容。",
        showUpdateBtn: true,
      };
    }

    if (s.cacheReady) {
      return {
        tone: "ok",
        label: "离线可用",
        title: `离线缓存已就绪${countTxt ? "：" + countTxt : ""}${meta ? "（" + meta + "）" : ""}`,
        detail: "全站模块与世界地图已缓存至本机，断网也可直接使用。",
        showUpdateBtn: false,
      };
    }

    if (s.error) {
      return {
        tone: "warn",
        label: "离线缓存异常",
        title: `离线缓存初始化失败：${s.error}`,
        detail: `离线缓存初始化失败（${s.error}），在线访问不受影响，可点击「立即更新离线缓存」重试。`,
        showUpdateBtn: false,
      };
    }

    return {
      tone: "muted",
      label: "准备离线缓存…",
      title: "正在后台缓存全部 7 大模块数据，完成后断网也可打开",
      detail: "正在后台写入离线缓存，完成后断网也可打开。",
      showUpdateBtn: false,
    };
  }

  function detectInstallMode(env) {
    const e = env && typeof env === "object" ? env : {};
    if (e.isStandalone) {
      return {
        mode: "installed",
        showButton: false,
        buttonLabel: "",
        guide: "已安装为独立 App，断网也可从桌面 / 主屏幕直接打开。",
      };
    }
    if (String(e.protocol || "") === "file:") {
      return {
        mode: "file",
        showButton: false,
        buttonLabel: "",
        guide: "当前为本地文件模式，无需联网即可使用。",
      };
    }
    if (e.hasDeferredPrompt) {
      return {
        mode: "prompt",
        showButton: true,
        buttonLabel: "⬇ 安装应用",
        guide: "点击「安装应用」添加到主屏幕或桌面，支持全屏离线运行。",
      };
    }
    const ua = String(e.userAgent || "");
    const touchPts = Number(e.maxTouchPoints || 0);
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPts > 1);
    if (isIos) {
      return {
        mode: "ios",
        showButton: true,
        buttonLabel: "⬇ 安装应用",
        guide: "在 Safari 点底部「分享」→「添加到主屏幕」，即可像原生 App 一样离线使用。",
      };
    }
    return {
      mode: "manual",
      showButton: false,
      buttonLabel: "",
      guide: "可在浏览器菜单选择「安装应用 / 添加到主屏幕」离线使用。",
    };
  }

  function mobileNavGroupOf(domain) {
    if (domain === "classes" || domain === "skills" || domain === "chars") return "codex";
    if (domain === "affinity" || domain === "explore" || domain === "items") return domain;
    return "route";
  }

  return {
    CACHE_PREFIX,
    STATIC_CACHE_NAME,
    DATA_CACHE_NAME,
    META_CACHE_NAME,
    FONT_CACHE_NAME,
    DATA_MODULE_LABELS,
    DEFAULT_STATIC_ASSETS,
    DEFAULT_DATA_ASSETS,
    sanitizeVersion,
    buildCacheNames,
    isManagedCacheName,
    findObsoleteCacheNames,
    urlToScopeRel,
    dataModuleIdOfRel,
    dataModuleLabelOfRel,
    classifyRequest,
    buildVersionedAssetUrl,
    isMetaVersionStale,
    buildPrecacheList,
    parseSwManifestScript,
    planIncrementalCacheSync,
    shouldRegisterServiceWorker,
    formatBytes,
    formatOfflineBadgeState,
    detectInstallMode,
    mobileNavGroupOf,
  };
});
