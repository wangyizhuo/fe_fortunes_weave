/* 技能图鉴纯核心逻辑（零 DOM 依赖，Node.js 可直接单元测试） */
(function (root, factory) {
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  if (typeof module === "object" && module.exports) {
    module.exports = factory(pl);
  } else {
    root.FE = root.FE || {};
    root.FE.skillsLogic = factory(pl);
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function (PL) {
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));
  function norm(s) {
    return String(s || "").trim().toLowerCase();
  }

  const UNIT_TYPE_ORDER = ["重装", "步兵", "骑兵", "飞行", "仅限本职业", "无限制"];

  /**
   * 按评级、获取范围（特有/稀有/通用）、分类、熟练度、生效兵种限制、已招角色与关键字（支持拼音）筛选技能。
   */
  function filterSkills(skills, opts) {
    const o = opts || {};
    const q = String(o.query || "").trim();
    const rating = o.rating || "全部";
    const scope = o.scope || "全部"; // 全部 | unique | rare | common | common_class | common_rank | common_learn
    const category = o.category || "全部";
    const discipline = o.discipline || "全部";
    const onlyRecruited = !!o.onlyRecruited;
    const unitTypes = Array.isArray(o.unitTypes) ? o.unitTypes.filter(Boolean) : [];

    return (skills || []).filter(sk => {
      if (rating !== "全部" && sk.rating !== rating) return false;
      if (scope !== "全部") {
        if (scope === "common") {
          if (sk.scope !== "common_class" && sk.scope !== "common_rank" && sk.scope !== "common_learn") return false;
        } else if (scope === "exclusive") {
          if (sk.scope !== "unique" && sk.scope !== "rare") return false;
        } else if (sk.scope !== scope) {
          return false;
        }
      }
      if (category !== "全部") {
        const cats = sk.categories && sk.categories.length ? sk.categories : [sk.category];
        if (!cats.includes(category)) return false;
      }
      if (discipline !== "全部") {
        const discs = sk.disciplines && sk.disciplines.length ? sk.disciplines : [sk.discipline];
        if (!discs.includes(discipline)) return false;
      }
      if (unitTypes.length) {
        const uts = Array.isArray(sk.unitTypes) ? sk.unitTypes : [];
        const hit = unitTypes.some(u => (u === "无限制" ? uts.length === 0 : uts.includes(u)));
        if (!hit) return false;
      }
      if (onlyRecruited) {
        const hasRec =
          (sk.recruitedOwners && sk.recruitedOwners.length > 0) ||
          sk.scope === "common_class" ||
          sk.scope === "common_rank";
        if (!hasRec) return false;
      }
      if (q) {
        const hay = [
          sk.name,
          sk.enName,
          sk.category,
          sk.discipline,
          sk.scopeLabel,
          ...(sk.unitTypes || []),
          sk.effect,
          sk.review,
          ...(sk.classSources || []).map(cs => cs.cls),
          ...(sk.charSources || []).map(cs => `${cs.char} ${cs.how}`),
        ].join(" ");
        if (!matchQ(hay, q)) return false;
      }
      return true;
    });
  }

  const GROWTH_KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"];
  const GROWTH_LABELS = {
    hp: "HP", str: "力", mag: "魔", spd: "速", dex: "技", def: "防", res: "魔防", lck: "幸", cha: "魅",
  };
  const RECRUIT_ROUTES = ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"];
  const RECRUIT_ROUTE_SHORT = { "凯伊": "凯", "迪托利希": "迪", "赛奥朵拉": "赛", "蕾达": "蕾" };
  const GROUP_TO_ROUTE = {
    kai: "凯伊",
    dietrich: "迪托利希",
    theodora: "赛奥朵拉",
    leda: "蕾达",
  };

  function isRecruitableOnRoute(ch, routeName) {
    if (!ch || !routeName) return false;
    const rr = ch.recruitRoutes && ch.recruitRoutes[routeName];
    if (rr) return Boolean(rr.recruitable);
    if (routeName === "迪托利希") return Boolean(ch.dietrichRoute);
    return false;
  }

  function formatGrowthEntries(growth) {
    const g = growth && typeof growth === "object" ? growth : {};
    return GROWTH_KEYS.map(key => {
      const val = Number(g[key] || 0);
      return {
        key,
        label: GROWTH_LABELS[key],
        val,
        hi: val >= 45,
        lo: val <= 20,
      };
    });
  }

  function formatRouteRecruitShort(entry) {
    if (!entry) return { badge: "—", detail: "", tone: "no" };
    if (!entry.recruitable) {
      return { badge: "不可", detail: entry.condition || "不可招募", tone: "no" };
    }
    if (entry.auto) {
      return { badge: "自动", detail: entry.condition || "剧情自动加入", tone: "auto" };
    }
    let diff = entry.difficulty || "";
    const condRaw = String(entry.condition || "").trim();
    if (!diff && condRaw.startsWith("很易")) diff = "很易";
    const parts = [];
    if (diff) parts.push(diff);
    if (entry.renown != null) parts.push(`名${entry.renown}`);
    if (entry.support != null) parts.push(`支${entry.support}`);
    const detailParts = [];
    if (diff) detailParts.push(diff);
    if (entry.renown != null) detailParts.push(`名声${entry.renown}`);
    if (entry.support != null) detailParts.push(`支援${entry.support}`);
    const condClean = diff === "很易" && condRaw.startsWith("很易") ? condRaw.replace(/^很易\s*/, "") : condRaw;
    if (condClean) detailParts.push(condClean);
    const tone =
      diff === "易" || diff === "很易" || diff === "低" ? "easy"
        : diff === "中" ? "mid"
          : diff === "难" || diff === "高" ? "hard"
            : diff === "极难" || diff === "超高" ? "vhard"
              : "mid";
    return {
      badge: parts.join("·") || "可招",
      detail: detailParts.join(" · "),
      tone,
    };
  }

  /**
   * 筛选角色图鉴列表（recruited: 迪线已招 | dietrich/kai/theodora/leda: 各主角线可招 | all: 全部 63 人，并可按 SS~D 强度与关键字筛选）。
   */
  function filterSkillChars(characters, opts) {
    const o = opts || {};
    const q = String(o.query || "").trim();
    const group = o.group || "recruited";
    const strengthTier = o.strengthTier || "全部";

    return (characters || []).filter(ch => {
      if (group === "recruited" && !ch.recruited) return false;
      if (GROUP_TO_ROUTE[group]) {
        if (!isRecruitableOnRoute(ch, GROUP_TO_ROUTE[group])) return false;
      }
      if (strengthTier !== "全部" && ch.strengthTier !== strengthTier) return false;
      if (q) {
        const matNames = [];
        for (const list of Object.values(ch.matrix || {})) {
          for (const it of list || []) matNames.push(it.name);
        }
        const eqNames = (ch.joinEquipment || []).map(e => `${e.item || ""} ${e.levelText || ""}`);
        const recTexts = [];
        if (q.length >= 2) {
          if (ch.recruitRoutes) {
            for (const info of Object.values(ch.recruitRoutes)) {
              if (info) {
                recTexts.push(`${info.difficulty || ""} ${info.condition || ""} ${info.chapter || ""} ${info.joining || ""}`);
              }
            }
          }
          if (ch.recruitNote) recTexts.push(ch.recruitNote);
          for (const st of (ch.specialStages || [])) {
            recTexts.push(`${st.chapter || ""} ${st.condition || ""} ${st.joining || ""}`);
          }
          for (const rq of (ch.recruitQuests || [])) {
            if (!rq) continue;
            recTexts.push(`${rq.title || ""} ${rq.kind || ""} ${rq.battleLabel || ""} ${rq.acceptAt || ""} ${rq.objective || ""} ${rq.deadline || ""} ${rq.unlocks || ""} ${rq.note || ""}`);
            for (const d of (rq.destinations || [])) {
              recTexts.push(`${d.place || ""} ${d.detail || ""} ${(d.routes || []).join(" ")}`);
            }
          }
        }
        const hay = [
          ch.name,
          ch.enName,
          ch.faction,
          ch.startClass,
          ch.strengthTier,
          ch.pserTier,
          ch.redditTier ? `Reddit ${ch.redditTier}` : "",
          ch.role,
          ch.personalSkill ? `${ch.personalSkill.name} ${ch.personalSkill.text}` : "",
          ...(ch.lvSkills || []).map(x => x.name),
          ...(ch.bloodMarks || []).map(x => x.name),
          ...matNames,
          ...eqNames,
          ...recTexts,
        ].join(" ");
        if (!matchQ(hay, q)) return false;
      }
      return true;
    });
  }

  /**
   * 汇总单名角色的招募相关任务（委托/外传/隐藏支线/剧情战），供列表紧凑徽章与详情标题使用（纯逻辑，零 DOM）。
   */
  function summarizeCharRecruitQuests(quests) {
    const list = Array.isArray(quests) ? quests.filter(Boolean) : [];
    const count = list.length;
    if (!count) {
      return {
        count: 0,
        hasQuests: false,
        battleCount: 0,
        noBattleCount: 0,
        variesCount: 0,
        badgeText: "",
        tone: "none",
      };
    }
    let battleCount = 0;
    let noBattleCount = 0;
    let variesCount = 0;
    const kinds = new Set();
    for (const q of list) {
      if (q.kind) kinds.add(q.kind);
      if (q.needBattle === true) battleCount += 1;
      else if (q.needBattle === false) noBattleCount += 1;
      else variesCount += 1;
    }
    let battleSummary = "";
    let tone = "peace";
    if (battleCount === count) {
      battleSummary = count > 1 ? `⚔️全需战(${battleCount})` : "⚔️需战斗";
      tone = "battle";
    } else if (noBattleCount === count) {
      battleSummary = "🔍免战";
      tone = "peace";
    } else {
      battleSummary = "🔍/⚔️按线而异";
      tone = "mixed";
    }
    let kindPrefix = "";
    if (count > 1 && kinds.has("招募任务")) {
      kindPrefix = `${count}步任务`;
    } else if (kinds.size === 1) {
      const onlyKind = [...kinds][0];
      kindPrefix = onlyKind === "外传" ? "外传" : onlyKind === "招募任务" ? "招募任务" : onlyKind;
    } else {
      kindPrefix = `${count}步条件`;
    }
    const firstTitle = list[0] && list[0].title ? String(list[0].title) : "";
    const shortTitle = kinds.size === 1 && kinds.has("外传") && firstTitle.includes("外传")
      ? firstTitle.split("·")[0].trim()
      : kindPrefix;
    return {
      count,
      hasQuests: true,
      battleCount,
      noBattleCount,
      variesCount,
      badgeText: `${shortTitle} · ${battleSummary}`,
      tone,
    };
  }

  /**
   * 汇总筛选后技能的评级分布、获取范围与生效兵种统计。
   */
  function summarizeSkills(skills) {
    const byRating = { S: 0, A: 0, B: 0, C: 0 };
    const byScope = { unique: 0, rare: 0, common_learn: 0, common_rank: 0, common_class: 0 };
    const byUnitType = Object.fromEntries(UNIT_TYPE_ORDER.map(u => [u, 0]));
    for (const sk of skills || []) {
      if (byRating[sk.rating] != null) byRating[sk.rating] += 1;
      if (byScope[sk.scope] != null) byScope[sk.scope] += 1;
      const uts = Array.isArray(sk.unitTypes) ? sk.unitTypes : [];
      if (!uts.length) {
        byUnitType["无限制"] += 1;
      } else {
        for (const u of uts) {
          if (byUnitType[u] != null) byUnitType[u] += 1;
        }
      }
    }
    return { total: (skills || []).length, byRating, byScope, byUnitType };
  }

  const RANK_ORDER = {
    E: 0, "E+": 1, D: 2, "D+": 3, C: 4, "C+": 5,
    B: 6, "B+": 7, A: 8, "A+": 9, S: 10, "S+": 11,
  };

  /**
   * 按习得条件（如「重装术 D」「重装术 C」「重装术 B」「Lv20」「个人特技」）归类整理角色列表；
   * 组间按熟练度由低到高（E→S+）或等级由低到高排序，组内我方已招角色优先。
   */
  function groupCharSourcesByCondition(charSources) {
    const groups = new Map();
    for (const cs of charSources || []) {
      const cond =
        (cs.how && String(cs.how).trim()) ||
        (cs.discipline && cs.rank ? `${cs.discipline} ${cs.rank}` : "") ||
        (cs.lv ? `Lv${cs.lv}` : "习得");
      if (!groups.has(cond)) {
        const rkIdx = cs.rank && RANK_ORDER[cs.rank] != null ? RANK_ORDER[cs.rank] : 99;
        const lvVal = typeof cs.lv === "number" ? cs.lv : 999;
        groups.set(cond, {
          condition: cond,
          discipline: cs.discipline || "",
          rank: cs.rank || "",
          rankOrder: rkIdx,
          lvOrder: lvVal,
          chars: [],
        });
      }
      const g = groups.get(cond);
      if (!g.chars.some(x => x.char === cs.char)) {
        g.chars.push(cs);
      }
    }
    const list = [...groups.values()];
    for (const g of list) {
      g.chars.sort((a, b) => (a.recruited ? 0 : 1) - (b.recruited ? 0 : 1));
    }
    list.sort((a, b) =>
      a.rankOrder - b.rankOrder ||
      a.lvOrder - b.lvOrder ||
      a.condition.localeCompare(b.condition, "zh-CN")
    );
    return list;
  }

  const STRENGTH_TIERS = ["SS", "S", "A", "B", "C", "D"];
  const RANK_BUCKETS = ["D", "C", "B", "A", "S", "S+"];
  const RANK_SCORE = { E: 1, "E+": 2, D: 3, "D+": 4, C: 5, "C+": 6, B: 7, "B+": 8, A: 9, "A+": 10, S: 11, "S+": 12 };

  function countCharsByStrength(chars) {
    const counts = { total: 0 };
    for (const t of STRENGTH_TIERS) counts[t] = 0;
    for (const c of (chars || [])) {
      counts.total += 1;
      const t = c && c.strengthTier;
      if (t && Object.prototype.hasOwnProperty.call(counts, t)) counts[t] += 1;
    }
    return counts;
  }

  function bucketSkillRank(rank) {
    const r = String(rank || "").trim().toUpperCase();
    if (r === "S+" || r.startsWith("LV")) return "S+";
    if (r === "S") return "S";
    if (r.startsWith("A")) return "A";
    if (r.startsWith("B")) return "B";
    if (r.startsWith("C")) return "C";
    return "D";
  }

  function isRankUnlocked(curRank, reqRank) {
    const c = RANK_SCORE[String(curRank || "").trim().toUpperCase()] || 0;
    const r = RANK_SCORE[String(reqRank || "").trim().toUpperCase()] || 0;
    if (!c || !r) return false;
    return c >= r;
  }

  const SKILL_TIER_SUB = { S: "必练核心", A: "强力实用", B: "常规可用", C: "偏弱/备选" };

  function formatSkillParams(p) {
    if (!p || typeof p !== "object") return "";
    const parts = [];
    if (p.mt) parts.push(`威力 ${p.mt}`);
    if (p.hit) parts.push(`命中 ${p.hit}`);
    if (p.crit) parts.push(`必杀 ${p.crit}`);
    if (p.avo) parts.push(`回避 ${p.avo}`);
    if (p.rng) parts.push(`射程 ${p.rng}`);
    if (p.uses) parts.push(`次数 ${p.uses}`);
    if (p.cost) parts.push(`消耗 ${p.cost}`);
    return parts.join(" · ");
  }

  function formatUnitTypeLabel(u) {
    return u === "仅限本职业" ? "限 本职业" : `限 ${u}`;
  }

  function isDisplayableDiscipline(d) {
    return Boolean(d && d !== "职业" && d !== "角色");
  }

  function isUniversalRankItem(it) {
    return Boolean(it && (it.universal || it.scope === "common_rank"));
  }

  function filterCharMatrix(matrix, disciplines, opts) {
    const o = opts || {};
    const hideUniversal = !!o.hideUniversal;
    const mat = matrix && typeof matrix === "object" ? matrix : {};
    const discs = Array.isArray(disciplines) && disciplines.length ? disciplines : Object.keys(mat);
    const filteredMatrix = {};
    const activeDiscs = [];
    let universalCount = 0;
    let uniqueCount = 0;

    for (const d of discs) {
      const list = Array.isArray(mat[d]) ? mat[d] : [];
      if (!list.length) continue;
      const kept = [];
      for (const it of list) {
        if (isUniversalRankItem(it)) {
          universalCount += 1;
          if (!hideUniversal) kept.push(it);
        } else {
          uniqueCount += 1;
          kept.push(it);
        }
      }
      if (kept.length) {
        filteredMatrix[d] = kept;
        activeDiscs.push(d);
      }
    }
    return { activeDiscs, filteredMatrix, universalCount, uniqueCount };
  }

  function getCharHighlightSkills(matrix, disciplines) {
    const mat = matrix && typeof matrix === "object" ? matrix : {};
    const discs = Array.isArray(disciplines) && disciplines.length ? disciplines : Object.keys(mat);
    const out = [];
    for (const d of discs) {
      for (const it of (mat[d] || [])) {
        if (isUniversalRankItem(it)) continue;
        if (it.rating === "S" || it.rating === "A" || it.scope === "unique") {
          out.push({ ...it, disc: d });
        }
      }
    }
    out.sort((a, b) => {
      const ra = a.rating === "S" ? 0 : a.rating === "A" ? 1 : 2;
      const rb = b.rating === "S" ? 0 : b.rating === "A" ? 1 : 2;
      return ra - rb || (a.scope === "unique" ? -1 : 1);
    });
    return out;
  }

  return {
    UNIT_TYPE_ORDER,
    STRENGTH_TIERS,
    RANK_BUCKETS,
    SKILL_TIER_SUB,
    GROWTH_KEYS,
    GROWTH_LABELS,
    RECRUIT_ROUTES,
    RECRUIT_ROUTE_SHORT,
    GROUP_TO_ROUTE,
    isRecruitableOnRoute,
    formatGrowthEntries,
    formatRouteRecruitShort,
    filterSkills,
    filterSkillChars,
    summarizeCharRecruitQuests,
    summarizeSkills,
    groupCharSourcesByCondition,
    countCharsByStrength,
    bucketSkillRank,
    isRankUnlocked,
    formatSkillParams,
    formatUnitTypeLabel,
    isDisplayableDiscipline,
    isUniversalRankItem,
    filterCharMatrix,
    getCharHighlightSkills,
  };
});
