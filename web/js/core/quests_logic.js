/**
 * 全支线任务纯计算核心（零 DOM 依赖，UMD 导出，Node.js 可直接单元测试）。
 */
(function (root, factory) {
  const pl = (typeof module === "object" && module.exports) ? require("./pinyin_logic.js") : (root.FE && root.FE.pinyinLogic);
  if (typeof module === "object" && module.exports) {
    module.exports = factory(pl);
  } else {
    root.FE = root.FE || {};
    root.FE.questsLogic = factory(pl);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (PL) {
  "use strict";
  const matchQ = (hay, q) => (!q ? true : (PL ? PL.matchesQuery(hay, q) : String(hay || "").toLowerCase().includes(String(q).trim().toLowerCase())));

  const QUEST_GROUPS = [
    {
      key: "urgent_919",
      title: "🚨 第 9 章末（9/19）即将过期（Ch6～8 遗留）",
      subtitle: "若之前未清，务必在本章 9/19 前收尾，过期作废",
      tone: "danger",
    },
    {
      key: "urgent_1004",
      title: "⏰ 第 10 章末（10/4）截止（Ch8～9 开放 · 含必做亡妹的饰品）",
      subtitle: "强烈建议在第 9 章 8 月南线 / 东北线顺路一并清完",
      tone: "warn",
    },
    {
      key: "ch9_later",
      title: "🎁 第 9 章新开 · 留至第 11 章（11/3）",
      subtitle: "背包已有拉朗×1 时，神明吃的东西可在帝都 0 回合秒交领 6,000G",
      tone: "ok",
    },
    {
      key: "future_p1",
      title: "📅 第 10～12 章陆续开启的后续普通支线",
      subtitle: "推进至对应章节后在帝都接取，多数可跨章保留至 11/27",
      tone: "info",
    },
    {
      key: "challenge",
      title: "⚔ 迪托利希专属「凶战士挑战书」（全 9 张 · 均留至 11/27）",
      subtitle: "帝都悬赏屋按名声逐级接取，不卡当章回合，解锁 9 个专属秘传战技",
      tone: "info",
    },
    {
      key: "recruit",
      title: "🤝 角色招募专属「XX的要求」（全 10 个 · 均留至 11/27）",
      subtitle: "达名声与支援后在帝都按 ZR 找本人接取，全部留至第 12 章末",
      tone: "ok",
    },
    {
      key: "early",
      title: "🏛 前期（Ch2～7）设施引导 / 早期普通 / 专属 / DLC 支线",
      subtitle: "设施引导与 DLC 均留至 11/27；早期已过期支线可通过方尖塔回溯补做",
      tone: "muted",
    },
    {
      key: "part3",
      title: "🌟 第 3 部「救世篇」全 15 个支线（全部留至第 6 区分）",
      subtitle: "六大神殿委托与神将级上级职业解锁密切相关，均不卡当区分",
      tone: "info",
    },
  ];

  const QUEST_SCOPES = [
    { key: "active", label: "📌 当前第9章优先" },
    { key: "all_p1", label: "📋 迪线1线全览" },
    { key: "challenge", label: "⚔ 9张挑战书" },
    { key: "recruit", label: "🤝 10个招募支线" },
    { key: "part3", label: "🌟 第3部救世篇" },
    { key: "all", label: "🌐 1线+救世全部" },
  ];

  function isFirstRouteVisible(q) {
    return Boolean(q) && Number(q.cycle || 0) === 0;
  }

  function isQuestDone(q, doneMap) {
    if (!q || !q.id) return false;
    const dm = doneMap || {};
    if (Object.prototype.hasOwnProperty.call(dm, q.id)) {
      return Boolean(dm[q.id]);
    }
    return Boolean(q.done || q.alreadyRecruited);
  }

  function matchesScope(q, scope) {
    const sc = scope || "active";
    // 第 2/3 线才出现的追加支线（cycle > 0）严禁出现在第 1 线任何常规视图与搜索中
    if (sc === "cycle23") return q.part === 1 && Number(q.cycle || 0) > 0;
    if (!isFirstRouteVisible(q)) return false;
    if (sc === "all") return true;
    if (sc === "part3") return q.part === 3 || q.group === "part3";
    if (sc === "challenge") return q.group === "challenge";
    if (sc === "recruit") return q.group === "recruit";
    if (sc === "all_p1") return q.part === 1;
    if (sc === "active") {
      if (q.group === "urgent_919" || q.group === "urgent_1004" || q.group === "ch9_later") return true;
      if (q.group === "challenge" && q.renownMet !== false) return true;
      if (q.group === "recruit" && q.renownMet !== false) return true;
      return false;
    }
    return true;
  }

  function filterSidequests(quests, opts, doneMap) {
    const list = Array.isArray(quests) ? quests : [];
    const o = opts || {};
    const scope = o.scope || "active";
    const filter = o.filter || "all";
    const status = o.status || "all";
    const qStr = String(o.query || "").trim();

    return list.filter(item => {
      if (!matchesScope(item, scope)) return false;

      const done = isQuestDone(item, doneMap);
      if (status === "todo" && done) return false;
      if (status === "done" && !done) return false;

      if (filter === "urgent" && item.group !== "urgent_919" && item.group !== "urgent_1004") return false;
      if (filter === "same_chapter" && !item.sameChapterOnly) return false;
      if (filter === "cross_chapter" && item.sameChapterOnly) return false;
      if (filter === "zero_turn" && Number(item.turnsMin || 0) > 0 && !item.readyInBag) return false;
      if (filter === "ready_bag" && !item.readyInBag) return false;

      if (qStr) {
        const hay = [
          item.name,
          item.category,
          item.npc,
          item.acceptAt,
          item.dest,
          item.cond,
          item.deadline,
          item.via,
          item.note,
          item.mutex,
          ...(item.rewards || []),
          ...(item.prereqs || []),
        ]
          .filter(Boolean)
          .join(" ");
        if (!matchQ(hay, qStr)) return false;
      }
      return true;
    });
  }

  function groupSidequests(quests) {
    const byKey = {};
    for (const q of Array.isArray(quests) ? quests : []) {
      const k = q.group || "early";
      if (!byKey[k]) byKey[k] = [];
      byKey[k].push(q);
    }
    const out = [];
    for (const meta of QUEST_GROUPS) {
      if (byKey[meta.key] && byKey[meta.key].length) {
        out.push({ ...meta, items: byKey[meta.key] });
      }
    }
    return out;
  }

  function summarizeSidequests(quests, doneMap) {
    const list = Array.isArray(quests) ? quests : [];
    const visible = list.filter(isFirstRouteVisible);
    const hiddenCycle23Count = list.length - visible.length;
    let doneCount = 0;
    let urgent919Total = 0;
    let urgent919Todo = 0;
    let urgent1004Total = 0;
    let urgent1004Todo = 0;
    let readyInBagTodo = 0;
    let p1Total = 0;
    let crossChapterP1 = 0;
    let sameChapterP1 = 0;

    for (const q of visible) {
      const done = isQuestDone(q, doneMap);
      if (done) doneCount++;
      if (q.part === 1 && q.category !== "DLC") {
        p1Total++;
        if (q.sameChapterOnly) sameChapterP1++;
        else crossChapterP1++;
      }
      if (q.group === "urgent_919") {
        urgent919Total++;
        if (!done) urgent919Todo++;
      }
      if (q.group === "urgent_1004") {
        urgent1004Total++;
        if (!done) urgent1004Todo++;
      }
      if (q.readyInBag && !done) readyInBagTodo++;
    }

    return {
      total: visible.length,
      hiddenCycle23Count,
      doneCount,
      todoCount: visible.length - doneCount,
      urgent919Total,
      urgent919Todo,
      urgent1004Total,
      urgent1004Todo,
      readyInBagTodo,
      p1Total,
      crossChapterP1,
      sameChapterP1,
    };
  }

  function formatQuestSpan(q) {
    if (!q) return "—";
    if (q.part === 3) {
      return `救世第 ${q.startChapter || 2}→${q.endChapter || 6} 区分`;
    }
    const sc = Number(q.startChapter || 0);
    const ec = Number(q.endChapter || 12);
    const chSpan = sc > 0 ? `Ch${sc}→Ch${ec}` : `随时→Ch${ec}`;
    const dl = q.deadline ? ` · 止 ${q.deadline}` : "";
    return chSpan + dl;
  }

  function countByScope(quests) {
    const out = {};
    for (const s of QUEST_SCOPES) {
      out[s.key] = (Array.isArray(quests) ? quests : []).filter(q => matchesScope(q, s.key)).length;
    }
    return out;
  }

  return {
    QUEST_GROUPS,
    QUEST_SCOPES,
    isFirstRouteVisible,
    isQuestDone,
    matchesScope,
    filterSidequests,
    groupSidequests,
    summarizeSidequests,
    formatQuestSpan,
    countByScope,
  };
});
