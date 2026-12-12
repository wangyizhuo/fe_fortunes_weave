/* 全站 Plan Mode 批注 UI 控制器（唯一渲染与事件源：顶部工具栏、卡片内联批注、不跳滚动的右下角浮窗、全站划词批注） */
(function (root) {
  const U = root.FE.utils;
  const CL = root.FE.commentsLogic;

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  const ROUTE_VIEWS = ["next", "plan", "past", "l45", "long", "audit", "opts", "mine", "stargaze"];
  const ROUTE_INLINE_PREFIXES = [
    "route:", "char:", "opt:", "summary:", "opts:", "past:", "l45:", "long:", "audit:", "plan:", "rules:history",
  ];

  function isRouteInlineTarget(curView, targetId) {
    if (!targetId || !ROUTE_VIEWS.includes(curView)) return false;
    return ROUTE_INLINE_PREFIXES.some(p => targetId === p || targetId.startsWith(p));
  }

  function getNearestAnchorId(el) {
    let cur = el && el.nodeType === 1 ? el : (el && el.parentElement);
    while (cur && cur !== document.body) {
      if (cur.id) return cur.id;
      cur = cur.parentElement;
    }
    return "view";
  }

  function getElementXPath(el) {
    let cur = el && el.nodeType === 1 ? el : (el && el.parentElement);
    if (!cur) return "";
    const segs = [];
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      if (cur.id) {
        segs.unshift(`//*[@id="${cur.id}"]`);
        return segs.join("/");
      }
      const tag = cur.tagName.toLowerCase();
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx += 1;
        sib = sib.previousElementSibling;
      }
      segs.unshift(`${tag}[${idx}]`);
      cur = cur.parentElement;
    }
    return "/" + segs.join("/");
  }

  /**
   * 统一的批注按钮（支持紧凑图标模式与带计数角标模式）。
   */
  function renderCommentBtn(state, targetId, label, opts) {
    if (state && state.commentMode === false) return "";
    const o = opts || {};
    const list = (state && state.planComments) || [];
    const openCnt = CL.commentsForTarget(list, targetId, { includeResolved: false }).length;
    const cls = ["cmt-btn", o.compact ? "cmt-btn-compact" : "", openCnt ? "has" : "", o.extraClass || ""]
      .filter(Boolean)
      .join(" ");
    const txt = o.compact
      ? (openCnt ? `💬${openCnt}` : "💬")
      : (openCnt ? `💬 ${openCnt}` : `💬 ${o.text || "批注"}`);
    return `<button type="button" class="${cls}" data-cmt-open="${U.esc(targetId)}" data-cmt-label="${U.esc(label)}" title="对「${U.esc(label)}」添加 Plan Mode 批注">${txt}</button>`;
  }

  function renderCommentItem(c, editingId, showTargetBadge) {
    if (editingId === c.id) {
      return `<div class="cmt-item editing" data-cmt-id="${U.esc(c.id)}">
        ${c.quote ? `<blockquote class="cmt-quote">「${U.esc(c.quote)}」</blockquote>` : ""}
        <textarea class="cmt-input" id="cmtEditInput" data-cmt-edit-text rows="2">${U.esc(c.text)}</textarea>
        <div class="cmt-actions">
          <button type="button" class="btn pri" data-cmt-edit-save="${U.esc(c.id)}">保存修改</button>
          <button type="button" class="btn ghost" data-cmt-edit-cancel>取消</button>
        </div>
      </div>`;
    }
    const locBits = [
      c.viewHash || (c.section ? "#" + c.section : ""),
      c.anchorId ? "#" + c.anchorId : "",
      c.version ? "v" + c.version : "",
    ].filter(Boolean).join(" · ");
    return `<div class="cmt-item${c.resolved ? " resolved" : ""}" data-cmt-id="${U.esc(c.id)}">
      ${showTargetBadge ? `<div class="cmt-dr-top"><span class="cat-pill">${U.esc(c.targetLabel)}</span></div>` : ""}
      ${c.quote ? `<blockquote class="cmt-quote">「${U.esc(c.quote)}」</blockquote>` : ""}
      <div class="cmt-text">${U.esc(c.text)}</div>
      <div class="cmt-meta">
        ${locBits ? `<span class="cmt-loc" title="${U.esc(c.xpath || "")}">${U.esc(locBits)}</span>` : ""}
        <span>${c.at ? U.esc(c.at.slice(5, 16).replace("T", " ")) : ""}</span>
        <button type="button" class="cmt-act" data-cmt-resolve="${U.esc(c.id)}">${c.resolved ? "↺ 重新打开" : "✓ 标为已解决"}</button>
        <button type="button" class="cmt-act" data-cmt-edit="${U.esc(c.id)}">编辑</button>
        <button type="button" class="cmt-act dn" data-cmt-del="${U.esc(c.id)}">删除</button>
      </div>
    </div>`;
  }

  function renderComposerInner(draft, curView, fallbackLabel) {
    const locTxt = (draft.anchorId || draft.xpath)
      ? `<div class="hint cmt-loc-line">定位：${U.esc(draft.viewHash || ("#" + curView))}${draft.anchorId ? ` · #${U.esc(draft.anchorId)}` : ""}${draft.xpath ? ` · ${U.esc(draft.xpath)}` : ""}${draft.version ? ` · v${U.esc(draft.version)}` : ""}</div>`
      : "";
    return `<div class="cmt-comp-head">
      <b>💬 Plan Mode 批注 · ${U.esc(draft.targetLabel || fallbackLabel || "批注")}</b>
      <button type="button" class="cmt-act" data-cmt-cancel>关闭</button>
    </div>
    ${locTxt}
    ${draft.quote ? `<blockquote class="cmt-quote">选中内容：「${U.esc(draft.quote)}」</blockquote>` : ""}
    <textarea class="cmt-input" id="cmtDraftInput" data-cmt-draft-text rows="3" placeholder="写下你的审阅意见、改法或数据问题（Ctrl/Cmd+Enter 保存，Esc 取消）…">${U.esc(draft.text || "")}</textarea>
    <div class="cmt-actions">
      <button type="button" class="btn pri" data-cmt-save>保存批注</button>
      <button type="button" class="btn ghost" data-cmt-cancel>取消</button>
    </div>`;
  }

  /**
   * 路线视图卡片内联批注区（就地展示该卡片已有批注 + 内联输入框）。
   */
  function renderCommentThread(state, targetId, label, curView) {
    const list = CL.commentsForTarget((state && state.planComments) || [], targetId, { includeResolved: true });
    const draft = state && state.commentDraft && state.commentDraft.targetId === targetId ? state.commentDraft : null;
    if (!list.length && !draft) return "";
    const editingId = (state && state.editingCommentId) || null;
    const itemsHtml = list.map(c => renderCommentItem(c, editingId, false)).join("");
    const compHtml = draft
      ? `<div class="cmt-composer" data-cmt-box>${renderComposerInner(draft, curView || (state && state.view) || "mine", label)}</div>`
      : "";
    return `<div class="cmt-thread">${itemsHtml}${compHtml}</div>`;
  }

  /**
   * 页面顶部全站 Plan Mode 工具栏 + 批注抽屉 + 本页已保存批注展示。
   */
  function renderGlobalPlanModeBar(curView, state) {
    const st = state || {};
    const planComments = st.planComments || [];
    const commentMode = st.commentMode !== false;
    const editingId = st.editingCommentId || null;
    const cmtSum = CL.summarizeComments(planComments);
    const isRouteDom = ROUTE_VIEWS.includes(curView);
    const def = CL.defaultCommentTarget(curView, ROUTE_VIEWS);
    const defaultTid = isRouteDom ? "rules:global" : def.targetId;
    const defaultLbl = isRouteDom ? "全局路线规划规则" : def.targetLabel;

    const drawerItems = planComments.length
      ? planComments.map(c => {
          const locBits = [
            c.viewHash || (c.section ? "#" + c.section : ""),
            c.anchorId ? "#" + c.anchorId : "",
            c.xpath || "",
            c.version ? "v" + c.version : "",
          ].filter(Boolean).join(" · ");
          return `<div class="cmt-drawer-row${c.resolved ? " resolved" : ""}">
            <div class="cmt-dr-top">
              <span class="cat-pill">${U.esc(c.targetLabel)}</span>
              <span class="hint">${c.at ? U.esc(c.at.slice(5, 16).replace("T", " ")) : ""}</span>
              <span class="r">
                <button type="button" class="cmt-act" data-cmt-resolve="${U.esc(c.id)}">${c.resolved ? "↺ 重开" : "✓ 已解决"}</button>
                <button type="button" class="cmt-act dn" data-cmt-del="${U.esc(c.id)}">删除</button>
              </span>
            </div>
            ${locBits ? `<div class="hint cmt-loc-line">${U.esc(locBits)}</div>` : ""}
            ${c.quote ? `<blockquote class="cmt-quote">「${U.esc(c.quote)}」</blockquote>` : ""}
            <div class="cmt-text">${U.esc(c.text)}</div>
          </div>`;
        }).join("")
      : `<p class="hint" style="margin:4px 0">还没有批注。在任意页面点击「💬 批注」，或者直接<b>划选任意文字</b>即可像 Plan Mode 一样就地批注。</p>`;

    const pageComments = planComments.filter(c => {
      if (isRouteDom) return c.targetId === "rules:global";
      return c.section === curView || c.targetId === defaultTid;
    });
    const pageThreadHtml = pageComments.length
      ? `<div class="cmt-thread">${pageComments.map(c => renderCommentItem(c, editingId, true)).join("")}</div>`
      : "";

    return `<section class="pm-bar${commentMode ? " on" : ""}" aria-label="Plan Mode 批注工具栏">
      <div class="pm-row">
        <button type="button" class="pill${commentMode ? " on" : ""}" data-pm-toggle>💬 Plan Mode 批注：${commentMode ? "已开启" : "已关闭"}</button>
        <button type="button" class="pill${st.commentDrawerOpen ? " on" : ""}" data-pm-drawer>📋 批注清单（待处理 ${cmtSum.open}${cmtSum.resolved ? ` / 已解决 ${cmtSum.resolved}` : ""}）</button>
        <button type="button" class="btn pri" data-pm-export>复制批注${isRouteDom ? " + 路线选择" : ""}给 AI</button>
        ${commentMode ? `<button type="button" class="btn ghost" data-cmt-open="${U.esc(defaultTid)}" data-cmt-label="${U.esc(defaultLbl)}">+ ${isRouteDom ? "全局批注" : "本页批注"}</button>` : ""}
        ${planComments.length ? `<button type="button" class="btn ghost" data-pm-clear>清空批注</button>` : ""}
      </div>
      ${commentMode ? `<div class="pm-tip">💡 全站 Plan Mode 已开启：点击行内 <b>💬</b> 或<b>划选任意文字</b>即可弹窗批注（不跳滚动位置）；所有批注保存在本地，可一键复制发给 AI。</div>` : ""}
      ${st.copyFeedback ? `<div class="ok" style="font-size:13px;margin-top:6px">${U.esc(st.copyFeedback)}</div>` : ""}
      ${st.commentDrawerOpen ? `<div class="pm-drawer">${drawerItems}</div>` : ""}
      ${pageThreadHtml}
    </section>`;
  }

  /**
   * 固定在视口右下角的浮窗输入器（用于非路线页行级批注、划词批注与全局批注，彻底消除点击行内 💬 跳回页面顶部的 bug）。
   */
  function renderFloatingComposer(curView, state) {
    const draft = state && state.commentDraft;
    if (!draft) return "";
    if (isRouteInlineTarget(curView, draft.targetId || "")) return "";
    const def = CL.defaultCommentTarget(curView, ROUTE_VIEWS);
    return `<div class="cmt-float-composer" data-cmt-box role="dialog" aria-label="Plan Mode 批注编辑框">
      ${renderComposerInner(draft, curView, def.targetLabel)}
    </div>`;
  }

  function bindPlanModeEvents(opts) {
    const { viewEl, store, getVersionMeta, getExportPayload, render } = opts;
    let pendingSelection = null;

    function hideSelPop() {
      const pop = document.getElementById("selCommentBtn");
      if (pop) pop.hidden = true;
      pendingSelection = null;
    }

    // 快捷键：Ctrl/Cmd + Enter 保存，Esc 取消
    viewEl.addEventListener("keydown", e => {
      if (e.target.matches("[data-cmt-draft-text]")) {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          const d = store.state.commentDraft;
          if (d && (e.target.value || "").trim()) {
            const vm = getVersionMeta();
            store.addPlanComment({
              targetId: d.targetId,
              targetLabel: d.targetLabel,
              section: store.state.view,
              viewHash: d.viewHash || vm.viewHash,
              anchorId: d.anchorId || "",
              xpath: d.xpath || "",
              version: d.version || vm.version,
              quote: d.quote || "",
              text: e.target.value,
            });
            store.state.commentDraft = null;
            render();
          }
        } else if (e.key === "Escape") {
          store.state.commentDraft = null;
          render();
        }
      } else if (e.target.matches("[data-cmt-edit-text]")) {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          const cid = store.state.editingCommentId;
          if (cid && (e.target.value || "").trim()) {
            store.updatePlanComment(cid, e.target.value);
            store.state.editingCommentId = null;
            render();
          }
        } else if (e.key === "Escape") {
          store.state.editingCommentId = null;
          render();
        }
      }
    });

    // 工具栏与批注 CRUD 点击处理，返回 true 表示已消费
    function handleClick(e) {
      if (e.target.closest("[data-pm-toggle]")) {
        store.state.commentMode = !store.state.commentMode;
        if (!store.state.commentMode) {
          store.state.commentDraft = null;
          hideSelPop();
        }
        render();
        return true;
      }
      if (e.target.closest("[data-pm-drawer]")) {
        store.state.commentDrawerOpen = !store.state.commentDrawerOpen;
        render();
        return true;
      }
      if (e.target.closest("[data-pm-export]")) {
        const payload = getExportPayload();
        const txt = CL.formatPlanReviewExport({
          comments: store.state.planComments,
          proposals: payload.proposals || [],
          routePicks: store.state.routePicks,
          formatRoutePicksExport: payload.formatRoutePicksExport,
          includeResolved: false,
          meta: getVersionMeta(),
        });
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(() => {
            store.state.copyFeedback = "✓ 已复制全部 Plan Mode 批注（含 div id / XPath / 版本号），可直接粘贴发给我";
            render();
          }).catch(() => {
            store.state.copyFeedback = "已生成批注文本（浏览器限制剪贴板权限，请展开批注清单查看）";
            store.state.commentDrawerOpen = true;
            render();
          });
        } else {
          store.state.copyFeedback = "已生成批注汇总（已展开批注清单）";
          store.state.commentDrawerOpen = true;
          render();
        }
        return true;
      }
      if (e.target.closest("[data-pm-clear]")) {
        store.clearAllPlanComments();
        store.state.commentDraft = null;
        store.state.editingCommentId = null;
        store.state.copyFeedback = "已清空全部本地批注";
        render();
        return true;
      }
      const cmtOpen = e.target.closest("[data-cmt-open]");
      if (cmtOpen) {
        e.preventDefault();
        e.stopPropagation();
        const host = cmtOpen.closest("[data-cmt-target]") || cmtOpen;
        const vm = getVersionMeta();
        store.state.editingCommentId = null;
        store.state.commentDraft = {
          targetId: cmtOpen.dataset.cmtOpen,
          targetLabel: cmtOpen.dataset.cmtLabel || cmtOpen.dataset.cmtOpen,
          section: store.state.view,
          viewHash: vm.viewHash,
          anchorId: getNearestAnchorId(host),
          xpath: getElementXPath(host),
          version: vm.version,
          quote: "",
          text: "",
        };
        render();
        return true;
      }
      if (e.target.closest("[data-cmt-save]")) {
        e.preventDefault();
        const box = e.target.closest("[data-cmt-box]");
        const ta = box && box.querySelector("[data-cmt-draft-text]");
        const txt = ta ? ta.value.trim() : (store.state.commentDraft && store.state.commentDraft.text || "").trim();
        if (store.state.commentDraft && txt) {
          const vm = getVersionMeta();
          store.addPlanComment({
            targetId: store.state.commentDraft.targetId,
            targetLabel: store.state.commentDraft.targetLabel,
            section: store.state.view,
            viewHash: store.state.commentDraft.viewHash || vm.viewHash,
            anchorId: store.state.commentDraft.anchorId || "",
            xpath: store.state.commentDraft.xpath || "",
            version: store.state.commentDraft.version || vm.version,
            quote: store.state.commentDraft.quote || "",
            text: txt,
          });
          store.state.commentDraft = null;
          store.state.copyFeedback = "";
          render();
        }
        return true;
      }
      if (e.target.closest("[data-cmt-cancel]")) {
        e.preventDefault();
        store.state.commentDraft = null;
        render();
        return true;
      }
      const cmtRes = e.target.closest("[data-cmt-resolve]");
      if (cmtRes) {
        e.preventDefault();
        store.toggleResolvePlanComment(cmtRes.dataset.cmtResolve);
        render();
        return true;
      }
      const cmtEdit = e.target.closest("[data-cmt-edit]");
      if (cmtEdit) {
        e.preventDefault();
        store.state.commentDraft = null;
        store.state.editingCommentId = cmtEdit.dataset.cmtEdit;
        render();
        return true;
      }
      const cmtEditSave = e.target.closest("[data-cmt-edit-save]");
      if (cmtEditSave) {
        e.preventDefault();
        const item = cmtEditSave.closest("[data-cmt-id]");
        const ta = item && item.querySelector("[data-cmt-edit-text]");
        if (ta && ta.value.trim()) {
          store.updatePlanComment(cmtEditSave.dataset.cmtEditSave, ta.value);
          store.state.editingCommentId = null;
          render();
        }
        return true;
      }
      if (e.target.closest("[data-cmt-edit-cancel]")) {
        e.preventDefault();
        store.state.editingCommentId = null;
        render();
        return true;
      }
      const cmtDel = e.target.closest("[data-cmt-del]");
      if (cmtDel) {
        e.preventDefault();
        store.deletePlanComment(cmtDel.dataset.cmtDel);
        if (store.state.editingCommentId === cmtDel.dataset.cmtDel) store.state.editingCommentId = null;
        render();
        return true;
      }
      return false;
    }

    // 全站划词浮动按钮
    const selPop = document.getElementById("selCommentBtn");
    document.addEventListener("mouseup", e => {
      if (e.target === selPop || (selPop && selPop.contains(e.target))) return;
      if (!store.state.commentMode) {
        hideSelPop();
        return;
      }
      const sel = window.getSelection();
      const txt = sel ? sel.toString().trim() : "";
      if (!txt || txt.length < 2 || !sel.rangeCount) {
        hideSelPop();
        return;
      }
      const range = sel.getRangeAt(0);
      const anchor = range.commonAncestorContainer.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
      if (!anchor || !viewEl.contains(anchor) || anchor.closest("textarea,input,.cmt-composer,.cmt-float-composer")) {
        hideSelPop();
        return;
      }
      const curView = store.state.view;
      const targetEl = anchor.closest("[data-cmt-target]");
      const def = CL.defaultCommentTarget(curView, ROUTE_VIEWS);
      const targetId = targetEl ? targetEl.dataset.cmtTarget : (ROUTE_VIEWS.includes(curView) ? "rules:global" : def.targetId);
      const targetLabel = targetEl ? targetEl.dataset.cmtLabel : (ROUTE_VIEWS.includes(curView) ? "全局路线规划规则" : def.targetLabel);
      const rect = range.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) {
        hideSelPop();
        return;
      }
      const vm = getVersionMeta();
      pendingSelection = {
        targetId,
        targetLabel,
        viewHash: vm.viewHash,
        anchorId: getNearestAnchorId(anchor),
        xpath: getElementXPath(anchor),
        version: vm.version,
        quote: txt.slice(0, 180),
      };
      if (selPop) {
        const left = Math.max(12, Math.min(window.innerWidth - 200, rect.left + rect.width / 2 - 90));
        const top = Math.max(12, rect.top - 40);
        selPop.style.left = left + "px";
        selPop.style.top = top + "px";
        selPop.hidden = false;
      }
    });

    if (selPop) {
      selPop.addEventListener("click", () => {
        if (!pendingSelection) return;
        const ps = pendingSelection;
        hideSelPop();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        store.state.editingCommentId = null;
        store.state.commentDraft = {
          targetId: ps.targetId,
          targetLabel: ps.targetLabel,
          section: store.state.view,
          viewHash: ps.viewHash,
          anchorId: ps.anchorId,
          xpath: ps.xpath,
          version: ps.version,
          quote: ps.quote,
          text: "",
        };
        render();
      });
    }

    return { handleClick, hideSelPop };
  }

  root.FE.ui.planMode = {
    ROUTE_VIEWS,
    isRouteInlineTarget,
    renderCommentBtn,
    renderCommentThread,
    renderGlobalPlanModeBar,
    renderFloatingComposer,
    bindPlanModeEvents,
  };
})(window);
