const test = require("node:test");
const assert = require("node:assert/strict");
const PL = require("../js/core/pinyin_logic.js");

test("matchesQuery: 全拼、首字母、音节前缀与混拼均可准确匹配游戏专有名词", () => {
  // 全拼
  assert.equal(PL.matchesQuery("魅惑面具 Charm Mask", "meihuomianju"), true);
  assert.equal(PL.matchesQuery("魅惑面具 Charm Mask", "mei huo"), true);
  assert.equal(PL.matchesQuery("迪托利希 Dietrich", "dituolixi"), true);
  assert.equal(PL.matchesQuery("佳兰", "jialan"), true);
  assert.equal(PL.matchesQuery("达·米纳剑 Da Mina Sword", "daminajian"), true);
  assert.equal(PL.matchesQuery("必圣宝珠 Sacred Gem", "bishengbaozhu"), true);
  assert.equal(PL.matchesQuery("祝胜宝珠 Victory Gem", "zhushengbaozhu"), true);
  assert.equal(PL.matchesQuery("黑翼之谷", "heiyizhigu"), true);
  assert.equal(PL.matchesQuery("佐托湖", "zuotuohu"), true);
  assert.equal(PL.matchesQuery("飞鸵兵", "feituobing"), true);
  assert.equal(PL.matchesQuery("诺克裘拉", "nuokeqiula"), true);

  // 首字母缩写
  assert.equal(PL.matchesQuery("魅惑面具", "mhmj"), true);
  assert.equal(PL.matchesQuery("迪托利希", "dtlx"), true);
  assert.equal(PL.matchesQuery("必圣宝珠", "bsbz"), true);
  assert.equal(PL.matchesQuery("重装步兵", "zzbb"), true);
  assert.equal(PL.matchesQuery("达·米纳弓", "dmng"), true);
  assert.equal(PL.matchesQuery("帝都鞑古席翁", "dddgxw"), true);

  // 音节前缀与混拼
  assert.equal(PL.matchesQuery("魅惑面具", "meih"), true);
  assert.equal(PL.matchesQuery("魅惑面具", "魅惑mj"), true);
  assert.equal(PL.matchesQuery("魅惑面具", "mh面具"), true);
  assert.equal(PL.matchesQuery("达·米纳剑", "达米纳"), true);

  // 英文与原字仍正常匹配
  assert.equal(PL.matchesQuery("雷电剑 Levin Sword", "levin"), true);
  assert.equal(PL.matchesQuery("雷电剑 Levin Sword", "雷电"), true);
});

test("matchesQuery: 多音字与 v/u 兼容（长弓 / 重装 / 绿洲 / 帝都 / 女神）", () => {
  assert.equal(PL.matchesQuery("长弓", "changgong"), true);
  assert.equal(PL.matchesQuery("长弓", "cg"), true);
  assert.equal(PL.matchesQuery("重装步兵", "zhongzhuang"), true);
  assert.equal(PL.matchesQuery("重装步兵", "chongzhuang"), true);
  assert.equal(PL.matchesQuery("拜纳绿洲", "lvzhou"), true);
  assert.equal(PL.matchesQuery("拜纳绿洲", "luzhou"), true);
  assert.equal(PL.matchesQuery("女神戒指", "nvshen"), true);
  assert.equal(PL.matchesQuery("女神戒指", "nushen"), true);
  assert.equal(PL.matchesQuery("帝都鞑古席翁", "didu"), true);
  assert.equal(PL.matchesQuery("帝都鞑古席翁", "didou"), true);
});

test("matchesQuery: 多词元空格 AND 匹配与防止跨音节误判", () => {
  assert.equal(PL.matchesQuery("黑翼之谷 魅惑面具 巴谷×5", "hyzg mhmj"), true);
  assert.equal(PL.matchesQuery("黑翼之谷 魅惑面具 巴谷×5", "heiyi bagu"), true);
  assert.equal(PL.matchesQuery("黑翼之谷 魅惑面具", "heiyi jialan"), false);
  // 防止跨音节残片误判：丝马 (si + ma) 不应被 "im" 命中
  assert.equal(PL.matchesQuery("丝马", "im"), false);
  assert.equal(PL.matchesQuery("丝马", "sima"), true);
  assert.equal(PL.matchesQuery("魅惑面具", "zzz"), false);
});

test("highlightMatch: 拼音命中时高亮对应汉字且安全转义 HTML", () => {
  assert.equal(PL.highlightMatch("魅惑面具", "mhmj"), "<mark>魅惑面具</mark>");
  assert.equal(PL.highlightMatch("魅惑面具", "meihuo"), "<mark>魅惑</mark>面具");
  assert.equal(PL.highlightMatch("达·米纳剑", "dmnj"), "<mark>达·米纳剑</mark>");
  assert.equal(PL.highlightMatch("雷电剑 Levin Sword", "levin"), "雷电剑 <mark>Levin</mark> Sword");
  assert.equal(PL.highlightMatch("<a>魅惑</a>", "mh"), "&lt;a&gt;<mark>魅惑</mark>&lt;/a&gt;");
});
