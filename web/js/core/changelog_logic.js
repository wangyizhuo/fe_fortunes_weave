/* 版本更新日志（Changelog）与离线更新版本差异计算核心逻辑（零 DOM 依赖，Node.js / 浏览器通用） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.changelogLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : window), function () {
  /**
   * 规范化版本号：
   *  - "25931f0-a1b2c3d4e5" -> "25931f0"（剥离 sw-assets 内容指纹后缀）
   *  - "v25931f0" -> "25931f0"
   */
  function normalizeVersionId(raw) {
    const s = String(raw || "").trim();
    if (!s || s === "local" || s === "dev" || s === "fallback") return "";
    const noPrefix = s.replace(/^v/i, "");
    const parts = noPrefix.split("-");
    if (parts.length >= 2 && /^[0-9a-f]{7,40}$/i.test(parts[0])) {
      return parts[0].toLowerCase();
    }
    return noPrefix.toLowerCase();
  }

  function formatVersionLabel(raw) {
    const shortId = normalizeVersionId(raw);
    if (shortId) return `v${shortId}`;
    const s = String(raw || "").trim();
    return s ? (s.startsWith("v") ? s : `v${s}`) : "v—";
  }

  /**
   * 计算从 fromRaw 更新到 toRaw 之间跨越的全部版本条目。
   * entries 约定按时间倒序排列（index 0 最新）。
   */
  function computeVersionDiff(entries, fromRaw, toRaw) {
    const list = Array.isArray(entries) ? entries : [];
    const fromStr = String(fromRaw || "").trim();
    const toStr = String(toRaw || "").trim();
    const fromNorm = normalizeVersionId(fromStr);
    const toNorm = normalizeVersionId(toStr) || (list[0] ? normalizeVersionId(list[0].version) : "");
    const toIdx = toNorm ? list.findIndex(e => normalizeVersionId(e && e.version) === toNorm) : -1;
    const latestEntry = toIdx >= 0 ? list[toIdx] : (list[0] || null);

    if (!fromNorm && !fromStr) {
      return {
        status: "first_install",
        fromRaw: "",
        toRaw: toStr || (latestEntry ? String(latestEntry.version || "") : ""),
        fromShort: "",
        toShort: toNorm || (latestEntry ? normalizeVersionId(latestEntry.version) : ""),
        count: latestEntry ? 1 : 0,
        entries: latestEntry ? [latestEntry] : [],
        isTruncated: false,
        latestEntry,
      };
    }

    if (fromNorm && toNorm && fromNorm === toNorm) {
      if (fromStr && toStr && fromStr !== toStr) {
        return {
          status: "content_refreshed",
          fromRaw: fromStr,
          toRaw: toStr,
          fromShort: fromNorm,
          toShort: toNorm,
          count: 0,
          entries: latestEntry ? [latestEntry] : [],
          isTruncated: false,
          latestEntry,
        };
      }
      return {
        status: "up_to_date",
        fromRaw: fromStr,
        toRaw: toStr || fromStr,
        fromShort: fromNorm,
        toShort: toNorm,
        count: 0,
        entries: [],
        isTruncated: false,
        latestEntry,
      };
    }

    const startIdx = toIdx >= 0 ? toIdx : 0;
    const fromIdx = fromNorm ? list.findIndex(e => normalizeVersionId(e && e.version) === fromNorm) : -1;
    let changed = [];
    let isTruncated = false;

    if (fromIdx > startIdx) {
      changed = list.slice(startIdx, fromIdx);
    } else if (fromIdx === -1) {
      changed = list.slice(startIdx, startIdx + 10);
      isTruncated = list.length > startIdx + 10;
    } else {
      // 回滚或特殊分支场景，至少展示目标版本条目
      changed = latestEntry ? [latestEntry] : [];
    }

    return {
      status: "updated",
      fromRaw: fromStr,
      toRaw: toStr || (latestEntry ? String(latestEntry.version || "") : ""),
      fromShort: fromNorm || fromStr,
      toShort: toNorm || toStr,
      count: changed.length,
      entries: changed,
      isTruncated,
      latestEntry,
    };
  }

  function formatUpdateHeadline(diff, meta) {
    const d = diff && typeof diff === "object" ? diff : {};
    const m = meta && typeof meta === "object" ? meta : {};
    const toLbl = formatVersionLabel(d.toShort || d.toRaw || m.version);
    const fromLbl = formatVersionLabel(d.fromShort || d.fromRaw);
    const latestTitle = (d.latestEntry && d.latestEntry.title) || m.latestTitle || "";

    if (d.status === "updated") {
      const cntTxt = d.count > 0
        ? `（新增 ${d.count}${d.isTruncated ? "+" : ""} 个版本变化）`
        : "";
      return `已更新版本：${fromLbl} → ${toLbl}${cntTxt}`;
    }
    if (d.status === "content_refreshed") {
      return `已刷新离线缓存版本：${d.fromRaw} → ${d.toRaw}（提交 ${toLbl}）`;
    }
    if (d.status === "first_install") {
      return `离线缓存就绪：当前版本 ${toLbl}${latestTitle ? " · " + latestTitle : ""}`;
    }
    return `当前已是最新版本 ${toLbl}${latestTitle ? "（" + latestTitle + "）" : ""}`;
  }

  const TRIGGER_LABELS = {
    apply_update: "点击「立即切换新版」",
    manual_refresh: "点击「立即更新离线缓存」",
    auto_reload: "打开页面自动切换新版",
    first_install: "首次建立离线缓存",
  };

  function appendVersionHistory(historyList, item, maxItems) {
    const list = Array.isArray(historyList) ? historyList.slice() : [];
    if (!item || typeof item !== "object") return list;
    const cap = Number(maxItems) > 0 ? Number(maxItems) : 20;
    const fromShort = normalizeVersionId(item.fromRaw || item.fromShort);
    const toShort = normalizeVersionId(item.toRaw || item.toShort);
    const entry = {
      at: String(item.at || new Date().toISOString()),
      trigger: String(item.trigger || "manual_refresh"),
      triggerLabel: TRIGGER_LABELS[item.trigger] || String(item.triggerLabel || "离线更新"),
      status: String(item.status || "updated"),
      fromRaw: String(item.fromRaw || ""),
      toRaw: String(item.toRaw || ""),
      fromShort,
      toShort,
      count: Number(item.count || 0),
      latestTitle: String(item.latestTitle || ""),
      entryVersions: Array.isArray(item.entryVersions) ? item.entryVersions.slice(0, 12) : [],
    };
    const top = list[0];
    if (
      top &&
      top.status === entry.status &&
      top.fromRaw === entry.fromRaw &&
      top.toRaw === entry.toRaw &&
      top.trigger === entry.trigger &&
      Math.abs(Date.parse(entry.at) - Date.parse(top.at)) < 15000
    ) {
      return list;
    }
    list.unshift(entry);
    return list.slice(0, cap);
  }

  function filterChangelogEntries(entries, opts) {
    const list = Array.isArray(entries) ? entries : [];
    const o = opts && typeof opts === "object" ? opts : {};
    const cat = String(o.category || "全部").trim();
    const q = String(o.query || "").trim().toLowerCase();
    return list.filter(item => {
      if (!item) return false;
      if (cat && cat !== "全部" && item.category !== cat) return false;
      if (q) {
        const hay = [
          item.version,
          item.date,
          item.title,
          item.rawSubject,
          item.category,
          ...(Array.isArray(item.tags) ? item.tags : []),
          ...(Array.isArray(item.decisions) ? item.decisions.map(d => `${d.scope || ""} ${d.rule || ""}`) : []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function summarizeChangelogCategories(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const map = new Map();
    for (const item of list) {
      const cat = (item && item.category) || "工程与修复";
      map.set(cat, (map.get(cat) || 0) + 1);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
      .map(([name, count]) => ({ name, count }));
  }

  return {
    normalizeVersionId,
    formatVersionLabel,
    computeVersionDiff,
    formatUpdateHeadline,
    appendVersionHistory,
    filterChangelogEntries,
    summarizeChangelogCategories,
    TRIGGER_LABELS,
  };
});
