/* 全程成长偏离诊断、多线因果融合（合成）与职业转型视图（100% 数据驱动自 out/data/route.json["growthAudit"]） */
(function (root) {
  const U = root.FE.utils;
  const AL = root.FE.auditLogic;
  const LL = root.FE.linksLogic;
  const SL = root.FE.stargazeLogic;

  function diffTone(v) {
    if (v >= 3) return "ok";
    if (v <= -3) return "danger";
    if (v >= 1.5) return "soft-ok";
    if (v <= -1.5) return "soft-warn";
    return "muted";
  }

  function renderClassLink(clsName, ctx) {
    if (!clsName || clsName === "个人基础") return `<span>${U.esc(clsName || "—")}</span>`;
    const reg = ctx && ctx.registry;
    if (LL && typeof LL.renderEntityLink === "function" && reg) {
      return LL.renderEntityLink(reg, "class", clsName, { tierBadge: true });
    }
    return `<span>${U.esc(clsName)}</span>`;
  }

  function renderCharLink(name, ctx) {
    const reg = ctx && ctx.registry;
    if (LL && typeof LL.renderEntityLink === "function" && reg) {
      return LL.renderEntityLink(reg, "char", name, { bilingual: true });
    }
    return `<b>${U.esc(name)}</b>`;
  }

  const _auditComputeCache = new Map();
  const _pickerGroupCache = new Map();

  function getCachedAudit(ch, includeGap, futCls, ga, sgClasses) {
    const key = `${ga.shotKey || ""}|${ch.name}|${includeGap ? 1 : 0}|${futCls}`;
    let hit = _auditComputeCache.get(key);
    if (!hit) {
      hit = AL.computeCharFullAudit(ch, { includeGap, futureClass: futCls }, ga, sgClasses);
      if (_auditComputeCache.size > 256) _auditComputeCache.clear();
      _auditComputeCache.set(key, hit);
    }
    return hit;
  }

  function renderClassPicker(computed, sgData) {
    const ch = computed.char;
    const sl = U.slug(ch);
    const curSel = computed.futureClass;
    const quickList = [];
    const seen = new Set();
    const pushQuick = (cls, label) => {
      if (!cls || seen.has(cls)) return;
      seen.add(cls);
      quickList.push({ cls, label });
    };
    pushQuick(ch.now.curClass, `当前：${ch.now.curClass}`);
    for (const p of computed.diagnosis.pivotAdvice.recommendedClasses.slice(0, 3)) {
      pushQuick(p.cls, p.cls);
    }
    for (const rq of ch.required || []) {
      pushQuick(rq, `必考：${rq}`);
    }
    pushQuick("个人基础", "纯个人基础");

    const quickBtns = quickList.map(q =>
      `<button type="button" class="pill${curSel === q.cls ? " on" : ""}" data-au-cls="${U.esc(sl)}" data-au-val="${U.esc(q.cls)}">${U.esc(q.label)}</button>`
    ).join("");

    // 下拉框覆盖全部职业（按阶段分组，按 owned 列表缓存分组结果避免每角色重复排序 86 职业）
    const sgClasses = (sgData && sgData.growthData && sgData.growthData.classes) || {};
    const sgClassNames = Object.keys(sgClasses);
    const sgClassMeta = (sgData && sgData.classMeta) || {};
    let optGroupsHtml = `<option value="个人基础"${curSel === "个人基础" ? " selected" : ""}>个人基础（无职业修正）</option>`;
    if (SL && typeof SL.groupClassesForPicker === "function" && sgClassNames.length) {
      const ownKey = (ch.owned || []).join("|") + "::" + sgClassNames.length;
      let grouped = _pickerGroupCache.get(ownKey);
      if (!grouped) {
        grouped = SL.groupClassesForPicker(sgClassNames, sgClassMeta, ch.owned || []);
        if (_pickerGroupCache.size > 64) _pickerGroupCache.clear();
        _pickerGroupCache.set(ownKey, grouped);
      }
      for (const grp of grouped) {
        const opts = (grp.items || []).map(c =>
          `<option value="${U.esc(c.name)}"${curSel === c.name ? " selected" : ""}>${U.esc(c.name)}${c.owned ? "（已有）" : ""}</option>`
        ).join("");
        if (opts) optGroupsHtml += `<optgroup label="${U.esc(grp.label)}">${opts}</optgroup>`;
      }
    } else {
      for (const cn of sgClassNames) {
        optGroupsHtml += `<option value="${U.esc(cn)}"${curSel === cn ? " selected" : ""}>${U.esc(cn)}</option>`;
      }
    }

    const mountBadge = computed.mountApplied && ch.mount
      ? `<span class="au-badge ok">🐴 含 ${U.esc(ch.mount.name)} 亲密${ch.mount.bondLevel}${curSel === "战车兵" ? " ×2" : ""}</span>`
      : "";

    return `<div class="au-cls-bar">
      <span class="sk-flbl">未来 40 级基准职业</span>
      <div class="pills">${quickBtns}</div>
      <select class="sg-sel au-cls-sel" data-au-cls-sel="${U.esc(sl)}" aria-label="${U.esc(ch.name)} 未来40级基准职业">${optGroupsHtml}</select>
      ${mountBadge}
    </div>`;
  }

  function renderOverviewRow(item, ctx) {
    const ch = item.char;
    const sl = U.slug(ch);
    const d = item.diagnosis;
    const tot = item.totals;
    const tierCls = ch.tier === "P0" ? "r1" : ch.tier === "P1" ? "r2" : "r3";

    const keyChips = item.rows
      .filter(r => r.isCore || Math.abs(r.fullDiff) >= 3)
      .sort((a, b) => (b.isCore ? 1 : 0) - (a.isCore ? 1 : 0) || Math.abs(b.fullDiff) - Math.abs(a.fullDiff))
      .slice(0, 6)
      .map(r => `<span class="au-stat-chip t-${diffTone(r.fullDiff)}">${r.isCore ? "★" : ""}${U.esc(r.stat)}${U.esc(AL.fmtSigned(r.fullDiff))}</span>`)
      .join("");

    const fusionSub = [];
    if (d.fusion.myLineExports.length) fusionSub.push(`<span class="au-mini-ok">迪供：${U.esc(d.fusion.myLineExports.slice(0, 3).join(" "))}</span>`);
    if (d.fusion.otherLineNeeds.length) fusionSub.push(`<span class="au-mini-bad">别补：${U.esc(d.fusion.otherLineNeeds.join(" "))}</span>`);

    const pivotTop = d.pivotAdvice.recommendedClasses.slice(0, 3).map(p => p.cls).join(" / ");

    return `<tr class="au-ov-row tone-${U.esc(d.cultivation.tone)}" data-au-ov="${U.esc(sl)}">
      <td class="au-ov-name" data-lbl="角色">
        <div class="au-ov-char">
          <span class="rec ${tierCls}">${U.esc(ch.tier)}</span>
          ${renderCharLink(ch.name, ctx)}
        </div>
        <div class="hint">Lv${ch.now.level} ${U.esc(ch.now.curClass)}${item.isDefaultClass ? "" : ` → 试算 ${U.esc(item.futureClass)}`}</div>
      </td>
      <td class="au-ov-diff" data-lbl="全周期总偏离">
        <span class="au-big-diff t-${diffTone(tot.fullDiff)}">${U.esc(AL.fmtSigned(tot.fullDiff))}</span>
        <div class="hint">已升 ${U.esc(AL.fmtSigned(tot.pastDiff))} ＋ 未来 ${U.esc(AL.fmtSigned(tot.futDiff))}</div>
      </td>
      <td class="au-ov-stats" data-lbl="关键属性偏离">
        <div class="au-chip-wrap">${keyChips || "<span class=\"hint\">全项接近期望</span>"}</div>
      </td>
      <td class="au-ov-verdict" data-lbl="培养建议">
        <span class="au-badge ${U.esc(d.cultivation.tone)}">${U.esc(d.cultivation.label)}</span>
      </td>
      <td class="au-ov-fusion" data-lbl="多线合成策略">
        <span class="au-badge ${U.esc(d.fusion.tone)}">${U.esc(d.fusion.label)}</span>
        ${fusionSub.length ? `<div class="au-mini-meta">${fusionSub.join(" · ")}</div>` : ""}
      </td>
      <td class="au-ov-role" data-lbl="定位与转型">
        <span class="au-badge ${U.esc(d.roleShift.tone)}">${U.esc(d.roleShift.label)}</span>
        <div class="hint">${U.esc(d.roleShift.recommendedRole)}${pivotTop ? `（${U.esc(pivotTop)}）` : ""}</div>
      </td>
      <td class="au-ov-act" data-lbl="操作">
        <button type="button" class="btn ghost" data-au-jump="audit-${U.esc(sl)}">详单 ↓</button>
      </td>
    </tr>`;
  }

  function renderCharCard(item, state, ctx, sgData) {
    const ch = item.char;
    const sl = U.slug(ch);
    const d = item.diagnosis;
    const tot = item.totals;
    const PM = root.FE && root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM && typeof PM.renderCommentBtn === "function"
      ? PM.renderCommentBtn(state, `audit:${ch.name}`, `${ch.name}（全程成长诊断）`, { compact: true })
      : "";
    const tierCls = ch.tier === "P0" ? "r1" : ch.tier === "P1" ? "r2" : "r3";

    const fourRoutePills = (ch.fourRoutes && ch.fourRoutes.routes || []).map(r => {
      const txt = r.auto ? `${r.route}·自动` : `${r.route}·名声${r.renown}`;
      return `<span class="au-rt-pill${r.route === "迪托利希" ? " cur" : ""}">${U.esc(txt)}</span>`;
    }).join("");

    const pivotClassChips = d.pivotAdvice.recommendedClasses.map(p =>
      `<span class="au-pivot-chip${p.isCurrent ? " cur" : ""}">
        ${renderClassLink(p.cls, ctx)}
        ${p.reasons.length ? `<small>${U.esc(p.reasons.join(" · "))}</small>` : ""}
      </span>`
    ).join("");

    const statRowsHtml = item.rows.map(r => {
      const rateDetail = r.classMod === 0 && r.mountBonus === 0
        ? `${r.effGrowth}%`
        : `${r.effGrowth}% (${r.personal}${r.classMod >= 0 ? "+" + r.classMod : r.classMod}${r.mountBonus > 0 ? `+马${r.mountBonus}` : ""})`;
      return `<tr class="au-srow${r.isCore ? " is-core" : ""}">
        <td class="au-st-name" data-lbl="能力">
          <b>${r.isCore ? "★ " : ""}${U.esc(r.stat)}</b>
          <span class="hint">权${r.weight}</span>
        </td>
        <td class="n" data-lbl="入队基准">${r.joinVal}</td>
        <td class="n" data-lbl="过去已升 (${item.pastLevels}级)">
          <b>+${r.pastGot}</b> <span class="hint">/ 期 ${r.pastExp}</span>
          <span class="au-dnum t-${diffTone(r.pastDiff)}">${U.esc(AL.fmtSigned(r.pastDiff))}</span>
        </td>
        <td class="n" data-lbl="当前裸值"><b>${r.nowRaw}</b>${r.nowDisp !== r.nowRaw ? ` <span class="hint">(显${r.nowDisp})</span>` : ""}</td>
        <td class="n" data-lbl="未来 40 级">
          <b>+${r.futGot}</b> <span class="hint">/ 期 ${r.futExp}</span>
          <span class="au-dnum t-${diffTone(r.futDiff)}">${U.esc(AL.fmtSigned(r.futDiff))}</span>
          <div class="hint au-rate-sub">${U.esc(rateDetail)} · 分段 ${r.futSeg.join("/")}</div>
        </td>
        <td class="n au-td-full" data-lbl="全周期累计偏离">
          <span class="au-full-pill t-${diffTone(r.fullDiff)}">${U.esc(AL.fmtSigned(r.fullDiff))}</span>
          <div class="hint">+${r.fullGot} / 期 ${r.fullExp}</div>
        </td>
        <td class="n" data-lbl="+40级预估裸值"><b>${r.projRaw}</b></td>
        <td class="au-st-sig" data-lbl="走势诊断">
          <span class="au-sig t-${U.esc(r.signal.tone)}">${U.esc(r.signal.label)}</span>
        </td>
      </tr>`;
    }).join("");

    // 过去分段明细（未录段 vs 逐级观星实录）
    const gap = ch.past.gap;
    const rec = ch.past.recorded;
    const clsUsedStr = Object.entries(rec.classesUsed || {}).map(([k, v]) => `${k}×${v}级`).join("、") || "无";
    const pastBreakdownHtml = `<details class="au-past-fold">
      <summary>🔍 查看入队至今分段明细（未录/自动升 ${gap.levels} 级 + 逐级实录 ${rec.levels} 级 · 裸值去加成说明）</summary>
      <div class="au-past-body">
        <p class="hint"><b>入队口径：</b>${U.esc(ch.join.note)}</p>
        <p class="hint"><b>当前裸值还原：</b>面板 ${ch.now.displayStats.join("/")} − 职业补正(${U.esc(ch.now.curClass)}) ${ch.now.classBonus.join("/")} − 装备/特技/坐骑加成 ${ch.now.boost.join("/")}（${U.esc(ch.now.boostNote)}） = <b>裸值 ${ch.now.rawStats.join("/")}</b></p>
        <div class="au-seg-grid">
          <div class="au-seg-box">
            <b>① 入队前/未录段（${gap.levels} 级${gap.levels ? `：Lv${gap.fromLevel}→${gap.toLevel}，按 ${U.esc(gap.assumedClass)} 估期望` : ""}）</b>
            ${gap.levels
              ? `<p>实涨 <b>+${gap.totalActual}</b> / 期望 ${gap.totalExpected}（偏离 <b>${U.esc(AL.fmtSigned(gap.totalDiff))}</b>）</p>
                 <div class="au-chip-wrap">${AL.STATS.map((s, i) => `<span class="au-stat-chip t-${diffTone(gap.diff[i])}">${U.esc(s)}${U.esc(AL.fmtSigned(gap.diff[i]))}</span>`).join("")}</div>`
              : `<p class="hint">无未记录盲区，入队起全部升级均为逐级观星实录。</p>`}
          </div>
          <div class="au-seg-box">
            <b>② 逐级观星实录段（${rec.levels} 级：Lv${rec.fromLevel}→${rec.toLevel} · 职业：${U.esc(clsUsedStr)}）</b>
            <p>实涨 <b>+${rec.totalActual}</b> / 期望 ${rec.totalExpected}（偏离 <b>${U.esc(AL.fmtSigned(rec.totalDiff))}</b>）</p>
            <div class="au-chip-wrap">${AL.STATS.map((s, i) => `<span class="au-stat-chip t-${diffTone(rec.diff[i])}">${U.esc(s)}${U.esc(AL.fmtSigned(rec.diff[i]))}</span>`).join("")}</div>
          </div>
        </div>
      </div>
    </details>`;

    const cmtThread = PM && typeof PM.renderCommentThread === "function"
      ? PM.renderCommentThread(state, `audit:${ch.name}`, `${ch.name}（全程成长诊断）`, "audit")
      : "";

    return `<section class="card au-char-card tone-${U.esc(d.cultivation.tone)}" id="audit-${U.esc(sl)}" data-cmt-target="audit:${U.esc(ch.name)}" data-cmt-label="${U.esc(ch.name)}（全程成长诊断）">
      <div class="ch">
        <div class="ct">
          <h3>
            <span class="rec ${tierCls}">${U.esc(ch.tier)}</span>
            ${renderCharLink(ch.name, ctx)}
            ${ch.strengthTier ? `<span class="cat-pill">强度 ${U.esc(ch.strengthTier)}</span>` : ""}
            <span class="au-lv-span">Lv${item.includeGap ? ch.join.baseLevel : rec.fromLevel} → Lv${ch.now.level}(${U.esc(ch.now.curClass)}) → Lv${ch.now.level + item.futureLevels}</span>
          </h3>
          <span class="r">
            <span class="au-badge ${U.esc(d.cultivation.tone)}">${U.esc(d.cultivation.label)}</span>
            <span class="au-big-diff t-${diffTone(tot.fullDiff)}">全周期 ${U.esc(AL.fmtSigned(tot.fullDiff))}</span>
            ${cmtBtn}
          </span>
        </div>
      </div>
      <div class="sec">
        ${renderClassPicker(item, sgData)}

        <div class="au-dec-grid">
          <div class="au-dec-box tone-${U.esc(d.cultivation.tone)}">
            <div class="au-dec-hd"><b>🎯 培养目的与结论</b><span class="au-badge ${U.esc(d.cultivation.tone)}">${U.esc(d.cultivation.label)}</span></div>
            <p class="au-dec-sub"><b>原培养目的：</b>${U.esc((ch.goal && ch.goal.purpose) || ch.tierSummary || "—")}（核心项：${U.esc(((ch.goal && ch.goal.coreStats) || []).join(" / "))}）</p>
            <p>${U.esc(d.cultivation.reason)}</p>
          </div>

          <div class="au-dec-box tone-${U.esc(d.fusion.tone)}">
            <div class="au-dec-hd"><b>🧬 多线因果融合（合成）建议</b><span class="au-badge ${U.esc(d.fusion.tone)}">${U.esc(d.fusion.label)}</span></div>
            <div class="au-rt-row"><span class="hint">可招路线(${ch.fourRoutes.totalRoutes}/4)：</span>${fourRoutePills}</div>
            ${(d.fusion.myLineExports.length || d.fusion.otherLineNeeds.length)
              ? `<div class="au-fusion-io">
                  ${d.fusion.myLineExports.length ? `<span class="au-mini-ok"><b>迪线贡献高项：</b>${U.esc(d.fusion.myLineExports.join("、"))}</span>` : ""}
                  ${d.fusion.otherLineNeeds.length ? `<span class="au-mini-bad"><b>别线补齐短板：</b>${U.esc(d.fusion.otherLineNeeds.join("、"))}</span>` : ""}
                </div>`
              : ""}
            <p>${U.esc(d.fusion.detail)}</p>
            ${ch.goal && ch.goal.keyMasteries ? `<p class="hint" style="margin-top:4px">🏅 融合高价值精通参考：${U.esc(ch.goal.keyMasteries)}</p>` : ""}
          </div>

          <div class="au-dec-box tone-${U.esc(d.roleShift.tone)}">
            <div class="au-dec-hd"><b>🔀 角色定位是否有变化</b><span class="au-badge ${U.esc(d.roleShift.tone)}">${U.esc(d.roleShift.label)}</span></div>
            <div class="au-role-flow">
              <span class="au-role-old">${U.esc(d.roleShift.originalRole)}</span>
              <span class="au-role-arr">→</span>
              <span class="au-role-new">${U.esc(d.roleShift.recommendedRole)}</span>
            </div>
            <p>${U.esc(d.roleShift.detail)}</p>
          </div>

          <div class="au-dec-box tone-info">
            <div class="au-dec-hd"><b>🛡 职业转型与补救动作</b><span class="au-badge info">规划路径：${U.esc(((ch.goal && ch.goal.plannedPath) || []).join(" → "))}</span></div>
            ${pivotClassChips ? `<div class="au-pivot-row">${pivotClassChips}</div>` : ""}
            <ul class="au-act-ul">
              ${d.pivotAdvice.actionBullets.map(b => `<li>${U.esc(b)}</li>`).join("")}
            </ul>
          </div>
        </div>

        <div class="au-tbl-wrap">
          <table class="au-stat-tbl">
            <thead>
              <tr>
                <th>能力</th>
                <th class="n">入队基准</th>
                <th class="n">过去已升 (${item.pastLevels}级)</th>
                <th class="n">当前裸值</th>
                <th class="n">未来 ${item.futureLevels} 级 (${U.esc(item.futureClass)})</th>
                <th class="n">全周期累计偏离</th>
                <th class="n">+${item.futureLevels}级裸值</th>
                <th>走势信号</th>
              </tr>
            </thead>
            <tbody>${statRowsHtml}</tbody>
            <tfoot>
              <tr class="au-sum-row">
                <td><b>全项合计</b></td>
                <td class="n">${item.rows.reduce((a, r) => a + r.joinVal, 0)}</td>
                <td class="n"><b>+${tot.pastGot}</b> <span class="hint">/ 期 ${tot.pastExp}</span> <span class="au-dnum t-${diffTone(tot.pastDiff)}">${U.esc(AL.fmtSigned(tot.pastDiff))}</span></td>
                <td class="n"><b>${ch.now.rawStats.reduce((a, b) => a + b, 0)}</b></td>
                <td class="n"><b>+${tot.futGot}</b> <span class="hint">/ 期 ${tot.futExp}</span> <span class="au-dnum t-${diffTone(tot.futDiff)}">${U.esc(AL.fmtSigned(tot.futDiff))}</span></td>
                <td class="n"><span class="au-full-pill t-${diffTone(tot.fullDiff)}">${U.esc(AL.fmtSigned(tot.fullDiff))}</span> <div class="hint">加权 ${U.esc(AL.fmtSigned(tot.fullWDiff))}</div></td>
                <td class="n"><b>${item.rows.reduce((a, r) => a + r.projRaw, 0)}</b></td>
                <td class="hint">未来跳过 ${tot.wRec} 次：加权 ${tot.wNoSkip}→<b>${tot.wWithSkip}</b></td>
              </tr>
            </tfoot>
          </table>
        </div>

        ${pastBreakdownHtml}
        ${cmtThread}
      </div>
    </section>`;
  }

  function renderAuditView(routeData, state, ctx) {
    const ga = routeData && routeData.growthAudit;
    if (!ga || !Array.isArray(ga.chars) || !ga.chars.length) {
      return `<section class="card"><div class="sec"><p class="txt">暂未生成全程成长诊断数据，请运行 <code>python3 build_site.py --only route</code> 构建。</p></div></section>`;
    }

    const st = state || {};
    const sgData = (routeData && routeData.stargaze) || {};
    const sgClasses = (sgData.growthData && sgData.growthData.classes) || {};
    const includeGap = st.auditIncludeGap !== false;
    const curFilter = st.auditFilter || "all";
    const clsMap = st.auditClass || {};
    const focusSlug = st.focus || "";

    const allComputed = ga.chars.map(ch => {
      const sl = U.slug(ch);
      const futCls = clsMap[sl] || (ch.future && ch.future.baseClass) || ch.now.curClass;
      return getCachedAudit(ch, includeGap, futCls, ga, sgClasses);
    });

    const summary = AL.summarizeRosterAudit(allComputed);
    const visibleItems = allComputed.filter(it => {
      if (focusSlug && U.slug(it.char) !== focusSlug) return false;
      if (!focusSlug && !AL.matchesAuditFilter(it, curFilter)) return false;
      return true;
    });

    const fr = ga.fusionRules || {};
    const filterBtns = AL.AUDIT_FILTERS.map(f => {
      const cnt = allComputed.filter(it => AL.matchesAuditFilter(it, f.key)).length;
      return `<button type="button" class="pill${curFilter === f.key ? " on" : ""}" data-au-filter="${U.esc(f.key)}">${U.esc(f.label)} <span class="q-pill-cnt">${cnt}</span></button>`;
    }).join("");

    const overviewHtml = (!focusSlug)
      ? `<section class="card" id="sec-audit-matrix">
          <div class="ch"><div class="ct">
            <h3>📋 全员成长偏离与培养 / 合成 / 转型决策总览（${visibleItems.length} / ${allComputed.length} 人）</h3>
            <span class="r"><span class="hint">${includeGap ? "口径：入队基准→当前→+40级（含晚入队自动升折损）" : "口径：仅逐级观星实录→+40级（剥离入队前自动升）"}</span></span>
          </div></div>
          <div class="sec q-tbl-sec">
            <div class="au-tbl-wrap">
              <table class="au-ov-tbl">
                <thead>
                  <tr>
                    <th>角色</th>
                    <th>全周期总偏离</th>
                    <th>关键属性偏离（★核心）</th>
                    <th>培养结论</th>
                    <th>多线因果融合（合成）</th>
                    <th>定位变化与转型</th>
                    <th>详情</th>
                  </tr>
                </thead>
                <tbody>
                  ${visibleItems.map(it => renderOverviewRow(it, ctx)).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </section>`
      : "";

    const cardsHtml = visibleItems.length
      ? visibleItems.map(it => renderCharCard(it, st, ctx, sgData)).join("")
      : `<section class="card"><div class="sec q-empty">
          <p>当前筛选条件下没有匹配的角色。</p>
          <button type="button" class="btn pri" data-au-filter="all">显示全部角色</button>
        </div></section>`;

    return `
      <section class="card au-hero" id="sec-audit-hero">
        <div class="ch"><div class="ct">
          <h2>📊 全程成长诊断 · 偏离审计与合成 / 转型建议（快照 ${U.esc(ga.shotKey || "latest")}）</h2>
          <span class="r">
            <a class="btn ghost" href="#long">🔭 长线观星细表</a>
            <a class="btn ghost" href="#past">📜 过去升级回顾</a>
          </span>
        </div></div>
        <div class="sec">
          <div class="au-rule-box">
            <div class="au-rule-hd">🧬 ${U.esc(fr.title || "多线因果融合（合成）机制")} <span class="au-badge info">${U.esc(fr.cost || "300 碎片/次")}</span></div>
            <p>${U.esc(fr.mechanism || "")}</p>
            <p class="au-rule-tip">💡 ${U.esc(fr.strategyHint || "")}</p>
          </div>

          <div class="chp-kpi-row">
            <div class="chp-kpi"><span>🌟 天选核心</span><b>${summary.coreCount} 人</b><small>重仓拉满 / 最强母本</small></div>
            <div class="chp-kpi"><span>✅ 稳健主力</span><b>${summary.solidCount} 人</b><small>按规划稳步培养</small></div>
            <div class="chp-kpi"><span>🔄 偏科 / 转型</span><b>${summary.pivotCount} 人</b><small>需针对性转型或补短</small></div>
            <div class="chp-kpi"><span>🧬 推荐互补合成</span><b>${summary.complementFusionCount} 人</b><small>迪线供高项 · 别线补短板</small></div>
            <div class="chp-kpi"><span>⚠️ 止损预警</span><b>${summary.warnCount} 人</b><small>建议降级或换早线重练</small></div>
          </div>

          <div class="au-ctrl-bar">
            <div class="sk-filter-row">
              <span class="sk-flbl">过去统计口径</span>
              <div class="pills">
                <button type="button" class="pill${includeGap ? " on" : ""}" data-au-gap="1">📊 全盘口径（含入队前自动升/未录段）</button>
                <button type="button" class="pill${!includeGap ? " on" : ""}" data-au-gap="0">✋ 纯手操实录口径（仅逐级实录 + 未来40级）</button>
              </div>
            </div>
            ${!focusSlug ? `<div class="sk-filter-row">
              <span class="sk-flbl">结论筛选</span>
              <div class="pills">${filterBtns}</div>
            </div>` : ""}
          </div>
          <p class="hint" style="margin:6px 0 0">ℹ️ 期望值按每级真实有效成长率（个人 + 职业 + 坐骑）累加，与 <code>#long</code> 保持同一口径；每张角色卡均可实时切换「未来 40 级基准职业」查看转型后的全周期变化。</p>
        </div>
      </section>

      ${overviewHtml}
      ${cardsHtml}
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderAuditView = renderAuditView;
})(window);
