/* 当前章节规划（文字版 + 地图版）纯核心逻辑（零 DOM 依赖，Node.js 可直接单元测试） */
(function (root, factory) {
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  const api = factory(pl);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.FE = root.FE || {};
  root.FE.chapterLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (PL) {
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));
  const MARK_META = {
    critical: { label: "🚨 死线红标", tone: "bad" },
    must: { label: "📌 必标日期", tone: "soon" },
    high: { label: "🔥 重点阶段", tone: "ok" },
    preview: { label: "🔭 下章预告", tone: "muted" },
  };

  const KIND_ORDER = [
    "主线前置",
    "大本营/外传",
    "外传",
    "必做支线",
    "招募支线",
    "招募采集",
    "支线",
    "挑战状",
    "商会兑换",
    "迷宫",
    "主线决战",
  ];

  function norm(s) {
    return String(s || "").trim().toLowerCase();
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, m => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[m]));
  }

  /**
   * 判定章节条目是否已完成：优先取用户显式勾选覆盖，否则回落配置里的 defaultDone。
   */
  function isChapterItemDone(key, doneMap, defaultDone) {
    const dm = doneMap || {};
    if (key && Object.prototype.hasOwnProperty.call(dm, key)) {
      return Boolean(dm[key]);
    }
    return Boolean(defaultDone);
  }

  /**
   * 按趟次、阶段、任务类型、关键词（支持拼音）与已完成隐藏筛选章节地图点位。
   */
  function filterChapterNodes(nodes, opts) {
    const o = opts || {};
    const tripId = o.tripId && o.tripId !== "all" ? String(o.tripId) : "";
    const phase = !tripId && o.phase && o.phase !== "all" ? String(o.phase) : "";
    const kind = o.kind && o.kind !== "all" ? String(o.kind) : "";
    const q = String(o.query || "").trim();
    const hideDone = !!o.hideDone;
    const doneMap = o.doneMap || {};

    let tripNodeSet = null;
    if (tripId && Array.isArray(o.trips)) {
      const tr = o.trips.find(t => t && t.id === tripId);
      if (tr && Array.isArray(tr.nodeIds) && tr.nodeIds.length) {
        tripNodeSet = new Set(tr.nodeIds);
      }
    }

    return (nodes || []).filter(nd => {
      if (!nd) return false;
      if (tripNodeSet && !tripNodeSet.has(nd.id)) return false;
      if (phase && nd.phase !== phase) return false;
      if (kind && nd.kind !== kind) return false;
      if (hideDone && isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone)) return false;
      if (q) {
        const hay = [
          nd.name,
          nd.kind,
          nd.phaseLabel,
          nd.window,
          nd.shortTag,
          nd.summary,
          nd.region,
          nd.nearestStation,
          ...(nd.actions || []),
          ...((nd.readyBarter || []).map(b => `${b.item} ${b.costText}`)),
        ].join(" ");
        if (!matchQ(hay, q)) return false;
      }
      return true;
    });
  }

  /**
   * 筛选路线连线段：支持按趟次（tripId）或阶段（phase）精确过滤。
   */
  function filterChapterSegments(segments, visibleNodes, phaseOrOpts) {
    const visIds = new Set((visibleNodes || []).map(n => n.id));
    const isObj = phaseOrOpts && typeof phaseOrOpts === "object";
    const tripId = isObj && phaseOrOpts.tripId && phaseOrOpts.tripId !== "all" ? String(phaseOrOpts.tripId) : "";
    const ph = !tripId
      ? (isObj
        ? (phaseOrOpts.phase && phaseOrOpts.phase !== "all" ? String(phaseOrOpts.phase) : "")
        : (phaseOrOpts && phaseOrOpts !== "all" ? String(phaseOrOpts) : ""))
      : "";

    return (segments || []).filter(seg => {
      if (!seg) return false;
      if (tripId) {
        return seg.tripId === tripId && visIds.has(seg.from) && visIds.has(seg.to);
      }
      if (ph && seg.phase !== ph) return false;
      return visIds.has(seg.from) || visIds.has(seg.to);
    });
  }

  /**
   * 估算中英文混排 SVG 标签文本宽度（避免中文长标签超出深色底框）。
   */
  function measureLabelTextWidth(text, fontSize) {
    const fs = fontSize || 16;
    const str = String(text || "");
    let units = 0;
    for (let i = 0; i < str.length; i++) {
      const cp = str.codePointAt(i);
      if (cp > 0xffff) {
        units += 1.25;
        i += 1; // 跳过代理对低位
      } else if (cp === 32) {
        units += 0.35;
      } else if (cp <= 0x7f) {
        units += /[il1.,:|/·]/.test(str[i]) ? 0.44 : 0.62;
      } else {
        units += 1.04;
      }
    }
    return Math.ceil(units * fs + 24);
  }

  function rectOverlapArea(a, b, pad) {
    const p = pad || 0;
    const ox = Math.min(a.x + a.w + p, b.x + b.w + p) - Math.max(a.x - p, b.x - p);
    if (ox <= 0) return 0;
    const oy = Math.min(a.y + a.h + p, b.y + b.h + p) - Math.max(a.y - p, b.y - p);
    if (oy <= 0) return 0;
    return ox * oy;
  }

  /**
   * 为当前可见章节节点计算零重叠的确定性标签布局（支持自动选位 + 细引线）。
   * - compact 模式（总览）：默认仅展示「#步 地名」（选中点展示完整短标签），画面清爽不拥挤。
   * - detail 模式（聚焦单趟/单阶段）：展示「#步 地名 · 简短行动」。
   * - 已完成节点默认隐藏常驻标签（选中时仍展示），减少东北等密集区视觉噪声。
   */
  function layoutChapterMapLabels(nodes, opts) {
    const o = opts || {};
    const list = nodes || [];
    const selectedId = o.selectedId || "";
    const doneMap = o.doneMap || {};
    const mode = o.mode === "detail" ? "detail" : "compact";
    const mapW = o.mapWidth || 3328;
    const mapH = o.mapHeight || 2560;
    const fontSize = o.fontSize || 16;
    const boxH = o.boxHeight || 34;
    const margin = 20;

    // 全部可见节点的圆形障碍区，确保任何标签不压住别的编号圆点
    const pinObstacles = list.map(nd => {
      const r = (nd.priority === "P0" ? 28 : 22) + 8;
      return { id: nd.id, x: nd.x - r, y: nd.y - r, w: r * 2, h: r * 2 };
    });

    // 决定哪些节点需要展示常驻标签，并按重要度排序（选中 > P0 > P1 > step）
    const toPlace = list.filter(nd => {
      if (!nd) return false;
      const done = isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone);
      if (nd.id === selectedId) return true;
      if (o.includeDone) return true;
      return !done;
    }).sort((a, b) => {
      if (a.id === selectedId) return -1;
      if (b.id === selectedId) return 1;
      const pa = a.priority === "P0" ? 0 : (a.priority === "P1" ? 1 : 2);
      const pb = b.priority === "P0" ? 0 : (b.priority === "P1" ? 1 : 2);
      if (pa !== pb) return pa - pb;
      return (a.step || 0) - (b.step || 0);
    });

    const placedRects = [];
    const result = {};

    for (const nd of toPlace) {
      const isSel = nd.id === selectedId;
      const showTag = (mode === "detail" || isSel) && nd.shortTag;
      const text = `#${nd.step} ${nd.name}${showTag ? ` · ${nd.shortTag}` : ""}`;
      const w = Math.max(96, measureLabelTextWidth(text, fontSize));
      const h = boxH;
      const r = nd.priority === "P0" ? 28 : 22;

      // 计算附近邻居的质心方向，优先把标签摆在远离密集簇的一侧
      let nbx = 0, nby = 0, nbc = 0;
      for (const other of list) {
        if (!other || other.id === nd.id) continue;
        const dist = Math.hypot(other.x - nd.x, other.y - nd.y);
        if (dist < 420 && dist > 1) {
          nbx += (other.x - nd.x) / dist;
          nby += (other.y - nd.y) / dist;
          nbc += 1;
        }
      }
      const awayX = nbc ? -nbx : (nd.x > mapW * 0.65 ? -1 : 1);
      const awayY = nbc ? -nby : 0;

      const gap1 = r + 12;
      const candidates = [
        // Ring 1：紧贴节点 8 方位（无需引线）
        { x: nd.x + gap1, y: nd.y - h / 2, ring: 1 },
        { x: nd.x - gap1 - w, y: nd.y - h / 2, ring: 1 },
        { x: nd.x - w / 2, y: nd.y - gap1 - h, ring: 1 },
        { x: nd.x - w / 2, y: nd.y + gap1, ring: 1 },
        { x: nd.x + gap1 * 0.85, y: nd.y - gap1 * 0.7 - h, ring: 1 },
        { x: nd.x - gap1 * 0.85 - w, y: nd.y - gap1 * 0.7 - h, ring: 1 },
        { x: nd.x + gap1 * 0.85, y: nd.y + gap1 * 0.7, ring: 1 },
        { x: nd.x - gap1 * 0.85 - w, y: nd.y + gap1 * 0.7, ring: 1 },
      ];

      // Ring 2 & Ring 3：外扩多角度候选位（用细引线连回原节点，彻底消除密集区重叠）
      const rings = [
        { ring: 2, dist: r + 62, count: 12 },
        { ring: 3, dist: r + 118, count: 16 },
        { ring: 4, dist: r + 184, count: 16 },
      ];
      for (const rg of rings) {
        for (let k = 0; k < rg.count; k++) {
          const ang = (Math.PI * 2 * k) / rg.count;
          const ax = nd.x + Math.cos(ang) * rg.dist;
          const ay = nd.y + Math.sin(ang) * rg.dist;
          const rx = Math.cos(ang) >= 0.25 ? ax : (Math.cos(ang) <= -0.25 ? ax - w : ax - w / 2);
          const ry = Math.sin(ang) >= 0.25 ? ay : (Math.sin(ang) <= -0.25 ? ay - h : ay - h / 2);
          candidates.push({ x: rx, y: ry, ring: rg.ring });
        }
      }

      let best = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        const bx = Math.max(margin, Math.min(mapW - margin - w, Math.round(c.x)));
        const by = Math.max(margin, Math.min(mapH - margin - h, Math.round(c.y)));
        const rect = { x: bx, y: by, w, h };

        let lblOverlap = 0;
        for (const pr of placedRects) {
          lblOverlap += rectOverlapArea(rect, pr, 6);
        }
        let pinOverlap = 0;
        for (const po of pinObstacles) {
          pinOverlap += rectOverlapArea(rect, po, 3);
        }

        const cx = bx + w / 2;
        const cy = by + h / 2;
        const dist = Math.hypot(cx - nd.x, cy - nd.y);
        const dirDot = ((cx - nd.x) * awayX + (cy - nd.y) * awayY) / (dist || 1);
        const outPenalty = (Math.abs(bx - c.x) + Math.abs(by - c.y)) * 12;
        const score = lblOverlap * 12000 + pinOverlap * 2400 + outPenalty + c.ring * 42 + dist * 0.22 - dirDot * 22;

        if (score < bestScore) {
          bestScore = score;
          best = { x: bx, y: by, w, h, ring: c.ring };
          if (lblOverlap === 0 && pinOverlap === 0 && c.ring === 1 && outPenalty === 0 && dirDot > 0.2) {
            break;
          }
        }
      }

      if (best) {
        placedRects.push(best);
        const nearX = Math.max(best.x, Math.min(best.x + best.w, nd.x));
        const nearY = Math.max(best.y, Math.min(best.y + best.h, nd.y));
        const edgeDist = Math.hypot(nearX - nd.x, nearY - nd.y);
        const needLeader = edgeDist > r + 18;
        const ux = edgeDist > 1 ? (nearX - nd.x) / edgeDist : 0;
        const uy = edgeDist > 1 ? (nearY - nd.y) / edgeDist : 0;
        result[nd.id] = {
          id: nd.id,
          text,
          x: best.x,
          y: best.y,
          w: best.w,
          h: best.h,
          needLeader,
          lineX1: Math.round(nd.x + ux * (r + 4)),
          lineY1: Math.round(nd.y + uy * (r + 4)),
          lineX2: Math.round(nearX),
          lineY2: Math.round(nearY),
          isSel,
        };
      }
    }

    return result;
  }

  /**
   * 计算带弧度与端点缩进的路线 SVG 二次贝塞尔曲线路径：
   * - teleport（神道之门传送）采用轻盈大弧虚线，视觉上区分于实体步行路线；
   * - walk（徒步顺路连清）采用微弧实线，首尾自动避开节点圆圈，箭头清晰落于目标边缘。
   */
  function computeCurvedSegmentPath(seg, opts) {
    const o = opts || {};
    const x1 = Number(seg.x1) || 0;
    const y1 = Number(seg.y1) || 0;
    const x2 = Number(seg.x2) || 0;
    const y2 = Number(seg.y2) || 0;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 2) {
      return { d: `M ${x1} ${y1} L ${x2} ${y2}`, mx: x1, my: y1, cx: x1, cy: y1, isTeleport: seg.travelMode === "teleport" };
    }

    const ux = dx / dist;
    const uy = dy / dist;
    // 法向量（确保向北偏上或交替方向柔和展开，不遮挡节点）
    const isTeleport = seg.travelMode === "teleport";
    const isCarriage = seg.travelMode === "carriage";
    const isFast = isTeleport || isCarriage;
    const idx = Number(o.index) || 0;
    const sign = isFast ? (dx >= 0 ? -1 : 1) : (idx % 2 === 0 ? -1 : 1);
    const nx = -uy * sign;
    const ny = ux * sign;

    const bend = isFast
      ? Math.max(36, Math.min(150, dist * 0.16))
      : Math.max(14, Math.min(54, dist * 0.08));

    const trimStart = Math.min(dist * 0.25, Number(o.trimStart != null ? o.trimStart : 26));
    const trimEnd = Math.min(dist * 0.28, Number(o.trimEnd != null ? o.trimEnd : 34));
    const sx = x1 + ux * trimStart;
    const sy = y1 + uy * trimStart;
    const ex = x2 - ux * trimEnd;
    const ey = y2 - uy * trimEnd;

    const cx = (sx + ex) / 2 + nx * bend;
    const cy = (sy + ey) / 2 + ny * bend;
    // 二次贝塞尔曲线 t=0.5 精确中点：0.25*P0 + 0.5*C + 0.25*P2
    const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
    const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;

    return {
      d: `M ${Math.round(sx)} ${Math.round(sy)} Q ${Math.round(cx)} ${Math.round(cy)} ${Math.round(ex)} ${Math.round(ey)}`,
      mx: Math.round(mx),
      my: Math.round(my),
      cx: Math.round(cx),
      cy: Math.round(cy),
      isTeleport,
      isCarriage,
      isFast,
    };
  }

  /**
   * 汇总 160 回合分趟预算占比与剩余缓冲。
   */
  function summarizeTurnBudget(trips, totalTurns) {
    const total = Math.max(1, Number(totalTurns) || 160);
    const list = (trips || []).filter(Boolean);
    let allocated = 0;
    let actionTurns = 0;
    let bufferTurns = 0;
    const items = list.map(tr => {
      const turns = Math.max(0, Number(tr.estTurns) || 0);
      allocated += turns;
      const isBuffer = tr.id === "trip_5_final" || String(tr.estTurnsLabel || "").includes("缓冲");
      if (isBuffer) bufferTurns += turns;
      else actionTurns += turns;
      return {
        id: tr.id,
        code: tr.code,
        shortLabel: tr.shortLabel || tr.code,
        color: tr.color || "#0284c7",
        estTurns: turns,
        pct: Math.round((turns / total) * 1000) / 10,
        isBuffer,
      };
    });
    return {
      totalTurns: total,
      allocatedTurns: allocated,
      actionTurns,
      bufferTurns: bufferTurns || Math.max(0, total - actionTurns),
      items,
    };
  }

  /**
   * 计算单个趟次的节点完成进度（自动计入 defaultDone）。
   */
  function summarizeTripProgress(trip, doneMap, nodesById) {
    if (!trip) return { done: 0, total: 0, pct: 0, isAllDone: false };
    const steps = trip.steps || [];
    const seen = new Set();
    let total = 0;
    let done = 0;
    for (const st of steps) {
      if (!st || !st.nodeId || seen.has(st.nodeId)) continue;
      seen.add(st.nodeId);
      total += 1;
      const nd = nodesById ? nodesById[st.nodeId] : null;
      const defDone = nd ? !!nd.defaultDone : !!st.defaultDone;
      if (isChapterItemDone(`node:${st.nodeId}`, doneMap, defDone)) {
        done += 1;
      }
    }
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { done, total, pct, isAllDone: total > 0 && done === total };
  }

  /**
   * 汇总当前章节各项任务完成进度（点位、本章外传、支线/挑战状、立挖角色；兼容 defaultDone）。
   */
  function summarizeChapterProgress(cp, doneMap) {
    const dm = doneMap || {};
    const nodes = (cp && cp.mapNodes) || [];
    const curParalogues = ((cp && cp.paralogues) || []).filter(p => p.scope === "current");
    const quests = (cp && cp.quests) || [];
    const readyRecruits = ((cp && cp.recruits) || []).filter(r => r.group === "now" || r.group === "prep");

    const countOf = (list, prefix, alreadyDoneFn) => {
      let done = 0;
      for (const it of list) {
        const defDone = Boolean(it.defaultDone) || Boolean(alreadyDoneFn && alreadyDoneFn(it));
        if (isChapterItemDone(`${prefix}:${it.id}`, dm, defDone)) done += 1;
      }
      return { done, total: list.length };
    };

    const nodeStat = countOf(nodes, "node");
    const paraStat = countOf(curParalogues, "para");
    const questStat = countOf(quests, "quest");
    const recStat = countOf(readyRecruits, "rec", r => !!r.isRecruited);

    const coreDone = paraStat.done + questStat.done + recStat.done;
    const coreTotal = paraStat.total + questStat.total + recStat.total;
    const pct = coreTotal > 0 ? Math.round((coreDone / coreTotal) * 100) : 0;

    return {
      nodes: nodeStat,
      paralogues: paraStat,
      quests: questStat,
      recruits: recStat,
      coreDone,
      coreTotal,
      pct,
    };
  }

  /**
   * 将招募名单按「现在立挖 / 本章补条件 / 后续铺路」三组拆分。
   */
  function groupRecruits(recruits) {
    const out = { now: [], prep: [], future: [] };
    for (const r of recruits || []) {
      if (!r) continue;
      const g = r.group === "now" ? "now" : (r.group === "future" ? "future" : "prep");
      out[g].push(r);
    }
    return out;
  }

  /**
   * 围绕给定章节节点（及可选标签框）计算紧凑 SVG viewBox，用于聚焦某趟次、阶段或单个地点。
   */
  function computeChapterFitViewBox(nodes, fallbackBox, mapW, mapH, extraBoxes) {
    const fb = Array.isArray(fallbackBox) && fallbackBox.length === 4 ? fallbackBox : [210, 230, 2900, 2100];
    const list = nodes || [];
    if (!list.length) return fb.slice();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of list) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    for (const bx of extraBoxes || []) {
      if (!bx) continue;
      if (bx.x < minX) minX = bx.x;
      if (bx.x + bx.w > maxX) maxX = bx.x + bx.w;
      if (bx.y < minY) minY = bx.y;
      if (bx.y + bx.h > maxY) maxY = bx.y + bx.h;
    }
    const hasExtra = Array.isArray(extraBoxes) && extraBoxes.length > 0;
    const padX = hasExtra ? Math.max(90, (maxX - minX) * 0.08) : Math.max(260, (maxX - minX) * 0.22);
    const padY = hasExtra ? Math.max(80, (maxY - minY) * 0.08) : Math.max(210, (maxY - minY) * 0.22);
    const mw = mapW || 3328;
    const mh = mapH || 2560;
    const w = Math.max(820, Math.min(mw, (maxX - minX) + padX * 2));
    const h = Math.max(620, Math.min(mh, (maxY - minY) + padY * 2));
    const x = Math.max(0, Math.min(mw - w, minX - padX));
    const y = Math.max(0, Math.min(mh - h, minY - padY));
    return [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
  }

  function summarizeWeeklySchedule(weeklySchedule, doneMap) {
    const dm = doneMap || {};
    const cycles = (weeklySchedule && weeklySchedule.cycles) || [];
    let done = 0;
    const items = cycles.map(cy => {
      const key = `week:${cy.id}`;
      const isDone = isChapterItemDone(key, dm, !!cy.defaultDone);
      if (isDone) done += 1;
      return { ...cy, doneKey: key, done: isDone };
    });
    return { total: items.length, done, cycles: items };
  }

  /**
   * 生成当前章节纯文本 / Markdown 行动清单（含分趟次实操路线与当前勾选进度，支持一键复制离线查看）。
   */
  function buildChapterPlainText(cp, doneMap) {
    if (!cp) return "";
    const dm = doneMap || {};
    const chk = (key, defDone) => (isChapterItemDone(key, dm, defDone) ? "[x]" : "[ ]");
    const nodesById = {};
    for (const n of cp.mapNodes || []) nodesById[n.id] = n;

    const lines = [
      `# ${cp.routeName || ""} · ${cp.part || ""} ${cp.title || ""}`,
      `> 自由行动：${cp.freeTurns || "?"} 回合（${cp.dateRange || ""}）｜当前名声：Lv${cp.currentRenown ?? "?"}｜主线出击：${cp.deployLimit || "?"} 人`,
      "",
    ];

    if (cp.criticalAlerts && cp.criticalAlerts.length) {
      lines.push("## 必看防坑与死线预警");
      for (const a of cp.criticalAlerts) {
        lines.push(`- **${a.title}**：${a.body}`);
      }
      lines.push("");
    }

    if (cp.trips && cp.trips.length) {
      const tbl = buildTurnScheduleTable(cp.trips, cp.freeTurns);
      lines.push(`## 一、分趟次实操路线规划（前 ${tbl.actionTripCount} 趟实操约 ${tbl.actionTurns}T，余约 ${tbl.bufferTurns}T 缓冲，共 ${tbl.totalTurns}T）`);
      for (const tr of cp.trips) {
        const tRow = tbl.rows.find(r => r.id === tr.id);
        const cumTxt = tRow ? `｜累计 ${tRow.cumTurns}/${tbl.totalTurns}T·余 ${tRow.remTurns}T` : "";
        lines.push(`### ${tr.code} · ${tr.title}（${tr.window}｜${tr.estTurnsLabel || `${tr.estTurns}T`}${cumTxt}）`);
        if (tr.departDate || tr.returnByDate) {
          lines.push(`- **出回窗口**：出发 ${tr.departDate || "—"} → 回城 ${tr.returnByDate || "—"}${tr.weeklyCycleTag ? `（${tr.weeklyCycleTag}）` : ""}`);
        }
        if (tr.departure) lines.push(`- **出发方式**：${tr.departure}`);
        if (tr.prepInTown && tr.prepInTown.length) {
          lines.push(`- **出发前帝都准备**：${tr.prepInTown.join("；")}`);
        }
        for (const st of tr.steps || []) {
          const nd = nodesById[st.nodeId];
          const stepTag = nd ? `#${nd.step} ${nd.name}` : (st.name || st.nodeId);
          const stTurnTxt = st.turnsLabel ? ` [${st.turnsLabel}]` : (st.estTurns != null ? ` [${st.estTurns}T]` : "");
          lines.push(`  - ${chk(`node:${st.nodeId}`, nd ? nd.defaultDone : st.defaultDone)} **${stepTag}**${stTurnTxt}：${st.action}`);
        }
        if (tr.rewards && tr.rewards.length) {
          lines.push(`- **本趟收获**：${tr.rewards.join(" ｜ ")}`);
        }
        if (tr.tip) lines.push(`- **要点**：${tr.tip}`);
      }
      if (cp.levelingMilestones && cp.levelingMilestones.length) {
        lines.push("### 本章主力升级与转职卡点");
        for (const m of cp.levelingMilestones) lines.push(`- ${m}`);
      }
      lines.push("");
    }

    const wk = cp.weeklySchedule;
    if (wk && Array.isArray(wk.cycles) && wk.cycles.length) {
      lines.push("## 二、每周半价训练与 13 天周六回城排期（周日 06:00 刷新）");
      if (wk.headline) lines.push(wk.headline);
      for (const cy of wk.cycles) {
        const wkT = cy.turnsLabel || (cy.estTurns != null ? `${cy.estTurns}T` : "");
        lines.push(`- ${chk(`week:${cy.id}`, !!cy.defaultDone)} **${cy.weekLabel}** [${cy.dateSpan}${wkT ? `｜${wkT}` : ""}] 回城枢纽：${cy.hubWindow}｜出发 ${cy.departWindow} → 回城 ${cy.returnWindow}｜半价：${(cy.halfPriceChecklist || []).join("；")}｜重点：${cy.focus}`);
      }
      lines.push("");
    }

    if (cp.calendarMarks && cp.calendarMarks.length) {
      lines.push("## 三、日历必标日期与行动时间轴");
      for (const c of cp.calendarMarks) {
        const skipTxt = c.skippedByChoice ? " [按选择跳过]" : "";
        lines.push(`- ${chk(`cal:${c.id}`, !!c.defaultDone)} **${c.date}** [${c.chapterTag}]${skipTxt} ${c.title}（${c.where}）`);
        if (c.detail) lines.push(`  - ${c.detail}`);
      }
      lines.push("");
    }

    const curParas = (cp.paralogues || []).filter(p => p.scope === "current");
    const upParas = (cp.paralogues || []).filter(p => p.scope !== "current");
    if (curParas.length) {
      lines.push("## 四、本章外传清单");
      for (const p of curParas) {
        const skipTxt = p.skippedByChoice ? " [按选择跳过]" : "";
        lines.push(`- ${chk(`para:${p.id}`, !!p.defaultDone)} ${p.code} 《${p.title}》（${p.owner}）${skipTxt}｜窗口：${p.acceptWindow}｜截止：${p.deadline}｜接取：${p.npcAndPlace} → ${p.battlePlace}｜报酬：${p.rewards}｜解锁：${p.unlocks}`);
      }
      lines.push("");
    }
    if (upParas.length) {
      lines.push("### 后续章节外传提前标日历");
      for (const p of upParas) {
        lines.push(`- ${chk(`para:${p.id}`, false)} ${p.code} 《${p.title}》（${p.owner} · ${p.chapter}）｜窗口：${p.acceptWindow}｜日历提醒：${p.calendarTip}｜解锁：${p.unlocks}`);
      }
      lines.push("");
    }

    if (cp.recruits && cp.recruits.length) {
      lines.push("## 五、本章招募规划");
      const grps = groupRecruits(cp.recruits);
      const secNames = [
        ["now", "现在就能立刻挖角"],
        ["prep", "名声已够 · 补支援/外传/道具即可挖"],
        ["future", "本章提前铺路给后续章节与第 2 部"],
      ];
      for (const [gk, glabel] of secNames) {
        if (!grps[gk].length) continue;
        lines.push(`### ${glabel}`);
        for (const r of grps[gk]) {
          const mark = isChapterItemDone(`rec:${r.id}`, dm, !!r.isRecruited) ? "[x]" : "[ ]";
          const req = [r.renown != null ? `名声${r.renown}` : "", r.support != null ? `支援${r.support}` : ""].filter(Boolean).join("/");
          lines.push(`- ${mark} **${r.name}** [${r.tier}]（${r.statusLabel}${req ? ` · ${req}` : ""}）：${r.cond}｜${r.note}`);
        }
      }
      lines.push("");
    }

    if (cp.quests && cp.quests.length) {
      lines.push("## 六、本章支线与名声挑战状");
      for (const q of cp.quests) {
        lines.push(`- ${chk(`quest:${q.id}`, q.defaultDone)} [${q.priority}·${q.kind}] **${q.title}**（期限 ${q.deadline}）｜${q.acceptAt} → ${q.place}｜报酬：${q.rewards}`);
      }
      lines.push("");
    }

    if (cp.readyBarterNow && cp.readyBarterNow.length) {
      lines.push("## 七、库存已齐 · 本章立换道具（范达尔商会）");
      for (const b of cp.readyBarterNow) {
        lines.push(`- [${b.priority}] **${b.item}** @ ${b.place}（${b.costText}）`);
      }
      lines.push("");
    }

    if (cp.bossPrep && cp.bossPrep.tips && cp.bossPrep.tips.length) {
      lines.push(`## 八、主线终战备战：${cp.bossPrep.battleName || ""}`);
      for (const t of cp.bossPrep.tips) lines.push(`- ${t}`);
      lines.push("");
    }

    return lines.join("\n").trim();
  }

  /**
   * 生成独立可离线打开的章节路线专题地图 HTML（带零重叠标签、传送/步行区分曲线与分趟清点表）。
   */
  function buildChapterStandaloneMapHtml(opts) {
    const o = opts || {};
    const cp = o.chapterPlan || {};
    const title = o.title || `万紫千红 · ${cp.title || "当前章节"}路线地图`;
    const mapImg = o.mapImageDataUrl || "./assets/world_map.jpg";
    const mapW = o.mapWidth || 3328;
    const mapH = o.mapHeight || 2560;
    const vb = o.viewBox || [210, 230, 2900, 2100];
    const nodes = o.nodes || [];
    const segments = o.segments || [];
    const stations = o.stations || [];
    const doneMap = o.doneMap || {};
    const detailLabels = !!o.detailLabels;

    const segSvg = segments.map((s, idx) => {
      const geo = computeCurvedSegmentPath(s, { index: idx });
      const dash = geo.isTeleport ? ` stroke-dasharray="16 10"` : (geo.isCarriage ? ` stroke-dasharray="8 8"` : "");
      const wMain = geo.isFast ? 4.8 : 6.2;
      const op = geo.isFast ? 0.85 : 0.96;
      return `<path d="${geo.d}" fill="none" stroke="#0f172a" stroke-width="${wMain + 5}" stroke-opacity="0.45" stroke-linecap="round"/>` +
        `<path d="${geo.d}" fill="none" stroke="${escHtml(s.color)}" stroke-width="${wMain}" stroke-opacity="${op}"${dash} stroke-linecap="round"/>`;
    }).join("");

    const stSvg = stations.map(st =>
      `<g transform="translate(${st.x},${st.y})"><rect x="-13" y="-13" width="26" height="26" rx="5" fill="#0f766e" stroke="#fff" stroke-width="2.5"/><text y="5" text-anchor="middle" fill="#fff" font-size="14" font-weight="800">站</text></g>`
    ).join("");

    const labelMap = layoutChapterMapLabels(nodes, {
      doneMap,
      mode: detailLabels ? "detail" : "compact",
      mapWidth: mapW,
      mapHeight: mapH,
      fontSize: 16,
      boxHeight: 34,
    });

    const pinSvg = nodes.map(nd => {
      const done = isChapterItemDone(`node:${nd.id}`, doneMap, nd.defaultDone);
      const fill = done ? "#64748b" : (nd.phaseColor || "#0284c7");
      const r = nd.priority === "P0" ? 28 : 22;
      return `<g transform="translate(${nd.x},${nd.y})" opacity="${done ? 0.5 : 1}">
        <circle r="${r + 10}" fill="${fill}" fill-opacity="0.24"/>
        <circle r="${r}" fill="${fill}" stroke="#fff" stroke-width="4.5"/>
        <text y="7" text-anchor="middle" fill="#fff" font-size="19" font-weight="800">${escHtml(done ? "✓" : String(nd.step))}</text>
      </g>`;
    }).join("");

    const lblSvg = Object.values(labelMap).map(lb => {
      const nd = nodes.find(n => n.id === lb.id) || {};
      const fill = nd.phaseColor || "#0284c7";
      const leader = lb.needLeader
        ? `<line x1="${lb.lineX1}" y1="${lb.lineY1}" x2="${lb.lineX2}" y2="${lb.lineY2}" stroke="${escHtml(fill)}" stroke-width="2.5" stroke-opacity="0.9"/>`
        : "";
      return `${leader}<g><rect x="${lb.x}" y="${lb.y}" width="${lb.w}" height="${lb.h}" rx="8" fill="rgba(15,23,42,0.92)" stroke="${escHtml(fill)}" stroke-width="2.2"/><text x="${lb.x + 12}" y="${lb.y + 22}" fill="#fff" font-size="16" font-weight="700">${escHtml(lb.text)}</text></g>`;
    }).join("");

    const rows = nodes.map(nd => `<tr>
      <td><b>#${nd.step}</b></td>
      <td>${escHtml(nd.phaseLabel)}</td>
      <td><b>${escHtml(nd.name)}</b><br><small>${escHtml(nd.window)}</small></td>
      <td>${escHtml(nd.kind)}</td>
      <td>${escHtml(nd.summary)}</td>
    </tr>`).join("");

    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title>
<style>body{margin:0;background:#0f172a;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Noto Sans SC",sans-serif}header{padding:12px 18px;background:#1e293b;border-bottom:1px solid #334155}header h1{margin:0;font-size:18px}svg{width:100%;height:auto;display:block;background:#020617}table{width:100%;border-collapse:collapse;font-size:13px;background:#0f172a}th,td{padding:8px 10px;border-bottom:1px solid #1e293b;text-align:left;vertical-align:top}th{background:#1e293b;color:#cbd5e1}</style></head>
<body><header><h1>${escHtml(title)}（共 ${nodes.length} 处关键节点 · 虚线=马兹神道之门 / 点线=合乘马车 / 实线=顺路徒步）</h1></header>
<svg viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet"><image href="${escHtml(mapImg)}" x="0" y="0" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>${segSvg}${stSvg}${pinSvg}${lblSvg}</svg>
<table><thead><tr><th>步</th><th>阶段</th><th>地点与时机</th><th>类型</th><th>行动要点</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  /**
   * 生成 160T 全章分趟 T 数缩略总表（含累计 T、剩余 T、约合天数与实操/缓冲拆分）。
   */
  function buildTurnScheduleTable(trips, totalTurns) {
    const total = Math.max(1, Number(totalTurns) || 160);
    const list = (trips || []).filter(Boolean);
    let cum = 0;
    let actionTurns = 0;
    let bufferTurns = 0;
    let actionTripCount = 0;
    const rows = list.map(tr => {
      const t = Math.max(0, Number(tr.estTurns) || 0);
      cum += t;
      const isBuffer = tr.id === "trip_5_final" || String(tr.estTurnsLabel || "").includes("缓冲");
      if (isBuffer) {
        bufferTurns += t;
      } else {
        actionTurns += t;
        actionTripCount += 1;
      }
      const stepTurns = (tr.steps || []).map(st => ({
        name: st.name || "",
        nodeId: st.nodeId || "",
        estTurns: st.estTurns != null ? Number(st.estTurns) : null,
        turnsLabel: st.turnsLabel || (st.estTurns != null ? `${st.estTurns}T` : ""),
      }));
      return {
        id: tr.id,
        order: tr.order ?? 0,
        code: tr.code || "",
        shortLabel: tr.shortLabel || tr.code || "",
        title: tr.title || "",
        phase: tr.phase || "",
        color: tr.color || "#0284c7",
        window: tr.window || "",
        departDate: tr.departDate || "",
        returnByDate: tr.returnByDate || "",
        weeklyCycleTag: tr.weeklyCycleTag || "",
        estTurns: t,
        estTurnsLabel: tr.estTurnsLabel || `${t}T`,
        cumTurns: cum,
        remTurns: Math.max(0, total - cum),
        estDays: Math.round((t / 4) * 10) / 10,
        cumDays: Math.round((cum / 4) * 10) / 10,
        pct: Math.round((t / total) * 1000) / 10,
        isBuffer,
        stepTurns,
      };
    });
    return {
      totalTurns: total,
      allocatedTurns: cum,
      actionTripCount,
      actionTurns,
      bufferTurns: bufferTurns || Math.max(0, total - actionTurns),
      rows,
    };
  }

  /**
   * 按顶部筛选条件（趟次 / 阶段 / 类型 / 搜索关键词 / 隐藏已完成）同步筛选阶段卡片，
   * 确保图文一体的文字版严格遵循顶部选择。
   */
  function filterChapterTrips(trips, opts) {
    const o = opts || {};
    const list = (trips || []).filter(Boolean);
    const tripId = o.tripId && o.tripId !== "all" ? String(o.tripId) : "";
    const phase = !tripId && o.phase && o.phase !== "all" ? String(o.phase) : "";
    const kind = o.kind && o.kind !== "all" ? String(o.kind) : "";
    const q = String(o.query || "").trim();
    const hideDone = !!o.hideDone;
    const doneMap = o.doneMap || {};
    const nodesById = o.nodesById || {};

    return list.filter(tr => {
      if (tripId && tr.id !== tripId) return false;
      if (phase && tr.phase !== phase) return false;
      if (hideDone) {
        const prog = summarizeTripProgress(tr, doneMap, nodesById);
        if (prog.total > 0 && prog.isAllDone) return false;
      }
      if (kind) {
        const hasKind = (tr.nodeIds || []).some(nid => nodesById[nid] && nodesById[nid].kind === kind)
          || (tr.steps || []).some(st => (nodesById[st.nodeId] && nodesById[st.nodeId].kind === kind) || st.kind === kind);
        if (!hasKind) return false;
      }
      if (q) {
        const hay = [
          tr.code,
          tr.shortLabel,
          tr.title,
          tr.window,
          tr.departDate,
          tr.returnByDate,
          tr.weeklyCycleTag,
          tr.departure,
          tr.tip,
          ...(tr.prepInTown || []),
          ...(tr.rewards || []),
          ...((tr.steps || []).map(st => `${st.name || ""} ${st.action || ""}`)),
          ...((tr.stageRoute && tr.stageRoute.waypoints) || []).map(w => `${w.name || ""} ${w.tag || ""}`),
        ].join(" ");
        if (!matchQ(hay, q)) return false;
      }
      return true;
    });
  }

  /**
   * 为单个阶段专属内嵌地图计算紧凑且带留白的 SVG viewBox（默认 16:9 宽屏视野）。
   */
  function computeStageMapViewBox(waypoints, opts) {
    const o = opts || {};
    const mapW = Number(o.mapWidth) || 3328;
    const mapH = Number(o.mapHeight) || 2560;
    const aspect = Number(o.aspect) || (16 / 9);
    const minW = Number(o.minWidth) || 960;
    const minH = Number(o.minHeight) || Math.round(minW / aspect);
    const padX = Number(o.padX) || 230;
    const padY = Number(o.padY) || 170;

    const pts = (waypoints || []).filter(p => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    if (!pts.length) return [210, 230, 2900, 1630];

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      const px = Number(p.x), py = Number(p.y);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }

    let w = Math.max(minW, (maxX - minX) + padX * 2);
    let h = Math.max(minH, (maxY - minY) + padY * 2);
    if (w / h < aspect) {
      w = h * aspect;
    } else {
      h = w / aspect;
    }
    w = Math.min(mapW, Math.round(w));
    h = Math.min(mapH, Math.round(h));

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const vx = Math.max(0, Math.min(mapW - w, Math.round(cx - w / 2)));
    const vy = Math.max(0, Math.min(mapH - h, Math.round(cy - h / 2)));
    return [vx, vy, w, h];
  }

  return {
    MARK_META,
    KIND_ORDER,
    isChapterItemDone,
    filterChapterNodes,
    filterChapterSegments,
    filterChapterTrips,
    measureLabelTextWidth,
    layoutChapterMapLabels,
    computeCurvedSegmentPath,
    summarizeTurnBudget,
    buildTurnScheduleTable,
    summarizeTripProgress,
    summarizeWeeklySchedule,
    summarizeChapterProgress,
    groupRecruits,
    computeChapterFitViewBox,
    computeStageMapViewBox,
    buildChapterPlainText,
    buildChapterStandaloneMapHtml,
  };
});
