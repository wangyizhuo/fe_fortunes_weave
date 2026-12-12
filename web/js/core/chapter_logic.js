/* 当前章节规划（文字版 + 地图版）纯核心逻辑（零 DOM 依赖，Node.js 可直接单元测试） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.FE = root.FE || {};
  root.FE.chapterLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  const MARK_META = {
    critical: { label: "🚨 死线红标", tone: "bad" },
    must: { label: "📌 必标日期", tone: "soon" },
    high: { label: "🔥 重点阶段", tone: "ok" },
    preview: { label: "🔭 下章预告", tone: "muted" },
  };

  const KIND_ORDER = ["主线前置", "大本营/外传", "外传", "必做支线", "支线", "挑战状", "商会兑换", "迷宫", "主线决战"];

  function norm(s) {
    return String(s || "").trim().toLowerCase();
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, m => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[m]));
  }

  /**
   * 按阶段、任务类型、关键词与已完成隐藏筛选章节地图点位。
   */
  function filterChapterNodes(nodes, opts) {
    const o = opts || {};
    const phase = o.phase && o.phase !== "all" ? String(o.phase) : "";
    const kind = o.kind && o.kind !== "all" ? String(o.kind) : "";
    const q = norm(o.query);
    const hideDone = !!o.hideDone;
    const doneMap = o.doneMap || {};

    return (nodes || []).filter(nd => {
      if (!nd) return false;
      if (phase && nd.phase !== phase) return false;
      if (kind && nd.kind !== kind) return false;
      if (hideDone && doneMap[`node:${nd.id}`]) return false;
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
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /**
   * 筛选路线连线段：仅保留起点或终点在可见集合中的对应阶段连线。
   */
  function filterChapterSegments(segments, visibleNodes, phase) {
    const visIds = new Set((visibleNodes || []).map(n => n.id));
    const ph = phase && phase !== "all" ? String(phase) : "";
    return (segments || []).filter(seg => {
      if (!seg) return false;
      if (ph && seg.phase !== ph) return false;
      return visIds.has(seg.from) || visIds.has(seg.to);
    });
  }

  /**
   * 汇总当前章节各项任务完成进度（点位、本章外传、支线/挑战状、立挖角色）。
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
        if ((alreadyDoneFn && alreadyDoneFn(it)) || dm[`${prefix}:${it.id}`]) done += 1;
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
   * 围绕给定章节节点计算紧凑 SVG viewBox，用于聚焦某阶段或单个地点。
   */
  function computeChapterFitViewBox(nodes, fallbackBox, mapW, mapH) {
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
    const padX = Math.max(240, (maxX - minX) * 0.16);
    const padY = Math.max(200, (maxY - minY) * 0.16);
    const mw = mapW || 3328;
    const mh = mapH || 2560;
    const w = Math.max(760, Math.min(mw, (maxX - minX) + padX * 2));
    const h = Math.max(580, Math.min(mh, (maxY - minY) + padY * 2));
    const x = Math.max(0, Math.min(mw - w, minX - padX));
    const y = Math.max(0, Math.min(mh - h, minY - padY));
    return [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
  }

  /**
   * 生成当前章节纯文本 / Markdown 行动清单（含当前勾选进度，支持一键复制离线查看）。
   */
  function buildChapterPlainText(cp, doneMap) {
    if (!cp) return "";
    const dm = doneMap || {};
    const chk = key => (dm[key] ? "[x]" : "[ ]");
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

    if (cp.calendarMarks && cp.calendarMarks.length) {
      lines.push("## 一、日历必标日期与行动时间轴");
      for (const c of cp.calendarMarks) {
        lines.push(`- ${chk(`cal:${c.id}`)} **${c.date}** [${c.chapterTag}] ${c.title}（${c.where}）`);
        if (c.detail) lines.push(`  - ${c.detail}`);
      }
      lines.push("");
    }

    const curParas = (cp.paralogues || []).filter(p => p.scope === "current");
    const upParas = (cp.paralogues || []).filter(p => p.scope !== "current");
    if (curParas.length) {
      lines.push("## 二、本章外传清单");
      for (const p of curParas) {
        lines.push(`- ${chk(`para:${p.id}`)} ${p.code} 《${p.title}》（${p.owner}）｜窗口：${p.acceptWindow}｜截止：${p.deadline}｜接取：${p.npcAndPlace} → ${p.battlePlace}｜报酬：${p.rewards}｜解锁：${p.unlocks}`);
      }
      lines.push("");
    }
    if (upParas.length) {
      lines.push("### 后续章节外传提前标日历（10~11 章）");
      for (const p of upParas) {
        lines.push(`- ${chk(`para:${p.id}`)} ${p.code} 《${p.title}》（${p.owner} · ${p.chapter}）｜窗口：${p.acceptWindow}｜日历提醒：${p.calendarTip}｜解锁：${p.unlocks}`);
      }
      lines.push("");
    }

    if (cp.recruits && cp.recruits.length) {
      lines.push("## 三、本章招募规划");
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
          const mark = r.isRecruited || dm[`rec:${r.id}`] ? "[x]" : "[ ]";
          const req = [r.renown != null ? `名声${r.renown}` : "", r.support != null ? `支援${r.support}` : ""].filter(Boolean).join("/");
          lines.push(`- ${mark} **${r.name}** [${r.tier}]（${r.statusLabel}${req ? ` · ${req}` : ""}）：${r.cond}｜${r.note}`);
        }
      }
      lines.push("");
    }

    if (cp.quests && cp.quests.length) {
      lines.push("## 四、本章支线与名声挑战状");
      for (const q of cp.quests) {
        lines.push(`- ${chk(`quest:${q.id}`)} [${q.priority}·${q.kind}] **${q.title}**（期限 ${q.deadline}）｜${q.acceptAt} → ${q.place}｜报酬：${q.rewards}`);
      }
      lines.push("");
    }

    if (cp.readyBarterNow && cp.readyBarterNow.length) {
      lines.push("## 五、库存已齐 · 本章立换道具（范达尔商会）");
      for (const b of cp.readyBarterNow) {
        lines.push(`- [${b.priority}] **${b.item}** @ ${b.place}（${b.costText}）`);
      }
      lines.push("");
    }

    if (cp.bossPrep && cp.bossPrep.tips && cp.bossPrep.tips.length) {
      lines.push(`## 六、主线终战备战：${cp.bossPrep.battleName || ""}`);
      for (const t of cp.bossPrep.tips) lines.push(`- ${t}`);
      lines.push("");
    }

    return lines.join("\n").trim();
  }

  /**
   * 生成独立可离线打开的章节路线专题地图 HTML（带分阶段虚线箭头、序号标点与行动清单）。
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

    const segSvg = segments.map(s =>
      `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="#0f172a" stroke-width="10" stroke-opacity="0.45" stroke-linecap="round"/>` +
      `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${escHtml(s.color)}" stroke-width="5.5" stroke-dasharray="16 10" stroke-linecap="round"/>`
    ).join("");

    const stSvg = stations.map(st =>
      `<g transform="translate(${st.x},${st.y})"><rect x="-13" y="-13" width="26" height="26" rx="5" fill="#0f766e" stroke="#fff" stroke-width="2.5"/><text y="5" text-anchor="middle" fill="#fff" font-size="14" font-weight="800">站</text></g>`
    ).join("");

    const pinSvg = nodes.map(nd => {
      const done = !!doneMap[`node:${nd.id}`];
      const fill = done ? "#64748b" : (nd.phaseColor || "#0284c7");
      const r = nd.priority === "P0" ? 28 : 22;
      const flipLeft = nd.x > 2450;
      const lbl = `#${nd.step} ${nd.name}${nd.shortTag ? ` · ${nd.shortTag}` : ""}`;
      const bw = Math.min(410, Math.max(120, lbl.length * 17 + 26));
      const lx = flipLeft ? -(r + 10 + bw) : (r + 10);
      return `<g transform="translate(${nd.x},${nd.y})" opacity="${done ? 0.55 : 1}">
        <circle r="${r + 10}" fill="${fill}" fill-opacity="0.25"/>
        <circle r="${r}" fill="${fill}" stroke="#fff" stroke-width="4.5"/>
        <text y="7" text-anchor="middle" fill="#fff" font-size="19" font-weight="800">${escHtml(done ? "✓" : String(nd.step))}</text>
        <rect x="${lx}" y="-19" width="${bw}" height="36" rx="8" fill="rgba(15,23,42,0.92)" stroke="${fill}" stroke-width="2.5"/>
        <text x="${lx + 11}" y="6" fill="#fff" font-size="17" font-weight="700">${escHtml(lbl)}</text>
      </g>`;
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
<body><header><h1>${escHtml(title)}（共 ${nodes.length} 处关键节点）</h1></header>
<svg viewBox="${vb.join(" ")}" preserveAspectRatio="xMidYMid meet"><image href="${escHtml(mapImg)}" x="0" y="0" width="${mapW}" height="${mapH}" preserveAspectRatio="none"/>${segSvg}${stSvg}${pinSvg}</svg>
<table><thead><tr><th>步</th><th>阶段</th><th>地点与时机</th><th>类型</th><th>行动要点</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  return {
    MARK_META,
    KIND_ORDER,
    filterChapterNodes,
    filterChapterSegments,
    summarizeChapterProgress,
    groupRecruits,
    computeChapterFitViewBox,
    buildChapterPlainText,
    buildChapterStandaloneMapHtml,
  };
});
