/* 离线观星算乱数与未来推演视图（100% 离线运行，支持全 64 角色 × 全 86 职业 × 全 27 坐骑，阵容内优先一键直达） */
(function (root) {
  const U = root.FE.utils;
  const SL = root.FE.stargazeLogic;
  const PM = root.FE.ui.planMode;

  const STATS = SL.STATS;

  const COMPARE_MODES = [
    { key: "owned", label: "★ 已有职业" },
    { key: "basic_mid", label: "初级+中级" },
    { key: "adv", label: "上级职业" },
    { key: "master", label: "最上级+神将" },
    { key: "mounted", label: "全部骑乘(22)" },
    { key: "all", label: "全 86 职业最优" },
  ];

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

  function renderGroupedClassOptions(allClasses, classMeta, ownedClasses, selectedCls) {
    const groups = SL.groupClassesForPicker(allClasses, classMeta, ownedClasses);
    return groups.map(grp => `<optgroup label="${U.esc(grp.label)}">` +
      grp.items.map(it => {
        const tag = it.mountTag ? ` [${it.mountTag}]` : "";
        return `<option value="${U.esc(it.name)}"${it.name === selectedCls ? " selected" : ""}>${U.esc(it.name)}${U.esc(tag)}</option>`;
      }).join("") +
      `</optgroup>`).join("");
  }

  function renderGroupedMountOptions(mountsMap, reqType, rosterMounts, selectedMountId, opts) {
    const o = opts || {};
    let html = "";
    if (o.includeGlobal) {
      html += `<option value="__global__"${selectedMountId === "__global__" || selectedMountId === undefined ? " selected" : ""}>跟随全局坐骑</option>`;
    }
    html += `<option value=""${selectedMountId === "" ? " selected" : ""}>${U.esc(o.emptyLabel || "无坐骑 / 0 加成")}</option>`;
    const groups = SL.groupMountsForPicker(mountsMap, reqType, rosterMounts, {
      charName: o.charName || "",
      routeMountRules: o.routeMountRules || null,
    });
    for (const grp of groups) {
      html += `<optgroup label="${U.esc(grp.label)}">` +
        grp.items.map(it => {
          const extraParts = [];
          if (it.isRoster && it.owner) extraParts.push(`${it.owner} Lv${it.defaultBond}`);
          else if (it.type) extraParts.push(it.type);
          if (it.part1Available === false && it.availabilityScope === "part3_or_kai") {
            extraParts.push("第3部/凯伊");
          } else if (it.part1Available === false && it.availabilityScope === "other_owner" && it.availabilityLabel) {
            extraParts.push(it.availabilityLabel);
          }
          if (!o.compact && it.lv5Summary) extraParts.push(it.lv5Summary);
          const suffix = extraParts.length ? ` · ${extraParts.join(" / ")}` : "";
          return `<option value="${U.esc(it.id)}"${it.id === selectedMountId ? " selected" : ""}>${U.esc(it.name)}${U.esc(suffix)}</option>`;
        }).join("") +
        `</optgroup>`;
    }
    return html;
  }

  function renderMountCompatBadge(compat, mountLevel) {
    if (!compat) return "";
    if (compat.status === "foot") {
      return `<span class="sg-m-pill muted">步兵 / 下马（无坐骑加成）</span>`;
    }
    if (compat.status === "matched") {
      const xTxt = compat.mountX > 1 ? ` ×${compat.mountX}` : "";
      const bTxt = compat.bonusText || "默认基础坐骑 0 加成";
      return `<span class="sg-m-pill ok">🐎 坐骑生效：<b>${U.esc(compat.mountName)}</b> Lv${mountLevel}${U.esc(xTxt)} → ${U.esc(bTxt)}</span>`;
    }
    if (compat.status === "mismatch") {
      return `<span class="sg-m-pill warn">⚠ 需【${U.esc(compat.reqType)}】坐骑；已选「${U.esc(compat.mountName)}（${U.esc(compat.mountType)}）」不生效</span>`;
    }
    return `<span class="sg-m-pill soon">🐎 可配【${U.esc(compat.reqType)}】坐骑（未选或 Lv0 计 0 加成）</span>`;
  }

  function renderObsCard(obs, idx, totalObs, sg, gd, classMeta, rosterMounts, allClasses, ownedClasses, routeMountRules) {
    const mode = obs.skip ? "skip" : (obs.sameSeedAsPrev && idx > 0 ? "same" : "level");
    const clsInfo = obs.cls && gd.classes ? gd.classes[obs.cls] : null;
    const reqMountType = (clsInfo && clsInfo.mount) || "";
    const effM = !obs.skip && obs.cls
      ? SL.resolveEffectiveMount(gd, obs.cls, sg.mountId, sg.mountLevel, sg.mountByType, obs.mountId, obs.mountLevel)
      : { mountId: "", mountLevel: 0 };
    const growths = !obs.skip && obs.cls
      ? SL.calcEffectiveGrowth(gd, sg.charName, obs.cls, obs.lv, effM.mountId || null, effM.mountLevel)
      : null;
    const mCompat = !obs.skip && obs.cls && reqMountType
      ? SL.checkMountCompatibility(gd, obs.cls, effM.mountId, effM.mountLevel)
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

    const badgeTxt = `#${idx + 1}`;

    const obsMountVal = obs.mountId === undefined ? "__global__" : obs.mountId;
    const showObsMlv = obsMountVal !== "__global__" && obsMountVal !== "";

    const rowMountHtml = mode !== "skip" && reqMountType ? `<div class="sg-obs-mount-bar">
      <label class="sg-inline-lbl">🐎 本条坐骑（${U.esc(reqMountType)}）
        <select class="sg-sel xs" data-sg-obs-mount="${idx}" aria-label="本条记录坐骑">${renderGroupedMountOptions(gd.mounts, reqMountType, rosterMounts, obsMountVal, { includeGlobal: true, compact: true, charName: sg.charName, routeMountRules })}</select>
      </label>
      ${showObsMlv ? `<select class="sg-sel xs" data-sg-obs-mlv="${idx}" aria-label="本条坐骑亲密等级">
        ${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(obs.mountLevel || 1) === n ? " selected" : ""}>亲密 Lv${n}</option>`).join("")}
      </select>` : ""}
      ${mCompat && mCompat.status === "matched" && mCompat.bonusText
        ? `<span class="sg-obs-mbonus">${U.esc(mCompat.mountName)} Lv${effM.mountLevel}${mCompat.mountX > 1 ? ` ×${mCompat.mountX}` : ""}：${U.esc(mCompat.bonusText)}</span>`
        : `<span class="hint">默认 0 加成</span>`}
    </div>` : "";

    return `<div class="sg-obs-card mode-${mode}" data-sg-obs-row="${idx}">
      <div class="sg-obs-head">
        <span class="sg-obs-idx">${U.esc(badgeTxt)}</span>
        <div class="sg-obs-ctrl">
          <select class="sg-sel sm" data-sg-obs-mode="${idx}" aria-label="记录类型">
            <option value="level"${mode === "level" ? " selected" : ""}>升级（+1 乱数）</option>
            ${idx > 0 ? `<option value="same"${mode === "same" ? " selected" : ""}>同级换职对照（复用乱数）</option>` : ""}
            <option value="skip"${mode === "skip" ? " selected" : ""}>考试 / 跳过空步（+1 乱数）</option>
          </select>
          ${mode !== "skip" ? `
            <label class="sg-inline-lbl">Lv<input type="number" class="sg-num" min="1" max="99" value="${U.esc(obs.lv)}" data-sg-obs-lv="${idx}"></label>
            <select class="sg-sel sm" data-sg-obs-cls="${idx}" aria-label="观星职业">${renderGroupedClassOptions(allClasses, classMeta, ownedClasses, obs.cls)}</select>
          ` : `<span class="hint">仅推进 1 颗乱数</span>`}
          ${totalObs > 1 ? `<button type="button" class="btn ghost sg-del-btn" data-sg-obs-del="${idx}" title="删除此条">✕</button>` : ""}
        </div>
      </div>
      ${rowMountHtml}
      ${mode !== "skip" ? `
        <div class="sg-chip-grid" role="group" aria-label="勾选观星亮起的成长属性">${chips}</div>
        <div class="sg-obs-foot">
          <span>已选 <b>${gainSet.size}</b> 项：${gainSet.size ? [...gainSet].map(i => STATS[i]).join(" ") : "（点上方按钮勾选亮起的属性）"}</span>
          ${obs.note ? `<span class="hint">${U.esc(obs.note)}</span>` : ""}
        </div>
      ` : ""}
    </div>`;
  }

  function renderForecastSection(sg, gd, classMeta, rosterMounts, allClasses, ownedClasses, weights, routeMountRules) {
    const seedNum = sg.seedInput !== "" && /^\d+$/.test(String(sg.seedInput).trim())
      ? Number(String(sg.seedInput).trim())
      : null;

    if (seedNum == null || seedNum < 0 || seedNum >= SL.TOTAL_SEEDS) {
      return `<section class="sg-panel" id="sec-sg-forecast">
        <div class="sg-panel-hd">
          <h3>📈 未来乱数实时离线推演</h3>
        </div>
        <p class="sg-empty">尚未锁定 <b>${U.esc(sg.charName)}</b> 的 31 位成长种子。请先在上方录入 4~6 级观星记录并点击「离线全空间反推」，或直接输入任意已知的 31 位种子即可实时推演未来 1~40 级全职业加点与考试判定值。</p>
      </section>`;
    }

    const cmpMode = sg.compareMode || "owned";
    const resolvedCompare = SL.resolveCompareClasses(
      cmpMode,
      allClasses,
      classMeta,
      ownedClasses,
      sg.curClass,
      sg.compareClasses
    );

    const rows = SL.forecastSeeds(seedNum, gd, sg.charName, {
      stepsCount: sg.stepsCount || 20,
      startLevel: sg.startLevel || 1,
      defaultClass: sg.curClass || "平民",
      compareClasses: resolvedCompare,
      stepOverrides: sg.stepOverrides || {},
      minStats: sg.minStats,
      mountId: sg.mountId || "",
      mountLevel: sg.mountLevel || 0,
      mountByType: sg.mountByType || {},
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

    const modeBtns = COMPARE_MODES.map(m => {
      const on = m.key === cmpMode;
      return `<button type="button" class="sg-mode-chip${on ? " on" : ""}" data-sg-cmp-mode="${m.key}" aria-pressed="${on ? "true" : "false"}">${U.esc(m.label)}</button>`;
    }).join("");

    const customTags = (sg.compareClasses || []).map(cName => {
      const isMain = cName === sg.curClass;
      return `<span class="sg-cmp-tag${isMain ? " main" : ""}">${U.esc(cName)}${!isMain ? ` <button type="button" data-sg-cmp-del="${U.esc(cName)}" aria-label="移除对比职业">×</button>` : ""}</span>`;
    }).join("");

    // 按坐骑类别配置多职业对比时的默认坐骑（比如同时对比轻骑兵[马]和天翼兵[飞马]）
    const mtypeControls = SL.MOUNT_TYPE_ORDER.map(tp => {
      const cfg = (sg.mountByType && sg.mountByType[tp]) || { id: "", level: 0 };
      return `<div class="sg-mtype-item">
        <span class="sg-mtype-lbl">${U.esc(tp)}</span>
        <select class="sg-sel xs" data-sg-mtype-id="${U.esc(tp)}" aria-label="${U.esc(tp)}类对比坐骑">${renderGroupedMountOptions(gd.mounts, tp, rosterMounts, cfg.id || "", { emptyLabel: "默认 0 加成", compact: true, charName: sg.charName, routeMountRules })}</select>
        <select class="sg-sel xs" data-sg-mtype-lv="${U.esc(tp)}" aria-label="${U.esc(tp)}类坐骑亲密度"${!cfg.id ? " disabled" : ""}>
          ${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(cfg.level || 1) === n ? " selected" : ""}>Lv${n}</option>`).join("")}
        </select>
      </div>`;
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
      if (!isNonLv && r.mountCompat && r.mountCompat.status === "matched" && r.mountCompat.bonusText) {
        extraBadges.push(`<span class="sg-mini-tag mt">🐎 ${U.esc(r.mountCompat.mountName)} Lv${r.mountLevel}${r.mountCompat.mountX > 1 ? `×${r.mountCompat.mountX}` : ""}</span>`);
      }

      const ov = (sg.stepOverrides && sg.stepOverrides[r.idx]) || {};
      const stepReqMount = classMeta[r.cls] ? classMeta[r.cls].mount : "";
      const stepMountVal = ov.mountId !== undefined ? ov.mountId : "__global__";
      const showStepMlv = stepMountVal !== "__global__" && stepMountVal !== "";

      let cmpHtml = `<span class="hint">对比池（${resolvedCompare.length} 职）加点相同</span>`;
      if (r.groups && r.groups.length > 1) {
        const curKey = r.gains.join(",");
        const alts = r.groups.filter(g => g.gains.join(",") !== curKey).slice(0, 3);
        cmpHtml = alts.map(g => {
          const ds = g.score - r.score;
          const dsTxt = ds > 0 ? `<b class="sg-up">+${ds}分</b>` : (ds < 0 ? `<span class="sg-dn">${ds}分</span>` : `<span>同分</span>`);
          const clsLabel = g.classes.length > 4
            ? `${g.classes.slice(0, 4).join("/")} 等${g.classes.length}职`
            : g.classes.join("/");
          return `<div class="sg-alt-line"><b>${U.esc(clsLabel)}</b>：${U.esc(g.gainNames.join(" ") || "无")}（${g.cnt}点 · ${dsTxt}）</div>`;
        }).join("");
      }

      return `<tr class="${isNonLv ? "is-nonlv" : ""}">
        <td class="c-idx" data-label="步数"><b>#${r.idx + 1}</b><br><span class="sg-lv-txt">${U.esc(lvLabel)}</span></td>
        <td class="c-seed" data-label="种子 / 考试判定">
          <code class="sg-seed-code">${r.seed}</code>
          <span class="sev ${rollTone}" title="考试成功率高于此值必过">考 ${r.examRollPct.toFixed(2)}%</span>
        </td>
        <td class="c-act" data-label="操作 / 职业 / 坐骑">
          <div class="sg-step-ctrls">
            <select class="sg-sel xs" data-sg-step-act="${r.idx}" aria-label="本步操作">
              <option value="level"${r.action === "level" ? " selected" : ""}>升级</option>
              <option value="exam"${r.action === "exam" ? " selected" : ""}>考试</option>
              <option value="skip"${r.action === "skip" ? " selected" : ""}>跳过</option>
            </select>
            ${!isNonLv ? `<select class="sg-sel xs" data-sg-step-cls="${r.idx}" aria-label="本步职业">${renderGroupedClassOptions(allClasses, classMeta, ownedClasses, r.cls)}</select>` : ""}
          </div>
          ${!isNonLv && stepReqMount ? `<div class="sg-step-ctrls mt">
            <select class="sg-sel xs" data-sg-step-mount="${r.idx}" aria-label="本步坐骑">${renderGroupedMountOptions(gd.mounts, stepReqMount, rosterMounts, stepMountVal, { includeGlobal: true, compact: true, charName: sg.charName, routeMountRules })}</select>
            ${showStepMlv ? `<select class="sg-sel xs" data-sg-step-mlv="${r.idx}" aria-label="本步坐骑亲密度">
              ${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(ov.mountLevel || 1) === n ? " selected" : ""}>Lv${n}</option>`).join("")}
            </select>` : ""}
          </div>` : ""}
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
          <span class="hint">当前对比池：${resolvedCompare.length} 职业</span>
        </div>
        <div class="sg-cmp-modes" role="group" aria-label="快捷对比职业范围">
          <span class="hint">对比范围：</span>${modeBtns}
        </div>
        <div class="sg-cmp-bar">
          <span class="hint">常驻对比职业：</span>
          ${customTags}
          <select class="sg-sel xs" data-sg-cmp-add aria-label="手动添加任意职业对比">
            <option value="">+ 添加全图鉴任意职业…</option>
            ${renderGroupedClassOptions(allClasses.filter(c => !(sg.compareClasses || []).includes(c)), classMeta, ownedClasses, "")}
          </select>
        </div>
        <details class="sg-adv-range">
          <summary>🐎 按骑乘类别配对对比坐骑（多职业同时对比马 / 欧鲁尼乌斯 / 飞马 / 巴乌 / 战象时自动套用）</summary>
          <div class="sg-mtype-grid">${mtypeControls}</div>
        </details>
      </div>
      <div class="tw sg-fc-tw">
        <table class="sg-fc-tbl">
          <thead>
            <tr>
              <th>步 / 等级</th>
              <th>31 位种子 / 考试判定</th>
              <th>本步操作 / 职业 / 坐骑</th>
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
    const charMeta = sgPayload.charMeta || {};
    const classMeta = sgPayload.classMeta || {};
    const rosterMounts = sgPayload.rosterMounts || [];
    const routeMountRules = sgPayload.routeMountRules || SL.DEFAULT_ROUTE_MOUNT_RULES;
    const presetMap = new Map(presets.map(p => [p.name, p]));
    const allChars = Object.keys(gd.characters || {});
    const allClasses = Object.keys(gd.classes || {});
    const sg = sgState;
    const savedMap = (appState && appState.stargazeSaved) || {};
    const curSaved = savedMap[sg.charName] || null;
    const curPreset = presetMap.get(sg.charName) || null;
    const curCharMeta = charMeta[sg.charName] || {};
    const ownedClasses = (curPreset && curPreset.owned && curPreset.owned.length)
      ? curPreset.owned
      : [];
    const weights = (curPreset && curPreset.weights) || [3, 5, 1, 5, 3, 2, 2, 2, 1];
    const personal = (gd.characters && gd.characters[sg.charName]) || [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const curClsInfo = gd.classes[sg.curClass] || {};
    const curReqMount = curClsInfo.mount || "";
    const curMountCompat = SL.checkMountCompatibility(gd, sg.curClass, sg.mountId, sg.mountLevel);
    const effGrowth = SL.calcEffectiveGrowth(gd, sg.charName, sg.curClass, sg.startLevel, sg.mountId || null, sg.mountLevel);

    // 1) 当前阵容快捷按钮（11 人一键直达）
    const presetBtns = presets.map(p => {
      const saved = savedMap[p.name];
      const active = p.name === sg.charName;
      const hasSeed = (saved && saved.seed != null) || p.hasSeed;
      const dotCls = saved && saved.seed != null ? "saved" : (hasSeed ? "ready" : "todo");
      const subTag = `Lv${p.level}`;
      return `<button type="button" class="sg-preset-btn${active ? " on" : ""}" data-sg-preset="${U.esc(p.name)}" aria-pressed="${active ? "true" : "false"}" title="${U.esc(p.name)} · Lv${p.level} ${U.esc(p.curClass)}">
        <i class="sg-dot ${dotCls}"></i><span>${U.esc(p.name)}</span><small>${U.esc(subTag)}</small>
      </button>`;
    }).join("");

    // 2) 全 64 角色搜索与分组下拉（阵容置顶，其他按强度排序，支持搜英文/救世主别名）
    const filteredChars = SL.filterStargazeChars(allChars, charMeta, sg.charQuery);
    const charOptionLabel = it => {
      const aliasTxt = it.alias ? ` / ${it.alias}` : "";
      const tierTxt = it.strengthTier ? ` [${it.strengthTier}]` : "";
      const lvTxt = it.inRoster && it.level ? ` · Lv${it.level} ${it.curClass}` : (it.enName ? ` · ${it.enName}` : "");
      return `${it.name}${aliasTxt}${tierTxt}${lvTxt}`;
    };
    let charSelectHtml = "";
    if (filteredChars.roster.length) {
      charSelectHtml += `<optgroup label="★ 当前阵容已有角色 (${filteredChars.roster.length})">` +
        filteredChars.roster.map(it => `<option value="${U.esc(it.name)}"${it.name === sg.charName ? " selected" : ""}>${U.esc(charOptionLabel(it))}</option>`).join("") +
        `</optgroup>`;
    }
    if (filteredChars.others.length) {
      charSelectHtml += `<optgroup label="全图鉴其他角色 (${filteredChars.others.length})">` +
        filteredChars.others.map(it => `<option value="${U.esc(it.name)}"${it.name === sg.charName ? " selected" : ""}>${U.esc(charOptionLabel(it))}</option>`).join("") +
        `</optgroup>`;
    }
    if (!charSelectHtml) {
      charSelectHtml = `<option value="${U.esc(sg.charName)}" selected>无匹配（当前：${U.esc(sg.charName)}）</option>`;
    }
    // 搜索后展示快捷命中按钮（最多 8 个），点一下就能切到任意未入队角色！
    const searchHitsHtml = (sg.charQuery || "").trim() ? `<div class="sg-search-hits">
      ${filteredChars.totalMatched === 0
        ? `<span class="hint">未找到包含「${U.esc(sg.charQuery)}」的角色</span>`
        : [...filteredChars.roster, ...filteredChars.others].slice(0, 8).map(it => {
            const on = it.name === sg.charName;
            return `<button type="button" class="sg-quick-chip${on ? " on" : ""}" data-sg-preset="${U.esc(it.name)}">${it.inRoster ? "★ " : ""}${U.esc(it.name)}${it.alias ? `(${U.esc(it.alias)})` : ""}${it.strengthTier ? ` <small>${U.esc(it.strengthTier)}</small>` : ""}</button>`;
          }).join("")}
    </div>` : "";

    // 3) 角色已有职业快捷条（阵容内角色一键切换已有职业）
    const ownedClassChips = ownedClasses.length ? `<div class="sg-quick-strip">
      <span class="hint">★ 阵容已有职业快捷切换：</span>
      ${ownedClasses.map(cName => {
        const on = cName === sg.curClass;
        const mTag = classMeta[cName] && classMeta[cName].mount ? ` 🐎` : "";
        return `<button type="button" class="sg-quick-chip${on ? " on" : ""}" data-sg-quick-cls="${U.esc(cName)}">${U.esc(cName)}${mTag}</button>`;
      }).join("")}
    </div>` : "";

    // 4) 坐骑快捷条：严格遵循当前路线与部数规则（迪线第 1 部无野生马，仅伊欧自带罗西南）
    const qMounts = SL.selectQuickMountsForChar(gd.mounts, curReqMount, {
      charName: sg.charName,
      rosterMounts,
      routeMountRules,
    });
    const mountQuickBtns = qMounts.buttons.map(b => {
      const on = sg.mountId === b.id && (b.isRoster ? sg.mountLevel === b.bondLevel : true);
      return `<button type="button" class="sg-quick-chip${on ? " on" : ""}" data-sg-quick-mount="${U.esc(b.id)}" data-sg-quick-bond="${b.bondLevel}">${U.esc(b.label)}</button>`;
    });
    if (sg.mountId) {
      mountQuickBtns.push(`<button type="button" class="sg-quick-chip" data-sg-quick-mount="" data-sg-quick-bond="0">清除坐骑</button>`);
    }
    const mountQuickHtml = (mountQuickBtns.length || qMounts.unavailableNotice) ? `<div class="sg-quick-strip" data-sg-mount-quick>
      <span class="hint">🐎 坐骑快捷选配：</span>${mountQuickBtns.join("")}${qMounts.unavailableNotice ? `<span class="hint sg-mount-unavail" data-sg-mount-unavail="1">${U.esc(qMounts.unavailableNotice)}</span>` : ""}
    </div>` : "";

    // 期望候选数评估
    const est = SL.estimateExpectedCandidates(sg.observations, gd, sg.charName, {
      startLevel: sg.startLevel,
      mountId: sg.mountId || "",
      mountLevel: sg.mountLevel || 0,
      mountByType: sg.mountByType,
    });
    const estTone = est.expectedCandidates <= 10 ? "ok" : (est.expectedCandidates <= 500 ? "soon" : "bad");

    const seedPresent = sg.seedInput !== "" && /^\d+$/.test(String(sg.seedInput).trim());
    const canLocate = seedPresent && est.usableCount > 0;
    const sv = sg.solver || {};
    const pct = sv.total > 0 ? Math.min(100, (sv.scanned / sv.total) * 100) : 0;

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
        <button type="button" class="btn" data-sg-open-sync>📤 去同步中心复制给 AI</button>
      </div>
    </div>` : "";

    const curCharTitle = `${sg.charName}${curCharMeta.alias ? `（${curCharMeta.alias}）` : ""}${curCharMeta.strengthTier ? ` · ${curCharMeta.strengthTier}` : ""}`;
    const growthSummaryHtml = `<div class="sg-growth-row">
      <span class="hint"><b>${U.esc(curCharTitle)}</b> 个人成长：</span>${STATS.map((s, i) => `<span>${s} <b>${personal[i]}%</b></span>`).join(" ")}
      ${effGrowth ? `<span class="sg-sep">｜</span><span class="hint">当前「${U.esc(sg.curClass)}」合计：</span>${STATS.map((s, i) => `<span>${s} <b>${effGrowth[i]}%</b></span>`).join(" ")}` : ""}
    </div>`;

    return `<section class="sg-wrap" id="sec-stargaze">
      <div class="sg-hero">
        <div class="sg-hero-top">
          <h2>🔭 离线观星算乱数 &amp; 未来推演</h2>
          ${PM.renderCommentBtn(appState, "route:stargaze", "离线观星算乱数", { compact: true })}
        </div>
        <p class="sg-hero-sub">支持全图鉴 <b>${allChars.length} 角色 × ${allClasses.length} 职业 × ${Object.keys(gd.mounts || {}).length} 坐骑（亲密 Lv1~5）</b> 离线观星反推与推演；当前阵容与已有职业/坐骑置顶。</p>
      </div>

      ${savedBanner}

      <section class="sg-panel" id="sec-sg-setup">
        <div class="sg-panel-hd">
          <h3>1. 选择角色、职业与坐骑</h3>
          <div class="sg-legend">
            <span><i class="sg-dot ready"></i>有预设种子</span>
            <span><i class="sg-dot todo"></i>待反推</span>
            <span><i class="sg-dot saved"></i>已本地保存</span>
          </div>
        </div>

        <div class="sg-roster-box">
          <div class="sg-sub-lbl">★ 当前阵容（${presets.length} 人 · 一键载入存档等级、职业、坐骑与种子）</div>
          <div class="sg-preset-bar" role="group" aria-label="当前阵容快捷选择">${presetBtns}</div>
        </div>

        <div class="sg-allchar-bar">
          <label class="sg-field sg-search-field">
            <span>🔍 搜索角色（中文 / 英文 / 别名）</span>
            <div class="sg-search-wrap">
              <input type="search" id="sgCharQuery" class="sg-in" value="${U.esc(sg.charQuery || "")}" placeholder="搜角色或拼音/首字母（如 蕾达 / dtlx / 赛奥朵拉 / 救世主）…" data-sg-char-q>
              ${sg.charQuery ? `<button type="button" class="btn ghost sg-clr-btn" data-sg-char-q-clear>清空</button>` : ""}
            </div>
          </label>
          <label class="sg-field sg-char-sel-field">
            <span>角色（匹配 ${filteredChars.totalMatched}/${allChars.length}）</span>
            <select class="sg-sel" data-sg-char>${charSelectHtml}</select>
          </label>
        </div>
        ${searchHitsHtml}

        ${ownedClassChips}

        <div class="sg-form-grid">
          <label class="sg-field">
            <span>起始等级</span>
            <input type="number" class="sg-in" min="1" max="99" value="${U.esc(sg.startLevel)}" data-sg-start-lv>
          </label>
          <label class="sg-field">
            <span>默认职业</span>
            <select class="sg-sel" data-sg-cur-cls>${renderGroupedClassOptions(allClasses, classMeta, ownedClasses, sg.curClass)}</select>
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
            <span>坐骑</span>
            <select class="sg-sel" data-sg-mount>${renderGroupedMountOptions(gd.mounts, curReqMount, rosterMounts, sg.mountId || "", { charName: sg.charName, routeMountRules })}</select>
          </label>
          <label class="sg-field">
            <span>坐骑亲密</span>
            <select class="sg-sel" data-sg-mount-lv${!sg.mountId ? " disabled" : ""}>
              ${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${(sg.mountLevel || 0) === n ? " selected" : ""}>${n === 0 ? "未激活 (0)" : `亲密 Lv${n}`}</option>`).join("")}
            </select>
          </label>
        </div>

        ${mountQuickHtml}
        <div class="sg-m-status">${renderMountCompatBadge(curMountCompat, sg.mountLevel)}</div>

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
        ${curPreset && curPreset.note ? `<p class="hint">档案备注：${U.esc(curPreset.note)}${curSaved ? " ｜ 已有本地记录。" : ""}</p>` : ""}
      </section>

      <section class="sg-panel" id="sec-sg-solve">
        <div class="sg-panel-hd">
          <h3>2. 观星记录录入 · 定位与离线反推</h3>
          <span class="sev ${estTone}">理论期望候选：${est.usableCount ? fmtNum(est.expectedCandidates) : "待录入"}</span>
        </div>
        <p class="hint">${U.esc(est.recommendation)}（支持全 ${allClasses.length} 职业与单行换坐骑；同级切两职业选「同级换职对照」可不耗乱数快速收敛候选）</p>
        <div class="sg-obs-list">
          ${sg.observations.map((obs, idx) => renderObsCard(obs, idx, sg.observations.length, sg, gd, classMeta, rosterMounts, allClasses, ownedClasses, routeMountRules)).join("")}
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

      ${renderForecastSection(sg, gd, classMeta, rosterMounts, allClasses, ownedClasses, weights, routeMountRules)}
    </section>`;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderStargazeView = renderStargazeView;
})(window);
