const test = require("node:test");
const assert = require("node:assert/strict");
const EL = require("../js/core/explore_logic.js");

const SAMPLE_SPOTS = [
  {
    id: "1",
    route: "dietrich",
    rank: 1,
    name: "亚特拉山顶",
    type: "矿石",
    x: 1000,
    y: 600,
    priority: "P0",
    score: 160,
    region: "帝都西北",
    nearestStation: "卡尔托多站",
    highlights: ["奥利哈钢", "太阳石"],
    items: [
      { name: "奥利哈钢", tier: "P0", score: 100, tag: "终极神矿", reason: "孤品矿" },
      { name: "太阳石", tier: "P0", score: 84, tag: "高阶矿石", reason: "高阶锻造" },
    ],
  },
  {
    id: "2",
    route: "dietrich",
    rank: 2,
    name: "布隆提斯湖",
    type: "鱼",
    x: 1200,
    y: 1700,
    priority: "P0",
    score: 112,
    region: "帝都正南",
    nearestStation: "萨拉基亚站",
    hasBarterLack: true,
    highlights: ["辉光鱼"],
    items: [
      { name: "辉光鱼", tier: "P0", score: 96, tag: "换巨人戒指", reason: "换巨人戒指", exchanges: [{ place: "海都阿雷库托", reward: "巨人戒指", qty: 1 }] },
    ],
  },
  {
    id: "3",
    route: "dietrich",
    rank: 10,
    name: "塔尔伯斯平原",
    type: "蔬菜",
    x: 900,
    y: 1200,
    priority: "P1",
    score: 74,
    region: "帝都正西",
    nearestStation: "凯隆站",
    hasBarterLack: false,
    highlights: ["椰枣"],
    items: [
      { name: "椰枣", tier: "P1", score: 74, tag: "高频兑换材", reason: "换达米纳弓" },
    ],
  },
  {
    id: "4",
    route: "dietrich",
    rank: 20,
    name: "微风之丘",
    type: "蔬菜",
    x: 1500,
    y: 1100,
    priority: "P2",
    score: 20,
    region: "帝都周边",
    nearestStation: "西阿玛尔忒娅站",
    hasBarterLack: false,
    highlights: ["姬金鱼草"],
    items: [
      { name: "姬金鱼草", tier: "P2", score: 15, tag: "", reason: "" },
    ],
  },
];

test("filterExploreSpots filters by priority, type, query, onlyBarterLack, and hideVisited", () => {
  assert.deepEqual(
    EL.filterExploreSpots(SAMPLE_SPOTS, { priorities: ["P0"] }).map(s => s.name),
    ["亚特拉山顶", "布隆提斯湖"]
  );
  assert.deepEqual(
    EL.filterExploreSpots(SAMPLE_SPOTS, { onlyBarterLack: true }).map(s => s.name),
    ["布隆提斯湖"]
  );
  assert.deepEqual(
    EL.filterExploreSpots(SAMPLE_SPOTS, { types: ["蔬菜"] }).map(s => s.name),
    ["塔尔伯斯平原", "微风之丘"]
  );
  assert.deepEqual(
    EL.filterExploreSpots(SAMPLE_SPOTS, { query: "巨人戒指" }).map(s => s.name),
    ["布隆提斯湖"]
  );
  assert.deepEqual(
    EL.filterExploreSpots(SAMPLE_SPOTS, { priorities: ["P0"], hideVisited: true, visitedMap: { "1": true } }).map(s => s.name),
    ["布隆提斯湖"]
  );
});

test("summarizeExplore computes tier, type, and visited counts", () => {
  const s = EL.summarizeExplore(SAMPLE_SPOTS, { "1": true });
  assert.equal(s.total, 4);
  assert.equal(s.visited, 1);
  assert.equal(s.remaining, 3);
  assert.equal(s.byTier.P0, 2);
  assert.equal(s.byTier.P1, 1);
  assert.equal(s.byTier.P2, 1);
  assert.equal(s.byType["矿石"], 1);
  assert.equal(s.byType["蔬菜"], 2);
});

test("extractFwCollectItems extracts prioritized gathering materials cleanly", () => {
  const res = EL.extractFwCollectItems(SAMPLE_SPOTS.slice(0, 3), "dietrich");
  assert.equal(res.routeKey, "dietrich");
  assert.ok(res.items.includes("奥利哈钢"));
  assert.ok(res.items.includes("辉光鱼"));
  assert.ok(res.items.includes("椰枣"));
});

test("computeFitViewBox and buildStandaloneMapHtml produce valid bounds and HTML", () => {
  const vb = EL.computeFitViewBox(SAMPLE_SPOTS.slice(0, 2), [0, 0, 3328, 2560], 3328, 2560);
  assert.equal(vb.length, 4);
  assert.ok(vb[2] >= 700 && vb[3] >= 540);
  const html = EL.buildStandaloneMapHtml({
    title: "测试探索图",
    spots: SAMPLE_SPOTS.slice(0, 2),
    stations: [{ name: "卡尔托多站", x: 1050, y: 620 }],
    viewBox: vb,
  });
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes("亚特拉山顶"));
  assert.ok(html.includes("布隆提斯湖"));
});

test("findSpotByPlace prefers merchant spot for barter places and falls back to normal spot", () => {
  const spots = [
    { id: "8023", name: "戈拉草原带", type: "蔬菜" },
    { id: "dietrich-mer-戈拉草原带", name: "戈拉草原带（范达尔商会）", type: "商会" },
    { id: "dietrich-mer-帝都鞑古席翁", name: "帝都鞑古席翁（范达尔商会）", type: "商会" },
    { id: "9999", name: "微风之丘", type: "蔬菜" },
  ];
  assert.equal(EL.findSpotByPlace(spots, "戈拉草原带", true).id, "dietrich-mer-戈拉草原带");
  assert.equal(EL.findSpotByPlace(spots, "戈拉草原带", false).id, "8023");
  assert.equal(EL.findSpotByPlace(spots, "帝都鞑古席翁", true).id, "dietrich-mer-帝都鞑古席翁");
  assert.equal(EL.findSpotByPlace(spots, "微风之丘", true).id, "9999");
  assert.equal(EL.findSpotByPlace(spots, "不存在的地方", true), null);
});

test("buildFetopMapUrl generates verified /maps URLs with chapter, fame, focus pin (numeric & custom), material JP, and search query", () => {
  const pinUrl = EL.buildFetopMapUrl({ routeKey: "dietrich", fame: 6, spotId: "8026" });
  assert.equal(
    pinUrl,
    "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=6&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C8026"
  );
  assert.ok(!pinUrl.includes("/zh-CN/"), "不得生成 404 的 /zh-CN/maps 路径");
  const customPinUrl = EL.buildFetopMapUrl({ routeKey: "dietrich", fame: 6, spotId: "custom-alecto-20261029" });
  assert.equal(
    customPinUrl,
    "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=6&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7Ccustom-alecto-20261029"
  );
  const salvUrl = EL.buildFetopMapUrl({ routeKey: "salvation", spotId: "2088" });
  assert.match(salvUrl, /^https:\/\/fireemblem\.top\/maps\?chapter=%E6%95%91%E4%B8%96%E7%B7%A8&focus=%E6%95%91%E4%B8%96%E7%B7%A8%7C2088$/);
  const matUrl = EL.buildFetopMapUrl({ routeKey: "dietrich", fame: 6, material: "尤那魅", materialJp: "ユナメイ" });
  assert.match(matUrl, /^https:\/\/fireemblem\.top\/maps\?chapter=.*&fame=6&material=%E3%83%A6%E3%83%8A%E3%83%A1%E3%82%A4$/);
  const qUrl = EL.buildFetopMapUrl({ routeKey: "cai", fame: 4, material: "槟迦舍" });
  assert.match(qUrl, /^https:\/\/fireemblem\.top\/maps\?chapter=%E3%82%AB%E3%82%A4&fame=4&q=%E6%A7%9F%E8%BF%A6%E8%88%8D&scope=current$/);
});

test("zoomViewBoxAtPoint zooms around cursor focus and clamps within map bounds", () => {
  const start = [200, 200, 2000, 1500];
  // 以画布中心 (0.5, 0.5) 放大一倍 (factor=0.5) -> 焦点 (1200, 950) 保持不变
  const zin = EL.zoomViewBoxAtPoint(start, 0.5, 0.5, 0.5, 3328, 2560);
  assert.deepEqual(zin, [700, 575, 1000, 750]);
  // 极端放大钳制到最小宽度 520
  const zmin = EL.zoomViewBoxAtPoint(start, 0.05, 0.5, 0.5, 3328, 2560);
  assert.ok(zmin[2] >= 520 && zmin[3] >= 400);
  // 极端缩小钳制到整张地图尺寸且起点不小于 0
  const zmax = EL.zoomViewBoxAtPoint(start, 10, 0.2, 0.8, 3328, 2560);
  assert.ok(zmax[0] >= 0 && zmax[1] >= 0);
  assert.ok(zmax[0] + zmax[2] <= 3328 && zmax[1] + zmax[3] <= 2560);
});

test("isArchiveSpot and onlyArchives filter highlight P0 archive dungeons, shops, and materials", () => {
  const spots = [
    { id: "dg1", name: "地图上没有的岛", type: "迷宫", priority: "P1", p3Archives: ["档案T"], items: [{ name: "苦闷之盾", tier: "P1" }] },
    { id: "dg2", name: "阿帝堤洞窟", type: "迷宫", priority: "P0", hasArchive: true, items: [{ name: "档案Γ", tier: "P0" }] },
    { id: "sp1", name: "巨人之丘", type: "蔬菜", priority: "P0", items: [{ name: "佳兰", tier: "P0" }] },
    { id: "sp2", name: "焚草沙丘", type: "道具", priority: "P0", items: [{ name: "炼狱草", tier: "P0" }] },
    { id: "sp3", name: "普通点", type: "蔬菜", priority: "P2", items: [{ name: "萝卜", tier: "P2" }] },
  ];
  assert.equal(EL.isArchiveSpot(spots[0]), true);
  assert.equal(EL.isArchiveSpot(spots[1]), true);
  assert.equal(EL.isArchiveSpot(spots[2]), true);
  assert.equal(EL.isArchiveSpot(spots[3]), true);
  assert.equal(EL.isArchiveSpot(spots[4]), false);

  const filtered = EL.filterExploreSpots(spots, {
    priorities: ["P0", "P1", "P2"],
    types: ["迷宫", "商会", "蔬菜", "道具", "矿石", "鱼"],
    onlyArchives: true,
  });
  assert.deepEqual(filtered.map(s => s.id), ["dg1", "dg2", "sp1", "sp2"]);

  const fs = require("node:fs");
  const path = require("node:path");
  const expCfg = JSON.parse(fs.readFileSync(path.join(__dirname, "../../config/explore_config.json"), "utf8"));
  for (const k of ["档案Γ", "档案B", "档案Z", "档案Θ", "档案T", "阿格尼亚之书", "芬布尔之书"]) {
    assert.equal(expCfg.itemPriorities[k]?.tier, "P0", `${k} 必须为 P0`);
  }
  assert.equal(expCfg.archiveGuide.length, 7);
  for (const ag of expCfg.archiveGuide) {
    assert.equal(ag.tier, "P0");
    assert.deepEqual(Object.keys(ag.routes).sort(), ["dietrich", "kai", "leda", "theodora"]);
  }
});
