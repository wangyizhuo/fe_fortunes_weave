/* 模块 2：道具百科 / 材料反查 / 旺达尔商会以物易物 / 城镇商店 / 武器评级（参考 Anna's Notebook 独立道具页设计） */
(function (root) {
  const U = root.FE.utils;
  const IL = root.FE.itemsLogic;
  const PL = root.FE.placeLinksLogic;

  const STAT_LABELS = {
    rank: "熟练度",
    might: "威力",
    hit: "命中",
    crit: "必杀",
    avo: "回避",
    range: "射程",
    weight: "重量",
    dur: "耐久",
    eff: "特效",
  };

  // 游戏内风格兵种特攻徽章 SVG 路径（18×18 锐利剪影，配合有效×2 绿标 / 特效×3 金星标 / 破冥府紫金标）
  const EFF_ICON_PATHS = {
    // 骑兵：战马侧影（经典火纹骑兵特攻图标）
    cavalry: `<path d="M13.6 3.1c-.9-.4-1.9-.2-2.7.3L9.8 2.2 8.7 3.8C6.6 4.7 4.9 6.6 4.4 9.1c-.2 1.1.1 2.2.6 3.1L4.2 15h9.6v-1.8H8.6c.4-1.3 1.4-2.4 2.7-2.7l1.8.4c1 .2 1.9-.6 1.9-1.6 0-.7-.4-1.3-1-1.6l-1.5-.7.5-1.1 1.4.4.6-1.3-1.4-1.9zm-3.4 2.8a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7z"/>`,
    // 重装：厚重塔盾与铆钉铁甲纹章
    armored: `<path d="M9 1.8 3.2 4.1v4.7c0 3.7 2.5 6.4 5.8 7.5 3.3-1.1 5.8-3.8 5.8-7.5V4.1L9 1.8zm0 2 3.9 1.5v3.5c0 2.5-1.6 4.5-3.9 5.5-2.3-1-3.9-3-3.9-5.5V5.3L9 3.8zm-1.1 1.8v2.6H5.9v1.7h2v2.7h2.2V9.9h2V8.2h-2V5.6H7.9z"/>`,
    // 飞行：天马 / 飞龙展翼剪影
    flying: `<path d="M15.4 3.2c-3.3.3-6.5 1.8-8.9 4.3-1.6 1.7-2.8 3.8-3.5 6.1l1.9.9c.7-1.4 1.8-2.5 3.2-3.2-.6 1.2-.8 2.4-.7 3.5l2.1-.6c.5-1.7 1.6-3.1 3.1-4.1-.5 1.1-.6 2.1-.4 3l1.9-.9c.8-2.6 1.3-5.6 1.3-9z"/>`,
    // 兽：野兽利爪与兽瞳纹章
    beast: `<path d="M4.6 9.9c-.8 0-1.5-.8-1.5-1.9S3.8 6 4.6 6s1.5.9 1.5 2-.7 1.9-1.5 1.9zm2.7-2.6c-.9 0-1.6-1-1.6-2.2S6.4 3 7.3 3s1.6 1 1.6 2.1-.7 2.2-1.6 2.2zm3.4 0c-.9 0-1.6-1-1.6-2.2S9.8 3 10.7 3s1.6 1 1.6 2.1-.7 2.2-1.6 2.2zm2.7 2.6c-.8 0-1.5-.8-1.5-1.9s.7-2 1.5-2 1.5.9 1.5 2-.7 1.9-1.5 1.9zM9 15.2c-2.6 0-4.4-1.3-4.4-3 0-1.2.9-2.2 2.2-2.7.7-.3 1.4-.5 2.2-.5s1.5.2 2.2.5c1.3.5 2.2 1.5 2.2 2.7 0 1.7-1.8 3-4.4 3z"/>`,
    // 破冥府加护：圣光破印星徽
    noboon: `<path d="M9 1.5 10.9 6l4.9.4-3.7 3.2 1.2 4.8L9 11.8l-4.3 2.6 1.2-4.8-3.7-3.2L7.1 6 9 1.5zm0 3.7L7.9 7.6l-2.6.2 2 1.7-.6 2.5L9 10.6l2.3 1.4-.6-2.5 2-1.7-2.6-.2L9 5.2z"/>`,
  };

  const EFF_SHORT_ONE = {
    cavalry: "骑",
    armored: "重",
    flying: "飞",
    beast: "兽",
    noboon: "破冥",
  };

  function renderEffIconSvg(targetKey, cls) {
    const path = EFF_ICON_PATHS[targetKey] || EFF_ICON_PATHS.noboon;
    const c = cls ? `weff-svg ${cls}` : "weff-svg";
    return `<svg class="${c}" viewBox="0 0 18 18" width="14" height="14" fill="currentColor" aria-hidden="true">${path}</svg>`;
  }

  function renderEffBadges(effList, opts) {
    if (!Array.isArray(effList) || !effList.length) return "";
    const o = opts || {};
    const full = Boolean(o.full);
    const items = effList.map(e => {
      const tk = e.target || "cavalry";
      const tier = e.tier || "eff";
      const isSuper = tier === "effplus";
      const isNoboon = tier === "noboon";
      const cls = isSuper ? "weff-badge tier-effplus" : (isNoboon ? "weff-badge tier-noboon" : "weff-badge tier-eff");
      const title = e.label || e.short || "";
      const star = isSuper ? `<span class="weff-star" aria-hidden="true">✦</span>` : "";
      const txt = full
        ? `${U.esc(e.label || e.short || "")}`
        : (isNoboon ? "破冥府" : `${U.esc(EFF_SHORT_ONE[tk] || tk)}×${e.mult || 2}`);
      return `<span class="${cls}" data-eff-target="${U.esc(tk)}" data-eff-tier="${U.esc(tier)}" title="${U.esc(title)}">${renderEffIconSvg(tk)}${star}<span class="weff-txt">${txt}</span></span>`;
    }).join("");
    return `<span class="weff-strip${full ? " full" : ""}">${items}</span>`;
  }

  function itemHref(nameOrId) {
    return `#items/${encodeURIComponent(String(nameOrId || "").trim())}`;
  }

  function charHref(name) {
    return `#chars/${encodeURIComponent(String(name || "").trim())}`;
  }

  function renderItemLink(name, q, opts) {
    const o = opts || {};
    const raw = String(name || "").trim();
    if (!raw) return "";
    const target = o.target || raw;
    const inner = q ? IL.highlightMatch(raw, q) : U.esc(raw);
    const cls = o.cls ? `item-link ${o.cls}` : "item-link";
    return `<a href="${U.esc(itemHref(target))}" class="${U.esc(cls)}" title="查看道具详情：${U.esc(raw)}">${inner}</a>`;
  }

  function renderCharLink(name) {
    const raw = String(name || "").trim();
    if (!raw) return "";
    return `<a href="${U.esc(charHref(raw))}" class="ent-link ent-char" data-ent-kind="char" data-ent-name="${U.esc(raw)}">${U.esc(raw)}</a>`;
  }

  /**
   * 渲染全站统一地点双链 + 地图缩略图 Hovercard（优先用 placeLinksLogic 产出 .pl-ref 芯片，
   * 悬停即弹出 240×160 本地大地图裁剪缩略图，点击一键定位本站地图或跳转 fireemblem.top）。
   */
  function renderPlaceChip(placeReg, placeUrls, placeCn, label, opts) {
    const p = String(placeCn || "").trim();
    const disp = label || p;
    if (!p) return U.esc(disp);
    const pl = PL && placeReg ? PL.resolvePlace(placeReg, p) : null;
    if (pl && PL && typeof PL.renderPlaceChipHtml === "function") {
      return PL.renderPlaceChipHtml(placeReg, pl, disp, { scope: "explore", thumb: true, ...(opts || {}) });
    }
    const url = (placeUrls && placeUrls[p]) || "";
    if (!url) return U.esc(disp);
    return `${U.esc(disp)} <a href="${U.esc(url)}" class="item-map-a" target="_blank" rel="noopener" title="在 fireemblem.top 大地图定位 ${U.esc(p)}">地图↗</a>`;
  }

  function linkifyNotePlaces(placeReg, text, q) {
    const s = String(text || "").trim();
    if (!s) return "";
    if (!q && PL && placeReg && typeof PL.linkifyPlacesInText === "function") {
      return PL.linkifyPlacesInText(placeReg, s, { scope: "explore", thumb: true });
    }
    return q ? IL.highlightMatch(s, q) : U.esc(s);
  }

  function renderHeroBadge(allHeroes, heroBadge) {
    const txt = String(heroBadge || (allHeroes ? "全部主角" : "限定路线")).trim();
    const isAll = allHeroes !== false && txt.startsWith("全部主角");
    const cls = isAll ? "hero-badge hero-all" : "hero-badge hero-limit";
    return `<span class="${cls}">${U.esc(txt)}</span>`;
  }

  function renderChapterTag(chapter) {
    const ch = String(chapter || "").trim();
    if (!ch) return `<span class="hint">—</span>`;
    const isP3 = ch.startsWith("第3部");
    return `<span class="item-ch-tag${isP3 ? " p3" : ""}">${U.esc(ch)}</span>`;
  }

  function renderWeaponTierBadge(tier, reason, forge) {
    if (!tier) return "";
    const tip = [
      `最强武器榜 ${tier} 级${forge ? "（" + forge + "）" : ""}`,
      reason || "",
    ].filter(Boolean).join(" · ");
    return `<span class="ctier ctier-${U.esc(tier)}" title="${U.esc(tip)}">${U.esc(tier)}</span> `;
  }

  function renderMaterialsLinks(materials, fallbackCost, q) {
    if (Array.isArray(materials) && materials.length) {
      return materials.map(m =>
        `<span class="item-mat-chip">${renderItemLink(m.material, q)}<span class="item-mat-qty">×${m.qty}</span></span>`
      ).join(" ");
    }
    return IL.highlightMatch(fallbackCost || "", q);
  }

  function renderItemDetailPage(item, D, state, placeReg) {
    const placeUrls = D.placeUrls || {};
    const mountsByFlavor = D.mountsByFlavor || {};
    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = (tid, lbl) => PM ? PM.renderCommentBtn(state, tid, lbl, { compact: true }) : "";

    const obt = item.obtain || {};
    const uses = item.uses || {};
    const barterFor = uses.barterFor || [];
    const tavernFor = uses.tavernFor || [];
    const questUses = uses.quests || [];
    const rebuildUses = uses.rebuild || [];
    const mountList = uses.mountFlavor ? (mountsByFlavor[uses.mountFlavor] || []) : [];
    const gifts = uses.gifts || null;

    const obtBarter = obt.barter || [];
    const obtTavern = obt.tavern || [];
    const obtShops = obt.shops || [];
    const obtMap = obt.map || [];
    const obtDungeons = obt.dungeons || [];
    const obtQuests = obt.quests || [];
    const obtJoin = obt.joinEquip || [];
    const obtOther = obt.other || [];

    const crossValNotes = obtBarter.map(b => b.crossVal).filter(Boolean);
    const crossValHtml = crossValNotes.length
      ? `<div class="item-cv-note"><b>🔍 多源交叉核验说明</b>：${crossValNotes.map(n => `<div>${U.esc(n)}</div>`).join("")}</div>`
      : "";

    // 武器兵种额外伤害大徽章 + 锻造/专属战技补充说明
    const effHeroHtml = (item.effectiveness && item.effectiveness.length) || item.forgeEff || item.artEff
      ? `<div class="item-eff-hero">
          ${(item.effectiveness && item.effectiveness.length) ? renderEffBadges(item.effectiveness, { full: true }) : ""}
          ${item.forgeEff ? `<span class="weff-extra-pill">🔨 ${U.esc(item.forgeEff)}</span>` : ""}
          ${item.artEff ? `<span class="weff-extra-pill">✨ ${U.esc(item.artEff)}</span>` : ""}
        </div>`
      : "";

    // 基础数值格子（eff 项直接内联游戏内图标徽章）
    const statsEntries = Object.entries(item.stats || {});
    const statsHtml = statsEntries.length
      ? `<div class="item-stat-grid">${statsEntries.map(([k, v]) =>
          `<div class="item-stat-box${k === "eff" ? " wide" : ""}"><span class="k">${U.esc(STAT_LABELS[k] || k)}</span><b>${k === "eff" && item.effectiveness && item.effectiveness.length ? renderEffBadges(item.effectiveness) : U.esc(v)}</b></div>`
        ).join("")}</div>`
      : "";

    // 顶部速览 KPI
    const kpiItems = [
      barterFor.length ? `<span class="item-kpi hi">🔄 可换商会装备 <b>${barterFor.length}</b> 件</span>` : "",
      tavernFor.length ? `<span class="item-kpi">🍺 酒馆调制 <b>${tavernFor.length}</b> 款</span>` : "",
      questUses.length ? `<span class="item-kpi hi">📌 任务 / 招募 <b>${questUses.length}</b> 项</span>` : "",
      rebuildUses.length ? `<span class="item-kpi">🏛 第3部重建 <b>${rebuildUses.length}</b> 处</span>` : "",
      gifts ? `<span class="item-kpi">🎁 礼物偏好 <b>${(gifts.love || []).length + (gifts.like || []).length}</b> 人</span>` : "",
      mountList.length ? `<span class="item-kpi">🐎 坐骑偏爱 <b>${mountList.length}</b> 种（${U.esc(uses.mountFlavor)}）</span>` : "",
      `<span class="item-kpi">📦 获取途径 <b>${item.obtainCnt || 0}</b> 处</span>`,
    ].filter(Boolean).join("");

    // Section 1: 能拿去旺达尔商会换什么
    const barterForHtml = (barterFor.length || tavernFor.length)
      ? `<section class="alerts" data-cmt-target="item:barterFor:${U.esc(item.name)}" data-cmt-label="道具 · ${U.esc(item.name)} · 可换什么">
          <div class="ct" style="align-items:center">
            <h2>🔄 能拿去旺达尔商会换什么（${barterFor.length} 项${tavernFor.length ? ` · 另酒馆调制 ${tavernFor.length} 款` : ""}）</h2>
            <span class="r">${cmtBtn(`item:barterFor:${item.name}`, `道具 · ${item.name} · 可换什么`)}</span>
          </div>
          ${barterFor.length ? `<div class="scroll"><table class="item-dt-tbl">
            <thead><tr><th>可换道具</th><th>分类</th><th class="n">需本道具</th><th>完整兑换配方</th><th>兑换地点（悬停看地图）</th><th>可换章节</th><th>可换主角</th></tr></thead>
            <tbody>${barterFor.map(x => `<tr>
              <td>${x.weaponTier ? renderWeaponTierBadge(x.weaponTier) : ""}<b>${renderItemLink(x.targetName)}</b></td>
              <td><span class="cat-pill">${U.esc(x.targetCat || "")}</span></td>
              <td class="n"><b>×${x.qty}</b></td>
              <td class="note">${U.esc(x.cost)}</td>
              <td class="note">${renderPlaceChip(placeReg, placeUrls, x.placeCn, `${x.placeCn} · 旺达尔商会`)}</td>
              <td class="note">${renderChapterTag(x.chapter)}</td>
              <td>${renderHeroBadge(x.allHeroes, x.heroBadge)}</td>
            </tr>`).join("")}</tbody>
          </table></div>` : ""}
          ${tavernFor.length ? `<div class="item-subblk">
            <h3>🍺 帝都酒馆调制用途（${tavernFor.length} 款）</h3>
            <div class="scroll"><table class="item-dt-tbl">
              <thead><tr><th>调制饮品</th><th class="n">需本道具</th><th>完整配方</th><th>解锁章节 / 兴行</th><th>可用主角</th></tr></thead>
              <tbody>${tavernFor.map(t => `<tr>
                <td><b>${renderItemLink(t.targetName)}</b></td>
                <td class="n"><b>×${t.qty}</b></td>
                <td class="note">${U.esc(t.cost)}</td>
                <td class="note">${renderChapterTag(t.chapter)}</td>
                <td>${renderHeroBadge(true, t.heroBadge)}</td>
              </tr>`).join("")}</tbody>
            </table></div>
          </div>` : ""}
        </section>`
      : "";

    // Section 2: 其他全部用途（任务 / 招募 / 重建 / 坐骑 / 礼物）
    const hasOtherUses = questUses.length || rebuildUses.length || mountList.length || gifts;
    const otherUsesHtml = `<section class="alerts" data-cmt-target="item:uses:${U.esc(item.name)}" data-cmt-label="道具 · ${U.esc(item.name)} · 用途">
      <div class="ct" style="align-items:center">
        <h2>📌 任务 · 招募 · 重建与其他用途</h2>
        <span class="r">${cmtBtn(`item:uses:${item.name}`, `道具 · ${item.name} · 用途`)}</span>
      </div>
      ${!hasOtherUses && !barterFor.length && !tavernFor.length
        ? `<p class="hint" style="margin:2px 0">本道具无任务缴纳、商会兑换材料或重建消耗用途（直接装备或消耗使用）。</p>`
        : (!hasOtherUses ? `<p class="hint" style="margin:2px 0">除上方商会/酒馆兑换外，无额外支线缴纳、重建或礼物用途。</p>` : "")}
      ${questUses.length ? `<div class="item-subblk">
        <h3>📜 支线任务与角色招募交涉（${questUses.length} 项）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>任务 / 招募</th><th>类型</th><th>具体需求</th><th>章节 / 时段</th><th>可用主角</th><th>报酬 / 结果</th></tr></thead>
          <tbody>${questUses.map(qu => `<tr>
            <td><b>${qu.char ? `招募 · ${renderCharLink(qu.char)}` : U.esc(qu.title)}</b></td>
            <td><span class="cat-pill">${U.esc(qu.kind)}</span></td>
            <td class="note">${linkifyNotePlaces(placeReg, qu.detail || "—", "")}</td>
            <td class="note">${renderChapterTag(qu.chapter)}</td>
            <td>${renderHeroBadge(qu.allHeroes, qu.heroBadge)}</td>
            <td class="note">${U.esc(qu.rewards || "—")}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>` : ""}
      ${rebuildUses.length ? `<div class="item-subblk">
        <h3>🏛 第 3 部据点 / 神殿重建需求（${rebuildUses.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>类别</th><th>重建地点（悬停看地图）</th><th>章节</th><th class="n">需本道具</th><th>完整所需材料</th></tr></thead>
          <tbody>${rebuildUses.map(rb => `<tr>
            <td><span class="cat-pill">${U.esc(rb.cat)}</span></td>
            <td>${renderPlaceChip(placeReg, placeUrls, rb.place)}</td>
            <td class="note">${renderChapterTag(rb.chapter || "第3部 救世篇")}</td>
            <td class="n"><b>×${rb.qty}</b></td>
            <td class="note">${U.esc(rb.allMats)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>` : ""}
      ${gifts ? `<div class="item-subblk">
        <h3>🎁 角色礼物喜好</h3>
        <div class="item-gift-rows">
          ${(gifts.love && gifts.love.length) ? `<div><span class="cat-pill">💖 最爱（${gifts.love.length} 人）</span> ${gifts.love.map(renderCharLink).join("、")}</div>` : ""}
          ${(gifts.like && gifts.like.length) ? `<div><span class="cat-pill">👍 喜欢（${gifts.like.length} 人）</span> ${gifts.like.map(renderCharLink).join("、")}</div>` : ""}
        </div>
      </div>` : ""}
      ${mountList.length ? `<div class="item-subblk">
        <h3>🐎 偏爱该口味（${U.esc(uses.mountFlavor)}）的坐骑（${mountList.length} 种）</h3>
        <div class="item-pills-wrap">${mountList.map(mt =>
          `<span class="item-tag-chip"><b>${U.esc(mt.mount)}</b> <span class="hint">${U.esc(mt.type)} · ${U.esc(mt.food)}</span></span>`
        ).join("")}</div>
      </div>` : ""}
    </section>`;

    // Section 3: 全部获取方式（全部地点接入地图缩略图悬浮卡 + 双链 + 明确标出第几章可获取）
    const obtainBlocks = [];
    if (obtBarter.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🔄 旺达尔商会以物易物（${obtBarter.length} 处 · 四源交叉核验）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>商会地点（悬停看地图）</th><th>所需材料</th><th>可换章节</th><th>可换主角</th><th>状态 / 核验备注</th></tr></thead>
          <tbody>${obtBarter.map(b => `<tr${b.done ? ' class="exp-row vis"' : ""}>
            <td>${renderPlaceChip(placeReg, placeUrls, b.placeCn, `${b.placeCn} · 旺达尔商会`)}</td>
            <td>${renderMaterialsLinks(b.materials, b.cost, "")}</td>
            <td class="note">${renderChapterTag(b.chapter)}</td>
            <td>${renderHeroBadge(b.allHeroes, b.heroBadge)}</td>
            <td class="note">${b.done ? `<span class="cat-pill">已换</span> ` : ""}${U.esc(b.crossVal || "—")}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtTavern.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🍺 帝都酒馆调制（${obtTavern.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>地点（悬停看地图）</th><th>所需材料</th><th>解锁章节 / 兴行</th><th>可用主角</th></tr></thead>
          <tbody>${obtTavern.map(t => `<tr>
            <td>${renderPlaceChip(placeReg, placeUrls, t.placeCn, `${t.placeCn} · 酒馆`)}</td>
            <td>${renderMaterialsLinks(t.materials, t.cost, "")}</td>
            <td class="note">${renderChapterTag(t.chapter)}</td>
            <td>${renderHeroBadge(t.allHeroes, t.heroBadge)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtShops.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🏪 城镇据点商店 / 安娜商店 / 旅行商人（${obtShops.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>地点（悬停看地图）</th><th>类型</th><th>可购章节</th><th class="n">价格</th><th class="n">库存</th><th>备注</th></tr></thead>
          <tbody>${obtShops.map(sh => `<tr>
            <td>${renderPlaceChip(placeReg, placeUrls, sh.place)}</td>
            <td><span class="cat-pill">${U.esc(sh.kind || "据点商店")}</span></td>
            <td class="note">${renderChapterTag(sh.chapter)}</td>
            <td class="n">${U.esc(sh.price || "—")}</td>
            <td class="n">${U.esc(sh.stock || "—")}</td>
            <td class="note">${linkifyNotePlaces(placeReg, sh.note || "", "") || "—"}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtMap.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🗺 世界地图采集 / 探索点（${obtMap.length} 处 · 悬停地点预览局部大地图缩略图）</h3>
        <div class="item-pills-wrap">${obtMap.map(sp => {
          const chip = renderPlaceChip(placeReg, placeUrls, sp.place);
          const chTag = renderChapterTag(sp.chapter);
          const badge = renderHeroBadge(sp.allHeroes, sp.heroBadge);
          return `<span class="item-map-pill">${chip} ${chTag} ${badge}</span>`;
        }).join("")}</div>
      </div>`);
    }
    if (obtDungeons.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🗝 迷宫宝箱（${obtDungeons.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>迷宫地点（悬停看地图）</th><th>部数</th><th>可进章节</th><th class="n">推荐等级</th><th>标记 / 强化</th></tr></thead>
          <tbody>${obtDungeons.map(dg => `<tr>
            <td>${renderPlaceChip(placeReg, placeUrls, dg.place)}</td>
            <td><span class="cat-pill">第 ${dg.part || 1} 部</span></td>
            <td class="note">${renderChapterTag(dg.chapter)}</td>
            <td class="n">${dg.lv != null ? `Lv${dg.lv}` : "—"}</td>
            <td>${dg.rare ? `<span class="exp-tier t-P0">稀有宝箱</span>` : `<span class="hint">常规宝箱</span>`}${dg.note ? ` <span class="cat-pill">${U.esc(dg.note)}</span>` : ""}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtQuests.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🏆 支线 / 外传任务报酬（${obtQuests.length} 项）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>任务名称</th><th>类型</th><th>获取章节</th><th>可用主角</th></tr></thead>
          <tbody>${obtQuests.map(qu => `<tr>
            <td><b>${U.esc(qu.title)}</b></td>
            <td><span class="cat-pill">${U.esc(qu.kind || "任务报酬")}</span></td>
            <td class="note">${renderChapterTag(qu.chapter)}</td>
            <td>${qu.heroBadge ? renderHeroBadge(qu.allHeroes, qu.heroBadge) : `<span class="hint">—</span>`}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtJoin.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>👤 角色入队自带装备（${obtJoin.length} 人）</h3>
        <div class="item-pills-wrap">${obtJoin.map(je =>
          `<span class="item-tag-chip">${renderCharLink(je.char)} <span class="hint">${U.esc(je.lvRange)}${je.job ? ` · ${U.esc(je.job)}` : ""}</span> ${je.chapter ? renderChapterTag(je.chapter) : ""}</span>`
        ).join("")}</div>
      </div>`);
    }
    if (obtOther.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>📦 其他获取途径</h3>
        <ul class="item-other-list">${obtOther.map(o => `<li>${linkifyNotePlaces(placeReg, o, "")}</li>`).join("")}</ul>
      </div>`);
    }

    const obtainHtml = `<section class="alerts" data-cmt-target="item:obtain:${U.esc(item.name)}" data-cmt-label="道具 · ${U.esc(item.name)} · 获取方式">
      <div class="ct" style="align-items:center">
        <h2>📦 全部获取方式（${item.obtainCnt || 0} 处 · 地点悬停看地图缩略图 & 获取章节）</h2>
        <span class="r">${cmtBtn(`item:obtain:${item.name}`, `道具 · ${item.name} · 获取方式`)}</span>
      </div>
      ${obtainBlocks.length ? obtainBlocks.join("") : `<p class="hint" style="margin:2px 0">暂无已录入获取来源（可能为剧情/掉落/特定箱子随机产出）。</p>`}
    </section>`;

    // Section 4: 锻造表
    const forgeHtml = (item.forge && item.forge.stages && item.forge.stages.length)
      ? `<section class="alerts">
          <details class="more"><summary>🔨 锻造强化表（+1 ~ +${item.forge.maxLv}${item.forge.fx ? ` · 满级特效：${U.esc(item.forge.fx)}` : ""}）</summary>
            <div class="scroll" style="margin-top:8px"><table class="item-dt-tbl">
              <thead><tr><th>强化</th><th class="n">威力</th><th class="n">命中</th><th class="n">必杀</th><th class="n">回避</th><th>所需材料与金币</th><th>阶段</th></tr></thead>
              <tbody>${item.forge.stages.map(st => `<tr>
                <td><b>+${st.n}</b></td>
                <td class="n">${U.esc(st.might || "—")}</td>
                <td class="n">${U.esc(st.hit || "—")}</td>
                <td class="n">${U.esc(st.crit || "—")}</td>
                <td class="n">${U.esc(st.avo || "—")}</td>
                <td class="note">${U.esc(st.mat || "—")}</td>
                <td>${st.p3 ? `<span class="cat-pill">第3部</span>` : `<span class="hint">第1部</span>`}</td>
              </tr>`).join("")}</tbody>
            </table></div>
          </details>
        </section>`
      : "";

    return `
      <div class="item-crumb" data-ent-focused="true">
        <a href="#items" class="btn ghost" data-item-back>← 返回道具总览</a>
        <span class="item-crumb-path"><a href="#items">道具百科</a> / <span>${U.esc(item.cat)}</span> / <b>${U.esc(item.name)}</b></span>
        <span style="margin-left:auto">${cmtBtn(`item:${item.name}`, `道具页 · ${item.name}`)}</span>
      </div>
      <section class="item-hero">
        <div class="item-hero-top">
          <div>
            <h2 class="item-hero-title">
              ${item.weaponTier ? renderWeaponTierBadge(item.weaponTier, item.weaponReason) : ""}
              ${U.esc(item.name)}
              ${item.en ? `<span class="ent-en">${U.esc(item.en)}</span>` : ""}
            </h2>
            <div class="item-hero-meta">
              <span class="cat-pill">${U.esc(item.cat)}</span>
              <span class="item-id-pill">${U.esc(item.id)}</span>
              ${item.price ? `<span class="item-meta-pill">参考价 ${U.esc(item.price)}</span>` : ""}
              ${item.dur ? `<span class="item-meta-pill">耐久 / 次数 ${U.esc(item.dur)}</span>` : ""}
              ${(item.aliases && item.aliases.length) ? `<span class="hint">又名：${U.esc(item.aliases.join(" / "))}</span>` : ""}
            </div>
          </div>
        </div>
        ${effHeroHtml}
        ${item.text ? `<p class="item-hero-desc">${U.esc(item.text)}</p>` : ""}
        ${item.weaponReason ? `<p class="item-hero-reason">🏆 <b>最强武器榜 ${U.esc(item.weaponTier)} 级简评</b>：${U.esc(item.weaponReason)}</p>` : ""}
        ${statsHtml}
        <div class="item-kpi-row">${kpiItems}</div>
        ${crossValHtml}
      </section>
      ${barterForHtml}
      ${otherUsesHtml}
      ${obtainHtml}
      ${forgeHtml}
    `;
  }

  function renderItemsView(data, state, ctx) {
    const D = data || {
      categories: ["全部"], towns: [], barter: [], tavernDrinks: [],
      materials: [], itemsCatalog: [], placeUrls: {}, placeMeta: {},
      effectivenessDefs: [], mountsByFlavor: {},
      weaponTiers: null, notes: [], sources: "", summary: {},
    };
    const placeReg = IL.buildItemsPlaceRegistry(D, ctx && ctx.exploreData, PL);

    // 独立单道具页面模式：#items/<道具名或ID>
    const focusTarget = (ctx && ctx.focusTarget) || (state.entityFocus && state.entityFocus.view === "items" ? state.entityFocus.target : "");
    if (focusTarget) {
      const hitItem = IL.findItemInCatalog(D.itemsCatalog, focusTarget);
      if (hitItem) {
        return renderItemDetailPage(hitItem, D, state, placeReg);
      }
    }

    const cat = state.itemsCategory || "全部";
    const q = state.itemsQuery || "";
    const tab = state.itemsTab || "all";
    const wtFilter = state.itemsWeaponTier || "全部";
    const heroFilter = state.itemsHeroFilter || "全部";
    const effFilters = Array.isArray(state.itemsEffFilters) ? state.itemsEffFilters : [];
    const effSuperOnly = Boolean(state.itemsEffSuperOnly);
    const effActive = effFilters.length > 0 || effSuperOnly;
    const dbGroup = state.itemsDbGroup || "全部";
    const dbOnlyUse = state.itemsDbOnlyUse || "all";
    const placeUrls = D.placeUrls || {};

    const wtData = D.weaponTiers || null;
    const allCatalog = D.itemsCatalog || [];
    const allUnifiedWeapons = IL.buildUnifiedWeapons(allCatalog, wtData);

    const catalogRes = IL.filterItemsCatalog(allCatalog, {
      group: tab === "catalog" ? dbGroup : "全部",
      category: cat,
      onlyUse: tab === "catalog" ? dbOnlyUse : "all",
      effFilters,
      onlySuperEff: effSuperOnly,
      query: q,
    });
    const unifiedWeaponsRes = IL.filterUnifiedWeapons(allUnifiedWeapons, {
      category: cat,
      weaponTier: wtFilter,
      effFilters,
      onlySuperEff: effSuperOnly,
      query: q,
    });
    const shopRes = IL.filterTowns(D.towns, cat, q, wtFilter, effFilters, effSuperOnly);
    const barterRes = IL.filterBarter(D.barter, cat, q, wtFilter, heroFilter, effFilters, effSuperOnly);
    const matRes = IL.filterMaterials(D.materials, cat, q, wtFilter, heroFilter, effFilters, effSuperOnly);

    const chips = (D.categories || ["全部"]).map(c =>
      `<button type="button" class="fchip" data-item-cat="${U.esc(c)}" aria-pressed="${c === cat}">${U.esc(c)}</button>`
    ).join("");

    const wtCounts = { rated: 0, unrated: 0, SS: 0, S: 0, A: 0, B: 0 };
    for (const w of allUnifiedWeapons) {
      if (w.tier && wtCounts[w.tier] != null) {
        wtCounts[w.tier] += 1;
        wtCounts.rated += 1;
      } else {
        wtCounts.unrated += 1;
      }
    }
    const wtChips = allUnifiedWeapons.length
      ? [
          ["全部", `全武器（${allUnifiedWeapons.length}）`],
          ["已评级", `已评级（${wtCounts.rated}）`],
          ["SS", `SS（${wtCounts.SS}）`],
          ["S", `S（${wtCounts.S}）`],
          ["A", `A（${wtCounts.A}）`],
          ["B", `B（${wtCounts.B}）`],
          ["未评级", `未评级（${wtCounts.unrated}）`],
        ]
          .map(([k, label]) => {
            const clsTier = (k === "SS" || k === "S" || k === "A" || k === "B") ? ` ctier-${k}` : (k === "未评级" ? " ctier-NA-pill" : "");
            return `<button type="button" class="pill${wtFilter === k ? " on" : ""}${clsTier}" data-item-wt="${U.esc(k)}">${U.esc(label)}</button>`;
          })
          .join("")
      : "";

    const heroChips = (IL.HERO_FILTERS || []).map(hf =>
      `<button type="button" class="pill${heroFilter === hf.key ? " on" : ""}" data-item-hero="${U.esc(hf.key)}">${U.esc(hf.label)}</button>`
    ).join("");

    // 武器兵种额外伤害复选框筛选行（带游戏内风格兵种图标 + 武器数 + 仅看特效×3 开关）
    const effDefs = (D.effectivenessDefs && D.effectivenessDefs.length) ? D.effectivenessDefs : (IL.WEAPON_EFF_TYPES || []);
    const effCheckboxesHtml = `<div class="sk-filter-row weff-filter-row" role="group" aria-label="武器兵种额外伤害筛选">
      <span class="sk-flbl">兵种特效</span>
      <div class="weff-chks">
        ${effDefs.map(ed => {
          const checked = effFilters.includes(ed.key);
          const cnt = ed.count != null ? ` <span class="weff-cnt">(${ed.count})</span>` : "";
          return `<label class="weff-chk${checked ? " on" : ""}" data-eff-key="${U.esc(ed.key)}" title="${U.esc(ed.desc || ed.label)}">
            <input type="checkbox" data-item-eff="${U.esc(ed.key)}"${checked ? " checked" : ""}>
            <span class="weff-chk-ic">${renderEffIconSvg(ed.key)}</span>
            <span>${U.esc(ed.label)}${cnt}</span>
          </label>`;
        }).join("")}
        <label class="weff-chk weff-chk-super${effSuperOnly ? " on" : ""}" title="仅筛选游戏内金色星徽「特效（武器威力×3）」武器（骑士杀手、战锤、柯雷尔的大锤、全弓系）">
          <input type="checkbox" data-item-eff-super${effSuperOnly ? " checked" : ""}>
          <span class="weff-star" aria-hidden="true">✦</span>
          <span>仅特效 ×3</span>
        </label>
        ${effActive ? `<button type="button" class="btn ghost weff-clr" data-item-eff-clear>清空</button>` : ""}
      </div>
    </div>`;

    const subTabs = [
      ["all", `全部（${effActive ? `${unifiedWeaponsRes.length} 武器` : `${allCatalog.length} 道具`} · ${barterRes.length} 兑换 · ${shopRes.itemCount} 商品）`],
      ["tiers", `🏆 武器评级与特效（${unifiedWeaponsRes.length}/${allUnifiedWeapons.length}）`],
      ["catalog", `📖 道具百科（${catalogRes.length}/${allCatalog.length}）`],
      ["materials", `🌿 材料能换什么（${matRes.length}）`],
      ["barter", `🔄 以物易物（${barterRes.length}）`],
      ["shops", `🏪 城镇商店（${shopRes.townCount} 城 / ${shopRes.itemCount}）`],
    ].map(([id, label]) =>
      `<button type="button" class="fchip" data-item-tab="${id}" aria-pressed="${tab === id}">${U.esc(label)}</button>`
    ).join("");

    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = (tid, lbl) => PM ? PM.renderCommentBtn(state, tid, lbl, { compact: true }) : "";
    const qTrim = String(q || "").trim();

    // 道具百科行（武器附游戏内兵种特效图标徽章，商会地点附缩略图悬浮卡与章节）
    const renderCatalogRow = it => {
      const barterSummary = ((it.uses && it.uses.barterFor) || []).slice(0, 3)
        .map(x => `${renderItemLink(x.targetName, q)}<span class="hint">(${U.esc(x.placeCn)})</span>`)
        .join("、");
      const moreBarter = (it.useBarterCnt || 0) > 3 ? ` <span class="hint">等${it.useBarterCnt}件</span>` : "";
      const obtainBar = ((it.obtain && it.obtain.barter) || []).slice(0, 2)
        .map(b => `${renderPlaceChip(placeReg, placeUrls, b.placeCn)} ${renderChapterTag(b.chapter)} ${renderHeroBadge(b.allHeroes, b.heroBadge)}`)
        .join(" ");
      const shopPreview = !obtainBar && !barterSummary && ((it.obtain && it.obtain.shops) || []).length
        ? ((it.obtain && it.obtain.shops) || []).slice(0, 2)
            .map(sh => `${renderPlaceChip(placeReg, placeUrls, sh.place)} ${renderChapterTag(sh.chapter)}`)
            .join(" ")
        : "";
      const badges = [
        it.useBarterCnt ? `<span class="item-mini-tag ok">可换 ${it.useBarterCnt} 件</span>` : "",
        it.useQuestCnt ? `<span class="item-mini-tag warn">任务/招募 ${it.useQuestCnt}</span>` : "",
        it.useRebuildCnt ? `<span class="item-mini-tag">重建 ${it.useRebuildCnt}</span>` : "",
        it.obtainCnt ? `<span class="item-mini-tag muted">获取 ${it.obtainCnt} 处</span>` : "",
      ].filter(Boolean).join(" ");
      const effHtml = renderEffBadges(it.effectiveness);
      return `<tr>
        <td>${it.weaponTier ? renderWeaponTierBadge(it.weaponTier) : ""}<span class="cat-pill">${U.esc(it.cat)}</span></td>
        <td><b>${renderItemLink(it.name, q)}</b>${it.en ? ` <span class="ent-en">${IL.highlightMatch(it.en, q)}</span>` : ""}${effHtml ? ` ${effHtml}` : ""}</td>
        <td class="note">${it.text ? IL.highlightMatch(it.text, q) : `<span class="hint">—</span>`}${it.forgeEff ? `<div class="hint">🔨 ${U.esc(it.forgeEff)}</div>` : ""}${it.artEff ? `<div class="hint">✨ ${U.esc(it.artEff)}</div>` : ""}</td>
        <td class="note">${barterSummary ? `${barterSummary}${moreBarter}` : (obtainBar || shopPreview || `<span class="hint">—</span>`)}</td>
        <td><div class="item-badge-strip">${badges || `<span class="hint">—</span>`}</div></td>
      </tr>`;
    };

    let catalogHtml = "";
    if (tab === "catalog") {
      const grpBtns = (IL.CATALOG_GROUPS || []).map(g =>
        `<button type="button" class="pill${dbGroup === g.key ? " on" : ""}" data-item-db-group="${U.esc(g.key)}">${U.esc(g.label)}</button>`
      ).join("");
      const useBtns = [
        ["all", "全部"],
        ["barter", "可拿去商会换装备"],
        ["obtainBarter", "可在商会换到"],
        ["quest", "任务 / 招募需要"],
        ["rebuild", "第3部重建需要"],
      ].map(([k, lbl]) =>
        `<button type="button" class="pill${dbOnlyUse === k ? " on" : ""}" data-item-db-use="${k}">${U.esc(lbl)}</button>`
      ).join("");
      catalogHtml = `<section class="alerts" data-cmt-target="items:catalog" data-cmt-label="道具 · 全道具百科">
        <div class="ct" style="align-items:center">
          <h2>📖 全道具百科（命中 ${catalogRes.length} / ${allCatalog.length} 件 · 点击任意道具进入独立详情页）</h2>
          <span class="r">${cmtBtn("items:catalog", "道具 · 全道具百科")}</span>
        </div>
        <div class="sk-filter-row"><span class="sk-flbl">大类</span><div class="pills">${grpBtns}</div></div>
        <div class="sk-filter-row"><span class="sk-flbl">用途速筛</span><div class="pills">${useBtns}</div></div>
        ${catalogRes.length
          ? `<div class="scroll"><table class="item-dt-tbl">
              <thead><tr><th>分类</th><th>道具名 / 兵种特效（点击进独立页）</th><th>效果 / 说明</th><th>可换什么 / 获取地点与章节</th><th>用途与获取统计</th></tr></thead>
              <tbody>${catalogRes.map(renderCatalogRow).join("")}</tbody>
            </table></div>`
          : `<p class="txt">没有匹配的道具，试试取消部分兵种特效筛选或输入拼音首字母（如 mhmj / jialan / dmnj）。</p>`}
      </section>`;
    } else if (tab === "all" && !effActive) {
      // 仅在非兵种特效筛选状态下展示道具百科直达（勾选兵种特效时统一并入下方「武器评级与特效总表」，不再分表重复！）
      if (qTrim) {
        const preview = catalogRes.slice(0, 60);
        catalogHtml = `<section class="alerts" data-cmt-target="items:quickdb" data-cmt-label="道具 · 道具百科搜索直达">
          <div class="ct" style="align-items:center">
            <h2>📖 道具百科直达（命中 ${catalogRes.length} 件 · 点击打开独立详情页）</h2>
            <span class="r">
              ${catalogRes.length > 60 ? `<button type="button" class="btn ghost" data-item-tab="catalog">查看全部 ${catalogRes.length} 件 →</button>` : ""}
            </span>
          </div>
          ${preview.length
            ? `<div class="scroll"><table class="item-dt-tbl">
                <thead><tr><th>分类</th><th>道具名 / 兵种特效（点击进独立页）</th><th>效果 / 说明</th><th>可换什么 / 获取地点与章节</th><th>用途与获取统计</th></tr></thead>
                <tbody>${preview.map(renderCatalogRow).join("")}</tbody>
              </table></div>`
            : `<p class="hint" style="margin:2px 0">道具百科暂无匹配当前筛选条件的条目。</p>`}
        </section>`;
      } else {
        const hotItems = ["魅惑面具", "佳兰", "必圣宝珠", "祝胜宝珠", "达·米纳剑", "达·米纳弓", "银盾", "斩马刀", "战锤", "斧枪", "净化剑", "骑士杀手"];
        const hotLinks = hotItems.map(n => `<a href="${U.esc(itemHref(n))}" class="item-hot-chip">${U.esc(n)}</a>`).join("");
        catalogHtml = `<section class="alerts item-dir-entry">
          <div class="ct" style="align-items:center">
            <h2>📖 全站道具百科（共 ${allCatalog.length} 件独立道具页 · 含地图缩略图悬浮卡、获取章节与兵种特效）</h2>
            <span class="r"><button type="button" class="btn pri" data-item-tab="catalog">浏览全部 ${allCatalog.length} 件道具 →</button></span>
          </div>
          <div class="item-hot-row"><span class="sk-flbl">热门直达</span><div class="item-hot-list">${hotLinks}</div></div>
        </section>`;
      }
    }

    // 统一武器评级与兵种特效总表（已评级 SS~B 与未评级全部 106 把武器合一展示，勾选兵种特效直接在本表联动筛选！）
    const wtSrc = (wtData && wtData.source) || {};
    const matchedRatedCnt = unifiedWeaponsRes.filter(w => w.rated).length;
    const matchedUnratedCnt = unifiedWeaponsRes.length - matchedRatedCnt;
    const wtRows = unifiedWeaponsRes.map(w => {
      const statsStr = [
        w.might != null && String(w.might) !== "" ? `威${w.might}` : "",
        w.hit != null && String(w.hit) !== "" ? `命${w.hit}` : "",
        w.crit && String(w.crit) !== "0" ? `必${w.crit}` : "",
        w.avoid && String(w.avoid) !== "0" ? `避${w.avoid}` : "",
        w.range ? `射${w.range}` : "",
        w.weight != null && String(w.weight) !== "" ? `重${w.weight}` : "",
        w.durability != null && String(w.durability) !== "" ? `耐${w.durability}` : "",
      ].filter(Boolean).join(" · ");

      const placeBlocks = [];
      if (Array.isArray(w.obtainPlaces) && w.obtainPlaces.length) {
        for (const po of w.obtainPlaces.slice(0, 4)) {
          placeBlocks.push(`<div class="item-ex-row">${renderPlaceChip(placeReg, placeUrls, po.place, po.label)}${po.chapter ? ` ${renderChapterTag(po.chapter)}` : ""}</div>`);
        }
        if (w.obtainPlaces.length > 4) {
          placeBlocks.push(`<div class="hint">…等 ${w.obtainPlaces.length} 处（点武器名看全部）</div>`);
        }
      }
      if (!placeBlocks.length && Array.isArray(w.obtainQuests) && w.obtainQuests.length) {
        for (const qu of w.obtainQuests.slice(0, 2)) {
          placeBlocks.push(`<div class="item-ex-row"><span class="cat-pill">任务</span> ${U.esc(qu.title)}${qu.chapter ? ` ${renderChapterTag(qu.chapter)}` : ""}</div>`);
        }
      }
      const places = placeBlocks.length
        ? `<div class="item-ex-list">${placeBlocks.join("")}</div>`
        : `<span class="hint">${(w.obtainOther && w.obtainOther.length) ? U.esc(w.obtainOther[0]) : "迷宫 / 任务 / 剧情获取"}</span>`;

      const ratingCell = w.tier
        ? `${renderWeaponTierBadge(w.tier, w.reason, w.forge)}${w.tier === "SS" || w.tier === "S" ? `<span class="exp-tier t-P0">P0</span>` : (w.tier === "A" ? `<span class="exp-tier t-P1">P1</span>` : `<span class="exp-tier t-P2">P2</span>`)}`
        : `<span class="ctier ctier-NA" title="未入选最强武器评级榜">未评级</span>`;

      const effHtml = renderEffBadges(w.effectiveness);
      const extraEffectNotes = [
        w.forgeEff ? `<div class="hint">🔨 ${U.esc(w.forgeEff)}</div>` : "",
        w.artEff ? `<div class="hint">✨ ${U.esc(w.artEff)}</div>` : "",
      ].filter(Boolean).join("");
      const statsLabel = w.isForgedStats ? "" : (statsStr ? ` <span class="hint">(基础)</span>` : "");

      return `<tr${w.tier === "SS" || w.tier === "S" ? ' class="cur"' : ""}>
        <td>${ratingCell}</td>
        <td><b>${renderItemLink(w.name, q, { target: w.itemId || w.repoName || w.name })}</b>${w.en ? ` <span class="ent-en">${IL.highlightMatch(w.en, q)}</span>` : ""}${w.forge ? ` <span class="hint">${U.esc(w.forge)}</span>` : ""}${effHtml ? `<div style="margin-top:3px">${effHtml}</div>` : ""}</td>
        <td><span class="cat-pill">${U.esc(w.type)}</span>${w.rank ? ` <span class="hint">${U.esc(w.rank)}</span>` : ""}</td>
        <td class="note" style="font-family:var(--mono);font-size:12px">${U.esc(statsStr || "—")}${statsLabel}</td>
        <td class="note">${IL.highlightMatch(w.effect || w.description || "—", q)}${extraEffectNotes}</td>
        <td class="note">${w.reason ? IL.highlightMatch(w.reason, q) : `<span class="hint">未评级</span>`}</td>
        <td class="note">${places}</td>
      </tr>`;
    }).join("");

    const wtTableMarkup = unifiedWeaponsRes.length
      ? `<div class="scroll"><table class="wt-tbl"><tr><th>评级 / 优先级</th><th>武器名 / 兵种特效</th><th>类型</th><th>数值</th><th>特效 / 战技 / 说明</th><th>评级理由</th><th>获取地点（悬停看地图）与章节</th></tr>${wtRows}</table></div>`
      : `<p class="txt">没有匹配当前筛选条件的武器。</p>`;

    const wtAlwaysOpen = tab === "tiers" || effActive || wtFilter !== "全部";
    const wtHtml = allUnifiedWeapons.length && (tab === "all" || tab === "tiers") ? `<section class="alerts" id="weaponsUnifiedSection" data-cmt-target="items:weapons" data-cmt-label="道具 · 武器评级与特效总表">
      <div class="ct" style="align-items:center">
        <h2>🏆 武器评级与特效总表（命中 ${unifiedWeaponsRes.length}/${allUnifiedWeapons.length} 件 · 已评级 ${matchedRatedCnt} · 未评级 ${matchedUnratedCnt}）</h2>
        <span class="r">
          ${wtSrc.url ? `<a class="btn ghost" href="${U.esc(wtSrc.url)}" target="_blank" rel="noopener">原评级（${U.esc(wtSrc.title || "Archi-gjj")}）↗</a>` : ""}
          ${cmtBtn("items:weapons", "道具 · 武器评级与特效总表")}
        </span>
      </div>
      <p class="hint" style="margin:2px 0 4px">全站 ${allUnifiedWeapons.length} 把武器统一收口到同一张表：SS/S→P0、A→P1、B→P2，未入选评级榜标注「未评级」；上方勾选兵种特效（有效×2 / 特效×3）与评级胶囊直接在本表联动筛选。${wtSrc.note ? ` ${U.esc(wtSrc.note)}` : ""}</p>
      ${wtAlwaysOpen
        ? wtTableMarkup
        : `<details class="more"><summary>展开全部 ${unifiedWeaponsRes.length} 件武器（已评级 ${matchedRatedCnt} · 未评级 ${matchedUnratedCnt} · 商店 / 商会 / 材料均已内联标注评级与兵种特效）</summary><div style="margin-top:8px">${wtTableMarkup}</div></details>`}
    </section>` : "";

    // 材料反查（清清楚楚列出每种材料能换什么 + 地图缩略图悬浮卡 + 可换章节 + 可换主角）
    const matHtml = (tab === "all" || tab === "materials") ? `<section class="alerts" data-cmt-target="items:materials" data-cmt-label="道具 · 采集材料反查">
      <div class="ct" style="align-items:center">
        <h2>🌿 采集 / 钓鱼材料反查（${matRes.length} 种 → 旺达尔商会能换什么）</h2>
        <span class="r">${cmtBtn("items:materials", "道具 · 采集材料反查")}</span>
      </div>
      ${matRes.length ? `<div class="scroll"><table class="item-dt-tbl">
        <thead><tr><th>材料（点击看全用途）</th><th class="n">可换数</th><th>能换什么（目标道具 · 需量 · 地点悬停看地图 · 可换章节 · 可换主角）</th><th>其他用途</th></tr></thead>
        <tbody>${matRes.map(m => {
          const otherTags = [
            m.questUses ? `<span class="item-mini-tag warn">任务/招募 ${m.questUses}</span>` : "",
            m.rebuildUses ? `<span class="item-mini-tag">第3部重建 ${m.rebuildUses}</span>` : "",
            m.tavernUses ? `<span class="item-mini-tag">酒馆调制 ${m.tavernUses}</span>` : "",
          ].filter(Boolean).join(" ");
          return `<tr>
            <td><b>${renderItemLink(m.material, q, { target: m.itemId || m.material })}</b><div class="hint" style="font-size:11px">${U.esc(m.cat || "")}</div></td>
            <td class="n"><b>${m.usedIn.length}</b></td>
            <td class="note"><div class="item-ex-list">${m.usedIn.map(u => `<div class="item-ex-row">
              ${u.weaponTier ? renderWeaponTierBadge(u.weaponTier) : ""}
              <b>${renderItemLink(u.cn, q, { target: u.itemId || u.cn })}</b>${u.en ? ` <span class="ent-en">${IL.highlightMatch(u.en, q)}</span>` : ""}
              ${renderEffBadges(u.effectiveness)}
              <span class="item-ex-qty">×${u.qty}</span>
              ${renderPlaceChip(placeReg, placeUrls, u.placeCn || u.location)}
              ${renderChapterTag(u.chapter)}
              ${renderHeroBadge(u.allHeroes, u.heroBadge)}
              ${u.done ? `<span class="cat-pill">已换</span>` : ""}
            </div>`).join("")}</div></td>
            <td><div class="item-badge-strip">${otherTags || `<span class="hint">—</span>`}</div></td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>` : `<p class="txt">没有匹配的采集材料。</p>`}
    </section>` : "";

    // 旺达尔商会以物易物全表（地图缩略图悬浮卡 + 可换章节 + 主角标记 + 武器兵种特效图标）
    const barterHtml = (tab === "all" || tab === "barter") ? `<section class="alerts" data-cmt-target="items:barter" data-cmt-label="道具 · 范达尔商会以物易物">
      <div class="ct" style="align-items:center">
        <h2>🔄 范达尔商会 · 以物易物全表（${barterRes.length} 件 · 含地图缩略图与可换章节）</h2>
        <span class="r">${cmtBtn("items:barter", "道具 · 范达尔商会以物易物")}</span>
      </div>
      <p class="hint" style="margin:0 0 4px">四源交叉核验（天馬騎士団解包 × fireemblem.top 5线地图 × fire-emblem-fw.site × 实机截图）：未受限标注「全部主角」，悬停商会地点可预览局部大地图缩略图。</p>
      ${barterRes.length ? `<div class="scroll"><table class="item-dt-tbl">
        <thead><tr><th>类别</th><th>评级</th><th>可换道具 / 兵种特效</th><th>所需材料</th><th>商会地点（悬停看地图）</th><th>可换章节</th><th>可换主角</th><th>备注 / 交叉核验</th></tr></thead>
        <tbody>${barterRes.map(x => `<tr class="${x.done ? "exp-row vis" : (x.weaponTier === "SS" || x.weaponTier === "S" ? "cur" : "")}">
          <td><span class="cat-pill">${U.esc(x.type)}</span>${x.done ? ` <span class="cat-pill">已换</span>` : ""}</td>
          <td>${x.weaponTier ? renderWeaponTierBadge(x.weaponTier, x.weaponReason, x.weaponForge) : `<span class="hint">—</span>`}</td>
          <td><b>${renderItemLink(x.cn, q, { target: x.itemId || x.cn })}</b>${x.en ? ` <span class="ent-en">${IL.highlightMatch(x.en, q)}</span>` : ""}${x.effectiveness && x.effectiveness.length ? ` ${renderEffBadges(x.effectiveness)}` : ""}</td>
          <td>${renderMaterialsLinks(x.materials, x.cost, q)}</td>
          <td class="note">${renderPlaceChip(placeReg, placeUrls, x.placeCn || x.location, x.location)}</td>
          <td class="note">${renderChapterTag(x.chapter)}</td>
          <td>${renderHeroBadge(x.allHeroes, x.heroBadge)}</td>
          <td class="note">${IL.highlightMatch(x.note || "", q)}${x.crossVal ? `${x.note ? "<br>" : ""}<span class="item-cv-inline">🔍 ${IL.highlightMatch(x.crossVal, q)}</span>` : ""}${x.weaponReason ? `${(x.note || x.crossVal) ? " · " : ""}<span class="hint">${U.esc(x.weaponReason)}</span>` : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>` : `<p class="txt">没有匹配的以物易物装备。</p>`}
    </section>` : "";

    // 城镇商店（城镇标题内嵌地图缩略图悬浮卡芯片 + 新增可购章节列 + 武器兵种特效图标）
    const sortedShopTowns = qTrim
      ? [...shopRes.towns].sort((a, b) => {
          const minA = Math.min(...a.items.map(it => (it.price != null ? it.price : Infinity)));
          const minB = Math.min(...b.items.map(it => (it.price != null ? it.price : Infinity)));
          return minA - minB;
        })
      : shopRes.towns;

    const cheapestBarHtml = (() => {
      if (!qTrim || (tab !== "all" && tab !== "shops")) return "";
      const priced = [];
      for (const t of sortedShopTowns) {
        for (const it of t.items) {
          if (it.price != null) priced.push({ town: t.placeCn || t.cn, cn: it.cn, price: it.price, stock: it.stock });
        }
      }
      if (priced.length < 2) return "";
      priced.sort((a, b) => a.price - b.price);
      const top5 = priced.slice(0, 5).map(p =>
        `${renderPlaceChip(placeReg, placeUrls, p.town, `${p.town} ${p.price.toLocaleString()}G`)}${p.stock ? `（库存 ${U.esc(p.stock)}）` : ""}`
      ).join(" · ");
      return `<section class="alerts" style="margin-bottom:10px"><p class="txt" style="margin:0">💰 <b>最低价速查（${priced.length} 处）</b>：${top5}${priced.length > 5 ? ` …等 ${priced.length} 处` : ""}</p></section>`;
    })();

    const shopHtml = (tab === "all" || tab === "shops") ? (
      sortedShopTowns.length ? cheapestBarHtml + sortedShopTowns.map(t => {
        const townChip = renderPlaceChip(placeReg, placeUrls, t.placeCn || t.cn, t.cn);
        return `<details class="char" open data-cmt-target="items:shop:${U.esc(t.cn)}" data-cmt-label="商店 · ${U.esc(t.cn)}">
          <summary><h3 class="item-shop-hd">${townChip}</h3><span>${t.en ? U.esc(t.en) + " · " : ""}${t.defaultChapter ? renderChapterTag(t.defaultChapter) + " · " : ""}${t.items.length} 件 ${cmtBtn(`items:shop:${t.cn}`, `商店 · ${t.cn}`)}</span></summary>
          <div class="sec"><div class="scroll"><table>
            <tr><th>类别</th><th>评级</th><th>物品 / 兵种特效</th><th>可购章节</th><th class="n">价格</th><th class="n">库存</th><th>备注 / 简评</th><th>来源</th></tr>
            ${t.items.map(it => `<tr${it.weaponTier === "SS" || it.weaponTier === "S" ? ' class="cur"' : ""}>
              <td><span class="cat-pill">${U.esc(it.cat)}</span></td>
              <td>${it.weaponTier ? renderWeaponTierBadge(it.weaponTier, it.weaponReason, it.weaponForge) : `<span class="hint">—</span>`}</td>
              <td><b>${renderItemLink(it.cn, q, { target: it.itemId || it.cn })}</b>${it.en ? ` <span class="ent-en">${IL.highlightMatch(it.en, q)}</span>` : ""}${it.effectiveness && it.effectiveness.length ? ` ${renderEffBadges(it.effectiveness)}` : ""}</td>
              <td class="note">${renderChapterTag(it.chapter)}</td>
              <td class="n">${it.price != null ? it.price.toLocaleString() + "G" : "—"}</td>
              <td class="n">${it.stock === "1" ? `<span class="one">1</span>` : U.esc(it.stock || "—")}</td>
              <td class="note">${IL.highlightMatch(it.note, q)}${it.weaponReason ? `${it.note ? " · " : ""}<span class="hint">${U.esc(it.weaponReason)}</span>` : ""}</td>
              <td class="hint">${U.esc(it.src)}</td>
            </tr>`).join("")}
          </table></div></div>
        </details>`;
      }).join("") : `<section class="alerts"><p class="txt">没有匹配的商店物品，换个关键词或重置筛选。</p></section>`
    ) : "";

    const notes = [
      ...(D.notes || []).map(U.esc),
      "武器兵种额外伤害图标已对照 Yu Phas's Temple 解包表（EFFECTIVE）与 Anna's Notebook 逐件交叉核验（0 差异）：绿色徽章为「有效（武器威力×2）」，金色星徽为「特效（武器威力×3）」，紫金星徽为「破冥府加护」。",
      wtSrc.url ? `武器评级来源：<a href="${U.esc(wtSrc.url)}" target="_blank" rel="noopener">${U.esc(wtSrc.title || "武器评级")}</a>（${U.esc(wtSrc.author || "")}）。` : "",
      `数据来源：${U.esc(D.sources || "")}。`,
    ].filter(Boolean);

    return `<p class="lede">全站 527 件道具独立百科 · 获取地点全接入本地大地图缩略图悬浮卡与章节标注 · 武器兵种特攻图标（有效×2 / 特效×3）多选筛选 · 四源交叉核验以物易物与商店。</p>
      <div class="filterbar">
        <input type="search" id="itemQuery" data-item-q placeholder="搜道具、材料、章节、主角、兵种特效或拼音/首字母（如 mhmj / 魅惑面具 / jialan / 骑兵 / 重装）" value="${U.esc(q)}" aria-label="搜索道具与材料">
        <div class="fchips">${chips}</div>
      </div>
      <div class="sk-filter-row"><span class="sk-flbl">主角可换</span><div class="pills">${heroChips}</div></div>
      ${wtChips ? `<div class="sk-filter-row"><span class="sk-flbl">武器评级</span><div class="pills">${wtChips}</div></div>` : ""}
      ${effCheckboxesHtml}
      <div class="subtabs">${subTabs}</div>
      ${catalogHtml}
      ${wtHtml}
      ${matHtml}
      ${barterHtml}
      <div class="grid one">${shopHtml}</div>
      <details class="notes"><summary>商店、商会交叉核验与材料说明</summary><ul>${notes.map(x => `<li>${x}</li>`).join("")}</ul></details>`;
  }

  root.FE = root.FE || {};
  root.FE.views = root.FE.views || {};
  root.FE.views.renderItemsView = renderItemsView;
})(window);
