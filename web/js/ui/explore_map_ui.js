/* 探索规划地图交互（SVG 拖拽平移 / 滚轮缩放）与 Canvas PNG / 独立 HTML 导出控制器 */
(function (root) {
  const EL = root.FE.exploreLogic;

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  function getExploreExportContext(exploreData, state) {
    if (!exploreData) return null;
    const rk = state.exploreRoute || exploreData.defaultRoute || "dietrich";
    const rObj = exploreData.routes && exploreData.routes[rk];
    if (!rObj) return null;
    const spots = EL.filterExploreSpots(rObj.spots || [], {
      priorities: state.explorePriorities,
      types: state.exploreTypes,
      query: state.exploreQuery,
      hideVisited: state.exploreHideVisited,
      onlyBarterLack: state.exploreOnlyBarterLack,
      visitedMap: state.exploreVisited,
    });
    return { rk, rObj, spots };
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("地图底图加载失败"));
      img.src = src;
    });
  }

  function triggerDownload(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function exportExplorePng(exploreData, state, render) {
    const ctxInfo = getExploreExportContext(exploreData, state);
    if (!ctxInfo) return;
    try {
      const img = await loadImageEl(exploreData.mapImage || "./assets/world_map.jpg");
      const W = 1664, H = 1280;
      const sx = W / (exploreData.mapWidth || 3328);
      const sy = H / (exploreData.mapHeight || 2560);
      const cv = document.createElement("canvas");
      cv.width = W;
      cv.height = H;
      const g = cv.getContext("2d");
      g.drawImage(img, 0, 0, W, H);

      if (state.exploreShowStations !== false) {
        for (const st of ctxInfo.rObj.stations || []) {
          const x = st.x * sx, y = st.y * sy;
          g.fillStyle = "#0f766e";
          g.strokeStyle = "#ffffff";
          g.lineWidth = 2;
          g.fillRect(x - 8, y - 8, 16, 16);
          g.strokeRect(x - 8, y - 8, 16, 16);
          g.fillStyle = "#ffffff";
          g.font = "bold 10px sans-serif";
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText("站", x, y + 0.5);
        }
      }

      const ordered = [...ctxInfo.spots].sort((a, b) => {
        const tr = { P2: 0, P1: 1, P0: 2 };
        return (tr[a.priority] || 0) - (tr[b.priority] || 0) || (b.rank - a.rank);
      });
      for (const sp of ordered) {
        const tm = EL.TIER_META[sp.priority] || EL.TIER_META.P2;
        const vis = !!(state.exploreVisited && state.exploreVisited[sp.id]);
        const x = sp.x * sx, y = sp.y * sy;
        const r = sp.priority === "P0" ? 14 : (sp.priority === "P1" ? 11 : 8);
        g.save();
        g.globalAlpha = vis ? 0.45 : 1;
        g.beginPath();
        g.arc(x, y, r + 6, 0, Math.PI * 2);
        g.fillStyle = vis ? "rgba(100,116,139,0.22)" : tm.halo;
        g.fill();
        g.fillStyle = vis ? "#64748b" : (sp.type === "商会" ? "#b45309" : tm.color);
        g.strokeStyle = sp.type === "商会" ? "#fef08a" : "#ffffff";
        g.lineWidth = 2.5;
        g.beginPath();
        if (sp.type === "迷宫") {
          g.moveTo(x, y - r - 2);
          g.lineTo(x + r + 2, y);
          g.lineTo(x, y + r + 2);
          g.lineTo(x - r - 2, y);
          g.closePath();
        } else if (sp.type === "商会") {
          g.rect(x - r, y - r, r * 2, r * 2);
        } else {
          g.arc(x, y, r, 0, Math.PI * 2);
        }
        g.fill();
        g.stroke();
        g.fillStyle = "#ffffff";
        g.font = `bold ${sp.priority === "P0" ? 11 : 9}px sans-serif`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(vis ? "✓" : String(sp.rank), x, y + 0.5);

        if (state.exploreShowLabels !== false && !vis && (sp.priority === "P0" || (sp.priority === "P1" && sp.score >= 70))) {
          const hi = sp.highlights && sp.highlights[0] ? ` · ${sp.highlights[0]}` : "";
          const txt = `${sp.name.replace(/（(?:范|旺)达尔商会）/g, "·商")}${hi}`;
          g.font = "bold 11px sans-serif";
          const tw = Math.min(180, g.measureText(txt).width + 12);
          const lx = x > W * 0.78 ? x - r - 6 - tw : x + r + 6;
          g.fillStyle = "rgba(15,23,42,0.88)";
          g.strokeStyle = tm.color;
          g.lineWidth = 1.5;
          g.fillRect(lx, y - 10, tw, 20);
          g.strokeRect(lx, y - 10, tw, 20);
          g.fillStyle = "#ffffff";
          g.textAlign = "left";
          g.textBaseline = "middle";
          g.fillText(txt, lx + 6, y + 0.5, tw - 10);
        }
        g.restore();
      }

      g.fillStyle = "rgba(15,23,42,0.88)";
      g.fillRect(16, 16, 560, 44);
      g.fillStyle = "#ffffff";
      g.font = "bold 15px sans-serif";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(`万紫千红 · 探索规划（${ctxInfo.rObj.name}｜共 ${ctxInfo.spots.length} 处）  🔴P0必抢  🟠P1重点  🔵P2常规  ◇迷宫  ■商会`, 28, 38);

      const url = cv.toDataURL("image/png");
      triggerDownload(url, `万紫千红-探索规划-${ctxInfo.rObj.name}.png`);
      state.exploreFeedback = `✓ 已导出高清标记地图 PNG（1664×1280，共 ${ctxInfo.spots.length} 处标记）`;
      render();
    } catch (err) {
      state.exploreFeedback = "导出 PNG 失败：" + (err && err.message ? err.message : String(err));
      render();
    }
  }

  async function exportExploreHtml(exploreData, state, render) {
    const ctxInfo = getExploreExportContext(exploreData, state);
    if (!ctxInfo) return;
    let imgDataUrl = exploreData.mapImage || "./assets/world_map.jpg";
    try {
      const img = await loadImageEl(imgDataUrl);
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth || 1664;
      cv.height = img.naturalHeight || 1280;
      cv.getContext("2d").drawImage(img, 0, 0);
      imgDataUrl = cv.toDataURL("image/jpeg", 0.82);
    } catch (_) {}
    const html = EL.buildStandaloneMapHtml({
      title: `万紫千红 · 探索规划（${ctxInfo.rObj.name}）`,
      mapImageDataUrl: imgDataUrl,
      mapWidth: exploreData.mapWidth || 3328,
      mapHeight: exploreData.mapHeight || 2560,
      viewBox: state.exploreViewBox || exploreData.defaultViewBox,
      spots: ctxInfo.spots,
      stations: state.exploreShowStations !== false ? (ctxInfo.rObj.stations || []) : [],
    });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `万紫千红-探索规划-${ctxInfo.rObj.name}.html`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    state.exploreFeedback = `✓ 已导出离线独立标记地图 HTML（含内嵌高清世界底图与 ${ctxInfo.spots.length} 处优先级清单）`;
    render();
  }

  function bindExploreMapInteraction(viewEl, store) {
    let dragState = null;
    viewEl.addEventListener("mousedown", e => {
      const wrap = e.target.closest("#expCanvasWrap");
      if (!wrap || e.button !== 0 || e.target.closest("[data-exp-pin]")) return;
      const svg = wrap.querySelector("#expMapSvg");
      if (!svg) return;
      const vb = (svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number);
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      dragState = { wrap, svg, startX: e.clientX, startY: e.clientY, vb, rect, moved: false };
      wrap.classList.add("dragging");
    });
    document.addEventListener("mousemove", e => {
      if (!dragState) return;
      const dxPx = e.clientX - dragState.startX;
      const dyPx = e.clientY - dragState.startY;
      if (Math.abs(dxPx) > 3 || Math.abs(dyPx) > 3) dragState.moved = true;
      const mw = Number(dragState.svg.dataset.mapW) || 3328;
      const mh = Number(dragState.svg.dataset.mapH) || 2560;
      const [vx, vy, vw, vh] = dragState.vb;
      const nx = Math.max(0, Math.min(mw - vw, vx - (dxPx / dragState.rect.width) * vw));
      const ny = Math.max(0, Math.min(mh - vh, vy - (dyPx / dragState.rect.height) * vh));
      const nextVb = [Math.round(nx), Math.round(ny), Math.round(vw), Math.round(vh)];
      dragState.svg.setAttribute("viewBox", nextVb.join(" "));
      store.state.exploreViewBox = nextVb;
    });
    document.addEventListener("mouseup", () => {
      if (!dragState) return;
      dragState.wrap.classList.remove("dragging");
      dragState = null;
    });
    viewEl.addEventListener("wheel", e => {
      const wrap = e.target.closest("#expCanvasWrap");
      if (!wrap) return;
      const svg = wrap.querySelector("#expMapSvg");
      if (!svg) return;
      e.preventDefault();
      const mw = Number(svg.dataset.mapW) || 3328;
      const mh = Number(svg.dataset.mapH) || 2560;
      const [vx, vy, vw, vh] = (svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number);
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const rx = (e.clientX - rect.left) / rect.width;
      const ry = (e.clientY - rect.top) / rect.height;
      const factor = e.deltaY > 0 ? 1.18 : 0.84;
      const nw = Math.max(520, Math.min(mw, vw * factor));
      const nh = Math.max(400, Math.min(mh, vh * factor));
      const nx = Math.max(0, Math.min(mw - nw, vx + rx * (vw - nw)));
      const ny = Math.max(0, Math.min(mh - nh, vy + ry * (vh - nh)));
      const nextVb = [Math.round(nx), Math.round(ny), Math.round(nw), Math.round(nh)];
      svg.setAttribute("viewBox", nextVb.join(" "));
      store.state.exploreViewBox = nextVb;
    }, { passive: false });
  }

  root.FE.ui.exploreMap = {
    getExploreExportContext,
    exportExplorePng,
    exportExploreHtml,
    bindExploreMapInteraction,
  };
})(window);
