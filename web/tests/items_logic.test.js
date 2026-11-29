const test = require("node:test");
const assert = require("node:assert/strict");
const IL = require("../js/core/items_logic.js");

const SAMPLE_TOWNS = [
  {
    cn: "帝都达格席翁", en: "Dagsion",
    items: [
      { cat: "剑", cn: "银剑", en: "Silver Sword", price: 5000, stock: "1", note: "", src: "AppMedia" },
      { cat: "手形", cn: "上级试验手形", en: "Advanced License", price: 3000, stock: "少量", note: "名声 8 起卖", src: "GameWith" },
    ],
  },
  {
    cn: "菲娜渔村", en: "Fina",
    items: [
      { cat: "剑", cn: "斩马刀", en: "Zanbato", price: 3000, stock: "1", note: "克骑", src: "AppMedia" },
    ],
  },
];

const SAMPLE_BARTER = [
  { cn: "斩马刀", en: "Zanbato", type: "剑", cost: "巴谷 ×10、金拜 ×3", note: "克骑", location: "帝都达格席翁 · 范达尔商会" },
  { cn: "巨人戒指", en: "Giant's Ring", type: "戒指", cost: "辉光鱼 ×1", note: "体格+4", location: "海都阿莱克托 · 范达尔商会" },
];

const SAMPLE_MATERIALS = [
  { material: "巴谷", totalUses: 1, usedIn: [{ cn: "斩马刀", en: "Zanbato", type: "剑", qty: 10, note: "克骑", location: "帝都" }] },
  { material: "辉光鱼", totalUses: 1, usedIn: [{ cn: "巨人戒指", en: "Giant's Ring", type: "戒指", qty: 1, note: "体格+4", location: "海都" }] },
];

test("filterTowns filters by category and keyword across town & item fields", () => {
  const byCat = IL.filterTowns(SAMPLE_TOWNS, "手形", "");
  assert.equal(byCat.townCount, 1);
  assert.equal(byCat.itemCount, 1);
  assert.equal(byCat.towns[0].items[0].cn, "上级试验手形");

  const byNote = IL.filterTowns(SAMPLE_TOWNS, "全部", "克骑");
  assert.equal(byNote.townCount, 1);
  assert.equal(byNote.towns[0].cn, "菲娜渔村");

  const byEn = IL.filterTowns(SAMPLE_TOWNS, "全部", "zanbato");
  assert.equal(byEn.itemCount, 1);

  const byTown = IL.filterTowns(SAMPLE_TOWNS, "全部", "dagsion");
  assert.equal(byTown.itemCount, 2);
});

test("filterBarter maps 道具 category to include 戒指 and matches material query", () => {
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "道具", "").length, 1);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "巴谷").length, 1);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "giant's ring").length, 1);
});

test("filterMaterials supports reverse lookup by material name or target weapon", () => {
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "辉光鱼").length, 1);
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "zanbato").length, 1);
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "剑", "").length, 1);
});

test("highlightMatch escapes HTML and wraps matched substring safely", () => {
  assert.equal(IL.highlightMatch("银剑 <test>", "银剑"), "<mark>银剑</mark> &lt;test&gt;");
  assert.equal(IL.highlightMatch("Dagsion", "dag"), "<mark>Dag</mark>sion");
});

test("filterWeaponTiers filters by tier, category, and keyword", () => {
  const weapons = [
    { tier: "SS", name: "雷电剑", en: "Levin Sword", type: "剑", effect: "魔法攻击", reason: "射程1-2", shopPlaces: ["商会以物易物"] },
    { tier: "S", name: "屠马弓", en: "Horsekiller Bow", type: "弓", effect: "骑兵特效", reason: "高命中", shopPlaces: ["雅曼村（2000G）"] },
    { tier: "A", name: "达·米纳手甲", en: "Da Mina Gauntlets", type: "手甲", effect: "战技命中+10", reason: "稳定", shopPlaces: [] },
  ];
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "", "SS").length, 1);
  assert.equal(IL.filterWeaponTiers(weapons, "弓", "", "全部").length, 1);
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "雅曼", "全部")[0].name, "屠马弓");
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "levin", "全部")[0].name, "雷电剑");
});
