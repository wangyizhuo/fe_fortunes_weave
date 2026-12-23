/* 离线访问与 PWA 缓存核心逻辑（零 DOM 依赖，Node.js / 浏览器 / Service Worker 通用） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.offlineLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : window), function () {
  const CACHE_PREFIX = "fe-fw-";
  const FONT_CACHE_NAME = "fe-fw-fonts-v1";
  const FONT_ORIGINS = new Set([
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ]);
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
    const clean = raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    return clean || "dev";
  }

  function buildCacheNames(version) {
    const v = sanitizeVersion(version);
    return {
      version: v,
      staticCache: `${CACHE_PREFIX}static-${v}`,
      dataCache: `${CACHE_PREFIX}data-${v}`,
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

  /**
   * 对任意 GET 请求分类，驱动 Service Worker 采用最优离线策略：
   *  - "font"        : Google Fonts 样式表与字体文件（Cache-First + 离线静默降级）
   *  - "passthrough" : 其他跨域或作用域外请求（外链地图、Google Sheets 等，不拦截）
   *  - "navigate"    : 同作用域 HTML 导航请求（Network-First + 离线回退 index.html）
   *  - "data"        : 同作用域 ./data/*.json 模块数据（Network-First + 离线缓存回退）
   *  - "static"      : 同作用域 CSS / JS / 图片 / 图标 / manifest（版本化 Cache-First）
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
    // sw.js 与 sw-assets.js 始终直连网络，由浏览器 SW 更新机制接管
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

  function buildPrecacheList(swManifest) {
    const m = swManifest && typeof swManifest === "object" ? swManifest : {};
    const version = sanitizeVersion(m.version || "fallback");
    const builtAt = String(m.builtAt || "");
    const staticAssets = dedupeAssets(
      Array.isArray(m.staticAssets) && m.staticAssets.length ? m.staticAssets : DEFAULT_STATIC_ASSETS
    );
    const dataAssets = dedupeAssets(
      Array.isArray(m.dataAssets) && m.dataAssets.length ? m.dataAssets : DEFAULT_DATA_ASSETS
    );
    const allAssets = dedupeAssets([...staticAssets, ...dataAssets]);
    return { version, builtAt, staticAssets, dataAssets, allAssets };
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
    const version = s.version ? `版本 ${s.version}` : "";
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
        detail: `当前以本地 file:// 方式运行（使用 bundle_data.js），已支持完整离线访问。${meta ? " " + meta : ""}`,
        showUpdateBtn: false,
      };
    }

    if (s.supported === false) {
      return {
        tone: "muted",
        label: online ? "浏览器不支持离线" : "当前离线",
        title: "当前浏览器环境不支持 Service Worker 离线缓存",
        detail: "当前浏览器或非 HTTPS 环境不支持 Service Worker 离线缓存，请使用 HTTPS（如 GitHub Pages）或现代浏览器访问。",
        showUpdateBtn: false,
      };
    }

    if (s.refreshing) {
      return {
        tone: "muted",
        label: "更新缓存中…",
        title: "正在拉取最新静态资源与全站数据并写入离线缓存",
        detail: "正在刷新离线缓存（全部 7 大模块数据与地图资源）…",
        showUpdateBtn: false,
      };
    }

    if (!online) {
      if (s.cacheReady) {
        return {
          tone: "opt",
          label: "离线模式",
          title: `当前无网络，已启用本地离线缓存${countTxt ? "（" + countTxt + "）" : ""}`,
          detail: `当前处于离线状态，正在使用本地缓存完整运行全部 7 大模块。你的勾选、概率与批注均保存在本机，联网后可随时同步或更新。${countTxt ? "（" + countTxt + (meta ? " · " + meta : "") + "）" : ""}`,
          showUpdateBtn: false,
        };
      }
      return {
        tone: "warn",
        label: "离线（未缓存）",
        title: "当前离线且本地缓存尚未就绪，请联网打开一次完成缓存",
        detail: "当前处于离线状态，尚未完成全站离线缓存；请在联网环境下打开一次本页，即可自动缓存全站数据。",
        showUpdateBtn: false,
      };
    }

    if (s.hasUpdate) {
      return {
        tone: "warn",
        label: "发现新版本",
        title: "已检测到站点新版本，点击即可切换到最新离线缓存",
        detail: `检测到新的页面或数据版本已就绪，点击「立即切换新版」即可加载最新内容。${meta ? "（当前：" + meta + "）" : ""}`,
        showUpdateBtn: true,
      };
    }

    if (s.cacheReady) {
      return {
        tone: "ok",
        label: "离线可用",
        title: `离线缓存已就绪${countTxt ? "：" + countTxt : ""}${meta ? "（" + meta + "）" : ""}`,
        detail: `全站 7 大模块与世界地图均已写入本地缓存，断网或飞行模式下也可直接打开当前链接使用。${countTxt ? "（" + countTxt + (meta ? " · " + meta : "") + "）" : ""}`,
        showUpdateBtn: false,
      };
    }

    if (s.error) {
      return {
        tone: "warn",
        label: "离线缓存异常",
        title: `离线缓存初始化失败：${s.error}`,
        detail: `离线缓存初始化遇到问题（${s.error}），在线访问不受影响，可点击「立即更新离线缓存」重试。`,
        showUpdateBtn: false,
      };
    }

    return {
      tone: "muted",
      label: "准备离线缓存…",
      title: "正在后台缓存全部 7 大模块数据，完成后断网也可打开",
      detail: "正在后台写入离线缓存，数秒后即可断网访问全站 7 大模块。",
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
        guide: "已安装为独立 App，断网也可从桌面 / 主屏幕图标直接秒开。",
      };
    }
    if (String(e.protocol || "") === "file:") {
      return {
        mode: "file",
        showButton: false,
        buttonLabel: "",
        guide: "当前为本地文件模式，已无需联网即可使用。",
      };
    }
    if (e.hasDeferredPrompt) {
      return {
        mode: "prompt",
        showButton: true,
        buttonLabel: "⬇ 安装应用",
        guide: "点击「安装应用」即可添加到手机主屏幕或电脑桌面，像原生 App 一样全屏离线运行。",
      };
    }
    const ua = String(e.userAgent || "");
    const touchPts = Number(e.maxTouchPoints || 0);
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPts > 1);
    if (isIos) {
      return {
        mode: "ios",
        showButton: true,
        buttonLabel: "⬇ 安装 App",
        guide: "在 iPhone / iPad Safari 点击底部「分享」按钮 → 选择「添加到主屏幕」，即可像原生 App 一样离线使用。",
      };
    }
    return {
      mode: "manual",
      showButton: false,
      buttonLabel: "",
      guide: "可在浏览器菜单选择「安装应用 / 添加到主屏幕」，无网时点击图标直接打开。",
    };
  }

  function mobileNavGroupOf(domain) {
    if (domain === "classes" || domain === "skills" || domain === "chars") return "codex";
    if (domain === "affinity" || domain === "explore" || domain === "items") return domain;
    return "route";
  }

  return {
    CACHE_PREFIX,
    FONT_CACHE_NAME,
    DEFAULT_STATIC_ASSETS,
    DEFAULT_DATA_ASSETS,
    sanitizeVersion,
    buildCacheNames,
    isManagedCacheName,
    findObsoleteCacheNames,
    classifyRequest,
    buildPrecacheList,
    shouldRegisterServiceWorker,
    formatBytes,
    formatOfflineBadgeState,
    detectInstallMode,
    mobileNavGroupOf,
  };
});
