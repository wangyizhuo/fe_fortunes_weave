const test = require("node:test");
const assert = require("node:assert/strict");
const SL = require("../js/core/skills_logic.js");

const SAMPLE_SKILLS = [
  {
    name: "传送",
    enName: "Warp",
    category: "白魔术",
    categories: ["白魔术"],
    discipline: "白魔术",
    disciplines: ["白魔术"],
    scope: "common_learn",
    scopeLabel: "通用（8 人熟练度）",
    rating: "S",
    effect: "Moves an ally to a space within 5 spaces.",
    review: "顶级战略白魔法",
    classSources: [],
    charSources: [{ char: "凯伊", recruited: false, how: "白魔术 S" }],
    recruitedOwners: [],
  },
  {
    name: "秘传·落燕+",
    enName: "Secret Swallow+",
    category: "战技",
    categories: ["战技"],
    discipline: "剑术",
    disciplines: ["剑术"],
    scope: "unique",
    scopeLabel: "角色特有（唯一）",
    rating: "S",
    effect: "High-tier sword art.",
    review: "迪托利希专属",
    classSources: [],
    charSources: [{ char: "迪托利希", recruited: true, how: "剑术 S" }],
    recruitedOwners: ["迪托利希"],
  },
  {
    name: "大反击",
    enName: "Great Counter",
    category: "职业精通",
    categories: ["职业精通"],
    discipline: "职业",
    disciplines: ["职业"],
    scope: "common_class",
    scopeLabel: "通用（职业精通/固有）",
    rating: "A",
    effect: "If foe attacks first, grants Atk +3.",
    review: "重装精通",
    classSources: [{ cls: "重装步兵", tier: "中级", how: "精通" }],
    charSources: [],
    recruitedOwners: [],
  },
  {
    name: "飞行战斗术",
    enName: "Aerial Combat",
    category: "熟练度特技",
    categories: ["熟练度特技"],
    discipline: "飞行术",
    disciplines: ["飞行术"],
    scope: "common_learn",
    scopeLabel: "通用（12 人熟练度）",
    rating: "C",
    effect: "Grants Hit/Avo when flying.",
    review: "收益偏低",
    unitTypes: ["飞行"],
    classSources: [],
    charSources: [{ char: "伊欧", recruited: true, how: "飞行术 C" }],
    recruitedOwners: ["伊欧"],
  },
  {
    name: "重装移动术+1",
    enName: "Armored Mobility+1",
    category: "熟练度特技",
    categories: ["熟练度特技"],
    discipline: "重装术",
    disciplines: ["重装术"],
    scope: "common_learn",
    scopeLabel: "角色表限定（16/63 人熟练度）",
    rating: "A",
    effect: "[Armored] Grants Mov+1 (+2).",
    review: "重装限定生效",
    unitTypes: ["重装"],
    classSources: [],
    charSources: [{ char: "努蒂奴", recruited: true, how: "重装术 A" }],
    recruitedOwners: ["努蒂奴"],
  },
  {
    name: "穿铠",
    enName: "Armor Piercer",
    category: "战技",
    categories: ["战技"],
    discipline: "剑术",
    disciplines: ["剑术"],
    scope: "common_learn",
    scopeLabel: "角色表限定（12/63 人熟练度）",
    rating: "B",
    effect: "Effective against armor.",
    review: "对重装特攻，但任意兵种都能用",
    unitTypes: [],
    classSources: [],
    charSources: [{ char: "迪托利希", recruited: true, how: "剑术 C" }],
    recruitedOwners: ["迪托利希"],
  },
];

test("filterSkills filters by rating, scope, discipline, recruited and query", () => {
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { rating: "S" }).length, 2);
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { scope: "unique" }).map(s => s.name).join(","), "秘传·落燕+");
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { scope: "common_class" }).map(s => s.name).join(","), "大反击");
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { scope: "common" }).length, 5);
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { discipline: "白魔术" }).map(s => s.name).join(","), "传送");
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { onlyRecruited: true }).length, 5);
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { query: "重装步兵" }).map(s => s.name).join(","), "大反击");
  assert.equal(SL.filterSkills(SAMPLE_SKILLS, { query: "warp" }).map(s => s.name).join(","), "传送");
});

test("filterSkills filters by unitTypes checkboxes without confusing Effective-vs-armor", () => {
  assert.deepEqual(
    SL.filterSkills(SAMPLE_SKILLS, { unitTypes: ["重装"] }).map(s => s.name),
    ["重装移动术+1"]
  );
  assert.deepEqual(
    SL.filterSkills(SAMPLE_SKILLS, { unitTypes: ["重装", "飞行"] }).map(s => s.name),
    ["飞行战斗术", "重装移动术+1"]
  );
  const unrestricted = SL.filterSkills(SAMPLE_SKILLS, { unitTypes: ["无限制"] }).map(s => s.name);
  assert.ok(unrestricted.includes("穿铠"));
  assert.ok(unrestricted.includes("传送"));
  assert.ok(!unrestricted.includes("重装移动术+1"));
});

test("filterSkillChars filters by group, strengthTier, and skill keyword", () => {
  const chars = [
    {
      name: "迪托利希", enName: "Dietrich", recruited: true, dietrichRoute: true, strengthTier: "S", pserTier: "T0", role: "必杀战神主角",
      recruitRoutes: {
        凯伊: { recruitable: false, auto: false, condition: "不可招募" },
        迪托利希: { recruitable: true, auto: true, difficulty: "自动加入", condition: "迪托利希篇开始时加入" },
        赛奥朵拉: { recruitable: false, auto: false, condition: "不可招募" },
        蕾达: { recruitable: false, auto: false, condition: "不可招募" },
      },
      matrix: { 剑术: [{ name: "秘传·落燕+" }] },
    },
    {
      name: "凯伊", enName: "Cai", recruited: false, dietrichRoute: false, strengthTier: "S", pserTier: "T0", role: "高机动双刀主",
      recruitRoutes: {
        凯伊: { recruitable: true, auto: true, difficulty: "自动加入", condition: "凯伊篇开始时加入" },
        迪托利希: { recruitable: false, auto: false, condition: "不可招募" },
        赛奥朵拉: { recruitable: false, auto: false, condition: "不可招募" },
        蕾达: { recruitable: false, auto: false, condition: "不可招募" },
      },
      matrix: { 白魔术: [{ name: "传送" }] },
    },
    {
      name: "米迦艾拉", enName: "Mikaela", recruited: true, dietrichRoute: true, strengthTier: "A", pserTier: "T1", role: "物理前排",
      recruitRoutes: {
        凯伊: { recruitable: true, auto: false, renown: 5, support: 3, difficulty: "易", condition: "3000G" },
        迪托利希: { recruitable: true, auto: true, difficulty: "自动加入", condition: "第 4 章事件战「与马吉迪战斗」后加入" },
        赛奥朵拉: { recruitable: true, auto: false, renown: 8, support: 3, difficulty: "难", condition: "3000G" },
        蕾达: { recruitable: true, auto: false, renown: 6, support: 3, difficulty: "中", condition: "3000G" },
      },
      matrix: {},
    },
    { name: "蕾达", enName: "Leda", recruited: false, dietrichRoute: false, strengthTier: "SS", pserTier: "T0", role: "圣焰跳舞再动", matrix: {} },
  ];
  assert.equal(SL.filterSkillChars(chars, { group: "recruited" }).length, 2);
  assert.equal(SL.filterSkillChars(chars, { group: "kai" }).map(c => c.name).join(","), "凯伊,米迦艾拉");
  assert.equal(SL.filterSkillChars(chars, { group: "theodora" }).map(c => c.name).join(","), "米迦艾拉");
  assert.equal(SL.filterSkillChars(chars, { group: "all", query: "传送" }).map(c => c.name).join(","), "凯伊");
  assert.equal(SL.filterSkillChars(chars, { group: "all", query: "3000G" }).map(c => c.name).join(","), "米迦艾拉");
  // 单字搜「迪」不因招募说明误命中米迦艾拉
  assert.equal(SL.filterSkillChars(chars, { group: "recruited", query: "迪" }).map(c => c.name).join(","), "迪托利希");
  assert.equal(SL.filterSkillChars(chars, { group: "all", strengthTier: "SS" }).map(c => c.name).join(","), "蕾达");
  assert.equal(SL.filterSkillChars(chars, { group: "all", strengthTier: "S" }).length, 2);
});

test("formatGrowthEntries and formatRouteRecruitShort handle growth thresholds and four-route difficulty tones", () => {
  const g = SL.formatGrowthEntries({ hp: 55, str: 45, mag: 20, spd: 35, dex: 35, def: 45, res: 25, lck: 35, cha: 15 });
  assert.equal(g.length, 9);
  assert.equal(g[0].label, "HP");
  assert.equal(g[0].hi, true);
  assert.equal(g[2].lo, true);
  assert.equal(SL.formatRouteRecruitShort({ recruitable: false }).tone, "no");
  assert.equal(SL.formatRouteRecruitShort({ recruitable: true, auto: true, condition: "开局加入" }).tone, "auto");
  assert.equal(SL.formatRouteRecruitShort({ recruitable: true, auto: false, renown: 3, support: 2, difficulty: "", condition: "很易 800G" }).tone, "easy");
  assert.equal(SL.formatRouteRecruitShort({ recruitable: true, auto: false, renown: 3, support: 2, difficulty: "", condition: "很易 800G" }).badge, "很易·名3·支2");
  assert.equal(SL.formatRouteRecruitShort({ recruitable: true, auto: false, renown: 10, support: 3, difficulty: "极难", condition: "8000G" }).tone, "vhard");
});

test("summarizeSkills counts ratings, scopes, and unitTypes accurately", () => {
  const s = SL.summarizeSkills(SAMPLE_SKILLS);
  assert.equal(s.total, 6);
  assert.equal(s.byRating.S, 2);
  assert.equal(s.byRating.A, 2);
  assert.equal(s.byRating.B, 1);
  assert.equal(s.byRating.C, 1);
  assert.equal(s.byScope.unique, 1);
  assert.equal(s.byScope.common_class, 1);
  assert.equal(s.byUnitType["重装"], 1);
  assert.equal(s.byUnitType["飞行"], 1);
  assert.equal(s.byUnitType["无限制"], 4);
});

test("groupCharSourcesByCondition groups by learn condition ordered D->C->B with recruited first", () => {
  const grouped = SL.groupCharSourcesByCondition([
    { char: "米迦艾拉", recruited: true, how: "重装术 B", discipline: "重装术", rank: "B" },
    { char: "凯伊", recruited: false, how: "重装术 C", discipline: "重装术", rank: "C" },
    { char: "努蒂奴", recruited: true, how: "重装术 C", discipline: "重装术", rank: "C" },
    { char: "妮涅", recruited: false, how: "重装术 D", discipline: "重装术", rank: "D" },
  ]);
  assert.deepEqual(grouped.map(g => g.condition), ["重装术 D", "重装术 C", "重装术 B"]);
  assert.deepEqual(grouped[1].chars.map(c => c.char), ["努蒂奴", "凯伊"]);
});

test("countCharsByStrength, bucketSkillRank, and isRankUnlocked work accurately", () => {
  const counts = SL.countCharsByStrength([
    { name: "迪托利希", strengthTier: "S" },
    { name: "艾丝梅拉尔达", strengthTier: "S" },
    { name: "米迦艾拉", strengthTier: "A" },
  ]);
  assert.equal(counts.total, 3);
  assert.equal(counts.S, 2);
  assert.equal(counts.A, 1);
  assert.equal(counts.SS, 0);

  assert.equal(SL.bucketSkillRank("D"), "D");
  assert.equal(SL.bucketSkillRank("C+"), "C");
  assert.equal(SL.bucketSkillRank("B+"), "B");
  assert.equal(SL.bucketSkillRank("A"), "A");
  assert.equal(SL.bucketSkillRank("S"), "S");
  assert.equal(SL.bucketSkillRank("S+"), "S+");
  assert.equal(SL.bucketSkillRank("Lv45"), "S+");

  assert.equal(SL.isRankUnlocked("B", "C+"), true);
  assert.equal(SL.isRankUnlocked("C", "C"), true);
  assert.equal(SL.isRankUnlocked("E", "C"), false);
});

test("formatSkillParams, formatUnitTypeLabel, isDisplayableDiscipline and boilerplate note exclusion", () => {
  assert.equal(
    SL.formatSkillParams({ mt: "+5", hit: "+10", crit: "+20", rng: "1-2", uses: "4" }),
    "威力 +5 · 命中 +10 · 必杀 +20 · 射程 1-2 · 次数 4"
  );
  assert.equal(SL.formatSkillParams(null), "");
  assert.equal(SL.formatUnitTypeLabel("重装"), "限 重装");
  assert.equal(SL.formatUnitTypeLabel("仅限本职业"), "限 本职业");
  assert.equal(SL.isDisplayableDiscipline("剑术"), true);
  assert.equal(SL.isDisplayableDiscipline("职业"), false);
  assert.equal(SL.isDisplayableDiscipline("角色"), false);

  // Searching "迪" must NOT match boilerplate "迪线" inside ch.note
  const chars = [
    { name: "迪托利希", recruited: true, note: "迪线主角", matrix: {} },
    { name: "伊欧", recruited: true, note: "迪线高机动骑飞", matrix: {}, joinEquipment: [{ item: "铁枪", levelText: "Lv12-29" }] },
  ];
  assert.deepEqual(SL.filterSkillChars(chars, { group: "recruited", query: "迪" }).map(c => c.name), ["迪托利希"]);
  assert.deepEqual(SL.filterSkillChars(chars, { group: "recruited", query: "铁枪" }).map(c => c.name), ["伊欧"]);
});

test("common_rank universal helpers filterCharMatrix and getCharHighlightSkills work accurately", () => {
  const mixedSkills = [
    ...SAMPLE_SKILLS,
    {
      name: "骑士的感觉", enName: "Knightly Senses", category: "熟练度特技", categories: ["熟练度特技"],
      discipline: "马术", disciplines: ["马术"], scope: "common_rank", scopeLabel: "全员通用（熟练度 · 可骑乘 59/63 人）",
      rating: "C", effect: "敌方使用枪时回避+10", classSources: [], charSources: [{ char: "露露蒂雅", recruited: false, how: "马术 D" }],
      recruitedOwners: [],
    },
  ];
  assert.equal(SL.filterSkills(mixedSkills, { scope: "common_rank" }).map(s => s.name).join(","), "骑士的感觉");
  assert.equal(SL.filterSkills(mixedSkills, { scope: "common" }).length, 6);
  assert.equal(SL.summarizeSkills(mixedSkills).byScope.common_rank, 1);

  const ludiaMatrix = {
    剑术: [
      { name: "刚击", rank: "D", rating: "B", scope: "common_learn", universal: false },
      { name: "剑术的奥妙", rank: "S+", rating: "S", scope: "common_rank", universal: true },
    ],
    黑魔术: [
      { name: "托隆", rank: "A", rating: "S", scope: "common_learn", universal: false },
    ],
    马术: [
      { name: "骑士的感觉", rank: "D", rating: "C", scope: "common_rank", universal: true },
      { name: "骑士先阵", rank: "C+", rating: "C", scope: "common_rank", universal: true },
    ],
  };
  const shownAll = SL.filterCharMatrix(ludiaMatrix, ["剑术", "黑魔术", "马术"], { hideUniversal: false });
  assert.deepEqual(shownAll.activeDiscs, ["剑术", "黑魔术", "马术"]);
  assert.equal(shownAll.universalCount, 3);
  assert.equal(shownAll.uniqueCount, 2);

  const onlyDiff = SL.filterCharMatrix(ludiaMatrix, ["剑术", "黑魔术", "马术"], { hideUniversal: true });
  assert.deepEqual(onlyDiff.activeDiscs, ["剑术", "黑魔术"]);
  assert.deepEqual(onlyDiff.filteredMatrix["剑术"].map(x => x.name), ["刚击"]);
  assert.equal(onlyDiff.filteredMatrix["马术"], undefined);

  const hi = SL.getCharHighlightSkills(ludiaMatrix, ["剑术", "黑魔术", "马术"]);
  assert.deepEqual(hi.map(x => x.name), ["托隆"]);
});

test("summarizeCharRecruitQuests summarizes battle/peace/mixed/paralogue quests accurately", () => {
  assert.deepEqual(SL.summarizeCharRecruitQuests([]), {
    count: 0,
    hasQuests: false,
    battleCount: 0,
    noBattleCount: 0,
    variesCount: 0,
    badgeText: "",
    tone: "none",
  });

  const jester = SL.summarizeCharRecruitQuests([
    { title: "杰斯塔的要求", kind: "招募任务", needBattle: true },
    { title: "杰斯塔的要求2", kind: "招募任务", needBattle: true },
    { title: "杰斯塔的要求3", kind: "招募任务", needBattle: true },
  ]);
  assert.equal(jester.count, 3);
  assert.equal(jester.battleCount, 3);
  assert.equal(jester.tone, "battle");
  assert.equal(jester.badgeText, "3步任务 · ⚔️全需战(3)");

  const olympia = SL.summarizeCharRecruitQuests([
    { title: "奥琳琵娅的要求", kind: "招募任务", needBattle: false },
    { title: "奥琳琵娅的要求2", kind: "招募任务", needBattle: false },
    { title: "奥琳琵娅的要求3", kind: "招募任务", needBattle: "route_varies" },
  ]);
  assert.equal(olympia.count, 3);
  assert.equal(olympia.noBattleCount, 2);
  assert.equal(olympia.variesCount, 1);
  assert.equal(olympia.tone, "mixed");
  assert.equal(olympia.badgeText, "3步任务 · 🔍/⚔️按线而异");

  const ludia = SL.summarizeCharRecruitQuests([
    { title: "露露蒂雅的要求", kind: "招募任务", needBattle: false },
  ]);
  assert.equal(ludia.tone, "peace");
  assert.equal(ludia.badgeText, "招募任务 · 🔍免战");

  const diego = SL.summarizeCharRecruitQuests([
    { title: "欧露赫露外传 · 欧露赫露的牵挂", kind: "外传", needBattle: true },
  ]);
  assert.equal(diego.tone, "battle");
  assert.equal(diego.badgeText, "欧露赫露外传 · ⚔️需战斗");
});

test("filterSkillChars matches recruitment quest titles, battle labels, and route destinations", () => {
  const chars = [
    {
      name: "杰斯塔",
      recruited: false,
      matrix: {},
      recruitQuests: [
        {
          title: "杰斯塔的要求2",
          kind: "招募任务",
          battleLabel: "⚔️ 需战斗（凯伊线地点不同）",
          destinations: [
            { routes: ["迪托利希"], place: "塞多堡垒", detail: "击败尸狱的杜南佐" },
            { routes: ["凯伊"], place: "瓦卢哈拉矿山", detail: "击败尸狱的杜南佐" },
          ],
        },
      ],
    },
    {
      name: "露露蒂雅",
      recruited: false,
      matrix: {},
      recruitQuests: [
        {
          title: "露露蒂雅的要求",
          kind: "招募任务",
          battleLabel: "💬 仅对话打听（免战）",
          destinations: [{ routes: ["迪托利希"], place: "卡里亚涅拉港", detail: "找船员打听情报" }],
        },
      ],
    },
  ];
  assert.deepEqual(SL.filterSkillChars(chars, { group: "all", query: "塞多堡垒" }).map(c => c.name), ["杰斯塔"]);
  assert.deepEqual(SL.filterSkillChars(chars, { group: "all", query: "瓦卢哈拉" }).map(c => c.name), ["杰斯塔"]);
  assert.deepEqual(SL.filterSkillChars(chars, { group: "all", query: "需战斗" }).map(c => c.name), ["杰斯塔"]);
  assert.deepEqual(SL.filterSkillChars(chars, { group: "all", query: "免战" }).map(c => c.name), ["露露蒂雅"]);
});



