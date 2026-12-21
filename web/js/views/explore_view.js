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
      onlyArchives: false,
    },
    {
      id: "archives",
      label: "📚 P0 档案（商会+迷宫+素材）",
      desc: "高亮全魔法档案商会兑换点、迷宫宝箱与 佳兰/炼狱草/蓬葛 采集点",
      priorities: ["P0", "P1", "P2"],
      types: ["迷宫", "商会", "蔬菜", "道具", "矿石", "鱼"],
      onlyBarterLack: false,
      onlyArchives: true,
    },
    {
      id: "barter_p0",
      label: "🎯 仅看商会 P0 缺口",
      priorities: ["P0"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: true,
      onlyArchives: false,
    },
    {
      id: "barter_p01",
      label: "🛒 全部商会缺口（P0+P1）",
      priorities: ["P0", "P1"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: true,
      onlyArchives: false,
    },
    {
      id: "p01_gather",
      label: "🔥 P0 + P1 全部重点采集",
      priorities: ["P0", "P1"],
      types: ["矿石", "道具", "鱼", "蔬菜"],
      onlyBarterLack: false,
      onlyArchives: false,
    },
    {
      id: "ores",
      label: "⛏ 全图矿石点",
      priorities: ["P0", "P1", "P2"],
      types: ["矿石"],
      onlyBarterLack: false,
      onlyArchives: false,
    },
    {
      id: "dungeons",
      label: "🏰 迷宫 S 武器 / 指南书 / 能力露",
      priorities: ["P0", "P1"],
      types: ["迷宫"],
      onlyBarterLack: false,
      onlyArchives: false,
    },
    {
      id: "p0_barter",
      label: "🏪 P0 缺口 + 范达尔商会",
      priorities: ["P0"],
      types: ["矿石", "道具", "鱼", "蔬菜", "商会"],
      onlyBarterLack: true,
      onlyArchives: false,
    },
  ];

  function feItemUrl(name, routeKey, fame) {
    return EL.buildFetopMapUrl({
      routeKey: routeKey || "dietrich",
      fame,
      query: name,
      scope: "current",
    });
  }

  function fePlaceUrl(place, routeKey, fame) {
    return EL.buildFetopMapUrl({
      routeKey: routeKey || "dietrich",
      fame,
      query: place,
      scope: "all",
    });
  }

  function spotFeUrl(sp, routeKey, fame) {
    if (sp && sp.feMapUrl) return sp.feMapUrl;
    return EL.buildFetopMapUrl({
      routeKey: (sp && sp.route) || routeKey || "dietrich",
      fame,
      spotId: (sp && sp.fetopPinId) || "",
      query: (sp && (sp.placeName || sp.name)) || "",
      scope: "all",
    });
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
    const boxW = Math.min(370, Math.max(96, labelText.length * 18 + 28));
    // 右半图把标签放到左边避免裁切
    const flipLeft = sp.x > 2550;
    const lx = flipLeft ? -(r + 10 + boxW) : (r + 10);
    const labelSvg = showThisLabel
      ? `<g class="exp-lbl">
          <rect x="${lx}" y="-19" width="${boxW}" height="36" rx="8" fill="rgba(15,23,42,0.90)" stroke="${isSel ? "#facc15" : fill}" stroke-width="${isSel ? 3.5 : 2.2}"/>
          <text x="${lx + 11}" y="6" fill="#ffffff" font-size="18" font-weight="700">${U.esc(labelText)}</text>
        </g>`
      : "";

    const innerText = visited ? "✓" : String(sp.rank);
    const typeTag = EL.TYPE_SHORT[sp.type] || "";
    const typePill = !visited && isP0
      ? `<g transform="translate(${r - 4},${-r + 2})"><circle r="11" fill="#0f172a" stroke="#fff" stroke-width="2"/><text y="4" text-anchor="middle" fill="#fde047" font-size="12" font-weight="800">${U.esc(typeTag)}</text></g>`
      : "";

    return `<g class="exp-pin${isSel ? " sel" : ""}${visited ? " vis" : ""}" data-exp-pin="${U.esc(sp.id)}" tabindex="0" role="button" aria-label="#${sp.rank} ${U.esc(sp.name)}" transform="translate(${sp.x},${sp.y})" opacity="${op}">
      <circle r="${r + 11}" fill="${halo}"/>
      ${pulse}
      ${shape}
      <text y="${Math.round(r * 0.35)}" text-anchor="middle" fill="#ffffff" font-size="${isP0 ? 19 : 15}" font-weight="800">${U.esc(innerText)}</text>
      ${typePill}
      ${labelSvg}
    </g>`;
  }

  function renderSelectedCard(sp, visited, pendingConfirm, plReg, routeKey, fame) {
    const PL = root.FE.placeLinksLogic;
    if (!sp) {
      return `<div class="exp-detail empty">👆 点击地图上任意彩色标记（或下方清单/置换表任意地点），即可查看完整产出素材、优先级理由、最近驿站、本地局部缩略图，并一键跳转 <code>fireemblem.top</code> 交互大地图定位。</div>`;
    }
    const itemsHtml = (sp.items || []).map(it => {
      const exHtml = (it.exchanges || []).length
        ? ` <span class="exp-ex">⇄ ${U.esc(it.exchanges.map(e => `${e.reward}（${e.place}）`).join(" / "))}</span>`
        : "";
      const linkHtml = sp.type !== "商会" && sp.type !== "迷宫"
        ? ` <a class="exp-ext-mini" href="${U.esc(feItemUrl(it.name, routeKey, fame))}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图搜索该素材全部产出点">fireemblem.top搜素材↗</a>`
        : "";
      return `<div class="exp-item-row">
        <span class="exp-tier t-${U.esc(it.tier)}">${U.esc(it.tier)}</span>
        <b>${U.esc(it.name)}</b>
        ${it.tag ? `<span class="cat-pill">${U.esc(it.tag)}</span>` : ""}
        ${it.reason ? `<span class="hint">${U.esc(it.reason)}</span>` : ""}
        ${exHtml}${linkHtml}
      </div>`;
    }).join("");
    const isPending = pendingConfirm && pendingConfirm.kind === "explore-visit" && pendingConfirm.spotId === sp.id && pendingConfirm.scope === "detail";
    const checkedVal = isPending ? pendingConfirm.nextChecked : visited;
    const extUrl = spotFeUrl(sp, routeKey, fame);
    const thumbHtml = PL && Number.isFinite(Number(sp.x)) && Number.isFinite(Number(sp.y))
      ? PL.renderLocalThumbButton(plReg, {
          name: sp.name,
          x: sp.x,
          y: sp.y,
          kind: sp.type,
          region: sp.region || "",
          nearestStation: sp.nearestStation || "",
          feMapUrl: extUrl,
          exploreSpotId: sp.id,
          chapterNodeId: "",
        }, { width: 82, height: 56, scope: "explore", className: "exp-det-thumb" })
      : "";

    return `<div class="exp-detail active">
      <div class="exp-det-head">
        ${thumbHtml}
        <span class="exp-rank-big t-${U.esc(sp.priority)}">#${sp.rank}</span>
        <span class="exp-tier t-${U.esc(sp.priority)}">${U.esc(sp.priority)}</span>
        <span class="cat-pill">${U.esc(sp.type)}</span>
        <h3>${U.esc(sp.name)}</h3>
        <span class="hint">${U.esc(sp.region || "")}${sp.nearestStation ? ` · 最近驿站：<b>${U.esc(sp.nearestStation)}</b>` : ""}${sp.lv ? ` · 推荐 Lv${sp.lv}` : ""}</span>
        <span class="r">
          <label class="chk"><input type="checkbox" data-exp-visit="${U.esc(sp.id)}" data-visit-scope="detail"${checkedVal ? " checked" : ""}> 已采集</label>
          ${isPending ? `<span class="confirm-inline"><button type="button" class="btn pri" data-confirm-ok>✓ 确认</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>` : ""}
          <a class="btn pri" href="${U.esc(extUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图定位该点位">fireemblem.top 定位 ↗</a>
          <button type="button" class="btn ghost" data-exp-focus="${U.esc(sp.id)}">地图居中</button>
        </span>
      </div>
      ${sp.desc ? `<p class="hint" style="margin:4px 0 6px">${U.esc(sp.desc)}</p>` : ""}
      <div class="exp-items-list">${itemsHtml}</div>
    </div>`;
  }

  function buildSpotsByMat(allSpots) {
    const spotsByMat = new Map();
    for (const sp of allSpots || []) {
      if (sp.type === "商会" || sp.type === "迷宫") continue;
      for (const it of sp.items || []) {
        if (!it || !it.name) continue;
        if (!spotsByMat.has(it.name)) spotsByMat.set(it.name, []);
        spotsByMat.get(it.name).push(sp);
      }
    }
    return spotsByMat;
  }

  function renderPlaceJumpHtml(allSpots, place, plReg, routeKey, fame) {
    const PL = root.FE.placeLinksLogic;
    const sp = EL.findSpotByPlace(allSpots, place, true);
    if (!sp) {
      const regPlace = PL && plReg ? PL.resolvePlace(plReg, place) : null;
      if (regPlace) return PL.renderPlaceChipHtml(plReg, regPlace, place, { scope: "explore" });
      return `<span class="hint">${U.esc(place || "—")}</span>`;
    }
    const extUrl = spotFeUrl(sp, routeKey, fame);
    let miniThumb = "";
    if (PL && Number.isFinite(Number(sp.x)) && Number.isFinite(Number(sp.y))) {
      const crop = PL.computeMapThumbCrop(sp.x, sp.y, {
        mapWidth: (plReg && plReg.mapWidth) || 3328,
        mapHeight: (plReg && plReg.mapHeight) || 2560,
        width: 24,
        height: 16,
        cropWidth: 720,
      });
      const mapImg = (plReg && plReg.mapImage) || "./assets/world_map.jpg";
      miniThumb = `<span class="pl-mini-thumb" style="width:24px;height:16px;background-image:url('${U.esc(mapImg)}');background-size:${crop.bgWidth}px ${crop.bgHeight}px;background-position:${crop.bgPosX}px ${crop.bgPosY}px" aria-hidden="true"><i class="pl-dot" style="left:${crop.dotX}px;top:${crop.dotY}px"></i></span>`;
    }
    return `<span class="pl-ref pl-ref-spot" data-pl-name="${U.esc(sp.name)}" data-pl-x="${U.esc(String(sp.x))}" data-pl-y="${U.esc(String(sp.y))}" data-pl-spot="${U.esc(sp.id)}" data-pl-fe="${U.esc(extUrl)}" data-pl-kind="${U.esc(sp.type || "")}" data-pl-region="${U.esc(sp.region || "")}" data-pl-stn="${U.esc(sp.nearestStation || "")}" data-pl-scope="explore"><button type="button" class="exp-place-btn" data-exp-focus="${U.esc(sp.id)}" title="点击在本站地图居中并选中「${U.esc(sp.name)}」｜悬停查看高清局部缩略图">${miniThumb}📍 ${U.esc(place)}</button><a class="exp-ext-mini" href="${U.esc(extUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图定位「${U.esc(place)}」">外图↗</a></span>`;
  }

  function renderQuickActionStrip(bs, query, allSpots, routeKey, plReg, fame) {
    if (!bs || !bs.entries || !bs.entries.length) return "";
    const spotsByMat = buildSpotsByMat(allSpots);
    const mats = bs.materials || [];
    const lackMats = mats.filter(m => m.hasShortage);
    const curQ = String(query || "").trim();

    const readyNow = (bs.entries || []).filter(e => e.canExchangeNow && !e.done && (e.priority === "P0" || e.priority === "P1"));
    const readyHtml = readyNow.length
      ? `<div class="exp-ready-bar" data-exp-ready-bar>
          <span class="exp-ready-tag">✅ 现可直接兑换（材料已够）</span>
          <div class="exp-ready-list">${readyNow.map(e => {
            const costStr = (e.cost || []).map(c => `${c.mat} ${c.have}/${c.qty}`).join(" + ");
            return `<span class="exp-ready-item"><span class="exp-tier t-${U.esc(e.priority)}">${U.esc(e.priority)}</span> <b>${U.esc(e.item)}</b>（${U.esc(costStr)}）@ ${renderPlaceJumpHtml(allSpots, e.place, plReg, routeKey, fame)}</span>`;
          }).join("")}</div>
        </div>`
      : "";

    const matBtns = lackMats.map(m => {
      const isP0 = m.shortageTier === "P0";
      const lackN = isP0 ? m.lackP0 : m.lackP01;
      const on = curQ === m.material;
      const cls = isP0 ? "t-P0" : "t-P1";
      const cnt = (spotsByMat.get(m.material) || []).length;
      return `<button type="button" class="pill${on ? " on" : ""}" data-exp-mat="${U.esc(m.material)}" title="${U.esc(m.reason)}">
        <span class="exp-tier ${cls}">${U.esc(m.shortageTier)}</span> ${U.esc(m.material)} <b>缺${lackN}</b><small style="opacity:.8">（${cnt}处）</small>
      </button>`;
    }).join("");

    const routeHint = routeKey !== "dietrich"
      ? `<span class="cat-pill" style="margin-left:6px">以下库存缺口按当前迪线存档参考</span>`
      : "";

    return `<section class="alerts" style="margin-top:10px">
      ${readyHtml}
      <div class="sk-filter-row" style="margin-top:${readyHtml ? "8px" : "0"}">
        <span class="sk-flbl">缺口直达</span>
        <div class="pills">
          ${matBtns}
          ${curQ ? `<button type="button" class="btn ghost" data-exp-mat="">清除素材聚焦</button>` : ""}
          ${routeHint}
        </div>
      </div>
    </section>`;
  }

  function renderBarterBoard(bs, query, allSpots, state, routeKey, plReg, fame) {
    if (!bs || !bs.entries || !bs.entries.length) return "";
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "explore" }) : U.esc(txt));
    const mats = bs.materials || [];
    const curQ = String(query || "").trim();
    const spotsByMat = buildSpotsByMat(allSpots);

    // 采集材料缺口交叉验证总表：展示所有 P0/P1 涉及的采集材料（含 P0 缺口、P1 缺口与 P0 库存已够项，方便核对）
    const activeMats = mats.filter(m => m.hasShortage || m.needP0 > 0);
    const matGapRows = activeMats.map(m => {
      const isP0Lack = m.lackP0 > 0;
      const isP1Lack = !isP0Lack && m.lackP01 > 0;
      const readyUses = (m.uses || []).filter(u => (bs.entries || []).some(e => !e.done && e.canExchangeNow && e.item === u.item && e.place === u.place));
      const badge = isP0Lack
        ? `<span class="exp-tier t-P0">P0 缺 ${m.lackP0}</span>`
        : isP1Lack
          ? `<span class="exp-tier t-P1">P1 缺 ${m.lackP01}</span>`
          : readyUses.length
            ? `<span class="tag ok">✅ 可直接换</span>`
            : `<span class="tag ok">✓ P0 已够</span>`;

      const creditHtml = m.credit > 0
        ? `<br><small class="ok">+${m.credit} 可换（${U.esc(m.creditNote || "商会直换")}）</small>`
        : "";
      const needLine = [
        m.needP0 > 0 ? `P0 需 <b>${m.needP0}</b>` : "",
        m.needP01 > m.needP0 ? `P0+P1 共需 <b>${m.needP01}</b>` : "",
        m.needAll > m.needP01 ? `<small class="hint">（含P2共${m.needAll}）</small>` : "",
      ].filter(Boolean).join(" · ");

      const usesHtml = (m.uses || []).map(u => {
        const pBadge = `<span class="exp-tier t-${U.esc(u.priority)}">${U.esc(u.priority)}</span>`;
        const wBadge = u.weaponTier ? ` <span class="ctier ctier-${U.esc(u.weaponTier)}">${U.esc(u.weaponTier)}</span>` : "";
        return `<div class="exp-use-line">${pBadge}${wBadge} <b>${U.esc(u.item)}</b> ×${u.qty} <span class="hint">@</span> ${renderPlaceJumpHtml(allSpots, u.place, plReg, routeKey, fame)}</div>`;
      }).join("") || `<span class="hint">—</span>`;

      const spotHits = spotsByMat.get(m.material) || [];
      const spotBtns = spotHits.slice(0, 6).map(sp => {
        const extUrl = spotFeUrl(sp, routeKey, fame);
        let miniThumb = "";
        if (PL && Number.isFinite(Number(sp.x)) && Number.isFinite(Number(sp.y))) {
          const crop = PL.computeMapThumbCrop(sp.x, sp.y, {
            mapWidth: (plReg && plReg.mapWidth) || 3328,
            mapHeight: (plReg && plReg.mapHeight) || 2560,
            width: 22,
            height: 15,
            cropWidth: 720,
          });
          const mapImg = (plReg && plReg.mapImage) || "./assets/world_map.jpg";
          miniThumb = `<span class="pl-mini-thumb" style="width:22px;height:15px;background-image:url('${U.esc(mapImg)}');background-size:${crop.bgWidth}px ${crop.bgHeight}px;background-position:${crop.bgPosX}px ${crop.bgPosY}px" aria-hidden="true"><i class="pl-dot" style="left:${crop.dotX}px;top:${crop.dotY}px"></i></span>`;
        }
        return `<span class="pl-ref pl-ref-spot" data-pl-name="${U.esc(sp.name)}" data-pl-x="${U.esc(String(sp.x))}" data-pl-y="${U.esc(String(sp.y))}" data-pl-spot="${U.esc(sp.id)}" data-pl-fe="${U.esc(extUrl)}" data-pl-kind="${U.esc(sp.type || "")}" data-pl-region="${U.esc(sp.region || "")}" data-pl-stn="${U.esc(sp.nearestStation || "")}" data-pl-scope="explore"><button type="button" class="exp-spot-chip${curQ === m.material ? " on" : ""}" data-exp-focus="${U.esc(sp.id)}" title="点击在上方地图居中并选中「${U.esc(sp.name)}」｜悬停看缩略图">${miniThumb}#${sp.rank} ${U.esc(sp.name)}</button><a class="pl-ext" href="${U.esc(extUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 定位「${U.esc(sp.name)}」">↗</a></span>`;
      }).join("");
      const moreSpots = spotHits.length > 6
        ? ` <button type="button" class="exp-spot-chip" data-exp-mat="${U.esc(m.material)}">地图筛全 ${spotHits.length} 处…</button>`
        : "";
      const buyHtml = m.buyNote ? `<div class="hint" style="margin-top:3px">💡 ${lp(m.buyNote)}</div>` : "";
      const noSpotHint = !spotHits.length ? `<span class="hint">${m.buyNote ? "直接商会/商人获取" : "非本线采集点（外图搜素材将切其他主角线）"}</span>` : "";

      return `<tr class="${isP0Lack ? "exp-gap-p0" : isP1Lack ? "exp-gap-p1" : ""}">
        <td>${badge}</td>
        <td>
          <button type="button" class="exp-mat-link" data-exp-mat="${U.esc(m.material)}" title="点击在本站地图只筛选「${U.esc(m.material)}」产出点"><b>${U.esc(m.material)}</b></button>
          <div style="margin-top:3px"><a class="exp-ext-mini" href="${U.esc(feItemUrl(m.material, routeKey, fame))}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图搜索「${U.esc(m.material)}」全部产出点">🗺 fireemblem.top搜素材↗</a></div>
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
    const doneItems = (bs.entries || []).filter(e => e.done).map(e => e.item);
    const metP0Mats = mats.filter(m => !m.hasShortage && m.needP0 > 0).map(m => m.material);
    const dynamicRuleLine = [
      changedText ? `🔄 <b>优先级调整：</b>${changedText}` : "",
      doneItems.length ? `已换完的 <b>${U.esc(doneItems.join(" / "))}</b>` : "",
      metP0Mats.length ? `P0 库存已够的 <b>${U.esc(metP0Mats.join(" / "))}</b> 自动移出地图红标` : "",
    ].filter(Boolean).join("；");

    const ROUTE_SHORT_META = [
      ["dietrich", "迪"],
      ["kai", "凯"],
      ["theodora", "赛"],
      ["leda", "蕾"],
    ];

    function renderRouteAvailPills(avail) {
      if (!avail) return `<span class="hint">—</span>`;
      return `<div class="exp-route-pills">${ROUTE_SHORT_META.map(([rk, ch]) => {
        const ra = avail[rk];
        if (!ra) return `<span class="exp-route-pill off">${ch}—</span>`;
        if (ra.status === "ok") {
          const cntStr = Object.entries(ra.matCounts || {}).map(([m, c]) => `${m}:${c}`).join(",");
          return `<span class="exp-route-pill ok" title="${U.esc(ch)}线直达（${U.esc(cntStr)}）">${ch}✓</span>`;
        }
        if (ra.status === "cultivate") {
          return `<span class="exp-route-pill warn" title="${U.esc(ch)}线无野生${U.esc((ra.missingMats || []).join("/"))}，需栽培/旅行商人">${ch}栽</span>`;
        }
        return `<span class="exp-route-pill off" title="${U.esc(ch)}线第1部无该据点">${ch}—</span>`;
      }).join("")}</div>`;
    }

    const rows = (bs.entries || []).map(e => {
      const pCls = e.done ? "" : `t-${U.esc(e.priority)}`;
      const wBadge = e.weaponTier ? `<span class="ctier ctier-${U.esc(e.weaponTier)}">${U.esc(e.weaponTier)}</span> ` : "";
      const chgBadge = e.changed ? `<span class="cat-pill exp-chg-pill">${U.esc(e.origPriority)}→${U.esc(e.priority)}</span>` : "";
      const costStr = (e.cost || []).map(c => `${c.mat}×${c.qty}（有${c.have}）`).join("；");
      const wikiHtml = e.wikiUrl ? ` <a class="exp-ext-mini" href="${U.esc(e.wikiUrl)}" target="_blank" rel="noopener">图鉴↗</a>` : "";
      return `<tr class="${e.done ? "exp-row vis" : ""}">
        <td>${e.done ? `<span class="cat-pill">已换</span>` : `<span class="exp-tier ${pCls}">${U.esc(e.priority)}</span>`} ${chgBadge}</td>
        <td>${wBadge}<b>${U.esc(e.item)}</b> <span class="hint">${U.esc(e.type)}</span>${wikiHtml}</td>
        <td>${renderPlaceJumpHtml(allSpots, e.place, plReg, routeKey, fame)}</td>
        <td>${U.esc(costStr)}</td>
        <td><b>${U.esc(e.lackText)}</b></td>
        <td>${renderRouteAvailPills(e.routeAvailability)}</td>
        <td class="hint">${lp(e.note)}</td>
      </tr>`;
    }).join("");

    const cnt = bs.counts || {};
    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM ? PM.renderCommentBtn(state, "explore:barter", "探索规划 · 范达尔商会置换表", { compact: true }) : "";
    return `<section class="card" style="margin-top:12px" data-cmt-target="explore:barter" data-cmt-label="探索规划 · 范达尔商会置换表">
      <div class="ch"><div class="ct">
        <h3>📦 采集材料缺口交叉验证 &amp; 范达尔商会置换表（${U.esc(bs.snapshotDate || "")} 库存${routeKey !== "dietrich" ? " · 迪线存档" : ""}）</h3>
        <span class="r">
          <span class="exp-tier t-P0">P0×${cnt.P0 || 0}</span>
          <span class="exp-tier t-P1">P1×${cnt.P1 || 0}</span>
          <span class="exp-tier t-P2">P2×${cnt.P2 || 0}</span>
          <span class="cat-pill">已换 ${cnt.done || 0}</span>
          ${bs.sheetUrl ? `<a class="btn ghost" href="${U.esc(bs.sheetUrl)}" target="_blank" rel="noopener" title="个人 Google Sheet（需本人账号权限）">原表（私有）↗</a>` : ""}
          ${cmtBtn}
        </span>
      </div></div>
      <div class="sec">
        ${dynamicRuleLine ? `<p class="hint" style="margin:0 0 8px">${dynamicRuleLine}。</p>` : ""}
        <div class="scroll">
          <table class="exp-tbl exp-gap-tbl">
            <thead>
              <tr>
                <th>状态 / 缺口</th>
                <th>采集材料（点此筛图）</th>
                <th class="n">现有 / 需要</th>
                <th>要换什么（优先级 · 数量 @ 兑换地点）</th>
                <th>去哪里探索 / 下一步（带缩略图 · 点地名直达地图）</th>
              </tr>
            </thead>
            <tbody>${matGapRows}</tbody>
          </table>
        </div>
        <details class="more" style="margin-top:10px">
          <summary>展开完整 ${bs.entries.length} 项商会置换重整表（含武器评级、实测库存、缺口与四线可达）</summary>
          <div class="scroll" style="margin-top:8px">
            <table class="exp-tbl">
              <thead><tr><th>新优先级</th><th>道具（武器榜评级）</th><th>地点</th><th>配方（有/需）</th><th>缺口状态</th><th>四线可达（迪/凯/赛/蕾）</th><th>理由与来源</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </details>
      </div>
    </section>`;
  }

  function renderArchiveGuideSection(data, routeKey, allSpots, state, plReg, fame) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "explore" }) : U.esc(txt));
    const list = (data && data.archiveGuide) || [];
    if (!list.length) return "";
    const ROUTE_COLS = [
      ["dietrich", "迪托利希", "迪"],
      ["kai", "凯伊", "凯"],
      ["theodora", "赛奥朵拉", "赛"],
      ["leda", "蕾达", "蕾"],
    ];
    const rows = list.map(ag => {
      const costText = (ag.barterCost || []).map(c => `${c.mat}×${c.qty}`).join(" + ");
      const barterCell = ag.barterPlace
        ? `${renderPlaceJumpHtml(allSpots, ag.barterPlace, plReg, routeKey, fame)}<div class="hint">${U.esc(costText)}</div>`
        : `<span class="hint">无商会兑换</span>`;
      const dungeonCell = ag.dungeonPlace
        ? `${renderPlaceJumpHtml(allSpots, ag.dungeonPlace, plReg, routeKey, fame)}<div class="hint">第${U.esc(ag.dungeonPart)}部 · Lv${U.esc(ag.dungeonLv)}</div>`
        : `<span class="hint">${ag.id === "book_fimbul" ? lp("茱拉神殿神官事件") : "暂无第1部迷宫"}</span>`;
      const routeCells = ROUTE_COLS.map(([rk, rname]) => {
        const rm = (ag.routes && ag.routes[rk]) || {};
        const viaTxt = (rm.via || []).join("+") || "暂不可达";
        const cls = rm.reachable ? "ok" : (viaTxt.includes("第3部") || viaTxt.includes("神官") || viaTxt.includes("补录") ? "warn" : "off");
        const icon = rm.reachable ? "✓" : (cls === "warn" ? "延" : "✕");
        const curBadge = rk === routeKey ? " cur" : "";
        return `<td>
          <span class="exp-route-pill ${cls}${curBadge}" title="${U.esc(rname)}：${U.esc(rm.summary || "")}">${icon} ${U.esc(viaTxt)}</span>
          <div class="hint exp-arch-sum">${lp(rm.summary || "")}</div>
        </td>`;
      }).join("");
      return `<tr>
        <td><span class="exp-tier t-P0">${U.esc(ag.tier || "P0")}</span></td>
        <td><b>${U.esc(ag.name)}</b> <a class="exp-ext-mini" href="${U.esc(ag.wikiUrl)}" target="_blank" rel="noopener">资料站↗</a><div class="hint">${U.esc(ag.spell || "")}</div></td>
        <td>${barterCell}</td>
        <td>${dungeonCell}</td>
        ${routeCells}
      </tr>`;
    }).join("");

    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM ? PM.renderCommentBtn(state, "explore:archives", "探索规划 · 全魔法档案 P0 收集与四线核对", { compact: true }) : "";
    return `<section class="card" id="sec-exp-archives" style="margin-top:12px" data-cmt-target="explore:archives" data-cmt-label="探索规划 · 全魔法档案 P0 收集与四线核对">
      <div class="ch"><div class="ct">
        <h3>📚 全魔法档案 P0 收集与四主角路线核对（共 ${list.length} 本）</h3>
        <span class="r">
          <span class="exp-tier t-P0">全部 P0</span>
          <button type="button" class="pill" data-exp-preset="archives">🗺 仅看地图档案相关点位</button>
          ${cmtBtn}
        </span>
      </div></div>
      <div class="sec">
        <p class="hint" style="margin:0 0 8px">帝都范达尔商会 <b>档案Γ（死神Γ）</b>、<b>档案B（史莱姆B）</b> 与迷宫/剧情档案（<b>档案Z / 档案Θ / 档案T / 阿格尼亚之书 / 芬布尔之书</b>）已全部升为 <b>P0</b>；当前高亮列为 <b>${U.esc((data.routes && data.routes[routeKey] && data.routes[routeKey].name) || routeKey)}</b>，点地名即可在本站地图定位或直达 <code>fireemblem.top</code>。</p>
        <div class="scroll">
          <table class="exp-tbl exp-arch-tbl">
            <thead>
              <tr>
                <th>优先级</th>
                <th>档案 / 魔法效果</th>
                <th>范达尔商会</th>
                <th>迷宫宝箱 / 事件</th>
                ${ROUTE_COLS.map(([rk, rname]) => `<th class="${rk === routeKey ? "exp-arch-cur" : ""}">${U.esc(rname)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </section>`;
  }

  function renderExploreView(data, state) {
    if (!data) return `<p class="lede">探索规划数据加载中…</p>`;
    const PL = root.FE.placeLinksLogic;
    const routeKey = state.exploreRoute || data.defaultRoute || "dietrich";
    const routeObj = (data.routes && data.routes[routeKey]) || Object.values(data.routes || {})[0];
    if (!routeObj) return `<p class="lede">未找到探索路线数据。</p>`;
    const fame = data.currentRenown;
    const plReg = PL ? PL.buildPlaceRegistry(data, routeKey) : null;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "explore" }) : U.esc(txt));

    const visitedMap = state.exploreVisited || {};
    const priorities = state.explorePriorities || ["P0"];
    const types = state.exploreTypes || ["矿石", "道具", "鱼", "蔬菜"];
    const query = state.exploreQuery || "";
    const hideVisited = !!state.exploreHideVisited;
    const onlyBarterLack = !!state.exploreOnlyBarterLack;
    const onlyArchives = !!state.exploreOnlyArchives;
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
      onlyArchives,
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
        !!pr.onlyArchives === onlyArchives &&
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

    // 通用地点定位高亮标（用户点击任意行内关卡/城镇/驿站本地链接时高亮其精确坐标）
    const fp = state.exploreFocusPlace;
    const focusBeaconSvg = fp && Number.isFinite(Number(fp.x)) && Number.isFinite(Number(fp.y))
      ? `<g class="pl-focus-beacon" transform="translate(${fp.x},${fp.y})" pointer-events="none">
          <circle class="exp-pulse" r="44" fill="none" stroke="#facc15" stroke-width="6"/>
          <circle r="18" fill="#ef4444" stroke="#ffffff" stroke-width="4"/>
          <rect x="24" y="-18" width="${Math.max(120, String(fp.name || "").length * 19 + 28)}" height="36" rx="8" fill="rgba(15,23,42,0.95)" stroke="#facc15" stroke-width="3"/>
          <text x="36" y="6" fill="#fef08a" font-size="18" font-weight="800">📍 ${U.esc(fp.name)}</text>
        </g>`
      : "";

    // 6) 下方按优先级排序的探索路线清单表
    const tableRows = filtered.map(sp => {
      const vis = !!visitedMap[sp.id];
      const isSel = sp.id === selId;
      const extUrl = spotFeUrl(sp, routeKey, fame);
      const chips = (sp.items || []).slice(0, 7).map(it => {
        const cls = it.tier === "P0" ? "t-P0" : (it.tier === "P1" ? "t-P1" : "t-P2");
        const ex = (it.exchanges || []).length ? `→${it.exchanges[0].reward}` : (it.tag ? `·${it.tag}` : "");
        return `<span class="exp-ichip ${cls}" title="${U.esc(it.reason || it.name)}">${U.esc(it.name)}${ex ? `<small>${U.esc(ex)}</small>` : ""}</span>`;
      }).join("");
      const moreCnt = (sp.items || []).length > 7 ? ` <span class="hint">+${sp.items.length - 7}</span>` : "";
      const rowThumb = PL && Number.isFinite(Number(sp.x)) && Number.isFinite(Number(sp.y))
        ? PL.renderLocalThumbButton(plReg, {
            name: sp.name,
            x: sp.x,
            y: sp.y,
            kind: sp.type,
            region: sp.region || "",
            nearestStation: sp.nearestStation || "",
            feMapUrl: extUrl,
            exploreSpotId: sp.id,
            chapterNodeId: "",
          }, { width: 52, height: 36, scope: "explore", className: "exp-row-thumb" })
        : "";
      return `<tr class="exp-row${isSel ? " on" : ""}${vis ? " vis" : ""}" data-exp-row="${U.esc(sp.id)}">
        <td class="n"><b>#${sp.rank}</b></td>
        <td><span class="exp-tier t-${U.esc(sp.priority)}">${U.esc(sp.priority)}</span></td>
        <td>
          <div class="exp-row-pl">
            ${rowThumb}
            <div>
              <b>${U.esc(sp.name)}</b>
              <div class="hint">${U.esc(sp.region || "")}${sp.nearestStation ? ` · 近 ${U.esc(sp.nearestStation)}` : ""}${sp.lv ? ` · 推荐 Lv${sp.lv}` : ""}</div>
            </div>
          </div>
        </td>
        <td><span class="cat-pill">${U.esc(sp.type)}</span></td>
        <td><div class="exp-chips">${chips}${moreCnt}</div></td>
        <td style="white-space:nowrap">
          ${(() => {
            const pc = state.pendingConfirm;
            const isPend = pc && pc.kind === "explore-visit" && pc.spotId === sp.id && pc.scope === "table";
            const chkVal = isPend ? pc.nextChecked : vis;
            return `<label class="chk"><input type="checkbox" data-exp-visit="${U.esc(sp.id)}" data-visit-scope="table"${chkVal ? " checked" : ""}> 已采</label>${
              isPend ? `<div class="confirm-inline" style="margin-top:3px"><button type="button" class="btn pri" data-confirm-ok>✓ 确认</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></div>` : ""
            }`;
          })()}
        </td>
        <td style="white-space:nowrap">
          <button type="button" class="btn ghost" data-exp-focus="${U.esc(sp.id)}">本站定位</button>
          <a class="btn ghost" href="${U.esc(extUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 交互地图定位该地点">fireemblem.top↗</a>
        </td>
      </tr>`;
    }).join("");

    const topFetopUrl = EL.buildFetopMapUrl({ routeKey, fame });
    const extLinks = (data.externalMaps || []).slice(1).map(m =>
      `<a class="btn ghost" href="${U.esc(m.url)}" target="_blank" rel="noopener">${U.esc(m.name)} ↗</a>`
    ).join(" ");

    const feedback = state.exploreFeedback
      ? `<div class="exp-toast">${U.esc(state.exploreFeedback)}</div>`
      : "";

    const emptySpotMsg = (() => {
      const qTrim = String(query || "").trim();
      const matchedDone = qTrim && data.barterSummary && (data.barterSummary.entries || []).find(e => e.done && e.item.includes(qTrim));
      if (matchedDone) {
        return `<p class="txt">「<b>${U.esc(matchedDone.item)}</b>」已在 <b>${U.esc(matchedDone.place)}范达尔商会</b> 换完（库存 0）；如需更多，请前往 <a href="#items">道具 / 商店页（#items）</a> 搜索「${U.esc(matchedDone.item)}」查看全服城镇武器屋最低价直购。</p>`;
      }
      if (qTrim) {
        return `<p class="hint">当前地图筛选未命中「${U.esc(qTrim)}」；可勾选更多优先级/点位类型，或去 <a href="#items">道具 / 商店页（#items）</a> 检索城镇商店与以物易物。</p>`;
      }
      return `<p class="hint">当前筛选条件没有命中点位，请勾选更多优先级或点位类型。</p>`;
    })();

    const chp = data && data.chapterPlan;
    const chpBanner = chp
      ? `<div class="chp-link-banner">
          <div>
            <b>📌 当前章节具体规划：${U.esc(chp.routeName)} · ${U.esc(chp.part)} ${U.esc(chp.title)}（${U.esc(chp.dateRange)}，${U.esc(chp.freeTurns)} 回合）</b>
            <div class="hint">含分阶段互动路线地图 + 日历必标日期 + 外传 / 招募 / 支线 / 挑战状文字版清单（全地点带本地缩略图与 fireemblem.top 外链）</div>
          </div>
          <a class="btn pri" href="#chapter">打开当前章节规划（文字版 + 地图版）→</a>
        </div>`
      : "";

    return `
      ${chpBanner}
      <p class="lede">在本站高清大地图上叠加<b>P0 必抢孤品 → P1 强力兑换/矿 → P2 常规食材</b>标记（在地图内双指捏合 / Ctrl+滚轮 / 双击 / ＋－按钮<b>仅缩放地图、不缩放整页</b>，普通滚轮正常滚页）；<b>所有地点均带本地局部地图缩略图（悬停放大预览）</b>，点击可在本站地图居中并支持外链 <code>fireemblem.top/maps</code> 精准点位定位与离线导出（当前名声 Lv${U.esc(data.currentRenown || "?")}）。</p>

      <section class="alerts exp-ctrl">
        <div class="sk-filter-row"><span class="sk-flbl">主角路线</span><div class="pills">${routeBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">快捷方案</span><div class="pills">${presetBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">优先级</span><div class="skill-cbs">${tierChecks}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">点位类型</span><div class="skill-cbs">${typeChecks}</div></div>
        <div class="toolbar" style="margin:6px 0 0">
          <input type="search" id="expSearch" data-exp-q value="${U.esc(query)}" placeholder="搜地名、素材（尤那魅 / 挪亚果 / 佳兰 / 炼狱草 / 奥利哈钢）或目标（雷电剑 / 伏力萨 / 档案Γ / 指南书）…">
          <label class="chk"><input type="checkbox" data-exp-opt="onlyBarterLack"${onlyBarterLack ? " checked" : ""}> 只看商会实测缺口</label>
          <label class="chk"><input type="checkbox" data-exp-opt="onlyArchives"${onlyArchives ? " checked" : ""}> 只看档案相关点位</label>
          <label class="chk"><input type="checkbox" data-exp-opt="labels"${showLabels ? " checked" : ""}> 常驻醒目标签</label>
          <label class="chk"><input type="checkbox" data-exp-opt="stations"${showStations ? " checked" : ""}> 驿站路标</label>
          <label class="chk"><input type="checkbox" data-exp-opt="arrows"${showArrows ? " checked" : ""}> 通行箭头</label>
          <label class="chk"><input type="checkbox" data-exp-opt="hideVisited"${hideVisited ? " checked" : ""}> 隐藏已采集</label>
          <span class="meta">当前地图显示 <b>${sum.total}</b> 处（🔴P0 ${sum.byTier.P0} · 🟠P1 ${sum.byTier.P1} · 🔵P2 ${sum.byTier.P2}｜已采 ${sum.visited}/${sum.total}）</span>
        </div>
        <div class="exp-actions">
          <a class="btn pri" href="${U.esc(topFetopUrl)}" target="_blank" rel="noopener">🗺 打开交互世界地图（fireemblem.top）↗</a>
          <button type="button" class="btn" data-exp-png>📥 下载高清标记地图 PNG</button>
          <button type="button" class="btn" data-exp-html>📄 下载独立标记地图 HTML</button>
          ${extLinks}
        </div>
        ${feedback}
      </section>

      ${renderQuickActionStrip(data.barterSummary, query, allSpots, routeKey, plReg, fame)}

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
            ${focusBeaconSvg}
          </svg>
        </div>
        ${renderSelectedCard(selectedSpot, !!(selectedSpot && visitedMap[selectedSpot.id]), state.pendingConfirm, plReg, routeKey, fame)}
      </section>

      ${renderBarterBoard(data.barterSummary, query, allSpots, state, routeKey, plReg, fame)}

      ${renderArchiveGuideSection(data, routeKey, allSpots, state, plReg, fame)}

      <section class="card" style="margin-top:12px" data-cmt-target="explore:spots:${U.esc(routeKey)}" data-cmt-label="探索规划 · ${U.esc(routeObj.name)}优先级清单">
        <div class="ch"><div class="ct">
          <h3>${U.esc(routeObj.name)} · 按采集优先级排序清单（共 ${filtered.length} 处）</h3>
          <span class="r"><span class="hint">点击任意行或缩略图可在上方地图立刻高亮定位 · 已采进度保存在当前浏览器</span> ${root.FE.ui && root.FE.ui.planMode ? root.FE.ui.planMode.renderCommentBtn(state, `explore:spots:${routeKey}`, `探索规划 · ${routeObj.name}优先级清单`, { compact: true }) : ""}</span>
        </div></div>
        <div class="sec">
          ${filtered.length ? `<div class="scroll"><table class="exp-tbl">
            <thead><tr><th>#</th><th>优先级</th><th>地点与本地缩略图</th><th>类型</th><th>核心产出与兑换用途</th><th>进度</th><th>定位</th></tr></thead>
            <tbody>${tableRows}</tbody>
          </table></div>` : emptySpotMsg}
        </div>
      </section>

      <section class="alerts" style="margin-top:12px">
        <p class="hint" style="margin:0;line-height:1.65"><b>说明：</b>${(data.notes || []).map(n => lp(n)).join("<br>")}</p>
      </section>
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderExploreView = renderExploreView;
  root.FE.views.EXPLORE_PRESETS = PRESETS;
})(window);
