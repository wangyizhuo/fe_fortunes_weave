/* 离线本地修改汇总、快照自动消解、待同步明细安全盘、备份导出/导入与 AI 同步报告生成（纯逻辑、零 DOM） */
(function (root, factory) {
  const utils = (typeof module === "object" && module.exports) ? require("./utils.js") : root.FE.utils;
  const routeLogic = (typeof module === "object" && module.exports) ? require("./route_logic.js") : root.FE.routeLogic;
  const api = factory(utils, routeLogic);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.syncLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U, RL) {
  const BACKUP_SCHEMA_VERSION = 1;

  /**
   * 从 exploreData.chapterPlan 提取所有可勾选条目的默认完成态与可读标题，
   * 用于自动剔除「与线上最新快照已一致」的伪待同步项，并在安全盘中展示清晰名称与定位。
   */
  function extractChapterItemMetaMap(exploreData) {
    const map = new Map();
    const cp = exploreData && exploreData.chapterPlan;
    if (!cp || typeof cp !== "object") return map;

    for (const nd of cp.mapNodes || []) {
      if (!nd || !nd.id) continue;
      map.set(`node:${nd.id}`, {
        defaultDone: Boolean(nd.defaultDone),
        title: nd.name || nd.id,
        kindLabel: nd.kind || "章节地图点",
        nodeId: nd.id,
      });
    }
    for (const tr of cp.trips || []) {
      for (const st of (tr && tr.steps) || []) {
        if (!st || !st.nodeId) continue;
        const k = `node:${st.nodeId}`;
        if (!map.has(k)) {
          map.set(k, {
            defaultDone: Boolean(st.defaultDone),
            title: st.place || st.action || st.nodeId,
            kindLabel: "章节路线步",
            nodeId: st.nodeId,
          });
        }
      }
    }
    for (const cy of cp.weeklyCycles || []) {
      if (!cy || !cy.id) continue;
      map.set(`week:${cy.id}`, {
        defaultDone: Boolean(cy.defaultDone),
        title: cy.weekLabel || cy.dateSpan || cy.id,
        kindLabel: "周排期",
        nodeId: "",
      });
    }
    for (const c of cp.calendarMarks || []) {
      if (!c || !c.id) continue;
      map.set(`cal:${c.id}`, {
        defaultDone: Boolean(c.defaultDone),
        title: [c.date, c.title].filter(Boolean).join(" ") || c.id,
        kindLabel: "日历节点",
        nodeId: "",
      });
    }
    for (const p of cp.paralogues || []) {
      if (!p || !p.id) continue;
      map.set(`para:${p.id}`, {
        defaultDone: Boolean(p.defaultDone),
        title: [p.code, p.title ? `《${p.title}》` : ""].filter(Boolean).join(" ") || p.id,
        kindLabel: "外传",
        nodeId: "",
      });
    }
    for (const q of cp.quests || []) {
      if (!q || !q.id) continue;
      map.set(`quest:${q.id}`, {
        defaultDone: Boolean(q.defaultDone),
        title: q.title || q.id,
        kindLabel: "本章支线",
        nodeId: "",
      });
    }
    return map;
  }

  function extractQuestMetaMap(exploreData) {
    const map = new Map();
    const sqList = (exploreData && exploreData.sidequests && exploreData.sidequests.quests) || [];
    for (const q of sqList) {
      if (!q || !q.id) continue;
      map.set(q.id, {
        defaultDone: Boolean(q.done || q.alreadyRecruited),
        name: q.name || q.id,
        group: q.group || "",
      });
    }
    return map;
  }

  function extractSpotMetaMap(exploreData) {
    const map = new Map();
    if (exploreData && exploreData.routes) {
      for (const [rk, rt] of Object.entries(exploreData.routes)) {
        for (const sp of (rt && rt.spots) || []) {
          if (sp && sp.id && !map.has(sp.id)) {
            map.set(sp.id, {
              name: sp.name || sp.id,
              routeKey: rk,
              defaultVisited: Boolean(sp.visited || sp.defaultVisited),
            });
          }
        }
      }
    }
    return map;
  }

  function nextSeed31(seed) {
    const s = seed | 0;
    const mult = 1812433253;
    const x = (Math.imul(mult, s ^ (s >>> 30)) + 0) | 0;
    const y = (Math.imul(mult, x ^ (x >>> 30)) + 1) | 0;
    const z = (Math.imul(mult, y ^ (y >>> 30)) + 2) | 0;
    const w = (Math.imul(mult, z ^ (z >>> 30)) + 3) | 0;
    const t = x ^ (x << 11);
    const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
    return r & 0x7fffffff;
  }

  function isSeedReachableWithin(startSeed, targetSeed, maxSteps) {
    if (startSeed == null || targetSeed == null) return false;
    let cur = Number(startSeed) & 0x7fffffff;
    const tgt = Number(targetSeed) & 0x7fffffff;
    const limit = Math.max(0, maxSteps | 0);
    for (let i = 0; i <= limit; i++) {
      if (cur === tgt) return true;
      cur = nextSeed31(cur);
    }
    return false;
  }

  function isStargazeAbsorbedByServer(entry, c) {
    if (!c || !entry || typeof entry !== "object") return false;
    if (entry.seed == null || c.curSeed == null) return false;
    // 情况 1：离线观星推进了种子（seedAfter != seed），且线上 curSeed 已追平或推进越过 seedAfter
    if (entry.seedAfter != null && entry.seedAfter !== entry.seed && isSeedReachableWithin(entry.seedAfter, c.curSeed, 40)) {
      return true;
    }
    // 情况 2：线上角色等级已推进超过当时观星保存时的起始等级，且线上 curSeed 处于同一条确定性种子链上
    if (entry.level != null && c.level != null && c.level > entry.level) {
      if (isSeedReachableWithin(entry.seed, c.curSeed, 40)) return true;
    }
    return false;
  }

  /**
   * 自动清理本机存储中「已被最新线上快照吸收 / 与线上默认态完全一致」的冗余覆盖，
   * 彻底杜绝线上同步完后顶部仍挂着找不到来源的「待同步 1」。
   * 纯函数，不修改输入对象。
   */
  function reconcileAuxiliaryLocalState(state, routeData, exploreData) {
    const st = state || {};
    let prunedCount = 0;

    const nextChapterDone = { ...(st.chapterDone || {}) };
    const chMeta = extractChapterItemMetaMap(exploreData);
    if (chMeta.size > 0) {
      for (const [k, v] of Object.entries(nextChapterDone)) {
        const meta = chMeta.get(k);
        if (meta && Boolean(v) === Boolean(meta.defaultDone)) {
          delete nextChapterDone[k];
          prunedCount += 1;
        }
      }
    }

    const nextQuestDone = { ...(st.questDone || {}) };
    const qMeta = extractQuestMetaMap(exploreData);
    if (qMeta.size > 0) {
      for (const [id, v] of Object.entries(nextQuestDone)) {
        const meta = qMeta.get(id);
        if (meta && Boolean(v) === Boolean(meta.defaultDone)) {
          delete nextQuestDone[id];
          prunedCount += 1;
        }
      }
    }

    const nextExploreVisited = { ...(st.exploreVisited || {}) };
    const spMeta = extractSpotMetaMap(exploreData);
    if (spMeta.size > 0) {
      for (const [id, v] of Object.entries(nextExploreVisited)) {
        const meta = spMeta.get(id);
        if (!v || (meta && meta.defaultVisited)) {
          delete nextExploreVisited[id];
          prunedCount += 1;
        }
      }
    }

    const nextRoutePicks = { ...(st.routePicks || {}) };
    const proposals = (routeData && routeData.routeProposals) || [];
    if (proposals.length > 0) {
      const propByName = new Map(proposals.map(p => [p.name, p]));
      for (const [nm, pick] of Object.entries(nextRoutePicks)) {
        const pr = propByName.get(nm);
        const note = pick && pick.note ? String(pick.note).trim() : "";
        if (pr && pr.defaultPick && pick && pick.optionId === pr.defaultPick && !note) {
          delete nextRoutePicks[nm];
          prunedCount += 1;
        }
      }
    }

    const nextStargazeSaved = { ...(st.stargazeSaved || {}) };
    const chars = (routeData && routeData.chars) || [];
    const nextInfo = { ...(st.info || {}) };
    if (chars.length > 0) {
      const charByName = new Map(chars.map(c => [c.name, c]));
      for (const [nm, entry] of Object.entries(nextStargazeSaved)) {
        const c = charByName.get(nm);
        if (isStargazeAbsorbedByServer(entry, c)) {
          delete nextStargazeSaved[nm];
          prunedCount += 1;
        }
      }
      const charBySlug = new Map(chars.map(c => [U.slug(c), c]));
      for (const [sl, inf] of Object.entries(nextInfo)) {
        const c = charBySlug.get(sl);
        if (!c || !inf || typeof inf !== "object") continue;
        const sameLv = inf.level == null || inf.level === c.level;
        const sameCls = !inf.curClass || inf.curClass === (c.curClass || "");
        const baseOwned = c.owned || [];
        const sameOwned = !Array.isArray(inf.owned) || (
          inf.owned.length === baseOwned.length && baseOwned.every(x => inf.owned.includes(x))
        );
        const sameSkills = !inf.skills || Object.entries(inf.skills).every(
          ([sk, rk]) => !rk || rk === ((c.skills && c.skills[sk]) || "")
        );
        if (sameLv && sameCls && sameOwned && sameSkills) {
          delete nextInfo[sl];
          prunedCount += 1;
        }
      }
    }

    return {
      changed: prunedCount > 0,
      prunedCount,
      info: nextInfo,
      chapterDone: nextChapterDone,
      questDone: nextQuestDone,
      exploreVisited: nextExploreVisited,
      routePicks: nextRoutePicks,
      stargazeSaved: nextStargazeSaved,
    };
  }

  function countObjKeys(obj) {
    return obj && typeof obj === "object" ? Object.keys(obj).length : 0;
  }

  /**
   * 检测线上上传数据是否已推进到新快照（routeData.rulesMeta.shotKey / exploreData.shotKey
   * 或 exploreData.exploreSnapshotKey 发生变化），并在推进时自动清空旧本地升级数据与标记状态：
   * - 场景 A（全局快照 shotKey 推进，如 shot_1222 → shot_1227）：
   *   清空全部本地升级数据（prog / info / stargazeSaved）与全部本地标记状态（chapterDone / questDone / exploreVisited），
   *   同时按最新默认方案剔除无备注的冗余 routePicks（保留用户未解决的 planComments）。
   * - 场景 B（同 shotKey 下探索/章节/支线/材料快照 exploreSnapshotKey 推进）：
   *   清空全部本地标记状态（chapterDone / questDone / exploreVisited），并继续执行单角色升级消解。
   * - 场景 C（同一快照）：
   *   保留真实本地离线改动，仅按单角色 charSig 变化与线上 defaultDone 自动消解已被吸收的条目。
   * 纯函数，不修改输入对象，零 DOM 依赖。
   */
  function reconcileOnlineSnapshotReset(state, routeData, exploreData) {
    const st = state || {};
    const curRouteShotKey = String(
      (routeData && routeData.rulesMeta && routeData.rulesMeta.shotKey) ||
      (exploreData && exploreData.shotKey) ||
      ""
    ).trim();
    const curExploreShotKey = String((exploreData && exploreData.exploreSnapshotKey) || "").trim();
    const savedRouteShotKey = typeof st.progShotKey === "string" ? st.progShotKey.trim() : "";
    const savedExploreShotKey = typeof st.exploreShotKey === "string" ? st.exploreShotKey.trim() : "";
    const chars = (routeData && Array.isArray(routeData.chars) && routeData.chars) || null;

    const freshCharSigs = chars
      ? Object.fromEntries(chars.map(c => [U.slug(c), RL.charSnapshotSig(c)]))
      : null;

    const pruneDefaultPicks = picks => {
      const nextPicks = { ...(picks || {}) };
      const proposals = (routeData && routeData.routeProposals) || [];
      let removed = 0;
      if (proposals.length > 0) {
        const propByName = new Map(proposals.map(p => [p.name, p]));
        for (const [nm, pick] of Object.entries(nextPicks)) {
          const pr = propByName.get(nm);
          const note = pick && pick.note ? String(pick.note).trim() : "";
          if (pr && pr.defaultPick && pick && pick.optionId === pr.defaultPick && !note) {
            delete nextPicks[nm];
            removed += 1;
          }
        }
      }
      return { routePicks: nextPicks, removed };
    };

    // 场景 A：全局快照 shotKey 推进（无论先打开 #next 还是 #chapter/#quests/#explore 均即时触发）
    if (savedRouteShotKey && curRouteShotKey && savedRouteShotKey !== curRouteShotKey) {
      const clearedCounts = {
        prog: countObjKeys(st.prog),
        info: countObjKeys(st.info),
        stargazeSaved: countObjKeys(st.stargazeSaved),
        chapterDone: countObjKeys(st.chapterDone),
        questDone: countObjKeys(st.questDone),
        exploreVisited: countObjKeys(st.exploreVisited),
      };
      const upgradeCleared = clearedCounts.prog + clearedCounts.info + clearedCounts.stargazeSaved;
      const markCleared = clearedCounts.chapterDone + clearedCounts.questDone + clearedCounts.exploreVisited;
      const totalCleared = upgradeCleared + markCleared;
      const picked = pruneDefaultPicks(st.routePicks);

      let notice = "";
      if (totalCleared > 0) {
        const parts = [];
        if (upgradeCleared > 0) parts.push(`升级记录 ${upgradeCleared} 项`);
        if (markCleared > 0) parts.push(`标记状态 ${markCleared} 项`);
        notice = `检测到线上已更新数据（${savedRouteShotKey} → ${curRouteShotKey}），已自动清空旧本地${parts.join("与")}`;
      }

      return {
        changed: true,
        resetTriggered: true,
        reason: "shotKey",
        fromKey: savedRouteShotKey,
        toKey: curRouteShotKey,
        clearedCounts,
        upgradeCleared,
        markCleared,
        totalCleared,
        clearedProgKeys: Object.keys(st.prog || {}),
        clearedInfoKeys: Object.keys(st.info || {}),
        notice,
        prog: {},
        info: {},
        stargazeSaved: {},
        chapterDone: {},
        questDone: {},
        exploreVisited: {},
        routePicks: picked.routePicks,
        charSigs: freshCharSigs || {},
        progShotKey: curRouteShotKey,
        exploreShotKey: curExploreShotKey || null,
      };
    }

    // 场景 B：同 shotKey 下探索/章节/支线/材料快照推进 → 清空全部本地标记状态
    const exploreShotAdvanced = Boolean(
      savedExploreShotKey && curExploreShotKey && savedExploreShotKey !== curExploreShotKey
    );

    let nextProg = { ...(st.prog || {}) };
    let nextInfo = { ...(st.info || {}) };
    let nextCharSigs = st.charSigs && typeof st.charSigs === "object" ? { ...st.charSigs } : null;
    let nextStargaze = { ...(st.stargazeSaved || {}) };
    let clearedProgKeys = [];
    let clearedInfoKeys = [];
    let sigClearedSgCount = 0;
    let changed = false;

    if (chars) {
      const prevSigs = nextCharSigs;
      const prevInfoKeys = new Set(Object.keys(nextInfo));
      const san = RL.sanitizeStaleProg(
        chars,
        nextProg,
        nextInfo,
        savedRouteShotKey || null,
        curRouteShotKey || null,
        prevSigs
      );
      nextProg = san.prog;
      nextInfo = san.info || nextInfo;
      clearedProgKeys = Array.isArray(san.prunedKeys) ? san.prunedKeys : [];
      for (const k of prevInfoKeys) {
        if (!(k in nextInfo)) clearedInfoKeys.push(k);
      }
      if (san.changed) changed = true;

      // 若单角色 charSig 在同 shotKey 下推进，同步清理该角色旧观星记录
      if (prevSigs) {
        for (const c of chars) {
          const sl = U.slug(c);
          if (prevSigs[sl] && prevSigs[sl] !== san.charSigs[sl] && c.name && (c.name in nextStargaze)) {
            delete nextStargaze[c.name];
            sigClearedSgCount += 1;
            changed = true;
          }
        }
      }
      if (JSON.stringify(prevSigs || {}) !== JSON.stringify(san.charSigs || {})) {
        nextCharSigs = san.charSigs;
        changed = true;
      }
    }

    let nextChapterDone = { ...(st.chapterDone || {}) };
    let nextQuestDone = { ...(st.questDone || {}) };
    let nextExploreVisited = { ...(st.exploreVisited || {}) };
    let clearedCounts = {
      prog: clearedProgKeys.length,
      info: clearedInfoKeys.length,
      stargazeSaved: sigClearedSgCount,
      chapterDone: 0,
      questDone: 0,
      exploreVisited: 0,
    };

    if (exploreShotAdvanced) {
      clearedCounts.chapterDone = countObjKeys(nextChapterDone);
      clearedCounts.questDone = countObjKeys(nextQuestDone);
      clearedCounts.exploreVisited = countObjKeys(nextExploreVisited);
      nextChapterDone = {};
      nextQuestDone = {};
      nextExploreVisited = {};
      changed = true;
    }

    const aux = reconcileAuxiliaryLocalState(
      {
        ...st,
        prog: nextProg,
        info: nextInfo,
        stargazeSaved: nextStargaze,
        chapterDone: nextChapterDone,
        questDone: nextQuestDone,
        exploreVisited: nextExploreVisited,
      },
      routeData,
      exploreData
    );
    if (aux.changed) changed = true;
    if (aux.info) {
      for (const k of Object.keys(nextInfo)) {
        if (!(k in aux.info) && !clearedInfoKeys.includes(k)) clearedInfoKeys.push(k);
      }
      nextInfo = aux.info;
    }

    const nextProgShotKey = curRouteShotKey || savedRouteShotKey || null;
    const nextExploreShotKey = curExploreShotKey || savedExploreShotKey || null;
    if (nextProgShotKey !== (st.progShotKey || null)) changed = true;
    if (nextExploreShotKey !== (st.exploreShotKey || null)) changed = true;

    const upgradeCleared = clearedCounts.prog + clearedCounts.info + clearedCounts.stargazeSaved;
    const markCleared = clearedCounts.chapterDone + clearedCounts.questDone + clearedCounts.exploreVisited;
    const totalCleared = upgradeCleared + markCleared;

    let notice = "";
    if (exploreShotAdvanced && totalCleared > 0) {
      const parts = [];
      if (upgradeCleared > 0) parts.push(`升级记录 ${upgradeCleared} 项`);
      if (markCleared > 0) parts.push(`标记状态 ${markCleared} 项`);
      notice = `检测到线上探索/章节/支线新数据，已自动清空旧本地${parts.join("与")}`;
    } else if (!exploreShotAdvanced && upgradeCleared > 0) {
      notice = `检测到线上角色数据推进，已自动清空旧本地升级记录 ${upgradeCleared} 项`;
    }

    return {
      changed,
      resetTriggered: exploreShotAdvanced || upgradeCleared > 0,
      reason: exploreShotAdvanced ? "exploreSnapshotKey" : (upgradeCleared > 0 ? "charSig" : ""),
      fromKey: exploreShotAdvanced ? savedExploreShotKey : "",
      toKey: exploreShotAdvanced ? curExploreShotKey : "",
      clearedCounts,
      upgradeCleared,
      markCleared,
      totalCleared,
      clearedProgKeys,
      clearedInfoKeys,
      notice,
      prog: nextProg,
      info: nextInfo,
      stargazeSaved: aux.stargazeSaved,
      chapterDone: aux.chapterDone,
      questDone: aux.questDone,
      exploreVisited: aux.exploreVisited,
      routePicks: aux.routePicks,
      charSigs: nextCharSigs,
      progShotKey: nextProgShotKey,
      exploreShotKey: nextExploreShotKey,
    };
  }

  /**
   * 将所有待同步改动归一化为「待同步安全盘」逐条可检视、可一键定位、可单条撤销的结构化条目列表。
   */
  function buildPendingSyncItems(parts) {
    const p = parts || {};
    const items = [];

    for (const x of p.doneChanges || []) {
      const pk = x.progKey || `${x.slug}-${x.key}`;
      items.push({
        id: `done:${x.slug}:${x.key}`,
        kind: "done",
        badge: "步骤勾选",
        title: `${x.char} · ${x.lvLabel}`,
        detail: `${x.done ? "标为已完成" : "取消完成"}（${x.action}）`,
        jump: { view: "plan", slug: x.slug, stepKey: String(x.key) },
        revert: { kind: "prog_field", progKey: pk, slug: x.slug, stepKey: String(x.key), field: "done" },
      });
    }
    for (const x of p.classOverrides || []) {
      const pk = x.progKey || `${x.slug}-${x.key}`;
      items.push({
        id: `choice:${x.slug}:${x.key}`,
        kind: "choice",
        badge: "改选职业",
        title: `${x.char} · ${x.lvLabel}`,
        detail: `${x.from} → ${x.to}`,
        jump: { view: "plan", slug: x.slug, stepKey: String(x.key) },
        revert: { kind: "prog_field", progKey: pk, slug: x.slug, stepKey: String(x.key), field: "choice" },
      });
    }
    for (const x of p.examChances || []) {
      const pk = x.progKey || `${x.slug}-${x.key}`;
      items.push({
        id: `chance:${x.slug}:${x.key}`,
        kind: "chance",
        badge: "实测概率",
        title: `${x.char} · ${x.lvLabel} 考 ${x.cls}`,
        detail: `实测成功率 ${x.chance}%`,
        jump: { view: "plan", slug: x.slug, stepKey: String(x.key) },
        revert: { kind: "prog_field", progKey: pk, slug: x.slug, stepKey: String(x.key), field: "chance" },
      });
    }
    for (const x of p.charInfoEdits || []) {
      items.push({
        id: `info:${x.slug}`,
        kind: "info",
        badge: "角色状态",
        title: `${x.char}`,
        detail: (x.diffs || []).join("；"),
        jump: { view: "next", slug: x.slug },
        revert: { kind: "info", slug: x.slug },
      });
    }
    for (const x of p.stargazeSaved || []) {
      const seedTxt = x.seed != null
        ? `种子 ${x.seedAfter ?? x.seed}（${(x.observations || []).length} 步观测）`
        : `已记录 ${(x.observations || []).length} 步观星`;
      items.push({
        id: `stargaze:${x.char}`,
        kind: "stargaze",
        badge: "观星种子",
        title: `${x.char}（Lv${x.level ?? "?"} ${x.curClass || ""}）`,
        detail: seedTxt,
        jump: { view: "stargaze", charName: x.char },
        revert: { kind: "stargaze", charName: x.char },
      });
    }
    for (const x of p.routePickChanges || []) {
      items.push({
        id: `pick:${x.char}`,
        kind: "pick",
        badge: "方案改选",
        title: `${x.char}`,
        detail: `${x.title}${x.note ? " ｜ 备注：" + x.note : ""}`,
        jump: { view: "mine", charName: x.char },
        revert: { kind: "route_pick", charName: x.char },
      });
    }
    for (const s of p.visitedSpots || []) {
      items.push({
        id: `spot:${s.id}`,
        kind: "spot",
        badge: "探索采集",
        title: s.name,
        detail: "标为已采集",
        jump: { view: "explore", spotId: s.id },
        revert: { kind: "explore_spot", spotId: s.id },
      });
    }
    for (const ch of p.chapterDoneItems || []) {
      items.push({
        id: `chapter:${ch.key}`,
        kind: "chapter",
        badge: "章节清单",
        title: `${ch.kindLabel} · ${ch.title}`,
        detail: ch.done ? "标为已完成" : "取消完成",
        jump: { view: "chapter", chapterKey: ch.key, nodeId: ch.nodeId || "" },
        revert: { kind: "chapter_done", chapterKey: ch.key },
      });
    }
    for (const q of p.questDoneItems || []) {
      items.push({
        id: `quest:${q.id}`,
        kind: "quest",
        badge: "支线任务",
        title: q.name,
        detail: q.done ? "标为已完成" : "标为未完成",
        jump: { view: "quests", questId: q.id, questName: q.name },
        revert: { kind: "quest_done", questId: q.id },
      });
    }
    for (const c of p.openComments || []) {
      const rawView = String(c.viewHash || c.section || "next").replace(/^#/, "").split("/")[0] || "next";
      const txt = String(c.text || "");
      items.push({
        id: `comment:${c.id}`,
        kind: "comment",
        badge: "待处理批注",
        title: c.targetLabel || c.section || "页面批注",
        detail: txt.length > 72 ? txt.slice(0, 72) + "…" : txt,
        jump: { view: rawView, anchorId: c.anchorId || "", commentId: c.id },
        revert: { kind: "comment", commentId: c.id },
      });
    }
    return items;
  }

  /**
   * 单条安全撤销纯函数：仅精准还原指定待同步项，不影响其余任何本地记录。
   */
  function revertPendingSyncItem(state, revertSpec) {
    const st = state || {};
    const spec = revertSpec && typeof revertSpec === "object" ? revertSpec : null;
    if (!spec || !spec.kind) return { changed: false, nextState: st };

    const next = { ...st };
    if (spec.kind === "prog_field" && spec.progKey && spec.field) {
      const curProg = { ...(st.prog || {}) };
      const entry = curProg[spec.progKey] ? { ...curProg[spec.progKey] } : null;
      if (!entry || !(spec.field in entry)) return { changed: false, nextState: st };
      delete entry[spec.field];
      if (spec.field === "choice" && entry.ok) delete entry.ok;
      if (Object.keys(entry).length === 0) delete curProg[spec.progKey];
      else curProg[spec.progKey] = entry;
      next.prog = curProg;
      if (spec.field === "done" && Array.isArray(st.clientEvents) && spec.slug && spec.stepKey) {
        next.clientEvents = st.clientEvents.filter(ev => !(ev && ev.slug === spec.slug && String(ev.stepKey) === String(spec.stepKey)));
      }
      return { changed: true, nextState: next };
    }
    if (spec.kind === "info" && spec.slug) {
      const curInfo = { ...(st.info || {}) };
      if (!(spec.slug in curInfo)) return { changed: false, nextState: st };
      delete curInfo[spec.slug];
      next.info = curInfo;
      if (Array.isArray(st.clientEvents)) {
        next.clientEvents = st.clientEvents.filter(ev => !(ev && ev.slug === spec.slug && !ev.consumesSeed));
      }
      return { changed: true, nextState: next };
    }
    if (spec.kind === "stargaze" && spec.charName) {
      const curSg = { ...(st.stargazeSaved || {}) };
      if (!(spec.charName in curSg)) return { changed: false, nextState: st };
      delete curSg[spec.charName];
      next.stargazeSaved = curSg;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "route_pick" && spec.charName) {
      const curRp = { ...(st.routePicks || {}) };
      if (!(spec.charName in curRp)) return { changed: false, nextState: st };
      delete curRp[spec.charName];
      next.routePicks = curRp;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "explore_spot" && spec.spotId) {
      const curVis = { ...(st.exploreVisited || {}) };
      if (!(spec.spotId in curVis)) return { changed: false, nextState: st };
      delete curVis[spec.spotId];
      next.exploreVisited = curVis;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "chapter_done" && spec.chapterKey) {
      const curCh = { ...(st.chapterDone || {}) };
      if (!(spec.chapterKey in curCh)) return { changed: false, nextState: st };
      delete curCh[spec.chapterKey];
      next.chapterDone = curCh;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "quest_done" && spec.questId) {
      const curQd = { ...(st.questDone || {}) };
      if (!(spec.questId in curQd)) return { changed: false, nextState: st };
      delete curQd[spec.questId];
      next.questDone = curQd;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "comment" && spec.commentId) {
      const list = Array.isArray(st.planComments) ? st.planComments : [];
      const filtered = list.filter(c => c && c.id !== spec.commentId);
      if (filtered.length === list.length) return { changed: false, nextState: st };
      next.planComments = filtered;
      return { changed: true, nextState: next };
    }
    if (spec.kind === "client_event" && spec.eventId) {
      const list = Array.isArray(st.clientEvents) ? st.clientEvents : [];
      const filtered = list.filter(ev => ev && ev.id !== spec.eventId);
      if (filtered.length === list.length) return { changed: false, nextState: st };
      next.clientEvents = filtered;
      return { changed: true, nextState: next };
    }
    return { changed: false, nextState: st };
  }

  /**
   * 汇总当前浏览器本地的所有离线改动（相对当前站内快照），
   * 包括：已完成步骤、手动改转职、实测考试成功率、角色属性/职业/技能更新、
   * 离线观星反推出的新种子、探索已采点位、章节清单、支线进度、路线方案选择与 Plan Mode 批注。
   */
  function summarizeOfflineChanges(state, routeData, exploreData) {
    const st = state || {};
    const prog = st.prog || {};
    const info = st.info || {};
    const chars = (routeData && routeData.chars) || [];
    const proposals = (routeData && routeData.routeProposals) || [];
    const bySlug = new Map(chars.map(c => [U.slug(c), c]));

    const doneChanges = [];
    const classOverrides = [];
    const examChances = [];
    const charInfoEdits = [];

    for (const c of chars) {
      const sl = U.slug(c);
      const w = RL.walk(c, prog, info);
      for (const row of w.rows) {
        const s = row.s;
        const k = U.keyOf(c, s);
        const p = prog[k];
        if (!p) continue;
        const lvLabel = row.r.exam ? `Lv${row.frm}` : `Lv${row.frm}→${row.to}`;
        const origChoice = RL.recOf(s);
        const origLabel = s.exam ? (s.cls ? `考 ${s.cls}` : "跳过") : s.cls;

        if (typeof p.done === "boolean" && p.done !== row.auto) {
          const curLabel = row.r.exam
            ? (row.r.examCls ? `考 ${row.r.examCls}` : "跳过")
            : row.choice;
          doneChanges.push({
            char: c.name,
            slug: sl,
            key: s.key,
            lvLabel,
            action: curLabel,
            done: p.done,
          });
        }
        if (p.choice && p.choice !== origChoice) {
          const newLabel = RL.isExamChoice(p.choice)
            ? (RL.examChoiceCls(p.choice, s) ? `考 ${RL.examChoiceCls(p.choice, s)}` : "跳过")
            : p.choice;
          classOverrides.push({
            char: c.name,
            slug: sl,
            key: s.key,
            lvLabel,
            from: origLabel,
            to: newLabel,
            rawChoice: p.choice,
          });
        }
        if (typeof p.chance === "number" && Number.isFinite(p.chance)) {
          examChances.push({
            char: c.name,
            slug: sl,
            key: s.key,
            lvLabel,
            cls: (row.r && row.r.examCls) || s.cls || "考试",
            roll: s.roll ?? null,
            chance: p.chance,
            pass: s.roll != null ? s.roll < p.chance : null,
          });
        }
      }

      const inf = info[sl];
      if (inf && typeof inf === "object") {
        const diffs = [];
        if (inf.level != null && inf.level !== c.level) {
          diffs.push(`等级 Lv${c.level ?? "?"}→Lv${inf.level}`);
        }
        if (inf.curClass && inf.curClass !== (c.curClass || "")) {
          diffs.push(`当前职业 ${c.curClass || "—"}→${inf.curClass}`);
        }
        if (Array.isArray(inf.owned)) {
          const baseSet = new Set(c.owned || []);
          const added = inf.owned.filter(x => !baseSet.has(x));
          const removed = (c.owned || []).filter(x => !inf.owned.includes(x));
          if (added.length) diffs.push(`新增已有职业：${added.join("、")}`);
          if (removed.length) diffs.push(`移除职业：${removed.join("、")}`);
        }
        if (inf.skills && typeof inf.skills === "object") {
          const skDiffs = [];
          for (const [sk, rk] of Object.entries(inf.skills)) {
            if (rk && rk !== ((c.skills && c.skills[sk]) || "")) {
              skDiffs.push(`${sk} ${(c.skills && c.skills[sk]) || "—"}→${rk}`);
            }
          }
          if (skDiffs.length) diffs.push(`技能：${skDiffs.join("、")}`);
        }
        if (diffs.length) {
          charInfoEdits.push({ char: c.name, slug: sl, diffs, raw: inf });
        }
      }
    }

    // 离线观星反推出的新种子 / 保存的观星记录（排除已与当前角色线上 curSeed 一致的已吸收记录）
    const stargazeSaved = [];
    const charByName = new Map(chars.map(c => [c.name, c]));
    const sgMap = (st.stargazeSaved && typeof st.stargazeSaved === "object") ? st.stargazeSaved : {};
    for (const [charName, entry] of Object.entries(sgMap)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.seed == null && !(Array.isArray(entry.observations) && entry.observations.length)) continue;
      const c = charByName.get(charName);
      if (isStargazeAbsorbedByServer(entry, c)) {
        continue;
      }
      stargazeSaved.push({
        char: charName,
        level: entry.level ?? null,
        curClass: entry.curClass || "",
        seed: entry.seed ?? null,
        seedAfter: entry.seedAfter ?? null,
        observations: Array.isArray(entry.observations) ? entry.observations : [],
        updatedAt: entry.updatedAt || "",
      });
    }

    // 路线方案改选 / 备注（仅统计本机实际选过或写过备注的改动，排除用户未操作过的默认「待选」提案）
    const routePickChanges = proposals.length
      ? RL.getChangedRoutePicks(proposals, st.routePicks || {}).changed
          .filter(item => item.isDifferentPick || item.hasNote)
          .map(item => ({
            char: item.proposal.name,
            optionId: item.resolved && item.resolved.option ? item.resolved.option.id : null,
            title: item.resolved && item.resolved.option ? item.resolved.option.title : "待选",
            note: (item.resolved && item.resolved.note) || "",
            isDifferentPick: item.isDifferentPick,
          }))
      : [];

    // 探索地图已采集点位（自动排除线上本身已标默认采集的点）
    const spotMetaMap = extractSpotMetaMap(exploreData);
    const visitedSpots = Object.keys(st.exploreVisited || {})
      .filter(id => {
        if (!st.exploreVisited[id]) return false;
        const meta = spotMetaMap.get(id);
        return !(meta && meta.defaultVisited);
      })
      .map(id => {
        const meta = spotMetaMap.get(id);
        return { id, name: (meta && meta.name) || id };
      });

    // 当前章节规划已完成勾选项（仅统计与线上 defaultDone 真正不同的覆盖项，并解析可读名称）
    const chMetaMap = extractChapterItemMetaMap(exploreData);
    const chapterDoneMap = (st.chapterDone && typeof st.chapterDone === "object") ? st.chapterDone : {};
    const chapterDoneItems = [];
    for (const [key, val] of Object.entries(chapterDoneMap)) {
      if (typeof val !== "boolean") continue;
      const meta = chMetaMap.get(key);
      if (meta) {
        if (Boolean(val) === Boolean(meta.defaultDone)) continue;
        chapterDoneItems.push({
          key,
          title: meta.title,
          kindLabel: meta.kindLabel,
          done: Boolean(val),
          defaultDone: Boolean(meta.defaultDone),
          nodeId: meta.nodeId || "",
        });
      } else if (val) {
        chapterDoneItems.push({
          key,
          title: key,
          kindLabel: "章节条目",
          done: true,
          defaultDone: false,
          nodeId: key.startsWith("node:") ? key.slice(5) : "",
        });
      }
    }
    const chapterDoneKeys = chapterDoneItems.map(x => x.key);

    // 全支线任务完成状态改动（仅统计与线上 defaultDone 真正不同的覆盖项）
    const questMetaMap = extractQuestMetaMap(exploreData);
    const questDoneMap = (st.questDone && typeof st.questDone === "object") ? st.questDone : {};
    const questDoneItems = [];
    for (const [id, done] of Object.entries(questDoneMap)) {
      if (typeof done !== "boolean") continue;
      const meta = questMetaMap.get(id);
      if (meta && Boolean(done) === Boolean(meta.defaultDone)) continue;
      questDoneItems.push({
        id,
        name: (meta && meta.name) || id,
        done: Boolean(done),
        defaultDone: meta ? Boolean(meta.defaultDone) : false,
      });
    }
    const questDoneKeys = questDoneItems.map(x => x.id);

    // 未解决 Plan Mode 批注
    const openComments = (Array.isArray(st.planComments) ? st.planComments : []).filter(c => c && !c.resolved);

    // 统一事件溯源日志（source: "client_local"）
    const clientEvents = Array.isArray(st.clientEvents) ? st.clientEvents.filter(Boolean) : [];

    const pendingItems = buildPendingSyncItems({
      doneChanges,
      classOverrides,
      examChances,
      charInfoEdits,
      stargazeSaved,
      routePickChanges,
      visitedSpots,
      chapterDoneItems,
      questDoneItems,
      openComments,
    });

    const totalCount = pendingItems.length;

    return {
      totalCount,
      hasChanges: totalCount > 0 || clientEvents.length > 0,
      doneChanges,
      classOverrides,
      examChances,
      charInfoEdits,
      stargazeSaved,
      routePickChanges,
      visitedSpots,
      chapterDoneKeys,
      chapterDoneItems,
      questDoneKeys,
      questDoneItems,
      openComments,
      clientEvents,
      pendingItems,
      knownSlugCount: bySlug.size,
    };
  }

  /**
   * 打包为可跨设备导出/导入的离线备份 JSON 对象（含统一 eventLog 与 profileId）。
   */
  function buildOfflineBackupPayload(state, meta) {
    const st = state || {};
    const m = meta || {};
    return {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      app: "fe_fortunes_weave",
      exportedAt: new Date().toISOString(),
      version: m.version || "local",
      shotKey: m.shotKey || st.progShotKey || "",
      profileId: st.activeProfileId || "default",
      source: "client_local",
      data: {
        profileId: st.activeProfileId || "default",
        eventLog: Array.isArray(st.clientEvents) ? st.clientEvents : [],
        prog: st.prog || {},
        progShotKey: st.progShotKey || m.shotKey || null,
        charSigs: st.charSigs || null,
        info: st.info || {},
        routePicks: st.routePicks || {},
        planComments: Array.isArray(st.planComments) ? st.planComments : [],
        exploreVisited: st.exploreVisited || {},
        chapterDone: st.chapterDone || {},
        questDone: st.questDone || {},
        stargazeSaved: st.stargazeSaved || {},
      },
    };
  }

  /**
   * 校验并解析导入的离线备份 JSON（同时兼容裸 route-state2 对象、完整备份包与 rng_event_log 标准事件包）。
   */
  function parseOfflineBackupPayload(rawText) {
    let parsed;
    try {
      parsed = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
    } catch (err) {
      return { ok: false, error: "JSON 格式不正确：" + (err && err.message ? err.message : String(err)) };
    }
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "备份内容必须是 JSON 对象" };
    }
    const d = (parsed.data && typeof parsed.data === "object")
      ? parsed.data
      : ((parsed.delta && typeof parsed.delta === "object") ? parsed.delta : parsed);
    const hasEvents = Array.isArray(d.eventLog) || Array.isArray(parsed.events);
    const hasAnyKnownField =
      hasEvents || "prog" in d || "info" in d || "routePicks" in d || "planComments" in d || "exploreVisited" in d || "chapterDone" in d || "questDone" in d || "stargazeSaved" in d;
    if (!hasAnyKnownField) {
      return { ok: false, error: "未识别到有效的离线进度字段（eventLog / prog / info / stargazeSaved 等）" };
    }
    const evList = Array.isArray(d.eventLog) ? d.eventLog : (Array.isArray(parsed.events) ? parsed.events : []);
    return {
      ok: true,
      exportedAt: parsed.exportedAt || "",
      shotKey: parsed.shotKey || d.progShotKey || "",
      profileId: parsed.profileId || d.profileId || "default",
      data: {
        profileId: parsed.profileId || d.profileId || "default",
        eventLog: evList,
        prog: (d.prog && typeof d.prog === "object") ? d.prog : {},
        progShotKey: typeof d.progShotKey === "string" ? d.progShotKey : null,
        charSigs: (d.charSigs && typeof d.charSigs === "object") ? d.charSigs : null,
        info: (d.info && typeof d.info === "object") ? d.info : {},
        routePicks: (d.routePicks && typeof d.routePicks === "object") ? d.routePicks : {},
        planComments: Array.isArray(d.planComments) ? d.planComments : [],
        exploreVisited: (d.exploreVisited && typeof d.exploreVisited === "object") ? d.exploreVisited : {},
        chapterDone: (d.chapterDone && typeof d.chapterDone === "object") ? d.chapterDone : {},
        questDone: (d.questDone && typeof d.questDone === "object") ? d.questDone : {},
        stargazeSaved: (d.stargazeSaved && typeof d.stargazeSaved === "object") ? d.stargazeSaved : {},
      },
    };
  }

  /**
   * 构造发给 AI 同步用的「极简增量 JSON」：
   * 仅保留相对站内快照真正发生改动的结构化数据字段（含标准 source="client_local" eventLog），
   * 绝不倾倒 charSigs、空对象、未改动的默认 routePicks 或已在正文完整写出的批注。
   * 当本次待同步内容仅有批注（无任何结构化进度/转职/观星/探索/事件改动）时返回 null，彻底免去多余 JSON。
   */
  function buildCompactSyncDelta(summary, state, meta) {
    const sum = summary || {};
    const st = state || {};
    const m = meta || {};
    const delta = {};

    if (Array.isArray(st.clientEvents) && st.clientEvents.length) {
      delta.eventLog = st.clientEvents;
    }

    const changedProgKeys = new Set();
    for (const list of [sum.doneChanges, sum.classOverrides, sum.examChances]) {
      for (const x of list || []) {
        if (!x) continue;
        if (x.progKey) changedProgKeys.add(x.progKey);
        if (x.slug && x.key != null) {
          changedProgKeys.add(`${x.slug}-${x.key}`);
          changedProgKeys.add(`${x.slug}:${x.key}`);
        }
      }
    }
    if (changedProgKeys.size && st.prog) {
      const progDelta = {};
      for (const k of changedProgKeys) {
        if (st.prog[k]) progDelta[k] = st.prog[k];
      }
      if (Object.keys(progDelta).length) delta.prog = progDelta;
    }

    if ((sum.charInfoEdits || []).length && st.info) {
      const infoDelta = {};
      for (const x of sum.charInfoEdits) {
        if (x.slug && st.info[x.slug]) infoDelta[x.slug] = st.info[x.slug];
      }
      if (Object.keys(infoDelta).length) delta.info = infoDelta;
    }

    if ((sum.stargazeSaved || []).length && st.stargazeSaved) {
      const sgDelta = {};
      for (const x of sum.stargazeSaved) {
        if (x.char && st.stargazeSaved[x.char]) sgDelta[x.char] = st.stargazeSaved[x.char];
      }
      if (Object.keys(sgDelta).length) delta.stargazeSaved = sgDelta;
    }

    if ((sum.routePickChanges || []).length && st.routePicks) {
      const rpDelta = {};
      for (const x of sum.routePickChanges) {
        if (x.char && st.routePicks[x.char]) rpDelta[x.char] = st.routePicks[x.char];
      }
      if (Object.keys(rpDelta).length) delta.routePicks = rpDelta;
    }

    if ((sum.visitedSpots || []).length) {
      const visDelta = {};
      for (const s of sum.visitedSpots) if (s.id) visDelta[s.id] = true;
      if (Object.keys(visDelta).length) delta.exploreVisited = visDelta;
    }

    if ((sum.chapterDoneItems || []).length) {
      const chDelta = {};
      for (const item of sum.chapterDoneItems) chDelta[item.key] = Boolean(item.done);
      if (Object.keys(chDelta).length) delta.chapterDone = chDelta;
    } else if ((sum.chapterDoneKeys || []).length) {
      const chDelta = {};
      for (const k of sum.chapterDoneKeys) chDelta[k] = true;
      if (Object.keys(chDelta).length) delta.chapterDone = chDelta;
    }

    if ((sum.questDoneItems || []).length) {
      const qDelta = {};
      for (const item of sum.questDoneItems) if (item && item.id) qDelta[item.id] = Boolean(item.done);
      if (Object.keys(qDelta).length) delta.questDone = qDelta;
    }

    if (!Object.keys(delta).length) return null;
    const out = { version: m.version || "local", profileId: st.activeProfileId || "default", source: "client_local" };
    if (m.shotKey || st.progShotKey) out.shotKey = m.shotKey || st.progShotKey;
    out.delta = delta;
    return out;
  }

  /**
   * 生成可直接发给 AI / 同步回仓库的离线改动报告（人类可读 Markdown；仅在存在结构化进度改动时附极简增量 JSON）。
   */
  function formatOfflineSyncMarkdown(summary, state, meta) {
    const sum = summary || { totalCount: 0, hasChanges: false };
    const st = state || {};
    const m = meta || {};
    const profTxt = st.activeProfileId && st.activeProfileId !== "default" ? ` ｜ 档案：\`${st.activeProfileId}\`` : "";
    const lines = [
      "# 万紫千红 · 离线进度同步包",
      `> 基线版本：\`${m.version || "local"}\` ｜ 快照：\`${m.shotKey || "unknown"}\`${profTxt} ｜ 来源：\`client_local\` ｜ 导出时间：\`${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\` ｜ 待同步改动：共 **${sum.totalCount}** 项`,
      "",
    ];

    if (!sum.hasChanges) {
      lines.push("当前浏览器本地暂无未同步的离线改动。");
      return lines.join("\n");
    }

    if (sum.clientEvents && sum.clientEvents.length) {
      lines.push(`## 零、统一乱数变更事件（\`source: client_local\` · ${sum.clientEvents.length} 条）`);
      for (const ev of sum.clientEvents) {
        const sdTxt = ev.seedBefore != null ? `seed \`${ev.seedBefore}\`→\`${ev.seedAfter}\`` : "0 乱数";
        lines.push(`- **${ev.char}** [\`${ev.type}\`] Lv${ev.levelBefore ?? "?"}→${ev.levelAfter ?? "?"} ${ev.classBefore || "—"}→${ev.classAfter || "—"}（${sdTxt}，${ev.note || ""}）`);
      }
      lines.push("");
    }

    if (sum.doneChanges && sum.doneChanges.length) {
      lines.push(`## 一、已完成步骤（${sum.doneChanges.length} 项）`);
      for (const x of sum.doneChanges) {
        lines.push(`- **${x.char}** ${x.lvLabel}：${x.done ? "已完成" : "取消完成"}（${x.action}，step \`${x.key}\`）`);
      }
      lines.push("");
    }

    if (sum.classOverrides && sum.classOverrides.length) {
      lines.push(`## 二、手动更改转职 / 职业选择（${sum.classOverrides.length} 项）`);
      for (const x of sum.classOverrides) {
        lines.push(`- **${x.char}** ${x.lvLabel}（step \`${x.key}\`）：原规划 \`${x.from}\` → 改为 **\`${x.to}\`**`);
      }
      lines.push("");
    }

    if (sum.examChances && sum.examChances.length) {
      lines.push(`## 三、实测考试成功率（${sum.examChances.length} 项）`);
      for (const x of sum.examChances) {
        const resTxt = x.pass === true ? "必过" : x.pass === false ? "会失败" : "待判定";
        lines.push(`- **${x.char}** ${x.lvLabel} 考 ${x.cls}：游戏显示 **${x.chance}%**（判定值 ${x.roll ?? "?"}% → ${resTxt}）`);
      }
      lines.push("");
    }

    if (sum.charInfoEdits && sum.charInfoEdits.length) {
      lines.push(`## 四、角色等级 / 已有职业 / 技能更新（${sum.charInfoEdits.length} 项）`);
      for (const x of sum.charInfoEdits) {
        lines.push(`- **${x.char}**：${x.diffs.join("；")}`);
      }
      lines.push("");
    }

    if (sum.stargazeSaved && sum.stargazeSaved.length) {
      lines.push(`## 五、离线观星记录与 31 位种子（${sum.stargazeSaved.length} 项）`);
      for (const x of sum.stargazeSaved) {
        const seedTxt = x.seed != null ? `起点种子 \`${x.seed}\`${x.seedAfter != null ? ` → 观星后当前种子 \`${x.seedAfter}\`` : ""}` : "尚未唯一锁定种子";
        lines.push(`- **${x.char}**（Lv${x.level ?? "?"} ${x.curClass || ""}）：${seedTxt}（记录 ${x.observations.length} 步）`);
      }
      lines.push("");
    }

    if (sum.routePickChanges && sum.routePickChanges.length) {
      lines.push(`## 六、路线方案改选 / 备注（${sum.routePickChanges.length} 项）`);
      for (const x of sum.routePickChanges) {
        lines.push(`- **${x.char}**：${x.title}${x.optionId ? ` [\`${x.optionId}\`]` : ""}${x.note ? `｜备注：${x.note}` : ""}`);
      }
      lines.push("");
    }

    if (sum.visitedSpots && sum.visitedSpots.length) {
      lines.push(`## 七、探索地图已采集点位（${sum.visitedSpots.length} 处）`);
      lines.push("- " + sum.visitedSpots.map(s => `${s.name} (\`${s.id}\`)`).join("、"));
      lines.push("");
    }

    if (sum.chapterDoneItems && sum.chapterDoneItems.length) {
      lines.push(`## 章节规划状态改动（${sum.chapterDoneItems.length} 项）`);
      lines.push("- " + sum.chapterDoneItems.map(x => `${x.kindLabel}·${x.title}（${x.done ? "已完成" : "标为未完成"}，\`${x.key}\`）`).join("、"));
      lines.push("");
    } else if (sum.chapterDoneKeys && sum.chapterDoneKeys.length) {
      lines.push(`## 章节规划已完成项（${sum.chapterDoneKeys.length} 项）`);
      lines.push("- " + sum.chapterDoneKeys.map(k => `\`${k}\``).join("、"));
      lines.push("");
    }

    if (sum.questDoneItems && sum.questDoneItems.length) {
      lines.push(`## 支线任务进度（${sum.questDoneItems.length} 项）`);
      lines.push("- " + sum.questDoneItems.map(x => `${x.name}（${x.done ? "已完成" : "标为未完成"}，\`${x.id}\`）`).join("、"));
      lines.push("");
    }

    if (sum.openComments && sum.openComments.length) {
      lines.push(`## 待处理批注（${sum.openComments.length} 条）`);
      for (const c of sum.openComments) {
        const locParts = [];
        const vh = c.viewHash || (c.section ? "#" + c.section : "");
        if (vh) locParts.push(`视图 \`${vh}\``);
        if (c.anchorId) locParts.push(`id \`#${c.anchorId}\``);
        if (c.xpath) locParts.push(`XPath \`${c.xpath}\``);
        const loc = locParts.join(" · ");
        lines.push(`- **${c.targetLabel || c.section || "页面"}**：${c.text}`);
        if (c.quote) lines.push(`  - 引用：「${c.quote}」`);
        if (loc) lines.push(`  - 定位：${loc}`);
      }
      lines.push("");
    }

    const compactDelta = buildCompactSyncDelta(sum, state, m);
    if (compactDelta) {
      lines.push("## 增量同步 JSON（含前后端同构 eventLog，仅含实际改动项）");
      lines.push("```json");
      lines.push(JSON.stringify(compactDelta));
      lines.push("```");
    }
    return lines.join("\n").trimEnd();
  }

  return {
    BACKUP_SCHEMA_VERSION,
    extractChapterItemMetaMap,
    extractQuestMetaMap,
    extractSpotMetaMap,
    isStargazeAbsorbedByServer,
    reconcileAuxiliaryLocalState,
    reconcileOnlineSnapshotReset,
    buildPendingSyncItems,
    revertPendingSyncItem,
    summarizeOfflineChanges,
    buildOfflineBackupPayload,
    buildCompactSyncDelta,
    parseOfflineBackupPayload,
    formatOfflineSyncMarkdown,
  };
});
