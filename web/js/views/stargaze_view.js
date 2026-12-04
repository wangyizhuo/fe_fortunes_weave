/* 离线观星算乱数与未来推演视图（100% 离线运行，支持 64 角色 × 85 职业 × 27 坐骑） */
(function (root) {
  const U = root.FE.utils;
  const SL = root.FE.stargazeLogic;
  const PM = root.FE.ui.planMode;

  const STATS = SL.STATS;

  function fmtSeed(n) {
    if (n == null || !Number.isFinite(Number(n))) return "—";
    return String(Math.floor(Number(n)));
  }

  function fmtNum(n) {
    if (!Number.isFinite(n)) return "0";
    if (n >= 1e8) return (n / 1e8).toFixed(2) + " 亿";
    if (n >= 1e4) return (n / 1e4).toFixed(1) + " 万";
    return String(Math.round(n * 100) / 100);
  }

  function renderClassOptions(allClasses, ownedClasses, selectedCls) {
    const ownedSet = new Set(ownedClasses || []);
    const ownedList = (ownedClasses || []).filter(c => allClasses.includes(c));
    const others = allClasses.filter(c => !ownedSet.has(c));
    let html = "";
    if (ownedList.length) {
      html += `<optgroup label="角色已有职业">` +
        ownedList.map(c => `<option value="${U.esc(c)}"${c === selectedCls ? " selected" : ""}>${U.esc(c)}</option>`).join("") +
        `</optgroup>`;
    }
    html += `<optgroup label="全部职业 (${others.length})">` +
      others.map(c => `<option value="${U.esc(c)}"${c === selectedCls ? " selected" : ""}>${U.esc(c)}</option>`).join("") +
      `</optgroup>`;
    return html;
  }

  function renderMountOptions(mountsMap, selectedMountId) {
    const entries = Object.entries(mountsMap || {});
    let html = `<option value=""${!selectedMountId ? " selected" : ""}>无坐骑 / 步兵</option>`;
    for (const [mId, mObj] of entries) {
      if (!mObj || !mObj.name) continue;
      const typeLabel = mObj.type ? ` (${mObj.type})` : "";
      html += `<option value="${U.esc(mId)}"${mId === selectedMountId ? " selected" : ""}>${U.esc(mObj.name)}${U.esc(typeLabel)}</option>`;
    }
    return html;
  }

  function renderObsCard(obs, idx, totalObs, sg, gd, allClasses, ownedClasses) {
    const mode = obs.skip ? "skip" : (obs.sameSeedAsPrev && idx > 0 ? "same" : "level");
    const growths = !obs.skip && obs.cls
      ? SL.calcEffectiveGrowth(gd, sg.charName, obs.cls, obs.lv, sg.mountId, sg.mountLevel)
      : null;
    const gainSet = new Set(SL.parseGainsVector(obs.gains).map((v, i) => (v > 0 ? i : -1)).filter(i => i >= 0));

    const chips = STATS.map((stName, si) => {
      const on = gainSet.has(si);
      const pct = growths ? `${growths[si]}%` : "";
      return `<button type="button" class="sg-chip${on ? " on" : ""}" data-sg-chip="${idx}:${si}" aria-pressed="${on ? "true" : "false"}">
        <span class="sg-chip-k">${U.esc(stName)}</span>
        ${pct ? `<small class="sg-chip-p">${U.esc(pct)}</small>` : ""}
      </button>`;
    }).join("");

    const badgeTxt = mode === "skip"
      ? "跳过 / 考试空步（+1 乱数）"
      : (mode === "same" ? "同级换职对照（复用上一行乱数）" : `第 ${idx + 1} 条 · 升级（+1 乱数）`);

    return `<div class="sg-obs-card mode-${mode}" data-sg-obs-row="${idx}">
      <div class="sg-obs-head">
        <span class="sg-obs-idx">${U.esc(badgeTxt)}</span>
        <div class="sg-obs-ctrl">
          <select class="sg-sel sm" data-sg-obs-mode="${idx}" aria-label="记录类型">
            <option value="level"${mode === "level" ? " selected" : ""}>正常升级（消耗1乱数）</option>
            ${idx > 0 ? `<option value="same"${mode === "same" ? " selected" : ""}>同级换职对照（同种子）</option>` : ""}
            <option value="skip"${mode === "skip" ? " selected" : ""}>考试 / 漏记空步（跳过）</option>
          </select>
          ${mode !== "skip" ? `
            <label class="sg-inline-lbl">Lv<input type="number" class="sg-num" min="1" max="99" value="${U.esc(obs.lv)}" data-sg-obs-lv="${idx}"></label>
            <select class="sg-sel sm" data-sg-obs-cls="${idx}" aria-label="观星职业">${renderClassOptions(allClasses, ownedClasses, obs.cls)}</select>
          ` : `<span class="hint">此步只推进 1 颗乱数，不比对加点</span>`}
          ${totalObs > 1 ? `<button type="button" class="btn ghost sg-del-btn" data-sg-obs-del="${idx}" title="删除此条">✕</button>` : ""}
        </div>
      </div>
      ${mode !== "skip" ? `
        <div class="sg-chip-grid" role="group" aria-label="勾选观星亮起的成长属性">${chips}</div>
        <div class="sg-obs-foot">
          <span>已选 <b>${gainSet.size}</b> 项：${gainSet.size ? [...gainSet].map(i => STATS[i]).join(" ") : "（点上方按钮勾选亮起的属性）"}</span>
          ${obs.note ? `<span class="hint">${U.esc(obs.note)}</span>` : ""}
        </div>
      ` : ""}
    </div>`;
  }

  function renderForecastSection(sg, gd, allClasses, ownedClasses, weights) {
    const seedNum = sg.seedInput !== "" && /^\d+$/.test(String(sg.seedInput).trim())
      ? Number(String(sg.seedInput).trim())
      : null;

    if (seedNum == null || seedNum < 0 || seedNum >= SL.TOTAL_SEEDS) {
      return `<section class="sg-panel" id="sec-sg-forecast">
        <div class="sg-panel-hd">
          <h3>📈 未来乱数实时离线推演</h3>
        </div>
        <p class="sg-empty">尚未锁定 <b>${U.esc(sg.charName)}</b> 的 31 位成长种子。请先在上方录入 4~6 级观星记录并点击「离线全空间反推」，或直接输入已知的 31 位种子即可实时推演未来 1~40 级加点与考试判定值。</p>
      </section>`;
    }

    const compareClasses = sg.compareClasses && sg.compareClasses.length
      ? sg.compareClasses
      : [sg.curClass];
    const rows = SL.forecastSeeds(seedNum, gd, sg.charName, {
      stepsCount: sg.stepsCount || 20,
      startLevel: sg.startLevel || 1,
      defaultClass: sg.curClass || "平民",
      compareClasses,
      stepOverrides: sg.stepOverrides || {},
      minStats: sg.minStats,
      mountId: sg.mountId || null,
      mountLevel: sg.mountLevel || 0,
      weights,
    });

    let totalPts = 0;
    let totalScore = 0;
    let levelCount = 0;
    let examCount = 0;
    for (const r of rows) {
      if (r.action === "level") {
        levelCount += 1;
        totalPts += r.cnt;
        totalScore += r.score;
      } else {
        examCount += 1;
      }
    }

    const cmpTags = compareClasses.map(cName => {
      const isMain = cName === sg.curClass;
      return `<span class="sg-cmp-tag${isMain ? " main" : ""}">${U.esc(cName)}${!isMain ? ` <button type="button" data-sg-cmp-del="${U.esc(cName)}" aria-label="移除对比职业">×</button>` : ""}</span>`;
    }).join("");

    const trs = rows.map(r => {
      const isNonLv = r.action !== "level";
      const rollTone = r.examRollPct < 40 ? "ok" : (r.examRollPct < 75 ? "soon" : "bad");
      const lvLabel = isNonLv ? `Lv${r.lv}（${r.action === "exam" ? "考试" : "跳过"}）` : `Lv${r.lv}→${r.toLv}`;
      const gainHtml = isNonLv
        ? `<span class="hint">消耗此颗乱数（若升级用 ${U.esc(r.cls)} 得 ${r.gainNames.join(" ") || "无"} · ${r.cnt}点）</span>`
        : (r.gainNames.length
            ? r.gainNames.map(g => `<span class="sg-gain-pill">${U.esc(g)}</span>`).join("")
            : `<span class="hint">无加点</span>`);
      const extraBadges = [];
      if (!isNonLv && r.rounds > 1) extraBadges.push(`<span class="sg-mini-tag">重抽×${r.rounds - 1}</span>`);
      if (!isNonLv && r.filledByFloor && r.filledByFloor.length) {
        extraBadges.push(`<span class="sg-mini-tag fl">保底+${r.filledByFloor.map(i => STATS[i]).join("")}</span>`);
      }

      // 同级对比职业：列出和当前职业不同加点的组（优先展示更高分）
      let cmpHtml = `<span class="hint">全部对比职业相同</span>`;
      if (r.groups && r.groups.length > 1) {
        const curKey = r.gains.join(",");
        const alts = r.groups.filter(g => g.gains.join(",") !== curKey).slice(0, 3);
        cmpHtml = alts.map(g => {
          const ds = g.score - r.score;
          const dsTxt = ds > 0 ? `<b class="sg-up">+${ds}分</b>` : (ds < 0 ? `<span class="sg-dn">${ds}分</span>` : `<span>同分</span>`);
          return `<div class="sg-alt-line"><b>${U.esc(g.classes.join("/"))}</b>：${U.esc(g.gainNames.join(" ") || "无")}（${g.cnt}点 · ${dsTxt}）</div>`;
        }).join("");
      }

      return `<tr class="${isNonLv ? "is-nonlv" : ""}">
        <td class="c-idx" data-label="步数"><b>#${r.idx + 1}</b><br><span class="sg-lv-txt">${U.esc(lvLabel)}</span></td>
        <td class="c-seed" data-label="种子 / 考试判定">
          <code class="sg-seed-code">${r.seed}</code>
          <span class="sev ${rollTone}" title="考试成功率高于此值必过">考 ${r.examRollPct.toFixed(2)}%</span>
        </td>
        <td class="c-act" data-label="操作与职业">
          <div class="sg-step-ctrls">
            <select class="sg-sel xs" data-sg-step-act="${r.idx}" aria-label="本步操作">
              <option value="level"${r.action === "level" ? " selected" : ""}>升级</option>
              <option value="exam"${r.action === "exam" ? " selected" : ""}>考试</option>
              <option value="skip"${r.action === "skip" ? " selected" : ""}>跳过</option>
            </select>
            ${!isNonLv ? `<select class="sg-sel xs" data-sg-step-cls="${r.idx}" aria-label="本步职业">${renderClassOptions(allClasses, compareClasses, r.cls)}</select>` : ""}
          </div>
        </td>
        <td class="c-gains" data-label="加点与得分">
          <div class="sg-gains-wrap">${gainHtml}${extraBadges.join("")}</div>
          ${!isNonLv ? `<div class="sg-score-sub">${r.cnt} 点 · 加权 ${r.score} 分</div>` : ""}
        </td>
        <td class="c-cmp" data-label="同级其他职业">${cmpHtml}</td>
      </tr>`;
    }).join("");

    const hasOv = sg.stepOverrides && Object.keys(sg.stepOverrides).length > 0;

    return `<section class="sg-panel" id="sec-sg-forecast">
      <div class="sg-panel-hd">
        <h3>📈 未来乱数实时离线推演（起点种子 <code>${seedNum}</code>）</h3>
        <div class="sg-hd-acts">
          <label class="sg-inline-lbl">步数
            <select class="sg-sel sm" data-sg-steps-count>
              ${[10, 20, 30, 40].map(n => `<option value="${n}"${(sg.stepsCount || 20) === n ? " selected" : ""}>未来 ${n} 步</option>`).join("")}
            </select>
          </label>
          ${hasOv ? `<button type="button" class="btn ghost" data-sg-reset-ov>重置每步试算</button>` : ""}
        </div>
      </div>
      <div class="sg-fc-bar">
        <div class="sg-fc-stat">
          <span>升级 <b>${levelCount}</b> 级</span>
          ${examCount ? `<span>考试/跳过 <b>${examCount}</b> 步</span>` : ""}
          <span>合计 <b>${totalPts}</b> 点 · 加权 <b>${totalScore}</b> 分</span>
        </div>
        <div class="sg-cmp-bar">
          <span class="hint">同级对比职业：</span>
          ${cmpTags}
          <select class="sg-sel xs" data-sg-cmp-add aria-label="添加对比职业">
            <option value="">+ 添加职业对比…</option>
            ${allClasses.filter(c => !compareClasses.includes(c)).map(c => `<option value="${U.esc(c)}">${U.esc(c)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="tw sg-fc-tw">
        <table class="sg-fc-tbl">
          <thead>
            <tr>
              <th>步 / 等级</th>
              <th>31 位种子 / 考试判定</th>
              <th>本步操作与职业</th>
              <th>实际加点与得分</th>
              <th>同级其他对比职业</th>
            </tr>
          </thead>
          <tbody>${trs}</tbody>
        </table>
      </div>
    </section>`;
  }

  function renderStargazeView(routeData, appState, sgState) {
    const sgPayload = routeData && routeData.stargaze;
    if (!sgPayload || !sgPayload.growthData) {
      return `<section class="alerts"><h2>离线观星数据未就绪</h2><p class="txt">请重新构建 route.json 后刷新。</p></section>`;
    }

    const gd = sgPayload.growthData;
    const presets = sgPayload.presets || [];
    const presetMap = new Map(presets.map(p => [p.name, p]));
    const allChars = Object.keys(gd.characters || {});
    const allClasses = Object.keys(gd.classes || {});
    const sg = sgState;
    const savedMap = (appState && appState.stargazeSaved) || {};
    const curSaved = savedMap[sg.charName] || null;
    const curPreset = presetMap.get(sg.charName) || null;
    const ownedClasses = (curPreset && curPreset.owned && curPreset.owned.length)
      ? curPreset.owned
      : [sg.curClass || "平民"];
    const weights = (curPreset && curPreset.weights) || [3, 5, 1, 5, 3, 2, 2, 2, 1];
    const personal = (gd.characters && gd.characters[sg.charName]) || [0,0,0,0,0,0,0,0,0];
    const effGrowth = SL.calcEffectiveGrowth(gd, sg.charName, sg.curClass, sg.startLevel, sg.mountId, sg.mountLevel);

    // 快捷角色预设按钮
    const presetBtns = presets.map(p => {
      const saved = savedMap[p.name];
      const active = p.name === sg.charName;
      const hasSeed = (saved && saved.seed != null) || p.hasSeed;
      const dotCls = saved && saved.seed != null ? "saved" : (hasSeed ? "ready" : "todo");
      const tag = saved && saved.seed != null ? "★" : (hasSeed ? "" : "?");
      return `<button type="button" class="sg-preset-btn${active ? " on" : ""}" data-sg-preset="${U.esc(p.name)}" aria-pressed="${active ? "true" : "false"}">
        <i class="sg-dot ${dotCls}"></i>${U.esc(p.name)}${tag ? ` <small>${tag}</small>` : ""}
      </button>`;
    }).join("");

    // 期望候选数评估
    const est = SL.estimateExpectedCandidates(sg.observations, gd, sg.charName, {
      startLevel: sg.startLevel,
      mountId: sg.mountId,
      mountLevel: sg.mountLevel,
    });
    const estTone = est.expectedCandidates <= 10 ? "ok" : (est.expectedCandidates <= 500 ? "soon" : "bad");

    const seedPresent = sg.seedInput !== "" && /^\d+$/.test(String(sg.seedInput).trim());
    const canLocate = seedPresent && est.usableCount > 0;
    const sv = sg.solver || {};
    const pct = sv.total > 0 ? Math.min(100, (sv.scanned / sv.total) * 100) : 0;

    // 快速定位结果
    let locateHtml = "";
    if (sg.locateResult) {
      const lr = sg.locateResult;
      if (!lr.matches.length) {
        locateHtml = `<div class="sg-res-box warn">
          <b>未在当前种子 <code>${lr.baseSeed}</code> 往后 0~60 步内匹配到上述观星记录。</b>
          <div class="hint">可能原因：① 职业/等级/坐骑或某项属性勾错；② 已消耗超过 60 步；③ 实际种子与存档不同（可尝试下方「离线全空间反推」）。</div>
        </div>`;
      } else {
        const items = lr.matches.slice(0, 6).map(m => {
          const shiftTxt = m.offset === 0
            ? `<span class="sev ok">第 0 步精确吻合</span>`
            : `<span class="sev soon">向后偏移 +${m.offset} 步</span>`;
          return `<div class="sg-hit-row">
            <div>
              ${shiftTxt}
              <span>起点 <code>${m.seedAtOffset}</code> → 观星后当前种子 <b><code>${m.seedAfter}</code></b></span>
              ${m.mismatches > 0 ? `<span class="sev bad">误差 ${m.mismatches} 项</span>` : ""}
            </div>
            <div class="sg-hit-acts">
              <button type="button" class="btn pri" data-sg-apply-seed="${m.seedAfter}" data-sg-apply-origin="${m.seedAtOffset}">✓ 同步为当前种子并保存</button>
              <button type="button" class="btn ghost" data-sg-apply-seed="${m.seedAtOffset}" data-sg-apply-origin="${m.seedAtOffset}">用起点种子推演</button>
            </div>
          </div>`;
        }).join("");
        locateHtml = `<div class="sg-res-box ok">
          <b>⚡ 快速定位命中 ${lr.matches.length} 处（耗时 &lt; 1ms）：</b>
          ${items}
        </div>`;
      }
    }

    // 全空间反推状态与命中列表
    let solverHtml = "";
    if (sv.running || sv.done || sv.error) {
      const statusTxt = sv.running
        ? `多核并行扫描中（${sv.workerCount || 1} 线程）· ${pct.toFixed(1)}% · ${fmtNum(sv.scanned)} / ${fmtNum(sv.total)}${sv.speedMps ? ` · ${sv.speedMps.toFixed(1)} M/秒` : ""}${sv.etaSec != null ? ` · 预计还剩 ${Math.ceil(sv.etaSec)} 秒` : ""}`
        : (sv.error
            ? `搜索中断：${sv.error}`
            : `扫描完成（耗时 ${(sv.elapsedSec || 0).toFixed(1)} 秒，共扫 ${fmtNum(sv.scanned)} 个种子）· 命中 ${sv.matches.length} 个候选${sv.truncated ? "（已达显示上限）" : ""}`);

      const hitRows = (sv.matches || []).slice(0, 20).map(m => `<div class="sg-hit-row">
        <div>
          <span class="sev ${m.mismatches === 0 ? "ok" : "soon"}">${m.mismatches === 0 ? "完全匹配" : `误差 ${m.mismatches} 项`}</span>
          <span>起点种子 <code>${m.seed}</code> → 观星后当前种子 <b><code>${m.seedAfter}</code></b></span>
        </div>
        <div class="sg-hit-acts">
          <button type="button" class="btn pri" data-sg-apply-seed="${m.seedAfter}" data-sg-apply-origin="${m.seed}">✓ 选用观星后种子并保存</button>
          <button type="button" class="btn" data-sg-apply-seed="${m.seed}" data-sg-apply-origin="${m.seed}">用起点种子推演</button>
        </div>
      </div>`).join("");

      solverHtml = `<div class="sg-solver-box" data-sg-solver-box>
        <div class="sg-prog-head">
          <span data-sg-prog-txt>${U.esc(statusTxt)}</span>
          ${sv.running ? `<button type="button" class="btn" data-sg-solve-stop>⏹ 停止搜索</button>` : ""}
        </div>
        <div class="sg-prog-track"><div class="sg-prog-fill" data-sg-prog-bar style="width:${pct.toFixed(1)}%"></div></div>
        <div class="sg-hits-wrap" data-sg-hits>
          ${hitRows || (sv.done && !sv.running && !sv.error ? `<p class="hint">未找到满足条件的种子。请核对职业、等级、坐骑、保底设置，或把容错调为「1 项」重试。</p>` : "")}
        </div>
      </div>`;
    }

    // 已本地保存的观星种子清单
    const savedKeys = Object.keys(savedMap);
    const savedBanner = savedKeys.length ? `<div class="sg-saved-bar">
      <b>💾 本机已保存的离线观星种子（${savedKeys.length} 人，已自动纳入离线同步包）：</b>
      <div class="sg-saved-list">
        ${savedKeys.map(nm => {
          const it = savedMap[nm];
          return `<span class="sg-saved-chip">
            <button type="button" class="sg-link-btn" data-sg-preset="${U.esc(nm)}">${U.esc(nm)} · <code>${fmtSeed(it.seedAfter != null ? it.seedAfter : it.seed)}</code></button>
            <button type="button" class="sg-chip-x" data-sg-del-saved="${U.esc(nm)}" title="移除本机保存">×</button>
          </span>`;
        }).join("")}
        <button type="button" class="btn" data-sg-open-sync>📤 打开离线同步中心复制给 AI</button>
      </div>
    </div>` : "";

    const growthSummaryHtml = `<div class="sg-growth-row">
      <span class="hint">个人成长率：</span>${STATS.map((s, i) => `<span>${s} <b>${personal[i]}%</b></span>`).join(" ")}
      ${effGrowth ? `<span class="sg-sep">｜</span><span class="hint">当前「${U.esc(sg.curClass)}」合计：</span>${STATS.map((s, i) => `<span>${s} <b>${effGrowth[i]}%</b></span>`).join(" ")}` : ""}
    </div>`;

    return `<section class="sg-wrap" id="sec-stargaze">
      <div class="sg-hero">
        <div class="sg-hero-top">
          <h2>🔭 离线观星算乱数 &amp; 未来推演</h2>
          ${PM.renderCommentBtn(appState, "route:stargaze", "离线观星算乱数", { compact: true })}
        </div>
        <p class="sg-hero-sub">纯浏览器本地 31 位 Xorshift128 引擎（与主规划器算法逐位一致），<b>断网也能 100% 运行</b>：已知种子可毫秒级定位是否错位并自由试算未来 1~40 级；新角色（如诺克裘拉、哥莱亚斯或任意 64 名角色）可直接多核并行反推 2³¹ 全空间 31 位成长种子，保存后自动进入「离线同步中心」。</p>
      </div>

      ${savedBanner}

      <section class="sg-panel" id="sec-sg-setup">
        <div class="sg-panel-hd">
          <h3>1. 选择角色与当前参数</h3>
          <div class="sg-legend">
            <span><i class="sg-dot ready"></i>有预设种子</span>
            <span><i class="sg-dot todo"></i>待反推</span>
            <span><i class="sg-dot saved"></i>已本地保存</span>
          </div>
        </div>
        <div class="sg-preset-bar" role="group" aria-label="快捷角色选择">${presetBtns}</div>
        <div class="sg-form-grid">
          <label class="sg-field">
            <span>全部角色（64 人）</span>
            <select class="sg-sel" data-sg-char>
              ${allChars.map(nm => `<option value="${U.esc(nm)}"${nm === sg.charName ? " selected" : ""}>${U.esc(nm)}</option>`).join("")}
            </select>
          </label>
          <label class="sg-field">
            <span>起始等级</span>
            <input type="number" class="sg-in" min="1" max="99" value="${U.esc(sg.startLevel)}" data-sg-start-lv>
          </label>
          <label class="sg-field">
            <span>默认职业</span>
            <select class="sg-sel" data-sg-cur-cls>${renderClassOptions(allClasses, ownedClasses, sg.curClass)}</select>
          </label>
          <label class="sg-field">
            <span>保底加点数</span>
            <select class="sg-sel" data-sg-min-stats>
              <option value="2"${sg.minStats === 2 ? " selected" : ""}>至少 2 项（一/二部默认）</option>
              <option value="0"${sg.minStats === 0 ? " selected" : ""}>无保底 0 项（三部以后）</option>
              <option value="1"${sg.minStats === 1 ? " selected" : ""}>至少 1 项</option>
            </select>
          </label>
          <label class="sg-field">
            <span>坐骑（骑乘职业生效）</span>
            <select class="sg-sel" data-sg-mount>${renderMountOptions(gd.mounts, sg.mountId)}</select>
          </label>
          <label class="sg-field">
            <span>坐骑亲密等级</span>
            <select class="sg-sel" data-sg-mount-lv${!sg.mountId ? " disabled" : ""}>
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${(sg.mountLevel || 0) === n ? " selected" : ""}>${n === 0 ? "未激活 (0)" : `亲密 Lv${n}`}</option>`).join("")}
            </select>
          </label>
        </div>

        ${growthSummaryHtml}

        <div class="sg-seed-bar">
          <label class="sg-seed-field">
            <span>当前 31 位成长种子（0 ~ 2147483647）</span>
            <input type="text" inputmode="numeric" class="sg-in mono" value="${U.esc(sg.seedInput)}" placeholder="尚无种子？在下方录入观星反推，或手动输入整数…" data-sg-seed-input>
          </label>
          <div class="sg-seed-acts">
            ${seedPresent ? `<button type="button" class="btn" data-sg-seed-step="1" title="消耗 1 颗乱数（模拟一次考试或跳过）">推后 1 步 →</button>` : ""}
            ${curPreset && curPreset.seed != null ? `<button type="button" class="btn ghost" data-sg-seed-reset>恢复存档种子</button>` : ""}
            <button type="button" class="btn pri" data-sg-save-local>💾 保存到离线同步包</button>
            <button type="button" class="btn ghost" data-sg-open-sync>📤 去同步中心</button>
          </div>
        </div>
        ${sg.feedback ? `<p class="sg-fb${sg.feedbackWarn ? " warn" : ""}">${U.esc(sg.feedback)}</p>` : ""}
        ${curPreset && curPreset.note ? `<p class="hint">档案备注：${U.esc(curPreset.note)}${curSaved ? " ｜ 本机已有本地保存记录。" : ""}</p>` : ""}
      </section>

      <section class="sg-panel" id="sec-sg-solve">
        <div class="sg-panel-hd">
          <h3>2. 观星记录录入 · 定位与离线反推种子</h3>
          <span class="sev ${estTone}">理论期望候选：${est.usableCount ? fmtNum(est.expectedCandidates) : "待录入"}</span>
        </div>
        <p class="hint">${U.esc(est.recommendation)}（小技巧：同一等级切两个职业各观星一次，选「同级换职对照」不推进种子也能大幅压缩候选数！）</p>
        <div class="sg-obs-list">
          ${sg.observations.map((obs, idx) => renderObsCard(obs, idx, sg.observations.length, sg, gd, allClasses, ownedClasses)).join("")}
        </div>
        <div class="sg-obs-toolbar">
          <button type="button" class="btn" data-sg-obs-add="level">+ 加一级观星</button>
          <button type="button" class="btn" data-sg-obs-add="same">+ 同级换职对照</button>
          <button type="button" class="btn ghost" data-sg-obs-add="skip">+ 加考试/跳过空步</button>
          <button type="button" class="btn ghost" data-sg-obs-clear>清空观星记录</button>
        </div>

        <div class="sg-solve-bar">
          ${canLocate ? `<button type="button" class="btn pri" data-sg-locate>⚡ 在已知种子链中快速定位（&lt;1ms）</button>` : ""}
          <button type="button" class="btn ${canLocate ? "" : "pri"}" data-sg-solve-full${sv.running || est.usableCount === 0 ? " disabled" : ""}>🔍 离线全空间反推 31 位种子（2³¹ · 多核并行）</button>
          <label class="sg-inline-lbl">容错
            <select class="sg-sel sm" data-sg-tol>
              <option value="0"${sg.tolerance === 0 ? " selected" : ""}>0 项（严格 · 最快）</option>
              <option value="1"${sg.tolerance === 1 ? " selected" : ""}>1 项（防记录笔误）</option>
            </select>
          </label>
        </div>
        <details class="sg-adv-range">
          <summary>高级选项：自定义搜索种子区间（默认全空间 0 ~ 2,147,483,648）</summary>
          <div class="sg-range-row">
            <label class="sg-inline-lbl">起始 <input type="number" class="sg-in sm" min="0" max="2147483647" value="${U.esc(sg.rangeStart)}" data-sg-range-start></label>
            <label class="sg-inline-lbl">结束 <input type="number" class="sg-in sm" min="1" max="2147483648" value="${U.esc(sg.rangeEnd)}" data-sg-range-end></label>
            <button type="button" class="btn ghost" data-sg-range-reset>恢复全空间</button>
          </div>
        </details>

        ${locateHtml}
        ${solverHtml}
      </section>

      ${renderForecastSection(sg, gd, allClasses, ownedClasses, weights)}
    </section>`;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderStargazeView = renderStargazeView;
})(window);
