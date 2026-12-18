/* 全站表格吸顶表头控制器（解决手机/平板/窄屏/PWA 横向滚动表格 thead 无法相对视口吸顶的问题） */
(function (root) {
  const SL = root.FE && root.FE.stickyHeaderLogic;
  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  const TABLE_SELECTOR = [
    "table.plan-sticky-tbl",
    "table.next-tbl",
    "table.sk-tbl",
    "table.cls-tbl",
    "table.exp-tbl",
    "table.wt-tbl",
    "table.q-tbl",
    "table.au-ov-tbl",
    "table[data-sticky-head]",
  ].join(", ");

  function init(opts) {
    if (!SL || typeof document === "undefined") {
      return { refresh() {}, update() {}, syncNow() {}, getState: () => ({ active: false }), destroy() {} };
    }
    const getViewRoot = (opts && opts.getViewRoot) || (() => document.getElementById("view"));

    // 1) 安全区探测节点（读取 --safe-top / env(safe-area-inset-top) 的实时像素值）
    let safeProbe = document.getElementById("feSafeTopProbe");
    if (!safeProbe) {
      safeProbe = document.createElement("div");
      safeProbe.id = "feSafeTopProbe";
      safeProbe.className = "fe-safe-top-probe";
      safeProbe.setAttribute("aria-hidden", "true");
      document.body.appendChild(safeProbe);
    }

    // 2) 全局唯一镜像吸顶宿主容器（挂在 body 下，render() 替换 #view 时不重建）
    let host = document.getElementById("feStickyTheadHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "feStickyTheadHost";
      host.className = "fe-sticky-thead-host";
      host.setAttribute("aria-hidden", "true");
      host.hidden = true;
      document.body.appendChild(host);
    }

    let scrollInner = host.querySelector(".fe-sticky-thead-scroll");
    if (!scrollInner) {
      scrollInner = document.createElement("div");
      scrollInner.className = "fe-sticky-thead-scroll";
      host.appendChild(scrollInner);
    }

    let entries = []; // [{ table, wrap, thead }]
    let boundWraps = [];
    let activeEntry = null;
    let activeGeo = null;
    let lastStickyTopCss = "";
    let lastTableWidth = 0;
    let lastViewportWidth = 0;
    let rafId = 0;
    let syncingScroll = false;

    function measureSafeTop() {
      const r = safeProbe.getBoundingClientRect();
      return Number.isFinite(r.height) && r.height > 0 ? Math.round(r.height * 10) / 10 : 0;
    }

    function measureStickyTop() {
      const rootEl = getViewRoot();
      const bar = rootEl ? rootEl.querySelector(".plan-sec-bar") : null;
      const barVisible = Boolean(bar && bar.offsetParent !== null);
      const barRect = barVisible ? bar.getBoundingClientRect() : null;
      const safeAreaTop = measureSafeTop();
      const stickyTop = SL.computeStickyTopOffset({ barVisible, barRect, safeAreaTop });
      const cssVal = stickyTop + "px";
      if (cssVal !== lastStickyTopCss) {
        lastStickyTopCss = cssVal;
        document.documentElement.style.setProperty("--fe-sticky-top", cssVal);
      }
      return { stickyTop, safeAreaTop, barRect, barVisible };
    }

    function findScrollWrapper(table, viewRoot) {
      let cur = table.parentElement;
      const fallback = table.parentElement;
      for (let depth = 0; depth < 3 && cur && cur !== viewRoot && cur !== document.body; depth++) {
        if (cur.classList && (cur.classList.contains("scroll") || cur.classList.contains("mx-table-wrap") || cur.classList.contains("au-tbl-wrap"))) {
          return { wrap: cur, overflowX: null, overflowY: null };
        }
        const cs = getComputedStyle(cur);
        const ox = cs.overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "clip") {
          return { wrap: cur, overflowX: ox, overflowY: cs.overflowY };
        }
        cur = cur.parentElement;
      }
      if (!fallback) return null;
      return { wrap: fallback, overflowX: null, overflowY: null };
    }

    function hideHost() {
      if (!host.hidden) host.hidden = true;
      host.removeAttribute("data-sticky-active");
      host.removeAttribute("data-sticky-table");
      activeEntry = null;
      activeGeo = null;
    }

    function syncMirrorColumnWidths(entry) {
      const mirrorTable = scrollInner.querySelector("table");
      if (!mirrorTable || !entry) return;
      const realTable = entry.table;
      const realThead = entry.thead;
      const mirrorThead = mirrorTable.querySelector("thead");
      if (!realThead || !mirrorThead) return;

      const tWidth = Math.round(realTable.getBoundingClientRect().width * 10) / 10;
      if (tWidth <= 0) return;
      lastTableWidth = tWidth;
      lastViewportWidth = window.innerWidth;
      mirrorTable.style.width = tWidth + "px";
      mirrorTable.style.minWidth = tWidth + "px";

      const realCols = realTable.querySelectorAll(":scope > colgroup > col");
      const mirrorCols = mirrorTable.querySelectorAll(":scope > colgroup > col");
      const realRows = realThead.rows;
      const mirrorRows = mirrorThead.rows;

      // 首行单行表头若存在 colgroup，按首行真实 th 宽度同步 col 宽度（覆盖 16 列固定表如 plan-matrix）
      if (realCols.length && realCols.length === mirrorCols.length && realRows.length === 1 && realRows[0].cells.length === realCols.length) {
        const rawW = [];
        for (let i = 0; i < realRows[0].cells.length; i++) {
          rawW.push(realRows[0].cells[i].getBoundingClientRect().width);
        }
        const cleaned = SL.sanitizeColumnWidths(rawW);
        for (let i = 0; i < mirrorCols.length; i++) {
          mirrorCols[i].style.width = cleaned.widths[i] + "px";
        }
      }

      // 逐行逐格锁定真实 th 像素宽度（兼容 1 行表头与 #classes 双行 rowspan/colspan 表头）
      for (let r = 0; r < realRows.length && r < mirrorRows.length; r++) {
        const rCells = realRows[r].cells;
        const mCells = mirrorRows[r].cells;
        const rawW = [];
        for (let c = 0; c < rCells.length; c++) {
          rawW.push(rCells[c].getBoundingClientRect().width);
        }
        const cleaned = SL.sanitizeColumnWidths(rawW);
        for (let c = 0; c < mCells.length && c < cleaned.widths.length; c++) {
          const wpx = cleaned.widths[c] + "px";
          mCells[c].style.width = wpx;
          mCells[c].style.minWidth = wpx;
          mCells[c].style.maxWidth = wpx;
        }
      }
    }

    function mountMirrorFor(entry) {
      const realTable = entry.table;
      const mirrorTable = document.createElement("table");
      mirrorTable.className = realTable.className;
      mirrorTable.setAttribute("data-sticky-mirror", "1");

      const cg = realTable.querySelector(":scope > colgroup");
      if (cg) {
        mirrorTable.appendChild(cg.cloneNode(true));
      }
      const clonedThead = entry.thead.cloneNode(true);
      // 移除克隆节点上的 id，避免与原表重复 id 违背 HTML 规范
      if (clonedThead.id) clonedThead.removeAttribute("id");
      clonedThead.querySelectorAll("[id]").forEach(el => el.removeAttribute("id"));
      mirrorTable.appendChild(clonedThead);

      scrollInner.innerHTML = "";
      scrollInner.appendChild(mirrorTable);
      activeEntry = entry;
      syncMirrorColumnWidths(entry);

      const cardSlug = realTable.closest("[data-slug]")?.dataset.slug || "";
      const tag = (cardSlug ? cardSlug + ":" : "") + (realTable.className.split(/\s+/)[0] || "table");
      host.setAttribute("data-sticky-table", tag);
    }

    function isInsideClosedDetails(el) {
      let cur = el;
      while (cur && cur !== document.body) {
        if (cur.tagName === "SUMMARY" && cur.parentElement && cur.parentElement.tagName === "DETAILS") {
          cur = cur.parentElement.parentElement;
          continue;
        }
        if (cur.tagName === "DETAILS" && !cur.open) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    function syncNow() {
      rafId = 0;
      if (!entries.length) {
        hideHost();
        return;
      }
      const winY = window.scrollY || window.pageYOffset || 0;
      if (winY <= 1 && !activeEntry && host.hidden && entries.every(e => !e.wrap || e.wrap.scrollTop === 0)) {
        return;
      }
      const topInfo = measureStickyTop();

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const candidates = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const table = entry.table;
        const wrap = entry.wrap;
        const thead = entry.thead;
        if (!table.isConnected || !wrap.isConnected || table.offsetParent === null || isInsideClosedDetails(table)) continue;

        if (entry.ox == null || entry.oy == null) {
          const wcs = getComputedStyle(wrap);
          entry.ox = wcs.overflowX;
          entry.oy = wcs.overflowY;
        }
        const needMirror = SL.needsFloatingMirror({
          hasTable: true,
          wrapOverflowX: entry.ox,
          wrapOverflowY: entry.oy,
          wrapScrollHeight: wrap.scrollHeight,
          wrapClientHeight: wrap.clientHeight,
          wrapScrollWidth: wrap.scrollWidth,
          wrapClientWidth: wrap.clientWidth,
        });
        if (!needMirror) continue;

        const wrapRect = wrap.getBoundingClientRect();
        const tableRect = table.getBoundingClientRect();
        const theadRect = thead.getBoundingClientRect();
        const geo = SL.computeStickyHeaderGeometry({
          wrapRect,
          tableRect,
          theadRect,
          stickyTop: topInfo.stickyTop,
          headerHeight: theadRect.height,
          scrollLeft: wrap.scrollLeft,
          viewportWidth: vw,
          viewportHeight: vh,
        });
        if (geo.active) {
          candidates.push({ entry, geo, tableTop: tableRect.top });
        }
      }

      const winner = SL.pickActiveStickyCandidate(candidates);
      if (!winner) {
        hideHost();
        return;
      }

      const { entry, geo } = winner;
      if (activeEntry !== entry) {
        mountMirrorFor(entry);
      } else {
        const curTW = Math.round(entry.table.getBoundingClientRect().width * 10) / 10;
        if (Math.abs(curTW - lastTableWidth) > 0.5 || vw !== lastViewportWidth) {
          syncMirrorColumnWidths(entry);
        }
      }

      host.style.top = geo.top + "px";
      host.style.left = geo.left + "px";
      host.style.width = geo.width + "px";
      host.hidden = false;
      host.setAttribute("data-sticky-active", "1");

      if (Math.abs(scrollInner.scrollLeft - geo.scrollLeft) > 0.5) {
        syncingScroll = true;
        scrollInner.scrollLeft = geo.scrollLeft;
        syncingScroll = false;
      }
      activeGeo = geo;
    }

    function scheduleUpdate() {
      if (rafId) return;
      rafId = root.requestAnimationFrame ? root.requestAnimationFrame(syncNow) : (setTimeout(syncNow, 0), 1);
    }

    function onWrapScroll(e) {
      if (syncingScroll) return;
      const wrap = e.currentTarget;
      if (activeEntry && activeEntry.wrap === wrap && !host.hidden) {
        syncingScroll = true;
        scrollInner.scrollLeft = wrap.scrollLeft;
        if (activeGeo) activeGeo = Object.assign({}, activeGeo, { scrollLeft: wrap.scrollLeft });
        syncingScroll = false;
      } else {
        scheduleUpdate();
      }
    }

    // 双向横向滑动同步：用户直接拖动吸顶表头也能带动下方表格左右滑
    function onMirrorScroll() {
      if (syncingScroll || !activeEntry || host.hidden) return;
      syncingScroll = true;
      activeEntry.wrap.scrollLeft = scrollInner.scrollLeft;
      if (activeGeo) activeGeo = Object.assign({}, activeGeo, { scrollLeft: scrollInner.scrollLeft });
      syncingScroll = false;
    }
    scrollInner.addEventListener("scroll", onMirrorScroll, { passive: true });

    function unbindWraps() {
      for (const w of boundWraps) {
        w.removeEventListener("scroll", onWrapScroll);
      }
      boundWraps = [];
    }

    function refresh() {
      unbindWraps();
      entries = [];
      activeEntry = null;
      activeGeo = null;

      const viewRoot = getViewRoot();
      if (!viewRoot) {
        hideHost();
        return;
      }
      const seenWraps = new Set();
      const tables = viewRoot.querySelectorAll(TABLE_SELECTOR);
      for (let i = 0; i < tables.length; i++) {
        const tbl = tables[i];
        const thead = tbl.tHead || tbl.querySelector(":scope > thead");
        if (!thead) continue;
        const wInfo = findScrollWrapper(tbl, viewRoot);
        if (!wInfo || !wInfo.wrap) continue;
        entries.push({ table: tbl, wrap: wInfo.wrap, thead, ox: wInfo.overflowX, oy: wInfo.overflowY });
        if (!seenWraps.has(wInfo.wrap)) {
          seenWraps.add(wInfo.wrap);
          wInfo.wrap.addEventListener("scroll", onWrapScroll, { passive: true });
          boundWraps.push(wInfo.wrap);
        }
      }
      hideHost();
      scheduleUpdate();
    }

    function onWinScroll() {
      scheduleUpdate();
    }

    function onWinResize() {
      lastTableWidth = 0;
      for (let i = 0; i < entries.length; i++) {
        entries[i].ox = null;
        entries[i].oy = null;
      }
      scheduleUpdate();
    }

    function onDetailsToggle(e) {
      if (e && e.target && e.target.tagName === "DETAILS") {
        scheduleUpdate();
      }
    }

    window.addEventListener("scroll", onWinScroll, { passive: true });
    window.addEventListener("resize", onWinResize, { passive: true });
    window.addEventListener("orientationchange", onWinResize, { passive: true });
    document.addEventListener("toggle", onDetailsToggle, true);

    function getState() {
      const topInfo = measureStickyTop();
      return {
        active: Boolean(activeEntry && !host.hidden && activeGeo && activeGeo.active),
        stickyTop: topInfo.stickyTop,
        safeAreaTop: topInfo.safeAreaTop,
        tableTag: host.getAttribute("data-sticky-table") || "",
        geo: activeGeo ? Object.assign({}, activeGeo) : null,
        mirrorScrollLeft: scrollInner.scrollLeft,
        wrapScrollLeft: activeEntry && activeEntry.wrap ? activeEntry.wrap.scrollLeft : 0,
        trackedCount: entries.length,
      };
    }

    function destroy() {
      if (rafId && root.cancelAnimationFrame) root.cancelAnimationFrame(rafId);
      unbindWraps();
      scrollInner.removeEventListener("scroll", onMirrorScroll);
      window.removeEventListener("scroll", onWinScroll);
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("orientationchange", onWinResize);
      document.removeEventListener("toggle", onDetailsToggle, true);
      hideHost();
    }

    const ctrl = { refresh, update: scheduleUpdate, syncNow, getState, destroy };
    root.__FE_STICKY__ = ctrl;
    return ctrl;
  }

  root.FE.ui.stickyTable = { init };
})(window);
