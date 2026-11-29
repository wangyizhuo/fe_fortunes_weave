/* 角色图鉴视图：先按强度展示简洁列表（按主角线分组且强度数量实时联动），点击任意角色进入清晰可读的 6 档技能详情页 */
(function (root) {
  const U = root.FE.utils;
  const SL = root.FE.skillsLogic;
  const LL = root.FE.linksLogic;

  const TIER_ORDER = SL.STRENGTH_TIERS || ["SS", "S", "A", "B", "C", "D"];
  const RANK_COLS = SL.RANK_BUCKETS || ["D", "C", "B", "A", "S", "S+"];

  function renderCharsView(skillsData, state, ctx) {
    if (!skillsData) return `<p class="lede">角色图鉴数据加载中…</p>`;
    const C = ctx || {};
    const reg = C.registry;
    const focusName = C.focusTarget ? (LL.resolveEntity(reg, "char", C.focusTarget) || C.focusTarget) : "";

    const allChars = skillsData.characters || [];
    const routeByName = new Map(((C.routeData && C.routeData.chars) || []).map(c => [c.name, c]));
    const rosterByName = new Map(((C.affinityData && C.affinityData.roster) || []).map(r => [r.name, r]));
    const skillByName = new Map(((skillsData.skills) || []).map(s => [s.name, s]));

    const group = state.charsGroup || "recruited";
    const ctier = state.charsTier || "全部";
    const query = state.charsQuery || "";

    // 1) 先按主角线分组（迪线已招 / 迪线可招 / 全角色），再用该分组结果动态统计各强度人数
    const groupPool = SL.filterSkillChars(allChars, { query: "", group, strengthTier: "全部" });
    const grpStrengthCounts = SL.countCharsByStrength(groupPool);

    let chars;
    if (focusName) {
      const exact = allChars.filter(c => c.name === focusName);
      chars = exact.length ? exact : SL.filterSkillChars(allChars, { query: focusName, group: "all", strengthTier: "全部" });
    } else {
      chars = SL.filterSkillChars(allChars, { query, group, strengthTier: ctier });
    }

    const recCnt = allChars.filter(c => c.recruited).length;
    const dietCnt = allChars.filter(c => c.dietrichRoute).length;
    const allCnt = allChars.length;

    const PM = root.FE.ui && root.FE.ui.planMode;
    const grpBtns = [
      ["recruited", `迪线已招（${recCnt}）`],
      ["dietrich", `迪线可入队（${dietCnt}，含已招 ${recCnt}）`],
      ["all", `全角色（${allCnt}）`],
    ].map(([k, label]) => `<button type="button" class="pill${!focusName && group === k ? " on" : ""}" data-ch-grp="${k}">${U.esc(label)}</button>`).join("");

    const tierKeys = ["全部", ...TIER_ORDER];
    const tierBtns = tierKeys.map(k => {
      const cnt = k === "全部" ? grpStrengthCounts.total : (grpStrengthCounts[k] || 0);
      const label = k === "全部" ? `全强度（${cnt}）` : `${k}（${cnt}）`;
      const isZero = k !== "全部" && cnt === 0;
      return `<button type="button" class="pill${!focusName && ctier === k ? " on" : ""}${k !== "全部" ? " ctier-" + k : ""}${isZero ? " is-zero" : ""}" data-ch-tier="${k}"${isZero ? " disabled aria-disabled=\"true\"" : ""}>${U.esc(label)}</button>`;
    }).join("");

    const scaleLegend = (skillsData.characterTierScale || []).map(s =>
      `<span class="sk-leg"><span class="ctier ctier-${U.esc(s.tier)}">${U.esc(s.tier)}</span> <small>${U.esc(s.pserMap)} · 基准 ${U.esc(s.defaultP)}</small></span>`
    ).join("");

    const discs = skillsData.disciplines || [];

    const renderSkillChip = (it, curRank, compact = false) => {
      const unlocked = curRank ? SL.isRankUnlocked(curRank, it.rank) : false;
      const showExactRank = it.rank && !["D", "C", "B", "A", "S", "S+"].includes(String(it.rank).toUpperCase());
      const badge = it.rating === "S"
        ? `<i class="ch-sk-rt rt-S">S</i>`
        : it.rating === "A"
          ? `<i class="ch-sk-rt rt-A">A</i>`
          : "";
      const uniq = it.scope === "unique" ? `<i class="sk-star" title="角色唯一特有">★</i>` : "";
      const rkTag = compact
        ? (it.rank ? `<small>${U.esc(it.rank)}</small>` : "")
        : (showExactRank ? `<small class="ch-sk-rk">${U.esc(it.rank)}</small>` : "");
      const okTag = unlocked ? `<i class="ch-sk-ok" title="当前快照熟练度已达标">✓</i>` : "";
      const inner = `${badge}<span>${LL.formatBilingualHtml(reg, "skill", it.name)}</span>${rkTag}${uniq}${okTag}`;
      return LL.renderEntityLink(reg, "skill", it.name, {
        className: `ch-sk-chip tier-${it.rating}${unlocked ? " unlocked" : ""}${it.scope === "unique" ? " is-uniq" : ""}`,
        innerHtml: inner,
      });
    };

    const renderDetailCard = ch => {
      const rt = routeByName.get(ch.name);
      const ros = rosterByName.get(ch.name);
      const goodSet = new Set(ch.skillsGood || []);
      const curSkills = (rt && rt.skills) || {};

      // 核心亮点技能（S 级 / A 级 / ★特有）按评级汇总在最上方
      const hiSkills = [];
      for (const d of discs) {
        for (const it of (ch.matrix[d] || [])) {
          if (it.rating === "S" || it.rating === "A" || it.scope === "unique") {
            hiSkills.push({ ...it, disc: d });
          }
        }
      }
      hiSkills.sort((a, b) => {
        const ra = a.rating === "S" ? 0 : a.rating === "A" ? 1 : 2;
        const rb = b.rating === "S" ? 0 : b.rating === "A" ? 1 : 2;
        return ra - rb || (a.scope === "unique" ? -1 : 1);
      });
      const hiHtml = hiSkills.length
        ? `<div class="ch-hi-box">
            <span class="ch-hi-lab">✨ 核心习得技能（S / A / 特有 · 悬停看详情）</span>
            <div class="ch-hi-list">${hiSkills.map(it => {
              const inner = `${it.rating === "S" ? `<i class="ch-sk-rt rt-S">S</i>` : it.rating === "A" ? `<i class="ch-sk-rt rt-A">A</i>` : ""}<span>${LL.formatBilingualHtml(reg, "skill", it.name)}</span><small>${U.esc(it.disc.replace(/术$/, ""))}${U.esc(it.rank || "")}</small>${it.scope === "unique" ? `<i class="sk-star">★</i>` : ""}`;
              return LL.renderEntityLink(reg, "skill", it.name, {
                className: `ch-sk-chip tier-${it.rating}${it.scope === "unique" ? " is-uniq" : ""}`,
                innerHtml: inner,
              });
            }).join("")}</div>
          </div>`
        : "";

      // 6 档对齐的清晰习得表格（学科 | D | C | B | A | S | S+）
      const activeDiscs = discs.filter(d => (ch.matrix[d] || []).length);
      const matTableHtml = activeDiscs.length
        ? `<div class="scroll"><table class="ch-sk-tbl">
            <thead>
              <tr>
                <th class="ch-sk-disc-th">熟练度学科</th>
                ${RANK_COLS.map(rk => `<th class="ch-sk-col-th">${U.esc(rk)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${activeDiscs.map(d => {
                const buckets = Object.fromEntries(RANK_COLS.map(rk => [rk, []]));
                for (const it of (ch.matrix[d] || [])) {
                  const bk = SL.bucketSkillRank(it.rank);
                  (buckets[bk] || buckets.D).push(it);
                }
                const isGood = goodSet.has(d);
                const curRk = curSkills[d] || "";
                return `<tr class="${isGood ? "is-good-disc" : ""}">
                  <td class="ch-sk-disc">
                    <b>${U.esc(d)}</b>${isGood ? ` <span class="ch-good-tag" title="该角色擅长此技能">★擅长</span>` : ""}
                    ${curRk ? `<span class="ch-cur-rk" title="当前快照熟练度">现 ${U.esc(curRk)}</span>` : ""}
                  </td>
                  ${RANK_COLS.map(rk => {
                    const items = buckets[rk];
                    return `<td class="ch-sk-cell">${items.length ? `<div class="ch-sk-stack">${items.map(it => renderSkillChip(it, curRk, false)).join("")}</div>` : `<span class="cls-z">—</span>`}</td>`;
                  }).join("")}
                </tr>`;
              }).join("")}
            </tbody>
          </table></div>`
        : `<span class="hint">暂无熟练度习得数据</span>`;

      const psHtml = ch.personalSkill
        ? `<div class="sk-ch-line"><b>个人特技：</b>${LL.renderEntityLink(reg, "skill", ch.personalSkill.name, {
            className: "ch-sk-chip tier-A",
          })} <span class="hint">${U.esc(ch.personalSkill.text)}</span></div>`
        : "";

      const lvHtml = (ch.lvSkills || []).length
        ? `<div class="sk-ch-line"><b>等级特技：</b>${ch.lvSkills.map(x => {
            const skMeta = skillByName.get(x.name);
            const inner = `<span>${LL.formatBilingualHtml(reg, "skill", x.name)}</span><small>${U.esc(x.lv ? "Lv" + x.lv : (x.cond || ""))}</small>`;
            const link = LL.renderEntityLink(reg, "skill", x.name, {
              className: `ch-sk-chip tier-${(skMeta && skMeta.rating) || "B"}`,
              innerHtml: inner,
            });
            return `${link}${x.effect ? ` <span class="hint">${U.esc(x.effect)}</span>` : ""}`;
          }).join(" ")}</div>`
        : "";

      const visibleBms = (ch.bloodMarks || []).filter(x => x && x.name && x.name !== "（隐藏）");
      const bmHtml = visibleBms.length
        ? `<div class="sk-ch-line"><b>血印：</b>${visibleBms.map(x => `${LL.renderEntityLink(reg, "skill", x.name, { className: "ch-sk-chip tier-A" })} <span class="hint">${U.esc(x.text || "")}</span>`).join(" ")}</div>`
        : "";

      const ownedHtml = rt && (rt.owned || []).length
        ? `<div class="sk-ch-line"><b>当前快照：</b>Lv${rt.level ?? "?"} ${rt.curClass ? LL.renderEntityLink(reg, "class", rt.curClass) : ""} · 已有 ${LL.linkifyList(reg, "class", rt.owned, "、")}${
            (rt.required || []).length ? ` · 必考 ${LL.linkifyList(reg, "class", rt.required, "、")}` : ""
          }</div>`
        : "";

      const affBits = [];
      if (ros) {
        if (ros.dietTier) affBits.push(`迪线：${ros.dietTier}`);
        if (ros.dietRenown != null) affBits.push(`声望 Lv${ros.dietRenown}`);
        if (ros.dietSupport != null) affBits.push(`支援 ${ros.dietSupport}`);
        if (ros.easiestRoute) affBits.push(`最易路线：${ros.easiestRoute}`);
        if ((ros.favoriteDishes || []).length) affBits.push(`最爱的菜：${ros.favoriteDishes.join("、")}`);
      }
      const affHtml = affBits.length
        ? `<div class="sk-ch-line"><b>招募与喜好：</b><span class="hint">${U.esc(affBits.join(" · "))}</span></div>`
        : "";

      const prioTag = ch.dietrichPriority
        ? `<span class="rec ${ch.dietrichPriority === "P0" ? "r1" : ch.dietrichPriority === "P1" ? "r2" : "r3"}" title="${U.esc(ch.priorityNote || "")}">迪线 ${U.esc(ch.dietrichPriority)}</span>`
        : (ch.defaultPriority ? `<span class="cat-pill" title="综合强度基准优先级">基准 ${U.esc(ch.defaultPriority)}</span>` : "");

      const routeSlug = U.SLUG && U.SLUG[ch.name];
      const routeLink = routeSlug
        ? `<a class="btn pri" href="#plan" data-go="${U.esc(routeSlug)}" style="font-size:12px;padding:3px 10px">查看路线规划 →</a>`
        : "";

      const startClsHtml = ch.startClass
        ? `<span class="lv">初始 ${LL.renderEntityLink(reg, "class", ch.startClass)} · 成长和 ${ch.growthTotal}%</span>`
        : "";

      const cmtBtn = PM ? PM.renderCommentBtn(state, `char-card:${ch.name}`, `角色图鉴 · ${ch.name}`) : "";

      return `<article class="card sk-ch-card${ch.recruited ? " is-rec" : ""} ent-focused" id="ch-card-${U.esc(ch.name)}" data-ch-card="${U.esc(ch.name)}" data-cmt-target="char-card:${U.esc(ch.name)}" data-cmt-label="角色图鉴 · ${U.esc(ch.name)}" data-ent-focused="true">
        <div class="ch"><div class="ct">
          ${ch.strengthTier ? `<span class="ctier ctier-${U.esc(ch.strengthTier)}" title="综合强度 ${U.esc(ch.strengthTier)}（憨色 ${U.esc(ch.pserTier || "")}）">${U.esc(ch.strengthTier)}</span>` : ""}
          <h3>${U.esc(ch.name)}</h3>
          ${ch.enName ? `<span class="sk-en">${U.esc(ch.enName)}</span>` : ""}
          ${ch.pserTier ? `<span class="cat-pill" title="Pser_hanser Ver1.0 原梯度">${U.esc(ch.pserTier)}</span>` : ""}
          ${ch.role ? `<span class="cat-pill">${U.esc(ch.role)}</span>` : ""}
          ${prioTag}
          ${ch.recruited ? `<span class="rec r1">迪线已招</span>` : (ch.dietrichRoute ? `<span class="rec r2">迪线可招</span>` : "")}
          ${ch.faction ? `<span class="cat-pill">${U.esc(ch.faction)}</span>` : ""}
          ${startClsHtml}
          <span class="r">
            ${routeLink}
            ${cmtBtn}
          </span>
        </div></div>
        <div class="sec">
          ${ch.tierSummary ? `<p class="sk-review" style="margin:0 0 6px"><b>综合评价（${U.esc(ch.strengthTier)} / ${U.esc(ch.pserTier)}）：</b>${U.esc(ch.tierSummary)}</p>` : ""}
          ${ch.priorityNote ? `<p class="hint" style="margin:0 0 6px">📌 迪线优先级说明：${U.esc(ch.priorityNote)}</p>` : ""}
          ${ch.note ? `<p class="hint" style="margin:0 0 8px">技能要点：${U.esc(ch.note)}</p>` : ""}
          ${ownedHtml}${affHtml}${psHtml}${lvHtml}${bmHtml}
          ${hiHtml}
          <div style="margin-top:8px">${matTableHtml}</div>
        </div>
      </article>`;
    };

    // 详情页模式（点击任意角色名或外部深链 #chars/<角色名>）
    if (focusName) {
      const focusBanner = `<div class="ent-focus-bar">
        <span>🎯 当前定位角色：<b>${LL.formatBilingualHtml(reg, "char", focusName)}</b>（鼠标悬停任意技能可查看评级、效果与简评；点击可跳技能图鉴）</span>
        <span class="ent-focus-acts">
          <a class="btn pri" href="#chars" data-ch-showall>← 返回角色强度列表</a>
          <button type="button" class="btn ghost" data-ent-back>← 返回上一页</button>
        </span>
      </div>`;
      return `
        ${focusBanner}
        <div class="grid one" style="margin-top:10px">${chars.map(renderDetailCard).join("") || `<section class="alerts"><p class="txt">未找到角色「${U.esc(focusName)}」。</p></section>`}</div>
      `;
    }

    // 列表总览模式：按强度（SS → S → A → B → C → D）分档的简洁一览表，点击任意角色进入详情页
    const byTier = new Map(TIER_ORDER.map(t => [t, []]));
    for (const ch of chars) {
      const t = byTier.has(ch.strengthTier) ? ch.strengthTier : "D";
      byTier.get(t).push(ch);
    }

    const tierSections = TIER_ORDER.filter(t => byTier.get(t).length > 0).map(t => {
      const list = byTier.get(t);
      const rows = list.map(ch => {
        const rt = routeByName.get(ch.name);
        const routeSlug = U.SLUG && U.SLUG[ch.name];
        const prioBadge = ch.dietrichPriority
          ? `<span class="rec ${ch.dietrichPriority === "P0" ? "r1" : ch.dietrichPriority === "P1" ? "r2" : "r3"}">${U.esc(ch.dietrichPriority)}</span>`
          : (ch.defaultPriority ? `<span class="cat-pill">${U.esc(ch.defaultPriority)}</span>` : "");
        const statusBadge = ch.recruited
          ? `<span class="rec r1">已招${rt && rt.level ? " Lv" + rt.level : ""}</span>`
          : (ch.dietrichRoute ? `<span class="rec r2">迪线可招</span>` : `<span class="hint">其他线</span>`);
        const psChip = ch.personalSkill && ch.personalSkill.name
          ? LL.renderEntityLink(reg, "skill", ch.personalSkill.name, { className: "ch-sk-chip tier-A" })
          : `<span class="hint">—</span>`;
        const topSkills = [
          ...(ch.sSkills || []).slice(0, 3).map(n => LL.renderEntityLink(reg, "skill", n, {
            className: "ch-sk-chip tier-S",
            innerHtml: `<i class="ch-sk-rt rt-S">S</i><span>${LL.formatBilingualHtml(reg, "skill", n)}</span>`,
          })),
          ...(ch.aSkills || []).slice(0, 3).map(n => LL.renderEntityLink(reg, "skill", n, {
            className: "ch-sk-chip tier-A",
            innerHtml: `<i class="ch-sk-rt rt-A">A</i><span>${LL.formatBilingualHtml(reg, "skill", n)}</span>`,
          })),
        ];
        const extraCnt = Math.max(0, (ch.sSkills || []).length - 3) + Math.max(0, (ch.aSkills || []).length - 3);
        const detailHref = LL.buildEntityHref("char", ch.name);
        const rowCmt = PM ? PM.renderCommentBtn(state, `char-card:${ch.name}`, `角色图鉴 · ${ch.name}`, { compact: true, extraClass: "sk-cmt-btn" }) : "";
        return `<tr class="ch-list-row" data-ch-list-row="${U.esc(ch.name)}" data-cmt-target="char-card:${U.esc(ch.name)}" data-cmt-label="角色图鉴 · ${U.esc(ch.name)}">
          <td class="ch-l-name">
            <a href="${U.esc(detailHref)}" class="ch-detail-link" data-ent-kind="char" data-ent-name="${U.esc(ch.name)}"><b>${U.esc(ch.name)}</b>${ch.enName ? ` <span class="ent-en">${U.esc(ch.enName)}</span>` : ""}</a>
            ${ch.pserTier ? `<small class="hint">${U.esc(ch.pserTier)}</small>` : ""}
            <div class="ch-l-sub">${prioBadge} ${statusBadge}</div>
          </td>
          <td class="ch-l-role">
            <div><b>${U.esc(ch.role || "—")}</b></div>
            <div class="hint">${ch.startClass ? LL.renderEntityLink(reg, "class", ch.startClass) : "—"}${ch.growthTotal ? ` · 成长 ${ch.growthTotal}%` : ""}</div>
          </td>
          <td class="ch-l-ps">${psChip}${ch.personalSkill && ch.personalSkill.text ? `<div class="hint ch-l-pdesc">${U.esc(ch.personalSkill.text)}</div>` : ""}</td>
          <td class="ch-l-sk">
            <div class="ch-hi-list">${topSkills.join("")}${extraCnt > 0 ? `<span class="hint">+${extraCnt}</span>` : (!topSkills.length ? `<span class="hint">—</span>` : "")}</div>
          </td>
          <td class="ch-l-act">
            <a class="btn ghost ch-open-btn" href="${U.esc(detailHref)}" data-ent-kind="char" data-ent-name="${U.esc(ch.name)}">详情与技能表 →</a>
            ${routeSlug ? `<a class="btn ghost ch-open-btn" href="#plan" data-go="${U.esc(routeSlug)}">路线 →</a>` : ""}
            ${rowCmt}
          </td>
        </tr>`;
      }).join("");

      return `<section class="alerts ch-tier-sec" data-ch-tier-sec="${U.esc(t)}">
        <div class="ch-tier-hd">
          <span class="ctier ctier-${U.esc(t)}">${U.esc(t)} 档</span>
          <span class="hint">共 <b>${list.length}</b> 位角色 · 点击任意角色名或「详情与技能表」查看完整 12 学科 6 档技能表</span>
        </div>
        <div class="scroll"><table class="ch-list-tbl">
          <thead><tr><th>角色（强度 / 状态）</th><th>定位 / 初始职业</th><th>个人特技</th><th>核心 S / A 技能（悬停看详情）</th><th>操作</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`;
    }).join("");

    return `
      <p class="lede">角色图鉴：按主角线分组（<b>迪线已招 / 迪线可入队 / 全角色</b>）与综合强度（<b>SS~D</b>）简洁一览，下方强度人数与当前分组严格联动。点击任意角色进入<b>角色详情页</b>查看清晰排版的 6 档技能习得表，鼠标悬停任意技能可看评级、效果与简评。</p>
      <div class="toolbar">
        <div class="pills">${grpBtns}</div>
        <input type="search" id="charSearch" data-ch-q value="${U.esc(query)}" placeholder="搜角色名、定位、强度（SS~D）、初始职业或任意技能名（如 传送 / 体格+）…">
        ${query.trim() || ctier !== "全部" ? `<a class="btn ghost" href="#chars" data-ch-clear>清空筛选</a>` : ""}
        <span class="meta">展示 <b>${chars.length}</b> 位角色</span>
      </div>
      <div class="sk-filter-row"><span class="sk-flbl">角色强度</span><div class="pills">${tierBtns}</div></div>
      ${scaleLegend ? `<div class="sk-callout"><div class="sk-legend" style="margin-bottom:4px">${scaleLegend}</div>${U.esc(skillsData.priorityLinkNote || "")}${skillsData.characterTierSource ? `<br>${U.esc(skillsData.characterTierSource)}` : ""}</div>` : ""}
      <div class="grid one" style="margin-top:10px">${tierSections || `<section class="alerts"><p class="txt">当前分组与强度下没有匹配的角色。</p></section>`}</div>
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderCharsView = renderCharsView;
})(window);
