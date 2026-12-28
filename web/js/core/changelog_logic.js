/* 版本更新日志（Changelog）、SemVer 2.0.0 解析比较与离线更新版本差异计算核心逻辑（零 DOM 依赖，Node.js / 浏览器通用） */
(function (root, factory) {
  let pl = null;
  try {
    pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  } catch (_) {
    pl = null;
  }
  const api = factory(pl);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.changelogLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : window), function (PL) {
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));
  // 官方 SemVer 2.0.0 规范正则（允许可选前导 v/V 供展示字符串解析；strict 模式要求无前导 v）
  const SEMVER_STRICT_RE =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

  function parseSemver(raw, opts) {
    const strict = Boolean(opts && opts.strict);
    const s = String(raw || "").trim();
    if (!s) return null;
    const candidate = strict ? s : s.replace(/^v/i, "");
    const m = SEMVER_STRICT_RE.exec(candidate);
    if (!m) return null;
    const major = Number(m[1]);
    const minor = Number(m[2]);
    const patch = Number(m[3]);
    const prerelease = m[4] || "";
    const build = m[5] || "";
    const core = `${major}.${minor}.${patch}`;
    const version = prerelease ? `${core}-${prerelease}` : core;
    return {
      major,
      minor,
      patch,
      prerelease,
      build,
      core,
      version,
      raw: s,
    };
  }

  function isValidSemver(raw, opts) {
    return parseSemver(raw, opts) !== null;
  }

  function comparePrerelease(preA, preB) {
    if (!preA && !preB) return 0;
    if (!preA) return 1; // 正式版 > 预发布版
    if (!preB) return -1;
    const partsA = preA.split(".");
    const partsB = preB.split(".");
    const len = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < len; i++) {
      if (i >= partsA.length) return -1;
      if (i >= partsB.length) return 1;
      const a = partsA[i];
      const b = partsB[i];
      if (a === b) continue;
      const aNum = /^\d+$/.test(a);
      const bNum = /^\d+$/.test(b);
      if (aNum && bNum) return Number(a) < Number(b) ? -1 : 1;
      if (aNum) return -1;
      if (bNum) return 1;
      return a < b ? -1 : 1;
    }
    return 0;
  }

  /**
   * 标准 SemVer 2.0.0 优先级比较（忽略 +build 构建元数据）：
   * 返回 -1 (a < b), 0 (a == b), 1 (a > b)；若任一不是合法 SemVer 返回 null。
   */
  function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    if (!pa || !pb) return null;
    if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
    if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
    if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
    return comparePrerelease(pa.prerelease, pb.prerelease);
  }

  /**
   * 规范化版本标识：
   *  - SemVer 2.0.0："1.38.0+9f8e7d6c5b" / "v1.38.0" -> "1.38.0"（剥离前导 v 与 +build 构建指纹，保留预发布标签如 "1.38.0-rc.1"）
   *  - 兼容历史旧缓存 Git 短哈希："25931f0-a1b2c3d4e5" / "vBB347E3" -> "25931f0" / "bb347e3"
   */
  function normalizeVersionId(raw) {
    const s = String(raw || "").trim();
    if (!s || s === "local" || s === "dev" || s === "fallback") return "";
    const sv = parseSemver(s);
    if (sv) return sv.version;
    const noPrefix = s.replace(/^v/i, "").split("+")[0];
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

  function matchesEntryVersion(entry, normId) {
    if (!entry || !normId) return false;
    if (normalizeVersionId(entry.version) === normId) return true;
    if (entry.semver && normalizeVersionId(entry.semver) === normId) return true;
    if (entry.commit && normalizeVersionId(entry.commit) === normId) return true;
    if (Array.isArray(entry.mergeCommits) && entry.mergeCommits.some(mc => normalizeVersionId(mc) === normId)) {
      return true;
    }
    if (entry.fullHash && normId.length >= 7 && String(entry.fullHash).toLowerCase().startsWith(normId.toLowerCase())) {
      return true;
    }
    return false;
  }

  /**
   * 计算从 fromRaw 更新到 toRaw 之间跨越的全部版本条目。
   * 支持纯 SemVer 对比（1.36.0 -> 1.38.0）、带 +build 指纹对比（1.38.0+aaa -> 1.38.0+bbb），
   * 并向下兼容旧版浏览器本地存储中残留的 Git 短哈希（自动映射到对应条目的 SemVer）。
   * entries 约定按时间倒序排列（index 0 最新）。
   */
  function computeVersionDiff(entries, fromRaw, toRaw) {
    const list = Array.isArray(entries) ? entries : [];
    const fromStr = String(fromRaw || "").trim();
    const toStr = String(toRaw || "").trim();
    const fromNorm = normalizeVersionId(fromStr);
    const toNorm = normalizeVersionId(toStr) || (list[0] ? normalizeVersionId(list[0].version) : "");
    const toIdx = toNorm ? list.findIndex(e => matchesEntryVersion(e, toNorm)) : -1;
    const latestEntry = toIdx >= 0 ? list[toIdx] : (list[0] || null);
    const resolvedTo = (toIdx >= 0 && list[toIdx] && normalizeVersionId(list[toIdx].version)) || toNorm;

    if (!fromNorm && !fromStr) {
      return {
        status: "first_install",
        fromRaw: "",
        toRaw: toStr || (latestEntry ? String(latestEntry.version || "") : ""),
        fromShort: "",
        toShort: resolvedTo || (latestEntry ? normalizeVersionId(latestEntry.version) : ""),
        count: latestEntry ? 1 : 0,
        entries: latestEntry ? [latestEntry] : [],
        isTruncated: false,
        latestEntry,
      };
    }

    const fromIdx = fromNorm ? list.findIndex(e => matchesEntryVersion(e, fromNorm)) : -1;
    const resolvedFrom = (fromIdx >= 0 && list[fromIdx] && normalizeVersionId(list[fromIdx].version)) || fromNorm;

    if ((fromNorm && toNorm && fromNorm === toNorm) || (fromIdx >= 0 && toIdx >= 0 && fromIdx === toIdx)) {
      const svFrom = parseSemver(fromStr);
      const svTo = parseSemver(toStr);
      const hasDistinctBuild = (svFrom && svTo && svFrom.build && svTo.build && svFrom.build !== svTo.build) ||
        (!svFrom && !svTo && fromNorm === toNorm && fromStr && toStr && fromStr !== toStr);
      if (hasDistinctBuild) {
        return {
          status: "content_refreshed",
          fromRaw: fromStr,
          toRaw: toStr,
          fromShort: resolvedFrom,
          toShort: resolvedTo,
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
        fromShort: resolvedFrom,
        toShort: resolvedTo,
        count: 0,
        entries: [],
        isTruncated: false,
        latestEntry,
      };
    }

    const startIdx = toIdx >= 0 ? toIdx : 0;
    let changed = [];
    let isTruncated = false;

    if (fromIdx > startIdx) {
      changed = list.slice(startIdx, fromIdx);
    } else if (fromIdx === -1) {
      const cmp = compareSemver(resolvedFrom, resolvedTo);
      if (cmp !== null && cmp > 0) {
        changed = latestEntry ? [latestEntry] : [];
      } else {
        changed = list.slice(startIdx, startIdx + 10);
        isTruncated = list.length > startIdx + 10;
      }
    } else {
      changed = latestEntry ? [latestEntry] : [];
    }

    return {
      status: "updated",
      fromRaw: fromStr,
      toRaw: toStr || (latestEntry ? String(latestEntry.version || "") : ""),
      fromShort: resolvedFrom || fromStr,
      toShort: resolvedTo || toStr,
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
      return `${fromLbl} → ${toLbl}${cntTxt}`;
    }
    if (d.status === "content_refreshed") {
      return `缓存构建刷新：${d.fromRaw} → ${d.toRaw}（${toLbl}）`;
    }
    if (d.status === "first_install") {
      return `离线缓存就绪：${toLbl}${latestTitle ? " · " + latestTitle : ""}`;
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
    const fromShort = normalizeVersionId(item.fromShort || item.fromRaw);
    const toShort = normalizeVersionId(item.toShort || item.toRaw);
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
    const q = String(o.query || "").trim();
    return list.filter(item => {
      if (!item) return false;
      if (cat && cat !== "全部" && item.category !== cat) return false;
      if (q) {
        const hay = [
          item.version,
          item.version ? `v${item.version}` : "",
          item.commit || "",
          item.date,
          item.title,
          item.rawSubject,
          item.category,
          ...(Array.isArray(item.tags) ? item.tags : []),
          ...(Array.isArray(item.ruleChanges) ? item.ruleChanges : []),
          ...(Array.isArray(item.planChanges)
            ? item.planChanges.map(pc => `${pc.char || ""} ${pc.kindLabel || ""} ${pc.summary || ""} ${pc.detail || ""}`)
            : []),
          ...(Array.isArray(item.decisions) ? item.decisions.map(d => `${d.scope || ""} ${d.rule || ""}`) : []),
        ].join(" ");
        if (!matchQ(hay, q)) return false;
      }
      return true;
    });
  }

  /**
   * 汇总一段版本更新区间（如 v1.59.0 → v1.62.0）内跨越的全部具体规划变化与培养建议变化，
   * 优先展示「路线变更 / Lv45上级建议 / 定位与拍板建议 / 新角色」，快照推进排后。
   */
  function collectDiffPlanChanges(diffEntries, maxItems) {
    const list = Array.isArray(diffEntries) ? diffEntries : [];
    const cap = Number(maxItems) > 0 ? Number(maxItems) : 8;
    const actionItems = [];
    const snapshotItems = [];
    for (const entry of list) {
      if (!entry || !Array.isArray(entry.planChanges)) continue;
      const ver = entry.version || "";
      for (const pc of entry.planChanges) {
        if (!pc || !pc.summary) continue;
        const enriched = { ...pc, version: ver };
        if (pc.kind === "snapshot") snapshotItems.push(enriched);
        else actionItems.push(enriched);
      }
    }
    const all = [...actionItems, ...snapshotItems];
    return {
      totalCount: all.length,
      actionCount: actionItems.length,
      snapshotCount: snapshotItems.length,
      items: all.slice(0, cap),
      truncatedCount: Math.max(0, all.length - cap),
    };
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

  function pickHigherSemver(candidates) {
    let best = "";
    for (const raw of candidates || []) {
      const norm = normalizeVersionId(raw);
      if (!norm) continue;
      if (!best) {
        best = norm;
        continue;
      }
      const cmp = compareSemver(norm, best);
      if (cmp !== null && cmp > 0) best = norm;
    }
    return best;
  }

  /**
   * 全站版本号展示的单一权威推导逻辑（零 DOM 依赖）：
   *  - 新版 SW 已激活但远端/CDN manifest 或内存 changelogData 滞后时，绝不倒退显示更新前旧版本号；
   *  - 旧版 SW 仍在控场且有新版 SW 待切换（或远端已领先于当前控场 SW）时，诚实展示当前实际运行版本号，
   *    避免出现「v新版 · 新版 + 切换到 v新版」或「v新版（旧版+hash）」的自相矛盾，并确保切新版后保留完整 v旧 → v新 差异。
   */
  function resolveVersionDisplayState(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const manifestShort = normalizeVersionId(o.manifestVersion);
    const changelogShort = normalizeVersionId(o.changelogVersion);
    const swCacheRaw = String(o.swVersion || "").trim();
    const swScriptRaw = String(o.swScriptVersion || "").trim();
    const swCacheShort = normalizeVersionId(swCacheRaw);
    const swScriptShort = normalizeVersionId(swScriptRaw);
    const waitingRaw = String(o.waitingVersion || "").trim();
    const waitingShortFromWorker = normalizeVersionId(waitingRaw);
    const hasUpdate = Boolean(o.hasUpdate);

    const remoteShort = pickHigherSemver([manifestShort, changelogShort]);
    const latestKnownShort = pickHigherSemver([
      manifestShort,
      changelogShort,
      swCacheShort,
      swScriptShort,
      waitingShortFromWorker,
    ]);

    let runningShort = "";
    let runningRaw = "";
    if (hasUpdate) {
      runningRaw = swScriptRaw || swCacheRaw;
      runningShort = swScriptShort || swCacheShort || manifestShort || changelogShort || "";
    } else if (swCacheShort || swScriptShort) {
      const activeShort = pickHigherSemver([swCacheShort, swScriptShort]);
      runningShort = activeShort;
      runningRaw = (swCacheShort === activeShort && swCacheRaw) ? swCacheRaw : (swScriptRaw || swCacheRaw);
    } else {
      runningShort = remoteShort || "";
      runningRaw = "";
    }

    const cmpRemote = runningShort && latestKnownShort ? compareSemver(runningShort, latestKnownShort) : null;
    const cmpWaiting = hasUpdate && waitingShortFromWorker && runningShort
      ? compareSemver(runningShort, waitingShortFromWorker)
      : null;
    const isRunningOlderThanRemote = Boolean(
      (cmpRemote !== null && cmpRemote < 0) ||
      (cmpWaiting !== null && cmpWaiting < 0)
    );

    const currentShort = isRunningOlderThanRemote
      ? runningShort
      : (latestKnownShort || runningShort || "");
    const currentLabel = formatVersionLabel(currentShort);

    const waitingShort = hasUpdate
      ? (waitingShortFromWorker || (isRunningOlderThanRemote ? latestKnownShort : ""))
      : (isRunningOlderThanRemote ? latestKnownShort : "");
    const waitingLabel = waitingShort ? formatVersionLabel(waitingShort) : "";

    const matchingBuildRaw = [runningRaw, swCacheRaw, swScriptRaw].find(
      r => r && normalizeVersionId(r) === currentShort && r.includes("+")
    ) || "";
    const buildDisplay = matchingBuildRaw || (runningRaw && normalizeVersionId(runningRaw) === currentShort ? runningRaw : currentLabel);
    const buildSuffix = matchingBuildRaw && currentShort && matchingBuildRaw.startsWith(currentShort + "+")
      ? `（+${matchingBuildRaw.slice(currentShort.length + 1)}）`
      : "";

    return {
      currentShort,
      currentLabel,
      waitingShort,
      waitingLabel,
      hasPendingSwitch: Boolean(hasUpdate),
      isRunningOlderThanRemote,
      latestKnownShort,
      buildDisplay,
      buildSuffix,
      pendingFromVersion: currentShort || runningShort || "",
      pendingFromSwVersion: matchingBuildRaw || runningRaw || "",
    };
  }

  return {
    SEMVER_STRICT_RE,
    parseSemver,
    isValidSemver,
    compareSemver,
    normalizeVersionId,
    formatVersionLabel,
    matchesEntryVersion,
    computeVersionDiff,
    formatUpdateHeadline,
    appendVersionHistory,
    filterChangelogEntries,
    collectDiffPlanChanges,
    summarizeChangelogCategories,
    resolveVersionDisplayState,
    TRIGGER_LABELS,
  };
});
