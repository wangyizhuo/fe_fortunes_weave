/* 模块 3：路线规划视图（下一步 / 到目标级 / 回顾 / 到 Lv45 / 长线观星 / 职业选择 / 我的决定）
 * 说明区全部从 routeData.rulesMeta 动态渲染，不再硬编码会过时的规则文本。
 */
(function (root) {
  const U = root.FE.utils;
  const RL = root.FE.routeLogic;
  const CL = root.FE.commentsLogic;
  const LL = root.FE.linksLogic;
  const LONG_DEF = 5;
  const N_PTS = "<b>点数</b> = 不加权的加点总数；<b>加权分</b> = 每项加点 × 该角色的能力权重（权重在每张卡名字下面）。所有合计都同时给这两个数。";
  const notesBox = items => `<details class="notes"><summary>说明（规则和名词解释）</summary><ul>${items.map(x => `<li>${x}</li>`).join("")}</ul></details>`;
  const chip = g => `<span>${U.esc(g.includes("+") ? g : g + "+1")}</span>`;
  const vsTag = (sc, es) => {
    if (es == null) return "";
    const d = Math.round((sc - es) * 10) / 10;
    const k = d >= 2 ? "up" : d <= -2 ? "dn" : "eq";
    return `<span class="vs ${k}" title="平均运气这一级约 ${es} 分">${d >= 2 ? "好于平均" : d <= -2 ? "低于平均" : "平均"} ${U.sgn(d)}</span>`;
  };
  const dc = v => (v >= 3 ? "up" : v <= -3 ? "dn" : "eq");
  const cells = (g, mark) => g.map(v => `<td class="n ${mark && v > 0 ? "up" : ""} ${mark && v < 0 ? "dn" : ""}">${v === 0 && mark ? "" : (mark && v > 0 ? "+" + v : v)}</td>`).join("");

  const LAZY_BODIES = new Map();
  let lazySeq = 0;
  function resetLazyBodies() {
    LAZY_BODIES.clear();
    lazySeq = 0;
  }
  function lazySlot(fn) {
    const id = "lz" + (++lazySeq);
    LAZY_BODIES.set(id, fn);
    return `<div class="lazy-slot" data-lazy-id="${id}"></div>`;
  }
  function hydrateLazyIn(el) {
    if (!el || !el.querySelectorAll) return false;
    let hydrated = false;
    const slots = el.matches && el.matches("[data-lazy-id]")
      ? [el]
      : [...el.querySelectorAll(":scope > [data-lazy-id]")];
    for (const slot of slots) {
      const id = slot.dataset.lazyId;
      const fn = id && LAZY_BODIES.get(id);
      if (!fn) continue;
      LAZY_BODIES.delete(id);
      slot.outerHTML = fn();
      hydrated = true;
    }
    return hydrated;
  }

  function renderRouteView(view, D, state, ctx) {
    resetLazyBodies();
    const reg = (ctx && ctx.registry) || null;
    const chLink = (n, useShort) => LL.renderEntityLink(reg, "char", n, useShort ? { label: U.shortName(n) } : { bilingual: true });
    const clsLink = n => LL.renderEntityLink(reg, "class", n, { tierBadge: true });
    const clsList = (arr, sep = "、") => LL.linkifyList(reg, "class", arr, sep, () => ({ tierBadge: true }));
    const clsText = t => LL.linkifyClassText(reg, t, { tierBadge: true });

    const CH = (D && D.chars) || [];
    const ST = (D && D.stats) || U.DEFAULT_STATS;
    const SKILLS = (D && D.skills) || [];
    const DECISIONS = (D && D.decisions) || [];
    const OPTS = (D && D.options) || {};
    const REASONS = (D && D.reasons) || {};
    const RM = (D && D.rulesMeta) || {};
    const PROPOSALS = (D && D.routeProposals) || [];
    const prog = state.prog, info = state.info, focus = state.focus, longS = state.longS;
    const routePicks = state.routePicks || {};
    const planComments = state.planComments || [];
    const commentMode = state.commentMode !== false;
    const commentDraft = state.commentDraft || null;
    const editingId = state.editingCommentId || null;
    const cmtSum = CL.summarizeComments(planComments);
    const charByName = new Map(CH.map(c => [c.name, c]));
    const skillsCharByName = new Map((((ctx && ctx.skillsData && ctx.skillsData.characters) || [])).map(ch => [ch.name, ch]));
    const classesList = (ctx && ctx.classesData && ctx.classesData.classes) || [];
    const classTierMap = Object.fromEntries(classesList.map(cl => [cl.name, cl.tier]));

    const _walkCache = new Map();
    const walkOf = c => {
      let hit = _walkCache.get(c);
      if (!hit) {
        hit = RL.walk(c, prog, info);
        _walkCache.set(c, hit);
      }
      return hit;
    };
    const remainOf = (c, w) => RL.remain(c, w, ST);
    const verdictOf = (c, s) => RL.examVerdict(c, s, prog);
    const shotLabel = RM.shotKey ? `当前快照（${RM.shotKey}）` : "当前截图";

    const PM = root.FE.ui && root.FE.ui.planMode;
    const renderCommentBtn = (targetId, targetLabel, btnLabel) =>
      PM ? PM.renderCommentBtn(state, targetId, targetLabel, { text: btnLabel || "批注" }) : "";
    const renderCommentThread = (targetId, targetLabel) =>
      PM ? PM.renderCommentThread(state, targetId, targetLabel, view) : "";

    function renderSeedGroupsHtml(groups, summaryLabel) {
      if (!Array.isArray(groups) || !groups.length) return "";
      const buildRows = () => {
        const rows = groups.map((g, i) => {
          const statsStr = (g.stats || g.gains || []).join(" ") || "无";
          const pts = g.pts != null ? g.pts : (g.cnt != null ? g.cnt : 0);
          const w = g.w != null ? g.w : (g.score != null ? g.score : 0);
          return `<div><b>${i + 1}. ${U.PW(pts, w)}</b>（${U.esc(statsStr)}）：${clsList(g.classes || [], "、")}</div>`;
        }).join("");
        return `<div class="hint" style="font-size:11px;margin-top:2px;line-height:1.5">${rows}</div>`;
      };
      return `<details class="more" style="margin-top:3px"><summary style="font-size:11px">${U.esc(summaryLabel || `查看该乱数完整职业排列（${groups.length} 组）`)}</summary>${lazySlot(buildRows)}</details>`;
    }

    function renderLevelDiffBadge(levelDiff, endA, endB) {
      if (!levelDiff) return "";
      const lvSpan = endA != null && endB != null ? `（Lv${endA} vs Lv${endB}）` : "";
      return `<span class="tag warn" data-level-diff="${levelDiff}">⚠️ 等级差 ${U.sgn(levelDiff)} 级${U.esc(lvSpan)}</span>`;
    }

    function renderPromoFloorVsLevelHtml(pf, roll) {
      if (!pf) return "";
      const cands = pf.candidates || [];
      if (!cands.length) {
        if (roll != null && roll < 5) {
          return `<div class="hint" data-promo-floor-vs-level="zero">转职保底对比（判定值 ${U.esc(String(roll))}%）：当前裸属性已超全部可考初级/中级保底线（保底 +0，低于本步升级 ${pf.levelPts}点/${pf.levelW}分）</div>`;
        }
        return "";
      }
      const topHtml = cands.slice(0, 3).map(c_ => {
        const stTxt = U.esc((c_.floorStats || []).join(" "));
        const diffTxt = `${U.sgn(c_.diffW)}分`;
        const hiTag = c_.higherThanLevel ? ` <span class="tag ok">⚡高于升级</span>` : "";
        const passTxt = c_.canPass ? "可过" : (c_.pct != null ? `估${c_.pct}%` : "未达标");
        return `${clsLink(c_.cls)} 保底 <b>${stTxt}</b>（${c_.floorPts}点/${c_.floorW}分，vs升级 ${diffTxt}，${U.esc(passTxt)}）${hiTag}`;
      }).join("；");
      const moreTxt = cands.length > 3 ? ` 等 ${cands.length} 个` : "";
      const lead = pf.hasHigher ? `⚡ <b>转职保底 vs 升级</b>` : `转职保底 vs 升级`;
      return `<div class="hint" data-promo-floor-vs-level="${pf.hasHigher ? "higher" : "lower"}">${lead}（本步升级 ${pf.levelPts}点/${pf.levelW}分）：${topHtml}${moreTxt}</div>`;
    }

    function renderSeedDiffDetailHtml(det, fallbackList, compact, extraSeedsArg, opts) {
      const o = opts || {};
      const showBadge = o.showBadge !== false;
      const showHeadline = o.showHeadline !== false;
      const items = (extraSeedsArg && extraSeedsArg.length)
        ? extraSeedsArg
        : ((det && (det.extraSeeds || det.items)) || []);
      const lvDiff = det && det.levelDiff != null ? det.levelDiff : 0;
      if ((det && (items.length || det.headline)) || items.length) {
        const badge = showBadge && lvDiff !== 0 ? `${renderLevelDiffBadge(lvDiff, det && det.endA, det && det.endB)} ` : "";
        const hl = showHeadline && det && det.headline
          ? `<div class="hint" style="margin-top:3px">${badge}<b>${U.esc(det.headline)}</b></div>`
          : (badge ? `<div class="hint" style="margin-top:3px">${badge}</div>` : "");
        const itemHtml = items.map(it => {
          const pfHtml = it.promoFloorVsLevel && (it.promoFloorVsLevel.candidates || []).length
            ? renderPromoFloorVsLevelHtml(it.promoFloorVsLevel, it.roll)
            : "";
          return `<div style="margin-top:2px" data-extra-seed="${it.step}">• ${U.esc(it.line)}${pfHtml}${renderSeedGroupsHtml(it.groups, `第 ${it.step} 颗乱数（Lv${it.nonLevelLv} · ${it.roll}%）完整职业排列（${(it.groups || []).length} 组）`)}</div>`;
        }).join("");
        // 铁律 7：升级数不同（levelDiff !== 0）时，额外消耗乱数与对应能力值必须直接显式展示，严禁折起隐藏；仅完整职业排列可折叠。
        if (compact && lvDiff === 0) {
          return `${hl}${itemHtml ? `<details class="more" style="margin-top:3px"><summary style="font-size:11px">🎲 乱数置换详情与职业排列（${items.length} 处）</summary><div class="hint" style="font-size:11px;margin-top:2px">${itemHtml}</div></details>` : ""}`;
        }
        return `${hl}${itemHtml ? `<div class="hint" style="margin-top:3px">🎲 <b>${lvDiff !== 0 ? "未升级乱数及对应能力" : "乱数消耗差异"}（${items.length} 处）</b>：${itemHtml}</div>` : ""}`;
      }
      if (fallbackList && fallbackList.length) {
        return `<div class="hint" style="margin-top:3px">🎲 <b>乱数消耗差异（${fallbackList.length} 处）</b>：${fallbackList.map(x => U.esc(x)).join("；")}</div>`;
      }
      return "";
    }

    function fmtSeedBestInline(charName, seedBest, compact = false) {
      if (!seedBest || !seedBest.best) return "";
      const b = seedBest.best;
      const gainsTxt = U.esc((b.gains || []).join(" ") || "—");
      const unownedTitle = seedBest.hasHigherUnowned && seedBest.allBest
        ? ` title="全职业上限（含未考）：${U.esc(seedBest.allBest.classes.join("/"))} ${U.PW(seedBest.allBest.cnt, seedBest.allBest.score)}（${U.esc((seedBest.allBest.gains || []).join(" "))}）"`
        : "";
      const groupsFold = !compact && Array.isArray(seedBest.groups) && seedBest.groups.length > 1
        ? renderSeedGroupsHtml(seedBest.groups, `完整职业排列（${seedBest.groups.length} 组）`)
        : "";
      if (compact) {
        return `<span class="seed-best"${unownedTitle}>${clsList(b.classes, " / ")} <b>${U.PW(b.cnt, b.score)}</b><br><small class="hint">${gainsTxt}</small></span>`;
      }
      return `<span class="seed-best"${unownedTitle}>${clsList(b.classes, " / ")} <b>${U.PW(b.cnt, b.score)}</b>（${gainsTxt}）</span>${groupsFold}`;
    }

    function renderExamPassesBox(passSum, opts) {
      const o = opts || {};
      const title = o.title || "🎫 考试券总体需求统计";
      const targetId = o.targetId || "plan:exam-passes";
      const targetLabel = o.targetLabel || title;
      const hashNav = o.hashNav || "#plan";
      const showDoneCol = o.showDoneCol !== false;
      const showSeedBestCol = (passSum.entries || []).some(e => e.seedBest && e.seedBest.best);
      const hasInv = !!passSum.hasInventory;
      const tierPills = (passSum.tierList || []).map(tb => {
        if (hasInv) {
          const needTxt = tb.reserved > 0
            ? (tb.total > 0 ? `需 ${tb.total}+预留 ${tb.reserved}` : `预留 ${tb.reserved}`)
            : `需 ${tb.total}`;
          const gapHtml = tb.shortageWithReserved > 0
            ? `<small class="bad">缺 ${tb.shortageWithReserved}（${tb.buyGoldWithReserved.toLocaleString()}G）</small>`
            : tb.surplus > 0
              ? `<small class="ok">富余 ${tb.surplus}</small>`
              : `<small class="ok">已够</small>`;
          return `<div><small>${U.esc(tb.label)}（${tb.unitGold}G）</small><b>${needTxt} · 现有 ${tb.owned} ${gapHtml}</b></div>`;
        }
        return `<div><small>${U.esc(tb.label)}（${tb.unitGold}G）</small><b>${tb.total} 张${tb.done ? ` <small class="hint">剩 ${tb.remaining}</small>` : ""}</b></div>`;
      }).join("");
      const buyTile = hasInv
        ? `<div class="${passSum.totalShortageWithReserved > 0 ? "hi" : ""}"><small>扣除库存后还需补买</small><b>${
            passSum.totalShortageWithReserved > 0
              ? `<span class="bad">${passSum.totalShortageWithReserved} 张 · ${passSum.totalBuyGoldWithReserved.toLocaleString()}G</span>`
              : `<span class="ok">0 张（库存已够）</span>`
          }</b></div>`
        : `<div><small>手形总预算</small><b>${passSum.totalGold.toLocaleString()}G</b></div>`;
      const headSummary = hasInv
        ? `现有库存 <b>初 ${passSum.inventory["初级"]} / 中 ${passSum.inventory["中级"]} / 上 ${passSum.inventory["上级"]}</b> ｜ 需补买 <b>${passSum.totalShortageWithReserved}</b> 张（<b>${passSum.totalBuyGoldWithReserved.toLocaleString()}G</b>）`
        : `${(passSum.tierList || []).map(tb => `${tb.label} <b>${tb.total}</b> 张`).join(" + ")} · 预算 <b>${passSum.totalGold.toLocaleString()}G</b>`;
      const reservedNote = (passSum.reservedAdv || []).length
        ? `<p class="hint" style="margin:6px 0 0">🛑 <b>预留上级考试券（3000G）：</b>${passSum.reservedAdv.map(r => `${chLink(r.name, true)}（<b>Lv${r.lv} 后</b>，${U.esc(r.reason)}）`).join("、")}${hasInv ? `（现有上级库存 ${passSum.inventory["上级"]} 张，${passSum.byTier["上级"].shortageWithReserved > 0 ? `还缺 ${passSum.byTier["上级"].shortageWithReserved} 张` : "已备齐"}）` : ""}。</p>`
        : "";
      const rowsHtml = (passSum.entries || []).map(e => {
        const pCls = e.pTier === "P0" ? "r1" : e.pTier === "P1" ? "r2" : e.pTier === "P2" ? "r3" : "r4";
        const targetHtml = e.isSkip
          ? `<span class="hint">跳过消耗乱数（任意初级）</span>`
          : `<b>${clsLink(e.cls)}</b>${e.roll != null ? ` <small class="hint">判定 ${e.roll}%${e.pct != null ? ` / 估 ${e.pct}%` : ""}</small>` : ""}`;
        const seedBestCell = showSeedBestCol
          ? `<td>${e.seedBest ? fmtSeedBestInline(e.name, e.seedBest, true) : `<span class="hint">—</span>`}</td>`
          : "";
        const statusCell = showDoneCol
          ? `<td>${e.done ? `<span class="ok">✓ 已完成</span>` : `<span class="rec r2">待考</span>`}</td>`
          : "";
        return `<tr class="${e.done ? "vis" : ""}">
          <td class="n"><b>Lv${e.lv} 后</b></td>
          <td><a href="${hashNav}" data-go="${U.slug(e.char)}"><b>${U.esc(U.shortName(e.name))}</b></a> <span class="rec ${pCls}">${U.esc(e.pTier)}</span></td>
          <td><span class="cat-pill">${U.esc(e.passLabel)}</span></td>
          <td>${targetHtml}</td>
          ${seedBestCell}
          <td class="n">${e.gold.toLocaleString()}G</td>
          ${statusCell}
        </tr>`;
      }).join("");
      const charDigest = (passSum.entries || []).length > 6
        ? (passSum.byChar || []).map(cb => {
            const parts = cb.items.map(it => `Lv${it.lv}后·${it.isSkip ? "跳过(初级)" : `${it.cls}(${it.passTier})`}`).join("、");
            return `<span><b>${U.esc(U.shortName(cb.name))}</b>×${cb.total}（${U.esc(parts)}）</span>`;
          }).join(" ｜ ")
        : "";
      return `<section class="alerts" id="${U.esc(o.secId || "sec-exam-passes")}" data-cmt-target="${U.esc(targetId)}" data-cmt-label="${U.esc(targetLabel)}">
        <div class="pm-sec-head">
          <h2>${U.esc(title)}（${headSummary}）</h2>
          ${renderCommentBtn(targetId, targetLabel, "批注考试券")}
        </div>
        ${renderCommentThread(targetId, targetLabel)}
        <div class="lvsum" style="margin:6px 0 8px">
          ${tierPills}
          ${buyTile}
        </div>
        ${passSum.entries.length ? `<div class="scroll"><table class="ovt">
          <tr><th class="n">等级</th><th>角色</th><th>券种</th><th>职业 / 用途</th>${showSeedBestCol ? "<th>消耗乱数若升级（当前最佳）</th>" : ""}<th class="n">费用</th>${showDoneCol ? "<th>状态</th>" : ""}</tr>
          ${rowsHtml}
        </table></div>` : `<p class="txt">当前规划不需要额外考试券。</p>`}
        ${charDigest ? `<p class="hint" style="margin:6px 0 0;line-height:1.6"><b>按角色汇总：</b>${charDigest}</p>` : ""}
        ${reservedNote}
      </section>`;
    }

    function fmtExamRate(e, withLabel = false, showTrain = true) {
      if (!e || e.pct == null) return withLabel ? "成功率未知" : "估 —";
      const base = withLabel ? `估 <b>${e.pct}%</b>` : `估 <b>${e.pct}%</b>`;
      const trainedHigher = e.curPct != null && e.curPct < e.pct;
      const alreadyPass0 = trainedHigher && e.roll != null && Number(e.roll) < Number(e.curPct);
      const tr = (showTrain && e.train && e.train.length)
        ? (alreadyPass0 ? `，0训可过；满 ${e.pct}% 需练 ${U.esc(e.train.join("、"))}` : `，需练 ${U.esc(e.train.join("、"))}`)
        : (alreadyPass0 ? "，0训可过" : "");
      if (trainedHigher) {
        return `${base}<span class="changed">（当前不练 ${e.curPct}%${tr}）</span>`;
      }
      if (showTrain && e.train && e.train.length) {
        return `${base}<span class="hint">（未练；差 ${U.esc(e.train.join("、"))}）</span>`;
      }
      return base;
    }

    function renderCharSnapshotBox(c, w) {
      if (!c) return "";
      const ci = (w && w.ci) || { level: c.level, owned: c.owned || [], skills: c.skills || {} };
      const curLv = ci.level ?? c.level;
      const curCls = (w && w.cur) || c.curClass || "";
      const ownedList = ci.owned && ci.owned.length ? ci.owned : (c.owned || []);
      const skChar = skillsCharByName.get(c.name) || null;
      const goodSet = new Set((skChar && skChar.skillsGood) || []);
      const boostedSet = new Set(c.boosted || []);

      // 1) 特技（个人特技 + 等级特技 + 血印）
      const traitParts = [];
      if (skChar && skChar.personalSkill && skChar.personalSkill.name) {
        const ps = skChar.personalSkill;
        traitParts.push(`<span class="snap-trait"><b>个人特技</b>：${LL.renderEntityLink(reg, "skill", ps.name)}${ps.text ? `<small class="snap-desc">（${U.esc(ps.text)}）</small>` : ""}</span>`);
      }
      if (skChar && Array.isArray(skChar.lvSkills) && skChar.lvSkills.length) {
        const lvHtml = skChar.lvSkills.map(ls => {
          const unlocked = curLv != null && ls.lv != null && curLv >= ls.lv;
          return `<span class="snap-lvsk${unlocked ? " on" : ""}" title="${U.esc(ls.effect || "")}">Lv${ls.lv ?? "?"} ${LL.renderEntityLink(reg, "skill", ls.name)}${unlocked ? " ✓" : ""}</span>`;
        }).join(" ");
        traitParts.push(`<span class="snap-trait"><b>等级特技</b>：${lvHtml}</span>`);
      }
      const visibleBms = (skChar && Array.isArray(skChar.bloodMarks) ? skChar.bloodMarks : []).filter(bm => bm && bm.name && bm.name !== "（隐藏）");
      if (visibleBms.length) {
        const bmHtml = visibleBms.map(bm => `<span class="snap-bm" title="${U.esc(bm.text || "")}">${LL.renderEntityLink(reg, "skill", bm.name)}${bm.text ? `<small class="snap-desc">（${U.esc(bm.text)}）</small>` : ""}</span>`).join(" ");
        traitParts.push(`<span class="snap-trait"><b>血印</b>：${bmHtml}</span>`);
      }

      // 2) 9 项能力快照
      const stats = c.stats || [];
      const hasStats = stats.length === ST.length && stats.every(v => v != null);
      const statChips = hasStats
        ? ST.map((k, i) => {
            const boost = boostedSet.has(k);
            return `<span class="snap-st${boost ? " boost" : ""}"${boost ? ` title="${U.esc(k)}含装备/道具加成"` : ""}>${U.esc(k)}<b>${stats[i]}</b>${boost ? "★" : ""}</span>`;
          }).join("") + `<span class="snap-st tot">合计<b>${U.psum(stats)}</b></span>`
        : `<span class="hint">暂无能力快照</span>`;

      // 2.5) 角色个人成长率（9 项 % + 合计）
      const growth = c.growth || [];
      const hasGrowth = growth.length === ST.length && growth.every(v => v != null);
      const growthChips = hasGrowth
        ? ST.map((k, i) => {
            const v = growth[i];
            const hi = v >= 45;
            const low = v <= 25;
            return `<span class="snap-st${hi ? " gr-hi" : low ? " gr-low" : ""}">${U.esc(k)}<b>${v}%</b></span>`;
          }).join("") + `<span class="snap-st tot">合计<b>${U.psum(growth)}%</b></span>`
        : "";

      // 3) 12 项技能熟练度快照
      const skMap = ci.skills || c.skills || {};
      const skillChips = SKILLS.map(sk => {
        const rk = skMap[sk] || "—";
        const hi = /^(C|B|A|S)/.test(rk);
        const low = rk === "E" || rk === "—";
        const gd = goodSet.has(sk);
        return `<span class="snap-sk${hi ? " hi" : ""}${low ? " low" : ""}${gd ? " gd" : ""}"${gd ? ` title="${U.esc(sk)}（擅长）"` : ""}>${U.esc(sk.replace(/术$/, ""))}<b>${U.esc(rk)}</b></span>`;
      }).join("");

      const mountHtml = c.mount && c.mount.name
        ? (() => {
            const fmtB = vec => ST.map((k, i) => (vec && vec[i] ? `${k}+${vec[i]}%` : "")).filter(Boolean).join(" ") || "无";
            const x1 = fmtB(c.mount.growthBonus);
            const x2 = fmtB(c.mount.chariotBonus);
            const isHorse = c.mount.type === "马";
            return `<div class="snap-row snap-mount"><span class="snap-lab">坐骑亲密</span><div class="snap-chips"><span>🐎 <b>${U.esc(c.mount.name)}</b>（${U.esc(c.mount.type)} · <b>亲密 ${c.mount.bondLevel}</b>）｜${U.esc(c.mount.type)}系骑兵 ×1：${U.esc(x1)}${isHorse ? ` ｜ <span class="cls-chariot-hi">🛞 <b>战车兵 ×2 双倍</b>：${U.esc(x2)}</span>` : ""}</span></div></div>`;
          })()
        : "";

      return `<div class="snap-box" data-char-snapshot="${U.esc(c.name)}">
        <div class="snap-row snap-head">
          <span class="snap-tag">📸 ${U.esc(shotLabel)}</span>
          <span>等级 <b>Lv${curLv ?? "?"}</b></span>
          <span>职业 ${curCls ? clsLink(curCls) : "—"}</span>
          <span>已有 ${ownedList.length ? clsList(ownedList, "、") : "—"}</span>
        </div>
        ${traitParts.length ? `<div class="snap-row snap-traits">${traitParts.join("")}</div>` : ""}
        ${mountHtml}
        <div class="snap-row"><span class="snap-lab">能力快照</span><div class="snap-chips">${statChips}</div></div>
        ${growthChips ? `<div class="snap-row"><span class="snap-lab">角色成长率</span><div class="snap-chips">${growthChips}</div></div>` : ""}
        <div class="snap-row"><span class="snap-lab">技能等级</span><div class="snap-chips">${skillChips}</div></div>
      </div>`;
    }

    function fmtSignedStats(g) {
      const parts = [];
      for (let i = 0; i < ST.length; i++) {
        const v = (g || [])[i] || 0;
        if (!v) continue;
        parts.push(`<span class="sdiff ${v > 0 ? "up" : "dn"}">${U.esc(ST[i])}${v > 0 ? "+" + v : v}</span>`);
      }
      return parts.length ? parts.join(" ") : `<span class="sdiff eq">相同</span>`;
    }

    function fmtSignedNum(val, unit = "", invertColor = false) {
      if (val == null || val === 0) return `<span>0${U.esc(unit)}</span>`;
      const good = invertColor ? val < 0 : val > 0;
      const cls = good ? "up" : "dn";
      return `<b class="${cls}">${U.sgn(val)}${U.esc(unit)}</b>`;
    }

    function fmtUsedLevels(used, strict, tied, hasFloor = false) {
      const u = used || 0;
      if (u === 0) return hasFloor ? "仅吃转职保底（不升级）" : "0 级";
      if (strict != null && tied != null) {
        return `共 ${u} 级（严格更优 ${strict} 级 + 同分 ${tied} 级）`;
      }
      return `${u} 级`;
    }

    /**
     * 全站唯一同构的「考试 / 转职收益」展示模板（跨 #next / #plan / #opts 统一数据源、展示方式与模板）。
     * - 数据源严格经由 RL.buildExamBenefitModel(benefit, ST)（源自 route.json 规范 examBenefit）；
     * - 明确区分「🎯 非本命·收益」与「⭐ 本命」，非本命转职采用 .exb-non-native 高亮盒；
     * - 严格遵守铁律 7：vs 不考它 同乱数对照始终携带 levelDiff 徽标与未升级消耗乱数，绝不折算级均。
     */
    function renderExamBenefitBlock(benefit, opts) {
      const m = RL.buildExamBenefitModel(benefit, ST);
      if (!m) return "";
      const o = opts || {};
      const mode = o.mode || "inline"; // "compact" | "inline" | "detail"
      const showVsDrop = o.showVsDrop !== false;
      const showExtraSeeds = o.showExtraSeeds !== undefined ? Boolean(o.showExtraSeeds) : (mode !== "compact");
      const roleKey = m.isNative ? "native" : "non-native";
      const wrapCls = [
        "exb-wrap",
        m.isNative ? "exb-native" : "exb-non-native",
        mode === "compact" ? "exb-compact" : "",
        o.extraClass || "",
      ].filter(Boolean).join(" ");

      const mainParts = [m.upgradeText, m.floorText].filter(Boolean);
      const mainHtml = `<span class="exb-main">${U.esc(mainParts.join(" · "))}</span>`;
      const l45Html = m.l45Text
        ? `<div class="exb-sub">📈 ${U.esc(m.l45Text)}</div>`
        : "";

      let vsDropHtml = "";
      if (showVsDrop && m.vsDrop) {
        const vd = m.vsDrop;
        const lvBadge = vd.levelDiff ? `${renderLevelDiffBadge(vd.levelDiff, vd.endA, vd.endB)} ` : "";
        const scopeTxt = vd.seeds != null
          ? `同 ${vd.seeds} 乱数${vd.levelDiff ? "" : (vd.endA != null ? ` · 同到 Lv${vd.endA}` : "")}${mode === "detail" ? "，已含转职保底口径" : ""}`
          : "";
        const floorPart = vd.floorW
          ? `（含保底差 ${fmtSignedNum(vd.floorW, "分")}）`
          : (mode === "detail" ? "（无保底差）" : "");
        const goldPart = vd.gold ? `，${fmtSignedNum(vd.gold, "G", true)}` : (mode === "detail" ? "，金币 0G" : "");
        const trainPart = vd.train ? `，训练 ${fmtSignedNum(vd.train, "段", true)}` : (mode === "detail" ? "，训练 0 段" : "");
        let seedDetailHtml = "";
        if (mode === "detail") {
          seedDetailHtml = renderSeedDiffDetailHtml(vd.seedDiffDetail, vd.seedDiff, true, vd.extraSeeds, { showBadge: !vd.levelDiff, showHeadline: false });
        } else if (showExtraSeeds && vd.levelDiff && vd.extraSeeds && vd.extraSeeds.length) {
          seedDetailHtml = renderSeedDiffDetailHtml(vd.seedDiffDetail, vd.seedDiff, true, vd.extraSeeds, { showBadge: false, showHeadline: false });
        }
        vsDropHtml = `<div class="exb-vsdrop" data-exam-vsdrop="1">vs ${U.esc(vd.altLabel)}${scopeTxt ? `（${U.esc(scopeTxt)}）` : ""}：${lvBadge}${fmtSignedStats(vd.g)}（${fmtSignedNum(vd.pts, "点")} / ${fmtSignedNum(vd.w, "分")}${floorPart}${goldPart}${trainPart}）${seedDetailHtml}</div>`;
      } else if (showVsDrop && mode === "detail" && m.dropNote) {
        vsDropHtml = `<div class="exb-vsdrop">${U.esc(m.dropNote)}</div>`;
      }

      return `<div class="${wrapCls}" data-exam-benefit="1" data-exam-role="${roleKey}" data-exam-cls="${U.esc(m.cls)}"${m.lv != null ? ` data-exam-lv="${m.lv}"` : ""}>
        <div class="exb-head"><span class="exb-role ${roleKey}">${U.esc(m.roleBadgeText)}</span>${mainHtml}</div>
        ${l45Html}
        ${vsDropHtml}
      </div>`;
    }

    /**
     * 全站唯一同构的「免费换职收益」内联模板（跨 #next 与 #plan 统一，由 RL.formatSwitchBenefitText 驱动）。
     */
    function renderSwitchBenefitInline(sw, opts) {
      if (!sw) return "";
      const o = opts || {};
      const txt = RL.formatSwitchBenefitText(sw, Boolean(o.detailed));
      const isNonNative = sw.isNative === false;
      if (!txt && !isNonNative) return "";
      const rolePill = isNonNative
        ? `<span class="exb-role non-native" data-switch-role="non-native">🎯 非本命</span>`
        : "";
      const tip = sw.reasonNote ? ` title="${U.esc(sw.reasonNote)}"` : "";
      const tag = o.block ? "div" : "span";
      const cls = o.className ? ` class="${U.esc(o.className)}"` : "";
      const prefix = o.prefix || "";
      const suffix = o.suffix || "";
      const body = [rolePill, txt ? U.esc(txt) : ""].filter(Boolean).join(" ");
      return `<${tag}${cls}${tip} data-switch-benefit="1">${prefix}${body}${suffix}</${tag}>`;
    }

    function renderStopAdvBanner(c) {
      const sa = c && c.stopAdv;
      if (!sa) return "";
      return `<div class="sec"><p class="txt"><span class="sev warn">Lv${sa.lv} 留作上级转职</span> 第 ${sa.step + 1} 个乱数（Lv${sa.lv}）${U.esc(sa.reason || "差乱数")}，假定该乱数用于上级职业转职考试，规划在此停止。</p></div>`;
    }

    function renderP2W5NoticeBanner(c) {
      const n = c && (c.p3W5Notice || c.p2W5Notice);
      if (!n) return "";
      const skips = Array.isArray(n.activeRuleSkips) ? n.activeRuleSkips : [];
      const zt = Array.isArray(n.zeroTrainTradeoffs) ? n.zeroTrainTradeoffs : [];
      const tr = Array.isArray(n.trainedCandidates) ? n.trainedCandidates : [];
      if (!skips.length && !zt.length && !tr.length) return "";

      const w5Txt = (n.w5Stats || []).join(" / ") || "核心";
      const rows = [];
      if (skips.length) {
        const skipItems = skips.map(sk => {
          const gainsTxt = (sk.origGains || []).length ? sk.origGains.join("/") : "低成长";
          return sk.kind === "stop_adv"
            ? `<b>S${sk.step} Lv${sk.lv}</b>（判 ${sk.roll}%，原升 ${U.esc(gainsTxt)} 0${U.esc(w5Txt)} → 留作 Lv${sk.lv} 上级转职停止，0G）`
            : `<b>S${sk.step} Lv${sk.lv}</b>（判 ${sk.roll}%，原升 ${U.esc(gainsTxt)} ${sk.origScore}分 0${U.esc(w5Txt)} → ${sk.gold}G 跳过）`;
        }).join("；");
        rows.push(`<li><b>已触发 0 权5 低分跳过</b>：${skipItems}</li>`);
      }
      if (zt.length) {
        // 将 tradeNote 完全相同的 0 训同组职业（如剑客/恶棍、卫士/荣光骑士）合并同行展示
        const grouped = [];
        const byNote = new Map();
        for (const item of zt) {
          const note = item.tradeNote || "";
          if (note && byNote.has(note)) {
            byNote.get(note).classes.push(item.cls);
          } else {
            const g = { classes: [item.cls], note };
            if (note) byNote.set(note, g);
            grouped.push(g);
          }
        }
        const ztHtml = grouped.map(g => `${g.classes.map(clsLink).join(" / ")}：${U.esc(g.note)}`).join("；");
        rows.push(`<li><b>0 训涨权5 取舍（已免手形扣分）</b>：${ztHtml}</li>`);
      }
      if (tr.length) {
        const trHtml = tr.map(item => {
          const w5Steps = Array.isArray(item.w5Steps) ? item.w5Steps : [];
          const gainStats = [...new Set(w5Steps.flatMap(x => x.gainsW5 || []))].join("/");
          const lvs = w5Steps.map(x => `Lv${x.lv}`).slice(0, 3).join("/");
          const gainPart = gainStats ? `+${gainStats}${lvs ? `(${lvs})` : ""}` : (item.promoFloorW5 || []).join("、");
          const skTxt = (item.trainSkills || []).join("、") || `需练 ${item.trainRanks} 段`;
          return `${clsLink(item.cls)}（${U.esc(skTxt)} · ${item.gold}G → ${U.esc(gainPart)}）`;
        }).join("；");
        rows.push(`<li><b>需训练涨权5（P3 不自动练，特此告知）</b>：${trHtml}</li>`);
      }
      const p3AdvTxt = n.advMustBePrimary !== false ? " · 高级职业仅限本命" : "";
      return `<div class="p2-w5-banner" data-p2-w5-notice="1">
        <div class="p2-w5-head">
          <span class="p2-w5-badge">⚡ P3 权重5 规则与告知</span>
          <span class="hint">权重5 核心：<b>${U.esc(w5Txt)}</b>（0 训涨权5 免手形扣分 · 0 权5 ≤${n.skipZeroW5Cap ?? 6}分可跳 · P3 不自动训练${p3AdvTxt}）</span>
        </div>
        <ul class="p2-w5-list">${rows.join("")}</ul>
      </div>`;
    }

    function timingBox(e) {
      const t = e.timing || [];
      if (!t.length) return `<br><span class="hint">考试时机：窗口里没有别的乱数能考过，只能在这一级考。</span>`;
      // t 中的数值为「现在 − 改后」，界面展示「改去该级的变化 = 改后 − 现在」：更差标红为负、更好标绿为正
      const neg = x => ({ pts: -(x.pts || 0), w: -(x.w || 0) });
      const fmtPair = raw => {
        const x = neg(raw);
        const cls = x.w > 0 ? "up" : x.w < 0 ? "dn" : x.pts > 0 ? "up" : x.pts < 0 ? "dn" : "";
        return `<span class="${cls}">${U.sgn(x.pts)} 点 / ${U.sgn(x.w)} 分</span>`;
      };
      const hasBetter = t.some(x => x.total.w < 0 || (x.total.w === 0 && x.total.pts < 0));
      const explainLines = (t[0].explainAlt && t[0].explainAlt.length) ? t[0].explainAlt : (t[0].explain || []);
      return `<details class="more"><summary>换到别的乱数考（${t.length} 个能考过）：${hasBetter ? "存在比现在更高的时机（绿更好 / 红更差）" : "改去其他级都不如现在（均为负或持平）"}</summary>
        <div class="scroll"><table><tr><th>改在</th><th class="n">判定值 / 成功率</th><th class="n">① 考试用掉的乱数</th><th class="n">② 用不同职业升级</th><th class="n">③ 转职保底</th><th class="n">改去该级变化<br><small>（改后 − 现在）</small></th><th class="n">金币变化</th></tr>
        ${t.map(x => {
          const altTot = neg(x.total);
          const altGold = -(x.gold || 0);
          const totCls = altTot.w > 0 ? "up" : altTot.w < 0 ? "dn" : altTot.pts > 0 ? "up" : altTot.pts < 0 ? "dn" : "";
          const rateTxt = x.curPct != null && x.pct != null && x.curPct < x.pct
            ? `${x.pct}%<br><small class="changed">不练 ${x.curPct}%</small>`
            : `${x.pct ?? "—"}%`;
          return `<tr><td>Lv${x.lv}（第 ${x.step + 1} 个乱数）</td><td class="n">${x.roll}% / ${rateTxt}</td><td class="n">${fmtPair(x.exam)}</td><td class="n">${fmtPair(x.cls)}</td><td class="n">${fmtPair(x.floor)}</td><td class="n ${totCls}"><b>${U.sgn(altTot.pts)} 点 / ${U.sgn(altTot.w)} 分</b></td><td class="n">${fmtSignedNum(altGold, "G", true)}</td></tr>`;
        }).join("")}</table></div>
        <p class="hint">${explainLines.map(U.esc).join("<br>")}</p></details>`;
    }

    function trainBox(c, w) {
      const done = new Set(w.rows.filter(r => r.done).map(r => r.s.key));
      const todo = (c.trainPlan || []).filter(t => !done.has(t.key));
      if (!todo.length) return "";
      return `<div class="sec"><h4>要练的技能</h4><ul class="txt">${todo.map(t => `<li>🎯 <b>Lv${t.lv}</b> 考${clsLink(t.cls)}之前练好：${U.esc(t.train.join("、"))}（共 ${t.ranks} 段；训练场、指南书、委托都不涨人物经验，不影响种子）</li>`).join("")}</ul></div>`;
    }

    function renderStrengthBadge(obj) {
      if (!obj || !obj.strengthTier) return "";
      const rdTxt = obj.redditTier ? `Reddit ${obj.redditTier}${obj.redditRank != null ? ` #${obj.redditRank}` : ""}` : "";
      const tip = [
        `综合强度 ${obj.strengthTier}`,
        obj.pserTier ? `憨色 ${obj.pserTier}` : "",
        rdTxt,
        obj.role || "",
        obj.priorityNote || "",
      ].filter(Boolean).join(" · ");
      return `<span class="ctier ctier-${U.esc(obj.strengthTier)}" title="${U.esc(tip)}">${U.esc(obj.strengthTier)}</span>`;
    }

    function renderPTierBadge(tier, note) {
      if (!tier) return "";
      const cls = tier === "P0" ? "r1" : tier === "P1" ? "r2" : tier === "P2" ? "r3" : "r4";
      return `<span class="rec ${cls}"${note ? ` title="${U.esc(note)}"` : ""}>${U.esc(tier)}</span>`;
    }

    function head(c, w, right) {
      const n = w.rows.filter(r => r.done).length;
      const cmtBtn = renderCommentBtn("route:" + c.name, `${c.name}（路线规划）`, "批注");
      const isLord = Boolean(c.isLord || (RM.currentLord && c.name === RM.currentLord));
      return `<div class="ch" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（路线规划）"><div class="ct"><h3>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${chLink(c.name)}</h3>${renderPTierBadge(c.tier, c.priorityNote)}${renderStrengthBadge(c)}<span class="lv">Lv${w.ci.level ?? "?"} ${clsLink(w.cur || "")}</span><span class="r">${right} ${cmtBtn}</span></div>
        ${c.steps.length ? `<div class="meter" title="完成 ${n} / ${c.steps.length}"><i style="width:${100 * n / c.steps.length}%"></i></div>` : ""}
        ${renderCharSnapshotBox(c, w)}
        ${c.weights ? `<div class="wts" title="能力权重，加权分 = 每项加点 × 权重">${ST.map((k, i) => `<span class="w${c.weights[i]}">${k}<b>${c.weights[i]}</b></span>`).join("")}</div>` : ""}
        ${c.priorityNote ? `<p class="intro note2">📌 <b>路线优先级：</b>${U.esc(c.priorityNote)}</p>` : ""}
        ${c.text ? `<p class="intro">${U.esc(c.text.intro)}</p>` : ""}${c.text && c.text.note ? `<p class="intro note2">${U.esc(c.text.note)}</p>` : ""}${c.guide ? `<p class="intro note2"><b>攻略评价 ${U.esc(c.guide.tier)}</b>（憨色 Ver1.0）：${U.esc(c.guide.t)}</p>` : ""}
        ${renderCommentThread("route:" + c.name, `${c.name}（路线规划）`)}</div>`;
    }

    function renderStatDiffChips(diffVec, isBaseline) {
      if (isBaseline) return `<span class="hint">基准方案（对照原点）</span>`;
      const parts = [];
      for (let i = 0; i < ST.length; i++) {
        const v = (diffVec || [])[i] || 0;
        if (!v) continue;
        parts.push(`<span class="sdiff ${v > 0 ? "up" : "dn"}">${U.esc(ST[i])}${v > 0 ? "+" + v : v}</span>`);
      }
      return parts.length ? parts.join("") : `<span class="sdiff eq">9 项能力完全相同</span>`;
    }

    function renderProposalOptionsBody(pr, r, radioPrefix) {
      const drafts = state.routePickDrafts || {};
      const draft = drafts[pr.name] || null;
      const effOptionId = draft && draft.optionId !== undefined ? draft.optionId : r.optionId;
      const effNote = draft && draft.note !== undefined ? draft.note : (r.note || "");
      const hasDraft = !!draft && (draft.optionId !== r.optionId || (draft.note || "") !== (r.note || ""));
      const pc = state.pendingConfirm;
      const isClearing = pc && pc.kind === "rpick-clear" && pc.charName === pr.name;

      const optHtml = (pr.options || []).map(opt => {
        const picked = effOptionId === opt.id;
        const d = opt.diffVsBaseline || {};
        const isBase = opt.id === "old_baseline";
        const slHtml = (opt.slWarnings || []).map(w =>
          `<div class="slwarn">⚠️ <b>需提前 NS Online S/L 实测</b>：${U.esc(w.message)}</div>`
        ).join("");

        const examLine = (opt.exams || []).map(e => {
          const curP = e.curPct != null ? e.curPct : e.pct;
          const pctStr = curP != null ? `当前预估 ${curP}%` : "—";
          const skStr = e.skillSummary ? `｜当前：${U.esc(e.skillSummary)}` : "";
          const minStr = e.minReqText ? `｜<span class="changed">🎯 ${U.esc(e.minReqText)}</span>` : "";
          const flStr = e.promoFloor && e.promoFloor.length
            ? ` · <span class="ok">转职保底：${U.esc(e.promoFloor.join("、"))}</span>`
            : ` · <span class="hint">无转职保底</span>`;
          return `<div>Lv${e.lv}(第${e.step}步) <b>${clsLink(e.cls)}</b>（判定 ${e.roll}% / ${pctStr}${flStr}${skStr}${minStr}）</div>`;
        }).join("") || "不考新职业";

        const deltaBadge = (label, val, unit, invertColor) => {
          if (isBase) return `<span>${label} <b>${val}${unit || ""}</b></span>`;
          if (!val) return "";
          const sgn = val > 0 ? "+" + val : String(val);
          const good = invertColor ? val < 0 : val > 0;
          const bad = invertColor ? val > 0 : val < 0;
          const cls = good ? "up" : bad ? "dn" : "";
          return ` (${label} <b class="${cls}">${sgn}${unit || ""}</b>)`;
        };

        const metricsHtml = isBase
          ? `<div class="rp-metrics">
              <span>净值 <b>${opt.net}</b></span>
              <span>点数 <b>${opt.rawPoints}</b></span>
              <span>升级分 <b>${opt.statWeighted}</b></span>
              <span>保底 <b>${opt.promoFloorWeighted}</b></span>
              <span>金币 <b>${opt.gold}G</b></span>
              <span>训练 <b>${opt.trainRanks} 段</b></span>
              <span>精通 <b>${opt.masteryLevels} 级</b></span>
            </div>`
          : `<div class="rp-metrics">
              <span>净值 <b>${opt.net}</b>${deltaBadge("Δ", d.net, "", false)}</span>
              <span>点数 <b>${opt.rawPoints}</b>${deltaBadge("Δ", d.pts, "", false)}</span>
              <span>升级分 <b>${opt.statWeighted}</b>${deltaBadge("Δ", d.statW, "", false)}</span>
              <span>保底 <b>${opt.promoFloorWeighted}</b>${deltaBadge("Δ", d.promoFloorW, "", false)}</span>
              <span>金币 <b>${opt.gold}G</b>${deltaBadge("Δ", d.gold, "G", true)}</span>
              <span>训练 <b>${opt.trainRanks} 段</b>${deltaBadge("Δ", d.trainRanks, "段", true)}</span>
              <span>精通 <b>${opt.masteryLevels} 级</b>${deltaBadge("Δ", d.masteryLevels, "级", false)}</span>
            </div>`;

        const promoHtml = (opt.promoFloorDetails || []).length
          ? `<div class="hint">转职保底：<b class="ok">${U.esc(opt.promoFloorDetails.join("、"))}</b></div>`
          : "";

        const marginalsHtml = (opt.marginals || []).filter(m => !m.isRequired || m.usedLevels === 0 || m.levelDiff).length
          ? `<div class="rp-marg">${opt.marginals.map(m => {
              const scopeM = m.seeds
                ? ` <small class="hint">（同 ${m.seeds} 乱数：考 Lv${m.endBest ?? "?"} vs 不考 Lv${m.endSub ?? "?"}）</small>`
                : "";
              const lvBadgeM = renderLevelDiffBadge(m.levelDiff, m.endBest, m.endSub);
              const detHtml = renderSeedDiffDetailHtml(m.seedDiffDetail, m.seedDiff, true, m.extraSeeds, { showBadge: !lvBadgeM, showHeadline: false });
              return `<div><span class="cat-pill">${m.isRequired ? "必考" : "额外"} ${clsLink(m.cls)}（升级 ${fmtUsedLevels(m.usedLevels, m.strictUsedLevels, m.tiedUsedLevels)}）</span>${scopeM}${lvBadgeM ? " " + lvBadgeM : ""} 边际差：<b>${U.esc(m.statDiffText)}</b>（${U.sgn(m.deltaPts)}点 / ${U.sgn(m.deltaStatW)}分）｜Δ净值 ${U.sgn(m.deltaNet)}｜Δ金币 ${U.sgn(m.deltaGold)}G｜Δ训练 ${U.sgn(m.deltaTrainRanks)} 段${detHtml}</div>`;
            }).join("")}</div>`
          : "";

        const finalVec = (opt.statVec || []).map((v, i) => `${ST[i]}+${v}`).join(" ");
        const scopeText = opt.scopeText || `到 Lv${opt.endLevel}（${opt.seedsUsed ?? "?"} 乱数）`;
        const seedDiffList = opt.seedDiff || [];
        const hasOptSeedDiff = Boolean((opt.extraSeeds && opt.extraSeeds.length) || (opt.seedDiffDetail && ((opt.seedDiffDetail.items && opt.seedDiffDetail.items.length) || opt.seedDiffDetail.headline)) || seedDiffList.length);
        const optLvBadge = !isBase && d.levelDiff ? ` ${renderLevelDiffBadge(d.levelDiff, d.endA, d.endB)}` : "";
        const seedDiffHtml = isBase
          ? `<div class="hint">🎯 <b>口径</b>：${U.esc(scopeText)}</div>`
          : `<div class="hint">🎯 <b>口径</b>：${U.esc(scopeText)}</div>${
              hasOptSeedDiff
                ? renderSeedDiffDetailHtml(opt.seedDiffDetail, seedDiffList, false, opt.extraSeeds, { showBadge: !optLvBadge })
                : ""
            }`;
        const optTid = `opt:${pr.name}:${opt.id}`;
        const optLbl = `${pr.name}（${pr.tier}）· ${opt.title}`;

        return `<div class="rp-opt-wrap" data-cmt-target="${U.esc(optTid)}" data-cmt-label="${U.esc(optLbl)}">
          <label class="rp-opt${picked ? " on" : ""}">
            <div class="rp-opt-head">
              <input type="radio" name="${U.esc(radioPrefix || "rpick-")}${U.esc(U.slug({ name: pr.name }))}" value="${U.esc(opt.id)}" data-rpick="${U.esc(pr.name)}"${picked ? " checked" : ""}>
              <b>${clsText(opt.title)}</b>
              <span class="cat-pill">${U.esc(opt.tag)} · Lv${opt.endLevel}${opt.seedsUsed != null ? ` · ${opt.seedsUsed}乱数` : ""}</span>
              <span class="r">${renderCommentBtn(optTid, optLbl, "批注此方案")}</span>
            </div>
            <div class="rp-opt-body">
              ${slHtml}
              ${seedDiffHtml}
              <div class="rp-sdiff"><span class="lab">相对旧路线 9 项能力差${optLvBadge}</span><div class="sdiff-list">${renderStatDiffChips(d.statDiff, isBase)}</div></div>
              ${metricsHtml}
              ${promoHtml}
              <div class="hint">考试：${examLine}${opt.skips ? `；跳过 ${opt.skips} 次` : ""}</div>
              <div class="hint">总增量（Lv${pr.level}→Lv${opt.endLevel}）：${U.esc(finalVec)}</div>
              ${marginalsHtml}
            </div>
          </label>
          ${renderCommentThread(optTid, optLbl)}
        </div>`;
      }).join("");

      const draftOpt = (pr.options || []).find(o => o.id === effOptionId) || null;
      const confirmBar = hasDraft
        ? `<div class="confirm-inline rp-confirm-bar">
            <span>待确认：将 <b>${U.esc(U.shortName(pr.name))}</b> 的路线保存为 <b>${U.esc(draftOpt ? draftOpt.title : (effOptionId || "当前备注"))}</b></span>
            <button type="button" class="btn pri" data-rpick-save="${U.esc(pr.name)}">✓ 确认保存选择</button>
            <button type="button" class="btn ghost" data-rpick-cancel="${U.esc(pr.name)}">取消</button>
          </div>`
        : "";
      const clearHtml = r.source === "user"
        ? (isClearing
            ? `<span class="confirm-inline"><span>确认恢复默认？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认恢复</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`
            : `<button type="button" class="btn ghost" data-rpick-clear="${U.esc(pr.name)}">恢复默认</button>`)
        : "";

      return `${optHtml}
        <div class="rp-note-row">
          <input type="text" class="rp-note" data-rpick-note="${U.esc(pr.name)}" placeholder="可选简短备注（例如 S/L 实测结果、个人偏好）" value="${U.esc(effNote)}">
          ${clearHtml}
        </div>
        ${confirmBar}`;
    }

    function floorBadgeOf(charName, clsName, explicitFloor, omitIfNone = false) {
      let fl = explicitFloor;
      if (!fl) {
        const o = OPTS[charName];
        const hit = o && (o.options || []).find(x => x.cls === clsName);
        fl = hit ? hit.floor : null;
      }
      if (fl && fl.length) return `<span class="ok">转职保底：${U.esc(fl.join("、"))}</span>`;
      return omitIfNone ? "" : `<span class="hint">无转职保底</span>`;
    }

    function optsHtml(c, s, row, idp, w) {
      const name = idp + "o-" + U.keyOf(c, s);
      const groups = s.opts.length ? s.opts : (s.seenCls ? [{ classes: [s.seenCls], owned: [true], gains: s.gains, cnt: s.cnt, score: s.score }] : []);
      const baseG = !row.r.exam
        ? (groups.find(g => g.classes.includes(row.choice) || RL.resultOf(s, row.choice) === g) || null)
        : null;
      const ownedNow = new Set(row.ownedBefore || []);
      const isModified = Boolean(row.userModified);
      const isAutoReopt = Boolean(row.autoReoptimized && !isModified);
      const origLabel = s.exam ? (s.cls ? `考试（到 ${s.cls}）` : "跳过") : `用 ${s.cls} 升级`;
      const curLabel = row.r.exam ? (row.r.examCls ? `考试（到 ${row.r.examCls}）` : "跳过") : `用 ${row.choice} 升级`;
      const modBarHtml = isModified
        ? `<div class="step-mod-bar"><span>⚠️ <b>本步已改</b>：<b>${U.esc(curLabel)}</b>${row.missing ? ' <span class="changed">（未考到）</span>' : ""}；原规划 <b>${U.esc(origLabel)}</b></span><button type="button" class="btn ghost" data-reset-step>↩ 恢复原规划</button></div>`
        : (isAutoReopt
            ? `<div class="step-mod-bar"><span>⚡ <b>联动重算</b>：受前步考试/修改影响，自动优化为 <b>${U.esc(curLabel)}</b>（原规划 ${U.esc(origLabel)}）</span></div>`
            : "");

      const o = groups.map(g => {
        const have = s.src === "record" ? g.classes : g.classes.filter((x, i) => RL.isClassOwnedAtStep(x, i, g, ownedNow));
        const need = s.src === "record" ? [] : g.classes.filter((x, i) => !RL.isClassOwnedAtStep(x, i, g, ownedNow));
        const val = (!s.exam && have.includes(s.cls)) ? s.cls : (have[0] || g.classes[0]);
        const label = clsList(have, " / ") + (need.length ? `<span class="need">${have.length ? "　" : ""}要先考试：${clsList(need, " ")}</span>` : "");
        const on = row.choice === val || (!row.missing && !row.r.exam && row.r.classes && RL.resultOf(s, val) === row.r);
        let gainBody = "";
        let numBody = `${g.cnt}点 · ${g.score}分`;
        if (on) {
          gainBody = `<span class="tag ok">当前选择</span> ${U.esc(g.gains.join(" ") || "—")}`;
        } else if (baseG) {
          const df = RL.diffOptionGains(g.gains, baseG.gains, ST);
          const chips = df.diffItems.length
            ? df.diffItems.map(x => `<span class="sdiff ${x.delta > 0 ? "up" : "dn"}">${U.esc(x.stat)}${x.delta > 0 ? "+" : ""}${x.delta}</span>`).join(" ")
            : `<span class="sdiff eq">与当前相同</span>`;
          gainBody = `<span title="绝对加点：${U.esc(g.gains.join(" ") || "—")}（${g.cnt}点·${g.score}分）">${chips}</span>`;
          const dCnt = g.cnt - baseG.cnt;
          const dSc = g.score - baseG.score;
          numBody = `<span class="${dSc > 0 ? "ok" : dSc < 0 ? "bad" : ""}">${U.sgn(dCnt)}点 · ${U.sgn(dSc)}分</span>`;
        } else {
          gainBody = U.esc(g.gains.join(" ") || "—");
        }
        const pickLbl = `用 ${val} 升级${have.length ? "" : `（要先考试到 ${val}）`}`;
        return `<label class="opt"><input type="radio" name="${name}" value="${U.esc(val)}" data-f="pick" data-pick-label="${U.esc(pickLbl)}"${have.length ? "" : ' data-need="1"'}${on ? " checked" : ""}><span><span class="oc">${label}</span>　${gainBody}</span><span class="on">${numBody}</span></label>`;
      }).join("");

      const curExamCls = row.r.exam ? (row.r.examCls || "") : "";
      const stepSeedBest = RL.examSeedOpportunityCost(s, row.ownedBefore);
      const stepSeedBestTxt = stepSeedBest && stepSeedBest.best
        ? ` · 若升级：${fmtSeedBestInline(c.name, stepSeedBest)}`
        : "";
      const passExams = RL.passableExamChoices(s, row.ownedBefore);
      const hasAdvExam = passExams.some(e => e.tier === "上级");
      const examOpts = passExams.map(e => {
        const val = (s.exam && s.cls === e.cls) ? "exam" : ("exam:" + e.cls);
        const checked = row.r.exam && curExamCls === e.cls;
        const tierBadge = e.tier === "上级" ? `<span class="tag warn">上级</span> ` : "";
        return `<label class="opt"><input type="radio" name="${name}" value="${U.esc(val)}" data-f="pick" data-pick-label="${U.esc(`考试（到 ${e.cls}）`)}"${checked ? " checked" : ""}><span><span class="oc">${tierBadge}考试（到 ${clsLink(e.cls)}）</span>　不升级（判 ${s.roll ?? "—"}%${e.pct != null ? ` / ${fmtExamRate(e, false)}` : ""} · ${floorBadgeOf(c.name, e.cls, s.exam && s.cls === e.cls ? s.floor : null)}${stepSeedBestTxt}）</span><span class="on">${e.tier === "上级" ? "上级考" : "考试"}</span></label>`;
      }).join("");
      const advSuffix = hasAdvExam ? " · 含上级" : "";
      const examFold = passExams.length
        ? `<details class="exam-pick-fold"${row.r.exam && curExamCls ? " open" : ""}><summary>${row.r.exam && curExamCls ? `当前：考试（到 ${U.esc(curExamCls)}）· 共 ${passExams.length} 职可考${advSuffix}` : `🎯 改为考试（共 ${passExams.length} 职可考${advSuffix}）`}</summary><div class="exam-pick-list">${examOpts}</div></details>`
        : "";
      const skipVal = (s.exam && s.cls) ? "exam:" : "exam";
      const skipChecked = row.r.exam && !curExamCls;
      const skipOpt = `<label class="opt"><input type="radio" name="${name}" value="${U.esc(skipVal)}" data-f="pick" data-pick-label="跳过"${skipChecked ? " checked" : ""}><span><span class="oc">跳过</span>　不升级${s.roll != null ? `（判 ${s.roll}%${stepSeedBestTxt}）` : ""}</span><span class="on"></span></label>`;

      // 对规划目标职业在本步考不过的情况给出明确提示（如努蒂奴 Lv19 重装步兵 估 50% ≤ 判定 79.35%）
      const targetSet = new Set(c.targets || []);
      const failTargets = ((s.routes && s.routes.exams) || [])
        .filter(e => e && e.pass === false && targetSet.has(e.cls) && !ownedNow.has(e.cls));
      const failHintHtml = failTargets.length
        ? `<div class="hint" style="margin-top:4px">本步考不过：${failTargets.map(e => `<b>${clsLink(e.cls)}</b>（${fmtExamRate(e, false)} ≤ 判 ${s.roll ?? "—"}% · ${floorBadgeOf(c.name, e.cls)}）`).join("、")}</div>`
        : "";

      // 仅针对「本步严格更优（加权分更高或同分点数更多）」的未考职业提供一键联动试改（两步显式确认，绝不静默改写）
      const shortcuts = (!row.r.exam && w) ? RL.collectEarlyExamShortcuts(c, w, s, baseG, row.ownedBefore, ST) : [];
      const bestDSc = shortcuts.length ? shortcuts[0].dScore : 0;
      const earlyHtml = shortcuts.length
        ? `<details class="early-exam-fold"><summary>⚡ 联动试改：${shortcuts.length} 个未考职业本步更优（最高 ${U.sgn(bestDSc)} 分）</summary><div class="early-exam-body"><div class="hint" style="margin-bottom:6px">把前面最差升级改为考试 + 本步切用该职业，点选后先预览再确认：</div><div class="early-exam-btns">${shortcuts.map(sc => {
            const gainTxt = `${sc.diffText}（${U.sgn(sc.dCnt)}点 · ${U.sgn(sc.dScore)}分）`;
            const trRk = sc.trainRanks ?? RL.inferTrainRanks(sc.slot);
            const trBadge = trRk === 0 ? "0训 · " : (sc.curPass ? `0训可过（满100%需练${trRk}段） · ` : `需练${trRk}段 · `);
            const needTr = sc.slot.curPct != null && sc.slot.pct != null && sc.slot.curPct < sc.slot.pct;
            const pctTxt = sc.slot.pct != null ? (needTr ? `估 ${sc.slot.pct}%（不练 ${sc.slot.curPct}%） / ` : `估 ${sc.slot.pct}% / `) : "";
            const previewDesc = `① Lv${sc.slot.lv}（原 ${sc.slot.score} 分）改为「考试：${sc.cls}」（${trBadge}${pctTxt}判 ${sc.slot.roll}%）；② 本步 Lv${row.frm}→${row.to} 改用「${sc.cls}」（${gainTxt}）。`;
            return `<button type="button" class="btn ghost" data-early-exam-stage data-early-exam-key="${U.esc(sc.slot.key)}" data-early-exam-cls="${U.esc(sc.cls)}" data-use-key="${U.esc(s.key)}" data-early-desc="${U.esc(previewDesc)}"><span>🎯 改用 <b>${U.esc(sc.cls)}</b>（<b class="ok">${U.esc(sc.diffText)}</b> · ${U.sgn(sc.dScore)}分 · ${U.esc(trRk === 0 ? "0训" : `练${trRk}段`)}）← 占 Lv${sc.slot.lv}（${sc.slot.score}分，${pctTxt}判 ${sc.slot.roll}%）</span></button>`;
          }).join("")}</div><div class="early-exam-confirm" data-early-confirm-box style="display:none"></div></div></details>`
        : "";

      const curVal = row.r.exam ? (curExamCls ? ((s.exam && s.cls === curExamCls) ? "exam" : ("exam:" + curExamCls)) : skipVal) : row.choice;
      const applyLv = s.exam ? "这一步" : `Lv${row.frm}→${row.to}`;
      return `${modBarHtml}<div class="opts" role="radiogroup" aria-label="这一步的选择">${o}${skipOpt}${examFold}</div>${failHintHtml}${earlyHtml}<div class="confirm-inline mx-apply-bar" data-apply-bar style="display:none"><button type="button" class="btn pri" data-apply data-cur="${U.esc(curVal)}" data-lv="${U.esc(applyLv)}">✓ 确认更改</button><button type="button" class="btn ghost" data-apply-cancel data-cur="${U.esc(curVal)}">取消</button></div>`;
    }

    function renderPlanStepMatrix(c, w, sl, pc, nMod, resetAllHtml) {
      const mx = RL.buildStepMatrixData(c, w, OPTS, ST, classTierMap, REASONS);
      const wt = c.weights || [];
      const nd = w.rows.filter(r => r.done).length;
      const nExamUndone = mx.examSummary.length;
      const thStats = ST.map(k => `<th class="n">${k}</th>`).join("");
      const fmtStatGainCells = (vec, isFloor) => vec.map(v => {
        if (!v) return `<td class="n"></td>`;
        if (isFloor) return `<td class="n"><span class="mx-floor-chip" title="转职保底 +${v}">+${v}</span></td>`;
        return `<td class="n up">+${v}</td>`;
      }).join("");
      // 所有备选职业 9 维格子统一显示该职业自身的真实加点（+v 或 0/·），有差异时附真实差值角标（严禁硬编码 -1）
      const fmtAltStatCells = (g) => g.vec.map((v, i) => {
        const d = g.diffVec ? g.diffVec[i] : 0;
        if (!g.diffVec || g.isCurrent) {
          return v ? `<td class="n up">+${v}</td>` : `<td class="n"></td>`;
        }
        const absTxt = v > 0 ? `+${v}` : "0";
        if (d > 0) {
          const sup = d !== v ? `<sup class="mx-d">+${d}</sup>` : "";
          return `<td class="n mx-cell-up" title="该职业 ${ST[i]}+${v}（比当前多 +${d}）">${absTxt}${sup}</td>`;
        }
        if (d < 0) {
          return `<td class="n mx-cell-dn" title="该职业 ${ST[i]}+${v}（比当前少 ${d}）">${absTxt}<sup class="mx-d">−${Math.abs(d)}</sup></td>`;
        }
        return v ? `<td class="n mx-cell-same">+${v}</td>` : `<td class="n"></td>`;
      }).join("");

      const fmtLowRollBadge = (roll, compact = false) => {
        if (!RL.isLowExamRoll(roll)) return "";
        const txt = compact ? `⚡ 判 ${roll}% (<20%)` : `⚡ 低乱数 ${roll}% (<20%)`;
        return `<span class="low-roll-badge" data-low-exam-roll="1" title="本步转职判定乱数仅 ${roll}%（小于 20%）：即使跨系零训练或提前考上级，成功率高于 ${roll}% 即可偷渡过关！">${txt}</span>`;
      };

      // 1) 转职与考试数据一览（本路线剩余考试/跳过总览，独立清晰呈现全部转职参数）
      const examSummaryHtml = mx.examSummary.length
        ? `<div class="mx-exam-summary">
            <div class="mx-subsec-hd"><b>转职与考试数据一览</b><span class="hint">当前路线剩余 ${mx.examSummary.length} 次非升级操作（考试 / 跳过）</span></div>
            <div class="mx-table-wrap"><table class="mx-sum-tbl plan-sticky-tbl">
              <thead><tr>
                <th>节点</th><th>行动</th><th>目标职业</th><th class="n">判定值</th><th>估计成功率</th><th>考前训练 / 名声</th><th>转职保底</th><th>后续升级收益</th><th>消耗乱数若升级（已有最佳）</th>
              </tr></thead>
              <tbody>${mx.examSummary.map(ex => {
                const rateTxt = ex.cls && ex.pct != null ? fmtExamRate(ex, false, false) : (ex.cls ? "待实测" : "—");
                const trainBits = [];
                if (ex.minReqText) trainBits.push(`<span class="changed">🎯 ${U.esc(ex.minReqText)}</span>`);
                else if (ex.train && ex.train.length) {
                  if (ex.isOrigExam) {
                    trainBits.push(ex.trainOk
                      ? `<span class="changed">🎯 Lv${ex.trainLv} 前练：${U.esc(ex.train.join("、"))}</span>`
                      : `<span class="hint">差 ${U.esc(ex.train.join("、"))}（不练）</span>`);
                  } else if (ex.curPassesWithoutTrain) {
                    trainBits.push(`<span class="hint">不练可过（练 ${U.esc(ex.train.join("、"))} 可提至 ${ex.pct}%）</span>`);
                  } else {
                    trainBits.push(`<span class="changed">🎯 考前先练：${U.esc(ex.train.join("、"))}</span>`);
                  }
                } else if (ex.cls) {
                  trainBits.push(`<span class="ok">0 训练已达标</span>`);
                } else {
                  trainBits.push("—");
                }
                if (ex.renown) trainBits.push(`<span class="hint">名声 Lv${ex.renown}</span>`);
                const floorTxt = ex.cls ? floorBadgeOf(c.name, ex.cls, ex.floor) : "—";
                const useTxt = ex.cls && ex.examBenefit
                  ? renderExamBenefitBlock(ex.examBenefit, { mode: "compact", showVsDrop: true })
                  : (ex.use
                    ? `${fmtUsedLevels(ex.use[0], ex.use[3], ex.use[4], !!(ex.floor && ex.floor.length))}${ex.use[0] ? `<br><small class="hint">${U.esc(ex.use[1])}（${U.sgn(ex.use[2])}分）</small>` : ""}`
                    : (ex.cls ? "—" : "跳过吃差乱数"));
                const oppTxt = ex.oppBest
                  ? `${clsList(ex.oppBest.classes, " / ")}<br><small class="hint">${ex.oppBest.cnt}点·${ex.oppBest.score}分（${U.esc(ex.oppBest.gains.join(" ") || "—")}）</small>${ex.oppAllBest && (ex.oppAllBest.score > ex.oppBest.score || (ex.oppAllBest.score === ex.oppBest.score && ex.oppAllBest.cnt > ex.oppBest.cnt)) ? `<br><small class="hint">上限 ${clsList(ex.oppAllBest.classes, "/")} ${ex.oppAllBest.cnt}点·${ex.oppAllBest.score}分</small>` : ""}`
                  : "—";
                const rollCell = ex.roll != null
                  ? (ex.isLowExamRoll ? fmtLowRollBadge(ex.roll, true) : `${ex.roll}%`)
                  : "—";
                return `<tr class="exam${ex.isLowExamRoll ? " is-low-roll" : ""}">
                  <td class="n mx-nowrap">Lv${ex.lv} 后</td>
                  <td class="mx-nowrap">${ex.cls ? `<span class="mx-ex-tag">${ex.tier ? U.esc(ex.tier) + "考" : "考试"}</span>` : `<span class="mx-sk-tag">跳过</span>`}</td>
                  <td class="mx-nowrap">${ex.cls ? clsLink(ex.cls) : "—"}</td>
                  <td class="n mx-nowrap">${rollCell}</td>
                  <td>${rateTxt}</td>
                  <td class="note">${trainBits.join(" · ")}</td>
                  <td class="note">${floorTxt}</td>
                  <td class="note">${useTxt}</td>
                  <td class="note">${oppTxt}</td>
                </tr>`;
              }).join("")}</tbody>
            </table></div>
          </div>`
        : "";

      // 2) 工具栏、图例与 <20% 低转职乱数速览条
      const lrs = mx.lowRollSummary || { count: 0, steps: [] };
      const lowRollBannerHtml = lrs.count > 0
        ? `<div class="low-roll-banner" data-low-roll-summary="${lrs.count}">
            <span class="low-roll-badge">⚡ 本角色未来 ${lrs.count} 步转职乱数 &lt; 20%</span>
            <span class="hint">以下等级即使低成功率考试也可直接偷渡过关（升级前先确认是否要借机转职）：${lrs.steps.map(x => `<b>Lv${x.lv}${x.isExam ? `(${x.cls || "跳"})` : `→${x.to}`}</b> <code>${x.roll}%</code>`).join("、")}</span>
          </div>`
        : "";
      const toolbarHtml = `<div class="acts">
        <button type="button" class="btn ghost" data-expand-all>展开所有等级</button>
        ${nExamUndone ? `<button type="button" class="btn ghost" data-expand-exams>展开全部转职数据（${nExamUndone}）</button>` : ""}
        ${nd ? `<label class="showdone"><input type="checkbox" class="sd"> 显示已经走过的 ${nd} 步</label>` : ""}
        ${resetAllHtml}
      </div>
      <div class="mx-legend">
        <span><b class="up">+1</b> 当前路线加点</span>
        <span><i class="mx-sw up"></i><b>+1</b> 该职业真实加点（比当前多涨）</span>
        <span><i class="mx-sw dn"></i><b>0<sup>−1</sup></b> 该职业真实加点（角标为相对当前少涨）</span>
        <span><span class="mx-floor-chip">+1</span> 转职保底提升</span>
        <span><i class="mx-sw ex"></i> 考试 / 跳过（附「↳ 若升级」同列对照）</span>
        <span><i class="mx-sw lr"></i>⚡ 转职乱数 &lt;20%（低概率偷考高亮）</span>
      </div>
      ${lowRollBannerHtml}`;

      // 3) 权重行 + 当前裸能力基线行
      const base = mx.baseRow;
      let baseLvLabel = `Lv${base.lv ?? "?"} 当前`;
      let baseNote = base.isBare
        ? "裸能力基线（不含职业补正与▲）"
        : "当前快照能力";
      if (base.donePlanLevels > 0) {
        baseNote = `推演裸能力（快照 Lv${base.snapLv} + 已完成 ${base.donePlanLevels} 级；不含职业补正与▲）`;
      } else if (base.ciLv != null && base.snapLv != null && base.ciLv !== base.snapLv) {
        baseLvLabel = `Lv${base.snapLv} 快照`;
        baseNote = `快照裸能力（当前登记 Lv${base.ciLv}；不含职业补正与▲）`;
      }
      const dsr = RM.dynamicStrWeightRule;
      const dsrHint = (dsr && dsr.enabled !== false)
        ? `；力÷${dsr.modBase ?? 10} 余 ${(dsr.remainders || [7, 8, 9]).join("/")} 且 ${dsr.lookaheadLevels ?? 5} 级内难达整${dsr.modBase ?? 10}时，力权重→${dsr.forcedWeight ?? 5}`
        : "";
      const metaTbody = `<tbody class="step-meta">
        <tr class="w">
          <td></td>
          <td class="c-lv">权重</td>
          <td class="c-exp hint">其他 / 转职</td>
          <td class="c-cls hint">能力权重</td>
          ${ST.map((_, i) => `<td class="n">${wt[i] ?? ""}</td>`).join("")}
          <td></td>
          <td></td>
          <td class="note c-note hint">力达 5 的倍数体格+1（+3 分）${U.esc(dsrHint)}</td>
        </tr>
        ${base.vec ? `<tr class="step-base">
          <td></td>
          <td class="c-lv"><b>${U.esc(baseLvLabel)}</b></td>
          <td class="c-exp"><span class="hint">裸能力基线</span></td>
          <td class="c-cls">${base.cls ? clsLink(base.cls) : "—"}</td>
          ${cells(base.vec)}
          <td class="n"><b>${base.pts}</b></td>
          <td class="n"><b>${base.score}</b></td>
          <td class="note c-note">${U.esc(baseNote)}</td>
        </tr>` : ""}
      </tbody>`;

      // 4) 逐级 tbody（每步一个 tbody[data-key]，展开按钮置于左侧固定列，横向空间高效分配且零重排）
      const scheduledAdvExams = new Set((c.steps || []).filter(st => st.src === "plan" && st.exam && st.cls).map(st => st.cls));
      const advMinLv = RM.advExamMinLevel || 32;
      const faObj = c.l45 && c.l45.futureAdv;
      const faTopCand = faObj && Array.isArray(faObj.candidates)
        ? faObj.candidates.find(cd => cd.cls === (faObj.part1RoleTopCls || faObj.part1TopCls))
        : null;
      const faTopExam = faTopCand && faTopCand.bestExam && faTopCand.bestExam.examLv >= advMinLv
        ? { exam: faTopCand.cls, lv: faTopCand.bestExam.examLv, usedLevels: faTopCand.bestExam.advUsedLevels, pct: faTopCand.bestExam.examPct }
        : null;
      const renderGroupedNote = items => {
        const groups = RL.groupStepNoteSegments(items);
        if (!groups.length) return "";
        return `<div class="mx-note-groups">${groups.map(g => `<div class="mx-note-seg" data-note-cat="${U.esc(g.id)}"><span class="mx-note-cat">${U.esc(g.label)}</span><span class="mx-note-body">${g.items.map(it => it.html).join(" ")}</span></div>`).join("")}</div>`;
      };
      const stepTbodies = mx.stepRows.map(item => {
        const { row, s, r, isRecord, isExam, exCls, isOrigExam, rateObj, rollVal, isLowExamRoll, dynStr, floorList, floorPts, floorScore, vec, buildBonus, altGroups, altRows, ownedAltCount, needAltCount, allOthersSameOrWorse, bestOtherOwned, bestOtherUnowned, hwTradeoff, nonDomTradeoffs, opp, passExams, failTargets, examBenefit } = item;
        const isMod = Boolean(row.userModified);
        const isAutoReopt = Boolean(row.autoReoptimized && !isMod);
        const origName = s.exam ? (s.cls ? `考 ${s.cls}` : "跳过") : s.cls;
        const isTogglingDone = pc && pc.kind === "toggle-done" && pc.slug === sl && pc.key === s.key;
        const isResetStep = pc && pc.kind === "reset-step" && pc.slug === sl && pc.key === s.key;
        const checkedVal = isTogglingDone ? pc.nextChecked : row.done;
        const doneConfirmHtml = isTogglingDone
          ? `<div class="confirm-inline" style="margin-top:4px"><span>待确认：${pc.nextChecked ? "标记此步已完成" : "取消已完成标记"}？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></div>`
          : "";
        const resetStepHtml = isMod
          ? (isResetStep
              ? ` <span class="confirm-inline"><span>确认恢复原规划？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认恢复</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`
              : ` <button type="button" class="btn ghost step-reset-inline" data-reset-step>↩ 恢复</button>`)
          : "";
        const rowPromoFloorHtml = s.promoFloorVsLevel ? renderPromoFloorVsLevelHtml(s.promoFloorVsLevel, s.roll) : "";
        const highlightLowRoll = Boolean(!isRecord && !row.done && isLowExamRoll);

        // 左侧固定列展开按钮 + 右侧按种类分段的关键信息（状态 / 乱数 / 操作 / 收益 / 权重 / 取舍）
        let expCellHtml = `<span class="hint">—</span>`;
        const noteItems = [];
        let smTxt = "";
        if (isMod) noteItems.push({ cat: "status", html: `<span class="changed" title="原规划：${U.esc(origName)}">已改（原：${U.esc(origName)}）</span>${resetStepHtml}` });
        if (isAutoReopt) noteItems.push({ cat: "status", html: `<span class="tag ok" data-auto-reopt="1" title="受前步考试/改动影响自动重算；原规划：${U.esc(origName)}">⚡ 联动重算（原：${U.esc(origName)}）</span>` });
        if (row.missing) noteItems.push({ cat: "status", html: `<span class="changed">还没考到</span>` });
        if (row.fail) noteItems.push({ cat: "status", html: `<span class="changed">估计考不过</span>` });

        if (isRecord) {
          expCellHtml = `<span class="hint">已记录</span>`;
          noteItems.push({ cat: "status", html: `<span class="hint">${s.hidden ? "未记录历史步" : "观星已记录"}</span>` });
          if (rollVal != null) noteItems.push({ cat: "seed", html: isLowExamRoll ? fmtLowRollBadge(rollVal, true) : `<span class="mx-pill">判定 ${rollVal}%</span>` });
          if (isExam && exCls) noteItems.push({ cat: "gain", html: floorBadgeOf(c.name, exCls, floorList) });
        } else if (isExam) {
          if (!row.done) {
            expCellHtml = `<button type="button" class="mx-tog" data-step-toggle aria-expanded="false" title="展开全职业成长（${ownedAltCount} 已有 / ${needAltCount} 未考）与 ${passExams.length} 个可考职业">▸ 全职(${ownedAltCount}/${needAltCount})·考${passExams.length}</button>`;
          }
          if (rollVal != null) noteItems.push({ cat: "seed", html: isLowExamRoll ? fmtLowRollBadge(rollVal) : `<span class="mx-pill">判定 ${rollVal}%</span>` });
          if (exCls && rateObj && rateObj.pct != null) noteItems.push({ cat: "seed", html: `<span class="mx-pill">${fmtExamRate(rateObj, false)}</span>` });
          if (isOrigExam && s.skillSummary) noteItems.push({ cat: "seed", html: `<span class="hint">当前：${U.esc(s.skillSummary)}</span>` });
          if (isOrigExam && s.renown) noteItems.push({ cat: "seed", html: `<span class="mx-pill">名声 Lv${s.renown}</span>` });
          if (exCls && examBenefit) {
            noteItems.push({ cat: "gain", html: renderExamBenefitBlock(examBenefit, { mode: "inline", showVsDrop: true }) });
          } else if (exCls) {
            noteItems.push({ cat: "gain", html: floorBadgeOf(c.name, exCls, floorList) });
          }
          if (!exCls) {
            if (s.skipNone) noteItems.push({ cat: "action", html: `<span class="changed">无可用初级考试</span>` });
            else if (s.skipFail && s.skipFail.length) noteItems.push({ cat: "action", html: `<span class="hint">考 ${clsList(s.skipFail, " / ")} 会失败，不拿职业</span>` });
            else if (s.skipCls) noteItems.push({ cat: "action", html: `<span class="hint">仅可考 ${clsLink(s.skipCls)}（用 1 个可跳职，剩 ${s.skipLeft}）</span>` });
          }
          if (isOrigExam && s.minReqText) noteItems.push({ cat: "action", html: `<span class="changed">🎯 ${U.esc(s.minReqText)}</span>` });
          else if (isOrigExam && s.train && s.train.length) {
            noteItems.push({
              cat: "action",
              html: s.trainOk
                ? `<span class="changed">🎯 Lv${s.trainLv} 考前练：${U.esc(s.train.join("、"))}</span>`
                : `<span class="changed">缺技能：${U.esc(s.train.join("、"))}（不练，按当前率）</span>`,
            });
          }
          smTxt = !exCls ? smHint(c, s) : "";
        } else {
          if (!row.done) {
            expCellHtml = `<button type="button" class="mx-tog" data-step-toggle aria-expanded="false" title="展开其他职业成长（${ownedAltCount} 已有 / ${needAltCount} 未考）与 ${passExams.length} 个可考职业">▸ ${ownedAltCount}已有/${needAltCount}未考${passExams.length ? `·考${passExams.length}` : ""}</button>`;
          }
          if (isLowExamRoll) noteItems.push({ cat: "seed", html: fmtLowRollBadge(rollVal) });
          else if (rollVal != null) noteItems.push({ cat: "seed", html: `<span class="hint">判定 ${rollVal}%</span>` });

          const advRecsHere = [];
          if (c.l45 && c.l45.adv && row.frm === c.l45.adv.lv && !scheduledAdvExams.has(c.l45.adv.exam)) {
            advRecsHere.push({ exam: c.l45.adv.exam, lv: c.l45.adv.lv, usedLevels: c.l45.adv.usedLevels, pct: null });
          }
          if (faTopExam && row.frm === faTopExam.lv && !scheduledAdvExams.has(faTopExam.exam) && !advRecsHere.some(x => x.exam === faTopExam.exam)) {
            advRecsHere.push(faTopExam);
          }
          for (const ar of advRecsHere) {
            const advUseTxt = ar.usedLevels != null ? ` · 升级用 ${ar.usedLevels} 级` : "";
            const advPctTxt = ar.pct != null && ar.pct < 100 ? ` · 估 ${ar.pct}%` : "";
            noteItems.push({ cat: "action", html: `<a class="tag ok" href="#l45" data-adv-rec="${U.esc(ar.exam)}" title="Lv${advMinLv}→45 上级规划推荐本级考此上级职业（名声达标后可转${advPctTxt}${advUseTxt}），点击查看 #l45">⭐ 推荐转 ${U.esc(ar.exam)}${advPctTxt}</a>` });
          }

          if (buildBonus > 0) noteItems.push({ cat: "gain", html: `<span class="tag ok">体格+1（+${buildBonus}分）</span>` });
          if (!isMod && s.balanceDetail && s.balanceDetail.inlineExplain) {
            const bd = s.balanceDetail;
            noteItems.push({ cat: "gain", html: `<span class="tag warn" data-balance-switch="1">⚖️ ${U.esc(bd.shortTag || "均衡调权")}</span> <span class="hint">${U.esc(bd.inlineExplain)}</span>` });
          }
          if (dynStr && dynStr.active) {
            const curS = dynStr.curStr != null ? dynStr.curStr : (s.dynStrInfo && s.dynStrInfo.curStr);
            const dynData = (curS != null && dynStr.remainder != null && dynStr.projectedStr != null && dynStr.nextThreshold != null)
              ? `（裸力${curS}余${dynStr.remainder}，${dynStr.lookaheadLevels ?? 5}级仅到${dynStr.projectedStr}<${dynStr.nextThreshold}）`
              : "";
            const dynLbl = dynStr.baseWeight !== dynStr.weight
              ? `力权重 ${dynStr.baseWeight}→${dynStr.weight}${dynData}`
              : `力权重锁 ${dynStr.weight}${dynData}`;
            noteItems.push({ cat: "weight", html: `<span class="tag warn" data-dyn-str="${dynStr.weight}" title="${U.esc(dynStr.note || "")}">${U.esc(dynLbl)}</span>` });
          }
          const hwCoveredUnowned = Boolean(
            bestOtherUnowned && hwTradeoff && hwTradeoff.hasTradeoff &&
            hwTradeoff.unowned.some(t => bestOtherUnowned.need.some(cn => t.classes.includes(cn)))
          );
          const bestUnownedLbl = bestOtherUnowned ? RL.formatClassGroupLabel(bestOtherUnowned.need, 3) : null;
          let hasTradeoffNote = false;
          if (hwTradeoff && hwTradeoff.hasTradeoff) {
            const segs = [];
            const tipSegs = [];
            if (hwTradeoff.owned.length) {
              segs.push(`已有 ${hwTradeoff.owned.map(t => `${U.esc(t.clsShort)}(<b>${U.esc(t.diffText)}</b>${t.dScore != null ? `·${U.sgn(t.dScore)}分` : ""})`).join("、")}`);
              tipSegs.push(`已有：${hwTradeoff.owned.map(t => `${t.clsAll}(${t.diffText}${t.dScore != null ? `，${U.sgn(t.dScore)}分` : ""})`).join("；")}`);
            }
            if (hwTradeoff.unowned.length) {
              segs.push(`未考 ${hwTradeoff.unowned.map(t => `${U.esc(t.clsShort)}(<b class="${t.dScore > 0 ? "up" : ""}">${U.esc(t.diffText)}</b>${t.dScore != null ? `·${U.sgn(t.dScore)}分` : ""})`).join("、")}`);
              tipSegs.push(`未考：${hwTradeoff.unowned.map(t => `${t.clsAll}(${t.diffText}${t.dScore != null ? `，${U.sgn(t.dScore)}分` : ""})`).join("；")}`);
            }
            const hwTip = `当前选项未全包其他职业；权重≥${hwTradeoff.minWeight}（${hwTradeoff.highWeightStats.join("/")}）取舍 — ${tipSegs.join(" ｜ ")}`;
            noteItems.push({ cat: "tradeoff", html: `<span class="mx-hw-tradeoff" data-hw-tradeoff="1" title="${U.esc(hwTip)}">权≥${hwTradeoff.minWeight}取舍：${segs.join(" · ")}</span>` });
            hasTradeoffNote = true;
          }
          if (bestOtherUnowned && bestUnownedLbl && !hwCoveredUnowned) {
            noteItems.push({ cat: "tradeoff", html: `<span class="mx-pill up-pill" title="同分未考职业：${U.esc(bestUnownedLbl.full)}">未考更优：${U.esc(bestUnownedLbl.short)} ${U.sgn(bestOtherUnowned.dScore)}分</span>` });
            hasTradeoffNote = true;
          }
          const hwOwnedClsSet = new Set(((hwTradeoff && hwTradeoff.owned) || []).flatMap(t => t.classes || []));
          const hwUnownedClsSet = new Set(((hwTradeoff && hwTradeoff.unowned) || []).flatMap(t => t.classes || []));
          const buNeedClsSet = new Set((bestOtherUnowned && !hwCoveredUnowned ? bestOtherUnowned.need : []) || []);
          const extraOwnedTradeoffs = ((nonDomTradeoffs && nonDomTradeoffs.owned) || []).filter(
            t => !t.classes.every(cn => hwOwnedClsSet.has(cn))
          );
          const extraUnownedTradeoffs = ((nonDomTradeoffs && nonDomTradeoffs.unowned) || []).filter(
            t => !t.classes.every(cn => hwUnownedClsSet.has(cn) || buNeedClsSet.has(cn))
          );
          if (extraOwnedTradeoffs.length) {
            const ownHtml = extraOwnedTradeoffs
              .map(t => `<span title="已有互换职业：${U.esc(t.clsAll)}">${U.esc(t.clsShort)}（${U.esc(t.diffText)}${t.dScore != null ? ` · ${U.sgn(t.dScore)}分` : ""}）</span>`)
              .join("；");
            noteItems.push({ cat: "tradeoff", html: `<span class="hint" data-explicit-tradeoff="owned">已有互换：${ownHtml}</span>` });
            hasTradeoffNote = true;
          }
          if (extraUnownedTradeoffs.length) {
            const needHtml = extraUnownedTradeoffs
              .map(t => `<span title="同成长未考职业：${U.esc(t.clsAll)}">${U.esc(t.clsShort)}（${U.esc(t.diffText)}${t.dScore != null ? ` · ${U.sgn(t.dScore)}分` : ""}）</span>`)
              .join("；");
            noteItems.push({ cat: "tradeoff", html: `<span class="hint" data-explicit-tradeoff="unowned">未考互换：${needHtml}</span>` });
            hasTradeoffNote = true;
          }
          if (!hasTradeoffNote) {
            if (altGroups.length <= 1) {
              noteItems.push({ cat: "tradeoff", html: `<span class="hint" data-no-tradeoff="same">无（全职业同成长）</span>` });
            } else {
              noteItems.push({ cat: "tradeoff", html: `<span class="hint" data-no-tradeoff="dominated">无（所有职业相同或严格更差）</span>` });
            }
          }
        }
        const mainNote = renderGroupedNote(noteItems) + smTxt;

        // 主行（16 列固定布局）
        const lvCell = isExam ? `Lv${row.frm} ${exCls ? "考试" : "跳过"}` : `Lv${row.frm}→${row.to}`;
        const clsCell = isExam
          ? (exCls ? `<b>${clsLink(exCls)}</b>` : `<span class="mx-sk-tag">跳过</span>`)
          : `<b>${clsText(RL.eqName(row))}</b>`;
        const ptsCell = isExam ? (floorPts ? `<span class="mx-floor-chip" title="转职保底点数（独立统计）">+${floorPts}</span>` : "—") : r.cnt;
        const scCell = isExam
          ? (floorScore ? `<span class="mx-floor-chip" title="转职保底加权分（独立统计）">+${floorScore}</span>` : "—")
          : `${r.score}${buildBonus ? `<small class="mx-tg" title="含体格阈值 +${buildBonus} 分">+${buildBonus}</small>` : ""}`;

        const mainRowHtml = `<tr class="step-main${isExam ? " exam" : ""}${highlightLowRoll ? " is-low-roll" : ""}"${highlightLowRoll ? ` data-low-roll-row="${rollVal}"` : ""}>
          <td class="c-chk"><input type="checkbox" data-f="done" id="d-${U.keyOf(c, s)}"${checkedVal ? " checked" : ""} aria-label="已完成"></td>
          <td class="c-lv"><label for="d-${U.keyOf(c, s)}">${lvCell}</label></td>
          <td class="c-exp">${expCellHtml}</td>
          <td class="c-cls">${clsCell}</td>
          ${fmtStatGainCells(vec, isExam)}
          <td class="n">${ptsCell}</td>
          <td class="n">${scCell}</td>
          <td class="note c-note">${mainNote}${rowPromoFloorHtml}${doneConfirmHtml}</td>
        </tr>`;

        // 考试/跳过行下方常驻对齐的「↳ 若升级（当前已有最佳）」9 维机会成本行（仅规划步）
        const oppRowHtml = (!isRecord && isExam && opp && opp.best)
          ? `<tr class="step-opp">
              <td></td>
              <td class="c-lv"><span class="mx-sub-tag opp">↳ 若升级</span></td>
              <td class="c-exp"><span class="hint">机会成本</span></td>
              <td class="c-cls">${clsList(opp.best.classes, " / ")}</td>
              ${opp.best.vec.map(v => v ? `<td class="n mx-cell-same">+${v}</td>` : `<td class="n"></td>`).join("")}
              <td class="n">${opp.best.cnt}</td>
              <td class="n">${opp.best.score}</td>
              <td class="note c-note hint">当前已有最佳${opp.hasHigherUnowned && opp.allBest ? `；全职上限 ${clsList(opp.allBest.classes, " / ")}（${opp.allBest.cnt}点·${opp.allBest.score}分：${U.esc(opp.allBest.gains.join(" "))}）` : ""}</td>
            </tr>`
          : "";

        // 展开后的子行（已有职业与要先考试职业独立分行 + 按阶级从高到低排序 + 高密度信息）
        let subRowsHtml = "";
        if (!row.done && !isRecord) {
          const radioName = "fo-" + U.keyOf(c, s);
          const curExamCls = isExam ? exCls : "";
          const skipVal = (s.exam && s.cls) ? "exam:" : "exam";
          const skipChecked = isExam && !curExamCls;
          const curVal = isExam ? (curExamCls ? ((s.exam && s.cls === curExamCls) ? "exam" : ("exam:" + curExamCls)) : skipVal) : row.choice;

          const modBarHtml = isMod
            ? `<div class="step-mod-bar"><span>⚠️ <b>本步已手动修改</b>：当前 <b>${U.esc(isExam ? (exCls ? `考试（到 ${exCls}）` : "跳过") : `用 ${row.choice} 升级`)}</b>${row.missing ? ' <span class="changed">（还没考到）</span>' : ""}；原规划 <b>${U.esc(origName)}</b></span><button type="button" class="btn ghost" data-reset-step>↩ 恢复原规划</button></div>`
            : (isAutoReopt
                ? `<div class="step-mod-bar"><span>⚡ <b>联动重算</b>：因前步考试/改动影响，自动优化为 <b>${U.esc(isExam ? (exCls ? `考试（到 ${exCls}）` : "跳过") : `用 ${row.choice} 升级`)}</b>（原规划 ${U.esc(origName)}）</span></div>`
                : "");

          const subHdrHtml = `<tr class="step-sub step-sub-hdr">
            <td colspan="16">${modBarHtml}<div class="mx-subhdr-line"><b>其他职业成长对比</b>${isLowExamRoll ? ` ${fmtLowRollBadge(rollVal)}` : ""}<span class="hint">判定 ${rollVal ?? "—"}% · 已有 ${ownedAltCount} 组 / 未考 ${needAltCount} 组 · 点选后需点「✓ 确认」生效</span></div></td>
          </tr>`;

          let seenNeed = false;
          const altRowsHtml = altRows.map(g => {
            const isNeed = g.kind === "need";
            const isNeedFirst = isNeed && !seenNeed && ownedAltCount > 0;
            if (isNeed) seenNeed = true;
            const stateTag = g.isCurrent
              ? `<span class="tag ok">当前</span>`
              : (isNeed ? `<span class="mx-sub-tag need">要先考试</span>` : `<span class="mx-sub-tag own">已有</span>`);
            const clsLabel = isNeed
              ? `<span class="need">${clsList(g.classes, " / ")}</span>`
              : clsList(g.classes, " / ");
            const ptsDelta = (!g.isCurrent && g.dCnt != null && g.dCnt !== 0)
              ? `<small class="${g.dCnt > 0 ? "ok" : "bad"}"> ${U.sgn(g.dCnt)}</small>` : "";
            const scDelta = (!g.isCurrent && g.dScore != null && g.dScore !== 0)
              ? `<small class="${g.dScore > 0 ? "ok" : "bad"}"> ${U.sgn(g.dScore)}</small>` : "";

            // 左侧 c-exp 列放高辨识度分差徽标，一眼扫清优劣
            let deltaBadge = "";
            if (g.isCurrent) {
              deltaBadge = `<span class="tag ok">当前选择</span>`;
            } else if (g.dScore != null) {
              const cls = g.dScore > 0 ? "up" : g.dScore < 0 ? "dn" : "eq";
              const txt = g.dScore === 0 && (g.dCnt || 0) === 0
                ? "同分"
                : `${U.sgn(g.dScore)}分${g.dCnt ? ` / ${U.sgn(g.dCnt)}点` : ""}`;
              deltaBadge = `<span class="mx-delta-pill ${cls}">${txt}</span>`;
            } else {
              deltaBadge = `<span class="mx-delta-pill eq">${g.score}分 · ${g.cnt}点</span>`;
            }

            // 右侧 c-note 列仅放增量决策信息（左侧 9 列已完整展示绝对加点，不再重复）
            let diffSummary = "";
            if (g.isCurrent) {
              const curBestUnownedLbl = bestOtherUnowned ? RL.formatClassGroupLabel(bestOtherUnowned.need, 3) : null;
              diffSummary = (bestOtherUnowned && curBestUnownedLbl)
                ? `<span class="mx-pill up-pill" title="同分未考职业：${U.esc(curBestUnownedLbl.full)}">未考最高 ${U.esc(curBestUnownedLbl.short)} ${U.sgn(bestOtherUnowned.dScore)}分</span>`
                : `<span class="hint">已达本步最高</span>`;
            } else if (g.diffVec) {
              const parts = [
                ...ST.map((k, i) => g.diffVec[i] > 0 ? `<span class="sdiff up">${k}+${g.diffVec[i]}</span>` : "").filter(Boolean),
                ...ST.map((k, i) => g.diffVec[i] < 0 ? `<span class="sdiff dn">${k}${g.diffVec[i]}</span>` : "").filter(Boolean),
              ];
              const diffPart = parts.length ? parts.join(" ") : `<span class="sdiff eq">加点相同</span>`;
              let passTag = "";
              if (isNeed && g.passInfo) {
                const pi = g.passInfo;
                const pLbl = pi.label || RL.formatClassGroupLabel(pi.classes || [pi.cls], 3);
                const trRk = pi.trainRanks ?? RL.inferTrainRanks(pi);
                const trPrefix = trRk === 0 ? "0训 " : "";
                const pTxt = pi.curPct != null && pi.pct != null && pi.curPct < pi.pct
                  ? `估 ${pi.pct}%（不练 ${pi.curPct}%）`
                  : (pi.pct != null ? `估 ${pi.pct}%` : "可考");
                passTag = ` <span class="mx-pill" title="本步直接改考可选：${U.esc(pLbl.full)}">本步可考 ${U.esc(pLbl.short)} · ${trPrefix}${pTxt}</span>`;
              }
              diffSummary = `<div class="mx-alt-info">${diffPart}${passTag}</div>`;
            } else {
              const absStr = (g.gains && g.gains.length) ? g.gains.join(" ") : "—";
              diffSummary = `<span class="hint">${U.esc(absStr)}</span>`;
            }
            const altPickLbl = `用 ${g.val} 升级${isNeed ? `（要先考试到 ${g.val}）` : ""}`;
            return `<tr class="step-sub step-alt${g.isCurrent ? " is-cur" : ""}${isNeed ? " is-need" : " is-own"}${isNeedFirst ? " is-need-first" : ""}" data-alt-kind="${g.kind}">
              <td class="c-chk"><label class="mx-rad-cell"><input type="radio" name="${radioName}" value="${U.esc(g.val)}" data-f="pick" data-pick-label="${U.esc(altPickLbl)}"${isNeed ? ' data-need="1"' : ""}${g.isCurrent ? " checked" : ""} aria-label="改用 ${U.esc(g.val)} 升级"></label></td>
              <td class="c-lv">${stateTag}</td>
              <td class="c-exp">${deltaBadge}</td>
              <td class="c-cls">${clsLabel}</td>
              ${fmtAltStatCells(g)}
              <td class="n">${g.cnt}${ptsDelta}</td>
              <td class="n"><b>${g.score}</b>${scDelta}</td>
              <td class="note c-note">${diffSummary}</td>
            </tr>`;
          }).join("");

          const applyLvLabel = isExam ? `Lv${row.frm}（${exCls ? "考试" : "跳过"}）` : `Lv${row.frm}→${row.to}`;
          const makeApplyBar = extraCls => `<div class="confirm-inline mx-apply-bar${extraCls ? " " + extraCls : ""}" data-apply-bar style="display:none"><button type="button" class="btn pri" data-apply data-cur="${U.esc(curVal)}" data-lv="${U.esc(applyLvLabel)}">✓ 确认更改</button><button type="button" class="btn ghost" data-apply-cancel data-cur="${U.esc(curVal)}">取消</button></div>`;

          // 转职数据子面板（固定列宽防重排，判定值置顶展示一次，避免每行重复）
          const hasAdvExam = passExams.some(e => e.tier === "上级");
          const advSuffix = hasAdvExam ? " · 含上级职业" : "";
          const examRollNote = s.roll != null ? ` · 判定 ${s.roll}%` : "";
          const examTableRows = passExams.map(e => {
            const val = (s.exam && s.cls === e.cls) ? "exam" : ("exam:" + e.cls);
            const checked = isExam && curExamCls === e.cls;
            const tierBadge = e.tier === "上级" ? `<span class="tag warn">上级</span> ` : "";
            const trainTxt = e.train && e.train.length ? U.esc(e.train.join("、")) : `<span class="ok">0 训练已达标</span>`;
            return `<tr class="mx-ex-row${checked ? " is-cur" : ""}">
              <td class="mx-ex-rad-col"><label class="mx-rad-cell"><input type="radio" name="${radioName}" value="${U.esc(val)}" data-f="pick" data-pick-label="${U.esc(`考试（到 ${e.cls}）`)}"${checked ? " checked" : ""} aria-label="改考 ${U.esc(e.cls)}"></label></td>
              <td class="mx-ex-pick">${tierBadge}考试（到 ${clsLink(e.cls)}）</td>
              <td>${e.tier ? `<span class="mx-tier-pill">${U.esc(e.tier)}</span>` : "—"}</td>
              <td>${e.pct != null ? fmtExamRate(e, false, false) : "待实测"}</td>
              <td class="note">${trainTxt}</td>
              <td class="note">${floorBadgeOf(c.name, e.cls, e.floor)}</td>
            </tr>`;
          }).join("");

          const examFold = passExams.length
            ? `<details class="exam-pick-fold"${isExam && curExamCls ? " open" : ""}>
                <summary>${isExam && curExamCls ? `当前：考试（到 ${U.esc(curExamCls)}）· 全部 ${passExams.length} 个可考职业${advSuffix}${examRollNote}` : `🎯 改为考试（不升级 · ${passExams.length} 个可考职业${advSuffix}${examRollNote}）`}</summary>
                <div class="mx-exam-tbl-wrap"><table class="mx-exam-tbl">
                  <colgroup><col style="width:32px"><col style="width:22%"><col style="width:60px"><col style="width:20%"><col style="width:auto"><col style="width:18%"></colgroup>
                  <thead><tr><th class="mx-ex-rad-col">选</th><th>转职目标</th><th>阶级</th><th>估计成功率</th><th>所需训练</th><th>转职保底</th></tr></thead>
                  <tbody>${examTableRows}</tbody>
                </table></div>
                ${makeApplyBar("mx-exam-apply-bar")}
              </details>`
            : "";

          const stepSeedBestTxt = opp && opp.best
            ? ` · 若升级最高 ${opp.best.cnt}点·${opp.best.score}分（${U.esc((opp.best.gains || []).join(" ") || "—")}）`
            : "";
          const skipOpt = `<label class="opt mx-skip-opt"><input type="radio" name="${radioName}" value="${U.esc(skipVal)}" data-f="pick" data-pick-label="跳过"${skipChecked ? " checked" : ""}><span><span class="oc">跳过</span>　本步不升级${s.roll != null ? `（判定 ${s.roll}%${stepSeedBestTxt}）` : ""}</span></label>`;

          const failHintHtml = failTargets.length
            ? `<div class="hint" style="margin-top:4px">本步考不过：${failTargets.map(e => `<b>${clsLink(e.cls)}</b>（${fmtExamRate(e, false)} ≤ 判定 ${s.roll ?? "—"}% · ${floorBadgeOf(c.name, e.cls, e.floor)}）`).join("、")}</div>`
            : "";

          const baseG = !isExam ? (altGroups.find(g => g.isCurrent) || null) : null;
          const shortcuts = (!isExam && w) ? RL.collectEarlyExamShortcuts(c, w, s, baseG, row.ownedBefore, ST) : [];
          const bestDSc = shortcuts.length ? shortcuts[0].dScore : 0;
          const earlyHtml = shortcuts.length
            ? `<details class="early-exam-fold"><summary>⚡ 想换本步更高的未考职业？（${shortcuts.length} 职更优，最高 ${U.sgn(bestDSc)} 分）</summary><div class="early-exam-body"><div class="hint" style="margin-bottom:6px">将前面最差乱数改为考试 + 本步切至该职升级，点选后先预览两步联动修改再确认。</div><div class="early-exam-btns">${shortcuts.map(sc => {
                const gainTxt = `${sc.diffText}（${U.sgn(sc.dCnt)}点 · ${U.sgn(sc.dScore)}分）`;
                const trRk = sc.trainRanks ?? RL.inferTrainRanks(sc.slot);
                const trBadge = trRk === 0 ? "0训 · " : (sc.curPass ? `0训可过（满100%需练${trRk}段） · ` : `需练${trRk}段 · `);
                const needTr = sc.slot.curPct != null && sc.slot.pct != null && sc.slot.curPct < sc.slot.pct;
                const pctTxt = sc.slot.pct != null ? (needTr ? `估 ${sc.slot.pct}%（当前不练 ${sc.slot.curPct}%） / ` : `估 ${sc.slot.pct}% / `) : "";
                const previewDesc = `① 前置最差乱数 Lv${sc.slot.lv}（原升级 ${sc.slot.score} 分）→ 考试「${sc.cls}」（${trBadge}${pctTxt}判定 ${sc.slot.roll}%）；② 本步 Lv${row.frm}→${row.to} → 用「${sc.cls}」升级（${gainTxt}）。`;
                return `<button type="button" class="btn ghost" data-early-exam-stage data-early-exam-key="${U.esc(sc.slot.key)}" data-early-exam-cls="${U.esc(sc.cls)}" data-use-key="${U.esc(s.key)}" data-early-desc="${U.esc(previewDesc)}"><span>🎯 改用 <b>${U.esc(sc.cls)}</b>（本步 <b class="ok">${U.esc(sc.diffText)}</b> · ${U.sgn(sc.dScore)}分 · ${U.esc(trRk === 0 ? "0训" : `练${trRk}段`)}）← 占 Lv${sc.slot.lv}（${sc.slot.score}分，${pctTxt}判 ${sc.slot.roll}%）</span></button>`;
              }).join("")}</div><div class="early-exam-confirm" data-early-confirm-box style="display:none"></div></div></details>`
            : "";

          const panelRowHtml = `<tr class="step-sub step-exam-row">
            <td colspan="16">
              <div class="mx-panel-box">
                <div class="mx-panel-top">${skipOpt}${makeApplyBar("mx-top-apply-bar")}</div>
                ${examFold}
                ${failHintHtml}
                ${earlyHtml}
              </div>
            </td>
          </tr>`;

          subRowsHtml = subHdrHtml + altRowsHtml + panelRowHtml;
        }

        return `<tbody class="step-grp${row.done ? " done" : ""}${isExam ? " isx" : ""}" data-key="${U.esc(s.key)}">
          ${mainRowHtml}
          ${oppRowHtml}
          ${subRowsHtml}
        </tbody>`;
      }).join("");

      // 5) 合计与终点能力表尾（16 列对齐；剩余加权分拆出 9 维属性分 + 体格分，保证基线 + 属性分 === 终点）
      const rm = mx.remain;
      const end = mx.endRow;
      const floorFootNote = rm.floorPts > 0
        ? `；另有转职保底 +${rm.floorPts} 点 / +${rm.floorScore} 分（独立统计，不混入下方升级合计）`
        : "";
      const rmScoreHtml = rm.tg
        ? `+${rm.statScore}<small class="mx-tg" title="含体格阈值 +${rm.tg} 分（总计 +${rm.score} 分）">+${rm.tg}</small>`
        : `+${rm.statScore}`;
      const footTbody = `<tbody class="step-foot">
        <tr class="sum">
          <td></td>
          <td colspan="3">剩余升级合计（再升 ${rm.levels} 级）</td>
          ${cells(rm.vec, true)}
          <td class="n">+${rm.cnt}</td>
          <td class="n">${rmScoreHtml}</td>
          <td class="note c-note">每级平均 ${rm.avgPts.toFixed(1)} 点${rm.tg ? `（9 维 +${rm.statScore} 分 + 体格阈值 +${rm.tg} 分 = +${rm.score} 分）` : ""}${floorFootNote}</td>
        </tr>
        ${end ? `<tr class="sum">
          <td></td>
          <td colspan="3">终点 Lv${end.lv} ${end.isBare ? "裸能力" : "预测能力"}</td>
          ${cells(end.vec)}
          <td class="n">${end.pts}</td>
          <td class="n">${end.score}</td>
          <td class="note c-note">9 维裸能力总和（= 基线 + 剩余升级合计；不含职业补正、▲加成与转职保底）</td>
        </tr>` : ""}
      </tbody>`;

      const colgroupHtml = `<colgroup>
        <col class="col-chk">
        <col class="col-lv">
        <col class="col-exp">
        <col class="col-cls">
        ${ST.map(() => '<col class="col-st">').join("")}
        <col class="col-pts">
        <col class="col-sc">
        <col class="col-note">
      </colgroup>`;

      return `<div class="fullwrap">
        ${examSummaryHtml}
        ${toolbarHtml}
        <div class="mx-table-wrap"><table class="plan-matrix plan-sticky-tbl">
          ${colgroupHtml}
          <thead><tr>
            <th class="c-chk" title="已完成">✓</th>
            <th class="c-lv">等级</th>
            <th class="c-exp">其他 / 转职</th>
            <th class="c-cls">职业</th>
            ${thStats}
            <th class="n">点数</th>
            <th class="n">加权分</th>
            <th class="c-note">关键信息</th>
          </tr></thead>
          ${metaTbody}
          ${stepTbodies}
          ${footTbody}
        </table></div>
      </div>`;
    }

    function examBox(c, s) {
      const v = verdictOf(c, s), n = RL.examName(s);
      const verdict = v.pass == null ? "" : v.pass ? `<span class="ok">✓ 能过${n ? "，拿到" + clsLink(n) : ""}</span>`
        : `<span class="bad">✗ 会失败${n ? "，拿不到" + clsLink(n) + "，后面用它的步骤要改" : "，没关系，只当跳过"}</span>`;
      const curP = s.curPct != null ? s.curPct : s.pct;
      const skHint = s.skillSummary ? `（当前：${U.esc(s.skillSummary)}）` : "";
      const minHint = s.minReqText ? `<div class="changed" style="margin-top:3px">🎯 ${U.esc(s.minReqText)}</div>` : "";
      return `<div class="exambox"><div>判定值 <b>${s.roll}%</b>：游戏里显示的成功率要<b>高于</b>它才能过。过不过种子都前进一步。${curP != null ? ` 按${shotLabel}当前技能和考试等级预估显示 <b>${curP}%</b>${skHint}${curP > s.roll ? "，当前能过" : "，当前过不了"}。` : ""}${n ? ` · ${floorBadgeOf(c.name, n, s.floor)}` : ""}</div>${minHint}
        <div class="exam-chance-row"><label>游戏显示 <input type="number" min="0" max="100" step="0.01" data-f="chance-draft" id="ch-${U.keyOf(c, s)}" value="${v.ch ?? ""}" aria-label="游戏显示的考试成功率">%</label>
          <button type="button" class="btn ghost" data-chance-save>✓ 确认保存</button>${v.ch != null ? `<button type="button" class="btn ghost" data-chance-clear>清除</button>` : ""} ${verdict}</div></div>`;
    }

    function routesBox(c, w, row) {
      const s = row.s, rt = s.routes;
      if (!rt || !s.opts || !s.opts.length) return "";
      const idx = w.rows.indexOf(row);
      let prev = w.cur;
      for (let i = idx - 1; i >= 0; i--) { const x = w.rows[i]; if (!x.r.exam) { prev = x.choice; break; } }
      const ownedNow = new Set(row.ownedBefore || []);
      const stepOpts = row.effOpts || s.opts;
      const own = stepOpts.filter(g => (g.classes || []).some((cn, i) => RL.isClassOwnedAtStep(cn, i, g, ownedNow)));
      const g1 = own.find(g => g.classes.includes(prev));
      const pick = row.r.exam ? (RL.examName(s) ? 3 : 4) : (g1 && g1.classes.includes(row.choice) ? 1 : 2);
      const pickedGrp = pick === 2 ? own.find(g => g.classes.includes(row.choice)) : null;
      const g2 = pickedGrp || own.filter(g => g !== g1).sort((a, b) => b.score - a.score)[0];
      const best = own.length ? Math.max(...own.map(g => g.score)) : 0;
      const sw2 = pick === 2 ? RL.classifyClassSwitch(row, prev, c) : null;
      const prob = e => e.pct == null ? `成功率未知（需 > ${rt.roll}%）`
        : `${fmtExamRate(e, true)} · 本种子<b class="${e.pass ? "ok" : "bad"}">${e.pass ? "过" : "不过"}</b>`;
      const gline = g => g ? `${U.esc(g.gains.join(" ") || "—")}（${U.PW(g.cnt, g.score)}）` : "—";
      const pn = RL.examName(s) || "";
      const ex = [...rt.exams.filter(e => e.cls === pn), ...rt.exams.filter(e => e.cls !== pn)];
      const passEx = ex.filter(e => e.pass || e.cls === pn);
      const failEx = ex.filter(e => !e.pass && e.cls !== pn);
      const fmtExLine = e => {
        const flBadge = floorBadgeOf(c.name, e.cls, null, true);
        const flTxt = flBadge ? ` · ${flBadge}` : "";
        return `${e.cls === pn ? "<b>" : ""}${clsLink(e.cls)}${e.cls === pn ? "</b>" : ""}（${U.esc(e.tier)}）：${prob(e)}${flTxt}`;
      };
      const exBody = !ex.length
        ? "无可考新职业"
        : `${passEx.map(fmtExLine).join("<br>")}${failEx.length ? `<details class="more" style="margin-top:3px"><summary>其余 ${failEx.length} 职本种子不过</summary><div class="hint" style="margin-top:3px">${failEx.map(fmtExLine).join("<br>")}</div></details>` : ""}`;
      const basic = rt.exams.find(e => e.tier === "初级");
      const gap = Math.round((rt.avg15 - best) * 10) / 10;
      const tierKey = (RM.skipRule && RM.skipRule[c.tier]) ? c.tier : (c.tier === "P0" ? "P0" : c.tier === "P3" ? "P3" : "P2");
      const sr = (RM.skipRule && (RM.skipRule[tierKey] || RM.skipRule.other)) || null;
      const ruleTxt = sr ? `（本档跳过线：≤${sr.cap} 分${sr.or ? " 或 " : " 且 "}低于后 15 级均值 ≥${Math.round(sr.pct * 100)}%）` : "";
      const basicGold = (RM.permitGold && RM.permitGold["初级"]) || 300;
      const li = (n, t, body) => `<li class="${pick === n ? "pk" : ""}"><span class="rn">${n}</span><div><b>${t}</b>${pick === n ? ' <span class="tag">规划</span>' : ""}<div>${body}</div></div></li>`;
      let opt2Tail = "";
      if (g1 && g2) {
        const dsc = g2.score - g1.score;
        if (pick === 2 && dsc <= 0) {
          const rTxt = (sw2 && (sw2.reasonSummary || sw2.reasonTag)) || "规划改选";
          opt2Tail = `（原始分 ${U.sgn(dsc)} · ${U.esc(rTxt)}）`;
        } else if (pick !== 2 && dsc < 0) {
          opt2Tail = `（比正常低 ${-dsc} 分）`;
        } else if (pick !== 2 && dsc === 0) {
          opt2Tail = "（与正常同分）";
        }
      }
      const isOpen = row === w.rows.find(r => !r.done);
      const buildRoutesBody = () => `<ol class="rts">
        ${li(1, `正常（${prev ? clsLink(prev) : "当前职业"}）`, g1 ? gline(g1) : "当前职业不在已有职业里")}
        ${li(2, "换职（切已有职业，0 金币 · 不耗乱数）", g2 ? `${clsList(g2.classes.filter((x, i) => RL.isClassOwnedAtStep(x, i, g2, ownedNow)), " / ")}：${gline(g2)}${opt2Tail}` : "无其他已有职业")}
        ${li(3, "考试（考新职业，本级不升级）", exBody)}
        ${li(4, `跳过（${basicGold}G 初级手形，本级不升级）`, `${basic ? `用${clsLink(basic.cls)}考试：${prob(basic)}，过否皆可` : `任意初级考试跳过：判定 ${rt.roll}%，过否皆可`}<br>本级最高 ${best} 分，后 15 级均值 ${rt.avg15}（10 级 ${rt.avg10}），${gap > 0 ? `低 ${gap} 分（${Math.round(100 * gap / rt.avg15)}%）` : `高 ${-gap} 分`}${ruleTxt}`)}
      </ol>`;
      return `<details class="more routes"${isOpen ? " open" : ""}><summary>这一级的四种走法</summary>${isOpen ? buildRoutesBody() : lazySlot(buildRoutesBody)}</details>`;
    }

    function stateHtml(c, w) {
      const ci = w.ci, all = [...new Set([...c.owned, ...c.classChoices])];
      const sl = U.slug(c);
      const curSelected = w.cur || ci.curClass || c.curClass || "";
      const curPool = [...new Set([...(ci.owned || []), ...(curSelected ? [curSelected] : [])])];
      const buildStateBody = () => `<div class="state" data-state-form="${U.esc(sl)}">
        <div class="toolbar" style="gap:12px">
          <label>当前 Lv <input type="number" min="1" max="99" data-sf="level" id="lv-${sl}" value="${ci.level ?? ""}" style="width:64px"></label>
          <label>当前职业 <select data-sf="curClass" id="curcls-${sl}">${curPool.map(k => `<option value="${U.esc(k)}"${curSelected === k ? " selected" : ""}>${U.esc(k)}</option>`).join("")}</select></label>
        </div>
        <div><h4>已有职业</h4><div class="ownd">${all.map(k => `<label><input type="checkbox" data-sf="owned" value="${U.esc(k)}"${ci.owned.includes(k) ? " checked" : ""}>${U.esc(k)}</label>`).join("")}</div></div>
        <div><h4>技能等级</h4><div class="skg">${SKILLS.map(k => `<label>${U.esc(k)}<select data-sf="skill" data-k="${U.esc(k)}" id="sk-${sl}-${U.esc(k)}"><option value="">—</option>${U.RANKS.map(r => `<option${ci.skills[k] === r ? " selected" : ""}>${r}</option>`).join("")}</select></label>`).join("")}</div></div>
        <div class="state-confirm-bar" data-state-bar>
          <span class="hint" data-state-hint>修改后需点击右侧确认键才会保存。</span>
          <button type="button" class="btn pri" data-state-save="${U.esc(sl)}" disabled>✓ 确认保存改动</button>
          <button type="button" class="btn ghost" data-state-cancel="${U.esc(sl)}" style="display:none">取消还原</button>
        </div>
      </div>`;
      return `<details class="more"><summary>更新等级、职业、技能</summary>${lazySlot(buildStateBody)}</details>`;
    }

    // ---------- 1. 下一步 ----------
    function viewNext() {
      const pc = state.pendingConfirm;
      const visibleChars = RL.sortCharsByTier(CH.filter(c => !focus || U.slug(c) === focus), RM.currentLord);
      const summaryRows = RL.summarizeNextActions(visibleChars, prog, info, walkOf, REASONS, OPTS);
      const orderedRows = RL.sortNextActionsByUrgency(summaryRows, RM.currentLord);
      const orderedChars = orderedRows.map(r => r.char);
      const sumByName = new Map(orderedRows.map(r => [r.name, r]));

      const isConfirmingDone = (slug, key, scope) =>
        Boolean(pc && pc.kind === "done-step" && pc.slug === slug && pc.key === key && pc.scope === scope);
      const isConfirmingSwitch = (slug, toCls, scope) =>
        Boolean(pc && pc.kind === "switch-class" && pc.slug === slug && pc.toCls === toCls && pc.scope === scope);

      const renderDoneAction = (slug, key, label, scope, btnText, extraCls = "pri") => {
        if (!key) return `<span class="hint">全部完成</span>`;
        if (isConfirmingDone(slug, key, scope)) {
          return `<span class="confirm-inline"><span>确认完成「<b>${U.esc(label)}</b>」？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认完成</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`;
        }
        return `<button type="button" class="btn ${extraCls} next-done-btn" data-stage-done data-done-slug="${U.esc(slug)}" data-done-key="${U.esc(key)}" data-done-label="${U.esc(label)}" data-done-scope="${U.esc(scope)}">${U.esc(btnText || "✓ 做完此步")}</button>`;
      };

      const renderSwitchOnlyAction = (slug, toCls, lv, label, scope, btnText, extraCls = "pri") => {
        if (!toCls) return "";
        if (isConfirmingSwitch(slug, toCls, scope)) {
          return `<span class="confirm-inline"><span>确认仅换职「<b>${U.esc(label)}</b>」（未升级${lv != null ? `，仍为 Lv${lv}` : ""}）？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认已换职</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`;
        }
        return `<button type="button" class="btn ${extraCls} next-done-btn next-sw-btn" data-stage-switch data-switch-slug="${U.esc(slug)}" data-switch-cls="${U.esc(toCls)}" data-switch-lv="${lv != null ? lv : ""}" data-switch-label="${U.esc(label)}" data-switch-scope="${U.esc(scope)}" title="仅确认已将当前职业切为 ${U.esc(toCls)}（不升级，等级保持 Lv${lv ?? "?"}）">${U.esc(btnText || `⇄ 已换职 ${toCls}`)}</button>`;
      };

      const alertRows = [];
      const optAlertRows = [];
      for (const c of orderedChars) {
        const w = walkOf(c), nx = w.rows.filter(r => !r.done);
        if (!nx.length) continue;
        const sl = U.slug(c);
        const a = `<a href="#next" data-go="${sl}">${U.esc(U.shortName(c.name))}</a>`;
        const first = nx[0], s = first.s;
        const sr = sumByName.get(c.name);
        const actLabel = (sr && sr.firstActionLabel) || (first.r.exam ? RL.stepName(s, first) : `Lv${first.frm}→${first.to}`);
        if (first.r.exam) {
          const n = first.r.examCls != null ? first.r.examCls : RL.examName(s), v = verdictOf(c, s);
          const firstSeedBest = RL.examSeedOpportunityCost(s, first.ownedBefore);
          const seedHint = firstSeedBest ? ` 若升级：${fmtSeedBestInline(c.name, firstSeedBest)}。` : "";
          const alertExBen = n
            ? ((sr && sr.immediate && sr.immediate.examBenefit) || RL.resolveExamBenefit(c, s, REASONS, OPTS, n, first.frm))
            : null;
          const benHtml = alertExBen ? renderExamBenefitBlock(alertExBen, { mode: "compact", showVsDrop: true }) : "";
          if (v.pass === false && n) {
            alertRows.push(["bad", `${a}：考${clsLink(n)}会失败（实测 ${v.ch}% ≤ 判 ${s.roll}%），需先练技能。${seedHint}${benHtml}`]);
          } else {
            const doneUi = renderDoneAction(sl, s.key, `${U.shortName(c.name)} ${actLabel}`, "alert", n ? "✓ 完成考试" : "✓ 完成跳过");
            alertRows.push(["must", `${a}：先${n ? "考 " + clsLink(n) : "跳过"}再升级（否则种子错位）。${seedHint} ${doneUi}${benHtml}`]);
          }
        } else if (sr && sr.immediate && sr.immediate.kind === "switch") {
          const swLabel = `${U.shortName(c.name)} ${sr.immediate.fromCls} → ${sr.immediate.cls}`;
          const upLabel = `${U.shortName(c.name)} 升至 Lv${sr.immediate.to}（${sr.immediate.cls}）`;
          const alertActUi = isConfirmingSwitch(sl, sr.immediate.cls, "alert")
            ? renderSwitchOnlyAction(sl, sr.immediate.cls, sr.immediate.lv, swLabel, "alert", `⇄ 已换职 ${sr.immediate.cls}`)
            : (isConfirmingDone(sl, s.key, "alert")
                ? renderDoneAction(sl, s.key, upLabel, "alert", `✓ 已升至 Lv${sr.immediate.to}`, "ghost")
                : `${renderSwitchOnlyAction(sl, sr.immediate.cls, sr.immediate.lv, swLabel, "alert", `⇄ 已换职 ${sr.immediate.cls}`)} ${renderDoneAction(sl, s.key, upLabel, "alert", `✓ 已升至 Lv${sr.immediate.to}`, "ghost")}`);
          const swInline = renderSwitchBenefitInline(sr.immediate.switchInfo, { className: "hint", prefix: " · " });
          alertRows.push(["must", `${a}：先换职 ${clsLink(sr.immediate.fromCls)} → ${clsLink(sr.immediate.cls)}，再升 Lv${sr.immediate.lv}→${sr.immediate.to}${swInline} ${alertActUi}`]);
        } else if (sr && sr.immediate && sr.immediate.optionalSwitch) {
          const opt = sr.immediate.optionalSwitch;
          const gainsTxt = Array.isArray(sr.immediate.gains) && sr.immediate.gains.length
            ? ` · ${U.esc(sr.immediate.gains.join(" "))}（${U.PW(sr.immediate.cnt, sr.immediate.score)}）`
            : "";
          const optSwUi = renderSwitchOnlyAction(sl, opt.toCls, sr.immediate.lv, `${U.shortName(c.name)} ${opt.fromCls} → ${opt.toCls}`, "alert-opt", `⇄ 仅换职 ${opt.toCls}`, "ghost");
          optAlertRows.push(["opt", `${a}：Lv${sr.immediate.lv}→${sr.immediate.to} ${clsLink(opt.fromCls)} 与 ${clsLink(opt.toCls)} 同成长${gainsTxt}（可换，刷精通再切）。 ${optSwUi}`]);
        }
        const miss = nx.find(r => r.missing);
        if (miss) {
          const hasManual = w.rows.some(r => r.choice !== RL.recOf(r.s));
          const isResetting = pc && pc.kind === "reset-char" && pc.slug === sl && pc.scope === "alert";
          const resetUi = hasManual
            ? (isResetting
                ? ` <span class="confirm-inline"><span>确认恢复 ${U.esc(U.shortName(c.name))} 为原规划？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认恢复</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`
                : ` <button type="button" class="btn ghost" data-stage-reset-char="${U.esc(sl)}" data-reset-scope="alert">↩ 恢复规划</button>`)
            : "";
          const reasonHint = hasManual
            ? "本地手动改选跳过了前置考试。"
            : "前置考试未通过或未安排。";
          alertRows.push(["bad", `${a}：Lv${miss.frm}→${miss.to} 缺${clsLink(miss.choice)}（${reasonHint}）${resetUi}`]);
        }
        for (const row of nx.slice(0, 4)) {
          if (!row.r.exam || !RL.examName(row.s)) continue;
          const v = verdictOf(c, row.s);
          if (v.pass == null && row.s.pct != null && row.s.pct < 100 && row.s.roll >= row.s.pct - 20) {
            alertRows.push([row.s.roll >= row.s.pct ? "bad" : "warn", `${a}：${clsLink(row.s.cls)} 判 ${row.s.roll}%，${fmtExamRate(row.s, false)} · ${row.s.roll >= row.s.pct ? "考不过" : "险过，建议提前实测"}。`]);
          }
        }
      }
      if (!alertRows.length) alertRows.push(["ok", "当前无必须立刻停下或高风险步骤，可直接按表升级。"]);
      for (const optRow of optAlertRows) alertRows.push(optRow);

      const fmtLevelsToAction = row => {
        const d = row.levelsToAction;
        if (d === 0) {
          if (row.immediate && row.immediate.kind === "missing") {
            return `<span class="sev bad next-urg-badge">缺职业</span><span class="next-sub">Lv${row.curLv ?? "?"}</span>`;
          }
          return `<span class="sev warn next-urg-badge">当级</span><span class="next-sub">Lv${row.curLv ?? "?"}</span>`;
        }
        if (d != null && d === 1) {
          return `<span class="sev warn next-urg-badge">1 级后</span><span class="next-sub">Lv${row.nextStop.lv}</span>`;
        }
        if (d != null && d <= 3) {
          return `<span class="sev soon next-urg-badge">${d} 级后</span><span class="next-sub">Lv${row.nextStop.lv}</span>`;
        }
        if (d != null) {
          return `<span class="sev ok next-urg-badge">${d} 级后</span><span class="next-sub">Lv${row.nextStop.lv}</span>`;
        }
        if (row.remainingCount > 0) {
          return `<span class="sev ok next-urg-badge">直升终点</span><span class="next-sub">→ Lv${row.endLevel ?? "?"}</span>`;
        }
        return `<span class="hint next-urg-badge">已完成</span><span class="next-sub">Lv${row.endLevel ?? "?"}</span>`;
      };

      const fmtImmediate = (im, charName, curClass) => {
        const sb = im.seedBest && im.seedBest.best
          ? `<span class="next-sub">若升级：${fmtSeedBestInline(charName, im.seedBest)}</span>`
          : "";
        const lvGainText = Array.isArray(im.gains) && im.gains.length
          ? `<b>${U.esc(im.gains.join(" "))}</b>（${U.PW(im.cnt, im.score)}）`
          : "";
        const lvGainHtml = lvGainText
          ? `<span class="next-sub" data-next-gains>${lvGainText}</span>`
          : "";
        const lowRollHtml = im.isLowExamRoll && im.roll != null
          ? `<span class="next-sub"><span class="low-roll-badge" data-low-exam-roll="1" title="本步转职乱数 ${im.roll}% < 20%，低成功率考试可直接偷考过关！">⚡ 低乱数 ${im.roll}% (&lt;20%)</span></span>`
          : "";
        if (im.kind === "exam") {
          const benHtml = im.examBenefit ? renderExamBenefitBlock(im.examBenefit, { mode: "compact", showVsDrop: true }) : "";
          return `<span class="sev warn">必须考试</span> <b>Lv${im.lv} ${clsLink(im.cls)}</b>${im.roll != null ? `<span class="next-sub">${im.isLowExamRoll ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡ 判 ${im.roll}% (&lt;20%)</span>` : `判 ${im.roll}%`}${im.pct != null ? ` / ${fmtExamRate(im, false)}` : ""}</span>` : ""}${sb}${benHtml}`;
        }
        if (im.kind === "skip") return `<span class="sev warn">必须跳过</span> <b>Lv${im.lv}</b>${im.roll != null ? `<span class="next-sub">任意初级考 · ${im.isLowExamRoll ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡ 判 ${im.roll}% &lt;20%</span>` : `判 ${im.roll}%`}</span>` : ""}${sb}`;
        if (im.kind === "switch") {
          const upLine = lvGainText
            ? `<span class="next-sub" data-next-gains>升 Lv${im.lv}→${im.to}：${lvGainText}</span>`
            : `<span class="next-sub">升 Lv${im.lv}→${im.to}</span>`;
          const diffLine = renderSwitchBenefitInline(im.switchInfo, { className: "next-sub" });
          return `<span class="sev warn">必须换职</span> <b>${clsLink(im.fromCls)} → ${clsLink(im.cls)}</b>${upLine}${diffLine}${lowRollHtml}`;
        }
        if (im.kind === "missing") return `<span class="sev bad">缺职业</span> <b>先考 ${clsLink(im.cls)}</b><span class="next-sub">用于 Lv${im.lv}→${im.to}</span>${lvGainHtml}${lowRollHtml}`;
        if (im.kind === "level") {
          if (im.optionalSwitch) {
            const opt = im.optionalSwitch;
            const altHtml = opt.altClasses && opt.altClasses.length ? clsList(opt.altClasses, " / ") : clsLink(opt.toCls);
            return `<span class="sev ok">直升</span> <b>Lv${im.lv}→${im.to}</b>${lvGainHtml}<span class="next-sub" data-next-optional-switch><span class="sev opt">可换</span> ${altHtml}（同成长）</span>${lowRollHtml}`;
          }
          const sameSingle = curClass && im.cls && String(im.cls).trim() === String(curClass).trim();
          const clsTail = sameSingle ? "" : `（${clsText(im.cls)}）`;
          return `<span class="sev ok">直升</span> <b>Lv${im.lv}→${im.to}</b>${clsTail}${lvGainHtml}${lowRollHtml}`;
        }
        return `<span class="hint">已完成</span>`;
      };

      const fmtStopAction = (st, charName) => {
        if (!st) return "";
        const sb = st.seedBest && st.seedBest.best
          ? `<span class="next-sub">若升级：${fmtSeedBestInline(charName, st.seedBest)}</span>`
          : "";
        if (st.kind === "exam") {
          const benHtml = st.examBenefit ? renderExamBenefitBlock(st.examBenefit, { mode: "compact", showVsDrop: true }) : "";
          return `<span class="cat-pill must">考试</span> <b>Lv${st.lv} ${clsLink(st.cls)}</b>${st.roll != null ? ` <small class="hint">判 ${st.roll}%${st.pct != null ? ` / ${fmtExamRate(st, false)}` : ""}</small>` : ""}${sb}${benHtml}`;
        }
        if (st.kind === "skip") {
          return `<span class="cat-pill must">跳过</span> <b>Lv${st.lv}</b>${st.roll != null ? ` <small class="hint">判 ${st.roll}%（任意初级考）</small>` : ""}${sb}`;
        }
        if (st.kind === "switch") {
          const swLine = renderSwitchBenefitInline(st.switchInfo, { className: "next-sub" });
          return `<span class="cat-pill must">换职</span> <b>Lv${st.lv}</b> ${clsLink(st.fromCls)} → <b>${clsLink(st.toCls)}</b>${swLine}`;
        }
        if (st.kind === "missing") {
          return `<span class="sev bad">缺职业</span> <b>Lv${st.lv} 先考 ${clsLink(st.cls)}</b>`;
        }
        return "";
      };

      const fmtNextStop = row => {
        const st = row.nextStop;
        const laterOpts = (row.optionalSwitchesBeforeStop || []).filter(o => o.stepsAway > 0);
        const groupedOptParts = [];
        for (const o of laterOpts) {
          const last = groupedOptParts[groupedOptParts.length - 1];
          if (last && last.toCls === o.toCls) last.lvs.push(o.lv);
          else groupedOptParts.push({ toCls: o.toCls, lvs: [o.lv] });
        }
        const laterOptHtml = groupedOptParts.length
          ? `<div class="next-sub"><span class="sev opt">可换</span> ${groupedOptParts.map(g => `Lv${g.lvs.join("/")} 换 ${clsText(g.toCls)}`).join("、")}（同成长）</div>`
          : "";
        const ne = row.nextExam;
        const shownExamAlready = Boolean(
          ne && (
            (st && st.kind === "exam" && st.cls === ne.cls && st.lv === ne.lv) ||
            (st && st.stepsAway === 0 && row.followingStop && row.followingStop.kind === "exam" && row.followingStop.cls === ne.cls && row.followingStop.lv === ne.lv)
          )
        );
        const upcomingExamHtml = (ne && !shownExamAlready)
          ? `<div class="next-sub"><span class="hint">后续</span> <span class="cat-pill must">考试</span> <b>Lv${ne.lv} ${clsLink(ne.cls)}</b>${ne.examBenefit ? renderExamBenefitBlock(ne.examBenefit, { mode: "compact", showVsDrop: false }) : ""}</div>`
          : "";
        if (!st) {
          return `<span class="ok">直升 Lv${row.endLevel ?? "?"}</span>${laterOptHtml}${upcomingExamHtml}`;
        }
        if (st.stepsAway === 0) {
          const fol = row.followingStop;
          if (!fol) {
            return `<span class="ok">做完直升 Lv${row.endLevel ?? "?"}</span>${upcomingExamHtml}`;
          }
          if (fol.kind === "switch") {
            const folLine = renderSwitchBenefitInline(fol.switchInfo, { block: true, className: "next-sub" });
            return `<div class="next-step-line"><span class="hint">随后</span> <span class="cat-pill must">换职</span> <b>Lv${fol.lv}</b> → <b>${clsLink(fol.toCls)}</b></div>${folLine}${upcomingExamHtml}`;
          }
          if (fol.kind === "exam") {
            const folBen = fol.examBenefit ? renderExamBenefitBlock(fol.examBenefit, { mode: "compact", showVsDrop: true, showExtraSeeds: true }) : "";
            return `<div class="next-step-line"><span class="hint">随后</span> <span class="cat-pill must">考试</span> <b>Lv${fol.lv} ${clsLink(fol.cls)}</b>${fol.roll != null ? ` <small class="hint">判 ${fol.roll}%</small>` : ""}</div>${folBen}`;
          }
          if (fol.kind === "skip") {
            return `<div class="next-step-line"><span class="hint">随后</span> <span class="cat-pill must">跳过</span> <b>Lv${fol.lv}</b>${fol.roll != null ? ` <small class="hint">判 ${fol.roll}%</small>` : ""}</div>${upcomingExamHtml}`;
          }
          return `<div class="next-step-line"><span class="hint">随后</span> <span class="sev bad">缺职业</span> <b>Lv${fol.lv} 考 ${clsLink(fol.cls)}</b></div>${upcomingExamHtml}`;
        }
        return `<div class="next-step-line">${fmtStopAction(st, row.name)}</div>${laterOptHtml}${upcomingExamHtml}`;
      };

      const fmtTrain = row => {
        if (!row.nextTrain) return `<span class="hint">—</span>`;
        const t = row.nextTrain;
        const more = row.allTrains.length > 1 ? ` <small class="hint">+${row.allTrains.length - 1} 项</small>` : "";
        const singleAlreadyShowsRanks = !more && t.train.length === 1 && /段）/.test(t.train[0]);
        const subHtml = singleAlreadyShowsRanks ? "" : `<span class="next-sub">共 ${t.ranks} 段${more}</span>`;
        return `<b>Lv${t.lv} 考${clsLink(t.cls)}前</b>：${U.esc(t.train.join("、"))}${subHtml}`;
      };

      const renderNextRows = rows => rows.map(r => {
        const needStop = RL.isImmediateActionRow(r);
        const isSoon1 = r.levelsToAction === 1;
        const groupKey = needStop ? "immediate" : "direct";
        const hasOptSw = Boolean(r.immediate && r.immediate.optionalSwitch);
        const isLord = Boolean((r.char && r.char.isLord) || (RM.currentLord && r.name === RM.currentLord));
        const sl = U.slug(r.char);
        const shortNm = U.shortName(r.name);
        let actionUi = "";
        if (r.immediate && r.immediate.kind === "switch") {
          const swLabel = `${shortNm} ${r.immediate.fromCls} → ${r.immediate.cls}`;
          const upLabel = `${shortNm} 升至 Lv${r.immediate.to}（${r.immediate.cls}）`;
          if (isConfirmingSwitch(sl, r.immediate.cls, "overview-all")) {
            actionUi = renderSwitchOnlyAction(sl, r.immediate.cls, r.immediate.lv, swLabel, "overview-all", "⇄ 仅换职", "pri");
          } else if (isConfirmingDone(sl, r.firstStepKey, "overview-all")) {
            actionUi = renderDoneAction(sl, r.firstStepKey, upLabel, "overview-all", `✓ 已升 Lv${r.immediate.to}`, "ghost");
          } else {
            actionUi = `<div class="next-act-stack">${renderSwitchOnlyAction(sl, r.immediate.cls, r.immediate.lv, swLabel, "overview-all", "⇄ 仅换职", "pri")}${renderDoneAction(sl, r.firstStepKey, upLabel, "overview-all", `✓ 已升 Lv${r.immediate.to}`, "ghost")}</div>`;
          }
        } else if (hasOptSw) {
          const opt = r.immediate.optionalSwitch;
          const swLabel = `${shortNm} ${opt.fromCls} → ${opt.toCls}`;
          const upLabel = `${shortNm} ${r.firstActionLabel || ""}`.trim();
          if (isConfirmingSwitch(sl, opt.toCls, "overview-all")) {
            actionUi = renderSwitchOnlyAction(sl, opt.toCls, r.immediate.lv, swLabel, "overview-all", "⇄ 仅换职", "ghost");
          } else if (isConfirmingDone(sl, r.firstStepKey, "overview-all")) {
            actionUi = renderDoneAction(sl, r.firstStepKey, upLabel, "overview-all", "✓ 升完此级", "pri");
          } else {
            actionUi = `<div class="next-act-stack">${renderDoneAction(sl, r.firstStepKey, upLabel, "overview-all", "✓ 升完此级", "pri")}${renderSwitchOnlyAction(sl, opt.toCls, r.immediate.lv, swLabel, "overview-all", "⇄ 仅换职", "ghost")}</div>`;
          }
        } else {
          const doneBtnText = r.immediate && r.immediate.kind === "exam"
            ? "✓ 完成考试"
            : (r.immediate && r.immediate.kind === "skip"
                ? "✓ 完成跳过"
                : (needStop ? "✓ 做完此步" : "✓ 升完此级"));
          actionUi = renderDoneAction(
            sl,
            r.firstStepKey,
            `${shortNm} ${r.firstActionLabel || ""}`.trim(),
            "overview-all",
            doneBtnText
          );
        }
        const trCls = needStop ? "cur" : (isSoon1 ? "next-soon-1" : "");
        const stopAdvTail = r.char && r.char.stopAdv
          ? (r.char.stopAdv.lv === r.endLevel ? " 🛑留作上级" : ` · 🛑 Lv${r.char.stopAdv.lv} 留作上级`)
          : "";
        return `<tr class="${trCls}" data-next-row="${U.esc(r.name)}" data-next-group="${U.esc(groupKey)}" data-has-optional-switch="${hasOptSw ? "1" : "0"}" data-levels-to-action="${r.levelsToAction != null ? r.levelsToAction : ""}" data-cur-lv="${r.curLv != null ? r.curLv : ""}" data-tier="${U.esc(r.tier)}" data-strength="${U.esc(r.strengthTier)}">
          <td class="next-urg-cell" data-label="距下次行动">${fmtLevelsToAction(r)}</td>
          <td class="next-who next-who-main" data-label="角色">
            <a href="#next" data-go="${sl}" data-char-hover="${U.esc(r.name)}"><b>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${U.esc(shortNm)}</b></a>
            <span class="next-badges">${renderPTierBadge(r.tier, r.priorityNote)}${renderStrengthBadge(r)}</span>
            ${r.role ? `<span class="next-sub">${U.esc(r.role)} · ${LL.renderEntityLink(reg, "char", r.name, { label: "图鉴", bilingual: false })}</span>` : `<span class="next-sub">${LL.renderEntityLink(reg, "char", r.name, { label: "图鉴", bilingual: false })}</span>`}
          </td>
          <td class="next-who next-cur-cell" data-label="当前等级">${r.curLv != null ? `<b>Lv${r.curLv}</b>` : "<b>Lv?</b>"} ${r.curClass ? clsLink(r.curClass) : "—"}<span class="next-sub">→ Lv${r.endLevel ?? "?"}${stopAdvTail}</span></td>
          <td class="next-imm-cell" data-label="立刻要做">${fmtImmediate(r.immediate, r.name, r.curClass)}</td>
          <td class="next-stop-cell" data-label="后续节点">${fmtNextStop(r)}</td>
          <td class="next-trn-cell" data-label="练习技能">${fmtTrain(r)}</td>
          <td class="next-act-cell" data-label="完成记录">${actionUi}</td>
        </tr>`;
      }).join("");

      const immediateCount = orderedRows.filter(r => r.levelsToAction === 0).length;
      const soonCount = orderedRows.filter(r => r.levelsToAction != null && r.levelsToAction >= 1 && r.levelsToAction <= 2).length;
      const laterCount = orderedRows.length - immediateCount - soonCount;

      const unifiedTableHtml = `<div class="mx-table-wrap next-table-wrap"><table class="next-tbl" data-next-table="all">
        <colgroup>
          <col class="next-col-urg">
          <col class="next-col-who">
          <col class="next-col-cur">
          <col class="next-col-imm">
          <col class="next-col-stop">
          <col class="next-col-trn">
          <col class="next-col-act">
        </colgroup>
        <thead>
          <tr>
            <th>距下次行动</th>
            <th>角色</th>
            <th>当前 Lv / 职业</th>
            <th>立刻要做</th>
            <th>后续节点（换职 / 考试 / 跳过）</th>
            <th>待练技能</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>${renderNextRows(orderedRows)}</tbody>
      </table></div>`;

      const overviewLabel = "全员下一步总览";
      const overviewTableHtml = `<section class="alerts" id="sec-next-overview" data-cmt-target="summary:next-overview" data-cmt-label="${overviewLabel}">
        <div class="pm-sec-head">
          <h2>全员下一步总览（${orderedRows.length} 人）</h2>
          ${renderCommentBtn("summary:next-overview", overviewLabel, "批注总览")}
        </div>
        <div class="next-summary-bar">
          <span><span class="sev warn">当级必须</span> <b>${immediateCount}</b></span>
          <span><span class="sev soon">1~2 级内</span> <b>${soonCount}</b></span>
          <span><span class="sev ok">3 级以上 / 直升</span> <b>${laterCount}</b></span>
          <span class="hint">按距下次必须行动（换职 / 考试 / 跳过）升序 → 等级升序；同成长仅标「可换」</span>
        </div>
        ${RM.priorityLinkNote ? `<p class="hint" style="margin:4px 0 8px">${U.esc(RM.priorityLinkNote)}（全角色评级见 <a href="#chars" class="ent-link">角色图鉴</a>）</p>` : ""}
        ${renderCommentThread("summary:next-overview", overviewLabel)}
        ${unifiedTableHtml}
      </section>`;

      const alertsHtml = `<section class="alerts" id="sec-next-alerts" aria-label="升级前先看"><h2>升级前先看</h2><ul>${alertRows.map(([k, t]) => `<li><span class="sev ${k === "must" ? "warn" : k}">${k === "bad" ? "会失败" : k === "must" ? "必须" : k === "warn" ? "注意" : k === "opt" ? "可换" : "正常"}</span><span>${t}</span></li>`).join("")}</ul></section>`;

      const cards = orderedChars.map(c => {
        const w = walkOf(c), leftRows = w.rows.filter(r => !r.done), nx = leftRows.slice(0, 3), rm = remainOf(c, w);
        const sl = U.slug(c);
        let cardEffCls = w.cur || c.curClass || "";
        const items = nx.map((row, i) => {
          const s = row.s, r = row.r, first = i === 0;
          const changed = row.userModified
            ? ` <span class="changed">已改（原：${clsText(s.exam ? RL.stepName(s) : s.cls)}）</span>`
            : (row.autoReoptimized ? ` <span class="tag ok" data-auto-reopt="1">⚡ 联动重算（原：${clsText(s.exam ? RL.stepName(s) : s.cls)}）</span>` : "");
          const src = s.src === "record" ? (s.hidden ? "未记录步" : "观星已录") : "规划";
          let body;
          let rowSw = null;
          if (r.exam) {
            const n = r.examCls != null ? r.examCls : RL.examName(s);
            const curG = s.opts.find(g => g.classes.includes(w.cur));
            const cardSeedBest = RL.examSeedOpportunityCost(s, row.ownedBefore);
            const cardExBen = n ? RL.resolveExamBenefit(c, s, REASONS, OPTS, n, row.frm) : null;
            body = `<div class="what"><span class="sev warn">必须</span> <b>${n ? "考试（到 " + clsLink(n) + "）" : s.src === "record" ? "跳过（观星未升级）" : "跳过"}</b>${changed}</div>
              ${cardExBen ? renderExamBenefitBlock(cardExBen, { mode: "inline", showVsDrop: true }) : ""}
              ${cardSeedBest ? `<div class="hint seed-best-line">若升级（已有最佳）：${fmtSeedBestInline(c.name, cardSeedBest)}</div>` : ""}
              ${curG ? `<div class="hint">考前观星核对：${clsLink(w.cur)} 应涨 <b>${U.esc(curG.gains.join(" ") || "—")}</b>（${U.PW(curG.cnt, curG.score)}）</div>` : ""}
              ${s.roll != null ? examBox(c, s) : ""}`;
          } else {
            const sw = RL.classifyClassSwitch(row, cardEffCls, c);
            rowSw = sw;
            let swBadge = "";
            let swHint = "";
            if (sw.optional) {
              const altHtml = sw.altClasses && sw.altClasses.length ? clsList(sw.altClasses, " / ") : clsLink(sw.toCls);
              swBadge = ` <span class="sev opt">可换</span>`;
              swHint = `<div class="hint">当前 ${clsLink(sw.fromCls)} 与 ${altHtml} 同成长（刷精通再换）</div>`;
            } else if (sw.mandatory) {
              const swBen = renderSwitchBenefitInline(sw, { prefix: "：" });
              swBadge = ` <span class="sev warn">必须换职</span>`;
              swHint = `<div class="hint">换职 ${clsLink(sw.fromCls)} → ${clsLink(sw.toCls)}${swBen}</div>`;
              cardEffCls = row.choice;
            } else if (!cardEffCls && row.choice) {
              cardEffCls = row.choice;
            }
            let cleanWhy = (s.why && !/^已有职业里分最高/.test(s.why)) ? String(s.why) : "";
            if (cleanWhy && sw.mandatory) {
              if (sw.balanceDetail) {
                cleanWhy = cleanWhy
                  .split("；")
                  .filter(seg => !/^均衡：/.test(seg.trim()) && !/比\s*\S+\d+\s*高\s*\d+/.test(seg))
                  .join("；");
              }
              cleanWhy = cleanWhy
                .replace(/[，,]?\s*所以用[^；。]+换[^；。]+（[^）]+）/g, "")
                .replace(/[，,]?\s*但为它多考一次不划算或来不及/g, "")
                .replace(/^；+|；+$/g, "")
                .trim();
            }
            const dynCardHtml = (!sw.dynStrInfo && s.dynStrActive && s.dynStrInfo)
              ? `<div class="hint">⚡ 动态力权重（裸力÷10余7~9且5级升不到整10线→力权重恒5）：裸力 ${s.dynStrInfo.curStr}（余 ${s.dynStrInfo.remainder}），未来 ${s.dynStrInfo.lookaheadLevels} 级正常 +${s.dynStrInfo.gainInWindow} 仅到 ${s.dynStrInfo.projectedStr}&lt;${s.dynStrInfo.nextThreshold}，${s.dynStrInfo.baseWeight !== s.dynStrInfo.weight ? `力权重 ${s.dynStrInfo.baseWeight}→${s.dynStrInfo.weight}` : `力权重锁 ${s.dynStrInfo.weight}`}</div>`
              : "";
            body = `<div class="what"><b>Lv${row.frm}→${row.to} ${clsText(RL.eqName(row))}</b>${swBadge}${changed}${row.missing ? ` <span class="changed">未考到${clsLink(row.choice)}，需先考</span>` : ""}<span class="sc">${U.PW(r.cnt, r.score)} ${vsTag(r.score, s.es)}</span></div>
              <div class="chips">${r.gains.map(chip).join("") || '<span>—</span>'}</div>
              ${RL.isLowExamRoll(s.roll) ? `<div style="margin-top:4px"><span class="low-roll-badge" data-low-exam-roll="1" title="本步转职乱数 ${s.roll}% < 20%，低成功率考试可直接偷考过关！">⚡ 低乱数 ${s.roll}% (&lt;20% 偷考)</span></div>` : ""}
              ${swHint}
              ${dynCardHtml}
              ${cleanWhy ? `<div class="hint">${U.esc(cleanWhy)}</div>` : ""}`;
          }
          const shortNm = U.shortName(c.name);
          const cardDoneLabel = r.exam
            ? `${shortNm} Lv${row.frm} ${RL.examName(s) ? "考 " + RL.examName(s) : "跳过"}`
            : `${shortNm} 升至 Lv${row.to}（${row.choice}）`;
          const isLowRollCard = RL.isLowExamRoll(s.roll);
          let firstActsHtml = "";
          if (first) {
            if (!r.exam && rowSw && rowSw.mandatory) {
              const swLabel = `${shortNm} ${rowSw.fromCls} → ${rowSw.toCls}`;
              firstActsHtml = isConfirmingSwitch(sl, rowSw.toCls, "card")
                ? renderSwitchOnlyAction(sl, rowSw.toCls, row.frm, swLabel, "card", `⇄ 已换职 ${rowSw.toCls}（未升级）`, "pri")
                : (isConfirmingDone(sl, s.key, "card")
                    ? renderDoneAction(sl, s.key, cardDoneLabel, "card", `✓ 已升至 Lv${row.to}`, "ghost")
                    : `${renderSwitchOnlyAction(sl, rowSw.toCls, row.frm, swLabel, "card", `⇄ 已换职 ${rowSw.toCls}（未升级）`, "pri")}${renderDoneAction(sl, s.key, cardDoneLabel, "card", `✓ 已升至 Lv${row.to}`, "ghost")}`);
            } else if (!r.exam && rowSw && rowSw.optional) {
              const swLabel = `${shortNm} ${rowSw.fromCls} → ${rowSw.toCls}`;
              firstActsHtml = isConfirmingSwitch(sl, rowSw.toCls, "card")
                ? renderSwitchOnlyAction(sl, rowSw.toCls, row.frm, swLabel, "card", `⇄ 仅换职 ${rowSw.toCls}`, "ghost")
                : (isConfirmingDone(sl, s.key, "card")
                    ? renderDoneAction(sl, s.key, cardDoneLabel, "card", "✓ 升完此级", "pri")
                    : `${renderDoneAction(sl, s.key, cardDoneLabel, "card", "✓ 升完此级", "pri")}${renderSwitchOnlyAction(sl, rowSw.toCls, row.frm, swLabel, "card", `⇄ 仅换职 ${rowSw.toCls}`, "ghost")}`);
            } else {
              const cardDoneBtn = r.exam
                ? (RL.examName(s) ? "✓ 完成考试" : "✓ 完成跳过")
                : "✓ 升完此级";
              firstActsHtml = renderDoneAction(sl, s.key, cardDoneLabel, "card", cardDoneBtn, "pri");
            }
          }
          return `<li class="${r.exam ? "exam " : ""}${first ? "first " : ""}${isLowRollCard ? "is-low-roll" : ""}" data-key="${s.key}">
            <div class="when"><span>${first ? "现在做" : i === 1 ? "然后" : "再然后"}</span><span class="src">${src}</span></div>
            ${body}${routesBox(c, w, row)}
            <div class="acts">${firstActsHtml}
              <details class="more"><summary>改选本步职业 / 考试</summary>${lazySlot(() => optsHtml(c, s, row, "n", w))}</details></div>
          </li>`;
        }).join("");
        const isLordCard = Boolean(c.isLord || (RM.currentLord && c.name === RM.currentLord));
        const cardHeadHtml = `<div class="ch"><div class="ct">
          <h3>${isLordCard ? '<span title="当前路线主角">★</span> ' : ""}${chLink(c.name)}</h3>
          ${renderPTierBadge(c.tier, c.priorityNote)}${renderStrengthBadge(c)}
          <span class="lv">Lv${w.ci.level ?? "?"} ${clsLink(w.cur || "")}</span>
          <span class="r">剩 ${leftRows.length} 步 → Lv${w.endLevel} ${renderCommentBtn("route:" + c.name, `${c.name}（路线规划）`, "批注")}</span>
        </div>${renderCommentThread("route:" + c.name, `${c.name}（路线规划）`)}
        <details class="plan-snap-fold"><summary>📸 快照 · 成长率 · 技能 · 评价（已有：${U.esc((w.ci.owned || c.owned || []).join("、"))}）</summary>${lazySlot(() => `<div style="margin-top:6px">${renderCharSnapshotBox(c, w)}${c.priorityNote ? `<p class="intro note2">📌 路线优先级：${U.esc(c.priorityNote)}</p>` : ""}${c.text ? `<p class="intro">${U.esc(c.text.intro)}</p>` : ""}${c.text && c.text.note ? `<p class="intro note2">${U.esc(c.text.note)}</p>` : ""}${c.guide ? `<p class="intro note2"><b>攻略评价 ${U.esc(c.guide.tier)}</b>（憨色 Ver1.0）：${U.esc(c.guide.t)}</p>` : ""}</div>`)}</details></div>`;
        return `<article class="card" data-slug="${sl}" id="${sl}">${cardHeadHtml}
          ${nx.length ? `<ol class="next">${items}</ol>` : ""}${trainBox(c, w)}${nx.length ? "" : `<div class="empty">${c.steps.length ? "路线步骤已全部完成。" : "暂无观星种子与路线。"}</div>`}
          <div class="cfoot">${c.steps.length ? `<span>到 Lv${w.endLevel} 还将升 <b>${rm.lv}</b> 级、涨 <b>${rm.cnt}</b> 点（<b>${rm.sc}</b> 分）· <a href="#plan" data-go="${sl}">完整路线</a></span>` : ""}${stateHtml(c, w)}</div>
        </article>`;
      }).join("");
      const skillTrainSum = RL.summarizeSkillTrainingPlan(visibleChars, prog, info, { walkFn: walkOf, reasonsMap: REASONS, optionsMap: OPTS });
      const fmtTrainReason = item => {
        const clsHtml = (item.targetClasses || []).map(clsLink).join(" / ");
        const optTxt = item.optionalAny ? "（多武器任选一项）" : "";
        let head = "";
        const detTxt = item.detailSummary || (item.detailParts && item.detailParts.length ? item.detailParts.join("；") : "");
        if (item.category === "main_exam") {
          const lvTxt = item.targetLv != null ? `<b>Lv${item.targetLv}</b> ` : "";
          const det = detTxt ? `（${U.esc(detTxt)}）` : "";
          head = `主路线 ${lvTxt}考 ${clsHtml}${det}`;
        } else if (item.category === "adv_primary") {
          const roleTag = item.primaryMatched ? "<b>第1部首选本命</b>" : "第1部备选本命";
          const det = detTxt ? ` <small class="hint">· ${U.esc(detTxt)}</small>` : "";
          head = `${roleTag} ${clsHtml}${optTxt}${det}`;
        } else if (item.category === "adv_later") {
          const det = detTxt ? ` <small class="hint">· ${U.esc(detTxt)}</small>` : "";
          head = `他线/救世篇远期 ${clsHtml}${optTxt}${det}`;
        } else {
          const det = item.detailParts && item.detailParts.length ? U.esc(item.detailParts.join("、")) : clsHtml;
          head = `P3 权5 需训练告知（不自动练）：${clsHtml} · ${det}${optTxt}`;
        }
        const extra = item.extraNotes && item.extraNotes.length ? `；<span class="hint">${U.esc(item.extraNotes.join("；"))}</span>` : "";
        return `${head}${extra}`;
      };
      const examGapNotices = Array.isArray(skillTrainSum.examGapNotices) ? skillTrainSum.examGapNotices : [];
      const examGapRowsHtml = examGapNotices.map(eg => {
        const lvWhen = eg.levelsLeft === 0
          ? "当级"
          : (eg.levelsLeft != null ? `${eg.levelsLeft}级后` : "");
        const skHtml = (eg.skillGaps || []).map(g =>
          `<b>${U.esc(g.skill)}</b> <code>${U.esc(g.curRank || "?")} → ${U.esc(g.targetRank)}</code><span class="train-gap">差 ${g.gapRanks} 段</span>`
        ).join("<br>");
        const rollHtml = eg.examRoll != null
          ? (RL.isLowExamRoll(eg.examRoll)
              ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡ ${eg.examRoll}%</span>`
              : `<b>${eg.examRoll}%</b>`)
          : "—";
        const pctTone = eg.isTightMargin ? "changed" : "ok";
        const egBenHtml = eg.examBenefit ? renderExamBenefitBlock(eg.examBenefit, { mode: "compact", showVsDrop: false }) : "";
        return `<tr data-exam-gap-slug="${U.esc(eg.slug)}" data-exam-gap-cls="${U.esc(eg.cls)}">
          <td class="eg-char"><a href="#plan" data-go="${U.esc(eg.slug)}">${U.esc(U.shortName(eg.name))}</a> ${renderPTierBadge(eg.tier)} <small class="hint">Lv${eg.curLv ?? "?"}</small></td>
          <td class="eg-cls"><b>${clsLink(eg.cls)}</b></td>
          <td class="eg-lv"><b>Lv${eg.targetLv ?? "?"}</b>${lvWhen ? ` <small class="hint">（${U.esc(lvWhen)}）</small>` : ""}</td>
          <td class="eg-roll">${rollHtml}</td>
          <td class="eg-pct"><b class="${pctTone}">${eg.curPct ?? "?"}%</b><br>${skHtml}</td>
          <td class="eg-note"><span class="${pctTone}">✅ ${U.esc(eg.passTip || "")}</span>${egBenHtml}</td>
        </tr>`;
      }).join("");
      const examGapNoticeHtml = examGapNotices.length
        ? `<div class="exam-gap-notice-box" id="sec-next-exam-gap-notice" data-exam-gap-notice="1">
            <div class="exam-gap-notice-head">
              <span class="train-cat tc-exam_gap_notice">📢 非100%非本命考试告知</span>
              <b>以下 ${examGapNotices.length} 项要考的非本命职业虽有技能缺口（非 100%），但当前技能通过率已严格高于乱数 → 0 训即可过关，无需列入必练：</b>
            </div>
            <div class="scroll"><table class="ovt next-exam-gap-tbl">
              <thead><tr><th>角色</th><th>要考职业</th><th>预计转职</th><th>考试乱数</th><th>当前通过率 &amp; 技能缺口</th><th>判定与可选训练说明</th></tr></thead>
              <tbody>${examGapRowsHtml}</tbody>
            </table></div>
          </div>`
        : "";
      const trainRowsHtml = skillTrainSum.items.map(item => {
        const lvCell = item.targetLv != null
          ? `<br><small class="hint">Lv${item.targetLv}${item.category === "main_exam" && item.levelsLeft != null ? `（${item.levelsLeft}级后）` : " 起"}</small>`
          : "";
        return `<tr data-train-cat="${U.esc(item.category)}" data-train-slug="${U.esc(item.slug)}">
          <td class="tr-char"><a href="#plan" data-go="${U.esc(item.slug)}">${U.esc(U.shortName(item.name))}</a> ${renderPTierBadge(item.tier)} <small class="hint">Lv${item.curLv ?? "?"}</small></td>
          <td class="tr-sk"><b>${U.esc(item.skill)}</b></td>
          <td class="tr-rk"><code>${U.esc(item.curRank || "?")} → ${U.esc(item.targetRank)}</code><span class="train-gap">差 ${item.gapRanks} 段</span></td>
          <td class="tr-cat"><span class="train-cat tc-${U.esc(item.category)}">${U.esc(item.categoryBadge)}</span>${lvCell}</td>
          <td class="tr-why">${fmtTrainReason(item)}</td>
        </tr>`;
      }).join("");
      const zeroTrainHtml = skillTrainSum.zeroTrainChars.length
        ? `<div class="train-zero-foot">✅ <b>主路线 &amp; 第1部首选本命已 0 训达标（${skillTrainSum.zeroTrainChars.length} 人）</b>：${skillTrainSum.zeroTrainChars.map(z => `<a href="#plan" data-go="${U.esc(z.slug)}">${U.esc(U.shortName(z.name))}</a>（${z.part1AllZero ? "第1部全0训" : "首选0训"}：${z.readyClasses.map(clsLink).join("/")}）`).join("、")}</div>`
        : "";
      const tc = skillTrainSum.counts;
      const nextTrainingHtml = `<section class="alerts" id="sec-next-training" data-cmt-target="next:skill-training" data-cmt-label="下一步 · 未来技能训练总览">
        <div class="pm-sec-head">
          <h2>📚 未来技能训练总览（需练技能 &amp; 非100%考试告知）</h2>
          ${renderCommentBtn("next:skill-training", "下一步 · 未来技能训练总览", "批注")}
        </div>
        ${renderCommentThread("next:skill-training", "下一步 · 未来技能训练总览")}
        <div class="train-pills">
          <span class="train-pill">🎯 主路线必练 <b>${tc.mainExam}</b> 项</span>
          <span class="train-pill">📢 非100%非本命告知 <b>${tc.examGapNotice ?? 0}</b> 项</span>
          <span class="train-pill">⭐ 第1部本命上级 <b>${tc.advPrimary}</b> 项</span>
          <span class="train-pill">🔒 他线/救世篇远期 <b>${tc.advLater}</b> 项</span>
          <span class="train-pill">💡 P3权5可选告知 <b>${tc.p2W5Opt}</b> 项</span>
          <span class="hint">需练合计 <b>${tc.total}</b> 项 · <b>${tc.totalRanks}</b> 段（训练场 / 指南书 / 委托不涨经验，不影响观星种子）</span>
        </div>
        ${examGapNoticeHtml}
        ${trainRowsHtml
          ? `<div class="scroll"><table class="ovt next-train-tbl"><thead><tr><th>角色</th><th>需练技能</th><th>当前 → 目标</th><th>类别 / 时机</th><th>为什么需要（目标职业、乱数与通过率）</th></tr></thead><tbody>${trainRowsHtml}</tbody></table></div>`
          : `<p class="txt">🎉 当前全员未来路线与上级本命均已 0 训达标，无需额外技能训练。</p>`}
        ${zeroTrainHtml}
      </section>`;
      const nextPassSum = RL.summarizeExamPasses(visibleChars, prog, info, { classTierMap, permitGold: RM.permitGold, inventory: RM.examPassInventory, walkFn: walkOf });
      const nextPassGapTxt = nextPassSum.hasInventory
        ? `｜现有 初${nextPassSum.inventory["初级"]}/中${nextPassSum.inventory["中级"]}/上${nextPassSum.inventory["上级"]}｜${
            nextPassSum.totalShortageWithReserved > 0
              ? `补买 <b>${nextPassSum.tierList.filter(tb => tb.shortageWithReserved > 0).map(tb => `${tb.tier}×${tb.shortageWithReserved}`).join(" + ")}</b>（<b>${nextPassSum.totalBuyGoldWithReserved.toLocaleString()}G</b>）`
              : `<b class="ok">库存够（0G）</b>`
          }`
        : `· ${nextPassSum.totalGold.toLocaleString()}G${nextPassSum.reservedAdv.length ? `｜预留上级 ×${nextPassSum.reservedAdv.length}` : ""}`;
      const nextPassHtml = `<section class="alerts" id="sec-next-passes">
        <details class="more">
          <summary><b>🎫 考试券需求</b>：${nextPassSum.tierList.filter(tb => tb.total > 0).map(tb => `${tb.label} ×${tb.total}`).join(" + ")}${nextPassSum.reservedAdv.length ? ` + 预留上级 ×${nextPassSum.reservedAdv.length}` : ""}${nextPassGapTxt}</summary>
          ${lazySlot(() => `<div style="margin-top:8px">${renderExamPassesBox(nextPassSum, { title: "到目标级 · 考试券逐级明细", targetId: "next:exam-passes", targetLabel: "下一步 · 考试券总体需求统计", secId: "sec-next-passes-inner", hashNav: "#next" })}</div>`)}
        </details>
      </section>`;
      const brMeta = RM.balanceRule || {};
      return `<p class="lede">升级前速查：置顶列出当级必须<b>换职 / 考试 / 跳过</b>，换职与升级拆分为独立按钮，所有改动均需二次确认。</p>${alertsHtml}${overviewTableHtml}${nextTrainingHtml}${nextPassHtml}<div class="grid">${cards}</div>` + notesBox([
        "<b>换职与升级独立确认</b>：换好职业但尚未升级时点「⇄ 仅换职 / ⇄ 已换职 …」（仅更新当前职业，等级不变）；升完级后再点「✓ 升完此级 / ✓ 已升 Lv…」，考试/跳过点「✓ 完成考试 / ✓ 完成跳过」。",
        "<b>术语区分</b>：「换职」= 免费切换已有职业；「考试」= 消耗考试券与 1 颗乱数转入新职业；同成长仅标「可换」，不计入必须停下距离。",
        `<b>均衡调权与同分破平规则</b>：原始权重 ${brMeta.minWeight ?? 4}~5 的核心属性间若当前裸值差 &gt; ${brMeta.gap ?? 3}，每超 1 点从高项向低项转移 ${brMeta.transferPerPt ?? 0.25} 权重（锁在 [4, 5]）；均衡分打平时按 <b>${U.esc(brMeta.tiebreakRule || "职业阶级（上级 > 中级 > 初级 > 基础）")}</b> 破平（表内所示「分」恒为原始整数权重加权分）。`,
        "考试填入游戏显示成功率并确认保存：<b>判定值</b>严格低于成功率才过（相等即失败）；考试无论过否都消耗 1 颗种子。",
        N_PTS,
      ]);
    }

    // ---------- 2. 到目标级 ----------
    const smDiff = d => `点数 ${U.sgn(d.pts)}、加权分 ${U.sgn(d.total)}${d.floorPts ? `、转职保底 ${U.sgn(d.floorPts)} 点` : ""}、金币 ${U.sgn(d.gold)}G`;
    function smHint(c, s) {
      const o = OPTS[c.name], w = o && o.skipMid && o.skipMid[0];
      if (!w || s.src !== "plan") return "";
      const r = w.skips.find(x => x.step === +s.key - 1);
      if (!r) return "";
      const ok = r.opts.filter(x => x.ok && !x.ruleBlocked), nb = r.opts.filter(x => x.ok && x.ruleBlocked).length;
      if (!ok.length) return `<br><span class="hint">改考中级：判定值 ${r.roll}%，${nb ? `不练技能考不过任何中级（另有 ${nb} 个要先练，${U.esc(c.tier || "")} 规则不练）` : "没有能考过的中级"}</span>`;
      const b = ok.filter(x => x.used).sort((p, q) => q.d.total - p.d.total || q.d.pts - p.d.pts || (q.inner - p.inner))[0];
      if (!b) return `<br><span class="hint">改考中级：${ok.length} 个能考过，但考进去之后都用不上（等于跳过）→ 照跳过（见「职业选择」）</span>`;
      return `<br><span class="hint">改考中级（${ok.length} 个能考过）：${b.d.total > 0 || b.d.pts > 0 ? "数值最好的是" : "用得上的最好是"} <b>${clsLink(b.cls)}</b>，${smDiff(b.d)}${b.ranks ? `、先练 ${b.ranks} 段` : ""}，用它升级${fmtUsedLevels(b.used, b.usedStrict, b.usedTied, !!(b.floor && b.floor.length))} → ${b.worth ? "<b>值得</b>" : "不值得，照跳过"}（全部选项见「职业选择」）</span>`;
    }

    function viewPlan() {
      const planSec = ["steps", "overview", "route", "exam", "all"].includes(state.planSection) ? state.planSection : "steps";
      const needOverview = planSec === "overview" || planSec === "all";
      const needSteps = planSec === "steps" || planSec === "all";
      const needRoute = planSec === "route" || planSec === "all";
      const needExam = planSec === "exam" || planSec === "all";

      const ds = needOverview ? RL.findDecisions(CH, prog, info, focus, walkOf) : [];
      const pend = ds.filter(d => !(prog[U.keyOf(d.c, d.s)] || {}).ok);
      const rpSum = needOverview ? RL.summarizeRoutePicks(PROPOSALS, routePicks) : null;
      const rpBanner = needOverview && PROPOSALS.length
        ? `<section class="alerts"><h2>路线方案待选（已确认 ${rpSum.confirmed}/${rpSum.total} 人${rpSum.pending ? ` · 待选 ${rpSum.pending} 人` : " · 已全确认"}）</h2><p class="txt">全员 ${PROPOSALS.length} 人的同乱数 9 维能力差与 S/L 提醒见 <a href="#mine">「我的决定」</a>，点选并确认后保存在本机。</p></section>`
        : "";
      const decBox = !needOverview ? "" : (rpBanner + (!ds.length
        ? `<section class="alerts"><h2>同分取舍</h2><p class="txt">${focus ? "当前角色" : "全员"}无同分异点分歧，直接按推荐走即可。</p></section>`
        : `<section class="alerts"><h2>同分取舍（${pend.length ? `剩 ${pend.length} 处` : "已全确认"}）</h2><p class="txt">以下等级不同职业加权分相同（或极近）但加点不同，点选并确认即可实时更新路线。</p><ul class="decs">${ds.map(({ c, s, row, rec, alts, kind }) => {
            if ((prog[U.keyOf(c, s)] || {}).ok) return `<li data-slug="${U.slug(c)}"><div data-key="${s.key}" class="dh"><b>${chLink(c.name, true)} Lv${row.frm}→${row.to}</b><span class="ok">✓ 已确认：${clsLink(row.choice)}（${U.esc(row.r.gains.join(" ") || "—")}）</span><button type="button" class="btn ghost" data-dec="undo">重选</button></div></li>`;
            const name = "dec-" + U.keyOf(c, s);
            const ownedNow = new Set(row.ownedBefore || []);
            const opt = g => {
              const have = g.classes.filter((x, i) => RL.isClassOwnedAtStep(x, i, g, ownedNow));
              const val = have.includes(s.cls) ? s.cls : (have[0] || g.classes[0]);
              const on = row.choice === val || (row.r.classes && row.r.classes.includes(val)) || g.classes.includes(row.choice);
              return `<label class="opt"><input type="radio" name="${name}" value="${U.esc(val)}" data-f="pick"${on ? " checked" : ""}><span><span class="oc">${clsList(have, " / ")}${g === rec ? "（推荐）" : ""}</span>　${U.esc(g.gains.join(" ") || "—")}</span><span class="on">${g.cnt}点 · ${g.score}分</span></label>`;
            };
            return `<li data-slug="${U.slug(c)}"><div data-key="${s.key}"><div class="dh"><b>${chLink(c.name, true)} Lv${row.frm}→${row.to}</b><small>${kind}</small></div>${s.note ? `<div class="note">${U.esc(s.note)}</div>` : ""}<div class="opts" role="radiogroup" aria-label="这一步选哪个">${[rec, ...alts].map(opt).join("")}</div><button type="button" class="btn" data-dec="ok">确认：用 ${U.esc(row.choice)}</button></div></li>`;
          }).join("")}</ul></section>`));

      const sortedVisible = RL.sortCharsByTier(CH.filter(c => !focus || U.slug(c) === focus), RM.currentLord);
      let ovBox = "", planPassBox = "", oddBox = "", balBox = "";
      if (needOverview) {
        const ovRows = sortedVisible.map(c => {
          const a = c.avg; if (!a) return "";
          const ap = U.psum(a.act), dv = Math.round(a.ws - a.wexp);
          const ex = []; let lv = null;
          for (const x of c.route || []) { if (x[0] === "up") { lv = x[3]; continue; } ex.push(x[1] ? `${clsLink(x[1])}（Lv${lv ?? c.planFrom}，判定 ${x[2]}%）` : ""); }
          const skips = (c.route || []).filter(x => x[0] === "exam" && !x[1]).length;
          const exs = ex.filter(Boolean);
          const isLord = Boolean(c.isLord || (RM.currentLord && c.name === RM.currentLord));
          return `<tr><td><a href="#plan" data-go="${U.slug(c)}">${isLord ? "★ " : ""}${U.esc(U.shortName(c.name))}</a>${c.tier ? ` ${renderPTierBadge(c.tier, c.priorityNote)}` : ""} ${renderStrengthBadge(c)}</td><td class="n">Lv${c.planFrom}→${c.planTo}${c.stopAdv ? ` <small class="hint">🛑</small>` : ""}</td><td class="n"><b>${a.ws}</b></td><td class="n">${ap}</td><td class="n ${dv >= 3 ? "up" : dv <= -3 ? "dn" : ""}">${U.sgn(dv)}</td><td class="note">${exs.length ? exs.join("、") : "不考新职业"}${skips ? `；跳过 ${skips} 次` : ""}${c.stopAdv ? `；Lv${c.stopAdv.lv} 留作上级转职停止` : ""}</td></tr>`;
        }).join("");
        ovBox = `<section class="alerts" id="sec-plan-ov" data-cmt-target="plan:overview" data-cmt-label="到目标级 · 路线一览"><div class="pm-sec-head"><h2>路线一览（到目标级）</h2>${renderCommentBtn("plan:overview", "到目标级 · 路线一览", "批注一览")}</div>${renderCommentThread("plan:overview", "到目标级 · 路线一览")}<div class="mx-table-wrap"><table class="ovt plan-sticky-tbl"><thead><tr><th>角色</th><th class="n">等级</th><th class="n">加权分</th><th class="n">点数</th><th class="n">比平均</th><th>要考的职业</th></tr></thead><tbody>${ovRows}</tbody></table></div></section>`;
        const planPassSum = RL.summarizeExamPasses(sortedVisible, prog, info, { classTierMap, permitGold: RM.permitGold, inventory: RM.examPassInventory, walkFn: walkOf });
        planPassBox = renderExamPassesBox(planPassSum, {
          title: "🎫 到目标级 · 考试券总体需求统计",
          targetId: "plan:exam-passes",
          targetLabel: "到目标级 · 考试券总体需求统计",
          secId: "sec-plan-passes",
          hashNav: "#plan",
        });

        const odd = [];
        const shortFlag = t => t.replace(/到 Lv\d+ (只)?涨 /, " +").replace(/，平均 ([\d.]+)/, "（平均 $1").replace(/（权重 (\d)）/, "，权重 $1").replace(/，明显偏(高|低).*$/, "）");
        for (const c of sortedVisible) {
          const fs = ((c.trend && c.trend.flags) || []).filter(f => f.lv !== "warn");
          if (!fs.length) continue;
          const hi = fs.filter(f => f.lv === "good").map(f => U.esc(shortFlag(f.t)));
          const lo = fs.filter(f => f.lv === "bad").map(f => U.esc(shortFlag(f.t)));
          odd.push(`<li class="oddc"><a href="#plan" data-go="${U.slug(c)}">${U.esc(U.shortName(c.name))}</a><span>${hi.length ? `<span class="sev ok">偏高</span> ${hi.join("、")}` : ""}${hi.length && lo.length ? "　" : ""}${lo.length ? `<span class="sev bad">偏低</span> ${lo.join("、")}` : ""}</span></li>`);
        }
        oddBox = odd.length ? `<section class="alerts"><h2>成长偏离提示（含低权重项）</h2><ul>${odd.join("")}</ul></section>` : "";

        const balRows = sortedVisible.flatMap(c => (c.balance || []).map(b =>
          `<li><span class="sev warn">${U.esc(b.shortTag || "均衡")}</span><span><a href="#plan" data-go="${U.slug(c)}">${U.esc(U.shortName(c.name))}</a> <b>${U.esc(b.lv)}</b>：改用 <b>${clsLink(b.pick)}</b>（原 ${clsLink(b.orig)}，+${U.esc(b.more)} −${U.esc(b.less)}，原始分 ${b.dsc > 0 ? "+" : ""}${b.dsc}）— ${U.esc(b.inlineExplain || b.why)}</span></li>`
        ));
        balBox = balRows.length
          ? `<section class="alerts"><h2>均衡加点换职记录（${balRows.length} 处）</h2><ul>${balRows.join("")}</ul></section>`
          : "";
      }

      const propByName = new Map(PROPOSALS.map(pr => [pr.name, pr]));

      const compactHead = (c, w, right) => {
        const isLord = Boolean(c.isLord || (RM.currentLord && c.name === RM.currentLord));
        const cmtBtn = renderCommentBtn("route:" + c.name, `${c.name}（路线规划）`, "批注");
        return `<div class="plan-card-compact-hd" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（路线规划）">
          <h3>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${chLink(c.name)}</h3>
          ${renderPTierBadge(c.tier, c.priorityNote)}${renderStrengthBadge(c)}
          <span class="lv">Lv${w.ci.level ?? "?"} ${clsLink(w.cur || "")}</span>
          <span class="plan-hd-meta">${right}</span>
          <span class="plan-hd-right">${cmtBtn}</span>
        </div>
        ${renderCommentThread("route:" + c.name, `${c.name}（路线规划）`)}
        <details class="plan-snap-fold"><summary>📸 查看 ${U.esc(U.shortName(c.name))} 角色快照、成长率与技能等级</summary>${lazySlot(() => `<div style="margin-top:6px">${renderCharSnapshotBox(c, w)}</div>`)}</details>`;
      };

      const cards = sortedVisible.map((c, idx) => {
        const w = walkOf(c), rm = remainOf(c, w), a = c.avg;
        const ap = U.psum(a ? a.act : []), ep = Math.round(U.psum(a ? a.exp : []));
        const right = a ? `推荐 ${U.PW(ap, a.ws)} · 期望 ${U.PW(ep, a.wexp.toFixed(0))}（${U.sgn(ap - ep)}点 · ${U.sgn(Math.round(a.ws - a.wexp))}分）` : "";
        const sl = U.slug(c);
        const isPlanBodyOpen = planSec === "all" ? Boolean(focus) : Boolean(focus || idx === 0);

        // 变更清单与能力表（仅在 route / all section 构建；折叠态延迟到展开时再生成）
        const buildRouteParts = () => {
          let routeSecHtml = "";
          let statSecHtml = "";
          let tlSecHtml = "";
          if (!needRoute) return { routeSecHtml, statSecHtml, tlSecHtml };
          const items = []; let cur = null; const ownedSet = new Set(c.owned);
          const planExamSteps = (c.steps || []).filter(st => st.src === "plan" && st.exam);
          const routeAnn = RL.annotateRouteSwitches(c);
          let planExamIdx = 0;
          (c.route || []).forEach((x, ri) => {
            const ann = routeAnn[ri];
            if (x[0] === "exam") {
              const xRateObj = { pct: x[3], curPct: x[9], train: x[10] };
              const examSt = planExamSteps[planExamIdx++] || null;
              const chgSeedBest = examSt ? RL.examSeedOpportunityCost(examSt, [...ownedSet]) : null;
              const chgSeedHtml = chgSeedBest ? `<div class="hint seed-best-line">消耗乱数若升级（当前最佳）：${fmtSeedBestInline(c.name, chgSeedBest)}</div>` : "";
              const routeExBen = x[1] && examSt ? RL.resolveExamBenefit(c, examSt, REASONS, OPTS, x[1]) : null;
              const useHintHtml = routeExBen ? renderExamBenefitBlock(routeExBen, { mode: "inline", showVsDrop: true }) : "";
              if (x[1]) items.push(`<span class="sev warn">必须</span> 考试（到 <b>${clsLink(x[1])}</b>）（${ownedSet.has(x[1]) ? "已有" : "新职业"}；判定 ${x[2]}%${x[3] == null ? "" : `，${fmtExamRate(xRateObj, false)}`}）${(c.trainPlan || []).filter(t => t.cls === x[1]).map(t => ` <span class="changed">🎯 Lv${t.lv} 考前练：${U.esc(t.train.join("、"))}</span>`).join("")}${useHintHtml}${chgSeedHtml}`);
              else items.push(`<span class="sev warn">必须</span> 跳过一级（判定 ${x[2]}%，过否皆可）${chgSeedHtml}`);
              if (x[1]) ownedSet.add(x[1]);
              return;
            }
            const swObj = ann && ann.switchInfo;
            const swNote = swObj
              ? renderSwitchBenefitInline(swObj, { prefix: `（Lv${swObj.lv ?? x[2]}→${(swObj.lv ?? x[2]) + 1}：`, suffix: "）" })
              : "";
            if (cur === null) {
              if (ann && ann.switchKind === "optional") {
                items.push(`Lv${x[2]} 起用 <b>${clsLink(x[1])}</b> <span class="sev opt">可换</span>（当前 ${clsLink(c.curClass)}，Lv${x[2]}→${x[3]} 同成长，不换不亏）`);
              } else if (c.curClass && x[1] !== c.curClass) {
                items.push(`Lv${x[2]} 换职 ${clsLink(c.curClass)} → <b>${clsLink(x[1])}</b> <span class="sev warn">必须换职</span>${swNote}`);
              } else {
                items.push(`Lv${x[2]} 起用 <b>${clsLink(x[1])}</b>`);
              }
            } else if (x[1] !== cur) {
              if (ann && ann.switchKind === "optional") {
                items.push(`Lv${x[2]} 换职 ${clsLink(cur)} → <b>${clsLink(x[1])}</b> <span class="sev opt">可换</span>（Lv${x[2]}→${x[3]} 与 ${clsLink(ann.sameWithCls || cur)} 同成长）`);
              } else if (ann && ann.alreadyIfSkippedOpt) {
                items.push(`Lv${x[2]} 换职 ${clsLink(cur)} → <b>${clsLink(x[1])}</b> <span class="sev warn">必须</span>（若 Lv${ann.alreadyIfSkippedOpt.lv} 未切 ${clsLink(ann.alreadyIfSkippedOpt.toCls)} 则无需换）${swNote}`);
              } else {
                items.push(`Lv${x[2]} 换职 ${clsLink(cur)} → <b>${clsLink(x[1])}</b> <span class="sev warn">必须</span>${swNote}`);
              }
            }
            cur = x[1];
          });
          const news = [...new Set((c.route || []).filter(x => x[0] === "exam" && x[1]).map(x => x[1]))];
          const sw36Info = RL.countSwitchesBeforeLv(c.route || [], c.curClass, 36);
          const changesHtml = `<p class="txt"><span class="lab">要考的职业</span>${news.length ? clsList(news, "、") : "不用考新职业"}　<span class="lab">已有</span>${clsList(c.owned, "、")}　<span class="lab">Lv36 前换职</span><b>${sw36Info.switches} 次</b></p><ol class="chg">${items.map(t => `<li>${t}</li>`).join("")}</ol>`;
          const routeTxt = (c.route || []).map(x => x[0] === "up"
            ? `<span class="rt">Lv${x[2]}→${x[3]} ${clsLink(x[1])}</span>`
            : `<span class="rt x">${x[1] ? "考试（到 " + clsLink(x[1]) + "）" : "跳过"} · 判定 ${x[2]}%${x[1] ? (x[3] == null ? "" : ` · ${fmtExamRate({ pct: x[3], curPct: x[9], train: x[10] }, false)}`) : ""}</span>`
          ).join('<span class="ar">→</span>');
          if (c.route) routeSecHtml = `<div class="sec" id="sec-route-${sl}"><h4>推荐路线</h4>${changesHtml}<details class="more"><summary>逐级一览</summary><div class="route">${routeTxt}</div></details></div>`;

          const base = c.stats || Array(9).fill(null), wt = c.weights || [];
          const exp = c.avg ? c.avg.exp : null, act = c.hist ? c.hist.total : null;
          const has = base.every(v => v != null), end = has ? base.map((v, i) => v + rm.add[i]) : null;
          const two = (p, q) => `<td class="n">${p}</td><td class="n">${q}</td>`;
          const gs = RL.computeCharGrowthSummary(c, w, classesList);
          const growthRowsHtml = gs ? `
            <tr class="st-growth-row">
              <td title="角色自身成长率（不含职业补正）">角色本身成长</td>
              ${ST.map((_, i) => `<td class="n">${gs.personal[i]}%</td>`).join("")}
              <td class="n" title="9项成长率之和（平均每级基础期待涨 ${(gs.personalTotal / 100).toFixed(2)} 点，不含保底2项）">${gs.personalTotal}%</td>
              <td class="n" title="按本角色权重折算的每级自身期望加权分">${gs.personalExpectedW.toFixed(1)}/级</td>
            </tr>
            <tr class="st-growth-row st-g-plan">
              <td title="已有 + 当前路线已规划转职职业池（共 ${gs.plannedPool.length} 职：${U.esc(gs.plannedPool.join("、"))}）中，单项最高成长率">单项最高（已有+已规划）<br><small class="hint">${gs.plannedPool.length} 职池</small></td>
              ${ST.map((_, i) => {
                const m = gs.plannedMax[i];
                const tip = m.classes.length
                  ? `${m.classes.join(" / ")}：自身 ${gs.personal[i]}% + 职业 ${U.sgn(m.bonus)}% = ${m.val}%${m.atCap ? "（已达本阶段理论上限）" : ""}`
                  : `自身 ${gs.personal[i]}%`;
                const clsTxt = m.topClass ? `${m.topClass}${m.classes.length > 1 ? ` 等${m.classes.length}` : ""}` : "";
                return `<td class="n" title="${U.esc(tip)}"><span class="st-g-val${m.atCap ? " st-g-hit" : ""}">${m.val}%</span>${clsTxt ? `<small class="st-g-cls">${U.esc(clsTxt)}</small>` : ""}</td>`;
              }).join("")}
              <td class="n hint">—</td>
              <td class="n hint">—</td>
            </tr>
            <tr class="st-growth-row st-g-theo">
              <td title="${U.esc(gs.scopeNote)}">单项最高（理论上限）<br><small class="hint">${U.esc(gs.scopeShort)}</small></td>
              ${ST.map((_, i) => {
                const m = gs.theoreticalMax[i];
                const tip = m.classes.length
                  ? `${m.classes.join(" / ")}：自身 ${gs.personal[i]}% + 职业 ${U.sgn(m.bonus)}% = ${m.val}%${m.gap > 0 ? `（比已有+已规划高 +${m.gap}%）` : "（已有/已规划已达上限）"}`
                  : `自身 ${gs.personal[i]}%`;
                const clsTxt = m.topClass ? `${m.topClass}${m.classes.length > 1 ? ` 等${m.classes.length}` : ""}` : "";
                return `<td class="n" title="${U.esc(tip)}"><span class="st-g-val${m.gap > 0 ? " st-g-gap" : ""}">${m.val}%</span>${clsTxt ? `<small class="st-g-cls">${U.esc(clsTxt)}</small>` : ""}</td>`;
              }).join("")}
              <td class="n hint">—</td>
              <td class="n hint">—</td>
            </tr>` : "";
          const statTable = `<div class="mx-table-wrap"><table class="plan-sticky-tbl"><thead><tr><th></th>${ST.map(k => `<th class="n">${k}</th>`).join("")}<th class="n">点数</th><th class="n">加权分</th></tr></thead><tbody>
            <tr class="w"><td>能力权重</td>${ST.map((_, i) => `<td class="n">${wt[i] ?? ""}</td>`).join("")}<td></td><td></td></tr>
            ${growthRowsHtml}
            <tr><td>现在（截图）</td>${ST.map((_, i) => `<td class="n">${base[i] ?? "?"}</td>`).join("")}${has ? two(U.psum(base), U.wsum(base, wt)) : "<td></td><td></td>"}</tr>
            <tr><td>还会涨（再升 ${rm.lv} 级）</td>${ST.map((_, i) => `<td class="n ${rm.add[i] ? "up" : ""}">${rm.add[i] ? "+" + rm.add[i] : "·"}</td>`).join("")}${two("+" + rm.cnt, "+" + rm.sc)}</tr>
            <tr class="sum"><td>Lv${w.endLevel}</td>${ST.map((_, i) => `<td class="n">${base[i] == null ? "?" : base[i] + rm.add[i]}</td>`).join("")}${has ? two(U.psum(end), U.wsum(end, wt)) : "<td></td><td></td>"}</tr>
            ${exp && act ? `<tr><td>推荐路线比平均运气</td>${ST.map((_, i) => { const d = Math.round((act[i] - exp[i]) * 10) / 10; const cl = act[i] - exp[i] >= 1.5 ? "st" : act[i] - exp[i] <= -1.5 ? "wk" : ""; return `<td class="n ${cl}">${U.sgn(d)}</td>`; }).join("")}${two(U.sgn(Math.round((U.psum(act) - U.psum(exp)) * 10) / 10), U.sgn(Math.round(U.wsum(act, wt) - U.wsum(exp, wt))))}</tr>` : ""}
          </tbody></table></div>`;
          statSecHtml = `<div class="sec" id="sec-stats-${sl}"><h4>能力到 Lv${w.endLevel}</h4>${statTable}</div>`;

          const tlRows = w.rows.filter(r => r.s.src === "plan" || !r.done);
          const mx = Math.max(20, ...tlRows.map(r => (r.r.exam ? 0 : r.r.score)));
          const tlHtml = tlRows.length ? `<div class="tl" role="img" aria-label="每一步的加权分">${tlRows.map(r => {
            if (r.r.exam) return `<div title="${U.esc(RL.stepName(r.s, r))}"><i class="x${r.done ? " done" : ""}"></i><span>${r.r.examCls ? "转" : "跳"}</span></div>`;
            const es = r.s.es, d = es == null ? null : r.r.score - es, k = d == null ? "" : d >= 2 ? "up" : d <= -2 ? "dn" : "eq";
            const h = Math.max(4, 64 * r.r.score / mx);
            return `<div title="Lv${r.frm}→${r.to} ${U.esc(r.choice)}：${U.PW(r.r.cnt, r.r.score)}"><i class="${k}${r.done ? " done" : ""}" style="height:${h}px">${es != null ? `<b style="bottom:${64 * es / mx}px"></b>` : ""}</i><span>${r.to}</span></div>`;
          }).join("")}</div><div class="legend"><span style="--k:var(--good)">好于平均 2 分以上</span><span style="--k:var(--bad)">低于平均 2 分以上</span><span style="--k:var(--muted)">差不多</span><span style="--k:var(--exam)">考试或跳过</span><span>横线 = 平均运气</span></div>` : "";
          if (tlHtml) tlSecHtml = `<div class="sec" id="sec-tl-${sl}"><h4>每一步加权分<small>按当前选择，剩 ${U.PW(rm.cnt, rm.sc)}</small></h4>${tlHtml}</div>`;
          return { routeSecHtml, statSecHtml, tlSecHtml };
        };

        // 逐级 9 维属性矩阵表格（仅在 steps / all section 且展开时构建，折叠卡延迟按需水合）
        const buildStepsSec = () => {
          if (!needSteps || !c.steps.length) return "";
          const pc = state.pendingConfirm;
          const nMod = w.rows.filter(r => r.userModified).length;
          const isResetAll = pc && pc.kind === "reset-char" && pc.slug === sl && pc.scope === "plan";
          const resetAllHtml = nMod
            ? (isResetAll
                ? `<span class="confirm-inline"><span>确认撤销全部 ${nMod} 处修改？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认撤销</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>`
                : `<button type="button" class="btn ghost" data-reset-char-steps>↩ 撤销全部 ${nMod} 处修改</button>`)
            : "";
          const fullList = renderPlanStepMatrix(c, w, sl, pc, nMod, resetAllHtml);
          return planSec === "steps"
            ? `<div class="sec" id="sec-steps-${sl}">${fullList}</div>`
            : `<div class="sec" id="sec-steps-${sl}"><details class="more" open><summary>逐级路线和所有选择（可以改）</summary>${fullList}</details></div>`;
        };

        // 每次考试值不值 + 替换当前单中级对比 + 多转一个中级（仅在 exam / all section 构建）
        const buildExamSec = () => {
          if (!needExam) return "";
          const eb = (c.hist && c.hist.exam_benefit) || [];
          const altMid = c.altMid || [];
          const mg = c.midGain || [];
          const recPill = lv => {
            const cls = lv === "推荐" ? "r1" : lv === "可考虑" ? "r2" : "r3";
            return `<span class="rec ${cls}">${U.esc(lv || "不推荐")}</span>`;
          };
          const renderVariantTable = (list, mode) => `<div class="mx-table-wrap"><table class="plan-sticky-tbl plan-var-tbl">
            <colgroup><col style="width:11%"><col style="width:7%"><col style="width:12%"><col style="width:16%"><col style="width:26%"><col style="width:14%"><col style="width:8%"><col style="width:6%"></colgroup>
            <thead><tr>
              <th>${mode === "alt" ? "改考（替换）" : "多转"}</th>
              <th>推荐度</th>
              <th>额外需练技能</th>
              <th>① 升级乱数能力差<br><small>（不含少升级）</small></th>
              <th>② 考试耗掉 / 置换的乱数</th>
              <th>合计能力差</th>
              <th class="n">加权差 / 净值差</th>
              <th class="n">手形</th>
            </tr></thead>
            <tbody>${list.map(r => {
              const dn = r.dnetReal != null ? r.dnetReal : r.dnet;
              const usedTxt = fmtUsedLevels(r.used, r.usedStrict, r.usedTied);
              const upStr = r.upDiff
                ? (mode === "alt"
                    ? `${U.esc(r.upDiff)}（${U.sgn(r.upDiffW ?? 0)}分）<br><small class="hint">${U.esc(r.cls)}共升级 ${usedTxt}（相对原已有职业）</small>`
                    : `${U.esc(r.upDiff)}（${U.sgn(r.upDiffW ?? 0)}分，${usedTxt}）`)
                : "—";
              const lossStr = r.examLoss ? `${U.esc(r.examLoss)}${r.examLossW ? `（${U.sgn(r.examLossW)}分）` : ""}` : "—";
              const lvDiffV = r.levelDiff != null ? r.levelDiff : (r.levelsLost != null ? -r.levelsLost : 0);
              const lvBadgeV = renderLevelDiffBadge(lvDiffV, r.endNew, r.endBase);
              const detHtmlV = renderSeedDiffDetailHtml(r.seedDiffDetail, r.seedDiff, true, r.extraSeeds, { showBadge: !lvBadgeV, showHeadline: false });
              const lossCellHtml = detHtmlV
                ? `${r.examLossW ? `<div class="hint">乱数净差 ${U.sgn(r.examLossW)} 分</div>` : ""}${detHtmlV}`
                : lossStr;
              const costDelta = Math.round((dn - (r.dsc || 0)) * 10) / 10;
              const costExplain = costDelta !== 0
                ? `<br><small class="hint">${r.trainRanks ? `含训练${r.trainRanks}段` : "含手形折算"}${U.sgn(costDelta)}分</small>`
                : "";
              const clsLabel = mode === "alt" && r.replaces ? `<b>${clsLink(r.cls)}</b><br><small class="hint">替 ${clsLink(r.replaces)}</small>` : `<b>${clsLink(r.cls)}</b>`;
              return `<tr>
                <td>${clsLabel}</td>
                <td>${recPill(r.recLevel)}</td>
                <td class="note">${U.esc(r.trainText || "已达标（0 段）")}</td>
                <td class="note">${upStr}</td>
                <td class="note">${lossCellHtml}</td>
                <td class="note">${lvBadgeV ? `${lvBadgeV}<br>` : ""}${U.esc(r.diff || "")}（${r.dpts == null ? "—" : U.sgn(r.dpts)}点）</td>
                <td class="n ${dn > 0 ? "up" : dn < 0 ? "dn" : ""}">${U.sgn(r.dsc)}分 / <b>${U.sgn(dn)}</b>${costExplain}</td>
                <td class="n">${r.gold}G${r.dgold ? `<br><small class="hint">${U.sgn(r.dgold)}G</small>` : ""}</td>
              </tr>`;
            }).join("")}</tbody>
          </table></div>`;

          const altMidHtml = altMid.length
            ? `<div id="sec-altmid-${sl}" style="margin-top:8px" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（改考其他单中级对比）">
                <h4><span>改考其他单中级对比（替换 ${clsLink(altMid[0].replaces)}，同考 1 场）</span></h4>
                ${renderVariantTable(altMid, "alt")}
              </div>`
            : "";

          const mgPos = mg.filter(r => (r.dnetReal != null ? r.dnetReal : r.dnet) > 0);
          const mgNeg = mg.filter(r => (r.dnetReal != null ? r.dnetReal : r.dnet) <= 0);
          const midGainHtml = mg.length
            ? `<div id="sec-midgain-${sl}" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（多转中级对比）">
                ${mgPos.length ? `<h4 style="margin-top:8px">多考 1 个中级（正净值）</h4>${renderVariantTable(mgPos, "add")}` : ""}
                ${mgNeg.length ? `<details class="more" style="margin-top:6px"><summary>多考 1 个中级排雷（${mgNeg.length} 个无正净值，含少升级拆解）</summary>${lazySlot(() => renderVariantTable(mgNeg, "add"))}</details>` : ""}
              </div>`
            : "";
          return `<div class="sec" id="sec-exam-${sl}"><h4>每次考试值不值（同乱数 · 含转职保底）</h4>
            ${eb.length ? `<div class="mx-table-wrap"><table class="plan-sticky-tbl plan-exam-tbl"><colgroup><col style="width:14%"><col style="width:7%"><col style="width:55%"><col style="width:7%"><col style="width:8%"><col style="width:9%"></colgroup><thead><tr><th>考试</th><th class="n">判定</th><th>对照方案与能力差（同乱数）</th><th class="n">点数</th><th class="n">加权分</th><th class="n">多花</th></tr></thead><tbody>${eb.map(e => {
              const hasLvDiff = e.endBase != null && e.endAlt != null && e.endBase !== e.endAlt;
              const scopeLine = e.seeds
                ? `<br><small class="hint">同 ${e.seeds} 乱数${hasLvDiff ? ` · 对照 ${U.esc(e.alt_label || "不考它")}` : `：现路线 Lv${e.endBase ?? "?"} vs ${U.esc(e.alt_label || "不考它")} Lv${e.endAlt ?? "?"}`}${e.floorW ? ` · 含保底差 ${U.sgn(e.floorW)} 分` : ""}</small>`
                : (e.alt_label ? `<br><small class="hint">对照：${U.esc(e.alt_label)}</small>` : "");
              const detHtml = renderSeedDiffDetailHtml(e.seedDiffDetail, e.seedDiff, true, e.extraSeeds, { showHeadline: false });
              const stepMatch = (c.steps || []).find(st => st.src === "plan" && st.exam && st.cls === e.cls && (e.roll == null || st.roll === e.roll))
                || (c.steps || []).find(st => st.src === "plan" && st.exam && st.cls === e.cls);
              const exBen = stepMatch ? RL.resolveExamBenefit(c, stepMatch, REASONS, OPTS, e.cls) : null;
              const benHtml = exBen ? renderExamBenefitBlock(exBen, { mode: "compact", showVsDrop: false }) : "";
              return `<tr><td>${clsLink(e.cls)}${e.req ? " · 必考" : ""}</td><td class="n">${e.roll}%</td><td class="note">${benHtml}${fmtSignedStats(e.diff)}${scopeLine}${detHtml}</td><td class="n">${fmtSignedNum(U.psum(e.diff))}</td><td class="n">${fmtSignedNum(e.wdiff)}</td><td class="n">${e.dgold == null ? "—" : fmtSignedNum(e.dgold, "G", true)}</td></tr>`;
            }).join("")}</tbody></table></div>` : `<p class="txt">推荐路线不考试。</p>`}
            ${altMidHtml}
            ${midGainHtml}
          </div>`;
        };

        // 该角色的待决定方案（直接嵌入角色卡内，与「我的决定」双向实时同步）
        const pr = propByName.get(c.name);
        let charDecisionHtml = "";
        if (needRoute && pr && (pr.options || []).length > 1) {
          const rPick = RL.resolveRoutePick(pr, routePicks);
          const isPending = rPick.source === "pending";
          const decBadge = isPending
            ? `<span class="rec r2">⏳ 待选路线方案</span>`
            : `<span class="rec ${rPick.source === "user" ? "r1" : "r0"}">✓ 已选：${U.esc(rPick.option.title)}</span>`;
          const buildDecBody = () => `<div class="rp-opts" style="margin-top:8px">${renderProposalOptionsBody(pr, rPick, "plan-rpick-")}</div>`;
          charDecisionHtml = `<div class="sec rp-opts" id="sec-decision-${sl}" data-cmt-target="char:${U.esc(pr.name)}" data-cmt-label="${U.esc(pr.name)}（待决定方案）">
            <details class="more"${isPending ? " open" : ""}>
              <summary>${decBadge} <small>（与「我的决定」同步）</small></summary>
              ${isPending ? buildDecBody() : lazySlot(buildDecBody)}
            </details>
          </div>`;
        }

        const warnBanner = c.examWarn ? `<div class="sec"><p class="txt"><span class="sev warn">注意</span> 考试 + 跳过共 ${c.exams} 次（手形 ${c.planGold}G）。</p></div>` : "";
        const p2W5Banner = renderP2W5NoticeBanner(c);

        if (planSec === "steps") {
          const buildBody = () => `${warnBanner}${renderStopAdvBanner(c)}${p2W5Banner}${buildStepsSec()}`;
          return `<article class="card" data-slug="${sl}" id="${sl}" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（逐级路线）">
            ${compactHead(c, w, right)}
            ${isPlanBodyOpen
              ? buildBody()
              : `<details class="more cbody"><summary>展开 ${U.esc(U.shortName(c.name))} 逐级路线（${c.steps.length} 步）</summary>${lazySlot(buildBody)}</details>`}
          </article>`;
        }

        if (planSec === "route") {
          const buildBody = () => {
            const rp = buildRouteParts();
            return `${warnBanner}${renderStopAdvBanner(c)}${p2W5Banner}${trainBox(c, w)}${rp.routeSecHtml}${rp.statSecHtml}${rp.tlSecHtml}`;
          };
          return `<article class="card" data-slug="${sl}" id="${sl}" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（路线规划）">
            ${head(c, w, right)}
            ${charDecisionHtml}
            ${isPlanBodyOpen
              ? buildBody()
              : `<details class="more cbody"><summary>展开 ${U.esc(U.shortName(c.name))} 推荐路线、能力表与趋势图</summary>${lazySlot(buildBody)}</details>`}
          </article>`;
        }

        if (planSec === "exam") {
          return `<article class="card" data-slug="${sl}" id="${sl}" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（考试对比）">
            ${compactHead(c, w, right)}
            ${p2W5Banner}
            ${buildExamSec()}
          </article>`;
        }

        const buildAllBody = () => {
          const rp = buildRouteParts();
          return `${warnBanner}${renderStopAdvBanner(c)}${p2W5Banner}${trainBox(c, w)}${rp.routeSecHtml}${rp.statSecHtml}${buildExamSec()}${rp.tlSecHtml}${buildStepsSec()}`;
        };
        return `<article class="card" data-slug="${sl}" id="${sl}" data-cmt-target="route:${U.esc(c.name)}" data-cmt-label="${U.esc(c.name)}（路线规划）">${head(c, w, right)}
          ${charDecisionHtml}
          <details class="more cbody"${focus ? " open" : ""}><summary>展开：路线、能力、考试和每一步</summary>
            ${focus ? buildAllBody() : lazySlot(buildAllBody)}
          </details>
        </article>`;
      }).join("");

      // 规则说明全部由 RM (rulesMeta) 动态生成，永不过时
      const tiers = RM.tiers || {};
      const sr = RM.skipRule || {};
      const skipDesc = (sr.P0 && sr.P1 && sr.P2 && sr.P3)
        ? `① 本级最高分 ≤ 分数线（P0 ${sr.P0.cap} / P1 ${sr.P1.cap} / P2 ${sr.P2.cap} / P3 ${sr.P3.cap}）；② 低于未来 15 级均值 ≥ 百分比（P0 ${Math.round(sr.P0.pct * 100)}% / P1 ${Math.round(sr.P1.pct * 100)}% / P2 ${Math.round(sr.P2.pct * 100)}% / P3 ${Math.round(sr.P3.pct * 100)}%）。P0/P1 满足其一即可跳过或考试，P2/P3 需同时满足。`
        : (sr.P0 && sr.other && sr.P2
          ? `① 本级最高分 ≤ 分数线（P0 ${sr.P0.cap} / P1 ${sr.other.cap} / P2 ${sr.P2.cap}）；② 低于未来 15 级均值 ≥ 百分比（P0 ${Math.round(sr.P0.pct * 100)}% / P1 ${Math.round(sr.other.pct * 100)}% / P2 ${Math.round(sr.P2.pct * 100)}%）。P0 满足其一即跳，P1/P2 需同时满足。`
          : "按各档跳过规则执行。");
      const tierDesc = `P0=${(tiers.P0 || []).map(U.shortName).join("、")}；P1=${(tiers.P1 || []).map(U.shortName).join("、")}；P2=${(tiers.P2 || []).map(U.shortName).join("、")}${(tiers.P3 || []).length ? `；P3=${(tiers.P3 || []).map(U.shortName).join("、")}` : ""}（由路线定位与长线预期共同决定）。`;
      const maxLvTxt = RM.horizonMaxLevel ? `min(Lv${RM.horizonMaxLevel}, max(Lv35, 当前+15))` : "max(Lv35, 当前+15)";
      const stopTxt = RM.stopOnBadAtOrAfter ? `；Lv${RM.stopOnBadAtOrAfter}+ 遇差乱数留作上级转职停止` : "";
      const p0GoldTxt = RM.p0IgnoreGold ? " P0 不计手形金币，默认选数值最高方案。" : "";
      const dsrMeta = RM.dynamicStrWeightRule;
      const dynStrNoteItem = (dsrMeta && dsrMeta.enabled !== false)
        ? `<b>动态力量权重</b>：力 ÷ ${dsrMeta.modBase ?? 10} 余 ${(dsrMeta.remainders || [7, 8, 9]).join("/")} 且未来 ${dsrMeta.lookaheadLevels ?? 5} 级正常升级力达不到下一个 ${dsrMeta.modBase ?? 10} 的整数倍体格线时，该级力权重恒为 <b>${dsrMeta.forcedWeight ?? 5}</b>（且不被均衡下调）。`
        : null;
      const p3W5Meta = RM.p3Weight5Rule || RM.p2Weight5Rule;
      const p2W5NoteItem = (p3W5Meta && p3W5Meta.enabled !== false)
        ? `<b>P3 权重${p3W5Meta.minWeight ?? 5} 成本放宽与告知</b>：P3 角色针对权重 ≥${p3W5Meta.minWeight ?? 5} 的核心属性，① 遇到 0 权${p3W5Meta.minWeight ?? 5} 且本级总分 ≤${p3W5Meta.skipZeroW5Cap ?? 6} 的低分种子允许触发跳过；② ${p3W5Meta.waiveExamGoldOnW5Gain !== false ? "0 训且能带来权重5净增益的考试豁免手形金币扣分" : "考试照常计金币"}；③ ${p3W5Meta.allowExtraTraining ? "允许额外技能训练" : "P3 不自动练技能"}${p3W5Meta.notifyTrainedW5Options !== false ? "，但需训练（或 0 训少升 1 级取舍）的涨权5 方案会在角色卡顶部与 #next 技能训练总览中显式告知" : ""}${p3W5Meta.advMustBePrimary !== false ? "；④ 高级职业（上级/最上级）严格仅限本命，不作纯数值优化转职" : ""}。`
        : null;
      const advMeta = RM.advEarlyTimingRule;
      const advNoteItem = (advMeta && advMeta.enabled !== false)
        ? `<b>上级早转规则</b>：上级职业（Lv${RM.advExamMinLevel || 32}+ 起纳入考虑，Lv32/33/34 按 18%/32%/50% 公式门控）择时在纯成长分外计入早拿面板/精通时效（距终点每早 1 级 <b>+${advMeta.ptsPerEarlyLevel ?? 1.5}</b> 分、0 级使用 <b>−${advMeta.zeroUsePenalty ?? 3}</b> 分，仅用于择时，不虚增面板成长分）。`
        : null;
      const balMeta = RM.balanceRule || {};
      const balNoteTxt = `<b>均衡加点与同分破平</b>：仅在原始权重 ≥${balMeta.minWeight ?? 4} 的高权属性间微调——当两项裸能力差 &gt;${balMeta.gap ?? 3} 时，每超 1 点从高项向低项转移 ${balMeta.transferPerPt ?? 0.25} 权重（调整后锁在 [${(balMeta.clamp || [4, 5]).join(", ")}]）；均衡分打平时按「${U.esc(balMeta.tiebreakRule || "中级 > 初级 > 特殊 > 平民")}」职业阶位破平。跳过与考试时机一律按原始整数加权分判定。`;
      const planNotes = notesBox([
        N_PTS,
        "<b>体格阈值</b>：力量每达 5 的倍数体格 +1，该级额外 +3 分。",
        ...(dynStrNoteItem ? [dynStrNoteItem] : []),
        ...(p2W5NoteItem ? [p2W5NoteItem] : []),
        ...(advNoteItem ? [advNoteItem] : []),
        `<b>跳过与优先级</b>：${skipDesc}${tierDesc}${RM.requireMidRule ? " 每人需至少拥有 1 个中级职业。" : ""}${p0GoldTxt}`,
        `<b>判定值与成功率</b>：判定值严格低于显示成功率才过；估计率基于 ${shotLabel} 技能与拟合公式。`,
        balNoteTxt,
        "<b>用它升级</b>：拆分为「严格更优 X 级 + 同分 Y 级」（严格更优 = 仅切该职才能多涨属性/分；同分 = 与其他已有职业同成长）。",
      ]);

      const secTabs = [
        ["steps", "📋 逐级路线和所有选择（可以改）"],
        ["overview", "🗺 路线一览 & 考试券"],
        ["route", "📈 推荐路线与能力"],
        ["exam", "🎯 考试值不值与改考对比"],
        ["all", "📑 全部合并"],
      ].map(([id, label]) =>
        `<button type="button" class="fchip" data-plan-sec="${id}" aria-pressed="${planSec === id}">${U.esc(label)}</button>`
      ).join("");
      const secBarHtml = `<nav class="plan-sec-bar" role="tablist" aria-label="到目标级分节切换">${secTabs}</nav>`;

      const ledeHtml = `<p class="lede">目标级（${maxLvTxt}${stopTxt}）逐级矩阵、终点能力与考试对比；改选任意步骤并确认后即时重算。</p>`;
      let bodyContent = "";
      if (planSec === "overview") {
        bodyContent = `${decBox}${ovBox}${planPassBox}${oddBox}${balBox}${planNotes}`;
      } else if (planSec === "steps" || planSec === "route" || planSec === "exam") {
        bodyContent = `<div class="grid one">${cards}</div>`;
      } else {
        bodyContent = `${decBox}${ovBox}${planPassBox}${oddBox}<div class="grid one">${cards}</div>${balBox}${planNotes}`;
      }
      return `${ledeHtml}${secBarHtml}${bodyContent}`;
    }

    // ---------- 3. 回顾 ----------
    function viewPast() {
      const list = CH.filter(c => c.hist && (!focus || U.slug(c) === focus));
      const th = ST.map(k => `<th class="n">${k}</th>`).join("");
      const EL = root.FE && root.FE.eventLogLogic;
      const renderOriginBadge = recOrEv => {
        const info = EL && EL.resolveRecordOrigin
          ? EL.resolveRecordOrigin(recOrEv)
          : { origin: "rng_inferred", source: "server_data", badgeText: "🔮 过往乱数推算", cssClass: "inferred" };
        return `<span class="ev-src-badge ${U.esc(info.cssClass)}" data-event-source="${U.esc(info.source)}" data-event-origin="${U.esc(info.origin)}">${U.esc(info.badgeText)}</span>`;
      };
      const renderTradeoffCell = (alts, kind) => {
        const tf = EL && EL.formatPastTradeoff
          ? EL.formatPastTradeoff(alts, kind)
          : { summary: "—", tone: "muted", detailsLines: [], hasAlts: false };
        if (!tf.hasAlts) return `<td class="past-alt-cell"><span class="hint">${U.esc(tf.summary)}</span></td>`;
        const clsTone = tf.tone === "warn" ? "past-alt-warn" : (tf.tone === "best" ? "past-alt-best" : "");
        const itemsHtml = tf.detailsLines.map(ln => `<li>${U.esc(ln)}</li>`).join("");
        return `<td class="past-alt-cell"><details class="past-alt-fold"><summary class="${clsTone}">${U.esc(tf.summary)}</summary><ul class="past-alt-list">${itemsHtml}</ul></details></td>`;
      };
      const cleanNote = txt => (EL && EL.sanitizePastNote ? EL.sanitizePastNote(txt) : String(txt || ""));

      return `<p class="lede">入队至今逐级成长实录、其他职业取舍与当前裸能力拆解（已隐藏乱数，来源明确标注「过往乱数推算 / 上传快照 / 本地更新」）。</p>` + list.map((c, i) => {
        const h = c.hist, wt = c.weights || [], n = h.now;
        const pw = g => `<td class="n">${U.psum(g)}</td><td class="n">${U.wsum(g, wt)}</td>`;
        const gained = n.raw.map((v, idx) => v - h.join.stats[idx]);
        const mergedEvents = EL
          ? EL.mergeCharacterTimeline(c.eventLog || [], state.clientEvents || [], c.name)
          : (c.eventLog || []);
        const originCounts = EL && EL.summarizeEventOrigins
          ? EL.summarizeEventOrigins(mergedEvents)
          : { total: mergedEvents.length, rngInferred: 0, snapshotUpload: mergedEvents.length, clientLocal: 0 };
        const cliCnt = originCounts.clientLocal;
        const activeClientEvents = mergedEvents.filter(ev => ev && ev.source === "client_local");

        // 建立 (lv, cls) -> alts 索引供统一变更日志复用「其他取舍」
        const altsByLv = new Map();
        for (const r of h.past) {
          if (r && r.alts) {
            altsByLv.set(`${r.lv}|${r.cls || ""}`, r.alts);
            if (!altsByLv.has(r.lv)) altsByLv.set(r.lv, r.alts);
          }
        }

        let pt = `<table><tr><th>等级</th><th>来源</th><th>职业</th>${th}<th class="n">点数</th><th class="n">加权分</th><th>其他取舍</th><th>说明</th></tr>
          <tr><td>Lv${h.join.lv} 入队</td><td>${renderOriginBadge({ origin: "snapshot_upload" })}</td><td>${clsLink(h.join.cls)}</td>${cells(h.join.stats)}${pw(h.join.stats)}<td class="past-alt-cell"><span class="hint">—</span></td><td class="note">${U.esc(h.join.note || "初始裸能力")}</td></tr>`;
        if (h.gap) {
          pt += `<tr><td>Lv${h.gap.frm}→${h.gap.to}</td><td>${renderOriginBadge({ origin: "rng_inferred" })}</td><td>${h.gap.n} 级合计</td>${cells(h.gap.g, true)}${pw(h.gap.g)}<td class="past-alt-cell"><span class="hint">区间合计，无逐级取舍</span></td><td class="note">入队至首次实录前合计</td></tr>`;
        }
        for (const r of h.past) {
          const origHtml = renderOriginBadge(r);
          const noteClean = cleanNote(r.note);
          if (r.kind === "考试") {
            const clsDisp = r.cls ? `考试 ${clsLink(r.cls)}` : "跳过 / 考试";
            pt += `<tr class="exam"><td>${U.esc(r.lv)}</td><td>${origHtml}</td><td>${clsDisp}</td>${ST.map(() => "<td></td>").join("")}<td></td><td></td>${renderTradeoffCell(r.alts, "考试")}<td class="note">${U.esc(noteClean)}</td></tr>`;
          } else {
            pt += `<tr><td>${U.esc(r.lv)}</td><td>${origHtml}</td><td>${clsLink(r.cls)}</td>${cells(r.g, true)}${pw(r.g)}${renderTradeoffCell(r.alts, "升级")}<td class="note">${U.esc(noteClean)}</td></tr>`;
          }
        }
        // 将本机尚未同步的本地更新事件（升级/考试/跳过）也合并进逐级记录末尾，来源标「💻 本地更新」
        for (const ev of activeClientEvents) {
          if (ev.type !== "level_up" && ev.type !== "exam" && ev.type !== "skip") continue;
          const lvTxt = ev.levelBefore != null
            ? (ev.levelAfter != null && ev.levelAfter !== ev.levelBefore ? `Lv${ev.levelBefore}→${ev.levelAfter}` : `Lv${ev.levelBefore}`)
            : "—";
          const noteClean = cleanNote(ev.note);
          if (ev.type === "level_up") {
            const gv = Array.isArray(ev.gainsVec) && ev.gainsVec.length === 9 ? ev.gainsVec : Array(9).fill(0);
            pt += `<tr class="ev-row-client"><td>${U.esc(lvTxt)}</td><td>${renderOriginBadge(ev)}</td><td>${clsLink(ev.classAfter || ev.classBefore || "")}</td>${cells(gv, true)}${pw(gv)}<td class="past-alt-cell"><span class="hint">本地待同步记录</span></td><td class="note">${U.esc(noteClean)}</td></tr>`;
          } else {
            const clsDisp = ev.examTarget ? `考试 ${clsLink(ev.examTarget)}` : "跳过";
            pt += `<tr class="exam ev-row-client"><td>${U.esc(lvTxt)}</td><td>${renderOriginBadge(ev)}</td><td>${clsDisp}</td>${ST.map(() => "<td></td>").join("")}<td></td><td></td><td class="past-alt-cell"><span class="hint">本地待同步记录</span></td><td class="note">${U.esc(noteClean)}</td></tr>`;
          }
        }
        pt += `<tr class="sum"><td colspan="3">入队以来合计</td>${cells(gained, true)}${pw(gained)}<td colspan="2" class="note">均 ${(U.psum(gained) / Math.max(1, n.lv - h.join.lv)).toFixed(1)} 点/级</td></tr>
          <tr class="sum"><td colspan="3">截图时裸能力</td>${cells(n.raw)}${pw(n.raw)}<td colspan="2" class="note">入队 + 升级合计</td></tr></table>`;

        let nt = `<table><tr><th></th>${th}<th>说明</th></tr>
          <tr><td>${shotLabel} Lv${n.lv} ${clsLink(n.cls)}</td>${cells(n.shot)}<td class="note">游戏面板</td></tr>
          <tr><td>− 职业补正</td>${cells(n.bonus.map(v => -v), true)}<td class="note">${clsLink(n.cls)}自带</td></tr>
          <tr><td>− ▲加成</td>${cells(n.boost.map(v => -v), true)}<td class="note">${U.esc(n.boost_note)}</td></tr>
          <tr class="sum"><td>= 裸能力</td>${cells(n.raw)}<td></td></tr></table>`;

        const pastTid = "past:" + c.name;
        const pastLbl = `${c.name}（回顾）`;
        const evRowsHtml = mergedEvents.map(ev => {
          const isCli = ev.source === "client_local";
          const origInfo = EL && EL.resolveRecordOrigin
            ? EL.resolveRecordOrigin(ev)
            : { origin: isCli ? "client_local" : "rng_inferred", source: ev.source || "server_data", badgeText: isCli ? "💻 本地更新" : "🔮 过往乱数推算", cssClass: isCli ? "client" : "inferred" };
          const srcBadge = `<span class="ev-src-badge ${U.esc(origInfo.cssClass)}" data-event-source="${U.esc(origInfo.source)}" data-event-origin="${U.esc(origInfo.origin)}">${U.esc(origInfo.badgeText)}</span>`;
          const typLbl = (EL && EL.EVENT_TYPE_LABELS && EL.EVENT_TYPE_LABELS[ev.type]) || ev.type;
          const lvTxt = ev.levelBefore != null
            ? (ev.levelAfter != null && ev.levelAfter !== ev.levelBefore ? `Lv${ev.levelBefore}→${ev.levelAfter}` : `Lv${ev.levelBefore}`)
            : "—";
          const clsTxt = ev.type === "exam" && ev.examTarget
            ? `考 ${clsLink(ev.examTarget)}`
            : (ev.classBefore && ev.classAfter && ev.classBefore !== ev.classAfter
              ? `${clsLink(ev.classBefore)}→${clsLink(ev.classAfter)}`
              : (ev.classAfter ? clsLink(ev.classAfter) : "—"));
          const resTxt = (ev.gains && ev.gains.length)
            ? U.esc(ev.gains.join(" "))
            : (ev.type === "exam" ? (ev.examPassed === false ? "未通过" : "通过") : (ev.skillsDelta ? U.esc(Object.entries(ev.skillsDelta).map(([k, v]) => `${k}→${v}`).join(" ")) : "—"));
          const matchedAlts = altsByLv.get(`${lvTxt}|${ev.examTarget || ev.classAfter || ""}`) || altsByLv.get(lvTxt) || null;
          const noteClean = cleanNote(ev.note);
          return `<tr class="${isCli ? "ev-row-client" : "ev-row-server"}" data-event-id="${U.esc(ev.id || "")}" data-event-source="${U.esc(ev.source || "server_data")}" data-event-origin="${U.esc(origInfo.origin)}">
            <td class="n">${ev.seq}</td>
            <td>${srcBadge}</td>
            <td><span class="tag">${U.esc(typLbl)}</span></td>
            <td>${lvTxt}</td>
            <td>${clsTxt}</td>
            <td>${resTxt}</td>
            ${renderTradeoffCell(matchedAlts, ev.type)}
            <td class="note">${U.esc(noteClean)}</td>
          </tr>`;
        }).join("");
        const evLogHtml = mergedEvents.length
          ? `<div class="sec" data-event-log-section="${U.esc(U.slug(c))}">
              <details class="more"${cliCnt > 0 ? " open" : ""}>
                <summary>📜 统一变更日志（共 ${originCounts.total} 条：📸 上传快照 ${originCounts.snapshotUpload} ｜ 🔮 过往乱数推算 ${originCounts.rngInferred} ｜ 💻 本地更新 ${originCounts.clientLocal}）</summary>
                <div class="scroll" style="margin-top:8px">
                  <table class="ev-log-tbl">
                    <tr><th class="n">#</th><th>来源</th><th>动作</th><th>等级</th><th>职业</th><th>结果/成长</th><th>其他取舍</th><th>说明</th></tr>
                    ${evRowsHtml}
                  </table>
                </div>
              </details>
            </div>`
          : "";
        return `<details class="char" id="${U.slug(c)}" data-cmt-target="${U.esc(pastTid)}" data-cmt-label="${U.esc(pastLbl)}"${focus || i === 0 ? " open" : ""}><summary><h3>${chLink(c.name)}</h3><span>Lv${h.join.lv} ${clsLink(h.join.cls)} → Lv${n.lv} ${clsLink(n.cls)} · 裸能力 ${U.psum(h.join.stats)} → ${U.psum(n.raw)} 点${cliCnt > 0 ? ` · <b class="ev-src-badge client">💻 +${cliCnt} 本地更新</b>` : ""} ${renderCommentBtn(pastTid, pastLbl, "批注")}</span></summary>
          <div class="sec" style="padding-bottom:0">${renderCommentThread(pastTid, pastLbl)}</div>
          <div class="sec"><h4>逐级记录</h4><div class="scroll">${pt}</div></div>
          <div class="sec"><h4>截图 → 裸能力拆解</h4><div class="scroll">${nt}</div></div>
          ${evLogHtml}</details>`;
      }).join("") + notesBox(["<b>裸能力</b> = 面板数值 − 职业补正 − ▲加成。", "<b>记录来源说明</b>：<b>📸 上传快照</b>＝直接由上传的游戏截图实证确认；<b>🔮 过往乱数推算</b>＝由早期观星记录或种子链反推还原；<b>💻 本地更新</b>＝在浏览器本地确认的尚未同步改动。页面已隐藏裸乱数数值，但可展开「其他取舍」查看同级其他职业的成长差异。", N_PTS]);
    }

    // ---------- 4. 到 Lv45（含 Lv35~45 未来高级职业深度优化对比） ----------
    function viewL45() {
      const list = CH.filter(c => c.l45 && (!focus || U.slug(c) === focus));
      const advGold = (RM.permitGold && RM.permitGold["上级"]) || 3000;
      const fmtCompact = steps => RL.compactRouteSegments(steps).map(x =>
        x.kind === "exam"
          ? (x.exam === "跳过" ? `<span class="need">Lv${x.lv} 跳过</span>` : `<b>Lv${x.lv} 考试（到 ${clsLink(x.exam)}）</b>`)
          : `Lv${x.from}→${x.to} ${clsLink(x.cls)}`
      ).join(" → ");

      const renderFutureAdvSection = (c, L, defaultOpen) => {
        const fa = L && L.futureAdv;
        if (!fa || !Array.isArray(fa.candidates) || !fa.candidates.length) return "";
        const bl = fa.baselines || {};
        const b0 = bl.noExam || {};
        const bs = bl.oneSkip || {};
        const stepRolls = fa.stepRolls || [];
        const stepGroupsByStep = new Map(stepRolls.map(sr => [sr.step, sr.groups || []]));

        const renderFaExtraSeeds = (diffObj, titleLbl, showBadge = true) => {
          const items = (diffObj && diffObj.extraSeeds) || [];
          const lvDiff = diffObj ? (diffObj.levelDiff || 0) : 0;
          if (!items.length && !lvDiff) return "";
          const badge = (showBadge && lvDiff) ? `${renderLevelDiffBadge(lvDiff, diffObj.endA, diffObj.endB)} ` : "";
          const lines = items.map(it => {
            const grps = stepGroupsByStep.get(it.step) || [];
            return `<div style="margin-top:2px" data-extra-seed="${it.step}">• ${U.esc(it.line)}${renderSeedGroupsHtml(grps, `第 ${it.step} 颗乱数（${it.roll}%）完整职业排列（${grps.length} 组）`)}</div>`;
          }).join("");
          return `<div class="hint" style="margin-top:3px">${badge}${titleLbl ? `<b>${U.esc(titleLbl)}</b>：` : ""}${lines}</div>`;
        };

        // 1) Lv35~45 逐级种子与 <20% 偷考乱数速览条
        const rollChips = stepRolls.map(sr => {
          const isLow = RL.isLowExamRoll(sr.roll);
          const isSkip = bs.skipStep === sr.step;
          const p1Cls = sr.bestPart1AdvCls || sr.bestAdvCls;
          const p1Delta = sr.bestPart1AdvDeltaW != null ? sr.bestPart1AdvDeltaW : sr.bestAdvDeltaW;
          const advTag = p1Delta > 0
            ? `<div class="l45-sr-adv up">第1部最高：${U.esc(p1Cls)} +${p1Delta}分${sr.bestAdvDeltaW > p1Delta ? ` <span class="hint">（他线 ${U.esc(sr.bestAdvCls)} +${sr.bestAdvDeltaW}）</span>` : ""}</div>`
            : (sr.bestAdvDeltaW > 0
              ? `<div class="l45-sr-adv hint">第1部已封顶（他线 ${U.esc(sr.bestAdvCls)} +${sr.bestAdvDeltaW}）</div>`
              : `<div class="l45-sr-adv hint">已有已封顶</div>`);
          const advPassTag = (sr.lvIfNoExam < 35 && sr.advPassPct0 != null)
            ? (sr.advCanPass0
              ? ` <span class="tag ok" title="0 训技能达标后 Lv${sr.lvIfNoExam} 上级考试预估 ${sr.advPassPct0}% > 判定 ${sr.roll}%，可提前偷考">上级估${sr.advPassPct0}%可过</span>`
              : ` <span class="hint" title="0 训 Lv${sr.lvIfNoExam} 仅 ${sr.advPassPct0}% ≤ 判定 ${sr.roll}%">上级${sr.advPassPct0}%不过</span>`)
            : "";
          return `<div class="l45-sr-chip${isLow ? " is-low-roll" : ""}${isSkip ? " is-skip" : ""}">
            <div class="l45-sr-top"><b>S+${sr.step}</b> <span class="hint">Lv${sr.lvIfNoExam}→${sr.lvIfNoExam + 1}</span> ${isLow ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡${sr.roll}%</span>` : `<span class="hint">${sr.roll}%</span>`}${advPassTag}</div>
            <div class="l45-sr-own">${U.esc(sr.ownedBestCls)} <b>${sr.ownedBestPts}点/${sr.ownedBestW}分</b></div>
            <div class="l45-sr-gains">${U.esc((sr.ownedBestGains || []).join(" "))}</div>
            ${advTag}
            ${isSkip ? `<span class="tag warn" style="margin-top:2px">1跳点</span>` : ""}
          </div>`;
        }).join("");

        // 2) 全上级职业核心收益对比表（明确区分「迪线第1部可用」vs「须他线/第3部救世篇」）
        const availSum = fa.availSummary || {
          unlocked: fa.candidates.filter(x => x.availGroup === "unlocked").length,
          part1: fa.candidates.filter(x => x.availGroup === "part1_dietrich").length,
          totalPart1: fa.candidates.filter(x => x.isPart1Dietrich !== false).length,
          later: fa.candidates.filter(x => x.isPart1Dietrich === false).length,
          unlockedNames: fa.candidates.filter(x => x.availGroup === "unlocked").map(x => x.cls),
          laterNames: fa.candidates.filter(x => x.isPart1Dietrich === false).map(x => x.cls),
        };
        const part1Cands = fa.candidates.filter(cd => cd.isPart1Dietrich !== false);
        const laterCands = fa.candidates.filter(cd => cd.isPart1Dietrich === false);
        const rolePlan = fa.rolePlan || {};
        const part1RoleCands = part1Cands.filter(cd => cd.roleFit === "role_primary" || cd.roleFit === "role_fit");
        const part1StatCands = part1Cands.filter(cd => cd.roleFit === "stat_only");
        const part1OtherCands = part1Cands.filter(cd => !["role_primary", "role_fit", "stat_only"].includes(cd.roleFit));

        const renderCandRow = cd => {
          const ee = cd.earlyExam || {};
          const be = cd.bestExam || ee;
          const pg = cd.pureGrowthExam || be;
          const dSkip = be.diffVsSkip || ee.diffVsSkip || {};
          const dNo = be.diffVsNoExam || ee.diffVsNoExam || {};
          const dPure = cd.diffBestVsPureGrowth || null;
          const isLater = cd.isPart1Dietrich === false;
          const isPrimary = cd.roleFit === "role_primary";
          const isStatOnly = cd.roleFit === "stat_only";
          const cleanAvail = (cd.availLabel || "").replace(/\s*✓\s*$/, "");
          const availPill = cd.availGroup === "unlocked"
            ? `<span class="l45-avail-pill l45-avail-unlocked" data-avail-group="unlocked">✅ ${U.esc(cleanAvail || "已解锁")}</span>`
            : (isLater
              ? `<span class="l45-avail-pill l45-avail-later" data-avail-group="later_route">🔒 ${U.esc(cleanAvail || "须他线/救世篇")}</span>`
              : `<span class="l45-avail-pill l45-avail-part1" data-avail-group="part1_dietrich">✅ ${U.esc(cleanAvail || "迪线第1部可开")}</span>`);
          const rolePill = isPrimary
            ? `<span class="l45-avail-pill l45-role-primary" data-role-fit="role_primary">⭐ 定位主推</span>`
            : (cd.roleFit === "role_fit"
              ? `<span class="l45-avail-pill l45-role-fit" data-role-fit="role_fit">✓ 定位兼容</span>`
              : (isStatOnly
                ? `<span class="l45-avail-pill l45-role-stat" data-role-fit="stat_only">💬 纯数值向</span>`
                : (cd.roleFit === "later_role"
                  ? `<span class="l45-avail-pill l45-role-later-ideal" data-role-fit="later_role">🎯 后续定位目标</span>`
                  : "")));
          const trHtml = cd.trainRanks === 0
            ? `<span class="tag ok">0 训练</span>`
            : `<span class="changed">${cd.trainRanks} 段</span><div class="hint">${U.esc((cd.trainNeed || []).join("、"))}</div>`;
          const winsHtml = (cd.potentialWins || []).length
            ? cd.potentialWins.map(w_ => `<div class="up"><b>S+${w_.step}(Lv${w_.lv})</b> ${U.esc(w_.diffText)}（+${w_.deltaW}分）</div>`).join("")
            : `<span class="hint">成长与已有池持平（面板/特技收益）</span>`;
          const examRollTag = be.isLowRoll
            ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡${be.examRoll}%</span>`
            : `<small class="hint">判 ${be.examRoll}%</small>`;
          const examPctTag = (be.examPct != null && be.examPct < 100)
            ? ` <span class="tag warn" title="Lv${be.examLv} 技能达标后预估 ${be.examPct}%${be.examCurPct != null && be.examCurPct !== be.examPct ? `（当前未练 ${be.examCurPct}%）` : ""} > 判定 ${be.examRoll}%">估${be.examPct}%</span>`
            : "";
          const usedTag = be.advUsedLevels != null
            ? ` <small class="hint">· 用 ${be.advUsedLevels} 级</small>`
            : "";
          const lateDeltaLv = (pg.examLv != null && be.examLv != null) ? (pg.examLv - be.examLv) : 0;
          const pureHint = pg.examStep !== be.examStep && pg.total > be.total
            ? `<div class="hint" style="font-size:11.5px;margin-top:2px" data-pure-growth-ref="1">纯成长晚转对照：Lv${pg.examLv}(S+${pg.examStep}) ${pg.pts}点/${pg.total}分${lateDeltaLv > 0 ? `（晚${lateDeltaLv}级·用${pg.advUsedLevels ?? 0}级）` : ""}</div>`
            : "";
          const flHtml = (cd.floorGains || []).length
            ? `<div class="ok">保底：${U.esc(cd.floorGains.join("、"))}</div>`
            : `<div class="hint">保底 +0</div>`;
          const skillLines = [
            (cd.innate || []).length ? `<div><b>固有</b>：${U.esc(cd.innate.join("、"))}</div>` : "",
            cd.mastery ? `<div><b>精通</b>：${LL.renderEntityLink(reg, "skill", cd.mastery)}${cd.masteryEffect ? `<small class="hint">（${U.esc(cd.masteryEffect)}）</small>` : ""}</div>` : "",
          ].filter(Boolean).join("");
          const panelWHtml = cd.baseStatsDiffW != null && cd.baseStatsDiffW !== 0
            ? `<div class="${cd.baseStatsDiffW > 0 ? "up" : "dn"}" style="font-size:11.5px">实战面板加权 ${cd.baseStatsDiffW > 0 ? "+" : ""}${cd.baseStatsDiffW} 分</div>`
            : "";
          const trCls = [isPrimary ? "cur" : "", isStatOnly ? "is-stat-discuss" : "", isLater ? "is-later-route" : ""].filter(Boolean).join(" ");
          return `<tr class="${trCls}" data-avail="${U.esc(cd.availGroup || "part1_dietrich")}" data-role-fit="${U.esc(cd.roleFit || "")}">
            <td>
              <b>${clsLink(cd.cls)}</b>
              <div class="l45-pill-stack">${rolePill}${availPill}</div>
              <div class="hint">${U.esc(cd.unlockTag || "")}</div>
              <div class="hint">移动 <b>${cd.move ?? "?"}</b> · ${U.esc((cd.usableSkills || []).map(x => x.replace(/术$/, "")).join("/"))}</div>
            </td>
            <td>${trHtml}</td>
            <td style="white-space:nowrap">
              <b>Lv${be.examLv}</b>（S+${be.examStep}）${examPctTag}<br>${examRollTag}${usedTag}${pureHint}
            </td>
            <td class="note">${winsHtml}${flHtml}</td>
            <td class="note">
              <div><b>${be.pts}点 / ${be.total}分</b>（Lv${be.endLv}）</div>
              <div class="hint">vs 1跳(同Lv${bs.endLv})：${fmtSignedNum(dSkip.w, "分")} / ${fmtSignedNum(dSkip.pts, "点")}（${fmtSignedStats(dSkip.g)}）</div>
              <div class="hint">vs 0考(Lv${b0.endLv})：${renderLevelDiffBadge(dNo.levelDiff, dNo.endA, dNo.endB)} ${fmtSignedNum(dNo.w, "分")} / ${fmtSignedNum(dNo.pts, "点")}（${fmtSignedStats(dNo.g)}）</div>
              ${renderFaExtraSeeds(dNo, dNo.levelDiff ? `比 0 考少升 ${Math.abs(dNo.levelDiff)} 级消耗乱数` : "与 0 考置换乱数", false)}
              ${((dPure && dPure.extraSeeds && dPure.extraSeeds.length) || (dSkip.extraSeeds && dSkip.extraSeeds.length)) ? `<details class="more" style="margin-top:2px"><summary style="font-size:11px">查看同级置换乱数</summary>
                ${dPure ? renderFaExtraSeeds(dPure, `推荐早转 Lv${be.examLv} vs 晚转 Lv${pg.examLv} 置换乱数`) : ""}
                ${renderFaExtraSeeds(dSkip, "与 1 跳置换的乱数")}
              </details>` : ""}
            </td>
            <td class="note">
              <div><b>vs ${U.esc(fa.curClass)}</b>：${U.esc(cd.baseStatsDiff)}</div>
              ${panelWHtml}
              <div class="hint">成长修正和 ${cd.growthTotal >= 0 ? "+" : ""}${cd.growthTotal}%</div>
            </td>
            <td class="note">${skillLines || "—"}</td>
          </tr>`;
        };
        const candRows = [
          ...(part1RoleCands.length ? [
            `<tr class="l45-group-sep is-role-sep" data-avail-sep="part1" data-role-sep="role_fit"><td colspan="7">⭐ 迪线第 1 部 · 定位契合上级（主推与兼容，${part1RoleCands.length} 个）</td></tr>`,
            ...part1RoleCands.map(renderCandRow),
          ] : [
            `<tr class="l45-group-sep" data-avail-sep="part1"><td colspan="7">✅ 迪线第 1 部可用上级（${part1Cands.length} 个）</td></tr>`,
            ...part1Cands.map(renderCandRow),
          ]),
          ...(part1StatCands.length ? [
            `<tr class="l45-group-sep is-stat-sep" data-role-sep="stat_only"><td colspan="7">💬 迪线第 1 部 · 纯数值向备选（偏离定位，需额外讨论 · ${part1StatCands.length} 个）</td></tr>`,
            ...part1StatCands.map(renderCandRow),
          ] : []),
          ...(part1OtherCands.length ? [
            `<tr class="l45-group-sep" data-role-sep="other_part1"><td colspan="7">📋 迪线第 1 部 · 其余可选上级（${part1OtherCands.length} 个）</td></tr>`,
            ...part1OtherCands.map(renderCandRow),
          ] : []),
          ...(laterCands.length ? [
            `<tr class="l45-group-sep" data-avail-sep="later"><td colspan="7">🔒 须他线或第 3 部救世篇解锁（${laterCands.length} 个，迪线第 1 部暂不可转）</td></tr>`,
            ...laterCands.map(renderCandRow),
          ] : []),
        ].join("");

        // 3) 双上级最佳组合（同 12 乱数到 Lv45）：区分「迪线第1部·含定位主推」「迪线第1部·纯数值」「全周期参考」
        const renderPairRow = pr => {
          const d1 = pr.diffVsOneSkip || {};
          const d0 = pr.diffVsNoExam || {};
          const p1Tag = pr.isPart1Dietrich === false
            ? `<span class="l45-avail-pill l45-avail-later">含他线/救世篇职</span>`
            : (pr.includesRolePrimary
              ? `<span class="l45-avail-pill l45-role-primary">⭐ 含定位主推 · 第1部可用</span>`
              : `<span class="l45-avail-pill l45-avail-part1">迪线第1部可用</span>`);
          return `<tr>
            <td><b>${clsLink(pr.first)}</b>（S+${pr.firstStep} · Lv${pr.firstLv}）→ <b>${clsLink(pr.second)}</b>（S+${pr.secondStep} · Lv${pr.secondLv}）<div>${p1Tag}</div></td>
            <td class="n"><b>${pr.pts}点 / ${pr.total}分</b><br><small class="hint">终点 Lv${pr.endLv}</small></td>
            <td class="note">${(pr.strictWins || []).map(w_ => `${U.esc(w_.cls)} S+${w_.step}(${U.esc(w_.diffText)})`).join("、") || "—"}</td>
            <td class="note">
              <div>vs 1跳(Lv${d1.endB})：${renderLevelDiffBadge(d1.levelDiff, d1.endA, d1.endB)} ${fmtSignedNum(d1.w, "分")} / ${fmtSignedNum(d1.pts, "点")}（${fmtSignedStats(d1.g)}）</div>
              <div class="hint">vs 0考(Lv${d0.endB})：${renderLevelDiffBadge(d0.levelDiff, d0.endA, d0.endB)} ${fmtSignedNum(d0.w, "分")} / ${fmtSignedNum(d0.pts, "点")}</div>
              ${renderFaExtraSeeds(d1, "vs 1跳消耗乱数", false)}
            </td>
          </tr>`;
        };
        const pairRowsPart1Role = ((fa.topPairsPart1Role && fa.topPairsPart1Role.length) ? fa.topPairsPart1Role : (fa.topPairsPart1 || [])).map(renderPairRow).join("");
        const pairRowsAll = (fa.topPairs || []).map(renderPairRow).join("");

        // 4) Lv45 最上级预告
        const superHtml = (fa.superPreview || []).length
          ? `<div class="l45-sub-block">
              <h5>👑 Lv45 最上级终盘展望（🔒 全部在第 3 部救世篇解锁）</h5>
              <div class="scroll"><table class="l45-adv-tbl">
                <thead><tr><th>最上级职业</th><th>所需训练</th><th>移动 / 武器</th><th>面板补正（vs ${U.esc(fa.curClass)}）</th><th>固有与精通特技</th><th>解锁途径</th></tr></thead>
                <tbody>${fa.superPreview.map(sp => `<tr class="is-later-route">
                  <td><b>${clsLink(sp.cls)}</b>${sp.isRoleIdeal ? `<div class="l45-pill-stack"><span class="l45-avail-pill l45-role-later-ideal">🎯 本命终盘</span></div>` : ""}</td>
                  <td>${sp.trainRanks === 0 ? `<span class="tag ok">0 训练</span>` : `<span class="changed">${sp.trainRanks} 段</span><div class="hint">${U.esc((sp.trainNeed || []).join("、"))}</div>`}</td>
                  <td>移动 <b>${sp.move ?? "?"}</b><div class="hint">${U.esc((sp.usableSkills || []).map(x => x.replace(/术$/, "")).join("/"))}</div></td>
                  <td class="note">${U.esc(sp.baseStatsDiff)}</td>
                  <td class="note">${(sp.innate || []).length ? `<div><b>固有</b>：${U.esc(sp.innate.join("、"))}</div>` : ""}${sp.mastery ? `<div><b>精通</b>：${LL.renderEntityLink(reg, "skill", sp.mastery)}${sp.masteryEffect ? `<small class="hint">（${U.esc(sp.masteryEffect)}）</small>` : ""}</div>` : ""}</td>
                  <td class="note hint">${U.esc(sp.unlock || "—")}</td>
                </tr>`).join("")}</tbody>
              </table></div>
            </div>`
          : "";

        const isP2PrimaryOnly = Boolean(rolePlan.p3PrimaryOnly || rolePlan.p2PrimaryOnly);
        const roleBannerHtml = rolePlan.intendedRole
          ? `<div class="l45-role-banner" data-role-plan="1"${isP2PrimaryOnly ? ' data-p2-primary-only="1"' : ""}>
              <div><b>🎯 角色定位与成长契合原则</b>：<b>${U.esc(rolePlan.intendedRole)}</b>${isP2PrimaryOnly ? ` <span class="p2-primary-only-pill">🔒 P3 铁律：高级职业仅限本命，不作纯数值优化转职</span>` : ""} · 第 1 部主推上级：${clsList(rolePlan.primaryPart1 || [], "、")}${(rolePlan.laterIdeal || []).length ? ` <span class="hint">（后续终盘衔接：${clsList(rolePlan.laterIdeal, "、")}）</span>` : ""}</div>
              ${rolePlan.rationale ? `<div class="hint" style="margin-top:3px">• <b>契合说明</b>：${U.esc(rolePlan.rationale)}</div>` : ""}
              ${!isP2PrimaryOnly && rolePlan.statDiscussionNote ? `<div class="l45-stat-discuss-note" style="margin-top:3px">• <b>💬 纯数值向额外讨论</b>：${U.esc(rolePlan.statDiscussionNote)}</div>` : ""}
            </div>`
          : "";

        const advTblHeading = isP2PrimaryOnly
          ? `⚔️ P3 本命上级职业对比（共 ${fa.candidates.length} 个 · 仅限本命：⭐ 第1部本命 → 🔒 他线/救世篇本命）`
          : `⚔️ 全 ${fa.candidates.length} 个上级职业分层对比（⭐ 定位契合 → 💬 纯数值向 → 🔒 他线/救世篇）`;
        const allPairsSummary = isP2PrimaryOnly
          ? `🌐 含他线/救世篇本命双上级组合参考（同 ${fa.seeds + 1} 颗乱数 → Lv${fa.toLv}）`
          : `🌐 全周期双上级组合参考（含纯数值与他线/救世篇 · 同 ${fa.seeds + 1} 颗乱数 → Lv${fa.toLv}）`;

        const buildInner = () => `<div class="l45-future-box" data-future-adv="${U.esc(c.name)}">
          ${roleBannerHtml}
          <div class="l45-part1-banner" data-part1-summary="1">
            <span>🧭 <b>迪托利希篇（第 1 条线 · 第 1 部）高级职业可用性</b>：</span>
            <span class="l45-avail-pill l45-avail-unlocked">✅ 已解锁 ${availSum.unlocked} 个（${U.esc((availSum.unlockedNames || []).join("、") || "无")}）</span>
            <span class="l45-avail-pill l45-avail-part1">✅ 迪线第1部可开 ${availSum.part1} 个（合计 ${availSum.totalPart1} 个可转）</span>
            <span class="l45-avail-pill l45-avail-later">🔒 须他线/救世篇 ${availSum.later} 个（${U.esc((availSum.laterNames || []).join("、"))}）</span>
          </div>
          <div class="l45-base-strip">
            <span>🎯 <b>同乱数窗口</b>：Lv${fa.fromLv} 起 <b>${fa.seeds} 颗种子</b>（已有：${clsList(fa.ownedAt35 || [], "、")}）</span>
            <span>📊 <b>0 考基准</b>（Lv${fa.fromLv}→${b0.endLv}）：<b>${b0.pts}点 / ${b0.total}分</b></span>
            <span>⏭ <b>1 跳基准</b>（S+${bs.skipStep} Lv${bs.skipLv} 判${bs.skipRoll}% → Lv${bs.endLv}）：<b>${bs.pts}点 / ${bs.total}分</b></span>
            ${(fa.lowRollSteps || []).length ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡ ${fa.lowRollSteps.length} 颗 &lt;20% 偷考乱数：${fa.lowRollSteps.map(x => `S+${x.step}(Lv${x.lvIfNoExam}·${x.roll}%)`).join("、")}</span>` : ""}
          </div>
          <div class="l45-sub-block">
            <h5>🎲 Lv${fa.fromLv}→${fa.toLv} 逐颗种子情报与 &lt;20% 偷考窗口</h5>
            <div class="l45-sr-grid">${rollChips}</div>
          </div>
          <div class="l45-sub-block">
            <h5>${advTblHeading}</h5>
            <div class="scroll"><table class="l45-adv-tbl plan-sticky-tbl">
              <thead><tr>
                <th>上级职业 / 定位 / 可用性</th>
                <th>需练技能</th>
                <th>推荐转职时机<br><small>(早转优先 · 含晚转对照)</small></th>
                <th>Lv${fa.fromLv}~${fa.toLv} 严格多涨 &amp; 保底</th>
                <th>同 ${fa.seeds} 乱数数值对比<br><small>(含等级差 &amp; 消耗乱数)</small></th>
                <th>实战面板补正<br><small>(vs ${U.esc(fa.curClass)})</small></th>
                <th>固有 &amp; 精通特技</th>
              </tr></thead>
              <tbody>${candRows}</tbody>
            </table></div>
          </div>
          ${pairRowsPart1Role ? `<div class="l45-sub-block" data-part1-pairs="1">
            <h5>✨ 迪线第 1 部 · 含定位主推双上级组合（同 ${fa.seeds + 1} 颗乱数 → Lv${fa.toLv}）</h5>
            <div class="scroll"><table class="l45-adv-tbl">
              <thead><tr><th>双上级顺序与转职时机</th><th class="n">Lv${fa.fromLv}→${fa.toLv} 总收益</th><th>严格多涨节点</th><th>同 ${fa.seeds + 1} 乱数对照（含等级差与消耗乱数）</th></tr></thead>
              <tbody>${pairRowsPart1Role}</tbody>
            </table></div>
          </div>` : ""}
          ${pairRowsAll ? `<div class="l45-sub-block">
            <details class="more"><summary>${allPairsSummary}</summary>
              <div class="scroll" style="margin-top:6px"><table class="l45-adv-tbl">
                <thead><tr><th>双上级顺序与转职时机</th><th class="n">Lv${fa.fromLv}→${fa.toLv} 总收益</th><th>严格多涨节点</th><th>同 ${fa.seeds + 1} 乱数对照（含等级差与消耗乱数）</th></tr></thead>
                <tbody>${pairRowsAll}</tbody>
              </table></div>
            </details>
          </div>` : ""}
          ${superHtml}
        </div>`;

        return `<div class="sec">
          <details class="more l45-future-fold"${defaultOpen ? " open" : ""}>
            <summary><b>🔮 Lv${fa.fromLv}~${fa.toLv} 未来上级深度优化（定位契合优先 · 迪线第 1 部可用 ${part1Cands.length} 职）</b></summary>
            ${defaultOpen ? buildInner() : lazySlot(buildInner)}
          </details>
        </div>`;
      };

      const advMinLvHdr = RM.advExamMinLevel || 32;
      const rows = list.map(c => {
        const L = c.l45;
        const fa = L.futureAdv;
        const rp = (fa && fa.rolePlan) || {};
        const p1RoleTop = fa && (fa.part1RoleTopCls || fa.part1TopCls || "");
        const p1TopCand = fa && Array.isArray(fa.candidates) ? fa.candidates.find(cd => cd.cls === p1RoleTop) : null;
        const p1TopBe = p1TopCand && p1TopCand.bestExam;
        const p1TopLvTxt = p1TopBe ? `（Lv${p1TopBe.examLv}${p1TopBe.examPct != null && p1TopBe.examPct < 100 ? ` · 估${p1TopBe.examPct}%` : ""}）` : "";
        const statNotable = rp.statOnlyNotable || [];
        const lowCnt = fa && fa.lowRollSteps ? fa.lowRollSteps.length : 0;
        const statDiscussHtml = statNotable.length
          ? `<div class="hint" title="纯数值候选：${U.esc(statNotable.join("、"))}">💬 纯数值讨论：${statNotable.length <= 3 ? clsList(statNotable, "、") : `${clsList(statNotable.slice(0, 3), "、")} 等${statNotable.length}职`}</div>`
          : `<div class="hint" style="color:var(--good)">✓ 定位与数值一致</div>`;
        const advRecHtml = L.adv
          ? `<div><b>${clsLink(L.adv.exam)}</b>（Lv${L.adv.lv}${L.adv.usedLevels != null ? ` · 用${L.adv.usedLevels}级` : ""}）${p1RoleTop && p1RoleTop !== L.adv.exam ? ` · 第1部主推 ${clsLink(p1RoleTop)}${p1TopLvTxt}` : ""}</div>${statDiscussHtml}`
          : (p1RoleTop
            ? `<div>⭐ ${clsLink(p1RoleTop)}${p1TopLvTxt}${(rp.primaryPart1 || []).length > 1 ? ` / ${clsLink(rp.primaryPart1[1])}` : ""}</div>${statDiscussHtml}`
            : "不转上级更好");
        return `<tr>
          <td><a href="#l45" data-go="${U.slug(c)}">${U.esc(U.shortName(c.name))}</a></td>
          <td class="n">Lv${L.from}→45</td>
          <td class="n">${L.pts}</td>
          <td class="n"><b>${L.total}</b></td>
          <td>${advRecHtml}</td>
          <td class="n">${lowCnt ? `<span class="low-roll-badge" data-low-exam-roll="1">⚡ ${lowCnt}步</span>` : "—"}</td>
          <td class="n ${L.loss > 3 ? "dn" : ""}">${L.diffs.length ? L.loss : "—"}</td>
        </tr>`;
      }).join("");
      const cards = list.map((c, idx) => {
        const L = c.l45;
        const l45Tid = "l45:" + c.name;
        const l45Lbl = `${c.name}（到 Lv45）`;
        const tgtLv = c.planTo || 35;
        const isLord = Boolean(c.isLord || (RM.currentLord && c.name === RM.currentLord));
        const reqAdvList = L.requiredAdv || [];
        const reqAdvHint = reqAdvList.length
          ? ` 目标上级：<b>${clsList(reqAdvList, "、")}</b>${reqAdvList.map(ac => {
              const tr = (L.requiredAdvTrain && L.requiredAdvTrain[ac]) || [];
              return tr.length ? `（Lv${advMinLvHdr}+ 考前练：${U.esc(tr.join("、"))}）` : "";
            }).join("")}。`
          : "";
        const lowInSteps = (L.steps || []).filter(s => RL.isLowExamRoll(s.roll));
        const lowInStepsHtml = lowInSteps.length
          ? `<div class="low-roll-banner" style="margin-top:6px"><span class="low-roll-badge" data-low-exam-roll="1">⚡ 全程 ${lowInSteps.length} 步转职乱数 &lt;20%</span><span class="hint">${lowInSteps.map(s => `Lv${s.lv}${s.exam ? `(${s.exam})` : ""} <code>${s.roll}%</code>`).join("、")}</span></div>`
          : "";
        return `<article class="card" data-slug="${U.slug(c)}" id="${U.slug(c)}" data-cmt-target="${U.esc(l45Tid)}" data-cmt-label="${U.esc(l45Lbl)}"><div class="ch"><div class="ct"><h3>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${chLink(c.name)}</h3><span class="lv">Lv${L.from}→45</span><span class="r">${U.PW(L.pts, L.total)} · 到目标级 Lv${tgtLv} ${L.plan35.total} 分 ${renderCommentBtn(l45Tid, l45Lbl, "批注")}</span></div></div>
          ${renderCommentThread(l45Tid, l45Lbl)}
          <div class="sec"><h4>当前名声（Lv${RM.renown ?? "?"}）约束结论</h4><p class="txt">${L.adv ? `转 <b>${clsLink(L.adv.exam)}</b>（Lv${L.adv.lv}${L.adv.usedLevels != null ? ` · 升级用 ${L.adv.usedLevels} 级` : ""}）` : "当前名声 Lv" + (RM.renown ?? "?") + " 下暂未触发上级考试（名声 Lv8+ 候选见下方）"}。${reqAdvHint} 当前可选上级：${(L.advOptions || []).length ? clsList(L.advOptions, "、") : "无（需名声 Lv8+）"}。</p>${lowInStepsHtml}</div>
          ${renderFutureAdvSection(c, L, Boolean(isLord || focus || idx === 0))}
          <div class="sec"><h4>路线（Lv${L.from}→45）</h4><p class="txt">${fmtCompact(L.steps)}</p></div>
          <div class="sec"><h4>与目标级（Lv${tgtLv}）路线对照</h4>${L.diffs.length ? `<p class="txt">Lv${advMinLvHdr} 前安排不同：沿目标级走再最优为 ${U.PW(L.follow.pts, L.follow.total)}，扣手形差 <b>${L.loss}</b> 分。</p>` : `<p class="txt">Lv${advMinLvHdr} 前考试安排完全一致。</p>`}</div>
          <div class="sec"><h4>Lv45 时累计成长</h4><p class="txt">${U.esc(L.add.map((v, i) => (v ? ST[i] + "+" + v : "")).filter(Boolean).join(" "))}</p></div>
        </article>`;
      }).join("");
      const l45PassSum = RL.summarizeL45ExamPasses(list, { classTierMap, permitGold: RM.permitGold, inventory: RM.examPassInventory });
      const l45PassBox = renderExamPassesBox(l45PassSum, {
        title: "🎫 到 Lv45 · 考试券总体需求统计（含上级考试券）",
        targetId: "l45:exam-passes",
        targetLabel: "到 Lv45 · 考试券总体需求统计",
        secId: "sec-l45-passes",
        hashNav: "#l45",
        showDoneCol: false,
      });
      return `<p class="lede">Lv${advMinLvHdr}→45 上级转职规划（Lv32/33/34 按 18%/32%/50% 公式门控）：⭐ 定位契合置顶、💬 纯数值备选单列，区分 ✅ 迪线第 1 部可用（11 职）与 🔒 他线/救世篇解锁（6 上级 + 最上级）。</p>
        <section class="alerts"><h2>一览</h2><div class="scroll"><table><tr><th>角色</th><th class="n">等级</th><th class="n">点数</th><th class="n">加权分</th><th>迪线第 1 部定位主推（+ 纯数值讨论）</th><th class="n">低乱数(&lt;20%)</th><th class="n">按目标级差</th></tr>${rows}</table></div></section>
        ${l45PassBox}
        <div class="grid one">${cards}</div>` + notesBox([N_PTS, `上级手形 ${advGold}G；迪线第 1 部可转 11 上级（已解锁卫士 + 名声8 常规 8 职 + 锻造师 + 名声10 游侠），其余 6 上级与最上级需他线或救世篇解锁。`]);
    }

    // ---------- 5. 长线观星 ----------
    function viewLong() {
      const SG = root.FE && root.FE.stargazeLogic;
      const sgClasses = (D && D.stargaze && D.stargaze.growthData && D.stargaze.growthData.classes) || {};
      const sgClassMeta = (D && D.stargaze && D.stargaze.classMeta) || {};
      const allClassNames = Object.keys(sgClasses);
      const longClassMap = (state && state.longClass) || {};
      const longChars = CH.filter(c => c.long);
      const basicGold = (RM.permitGold && RM.permitGold["初级"]) || 300;

      const resolveLong = c => {
        const base = c.long;
        const sl = U.slug(c);
        const sel = longClassMap[sl] || "";
        if (!sel || sel === base.baseClass || !SG || typeof SG.computeLongOutlook !== "function" || base.seed == null) {
          return { L: base, selKey: base.baseClass || "__personal__" };
        }
        const isPersonal = sel === "__personal__";
        const clsObj = !isPersonal ? sgClasses[sel] : null;
        if (!isPersonal && !clsObj) return { L: base, selKey: base.baseClass || "__personal__" };
        const mod = isPersonal ? [0, 0, 0, 0, 0, 0, 0, 0, 0] : (clsObj.mod || [0, 0, 0, 0, 0, 0, 0, 0, 0]);
        const computed = SG.computeLongOutlook({
          seed: base.seed,
          level: base.level,
          target: base.target || c.planTo || 35,
          baseClass: isPersonal ? "个人基础" : sel,
          personal: base.personal,
          classMod: mod,
          weights: base.w,
          skipRule: base.skipRule,
          basicGold,
        });
        return { L: computed || base, selKey: sel };
      };

      const resolvedAll = longChars.map(c => ({ c, ...resolveLong(c) }));
      const list = resolvedAll.filter(x => !focus || U.slug(x.c) === focus);

      const fmtModCell = v => {
        if (!v) return `<span class="hint">0%</span>`;
        return `<span class="${v > 0 ? "up" : "dn"}">${v > 0 ? `+${v}%` : `${v}%`}</span>`;
      };

      const rows = resolvedAll.map(({ c, L }) => {
        const st = L.stats, td = L.got - L.exp, wc = L.wcur, r = L.wrec;
        const srt = [...st].sort((a, b) => a.diff - b.diff || a.got - b.got);
        const s5 = st.reduce((a, x) => a + x.per[5].max, 0);
        const baseLbl = L.baseClass === "个人基础" ? `<span class="cat-pill">个人基础</span>` : clsLink(L.baseClass || c.curClass || "");
        return `<tr><td><a href="#long" data-go="${U.slug(c)}">${U.esc(U.shortName(c.name))}</a></td><td>${baseLbl}</td><td class="n">${L.got} / ${L.exp}</td><td class="n"><span class="vs ${td >= 5 ? "up" : td <= -5 ? "dn" : "eq"}">${U.f1(td)}</span></td>
          <td><span class="vs ${dc(srt[8].diff)}">${U.esc(srt[8].k)} ${U.f1(srt[8].diff)}</span></td><td><span class="vs ${dc(srt[0].diff)}">${U.esc(srt[0].k)} ${U.f1(srt[0].diff)}</span></td>
          <td class="n">${s5}</td><td class="n">${wc[0].sc}</td><td class="n up"><b>${wc[r].sc}</b></td><td class="n">${r}</td><td class="n">${U.sgn(wc[r].sc - wc[0].sc)}</td><td class="note">${U.esc(L.oneline || "")}</td></tr>`;
      }).join("");

      const cards = list.map(({ c, L, selKey }, i) => {
        const k = U.slug(c), S = longS[k] ?? LONG_DEF, lv0 = L.level, wt = L.w, wc = L.wcur, wl = L.wlo, r = L.wrec;
        const longTid = "long:" + c.name;
        const longLbl = `${c.name}（长线观星）`;
        const defCls = (c.long && c.long.baseClass) || c.curClass || "";
        const plannedClasses = [];
        for (const st of (c.steps || [])) {
          if (st && st.cls && sgClasses[st.cls]) plannedClasses.push(st.cls);
        }
        if (c.l45 && c.l45.adv && c.l45.adv.exam && sgClasses[c.l45.adv.exam]) {
          plannedClasses.push(c.l45.adv.exam);
        }
        const quickClasses = [...new Set([defCls, ...(c.owned || []), ...plannedClasses].filter(nm => nm && nm !== "平民" && sgClasses[nm]))];
        const quickPills = [
          `<button type="button" class="pill${selKey === defCls ? " on" : ""}" data-long-cls="${U.esc(defCls)}" data-long-slug="${k}">当前：${U.esc(defCls)}</button>`,
          `<button type="button" class="pill${selKey === "__personal__" ? " on" : ""}" data-long-cls="__personal__" data-long-slug="${k}">个人基础（+0%）</button>`,
          ...quickClasses.filter(nm => nm !== defCls).slice(0, 6).map(nm =>
            `<button type="button" class="pill${selKey === nm ? " on" : ""}" data-long-cls="${U.esc(nm)}" data-long-slug="${k}">${U.esc(nm)}</button>`
          ),
        ].join("");

        const pickerGroups = (SG && SG.groupClassesForPicker && allClassNames.length)
          ? SG.groupClassesForPicker(allClassNames, sgClassMeta, c.owned || [], "")
          : [];
        const selOpts = [
          `<option value="__personal__"${selKey === "__personal__" ? " selected" : ""}>个人基础（无职业修正 · 合计 ${(L.personal || []).reduce((a, b) => a + b, 0)}%）</option>`,
          ...pickerGroups.map(grp =>
            `<optgroup label="${U.esc(grp.label)}">${grp.items.map(it => {
              const mod = (sgClasses[it.name] && sgClasses[it.name].mod) || [];
              const modSum = mod.reduce((a, b) => a + b, 0);
              const tag = modSum ? `（修正 ${modSum > 0 ? `+${modSum}` : modSum}%）` : "（修正 0%）";
              return `<option value="${U.esc(it.name)}"${selKey === it.name ? " selected" : ""}>${U.esc(it.name)}${tag}</option>`;
            }).join("")}</optgroup>`
          ),
        ].join("");

        const baseSumTag = L.baseClass === "个人基础" ? "个人基础" : `职业 ${L.baseClass}`;
        const totPers = (L.personal || []).reduce((a, b) => a + b, 0);
        const totRate = (L.growth || []).reduce((a, b) => a + b, 0);
        const mountNote = c.mount ? " · 不含坐骑加成" : "";
        const isLongOpen = Boolean(focus || i === 0);
        const buildLongBody = () => {
          const segH = L.stats[0].seg.map((_, q) => `<th class="n">Lv${lv0 + q * 10}～</th>`).join("");
          const trs = L.stats.map((x, q) => {
            const p = x.per[S];
            const persVal = x.personal != null ? x.personal : (L.personal ? L.personal[q] : x.rate);
            const modVal = x.classMod != null ? x.classMod : (L.classMod ? L.classMod[q] : (x.rate - persVal));
            return `<tr><td><b>${U.esc(x.k)}</b></td><td class="n">${wt[q]}</td><td class="n">${persVal}%</td><td class="n">${fmtModCell(modVal)}</td><td class="n"><b>${x.rate}%</b></td><td class="n"><b>${x.got}</b></td><td class="n">${x.exp}</td><td class="n ${dc(x.diff)}">${U.f1(x.diff)}</td>${x.seg.map(v => `<td class="n">${v}</td>`).join("")}<td class="n up">${p.max}</td><td class="n dn">${p.min}</td><td class="note">${U.esc(x.note || "")}</td><td class="note">${S ? U.lvTxt(RL.skipLevelsFor(lv0, S, p.skip)) : "—"}</td></tr>`;
          }).join("");
          const grid = L.stats.map((x, q) => `<div class="hrow"><span class="hk">${U.esc(x.k)}</span>${L.hits.slice(0, 40).map((h, j) => `<i class="${h[q] ? "on" : ""}${j % 10 === 0 ? " s" : ""}" title="Lv${lv0 + j}→${lv0 + j + 1}"></i>`).join("")}<span class="hn">${x.got}</span></div>`).join("")
            + `<div class="hrow"><span class="hk">加权</span>${L.wsc.slice(0, 40).map((v, j) => `<i class="w ${v >= 22 ? "g" : v <= 10 ? "b" : ""}${j % 10 === 0 ? " s" : ""}">${v}</i>`).join("")}<span class="hn"></span></div>`;
          return `<div class="sec">
            ${renderCommentThread(longTid, longLbl)}
            <div class="long-cls-bar">
              <span class="sk-flbl">观星基准职业</span>
              <div class="pills">${quickPills}</div>
              ${allClassNames.length ? `<select class="sg-sel sm" data-long-cls-sel="${k}" aria-label="切换 ${U.esc(c.name)} 的长线观星基准职业">${selOpts}</select>` : ""}
              <span class="hint">成长合计：个人 ${totPers}% → 当前口径 <b>${totRate}%</b>（保底 2 项${mountNote}）</span>
            </div>
            <h4>总结</h4><ul class="adv">${L.summary.map(a => `<li>${U.esc(a)}</li>`).join("")}</ul>
            <h4>养成建议</h4><ul class="adv">${L.advice.map(a => `<li>${U.esc(a)}</li>`).join("")}</ul>
            <h4>加权：整体跳过</h4>
            <div class="lvsum"><div><small>不跳过</small><b>${wc[0].sc} 分</b></div><div class="hi"><small>建议跳 ${r} 次（约 ${r * basicGold}G）</small><b>${wc[r].sc} 分</b></div><div class="lo"><small>跳错同次</small><b>${wl[r].sc} 分</b></div><div><small>跳满 20 次</small><b>${wc[20].sc} 分</b></div><div><small>期望均值</small><b>${L.wexp} 分</b></div></div>
            <p class="hint" style="margin:0"><b>建议跳过级</b>：${U.lvTxt(wc[r].lvs)}</p>
            <h4>单项：只为一项跳过</h4>
            <div class="skctl"><label>每项最多跳过 <input type="range" min="0" max="20" value="${S}" data-long="${k}"></label><b>${S}</b> 次${S === LONG_DEF ? "" : `　<a href="#long" data-longrec="${k}">回到 ${LONG_DEF} 次</a>`}</div>
            <div class="scroll"><table><tr><th>能力</th><th class="n">权重</th><th class="n">个人</th><th class="n">职业修正</th><th class="n">合计成长率</th><th class="n">不跳</th><th class="n">期望</th><th class="n">差值</th>${segH}<th class="n">跳 ${S} 最高</th><th class="n">跳 ${S} 最低</th><th>总结</th><th>跳过位置</th></tr>${trs}</table></div>
            <h4>逐级命中热图</h4><div class="scroll"><div class="hgrid">${grid}</div></div>
          </div>`;
        };
        return `<details class="char" id="${k}" data-slug="${k}" data-cmt-target="${U.esc(longTid)}" data-cmt-label="${U.esc(longLbl)}"${isLongOpen ? " open" : ""}><summary><h3>${chLink(c.name)}</h3><span>${U.esc(baseSumTag)} · Lv${L.level}→${L.end} · 点数 ${L.got}（期望 ${L.exp}，${U.f1(L.got - L.exp)}）· 跳 ${r} 次最高 ${wc[r].sc} 分 ${renderCommentBtn(longTid, longLbl, "批注")}</span></summary>${isLongOpen ? buildLongBody() : lazySlot(buildLongBody)}</details>`;
      }).join("");
      return `<p class="lede">从当前种子往后推演 40 级（默认按实机职业成长率，不含坐骑），可在卡片内切换「个人基础」或任意职业重算。</p>
        <section class="alerts"><h2>全员对比（${longChars.length} 人 · 40 级）</h2><div class="scroll"><table><tr><th>角色</th><th>基准职业</th><th class="n">涨 / 期望</th><th class="n">差值</th><th>最好</th><th>最差</th><th class="n">单项跳5上限和</th><th class="n">不跳</th><th class="n">建议跳后</th><th class="n">跳次</th><th class="n">多</th><th>总结</th></tr>${rows}</table></div></section>
        <div class="grid one">${cards}</div>` + notesBox([
          "<b>合计成长率</b> = 个人基础 + 基准职业修正（下限 0%，不含坐骑，单级保底 2 项）。",
          "<b>期望</b> = 40 × 合计成长率（实际含保底补点，低成长职业实得通常略高于裸期望）。",
          N_PTS,
        ]);
    }

    // ---------- 6. 职业选择与选择原因 ----------
    function viewOpts() {
      const smOpts = r => { const a = r.opts.filter(x => !x.ruleBlocked); return a.length ? a : [{ cls: "—", ok: false, why: "不练技能能考的中级都没有" }]; };
      const swCountCell = d => {
        const sc = RL.formatSwitchCountCell(d);
        const cls = sc.tone === "ok" ? "ok" : (sc.tone === "bad" ? "bad" : "hint");
        return `<td class="n"><b>${U.esc(sc.main)}</b>${sc.sub ? `<br><small class="${cls}">${U.esc(sc.sub)}</small>` : ""}</td>`;
      };

      const smTable = o => {
        const ws = (o.skipMid || []).filter(w => w.skips.length);
        if (!ws.length) return `<p class="txt" style="font-size:13px"><span class="lab">跳过改考中级</span>当前路线无跳过等级。</p>`;
        return ws.map(w => {
          const blk = [];
          for (const r of w.skips) for (const x of r.opts) if (x.ruleBlocked) blk.push(`Lv${r.lv} ${x.cls}（${x.ranks} 段）`);
          const baseSwTxt = w.baseSwitchesBefore36 != null ? ` · 原跳过 Lv36 前换职 ${w.baseSwitchesBefore36} 次` : "";
          return `<p class="txt" style="font-size:13px"><span class="lab">跳过改考中级 · ${w.target === o.target ? `到 Lv${w.target}` : "到 Lv45"}</span>同 ${w.seeds} 乱数对照${baseSwTxt}</p>
            <div class="scroll"><table class="opts-sm-tbl"><colgroup><col style="width:6%"><col style="width:5%"><col style="width:9%"><col style="width:8%"><col style="width:5%"><col style="width:8%"><col style="width:22%"><col style="width:5%"><col style="width:6%"><col style="width:6%"><col style="width:7%"><col style="width:6%"><col style="width:7%"></colgroup><thead><tr><th class="n">跳过级</th><th class="n">判定</th><th>改考</th><th class="n">成功率<br><small>练够 / 不练</small></th><th class="n">先练</th><th class="n">用它升级</th><th>能力差</th><th class="n">点数</th><th class="n">加权分</th><th class="n">转职保底</th><th class="n">Lv36前换职</th><th class="n">金币</th><th>结论</th></tr></thead><tbody>
            ${w.skips.map(r => smOpts(r).map((x, i, a) => `<tr${x.worth ? ' class="cur"' : ""}>${i ? "" : `<td class="n" rowspan="${a.length}">Lv${r.lv}</td><td class="n" rowspan="${a.length}">${r.roll}%</td>`}<td><b>${clsLink(x.cls)}</b></td><td class="n">${x.pct ?? "—"}% / ${x.pctNow ?? "—"}%</td>${x.ok ? `<td class="n">${x.ranks ? x.ranks + " 段" : "—"}</td><td class="n">${fmtUsedLevels(x.used, x.usedStrict, x.usedTied, !!(x.floor && x.floor.length))}</td><td class="note">${fmtSignedStats(x.d.g)}${x.d.endA != null && x.d.endB != null && x.d.endA !== x.d.endB ? `<br><small class="hint">同 ${x.d.seeds} 乱数：改考 Lv${x.d.endA} vs 原跳过 Lv${x.d.endB}</small>` : ""}${renderSeedDiffDetailHtml(x.d.seedDiffDetail, x.d.seedDiff, true, x.d.extraSeeds, { showHeadline: false })}</td><td class="n">${fmtSignedNum(x.d.pts)}</td><td class="n">${fmtSignedNum(x.d.total)}</td><td class="n">${x.d.floorPts ? `<b class="ok">${U.sgn(x.d.floorPts)} 点</b>` : `<span class="hint">无转职保底</span>`}</td>${swCountCell(x.d)}<td class="n">${fmtSignedNum(x.d.gold, "G", true)}</td><td class="note">${x.worth ? "值得" : x.used ? "不值得" : "考过用不上"}</td>` : `<td colspan="9" class="note">${U.esc(x.why)}</td>`}</tr>`).join("")).join("")}</tbody></table></div>
            ${blk.length ? `<p class="hint">本档不练，不考虑：${U.esc(blk.join("、"))}</p>` : ""}`;
        }).join("");
      };

      const renderSeedDiffHtml = (list, detail, extraSeeds, opts) => renderSeedDiffDetailHtml(detail, list, false, extraSeeds, opts);

      const renderHighlightsBox = (c, o) => {
        const hi = RL.summarizeOptionHighlights(o, c.weights, ST);
        if (!hi) return "";
        const baseLbl = o.baselineLabel || (o.required && o.required.length ? `仅考必考（${o.required.join("+")}）基准` : "不考新职业基准");
        const fmtName = x => x.isBaseline
          ? `<b>${U.esc(x.cls)}</b>`
          : `<b>${clsLink(x.baseCls || x.cls)}</b>${x.floorOnly ? `<span class="cat-pill" style="margin-left:3px">仅吃转职保底</span>` : ""}`;
        const fmtCand = x => {
          const nm = `${fmtName(x)}${x.isBaseline ? "" : `<small>（Lv${x.lv}${x.ruleBlocked ? "·不练" : ""}）</small>`}`;
          const aV = x.g[hi.idxA] || 0;
          const bV = x.g[hi.idxB] || 0;
          const sumV = aV + bV;
          const fl = x.floor && x.floor.length ? ` · 保底 ${U.esc(x.floor.join("、"))}` : "";
          const lvTag = x.levelDiff ? ` ${renderLevelDiffBadge(x.levelDiff, x.endA, x.endB)}` : "";
          return `${nm}${lvTag}：${U.esc(hi.statA)}${fmtSignedNum(aV)} / ${U.esc(hi.statB)}${fmtSignedNum(bV)}（和 ${fmtSignedNum(sumV)}；总 ${fmtSignedNum(x.pts)}点，加权 ${fmtSignedNum(x.total)}，${fmtSignedNum(x.gold, "G", true)}${fl}）`;
        };
        const fmtSingle = (x, idx, label) => {
          const nm = `${fmtName(x)}${!x.isBaseline && x.ruleBlocked ? "<small>（不练）</small>" : ""}`;
          const lvTag = x.levelDiff ? ` <small>（${U.sgn(x.levelDiff)}级）</small>` : "";
          return `${nm} ${U.esc(label)}${fmtSignedNum(x.g[idx] || 0)}（加权 ${fmtSignedNum(x.total)}）${lvTag}`;
        };
        return `<div class="opts-hi" style="margin-bottom:10px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg)">
          <div style="font-weight:700;font-size:13px;margin-bottom:4px">🎯 核心属性最高选项速览（到 Lv${o.target}，相对${U.esc(baseLbl)} · 含转职保底）</div>
          <ul class="txt" style="margin:4px 0 0 18px;font-size:13px">
            <li><b>${U.esc(hi.statA)}+${U.esc(hi.statB)} 之和排行</b>：${hi.pairTop.map(fmtCand).join("；")}</li>
            <li><b>单项最高</b>：${U.esc(hi.statA)} → ${hi.statATop.map(x => fmtSingle(x, hi.idxA, hi.statA)).join(" / ")}；${U.esc(hi.statB)} → ${hi.statBTop.map(x => fmtSingle(x, hi.idxB, hi.statB)).join(" / ")}；加权分 → ${hi.weightedTop.map(x => `${fmtName(x)}（${fmtSignedNum(x.total)} 分${x.levelDiff ? ` · ${U.sgn(x.levelDiff)}级` : ""}）`).join(" / ")}</li>
          </ul>
        </div>`;
      };

      const reasonsBox = name => {
        const r = REASONS[name]; if (!r) return "";
        const rt = r.route;
        const chObj = charByName.get(name) || null;
        const dtxt = d => `${d.levelDiff ? renderLevelDiffBadge(d.levelDiff, d.endA, d.endB) + " " : ""}${fmtSignedStats(d.g)}；点数 ${fmtSignedNum(d.pts)}，加权 ${fmtSignedNum(d.w)}${d.floorW != null ? (d.floorW ? `（含保底差 ${fmtSignedNum(d.floorW, " 分")}）` : `（无保底差）`) : ""}；金币 ${fmtSignedNum(d.gold, "G", true)}；训练 ${fmtSignedNum(d.train, " 段", true)}`;
        const ex = rt.exams.map(e => {
          const stepMatch = chObj
            ? ((chObj.steps || []).find(st => st.src === "plan" && st.exam && st.cls === e.cls && (e.roll == null || st.roll === e.roll))
                || (chObj.steps || []).find(st => st.src === "plan" && st.exam && st.cls === e.cls))
            : null;
          const fallbackStep = { exam: true, cls: e.cls, roll: e.roll, pct: e.pct, curPct: e.curPct, floor: e.floor, use: [e.used, "", 0, e.usedStrict, e.usedTied] };
          const ben = chObj ? RL.resolveExamBenefit(chObj, stepMatch || fallbackStep, REASONS, OPTS, e.cls, e.lv) : null;
          const benBlock = ben
            ? renderExamBenefitBlock(ben, { mode: "detail", showVsDrop: true })
            : (e.vsDrop
                ? `<br><span class="hint">vs 不考它（同 ${rt.seeds} 乱数${e.vsDrop.levelDiff ? "" : ` · 同到 Lv${rt.endLv}`}，已含转职保底口径）：</span>${dtxt(e.vsDrop)}${renderSeedDiffHtml(e.vsDrop.seedDiff, e.vsDrop.seedDiffDetail, e.vsDrop.extraSeeds, { showBadge: !e.vsDrop.levelDiff, showHeadline: false })}`
                : `<br><span class="hint">${U.esc(e.dropNote || "")}</span>`);
          return `<li><b>Lv${e.lv} ${clsLink(e.cls)}</b> <small>${U.esc(e.tier || "")}｜判定 ${e.roll}%｜${fmtExamRate({ pct: e.pct, curPct: e.curPct, train: e.trainSkills }, true)}｜${floorBadgeOf(name, e.cls, e.floor)}</small>${benBlock}${e.why ? `<div class="hint" style="margin-top:2px">${U.esc(e.why)}</div>` : ""}${e.trainSkills && e.trainSkills.length ? `<div class="changed" style="margin-top:2px">🎯 Lv${e.lv} 考前练：${U.esc(e.trainSkills.join("、"))}（${e.trainRanks} 段）</div>` : ""}${timingBox(e)}</li>`;
        }).join("") || "<li>不考新职业</li>";
        const mids = r.mids.map(m => {
          const vr = m.vsRoute;
          const scopeStr = vr ? `同 ${vr.seeds || rt.seeds} 乱数${vr.levelDiff ? "" : ` · 同到 Lv${vr.endA ?? rt.endLv}`}` : "";
          return `<li><b>${clsLink(m.cls)}</b> <small>（${floorBadgeOf(name, m.cls, m.floor)}）</small>：${U.esc(m.why)}${vr ? `<br><span class="hint">vs 现路线（${scopeStr}）：</span>${dtxt(vr)}${renderSeedDiffHtml(vr.seedDiff, vr.seedDiffDetail, vr.extraSeeds, { showBadge: !vr.levelDiff, showHeadline: false })}` : ""}</li>`;
        }).join("");
        const exc = r.excluded.length ? `<p class="hint">排除：${r.excluded.map(x => `${clsLink(x.cls)}（${U.esc(x.why)}）`).join("、")}</p>` : "";
        const stopNote = rt.stopAdv ? `<p class="txt"><span class="sev warn">Lv${rt.stopAdv.lv} 留作上级转职</span> 第 ${rt.stopAdv.step + 1} 颗乱数（Lv${rt.stopAdv.lv}）${U.esc(rt.stopAdv.reason || "差乱数")}，留作上级转职并停止后续规划。</p>` : "";
        return `<div class="sec"><h4>选择原因</h4><p class="txt">到 Lv${rt.endLv}（${rt.seeds} 乱数）：${U.esc(rt.end.map((v, i) => ST[i] + v).join(" "))}；点数 +${rt.pts}，加权 +${rt.w}；${rt.gold}G；训练 ${rt.train} 段；跳过 ${rt.skips} 次。${U.esc(r.tier)} ${r.trainAllowed ? "可" : "不"}练技能。</p>${stopNote}<h4>路线考试</h4><ul>${ex}</ul>${mids ? `<h4>未选中级（同 ${rt.seeds} 乱数比到 Lv${r.target} · 含保底）</h4><ul>${mids}</ul>` : ""}${exc}</div>`;
      };

      const cards = CH.filter(c => !focus || U.slug(c) === focus).map(c => {
        const o = OPTS[c.name]; if (!o) return "";
        const tid = "opts:" + c.name;
        const tlbl = `${c.name}（职业选择 · ${o.tier}）`;
        const hasCmt = (cmtSum.byTarget[tid] && cmtSum.byTarget[tid].total > 0) || (commentDraft && commentDraft.targetId === tid);
        const isOptsOpen = Boolean(focus || hasCmt);
        const buildOptsBody = () => {
          const baseLbl = o.baselineLabel || (o.required && o.required.length ? `仅考必考（${o.required.join("+")}）基准` : "不考新职业基准");
          const diffCell = d => d
            ? `<td class="note">${fmtSignedStats(d.g)}${!(d.seedDiffDetail && d.seedDiffDetail.levelDiff) && d.endA != null && d.endB != null && d.endA !== d.endB ? `<br><small class="hint">同 ${d.seeds} 乱数：考 Lv${d.endA} vs 基准 Lv${d.endB}</small>` : ""}${renderSeedDiffDetailHtml(d.seedDiffDetail, d.seedDiff, true, d.extraSeeds, { showHeadline: false })}</td><td class="n">${fmtSignedNum(U.psum(d.g))}</td><td class="n">${fmtSignedNum(d.total)}</td>${swCountCell(d)}`
            : `<td>—</td><td class="n">—</td><td class="n">—</td><td class="n">—</td>`;
          const blk = o.options.filter(x => x.ok && x.ruleBlocked);
          const rows = o.options.filter(x => !(x.ok && x.ruleBlocked)).map(x => x.ok
            ? `<tr${x.rec ? ' class="cur"' : ""}><td><b>${clsLink(x.cls)}</b> <small>${U.esc(x.tier || "")}</small>${x.floorOnly ? ' <span class="cat-pill">仅吃转职保底 · 不升级</span>' : ""}${x.rec ? ' <span class="rec r1">推荐</span>' : ""}</td><td class="n">Lv${x.lv}</td><td class="n">${x.roll}%</td><td class="n">${o.trainAllowed ? `${x.pct ?? "—"}%${x.ranks ? `<br><small>不练 ${x.pctNow ?? "—"}%</small>` : ""}` : `${x.pctNow ?? "—"}%${x.ranks ? `<br><small>练后 ${x.pct ?? "—"}%</small>` : ""}`}</td><td class="note">${x.train.length ? U.esc(x.train.join("、")) : "0 训练"}<br>${x.floor && x.floor.length ? `<span class="ok">保底：${U.esc(x.floor.join("、"))}</span>` : `<span class="hint">无转职保底</span>`}</td><td class="n">${fmtUsedLevels(x.used, x.usedStrict, x.usedTied, !!(x.floor && x.floor.length))}</td>${diffCell(x.toT)}<td class="n">${fmtSignedNum(x.toT.gold, "G", true)}</td></tr>`
            : `<tr><td><b>${clsLink(x.cls)}</b></td><td colspan="10" class="note">${U.esc(x.why)}（${floorBadgeOf(c.name, x.cls, x.floor)}）</td></tr>`
          ).join("") + (blk.length ? `<tr><td colspan="11" class="note">本档不练，不考虑：${blk.map(x => `${clsLink(x.cls)}${x.floorOnly ? "（仅吃转职保底）" : ""}（${x.ranks} 段，加权 ${fmtSignedNum(x.toT.total)}${x.floor && x.floor.length ? "，保底：" + U.esc(x.floor.join("、")) : ""}）`).join("、")}</td></tr>` : "");
          const rr = o.recRow ? `<tr class="sum"><td>推荐组合：${clsList(o.recommended, " + ")}</td><td colspan="5"></td>${diffCell(o.recRow.toT)}<td class="n">${fmtSignedNum(o.recRow.toT.gold, "G", true)}</td></tr>` : "";
          const refSeeds = (o.recRow && o.recRow.toT && o.recRow.toT.seeds) || ((o.options.find(x => x.ok && x.toT) || {}).toT || {}).seeds || "";
          const baseSwHint = o.baseSwitchesBefore36 != null ? ` · 基准 Lv36 前换职 ${o.baseSwitchesBefore36} 次` : "";
          return `<div class="sec" style="padding-bottom:0">${renderCharSnapshotBox(c, walkOf(c))}${renderCommentBtn(tid, tlbl, "批注此角色职业选择")}${renderCommentThread(tid, tlbl)}</div>
            ${reasonsBox(c.name)}<div class="sec">${renderHighlightsBox(c, o)}<div class="scroll"><table class="opts-tbl"><colgroup><col style="width:11%"><col style="width:6%"><col style="width:6%"><col style="width:7%"><col style="width:12%"><col style="width:8%"><col style="width:21%"><col style="width:6%"><col style="width:7%"><col style="width:9%"><col style="width:7%"></colgroup><thead><tr><th rowspan="2">职业</th><th class="n" rowspan="2">时机</th><th class="n" rowspan="2">判定</th><th class="n" rowspan="2">成功率</th><th rowspan="2">训练 / 保底</th><th class="n" rowspan="2">用它升级<br><small>严格更优 + 同分</small></th><th colspan="5" class="grp">到 Lv${o.target} 差距（同${refSeeds ? " " + refSeeds + " " : ""}乱数 · 含保底，vs ${U.esc(baseLbl)}${baseSwHint}）</th></tr><tr><th>能力差</th><th class="n">点数差</th><th class="n">加权分差</th><th class="n">Lv36前换职</th><th class="n">金币差</th></tr></thead><tbody>${rows}${rr}</tbody></table></div>${smTable(o)}</div>`;
        };
        return `<details class="char" data-slug="${U.slug(c)}" data-cmt-target="${U.esc(tid)}" data-cmt-label="${U.esc(tlbl)}"${isOptsOpen ? " open" : ""}><summary><h3>${chLink(c.name)}</h3><span>${o.tier} · Lv${o.level}→Lv${o.target} · 已有 ${clsList(o.owned, "、")}${o.required.length ? ` · 必考 ${clsList(o.required, "、")}` : ""}${o.recommended.length ? ` · 推荐 ${clsList(o.recommended, "、")}` : " · 推荐：不考新职业"}${o.baseSwitchesBefore36 != null ? ` · Lv36前换职 ${o.baseSwitchesBefore36}次` : ""}</span></summary>${isOptsOpen ? buildOptsBody() : lazySlot(buildOptsBody)}</details>`;
      }).join("");
      const maxLvTxt = RM.horizonMaxLevel ? `min(Lv${RM.horizonMaxLevel}, max(Lv35, 当前+15))` : "max(Lv35, 当前+15)";
      const stopTxt = RM.stopOnBadAtOrAfter ? `，Lv${RM.stopOnBadAtOrAfter}+ 遇差乱数留作上级转职` : "";
      return `<p class="lede">逐个验证可考职业（含「仅吃转职保底 · 不升级」）：同乱数比到目标级（${maxLvTxt}${stopTxt}），含转职保底，分开列点数 / 加权分 / Lv36 前换职次数 / 金币 / 训练与消耗乱数（同分优先保留当前职业、换职更少者排前）。</p><div class="grid one">${cards}</div>`;
    }

    // ---------- 7. 我的决定（按档位 P0->P1->P2 排序 + 9 项能力差展开 + Plan Mode 批注） ----------
    function viewMine() {
      const sortedProps = RL.sortCharsByTier(PROPOSALS, RM.currentLord);
      const visibleProps = sortedProps.filter(pr => !focus || U.slug({ name: pr.name }) === focus);
      const sumAll = RL.summarizeRoutePicks(sortedProps, routePicks);
      const sumVis = RL.summarizeRoutePicks(visibleProps, routePicks);

      // 严格按 当前主角 -> P -> 强度 -> 名字排序
      const sortedRows = [...sumVis.rows];

      const proposalCards = sortedRows.map(({ proposal: pr, resolved: r }) => {
        const statusBadge =
          r.source === "user"
            ? `<span class="rec r1">✓ 已选：${U.esc(r.option.title)}</span>`
            : r.source === "default"
              ? `<span class="rec r0">✓ 默认：${U.esc(r.option.title)}</span>`
              : r.source === "identical"
                ? `<span class="rec r3">新旧一致：${U.esc(r.option.title)}</span>`
                : `<span class="rec r2">⏳ 待选</span>`;

        const charTid = "char:" + pr.name;
        const charLbl = `${pr.name}（${pr.tier}）`;
        const isLord = Boolean(pr.isLord || (RM.currentLord && pr.name === RM.currentLord));
        const chObj = charByName.get(pr.name);
        const snapHtml = chObj ? renderCharSnapshotBox(chObj, walkOf(chObj)) : "";

        return `<article class="card rp-card" id="rp-${U.esc(U.slug({ name: pr.name }))}" data-rp-char="${U.esc(pr.name)}" data-cmt-target="${U.esc(charTid)}" data-cmt-label="${U.esc(charLbl)}">
          <div class="ch"><div class="ct">
            <h3>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${chLink(pr.name)}</h3>
            ${renderPTierBadge(pr.tier, pr.priorityNote)}
            ${renderStrengthBadge(pr)}
            <span class="lv">Lv${pr.level}→Lv${pr.target}（${pr.seeds} 乱数）</span>
            <span class="r">${statusBadge} ${renderCommentBtn(charTid, charLbl, "批注")}</span>
          </div>${snapHtml}${pr.priorityNote ? `<p class="intro note2">📌 ${U.esc(pr.priorityNote)}</p>` : ""}</div>
          <div class="sec rp-opts">
            ${renderCommentThread(charTid, charLbl)}
            ${renderProposalOptionsBody(pr, r, "rpick-")}
          </div>
        </article>`;
      }).join("");

      const pickSummaryRows = sumAll.rows.map(({ proposal: pr, resolved: r }) => {
        const previewOpt = r.option || (pr.options || []).find(o => o.id === "new_best") || null;
        const d = previewOpt && previewOpt.diffVsBaseline ? previewOpt.diffVsBaseline : null;
        const isLord = Boolean(pr.isLord || (RM.currentLord && pr.name === RM.currentLord));
        const srcTag =
          r.source === "user" ? `<span class="tag ok">网页已选</span>`
          : r.source === "default" ? `<span class="cat-pill">默认已确认</span>`
          : r.source === "identical" ? `<span class="cat-pill">新旧一致</span>`
          : `<span class="tag warn">待选择</span>`;
        const cCnt = (cmtSum.byTarget["char:" + pr.name]?.open || 0)
          + (pr.options || []).reduce((acc, o) => acc + (cmtSum.byTarget[`opt:${pr.name}:${o.id}`]?.open || 0), 0);
        const planCell = r.option
          ? `<b>${clsText(r.option.title)}</b>`
          : (previewOpt ? `<span class="hint">候选：</span><b>${clsText(previewOpt.title)}</b>` : `<span class="hint">尚未选择</span>`);
        const netCell = previewOpt
          ? `${previewOpt.net}${d && previewOpt.id !== "old_baseline" ? ` (${U.sgn(d.net)})` : ""}${!r.option ? `<br><small class="hint">候选</small>` : ""}`
          : "—";
        const diffCell = previewOpt
          ? (previewOpt.id === "old_baseline"
              ? `<span class="hint">沿用旧路线</span>`
              : `${d && d.levelDiff ? `${renderLevelDiffBadge(d.levelDiff, d.endA, d.endB)} ` : ""}<div class="sdiff-list">${renderStatDiffChips(d.statDiff, false)}</div>`)
          : "—";
        return `<tr class="${r.source === "pending" ? "cur" : ""}">
          <td><b>${isLord ? '<span title="当前路线主角">★</span> ' : ""}${chLink(pr.name, true)}</b> ${renderPTierBadge(pr.tier, pr.priorityNote)} ${renderStrengthBadge(pr)}${cCnt ? ` <span class="cmt-cnt">💬${cCnt}</span>` : ""}</td>
          <td>${srcTag}</td>
          <td>${planCell}</td>
          <td class="n">${netCell}</td>
          <td class="note">${diffCell}</td>
          <td class="note">${U.esc(r.note || "—")}</td>
          <td class="n">${r.at ? U.esc(r.at.slice(5, 16).replace("T", " ")) : "—"}</td>
        </tr>`;
      }).join("");

      const pcMine = state.pendingConfirm;
      const isResettingAllPicks = pcMine && pcMine.kind === "rpick-reset";
      const propSumLbl = `全 ${PROPOSALS.length} 人方案对比总表`;
      const proposalSection = PROPOSALS.length ? `
        <section class="alerts" data-cmt-target="summary:proposals" data-cmt-label="${U.esc(propSumLbl)}">
          <div class="pm-sec-head">
            <h2>路线方案选择（已确认 ${sumAll.confirmed}/${sumAll.total} 人 · 待选 ${sumAll.pending} 人）</h2>
            ${renderCommentBtn("summary:proposals", propSumLbl, "批注总表")}
          </div>
          <p class="txt">同乱数展开 9 维能力差、等级差、未升级乱数、转职保底及金币/训练/精通差（精通不折算加权分）；点选后须点<b>「✓ 确认保存选择」</b>生效。</p>
          ${RM.priorityLinkNote ? `<p class="hint" style="margin:2px 0 6px">${U.esc(RM.priorityLinkNote)}</p>` : ""}
          <div class="rp-toolbar">
            <button type="button" class="btn pri" data-rpick-copy>仅复制路线选择</button>
            ${sumAll.userPicked ? (isResettingAllPicks ? `<span class="confirm-inline"><span>确认重置全部网页选择？</span><button type="button" class="btn pri" data-confirm-ok>✓ 确认重置</button><button type="button" class="btn ghost" data-confirm-cancel>取消</button></span>` : `<button type="button" class="btn ghost" data-rpick-reset>重置全部网页选择</button>`) : ""}
          </div>
          ${renderCommentThread("summary:proposals", propSumLbl)}
          <div class="scroll" style="margin-top:8px"><table>
            <tr><th>角色</th><th>状态</th><th>当前方案</th><th class="n">净值 (Δ)</th><th>相对旧路线 9 项能力差</th><th>备注</th><th class="n">更新时间</th></tr>
            ${pickSummaryRows}
          </table></div>
        </section>
        <div class="grid one">${proposalCards}</div>
      ` : "";

      const rows = [];
      for (const c of CH) {
        if (focus && U.slug(c) !== focus) continue;
        for (const row of walkOf(c).rows) {
          const s = row.s, p = prog[U.keyOf(c, s)];
          if (!p) continue;
          const what = [];
          if (p.ok) what.push(`确认用 <b>${U.esc(row.choice)}</b>（${U.esc(row.r.gains.join(" ") || "—")}）`);
          if (p.choice) what.push(`改为 <b>${U.esc(p.choice === "exam" ? RL.stepName(s) : p.choice)}</b>（原推荐 ${U.esc(RL.recOf(s) || "—")}）`);
          if (p.chance != null) what.push(`实测成功率 <b>${p.chance}%</b>`);
          if (!what.length) continue;
          const lv = s.exam ? `${RL.stepName(s)}（Lv${row.frm}）` : `Lv${row.frm}→${row.to}`;
          rows.push([p.at || "", `<tr><td><a href="#plan" data-go="${U.slug(c)}">${U.esc(U.shortName(c.name))}</a></td><td class="n">${U.esc(lv)}</td><td class="note">${what.join("；")}</td><td class="n">${p.at ? U.esc(p.at.slice(5, 16).replace("T", " ")) : "—"}</td></tr>`]);
        }
      }
      rows.sort((a, b) => b[0].localeCompare(a[0]));
      const live = rows.length
        ? `<div class="scroll"><table><tr><th>角色</th><th class="n">步骤</th><th>改动内容</th><th class="n">时间（UTC）</th></tr>${rows.map(r => r[1]).join("")}</table></div>`
        : `<p class="txt">${focus ? "当前角色" : "本机"}暂无单步改选记录。</p>`;
      const focusChar = focus ? CH.find(c => U.slug(c) === focus) : null;
      const rules = DECISIONS.filter(d => !focusChar || d.scope === "全部" || (d.scope || "").split("、").includes(U.shortName(focusChar.name)) || (d.scope || "").split("、").includes(focusChar.name)).slice().reverse();
      return `<p class="lede">按档位（P0 → P1 → P2 → P3）拍板新旧路线；配合顶部 <b>Plan Mode</b> 可划词批注并导出同步包。</p>
        ${proposalSection}
        <section class="alerts"><h2>单步微调与实测记录（${rows.length}）</h2>${live}</section>
        <section class="alerts" data-cmt-target="rules:history" data-cmt-label="历史规划规则">
          <div class="pm-sec-head"><h2>历史规划规则（${rules.length}）</h2>${renderCommentBtn("rules:history", "历史规划规则", "批注规则")}</div>
          ${renderCommentThread("rules:history", "历史规划规则")}
          <div class="scroll"><table><tr><th class="n">日期</th><th>范围</th><th>规则</th></tr>${rules.map(d => `<tr><td class="n">${U.esc(d.date)}</td><td>${U.esc(d.scope)}</td><td class="note">${U.esc(d.rule)}</td></tr>`).join("")}</table></div>
        </section>`;
    }

    const classTierLegend = `<div class="cls-tier-legend" role="note" aria-label="职业阶级色标图例">
      <b>职业阶级色标</b>
      <span class="cls-tier-swatch cls-t-base">基础</span>
      <span class="cls-tier-swatch cls-t-basic">初级</span>
      <span class="cls-tier-swatch cls-t-mid">中级</span>
      <span class="cls-tier-swatch cls-t-adv">上级</span>
    </div>`;

    let body = "";
    if (view === "plan") body = viewPlan();
    else if (view === "past") body = viewPast();
    else if (view === "l45") body = viewL45();
    else if (view === "long") body = viewLong();
    else if (view === "opts") body = viewOpts();
    else if (view === "mine") body = viewMine();
    else body = viewNext();

    return classTierLegend + body;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderRouteView = renderRouteView;
  root.FE.views.hydrateLazyIn = hydrateLazyIn;
})(window);
