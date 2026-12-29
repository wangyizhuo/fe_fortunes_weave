/* 模块 2：道具百科 / 材料反查 / 旺达尔商会以物易物 / 城镇商店 / 武器评级（参考 Anna's Notebook 独立道具页设计） */
(function (root) {
  const U = root.FE.utils;
  const IL = root.FE.itemsLogic;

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

  function renderPlaceWithMap(placeCn, placeUrls, label) {
    const p = String(placeCn || "").trim();
    const disp = label || p;
    const url = (placeUrls && placeUrls[p]) || "";
    if (!url) return U.esc(disp);
    return `${U.esc(disp)} <a href="${U.esc(url)}" class="item-map-a" target="_blank" rel="noopener" title="在 fireemblem.top 大地图定位 ${U.esc(p)}">地图↗</a>`;
  }

  function renderHeroBadge(allHeroes, heroBadge) {
    const txt = String(heroBadge || (allHeroes ? "全部主角" : "限定路线")).trim();
    const isAll = allHeroes !== false && txt.startsWith("全部主角");
    const cls = isAll ? "hero-badge hero-all" : "hero-badge hero-limit";
    return `<span class="${cls}">${U.esc(txt)}</span>`;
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

  function renderItemDetailPage(item, D, state) {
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

    // 跨源交叉核验提示（如魅惑面具纠错安娜手帖、达·米纳野外双版配方说明）
    const crossValNotes = obtBarter.map(b => b.crossVal).filter(Boolean);
    const crossValHtml = crossValNotes.length
      ? `<div class="item-cv-note"><b>🔍 多源交叉核验说明</b>：${crossValNotes.map(n => `<div>${U.esc(n)}</div>`).join("")}</div>`
      : "";

    // 基础数值格子
    const statsEntries = Object.entries(item.stats || {});
    const statsHtml = statsEntries.length
      ? `<div class="item-stat-grid">${statsEntries.map(([k, v]) =>
          `<div class="item-stat-box"><span class="k">${U.esc(STAT_LABELS[k] || k)}</span><b>${U.esc(v)}</b></div>`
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
            <thead><tr><th>可换道具</th><th>分类</th><th class="n">需本道具</th><th>完整兑换配方</th><th>兑换地点</th><th>可换章节</th><th>可换主角</th></tr></thead>
            <tbody>${barterFor.map(x => `<tr>
              <td>${x.weaponTier ? renderWeaponTierBadge(x.weaponTier) : ""}<b>${renderItemLink(x.targetName)}</b></td>
              <td><span class="cat-pill">${U.esc(x.targetCat || "")}</span></td>
              <td class="n"><b>×${x.qty}</b></td>
              <td class="note">${U.esc(x.cost)}</td>
              <td class="note">${renderPlaceWithMap(x.placeCn, placeUrls, `${x.placeCn} · 旺达尔商会`)}</td>
              <td class="note">${U.esc(x.chapter)}</td>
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
                <td class="note">${U.esc(t.chapter)}</td>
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
            <td class="note">${U.esc(qu.detail || "—")}</td>
            <td class="note">${U.esc(qu.chapter || "—")}</td>
            <td>${renderHeroBadge(qu.allHeroes, qu.heroBadge)}</td>
            <td class="note">${U.esc(qu.rewards || "—")}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>` : ""}
      ${rebuildUses.length ? `<div class="item-subblk">
        <h3>🏛 第 3 部据点 / 神殿重建需求（${rebuildUses.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>类别</th><th>重建地点</th><th class="n">需本道具</th><th>完整所需材料</th></tr></thead>
          <tbody>${rebuildUses.map(rb => `<tr>
            <td><span class="cat-pill">${U.esc(rb.cat)}</span></td>
            <td><b>${renderPlaceWithMap(rb.place, placeUrls)}</b></td>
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

    // Section 3: 全部获取方式
    const obtainBlocks = [];
    if (obtBarter.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🔄 旺达尔商会以物易物（${obtBarter.length} 处 · 四源交叉核验）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>商会地点</th><th>所需材料</th><th>可换章节</th><th>可换主角</th><th>状态 / 核验备注</th></tr></thead>
          <tbody>${obtBarter.map(b => `<tr${b.done ? ' class="exp-row vis"' : ""}>
            <td><b>${renderPlaceWithMap(b.placeCn, placeUrls, `${b.placeCn} · 旺达尔商会`)}</b></td>
            <td>${renderMaterialsLinks(b.materials, b.cost, "")}</td>
            <td class="note">${U.esc(b.chapter)}</td>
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
          <thead><tr><th>地点</th><th>所需材料</th><th>解锁章节 / 兴行</th><th>可用主角</th></tr></thead>
          <tbody>${obtTavern.map(t => `<tr>
            <td><b>${renderPlaceWithMap(t.placeCn, placeUrls, `${t.placeCn} · 酒馆`)}</b></td>
            <td>${renderMaterialsLinks(t.materials, t.cost, "")}</td>
            <td class="note">${U.esc(t.chapter)}</td>
            <td>${renderHeroBadge(t.allHeroes, t.heroBadge)}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtShops.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🏪 城镇据点商店 / 旅行商人（${obtShops.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>地点</th><th>类型</th><th class="n">价格</th><th class="n">库存</th><th>备注</th></tr></thead>
          <tbody>${obtShops.map(sh => `<tr>
            <td><b>${renderPlaceWithMap(sh.place, placeUrls)}</b></td>
            <td><span class="cat-pill">${U.esc(sh.kind || "据点商店")}</span></td>
            <td class="n">${U.esc(sh.price || "—")}</td>
            <td class="n">${U.esc(sh.stock || "—")}</td>
            <td class="note">${U.esc(sh.note || "—")}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtMap.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🗺 世界地图采集 / 探索点（${obtMap.length} 处）</h3>
        <div class="item-pills-wrap">${obtMap.map(sp => {
          const url = placeUrls[sp.place] || "";
          const badge = renderHeroBadge(sp.allHeroes, sp.heroBadge);
          return `<span class="item-map-pill">${url
            ? `<a href="${U.esc(url)}" target="_blank" rel="noopener" title="在 fireemblem.top 查看 ${U.esc(sp.place)}"><b>${U.esc(sp.place)}</b> ↗</a>`
            : `<b>${U.esc(sp.place)}</b>`} ${badge}</span>`;
        }).join("")}</div>
      </div>`);
    }
    if (obtDungeons.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🗝 迷宫宝箱（${obtDungeons.length} 处）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>迷宫地点</th><th>部数</th><th class="n">推荐等级</th><th>标记</th></tr></thead>
          <tbody>${obtDungeons.map(dg => `<tr>
            <td><b>${renderPlaceWithMap(dg.place, placeUrls)}</b></td>
            <td><span class="cat-pill">第 ${dg.part || 1} 部</span></td>
            <td class="n">${dg.lv != null ? `Lv${dg.lv}` : "—"}</td>
            <td>${dg.rare ? `<span class="exp-tier t-P0">稀有宝箱</span>` : `<span class="hint">常规宝箱</span>`}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtQuests.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>🏆 支线 / 外传任务报酬（${obtQuests.length} 项）</h3>
        <div class="scroll"><table class="item-dt-tbl">
          <thead><tr><th>任务名称</th><th>类型</th><th>章节</th><th>可用主角</th></tr></thead>
          <tbody>${obtQuests.map(qu => `<tr>
            <td><b>${U.esc(qu.title)}</b></td>
            <td><span class="cat-pill">${U.esc(qu.kind || "任务报酬")}</span></td>
            <td class="note">${U.esc(qu.chapter || "—")}</td>
            <td>${qu.heroBadge ? renderHeroBadge(qu.allHeroes, qu.heroBadge) : `<span class="hint">—</span>`}</td>
          </tr>`).join("")}</tbody>
        </table></div>
      </div>`);
    }
    if (obtJoin.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>👤 角色入队自带装备（${obtJoin.length} 人）</h3>
        <div class="item-pills-wrap">${obtJoin.map(je =>
          `<span class="item-tag-chip">${renderCharLink(je.char)} <span class="hint">${U.esc(je.lvRange)}${je.job ? ` · ${U.esc(je.job)}` : ""}</span></span>`
        ).join("")}</div>
      </div>`);
    }
    if (obtOther.length) {
      obtainBlocks.push(`<div class="item-subblk">
        <h3>📦 其他获取途径</h3>
        <ul class="item-other-list">${obtOther.map(o => `<li>${U.esc(o)}</li>`).join("")}</ul>
      </div>`);
    }

    const obtainHtml = `<section class="alerts" data-cmt-target="item:obtain:${U.esc(item.name)}" data-cmt-label="道具 · ${U.esc(item.name)} · 获取方式">
      <div class="ct" style="align-items:center">
        <h2>📦 全部获取方式（${item.obtainCnt || 0} 处）</h2>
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
      materials: [], itemsCatalog: [], placeUrls: {}, mountsByFlavor: {},
      weaponTiers: null, notes: [], sources: "", summary: {},
    };

    // 独立单道具页面模式：#items/<道具名或ID>
    const focusTarget = (ctx && ctx.focusTarget) || (state.entityFocus && state.entityFocus.view === "items" ? state.entityFocus.target : "");
    if (focusTarget) {
      const hitItem = IL.findItemInCatalog(D.itemsCatalog, focusTarget);
      if (hitItem) {
        return renderItemDetailPage(hitItem, D, state);
      }
    }

    const cat = state.itemsCategory || "全部";
    const q = state.itemsQuery || "";
    const tab = state.itemsTab || "all";
    const wtFilter = state.itemsWeaponTier || "全部";
    const heroFilter = state.itemsHeroFilter || "全部";
    const dbGroup = state.itemsDbGroup || "全部";
    const dbOnlyUse = state.itemsDbOnlyUse || "all";
    const placeUrls = D.placeUrls || {};

    const wtData = D.weaponTiers || null;
    const allRatedWeapons = (wtData && wtData.weapons) || [];
    const allCatalog = D.itemsCatalog || [];

    const catalogRes = IL.filterItemsCatalog(allCatalog, {
      group: tab === "catalog" ? dbGroup : "全部",
      category: cat,
      onlyUse: tab === "catalog" ? dbOnlyUse : "all",
      query: q,
    });
    const ratedRes = IL.filterWeaponTiers(allRatedWeapons, cat, q, wtFilter);
    const shopRes = IL.filterTowns(D.towns, cat, q, wtFilter);
    const barterRes = IL.filterBarter(D.barter, cat, q, wtFilter, heroFilter);
    const matRes = IL.filterMaterials(D.materials, cat, q, wtFilter, heroFilter);

    const chips = (D.categories || ["全部"]).map(c =>
      `<button type="button" class="fchip" data-item-cat="${U.esc(c)}" aria-pressed="${c === cat}">${U.esc(c)}</button>`
    ).join("");

    const wtCounts = { SS: 0, S: 0, A: 0, B: 0 };
    for (const w of allRatedWeapons) {
      if (wtCounts[w.tier] != null) wtCounts[w.tier] += 1;
    }
    const wtChips = allRatedWeapons.length
      ? [["全部", "全评级"], ["SS", `SS（${wtCounts.SS}）`], ["S", `S（${wtCounts.S}）`], ["A", `A（${wtCounts.A}）`], ["B", `B（${wtCounts.B}）`]]
          .map(([k, label]) => `<button type="button" class="pill${wtFilter === k ? " on" : ""}${k !== "全部" ? " ctier-" + k : ""}" data-item-wt="${k}">${U.esc(label)}</button>`)
          .join("")
      : "";

    const heroChips = (IL.HERO_FILTERS || []).map(hf =>
      `<button type="button" class="pill${heroFilter === hf.key ? " on" : ""}" data-item-hero="${U.esc(hf.key)}">${U.esc(hf.label)}</button>`
    ).join("");

    const subTabs = [
      ["all", `全部（${allCatalog.length} 道具 · ${barterRes.length} 兑换 · ${shopRes.itemCount} 商品）`],
      ["catalog", `📖 道具百科（${catalogRes.length}/${allCatalog.length}）`],
      ["materials", `🌿 材料能换什么（${matRes.length}）`],
      ["barter", `🔄 以物易物（${barterRes.length}）`],
      ["shops", `🏪 城镇商店（${shopRes.townCount} 城 / ${shopRes.itemCount}）`],
      ["tiers", `🏆 武器评级（${ratedRes.length}/${allRatedWeapons.length}）`],
    ].map(([id, label]) =>
      `<button type="button" class="fchip" data-item-tab="${id}" aria-pressed="${tab === id}">${U.esc(label)}</button>`
    ).join("");

    const PM = root.FE.ui && root.FE.ui.planMode;
    const cmtBtn = (tid, lbl) => PM ? PM.renderCommentBtn(state, tid, lbl, { compact: true }) : "";
    const qTrim = String(q || "").trim();

    // 道具百科速查入口（all 模式）或完整 527 件道具目录（catalog 模式）
    const renderCatalogRow = it => {
      const barterSummary = ((it.uses && it.uses.barterFor) || []).slice(0, 3)
        .map(x => `${renderItemLink(x.targetName, q)}<span class="hint">(${U.esc(x.placeCn)})</span>`)
        .join("、");
      const moreBarter = (it.useBarterCnt || 0) > 3 ? ` <span class="hint">等${it.useBarterCnt}件</span>` : "";
      const obtainBar = ((it.obtain && it.obtain.barter) || []).slice(0, 2)
        .map(b => `${U.esc(b.placeCn)}·${renderHeroBadge(b.allHeroes, b.heroBadge)}`)
        .join(" ");
      const badges = [
        it.useBarterCnt ? `<span class="item-mini-tag ok">可换 ${it.useBarterCnt} 件</span>` : "",
        it.useQuestCnt ? `<span class="item-mini-tag warn">任务/招募 ${it.useQuestCnt}</span>` : "",
        it.useRebuildCnt ? `<span class="item-mini-tag">重建 ${it.useRebuildCnt}</span>` : "",
        it.obtainCnt ? `<span class="item-mini-tag muted">获取 ${it.obtainCnt} 处</span>` : "",
      ].filter(Boolean).join(" ");
      return `<tr>
        <td>${it.weaponTier ? renderWeaponTierBadge(it.weaponTier) : ""}<span class="cat-pill">${U.esc(it.cat)}</span></td>
        <td><b>${renderItemLink(it.name, q)}</b>${it.en ? ` <span class="ent-en">${IL.highlightMatch(it.en, q)}</span>` : ""}</td>
        <td class="note">${it.text ? IL.highlightMatch(it.text, q) : `<span class="hint">—</span>`}</td>
        <td class="note">${barterSummary ? `${barterSummary}${moreBarter}` : (obtainBar || `<span class="hint">—</span>`)}</td>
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
              <thead><tr><th>分类</th><th>道具名（点击进独立页）</th><th>效果 / 说明</th><th>可换什么 / 商会获取</th><th>用途与获取统计</th></tr></thead>
              <tbody>${catalogRes.map(renderCatalogRow).join("")}</tbody>
            </table></div>`
          : `<p class="txt">没有匹配的道具，试试拼音或首字母（如 mhmj / jialan / dmnj）。</p>`}
      </section>`;
    } else if (tab === "all") {
      if (qTrim) {
        const preview = catalogRes.slice(0, 40);
        catalogHtml = `<section class="alerts" data-cmt-target="items:quickdb" data-cmt-label="道具 · 道具百科搜索直达">
          <div class="ct" style="align-items:center">
            <h2>📖 道具百科直达（命中 ${catalogRes.length} 件 · 点击打开独立详情页）</h2>
            <span class="r">
              ${catalogRes.length > 40 ? `<button type="button" class="btn ghost" data-item-tab="catalog">查看全部 ${catalogRes.length} 件 →</button>` : ""}
            </span>
          </div>
          ${preview.length
            ? `<div class="scroll"><table class="item-dt-tbl">
                <thead><tr><th>分类</th><th>道具名（点击进独立页）</th><th>效果 / 说明</th><th>可换什么 / 商会获取</th><th>用途与获取统计</th></tr></thead>
                <tbody>${preview.map(renderCatalogRow).join("")}</tbody>
              </table></div>`
            : `<p class="hint" style="margin:2px 0">道具百科暂无匹配「${U.esc(qTrim)}」的条目。</p>`}
        </section>`;
      } else {
        const hotItems = ["魅惑面具", "佳兰", "必圣宝珠", "祝胜宝珠", "达·米纳剑", "达·米纳弓", "银盾", "档案Γ", "姬金鱼草", "巴谷", "雷电剑", "铁枪"];
        const hotLinks = hotItems.map(n => `<a href="${U.esc(itemHref(n))}" class="item-hot-chip">${U.esc(n)}</a>`).join("");
        catalogHtml = `<section class="alerts item-dir-entry">
          <div class="ct" style="align-items:center">
            <h2>📖 全站道具百科（共 ${allCatalog.length} 件独立道具页 · 含完整获取方式、兑换清单与任务用途）</h2>
            <span class="r"><button type="button" class="btn pri" data-item-tab="catalog">浏览全部 ${allCatalog.length} 件道具 →</button></span>
          </div>
          <div class="item-hot-row"><span class="sk-flbl">热门直达</span><div class="item-hot-list">${hotLinks}</div></div>
        </section>`;
      }
    }

    // 最强武器评级总表（PR #31：SS / S / A / B）
    const wtSrc = (wtData && wtData.source) || {};
    const wtRows = ratedRes.map(w => {
      const statsStr = [
        w.might != null ? `威${w.might}` : "",
        w.hit != null ? `命${w.hit}` : "",
        w.crit ? `必${w.crit}` : "",
        w.avoid ? `避${w.avoid}` : "",
        w.range ? `射${w.range}` : "",
        w.weight != null ? `重${w.weight}` : "",
        w.durability != null ? `耐${w.durability}` : "",
      ].filter(Boolean).join(" · ");
      const places = (w.shopPlaces || []).length
        ? w.shopPlaces.map(p => `<span class="cat-pill">${U.esc(p)}</span>`).join(" ")
        : `<span class="hint">迷宫 / 任务 / 锻造进化</span>`;
      const prioMap = w.tier === "SS" || w.tier === "S" ? `<span class="exp-tier t-P0">P0</span>`
        : w.tier === "A" ? `<span class="exp-tier t-P1">P1</span>`
        : `<span class="exp-tier t-P2">P2</span>`;
      return `<tr>
        <td>${renderWeaponTierBadge(w.tier, w.reason, w.forge)}${prioMap}</td>
        <td><b>${renderItemLink(w.name, q, { target: w.itemId || w.repoName || w.name })}</b>${w.en ? ` <span class="ent-en">${IL.highlightMatch(w.en, q)}</span>` : ""}${w.forge ? ` <span class="hint">${U.esc(w.forge)}</span>` : ""}</td>
        <td><span class="cat-pill">${U.esc(w.type)}</span>${w.rank ? ` <span class="hint">${U.esc(w.rank)}</span>` : ""}</td>
        <td class="note" style="font-family:var(--mono);font-size:12px">${U.esc(statsStr || "—")}</td>
        <td class="note">${IL.highlightMatch(w.effect || w.description || "—", q)}</td>
        <td class="note">${IL.highlightMatch(w.reason || "—", q)}</td>
        <td class="note">${places}</td>
      </tr>`;
    }).join("");

    const wtHtml = allRatedWeapons.length && (tab === "all" || tab === "tiers") ? `<section class="alerts" data-cmt-target="items:weapons" data-cmt-label="道具 · 最强武器评级总榜">
      <div class="ct" style="align-items:center">
        <h2>🏆 武器评级（${ratedRes.length}/${allRatedWeapons.length} 件 · SS/S→P0 · A→P1 · B→P2）</h2>
        <span class="r">
          ${wtSrc.url ? `<a class="btn ghost" href="${U.esc(wtSrc.url)}" target="_blank" rel="noopener">原评级（${U.esc(wtSrc.title || "Archi-gjj")}）↗</a>` : ""}
          ${cmtBtn("items:weapons", "道具 · 最强武器评级总榜")}
        </span>
      </div>
      ${wtSrc.note ? `<p class="hint" style="margin:2px 0 4px">${U.esc(wtSrc.note)}</p>` : ""}
      ${tab === "tiers"
        ? (ratedRes.length ? `<div class="scroll"><table class="wt-tbl"><tr><th>评级 / 优先级</th><th>武器名</th><th>类型</th><th>强化数值</th><th>特效 / 战技</th><th>评级理由</th><th>商店 / 商会获取</th></tr>${wtRows}</table></div>` : `<p class="txt">没有匹配当前筛选条件的评级武器。</p>`)
        : `<details class="more"${wtFilter !== "全部" ? " open" : ""}><summary>展开 ${ratedRes.length} 件武器评级详情（商店 / 商会 / 材料已内联标注 SS~B）</summary><div class="scroll" style="margin-top:8px"><table class="wt-tbl"><tr><th>评级 / 优先级</th><th>武器名</th><th>类型</th><th>强化数值</th><th>特效 / 战技</th><th>评级理由</th><th>商店 / 商会获取</th></tr>${wtRows}</table></div></details>`}
    </section>` : "";

    // 材料反查（清清楚楚列出每种材料能换什么 + 可换章节 + 可换主角 + 任务/重建统计）
    const matHtml = (tab === "all" || tab === "materials") ? `<section class="alerts" data-cmt-target="items:materials" data-cmt-label="道具 · 采集材料反查">
      <div class="ct" style="align-items:center">
        <h2>🌿 采集 / 钓鱼材料反查（${matRes.length} 种 → 旺达尔商会能换什么）</h2>
        <span class="r">${cmtBtn("items:materials", "道具 · 采集材料反查")}</span>
      </div>
      ${matRes.length ? `<div class="scroll"><table class="item-dt-tbl">
        <thead><tr><th>材料（点击看全用途）</th><th class="n">可换数</th><th>能换什么（目标道具 · 需量 · 地点 · 可换章节 · 可换主角）</th><th>其他用途</th></tr></thead>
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
              <span class="item-ex-qty">×${u.qty}</span>
              <span class="hint">@ ${renderPlaceWithMap(u.placeCn || u.location, placeUrls)}</span>
              <span class="item-ch-tag">${U.esc(u.chapter || "")}</span>
              ${renderHeroBadge(u.allHeroes, u.heroBadge)}
              ${u.done ? `<span class="cat-pill">已换</span>` : ""}
            </div>`).join("")}</div></td>
            <td><div class="item-badge-strip">${otherTags || `<span class="hint">—</span>`}</div></td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>` : `<p class="txt">没有匹配的采集材料。</p>`}
    </section>` : "";

    // 旺达尔商会以物易物全表（四源交叉核验：明确展示可换章节 + 可换主角 + 核验说明）
    const barterHtml = (tab === "all" || tab === "barter") ? `<section class="alerts" data-cmt-target="items:barter" data-cmt-label="道具 · 范达尔商会以物易物">
      <div class="ct" style="align-items:center">
        <h2>🔄 范达尔商会 · 以物易物全表（${barterRes.length} 件 · 含可换章节与主角标记）</h2>
        <span class="r">${cmtBtn("items:barter", "道具 · 范达尔商会以物易物")}</span>
      </div>
      <p class="hint" style="margin:0 0 4px">四源交叉核验（天馬騎士団解包 × fireemblem.top 5线地图 × fire-emblem-fw.site × 实机截图）：未受限标注「全部主角」，主角或第1部地图受限标出具体路线。</p>
      ${barterRes.length ? `<div class="scroll"><table class="item-dt-tbl">
        <thead><tr><th>类别</th><th>评级</th><th>可换道具</th><th>所需材料</th><th>商会地点</th><th>可换章节</th><th>可换主角</th><th>备注 / 交叉核验</th></tr></thead>
        <tbody>${barterRes.map(x => `<tr class="${x.done ? "exp-row vis" : (x.weaponTier === "SS" || x.weaponTier === "S" ? "cur" : "")}">
          <td><span class="cat-pill">${U.esc(x.type)}</span>${x.done ? ` <span class="cat-pill">已换</span>` : ""}</td>
          <td>${x.weaponTier ? renderWeaponTierBadge(x.weaponTier, x.weaponReason, x.weaponForge) : `<span class="hint">—</span>`}</td>
          <td><b>${renderItemLink(x.cn, q, { target: x.itemId || x.cn })}</b>${x.en ? ` <span class="ent-en">${IL.highlightMatch(x.en, q)}</span>` : ""}</td>
          <td>${renderMaterialsLinks(x.materials, x.cost, q)}</td>
          <td class="note">${renderPlaceWithMap(x.placeCn || x.location, placeUrls, x.location)}</td>
          <td class="note"><span class="item-ch-tag">${IL.highlightMatch(x.chapter || "—", q)}</span></td>
          <td>${renderHeroBadge(x.allHeroes, x.heroBadge)}</td>
          <td class="note">${IL.highlightMatch(x.note || "", q)}${x.crossVal ? `${x.note ? "<br>" : ""}<span class="item-cv-inline">🔍 ${IL.highlightMatch(x.crossVal, q)}</span>` : ""}${x.weaponReason ? `${(x.note || x.crossVal) ? " · " : ""}<span class="hint">${U.esc(x.weaponReason)}</span>` : ""}</td>
        </tr>`).join("")}</tbody>
      </table></div>` : `<p class="txt">没有匹配的以物易物装备。</p>`}
    </section>` : "";

    // 城镇商店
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
          if (it.price != null) priced.push({ town: t.cn, cn: it.cn, price: it.price, stock: it.stock });
        }
      }
      if (priced.length < 2) return "";
      priced.sort((a, b) => a.price - b.price);
      const top5 = priced.slice(0, 5).map(p =>
        `<b>${U.esc(p.town)}</b> ${p.price.toLocaleString()}G${p.stock ? `（库存 ${U.esc(p.stock)}）` : ""}`
      ).join(" · ");
      return `<section class="alerts" style="margin-bottom:10px"><p class="txt" style="margin:0">💰 <b>最低价速查（${priced.length} 处）</b>：${top5}${priced.length > 5 ? ` …等 ${priced.length} 处` : ""}</p></section>`;
    })();

    const shopHtml = (tab === "all" || tab === "shops") ? (
      sortedShopTowns.length ? cheapestBarHtml + sortedShopTowns.map(t => `<details class="char" open data-cmt-target="items:shop:${U.esc(t.cn)}" data-cmt-label="商店 · ${U.esc(t.cn)}">
        <summary><h3>${IL.highlightMatch(t.cn, q)}</h3><span>${t.en ? U.esc(t.en) + " · " : ""}${t.items.length} 件 ${t.fetopUrl ? `<a href="${U.esc(t.fetopUrl)}" class="item-map-a" target="_blank" rel="noopener">地图↗</a> ` : ""}${cmtBtn(`items:shop:${t.cn}`, `商店 · ${t.cn}`)}</span></summary>
        <div class="sec"><div class="scroll"><table>
          <tr><th>类别</th><th>评级</th><th>物品</th><th class="n">价格</th><th class="n">库存</th><th>备注 / 简评</th><th>来源</th></tr>
          ${t.items.map(it => `<tr${it.weaponTier === "SS" || it.weaponTier === "S" ? ' class="cur"' : ""}>
            <td><span class="cat-pill">${U.esc(it.cat)}</span></td>
            <td>${it.weaponTier ? renderWeaponTierBadge(it.weaponTier, it.weaponReason, it.weaponForge) : `<span class="hint">—</span>`}</td>
            <td><b>${renderItemLink(it.cn, q, { target: it.itemId || it.cn })}</b>${it.en ? ` <span class="ent-en">${IL.highlightMatch(it.en, q)}</span>` : ""}</td>
            <td class="n">${it.price != null ? it.price.toLocaleString() + "G" : "—"}</td>
            <td class="n">${it.stock === "1" ? `<span class="one">1</span>` : U.esc(it.stock || "—")}</td>
            <td class="note">${IL.highlightMatch(it.note, q)}${it.weaponReason ? `${it.note ? " · " : ""}<span class="hint">${U.esc(it.weaponReason)}</span>` : ""}</td>
            <td class="hint">${U.esc(it.src)}</td>
          </tr>`).join("")}
        </table></div></div>
      </details>`).join("") : `<section class="alerts"><p class="txt">没有匹配的商店物品，换个关键词或重置筛选。</p></section>`
    ) : "";

    const notes = [
      ...(D.notes || []).map(U.esc),
      wtSrc.url ? `武器评级来源：<a href="${U.esc(wtSrc.url)}" target="_blank" rel="noopener">${U.esc(wtSrc.title || "武器评级")}</a>（${U.esc(wtSrc.author || "")}）。` : "",
      `数据来源：${U.esc(D.sources || "")}。`,
    ].filter(Boolean);

    return `<p class="lede">全站 527 件道具独立百科 · 四源交叉核验旺达尔商会以物易物（含可换章节与主角标记）· 材料反查与城镇商店。全站搜索支持中文、英文、汉语拼音全拼与首字母。</p>
      <div class="filterbar">
        <input type="search" id="itemQuery" data-item-q placeholder="搜道具、材料、章节、主角或拼音/首字母（如 mhmj / 魅惑面具 / jialan / 佳兰 / dmnj / 巴谷）" value="${U.esc(q)}" aria-label="搜索道具与材料">
        <div class="fchips">${chips}</div>
      </div>
      <div class="sk-filter-row"><span class="sk-flbl">主角可换</span><div class="pills">${heroChips}</div></div>
      ${wtChips ? `<div class="sk-filter-row"><span class="sk-flbl">武器评级</span><div class="pills">${wtChips}</div></div>` : ""}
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
