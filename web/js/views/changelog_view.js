/* 全站版本更新日志（#changelog）与本机离线更新记录视图 */
(function (root) {
  const U = root.FE.utils;
  const CL = root.FE.changelogLogic;

  function fmtLocalTime(isoStr) {
    if (!isoStr) return "";
    try {
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return String(isoStr);
      const pad = n => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch (_) {
      return String(isoStr);
    }
  }

  function renderChangelogView(changelogData, state, ctx) {
    const c = ctx || {};
    const manifest = c.manifest || {};
    const offlineState = c.offlineState || {};
    const updateHistory = Array.isArray(c.updateHistory) ? c.updateHistory : [];
    const lastNotice = c.lastNotice || null;

    const rawEntries = (changelogData && Array.isArray(changelogData.entries) && changelogData.entries.length)
      ? changelogData.entries
      : (Array.isArray(manifest.recentChangelog) ? manifest.recentChangelog : []);

    const vs = CL.resolveVersionDisplayState
      ? CL.resolveVersionDisplayState({
          manifestVersion: manifest.version || "",
          changelogVersion: (changelogData && changelogData.currentVersion) || "",
          swVersion: offlineState.version || "",
          swScriptVersion: offlineState.swScriptVersion || "",
          waitingVersion: offlineState.waitingVersion || "",
          hasUpdate: Boolean(offlineState.hasUpdate),
        })
      : null;
    const curVer = (vs && vs.currentShort) || manifest.version || (changelogData && changelogData.currentVersion) || "local";
    const curCommit = (changelogData && changelogData.currentCommit) || manifest.commit || "";
    const swVer = (vs && vs.buildDisplay) || offlineState.version || "";
    const builtAt = (vs && vs.isRunningOlderThanRemote && offlineState.builtAt)
      ? offlineState.builtAt
      : ((changelogData && changelogData.builtAt) || manifest.builtAt || offlineState.builtAt || "");
    const shotKey = (changelogData && changelogData.shotKey) || manifest.shotKey || "";
    const renown = changelogData && changelogData.renown != null ? changelogData.renown : null;
    const latestTitle = (changelogData && changelogData.latestTitle) || manifest.latestTitle || (rawEntries[0] && rawEntries[0].title) || "";

    const curCat = (state && state.changelogCategory) || "全部";
    const curQ = (state && state.changelogQuery) || "";
    const categories = CL.summarizeChangelogCategories(rawEntries);
    const filtered = CL.filterChangelogEntries(rawEntries, { category: curCat, query: curQ });

    const verLabel = (vs && vs.currentLabel) || CL.formatVersionLabel(curVer);
    const hasPendingUpdate = Boolean(offlineState.hasUpdate);
    const refreshing = Boolean(offlineState.refreshing);
    const canRefresh = offlineState.supported !== false && offlineState.online !== false && !refreshing;
    const lastSync = offlineState.lastSync || null;
    const OL = root.FE && root.FE.offlineLogic;
    const modEntries = Object.entries((manifest && manifest.modules) || {});
    const updatedModIds = new Set(
      ((lastSync && lastSync.updatedDataModules) || []).map(m => m && m.id).filter(Boolean)
    );
    const modChipsHtml = modEntries.length
      ? `<div class="chg-mod-strip" id="sec-chg-modules">
          <div class="chg-mod-hd">
            <b>📦 模块离线数据指纹（单文件增量更新）</b>
            ${lastSync && lastSync.summaryText ? `<span class="hint">${U.esc(lastSync.summaryText)}</span>` : ""}
          </div>
          <div class="chg-mod-chips">${modEntries.map(([modId, mInfo]) => {
            const lbl = (mInfo && mInfo.label) || (OL && OL.DATA_MODULE_LABELS && OL.DATA_MODULE_LABELS[modId]) || modId;
            const h = (mInfo && mInfo.hash) || "—";
            const sz = mInfo && mInfo.bytes != null && OL ? OL.formatBytes(mInfo.bytes) : "";
            const isUpd = updatedModIds.has(modId);
            return `<span class="chg-mod-chip${isUpd ? " is-updated" : ""}" data-chg-mod="${U.esc(modId)}"><b>${U.esc(lbl)}</b> <code>${U.esc(h)}</code>${sz ? ` <small>${U.esc(sz)}</small>` : ""}${isUpd ? ` <em class="tag ok">本次更新</em>` : ""}</span>`;
          }).join("")}</div>
        </div>`
      : "";

    const KIND_LABELS = {
      replan: { text: "路线调整", cls: "acc" },
      adv_plan: { text: "Lv35→45 上级", cls: "acc" },
      role_rec: { text: "养成建议", cls: "ok" },
      new_char: { text: "新入队", cls: "ok" },
      snapshot: { text: "实机推进", cls: "" },
    };

    const renderPlanChangeRow = (pc, showVer) => {
      const kInfo = KIND_LABELS[pc.kind] || { text: "变更", cls: "" };
      const verChip = showVer && pc.version ? `<code class="chg-ver-code">${U.esc(CL.formatVersionLabel(pc.version))}</code> ` : "";
      const charHtml = pc.char
        ? `<a href="${U.esc(pc.targetHash || "#plan")}" class="chg-plan-char">${U.esc(pc.char)}</a>`
        : "";
      return `<li>${verChip}<span class="chg-plan-kind ${kInfo.cls}">${U.esc(kInfo.text)}</span>${charHtml ? ` ${charHtml}：` : " "}<b>${U.esc(pc.summary || "")}</b>${pc.detail ? ` <span class="chg-plan-det">（${U.esc(pc.detail)}）</span>` : ""}</li>`;
    };

    const renderPlanChangesBlock = (planChanges, ruleChanges, opts) => {
      const pcs = Array.isArray(planChanges) ? planChanges : [];
      const rcs = Array.isArray(ruleChanges) ? ruleChanges : [];
      if (!pcs.length && !rcs.length) return "";
      const showVer = Boolean(opts && opts.showVer);
      const primary = pcs.filter(p => p && p.kind !== "snapshot");
      const snaps = pcs.filter(p => p && p.kind === "snapshot");
      const ruleHtml = rcs.length
        ? `<div class="chg-rule-strip">${rcs.map(r => `<span class="chg-rule-pill">⚙️ ${U.esc(r)}</span>`).join("")}</div>`
        : "";
      const showSnapsInline = snaps.length > 0 && snaps.length <= 2 && primary.length === 0;
      const inlineList = showSnapsInline ? snaps : primary;
      const listHtml = inlineList.length
        ? `<ul class="chg-plan-list">${inlineList.map(p => renderPlanChangeRow(p, showVer)).join("")}</ul>`
        : "";
      const snapFoldHtml = (!showSnapsInline && snaps.length > 0)
        ? `<details class="more chg-snap-fold"><summary>📸 实机快照推进（${snaps.length} 人：${U.esc(snaps.slice(0, 6).map(s => s.char).join("、"))}${snaps.length > 6 ? "…" : ""}）</summary><ul class="chg-plan-list">${snaps.map(p => renderPlanChangeRow(p, showVer)).join("")}</ul></details>`
        : "";
      return `<div class="chg-plan-box" data-chg-plan-box="1">
        <div class="chg-plan-hd">📊 <b>规划与建议变化（${pcs.length || rcs.length} 项）</b></div>
        ${ruleHtml}
        ${listHtml}
        ${snapFoldHtml}
      </div>`;
    };

    const recentPlanChanges = lastNotice && lastNotice.diff && CL.collectDiffPlanChanges
      ? (CL.collectDiffPlanChanges(lastNotice.diff.entries, 12).items || [])
      : [];
    const recentRuleChanges = lastNotice && lastNotice.diff && Array.isArray(lastNotice.diff.entries)
      ? [...new Set(lastNotice.diff.entries.flatMap(e => Array.isArray(e.ruleChanges) ? e.ruleChanges : []))]
      : [];

    const lastDiffHtml = lastNotice && lastNotice.diff
      ? `<section class="card chg-recent-card" id="sec-chg-recent" data-chg-recent="1">
          <div class="ch"><div class="ct">
            <h3>✨ 最近一次更新变化</h3>
            ${lastNotice.at ? `<span class="hint">${U.esc(fmtLocalTime(lastNotice.at))} · ${U.esc(lastNotice.triggerLabel || "离线更新")}</span>` : ""}
          </div></div>
          <div class="sec">
            <p class="txt"><b>${U.esc(CL.formatUpdateHeadline(lastNotice.diff, manifest))}</b></p>
            ${(lastNotice.cacheSync && lastNotice.cacheSync.summaryText) ? `<p class="hint" style="margin:4px 0 0">📦 ${U.esc(lastNotice.cacheSync.summaryText)}</p>` : ""}
            ${renderPlanChangesBlock(recentPlanChanges, recentRuleChanges, { showVer: (lastNotice.diff.entries || []).length > 1 })}
            ${(lastNotice.diff.entries || []).length ? `<ul class="chg-diff-list">${lastNotice.diff.entries.map(e => `<li><code class="chg-ver-code">${U.esc(CL.formatVersionLabel(e.version))}</code>${e.commit ? ` <code class="chg-commit-code">#${U.esc(e.commit)}</code>` : ""} <span class="hint">${U.esc(e.date || "")}</span> <span class="cat-pill">${U.esc(e.category || "更新")}</span> ${U.esc(e.title || "")}</li>`).join("")}</ul>` : ""}
          </div>
        </section>`
      : "";

    const historyRows = updateHistory.length
      ? `<div class="scroll"><table class="chg-hist-tbl">
          <thead><tr><th>更新时间</th><th>触发方式</th><th>版本变化</th><th>状态与说明</th></tr></thead>
          <tbody>${updateHistory.map(h => {
            const fromLbl = h.fromShort || h.fromRaw ? CL.formatVersionLabel(h.fromShort || h.fromRaw) : "首次缓存";
            const toLbl = CL.formatVersionLabel(h.toShort || h.toRaw);
            const verCol = h.status === "updated"
              ? `<code>${U.esc(fromLbl)}</code> → <code class="chg-ver-new">${U.esc(toLbl)}</code>${h.count > 0 ? ` <span class="tag ok">+${h.count} 版</span>` : ""}`
              : (h.status === "content_refreshed"
                ? `<code>${U.esc(h.fromRaw)}</code> → <code class="chg-ver-new">${U.esc(h.toRaw)}</code>`
                : `<code>${U.esc(toLbl)}</code> <span class="hint">（已是最新）</span>`);
            return `<tr>
              <td class="n" style="white-space:nowrap">${U.esc(fmtLocalTime(h.at))}</td>
              <td>${U.esc(h.triggerLabel || "离线更新")}</td>
              <td>${verCol}</td>
              <td class="note">${U.esc(h.latestTitle || "离线缓存校验完成")}</td>
            </tr>`;
          }).join("")}</tbody>
        </table></div>`
      : `<p class="hint">本机尚未记录过版本切换。点击「立即更新离线缓存」或「立即切换新版」后会自动记录版本与缓存变化。</p>`;

    const catBtns = [
      `<button type="button" class="pill${curCat === "全部" ? " on" : ""}" data-chg-cat="全部">全部（${rawEntries.length}）</button>`,
      ...categories.map(ct => `<button type="button" class="pill${curCat === ct.name ? " on" : ""}" data-chg-cat="${U.esc(ct.name)}">${U.esc(ct.name)}（${ct.count}）</button>`),
    ].join("");

    const entryCards = filtered.length
      ? filtered.map((e, idx) => {
          const isCur = CL.normalizeVersionId(e.version) === CL.normalizeVersionId(curVer);
          const decs = Array.isArray(e.decisions) ? e.decisions : [];
          const decHtml = decs.length
            ? `<details class="more chg-dec-fold"><summary>关联规划决策（${decs.length} 条）</summary><ul>${decs.map(d => `<li><b>${U.esc(d.scope || "全站")}</b>：${U.esc(d.rule || "")}</li>`).join("")}</ul></details>`
            : "";
          const planHtml = renderPlanChangesBlock(e.planChanges, e.ruleChanges);
          const tagHtml = (e.tags || []).map(t => `<span class="chg-tag">${U.esc(t)}</span>`).join("");
          return `<article class="chg-item${isCur ? " is-current" : ""}" data-chg-ver="${U.esc(e.version)}">
            <div class="chg-item-hd">
              <code class="chg-ver-code${isCur ? " is-cur" : ""}">${U.esc(CL.formatVersionLabel(e.version))}</code>
              ${e.commit ? `<code class="chg-commit-code" title="Git 提交哈希">#${U.esc(e.commit)}</code>` : ""}
              ${isCur ? `<span class="tag ok">当前版本</span>` : (idx === 0 && !curQ && curCat === "全部" ? `<span class="tag">最新</span>` : "")}
              <span class="cat-pill">${U.esc(e.category || "更新")}</span>
              ${tagHtml}
              <span class="chg-date">${U.esc(e.date || "")}</span>
            </div>
            <div class="chg-item-title">${U.esc(e.title || e.rawSubject || "")}</div>
            ${planHtml}
            ${decHtml}
          </article>`;
        }).join("")
      : `<p class="hint">没有匹配「${U.esc(curQ)}」的版本记录。</p>`;

    return `<section class="alerts chg-hero" id="sec-changelog-head">
        <h2>📜 版本更新日志</h2>
        <p class="lede">按 SemVer 2.0.0（MAJOR.MINOR.PATCH）追踪功能更新、数据快照同步与离线缓存变化。</p>
        <div class="chg-meta-grid">
          <div class="chg-meta-box"><span class="hint">当前版本</span><b data-chg-cur-ver="${U.esc(curVer)}">${U.esc(verLabel)}</b><small class="hint">${curCommit ? `#${U.esc(curCommit)}${latestTitle ? " · " + U.esc(latestTitle) : ""}` : U.esc(latestTitle)}</small></div>
          <div class="chg-meta-box"><span class="hint">构建指纹</span><b>${U.esc(swVer || verLabel)}</b><small class="hint">${builtAt ? `构建 ${U.esc(builtAt)}` : "本地预览"}</small></div>
          <div class="chg-meta-box"><span class="hint">当前快照</span><b>${U.esc(shotKey || "—")}</b><small class="hint">${renown != null ? `名声 Lv${renown}` : ""} · 共 ${rawEntries.length} 版</small></div>
        </div>
        ${modChipsHtml}
        <div class="toolbar" style="margin-top:10px">
          ${hasPendingUpdate ? `<button type="button" class="btn pri" data-chg-apply-update>↻ 立即切换新版</button>` : ""}
          <button type="button" class="btn${hasPendingUpdate ? "" : " pri"}" data-chg-refresh${canRefresh ? "" : " disabled"}>${refreshing ? "增量校验中…" : "↻ 立即更新离线缓存"}</button>
          <a href="#next" class="btn ghost">← 返回路线规划</a>
        </div>
        ${offlineState.feedback ? `<p class="offline-panel-fb" style="margin-top:8px">${U.esc(offlineState.feedback)}</p>` : ""}
      </section>
      ${lastDiffHtml}
      <section class="card" id="sec-chg-history">
        <div class="ch"><div class="ct"><h3>🔄 本机离线更新记录</h3><span class="r">${updateHistory.length} 条记录</span></div></div>
        <div class="sec">${historyRows}</div>
      </section>
      <section class="card" id="sec-chg-timeline">
        <div class="ch"><div class="ct"><h3>🗂 全站版本变化时间线</h3><span class="r">显示 ${filtered.length} / ${rawEntries.length} 个版本</span></div></div>
        <div class="sec">
          <div class="toolbar chg-filter-bar">
            <input type="search" id="chgSearch" class="q" data-chg-q value="${U.esc(curQ)}" placeholder="搜索版本号、快照、角色、关键词或拼音/首字母（如 侍道 / sd / 穆 / 吸顶）…">
            ${curQ || curCat !== "全部" ? `<button type="button" class="btn ghost" data-chg-clear>重置筛选</button>` : ""}
          </div>
          <div class="pills" style="margin:8px 0 12px">${catBtns}</div>
          <div class="chg-list">${entryCards}</div>
        </div>
      </section>`;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderChangelogView = renderChangelogView;
})(window);
