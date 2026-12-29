const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const CHL = require("../js/core/char_hover_logic.js");
const LL = require("../js/core/links_logic.js");

test("redditTierClass 与 formatRedditTierLabel 规范映射全部 S+~D 梯队与未上榜状态", () => {
  assert.equal(CHL.redditTierClass("S+"), "rd-sp");
  assert.equal(CHL.redditTierClass("A+"), "rd-ap");
  assert.equal(CHL.redditTierClass("B"), "rd-b");
  assert.equal(CHL.redditTierClass("C+"), "rd-cp");
  assert.equal(CHL.redditTierClass("D"), "rd-d");
  assert.equal(CHL.redditTierClass(""), "rd-none");

  assert.equal(CHL.formatRedditTierLabel("S+", 2), "Reddit S+ #2");
  assert.equal(CHL.formatRedditTierLabel("A+", 9, { prefix: false }), "A+ #9");
  assert.equal(CHL.formatRedditTierLabel("", null), "");
  assert.equal(CHL.formatRedditTierLabel("", null, { showUnranked: true }), "Reddit 未上榜");
});

test("resolveCharEntry 支持中文全名、英文名、括号附注与 URL 编码串", () => {
  const skillsChars = [
    { name: "迪托利希", enName: "Dietrich", strengthTier: "S", pserTier: "T0", redditTier: "S+", redditRank: 2 },
    { name: "奇洛伊卡", enName: "Kiroc", strengthTier: "A", pserTier: "T1.5", redditTier: "A", redditRank: 21 },
  ];
  const routeChars = [
    { name: "迪托利希", tier: "P0", level: 31, curClass: "剑客" },
  ];
  const reg = LL.buildEntityRegistry({ characters: skillsChars });

  const r1 = CHL.resolveCharEntry("迪托利希", skillsChars, routeChars, reg, LL);
  assert.equal(r1.canonName, "迪托利希");
  assert.equal(r1.charObj.redditTier, "S+");
  assert.equal(r1.routeObj.level, 31);

  const r2 = CHL.resolveCharEntry("Kiroc", skillsChars, routeChars, reg, LL);
  assert.equal(r2.canonName, "奇洛伊卡");
  assert.equal(r2.charObj.redditRank, 21);

  const r3 = CHL.resolveCharEntry(encodeURIComponent("迪托利希"), skillsChars, routeChars, reg, LL);
  assert.equal(r3.canonName, "迪托利希");

  const r4 = CHL.resolveCharEntry("奇洛伊卡（满好感）", skillsChars, routeChars, reg, LL);
  assert.equal(r4.canonName, "奇洛伊卡");
});

test("buildCharHoverModel 完整组装独有特技、多源 Tier List（综合/憨色/Reddit）、成长率与迪线实机状态", () => {
  const charObj = {
    name: "奇洛伊卡",
    enName: "Kiroc",
    role: "高速暴虐物攻",
    faction: "中立",
    startClass: "猎兵",
    recruited: true,
    dietrichRoute: true,
    strengthTier: "A",
    pserTier: "T1.5",
    redditTier: "A",
    redditRank: 21,
    redditNote: "Reddit 明显高看(A #21 vs T1.5)",
    dietrichPriority: "P1",
    defaultPriority: "P1",
    priorityNote: "双优强核定为 P1",
    tierSummary: "高速暴虐物攻核",
    personalSkill: { name: "暴虐", text: "战斗时，若敌人处于异常状态，攻击力+3，必杀+10" },
    growth: { hp: 55, str: 40, mag: 15, spd: 55, dex: 50, def: 30, res: 15, lck: 30, cha: 25 },
    growthTotal: 315,
    recruitRoutes: {
      "凯伊": { recruitable: true, status: "可招" },
      "迪托利希": { recruitable: true, status: "已招" },
      "赛奥朵拉": { recruitable: false, status: "不可" },
      "蕾达": { recruitable: true, status: "可招" },
    },
  };
  const routeChar = { name: "奇洛伊卡", tier: "P1", level: 21, curClass: "弓箭手" };
  const skillsList = [{ name: "暴虐", enName: "Cruelty", rating: "A", effect: "战斗时，若敌人处于异常状态，攻击力+3，必杀+10" }];

  const m = CHL.buildCharHoverModel(charObj, { routeChar, skillsList });
  assert.ok(m);
  assert.equal(m.name, "奇洛伊卡");
  assert.equal(m.enName, "Kiroc");
  assert.equal(m.priorityLabel, "迪线 P1");
  assert.equal(m.priorityTone, "r2");
  assert.equal(m.statusText, "迪线已招 Lv21 弓箭手");
  assert.equal(m.personalSkill.name, "暴虐");
  assert.equal(m.personalSkill.enName, "Cruelty");
  assert.equal(m.personalSkill.rating, "A");
  assert.match(m.personalSkill.text, /攻击力\+3/);
  assert.deepEqual(
    m.tierLists.map(x => [x.source, x.text]),
    [
      ["comprehensive", "综合 A"],
      ["pser", "憨色 T1.5"],
      ["reddit", "Reddit A #21"],
    ]
  );
  assert.equal(m.growth.total, 315);
  assert.equal(m.growth.stats.find(s => s.key === "spd").isHigh, true);
  assert.equal(m.growth.stats.find(s => s.key === "mag").isHigh, false);
  assert.equal(m.recruitChips.length, 4);
  assert.equal(m.detailHref, `#chars/${encodeURIComponent("奇洛伊卡")}`);
  assert.equal(m.hasFullCodex, true);

  // 未加载 skills.json 时，仅凭 routeChar 也能降级产出基础模型不崩溃
  const fallback = CHL.buildCharHoverModel(null, { routeChar: { ...routeChar, strengthTier: "A", pserTier: "T1.5", redditTier: "A", redditRank: 21 } });
  assert.ok(fallback);
  assert.equal(fallback.hasFullCodex, false);
  assert.equal(fallback.redditTier, "A");
});

test("真实 config/character_tiers.json 完整性：56 名 Reddit 角色完整入库且排位 1..56 连续无重复", () => {
  const tiersPath = path.join(__dirname, "..", "..", "config", "character_tiers.json");
  const data = JSON.parse(fs.readFileSync(tiersPath, "utf8"));
  const chars = data.characters || {};
  const ranked = Object.entries(chars)
    .filter(([, v]) => Boolean(v.redditTier))
    .map(([k, v]) => ({ name: k, tier: v.redditTier, rank: v.redditRank, note: v.redditNote }));
  assert.equal(ranked.length, 56, "Reddit Tier List 应完整录入 56 名角色");
  const ranks = ranked.map(x => x.rank).sort((a, b) => a - b);
  assert.deepEqual(ranks, Array.from({ length: 56 }, (_, i) => i + 1), "Reddit 榜内排位应严格为 1..56 连续无重复");
  for (const r of ranked) {
    assert.ok(CHL.REDDIT_TIER_ORDER.includes(r.tier), `非法 Reddit 梯队: ${r.name}=${r.tier}`);
    assert.ok(r.note && r.note.length >= 6, `角色 ${r.name} 应包含 Reddit 梯队简评`);
  }
  assert.equal(chars["救世主"].redditTier, "S+");
  assert.equal(chars["迪托利希"].redditTier, "S+");
  assert.equal(chars["蕾达"].redditTier, "S+");
  assert.equal(chars["艾丝梅拉尔达"].redditTier, "A+");
  assert.equal(chars["穆"].redditTier, "A+");
  assert.equal(chars["奥琳琵娅"].redditTier, "A+");
  assert.equal(chars["奇洛伊卡"].redditTier, "A");
  assert.equal(chars["媞雅拉"].redditTier, "A");
  assert.equal(chars["诺克裘拉"].redditTier, "B+");
  assert.equal(chars["法毕欧"].redditTier, "B");
  assert.equal(chars["米迦艾拉"].redditTier, "B");
  assert.equal(chars["哥莱亚斯"].redditTier, "B");
  assert.equal(chars["杨界"].redditTier, "B");
  assert.equal(chars["伊欧"].redditTier, "C+");
  assert.equal(chars["乌尔坦德"].redditTier, "C");
  assert.equal(chars["努蒂奴"].redditTier, "C");
  assert.equal(chars["班迪兹"].redditTier, "D");
});
