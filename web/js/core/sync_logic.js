/* 离线本地修改汇总、备份导出/导入与 AI 同步报告生成（纯逻辑、零 DOM） */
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
   * 汇总当前浏览器本地的所有离线改动（相对当前站内快照），
   * 包括：已完成步骤、手动改转职、实测考试成功率、角色属性/职业/技能更新、
   * 离线观星反推出的新种子、探索已采点位、路线方案选择与 Plan Mode 批注。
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

    // 离线观星反推出的新种子 / 保存的观星记录
    const stargazeSaved = [];
    const sgMap = (st.stargazeSaved && typeof st.stargazeSaved === "object") ? st.stargazeSaved : {};
    for (const [charName, entry] of Object.entries(sgMap)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.seed == null && !(Array.isArray(entry.observations) && entry.observations.length)) continue;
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

    // 探索地图已采集点位
    const spotLabelMap = new Map();
    if (exploreData && exploreData.routes) {
      for (const rt of Object.values(exploreData.routes)) {
        for (const sp of (rt && rt.spots) || []) {
          if (sp && sp.id) spotLabelMap.set(sp.id, sp.name || sp.id);
        }
      }
    }
    const visitedSpots = Object.keys(st.exploreVisited || {})
      .filter(id => st.exploreVisited[id])
      .map(id => ({ id, name: spotLabelMap.get(id) || id }));

    // 当前章节规划已完成勾选项
    const chapterDoneKeys = Object.keys(st.chapterDone || {}).filter(k => st.chapterDone[k]);

    // 全支线任务完成状态改动（包含勾选已完成或覆盖默认已招募项）
    const questNameMap = new Map();
    const sqList = (exploreData && exploreData.sidequests && exploreData.sidequests.quests) || [];
    for (const q of sqList) {
      if (q && q.id) questNameMap.set(q.id, q.name || q.id);
    }
    const questDoneMap = (st.questDone && typeof st.questDone === "object") ? st.questDone : {};
    const questDoneItems = Object.entries(questDoneMap)
      .filter(([, v]) => typeof v === "boolean")
      .map(([id, done]) => ({ id, name: questNameMap.get(id) || id, done }));
    const questDoneKeys = questDoneItems.map(x => x.id);

    // 未解决 Plan Mode 批注
    const openComments = (Array.isArray(st.planComments) ? st.planComments : []).filter(c => c && !c.resolved);

    const totalCount =
      doneChanges.length +
      classOverrides.length +
      examChances.length +
      charInfoEdits.length +
      stargazeSaved.length +
      routePickChanges.length +
      visitedSpots.length +
      chapterDoneKeys.length +
      questDoneKeys.length +
      openComments.length;

    return {
      totalCount,
      hasChanges: totalCount > 0,
      doneChanges,
      classOverrides,
      examChances,
      charInfoEdits,
      stargazeSaved,
      routePickChanges,
      visitedSpots,
      chapterDoneKeys,
      questDoneKeys,
      questDoneItems,
      openComments,
      knownSlugCount: bySlug.size,
    };
  }

  /**
   * 打包为可跨设备导出/导入的离线备份 JSON 对象。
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
      data: {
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
   * 校验并解析导入的离线备份 JSON（同时兼容裸 route-state2 对象与完整备份包）。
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
    const hasAnyKnownField =
      "prog" in d || "info" in d || "routePicks" in d || "planComments" in d || "exploreVisited" in d || "chapterDone" in d || "questDone" in d || "stargazeSaved" in d;
    if (!hasAnyKnownField) {
      return { ok: false, error: "未识别到有效的离线进度字段（prog / info / stargazeSaved 等）" };
    }
    return {
      ok: true,
      exportedAt: parsed.exportedAt || "",
      shotKey: parsed.shotKey || d.progShotKey || "",
      data: {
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
   * 仅保留相对站内快照真正发生改动的结构化数据字段，绝不倾倒 charSigs、空对象、未改动的默认 routePicks 或已在正文完整写出的批注。
   * 当本次待同步内容仅有批注（无任何结构化进度/转职/观星/探索改动）时返回 null，彻底免去多余 JSON。
   */
  function buildCompactSyncDelta(summary, state, meta) {
    const sum = summary || {};
    const st = state || {};
    const m = meta || {};
    const delta = {};

    const changedProgKeys = new Set();
    for (const x of sum.doneChanges || []) if (x.slug && x.key != null) changedProgKeys.add(`${x.slug}:${x.key}`);
    for (const x of sum.classOverrides || []) if (x.slug && x.key != null) changedProgKeys.add(`${x.slug}:${x.key}`);
    for (const x of sum.examChances || []) if (x.slug && x.key != null) changedProgKeys.add(`${x.slug}:${x.key}`);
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

    if ((sum.chapterDoneKeys || []).length) {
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
    const out = { version: m.version || "local" };
    if (m.shotKey || st.progShotKey) out.shotKey = m.shotKey || st.progShotKey;
    out.delta = delta;
    return out;
  }

  /**
   * 生成可直接发给 AI / 同步回仓库的离线改动报告（人类可读 Markdown；仅在存在结构化进度改动时附极简增量 JSON）。
   */
  function formatOfflineSyncMarkdown(summary, state, meta) {
    const sum = summary || { totalCount: 0, hasChanges: false };
    const m = meta || {};
    const lines = [
      "# 万紫千红 · 离线进度同步包",
      `> 基线版本：\`${m.version || "local"}\` ｜ 快照：\`${m.shotKey || "unknown"}\` ｜ 导出时间：\`${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC\` ｜ 待同步改动：共 **${sum.totalCount}** 项`,
      "",
    ];

    if (!sum.hasChanges) {
      lines.push("当前浏览器本地暂无未同步的离线改动。");
      return lines.join("\n");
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

    if (sum.chapterDoneKeys && sum.chapterDoneKeys.length) {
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
      lines.push("## 增量同步 JSON（仅含实际改动项）");
      lines.push("```json");
      lines.push(JSON.stringify(compactDelta));
      lines.push("```");
    }
    return lines.join("\n").trimEnd();
  }

  return {
    BACKUP_SCHEMA_VERSION,
    summarizeOfflineChanges,
    buildOfflineBackupPayload,
    buildCompactSyncDelta,
    parseOfflineBackupPayload,
    formatOfflineSyncMarkdown,
  };
});
