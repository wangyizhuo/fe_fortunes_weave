/* 离线访问与 PWA 安装 UI 控制器（注册 Service Worker、状态徽章、手动刷新缓存、安装提示） */
(function (root) {
  const U = root.FE.utils;
  const OL = root.FE.offlineLogic;

  function init(opts) {
    const o = opts || {};
    const getManifest = typeof o.getManifest === "function" ? o.getManifest : () => null;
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
      error: "",
      panelOpen: false,
      deferredPrompt: null,
      registration: null,
      reloading: false,
    };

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

      btn.className = "offline-pill " + info.tone;
      btn.title = info.title;
      btn.setAttribute("aria-expanded", st.panelOpen ? "true" : "false");
      labelEl.textContent = info.label;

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
        </div>`;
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

    renderUi();
    if (!o.deferRegister) {
      startRegister();
    }

    return {
      register: startRegister,
      refresh: forceRefreshCache,
      pollStatus: pollWorkerStatus,
      isOnline: () => st.online,
      render: renderUi,
    };
  }

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};
  root.FE.ui.offline = { init };
})(window);
