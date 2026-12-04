/* 离线多核 Web Worker：并行搜索 31 位成长种子（依赖 stargaze_logic.js，100% 离线运行） */
/* global self, importScripts */
importScripts("../core/stargaze_logic.js");

const SL = self.FE.stargazeLogic;
let cancelled = false;

self.onmessage = function (ev) {
  const msg = ev.data || {};
  if (msg.type === "cancel") {
    cancelled = true;
    return;
  }
  if (msg.type !== "start") return;

  cancelled = false;
  const workerId = msg.workerId || 0;
  const start = Math.max(0, Math.floor(Number(msg.start) || 0));
  const end = Math.min(SL.TOTAL_SEEDS, Math.floor(Number(msg.end) || 0));
  const chunkSize = Math.max(1 << 16, Math.floor(Number(msg.chunkSize) || (1 << 21))); // 2,097,152 per progress tick
  const preparedSteps = msg.preparedSteps || [];
  const minStats = msg.minStats == null ? 2 : msg.minStats;
  const tolerance = msg.tolerance || 0;
  const maxResults = msg.maxResults || 200;

  let cur = start;
  let totalMatches = 0;

  while (cur < end && !cancelled) {
    const next = Math.min(end, cur + chunkSize);
    const hits = SL.searchSeedRange(cur, next, preparedSteps, minStats, tolerance, Math.max(1, maxResults - totalMatches));
    totalMatches += hits.length;
    cur = next;
    self.postMessage({
      type: "progress",
      workerId,
      processed: cur - start,
      total: end - start,
      matches: hits,
    });
    if (totalMatches >= maxResults) break;
  }

  self.postMessage({
    type: "done",
    workerId,
    cancelled,
    processed: cur - start,
    total: end - start,
  });
};
