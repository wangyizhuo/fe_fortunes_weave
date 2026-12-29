/* 全站地点自动识别、本地局部地图缩略图裁剪计算与双链（本地地图定位 + fireemblem.top/maps 外链）纯核心逻辑
 * 零浏览器耦合纯函数层，Browser 与 Node.js 通用（UMD 导出）。
 */
(function (root, factory) {
  const utils =
    typeof module === "object" && module.exports
      ? require("./utils.js")
      : root.FE.utils;
  const exploreLogic =
    typeof module === "object" && module.exports
      ? require("./explore_logic.js")
      : root.FE.exploreLogic;
  const api = factory(utils, exploreLogic);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.placeLinksLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U, EL) {
  // 常见简称/别名 -> 规范地点名（匹配顺序遵循最长优先，绝不拆碎完整地名）
  const PLACE_ALIASES = {
    "马兹神殿主殿": "马兹神殿 主殿",
    "马兹神殿分殿": "帝都鞑古席翁",
    "马兹神殿": "马兹神殿 主殿",
    "马兹主殿": "马兹神殿 主殿",
    "马兹门": "马兹神殿 主殿",
    "柯雷尔神殿": "柯雷尔神殿 主殿",
    "茱拉神殿": "茱拉神殿 主殿",
    "帝都": "帝都鞑古席翁",
    "帝都港": "帝都鞑古席翁",
    "蒙思": "城塞都市蒙思",
    "布雷斯顿": "王都布雷斯顿",
    "艾欧站": "艾欧希德站",
    "东站": "东阿玛尔忒娅站",
    "西站": "西阿玛尔忒娅站",
    "无名岛": "地图上没有的岛",
    "地图未标记的岛": "地图上没有的岛",
    "瀑布洞窟": "瀑布内侧洞窟",
    "塔尔博斯南道": "塔尔伯斯南道",
    "塔尔博斯北道": "塔尔伯斯北道",
    "欧加斯山道": "奥加斯山道",
    "索尔特南关": "索鲁特南关",
    "索尔特北关": "索鲁特北关",
    "雷利亚关": "雷里亚关",
    "穆斯塔桥关": "姆斯特桥关",
    "帕恩朵拉": "帕恩朵拉港都",
    "昆仑之乡": "昆仑之里",
    "阿帝堤": "阿帝堤洞窟",
    "伊亚佩托斯": "伊亚佩托斯大洞窟",
    "达玛先": "达玛先海岬",
    "达妲": "达妲平原",
    "塞多": "塞多堡垒",
    "迪欧涅": "迪欧涅堡垒",
    "凯隆": "凯隆站",
    "帝都达格席翁": "帝都鞑古席翁",
    "城塞都市蒙斯": "城塞都市蒙思",
    "潘多拉港": "帕恩朵拉港都",
    "海都阿莱克托": "海都阿雷库托",
    "卡利亚涅拉港": "卡里亚涅拉港",
    "雷吉亚镇": "雷基亚镇",
    "菲娜渔村": "菲那渔村",
    "王都格兰阿拉贡": "王都格兰·亚拉功",
    "维利村": "威利村",
    "黑烟之谷达米纳": "黑烟谷达·米纳",
    "基拉村": "奇拉村",
    "阿吉尼奥村": "阿奇纽村",
    "领都卡西特": "领都卡西托",
    "王都梅盖拉": "王都美盖拉",
    "莱欧港": "莱伊·欧港",
    "贝奈特纳什村": "贝涅托那许村",
    "托巴林村": "托巴霖村",
    "马翁城郭": "马恩城郭",
    "雅曼村": "亚曼村",
    "里贝拉村": "利贝拉村",
    "奥伦斯镇": "欧连斯镇",
    "戴蒙村": "迪莫尼库村",
    "尼萨港": "尼札港",
    "巴尔斯克驿站镇": "巴斯克旅宿街",
    "瓦尔哈拉矿山": "瓦卢哈拉矿山",
    "沙影砦": "沙影堡垒",
    "巨人足迹砦": "巨人足迹堡垒",
    "幽暗洞窟": "阴暗洞窟",
  };

  // 避免将极短泛词误识别为地名
  const BLOCKED_TOKENS = new Set([
    "市场", "广场", "剧场", "港口", "港都", "神殿", "驿站", "迷宫", "商会", "主殿",
    "沙漠", "洞窟", "平原", "海岬", "山顶", "祭坛", "要塞", "堡垒", "森林", "溪谷",
  ]);

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function normNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * 计算本地世界地图（默认 3328×2560）围绕 (x, y) 裁剪到指定缩略图盒子的精确参数（CSS 背景定位 + SVG viewBox + 精准标记点坐标）。
   */
  function computeMapThumbCrop(x, y, opts) {
    const o = opts || {};
    const mapW = normNum(o.mapWidth, 3328);
    const mapH = normNum(o.mapHeight, 2560);
    const width = Math.max(16, normNum(o.width, 28));
    const height = Math.max(12, normNum(o.height, 20));
    const cropW = Math.min(mapW, Math.max(260, normNum(o.cropWidth, 760)));
    const scale = width / cropW;
    const cropH = Math.min(mapH, height / scale);
    const bgWidth = mapW * scale;
    const bgHeight = mapH * scale;

    const px = Math.max(0, Math.min(mapW, normNum(x, mapW / 2)));
    const py = Math.max(0, Math.min(mapH, normNum(y, mapH / 2)));

    const rawBgX = width / 2 - px * scale;
    const rawBgY = height / 2 - py * scale;
    const minBgX = Math.min(0, width - bgWidth);
    const minBgY = Math.min(0, height - bgHeight);
    const bgPosX = Math.max(minBgX, Math.min(0, rawBgX));
    const bgPosY = Math.max(minBgY, Math.min(0, rawBgY));

    const dotX = Math.max(2, Math.min(width - 2, px * scale + bgPosX));
    const dotY = Math.max(2, Math.min(height - 2, py * scale + bgPosY));

    const vx = Math.max(0, Math.min(mapW - cropW, -bgPosX / scale));
    const vy = Math.max(0, Math.min(mapH - cropH, -bgPosY / scale));

    return {
      width,
      height,
      bgWidth: Math.round(bgWidth * 10) / 10,
      bgHeight: Math.round(bgHeight * 10) / 10,
      bgPosX: Math.round(bgPosX * 10) / 10,
      bgPosY: Math.round(bgPosY * 10) / 10,
      dotX: Math.round(dotX * 10) / 10,
      dotY: Math.round(dotY * 10) / 10,
      viewBox: [Math.round(vx), Math.round(vy), Math.round(cropW), Math.round(cropH)],
    };
  }

  /**
   * 基于 explore.json 构建统一地点索引表（涵盖 placeIndex、章节节点、当前路线点位、驿站、据点与常用别名）。
   */
  function buildPlaceRegistry(exploreData, routeKey) {
    const data = exploreData || {};
    const rk = routeKey || data.defaultRoute || "dietrich";
    const mapImage = data.mapImage || "./assets/world_map.jpg";
    const mapWidth = normNum(data.mapWidth, 3328);
    const mapHeight = normNum(data.mapHeight, 2560);
    const fame = data.currentRenown;

    const byName = new Map();
    const byNodeId = new Map();
    const bySpotId = new Map();

    const makeFallbackFeUrl = (name, spotId) => {
      if (EL && typeof EL.buildFetopMapUrl === "function") {
        return EL.buildFetopMapUrl({
          routeKey: rk,
          fame,
          spotId: spotId && /^(?:\d+|custom-[\w-]+)$/.test(String(spotId)) ? String(spotId) : "",
          query: name,
          scope: "all",
        });
      }
      return `https://fireemblem.top/maps?q=${encodeURIComponent(String(name || ""))}&scope=all`;
    };

    const upsert = (raw) => {
      if (!raw || !raw.name) return;
      const name = String(raw.name).trim();
      if (!name || name.length < 2) return;
      const prev = byName.get(name);
      const x = Number.isFinite(Number(raw.x)) ? Number(raw.x) : (prev ? prev.x : null);
      const y = Number.isFinite(Number(raw.y)) ? Number(raw.y) : (prev ? prev.y : null);
      if (x == null || y == null) return;
      const merged = {
        name,
        kind: String(raw.kind || (prev && prev.kind) || ""),
        x,
        y,
        region: String(raw.region || (prev && prev.region) || ""),
        nearestStation: String(raw.nearestStation || (prev && prev.nearestStation) || ""),
        feMapUrl: String(raw.feMapUrl || (prev && prev.feMapUrl) || makeFallbackFeUrl(name, raw.fetopPinId || "")),
        chapterNodeId: String(raw.chapterNodeId || (prev && prev.chapterNodeId) || ""),
        exploreSpotId: String(raw.exploreSpotId || (prev && prev.exploreSpotId) || ""),
      };
      byName.set(name, merged);
      if (merged.chapterNodeId) byNodeId.set(merged.chapterNodeId, merged);
      if (merged.exploreSpotId) bySpotId.set(merged.exploreSpotId, merged);
    };

    // 1) 全量后端预解析 placeIndex（含全部 283+ 地标/28关卡/11驿站/神殿/城镇/救世篇补点）
    for (const p of data.placeIndex || []) {
      upsert(p);
    }

    // 2) 当前路线 spots / stations / hubs（切换主角路线时自动使用当前路线坐标与链接）
    const rObj = data.routes && data.routes[rk];
    if (rObj) {
      for (const st of rObj.stations || []) {
        upsert({ name: st.name, kind: "驿站", x: st.x, y: st.y, feMapUrl: st.feMapUrl });
      }
      for (const hb of rObj.hubs || []) {
        upsert({ name: hb.name, kind: "据点", x: hb.x, y: hb.y, feMapUrl: hb.feMapUrl });
      }
      for (const sp of rObj.spots || []) {
        const cleanName = sp.placeName || String(sp.name || "").replace(/（范达尔商会）$/, "");
        upsert({
          name: cleanName,
          kind: sp.type || "",
          x: sp.x,
          y: sp.y,
          region: sp.region || "",
          nearestStation: sp.nearestStation || "",
          feMapUrl: sp.feMapUrl || "",
          fetopPinId: sp.fetopPinId || "",
          exploreSpotId: sp.id || "",
        });
      }
    }

    // 3) 当前章节规划节点（优先级最高，保留 chapterNodeId）
    const cp = data.chapterPlan;
    if (cp && Array.isArray(cp.mapNodes)) {
      for (const nd of cp.mapNodes) {
        if (!nd || !nd.name) continue;
        // 若节点名带箭头（如「南侧通道 → 昆仑之乡」），同时索引整名与拆段名
        upsert({
          name: nd.name,
          kind: nd.kind || "关键点",
          x: nd.x,
          y: nd.y,
          region: nd.region || "",
          nearestStation: nd.nearestStation || "",
          feMapUrl: nd.feMapUrl || "",
          chapterNodeId: nd.id || "",
        });
      }
    }

    // 4) 绑定安全别名（不覆盖已存在的真实同名点）
    const aliasLookup = new Map();
    for (const [alias, target] of Object.entries(PLACE_ALIASES)) {
      if (byName.has(alias)) continue;
      const hit = byName.get(target);
      if (hit) aliasLookup.set(alias, hit);
    }

    // 5) 按长度降序编译单一高效率正则
    const allTokens = [];
    for (const k of byName.keys()) {
      if (k.length >= 2 && !BLOCKED_TOKENS.has(k)) allTokens.push(k);
    }
    for (const k of aliasLookup.keys()) {
      if (k.length >= 2 && !BLOCKED_TOKENS.has(k)) allTokens.push(k);
    }
    allTokens.sort((a, b) => b.length - a.length || a.localeCompare(b));
    const regex = allTokens.length
      ? new RegExp(allTokens.map(escapeRegex).join("|"), "g")
      : null;

    return {
      routeKey: rk,
      mapImage,
      mapWidth,
      mapHeight,
      byName,
      aliasLookup,
      byNodeId,
      bySpotId,
      sortedNames: allTokens,
      regex,
    };
  }

  /**
   * 按地名或别名解析地点对象；不存在则返回 null。
   */
  function resolvePlace(registry, rawName) {
    if (!registry || !rawName) return null;
    const s = String(rawName).trim();
    if (!s) return null;
    if (registry.byName && registry.byName.has(s)) return registry.byName.get(s);
    if (registry.aliasLookup && registry.aliasLookup.has(s)) return registry.aliasLookup.get(s);
    const cleaned = s.replace(/（范达尔商会）$/, "").trim();
    if (cleaned !== s) {
      if (registry.byName && registry.byName.has(cleaned)) return registry.byName.get(cleaned);
      if (registry.aliasLookup && registry.aliasLookup.has(cleaned)) return registry.aliasLookup.get(cleaned);
    }
    return null;
  }

  /**
   * 渲染独立的本地地图裁剪缩略图（卡片/步骤/表格专用），点击直接定位到本站地图，悬停触发高清放大预览。
   */
  function renderLocalThumbButton(registry, place, opts) {
    if (!place || !Number.isFinite(Number(place.x)) || !Number.isFinite(Number(place.y))) return "";
    const o = opts || {};
    const width = normNum(o.width, 64);
    const height = normNum(o.height, 44);
    const cropWidth = normNum(o.cropWidth, 760);
    const mapImage = o.mapImage || (registry && registry.mapImage) || "./assets/world_map.jpg";
    const mapW = o.mapWidth || (registry && registry.mapWidth) || 3328;
    const mapH = o.mapHeight || (registry && registry.mapHeight) || 2560;
    const crop = computeMapThumbCrop(place.x, place.y, { mapWidth: mapW, mapHeight: mapH, width, height, cropWidth });
    const scope = o.scope || "chapter";
    const cls = ["pl-card-thumb", o.className || ""].filter(Boolean).join(" ");
    const feUrl = place.feMapUrl || "";

    return `<button type="button" class="${U.esc(cls)}" data-pl-jump="${U.esc(scope)}" data-pl-name="${U.esc(place.name)}" data-pl-x="${U.esc(String(place.x))}" data-pl-y="${U.esc(String(place.y))}" data-pl-node="${U.esc(place.chapterNodeId || "")}" data-pl-spot="${U.esc(place.exploreSpotId || "")}" data-pl-fe="${U.esc(feUrl)}" data-pl-kind="${U.esc(place.kind || "")}" data-pl-region="${U.esc(place.region || "")}" data-pl-stn="${U.esc(place.nearestStation || "")}" style="width:${width}px;height:${height}px;background-image:url('${U.esc(mapImage)}');background-size:${crop.bgWidth}px ${crop.bgHeight}px;background-position:${crop.bgPosX}px ${crop.bgPosY}px" title="本地地图缩略图：点击在本站地图定位「${U.esc(place.name)}」（悬停放大预览）" aria-label="本地地图定位 ${U.esc(place.name)}"><i class="pl-dot" style="left:${crop.dotX}px;top:${crop.dotY}px" aria-hidden="true"></i></button>`;
  }

  /**
   * 渲染单个行内地点双链标签（内置本地局部地图微缩略图 + 本站大地图一键居中定位 + fireemblem.top/maps 外链）。
   */
  function renderPlaceChipHtml(registry, place, displayLabel, opts) {
    if (!place) return U.esc(displayLabel || "");
    const o = opts || {};
    const label = displayLabel != null ? String(displayLabel) : place.name;
    const scope = o.scope || "chapter";
    const showThumb = o.thumb !== false;
    const mapImage = o.mapImage || (registry && registry.mapImage) || "./assets/world_map.jpg";
    const mapW = o.mapWidth || (registry && registry.mapWidth) || 3328;
    const mapH = o.mapHeight || (registry && registry.mapHeight) || 2560;
    const tw = normNum(o.thumbWidth, 26);
    const th = normNum(o.thumbHeight, 18);
    const crop = computeMapThumbCrop(place.x, place.y, {
      mapWidth: mapW,
      mapHeight: mapH,
      width: tw,
      height: th,
      cropWidth: normNum(o.cropWidth, 720),
    });
    const feUrl = place.feMapUrl || "";
    const thumbHtml = showThumb
      ? `<span class="pl-mini-thumb" style="width:${tw}px;height:${th}px;background-image:url('${U.esc(mapImage)}');background-size:${crop.bgWidth}px ${crop.bgHeight}px;background-position:${crop.bgPosX}px ${crop.bgPosY}px" aria-hidden="true"><i class="pl-dot" style="left:${crop.dotX}px;top:${crop.dotY}px"></i></span>`
      : "";
    const extHtml = feUrl
      ? `<a class="pl-ext" href="${U.esc(feUrl)}" target="_blank" rel="noopener" title="在 fireemblem.top 交互世界地图定位「${U.esc(place.name)}」" aria-label="在 fireemblem.top 打开 ${U.esc(place.name)}">↗</a>`
      : "";
    return `<span class="pl-ref" data-pl-name="${U.esc(place.name)}" data-pl-x="${U.esc(String(place.x))}" data-pl-y="${U.esc(String(place.y))}" data-pl-node="${U.esc(place.chapterNodeId || "")}" data-pl-spot="${U.esc(place.exploreSpotId || "")}" data-pl-fe="${U.esc(feUrl)}" data-pl-kind="${U.esc(place.kind || "")}" data-pl-region="${U.esc(place.region || "")}" data-pl-stn="${U.esc(place.nearestStation || "")}" data-pl-scope="${U.esc(scope)}"><button type="button" class="pl-loc-btn" data-pl-jump="${U.esc(scope)}" title="点击在本站地图居中定位「${U.esc(place.name)}」｜悬停查看高清局部地图缩略图">${thumbHtml}<span class="pl-name">${U.esc(label)}</span></button>${extHtml}</span>`;
  }

  /**
   * 扫描任意描述文本，将其中出现的所有已知地点安全替换为「本地微缩略图 + 本站地图定位 + fireemblem.top/maps 外链」双链标签。
   * 其余非地点文本严格经 U.esc() 转义，绝不产生 XSS 或嵌套标签。
   */
  function linkifyPlacesInText(registry, text, opts) {
    const s = String(text ?? "");
    if (!s || !registry || !registry.regex) return U.esc(s);
    const re = new RegExp(registry.regex.source, "g");
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out += U.esc(s.slice(last, m.index));
      const matched = m[0];
      const pl = resolvePlace(registry, matched);
      if (pl) {
        out += renderPlaceChipHtml(registry, pl, matched, opts);
      } else {
        out += U.esc(matched);
      }
      last = m.index + matched.length;
    }
    if (last < s.length) out += U.esc(s.slice(last));
    return out;
  }

  return {
    PLACE_ALIASES,
    computeMapThumbCrop,
    buildPlaceRegistry,
    resolvePlace,
    renderLocalThumbButton,
    renderPlaceChipHtml,
    linkifyPlacesInText,
  };
});
