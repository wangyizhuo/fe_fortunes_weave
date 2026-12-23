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

    const curVer = (changelogData && changelogData.currentVersion) || manifest.version || "local";
    const curCommit = (changelogData && changelogData.currentCommit) || manifest.commit || "";
    const swVer = offlineState.version || "";
    const builtAt = (changelogData && changelogData.builtAt) || manifest.builtAt || "";
    const shotKey = (changelogData && changelogData.shotKey) || manifest.shotKey || "";
    const renown = changelogData && changelogData.renown != null ? changelogData.renown : null;
    const latestTitle = (changelogData && changelogData.latestTitle) || manifest.latestTitle || (rawEntries[0] && rawEntries[0].title) || "";

    const curCat = (state && state.changelogCategory) || "全部";
    const curQ = (state && state.changelogQuery) || "";
    const categories = CL.summarizeChangelogCategories(rawEntries);
    const filtered = CL.filterChangelogEntries(rawEntries, { category: curCat, query: curQ });

    const verLabel = CL.formatVersionLabel(curVer);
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
            <b>📦 各模块离线数据指纹（按单文件 SHA-256 增量更新，未变更本地缓存直接复用）</b>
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

    const lastDiffHtml = lastNotice && lastNotice.diff
      ? `<section class="card chg-recent-card" id="sec-chg-recent" data-chg-recent="1">
          <div class="ch"><div class="ct">
            <h3>✨ 最近一次版本更新变化</h3>
            <span class="sev ok">${U.esc(CL.formatVersionLabel(lastNotice.diff.fromShort || lastNotice.diff.fromRaw || "首次"))} → ${U.esc(CL.formatVersionLabel(lastNotice.diff.toShort || lastNotice.diff.toRaw))}</span>
          </div></div>
          <div class="sec">
            <p class="txt"><b>${U.esc(CL.formatUpdateHeadline(lastNotice.diff, manifest))}</b>${lastNotice.at ? ` <span class="hint">（${U.esc(fmtLocalTime(lastNotice.at))} · ${U.esc(lastNotice.triggerLabel || "离线更新")}）</span>` : ""}</p>
            ${(lastNotice.cacheSync && lastNotice.cacheSync.summaryText) ? `<p class="hint" style="margin:4px 0 0">📦 ${U.esc(lastNotice.cacheSync.summaryText)}</p>` : ""}
            ${(lastNotice.diff.entries || []).length ? `<ul class="chg-diff-list">${lastNotice.diff.entries.map(e => `<li><code class="chg-ver-code">${U.esc(CL.formatVersionLabel(e.version))}</code>${e.commit ? ` <code class="chg-commit-code">#${U.esc(e.commit)}</code>` : ""} <span class="hint">${U.esc(e.date || "")}</span> <span class="cat-pill">${U.esc(e.category || "更新")}</span> ${U.esc(e.title || "")}</li>`).join("")}</ul>` : ""}
          </div>
        </section>`
      : "";

    const historyRows = updateHistory.length
      ? `<div class="scroll"><table class="chg-hist-tbl">
          <thead><tr><th>更新时间</th><th>触发方式</th><th>版本变化</th><th>状态与增量更新说明</th></tr></thead>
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
      : `<p class="hint">本机尚未记录过版本切换历史。之后每次点击右上角「立即更新离线缓存」或「立即切换新版」，都会自动在此记录旧版本 → 新版本与增量缓存明细。</p>`;

    const catBtns = [
      `<button type="button" class="pill${curCat === "全部" ? " on" : ""}" data-chg-cat="全部">全部（${rawEntries.length}）</button>`,
      ...categories.map(ct => `<button type="button" class="pill${curCat === ct.name ? " on" : ""}" data-chg-cat="${U.esc(ct.name)}">${U.esc(ct.name)}（${ct.count}）</button>`),
    ].join("");

    const entryCards = filtered.length
      ? filtered.map((e, idx) => {
          const isCur = CL.normalizeVersionId(e.version) === CL.normalizeVersionId(curVer);
          const decs = Array.isArray(e.decisions) ? e.decisions : [];
          const decHtml = decs.length
            ? `<details class="more chg-dec-fold"><summary>查看关联规划决策明细（${decs.length} 条）</summary><ul>${decs.map(d => `<li><b>${U.esc(d.scope || "全站")}</b>：${U.esc(d.rule || "")}</li>`).join("")}</ul></details>`
            : "";
          const tagHtml = (e.tags || []).map(t => `<span class="chg-tag">${U.esc(t)}</span>`).join("");
          return `<article class="chg-item${isCur ? " is-current" : ""}" data-chg-ver="${U.esc(e.version)}">
            <div class="chg-item-hd">
              <code class="chg-ver-code${isCur ? " is-cur" : ""}">${U.esc(CL.formatVersionLabel(e.version))}</code>
              ${e.commit ? `<code class="chg-commit-code" title="Git 提交哈希">#${U.esc(e.commit)}</code>` : ""}
              ${isCur ? `<span class="tag ok">当前线上版本</span>` : (idx === 0 && !curQ && curCat === "全部" ? `<span class="tag">最新版本</span>` : "")}
              <span class="cat-pill">${U.esc(e.category || "更新")}</span>
              ${tagHtml}
              <span class="chg-date">${U.esc(e.date || "")}</span>
            </div>
            <div class="chg-item-title">${U.esc(e.title || e.rawSubject || "")}</div>
            ${decHtml}
          </article>`;
        }).join("")
      : `<p class="hint">没有匹配「${U.esc(curQ)}」的版本记录。</p>`;

    return `<section class="alerts chg-hero" id="sec-changelog-head">
        <h2>📜 版本更新日志（Changelog）</h2>
        <p class="lede">采用 <b>SemVer 2.0.0（语义化版本 MAJOR.MINOR.PATCH）</b> 记录万紫千红养成规划台的每一次功能新增（minor）、问题修复/快照同步（patch）与离线增量缓存明细。</p>
        <div class="chg-meta-grid">
          <div class="chg-meta-box"><span class="hint">当前版本（SemVer）</span><b data-chg-cur-ver="${U.esc(curVer)}">${U.esc(verLabel)}</b><small class="hint">${curCommit ? `提交 #${U.esc(curCommit)}${latestTitle ? " · " + U.esc(latestTitle) : ""}` : U.esc(latestTitle)}</small></div>
          <div class="chg-meta-box"><span class="hint">构建指纹（SemVer+Build）</span><b>${U.esc(swVer || verLabel)}</b><small class="hint">${builtAt ? `构建于 ${U.esc(builtAt)}` : "本地预览"}</small></div>
          <div class="chg-meta-box"><span class="hint">当前实机快照</span><b>${U.esc(shotKey || "—")}</b><small class="hint">${renown != null ? `名声 Lv${renown}` : ""} · 共收录 ${rawEntries.length} 个版本</small></div>
        </div>
        ${modChipsHtml}
        <div class="toolbar" style="margin-top:10px">
          ${hasPendingUpdate ? `<button type="button" class="btn pri" data-chg-apply-update>↻ 发现新版，立即切换生效</button>` : ""}
          <button type="button" class="btn${hasPendingUpdate ? "" : " pri"}" data-chg-refresh${canRefresh ? "" : " disabled"}>${refreshing ? "正在增量校验离线版本…" : "↻ 增量检查并更新离线版本"}</button>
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
            <input type="search" id="chgSearch" class="q" data-chg-q value="${U.esc(curQ)}" placeholder="搜索版本号、快照、角色、功能关键词（如 侍道 / 穆 / 吸顶）…">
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
