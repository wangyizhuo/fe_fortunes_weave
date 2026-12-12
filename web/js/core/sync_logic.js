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
    const d = parsed.data && typeof parsed.data === "object" ? parsed.data : parsed;
    const hasAnyKnownField =
      "prog" in d || "info" in d || "routePicks" in d || "planComments" in d || "exploreVisited" in d || "chapterDone" in d || "stargazeSaved" in d;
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
        stargazeSaved: (d.stargazeSaved && typeof d.stargazeSaved === "object") ? d.stargazeSaved : {},
      },
    };
  }

  /**
   * 生成可直接发给 AI / 同步回仓库的离线改动报告（人类可读 Markdown + 末尾精确 JSON 增量块）。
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

    if (sum.openComments && sum.openComments.length) {
      lines.push(`## 八、待处理批注（${sum.openComments.length} 条）`);
      for (const c of sum.openComments) {
        lines.push(`- [${c.targetLabel || c.section || "页面"}] ${c.text}`);
      }
      lines.push("");
    }

    const compactPayload = buildOfflineBackupPayload(state, m);
    lines.push("## 机器同步 JSON（直接发给 AI 即可自动写回仓库配置）");
    lines.push("```json");
    lines.push(JSON.stringify(compactPayload));
    lines.push("```");
    return lines.join("\n");
  }

  return {
    BACKUP_SCHEMA_VERSION,
    summarizeOfflineChanges,
    buildOfflineBackupPayload,
    parseOfflineBackupPayload,
    formatOfflineSyncMarkdown,
  };
});
