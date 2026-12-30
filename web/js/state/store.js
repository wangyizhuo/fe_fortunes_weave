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
    const TSL = root.FE.tabSyncLogic;
    const PROFILE_STORE_KEY = "fe-fw-profiles-v1";
    const TAB_ID_KEY = "fe-fw-tab-id-v1";
    const TAB_PROFILE_KEY = "fe-fw-tab-profile-v1";
    const FOCUS_KEY_PREFIX = "route-focus:";
    let profileStore = EL ? EL.createProfileStore({}) : { schemaVersion: 1, activeProfileId: "default", profiles: {} };

    function getOrCreateTabId() {
      try {
        const existing = sessionStorage.getItem(TAB_ID_KEY);
        if (existing) return existing;
        const created = "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        sessionStorage.setItem(TAB_ID_KEY, created);
        return created;
      } catch (_) {
        return "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
      }
    }

    function readTabProfileId() {
      try {
        return sessionStorage.getItem(TAB_PROFILE_KEY) || "";
      } catch (_) {
        return "";
      }
    }

    function writeTabProfileId(pid) {
      try {
        sessionStorage.setItem(TAB_PROFILE_KEY, String(pid || "default"));
      } catch (_) {}
    }

    const tabId = getOrCreateTabId();
    let syncedRev = 0;
    let baseData = TSL ? TSL.extractProfileData({}) : null;
    let broadcastCh = null;
    let multiTabInitialized = false;
    const peerTabs = new Map(); // tabId -> { profileId, lastSeen }

    const state = {
      tabId,
      activeProfileId: "default",
      syncedRev: 0,
      syncConflicts: [],
      tabSyncEvents: [],
      peerTabCount: 1,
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
      itemsTab: "catalog", // catalog | tiers | barter | materials | shops
      itemsWeaponType: "全部", // 全部 | 剑 | 枪 | 斧 | 弓 | 手甲 | 杖
      itemsWeaponTier: "全部", // 全部 | 已评级 | SS | S | A | B | 未评级
      itemsHeroFilter: "全部", // 全部 | 全部主角 | 迪托利希 | 凯伊 | 赛奥朵拉 | 蕾达 | 仅限定
      itemsEffFilters: [], // [] | ["cavalry" | "armored" | "flying" | "beast" | "noboon"]
      itemsEffSuperOnly: false, // true = 仅看特效（威力×3）
      itemsDbGroup: "全部",
      itemsDbSubCat: "全部",
      itemsDbOnlyUse: "all", // all | barter | obtainBarter | quest | rebuild
      itemsCatalogShowAll: false,
      itemsBarterGroup: "全部",
      itemsBarterPart: "全部", // 全部 | 第1部 | 第3部
      itemsHideDone: false,
      itemsMatGroup: "全部",
      itemsShopCat: "全部",
      itemsShopsExpandAll: false,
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

    function recordTabSyncLog(text, kind) {
      if (!text) return;
      const now = new Date();
      const hhmmss = now.toTimeString().slice(0, 8);
      const next = [
        { at: now.toISOString(), time: hhmmss, text: String(text), kind: kind || "info" },
        ...(state.tabSyncEvents || []),
      ].slice(0, 12);
      state.tabSyncEvents = next;
    }

    function updatePeerTabCount() {
      const now = Date.now();
      let sameProfPeers = 0;
      for (const [tid, info] of peerTabs.entries()) {
        if (now - info.lastSeen > 60000) {
          peerTabs.delete(tid);
          continue;
        }
        if (info.profileId === state.activeProfileId) sameProfPeers += 1;
      }
      state.peerTabCount = 1 + sameProfPeers;
    }

    function readStoredProfileEnvelope(pid) {
      if (!TSL) return null;
      try {
        const raw = localStorage.getItem(TSL.profileDataKey(pid));
        return raw ? TSL.parseProfileEnvelope(raw) : null;
      } catch (_) {
        return null;
      }
    }

    function readFreshLegacyProfileStore() {
      if (!EL) return profileStore;
      try {
        const raw = localStorage.getItem(PROFILE_STORE_KEY);
        if (raw) return EL.createProfileStore(JSON.parse(raw));
      } catch (_) {}
      return EL.createProfileStore(profileStore);
    }

    function readProfilesMetaV2() {
      if (!TSL) return null;
      try {
        const raw = localStorage.getItem(TSL.PROFILE_META_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === "object" && parsed.profiles) ? parsed : null;
      } catch (_) {
        return null;
      }
    }

    function writeProfilesMetaV2(storeObj, revOverridePid, revVal) {
      if (!TSL || !storeObj || !storeObj.profiles) return;
      try {
        const existing = readProfilesMetaV2() || { schemaVersion: TSL.TAB_SYNC_SCHEMA_VERSION, defaultProfileId: "default", profiles: {} };
        const nextProfiles = {};
        for (const [pid, p] of Object.entries(storeObj.profiles)) {
          const prevMeta = existing.profiles && existing.profiles[pid];
          nextProfiles[pid] = {
            profileId: pid,
            label: (p && p.label) || (prevMeta && prevMeta.label) || (pid === "default" ? "默认主档" : pid),
            createdAt: (p && p.createdAt) || (prevMeta && prevMeta.createdAt) || new Date().toISOString(),
            updatedAt: (p && p.updatedAt) || new Date().toISOString(),
            rev: pid === revOverridePid ? revVal : ((prevMeta && prevMeta.rev) || 0),
          };
        }
        const meta = {
          schemaVersion: TSL.TAB_SYNC_SCHEMA_VERSION,
          defaultProfileId: storeObj.activeProfileId || existing.defaultProfileId || "default",
          profiles: nextProfiles,
          updatedAt: new Date().toISOString(),
          writerTabId: tabId,
        };
        localStorage.setItem(TSL.PROFILE_META_KEY, JSON.stringify(meta));
      } catch (_) {}
    }

    function broadcastMessage(payload) {
      if (!broadcastCh) return;
      try {
        broadcastCh.postMessage({ ...payload, senderTabId: tabId, ts: Date.now() });
      } catch (_) {}
    }

    function dataSignature(obj) {
      if (!TSL) return JSON.stringify(obj || {});
      return JSON.stringify(TSL.extractProfileData(obj || {}));
    }

    function saveLocal(opts) {
      const o = opts || {};
      try {
        const pid = state.activeProfileId || "default";
        let snap = snapshotCurrentProfileFields();
        let nextRev = syncedRev + 1;
        let detectedConflicts = [];

        // 原子读-合并-写：提交前先读当前 profile 在 localStorage 中的最新 revision；
        // 若另一标签页已先提交（stored.rev > syncedRev），执行三路字段级合并，防止静默覆盖丢数据并检测真冲突！
        if (TSL) {
          const storedEnv = readStoredProfileEnvelope(pid);
          if (storedEnv) {
            if (!o.skipThreeWay && storedEnv.rev > syncedRev) {
              const localClean = TSL.extractProfileData(snap);
              const res = TSL.mergeProfileThreeWay(baseData || {}, localClean, storedEnv.data, {
                prefer: o.prefer || "local",
                localTabId: tabId,
                remoteTabId: storedEnv.writerTabId,
                remoteRev: storedEnv.rev,
              });
              applyProfileDataToState(res.merged);
              snap = snapshotCurrentProfileFields();
              if (res.conflicts.length > 0) {
                detectedConflicts = res.conflicts;
                state.syncConflicts = TSL.mergeConflictList(state.syncConflicts, res.conflicts);
                recordTabSyncLog(res.summaryText, "conflict");
                if (typeof onStatus === "function") onStatus(`⚠ ${res.summaryText}`, "warn");
              } else if (res.remoteAppliedCount > 0) {
                recordTabSyncLog(res.summaryText, "merge");
              }
            }
            nextRev = Math.max(storedEnv.rev, syncedRev) + 1;
          }
          const env = TSL.buildProfileEnvelope({
            profileId: pid,
            rev: nextRev,
            baseRev: syncedRev,
            writerTabId: tabId,
            updatedAt: snap.updatedAt,
            data: snap,
          });
          if (pid === "default") {
            env.legacyMirrorSig = dataSignature(env.data);
          }
          localStorage.setItem(TSL.profileDataKey(pid), JSON.stringify(env));
          syncedRev = nextRev;
          state.syncedRev = syncedRev;
          baseData = TSL.cloneProfileData(env.data);
        }

        // 读取磁盘最新 profileStore，仅更新当前 pid 切片，严禁覆盖其他标签页/其他档案的切片！
        if (EL) {
          const freshStore = readFreshLegacyProfileStore();
          const prev = freshStore.profiles[pid] || EL.createEmptyProfile(pid, pid === "default" ? "默认主档" : pid);
          profileStore = {
            ...freshStore,
            // 仅在显式要求更新默认档案时改写全局 activeProfileId，避免多标签页互相抢占活跃档案
            activeProfileId: o.updateDefaultActive ? pid : (freshStore.activeProfileId || "default"),
            profiles: {
              ...freshStore.profiles,
              [pid]: { ...prev, ...snap, profileId: pid },
            },
          };
          localStorage.setItem(PROFILE_STORE_KEY, JSON.stringify(profileStore));
          writeProfilesMetaV2(profileStore, pid, syncedRev);
        }

        // 默认主档同步写入 legacy route-state2，保证向下 100% 兼容
        if (pid === "default") {
          localStorage.setItem("route-state2", JSON.stringify(snap));
        }

        if (!o.silentBroadcast) {
          broadcastMessage({
            type: "PROFILE_UPDATED",
            profileId: pid,
            rev: syncedRev,
            conflictCount: detectedConflicts.length,
            conflicts: detectedConflicts,
          });
        }
      } catch (_) {}
    }

    function loadLocal() {
      try {
        const rawLegacy = localStorage.getItem("route-state2");
        const legacy = rawLegacy ? JSON.parse(rawLegacy) : null;
        const freshStore = readFreshLegacyProfileStore();
        const metaV2 = readProfilesMetaV2();

        // 将 v2 meta 中的档案补齐到 profileStore，防止只存在 v2 键的档案丢失
        if (EL && metaV2 && metaV2.profiles) {
          for (const [pid, pm] of Object.entries(metaV2.profiles)) {
            if (!freshStore.profiles[pid]) {
              const env = readStoredProfileEnvelope(pid);
              freshStore.profiles[pid] = {
                ...EL.createEmptyProfile(pid, (pm && pm.label) || pid),
                ...(env ? env.data : {}),
                profileId: pid,
              };
            }
          }
        }
        profileStore = freshStore;

        // 每个浏览器标签页优先使用自己 sessionStorage 绑定的档案 ID，实现多标签页跨档案完全隔离
        const tabPid = readTabProfileId();
        const defaultPid = (metaV2 && metaV2.defaultProfileId && profileStore.profiles[metaV2.defaultProfileId])
          ? metaV2.defaultProfileId
          : (profileStore.activeProfileId || "default");
        const pid = (tabPid && profileStore.profiles[tabPid]) ? tabPid : (profileStore.profiles[defaultPid] ? defaultPid : "default");
        state.activeProfileId = pid;
        writeTabProfileId(pid);

        const env = readStoredProfileEnvelope(pid);
        let chosenData = null;

        if (pid === "default" && legacy && typeof legacy === "object") {
          const legSig = dataSignature(legacy);
          if (env) {
            // 若外部代码/测试直接改写了 route-state2（签名不同于我们上次镜像时的 legacyMirrorSig），优先采纳 route-state2
            const envSig = env.legacyMirrorSig || dataSignature(env.data);
            if (legSig !== envSig) {
              chosenData = legacy;
              syncedRev = env.rev + 1;
            } else {
              chosenData = env.data;
              syncedRev = env.rev;
            }
          } else {
            const def = (profileStore.profiles && profileStore.profiles.default) || {};
            const syncKeys = [
              "prog", "progShotKey", "exploreShotKey", "charSigs", "info",
              "routePicks", "planComments", "exploreVisited", "chapterDone",
              "questDone", "stargazeSaved", "eventLog",
            ];
            const legDiffers = syncKeys.some(k => (k in legacy) && JSON.stringify(legacy[k]) !== JSON.stringify(def[k]));
            chosenData = legDiffers ? { ...def, ...legacy } : def;
            syncedRev = 1;
          }
        } else if (env) {
          chosenData = env.data;
          syncedRev = env.rev;
        } else {
          chosenData = (profileStore.profiles && profileStore.profiles[pid]) || {};
          syncedRev = 0;
        }

        applyProfileDataToState(chosenData);
        state.syncedRev = syncedRev;
        if (TSL) {
          baseData = TSL.cloneProfileData(snapshotCurrentProfileFields());
          // 首次将旧版数据引导写入 v2 独立键，使跨标签页版本比对立即生效
          if (!env || (pid === "default" && legacy && dataSignature(legacy) !== (env.legacyMirrorSig || dataSignature(env.data)))) {
            const initEnv = TSL.buildProfileEnvelope({
              profileId: pid,
              rev: Math.max(1, syncedRev),
              baseRev: 0,
              writerTabId: tabId,
              data: baseData,
            });
            if (pid === "default") initEnv.legacyMirrorSig = dataSignature(initEnv.data);
            syncedRev = initEnv.rev;
            state.syncedRev = syncedRev;
            localStorage.setItem(TSL.profileDataKey(pid), JSON.stringify(initEnv));
          }
        }
      } catch (_) {}
    }

    function syncFromStorageNow(reason) {
      if (!TSL || state.db) return { synced: false, conflicts: [] };
      const pid = state.activeProfileId || "default";
      // 先刷新档案列表元数据（跨档案只刷新列表，绝不污染当前档案数据）
      profileStore = readFreshLegacyProfileStore();
      const metaV2 = readProfilesMetaV2();
      if (EL && metaV2 && metaV2.profiles) {
        for (const [k, pm] of Object.entries(metaV2.profiles)) {
          if (!profileStore.profiles[k]) {
            const pEnv = readStoredProfileEnvelope(k);
            profileStore.profiles[k] = {
              ...EL.createEmptyProfile(k, (pm && pm.label) || k),
              ...(pEnv ? pEnv.data : {}),
              profileId: k,
            };
          }
        }
        // 若另一标签页删除了本页正在查看的非默认档案，安全切回 default 并提示
        if (pid !== "default" && !metaV2.profiles[pid]) {
          state.activeProfileId = "default";
          writeTabProfileId("default");
          loadLocal();
          recordTabSyncLog(`档案「${pid}」已在其他标签页删除，已自动切回默认主档`, "warn");
          onRender();
          return { synced: true, conflicts: [] };
        }
      }

      const storedEnv = readStoredProfileEnvelope(pid);
      if (!storedEnv) return { synced: false, conflicts: [] };
      if (storedEnv.rev <= syncedRev) return { synced: false, conflicts: [] };
      if (storedEnv.writerTabId && storedEnv.writerTabId === tabId) {
        syncedRev = storedEnv.rev;
        state.syncedRev = syncedRev;
        return { synced: false, conflicts: [] };
      }

      const localSnap = TSL.extractProfileData(snapshotCurrentProfileFields());
      const res = TSL.mergeProfileThreeWay(baseData || {}, localSnap, storedEnv.data, {
        prefer: "remote",
        localTabId: tabId,
        remoteTabId: storedEnv.writerTabId,
        remoteRev: storedEnv.rev,
      });

      const draftConflicts = TSL.detectDraftOverlaps(
        {
          routePickDrafts: state.routePickDrafts,
          editingCommentId: state.editingCommentId,
        },
        baseData || {},
        storedEnv.data,
        { localTabId: tabId, remoteTabId: storedEnv.writerTabId, remoteRev: storedEnv.rev }
      );
      const allConflicts = [...res.conflicts, ...draftConflicts];

      applyProfileDataToState(res.merged);
      syncedRev = storedEnv.rev;
      state.syncedRev = syncedRev;
      baseData = TSL.cloneProfileData(res.merged);

      if (allConflicts.length > 0) {
        state.syncConflicts = TSL.mergeConflictList(state.syncConflicts, allConflicts);
        const msg = `检测到 ${allConflicts.length} 处多标签页冲突/覆盖（rev ${storedEnv.rev}）`;
        recordTabSyncLog(msg, "conflict");
        if (typeof onStatus === "function") onStatus(`⚠ ${msg}`, "warn");
      } else if (res.changed || res.remoteAppliedCount > 0) {
        const msg = res.summaryText || `已同步另一标签页更新（rev ${storedEnv.rev}${reason ? " · " + reason : ""}）`;
        recordTabSyncLog(msg, "sync");
        if (typeof onStatus === "function") onStatus("多标签页已实时同步", "on");
      }

      // 若三路合并既合入了远端改动又保留了本页尚未落盘的差异，写回收敛后的合集供对方也看到
      if (res.localKeptCount > 0 && !TSL.deepEqual(res.merged, storedEnv.data)) {
        saveLocal({ skipThreeWay: true });
      }
      onRender();
      return { synced: true, conflicts: allConflicts };
    }

    function initMultiTabSync() {
      if (multiTabInitialized || typeof window === "undefined") return;
      multiTabInitialized = true;

      // 1) 原生 localStorage storage 事件（跨同源标签页可靠送达）
      window.addEventListener("storage", e => {
        if (!e || !e.key) return;
        const pid = state.activeProfileId || "default";
        if (TSL && e.key === TSL.profileDataKey(pid)) {
          syncFromStorageNow("storage");
          return;
        }
        if (TSL && e.key === TSL.PROFILE_META_KEY) {
          profileStore = readFreshLegacyProfileStore();
          const metaV2 = readProfilesMetaV2();
          if (pid !== "default" && metaV2 && metaV2.profiles && !metaV2.profiles[pid]) {
            syncFromStorageNow("profile_deleted");
          } else {
            onRender();
          }
          return;
        }
        if (pid === "default" && e.key === "route-state2" && e.newValue) {
          // 兼容外部/旧页直接改写 route-state2
          const storedEnv = readStoredProfileEnvelope("default");
          if (storedEnv && storedEnv.rev > syncedRev) {
            syncFromStorageNow("legacy");
          }
        }
      });

      // 2) BroadcastChannel 低延迟实时同步 + 在线标签页心跳发现 + 冲突互告
      if (typeof BroadcastChannel !== "undefined" && TSL) {
        try {
          broadcastCh = new BroadcastChannel(TSL.TAB_CHANNEL_NAME);
          broadcastCh.onmessage = ev => {
            const msg = ev && ev.data;
            if (!msg || msg.senderTabId === tabId) return;
            if (msg.type === "TAB_HELLO") {
              peerTabs.set(msg.senderTabId, { profileId: msg.profileId || "default", lastSeen: Date.now() });
              updatePeerTabCount();
              broadcastMessage({ type: "TAB_PONG", profileId: state.activeProfileId });
              onRender();
              return;
            }
            if (msg.type === "TAB_PONG" || msg.type === "TAB_PROFILE_SWITCH") {
              peerTabs.set(msg.senderTabId, { profileId: msg.profileId || "default", lastSeen: Date.now() });
              updatePeerTabCount();
              onRender();
              return;
            }
            if (msg.type === "TAB_BYE") {
              peerTabs.delete(msg.senderTabId);
              updatePeerTabCount();
              onRender();
              return;
            }
            if (msg.type === "PROFILE_UPDATED") {
              peerTabs.set(msg.senderTabId, { profileId: msg.profileId || "default", lastSeen: Date.now() });
              updatePeerTabCount();
              if (msg.profileId === state.activeProfileId) {
                // 若对方写入时检测到冲突，同步在当前标签页也登记冲突视图（角色视角 local/remote 互换）
                if (Array.isArray(msg.conflicts) && msg.conflicts.length > 0) {
                  const flipped = msg.conflicts.map(c => ({
                    ...c,
                    localValue: c.remoteValue,
                    remoteValue: c.localValue,
                    appliedSide: c.appliedSide === "local" ? "remote" : "local",
                  }));
                  state.syncConflicts = TSL.mergeConflictList(state.syncConflicts, flipped);
                }
                syncFromStorageNow("channel");
              } else {
                // 不同档案的更新绝不污染本页状态，仅刷新档案列表计数
                profileStore = readFreshLegacyProfileStore();
                onRender();
              }
            }
          };
          broadcastMessage({ type: "TAB_HELLO", profileId: state.activeProfileId });
        } catch (_) {
          broadcastCh = null;
        }
      }

      // 3) 切回前台时主动补齐可能被移动端/后台节流延迟的跨标签页更新
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            syncFromStorageNow("resume");
            broadcastMessage({ type: "TAB_HELLO", profileId: state.activeProfileId });
          }
        });
      }
      window.addEventListener("beforeunload", () => {
        broadcastMessage({ type: "TAB_BYE", profileId: state.activeProfileId });
      });
    }

    function resolveSyncConflict(conflictId, choice) {
      if (!TSL || !conflictId) return false;
      const idx = (state.syncConflicts || []).findIndex(c => c && c.id === conflictId);
      if (idx < 0) return false;
      const cf = state.syncConflicts[idx];
      const curData = TSL.extractProfileData(snapshotCurrentProfileFields());
      const res = TSL.resolveConflictEntry(curData, cf, choice === "local" ? "local" : "remote");
      if (res.changed) {
        applyProfileDataToState(res.nextData);
      }
      state.syncConflicts = state.syncConflicts.filter(c => c && c.id !== conflictId);
      recordTabSyncLog(`已解决冲突「${cf.label}」：${choice === "local" ? "保留本页值" : "采用另一标签页值"}`, "resolve");
      saveLocal({ skipThreeWay: true });
      if (typeof onStatus === "function") {
        onStatus(state.syncConflicts.length ? `仍有 ${state.syncConflicts.length} 处冲突待确认` : "多标签页冲突已全部解决", state.syncConflicts.length ? "warn" : "on");
      }
      onRender();
      return true;
    }

    function dismissSyncConflict(conflictId) {
      const before = (state.syncConflicts || []).length;
      state.syncConflicts = (state.syncConflicts || []).filter(c => c && c.id !== conflictId);
      if (state.syncConflicts.length !== before) {
        onRender();
        return true;
      }
      return false;
    }

    function listProfiles() {
      if (!EL) {
        return [{ profileId: "default", label: "默认主档", eventCount: (state.clientEvents || []).length, active: true }];
      }
      profileStore = readFreshLegacyProfileStore();
      const metaV2 = readProfilesMetaV2();
      if (metaV2 && metaV2.profiles) {
        for (const [pid, pm] of Object.entries(metaV2.profiles)) {
          if (!profileStore.profiles[pid]) {
            const pEnv = readStoredProfileEnvelope(pid);
            profileStore.profiles[pid] = {
              ...EL.createEmptyProfile(pid, (pm && pm.label) || pid),
              ...(pEnv ? pEnv.data : {}),
              profileId: pid,
            };
          }
        }
      }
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
      const fresh = readFreshLegacyProfileStore();
      profileStore = EL.addProfile(fresh, label);
      state.activeProfileId = profileStore.activeProfileId;
      writeTabProfileId(state.activeProfileId);
      state.pendingConfirm = null;
      state.routePickDrafts = {};
      state.syncConflicts = [];
      state.snapshotResetNotice = "";
      syncedRev = 0;
      state.syncedRev = 0;
      applyProfileDataToState(profileStore.profiles[state.activeProfileId]);
      if (TSL) baseData = TSL.cloneProfileData(snapshotCurrentProfileFields());
      saveLocal({ skipThreeWay: true });
      broadcastMessage({ type: "TAB_PROFILE_SWITCH", profileId: state.activeProfileId });
      updatePeerTabCount();
      onRender();
      return state.activeProfileId;
    }

    function switchProfile(targetProfileId) {
      if (!EL) return state.activeProfileId;
      saveLocal();
      const fresh = readFreshLegacyProfileStore();
      const switched = EL.switchProfile(fresh, targetProfileId);
      const nextPid = switched.activeProfileId;
      profileStore = fresh;
      state.activeProfileId = nextPid;
      writeTabProfileId(nextPid);
      state.pendingConfirm = null;
      state.routePickDrafts = {};
      state.syncConflicts = [];
      state.snapshotResetNotice = "";
      const env = readStoredProfileEnvelope(nextPid);
      if (env) {
        applyProfileDataToState(env.data);
        syncedRev = env.rev;
      } else {
        applyProfileDataToState(profileStore.profiles[nextPid]);
        syncedRev = 0;
      }
      state.syncedRev = syncedRev;
      if (TSL) baseData = TSL.cloneProfileData(snapshotCurrentProfileFields());
      broadcastMessage({ type: "TAB_PROFILE_SWITCH", profileId: state.activeProfileId });
      updatePeerTabCount();
      onRender();
      return state.activeProfileId;
    }

    function deleteProfile(targetProfileId) {
      if (!EL || targetProfileId === "default") return state.activeProfileId;
      saveLocal();
      const fresh = readFreshLegacyProfileStore();
      profileStore = EL.removeProfile(fresh, targetProfileId);
      try {
        if (TSL) localStorage.removeItem(TSL.profileDataKey(targetProfileId));
        localStorage.setItem(PROFILE_STORE_KEY, JSON.stringify(profileStore));
        writeProfilesMetaV2(profileStore, "", 0);
      } catch (_) {}
      state.activeProfileId = "default";
      writeTabProfileId("default");
      state.pendingConfirm = null;
      state.syncConflicts = [];
      loadLocal();
      broadcastMessage({ type: "TAB_PROFILE_SWITCH", profileId: state.activeProfileId });
      updatePeerTabCount();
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
      const SL = root.FE && root.FE.syncLogic;
      if (SL && SL.dedupProgAgainstServer) {
        const ded = SL.dedupProgAgainstServer(chars, state.prog, state.info, state.charSigs, state.progShotKey, currentShotKey, state.clientEvents);
        let updated = ded.changed;
        if (ded.changed) state.prog = ded.prog;
        if (JSON.stringify(state.charSigs || {}) !== JSON.stringify(ded.charSigs || {})) {
          state.charSigs = ded.charSigs || {};
          updated = true;
        }
        if (state.progShotKey !== currentShotKey) {
          state.progShotKey = currentShotKey;
          updated = true;
        }
        if (updated && !state.db) saveLocal({ skipThreeWay: true });
        return ded.changed;
      }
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
      if (updated && !state.db) saveLocal({ skipThreeWay: true });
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
      let prunedEventCount = 0;
      let keptEventCount = (state.clientEvents || []).length;
      if (EL && routeData && Array.isArray(routeData.chars) && (state.clientEvents || []).length) {
        const allServerEvents = [];
        const charSnapMap = {};
        for (const c of routeData.chars) {
          if (Array.isArray(c.eventLog)) allServerEvents.push(...c.eventLog);
          charSnapMap[c.name] = {
            level: c.level,
            curClass: c.curClass,
            owned: c.owned || [],
            skills: c.skills || {},
            seed: c.curSeed,
          };
        }
        const recEv = EL.reconcileClientEvents(allServerEvents, state.clientEvents, charSnapMap, routeData.chars);
        if (recEv.prunedCount > 0 || recEv.rebasedCount > 0) {
          state.clientEvents = recEv.active;
          eventsPruned = true;
          prunedEventCount = recEv.prunedCount;
        }
        keptEventCount = recEv.active.length;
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
      }
      let finalNotice = res.notice || "";
      if (!finalNotice && prunedEventCount > 0) {
        const span = res.fromKey && res.toKey ? `（${res.fromKey} → ${res.toKey}）` : "";
        finalNotice = keptEventCount > 0
          ? `版本更新去重${span}：已自动清理与服务端一致的 ${prunedEventCount} 条本地乱数事件，保留服务端尚未包含的 ${keptEventCount} 条`
          : `版本更新去重${span}：本地 ${prunedEventCount} 条乱数事件均已同步至服务端，已自动清空`;
      }
      if (finalNotice) {
        state.snapshotResetNotice = finalNotice;
        recordTabSyncLog(finalNotice, "dedup");
      }
      if (state.db) {
        for (const k of res.clearedProgKeys || []) queue("progress/" + k, null);
        for (const k of res.clearedInfoKeys || []) queue("chars/" + k, null);
      } else {
        saveLocal({ skipThreeWay: true });
      }
      return { ...res, notice: finalNotice, changed: res.changed || eventsPruned, prunedEventCount };
    }

    function loadFocus(chars) {
      try {
        const pid = state.activeProfileId || "default";
        const scoped = sessionStorage.getItem(FOCUS_KEY_PREFIX + pid);
        state.focus = scoped != null ? scoped : (localStorage.getItem("route-focus") || "");
      } catch (_) {}
      if (state.focus && !(chars || []).some(c => U.slug(c) === state.focus)) state.focus = "";
    }

    function setFocus(slugVal) {
      state.focus = slugVal || "";
      try {
        const pid = state.activeProfileId || "default";
        sessionStorage.setItem(FOCUS_KEY_PREFIX + pid, state.focus);
        if (pid === "default") localStorage.setItem("route-focus", state.focus);
      } catch (_) {}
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
        // 附带种子/判定锚点：版本更新后可精准去重已吸收步并将未吸收未来步自动重锚定到新步号
        if (s && s.seed != null) val.seed = Number(s.seed) & 0x7fffffff;
        if (s && s.roll != null) val.roll = Number(s.roll);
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
      state.syncConflicts = [];
      state.snapshotResetNotice = "";
      if (state.db) {
        for (const k of progKeys) queue("progress/" + k, null);
        for (const k of infoKeys) queue("chars/" + k, null);
        for (const n of pickNames) queue("routePicks/" + U.slug({ name: n }), null);
        for (const id of cmtIds) queue("planComments/" + id, null);
      }
      saveLocal({ skipThreeWay: true });
      onRender();
    }

    return {
      state, loadLocal, initMultiTabSync, syncFromStorageNow, resolveSyncConflict, dismissSyncConflict,
      reconcileSnapshot, reconcileAuxState, reconcileOnlineData, loadFocus, setFocus, setProg, setCharInfo,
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
