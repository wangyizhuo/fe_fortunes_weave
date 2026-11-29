/* 跨模块共享小型 UI 渲染组件（徽章、实体聚焦横幅等） */
(function (root) {
  const U = root.FE.utils;
  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  function renderFocusBanner(titleHtml, clearAttr, clearLabel) {
    return `<div class="ent-focus-bar" data-ent-focused="true">
      <div class="ent-focus-main">
        <span class="ent-focus-tag">深链定位</span>
        <span>${titleHtml}</span>
      </div>
      <div class="ent-focus-acts">
        <button type="button" class="btn ghost" data-ent-back>← 返回来源页</button>
        <button type="button" class="btn" ${clearAttr}>${U.esc(clearLabel || "查看全部")}</button>
      </div>
    </div>`;
  }

  function renderStrengthBadge(tier, pserTier) {
    if (!tier) return "";
    const tip = pserTier ? ` title="对应 Pser_hanser ${U.esc(pserTier)}"` : "";
    return `<span class="st-badge st-${U.esc(tier)}"${tip}>${U.esc(tier)}</span>`;
  }

  function renderPTierBadge(tier) {
    if (!tier) return "";
    const cls = tier === "P0" ? "r1" : (tier === "P1" ? "r2" : "r3");
    return `<span class="rec ${cls}">${U.esc(tier)}</span>`;
  }

  root.FE.ui.shared = {
    renderFocusBanner,
    renderStrengthBadge,
    renderPTierBadge,
  };
})(window);
