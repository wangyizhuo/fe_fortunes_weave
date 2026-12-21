/* 探索规划地图交互（SVG 拖拽平移；缩放仅由缩放按钮控制）与 Canvas PNG / 独立 HTML 导出控制器 */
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

      const legendTxt = `万紫千红 · 探索规划（${ctxInfo.rObj.name}｜共 ${ctxInfo.spots.length} 处）  🔴P0必抢  🟠P1重点  🔵P2常规  ◇迷宫  ■商会`;
      g.font = "bold 15px sans-serif";
      const legendW = Math.min(cv.width - 32, Math.max(560, Math.ceil(g.measureText(legendTxt).width) + 28));
      g.fillStyle = "rgba(15,23,42,0.88)";
      g.fillRect(16, 16, legendW, 44);
      g.fillStyle = "#ffffff";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(legendTxt, 28, 38);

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

  function renderPinHoverCardHtml(sp, visited, exploreData) {
    const U = root.FE.utils;
    const rk = sp.route || (exploreData && exploreData.defaultRoute) || "dietrich";
    const fame = exploreData && exploreData.currentRenown;
    const feMatUrl = name => EL.buildFetopMapUrl({ routeKey: rk, fame, query: name, scope: "current" });
    const extSpotUrl = sp.feMapUrl || EL.buildFetopMapUrl({ routeKey: rk, fame, spotId: sp.fetopPinId || "", query: sp.name, scope: "all" });
    const items = sp.items || [];
    const itemsHtml = items.map(it => {
      const cls = it.tier === "P0" ? "t-P0" : (it.tier === "P1" ? "t-P1" : "t-P2");
      const exHtml = (it.exchanges || []).length
        ? `<span class="exp-ex">⇄ ${U.esc(it.exchanges.map(e => `${e.reward}（${e.place}）`).join(" / "))}</span>`
        : "";
      const extMini = sp.type !== "商会" && sp.type !== "迷宫"
        ? ` <a class="exp-ext-mini" href="${U.esc(feMatUrl(it.name))}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图搜索「${U.esc(it.name)}」">fireemblem.top↗</a>`
        : "";
      return `<div class="exph-item">
        <span class="exp-tier ${cls}">${U.esc(it.tier || "P2")}</span>
        <b>${U.esc(it.name)}</b>
        ${it.tag ? `<span class="cat-pill">${U.esc(it.tag)}</span>` : ""}
        ${it.reason ? `<span class="hint">${U.esc(it.reason)}</span>` : ""}
        ${exHtml}${extMini}
      </div>`;
    }).join("") || `<div class="hint">暂无产出明细</div>`;

    return `<div class="exph-head">
        <span class="exp-rank-big t-${U.esc(sp.priority)}">#${sp.rank}</span>
        <span class="exp-tier t-${U.esc(sp.priority)}">${U.esc(sp.priority)}</span>
        <span class="cat-pill">${U.esc(sp.type)}</span>
        <b class="exph-name">${U.esc(sp.name)}</b>
        ${visited ? `<span class="tag ok">✓ 已采集</span>` : ""}
      </div>
      <div class="exph-meta">
        ${sp.region ? `<span>${U.esc(sp.region)}</span>` : ""}
        ${sp.nearestStation ? `<span>· 最近驿站：<b>${U.esc(sp.nearestStation)}</b></span>` : ""}
        ${sp.lv ? `<span>· 推荐 Lv${sp.lv}</span>` : ""}
      </div>
      ${sp.desc ? `<div class="exph-desc">${U.esc(sp.desc)}</div>` : ""}
      <div class="exph-items">${itemsHtml}</div>
      <div class="exph-foot">
        <span>点击地图标记可固定到下方详情</span>
        ${extSpotUrl ? `<a class="exp-ext-mini" href="${U.esc(extSpotUrl)}" target="_blank" rel="noopener">交互地图定位（fireemblem.top）↗</a>` : ""}
      </div>`;
  }

  function bindExploreMapInteraction(viewEl, store, opts) {
    const getExploreData = (opts && opts.getExploreData) || (() => null);
    let dragState = null;
    let pinchState = null;
    let gestureBaseVb = null;
    let gestureRel = { rx: 0.5, ry: 0.5 };
    let pointerInMap = false;

    // 1) 创建地图点位悬浮详情卡片（与下方清单表数据完全一致）
    let hoverEl = document.getElementById("expPinHoverCard");
    if (!hoverEl) {
      hoverEl = document.createElement("div");
      hoverEl.id = "expPinHoverCard";
      hoverEl.className = "exp-hover-card";
      hoverEl.setAttribute("role", "tooltip");
      hoverEl.hidden = true;
      document.body.appendChild(hoverEl);
    }
    let hoverTimer = null;
    let hoverAnchor = null;

    function lookupSpot(spotId) {
      const data = getExploreData();
      if (!data || !data.routes || !spotId) return null;
      const rk = store.state.exploreRoute || data.defaultRoute || "dietrich";
      const rObj = data.routes[rk] || Object.values(data.routes)[0];
      return rObj && Array.isArray(rObj.spots) ? (rObj.spots.find(s => String(s.id) === String(spotId)) || null) : null;
    }

    function positionHoverCard(anchorEl) {
      if (!anchorEl || !hoverEl || hoverEl.hidden) return;
      const r = anchorEl.getBoundingClientRect();
      const cw = hoverEl.offsetWidth || 340;
      const ch = hoverEl.offsetHeight || 180;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = r.right + 12;
      if (left + cw > vw - 12) left = r.left - cw - 12;
      if (left < 12) left = Math.max(12, Math.min(vw - cw - 12, r.left));
      let top = r.top - 8;
      if (top + ch > vh - 12) top = Math.max(12, vh - ch - 12);
      if (top < 12) top = 12;
      hoverEl.style.left = Math.round(left) + "px";
      hoverEl.style.top = Math.round(top) + "px";
    }

    function hideHoverCardNow() {
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      if (hoverEl) hoverEl.hidden = true;
      hoverAnchor = null;
    }

    function scheduleHideHover() {
      if (hoverTimer) clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (hoverEl) hoverEl.hidden = true;
        hoverAnchor = null;
      }, 140);
    }

    function showPinHover(pinEl) {
      if (!pinEl || dragState || pinchState) return;
      const sp = lookupSpot(pinEl.dataset.expPin);
      if (!sp) return;
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      hoverAnchor = pinEl;
      const vis = !!(store.state.exploreVisited && store.state.exploreVisited[sp.id]);
      hoverEl.dataset.spotId = String(sp.id);
      hoverEl.innerHTML = renderPinHoverCardHtml(sp, vis, getExploreData());
      hoverEl.hidden = false;
      positionHoverCard(pinEl);
    }

    function getMapTarget(el) {
      if (!el || !el.closest) return null;
      const expWrap = el.closest("#expCanvasWrap");
      if (expWrap) {
        const svg = expWrap.querySelector("#expMapSvg");
        return svg ? { wrap: expWrap, svg, stateKey: "exploreViewBox", pinSel: "[data-exp-pin]" } : null;
      }
      const chWrap = el.closest("#chCanvasWrap");
      if (chWrap) {
        const svg = chWrap.querySelector("#chMapSvg");
        return svg ? { wrap: chWrap, svg, stateKey: "chapterViewBox", pinSel: "[data-chp-pin]" } : null;
      }
      return null;
    }

    function applyZoomOnSvg(svg, factor, clientX, clientY, stateKey) {
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const vb = (svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number);
      const mw = Number(svg.dataset.mapW) || 3328;
      const mh = Number(svg.dataset.mapH) || 2560;
      const rx = clientX != null ? (clientX - rect.left) / rect.width : 0.5;
      const ry = clientY != null ? (clientY - rect.top) / rect.height : 0.5;
      const nextVb = EL.zoomViewBoxAtPoint(vb, factor, rx, ry, mw, mh);
      svg.setAttribute("viewBox", nextVb.join(" "));
      store.state[stateKey || "exploreViewBox"] = nextVb;
      if (hoverAnchor && !hoverEl.hidden) positionHoverCard(hoverAnchor);
    }

    // 2) Hover 展开卡片（支持鼠标与键盘聚焦，且允许鼠标移入卡片内点外链）
    viewEl.addEventListener("mouseover", e => {
      if (getMapTarget(e.target)) pointerInMap = true;
      const pin = e.target.closest("[data-exp-pin]");
      if (pin) showPinHover(pin);
    });
    viewEl.addEventListener("mouseout", e => {
      const mt = getMapTarget(e.target);
      if (mt && (!e.relatedTarget || !mt.wrap.contains(e.relatedTarget))) {
        pointerInMap = false;
      }
      const pin = e.target.closest("[data-exp-pin]");
      const to = e.relatedTarget;
      if (pin && (!to || (!pin.contains(to) && !hoverEl.contains(to)))) {
        scheduleHideHover();
      }
    });
    hoverEl.addEventListener("mouseover", () => {
      if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    });
    hoverEl.addEventListener("mouseout", e => {
      const to = e.relatedTarget;
      if (!to || (!hoverEl.contains(to) && !(hoverAnchor && hoverAnchor.contains(to)))) {
        scheduleHideHover();
      }
    });
    viewEl.addEventListener("focusin", e => {
      const pin = e.target.closest("[data-exp-pin]");
      if (pin) showPinHover(pin);
    });
    viewEl.addEventListener("focusout", e => {
      if (e.target.closest("[data-exp-pin]")) scheduleHideHover();
    });
    window.addEventListener("scroll", () => {
      if (!hoverEl.hidden) hideHoverCardNow();
    }, true);
    window.addEventListener("hashchange", hideHoverCardNow);

    // 3) 仅缩放地图、不缩放整页：触控板捏合 / Ctrl+滚轮（wheel + ctrlKey/metaKey）
    viewEl.addEventListener("wheel", e => {
      const mt = getMapTarget(e.target);
      if (!mt) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const clamped = Math.max(-35, Math.min(35, e.deltaY));
        const factor = Math.exp(clamped * 0.012);
        applyZoomOnSvg(mt.svg, factor, e.clientX, e.clientY, mt.stateKey);
      }
    }, { passive: false });

    // Safari 触控板双指捏合手势（阻止整页缩放，仅缩放地图）
    let gestureStateKey = "exploreViewBox";
    viewEl.addEventListener("gesturestart", e => {
      const mt = getMapTarget(e.target);
      if (!mt) return;
      e.preventDefault();
      const rect = mt.svg.getBoundingClientRect();
      gestureStateKey = mt.stateKey;
      gestureBaseVb = (mt.svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number);
      gestureRel = {
        rx: rect.width && e.clientX != null ? (e.clientX - rect.left) / rect.width : 0.5,
        ry: rect.height && e.clientY != null ? (e.clientY - rect.top) / rect.height : 0.5,
      };
    }, { passive: false });
    viewEl.addEventListener("gesturechange", e => {
      const mt = getMapTarget(e.target);
      if (!mt || !gestureBaseVb || !e.scale) return;
      e.preventDefault();
      const mw = Number(mt.svg.dataset.mapW) || 3328;
      const mh = Number(mt.svg.dataset.mapH) || 2560;
      const nextVb = EL.zoomViewBoxAtPoint(gestureBaseVb, 1 / e.scale, gestureRel.rx, gestureRel.ry, mw, mh);
      mt.svg.setAttribute("viewBox", nextVb.join(" "));
      store.state[gestureStateKey] = nextVb;
    }, { passive: false });
    viewEl.addEventListener("gestureend", e => {
      if (gestureBaseVb) {
        e.preventDefault();
        gestureBaseVb = null;
      }
    }, { passive: false });

    // 移动端双指触控捏合缩放（阻止整页缩放，仅缩放地图）
    viewEl.addEventListener("touchstart", e => {
      const mt = getMapTarget(e.target);
      if (!mt || e.touches.length !== 2) return;
      e.preventDefault();
      dragState = null;
      hideHoverCardNow();
      const t0 = e.touches[0], t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
      pinchState = {
        svg: mt.svg,
        stateKey: mt.stateKey,
        startDist: dist,
        startVb: (mt.svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number),
      };
    }, { passive: false });
    viewEl.addEventListener("touchmove", e => {
      if (!pinchState || e.touches.length !== 2) return;
      e.preventDefault();
      const t0 = e.touches[0], t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
      const rect = pinchState.svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const rx = (midX - rect.left) / rect.width;
      const ry = (midY - rect.top) / rect.height;
      const mw = Number(pinchState.svg.dataset.mapW) || 3328;
      const mh = Number(pinchState.svg.dataset.mapH) || 2560;
      const factor = pinchState.startDist / dist;
      const nextVb = EL.zoomViewBoxAtPoint(pinchState.startVb, factor, rx, ry, mw, mh);
      pinchState.svg.setAttribute("viewBox", nextVb.join(" "));
      store.state[pinchState.stateKey] = nextVb;
    }, { passive: false });
    viewEl.addEventListener("touchend", e => {
      if (pinchState && e.touches.length < 2) pinchState = null;
    });

    // 键盘 Ctrl/Cmd + (+ / - / 0) 当指针在地图内时仅缩放地图、不缩放整页
    document.addEventListener("keydown", e => {
      if (!pointerInMap || !(e.ctrlKey || e.metaKey)) return;
      const svg = document.getElementById("chMapSvg") || document.getElementById("expMapSvg");
      if (!svg) return;
      const stateKey = svg.id === "chMapSvg" ? "chapterViewBox" : "exploreViewBox";
      if (e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_" || e.key === "0") {
        e.preventDefault();
        if (e.key === "0") {
          const data = getExploreData();
          const defVb = (data && data.defaultViewBox) || [210, 230, 2900, 2100];
          svg.setAttribute("viewBox", defVb.join(" "));
          store.state[stateKey] = defVb.slice();
        } else {
          applyZoomOnSvg(svg, (e.key === "+" || e.key === "=") ? 0.72 : 1.38, null, null, stateKey);
        }
      }
    });

    // 双击地图空白处放大
    viewEl.addEventListener("dblclick", e => {
      const mt = getMapTarget(e.target);
      if (!mt || e.target.closest(mt.pinSel)) return;
      applyZoomOnSvg(mt.svg, 0.72, e.clientX, e.clientY, mt.stateKey);
    });

    // 4) 鼠标/单指拖拽平移
    viewEl.addEventListener("pointerdown", e => {
      const mt = getMapTarget(e.target);
      if (!mt || (e.pointerType === "mouse" && e.button !== 0) || e.target.closest(mt.pinSel)) return;
      const vb = (mt.svg.getAttribute("viewBox") || "210 230 2900 2100").split(/\s+/).map(Number);
      const mw = Number(mt.svg.dataset.mapW) || 3328;
      // 触控未放大时不抢占手势，保证手机端正常上下滚屏；放大后支持单指拖动平移
      if (e.pointerType === "touch" && vb[2] >= mw * 0.86) return;
      const rect = mt.svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      hideHoverCardNow();
      dragState = { wrap: mt.wrap, svg: mt.svg, stateKey: mt.stateKey, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, vb, rect, moved: false };
      mt.wrap.classList.add("dragging");
      if (mt.wrap.setPointerCapture) {
        try { mt.wrap.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });
    document.addEventListener("pointermove", e => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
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
      store.state[dragState.stateKey] = nextVb;
    });
    const endDrag = e => {
      if (!dragState || (e && e.pointerId != null && e.pointerId !== dragState.pointerId)) return;
      dragState.wrap.classList.remove("dragging");
      dragState = null;
    };
    document.addEventListener("pointerup", endDrag);
    document.addEventListener("pointercancel", endDrag);
  }

  async function exportChapterHtml(exploreData, state, render) {
    const CL = root.FE && root.FE.chapterLogic;
    const cp = exploreData && exploreData.chapterPlan;
    if (!CL || !cp) return;
    let imgDataUrl = (exploreData && exploreData.mapImage) || "./assets/world_map.jpg";
    try {
      const img = await loadImageEl(imgDataUrl);
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth || 1664;
      cv.height = img.naturalHeight || 1280;
      cv.getContext("2d").drawImage(img, 0, 0);
      imgDataUrl = cv.toDataURL("image/jpeg", 0.82);
    } catch (_) {}
    const curTrip = state.chapterTrip || "all";
    const curPhase = curTrip !== "all" ? "all" : (state.chapterPhase || "all");
    const nodes = CL.filterChapterNodes(cp.mapNodes || [], {
      tripId: curTrip,
      trips: cp.trips,
      phase: curPhase,
      kind: state.chapterKind || "all",
      query: state.chapterQuery || "",
      hideDone: !!state.chapterHideDone,
      doneMap: state.chapterDone || {},
    });
    const segments = state.chapterShowRoutes !== false
      ? CL.filterChapterSegments(cp.routeSegments || [], nodes, { tripId: curTrip, phase: curPhase })
      : [];
    const routeObj = (exploreData && exploreData.routes && exploreData.routes[cp.routeKey || "dietrich"]) || {};
    const html = CL.buildChapterStandaloneMapHtml({
      chapterPlan: cp,
      title: `万紫千红 · ${cp.routeName}${cp.title}路线地图`,
      mapImageDataUrl: imgDataUrl,
      mapWidth: (exploreData && exploreData.mapWidth) || 3328,
      mapHeight: (exploreData && exploreData.mapHeight) || 2560,
      viewBox: state.chapterViewBox || (exploreData && exploreData.defaultViewBox),
      nodes,
      segments,
      stations: state.chapterShowStations !== false ? (routeObj.stations || []) : [],
      doneMap: state.chapterDone || {},
      detailLabels: curTrip !== "all" || curPhase !== "all",
    });
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    triggerDownload(url, `万紫千红-${cp.title}-路线地图.html`);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    state.chapterFeedback = `✓ 已导出离线独立章节路线地图 HTML（含高清底图与 ${nodes.length} 处关键点）`;
    render();
  }

  root.FE.ui.exploreMap = {
    getExploreExportContext,
    exportExplorePng,
    exportExploreHtml,
    exportChapterHtml,
    bindExploreMapInteraction,
  };
})(window);
