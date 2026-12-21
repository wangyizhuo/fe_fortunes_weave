/* 全支线任务规划视图（100% 数据驱动自 out/data/explore.json["sidequests"]） */
(function (root) {
  const U = root.FE.utils;
  const QL = root.FE.questsLogic;

  const FILTER_CHIPS = [
    { key: "all", label: "全部期限" },
    { key: "urgent", label: "🚨 9/19与10/4紧急" },
    { key: "same_chapter", label: "⚠️ 仅限当章" },
    { key: "zero_turn", label: "🏙 城内0回合/秒交" },
    { key: "ready_bag", label: "🎒 背包可秒交" },
  ];

  const STATUS_CHIPS = [
    { key: "all", label: "全部进度" },
    { key: "todo", label: "未完成" },
    { key: "done", label: "已完成" },
  ];

  function renderBadges(q) {
    const out = [];
    if (q.category) out.push(`<span class="cat-pill">${U.esc(q.category)}</span>`);
    if (q.missable) out.push(`<span class="q-badge danger">🚨 隐藏必做</span>`);
    if (q.sameChapterOnly) out.push(`<span class="q-badge warn">⚠️ 当章止</span>`);
    if (q.readyInBag) out.push(`<span class="q-badge ok">🎒 背包秒交</span>`);
    if (q.alreadyRecruited) out.push(`<span class="q-badge ok">✅ 已入队</span>`);
    else if (q.done) out.push(`<span class="q-badge ok">✅ 已完成</span>`);
    if (q.renownReq != null) {
      out.push(
        `<span class="q-badge ${q.renownMet !== false ? "ok" : "lock"}">${q.renownMet !== false ? "" : "🔒 "}名声Lv${U.esc(String(q.renownReq))}</span>`
      );
    }
    if (Number(q.cycle || 0) > 0) {
      out.push(`<span class="q-badge muted">仅第${U.esc(String(q.cycle))}线起</span>`);
    }
    if (q.recLv) {
      out.push(`<span class="q-badge muted">推荐Lv${U.esc(String(q.recLv))}</span>`);
    }
    if (q.mutex) {
      out.push(`<span class="q-badge warn">互斥</span>`);
    }
    return out.join("");
  }

  function renderQuestRow(q, done, state, plReg) {
    const PL = root.FE.placeLinksLogic;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "explore" }) : U.esc(txt));
    const PM = root.FE && root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = PM && typeof PM.renderCommentBtn === "function"
      ? PM.renderCommentBtn(state, `quest:${q.id}`, `支线：${q.name}`, { compact: true })
      : "";

    const acceptText = q.acceptAt || "—";
    const showNpcLine = q.npc && !acceptText.includes(q.npc);

    const destPlace = PL && plReg ? PL.resolvePlace(plReg, q.dest || "") : null;
    const thumbTarget = destPlace || (
      Number.isFinite(Number(q.destX)) && Number.isFinite(Number(q.destY))
        ? {
            name: q.dest || q.name,
            x: Number(q.destX),
            y: Number(q.destY),
            feMapUrl: q.destUrl || "",
            exploreSpotId: q.exploreSpotId || "",
            chapterNodeId: "",
            kind: "支线地",
            region: "",
            nearestStation: "",
          }
        : null
    );
    const destThumbHtml = PL && thumbTarget
      ? PL.renderLocalThumbButton(plReg, thumbTarget, { width: 58, height: 40, scope: "explore", className: "q-dest-thumb" })
      : "";

    const destLinks = [];
    if (q.destUrl) {
      destLinks.push(`<a class="q-mini-link" href="${U.esc(q.destUrl)}" target="_blank" rel="noopener">fireemblem.top ↗</a>`);
    }
    if (q.exploreSpotId) {
      destLinks.push(`<button type="button" class="q-mini-btn" data-q-jump-spot="${U.esc(q.exploreSpotId)}">📍 本站地图</button>`);
    } else if (thumbTarget) {
      destLinks.push(`<button type="button" class="q-mini-btn" data-pl-jump="explore" data-pl-name="${U.esc(thumbTarget.name)}" data-pl-x="${U.esc(String(thumbTarget.x))}" data-pl-y="${U.esc(String(thumbTarget.y))}" data-pl-node="${U.esc(thumbTarget.chapterNodeId || "")}" data-pl-spot="${U.esc(thumbTarget.exploreSpotId || "")}" data-pl-fe="${U.esc(thumbTarget.feMapUrl || q.destUrl || "")}">📍 本站地图</button>`);
    }

    const ic = q.inventoryCheck;
    const invHtml = ic
      ? `<div class="q-inv-pill ${ic.ready ? "ok" : "lack"}">🎒 背包 ${U.esc(ic.item)}：<b>${U.esc(String(ic.have))}/${U.esc(String(ic.need))}</b>（${ic.ready ? "已够" : "还差"}）</div>`
      : "";

    const rewardsHtml = (q.rewards && q.rewards.length)
      ? `<div class="q-meta-line"><b>奖励：</b>${U.esc(q.rewards.join("、"))}</div>`
      : "";
    const prereqsHtml = (q.prereqs && q.prereqs.length)
      ? `<div class="q-meta-line"><b>前置：</b>${lp(q.prereqs.join("；"))}</div>`
      : "";
    const mutexHtml = q.mutex
      ? `<div class="q-meta-line q-warn-txt"><b>互斥：</b>${lp(q.mutex)}</div>`
      : "";
    const noteHtml = q.note
      ? `<div class="q-meta-line q-note-txt">${lp(q.note)}</div>`
      : "";

    const spanText = QL.formatQuestSpan(q);
    const spanTone = q.sameChapterOnly
      ? "warn"
      : (q.group === "urgent_919" ? "danger" : (q.group === "urgent_1004" ? "warn" : "ok"));
    const spanFlag = q.sameChapterOnly ? "仅限当章" : "跨章保留";

    const turnsMain = q.readyInBag
      ? `<b>0 回合</b><div class="hint">背包已有，城内直交（原估 ${U.esc(q.turnsText || "")}）</div>`
      : `<b>${U.esc(q.turnsText || "—")}</b>${q.via ? `<div class="hint">${lp(q.via)}</div>` : ""}`;

    const rowCls = [
      "q-row",
      done ? "is-done" : "",
      q.missable && !done ? "is-missable" : "",
      q.readyInBag && !done ? "is-ready" : "",
    ].filter(Boolean).join(" ");

    return `<tr class="${rowCls}" data-q-id="${U.esc(q.id)}">
      <td class="q-td-chk" data-lbl="完成">
        <label class="q-chk-lbl">
          <input type="checkbox" data-q-done="${U.esc(q.id)}" data-q-default="${(q.done || q.alreadyRecruited) ? "1" : "0"}"${done ? " checked" : ""} aria-label="标记 ${U.esc(q.name)} 已完成">
          <span class="q-chk-mob">已完成</span>
        </label>
      </td>
      <td class="q-td-name" data-lbl="支线任务">
        <div class="q-name-top">
          <b class="q-name">${U.esc(q.name)}</b>
          ${cmtBtn}
        </div>
        <div class="q-badges">${renderBadges(q)}</div>
      </td>
      <td class="q-td-acc" data-lbl="接取地点">
        <div>${lp(acceptText)}</div>
        ${showNpcLine ? `<div class="hint">NPC：${U.esc(q.npc)}</div>` : ""}
      </td>
      <td class="q-td-dest" data-lbl="完成地点">
        <div class="q-dest-wrap">
          ${destThumbHtml}
          <div class="q-dest-info">
            <div class="q-dest-name"><b>${U.esc(q.dest || "—")}</b></div>
            ${destLinks.length ? `<div class="q-dest-acts">${destLinks.join("")}</div>` : ""}
            ${q.destNote ? `<div class="hint">${lp(q.destNote)}</div>` : ""}
          </div>
        </div>
      </td>
      <td class="q-td-cond" data-lbl="条件与奖励">
        <div class="q-cond-main">${lp(q.cond || "—")}</div>
        ${invHtml}
        ${rewardsHtml}
        ${prereqsHtml}
        ${mutexHtml}
        ${noteHtml}
      </td>
      <td class="q-td-span" data-lbl="跨章期限">
        <div class="q-span-txt">${U.esc(spanText)}</div>
        <span class="q-badge ${spanTone}">${spanFlag}</span>
      </td>
      <td class="q-td-turn" data-lbl="估算回合">
        ${turnsMain}
      </td>
    </tr>`;
  }

  function renderQuestsView(exploreData, state) {
    const sq = exploreData && exploreData.sidequests;
    if (!sq || !Array.isArray(sq.quests)) {
      return `<section class="card"><div class="sec"><p class="txt">暂未生成全支线任务数据，请运行 <code>python3 build_site.py --only explore</code> 构建。</p></div></section>`;
    }

    const PL = root.FE.placeLinksLogic;
    const plReg = PL ? PL.buildPlaceRegistry(exploreData, sq.currentRoute || "dietrich") : null;
    const lp = txt => (PL && plReg ? PL.linkifyPlacesInText(plReg, txt, { scope: "explore" }) : U.esc(txt));

    const st = state || {};
    const doneMap = st.questDone || {};
    const allQuests = sq.quests;
    const mech = sq.mechanics || {};
    const sum = QL.summarizeSidequests(allQuests, doneMap);
    const scopeCounts = QL.countByScope(allQuests);

    const curScope = st.questScope || "active";
    const curFilter = st.questFilter || "all";
    const curStatus = st.questStatus || "all";
    const curQuery = st.questQuery || "";

    const filtered = QL.filterSidequests(
      allQuests,
      { scope: curScope, filter: curFilter, status: curStatus, query: curQuery },
      doneMap
    );
    const groups = QL.groupSidequests(filtered);

    const hasNonDefaultFilter =
      curScope !== "active" || curFilter !== "all" || curStatus !== "all" || Boolean(curQuery.trim());

    const turnRulesHtml = (mech.turnRules || []).map(r =>
      `<div class="q-rule-item"><b>${U.esc(r.title)}</b><p>${lp(r.detail)}</p></div>`
    ).join("");

    const scopeBtns = QL.QUEST_SCOPES.map(sc =>
      `<button type="button" class="pill${curScope === sc.key ? " on" : ""}" data-q-scope="${U.esc(sc.key)}">${U.esc(sc.label)} <span class="q-pill-cnt">${scopeCounts[sc.key] || 0}</span></button>`
    ).join("");

    const filterBtns = FILTER_CHIPS.map(f =>
      `<button type="button" class="pill${curFilter === f.key ? " on" : ""}" data-q-filter="${U.esc(f.key)}">${U.esc(f.label)}</button>`
    ).join("");

    const statusBtns = STATUS_CHIPS.map(s =>
      `<button type="button" class="pill${curStatus === s.key ? " on" : ""}" data-q-status="${U.esc(s.key)}">${U.esc(s.label)}</button>`
    ).join("");

    const groupsHtml = groups.length
      ? groups.map(g => {
          const gDone = g.items.filter(q => QL.isQuestDone(q, doneMap)).length;
          const rowsHtml = g.items.map(q => renderQuestRow(q, QL.isQuestDone(q, doneMap), st, plReg)).join("");
          return `<section class="card q-grp-card tone-${U.esc(g.tone || "info")}" id="sec-qgrp-${U.esc(g.key)}">
            <div class="ch"><div class="ct">
              <h3>${U.esc(g.title)}</h3>
              <span class="r">
                <span class="q-grp-cnt">已完成 ${gDone} / ${g.items.length}</span>
              </span>
            </div>
            ${g.subtitle ? `<p class="q-grp-sub">${lp(g.subtitle)}</p>` : ""}
            </div>
            <div class="sec q-tbl-sec">
              <div class="q-tbl-wrap">
                <table class="q-tbl">
                  <thead>
                    <tr>
                      <th class="q-th-chk">完成</th>
                      <th class="q-th-name">支线任务</th>
                      <th class="q-th-acc">接取地点</th>
                      <th class="q-th-dest">完成地点</th>
                      <th class="q-th-cond">条件与奖励</th>
                      <th class="q-th-span">跨章期限</th>
                      <th class="q-th-turn">估算回合</th>
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              </div>
            </div>
          </section>`;
        }).join("")
      : `<section class="card"><div class="sec q-empty">
          <p>当前筛选条件下没有匹配的第 1 线支线任务（第 1 线 + 救世篇共收录 ${sum.total} 个支线；${sum.hiddenCycle23Count || 0} 个仅第 2/3 线起追加支线已自动隐藏）。</p>
          <button type="button" class="btn pri" data-q-clear>重置全部筛选</button>
        </div></section>`;

    const hiddenMultiRouteCard = sum.hiddenCycle23Count > 0
      ? `<div class="q-other-card">
          <div class="q-other-hd"><b>仅第 2/3 线起追加支线（1 线已隐藏）</b><span class="cat-pill">${U.esc(String(sum.hiddenCycle23Count))} 个</span></div>
          <p>须先通完至少 1 条主角线第 1 部后才会刷出（含旅舍「鱼酱、鱼酱、鱼酱！」、曼达朗商会「幻之虫珍珠 1～3」等），第 1 条主角线不会出现，已从上方列表与统计中全部移除。</p>
        </div>`
      : "";

    const otherRoutesHtml = ((sq.otherRoutes || []).length || hiddenMultiRouteCard)
      ? `<section class="card" id="sec-quests-other-routes">
          <div class="ch"><div class="ct">
            <h3>🌐 其他三条主角线与多周目参考（不出现在当前第 1 线）</h3>
            <span class="r">
              ${sq.sourceUrl ? `<a class="btn ghost" href="${U.esc(sq.sourceUrl)}" target="_blank" rel="noopener">完整全线支线库 ↗</a>` : ""}
            </span>
          </div></div>
          <div class="sec">
            <div class="q-other-grid">
              ${hiddenMultiRouteCard}
              ${(sq.otherRoutes || []).map(r => `<div class="q-other-card">
                <div class="q-other-hd"><b>${U.esc(r.route)}</b><span class="cat-pill">${U.esc(String(r.count))} 个</span></div>
                <p>${lp(r.summary)}</p>
              </div>`).join("")}
            </div>
            ${sq.sourceNote ? `<p class="hint" style="margin-top:10px">ℹ️ ${U.esc(sq.sourceNote)}</p>` : ""}
          </div>
        </section>`
      : "";

    return `
      <section class="card q-hero" id="sec-quests-hero">
        <div class="ch"><div class="ct">
          <h2>📜 全支线任务一览与回合期限规划（${U.esc(sq.currentRouteName || "迪托利希篇")} · 第 ${U.esc(String(sq.currentChapter || 9))} 章 · 名声 Lv${U.esc(String(sq.currentRenown ?? "?"))}）</h2>
          <span class="r">
            <a class="btn ghost" href="#chapter">📌 第 ${U.esc(String(sq.currentChapter || 9))} 章路线与外传日历</a>
            ${sq.dagsionMapUrl ? `<a class="btn ghost" href="${U.esc(sq.dagsionMapUrl)}" target="_blank" rel="noopener">帝都大地图 ↗</a>` : ""}
            ${sq.sourceUrl ? `<a class="btn ghost" href="${U.esc(sq.sourceUrl)}" target="_blank" rel="noopener">解包数据库 ↗</a>` : ""}
          </span>
        </div></div>
        <div class="sec">
          <div class="q-answer-box">
            <div class="q-answer-hd">❓ 每个支线任务都只需要当章回合吗？ <span class="q-badge ok">✅ 不需要！第 1 线 ${sum.crossChapterP1}/${sum.p1Total} 支持跨章保留</span></div>
            <p>${lp(mech.crossChapterAnswer || "")}</p>
            ${mech.realTightWindows ? `<p class="q-answer-warn">⚠️ ${lp(mech.realTightWindows)}</p>` : ""}
          </div>

          <div class="chp-kpi-row">
            <div class="chp-kpi">
              <span>迪线 1 线可跨章比例</span>
              <b>${sum.crossChapterP1} / ${sum.p1Total}</b>
              <small>仅 ${sum.sameChapterP1} 个限当章（已隐 ${sum.hiddenCycle23Count || 0} 个多线项）</small>
            </div>
            <div class="chp-kpi">
              <span>🚨 9/19 即将过期</span>
              <b>${sum.urgent919Todo} / ${sum.urgent919Total}</b>
              <small>待清 / Ch6～8 遗留</small>
            </div>
            <div class="chp-kpi">
              <span>⏰ 10/4 截止</span>
              <b>${sum.urgent1004Todo} / ${sum.urgent1004Total}</b>
              <small>含亡妹的饰品</small>
            </div>
            <div class="chp-kpi">
              <span>🎒 背包可秒交</span>
              <b>${sum.readyInBagTodo} 项</b>
              <small>帝都 0 回合领奖</small>
            </div>
            <div class="chp-kpi">
              <span>1 线全库进度</span>
              <b>${sum.doneCount} / ${sum.total}</b>
              <small>含救世篇 · 本地离线保存</small>
            </div>
          </div>

          <details class="q-rules-fold"${st.questShowRules ? " open" : ""}>
            <summary data-q-rules-sum>⏱ 展开查看：回合消耗换算规则 · 第 9 章省回合打包路线 · 多线继承与补做机制</summary>
            <div class="q-rules-body">
              <div class="q-rules-grid">${turnRulesHtml}</div>
              ${mech.ch9BatchTip ? `<div class="q-tip-box"><b>🚀 第 9 章省回合打包建议：</b>${lp(mech.ch9BatchTip)}</div>` : ""}
              ${mech.multiRouteNote ? `<p class="hint" style="margin:8px 0 0">🔁 ${lp(mech.multiRouteNote)}</p>` : ""}
            </div>
          </details>
        </div>
      </section>

      <section class="card q-filter-card" id="sec-quests-filter">
        <div class="sec">
          <div class="sk-filter-row">
            <span class="sk-flbl">任务范围</span>
            <div class="pills">${scopeBtns}</div>
          </div>
          <div class="sk-filter-row">
            <span class="sk-flbl">期限/省回合</span>
            <div class="pills">${filterBtns}</div>
          </div>
          <div class="sk-filter-row">
            <span class="sk-flbl">完成状态</span>
            <div class="pills">${statusBtns}</div>
          </div>
          <div class="toolbar q-search-bar">
            <input type="search" id="questQuery" data-q-q value="${U.esc(curQuery)}" placeholder="搜支线名、接取/完成地点、NPC、战技、材料或奖励（如 亡妹、拉朗、必杀碎、芙托娜）…">
            <span class="hint q-count-txt">显示 <b>${filtered.length}</b> / ${sum.total} 条（1 线 + 救世篇）</span>
            ${hasNonDefaultFilter ? `<button type="button" class="btn ghost" data-q-clear>重置筛选</button>` : ""}
          </div>
        </div>
      </section>

      ${groupsHtml}
      ${otherRoutesHtml}
    `;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderQuestsView = renderQuestsView;
})(window);
