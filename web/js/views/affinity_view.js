/* 模块 1：友好度培养视图（四大主角、待挖角角色声望/友好度总览与迪线满足标记、吃饭 perfect 组合） */
(function (root) {
  const U = root.FE.utils;
  const AL = root.FE.affinityLogic;
  const LL = root.FE.linksLogic;

  function renderAffinityView(data, state, ctx) {
    const D = data || {
      lords: [], roster: [], dishes: [], weights: [], goals: [],
      maxed: [], absent: [], pairsDone: [], currentRenown: null,
    };
    const reg = (ctx && ctx.registry) || null;
    const chLink = (n, useShort, bilingual = false) =>
      LL.renderEntityLink(reg, "char", n, useShort ? { label: U.shortName(n), bilingual } : { bilingual });

    const active = AL.selectLordRoute(D, state.affinityLord);
    const activeLord = active.lord || D.lord || "迪托利希";
    const isSaveLord = active.isCurrentSave;
    const lordShort = U.shortName(activeLord);
    const hatedSet = new Set(active.hatedDishes || []);

    const summary = AL.summarizeAffinity(active);
    const rosterSum = AL.summarizeRoster(active.roster);
    const rFilter = state.affinityRosterFilter || "important";
    const filteredRoster = AL.filterRoster(active.roster, rFilter, state.affinityQuery);
    const filteredDishes = AL.filterDishes(active, state.affinityQuery, state.affinityOnlyPerfect);
    const matrix = AL.buildTargetDishMatrix(active);
    const lv2 = AL.listSupportTwoTargets(active);

    const ctierBadge = x => x.strengthTier
      ? ` <span class="ctier ctier-${U.esc(x.strengthTier)}" title="综合强度 ${U.esc(x.strengthTier)}（憨色 ${U.esc(x.pserTier || "")}）${x.role ? " · " + U.esc(x.role) : ""}">${U.esc(x.strengthTier)}</span>`
      : "";

    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = (tid, lbl) => PM ? PM.renderCommentBtn(state, tid, lbl, { compact: true }) : "";

    // 0) 四大主角路线切换栏
    const lordTabsHtml = (D.lords || []).length ? `<div class="filterbar" role="region" aria-label="切换主角吃饭路线">
      <b style="font-size:13.5px;white-space:nowrap">选择主角路线：</b>
      <div class="fchips">${D.lords.map(l => {
        const isSel = l.name === activeLord;
        const pfTxt = l.routePerfectCount != null ? ` · ${l.routePerfectCount}/12 perfect` : "";
        const tagTxt = l.isCurrent ? "（当前存档）" : "";
        return `<button type="button" class="fchip" data-aff-lord="${U.esc(l.name)}" aria-pressed="${isSel}">${l.isCurrent ? "★ " : ""}${U.esc(l.name)}${tagTxt}<small style="opacity:.85">${U.esc(pfTxt)}</small></button>`;
      }).join("")}</div>
    </div>` : "";

    // 1) 四大主角（领主）卡片（点击「查看本线规划」或卡片按钮均可切换）
    const lordsHtml = (D.lords || []).length ? `<section class="alerts" data-cmt-target="affinity:lords" data-cmt-label="友好度 · 四大主角">
      <div class="ct" style="align-items:center"><h2>主角 / 领主（4 位 · 当前查看：${chLink(activeLord)}${active.currentRenown != null ? ` · 当前声望 Lv${active.currentRenown}` : isSaveLord ? "" : " · 全路线模拟"}）</h2><span class="r">${cmtBtn("affinity:lords", "友好度 · 四大主角")}</span></div>
      <div class="grid">${D.lords.map(l => {
        const isSel = l.name === activeLord;
        const rp = (D.routePlans && D.routePlans[l.name]) || null;
        const tCnt = rp && rp.summary ? rp.summary.targetCount : (l.activeTargets || []).length;
        const pfCnt = rp && rp.summary ? rp.summary.perfectCount : null;
        return `<article class="card${isSel ? " ent-focused" : ""}" data-aff-lord-card="${U.esc(l.name)}" data-cmt-target="affinity:lord:${U.esc(l.name)}" data-cmt-label="友好度 · ${U.esc(l.name)}">
        <div class="ch"><div class="ct">
          <h3>${chLink(l.name, false, true)}</h3>${ctierBadge(l)}
          ${isSel ? `<span class="tag ok">正在查看本线</span>` : `<button type="button" class="btn ghost" data-aff-lord="${U.esc(l.name)}" style="font-size:12px;padding:1px 8px">切换至本线吃饭</button>`}
          ${l.isCurrent && !isSel ? `<span class="cat-pill">当前存档</span>` : ""}
          <span class="r">本线待刷 ${tCnt} 人${pfCnt != null ? ` · ${pfCnt}/12 perfect` : ""} ${cmtBtn(`affinity:lord:${l.name}`, `友好度 · ${l.name}`)}</span>
        </div></div>
        <div class="sec">
          ${(l.favoriteDishes || []).length
            ? `<p class="txt"><span class="lab">最爱的菜</span>${U.esc(l.favoriteDishes.join("、"))}</p>`
            : `<p class="txt"><span class="lab">喜欢的菜</span>${U.esc((l.likedDishes || []).join("、") || "—")}</p>`}
          ${(l.hatedDishes || []).length ? `<p class="hint" style="margin:0">讨厌：${U.esc(l.hatedDishes.join("、"))}</p>` : ""}
          ${(l.activeTargets || []).length ? `<p class="hint" style="margin:0">当前存档同步刷支援：<b>${LL.linkifyList(reg, "char", l.activeTargets, "、")}</b></p>` : ""}
          ${(l.doneTargets || []).length ? `<p class="hint" style="margin:0"><span class="ok">✓ 已达标画勾（${l.doneTargets.length} 人）</span>：${LL.linkifyList(reg, "char", l.doneTargets, "、")}</p>` : ""}
        </div>
      </article>`;
      }).join("")}</div>
    </section>` : "";

    // 2) 主角与待挖角角色总览（随所选主角路线联动切换）
    const filterTabs = [
      ["important", isSaveLord ? `迪线必招/可选（${rosterSum.importantTotal}）` : `${lordShort}线易/中招募与剧情（${rosterSum.importantTotal}）`],
      ["met", `✓ ${lordShort}线友好度已满足（${rosterSum.dietMet}）`],
      ["todo", `${lordShort}线待刷友好度（${rosterSum.dietTodo}）`],
      ["recruited", isSaveLord ? `已入队（${rosterSum.recruited}）` : `剧情自动加入（${rosterSum.recruited}）`],
      ["other", isSaveLord ? `别线更易（${rosterSum.otherRoute}）` : `难/极难招募（${rosterSum.otherRoute}）`],
      ["all", `全部可招角色（${rosterSum.total}）`],
    ].map(([k, label]) =>
      `<button type="button" class="fchip" data-aff-rf="${k}" aria-pressed="${rFilter === k}">${U.esc(label)}</button>`
    ).join("");

    const statusBadge = x => {
      if (x.statusKey === "recruited") return `<span class="rec r3">✓ ${U.esc(x.dietAffinityReason || "已入队")}</span>`;
      if (x.statusKey === "met") return `<span class="rec r1">✓ ${U.esc(x.dietAffinityReason)}</span>`;
      if (x.statusKey === "todo") return `<span class="rec r2">${U.esc(x.dietAffinityReason)}</span>`;
      if (x.statusKey === "part2") return `<span class="rec r3">第二部</span>`;
      return `<span class="hint">${U.esc(x.dietAffinityReason)}</span>`;
    };

    const renownCell = x => {
      if (x.dietRenown == null) return "—";
      if (x.recruited) return `Lv${x.dietRenown}`;
      if (x.renownMet === true) return `<span class="ok">Lv${x.dietRenown} ✓</span>`;
      if (active.currentRenown != null) return `Lv${x.dietRenown} <small class="hint">(差${x.dietRenown - active.currentRenown})</small>`;
      return `Lv${x.dietRenown}`;
    };

    const supportCell = x => {
      const hasCur = x.currentSupport != null;
      if (x.dietSupport == null) return hasCur ? `<span class="hint">现 Lv${x.currentSupport}</span>` : "—";
      if (x.dietAffinityMet) {
        return `<span class="ok">✓ 支援 ${x.dietSupport}${hasCur ? ` <small>(现 Lv${x.currentSupport})</small>` : ""}</span>`;
      }
      if (hasCur) {
        const gap = Math.max(0, x.dietSupport - x.currentSupport);
        return `支援 ${x.dietSupport} <small class="hint">(现 Lv${x.currentSupport}${gap > 0 ? ` · 差${gap}` : ""})</small>`;
      }
      return `支援 ${x.dietSupport}`;
    };

    const rosterRows = filteredRoster.map(x => `<tr class="${x.statusKey === "met" ? "cur" : ""}" data-cmt-target="affinity:char:${U.esc(activeLord)}:${U.esc(x.name)}" data-cmt-label="友好度 · ${U.esc(activeLord)}线 · ${U.esc(x.name)}">
      <td>${x.statusKey === "met" || x.statusKey === "recruited" ? `<span class="ok" aria-label="已达标">✓ </span>` : ""}<b>${chLink(x.name, false, true)}</b>${ctierBadge(x)}${x.isLord ? ` <span class="cat-pill">主角</span>` : ""}</td>
      <td><span class="cat-pill">${U.esc(x.dietTier || "—")}</span></td>
      <td class="n">${renownCell(x)}</td>
      <td class="n">${supportCell(x)}</td>
      <td>${statusBadge(x)}${(x.otherLords || []).map(o => `<br><small class="${o.met ? "ok" : "hint"}">${o.met ? "✓ " : ""}${U.esc(o.label)}</small>`).join("")}</td>
      <td class="note">${U.esc(x.condition || "—")}${x.chapter ? ` <small>（约第 ${U.esc(x.chapter)} 章）</small>` : ""}</td>
      <td class="note">${U.esc(x.easiestRoute || "—")}${x.secondRoute ? `<br><small>次易：${U.esc(x.secondRoute)}</small>` : ""}</td>
      <td class="note">${U.esc((x.favoriteDishes || []).join("、") || "—")}</td>
    </tr>`).join("");

    const snapInfo = active.supportSnapshot && active.supportSnapshot.date
      ? ` · 支援快照 ${U.esc(active.supportSnapshot.date)}`
      : "";

    const rosterHtml = `<section class="alerts" data-cmt-target="affinity:roster:${U.esc(activeLord)}" data-cmt-label="友好度 · ${U.esc(activeLord)}线待挖角名册">
      <div class="ct" style="align-items:center"><h2>主角与待挖角角色（${U.esc(activeLord)}线声望 &amp; 友好度要求${active.currentRenown != null ? ` · 当前声望 Lv${active.currentRenown}` : ""}${snapInfo}）</h2><span class="r">${cmtBtn(`affinity:roster:${activeLord}`, `友好度 · ${activeLord}线待挖角名册`)}</span></div>
      <div class="lvsum" style="margin:4px 0 6px">
        <div class="hi"><small>✓ ${U.esc(lordShort)}线友好度已满足（待招）</small><b>${rosterSum.dietMet} 人</b></div>
        <div><small>${U.esc(lordShort)}线待刷友好度</small><b>${rosterSum.dietTodo} 人</b></div>
        <div><small>${isSaveLord ? "已入队" : "剧情自动加入"}</small><b>${rosterSum.recruited} 人</b></div>
        <div><small>${U.esc(lordShort)}线可招全表</small><b>${rosterSum.total} 人</b></div>
      </div>
      <div class="subtabs">${filterTabs}</div>
      <div class="scroll"><table>
        <tr><th>角色</th><th>${U.esc(lordShort)}线分类</th><th class="n">${U.esc(lordShort)}线声望</th><th class="n">友好度进度 / 要求</th><th>${U.esc(lordShort)}线友好度状态</th><th>招募条件</th><th>最易 / 次易路线</th><th>最爱的菜</th></tr>
        ${rosterRows || `<tr><td colspan="8" class="note">当前筛选条件下没有匹配的角色</td></tr>`}
      </table></div>
    </section>`;

    // 3) 吃饭三人一桌组合 + 目标反查（随所选主角路线切换）
    const spk = t => (t.sparkle || []).join("+");
    const who = t => (t.who || []).map(n => chLink(n, true)).join(" + ");
    const tag = t => t.perfect ? `<span class="tag ok">perfect</span>` : `<span class="tag warn">非 perfect</span>`;
    const why = t => (t.pairs || []).map(([a, b]) => `${chLink(a, true)}–${chLink(b, true)}`).join("、")
      + (t.filler && t.filler.length ? `（${t.filler.map(n => chLink(n, true)).join("、")} 凑数）` : "");

    const rows = filteredDishes.map(r => r.options.map((t, k) =>
      `<tr data-cmt-target="affinity:dish:${U.esc(activeLord)}:${U.esc(r.dish)}" data-cmt-label="吃饭 · ${U.esc(activeLord)}线 · ${U.esc(r.dish)}">${k ? "" : `<td rowspan="${r.options.length}"><b>${U.esc(r.dish)}</b>${r.perfect ? "" : `<br><small class="note">没有 perfect，下面是备选</small>`}</td>`}
      <td>${k ? "" : "<b>"}${who(t)}${k ? "" : "</b>"}</td><td>${tag(t)}</td><td class="n">${spk(t)}</td><td class="n">${t.score}</td><td class="note">${why(t)}</td></tr>`
    ).join("") || `<tr><td><b>${U.esc(r.dish)}</b></td><td colspan="5" class="note">${hatedSet.has(r.dish) ? `${U.esc(activeLord)}讨厌这道菜（好感 0），本线不建议点此菜` : "没有能用的组合"}</td></tr>`).join("");

    const tgtRows = matrix.map(x => {
      const supLabel = x.support === 2
        ? `<span class="tag ok">支援 2</span>`
        : (x.support == null ? "—" : "支援 " + x.support);
      const curLabel = x.currentSupport != null
        ? ` <small class="hint">(现 Lv${x.currentSupport})</small>`
        : "";
      return `<tr><td>${chLink(x.lord, true)}–${chLink(x.target, true)}</td><td class="n">${x.score}</td>
      <td class="n">${supLabel}${curLabel}</td>
      <td class="note">${x.perfectDishes.length ? U.esc(x.perfectDishes.join("、")) : "—"}</td>
      <td class="note">${x.fallbackDishes.length ? U.esc(x.fallbackDishes.join("、")) : "—"}</td></tr>`;
    }).join("");

    const notes = [
      isSaveLord
        ? "名册来源：Google Sheet「Recruit - Diet」（meals/diet_tab.json）与当前存档进度 meals/meal_config.json（recruited、maxed、pairs_done）。"
        : `名册来源：Google Sheet「万紫千红 四线招募表」（meals/four_routes_recruit.json）+ 12 道料理喜好表（meals/diet_tab.json），按 ${activeLord}线专属权重实时生成。`,
      ...(active.supportSnapshot && active.supportSnapshot.source ? [`实测支援快照：${U.esc(active.supportSnapshot.source)}。`] : []),
      "规则：闪光 最爱 2、喜欢 1、普通 0；三人是 1+1+1 或 2+2+0 才算 perfect。讨厌这道菜的人不上桌。2+1+0 还没确认，只当备选。",
      "只有领主和还要挖的目标上桌，每个座位都要涨有用的支援；剧情自动加入或已入队的人不上桌（吃饭是为了挖角）。",
      ...(active.goals || []).map(g => "分数：" + U.esc(g)),
      "支援 1 就能招的人不列进吃饭组合（不用吃饭）。每桌所选主角排第一。",
      ...((active.pairsDone || []).length ? [`✓ 支援已经够了、不再刷：${active.pairsDone.map(([a, b]) => chLink(a, true) + "–" + chLink(b, true)).join("、")}。`] : []),
      ...([...(active.maxed || []), ...(active.absent || [])].length ? [`不上桌：${[...(active.maxed || []).map(n => chLink(n) + "（好感满了）"), ...(active.absent || []).map(n => chLink(n) + "（不在）")].join("、")}。`] : []),
    ];

    return `<p class="lede">友好度培养模块：支持在 <b>迪托利希 / 蕾达 / 凯伊 / 赛奥朵拉</b> 四大主角路线间自由切换，实时查看对应主角的待挖角名册、12 道菜三人 perfect 吃饭组合与从目标查菜矩阵。点击任意角色名均可跳转 <a href="#chars" class="ent-link">角色图鉴</a>。</p>
      ${lordTabsHtml}
      <div class="filterbar">
        <input type="search" id="affQuery" data-aff-q placeholder="搜角色、菜名或条件，比如 杰斯塔、哥莱亚斯、蕾达、糖浆炖梨" value="${U.esc(state.affinityQuery || "")}" aria-label="筛选角色或菜品">
        <label class="showdone" style="margin:0"><input type="checkbox" data-aff-pf${state.affinityOnlyPerfect ? " checked" : ""}> 菜单只看能 perfect 的菜</label>
      </div>
      ${lordsHtml}
      ${rosterHtml}
      <section class="alerts" data-cmt-target="affinity:dishes:${U.esc(activeLord)}" data-cmt-label="友好度 · ${U.esc(activeLord)}线吃饭三人组合">
        <div class="ct" style="align-items:center"><h2>${U.esc(activeLord)}线 · 每道菜带谁（${summary.perfectCount}/${summary.totalDishes} 道能 perfect，当前显示 ${filteredDishes.length} 道）</h2><span class="r">${cmtBtn(`affinity:dishes:${activeLord}`, `友好度 · ${activeLord}线吃饭三人组合`)}</span></div>
        <div class="scroll"><table><tr><th>菜</th><th>三人</th><th></th><th class="n">闪光</th><th class="n">分</th><th>涨哪些支援</th></tr>${rows || `<tr><td colspan="6" class="note">没有匹配的菜品或角色</td></tr>`}</table></div>
      </section>
      ${lv2.length ? `<section class="alerts"><h2>${chLink(activeLord, true)}线还要招、支援 2 就能招（${lv2.length}）</h2><p class="txt">${lv2.map(x => chLink(x.target, true)).join("、")}</p></section>` : ""}
      <section class="alerts" data-cmt-target="affinity:targets:${U.esc(activeLord)}" data-cmt-label="友好度 · ${U.esc(activeLord)}线从目标查菜">
        <div class="ct" style="align-items:center"><h2>${U.esc(activeLord)}线 · 从目标查菜（共 ${matrix.length} 位待刷目标）</h2><span class="r">${cmtBtn(`affinity:targets:${activeLord}`, `友好度 · ${activeLord}线从目标查菜`)}</span></div>
        <div class="scroll"><table><tr><th>支援</th><th class="n">分</th><th class="n">招募要 / 当前</th><th>perfect 的菜</th><th>只有备选的菜</th></tr>${tgtRows}</table></div>
      </section>
      <details class="notes"><summary>说明（友好度培养规则与数据来源）</summary><ul>${notes.map(x => `<li>${x}</li>`).join("")}</ul></details>`;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderAffinityView = renderAffinityView;
})(window);
