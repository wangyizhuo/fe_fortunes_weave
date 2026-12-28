/* 离线访问、PWA 安装、版本变化提示与离线记录同步中心 UI 控制器 */
(function (root) {
  const U = root.FE.utils;
  const OL = root.FE.offlineLogic;

  const VER_SEEN_KEY = "fe-fw-last-seen-version";
  const VER_PENDING_KEY = "fe-fw-pending-update";
  const VER_HISTORY_KEY = "fe-fw-update-history";

  function init(opts) {
    const o = opts || {};
    const getManifest = typeof o.getManifest === "function" ? o.getManifest : () => null;
    const getChangelog = typeof o.getChangelog === "function" ? o.getChangelog : () => null;
    const refreshRemoteMeta = typeof o.refreshRemoteMeta === "function" ? o.refreshRemoteMeta : async () => null;
    const onStateChange = typeof o.onStateChange === "function" ? o.onStateChange : () => {};
    const onVersionUiSync = typeof o.onVersionUiSync === "function" ? o.onVersionUiSync : () => {};
    const onJumpToSyncItem = typeof o.onJumpToSyncItem === "function" ? o.onJumpToSyncItem : () => {};
    const onModulesUpdated = typeof o.onModulesUpdated === "function" ? o.onModulesUpdated : async () => {};
    const getSyncContext = typeof o.getSyncContext === "function" ? o.getSyncContext : () => null;
    const btn = document.getElementById("offlineBtn");
    const labelEl = document.getElementById("offlineLabel");
    const versionBtn = document.getElementById("versionBtn");
    const updateBanner = document.getElementById("updateBanner");
    const updateBtn = document.getElementById("offlineUpdateBtn");
    const installHeaderBtn = document.getElementById("installAppBtn");
    const panel = document.getElementById("offlinePanel");
    if (!btn || !labelEl || !panel) return null;

    const getCL = () => root.FE && root.FE.changelogLogic;

    const swSupported =
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      OL.shouldRegisterServiceWorker(location);

    const st = {
      supported: swSupported,
      protocol: location.protocol,
      online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
      cacheReady: false,
      cachedCount: 0,
      totalCount: 0,
      hasUpdate: false,
      waitingVersion: "",
      refreshing: false,
      version: "",
      swScriptVersion: "",
      cacheVersion: "",
      builtAt: "",
      lastSync: null,
      storageUsage: null,
      feedback: "",
      syncFeedback: "",
      syncFeedbackWarn: false,
      confirmRevertId: "",
      confirmClearAll: false,
      profileAddOpen: false,
      profileNameDraft: "",
      importOpen: false,
      importDraft: "",
      previewOpen: false,
      error: "",
      panelOpen: false,
      deferredPrompt: null,
      registration: null,
      reloading: false,
      switchingUpdate: false,
      lastNotice: null,
      bannerDismissed: false,
      versionReconciled: false,
    };

    function safeGetLS(key) {
      try {
        return localStorage.getItem(key);
      } catch (_) {
        return null;
      }
    }

    function safeSetLS(key, val) {
      try {
        localStorage.setItem(key, val);
      } catch (_) {}
    }

    function safeRemoveLS(key) {
      try {
        localStorage.removeItem(key);
      } catch (_) {}
    }

    function readLastSeen() {
      const raw = safeGetLS(VER_SEEN_KEY);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            version: String(parsed.version || ""),
            swVersion: String(parsed.swVersion || ""),
            builtAt: String(parsed.builtAt || ""),
          };
        }
      } catch (_) {}
      return { version: String(raw).trim(), swVersion: "", builtAt: "" };
    }

    function writeLastSeen(version, swVersion, builtAt) {
      if (!version && !swVersion) return;
      safeSetLS(
        VER_SEEN_KEY,
        JSON.stringify({
          version: String(version || ""),
          swVersion: String(swVersion || ""),
          builtAt: String(builtAt || ""),
          at: new Date().toISOString(),
        })
      );
    }

    function readPending() {
      const raw = safeGetLS(VER_PENDING_KEY);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch (_) {
        return null;
      }
    }

    function writePending(obj) {
      safeSetLS(VER_PENDING_KEY, JSON.stringify(obj));
    }

    function clearPending() {
      safeRemoveLS(VER_PENDING_KEY);
    }

    function readHistory() {
      const raw = safeGetLS(VER_HISTORY_KEY);
      if (!raw) return [];
      try {
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr : [];
      } catch (_) {
        return [];
      }
    }

    function recordHistory(diff, trigger, latestTitleFallback) {
      const CL = getCL();
      if (!CL || !diff) return readHistory();
      const prev = readHistory();
      const next = CL.appendVersionHistory(
        prev,
        {
          at: new Date().toISOString(),
          trigger,
          status: diff.status,
          fromRaw: diff.fromRaw || diff.fromShort || "",
          toRaw: diff.toRaw || diff.toShort || "",
          fromShort: diff.fromShort || "",
          toShort: diff.toShort || "",
          count: diff.count || 0,
          latestTitle: (diff.latestEntry && diff.latestEntry.title) || latestTitleFallback || "",
          entryVersions: (diff.entries || []).map(e => e.version).filter(Boolean),
        },
        24
      );
      safeSetLS(VER_HISTORY_KEY, JSON.stringify(next));
      return next;
    }

    function getChangelogEntries() {
      const ch = getChangelog();
      if (ch && Array.isArray(ch.entries) && ch.entries.length) return ch.entries;
      const m = getManifest();
      if (m && Array.isArray(m.recentChangelog) && m.recentChangelog.length) return m.recentChangelog;
      return [];
    }

    function getDisplayVersionState() {
      const CL = getCL();
      const m = getManifest();
      const ch = getChangelog();
      if (CL && CL.resolveVersionDisplayState) {
        return CL.resolveVersionDisplayState({
          manifestVersion: (m && m.version) || "",
          changelogVersion: (ch && ch.currentVersion) || "",
          swVersion: st.version || "",
          swScriptVersion: st.swScriptVersion || "",
          waitingVersion: st.waitingVersion || "",
          hasUpdate: st.hasUpdate,
        });
      }
      const raw = (m && m.version) || (ch && ch.currentVersion) || st.version || "";
      const norm = CL ? (CL.normalizeVersionId(raw) || raw) : raw;
      return {
        currentShort: norm,
        currentLabel: norm ? `v${norm}` : "v—",
        waitingShort: st.waitingVersion || "",
        waitingLabel: st.waitingVersion ? `v${st.waitingVersion}` : "",
        hasPendingSwitch: Boolean(st.hasUpdate),
        isRunningOlderThanRemote: false,
        latestKnownShort: norm,
        buildDisplay: st.version || (norm ? `v${norm}` : "v—"),
        buildSuffix: "",
        pendingFromVersion: norm,
        pendingFromSwVersion: st.swScriptVersion || st.version || "",
      };
    }

    function getCurrentShortVersion() {
      return getDisplayVersionState().currentShort;
    }

    function renderVersionPill() {
      if (!versionBtn) return;
      const m = getManifest();
      const vs = getDisplayVersionState();
      const lbl = vs.currentLabel || "v—";
      const latestTitle = (m && m.latestTitle) || "";
      const hasAlert = Boolean(st.hasUpdate || (st.lastNotice && !st.bannerDismissed));
      versionBtn.textContent = st.hasUpdate ? `${lbl} · 新版` : lbl;
      versionBtn.classList.toggle("has-new", hasAlert);
      versionBtn.title = st.hasUpdate && vs.waitingLabel
        ? `当前运行 ${lbl} · 已有新版 ${vs.waitingLabel} 待切换 · 点击查看更新日志`
        : (latestTitle
          ? `当前版本 ${lbl}（${latestTitle}）· 点击查看完整更新日志`
          : `当前版本 ${lbl} · 点击查看完整更新日志`);
    }

    let autoSyncedRemoteVer = "";
    let lastVisibilityUpdateAt = 0;

    function renderUpdateBanner() {
      if (!updateBanner) return;
      const CL = getCL();
      const notice = st.lastNotice;
      if (!notice || !notice.diff || st.bannerDismissed || !CL) {
        updateBanner.hidden = true;
        updateBanner.innerHTML = "";
        return;
      }
      const m = getManifest();
      const diff = notice.diff;
      const headline = CL.formatUpdateHeadline(diff, m);
      const items = (diff.entries || []).slice(0, 5);
      const extraCount = Math.max(0, (diff.entries || []).length - items.length);
      const syncSumTxt = (notice.cacheSync && notice.cacheSync.summaryText) || (st.lastSync && st.lastSync.summaryText) || "";
      const cacheNoteHtml = syncSumTxt
        ? `<p class="upd-banner-cache">📦 <b>缓存同步：</b>${U.esc(syncSumTxt)}</p>`
        : "";
      const planDiffRes = CL.collectDiffPlanChanges
        ? CL.collectDiffPlanChanges(diff.entries, 5)
        : null;
      const planDiffs = planDiffRes && Array.isArray(planDiffRes.items)
        ? planDiffRes.items.filter(p => p && p.kind !== "snapshot")
        : [];
      const planDiffHtml = planDiffs.length
        ? `<div class="upd-banner-plans" data-upd-plans="1">📊 <b>本次规划与建议变化：</b><ul>${planDiffs.map(p => `<li>${p.char ? `<a href="${U.esc(p.targetHash || "#plan")}" class="chg-plan-char">${U.esc(p.char)}</a>：` : ""}<b>${U.esc(p.summary || "")}</b>${p.detail ? ` <span class="hint">（${U.esc(p.detail)}）</span>` : ""}</li>`).join("")}</ul></div>`
        : "";
      const listHtml = items.length
        ? `<ul class="upd-banner-list">${items.map(e => `<li><code>${U.esc(CL.formatVersionLabel(e.version))}</code> <span class="hint">${U.esc(e.date || "")}</span> <span class="cat-pill">${U.esc(e.category || "更新")}</span> ${U.esc(e.title || "")}</li>`).join("")}${extraCount > 0 || diff.isTruncated ? `<li class="hint">… 更多变化见「查看更新日志」。</li>` : ""}</ul>`
        : "";
      updateBanner.hidden = false;
      updateBanner.innerHTML = `<div class="upd-banner-hd">
          <div class="upd-banner-title">
            <span class="sev ok">版本已更新</span>
            <b>${U.esc(headline)}</b>
            ${notice.triggerLabel ? `<span class="hint">（${U.esc(notice.triggerLabel)}）</span>` : ""}
          </div>
          <div class="upd-banner-acts">
            <a href="#changelog" class="btn pri" data-upd-goto-changelog>📜 查看更新日志</a>
            <button type="button" class="btn ghost" data-upd-dismiss>知道了</button>
          </div>
        </div>
        ${cacheNoteHtml}
        ${planDiffHtml}
        ${listHtml}`;
    }

    function reconcileVersionNotice() {
      if (st.switchingUpdate || st.reloading) return false;
      const CL = getCL();
      if (!CL) return false;
      const m = getManifest();
      const entries = getChangelogEntries();
      const vs = getDisplayVersionState();
      const curShort = vs.currentShort;
      const curSw = st.version || "";
      const curBuiltAt = (vs.isRunningOlderThanRemote && st.builtAt)
        ? st.builtAt
        : ((m && m.builtAt) || st.builtAt || "");
      const latestTitle = (m && m.latestTitle) || (entries[0] && entries[0].title) || "";
      if (!curShort && !curSw) {
        renderVersionPill();
        onVersionUiSync(vs);
        return false;
      }

      const pending = readPending();
      // 若当前仍由旧 SW 控场（远端已有新版或新版 SW 正在等待切换），严禁提前把 lastSeen 覆盖为新版或弹出虚假更新横幅
      if (!pending && (st.hasUpdate || vs.isRunningOlderThanRemote)) {
        const lastSeenGuard = readLastSeen();
        if (!lastSeenGuard || (!lastSeenGuard.version && !lastSeenGuard.swVersion)) {
          writeLastSeen(curShort, curSw, curBuiltAt);
        }
        renderVersionPill();
        onVersionUiSync(vs);
        return false;
      }

      if (pending) {
        clearPending();
        const fromSw = String(pending.fromSwVersion || "");
        const fromVer = String(pending.fromVersion || "");
        const useSw = Boolean(fromSw && curSw && CL.normalizeVersionId(fromSw) === curShort);
        const fromRaw = useSw ? fromSw : (fromVer || fromSw);
        const toRaw = useSw ? curSw : (curShort || curSw);
        const diff = CL.computeVersionDiff(entries, fromRaw, toRaw);
        const trig = pending.trigger || "apply_update";
        st.lastNotice = {
          diff,
          trigger: trig,
          triggerLabel: CL.TRIGGER_LABELS[trig] || "点击「立即切换新版」",
          cacheSync: st.lastSync || null,
          at: new Date().toISOString(),
        };
        st.bannerDismissed = false;
        st.versionReconciled = true;
        recordHistory(diff, trig, latestTitle);
        writeLastSeen(curShort, curSw, curBuiltAt);
        renderVersionPill();
        onVersionUiSync(vs);
        renderUpdateBanner();
        return true;
      }

      const lastSeen = readLastSeen();
      if (!lastSeen || (!lastSeen.version && !lastSeen.swVersion)) {
        writeLastSeen(curShort, curSw, curBuiltAt);
        st.versionReconciled = true;
        renderVersionPill();
        onVersionUiSync(vs);
        return false;
      }

      const prevShort = CL.normalizeVersionId(lastSeen.version || lastSeen.swVersion);
      if (prevShort && curShort && prevShort !== curShort) {
        const diff = CL.computeVersionDiff(entries, lastSeen.version || lastSeen.swVersion, curShort);
        if (diff.status !== "updated") {
          // 兼容旧版浏览器从 Git 短哈希平滑迁移至同一版 SemVer，不弹虚假更新横幅
          writeLastSeen(curShort, curSw, curBuiltAt);
          st.versionReconciled = true;
          renderVersionPill();
          onVersionUiSync(vs);
          return false;
        }
        st.lastNotice = {
          diff,
          trigger: "auto_reload",
          triggerLabel: CL.TRIGGER_LABELS.auto_reload,
          cacheSync: st.lastSync || null,
          at: new Date().toISOString(),
        };
        st.bannerDismissed = false;
        st.versionReconciled = true;
        recordHistory(diff, "auto_reload", latestTitle);
        writeLastSeen(curShort, curSw, curBuiltAt);
        renderVersionPill();
        onVersionUiSync(vs);
        renderUpdateBanner();
        return true;
      }

      if (curSw && lastSeen.swVersion !== curSw) {
        writeLastSeen(curShort, curSw, curBuiltAt);
      }
      st.versionReconciled = true;
      renderVersionPill();
      onVersionUiSync(vs);
      return false;
    }

    function computeSyncSummary() {
      const SL_SYNC = root.FE && root.FE.syncLogic;
      const ctx = getSyncContext();
      if (!SL_SYNC || !ctx || !ctx.state) return null;
      return {
        ctx,
        summary: SL_SYNC.summarizeOfflineChanges(ctx.state, ctx.routeData, ctx.exploreData),
      };
    }

    function sendSwMessage(worker, payload, timeoutMs) {
      return new Promise((resolve, reject) => {
        if (!worker) return reject(new Error("no_worker"));
        const ch = new MessageChannel();
        const timer = setTimeout(() => reject(new Error("sw_timeout")), timeoutMs || 6000);
        ch.port1.onmessage = ev => {
          clearTimeout(timer);
          resolve(ev.data || {});
        };
        try {
          worker.postMessage(payload, [ch.port2]);
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });
    }

    async function refreshStorageEstimate() {
      if (!navigator.storage || typeof navigator.storage.estimate !== "function") return;
      try {
        const est = await navigator.storage.estimate();
        if (est && typeof est.usage === "number") st.storageUsage = est.usage;
      } catch (_) {}
    }

    function getInstallMode() {
      const isStandalone =
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
        window.navigator.standalone === true;
      return OL.detectInstallMode({
        userAgent: navigator.userAgent || "",
        maxTouchPoints: navigator.maxTouchPoints || 0,
        isStandalone,
        hasDeferredPrompt: Boolean(st.deferredPrompt),
        protocol: st.protocol,
      });
    }

    async function triggerInstall() {
      const im = getInstallMode();
      if (im.mode === "prompt" && st.deferredPrompt) {
        const dp = st.deferredPrompt;
        st.deferredPrompt = null;
        try {
          await dp.prompt();
          const choice = await dp.userChoice;
          st.feedback = choice && choice.outcome === "accepted"
            ? "已发起安装，稍后可在桌面 / 主屏幕直接离线打开。"
            : "已取消安装，随时可在浏览器菜单添加到主屏幕。";
        } catch (_) {}
        renderUi();
        return;
      }
      st.panelOpen = true;
      st.feedback = im.guide;
      renderUi();
    }

    function renderSafetyInspector(summary) {
      const items = Array.isArray(summary.pendingItems) ? summary.pendingItems : [];
      if (!items.length) {
        return `<div class="sync-safety-clean" id="syncSafetyPanel" data-sync-safety="clean">
          🛡 <b>安全盘：</b>本机 <b>0</b> 项待同步，已与线上最新快照一致。
        </div>`;
      }

      const rowsHtml = items.map((it, idx) => {
        const isConfirming = st.confirmRevertId === it.id;
        const revUi = isConfirming
          ? `<span class="sync-inline-cfm">
              <button type="button" class="btn pri sync-mini-btn" data-sync-revert-ok="${idx}">✓ 确认撤销</button>
              <button type="button" class="btn ghost sync-mini-btn" data-sync-revert-cancel>取消</button>
            </span>`
          : `<button type="button" class="btn ghost sync-mini-btn" data-sync-revert-ask="${U.esc(it.id)}" title="仅撤销这一项本地改动">↩ 撤销</button>`;
        return `<li class="sync-item-row" data-sync-item="${U.esc(it.id)}">
          <div class="sync-item-main">
            <span class="sync-item-badge">${U.esc(it.badge)}</span>
            <b class="sync-item-title">${U.esc(it.title)}</b>
            <span class="sync-item-det">${U.esc(it.detail)}</span>
          </div>
          <div class="sync-item-acts">
            <button type="button" class="btn sync-mini-btn" data-sync-jump="${idx}" title="跳到该改动所在位置">🎯 定位</button>
            ${revUi}
          </div>
        </li>`;
      }).join("");

      const clearFootHtml = st.confirmClearAll
        ? `<div class="sync-clear-confirm" data-sync-clear-box>
            <p>⚠️ 确认清空全部 <b>${items.length}</b> 项待同步记录并还原为线上快照？（如需备份可先导出 JSON）</p>
            <div class="offline-panel-acts">
              <button type="button" class="btn pri" data-sync-clear-all-ok>✓ 确认安全清空 (${items.length})</button>
              <button type="button" class="btn" data-sync-export-json>💾 先导出备份 JSON</button>
              <button type="button" class="btn ghost" data-sync-clear-all-cancel>取消</button>
            </div>
          </div>`
        : `<div class="sync-safety-foot">
            <span class="hint">点 <b>🎯 定位</b> 跳转高亮；误点可单条 <b>↩ 撤销</b>。</span>
            <button type="button" class="btn ghost sync-danger-btn" data-sync-clear-all-ask>🛡 安全清空全部 (${items.length})</button>
          </div>`;

      return `<div class="sync-safety-box" id="syncSafetyPanel" data-sync-safety="active">
        <div class="sync-safety-hd">
          <b>🛡 待同步明细与安全盘（${items.length} 项）</b>
        </div>
        <ul class="sync-item-list">${rowsHtml}</ul>
        ${clearFootHtml}
      </div>`;
    }

    function renderSyncSection(syncData) {
      if (!syncData) return "";
      const { ctx, summary } = syncData;
      const SL_SYNC = root.FE && root.FE.syncLogic;
      const pills = [];
      if (summary.doneChanges.length) pills.push(`<span class="sync-pill">步骤勾选 <b>${summary.doneChanges.length}</b></span>`);
      if (summary.classOverrides.length) pills.push(`<span class="sync-pill acc">改选职业 <b>${summary.classOverrides.length}</b></span>`);
      if (summary.examChances.length) pills.push(`<span class="sync-pill">实测概率 <b>${summary.examChances.length}</b></span>`);
      if (summary.charInfoEdits.length) pills.push(`<span class="sync-pill">角色状态 <b>${summary.charInfoEdits.length}</b></span>`);
      if (summary.stargazeSaved.length) pills.push(`<span class="sync-pill ok">观星种子 <b>${summary.stargazeSaved.length}</b></span>`);
      if (summary.routePickChanges.length) pills.push(`<span class="sync-pill">方案改选 <b>${summary.routePickChanges.length}</b></span>`);
      if (summary.visitedSpots.length) pills.push(`<span class="sync-pill">探索采集 <b>${summary.visitedSpots.length}</b></span>`);
      if (summary.chapterDoneKeys && summary.chapterDoneKeys.length) pills.push(`<span class="sync-pill">章节清单 <b>${summary.chapterDoneKeys.length}</b></span>`);
      if (summary.questDoneKeys && summary.questDoneKeys.length) pills.push(`<span class="sync-pill">支线任务 <b>${summary.questDoneKeys.length}</b></span>`);
      if (summary.openComments.length) pills.push(`<span class="sync-pill">待处理批注 <b>${summary.openComments.length}</b></span>`);

      const meta = typeof ctx.getVersionMeta === "function" ? ctx.getVersionMeta() : {};
      const previewMd = st.previewOpen && SL_SYNC
        ? SL_SYNC.formatOfflineSyncMarkdown(summary, ctx.state, meta)
        : "";

      const resetNotice = ctx && ctx.state && ctx.state.snapshotResetNotice
        ? `<p class="offline-panel-fb" data-snapshot-reset-notice="1">🔄 ${U.esc(ctx.state.snapshotResetNotice)}</p>`
        : "";

      const profiles = ctx && ctx.store && ctx.store.listProfiles ? ctx.store.listProfiles() : [];
      const activePid = (ctx && ctx.state && ctx.state.activeProfileId) || "default";
      const clientEvents = Array.isArray(summary.clientEvents) ? summary.clientEvents : [];
      if (clientEvents.length) {
        pills.unshift(`<span class="sync-pill ok" data-client-event-pill>💻 本地事件 <b>${clientEvents.length}</b>（client_local）</span>`);
      }
      const profileBarHtml = profiles.length
        ? `<div class="profile-bar" id="profileBar" data-active-profile="${U.esc(activePid)}">
            <div class="profile-bar-row">
              <label class="profile-bar-lbl">👤 用户档案：
                <select class="profile-sel" data-profile-select aria-label="切换用户档案">
                  ${profiles.map(p => `<option value="${U.esc(p.profileId)}"${p.active ? " selected" : ""}>${U.esc(p.label)}（${U.esc(p.profileId)}${p.eventCount ? ` · ${p.eventCount}事件` : ""}）</option>`).join("")}
                </select>
              </label>
              <button type="button" class="btn ghost sync-mini-btn" data-profile-add-toggle>${st.profileAddOpen ? "取消" : "+ 新建档案"}</button>
              ${activePid !== "default" ? `<button type="button" class="btn ghost sync-mini-btn" data-profile-del="${U.esc(activePid)}" title="删除当前自定义档案">删除档案</button>` : ""}
            </div>
            ${st.profileAddOpen ? `<div class="profile-add-row">
              <input type="text" class="profile-in" data-profile-new-name placeholder="输入新玩家/存档名（如 玩家B / 二周目）" value="${U.esc(st.profileNameDraft)}">
              <button type="button" class="btn pri sync-mini-btn" data-profile-add-ok>✓ 创建并切换</button>
            </div>` : ""}
            <div class="hint profile-bar-hint">多用户隔离存储 · 统一乱数日志（Schema v1）与服务器完全同构，仅 <code>source</code> 区分 <code>server_data</code> / <code>client_local</code>。</div>
          </div>`
        : "";

      const TSL = root.FE && root.FE.tabSyncLogic;
      const syncConflicts = (ctx && ctx.state && Array.isArray(ctx.state.syncConflicts)) ? ctx.state.syncConflicts : [];
      const tabSyncEvents = (ctx && ctx.state && Array.isArray(ctx.state.tabSyncEvents)) ? ctx.state.tabSyncEvents : [];
      const peerTabCount = (ctx && ctx.state && ctx.state.peerTabCount) || 1;
      const syncedRev = (ctx && ctx.state && ctx.state.syncedRev) || 0;
      const lastTabEv = tabSyncEvents.length ? tabSyncEvents[0] : null;
      const tabSyncBarHtml = `<div class="tab-sync-bar" id="tabSyncBar" data-tab-peers="${peerTabCount}" data-tab-rev="${syncedRev}">
          <div class="tab-sync-row">
            <span class="tab-sync-status">🔀 多标签页同步：当前档案 <b>${U.esc(activePid)}</b> · 版本 rev ${syncedRev} · 同档案在线 <b>${peerTabCount}</b> 页（不同档案自动隔离）</span>
            <button type="button" class="btn ghost sync-mini-btn" data-tab-sync-now>↻ 立即检查同步</button>
          </div>
          ${lastTabEv ? `<div class="hint tab-sync-last">最近同步（${U.esc(lastTabEv.time)}）：${U.esc(lastTabEv.text)}</div>` : ""}
        </div>`;
      const conflictBoxHtml = syncConflicts.length
        ? `<div class="tab-conflict-box" id="tabConflictPanel" data-tab-conflicts="${syncConflicts.length}">
            <div class="tab-conflict-head">
              <b>⚠ 检测到 ${syncConflicts.length} 处多标签页冲突 / 覆盖</b>
              <span class="sev must">需确认</span>
            </div>
            <p class="hint">两个标签页并发修改了同一条记录（非冲突项已自动合并）。请逐项选择保留本页或采用另一标签页的值：</p>
            <ul class="tab-conflict-list">
              ${syncConflicts.map(cf => {
                const sm = TSL && TSL.formatConflictSummary ? TSL.formatConflictSummary(cf) : {
                  id: cf.id,
                  label: cf.label || `${cf.domain}:${cf.key}`,
                  baseText: String(cf.baseValue ?? "—"),
                  localText: String(cf.localValue ?? "—"),
                  remoteText: String(cf.remoteValue ?? "—"),
                  appliedLabel: "",
                };
                return `<li class="tab-conflict-item" data-conflict-item="${U.esc(sm.id)}">
                  <div class="tab-conflict-title"><b>${U.esc(sm.label)}</b> <span class="hint">${U.esc(sm.appliedLabel)}</span></div>
                  <div class="tab-conflict-diff">
                    <span>基准：<code>${U.esc(sm.baseText)}</code></span>
                    <span>本页：<code>${U.esc(sm.localText)}</code></span>
                    <span>另一标签页：<code>${U.esc(sm.remoteText)}</code></span>
                  </div>
                  <div class="tab-conflict-acts">
                    <button type="button" class="btn pri sync-mini-btn" data-conflict-resolve="local" data-conflict-id="${U.esc(sm.id)}">✓ 保留本页</button>
                    <button type="button" class="btn sync-mini-btn" data-conflict-resolve="remote" data-conflict-id="${U.esc(sm.id)}">↻ 采用另一标签页</button>
                    <button type="button" class="btn ghost sync-mini-btn" data-conflict-dismiss="${U.esc(sm.id)}">忽略</button>
                  </div>
                </li>`;
              }).join("")}
            </ul>
          </div>`
        : "";

      return `<div class="offline-sync-sec" id="offlineSyncSec">
        <div class="offline-panel-head">
          <b>📤 离线记录、事件日志与多用户同步中心</b>
          <span class="sev ${syncConflicts.length ? "must" : (summary.hasChanges ? "soon" : "ok")}">${syncConflicts.length ? `冲突 ${syncConflicts.length} 处` : (summary.hasChanges ? `待同步 ${summary.totalCount} 项` : "已同步")}</span>
        </div>
        ${profileBarHtml}
        ${tabSyncBarHtml}
        ${conflictBoxHtml}
        <p class="offline-panel-txt">离线改动均按当前档案存本机；版本更新后自动与服务端语义去重（仅保留服务端尚未包含的本地改动），多标签页自动隔离档案、实时同步并检测并发冲突。</p>
        ${resetNotice}
        ${pills.length ? `<div class="sync-pills">${pills.join("")}</div>` : ""}
        ${renderSafetyInspector(summary)}
        ${st.syncFeedback ? `<p class="offline-panel-fb${st.syncFeedbackWarn ? " warn" : ""}">${U.esc(st.syncFeedback)}</p>` : ""}
        <div class="offline-panel-acts">
          <button type="button" class="btn pri" data-sync-copy-md>📋 复制同步包给 AI${summary.hasChanges ? ` (${summary.totalCount})` : ""}</button>
          <button type="button" class="btn" data-sync-copy-events>📜 复制事件日志 JSON${clientEvents.length ? ` (${clientEvents.length})` : ""}</button>
          <button type="button" class="btn" data-sync-export-json>💾 导出备份 JSON</button>
          <button type="button" class="btn" data-sync-import-toggle>${st.importOpen ? "收起导入" : "📂 导入备份"}</button>
          <button type="button" class="btn ghost" data-sync-preview-toggle>${st.previewOpen ? "收起预览" : "👁 预览报告"}</button>
        </div>
        ${st.previewOpen ? `<div class="sync-box">
          <label class="sync-box-lbl">可直接全选复制发给 AI 写回仓库并重算路线：</label>
          <textarea class="sync-ta" readonly rows="8" data-sync-preview-ta>${U.esc(previewMd)}</textarea>
        </div>` : ""}
        ${st.importOpen ? `<div class="sync-box">
          <label class="sync-box-lbl">选择 <code>.json</code> 备份文件或粘贴备份 JSON：</label>
          <div class="sync-import-row">
            <input type="file" accept=".json,application/json" data-sync-file-input>
          </div>
          <textarea class="sync-ta" rows="5" placeholder='粘贴导出的备份 JSON…' data-sync-import-ta>${U.esc(st.importDraft)}</textarea>
          <div class="offline-panel-acts">
            <button type="button" class="btn pri" data-sync-import-apply="merge">✓ 合并导入</button>
            <button type="button" class="btn" data-sync-import-apply="replace">↻ 覆盖导入</button>
          </div>
        </div>` : ""}
      </div>`;
    }

    function renderUi() {
      const manifest = getManifest();
      const vs = getDisplayVersionState();
      const info = OL.formatOfflineBadgeState({
        supported: st.supported,
        protocol: st.protocol,
        online: st.online,
        cacheReady: st.cacheReady,
        cachedCount: st.cachedCount,
        totalCount: st.totalCount,
        hasUpdate: st.hasUpdate,
        refreshing: st.refreshing,
        version: vs.buildDisplay || st.version || (manifest && manifest.version) || "",
        builtAt: (vs.isRunningOlderThanRemote && st.builtAt) ? st.builtAt : (st.builtAt || (manifest && manifest.builtAt) || ""),
        error: st.error,
      });
      const installInfo = getInstallMode();
      const syncData = computeSyncSummary();
      const pendingCount = syncData && syncData.summary ? syncData.summary.totalCount : 0;
      const syncCtx = getSyncContext();
      const conflictCount = (syncCtx && syncCtx.state && Array.isArray(syncCtx.state.syncConflicts))
        ? syncCtx.state.syncConflicts.length
        : 0;

      renderVersionPill();
      onVersionUiSync(vs);

      btn.className = "offline-pill " + (conflictCount > 0 ? "warn" : info.tone);
      const badgeParts = [info.label];
      if (pendingCount > 0) badgeParts.push(`待同步 ${pendingCount}`);
      if (conflictCount > 0) badgeParts.push(`⚠ 冲突 ${conflictCount}`);
      btn.title = conflictCount > 0
        ? `检测到 ${conflictCount} 处多标签页并发冲突（点击查看并解决）`
        : (pendingCount > 0 ? `${info.title} · 本机有 ${pendingCount} 项待同步（点击打开安全盘）` : info.title);
      btn.setAttribute("aria-expanded", st.panelOpen ? "true" : "false");
      labelEl.textContent = badgeParts.join(" · ");

      if (updateBtn) {
        updateBtn.hidden = !info.showUpdateBtn;
        if (vs.waitingLabel) {
          updateBtn.textContent = `↻ 切换到 ${vs.waitingLabel}`;
        } else {
          updateBtn.textContent = "↻ 立即切换新版";
        }
      }

      if (installHeaderBtn) {
        installHeaderBtn.hidden = !installInfo.showButton;
        if (installInfo.buttonLabel) installHeaderBtn.textContent = installInfo.buttonLabel;
      }

      panel.hidden = !st.panelOpen;
      if (!st.panelOpen) return;

      const usageTxt = st.storageUsage != null ? ` · 约 ${OL.formatBytes(st.storageUsage)}` : "";
      const curShort = vs.currentShort;
      const curLbl = vs.currentLabel || "v—";
      const metaParts = [];
      if (curShort) {
        metaParts.push(`版本 ${U.esc(curLbl)}${U.esc(vs.buildSuffix || "")}`);
      }
      const builtAtShow = (vs.isRunningOlderThanRemote && st.builtAt)
        ? st.builtAt
        : ((manifest && manifest.builtAt) || st.builtAt || "");
      if (builtAtShow) {
        metaParts.push(`构建 ${U.esc(builtAtShow)}`);
      }
      if (st.cachedCount > 0) {
        metaParts.push(`已缓存 ${st.cachedCount}${st.totalCount ? "/" + st.totalCount : ""} 项${U.esc(usageTxt)}`);
      }
      const latestTitle = (manifest && manifest.latestTitle) || "";
      const syncSummaryLine = st.lastSync && st.lastSync.summaryText
        ? `<br><span>📦 ${U.esc(st.lastSync.summaryText)}</span>`
        : `<br><span>📦 增量缓存：仅拉取变更文件，未变更缓存原地复用</span>`;

      const installSection = installInfo.mode === "prompt"
        ? `<button type="button" class="btn pri" data-offline-install>⬇ 安装应用</button>`
        : `<span class="hint">${U.esc(installInfo.guide)}</span>`;

      const refreshDisabled = !st.supported || !st.online || st.refreshing;
      const applyLabel = vs.waitingLabel
        ? `↻ 立即切换到 ${vs.waitingLabel}`
        : "↻ 立即切换新版";
      panel.innerHTML = `<div class="offline-panel-head">
          <b>📡 离线状态与缓存</b>
          <span class="sev ${U.esc(info.tone === "muted" ? "soon" : info.tone)}">${U.esc(info.label)}</span>
          <button type="button" class="btn ghost offline-close-btn" data-offline-close>收起</button>
        </div>
        <p class="offline-panel-txt">${U.esc(info.detail)}</p>
        ${metaParts.length ? `<p class="offline-panel-meta">${metaParts.join(" ｜ ")}${latestTitle ? `<br><span>最新：${U.esc(latestTitle)}</span>` : ""}${syncSummaryLine}</p>` : ""}
        ${st.feedback ? `<p class="offline-panel-fb">${U.esc(st.feedback)}</p>` : ""}
        <div class="offline-panel-acts">
          ${st.hasUpdate ? `<button type="button" class="btn pri" data-offline-apply-update>${U.esc(applyLabel)}</button>` : ""}
          ${st.supported ? `<button type="button" class="btn" data-offline-refresh${refreshDisabled ? " disabled" : ""}>${st.refreshing ? "增量校验中…" : "↻ 立即更新离线缓存"}</button>` : ""}
          ${st.supported ? `<button type="button" class="btn ghost" data-offline-force-full${refreshDisabled ? " disabled" : ""} title="忽略本地指纹强制重拉全部文件">全量重拉</button>` : ""}
          <a href="#changelog" class="btn ghost" data-offline-goto-changelog>📜 更新日志 (${U.esc(curLbl)})</a>
          ${installSection}
        </div>
        ${renderSyncSection(syncData)}`;
    }

    async function probeWaitingVersion(waitingWorker) {
      if (!waitingWorker) return "";
      try {
        const res = await sendSwMessage(waitingWorker, { type: "GET_STATUS" }, 3000);
        if (res && (res.swScriptVersion || res.version)) {
          st.waitingVersion = String(res.swScriptVersion || res.version);
          return st.waitingVersion;
        }
      } catch (_) {}
      return st.waitingVersion || "";
    }

    function waitForSwInstalled(worker, timeoutMs) {
      return new Promise(resolve => {
        if (!worker) return resolve(null);
        if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
          return resolve(worker.state);
        }
        let done = false;
        const finish = state => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try {
            worker.removeEventListener("statechange", onChange);
          } catch (_) {}
          resolve(state);
        };
        const onChange = () => {
          if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
            finish(worker.state);
          }
        };
        const timer = setTimeout(() => finish(worker.state || "timeout"), timeoutMs || 15000);
        worker.addEventListener("statechange", onChange);
      });
    }

    async function autoSyncStaleModulesIfNeeded() {
      const CL = getCL();
      const m = getManifest();
      if (!CL || !m || !m.version || !st.version || !st.online || st.refreshing || st.hasUpdate) return;
      // 若新版 SW 正在安装或等待切换，交由 SW 切换流程处理，不与新 SW 竞争写入缓存
      if (st.registration && (st.registration.installing || st.registration.waiting)) return;
      const remoteSemver = CL.normalizeVersionId(m.version);
      const swSemver = CL.normalizeVersionId(st.version);
      if (!remoteSemver || !swSemver || remoteSemver === swSemver) return;
      if (CL.compareSemver(remoteSemver, swSemver) <= 0) return;
      if (autoSyncedRemoteVer === remoteSemver) return;
      if (st.registration && typeof st.registration.update === "function") {
        await st.registration.update().catch(() => {});
        if (st.registration.installing || st.registration.waiting || st.hasUpdate) return;
      }
      autoSyncedRemoteVer = remoteSemver;
      const worker = navigator.serviceWorker.controller || (st.registration && st.registration.active);
      if (!worker) return;
      try {
        const res = await sendSwMessage(worker, { type: "REFRESH_CACHE", forceAll: false }, 20000);
        if (res && typeof res === "object") {
          st.version = res.version || st.version;
          st.swScriptVersion = res.swScriptVersion || st.swScriptVersion;
          st.cacheVersion = res.cacheVersion || st.cacheVersion;
          st.builtAt = res.builtAt || st.builtAt;
          st.cachedCount = Number(res.cachedCount || st.cachedCount);
          st.totalCount = Number(res.totalCount || st.totalCount);
          st.cacheReady = Boolean(res.ready || st.cachedCount > 0);
          if (res.lastSync) st.lastSync = res.lastSync;
          else if (res.summaryText) st.lastSync = res;
          await refreshRemoteMeta().catch(() => null);
          if (Array.isArray(res.updatedDataRels) && res.updatedDataRels.length) {
            await onModulesUpdated(res.updatedDataRels).catch(() => {});
          }
          reconcileVersionNotice();
          renderUi();
          onStateChange();
        }
      } catch (_) {}
    }

    async function pollWorkerStatus() {
      if (st.switchingUpdate || st.reloading) return;
      if (!st.supported) {
        renderUi();
        return;
      }
      const worker =
        navigator.serviceWorker.controller ||
        (st.registration && (st.registration.active || st.registration.waiting || st.registration.installing));
      if (!worker) {
        renderUi();
        return;
      }
      try {
        const res = await sendSwMessage(worker, { type: "GET_STATUS" }, 4000);
        if (st.switchingUpdate || st.reloading) return;
        if (res && typeof res === "object") {
          st.version = res.version || st.version;
          st.swScriptVersion = res.swScriptVersion || st.swScriptVersion || res.version || "";
          st.cacheVersion = res.cacheVersion || st.cacheVersion;
          st.builtAt = res.builtAt || st.builtAt;
          st.cachedCount = Number(res.cachedCount || 0);
          st.totalCount = Number(res.totalCount || 0);
          st.cacheReady = Boolean(res.ready || st.cachedCount > 0);
          if (res.lastSync) st.lastSync = res.lastSync;
          st.error = "";
        }
        if (st.registration && st.registration.waiting && navigator.serviceWorker.controller) {
          st.hasUpdate = true;
          await probeWaitingVersion(st.registration.waiting);
        }
      } catch (_) {
        // 首次安装中若 worker 尚在 installing，待激活后再次同步
      }
      if (st.switchingUpdate || st.reloading) return;
      if (!st.versionReconciled) {
        reconcileVersionNotice();
      } else if (st.lastNotice && !st.lastNotice.cacheSync && st.lastSync) {
        st.lastNotice.cacheSync = st.lastSync;
        if (!st.bannerDismissed) renderUpdateBanner();
      }
      await refreshStorageEstimate();
      renderUi();
      autoSyncStaleModulesIfNeeded();
    }

    function applyWaitingUpdate(triggerName) {
      const m = getManifest();
      const vs = getDisplayVersionState();
      const trig = typeof triggerName === "string" && triggerName ? triggerName : "apply_update";
      st.switchingUpdate = true;
      writePending({
        fromVersion: vs.pendingFromVersion || getCurrentShortVersion(),
        fromSwVersion: vs.pendingFromSwVersion || st.swScriptVersion || st.version || "",
        fromBuiltAt: st.builtAt || (m && m.builtAt) || "",
        trigger: trig,
        at: new Date().toISOString(),
      });
      const reg = st.registration;
      if (reg && reg.waiting) {
        st.hasUpdate = true;
        const targetLbl = vs.waitingLabel || "新版本";
        st.feedback = `正在切换到 ${targetLbl}（仅增量激活变更缓存，未变更本地文件直接保留）…`;
        renderUi();
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      } else {
        st.reloading = true;
        location.reload();
      }
    }

    async function forceRefreshCache(forceAll) {
      if (!st.online || st.refreshing) return;
      const CL = getCL();
      const beforeManifest = getManifest();
      const beforeVs = getDisplayVersionState();
      const beforeShort = beforeVs.pendingFromVersion || getCurrentShortVersion();
      const beforeSw = beforeVs.pendingFromSwVersion || st.version || "";
      st.refreshing = true;
      st.feedback = "";
      st.error = "";
      renderUi();
      onStateChange();
      try {
        if (st.supported && st.registration && !forceAll) {
          await st.registration.update().catch(() => {});
          // reg.update() 返回时新版 SW 可能仍在 installing，需等待其增量安装进入 waiting 后再无缝切换，
          // 避免继续在旧 SW 上跑 REFRESH_CACHE 导致旧版 JS 与页脚版本号滞留
          if (st.registration.installing) {
            await waitForSwInstalled(st.registration.installing, 15000);
          }
          if (st.registration.waiting) {
            st.hasUpdate = true;
            await probeWaitingVersion(st.registration.waiting);
            st.refreshing = false;
            applyWaitingUpdate("manual_refresh");
            return;
          }
        }
        let swSyncRes = null;
        const worker = st.supported
          ? (navigator.serviceWorker.controller || (st.registration && st.registration.active))
          : null;
        if (worker) {
          const res = await sendSwMessage(worker, { type: "REFRESH_CACHE", forceAll: Boolean(forceAll) }, 20000);
          swSyncRes = res;
          st.version = res.version || st.version;
          st.swScriptVersion = res.swScriptVersion || st.swScriptVersion;
          st.cacheVersion = res.cacheVersion || st.cacheVersion;
          st.builtAt = res.builtAt || st.builtAt;
          st.cachedCount = Number(res.cachedCount || st.cachedCount);
          st.totalCount = Number(res.totalCount || st.totalCount);
          st.cacheReady = Boolean(res.ready || st.cachedCount > 0);
          if (res.lastSync) st.lastSync = res.lastSync;
          else if (res.summaryText) st.lastSync = res;
        }
        const refreshed = await refreshRemoteMeta().catch(() => null);
        if (swSyncRes && Array.isArray(swSyncRes.updatedDataRels) && swSyncRes.updatedDataRels.length) {
          await onModulesUpdated(swSyncRes.updatedDataRels).catch(() => {});
        }
        const afterM = (refreshed && refreshed.manifest) || getManifest() || beforeManifest;
        const afterVs = getDisplayVersionState();
        const afterShort = afterVs.currentShort || getCurrentShortVersion();
        const afterSw = st.version || "";
        const afterBuiltAt = (afterM && afterM.builtAt) || st.builtAt || "";
        const entries = getChangelogEntries();
        const latestTitle = (afterM && afterM.latestTitle) || (entries[0] && entries[0].title) || "";
        const incSummary = (swSyncRes && swSyncRes.summaryText) || (st.lastSync && st.lastSync.summaryText) || "";

        const useSw = Boolean(beforeSw && afterSw && CL && CL.normalizeVersionId(beforeSw) === CL.normalizeVersionId(afterSw));
        const fromRaw = useSw ? beforeSw : (beforeShort || beforeSw);
        const toRaw = useSw ? afterSw : (afterShort || afterSw);
        const diff = CL ? CL.computeVersionDiff(entries, fromRaw, toRaw) : null;
        if (diff) {
          if (!forceAll && swSyncRes && swSyncRes.updatedStaticCount > 0 && diff.status === "updated") {
            st.switchingUpdate = true;
            st.reloading = true;
            writePending({
              fromVersion: beforeShort || "",
              fromSwVersion: beforeSw || "",
              fromBuiltAt: (beforeManifest && beforeManifest.builtAt) || "",
              trigger: "manual_refresh",
              at: new Date().toISOString(),
            });
            st.refreshing = false;
            location.reload();
            return;
          }
          const histTitle = incSummary
            ? `${latestTitle ? latestTitle + " ｜ " : ""}${incSummary}`
            : latestTitle;
          recordHistory(diff, "manual_refresh", histTitle);
          writeLastSeen(afterShort, afterSw, afterBuiltAt);
          if (diff.status === "updated" || diff.status === "content_refreshed") {
            st.lastNotice = {
              diff,
              trigger: "manual_refresh",
              triggerLabel: CL.TRIGGER_LABELS.manual_refresh,
              cacheSync: st.lastSync || null,
              at: new Date().toISOString(),
            };
            st.bannerDismissed = false;
            renderUpdateBanner();
          }
          const headTxt = CL.formatUpdateHeadline(diff, afterM);
          const builtHint = afterBuiltAt ? ` · 构建于 ${afterBuiltAt}` : "";
          const filesHint = incSummary
            ? ` ｜ ${incSummary}`
            : (st.cachedCount > 0 ? `（已校验 ${st.cachedCount} 个离线文件）` : "");
          st.feedback = `${headTxt}${builtHint}${filesHint}`;
        } else {
          st.feedback = incSummary || `已校验离线缓存（${st.cachedCount} 个文件），当前版本 ${afterShort || "最新"}。`;
        }
      } catch (err) {
        st.error = err && err.message ? err.message : String(err);
        st.feedback = "刷新失败，请确认网络畅通后重试。";
      } finally {
        st.refreshing = false;
        await refreshStorageEstimate();
        renderUi();
        onStateChange();
      }
    }

    async function registerSw() {
      if (!st.supported) {
        renderUi();
        return;
      }
      try {
        const reg = await navigator.serviceWorker.register("./sw.js", {
          scope: "./",
          updateViaCache: "none",
        });
        st.registration = reg;

        if (reg.waiting && navigator.serviceWorker.controller) {
          st.hasUpdate = true;
          await probeWaitingVersion(reg.waiting);
        }

        const watchInstalling = w => {
          if (!w) return;
          const onState = async () => {
            if (w.state === "installed") {
              if (navigator.serviceWorker.controller) {
                st.hasUpdate = true;
                await probeWaitingVersion(w);
                renderUi();
                onStateChange();
              } else {
                pollWorkerStatus();
              }
            } else if (w.state === "activated") {
              if (!st.switchingUpdate && !st.reloading) pollWorkerStatus();
            }
          };
          if (w.state === "installed" || w.state === "activated") {
            onState();
            return;
          }
          w.addEventListener("statechange", onState);
        };

        if (reg.installing) watchInstalling(reg.installing);
        reg.addEventListener("updatefound", () => watchInstalling(reg.installing));

        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if ((st.hasUpdate || st.switchingUpdate) && !st.reloading) {
            st.reloading = true;
            if (!readPending()) {
              const m = getManifest();
              const vs = getDisplayVersionState();
              writePending({
                fromVersion: vs.pendingFromVersion || getCurrentShortVersion(),
                fromSwVersion: vs.pendingFromSwVersion || st.swScriptVersion || st.version || "",
                fromBuiltAt: st.builtAt || (m && m.builtAt) || "",
                trigger: "apply_update",
                at: new Date().toISOString(),
              });
            }
            location.reload();
            return;
          }
          pollWorkerStatus();
        });

        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState !== "visible" || !st.online || !st.registration) return;
          const now = Date.now();
          if (now - lastVisibilityUpdateAt < 30000) return;
          lastVisibilityUpdateAt = now;
          st.registration.update().catch(() => {});
        });

        await navigator.serviceWorker.ready;
        if (st.online) {
          reg.update().then(() => {
            if (reg.waiting && navigator.serviceWorker.controller && !st.hasUpdate) {
              st.hasUpdate = true;
              probeWaitingVersion(reg.waiting).then(() => {
                renderUi();
                onStateChange();
              });
            }
          }).catch(() => {});
        }
        await pollWorkerStatus();
      } catch (err) {
        st.error = err && err.message ? err.message : String(err);
        renderUi();
      }
    }

    if (updateBanner) {
      updateBanner.addEventListener("click", e => {
        if (e.target.closest("[data-upd-dismiss]")) {
          st.bannerDismissed = true;
          renderUpdateBanner();
          renderVersionPill();
        } else if (e.target.closest("[data-upd-goto-changelog]")) {
          st.bannerDismissed = true;
          renderUpdateBanner();
          renderVersionPill();
        }
      });
    }

    btn.addEventListener("click", () => {
      st.panelOpen = !st.panelOpen;
      renderUi();
      if (st.panelOpen) pollWorkerStatus();
    });

    if (updateBtn) {
      updateBtn.addEventListener("click", () => applyWaitingUpdate("apply_update"));
    }

    if (installHeaderBtn) {
      installHeaderBtn.addEventListener("click", triggerInstall);
    }

    panel.addEventListener("input", e => {
      if (e.target.matches("[data-sync-import-ta]")) {
        st.importDraft = e.target.value;
      } else if (e.target.matches("[data-profile-new-name]")) {
        st.profileNameDraft = e.target.value;
      }
    });

    panel.addEventListener("change", e => {
      if (e.target.matches("[data-profile-select]")) {
        const ctx = getSyncContext();
        const pid = e.target.value;
        if (ctx && ctx.store && ctx.store.switchProfile && pid) {
          ctx.store.switchProfile(pid);
          st.confirmRevertId = "";
          st.confirmClearAll = false;
          st.syncFeedback = `✓ 已切换至用户档案「${pid}」（进度与事件日志独立隔离）。`;
          st.syncFeedbackWarn = false;
          renderUi();
        }
        return;
      }
      if (e.target.matches("[data-sync-file-input]")) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          st.importDraft = String(reader.result || "");
          st.syncFeedback = `已读取「${file.name}」，点下方「合并导入」或「覆盖导入」恢复。`;
          st.syncFeedbackWarn = false;
          renderUi();
        };
        reader.onerror = () => {
          st.syncFeedback = "读取备份文件失败，请改为直接粘贴 JSON 文本。";
          st.syncFeedbackWarn = true;
          renderUi();
        };
        reader.readAsText(file, "utf-8");
      }
    });

    panel.addEventListener("click", async e => {
      if (e.target.closest("[data-tab-sync-now]")) {
        const ctx = getSyncContext();
        if (ctx && ctx.store && ctx.store.syncFromStorageNow) {
          const res = ctx.store.syncFromStorageNow("manual");
          if (res && res.conflicts && res.conflicts.length) {
            st.syncFeedback = `⚠ 检测到 ${res.conflicts.length} 处多标签页并发冲突，请在上方逐项选择保留版本。`;
            st.syncFeedbackWarn = true;
          } else if (res && res.synced) {
            st.syncFeedback = "✓ 已从其他标签页同步最新改动。";
            st.syncFeedbackWarn = false;
          } else {
            st.syncFeedback = "✓ 当前标签页已是最新同步状态（无新改动、无冲突）。";
            st.syncFeedbackWarn = false;
          }
          renderUi();
        }
        return;
      }
      const cfResBtn = e.target.closest("[data-conflict-resolve]");
      if (cfResBtn) {
        const ctx = getSyncContext();
        const cid = cfResBtn.dataset.conflictId;
        const side = cfResBtn.dataset.conflictResolve;
        if (ctx && ctx.store && ctx.store.resolveSyncConflict && cid) {
          ctx.store.resolveSyncConflict(cid, side);
          st.syncFeedback = side === "local" ? "✓ 已保留本页版本并同步至所有同档案标签页。" : "✓ 已采用另一标签页版本并同步收敛。";
          st.syncFeedbackWarn = false;
          renderUi();
        }
        return;
      }
      const cfDisBtn = e.target.closest("[data-conflict-dismiss]");
      if (cfDisBtn) {
        const ctx = getSyncContext();
        const cid = cfDisBtn.dataset.conflictDismiss;
        if (ctx && ctx.store && ctx.store.dismissSyncConflict && cid) {
          ctx.store.dismissSyncConflict(cid);
          renderUi();
        }
        return;
      }
      if (e.target.closest("[data-profile-add-toggle]")) {
        st.profileAddOpen = !st.profileAddOpen;
        st.profileNameDraft = "";
        renderUi();
        return;
      }
      if (e.target.closest("[data-profile-add-ok]")) {
        const ctx = getSyncContext();
        const name = (st.profileNameDraft || "").trim();
        if (ctx && ctx.store && ctx.store.createProfile) {
          const newPid = ctx.store.createProfile(name || undefined);
          st.profileAddOpen = false;
          st.profileNameDraft = "";
          st.syncFeedback = `✓ 已创建并切换至新档案「${newPid}」（与主档完全隔离）。`;
          st.syncFeedbackWarn = false;
          renderUi();
        }
        return;
      }
      const delProfBtn = e.target.closest("[data-profile-del]");
      if (delProfBtn) {
        const ctx = getSyncContext();
        const pid = delProfBtn.dataset.profileDel;
        if (ctx && ctx.store && ctx.store.deleteProfile && pid && pid !== "default") {
          ctx.store.deleteProfile(pid);
          st.syncFeedback = `✓ 已删除档案「${pid}」，已切回默认主档。`;
          st.syncFeedbackWarn = false;
          renderUi();
        }
        return;
      }
      if (e.target.closest("[data-sync-copy-events]")) {
        const ctx = getSyncContext();
        if (!ctx || !ctx.store || !ctx.store.exportProfileEvents) return;
        const meta = typeof ctx.getVersionMeta === "function" ? ctx.getVersionMeta() : {};
        const env = ctx.store.exportProfileEvents(meta);
        const text = JSON.stringify(env, null, 2);
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            st.syncFeedback = `✓ 已复制标准事件日志 JSON（档案 ${env.profileId} · 共 ${env.events.length} 条 client_local 事件，与服务器 Schema v1 完全同构）。`;
            st.syncFeedbackWarn = false;
          } else {
            throw new Error("no_clipboard");
          }
        } catch (_) {
          st.importOpen = true;
          st.importDraft = text;
          st.syncFeedback = `已将标准事件日志 JSON（${env.events.length} 条）填入下方文本框，可全选复制。`;
          st.syncFeedbackWarn = false;
        }
        renderUi();
        return;
      }
      if (e.target.closest("[data-offline-close]")) {
        st.panelOpen = false;
        renderUi();
        return;
      }
      if (e.target.closest("[data-offline-goto-changelog]")) {
        st.panelOpen = false;
        renderUi();
        return;
      }
      if (e.target.closest("[data-offline-apply-update]")) {
        applyWaitingUpdate();
        return;
      }
      if (e.target.closest("[data-offline-refresh]")) {
        await forceRefreshCache(false);
        return;
      }
      if (e.target.closest("[data-offline-force-full]")) {
        await forceRefreshCache(true);
        return;
      }
      if (e.target.closest("[data-offline-install]")) {
        await triggerInstall();
        return;
      }
      const jumpBtn = e.target.closest("[data-sync-jump]");
      if (jumpBtn) {
        const syncData = computeSyncSummary();
        const idx = Number(jumpBtn.dataset.syncJump);
        const item = syncData && syncData.summary && Array.isArray(syncData.summary.pendingItems)
          ? syncData.summary.pendingItems[idx]
          : null;
        if (item && item.jump) {
          st.panelOpen = false;
          renderUi();
          onJumpToSyncItem(item.jump);
        }
        return;
      }
      const revAsk = e.target.closest("[data-sync-revert-ask]");
      if (revAsk) {
        st.confirmRevertId = revAsk.dataset.syncRevertAsk || "";
        st.confirmClearAll = false;
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-revert-cancel]")) {
        st.confirmRevertId = "";
        renderUi();
        return;
      }
      const revOk = e.target.closest("[data-sync-revert-ok]");
      if (revOk) {
        const syncData = computeSyncSummary();
        const idx = Number(revOk.dataset.syncRevertOk);
        const item = syncData && syncData.summary && Array.isArray(syncData.summary.pendingItems)
          ? syncData.summary.pendingItems[idx]
          : null;
        st.confirmRevertId = "";
        if (item && item.revert && syncData.ctx && syncData.ctx.store && syncData.ctx.store.revertSyncItem) {
          syncData.ctx.store.revertSyncItem(item.revert);
          st.syncFeedback = `✓ 已安全撤销「${item.title}」，待同步计数已实时更新。`;
          st.syncFeedbackWarn = false;
        }
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-clear-all-ask]")) {
        st.confirmClearAll = true;
        st.confirmRevertId = "";
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-clear-all-cancel]")) {
        st.confirmClearAll = false;
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-clear-all-ok]")) {
        const syncData = computeSyncSummary();
        st.confirmClearAll = false;
        st.confirmRevertId = "";
        if (syncData && syncData.ctx && syncData.ctx.store && syncData.ctx.store.clearAllOfflineChanges) {
          syncData.ctx.store.clearAllOfflineChanges();
          st.syncFeedback = "✓ 已安全清空全部本机待同步记录，页面已恢复为线上最新快照状态。";
          st.syncFeedbackWarn = false;
        }
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-copy-md]")) {
        const syncData = computeSyncSummary();
        const SL_SYNC = root.FE && root.FE.syncLogic;
        if (!syncData || !SL_SYNC) return;
        const meta = typeof syncData.ctx.getVersionMeta === "function" ? syncData.ctx.getVersionMeta() : {};
        const md = SL_SYNC.formatOfflineSyncMarkdown(syncData.summary, syncData.ctx.state, meta);
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(md);
            st.syncFeedback = `✓ 已复制全部离线改动报告（共 ${syncData.summary.totalCount} 项），直接粘贴发给 AI 即可同步回系统！`;
            st.syncFeedbackWarn = false;
          } else {
            throw new Error("no_clipboard");
          }
        } catch (_) {
          st.previewOpen = true;
          st.syncFeedback = "浏览器限制自动写入剪贴板，已展开下方同步报告，请全选复制发送给 AI。";
          st.syncFeedbackWarn = false;
        }
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-export-json]")) {
        const syncData = computeSyncSummary();
        const SL_SYNC = root.FE && root.FE.syncLogic;
        if (!syncData || !SL_SYNC) return;
        const meta = typeof syncData.ctx.getVersionMeta === "function" ? syncData.ctx.getVersionMeta() : {};
        const payload = SL_SYNC.buildOfflineBackupPayload(syncData.ctx.state, meta);
        const text = JSON.stringify(payload, null, 2);
        const stamp = new Date().toISOString().slice(0, 10);
        try {
          const blob = new Blob([text], { type: "application/json;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `fe-offline-backup-${stamp}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          st.syncFeedback = `✓ 已导出备份文件 fe-offline-backup-${stamp}.json（含 ${syncData.summary.totalCount} 项本地改动）。`;
          st.syncFeedbackWarn = false;
        } catch (_) {
          st.syncFeedback = "无法触发下载，请点「复制同步包给 AI」。";
          st.syncFeedbackWarn = true;
        }
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-preview-toggle]")) {
        st.previewOpen = !st.previewOpen;
        renderUi();
        return;
      }
      if (e.target.closest("[data-sync-import-toggle]")) {
        st.importOpen = !st.importOpen;
        renderUi();
        return;
      }
      const impBtn = e.target.closest("[data-sync-import-apply]");
      if (impBtn) {
        const syncData = computeSyncSummary();
        const SL_SYNC = root.FE && root.FE.syncLogic;
        if (!syncData || !SL_SYNC || !syncData.ctx.store) return;
        const raw = (st.importDraft || "").trim();
        if (!raw) {
          st.syncFeedback = "请先选择备份 JSON 文件或在文本框中粘贴 JSON 内容。";
          st.syncFeedbackWarn = true;
          renderUi();
          return;
        }
        const parsed = SL_SYNC.parseOfflineBackupPayload(raw);
        if (!parsed.ok) {
          st.syncFeedback = "导入失败：" + parsed.error;
          st.syncFeedbackWarn = true;
          renderUi();
          return;
        }
        const mode = impBtn.dataset.syncImportApply === "replace" ? "replace" : "merge";
        syncData.ctx.store.importBackupState(parsed.data, mode);
        st.importOpen = false;
        st.importDraft = "";
        st.syncFeedback = `✓ 已${mode === "replace" ? "覆盖恢复" : "合并导入"}备份数据，页面与待同步计数已实时更新！`;
        st.syncFeedbackWarn = false;
        renderUi();
      }
    });

    window.addEventListener("online", () => {
      st.online = true;
      st.feedback = "";
      renderUi();
      if (st.registration) st.registration.update().catch(() => {});
    });

    window.addEventListener("offline", () => {
      st.online = false;
      renderUi();
    });

    window.addEventListener("beforeinstallprompt", e => {
      e.preventDefault();
      st.deferredPrompt = e;
      renderUi();
    });

    window.addEventListener("appinstalled", () => {
      st.deferredPrompt = null;
      st.feedback = "已安装为独立应用，断网也可直接点击图标打开！";
      renderUi();
    });

    let registered = false;
    function startRegister() {
      if (registered) return;
      registered = true;
      registerSw();
    }

    function openPanel(focusSync) {
      st.panelOpen = true;
      renderUi();
      pollWorkerStatus();
      if (focusSync) {
        const sec = document.getElementById("offlineSyncSec");
        const bh = (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) ? "auto" : "smooth";
        if (sec) sec.scrollIntoView({ behavior: bh, block: "nearest" });
      }
    }

    function getStateSnapshot() {
      return {
        supported: st.supported,
        online: st.online,
        cacheReady: st.cacheReady,
        cachedCount: st.cachedCount,
        totalCount: st.totalCount,
        hasUpdate: st.hasUpdate,
        waitingVersion: st.waitingVersion,
        refreshing: st.refreshing,
        version: st.version,
        swScriptVersion: st.swScriptVersion,
        cacheVersion: st.cacheVersion,
        builtAt: st.builtAt,
        lastSync: st.lastSync,
        feedback: st.feedback,
        error: st.error,
      };
    }

    renderUi();
    if (!o.deferRegister) {
      startRegister();
    }

    return {
      register: startRegister,
      refresh: forceRefreshCache,
      applyUpdate: applyWaitingUpdate,
      pollStatus: pollWorkerStatus,
      reconcileVersionNotice,
      getDisplayVersionState,
      getStateSnapshot,
      getUpdateHistory: readHistory,
      getLastNotice: () => st.lastNotice,
      isOnline: () => st.online,
      openPanel,
      render: renderUi,
    };
  }

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};
  root.FE.ui.offline = { init };
})(window);
