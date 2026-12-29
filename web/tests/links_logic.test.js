const test = require("node:test");
const assert = require("node:assert/strict");
const LL = require("../js/core/links_logic.js");

const VALID_VIEWS = ["next", "plan", "past", "l45", "long", "opts", "mine", "meal", "explore", "items", "classes", "skills", "chars"];

const SAMPLE_REGISTRY = LL.buildEntityRegistry({
  characters: [
    { name: "迪托利希" },
    { name: "努蒂奴" },
    { name: "哥莱亚斯" },
    { name: "米迦艾拉" },
  ],
  classes: [
    { name: "重装步兵" },
    { name: "飞鸵兵" },
    { name: "轻步兵" },
    { name: "士兵" },
    { name: "弓箭手" },
  ],
  skills: [
    { name: "体格+" },
    { name: "重装移动术+1" },
    { name: "大防御" },
  ],
});

test("parseRouteHash parses bare tabs, deep-linked entity targets, and fallbacks safely", () => {
  assert.deepEqual(LL.parseRouteHash("", VALID_VIEWS, "next"), { view: "next", target: "" });
  assert.deepEqual(LL.parseRouteHash("#meal", VALID_VIEWS, "next"), { view: "meal", target: "" });
  assert.deepEqual(LL.parseRouteHash("#chars/%E8%BF%AA%E6%89%98%E5%88%A9%E5%B8%8C", VALID_VIEWS, "next"), {
    view: "chars",
    target: "迪托利希",
  });
  assert.deepEqual(LL.parseRouteHash("#skills/%E4%BD%93%E6%A0%BC%2B", VALID_VIEWS, "next"), {
    view: "skills",
    target: "体格+",
  });
  assert.deepEqual(LL.parseRouteHash("#classes/重装步兵", VALID_VIEWS, "next"), {
    view: "classes",
    target: "重装步兵",
  });
  // 非法视图回落到默认视图且清空 target
  assert.deepEqual(LL.parseRouteHash("#unknown/abc", VALID_VIEWS, "next"), { view: "next", target: "" });
  // 畸形 URI 编码不抛异常
  assert.deepEqual(LL.parseRouteHash("#chars/%E0%A4%A", VALID_VIEWS, "next"), { view: "chars", target: "%E0%A4%A" });
});

test("buildEntityHref round-trips with parseRouteHash for char, class, and skill", () => {
  for (const [kind, name] of [
    ["char", "迪托利希"],
    ["class", "重装步兵"],
    ["skill", "体格+"],
    ["skill", "重装移动术+1"],
  ]) {
    const href = LL.buildEntityHref(kind, name);
    const parsed = LL.parseRouteHash(href, VALID_VIEWS, "next");
    assert.equal(parsed.view, LL.ENTITY_VIEWS[kind]);
    assert.equal(parsed.target, name);
  }
});

test("resolveEntity resolves exact names, aliases, and parenthetical notes without dead links", () => {
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "char", "迪托利希"), "迪托利希");
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "char", "迪"), "迪托利希");
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "char", "哥莱亚斯（满好感）"), "哥莱亚斯");
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "class", "飞驼兵"), "飞鸵兵");
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "skill", "体格+"), "体格+");
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "class", "跳过"), null);
  assert.equal(LL.resolveEntity(SAMPLE_REGISTRY, "skill", "不存在的技能"), null);
});

test("renderEntityLink generates stable hyperlink for known entities and plain escaped text for unknown", () => {
  const htmlChar = LL.renderEntityLink(SAMPLE_REGISTRY, "char", "哥莱亚斯（满好感）");
  assert.match(htmlChar, /^<a href="#chars\/[^"]+" class="ent-link ent-char" data-ent-kind="char" data-ent-name="哥莱亚斯"/);
  assert.match(htmlChar, />哥莱亚斯<\/a>（满好感）$/);

  const htmlAlias = LL.renderEntityLink(SAMPLE_REGISTRY, "class", "飞驼兵");
  assert.match(htmlAlias, /data-ent-kind="class" data-ent-name="飞鸵兵"/);
  assert.match(htmlAlias, />飞驼兵<\/a>$/);

  const htmlMissing = LL.renderEntityLink(SAMPLE_REGISTRY, "class", "跳过<script>");
  assert.equal(htmlMissing, "跳过&lt;script&gt;");
});

test("linkifyClassText links multiple known classes longest-first and escapes surrounding text", () => {
  const html = LL.linkifyClassText(SAMPLE_REGISTRY, "轻步兵 / 重装步兵 -> 跳过");
  assert.match(html, /data-ent-kind="class" data-ent-name="轻步兵"/);
  assert.match(html, /data-ent-kind="class" data-ent-name="重装步兵"/);
  assert.match(html, /-&gt; 跳过$/);
});

test("bilingual registry resolves English names, renders bilingual spans, and omits native title on skills", () => {
  const reg = LL.buildEntityRegistry({
    characters: [{ name: "迪托利希", enName: "Dietrich" }],
    classes: [{ name: "剑客", enName: "Myrmidon" }],
    skills: [{ name: "体格+", enName: "Build+" }],
  });
  assert.equal(LL.resolveEntity(reg, "char", "dietrich"), "迪托利希");
  assert.equal(LL.resolveEntity(reg, "class", "Myrmidon"), "剑客");
  assert.equal(LL.resolveEntity(reg, "skill", "BUILD+"), "体格+");
  assert.equal(LL.getEntityEnName(reg, "char", "迪"), "Dietrich");
  assert.equal(LL.getEntityEnName(reg, "class", "剑客"), "Myrmidon");

  // Inline references default to Chinese-only; char links omit native title so #charHoverCard does not overlap
  const chInline = LL.renderEntityLink(reg, "char", "迪托利希");
  assert.match(chInline, />迪托利希<\/a>$/);
  assert.doesNotMatch(chInline, /\stitle=/, "角色链接默认不输出原生 title 以免与全局 #charHoverCard 冲突");

  // Encyclopedias and card headers explicitly opt in with bilingual: true
  const chCard = LL.renderEntityLink(reg, "char", "迪托利希", { bilingual: true });
  assert.match(chCard, />迪托利希 <span class="ent-en">Dietrich<\/span><\/a>$/);

  const clsBreak = LL.renderEntityLink(reg, "class", "剑客", { bilingual: true, breakLine: true });
  assert.match(clsBreak, />剑客<br><span class="ent-en">Myrmidon<\/span><\/a>$/);

  const skInline = LL.renderEntityLink(reg, "skill", "体格+");
  assert.match(skInline, />体格\+<\/a>$/);
  assert.doesNotMatch(skInline, /\stitle=/, "技能链接默认不输出原生 title 以免与自定义 Hover 卡片冲突");

  const skCard = LL.renderEntityLink(reg, "skill", "体格+", { bilingual: true });
  assert.match(skCard, />体格\+ <span class="ent-en">Build\+<\/span><\/a>$/);

  const noBi = LL.renderEntityLink(reg, "char", "迪托利希", { label: "图鉴", bilingual: false });
  assert.match(noBi, />图鉴<\/a>$/);
});

test("class tier color-coding exposes data-cls-tier, tier badge classes, and hover tier hints", () => {
  const reg = LL.buildEntityRegistry({
    classes: [
      { name: "平民", tier: "基础", enName: "Commoner" },
      { name: "斗士", tier: "初级", enName: "Gladiator" },
      { name: "猎兵", tier: "初级", enName: "Hunter" },
      { name: "恶棍", tier: "中级", enName: "Rogue" },
      { name: "战车兵", tier: "中级", enName: "Charioteer" },
      { name: "铁甲骑兵", tier: "上级", enName: "Iron Knight" },
    ],
  });
  assert.equal(LL.getClassTier(reg, "平民"), "基础");
  assert.equal(LL.getClassTier(reg, "斗士"), "初级");
  assert.equal(LL.getClassTier(reg, "恶棍"), "中级");
  assert.equal(LL.getClassTier(reg, "铁甲骑兵"), "上级");
  assert.equal(LL.getClassTierCode("基础"), "base");
  assert.equal(LL.getClassTierCode("初级"), "basic");
  assert.equal(LL.getClassTierCode("中级"), "mid");
  assert.equal(LL.getClassTierCode("上级"), "adv");

  const basicHtml = LL.renderEntityLink(reg, "class", "斗士", { tierBadge: true });
  assert.match(basicHtml, /class="ent-link ent-class cls-tier-badge cls-t-basic"/);
  assert.match(basicHtml, /data-cls-tier="初级"/);
  assert.match(basicHtml, /title="查看职业图鉴：斗士（初级） \(Gladiator\)"/);

  const midHtml = LL.renderEntityLink(reg, "class", "恶棍", { tierBadge: true });
  assert.match(midHtml, /class="ent-link ent-class cls-tier-badge cls-t-mid"/);
  assert.match(midHtml, /data-cls-tier="中级"/);

  const advHtml = LL.renderEntityLink(reg, "class", "铁甲骑兵", { tierBadge: true });
  assert.match(advHtml, /class="ent-link ent-class cls-tier-badge cls-t-adv"/);
  assert.match(advHtml, /data-cls-tier="上级"/);

  const multiHtml = LL.linkifyClassText(reg, "猎兵 / 斗士 -> 战车兵", { tierBadge: true });
  assert.match(multiHtml, /cls-t-basic" data-ent-kind="class" data-ent-name="猎兵"/);
  assert.match(multiHtml, /cls-t-basic" data-ent-kind="class" data-ent-name="斗士"/);
  assert.match(multiHtml, /cls-t-mid" data-ent-kind="class" data-ent-name="战车兵"/);
});
