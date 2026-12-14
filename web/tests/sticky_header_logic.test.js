const test = require("node:test");
const assert = require("node:assert/strict");

const SH = require("../js/core/sticky_header_logic.js");

test("computeStickyTopOffset 兼容桌面、手机与 PWA Standalone 刘海安全区", () => {
  // 桌面端：无刘海，.plan-sec-bar 44px 吸顶在 top=0
  assert.equal(
    SH.computeStickyTopOffset({ barVisible: true, barRect: { top: 0, bottom: 44, height: 44 }, safeAreaTop: 0 }),
    44
  );
  // 手机浏览器：.plan-sec-bar 48px 尚未滚到顶部（top=620），目标偏移仍是 48px
  assert.equal(
    SH.computeStickyTopOffset({ barVisible: true, barRect: { top: 620, bottom: 668, height: 48 }, safeAreaTop: 0 }),
    48
  );
  // PWA Standalone iPhone（灵动岛 47px）：bar 吸顶在 47px，bottom=95px
  assert.equal(
    SH.computeStickyTopOffset({ barVisible: true, barRect: { top: 47, bottom: 95, height: 48 }, safeAreaTop: 47 }),
    95
  );
  // 非 #plan 视图（无 .plan-sec-bar）：直接紧贴 safeAreaTop 下方
  assert.equal(
    SH.computeStickyTopOffset({ barVisible: false, barRect: null, safeAreaTop: 47 }),
    47
  );
  assert.equal(
    SH.computeStickyTopOffset({ barVisible: false, barRect: null, safeAreaTop: 0 }),
    0
  );
});

test("needsFloatingMirror 精确区分宽屏原生吸顶、内部纵向滚动盒与手机端横向滚动表", () => {
  // 宽屏桌面：overflow-x: clip，原生 sticky 有效 → 不启镜像
  assert.equal(
    SH.needsFloatingMirror({
      hasTable: true,
      wrapOverflowX: "clip",
      wrapOverflowY: "visible",
      wrapScrollHeight: 1200,
      wrapClientHeight: 1200,
    }),
    false
  );
  // 手机/平板/1024px 窄屏：overflow-x: auto 且已移除 max-height（scrollHeight == clientHeight）→ 启用镜像
  assert.equal(
    SH.needsFloatingMirror({
      hasTable: true,
      wrapOverflowX: "auto",
      wrapOverflowY: "auto",
      wrapScrollHeight: 1120,
      wrapClientHeight: 1120,
    }),
    true
  );
  // 桌面端 #classes 限高滚动盒（scrollHeight 6300 > clientHeight 702）→ 盒内原生 sticky 生效，不启镜像
  assert.equal(
    SH.needsFloatingMirror({
      hasTable: true,
      wrapOverflowX: "auto",
      wrapOverflowY: "auto",
      wrapScrollHeight: 6300,
      wrapClientHeight: 702,
    }),
    false
  );
  // 无表格时返回 false
  assert.equal(SH.needsFloatingMirror({ hasTable: false, wrapOverflowX: "auto" }), false);
});

test("computeStickyHeaderGeometry 覆盖未触发、吸顶同步、底部推离与滚出全状态", () => {
  const base = {
    wrapRect: { left: 10, right: 380, width: 370 },
    stickyTop: 48,
    headerHeight: 30,
    scrollLeft: 180,
    viewportWidth: 390,
    viewportHeight: 844,
  };

  // 1. 表头还在 stickyTop 下方 → 不激活
  const before = SH.computeStickyHeaderGeometry({
    ...base,
    theadRect: { top: 80, height: 30 },
    tableRect: { top: 80, bottom: 1200, height: 1120 },
  });
  assert.equal(before.active, false);

  // 2. 滚过表头进入表身 → 精准吸顶在 top=48，水平滚动 1:1 同步 scrollLeft=180
  const mid = SH.computeStickyHeaderGeometry({
    ...base,
    theadRect: { top: -240, height: 30 },
    tableRect: { top: -240, bottom: 880, height: 1120 },
  });
  assert.equal(mid.active, true);
  assert.equal(mid.top, 48);
  assert.equal(mid.left, 10);
  assert.equal(mid.width, 370);
  assert.equal(mid.height, 30);
  assert.equal(mid.scrollLeft, 180);
  assert.equal(mid.pushed, false);

  // 3. 滚到表尾（tableBottom=66 < 48+30=78）→ 平滑上推至 top=36（66-30）
  const push = SH.computeStickyHeaderGeometry({
    ...base,
    theadRect: { top: -1054, height: 30 },
    tableRect: { top: -1054, bottom: 66, height: 1120 },
  });
  assert.equal(push.active, true);
  assert.equal(push.top, 36);
  assert.equal(push.pushed, true);

  // 4. 整表滚出吸顶线 → 隐藏
  const after = SH.computeStickyHeaderGeometry({
    ...base,
    theadRect: { top: -1100, height: 30 },
    tableRect: { top: -1100, bottom: 48, height: 1120 },
  });
  assert.equal(after.active, false);

  // 5. 手机端卡片化隐藏表头（theadRect.height === 0）→ 绝不误激活
  const hiddenThead = SH.computeStickyHeaderGeometry({
    ...base,
    headerHeight: 0,
    theadRect: { top: -100, height: 0 },
    tableRect: { top: -100, bottom: 900, height: 1000 },
  });
  assert.equal(hiddenThead.active, false);
});

test("computeStickyHeaderGeometry 严格钳制水平越界容器不产生溢出", () => {
  const res = SH.computeStickyHeaderGeometry({
    wrapRect: { left: -12, right: 410, width: 422 },
    theadRect: { top: -120, height: 28 },
    tableRect: { top: -120, bottom: 500, height: 620 },
    stickyTop: 48,
    headerHeight: 28,
    scrollLeft: 50,
    viewportWidth: 390,
    viewportHeight: 844,
  });
  assert.equal(res.active, true);
  assert.equal(res.left, 0);
  assert.equal(res.width, 390);
  assert.equal(res.scrollLeft, 62); // 50 + 12 left clip compensation
});

test("pickActiveStickyCandidate 在多角色卡片切换时只选中唯一最活跃表头", () => {
  const c1 = {
    id: "dietrich",
    tableTop: -1050,
    geo: { active: true, top: 36, width: 370, pushed: true, visibleBottom: 66 },
  };
  const c2 = {
    id: "esmeralda",
    tableTop: -20,
    geo: { active: true, top: 48, width: 370, pushed: false, visibleBottom: 78 },
  };
  const picked = SH.pickActiveStickyCandidate([c1, c2]);
  assert.equal(picked.id, "esmeralda");
  assert.equal(SH.pickActiveStickyCandidate([{ id: "x", geo: { active: false, width: 0 } }]), null);
});

test("sanitizeColumnWidths 与 auditStickyTableHealth 正确校验原生与镜像吸顶状态", () => {
  const sw = SH.sanitizeColumnWidths([28.04, 82.16, 0, -5, 148.55]);
  assert.deepEqual(sw.widths, [28, 82.2, 1, 1, 148.6]);
  assert.equal(sw.totalWidth, 260.8);

  // 正常镜像吸顶（手机端 #plan）
  const okMirror = SH.auditStickyTableHealth({
    barBottom: 48,
    viewportWidth: 390,
    viewportHeight: 844,
    mirrorState: { active: true, top: 48, left: 10, width: 370, height: 28 },
    nativeTheadRect: { top: -240, bottom: -212, left: 10, right: 380, width: 370, height: 28 },
  });
  assert.equal(okMirror.ok, true);
  assert.equal(okMirror.source, "mirror");

  // 复现修复前的手机端 BUG（无镜像，原生 thTop=-240 滚出视口）
  const broken = SH.auditStickyTableHealth({
    barBottom: 48,
    viewportWidth: 390,
    viewportHeight: 844,
    mirrorState: { active: false },
    nativeTheadRect: { top: -240, bottom: -214, left: 10, right: 380, width: 370, height: 26 },
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.reason, "occluded_by_top_bar");

  // 正常桌面端原生吸顶
  const okNative = SH.auditStickyTableHealth({
    barBottom: 44,
    viewportWidth: 1280,
    viewportHeight: 900,
    mirrorState: { active: false },
    nativeTheadRect: { top: 44, bottom: 73, left: 33, right: 1247, width: 1214, height: 29 },
  });
  assert.equal(okNative.ok, true);
  assert.equal(okNative.source, "native");
});

test("边界保护：极短表格、全滚出水平视口、NaN/null 输入绝不抛错且不误激活", () => {
  // 空参数 / NaN 不崩溃
  assert.equal(SH.computeStickyHeaderGeometry(null).active, false);
  assert.equal(SH.computeStickyTopOffset(null), 0);
  assert.equal(SH.pickActiveStickyCandidate(null), null);
  assert.equal(SH.auditStickyTableHealth(null).ok, false);

  // 表格高度 <= 表头高度 + 6（仅有 1 行或空表）不激活
  assert.equal(
    SH.computeStickyHeaderGeometry({
      wrapRect: { left: 10, right: 380, width: 370 },
      theadRect: { top: -20, height: 30 },
      tableRect: { top: -20, bottom: 15, height: 35 },
      stickyTop: 48,
      headerHeight: 30,
      scrollLeft: 0,
      viewportWidth: 390,
      viewportHeight: 844,
    }).active,
    false
  );

  // 容器完全在视口水平外侧不激活
  assert.equal(
    SH.computeStickyHeaderGeometry({
      wrapRect: { left: 420, right: 780, width: 360 },
      theadRect: { top: -100, height: 30 },
      tableRect: { top: -100, bottom: 600, height: 700 },
      stickyTop: 48,
      headerHeight: 30,
      scrollLeft: 0,
      viewportWidth: 390,
      viewportHeight: 844,
    }).active,
    false
  );
});
