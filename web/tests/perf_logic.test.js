const test = require("node:test");
const assert = require("node:assert/strict");
const PL = require("../js/core/perf_logic.js");

test("percentile computes p50 and p95 accurately", () => {
  assert.equal(PL.percentile([], 0.5), 0);
  assert.equal(PL.percentile([10, 20, 30, 40, 50], 0.5), 30);
  assert.equal(PL.percentile([1, 2, 3, 4, 100], 0.95), 100);
});

test("createCollector aggregates boot, network, renders, and budget warnings", () => {
  const c = PL.createCollector({ startedAt: 0 });
  c.mark("bootStart", 10);
  c.mark("fetchStart", 12);
  c.mark("dataReady", 180);
  c.mark("registryStart", 180);
  c.mark("registryReady", 186);
  c.mark("firstRenderDone", 220);
  c.mark("bootDone", 240);

  c.recordFetch({ name: "route.json", url: "./data/route.json", fetchMs: 42.3, parseMs: 18.7, decodedBytes: 2_500_000, transferBytes: 420_000 });
  c.recordFetch({ name: "items.json", url: "./data/items.json", fetchMs: 8.1, parseMs: 1.2, decodedBytes: 60_000, transferBytes: 12_000, fromCache: true });
  c.recordRender({ view: "next", domain: "route", computeMs: 6.4, domMs: 5.1, htmlBytes: 24000, domNodes: 420, ts: 220 });
  c.recordRender({ view: "plan", domain: "route", computeMs: 48.2, domMs: 22.8, htmlBytes: 310000, domNodes: 4500, ts: 400 });
  c.recordRender({ view: "plan", domain: "route", computeMs: 30.0, domMs: 15.0, htmlBytes: 300000, domNodes: 4400, ts: 500 });
  c.recordInteraction({ kind: "tab", label: "plan", ms: 71, ts: 400 });
  c.inc("render.calls", 3);

  const rep = c.report({ renderWarnMs: 50, bootWarnMs: 500, payloadWarnBytes: 2_000_000 });
  assert.equal(rep.boot.dataLoadMs, 168);
  assert.equal(rep.boot.registryMs, 6);
  assert.equal(rep.boot.bootToFirstRenderMs, 210);
  assert.equal(rep.boot.bootTotalMs, 230);
  assert.equal(rep.network.fileCount, 2);
  assert.equal(rep.network.cacheHits, 1);
  assert.equal(rep.network.totalDecodedBytes, 2_560_000);
  assert.equal(rep.network.slowest[0].name, "route.json");
  assert.equal(rep.render.count, 3);
  assert.equal(rep.render.maxMs, 71);
  assert.equal(rep.render.byView[0].view, "plan");
  assert.equal(rep.render.byView[0].count, 2);
  assert.equal(rep.render.byView[0].avgMs, 58);
  assert.equal(rep.counters["render.calls"], 3);
  assert.equal(rep.hotspots.byPhase.networkMs, 70.3);
  assert.equal(rep.hotspots.byPhase.computeMs, 84.6);
  assert.equal(rep.hotspots.byPhase.domMs, 42.9);
  assert.equal(rep.hotspots.slowestViews[0].view, "plan");
  assert.equal(rep.hotspots.slowestFetches[0].name, "route.json");
  assert.equal(rep.warnings.length, 2);
  assert.match(rep.warnings[0], /解码体积/);
  assert.match(rep.warnings[1], /#plan/);
});

test("createCollector caps ring buffer and resets cleanly", () => {
  const c = PL.createCollector({ maxEvents: 3 });
  for (let i = 0; i < 5; i++) {
    c.recordRender({ view: "v" + i, computeMs: i, domMs: 1, ts: i * 10 });
  }
  assert.equal(c.snapshot().renders.length, 3);
  assert.equal(c.snapshot().renders[0].view, "v2");
  c.reset(99);
  assert.equal(c.snapshot().renders.length, 0);
  assert.equal(c.snapshot().startedAt, 99);
});
