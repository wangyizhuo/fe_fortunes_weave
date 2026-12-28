/* 多标签页隔离存储协议、三路字段级合并（3-Way Merge）与并发冲突/覆盖检测（纯逻辑、零 DOM） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.tabSyncLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  const TAB_SYNC_SCHEMA_VERSION = 2;
  const PROFILE_META_KEY = "fe-fw-profiles-meta-v2";
  const PROFILE_DATA_PREFIX = "fe-fw-profile-data-v2:";
  const TAB_CHANNEL_NAME = "fe-fw-tab-sync-v1";

  const DOMAIN_LABELS = {
    prog: "步骤进度",
    info: "角色状态",
    chapterDone: "章节清单",
    questDone: "支线任务",
    exploreVisited: "探索采集",
    routePicks: "路线方案",
    stargazeSaved: "观星记录",
    planComments: "页面批注",
    eventLog: "乱数事件",
    draft_overlap: "草稿覆盖预警",
  };

  const PROG_FIELD_LABELS = {
    done: "完成勾选",
    choice: "改选职业",
    chance: "实测概率",
    ok: "通过标记",
  };

  const INFO_FIELD_LABELS = {
    level: "等级",
    curClass: "当前职业",
    curClassLv: "职业等级",
    owned: "已有职业",
  };

  function profileDataKey(profileId) {
    return PROFILE_DATA_PREFIX + String(profileId || "default");
  }

  function isPlainObject(v) {
    return Boolean(v) && typeof v === "object" && !Array.isArray(v);
  }

  function deepClone(v) {
    if (v == null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(deepClone);
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) out[k] = deepClone(val);
    }
    return out;
  }

  function canonicalString(v) {
    if (v === undefined) return "undefined";
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canonicalString).join(",") + "]";
    const keys = Object.keys(v).filter(k => v[k] !== undefined).sort();
    return "{" + keys.map(k => JSON.stringify(k) + ":" + canonicalString(v[k])).join(",") + "}";
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return a == null && b == null;
    if (typeof a !== typeof b) return false;
    if (typeof a !== "object") return false;
    return canonicalString(a) === canonicalString(b);
  }

  function extractProfileData(obj) {
    const d = isPlainObject(obj) ? obj : {};
    return {
      prog: isPlainObject(d.prog) ? deepClone(d.prog) : {},
      progShotKey: typeof d.progShotKey === "string" ? d.progShotKey : null,
      exploreShotKey: typeof d.exploreShotKey === "string" ? d.exploreShotKey : null,
      charSigs: isPlainObject(d.charSigs) ? deepClone(d.charSigs) : null,
      info: isPlainObject(d.info) ? deepClone(d.info) : {},
      routePicks: isPlainObject(d.routePicks) ? deepClone(d.routePicks) : {},
      planComments: Array.isArray(d.planComments) ? deepClone(d.planComments) : [],
      exploreVisited: isPlainObject(d.exploreVisited) ? deepClone(d.exploreVisited) : {},
      chapterDone: isPlainObject(d.chapterDone) ? deepClone(d.chapterDone) : {},
      questDone: isPlainObject(d.questDone) ? deepClone(d.questDone) : {},
      stargazeSaved: isPlainObject(d.stargazeSaved) ? deepClone(d.stargazeSaved) : {},
      eventLog: Array.isArray(d.eventLog)
        ? deepClone(d.eventLog)
        : (Array.isArray(d.clientEvents) ? deepClone(d.clientEvents) : []),
    };
  }

  function cloneProfileData(obj) {
    return extractProfileData(obj);
  }

  function buildProfileEnvelope(opts) {
    const o = opts || {};
    return {
      schemaVersion: TAB_SYNC_SCHEMA_VERSION,
      profileId: String(o.profileId || "default"),
      rev: Math.max(0, Number(o.rev || 0) | 0),
      baseRev: Math.max(0, Number(o.baseRev || 0) | 0),
      writerTabId: String(o.writerTabId || ""),
      updatedAt: String(o.updatedAt || new Date().toISOString()),
      data: extractProfileData(o.data),
    };
  }

  function parseProfileEnvelope(raw) {
    if (!raw) return null;
    try {
      const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!isPlainObject(obj) || !isPlainObject(obj.data)) return null;
      return buildProfileEnvelope(obj);
    } catch (_) {
      return null;
    }
  }

  function makeConflictId(domain, key, field) {
    return `cf:${domain}:${key}${field ? ":" + field : ""}`;
  }

  function formatConflictValue(val) {
    if (val === undefined || val === null) return "（空/未设置）";
    if (typeof val === "boolean") return val ? "已完成 ✓" : "未完成";
    if (typeof val === "number" || typeof val === "string") return String(val);
    if (Array.isArray(val)) return val.length ? val.join("、") : "（空列表）";
    if (isPlainObject(val)) {
      if ("optionId" in val) {
        return `${val.optionId}${val.note ? "（备注：" + val.note + "）" : ""}`;
      }
      if ("text" in val) {
        const t = String(val.text || "");
        return t.length > 36 ? t.slice(0, 36) + "…" : t;
      }
      if ("type" in val && "char" in val) {
        return `${val.char} ${val.type}${val.classAfter ? "→" + val.classAfter : ""}${val.examTarget ? " 考" + val.examTarget : ""}`;
      }
      if ("seedAfter" in val || "seed" in val) {
        return `种子 ${val.seedAfter ?? val.seed}（Lv${val.level ?? "?"}）`;
      }
      const pairs = Object.entries(val)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .slice(0, 4)
        .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("/") : String(v)}`);
      return pairs.length ? pairs.join("，") : "（空对象）";
    }
    return String(val);
  }

  function makeConflict(spec, opts) {
    const o = opts || {};
    const id = makeConflictId(spec.domain, spec.key, spec.field || "");
    return {
      id,
      domain: spec.domain,
      domainLabel: DOMAIN_LABELS[spec.domain] || spec.domain,
      key: String(spec.key || ""),
      field: spec.field ? String(spec.field) : "",
      label: spec.label || `${DOMAIN_LABELS[spec.domain] || spec.domain} · ${spec.key}`,
      baseValue: deepClone(spec.baseValue),
      localValue: deepClone(spec.localValue),
      remoteValue: deepClone(spec.remoteValue),
      appliedSide: spec.appliedSide || (o.prefer === "local" ? "local" : "remote"),
      localTabId: String(o.localTabId || ""),
      remoteTabId: String(o.remoteTabId || ""),
      remoteRev: o.remoteRev != null ? Number(o.remoteRev) : null,
      detectedAt: String(o.nowIso || new Date().toISOString()),
    };
  }

  function mergeScalarThreeWay(baseVal, localVal, remoteVal, prefer) {
    const locChanged = !deepEqual(localVal, baseVal);
    const remChanged = !deepEqual(remoteVal, baseVal);
    if (!locChanged && !remChanged) return { value: deepClone(baseVal), side: "none", conflict: false };
    if (locChanged && !remChanged) return { value: deepClone(localVal), side: "local", conflict: false };
    if (!locChanged && remChanged) return { value: deepClone(remoteVal), side: "remote", conflict: false };
    if (deepEqual(localVal, remoteVal)) return { value: deepClone(localVal), side: "both_same", conflict: false };
    const chosen = prefer === "local" ? localVal : remoteVal;
    return { value: deepClone(chosen), side: prefer === "local" ? "local" : "remote", conflict: true };
  }

  function mergeFlatMapThreeWay(domain, baseMap, localMap, remoteMap, opts, counters, conflicts) {
    const b = isPlainObject(baseMap) ? baseMap : {};
    const l = isPlainObject(localMap) ? localMap : {};
    const r = isPlainObject(remoteMap) ? remoteMap : {};
    const prefer = (opts && opts.prefer) === "local" ? "local" : "remote";
    const keys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
    const out = {};
    for (const k of keys) {
      // routePicks 忽略仅时间戳 at 差异
      const cmpVal = v => {
        if (domain === "routePicks" && isPlainObject(v)) {
          return { optionId: v.optionId || "", note: v.note || "" };
        }
        return v;
      };
      const locChanged = !deepEqual(cmpVal(l[k]), cmpVal(b[k]));
      const remChanged = !deepEqual(cmpVal(r[k]), cmpVal(b[k]));
      if (!locChanged && !remChanged) {
        if (k in b) out[k] = deepClone(b[k]);
      } else if (locChanged && !remChanged) {
        if (k in l) out[k] = deepClone(l[k]);
        counters.localKeptCount += 1;
      } else if (!locChanged && remChanged) {
        if (k in r) out[k] = deepClone(r[k]);
        counters.remoteAppliedCount += 1;
      } else if (deepEqual(cmpVal(l[k]), cmpVal(r[k]))) {
        const pick = (k in l) ? l[k] : r[k];
        if (pick !== undefined) out[k] = deepClone(pick);
      } else {
        const chosen = prefer === "local" ? l[k] : r[k];
        if (chosen !== undefined) out[k] = deepClone(chosen);
        conflicts.push(makeConflict({
          domain,
          key: k,
          label: `${DOMAIN_LABELS[domain] || domain} · ${k}`,
          baseValue: b[k],
          localValue: l[k],
          remoteValue: r[k],
          appliedSide: prefer,
        }, opts));
      }
    }
    return out;
  }

  function mergeProgThreeWay(baseProg, localProg, remoteProg, opts, counters, conflicts) {
    const b = isPlainObject(baseProg) ? baseProg : {};
    const l = isPlainObject(localProg) ? localProg : {};
    const r = isPlainObject(remoteProg) ? remoteProg : {};
    const prefer = (opts && opts.prefer) === "local" ? "local" : "remote";
    const stepKeys = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
    const semanticFields = ["done", "choice", "chance", "ok"];
    const metaFields = ["seed", "roll"];
    const out = {};

    for (const sk of stepKeys) {
      const be = isPlainObject(b[sk]) ? b[sk] : {};
      const le = isPlainObject(l[sk]) ? l[sk] : {};
      const re = isPlainObject(r[sk]) ? r[sk] : {};
      const mergedEntry = {};

      for (const f of semanticFields) {
        const res = mergeScalarThreeWay(be[f], le[f], re[f], prefer);
        if (res.value !== undefined) mergedEntry[f] = res.value;
        if (res.side === "remote") counters.remoteAppliedCount += 1;
        else if (res.side === "local") counters.localKeptCount += 1;
        if (res.conflict) {
          conflicts.push(makeConflict({
            domain: "prog",
            key: sk,
            field: f,
            label: `步骤进度 · ${sk}（${PROG_FIELD_LABELS[f] || f}）`,
            baseValue: be[f],
            localValue: le[f],
            remoteValue: re[f],
            appliedSide: prefer,
          }, opts));
        }
      }

      const hasSemantic = ("done" in mergedEntry) || ("choice" in mergedEntry) || ("chance" in mergedEntry);
      if (hasSemantic) {
        for (const mf of metaFields) {
          const mv = prefer === "local"
            ? (le[mf] !== undefined ? le[mf] : (re[mf] !== undefined ? re[mf] : be[mf]))
            : (re[mf] !== undefined ? re[mf] : (le[mf] !== undefined ? le[mf] : be[mf]));
          if (mv !== undefined) mergedEntry[mf] = mv;
        }
        out[sk] = mergedEntry;
      }
    }
    return out;
  }

  function mergeInfoThreeWay(baseInfo, localInfo, remoteInfo, opts, counters, conflicts) {
    const b = isPlainObject(baseInfo) ? baseInfo : {};
    const l = isPlainObject(localInfo) ? localInfo : {};
    const r = isPlainObject(remoteInfo) ? remoteInfo : {};
    const prefer = (opts && opts.prefer) === "local" ? "local" : "remote";
    const slugs = new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)]);
    const out = {};

    for (const sl of slugs) {
      const be = isPlainObject(b[sl]) ? b[sl] : null;
      const le = isPlainObject(l[sl]) ? l[sl] : null;
      const re = isPlainObject(r[sl]) ? r[sl] : null;

      // 整条增删快速路径
      if (!be && le && !re) {
        out[sl] = deepClone(le);
        counters.localKeptCount += 1;
        continue;
      }
      if (!be && !le && re) {
        out[sl] = deepClone(re);
        counters.remoteAppliedCount += 1;
        continue;
      }
      if (be && !le && deepEqual(re, be)) {
        counters.localKeptCount += 1;
        continue;
      }
      if (be && !re && deepEqual(le, be)) {
        counters.remoteAppliedCount += 1;
        continue;
      }
      if (!le && !re) continue;

      const bObj = be || {};
      const lObj = le || {};
      const rObj = re || {};
      const merged = {};

      // 1) level / curClass / curClassLv
      for (const f of ["level", "curClass", "curClassLv"]) {
        const res = mergeScalarThreeWay(bObj[f], lObj[f], rObj[f], prefer);
        if (res.value !== undefined) merged[f] = res.value;
        if (res.side === "remote") counters.remoteAppliedCount += 1;
        else if (res.side === "local") counters.localKeptCount += 1;
        if (res.conflict) {
          conflicts.push(makeConflict({
            domain: "info",
            key: sl,
            field: f,
            label: `角色状态 · ${sl}（${INFO_FIELD_LABELS[f] || f}）`,
            baseValue: bObj[f],
            localValue: lObj[f],
            remoteValue: rObj[f],
            appliedSide: prefer,
          }, opts));
        }
      }

      // 2) owned：按集合增删三路合并（双方各自新增不同职业无冲突合并；仅一方新增另一方删同一职业才报冲突）
      const bOwned = new Set(Array.isArray(bObj.owned) ? bObj.owned : []);
      const lOwned = new Set(Array.isArray(lObj.owned) ? lObj.owned : []);
      const rOwned = new Set(Array.isArray(rObj.owned) ? rObj.owned : []);
      const allCls = new Set([...bOwned, ...lOwned, ...rOwned]);
      const mergedOwned = [];
      for (const cls of allCls) {
        const inB = bOwned.has(cls);
        const inL = lOwned.has(cls);
        const inR = rOwned.has(cls);
        const res = mergeScalarThreeWay(inB, inL, inR, prefer);
        if (res.value) mergedOwned.push(cls);
        if (res.side === "remote") counters.remoteAppliedCount += 1;
        else if (res.side === "local") counters.localKeptCount += 1;
        if (res.conflict) {
          conflicts.push(makeConflict({
            domain: "info",
            key: sl,
            field: `owned:${cls}`,
            label: `角色已有职业 · ${sl}（${cls}）`,
            baseValue: inB,
            localValue: inL,
            remoteValue: inR,
            appliedSide: prefer,
          }, opts));
        }
      }
      if (mergedOwned.length || Array.isArray(lObj.owned) || Array.isArray(rObj.owned)) {
        merged.owned = mergedOwned;
      }

      // 3) skills：逐技能字段三路合并
      const bSk = isPlainObject(bObj.skills) ? bObj.skills : {};
      const lSk = isPlainObject(lObj.skills) ? lObj.skills : {};
      const rSk = isPlainObject(rObj.skills) ? rObj.skills : {};
      const allSk = new Set([...Object.keys(bSk), ...Object.keys(lSk), ...Object.keys(rSk)]);
      const mergedSkills = {};
      for (const sk of allSk) {
        const res = mergeScalarThreeWay(bSk[sk], lSk[sk], rSk[sk], prefer);
        if (res.value) mergedSkills[sk] = res.value;
        if (res.side === "remote") counters.remoteAppliedCount += 1;
        else if (res.side === "local") counters.localKeptCount += 1;
        if (res.conflict) {
          conflicts.push(makeConflict({
            domain: "info",
            key: sl,
            field: `skills:${sk}`,
            label: `角色技能 · ${sl}（${sk}）`,
            baseValue: bSk[sk],
            localValue: lSk[sk],
            remoteValue: rSk[sk],
            appliedSide: prefer,
          }, opts));
        }
      }
      if (Object.keys(mergedSkills).length || isPlainObject(lObj.skills) || isPlainObject(rObj.skills)) {
        merged.skills = mergedSkills;
      }

      if (Object.keys(merged).length) out[sl] = merged;
    }
    return out;
  }

  function mergeCommentsThreeWay(baseList, localList, remoteList, opts, counters, conflicts) {
    const prefer = (opts && opts.prefer) === "local" ? "local" : "remote";
    const toMap = list => {
      const m = new Map();
      for (const c of (Array.isArray(list) ? list : [])) {
        if (c && c.id) m.set(String(c.id), c);
      }
      return m;
    };
    const bm = toMap(baseList);
    const lm = toMap(localList);
    const rm = toMap(remoteList);
    const allIds = new Set([...bm.keys(), ...lm.keys(), ...rm.keys()]);
    const out = [];

    for (const id of allIds) {
      const bc = bm.get(id);
      const lc = lm.get(id);
      const rc = rm.get(id);
      const res = mergeScalarThreeWay(bc, lc, rc, prefer);
      if (res.side === "remote") counters.remoteAppliedCount += 1;
      else if (res.side === "local") counters.localKeptCount += 1;
      if (res.conflict) {
        // 仅当一方改 text、另一方改 resolved 时仍可无冲突合并
        if (bc && lc && rc) {
          const textRes = mergeScalarThreeWay(bc.text, lc.text, rc.text, prefer);
          const resolvedRes = mergeScalarThreeWay(Boolean(bc.resolved), Boolean(lc.resolved), Boolean(rc.resolved), prefer);
          if (!textRes.conflict && !resolvedRes.conflict) {
            out.push({ ...deepClone(prefer === "local" ? lc : rc), text: textRes.value, resolved: resolvedRes.value });
            continue;
          }
        }
        const chosen = prefer === "local" ? lc : rc;
        if (chosen) out.push(deepClone(chosen));
        const lbl = (lc && lc.targetLabel) || (rc && rc.targetLabel) || (bc && bc.targetLabel) || id;
        conflicts.push(makeConflict({
          domain: "planComments",
          key: id,
          label: `页面批注 · ${lbl}`,
          baseValue: bc,
          localValue: lc,
          remoteValue: rc,
          appliedSide: prefer,
        }, opts));
      } else if (res.value) {
        out.push(res.value);
      }
    }
    out.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || String(a.id || "").localeCompare(String(b.id || "")));
    return out;
  }

  function mergeEventLogThreeWay(baseEvents, localEvents, remoteEvents, opts, counters, conflicts) {
    const prefer = (opts && opts.prefer) === "local" ? "local" : "remote";
    const toMap = list => {
      const m = new Map();
      for (const ev of (Array.isArray(list) ? list : [])) {
        if (ev && ev.id) m.set(String(ev.id), ev);
      }
      return m;
    };
    const bm = toMap(baseEvents);
    const lm = toMap(localEvents);
    const rm = toMap(remoteEvents);
    const allIds = new Set([...bm.keys(), ...lm.keys(), ...rm.keys()]);
    const mergedMap = new Map();

    for (const id of allIds) {
      const res = mergeScalarThreeWay(bm.get(id), lm.get(id), rm.get(id), prefer);
      if (res.side === "remote") counters.remoteAppliedCount += 1;
      else if (res.side === "local") counters.localKeptCount += 1;
      if (res.value) mergedMap.set(id, res.value);
      if (res.conflict) {
        conflicts.push(makeConflict({
          domain: "eventLog",
          key: id,
          label: `乱数事件 · ${id}`,
          baseValue: bm.get(id),
          localValue: lm.get(id),
          remoteValue: rm.get(id),
          appliedSide: prefer,
        }, opts));
      }
    }

    // 额外检查同一角色 + 同一 seedBefore 的并发不同消费动作冲突（如 Tab A 升级 vs Tab B 考试）
    const localNewBySeed = new Map();
    for (const [id, ev] of lm.entries()) {
      if (!bm.has(id) && ev && ev.consumesSeed && ev.seedBefore != null) {
        localNewBySeed.set(`${ev.char}|${Number(ev.seedBefore) >>> 0}`, ev);
      }
    }
    for (const [id, ev] of rm.entries()) {
      if (!bm.has(id) && ev && ev.consumesSeed && ev.seedBefore != null) {
        const sk = `${ev.char}|${Number(ev.seedBefore) >>> 0}`;
        const locEv = localNewBySeed.get(sk);
        if (locEv && locEv.id !== ev.id) {
          const sameAction =
            locEv.type === ev.type &&
            String(locEv.classAfter || "") === String(ev.classAfter || "") &&
            String(locEv.examTarget || "") === String(ev.examTarget || "");
          if (sameAction) {
            // 语义等价并发确认 → 去重保留一条
            mergedMap.delete(prefer === "local" ? ev.id : locEv.id);
          } else {
            // 同一颗乱数被两个标签页做出不同决策 → 显式报冲突
            mergedMap.delete(prefer === "local" ? ev.id : locEv.id);
            conflicts.push(makeConflict({
              domain: "eventLog",
              key: sk,
              label: `同乱数并发决策 · ${ev.char}（种子 ${ev.seedBefore}）`,
              baseValue: null,
              localValue: locEv,
              remoteValue: ev,
              appliedSide: prefer,
            }, opts));
          }
        }
      }
    }

    return [...mergedMap.values()].sort(
      (a, b) => ((Number(a.seq) || 0) - (Number(b.seq) || 0))
        || String(a.at || "").localeCompare(String(b.at || ""))
        || String(a.id || "").localeCompare(String(b.id || ""))
    );
  }

  /**
   * 完整三路字段级合并纯函数：
   * - 不同字段/不同角色/不同任务的并发修改 100% 无损自动合并；
   * - 同一项的相同修改自动收敛去重；
   * - 同一项的不同修改显式产出结构化 conflicts（含 base / local / remote），严禁静默吞并覆盖。
   */
  function mergeProfileThreeWay(baseData, localData, remoteData, opts) {
    const b = extractProfileData(baseData);
    const l = extractProfileData(localData);
    const r = extractProfileData(remoteData);
    const o = opts || {};
    const prefer = o.prefer === "local" ? "local" : "remote";
    const counters = { remoteAppliedCount: 0, localKeptCount: 0 };
    const conflicts = [];

    const merged = {
      prog: mergeProgThreeWay(b.prog, l.prog, r.prog, o, counters, conflicts),
      info: mergeInfoThreeWay(b.info, l.info, r.info, o, counters, conflicts),
      chapterDone: mergeFlatMapThreeWay("chapterDone", b.chapterDone, l.chapterDone, r.chapterDone, o, counters, conflicts),
      questDone: mergeFlatMapThreeWay("questDone", b.questDone, l.questDone, r.questDone, o, counters, conflicts),
      exploreVisited: mergeFlatMapThreeWay("exploreVisited", b.exploreVisited, l.exploreVisited, r.exploreVisited, o, counters, conflicts),
      routePicks: mergeFlatMapThreeWay("routePicks", b.routePicks, l.routePicks, r.routePicks, o, counters, conflicts),
      stargazeSaved: mergeFlatMapThreeWay("stargazeSaved", b.stargazeSaved, l.stargazeSaved, r.stargazeSaved, o, counters, conflicts),
      planComments: mergeCommentsThreeWay(b.planComments, l.planComments, r.planComments, o, counters, conflicts),
      eventLog: mergeEventLogThreeWay(b.eventLog, l.eventLog, r.eventLog, o, counters, conflicts),
      progShotKey: mergeScalarThreeWay(b.progShotKey, l.progShotKey, r.progShotKey, prefer).value ?? null,
      exploreShotKey: mergeScalarThreeWay(b.exploreShotKey, l.exploreShotKey, r.exploreShotKey, prefer).value ?? null,
      charSigs: mergeScalarThreeWay(b.charSigs, l.charSigs, r.charSigs, prefer).value ?? null,
    };

    const changed = !deepEqual(merged, l);
    let summaryText = "";
    if (conflicts.length > 0) {
      summaryText = `检测到 ${conflicts.length} 处多标签页并发冲突（已保留双方差异待确认）`;
    } else if (counters.remoteAppliedCount > 0 && counters.localKeptCount > 0) {
      summaryText = `已无冲突自动合并：合入另一标签页 ${counters.remoteAppliedCount} 项，保留本页 ${counters.localKeptCount} 项`;
    } else if (counters.remoteAppliedCount > 0) {
      summaryText = `已实时同步另一标签页 ${counters.remoteAppliedCount} 项改动`;
    }

    return {
      merged,
      conflicts,
      remoteAppliedCount: counters.remoteAppliedCount,
      localKeptCount: counters.localKeptCount,
      changed,
      summaryText,
    };
  }

  /**
   * 检测未提交草稿（routePickDrafts / editingCommentId）是否与另一标签页刚刚写入的数据发生覆盖碰撞。
   */
  function detectDraftOverlaps(drafts, prevData, remoteData, opts) {
    const dr = drafts || {};
    const prev = extractProfileData(prevData);
    const rem = extractProfileData(remoteData);
    const out = [];

    const rpd = isPlainObject(dr.routePickDrafts) ? dr.routePickDrafts : {};
    for (const [charName, draftVal] of Object.entries(rpd)) {
      if (!draftVal) continue;
      if (!deepEqual(prev.routePicks[charName], rem.routePicks[charName])) {
        out.push(makeConflict({
          domain: "draft_overlap",
          key: `routePick:${charName}`,
          field: "routePicks",
          label: `未保存方案草稿与另一标签页重叠 · ${charName}`,
          baseValue: prev.routePicks[charName],
          localValue: draftVal,
          remoteValue: rem.routePicks[charName],
          appliedSide: "remote",
        }, opts));
      }
    }

    if (dr.editingCommentId) {
      const cid = String(dr.editingCommentId);
      const prevC = prev.planComments.find(c => c && c.id === cid);
      const remC = rem.planComments.find(c => c && c.id === cid);
      if (!deepEqual(prevC, remC)) {
        out.push(makeConflict({
          domain: "draft_overlap",
          key: `comment:${cid}`,
          field: "planComments",
          label: `正在编辑的批注已被另一标签页修改 · ${(remC && remC.targetLabel) || cid}`,
          baseValue: prevC,
          localValue: dr.editingCommentText || (prevC && prevC.text) || "",
          remoteValue: remC,
          appliedSide: "remote",
        }, opts));
      }
    }
    return out;
  }

  function mergeConflictList(existing, incoming) {
    const map = new Map();
    for (const c of (Array.isArray(existing) ? existing : [])) {
      if (c && c.id) map.set(c.id, c);
    }
    for (const c of (Array.isArray(incoming) ? incoming : [])) {
      if (c && c.id) map.set(c.id, c);
    }
    return [...map.values()];
  }

  /**
   * 解决单条多标签页冲突：choice = "local"（采用本页版本）| "remote"（采用另一标签页版本）。
   * 纯函数，不修改输入。
   */
  function resolveConflictEntry(profileData, conflict, choice) {
    const next = extractProfileData(profileData);
    if (!conflict || !conflict.domain) return { nextData: next, changed: false };
    const val = choice === "local" ? deepClone(conflict.localValue) : deepClone(conflict.remoteValue);
    const { domain, key, field } = conflict;

    if (domain === "prog" && key && field) {
      const entry = isPlainObject(next.prog[key]) ? { ...next.prog[key] } : {};
      if (val === undefined || val === null) delete entry[field];
      else entry[field] = val;
      const hasSemantic = ("done" in entry) || ("choice" in entry) || ("chance" in entry);
      if (hasSemantic) next.prog[key] = entry;
      else delete next.prog[key];
      return { nextData: next, changed: true };
    }
    if (domain === "info" && key && field) {
      const entry = isPlainObject(next.info[key]) ? deepClone(next.info[key]) : {};
      if (field.startsWith("owned:")) {
        const cls = field.slice(6);
        const set = new Set(Array.isArray(entry.owned) ? entry.owned : []);
        if (val) set.add(cls);
        else set.delete(cls);
        entry.owned = [...set];
      } else if (field.startsWith("skills:")) {
        const sk = field.slice(7);
        entry.skills = isPlainObject(entry.skills) ? { ...entry.skills } : {};
        if (val) entry.skills[sk] = val;
        else delete entry.skills[sk];
      } else if (val === undefined || val === null) {
        delete entry[field];
      } else {
        entry[field] = val;
      }
      if (Object.keys(entry).length) next.info[key] = entry;
      else delete next.info[key];
      return { nextData: next, changed: true };
    }
    if (["chapterDone", "questDone", "exploreVisited", "routePicks", "stargazeSaved"].includes(domain) && key) {
      if (val === undefined || val === null) delete next[domain][key];
      else next[domain][key] = val;
      return { nextData: next, changed: true };
    }
    if (domain === "planComments" && key) {
      const filtered = next.planComments.filter(c => c && c.id !== key);
      if (val && isPlainObject(val)) filtered.push(val);
      filtered.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
      next.planComments = filtered;
      return { nextData: next, changed: true };
    }
    if (domain === "eventLog" && key) {
      const otherVal = choice === "local" ? conflict.remoteValue : conflict.localValue;
      let list = next.eventLog.filter(ev => {
        if (!ev) return false;
        if (otherVal && otherVal.id && ev.id === otherVal.id) return false;
        if (val && val.id && ev.id === val.id) return false;
        return true;
      });
      if (val && isPlainObject(val)) list.push(val);
      list.sort((a, b) => ((Number(a.seq) || 0) - (Number(b.seq) || 0)) || String(a.at || "").localeCompare(String(b.at || "")));
      next.eventLog = list;
      return { nextData: next, changed: true };
    }
    if (domain === "draft_overlap" && field === "routePicks" && key.startsWith("routePick:")) {
      const charName = key.slice("routePick:".length);
      if (val === undefined || val === null) delete next.routePicks[charName];
      else next.routePicks[charName] = isPlainObject(val) ? { ...val, at: new Date().toISOString() } : val;
      return { nextData: next, changed: true };
    }
    return { nextData: next, changed: false };
  }

  function formatConflictSummary(conflict) {
    if (!conflict) return null;
    return {
      id: conflict.id,
      label: conflict.label || `${conflict.domainLabel || conflict.domain} · ${conflict.key}`,
      baseText: formatConflictValue(conflict.baseValue),
      localText: formatConflictValue(conflict.localValue),
      remoteText: formatConflictValue(conflict.remoteValue),
      appliedLabel: conflict.appliedSide === "local" ? "当前暂用本页值" : "当前暂用另一标签页值",
    };
  }

  return {
    TAB_SYNC_SCHEMA_VERSION,
    PROFILE_META_KEY,
    PROFILE_DATA_PREFIX,
    TAB_CHANNEL_NAME,
    DOMAIN_LABELS,
    profileDataKey,
    deepClone,
    deepEqual,
    extractProfileData,
    cloneProfileData,
    buildProfileEnvelope,
    parseProfileEnvelope,
    mergeProfileThreeWay,
    detectDraftOverlaps,
    mergeConflictList,
    resolveConflictEntry,
    formatConflictValue,
    formatConflictSummary,
  };
});
