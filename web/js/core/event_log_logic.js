/* 全站统一事件溯源（Event-Sourced）乱数变更日志纯核心逻辑（零 DOM，Browser + Node.js 通用）
 * 与 Python modules/event_log/service.py 保持 1:1 Schema、校验与确定性重放等价；
 * 服务器端与客户端本地数据的唯一结构区别为 source 字段："server_data" | "client_local"。
 * 按 profileId 隔离存储，天然支持多用户 / 多存档扩展。
 */
(function (root, factory) {
  const utils = (typeof module === "object" && module.exports) ? require("./utils.js") : root.FE.utils;
  const routeLogic = (typeof module === "object" && module.exports) ? require("./route_logic.js") : root.FE.routeLogic;
  const api = factory(utils, routeLogic);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.eventLogLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U, RL) {
  const EVENT_LOG_SCHEMA_VERSION = 1;
  const DEFAULT_PROFILE_ID = "default";
  const SOURCE_SERVER = "server_data";
  const SOURCE_CLIENT = "client_local";
  const VALID_SOURCES = [SOURCE_SERVER, SOURCE_CLIENT];
  const SOURCE_LABELS = {
    [SOURCE_SERVER]: "服务器端数据",
    [SOURCE_CLIENT]: "网页本地更改",
  };
  const ORIGIN_RNG_INFERRED = "rng_inferred";
  const ORIGIN_SNAPSHOT_UPLOAD = "snapshot_upload";
  const ORIGIN_CLIENT_LOCAL = "client_local";
  const VALID_ORIGINS = [ORIGIN_RNG_INFERRED, ORIGIN_SNAPSHOT_UPLOAD, ORIGIN_CLIENT_LOCAL];
  const ORIGIN_META = {
    [ORIGIN_RNG_INFERRED]: {
      origin: ORIGIN_RNG_INFERRED,
      icon: "🔮",
      label: "过往乱数推算",
      badgeText: "🔮 过往乱数推算",
      cssClass: "inferred",
    },
    [ORIGIN_SNAPSHOT_UPLOAD]: {
      origin: ORIGIN_SNAPSHOT_UPLOAD,
      icon: "📸",
      label: "上传快照",
      badgeText: "📸 上传快照",
      cssClass: "snapshot",
    },
    [ORIGIN_CLIENT_LOCAL]: {
      origin: ORIGIN_CLIENT_LOCAL,
      icon: "💻",
      label: "本地更新",
      badgeText: "💻 本地更新",
      cssClass: "client",
    },
  };
  const EVENT_TYPES = [
    "level_up",
    "exam",
    "skip",
    "change_class",
    "skill_update",
    "snapshot_sync",
  ];
  const EVENT_TYPE_LABELS = {
    level_up: "升级",
    exam: "考试",
    skip: "跳过",
    change_class: "改职",
    skill_update: "技能",
    snapshot_sync: "状态同步",
  };
  const SEED_CONSUMING_TYPES = new Set(["level_up", "exam", "skip"]);
  const STATS = (U && U.DEFAULT_STATS) || ["HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅"];

  function nextSeed31(seed) {
    const s = seed | 0;
    const mult = 1812433253;
    const x = (Math.imul(mult, s ^ (s >>> 30)) + 0) | 0;
    const y = (Math.imul(mult, x ^ (x >>> 30)) + 1) | 0;
    const z = (Math.imul(mult, y ^ (y >>> 30)) + 2) | 0;
    const w = (Math.imul(mult, z ^ (z >>> 30)) + 3) | 0;
    const t = x ^ (x << 11);
    const r = (t ^ (t >>> 8)) ^ (w ^ (w >>> 19));
    return (r & 0x7fffffff) >>> 0;
  }

  function examRollPct(seed) {
    if (seed == null) return null;
    // 与 fe_growth.py exam_roll(seed) 一致：((seed * 1000000) // 2^31) / 10000
    const s = Number(seed) >>> 0;
    const roll1m = Math.floor((s * 1000000) / 2147483648);
    return Math.round((roll1m / 10000) * 100) / 100;
  }

  function normalizeGains(gains, gainsVec) {
    if (Array.isArray(gainsVec) && gainsVec.length === 9) {
      const vec = gainsVec.map(v => Number(v) | 0);
      const names = [];
      for (let i = 0; i < 9; i++) {
        if (vec[i]) names.push(STATS[i]);
      }
      return { gains: names, gainsVec: vec };
    }
    const vec = Array(9).fill(0);
    const names = [];
    for (const raw of (gains || [])) {
      const s = String(raw || "").trim();
      const idx = STATS.indexOf(s);
      if (idx >= 0) {
        vec[idx] += 1;
        names.push(s);
      }
    }
    return { gains: names, gainsVec: vec };
  }

  /**
   * 构造单条标准 RngEvent（与 Python modules/event_log/service.py#make_event 1:1 同构）。
   */
  function createEvent(input) {
    const inp = input || {};
    const type = String(inp.type || "");
    if (!EVENT_TYPES.includes(type)) throw new Error(`不支持的事件类型: ${type}`);
    const source = inp.source ? String(inp.source) : SOURCE_CLIENT;
    if (!VALID_SOURCES.includes(source)) throw new Error(`不支持的变更来源: ${source}`);
    const origin = inp.origin
      ? String(inp.origin)
      : (source === SOURCE_CLIENT ? ORIGIN_CLIENT_LOCAL : ORIGIN_RNG_INFERRED);
    if (!VALID_ORIGINS.includes(origin)) throw new Error(`不支持的记录出处 origin: ${origin}`);

    const char = String(inp.char || "");
    if (!char) throw new Error("缺少角色名 char");
    const slug = String(inp.slug || (U && U.slug ? U.slug({ name: char }) : char));
    const profileId = String(inp.profileId || DEFAULT_PROFILE_ID).trim() || DEFAULT_PROFILE_ID;
    const seq = Math.max(1, Number(inp.seq || 1) | 0);
    const consumesSeed = inp.consumesSeed != null ? Boolean(inp.consumesSeed) : SEED_CONSUMING_TYPES.has(type);

    const sb = inp.seedBefore != null ? (Number(inp.seedBefore) >>> 0) : null;
    let sa = inp.seedAfter != null ? (Number(inp.seedAfter) >>> 0) : null;
    if (sa == null && sb != null) {
      sa = consumesSeed ? nextSeed31(sb) : sb;
    }

    let roll = inp.roll != null ? Number(inp.roll) : null;
    if (roll == null && consumesSeed && sb != null) {
      roll = examRollPct(sb);
    }

    const lvB = inp.levelBefore != null ? Number(inp.levelBefore) : null;
    let lvA = inp.levelAfter != null ? Number(inp.levelAfter) : null;
    if (lvA == null && lvB != null) {
      lvA = type === "level_up" ? lvB + 1 : lvB;
    }

    const clsB = String(inp.classBefore || "");
    const clsA = String(inp.classAfter || clsB);
    const { gains, gainsVec } = normalizeGains(inp.gains, inp.gainsVec);
    const skillsDelta = (inp.skillsDelta && typeof inp.skillsDelta === "object" && Object.keys(inp.skillsDelta).length)
      ? { ...inp.skillsDelta }
      : null;

    const id = String(inp.id || `evt:${profileId}:${slug}:${seq}:${type}:${sb != null ? sb : 0}`);
    const at = String(inp.at || new Date().toISOString());
    const actor = String(inp.actor || (source === SOURCE_SERVER ? "server" : profileId));

    return {
      schemaVersion: EVENT_LOG_SCHEMA_VERSION,
      id,
      seq,
      profileId,
      char,
      slug,
      type,
      source,
      origin,
      consumesSeed,
      seedBefore: sb,
      seedAfter: sa,
      roll,
      levelBefore: lvB,
      levelAfter: lvA,
      classBefore: clsB,
      classAfter: clsA,
      examTarget: inp.examTarget ? String(inp.examTarget) : null,
      examPassed: inp.examPassed != null ? Boolean(inp.examPassed) : null,
      examChance: inp.examChance != null ? Number(inp.examChance) : null,
      gains,
      gainsVec,
      skillsDelta,
      stepKey: String(inp.stepKey || ""),
      shotKey: String(inp.shotKey || ""),
      at,
      actor,
      note: String(inp.note || ""),
    };
  }

  /**
   * 严格校验单条 RngEvent，与 Python validate_event 保持一致。
   */
  function validateEvent(ev) {
    const errs = [];
    if (!ev || typeof ev !== "object" || Array.isArray(ev)) return ["事件必须为 JSON 对象"];
    if (ev.schemaVersion !== EVENT_LOG_SCHEMA_VERSION) errs.push(`schemaVersion 必须为 ${EVENT_LOG_SCHEMA_VERSION}`);
    for (const k of ["id", "profileId", "char", "slug"]) {
      if (typeof ev[k] !== "string" || !ev[k]) errs.push(`缺少非空字符串字段 ${k}`);
    }
    if (!Number.isInteger(ev.seq) || ev.seq < 1) errs.push("seq 必须为正整数");
    if (!EVENT_TYPES.includes(ev.type)) errs.push(`非法 type: ${ev.type}`);
    if (!VALID_SOURCES.includes(ev.source)) errs.push(`非法 source: ${ev.source}`);
    if (ev.origin != null && !VALID_ORIGINS.includes(ev.origin)) errs.push(`非法 origin: ${ev.origin}`);
    if (typeof ev.consumesSeed !== "boolean") {
      errs.push("consumesSeed 必须为布尔值");
    } else if (ev.seedBefore != null && ev.seedAfter != null) {
      const expSa = ev.consumesSeed ? nextSeed31(ev.seedBefore) : (Number(ev.seedBefore) >>> 0);
      if ((Number(ev.seedAfter) >>> 0) !== expSa) {
        errs.push(`种子推进不一致：seedBefore=${ev.seedBefore}, consumesSeed=${ev.consumesSeed}, 期望 ${expSa}, 实得 ${ev.seedAfter}`);
      }
    }
    if (!Array.isArray(ev.gainsVec) || ev.gainsVec.length !== 9 || !ev.gainsVec.every(x => Number.isInteger(x))) {
      errs.push("gainsVec 必须为长度 9 的整数数组");
    }
    return errs;
  }

  /**
   * 计算某角色从 curSeed 出发推进 offset 步后的种子（用于给前端确认步填充准确 seedBefore/seedAfter）。
   */
  function seedAtStepOffset(baseSeed, offset) {
    if (baseSeed == null || offset < 0) return null;
    let sd = Number(baseSeed) >>> 0;
    for (let i = 0; i < offset; i++) sd = nextSeed31(sd);
    return sd;
  }

  function nextSeqForChar(serverEvents, clientEvents, charName) {
    let maxSeq = 0;
    for (const ev of [...(serverEvents || []), ...(clientEvents || [])]) {
      if (ev && ev.char === charName && Number.isInteger(ev.seq) && ev.seq > maxSeq) {
        maxSeq = ev.seq;
      }
    }
    return maxSeq + 1;
  }

  /**
   * 将前端用户确认的「升级 / 考试 / 跳过」步骤转为标准 RngEvent（source = "client_local"）。
   */
  function createStepConfirmEvent(c, w, row, opts) {
    const o = opts || {};
    const s = row && row.s;
    if (!c || !row || !s) return null;
    const planRows = (w && w.rows || []).filter(r => r.s && r.s.src === "plan");
    const stepOffset = planRows.indexOf(row);
    const seedBefore = (s.seed != null)
      ? (Number(s.seed) >>> 0)
      : (stepOffset >= 0 && c.curSeed != null ? seedAtStepOffset(c.curSeed, stepOffset) : null);

    const isExam = Boolean(row.r && row.r.exam);
    const examCls = isExam ? (row.r.examCls || "") : "";
    const type = isExam ? (examCls ? "exam" : "skip") : "level_up";
    const prevCls = (w && w.cur) || c.curClass || "";
    const seq = o.seq || nextSeqForChar(c.eventLog, o.existingClientEvents, c.name);
    const chance = (o.chance != null) ? Number(o.chance) : (s.curPct != null ? Number(s.curPct) : (s.pct != null ? Number(s.pct) : null));
    const gains = (!isExam && row.r && Array.isArray(row.r.gains)) ? row.r.gains : [];
    const examPassed = type === "exam" ? (o.examPassed !== undefined ? Boolean(o.examPassed) : !row.fail) : null;

    return createEvent({
      char: c.name,
      slug: U.slug(c),
      type,
      source: SOURCE_CLIENT,
      profileId: o.profileId || DEFAULT_PROFILE_ID,
      seq,
      seedBefore,
      consumesSeed: true,
      roll: s.roll != null ? Number(s.roll) : null,
      levelBefore: row.frm != null ? Number(row.frm) : c.level,
      levelAfter: type === "level_up" ? (row.to != null ? Number(row.to) : Number(row.frm) + 1) : Number(row.frm),
      classBefore: prevCls,
      classAfter: type === "level_up" ? (row.choice || prevCls) : (type === "exam" && examPassed && examCls ? examCls : prevCls),
      examTarget: type === "exam" ? examCls : null,
      examPassed,
      examChance: type === "exam" ? chance : null,
      gains,
      stepKey: String(s.key || ""),
      shotKey: o.shotKey || "",
      at: o.at || new Date().toISOString(),
      actor: o.actor || o.profileId || DEFAULT_PROFILE_ID,
      note: o.note || (type === "level_up"
        ? `网页确认 Lv${row.frm}→${row.to} ${row.choice || prevCls} 升级`
        : (type === "exam"
          ? `网页确认 Lv${row.frm} 考试「${examCls}」${examPassed ? "通过" : "未过"}`
          : `网页确认 Lv${row.frm} 跳过`)),
    });
  }

  /**
   * 将前端用户确认的「仅换职（0 乱数）」转为标准 RngEvent（type = "change_class", consumesSeed = false, source = "client_local"）。
   */
  function createClassSwitchEvent(c, w, toClass, opts) {
    const o = opts || {};
    if (!c || !toClass) return null;
    const prevCls = (w && w.cur) || c.curClass || "";
    const curLv = (w && w.lv != null) ? Number(w.lv) : Number(c.level || 0);
    const curSeed = (w && w.nextSeed != null) ? Number(w.nextSeed) : (c.curSeed != null ? Number(c.curSeed) : null);
    const seq = o.seq || nextSeqForChar(c.eventLog, o.existingClientEvents, c.name);
    return createEvent({
      char: c.name,
      slug: U.slug(c),
      type: "change_class",
      source: SOURCE_CLIENT,
      profileId: o.profileId || DEFAULT_PROFILE_ID,
      seq,
      seedBefore: curSeed,
      seedAfter: curSeed,
      consumesSeed: false,
      levelBefore: curLv,
      levelAfter: curLv,
      classBefore: prevCls,
      classAfter: String(toClass),
      stepKey: String(o.stepKey || ""),
      shotKey: o.shotKey || "",
      at: o.at || new Date().toISOString(),
      actor: o.actor || o.profileId || DEFAULT_PROFILE_ID,
      note: o.note || `网页确认转职 ${prevCls || "原职"} → ${toClass}（不消耗乱数）`,
    });
  }

  /**
   * 将「更新等级/职业/技能」表单改动转为标准 RngEvent（source = "client_local"）。
   */
  function createCharStateEvent(c, prevCi, nextCi, opts) {
    const o = opts || {};
    if (!c || !nextCi) return null;
    const pCi = prevCi || RL.charInfo(c, {});
    const skDelta = {};
    const prevSk = (pCi && pCi.skills) || {};
    const nextSk = (nextCi && nextCi.skills) || {};
    for (const [k, v] of Object.entries(nextSk)) {
      if (v && v !== prevSk[k]) skDelta[k] = v;
    }
    const lvChanged = nextCi.level != null && Number(nextCi.level) !== Number(pCi.level);
    const clsChanged = Boolean(nextCi.curClass && nextCi.curClass !== (pCi.curClass || c.curClass));
    const skChanged = Object.keys(skDelta).length > 0;
    if (!lvChanged && !clsChanged && !skChanged) return null;
    const type = lvChanged ? "snapshot_sync" : (skChanged && !clsChanged ? "skill_update" : "change_class");
    const seq = o.seq || nextSeqForChar(c.eventLog, o.existingClientEvents, c.name);
    const curSeed = c.curSeed != null ? Number(c.curSeed) : null;
    return createEvent({
      char: c.name,
      slug: U.slug(c),
      type,
      source: SOURCE_CLIENT,
      profileId: o.profileId || DEFAULT_PROFILE_ID,
      seq,
      seedBefore: curSeed,
      seedAfter: curSeed,
      consumesSeed: false,
      levelBefore: Number(pCi.level ?? c.level ?? 0),
      levelAfter: Number(nextCi.level ?? pCi.level ?? c.level ?? 0),
      classBefore: String(pCi.curClass || c.curClass || ""),
      classAfter: String(nextCi.curClass || pCi.curClass || c.curClass || ""),
      skillsDelta: skChanged ? skDelta : null,
      shotKey: o.shotKey || "",
      at: o.at || new Date().toISOString(),
      actor: o.actor || o.profileId || DEFAULT_PROFILE_ID,
      note: o.note || "网页手动更新角色状态",
    });
  }

  /**
   * 确定性纯重放投影（与 Python modules/event_log/service.py#replay_events 保持 1:1 完全一致）。
   */
  function replayEvents(initialState, events) {
    const init = initialState || {};
    const st = {
      char: init.char || "",
      level: init.level != null ? Number(init.level) : null,
      curClass: init.curClass || "",
      owned: [...new Set(init.owned || [])],
      skills: { ...(init.skills || {}) },
      seed: init.seed != null ? (Number(init.seed) >>> 0) : null,
      gainsTotal: Array(9).fill(0),
      seedConsumedCount: 0,
      eventCount: 0,
      clientEventCount: 0,
      serverEventCount: 0,
      lastSource: null,
      lastEventId: null,
    };
    const ordered = [...(events || [])].sort((a, b) =>
      ((Number(a.seq) || 0) - (Number(b.seq) || 0))
      || String(a.at || "").localeCompare(String(b.at || ""))
      || String(a.id || "").localeCompare(String(b.id || ""))
    );
    for (const ev of ordered) {
      if (!ev) continue;
      const et = ev.type;
      if (ev.consumesSeed) {
        st.seedConsumedCount += 1;
        if (ev.seedAfter != null) st.seed = Number(ev.seedAfter) >>> 0;
        else if (st.seed != null) st.seed = nextSeed31(st.seed);
      } else if (ev.seedAfter != null) {
        st.seed = Number(ev.seedAfter) >>> 0;
      }

      if (et === "level_up") {
        if (ev.levelAfter != null) st.level = Number(ev.levelAfter);
        else if (st.level != null) st.level += 1;
        if (ev.classAfter) {
          st.curClass = String(ev.classAfter);
          if (!st.owned.includes(st.curClass)) st.owned.push(st.curClass);
        }
        if (Array.isArray(ev.gainsVec) && ev.gainsVec.length === 9) {
          for (let i = 0; i < 9; i++) st.gainsTotal[i] += Number(ev.gainsVec[i]) | 0;
        }
      } else if (et === "exam") {
        if (ev.levelAfter != null) st.level = Number(ev.levelAfter);
        const tgt = ev.examTarget || ev.classAfter;
        if (ev.examPassed !== false && tgt) {
          if (!st.owned.includes(String(tgt))) st.owned.push(String(tgt));
          if (ev.classAfter) st.curClass = String(ev.classAfter);
        }
      } else if (et === "skip") {
        if (ev.levelAfter != null) st.level = Number(ev.levelAfter);
      } else if (et === "change_class") {
        if (ev.classAfter) {
          st.curClass = String(ev.classAfter);
          if (!st.owned.includes(st.curClass)) st.owned.push(st.curClass);
        }
      } else if (et === "skill_update" || et === "snapshot_sync") {
        if (ev.levelAfter != null) st.level = Number(ev.levelAfter);
        if (ev.classAfter) {
          st.curClass = String(ev.classAfter);
          if (!st.owned.includes(st.curClass)) st.owned.push(st.curClass);
        }
        if (ev.skillsDelta && typeof ev.skillsDelta === "object") {
          for (const [k, v] of Object.entries(ev.skillsDelta)) {
            if (v) st.skills[String(k)] = String(v);
          }
        }
      }
      st.eventCount += 1;
      if (ev.source === SOURCE_CLIENT) st.clientEventCount += 1;
      else st.serverEventCount += 1;
      st.lastSource = ev.source;
      st.lastEventId = ev.id;
    }
    return st;
  }

  const SKILL_RANK_ORDER = ["", "E", "E+", "D", "D+", "C", "C+", "B", "B+", "A", "A+", "S", "S+"];

  function skillRankIndex(rk) {
    const idx = SKILL_RANK_ORDER.indexOf(String(rk || "").trim().toUpperCase());
    return idx >= 0 ? idx : -1;
  }

  function isSeedReachableWithin(startSeed, targetSeed, maxSteps) {
    if (startSeed == null || targetSeed == null) return false;
    let cur = Number(startSeed) >>> 0;
    const tgt = Number(targetSeed) >>> 0;
    const limit = Math.max(0, maxSteps | 0);
    for (let i = 0; i <= limit; i++) {
      if (cur === tgt) return true;
      cur = nextSeed31(cur);
    }
    return false;
  }

  /**
   * 合并并语义去重：
   * - 已被服务端 eventLog 或最新角色快照吸收/覆盖的 client_local 事件自动去重；
   * - 服务端尚未包含的 client_local 事件完整保留；若角色步骤序号整体平移，则按 seedBefore 自动重锚定 stepKey。
   */
  function reconcileClientEvents(serverEvents, clientEvents, charSnapMap, routeChars) {
    const srvIds = new Set();
    const srvSeeds = new Set();
    const srvMaxLv = new Map();
    const snapByChar = new Map();

    for (const ev of (serverEvents || [])) {
      if (!ev) continue;
      if (ev.id) srvIds.add(ev.id);
      if (ev.consumesSeed && ev.seedBefore != null) srvSeeds.add(`${ev.char}|${Number(ev.seedBefore) >>> 0}`);
      if (ev.levelAfter != null) {
        const cur = srvMaxLv.get(ev.char);
        const lv = Number(ev.levelAfter);
        if (cur == null || lv > cur) srvMaxLv.set(ev.char, lv);
      }
    }
    if (charSnapMap && typeof charSnapMap === "object") {
      for (const [nm, snap] of Object.entries(charSnapMap)) {
        if (!snap || typeof snap !== "object") continue;
        snapByChar.set(nm, { ...snap });
        if (snap.level != null) {
          const cur = srvMaxLv.get(nm);
          const lv = Number(snap.level);
          if (cur == null || lv > cur) srvMaxLv.set(nm, lv);
        }
      }
    }
    if (Array.isArray(routeChars)) {
      for (const c of routeChars) {
        if (!c || !c.name) continue;
        const prev = snapByChar.get(c.name) || {};
        const stepBySeed = new Map();
        for (const s of (c.steps || [])) {
          if (s && s.seed != null) stepBySeed.set(Number(s.seed) >>> 0, s);
        }
        snapByChar.set(c.name, {
          ...prev,
          level: c.level != null ? Number(c.level) : prev.level,
          curClass: c.curClass || prev.curClass || "",
          owned: Array.isArray(c.owned) ? c.owned : (prev.owned || []),
          skills: (c.skills && typeof c.skills === "object") ? c.skills : (prev.skills || {}),
          seed: c.curSeed != null ? (Number(c.curSeed) >>> 0) : prev.seed,
          stepBySeed,
        });
        if (c.level != null) {
          const cur = srvMaxLv.get(c.name);
          const lv = Number(c.level);
          if (cur == null || lv > cur) srvMaxLv.set(c.name, lv);
        }
      }
    }

    const active = [];
    const absorbed = [];
    let rebasedCount = 0;

    for (const ev of (clientEvents || [])) {
      if (!ev) continue;
      const snap = snapByChar.get(ev.char) || null;
      let isAbsorbed = false;
      let nextEv = ev;

      if (ev.id && srvIds.has(ev.id)) {
        isAbsorbed = true;
      } else if (ev.consumesSeed && ev.seedBefore != null) {
        const sb = Number(ev.seedBefore) >>> 0;
        const sa = ev.seedAfter != null ? (Number(ev.seedAfter) >>> 0) : nextSeed31(sb);
        if (srvSeeds.has(`${ev.char}|${sb}`)) {
          isAbsorbed = true;
        } else if (snap && snap.seed != null && isSeedReachableWithin(sa, snap.seed, 40)) {
          // 服务端种子已到达或越过该事件执行后的 seedAfter → 已被服务端吸收
          isAbsorbed = true;
        } else if (
          ev.type === "level_up" &&
          ev.levelAfter != null &&
          srvMaxLv.has(ev.char) &&
          Number(ev.levelAfter) <= srvMaxLv.get(ev.char)
        ) {
          isAbsorbed = true;
        } else if (
          ev.type === "exam" &&
          ev.examPassed !== false &&
          ev.examTarget &&
          snap &&
          Array.isArray(snap.owned) &&
          snap.owned.includes(ev.examTarget) &&
          (snap.seed == null || !snap.stepBySeed || !snap.stepBySeed.has(sb))
        ) {
          isAbsorbed = true;
        } else if (snap && snap.stepBySeed && snap.stepBySeed.has(sb)) {
          const matchedStep = snap.stepBySeed.get(sb);
          const newStepKey = String(matchedStep.key || "");
          if (newStepKey && newStepKey !== String(ev.stepKey || "")) {
            nextEv = { ...ev, stepKey: newStepKey };
            rebasedCount += 1;
          }
        }
      } else if (ev.type === "level_up" && ev.levelAfter != null && srvMaxLv.has(ev.char) && Number(ev.levelAfter) <= srvMaxLv.get(ev.char)) {
        isAbsorbed = true;
      } else if (ev.type === "change_class" && snap) {
        if (ev.classAfter && snap.curClass && ev.classAfter === snap.curClass) {
          isAbsorbed = true;
        } else if (ev.levelAfter != null && snap.level != null && Number(ev.levelAfter) < Number(snap.level)) {
          isAbsorbed = true;
        }
      } else if (ev.type === "skill_update" && snap && ev.skillsDelta && typeof ev.skillsDelta === "object") {
        const srvSkills = snap.skills || {};
        const remainDelta = {};
        for (const [sk, rk] of Object.entries(ev.skillsDelta)) {
          if (!rk) continue;
          const srvRk = srvSkills[sk] || "";
          if (rk === srvRk) continue;
          const locIdx = skillRankIndex(rk);
          const srvIdx = skillRankIndex(srvRk);
          if (locIdx >= 0 && srvIdx >= 0 && srvIdx >= locIdx) continue;
          remainDelta[sk] = rk;
        }
        if (Object.keys(remainDelta).length === 0) {
          isAbsorbed = true;
        } else if (Object.keys(remainDelta).length !== Object.keys(ev.skillsDelta).length) {
          nextEv = { ...ev, skillsDelta: remainDelta };
        }
      } else if (ev.type === "snapshot_sync") {
        const lvAbsorbed = ev.levelAfter == null || (srvMaxLv.has(ev.char) && Number(ev.levelAfter) <= srvMaxLv.get(ev.char));
        const clsAbsorbed = !snap || !ev.classAfter || ev.classAfter === snap.curClass || (ev.levelAfter != null && snap.level != null && Number(ev.levelAfter) < Number(snap.level));
        let skAbsorbed = true;
        if (snap && ev.skillsDelta && typeof ev.skillsDelta === "object") {
          const srvSkills = snap.skills || {};
          for (const [sk, rk] of Object.entries(ev.skillsDelta)) {
            if (!rk || rk === (srvSkills[sk] || "")) continue;
            const locIdx = skillRankIndex(rk);
            const srvIdx = skillRankIndex(srvSkills[sk] || "");
            if (!(locIdx >= 0 && srvIdx >= 0 && srvIdx >= locIdx)) {
              skAbsorbed = false;
              break;
            }
          }
        }
        if (lvAbsorbed && clsAbsorbed && skAbsorbed) isAbsorbed = true;
      }

      if (isAbsorbed) absorbed.push(ev);
      else active.push(nextEv);
    }
    return { active, absorbed, prunedCount: absorbed.length, rebasedCount };
  }

  function mergeCharacterTimeline(serverEvents, clientEvents, charName) {
    const srv = (serverEvents || []).filter(e => !charName || e.char === charName);
    const cli = (clientEvents || []).filter(e => !charName || e.char === charName);
    const rec = reconcileClientEvents(srv, cli);
    return [...srv, ...rec.active];
  }

  // ===== 多用户 / 多存档（Profile）纯函数管理层 =====

  function sanitizeProfileId(raw) {
    const s = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_\-\u4e00-\u9fa5]+/g, "_").replace(/^_+|_+$/g, "");
    return s || DEFAULT_PROFILE_ID;
  }

  function createEmptyProfile(profileId, label, nowIso) {
    const pid = sanitizeProfileId(profileId);
    return {
      profileId: pid,
      label: String(label || (pid === DEFAULT_PROFILE_ID ? "默认主档" : pid)),
      createdAt: nowIso || new Date().toISOString(),
      updatedAt: nowIso || new Date().toISOString(),
      eventLog: [],
      prog: {},
      progShotKey: null,
      exploreShotKey: null,
      charSigs: null,
      info: {},
      routePicks: {},
      planComments: [],
      exploreVisited: {},
      chapterDone: {},
      questDone: {},
      stargazeSaved: {},
    };
  }

  function createProfileStore(raw, nowIso) {
    const base = (raw && typeof raw === "object") ? raw : {};
    const profiles = {};
    if (base.profiles && typeof base.profiles === "object") {
      for (const [k, v] of Object.entries(base.profiles)) {
        if (v && typeof v === "object") {
          const pid = sanitizeProfileId(v.profileId || k);
          profiles[pid] = { ...createEmptyProfile(pid, v.label || pid, nowIso), ...v, profileId: pid, eventLog: Array.isArray(v.eventLog) ? v.eventLog : [] };
        }
      }
    }
    if (!profiles[DEFAULT_PROFILE_ID]) {
      profiles[DEFAULT_PROFILE_ID] = createEmptyProfile(DEFAULT_PROFILE_ID, "默认主档", nowIso);
    }
    const activeProfileId = profiles[base.activeProfileId] ? base.activeProfileId : DEFAULT_PROFILE_ID;
    return { schemaVersion: EVENT_LOG_SCHEMA_VERSION, activeProfileId, profiles };
  }

  function addProfile(storeObj, label, customId, nowIso) {
    const st = createProfileStore(storeObj, nowIso);
    const cleanLabel = String(label || "").trim() || `玩家档案 ${Object.keys(st.profiles).length + 1}`;
    let pid = sanitizeProfileId(customId || cleanLabel);
    if (st.profiles[pid]) {
      let n = 2;
      while (st.profiles[`${pid}_${n}`]) n += 1;
      pid = `${pid}_${n}`;
    }
    const nextProfiles = { ...st.profiles, [pid]: createEmptyProfile(pid, cleanLabel, nowIso) };
    return { ...st, activeProfileId: pid, profiles: nextProfiles };
  }

  function switchProfile(storeObj, targetProfileId) {
    const st = createProfileStore(storeObj);
    const pid = sanitizeProfileId(targetProfileId);
    if (!st.profiles[pid]) return st;
    return { ...st, activeProfileId: pid };
  }

  function removeProfile(storeObj, targetProfileId) {
    const st = createProfileStore(storeObj);
    const pid = sanitizeProfileId(targetProfileId);
    if (pid === DEFAULT_PROFILE_ID || !st.profiles[pid]) return st;
    const nextProfiles = { ...st.profiles };
    delete nextProfiles[pid];
    const nextActive = st.activeProfileId === pid ? DEFAULT_PROFILE_ID : st.activeProfileId;
    return { ...st, activeProfileId: nextActive, profiles: nextProfiles };
  }

  function exportProfileEnvelope(profileObj, meta) {
    const p = profileObj || createEmptyProfile(DEFAULT_PROFILE_ID);
    const m = meta || {};
    return {
      schemaVersion: EVENT_LOG_SCHEMA_VERSION,
      app: "fe_fortunes_weave",
      format: "rng_event_log",
      profileId: p.profileId || DEFAULT_PROFILE_ID,
      label: p.label || "默认主档",
      shotKey: m.shotKey || p.progShotKey || "",
      version: m.version || "",
      exportedAt: m.exportedAt || new Date().toISOString(),
      source: SOURCE_CLIENT,
      events: Array.isArray(p.eventLog) ? p.eventLog : [],
    };
  }

  /**
   * 识别单条历史记录或 RngEvent 的三类明确来源：
   *   - client_local    ：💻 本地更新（浏览器本地确认）
   *   - snapshot_upload ：📸 上传快照（由上传游戏截图实证确认）
   *   - rng_inferred    ：🔮 过往乱数推算（由观星记录或种子链反推）
   */
  function resolveRecordOrigin(recOrEv) {
    const x = recOrEv || {};
    if (x.source === SOURCE_CLIENT || x.origin === ORIGIN_CLIENT_LOCAL) {
      return { ...ORIGIN_META[ORIGIN_CLIENT_LOCAL], source: SOURCE_CLIENT };
    }
    if (x.origin === ORIGIN_SNAPSHOT_UPLOAD) {
      return { ...ORIGIN_META[ORIGIN_SNAPSHOT_UPLOAD], source: SOURCE_SERVER };
    }
    if (x.origin === ORIGIN_RNG_INFERRED) {
      return { ...ORIGIN_META[ORIGIN_RNG_INFERRED], source: SOURCE_SERVER };
    }
    const note = String(x.note || "");
    if (/实机|截图|部队表|Shot#|上传快照/.test(note) && !/按种子算|没记下/.test(note)) {
      return { ...ORIGIN_META[ORIGIN_SNAPSHOT_UPLOAD], source: SOURCE_SERVER };
    }
    return { ...ORIGIN_META[ORIGIN_RNG_INFERRED], source: SOURCE_SERVER };
  }

  /**
   * 清洗过往记录说明文案：隐藏裸乱数/种子数字与考试判定百分比，仅保留可读的事实说明。
   */
  function sanitizePastNote(note) {
    let s = String(note || "").trim();
    if (!s) return "";
    // 去除「命中种子 123456789」「种子 123456789」「判定值 71.63%」「判 71.63%」等裸乱数信息
    s = s.replace(/[，,、\s]*命中种子\s*\d+/g, "");
    s = s.replace(/[，,、\s]*seed(?:_index)?\s*[:=]?\s*\d+(?:\s*→\s*\d+)?/gi, "");
    s = s.replace(/[（(]\s*判定值?\s*\d+(?:\.\d+)?%?\s*[）)]/g, "");
    s = s.replace(/[，,、\s]*判定值?\s*\d+(?:\.\d+)?%?(?:\s*<\s*实机\s*\d+%)?/g, "");
    s = s.replace(/[，,、\s]*判\s*\d+(?:\.\d+)?%?(?:\s*<\s*实机\s*\d+%)?/g, "");
    s = s.replace(/[（(]\s*[，,、；;]*\s*[）)]/g, "");
    s = s.replace(/（\s*[，,、；;]+/g, "（").replace(/[，,、；;]+\s*）/g, "）");
    s = s.replace(/^[，,、；;\s]+|[，,、；;\s]+$/g, "");
    s = s.replace(/([，,；;])\1+/g, "$1");
    return s;
  }

  /**
   * 将过往单级/单次考试的备选职业取舍（alts）格式化为简洁可读摘要与展开明细（零 DOM、零裸乱数）。
   */
  function formatPastTradeoff(alts, kind) {
    if (!alts || typeof alts !== "object") {
      return { summary: "—", tone: "muted", detailsLines: [], hasAlts: false };
    }
    if (alts.kind === "exam" || kind === "考试" || kind === "exam" || kind === "skip") {
      const own = alts.ifUpOwned;
      const all = alts.ifUpAll;
      if (!own && !all) return { summary: "—", tone: "muted", detailsLines: [], hasAlts: false };
      const fmtPool = (lbl, o) => {
        if (!o) return "";
        const clsTxt = (o.classes || []).slice(0, 4).join("/") + ((o.classes || []).length > 4 ? "等" : "");
        const gTxt = (o.gains || []).join(" ") || "无";
        return `${lbl}：${clsTxt} 涨 ${gTxt}（${o.pts}点/${o.w}分）`;
      };
      const lines = [];
      if (own) lines.push(fmtPool("若改升级（已有最佳）", own));
      if (all && (!own || all.w > own.w || all.pts > own.pts)) {
        lines.push(fmtPool("若改升级（全职业上限）", all));
      }
      const summary = own
        ? `若改升级：${(own.classes || []).slice(0, 2).join("/")} ${own.pts}点/${own.w}分`
        : `若改升级：${(all.classes || []).slice(0, 2).join("/")} ${all.pts}点/${all.w}分`;
      return { summary, tone: "muted", detailsLines: lines, hasAlts: lines.length > 0 };
    }

    const otherOwned = Array.isArray(alts.otherOwned) ? alts.otherOwned : [];
    const sameOwned = Array.isArray(alts.sameOwned) ? alts.sameOwned : [];
    const bestAll = alts.bestAll || null;
    const betterOwned = otherOwned.filter(x => Number(x.deltaW) > 0 || (Number(x.deltaW) === 0 && Number(x.deltaPts) > 0));
    const lines = [];
    if (sameOwned.length) {
      lines.push(`同加点已有职业：${sameOwned.join("、")}`);
    }
    for (const o of otherOwned) {
      const dwTxt = o.deltaW > 0 ? `+${o.deltaW}` : `${o.deltaW}`;
      const dpTxt = o.deltaPts > 0 ? `+${o.deltaPts}` : `${o.deltaPts}`;
      lines.push(`改用 ${(o.classes || []).join("/")}：${o.diffText}（${dpTxt}点 / ${dwTxt}分；${(o.gains || []).join(" ")}）`);
    }
    if (bestAll) {
      const dwTxt = bestAll.deltaW > 0 ? `+${bestAll.deltaW}` : `${bestAll.deltaW}`;
      const dpTxt = bestAll.deltaPts > 0 ? `+${bestAll.deltaPts}` : `${bestAll.deltaPts}`;
      const clsTxt = (bestAll.classes || []).slice(0, 4).join("/") + ((bestAll.classes || []).length > 4 ? "等" : "");
      lines.push(`全初级/中级上限（${clsTxt}）：${bestAll.diffText}（${dpTxt}点 / ${dwTxt}分）`);
    }
    if (betterOwned.length) {
      const top = betterOwned[0];
      const dwTxt = top.deltaW > 0 ? `+${top.deltaW}` : `${top.deltaW}`;
      return {
        summary: `已有更优：${(top.classes || []).slice(0, 2).join("/")}（${top.diffText}，${dwTxt}分）`,
        tone: "warn",
        detailsLines: lines,
        hasAlts: lines.length > 0,
      };
    }
    if (bestAll && Number(bestAll.deltaW) > 0) {
      return {
        summary: `已有最优（未考上限 +${bestAll.deltaW}分：${(bestAll.classes || []).slice(0, 2).join("/")}）`,
        tone: "best",
        detailsLines: lines,
        hasAlts: lines.length > 0,
      };
    }
    return {
      summary: sameOwned.length ? `已是全场最优（同分：${sameOwned.slice(0, 2).join("/")}）` : "已是全场最优",
      tone: "best",
      detailsLines: lines,
      hasAlts: lines.length > 0,
    };
  }

  /**
   * 汇总事件流的三类来源条数。
   */
  function summarizeEventOrigins(events) {
    let rngInferred = 0;
    let snapshotUpload = 0;
    let clientLocal = 0;
    for (const ev of (events || [])) {
      const info = resolveRecordOrigin(ev);
      if (info.origin === ORIGIN_CLIENT_LOCAL) clientLocal += 1;
      else if (info.origin === ORIGIN_SNAPSHOT_UPLOAD) snapshotUpload += 1;
      else rngInferred += 1;
    }
    return {
      total: rngInferred + snapshotUpload + clientLocal,
      rngInferred,
      snapshotUpload,
      clientLocal,
    };
  }

  return {
    EVENT_LOG_SCHEMA_VERSION,
    DEFAULT_PROFILE_ID,
    SOURCE_SERVER,
    SOURCE_CLIENT,
    VALID_SOURCES,
    SOURCE_LABELS,
    ORIGIN_RNG_INFERRED,
    ORIGIN_SNAPSHOT_UPLOAD,
    ORIGIN_CLIENT_LOCAL,
    VALID_ORIGINS,
    ORIGIN_META,
    EVENT_TYPES,
    EVENT_TYPE_LABELS,
    SEED_CONSUMING_TYPES,
    nextSeed31,
    examRollPct,
    createEvent,
    validateEvent,
    seedAtStepOffset,
    nextSeqForChar,
    createStepConfirmEvent,
    createClassSwitchEvent,
    createCharStateEvent,
    replayEvents,
    reconcileClientEvents,
    mergeCharacterTimeline,
    resolveRecordOrigin,
    sanitizePastNote,
    formatPastTradeoff,
    summarizeEventOrigins,
    sanitizeProfileId,
    createEmptyProfile,
    createProfileStore,
    addProfile,
    switchProfile,
    removeProfile,
    exportProfileEnvelope,
  };
});
