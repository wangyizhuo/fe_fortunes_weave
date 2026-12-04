/* 离线观星与 31 位成长种子引擎（零 DOM 依赖，Node.js / 浏览器 / Web Worker 通用）
 * 与 levelup/rng/fe_growth.py、solve.py 算法逐位一致（Xorshift128 + 重抽 + 保底补点）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.stargazeLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : window), function () {
  const STATS = ["HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅"];
  // 游戏内部判定顺序：HP 力 魔 技 速 幸 防 魔防 魅（用显示顺序下标表示）
  const INTERNAL_ORDER = [0, 1, 2, 4, 3, 7, 5, 6, 8];
  const MASK31 = 0x7fffffff;
  const TOTAL_SEEDS = 0x80000000; // 2^31 = 2,147,483,648
  const MULT = 1812433253; // 0x6C078965

  function spread32(prev, i) {
    return (Math.imul(MULT, prev ^ (prev >>> 30)) + i) | 0;
  }

  function createRng(seed) {
    const s = seed | 0;
    let x = spread32(s, 0);
    let y = spread32(x, 1);
    let z = spread32(y, 2);
    let w = spread32(z, 3);
    return {
      next() {
        const t = x ^ (x << 11);
        const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
        x = y; y = z; z = w; w = r;
        return r >>> 0;
      },
      next31() {
        const t = x ^ (x << 11);
        const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
        x = y; y = z; z = w; w = r;
        return r & MASK31;
      },
    };
  }

  function nextSeed(seed) {
    const s = seed | 0;
    const x = spread32(s, 0);
    const y = spread32(x, 1);
    const z = spread32(y, 2);
    const w = spread32(z, 3);
    const t = x ^ (x << 11);
    const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
    return r & MASK31;
  }

  function advanceSeed(seed, steps) {
    let cur = seed & MASK31;
    const n = Math.max(0, steps | 0);
    for (let i = 0; i < n; i++) {
      cur = nextSeed(cur);
    }
    return cur;
  }

  function examRoll(seed) {
    const rng = createRng(seed);
    rng.next31();
    return rng.next31() % 1000000;
  }

  function examRollPct(seed) {
    return Math.round(examRoll(seed) / 100) / 100;
  }

  function formatGainNames(gains) {
    const out = [];
    for (let i = 0; i < 9; i++) {
      const v = (gains && gains[i]) || 0;
      if (v > 0) out.push(v === 1 ? STATS[i] : `${STATS[i]}+${v}`);
    }
    return out;
  }

  function parseGainsVector(input) {
    const vec = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (!input) return vec;
    if (Array.isArray(input) && input.length === 9 && input.every(x => typeof x === "number")) {
      return input.map(x => Math.max(0, x | 0));
    }
    const tokens = Array.isArray(input)
      ? input.flatMap(item => (typeof item === "number" ? [STATS[item]] : String(item || "").split(/[\s、,，/]+/)))
      : String(input).split(/[\s、,，/]+/);
    for (const raw of tokens) {
      if (!raw) continue;
      const m = raw.match(/^(HP|力|魔防|魔|速|技|防|幸|魅)(?:\+(\d+))?$/);
      if (m) {
        const idx = STATS.indexOf(m[1]);
        if (idx >= 0) vec[idx] = m[2] ? Math.max(1, parseInt(m[2], 10)) : 1;
      }
    }
    return vec;
  }

  /**
   * 计算某角色在某职业、等级、坐骑下的 9 项有效成长率（显示顺序）。
   */
  function calcEffectiveGrowth(growthData, charName, clsName, level, mountId, mountLevel, extra) {
    const gd = growthData || {};
    const personal = (gd.characters && gd.characters[charName]) || null;
    const cls = (gd.classes && gd.classes[clsName]) || null;
    if (!personal || !cls) return null;
    const lv = Number.isFinite(Number(level)) ? Number(level) : 1;
    const rate = new Array(9);
    for (let i = 0; i < 9; i++) {
      rate[i] = (personal[i] || 0) + ((cls.mod && cls.mod[i]) || 0);
    }
    const mInfo = mountId && gd.mounts ? gd.mounts[mountId] : null;
    const mLv = Number(mountLevel || 0);
    if (mInfo && cls.mount && mLv >= 1 && mInfo.type === cls.mount && Array.isArray(mInfo.growthStages)) {
      const stage = mInfo.growthStages[Math.min(mLv, mInfo.growthStages.length) - 1];
      const mult = Number(cls.mountX || 1);
      if (Array.isArray(stage)) {
        for (let i = 0; i < 9; i++) rate[i] += (stage[i] || 0) * mult;
      }
    }
    if (Array.isArray(cls.pathGrowth)) {
      for (const entry of cls.pathGrowth) {
        if (Array.isArray(entry) && lv >= entry[0] && Array.isArray(entry[1])) {
          for (let i = 0; i < 9; i++) rate[i] += entry[1][i] || 0;
          break;
        }
      }
    }
    if (Array.isArray(extra)) {
      for (let i = 0; i < 9; i++) rate[i] += Number(extra[i] || 0);
    }
    for (let i = 0; i < 9; i++) {
      if (rate[i] < 0) rate[i] = 0;
    }
    return rate;
  }

  /**
   * 完整单级升级推演（含最多 3 次整轮重抽与保底加权补点），与 fe_growth.level_up 逐位一致。
   */
  function levelUp(seed, growths, minStats, capped) {
    const ms = minStats == null ? 2 : Math.max(0, minStats | 0);
    const cap = Array.isArray(capped) && capped.length === 9 ? capped : null;
    const g = new Array(9);
    const candidates = [];
    for (let k = 0; k < 9; k++) {
      const di = INTERNAL_ORDER[k];
      const v = Math.max(0, (growths && growths[di]) || 0);
      g[k] = v;
      if (v >= 1 && !(cap && cap[di])) candidates.push(k);
    }
    const emptyOut = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (!candidates.length) {
      return { gains: emptyOut, gainNames: [], cnt: 0, rounds: 0, filledByFloor: [] };
    }

    const rng = createRng(seed);
    const floor = Math.min(ms, candidates.length);
    const target = Math.max(floor, 1);
    let gains = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    let rounds = 0;

    for (let attempt = 0; attempt < 4; attempt++) {
      rounds += 1;
      gains = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      let grown = 0;
      for (let ci = 0; ci < candidates.length; ci++) {
        const k = candidates[ci];
        const sure = Math.floor(g[k] / 100);
        const rem = g[k] % 100;
        let val = sure;
        if (rem > 0) {
          const roll = rng.next31() % 1000000;
          if (roll < rem * 10000) val += 1;
        }
        gains[k] = val;
        if (val > 0) grown += 1;
      }
      if (grown >= target || attempt === 3) break;
    }

    const filledByFloor = [];
    let grownCount = 0;
    for (let ci = 0; ci < candidates.length; ci++) {
      if (gains[candidates[ci]] > 0) grownCount += 1;
    }
    let missing = floor - grownCount;
    while (missing > 0) {
      let totalWeight = 0;
      const pool = [];
      for (let ci = 0; ci < candidates.length; ci++) {
        const k = candidates[ci];
        if (gains[k] === 0) {
          pool.push(k);
          totalWeight += 100 * g[k];
        }
      }
      if (totalWeight <= 0) break;
      let pick = rng.next31() % totalWeight;
      for (let pi = 0; pi < pool.length; pi++) {
        const k = pool[pi];
        pick -= 100 * g[k];
        if (pick < 0) {
          gains[k] = 1;
          filledByFloor.push(INTERNAL_ORDER[k]);
          break;
        }
      }
      missing -= 1;
    }

    const disp = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    let cnt = 0;
    for (let k = 0; k < 9; k++) {
      disp[INTERNAL_ORDER[k]] = gains[k];
      cnt += gains[k];
    }
    return {
      gains: disp,
      gainNames: formatGainNames(disp),
      cnt,
      rounds,
      filledByFloor,
    };
  }

  function scoreVec(gains, weights) {
    if (!Array.isArray(weights) || weights.length !== 9) return gains.reduce((a, b) => a + b, 0);
    let s = 0;
    for (let i = 0; i < 9; i++) s += (gains[i] || 0) * (weights[i] || 0);
    return s;
  }

  /**
   * 预处理观星记录列表为高效求解步骤（支持普通升级、同级换职对照 sameSeedAsPrev、考试/未记录空步 skip）。
   */
  function prepareSolveSteps(observations, growthData, charName, opts) {
    const o = opts || {};
    const mountId = o.mountId || null;
    const mountLevel = Number(o.mountLevel || 0);
    const baseLv = Number(o.startLevel || 1);
    const out = [];
    let curLv = baseLv;
    let seedOffset = 0;

    for (let i = 0; i < (observations || []).length; i++) {
      const raw = observations[i] || {};
      const sameSeed = i > 0 && Boolean(raw.sameSeedAsPrev);
      const advanceBefore = i > 0 && !sameSeed;
      if (advanceBefore) seedOffset += 1;

      const isSkip = Boolean(raw.skip) || !raw.cls;
      const lv = raw.lv != null && Number.isFinite(Number(raw.lv)) ? Number(raw.lv) : curLv;

      if (isSkip) {
        out.push({
          idx: i,
          seedOffset,
          advanceBefore,
          skip: true,
          cls: raw.cls || "",
          lv,
          growths: null,
          internalGrowths: null,
          obsBits: null,
          obsVec: null,
          target: 1,
        });
        continue;
      }

      const growths = Array.isArray(raw.growths) && raw.growths.length === 9
        ? raw.growths.map(x => Math.max(0, Number(x) || 0))
        : calcEffectiveGrowth(growthData, charName, raw.cls, lv, mountId, mountLevel, raw.extra);
      if (!growths) {
        throw new Error(`找不到角色「${charName}」或职业「${raw.cls}」的成长率数据`);
      }
      const obsVec = parseGainsVector(raw.gains);
      const internalGrowths = new Array(9);
      const obsBits = new Array(9);
      let candCount = 0;
      for (let k = 0; k < 9; k++) {
        const di = INTERNAL_ORDER[k];
        internalGrowths[k] = growths[di];
        if (growths[di] >= 1) candCount += 1;
        obsBits[k] = obsVec[di] > 0 ? 1 : 0;
      }
      const ms = o.minStats == null ? 2 : Math.max(0, o.minStats | 0);
      const target = Math.max(Math.min(ms, candCount), 1);

      out.push({
        idx: i,
        seedOffset,
        advanceBefore,
        skip: false,
        cls: raw.cls,
        lv,
        growths,
        internalGrowths,
        obsBits,
        obsVec,
        target,
      });
      if (!sameSeed) curLv = lv + 1;
    }
    return out;
  }

  function countPreparedMismatches(seed0, preparedSteps, minStats, tolerance) {
    let cur = seed0 & MASK31;
    let miss = 0;
    const tol = Math.max(0, tolerance | 0);
    for (let i = 0; i < preparedSteps.length; i++) {
      const st = preparedSteps[i];
      if (st.advanceBefore) cur = nextSeed(cur);
      if (st.skip || !st.growths) continue;
      const res = levelUp(cur, st.growths, minStats);
      for (let j = 0; j < 9; j++) {
        if ((res.gains[j] > 0) !== (st.obsVec[j] > 0)) {
          miss += 1;
          if (miss > tol) return -1;
        }
      }
    }
    return miss;
  }

  function firstRoundPossible(seed, step, tolerance) {
    const g = step.internalGrowths;
    const obs = step.obsBits;
    const target = step.target;
    let x = spread32(seed, 0);
    let y = spread32(x, 1);
    let z = spread32(y, 2);
    let w = spread32(z, 3);
    let grown = 0;
    let miss = 0;

    for (let k = 0; k < 9; k++) {
      const gk = g[k];
      if (gk < 1) {
        if (obs[k]) {
          miss += 1;
          if (miss > tolerance && grown >= target) return false;
        }
        continue;
      }
      const sure = gk >= 100 ? Math.floor(gk / 100) : 0;
      const rem = gk >= 100 ? (gk % 100) : gk;
      let up = sure > 0 ? 1 : 0;
      if (rem > 0) {
        const t = x ^ (x << 11);
        const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
        x = y; y = z; z = w; w = r;
        if (((r & MASK31) % 1000000) < rem * 10000) up = 1;
      }
      grown += up;
      if (up !== obs[k]) miss += 1;
      if (miss > tolerance && grown >= target) return false;
    }
    return miss <= tolerance || grown < target;
  }

  /**
   * 在 [startSeed, endSeed) 区间内暴力筛选满足所有观星记录的 31 位种子。
   * 当第 0 步前面存在 skip 步时，直接搜索首个有效记录处的种子，返回结果包含 seedAtFirstUsable 与 seedAfterAll。
   */
  function searchSeedRange(startSeed, endSeed, preparedSteps, minStats, tolerance, maxResults) {
    const usable = preparedSteps.filter(st => !st.skip && st.growths);
    if (!usable.length) return [];
    const firstUsableIdx = preparedSteps.indexOf(usable[0]);
    const sliced = preparedSteps.slice(firstUsableIdx).map((st, idx) => ({
      ...st,
      advanceBefore: idx === 0 ? false : st.advanceBefore,
    }));
    const prefilterLimit = Math.min(sliced.length, 6);
    const tol = Math.max(0, tolerance | 0);
    const limit = maxResults || 200;
    const ms = minStats == null ? 2 : Math.max(0, minStats | 0);

    // 针对第 0 步展开 9 维常数以加速内层热循环
    const s0Step = sliced[0];
    const g0 = s0Step.internalGrowths;
    const o0 = s0Step.obsBits;
    const target0 = s0Step.target;
    const allNormal0 = g0.every(v => v >= 1 && v < 100);
    const thr0 = g0.map(v => (v % 100) * 10000);

    const found = [];
    const end = Math.min(TOTAL_SEEDS, Math.floor(Number(endSeed) || 0));
    for (let s = Math.max(0, Math.floor(Number(startSeed) || 0)); s < end; s++) {
      let pass0 = false;
      if (allNormal0) {
        let x = spread32(s, 0);
        let y = spread32(x, 1);
        let z = spread32(y, 2);
        let w = spread32(z, 3);
        let grown = 0, miss = 0, t = 0, r = 0, up = 0;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[0] ? 1 : 0; grown += up; miss += up ^ o0[0];

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[1] ? 1 : 0; grown += up; miss += up ^ o0[1];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[2] ? 1 : 0; grown += up; miss += up ^ o0[2];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[3] ? 1 : 0; grown += up; miss += up ^ o0[3];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[4] ? 1 : 0; grown += up; miss += up ^ o0[4];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[5] ? 1 : 0; grown += up; miss += up ^ o0[5];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[6] ? 1 : 0; grown += up; miss += up ^ o0[6];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[7] ? 1 : 0; grown += up; miss += up ^ o0[7];
        if (miss > tol && grown >= target0) continue;

        t = x ^ (x << 11); r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19)); x = y; y = z; z = w; w = r;
        up = ((r & MASK31) % 1000000) < thr0[8] ? 1 : 0; grown += up; miss += up ^ o0[8];
        pass0 = miss <= tol || grown < target0;
      } else {
        pass0 = firstRoundPossible(s, s0Step, tol);
      }
      if (!pass0) continue;

      // 多步粗筛
      let cur = s;
      let maybe = true;
      for (let pi = 1; pi < prefilterLimit; pi++) {
        const st = sliced[pi];
        if (st.advanceBefore) cur = nextSeed(cur);
        if (st.skip || !st.growths) continue;
        if (!firstRoundPossible(cur, st, tol)) {
          maybe = false;
          break;
        }
      }
      if (!maybe) continue;

      // 完整重抽+保底核对
      const miss = countPreparedMismatches(s, sliced, ms, tol);
      if (miss >= 0) {
        const consumedSeeds = sliced.reduce((acc, st) => acc + (st.advanceBefore ? 1 : 0), 0) + 1;
        found.push({
          seed: s,
          seedAfter: advanceSeed(s, consumedSeeds),
          mismatches: miss,
          consumedSeeds,
        });
        if (found.length >= limit) break;
      }
    }
    return found;
  }

  /**
   * 已知种子快速定位（<1ms）：在 seed0 往后 0..maxOffset 步内匹配当前观星记录，立刻发现是否错位或考了几次试。
   */
  function locateInSeedChain(seed0, observations, growthData, charName, opts) {
    if (seed0 == null || !Number.isFinite(Number(seed0))) return [];
    const o = opts || {};
    const maxOffset = o.maxOffset != null ? Math.max(0, o.maxOffset | 0) : 60;
    const ms = o.minStats == null ? 2 : Math.max(0, o.minStats | 0);
    const tol = o.tolerance != null ? Math.max(0, o.tolerance | 0) : 0;
    const prepared = prepareSolveSteps(observations, growthData, charName, o);
    if (!prepared.some(st => !st.skip && st.growths)) return [];

    const matches = [];
    let cur = Number(seed0) & MASK31;
    for (let off = 0; off <= maxOffset; off++) {
      const miss = countPreparedMismatches(cur, prepared, ms, tol);
      if (miss >= 0) {
        const consumed = prepared.reduce((acc, st) => acc + (st.advanceBefore ? 1 : 0), 0) + 1;
        matches.push({
          offset: off,
          seedAtOffset: cur,
          seedAfter: advanceSeed(cur, consumed),
          mismatches: miss,
          consumedSeeds: consumed,
        });
      }
      cur = nextSeed(cur);
    }
    matches.sort((a, b) => (a.mismatches - b.mismatches) || (a.offset - b.offset));
    return matches;
  }

  /**
   * 从任意 31 位种子向后推演未来 N 步（支持每步自由切换职业、标记考试/跳过、同级全职业加点对比）。
   */
  function forecastSeeds(seed0, growthData, charName, opts) {
    if (seed0 == null || !Number.isFinite(Number(seed0))) return [];
    const o = opts || {};
    const count = Math.max(1, Math.min(60, Number(o.stepsCount || 20)));
    const startLv = Number(o.startLevel || 1);
    const defaultClass = o.defaultClass || "平民";
    const overrides = o.stepOverrides || {};
    const compareClasses = Array.isArray(o.compareClasses) && o.compareClasses.length
      ? [...new Set([defaultClass, ...o.compareClasses])]
      : [defaultClass];
    const ms = o.minStats == null ? 2 : Math.max(0, o.minStats | 0);
    const mountId = o.mountId || null;
    const mountLevel = Number(o.mountLevel || 0);
    const weights = Array.isArray(o.weights) && o.weights.length === 9 ? o.weights : null;

    const rows = [];
    let curSeed = Number(seed0) & MASK31;
    let lv = startLv;
    let activeCls = defaultClass;

    for (let idx = 0; idx < count; idx++) {
      const ov = overrides[idx] || {};
      const action = ov.action === "exam" ? "exam" : (ov.action === "skip" ? "skip" : "level");
      const cls = ov.cls || activeCls;
      if (action === "level") activeCls = cls;

      const rollPct = examRollPct(curSeed);
      const clsPool = [...new Set([cls, ...compareClasses])];
      const byKey = new Map();
      let mainRes = null;

      for (const cName of clsPool) {
        const g = calcEffectiveGrowth(growthData, charName, cName, lv, mountId, mountLevel);
        if (!g) continue;
        const lu = levelUp(curSeed, g, ms);
        const sc = scoreVec(lu.gains, weights);
        if (cName === cls) mainRes = { ...lu, score: sc, growths: g };
        const key = lu.gains.join(",");
        if (!byKey.has(key)) {
          byKey.set(key, { classes: [cName], gains: lu.gains, gainNames: lu.gainNames, cnt: lu.cnt, score: sc, rounds: lu.rounds });
        } else {
          byKey.get(key).classes.push(cName);
        }
      }
      const groups = [...byKey.values()].sort((a, b) => (b.score - a.score) || (b.cnt - a.cnt));
      if (!mainRes) {
        const g = calcEffectiveGrowth(growthData, charName, defaultClass, lv, mountId, mountLevel) || [0,0,0,0,0,0,0,0,0];
        const lu = levelUp(curSeed, g, ms);
        mainRes = { ...lu, score: scoreVec(lu.gains, weights), growths: g };
      }

      rows.push({
        idx,
        seed: curSeed,
        lv,
        toLv: action === "level" ? lv + 1 : null,
        action,
        cls,
        examRollPct: rollPct,
        gains: mainRes.gains,
        gainNames: mainRes.gainNames,
        cnt: mainRes.cnt,
        score: mainRes.score,
        rounds: mainRes.rounds,
        filledByFloor: mainRes.filledByFloor,
        groups,
        bestGroup: groups[0] || null,
      });

      if (action === "level") lv += 1;
      curSeed = nextSeed(curSeed);
    }
    return rows;
  }

  /**
   * 估算给定观星记录数在 2^31 空间中的理论期望候选数（帮助用户判断是否需要多观星 1~2 级）。
   */
  function estimateExpectedCandidates(observations, growthData, charName, opts) {
    const usable = (observations || []).filter(r => r && !r.skip && r.cls);
    if (!usable.length) return { usableCount: 0, expectedCandidates: TOTAL_SEEDS, recommendation: "请至少录入 4~5 级连续观星（或同级多职业对照）再全空间反推。" };
    const o = opts || {};
    let prob = 1;
    let curLv = Number(o.startLevel || 1);
    for (const r of usable) {
      const lv = r.lv != null ? Number(r.lv) : curLv;
      const g = calcEffectiveGrowth(growthData, charName, r.cls, lv, o.mountId, o.mountLevel);
      if (!g) continue;
      const vec = parseGainsVector(r.gains);
      for (let i = 0; i < 9; i++) {
        const rem = (g[i] % 100) / 100;
        const sure = Math.floor(g[i] / 100);
        if (sure > 0 && vec[i] === 0) { prob *= 0.0001; continue; }
        if (rem <= 0) continue;
        prob *= vec[i] > 0 ? rem : (1 - rem);
      }
      if (!r.sameSeedAsPrev) curLv = lv + 1;
    }
    const exp = TOTAL_SEEDS * prob;
    let rec = "候选数已接近唯一，可以直接开始全空间反推！";
    if (exp > 500) rec = "当前约束偏少，反推可能出现大量候选种子；建议再多观星 2~3 级（或同级换职业多看一次）。";
    else if (exp > 10) rec = "已接近唯一解，再补 1 级观星或同级换职业对照基本可锁定唯一 31 位种子。";
    return {
      usableCount: usable.length,
      expectedCandidates: exp < 0.01 ? 0.01 : Math.round(exp * 100) / 100,
      recommendation: rec,
    };
  }

  return {
    STATS,
    INTERNAL_ORDER,
    MASK31,
    TOTAL_SEEDS,
    spread32,
    createRng,
    nextSeed,
    advanceSeed,
    examRoll,
    examRollPct,
    formatGainNames,
    parseGainsVector,
    calcEffectiveGrowth,
    levelUp,
    scoreVec,
    prepareSolveSteps,
    countPreparedMismatches,
    firstRoundPossible,
    searchSeedRange,
    locateInSeedChain,
    forecastSeeds,
    estimateExpectedCandidates,
  };
});
