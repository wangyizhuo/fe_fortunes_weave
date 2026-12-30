/* 路线规划 · 纯前端核心逻辑（零 DOM 依赖，完全可单元测试） */
(function (root, factory) {
  const utils = (typeof module === "object" && module.exports) ? require("./utils.js") : root.FE.utils;
  const api = factory(utils);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.routeLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U) {
  const LOW_EXAM_ROLL_THRESHOLD = 20;

  /**
   * 判定该步转职乱数（判定值 %）是否低于阈值（默认 < 20%）：
   * 低于 20% 意味着即便考试成功率很低（如跨系零训练或提前考上级），该步也能直接偷渡过关。
   */
  function isLowExamRoll(roll, threshold = LOW_EXAM_ROLL_THRESHOLD) {
    if (roll == null || roll === "") return false;
    const v = Number(roll);
    return Number.isFinite(v) && v >= 0 && v < threshold;
  }

  /**
   * 汇总角色未完成规划步中转职判定乱数 < threshold（默认 20%）的节点。
   */
  function summarizeLowExamRolls(rows, threshold = LOW_EXAM_ROLL_THRESHOLD) {
    const steps = [];
    let levelUpCount = 0;
    for (const row of rows || []) {
      if (!row || row.done || !row.s || row.s.src === "record") continue;
      const rollVal = row.s.roll ?? (row.s.routes && row.s.routes.roll != null ? row.s.routes.roll : null);
      if (!isLowExamRoll(rollVal, threshold)) continue;
      const isExam = Boolean(row.r && row.r.exam);
      if (!isExam) levelUpCount += 1;
      steps.push({
        key: row.s.key,
        lv: row.frm,
        to: row.to,
        roll: Number(rollVal),
        isExam,
        cls: isExam ? (row.r.examCls || "") : row.choice,
      });
    }
    return {
      threshold,
      count: steps.length,
      levelUpCount,
      steps,
    };
  }

  function charInfo(c, infoMap) {
    const i = (infoMap && infoMap[U.slug(c)]) || {};
    return {
      level: i.level ?? c.level,
      curClass: i.curClass || c.curClass || "",
      curClassLv: i.curClassLv ?? null,
      owned: i.owned ? [...i.owned] : [...(c.owned || [])],
      skills: { ...(c.skills || {}), ...(i.skills || {}) },
    };
  }

  const examName = s => (s && s.exam && s.cls ? s.cls : "");
  const isExamChoice = choice => choice === "exam" || (typeof choice === "string" && choice.startsWith("exam:"));
  function examChoiceCls(choice, s) {
    if (typeof choice === "string" && choice.startsWith("exam:")) return choice.slice(5);
    if (choice === "exam" && s && s.exam && s.cls) return s.cls;
    return "";
  }
  const recOf = s => (s.exam ? "exam" : s.cls);

  function choiceOf(c, s, prog) {
    return ((prog && prog[U.keyOf(c, s)]) || {}).choice || recOf(s);
  }

  function resultOf(s, choice) {
    if (isExamChoice(choice)) return { exam: true, examCls: examChoiceCls(choice, s) };
    const g = (s.opts || []).find(o => o.classes.includes(choice));
    if (g) return g;
    if (choice === s.cls || choice === s.seenCls) {
      return { classes: [choice], gains: s.gains || [], cnt: s.cnt || 0, score: s.score || 0 };
    }
    return { classes: [choice], gains: [], cnt: 0, score: 0 };
  }

  function stepName(s, row) {
    const n = (row && row.r && row.r.exam) ? (row.r.examCls || "") : examName(s);
    if (!n) return "跳过";
    const trainTxt = s.exam && s.cls === n && s.train && s.trainOk ? `，Lv${s.trainLv} 考前练好 ` + s.train.join("、") : "";
    return `考试（到 ${n}${trainTxt}）`;
  }

  function isClassOwnedAtStep(cls, idx, grp, ownedSet) {
    if (ownedSet && ownedSet.size > 0) return ownedSet.has(cls);
    return Boolean(grp && grp.owned && grp.owned[idx]);
  }

  function eqName(row) {
    if (!row || (row.r && row.r.exam)) return row ? row.choice : "";
    if (!row.autoReoptimized && !row.userModified && row.choice === row.s.cls && row.s.eq && row.s.eq.length > 1) {
      return [row.s.cls, ...row.s.eq.filter(k => k !== row.s.cls)].join(" / ");
    }
    if (row.r && Array.isArray(row.r.classes) && row.r.classes.length > 1) {
      const ownedSet = new Set(row.ownedBefore || []);
      const eqOwned = row.r.classes.filter((k, i) =>
        k === row.choice || isClassOwnedAtStep(k, i, row.r, ownedSet)
      );
      if (eqOwned.length > 1) {
        return [row.choice, ...eqOwned.filter(k => k !== row.choice)].join(" / ");
      }
    }
    return row.choice;
  }

  const DEFAULT_DYNAMIC_STR_WEIGHT_RULE = Object.freeze({
    enabled: true,
    modBase: 10,
    remainders: Object.freeze([7, 8, 9]),
    lookaheadLevels: 5,
    forcedWeight: 5,
  });

  function _strGainFromNames(gains) {
    if (!Array.isArray(gains)) return 0;
    let sum = 0;
    for (const g of gains) {
      if (g === "力") sum += 1;
      else if (typeof g === "string" && g.startsWith("力+")) sum += Number(g.slice(2)) || 1;
    }
    return sum;
  }

  /**
   * 逐级动态力量权重纯函数方程：
   * 若当前力量 curStr 除以 modBase(10) 的余数在 remainders([7,8,9]) 中，
   * 且未来 lookaheadLevels(5) 级正常升级无法达到下一个 10 的整数倍体格阈值（curStr + sum(gains[:5]) < nextThreshold），
   * 则该角色在该级的力量权重恒为 forcedWeight(5)，且锁定不受均衡下调。
   */
  function computeDynamicStrWeight(
    baseStrWeight,
    curStr,
    normalFutureStrGains = [],
    rule = DEFAULT_DYNAMIC_STR_WEIGHT_RULE
  ) {
    const cfg = rule || DEFAULT_DYNAMIC_STR_WEIGHT_RULE;
    const baseW = Number(baseStrWeight) || 0;
    const enabled = cfg.enabled !== false;
    const modBase = Number(cfg.modBase ?? 10);
    const lookahead = Math.max(0, Number(cfg.lookaheadLevels ?? 5));
    const forcedW = Number(cfg.forcedWeight ?? 5);
    const rems = Array.isArray(cfg.remainders) ? cfg.remainders.map(Number) : [7, 8, 9];

    if (!enabled || curStr == null || !Number.isFinite(Number(curStr)) || !(modBase > 0)) {
      return {
        weight: baseW,
        baseWeight: baseW,
        active: false,
        locked: false,
        remainder: null,
        nextThreshold: null,
        gainInWindow: null,
        projectedStr: null,
        lookaheadLevels: lookahead,
        note: "",
      };
    }

    const sVal = Math.trunc(Number(curStr));
    const rem = ((sVal % modBase) + modBase) % modBase;
    if (!rems.includes(rem)) {
      return {
        weight: baseW,
        baseWeight: baseW,
        active: false,
        locked: false,
        remainder: rem,
        nextThreshold: null,
        gainInWindow: null,
        projectedStr: null,
        lookaheadLevels: lookahead,
        note: "",
      };
    }

    const nextThreshold = (Math.floor(sVal / modBase) + 1) * modBase;
    const windowArr = Array.isArray(normalFutureStrGains) ? normalFutureStrGains.slice(0, lookahead) : [];
    const gainInWindow = windowArr.reduce((acc, x) => acc + (Number(x) || 0), 0);
    const projectedStr = sVal + gainInWindow;
    if (projectedStr >= nextThreshold) {
      return {
        weight: baseW,
        baseWeight: baseW,
        active: false,
        locked: false,
        remainder: rem,
        nextThreshold,
        gainInWindow,
        projectedStr,
        lookaheadLevels: lookahead,
        note: "",
      };
    }

    const actionTxt = baseW !== forcedW
      ? `力权重 ${baseW}→${forcedW}（锁定不降）`
      : `力权重锁定 ${forcedW}（免受均衡下调）`;
    const remRange = rems.length ? `${Math.min(...rems)}~${Math.max(...rems)}` : "7~9";
    const note = `动态力权重：当前裸力 ${sVal}（÷${modBase} 余 ${rem}；规则余${remRange}且${lookahead}级达不到整${modBase}体格线→力权重恒${forcedW}），未来 ${lookahead} 级正常 +${gainInWindow} 仅到 ${projectedStr}<${nextThreshold}，${actionTxt}`;
    return {
      weight: forcedW,
      baseWeight: baseW,
      active: true,
      locked: true,
      curStr: sVal,
      remainder: rem,
      nextThreshold,
      gainInWindow,
      projectedStr,
      lookaheadLevels: lookahead,
      note,
    };
  }

  /**
   * 计算该步生效的 9 维整数权重数组与动态力权重元数据。
   */
  function stepWeightsAt(
    baseWeights,
    curStr,
    normalFutureStrGains = [],
    rule = DEFAULT_DYNAMIC_STR_WEIGHT_RULE
  ) {
    const wt = Array.isArray(baseWeights) ? baseWeights.map(x => Number(x) || 0) : [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const strInfo = computeDynamicStrWeight(wt[1] ?? 0, curStr, normalFutureStrGains, rule);
    if (wt.length > 1 && strInfo.weight !== wt[1]) {
      const next = [...wt];
      next[1] = strInfo.weight;
      return { weights: next, strInfo };
    }
    return { weights: wt, strInfo };
  }

  function rescoreOptsForStrWeight(opts, fromStrWeight, toStrWeight) {
    if (!Array.isArray(opts) || !opts.length) return opts || [];
    const dw = (Number(toStrWeight) || 0) - (Number(fromStrWeight) || 0);
    if (!dw) return opts;
    const out = opts.map(g => {
      const g1 = _strGainFromNames(g.gains);
      return g1 ? { ...g, score: (Number(g.score) || 0) + g1 * dw } : g;
    });
    out.sort((a, b) => ((b.score || 0) - (a.score || 0)) || ((b.cnt || 0) - (a.cnt || 0)));
    return out;
  }

  /**
   * 从当前步起连续正常升级 lookahead 级（按角色基础权重 + 体格 5 倍数 +3 加分挑选当前已有最佳职业），
   * 返回逐级正常升级的力量增量数组。
   */
  function predictNormalFutureStrGains(
    seedEntries,
    startIdx,
    curStr,
    ownedSet,
    baseWeights,
    lookahead = 5,
    tieOrder = []
  ) {
    const la = Math.max(0, Number(lookahead) || 0);
    const baseStrW = Array.isArray(baseWeights) ? (Number(baseWeights[1]) || 0) : 0;
    const reqIndex = cls => {
      const idx = Array.isArray(tieOrder) ? tieOrder.indexOf(cls) : -1;
      return idx >= 0 ? idx : 999;
    };
    let simStr = curStr != null && Number.isFinite(Number(curStr)) ? Math.trunc(Number(curStr)) : null;
    const gains = [];
    for (let k = 0; k < la; k++) {
      const entry = seedEntries && seedEntries[startIdx + k];
      if (!entry || !Array.isArray(entry.opts) || !entry.opts.length) {
        gains.push(0);
        continue;
      }
      const bakedW = entry.strWeight != null ? Number(entry.strWeight) : baseStrW;
      const dw = baseStrW - bakedW;
      let bestVal = -1e18;
      let bestG1 = 0;
      for (const grp of entry.opts) {
        const ownedCands = (grp.classes || []).filter((cn, idx) =>
          (ownedSet && ownedSet.has(cn)) || (!ownedSet && grp.owned && grp.owned[idx])
        );
        if (!ownedCands.length) continue;
        const g1 = _strGainFromNames(grp.gains);
        const rawSc = (Number(grp.score) || 0) + (dw && g1 ? g1 * dw : 0);
        const sb = (simStr != null && g1 && ((simStr % 5) + g1 >= 5)) ? 3 : 0;
        let topTie = -1e9;
        for (const cn of ownedCands) {
          const tv = -1e-9 * reqIndex(cn);
          if (tv > topTie) topTie = tv;
        }
        const v = rawSc + sb + topTie;
        if (v > bestVal) {
          bestVal = v;
          bestG1 = g1;
        }
      }
      gains.push(bestVal > -1e17 ? bestG1 : 0);
      if (simStr != null && bestG1) simStr += bestG1;
    }
    return gains;
  }

  function examVerdict(c, s, prog) {
    const ch = ((prog && prog[U.keyOf(c, s)]) || {}).chance;
    return { ch, pass: ch == null ? null : s.roll < ch };
  }

  /**
   * 成长均衡调权纯函数（与 planner.py:_balanced_weights 同口径）：
   * 核心权重（>=4）的几项里，某项裸值领先最低项超过 gap(3) 点时，
   * 每多 1 点下调/上调 step/2(0.25)，夹紧到 [4, 5]；lockStr5 为 true 时力量权重锁定为 5。
   */
  function computeBalancedWeights(stats, baseWeights, lockStr5 = false, gap = 3, step = 0.5) {
    const w = Array.isArray(baseWeights) ? baseWeights.map(x => Number(x) || 0) : [];
    if (!Array.isArray(stats) || stats.length < w.length || !w.length) return w;
    const core = [];
    for (let i = 0; i < w.length; i++) {
      if (w[i] >= 4) core.push(i);
    }
    if (core.length < 2) return w;
    const lo = Math.min(...core.map(i => Number(stats[i]) || 0));
    const hi = Math.max(...core.map(i => Number(stats[i]) || 0));
    if (hi - lo <= gap) return w;
    const mid = (lo + hi) / 2;
    const out = [...w];
    for (const i of core) {
      if (i === 1 && lockStr5) {
        out[i] = 5;
        continue;
      }
      const d = (Number(stats[i]) || 0) - mid;
      const adj = -Math.sign(d) * Math.max(0, Math.abs(d) - gap / 2) * (step / 2);
      out[i] = Math.max(4, Math.min(5, out[i] + adj));
    }
    return out;
  }

  function _pickOptimalOwnedClass(c, s, stepOpts, haveSet, curStats, curStr, dynStr, stats = U.DEFAULT_STATS) {
    const groups = Array.isArray(stepOpts) ? stepOpts : [];
    const baseWt = Array.isArray(c && c.weights) ? c.weights.map(x => Number(x) || 0) : Array(stats.length).fill(0);
    const effBaseWt = [...baseWt];
    if (effBaseWt.length > 1 && dynStr && dynStr.weight != null) {
      effBaseWt[1] = Number(dynStr.weight);
    }
    const balWt = computeBalancedWeights(curStats, effBaseWt, Boolean(dynStr && dynStr.locked));
    const reqSet = new Set((c && c.required) || []);
    const tieOrder = Array.isArray(c && c.tieOrder) ? c.tieOrder : [];
    const clsTierRank = cn => {
      const t = FALLBACK_CLASS_TIER[cn] || "";
      return CLASS_TIER_ORDER[t] || 0;
    };
    const tieScore = cn => {
      const tr = clsTierRank(cn);
      const isReq = reqSet.has(cn) ? 1 : 0;
      const idx = tieOrder.indexOf(cn);
      const ord = idx >= 0 ? (tieOrder.length - idx) : 0;
      const isOrig = (!s.exam && cn === s.cls) ? 1 : 0;
      return tr * 1e-4 + isReq * 1e-6 + ord * 1e-8 + isOrig * 1e-10;
    };

    let bestCls = null;
    let bestGrp = null;
    let bestVal = -Infinity;
    for (const g of groups) {
      const ownedCands = (g.classes || []).filter(cn => haveSet.has(cn));
      if (!ownedCands.length) continue;
      const vec = U.statVec(g.gains, stats);
      let sc = 0;
      for (let i = 0; i < vec.length; i++) sc += vec[i] * (balWt[i] ?? 0);
      const phys = (curStr != null && vec[1] > 0)
        ? 3 * (Math.floor((curStr + vec[1]) / 5) - Math.floor(curStr / 5))
        : 0;
      let topCls = ownedCands[0];
      let topTie = tieScore(topCls);
      for (let k = 1; k < ownedCands.length; k++) {
        const tv = tieScore(ownedCands[k]);
        if (tv > topTie) {
          topTie = tv;
          topCls = ownedCands[k];
        }
      }
      const val = sc + phys + topTie;
      if (val > bestVal + 1e-12) {
        bestVal = val;
        bestCls = topCls;
        bestGrp = g;
      }
    }
    return bestCls ? { cls: bestCls, grp: bestGrp, val: bestVal } : null;
  }

  function _evalExamPass(c, s, exCls, prog) {
    if (!exCls) return true;
    const ch = ((prog && prog[U.keyOf(c, s)]) || {}).chance;
    const routeEx = ((s.routes && s.routes.exams) || []).find(e => e.cls === exCls);
    const pct = (s.exam && s.cls === exCls) ? s.pct : (routeEx ? routeEx.pct : null);
    return ch != null ? s.roll < ch : (pct == null || s.roll < pct);
  }

  function _setsEqual(a, b) {
    if (a.size !== b.size) return false;
    for (const x of a) if (!b.has(x)) return false;
    return true;
  }

  function walk(c, prog, infoMap) {
    const ci = charInfo(c, infoMap);
    const out = [];
    const steps = Array.isArray(c.steps) ? c.steps : [];

    // 1) 初步构建每步原始/手工选择，先判定已完成（done）掩码（过去已完成步绝不联动改写）
    let lvInit = steps.length ? (steps[0].frm ?? c.planFrom) : ci.level;
    for (const s of steps) {
      const choice = choiceOf(c, s, prog);
      const r = resultOf(s, choice);
      out.push({ s, choice, r, frm: lvInit, to: r.exam ? null : lvInit + 1 });
      if (!r.exam) lvInit++;
    }
    let laterDone = false;
    for (let i = out.length - 1; i >= 0; i--) {
      const row = out[i];
      const auto = row.r.exam ? (laterDone || !!row.s.autoDone) : row.to <= ci.level;
      if (!row.r.exam) laterDone = auto;
      const p = (prog && prog[U.keyOf(c, row.s)]) || {};
      row.auto = auto;
      row.done = p.done === undefined ? auto : p.done;
    }

    // 2) 前向逐级推演：维护实时已有职业 have、原始基线 origHave、裸力 curStr、裸 9 维 curStats 与动态力权重，
    //    当前面某步手工改考/取消考试导致后续已有职业或状态变化时，自动对后续未锁定规划步联动重算最优选择。
    const planRows = out.filter(row => row.s && row.s.src === "plan");
    const planIdxMap = new Map(planRows.map((row, idx) => [row, idx]));
    const lookaheadEntries = [
      ...planRows.map(row => row.s),
      ...((Array.isArray(c.lookaheadOpts) ? c.lookaheadOpts : []).map(x => ({
        opts: x.opts || [],
        strWeight: (c.weights && c.weights[1]) ?? 0,
      }))),
    ];
    const hasDynCfg = Boolean(c && (c.dynamicStrRule || c.lockStrWeight) && Array.isArray(c.weights) && c.weights.length > 1);
    const rule = (c && c.dynamicStrRule) || DEFAULT_DYNAMIC_STR_WEIGHT_RULE;
    const permLockStr = Boolean(c && c.lockStrWeight);
    const forcedW = Number(rule.forcedWeight ?? 5);
    const la = Math.max(0, Number(rule.lookaheadLevels ?? 5));

    const have = new Set(ci.owned);
    const origHave = new Set(c.owned || ci.owned);
    let lv = steps.length ? (steps[0].frm ?? c.planFrom) : ci.level;
    let curStr = c && c.str0 != null ? Number(c.str0) : null;
    let curStats = (c && c.hist && c.hist.now && Array.isArray(c.hist.now.raw))
      ? [...c.hist.now.raw]
      : (Array.isArray(c && c.stats) ? [...c.stats] : null);
    let diverged = !_setsEqual(have, origHave);

    for (const row of out) {
      const s = row.s;
      const origRec = recOf(s);
      const pEntry = (prog && prog[U.keyOf(c, s)]) || {};
      const hasUserChoice = pEntry.choice !== undefined && pEntry.choice !== null && pEntry.choice !== "";
      row.userModified = hasUserChoice && pEntry.choice !== origRec;
      row.autoReoptimized = false;
      row.ownedBefore = [...have];

      // 2a) 计算本步动态力量权重与有效选项分（含永久锁力权重=5）
      if (hasDynCfg && s && s.src === "plan") {
        let dynStr = null;
        if (curStr != null && c.dynamicStrRule) {
          const pIdx = planIdxMap.get(row) ?? 0;
          const modBase = Number(rule.modBase ?? 10);
          const rem = ((Math.trunc(curStr) % modBase) + modBase) % modBase;
          const rems = Array.isArray(rule.remainders) ? rule.remainders.map(Number) : [7, 8, 9];
          const futGains = (rule.enabled !== false && rems.includes(rem))
            ? predictNormalFutureStrGains(lookaheadEntries, pIdx, curStr, have, c.weights, la, c.tieOrder || [])
            : [];
          dynStr = computeDynamicStrWeight(c.weights[1], curStr, futGains, rule);
        } else {
          dynStr = {
            weight: Number(c.weights[1]) || 0,
            baseWeight: Number(c.weights[1]) || 0,
            active: false,
            locked: false,
            remainder: null,
            nextThreshold: null,
            gainInWindow: null,
            projectedStr: null,
            lookaheadLevels: la,
            note: "",
          };
        }
        if (permLockStr && (!dynStr.locked || dynStr.weight !== forcedW)) {
          dynStr = {
            ...dynStr,
            weight: forcedW,
            active: true,
            locked: true,
            note: dynStr.note || `力量权重永久锁定为 ${forcedW}（不因均衡规则下调）`,
          };
        }
        row.dynStr = dynStr;
        const bakedW = s.strWeight != null ? Number(s.strWeight) : Number(c.weights[1]);
        row.effOpts = rescoreOptsForStrWeight(s.opts, bakedW, dynStr.weight);
      }

      const stepOpts = row.effOpts || s.opts;
      const sEff = stepOpts !== s.opts ? { ...s, opts: stepOpts } : s;

      // 2b) 若前面某步已被用户手工改选（如提前考恶棍/弓箭手或取消原考试）或修改已有职业，且本步未完成且未被用户手工锁定，则联动重算
      if (s && s.src === "plan" && !row.done && !hasUserChoice && diverged && Array.isArray(stepOpts) && stepOpts.length) {
        if (s.exam) {
          if (s.cls && have.has(s.cls)) {
            // 原定要考的职业前面已经考过 → 自动转为用当前已有最优职业升级（杜绝重复考试）
            const best = _pickOptimalOwnedClass(c, s, stepOpts, have, curStats, curStr, row.dynStr);
            if (best) {
              row.choice = best.cls;
              row.r = resultOf(sEff, best.cls);
              row.autoReoptimized = true;
            }
          } else if (!s.cls) {
            // 原定纯跳过：若新拿到职业使本步最高分明显高于原已有最优且超过跳过线(>8)，自动转为升级
            const bestNew = _pickOptimalOwnedClass(c, s, stepOpts, have, curStats, curStr, row.dynStr);
            const bestOld = _pickOptimalOwnedClass(c, s, stepOpts, origHave, curStats, curStr, row.dynStr);
            if (bestNew && bestNew.grp && bestNew.grp.score > 8 && (!bestOld || !bestOld.grp || bestNew.grp.score > bestOld.grp.score)) {
              row.choice = bestNew.cls;
              row.r = resultOf(sEff, bestNew.cls);
              row.autoReoptimized = true;
            }
          }
        } else {
          // 原定升级步：按实时已有职业 have + 均衡权重 + 体格 + 破平局重新选最优已有职业
          const best = _pickOptimalOwnedClass(c, s, stepOpts, have, curStats, curStr, row.dynStr);
          if (best) {
            const needReselect = !have.has(row.choice) || best.cls !== row.choice;
            if (needReselect) {
              const curGrp = have.has(row.choice) ? resultOf(sEff, row.choice) : null;
              // 若原职业依然已有且与新最优完全同成长组且无新职业更优阶级，则保持原选择避免无谓抖动
              const curOptVal = curGrp ? _pickOptimalOwnedClass(c, s, [curGrp], new Set([row.choice]), curStats, curStr, row.dynStr) : null;
              if (!curOptVal || best.val > curOptVal.val + 1e-12) {
                row.choice = best.cls;
                row.r = resultOf(sEff, best.cls);
                row.autoReoptimized = row.choice !== origRec;
              }
            }
          }
        }
      }
      if (!row.r.exam && row.effOpts && row.effOpts !== s.opts) {
        row.r = resultOf(sEff, row.choice);
      }

      // 2c) 刷新本步等级、拥有职业、缺失/失败状态与 9 维推进
      row.frm = lv;
      row.to = row.r.exam ? null : lv + 1;
      if (!row.r.exam) lv++;

      if (row.r.exam) {
        const exCls = row.r.examCls || "";
        if (exCls) {
          const pass = _evalExamPass(c, s, exCls, prog);
          if (pass) have.add(exCls);
          row.fail = !pass;
        }
      } else if (!row.done && s.src === "plan" && !have.has(row.choice)) {
        row.missing = true;
      }

      if (s && s.exam && s.cls) {
        const origPass = _evalExamPass(c, s, s.cls, {});
        if (origPass) origHave.add(s.cls);
      }

      if (s && s.src === "plan") {
        if (!row.r.exam) {
          const gVec = U.statVec(row.r.gains, U.DEFAULT_STATS);
          if (curStr != null) curStr += gVec[1];
          if (curStats) {
            for (let k = 0; k < Math.min(curStats.length, gVec.length); k++) {
              curStats[k] += gVec[k];
            }
          }
        } else if (s.exam && s.cls === (row.r.examCls || "") && Array.isArray(s.floor) && s.floor.length) {
          const flVec = parseFloorVec(s.floor, U.DEFAULT_STATS);
          if (curStr != null) curStr += flVec[1];
          if (curStats) {
            for (let k = 0; k < Math.min(curStats.length, flVec.length); k++) {
              curStats[k] += flVec[k];
            }
          }
        }
      }

      if (row.userModified || row.autoReoptimized) {
        diverged = true;
      }
    }

    const rawInfo = (infoMap && infoMap[U.slug(c)]) || {};
    let cur = c.curClass;
    let lastDoneUpLv = c.level ?? 0;
    for (const row of out) {
      if (row.done && !row.r.exam && (c.level == null || row.to > c.level)) {
        cur = row.choice;
        if (row.to != null) lastDoneUpLv = row.to;
      }
    }
    if (rawInfo.curClass) {
      const switchLv = rawInfo.curClassLv != null ? Number(rawInfo.curClassLv) : (rawInfo.level ?? c.level ?? 0);
      if (switchLv >= lastDoneUpLv) {
        cur = rawInfo.curClass;
      }
    }
    return { rows: out, endLevel: lv, ci, cur };
  }

  /**
   * 仅执行「换职」（更新角色当前职业为 targetCls），不推进等级、不消耗乱数步。
   * 返回可直接传给 store.setCharInfo(c, nextCi) 的纯 charInfo 对象。
   */
  function applyClassSwitchOnly(c, w, targetCls) {
    const walkRes = w || walk(c, {}, {});
    const ci = walkRes.ci || charInfo(c, {});
    const firstUndone = (walkRes.rows || []).find(r => !r.done);
    const effLv = firstUndone ? firstUndone.frm : (ci.level ?? (c && c.level) ?? null);
    const cls = String(targetCls || "").trim();
    const nextOwned = Array.isArray(ci.owned) ? [...ci.owned] : [...((c && c.owned) || [])];
    if (cls && !nextOwned.includes(cls)) nextOwned.push(cls);
    return {
      ...ci,
      level: ci.level ?? (c && c.level) ?? effLv,
      curClass: cls || ci.curClass || (c && c.curClass) || "",
      curClassLv: effLv,
      owned: nextOwned,
    };
  }

  function remain(c, w, stats = U.DEFAULT_STATS) {
    const add = Array(stats.length).fill(0);
    let cnt = 0, sc = 0, lv = 0, str = c.str0 ?? null, tg = 0;
    for (const row of w.rows) {
      if (row.r.exam) continue;
      const v = U.statVec(row.r.gains, stats);
      if (row.s.src === "plan" && str != null) {
        const b = 3 * (Math.floor((str + v[1]) / 5) - Math.floor(str / 5));
        str += v[1];
        if (!row.done) tg += b;
      }
      if (!row.done) {
        v.forEach((x, i) => { add[i] += x; });
        cnt += row.r.cnt;
        sc += row.r.score;
        lv++;
      }
    }
    return { add, cnt, sc: sc + tg, tg, lv };
  }

  function findDecisions(chars, prog, infoMap, focus, walkFn) {
    const out = [];
    const doWalk = typeof walkFn === "function" ? walkFn : (c => walk(c, prog, infoMap));
    for (const c of chars || []) {
      if (focus && U.slug(c) !== focus) continue;
      const w = doWalk(c);
      for (const row of w.rows) {
        const s = row.s;
        if (s.src !== "plan" || s.exam || row.done || !s.opts || !s.opts.length) continue;
        const ownedSet = new Set(row.ownedBefore || []);
        const own = (row.effOpts || s.opts).filter(g => (g.classes || []).some((cn, i) => isClassOwnedAtStep(cn, i, g, ownedSet)));
        const rec = own.find(g => g.classes.includes(row.choice));
        if (!rec) continue;
        const max = Math.max(...own.map(g => g.score));
        const alts = own.filter(g => g !== rec && (g.score === rec.score || (rec.score < max && g.score === max)));
        if (!alts.length) continue;
        out.push({
          c, s, row, rec, alts,
          kind: rec.score < max ? "推荐分低一点，有原因" : "加权分一样，加点不同",
        });
      }
    }
    return out;
  }

  function compactRouteSegments(steps) {
    const out = [];
    let cur = null;
    for (const x of steps || []) {
      if (x.exam) {
        cur = null;
        out.push({ kind: "exam", lv: x.lv, exam: x.exam });
        continue;
      }
      if (cur && cur.cls === x.cls && cur.to === x.lv) {
        cur.to = x.lv + 1;
        cur.sc += x.score;
        continue;
      }
      cur = { kind: "up", cls: x.cls, from: x.lv, to: x.lv + 1, sc: x.score };
      out.push(cur);
    }
    return out;
  }

  function skipLevelsFor(lv0, S, skipIndices) {
    const out = [];
    let n = 0;
    const set = new Set(skipIndices || []);
    for (let j = 0; j < 40 + S; j++) {
      if (set.has(j)) out.push(lv0 + n);
      else n++;
    }
    return out;
  }

  function buildSheetValues(routeData, prog, infoMap, nowLabel) {
    const ST = routeData.stats || U.DEFAULT_STATS;
    const skills = routeData.skills || [];
    const chars = routeData.chars || [];
    const v = [["整体成长（由成长路线页同步，别在这页手改，会被覆盖）", "", "", "同步时间", nowLabel || ""]];
    v.push(["角色", "当前等级", "终点等级", "还要涨（点数）", "加权分", ...ST.map(k => k + "（现在→终点）"), "已有职业", ...skills, "能力权重"]);
    for (const c of chars) {
      const w = walk(c, prog, infoMap), ci = w.ci, rm = remain(c, w, ST);
      v.push([
        c.name, ci.level ?? "", w.endLevel, rm.cnt, rm.sc,
        ...ST.map((_, i) => (c.stats ? `${c.stats[i]}→${c.stats[i] + rm.add[i]}` : "")),
        ci.owned.join("、"),
        ...skills.map(k => ci.skills[k] || ""),
        ST.map((k, i) => k + ((c.weights || [])[i] ?? "")).join(" "),
      ]);
    }
    v.push([""]);
    v.push(["角色", "来源", "等级", "原定", "我的选择", "已完成", "加点", "点数", "加权分", "这一步所有选择", "游戏显示成功率", "判定值"]);
    for (const c of chars) {
      for (const row of walk(c, prog, infoMap).rows) {
        const { s, r } = row;
        const ch = ((prog && prog[U.keyOf(c, s)]) || {}).chance;
        v.push([
          c.name,
          s.src === "record" ? (s.hidden ? "没记录" : "观星记录") : "规划",
          r.exam ? (examName(s) ? "考试" : "跳过") : `${row.frm}→${row.to}`,
          s.exam ? (s.cls ? "考试·" + s.cls : "跳过") : "升1级·" + s.cls,
          r.exam ? stepName(s) : "升1级·" + row.choice,
          row.done ? "✓" : "",
          r.exam ? "" : r.gains.join(" "),
          r.exam ? "" : r.cnt,
          r.exam ? "" : r.score,
          (s.opts || []).map(o => `${o.classes.join("/")}:${o.cnt}点${o.score}分`).join("；"),
          ch ?? "",
          s.roll ?? "",
        ]);
      }
    }
    const wd = Math.max(...v.map(r => r.length));
    return v.map(r => [...r, ...Array(wd - r.length).fill("")]);
  }

  function resolveRoutePick(proposal, routePicks) {
    if (!proposal) return { optionId: null, source: "pending", at: null, note: "", option: null };
    const saved = (routePicks || {})[proposal.name];
    const opts = proposal.options || [];
    if (saved && saved.optionId) {
      const opt = opts.find(o => o.id === saved.optionId) || null;
      if (opt) {
        return {
          optionId: opt.id,
          source: "user",
          at: saved.at || null,
          note: saved.note || "",
          option: opt,
        };
      }
    }
    if (proposal.defaultPick) {
      const opt = opts.find(o => o.id === proposal.defaultPick) || null;
      if (opt) {
        return {
          optionId: opt.id,
          source: proposal.status === "identical" ? "identical" : "default",
          at: null,
          note: (saved && saved.note) || "",
          option: opt,
        };
      }
    }
    return {
      optionId: null,
      source: "pending",
      at: null,
      note: (saved && saved.note) || "",
      option: null,
    };
  }

  function summarizeRoutePicks(proposals, routePicks) {
    const list = proposals || [];
    let userPicked = 0;
    let defaultConfirmed = 0;
    let identical = 0;
    let pending = 0;
    const rows = list.map(pr => {
      const r = resolveRoutePick(pr, routePicks);
      if (r.source === "user") userPicked++;
      else if (r.source === "default") defaultConfirmed++;
      else if (r.source === "identical") identical++;
      else pending++;
      return { proposal: pr, resolved: r };
    });
    return {
      total: list.length,
      confirmed: userPicked + defaultConfirmed + identical,
      userPicked,
      defaultConfirmed,
      identical,
      pending,
      rows,
    };
  }

  function getChangedRoutePicks(proposals, routePicks) {
    const sum = summarizeRoutePicks(proposals, routePicks);
    const changed = [];
    for (const entry of sum.rows) {
      const { proposal: pr, resolved: r } = entry;
      const defaultId = pr && pr.defaultPick ? pr.defaultPick : null;
      const noteText = r && r.note ? String(r.note).trim() : "";
      const isPending = !r.option;
      const isDifferentPick = r.source === "user" && r.optionId !== defaultId;
      const hasNote = noteText.length > 0;
      if (isPending || isDifferentPick || hasNote) {
        changed.push({
          proposal: pr,
          resolved: r,
          defaultId,
          isPending,
          isDifferentPick,
          hasNote,
        });
      }
    }
    return { summary: sum, changed };
  }

  function formatRoutePicksExport(proposals, routePicks, opts) {
    const o = opts || {};
    if (o.changedOnly) {
      const { changed } = getChangedRoutePicks(proposals, routePicks);
      if (!changed.length) return "";
      const lines = [`# 路线方案变更（共 ${changed.length} 项与站内已确认方案不同）`];
      for (const item of changed) {
        const { proposal: pr, resolved: r, defaultId, isPending, isDifferentPick } = item;
        if (isPending) {
          lines.push(`- ${pr.name} [${pr.tier}]：待选择`);
          continue;
        }
        const d = r.option.diffVsBaseline || {};
        const tag = isDifferentPick
          ? (defaultId ? `网页改选：${defaultId} → ${r.option.id}` : "网页已选")
          : "备注";
        const note = r.note ? `｜备注：${r.note}` : "";
        lines.push(
          `- ${pr.name} [${pr.tier}]（${tag}）：${r.option.title} [${r.option.id}]｜净值 ${r.option.net}（Δ${d.net >= 0 ? "+" : ""}${d.net ?? 0}）｜能力差：${d.statDiffText || "无"}${note}`
        );
      }
      return lines.join("\n");
    }
    const sum = summarizeRoutePicks(proposals, routePicks);
    const lines = [`# 我的路线方案选择（已确认 ${sum.confirmed}/${sum.total}，待选 ${sum.pending}）`];
    for (const { proposal: pr, resolved: r } of sum.rows) {
      if (!r.option) {
        lines.push(`- ${pr.name} [${pr.tier}]：待选择`);
        continue;
      }
      const d = r.option.diffVsBaseline || {};
      const tag = r.source === "user" ? "网页已选" : r.source === "default" ? "默认已确认" : "新旧一致";
      const note = r.note ? `｜备注：${r.note}` : "";
      lines.push(
        `- ${pr.name} [${pr.tier}]（${tag}）：${r.option.title} [${r.option.id}]｜净值 ${r.option.net}（Δ${d.net >= 0 ? "+" : ""}${d.net ?? 0}）｜能力差：${d.statDiffText || "无"}${note}`
      );
    }
    return lines.join("\n");
  }

  const TIER_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const STRENGTH_ORDER = { SS: 0, S: 1, A: 2, B: 3, C: 4, D: 5 };

  function tierOrderOf(tier) {
    return Object.prototype.hasOwnProperty.call(TIER_ORDER, tier) ? TIER_ORDER[tier] : 9;
  }

  function strengthOrderOf(st) {
    return Object.prototype.hasOwnProperty.call(STRENGTH_ORDER, st) ? STRENGTH_ORDER[st] : 9;
  }

  function sortCharsByTier(chars, currentLord) {
    return [...(chars || [])].sort((a, b) => {
      const al = (a && (a.isLord || (currentLord && a.name === currentLord))) ? 0 : 1;
      const bl = (b && (b.isLord || (currentLord && b.name === currentLord))) ? 0 : 1;
      if (al !== bl) return al - bl;
      const dp = tierOrderOf(a && a.tier) - tierOrderOf(b && b.tier);
      if (dp !== 0) return dp;
      const ds = strengthOrderOf(a && a.strengthTier) - strengthOrderOf(b && b.strengthTier);
      if (ds !== 0) return ds;
      return String((a && a.name) || "").localeCompare(String((b && b.name) || ""), "zh-CN");
    });
  }

  function groupCharsByTier(chars, currentLord) {
    const sorted = sortCharsByTier(chars, currentLord);
    const out = [];
    const knownTiers = ["P0", "P1", "P2", "P3"];
    for (const tier of knownTiers) {
      const items = sorted.filter(c => (c && c.tier) === tier);
      if (items.length) out.push({ tier, chars: items });
    }
    const rest = sorted.filter(c => !c || !knownTiers.includes(c.tier));
    if (rest.length) out.push({ tier: "其他", chars: rest });
    return out;
  }

  /**
   * 永久规则（2026-11-29）：计算某次考试/跳过消耗的这颗乱数，如果不考/不跳而直接升级，
   * 当前已有职业能升到的最佳职业与具体数值（点数、加权分、逐项加点），以及全职业上限。
   * 纯函数、零 DOM。
   */
  function examSeedOpportunityCost(step, ownedBefore) {
    if (!step || !Array.isArray(step.opts) || !step.opts.length) return null;
    const ownedSet = new Set(ownedBefore || []);
    let ownedBest = null;
    let allBest = null;
    const groups = [];
    for (const g of step.opts) {
      if (!g || !Array.isArray(g.classes) || !g.classes.length) continue;
      const ownCls = g.classes.filter((cls, i) => ownedSet.has(cls) || (!ownedSet.size && Array.isArray(g.owned) && g.owned[i]));
      const item = {
        classes: [...g.classes],
        ownedClasses: ownCls,
        gains: [...(g.gains || [])],
        cnt: g.cnt || 0,
        score: g.score || 0,
      };
      groups.push(item);
      if (!allBest || item.score > allBest.score || (item.score === allBest.score && item.cnt > allBest.cnt)) {
        allBest = item;
      }
      if (ownCls.length) {
        const ownItem = {
          classes: ownCls,
          gains: [...(g.gains || [])],
          cnt: g.cnt || 0,
          score: g.score || 0,
        };
        if (!ownedBest || ownItem.score > ownedBest.score || (ownItem.score === ownedBest.score && ownItem.cnt > ownedBest.cnt)) {
          ownedBest = ownItem;
        }
      }
    }
    groups.sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt));
    const best = ownedBest || allBest;
    if (!best) return null;
    const hasHigherUnowned = !!(
      ownedBest &&
      allBest &&
      (allBest.score > ownedBest.score || (allBest.score === ownedBest.score && allBest.cnt > ownedBest.cnt))
    );
    return {
      ownedBest: ownedBest || null,
      allBest: allBest || null,
      best,
      hasHigherUnowned,
      groups,
    };
  }

  function sameGainsList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  /**
   * 判定某职业是否属于该角色的「本命职业」（单一权威来源：charObj.nativeClasses，回退 l45.futureAdv.rolePlan）。
   * 返回 true（本命）/ false（非本命）/ null（无角色元数据）。纯函数、零 DOM。
   */
  function isNativeClass(c, clsName) {
    const cls = String(clsName || "").trim();
    if (!c || !cls) return null;
    if (Array.isArray(c.nativeClasses) && c.nativeClasses.length) {
      return c.nativeClasses.includes(cls);
    }
    const rp = c.l45 && c.l45.futureAdv && c.l45.futureAdv.rolePlan;
    if (rp && typeof rp === "object") {
      const list = [
        ...(Array.isArray(rp.nativeMid) ? rp.nativeMid : []),
        ...(Array.isArray(rp.primaryPart1) ? rp.primaryPart1 : []),
        ...(Array.isArray(rp.laterIdeal) ? rp.laterIdeal : []),
      ];
      if (list.length) return list.includes(cls);
    }
    return null;
  }

  /**
   * 获取/投影某场考试的唯一权威同构 `examBenefit` 对象（优先直接复用服务端 `step.examBenefit`，
   * 保证 #next / #plan / #opts 100% 共享同一份数据源；若遇到本地手工改考或旧测试夹具则按相同结构兜底合成）。
   */
  function resolveExamBenefit(c, step, reasonsMap = null, optionsMap = null, explicitCls = "", explicitLv = null) {
    if (!c || !step) return null;
    const cls = String(explicitCls || step.cls || "").trim();
    if (!cls) return null;
    if (step.examBenefit && typeof step.examBenefit === "object" && step.examBenefit.cls === cls) {
      return step.examBenefit;
    }
    const lv = explicitLv != null ? explicitLv : (step.trainLv ?? step.frm ?? null);
    const native = isNativeClass(c, cls);
    const isNative = native === true;
    const wt = Array.isArray(c.weights) ? c.weights : Array(U.DEFAULT_STATS.length).fill(0);
    const isOrig = Boolean(step.exam && step.cls === cls);
    const useArr = isOrig && Array.isArray(step.use) ? step.use : null;

    const rEntry = reasonsMap && reasonsMap[c.name];
    const rExams = (rEntry && rEntry.route && Array.isArray(rEntry.route.exams)) ? rEntry.route.exams : [];
    const rMatch = rExams.find(e => e && e.cls === cls && (lv == null || e.lv === lv))
      || rExams.find(e => e && e.cls === cls)
      || null;

    let floorList = (isOrig && Array.isArray(step.floor)) ? [...step.floor] : [];
    if (!floorList.length && rMatch && Array.isArray(rMatch.floor)) {
      floorList = [...rMatch.floor];
    }
    if (!floorList.length && optionsMap && optionsMap[c.name] && Array.isArray(optionsMap[c.name].options)) {
      const hit = optionsMap[c.name].options.find(x => x && x.cls === cls);
      if (hit && Array.isArray(hit.floor)) floorList = [...hit.floor];
    }
    const flVec = parseFloorVec(floorList, U.DEFAULT_STATS);
    const floorPts = U.psum(flVec);
    const floorW = U.wsum(flVec, wt);

    const used = useArr && useArr[0] != null ? Number(useArr[0]) : Number((rMatch && rMatch.used) || 0);
    const useDiff = useArr && useArr[1] != null ? String(useArr[1]) : "能力一样";
    const useScore = useArr && useArr[2] != null ? Number(useArr[2]) : 0;
    const usedStrict = useArr && useArr[3] != null ? Number(useArr[3]) : Number((rMatch && rMatch.usedStrict) || 0);
    const usedTied = useArr && useArr[4] != null ? Number(useArr[4]) : Number((rMatch && rMatch.usedTied) || 0);
    const strictLvs = rMatch && Array.isArray(rMatch.strictLvs) ? rMatch.strictLvs.map(Number) : [];
    const l45Use = (isOrig && step.l45Use && typeof step.l45Use === "object") ? { ...step.l45Use } : null;
    const vdRaw = rMatch && rMatch.vsDrop && typeof rMatch.vsDrop === "object" ? rMatch.vsDrop : null;
    const vsDrop = vdRaw ? {
      altLabel: "不考它",
      g: Array.isArray(vdRaw.g) ? [...vdRaw.g] : Array(U.DEFAULT_STATS.length).fill(0),
      pts: Number(vdRaw.pts || 0),
      w: Number(vdRaw.w || 0),
      floorW: Number(vdRaw.floorW || 0),
      gold: Number(vdRaw.gold || 0),
      train: Number(vdRaw.train || 0),
      seeds: vdRaw.seeds ?? null,
      endA: vdRaw.endA ?? null,
      endB: vdRaw.endB ?? null,
      levelDiff: Number(vdRaw.levelDiff || 0),
      extraSeeds: Array.isArray(vdRaw.extraSeeds) ? vdRaw.extraSeeds : [],
      seedDiff: Array.isArray(vdRaw.seedDiff) ? vdRaw.seedDiff : [],
      seedDiffDetail: vdRaw.seedDiffDetail || null,
    } : null;

    return {
      cls,
      tier: (rMatch && rMatch.tier) || FALLBACK_CLASS_TIER[cls] || "中级",
      lv,
      step: /^\d+$/.test(String(step.key || "")) ? Number(step.key) : null,
      roll: step.roll ?? null,
      pct: isOrig ? (step.pct ?? null) : null,
      curPct: isOrig ? (step.curPct ?? null) : null,
      isNative,
      roleTag: isNative ? "本命" : "非本命",
      intendedRole: String(c.intendedRole || ""),
      planTo: c.planTo ?? null,
      used,
      usedStrict,
      usedTied,
      strictLvs,
      useDiff,
      useScore,
      floor: floorList,
      floorPts,
      floorW,
      l45Use,
      vsDrop,
      dropNote: vsDrop ? "" : String((rMatch && rMatch.dropNote) || ""),
      why: String((rMatch && rMatch.why) || ""),
    };
  }

  /**
   * 将规范化 `examBenefit` 转为跨 #next / #plan / #opts 完全同构的纯展示模型（零 DOM）。
   */
  function buildExamBenefitModel(benefit, stats = U.DEFAULT_STATS) {
    if (!benefit || typeof benefit !== "object" || !benefit.cls) return null;
    const isNative = Boolean(benefit.isNative);
    const roleTag = benefit.roleTag || (isNative ? "本命" : "非本命");
    const roleBadgeText = isNative ? "⭐ 本命" : "🎯 非本命·收益";
    const used = Number(benefit.used || 0);
    const usedStrict = Number(benefit.usedStrict || 0);
    const usedTied = Number(benefit.usedTied || 0);
    const strictLvs = Array.isArray(benefit.strictLvs) ? benefit.strictLvs.filter(x => x != null) : [];
    const useDiff = String(benefit.useDiff || "能力一样");
    const useScore = Number(benefit.useScore || 0);
    const floor = Array.isArray(benefit.floor) ? benefit.floor.filter(Boolean) : [];
    const floorPts = Number(benefit.floorPts || 0);
    const floorW = Number(benefit.floorW || 0);
    const l45 = benefit.l45Use && typeof benefit.l45Use === "object" ? benefit.l45Use : null;
    const planTo = benefit.planTo != null ? benefit.planTo : null;

    const lvListTxt = strictLvs.length ? ` · Lv${strictLvs.join("/")}` : "";
    let upgradeText = "";
    if (used > 0 && (useScore !== 0 || (useDiff && useDiff !== "能力一样"))) {
      const scoreSgn = useScore >= 0 ? `+${useScore}` : String(useScore);
      upgradeText = `升级用 ${used} 级（严优 ${usedStrict}+同分 ${usedTied}${lvListTxt}）：${useDiff}（${scoreSgn} 分）`;
    } else if (used > 0) {
      upgradeText = planTo != null
        ? `至 Lv${planTo} 用 ${used} 级（严优 ${usedStrict}+同分 ${usedTied}，${useDiff}）`
        : `升级用 ${used} 级（${useDiff}）`;
    } else if (floor.length) {
      upgradeText = "仅吃转职保底（0 级升级）";
    } else if (l45 && Number(l45.usedLevels || 0) > 0) {
      upgradeText = planTo != null ? `至 Lv${planTo} 截点 0 级` : "主窗口 0 级";
    } else {
      upgradeText = "拿职业 / 精通（本窗口 0 级升级）";
    }

    const floorText = floor.length
      ? `转职保底：${floor.join("、")}${floorPts > 0 ? `（+${floorPts}点 / +${floorW}分）` : ""}`
      : "";

    let l45Text = "";
    if (l45 && (Number(l45.usedLevels || 0) > used || l45.baseStatsDiff || l45.mastery)) {
      const parts = [];
      const endLv = l45.endLv || 45;
      if (Number(l45.usedLevels || 0) > 0) parts.push(`延伸至 Lv${endLv} 共用 ${l45.usedLevels} 级`);
      if (l45.baseStatsDiff) {
        const bw = Number(l45.baseStatsDiffW || 0);
        parts.push(`面板补正 ${l45.baseStatsDiff}${bw ? `（${bw > 0 ? "+" : ""}${bw}分）` : ""}`);
      }
      if (l45.mastery) parts.push(`精通「${l45.mastery}」`);
      if (l45.pureGrowthLv && benefit.lv != null && l45.pureGrowthLv !== benefit.lv && l45.ptsPerEarlyLevel != null) {
        parts.push(`早转优胜 Lv${l45.pureGrowthLv} 晚转`);
      }
      l45Text = parts.join(" · ");
    }

    const vd = benefit.vsDrop && typeof benefit.vsDrop === "object" ? benefit.vsDrop : null;
    const vsDrop = vd ? {
      altLabel: vd.altLabel || "不考它",
      g: Array.isArray(vd.g) ? vd.g : Array(stats.length).fill(0),
      pts: Number(vd.pts || 0),
      w: Number(vd.w || 0),
      floorW: Number(vd.floorW || 0),
      gold: Number(vd.gold || 0),
      train: Number(vd.train || 0),
      seeds: vd.seeds ?? null,
      endA: vd.endA ?? null,
      endB: vd.endB ?? null,
      levelDiff: Number(vd.levelDiff || 0),
      extraSeeds: Array.isArray(vd.extraSeeds) ? vd.extraSeeds : [],
      seedDiff: Array.isArray(vd.seedDiff) ? vd.seedDiff : [],
      seedDiffDetail: vd.seedDiffDetail || null,
    } : null;

    return {
      cls: benefit.cls,
      tier: benefit.tier || "",
      lv: benefit.lv ?? null,
      isNative,
      roleTag,
      roleBadgeText,
      intendedRole: benefit.intendedRole || "",
      planTo,
      used,
      usedStrict,
      usedTied,
      strictLvs,
      useDiff,
      useScore,
      upgradeText,
      floor,
      floorPts,
      floorW,
      floorText,
      l45Text,
      vsDrop,
      dropNote: benefit.dropNote || "",
      why: benefit.why || "",
      hasBenefit: Boolean(useScore > 0 || floorPts > 0 || (l45 && Number(l45.usedLevels || 0) > 0)),
    };
  }

  /**
   * 统一格式化单步免费「换职」的属性收益文案（跨 #next 与 #plan 完全同构，纯函数、零 DOM）。
   */
  function formatSwitchBenefitText(sw, detailed = false) {
    if (!sw || !sw.fromGains) return "";
    const parts = [
      ...(sw.addedStats || []).map(k => `+${k}`),
      ...(sw.removedStats || []).map(k => `−${k}`),
    ];
    if (!parts.length) return "";
    const metric = sw.cntDiff ? `${U.sgn(sw.cntDiff)} 点 · ${U.sgn(sw.scoreDiff)} 分` : `${U.sgn(sw.scoreDiff)} 分`;
    const rText = (detailed || (sw.scoreDiff != null && sw.scoreDiff <= 0))
      ? (sw.reasonSummary || sw.reasonTag || "")
      : (sw.reasonTag || "");
    const reason = rText ? ` · ${rText}` : "";
    return `${parts.join(" ")}（${metric}${reason}）`;
  }

  /**
   * 判定某次升级步骤中，从当前职业 fromCls 切换到目标职业 row.choice 属于「必须转职（影响成长数值）」
   * 还是「可选转职（当前职业与目标职业在本次升级加点、点数、加权分完全相同，仅因高阶级/精通偏好排在前面）」。
   * 若传入 charObj，同步标注目标职业是否本命（isNative / roleTag）。纯函数、零 DOM。
   */
  function classifyClassSwitch(row, fromCls, charObj = null) {
    const toCls = (row && row.choice) || "";
    const toNative = charObj ? isNativeClass(charObj, toCls) : null;
    const roleTag = toNative === true ? "本命" : (toNative === false ? "非本命" : "");
    const empty = {
      isSwitch: false,
      optional: false,
      mandatory: false,
      sameGrowth: true,
      fromCls: fromCls || "",
      toCls,
      isNative: toNative,
      roleTag,
      eqClasses: [],
      altClasses: [],
      fromGains: null,
      fromCnt: null,
      fromScore: null,
      toGains: null,
      toCnt: null,
      toScore: null,
      scoreDiff: null,
      cntDiff: null,
      addedStats: [],
      removedStats: [],
    };
    if (!row || (row.r && row.r.exam) || row.missing || !fromCls || !toCls || toCls === fromCls) {
      return empty;
    }
    const s = row.s || {};
    const targetRes = row.r || resultOf(s, toCls);
    const opts = Array.isArray(s.opts) ? s.opts : [];
    const fromOpt = opts.find(o => o && Array.isArray(o.classes) && o.classes.includes(fromCls)) || null;

    const inSameOptGroup = Boolean(
      (targetRes && Array.isArray(targetRes.classes) && targetRes.classes.includes(fromCls)) ||
      (fromOpt && targetRes && (
        fromOpt === targetRes ||
        (fromOpt.score === targetRes.score && fromOpt.cnt === targetRes.cnt && sameGainsList(fromOpt.gains, targetRes.gains))
      ))
    );
    const inEqList = Boolean(toCls === s.cls && Array.isArray(s.eq) && s.eq.includes(fromCls));
    const sameGrowth = inSameOptGroup || inEqList;

    const ownedSet = new Set(row.ownedBefore || []);
    const eqRaw = [];
    if (toCls === s.cls && Array.isArray(s.eq) && s.eq.length) {
      eqRaw.push(...s.eq);
    } else if (targetRes && Array.isArray(targetRes.classes)) {
      targetRes.classes.forEach((k, i) => {
        if (k === toCls || k === fromCls || isClassOwnedAtStep(k, i, targetRes, ownedSet)) {
          eqRaw.push(k);
        }
      });
    } else {
      eqRaw.push(toCls);
    }
    if (sameGrowth && !eqRaw.includes(fromCls)) eqRaw.push(fromCls);
    const eqClasses = [...new Set(eqRaw)];
    const altClasses = eqClasses.filter(k => k !== fromCls);

    const toGains = Array.isArray(targetRes && targetRes.gains) ? [...targetRes.gains] : [];
    const toCnt = targetRes && targetRes.cnt != null ? targetRes.cnt : toGains.length;
    const toScore = targetRes && targetRes.score != null ? targetRes.score : 0;

    if (sameGrowth) {
      return {
        isSwitch: true,
        optional: true,
        mandatory: false,
        sameGrowth: true,
        fromCls,
        toCls,
        isNative: toNative,
        roleTag,
        eqClasses,
        altClasses,
        fromGains: [...toGains],
        fromCnt: toCnt,
        fromScore: toScore,
        toGains,
        toCnt,
        toScore,
        scoreDiff: 0,
        cntDiff: 0,
        addedStats: [],
        removedStats: [],
        reasonTag: "",
        reasonNote: "",
      };
    }

    let fromGains = null, fromCnt = null, fromScore = null, scoreDiff = null, cntDiff = null;
    let addedStats = [], removedStats = [];
    if (fromOpt) {
      fromGains = Array.isArray(fromOpt.gains) ? [...fromOpt.gains] : [];
      fromCnt = fromOpt.cnt != null ? fromOpt.cnt : fromGains.length;
      fromScore = fromOpt.score != null ? fromOpt.score : 0;
      scoreDiff = toScore - fromScore;
      cntDiff = toCnt - fromCnt;
      const fromSet = new Set(fromGains);
      const toSet = new Set(toGains);
      addedStats = toGains.filter(k => !fromSet.has(k));
      removedStats = fromGains.filter(k => !toSet.has(k));
    }
    const rawNote = String((s && (s.note || s.why)) || "");
    const bdet = (s && s.balanceDetail && typeof s.balanceDetail === "object") ? s.balanceDetail : null;
    const dynInfo = (s && s.dynStrInfo && typeof s.dynStrInfo === "object") ? s.dynStrInfo : null;
    const reasonTags = [];
    if (bdet || /均衡：/.test(rawNote)) {
      reasonTags.push((bdet && bdet.shortTag) || (addedStats.length === 1 ? `均衡补${addedStats[0]}` : "均衡加点"));
    }
    if (/体格：/.test(rawNote)) {
      reasonTags.push(/\+3 分/.test(rawNote) ? "体格+1" : "凑体格");
    }
    if ((dynInfo || /动态力权重/.test(rawNote)) && ((scoreDiff != null && scoreDiff <= 0) || addedStats.includes("力"))) {
      reasonTags.push("动态力权重");
    }
    const reasonTag = reasonTags.join("·");
    const reasonNote = String((s && s.note) || "");
    let reasonSummary = reasonTag;
    if (bdet && bdet.rawWeightsText && bdet.effWeightsText) {
      const gapCompact = String(bdet.statsGapText || "").replace(/裸/g, "");
      const tiePart = bdet.isBalTie
        ? `均衡分 ${bdet.balScorePick}=${bdet.balScoreOrig} 平·${bdet.tieRule || "按职业阶级破平"}`
        : `均衡分 ${bdet.pick || toCls} ${bdet.balScorePick}>${bdet.orig || fromCls} ${bdet.balScoreOrig}`;
      reasonSummary = `${bdet.shortTag || reasonTag || "均衡调权"}：原始 ${bdet.rawWeightsText} → 因裸${gapCompact}超差${bdet.gapThreshold ?? 3}调权 ${bdet.effWeightsText}，${tiePart}`;
    } else if (dynInfo && addedStats.includes("力")) {
      const wAct = dynInfo.baseWeight !== dynInfo.weight ? `力权重 ${dynInfo.baseWeight}→${dynInfo.weight}` : `力权重锁 ${dynInfo.weight}`;
      reasonSummary = `动态力权重：裸力${dynInfo.curStr}(÷10余${dynInfo.remainder})，${dynInfo.lookaheadLevels}级正常+${dynInfo.gainInWindow}仅到${dynInfo.projectedStr}<${dynInfo.nextThreshold} → ${wAct}`;
    }
    return {
      isSwitch: true,
      optional: false,
      mandatory: true,
      sameGrowth: false,
      fromCls,
      toCls,
      isNative: toNative,
      roleTag,
      eqClasses,
      altClasses,
      fromGains,
      fromCnt,
      fromScore,
      toGains,
      toCnt,
      toScore,
      scoreDiff,
      cntDiff,
      addedStats,
      removedStats,
      reasonTag,
      reasonSummary,
      reasonNote,
      balanceDetail: bdet,
      dynStrInfo: dynInfo,
    };
  }

  /**
   * 为 #plan「推荐路线」的每段 c.route 标注转职属于「必须」还是「可选（整段与当前/上一必须职业同成长）」。
   * 同时追踪若略过前置可选转职时的有效职业 effCur，标明「若前面未切可选职则当前已是目标职」。
   */
  function annotateRouteSwitches(c) {
    const route = (c && Array.isArray(c.route)) ? c.route : [];
    const planUpSteps = ((c && c.steps) || []).filter(st => st && st.src === "plan" && !st.exam);
    const ownedSet = new Set((c && c.owned) || []);
    let planCur = null;
    let effCur = (c && c.curClass) || "";
    let lastOptSkip = null;
    const out = [];

    for (const x of route) {
      if (!Array.isArray(x)) {
        out.push({ kind: "other" });
        continue;
      }
      if (x[0] === "exam") {
        if (x[1]) ownedSet.add(x[1]);
        out.push({ kind: "exam", cls: x[1] || "" });
        continue;
      }
      const cls = x[1] || "";
      const frm = x[2];
      const to = x[3];
      const isFirst = planCur === null;
      const prevPlan = isFirst ? ((c && c.curClass) || "") : planCur;
      const segSteps = planUpSteps.filter(st => st.frm != null && st.frm >= frm && st.frm < to);

      const testStay = (stayCls) => {
        if (!stayCls || stayCls === cls) return { allSame: true, firstMandatoryInfo: null };
        if (!segSteps.length) return { allSame: false, firstMandatoryInfo: null };
        let firstMandatoryInfo = null;
        for (const st of segSteps) {
          const fakeRow = { s: st, choice: cls, r: resultOf(st, cls), ownedBefore: [...ownedSet] };
          const sw = classifyClassSwitch(fakeRow, stayCls, c);
          if (sw.mandatory) {
            firstMandatoryInfo = sw;
            break;
          }
        }
        return { allSame: !firstMandatoryInfo, firstMandatoryInfo };
      };

      let switchKind = "keep";
      let sameWithCls = "";
      let alreadyIfSkippedOpt = null;
      let switchInfo = null;

      if (prevPlan && cls && prevPlan !== cls) {
        if (effCur && effCur === cls) {
          // 规划从上一个可选职切回 effCur：若略过了前面的可选转职，则此处已是目标职业
          switchKind = "mandatory";
          alreadyIfSkippedOpt = lastOptSkip ? { ...lastOptSkip } : { fromCls: effCur, toCls: prevPlan };
          const vsPlan = testStay(prevPlan);
          switchInfo = vsPlan.firstMandatoryInfo;
        } else {
          const baseCls = effCur || prevPlan;
          const vsEff = testStay(baseCls);
          if (vsEff.allSame) {
            switchKind = "optional";
            sameWithCls = baseCls;
            lastOptSkip = { lv: frm, fromCls: baseCls, toCls: cls };
          } else {
            switchKind = "mandatory";
            switchInfo = vsEff.firstMandatoryInfo;
            effCur = cls;
            lastOptSkip = null;
          }
        }
      } else if (!effCur && cls) {
        effCur = cls;
      }

      planCur = cls;
      out.push({
        kind: "up",
        isFirst,
        cls,
        frm,
        to,
        fromPlanCls: prevPlan,
        fromEffCls: sameWithCls || effCur || prevPlan,
        switchKind,
        sameWithCls,
        alreadyIfSkippedOpt,
        switchInfo,
      });
    }
    return out;
  }

  function summarizeNextActions(chars, prog, infoMap, walkFn, reasonsMap = null, optionsMap = null) {
    const ordered = sortCharsByTier(chars);
    const doWalk = typeof walkFn === "function" ? walkFn : (c => walk(c, prog, infoMap));
    return ordered.map(c => {
      const w = doWalk(c);
      const nx = w.rows.filter(r => !r.done);
      const doneKeys = new Set(w.rows.filter(r => r.done).map(r => r.s.key));
      const curLv = w.ci.level ?? c.level ?? null;
      const curClass = w.cur || c.curClass || "";

      let immediate = { kind: "done", mandatory: false, optional: false, lv: curLv, to: null, cls: curClass, fromCls: curClass, roll: null, isLowExamRoll: false, pct: null, examBenefit: null };
      if (nx.length) {
        const first = nx[0];
        const s = first.s;
        const firstRoll = s && s.roll != null ? s.roll : null;
        const firstLowRoll = isLowExamRoll(firstRoll);
        if (first.r.exam) {
          const ex = first.r.examCls != null ? first.r.examCls : examName(s);
          const exBen = ex ? resolveExamBenefit(c, s, reasonsMap, optionsMap, ex, first.frm) : null;
          immediate = {
            kind: ex ? "exam" : "skip",
            mandatory: true,
            optional: false,
            lv: first.frm,
            to: null,
            cls: ex || "",
            fromCls: curClass,
            roll: firstRoll,
            isLowExamRoll: firstLowRoll,
            pct: s.pct ?? null,
            curPct: s.curPct ?? null,
            train: s.train && s.trainOk ? [...s.train] : [],
            seedBest: examSeedOpportunityCost(s, first.ownedBefore),
            examBenefit: exBen,
          };
        } else if (first.missing) {
          const lvGains = Array.isArray(first.r.gains) ? [...first.r.gains] : [];
          immediate = {
            kind: "missing",
            mandatory: true,
            optional: false,
            lv: first.frm,
            to: first.to,
            cls: first.choice,
            fromCls: curClass,
            roll: firstRoll,
            isLowExamRoll: firstLowRoll,
            pct: null,
            gains: lvGains,
            cnt: first.r.cnt ?? lvGains.length,
            score: first.r.score ?? 0,
            examBenefit: null,
          };
        } else {
          const lvGains = Array.isArray(first.r.gains) ? [...first.r.gains] : [];
          const sw0 = classifyClassSwitch(first, curClass, c);
          if (sw0.mandatory) {
            immediate = {
              kind: "switch",
              mandatory: true,
              optional: false,
              lv: first.frm,
              to: first.to,
              cls: first.choice,
              fromCls: curClass,
              roll: firstRoll,
              isLowExamRoll: firstLowRoll,
              pct: null,
              gains: lvGains,
              cnt: first.r.cnt ?? lvGains.length,
              score: first.r.score ?? 0,
              switchInfo: sw0,
              examBenefit: null,
            };
          } else if (sw0.optional) {
            immediate = {
              kind: "level",
              mandatory: false,
              optional: true,
              lv: first.frm,
              to: first.to,
              cls: curClass,
              fromCls: curClass,
              roll: firstRoll,
              isLowExamRoll: firstLowRoll,
              pct: null,
              gains: lvGains,
              cnt: first.r.cnt ?? lvGains.length,
              score: first.r.score ?? 0,
              optionalSwitch: sw0,
              examBenefit: null,
            };
          } else {
            immediate = {
              kind: "level",
              mandatory: false,
              optional: false,
              lv: first.frm,
              to: first.to,
              cls: eqName(first),
              fromCls: curClass,
              roll: firstRoll,
              isLowExamRoll: firstLowRoll,
              pct: null,
              gains: lvGains,
              cnt: first.r.cnt ?? lvGains.length,
              score: first.r.score ?? 0,
              optionalSwitch: null,
              examBenefit: null,
            };
          }
        }
      }

      let nextExam = null;
      let nextSkip = null;
      let nextSwitch = null;
      let nextStop = null;
      let followingStop = null;
      const optionalSwitches = [];
      // 追踪「略过同成长可选转职」后的有效当前职业，从而准确找出真正必须停下转职/考试/跳过的距离
      let effCls = curClass;

      for (let i = 0; i < nx.length; i++) {
        const row = nx[i];
        const s = row.s;
        let stopEntry = null;
        if (row.r.exam) {
          const ex = row.r.examCls != null ? row.r.examCls : examName(s);
          const seedBest = examSeedOpportunityCost(s, row.ownedBefore);
          if (ex) {
            const exBen = resolveExamBenefit(c, s, reasonsMap, optionsMap, ex, row.frm);
            if (!nextExam) {
              nextExam = {
                lv: row.frm,
                cls: ex,
                roll: s.roll ?? null,
                pct: s.pct ?? null,
                curPct: s.curPct ?? null,
                stepsAway: i,
                train: s.train && s.trainOk ? [...s.train] : [],
                seedBest,
                examBenefit: exBen,
              };
            }
            stopEntry = {
              kind: "exam",
              mandatory: true,
              lv: row.frm,
              cls: ex,
              fromCls: effCls,
              roll: s.roll ?? null,
              pct: s.pct ?? null,
              curPct: s.curPct ?? null,
              train: s.train && s.trainOk ? [...s.train] : [],
              stepsAway: i,
              seedBest,
              examBenefit: exBen,
            };
          } else {
            if (!nextSkip) {
              nextSkip = {
                lv: row.frm,
                roll: s.roll ?? null,
                stepsAway: i,
                seedBest,
              };
            }
            stopEntry = {
              kind: "skip",
              mandatory: true,
              lv: row.frm,
              cls: "",
              fromCls: effCls,
              roll: s.roll ?? null,
              pct: null,
              stepsAway: i,
              seedBest,
              examBenefit: null,
            };
          }
        } else {
          if (row.missing) {
            stopEntry = {
              kind: "missing",
              mandatory: true,
              lv: row.frm,
              to: row.to,
              cls: row.choice,
              fromCls: effCls,
              stepsAway: i,
            };
            if (row.choice) effCls = row.choice;
          } else {
            const sw = classifyClassSwitch(row, effCls, c);
            if (sw.mandatory) {
              if (!nextSwitch) {
                nextSwitch = {
                  frm: row.frm,
                  to: row.to,
                  fromCls: effCls,
                  toCls: row.choice,
                  stepsAway: i,
                  missing: false,
                  mandatory: true,
                  switchInfo: sw,
                };
              }
              stopEntry = {
                kind: "switch",
                mandatory: true,
                lv: row.frm,
                to: row.to,
                fromCls: effCls,
                toCls: row.choice,
                cls: row.choice,
                stepsAway: i,
                switchInfo: sw,
              };
              effCls = row.choice;
            } else if (sw.optional) {
              optionalSwitches.push({
                lv: row.frm,
                to: row.to,
                fromCls: effCls,
                toCls: row.choice,
                eqClasses: sw.eqClasses,
                altClasses: sw.altClasses,
                stepsAway: i,
                gains: sw.toGains,
                cnt: sw.toCnt,
                score: sw.toScore,
              });
              // 不强制切走，保留 effCls，后续才能判断是否真的需要停下转职
            } else if (!effCls && row.choice) {
              effCls = row.choice;
            }
          }
        }
        if (stopEntry) {
          if (!nextStop) nextStop = stopEntry;
          else if (!followingStop) followingStop = stopEntry;
        }
      }

      const allTrains = (c.trainPlan || []).filter(t => !doneKeys.has(t.key));
      const nextTrain = allTrains.length ? allTrains[0] : null;
      const firstStepKey = nx.length ? nx[0].s.key : null;
      const firstActionLabel = (() => {
        if (!nx.length) return "";
        if (immediate.kind === "exam") return `Lv${immediate.lv} 考 ${immediate.cls}`;
        if (immediate.kind === "skip") return `Lv${immediate.lv} 跳过`;
        if (immediate.kind === "switch") return `必须换职 ${immediate.fromCls}→${immediate.cls}，升 Lv${immediate.lv}→${immediate.to}`;
        if (immediate.kind === "missing") return `需先考 ${immediate.cls}（用于 Lv${immediate.lv}→${immediate.to}）`;
        if (immediate.kind === "level") {
          if (immediate.optionalSwitch) {
            return `用 ${immediate.cls} 升 Lv${immediate.lv}→${immediate.to}（可选换 ${immediate.optionalSwitch.toCls}）`;
          }
          return `用 ${immediate.cls} 升 Lv${immediate.lv}→${immediate.to}`;
        }
        return "";
      })();

      const levelsToAction = nextStop ? nextStop.stepsAway : null;
      const nextOptionalSwitch = optionalSwitches.length ? optionalSwitches[0] : null;
      const optionalSwitchesBeforeStop = nextStop
        ? optionalSwitches.filter(o => o.stepsAway < nextStop.stepsAway)
        : optionalSwitches;

      return {
        char: c,
        name: c.name,
        tier: c.tier || "P1",
        strengthTier: c.strengthTier || "",
        pserTier: c.pserTier || "",
        redditTier: c.redditTier || "",
        redditRank: c.redditRank ?? null,
        role: c.role || "",
        priorityNote: c.priorityNote || "",
        curLv,
        curClass,
        endLevel: w.endLevel,
        remainingCount: nx.length,
        levelsToAction,
        firstStepKey,
        firstActionLabel,
        immediate,
        nextStop,
        followingStop,
        nextExam,
        nextSwitch,
        nextSkip,
        nextOptionalSwitch,
        optionalSwitchesBeforeStop,
        nextTrain,
        allTrains,
      };
    });
  }

  function summarizeOptionHighlights(optObj, weights, stats = U.DEFAULT_STATS) {
    if (!optObj || !Array.isArray(optObj.options)) return null;
    const okOpts = optObj.options.filter(x => x && x.ok && x.toT && Array.isArray(x.toT.g));
    if (!okOpts.length) return null;
    const wt = Array.isArray(weights) && weights.length === stats.length ? weights : [1, 5, 1, 5, 3, 2, 1, 1, 1];
    // 取除 HP(0) 外权重最高的两项核心属性（例如物理角色为 力+速，法师为 魔+速）
    const nonHpOrder = [1, 2, 3, 4, 5, 6, 7, 8].sort((a, b) => (wt[b] - wt[a]) || (a - b));
    const idxA = nonHpOrder[0];
    const idxB = nonHpOrder[1];

    const reqList = Array.isArray(optObj.required) ? optObj.required : [];
    const baseLabel = optObj.baselineLabel || (reqList.length ? `仅考必考（${reqList.join("+")}）基准` : "不考新职业（基准）");

    const cands = [
      {
        cls: baseLabel,
        baseCls: null,
        isBaseline: true,
        floorOnly: false,
        lv: null,
        g: Array(stats.length).fill(0),
        pts: 0,
        total: 0,
        gold: 0,
        ranks: 0,
        floor: [],
        ruleBlocked: false,
        levelDiff: 0,
        endA: null,
        endB: null,
        seeds: null,
        extraSeeds: [],
      },
      ...okOpts.map(x => ({
        cls: x.floorOnly ? `${x.cls}（仅吃转职保底）` : x.cls,
        baseCls: x.cls,
        isBaseline: false,
        floorOnly: !!x.floorOnly,
        lv: x.lv,
        g: x.toT.g,
        pts: U.psum(x.toT.g),
        total: x.toT.total,
        gold: x.toT.gold,
        ranks: x.ranks || 0,
        floor: x.floor || [],
        ruleBlocked: !!x.ruleBlocked,
        levelDiff: x.toT.levelDiff != null
          ? x.toT.levelDiff
          : ((x.toT.endA != null && x.toT.endB != null) ? x.toT.endA - x.toT.endB : 0),
        endA: x.toT.endA ?? null,
        endB: x.toT.endB ?? null,
        seeds: x.toT.seeds ?? null,
        extraSeeds: Array.isArray(x.toT.extraSeeds) ? x.toT.extraSeeds : [],
      })),
    ];

    const pairVal = x => (x.g[idxA] || 0) + (x.g[idxB] || 0);
    const byPair = [...cands].sort(
      (a, b) => (pairVal(b) - pairVal(a))
        || (Number(a.ruleBlocked) - Number(b.ruleBlocked))
        || (b.total - a.total)
        || (a.gold - b.gold)
    );
    const byA = [...cands].sort(
      (a, b) => ((b.g[idxA] || 0) - (a.g[idxA] || 0))
        || (pairVal(b) - pairVal(a))
        || (b.total - a.total)
        || (a.gold - b.gold)
    );
    const byB = [...cands].sort(
      (a, b) => ((b.g[idxB] || 0) - (a.g[idxB] || 0))
        || (pairVal(b) - pairVal(a))
        || (b.total - a.total)
        || (a.gold - b.gold)
    );
    const byW = [...cands].sort(
      (a, b) => (b.total - a.total)
        || (b.pts - a.pts)
        || (a.gold - b.gold)
    );

    const bestPairScore = pairVal(byPair[0]);
    const pairTop = byPair.filter((x, i) => i < 4 || pairVal(x) === bestPairScore).slice(0, 5);
    return {
      idxA,
      idxB,
      statA: stats[idxA],
      statB: stats[idxB],
      pairBest: bestPairScore,
      pairTop,
      statATop: byA.slice(0, 2),
      statBTop: byB.slice(0, 2),
      weightedTop: byW.slice(0, 2),
    };
  }

  function diffOptionGains(optGains, baseGains, stats = U.DEFAULT_STATS) {
    const a = U.statVec(optGains || [], stats);
    const b = U.statVec(baseGains || [], stats);
    const diffVec = a.map((v, i) => v - b[i]);
    const diffItems = [];
    for (let i = 0; i < stats.length; i++) {
      if (diffVec[i] !== 0) diffItems.push({ stat: stats[i], delta: diffVec[i] });
    }
    const text = diffItems.length
      ? diffItems.map(x => `${x.stat}${x.delta > 0 ? "+" : ""}${x.delta}`).join(" ")
      : "与预选相同";
    return { diffVec, diffItems, text };
  }

  function passableExamChoices(s, ownedBefore) {
    const ownedSet = new Set(ownedBefore || []);
    const list = (s && s.routes && Array.isArray(s.routes.exams)) ? s.routes.exams : [];
    const seen = new Set();
    const out = [];
    for (const e of list) {
      if (!e || !e.cls || e.pass === false || ownedSet.has(e.cls) || seen.has(e.cls)) continue;
      seen.add(e.cls);
      out.push({
        cls: e.cls,
        tier: e.tier || "",
        pct: e.pct ?? null,
        curPct: e.curPct ?? null,
        train: Array.isArray(e.train) ? e.train : [],
        pass: e.pass !== false,
      });
    }
    if (s && s.exam && s.cls && !ownedSet.has(s.cls) && !seen.has(s.cls)) {
      out.unshift({
        cls: s.cls,
        tier: "",
        pct: s.pct ?? null,
        curPct: s.curPct ?? null,
        train: Array.isArray(s.train) ? s.train : [],
        pass: s.pct == null || s.roll < s.pct,
      });
    }
    return out;
  }

  function inferTrainRanks(examObj) {
    if (!examObj || typeof examObj !== "object") return 0;
    if (examObj.trainRanks != null && Number.isFinite(Number(examObj.trainRanks))) {
      return Math.max(0, Number(examObj.trainRanks));
    }
    const tr = Array.isArray(examObj.train) ? examObj.train : [];
    if (!tr.length) return 0;
    let total = 0;
    for (const s of tr) {
      const m = String(s || "").match(/[（(]\s*(\d+)\s*段\s*[）)]/);
      total += m ? Number(m[1]) : 1;
    }
    return total;
  }

  function _isCurPassExam(examObj, rollVal) {
    if (!examObj) return false;
    const rk = inferTrainRanks(examObj);
    if (examObj.curPct != null && rollVal != null) {
      return Number(examObj.curPct) > Number(rollVal);
    }
    return examObj.pass === true && rk === 0;
  }

  function findEarlyExamSlot(c, w, targetStepKey, cls) {
    if (!w || !Array.isArray(w.rows) || !cls) return null;
    let best = null;
    for (const row of w.rows) {
      if (row.s.key === targetStepKey) break;
      if (row.done || row.s.src !== "plan" || row.r.exam) continue;
      const ownedSet = new Set(row.ownedBefore || []);
      if (ownedSet.has(cls)) return null;
      const ex = (row.s.routes && row.s.routes.exams || []).find(e => e.cls === cls && e.pass !== false);
      if (!ex) continue;
      const trainRanks = inferTrainRanks(ex);
      const curPass = _isCurPassExam(ex, row.s.roll);
      const cand = {
        key: row.s.key,
        lv: row.frm,
        score: row.r.score ?? 0,
        cnt: row.r.cnt ?? 0,
        roll: row.s.roll,
        pct: ex.pct ?? null,
        curPct: ex.curPct ?? null,
        train: Array.isArray(ex.train) ? ex.train : [],
        trainRanks,
        curPass,
        cls,
      };
      if (
        !best ||
        cand.score < best.score ||
        (cand.score === best.score && cand.cnt < best.cnt) ||
        (cand.score === best.score && cand.cnt === best.cnt && Number(cand.curPass) > Number(best.curPass)) ||
        (cand.score === best.score && cand.cnt === best.cnt && cand.curPass === best.curPass && cand.trainRanks < best.trainRanks)
      ) {
        best = cand;
      }
    }
    return best;
  }

  function collectEarlyExamShortcuts(c, w, s, baseG, ownedBefore, stats = U.DEFAULT_STATS) {
    if (!c || !w || !s || !baseG || s.src === "record") return [];
    const ownedNow = new Set(ownedBefore || []);
    const seen = new Set();
    const out = [];
    for (const g of (s.opts || [])) {
      const dScore = (g.score ?? 0) - (baseG.score ?? 0);
      const dCnt = (g.cnt ?? 0) - (baseG.cnt ?? 0);
      if (!(dScore > 0 || (dScore === 0 && dCnt > 0))) continue;
      const need = (g.classes || []).filter((x, i) => !isClassOwnedAtStep(x, i, g, ownedNow));
      if (!need.length) continue;
      const df = diffOptionGains(g.gains, baseG.gains, stats);
      for (const nc of need) {
        if (seen.has(nc)) continue;
        seen.add(nc);
        const slot = findEarlyExamSlot(c, w, s.key, nc);
        if (!slot) continue;
        out.push({
          cls: nc,
          slot,
          dScore,
          dCnt,
          trainRanks: slot.trainRanks ?? inferTrainRanks(slot),
          curPass: Boolean(slot.curPass),
          diffText: df.text,
          gains: g.gains || [],
          score: g.score ?? 0,
          cnt: g.cnt ?? 0,
        });
      }
    }
    out.sort((a, b) =>
      (b.dScore - a.dScore) ||
      (b.dCnt - a.dCnt) ||
      (Number(b.curPass) - Number(a.curPass)) ||
      (a.trainRanks - b.trainRanks) ||
      (a.slot.score - b.slot.score) ||
      ((b.slot.curPct ?? -1) - (a.slot.curPct ?? -1))
    );
    return out;
  }

  const DEFAULT_PERMIT_GOLD = { "初级": 300, "中级": 500, "上级": 3000, "最上级": 5000 };
  const PASS_TIER_ORDER = ["初级", "中级", "上级", "最上级"];
  const PASS_LABELS = {
    "初级": "初级考试券",
    "中级": "中级考试券",
    "上级": "上级考试券",
    "最上级": "最上级考试券",
  };
  const FALLBACK_CLASS_TIER = {
    "斗士": "初级", "士兵": "初级", "猎兵": "初级", "诅咒师": "初级", "飞鸵兵": "初级",
    "剑客": "中级", "弓箭手": "中级", "恶棍": "中级", "重装步兵": "中级", "土匪": "中级",
    "斗拳手": "中级", "轻骑兵": "中级", "战车兵": "中级", "骑甲鸵兵": "中级", "天翼兵": "中级",
    "萨满巫师": "中级", "牧师": "中级",
    "侍道": "上级", "勇士": "上级", "狙击手": "上级", "巨型重甲兵": "上级", "卫士": "上级",
    "游侠": "上级", "锻造师": "上级", "先知": "上级", "主教": "上级", "游唱诗人": "上级",
    "荣光骑士": "上级", "森林骑士": "上级", "铁甲骑兵": "上级", "驭龙兵": "上级", "舞者": "上级",
  };

  function resolvePassTier(cls, classTierMap, fallbackTier) {
    if (!cls || cls === "跳过") return "初级";
    const fromMap = classTierMap && classTierMap[cls];
    if (fromMap && PASS_LABELS[fromMap]) return fromMap;
    if (fallbackTier && PASS_LABELS[fallbackTier]) return fallbackTier;
    return FALLBACK_CLASS_TIER[cls] || "中级";
  }

  function _finalizeExamPassSummary(entries, reservedAdv, permitGold, inventory) {
    const pg = { ...DEFAULT_PERMIT_GOLD, ...(permitGold || {}) };
    entries.sort((a, b) =>
      (a.lv - b.lv) ||
      (tierOrderOf(a.pTier) - tierOrderOf(b.pTier)) ||
      (Number(a.isSkip) - Number(b.isSkip)) ||
      (PASS_TIER_ORDER.indexOf(a.passTier) - PASS_TIER_ORDER.indexOf(b.passTier)) ||
      String(a.name).localeCompare(String(b.name), "zh-Hans-CN")
    );
    const hasInventory = !!(inventory && typeof inventory === "object" && Object.keys(inventory).length > 0);
    const inv = {};
    for (const t of PASS_TIER_ORDER) inv[t] = hasInventory ? Math.max(0, Number(inventory[t]) || 0) : 0;

    const byTier = {};
    for (const t of PASS_TIER_ORDER) {
      byTier[t] = {
        tier: t, label: PASS_LABELS[t], unitGold: pg[t] || 500,
        total: 0, remaining: 0, done: 0, reserved: 0, gold: 0, remainingGold: 0,
        owned: inv[t], shortage: 0, shortageWithReserved: 0, surplus: 0, buyGold: 0, buyGoldWithReserved: 0,
      };
    }
    const byCharMap = new Map();
    let total = 0, remaining = 0, done = 0, totalGold = 0, remainingGold = 0;
    for (const e of entries) {
      total += 1;
      totalGold += e.gold;
      if (e.done) {
        done += 1;
      } else {
        remaining += 1;
        remainingGold += e.gold;
      }
      const tb = byTier[e.passTier] || (byTier[e.passTier] = {
        tier: e.passTier, label: e.passLabel, unitGold: e.gold,
        total: 0, remaining: 0, done: 0, reserved: 0, gold: 0, remainingGold: 0,
        owned: 0, shortage: 0, shortageWithReserved: 0, surplus: 0, buyGold: 0, buyGoldWithReserved: 0,
      });
      tb.total += 1;
      tb.gold += e.gold;
      if (e.done) tb.done += 1;
      else {
        tb.remaining += 1;
        tb.remainingGold += e.gold;
      }
      if (!byCharMap.has(e.name)) {
        byCharMap.set(e.name, { name: e.name, char: e.char, pTier: e.pTier, total: 0, remaining: 0, gold: 0, items: [] });
      }
      const cb = byCharMap.get(e.name);
      cb.total += 1;
      if (!e.done) cb.remaining += 1;
      cb.gold += e.gold;
      cb.items.push(e);
    }
    const resList = reservedAdv || [];
    if (byTier["上级"]) byTier["上级"].reserved = resList.length;

    let ownedTotal = 0, totalShortage = 0, totalShortageWithReserved = 0, totalBuyGold = 0, totalBuyGoldWithReserved = 0;
    for (const t of PASS_TIER_ORDER) {
      const tb = byTier[t];
      if (!tb) continue;
      if (hasInventory) {
        ownedTotal += tb.owned;
        tb.shortage = Math.max(0, tb.total - tb.owned);
        tb.shortageWithReserved = Math.max(0, tb.total + tb.reserved - tb.owned);
        tb.surplus = Math.max(0, tb.owned - (tb.total + tb.reserved));
        tb.buyGold = tb.shortage * tb.unitGold;
        tb.buyGoldWithReserved = tb.shortageWithReserved * tb.unitGold;
        totalShortage += tb.shortage;
        totalShortageWithReserved += tb.shortageWithReserved;
        totalBuyGold += tb.buyGold;
        totalBuyGoldWithReserved += tb.buyGoldWithReserved;
      }
    }

    const byChar = [...byCharMap.values()].sort((a, b) =>
      (tierOrderOf(a.pTier) - tierOrderOf(b.pTier)) ||
      (a.items[0].lv - b.items[0].lv) ||
      String(a.name).localeCompare(String(b.name), "zh-Hans-CN")
    );
    return {
      total,
      remaining,
      done,
      totalGold,
      remainingGold,
      hasInventory,
      inventory: hasInventory ? inv : null,
      ownedTotal,
      totalShortage,
      totalShortageWithReserved,
      totalBuyGold,
      totalBuyGoldWithReserved,
      byTier,
      tierList: PASS_TIER_ORDER.map(t => byTier[t]).filter(x => x && (x.total > 0 || x.reserved > 0 || (hasInventory && x.owned > 0))),
      byChar,
      entries,
      reservedAdv: resList,
    };
  }

  /**
   * 统计「到目标级」官方规划中总体需要的考试券数量、类型、归属角色与触发等级（多少级后）。
   * 固定以规划路线本身的考试步骤（s.exam / s.cls）为准，避免旧快照本地存储里的手动试改选择意外扣减规划需求。
   */
  function summarizeExamPasses(chars, prog, infoMap, opts) {
    const o = opts || {};
    const classTierMap = o.classTierMap || {};
    const pg = { ...DEFAULT_PERMIT_GOLD, ...(o.permitGold || {}) };
    const doWalk = typeof o.walkFn === "function" ? o.walkFn : (c => walk(c, prog, infoMap));
    const entries = [];
    const reservedAdv = [];
    for (const c of chars || []) {
      const w = doWalk(c);
      let planLv = c.steps && c.steps.length ? (c.steps[0].frm ?? c.planFrom) : c.level;
      const planOwned = new Set(c.owned || []);
      for (let i = 0; i < (c.steps || []).length; i++) {
        const s = c.steps[i];
        const row = w.rows[i];
        const curLv = planLv;
        if (!s.exam) planLv++;
        if (s.src !== "plan" || !s.exam) continue;
        const cls = s.cls || "";
        const isSkip = !cls;
        const routeEx = cls && s.routes && Array.isArray(s.routes.exams)
          ? s.routes.exams.find(e => e.cls === cls)
          : null;
        const passTier = isSkip ? "初级" : resolvePassTier(cls, classTierMap, routeEx && routeEx.tier);
        const gold = pg[passTier] || (isSkip ? 300 : 500);
        const seedBest = examSeedOpportunityCost(s, [...planOwned]);
        entries.push({
          name: c.name,
          char: c,
          pTier: c.tier || "P1",
          lv: curLv,
          cls,
          isSkip,
          passTier,
          passLabel: PASS_LABELS[passTier] || `${passTier}考试券`,
          gold,
          done: !!(row && row.done),
          roll: s.roll ?? null,
          pct: s.pct ?? (routeEx ? (routeEx.pct ?? null) : null),
          stepKey: s.key,
          seedBest,
        });
        if (cls) planOwned.add(cls);
      }
      if (c.stopAdv && c.stopAdv.lv != null) {
        reservedAdv.push({
          name: c.name,
          char: c,
          pTier: c.tier || "P1",
          lv: c.stopAdv.lv,
          reason: c.stopAdv.reason || "留作上级职业转职",
        });
      }
    }
    return _finalizeExamPassSummary(entries, reservedAdv, pg, o.inventory);
  }

  /**
   * 统计「到 Lv45」最优路线中总体需要的考试券数量、类型、归属角色与触发等级（含上级考试券）。
   */
  function summarizeL45ExamPasses(chars, opts) {
    const o = opts || {};
    const classTierMap = o.classTierMap || {};
    const pg = { ...DEFAULT_PERMIT_GOLD, ...(o.permitGold || {}) };
    const entries = [];
    for (const c of chars || []) {
      const L = c && c.l45;
      if (!L || !Array.isArray(L.steps)) continue;
      for (const st of L.steps) {
        if (!st || !st.exam) continue;
        const isSkip = st.exam === "跳过";
        const cls = isSkip ? "" : st.exam;
        const passTier = isSkip ? "初级" : resolvePassTier(cls, classTierMap, null);
        const gold = pg[passTier] || (isSkip ? 300 : 500);
        entries.push({
          name: c.name,
          char: c,
          pTier: c.tier || "P1",
          lv: st.lv,
          cls,
          isSkip,
          passTier,
          passLabel: PASS_LABELS[passTier] || `${passTier}考试券`,
          gold,
          done: false,
          roll: null,
          pct: null,
        });
      }
    }
    return _finalizeExamPassSummary(entries, [], pg, o.inventory);
  }

  const IMMEDIATE_ACTION_KINDS = new Set(["exam", "skip", "switch", "missing"]);

  /**
   * 判断角色在当前等级是否需要立刻停下操作（先考试 / 先跳过 / 先转职 / 缺职业）。
   */
  function isImmediateActionRow(row) {
    return !!(row && row.immediate && IMMEDIATE_ACTION_KINDS.has(row.immediate.kind));
  }

  /**
   * 将全员下一步汇总按「当前等级需立刻操作」与「当前等级可直接升级」拆分为两个严格互斥的列表，
   * 保留原有排序（主角优先 → P 级 → 强度 → 名字）并保证同一角色绝不同时出现在两个表中。
   */
  function partitionNextActions(summaryRows) {
    const immediate = [];
    const direct = [];
    const seen = new Set();
    for (const r of summaryRows || []) {
      if (!r || !r.name || seen.has(r.name)) continue;
      seen.add(r.name);
      if (isImmediateActionRow(r)) immediate.push(r);
      else direct.push(r);
    }
    return { immediate, direct };
  }

  /**
   * 按「距离下一次需要行动还差多少个等级（升序，越近越靠前）」→「当前等级（升序，等级越低越靠前）」
   * 对全员下一步汇总统一排序（纯函数、不修改入参、按角色名去重）。
   *  - 距离下次行动：0（立刻要考试/转职/跳过/缺职业）< 1 级后 < 2 级后 < ... < 全程直升无需停下 < 全部完成
   *  - 距离与当前等级都相同时，按 主角优先 → P 级（P0→P1→P2）→ 强度 → 角色名 稳定决胜。
   */
  function sortNextActionsByUrgency(summaryRows, currentLord) {
    const uniq = [];
    const seen = new Set();
    for (const r of summaryRows || []) {
      if (!r || !r.name || seen.has(r.name)) continue;
      seen.add(r.name);
      uniq.push(r);
    }
    const urgencyOf = r => {
      if (r.levelsToAction != null && Number.isFinite(Number(r.levelsToAction))) {
        return Number(r.levelsToAction);
      }
      if (r.nextStop && r.nextStop.stepsAway != null && Number.isFinite(Number(r.nextStop.stepsAway))) {
        return Number(r.nextStop.stepsAway);
      }
      return Infinity;
    };
    const doneRankOf = r => {
      const done = (r.immediate && r.immediate.kind === "done") || r.remainingCount === 0;
      return done ? 1 : 0;
    };
    const lvOf = r => (r.curLv != null && Number.isFinite(Number(r.curLv)) ? Number(r.curLv) : Infinity);
    const lordRankOf = r => {
      const isLord = Boolean((r.char && r.char.isLord) || (currentLord && r.name === currentLord));
      return isLord ? 0 : 1;
    };
    return uniq.sort((a, b) => {
      const ua = urgencyOf(a), ub = urgencyOf(b);
      if (ua !== ub) return ua - ub;
      if (!Number.isFinite(ua)) {
        const da = doneRankOf(a), db = doneRankOf(b);
        if (da !== db) return da - db;
      }
      const la = lvOf(a), lb = lvOf(b);
      if (la !== lb) return la - lb;
      const dl = lordRankOf(a) - lordRankOf(b);
      if (dl !== 0) return dl;
      const dp = tierOrderOf(a.tier) - tierOrderOf(b.tier);
      if (dp !== 0) return dp;
      const ds = strengthOrderOf(a.strengthTier) - strengthOrderOf(b.strengthTier);
      if (ds !== 0) return ds;
      return String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
    });
  }

  function charSnapshotSig(c) {
    if (!c) return "";
    const firstPlan = (c.steps || []).find(s => s && s.src === "plan");
    return `${c.level ?? ""}|${c.curClass || ""}|${(c.owned || []).join(",")}|${firstPlan ? (firstPlan.roll ?? "") : ""}`;
  }

  /**
   * 清理跨快照或旧版浏览器本地存储残留的错位步骤覆盖：
   *  - 若 savedShotKey 与 currentShotKey 不同（快照已更新，步骤序号 1,2,... 已整体偏移），清空旧快照的逐级覆盖（prog）。
   *  - 若某角色服务端快照签名 charSnapshotSig 发生变化（如单角色实机推进到新等级/职业），自动清理该角色旧的 info 与 prog，防止浏览器残留旧等级覆盖新快照。
   *  - 若 savedShotKey 缺失（历史遗留本地存储）且某角色干净规划无缺职业，但旧 prog[key].choice 覆盖导致出现 missing（如杨界第 7 步），
   *    自动剥离该角色失效的 choice 覆盖，防止跨快照残留误报「前面没有考到它」。
   *  - 纯函数，不修改输入对象。
   */
  function sanitizeStaleProg(chars, prog, infoMap, savedShotKey, currentShotKey, savedCharSigs) {
    const src = prog && typeof prog === "object" ? prog : {};
    const srcInfo = infoMap && typeof infoMap === "object" ? infoMap : {};
    const charSigs = {};
    for (const c of chars || []) {
      charSigs[U.slug(c)] = charSnapshotSig(c);
    }
    const keys = Object.keys(src);
    const nextInfo = {};
    for (const k of Object.keys(srcInfo)) nextInfo[k] = { ...srcInfo[k] };
    let infoChanged = false;

    if (savedShotKey && currentShotKey && savedShotKey !== currentShotKey) {
      return { prog: {}, info: {}, charSigs, prunedKeys: keys, changed: keys.length > 0 || Object.keys(srcInfo).length > 0 };
    }

    const next = {};
    for (const k of keys) next[k] = { ...src[k] };
    const prunedKeys = [];

    // 单角色快照推进校验（同 shotKey 下单人更新等级/职业/种子偏移）
    const prevSigs = savedCharSigs && typeof savedCharSigs === "object" ? savedCharSigs : null;
    for (const c of chars || []) {
      const sl = U.slug(c);
      const sigChanged = Boolean(prevSigs && prevSigs[sl] && prevSigs[sl] !== charSigs[sl]);
      // 兼容首次升级无 savedCharSigs 时：若旧 exam 步骤的 done:true 落到了新快照的非 exam 升级步上，说明该角色步骤已偏移
      const shiftedLegacyExam = !prevSigs && Boolean(savedShotKey) && (c.steps || []).some(s => {
        if (!s || s.src !== "plan" || s.exam) return false;
        const k = U.keyOf(c, s);
        return next[k] && next[k].done === true;
      });
      if (sigChanged || shiftedLegacyExam) {
        if (nextInfo[sl]) {
          delete nextInfo[sl];
          infoChanged = true;
        }
        for (const s of c.steps || []) {
          const k = U.keyOf(c, s);
          if (next[k]) {
            delete next[k];
            prunedKeys.push(k);
          }
        }
      }
    }

    if (!savedShotKey) {
      for (const c of chars || []) {
        const wCur = walk(c, next, nextInfo);
        const curHasMissing = wCur.rows.some(r => !r.done && r.missing);
        if (!curHasMissing) continue;
        const wClean = walk(c, {}, nextInfo);
        const cleanHasMissing = wClean.rows.some(r => !r.done && r.missing);
        if (cleanHasMissing) continue;
        for (const s of c.steps || []) {
          const k = U.keyOf(c, s);
          if (next[k] && next[k].choice !== undefined) {
            delete next[k].choice;
            if (!Object.keys(next[k]).length) delete next[k];
            prunedKeys.push(k);
          }
        }
      }
    }
    return { prog: next, info: nextInfo, charSigs, prunedKeys, changed: prunedKeys.length > 0 || infoChanged };
  }

  /**
   * 将转职保底文案列表（如 ["力 8→10", "魔防 9→10"] 或 ["魔防+1"]）解析为 9 维属性增量数组。
   */
  function parseFloorVec(floorList, stats = U.DEFAULT_STATS) {
    const v = Array(stats.length).fill(0);
    for (const raw of floorList || []) {
      const txt = String(raw || "").trim();
      if (!txt) continue;
      let m = txt.match(/^(HP|魔防|力|魔|速|技|防|幸|魅)\s*(\d+)\s*(?:→|->)\s*(\d+)/);
      if (m) {
        const idx = stats.indexOf(m[1]);
        const d = Number(m[3]) - Number(m[2]);
        if (idx >= 0 && d > 0) v[idx] += d;
        continue;
      }
      m = txt.match(/^(HP|魔防|力|魔|速|技|防|幸|魅)\s*\+\s*(\d+)/);
      if (m) {
        const idx = stats.indexOf(m[1]);
        const d = Number(m[2]);
        if (idx >= 0 && d > 0) v[idx] += d;
      }
    }
    return v;
  }

  const CLASS_TIER_ORDER = {
    "神将": 6,
    "最上级": 5,
    "上级": 4,
    "中级": 3,
    "初级": 2,
    "基础": 1,
  };

  /**
   * 按职业阶级从高到低排序（神将 > 最上级 > 上级 > 中级 > 初级 > 基础），同级保持原顺序。
   */
  function sortClassesByTier(classes, classTierMap = null) {
    const arr = Array.isArray(classes) ? [...classes] : [];
    if (!classTierMap || arr.length <= 1) return arr;
    return arr
      .map((name, idx) => ({
        name,
        idx,
        rank: CLASS_TIER_ORDER[classTierMap[name]] || 0,
      }))
      .sort((a, b) => (b.rank - a.rank) || (a.idx - b.idx))
      .map(x => x.name);
  }

  /**
   * 对未考职业按「阶级降序 → 当前不练即过(curPass) → 本步可过(pass) → 所需训练段数升序 → curPct降序 → pct降序」排序。
   * 保证同阶级同成长时，0 训必过职业（如骑甲鸵兵）永远排在高训练职业（如斗拳手）之前。
   */
  function sortUnownedByReachability(classes, routeExams = [], rollVal = null, classTierMap = null) {
    const arr = Array.isArray(classes) ? [...classes] : [];
    if (arr.length <= 1) return arr;
    const examByCls = new Map();
    for (const e of (routeExams || [])) {
      if (e && e.cls && !examByCls.has(e.cls)) examByCls.set(e.cls, e);
    }
    return arr
      .map((name, idx) => {
        const e = examByCls.get(name) || null;
        const tierName = (e && e.tier) || (classTierMap && classTierMap[name]) || "";
        const rank = CLASS_TIER_ORDER[tierName] || 0;
        const known = e != null ? 1 : 0;
        const trainRanks = e ? inferTrainRanks(e) : 999;
        const curPass = e ? (_isCurPassExam(e, rollVal) ? 1 : 0) : 0;
        const canPass = e && e.pass === true ? 1 : 0;
        const curPct = e && e.curPct != null ? Number(e.curPct) : -1;
        const pct = e && e.pct != null ? Number(e.pct) : -1;
        return { name, idx, rank, known, curPass, canPass, trainRanks, curPct, pct };
      })
      .sort((a, b) =>
        (b.rank - a.rank) ||
        (b.curPass - a.curPass) ||
        (b.canPass - a.canPass) ||
        (b.known - a.known) ||
        (a.trainRanks - b.trainRanks) ||
        (b.curPct - a.curPct) ||
        (b.pct - a.pct) ||
        (a.idx - b.idx)
      )
      .map(x => x.name);
  }

  /**
   * 格式化同分职业组标签（杜绝静默 [0] 截断）：
   *  - ≤ maxShow（默认 3）职：全部并列展示（"A / B / C"）
   *  - > maxShow 职：展示前 maxShow 职并明确标出总数（"A / B / C 等N职"），full 保留完整列表供 title 悬停
   */
  function formatClassGroupLabel(classes, maxShow = 3, sep = " / ") {
    const list = [];
    const seen = new Set();
    for (const raw of (classes || [])) {
      const s = String(raw || "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      list.push(s);
    }
    const total = list.length;
    if (!total) return { short: "", full: "", hiddenCount: 0, total: 0 };
    const full = list.join(sep);
    if (total <= maxShow) {
      return { short: full, full, hiddenCount: 0, total };
    }
    return {
      short: `${list.slice(0, maxShow).join(sep)} 等${total}职`,
      full,
      hiddenCount: total - maxShow,
      total,
    };
  }

  /**
   * 当本步当前选项的 9 维加点未能「全包」其他所有职业选项时，提取权重 ≥ minWeight（默认 4）的属性取舍：
   *  - 若当前选项对其他所有选项在全部 9 维上均 ≥（全包），返回 dominatesAll=true、空取舍列表；
   *  - 否则，对所有未被当前选项全包的备选职业组，按「已有」与「未考」分组提取权重 ≥ minWeight 的
   *    gainHigh（换去该职业可多拿的高权属性）与 loseHigh（换去该职业会少拿的高权属性）；
   *  - 仅保留至少能多拿 1 项权重 ≥ minWeight 属性的取舍（若某备选仅在权重 < 4 属性上更高则不列），
   *    并在各组内做相同取舍合并与高权维度 Pareto 精简；若「未考」的高权取舍已被「已有」同档或更优覆盖则去重。
   */
  function analyzeStepHighWeightTradeoffs(
    curVec,
    altRows,
    effWeights,
    stats = U.DEFAULT_STATS,
    minWeight = 4
  ) {
    const empty = {
      dominatesAll: true,
      minWeight,
      highWeightStats: [],
      owned: [],
      unowned: [],
      all: [],
      hasTradeoff: false,
    };
    if (!Array.isArray(curVec) || !curVec.length || !Array.isArray(altRows) || !altRows.length) {
      return empty;
    }
    const n = stats.length;
    const wt = Array.isArray(effWeights) ? effWeights : Array(n).fill(0);
    const hwIndices = [];
    for (let i = 0; i < n; i++) {
      if ((Number(wt[i]) || 0) >= minWeight) hwIndices.push(i);
    }
    const highWeightStats = hwIndices.map(i => stats[i]);
    const others = altRows.filter(r => r && !r.isCurrent && Array.isArray(r.vec));
    if (!others.length) {
      return { ...empty, highWeightStats };
    }

    const vecDominates = (a, b) => {
      for (let i = 0; i < n; i++) {
        if ((Number(a[i]) || 0) < (Number(b[i]) || 0)) return false;
      }
      return true;
    };

    const nonDom = others.filter(alt => !vecDominates(curVec, alt.vec));
    if (!nonDom.length) {
      return { ...empty, highWeightStats };
    }

    const collectBucket = kind => {
      const bySig = new Map();
      for (const alt of nonDom) {
        if (alt.kind !== kind) continue;
        const gainHigh = [];
        const loseHigh = [];
        for (const i of hwIndices) {
          const d = (Number(alt.vec[i]) || 0) - (Number(curVec[i]) || 0);
          if (d > 0) gainHigh.push(stats[i]);
          else if (d < 0) loseHigh.push(stats[i]);
        }
        if (!gainHigh.length) continue;
        const sig = `${gainHigh.join(",")}|${loseHigh.join(",")}`;
        const prev = bySig.get(sig);
        const clsList = Array.isArray(alt.classes) ? alt.classes : [];
        if (!prev) {
          bySig.set(sig, {
            kind,
            sig,
            gainHigh,
            loseHigh,
            classes: [...clsList],
            dScore: alt.dScore ?? null,
            score: alt.score ?? null,
          });
        } else {
          for (const cn of clsList) {
            if (!prev.classes.includes(cn)) prev.classes.push(cn);
          }
          if (alt.dScore != null && (prev.dScore == null || alt.dScore > prev.dScore)) {
            prev.dScore = alt.dScore;
          }
          if (alt.score != null && (prev.score == null || alt.score > prev.score)) {
            prev.score = alt.score;
          }
        }
      }
      const list = [...bySig.values()];
      // 高权维度 Pareto 精简：若 A 在 gainHigh 上包含 B 且在 loseHigh 上被 B 包含（严格更优），则剔除 B
      const coversOnHigh = (a, b) =>
        b.gainHigh.every(x => a.gainHigh.includes(x)) &&
        a.loseHigh.every(x => b.loseHigh.includes(x));
      const pruned = list.filter(b => !list.some(a => a !== b && coversOnHigh(a, b) && a.sig !== b.sig));
      pruned.sort((a, b) =>
        (a.loseHigh.length - b.loseHigh.length) ||
        (b.gainHigh.length - a.gainHigh.length) ||
        ((b.dScore ?? -999) - (a.dScore ?? -999))
      );
      return pruned;
    };

    const ownedRaw = collectBucket("owned");
    const unownedAll = collectBucket("need");
    const coversOnHigh = (a, b) =>
      b.gainHigh.every(x => a.gainHigh.includes(x)) &&
      a.loseHigh.every(x => b.loseHigh.includes(x));
    const unownedRaw = unownedAll.filter(u => !ownedRaw.some(o => coversOnHigh(o, u)));

    const decorate = item => {
      const gainStr = item.gainHigh.map(x => `+${x}`).join("");
      const loseStr = item.loseHigh.length ? ` ${item.loseHigh.map(x => `−${x}`).join("")}` : "";
      const clsShort = item.classes.length <= 3
        ? item.classes.join("/")
        : `${item.classes.slice(0, 3).join("/")}等${item.classes.length}职`;
      return {
        ...item,
        diffText: `${gainStr}${loseStr}`,
        clsShort,
        clsAll: item.classes.join(" / "),
      };
    };

    const owned = ownedRaw.map(decorate);
    const unowned = unownedRaw.map(decorate);
    const all = [...owned, ...unowned];
    return {
      dominatesAll: false,
      minWeight,
      highWeightStats,
      owned,
      unowned,
      all,
      hasTradeoff: all.length > 0,
    };
  }

  /**
   * 提取本步所有未被当前选项 9 维支配的真实属性互换（含权重 < 4 的低权互换），确保页面不再把真实取舍折叠成「无」：
   *  - 仅保留至少有 1 项属性严格高于 curVec 的备选行（单纯相同或严格更差自动剔除）；
   *  - 按「已有 (owned)」与「未考 (need)」分组，同 9 维向量合并职业名（保留可达性优先顺序）；
   *  - 各组内执行 9 维 Pareto 精简（剔除被同组其他选项 9 维支配的严格劣项，如诺克裘拉 S8 天翼兵/轻骑兵被战车兵支配）；
   *  - 跨组去重：若某未考选项被任意已有选项 9 维支配（含完全同 9 维，如哥莱亚斯 S5 平民覆盖未考 6 职），则剔除该未考项；
   *  - 数学不变量：对任意升级步，hasAny === !allOthersSameOrWorse 恒成立。
   */
  function collectNonDominatedTradeoffs(curVec, altRows, stats = U.DEFAULT_STATS) {
    const empty = { owned: [], unowned: [], all: [], hasAny: false };
    if (!Array.isArray(curVec) || !curVec.length || !Array.isArray(altRows) || !altRows.length) {
      return empty;
    }
    const n = stats.length;
    const vecDominates = (a, b) => {
      for (let i = 0; i < n; i++) {
        if ((Number(a[i]) || 0) < (Number(b[i]) || 0)) return false;
      }
      return true;
    };

    const nonDom = altRows.filter(
      r => r && !r.isCurrent && Array.isArray(r.vec) && !vecDominates(curVec, r.vec)
    );
    if (!nonDom.length) return empty;

    const buildBucket = kind => {
      const bySig = new Map();
      for (const alt of nonDom) {
        if (alt.kind !== kind) continue;
        const v = alt.vec.slice(0, n).map(x => Number(x) || 0);
        const sig = v.join(",");
        const prev = bySig.get(sig);
        const clsList = Array.isArray(alt.classes) ? alt.classes : [];
        if (!prev) {
          const gainStats = [];
          const loseStats = [];
          for (let i = 0; i < n; i++) {
            const d = v[i] - (Number(curVec[i]) || 0);
            if (d > 0) gainStats.push(stats[i]);
            else if (d < 0) loseStats.push(stats[i]);
          }
          bySig.set(sig, {
            kind,
            sig,
            vec: v,
            gainStats,
            loseStats,
            classes: [...clsList],
            dScore: alt.dScore ?? null,
            dCnt: alt.dCnt ?? null,
            score: alt.score ?? null,
          });
        } else {
          for (const cn of clsList) {
            if (!prev.classes.includes(cn)) prev.classes.push(cn);
          }
          if (alt.dScore != null && (prev.dScore == null || alt.dScore > prev.dScore)) {
            prev.dScore = alt.dScore;
          }
          if (alt.dCnt != null && (prev.dCnt == null || alt.dCnt > prev.dCnt)) {
            prev.dCnt = alt.dCnt;
          }
          if (alt.score != null && (prev.score == null || alt.score > prev.score)) {
            prev.score = alt.score;
          }
        }
      }
      const list = [...bySig.values()];
      // 同组 9 维 Pareto 精简：若存在 a !== b 使 a.vec >= b.vec 全维成立，剔除严格被支配的 b
      const pruned = list.filter(
        b => !list.some(a => a !== b && a.sig !== b.sig && vecDominates(a.vec, b.vec))
      );
      pruned.sort((a, b) =>
        ((b.dScore ?? -999) - (a.dScore ?? -999)) ||
        ((b.dCnt ?? -999) - (a.dCnt ?? -999)) ||
        (b.gainStats.length - a.gainStats.length) ||
        (a.loseStats.length - b.loseStats.length)
      );
      return pruned;
    };

    const ownedRaw = buildBucket("owned");
    const unownedAll = buildBucket("need");
    const unownedRaw = unownedAll.filter(u => !ownedRaw.some(o => vecDominates(o.vec, u.vec)));

    const decorate = item => {
      const gainStr = item.gainStats.map(x => `+${x}`).join("");
      const loseStr = item.loseStats.length ? ` ${item.loseStats.map(x => `−${x}`).join("")}` : "";
      const lbl = formatClassGroupLabel(item.classes, 3, "/");
      return {
        ...item,
        diffText: `${gainStr}${loseStr}`,
        clsShort: lbl.short,
        clsAll: item.classes.join(" / "),
      };
    };

    const owned = ownedRaw.map(decorate);
    const unowned = unownedRaw.map(decorate);
    const all = [...owned, ...unowned];
    return {
      owned,
      unowned,
      all,
      hasAny: all.length > 0,
    };
  }


  /**
   * 构建 #plan 9 维属性逐级矩阵表格（类似 #past「每一级」表格）的纯数据结构：
   *  - baseRow：当前裸能力基线行（若无 hist.now.raw 则回退 c.stats）
   *  - stepRows：每步的主行 9 维增量、体格阈值加分、全职业成长分组（含相对当前选择的 9 维 diffVec）、
   *              拆分「已有」与「要先考试」为独立行且按职业阶级排序的 altRows、
   *              未全包其他选项时的权重≥4属性取舍（hwTradeoff）、
   *              考试/跳过乱数若升级的 9 维机会成本（opp），以及本步全部可考职业转职数据（passExams）
   *  - examSummary：剩余（未完成）所有考试与跳过节点的转职数据汇总
   *  - remain / endRow：剩余升级 9 维合计与终点预测能力
   */
  function buildStepMatrixData(c, w, optionsMap = null, stats = U.DEFAULT_STATS, classTierMap = null, reasonsMap = null) {
    const wt = c.weights || Array(stats.length).fill(0);
    const hasBare = Boolean(c.hist && c.hist.now && Array.isArray(c.hist.now.raw));
    const snapVec = hasBare ? [...c.hist.now.raw] : (Array.isArray(c.stats) ? [...c.stats] : null);

    // 累加快照之后（src === "plan"）已勾选完成且为升级的步骤，确保 baseRow 与 endRow 在勾选已完成时严格守恒（含动态力权重）
    const donePlanAdd = Array(stats.length).fill(0);
    let donePlanLevels = 0;
    let donePlanScore = 0;
    for (const row of w.rows || []) {
      if (row.done && row.s && row.s.src === "plan" && row.r && !row.r.exam) {
        const gVec = U.statVec(row.r.gains, stats);
        for (let i = 0; i < stats.length; i++) donePlanAdd[i] += gVec[i];
        donePlanScore += Number(row.r.score) || 0;
        donePlanLevels += 1;
      }
    }
    const baseVec = snapVec ? snapVec.map((v, i) => v + donePlanAdd[i]) : null;
    const snapScore = snapVec ? U.wsum(snapVec, wt) : null;
    const snapLv = c.level ?? null;
    const baseLv = snapLv != null ? snapLv + donePlanLevels : w.ci.level;
    const baseRow = {
      lv: baseLv,
      snapLv,
      ciLv: w.ci.level,
      donePlanLevels,
      cls: w.cur || c.curClass || "",
      vec: baseVec,
      pts: baseVec ? U.psum(baseVec) : null,
      score: snapScore != null ? snapScore + donePlanScore : null,
      isBare: hasBare,
    };

    const optEntry = (optionsMap && optionsMap[c.name]) || null;
    const stepFloorLookup = (s, clsName, lv) => {
      if (!clsName) return [];
      if (s && s.exam && s.cls === clsName && Array.isArray(s.floor)) {
        return s.floor;
      }
      if (s && s.promoFloorVsLevel && Array.isArray(s.promoFloorVsLevel.candidates)) {
        const cand = s.promoFloorVsLevel.candidates.find(x => x && x.cls === clsName);
        return (cand && Array.isArray(cand.floorStats)) ? cand.floorStats : [];
      }
      if (!optEntry || !Array.isArray(optEntry.options)) return [];
      const exactLv = lv != null ? optEntry.options.find(x => x && x.cls === clsName && x.lv === lv) : null;
      const hit = exactLv || optEntry.options.find(x => x && x.cls === clsName);
      return (hit && Array.isArray(hit.floor)) ? hit.floor : [];
    };

    const targetSet = new Set(c.targets || []);
    let str = c.str0 ?? null;
    const stepRows = [];
    const examSummary = [];
    const floorTotalVec = Array(stats.length).fill(0);

    for (const row of w.rows || []) {
      const s = row.s;
      const r = row.r;
      const isExam = Boolean(r && r.exam);
      const exCls = isExam ? (r.examCls || "") : "";
      const isOrigExam = Boolean(isExam && s.exam && s.cls === exCls);
      const customExamObj = isExam && exCls && !isOrigExam
        ? (((s.routes && s.routes.exams) || []).find(e => e.cls === exCls) || null)
        : null;
      const rateObj = isOrigExam ? s : customExamObj;

      const floorList = isExam && exCls ? stepFloorLookup(s, exCls, row.frm) : [];
      const floorVec = parseFloorVec(floorList, stats);
      const floorPts = U.psum(floorVec);
      const floorScore = U.wsum(floorVec, wt);
      if (isExam && !row.done && floorPts > 0) {
        for (let i = 0; i < stats.length; i++) floorTotalVec[i] += floorVec[i];
      }
      const vec = isExam ? floorVec : U.statVec(r.gains, stats);

      let buildBonus = 0;
      if (!isExam && s.src === "plan" && str != null) {
        buildBonus = 3 * (Math.floor((str + vec[1]) / 5) - Math.floor(str / 5));
        str += vec[1];
      } else if (isExam && s.src === "plan" && str != null && floorVec[1] > 0) {
        str += floorVec[1];
      }

      const ownedNow = new Set(row.ownedBefore || []);
      const isRecord = s.src === "record";
      const rollVal = s.roll ?? (s.routes && s.routes.roll != null ? s.routes.roll : null);
      const routeExams = (s.routes && s.routes.exams) || [];
      const stepOpts = row.effOpts || s.opts;
      const sEff = stepOpts !== s.opts ? { ...s, opts: stepOpts } : s;
      const groups = (stepOpts && stepOpts.length)
        ? stepOpts
        : (s.seenCls ? [{ classes: [s.seenCls], owned: [true], gains: s.gains || [], cnt: s.cnt || 0, score: s.score || 0 }] : []);
      const baseG = !isExam
        ? (groups.find(g => g.classes.includes(row.choice) || resultOf(sEff, row.choice) === g) || null)
        : null;
      const baseGVec = baseG ? U.statVec(baseG.gains, stats) : null;

      const altGroups = groups.map(g => {
        const haveRaw = isRecord
          ? []
          : g.classes.filter((x, i) => isClassOwnedAtStep(x, i, g, ownedNow));
        const needRaw = isRecord
          ? []
          : g.classes.filter((x, i) => !isClassOwnedAtStep(x, i, g, ownedNow));
        const have = sortClassesByTier(haveRaw, classTierMap);
        const need = sortUnownedByReachability(needRaw, routeExams, rollVal, classTierMap);
        const sortedAll = isRecord
          ? sortClassesByTier(g.classes, classTierMap)
          : [...have, ...need];
        // s.exam === true 时 s.cls 是尚未考到的考试目标职业，改为升级时不得优先选到未拥有的 s.cls
        const val = (!s.exam && have.includes(s.cls))
          ? s.cls
          : (have[0] || sortedAll[0] || g.classes[0]);
        const isCurrent = !isExam && (row.choice === val || (!row.missing && r.classes && resultOf(sEff, val) === r));
        const gVec = U.statVec(g.gains, stats);
        const diffVec = baseGVec ? gVec.map((v, i) => v - baseGVec[i]) : null;
        return {
          val,
          classes: sortedAll,
          have,
          need,
          isCurrent,
          vec: gVec,
          diffVec,
          gains: g.gains || [],
          cnt: g.cnt,
          score: g.score,
          dCnt: baseG ? g.cnt - baseG.cnt : null,
          dScore: baseG ? g.score - baseG.score : null,
        };
      });

      // 将「已有职业」与「要先考试职业」拆分为独立行，且各自内部职业已按阶级降序+可达性排序
      const ownedRows = [];
      const needRows = [];
      if (!isRecord) {
        for (const g of altGroups) {
          if (g.have.length > 0) {
            const valOwned = (!s.exam && g.have.includes(s.cls)) ? s.cls : g.have[0];
            const isCurOwned = !isExam && !row.missing && (g.have.includes(row.choice) || (r.classes && resultOf(sEff, valOwned) === r));
            ownedRows.push({
              kind: "owned",
              val: valOwned,
              classes: g.have,
              isCurrent: isCurOwned,
              vec: g.vec,
              diffVec: g.diffVec,
              gains: g.gains,
              cnt: g.cnt,
              score: g.score,
              dCnt: g.dCnt,
              dScore: g.dScore,
            });
          }
          if (g.need.length > 0) {
            const valNeed = g.need[0];
            const isCurNeed = !isExam && Boolean(row.missing) && g.need.includes(row.choice);
            needRows.push({
              kind: "need",
              val: valNeed,
              classes: g.need,
              isCurrent: isCurNeed,
              vec: g.vec,
              diffVec: g.diffVec,
              gains: g.gains,
              cnt: g.cnt,
              score: g.score,
              dCnt: g.dCnt,
              dScore: g.dScore,
            });
          }
        }
        ownedRows.sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt) || (Number(b.isCurrent) - Number(a.isCurrent)));
        needRows.sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt) || (Number(b.isCurrent) - Number(a.isCurrent)));
      }
      const altRows = [...ownedRows, ...needRows];

      const nonCurAlts = altGroups.filter(g => !g.isCurrent);
      const isStrictlyWorseOrSame = g => Boolean(g && Array.isArray(g.diffVec) && g.diffVec.every(v => v <= 0));
      const allOthersSameOrWorse = Boolean(!isRecord && !isExam && nonCurAlts.every(g => isStrictlyWorseOrSame(g)));
      const bestOtherOwned = isRecord ? null : (
        nonCurAlts
          .filter(g => g.have.length > 0 && !isStrictlyWorseOrSame(g))
          .sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt))[0] || null
      );
      const bestOtherUnowned = isRecord ? null : (
        nonCurAlts
          .filter(g => g.have.length === 0 && g.need.length > 0 && (g.dScore == null || g.dScore > 0 || (g.dScore === 0 && (g.dCnt || 0) > 0)))
          .sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt))[0] || null
      );

      const oppRaw = isRecord ? null : examSeedOpportunityCost(sEff, row.ownedBefore);
      const sortOppAll = clsArr => {
        const ownPart = sortClassesByTier((clsArr || []).filter(cn => ownedNow.has(cn)), classTierMap);
        const needPart = sortUnownedByReachability((clsArr || []).filter(cn => !ownedNow.has(cn)), routeExams, rollVal, classTierMap);
        return [...ownPart, ...needPart];
      };
      const opp = oppRaw ? {
        ...oppRaw,
        best: oppRaw.best ? { ...oppRaw.best, classes: sortClassesByTier(oppRaw.best.classes, classTierMap), vec: U.statVec(oppRaw.best.gains, stats) } : null,
        allBest: oppRaw.allBest ? { ...oppRaw.allBest, classes: sortOppAll(oppRaw.allBest.classes), vec: U.statVec(oppRaw.allBest.gains, stats) } : null,
      } : null;

      const passExams = passableExamChoices(s, row.ownedBefore)
        .map(e => ({
          ...e,
          trainRanks: inferTrainRanks(e),
          curPass: _isCurPassExam(e, rollVal),
          floor: stepFloorLookup(s, e.cls, row.frm),
        }))
        .sort((a, b) => {
          const ra = CLASS_TIER_ORDER[a.tier || (classTierMap && classTierMap[a.cls])] || 0;
          const rb = CLASS_TIER_ORDER[b.tier || (classTierMap && classTierMap[b.cls])] || 0;
          return (
            (rb - ra) ||
            (Number(b.curPass) - Number(a.curPass)) ||
            (a.trainRanks - b.trainRanks) ||
            ((b.curPct ?? -1) - (a.curPct ?? -1)) ||
            ((b.pct ?? -1) - (a.pct ?? -1))
          );
        });
      const passExamByName = new Map(passExams.map(e => [e.cls, e]));
      for (const nr of needRows) {
        const hit = nr.classes.map(cn => passExamByName.get(cn)).filter(Boolean);
        if (hit.length) {
          hit.sort((a, b) =>
            (Number(b.curPass) - Number(a.curPass)) ||
            (a.trainRanks - b.trainRanks) ||
            ((b.curPct ?? b.pct ?? -1) - (a.curPct ?? a.pct ?? -1)) ||
            ((b.pct ?? -1) - (a.pct ?? -1))
          );
          const best = hit[0];
          const hitClasses = hit.map(e => e.cls);
          nr.passInfo = {
            cls: best.cls,
            classes: hitClasses,
            label: formatClassGroupLabel(hitClasses, 3),
            pct: best.pct ?? null,
            curPct: best.curPct ?? null,
            train: Array.isArray(best.train) ? best.train : [],
            trainRanks: best.trainRanks ?? inferTrainRanks(best),
            curPass: Boolean(best.curPass),
            count: hit.length,
          };
        } else {
          nr.passInfo = null;
        }
      }

      const failTargets = routeExams
        .filter(e => e && e.pass === false && targetSet.has(e.cls) && !ownedNow.has(e.cls))
        .map(e => ({ ...e, floor: stepFloorLookup(s, e.cls, row.frm) }));

      const lowRoll = isLowExamRoll(rollVal);
      const dynStr = row.dynStr || (s.dynStrActive ? {
        weight: s.strWeight ?? (wt[1] ?? 5),
        baseWeight: wt[1] ?? 0,
        active: true,
        locked: true,
        note: s.dynStrNote || "",
      } : null);
      const effStepWeights = [...wt];
      if (dynStr && dynStr.active && dynStr.weight != null && effStepWeights.length > 1) {
        effStepWeights[1] = Number(dynStr.weight);
      }
      const hwTradeoff = (!isRecord && !isExam)
        ? analyzeStepHighWeightTradeoffs(vec, altRows, effStepWeights, stats, 4)
        : null;
      const nonDomTradeoffs = (!isRecord && !isExam)
        ? collectNonDominatedTradeoffs(vec, altRows, stats)
        : null;

      const examBenefit = (!isRecord && isExam && exCls)
        ? resolveExamBenefit(c, s, reasonsMap, optionsMap, exCls, row.frm)
        : null;

      const entry = {
        row,
        s,
        r,
        isRecord,
        isExam,
        exCls,
        isOrigExam,
        rateObj,
        rollVal,
        isLowExamRoll: lowRoll,
        dynStr,
        floorList,
        floorVec,
        floorPts,
        floorScore,
        vec,
        buildBonus,
        altGroups,
        altRows,
        ownedAltCount: ownedRows.length,
        needAltCount: needRows.length,
        allOthersSameOrWorse,
        bestOtherOwned,
        bestOtherUnowned,
        hwTradeoff,
        nonDomTradeoffs,
        opp,
        passExams,
        failTargets,
        examBenefit,
      };
      stepRows.push(entry);

      if (isExam && !row.done) {
        const trainArr = (isOrigExam && Array.isArray(s.train))
          ? s.train
          : (rateObj && Array.isArray(rateObj.train) ? rateObj.train : []);
        const pct = rateObj && rateObj.pct != null ? rateObj.pct : null;
        const curPct = rateObj && rateObj.curPct != null ? rateObj.curPct : null;
        const curPassesWithoutTrain = curPct != null && rollVal != null && curPct > rollVal;
        const needsTrainToPass = !isOrigExam && trainArr.length > 0 && pct != null && (curPct == null || !curPassesWithoutTrain);
        examSummary.push({
          key: s.key,
          lv: row.frm,
          kind: exCls ? "考试" : "跳过",
          cls: exCls,
          isOrigExam,
          tier: rateObj && rateObj.tier ? rateObj.tier : "",
          roll: rollVal,
          isLowExamRoll: lowRoll,
          pct,
          curPct,
          train: trainArr,
          trainOk: isOrigExam ? Boolean(s.trainOk) : needsTrainToPass,
          curPassesWithoutTrain,
          trainLv: isOrigExam ? s.trainLv : row.frm,
          minReqText: isOrigExam ? (s.minReqText || "") : "",
          renown: isOrigExam ? (s.renown ?? null) : null,
          floor: floorList,
          use: isOrigExam ? (s.use || null) : null,
          examBenefit,
          oppBest: opp && opp.best ? opp.best : null,
          oppAllBest: opp && opp.allBest ? opp.allBest : null,
        });
      }
    }

    const rm = remain(c, w, stats);
    const floorTotalPts = U.psum(floorTotalVec);
    const floorTotalScore = U.wsum(floorTotalVec, wt);
    const remainSum = {
      vec: rm.add,
      cnt: rm.cnt,
      score: rm.sc,
      statScore: rm.sc - rm.tg,
      tg: rm.tg,
      levels: rm.lv,
      avgPts: rm.lv ? Math.round((rm.cnt / rm.lv) * 10) / 10 : 0,
      floorVec: floorTotalVec,
      floorPts: floorTotalPts,
      floorScore: floorTotalScore,
    };
    const endVec = baseVec ? baseVec.map((v, i) => v + rm.add[i]) : null;
    const endRow = endVec ? {
      lv: w.endLevel,
      vec: endVec,
      pts: U.psum(endVec),
      score: baseRow.score != null ? (baseRow.score + remainSum.statScore) : U.wsum(endVec, wt),
      isBare: hasBare,
    } : null;
    const lowRollSummary = summarizeLowExamRolls(w.rows);

    return { baseRow, stepRows, examSummary, remain: remainSum, endRow, lowRollSummary };
  }

  const TIER_MIN_LEVEL = {
    "基础": 1,
    "初级": 10,
    "中级": 20,
    "上级": 35,
    "最上级": 45,
    "神将": 99,
  };
  const GROWTH_STAT_KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"];

  /**
   * 计算 #sec-stats-<slug>「能力到 LvXX」表格中的三行成长率参考：
   *  1) personal: 角色本身 9 维成长率（%）及合计 / 期望加权分
   *  2) plannedMax: 已有 + 当前路线已规划转职职业池中的各单项最高成长率
   *  3) theoreticalMax: 考虑职业要求（等级门控：中级 Lv20 / 上级 Lv35 / 最上级 Lv45；女性限定；迪线第1部可解锁口径）下的理论单项最高成长率
   */
  function computeCharGrowthSummary(c, w, classesList = [], options = {}) {
    if (!c || !Array.isArray(c.growth) || c.growth.length !== GROWTH_STAT_KEYS.length) return null;
    const personal = c.growth.map(v => Number(v) || 0);
    const wt = c.weights || Array(GROWTH_STAT_KEYS.length).fill(0);
    const byName = new Map((classesList || []).filter(cl => cl && cl.name).map(cl => [cl.name, cl]));
    const endLevel = (options.endLevel != null ? options.endLevel : (w && w.endLevel != null ? w.endLevel : (c.planTo ?? c.level ?? 1)));

    // 已有职业 + 当前推演路线中的已规划考试职业（含用户在网页中手动修改的考试步）
    const ownedBase = (w && w.ci && Array.isArray(w.ci.owned)) ? w.ci.owned : (c.owned || []);
    const plannedExams = [];
    if (w && Array.isArray(w.rows)) {
      for (const row of w.rows) {
        if (row && row.r && row.r.exam && row.r.examCls) plannedExams.push(row.r.examCls);
      }
    } else if (Array.isArray(c.route)) {
      for (const x of c.route) {
        if (x && x[0] === "exam" && x[1]) plannedExams.push(x[1]);
      }
    }
    const plannedPool = [...new Set([...ownedBase, ...plannedExams])].filter(n => byName.has(n));
    const plannedSet = new Set(plannedPool);

    // 性别判定（直接复用 route.json 的天翼兵资格数据，零硬编码角色名单）
    const isFemale = options.sex
      ? options.sex === "女"
      : ((c.owned || []).includes("天翼兵") || (c.classChoices || []).includes("天翼兵"));
    const part1Dietrich = options.part1Dietrich !== false;

    const isUnlockable = cl => {
      if (plannedSet.has(cl.name)) return true;
      const u = String(cl.unlock || "").trim();
      if (!u) return true;
      if (!part1Dietrich) return true;
      return u.includes("迪托利希篇") || u.includes("战技强化") || u.includes("白发鬼");
    };

    const theoSet = new Set(plannedPool);
    for (const cl of classesList || []) {
      if (!cl || !cl.name || !cl.growth) continue;
      const t = cl.tier || "";
      if (t === "基础" && cl.name !== "平民" && !plannedSet.has(cl.name)) continue;
      const minLv = TIER_MIN_LEVEL[t] ?? 99;
      if (endLevel < minLv) continue;
      if (cl.limit === "女性" && !isFemale) continue;
      if (!isUnlockable(cl)) continue;
      theoSet.add(cl.name);
    }
    const theoreticalPool = [...theoSet];

    const calcMax = (pool, preferLowerTier) => GROWTH_STAT_KEYS.map((sk, i) => {
      let best = personal[i];
      let cands = [];
      for (const cn of pool) {
        const cl = byName.get(cn);
        const bonus = (cl && cl.growth && Number(cl.growth[sk])) || 0;
        const val = personal[i] + bonus;
        if (val > best) {
          best = val;
          cands = [cn];
        } else if (val === best) {
          cands.push(cn);
        }
      }
      // 优先展示已在「已有+已规划」池中的职业；理论上限同分时优先低阶级（更易达标），已有池同分时优先高阶级
      cands.sort((a, b) => {
        const inA = plannedSet.has(a) ? 1 : 0;
        const inB = plannedSet.has(b) ? 1 : 0;
        if (inA !== inB) return inB - inA;
        const ra = CLASS_TIER_ORDER[(byName.get(a) || {}).tier] || 0;
        const rb = CLASS_TIER_ORDER[(byName.get(b) || {}).tier] || 0;
        return preferLowerTier ? (ra - rb) : (rb - ra);
      });
      return {
        val: best,
        bonus: best - personal[i],
        classes: cands,
        topClass: cands[0] || "",
      };
    });

    const plannedMax = calcMax(plannedPool, false);
    const theoreticalMax = calcMax(theoreticalPool, true);
    for (let i = 0; i < plannedMax.length; i++) {
      plannedMax[i].atCap = plannedMax[i].val >= theoreticalMax[i].val;
      theoreticalMax[i].gap = theoreticalMax[i].val - plannedMax[i].val;
    }

    const includesAdv = endLevel >= TIER_MIN_LEVEL["上级"];
    const scopeShort = includesAdv
      ? `≤Lv${endLevel} 含上级`
      : (endLevel >= TIER_MIN_LEVEL["中级"] ? `≤Lv${endLevel} 不含上级` : `≤Lv${endLevel} 基础/初级`);
    const scopeNote = includesAdv
      ? `按终点 Lv${endLevel}（≥Lv35 计入迪线可解锁上级职业${isFemale ? "，含女性限定" : "，排除女性限定"}）`
      : `按终点 Lv${endLevel}（未满 Lv35 不计上级职业，仅计初/中级${isFemale ? "，含女性限定" : "，排除女性限定"}）`;

    return {
      personal,
      personalTotal: U.psum(personal),
      personalExpectedW: Math.round(U.wsum(personal, wt) / 10) / 10,
      plannedPool,
      plannedMax,
      theoreticalPool,
      theoreticalMax,
      endLevel,
      includesAdv,
      isFemale,
      scopeShort,
      scopeNote,
    };
  }

  const STEP_NOTE_CATEGORY_META = [
    { id: "status", label: "状态" },
    { id: "seed", label: "乱数" },
    { id: "action", label: "操作" },
    { id: "gain", label: "收益" },
    { id: "weight", label: "权重" },
    { id: "tradeoff", label: "取舍" },
  ];

  const _STEP_NOTE_CAT_MAP = new Map(STEP_NOTE_CATEGORY_META.map((m, i) => [m.id, { ...m, order: i }]));

  /**
   * 将逐级矩阵「关键信息」列中的多条异构信息按种类分段归类（纯函数，零 DOM）。
   * 固定按 状态 → 乱数 → 操作 → 收益 → 权重 → 取舍 排序，自动剔除空项与空分组。
   * @param {Array<{cat: string, html?: string, text?: string}>} items
   * @returns {Array<{id: string, label: string, items: Array<object>}>}
   */
  function groupStepNoteSegments(items) {
    const buckets = new Map();
    for (const raw of (items || [])) {
      if (!raw || typeof raw !== "object") continue;
      const content = raw.html != null ? String(raw.html).trim() : (raw.text != null ? String(raw.text).trim() : "");
      if (!content) continue;
      const catId = _STEP_NOTE_CAT_MAP.has(raw.cat) ? raw.cat : "action";
      if (!buckets.has(catId)) buckets.set(catId, []);
      buckets.get(catId).push(raw);
    }
    const out = [];
    for (const meta of STEP_NOTE_CATEGORY_META) {
      const list = buckets.get(meta.id);
      if (list && list.length) {
        out.push({ id: meta.id, label: meta.label, items: list });
      }
    }
    return out;
  }

  const SKILL_RANK_ORDER = ["E", "E+", "D", "D+", "C", "C+", "B", "B+", "A", "A+", "S", "S+"];
  const _SKILL_RANK_IDX = new Map(SKILL_RANK_ORDER.map((r, i) => [r, i]));

  /**
   * 拟合游戏内转职考试成功率（%），与 levelup/rng/planner.py#exam_rate 完全等价（纯函数，零 DOM）。
   * lvDiff = 考试等级 - 推荐等级（超过推荐等级不加分），skillGap = 缺少的技能总段数。
   */
  function estimateExamRate(lvDiff, skillGap) {
    const g = Math.max(0, Number(skillGap) || 0);
    const d = Math.min(0, Number(lvDiff) || 0);
    if (g <= 0 && d >= 0) return 100;
    const x = (6 + d) * (1 - g / 6);
    if (x <= 0) return 0;
    return Math.min(100, Math.floor(2 * x * x + 0.5));
  }

  /**
   * 计算在给定等级差、总技能缺口与考试乱数下，至少需训练几段才可让预估成功率严格大于乱数。
   * 返回 0 表示当前技能不练即可过；返回 null 表示即便练满全部技能段数仍受等级差限制过不了。
   */
  function minRanksToBeatRoll(lvDiff, totalSkillGap, roll) {
    const g = Math.max(0, Number(totalSkillGap) || 0);
    if (roll == null || !Number.isFinite(Number(roll))) return null;
    const r = Number(roll);
    for (let k = 0; k <= g; k++) {
      if (estimateExamRate(lvDiff, g - k) > r) return k;
    }
    return null;
  }

  function _inferExamLvDiff(origGap, origCurPct) {
    if (origCurPct == null || !Number.isFinite(Number(origCurPct))) return 0;
    const pct = Number(origCurPct);
    const g = Math.max(0, Number(origGap) || 0);
    if (estimateExamRate(0, g) === pct) return 0;
    for (let d = -1; d >= -5; d--) {
      if (estimateExamRate(d, g) === pct) return d;
    }
    return 0;
  }

  /**
   * 解析「箭术 D+→C（1 段）」「黑魔术 E+→D（1 段）（任选一项）」类技能需求字符串（纯函数，零 DOM）。
   * 若传入 currentSkills（含玩家本地最新技能登记），自动用最新等级重算 curRank 与剩余 gapRanks。
   */
  function parseTrainNeedItem(text, currentSkills = null) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    const m = raw.match(/^(\S+?)\s+(?:([EDCBAS]\+?))?→([EDCBAS]\+?)/);
    if (!m) return null;
    const skill = m[1];
    const parsedCur = m[2] || "";
    const targetRank = m[3];
    const optionalAny = /[（(]任选一项[）)]/.test(raw);
    const liveCur = (currentSkills && typeof currentSkills === "object" && currentSkills[skill])
      ? String(currentSkills[skill]).trim()
      : "";
    const curRank = liveCur || parsedCur;
    let gapRanks = 0;
    if (_SKILL_RANK_IDX.has(curRank) && _SKILL_RANK_IDX.has(targetRank)) {
      gapRanks = Math.max(0, _SKILL_RANK_IDX.get(targetRank) - _SKILL_RANK_IDX.get(curRank));
    } else {
      const gm = raw.match(/[（(]\s*(\d+)\s*段\s*[）)]/);
      gapRanks = gm ? Math.max(0, Number(gm[1])) : 0;
    }
    let origGapRanks = gapRanks;
    if (_SKILL_RANK_IDX.has(parsedCur) && _SKILL_RANK_IDX.has(targetRank)) {
      origGapRanks = Math.max(0, _SKILL_RANK_IDX.get(targetRank) - _SKILL_RANK_IDX.get(parsedCur));
    }
    return { skill, curRank, targetRank, gapRanks, origGapRanks, optionalAny };
  }

  const SKILL_TRAIN_CAT_META = {
    main_exam: { order: 0, label: "主路线必练", badge: "🎯 主路线必练" },
    exam_gap_notice: { order: 1, label: "非100%非本命考试告知", badge: "📢 非100%考试告知" },
    adv_primary: { order: 2, label: "第1部本命上级", badge: "⭐ 第1部本命" },
    adv_later: { order: 3, label: "他线/救世篇远期", badge: "🔒 他线/救世篇" },
    p2_w5_opt: { order: 4, label: "P3权5可选告知", badge: "💡 P3权5可选" },
  };

  /**
   * 汇总全员未来所有技能训练需求与「要考试职业 · 非 100% 非本命技能缺口告知」：
   * - 主路线考试若当前技能已可过（roll < curPct）且为非本命职业 → 归入 examGapNotices 告知（含预计转职等级、乱数、当前通过率%），绝不误标为主路线必练；
   * - 仅当当前技能过不了（roll >= curPct）才计入主路线必练（main_exam）；
   * - 同时汇总 Lv32+ 第1部本命上级（adv_primary）、他线/救世篇远期本命（adv_later，含乱数/当前估%/最低需练段数）与 P2 权5 可选告知（p2_w5_opt）；
   * - 自动结合玩家本地技能进度与已完成步实时消解已达标项（纯函数，零 DOM）。
   */
  function summarizeSkillTrainingPlan(chars, prog, infoMap, options = {}) {
    const ordered = sortCharsByTier(chars || []);
    const doWalk = typeof options.walkFn === "function" ? options.walkFn : (c => walk(c, prog, infoMap));
    const allItems = [];
    const examGapNotices = [];
    const zeroTrainChars = [];
    const byChar = new Map();

    const addUnique = (arr, v) => { if (v && !arr.includes(v)) arr.push(v); };

    for (const c of ordered) {
      if (!c || !c.name) continue;
      const w = doWalk(c);
      const ci = (w && w.ci) ? w.ci : charInfo(c, infoMap);
      const curSkills = (ci && ci.skills) ? ci.skills : (c.skills || {});
      const curLv = ci && ci.level != null ? ci.level : (c.level ?? null);
      const curClass = (w && w.cur) || (ci && ci.curClass) || c.curClass || "";
      const sl = U.slug(c);
      const doneKeys = new Set(((w && w.rows) || []).filter(r => r && r.done && r.s).map(r => r.s.key));
      const ownedNow = new Set((ci && Array.isArray(ci.owned)) ? ci.owned : (c.owned || []));
      const charMap = new Map();

      const fa = (c.l45 && c.l45.futureAdv) || null;
      const rolePlan = (fa && fa.rolePlan) || {};
      const primaryClassSet = new Set([
        ...(Array.isArray(rolePlan.primaryPart1) ? rolePlan.primaryPart1 : []),
        ...(Array.isArray(rolePlan.laterIdeal) ? rolePlan.laterIdeal : []),
      ]);
      const candClassSet = new Set(
        ((fa && Array.isArray(fa.candidates)) ? fa.candidates : []).map(cd => cd && cd.cls).filter(Boolean)
      );

      const upsert = (category, parsed, payload) => {
        if (!parsed || parsed.gapRanks <= 0) return null;
        const key = `${category}::${parsed.skill}::${parsed.targetRank}`;
        let rec = charMap.get(key);
        const meta = SKILL_TRAIN_CAT_META[category] || SKILL_TRAIN_CAT_META.adv_primary;
        if (!rec) {
          rec = {
            name: c.name,
            slug: sl,
            tier: c.tier || "P1",
            strengthTier: c.strengthTier || "",
            curLv,
            curClass,
            category,
            categoryOrder: meta.order,
            categoryLabel: meta.label,
            categoryBadge: meta.badge,
            skill: parsed.skill,
            curRank: parsed.curRank,
            targetRank: parsed.targetRank,
            gapRanks: parsed.gapRanks,
            optionalAny: Boolean(parsed.optionalAny),
            targetLv: payload.targetLv ?? null,
            levelsLeft: (payload.targetLv != null && curLv != null) ? Math.max(0, payload.targetLv - curLv) : null,
            examRoll: payload.examRoll ?? null,
            curPct: payload.curPct ?? null,
            fullPct: payload.fullPct ?? null,
            minRanksToPass: payload.minRanksToPass ?? null,
            passWithoutTrain: Boolean(payload.passWithoutTrain),
            targetClasses: [],
            primaryMatched: false,
            detailParts: [],
            detailGroups: [],
            extraNotes: [],
            reason: "",
          };
          charMap.set(key, rec);
        } else {
          if (payload.targetLv != null && (rec.targetLv == null || payload.targetLv < rec.targetLv)) {
            rec.targetLv = payload.targetLv;
            rec.levelsLeft = curLv != null ? Math.max(0, rec.targetLv - curLv) : null;
          }
          if (rec.examRoll == null && payload.examRoll != null) rec.examRoll = payload.examRoll;
          if (rec.curPct == null && payload.curPct != null) rec.curPct = payload.curPct;
          if (rec.fullPct == null && payload.fullPct != null) rec.fullPct = payload.fullPct;
          if (rec.minRanksToPass == null && payload.minRanksToPass != null) rec.minRanksToPass = payload.minRanksToPass;
          if (!parsed.optionalAny) rec.optionalAny = false;
        }
        addUnique(rec.targetClasses, payload.cls);
        if (payload.isPrimary) rec.primaryMatched = true;
        if (payload.detail) {
          addUnique(rec.detailParts, payload.detail);
          let dg = rec.detailGroups.find(x => x.detail === payload.detail);
          if (!dg) {
            dg = { detail: payload.detail, classes: [] };
            rec.detailGroups.push(dg);
          }
          addUnique(dg.classes, payload.cls);
        }
        return rec;
      };

      const findCoveringHigher = (cats, skill, targetRank) => {
        const tgtIdx = _SKILL_RANK_IDX.get(targetRank);
        if (tgtIdx == null) return null;
        for (const rec of charMap.values()) {
          if (!cats.includes(rec.category) || rec.skill !== skill) continue;
          const exIdx = _SKILL_RANK_IDX.get(rec.targetRank);
          if (exIdx != null && exIdx >= tgtIdx) return rec;
        }
        return null;
      };

      // 1) 主路线要考试职业：拆分「主路线必练（当前技能过不了）」与「非 100% 非本命考试告知（0 训已可过）」
      const seenMainKeys = new Set();
      for (const row of (w && w.rows) || []) {
        if (!row || row.done || !row.s || !row.r || !row.r.exam) continue;
        const s = row.s;
        const cls = row.r.examCls != null ? row.r.examCls : examName(s);
        if (!cls || ownedNow.has(cls)) continue;
        const isDefaultCls = cls === s.cls;
        const altExam = !isDefaultCls && Array.isArray(s.exams)
          ? s.exams.find(e => e && e.cls === cls)
          : null;
        const rawTrain = isDefaultCls ? s.train : (altExam && altExam.train);
        const rawCurPct = isDefaultCls ? s.curPct : (altExam && altExam.curPct);
        const rawPct = isDefaultCls ? s.pct : (altExam && altExam.pct);
        const rawTrainOk = isDefaultCls ? s.trainOk : (altExam ? altExam.trainOk : true);
        if (!Array.isArray(rawTrain) || !rawTrain.length) continue;

        const allParsed = rawTrain.map(tr => parseTrainNeedItem(tr, curSkills)).filter(Boolean);
        const parsedNeeds = allParsed.filter(p => p.gapRanks > 0);
        if (!parsedNeeds.length) continue;

        seenMainKeys.add(s.key);
        const tgtLv = row.frm != null ? row.frm : (s.trainLv ?? null);
        const examRoll = s.roll != null ? Number(s.roll) : null;
        const origTotalGap = allParsed.reduce((acc, p) => acc + (p.origGapRanks || 0), 0);
        const liveTotalGap = parsedNeeds.reduce((acc, p) => acc + p.gapRanks, 0);
        const lvDiff = _inferExamLvDiff(origTotalGap, rawCurPct);
        const liveCurPct = (rawCurPct != null && liveTotalGap === origTotalGap)
          ? Number(rawCurPct)
          : estimateExamRate(lvDiff, liveTotalGap);
        const fullPct = (rawPct != null && rawTrainOk !== false && Number(rawPct) >= liveCurPct)
          ? Number(rawPct)
          : estimateExamRate(lvDiff, 0);
        const isAlreadyPassable = examRoll != null && liveCurPct != null && examRoll < liveCurPct;
        const nativeRes = isNativeClass(c, cls);
        const isPrimary = nativeRes !== null ? nativeRes : primaryClassSet.has(cls);
        const minRk = minRanksToBeatRoll(lvDiff, liveTotalGap, examRoll);

        if (isAlreadyPassable) {
          // 非 100% 技能缺口但当前已可过：若为非本命（或未纳入 plan45 本命列表）→ 专门做成「告知」，绝不列入主路线必练
          if (liveCurPct < 100 && (!isPrimary || !candClassSet.has(cls))) {
            const marginPct = Math.round((liveCurPct - examRoll) * 100) / 100;
            const isTightMargin = marginPct > 0 && marginPct < 8;
            const nextRankPct = liveTotalGap > 1 ? estimateExamRate(lvDiff, liveTotalGap - 1) : fullPct;
            const skillSummary = parsedNeeds.map(p => `${p.skill} ${p.curRank || "?"}→${p.targetRank}（差${p.gapRanks}段）`).join("、");
            const trainTip = liveTotalGap > 1
              ? `练1段→${nextRankPct}% / 练满${liveTotalGap}段→${fullPct}%`
              : `练满1段→${fullPct}%`;
            const passTag = isTightMargin
              ? `0训可过（余量 +${marginPct}% 偏险，建议游戏内实测；${trainTip}）`
              : `0训可过（余量 +${marginPct}%，无需必练；${trainTip}）`;
            const exBen = resolveExamBenefit(c, s, options.reasonsMap || null, options.optionsMap || null, cls, tgtLv);
            examGapNotices.push({
              name: c.name,
              slug: sl,
              tier: c.tier || "P1",
              strengthTier: c.strengthTier || "",
              curLv,
              curClass,
              category: "exam_gap_notice",
              categoryLabel: SKILL_TRAIN_CAT_META.exam_gap_notice.label,
              categoryBadge: SKILL_TRAIN_CAT_META.exam_gap_notice.badge,
              stepKey: s.key,
              cls,
              targetLv: tgtLv,
              levelsLeft: (tgtLv != null && curLv != null) ? Math.max(0, tgtLv - curLv) : null,
              examRoll,
              curPct: liveCurPct,
              fullPct,
              marginPct,
              isTightMargin,
              passWithoutTrain: true,
              isNonPrimary: !isPrimary,
              examBenefit: exBen,
              skillGaps: parsedNeeds.map(p => ({
                skill: p.skill,
                curRank: p.curRank,
                targetRank: p.targetRank,
                gapRanks: p.gapRanks,
                optionalAny: p.optionalAny,
              })),
              totalGapRanks: liveTotalGap,
              nextRankPct,
              summary: `预计 Lv${tgtLv ?? "?"} 转 ${cls}，乱数 ${examRoll}%，当前 ${liveCurPct}%（${skillSummary}），${passTag}`,
              passTip: passTag,
            });
          }
          continue;
        }

        // 当前技能过不了（roll >= curPct）且允许训练（或玩家手动切到了需训练考试）→ 主路线必练
        if (rawTrainOk === false && isDefaultCls) continue;
        const minHint = (minRk != null && minRk >= 1 && minRk < liveTotalGap)
          ? `；最低练 ${minRk} 段→${estimateExamRate(lvDiff, liveTotalGap - minRk)}% 可过`
          : "";
        const pctTxt = (liveCurPct != null && fullPct != null)
          ? `判 ${examRoll != null ? `${examRoll}%` : "?"}，当前 ${liveCurPct}%→练满 ${fullPct}%${minHint}`
          : (examRoll != null ? `判 ${examRoll}%` : "");
        for (const parsed of parsedNeeds) {
          upsert("main_exam", parsed, {
            cls,
            targetLv: tgtLv,
            isPrimary: true,
            examRoll,
            curPct: liveCurPct,
            fullPct,
            minRanksToPass: minRk,
            passWithoutTrain: false,
            detail: pctTxt,
          });
        }
      }
      for (const tp of c.trainPlan || []) {
        if (!tp || doneKeys.has(tp.key) || seenMainKeys.has(tp.key)) continue;
        if (!tp.cls || ownedNow.has(tp.cls)) continue;
        for (const tr of tp.train || []) {
          const parsed = parseTrainNeedItem(tr, curSkills);
          upsert("main_exam", parsed, { cls: tp.cls, targetLv: tp.lv ?? null, isPrimary: true, detail: "" });
        }
      }

      // 2) Lv32+ 上级本命（第1部 role_primary 与 他线/救世篇 later_role）
      const topCls = fa ? (fa.part1RoleTopCls || "") : "";
      const cands = (fa && Array.isArray(fa.candidates)) ? fa.candidates : [];
      const readyPrimaryClasses = [];
      for (const cand of cands) {
        if (!cand || !cand.cls || ownedNow.has(cand.cls)) continue;
        if (cand.roleFit !== "role_primary" && cand.roleFit !== "later_role") continue;
        const rawNeeds = Array.isArray(cand.trainNeed) ? cand.trainNeed : [];
        const parsedNeeds = rawNeeds.map(tr => parseTrainNeedItem(tr, curSkills)).filter(p => p && p.gapRanks > 0);
        if (cand.roleFit === "role_primary" && parsedNeeds.length === 0) {
          addUnique(readyPrimaryClasses, cand.cls);
          continue;
        }
        const cat = cand.roleFit === "role_primary" ? "adv_primary" : "adv_later";
        const exRef = (cand.bestExam && cand.bestExam.examLv != null) ? cand.bestExam : (cand.earlyExam || {});
        const tgtLv = exRef.examLv != null ? Number(exRef.examLv) : 35;
        const examRoll = exRef.examRoll != null ? Number(exRef.examRoll) : null;
        const lvDiff = Math.min(0, tgtLv - 35);
        const candTotalGap = parsedNeeds.reduce((acc, p) => acc + p.gapRanks, 0);
        const curPct = estimateExamRate(lvDiff, candTotalGap);
        const fullPct = estimateExamRate(lvDiff, 0);
        const minRk = minRanksToBeatRoll(lvDiff, candTotalGap, examRoll);
        const passWithoutTrain = minRk === 0;
        let examDetail = "";
        if (examRoll != null) {
          if (passWithoutTrain) {
            examDetail = `Lv${tgtLv} 判 ${examRoll}% · 当前估 ${curPct}%（0训可偷考，练满→${fullPct}%）`;
          } else if (minRk != null && minRk >= 1 && minRk < candTotalGap) {
            const minPct = estimateExamRate(lvDiff, candTotalGap - minRk);
            examDetail = `Lv${tgtLv} 判 ${examRoll}% · 当前估 ${curPct}%（最低练 ${minRk} 段→${minPct}% 可过，练满→${fullPct}%）`;
          } else {
            examDetail = `Lv${tgtLv} 判 ${examRoll}% · 当前估 ${curPct}%→练满 ${fullPct}%`;
          }
        }
        const isTop = Boolean(topCls && cand.cls === topCls);
        for (const parsed of parsedNeeds) {
          if (cat === "adv_later") {
            const cov = findCoveringHigher(["main_exam", "adv_primary"], parsed.skill, parsed.targetRank);
            if (cov) {
              addUnique(cov.extraNotes, `另兼他线 ${cand.cls}`);
              continue;
            }
          }
          upsert(cat, parsed, {
            cls: cand.cls,
            targetLv: tgtLv,
            isPrimary: isTop,
            examRoll,
            curPct,
            fullPct,
            minRanksToPass: minRk,
            passWithoutTrain,
            detail: examDetail,
          });
        }
      }

      // 2.5) 救世篇最上级本命（superPreview 中 isRoleIdeal=true）：若与第 1 部本命上级同技能且要求更高，直接附加续练标注（如 巨型重甲兵 重装术→D 续接 最上级 要塞→C）
      const supers = (fa && Array.isArray(fa.superPreview)) ? fa.superPreview : [];
      for (const sp of supers) {
        if (!sp || !sp.cls || !sp.isRoleIdeal || ownedNow.has(sp.cls)) continue;
        const rawNeeds = Array.isArray(sp.trainNeed) ? sp.trainNeed : [];
        for (const tr of rawNeeds) {
          const parsed = parseTrainNeedItem(tr, curSkills);
          if (!parsed || parsed.gapRanks <= 0) continue;
          const tgtIdx = _SKILL_RANK_IDX.get(parsed.targetRank);
          if (tgtIdx == null) continue;
          for (const rec of charMap.values()) {
            if (rec.category !== "adv_primary" || rec.skill !== parsed.skill) continue;
            const curTgtIdx = _SKILL_RANK_IDX.get(rec.targetRank);
            if (curTgtIdx != null && tgtIdx > curTgtIdx) {
              const extraGap = tgtIdx - curTgtIdx;
              addUnique(rec.extraNotes, `后续最上级 ${sp.cls} 续练至 ${parsed.targetRank}（再+${extraGap}段，共${parsed.gapRanks}段）`);
            }
          }
        }
      }

      // 3) P3 权5 需训练告知（不自动训练，仅显式提醒；若与本命上级同技能且目标≤后者，直接并入标注避免重复行）
      const p2n = c.p3W5Notice || c.p2W5Notice;
      if (p2n && Array.isArray(p2n.trainedCandidates)) {
        for (const cand of p2n.trainedCandidates) {
          if (!cand || !cand.cls || ownedNow.has(cand.cls)) continue;
          const w5Steps = Array.isArray(cand.w5Steps) ? cand.w5Steps : [];
          const w5Stats = [...new Set(w5Steps.flatMap(x => x.gainsW5 || []))];
          const w5Lvs = w5Steps.map(x => `Lv${x.lv}`);
          const tgtLv = w5Steps.length ? w5Steps[0].lv : (cand.tier === "上级" ? 35 : 20);
          const gainTxt = w5Stats.length
            ? `+${w5Stats.join("/")}${w5Lvs.length ? `(${w5Lvs.slice(0, 3).join("/")})` : ""}`
            : (Array.isArray(cand.promoFloorW5) && cand.promoFloorW5.length ? `保底 ${cand.promoFloorW5.join("、")}` : "权5增益");
          const costTxt = cand.gold ? `${cand.gold}G` : "";
          const p2Tag = `${cand.cls} ${gainTxt}${costTxt ? `·${costTxt}` : ""}`;
          for (const tr of cand.trainSkills || []) {
            const parsed = parseTrainNeedItem(tr, curSkills);
            if (!parsed || parsed.gapRanks <= 0) continue;
            const cov = findCoveringHigher(["main_exam", "adv_primary"], parsed.skill, parsed.targetRank);
            if (cov) {
              addUnique(cov.extraNotes, `兼 P3 权5 告知（${p2Tag}）`);
              continue;
            }
            upsert("p2_w5_opt", parsed, {
              cls: cand.cls,
              targetLv: tgtLv,
              isPrimary: false,
              detail: p2Tag,
            });
          }
        }
      }

      // 4) 生成清晰简练的原因文案（若同技能合并多个职业且通过率不同，按职业分组前缀标明，绝不混淆）
      const charItems = [...charMap.values()].map(rec => {
        const clsTxt = rec.targetClasses.join(" / ");
        const optTxt = rec.optionalAny ? "（多武器任选一项）" : "";
        const dgs = Array.isArray(rec.detailGroups) ? rec.detailGroups : [];
        let detailSummary = "";
        if (dgs.length === 1) {
          detailSummary = dgs[0].detail;
        } else if (dgs.length > 1) {
          detailSummary = dgs.map(g => `${g.classes.join("/")}：${g.detail}`).join("；");
        } else if (rec.detailParts.length) {
          detailSummary = rec.detailParts.join("；");
        }
        rec.detailSummary = detailSummary;
        let baseReason = "";
        if (rec.category === "main_exam") {
          const lvTxt = rec.targetLv != null ? `Lv${rec.targetLv} ` : "";
          const det = detailSummary ? `（${detailSummary}）` : "";
          baseReason = `主路线 ${lvTxt}考 ${clsTxt}${det}`;
        } else if (rec.category === "adv_primary") {
          const roleTag = rec.primaryMatched ? "第1部首选本命" : "第1部备选本命";
          const det = detailSummary ? `（${detailSummary}）` : "";
          baseReason = `${roleTag} ${clsTxt}${optTxt}${det}`;
        } else if (rec.category === "adv_later") {
          const det = detailSummary ? `（${detailSummary}）` : "";
          baseReason = `他线/救世篇远期本命 ${clsTxt}${optTxt}${det}`;
        } else {
          const det = rec.detailParts.length ? rec.detailParts.join("、") : clsTxt;
          baseReason = `P3 权5 可选告知（不自动练）：${det}${optTxt}`;
        }
        rec.reason = rec.extraNotes.length ? `${baseReason}；${rec.extraNotes.join("；")}` : baseReason;
        return rec;
      });

      const hasMain = charItems.some(x => x.category === "main_exam");
      const hasAdvPrimary = charItems.some(x => x.category === "adv_primary");
      const topIsReady = Boolean(topCls && readyPrimaryClasses.includes(topCls));
      if (!hasMain && (!hasAdvPrimary || topIsReady)) {
        zeroTrainChars.push({
          name: c.name,
          slug: sl,
          tier: c.tier || "P1",
          allZero: !hasAdvPrimary && charItems.length === 0,
          part1AllZero: !hasAdvPrimary,
          readyClasses: readyPrimaryClasses.length ? readyPrimaryClasses : (topCls ? [topCls] : []),
        });
      }

      byChar.set(c.name, charItems);
      allItems.push(...charItems);
    }

    // 排序：类别优先级 → 主路线按剩余等级升序 → P 档位 → 差段数升序 → 角色名 → 技能名
    allItems.sort((a, b) => {
      if (a.categoryOrder !== b.categoryOrder) return a.categoryOrder - b.categoryOrder;
      if (a.category === "main_exam") {
        const la = a.levelsLeft != null ? a.levelsLeft : 999;
        const lb = b.levelsLeft != null ? b.levelsLeft : 999;
        if (la !== lb) return la - lb;
      }
      const tp = tierOrderOf(a.tier) - tierOrderOf(b.tier);
      if (tp !== 0) return tp;
      if (a.primaryMatched !== b.primaryMatched) return a.primaryMatched ? -1 : 1;
      const lvA = a.targetLv != null ? a.targetLv : 999;
      const lvB = b.targetLv != null ? b.targetLv : 999;
      if (lvA !== lvB) return lvA - lvB;
      if (a.gapRanks !== b.gapRanks) return a.gapRanks - b.gapRanks;
      const cn = String(a.name).localeCompare(String(b.name), "zh-CN");
      if (cn !== 0) return cn;
      return String(a.skill).localeCompare(String(b.skill), "zh-CN");
    });

    // 非 100% 非本命考试告知排序：距转职剩余等级升序（当级最先） → 险过优先 → P 档位 → 角色名
    examGapNotices.sort((a, b) => {
      const la = a.levelsLeft != null ? a.levelsLeft : 999;
      const lb = b.levelsLeft != null ? b.levelsLeft : 999;
      if (la !== lb) return la - lb;
      if (a.isTightMargin !== b.isTightMargin) return a.isTightMargin ? -1 : 1;
      const tp = tierOrderOf(a.tier) - tierOrderOf(b.tier);
      if (tp !== 0) return tp;
      return String(a.name).localeCompare(String(b.name), "zh-CN");
    });

    const counts = {
      total: allItems.length,
      mainExam: allItems.filter(x => x.category === "main_exam").length,
      examGapNotice: examGapNotices.length,
      advPrimary: allItems.filter(x => x.category === "adv_primary").length,
      advLater: allItems.filter(x => x.category === "adv_later").length,
      p2W5Opt: allItems.filter(x => x.category === "p2_w5_opt").length,
      totalRanks: allItems.reduce((acc, x) => acc + (x.gapRanks || 0), 0),
    };

    return { items: allItems, examGapNotices, counts, zeroTrainChars, byChar };
  }

  /**
   * 统计一段路线（c.route 格式）在达到 beforeLv（默认 36 级）之前的实际换职（切职）次数、新职考试数与跳过数。
   * @param {Array} route c.route 数组，每项形如 ["up", cls, lvFrom, lvTo] 或 ["exam", cls, lvAt, roll]
   * @param {string} curClass 当前实机起点职业
   * @param {number} [beforeLv=36] 统计截止等级（不含）
   */
  function countSwitchesBeforeLv(route, curClass, beforeLv = 36) {
    let cur = curClass || "";
    let switches = 0;
    let exams = 0;
    let skips = 0;
    for (const x of route || []) {
      if (!Array.isArray(x) || !x.length) continue;
      if (x[0] === "up") {
        const cls = x[1] || "";
        const frm = Number(x[2]);
        const to = Number(x[3]);
        const lim = Number.isFinite(frm) ? frm : 0;
        if (lim < beforeLv) {
          if (cur && cls && cls !== cur) switches += 1;
          if (cls) cur = cls;
        } else if (!cur && cls) {
          cur = cls;
        }
        if (Number.isFinite(to) && to >= beforeLv && lim >= beforeLv) break;
      } else if (x[0] === "exam") {
        const cls = x[1] || "";
        const lvAt = Number(x[2]);
        if (!Number.isFinite(lvAt) || lvAt < beforeLv) {
          if (cls) exams += 1;
          else skips += 1;
        }
      }
    }
    return { switches, exams, skips, beforeLv };
  }

  /**
   * 将备选方案的 Lv36 前换职与基准差格式化为结构化文本（零 DOM，供 #opts 表格复用）。
   */
  function formatSwitchCountCell(diffObj) {
    if (!diffObj || diffObj.switchesBefore36 == null) {
      return { main: "—", sub: "", tone: "muted" };
    }
    const sw = Number(diffObj.switchesBefore36);
    const dSw = Number(diffObj.switchDiff || 0);
    const main = `${sw} 次`;
    if (dSw < 0) return { main, sub: `少 ${Math.abs(dSw)} 次`, tone: "ok" };
    if (dSw > 0) return { main, sub: `多 ${dSw} 次`, tone: "bad" };
    return { main, sub: "同基准", tone: "muted" };
  }

  return {
    charInfo, examName, isExamChoice, examChoiceCls, recOf, choiceOf, resultOf, stepName, isClassOwnedAtStep, eqName,
    examVerdict, computeBalancedWeights, walk, applyClassSwitchOnly, remain, findDecisions, compactRouteSegments, skipLevelsFor, buildSheetValues,
    resolveRoutePick, summarizeRoutePicks, getChangedRoutePicks, formatRoutePicksExport,
    tierOrderOf, sortCharsByTier, groupCharsByTier, examSeedOpportunityCost,
    isNativeClass, resolveExamBenefit, buildExamBenefitModel, formatSwitchBenefitText,
    classifyClassSwitch, annotateRouteSwitches, countSwitchesBeforeLv, formatSwitchCountCell,
    summarizeNextActions, isImmediateActionRow, partitionNextActions, sortNextActionsByUrgency,
    summarizeOptionHighlights, diffOptionGains,
    passableExamChoices, findEarlyExamSlot, collectEarlyExamShortcuts,
    summarizeExamPasses, summarizeL45ExamPasses, charSnapshotSig, sanitizeStaleProg,
    CLASS_TIER_ORDER, TIER_MIN_LEVEL, LOW_EXAM_ROLL_THRESHOLD, DEFAULT_DYNAMIC_STR_WEIGHT_RULE, STEP_NOTE_CATEGORY_META,
    SKILL_RANK_ORDER, SKILL_TRAIN_CAT_META, estimateExamRate, minRanksToBeatRoll, parseTrainNeedItem, summarizeSkillTrainingPlan,
    computeDynamicStrWeight, stepWeightsAt, predictNormalFutureStrGains, rescoreOptsForStrWeight,
    isLowExamRoll, summarizeLowExamRolls, sortClassesByTier,
    inferTrainRanks, sortUnownedByReachability, formatClassGroupLabel,
    parseFloorVec, analyzeStepHighWeightTradeoffs, collectNonDominatedTradeoffs, buildStepMatrixData, computeCharGrowthSummary, groupStepNoteSegments,
  };
});
