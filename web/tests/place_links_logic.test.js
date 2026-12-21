const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PL = require("../js/core/place_links_logic.js");

const SAMPLE_EXPLORE = {
  defaultRoute: "dietrich",
  currentRenown: 7,
  mapImage: "./assets/world_map.jpg",
  mapWidth: 3328,
  mapHeight: 2560,
  placeIndex: [
    {
      name: "帝都鞑古席翁",
      kind: "据点",
      x: 1595.4,
      y: 1134.2,
      region: "帝都周边",
      nearestStation: "西阿玛尔忒娅站",
      feMapUrl: "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=7&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C1002",
      chapterNodeId: "ch9_dagsion",
      exploreSpotId: "dietrich-mer-帝都鞑古席翁",
    },
    {
      name: "马兹神殿 主殿",
      kind: "神殿",
      x: 542.5,
      y: 1286.0,
      region: "帝都正西",
      nearestStation: "凯隆站",
      feMapUrl: "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=7&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C5021",
      chapterNodeId: "",
      exploreSpotId: "",
    },
    {
      name: "后山道",
      kind: "蔬菜",
      x: 553.5,
      y: 1341.0,
      region: "帝都正西",
      nearestStation: "凯隆站",
      feMapUrl: "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=7&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C8208",
      chapterNodeId: "",
      exploreSpotId: "8208",
    },
    {
      name: "拜纳绿洲",
      kind: "小据点",
      x: 904.5,
      y: 1050.0,
      region: "帝都正西",
      nearestStation: "凯隆站",
      feMapUrl: "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=7&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C2068",
      chapterNodeId: "",
      exploreSpotId: "",
    },
    {
      name: "费扎恩关",
      kind: "关卡",
      x: 550.1,
      y: 1104.1,
      region: "帝都正西",
      nearestStation: "凯隆站",
      feMapUrl: "https://fireemblem.top/maps?chapter=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92&fame=7&focus=%E3%83%87%E3%82%A3%E3%83%BC%E3%83%88%E3%83%AA%E3%83%92%7C6091",
      chapterNodeId: "ch9_fezzan",
      exploreSpotId: "",
    },
  ],
};

test("computeMapThumbCrop centers normal points and clamps edge points cleanly", () => {
  const mid = PL.computeMapThumbCrop(1664, 1280, { width: 80, height: 60, cropWidth: 800 });
  assert.equal(mid.width, 80);
  assert.equal(mid.height, 60);
  assert.ok(Math.abs(mid.dotX - 40) < 0.5);
  assert.ok(Math.abs(mid.dotY - 30) < 0.5);
  assert.ok(mid.bgPosX <= 0 && mid.bgPosY <= 0);

  // 左上角边界点钳制，不露黑边，同时圆点自动移动到角落准确位置
  const corner = PL.computeMapThumbCrop(50, 40, { width: 80, height: 60, cropWidth: 800 });
  assert.equal(corner.bgPosX, 0);
  assert.equal(corner.bgPosY, 0);
  assert.ok(corner.dotX < 20 && corner.dotY < 20);

  // 右下角边界点钳制
  const br = PL.computeMapThumbCrop(3300, 2520, { width: 80, height: 60, cropWidth: 800 });
  assert.ok(br.bgPosX >= br.width - br.bgWidth - 0.2);
  assert.ok(br.dotX > 60 && br.dotY > 45);
});

test("buildPlaceRegistry resolves canonical names and safe aliases with longest-first matching", () => {
  const reg = PL.buildPlaceRegistry(SAMPLE_EXPLORE, "dietrich");
  assert.equal(PL.resolvePlace(reg, "马兹主殿").name, "马兹神殿 主殿");
  assert.equal(PL.resolvePlace(reg, "马兹门").name, "马兹神殿 主殿");
  assert.equal(PL.resolvePlace(reg, "帝都").name, "帝都鞑古席翁");

  const html = PL.linkifyPlacesInText(
    reg,
    "从帝都鞑古席翁经马兹门传马兹神殿主殿→踩费扎恩关→南下后山道，再去拜纳绿洲 <script>alert(1)</script>",
    { scope: "chapter" }
  );
  assert.ok(!html.includes("<script>"), "必须安全转义 XSS 标签");
  assert.ok(html.includes("&lt;script&gt;"));
  // 最长优先：「帝都鞑古席翁」作为一个整体匹配，不会被拆成「帝都」+「鞑古席翁」
  assert.ok(html.includes('<span class="pl-name">帝都鞑古席翁</span>'));
  assert.ok(html.includes('<span class="pl-name">马兹门</span>'));
  assert.ok(html.includes('<span class="pl-name">后山道</span>'));
  assert.ok(html.includes('<span class="pl-name">拜纳绿洲</span>'));
  // 每个地点都同时带本地缩略图 + 本地定位按钮 + fireemblem.top/maps 外链
  assert.ok(html.includes("pl-mini-thumb"));
  assert.ok(html.includes('data-pl-jump="chapter"'));
  assert.ok(html.includes("https://fireemblem.top/maps?"));
  assert.ok(!html.includes("fire-emblem-fw.site"));
});

test("renderLocalThumbButton produces valid cropped background button with coordinates", () => {
  const reg = PL.buildPlaceRegistry(SAMPLE_EXPLORE, "dietrich");
  const pl = PL.resolvePlace(reg, "后山道");
  const btn = PL.renderLocalThumbButton(reg, pl, { width: 64, height: 44, scope: "chapter" });
  assert.ok(btn.includes('class="pl-card-thumb"'));
  assert.ok(btn.includes('data-pl-name="后山道"'));
  assert.ok(btn.includes("world_map.jpg"));
  assert.ok(btn.includes("pl-dot"));
});

test("real out/data/explore.json placeIndex coverage and fireemblem.top/maps URLs", () => {
  const expPath = path.join(__dirname, "..", "..", "out", "data", "explore.json");
  if (!fs.existsSync(expPath)) return;
  const exp = JSON.parse(fs.readFileSync(expPath, "utf8"));
  if (!Array.isArray(exp.placeIndex) || !exp.placeIndex.length) return;
  assert.ok(exp.placeIndex.length >= 250, `placeIndex 应覆盖 250+ 地图地点，实际 ${exp.placeIndex.length}`);
  const reg = PL.buildPlaceRegistry(exp, "dietrich");
  for (const mustHave of ["帝都鞑古席翁", "马兹神殿主殿", "费扎恩关", "后山道", "奥加斯山道", "不归之森", "拜纳绿洲", "塔尔伯斯南道", "凯隆站", "碧晶洞穴", "巨人之丘", "封咒祭坛", "乌尔卡站"]) {
    const p = PL.resolvePlace(reg, mustHave);
    assert.ok(p, `应可解析地点: ${mustHave}`);
    assert.ok(p.x > 0 && p.y > 0, `地点坐标无效: ${mustHave}`);
    assert.ok(p.feMapUrl.startsWith("https://fireemblem.top/maps"), `地点外链应为 fireemblem.top/maps: ${mustHave} -> ${p.feMapUrl}`);
  }
});
