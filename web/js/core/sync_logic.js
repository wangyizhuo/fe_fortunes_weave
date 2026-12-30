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

  const SKILL_RANK_ORDER = ["", "E", "E+", "D", "D+", "C", "C+", "B", "B+", "A", "A+", "S", "S+"];

  function skillRankIndex(rk) {
    const idx = SKILL_RANK_ORDER.indexOf(String(rk || "").trim().toUpperCase());
    return idx >= 0 ? idx : -1;
  }

  /**
   * 角色本地状态覆写（info[slug]）与最新服务端角色 c 逐字段语义去重：
   * - 与服务端相同或已被服务端追平/超越的字段自动去重；
   * - 服务端尚未包含的本地字段（如更高技能、新增已考职业、未同步转职/升级）完整保留，
   *   且 owned 自动与服务端最新 c.owned 合并，防止丢失服务端新增职业。
   */
  function dedupCharInfoAgainstServer(inf, c) {
    if (!c || !inf || typeof inf !== "object") {
      return { nextInf: inf || null, changed: false, removedEntire: false };
    }
    const baseLv = c.level != null ? Number(c.level) : null;
    const baseCls = String(c.curClass || "");
    const baseOwned = Array.isArray(c.owned) ? c.owned : [];
    const baseOwnedSet = new Set(baseOwned);
    const baseSkills = (c.skills && typeof c.skills === "object") ? c.skills : {};

    let hasAnyDiff = false;
    const cleaned = {};

    // 1) level：仅当本地等级严格高于服务端等级时保留；等于或落后于服务端则去重
    const locLv = inf.level != null ? Number(inf.level) : null;
    if (locLv != null && (baseLv == null || locLv > baseLv)) {
      cleaned.level = locLv;
      hasAnyDiff = true;
    }

    // 2) curClass：与服务端相同则去重；若旧本地记录针对的等级已低于当前服务端等级则视为过时去重；否则保留
    const locCls = inf.curClass ? String(inf.curClass) : "";
    const staleOldLevelCls = locLv != null && baseLv != null && locLv < baseLv;
    if (locCls && locCls !== baseCls && !staleOldLevelCls) {
      cleaned.curClass = locCls;
      if (inf.curClassLv != null) cleaned.curClassLv = inf.curClassLv;
      hasAnyDiff = true;
    }

    // 3) owned：去除服务端已拥有的职业，仅保留服务端尚无的新增职业（并与服务端最新 owned 合并）
    if (Array.isArray(inf.owned)) {
      const extraOwned = inf.owned.filter(x => x && !baseOwnedSet.has(x));
      if (extraOwned.length > 0) {
        cleaned.owned = [...new Set([...baseOwned, ...extraOwned])];
        hasAnyDiff = true;
      }
    }

    // 4) skills：去除与服务端相同或服务端已达到/超越的技能，仅保留服务端尚未同步的本地技能提升
    if (inf.skills && typeof inf.skills === "object") {
      const remainSkills = {};
      for (const [sk, rk] of Object.entries(inf.skills)) {
        if (!rk) continue;
        const srvRk = String(baseSkills[sk] || "");
        if (rk === srvRk) continue;
        const locIdx = skillRankIndex(rk);
        const srvIdx = skillRankIndex(srvRk);
        if (locIdx >= 0 && srvIdx >= 0 && srvIdx >= locIdx) continue;
        remainSkills[sk] = rk;
      }
      if (Object.keys(remainSkills).length > 0) {
        cleaned.skills = remainSkills;
        hasAnyDiff = true;
      }
    }

    if (!hasAnyDiff) {
      return { nextInf: null, changed: true, removedEntire: true };
    }
    // 补全 RL.charInfo 期望的基础字段语义（仅当其余字段确有本地差异时）
    const finalInf = {
      level: cleaned.level != null ? cleaned.level : baseLv,
      owned: cleaned.owned || [...baseOwned],
      skills: cleaned.skills ? { ...baseSkills, ...cleaned.skills } : { ...baseSkills },
    };
    if (cleaned.curClass) finalInf.curClass = cleaned.curClass;
    if (cleaned.curClassLv != null) finalInf.curClassLv = cleaned.curClassLv;
    const changed = JSON.stringify(finalInf) !== JSON.stringify(inf);
    return { nextInf: finalInf, changed, removedEntire: false };
  }

  /**
   * 逐步骤本地进度（prog）与最新服务端角色列表语义去重与重锚定：
   * - 与服务端推荐/自动态完全一致的字段去重；
   * - 已被服务端消费的种子（seedBefore 已被推进越过）自动去重；
   * - 服务端未推进的角色完整保留其本地未同步步骤（仅剔除已与新推荐一致的 choice/done）；
   * - 服务端已推进的角色：带 seed（或由 clientEvents 锚定 / 唯一 roll 锚定）且仍在新窗口内的未来步骤自动重锚定到新 stepKey 保留，
   *   无锚点的旧偏移步骤安全剔除防止错位污染。
   */
  function dedupProgAgainstServer(chars, prog, nextInfo, savedCharSigs, savedShotKey, currentShotKey, clientEvents) {
    const src = (prog && typeof prog === "object") ? prog : {};
    const freshCharSigs = {};
    for (const c of chars || []) {
      freshCharSigs[U.slug(c)] = RL.charSnapshotSig(c);
    }

    // 从 clientEvents 建立 `${slug}-${stepKey}` -> { seed, roll } 锚点索引
    const evAnchorByKey = new Map();
    for (const ev of (Array.isArray(clientEvents) ? clientEvents : [])) {
      if (ev && ev.slug && ev.stepKey && ev.seedBefore != null) {
        evAnchorByKey.set(`${ev.slug}-${ev.stepKey}`, {
          seed: Number(ev.seedBefore) & 0x7fffffff,
          roll: ev.roll != null ? Number(ev.roll) : null,
        });
      }
    }

    const prevSigs = (savedCharSigs && typeof savedCharSigs === "object" && Object.keys(savedCharSigs).length > 0)
      ? savedCharSigs
      : null;
    const shotChanged = Boolean(savedShotKey && currentShotKey && savedShotKey !== currentShotKey);

    const nextProg = {};
    const prunedKeys = [];
    let rebasedCount = 0;
    let changed = false;

    const charBySlug = new Map((chars || []).map(c => [U.slug(c), c]));
    const handledKeys = new Set();

    for (const c of chars || []) {
      const sl = U.slug(c);
      const freshSig = freshCharSigs[sl];
      const prevSig = prevSigs ? prevSigs[sl] : null;
      const charAdvanced = prevSig ? (prevSig !== freshSig) : shotChanged;

      const stepByKey = new Map();
      const stepBySeed = new Map();
      const rollCount = new Map();
      const stepByRoll = new Map();
      for (const s of (c.steps || [])) {
        if (!s) continue;
        stepByKey.set(String(s.key), s);
        if (s.seed != null) stepBySeed.set(Number(s.seed) & 0x7fffffff, s);
        if (s.roll != null) {
          const rk = String(s.roll);
          rollCount.set(rk, (rollCount.get(rk) || 0) + 1);
          stepByRoll.set(rk, s);
        }
      }

      const cleanWalk = RL.walk(c, {}, nextInfo || {});
      const cleanAutoByKey = new Map();
      for (const row of (cleanWalk.rows || [])) {
        if (row && row.s) cleanAutoByKey.set(String(row.s.key), Boolean(row.auto));
      }

      const prefix = `${sl}-`;
      for (const [k, rawP] of Object.entries(src)) {
        if (!k.startsWith(prefix)) continue;
        handledKeys.add(k);
        if (!rawP || typeof rawP !== "object") {
          prunedKeys.push(k);
          changed = true;
          continue;
        }
        const stepKeyPart = k.slice(prefix.length);
        const evAnc = evAnchorByKey.get(k) || null;
        const ancSeed = rawP.seed != null ? (Number(rawP.seed) & 0x7fffffff) : (evAnc ? evAnc.seed : null);
        const ancRoll = rawP.roll != null ? Number(rawP.roll) : (evAnc ? evAnc.roll : null);

        let targetStep = null;
        if (ancSeed != null) {
          // 若服务端 curSeed 已到达或推进越过 nextSeed31(ancSeed)，说明该乱数步已被服务端吸收 → 去重
          if (c.curSeed != null && isSeedReachableWithin(nextSeed31(ancSeed), c.curSeed, 40)) {
            prunedKeys.push(k);
            changed = true;
            continue;
          }
          if (stepBySeed.has(ancSeed)) {
            targetStep = stepBySeed.get(ancSeed);
          } else {
            prunedKeys.push(k);
            changed = true;
            continue;
          }
        } else if (!charAdvanced) {
          targetStep = stepByKey.get(stepKeyPart) || null;
          if (!targetStep) {
            prunedKeys.push(k);
            changed = true;
            continue;
          }
        } else if (ancRoll != null && rollCount.get(String(ancRoll)) === 1) {
          targetStep = stepByRoll.get(String(ancRoll)) || null;
        } else {
          // 角色已推进且旧条目无种子/唯一 roll 锚点，无法安全映射到新步号 → 剔除以防错位污染
          prunedKeys.push(k);
          changed = true;
          continue;
        }

        if (!targetStep) {
          prunedKeys.push(k);
          changed = true;
          continue;
        }

        // 针对目标步骤做字段级语义去重（与服务端推荐/默认完全一致的字段直接剔除）
        const recChoice = RL.recOf(targetStep);
        const autoDone = cleanAutoByKey.get(String(targetStep.key));
        const kept = {};
        if (typeof rawP.done === "boolean" && rawP.done !== autoDone) {
          kept.done = rawP.done;
        }
        if (rawP.choice && rawP.choice !== recChoice) {
          kept.choice = rawP.choice;
          if (rawP.ok) kept.ok = true;
        }
        if (typeof rawP.chance === "number" && Number.isFinite(rawP.chance)) {
          kept.chance = rawP.chance;
        }

        if (Object.keys(kept).length === 0) {
          prunedKeys.push(k);
          changed = true;
          continue;
        }

        if (targetStep.seed != null) kept.seed = Number(targetStep.seed) & 0x7fffffff;
        else if (ancSeed != null) kept.seed = ancSeed;
        if (targetStep.roll != null) kept.roll = Number(targetStep.roll);
        else if (ancRoll != null) kept.roll = ancRoll;

        const newKey = U.keyOf(c, targetStep);
        if (newKey !== k) {
          rebasedCount += 1;
          changed = true;
        } else if (JSON.stringify(kept) !== JSON.stringify(rawP)) {
          changed = true;
        }
        nextProg[newKey] = kept;
      }

      // 兼容无 savedShotKey 的老旧遗留数据：若旧 choice 导致原本无缺职业的角色报错「前面没有考到它」，剥离失效 choice
      if (!savedShotKey) {
        const wCur = RL.walk(c, nextProg, nextInfo || {});
        const curHasMissing = (wCur.rows || []).some(r => !r.done && r.missing);
        if (curHasMissing) {
          const cleanHasMissing = (cleanWalk.rows || []).some(r => !r.done && r.missing);
          if (!cleanHasMissing) {
            for (const s of (c.steps || [])) {
              const sk = U.keyOf(c, s);
              if (nextProg[sk] && nextProg[sk].choice !== undefined) {
                delete nextProg[sk].choice;
                delete nextProg[sk].ok;
                const meaningful = ("done" in nextProg[sk]) || ("chance" in nextProg[sk]);
                if (!meaningful) {
                  delete nextProg[sk];
                  prunedKeys.push(sk);
                }
                changed = true;
              }
            }
          }
        }
      }
    }

    // 清理未知角色的孤立 prog key
    for (const k of Object.keys(src)) {
      if (handledKeys.has(k)) continue;
      const slugPart = k.split("-")[0];
      if (!charBySlug.has(slugPart)) {
        prunedKeys.push(k);
        changed = true;
      }
    }

    return {
      prog: nextProg,
      charSigs: freshCharSigs,
      prunedKeys,
      rebasedCount,
      keptCount: Object.keys(nextProg).length,
      changed,
    };
  }

  /**
   * 自动清理本机存储中「已被最新线上快照吸收 / 与线上默认态完全一致」的冗余覆盖，
   * 仅保留服务端尚未包含的真实本地改动。
   * 纯函数，不修改输入对象。
   */
  function reconcileAuxiliaryLocalState(state, routeData, exploreData) {
    const st = state || {};
    let prunedCount = 0;
    const prunedByKind = {
      info: 0,
      chapterDone: 0,
      questDone: 0,
      exploreVisited: 0,
      routePicks: 0,
      stargazeSaved: 0,
    };

    const nextChapterDone = { ...(st.chapterDone || {}) };
    const chMeta = extractChapterItemMetaMap(exploreData);
    if (chMeta.size > 0) {
      for (const [k, v] of Object.entries(nextChapterDone)) {
        const meta = chMeta.get(k);
        if (!meta || Boolean(v) === Boolean(meta.defaultDone)) {
          delete nextChapterDone[k];
          prunedCount += 1;
          prunedByKind.chapterDone += 1;
        }
      }
    }

    const nextQuestDone = { ...(st.questDone || {}) };
    const qMeta = extractQuestMetaMap(exploreData);
    if (qMeta.size > 0) {
      for (const [id, v] of Object.entries(nextQuestDone)) {
        const meta = qMeta.get(id);
        if (!meta || Boolean(v) === Boolean(meta.defaultDone)) {
          delete nextQuestDone[id];
          prunedCount += 1;
          prunedByKind.questDone += 1;
        }
      }
    }

    const nextExploreVisited = { ...(st.exploreVisited || {}) };
    const spMeta = extractSpotMetaMap(exploreData);
    if (spMeta.size > 0) {
      for (const [id, v] of Object.entries(nextExploreVisited)) {
        const meta = spMeta.get(id);
        if (!v || !meta || meta.defaultVisited) {
          delete nextExploreVisited[id];
          prunedCount += 1;
          prunedByKind.exploreVisited += 1;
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
          prunedByKind.routePicks += 1;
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
          prunedByKind.stargazeSaved += 1;
        }
      }
      const charBySlug = new Map(chars.map(c => [U.slug(c), c]));
      for (const [sl, inf] of Object.entries(nextInfo)) {
        const c = charBySlug.get(sl);
        if (!c) {
          delete nextInfo[sl];
          prunedCount += 1;
          prunedByKind.info += 1;
          continue;
        }
        const ded = dedupCharInfoAgainstServer(inf, c);
        if (ded.removedEntire) {
          delete nextInfo[sl];
          prunedCount += 1;
          prunedByKind.info += 1;
        } else if (ded.changed) {
          nextInfo[sl] = ded.nextInf;
          prunedCount += 1;
        }
      }
    }

    return {
      changed: prunedCount > 0,
      prunedCount,
      prunedByKind,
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
   * 版本 / 快照更新后的「语义去重」核对纯函数（严禁盲目全清尚未同步至服务端的本地改动）：
   * - 对比最新服务端 routeData / exploreData，自动剔除所有与服务端一致或已被服务端追平吸收的本地改动
   *   （同完成态的 chapterDone / questDone / exploreVisited、同默认方案的无备注 routePicks、
   *    已被追平的 stargazeSaved、info 中与服务端相同/落后的字段、prog 中已被消费的种子或与新推荐一致的选项）；
   * - 服务端尚未包含的本地改动全部精准保留（未推进角色的 prog、带种子锚点的未来步重锚定、info 中服务端尚无的新职业/高技能、
   *   服务端仍未勾选的章节/支线/采集点与全部未处理批注）；
   * - 若用户首屏打开 #chapter 且 routeData 尚未加载、而本地仍有 route 侧改动且 shotKey 推进，返回 needsRouteForDedup=true
   *   通知外壳后台拉取 route.json 完成精准去重，绝不在未看到 routeData 前误清空未同步进度。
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

    const shotAdvanced = Boolean(savedRouteShotKey && curRouteShotKey && savedRouteShotKey !== curRouteShotKey);
    const exploreShotAdvanced = Boolean(savedExploreShotKey && curExploreShotKey && savedExploreShotKey !== curExploreShotKey);

    const hasPendingRouteLocal = Boolean(
      countObjKeys(st.prog) > 0 ||
      countObjKeys(st.info) > 0 ||
      countObjKeys(st.stargazeSaved) > 0 ||
      countObjKeys(st.routePicks) > 0 ||
      (Array.isArray(st.clientEvents) && st.clientEvents.length > 0)
    );
    const needsRouteForDedup = Boolean(!chars && shotAdvanced && hasPendingRouteLocal);

    let nextProg = { ...(st.prog || {}) };
    let nextInfo = { ...(st.info || {}) };
    let nextCharSigs = st.charSigs && typeof st.charSigs === "object" ? { ...st.charSigs } : null;
    let clearedProgKeys = [];
    let clearedInfoKeys = [];
    let rebasedProgCount = 0;
    let changed = false;

    // 1) 辅助与标记类字段语义去重（仅去重与服务端一致/已吸收项，完整保留服务端尚无的本地改动）
    const prevInfoKeys = new Set(Object.keys(nextInfo));
    const aux = reconcileAuxiliaryLocalState(
      {
        ...st,
        prog: nextProg,
        info: nextInfo,
      },
      routeData,
      exploreData
    );
    if (aux.changed) changed = true;
    nextInfo = aux.info || {};
    for (const k of prevInfoKeys) {
      if (!(k in nextInfo)) clearedInfoKeys.push(k);
    }

    // 2) routeData 已到达时，执行逐步骤 prog 语义去重与种子重锚定
    if (chars) {
      const progDed = dedupProgAgainstServer(
        chars,
        nextProg,
        nextInfo,
        nextCharSigs,
        savedRouteShotKey || null,
        curRouteShotKey || null,
        st.clientEvents
      );
      nextProg = progDed.prog;
      clearedProgKeys = progDed.prunedKeys;
      rebasedProgCount = progDed.rebasedCount;
      if (progDed.changed) changed = true;
      if (JSON.stringify(nextCharSigs || {}) !== JSON.stringify(progDed.charSigs || {})) {
        nextCharSigs = progDed.charSigs;
        changed = true;
      }
    }

    // 仅当 routeData 已到达（或本地本就无 route 待去重项）时才推进 progShotKey，避免未拿到 route.json 前丢失去重机会
    const nextProgShotKey = (chars || !needsRouteForDedup)
      ? (curRouteShotKey || savedRouteShotKey || null)
      : (savedRouteShotKey || null);
    const nextExploreShotKey = curExploreShotKey || savedExploreShotKey || null;
    if (nextProgShotKey !== (st.progShotKey || null)) changed = true;
    if (nextExploreShotKey !== (st.exploreShotKey || null)) changed = true;

    const clearedCounts = {
      prog: clearedProgKeys.length,
      info: clearedInfoKeys.length,
      stargazeSaved: aux.prunedByKind.stargazeSaved,
      chapterDone: aux.prunedByKind.chapterDone,
      questDone: aux.prunedByKind.questDone,
      exploreVisited: aux.prunedByKind.exploreVisited,
      routePicks: aux.prunedByKind.routePicks,
    };
    const keptCounts = {
      prog: countObjKeys(nextProg),
      info: countObjKeys(nextInfo),
      stargazeSaved: countObjKeys(aux.stargazeSaved),
      chapterDone: countObjKeys(aux.chapterDone),
      questDone: countObjKeys(aux.questDone),
      exploreVisited: countObjKeys(aux.exploreVisited),
      routePicks: countObjKeys(aux.routePicks),
    };

    const upgradeCleared = clearedCounts.prog + clearedCounts.info + clearedCounts.stargazeSaved;
    const markCleared = clearedCounts.chapterDone + clearedCounts.questDone + clearedCounts.exploreVisited;
    const totalCleared = upgradeCleared + markCleared + clearedCounts.routePicks;
    const totalKept =
      keptCounts.prog + keptCounts.info + keptCounts.stargazeSaved +
      keptCounts.chapterDone + keptCounts.questDone + keptCounts.exploreVisited +
      keptCounts.routePicks;

    const reason = shotAdvanced ? "shotKey" : (exploreShotAdvanced ? "exploreSnapshotKey" : (totalCleared > 0 ? "semanticDedup" : ""));
    const fromKey = shotAdvanced ? savedRouteShotKey : (exploreShotAdvanced ? savedExploreShotKey : "");
    const toKey = shotAdvanced ? curRouteShotKey : (exploreShotAdvanced ? curExploreShotKey : "");

    let notice = "";
    if (totalCleared > 0) {
      const span = fromKey && toKey ? `（${fromKey} → ${toKey}）` : "";
      if (totalKept > 0) {
        notice = `版本更新去重${span}：已自动清理与服务端一致的 ${totalCleared} 项本地改动，保留服务端尚未包含的 ${totalKept} 项本地改动`;
      } else {
        notice = `版本更新去重${span}：本地 ${totalCleared} 项改动均已同步至服务端，已自动清空`;
      }
      if (rebasedProgCount > 0) {
        notice += `（含 ${rebasedProgCount} 步按乱数种子自动重锚定）`;
      }
    }

    return {
      changed,
      resetTriggered: totalCleared > 0 || shotAdvanced || exploreShotAdvanced,
      needsRouteForDedup,
      reason,
      fromKey,
      toKey,
      clearedCounts,
      dedupedCounts: clearedCounts,
      keptCounts,
      upgradeCleared,
      markCleared,
      totalCleared,
      totalDeduped: totalCleared,
      totalKept,
      rebasedProgCount,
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
        const curProg = st.prog || {};
        next.clientEvents = st.clientEvents.filter(ev => {
          if (!ev || ev.slug !== spec.slug) return true;
          if (!ev.consumesSeed) return false;
          // 来自 #next「✓ 升完此级」的 level_up 事件直接推进 info[slug].level（未写 prog.done），
          // 撤销 info[slug] 还原等级时须同步清理这些无 prog.done 支撑的升级事件，避免安全盘残留幽灵事件。
          if (ev.type === "level_up") {
            const pk = ev.stepKey != null ? `${spec.slug}-${ev.stepKey}` : "";
            if (!pk || !(curProg[pk] && curProg[pk].done === true)) return false;
          }
          return true;
        });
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
    dedupCharInfoAgainstServer,
    dedupProgAgainstServer,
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
