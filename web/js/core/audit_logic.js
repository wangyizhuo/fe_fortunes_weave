/**
 * 全生命周期成长偏离诊断、多线因果融合（合成）与职业转型建议纯计算核心（零 DOM 依赖，UMD 导出）。
 *
 * 严格遵循：
 *   - 复用 stargaze_logic.js 的精确 31 位 RNG / 坐骑加成 / 长线推演算法，确保前后端逐位一致。
 *   - 支持实时切换「未来 40 级基准职业」与「全盘口径（含入队前自动升/未录段）vs 纯手操实录口径」。
 *   - 所有结论（培养优先级、因果融合/合成策略、定位变化、转型职业与补救）均由实时全周期偏离数值动态算出。
 */
(function (root, factory) {
  const sl = (typeof module === "object" && module.exports)
    ? require("./stargaze_logic.js")
    : (root.FE && root.FE.stargazeLogic);
  const api = factory(sl);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.auditLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (SL) {
  "use strict";

  const STATS = (SL && SL.STATS) || ["HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅"];
  const STAT_IDX = Object.fromEntries(STATS.map((s, i) => [s, i]));

  const AUDIT_FILTERS = [
    { key: "all", label: "全部角色" },
    { key: "core", label: "🌟 天选/主力" },
    { key: "pivot", label: "🔄 偏科/转型" },
    { key: "fusion", label: "🧬 推荐互补合成" },
    { key: "warn", label: "⚠️ 止损预警" },
  ];

  function r1(x) {
    return Math.round(Number(x || 0) * 10) / 10;
  }

  function fmtSigned(v) {
    const n = r1(v);
    if (Math.abs(n) < 0.05) return "0";
    const s = (n > 0 ? "+" : "") + n.toFixed(1);
    return s.endsWith(".0") ? s.slice(0, -2) : s;
  }

  function resolveFutureMountBonus(charAudit, clsName, mountedSet, sgClasses) {
    const m = charAudit && charAudit.mount;
    if (!m || !clsName || clsName === "个人基础") return [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const clsInfo = sgClasses && sgClasses[clsName];
    const clsMountType = clsInfo ? String(clsInfo.mount || "") : "";
    if (clsInfo) {
      if (!clsMountType) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
      if (m.type && String(m.type) !== clsMountType) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
    } else if (!mountedSet || !mountedSet.has(clsName)) {
      return [0, 0, 0, 0, 0, 0, 0, 0, 0];
    }
    const mx = clsInfo && Number(clsInfo.mountX) > 1 ? Number(clsInfo.mountX) : (clsName === "战车兵" ? 2 : 1);
    if (mx === 2 && Array.isArray(m.chariotBonus) && m.chariotBonus.length === 9) {
      return m.chariotBonus.slice();
    }
    if (Array.isArray(m.growthBonus) && m.growthBonus.length === 9) {
      return mx > 1 ? m.growthBonus.map(v => v * mx) : m.growthBonus.slice();
    }
    return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  function classifyStatTrajectory(pastDiff, futDiff, fullDiff, isCore) {
    if (pastDiff >= 1.5 && futDiff >= 2.0) {
      return { code: "double_up", tone: "ok", label: "🔥 过去+未来双重暴涨" };
    }
    if (pastDiff <= -1.5 && futDiff <= -2.0) {
      return { code: "double_down", tone: "danger", label: "🚨 过去+未来持续偏亏" };
    }
    if (pastDiff >= 1.5 && futDiff <= -2.0) {
      if (fullDiff >= -1.0) {
        return { code: "hedged", tone: "info", label: "⚖ 过去涨点兜住未来低谷" };
      }
      return { code: "turn_bad", tone: "warn", label: "⚠️ 过去正常但未来转亏" };
    }
    if (pastDiff <= -1.5 && futDiff >= 2.0) {
      if (fullDiff >= 1.0) {
        return { code: "rebound_win", tone: "ok", label: "📈 未来强势翻盘拉回" };
      }
      return { code: "rebound", tone: "info", label: "🔄 未来逐步回补旧亏" };
    }
    if (fullDiff >= 3.0) {
      return { code: "up", tone: "ok", label: "✨ 全周期明显偏高" };
    }
    if (fullDiff <= -3.0) {
      return { code: "down", tone: isCore ? "danger" : "warn", label: "⚠️ 全周期明显偏低" };
    }
    return { code: "steady", tone: "muted", label: "— 接近理论期望" };
  }

  /**
   * 按指定口径（含/不含入队前未录段）与未来基准职业，实时计算单角色全生命周期 9 维偏离与预估面板。
   */
  function computeCharFullAudit(charAudit, opts, auditRoot, sgClasses) {
    const o = opts || {};
    const includeGap = o.includeGap !== false;
    const futureClass = o.futureClass || (charAudit.future && charAudit.future.baseClass) || charAudit.now.curClass;
    const mountedSet = new Set((auditRoot && auditRoot.mountedClasses) || ["飞鸵兵", "轻骑兵", "战车兵", "骑甲鸵兵", "天翼兵", "驭龙兵", "荣光骑士", "森林骑士", "铁甲骑兵"]);

    const pastSrc = includeGap ? charAudit.past.total : charAudit.past.recorded;
    const pastLevels = Number(pastSrc.levels || 0);
    const pastActual = (pastSrc.actual || [0, 0, 0, 0, 0, 0, 0, 0, 0]).slice();
    const pastExp = (pastSrc.expected || [0, 0, 0, 0, 0, 0, 0, 0, 0]).slice();
    const pastDiff = pastActual.map((a, i) => r1(a - pastExp[i]));

    // 计算未来 40 级（默认职业且未切换时仍可用 stargazeLogic 精确实时算，支持切任意职业 + 坐骑）
    const personal = (charAudit.personal || [0, 0, 0, 0, 0, 0, 0, 0, 0]).slice();
    const clsMod = futureClass === "个人基础"
      ? [0, 0, 0, 0, 0, 0, 0, 0, 0]
      : ((sgClasses && sgClasses[futureClass] && Array.isArray(sgClasses[futureClass].mod))
          ? sgClasses[futureClass].mod.slice()
          : ((futureClass === charAudit.future.baseClass && Array.isArray(charAudit.future.classMod))
              ? charAudit.future.classMod.slice()
              : [0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const mountBonus = resolveFutureMountBonus(charAudit, futureClass, mountedSet, sgClasses);
    const combinedMod = clsMod.map((m, i) => m + mountBonus[i]);

    const N = (charAudit.future && charAudit.future.levels) || 40;
    let futGot, futExp, futDiff, futSeg, effGr, wRec, wNoSkip, wWithSkip, wExp, soonSkips;

    const canUsePrecomputed = Boolean(
      charAudit.future
      && futureClass === charAudit.future.baseClass
      && charAudit.future.wRec != null
      && Array.isArray(charAudit.future.got)
      && charAudit.future.got.length === 9
      && !o.forceRecompute
    );

    if (canUsePrecomputed) {
      effGr = charAudit.future.growth.slice();
      futGot = charAudit.future.got.slice();
      futExp = charAudit.future.exp.slice();
      futDiff = charAudit.future.diff.slice();
      futSeg = charAudit.future.seg.slice();
      wRec = Number(charAudit.future.wRec || 0);
      wNoSkip = Number(charAudit.future.wNoSkip != null ? charAudit.future.wNoSkip : (charAudit.future.wGot || 0));
      wWithSkip = Number(charAudit.future.wWithSkip != null ? charAudit.future.wWithSkip : wNoSkip);
      wExp = Number(charAudit.future.wExp || 0);
      soonSkips = Array.isArray(charAudit.future.soonSkips) ? charAudit.future.soonSkips.slice() : [];
    } else if (SL && typeof SL.computeLongOutlook === "function" && charAudit.future && charAudit.future.seed != null) {
      const lo = SL.computeLongOutlook({
        seed: charAudit.future.seed,
        level: charAudit.now.level,
        target: charAudit.targetLevel || 35,
        baseClass: futureClass,
        personal,
        classMod: combinedMod,
        weights: charAudit.weights,
        skipRule: charAudit.skipRule,
        N,
        MAXS: 20,
      });
      effGr = lo.growth;
      futGot = lo.stats.map(s => s.got);
      futExp = lo.stats.map(s => s.exp);
      futDiff = lo.stats.map(s => s.diff);
      futSeg = lo.stats.map(s => s.seg);
      wRec = lo.wrec;
      wNoSkip = lo.wcur[0] ? lo.wcur[0].sc : 0;
      wWithSkip = lo.wcur[lo.wrec] ? lo.wcur[lo.wrec].sc : wNoSkip;
      wExp = lo.wexp;
      soonSkips = ((lo.wcur[lo.wrec] && lo.wcur[lo.wrec].lvs) || []).filter(l => l < charAudit.now.level + 10);
    } else {
      effGr = charAudit.future.growth.slice();
      futGot = charAudit.future.got.slice();
      futExp = charAudit.future.exp.slice();
      futDiff = charAudit.future.diff.slice();
      futSeg = charAudit.future.seg.slice();
      wRec = 0;
      wNoSkip = charAudit.future.wGot || 0;
      wWithSkip = wNoSkip;
      wExp = charAudit.future.wExp || 0;
      soonSkips = [];
    }

    const coreSet = new Set((charAudit.goal && charAudit.goal.coreStats) || []);
    const secSet = new Set((charAudit.goal && charAudit.goal.secondaryStats) || []);
    const weights = charAudit.weights || [1, 1, 1, 1, 1, 1, 1, 1, 1];
    const joinBase = includeGap
      ? charAudit.join.baseStats
      : charAudit.now.rawStats.map((v, i) => v - pastActual[i]);

    const rows = STATS.map((stat, i) => {
      const fullGot = pastActual[i] + futGot[i];
      const fullExp = r1(pastExp[i] + futExp[i]);
      const fullDiff = r1(pastDiff[i] + futDiff[i]);
      const projRaw = charAudit.now.rawStats[i] + futGot[i];
      const isCore = coreSet.has(stat);
      const isSecondary = secSet.has(stat);
      return {
        idx: i,
        stat,
        weight: weights[i] || 0,
        isCore,
        isSecondary,
        joinVal: joinBase[i],
        nowRaw: charAudit.now.rawStats[i],
        nowDisp: charAudit.now.displayStats[i],
        pastGot: pastActual[i],
        pastExp: r1(pastExp[i]),
        pastDiff: pastDiff[i],
        personal: personal[i],
        classMod: clsMod[i],
        mountBonus: mountBonus[i],
        effGrowth: effGr[i],
        futGot: futGot[i],
        futExp: r1(futExp[i]),
        futDiff: futDiff[i],
        futSeg: futSeg[i] || [],
        fullGot,
        fullExp,
        fullDiff,
        projRaw,
        signal: classifyStatTrajectory(pastDiff[i], futDiff[i], fullDiff, isCore),
      };
    });

    const pastTotalGot = rows.reduce((a, r) => a + r.pastGot, 0);
    const pastTotalExp = r1(rows.reduce((a, r) => a + r.pastExp, 0));
    const pastTotalDiff = r1(pastTotalGot - pastTotalExp);

    const futTotalGot = rows.reduce((a, r) => a + r.futGot, 0);
    const futTotalExp = r1(rows.reduce((a, r) => a + r.futExp, 0));
    const futTotalDiff = r1(futTotalGot - futTotalExp);

    const fullTotalGot = pastTotalGot + futTotalGot;
    const fullTotalExp = r1(pastTotalExp + futTotalExp);
    const fullTotalDiff = r1(pastTotalDiff + futTotalDiff);
    const fullWDiff = r1(rows.reduce((a, r) => a + r.fullDiff * r.weight, 0));
    const coreDiffSum = r1(rows.filter(r => r.isCore).reduce((a, r) => a + r.fullDiff, 0));

    const computed = {
      char: charAudit,
      includeGap,
      futureClass,
      isDefaultClass: futureClass === charAudit.now.curClass,
      mountApplied: mountBonus.some(v => v !== 0),
      pastLevels,
      futureLevels: N,
      totalLevels: pastLevels + N,
      rows,
      totals: {
        pastGot: pastTotalGot,
        pastExp: pastTotalExp,
        pastDiff: pastTotalDiff,
        futGot: futTotalGot,
        futExp: futTotalExp,
        futDiff: futTotalDiff,
        fullGot: fullTotalGot,
        fullExp: fullTotalExp,
        fullDiff: fullTotalDiff,
        fullWDiff,
        coreDiffSum,
        wRec,
        wNoSkip,
        wWithSkip,
        wExp,
        soonSkips,
      },
    };

    computed.diagnosis = diagnoseCharacter(computed, (auditRoot && auditRoot.statBoosters) || {}, sgClasses || {});
    return computed;
  }

  function pickPivotClasses(computed, sgClasses, roleShiftCode) {
    const ch = computed.char;
    const goal = ch.goal || {};
    const candidates = goal.pivotCandidates || ch.quickClasses || [];
    const byStat = Object.fromEntries(computed.rows.map(r => [r.stat, r]));
    const coreLags = computed.rows.filter(r => r.isCore && r.fullDiff <= -2.0).map(r => r.stat);
    const surges = computed.rows.filter(r => r.fullDiff >= 3.0).map(r => r.stat);
    const excluded = new Set(ch.excluded || []);

    const scored = [];
    for (const cname of candidates) {
      if (!cname || cname === "个人基础" || excluded.has(cname)) continue;
      const cObj = sgClasses[cname];
      const mod = cObj && Array.isArray(cObj.mod) ? cObj.mod : null;
      if (!mod) continue;

      let fit = 0;
      const reasons = [];
      for (const s of coreLags) {
        const m = mod[STAT_IDX[s]] || 0;
        if (m >= 10) {
          fit += m * 1.4;
          reasons.push(`补核心「${s}」+${m}%`);
        } else if (m <= -5) {
          fit += m * 1.4;
        }
      }
      for (const s of surges) {
        const m = mod[STAT_IDX[s]] || 0;
        if (m >= 10 && (byStat[s].isCore || byStat[s].isSecondary)) {
          fit += m * 1.0;
          reasons.push(`放大优势「${s}」+${m}%`);
        }
      }
      // 定位重构时的职业贴合度修正（避免与定位建议矛盾）
      if (goal.buildType === "hybrid_fly" && roleShiftCode === "shift") {
        if (["驭龙兵", "飞鸵兵", "天翼兵"].includes(cname)) {
          fit += 26;
          reasons.unshift("契合高攻机动空军转型");
        } else if (cname === "重装步兵") {
          fit -= 28;
        }
      }
      if (goal.buildType === "avoid_brawler" && roleShiftCode === "collapse") {
        if (["重装步兵", "卫士", "勇士"].includes(cname)) {
          fit += 22;
          reasons.unshift("契合高防肉搏转型");
        } else if (cname === "斗拳手") {
          fit -= 24;
        }
      }
      // 坐骑战车加分
      if (ch.mount && cname === "战车兵") {
        fit += 35;
        reasons.push(`${ch.mount.name}×2 双倍坐骑成长`);
      } else if (ch.mount && ["轻骑兵", "铁甲骑兵", "荣光骑士", "森林骑士"].includes(cname)) {
        fit += 18;
        reasons.push(`享${ch.mount.name}坐骑成长`);
      }
      // 核心权重加权贴合度
      for (let i = 0; i < 9; i++) {
        fit += (mod[i] || 0) * ((ch.weights && ch.weights[i]) || 0) * 0.08;
      }
      scored.push({
        cls: cname,
        fit: r1(fit),
        reasons: reasons.slice(0, 2),
        isCurrent: cname === ch.now.curClass,
        isOwned: (ch.owned || []).includes(cname),
      });
    }
    scored.sort((a, b) => b.fit - a.fit);
    return scored.slice(0, 4);
  }

  /**
   * 基于实时计算出的全周期偏离、四线招募门槛、转职保底与培养目的，动态生成 4 项决策建议。
   */
  function diagnoseCharacter(computed, statBoosters, sgClasses) {
    const ch = computed.char;
    const goal = ch.goal || {};
    const fr = ch.fourRoutes || { totalRoutes: 1, canFuse: false, bestOtherRoutes: [] };
    const rows = computed.rows;
    const byStat = Object.fromEntries(rows.map(r => [r.stat, r]));
    const tot = computed.totals;

    const coreRows = rows.filter(r => r.isCore);
    const coreBad = coreRows.filter(r => r.fullDiff <= -2.5).sort((a, b) => a.fullDiff - b.fullDiff);
    const coreOffenseDefBad = coreBad.filter(r => r.stat !== "HP" && r.stat !== "幸");
    const coreMildBad = coreRows.filter(r => r.fullDiff <= -1.8).sort((a, b) => a.fullDiff - b.fullDiff);
    const allExports = rows.filter(r => r.fullDiff >= 2.5).sort((a, b) => b.fullDiff - a.fullDiff);
    const allDeficits = rows.filter(r => r.fullDiff <= -2.5).sort((a, b) => a.fullDiff - b.fullDiff);

    const isLord = !fr.canFuse;
    const fmtList = arr => arr.map(r => `${r.stat}${fmtSigned(r.fullDiff)}`).join("、");

    // 1) 培养结论（重仓核心 / 稳健主力 / 偏科转型 / 止损预警）
    let cultivation;
    if (!isLord && (tot.fullDiff <= -6.0 || (tot.coreDiffSum <= -5.0 && tot.fullDiff <= -2.0))) {
      const autoHint = (ch.join.mode === "auto_leveled" && computed.includeGap)
        ? `入队 Lv${ch.join.dietrichJoinLevel} 自动升级先折损 ${fmtSigned(ch.past.gap.totalDiff)} 点，叠加未来 40 级偏离 ${fmtSigned(tot.futDiff)} 点，`
        : "";
      cultivation = {
        code: "warn",
        tone: "danger",
        label: "⚠️ 止损预警 · 建议降级或换线",
        reason: `${autoHint}全周期总偏离 ${fmtSigned(tot.fullDiff)} 点，核心属性偏亏（${fmtList(coreBad.length ? coreBad : allDeficits.slice(0, 3))}）。不建议继续在迪线投入主练经验，优先止损让位给主力或改在别线重练。`,
      };
    } else if (
      (tot.fullDiff >= 14.0 && coreOffenseDefBad.length === 0) ||
      (isLord && coreBad.length === 0 && tot.fullDiff >= 4.0) ||
      (tot.coreDiffSum >= 7.0 && tot.fullDiff >= 8.0 && coreOffenseDefBad.length === 0)
    ) {
      const hpNote = coreBad.length
        ? `仅 ${fmtList(coreBad)} 略低（1 颗${statBoosters[coreBad[0].stat] || "能力药"}或别线融合即可轻松补平），`
        : "无核心短板，";
      cultivation = {
        code: "core",
        tone: "ok",
        label: "🌟 天选核心 · 重仓拉满",
        reason: `全周期累计净赚 ${fmtSigned(tot.fullDiff)} 点（已升 ${fmtSigned(tot.pastDiff)} + 未来 40 级 ${fmtSigned(tot.futDiff)}），${hpNote}优势项突出（${fmtList(allExports.slice(0, 4))}）。强烈建议作为迪线绝对核心重仓培养。`,
      };
    } else if (
      coreBad.length > 0 ||
      (goal.buildType === "hybrid_fly" && byStat["防"].fullDiff <= -1.5 && byStat["力"].fullDiff >= 2.5) ||
      (goal.buildType === "magic_support" && byStat["魔"].fullDiff >= 4.0 && byStat["速"].fullDiff <= -3.0)
    ) {
      const badTxt = fmtList(coreBad.length ? coreBad : coreMildBad.length ? coreMildBad : allDeficits.slice(0, 2));
      const goodTxt = allExports.length ? `；但 ${fmtList(allExports.slice(0, 4))} 显著高于预期` : "";
      cultivation = {
        code: "pivot",
        tone: "warn",
        label: "🔄 偏科待调 · 针对性转型/补短",
        reason: `全周期总偏离 ${fmtSigned(tot.fullDiff)} 点，关键短板在 ${badTxt}${goodTxt}。切忌按原常规套路盲练，应结合下方职业转型与多线合成策略扬长避短。`,
      };
    } else {
      cultivation = {
        code: "solid",
        tone: "ok",
        label: "✅ 稳健主力 · 顺势强化",
        reason: `全周期总偏离 ${fmtSigned(tot.fullDiff)} 点（已升 ${fmtSigned(tot.pastDiff)} + 未来 40 级 ${fmtSigned(tot.futDiff)}），核心属性均在期望以上或持平${allExports.length ? `（亮点：${fmtList(allExports.slice(0, 3))}）` : ""}，按当前规划稳步培养即可。`,
      };
    }

    // 2) 多线因果融合（合成）策略
    const otherRoutesTxt = (fr.bestOtherRoutes || []).map(r =>
      r.auto ? `${r.route}线（自动加入）` : `${r.route}线（名声${r.renown}${r.difficulty ? "/" + r.difficulty : ""}）`
    );
    let fusion;
    if (!fr.canFuse) {
      fusion = {
        code: "exclusive",
        tone: "info",
        label: "🚫 专属主角（不可多线合成）",
        shouldFuse: false,
        myLineExports: allExports.slice(0, 4).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        otherLineNeeds: [],
        recommendedRoutes: [],
        detail: "迪托利希仅在本篇加入（1/4 线），第 3 部无法与其他路线取高合成，所有核心面板与关键精通必须在本线做扎实。",
      };
    } else if (cultivation.code === "warn") {
      const salvage = allExports.slice(0, 2).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`);
      fusion = {
        code: "redo_other",
        tone: "danger",
        label: "🔁 建议换线重练（不以迪线为主）",
        shouldFuse: true,
        myLineExports: salvage,
        otherLineNeeds: (coreBad.length ? coreBad : allDeficits.slice(0, 3)).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        recommendedRoutes: otherRoutesTxt,
        detail: `迪线全周期偏亏 ${fmtSigned(tot.fullDiff)} 点；优先改在 ${otherRoutesTxt.join(" / ") || "其他早入队路线"} 从低级手升做主版本。${salvage.length ? `迪线若顺手练过，融合时最多只蹭 ${salvage.join("、")} 与跨线精通。` : "迪线不建议投入因果碎片以外的养成经验。"}`,
      };
    } else if (tot.fullDiff >= 14.0 && coreOffenseDefBad.length === 0) {
      const minorNeeds = allDeficits.slice(0, 2).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`);
      fusion = {
        code: "mother",
        tone: "ok",
        label: "💎 迪线作最强母本（合成补精通）",
        shouldFuse: true,
        myLineExports: allExports.slice(0, 4).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        otherLineNeeds: minorNeeds,
        recommendedRoutes: otherRoutesTxt,
        detail: `迪线全周期爆涨 ${fmtSigned(tot.fullDiff)} 点，已足够担任第 3 部最强母本！在 ${otherRoutesTxt.join(" / ") || "其他路线"} 若再招，只需专注跨线刷不同兵种精通${minorNeeds.length ? `并顺手补平 ${minorNeeds.join("、")}` : ""}。`,
      };
    } else if (coreMildBad.length > 0 && (allExports.length > 0 || tot.fullDiff < 0)) {
      const expStr = allExports.slice(0, 4).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`);
      const needStr = coreMildBad.map(r => `${r.stat}${fmtSigned(r.fullDiff)}`);
      const exportPart = expStr.length
        ? `迪线正好贡献爆涨项【${expStr.join("、")}】，`
        : "迪线受入队自动升级折损但防守端稳健，可作功能过渡胚子，";
      fusion = {
        code: "complement",
        tone: "warn",
        label: "🧬 强烈推荐多线互补合成",
        shouldFuse: true,
        myLineExports: expStr,
        otherLineNeeds: needStr,
        recommendedRoutes: otherRoutesTxt,
        detail: `因果融合 9 项逐项取高（300 碎片）：${exportPart}另在 ${otherRoutesTxt.join(" / ") || "其他路线"} 专走高成长线补齐短板【${needStr.join("、")}】，两线合并即可补平偏科合出全属性顶配！`,
      };
    } else if (tot.fullDiff >= 12.0 && coreBad.length === 0) {
      const minorNeeds = allDeficits.slice(0, 2).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`);
      fusion = {
        code: "mother",
        tone: "ok",
        label: "💎 迪线作最强母本（合成补精通）",
        shouldFuse: true,
        myLineExports: allExports.slice(0, 4).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        otherLineNeeds: minorNeeds,
        recommendedRoutes: otherRoutesTxt,
        detail: `迪线全周期爆涨 ${fmtSigned(tot.fullDiff)} 点，已足够担任第 3 部最强母本！在 ${otherRoutesTxt.join(" / ") || "其他路线"} 若再招，只需专注跨线刷不同兵种精通${minorNeeds.length ? `并顺手补平 ${minorNeeds.join("、")}` : ""}。`,
      };
    } else {
      fusion = {
        code: "optional",
        tone: "info",
        label: "🧩 迪线可用 · 按需合成补精通",
        shouldFuse: false,
        myLineExports: allExports.slice(0, 3).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        otherLineNeeds: allDeficits.slice(0, 2).map(r => `${r.stat}${fmtSigned(r.fullDiff)}`),
        recommendedRoutes: otherRoutesTxt,
        detail: `迪线整体表现稳健（${fmtSigned(tot.fullDiff)}），直接带入第 3 部完全够用；若预算充裕，可在 ${otherRoutesTxt[0] || "其他路线"} 走差异化职业线合并精通特技。`,
      };
    }

    // 3) 角色定位变化评估
    const bt = goal.buildType || "phys_fast";
    const origRole = goal.intendedRole || ch.role || "主力";
    const D = s => (byStat[s] ? byStat[s].fullDiff : 0);
    let roleShift = {
      code: "steady",
      tone: "ok",
      label: "✅ 定位稳固",
      changed: false,
      originalRole: origRole,
      recommendedRole: origRole,
      detail: "全周期成长方向与原定培养目标基本一致，继续沿着规划职业线发挥即可。",
    };

    if (bt === "phys_fast") {
      if (D("魔") >= 3.0 && D("力") >= -1.5) {
        roleShift = {
          code: "enhanced",
          tone: "ok",
          label: "✨ 定位拓展（解锁魔武双修）",
          changed: true,
          originalRole: origRole,
          recommendedRole: `${origRole} + 雷电剑魔武双刀核`,
          detail: `力量全周期基本持平（${fmtSigned(D("力"))}，过去涨点已兜住未来小低谷），速度 ${fmtSigned(D("速"))} 且魔力意外暴涨 ${fmtSigned(D("魔"))}——驾驭 SS 雷电剑破高防重甲伤害极炸！`,
        };
      } else if (D("速") >= 3.0 && D("防") >= 3.0) {
        roleShift = {
          code: "enhanced",
          tone: "ok",
          label: "✅ 定位强化（攻防一体）",
          changed: false,
          originalRole: origRole,
          recommendedRole: "高速高防稳健点杀主 C",
          detail: `速度 ${fmtSigned(D("速"))} 保证稳定追击，物防还额外多出 ${fmtSigned(D("防"))}，比传统脆皮游走弓/猎兵抗揍得多，可更激进前压清线。`,
        };
      } else if (D("速") <= -3.0) {
        roleShift = {
          code: "shift",
          tone: "warn",
          label: "🔀 定位微调（降速转战技流）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高威战技 / 远程点杀手",
          detail: `速度偏低 ${fmtSigned(D("速"))}，减少赌追击，改靠狙击手/高威力战技一击线稳定击杀。`,
        };
      }
    } else if (bt === "phys_bruiser") {
      if (D("速") >= 5.0 && D("防") >= 3.0 && D("魔防") >= 3.0) {
        roleShift = {
          code: "upgrade",
          tone: "ok",
          label: "🚀 定位跃升（全能无双核）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高速双防全能飞行/驭龙单兵核武",
          detail: `原本偏重慢速物攻前排，结果速度狂涨 ${fmtSigned(D("速"))} 且双防全爆（防 ${fmtSigned(D("防"))} / 魔防 ${fmtSigned(D("魔防"))}），已突破原定模板跃升为全队最无解的全能空军大核！`,
        };
      } else if (D("力") >= 5.0 && D("防") >= 3.0) {
        const hpWarn = (D("HP") <= -3.0 || D("幸") <= -2.5)
          ? `唯独 HP ${fmtSigned(D("HP"))}、幸 ${fmtSigned(D("幸"))} 偏低，注意配天使之衣/防敌方高必杀。`
          : "";
        roleShift = {
          code: "enhanced",
          tone: "ok",
          label: "✅ 定位强化（铁血双防主 C）",
          changed: false,
          originalRole: origRole,
          recommendedRole: "高力高双防一线强攻前排",
          detail: `力量 ${fmtSigned(D("力"))}、防 ${fmtSigned(D("防"))}、魔防 ${fmtSigned(D("魔防"))} 三线大爆，正面单挑与扛线能力远超预期。${hpWarn}`,
        };
      }
    } else if (bt === "phys_cav") {
      if (D("力") <= -3.0 && (D("技") >= 3.0 || D("防") >= 2.5)) {
        roleShift = {
          code: "shift",
          tone: "warn",
          label: "🔀 定位重构（必杀/坦度骑兵）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高必杀·高坦度战车/铁甲游走核（需补力）",
          detail: `总点虽爆涨 ${fmtSigned(tot.fullDiff)}，但力量倒亏 ${fmtSigned(D("力"))}，裸攻平 A 易刮痧；改靠高技 ${fmtSigned(D("技"))} + 幸 ${fmtSigned(D("幸"))} 打必杀/特攻武器，并用高双防（防 ${fmtSigned(D("防"))} / 魔防 ${fmtSigned(D("魔防"))}）+ 战车坐骑×2 撑前线，同时通过力量水滴或蕾达线合成补力！`,
        };
      }
    } else if (bt === "magic_core") {
      if (D("魔") <= -2.5) {
        roleShift = {
          code: "shift",
          tone: "warn",
          label: "🔀 定位微调（必杀/计策黑魔）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高命中必杀 / 计策控场黑魔（需重点保魔）",
          detail: `未来 40 级魔力大亏 ${fmtSigned(byStat["魔"].futDiff)}（全周期 ${fmtSigned(D("魔"))}），单发秒杀线会比理论低一截；但技 ${fmtSigned(D("技"))} 与魅 ${fmtSigned(D("魅"))} 爆表，非常适合配高必杀黑魔/计策与全队光环，同时靠萨满/先知、精灵之粉或蕾达线合成补魔。`,
        };
      }
    } else if (bt === "magic_support") {
      if (D("魔") >= 4.0 && D("魔防") >= 3.0 && D("速") <= -3.0) {
        const hasRemote = Boolean(ch.magicProfile && ch.magicProfile.hasRemoteHeal);
        roleShift = hasRemote
          ? {
              code: "upgrade",
              tone: "ok",
              label: "🚀 定位跃升（高魔炮台 / 远程大奶）",
              changed: true,
              originalRole: origRole,
              recommendedRole: "高魔单发炮台 / 远程圣疗大核（放弃追击）",
              detail: `虽速度偏低 ${fmtSigned(D("速"))}（彻底放弃追击幻想），但魔力 ${fmtSigned(D("魔"))}、魔防 ${fmtSigned(D("魔防"))}、HP ${fmtSigned(D("HP"))}、技 ${fmtSigned(D("技"))} 全面核爆，且白魔自带远程/群体回复，直接跃升为高魔单发兼远程大奶！`,
            }
          : {
              code: "upgrade",
              tone: "ok",
              label: "🚀 定位转型（高魔单发副法 / 抗魔贴身奶）",
              changed: true,
              originalRole: origRole,
              recommendedRole: "高魔单发炮台（火山爆焰/辉光）+ 贴身圣疗/魔防盾（无远程奶，放弃追击）",
              detail: `虽速度偏低 ${fmtSigned(D("速"))}（彻底放弃追击），但魔力 ${fmtSigned(D("魔"))}、魔防 ${fmtSigned(D("魔防"))}、HP ${fmtSigned(D("HP"))}、技 ${fmtSigned(D("技"))} 全面核爆！注意其白魔法表仅含 1 格圣疗/天使/魔法护盾/辉光，没有远程圣疗或群体圣疗，无法替代专业远程奶；可转作单发高魔副法 + 抗魔贴身救急奶（后期步兵术 S 步行再移动辅助进退），若团队更看重远程功能奶也可继续省资源让位。`,
            };
      } else if (D("防") >= 3.0 && D("速") >= 3.0) {
        roleShift = {
          code: "enhanced",
          tone: "ok",
          label: "✨ 定位拓展（前线高防奶/副法）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高速高双防前线续航奶 / 副法",
          detail: `物防 ${fmtSigned(D("防"))}、速度 ${fmtSigned(D("速"))}、魔防 ${fmtSigned(D("魔防"))} 全面超标，打破原本脆皮纯奶限制，可大胆压到中前排站位吃刀兼回复。`,
        };
      }
    } else if (bt === "hybrid_fly") {
      if (D("力") >= 2.5 && D("技") >= 2.5 && D("防") <= -1.5) {
        roleShift = {
          code: "shift",
          tone: "warn",
          label: "🔀 定位重构（忌驻重装，转高攻空军）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "高力技抗魔飞兵 / 驭龙游击手",
          detail: `物防全周期偏亏 ${fmtSigned(D("防"))}（未来 40 级防 ${fmtSigned(byStat["防"].futDiff)}），切忌长驻重装步兵当纯物盾！反之力量 ${fmtSigned(D("力"))}、技 ${fmtSigned(D("技"))}、魔防 ${fmtSigned(D("魔防"))} 全线走高，尽快转回飞鸵兵 → 驭龙兵走高机动输出+救援路线。`,
        };
      }
    } else if (bt === "phys_tank") {
      if (D("力") <= -2.5 && D("防") >= -1.5) {
        roleShift = {
          code: "shift",
          tone: "warn",
          label: "🔀 定位微调（纯卡位铁壁盾）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "纯卡位抗伤援护盾（不指望裸力斩杀）",
          detail: `物防 ${fmtSigned(D("防"))}、HP ${fmtSigned(D("HP"))} 稳健且魔防意外多 ${fmtSigned(D("魔防"))}，扛线本职没崩；但力量全周期 ${fmtSigned(D("力"))}，定位收缩为纯封路卡位/减移速功能盾，反击斩杀靠战锤/特攻武器补足。`,
        };
      }
    } else if (bt === "avoid_brawler") {
      if (D("速") <= -3.5) {
        roleShift = {
          code: "collapse",
          tone: "danger",
          label: "🚨 定位崩盘（回避拳命脉断裂）",
          changed: true,
          originalRole: origRole,
          recommendedRole: "建议止损下放板凳 / 若强留改转重防肉搏",
          detail: `回避拳最核心的速度全周期狂亏 ${fmtSigned(D("速"))}（且力 ${fmtSigned(D("力"))}），既打不出稳定四连追击也撑不起高回避；唯独物防多 ${fmtSigned(D("防"))}。强烈建议改在赛奥朵拉/凯伊线重练，若真爱硬留则必须放弃回避拳定位，改走高防重装/卫士肉搏。`,
        };
      }
    }

    // 4) 职业转型、转职保底与道具补救建议
    const pivotClasses = pickPivotClasses(computed, sgClasses, roleShift.code);
    const boosters = [];
    for (const r of rows) {
      if ((r.isCore && r.fullDiff <= -2.5) || (r.isSecondary && r.fullDiff <= -4.0)) {
        const item = statBoosters[r.stat];
        if (item) {
          boosters.push({ stat: r.stat, diff: r.fullDiff, item });
        }
      }
    }
    const coreFloors = (ch.floorRescues || []).filter(f => f.coreGain > 0);
    const anyFloors = (ch.floorRescues || []).slice(0, 3);

    const actionBullets = [];
    if (coreFloors.length) {
      const f0 = coreFloors[0];
      actionBullets.push(
        `转职保底直接补核心短板：考「${f0.cls}」（${f0.tier}）可白嫖 ${f0.gains.map(g => `${g.stat}+${g.gain}`).join("/")}，直接抹平部分偏亏！`
      );
    } else if (anyFloors.length) {
      const f0 = anyFloors[0];
      actionBullets.push(
        `转职保底参考：当前面板考「${f0.cls}」（${f0.tier}）可补 ${f0.gains.map(g => `${g.stat}+${g.gain}`).join("/")}（以非核心项为主）。`
      );
    }
    if (boosters.length) {
      actionBullets.push(
        `定向能力药补短：优先考虑 ${boosters.map(b => `${b.item}（补${b.stat} ${fmtSigned(b.diff)}）`).join("、")}。`
      );
    }
    if (tot.soonSkips && tot.soonSkips.length) {
      actionBullets.push(
        `按当前基准职业「${computed.futureClass}」观星，未来 10 级内建议跳过（升级前先考试）的差乱数：${tot.soonSkips.map(l => `Lv${l}`).join("、")}（整段跳 ${tot.wRec} 次加权分 ${tot.wNoSkip}→${tot.wWithSkip}）。`
      );
    }

    return {
      cultivation,
      fusion,
      roleShift,
      pivotAdvice: {
        recommendedClasses: pivotClasses,
        floorRescues: anyFloors,
        boosters,
        actionBullets,
      },
    };
  }

  function matchesAuditFilter(computed, filterKey) {
    const fk = filterKey || "all";
    if (fk === "all") return true;
    const d = computed && computed.diagnosis;
    if (!d) return true;
    if (fk === "core") return d.cultivation.code === "core" || d.cultivation.code === "solid";
    if (fk === "pivot") return d.cultivation.code === "pivot" || d.roleShift.changed;
    if (fk === "fusion") return d.fusion.code === "complement" || d.fusion.code === "redo_other";
    if (fk === "warn") return d.cultivation.code === "warn" || d.roleShift.code === "collapse";
    return true;
  }

  function summarizeRosterAudit(computedList) {
    const list = Array.isArray(computedList) ? computedList : [];
    return {
      total: list.length,
      coreCount: list.filter(x => x.diagnosis.cultivation.code === "core").length,
      solidCount: list.filter(x => x.diagnosis.cultivation.code === "solid").length,
      pivotCount: list.filter(x => x.diagnosis.cultivation.code === "pivot").length,
      warnCount: list.filter(x => x.diagnosis.cultivation.code === "warn").length,
      complementFusionCount: list.filter(x => x.diagnosis.fusion.code === "complement").length,
      roleChangedCount: list.filter(x => x.diagnosis.roleShift.changed).length,
    };
  }

  return {
    STATS,
    AUDIT_FILTERS,
    fmtSigned,
    classifyStatTrajectory,
    resolveFutureMountBonus,
    computeCharFullAudit,
    diagnoseCharacter,
    matchesAuditFilter,
    summarizeRosterAudit,
  };
});
