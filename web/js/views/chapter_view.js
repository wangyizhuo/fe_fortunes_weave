/* 当前章节具体规划视图（文字版分趟路线 + 零重叠地图版双模式，100% 数据驱动自 out/data/explore.json["chapterPlan"]） */
(function (root) {
  const U = root.FE.utils;
  const CL = root.FE.chapterLogic;

  const TRAVEL_BADGE = {
    town: { icon: "🏙", label: "城内办理（0 回合）", cls: "tm-town" },
    teleport: { icon: "🌀", label: "马兹神道之门（0 回合免费）", cls: "tm-tp" },
    carriage: { icon: "🐎", label: "合乘马车（驿站·1 回合）", cls: "tm-car" },
    walk: { icon: "🚶", label: "步行直出 / 顺路", cls: "tm-walk" },
  };

  function renderNodePinSvg(nd, selectedId, done) {
    const isSel = selectedId === nd.id;
    const isP0 = nd.priority === "P0";
    const r = isP0 ? 27 : 22;
    const fill = done ? "#64748b" : (nd.phaseColor || "#0284c7");
    const op = done ? 0.56 : 1;

    let shape = `<circle r="${r}" fill="${fill}" stroke="#ffffff" stroke-width="${isSel ? 6 : 4}"/>`;
    if (nd.kind === "主线前置" || nd.kind === "主线决战") {
      const d = r + 3;
      shape = `<polygon points="0,${-d} ${d},0 0,${d} ${-d},0" fill="${fill}" stroke="#fef08a" stroke-width="${isSel ? 6 : 4}"/>`;
    } else if (nd.kind === "大本营/外传") {
      const d = r;
      shape = `<rect x="${-d}" y="${-d}" width="${d * 2}" height="${d * 2}" rx="8" fill="${fill}" stroke="#fef08a" stroke-width="${isSel ? 6 : 4}"/>`;
    }

    const pulse = !done && (isSel || isP0)
      ? `<circle class="exp-pulse" r="${r + 13}" fill="none" stroke="${isSel ? "#facc15" : fill}" stroke-width="${isSel ? 6 : 3.8}"/>`
      : "";

    return `<g class="exp-pin chp-pin${isSel ? " sel" : ""}${done ? " vis" : ""}" data-chp-pin="${U.esc(nd.id)}" tabindex="0" role="button" aria-label="#${nd.step} ${U.esc(nd.name)}" transform="translate(${nd.x},${nd.y})" opacity="${op}">
      <circle r="${r + 10}" fill="${fill}" fill-opacity="0.22"/>
      ${pulse}
      ${shape}
      <text y="${Math.round(r * 0.34)}" text-anchor="middle" fill="#ffffff" font-size="${isP0 ? 18 : 15}" font-weight="800">${U.esc(done ? "✓" : String(nd.step))}</text>
    </g>`;
  }

  function renderLabelsLayerSvg(filteredNodes, labelMap, selectedId, doneMap) {
    const byId = {};
    for (const n of filteredNodes) byId[n.id] = n;
    // 把选中标签放最后绘制，确保在最顶层
    const items = Object.values(labelMap || {}).sort((a, b) => {
      if (a.id === selectedId) return 1;
      if (b.id === selectedId) return -1;
      return 0;
    });
    return items.map(lb => {
      const nd = byId[lb.id];
      if (!nd) return "";
      const done = CL.isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone);
      const isSel = lb.id === selectedId;
      const stroke = isSel ? "#facc15" : (done ? "#64748b" : (nd.phaseColor || "#0284c7"));
      const leader = lb.needLeader
        ? `<line class="chp-leader" x1="${lb.lineX1}" y1="${lb.lineY1}" x2="${lb.lineX2}" y2="${lb.lineY2}" stroke="#0f172a" stroke-width="5" stroke-opacity="0.6" stroke-linecap="round"/>` +
          `<line class="chp-leader" x1="${lb.lineX1}" y1="${lb.lineY1}" x2="${lb.lineX2}" y2="${lb.lineY2}" stroke="${U.esc(stroke)}" stroke-width="2.4" stroke-linecap="round"/>`
        : "";
      return `<g class="chp-lbl-item${isSel ? " sel" : ""}" data-chp-pin="${U.esc(nd.id)}" style="cursor:pointer">
        ${leader}
        <rect class="chp-lbl-box" x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="8" fill="${isSel ? "rgba(15,23,42,0.97)" : "rgba(15,23,42,0.90)"}" stroke="${U.esc(stroke)}" stroke-width="${isSel ? 3.5 : 2.1}"/>
        <text x="${lb.x + 12}" y="${lb.y + 22}" fill="${isSel ? "#fef08a" : "#ffffff"}" font-size="16" font-weight="${isSel ? "800" : "700"}">${U.esc(lb.text)}</text>
      </g>`;
    }).join("");
  }

  function renderSelectedNodeCard(nd, done, plReg) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "chapter" }) : U.esc(txt));
    if (!nd) {
      return `<div class="exp-detail empty">👆 点击章节路线图上的任意编号节点（或下方文字版任意地点缩略图/「📍 定位」按钮），即可查看该地点的行动清单、时机窗口、最近驿站与 <code>fireemblem.top</code> 交互地图深链。</div>`;
    }
    const actionsHtml = (nd.actions || []).length
      ? `<ul class="chp-act-list">${nd.actions.map(a => `<li>${lp(a)}</li>`).join("")}</ul>`
      : "";
    const barterHtml = (nd.readyBarter || []).length
      ? `<div class="chp-barter-inline"><span class="tag ok">✅ 本点立换</span> ${nd.readyBarter.map(b =>
          `<span class="chp-bchip"><span class="exp-tier t-${U.esc(b.priority)}">${U.esc(b.priority)}</span> <b>${U.esc(b.item)}</b>（${U.esc(b.costText)}）</span>`
        ).join("")}</div>`
      : "";
    const feNoteHtml = nd.feNote ? `<div class="hint" style="margin-top:4px">ℹ️ ${lp(nd.feNote)}</div>` : "";
    const thumbHtml = PL && Number.isFinite(Number(nd.x)) && Number.isFinite(Number(nd.y))
      ? PL.renderLocalThumbButton(plReg, {
          name: nd.name,
          x: nd.x,
          y: nd.y,
          kind: nd.kind,
          region: nd.region || "",
          nearestStation: nd.nearestStation || "",
          feMapUrl: nd.feMapUrl || "",
          chapterNodeId: nd.id,
          exploreSpotId: "",
        }, { width: 84, height: 58, scope: "chapter", className: "chp-det-thumb" })
      : "";

    return `<div class="exp-detail active chp-node-detail">
      <div class="exp-det-head">
        ${thumbHtml}
        <span class="exp-rank-big" style="background:${U.esc(done ? "#64748b" : (nd.phaseColor || "#0284c7"))}">${done ? "✓" : `#${nd.step}`}</span>
        <span class="exp-tier t-${U.esc(nd.priority)}">${U.esc(nd.priority)}</span>
        <span class="cat-pill">${U.esc(nd.kind)}</span>
        <h3>${U.esc(nd.name)}</h3>
        <span class="hint">${U.esc(nd.window || "")}${nd.nearestStation ? ` · 近驿站 ${lp(nd.nearestStation)}` : ""} · ${U.esc(nd.region || "")}</span>
        <span class="r">
          <label class="chk"><input type="checkbox" data-chp-done="node:${U.esc(nd.id)}" data-chp-default="${nd.defaultDone ? "1" : "0"}"${done ? " checked" : ""}> 本点已完成</label>
          ${nd.feMapUrl ? `<a class="btn pri" href="${U.esc(nd.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top 定位 ↗</a>` : ""}
          <button type="button" class="btn ghost" data-chp-focus="${U.esc(nd.id)}">地图居中</button>
        </span>
      </div>
      <p class="chp-node-sum">${lp(nd.summary)}</p>
      ${barterHtml}
      ${actionsHtml}
      ${feNoteHtml}
    </div>`;
  }

  function renderActiveTripBanner(activeTrip, nodesById, doneMap) {
    if (!activeTrip) return "";
    const tm = TRAVEL_BADGE[activeTrip.travelMode] || TRAVEL_BADGE.walk;
    const prog = CL.summarizeTripProgress(activeTrip, doneMap, nodesById);
    const chainHtml = (activeTrip.steps || []).map((st, idx) => {
      const nd = nodesById[st.nodeId];
      const done = CL.isChapterItemDone(`node:${st.nodeId}`, doneMap, nd ? nd.defaultDone : st.defaultDone);
      return `${idx > 0 ? `<span class="chp-chain-arrow">→</span>` : ""}<button type="button" class="chp-mini-step${done ? " is-done" : ""}" data-chp-focus="${U.esc(st.nodeId)}" title="${U.esc(st.action)}"><span class="chp-ms-num">${done ? "✓" : `#${nd ? nd.step : idx + 1}`}</span>${U.esc(nd ? nd.name : st.name)}</button>`;
    }).join("");
    return `<div class="chp-trip-banner" style="--trip-c:${U.esc(activeTrip.color || "#0284c7")}">
      <div class="chp-tb-top">
        <span class="chp-trip-code" style="background:${U.esc(activeTrip.color || "#0284c7")}">${U.esc(activeTrip.code)}</span>
        <b>${U.esc(activeTrip.title)}</b>
        <span class="cat-pill">${U.esc(activeTrip.window)}</span>
        <span class="cat-pill">${U.esc(activeTrip.estTurnsLabel || `${activeTrip.estTurns} 回合`)}</span>
        <span class="cat-pill">完成 ${prog.done}/${prog.total}</span>
        <button type="button" class="btn ghost chp-tb-reset" data-chp-trip="all">返回全图</button>
      </div>
      <div class="chp-tb-sub">
        <span class="chp-tm-tag ${tm.cls}">${tm.icon} ${U.esc(activeTrip.departure)}</span>
      </div>
      ${chainHtml ? `<div class="chp-tb-chain"><span class="chp-tb-clbl">本趟顺序：</span>${chainHtml}</div>` : ""}
    </div>`;
  }

  function renderMapSection(cp, exploreData, state, doneMap, plReg) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "chapter" }) : U.esc(txt));
    const phases = cp.phases || [];
    const trips = cp.trips || [];
    const allNodes = cp.mapNodes || [];
    const nodesById = {};
    for (const n of allNodes) nodesById[n.id] = n;

    const curTrip = state.chapterTrip || "all";
    const curPhase = curTrip !== "all" ? "all" : (state.chapterPhase || "all");
    const curKind = state.chapterKind || "all";
    const query = state.chapterQuery || "";
    const hideDone = !!state.chapterHideDone;
    const showRoutes = state.chapterShowRoutes !== false;
    const showLabels = state.chapterShowLabels !== false;
    const showStations = state.chapterShowStations !== false;

    const activeTripObj = curTrip !== "all" ? trips.find(t => t.id === curTrip) : null;
    const isFocused = Boolean(activeTripObj || curPhase !== "all");

    const filteredNodes = CL.filterChapterNodes(allNodes, {
      tripId: curTrip,
      trips,
      phase: curPhase,
      kind: curKind,
      query,
      hideDone,
      doneMap,
    });
    const visibleSegments = showRoutes
      ? CL.filterChapterSegments(cp.routeSegments || [], filteredNodes, { tripId: curTrip, phase: curPhase })
      : [];

    const selectedNode = filteredNodes.find(n => n.id === state.chapterSelectedId)
      || allNodes.find(n => n.id === state.chapterSelectedId)
      || (activeTripObj && activeTripObj.steps && activeTripObj.steps[0] && nodesById[activeTripObj.steps[0].nodeId])
      || filteredNodes[0]
      || null;
    const selId = selectedNode ? selectedNode.id : "";

    const routeObj = (exploreData && exploreData.routes && exploreData.routes[cp.routeKey || "dietrich"]) || {};
    const stations = routeObj.stations || [];
    const mapW = (exploreData && exploreData.mapWidth) || 3328;
    const mapH = (exploreData && exploreData.mapHeight) || 2560;
    const vb = Array.isArray(state.chapterViewBox) && state.chapterViewBox.length === 4
      ? state.chapterViewBox
      : ((exploreData && exploreData.defaultViewBox) || [210, 230, 2900, 2100]);

    // 1) 按趟次一键聚焦胶囊（主筛选）
    const tripBtns = trips.length
      ? [
          `<button type="button" class="pill${curTrip === "all" && curPhase === "all" ? " on" : ""}" data-chp-trip="all">🗺 全部路线（${allNodes.length}点）</button>`,
          ...trips.map(tr => {
            const tp = CL.summarizeTripProgress(tr, doneMap, nodesById);
            const active = curTrip === tr.id;
            return `<button type="button" class="pill${active ? " on" : ""}${tp.isAllDone ? " chp-pill-done" : ""}" data-chp-trip="${U.esc(tr.id)}" title="${U.esc(tr.title)}"><i class="chp-pdot" style="background:${U.esc(tr.color)}"></i>${U.esc(tr.shortLabel || tr.code)}${tr.estTurns > 0 ? `<small class="chp-pill-t"> ${U.esc(String(tr.estTurns))}T</small>` : ""}</button>`;
          }),
        ].join("")
      : "";

    // 2) 按阶段筛选（兼容旧逻辑 & 快速按大区看）
    const phaseBtns = [
      `<button type="button" class="pill${curPhase === "all" && curTrip === "all" ? " on" : ""}" data-chp-phase="all">全部阶段（${allNodes.length}）</button>`,
      ...phases.map(ph => {
        const cnt = allNodes.filter(n => n.phase === ph.id).length;
        return `<button type="button" class="pill${curPhase === ph.id ? " on" : ""}" data-chp-phase="${U.esc(ph.id)}" title="${U.esc(ph.desc || "")}"><i class="chp-pdot" style="background:${U.esc(ph.color)}"></i>${U.esc(ph.label)}（${cnt}）</button>`;
      }),
    ].join("");

    const kindsPresent = CL.KIND_ORDER.filter(k => allNodes.some(n => n.kind === k));
    const kindBtns = [
      `<button type="button" class="pill${curKind === "all" ? " on" : ""}" data-chp-kind="all">全部类型</button>`,
      ...kindsPresent.map(k =>
        `<button type="button" class="pill${curKind === k ? " on" : ""}" data-chp-kind="${U.esc(k)}">${U.esc(k)}</button>`
      ),
    ].join("");

    const samplePlaces = allNodes.slice(0, 4).map(n => n.name).join(" / ");
    const searchPlaceholder = samplePlaces
      ? `搜地点、外传、支线或行动关键词（如 ${samplePlaces}）…`
      : "搜地点、外传、支线或行动关键词…";

    // 路线弧线段（马兹神道之门虚线 vs 合乘马车点线 vs 徒步实线）
    const segsSvg = visibleSegments.map((s, idx) => {
      const geo = CL.computeCurvedSegmentPath(s, { index: idx });
      const isTp = geo.isTeleport;
      const isCar = geo.isCarriage;
      const isFast = geo.isFast;
      const strokeW = isFast ? (isFocused ? 5.2 : 4.2) : (isFocused ? 6.8 : 5.6);
      const strokeOp = isFast ? (isFocused ? 0.92 : 0.72) : (isFocused ? 0.98 : 0.90);
      const dashAttr = isTp ? ` stroke-dasharray="16 10"` : (isCar ? ` stroke-dasharray="8 8"` : "");
      const modeCls = isTp ? " is-tp" : (isCar ? " is-car" : " is-walk");
      const modeAttr = isTp ? "teleport" : (isCar ? "carriage" : "walk");
      let segLbl = "";
      if (showLabels && isFocused && s.label) {
        const prefix = isTp ? "🌀 " : (isCar ? "🐎 " : "");
        const lblTxt = prefix + s.label;
        const bw = CL.measureLabelTextWidth(lblTxt, 13);
        const txtFill = isTp ? "#7dd3fc" : (isCar ? "#a7f3d0" : "#fde047");
        segLbl = `<g transform="translate(${geo.mx},${geo.my})" pointer-events="none">
          <rect x="${-Math.round(bw / 2)}" y="-14" width="${bw}" height="26" rx="13" fill="rgba(15,23,42,0.88)" stroke="${U.esc(s.color)}" stroke-width="1.8"/>
          <text y="4" text-anchor="middle" fill="${txtFill}" font-size="13" font-weight="700">${U.esc(lblTxt)}</text>
        </g>`;
      }
      return `<g class="chp-seg${modeCls}" data-travel-mode="${modeAttr}">
        <path d="${geo.d}" fill="none" stroke="#0f172a" stroke-width="${strokeW + 5}" stroke-opacity="${isFast ? 0.35 : 0.50}" stroke-linecap="round"/>
        <path d="${geo.d}" fill="none" stroke="${U.esc(s.color)}" stroke-width="${strokeW}" stroke-opacity="${strokeOp}"${dashAttr} stroke-linecap="round" marker-end="url(#chArrHead)"/>
        ${segLbl}
      </g>`;
    }).join("");

    const stationsSvg = showStations
      ? stations.map(st =>
          `<g class="exp-stn" transform="translate(${st.x},${st.y})" opacity="${isFocused ? 0.92 : 0.62}" pointer-events="none">
            <rect x="-12" y="-12" width="24" height="24" rx="5" fill="#0f766e" stroke="#ffffff" stroke-width="2.2"/>
            <text y="4.5" text-anchor="middle" fill="#ffffff" font-size="13" font-weight="800">站</text>
            ${isFocused ? `<text y="26" text-anchor="middle" fill="#ccfbf1" stroke="#0f172a" stroke-width="4" paint-order="stroke" font-size="12.5" font-weight="700">${U.esc(st.name)}</text>` : ""}
          </g>`
        ).join("")
      : "";

    const drawOrder = [...filteredNodes].sort((a, b) => {
      if (a.id === selId) return 1;
      if (b.id === selId) return -1;
      return b.step - a.step;
    });
    const pinsSvg = drawOrder.map(nd =>
      renderNodePinSvg(nd, selId, CL.isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone))
    ).join("");

    // 独立顶层：零重叠确定性标签层
    const labelMap = showLabels
      ? CL.layoutChapterMapLabels(filteredNodes, {
          selectedId: selId,
          doneMap,
          mode: isFocused ? "detail" : "compact",
          mapWidth: mapW,
          mapHeight: mapH,
          fontSize: 16,
          boxHeight: 34,
        })
      : {};
    const labelsSvg = showLabels ? renderLabelsLayerSvg(filteredNodes, labelMap, selId, doneMap) : "";

    // 通用地点定位高亮标（点击任意描述里的关卡/城镇/蔬菜点/驿站时精准标注）
    const fp = state.chapterFocusPlace;
    const focusBeaconSvg = fp && Number.isFinite(Number(fp.x)) && Number.isFinite(Number(fp.y))
      ? `<g class="pl-focus-beacon" transform="translate(${fp.x},${fp.y})" pointer-events="none">
          <circle class="exp-pulse" r="44" fill="none" stroke="#facc15" stroke-width="6"/>
          <circle r="18" fill="#ef4444" stroke="#ffffff" stroke-width="4"/>
          <rect x="24" y="-18" width="${Math.max(120, String(fp.name || "").length * 19 + 28)}" height="36" rx="8" fill="rgba(15,23,42,0.95)" stroke="#facc15" stroke-width="3"/>
          <text x="36" y="6" fill="#fef08a" font-size="18" font-weight="800">📍 ${U.esc(fp.name)}</text>
        </g>`
      : "";

    const stepRowsHtml = filteredNodes.map(nd => {
      const done = CL.isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone);
      const isSel = nd.id === selId;
      const ndThumb = PL && Number.isFinite(Number(nd.x)) && Number.isFinite(Number(nd.y))
        ? PL.renderLocalThumbButton(plReg, {
            name: nd.name,
            x: nd.x,
            y: nd.y,
            kind: nd.kind,
            region: nd.region || "",
            nearestStation: nd.nearestStation || "",
            feMapUrl: nd.feMapUrl || "",
            chapterNodeId: nd.id,
            exploreSpotId: "",
          }, { width: 52, height: 36, scope: "chapter", className: "chp-row-thumb" })
        : "";
      return `<tr class="exp-row${isSel ? " on" : ""}${done ? " vis" : ""}" data-chp-row="${U.esc(nd.id)}">
        <td class="n"><span class="chp-step-pill" style="background:${U.esc(done ? "#64748b" : nd.phaseColor)}">${done ? "✓" : `#${nd.step}`}</span></td>
        <td><span class="cat-pill">${U.esc(nd.kind)}</span></td>
        <td>
          <div class="exp-row-pl">
            ${ndThumb}
            <div>
              <b>${U.esc(nd.name)}</b>
              <div class="hint">${U.esc(nd.window)}${nd.nearestStation ? ` · 近 ${U.esc(nd.nearestStation)}` : ""}</div>
            </div>
          </div>
        </td>
        <td>${lp(nd.summary)}</td>
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="node:${U.esc(nd.id)}" data-chp-default="${nd.defaultDone ? "1" : "0"}"${done ? " checked" : ""}> 已清</label>
        </td>
        <td style="white-space:nowrap">
          <button type="button" class="btn ghost" data-chp-focus="${U.esc(nd.id)}">定位</button>
          ${nd.feMapUrl ? `<a class="btn ghost" href="${U.esc(nd.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top↗</a>` : ""}
        </td>
      </tr>`;
    }).join("");

    return `<section class="card chp-map-card" id="sec-chapter-map">
      <div class="ch"><div class="ct">
        <h3>🗺 地图版 · ${U.esc(cp.title)}分趟次路线图（${filteredNodes.length}/${allNodes.length} 处关键点）</h3>
        <span class="r">
          <button type="button" class="btn" data-chp-export-html>📄 导出离线章节地图 HTML</button>
        </span>
      </div></div>
      <div class="sec">
        ${tripBtns ? `<div class="sk-filter-row chp-trip-filter-row"><span class="sk-flbl">按趟聚焦</span><div class="pills">${tripBtns}</div></div>` : ""}
        <div class="sk-filter-row"><span class="sk-flbl">按阶段看</span><div class="pills">${phaseBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">点位类型</span><div class="pills">${kindBtns}</div></div>
        <div class="toolbar" style="margin:6px 0 10px">
          <input type="search" id="chpSearch" data-chp-q value="${U.esc(query)}" placeholder="${U.esc(searchPlaceholder)}">
          <label class="chk"><input type="checkbox" data-chp-opt="routes"${showRoutes ? " checked" : ""}> 路线箭头</label>
          <label class="chk"><input type="checkbox" data-chp-opt="labels"${showLabels ? " checked" : ""}> 零重叠标签</label>
          <label class="chk"><input type="checkbox" data-chp-opt="stations"${showStations ? " checked" : ""}> 驿站路标</label>
          <label class="chk"><input type="checkbox" data-chp-opt="hideDone"${hideDone ? " checked" : ""}> 隐藏已完成</label>
        </div>

        ${renderActiveTripBanner(activeTripObj, nodesById, doneMap)}

        <div class="exp-stage">
          <div class="exp-hud">
            <button type="button" class="btn" data-chp-zoom="in">＋ 放大</button>
            <button type="button" class="btn" data-chp-zoom="out">－ 缩小</button>
            <button type="button" class="btn" data-chp-zoom="fit">🎯 适应筛选点</button>
            <button type="button" class="btn" data-chp-zoom="reset">🗺 重置视野</button>
            <span class="exp-hud-legend">
              <span class="chp-leg-line"><i class="chp-ll-dash"></i>马兹神道之门(0T)</span>
              <span class="chp-leg-line"><i class="chp-ll-dot"></i>合乘马车(1T)</span>
              <span class="chp-leg-line"><i class="chp-ll-solid"></i>顺路徒步</span>
              <span class="chp-leg-sep">|</span>
              ${phases.map(ph => `<span><i class="chp-pdot" style="background:${U.esc(ph.color)}"></i>${U.esc(ph.label.replace(/^阶段 \d+ · /, ""))}</span>`).join("")}
            </span>
          </div>
          <div class="chp-map-tip-strip">
            <span>💡 <b>看图诀窍</b>：点上方「按趟聚焦」可自动放大单趟片区；下方文字版中<b>每个地点都自带本地缩略图（悬停放大）+ 本站定位 + fireemblem.top 外链</b>！</span>
          </div>
          <div class="exp-canvas-wrap chp-canvas-wrap" id="chCanvasWrap">
            <svg id="chMapSvg" class="exp-svg" viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet" data-map-w="${mapW}" data-map-h="${mapH}">
              <defs>
                <marker id="chArrHead" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="6.2" markerHeight="6.2" orient="auto-start-reverse">
                  <path d="M0,1 L12,6 L0,11 L3,6 Z" fill="#fef08a" stroke="#0f172a" stroke-width="1"/>
                </marker>
              </defs>
              <image href="${U.esc((exploreData && exploreData.mapImage) || "./assets/world_map.jpg")}" x="0" y="0" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>
              <g class="chp-segments">${segsSvg}</g>
              <g class="exp-stations">${stationsSvg}</g>
              <g class="chp-pins">${pinsSvg}</g>
              <g class="chp-labels">${labelsSvg}</g>
              ${focusBeaconSvg}
            </svg>
          </div>
          ${renderSelectedNodeCard(selectedNode, !!(selectedNode && CL.isChapterItemDone(`node:${selectedNode.id}`, doneMap, selectedNode.defaultDone)), plReg)}
        </div>

        <details class="more" style="margin-top:10px"${state.chapterMode === "map" ? " open" : ""}>
          <summary>展开按顺序排列的 ${filteredNodes.length} 个章节地图节点速查表（含本地缩略图 · 点击即可地图定位 / 勾选）</summary>
          <div class="scroll" style="margin-top:8px">
            <table class="exp-tbl chp-tbl">
              <thead><tr><th>步</th><th>类型</th><th>地点与本地缩略图</th><th>行动摘要</th><th>进度</th><th>定位</th></tr></thead>
              <tbody>${stepRowsHtml || `<tr><td colspan="6" class="hint">当前筛选无匹配节点。</td></tr>`}</tbody>
            </table>
          </div>
        </details>
      </div>
    </section>`;
  }

  function renderItinerarySection(cp, doneMap, plReg) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "chapter" }) : U.esc(txt));
    const trips = cp.trips || [];
    if (!trips.length) return "";
    const nodesById = {};
    for (const n of cp.mapNodes || []) nodesById[n.id] = n;
    const budget = CL.summarizeTurnBudget(trips, cp.freeTurns);

    const budgetSegmentsHtml = budget.items.filter(it => it.estTurns > 0).map(it =>
      `<button type="button" class="chp-bbar-seg${it.isBuffer ? " is-buf" : ""}" data-chp-trip-jump="${U.esc(it.id)}" style="width:${it.pct}%;background:${U.esc(it.color)}" title="${U.esc(it.code)} · ${U.esc(it.shortLabel)}（${it.estTurns} 回合，占 ${it.pct}%）">
        <span>${it.pct >= 10 ? U.esc(`${it.code} ${it.estTurns}T`) : U.esc(`${it.estTurns}T`)}</span>
      </button>`
    ).join("");

    const budgetLegendHtml = budget.items.map(it =>
      `<button type="button" class="chp-bleg-item" data-chp-trip-jump="${U.esc(it.id)}"><i class="chp-pdot" style="background:${U.esc(it.color)}"></i><b>${U.esc(it.shortLabel)}</b> <span>${it.estTurns === 0 ? "0 回合" : `${it.estTurns} 回合`}</span></button>`
    ).join("");

    const milestones = cp.levelingMilestones || [];
    const milestoneHtml = milestones.length
      ? `<div class="chp-lv-box">
          <div class="chp-lv-head">
            <b>📈 ${U.esc(milestones[0])}</b>
            <a class="btn ghost" href="#next">核对全员下一步转职 →</a>
          </div>
          <div class="chp-lv-chips">
            ${milestones.slice(1).map(m => `<span class="chp-lv-chip">${U.esc(m)}</span>`).join("")}
          </div>
        </div>`
      : "";

    const tripCardsHtml = trips.map(tr => {
      const tm = TRAVEL_BADGE[tr.travelMode] || TRAVEL_BADGE.walk;
      const prog = CL.summarizeTripProgress(tr, doneMap, nodesById);
      const prepHtml = (tr.prepInTown || []).length
        ? `<div class="chp-tc-block">
            <div class="chp-tc-blbl">🎒 出发前（帝都准备）</div>
            <ul class="chp-tc-prep">${tr.prepInTown.map(x => `<li>${lp(x)}</li>`).join("")}</ul>
          </div>`
        : "";

      const stepsHtml = (tr.steps || []).map((st, idx) => {
        const nd = nodesById[st.nodeId];
        const defDone = nd ? !!nd.defaultDone : !!st.defaultDone;
        const done = CL.isChapterItemDone(`node:${st.nodeId}`, doneMap, defDone);
        const stThumb = PL && nd && Number.isFinite(Number(nd.x)) && Number.isFinite(Number(nd.y))
          ? PL.renderLocalThumbButton(plReg, {
              name: nd.name,
              x: nd.x,
              y: nd.y,
              kind: nd.kind,
              region: nd.region || "",
              nearestStation: nd.nearestStation || "",
              feMapUrl: nd.feMapUrl || st.feMapUrl || "",
              chapterNodeId: nd.id,
              exploreSpotId: "",
            }, { width: 58, height: 40, scope: "chapter", className: "chp-step-thumb" })
          : "";
        return `<li class="chp-tstep${done ? " is-done" : ""}">
          <div class="chp-tstep-idx" style="background:${U.esc(done ? "#64748b" : tr.color)}">${done ? "✓" : (nd ? `#${nd.step}` : idx + 1)}</div>
          ${stThumb}
          <div class="chp-tstep-body">
            <div class="chp-tstep-top">
              <label class="chk"><input type="checkbox" data-chp-done="node:${U.esc(st.nodeId)}" data-chp-default="${defDone ? "1" : "0"}"${done ? " checked" : ""}> <b>${U.esc(nd ? nd.name : st.name)}</b></label>
              ${nd && nd.kind ? `<span class="cat-pill">${U.esc(nd.kind)}</span>` : ""}
              ${done ? `<span class="tag ok">已清</span>` : ""}
              <span class="chp-tstep-acts">
                <button type="button" class="exp-place-btn" data-chp-jump="${U.esc(st.nodeId)}">📍 本站定位</button>
                ${st.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(st.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top↗</a>` : ""}
              </span>
            </div>
            <div class="chp-tstep-desc">${lp(st.action)}</div>
          </div>
        </li>`;
      }).join("");

      const rewardsHtml = (tr.rewards || []).length
        ? `<div class="chp-tc-rewards">
            <span class="chp-tc-rlbl">🏆 本趟收获</span>
            ${tr.rewards.map(r => `<span class="chp-rchip">${lp(r)}</span>`).join("")}
          </div>`
        : "";

      const tipHtml = tr.tip ? `<div class="chp-tc-tip">💡 ${lp(tr.tip)}</div>` : "";

      return `<article class="chp-trip-card${prog.isAllDone ? " is-all-done" : ""}" id="chp-trip-${U.esc(tr.id)}" style="--trip-c:${U.esc(tr.color)}">
        <header class="chp-tc-head">
          <div class="chp-tc-title-row">
            <span class="chp-trip-code" style="background:${U.esc(tr.color)}">${U.esc(tr.code)}</span>
            <h4>${lp(tr.title)}</h4>
          </div>
          <div class="chp-tc-meta">
            <span class="cat-pill">🗓 ${U.esc(tr.window)}</span>
            ${tr.departDate ? `<span class="cat-pill">🚀 出发 ${U.esc(tr.departDate)}</span>` : ""}
            ${tr.returnByDate ? `<span class="cat-pill">🏠 回城 ${U.esc(tr.returnByDate)}</span>` : ""}
            ${tr.weeklyCycleTag ? `<span class="cat-pill">${U.esc(tr.weeklyCycleTag)}</span>` : ""}
            <span class="cat-pill">⏱ ${U.esc(tr.estTurnsLabel || `${tr.estTurns} 回合`)}</span>
            ${tr.estLevels ? `<span class="cat-pill">✨ ${U.esc(tr.estLevels)}</span>` : ""}
            <span class="cat-pill${prog.isAllDone ? " chp-pill-ok" : ""}">进度 ${prog.done}/${prog.total}</span>
            <button type="button" class="btn pri chp-tc-mapbtn" data-chp-trip-jump="${U.esc(tr.id)}">🗺 地图看这趟</button>
          </div>
        </header>
        <div class="chp-tc-dep">
          <span class="chp-tm-tag ${tm.cls}">${tm.icon} ${tm.label}</span>
          <span class="chp-tc-deptxt">${lp(tr.departure)}</span>
        </div>
        ${prepHtml}
        <div class="chp-tc-block">
          <div class="chp-tc-blbl">🧭 路线执行顺序</div>
          <ol class="chp-step-chain">${stepsHtml}</ol>
        </div>
        ${rewardsHtml}
        ${tipHtml}
      </article>`;
    }).join("");

    return `<section class="card chp-itin-card" id="sec-chp-itinerary">
      <div class="ch"><div class="ct">
        <h3>🧭 一、文字版 · 分趟次实操路线规划（${U.esc(cp.freeTurns)} 回合照顺序走）</h3>
        <span class="r"><span class="hint">前 4 趟实操约 <b>${budget.actionTurns}</b> 回合 · 剩余约 <b>${budget.bufferTurns}</b> 回合机动缓冲</span></span>
      </div></div>
      <div class="sec">
        <div class="chp-budget-box">
          <div class="chp-budget-hd">
            <b>⏱ ${U.esc(cp.freeTurns)} 回合全程预算分配</b>
            <span class="hint">点击任意色块可直接聚焦对应趟次地图</span>
          </div>
          <div class="chp-bbar" role="img" aria-label="160 回合分趟预算条">${budgetSegmentsHtml}</div>
          <div class="chp-bleg">${budgetLegendHtml}</div>
        </div>
        ${milestoneHtml}
        <div class="chp-trip-list">${tripCardsHtml}</div>
      </div>
    </section>`;
  }

  function renderTextSection(cp, state, doneMap, plReg) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "chapter" }) : U.esc(txt));
    const nodesById = {};
    for (const n of cp.mapNodes || []) nodesById[n.id] = n;
    const nodeThumb = (nodeId) => {
      const nd = nodeId ? nodesById[nodeId] : null;
      if (!PL || !nd || !Number.isFinite(Number(nd.x)) || !Number.isFinite(Number(nd.y))) return "";
      return PL.renderLocalThumbButton(plReg, {
        name: nd.name,
        x: nd.x,
        y: nd.y,
        kind: nd.kind,
        region: nd.region || "",
        nearestStation: nd.nearestStation || "",
        feMapUrl: nd.feMapUrl || "",
        chapterNodeId: nd.id,
        exploreSpotId: "",
      }, { width: 52, height: 36, scope: "chapter", className: "chp-tbl-thumb" });
    };

    const allCal = cp.calendarMarks || [];
    const curCal = allCal.filter(c => c.markLevel !== "preview");
    const preCal = allCal.filter(c => c.markLevel === "preview");

    // 可视化 9 月 & 本章关键日期横向速览条
    const calStripHtml = curCal.length
      ? `<div class="chp-cal-strip">
          ${curCal.map(item => {
            const done = !!doneMap[`cal:${item.id}`];
            const lvl = item.markLevel || "must";
            const shortDate = String(item.date || "").replace(/（.*）/, "").trim();
            const shortTitle = String(item.title || "").split("（")[0].slice(0, 26);
            return `<button type="button" class="chp-cal-chip m-${U.esc(lvl)}${done ? " is-done" : ""}" ${item.nodeId ? `data-chp-jump="${U.esc(item.nodeId)}"` : ""} title="${U.esc(item.title)}">
              <span class="chp-cc-date">${U.esc(shortDate)}</span>
              <span class="chp-cc-txt">${U.esc(shortTitle)}${String(item.title || "").split("（")[0].length > 26 ? "…" : ""}</span>
            </button>`;
          }).join("")}
        </div>`
      : "";

    const renderCalRows = list => list.map(item => {
      const done = !!doneMap[`cal:${item.id}`];
      const mm = CL.MARK_META[item.markLevel] || CL.MARK_META.must;
      return `<tr class="chp-cal-row m-${U.esc(item.markLevel || "must")}${done ? " vis" : ""}">
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="cal:${U.esc(item.id)}"${done ? " checked" : ""}> <b>${U.esc(item.date)}</b></label>
          <div style="margin-top:3px"><span class="sev ${U.esc(mm.tone)}">${U.esc(mm.label)}</span> <span class="cat-pill">${U.esc(item.chapterTag || "")}</span></div>
        </td>
        <td>
          <b>${lp(item.title)}</b>
          ${item.detail ? `<div class="hint" style="margin-top:3px;line-height:1.55">${lp(item.detail)}</div>` : ""}
        </td>
        <td>
          <div class="exp-row-pl">
            ${nodeThumb(item.nodeId)}
            <div>
              <div>${lp(item.where || "")}</div>
              <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
                ${item.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(item.nodeId)}">📍 地图定位</button>` : ""}
                ${item.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(item.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top↗</a>` : ""}
              </div>
            </div>
          </div>
        </td>
      </tr>`;
    }).join("");

    // 外传表（本章 + 后续预告）
    const curParas = (cp.paralogues || []).filter(p => p.scope === "current");
    const upParas = (cp.paralogues || []).filter(p => p.scope !== "current");
    const upPreviewText = upParas.map(p => `${p.owner}`).join(" / ");
    const renderParaRows = list => list.map(p => {
      const done = !!doneMap[`para:${p.id}`];
      const isOneDay = String(p.acceptWindow || "").includes("仅");
      return `<tr class="${isOneDay ? "exp-gap-p0" : ""}${done ? " vis" : ""}">
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="para:${U.esc(p.id)}"${done ? " checked" : ""}> <b>${U.esc(p.code)} 《${U.esc(p.title)}》</b></label>
          <div class="hint">${U.esc(p.owner)} · ${U.esc(p.chapter)}</div>
        </td>
        <td>
          <div><b>${U.esc(p.acceptWindow)}</b></div>
          <div class="hint">截止：${U.esc(p.deadline)}</div>
          <div class="chp-tip-line">${U.esc(p.calendarTip)}</div>
        </td>
        <td>
          <div class="exp-row-pl">
            ${nodeThumb(p.nodeId)}
            <div>
              <div>接取：${lp(p.npcAndPlace)}</div>
              <div>战斗：<b>${lp(p.battlePlace)}</b></div>
              <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
                ${p.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(p.nodeId)}">📍 地图</button>` : ""}
                ${p.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(p.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top↗</a>` : ""}
              </div>
              ${p.feNote ? `<div class="hint">${lp(p.feNote)}</div>` : ""}
            </div>
          </div>
        </td>
        <td>
          <div>${U.esc(p.rewards)}</div>
          <div class="hint">解锁：<b>${U.esc(p.unlocks)}</b></div>
          <div class="hint">策略：${lp(p.planAction)}</div>
        </td>
      </tr>`;
    }).join("");

    // 招募规划
    const recListAll = cp.recruits || [];
    const recGroups = CL.groupRecruits(recListAll);
    const curRenownLabel = cp.currentRenown != null ? `Lv${cp.currentRenown}` : "";
    const supReqList = recListAll.filter(r => r.support != null);
    const supMetCount = supReqList.filter(r => r.supportDone).length;
    const renderRecGroup = (title, tone, list) => {
      if (!list.length) return "";
      const rows = list.map(r => {
        const done = CL.isChapterItemDone(`rec:${r.id}`, doneMap, !!r.isRecruited);
        const tierCls = r.tier === "必招" || r.tier === "必做前置" ? "t-P0" : (r.tier === "满足" ? "t-P1" : "t-P2");
        const parts = [];
        if (r.renown != null) {
          parts.push(r.renownMet
            ? `<span class="ok">名声 Lv${U.esc(String(r.renown))} ✓</span>`
            : `名声 Lv${U.esc(String(r.renown))}`);
        }
        if (r.support != null) {
          const hasCur = r.currentSupport != null;
          if (r.supportDone) {
            parts.push(`<span class="ok">支援 Lv${U.esc(String(r.support))} ✓${hasCur ? `（现 Lv${U.esc(String(r.currentSupport))}）` : ""}</span>`);
          } else if (hasCur) {
            const gap = Math.max(0, r.support - r.currentSupport);
            parts.push(`支援 Lv${U.esc(String(r.support))}（现 Lv${U.esc(String(r.currentSupport))}${gap > 0 ? `，差 ${gap}` : ""}）`);
          } else {
            parts.push(`支援 Lv${U.esc(String(r.support))}`);
          }
        }
        const reqHtml = parts.length ? parts.join(" · ") : "剧情/支线触发";
        const sevTone = r.statusCode === "ready" || r.statusCode === "recruited"
          ? "ok"
          : (r.statusCode === "wait_quest" || r.statusCode === "future_quest" || r.supportDone ? "soon" : "muted");
        return `<tr class="${done ? " vis" : ""}">
          <td style="white-space:nowrap">
            <label class="chk"><input type="checkbox" data-chp-done="rec:${U.esc(r.id)}" data-chp-default="${r.isRecruited ? "1" : "0"}"${done ? " checked" : ""}${r.isRecruited ? " disabled" : ""}> <b>${U.esc(r.name)}</b></label>
            <span class="exp-tier ${tierCls}" style="margin-left:4px">${U.esc(r.tier)}</span>
          </td>
          <td style="white-space:nowrap"><span class="sev ${sevTone}">${U.esc(r.statusLabel)}</span></td>
          <td><b>${reqHtml}</b><div class="hint">附加条件：${lp(r.cond)}</div></td>
          <td>${lp(r.note)}</td>
          <td style="white-space:nowrap">
            <div style="display:flex;align-items:center;gap:4px">
              ${nodeThumb(r.nodeId)}
              ${r.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(r.nodeId)}">📍 地图</button>` : ""}
              ${r.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(r.feMapUrl)}" target="_blank" rel="noopener">外图↗</a>` : ""}
            </div>
          </td>
        </tr>`;
      }).join("");
      return `<div class="chp-rec-grp">
        <h4 class="chp-sub-h ${U.esc(tone)}">${U.esc(title)}（${list.length} 人）</h4>
        <div class="scroll"><table class="exp-tbl chp-tbl">
          <thead><tr><th>角色与评级</th><th>当前状态</th><th>名声 / 支援 / 条件</th><th>行动建议</th><th>定位</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </div>`;
    };

    // 支线与挑战状
    const questRows = (cp.quests || []).map(q => {
      const done = CL.isChapterItemDone(`quest:${q.id}`, doneMap, q.defaultDone);
      return `<tr class="${q.priority === "P0" && !done ? "exp-gap-p0" : ""}${done ? " vis" : ""}">
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="quest:${U.esc(q.id)}" data-chp-default="${q.defaultDone ? "1" : "0"}"${done ? " checked" : ""}> <span class="exp-tier t-${U.esc(q.priority)}">${U.esc(q.priority)}</span> <b>${U.esc(q.title)}</b></label>
          <div><span class="cat-pill">${U.esc(q.kind)}</span> <span class="hint">期限 ${U.esc(q.deadline)}</span></div>
        </td>
        <td>
          <div class="exp-row-pl">
            ${nodeThumb(q.nodeId)}
            <div>
              <div>接取：${lp(q.acceptAt)}</div>
              <div>目的地：<b>${lp(q.place)}</b></div>
              <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
                ${q.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(q.nodeId)}">📍 地图定位</button>` : ""}
                ${q.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(q.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top↗</a>` : ""}
              </div>
            </div>
          </div>
        </td>
        <td><b>${U.esc(q.rewards)}</b><div class="hint">${lp(q.note)}</div></td>
      </tr>`;
    }).join("");

    const barterBarHtml = (cp.readyBarterNow || []).length
      ? `<div class="exp-ready-bar" style="margin-bottom:10px">
          <span class="exp-ready-tag">✅ 库存已齐 · 本章立换范达尔商会道具（实时联动探索库存）</span>
          <div class="exp-ready-list">${cp.readyBarterNow.map(b =>
            `<span class="exp-ready-item"><span class="exp-tier t-${U.esc(b.priority)}">${U.esc(b.priority)}</span> ${b.weaponTier ? `<span class="ctier ctier-${U.esc(b.weaponTier)}">${U.esc(b.weaponTier)}</span> ` : ""}<b>${U.esc(b.item)}</b>（${U.esc(b.costText)}）@ ${lp(b.place)}</span>`
          ).join("")}</div>
        </div>`
      : "";

    function renderWeeklyScheduleSection(cpObj, dm) {
      const wk = cpObj && cpObj.weeklySchedule;
      if (!wk || !Array.isArray(wk.cycles) || !wk.cycles.length) return "";
      const summary = CL.summarizeWeeklySchedule(wk, dm);
      const rulesHtml = (wk.rulePoints || []).length
        ? `<ul class="chp-wk-rules">${wk.rulePoints.map(r => `<li>${lp(r)}</li>`).join("")}</ul>`
        : "";
      const specialHtml = (wk.specialDays || []).length
        ? `<div class="chp-wk-special">${wk.specialDays.map(d => `<span class="cat-pill">⭐ ${lp(d)}</span>`).join("")}</div>`
        : "";
      const cardsHtml = summary.cycles.map(cy => {
        const tripBtns = (cy.tripBadges || []).map(tb =>
          `<button type="button" class="exp-spot-chip" data-chp-trip-jump="${U.esc(tb.id)}" style="border-left:3px solid ${U.esc(tb.color)}">${U.esc(tb.code)}</button>`
        ).join("");
        const checklist = (cy.halfPriceChecklist || []).map(x => `<li>${lp(x)}</li>`).join("");
        return `<article class="chp-wk-card${cy.done ? " is-done" : ""}">
          <header class="chp-wk-hd">
            <label class="chk"><input type="checkbox" data-chp-done="week:${U.esc(cy.id)}" data-chp-default="${cy.defaultDone ? "1" : "0"}"${cy.done ? " checked" : ""}> <b>${U.esc(cy.weekLabel)}</b></label>
            <span class="cat-pill">${U.esc(cy.dateSpan)}</span>
          </header>
          <div class="chp-wk-dates">
            <span class="cat-pill">🏛 枢纽：${lp(cy.hubWindow)}</span>
            <span class="cat-pill">🚀 ${lp(cy.departWindow)}</span>
            <span class="cat-pill">🏠 ${lp(cy.returnWindow)}</span>
          </div>
          ${checklist ? `<ul class="chp-wk-list">${checklist}</ul>` : ""}
          <footer class="chp-wk-foot">
            <span class="hint">${lp(cy.focus)}</span>
            ${tripBtns ? `<div class="chp-wk-trips">${tripBtns}</div>` : ""}
          </footer>
        </article>`;
      }).join("");
      return `<section class="card" id="sec-chp-weekly" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>📆 1.5、每周半价训练 &amp; 周日出发→13天周六回城排期（共 ${summary.total} 周 · 已清 ${summary.done}/${summary.total}）</h3>
          <span class="r"><span class="hint">周日 06:00 刷新｜周六/日半价训练｜周日半价吃饭</span></span>
        </div></div>
        <div class="sec">
          ${wk.headline ? `<div class="chp-wk-banner"><b>${U.esc(wk.headline)}</b>${rulesHtml}</div>` : ""}
          ${specialHtml}
          <div class="chp-wk-grid">${cardsHtml}</div>
        </div>
      </section>`;
    }

    const boss = cp.bossPrep || {};
    const routineHtml = (cp.weeklyRoutine || []).map(x => `<li>${lp(x)}</li>`).join("");
    const bossTipsHtml = (boss.tips || []).map(x => `<li>${lp(x)}</li>`).join("");

    return `<div class="chp-text-wrap" id="sec-chapter-text">
      ${renderItinerarySection(cp, doneMap, plReg)}

      ${renderWeeklyScheduleSection(cp, doneMap)}

      <section class="card" id="sec-chp-calendar" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>📅 二、9 月外传死线与日历必标时间轴（${U.esc(cp.dateRange)}）</h3>
          <span class="r"><span class="hint">标红日期务必提前在游戏内日历打标记</span></span>
        </div></div>
        <div class="sec">
          ${calStripHtml}
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>关键日期与标记级别</th><th>必做事项与防坑说明</th><th>地点与本地缩略图</th></tr></thead>
            <tbody>${renderCalRows(curCal)}</tbody>
          </table></div>
          ${preCal.length ? `<details class="more" style="margin-top:10px">
            <summary>展开下章（第 10~11 章）${preCal.length} 条提前标记日历预告</summary>
            <div class="scroll" style="margin-top:8px"><table class="exp-tbl chp-tbl">
              <thead><tr><th>关键日期与标记级别</th><th>必做事项与防坑说明</th><th>地点与本地缩略图</th></tr></thead>
              <tbody>${renderCalRows(preCal)}</tbody>
            </table></div>
          </details>` : ""}
        </div>
      </section>

      <section class="card" id="sec-chp-paralogues" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>⚔️ 三、外传全规划（本章 ${curParas.length} 场${upParas.length ? ` + 后续 ${upParas.length} 场提前预警` : ""}）</h3>
          <span class="r"><span class="hint">优先对齐限时窗口，解锁招募与后续羁绊</span></span>
        </div></div>
        <div class="sec">
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>外传与主角</th><th>接受窗口与日历标记</th><th>接取与战斗地（含缩略图）</th><th>报酬、解锁与策略</th></tr></thead>
            <tbody>${renderParaRows(curParas)}</tbody>
          </table></div>
          ${upParas.length ? `<details class="more" style="margin-top:10px">
            <summary>展开后续章节 ${upParas.length} 场外传提前标记日历（${U.esc(upPreviewText)}）</summary>
            <div class="scroll" style="margin-top:8px"><table class="exp-tbl chp-tbl">
              <thead><tr><th>外传与主角</th><th>接受窗口与日历标记</th><th>接取与战斗地（含缩略图）</th><th>报酬、解锁与策略</th></tr></thead>
              <tbody>${renderParaRows(upParas)}</tbody>
            </table></div>
          </details>` : ""}
        </div>
      </section>

      <section class="card" id="sec-chp-recruits" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>🤝 四、本章招募规划（实时同步名声 ${U.esc(curRenownLabel || "?")} 与已刷支援记录）</h3>
          <span class="r">
            ${supReqList.length ? `<span class="tag ok">✓ 亲密度已达标 ${supMetCount}/${supReqList.length} 人</span>` : ""}
            <a class="btn ghost" href="#meal">去吃饭规划刷支援 →</a>
          </span>
        </div></div>
        <div class="sec">
          ${renderRecGroup("✅ 现在就能立刻挖角（名声与支援均已达标）", "ok", recGroups.now)}
          ${renderRecGroup(`⏳ 名声已够 ${curRenownLabel} · 补支援 / 外传 / 道具即挖`, "soon", recGroups.prep)}
          ${renderRecGroup("🌱 后续章节 / 第 2 部提前铺路", "muted", recGroups.future)}
        </div>
      </section>

      <section class="card" id="sec-chp-quests" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>📜 五、本章支线、名声挑战状与立换装备</h3>
          <span class="r"><a class="btn ghost" href="#explore">去全图素材与商会 →</a></span>
        </div></div>
        <div class="sec">
          ${barterBarHtml}
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>任务 / 挑战状与期限</th><th>接取与目的地（含缩略图）</th><th>报酬与说明</th></tr></thead>
            <tbody>${questRows}</tbody>
          </table></div>
        </div>
      </section>

      <section class="card" id="sec-chp-prep" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>🛡 六、${U.esc(cp.freeTurns)} 回合每周例行 &amp; 主线终战备战（${lp(boss.battleName || "")}）</h3>
          <span class="r"><a class="btn pri" href="#next">核对全员下一步转职 →</a></span>
        </div></div>
        <div class="sec chp-prep-grid">
          <div class="chp-prep-box">
            <h4>📆 每周固定例行节奏</h4>
            <ul class="chp-act-list">${routineHtml}</ul>
          </div>
          <div class="chp-prep-box">
            <h4>⚔️ 主线终战要点（出击上限 ${U.esc(boss.deployLimit || cp.deployLimit || 7)} 人）</h4>
            <ul class="chp-act-list">${bossTipsHtml}</ul>
          </div>
        </div>
      </section>
    </div>`;
  }

  function renderChapterView(exploreData, state) {
    const cp = exploreData && exploreData.chapterPlan;
    if (!cp) {
      return `<p class="lede">当前章节规划数据加载中…</p>`;
    }
    const PL = root.FE.placeLinksLogic;
    const plReg = PL ? PL.buildPlaceRegistry(exploreData, cp.routeKey || "dietrich") : null;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "chapter" }) : U.esc(txt));
    const doneMap = (state && state.chapterDone) || {};
    const mode = (state && state.chapterMode) || "both"; // both | map | text
    const prog = CL.summarizeChapterProgress(cp, doneMap);
    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM ? PM.renderCommentBtn(state, `chapter:${cp.id}`, `当前章节规划 · ${cp.title}`, { compact: true }) : "";

    const alertsHtml = (cp.criticalAlerts || []).map(a => `
      <div class="chp-alert sev-${U.esc(a.severity || "soon")}">
        <div class="chp-alert-hd">
          <b>${lp(a.title)}</b>
          ${a.nodeId ? `<button type="button" class="btn ghost" data-chp-jump="${U.esc(a.nodeId)}">📍 在地图查看</button>` : ""}
        </div>
        <p>${lp(a.body)}</p>
      </div>
    `).join("");

    const modeTabs = [
      { id: "both", label: "⚡ 地图 + 文字总览" },
      { id: "map", label: "🗺 仅看地图版" },
      { id: "text", label: "📝 仅看文字版" },
    ].map(m => `<button type="button" class="pill${mode === m.id ? " on" : ""}" data-chp-mode="${m.id}" aria-pressed="${mode === m.id ? "true" : "false"}">${U.esc(m.label)}</button>`).join("");

    const jumpLinks = [];
    if (mode === "both" || mode === "map") jumpLinks.push({ id: "sec-chapter-map", label: "🗺 路线图" });
    if (mode === "both" || mode === "text") {
      if ((cp.trips || []).length) jumpLinks.push({ id: "sec-chp-itinerary", label: "🧭 分趟路线" });
      if (cp.weeklySchedule && (cp.weeklySchedule.cycles || []).length) jumpLinks.push({ id: "sec-chp-weekly", label: "📆 半价排期" });
      jumpLinks.push(
        { id: "sec-chp-calendar", label: "📅 9月日历" },
        { id: "sec-chp-paralogues", label: "⚔️ 外传" },
        { id: "sec-chp-recruits", label: "🤝 招募" },
        { id: "sec-chp-quests", label: "📜 支线" },
        { id: "sec-chp-prep", label: "🛡 备战" }
      );
    }
    const jumpBarHtml = jumpLinks.length
      ? `<div class="chp-jump-bar" aria-label="章节内快速定位">${jumpLinks.map(l =>
          `<button type="button" class="chp-jump-chip" data-chp-scroll="${U.esc(l.id)}">${U.esc(l.label)}</button>`
        ).join("")}</div>`
      : "";

    const fb = state && state.chapterFeedback
      ? `<div class="exp-toast" style="margin-top:8px">${U.esc(state.chapterFeedback)}</div>`
      : "";

    const sc = cp.summaryCounts || {};
    const tripCount = sc.tripCount || (cp.trips || []).length;
    const phaseCount = (cp.phases || []).length;
    const upParaCount = sc.upcomingParalogues || sc.upcomingParalogueCount || 0;
    const p0QuestCount = (cp.quests || []).filter(q => q.priority === "P0").length;

    return `
      <section class="card chp-hero-card" id="sec-chapter-hero" data-cmt-target="chapter:${U.esc(cp.id)}" data-cmt-label="当前章节规划 · ${U.esc(cp.title)}">
        <div class="ch"><div class="ct">
          <h3>📌 ${U.esc(cp.routeName)} · ${U.esc(cp.part)} ${U.esc(cp.title)}</h3>
          <span class="r">
            <span class="cat-pill">自由行动 ${U.esc(cp.freeTurns)} 回合</span>
            <span class="cat-pill">${U.esc(cp.dateRange)}</span>
            <span class="cat-pill">当前名声 Lv${U.esc(cp.currentRenown ?? "?")}</span>
            <span class="cat-pill">出击 ${U.esc(cp.deployLimit)} 人</span>
            ${cmtBtn}
          </span>
        </div></div>
        <div class="sec">
          <p class="chp-hero-sum">${lp(cp.summary)}</p>
          <div class="chp-kpi-row">
            <div class="chp-kpi"><span>核心进度</span><b>${prog.coreDone} / ${prog.coreTotal}</b><small>${prog.pct}%</small></div>
            <div class="chp-kpi"><span>本章外传</span><b>${prog.paralogues.done} / ${prog.paralogues.total}</b><small>${upParaCount ? `另有 ${upParaCount} 场后续预告` : "全清必做"}</small></div>
            <div class="chp-kpi"><span>支线与挑战状</span><b>${prog.quests.done} / ${prog.quests.total}</b><small>${p0QuestCount ? `含 ${p0QuestCount} 项 P0 必清` : "含名声挑战状"}</small></div>
            <div class="chp-kpi"><span>本章可挖角色</span><b>${prog.recruits.done} / ${prog.recruits.total}</b><small>立挖 ${sc.recruitReadyCount || 0} 人</small></div>
            <div class="chp-kpi"><span>地图关键点</span><b>${prog.nodes.done} / ${prog.nodes.total}</b><small>${tripCount ? `${tripCount} 趟实操路线` : `${phaseCount} 阶段路线`}</small></div>
          </div>
          <div class="chp-mode-bar">
            <div class="pills" role="group" aria-label="切换章节规划视图模式">${modeTabs}</div>
            <div class="chp-mode-acts">
              <button type="button" class="btn pri" data-chp-copy-md>📋 复制文字版清单</button>
              <a class="btn ghost" href="#explore">🗺 切去全图素材与商会</a>
            </div>
          </div>
          ${jumpBarHtml}
          ${fb}
        </div>
      </section>

      ${alertsHtml ? `<section class="chp-alerts-wrap" id="sec-chapter-alerts">${alertsHtml}</section>` : ""}

      ${(mode === "both" || mode === "map") ? renderMapSection(cp, exploreData, state, doneMap, plReg) : ""}
      ${(mode === "both" || mode === "text") ? renderTextSection(cp, state, doneMap, plReg) : ""}
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderChapterView = renderChapterView;
})(window);
