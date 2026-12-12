/* 离线访问、PWA 安装与离线记录同步中心 UI 控制器 */
(function (root) {
  const U = root.FE.utils;
  const OL = root.FE.offlineLogic;

  function init(opts) {
    const o = opts || {};
    const getManifest = typeof o.getManifest === "function" ? o.getManifest : () => null;
    const getSyncContext = typeof o.getSyncContext === "function" ? o.getSyncContext : () => null;
    const btn = document.getElementById("offlineBtn");
    const labelEl = document.getElementById("offlineLabel");
    const updateBtn = document.getElementById("offlineUpdateBtn");
    const installHeaderBtn = document.getElementById("installAppBtn");
    const panel = document.getElementById("offlinePanel");
    if (!btn || !labelEl || !panel) return null;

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
      refreshing: false,
      version: "",
      builtAt: "",
      storageUsage: null,
      feedback: "",
      syncFeedback: "",
      syncFeedbackWarn: false,
      importOpen: false,
      importDraft: "",
      previewOpen: false,
      error: "",
      panelOpen: false,
      deferredPrompt: null,
      registration: null,
      reloading: false,
    };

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

    function renderSyncSection(syncData) {
      if (!syncData) return "";
      const { ctx, summary } = syncData;
      const SL_SYNC = root.FE && root.FE.syncLogic;
      const pills = [];
      if (summary.doneChanges.length) pills.push(`<span class="sync-pill">已完成步骤 <b>${summary.doneChanges.length}</b></span>`);
      if (summary.classOverrides.length) pills.push(`<span class="sync-pill acc">更改转职 <b>${summary.classOverrides.length}</b></span>`);
      if (summary.examChances.length) pills.push(`<span class="sync-pill">实测考试 <b>${summary.examChances.length}</b></span>`);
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

      return `<div class="offline-sync-sec" id="offlineSyncSec">
        <div class="offline-panel-head">
          <b>📤 离线记录与同步中心</b>
          <span class="sev ${summary.hasChanges ? "soon" : "ok"}">${summary.hasChanges ? `待同步 ${summary.totalCount} 项` : "已与当前快照一致"}</span>
        </div>
        <p class="offline-panel-txt">断网时你在页面勾选升级/考试、展开步骤改选转职、修改角色属性/职业、离线观星反推种子或标记采集点，都会实时保存在本机并立刻重算路线；联网后一键复制同步包发给 AI，或导出 JSON 在手机/电脑间互传。</p>
        ${pills.length ? `<div class="sync-pills">${pills.join("")}</div>` : ""}
        ${st.syncFeedback ? `<p class="offline-panel-fb${st.syncFeedbackWarn ? " warn" : ""}">${U.esc(st.syncFeedback)}</p>` : ""}
        <div class="offline-panel-acts">
          <button type="button" class="btn pri" data-sync-copy-md>📋 复制全部离线改动给 AI 同步${summary.hasChanges ? ` (${summary.totalCount})` : ""}</button>
          <button type="button" class="btn" data-sync-export-json>💾 导出备份 JSON</button>
          <button type="button" class="btn" data-sync-import-toggle>${st.importOpen ? "收起导入" : "📂 导入恢复备份"}</button>
          <button type="button" class="btn ghost" data-sync-preview-toggle>${st.previewOpen ? "隐藏同步内容" : "👁 预览同步报告"}</button>
        </div>
        ${st.previewOpen ? `<div class="sync-box">
          <label class="sync-box-lbl">以下内容可直接全选复制发给 AI，自动写回仓库配置并重算全员路线：</label>
          <textarea class="sync-ta" readonly rows="8" data-sync-preview-ta>${U.esc(previewMd)}</textarea>
        </div>` : ""}
        ${st.importOpen ? `<div class="sync-box">
          <label class="sync-box-lbl">选择之前导出的 <code>.json</code> 备份文件，或直接粘贴备份 JSON 文本（跨手机/电脑同步）：</label>
          <div class="sync-import-row">
            <input type="file" accept=".json,application/json" data-sync-file-input>
          </div>
          <textarea class="sync-ta" rows="5" placeholder='粘贴导出的备份 JSON（含 "prog" / "info" / "stargazeSaved" 等）…' data-sync-import-ta>${U.esc(st.importDraft)}</textarea>
          <div class="offline-panel-acts">
            <button type="button" class="btn pri" data-sync-import-apply="merge">✓ 合并导入（保留本机其余记录）</button>
            <button type="button" class="btn" data-sync-import-apply="replace">↻ 完全覆盖本机记录</button>
          </div>
        </div>` : ""}
      </div>`;
    }

    function renderUi() {
      const manifest = getManifest();
      const info = OL.formatOfflineBadgeState({
        supported: st.supported,
        protocol: st.protocol,
        online: st.online,
        cacheReady: st.cacheReady,
        cachedCount: st.cachedCount,
        totalCount: st.totalCount,
        hasUpdate: st.hasUpdate,
        refreshing: st.refreshing,
        version: st.version || (manifest && manifest.version) || "",
        builtAt: st.builtAt || (manifest && manifest.builtAt) || "",
        error: st.error,
      });
      const installInfo = getInstallMode();
      const syncData = computeSyncSummary();
      const pendingCount = syncData && syncData.summary ? syncData.summary.totalCount : 0;

      btn.className = "offline-pill " + info.tone;
      btn.title = pendingCount > 0 ? `${info.title} · 本机有 ${pendingCount} 项离线改动待同步` : info.title;
      btn.setAttribute("aria-expanded", st.panelOpen ? "true" : "false");
      labelEl.textContent = pendingCount > 0 ? `${info.label} · 待同步 ${pendingCount}` : info.label;

      if (updateBtn) {
        updateBtn.hidden = !info.showUpdateBtn;
      }

      if (installHeaderBtn) {
        installHeaderBtn.hidden = !installInfo.showButton;
        if (installInfo.buttonLabel) installHeaderBtn.textContent = installInfo.buttonLabel;
      }

      panel.hidden = !st.panelOpen;
      if (!st.panelOpen) return;

      const usageTxt = st.storageUsage != null ? ` · 占用约 ${OL.formatBytes(st.storageUsage)}` : "";
      const metaParts = [];
      if (st.version || (manifest && manifest.version)) {
        metaParts.push(`缓存版本 ${U.esc(st.version || manifest.version)}`);
      }
      if (st.builtAt || (manifest && manifest.builtAt)) {
        metaParts.push(`构建于 ${U.esc(st.builtAt || manifest.builtAt)}`);
      }
      if (st.cachedCount > 0) {
        metaParts.push(`已缓存 ${st.cachedCount}${st.totalCount ? "/" + st.totalCount : ""} 个文件${U.esc(usageTxt)}`);
      }

      const installSection = installInfo.mode === "prompt"
        ? `<button type="button" class="btn pri" data-offline-install>⬇ 安装到桌面 / 主屏幕</button>`
        : `<span class="hint">${U.esc(installInfo.guide)}</span>`;

      const refreshDisabled = !st.supported || !st.online || st.refreshing;
      panel.innerHTML = `<div class="offline-panel-head">
          <b>📡 离线访问与移动 App 安装</b>
          <span class="sev ${U.esc(info.tone === "muted" ? "soon" : info.tone)}">${U.esc(info.label)}</span>
          <button type="button" class="btn ghost offline-close-btn" data-offline-close>收起</button>
        </div>
        <p class="offline-panel-txt">${U.esc(info.detail)}</p>
        ${metaParts.length ? `<p class="offline-panel-meta">${metaParts.join(" ｜ ")}</p>` : ""}
        ${st.feedback ? `<p class="offline-panel-fb">${U.esc(st.feedback)}</p>` : ""}
        <div class="offline-panel-acts">
          ${st.hasUpdate ? `<button type="button" class="btn pri" data-offline-apply-update>↻ 立即切换新版</button>` : ""}
          ${st.supported ? `<button type="button" class="btn" data-offline-refresh${refreshDisabled ? " disabled" : ""}>${st.refreshing ? "正在刷新缓存…" : "↻ 立即更新离线缓存"}</button>` : ""}
          ${installSection}
        </div>
        ${renderSyncSection(syncData)}`;
    }

    async function pollWorkerStatus() {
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
        if (res && typeof res === "object") {
          st.version = res.version || st.version;
          st.builtAt = res.builtAt || st.builtAt;
          st.cachedCount = Number(res.cachedCount || 0);
          st.totalCount = Number(res.totalCount || 0);
          st.cacheReady = Boolean(res.ready || st.cachedCount > 0);
          st.error = "";
        }
      } catch (_) {
        // 首次安装中若 worker 尚在 installing，待激活后再次同步
      }
      await refreshStorageEstimate();
      renderUi();
    }

    function applyWaitingUpdate() {
      const reg = st.registration;
      if (reg && reg.waiting) {
        st.feedback = "正在切换到新版本…";
        renderUi();
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
      } else {
        location.reload();
      }
    }

    async function forceRefreshCache() {
      if (!st.supported || !st.online || st.refreshing) return;
      st.refreshing = true;
      st.feedback = "";
      st.error = "";
      renderUi();
      try {
        if (st.registration) {
          await st.registration.update().catch(() => {});
          if (st.registration.waiting) {
            st.hasUpdate = true;
            st.refreshing = false;
            st.feedback = "发现新版本离线缓存，点击「立即切换新版」生效。";
            renderUi();
            return;
          }
        }
        const worker =
          navigator.serviceWorker.controller ||
          (st.registration && st.registration.active);
        if (worker) {
          const res = await sendSwMessage(worker, { type: "REFRESH_CACHE" }, 20000);
          st.version = res.version || st.version;
          st.builtAt = res.builtAt || st.builtAt;
          st.cachedCount = Number(res.cachedCount || st.cachedCount);
          st.totalCount = Number(res.totalCount || st.totalCount);
          st.cacheReady = Boolean(res.ready || st.cachedCount > 0);
          st.feedback = res.ok
            ? `已更新全部离线缓存（${st.cachedCount} 个文件），断网可直接使用。`
            : `已刷新 ${st.cachedCount} 个文件（部分文件暂未更新，可稍后重试）。`;
        }
      } catch (err) {
        st.error = err && err.message ? err.message : String(err);
        st.feedback = "刷新失败，请确认网络畅通后重试。";
      } finally {
        st.refreshing = false;
        await refreshStorageEstimate();
        renderUi();
      }
    }

    async function registerSw() {
      if (!st.supported) {
        renderUi();
        return;
      }
      try {
        const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
        st.registration = reg;

        if (reg.waiting && navigator.serviceWorker.controller) {
          st.hasUpdate = true;
        }

        const watchInstalling = w => {
          if (!w) return;
          w.addEventListener("statechange", () => {
            if (w.state === "installed") {
              if (navigator.serviceWorker.controller) {
                st.hasUpdate = true;
                renderUi();
              } else {
                pollWorkerStatus();
              }
            } else if (w.state === "activated") {
              pollWorkerStatus();
            }
          });
        };

        if (reg.installing) watchInstalling(reg.installing);
        reg.addEventListener("updatefound", () => watchInstalling(reg.installing));

        navigator.serviceWorker.addEventListener("controllerchange", () => {
          if (st.hasUpdate && !st.reloading) {
            st.reloading = true;
            location.reload();
            return;
          }
          pollWorkerStatus();
        });

        await navigator.serviceWorker.ready;
        await pollWorkerStatus();
      } catch (err) {
        st.error = err && err.message ? err.message : String(err);
        renderUi();
      }
    }

    btn.addEventListener("click", () => {
      st.panelOpen = !st.panelOpen;
      renderUi();
      if (st.panelOpen) pollWorkerStatus();
    });

    if (updateBtn) {
      updateBtn.addEventListener("click", applyWaitingUpdate);
    }

    if (installHeaderBtn) {
      installHeaderBtn.addEventListener("click", triggerInstall);
    }

    panel.addEventListener("input", e => {
      if (e.target.matches("[data-sync-import-ta]")) {
        st.importDraft = e.target.value;
      }
    });

    panel.addEventListener("change", e => {
      if (e.target.matches("[data-sync-file-input]")) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          st.importDraft = String(reader.result || "");
          st.syncFeedback = `已读取文件「${file.name}」，点击下方「合并导入」或「完全覆盖」即可恢复。`;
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
      if (e.target.closest("[data-offline-close]")) {
        st.panelOpen = false;
        renderUi();
        return;
      }
      if (e.target.closest("[data-offline-apply-update]")) {
        applyWaitingUpdate();
        return;
      }
      if (e.target.closest("[data-offline-refresh]")) {
        await forceRefreshCache();
        return;
      }
      if (e.target.closest("[data-offline-install]")) {
        await triggerInstall();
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
          st.syncFeedback = "无法触发下载，请点击「复制全部离线改动给 AI 同步」。";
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
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }

    renderUi();
    if (!o.deferRegister) {
      startRegister();
    }

    return {
      register: startRegister,
      refresh: forceRefreshCache,
      pollStatus: pollWorkerStatus,
      isOnline: () => st.online,
      openPanel,
      render: renderUi,
    };
  }

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};
  root.FE.ui.offline = { init };
})(window);
