/* 当前章节具体规划视图（文字版 + 地图版双模式，100% 数据驱动自 out/data/explore.json["chapterPlan"]） */
(function (root) {
  const U = root.FE.utils;
  const CL = root.FE.chapterLogic;

  function renderNodePinSvg(nd, selectedId, done, showLabels) {
    const isSel = selectedId === nd.id;
    const isP0 = nd.priority === "P0";
    const r = isP0 ? 28 : 22;
    const fill = done ? "#64748b" : (nd.phaseColor || "#0284c7");
    const op = done ? 0.56 : 1;

    let shape = `<circle r="${r}" fill="${fill}" stroke="#ffffff" stroke-width="${isSel ? 6 : 4.2}"/>`;
    if (nd.kind === "主线前置" || nd.kind === "主线决战") {
      const d = r + 3;
      shape = `<polygon points="0,${-d} ${d},0 0,${d} ${-d},0" fill="${fill}" stroke="#fef08a" stroke-width="${isSel ? 6 : 4.2}"/>`;
    } else if (nd.kind === "大本营/外传") {
      const d = r;
      shape = `<rect x="${-d}" y="${-d}" width="${d * 2}" height="${d * 2}" rx="8" fill="${fill}" stroke="#fef08a" stroke-width="${isSel ? 6 : 4.2}"/>`;
    }

    const pulse = !done && (isSel || isP0)
      ? `<circle class="exp-pulse" r="${r + 14}" fill="none" stroke="${isSel ? "#facc15" : fill}" stroke-width="${isSel ? 6 : 4}"/>`
      : "";

    const shortLbl = `#${nd.step} ${nd.name}${nd.shortTag ? ` · ${nd.shortTag}` : ""}`;
    const showThisLbl = showLabels && (isSel || !done);
    const boxW = Math.min(400, Math.max(110, shortLbl.length * 17 + 26));
    const flipLeft = nd.x > 2350;
    const lx = flipLeft ? -(r + 10 + boxW) : (r + 10);
    const lblSvg = showThisLbl
      ? `<g class="exp-lbl">
          <rect x="${lx}" y="-19" width="${boxW}" height="36" rx="8" fill="rgba(15,23,42,0.92)" stroke="${isSel ? "#facc15" : fill}" stroke-width="${isSel ? 3.5 : 2.2}"/>
          <text x="${lx + 11}" y="6" fill="#ffffff" font-size="17" font-weight="700">${U.esc(shortLbl)}</text>
        </g>`
      : "";

    return `<g class="exp-pin chp-pin${isSel ? " sel" : ""}${done ? " vis" : ""}" data-chp-pin="${U.esc(nd.id)}" tabindex="0" role="button" aria-label="#${nd.step} ${U.esc(nd.name)}" transform="translate(${nd.x},${nd.y})" opacity="${op}">
      <circle r="${r + 11}" fill="${fill}" fill-opacity="0.22"/>
      ${pulse}
      ${shape}
      <text y="${Math.round(r * 0.34)}" text-anchor="middle" fill="#ffffff" font-size="${isP0 ? 19 : 16}" font-weight="800">${U.esc(done ? "✓" : String(nd.step))}</text>
      ${lblSvg}
    </g>`;
  }

  function renderSelectedNodeCard(nd, done) {
    if (!nd) {
      return `<div class="exp-detail empty">👆 点击章节路线图上的任意编号节点（或下方文字版任意任务的「📍 地图定位」按钮），即可查看该地点的行动清单、时机窗口、最近驿站与外部互动地图深链。</div>`;
    }
    const actionsHtml = (nd.actions || []).length
      ? `<ul class="chp-act-list">${nd.actions.map(a => `<li>${U.esc(a)}</li>`).join("")}</ul>`
      : "";
    const barterHtml = (nd.readyBarter || []).length
      ? `<div class="chp-barter-inline"><span class="tag ok">✅ 本点立换</span> ${nd.readyBarter.map(b =>
          `<span class="chp-bchip"><span class="exp-tier t-${U.esc(b.priority)}">${U.esc(b.priority)}</span> <b>${U.esc(b.item)}</b>（${U.esc(b.costText)}）</span>`
        ).join("")}</div>`
      : "";
    const feNoteHtml = nd.feNote ? `<div class="hint" style="margin-top:4px">ℹ️ ${U.esc(nd.feNote)}</div>` : "";

    return `<div class="exp-detail active chp-node-detail">
      <div class="exp-det-head">
        <span class="exp-rank-big" style="background:${U.esc(nd.phaseColor || "#0284c7")}">#${nd.step}</span>
        <span class="exp-tier t-${U.esc(nd.priority)}">${U.esc(nd.priority)}</span>
        <span class="cat-pill">${U.esc(nd.kind)}</span>
        <h3>${U.esc(nd.name)}</h3>
        <span class="hint">${U.esc(nd.window || "")}${nd.nearestStation ? ` · 近驿站 <b>${U.esc(nd.nearestStation)}</b>` : ""} · ${U.esc(nd.region || "")}</span>
        <span class="r">
          <label class="chk"><input type="checkbox" data-chp-done="node:${U.esc(nd.id)}"${done ? " checked" : ""}> 本点已完成</label>
          ${nd.feMapUrl ? `<a class="btn pri" href="${U.esc(nd.feMapUrl)}" target="_blank" rel="noopener">大地图深链 ↗</a>` : ""}
          <button type="button" class="btn ghost" data-chp-focus="${U.esc(nd.id)}">地图居中</button>
        </span>
      </div>
      <p class="chp-node-sum">${U.esc(nd.summary)}</p>
      ${barterHtml}
      ${actionsHtml}
      ${feNoteHtml}
    </div>`;
  }

  function renderMapSection(cp, exploreData, state, doneMap) {
    const phases = cp.phases || [];
    const allNodes = cp.mapNodes || [];
    const curPhase = state.chapterPhase || "all";
    const curKind = state.chapterKind || "all";
    const query = state.chapterQuery || "";
    const hideDone = !!state.chapterHideDone;
    const showRoutes = state.chapterShowRoutes !== false;
    const showLabels = state.chapterShowLabels !== false;
    const showStations = state.chapterShowStations !== false;

    const filteredNodes = CL.filterChapterNodes(allNodes, {
      phase: curPhase,
      kind: curKind,
      query,
      hideDone,
      doneMap,
    });
    const visibleSegments = showRoutes
      ? CL.filterChapterSegments(cp.routeSegments || [], filteredNodes, curPhase)
      : [];

    const selectedNode = filteredNodes.find(n => n.id === state.chapterSelectedId)
      || allNodes.find(n => n.id === state.chapterSelectedId)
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

    const phaseBtns = [
      `<button type="button" class="pill${curPhase === "all" ? " on" : ""}" data-chp-phase="all">全部阶段（${allNodes.length}）</button>`,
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

    const segsSvg = visibleSegments.map(s => {
      const mx = Math.round((s.x1 + s.x2) / 2);
      const my = Math.round((s.y1 + s.y2) / 2);
      const segLbl = showLabels && curPhase !== "all" && s.label
        ? `<g transform="translate(${mx},${my})" pointer-events="none"><rect x="-74" y="-14" width="148" height="26" rx="6" fill="rgba(15,23,42,0.85)" stroke="${U.esc(s.color)}" stroke-width="1.8"/><text y="4" text-anchor="middle" fill="#fde047" font-size="13" font-weight="700">${U.esc(s.label)}</text></g>`
        : "";
      return `<g class="chp-seg">
        <line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="#0f172a" stroke-width="11" stroke-opacity="0.48" stroke-linecap="round"/>
        <line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${U.esc(s.color)}" stroke-width="5.5" stroke-dasharray="16 10" stroke-linecap="round" marker-end="url(#chArrHead)"/>
        ${segLbl}
      </g>`;
    }).join("");

    const stationsSvg = showStations
      ? stations.map(st =>
          `<g class="exp-stn" transform="translate(${st.x},${st.y})" pointer-events="none">
            <rect x="-13" y="-13" width="26" height="26" rx="5" fill="#0f766e" stroke="#ffffff" stroke-width="2.5"/>
            <text y="5" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="800">站</text>
            <text y="28" text-anchor="middle" fill="#ccfbf1" stroke="#0f172a" stroke-width="4" paint-order="stroke" font-size="13" font-weight="700">${U.esc(st.name)}</text>
          </g>`
        ).join("")
      : "";

    const drawOrder = [...filteredNodes].sort((a, b) => {
      if (a.id === selId) return 1;
      if (b.id === selId) return -1;
      return b.step - a.step;
    });
    const pinsSvg = drawOrder.map(nd => renderNodePinSvg(nd, selId, !!doneMap[`node:${nd.id}`], showLabels)).join("");

    const stepRowsHtml = filteredNodes.map(nd => {
      const done = !!doneMap[`node:${nd.id}`];
      const isSel = nd.id === selId;
      return `<tr class="exp-row${isSel ? " on" : ""}${done ? " vis" : ""}" data-chp-row="${U.esc(nd.id)}">
        <td class="n"><span class="chp-step-pill" style="background:${U.esc(nd.phaseColor)}">#${nd.step}</span></td>
        <td><span class="cat-pill">${U.esc(nd.kind)}</span></td>
        <td>
          <b>${U.esc(nd.name)}</b>
          <div class="hint">${U.esc(nd.window)}${nd.nearestStation ? ` · 近 ${U.esc(nd.nearestStation)}` : ""}</div>
        </td>
        <td>${U.esc(nd.summary)}</td>
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="node:${U.esc(nd.id)}"${done ? " checked" : ""}> 已清</label>
        </td>
        <td style="white-space:nowrap">
          <button type="button" class="btn ghost" data-chp-focus="${U.esc(nd.id)}">定位</button>
          ${nd.feMapUrl ? `<a class="btn ghost" href="${U.esc(nd.feMapUrl)}" target="_blank" rel="noopener">外图↗</a>` : ""}
        </td>
      </tr>`;
    }).join("");

    return `<section class="card chp-map-card" id="sec-chapter-map">
      <div class="ch"><div class="ct">
        <h3>🗺 地图版 · ${U.esc(cp.title)}分阶段行动路线图（${filteredNodes.length}/${allNodes.length} 处关键点）</h3>
        <span class="r">
          <button type="button" class="btn" data-chp-export-html>📄 导出离线章节地图 HTML</button>
        </span>
      </div></div>
      <div class="sec">
        <div class="sk-filter-row"><span class="sk-flbl">阶段筛选</span><div class="pills">${phaseBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">点位类型</span><div class="pills">${kindBtns}</div></div>
        <div class="toolbar" style="margin:6px 0 10px">
          <input type="search" id="chpSearch" data-chp-q value="${U.esc(query)}" placeholder="${U.esc(searchPlaceholder)}">
          <label class="chk"><input type="checkbox" data-chp-opt="routes"${showRoutes ? " checked" : ""}> 阶段路线箭头</label>
          <label class="chk"><input type="checkbox" data-chp-opt="labels"${showLabels ? " checked" : ""}> 常驻标签</label>
          <label class="chk"><input type="checkbox" data-chp-opt="stations"${showStations ? " checked" : ""}> 驿站路标</label>
          <label class="chk"><input type="checkbox" data-chp-opt="hideDone"${hideDone ? " checked" : ""}> 隐藏已完成</label>
        </div>

        <div class="exp-stage">
          <div class="exp-hud">
            <button type="button" class="btn" data-chp-zoom="in">＋ 放大</button>
            <button type="button" class="btn" data-chp-zoom="out">－ 缩小</button>
            <button type="button" class="btn" data-chp-zoom="fit">🎯 适应筛选点</button>
            <button type="button" class="btn" data-chp-zoom="reset">🗺 重置视野</button>
            <span class="exp-hud-legend">
              ${phases.map(ph => `<span><i class="chp-pdot" style="background:${U.esc(ph.color)}"></i>${U.esc(ph.label.replace(/^阶段 \d+ · /, ""))}</span>`).join("")}
            </span>
          </div>
          <div class="exp-canvas-wrap" id="chCanvasWrap">
            <svg id="chMapSvg" class="exp-svg" viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet" data-map-w="${mapW}" data-map-h="${mapH}">
              <defs>
                <marker id="chArrHead" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                  <path d="M0,1 L12,6 L0,11 L3,6 Z" fill="#fef08a" stroke="#0f172a" stroke-width="1"/>
                </marker>
              </defs>
              <image href="${U.esc((exploreData && exploreData.mapImage) || "./assets/world_map.jpg")}" x="0" y="0" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>
              <g class="chp-segments">${segsSvg}</g>
              <g class="exp-stations">${stationsSvg}</g>
              <g class="chp-pins">${pinsSvg}</g>
            </svg>
          </div>
          ${renderSelectedNodeCard(selectedNode, !!(selectedNode && doneMap[`node:${selectedNode.id}`]))}
        </div>

        <details class="more" style="margin-top:10px"${state.chapterMode === "map" ? " open" : ""}>
          <summary>展开按顺序排列的 ${filteredNodes.length} 个章节地图节点速查表（点击即可地图定位 / 勾选）</summary>
          <div class="scroll" style="margin-top:8px">
            <table class="exp-tbl chp-tbl">
              <thead><tr><th>步</th><th>类型</th><th>地点与时机</th><th>行动摘要</th><th>进度</th><th>定位</th></tr></thead>
              <tbody>${stepRowsHtml || `<tr><td colspan="6" class="hint">当前筛选无匹配节点。</td></tr>`}</tbody>
            </table>
          </div>
        </details>
      </div>
    </section>`;
  }

  function renderTextSection(cp, state, doneMap) {
    // 1) 日历必标日期时间轴
    const calRows = (cp.calendarMarks || []).map(item => {
      const done = !!doneMap[`cal:${item.id}`];
      const mm = CL.MARK_META[item.markLevel] || CL.MARK_META.must;
      return `<tr class="chp-cal-row m-${U.esc(item.markLevel || "must")}${done ? " vis" : ""}">
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="cal:${U.esc(item.id)}"${done ? " checked" : ""}> <b>${U.esc(item.date)}</b></label>
          <div style="margin-top:3px"><span class="sev ${U.esc(mm.tone)}">${U.esc(mm.label)}</span> <span class="cat-pill">${U.esc(item.chapterTag || "")}</span></div>
        </td>
        <td>
          <b>${U.esc(item.title)}</b>
          ${item.detail ? `<div class="hint" style="margin-top:3px;line-height:1.55">${U.esc(item.detail)}</div>` : ""}
        </td>
        <td style="white-space:nowrap">
          <div>${U.esc(item.where || "")}</div>
          <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
            ${item.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(item.nodeId)}">📍 地图定位</button>` : ""}
            ${item.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(item.feMapUrl)}" target="_blank" rel="noopener">外图↗</a>` : ""}
          </div>
        </td>
      </tr>`;
    }).join("");

    // 2) 外传表（本章 + 后续预告）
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
          <div>接取：${U.esc(p.npcAndPlace)}</div>
          <div>战斗：<b>${U.esc(p.battlePlace)}</b></div>
          <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
            ${p.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(p.nodeId)}">📍 地图</button>` : ""}
            ${p.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(p.feMapUrl)}" target="_blank" rel="noopener">外图↗</a>` : ""}
          </div>
          ${p.feNote ? `<div class="hint">${U.esc(p.feNote)}</div>` : ""}
        </td>
        <td>
          <div>${U.esc(p.rewards)}</div>
          <div class="hint">解锁：<b>${U.esc(p.unlocks)}</b></div>
          <div class="hint">策略：${U.esc(p.planAction)}</div>
        </td>
      </tr>`;
    }).join("");

    // 3) 招募规划（自动按 now / prep / future 三组）
    const recListAll = cp.recruits || [];
    const recGroups = CL.groupRecruits(recListAll);
    const curRenownLabel = cp.currentRenown != null ? `Lv${cp.currentRenown}` : "";
    const supReqList = recListAll.filter(r => r.support != null);
    const supMetCount = supReqList.filter(r => r.supportDone).length;
    const renderRecGroup = (title, tone, list) => {
      if (!list.length) return "";
      const rows = list.map(r => {
        const done = !!r.isRecruited || !!doneMap[`rec:${r.id}`];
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
            <label class="chk"><input type="checkbox" data-chp-done="rec:${U.esc(r.id)}"${done ? " checked" : ""}${r.isRecruited ? " disabled" : ""}> <b>${U.esc(r.name)}</b></label>
            <span class="exp-tier ${tierCls}" style="margin-left:4px">${U.esc(r.tier)}</span>
          </td>
          <td style="white-space:nowrap"><span class="sev ${sevTone}">${U.esc(r.statusLabel)}</span></td>
          <td><b>${reqHtml}</b><div class="hint">附加条件：${U.esc(r.cond)}</div></td>
          <td>${U.esc(r.note)}</td>
          <td style="white-space:nowrap">
            ${r.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(r.nodeId)}">📍 地图</button>` : ""}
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

    // 4) 支线与挑战状 + 实时立换商会道具
    const questRows = (cp.quests || []).map(q => {
      const done = !!doneMap[`quest:${q.id}`];
      return `<tr class="${q.priority === "P0" ? "exp-gap-p0" : ""}${done ? " vis" : ""}">
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-chp-done="quest:${U.esc(q.id)}"${done ? " checked" : ""}> <span class="exp-tier t-${U.esc(q.priority)}">${U.esc(q.priority)}</span> <b>${U.esc(q.title)}</b></label>
          <div><span class="cat-pill">${U.esc(q.kind)}</span> <span class="hint">期限 ${U.esc(q.deadline)}</span></div>
        </td>
        <td>
          <div>接取：${U.esc(q.acceptAt)}</div>
          <div>目的地：<b>${U.esc(q.place)}</b></div>
          <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">
            ${q.nodeId ? `<button type="button" class="exp-place-btn" data-chp-jump="${U.esc(q.nodeId)}">📍 地图定位</button>` : ""}
            ${q.feMapUrl ? `<a class="exp-ext-mini" href="${U.esc(q.feMapUrl)}" target="_blank" rel="noopener">外图↗</a>` : ""}
          </div>
        </td>
        <td><b>${U.esc(q.rewards)}</b><div class="hint">${U.esc(q.note)}</div></td>
      </tr>`;
    }).join("");

    const barterBarHtml = (cp.readyBarterNow || []).length
      ? `<div class="exp-ready-bar" style="margin-bottom:10px">
          <span class="exp-ready-tag">✅ 库存已齐 · 本章立换范达尔商会道具（实时联动探索库存）</span>
          <div class="exp-ready-list">${cp.readyBarterNow.map(b =>
            `<span class="exp-ready-item"><span class="exp-tier t-${U.esc(b.priority)}">${U.esc(b.priority)}</span> ${b.weaponTier ? `<span class="ctier ctier-${U.esc(b.weaponTier)}">${U.esc(b.weaponTier)}</span> ` : ""}<b>${U.esc(b.item)}</b>（${U.esc(b.costText)}）@ ${U.esc(b.place)}</span>`
          ).join("")}</div>
        </div>`
      : "";

    const boss = cp.bossPrep || {};
    const routineHtml = (cp.weeklyRoutine || []).map(x => `<li>${U.esc(x)}</li>`).join("");
    const bossTipsHtml = (boss.tips || []).map(x => `<li>${U.esc(x)}</li>`).join("");

    return `<div class="chp-text-wrap" id="sec-chapter-text">
      <section class="card" id="sec-chp-calendar">
        <div class="ch"><div class="ct">
          <h3>📅 一、文字版 · 提前标记日历与分阶段时间轴（${U.esc(cp.dateRange)}）</h3>
          <span class="r"><span class="hint">标红日期务必提前在游戏内日历打标记</span></span>
        </div></div>
        <div class="sec">
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>关键日期与标记级别</th><th>必做事项与防坑说明</th><th>地点与定位</th></tr></thead>
            <tbody>${calRows}</tbody>
          </table></div>
        </div>
      </section>

      <section class="card" id="sec-chp-paralogues" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>⚔️ 二、外传全规划（本章 ${curParas.length} 场${upParas.length ? ` + 后续 ${upParas.length} 场提前预警` : ""}）</h3>
          <span class="r"><span class="hint">优先对齐限时窗口，解锁招募与后续羁绊</span></span>
        </div></div>
        <div class="sec">
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>外传与主角</th><th>接受窗口与日历标记</th><th>接取与战斗地</th><th>报酬、解锁与策略</th></tr></thead>
            <tbody>${renderParaRows(curParas)}</tbody>
          </table></div>
          ${upParas.length ? `<details class="more" style="margin-top:10px">
            <summary>展开后续章节 ${upParas.length} 场外传提前标记日历（${U.esc(upPreviewText)}）</summary>
            <div class="scroll" style="margin-top:8px"><table class="exp-tbl chp-tbl">
              <thead><tr><th>外传与主角</th><th>接受窗口与日历标记</th><th>接取与战斗地</th><th>报酬、解锁与策略</th></tr></thead>
              <tbody>${renderParaRows(upParas)}</tbody>
            </table></div>
          </details>` : ""}
        </div>
      </section>

      <section class="card" id="sec-chp-recruits" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>🤝 三、本章招募规划（实时同步名声 ${U.esc(curRenownLabel || "?")} 与已刷支援记录）</h3>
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
          <h3>📜 四、本章支线、名声挑战状与立换装备</h3>
          <span class="r"><a class="btn ghost" href="#explore">去全图素材与商会 →</a></span>
        </div></div>
        <div class="sec">
          ${barterBarHtml}
          <div class="scroll"><table class="exp-tbl chp-tbl">
            <thead><tr><th>任务 / 挑战状与期限</th><th>接取与目的地</th><th>报酬与说明</th></tr></thead>
            <tbody>${questRows}</tbody>
          </table></div>
        </div>
      </section>

      <section class="card" id="sec-chp-prep" style="margin-top:12px">
        <div class="ch"><div class="ct">
          <h3>🛡 五、${U.esc(cp.freeTurns)} 回合每周例行 &amp; 主线终战备战（${U.esc(boss.battleName || "")}）</h3>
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
    const doneMap = (state && state.chapterDone) || {};
    const mode = (state && state.chapterMode) || "both"; // both | map | text
    const prog = CL.summarizeChapterProgress(cp, doneMap);
    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM ? PM.renderCommentBtn(state, `chapter:${cp.id}`, `当前章节规划 · ${cp.title}`, { compact: true }) : "";

    const alertsHtml = (cp.criticalAlerts || []).map(a => `
      <div class="chp-alert sev-${U.esc(a.severity || "soon")}">
        <div class="chp-alert-hd">
          <b>${U.esc(a.title)}</b>
          ${a.nodeId ? `<button type="button" class="btn ghost" data-chp-jump="${U.esc(a.nodeId)}">📍 在地图查看</button>` : ""}
        </div>
        <p>${U.esc(a.body)}</p>
      </div>
    `).join("");

    const modeTabs = [
      { id: "both", label: "⚡ 地图 + 文字总览" },
      { id: "map", label: "🗺 仅看地图版" },
      { id: "text", label: "📝 仅看文字版" },
    ].map(m => `<button type="button" class="pill${mode === m.id ? " on" : ""}" data-chp-mode="${m.id}" aria-pressed="${mode === m.id ? "true" : "false"}">${U.esc(m.label)}</button>`).join("");

    const fb = state && state.chapterFeedback
      ? `<div class="exp-toast" style="margin-top:8px">${U.esc(state.chapterFeedback)}</div>`
      : "";

    const sc = cp.summaryCounts || {};
    const phaseCount = (cp.phases || []).length;
    const upParaCount = sc.upcomingParalogueCount || 0;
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
          <p class="chp-hero-sum">${U.esc(cp.summary)}</p>
          <div class="chp-kpi-row">
            <div class="chp-kpi"><span>核心进度</span><b>${prog.coreDone} / ${prog.coreTotal}</b><small>${prog.pct}%</small></div>
            <div class="chp-kpi"><span>本章外传</span><b>${prog.paralogues.done} / ${prog.paralogues.total}</b><small>${upParaCount ? `另有 ${upParaCount} 场后续预告` : "全清必做"}</small></div>
            <div class="chp-kpi"><span>支线与挑战状</span><b>${prog.quests.done} / ${prog.quests.total}</b><small>${p0QuestCount ? `含 ${p0QuestCount} 项 P0 必清` : "含名声挑战状"}</small></div>
            <div class="chp-kpi"><span>本章可挖角色</span><b>${prog.recruits.done} / ${prog.recruits.total}</b><small>立挖 ${sc.recruitReadyCount || 0} 人</small></div>
            <div class="chp-kpi"><span>地图关键点</span><b>${prog.nodes.done} / ${prog.nodes.total}</b><small>${phaseCount} 阶段路线</small></div>
          </div>
          <div class="chp-mode-bar">
            <div class="pills" role="group" aria-label="切换章节规划视图模式">${modeTabs}</div>
            <div class="chp-mode-acts">
              <button type="button" class="btn pri" data-chp-copy-md>📋 复制文字版清单</button>
              <a class="btn ghost" href="#explore">🗺 切去全图素材与商会</a>
            </div>
          </div>
          ${fb}
        </div>
      </section>

      ${alertsHtml ? `<section class="chp-alerts-wrap" id="sec-chapter-alerts">${alertsHtml}</section>` : ""}

      ${(mode === "both" || mode === "map") ? renderMapSection(cp, exploreData, state, doneMap) : ""}
      ${(mode === "both" || mode === "text") ? renderTextSection(cp, state, doneMap) : ""}
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderChapterView = renderChapterView;
})(window);
