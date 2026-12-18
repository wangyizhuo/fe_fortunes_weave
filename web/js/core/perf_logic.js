/* 前端运行期性能遥测核心逻辑（零 DOM 依赖，UMD 导出，支持浏览器与 Node.js 单测） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.FE = root.FE || {};
  root.FE.perfLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_MAX_EVENTS = 240;

  function roundMs(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function percentile(values, q) {
    if (!Array.isArray(values) || values.length === 0) return 0;
    const sorted = values
      .map(v => Number(v))
      .filter(v => Number.isFinite(v))
      .sort((a, b) => a - b);
    if (!sorted.length) return 0;
    const clamped = Math.max(0, Math.min(1, Number(q) || 0));
    const idx = Math.min(sorted.length - 1, Math.round((sorted.length - 1) * clamped));
    return roundMs(sorted[idx]);
  }

  function createCollector(opts) {
    const maxEvents = (opts && Number(opts.maxEvents)) || DEFAULT_MAX_EVENTS;
    const state = {
      startedAt: (opts && Number(opts.startedAt)) || 0,
      marks: {},
      fetches: [],
      renders: [],
      interactions: [],
      counters: {},
    };

    function pushCapped(arr, item) {
      arr.push(item);
      if (arr.length > maxEvents) arr.splice(0, arr.length - maxEvents);
    }

    return {
      mark(name, ts) {
        if (!name) return;
        state.marks[String(name)] = roundMs(ts);
      },
      recordFetch(entry) {
        if (!entry) return;
        pushCapped(state.fetches, {
          name: String(entry.name || entry.url || ""),
          url: String(entry.url || ""),
          fetchMs: roundMs(entry.fetchMs),
          parseMs: roundMs(entry.parseMs),
          totalMs: roundMs(entry.totalMs != null ? entry.totalMs : (Number(entry.fetchMs) || 0) + (Number(entry.parseMs) || 0)),
          transferBytes: Math.max(0, Math.round(Number(entry.transferBytes) || 0)),
          decodedBytes: Math.max(0, Math.round(Number(entry.decodedBytes) || 0)),
          ok: entry.ok !== false,
          fromCache: !!entry.fromCache,
        });
      },
      recordRender(entry) {
        if (!entry) return;
        pushCapped(state.renders, {
          view: String(entry.view || ""),
          domain: String(entry.domain || ""),
          computeMs: roundMs(entry.computeMs),
          domMs: roundMs(entry.domMs),
          totalMs: roundMs(entry.totalMs != null ? entry.totalMs : (Number(entry.computeMs) || 0) + (Number(entry.domMs) || 0)),
          htmlBytes: Math.max(0, Math.round(Number(entry.htmlBytes) || 0)),
          domNodes: Math.max(0, Math.round(Number(entry.domNodes) || 0)),
          ts: roundMs(entry.ts),
        });
      },
      recordInteraction(entry) {
        if (!entry) return;
        pushCapped(state.interactions, {
          kind: String(entry.kind || "action"),
          label: String(entry.label || ""),
          ms: roundMs(entry.ms),
          ts: roundMs(entry.ts),
        });
      },
      inc(key, delta) {
        const k = String(key || "");
        if (!k) return;
        state.counters[k] = (state.counters[k] || 0) + (delta == null ? 1 : Number(delta) || 0);
      },
      reset(newStartedAt) {
        state.startedAt = Number(newStartedAt) || 0;
        state.marks = {};
        state.fetches = [];
        state.renders = [];
        state.interactions = [];
        state.counters = {};
      },
      snapshot() {
        return {
          startedAt: state.startedAt,
          marks: Object.assign({}, state.marks),
          fetches: state.fetches.map(x => Object.assign({}, x)),
          renders: state.renders.map(x => Object.assign({}, x)),
          interactions: state.interactions.map(x => Object.assign({}, x)),
          counters: Object.assign({}, state.counters),
        };
      },
      report(budgets) {
        return summarize(state, budgets);
      },
    };
  }

  function summarize(state, budgets) {
    const st = state || {};
    const marks = st.marks || {};
    const fetches = Array.isArray(st.fetches) ? st.fetches : [];
    const renders = Array.isArray(st.renders) ? st.renders : [];
    const interactions = Array.isArray(st.interactions) ? st.interactions : [];
    const b = Object.assign(
      {
        bootWarnMs: 1200,
        renderWarnMs: 50,
        payloadWarnBytes: 6 * 1024 * 1024,
      },
      budgets || {}
    );

    const span = (a, z) => (marks[a] != null && marks[z] != null ? roundMs(marks[z] - marks[a]) : null);
    const dataLoadMs = span("fetchStart", "dataReady");
    const registryMs = span("registryStart", "registryReady");
    const bootToFirstRenderMs = span("bootStart", "firstRenderDone");
    const bootTotalMs = span("bootStart", "bootDone") != null ? span("bootStart", "bootDone") : bootToFirstRenderMs;

    const totalDecodedBytes = fetches.reduce((acc, f) => acc + (f.decodedBytes || 0), 0);
    const totalTransferBytes = fetches.reduce((acc, f) => acc + (f.transferBytes || 0), 0);
    const totalFetchMs = roundMs(fetches.reduce((acc, f) => acc + (f.fetchMs || 0), 0));
    const totalParseMs = roundMs(fetches.reduce((acc, f) => acc + (f.parseMs || 0), 0));
    const cacheHits = fetches.filter(f => f.fromCache).length;

    const renderTotals = renders.map(r => r.totalMs);
    const byView = {};
    for (const r of renders) {
      const k = r.view || "unknown";
      if (!byView[k]) {
        byView[k] = {
          view: k,
          domain: r.domain || "",
          count: 0,
          sumMs: 0,
          maxMs: 0,
          maxComputeMs: 0,
          maxDomMs: 0,
          maxHtmlBytes: 0,
          maxDomNodes: 0,
        };
      }
      const row = byView[k];
      row.count += 1;
      row.sumMs += r.totalMs;
      if (r.totalMs > row.maxMs) row.maxMs = r.totalMs;
      if (r.computeMs > row.maxComputeMs) row.maxComputeMs = r.computeMs;
      if (r.domMs > row.maxDomMs) row.maxDomMs = r.domMs;
      if (r.htmlBytes > row.maxHtmlBytes) row.maxHtmlBytes = r.htmlBytes;
      if (r.domNodes > row.maxDomNodes) row.maxDomNodes = r.domNodes;
    }

    const viewStats = Object.values(byView)
      .map(v => ({
        view: v.view,
        domain: v.domain,
        count: v.count,
        avgMs: roundMs(v.sumMs / v.count),
        maxMs: roundMs(v.maxMs),
        maxComputeMs: roundMs(v.maxComputeMs),
        maxDomMs: roundMs(v.maxDomMs),
        maxHtmlBytes: v.maxHtmlBytes,
        maxDomNodes: v.maxDomNodes,
      }))
      .sort((a, z) => z.maxMs - a.maxMs);

    const slowestFetches = fetches
      .slice()
      .sort((a, z) => z.totalMs - a.totalMs)
      .slice(0, 8);

    const warnings = [];
    if (bootToFirstRenderMs != null && bootToFirstRenderMs > b.bootWarnMs) {
      warnings.push(`首屏耗时 ${bootToFirstRenderMs}ms 超过预算 ${b.bootWarnMs}ms`);
    }
    if (totalDecodedBytes > b.payloadWarnBytes) {
      warnings.push(`模块 JSON 总解码体积 ${(totalDecodedBytes / 1048576).toFixed(2)}MB 超过预算 ${(b.payloadWarnBytes / 1048576).toFixed(1)}MB`);
    }
    for (const v of viewStats) {
      if (v.maxMs > b.renderWarnMs) {
        warnings.push(`视图 #${v.view} 渲染峰值 ${v.maxMs}ms 超过预算 ${b.renderWarnMs}ms（DOM ${v.maxDomNodes} 节点）`);
      }
    }

    const totalComputeMs = roundMs(renders.reduce((acc, r) => acc + (r.computeMs || 0), 0));
    const totalDomMs = roundMs(renders.reduce((acc, r) => acc + (r.domMs || 0), 0));
    const hotspots = {
      byPhase: {
        networkMs: roundMs(totalFetchMs + totalParseMs),
        computeMs: totalComputeMs,
        domMs: totalDomMs,
      },
      slowestViews: viewStats.slice(0, 6),
      slowestFetches: slowestFetches.slice(0, 6),
    };

    return {
      boot: {
        dataLoadMs,
        registryMs,
        bootToFirstRenderMs,
        bootTotalMs,
        marks: Object.assign({}, marks),
      },
      network: {
        fileCount: fetches.length,
        cacheHits,
        totalTransferBytes,
        totalDecodedBytes,
        totalFetchMs,
        totalParseMs,
        files: fetches.map(x => Object.assign({}, x)),
        slowest: slowestFetches,
      },
      render: {
        count: renders.length,
        p50Ms: percentile(renderTotals, 0.5),
        p95Ms: percentile(renderTotals, 0.95),
        maxMs: renders.length ? roundMs(Math.max.apply(null, renderTotals)) : 0,
        byView: viewStats,
      },
      interactions: {
        count: interactions.length,
        p95Ms: percentile(interactions.map(x => x.ms), 0.95),
      },
      hotspots,
      counters: Object.assign({}, st.counters || {}),
      warnings,
    };
  }

  return {
    roundMs,
    percentile,
    createCollector,
    summarize,
  };
});
