/* 全站吸顶表头几何与模式判定纯核心逻辑（零 DOM 依赖，UMD 导出，Node.js 可单测） */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.FE = root.FE || {};
  root.FE.stickyHeaderLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : (fallback == null ? 0 : fallback);
  }

  function round1(v) {
    return Math.round(num(v, 0) * 10) / 10;
  }

  /**
   * 计算当前视口下表头应吸顶的目标 Y 坐标（px）。
   * 兼容桌面端、手机端以及 PWA Standalone 模式下的刘海/灵动岛安全区（--safe-top）。
   */
  function computeStickyTopOffset(opts) {
    const o = opts || {};
    const safeTop = Math.max(0, num(o.safeAreaTop, 0));
    const barVisible = Boolean(o.barVisible);
    const barRect = o.barRect || null;
    if (!barVisible || !barRect || num(barRect.height, 0) <= 0) {
      return round1(safeTop);
    }
    const barH = num(barRect.height, 0);
    const barTop = num(barRect.top, 0);
    const barBottom = num(barRect.bottom, barTop + barH);
    // 当顶部切换栏已吸顶在安全区下方时直接取其真实 bottom，否则取安全区 + 栏高作为稳定目标值
    if (barTop <= safeTop + 2 && barBottom >= safeTop) {
      return round1(Math.max(safeTop, barBottom));
    }
    return round1(safeTop + barH);
  }

  /**
   * 判定某个表格容器是否因 CSS Overflow 规范（overflow-x: auto/scroll 迫使 overflow-y 非 visible）
   * 导致原生 viewport 级 position: sticky 失效，需要启用镜像吸顶表头层。
   *
   * - 宽屏桌面（overflow-x: clip / visible）：原生 CSS position: sticky 直接吸顶，返回 false（零开销）。
   * - 独立纵向限高滚动盒（scrollHeight > clientHeight + 4，例如桌面端 #classes 78vh 框）：
   *   纵向滚动发生在盒内，原生 thead top:0 已在盒内吸顶，返回 false。
   * - 手机端 / 平板 / 窄屏横向滚动表（overflow-x: auto/scroll 且无独立纵向滚动）：
   *   纵向滚动由 window 承担，原生 thead 会随页面滚出视口，必须返回 true！
   */
  function needsFloatingMirror(metrics) {
    const m = metrics || {};
    if (!m.hasTable) return false;
    const ox = String(m.wrapOverflowX || "").toLowerCase();
    const isHScrollContainer = ox === "auto" || ox === "scroll";
    if (!isHScrollContainer) return false;
    const sh = num(m.wrapScrollHeight, 0);
    const ch = num(m.wrapClientHeight, 0);
    const hasInternalVerticalScroll = ch > 0 && sh > ch + 4;
    if (hasInternalVerticalScroll) return false;
    return true;
  }

  /**
   * 计算单个表格镜像吸顶层的精确几何位置与水平滚动同步量。
   * 具备与原生 CSS position: sticky 一致的底部推离（push-off）物理效果。
   */
  function computeStickyHeaderGeometry(params) {
    const p = params || {};
    const wrapRect = p.wrapRect;
    const tableRect = p.tableRect;
    const theadRect = p.theadRect;
    const stickyTop = Math.max(0, num(p.stickyTop, 0));
    const viewportWidth = Math.max(0, num(p.viewportWidth, 0));
    const viewportHeight = Math.max(0, num(p.viewportHeight, 0));
    const scrollLeft = Math.max(0, num(p.scrollLeft, 0));

    const inactive = {
      active: false,
      top: 0,
      left: 0,
      width: 0,
      height: 0,
      scrollLeft: 0,
      pushed: false,
      visibleBottom: 0,
    };

    if (!wrapRect || !tableRect || !theadRect) return inactive;
    const headerH = num(p.headerHeight != null ? p.headerHeight : theadRect.height, 0);
    const wrapW = num(wrapRect.width, 0);
    const tableH = num(tableRect.height, 0);
    if (headerH <= 0 || wrapW <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return inactive;
    // 表格内容几乎不高于表头时无需吸顶
    if (tableH <= headerH + 6) return inactive;

    const theadTop = num(theadRect.top, 0);
    const tableBottom = num(tableRect.bottom, 0);
    const wrapLeft = num(wrapRect.left, 0);
    const wrapRight = num(wrapRect.right, wrapLeft + wrapW);

    // 原始表头尚未滚到吸顶线之上，或整张表已滚出吸顶线之上，或水平完全不在视口内
    if (theadTop >= stickyTop - 0.5) return inactive;
    if (tableBottom <= stickyTop + 4) return inactive;
    if (wrapRight <= 0 || wrapLeft >= viewportWidth) return inactive;

    // 原生 sticky 底部推离效果：当表底接近 stickyTop + headerH 时随表底平滑上推
    const maxTop = tableBottom - headerH;
    const top = Math.min(stickyTop, maxTop);
    const pushed = maxTop < stickyTop - 0.5;
    const visibleBottom = top + headerH;
    if (visibleBottom <= 0 || top >= viewportHeight) return inactive;

    // 严格钳制在视口水平范围内，杜绝任何水平溢出
    const clampedLeft = Math.max(0, wrapLeft);
    const clampedRight = Math.min(viewportWidth, wrapRight);
    const width = Math.max(0, clampedRight - clampedLeft);
    if (width <= 0) return inactive;

    const leftClipOffset = Math.max(0, clampedLeft - wrapLeft);
    return {
      active: true,
      top: round1(top),
      left: round1(clampedLeft),
      width: round1(width),
      height: round1(headerH),
      scrollLeft: round1(scrollLeft + leftClipOffset),
      pushed,
      visibleBottom: round1(visibleBottom),
    };
  }

  /**
   * 当页面存在多张表格（例如 #plan 展开多角色或 #items 多商店表）时，
   * 选出当前唯一应显示在吸顶层的表格（绝不重叠展示两层表头）。
   */
  function pickActiveStickyCandidate(candidates) {
    const active = (candidates || []).filter(c => c && c.geo && c.geo.active && c.geo.width > 0);
    if (!active.length) return null;
    if (active.length === 1) return active[0];
    active.sort((a, b) => {
      // 未进入推离态的优先于正在推离的旧表
      const ap = a.geo.pushed ? 1 : 0;
      const bp = b.geo.pushed ? 1 : 0;
      if (ap !== bp) return ap - bp;
      // 可见底边越低（进入视口更充分）越优先
      if (a.geo.visibleBottom !== b.geo.visibleBottom) return b.geo.visibleBottom - a.geo.visibleBottom;
      return num(b.tableTop, 0) - num(a.tableTop, 0);
    });
    return active[0];
  }

  /**
   * 清洗实时测量到的列宽数组，返回逐列安全像素宽度与总宽度。
   */
  function sanitizeColumnWidths(rawWidths) {
    const widths = (rawWidths || []).map(w => {
      const n = round1(w);
      return n > 0 ? n : 1;
    });
    const totalWidth = round1(widths.reduce((acc, w) => acc + w, 0));
    return { widths, totalWidth };
  }

  /**
   * 统一的吸顶表头健康度诊断（供单测与浏览器回归测试复用）：
   * 校验滚动穿过表头后，用户实际看到的有效表头（原生 sticky 或镜像层）完整可见、
   * 未被顶部栏/刘海遮挡、且在视口横向范围内。
   */
  function auditStickyTableHealth(params) {
    const p = params || {};
    const barBottom = Math.max(0, num(p.barBottom, 0));
    const viewportWidth = Math.max(0, num(p.viewportWidth, 0));
    const viewportHeight = Math.max(0, num(p.viewportHeight, 0));
    const mirror = p.mirrorState && p.mirrorState.active ? p.mirrorState : null;
    const nativeRect = p.nativeTheadRect || null;

    let source = "none";
    let rect = null;
    if (mirror) {
      source = "mirror";
      rect = {
        top: num(mirror.top, 0),
        bottom: num(mirror.top, 0) + num(mirror.height, 0),
        left: num(mirror.left, 0),
        right: num(mirror.left, 0) + num(mirror.width, 0),
        height: num(mirror.height, 0),
        width: num(mirror.width, 0),
      };
    } else if (nativeRect && num(nativeRect.height, 0) > 0) {
      source = "native";
      rect = {
        top: num(nativeRect.top, 0),
        bottom: num(nativeRect.bottom, num(nativeRect.top, 0) + num(nativeRect.height, 0)),
        left: num(nativeRect.left, 0),
        right: num(nativeRect.right, num(nativeRect.left, 0) + num(nativeRect.width, 0)),
        height: num(nativeRect.height, 0),
        width: num(nativeRect.width, 0),
      };
    }

    if (!rect || rect.height < 12) {
      return { ok: false, source, reason: "no_visible_header", rect };
    }
    const notOccludedByBar = rect.top >= barBottom - 2.5;
    const pinnedNearBar = rect.top <= barBottom + 10;
    const withinViewportY = rect.bottom > barBottom + 4 && rect.bottom <= viewportHeight + 1;
    const withinViewportX = rect.left >= -2 && rect.right <= viewportWidth + 2;
    const ok = notOccludedByBar && pinnedNearBar && withinViewportY && withinViewportX;
    let reason = "ok";
    if (!notOccludedByBar) reason = "occluded_by_top_bar";
    else if (!pinnedNearBar) reason = "not_pinned_below_bar";
    else if (!withinViewportY) reason = "out_of_viewport_y";
    else if (!withinViewportX) reason = "out_of_viewport_x";
    return {
      ok,
      source,
      reason,
      rect,
      notOccludedByBar,
      pinnedNearBar,
      withinViewportY,
      withinViewportX,
    };
  }

  return {
    computeStickyTopOffset,
    needsFloatingMirror,
    computeStickyHeaderGeometry,
    pickActiveStickyCandidate,
    sanitizeColumnWidths,
    auditStickyTableHealth,
  };
});
