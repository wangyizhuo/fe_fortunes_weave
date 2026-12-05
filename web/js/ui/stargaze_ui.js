/* 离线观星算乱数交互控制器与多核 Web Worker 调度器（支持全 64 角色 × 86 职业 × 27 坐骑，阵容内优先快捷操作） */
(function (root) {
  const SL = root.FE.stargazeLogic;
  const U = root.FE.utils;

  function createController(opts) {
    const o = opts || {};
    const getRouteData = typeof o.getRouteData === "function" ? o.getRouteData : () => null;
    const store = o.store;
    const onRender = typeof o.onRender === "function" ? o.onRender : () => {};
    const openSyncPanel = typeof o.openSyncPanel === "function" ? o.openSyncPanel : () => {};

    let activeWorkers = [];
    let activeRunId = 0;

    const sgState = {
      initialized: false,
      charName: "",
      charQuery: "",
      startLevel: 1,
      curClass: "平民",
      seedInput: "",
      minStats: 2,
      mountId: "",
      mountLevel: 0,
      mountByType: {},
      stepsCount: 20,
      compareMode: "owned", // owned | basic_mid | adv | master | mounted | all
      compareClasses: ["平民"],
      stepOverrides: {},
      observations: [],
      tolerance: 0,
      rangeStart: 0,
      rangeEnd: SL.TOTAL_SEEDS,
      locateResult: null,
      feedback: "",
      feedbackWarn: false,
      solver: {
        running: false,
        done: false,
        workerCount: 0,
        scanned: 0,
        total: SL.TOTAL_SEEDS,
        speedMps: 0,
        etaSec: null,
        elapsedSec: 0,
        matches: [],
        truncated: false,
        error: "",
      },
    };

    function getPayload() {
      const rd = getRouteData();
      return (rd && rd.stargaze) || null;
    }

    function buildDefaultMountByType(payload) {
      const map = {};
      const rmList = (payload && payload.rosterMounts) || [];
      for (const rm of rmList) {
        if (rm && rm.type && rm.id && !map[rm.type]) {
          map[rm.type] = { id: rm.id, level: Number(rm.bondLevel || 1) };
        }
      }
      return map;
    }

    function defaultBondForMount(mountId, payload) {
      const rm = ((payload && payload.rosterMounts) || []).find(x => x.id === mountId);
      return rm ? Number(rm.bondLevel || 1) : 1;
    }

    function stopWorkers(markCancelled) {
      activeRunId += 1;
      for (const w of activeWorkers) {
        try {
          w.postMessage({ type: "cancel" });
          w.terminate();
        } catch (_) {}
      }
      activeWorkers = [];
      if (markCancelled && sgState.solver.running) {
        sgState.solver.running = false;
        sgState.solver.done = true;
        sgState.solver.error = "已手动停止搜索";
        onRender();
      }
    }

    function loadCharacter(charName, optsLoad) {
      const payload = getPayload();
      if (!payload || !payload.growthData) return;
      const gd = payload.growthData;
      const presets = payload.presets || [];
      const preset = presets.find(p => p.name === charName) || null;
      const savedMap = (store && store.state && store.state.stargazeSaved) || {};

      stopWorkers(false);

      const fallbackName = preset
        ? preset.name
        : (gd.characters[charName] ? charName : ((presets[0] && presets[0].name) || Object.keys(gd.characters)[0] || ""));

      sgState.initialized = true;
      sgState.charName = fallbackName;
      sgState.locateResult = null;
      sgState.feedback = "";
      sgState.feedbackWarn = false;
      sgState.stepOverrides = {};
      sgState.solver = {
        running: false,
        done: false,
        workerCount: 0,
        scanned: 0,
        total: SL.TOTAL_SEEDS,
        speedMps: 0,
        etaSec: null,
        elapsedSec: 0,
        matches: [],
        truncated: false,
        error: "",
      };

      const pObj = presets.find(p => p.name === fallbackName) || null;
      const sObj = savedMap[fallbackName] || null;
      const ignoreSaved = optsLoad && optsLoad.ignoreSaved;

      const lv = (!ignoreSaved && sObj && sObj.level != null) ? sObj.level : ((pObj && pObj.level) || 1);
      const cls = (!ignoreSaved && sObj && sObj.curClass) ? sObj.curClass : ((pObj && pObj.curClass) || "平民");
      const seedVal = (!ignoreSaved && sObj && (sObj.seedAfter != null || sObj.seed != null))
        ? (sObj.seedAfter != null ? sObj.seedAfter : sObj.seed)
        : (pObj && pObj.seed != null ? pObj.seed : null);

      sgState.startLevel = Number(lv) || 1;
      sgState.curClass = gd.classes[cls] ? cls : "平民";
      sgState.seedInput = seedVal != null ? String(seedVal) : "";
      sgState.minStats = (!ignoreSaved && sObj && sObj.minStats != null) ? Number(sObj.minStats) : 2;

      if (!ignoreSaved && sObj && sObj.mountId != null) {
        sgState.mountId = sObj.mountId;
        sgState.mountLevel = Number(sObj.mountLevel || 0);
      } else if (pObj && pObj.mount && pObj.mount.id) {
        sgState.mountId = pObj.mount.id;
        sgState.mountLevel = Number(pObj.mount.bondLevel || 0);
      } else {
        sgState.mountId = "";
        sgState.mountLevel = 0;
      }

      if (!Object.keys(sgState.mountByType || {}).length) {
        sgState.mountByType = buildDefaultMountByType(payload);
      }

      const ownedPool = (pObj && Array.isArray(pObj.owned) && pObj.owned.length)
        ? pObj.owned.filter(c => gd.classes[c])
        : [sgState.curClass];
      sgState.compareClasses = [...new Set([sgState.curClass, ...ownedPool])];
      // 阵容内角色默认聚焦已有职业对比，非阵容角色默认带初级+中级方便立即试用全职业推演
      sgState.compareMode = pObj ? "owned" : "basic_mid";

      const rawObs = (!ignoreSaved && sObj && Array.isArray(sObj.observations) && sObj.observations.length)
        ? sObj.observations
        : ((pObj && Array.isArray(pObj.observed) && pObj.observed.length) ? pObj.observed : []);

      if (rawObs.length) {
        sgState.observations = rawObs.map((r, i) => ({
          cls: (r.cls && gd.classes[r.cls]) ? r.cls : sgState.curClass,
          lv: r.lv != null ? Number(r.lv) : (sgState.startLevel + i),
          gains: SL.parseGainsVector(r.gains),
          sameSeedAsPrev: Boolean(r.sameSeedAsPrev),
          skip: Boolean(r.skip),
          mountId: r.mountId !== undefined ? r.mountId : "__global__",
          mountLevel: Number(r.mountLevel || 0),
          note: r.note || "",
        }));
      } else {
        sgState.observations = [{
          cls: sgState.curClass,
          lv: sgState.startLevel,
          gains: [0, 0, 0, 0, 0, 0, 0, 0, 0],
          sameSeedAsPrev: false,
          skip: false,
          mountId: "__global__",
          mountLevel: 0,
          note: "",
        }];
      }
    }

    function ensureInit() {
      if (sgState.initialized) return;
      const payload = getPayload();
      if (!payload || !payload.presets || !payload.presets.length) return;
      const rd = getRouteData();
      const focusSlug = store && store.state ? store.state.focus : "";
      let initName = payload.presets[0].name;
      if (focusSlug && rd && Array.isArray(rd.chars)) {
        const hit = rd.chars.find(c => U.slug(c) === focusSlug);
        if (hit) initName = hit.name;
      }
      loadCharacter(initName);
    }

    function setCharQuery(q) {
      sgState.charQuery = String(q || "");
      onRender();
    }

    function saveCurrentToStore(originSeedOverride, afterSeedOverride) {
      if (!store || !sgState.charName) return;
      const seedClean = sgState.seedInput !== "" && /^\d+$/.test(String(sgState.seedInput).trim())
        ? Number(String(sgState.seedInput).trim())
        : null;
      const obsCompact = sgState.observations.map(r => {
        const row = {
          cls: r.cls,
          lv: r.lv,
          gains: SL.formatGainNames(SL.parseGainsVector(r.gains)),
          sameSeedAsPrev: Boolean(r.sameSeedAsPrev),
          skip: Boolean(r.skip),
          note: r.note || "",
        };
        if (r.mountId !== undefined && r.mountId !== "__global__") {
          row.mountId = r.mountId;
          row.mountLevel = Number(r.mountLevel || 0);
        }
        return row;
      });
      store.saveStargaze(sgState.charName, {
        level: sgState.startLevel,
        curClass: sgState.curClass,
        seed: originSeedOverride != null ? originSeedOverride : seedClean,
        seedAfter: afterSeedOverride != null ? afterSeedOverride : seedClean,
        mountId: sgState.mountId || "",
        mountLevel: sgState.mountLevel || 0,
        minStats: sgState.minStats,
        observations: obsCompact,
      });
      sgState.feedback = `✓ 已将「${sgState.charName}」的离线观星记录与种子保存到本机，并同步至顶部「离线同步中心」。`;
      sgState.feedbackWarn = false;
      onRender();
    }

    function runFastLocate() {
      const payload = getPayload();
      if (!payload || !payload.growthData) return;
      const seedStr = String(sgState.seedInput || "").trim();
      if (!/^\d+$/.test(seedStr)) {
        sgState.feedback = "请先填入已知的 31 位整数种子，再使用快速定位。";
        sgState.feedbackWarn = true;
        onRender();
        return;
      }
      const baseSeed = Number(seedStr);
      try {
        const matches = SL.locateInSeedChain(baseSeed, sgState.observations, payload.growthData, sgState.charName, {
          startLevel: sgState.startLevel,
          mountId: sgState.mountId || "",
          mountLevel: sgState.mountLevel || 0,
          mountByType: sgState.mountByType,
          minStats: sgState.minStats,
          tolerance: sgState.tolerance,
          maxOffset: 60,
        });
        sgState.locateResult = { baseSeed, matches };
        sgState.feedback = "";
        sgState.feedbackWarn = false;
      } catch (err) {
        sgState.feedback = "快速定位失败：" + (err && err.message ? err.message : String(err));
        sgState.feedbackWarn = true;
      }
      onRender();
    }

    function updateProgressDom() {
      const sv = sgState.solver;
      const pct = sv.total > 0 ? Math.min(100, (sv.scanned / sv.total) * 100) : 0;
      const bar = document.querySelector("#view [data-sg-prog-bar]");
      const txt = document.querySelector("#view [data-sg-prog-txt]");
      if (bar) bar.style.width = pct.toFixed(1) + "%";
      if (txt && sv.running) {
        const fmtN = n => (n >= 1e8 ? (n / 1e8).toFixed(2) + " 亿" : (n >= 1e4 ? (n / 1e4).toFixed(1) + " 万" : String(n)));
        txt.textContent = `多核并行扫描中（${sv.workerCount || 1} 线程）· ${pct.toFixed(1)}% · ${fmtN(sv.scanned)} / ${fmtN(sv.total)}${sv.speedMps ? ` · ${sv.speedMps.toFixed(1)} M/秒` : ""}${sv.etaSec != null ? ` · 预计还剩 ${Math.ceil(sv.etaSec)} 秒` : ""}`;
      }
    }

    function startFullSolve() {
      const payload = getPayload();
      if (!payload || !payload.growthData) return;
      let prepared;
      try {
        prepared = SL.prepareSolveSteps(sgState.observations, payload.growthData, sgState.charName, {
          startLevel: sgState.startLevel,
          mountId: sgState.mountId || "",
          mountLevel: sgState.mountLevel || 0,
          mountByType: sgState.mountByType,
          minStats: sgState.minStats,
        });
      } catch (err) {
        sgState.feedback = err && err.message ? err.message : String(err);
        sgState.feedbackWarn = true;
        onRender();
        return;
      }
      if (!prepared.some(st => !st.skip && st.growths)) {
        sgState.feedback = "请至少录入 1 条有效的观星升级记录后再反推。";
        sgState.feedbackWarn = true;
        onRender();
        return;
      }

      stopWorkers(false);
      const runId = ++activeRunId;
      const rStart = Math.max(0, Math.min(SL.TOTAL_SEEDS - 1, Math.floor(Number(sgState.rangeStart) || 0)));
      const rEnd = Math.max(rStart + 1, Math.min(SL.TOTAL_SEEDS, Math.floor(Number(sgState.rangeEnd) || SL.TOTAL_SEEDS)));
      const total = rEnd - rStart;
      const hw = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
      const maxWorkers = total < 1000000 ? 1 : Math.min(8, Math.max(2, hw));
      const maxResults = 100;
      const startedAt = performance.now();

      sgState.feedback = "";
      sgState.feedbackWarn = false;
      sgState.solver = {
        running: true,
        done: false,
        workerCount: maxWorkers,
        scanned: 0,
        total,
        speedMps: 0,
        etaSec: null,
        elapsedSec: 0,
        matches: [],
        truncated: false,
        error: "",
      };
      onRender();

      const canUseWorker = typeof Worker === "function" && location.protocol !== "file:";
      if (!canUseWorker) {
        runFallbackChunked(runId, rStart, rEnd, prepared, maxResults, startedAt);
        return;
      }

      const perWorker = Math.ceil(total / maxWorkers);
      const progressByWorker = new Array(maxWorkers).fill(0);
      let doneWorkers = 0;
      let lastHitRender = 0;

      try {
        for (let wi = 0; wi < maxWorkers; wi++) {
          const ws = rStart + wi * perWorker;
          const we = Math.min(rEnd, ws + perWorker);
          if (ws >= we) {
            doneWorkers += 1;
            continue;
          }
          const worker = new Worker("./js/workers/stargaze_worker.js");
          activeWorkers.push(worker);
          worker.onmessage = ev => {
            if (runId !== activeRunId) return;
            const d = ev.data || {};
            if (d.type === "progress") {
              progressByWorker[wi] = d.processed || 0;
              const scanned = progressByWorker.reduce((a, b) => a + b, 0);
              const elapsed = Math.max(0.001, (performance.now() - startedAt) / 1000);
              const speedMps = (scanned / 1e6) / elapsed;
              sgState.solver.scanned = scanned;
              sgState.solver.elapsedSec = elapsed;
              sgState.solver.speedMps = speedMps;
              sgState.solver.etaSec = speedMps > 0 ? Math.max(0, (total - scanned) / (speedMps * 1e6)) : null;

              let addedHit = false;
              if (Array.isArray(d.matches) && d.matches.length) {
                for (const m of d.matches) {
                  if (sgState.solver.matches.length < maxResults) {
                    sgState.solver.matches.push(m);
                    addedHit = true;
                  } else {
                    sgState.solver.truncated = true;
                  }
                }
                sgState.solver.matches.sort((a, b) => (a.mismatches - b.mismatches) || (a.seed - b.seed));
              }
              if (sgState.solver.truncated) {
                finishWorkers(runId, startedAt);
                return;
              }
              const now = performance.now();
              if (addedHit && now - lastHitRender > 250) {
                lastHitRender = now;
                onRender();
              } else {
                updateProgressDom();
              }
            } else if (d.type === "done") {
              progressByWorker[wi] = d.processed || (we - ws);
              doneWorkers += 1;
              if (doneWorkers >= maxWorkers) {
                finishWorkers(runId, startedAt);
              }
            }
          };
          worker.onerror = () => {
            if (runId !== activeRunId) return;
            stopWorkers(false);
            const fallbackId = ++activeRunId;
            sgState.solver.workerCount = 1;
            sgState.solver.scanned = 0;
            sgState.solver.matches = [];
            runFallbackChunked(fallbackId, rStart, rEnd, prepared, maxResults, startedAt);
          };
          worker.postMessage({
            type: "start",
            workerId: wi,
            start: ws,
            end: we,
            chunkSize: Math.min(1 << 21, Math.max(1 << 16, Math.ceil((we - ws) / 16))),
            preparedSteps: prepared,
            minStats: sgState.minStats,
            tolerance: sgState.tolerance,
            maxResults,
          });
        }
      } catch (_) {
        stopWorkers(false);
        const fallbackId = ++activeRunId;
        sgState.solver.workerCount = 1;
        runFallbackChunked(fallbackId, rStart, rEnd, prepared, maxResults, startedAt);
      }
    }

    function finishWorkers(runId, startedAt) {
      if (runId !== activeRunId) return;
      for (const w of activeWorkers) {
        try { w.terminate(); } catch (_) {}
      }
      activeWorkers = [];
      sgState.solver.running = false;
      sgState.solver.done = true;
      sgState.solver.elapsedSec = (performance.now() - startedAt) / 1000;
      sgState.solver.etaSec = 0;
      onRender();
    }

    function runFallbackChunked(runId, rStart, rEnd, prepared, maxResults, startedAt) {
      let cur = rStart;
      const total = rEnd - rStart;
      const chunk = 1 << 19;
      function tick() {
        if (runId !== activeRunId) return;
        const next = Math.min(rEnd, cur + chunk);
        const hits = SL.searchSeedRange(cur, next, prepared, sgState.minStats, sgState.tolerance, Math.max(1, maxResults - sgState.solver.matches.length));
        for (const m of hits) {
          if (sgState.solver.matches.length < maxResults) sgState.solver.matches.push(m);
          else sgState.solver.truncated = true;
        }
        cur = next;
        const scanned = cur - rStart;
        const elapsed = Math.max(0.001, (performance.now() - startedAt) / 1000);
        const speedMps = (scanned / 1e6) / elapsed;
        sgState.solver.scanned = scanned;
        sgState.solver.elapsedSec = elapsed;
        sgState.solver.speedMps = speedMps;
        sgState.solver.etaSec = speedMps > 0 ? Math.max(0, (total - scanned) / (speedMps * 1e6)) : null;

        if (cur >= rEnd || sgState.solver.truncated) {
          sgState.solver.matches.sort((a, b) => (a.mismatches - b.mismatches) || (a.seed - b.seed));
          sgState.solver.running = false;
          sgState.solver.done = true;
          sgState.solver.etaSec = 0;
          onRender();
          return;
        }
        updateProgressDom();
        setTimeout(tick, 0);
      }
      setTimeout(tick, 0);
    }

    function handleClick(e) {
      const presetBtn = e.target.closest("[data-sg-preset]");
      if (presetBtn) {
        loadCharacter(presetBtn.dataset.sgPreset);
        onRender();
        return true;
      }
      if (e.target.closest("[data-sg-char-q-clear]")) {
        sgState.charQuery = "";
        onRender();
        return true;
      }
      const qClsBtn = e.target.closest("[data-sg-quick-cls]");
      if (qClsBtn) {
        const clsName = qClsBtn.dataset.sgQuickCls;
        sgState.curClass = clsName;
        if (!sgState.compareClasses.includes(clsName)) {
          sgState.compareClasses = [clsName, ...sgState.compareClasses];
        }
        onRender();
        return true;
      }
      const qMountBtn = e.target.closest("[data-sg-quick-mount]");
      if (qMountBtn) {
        const mId = qMountBtn.dataset.sgQuickMount || "";
        const mLv = Number(qMountBtn.dataset.sgQuickBond || 0);
        sgState.mountId = mId;
        sgState.mountLevel = mId ? (mLv || defaultBondForMount(mId, getPayload())) : 0;
        const payload = getPayload();
        const mObj = mId && payload && payload.growthData && payload.growthData.mounts ? payload.growthData.mounts[mId] : null;
        if (mObj && mObj.type) {
          sgState.mountByType = {
            ...(sgState.mountByType || {}),
            [mObj.type]: { id: mId, level: sgState.mountLevel },
          };
        }
        sgState.locateResult = null;
        onRender();
        return true;
      }
      const delSaved = e.target.closest("[data-sg-del-saved]");
      if (delSaved) {
        const nm = delSaved.dataset.sgDelSaved;
        if (store) store.deleteStargaze(nm);
        if (nm === sgState.charName) loadCharacter(nm, { ignoreSaved: true });
        sgState.feedback = `已移除「${nm}」的本机观星保存。`;
        sgState.feedbackWarn = false;
        onRender();
        return true;
      }
      if (e.target.closest("[data-sg-open-sync]")) {
        openSyncPanel(true);
        return true;
      }
      if (e.target.closest("[data-sg-save-local]")) {
        saveCurrentToStore();
        return true;
      }
      const stepBtn = e.target.closest("[data-sg-seed-step]");
      if (stepBtn) {
        const s = String(sgState.seedInput || "").trim();
        if (/^\d+$/.test(s)) {
          sgState.seedInput = String(SL.advanceSeed(Number(s), Number(stepBtn.dataset.sgSeedStep) || 1));
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (e.target.closest("[data-sg-seed-reset]")) {
        const payload = getPayload();
        const preset = payload && (payload.presets || []).find(p => p.name === sgState.charName);
        if (preset && preset.seed != null) {
          sgState.seedInput = String(preset.seed);
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      const chipBtn = e.target.closest("[data-sg-chip]");
      if (chipBtn) {
        const [rowStr, statStr] = chipBtn.dataset.sgChip.split(":");
        const ri = parseInt(rowStr, 10);
        const si = parseInt(statStr, 10);
        if (sgState.observations[ri] && si >= 0 && si < 9) {
          const vec = SL.parseGainsVector(sgState.observations[ri].gains);
          vec[si] = vec[si] > 0 ? 0 : 1;
          sgState.observations[ri].gains = vec;
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      const addObs = e.target.closest("[data-sg-obs-add]");
      if (addObs) {
        const kind = addObs.dataset.sgObsAdd;
        const last = sgState.observations[sgState.observations.length - 1];
        const nextLv = last
          ? (kind === "same" || last.skip ? last.lv : (Number(last.lv || sgState.startLevel) + 1))
          : sgState.startLevel;
        let nextCls = (last && last.cls) || sgState.curClass;
        if (kind === "same") {
          const payload = getPayload();
          const preset = payload && (payload.presets || []).find(p => p.name === sgState.charName);
          const owned = (preset && preset.owned) || [];
          const alt = owned.find(c => c !== nextCls);
          if (alt) nextCls = alt;
        }
        sgState.observations.push({
          cls: nextCls,
          lv: nextLv,
          gains: [0, 0, 0, 0, 0, 0, 0, 0, 0],
          sameSeedAsPrev: kind === "same" && sgState.observations.length > 0,
          skip: kind === "skip",
          mountId: "__global__",
          mountLevel: 0,
          note: "",
        });
        sgState.locateResult = null;
        onRender();
        return true;
      }
      const delObs = e.target.closest("[data-sg-obs-del]");
      if (delObs) {
        const ri = parseInt(delObs.dataset.sgObsDel, 10);
        if (sgState.observations.length > 1 && ri >= 0 && ri < sgState.observations.length) {
          sgState.observations.splice(ri, 1);
          if (sgState.observations[0]) sgState.observations[0].sameSeedAsPrev = false;
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (e.target.closest("[data-sg-obs-clear]")) {
        sgState.observations = [{
          cls: sgState.curClass,
          lv: sgState.startLevel,
          gains: [0, 0, 0, 0, 0, 0, 0, 0, 0],
          sameSeedAsPrev: false,
          skip: false,
          mountId: "__global__",
          mountLevel: 0,
          note: "",
        }];
        sgState.locateResult = null;
        onRender();
        return true;
      }
      if (e.target.closest("[data-sg-locate]")) {
        runFastLocate();
        return true;
      }
      if (e.target.closest("[data-sg-solve-full]")) {
        startFullSolve();
        return true;
      }
      if (e.target.closest("[data-sg-solve-stop]")) {
        stopWorkers(true);
        return true;
      }
      if (e.target.closest("[data-sg-range-reset]")) {
        sgState.rangeStart = 0;
        sgState.rangeEnd = SL.TOTAL_SEEDS;
        onRender();
        return true;
      }
      const applyBtn = e.target.closest("[data-sg-apply-seed]");
      if (applyBtn) {
        const chosen = Number(applyBtn.dataset.sgApplySeed);
        const origin = applyBtn.dataset.sgApplyOrigin != null ? Number(applyBtn.dataset.sgApplyOrigin) : chosen;
        if (Number.isFinite(chosen)) {
          sgState.seedInput = String(chosen);
          saveCurrentToStore(origin, chosen);
        }
        return true;
      }
      const cmpModeBtn = e.target.closest("[data-sg-cmp-mode]");
      if (cmpModeBtn) {
        sgState.compareMode = cmpModeBtn.dataset.sgCmpMode || "owned";
        onRender();
        return true;
      }
      const cmpDel = e.target.closest("[data-sg-cmp-del]");
      if (cmpDel) {
        const nm = cmpDel.dataset.sgCmpDel;
        sgState.compareClasses = sgState.compareClasses.filter(c => c !== nm);
        if (!sgState.compareClasses.includes(sgState.curClass)) {
          sgState.compareClasses.unshift(sgState.curClass);
        }
        onRender();
        return true;
      }
      if (e.target.closest("[data-sg-reset-ov]")) {
        sgState.stepOverrides = {};
        onRender();
        return true;
      }
      return false;
    }

    function handleChange(e) {
      const t = e.target;
      if (t.matches("[data-sg-char]")) {
        loadCharacter(t.value);
        onRender();
        return true;
      }
      if (t.matches("[data-sg-start-lv]")) {
        sgState.startLevel = Math.max(1, Math.min(99, parseInt(t.value, 10) || 1));
        onRender();
        return true;
      }
      if (t.matches("[data-sg-cur-cls]")) {
        sgState.curClass = t.value;
        if (!sgState.compareClasses.includes(t.value)) {
          sgState.compareClasses = [t.value, ...sgState.compareClasses];
        }
        onRender();
        return true;
      }
      if (t.matches("[data-sg-min-stats]")) {
        sgState.minStats = Math.max(0, Math.min(2, parseInt(t.value, 10) || 0));
        onRender();
        return true;
      }
      if (t.matches("[data-sg-mount]")) {
        const payload = getPayload();
        sgState.mountId = t.value;
        sgState.mountLevel = t.value ? (sgState.mountLevel || defaultBondForMount(t.value, payload)) : 0;
        const mObj = t.value && payload && payload.growthData && payload.growthData.mounts ? payload.growthData.mounts[t.value] : null;
        if (mObj && mObj.type) {
          sgState.mountByType = {
            ...(sgState.mountByType || {}),
            [mObj.type]: { id: t.value, level: sgState.mountLevel },
          };
        }
        sgState.locateResult = null;
        onRender();
        return true;
      }
      if (t.matches("[data-sg-mount-lv]")) {
        sgState.mountLevel = Math.max(0, Math.min(5, parseInt(t.value, 10) || 0));
        const payload = getPayload();
        const mObj = sgState.mountId && payload && payload.growthData && payload.growthData.mounts ? payload.growthData.mounts[sgState.mountId] : null;
        if (mObj && mObj.type) {
          sgState.mountByType = {
            ...(sgState.mountByType || {}),
            [mObj.type]: { id: sgState.mountId, level: sgState.mountLevel },
          };
        }
        sgState.locateResult = null;
        onRender();
        return true;
      }
      if (t.matches("[data-sg-seed-input]")) {
        sgState.seedInput = t.value.replace(/[^\d]/g, "");
        sgState.locateResult = null;
        onRender();
        return true;
      }
      if (t.matches("[data-sg-obs-mode]")) {
        const ri = parseInt(t.dataset.sgObsMode, 10);
        const obs = sgState.observations[ri];
        if (obs) {
          obs.skip = t.value === "skip";
          obs.sameSeedAsPrev = t.value === "same" && ri > 0;
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-obs-lv]")) {
        const ri = parseInt(t.dataset.sgObsLv, 10);
        if (sgState.observations[ri]) {
          sgState.observations[ri].lv = Math.max(1, Math.min(99, parseInt(t.value, 10) || 1));
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-obs-cls]")) {
        const ri = parseInt(t.dataset.sgObsCls, 10);
        if (sgState.observations[ri]) {
          sgState.observations[ri].cls = t.value;
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-obs-mount]")) {
        const ri = parseInt(t.dataset.sgObsMount, 10);
        const obs = sgState.observations[ri];
        if (obs) {
          obs.mountId = t.value;
          if (t.value && t.value !== "__global__") {
            obs.mountLevel = obs.mountLevel || defaultBondForMount(t.value, getPayload());
          } else if (t.value === "") {
            obs.mountLevel = 0;
          }
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-obs-mlv]")) {
        const ri = parseInt(t.dataset.sgObsMlv, 10);
        if (sgState.observations[ri]) {
          sgState.observations[ri].mountLevel = Math.max(0, Math.min(5, parseInt(t.value, 10) || 0));
          sgState.locateResult = null;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-tol]")) {
        sgState.tolerance = Math.max(0, Math.min(2, parseInt(t.value, 10) || 0));
        onRender();
        return true;
      }
      if (t.matches("[data-sg-range-start]")) {
        sgState.rangeStart = Math.max(0, Math.min(SL.TOTAL_SEEDS - 1, parseInt(t.value, 10) || 0));
        return true;
      }
      if (t.matches("[data-sg-range-end]")) {
        sgState.rangeEnd = Math.max(1, Math.min(SL.TOTAL_SEEDS, parseInt(t.value, 10) || SL.TOTAL_SEEDS));
        return true;
      }
      if (t.matches("[data-sg-steps-count]")) {
        sgState.stepsCount = Math.max(5, Math.min(60, parseInt(t.value, 10) || 20));
        onRender();
        return true;
      }
      if (t.matches("[data-sg-cmp-add]")) {
        if (t.value && !sgState.compareClasses.includes(t.value)) {
          sgState.compareClasses = [...sgState.compareClasses, t.value];
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-mtype-id]")) {
        const tp = t.dataset.sgMtypeId;
        if (tp) {
          const prev = (sgState.mountByType && sgState.mountByType[tp]) || {};
          const next = { ...(sgState.mountByType || {}) };
          if (t.value) {
            next[tp] = { id: t.value, level: prev.level || defaultBondForMount(t.value, getPayload()) };
          } else {
            delete next[tp];
          }
          sgState.mountByType = next;
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-mtype-lv]")) {
        const tp = t.dataset.sgMtypeLv;
        if (tp && sgState.mountByType && sgState.mountByType[tp]) {
          sgState.mountByType = {
            ...sgState.mountByType,
            [tp]: { ...sgState.mountByType[tp], level: Math.max(0, Math.min(5, parseInt(t.value, 10) || 0)) },
          };
          onRender();
        }
        return true;
      }
      if (t.matches("[data-sg-step-act]")) {
        const idx = parseInt(t.dataset.sgStepAct, 10);
        sgState.stepOverrides = {
          ...(sgState.stepOverrides || {}),
          [idx]: { ...(sgState.stepOverrides[idx] || {}), action: t.value },
        };
        onRender();
        return true;
      }
      if (t.matches("[data-sg-step-cls]")) {
        const idx = parseInt(t.dataset.sgStepCls, 10);
        sgState.stepOverrides = {
          ...(sgState.stepOverrides || {}),
          [idx]: { ...(sgState.stepOverrides[idx] || {}), cls: t.value },
        };
        onRender();
        return true;
      }
      if (t.matches("[data-sg-step-mount]")) {
        const idx = parseInt(t.dataset.sgStepMount, 10);
        const prev = (sgState.stepOverrides && sgState.stepOverrides[idx]) || {};
        const nextVal = t.value;
        sgState.stepOverrides = {
          ...(sgState.stepOverrides || {}),
          [idx]: {
            ...prev,
            mountId: nextVal,
            mountLevel: nextVal && nextVal !== "__global__" ? (prev.mountLevel || defaultBondForMount(nextVal, getPayload())) : 0,
          },
        };
        onRender();
        return true;
      }
      if (t.matches("[data-sg-step-mlv]")) {
        const idx = parseInt(t.dataset.sgStepMlv, 10);
        const prev = (sgState.stepOverrides && sgState.stepOverrides[idx]) || {};
        sgState.stepOverrides = {
          ...(sgState.stepOverrides || {}),
          [idx]: { ...prev, mountLevel: Math.max(0, Math.min(5, parseInt(t.value, 10) || 0)) },
        };
        onRender();
        return true;
      }
      return false;
    }

    function handleInput(e) {
      if (e.target.matches("[data-sg-seed-input]")) {
        sgState.seedInput = e.target.value.replace(/[^\d]/g, "");
        return true;
      }
      if (e.target.matches("[data-sg-range-start]")) {
        sgState.rangeStart = Math.max(0, Math.min(SL.TOTAL_SEEDS - 1, parseInt(e.target.value, 10) || 0));
        return true;
      }
      if (e.target.matches("[data-sg-range-end]")) {
        sgState.rangeEnd = Math.max(1, Math.min(SL.TOTAL_SEEDS, parseInt(e.target.value, 10) || SL.TOTAL_SEEDS));
        return true;
      }
      return false;
    }

    return {
      state: sgState,
      ensureInit,
      loadCharacter,
      setCharQuery,
      handleClick,
      handleChange,
      handleInput,
      stopWorkers,
    };
  }

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};
  root.FE.ui.stargaze = { createController };
})(window);
