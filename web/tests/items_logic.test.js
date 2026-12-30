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
  {
    cn: "斩马刀", en: "Zanbato", type: "剑", cost: "巴谷 ×10、金拜 ×3",
    note: "克骑", location: "帝都鞑古席翁 · 范达尔商会", placeCn: "帝都鞑古席翁",
    chapter: "第1部 第10章起", heroes: ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"], allHeroes: true, heroBadge: "全部主角",
  },
  {
    cn: "巨人戒指", en: "Giant's Ring", type: "戒指", cost: "辉光鱼 ×1",
    note: "体格+4", location: "海都阿雷库托 · 范达尔商会", placeCn: "海都阿雷库托",
    chapter: "第1部 自由探索 · 第3部", heroes: ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"], allHeroes: true, heroBadge: "全部主角",
  },
  {
    cn: "魅惑面具", en: "Charm Mask", type: "面具", cost: "巴谷 ×5、菱花 ×5",
    note: "P0", location: "黑翼之谷 · 范达尔商会", placeCn: "黑翼之谷",
    chapter: "第1部 自由探索（过封咒祭坛）· 第3部", heroes: ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"], allHeroes: true, heroBadge: "全部主角",
  },
  {
    cn: "达·米纳弓", en: "Da Mina Bow", type: "弓", cost: "尼内亚卡 ×5、菱花 ×5",
    note: "P1", location: "黑翼之谷 · 范达尔商会", placeCn: "黑翼之谷",
    chapter: "第1部 自由探索（过封咒祭坛）· 第3部", heroes: ["迪托利希", "蕾达"], allHeroes: false, heroBadge: "仅迪 / 蕾",
  },
];

const SAMPLE_MATERIALS = [
  {
    material: "巴谷", totalUses: 2,
    usedIn: [
      { cn: "斩马刀", en: "Zanbato", type: "剑", qty: 10, note: "克骑", location: "帝都", chapter: "第1部 第10章起", allHeroes: true, heroBadge: "全部主角" },
      { cn: "魅惑面具", en: "Charm Mask", type: "面具", qty: 5, note: "P0", location: "黑翼之谷", chapter: "第1部 自由探索", allHeroes: true, heroBadge: "全部主角" },
    ],
  },
  {
    material: "辉光鱼", totalUses: 1,
    usedIn: [
      { cn: "巨人戒指", en: "Giant's Ring", type: "戒指", qty: 1, note: "体格+4", location: "海都", chapter: "第1部 自由探索", allHeroes: true, heroBadge: "全部主角" },
    ],
  },
];

const SAMPLE_CATALOG = [
  {
    id: "wp-164", name: "魅惑面具", en: "Charm Mask", kind: "equip", cat: "面具",
    text: "敌命中-20", useBarterCnt: 0, useQuestCnt: 0, useRebuildCnt: 0, obtainCnt: 2,
    obtain: { barter: [{ placeCn: "黑翼之谷", cost: "巴谷 ×5、菱花 ×5", chapter: "第1部 自由探索", heroBadge: "全部主角", allHeroes: true }] },
    uses: {},
  },
  {
    id: "it-97", name: "佳兰", kind: "item", cat: "食材·辣味",
    text: "稀有食材", useBarterCnt: 1, useQuestCnt: 1, useRebuildCnt: 1, obtainCnt: 5,
    obtain: { map: [{ place: "后山道", heroBadge: "迪 / 赛 / 蕾", allHeroes: false }] },
    uses: {
      barterFor: [{ targetName: "档案Γ", placeCn: "帝都鞑古席翁", chapter: "第1部 第10章起", heroBadge: "全部主角" }],
      quests: [{ title: "招募 · 穆", char: "穆", detail: "给食材 佳兰×3" }],
      rebuild: [{ place: "王都布雷斯顿", qty: 1 }],
    },
  },
  {
    id: "wp-7", name: "达·米纳剑", aliases: ["达米纳剑"], en: "Da Mina Sword", kind: "weapon", cat: "剑",
    text: "命中+10", useBarterCnt: 0, useQuestCnt: 0, useRebuildCnt: 0, obtainCnt: 4,
    obtain: {}, uses: {},
  },
];

test("filterTowns filters by category, keyword, and pinyin across town & item fields", () => {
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

  // 拼音全拼与首字母
  assert.equal(IL.filterTowns(SAMPLE_TOWNS, "全部", "yinjian").itemCount, 1);
  assert.equal(IL.filterTowns(SAMPLE_TOWNS, "全部", "zmd").itemCount, 1);
});

test("filterBarter supports hero filter, chapter search, and pinyin matching", () => {
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "道具", "").length, 2);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "巴谷").length, 2);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "giant's ring").length, 1);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "mhmj")[0].cn, "魅惑面具");
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "第10章")[0].cn, "斩马刀");
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "", "全部", "全部主角").length, 3);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "", "全部", "仅限定").length, 1);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "", "全部", "凯伊").length, 3);
  assert.equal(IL.filterBarter(SAMPLE_BARTER, "全部", "", "全部", "迪托利希").length, 4);
});

test("filterMaterials supports reverse lookup by material name, target weapon, or pinyin", () => {
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "辉光鱼").length, 1);
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "zanbato").length, 1);
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "剑", "").length, 1);
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "hgy")[0].material, "辉光鱼");
  assert.equal(IL.filterMaterials(SAMPLE_MATERIALS, "全部", "mhmj")[0].material, "巴谷");
});

test("findItemInCatalog resolves by id, exact name, alias, en name, or middot-stripped name", () => {
  assert.equal(IL.findItemInCatalog(SAMPLE_CATALOG, "wp-164").name, "魅惑面具");
  assert.equal(IL.findItemInCatalog(SAMPLE_CATALOG, "魅惑面具").id, "wp-164");
  assert.equal(IL.findItemInCatalog(SAMPLE_CATALOG, "Charm Mask").id, "wp-164");
  assert.equal(IL.findItemInCatalog(SAMPLE_CATALOG, "达米纳剑").id, "wp-7");
  assert.equal(IL.findItemInCatalog(SAMPLE_CATALOG, "不存在道具"), null);
});

test("filterItemsCatalog supports group tabs, usage filters, and pinyin search", () => {
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { group: "食材" }).length, 1);
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { onlyUse: "barter" })[0].name, "佳兰");
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { onlyUse: "quest" })[0].name, "佳兰");
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { query: "meihuomianju" })[0].name, "魅惑面具");
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { query: "jl" })[0].name, "佳兰");
  assert.equal(IL.filterItemsCatalog(SAMPLE_CATALOG, { query: "dmnj" })[0].name, "达·米纳剑");
});

test("highlightMatch escapes HTML and wraps direct or pinyin matched spans safely", () => {
  assert.equal(IL.highlightMatch("银剑 <test>", "银剑"), "<mark>银剑</mark> &lt;test&gt;");
  assert.equal(IL.highlightMatch("Dagsion", "dag"), "<mark>Dag</mark>sion");
  assert.equal(IL.highlightMatch("魅惑面具", "mhmj"), "<mark>魅惑面具</mark>");
});

test("filterWeaponTiers filters by tier, category, keyword, and pinyin", () => {
  const weapons = [
    { tier: "SS", name: "雷电剑", en: "Levin Sword", type: "剑", effect: "魔法攻击", reason: "射程1-2", shopPlaces: ["商会以物易物"] },
    { tier: "S", name: "屠马弓", en: "Horsekiller Bow", type: "弓", effect: "骑兵特效", reason: "高命中", shopPlaces: ["雅曼村（2000G）"] },
    { tier: "A", name: "达·米纳手甲", en: "Da Mina Gauntlets", type: "手甲", effect: "战技命中+10", reason: "稳定", shopPlaces: [] },
  ];
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "", "SS").length, 1);
  assert.equal(IL.filterWeaponTiers(weapons, "弓", "", "全部").length, 1);
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "雅曼", "全部")[0].name, "屠马弓");
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "levin", "全部")[0].name, "雷电剑");
  assert.equal(IL.filterWeaponTiers(weapons, "全部", "ldj", "全部")[0].name, "雷电剑");
});

test("toggleEffFilter and matchesWeaponEffectiveness support multi-select OR and onlySuperEff (x3) AND", () => {
  assert.deepEqual(IL.toggleEffFilter([], "armored"), ["armored"]);
  assert.deepEqual(IL.toggleEffFilter(["armored"], "cavalry"), ["armored", "cavalry"]);
  assert.deepEqual(IL.toggleEffFilter(["armored", "cavalry"], "armored"), ["cavalry"]);

  const hammer = { name: "战锤", effectiveness: [{ target: "armored", tier: "effplus", mult: 3, short: "重装特效" }] };
  const flyssa = { name: "伏力萨", effectiveness: [{ target: "armored", tier: "eff", mult: 2, short: "重装有效" }] };
  const halberd = {
    name: "斧枪",
    effectiveness: [
      { target: "armored", tier: "eff", mult: 2, short: "重装有效" },
      { target: "cavalry", tier: "eff", mult: 2, short: "骑兵有效" },
    ],
  };
  const horsekiller = {
    name: "屠马弓",
    effectiveness: [
      { target: "cavalry", tier: "eff", mult: 2, short: "骑兵有效" },
      { target: "flying", tier: "effplus", mult: 3, short: "飞行特效" },
    ],
  };
  const plainSword = { name: "铁剑" };

  assert.equal(IL.matchesWeaponEffectiveness(plainSword, [], false), true);
  assert.equal(IL.matchesWeaponEffectiveness(plainSword, ["armored"], false), false);
  assert.equal(IL.matchesWeaponEffectiveness(flyssa, ["armored"], false), true);
  assert.equal(IL.matchesWeaponEffectiveness(flyssa, ["armored"], true), false);
  assert.equal(IL.matchesWeaponEffectiveness(hammer, ["armored"], true), true);
  assert.equal(IL.matchesWeaponEffectiveness(halberd, ["cavalry"], false), true);
  assert.equal(IL.matchesWeaponEffectiveness(horsekiller, ["cavalry"], true), false); // cavalry is x2, not x3
  assert.equal(IL.matchesWeaponEffectiveness(horsekiller, ["flying"], true), true);   // flying is x3
  assert.equal(IL.matchesWeaponEffectiveness(horsekiller, [], true), true);           // superOnly alone matches any x3
});

test("buildItemsPlaceRegistry builds map-thumb registry directly from items.json placeMeta without explore.json", () => {
  const PL = require("../js/core/place_links_logic.js");
  const reg = IL.buildItemsPlaceRegistry(
    {
      placeMeta: {
        "菲那渔村": { name: "菲那渔村", x: 1850, y: 1200, kind: "据点", region: "帝都东南", feMapUrl: "https://fireemblem.top/maps?test=1" },
        "城塞都市蒙斯": { name: "城塞都市蒙思", x: 1400, y: 800, kind: "据点", region: "帝都北", feMapUrl: "https://fireemblem.top/maps?test=2" },
      },
    },
    null,
    PL
  );
  const p1 = PL.resolvePlace(reg, "菲那渔村");
  assert.ok(p1);
  assert.equal(p1.x, 1850);
  assert.equal(p1.feMapUrl, "https://fireemblem.top/maps?test=1");
  const p2 = PL.resolvePlace(reg, "城塞都市蒙斯");
  assert.ok(p2);
  assert.equal(p2.x, 1400);
});

test("real out/data/items.json passes effectiveness counts, chapter completeness, and placeMeta coverage", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const itemsPath = path.resolve(__dirname, "../../out/data/items.json");
  if (!fs.existsSync(itemsPath)) return;
  const data = JSON.parse(fs.readFileSync(itemsPath, "utf8"));
  const catalog = data.itemsCatalog || [];

  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["armored"] }).length, 6);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["armored"], onlySuperEff: true }).length, 2);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["cavalry"] }).length, 29);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["cavalry"], onlySuperEff: true }).length, 1);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["flying"] }).length, 16);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["beast"] }).length, 1);
  assert.equal(IL.filterItemsCatalog(catalog, { effFilters: ["noboon"] }).length, 1);

  const pm = data.placeMeta || {};
  assert.ok(Object.keys(pm).length >= 300);
  for (const it of catalog) {
    const obt = it.obtain || {};
    for (const sh of obt.shops || []) {
      assert.ok(sh.chapter, `${it.name} shop ${sh.place} missing chapter`);
      assert.ok(!sh.place.includes("G）"), `broken shop place parse: ${sh.place}`);
      if (sh.place !== "旅行商人") {
        assert.ok(pm[sh.place], `${it.name} shop ${sh.place} missing placeMeta`);
      }
    }
    for (const sp of obt.map || []) {
      assert.ok(sp.chapter, `${it.name} map ${sp.place} missing chapter`);
      assert.ok(pm[sp.place], `${it.name} map ${sp.place} missing placeMeta`);
    }
    for (const dg of obt.dungeons || []) {
      assert.ok(dg.chapter, `${it.name} dungeon ${dg.place} missing chapter`);
      assert.ok(pm[dg.place], `${it.name} dungeon ${dg.place} missing placeMeta`);
    }
    for (const qu of obt.quests || []) {
      assert.ok(qu.chapter, `${it.name} quest ${qu.title} missing chapter`);
    }
  }

  // 统一武器评级与特效总表：106 把武器零重复合并（38 已评级 + 68 未评级），按兵种特效与评级联合筛选
  const unified = IL.buildUnifiedWeapons(catalog, data.weaponTiers);
  assert.equal(unified.length, 106);
  assert.equal(unified.filter(w => w.rated).length, 38);
  assert.equal(unified.filter(w => !w.rated).length, 68);
  // 骑兵有效/特效 29 件中同时包含已评级与未评级（且已评级排前）
  const cav = IL.filterUnifiedWeapons(unified, { effFilters: ["cavalry"] });
  assert.equal(cav.length, 29);
  assert.ok(cav.some(w => w.rated) && cav.some(w => !w.rated));
  assert.equal(cav[0].tier, "SS");
  // 重装 6 件中全部 6 件均已合并评级（战锤/柯雷尔的大锤/伏力萨/长戟 S，巨剑/斧枪 A）
  const arm = IL.filterUnifiedWeapons(unified, { effFilters: ["armored"] });
  assert.equal(arm.length, 6);
  assert.equal(IL.filterUnifiedWeapons(unified, { effFilters: ["armored"], onlySuperEff: true }).length, 2);
  // 评级胶囊「未评级」与「已评级」精确划分
  assert.equal(IL.filterUnifiedWeapons(unified, { weaponTier: "已评级" }).length, 38);
  assert.equal(IL.filterUnifiedWeapons(unified, { weaponTier: "未评级" }).length, 68);
  assert.equal(IL.filterUnifiedWeapons(unified, { weaponTier: "未评级", effFilters: ["cavalry"] }).length, 16);

  // 五域场景化新筛选器不变量校验（零空分类、全酒馆调制可见、阶段/已换筛选准确）
  assert.equal(IL.filterItemsCatalog(catalog, { group: "装备与饰品", subCat: "面具" }).length, 3);
  assert.equal(IL.filterItemsCatalog(catalog, { group: "武器", subCat: "枪" }).length, 26);

  for (const sc of IL.SHOP_CATEGORIES) {
    const r = IL.filterTowns(data.towns, sc, "");
    assert.ok(r.itemCount > 0, `SHOP_CATEGORIES 不应包含 0 命中的死分类: ${sc}`);
  }

  for (const bg of IL.BARTER_GROUPS) {
    const r = IL.filterBarter(data.barter, "全部", "", "全部", "全部", [], false, { group: bg.key });
    assert.ok(r.length > 0, `BARTER_GROUPS 不应包含 0 命中的死分组: ${bg.key}`);
  }
  const p1Barter = IL.filterBarter(data.barter, "全部", "", "全部", "全部", [], false, { part: "第1部" });
  const p3Barter = IL.filterBarter(data.barter, "全部", "", "全部", "全部", [], false, { part: "第3部" });
  assert.equal(p1Barter.length + p3Barter.length, data.barter.length);
  assert.equal(p3Barter.length, 5);
  const doneCnt = data.barter.filter(x => x.done).length;
  const openBarter = IL.filterBarter(data.barter, "全部", "", "全部", "全部", [], false, { hideDone: true });
  assert.equal(openBarter.length, data.barter.length - doneCnt);

  assert.equal(IL.filterTavernDrinks(data.tavernDrinks, "").length, 14);
  assert.ok(IL.filterTavernDrinks(data.tavernDrinks, "姬金").length >= 1);
  assert.ok(IL.filterTavernDrinks(data.tavernDrinks, "jjyc").length >= 1);
});

test("filterBarter/filterMaterials/filterTavernDrinks handle group, part, hideDone and pinyin cleanly", () => {
  const sample = [
    { cn: "斩马刀", type: "剑", part: "第1部", chapter: "第1部 第10章起", allHeroes: true, done: false },
    { cn: "必圣宝珠", type: "宝珠", part: "第3部", chapter: "第3部 救世篇", allHeroes: true, done: false },
    { cn: "雷电剑", type: "剑", part: "第1部", chapter: "第1部 第6章起", allHeroes: true, done: true },
  ];
  assert.equal(IL.filterBarter(sample, "全部", "", "全部", "全部", [], false, { group: "装备与饰品" }).length, 1);
  assert.equal(IL.filterBarter(sample, "全部", "", "全部", "全部", [], false, { part: "第3部" })[0].cn, "必圣宝珠");
  assert.equal(IL.filterBarter(sample, "全部", "", "全部", "全部", [], false, { hideDone: true }).length, 2);

  const mats = [
    {
      material: "巴谷",
      usedIn: [
        { cn: "雷电剑", type: "剑", allHeroes: true, done: true },
        { cn: "魅惑面具", type: "面具", allHeroes: true, done: false },
      ],
    },
  ];
  const m1 = IL.filterMaterials(mats, "全部", "", "全部", "全部", [], false, { hideDone: true });
  assert.equal(m1.length, 1);
  assert.equal(m1[0].usedIn.length, 1);
  assert.equal(m1[0].usedIn[0].cn, "魅惑面具");
  const m2 = IL.filterMaterials(mats, "全部", "", "全部", "全部", [], false, { group: "武器", hideDone: true });
  assert.equal(m2.length, 0);

  const drinks = [
    { cn: "姬金艾德", cost: "姬金鱼草 ×2", chapter: "第1部 第4章起", placeCn: "帝都鞑古席翁" },
    { cn: "特芙艾德", cost: "甜美利芙 ×1、特芙果 ×1", chapter: "第1部 酒馆兴行 Lv2 起", placeCn: "帝都鞑古席翁" },
  ];
  assert.equal(IL.filterTavernDrinks(drinks, "").length, 2);
  assert.equal(IL.filterTavernDrinks(drinks, "tfad")[0].cn, "特芙艾德");
  assert.equal(IL.filterTavernDrinks(drinks, "甜美利芙")[0].cn, "特芙艾德");
});
