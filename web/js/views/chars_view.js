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

    const routeKeys = skillsData.recruitRouteKeys || SL.RECRUIT_ROUTES || ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"];
    const routeShort = SL.RECRUIT_ROUTE_SHORT || { "凯伊": "凯", "迪托利希": "迪", "赛奥朵拉": "赛", "蕾达": "蕾" };
    const activeRouteName = (SL.GROUP_TO_ROUTE && SL.GROUP_TO_ROUTE[group]) || (group === "recruited" ? "迪托利希" : "");

    const recCnt = allChars.filter(c => c.recruited).length;
    const dietCnt = allChars.filter(c => SL.isRecruitableOnRoute(c, "迪托利希")).length;
    const kaiCnt = allChars.filter(c => SL.isRecruitableOnRoute(c, "凯伊")).length;
    const theoCnt = allChars.filter(c => SL.isRecruitableOnRoute(c, "赛奥朵拉")).length;
    const ledaCnt = allChars.filter(c => SL.isRecruitableOnRoute(c, "蕾达")).length;
    const allCnt = allChars.length;

    const PM = root.FE.ui && root.FE.ui.planMode;
    const grpBtns = [
      ["recruited", `迪线已招（${recCnt}）`],
      ["dietrich", `迪线可招（${dietCnt}）`],
      ["kai", `凯伊线（${kaiCnt}）`],
      ["theodora", `赛奥朵拉线（${theoCnt}）`],
      ["leda", `蕾达线（${ledaCnt}）`],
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

    const renderGrowthInline = ch => {
      const entries = SL.formatGrowthEntries(ch.growth);
      const hasAny = entries.some(e => e.val > 0);
      if (!hasAny) return `<span class="hint">—</span>`;
      const cells = entries.map(e =>
        `<span class="ch-g-pill${e.hi ? " is-hi" : (e.lo ? " is-lo" : "")}" title="${U.esc(e.label)}成长率 ${e.val}%"><i>${U.esc(e.label)}</i><b>${e.val}</b></span>`
      ).join("");
      return `<div class="ch-g-grid" data-ch-growth="${U.esc(ch.name)}">${cells}<span class="ch-g-tot" title="9 项个人成长率合计">合 <b>${ch.growthTotal || 0}%</b></span></div>`;
    };

    const renderGrowthDetailBox = ch => {
      const entries = SL.formatGrowthEntries(ch.growth);
      if (!entries.some(e => e.val > 0)) return "";
      return `<div class="ch-sub-box" data-ch-growth-detail="${U.esc(ch.name)}">
        <div class="ch-sub-hd"><span>📈 个人成长率（%）</span><small class="hint">合计 <b>${ch.growthTotal || 0}%</b> · 高成长（≥45%）加粗高亮</small></div>
        <div class="scroll"><table class="ch-g-tbl">
          <thead><tr>${entries.map(e => `<th>${U.esc(e.label)}</th>`).join("")}<th>合计</th></tr></thead>
          <tbody><tr>${entries.map(e => `<td class="${e.hi ? "is-hi" : (e.lo ? "is-lo" : "")}">${e.val}%</td>`).join("")}<td class="is-tot"><b>${ch.growthTotal || 0}%</b></td></tr></tbody>
        </table></div>
      </div>`;
    };

    const extractCommonCondition = ch => {
      if (!ch.recruitRoutes) return "";
      const conds = [];
      for (const rk of routeKeys) {
        const e = ch.recruitRoutes[rk];
        if (e && e.recruitable && !e.auto && e.condition) {
          if (!conds.includes(e.condition)) conds.push(e.condition);
        }
      }
      if (conds.length) return conds[0];
      for (const rk of routeKeys) {
        const e = ch.recruitRoutes[rk];
        if (e && e.auto && e.condition) return `${rk}线自动：${e.condition}`;
      }
      return "";
    };

    const renderRecruitInline = ch => {
      if (ch.recruitRoutes) {
        const pills = routeKeys.map(rk => {
          const entry = ch.recruitRoutes[rk];
          const fmt = SL.formatRouteRecruitShort(entry);
          const isAct = activeRouteName === rk;
          const title = `${rk}篇：${fmt.detail || fmt.badge}`;
          return `<span class="ch-rc-chip tone-${fmt.tone}${isAct ? " is-act" : ""}" title="${U.esc(title)}"><i>${U.esc(routeShort[rk] || rk[0])}</i><b>${U.esc(fmt.badge)}</b></span>`;
        }).join("");
        let condLine = "";
        if (activeRouteName && ch.recruitRoutes[activeRouteName]) {
          const curE = ch.recruitRoutes[activeRouteName];
          const fmt = SL.formatRouteRecruitShort(curE);
          condLine = curE.recruitable
            ? `${routeShort[activeRouteName]}线：${curE.condition || fmt.detail}`
            : `${routeShort[activeRouteName]}线不可招募`;
        } else {
          condLine = extractCommonCondition(ch);
        }
        return `<div class="ch-rc-wrap" data-ch-recruit="${U.esc(ch.name)}">
          <div class="ch-rc-pills">${pills}</div>
          ${condLine ? `<div class="hint ch-rc-cond">${U.esc(condLine)}</div>` : ""}
        </div>`;
      }
      const sj = ch.storyJoin && Object.keys(ch.storyJoin).length
        ? Object.entries(ch.storyJoin).map(([k, v]) => `${k}·${v}`).join(" / ")
        : "第2/3部·隐藏";
      return `<div class="ch-rc-wrap" data-ch-recruit="${U.esc(ch.name)}">
        <span class="ch-rc-chip tone-special"><b>${U.esc(sj)}</b></span>
        ${ch.recruitNote ? `<div class="hint ch-rc-cond">${U.esc(ch.recruitNote)}</div>` : ""}
      </div>`;
    };

    const renderRecruitDetailBox = (ch, ros) => {
      const rpAll = (C.affinityData && C.affinityData.routePlans) || {};
      const favLine = ros && (ros.favoriteDishes || []).length
        ? `<div class="hint" style="margin-top:6px">🍽️ <b>最爱的菜：</b>${U.esc(ros.favoriteDishes.join("、"))}${ros.easiestRoute ? ` · 最易招募线：${U.esc(ros.easiestRoute)}` : ""}</div>`
        : "";
      if (ch.recruitRoutes) {
        const trs = routeKeys.map(rk => {
          const entry = ch.recruitRoutes[rk];
          const fmt = SL.formatRouteRecruitShort(entry);
          const isDiet = rk === "迪托利希";
          const rpRoster = (rpAll[rk] && rpAll[rk].roster) || [];
          const rRec = rpRoster.find(x => x.name === ch.name) || (isDiet ? ros : null);
          const statusLbl = !entry || !entry.recruitable
            ? "不可招募"
            : (entry.auto ? "自动加入" : (entry.difficulty || "可招募"));
          const renTxt = entry && entry.renown != null ? `Lv${entry.renown}` : "—";
          let supHtml = "—";
          if (entry && entry.support != null) {
            const hasCur = rRec && rRec.currentSupport != null;
            if (rRec && rRec.dietAffinityMet && !entry.auto) {
              supHtml = `<span class="ok">✓ 支援 ${U.esc(String(entry.support))}${hasCur ? ` (现Lv${U.esc(String(rRec.currentSupport))})` : ""}</span>`;
            } else if (hasCur) {
              supHtml = `支援 ${U.esc(String(entry.support))} <small class="hint">(现Lv${U.esc(String(rRec.currentSupport))})</small>`;
            } else {
              supHtml = `支援 ${U.esc(String(entry.support))}`;
            }
          }
          const condTxt = (entry && entry.condition) || (entry && entry.recruitable ? "—" : "不可招募");
          const whereTxt = [entry && entry.chapter, entry && entry.joining].filter(Boolean).join(" · ");
          return `<tr class="${isDiet ? "is-diet-row" : ""}">
            <td class="ch-rc-rt"><b>${U.esc(rk)}篇</b>${isDiet ? ` <span class="ch-good-tag">当前主线</span>` : ""}</td>
            <td><span class="ch-rc-chip tone-${fmt.tone}"><b>${U.esc(statusLbl)}</b></span></td>
            <td class="n">${U.esc(renTxt)}</td>
            <td class="n">${supHtml}</td>
            <td>${U.esc(condTxt)}${whereTxt ? `<div class="hint" style="margin-top:2px">📍 ${U.esc(whereTxt)}</div>` : ""}</td>
          </tr>`;
        }).join("");
        return `<div class="ch-sub-box" data-ch-recruit-detail="${U.esc(ch.name)}">
          <div class="ch-sub-hd"><span>🧭 不同主角线招募条件</span><small class="hint">${U.esc(skillsData.recruitSource || "四线招募表")}</small></div>
          <div class="scroll"><table class="ch-rc-tbl">
            <thead><tr><th>路线</th><th>难度 / 状态</th><th class="n">名声</th><th class="n">支援</th><th>具体招募条件 / 出现位置</th></tr></thead>
            <tbody>${trs}</tbody>
          </table></div>
          ${ch.recruitNote ? `<div class="hint" style="margin-top:6px">补充说明：${U.esc(ch.recruitNote)}</div>` : ""}
          ${favLine}
        </div>`;
      }
      if (ch.recruitNote || (ch.storyJoin && Object.keys(ch.storyJoin).length) || (ch.specialStages && ch.specialStages.length)) {
        const sj = ch.storyJoin && Object.keys(ch.storyJoin).length
          ? Object.entries(ch.storyJoin).map(([k, v]) => `${k}：${v}`).join("；")
          : "";
        const stagesHtml = (ch.specialStages || []).length
          ? `<div class="scroll" style="margin-top:6px"><table class="ch-rc-tbl">
              <thead><tr><th>阶段</th><th>等级</th><th>加入条件 / 说明</th></tr></thead>
              <tbody>${ch.specialStages.map(st => `<tr>
                <td class="ch-rc-rt"><b>${U.esc(st.chapter || "")}</b></td>
                <td class="n">${U.esc(st.levelText || "—")}</td>
                <td>${U.esc([st.condition, st.joining].filter(Boolean).join(" · "))}</td>
              </tr>`).join("")}</tbody>
            </table></div>`
          : "";
        return `<div class="ch-sub-box" data-ch-recruit-detail="${U.esc(ch.name)}">
          <div class="ch-sub-hd"><span>🧭 招募 / 剧情加入条件</span><small class="hint">${U.esc(skillsData.recruitSource || "第 2 / 3 部或隐藏角色")}</small></div>
          ${sj ? `<div class="sk-ch-line"><b>加入阶段：</b><span>${U.esc(sj)}</span></div>` : ""}
          ${ch.recruitNote ? `<div class="sk-ch-line"><b>加入条件：</b><span>${U.esc(ch.recruitNote)}</span></div>` : ""}
          ${stagesHtml}
          ${favLine}
        </div>`;
      }
      return "";
    };

    const renderJoinEquipmentBox = ch => {
      const eq = ch.joinEquipment || [];
      if (!eq.length) return "";
      const chips = eq.map(e =>
        `<span class="ch-sk-chip tier-B" title="${U.esc(ch.name)} 入队携带 ${U.esc(e.item)}（${U.esc(e.levelText || "")}）"><span>${U.esc(e.item)}</span><small class="ch-sk-rk">${U.esc(e.levelText || "")}</small></span>`
      ).join("");
      return `<div class="ch-sub-box" data-ch-join-eq="${U.esc(ch.name)}">
        <div class="ch-sub-hd"><span>🎒 入队自带装备（按入队等级）</span><small class="hint">可在角色图鉴搜索栏直接搜武器名（如 铁枪 / 雷电剑）</small></div>
        <div class="ch-hi-list">${chips}</div>
      </div>`;
    };

    const renderSkillChip = (it, curRank, compact = false) => {
      const unlocked = curRank ? SL.isRankUnlocked(curRank, it.rank) : false;
      const isUniv = SL.isUniversalRankItem(it);
      const showExactRank = it.rank && !["D", "C", "B", "A", "S", "S+"].includes(String(it.rank).toUpperCase());
      const badge = it.rating === "S"
        ? `<i class="ch-sk-rt rt-S">S</i>`
        : it.rating === "A"
          ? `<i class="ch-sk-rt rt-A">A</i>`
          : "";
      const uniq = it.scope === "unique" ? `<i class="sk-star" title="角色唯一特有">★</i>` : "";
      const univTag = isUniv ? `<i class="ch-sk-univ" title="全员通用熟练度特技">通用</i>` : "";
      const rkTag = compact
        ? (it.rank ? `<small>${U.esc(it.rank)}</small>` : "")
        : (showExactRank ? `<small class="ch-sk-rk">${U.esc(it.rank)}</small>` : "");
      const okTag = unlocked ? `<i class="ch-sk-ok" title="当前快照熟练度已达标">✓</i>` : "";
      const inner = `${badge}<span>${U.esc(it.name)}</span>${rkTag}${univTag}${uniq}${okTag}`;
      return LL.renderEntityLink(reg, "skill", it.name, {
        className: `ch-sk-chip tier-${it.rating}${unlocked ? " unlocked" : ""}${it.scope === "unique" ? " is-uniq" : ""}${isUniv ? " is-univ" : ""}`,
        innerHtml: inner,
      });
    };

    const univMeta = skillsData.universalRankSkills || {};
    const hideUniv = !!state.charsHideUniversal;

    const renderDetailCard = ch => {
      const rt = routeByName.get(ch.name);
      const ros = rosterByName.get(ch.name);
      const goodSet = new Set(ch.skillsGood || []);
      const curSkills = (rt && rt.skills) || {};

      // 核心差异化亮点技能（个人 S 级 / A 级 / ★特有，不含全员通用熟练度特技）
      const hiSkills = SL.getCharHighlightSkills(ch.matrix, discs);
      const hiHtml = hiSkills.length
        ? `<div class="ch-hi-box">
            <span class="ch-hi-lab">✨ 核心差异化习得技能（个人 S / A / 特有 · 不含全员通用 · 悬停看详情）</span>
            <div class="ch-hi-list">${hiSkills.map(it => {
              const inner = `${it.rating === "S" ? `<i class="ch-sk-rt rt-S">S</i>` : it.rating === "A" ? `<i class="ch-sk-rt rt-A">A</i>` : ""}<span>${U.esc(it.name)}</span><small>${U.esc(it.disc.replace(/术$/, ""))}${U.esc(it.rank || "")}</small>${it.scope === "unique" ? `<i class="sk-star">★</i>` : ""}`;
              return LL.renderEntityLink(reg, "skill", it.name, {
                className: `ch-sk-chip tier-${it.rating}${it.scope === "unique" ? " is-uniq" : ""}`,
                innerHtml: inner,
              });
            }).join("")}</div>
          </div>`
        : "";

      // 6 档对齐的清晰习得表格（学科 | D | C | B | A | S | S+），支持一键隐藏全员通用特技
      const matInfo = SL.filterCharMatrix(ch.matrix, discs, { hideUniversal: hideUniv });
      const activeDiscs = matInfo.activeDiscs;
      const matHeadHtml = matInfo.universalCount > 0 || activeDiscs.length
        ? `<div class="ch-mat-hd">
            <span class="ch-mat-title">📚 熟练度习得表（D → S+）</span>
            ${matInfo.universalCount > 0 ? `<label class="chk ch-univ-toggle"><input type="checkbox" data-ch-hide-univ${hideUniv ? " checked" : ""}> 只看角色差异化特技（隐藏 ${matInfo.universalCount} 项全员通用）</label>` : ""}
          </div>
          ${univMeta.summaryNote ? `<div class="hint ch-mat-note">${U.esc(univMeta.summaryNote)}</div>` : ""}
          ${ch.mountRestricted ? `<div class="hint ch-mat-note ch-mount-note">🐴 注：本角色无法转职骑兵/飞行（${U.esc(univMeta.mountRestrictedReason || "职业/个人特技限制")}），因此不习得马术与飞行术的通用特技。</div>` : ""}`
        : "";
      const matTableHtml = activeDiscs.length
        ? `${matHeadHtml}<div class="scroll"><table class="ch-sk-tbl">
            <thead>
              <tr>
                <th class="ch-sk-disc-th">熟练度学科</th>
                ${RANK_COLS.map(rk => `<th class="ch-sk-col-th">${U.esc(rk)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${activeDiscs.map(d => {
                const buckets = Object.fromEntries(RANK_COLS.map(rk => [rk, []]));
                for (const it of (matInfo.filteredMatrix[d] || [])) {
                  const bk = SL.bucketSkillRank(it.rank);
                  (buckets[bk] || buckets.D).push(it);
                }
                const isGood = goodSet.has(d);
                const curRk = curSkills[d] || "";
                const allUnivRow = (matInfo.filteredMatrix[d] || []).length > 0 && (matInfo.filteredMatrix[d] || []).every(it => SL.isUniversalRankItem(it));
                return `<tr class="${isGood ? "is-good-disc" : ""}${allUnivRow ? " is-univ-disc" : ""}">
                  <td class="ch-sk-disc">
                    <b>${U.esc(d)}</b>${isGood ? ` <span class="ch-good-tag" title="该角色擅长此技能">★擅长</span>` : ""}${allUnivRow ? ` <span class="ch-univ-disc-tag" title="本学科全部特技为全员通用，无角色差异">全员相同</span>` : ""}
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
        : `${matHeadHtml}<span class="hint">暂无熟练度习得数据</span>`;

      const psHtml = ch.personalSkill
        ? `<div class="sk-ch-line"><b>个人特技：</b>${LL.renderEntityLink(reg, "skill", ch.personalSkill.name, {
            className: "ch-sk-chip tier-A",
          })} <span class="hint">${U.esc(ch.personalSkill.text)}</span></div>`
        : "";

      const lvHtml = (ch.lvSkills || []).length
        ? `<div class="sk-ch-line"><b>等级特技：</b>${ch.lvSkills.map(x => {
            const skMeta = skillByName.get(x.name);
            const inner = `<span>${U.esc(x.name)}</span><small>${U.esc(x.lv ? "Lv" + x.lv : (x.cond || ""))}</small>`;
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

      const growthBoxHtml = renderGrowthDetailBox(ch);
      const recruitBoxHtml = renderRecruitDetailBox(ch, ros);
      const joinEqBoxHtml = renderJoinEquipmentBox(ch);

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
          ${growthBoxHtml}
          ${recruitBoxHtml}
          ${joinEqBoxHtml}
          ${ownedHtml}${psHtml}${lvHtml}${bmHtml}
          ${hiHtml}
          <div style="margin-top:8px">${matTableHtml}</div>
        </div>
      </article>`;
    };

    // 详情页模式（点击任意角色名或外部深链 #chars/<角色名>）
    if (focusName) {
      const focusBanner = `<div class="ent-focus-bar">
        <span>🎯 当前定位角色：<b>${LL.formatBilingualHtml(reg, "char", focusName)}</b>（含 9 项个人成长率、四线招募条件与 12 学科 6 档技能表；悬停技能看详情）</span>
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

    // 列表总览模式：按强度（SS → S → A → B → C → D）分档的一览表，含个人成长率与四线招募条件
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
            innerHtml: `<i class="ch-sk-rt rt-S">S</i><span>${U.esc(n)}</span>`,
          })),
          ...(ch.aSkills || []).slice(0, 3).map(n => LL.renderEntityLink(reg, "skill", n, {
            className: "ch-sk-chip tier-A",
            innerHtml: `<i class="ch-sk-rt rt-A">A</i><span>${U.esc(n)}</span>`,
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
            <div class="hint ch-l-role-mini"><b>${U.esc(ch.role || "—")}</b> · ${ch.startClass ? LL.renderEntityLink(reg, "class", ch.startClass) : "—"}</div>
          </td>
          <td class="ch-l-growth">${renderGrowthInline(ch)}</td>
          <td class="ch-l-recruit">${renderRecruitInline(ch)}</td>
          <td class="ch-l-pssk">
            <div class="ch-l-ps-row">${psChip}${ch.personalSkill && ch.personalSkill.text ? ` <span class="hint ch-l-pdesc">${U.esc(ch.personalSkill.text)}</span>` : ""}</div>
            ${topSkills.length ? `<div class="ch-hi-list" style="margin-top:4px">${topSkills.join("")}${extraCnt > 0 ? `<span class="hint">+${extraCnt}</span>` : ""}</div>` : ""}
          </td>
          <td class="ch-l-act">
            <a class="btn ghost ch-open-btn" href="${U.esc(detailHref)}" data-ent-kind="char" data-ent-name="${U.esc(ch.name)}">详情 →</a>
            ${routeSlug ? `<a class="btn ghost ch-open-btn" href="#plan" data-go="${U.esc(routeSlug)}">路线 →</a>` : ""}
            ${rowCmt}
          </td>
        </tr>`;
      }).join("");

      return `<section class="alerts ch-tier-sec" data-ch-tier-sec="${U.esc(t)}">
        <div class="ch-tier-hd">
          <span class="ctier ctier-${U.esc(t)}">${U.esc(t)} 档</span>
          <span class="hint">共 <b>${list.length}</b> 位角色 · 点击任意角色名或「详情」查看完整四线招募表与 12 学科 6 档技能表</span>
        </div>
        <div class="scroll"><table class="ch-list-tbl">
          <thead><tr><th>角色（强度 / 定位）</th><th>个人成长率（%）</th><th>不同线招募条件（凯/迪/赛/蕾）</th><th>个人特技 & 核心 S / A 技能</th><th>操作</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section>`;
    }).join("");

    return `
      <p class="lede">角色图鉴：支持按<b>四条主角线</b>（迪线已招 / 迪线可招 / 凯伊线 / 赛奥朵拉线 / 蕾达线 / 全角色）与综合强度（<b>SS~D</b>）联动筛选，直接展示 <b>9 项个人成长率</b> 与 <b>各线招募条件</b>（悬停色标看该线完整条件，点击角色进入完整详情页）。</p>
      <div class="toolbar">
        <div class="pills">${grpBtns}</div>
        <input type="search" id="charSearch" data-ch-q value="${U.esc(query)}" placeholder="搜角色名、定位、强度、初始职业、技能名或招募条件（如 铁枪 / 3000G / 外传 / 自动）…">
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
