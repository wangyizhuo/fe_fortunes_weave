/* 状态存储与外部同步适配层（localStorage + 可选 Claude DB / Google Sheets） */
(function (root) {
  const U = root.FE.utils;
  const RL = root.FE.routeLogic;

  const SHEET_ID = "1sNlvXfRDNIhF0cVGieTvqqBEfn10JgG6mM0dOzOm0cg";
  const SHEET_TAB = "成长进度";
  const SERVER = "Google Sheets";
  const MCP_MSG = {
    server_not_connected: "没连上 Google Sheets：到 claude.ai 设置 → 连接器里添加",
    needs_reauth: "Google Sheets 登录过期：到 claude.ai 设置 → 连接器里重新连接",
    approval_required: "需要你先允许这个页面使用 Google Sheets",
    consent_required: "需要你先允许这个页面使用 Google Sheets",
    cancelled: "已取消",
    blocked_by_policy: "组织策略不允许这个页面用 Google Sheets",
    tool_error: "表格那边报错",
  };

  function createStore(onRender, onStatus) {
    const CL = root.FE.commentsLogic;
    const EL = root.FE.eventLogLogic;
    const PROFILE_STORE_KEY = "fe-fw-profiles-v1";
    let profileStore = EL ? EL.createProfileStore({}) : { schemaVersion: 1, activeProfileId: "default", profiles: {} };

    const state = {
      activeProfileId: "default",
      clientEvents: [],
      prog: {},
      progShotKey: null,
      exploreShotKey: null,
      snapshotResetNotice: "",
      info: {},
      routePicks: {},
      routePickDrafts: {},
      pendingConfirm: null,
      planComments: [],
      commentMode: true,
      commentDrawerOpen: false,
      commentDraft: null, // { targetId, targetLabel, section, quote, text }
      editingCommentId: null,
      focus: "",
      view: "next",
      planSection: "steps", // steps | overview | route | exam | all
      entityFocus: null, // { view, target }
      longS: {},
      longClass: {},
      auditIncludeGap: true,
      auditFilter: "all",
      auditClass: {},
      affinityQuery: "",
      affinityOnlyPerfect: false,
      affinityRosterFilter: "important",
      affinityLord: "",
      itemsCategory: "全部",
      itemsQuery: "",
      itemsTab: "all", // all | tiers | shops | barter | materials
      itemsWeaponTier: "全部", // 全部 | SS | S | A | B
      classesTier: "全部",
      classesFamily: "全部",
      classesSkills: [],
      classesStats: [],
      classesMatchMode: "all", // all | any
      classesQuery: "",
      classesSortKey: "", // "" | "min:<stat>" | "min:total" | "growth:<stat>" | "growth:total"
      classesSortDir: "desc", // desc | asc
      classesMountId: null, // null = use defaultMountSelection (伊欧 罗西南), "" = 不计坐骑
      classesMountBond: null, // null = use defaultMountSelection (亲密4), 1..5
      skillsQuery: "",
      skillsRating: "全部",
      skillsScope: "全部",
      skillsCategory: "全部",
      skillsDiscipline: "全部",
      skillsUnitTypes: [],
      skillsOnlyRecruited: false,
      skillsShowAll: false,
      charsGroup: "recruited", // recruited | dietrich | all
      charsTier: "全部", // 全部 | SS | S | A | B | C | D
      charsQuery: "",
      charsHideUniversal: false,
      exploreRoute: "dietrich",
      explorePriorities: ["P0"],
      exploreTypes: ["矿石", "道具", "鱼", "蔬菜"],
      exploreQuery: "",
      exploreVisited: {},
      exploreHideVisited: false,
      exploreOnlyBarterLack: false,
      exploreOnlyArchives: false,
      exploreShowLabels: true,
      exploreShowStations: true,
      exploreShowArrows: false,
      exploreSelectedId: "",
      exploreViewBox: null,
      exploreFeedback: "",
      chapterDone: {},
      chapterMode: "both", // both | map | text
      chapterTrip: "all",
      chapterPhase: "all",
      chapterKind: "all",
      chapterQuery: "",
      chapterSelectedId: "",
      chapterViewBox: null,
      chapterShowRoutes: true,
      chapterShowLabels: true,
      chapterShowStations: true,
      chapterHideDone: false,
      chapterFeedback: "",
      questDone: {},
      questScope: "active",
      questFilter: "all",
      questStatus: "all",
      questQuery: "",
      questShowRules: false,
      changelogCategory: "全部",
      changelogQuery: "",
      copyFeedback: "",
      stargazeSaved: {},
      db: null,
      writing: false,
      dirty: new Map(),
    };

    function snapshotCurrentProfileFields() {
      return {
        profileId: state.activeProfileId || "default",
        prog: state.prog,
        progShotKey: state.progShotKey,
        exploreShotKey: state.exploreShotKey,
        charSigs: state.charSigs,
        info: state.info,
        routePicks: state.routePicks,
        planComments: state.planComments,
        exploreVisited: state.exploreVisited,
        chapterDone: state.chapterDone,
        questDone: state.questDone,
        stargazeSaved: state.stargazeSaved,
        eventLog: Array.isArray(state.clientEvents) ? state.clientEvents : [],
        updatedAt: new Date().toISOString(),
      };
    }

    function applyProfileDataToState(v) {
      const d = (v && typeof v === "object") ? v : {};
      state.prog = (d.prog && typeof d.prog === "object") ? d.prog : {};
      state.progShotKey = typeof d.progShotKey === "string" ? d.progShotKey : null;
      state.exploreShotKey = typeof d.exploreShotKey === "string" ? d.exploreShotKey : null;
      state.charSigs = (d.charSigs && typeof d.charSigs === "object") ? d.charSigs : null;
      state.info = (d.info && typeof d.info === "object") ? d.info : {};
      state.routePicks = (d.routePicks && typeof d.routePicks === "object") ? d.routePicks : {};
      state.planComments = Array.isArray(d.planComments) ? d.planComments : [];
      state.exploreVisited = (d.exploreVisited && typeof d.exploreVisited === "object") ? d.exploreVisited : {};
      state.chapterDone = (d.chapterDone && typeof d.chapterDone === "object") ? d.chapterDone : {};
      state.questDone = (d.questDone && typeof d.questDone === "object") ? d.questDone : {};
      state.stargazeSaved = (d.stargazeSaved && typeof d.stargazeSaved === "object") ? d.stargazeSaved : {};
      state.clientEvents = Array.isArray(d.eventLog) ? d.eventLog : (Array.isArray(d.clientEvents) ? d.clientEvents : []);
    }

    function saveLocal() {
      try {
        const snap = snapshotCurrentProfileFields();
        const pid = state.activeProfileId || "default";
        if (EL) {
          profileStore = EL.createProfileStore(profileStore);
          const prev = profileStore.profiles[pid] || EL.createEmptyProfile(pid, pid === "default" ? "默认主档" : pid);
          profileStore = {
            ...profileStore,
            activeProfileId: pid,
            profiles: {
              ...profileStore.profiles,
              [pid]: { ...prev, ...snap, profileId: pid },
            },
          };
          localStorage.setItem(PROFILE_STORE_KEY, JSON.stringify(profileStore));
        }
        // 默认主档同步写入 legacy route-state2，保证向下 100% 兼容
        if (pid === "default") {
          localStorage.setItem("route-state2", JSON.stringify(snap));
        }
      } catch (_) {}
    }

    function loadLocal() {
      try {
        const rawLegacy = localStorage.getItem("route-state2");
        const legacy = rawLegacy ? JSON.parse(rawLegacy) : null;
        const rawProfiles = localStorage.getItem(PROFILE_STORE_KEY);
        if (EL && rawProfiles) {
          profileStore = EL.createProfileStore(JSON.parse(rawProfiles));
          // 若当前档案为 default 且外部/旧版直接改写了 route-state2，则自动同步进 default 档案（非 default 档案完全隔离）
          if (profileStore.activeProfileId === "default" && legacy && typeof legacy === "object") {
            const def = profileStore.profiles.default || {};
            const syncKeys = [
              "prog", "progShotKey", "exploreShotKey", "charSigs", "info",
              "routePicks", "planComments", "exploreVisited", "chapterDone",
              "questDone", "stargazeSaved", "eventLog",
            ];
            const legDiffers = syncKeys.some(k => {
              if (!(k in legacy)) return false;
              return JSON.stringify(legacy[k]) !== JSON.stringify(def[k]);
            });
            if (legDiffers) {
              profileStore.profiles.default = { ...def, ...legacy, profileId: "default" };
            }
          }
          state.activeProfileId = profileStore.activeProfileId || "default";
          applyProfileDataToState(profileStore.profiles[state.activeProfileId]);
          return;
        }
        state.activeProfileId = "default";
        applyProfileDataToState(legacy || {});
        if (EL) {
          profileStore = EL.createProfileStore({
            activeProfileId: "default",
            profiles: { default: { ...EL.createEmptyProfile("default", "默认主档"), ...snapshotCurrentProfileFields() } },
          });
        }
      } catch (_) {}
    }

    function listProfiles() {
      if (!EL) {
        return [{ profileId: "default", label: "默认主档", eventCount: (state.clientEvents || []).length, active: true }];
      }
      profileStore = EL.createProfileStore(profileStore);
      return Object.values(profileStore.profiles).map(p => ({
        profileId: p.profileId,
        label: p.label || p.profileId,
        eventCount: p.profileId === state.activeProfileId ? (state.clientEvents || []).length : (Array.isArray(p.eventLog) ? p.eventLog.length : 0),
        active: p.profileId === state.activeProfileId,
      }));
    }

    function createProfile(label) {
      if (!EL) return state.activeProfileId;
      saveLocal();
      profileStore = EL.addProfile(profileStore, label);
      state.activeProfileId = profileStore.activeProfileId;
      state.pendingConfirm = null;
      state.routePickDrafts = {};
      state.snapshotResetNotice = "";
      applyProfileDataToState(profileStore.profiles[state.activeProfileId]);
      saveLocal();
      onRender();
      return state.activeProfileId;
    }

    function switchProfile(targetProfileId) {
      if (!EL) return state.activeProfileId;
      saveLocal();
      profileStore = EL.switchProfile(profileStore, targetProfileId);
      state.activeProfileId = profileStore.activeProfileId;
      state.pendingConfirm = null;
      state.routePickDrafts = {};
      state.snapshotResetNotice = "";
      applyProfileDataToState(profileStore.profiles[state.activeProfileId]);
      saveLocal();
      onRender();
      return state.activeProfileId;
    }

    function deleteProfile(targetProfileId) {
      if (!EL || targetProfileId === "default") return state.activeProfileId;
      saveLocal();
      profileStore = EL.removeProfile(profileStore, targetProfileId);
      state.activeProfileId = profileStore.activeProfileId;
      state.pendingConfirm = null;
      applyProfileDataToState(profileStore.profiles[state.activeProfileId]);
      saveLocal();
      onRender();
      return state.activeProfileId;
    }

    function appendClientEvent(ev) {
      if (!ev || typeof ev !== "object") return null;
      if (EL) {
        const errs = EL.validateEvent(ev);
        if (errs.length) return null;
      }
      const next = [...(state.clientEvents || [])];
      if (ev.stepKey && ev.consumesSeed) {
        const idx = next.findIndex(x => x && x.char === ev.char && x.stepKey === ev.stepKey && x.consumesSeed);
        if (idx >= 0) next.splice(idx, 1);
      }
      next.push(ev);
      state.clientEvents = next;
      saveLocal();
      return ev;
    }

    function removeClientEventByStep(charName, stepKey) {
      if (!charName || !stepKey) return;
      const before = state.clientEvents || [];
      const after = before.filter(x => !(x && x.char === charName && String(x.stepKey) === String(stepKey)));
      if (after.length !== before.length) {
        state.clientEvents = after;
        saveLocal();
      }
    }

    function removeClientEventById(id) {
      if (!id) return;
      const before = state.clientEvents || [];
      const after = before.filter(x => !(x && x.id === id));
      if (after.length !== before.length) {
        state.clientEvents = after;
        saveLocal();
      }
    }

    function clearClientEvents() {
      if ((state.clientEvents || []).length) {
        state.clientEvents = [];
        saveLocal();
      }
    }

    function exportProfileEvents(meta) {
      const pid = state.activeProfileId || "default";
      const prof = (profileStore && profileStore.profiles && profileStore.profiles[pid]) || { profileId: pid, label: "默认主档" };
      const merged = { ...prof, ...snapshotCurrentProfileFields() };
      return EL ? EL.exportProfileEnvelope(merged, meta) : { schemaVersion: 1, profileId: pid, source: "client_local", events: merged.eventLog };
    }

    function reconcileSnapshot(chars, currentShotKey) {
      if (!currentShotKey) return false;
      const res = RL.sanitizeStaleProg(chars, state.prog, state.info, state.progShotKey, currentShotKey, state.charSigs);
      let updated = false;
      if (res.changed) {
        state.prog = res.prog;
        if (res.info) state.info = res.info;
        updated = true;
      }
      const nextSigsJson = JSON.stringify(res.charSigs || {});
      if (JSON.stringify(state.charSigs || {}) !== nextSigsJson) {
        state.charSigs = res.charSigs || {};
        updated = true;
      }
      if (state.progShotKey !== currentShotKey) {
        state.progShotKey = currentShotKey;
        updated = true;
      }
      if (updated && !state.db) saveLocal();
      return res.changed;
    }

    function reconcileOnlineData(routeData, exploreData) {
      const SL = root.FE && root.FE.syncLogic;
      if (!SL || !SL.reconcileOnlineSnapshotReset) {
        let changed = false;
        if (routeData) {
          const sk = (routeData.rulesMeta && routeData.rulesMeta.shotKey) || "";
          if (reconcileSnapshot(routeData.chars || [], sk)) changed = true;
        }
        if (reconcileAuxState(routeData, exploreData)) changed = true;
        return { changed, resetTriggered: false, totalCleared: 0, notice: "" };
      }
      const res = SL.reconcileOnlineSnapshotReset(state, routeData, exploreData);
      let eventsPruned = false;
      if (res.resetTriggered && res.reason === "shotKey" && (state.clientEvents || []).length) {
        state.clientEvents = [];
        eventsPruned = true;
      } else if (EL && routeData && Array.isArray(routeData.chars) && (state.clientEvents || []).length) {
        const allServerEvents = [];
        const charSnapMap = {};
        for (const c of routeData.chars) {
          if (Array.isArray(c.eventLog)) allServerEvents.push(...c.eventLog);
          charSnapMap[c.name] = { level: c.level, curClass: c.curClass, seed: c.curSeed };
        }
        const recEv = EL.reconcileClientEvents(allServerEvents, state.clientEvents, charSnapMap);
        if (recEv.prunedCount > 0) {
          state.clientEvents = recEv.active;
          eventsPruned = true;
        }
      }
      if (!res.changed && !eventsPruned) return res;
      if (res.changed) {
        state.prog = res.prog;
        state.info = res.info;
        state.stargazeSaved = res.stargazeSaved;
        state.chapterDone = res.chapterDone;
        state.questDone = res.questDone;
        state.exploreVisited = res.exploreVisited;
        state.routePicks = res.routePicks;
        state.charSigs = res.charSigs;
        state.progShotKey = res.progShotKey;
        state.exploreShotKey = res.exploreShotKey;
        if (res.notice) state.snapshotResetNotice = res.notice;
      }
      if (state.db) {
        for (const k of res.clearedProgKeys || []) queue("progress/" + k, null);
        for (const k of res.clearedInfoKeys || []) queue("chars/" + k, null);
      } else {
        saveLocal();
      }
      return { ...res, changed: res.changed || eventsPruned };
    }

    function loadFocus(chars) {
      try { state.focus = localStorage.getItem("route-focus") || ""; } catch (_) {}
      if (state.focus && !(chars || []).some(c => U.slug(c) === state.focus)) state.focus = "";
    }

    function setFocus(slugVal) {
      state.focus = slugVal || "";
      try { localStorage.setItem("route-focus", state.focus); } catch (_) {}
    }

    async function flush() {
      if (state.writing || !state.db) return;
      state.writing = true;
      try {
        while (state.dirty.size) {
          const [path, val] = state.dirty.entries().next().value;
          const [coll, id] = path.split("/");
          const ref = state.db.collection(coll).doc(id);
          if (val) await ref.set(val);
          else await ref.delete();
          if (state.dirty.get(path) === val) state.dirty.delete(path);
        }
        onStatus("实时共享 · 已保存", "on");
      } catch (err) {
        onStatus("没保存上：" + (err && err.code === "permission_denied" ? "你只有查看权限" : "网络或权限问题，刷新后再试"), "warn");
      } finally {
        state.writing = false;
      }
    }

    function queue(path, val) {
      state.dirty.set(path, val);
      if (!state.db) {
        saveLocal();
        return;
      }
      flush();
    }

    function setProg(c, s, fn) {
      const key = U.keyOf(c, s);
      const p = { ...(state.prog[key] || {}) };
      fn(p);
      if (p.done !== undefined) {
        state.prog[key] = p;
        const auto = RL.walk(c, state.prog, state.info).rows.find(r => r.s === s).auto;
        if (p.done === auto) delete p.done;
      }
      const val = {};
      if (p.done !== undefined) val.done = p.done;
      if (p.choice) val.choice = p.choice;
      if (p.chance != null) val.chance = p.chance;
      if (p.ok) val.ok = true;
      if (Object.keys(val).length) {
        state.prog[key] = val;
        queue("progress/" + key, { ...val, at: new Date().toISOString() });
      } else {
        delete state.prog[key];
        queue("progress/" + key, null);
      }
    }

    function setCharInfo(c, ci) {
      const k = U.slug(c);
      const next = {
        level: ci.level,
        owned: ci.owned,
        skills: ci.skills,
      };
      if (ci.curClass) next.curClass = ci.curClass;
      if (ci.curClassLv != null) next.curClassLv = ci.curClassLv;

      const baseOwned = (c && c.owned) || [];
      const sameLv = next.level == null || next.level === c.level;
      const sameCls = !next.curClass || next.curClass === (c.curClass || "");
      const sameOwned = !Array.isArray(next.owned) || (
        next.owned.length === baseOwned.length && baseOwned.every(x => next.owned.includes(x))
      );
      const sameSkills = !next.skills || Object.entries(next.skills).every(
        ([sk, rk]) => !rk || rk === ((c.skills && c.skills[sk]) || "")
      );
      if (sameLv && sameCls && sameOwned && sameSkills) {
        delete state.info[k];
        queue("chars/" + k, null);
        return;
      }
      state.info[k] = next;
      queue("chars/" + k, { ...state.info[k], at: new Date().toISOString() });
    }

    function setRoutePick(charName, optionId, note) {
      const prev = state.routePicks[charName] || {};
      const next = {
        optionId: optionId !== undefined ? optionId : prev.optionId,
        note: note !== undefined ? note : (prev.note || ""),
        at: new Date().toISOString(),
      };
      state.routePicks[charName] = next;
      queue("routePicks/" + U.slug({ name: charName }), { name: charName, ...next });
    }

    function clearRoutePick(charName) {
      delete state.routePicks[charName];
      queue("routePicks/" + U.slug({ name: charName }), null);
    }

    function resetAllRoutePicks() {
      const names = Object.keys(state.routePicks || {});
      state.routePicks = {};
      for (const n of names) queue("routePicks/" + U.slug({ name: n }), null);
      if (!names.length) saveLocal();
    }

    function addPlanComment(payload) {
      const prevLen = state.planComments.length;
      state.planComments = CL.addComment(state.planComments, payload);
      if (state.planComments.length > prevLen) {
        const created = state.planComments[state.planComments.length - 1];
        queue("planComments/" + created.id, created);
      }
    }

    function updatePlanComment(id, text) {
      state.planComments = CL.updateComment(state.planComments, id, text);
      const item = state.planComments.find(c => c.id === id);
      if (item) queue("planComments/" + id, item);
    }

    function toggleResolvePlanComment(id) {
      state.planComments = CL.toggleResolveComment(state.planComments, id);
      const item = state.planComments.find(c => c.id === id);
      if (item) queue("planComments/" + id, item);
    }

    function deletePlanComment(id) {
      state.planComments = CL.deleteComment(state.planComments, id);
      queue("planComments/" + id, null);
    }

    function clearAllPlanComments() {
      const ids = state.planComments.map(c => c.id);
      state.planComments = [];
      for (const id of ids) queue("planComments/" + id, null);
      if (!ids.length) saveLocal();
    }

    async function initSync(opts) {
      const db = root.claude?.use ? await root.claude.use("db").catch(() => null) : null;
      state.db = db;
      if (!db) {
        if (!(opts && opts.skipLocalRender)) {
          loadLocal();
          onRender();
        }
        onStatus("本地模式 · 进度保存在当前浏览器", "on");
        return;
      }
      const timer = setTimeout(() => onStatus("暂时连不上，显示的可能不是最新的", "warn"), 10000);
      const watch = (coll, apply) => db.collection(coll).onSnapshot(snap => {
        if (!snap.metadata.fromCache) clearTimeout(timer);
        const next = {};
        for (const d of snap.docs) next[d.id] = d.data();
        for (const [path, val] of state.dirty) {
          const [cl, id] = path.split("/");
          if (cl === coll) {
            if (val) next[id] = val;
            else delete next[id];
          }
        }
        apply(next);
        onRender();
        if (!snap.metadata.fromCache) onStatus("实时共享 · 已同步", "on");
      }, () => {
        clearTimeout(timer);
        onStatus("读取记录失败，刷新页面再试", "warn");
      });
      watch("progress", v => {
        state.prog = {};
        for (const [k, d] of Object.entries(v)) {
          const p = {};
          if (typeof d?.done === "boolean") p.done = d.done;
          if (d?.choice) p.choice = d.choice;
          if (typeof d?.chance === "number") p.chance = d.chance;
          if (d?.ok) p.ok = true;
          if (Object.keys(p).length) state.prog[k] = p;
        }
      });
      watch("chars", v => {
        state.info = {};
        for (const [k, d] of Object.entries(v)) {
          if (d) {
            const entry = { level: d.level, owned: d.owned, skills: d.skills || {} };
            if (d.curClass) entry.curClass = d.curClass;
            if (d.curClassLv != null) entry.curClassLv = d.curClassLv;
            state.info[k] = entry;
          }
        }
      });
      watch("routePicks", v => {
        state.routePicks = {};
        for (const d of Object.values(v)) {
          if (d && d.name && d.optionId) {
            state.routePicks[d.name] = { optionId: d.optionId, note: d.note || "", at: d.at || null };
          }
        }
      });
      watch("planComments", v => {
        state.planComments = Object.values(v)
          .filter(d => d && d.id && d.text)
          .sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
      });
    }

    async function syncSheet(routeData, btn, setSyncText) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSyncText("当前处于离线模式：你的修改已保存在本机，联网后再同步", true);
        return;
      }
      const mcp = root.claude?.use ? await root.claude.use("mcp").catch(() => null) : null;
      if (!mcp) {
        setSyncText("当前为本地浏览器模式（Google Sheets 同步需在 Claude 环境内使用）", true);
        return;
      }
      btn.disabled = true;
      setSyncText("正在写入「成长进度」…", false);
      try {
        const now = new Date().toLocaleString("zh-CN", { hour12: false });
        const values = RL.buildSheetValues(routeData, state.prog, state.info, now);
        await mcp.callTool(SERVER, "batch_clear_values", { spreadsheetId: SHEET_ID, ranges: [SHEET_TAB + "!A1:Z400"] });
        await mcp.callTool(SERVER, "update_values", { spreadsheetId: SHEET_ID, range: SHEET_TAB + "!A1", values });
        setSyncText(`已同步 ${values.length} 行`, false);
      } catch (err) {
        setSyncText((MCP_MSG[err?.code] || "同步失败") + (err?.code === "tool_error" && err.message ? "：" + err.message.slice(0, 160) : ""), true);
      } finally {
        btn.disabled = false;
      }
    }

    function setExploreVisited(spotId, checked) {
      if (!spotId) return;
      state.exploreVisited = { ...(state.exploreVisited || {}) };
      if (checked) state.exploreVisited[spotId] = true;
      else delete state.exploreVisited[spotId];
      saveLocal();
    }

    function setChapterDone(key, checked, defaultDone) {
      if (!key) return;
      state.chapterDone = { ...(state.chapterDone || {}) };
      if (Boolean(checked) === Boolean(defaultDone)) {
        delete state.chapterDone[key];
      } else {
        state.chapterDone[key] = Boolean(checked);
      }
      saveLocal();
    }

    function setQuestDone(id, checked, defaultDone) {
      if (!id) return;
      state.questDone = { ...(state.questDone || {}) };
      if (Boolean(checked) === Boolean(defaultDone)) {
        delete state.questDone[id];
      } else {
        state.questDone[id] = Boolean(checked);
      }
      saveLocal();
    }

    function saveStargaze(charName, entry) {
      if (!charName || !entry || typeof entry !== "object") return;
      state.stargazeSaved = {
        ...(state.stargazeSaved || {}),
        [charName]: {
          ...entry,
          updatedAt: entry.updatedAt || new Date().toISOString(),
        },
      };
      saveLocal();
    }

    function deleteStargaze(charName) {
      if (!charName || !state.stargazeSaved || !(charName in state.stargazeSaved)) return;
      const next = { ...state.stargazeSaved };
      delete next[charName];
      state.stargazeSaved = next;
      saveLocal();
    }

    function importBackupState(backupData, mode) {
      if (!backupData || typeof backupData !== "object") return;
      const replace = mode === "replace";
      const incomingEvents = Array.isArray(backupData.eventLog) ? backupData.eventLog : [];
      if (replace) {
        state.prog = { ...(backupData.prog || {}) };
        state.info = { ...(backupData.info || {}) };
        state.routePicks = { ...(backupData.routePicks || {}) };
        state.planComments = Array.isArray(backupData.planComments) ? [...backupData.planComments] : [];
        state.exploreVisited = { ...(backupData.exploreVisited || {}) };
        state.chapterDone = { ...(backupData.chapterDone || {}) };
        state.questDone = { ...(backupData.questDone || {}) };
        state.stargazeSaved = { ...(backupData.stargazeSaved || {}) };
        state.clientEvents = [...incomingEvents];
      } else {
        state.prog = { ...(state.prog || {}), ...(backupData.prog || {}) };
        state.info = { ...(state.info || {}), ...(backupData.info || {}) };
        state.routePicks = { ...(state.routePicks || {}), ...(backupData.routePicks || {}) };
        state.exploreVisited = { ...(state.exploreVisited || {}), ...(backupData.exploreVisited || {}) };
        state.chapterDone = { ...(state.chapterDone || {}), ...(backupData.chapterDone || {}) };
        state.questDone = { ...(state.questDone || {}), ...(backupData.questDone || {}) };
        state.stargazeSaved = { ...(state.stargazeSaved || {}), ...(backupData.stargazeSaved || {}) };
        const existingComments = Array.isArray(state.planComments) ? state.planComments : [];
        const incomingComments = Array.isArray(backupData.planComments) ? backupData.planComments : [];
        const byId = new Map();
        for (const c of existingComments) if (c && c.id) byId.set(c.id, c);
        for (const c of incomingComments) if (c && c.id) byId.set(c.id, c);
        state.planComments = [...byId.values()].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
        const evMap = new Map();
        for (const ev of (state.clientEvents || [])) if (ev && ev.id) evMap.set(ev.id, ev);
        for (const ev of incomingEvents) if (ev && ev.id) evMap.set(ev.id, ev);
        state.clientEvents = [...evMap.values()];
      }
      if (typeof backupData.progShotKey === "string") {
        state.progShotKey = backupData.progShotKey;
      }
      if (typeof backupData.exploreShotKey === "string") {
        state.exploreShotKey = backupData.exploreShotKey;
      }
      if (backupData.charSigs && typeof backupData.charSigs === "object") {
        state.charSigs = backupData.charSigs;
      }
      saveLocal();
      onRender();
    }

    function reconcileAuxState(routeData, exploreData) {
      const SL = root.FE && root.FE.syncLogic;
      if (!SL || !SL.reconcileAuxiliaryLocalState) return false;
      const res = SL.reconcileAuxiliaryLocalState(state, routeData, exploreData);
      if (!res.changed) return false;
      if (res.info) state.info = res.info;
      state.chapterDone = res.chapterDone;
      state.questDone = res.questDone;
      state.exploreVisited = res.exploreVisited;
      state.routePicks = res.routePicks;
      state.stargazeSaved = res.stargazeSaved;
      if (!state.db) saveLocal();
      return true;
    }

    function revertSyncItem(revertSpec) {
      const SL = root.FE && root.FE.syncLogic;
      if (!SL || !SL.revertPendingSyncItem || !revertSpec) return false;
      const res = SL.revertPendingSyncItem(state, revertSpec);
      if (!res.changed) return false;
      const ns = res.nextState;
      state.prog = ns.prog || {};
      state.info = ns.info || {};
      state.routePicks = ns.routePicks || {};
      state.planComments = Array.isArray(ns.planComments) ? ns.planComments : [];
      state.exploreVisited = ns.exploreVisited || {};
      state.chapterDone = ns.chapterDone || {};
      state.questDone = ns.questDone || {};
      state.stargazeSaved = ns.stargazeSaved || {};
      if (Array.isArray(ns.clientEvents)) state.clientEvents = ns.clientEvents;

      if (state.db) {
        if (revertSpec.kind === "prog_field" && revertSpec.progKey) {
          const entry = state.prog[revertSpec.progKey];
          queue("progress/" + revertSpec.progKey, entry ? { ...entry, at: new Date().toISOString() } : null);
        } else if (revertSpec.kind === "info" && revertSpec.slug) {
          queue("chars/" + revertSpec.slug, null);
        } else if (revertSpec.kind === "route_pick" && revertSpec.charName) {
          queue("routePicks/" + U.slug({ name: revertSpec.charName }), null);
        } else if (revertSpec.kind === "comment" && revertSpec.commentId) {
          queue("planComments/" + revertSpec.commentId, null);
        }
      }
      saveLocal();
      onRender();
      return true;
    }

    function clearAllOfflineChanges() {
      const progKeys = Object.keys(state.prog || {});
      const infoKeys = Object.keys(state.info || {});
      const pickNames = Object.keys(state.routePicks || {});
      const cmtIds = (state.planComments || []).map(c => c && c.id).filter(Boolean);
      state.prog = {};
      state.info = {};
      state.routePicks = {};
      state.routePickDrafts = {};
      state.planComments = [];
      state.exploreVisited = {};
      state.chapterDone = {};
      state.questDone = {};
      state.stargazeSaved = {};
      state.clientEvents = [];
      state.snapshotResetNotice = "";
      if (state.db) {
        for (const k of progKeys) queue("progress/" + k, null);
        for (const k of infoKeys) queue("chars/" + k, null);
        for (const n of pickNames) queue("routePicks/" + U.slug({ name: n }), null);
        for (const id of cmtIds) queue("planComments/" + id, null);
      }
      saveLocal();
      onRender();
    }

    return {
      state, loadLocal, reconcileSnapshot, reconcileAuxState, reconcileOnlineData, loadFocus, setFocus, setProg, setCharInfo,
      setRoutePick, clearRoutePick, resetAllRoutePicks,
      addPlanComment, updatePlanComment, toggleResolvePlanComment, deletePlanComment, clearAllPlanComments,
      setExploreVisited, setChapterDone, setQuestDone, saveStargaze, deleteStargaze,
      appendClientEvent, removeClientEventByStep, removeClientEventById, clearClientEvents, exportProfileEvents,
      listProfiles, createProfile, switchProfile, deleteProfile,
      revertSyncItem, clearAllOfflineChanges, importBackupState,
      initSync, syncSheet,
    };
  }

  root.FE = root.FE || {};
  root.FE.createStore = createStore;
})(window);
