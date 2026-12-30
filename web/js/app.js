/* 应用入口：动态加载独立模块数据（HTTP fetch JSON / file:// 回退）+ 路由 + 轻量事件编排 */
(function (root) {
  const U = root.FE.utils;
  const RL = root.FE.routeLogic;
  const EL = root.FE.exploreLogic;
  const CHL = root.FE.chapterLogic;
  const LL = root.FE.linksLogic;
  const CLS = root.FE.classesLogic;
  const PM = root.FE.ui.planMode;
  const SH = root.FE.ui.skillHover;
  const EM = root.FE.ui.exploreMap;

  const ROUTE_VIEWS = PM.ROUTE_VIEWS;
  const ALL_VIEWS = [...ROUTE_VIEWS, "meal", "chapter", "quests", "explore", "items", "classes", "skills", "chars", "changelog"];

  let MANIFEST = null;
  let DATA = { affinity: null, items: null, explore: null, classes: null, skills: null, route: null, changelog: null };
  let ENTITY_REGISTRY = null;
  let pending = false;
  let lastRenderedView = null;
  let isComposing = false;
  let pmController = null;
  let offlineCtrl = null;
  let sgCtrl = null;
  let stickyCtrl = null;

  function setStatus(text, k) {
    const el = document.getElementById("status");
    const live = document.getElementById("live");
    if (el) el.textContent = text;
    if (live) live.className = "live " + (k || "");
  }

  function setSyncStatus(text, warn) {
    const el = document.getElementById("syncStatus");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("warn", !!warn);
  }

  function scrollBehavior() {
    return (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      ? "auto"
      : "smooth";
  }

  function domainOf(v) {
    if (v === "meal") return "affinity";
    if (v === "items") return "items";
    if (v === "explore" || v === "chapter" || v === "quests") return "explore";
    if (v === "classes") return "classes";
    if (v === "skills") return "skills";
    if (v === "chars") return "chars";
    if (v === "changelog") return "changelog";
    return "route";
  }

  const PERF_MOD = root.FE && root.FE.perfLogic;
  const perfNow = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
  const perfMark = name => {
    if (perfCol) perfCol.mark(name, perfNow());
    try {
      if (typeof performance !== "undefined" && performance.mark) performance.mark("fe:" + name);
    } catch (_) { /* ignore */ }
  };
  const perfCol = PERF_MOD ? PERF_MOD.createCollector({ startedAt: perfNow() }) : null;
  let firstRenderRecorded = false;
  if (perfCol) {
    root.__FE_PERF__ = {
      report: budgets => perfCol.report(budgets),
      snapshot: () => perfCol.snapshot(),
      reset: () => perfCol.reset(perfNow()),
    };
  }

  function refreshRegistry() {
    perfMark("registryStart");
    ENTITY_REGISTRY = LL.buildEntityRegistry({
      classes: (DATA.classes && DATA.classes.classes) || [],
      skills: (DATA.skills && DATA.skills.skills) || [],
      characters: (DATA.skills && DATA.skills.characters) || [],
      items: (DATA.items && DATA.items.itemsCatalog) || [],
    });
    perfMark("registryReady");
  }

  function loadBundleScript() {
    return new Promise((resolve, reject) => {
      if (root.FE_BUNDLE_DATA) return resolve(root.FE_BUNDLE_DATA);
      const sc = document.createElement("script");
      sc.src = "./data/bundle_data.js";
      sc.onload = () => (root.FE_BUNDLE_DATA ? resolve(root.FE_BUNDLE_DATA) : reject(new Error("bundle_data.js 未导出数据")));
      sc.onerror = () => reject(new Error("无法加载 ./data/bundle_data.js"));
      document.head.appendChild(sc);
    });
  }

  const ALL_MODULE_NAMES = ["route", "affinity", "items", "explore", "classes", "skills", "changelog"];
  const MODULE_PROMISES = {};
  let manifestPromise = null;
  let routeReconciled = false;

  function requiredModulesForView(view) {
    if (view === "changelog") return ["changelog"];
    if (view === "explore" || view === "chapter" || view === "quests") return ["explore"];
    if (view === "items") return ["items"];
    if (view === "meal") return ["affinity"];
    if (view === "classes") return ["classes", "skills", "route"];
    if (view === "skills") return ["skills", "classes"];
    if (view === "chars") return ["route", "classes", "skills", "affinity"];
    return ["route", "classes", "skills"];
  }

  function missingModulesForView(view) {
    return requiredModulesForView(view).filter(m => !DATA[m]);
  }

  const fetchJson = async (url, cacheMode) => {
    let lastErr = null;
    const shortName = url.split("/").pop() || url;
    for (let attempt = 0; attempt < 2; attempt++) {
      const tFetch0 = perfNow();
      try {
        const r = await fetch(url, { cache: cacheMode || "no-cache" });
        if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
        const text = await r.text();
        const tFetch1 = perfNow();
        const parsed = JSON.parse(text);
        const tParse1 = perfNow();
        if (perfCol) {
          let transferBytes = 0;
          let fromCache = false;
          try {
            const absUrl = new URL(url, location.href).href;
            const entries = performance.getEntriesByName ? performance.getEntriesByName(absUrl) : [];
            const lastEnt = entries && entries.length ? entries[entries.length - 1] : null;
            if (lastEnt) {
              transferBytes = Number(lastEnt.transferSize) || 0;
              fromCache = transferBytes === 0 && Number(lastEnt.decodedBodySize) > 0;
            }
          } catch (_) { /* ignore */ }
          const decodedBytes = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text).length : text.length;
          perfCol.recordFetch({
            name: shortName,
            url,
            fetchMs: tFetch1 - tFetch0,
            parseMs: tParse1 - tFetch1,
            totalMs: tParse1 - tFetch0,
            transferBytes: transferBytes || decodedBytes,
            decodedBytes,
            ok: true,
            fromCache,
          });
        }
        return parsed;
      } catch (err) {
        lastErr = err;
        if (attempt === 0) await new Promise(res => setTimeout(res, 150));
      }
    }
    if (perfCol) perfCol.recordFetch({ name: shortName, url, ok: false });
    throw lastErr;
  };

  async function ensureManifest() {
    if (MANIFEST) return MANIFEST;
    if (!manifestPromise) {
      const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
      manifestPromise = fetchJson("./data/manifest.json", isOnline ? "no-store" : "no-cache").then(m => {
        MANIFEST = m;
        return m;
      });
    }
    return manifestPromise;
  }

  async function refreshRemoteMeta() {
    if (location.protocol !== "http:" && location.protocol !== "https:") {
      return { manifest: MANIFEST, changelog: DATA.changelog };
    }
    const [mRes, cRes] = await Promise.all([
      fetch("./data/manifest.json", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch("./data/changelog.json", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const prevVer = (MANIFEST && MANIFEST.version) || "";
    const prevChgVer = (DATA.changelog && DATA.changelog.currentVersion) || "";
    if (mRes && typeof mRes === "object") MANIFEST = mRes;
    if (cRes && typeof cRes === "object") {
      DATA.changelog = cRes;
      MODULE_PROMISES.changelog = Promise.resolve(cRes);
    }
    updateFooterMeta();
    const nextVer = (MANIFEST && MANIFEST.version) || "";
    const nextChgVer = (DATA.changelog && DATA.changelog.currentVersion) || "";
    if (store && store.state && store.state.view === "changelog" && (nextVer !== prevVer || nextChgVer !== prevChgVer)) {
      render();
    }
    return { manifest: MANIFEST, changelog: DATA.changelog };
  }

  let pendingDedupRouteLoad = null;

  function reconcileOnlineDataNow() {
    if (!store) return null;
    if (store.reconcileOnlineData) {
      const res = store.reconcileOnlineData(DATA.route, DATA.explore);
      if (res && res.needsRouteForDedup && !DATA.route && !pendingDedupRouteLoad) {
        pendingDedupRouteLoad = ensureModules(["route"])
          .then(() => {
            reconcileRouteSnapshotOnce();
            if (offlineCtrl) offlineCtrl.render();
            render();
          })
          .catch(() => {})
          .finally(() => { pendingDedupRouteLoad = null; });
      }
      return res;
    }
    if (DATA.route && store.reconcileSnapshot) {
      const shotKey = (DATA.route.rulesMeta && DATA.route.rulesMeta.shotKey) || "";
      store.reconcileSnapshot(DATA.route.chars || [], shotKey);
    }
    if (store.reconcileAuxState) store.reconcileAuxState(DATA.route, DATA.explore);
    return null;
  }

  function reconcileRouteSnapshotOnce() {
    if (routeReconciled || !DATA.route) return;
    routeReconciled = true;
    reconcileOnlineDataNow();
    store.loadFocus((DATA.route && DATA.route.chars) || []);
  }

  async function ensureModules(mods) {
    const list = (mods || []).filter(Boolean);
    if (!list.length) return;
    if (location.protocol !== "http:" && location.protocol !== "https:") {
      const b = await loadBundleScript().catch(() => null);
      if (b) {
        MANIFEST = MANIFEST || b.manifest;
        DATA = b;
        reconcileRouteSnapshotOnce();
        reconcileOnlineDataNow();
        refreshRegistry();
        return;
      }
      throw new Error("未找到模块数据（请通过本地 HTTP 服务打开，或先运行 build_site.py 生成 out/data/）");
    }
    try {
      let needRegistry = false;
      let needReconcile = false;
      await Promise.all(
        list.map(mod => {
          if (DATA[mod]) return Promise.resolve(DATA[mod]);
          if (!MODULE_PROMISES[mod]) {
            MODULE_PROMISES[mod] = fetchJson(`./data/${mod}.json`).then(d => {
              DATA[mod] = d;
              if (mod === "classes" || mod === "skills" || mod === "items") needRegistry = true;
              if (mod === "route" || mod === "explore") needReconcile = true;
              return d;
            });
          }
          return MODULE_PROMISES[mod];
        })
      );
      if (needReconcile) {
        if (DATA.route && !routeReconciled) {
          reconcileRouteSnapshotOnce();
        } else {
          reconcileOnlineDataNow();
        }
      }
      if (needRegistry) refreshRegistry();
    } catch (err) {
      const b = await loadBundleScript().catch(() => null);
      if (b) {
        MANIFEST = MANIFEST || b.manifest;
        DATA = b;
        reconcileRouteSnapshotOnce();
        reconcileOnlineDataNow();
        refreshRegistry();
        return;
      }
      throw err;
    }
  }

  async function hotReloadUpdatedModules(updatedDataRels) {
    const OL = root.FE && root.FE.offlineLogic;
    updateFooterMeta();
    if (!OL || !Array.isArray(updatedDataRels) || !updatedDataRels.length) return;
    const toReload = [];
    let metaOrChangelogTouched = false;
    for (const rel of updatedDataRels) {
      const mod = OL.dataModuleIdOfRel(rel);
      if (!mod) continue;
      if (mod === "manifest" || mod === "changelog") {
        metaOrChangelogTouched = true;
        continue;
      }
      if (DATA[mod]) toReload.push(mod);
    }
    if (!toReload.length) {
      if (metaOrChangelogTouched && store.state.view === "changelog") render();
      return;
    }
    let needRegistry = false;
    await Promise.all(
      toReload.map(async mod => {
        const fresh = await fetchJson(`./data/${mod}.json`).catch(() => null);
        if (fresh) {
          DATA[mod] = fresh;
          MODULE_PROMISES[mod] = Promise.resolve(fresh);
          if (mod === "classes" || mod === "skills" || mod === "items") needRegistry = true;
        }
      })
    );
    const recRes = reconcileOnlineDataNow();
    if (DATA.route) {
      routeReconciled = true;
      store.loadFocus(DATA.route.chars || []);
    }
    if (needRegistry) refreshRegistry();
    if (offlineCtrl) offlineCtrl.render();
    updateFooterMeta();
    const curReq = requiredModulesForView(store.state.view);
    if (
      (recRes && recRes.resetTriggered) ||
      toReload.some(m => curReq.includes(m)) ||
      (metaOrChangelogTouched && store.state.view === "changelog")
    ) {
      render();
    }
  }

  function prefetchRemainingModules() {
    const rem = ALL_MODULE_NAMES.filter(m => !DATA[m] && !MODULE_PROMISES[m]);
    if (!rem.length) return Promise.resolve();
    // 后台静默预取剩余 JSON、消解已吸收辅助勾选并刷新顶部离线徽章，严禁触发第二次主视图 render()
    return ensureModules(rem)
      .then(() => {
        if (offlineCtrl) offlineCtrl.render();
      })
      .catch(() => {});
  }

  async function loadModuleData(initialView) {
    perfMark("fetchStart");
    if (location.protocol === "http:" || location.protocol === "https:") {
      const reqMods = requiredModulesForView(initialView);
      await Promise.all([ensureManifest(), ensureModules(reqMods)]);
      perfMark("dataReady");
      refreshRegistry();
      return;
    }
    const b = await loadBundleScript().catch(() => null);
    if (b) {
      perfMark("dataReady");
      MANIFEST = b.manifest;
      DATA = b;
      reconcileRouteSnapshotOnce();
      reconcileOnlineDataNow();
      refreshRegistry();
      return;
    }
    throw new Error("未找到模块数据（请通过本地 HTTP 服务打开，或先运行 build_site.py 生成 out/data/）");
  }

  const store = root.FE.createStore(() => render(), setStatus);

  function clearEntityFocusFor(viewName) {
    if (store.state.entityFocus && (!viewName || store.state.entityFocus.view === viewName)) {
      store.state.entityFocus = null;
      const targetHash = "#" + store.state.view;
      if (location.hash !== targetHash) {
        history.replaceState(null, "", targetHash);
      }
    }
  }

  function getVersionMeta() {
    const rm = (DATA.route && DATA.route.rulesMeta) || {};
    const vs = offlineCtrl && offlineCtrl.getDisplayVersionState ? offlineCtrl.getDisplayVersionState() : null;
    const offSt = offlineCtrl && offlineCtrl.getStateSnapshot ? offlineCtrl.getStateSnapshot() : null;
    const builtAt = (vs && vs.isRunningOlderThanRemote && offSt && offSt.builtAt)
      ? offSt.builtAt
      : ((MANIFEST && MANIFEST.builtAt) || (offSt && offSt.builtAt) || "");
    return {
      version: (vs && vs.currentShort) || (MANIFEST && MANIFEST.version) || "local",
      builtAt,
      shotKey: (MANIFEST && MANIFEST.shotKey) || rm.shotKey || "",
      viewHash: "#" + store.state.view,
    };
  }

  function updateFooterMeta() {
    const foot = document.getElementById("foot");
    if (!foot || (!DATA.route && !MANIFEST)) return;
    const rm = (DATA.route && DATA.route.rulesMeta) || {};
    const shotTxt = rm.shotKey || (MANIFEST && MANIFEST.shotKey) || "latest";
    const renownTxt = rm.renown != null ? `，名声 Lv${rm.renown}` : "";
    const vs = offlineCtrl && offlineCtrl.getDisplayVersionState ? offlineCtrl.getDisplayVersionState() : null;
    const offSt = offlineCtrl && offlineCtrl.getStateSnapshot ? offlineCtrl.getStateSnapshot() : null;
    const verShort = (vs && vs.currentShort) || (MANIFEST && MANIFEST.version) || "";
    const verLbl = (vs && vs.currentLabel) || (verShort ? `v${verShort}` : "");
    const verLink = verShort
      ? ` · 版本 <a href="#changelog">${U.esc(verLbl)}（更新日志）</a>`
      : ` · <a href="#changelog">更新日志</a>`;
    const builtRaw = (vs && vs.isRunningOlderThanRemote && offSt && offSt.builtAt)
      ? offSt.builtAt
      : ((MANIFEST && MANIFEST.builtAt) || (offSt && offSt.builtAt) || "");
    const built = builtRaw ? ` · 构建 ${U.esc(builtRaw)}` : "";
    foot.innerHTML = `快照 ${U.esc(shotTxt)}${U.esc(renownTxt)}${verLink}${built} · 勾选、采集进度、方案选择与批注均保存在本机浏览器。`;
  }

  function syncPlanMatrixToolbar(fw) {
    if (!fw) return;
    const expBtn = fw.querySelector("[data-expand-all]");
    if (expBtn) {
      const lvSteps = [...fw.querySelectorAll("tbody.step-grp:not(.done):not(.isx)")];
      const allOpen = lvSteps.length > 0 && lvSteps.every(tb => tb.classList.contains("is-open"));
      expBtn.dataset.expanded = allOpen ? "1" : "0";
      expBtn.textContent = allOpen ? "收起所有等级" : "展开所有等级";
    }
    const expExamBtn = fw.querySelector("[data-expand-exams]");
    if (expExamBtn) {
      const exSteps = [...fw.querySelectorAll("tbody.step-grp.isx:not(.done)")];
      const allExOpen = exSteps.length > 0 && exSteps.every(tb => tb.classList.contains("is-open"));
      expExamBtn.dataset.expanded = allExOpen ? "1" : "0";
      expExamBtn.textContent = allExOpen
        ? expExamBtn.textContent.replace(/^展开/, "收起")
        : expExamBtn.textContent.replace(/^收起/, "展开");
    }
  }

  function render() {
    const a = document.activeElement;
    if (a && a.closest && a.closest("#view") && a.type === "number") {
      pending = true;
      return;
    }
    const focusInputId = a && a.closest && a.closest("#view") && a.type === "search" ? a.id : null;
    const selStart = focusInputId ? a.selectionStart : null;
    const selEnd = focusInputId ? a.selectionEnd : null;

    pending = false;
    if (pmController) pmController.hideSelPop();
    const y = scrollY;
    const view = store.state.view;
    const dom = domainOf(view);

    document.querySelectorAll("#domains a").forEach(el => {
      el.setAttribute("aria-current", el.dataset.domain === dom ? "true" : "false");
    });

    const OL = root.FE && root.FE.offlineLogic;
    const mobGrp = OL && OL.mobileNavGroupOf ? OL.mobileNavGroupOf(dom) : (["classes", "skills", "chars"].includes(dom) ? "codex" : dom);
    document.querySelectorAll("#mobTabbar [data-mob-tab]").forEach(el => {
      el.setAttribute("aria-current", el.dataset.mobTab === mobGrp ? "true" : "false");
    });
    document.querySelectorAll("#mobCodexSheet [data-mob-codex]").forEach(el => {
      el.setAttribute("aria-current", el.dataset.mobCodex === dom ? "page" : "false");
    });

    const routeTabs = document.getElementById("routeTabs");
    routeTabs.hidden = dom !== "route";
    routeTabs.querySelectorAll("a").forEach(el => {
      el.setAttribute("aria-current", el.dataset.v === view ? "page" : "false");
    });

    const exploreTabs = document.getElementById("exploreTabs");
    if (exploreTabs) {
      exploreTabs.hidden = dom !== "explore";
      exploreTabs.querySelectorAll("a").forEach(el => {
        el.setAttribute("aria-current", el.dataset.v === view ? "page" : "false");
      });
    }

    const versionBtn = document.getElementById("versionBtn");
    if (versionBtn) {
      versionBtn.setAttribute("aria-current", view === "changelog" ? "page" : "false");
    }

    const chars = (DATA.route && DATA.route.chars) || [];
    const whoEl = document.getElementById("who");
    whoEl.hidden = dom !== "route" || view === "stargaze";
    if (dom === "route" && view !== "stargaze") {
      const lord = (DATA.route && DATA.route.rulesMeta && DATA.route.rulesMeta.currentLord) || "";
      const groups = RL.groupCharsByTier(chars, lord);
      const allBtn = `<button type="button" data-who="" aria-pressed="${store.state.focus === ""}">全部</button>`;
      const grpHtml = groups.map(g => {
        const cls = g.tier === "P0" ? "r1" : g.tier === "P1" ? "r2" : g.tier === "P2" ? "r3" : "r4";
        const btns = g.chars.map(c => {
          const slug = U.slug(c);
          const crown = c.isLord || (lord && c.name === lord) ? "★" : "";
          const en = c.enName || LL.getEntityEnName(ENTITY_REGISTRY, "char", c.name);
          const enSpan = en ? ` <span class="ent-en">${U.esc(en)}</span>` : "";
          const st = c.strengthTier ? ` <small class="who-st">${U.esc(c.strengthTier)}</small>` : "";
          return `<button type="button" data-who="${slug}" aria-pressed="${store.state.focus === slug}">${crown}${U.esc(U.shortName(c.name))}${enSpan}${st}</button>`;
        }).join("");
        return `<span class="who-grp" data-who-tier="${U.esc(g.tier)}"><span class="rec ${cls}">${U.esc(g.tier)}</span>${btns}</span>`;
      }).join("");
      whoEl.innerHTML = allBtn + grpHtml;
    }

    const syncBtn = document.getElementById("syncBtn");
    if (syncBtn) syncBtn.style.display = dom === "route" ? "" : "none";

    const opened = [...document.querySelectorAll("#view details[open][data-keep]")].map(d => d.dataset.keep);
    const openedChars = lastRenderedView === view
      ? [...document.querySelectorAll("#view details.char[open][id]")].map(d => d.id)
      : [];
    const openedSteps = [...document.querySelectorAll("#view tbody.step-grp.is-open")].map(
      tb => (tb.closest("[data-slug]")?.dataset.slug || "") + ":" + (tb.dataset.key || "")
    );
    const openedExamFolds = [...document.querySelectorAll("#view tbody.step-grp details.exam-pick-fold[open]")].map(
      d => (d.closest("[data-slug]")?.dataset.slug || "") + ":" + (d.closest("tbody.step-grp")?.dataset.key || "")
    );
    const checkedSdSlugs = [...document.querySelectorAll("#view .fullwrap input.sd:checked")].map(
      inp => inp.closest("[data-slug]")?.dataset.slug || ""
    ).filter(Boolean);
    const V = root.FE.views;
    const ef = store.state.entityFocus;
    const focusTarget = ef && ef.view === view ? ef.target : "";
    const ctx = {
      registry: ENTITY_REGISTRY,
      focusTarget,
      routeData: DATA.route,
      affinityData: DATA.affinity,
      exploreData: DATA.explore,
      classesData: DATA.classes,
      skillsData: DATA.skills,
      manifest: MANIFEST,
      offlineState: offlineCtrl && offlineCtrl.getStateSnapshot ? offlineCtrl.getStateSnapshot() : null,
      updateHistory: offlineCtrl && offlineCtrl.getUpdateHistory ? offlineCtrl.getUpdateHistory() : [],
      lastNotice: offlineCtrl && offlineCtrl.getLastNotice ? offlineCtrl.getLastNotice() : null,
    };

    const tRender0 = perfNow();
    let html = "";
    if (view === "changelog") html = V.renderChangelogView(DATA.changelog, store.state, ctx);
    else if (view === "meal") html = V.renderAffinityView(DATA.affinity, store.state, ctx);
    else if (view === "items") html = V.renderItemsView(DATA.items, store.state, ctx);
    else if (view === "chapter") html = V.renderChapterView(DATA.explore, store.state, ctx);
    else if (view === "quests") html = V.renderQuestsView(DATA.explore, store.state, ctx);
    else if (view === "explore") html = V.renderExploreView(DATA.explore, store.state, ctx);
    else if (view === "classes") html = V.renderClassesView(DATA.classes, store.state, ctx);
    else if (view === "skills") html = V.renderSkillsView(DATA.skills, store.state, ctx);
    else if (view === "chars") html = V.renderCharsView(DATA.skills, store.state, ctx);
    else if (view === "audit") html = V.renderAuditView(DATA.route, store.state, ctx);
    else if (view === "stargaze") {
      if (sgCtrl) sgCtrl.ensureInit();
      html = V.renderStargazeView(DATA.route, store.state, sgCtrl ? sgCtrl.state : {});
    } else html = V.renderRouteView(view, DATA.route, store.state, ctx);

    const fullHtml =
      PM.renderGlobalPlanModeBar(view, store.state)
      + html
      + PM.renderFloatingComposer(view, store.state);
    const tDom0 = perfNow();

    const viewEl = document.getElementById("view");
    viewEl.innerHTML = fullHtml;
    lastRenderedView = view;

    const inOfflinePanel = document.activeElement && document.activeElement.closest && document.activeElement.closest("#offlinePanel");
    if (offlineCtrl && !inOfflinePanel) offlineCtrl.render();

    if (openedChars.length) {
      const ocSet = new Set(openedChars);
      document.querySelectorAll("#view details.char[id]").forEach(d => {
        if (ocSet.has(d.id)) {
          d.open = true;
          if (V.hydrateLazyIn) V.hydrateLazyIn(d);
        }
      });
    }

    document.querySelectorAll("#view details.more").forEach((d, i) => {
      d.dataset.keep = (d.closest("[data-key]")?.dataset.key || "") + (d.closest("[data-slug]")?.dataset.slug || "") + i;
      if (opened.includes(d.dataset.keep)) {
        d.open = true;
        if (V.hydrateLazyIn) V.hydrateLazyIn(d);
      }
    });

    // 恢复「显示已经走过的步」(.sd) 勾选态；若存在对已完成行的待确认切换，也强制保持显示以免确认框被隐藏
    const sdSet = new Set(checkedSdSlugs);
    const pcNow = store.state.pendingConfirm;
    if (pcNow && pcNow.kind === "toggle-done" && pcNow.slug) {
      const targetTb = document.querySelector(`#view [data-slug="${pcNow.slug}"] tbody.step-grp.done[data-key="${pcNow.key}"]`);
      if (targetTb) sdSet.add(pcNow.slug);
    }
    if (sdSet.size) {
      document.querySelectorAll("#view .fullwrap input.sd").forEach(inp => {
        const sl = inp.closest("[data-slug]")?.dataset.slug || "";
        if (sdSet.has(sl)) inp.checked = true;
      });
    }

    if (openedSteps.length) {
      const openedSet = new Set(openedSteps);
      document.querySelectorAll("#view tbody.step-grp").forEach(tb => {
        const k = (tb.closest("[data-slug]")?.dataset.slug || "") + ":" + (tb.dataset.key || "");
        if (openedSet.has(k)) {
          tb.classList.add("is-open");
          const tog = tb.querySelector("[data-step-toggle]");
          if (tog) {
            tog.setAttribute("aria-expanded", "true");
            tog.textContent = tog.textContent.replace(/^▸/, "▾");
          }
        }
      });
    }
    if (openedExamFolds.length) {
      const efSet = new Set(openedExamFolds);
      document.querySelectorAll("#view tbody.step-grp details.exam-pick-fold").forEach(d => {
        const k = (d.closest("[data-slug]")?.dataset.slug || "") + ":" + (d.closest("tbody.step-grp")?.dataset.key || "");
        if (efSet.has(k)) d.open = true;
      });
    }
    // 根据恢复后的实际展开态同步工具栏「展开所有等级 / 展开全部转职数据」按钮文案与状态
    document.querySelectorAll("#view .fullwrap").forEach(fw => {
      syncPlanMatrixToolbar(fw);
    });

    updateFooterMeta();

    if (focusInputId) {
      scrollTo(0, y);
      const nextInput = document.getElementById(focusInputId);
      if (nextInput) {
        nextInput.focus({ preventScroll: true });
        if (selStart != null && selEnd != null) nextInput.setSelectionRange(selStart, selEnd);
      }
    } else if (store.state.commentDraft) {
      scrollTo(0, y);
      const box = document.getElementById("cmtDraftInput");
      if (box) {
        box.focus({ preventScroll: true });
        if (!box.closest(".cmt-float-composer")) {
          const r = box.getBoundingClientRect();
          if (r.top < 80 || r.bottom > window.innerHeight - 20) {
            box.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
          }
        }
      }
    } else if (store.state.editingCommentId) {
      scrollTo(0, y);
      const box = document.getElementById("cmtEditInput");
      if (box) box.focus({ preventScroll: true });
    } else {
      scrollTo(0, y);
    }

    if (stickyCtrl) stickyCtrl.refresh();

    if (perfCol) {
      const tRender1 = perfNow();
      perfCol.recordRender({
        view,
        domain: dom,
        computeMs: tDom0 - tRender0,
        domMs: tRender1 - tDom0,
        totalMs: tRender1 - tRender0,
        htmlBytes: fullHtml.length * 2,
        domNodes: viewEl.getElementsByTagName("*").length,
        ts: tRender1,
      });
      if (!firstRenderRecorded) {
        firstRenderRecorded = true;
        perfMark("firstRenderDone");
      }
    }
  }

  async function setViewFromHash(opts) {
    const parsed = LL.parseRouteHash(location.hash, ALL_VIEWS, "next");
    const missing = (opts && opts.skipEnsure) ? [] : missingModulesForView(parsed.view);
    if (missing.length) {
      const viewEl = document.getElementById("view");
      if (viewEl) viewEl.innerHTML = `<p class="lede">加载中…</p>`;
      await ensureModules(missing);
      if (LL.parseRouteHash(location.hash, ALL_VIEWS, "next").view !== parsed.view) {
        return;
      }
    }
    store.state.view = parsed.view;
    store.state.entityFocus = parsed.target ? { view: parsed.view, target: parsed.target } : null;
    render();
    if (parsed.target) {
      const hit = document.querySelector('[data-ent-focused="true"]');
      if (hit) hit.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      else scrollTo(0, 0);
    }
  }

  function applySearchInput(target) {
    if (target.matches("[data-chg-q]")) {
      store.state.changelogQuery = target.value;
      render();
    } else if (target.matches("[data-aff-q]")) {
      store.state.affinityQuery = target.value;
      render();
    } else if (target.matches("[data-item-q]")) {
      store.state.itemsQuery = target.value;
      store.state.itemsCatalogShowAll = false;
      render();
    } else if (target.matches("[data-exp-q]")) {
      store.state.exploreQuery = target.value;
      render();
    } else if (target.matches("[data-chp-q]")) {
      store.state.chapterQuery = target.value;
      store.state.chapterFeedback = "";
      render();
    } else if (target.matches("[data-q-q]")) {
      store.state.questQuery = target.value;
      render();
    } else if (target.matches("[data-cls-q]")) {
      clearEntityFocusFor("classes");
      store.state.classesQuery = target.value;
      render();
    } else if (target.matches("[data-sk-q]")) {
      clearEntityFocusFor("skills");
      store.state.skillsQuery = target.value;
      store.state.skillsShowAll = false;
      render();
    } else if (target.matches("[data-ch-q]")) {
      clearEntityFocusFor("chars");
      store.state.charsQuery = target.value;
      render();
    } else if (target.matches("[data-sg-char-q]") && sgCtrl) {
      sgCtrl.setCharQuery(target.value);
    }
  }

  function bindEvents() {
    const mobCodexBtn = document.getElementById("mobCodexBtn");
    const mobCodexSheet = document.getElementById("mobCodexSheet");
    const setCodexSheetOpen = open => {
      if (!mobCodexBtn || !mobCodexSheet) return;
      mobCodexSheet.hidden = !open;
      mobCodexBtn.setAttribute("aria-expanded", open ? "true" : "false");
    };
    if (mobCodexBtn && mobCodexSheet) {
      mobCodexBtn.addEventListener("click", e => {
        e.stopPropagation();
        setCodexSheetOpen(mobCodexSheet.hidden);
      });
      mobCodexSheet.addEventListener("click", () => setCodexSheetOpen(false));
      document.addEventListener("click", e => {
        if (!mobCodexSheet.hidden && !e.target.closest("#mobCodexSheet") && !e.target.closest("#mobCodexBtn")) {
          setCodexSheetOpen(false);
        }
      });
    }

    document.addEventListener("focusout", () => { if (pending) setTimeout(render, 0); });
    addEventListener("hashchange", async () => {
      setCodexSheetOpen(false);
      if (store.state.commentDraft && !(store.state.commentDraft.text || "").trim()) {
        store.state.commentDraft = null;
      }
      await setViewFromHash();
      if (!store.state.entityFocus) scrollTo(0, 0);
    });

    document.getElementById("who").addEventListener("click", e => {
      const b = e.target.closest("button[data-who]");
      if (!b) return;
      store.setFocus(b.dataset.who);
      render();
    });

    const viewEl = document.getElementById("view");
    viewEl.addEventListener("toggle", ev => {
      const det = ev.target;
      if (det && det.tagName === "DETAILS") {
        if (det.open && root.FE.views && root.FE.views.hydrateLazyIn) {
          root.FE.views.hydrateLazyIn(det);
        }
        if (stickyCtrl) stickyCtrl.refresh();
      }
    }, true);

    // 绑定 Plan Mode 批注控制器（快捷键 / 工具栏 / 划词弹窗）
    pmController = PM.bindPlanModeEvents({
      viewEl,
      store,
      getVersionMeta,
      getExportPayload: () => ({
        proposals: (DATA.route && DATA.route.routeProposals) || [],
        formatRoutePicksExport: RL.formatRoutePicksExport,
      }),
      render,
    });

    // 绑定全站技能 Hover 悬浮详情卡片
    SH.initSkillHover({
      getSkills: () => (DATA.skills && DATA.skills.skills) || [],
      getRegistry: () => ENTITY_REGISTRY,
      getCurrentView: () => store.state.view,
    });

    // 绑定全站角色 Hyperlink 全局 Hover 图鉴卡片（独有特技 / 综合+憨色+Reddit多源TierList / 成长 / 招募）
    if (root.FE.ui.charHover && typeof root.FE.ui.charHover.initCharHover === "function") {
      root.FE.ui.charHover.initCharHover({
        getCharacters: () => (DATA.skills && DATA.skills.characters) || [],
        getSkills: () => (DATA.skills && DATA.skills.skills) || [],
        getRouteChars: () => (DATA.route && DATA.route.chars) || [],
        getRegistry: () => ENTITY_REGISTRY,
        getCurrentView: () => store.state.view,
        getCurrentFocus: () => store.state.charFocus || "",
        ensureSkills: () => ensureModules(["skills"]),
      });
    }

    function jumpToPlace(info) {
      if (!info) return;
      if (!DATA.explore) {
        ensureModules(["explore"]).then(() => {
          if (DATA.explore) jumpToPlace(info);
        });
        return;
      }
      const x = Number(info.x);
      const y = Number(info.y);
      const mw = DATA.explore.mapWidth || 3328;
      const mh = DATA.explore.mapHeight || 2560;
      const zw = 1040, zh = 780;
      const makeBox = (cx, cy) => [
        Math.max(0, Math.min(mw - zw, Math.round(cx - zw / 2))),
        Math.max(0, Math.min(mh - zh, Math.round(cy - zh / 2))),
        zw,
        zh,
      ];
      const targetScope = info.scope || (store.state.view === "chapter" ? "chapter" : "explore");

      if (targetScope === "chapter" && DATA.explore.chapterPlan) {
        const cp = DATA.explore.chapterPlan;
        if (store.state.view !== "chapter") {
          store.state.view = "chapter";
          if (location.hash !== "#chapter") history.pushState(null, "", "#chapter");
        }
        if (store.state.chapterMode === "text") store.state.chapterMode = "both";
        const nd = info.chapterNodeId ? (cp.mapNodes || []).find(n => n.id === info.chapterNodeId) : null;
        if (nd) {
          const visibleNow = CHL.filterChapterNodes(cp.mapNodes || [], {
            tripId: store.state.chapterTrip,
            trips: cp.trips,
            phase: store.state.chapterPhase,
            kind: store.state.chapterKind,
            query: store.state.chapterQuery,
            hideDone: store.state.chapterHideDone,
            doneMap: store.state.chapterDone,
          });
          if (!visibleNow.some(n => n.id === nd.id)) {
            store.state.chapterTrip = "all";
            store.state.chapterPhase = "all";
            store.state.chapterKind = "all";
            store.state.chapterQuery = "";
            store.state.chapterHideDone = false;
          }
          store.state.chapterSelectedId = nd.id;
          store.state.chapterFocusPlace = null;
          store.state.chapterViewBox = makeBox(nd.x, nd.y);
        } else if (Number.isFinite(x) && Number.isFinite(y)) {
          store.state.chapterFocusPlace = {
            name: info.name || "",
            x,
            y,
            feMapUrl: info.feMapUrl || "",
          };
          store.state.chapterViewBox = makeBox(x, y);
        }
        render();
        const stg = document.getElementById("chCanvasWrap");
        if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        return;
      }

      // 探索地图定位（支持 #explore 与 #quests 一键跳回本地大地图）
      const rk = store.state.exploreRoute || DATA.explore.defaultRoute || "dietrich";
      const rObj = (DATA.explore.routes && DATA.explore.routes[rk]) || (DATA.explore.routes && DATA.explore.routes.dietrich);
      const sp = info.exploreSpotId && rObj ? (rObj.spots || []).find(s => s.id === info.exploreSpotId) : null;
      if (store.state.view !== "explore") {
        store.state.view = "explore";
        if (location.hash !== "#explore") history.pushState(null, "", "#explore");
      }
      if (sp) {
        const prSet = new Set(store.state.explorePriorities || ["P0"]);
        if (sp.priority) prSet.add(sp.priority);
        store.state.explorePriorities = [...prSet];
        const tpSet = new Set(store.state.exploreTypes || []);
        if (sp.type) tpSet.add(sp.type);
        store.state.exploreTypes = [...tpSet];
        if (store.state.exploreOnlyBarterLack && !sp.hasBarterLack) store.state.exploreOnlyBarterLack = false;
        if (store.state.exploreHideVisited && store.state.exploreVisited && store.state.exploreVisited[sp.id]) {
          store.state.exploreHideVisited = false;
        }
        store.state.exploreQuery = "";
        store.state.exploreSelectedId = sp.id;
        store.state.exploreFocusPlace = null;
        store.state.exploreViewBox = makeBox(sp.x, sp.y);
      } else if (Number.isFinite(x) && Number.isFinite(y)) {
        store.state.exploreFocusPlace = {
          name: info.name || "",
          x,
          y,
          feMapUrl: info.feMapUrl || "",
        };
        store.state.exploreViewBox = makeBox(x, y);
      }
      render();
      const stg = document.getElementById("expCanvasWrap");
      if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    }

    // 绑定探索地图拖拽平移、仅缩放地图（捏合 / Ctrl+滚轮 / 双击）与点位 Hover 详情卡
    EM.bindExploreMapInteraction(viewEl, store, {
      getExploreData: () => DATA.explore,
    });

    // 绑定全站地点缩略图高清悬浮预览卡片（本地裁剪缩略图 + 本地定位 + fireemblem.top 外链）
    if (root.FE && root.FE.ui && typeof root.FE.ui.bindPlaceThumbHover === "function") {
      root.FE.ui.bindPlaceThumbHover(viewEl, {
        getExploreData: () => DATA.explore,
        onJump: jumpToPlace,
      });
    }

    // 绑定离线观星算乱数与多核 Web Worker 求解控制器
    if (root.FE && root.FE.ui && root.FE.ui.stargaze) {
      sgCtrl = root.FE.ui.stargaze.createController({
        getRouteData: () => DATA.route,
        store,
        onRender: () => render(),
        openSyncPanel: focusSync => { if (offlineCtrl) offlineCtrl.openPanel(focusSync); },
      });
    }

    // 中文 IME 拼音输入保护：组合期间不重绘 DOM，选词上屏后再触发搜索
    viewEl.addEventListener("compositionstart", () => { isComposing = true; });
    viewEl.addEventListener("compositionend", e => {
      isComposing = false;
      applySearchInput(e.target);
    });

    viewEl.addEventListener("input", e => {
      if (e.target.matches("[data-cmt-draft-text]") && store.state.commentDraft) {
        store.state.commentDraft.text = e.target.value;
        return;
      }
      if (store.state.view === "stargaze" && sgCtrl && sgCtrl.handleInput(e)) return;
      if (e.target.matches("[data-sf]")) {
        const form = e.target.closest("[data-state-form]");
        if (form) {
          const saveBtn = form.querySelector("[data-state-save]");
          const cancelBtn = form.querySelector("[data-state-cancel]");
          const hint = form.querySelector("[data-state-hint]");
          if (saveBtn) saveBtn.disabled = false;
          if (cancelBtn) cancelBtn.style.display = "";
          if (hint) { hint.textContent = "⚠️ 有未保存的改动，请点击确认键保存"; hint.className = "changed"; }
        }
        return;
      }
      if (isComposing || e.isComposing) return;
      if (e.target.matches("[data-rpick-note]")) {
        const charName = e.target.dataset.rpickNote;
        const prop = ((DATA.route && DATA.route.routeProposals) || []).find(p => p.name === charName);
        const curPick = RL.resolveRoutePick(prop, store.state.routePicks);
        const prev = (store.state.routePickDrafts && store.state.routePickDrafts[charName]) || {};
        store.state.routePickDrafts = {
          ...(store.state.routePickDrafts || {}),
          [charName]: {
            optionId: prev.optionId !== undefined ? prev.optionId : curPick.optionId,
            note: e.target.value,
          },
        };
        render();
        return;
      }
      applySearchInput(e.target);
    });

    // 统一点击事件委托
    viewEl.addEventListener("click", e => {
      if (pmController && pmController.handleClick(e)) return;
      if (store.state.view === "stargaze" && sgCtrl && sgCtrl.handleClick(e)) return;

      // --- 通用实体深链返回上一页（直达深链无历史时回退到当前图鉴首页） ---
      if (e.target.closest("[data-ent-back]")) {
        e.preventDefault();
        if (history.length > 1) {
          history.back();
        } else {
          clearEntityFocusFor(store.state.view);
          render();
        }
        return;
      }

      // --- 版本更新日志 (#changelog) 交互 ---
      const chgCat = e.target.closest("[data-chg-cat]");
      if (chgCat) {
        store.state.changelogCategory = chgCat.dataset.chgCat || "全部";
        render();
        return;
      }
      if (e.target.closest("[data-chg-clear]")) {
        store.state.changelogCategory = "全部";
        store.state.changelogQuery = "";
        render();
        return;
      }
      if (e.target.closest("[data-chg-refresh]")) {
        if (offlineCtrl && offlineCtrl.refresh) {
          offlineCtrl.refresh();
        }
        return;
      }
      if (e.target.closest("[data-chg-apply-update]")) {
        if (offlineCtrl && offlineCtrl.applyUpdate) {
          offlineCtrl.applyUpdate();
        }
        return;
      }

      // --- 角色图鉴筛选交互 ---
      const chGrp = e.target.closest("[data-ch-grp]");
      if (chGrp) {
        clearEntityFocusFor("chars");
        store.state.charsGroup = chGrp.dataset.chGrp;
        store.state.charsTier = "全部";
        render();
        return;
      }
      const chTier = e.target.closest("[data-ch-tier]");
      if (chTier) {
        if (chTier.disabled) return;
        clearEntityFocusFor("chars");
        store.state.charsTier = chTier.dataset.chTier;
        render();
        return;
      }
      if (e.target.closest("[data-ch-showall]")) {
        e.preventDefault();
        clearEntityFocusFor("chars");
        store.state.charsTier = "全部";
        store.state.charsQuery = "";
        render();
        return;
      }
      if (e.target.closest("[data-ch-clear]")) {
        clearEntityFocusFor("chars");
        store.state.charsTier = "全部";
        store.state.charsQuery = "";
        render();
        return;
      }

      // --- 技能图鉴筛选交互 ---
      const skRating = e.target.closest("[data-sk-rating]");
      if (skRating) {
        clearEntityFocusFor("skills");
        store.state.skillsRating = skRating.dataset.skRating;
        store.state.skillsShowAll = false;
        render();
        return;
      }
      const skScope = e.target.closest("[data-sk-scope]");
      if (skScope) {
        clearEntityFocusFor("skills");
        store.state.skillsScope = skScope.dataset.skScope;
        store.state.skillsShowAll = false;
        render();
        return;
      }
      const skCat = e.target.closest("[data-sk-cat]");
      if (skCat) {
        clearEntityFocusFor("skills");
        store.state.skillsCategory = skCat.dataset.skCat;
        store.state.skillsShowAll = false;
        render();
        return;
      }
      if (e.target.closest("[data-sk-all]")) {
        store.state.skillsShowAll = true;
        render();
        return;
      }
      if (e.target.closest("[data-sk-clear]")) {
        clearEntityFocusFor("skills");
        store.state.skillsRating = "全部";
        store.state.skillsScope = "全部";
        store.state.skillsCategory = "全部";
        store.state.skillsDiscipline = "全部";
        store.state.skillsUnitTypes = [];
        store.state.skillsOnlyRecruited = false;
        store.state.skillsQuery = "";
        store.state.skillsShowAll = false;
        render();
        return;
      }

      // --- 探索规划交互 ---
      const expRouteBtn = e.target.closest("[data-exp-route]");
      if (expRouteBtn) {
        store.state.exploreRoute = expRouteBtn.dataset.expRoute;
        store.state.exploreSelectedId = "";
        store.state.exploreViewBox = null;
        store.state.exploreFeedback = "";
        render();
        return;
      }
      const expPresetBtn = e.target.closest("[data-exp-preset]");
      if (expPresetBtn) {
        const pr = (root.FE.views.EXPLORE_PRESETS || []).find(x => x.id === expPresetBtn.dataset.expPreset);
        if (pr) {
          store.state.explorePriorities = [...pr.priorities];
          store.state.exploreTypes = [...pr.types];
          store.state.exploreOnlyBarterLack = !!pr.onlyBarterLack;
          store.state.exploreOnlyArchives = !!pr.onlyArchives;
          store.state.exploreQuery = "";
          store.state.exploreViewBox = null;
          store.state.exploreFeedback = "";
          render();
        }
        return;
      }
      const expMatBtn = e.target.closest("[data-exp-mat]");
      if (expMatBtn && DATA.explore) {
        const mat = expMatBtn.dataset.expMat || "";
        store.state.exploreQuery = mat;
        store.state.exploreFeedback = "";
        if (mat) {
          store.state.explorePriorities = ["P0", "P1", "P2"];
          store.state.exploreTypes = ["矿石", "道具", "鱼", "蔬菜"];
          store.state.exploreOnlyBarterLack = false;
          store.state.exploreOnlyArchives = false;
          const rObj = DATA.explore.routes[store.state.exploreRoute || DATA.explore.defaultRoute];
          const hits = EL.filterExploreSpots((rObj && rObj.spots) || [], {
            priorities: store.state.explorePriorities,
            types: store.state.exploreTypes,
            query: mat,
            hideVisited: store.state.exploreHideVisited,
            visitedMap: store.state.exploreVisited,
          });
          store.state.exploreSelectedId = hits[0] ? hits[0].id : "";
          store.state.exploreViewBox = EL.computeFitViewBox(
            hits,
            DATA.explore.defaultViewBox,
            DATA.explore.mapWidth || 3328,
            DATA.explore.mapHeight || 2560
          );
        } else {
          store.state.explorePriorities = ["P0"];
          store.state.exploreOnlyArchives = false;
          store.state.exploreViewBox = null;
        }
        render();
        const stg = document.getElementById("expCanvasWrap");
        if (mat && stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        return;
      }
      const expPin = e.target.closest("[data-exp-pin]");
      if (expPin) {
        store.state.exploreSelectedId = expPin.dataset.expPin;
        render();
        return;
      }
      const expFocusBtn = e.target.closest("[data-exp-focus]");
      if (expFocusBtn) {
        const sid = expFocusBtn.dataset.expFocus;
        const rObj = DATA.explore && DATA.explore.routes && DATA.explore.routes[store.state.exploreRoute || DATA.explore.defaultRoute];
        const sp = rObj && (rObj.spots || []).find(x => x.id === sid);
        if (sp) {
          const prSet = new Set(store.state.explorePriorities || ["P0"]);
          if (sp.priority) prSet.add(sp.priority);
          store.state.explorePriorities = [...prSet];
          const tpSet = new Set(store.state.exploreTypes || []);
          if (sp.type) tpSet.add(sp.type);
          store.state.exploreTypes = [...tpSet];
          if (store.state.exploreOnlyBarterLack && !sp.hasBarterLack) {
            store.state.exploreOnlyBarterLack = false;
          }
          if (store.state.exploreOnlyArchives && !EL.isArchiveSpot(sp)) {
            store.state.exploreOnlyArchives = false;
          }
          if (store.state.exploreHideVisited && store.state.exploreVisited && store.state.exploreVisited[sp.id]) {
            store.state.exploreHideVisited = false;
          }
          if (store.state.exploreQuery && !EL.filterExploreSpots([sp], { query: store.state.exploreQuery }).length) {
            store.state.exploreQuery = "";
          }
          store.state.exploreSelectedId = sid;
          const mw = DATA.explore.mapWidth || 3328;
          const mh = DATA.explore.mapHeight || 2560;
          const w = 1150, h = 860;
          store.state.exploreViewBox = [
            Math.max(0, Math.min(mw - w, Math.round(sp.x - w / 2))),
            Math.max(0, Math.min(mh - h, Math.round(sp.y - h / 2))),
            w,
            h,
          ];
          render();
          const stg = document.getElementById("expCanvasWrap");
          if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        }
        return;
      }
      const expRow = e.target.closest("tr[data-exp-row]");
      if (expRow && !e.target.closest("a,button,input,label")) {
        store.state.exploreSelectedId = expRow.dataset.expRow;
        render();
        return;
      }
      const expZoom = e.target.closest("[data-exp-zoom]");
      if (expZoom && DATA.explore) {
        const act = expZoom.dataset.expZoom;
        const mw = DATA.explore.mapWidth || 3328;
        const mh = DATA.explore.mapHeight || 2560;
        const defVb = DATA.explore.defaultViewBox || [210, 230, 2900, 2100];
        const cur = Array.isArray(store.state.exploreViewBox) ? store.state.exploreViewBox : defVb;
        if (act === "reset") {
          store.state.exploreViewBox = defVb.slice();
          store.state.exploreFocusPlace = null;
        } else if (act === "fit") {
          const ctxInfo = EM.getExploreExportContext(DATA.explore, store.state);
          store.state.exploreViewBox = EL.computeFitViewBox(ctxInfo ? ctxInfo.spots : [], defVb, mw, mh);
        } else {
          const factor = act === "in" ? 0.72 : 1.38;
          const nw = Math.max(520, Math.min(mw, Math.round(cur[2] * factor)));
          const nh = Math.max(400, Math.min(mh, Math.round(cur[3] * factor)));
          const cx = cur[0] + cur[2] / 2;
          const cy = cur[1] + cur[3] / 2;
          store.state.exploreViewBox = [
            Math.max(0, Math.min(mw - nw, Math.round(cx - nw / 2))),
            Math.max(0, Math.min(mh - nh, Math.round(cy - nh / 2))),
            nw,
            nh,
          ];
        }
        render();
        return;
      }
      if (e.target.closest("[data-exp-png]") && DATA.explore) {
        EM.exportExplorePng(DATA.explore, store.state, render);
        return;
      }
      if (e.target.closest("[data-exp-html]") && DATA.explore) {
        EM.exportExploreHtml(DATA.explore, store.state, render);
        return;
      }

      // --- 全站任意地点本地缩略图 / 行内双链定位跳转 ---
      const plJump = e.target.closest("[data-pl-jump]");
      if (plJump) {
        e.preventDefault();
        const src = plJump.dataset.plName ? plJump : (plJump.closest(".pl-ref") || plJump);
        jumpToPlace({
          scope: plJump.dataset.plJump || src.dataset.plScope || (store.state.view === "chapter" ? "chapter" : "explore"),
          name: src.dataset.plName || "",
          x: src.dataset.plX,
          y: src.dataset.plY,
          chapterNodeId: src.dataset.plNode || "",
          exploreSpotId: src.dataset.plSpot || "",
          feMapUrl: src.dataset.plFe || "",
        });
        return;
      }

      // --- 当前章节规划（文字版 + 地图版）交互 ---
      const chpScroll = e.target.closest("[data-chp-scroll]");
      if (chpScroll) {
        const sid = chpScroll.dataset.chpScroll || "";
        const el = sid ? document.getElementById(sid) : null;
        if (el) el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        return;
      }
      const chpMode = e.target.closest("[data-chp-mode]");
      if (chpMode) {
        store.state.chapterMode = chpMode.dataset.chpMode || "both";
        store.state.chapterFeedback = "";
        render();
        return;
      }
      const chpTrip = e.target.closest("[data-chp-trip],[data-chp-trip-jump]");
      if (chpTrip && DATA.explore && DATA.explore.chapterPlan) {
        const isJump = chpTrip.hasAttribute("data-chp-trip-jump");
        const tid = chpTrip.dataset.chpTripJump || chpTrip.dataset.chpTrip || "all";
        const cp = DATA.explore.chapterPlan;
        const mw = DATA.explore.mapWidth || 3328;
        const mh = DATA.explore.mapHeight || 2560;
        const defVb = DATA.explore.defaultViewBox || [210, 230, 2900, 2100];
        if (isJump && store.state.chapterMode === "text") {
          store.state.chapterMode = "both";
        }
        store.state.chapterTrip = tid;
        store.state.chapterPhase = "all";
        store.state.chapterKind = "all";
        store.state.chapterQuery = "";
        store.state.chapterFeedback = "";
        store.state.chapterFocusPlace = null;
        if (tid === "all") {
          store.state.chapterSelectedId = "";
          store.state.chapterViewBox = defVb.slice();
        } else {
          const tripObj = (cp.trips || []).find(t => t.id === tid);
          const allNodes = cp.mapNodes || [];
          const visNodes = CHL.filterChapterNodes(allNodes, {
            tripId: tid,
            trips: cp.trips,
            doneMap: store.state.chapterDone,
          });
          const focusIds = tripObj && Array.isArray(tripObj.focusNodeIds) && tripObj.focusNodeIds.length
            ? tripObj.focusNodeIds
            : (tripObj ? tripObj.nodeIds || [] : []);
          const focusNodes = visNodes.filter(n => focusIds.includes(n.id));
          const fitNodes = focusNodes.length ? focusNodes : visNodes;
          const firstStepId = tripObj && tripObj.steps && tripObj.steps[0] ? tripObj.steps[0].nodeId : "";
          const selId = firstStepId || (fitNodes[0] ? fitNodes[0].id : "");
          const lblMap = CHL.layoutChapterMapLabels(visNodes, {
            selectedId: selId,
            doneMap: store.state.chapterDone,
            mode: "detail",
            mapWidth: mw,
            mapHeight: mh,
          });
          const fitIdSet = new Set(fitNodes.map(n => n.id));
          const extraBoxes = Object.values(lblMap).filter(b => fitIdSet.has(b.id));
          store.state.chapterViewBox = CHL.computeChapterFitViewBox(fitNodes, defVb, mw, mh, extraBoxes);
          store.state.chapterSelectedId = selId;
        }
        render();
        if (isJump) {
          const stg = document.getElementById("sec-chapter-map");
          if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }
        return;
      }
      const chpPhase = e.target.closest("[data-chp-phase]");
      if (chpPhase && DATA.explore && DATA.explore.chapterPlan) {
        const ph = chpPhase.dataset.chpPhase || "all";
        store.state.chapterTrip = "all";
        store.state.chapterPhase = ph;
        store.state.chapterSelectedId = "";
        store.state.chapterFeedback = "";
        const cp = DATA.explore.chapterPlan;
        const mw = DATA.explore.mapWidth || 3328;
        const mh = DATA.explore.mapHeight || 2560;
        const defVb = DATA.explore.defaultViewBox || [210, 230, 2900, 2100];
        if (ph === "all") {
          store.state.chapterViewBox = defVb.slice();
        } else {
          const matched = CHL.filterChapterNodes(cp.mapNodes || [], {
            phase: ph,
            kind: store.state.chapterKind,
            query: store.state.chapterQuery,
            hideDone: store.state.chapterHideDone,
            doneMap: store.state.chapterDone,
          });
          const lblMap = CHL.layoutChapterMapLabels(matched, {
            doneMap: store.state.chapterDone,
            mode: "detail",
            mapWidth: mw,
            mapHeight: mh,
          });
          store.state.chapterViewBox = CHL.computeChapterFitViewBox(matched, defVb, mw, mh, Object.values(lblMap));
        }
        render();
        return;
      }
      const chpKind = e.target.closest("[data-chp-kind]");
      if (chpKind) {
        store.state.chapterKind = chpKind.dataset.chpKind || "all";
        store.state.chapterFeedback = "";
        render();
        return;
      }
      const chpPin = e.target.closest("[data-chp-pin]");
      if (chpPin) {
        store.state.chapterSelectedId = chpPin.dataset.chpPin || "";
        render();
        return;
      }
      const chpRow = e.target.closest("tr[data-chp-row]");
      if (chpRow && !e.target.closest("a,button,input,label")) {
        store.state.chapterSelectedId = chpRow.dataset.chpRow || "";
        render();
        return;
      }
      const chpFocus = e.target.closest("[data-chp-focus],[data-chp-jump]");
      if (chpFocus && DATA.explore && DATA.explore.chapterPlan) {
        const isJump = chpFocus.hasAttribute("data-chp-jump");
        const nid = chpFocus.dataset.chpJump || chpFocus.dataset.chpFocus || "";
        const cp = DATA.explore.chapterPlan;
        const nd = (cp.mapNodes || []).find(n => n.id === nid);
        if (nd) {
          if (isJump && store.state.chapterMode === "text") {
            store.state.chapterMode = "both";
          }
          const visibleNow = CHL.filterChapterNodes(cp.mapNodes || [], {
            tripId: store.state.chapterTrip,
            trips: cp.trips,
            phase: store.state.chapterPhase,
            kind: store.state.chapterKind,
            query: store.state.chapterQuery,
            hideDone: store.state.chapterHideDone,
            doneMap: store.state.chapterDone,
          });
          if (!visibleNow.some(n => n.id === nid)) {
            store.state.chapterTrip = "all";
            store.state.chapterPhase = "all";
            store.state.chapterKind = "all";
            store.state.chapterQuery = "";
            store.state.chapterHideDone = false;
          }
          store.state.chapterSelectedId = nid;
          const mw = DATA.explore.mapWidth || 3328;
          const mh = DATA.explore.mapHeight || 2560;
          const zw = 1150, zh = 860;
          store.state.chapterViewBox = [
            Math.max(0, Math.min(mw - zw, Math.round(nd.x - zw / 2))),
            Math.max(0, Math.min(mh - zh, Math.round(nd.y - zh / 2))),
            zw,
            zh,
          ];
          render();
          const stg = document.getElementById("chCanvasWrap");
          if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        }
        return;
      }
      const chpZoom = e.target.closest("[data-chp-zoom]");
      if (chpZoom && DATA.explore && DATA.explore.chapterPlan) {
        const act = chpZoom.dataset.chpZoom;
        const mw = DATA.explore.mapWidth || 3328;
        const mh = DATA.explore.mapHeight || 2560;
        const defVb = DATA.explore.defaultViewBox || [210, 230, 2900, 2100];
        const cur = Array.isArray(store.state.chapterViewBox) ? store.state.chapterViewBox : defVb;
        if (act === "reset") {
          store.state.chapterViewBox = defVb.slice();
        } else if (act === "fit") {
          const cp = DATA.explore.chapterPlan;
          const matched = CHL.filterChapterNodes(cp.mapNodes || [], {
            tripId: store.state.chapterTrip,
            trips: cp.trips,
            phase: store.state.chapterPhase,
            kind: store.state.chapterKind,
            query: store.state.chapterQuery,
            hideDone: store.state.chapterHideDone,
            doneMap: store.state.chapterDone,
          });
          store.state.chapterViewBox = CHL.computeChapterFitViewBox(matched, defVb, mw, mh);
        } else {
          const factor = act === "in" ? 0.72 : 1.38;
          const nw = Math.max(520, Math.min(mw, Math.round(cur[2] * factor)));
          const nh = Math.max(400, Math.min(mh, Math.round(cur[3] * factor)));
          const cx = cur[0] + cur[2] / 2;
          const cy = cur[1] + cur[3] / 2;
          store.state.chapterViewBox = [
            Math.max(0, Math.min(mw - nw, Math.round(cx - nw / 2))),
            Math.max(0, Math.min(mh - nh, Math.round(cy - nh / 2))),
            nw,
            nh,
          ];
        }
        render();
        return;
      }
      if (e.target.closest("[data-chp-copy-md]") && DATA.explore && DATA.explore.chapterPlan) {
        const md = CHL.buildChapterPlainText(DATA.explore.chapterPlan, store.state.chapterDone || {});
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(md).then(() => {
            store.state.chapterFeedback = "✓ 已复制当前章节文字版规划清单（Markdown 格式，可直接粘贴到备忘录）";
            render();
          }).catch(() => {
            store.state.chapterFeedback = "复制失败，请手动选中文字版内容复制";
            render();
          });
        } else {
          store.state.chapterFeedback = "当前环境不支持自动剪贴板，请直接查看下方文字版";
          render();
        }
        return;
      }
      if (e.target.closest("[data-chp-export-html]") && DATA.explore && DATA.explore.chapterPlan) {
        EM.exportChapterHtml(DATA.explore, store.state, render);
        return;
      }

      // --- 全支线任务规划交互 ---
      const qScope = e.target.closest("[data-q-scope]");
      if (qScope) {
        store.state.questScope = qScope.dataset.qScope || "active";
        render();
        return;
      }
      const qFilter = e.target.closest("[data-q-filter]");
      if (qFilter) {
        store.state.questFilter = qFilter.dataset.qFilter || "all";
        render();
        return;
      }
      const qStatus = e.target.closest("[data-q-status]");
      if (qStatus) {
        store.state.questStatus = qStatus.dataset.qStatus || "all";
        render();
        return;
      }
      if (e.target.closest("[data-q-clear]")) {
        store.state.questScope = "active";
        store.state.questFilter = "all";
        store.state.questStatus = "all";
        store.state.questQuery = "";
        render();
        return;
      }
      if (e.target.closest("[data-q-rules-sum]")) {
        e.preventDefault();
        store.state.questShowRules = !store.state.questShowRules;
        render();
        return;
      }
      const qJumpBtn = e.target.closest("[data-q-jump-spot]");
      if (qJumpBtn && DATA.explore && DATA.explore.routes) {
        const sid = qJumpBtn.dataset.qJumpSpot;
        const rObj = DATA.explore.routes.dietrich || DATA.explore.routes[DATA.explore.defaultRoute];
        const sp = rObj && (rObj.spots || []).find(x => x.id === sid);
        if (sp) {
          store.state.exploreRoute = "dietrich";
          const prSet = new Set(store.state.explorePriorities || ["P0"]);
          if (sp.priority) prSet.add(sp.priority);
          store.state.explorePriorities = [...prSet];
          const tpSet = new Set(store.state.exploreTypes || []);
          if (sp.type) tpSet.add(sp.type);
          store.state.exploreTypes = [...tpSet];
          if (store.state.exploreOnlyBarterLack && !sp.hasBarterLack) {
            store.state.exploreOnlyBarterLack = false;
          }
          if (store.state.exploreHideVisited && store.state.exploreVisited && store.state.exploreVisited[sp.id]) {
            store.state.exploreHideVisited = false;
          }
          store.state.exploreQuery = "";
          store.state.exploreSelectedId = sid;
          const mw = DATA.explore.mapWidth || 3328;
          const mh = DATA.explore.mapHeight || 2560;
          const zw = 1150, zh = 860;
          store.state.exploreViewBox = [
            Math.max(0, Math.min(mw - zw, Math.round(sp.x - zw / 2))),
            Math.max(0, Math.min(mh - zh, Math.round(sp.y - zh / 2))),
            zw,
            zh,
          ];
          store.state.view = "explore";
          if (location.hash !== "#explore") {
            history.pushState(null, "", "#explore");
          }
          render();
          const stg = document.getElementById("expCanvasWrap");
          if (stg) stg.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        }
        return;
      }

      // --- 全程成长诊断 (#audit) 交互 ---
      const auGap = e.target.closest("[data-au-gap]");
      if (auGap) {
        store.state.auditIncludeGap = auGap.dataset.auGap !== "0";
        render();
        return;
      }
      const auFilter = e.target.closest("[data-au-filter]");
      if (auFilter) {
        store.state.auditFilter = auFilter.dataset.auFilter || "all";
        render();
        return;
      }
      const auCls = e.target.closest("[data-au-cls]");
      if (auCls) {
        const sl = auCls.dataset.auCls;
        const val = auCls.dataset.auVal;
        if (sl && val) {
          store.state.auditClass = { ...(store.state.auditClass || {}), [sl]: val };
          render();
        }
        return;
      }
      const auJump = e.target.closest("[data-au-jump]");
      if (auJump) {
        const el = document.getElementById(auJump.dataset.auJump || "");
        if (el) el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        return;
      }

      // --- 友好度 / 道具 / 职业图鉴筛选交互 ---
      const affLord = e.target.closest("[data-aff-lord]");
      if (affLord) {
        store.state.affinityLord = affLord.dataset.affLord || "";
        store.state.affinityRosterFilter = "important";
        render();
        return;
      }
      const affRf = e.target.closest("[data-aff-rf]");
      if (affRf) {
        store.state.affinityRosterFilter = affRf.dataset.affRf;
        render();
        return;
      }
      const itemCat = e.target.closest("[data-item-cat]");
      if (itemCat) {
        clearEntityFocusFor("items");
        store.state.itemsShopCat = itemCat.dataset.itemCat;
        store.state.itemsCategory = itemCat.dataset.itemCat;
        render();
        return;
      }
      const itemTab = e.target.closest("[data-item-tab]");
      if (itemTab) {
        clearEntityFocusFor("items");
        store.state.itemsTab = itemTab.dataset.itemTab;
        render();
        return;
      }
      const itemWtype = e.target.closest("[data-item-wtype]");
      if (itemWtype) {
        clearEntityFocusFor("items");
        store.state.itemsWeaponType = itemWtype.dataset.itemWtype;
        render();
        return;
      }
      const itemWt = e.target.closest("[data-item-wt]");
      if (itemWt) {
        clearEntityFocusFor("items");
        store.state.itemsWeaponTier = itemWt.dataset.itemWt;
        render();
        return;
      }
      const itemHero = e.target.closest("[data-item-hero]");
      if (itemHero) {
        clearEntityFocusFor("items");
        store.state.itemsHeroFilter = itemHero.dataset.itemHero;
        render();
        return;
      }
      const itemDbGroup = e.target.closest("[data-item-db-group]");
      if (itemDbGroup) {
        clearEntityFocusFor("items");
        store.state.itemsDbGroup = itemDbGroup.dataset.itemDbGroup;
        store.state.itemsDbSubCat = "全部";
        store.state.itemsCatalogShowAll = false;
        render();
        return;
      }
      const itemDbSub = e.target.closest("[data-item-db-sub]");
      if (itemDbSub) {
        clearEntityFocusFor("items");
        store.state.itemsDbSubCat = itemDbSub.dataset.itemDbSub;
        store.state.itemsCatalogShowAll = false;
        render();
        return;
      }
      const itemDbUse = e.target.closest("[data-item-db-use]");
      if (itemDbUse) {
        clearEntityFocusFor("items");
        store.state.itemsDbOnlyUse = itemDbUse.dataset.itemDbUse;
        store.state.itemsCatalogShowAll = false;
        render();
        return;
      }
      if (e.target.closest("[data-item-cat-all]")) {
        store.state.itemsCatalogShowAll = true;
        render();
        return;
      }
      const itemBGrp = e.target.closest("[data-item-bgrp]");
      if (itemBGrp) {
        clearEntityFocusFor("items");
        store.state.itemsBarterGroup = itemBGrp.dataset.itemBgrp;
        render();
        return;
      }
      const itemBPart = e.target.closest("[data-item-bpart]");
      if (itemBPart) {
        clearEntityFocusFor("items");
        store.state.itemsBarterPart = itemBPart.dataset.itemBpart;
        render();
        return;
      }
      const itemMGrp = e.target.closest("[data-item-mgrp]");
      if (itemMGrp) {
        clearEntityFocusFor("items");
        store.state.itemsMatGroup = itemMGrp.dataset.itemMgrp;
        render();
        return;
      }
      const itemShopCat = e.target.closest("[data-item-shop-cat]");
      if (itemShopCat) {
        clearEntityFocusFor("items");
        store.state.itemsShopCat = itemShopCat.dataset.itemShopCat;
        render();
        return;
      }
      if (e.target.closest("[data-item-shops-toggle]")) {
        store.state.itemsShopsExpandAll = !store.state.itemsShopsExpandAll;
        render();
        return;
      }
      const shopJump = e.target.closest("[data-item-shop-jump]");
      if (shopJump) {
        const targetId = shopJump.dataset.itemShopJump;
        const det = targetId ? document.getElementById(targetId) : null;
        if (det) {
          det.open = true;
          det.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }
        return;
      }
      const itemSecJump = e.target.closest("[data-item-sec-jump]");
      if (itemSecJump) {
        const sid = itemSecJump.dataset.itemSecJump;
        const sec = sid ? document.getElementById(sid) : null;
        if (sec) {
          const det = sec.querySelector("details");
          if (det) det.open = true;
          sec.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
        }
        return;
      }
      if (e.target.closest("[data-item-q-clear]")) {
        store.state.itemsQuery = "";
        render();
        const inp = document.getElementById("itemQuery");
        if (inp) inp.focus();
        return;
      }
      if (e.target.closest("[data-item-eff-clear]")) {
        clearEntityFocusFor("items");
        store.state.itemsEffFilters = [];
        store.state.itemsEffSuperOnly = false;
        render();
        return;
      }
      if (e.target.closest("[data-item-reset-tab]")) {
        clearEntityFocusFor("items");
        const curTab = store.state.itemsTab || "catalog";
        if (curTab === "catalog") {
          store.state.itemsDbGroup = "全部";
          store.state.itemsDbSubCat = "全部";
          store.state.itemsDbOnlyUse = "all";
          store.state.itemsCatalogShowAll = false;
        } else if (curTab === "tiers") {
          store.state.itemsWeaponType = "全部";
          store.state.itemsWeaponTier = "全部";
          store.state.itemsEffFilters = [];
          store.state.itemsEffSuperOnly = false;
        } else if (curTab === "barter") {
          store.state.itemsHeroFilter = "全部";
          store.state.itemsBarterGroup = "全部";
          store.state.itemsBarterPart = "全部";
          store.state.itemsHideDone = false;
        } else if (curTab === "materials") {
          store.state.itemsHeroFilter = "全部";
          store.state.itemsMatGroup = "全部";
          store.state.itemsHideDone = false;
        } else if (curTab === "shops") {
          store.state.itemsShopCat = "全部";
        }
        render();
        return;
      }
      const clsTier = e.target.closest("[data-cls-tier]");
      if (clsTier) {
        clearEntityFocusFor("classes");
        store.state.classesTier = clsTier.dataset.clsTier;
        render();
        return;
      }
      const clsFamily = e.target.closest("[data-cls-family]");
      if (clsFamily) {
        clearEntityFocusFor("classes");
        store.state.classesFamily = clsFamily.dataset.clsFamily;
        render();
        return;
      }
      const clsMode = e.target.closest("[data-cls-mode]");
      if (clsMode) {
        clearEntityFocusFor("classes");
        store.state.classesMatchMode = clsMode.dataset.clsMode;
        render();
        return;
      }
      const clsSort = e.target.closest("[data-cls-sort]");
      if (clsSort) {
        const nxt = CLS.nextSortState(store.state.classesSortKey, store.state.classesSortDir, clsSort.dataset.clsSort);
        store.state.classesSortKey = nxt.key;
        store.state.classesSortDir = nxt.dir;
        render();
        return;
      }
      if (e.target.closest("[data-cls-sort-reset]")) {
        store.state.classesSortKey = "";
        store.state.classesSortDir = "desc";
        render();
        return;
      }
      if (e.target.closest("[data-cls-clear]")) {
        clearEntityFocusFor("classes");
        store.state.classesTier = "全部";
        store.state.classesFamily = "全部";
        store.state.classesSkills = [];
        store.state.classesStats = [];
        store.state.classesMatchMode = "all";
        store.state.classesQuery = "";
        store.state.classesSortKey = "";
        store.state.classesSortDir = "desc";
        render();
        return;
      }

      // --- 通用内联确认执行 / 取消 ---
      if (e.target.closest("[data-confirm-cancel]")) {
        e.preventDefault();
        store.state.pendingConfirm = null;
        render();
        return;
      }
      if (e.target.closest("[data-confirm-ok]")) {
        e.preventDefault();
        const pc = store.state.pendingConfirm;
        store.state.pendingConfirm = null;
        const chars = (DATA.route && DATA.route.chars) || [];
        const EL = root.FE && root.FE.eventLogLogic;
        const evOpts = {
          profileId: store.state.activeProfileId || "default",
          shotKey: getVersionMeta().shotKey || "",
          existingClientEvents: store.state.clientEvents || [],
        };
        if (pc && pc.kind === "switch-class") {
          const c = chars.find(x => U.slug(x) === pc.slug);
          if (c && pc.toCls) {
            const w = RL.walk(c, store.state.prog, store.state.info);
            const nextCi = RL.applyClassSwitchOnly(c, w, pc.toCls);
            store.setCharInfo(c, nextCi);
            if (EL && store.appendClientEvent) {
              store.appendClientEvent(EL.createClassSwitchEvent(c, w, pc.toCls, evOpts));
            }
          }
        } else if (pc && pc.kind === "done-step") {
          const c = chars.find(x => U.slug(x) === pc.slug);
          if (c) {
            const w = RL.walk(c, store.state.prog, store.state.info);
            const row = w.rows.find(r => r.s.key === pc.key);
            if (row) {
              const vEx = row.r.exam ? RL.examVerdict(c, row.s, store.state.prog) : null;
              if (!row.r.exam) {
                const ci = RL.charInfo(c, store.state.info);
                ci.level = Math.max(ci.level || 0, row.to);
                const effCur = w.cur || ci.curClass || c.curClass || "";
                const swNow = RL.classifyClassSwitch(row, effCur);
                ci.curClass = swNow.optional ? (effCur || row.choice) : (row.choice || effCur);
                ci.curClassLv = ci.level;
                store.setCharInfo(c, ci);
                store.setProg(c, row.s, p => { if (p.done === false) delete p.done; });
              } else {
                const n = RL.examName(row.s);
                if (n && vEx && vEx.pass !== false) {
                  const ci = RL.charInfo(c, store.state.info);
                  if (!ci.owned.includes(n)) {
                    ci.owned = [...ci.owned, n];
                    store.setCharInfo(c, ci);
                  }
                }
                store.setProg(c, row.s, p => { p.done = true; });
              }
              if (EL && store.appendClientEvent) {
                store.appendClientEvent(EL.createStepConfirmEvent(c, w, row, {
                  ...evOpts,
                  chance: vEx && vEx.ch != null ? vEx.ch : undefined,
                  examPassed: vEx && vEx.pass != null ? vEx.pass : undefined,
                }));
              }
            }
          }
        } else if (pc && pc.kind === "toggle-done") {
          const c = chars.find(x => U.slug(x) === pc.slug);
          const s = c && c.steps.find(x => x.key === pc.key);
          if (c && s) {
            const wBefore = pc.nextChecked ? RL.walk(c, store.state.prog, store.state.info) : null;
            const rowBefore = wBefore ? wBefore.rows.find(r => r.s.key === s.key) : null;
            store.setProg(c, s, p => { p.done = !!pc.nextChecked; });
            if (pc.nextChecked && EL && rowBefore && store.appendClientEvent) {
              const vEx = rowBefore.r.exam ? RL.examVerdict(c, rowBefore.s, store.state.prog) : null;
              store.appendClientEvent(EL.createStepConfirmEvent(c, wBefore, rowBefore, {
                ...evOpts,
                chance: vEx && vEx.ch != null ? vEx.ch : undefined,
                examPassed: vEx && vEx.pass != null ? vEx.pass : undefined,
              }));
            } else if (!pc.nextChecked && store.removeClientEventByStep) {
              store.removeClientEventByStep(c.name, s.key);
            }
          }
        } else if (pc && pc.kind === "reset-step") {
          const c = chars.find(x => U.slug(x) === pc.slug);
          const s = c && c.steps.find(x => x.key === pc.key);
          if (c && s) store.setProg(c, s, p => { p.choice = undefined; });
        } else if (pc && pc.kind === "reset-char") {
          const c = chars.find(x => U.slug(x) === pc.slug);
          if (c) {
            for (const s of (c.steps || [])) {
              store.setProg(c, s, p => { if (p.choice !== undefined) p.choice = undefined; });
            }
          }
        } else if (pc && pc.kind === "rpick-clear") {
          store.clearRoutePick(pc.charName);
          if (store.state.routePickDrafts) delete store.state.routePickDrafts[pc.charName];
        } else if (pc && pc.kind === "rpick-reset") {
          store.resetAllRoutePicks();
          store.state.routePickDrafts = {};
          store.state.copyFeedback = "已重置全部网页选择";
        } else if (pc && pc.kind === "explore-visit") {
          store.setExploreVisited(pc.spotId, !!pc.nextChecked);
        }
        render();
        return;
      }

      // --- 路线规划交互 ---
      if (e.target.closest("[data-rpick-copy]")) {
        const txt = RL.formatRoutePicksExport((DATA.route && DATA.route.routeProposals) || [], store.state.routePicks);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(() => {
            store.state.copyFeedback = "✓ 已复制到剪贴板，可以直接粘贴发给我";
            render();
          }).catch(() => {
            store.state.copyFeedback = "已生成文本（浏览器限制剪贴板权限，请手动复制下方汇总表）";
            render();
          });
        } else {
          store.state.copyFeedback = "已汇总当前选择（请直接查看下方总览表）";
          render();
        }
        return;
      }
      const rpickSave = e.target.closest("[data-rpick-save]");
      if (rpickSave) {
        const charName = rpickSave.dataset.rpickSave;
        const draft = (store.state.routePickDrafts || {})[charName];
        const prop = ((DATA.route && DATA.route.routeProposals) || []).find(p => p.name === charName);
        const curPick = RL.resolveRoutePick(prop, store.state.routePicks);
        if (draft) {
          const optId = draft.optionId !== undefined ? draft.optionId : (curPick.optionId || (prop && prop.defaultPick) || undefined);
          const note = draft.note !== undefined ? draft.note.trim() : undefined;
          store.setRoutePick(charName, optId, note);
          delete store.state.routePickDrafts[charName];
          store.state.copyFeedback = "";
        }
        render();
        return;
      }
      const rpickCancel = e.target.closest("[data-rpick-cancel]");
      if (rpickCancel) {
        const charName = rpickCancel.dataset.rpickCancel;
        if (store.state.routePickDrafts) delete store.state.routePickDrafts[charName];
        render();
        return;
      }
      if (e.target.closest("[data-rpick-reset]")) {
        store.state.pendingConfirm = { kind: "rpick-reset" };
        render();
        return;
      }
      const rpickClr = e.target.closest("[data-rpick-clear]");
      if (rpickClr) {
        store.state.pendingConfirm = { kind: "rpick-clear", charName: rpickClr.dataset.rpickClear };
        render();
        return;
      }
      const longRec = e.target.closest("[data-longrec]");
      if (longRec) {
        e.preventDefault();
        delete store.state.longS[longRec.dataset.longrec];
        render();
        return;
      }
      const longClsBtn = e.target.closest("[data-long-cls]");
      if (longClsBtn) {
        const sl = longClsBtn.dataset.longSlug;
        const cls = longClsBtn.dataset.longCls;
        if (sl) {
          store.state.longClass = { ...(store.state.longClass || {}), [sl]: cls };
          render();
        }
        return;
      }
      const stepTog = e.target.closest("[data-step-toggle]");
      if (stepTog) {
        const tb = stepTog.closest("tbody.step-grp");
        if (tb) {
          const open = tb.classList.toggle("is-open");
          stepTog.setAttribute("aria-expanded", open ? "true" : "false");
          stepTog.textContent = stepTog.textContent.replace(/^[▸▾]/, open ? "▾" : "▸");
          syncPlanMatrixToolbar(tb.closest(".fullwrap"));
          if (stickyCtrl) stickyCtrl.update();
        }
        return;
      }
      const expExamBtn = e.target.closest("[data-expand-exams]");
      if (expExamBtn) {
        const w = expExamBtn.closest(".fullwrap");
        const open = expExamBtn.dataset.expanded !== "1";
        w.querySelectorAll("tbody.step-grp.isx:not(.done)").forEach(tb => {
          tb.classList.toggle("is-open", open);
          const tog = tb.querySelector("[data-step-toggle]");
          if (tog) {
            tog.setAttribute("aria-expanded", open ? "true" : "false");
            tog.textContent = tog.textContent.replace(/^[▸▾]/, open ? "▾" : "▸");
          }
          tb.querySelectorAll("details.exam-pick-fold").forEach(d => { d.open = open; });
        });
        syncPlanMatrixToolbar(w);
        if (stickyCtrl) stickyCtrl.update();
        return;
      }
      const expBtn = e.target.closest("[data-expand-all]");
      if (expBtn) {
        const w = expBtn.closest(".fullwrap");
        const open = expBtn.dataset.expanded !== "1";
        if (open) {
          w.querySelectorAll("tbody.step-grp:not(.done):not(.isx)").forEach(tb => {
            tb.classList.add("is-open");
            const tog = tb.querySelector("[data-step-toggle]");
            if (tog) {
              tog.setAttribute("aria-expanded", "true");
              tog.textContent = tog.textContent.replace(/^[▸▾]/, "▾");
            }
          });
          w.querySelectorAll("tbody.step-grp details.exam-pick-fold, tbody.step-grp details.early-exam-fold").forEach(d => { d.open = false; });
        } else {
          w.querySelectorAll("tbody.step-grp:not(.done)").forEach(tb => {
            tb.classList.remove("is-open");
            const tog = tb.querySelector("[data-step-toggle]");
            if (tog) {
              tog.setAttribute("aria-expanded", "false");
              tog.textContent = tog.textContent.replace(/^[▸▾]/, "▸");
            }
          });
          w.querySelectorAll("tbody.step-grp:not(.done) details").forEach(d => { d.open = false; });
        }
        syncPlanMatrixToolbar(w);
        if (stickyCtrl) stickyCtrl.update();
        return;
      }
      const planSecBtn = e.target.closest("[data-plan-sec]");
      if (planSecBtn) {
        store.state.planSection = planSecBtn.dataset.planSec || "steps";
        if (planSecBtn.dataset.planSlug) store.setFocus(planSecBtn.dataset.planSlug);
        render();
        const bar = document.querySelector("#view .plan-sec-bar");
        if (bar && bar.getBoundingClientRect().top < 0) {
          bar.scrollIntoView({ behavior: "instant", block: "start" });
        }
        if (stickyCtrl) stickyCtrl.syncNow();
        return;
      }
      const g = e.target.closest("[data-go]");
      if (g) {
        store.setFocus(g.dataset.go);
        if (store.state.view === "plan" && store.state.planSection === "overview") {
          store.state.planSection = "steps";
        }
        if (g.getAttribute("href") === "#" + store.state.view) {
          e.preventDefault();
          render();
        }
        return;
      }

      const chars = (DATA.route && DATA.route.chars) || [];
      const stgSwitch = e.target.closest("[data-stage-switch]");
      if (stgSwitch) {
        e.preventDefault();
        store.state.pendingConfirm = {
          kind: "switch-class",
          slug: stgSwitch.dataset.switchSlug,
          toCls: stgSwitch.dataset.switchCls,
          lv: stgSwitch.dataset.switchLv ? Number(stgSwitch.dataset.switchLv) : null,
          label: stgSwitch.dataset.switchLabel || "",
          scope: stgSwitch.dataset.switchScope || "overview",
        };
        render();
        return;
      }
      const stgDone = e.target.closest("[data-stage-done]");
      if (stgDone) {
        e.preventDefault();
        store.state.pendingConfirm = {
          kind: "done-step",
          slug: stgDone.dataset.doneSlug,
          key: stgDone.dataset.doneKey,
          label: stgDone.dataset.doneLabel || "",
          scope: stgDone.dataset.doneScope || "overview",
        };
        render();
        return;
      }
      const stgRstChar = e.target.closest("[data-stage-reset-char]");
      if (stgRstChar) {
        e.preventDefault();
        store.state.pendingConfirm = {
          kind: "reset-char",
          slug: stgRstChar.dataset.stageResetChar,
          scope: stgRstChar.dataset.resetScope || "alert",
        };
        render();
        return;
      }
      const rstStep = e.target.closest("[data-reset-step]");
      if (rstStep) {
        e.preventDefault();
        store.state.pendingConfirm = {
          kind: "reset-step",
          slug: rstStep.closest("[data-slug]").dataset.slug,
          key: rstStep.closest("[data-key]").dataset.key,
        };
        render();
        return;
      }
      const rstChar = e.target.closest("[data-reset-char-steps]");
      if (rstChar) {
        e.preventDefault();
        store.state.pendingConfirm = {
          kind: "reset-char",
          slug: rstChar.closest("[data-slug]").dataset.slug,
          scope: "plan",
        };
        render();
        return;
      }
      const stateSave = e.target.closest("[data-state-save]");
      if (stateSave) {
        e.preventDefault();
        const slug = stateSave.dataset.stateSave;
        const form = stateSave.closest("[data-state-form]");
        const c = chars.find(x => U.slug(x) === slug);
        if (c && form) {
          const prevCiRaw = RL.charInfo(c, store.state.info);
          const prevCi = { ...prevCiRaw, owned: [...(prevCiRaw.owned || [])], skills: { ...(prevCiRaw.skills || {}) } };
          const ci = RL.charInfo(c, store.state.info);
          const lvEl = form.querySelector('[data-sf="level"]');
          const lvVal = lvEl ? parseInt(lvEl.value, 10) : NaN;
          if (lvVal > 0) ci.level = lvVal;
          ci.owned = [...form.querySelectorAll('[data-sf="owned"]:checked')].map(x => x.value);
          const curClsEl = form.querySelector('[data-sf="curClass"]');
          if (curClsEl && curClsEl.value) {
            ci.curClass = curClsEl.value;
            ci.curClassLv = ci.level ?? c.level;
            if (!ci.owned.includes(ci.curClass)) ci.owned.push(ci.curClass);
          }
          const skills = { ...ci.skills };
          form.querySelectorAll('[data-sf="skill"]').forEach(sel => {
            if (sel.value) skills[sel.dataset.k] = sel.value;
            else delete skills[sel.dataset.k];
          });
          ci.skills = skills;
          store.setCharInfo(c, ci);
          const EL = root.FE && root.FE.eventLogLogic;
          if (EL && store.appendClientEvent) {
            store.appendClientEvent(EL.createCharStateEvent(c, prevCi, ci, {
              profileId: store.state.activeProfileId || "default",
              shotKey: getVersionMeta().shotKey || "",
              existingClientEvents: store.state.clientEvents || [],
            }));
          }
          render();
        }
        return;
      }
      if (e.target.closest("[data-state-cancel]")) {
        e.preventDefault();
        render();
        return;
      }
      const chSave = e.target.closest("[data-chance-save]");
      if (chSave) {
        e.preventDefault();
        const box = chSave.closest(".exambox");
        const inp = box && box.querySelector('input[data-f="chance-draft"]');
        const c = chars.find(x => U.slug(x) === chSave.closest("[data-slug]").dataset.slug);
        const s = c && c.steps.find(x => x.key === chSave.closest("[data-key]").dataset.key);
        if (c && s && inp) {
          const v = parseFloat(inp.value);
          store.setProg(c, s, p => { p.chance = v >= 0 && v <= 100 ? v : undefined; });
          render();
        }
        return;
      }
      const chClear = e.target.closest("[data-chance-clear]");
      if (chClear) {
        e.preventDefault();
        const c = chars.find(x => U.slug(x) === chClear.closest("[data-slug]").dataset.slug);
        const s = c && c.steps.find(x => x.key === chClear.closest("[data-key]").dataset.key);
        if (c && s) {
          store.setProg(c, s, p => { p.chance = undefined; });
          render();
        }
        return;
      }
      const ap = e.target.closest("[data-apply]");
      if (ap) {
        const c = chars.find(x => U.slug(x) === ap.closest("[data-slug]").dataset.slug);
        const s = c.steps.find(x => x.key === ap.closest("[data-key]").dataset.key);
        const v = ap.dataset.val;
        if (v != null) store.setProg(c, s, p => { p.choice = v === RL.recOf(s) ? undefined : v; });
        render();
        return;
      }
      const apCancel = e.target.closest("[data-apply-cancel]");
      if (apCancel) {
        e.preventDefault();
        const box = apCancel.closest("[data-key]");
        if (box) {
          const curVal = apCancel.dataset.cur;
          for (const inp of box.querySelectorAll('input[type="radio"][data-f="pick"]')) {
            inp.checked = (curVal != null && inp.value === curVal);
          }
          for (const tr of box.querySelectorAll("tr.is-picked")) tr.classList.remove("is-picked");
          for (const bar of box.querySelectorAll("[data-apply-bar]")) bar.style.display = "none";
          for (const btn of box.querySelectorAll("[data-apply]")) {
            if (!btn.closest("[data-apply-bar]")) btn.style.display = "none";
          }
        }
        return;
      }
      const pickRow = e.target.closest("tr.mx-ex-row, tr.step-alt");
      if (pickRow && !e.target.closest("a, button, input, label, summary")) {
        const rad = pickRow.querySelector('input[type="radio"][data-f="pick"]');
        if (rad && !rad.checked) {
          rad.checked = true;
          rad.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return;
      }
      const eeStage = e.target.closest("[data-early-exam-stage]");
      if (eeStage) {
        e.preventDefault();
        const fold = eeStage.closest(".early-exam-fold");
        const box = fold && fold.querySelector("[data-early-confirm-box]");
        if (box) {
          const desc = eeStage.dataset.earlyDesc || "";
          box.innerHTML = `<div class="early-confirm-desc"><b>请确认以下 2 步联动修改：</b>${U.esc(desc)}</div>
            <div class="early-confirm-acts">
              <button type="button" class="btn pri" data-early-exam-apply data-early-exam-key="${U.esc(eeStage.dataset.earlyExamKey)}" data-early-exam-cls="${U.esc(eeStage.dataset.earlyExamCls)}" data-use-key="${U.esc(eeStage.dataset.useKey)}">确认同时修改这 2 步</button>
              <button type="button" class="btn ghost" data-early-exam-cancel>取消</button>
            </div>`;
          box.style.display = "";
        }
        return;
      }
      const eeCancel = e.target.closest("[data-early-exam-cancel]");
      if (eeCancel) {
        e.preventDefault();
        const box = eeCancel.closest("[data-early-confirm-box]");
        if (box) { box.style.display = "none"; box.innerHTML = ""; }
        return;
      }
      const ee = e.target.closest("[data-early-exam-apply]");
      if (ee) {
        const c = chars.find(x => U.slug(x) === ee.closest("[data-slug]").dataset.slug);
        const sEarly = c && c.steps.find(x => x.key === ee.dataset.earlyExamKey);
        const sUse = c && c.steps.find(x => x.key === ee.dataset.useKey);
        const cls = ee.dataset.earlyExamCls;
        if (c && sEarly && sUse && cls) {
          store.setProg(c, sEarly, p => { p.choice = (sEarly.exam && sEarly.cls === cls) ? undefined : ("exam:" + cls); });
          store.setProg(c, sUse, p => { p.choice = cls === RL.recOf(sUse) ? undefined : cls; });
          render();
        }
        return;
      }
      const decBtn = e.target.closest("[data-dec]");
      if (decBtn) {
        const c = chars.find(x => U.slug(x) === decBtn.closest("[data-slug]").dataset.slug);
        const s = c.steps.find(x => x.key === decBtn.closest("[data-key]").dataset.key);
        const v = decBtn.dataset.val;
        store.setProg(c, s, p => {
          if (decBtn.dataset.dec === "ok" && v != null) p.choice = v === RL.recOf(s) ? undefined : v;
          p.ok = decBtn.dataset.dec === "ok" ? true : undefined;
        });
        render();
        return;
      }
    });

    // 表单变更事件委托
    viewEl.addEventListener("change", e => {
      if (store.state.view === "stargaze" && sgCtrl && sgCtrl.handleChange(e)) return;
      if (e.target.matches("[data-sf]")) {
        const form = e.target.closest("[data-state-form]");
        if (form) {
          const saveBtn = form.querySelector("[data-state-save]");
          const cancelBtn = form.querySelector("[data-state-cancel]");
          const hint = form.querySelector("[data-state-hint]");
          if (saveBtn) saveBtn.disabled = false;
          if (cancelBtn) cancelBtn.style.display = "";
          if (hint) { hint.textContent = "⚠️ 有未保存的改动，请点击确认键保存"; hint.className = "changed"; }
        }
        return;
      }
      if (e.target.matches("[data-sk-disc]")) {
        clearEntityFocusFor("skills");
        store.state.skillsDiscipline = e.target.value;
        store.state.skillsShowAll = false;
        render();
        return;
      }
      if (e.target.matches("[data-ch-hide-univ]")) {
        store.state.charsHideUniversal = !!e.target.checked;
        render();
        return;
      }
      if (e.target.matches("[data-sk-rec]")) {
        clearEntityFocusFor("skills");
        store.state.skillsOnlyRecruited = e.target.checked;
        store.state.skillsShowAll = false;
        render();
        return;
      }
      if (e.target.matches("[data-sk-ut]")) {
        clearEntityFocusFor("skills");
        const ut = e.target.dataset.skUt;
        const cur = new Set(store.state.skillsUnitTypes || []);
        if (e.target.checked) cur.add(ut);
        else cur.delete(ut);
        store.state.skillsUnitTypes = [...cur];
        store.state.skillsShowAll = false;
        render();
        return;
      }
      if (e.target.matches("[data-item-eff]")) {
        clearEntityFocusFor("items");
        const key = e.target.dataset.itemEff;
        const cur = new Set(store.state.itemsEffFilters || []);
        if (e.target.checked) cur.add(key);
        else cur.delete(key);
        store.state.itemsEffFilters = [...cur];
        render();
        return;
      }
      if (e.target.matches("[data-item-eff-super]")) {
        clearEntityFocusFor("items");
        store.state.itemsEffSuperOnly = Boolean(e.target.checked);
        render();
        return;
      }
      if (e.target.matches("[data-item-hide-done]")) {
        clearEntityFocusFor("items");
        store.state.itemsHideDone = Boolean(e.target.checked);
        render();
        return;
      }
      if (e.target.matches("[data-exp-prio]")) {
        const pr = e.target.dataset.expPrio;
        const cur = new Set(store.state.explorePriorities || []);
        if (e.target.checked) cur.add(pr);
        else cur.delete(pr);
        store.state.explorePriorities = [...cur];
        store.state.exploreFeedback = "";
        render();
        return;
      }
      if (e.target.matches("[data-exp-type]")) {
        const tp = e.target.dataset.expType;
        const cur = new Set(store.state.exploreTypes || []);
        if (e.target.checked) cur.add(tp);
        else cur.delete(tp);
        store.state.exploreTypes = [...cur];
        store.state.exploreFeedback = "";
        render();
        return;
      }
      if (e.target.matches("[data-exp-opt]")) {
        const opt = e.target.dataset.expOpt;
        if (opt === "labels") store.state.exploreShowLabels = e.target.checked;
        else if (opt === "stations") store.state.exploreShowStations = e.target.checked;
        else if (opt === "arrows") store.state.exploreShowArrows = e.target.checked;
        else if (opt === "hideVisited") store.state.exploreHideVisited = e.target.checked;
        else if (opt === "onlyBarterLack") store.state.exploreOnlyBarterLack = e.target.checked;
        else if (opt === "onlyArchives") store.state.exploreOnlyArchives = e.target.checked;
        render();
        return;
      }
      if (e.target.matches("[data-exp-visit]")) {
        store.state.pendingConfirm = {
          kind: "explore-visit",
          spotId: e.target.dataset.expVisit,
          nextChecked: e.target.checked,
          scope: e.target.dataset.visitScope || "table",
        };
        render();
        return;
      }
      if (e.target.matches("[data-chp-opt]")) {
        const opt = e.target.dataset.chpOpt;
        if (opt === "routes") store.state.chapterShowRoutes = e.target.checked;
        else if (opt === "labels") store.state.chapterShowLabels = e.target.checked;
        else if (opt === "stations") store.state.chapterShowStations = e.target.checked;
        else if (opt === "hideDone") store.state.chapterHideDone = e.target.checked;
        render();
        return;
      }
      if (e.target.matches("[data-chp-done]")) {
        store.setChapterDone(e.target.dataset.chpDone, e.target.checked, e.target.dataset.chpDefault === "1");
        render();
        return;
      }
      if (e.target.matches("[data-q-done]")) {
        store.setQuestDone(e.target.dataset.qDone, e.target.checked, e.target.dataset.qDefault === "1");
        render();
        return;
      }
      if (e.target.matches("[data-aff-pf]")) {
        store.state.affinityOnlyPerfect = e.target.checked;
        render();
        return;
      }
      if (e.target.matches("[data-cls-skill]")) {
        clearEntityFocusFor("classes");
        const sk = e.target.dataset.clsSkill;
        const cur = new Set(store.state.classesSkills || []);
        if (e.target.checked) cur.add(sk);
        else cur.delete(sk);
        store.state.classesSkills = [...cur];
        render();
        return;
      }
      if (e.target.matches("[data-cls-stat]")) {
        clearEntityFocusFor("classes");
        const st = e.target.dataset.clsStat;
        const cur = new Set(store.state.classesStats || []);
        if (e.target.checked) cur.add(st);
        else cur.delete(st);
        store.state.classesStats = [...cur];
        render();
        return;
      }
      if (e.target.matches("[data-cls-mount]")) {
        store.state.classesMountId = e.target.value;
        render();
        return;
      }
      if (e.target.matches("[data-cls-bond]")) {
        store.state.classesMountBond = Number(e.target.value) || 1;
        render();
        return;
      }
      if (e.target.matches("[data-rpick]")) {
        const charName = e.target.dataset.rpick;
        const prev = (store.state.routePickDrafts && store.state.routePickDrafts[charName]) || {};
        store.state.routePickDrafts = {
          ...(store.state.routePickDrafts || {}),
          [charName]: {
            optionId: e.target.value,
            note: prev.note,
          },
        };
        store.state.copyFeedback = "";
        render();
        return;
      }
      if (e.target.matches("[data-rpick-note]")) {
        return;
      }
      const rng = e.target.closest("input[data-long]");
      if (rng) {
        store.state.longS[rng.dataset.long] = +rng.value;
        render();
        return;
      }
      const longSel = e.target.closest("select[data-long-cls-sel]");
      if (longSel) {
        const sl = longSel.dataset.longClsSel;
        if (sl) {
          store.state.longClass = { ...(store.state.longClass || {}), [sl]: longSel.value };
          render();
        }
        return;
      }
      const auSel = e.target.closest("select[data-au-cls-sel]");
      if (auSel) {
        const sl = auSel.dataset.auClsSel;
        if (sl) {
          store.state.auditClass = { ...(store.state.auditClass || {}), [sl]: auSel.value };
          render();
        }
        return;
      }
      const t = e.target, f = t.dataset.f;
      if (!f || f === "chance-draft") return;
      if (f === "pick") {
        const box = t.closest("[data-key]");
        if (!box) return;
        const applyBtns = [...box.querySelectorAll("[data-apply]")];
        const applyBars = [...box.querySelectorAll("[data-apply-bar]")];
        const decBtn = !applyBtns.length ? box.querySelector('[data-dec="ok"]') : null;
        if (!applyBtns.length && !decBtn) return;
        const lab = t.closest("label"), need = t.dataset.need === "1";
        const explicitLabel = t.dataset.pickLabel;
        const ocEl = lab && lab.querySelector(".oc");
        const what = explicitLabel
          ? explicitLabel
          : (RL.isExamChoice(t.value)
              ? (ocEl ? ocEl.textContent.trim() : (RL.examChoiceCls(t.value) ? `考试（到 ${RL.examChoiceCls(t.value)}）` : "跳过"))
              : `用 ${t.value} 升级${need ? `（要先考试到 ${t.value}）` : ""}`);
        for (const tr of box.querySelectorAll("tr.is-picked")) tr.classList.remove("is-picked");
        if (applyBtns.length) {
          const curVal = applyBtns[0].dataset.cur;
          const same = t.value === curVal;
          for (const btn of applyBtns) {
            btn.dataset.val = t.value;
            if (same) {
              if (!btn.closest("[data-apply-bar]")) btn.style.display = "none";
            } else {
              btn.style.display = "";
              btn.textContent = `✓ 确认：${btn.dataset.lv} 改成${what}`;
            }
          }
          for (const bar of applyBars) {
            bar.style.display = same ? "none" : "";
          }
          if (!same) {
            const pickedTr = t.closest("tr.mx-ex-row, tr.step-alt");
            if (pickedTr) pickedTr.classList.add("is-picked");
          }
        } else if (decBtn) {
          decBtn.dataset.val = t.value;
          decBtn.textContent = `确认：${what}`;
        }
        return;
      }
      if (f === "done") {
        const card = t.closest("[data-slug]");
        const keyEl = t.closest("[data-key]");
        if (card && keyEl) {
          store.state.pendingConfirm = {
            kind: "toggle-done",
            slug: card.dataset.slug,
            key: keyEl.dataset.key,
            nextChecked: t.checked,
          };
          render();
        }
        return;
      }
    });

    const syncBtn = document.getElementById("syncBtn");
    if (syncBtn) {
      syncBtn.addEventListener("click", () => store.syncSheet(DATA.route, syncBtn, setSyncStatus));
    }
  }

  async function jumpToSyncItem(jump) {
    if (!jump || !jump.view) return;
    const targetView = ALL_VIEWS.includes(jump.view) ? jump.view : "next";
    await ensureModules(requiredModulesForView(targetView));

    if (jump.slug && (targetView === "plan" || targetView === "next")) {
      store.setFocus(jump.slug);
    }
    if (targetView === "explore" && jump.spotId) {
      store.state.exploreHideVisited = false;
      store.state.explorePriorities = ["P0", "P1", "P2"];
      store.state.exploreTypes = ["矿石", "道具", "鱼", "蔬菜"];
      store.state.exploreOnlyBarterLack = false;
      store.state.exploreOnlyArchives = false;
      store.state.exploreQuery = "";
      store.state.exploreSelectedId = jump.spotId;
    } else if (targetView === "chapter") {
      store.state.chapterHideDone = false;
      store.state.chapterTrip = "all";
      store.state.chapterPhase = "all";
      store.state.chapterKind = "all";
      store.state.chapterQuery = "";
      if (jump.nodeId) store.state.chapterSelectedId = jump.nodeId;
    } else if (targetView === "quests") {
      store.state.questScope = "all";
      store.state.questStatus = "all";
      store.state.questFilter = "all";
      store.state.questQuery = jump.questName || "";
    }

    store.state.view = targetView;
    const nextHash = "#" + targetView;
    if (location.hash !== nextHash) {
      history.replaceState(null, "", nextHash);
    }
    render();

    if (targetView === "stargaze" && jump.charName && sgCtrl && sgCtrl.selectPreset) {
      sgCtrl.selectPreset(jump.charName);
    }

    const escSel = v => (window.CSS && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/"/g, '\\"'));
    let hit = null;
    if (jump.slug && jump.stepKey) {
      const card = document.querySelector(`#view [data-slug="${escSel(jump.slug)}"]`);
      const det = card && (card.tagName === "DETAILS" ? card : card.querySelector("details.cbody"));
      if (det && !det.open) {
        det.open = true;
        if (root.FE.views && root.FE.views.hydrateLazyIn) root.FE.views.hydrateLazyIn(card);
      }
      hit = document.querySelector(`#view [data-slug="${escSel(jump.slug)}"] [data-key="${escSel(jump.stepKey)}"]`) || card;
    } else if (jump.slug) {
      hit = document.querySelector(`#view [data-slug="${escSel(jump.slug)}"]`);
    } else if (jump.spotId) {
      hit = document.querySelector(`#view tr[data-exp-row="${escSel(jump.spotId)}"]`) || document.getElementById("expCanvasWrap");
    } else if (jump.chapterKey) {
      hit = document.querySelector(`#view [data-chp-done="${escSel(jump.chapterKey)}"]`)?.closest("tr,li,.chp-wk-card,.card")
        || (jump.nodeId ? document.querySelector(`#view tr[data-chp-row="${escSel(jump.nodeId)}"]`) : null);
    } else if (jump.questId) {
      hit = document.querySelector(`#view [data-q-done="${escSel(jump.questId)}"]`)?.closest("tr,li,.card");
    } else if (jump.charName && targetView === "mine") {
      hit = document.querySelector(`#view [data-rpick="${escSel(jump.charName)}"]`)?.closest(".card,section,tr");
    } else if (jump.anchorId) {
      hit = document.getElementById(jump.anchorId);
    }

    if (hit) {
      hit.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      hit.classList.add("sync-jump-flash");
      setTimeout(() => hit.classList.remove("sync-jump-flash"), 2000);
    } else {
      scrollTo(0, 0);
    }
  }

  async function boot() {
    perfMark("bootStart");
    bindEvents();
    stickyCtrl = root.FE && root.FE.ui && root.FE.ui.stickyTable
      ? root.FE.ui.stickyTable.init({ getViewRoot: () => document.getElementById("view") })
      : null;
    offlineCtrl = root.FE && root.FE.ui && root.FE.ui.offline
      ? root.FE.ui.offline.init({
          getManifest: () => MANIFEST,
          getChangelog: () => DATA.changelog,
          refreshRemoteMeta,
          onModulesUpdated: hotReloadUpdatedModules,
          onVersionUiSync: updateFooterMeta,
          onJumpToSyncItem: jumpToSyncItem,
          onStateChange: () => {
            if (store.state.view === "changelog") render();
          },
          getSyncContext: () => ({
            state: store.state,
            routeData: DATA.route,
            exploreData: DATA.explore,
            store,
            getVersionMeta,
          }),
          deferRegister: true,
        })
      : null;
    try {
      const initParsed = LL.parseRouteHash(location.hash, ALL_VIEWS, "next");
      store.loadLocal();
      if (store.initMultiTabSync) store.initMultiTabSync();
      await loadModuleData(initParsed.view);
      if (pendingDedupRouteLoad) await pendingDedupRouteLoad;
      const hasActiveSwController = Boolean(
        typeof navigator !== "undefined" &&
        navigator.serviceWorker &&
        navigator.serviceWorker.controller
      );
      // 若页面正由活跃 Service Worker 控场，待 register() -> pollWorkerStatus() 拿到真实控场 SW 版本与最新增量缓存摘要后再 reconcile，
      // 彻底杜绝旧 SW 控场时提前把 lastSeen 写成远端新版或丢失增量缓存摘要
      if (!hasActiveSwController && offlineCtrl && offlineCtrl.reconcileVersionNotice) {
        offlineCtrl.reconcileVersionNotice();
      }
      if (offlineCtrl) offlineCtrl.render();
      reconcileRouteSnapshotOnce();
      await setViewFromHash({ skipEnsure: true });
      perfMark("bootDone");
      await store.initSync({ skipLocalRender: true });
      if (DATA.route && store.state.db) {
        const shotKey = (DATA.route.rulesMeta && DATA.route.rulesMeta.shotKey) || "";
        if (store.reconcileSnapshot(DATA.route.chars || [], shotKey)) {
          render();
        }
      }
      setTimeout(() => {
        prefetchRemainingModules();
      }, 20);
    } catch (err) {
      setStatus("加载失败", "warn");
      document.getElementById("view").innerHTML = `<section class="alerts"><h2>数据加载失败</h2><p class="txt">${U.esc(err && err.message ? err.message : String(err))}</p></section>`;
    } finally {
      if (offlineCtrl) offlineCtrl.register();
    }
  }

  boot();
})(window);
