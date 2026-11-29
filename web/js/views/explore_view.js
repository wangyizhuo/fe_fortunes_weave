/* 探索规划视图：基于采集物需求优先级的高显眼交互式世界地图 + 导出 PNG/HTML + 外部地图联动 */
(function (root) {
  const U = root.FE.utils;
  const EL = root.FE.exploreLogic;

  const PRESETS = [
    {
      id: "p0_gather",
      label: "🔴 P0 必抢采集（缺口+神矿+指南书）",
      priorities: ["P0"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: false,
    },
    {
      id: "barter_p0",
      label: "🎯 仅看商会 P0 缺口",
      priorities: ["P0"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: true,
    },
    {
      id: "barter_p01",
      label: "🛒 全部商会缺口（P0+P1）",
      priorities: ["P0", "P1"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: true,
    },
    {
      id: "p01_gather",
      label: "🔥 P0 + P1 全部重点采集",
      priorities: ["P0", "P1"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: false,
    },
    {
      id: "ores",
      label: "⛏ 全图矿石点",
      priorities: ["P0", "P1", "P2"],
      types: ["矿石"],
      onlyBarterLack: false,
    },
    {
      id: "dungeons",
      label: "🏰 迷宫 S 武器 / 指南书 / 能力露",
      priorities: ["P0", "P1"],
      types: ["迷宫"],
      onlyBarterLack: false,
    },
    {
      id: "p0_barter",
      label: "🏪 P0 缺口 + 范达尔商会",
      priorities: ["P0"],
      types: ["矿石", "道具", "鱼", "蔬菜", "商会"],
      onlyBarterLack: true,
    },
  ];

  function fwItemUrl(name) {
    return "https://fire-emblem-fw.site/map.html#q:" + encodeURIComponent(name);
  }

  function renderSpotPinSvg(sp, selectedId, visited, showLabels) {
    const tm = EL.TIER_META[sp.priority] || EL.TIER_META.P2;
    const isSel = selectedId === sp.id;
    const isP0 = sp.priority === "P0";
    const isP1 = sp.priority === "P1";
    const r = isP0 ? 27 : (isP1 ? 21 : 15);
    const fill = visited ? "#64748b" : tm.color;
    const halo = visited ? "rgba(100,116,139,0.22)" : tm.halo;
    const op = visited ? 0.55 : 1;

    let shape = "";
    if (sp.type === "迷宫") {
      const d = r + 3;
      shape = `<polygon points="0,${-d} ${d},0 0,${d} ${-d},0" fill="${fill}" stroke="#fff" stroke-width="${isSel ? 6 : 4}"/>`;
    } else if (sp.type === "商会") {
      const d = r;
      shape = `<rect x="${-d}" y="${-d}" width="${d * 2}" height="${d * 2}" rx="7" fill="${visited ? "#64748b" : "#b45309"}" stroke="#fef08a" stroke-width="${isSel ? 6 : 4}"/>`;
    } else {
      shape = `<circle r="${r}" fill="${fill}" stroke="#fff" stroke-width="${isSel ? 6 : 4}"/>`;
    }

    const pulse = !visited && (isP0 || isSel)
      ? `<circle class="exp-pulse" r="${r + 14}" fill="none" stroke="${isSel ? "#facc15" : tm.color}" stroke-width="${isSel ? 6 : 4}"/>`
      : "";

    const hiText = (sp.highlights && sp.highlights[0]) ? ` · ${sp.highlights[0]}` : "";
    const shortName = sp.name.replace(/（(?:范|旺)达尔商会）/g, "·商会");
    const labelText = `${shortName}${hiText}`;
    const showThisLabel = showLabels && (isSel || (!visited && (isP0 || (isP1 && sp.score >= 70))));
    const boxW = Math.min(265, Math.max(96, labelText.length * 16 + 20));
    // 右半图把标签放到左边避免裁切
    const flipLeft = sp.x > 2550;
    const lx = flipLeft ? -(r + 10 + boxW) : (r + 10);
    const labelSvg = showThisLabel
      ? `<g class="exp-lbl" pointer-events="none">
          <rect x="${lx}" y="-19" width="${boxW}" height="36" rx="8" fill="rgba(15,23,42,0.90)" stroke="${isSel ? "#facc15" : fill}" stroke-width="${isSel ? 3.5 : 2.2}"/>
          <text x="${lx + 11}" y="6" fill="#ffffff" font-size="18" font-weight="700">${U.esc(labelText)}</text>
        </g>`
      : "";

    const innerText = visited ? "✓" : String(sp.rank);
    const typeTag = EL.TYPE_SHORT[sp.type] || "";
    const typePill = !visited && isP0
      ? `<g transform="translate(${r - 4},${-r + 2})"><circle r="11" fill="#0f172a" stroke="#fff" stroke-width="2"/><text y="4" text-anchor="middle" fill="#fde047" font-size="12" font-weight="800">${U.esc(typeTag)}</text></g>`
      : "";

    return `<g class="exp-pin${isSel ? " sel" : ""}${visited ? " vis" : ""}" data-exp-pin="${U.esc(sp.id)}" transform="translate(${sp.x},${sp.y})" opacity="${op}">
      <title>#${sp.rank} [${sp.priority}·${sp.type}] ${U.esc(sp.name)}：${U.esc((sp.highlights || []).join(" / "))}</title>
      <circle r="${r + 11}" fill="${halo}"/>
      ${pulse}
      ${shape}
      <text y="${Math.round(r * 0.35)}" text-anchor="middle" fill="#ffffff" font-size="${isP0 ? 19 : 15}" font-weight="800">${U.esc(innerText)}</text>
      ${typePill}
      ${labelSvg}
    </g>`;
  }

  function renderSelectedCard(sp, visited, linkCtx) {
    if (!sp) {
      return `<div class="exp-detail empty">👆 点击地图上任意彩色标记（或下方清单/置换表任意地点），即可查看完整产出素材、优先级理由、最近驿站，并一键跳转 <code>fireemblem.top/maps</code> 使用自带素材与路线规划。</div>`;
    }
    const lc = linkCtx || {};
    const matJpMap = lc.materialJpNames || {};
    const spotTopUrl = EL.buildFetopMapUrl({
      routeKey: lc.routeKey,
      fame: lc.fame,
      spotId: sp.fetopPinId || sp.id,
      place: sp.placeName || sp.name,
    });
    const itemsHtml = (sp.items || []).map(it => {
      const exHtml = (it.exchanges || []).length
        ? ` <span class="exp-ex">⇄ ${U.esc(it.exchanges.map(e => `${e.reward}（${e.place}）`).join(" / "))}</span>`
        : "";
      const topMatUrl = EL.buildFetopMapUrl({
        routeKey: lc.routeKey,
        fame: lc.fame,
        material: it.name,
        materialJp: matJpMap[it.name] || "",
      });
      const linkHtml = sp.type !== "商会" && sp.type !== "迷宫"
        ? ` <a class="exp-ext-mini" href="${U.esc(topMatUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 打开该素材产地与路线规划">top 路线↗</a> <a class="exp-ext-mini" href="${fwItemUrl(it.name)}" target="_blank" rel="noopener" title="在 fire-emblem-fw.site 搜索该素材全部产出点">fw原图↗</a>`
        : "";
      return `<div class="exp-item-row">
        <span class="exp-tier t-${U.esc(it.tier)}">${U.esc(it.tier)}</span>
        <b>${U.esc(it.name)}</b>
        ${it.tag ? `<span class="cat-pill">${U.esc(it.tag)}</span>` : ""}
        ${it.reason ? `<span class="hint">${U.esc(it.reason)}</span>` : ""}
        ${exHtml}${linkHtml}
      </div>`;
    }).join("");

    return `<div class="exp-detail active">
      <div class="exp-det-head">
        <span class="exp-rank-big t-${U.esc(sp.priority)}">#${sp.rank}</span>
        <span class="exp-tier t-${U.esc(sp.priority)}">${U.esc(sp.priority)}</span>
        <span class="cat-pill">${U.esc(sp.type)}</span>
        <h3>${U.esc(sp.name)}</h3>
        <span class="hint">${U.esc(sp.region || "")}${sp.nearestStation ? ` · 最近驿站：<b>${U.esc(sp.nearestStation)}</b>` : ""}${sp.lv ? ` · 推荐 Lv${sp.lv}` : ""}</span>
        <span class="r">
          <label class="chk"><input type="checkbox" data-exp-visit="${U.esc(sp.id)}"${visited ? " checked" : ""}> 已采集</label>
          <a class="btn pri" href="${U.esc(spotTopUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top/maps 定位该点位并规划路线">在 fireemblem.top 定位 ↗</a>
          <a class="btn ghost" href="${U.esc(sp.fwMapUrl)}" target="_blank" rel="noopener">fw 原图↗</a>
          <button type="button" class="btn ghost" data-exp-focus="${U.esc(sp.id)}">地图居中</button>
        </span>
      </div>
      ${sp.desc ? `<p class="hint" style="margin:4px 0 6px">${U.esc(sp.desc)}</p>` : ""}
      <div class="exp-items-list">${itemsHtml}</div>
    </div>`;
  }

  function renderBarterBoard(bs, query, allSpots, state, linkCtx) {
    if (!bs || !bs.entries || !bs.entries.length) return "";
    const lc = linkCtx || {};
    const matJpMap = lc.materialJpNames || {};
    const mats = bs.materials || [];
    const lackMats = mats.filter(m => m.hasShortage);
    const curQ = String(query || "").trim();

    // 按采集素材名索引当前路线的地图点位，用于「一键定位到地图」交叉验证
    const spotsByMat = new Map();
    for (const sp of allSpots || []) {
      if (sp.type === "商会" || sp.type === "迷宫") continue;
      for (const it of sp.items || []) {
        if (!it || !it.name) continue;
        if (!spotsByMat.has(it.name)) spotsByMat.set(it.name, []);
        spotsByMat.get(it.name).push(sp);
      }
    }

    const matBtns = lackMats.map(m => {
      const isP0 = m.shortageTier === "P0";
      const lackN = isP0 ? m.lackP0 : m.lackP01;
      const on = curQ === m.material;
      const cls = isP0 ? "t-P0" : "t-P1";
      return `<button type="button" class="pill${on ? " on" : ""}" data-exp-mat="${U.esc(m.material)}" title="${U.esc(m.reason)}">
        <span class="exp-tier ${cls}">${U.esc(m.shortageTier)}</span> ${U.esc(m.material)} <b>缺${lackN}</b><small style="opacity:.8">（${m.dietrichSpots.length}处）</small>
      </button>`;
    }).join("");

    // 采集材料缺口交叉验证总表：展示所有 P0/P1 涉及的采集材料（含 P0 缺口、P1 缺口与 P0 库存已够项，方便核对）
    const activeMats = mats.filter(m => m.hasShortage || m.needP0 > 0);
    const matGapRows = activeMats.map(m => {
      const isP0Lack = m.lackP0 > 0;
      const isP1Lack = !isP0Lack && m.lackP01 > 0;
      const badge = isP0Lack
        ? `<span class="exp-tier t-P0">P0 缺 ${m.lackP0}</span>`
        : isP1Lack
          ? `<span class="exp-tier t-P1">P1 缺 ${m.lackP01}</span>`
          : `<span class="tag ok">✓ P0 已够</span>`;

      const creditHtml = m.credit > 0
        ? `<br><small class="ok">+${m.credit} 可换（${U.esc(m.creditNote || "商会直换")}）</small>`
        : "";
      const needLine = [
        m.needP0 > 0 ? `P0 需 <b>${m.needP0}</b>` : "",
        m.needP01 > m.needP0 ? `P0+P1 共需 <b>${m.needP01}</b>` : "",
        m.needAll > m.needP01 ? `<small class="hint">（含P2共${m.needAll}）</small>` : "",
      ].filter(Boolean).join(" · ");

      const renderPlaceBtn = place => {
        const sp = EL.findSpotByPlace(allSpots, place, true);
        if (!sp) return `<span class="hint">${U.esc(place || "—")}</span>`;
        const topUrl = EL.buildFetopMapUrl({
          routeKey: lc.routeKey,
          fame: lc.fame,
          spotId: sp.fetopPinId || sp.id,
          place,
        });
        return `<button type="button" class="exp-place-btn" data-exp-focus="${U.esc(sp.id)}" title="点击在本站地图居中并选中「${U.esc(sp.name)}」">📍 ${U.esc(place)}</button> <a class="exp-ext-mini" href="${U.esc(topUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top/maps 定位「${U.esc(place)}」">top↗</a>`;
      };

      const usesHtml = (m.uses || []).map(u => {
        const pBadge = `<span class="exp-tier t-${U.esc(u.priority)}">${U.esc(u.priority)}</span>`;
        const wBadge = u.weaponTier ? ` <span class="ctier ctier-${U.esc(u.weaponTier)}">${U.esc(u.weaponTier)}</span>` : "";
        return `<div class="exp-use-line">${pBadge}${wBadge} <b>${U.esc(u.item)}</b> ×${u.qty} <span class="hint">@</span> ${renderPlaceBtn(u.place)}</div>`;
      }).join("") || `<span class="hint">—</span>`;

      const spotHits = spotsByMat.get(m.material) || [];
      const spotBtns = spotHits.slice(0, 6).map(sp =>
        `<button type="button" class="exp-spot-chip${curQ === m.material ? " on" : ""}" data-exp-focus="${U.esc(sp.id)}" title="点击在下方地图居中并选中「${U.esc(sp.name)}」">📍 #${sp.rank} ${U.esc(sp.name)}</button>`
      ).join("");
      const moreSpots = spotHits.length > 6
        ? ` <button type="button" class="exp-spot-chip" data-exp-mat="${U.esc(m.material)}">地图筛全 ${spotHits.length} 处…</button>`
        : "";
      const topMatUrl = EL.buildFetopMapUrl({
        routeKey: lc.routeKey,
        fame: lc.fame,
        material: m.material,
        materialJp: matJpMap[m.material] || "",
      });
      const buyHtml = m.buyNote ? `<div class="hint" style="margin-top:3px">💡 ${U.esc(m.buyNote)}</div>` : "";
      const noSpotHint = !spotHits.length ? `<span class="hint">${m.buyNote ? "直接商会/商人获取" : "当前路线地图暂无采集点"}</span>` : "";

      return `<tr class="${isP0Lack ? "exp-gap-p0" : isP1Lack ? "exp-gap-p1" : ""}">
        <td>${badge}</td>
        <td>
          <button type="button" class="exp-mat-link" data-exp-mat="${U.esc(m.material)}" title="点击在本站地图只筛选「${U.esc(m.material)}」产出点"><b>${U.esc(m.material)}</b></button>
          <div style="margin-top:3px"><a class="exp-ext-mini" href="${U.esc(topMatUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top/maps 打开「${U.esc(m.material)}」素材产地与一键采集路线规划">🗺 top 路线规划↗</a></div>
        </td>
        <td class="n">
          <b>现有 ${m.have}</b>${creditHtml}<br>
          <small>${needLine || "—"}</small>
        </td>
        <td>${usesHtml}</td>
        <td><div class="exp-spot-chips">${spotBtns}${moreSpots}${noSpotHint}</div>${buyHtml}</td>
      </tr>`;
    }).join("");

    const changedList = (bs.entries || []).filter(e => e.changed);
    const changedText = changedList.map(e =>
      `<b>${U.esc(e.item)}</b>（${U.esc(e.changeReason)}）`
    ).join(" · ");

    const renderEntryPlaceBtn = place => {
      const sp = EL.findSpotByPlace(allSpots, place, true);
      if (!sp) return U.esc(place || "—");
      const topUrl = EL.buildFetopMapUrl({
        routeKey: lc.routeKey,
        fame: lc.fame,
        spotId: sp.fetopPinId || sp.id,
        place,
      });
      return `<button type="button" class="exp-place-btn" data-exp-focus="${U.esc(sp.id)}" title="点击在本站地图居中并选中「${U.esc(sp.name)}」">📍 ${U.esc(place)}</button> <a class="exp-ext-mini" href="${U.esc(topUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top/maps 定位「${U.esc(place)}」">top↗</a>`;
    };

    const rows = (bs.entries || []).map(e => {
      const pCls = e.done ? "" : `t-${U.esc(e.priority)}`;
      const wBadge = e.weaponTier ? `<span class="ctier ctier-${U.esc(e.weaponTier)}">${U.esc(e.weaponTier)}</span> ` : "";
      const chgBadge = e.changed ? `<span class="cat-pill" style="background:#fef3c7;color:#92400e">${U.esc(e.origPriority)}→${U.esc(e.priority)}</span>` : "";
      const costStr = (e.cost || []).map(c => `${c.mat}×${c.qty}（有${c.have}）`).join("；");
      return `<tr class="${e.done ? "exp-row vis" : ""}">
        <td>${e.done ? `<span class="cat-pill">已换</span>` : `<span class="exp-tier ${pCls}">${U.esc(e.priority)}</span>`} ${chgBadge}</td>
        <td>${wBadge}<b>${U.esc(e.item)}</b> <span class="hint">${U.esc(e.type)}</span></td>
        <td>${renderEntryPlaceBtn(e.place)}</td>
        <td>${U.esc(costStr)}</td>
        <td><b>${U.esc(e.lackText)}</b></td>
        <td class="hint">${U.esc(e.note)}</td>
      </tr>`;
    }).join("");

    const cnt = bs.counts || {};
    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM ? PM.renderCommentBtn(state, "explore:barter", "探索规划 · 范达尔商会置换表", { compact: true }) : "";
    return `<section class="card" style="margin-top:10px" data-cmt-target="explore:barter" data-cmt-label="探索规划 · 范达尔商会置换表">
      <div class="ch"><div class="ct">
        <h3>📦 采集材料缺口交叉验证 &amp; 范达尔商会置换表（${U.esc(bs.snapshotDate || "")} 库存）</h3>
        <span class="r">
          <span class="exp-tier t-P0">P0×${cnt.P0 || 0}</span>
          <span class="exp-tier t-P1">P1×${cnt.P1 || 0}</span>
          <span class="exp-tier t-P2">P2×${cnt.P2 || 0}</span>
          <span class="cat-pill">已换 ${cnt.done || 0}</span>
          ${bs.sheetUrl ? `<a class="btn ghost" href="${U.esc(bs.sheetUrl)}" target="_blank" rel="noopener">原 Google Sheet ↗</a>` : ""}
          ${cmtBtn}
        </span>
      </div></div>
      <div class="sec">
        ${changedText ? `<p class="hint" style="margin:0 0 8px">🔄 <b>优先级调整：</b>${changedText}；已换完的 <b>巨人戒指 / 必圣宝珠</b> 素材（辉光鱼/赤金拜/红烁）及 P0 库存已够的 <b>太阳果 / 金鳟 / 铁枪用津吉</b> 自动移出地图红标。</p>` : ""}
        <div class="sk-filter-row" style="margin-top:0">
          <span class="sk-flbl">缺口直达</span>
          <div class="pills">
            ${matBtns}
            ${curQ ? `<button type="button" class="btn ghost" data-exp-mat="">清除素材聚焦</button>` : ""}
          </div>
        </div>
        <div class="scroll" style="margin-top:10px">
          <table class="exp-tbl exp-gap-tbl">
            <thead>
              <tr>
                <th>状态 / 缺口</th>
                <th>采集材料（点此筛图）</th>
                <th class="n">现有 / 需要</th>
                <th>要换什么（优先级 · 数量 @ 兑换地点）</th>
                <th>去哪里探索 / 下一步（点地名直达地图）</th>
              </tr>
            </thead>
            <tbody>${matGapRows}</tbody>
          </table>
        </div>
        <details class="more" style="margin-top:10px">
          <summary>展开完整 ${bs.entries.length} 项商会置换重整表（含武器评级、实测库存与缺口）</summary>
          <div class="scroll" style="margin-top:8px">
            <table class="exp-tbl">
              <thead><tr><th>新优先级</th><th>道具（武器榜评级）</th><th>地点</th><th>配方（有/需）</th><th>缺口状态</th><th>理由与来源</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </details>
      </div>
    </section>`;
  }

  function renderExploreView(data, state) {
    if (!data) return `<p class="lede">探索规划数据加载中…</p>`;
    const routeKey = state.exploreRoute || data.defaultRoute || "dietrich";
    const routeObj = (data.routes && data.routes[routeKey]) || Object.values(data.routes || {})[0];
    if (!routeObj) return `<p class="lede">未找到探索路线数据。</p>`;

    const visitedMap = state.exploreVisited || {};
    const priorities = state.explorePriorities || ["P0"];
    const types = state.exploreTypes || ["矿石", "道具", "鱼", "蔬菜"];
    const query = state.exploreQuery || "";
    const hideVisited = !!state.exploreHideVisited;
    const onlyBarterLack = !!state.exploreOnlyBarterLack;
    const showLabels = state.exploreShowLabels !== false;
    const showStations = state.exploreShowStations !== false;
    const showArrows = !!state.exploreShowArrows;

    const allSpots = routeObj.spots || [];
    const filtered = EL.filterExploreSpots(allSpots, {
      priorities,
      types,
      query,
      hideVisited,
      onlyBarterLack,
      visitedMap,
    });
    const sum = EL.summarizeExplore(filtered, visitedMap);
    const routeSum = routeObj.summary || {};

    const selectedSpot = filtered.find(s => s.id === state.exploreSelectedId)
      || allSpots.find(s => s.id === state.exploreSelectedId)
      || filtered[0]
      || null;
    const selId = selectedSpot ? selectedSpot.id : "";

    const vb = Array.isArray(state.exploreViewBox) && state.exploreViewBox.length === 4
      ? state.exploreViewBox
      : (data.defaultViewBox || [210, 230, 2900, 2100]);

    // 1) 路线切换胶囊
    const routeBtns = (data.routeOrder || Object.keys(data.routes || {})).map(rk => {
      const r = data.routes[rk];
      if (!r) return "";
      const cnt = r.summary ? r.summary.totalSpots : 0;
      return `<button type="button" class="pill${rk === routeKey ? " on" : ""}" data-exp-route="${U.esc(rk)}">${U.esc(r.name)}（${cnt}）</button>`;
    }).join("");

    // 2) 快捷场景预设
    const presetBtns = PRESETS.map(pr => {
      const active =
        !!pr.onlyBarterLack === onlyBarterLack &&
        pr.priorities.length === priorities.length &&
        pr.priorities.every(x => priorities.includes(x)) &&
        pr.types.length === types.length &&
        pr.types.every(x => types.includes(x));
      return `<button type="button" class="pill${active ? " on" : ""}" data-exp-preset="${U.esc(pr.id)}">${U.esc(pr.label)}</button>`;
    }).join("");

    // 3) 优先级 Checkbox
    const tierChecks = (data.tiers || []).map(t => {
      const checked = priorities.includes(t.key);
      const cnt = (routeSum.tierCounts && routeSum.tierCounts[t.key]) || 0;
      return `<label class="skill-cb exp-cb-${U.esc(t.key)}${checked ? " on" : ""}" title="${U.esc(t.desc)}">
        <input type="checkbox" data-exp-prio="${U.esc(t.key)}"${checked ? " checked" : ""}>
        <span>${U.esc(t.label)}</span><small>${cnt}</small>
      </label>`;
    }).join("");

    // 4) 点位类型 Checkbox
    const typeChecks = (data.pinTypes || []).map(tp => {
      const checked = types.includes(tp);
      const cnt = (routeSum.typeCounts && routeSum.typeCounts[tp]) || 0;
      return `<label class="skill-cb${checked ? " on" : ""}">
        <input type="checkbox" data-exp-type="${U.esc(tp)}"${checked ? " checked" : ""}>
        <span>${U.esc(tp)}</span><small>${cnt}</small>
      </label>`;
    }).join("");

    // 5) SVG 图层：箭头 + 据点参照 + 驿站 + 采集点位（P2 在下，P1 在中，P0 与选中点在最顶层！）
    const arrowsSvg = showArrows
      ? (data.arrows || []).map(a =>
          `<line x1="${a[0]}" y1="${a[1]}" x2="${a[2]}" y2="${a[3]}" stroke="#3a2608" stroke-width="8" stroke-opacity="0.45"/>` +
          `<line x1="${a[0]}" y1="${a[1]}" x2="${a[2]}" y2="${a[3]}" stroke="#fde047" stroke-width="4" stroke-dasharray="14 10" marker-end="url(#expArrHead)"/>`
        ).join("")
      : "";

    const hubsSvg = (routeObj.hubs || []).map(h =>
      `<g class="exp-hub" transform="translate(${h.x},${h.y})" pointer-events="none">
        <circle r="10" fill="#ffffff" stroke="#0f172a" stroke-width="3.5"/>
        <text y="-16" text-anchor="middle" fill="#ffffff" stroke="#0f172a" stroke-width="5" paint-order="stroke" font-size="19" font-weight="800">${U.esc(h.name)}</text>
      </g>`
    ).join("");

    const stationsSvg = showStations
      ? (routeObj.stations || []).map(st =>
          `<g class="exp-stn" transform="translate(${st.x},${st.y})" pointer-events="none">
            <rect x="-15" y="-15" width="30" height="30" rx="6" fill="#0f766e" stroke="#ffffff" stroke-width="3"/>
            <text y="6" text-anchor="middle" fill="#ffffff" font-size="17" font-weight="800">站</text>
            <text y="32" text-anchor="middle" fill="#ccfbf1" stroke="#0f172a" stroke-width="4.5" paint-order="stroke" font-size="15" font-weight="700">${U.esc(st.name)}</text>
          </g>`
        ).join("")
      : "";

    // 绘制顺序：P2 -> P1 -> P0 -> 选中点最顶层
    const drawOrder = [...filtered].sort((a, b) => {
      if (a.id === selId) return 1;
      if (b.id === selId) return -1;
      const tr = { P2: 0, P1: 1, P0: 2 };
      return (tr[a.priority] || 0) - (tr[b.priority] || 0) || (b.rank - a.rank);
    });
    const pinsSvg = drawOrder.map(sp => renderSpotPinSvg(sp, selId, !!visitedMap[sp.id], showLabels)).join("");

    const linkCtx = {
      routeKey,
      fame: data.currentRenown,
      materialJpNames: data.materialJpNames || {},
    };
    const topRouteUrl = EL.buildFetopMapUrl({ routeKey, fame: linkCtx.fame });

    // 6) 下方按优先级排序的探索路线清单表
    const tableRows = filtered.map(sp => {
      const vis = !!visitedMap[sp.id];
      const isSel = sp.id === selId;
      const chips = (sp.items || []).slice(0, 7).map(it => {
        const cls = it.tier === "P0" ? "t-P0" : (it.tier === "P1" ? "t-P1" : "t-P2");
        const ex = (it.exchanges || []).length ? `→${it.exchanges[0].reward}` : (it.tag ? `·${it.tag}` : "");
        return `<span class="exp-ichip ${cls}" title="${U.esc(it.reason || it.name)}">${U.esc(it.name)}${ex ? `<small>${U.esc(ex)}</small>` : ""}</span>`;
      }).join("");
      const moreCnt = (sp.items || []).length > 7 ? ` <span class="hint">+${sp.items.length - 7}</span>` : "";
      const topSpotUrl = EL.buildFetopMapUrl({
        routeKey,
        fame: linkCtx.fame,
        spotId: sp.fetopPinId || sp.id,
        place: sp.placeName || sp.name,
      });
      return `<tr class="exp-row${isSel ? " on" : ""}${vis ? " vis" : ""}" data-exp-row="${U.esc(sp.id)}">
        <td class="n"><b>#${sp.rank}</b></td>
        <td><span class="exp-tier t-${U.esc(sp.priority)}">${U.esc(sp.priority)}</span></td>
        <td>
          <b>${U.esc(sp.name)}</b>
          <div class="hint">${U.esc(sp.region || "")}${sp.nearestStation ? ` · 近 ${U.esc(sp.nearestStation)}` : ""}${sp.lv ? ` · 推荐 Lv${sp.lv}` : ""}</div>
        </td>
        <td><span class="cat-pill">${U.esc(sp.type)}</span></td>
        <td><div class="exp-chips">${chips}${moreCnt}</div></td>
        <td style="white-space:nowrap">
          <label class="chk"><input type="checkbox" data-exp-visit="${U.esc(sp.id)}"${vis ? " checked" : ""}> 已采</label>
        </td>
        <td style="white-space:nowrap">
          <button type="button" class="btn ghost" data-exp-focus="${U.esc(sp.id)}">本站定位</button>
          <a class="btn ghost" href="${U.esc(topSpotUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top/maps 定位此点并查看名声通行与路线">top↗</a>
          <a class="btn ghost" href="${U.esc(sp.fwMapUrl)}" target="_blank" rel="noopener">fw原图↗</a>
        </td>
      </tr>`;
    }).join("");

    const extLinks = (data.externalMaps || []).slice(1).map(m =>
      `<a class="btn ghost" href="${U.esc(m.url)}" target="_blank" rel="noopener">${U.esc(m.name)} ↗</a>`
    ).join(" ");

    const feedback = state.exploreFeedback
      ? `<div class="exp-toast">${U.esc(state.exploreFeedback)}</div>`
      : "";

    return `
      <p class="lede">优先使用 <code>fireemblem.top/maps</code> 自带的<b>素材检索、名声通行（当前名声 Lv${U.esc(linkCtx.fame || "?")}）与采集路线规划</b>（每个缺口材料、商会地点和点位卡片均已构建直达超链接），同时在本站大地图上叠加<b>P0 必抢孤品 → P1 强力兑换/矿 → P2 常规食材</b>外加标记（仅按钮＋/－缩放，滚轮正常滚页），支持点击置换表任意地点直达定位、勾选已采集与导出离线高清标记图。</p>

      <section class="alerts exp-ctrl">
        <div class="sk-filter-row"><span class="sk-flbl">主角路线</span><div class="pills">${routeBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">快捷方案</span><div class="pills">${presetBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">优先级</span><div class="skill-cbs">${tierChecks}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">点位类型</span><div class="skill-cbs">${typeChecks}</div></div>
        <div class="toolbar" style="margin:6px 0 0">
          <input type="search" id="expSearch" data-exp-q value="${U.esc(query)}" placeholder="搜地名、素材（尤那魅 / 挪亚果 / 恩黎艾特 / 青津吉 / 亚尔玛梅托 / 奥利哈钢）或目标（雷电剑 / 伏力萨 / 屠马弓 / 指南书）…">
          <label class="chk"><input type="checkbox" data-exp-opt="onlyBarterLack"${onlyBarterLack ? " checked" : ""}> 只看商会实测缺口</label>
          <label class="chk"><input type="checkbox" data-exp-opt="labels"${showLabels ? " checked" : ""}> 常驻醒目标签</label>
          <label class="chk"><input type="checkbox" data-exp-opt="stations"${showStations ? " checked" : ""}> 驿站路标</label>
          <label class="chk"><input type="checkbox" data-exp-opt="arrows"${showArrows ? " checked" : ""}> 通行箭头</label>
          <label class="chk"><input type="checkbox" data-exp-opt="hideVisited"${hideVisited ? " checked" : ""}> 隐藏已采集</label>
          <span class="meta">当前地图显示 <b>${sum.total}</b> 处（🔴P0 ${sum.byTier.P0} · 🟠P1 ${sum.byTier.P1} · 🔵P2 ${sum.byTier.P2}｜已采 ${sum.visited}/${sum.total}）</span>
        </div>
        <div class="exp-actions">
          <a class="btn pri" href="${U.esc(topRouteUrl)}" target="_blank" rel="noopener">🗺 在 fireemblem.top 规划素材与路线（${U.esc(routeObj.name)}${linkCtx.fame ? ` · 名声 Lv${linkCtx.fame}` : ""}）↗</a>
          <button type="button" class="btn" data-exp-png>📥 下载高清标记地图 PNG</button>
          <button type="button" class="btn" data-exp-html>📄 下载独立标记地图 HTML</button>
          <button type="button" class="btn" data-exp-fwcopy>📋 复制 fire-emblem-fw.site 收集清单同步脚本</button>
          ${extLinks}
        </div>
        ${feedback}
      </section>

      ${renderBarterBoard(data.barterSummary, query, allSpots, state, linkCtx)}

      <section class="exp-stage">
        <div class="exp-hud">
          <button type="button" class="btn" data-exp-zoom="in" title="放大">＋ 放大</button>
          <button type="button" class="btn" data-exp-zoom="out" title="缩小">－ 缩小</button>
          <button type="button" class="btn" data-exp-zoom="fit" title="自动缩放到当前筛选点位">🎯 适应筛选点</button>
          <button type="button" class="btn" data-exp-zoom="reset" title="重置完整大陆视野">🗺 重置视野</button>
          <span class="exp-hud-legend">
            <span><i class="dot p0"></i>P0 必抢孤品</span>
            <span><i class="dot p1"></i>P1 重点兑换/矿</span>
            <span><i class="dot p2"></i>P2 常规</span>
            <span><i class="dot dg"></i>◇ 迷宫宝箱</span>
            <span><i class="dot mer"></i>■ 范达尔商会</span>
            <span><i class="dot stn"></i>站 驿站</span>
          </span>
        </div>
        <div class="exp-canvas-wrap" id="expCanvasWrap">
          <svg id="expMapSvg" class="exp-svg" viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet" data-map-w="${data.mapWidth}" data-map-h="${data.mapHeight}">
            <defs>
              <marker id="expArrHead" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,1 L12,6 L0,11 L3,6 Z" fill="#fde047" stroke="#3a2608" stroke-width="1"/>
              </marker>
            </defs>
            <image href="${U.esc(data.mapImage)}" x="0" y="0" width="${data.mapWidth}" height="${data.mapHeight}" preserveAspectRatio="none"/>
            <g class="exp-arrows">${arrowsSvg}</g>
            <g class="exp-hubs">${hubsSvg}</g>
            <g class="exp-stations">${stationsSvg}</g>
            <g class="exp-pins">${pinsSvg}</g>
          </svg>
        </div>
        ${renderSelectedCard(selectedSpot, !!(selectedSpot && visitedMap[selectedSpot.id]), linkCtx)}
      </section>

      <section class="card" style="margin-top:12px" data-cmt-target="explore:spots:${U.esc(routeKey)}" data-cmt-label="探索规划 · ${U.esc(routeObj.name)}优先级清单">
        <div class="ch"><div class="ct">
          <h3>${U.esc(routeObj.name)} · 按采集优先级排序清单（共 ${filtered.length} 处）</h3>
          <span class="r"><span class="hint">点击任意行可在上方地图立刻高亮定位 · 已采进度保存在当前浏览器</span> ${root.FE.ui && root.FE.ui.planMode ? root.FE.ui.planMode.renderCommentBtn(state, `explore:spots:${routeKey}`, `探索规划 · ${routeObj.name}优先级清单`, { compact: true }) : ""}</span>
        </div></div>
        <div class="sec">
          ${filtered.length ? `<div class="scroll"><table class="exp-tbl">
            <thead><tr><th>#</th><th>优先级</th><th>地点与最近驿站</th><th>类型</th><th>核心产出与兑换用途</th><th>进度</th><th>定位</th></tr></thead>
            <tbody>${tableRows}</tbody>
          </table></div>` : `<p class="hint">当前筛选条件没有命中点位，请勾选更多优先级或点位类型。</p>`}
        </div>
      </section>

      <section class="alerts" style="margin-top:12px">
        <p class="hint" style="margin:0;line-height:1.65"><b>说明：</b>${(data.notes || []).map(n => U.esc(n)).join("<br>")}</p>
      </section>
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderExploreView = renderExploreView;
  root.FE.views.EXPLORE_PRESETS = PRESETS;
})(window);
