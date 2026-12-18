/* 技能图鉴视图：全 584 项技能总表（评级 / 获取范围 / 生效兵种 / 按习得条件整理角色），全量职业与角色稳定超链接 */
(function (root) {
  const U = root.FE.utils;
  const SL = root.FE.skillsLogic;
  const LL = root.FE.linksLogic;

  const SCOPE_BTNS = [
    ["全部", "全部来源"],
    ["unique", "角色特有（唯一）"],
    ["rare", "稀有习得（≤5人）"],
    ["common_class", "全员通用（职业获取）"],
    ["common_rank", "全员通用（熟练度）"],
    ["common_learn", "角色表限定（>5人熟练度）"],
  ];

  function renderParams(p) {
    const txt = SL.formatSkillParams(p);
    if (!txt) return "";
    return `<div class="sk-params">${txt.split(" · ").map(x => `<span>${U.esc(x)}</span>`).join("")}</div>`;
  }

  function renderScopePill(sk) {
    const cls =
      sk.scope === "unique" ? "sc-unique"
      : sk.scope === "rare" ? "sc-rare"
      : sk.scope === "common_class" ? "sc-cls"
      : sk.scope === "common_rank" ? "sc-rank"
      : "sc-learn";
    return `<span class="sk-scope ${cls}">${U.esc(sk.scopeLabel)}</span>`;
  }

  function renderOwners(sk, reg, univMeta) {
    const list = sk.charSources || [];
    if (!list.length) return "";
    const groups = SL.groupCharSourcesByCondition(list);
    const limitPerGroup = 10;
    const renderChip = cs =>
      LL.renderEntityLink(reg, "char", cs.char, {
        label: U.shortName(cs.char),
        className: `sk-owner sk-char-link${cs.recruited ? " rec" : ""}`,
        title: `查看「${cs.char}」角色图鉴（${cs.how}）`,
      });

    if (sk.scope === "common_rank" && groups.length === 1) {
      const g = groups[0];
      const ur = sk.universalRank || {};
      const excl = (univMeta && univMeta.mountRestrictedExclude) || [];
      const summaryTxt = ur.mountRestricted
        ? `全员可骑乘/转职角色通用（${g.chars.length} 人；${excl.length ? `不含 ${excl.join("、")}` : "限可骑乘"}）`
        : `全员通用（全部 ${g.chars.length} 位角色达到熟练度即自动习得）`;
      const recChips = g.chars.filter(c => c.recruited).map(renderChip).join("");
      return `<div class="sk-cond-list">
        <div class="sk-cond-row">
          <span class="sk-cond-lbl">${U.esc(g.condition)}</span>
          <div class="sk-cond-chars">
            <span class="sk-univ-summary">${U.esc(summaryTxt)}</span>
            ${recChips ? `<div class="sk-more-box">${recChips}</div>` : ""}
            <details class="sk-more"><summary>展开全部 ${g.chars.length} 位角色</summary><div class="sk-more-box">${g.chars.map(renderChip).join("")}</div></details>
          </div>
        </div>
      </div>`;
    }

    const rowsHtml = groups.map(g => {
      const head = g.chars.slice(0, limitPerGroup).map(renderChip).join("");
      const extra = g.chars.length > limitPerGroup
        ? `<details class="sk-more"><summary>展开其余 ${g.chars.length - limitPerGroup} 人</summary><div class="sk-more-box">${g.chars.slice(limitPerGroup).map(renderChip).join("")}</div></details>`
        : "";
      return `<div class="sk-cond-row">
        <span class="sk-cond-lbl">${U.esc(g.condition)}</span>
        <div class="sk-cond-chars">${head}${extra}</div>
      </div>`;
    }).join("");

    return `<div class="sk-cond-list">${rowsHtml}</div>`;
  }

  function renderClassSources(sk, reg) {
    const list = sk.classSources || [];
    if (!list.length) return "";
    const chips = list.map(cs => {
      const inner = `${U.esc(cs.cls)}<small>${U.esc(cs.tier)}·${U.esc(cs.how)}${cs.masteryExp ? " " + cs.masteryExp + "EXP" : ""}</small>`;
      return LL.renderEntityLink(reg, "class", cs.cls, {
        className: "sk-cls-chip",
        title: `查看职业图鉴：${cs.cls}（${cs.tier}·${cs.how}）`,
        innerHtml: inner,
      });
    }).join("");
    return `<div class="sk-owners"><span class="sk-lbl">职业获取（全员通用）</span>${chips}</div>`;
  }

  function renderUnitTypeBadges(sk) {
    const uts = sk.unitTypes || [];
    if (!uts.length) return "";
    return uts.map(u => {
      const label = SL.formatUnitTypeLabel(u);
      return `<span class="sk-ut ut-${U.esc(u)}" title="仅在自身为「${U.esc(u)}」时生效">${U.esc(label)}</span>`;
    }).join(" ");
  }

  function renderSkillsView(data, state, ctx) {
    if (!data) return `<p class="lede">技能图鉴数据加载中…</p>`;
    const C = ctx || {};
    const reg = C.registry;
    const PM = root.FE.ui && root.FE.ui.planMode;
    const focusName = C.focusTarget ? (LL.resolveEntity(reg, "skill", C.focusTarget) || C.focusTarget) : "";

    const meta = data.meta || {};
    const tierLegend = (data.tiers || []).map(t =>
      `<span class="sk-leg"><span class="sk-tier tier-${U.esc(t.key)}">${U.esc(t.label)}</span> <small>${U.esc(t.desc)}</small></span>`
    ).join("");
    const srcLinks = (meta.sources || []).map(s =>
      `<a href="${U.esc(s.url)}" target="_blank" rel="noopener">${U.esc(s.label)}</a>`
    ).join(" · ");

    const selectedUnitTypes = state.skillsUnitTypes || [];
    const allSkills = data.skills || [];
    const recCount = (data.characters || []).filter(c => c.recruited).length;
    const charCount = (data.summary && data.summary.charCount) || (data.characters || []).length;
    let filtered;
    if (focusName) {
      const exact = allSkills.filter(sk => sk.name === focusName);
      filtered = exact.length ? exact : SL.filterSkills(allSkills, { query: focusName });
    } else {
      filtered = SL.filterSkills(allSkills, {
        query: state.skillsQuery,
        rating: state.skillsRating,
        scope: state.skillsScope,
        category: state.skillsCategory,
        discipline: state.skillsDiscipline,
        unitTypes: selectedUnitTypes,
        onlyRecruited: state.skillsOnlyRecruited,
      });
    }
    const sum = SL.summarizeSkills(filtered);
    const hasFilter =
      !!focusName ||
      state.skillsRating !== "全部" ||
      state.skillsScope !== "全部" ||
      state.skillsCategory !== "全部" ||
      state.skillsDiscipline !== "全部" ||
      selectedUnitTypes.length > 0 ||
      state.skillsOnlyRecruited ||
      !!(state.skillsQuery || "").trim();

    const ratingBtns = [["全部", `全部 (${allSkills.length})`], ...(data.tiers || []).map(t => [t.key, `${t.key} 级 (${data.summary.tierCounts[t.key] || 0})`])]
      .map(([k, label]) => `<button type="button" class="pill${!focusName && state.skillsRating === k ? " on" : ""}${k !== "全部" ? " tier-" + k : ""}" data-sk-rating="${U.esc(k)}">${U.esc(label)}</button>`)
      .join("");

    const scopeBtns = SCOPE_BTNS
      .map(([k, label]) => `<button type="button" class="pill${!focusName && state.skillsScope === k ? " on" : ""}" data-sk-scope="${U.esc(k)}">${U.esc(label)}</button>`)
      .join("");

    const catBtns = ["全部", ...(data.categories || [])]
      .map(k => `<button type="button" class="pill${!focusName && state.skillsCategory === k ? " on" : ""}" data-sk-cat="${U.esc(k)}">${U.esc(k)}</button>`)
      .join("");

    const unitTypeOrder = data.unitTypes || SL.UNIT_TYPE_ORDER;
    const utCounts = (data.summary && data.summary.unitTypeCounts) || {};
    const utChecks = unitTypeOrder.map(ut => {
      const checked = !focusName && selectedUnitTypes.includes(ut);
      const label = ut === "无限制" ? "无兵种限制（全兵种）" : ut;
      const cnt = utCounts[ut] != null ? utCounts[ut] : 0;
      return `<label class="skill-cb${checked ? " on" : ""}">
        <input type="checkbox" data-sk-ut="${U.esc(ut)}"${checked ? " checked" : ""}>
        <span>${U.esc(label)}</span><small>${cnt}</small>
      </label>`;
    }).join("");

    const discOpts = ["全部", ...(data.disciplines || []), "职业", "角色"]
      .map(d => `<option value="${U.esc(d)}"${!focusName && state.skillsDiscipline === d ? " selected" : ""}>熟练度：${U.esc(d)}</option>`)
      .join("");

    const focusBanner = focusName
      ? `<div class="ent-focus-bar">
          <span>🎯 当前定位技能：<b>${LL.formatBilingualHtml(reg, "skill", focusName)}</b>（链接已固定在地址栏，可直接收藏或分享）</span>
          <span class="ent-focus-acts">
            <a class="btn pri" href="#skills" data-sk-clear>显示全部技能</a>
            <button type="button" class="btn ghost" data-ent-back>← 返回上一页</button>
          </span>
        </div>`
      : "";

    const showLimit = focusName || state.skillsShowAll ? filtered.length : 120;
    const shown = filtered.slice(0, showLimit);

    const rows = shown.map(sk => {
      const isFocused = focusName && sk.name === focusName;
      const cmtBtn = PM ? PM.renderCommentBtn(state, `skill:${sk.name}`, `技能图鉴 · ${sk.name}`, { compact: true, extraClass: "sk-cmt-btn" }) : "";
      const tierSub = SL.SKILL_TIER_SUB[sk.rating] || "";
      return `
      <tr class="sk-row tier-row-${U.esc(sk.rating)}${isFocused ? " ent-focused" : ""}" data-sk-name="${U.esc(sk.name)}" data-cmt-target="skill:${U.esc(sk.name)}" data-cmt-label="技能图鉴 · ${U.esc(sk.name)}"${isFocused ? ' data-ent-focused="true"' : ""}>
        <td class="sk-c-tier">
          <span class="sk-tier sk-tier-badge tier-${U.esc(sk.rating)}">${U.esc(sk.rating)} 级</span>
          ${tierSub ? `<div class="sk-tier-sub">${U.esc(tierSub)}</div>` : ""}
        </td>
        <td class="sk-c-name">
          <div class="sk-name-line"><b class="sk-name">${LL.renderEntityLink(reg, "skill", sk.name, { className: "ent-self", bilingual: false })}</b>${sk.enName ? ` <span class="sk-en">${U.esc(sk.enName)}</span>` : ""} ${cmtBtn}</div>
          <div class="sk-meta-line"><span class="cat-pill">${U.esc(sk.category)}</span>${SL.isDisplayableDiscipline(sk.discipline) ? ` <span class="cat-pill">${U.esc(sk.discipline)}</span>` : ""}${renderUnitTypeBadges(sk) ? ` ${renderUnitTypeBadges(sk)}` : ""}</div>
        </td>
        <td class="sk-c-scope">${renderScopePill(sk)}</td>
        <td class="sk-c-eff">
          ${renderParams(sk.params)}
          ${sk.effect ? `<div class="sk-eff">${U.esc(sk.effect)}</div>` : ""}
          ${sk.review ? `<div class="sk-review"><b>简评：</b>${U.esc(sk.review)}</div>` : ""}
        </td>
        <td class="sk-c-src">
          ${renderClassSources(sk, reg)}
          ${renderOwners(sk, reg, data.universalRankSkills)}
        </td>
      </tr>`;
    }).join("");

    const moreBtn = filtered.length > showLimit
      ? `<div style="text-align:center;margin:14px 0"><button type="button" class="btn" data-sk-all>展开剩余 ${filtered.length - showLimit} 条（共 ${filtered.length} 条）</button></div>`
      : "";

    return `
      <p class="lede">技能图鉴：收录全 <b>${data.summary.skillCount}</b> 项技能/战技/魔法/职业精通/个人特技，全部效果与数值已汉化，按习得条件整理角色并清晰区分「全员通用（职业获取）」「全员通用（熟练度）」「角色表限定」「稀有习得」与「角色特有」。点击任意<b>职业</b>或<b>角色</b>可直接跳转对应图鉴页（全 <b>${charCount}</b> 位角色总览请见 <a href="#chars" class="ent-link">角色图鉴 →</a>）。</p>
      <section class="alerts">
        <div class="sk-legend">${tierLegend}</div>
        <p class="hint" style="margin:6px 0 0">${U.esc(meta.ratingNote || "")}<br>数据与参考来源：${srcLinks}</p>
      </section>
      ${focusBanner}
      <div class="toolbar">
        <input type="search" id="skSearch" data-sk-q value="${U.esc(state.skillsQuery || "")}" placeholder="搜技能中/英文、效果、职业（如 重装步兵）或角色（如 迪托利希 / 传送 / 体格）…">
        <select data-sk-disc class="sk-select">${discOpts}</select>
        <label class="chk"><input type="checkbox" data-sk-rec${state.skillsOnlyRecruited ? " checked" : ""}> 只看已招 ${recCount} 人可获取（含全员通用职业）</label>
        ${hasFilter ? `<button type="button" class="btn ghost" data-sk-clear>清空筛选</button>` : ""}
        <span class="meta">命中 <b>${sum.total}</b> 项（S ${sum.byRating.S} · A ${sum.byRating.A} · B ${sum.byRating.B} · C ${sum.byRating.C}｜特有 ${sum.byScope.unique} · 稀有 ${sum.byScope.rare} · 职业通用 ${sum.byScope.common_class} · 熟练度通用 ${sum.byScope.common_rank} · 角色表限定 ${sum.byScope.common_learn}）</span>
      </div>
      <div class="sk-filter-row"><span class="sk-flbl">评级</span><div class="pills">${ratingBtns}</div></div>
      <div class="sk-filter-row"><span class="sk-flbl">获取范围</span><div class="pills">${scopeBtns}</div></div>
      <div class="sk-filter-row"><span class="sk-flbl">分类</span><div class="pills">${catBtns}</div></div>
      <div class="sk-filter-row"><span class="sk-flbl">生效兵种</span><div class="skill-cbs">${utChecks}</div></div>
      <div class="sk-callout"><b>获取范围 &amp; 生效兵种说明：</b>「<b>全员通用（职业获取）</b>」指任意角色转职该职业即可获得的职业固有/精通技能；「<b>全员通用（熟练度）</b>」指全员练到对应熟练度即自动习得的通用特技（含<b>马术 / 飞行术 D~S+ 全 5 项</b>（限可骑乘/转职 59 人）、<b>步兵术 A/S+ 步行移动术/+</b>、<b>重装术 A/S+ 体格/+</b>、<b>指挥术 S+ 计略达人</b>与 <b>7 系 S+ 奥妙</b>）；「<b>角色表限定（N/${charCount} 人熟练度）</b>」指仅部分角色个人熟练度表才有的差异化技能（如<b>传送</b>、<b>重装移动术+1</b>、<b>穿行</b>）。<b>生效兵种</b>按自身兵种条件标注（如 <code>【重装】</code>、<code>【步兵】</code>、<code>【骑兵】</code>、<code>【飞行】</code>；<b>体格 / 体格+ / 大防御</b> 虽属重装术习得但<b>无兵种限制</b>，任意职业都能生效）。</div>
      ${shown.length ? `<div class="scroll"><table class="sk-tbl"><colgroup><col class="sk-col-tier"><col class="sk-col-name"><col class="sk-col-scope"><col class="sk-col-eff"><col class="sk-col-src"></colgroup><thead><tr><th class="sk-c-tier">评级</th><th>技能名</th><th>获取范围</th><th>效果与数值</th><th>习得途径（按习得条件整理）</th></tr></thead><tbody>${rows}</tbody></table></div>${moreBtn}` : `<section class="alerts"><p class="txt">没有符合条件的技能，试试放宽筛选或清空搜索词。</p></section>`}
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderSkillsView = renderSkillsView;
})(window);
