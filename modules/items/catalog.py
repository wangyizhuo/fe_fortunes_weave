"""道具 / 材料采集 · 纯业务逻辑（零 HTML 耦合，完全可单元测试）。

输入：
  - config/items_config.json + dietrich/shops-src/weapons.tsv + config/weapon_tier_ref.json
  - config/metadata/hyperwiki_barter.json（天馬騎士団解包 132 条以物易物与酒馆调制全表）
  - config/metadata/fw_items.json / fw_misc.json / fw_quests.json / fw_paralogues.json
  - config/metadata/world_map_fetop.json（5 线大地图点位与采集深链）
  - config/fireemblem_top_recruitment.json / config/explore_map_ref.json / config/explore_config.json

输出：
  - towns        : 按城镇组织的武器、盾、教本、手形、武具箱、道具列表
  - barter       : 经四源交叉核验的范达尔商会以物易物全表（含章节、主角可用标记、核验说明）
  - tavernDrinks : 帝都酒馆调制饮品全表（14 款）
  - materials    : 按材料名反查可兑换装备与任务/重建用途索引
  - itemsCatalog : 全 527 件道具独立百科数据（每件均含完整获取方式与全部用途）
  - weaponTiers  : 最强武器评级总榜
  - csvRows      : 供导出的表格行
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
ALL_PART1_HEROES = ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"]
ROUTE_ID_TO_HERO = {
    "カイ": "凯伊",
    "ディートリヒ": "迪托利希",
    "セオドラ": "赛奥朵拉",
    "レダ": "蕾达",
}
FETOP_ROUTE_PREF = ("ディートリヒ", "救世編", "カイ", "セオドラ", "レダ")
_KANA_RE = re.compile(r"[\u3040-\u30ff]+")


def parse_materials(cost_str: str) -> list[dict[str, Any]]:
    """解析 'バクx10,キンバイx3' 或 'Paradise Fish ×1' 为结构化材料需求列表。"""
    if not cost_str:
        return []
    out: list[dict[str, Any]] = []
    for raw in re.split(r"[,、，]+", cost_str.strip()):
        part = raw.strip()
        if not part:
            continue
        m = re.match(r"^(.+?)\s*[x×\*]\s*(\d+)$", part, flags=re.IGNORECASE)
        if m:
            out.append({"material": m.group(1).strip(), "qty": int(m.group(2))})
        else:
            out.append({"material": part, "qty": 1})
    return out


def _clean_text(s: Any) -> str:
    """清理文本并确保不泄漏裸日文假名。"""
    t = str(s or "").strip()
    if not t:
        return ""
    if _KANA_RE.search(t):
        t = _KANA_RE.sub("", t).strip()
        t = re.sub(r"\s{2,}", " ", t)
    return t


def _load_json_safe(path: Path) -> Any:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _index_weapon_tiers(
    weapon_tiers: dict[str, Any] | None,
    aliases: dict[str, str] | None = None,
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    by_jp: dict[str, dict[str, Any]] = {}
    by_cn: dict[str, dict[str, Any]] = {}
    if not weapon_tiers:
        return by_jp, by_cn
    al = aliases or {}
    for w in weapon_tiers.get("weapons") or []:
        if w.get("jp"):
            by_jp[w["jp"]] = w
        for k in (w.get("name"), w.get("repoName"), w.get("officialName")):
            if k:
                by_cn[k] = w
                if k in al:
                    by_cn[al[k]] = w
    return by_jp, by_cn


def format_hero_badge(
    heroes: list[str],
    part: str = "第1部 / 第3部",
    place_restricted: bool = False,
) -> tuple[bool, str]:
    """根据可用主角列表与部数生成统一的可读徽章文案。"""
    ordered = [h for h in ALL_PART1_HEROES if h in heroes]
    if part == "第3部":
        return True, "全部主角（第3部救世篇）"
    if len(ordered) == 4:
        return True, "全部主角"
    if not ordered:
        return False, "限定路线"
    short_map = {"凯伊": "凯伊", "迪托利希": "迪", "赛奥朵拉": "赛", "蕾达": "蕾"}
    if len(ordered) == 1:
        return False, f"仅{ordered[0]}篇"
    joined = " / ".join(short_map.get(h, h) for h in ordered)
    if ordered == ["迪托利希", "赛奥朵拉", "蕾达"]:
        if place_restricted and "第3部" in part:
            return False, "迪 / 赛 / 蕾（第1部凯伊不可达；第3部全开）"
        return False, "仅迪 / 赛 / 蕾（非凯伊篇）"
    return False, f"仅{joined}"


def parse_barter_cond(cond_jp: str, place_meta: dict[str, Any]) -> dict[str, Any]:
    """将天馬騎士団解包条件 cond_jp + 地点路线可达性解析为纯中文结构化章节与主角可用性。"""
    raw = str(cond_jp or "").strip()
    place_routes = list(place_meta.get("part1Routes") or ALL_PART1_HEROES)
    place_restricted = len(place_routes) < 4
    default_ch = str(place_meta.get("defaultChapter") or "第1部 自由探索 · 第3部")

    # 酒馆调制（兴行 2~5 级）
    m_tav = re.search(r"酒場興行(\d+)", raw)
    if m_tav:
        lv = int(m_tav.group(1))
        return {
            "chapter": f"第1部 酒馆兴行 Lv{lv} 起 · 第3部",
            "chapterOrder": 20 + lv,
            "part": "第1部 / 第3部",
            "heroes": list(ALL_PART1_HEROES),
            "allHeroes": True,
            "heroBadge": "全部主角",
            "isTavern": True,
            "tavernLv": lv,
        }

    # 第 3 部限定
    if raw == "3部":
        return {
            "chapter": "第3部 救世篇",
            "chapterOrder": 30,
            "part": "第3部",
            "heroes": list(ALL_PART1_HEROES),
            "allHeroes": True,
            "heroBadge": "全部主角（第3部救世篇）",
            "isTavern": False,
            "tavernLv": 0,
        }

    # 解析主角过滤标志（先与地点第 1 部可达路线求交集）
    heroes = list(place_routes)
    has_hero_cond = False
    if "Notカイ篇" in raw:
        heroes = [h for h in heroes if h != "凯伊"]
        has_hero_cond = True
    elif "カイ篇" in raw:
        heroes = [h for h in heroes if h == "凯伊"]
        has_hero_cond = True
    if "Notセオドラ篇" in raw:
        heroes = [h for h in heroes if h != "赛奥朵拉"]
        has_hero_cond = True
    elif "セオドラ篇" in raw:
        heroes = [h for h in heroes if h == "赛奥朵拉"]
        has_hero_cond = True
    if "Notディートリヒ篇" in raw:
        heroes = [h for h in heroes if h != "迪托利希"]
        has_hero_cond = True
    elif "ディートリヒ篇" in raw:
        heroes = [h for h in heroes if h == "迪托利希"]
        has_hero_cond = True
    if "Notレダ篇" in raw:
        heroes = [h for h in heroes if h != "蕾达"]
        has_hero_cond = True
    elif "レダ篇" in raw:
        heroes = [h for h in heroes if h == "蕾达"]
        has_hero_cond = True

    # 解析章节范围
    m_range = re.search(r"(\d+)章以降\s*(\d+)章以前", raw)
    m_from = re.search(r"(\d+)章以降", raw)
    m_exact = re.search(r"(\d+)章(?!以)", raw)
    is_part1_only = "1部" in raw
    part = "第1部" if is_part1_only else "第1部 / 第3部"
    if m_range:
        c1, c2 = int(m_range.group(1)), int(m_range.group(2))
        chapter = f"第1部 第{c1}~{c2}章"
        ch_order = c1
    elif m_from:
        c1 = int(m_from.group(1))
        chapter = f"第1部 第{c1}章起" if is_part1_only else f"第1部 第{c1}章起 · 第3部"
        ch_order = c1
    elif m_exact:
        c1 = int(m_exact.group(1))
        chapter = f"第1部 第{c1}章"
        ch_order = c1
    else:
        chapter = default_ch
        ch_order = 15

    all_heroes, hero_badge = format_hero_badge(
        heroes,
        part=part,
        place_restricted=(place_restricted and not has_hero_cond),
    )
    return {
        "chapter": chapter,
        "chapterOrder": ch_order,
        "part": part,
        "heroes": heroes,
        "allHeroes": all_heroes,
        "heroBadge": hero_badge,
        "isTavern": False,
        "tavernLv": 0,
    }


def _fetop_url(route_id: str, pin_key: str) -> str:
    return f"https://fireemblem.top/maps?chapter={quote(route_id, safe='')}&focus={quote(pin_key, safe='')}"


def _split_outside_parens(text: str) -> list[str]:
    """仅在括号外按顿号/逗号切分，避免把「（库存1，150G）」拆裂为残片。"""
    s = str(text or "").strip()
    if not s:
        return []
    out: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in s:
        if ch in "（(":
            depth += 1
            buf.append(ch)
        elif ch in "）)":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif depth == 0 and ch in "、，,":
            seg = "".join(buf).strip()
            if seg:
                out.append(seg)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        out.append(tail)
    return out


def _compass_region(x: float, y: float, cx: float, cy: float) -> str:
    dx, dy = x - cx, y - cy
    if dx * dx + dy * dy < 160 * 160:
        return "帝都近郊"
    ns = "北" if dy < -95 else ("南" if dy > 95 else "")
    ew = "西" if dx < -95 else ("东" if dx > 95 else "")
    return f"帝都{ew}{ns}" if (ew or ns) else "帝都近郊"


def _nearest_station_name(x: float, y: float, stations: list[dict[str, Any]]) -> str:
    if not stations:
        return ""
    best = min(stations, key=lambda st: (float(st["x"]) - x) ** 2 + (float(st["y"]) - y) ** 2)
    return str(best.get("n") or "")


def _canonicalize_place(raw_place: str, place_aliases: dict[str, str]) -> str:
    p = str(raw_place or "").strip()
    if not p:
        return ""
    p = re.sub(r"\s+", " ", p)
    if p in place_aliases:
        return place_aliases[p]
    p_dot = p.replace("・", "·")
    if p_dot in place_aliases:
        return place_aliases[p_dot]
    return p


def _build_fetop_map_indexes(
    wmap: dict[str, Any] | None,
    eref: dict[str, Any] | None = None,
    munlocks: dict[str, Any] | None = None,
    place_aliases: dict[str, str] | None = None,
) -> tuple[dict[str, str], dict[str, list[dict[str, Any]]], dict[str, dict[str, Any]]]:
    """从 world_map_fetop.json + explore_map_ref.json + map_unlocks.json 提取：
    (地点中文名→最优 fireemblem.top URL, 材料中文名→5线采集点列表, 地点中文名→完整地图坐标/章节元数据 placeMeta)。
    """
    p_aliases = place_aliases or {}
    place_urls: dict[str, tuple[int, str]] = {}
    pin_info_by_key: dict[str, dict[str, Any]] = {}
    fetop_routes_by_name: dict[str, set[str]] = {}
    fetop_p3_names: set[str] = set()
    fetop_best_pin: dict[str, tuple[int, dict[str, Any], str]] = {}
    fetop_by_ch_tail: dict[tuple[str, str], dict[str, Any]] = {}

    if isinstance(wmap, dict):
        for m in wmap.get("maps") or []:
            rid = str(m.get("id") or "")
            pref = FETOP_ROUTE_PREF.index(rid) if rid in FETOP_ROUTE_PREF else 99
            hero = ROUTE_ID_TO_HERO.get(rid, "")
            is_p3 = rid == "救世編"
            for p in m.get("pins") or []:
                pk = str(p.get("k") or "")
                name = str(p.get("n") or "").strip()
                if not pk or not name:
                    continue
                url = _fetop_url(rid, pk)
                tail = pk.split("|", 1)[1] if "|" in pk else pk
                fetop_by_ch_tail[(rid, tail)] = p
                pin_info_by_key[pk] = {
                    "routeId": rid,
                    "hero": hero,
                    "isPart3": is_p3,
                    "name": name,
                    "url": url,
                    "pref": pref,
                }
                base_name = re.sub(r"[（(].*?[）)]$", "", name).strip()
                for cand in (name, base_name):
                    if not cand:
                        continue
                    if hero:
                        fetop_routes_by_name.setdefault(cand, set()).add(hero)
                    if is_p3:
                        fetop_p3_names.add(cand)
                    if cand not in place_urls or pref < place_urls[cand][0]:
                        place_urls[cand] = (pref, url)
                    if cand not in fetop_best_pin or pref < fetop_best_pin[cand][0]:
                        fetop_best_pin[cand] = (pref, p, url)

    place_url_by_cn = {k: v[1] for k, v in place_urls.items()}

    # 1) 从 explore_map_ref.json 读取 3328×2560 本地大地图精确像素坐标并拟合 fetop→local 仿射变换
    ref_pins = (eref.get("pins") or []) if isinstance(eref, dict) else []
    route_pref_ref = ("dietrich", "kai", "theodora", "leda")
    ref_coords: dict[str, tuple[int, dict[str, Any]]] = {}
    dt_stations: list[dict[str, Any]] = []
    aff_pairs: list[tuple[float, float, float, float]] = []
    def_cx, def_cy = 1528.0, 1020.0

    for rp in ref_pins:
        rkey = str(rp.get("r") or "")
        nm = str(rp.get("n") or "").strip()
        if not nm:
            continue
        pref = route_pref_ref.index(rkey) if rkey in route_pref_ref else 9
        if rkey == "dietrich":
            if rp.get("t") == "驿站":
                dt_stations.append(rp)
            if "帝都" in nm and rp.get("t") == "据点":
                def_cx, def_cy = float(rp["x"]), float(rp["y"])
            fp = fetop_by_ch_tail.get(("ディートリヒ", str(rp.get("id") or "")))
            if fp and fp.get("x") and fp.get("y") and rp.get("x") and rp.get("y"):
                aff_pairs.append((float(fp["x"]), float(fp["y"]), float(rp["x"]), float(rp["y"])))
        if nm not in ref_coords or pref < ref_coords[nm][0]:
            ref_coords[nm] = (pref, rp)

    if len(aff_pairs) >= 10:
        nn = len(aff_pairs)
        mx = sum(a for a, _, _, _ in aff_pairs) / nn
        my = sum(b for _, b, _, _ in aff_pairs) / nn
        mc = sum(c for _, _, c, _ in aff_pairs) / nn
        md = sum(d for _, _, _, d in aff_pairs) / nn
        ax = sum((a - mx) * (c - mc) for a, _, c, _ in aff_pairs) / max(1e-6, sum((a - mx) ** 2 for a, _, _, _ in aff_pairs))
        bx = mc - ax * mx
        ay = sum((b - my) * (d - md) for _, b, _, d in aff_pairs) / max(1e-6, sum((b - my) ** 2 for _, b, _, _ in aff_pairs))
        by = md - ay * my
    else:
        ax, bx, ay, by = 1.08728, -43.84, 1.08376, 88.35

    # 2) 从 map_unlocks.json 提取特殊开路/关卡名声条件
    special_unlock_ch: dict[str, str] = {}
    if isinstance(munlocks, dict):
        for conn in munlocks.get("connections") or []:
            tnm = _canonicalize_place(str(conn.get("target_name") or ""), p_aliases)
            ren = conn.get("prereq_renown")
            cat = str(conn.get("category") or "")
            if not tnm:
                continue
            if cat == "desert_oneway":
                special_unlock_ch[tnm] = f"第1部 自由探索（名声{ren}+南入沙漠）· 第3部" if ren else "第1部 自由探索（沙漠）· 第3部"
            elif cat == "dungeon_gate":
                special_unlock_ch[tnm] = "第1部 自由探索（通迷宫开路）· 第3部"
            elif cat == "sea_route":
                special_unlock_ch[tnm] = "第1部 自由探索（海路）· 第3部"
            elif ren:
                special_unlock_ch[tnm] = f"第1部 自由探索（名声{ren}+）· 第3部"
        for cp in munlocks.get("checkpoints") or []:
            cnm = _canonicalize_place(str(cp.get("name") or ""), p_aliases)
            ren = cp.get("renown_req")
            if cnm and ren and cnm not in special_unlock_ch:
                special_unlock_ch[cnm] = f"第1部 自由探索（名声{ren}+）· 第3部"

    # 3) 汇总全地点 placeMeta（覆盖所有 5 线 fetop + explore_map_ref 点位）
    place_meta_all: dict[str, dict[str, Any]] = {}
    fetop_cat_kind = {
        "town": "据点",
        "city": "据点",
        "village": "据点",
        "port": "港口",
        "dungeon": "迷宫",
        "shrine": "神殿",
        "station": "驿站",
        "gate": "关卡",
        "check": "关卡",
        "spot": "探索点",
        "gather": "采集点",
    }

    def _default_place_chapter(pname: str, p1_routes: list[str], has_p3: bool) -> str:
        if pname == "帝都鞑古席翁":
            return "第1部 第4章起 · 第3部"
        if pname in special_unlock_ch:
            return special_unlock_ch[pname]
        if not p1_routes and has_p3:
            return "第3部 救世篇"
        if p1_routes and has_p3:
            return "第1部 第5章起（自由探索）· 第3部"
        if p1_routes:
            return "第1部 第5章起（自由探索）"
        return "第1部 自由探索 · 第3部"

    all_place_names = sorted(set(ref_coords.keys()) | set(fetop_best_pin.keys()))
    for nm in all_place_names:
        p1_list = [h for h in ALL_PART1_HEROES if h in fetop_routes_by_name.get(nm, set())]
        has_p3 = nm in fetop_p3_names
        if nm in ref_coords:
            rp = ref_coords[nm][1]
            lx, ly = round(float(rp["x"]), 1), round(float(rp["y"]), 1)
            kind = str(rp.get("t") or "地标")
        else:
            fp = fetop_best_pin[nm][1]
            if not fp.get("x") or not fp.get("y"):
                continue
            lx = round(ax * float(fp["x"]) + bx, 1)
            ly = round(ay * float(fp["y"]) + by, 1)
            raw_c = str(fp.get("c") or "").lower()
            kind = fetop_cat_kind.get(raw_c, "探索点")
        fe_url = place_url_by_cn.get(nm, "")
        place_meta_all[nm] = {
            "name": nm,
            "x": lx,
            "y": ly,
            "kind": kind,
            "region": _compass_region(lx, ly, def_cx, def_cy),
            "nearestStation": _nearest_station_name(lx, ly, dt_stations),
            "feMapUrl": fe_url,
            "part1Routes": p1_list,
            "hasPart3": has_p3,
            "defaultChapter": _default_place_chapter(nm, p1_list, has_p3),
        }

    # 为别名补充 URL 与元数据映射
    for al, canon in p_aliases.items():
        if canon in place_url_by_cn and al not in place_url_by_cn:
            place_url_by_cn[al] = place_url_by_cn[canon]
        if canon in place_meta_all and al not in place_meta_all:
            place_meta_all[al] = dict(place_meta_all[canon])

    # 4) 材料 5 线采集点（附带精确可采章节！）
    mat_spots: dict[str, list[dict[str, Any]]] = {}
    if isinstance(wmap, dict):
        for mat in wmap.get("mats") or []:
            zh = str(mat.get("zh") or "").strip()
            if not zh:
                continue
            by_place: dict[str, dict[str, Any]] = {}
            for pk in mat.get("at") or []:
                info = pin_info_by_key.get(str(pk))
                if not info:
                    continue
                pname = info["name"]
                rec = by_place.setdefault(
                    pname,
                    {
                        "place": pname,
                        "heroes": set(),
                        "hasPart3": False,
                        "pref": 99,
                        "fetopUrl": info["url"],
                    },
                )
                if info["hero"]:
                    rec["heroes"].add(info["hero"])
                if info["isPart3"]:
                    rec["hasPart3"] = True
                if info["pref"] < rec["pref"]:
                    rec["pref"] = info["pref"]
                    rec["fetopUrl"] = info["url"]

            spots_list: list[dict[str, Any]] = []
            for pname, rec in sorted(by_place.items(), key=lambda kv: (-len(kv[1]["heroes"]), kv[0])):
                h_list = [h for h in ALL_PART1_HEROES if h in rec["heroes"]]
                pm = place_meta_all.get(pname)
                if not h_list and rec["hasPart3"]:
                    all_h, badge = True, "第3部 救世篇"
                    ch_txt = "第3部 救世篇"
                else:
                    part_lbl = "第1部 / 第3部" if rec["hasPart3"] else "第1部"
                    all_h, badge = format_hero_badge(h_list, part=part_lbl, place_restricted=(len(h_list) == 3))
                    ch_txt = (pm["defaultChapter"] if pm else ("第1部 第5章起（自由探索）· 第3部" if rec["hasPart3"] else "第1部 第5章起（自由探索）"))
                    if not rec["hasPart3"]:
                        ch_txt = re.sub(r"\s*·\s*第3部$", "", ch_txt).strip()
                spots_list.append({
                    "place": pname,
                    "chapter": ch_txt,
                    "allHeroes": all_h,
                    "heroBadge": badge,
                })
            mat_spots[zh] = spots_list

    return place_url_by_cn, mat_spots, place_meta_all


def _parse_hw_shop_cond(cond_jp: str, place_cn: str, kind_jp: str, place_meta_all: dict[str, dict[str, Any]]) -> tuple[int, str]:
    """将 hyperwiki 商店/安娜商店解锁条件转为 (排序权重, 纯中文可读章节)。"""
    raw = str(cond_jp or "").strip()
    if kind_jp == "アンナの店":
        if raw == "3部":
            return 30, "第3部 救世篇（安娜商店）"
        m = re.search(r"(\d+)章", raw)
        if m:
            c = int(m.group(1))
            return c, f"第1部 第{c}章（安娜商店）"
        return 10, "第1部 第10章起（安娜商店）"
    if raw == "3部":
        return 30, "第3部 救世篇"
    if "販売増加_最大" in raw:
        return 10, "第1部 第10章起 · 第3部"
    m_from = re.search(r"(\d+)章以降", raw)
    if m_from:
        c = int(m_from.group(1))
        if "カイ篇" in raw:
            return c, f"第1部 第{c}章起（凯伊篇）"
        return c, f"第1部 第{c}章起 · 第3部"
    m_exact = re.search(r"(\d+)章", raw)
    if m_exact:
        c = int(m_exact.group(1))
        return c, f"第1部 第{c}章"
    if raw == "1部":
        pm = place_meta_all.get(place_cn)
        base = pm["defaultChapter"] if pm else "第1部 第5章起（自由探索）"
        base = re.sub(r"\s*·\s*第3部$", "", base).strip()
        return 5, base
    pm = place_meta_all.get(place_cn)
    if pm:
        return (4 if place_cn == "帝都鞑古席翁" else 5), pm["defaultChapter"]
    return 5, ("第1部 第4章起 · 第3部" if place_cn == "帝都鞑古席翁" else "第1部 第5章起（自由探索）· 第3部")


def _summarize_recruitment_chapter(ch: dict[str, Any]) -> str:
    """从 fireemblem_top_recruitment.json 单名角色的 routes 汇总最早入队章节。"""
    routes = ch.get("routes") or {}
    if not isinstance(routes, dict):
        return "第1部 / 第3部"
    earliest_ch = 99
    earliest_ren: int | None = None
    has_p1 = False
    is_story_join = False
    for rt, info in routes.items():
        if not isinstance(info, dict):
            continue
        ch_s = str(info.get("chapter") or "").strip()
        cond_s = str(info.get("condition") or "").strip()
        if not ch_s or "不可" in ch_s or "不可" in cond_s or "无对应" in ch_s:
            continue
        has_p1 = True
        m = re.search(r"第(\d+)(?:[—~～-](\d+))?章", ch_s)
        if m:
            cnum = int(m.group(1))
            if cnum < earliest_ch:
                earliest_ch = cnum
        ren = info.get("renown")
        if isinstance(ren, int):
            if earliest_ren is None or ren < earliest_ren:
                earliest_ren = ren
        elif "自动" in cond_s or "初期" in cond_s or "主线" in cond_s or (m and int(m.group(1)) <= 2):
            is_story_join = True
    if not has_p1:
        return "第3部 救世篇"
    if earliest_ch < 99:
        if earliest_ren is not None:
            return f"第1部 第{earliest_ch}章起（最早名声{earliest_ren}）"
        if is_story_join:
            return f"第1部 第{earliest_ch}章（主线入队）"
        return f"第1部 第{earliest_ch}章起"
    if earliest_ren is not None:
        return f"第1部 自由探索（最早名声{earliest_ren}）"
    return "第1部 自由探索"


def _canonicalize_name(name: str, aliases: dict[str, str], valid_names: set[str]) -> str:
    n = str(name or "").strip()
    if n in valid_names:
        return n
    if n in aliases and aliases[n] in valid_names:
        return aliases[n]
    alt = n.replace("・", "·")
    if alt in valid_names:
        return alt
    if alt in aliases and aliases[alt] in valid_names:
        return aliases[alt]
    return n


def _extract_quest_hero_info(heroes_dict: dict[str, Any] | None, cond_text: str = "") -> tuple[list[str], bool, str, str]:
    """从 fw_quests / fw_paralogues 的 heroes 字典与 cond 提取可用主角、徽章与代表章节文本。"""
    if not isinstance(heroes_dict, dict):
        return list(ALL_PART1_HEROES), True, "全部主角", ""
    avail: list[str] = []
    chapters: list[str] = []
    has_p3_hero = False
    for h in ALL_PART1_HEROES:
        val = str(heroes_dict.get(h) or "").strip()
        if val and val not in ("-", "—", "×", "无", "不可"):
            avail.append(h)
            m = re.search(r"(\d+章(?:[～~]\d+章)?|第\d+部)", val)
            if m and m.group(1) not in chapters:
                chapters.append(m.group(1))
    sav_val = str(heroes_dict.get("救世主") or "").strip()
    if sav_val and sav_val not in ("-", "—", "×", "无", "不可"):
        has_p3_hero = True
        if not chapters:
            chapters.append("第3部 救世篇")
    if has_p3_hero and not avail:
        return list(ALL_PART1_HEROES), True, "全部主角（第3部救世篇）", "第3部 救世篇"
    all_h, badge = format_hero_badge(avail or list(ALL_PART1_HEROES), part="第1部")
    if not chapters and cond_text:
        m_ren = re.search(r"名声(?:等级|Lv|LV)?\s*(\d+)", cond_text)
        if m_ren:
            chapters.append(f"第1部 名声Lv{m_ren.group(1)}起")
    ch_str = " / ".join(chapters[:2]) if chapters else ""
    if ch_str and re.match(r"^\d+章", ch_str):
        # 统一把「10章 / 9章」格式化为「第1部 第9~10章」（或单章「第1部 第10章」）
        nums = [int(x) for x in re.findall(r"(\d+)章", ch_str)]
        if len(nums) == 2 and "～" not in ch_str and "~" not in ch_str and nums[0] != nums[1]:
            lo, hi = min(nums), max(nums)
            ch_str = f"第1部 第{lo}~{hi}章"
        else:
            ch_str = f"第1部 第{ch_str}"
    return avail, all_h, badge, ch_str


def _build_items_catalog(
    cfg: dict[str, Any],
    towns: dict[str, dict[str, Any]],
    barter: list[dict[str, Any]],
    tavern_drinks: list[dict[str, Any]],
    wt_by_jp: dict[str, dict[str, Any]],
    wt_by_cn: dict[str, dict[str, Any]],
    place_url_by_cn: dict[str, str],
    place_meta_all: dict[str, dict[str, Any]],
    mat_spots: dict[str, list[dict[str, Any]]],
    fwi: dict[str, Any] | None,
    eref: dict[str, Any] | None,
    hw_shop_chapters: dict[tuple[str, str], tuple[int, str]],
    hw_anna_shops: dict[str, list[dict[str, Any]]],
    weapon_eff_map: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, str], dict[str, list[dict[str, str]]]]:
    """构建全 527 件道具独立百科 itemsCatalog（含完整获取方式、章节、武器兵种特效与全部用途），并返回 name→id / name→cat 索引。"""
    aliases: dict[str, str] = cfg.get("itemAliases") or {}
    place_aliases: dict[str, str] = cfg.get("placeAliases") or {}
    item_en_names: dict[str, str] = cfg.get("itemEnNames") or {}
    weapon_names: dict[str, str] = cfg.get("weaponNames") or {}
    jp_item_names: dict[str, str] = cfg.get("jpItemNames") or {}

    def _canon_pl(raw_p: str) -> str:
        return _canonicalize_place(raw_p, place_aliases)

    def _shop_chapter(item_name: str, place_canon: str, kind: str, note: str = "") -> str:
        hw = hw_shop_chapters.get((item_name, place_canon))
        if hw:
            return hw[1]
        if "名声" in note:
            m_ren = re.search(r"名声\s*(?:Lv|LV)?\s*(\d+)", note)
            if m_ren:
                return f"第1部 名声Lv{m_ren.group(1)}起 · 第3部"
        if kind == "酒馆礼物商人":
            return "第1部 第4章起（酒馆开放）· 第3部"
        if kind == "旅行商人":
            return "第1部 自由探索（随机）· 第3部"
        if kind == "安娜商店":
            return "第1部 第10章起（安娜商店）"
        pm = place_meta_all.get(place_canon)
        if pm:
            return pm["defaultChapter"]
        if "救世篇" in note:
            return "第1部 自由探索 · 第3部"
        return "第1部 自由探索 · 第3部"

    def _dungeon_chapter(place_canon: str, part_num: int) -> str:
        if part_num == 3:
            return "第3部 救世篇"
        if place_canon == "帝都鞑古席翁":
            return "第1部 第4章起（城内迷宫）"
        pm = place_meta_all.get(place_canon)
        if pm:
            base = pm["defaultChapter"]
            if base == "第3部 救世篇":
                return "第1部 第5章起（自由探索）"
            return re.sub(r"\s*·\s*第3部$", "", base).strip()
        return "第1部 第5章起（自由探索）"

    # 反向 CN→EN 查表
    cn_to_en: dict[str, str] = {}
    for jp, cn in {**weapon_names, **jp_item_names}.items():
        en = item_en_names.get(jp, "")
        if en and cn not in cn_to_en:
            cn_to_en[cn] = en
    for cn, w in wt_by_cn.items():
        if w.get("en") and cn not in cn_to_en:
            cn_to_en[cn] = str(w["en"])
    for ex in cfg.get("extraBarter") or []:
        if ex.get("en") and ex.get("cn") and ex["cn"] not in cn_to_en:
            cn_to_en[ex["cn"]] = ex["en"]
    for cn, we in weapon_eff_map.items():
        if we.get("en") and cn not in cn_to_en:
            cn_to_en[cn] = str(we["en"])

    # 1. 初始化全道具主索引（基于 fw_items.json 527 条）
    entries_by_name: dict[str, dict[str, Any]] = {}
    ordered_names: list[str] = []
    equip_types = {"盾", "戒指", "宝珠", "面具", "护符"}

    if isinstance(fwi, dict):
        for w in fwi.get("weapons") or []:
            nm = str(w.get("name") or "").strip()
            if not nm or nm in entries_by_name:
                continue
            wtype = str(w.get("type") or "武器").strip()
            kind = "equip" if wtype in equip_types else "weapon"
            wt = wt_by_cn.get(nm)
            we = weapon_eff_map.get(nm)
            eff_list = list(we.get("eff") or []) if we else []
            stats: dict[str, Any] = {}
            for sk in ("rank", "might", "hit", "crit", "avo", "range", "weight", "dur", "eff"):
                val = str(w.get(sk) or "").strip()
                if not val or val in ("-", "—", "～", "~", "0"):
                    continue
                stats[sk] = val
            if eff_list and "eff" not in stats:
                stats["eff"] = " / ".join(e["short"] for e in eff_list)
            forge_compact = None
            raw_forge = w.get("forge")
            if isinstance(raw_forge, dict) and raw_forge.get("lv"):
                lvs = raw_forge.get("lv") or []
                forge_compact = {
                    "fx": _clean_text(raw_forge.get("fx") or ""),
                    "maxLv": len(lvs),
                    "maxMight": str(lvs[-1].get("might") or "") if lvs else "",
                    "stages": [
                        {
                            "n": lv.get("n"),
                            "might": str(lv.get("might") or ""),
                            "hit": str(lv.get("hit") or ""),
                            "crit": str(lv.get("crit") or ""),
                            "avo": str(lv.get("avo") or ""),
                            "mat": _clean_text(lv.get("mat") or ""),
                            "p3": bool(lv.get("p3")),
                        }
                        for lv in lvs
                    ],
                }
            rec: dict[str, Any] = {
                "id": str(w.get("id") or nm),
                "name": nm,
                "en": cn_to_en.get(nm, ""),
                "kind": kind,
                "cat": wtype,
                "text": _clean_text(w.get("text") or ""),
                "price": _clean_text(w.get("price") or ""),
                "dur": _clean_text(w.get("dur") or ""),
                "stats": stats,
                "obtain": {
                    "barter": [],
                    "tavern": [],
                    "shops": [],
                    "map": [],
                    "dungeons": [],
                    "quests": [],
                    "joinEquip": [],
                    "other": [],
                },
                "uses": {
                    "barterFor": [],
                    "tavernFor": [],
                    "quests": [],
                    "rebuild": [],
                    "mountFlavor": "",
                    "gifts": None,
                },
                "_rawObtain": list(w.get("obtain") or []),
                "_rawObtainGW": list(w.get("obtainGW") or []),
            }
            if eff_list:
                rec["effectiveness"] = eff_list
            if we and we.get("forgeEff"):
                rec["forgeEff"] = str(we["forgeEff"])
            if we and we.get("artEff"):
                rec["artEff"] = str(we["artEff"])
            if forge_compact:
                rec["forge"] = forge_compact
            if wt:
                rec["weaponTier"] = wt.get("tier", "")
                rec["weaponReason"] = _clean_text(wt.get("reason") or "")
            entries_by_name[nm] = rec
            ordered_names.append(nm)

        for it in fwi.get("items") or []:
            nm = str(it.get("name") or "").strip()
            if not nm or nm in entries_by_name:
                continue
            cat = str(it.get("cat") or "道具").strip()
            rec = {
                "id": str(it.get("id") or nm),
                "name": nm,
                "en": cn_to_en.get(nm, ""),
                "kind": "item",
                "cat": cat,
                "text": _clean_text(it.get("text") or ""),
                "price": _clean_text(it.get("price") or ""),
                "dur": _clean_text(it.get("dur") or ""),
                "obtain": {
                    "barter": [],
                    "tavern": [],
                    "shops": [],
                    "map": [],
                    "dungeons": [],
                    "quests": [],
                    "joinEquip": [],
                    "other": [],
                },
                "uses": {
                    "barterFor": [],
                    "tavernFor": [],
                    "quests": [],
                    "rebuild": [],
                    "mountFlavor": "",
                    "gifts": None,
                },
                "_rawObtain": list(it.get("obtain") or []),
                "_rawObtainGW": list(it.get("obtainGW") or []),
            }
            entries_by_name[nm] = rec
            ordered_names.append(nm)

    valid_names = set(entries_by_name.keys())
    aliases_by_canon: dict[str, list[str]] = {}
    for al, canon in aliases.items():
        if canon in valid_names and al != canon:
            aliases_by_canon.setdefault(canon, []).append(al)

    def _get(raw_name: str) -> dict[str, Any] | None:
        canon = _canonicalize_name(raw_name, aliases, valid_names)
        return entries_by_name.get(canon)

    # 2. 注入旺达尔商会以物易物（同时填充目标道具 obtain.barter + 材料 uses.barterFor！）
    for b in barter:
        tgt = _get(b["cn"])
        tgt_id = tgt["id"] if tgt else ""
        tgt_cat = tgt["cat"] if tgt else b["type"]
        if tgt:
            tgt["obtain"]["barter"].append({
                "placeCn": b["placeCn"],
                "cost": b["cost"],
                "materials": b["materials"],
                "chapter": b["chapter"],
                "heroBadge": b["heroBadge"],
                "allHeroes": b["allHeroes"],
                "done": bool(b.get("done")),
                "crossVal": b.get("crossVal") or "",
            })
        for m in b["materials"]:
            mat_rec = _get(m["material"])
            if mat_rec:
                mat_rec["uses"]["barterFor"].append({
                    "targetName": tgt["name"] if tgt else b["cn"],
                    "targetId": tgt_id,
                    "targetCat": tgt_cat,
                    "qty": m["qty"],
                    "cost": b["cost"],
                    "placeCn": b["placeCn"],
                    "chapter": b["chapter"],
                    "heroBadge": b["heroBadge"],
                    "allHeroes": b["allHeroes"],
                    "weaponTier": b.get("weaponTier") or "",
                })

    # 3. 注入帝都酒馆调制（14 款饮品 obtain.tavern + 材料 uses.tavernFor）
    for td in tavern_drinks:
        tgt = _get(td["cn"])
        tgt_id = tgt["id"] if tgt else ""
        if tgt:
            tgt["obtain"]["tavern"].append({
                "placeCn": td["placeCn"],
                "cost": td["cost"],
                "materials": td["materials"],
                "chapter": td["chapter"],
                "heroBadge": td["heroBadge"],
                "allHeroes": td["allHeroes"],
            })
        for m in td["materials"]:
            mat_rec = _get(m["material"])
            if mat_rec:
                mat_rec["uses"]["tavernFor"].append({
                    "targetName": tgt["name"] if tgt else td["cn"],
                    "targetId": tgt_id,
                    "qty": m["qty"],
                    "cost": td["cost"],
                    "chapter": td["chapter"],
                    "heroBadge": td["heroBadge"],
                })

    # 4. 注入城镇商店（合并 towns、安娜商店与 fw_items 【据点商店】/【商店】/【旅行商人】）
    shop_seen: dict[str, set[tuple[str, str]]] = {}
    for t in towns.values():
        t_canon = _canon_pl(t.get("placeCn") or t["cn"])
        for it in t["items"]:
            rec = _get(it["cn"])
            if not rec:
                continue
            s = shop_seen.setdefault(rec["name"], set())
            skey = (t_canon, "据点商店")
            if skey in s:
                continue
            s.add(skey)
            note_s = _clean_text(it.get("note") or "")
            ch_s = it.get("chapter") or _shop_chapter(rec["name"], t_canon, "据点商店", note_s)
            rec["obtain"]["shops"].append({
                "place": t_canon,
                "kind": "据点商店",
                "chapter": ch_s,
                "price": f"{it['price']:,}G" if it.get("price") is not None else (rec["price"] or ""),
                "stock": str(it.get("stock") or ""),
                "note": note_s,
            })

    # 注入安娜商店（hyperwiki 解包 22 项，带精确章节）
    for item_cn, a_rows in hw_anna_shops.items():
        rec = _get(item_cn)
        if not rec:
            continue
        s = shop_seen.setdefault(rec["name"], set())
        for ar in a_rows:
            pl_c = _canon_pl(ar["place"])
            skey = (pl_c, f"安娜商店|{ar['chapter']}")
            if skey in s:
                continue
            s.add(skey)
            rec["obtain"]["shops"].append({
                "place": pl_c,
                "kind": "安娜商店",
                "chapter": ar["chapter"],
                "price": ar["price"] or rec["price"] or "",
                "stock": ar["stock"],
                "note": "",
            })

    # 解析 fw_items 的 _rawObtain 补充商店 / 地图探索 / 迷宫宝箱 / 任务报酬 / 其他
    for nm in ordered_names:
        rec = entries_by_name[nm]
        if nm in mat_spots and mat_spots[nm]:
            rec["obtain"]["map"] = list(mat_spots[nm])
        seen_map_places = {sp["place"] for sp in rec["obtain"]["map"]}
        s_seen = shop_seen.setdefault(nm, set())
        seen_shop_places = {sh["place"] for sh in rec["obtain"]["shops"]}

        for raw_line in rec.pop("_rawObtain", []):
            line = _clean_text(raw_line)
            if not line:
                continue
            if line.startswith("【旺达尔商会】") or line.startswith("【酒馆】"):
                if line.startswith("【旺达尔商会】") and not rec["obtain"]["barter"]:
                    rec["obtain"]["other"].append(line)
                elif line.startswith("【酒馆】") and not rec["obtain"]["tavern"]:
                    rec["obtain"]["other"].append(line)
                continue
            if line.startswith("【据点商店】") or line.startswith("【商店】"):
                body = re.sub(r"^【(?:据点)?商店】", "", line).strip()
                for seg in _split_outside_parens(body):
                    m_st = re.match(r"^([^（(]+?)(?:[（(]([^）)]+)[）)])?$", seg)
                    raw_pl = m_st.group(1).strip() if m_st else seg
                    meta_txt = m_st.group(2).strip() if (m_st and m_st.group(2)) else ""
                    sh_kind = "据点商店"
                    if "酒馆的礼物商人" in raw_pl:
                        raw_pl = raw_pl.replace("酒馆的礼物商人", "").strip() or "帝都鞑古席翁"
                        sh_kind = "酒馆礼物商人"
                    elif raw_pl.endswith(" 市场") or raw_pl.endswith("市场"):
                        raw_pl = re.sub(r"\s*市场$", "", raw_pl).strip()
                        sh_kind = "城镇市场"
                    pl = _canon_pl(raw_pl)
                    if not pl:
                        continue
                    if (pl, sh_kind) in s_seen:
                        continue
                    if sh_kind == "据点商店" and pl in seen_shop_places:
                        continue
                    s_seen.add((pl, sh_kind))
                    seen_shop_places.add(pl)
                    # 从 meta_txt 中分离库存 / 价格 / 备注
                    price_val = rec["price"] or ""
                    stock_val = ""
                    note_parts: list[str] = []
                    for piece in re.split(r"[，,；;]+", meta_txt):
                        piece = piece.strip()
                        if not piece:
                            continue
                        if re.match(r"^\d[\d,]*G$", piece, flags=re.I):
                            price_val = piece
                        elif piece.startswith("库存"):
                            stock_val = piece.replace("库存", "", 1).strip() or piece
                        else:
                            note_parts.append(piece)
                    note_txt = "；".join(note_parts)
                    rec["obtain"]["shops"].append({
                        "place": pl,
                        "kind": sh_kind,
                        "chapter": _shop_chapter(nm, pl, sh_kind, note_txt),
                        "price": price_val,
                        "stock": stock_val,
                        "note": note_txt,
                    })
                continue
            if line.startswith("【旅行商人】"):
                body = line.replace("【旅行商人】", "", 1).strip()
                rec["obtain"]["shops"].append({
                    "place": "旅行商人",
                    "kind": "旅行商人",
                    "chapter": _shop_chapter(nm, "旅行商人", "旅行商人", body),
                    "price": rec["price"] or "",
                    "stock": "",
                    "note": body,
                })
                continue
            if line.startswith("【地图探索】"):
                body = line.replace("【地图探索】", "", 1).strip()
                for seg in _split_outside_parens(body):
                    m_mp = re.match(r"^([^（(]+?)(?:[（(]([^）)]+)[）)])?$", seg)
                    pl = _canon_pl(m_mp.group(1).strip() if m_mp else seg)
                    route_hint = m_mp.group(2).strip() if (m_mp and m_mp.group(2)) else "四篇"
                    if not pl or pl in seen_map_places:
                        continue
                    seen_map_places.add(pl)
                    all_h = "四篇" in route_hint or "全" in route_hint
                    badge = "全部主角" if all_h else route_hint
                    pm = place_meta_all.get(pl)
                    ch_txt = pm["defaultChapter"] if pm else "第1部 自由探索 · 第3部"
                    rec["obtain"]["map"].append({
                        "place": pl,
                        "chapter": ch_txt,
                        "allHeroes": all_h,
                        "heroBadge": badge,
                    })
                continue
            if line.startswith("【迷宫宝箱"):
                body = re.sub(r"^【迷宫宝箱[^】]*】", "", line).strip()
                part_num = 3 if "第3部" in line or "第 3 部" in line else 1
                for seg in _split_outside_parens(body):
                    m_dg = re.match(r"^([^（(]+?)(?:[（(]([^）)]+)[）)])?$", seg)
                    pl = _canon_pl(m_dg.group(1).strip() if m_dg else seg)
                    raw_note = m_dg.group(2).strip() if (m_dg and m_dg.group(2)) else ""
                    if not pl:
                        continue
                    seg_part = 3 if ("第3部" in raw_note or "第 3 部" in raw_note) else (1 if ("第1部" in raw_note or "第 1 部" in raw_note) else part_num)
                    # 清理来源标注噪声，保留 +3 / 城内迷宫 等实用信息
                    clean_note_parts = [
                        p.strip()
                        for p in re.split(r"[；;，,]+", raw_note)
                        if p.strip() and not p.strip().startswith("据") and p.strip() not in ("第1部", "第 1 部", "第3部", "第 3 部")
                    ]
                    dg_note = " · ".join(clean_note_parts)
                    if not any(d["place"] == pl and d["part"] == seg_part for d in rec["obtain"]["dungeons"]):
                        rec["obtain"]["dungeons"].append({
                            "place": pl,
                            "part": seg_part,
                            "chapter": _dungeon_chapter(pl, seg_part),
                            "lv": None,
                            "rare": False,
                            "note": dg_note,
                        })
                continue
            if line.startswith("【任务报酬】"):
                body = line.replace("【任务报酬】", "", 1).strip()
                for t_m in re.findall(r"「([^」]+)」", body):
                    rec["obtain"]["quests"].append({
                        "title": t_m,
                        "kind": "支线报酬",
                        "chapter": "",
                        "heroBadge": "",
                        "allHeroes": True,
                    })
                if "「" not in body:
                    rec["obtain"]["other"].append(line)
                continue
            rec["obtain"]["other"].append(line)
        rec.pop("_rawObtainGW", None)

    # 5. 注入迷宫宝箱（explore_map_ref.json）
    if isinstance(eref, dict):
        for ch in eref.get("chests") or []:
            pl = _canon_pl(str(ch.get("place") or "").strip())
            rare1 = set(ch.get("rare") or [])
            for b in ch.get("boxes") or []:
                rec = _get(str(b))
                if not rec:
                    continue
                existing = next((d for d in rec["obtain"]["dungeons"] if d["place"] == pl and d["part"] == 1), None)
                if existing:
                    if existing.get("lv") is None and ch.get("lv") is not None:
                        existing["lv"] = ch.get("lv")
                    if str(b) in rare1:
                        existing["rare"] = True
                else:
                    rec["obtain"]["dungeons"].append({
                        "place": pl,
                        "part": 1,
                        "chapter": _dungeon_chapter(pl, 1),
                        "lv": ch.get("lv"),
                        "rare": str(b) in rare1,
                        "note": "",
                    })
            p3 = ch.get("p3") or {}
            for b in p3.get("boxes") or []:
                rec = _get(str(b))
                if not rec:
                    continue
                existing = next((d for d in rec["obtain"]["dungeons"] if d["place"] == pl and d["part"] == 3), None)
                if existing:
                    if existing.get("lv") is None and p3.get("lv") is not None:
                        existing["lv"] = p3.get("lv")
                else:
                    rec["obtain"]["dungeons"].append({
                        "place": pl,
                        "part": 3,
                        "chapter": _dungeon_chapter(pl, 3),
                        "lv": p3.get("lv"),
                        "rare": False,
                        "note": "",
                    })

    # 6. 注入支线任务 & 外传（交付用途 uses.quests + 报酬 obtain.quests），并交叉补齐全部空白章节
    match_names_desc = sorted([n for n in valid_names if len(n) >= 2], key=len, reverse=True)
    fwq = _load_json_safe(ROOT / "config" / "metadata" / "fw_quests.json") or []
    fwp = _load_json_safe(ROOT / "config" / "metadata" / "fw_paralogues.json") or []
    sq_data = _load_json_safe(ROOT / "config" / "sidequests_data.json") or {}

    # 构造 sidequests_data 章节查找表（含常见译名微差映射）
    sq_chapter_by_name: dict[str, str] = {}
    for sq_it in (sq_data.get("quests") or []) if isinstance(sq_data, dict) else []:
        sname = _clean_text(sq_it.get("name") or "")
        if not sname:
            continue
        pt = int(sq_it.get("part") or 1)
        sc = int(sq_it.get("startChapter") or 0)
        ec = int(sq_it.get("endChapter") or 0)
        if pt == 3:
            ch_lbl = "第3部 救世篇"
        elif sc and ec and sc != ec:
            ch_lbl = f"第1部 第{sc}~{ec}章"
        elif sc:
            ch_lbl = f"第1部 第{sc}章"
        elif ec:
            ch_lbl = f"第1部 第{ec}章以前"
        else:
            ch_lbl = "第1部 自由探索"
        sq_chapter_by_name[sname] = ch_lbl
    # 兼容 fw_quests 与 sidequests_data 细微标题差异
    sq_title_aliases = {
        "不来酒馆的酒鬼": "不来酒馆的酒客",
        "欧若拉的请求": "欧若拉的委托",
    }

    # 从 fw_quests / fw_paralogues 建索引，供标题后缀/外传匹配（如「被封印的过去」→「迪托利希外传 被封印的过去」）
    fw_quest_meta_by_title: dict[str, tuple[str, str, bool, str]] = {}
    for q in list(fwq) + list(fwp):
        if not isinstance(q, dict):
            continue
        q_name = _clean_text(q.get("name") or "")
        q_type = _clean_text(q.get("type") or "支线任务")
        q_cond = _clean_text(q.get("cond") or "")
        _, all_h, h_badge, ch_str = _extract_quest_hero_info(q.get("heroes"), q_cond)
        if not ch_str:
            sq_key = sq_title_aliases.get(q_name, q_name)
            ch_str = sq_chapter_by_name.get(sq_key, "")
        if not ch_str and q_cond:
            m_ren = re.search(r"名声(?:等级|Lv|LV)?\s*(\d+)", q_cond)
            if m_ren:
                ch_str = f"第1部 名声Lv{m_ren.group(1)}起"
        if not ch_str:
            ch_str = "第1部 自由探索"
        fw_quest_meta_by_title[q_name] = (q_type, ch_str, all_h, h_badge)
        # 外传短标题（去掉「XX外传 」前缀）也建立索引
        m_para = re.match(r"^.+?外传\s+(.+)$", q_name)
        if m_para and m_para.group(1) not in fw_quest_meta_by_title:
            fw_quest_meta_by_title[m_para.group(1)] = (q_type, ch_str, all_h, h_badge)

    def _find_mentioned_items(text: str) -> list[str]:
        if not text:
            return []
        found: list[str] = []
        masked = text
        for nm in match_names_desc:
            if nm in masked:
                found.append(nm)
                masked = masked.replace(nm, "□" * len(nm))
        return found

    for q in list(fwq) + list(fwp):
        if not isinstance(q, dict):
            continue
        q_name = _clean_text(q.get("name") or "")
        q_type = _clean_text(q.get("type") or "支线任务")
        q_content = _clean_text(q.get("content") or "")
        q_rewards = [_clean_text(r) for r in (q.get("rewards") or []) if _clean_text(r)]
        meta_q = fw_quest_meta_by_title.get(q_name)
        if meta_q:
            q_type, ch_str, all_h, h_badge = meta_q
        else:
            _, all_h, h_badge, ch_str = _extract_quest_hero_info(q.get("heroes"), _clean_text(q.get("cond") or ""))

        # (a) 任务需要缴纳/寻找该道具 → uses.quests
        if any(k in q_content for k in ("提交", "缴纳", "寻找", "购买", "交出", "交付", "送", "收集", "准备", "带")):
            for nm in _find_mentioned_items(q_content):
                rec = entries_by_name.get(nm)
                if not rec:
                    continue
                if not any(x["title"] == q_name and x["kind"] == q_type for x in rec["uses"]["quests"]):
                    rec["uses"]["quests"].append({
                        "title": q_name,
                        "kind": q_type,
                        "char": "",
                        "detail": q_content,
                        "chapter": ch_str,
                        "heroBadge": h_badge,
                        "allHeroes": all_h,
                        "rewards": "、".join(q_rewards[:3]),
                    })

        # (b) 任务报酬包含该道具 → obtain.quests
        for rw in q_rewards:
            rw_base = re.sub(r"[×x\*]\d+.*$", "", rw).strip()
            rec = _get(rw_base)
            if not rec:
                continue
            existing = next((x for x in rec["obtain"]["quests"] if x["title"] == q_name or q_name.endswith(" " + x["title"])), None)
            if existing:
                if not existing["chapter"] and ch_str:
                    existing["chapter"] = ch_str
                if not existing["heroBadge"]:
                    existing["heroBadge"] = h_badge
                    existing["allHeroes"] = all_h
                existing["kind"] = q_type
            else:
                rec["obtain"]["quests"].append({
                    "title": q_name,
                    "kind": q_type,
                    "chapter": ch_str,
                    "heroBadge": h_badge,
                    "allHeroes": all_h,
                })

    # 兜底回填由 _rawObtain【任务报酬】产生但尚未关联到 fw_quests 的章节
    for nm in ordered_names:
        for qu in entries_by_name[nm]["obtain"]["quests"]:
            if not qu.get("chapter"):
                t = qu["title"]
                hit = fw_quest_meta_by_title.get(t)
                if hit:
                    qu["kind"] = hit[0]
                    qu["chapter"] = hit[1]
                    if not qu.get("heroBadge"):
                        qu["allHeroes"] = hit[2]
                        qu["heroBadge"] = hit[3]
                else:
                    sq_key = sq_title_aliases.get(t, t)
                    qu["chapter"] = sq_chapter_by_name.get(sq_key, "第1部 自由探索")

    # 7. 注入角色招募交涉用途（uses.quests）+ 角色入队自带装备（obtain.joinEquip，附最早入队章节！）
    rec_data = _load_json_safe(ROOT / "config" / "fireemblem_top_recruitment.json")
    if isinstance(rec_data, dict):
        chars_raw = rec_data.get("characters") or rec_data.get("chars") or []
        if isinstance(chars_raw, dict):
            chars_raw = list(chars_raw.values())
        for ch in chars_raw:
            if not isinstance(ch, dict):
                continue
            cname = _clean_text(ch.get("name") or ch.get("zh") or "")
            if not cname:
                continue
            join_ch_summary = _summarize_recruitment_chapter(ch)
            neg_by_item: dict[str, dict[str, Any]] = {}
            for rt, info in (ch.get("routes") or {}).items():
                if not isinstance(info, dict):
                    continue
                txt = " ".join(
                    _clean_text(info.get(k) or "")
                    for k in ("condition", "negotiation", "quest")
                    if info.get(k)
                ).strip()
                if not txt:
                    continue
                if not any(k in txt for k in ("给", "交出", "赠送", "送给", "×", "食材", "武器")):
                    continue
                for nm in _find_mentioned_items(txt):
                    bucket = neg_by_item.setdefault(
                        nm,
                        {"routes": [], "detail": _clean_text(info.get("condition") or info.get("negotiation") or txt)},
                    )
                    if rt in ALL_PART1_HEROES and rt not in bucket["routes"]:
                        bucket["routes"].append(rt)
            for nm, bucket in neg_by_item.items():
                rec = entries_by_name.get(nm)
                if not rec:
                    continue
                all_h, h_badge = format_hero_badge(bucket["routes"] or list(ALL_PART1_HEROES), part="第1部")
                rec["uses"]["quests"].append({
                    "title": f"招募 · {cname}",
                    "kind": "角色招募",
                    "char": cname,
                    "detail": bucket["detail"],
                    "chapter": join_ch_summary,
                    "heroBadge": h_badge,
                    "allHeroes": all_h,
                    "rewards": f"招募 {cname} 加入",
                })

            equip_by_item: dict[str, dict[str, Any]] = {}
            for band in ch.get("joinLoadouts") or []:
                min_lv = int(band.get("minLv") or 1)
                max_lv = int(band.get("maxLv") or min_lv)
                job = _clean_text(band.get("job") or "")
                for raw_it in band.get("items") or []:
                    it_rec = _get(str(raw_it))
                    if not it_rec:
                        continue
                    eb = equip_by_item.setdefault(
                        it_rec["name"],
                        {"minLv": min_lv, "maxLv": max_lv, "jobs": []},
                    )
                    eb["minLv"] = min(eb["minLv"], min_lv)
                    eb["maxLv"] = max(eb["maxLv"], max_lv)
                    if job and job not in eb["jobs"]:
                        eb["jobs"].append(job)
            for it_nm, eb in equip_by_item.items():
                rec = entries_by_name[it_nm]
                lv_s = f"Lv{eb['minLv']}" if eb["minLv"] == eb["maxLv"] else f"Lv{eb['minLv']}~{eb['maxLv']}"
                rec["obtain"]["joinEquip"].append({
                    "char": cname,
                    "lvRange": lv_s,
                    "job": " / ".join(eb["jobs"][:2]),
                    "chapter": join_ch_summary,
                })

    # 8. 注入第 3 部据点/神殿重建（uses.rebuild）、坐骑食物（uses.mounts）、角色礼物喜好（uses.gifts）
    fwm = _load_json_safe(ROOT / "config" / "metadata" / "fw_misc.json")
    mounts_by_flavor: dict[str, list[dict[str, str]]] = {}
    if isinstance(fwm, dict):
        for rb in ((fwm.get("rebuild") or {}).get("list") or []):
            rb_cat = _clean_text(rb.get("cat") or "")
            rb_place = _canon_pl(_clean_text(rb.get("place") or ""))
            raw_mats = rb.get("mats") or []
            all_mats_str = " + ".join(f"{_clean_text(m[0])}×{m[1]}" for m in raw_mats if len(m) >= 2)
            for m in raw_mats:
                if len(m) < 2:
                    continue
                rec = _get(str(m[0]))
                if rec:
                    rec["uses"]["rebuild"].append({
                        "cat": rb_cat,
                        "place": rb_place,
                        "chapter": "第3部 救世篇",
                        "qty": int(m[1]),
                        "allMats": all_mats_str,
                    })

        gift_love: dict[str, list[str]] = {}
        gift_like: dict[str, list[str]] = {}
        for g in fwm.get("gifts") or []:
            cname = _clean_text(g.get("name") or "")
            if not cname:
                continue
            for raw_g in re.split(r"[、，,]+", str(g.get("love") or "")):
                gn = _clean_text(raw_g)
                if gn:
                    gift_love.setdefault(gn, []).append(cname)
            for raw_g in re.split(r"[、，,]+", str(g.get("like") or "")):
                gn = _clean_text(raw_g)
                if gn:
                    gift_like.setdefault(gn, []).append(cname)
        for nm in ordered_names:
            lv_c = gift_love.get(nm, [])
            lk_c = gift_like.get(nm, [])
            if lv_c or lk_c:
                entries_by_name[nm]["uses"]["gifts"] = {"love": lv_c, "like": lk_c}

        for mt in fwm.get("mounts") or []:
            mname = _clean_text(mt.get("name") or "")
            mtype = _clean_text(mt.get("type") or "")
            mfood = _clean_text(mt.get("food") or "")
            for flv in ("甜味", "辣味", "苦味", "珍馐"):
                if flv in mfood:
                    mounts_by_flavor.setdefault(flv, []).append({
                        "mount": mname,
                        "type": mtype,
                        "food": mfood,
                    })
        for nm in ordered_names:
            rec = entries_by_name[nm]
            for flv in ("甜味", "辣味", "苦味", "珍馐"):
                if f"食材·{flv}" == rec["cat"] and flv in mounts_by_flavor:
                    rec["uses"]["mountFlavor"] = flv
                    break

    # 9. 精简输出（移除空字段以控制 JSON 体积）并统计快速摘要计数
    catalog_out: list[dict[str, Any]] = []
    name_to_id: dict[str, str] = {}
    name_to_cat: dict[str, str] = {}
    for nm in ordered_names:
        rec = entries_by_name[nm]
        name_to_id[nm] = rec["id"]
        name_to_cat[nm] = rec["cat"]
        if nm in aliases_by_canon:
            rec["aliases"] = aliases_by_canon[nm]

        obt = {k: v for k, v in rec["obtain"].items() if v}
        use = {k: v for k, v in rec["uses"].items() if v}
        rec["obtain"] = obt
        rec["uses"] = use
        rec["useBarterCnt"] = len(use.get("barterFor") or [])
        rec["useQuestCnt"] = len(use.get("quests") or [])
        rec["useRebuildCnt"] = len(use.get("rebuild") or [])
        rec["obtainCnt"] = sum(len(v) for v in obt.values() if isinstance(v, list))
        if not rec.get("stats"):
            rec.pop("stats", None)
        if not rec.get("en"):
            rec.pop("en", None)
        if not rec.get("price"):
            rec.pop("price", None)
        if not rec.get("dur"):
            rec.pop("dur", None)
        catalog_out.append(rec)

    return catalog_out, name_to_id, name_to_cat, mounts_by_flavor


def build_catalog(
    cfg: dict[str, Any],
    weapons_tsv_path: str | Path,
    weapon_tiers: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """根据纯配置、武器 TSV 与多源结构化元数据构建商店、跨源以物易物、材料反查与全道具百科数据。"""
    weapon_names: dict[str, str] = cfg["weaponNames"]
    jp_item_names: dict[str, str] = cfg.get("jpItemNames", {})
    all_jp_to_cn: dict[str, str] = {**jp_item_names, **weapon_names}
    item_en_names: dict[str, str] = cfg.get("itemEnNames", {})
    material_names: dict[str, str] = cfg.get("materialNames", {})
    item_notes: dict[str, str] = cfg.get("itemNotes", {})
    town_meta: dict[str, dict[str, Any]] = cfg["towns"]
    type_map: dict[str, str] = cfg["typeMap"]
    barter_places_cfg: dict[str, dict[str, Any]] = cfg.get("barterPlaces", {})
    cross_val_cfg: dict[str, str] = cfg.get("barterCrossValidation", {})
    aliases: dict[str, str] = cfg.get("itemAliases", {})
    place_aliases: dict[str, str] = cfg.get("placeAliases", {})
    hw_shop_place_aliases: dict[str, str] = cfg.get("hwShopPlaceAliases", {})
    wt_by_jp, wt_by_cn = _index_weapon_tiers(weapon_tiers, aliases)

    # 加载本地结构化元数据（零网络！）
    fwi = _load_json_safe(ROOT / "config" / "metadata" / "fw_items.json")
    hb = _load_json_safe(ROOT / "config" / "metadata" / "hyperwiki_barter.json")
    hw_obt = _load_json_safe(ROOT / "config" / "metadata" / "hyperwiki_obtain_chapters.json")
    weff_doc = _load_json_safe(ROOT / "config" / "metadata" / "weapon_effectiveness.json")
    wmap = _load_json_safe(ROOT / "config" / "metadata" / "world_map_fetop.json")
    eref = _load_json_safe(ROOT / "config" / "explore_map_ref.json")
    munlocks = _load_json_safe(ROOT / "config" / "metadata" / "map_unlocks.json")

    place_url_by_cn, mat_spots, place_meta_all = _build_fetop_map_indexes(
        wmap, eref=eref, munlocks=munlocks, place_aliases=place_aliases,
    )

    weapon_eff_map: dict[str, dict[str, Any]] = (
        (weff_doc.get("weapons") or {}) if isinstance(weff_doc, dict) else {}
    )
    eff_type_defs: list[dict[str, Any]] = (
        list(weff_doc.get("types") or []) if isinstance(weff_doc, dict) else []
    )

    def _eff_for(cn_name: str) -> list[dict[str, Any]]:
        canon = aliases.get(cn_name, cn_name)
        we = weapon_eff_map.get(canon) or weapon_eff_map.get(cn_name)
        return list(we.get("eff") or []) if we else []

    # 解析 hyperwiki 商店 & 安娜商店精确解锁章节索引
    jp_place_to_cn: dict[str, str] = {}
    for k, m in town_meta.items():
        jp_place_to_cn[k.replace("-武器屋", "")] = _canonicalize_place(m["cn"], place_aliases)
    for k, m in barter_places_cfg.items():
        jp_place_to_cn[k] = _canonicalize_place(m["cn"], place_aliases)
    for k, v in hw_shop_place_aliases.items():
        jp_place_to_cn[k] = _canonicalize_place(v, place_aliases)

    hw_shop_chapters: dict[tuple[str, str], tuple[int, str]] = {}
    hw_anna_shops: dict[str, list[dict[str, Any]]] = {}
    if isinstance(hw_obt, dict):
        for ent in hw_obt.get("entries") or []:
            kind_jp = str(ent.get("kind") or "")
            if kind_jp not in ("武器屋", "道具屋", "アンナの店"):
                continue
            item_jp = str(ent.get("item_jp") or "").strip()
            if not item_jp or item_jp.endswith("の入手方法"):
                continue
            item_cn = all_jp_to_cn.get(item_jp)
            if not item_cn:
                continue
            item_cn = aliases.get(item_cn, item_cn)
            place_jp = str(ent.get("place_jp") or "").strip()
            place_cn = jp_place_to_cn.get(place_jp) or _canonicalize_place(_clean_text(place_jp), place_aliases)
            if not place_cn:
                continue
            ord_v, ch_s = _parse_hw_shop_cond(str(ent.get("cond_jp") or ""), place_cn, kind_jp, place_meta_all)
            if kind_jp == "アンナの店":
                p_raw = str(ent.get("price_jp") or "").strip()
                p_str = f"{int(p_raw):,}G" if p_raw.isdigit() else ""
                st_raw = _clean_text(ent.get("stock_jp") or "")
                hw_anna_shops.setdefault(item_cn, []).append({
                    "place": place_cn,
                    "chapter": ch_s,
                    "price": p_str,
                    "stock": st_raw,
                })
            else:
                key = (item_cn, place_cn)
                prev = hw_shop_chapters.get(key)
                if prev is None or ord_v < prev[0]:
                    hw_shop_chapters[key] = (ord_v, ch_s)

    # 预建 fw_items 名称 → 类型与 ID 快速映射
    fwi_cat_by_cn: dict[str, str] = {}
    fwi_id_by_cn: dict[str, str] = {}
    if isinstance(fwi, dict):
        for w in fwi.get("weapons") or []:
            fwi_cat_by_cn[w["name"]] = w.get("type") or "武器"
            fwi_id_by_cn[w["name"]] = w["id"]
        for it in fwi.get("items") or []:
            fwi_cat_by_cn[it["name"]] = it.get("cat") or "道具"
            fwi_id_by_cn[it["name"]] = it["id"]

    # 按 CN 反查备注（同时覆盖 extraBarter 中的 P0 攻略备注）
    extra_barter_by_cn_place: dict[tuple[str, str], dict[str, Any]] = {}
    extra_barter_by_cn: dict[str, dict[str, Any]] = {}
    for eb in cfg.get("extraBarter") or []:
        eb_cn = eb["cn"]
        eb_pl = re.sub(r"\s*[·・].*$", "", str(eb.get("location") or "")).strip()
        extra_barter_by_cn_place[(eb_cn, eb_pl)] = eb
        extra_barter_by_cn[eb_cn] = eb

    cn_note_map: dict[str, str] = {}
    for jp, note in item_notes.items():
        cn = all_jp_to_cn.get(jp)
        if cn:
            cn_note_map[cn] = note

    def _translate_materials(mats: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
        out: list[dict[str, Any]] = []
        parts: list[str] = []
        for m in mats:
            raw_m = m["material"]
            cn_mat = material_names.get(raw_m, raw_m)
            cn_mat = aliases.get(cn_mat, cn_mat)
            qty = m["qty"]
            m_obj: dict[str, Any] = {"material": cn_mat, "qty": qty}
            if cn_mat in fwi_id_by_cn:
                m_obj["itemId"] = fwi_id_by_cn[cn_mat]
            out.append(m_obj)
            parts.append(f"{cn_mat} ×{qty}")
        return out, "、".join(parts)

    def _en_name(cn_name: str, jp_name: str = "", explicit_en: str = "") -> str:
        if explicit_en:
            return explicit_en
        w = wt_by_jp.get(jp_name) or wt_by_cn.get(cn_name)
        if w and w.get("en"):
            return str(w["en"])
        if jp_name and jp_name in item_en_names:
            return item_en_names[jp_name]
        eb = extra_barter_by_cn.get(cn_name)
        if eb and eb.get("en"):
            return str(eb["en"])
        return ""

    def _wt_fields(cn_name: str, jp_name: str = "") -> dict[str, Any]:
        w = wt_by_jp.get(jp_name) or wt_by_cn.get(cn_name)
        if not w:
            return {}
        return {
            "weaponTier": w.get("tier", ""),
            "weaponForge": w.get("forge", ""),
            "weaponRank": w.get("rank", ""),
            "weaponReason": w.get("reason", ""),
        }

    # 同步用户最新已换完进度（按 (item, place) 精确匹配，避免误把第 3 部帝都版也标成已换！）
    explore_cfg_path = ROOT / "config" / "explore_config.json"
    barter_done_by_key: dict[tuple[str, str], bool] = {}
    barter_done_places: dict[str, set[str]] = {}
    if explore_cfg_path.exists():
        ecfg = json.loads(explore_cfg_path.read_text(encoding="utf-8"))
        for ent in ((ecfg.get("barterPlan") or {}).get("entries") or []):
            it_name = ent.get("item")
            pl_name = str(ent.get("place") or "").strip()
            if it_name and ent.get("done"):
                barter_done_by_key[(it_name, pl_name)] = True
                barter_done_places.setdefault(it_name, set()).add(pl_name)

    towns: dict[str, dict[str, Any]] = {}
    csv_rows: list[list[Any]] = []
    weapon_places: dict[str, list[dict[str, str]]] = {}

    def add_town_item(jp_town: str, row: dict[str, Any]) -> None:
        meta = town_meta[jp_town]
        canon_cn = _canonicalize_place(meta["cn"], place_aliases)
        pm = place_meta_all.get(canon_cn)
        towns.setdefault(
            jp_town,
            {
                "cn": meta["cn"],
                "placeCn": canon_cn,
                "en": meta.get("en", ""),
                "priority": bool(meta.get("priority", False)),
                "fetopUrl": place_url_by_cn.get(canon_cn, place_url_by_cn.get(meta["cn"], "")),
                "defaultChapter": pm["defaultChapter"] if pm else "第1部 自由探索 · 第3部",
                "items": [],
            },
        )["items"].append(row)

    def _town_item_chapter(canon_item: str, town_canon: str, note: str = "") -> str:
        hw = hw_shop_chapters.get((canon_item, town_canon))
        if hw:
            return hw[1]
        if "名声" in note:
            m_ren = re.search(r"名声\s*(?:Lv|LV)?\s*(\d+)", note)
            if m_ren:
                return f"第1部 名声Lv{m_ren.group(1)}起 · 第3部"
        pm = place_meta_all.get(town_canon)
        return pm["defaultChapter"] if pm else "第1部 自由探索 · 第3部"

    # 1. 解析城镇商店（weapons.tsv + extraShopItems）
    tsv_barter_fallback: list[dict[str, Any]] = []
    with open(weapons_tsv_path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line:
                continue
            name_jp, typ_jp, shop, price_str, stock = line.split("\t")
            cn = weapon_names[name_jp]
            en = _en_name(cn, name_jp)
            cat = type_map[typ_jp]
            note = item_notes.get(name_jp, "")
            wtf = _wt_fields(cn, name_jp)
            if "ヴァンダル" in shop:
                mats, cost_cn = _translate_materials(parse_materials(price_str))
                tsv_barter_fallback.append({
                    "cn": cn, "jp": name_jp, "en": en, "type": cat,
                    "cost": cost_cn, "materials": mats, "note": note, **wtf,
                })
                continue
            price_clean = price_str.replace("G", "").strip()
            price_val = int(price_clean) if price_clean.isdigit() else None
            canon_cn = aliases.get(cn, cn)
            meta = town_meta[shop]
            town_canon = _canonicalize_place(meta["cn"], place_aliases)
            ch_txt = _town_item_chapter(canon_cn, town_canon, note)
            eff_list = _eff_for(canon_cn)
            row: dict[str, Any] = {
                "cat": cat,
                "cn": cn,
                "en": en,
                "itemId": fwi_id_by_cn.get(canon_cn, ""),
                "price": price_val,
                "stock": "" if stock == "-" else stock,
                "chapter": ch_txt,
                "note": note,
                "src": "AppMedia",
                **wtf,
            }
            if eff_list:
                row["effectiveness"] = eff_list
            add_town_item(shop, row)
            if wtf:
                p_txt = f"{town_canon}（{price_val}G）" if price_val is not None else town_canon
                weapon_places.setdefault(name_jp, []).append({"place": town_canon, "label": p_txt, "chapter": ch_txt})
            csv_rows.append([meta["cn"], meta.get("en", ""), cat, cn, en, price_clean, stock, note, "AppMedia"])

    for ex in cfg.get("extraShopItems", []):
        wtf = _wt_fields(ex["cn"], ex["jp"])
        en = _en_name(ex["cn"], ex["jp"], ex.get("en", ""))
        canon_cn = aliases.get(ex["cn"], ex["cn"])
        meta = town_meta[ex["town"]]
        town_canon = _canonicalize_place(meta["cn"], place_aliases)
        ch_txt = _town_item_chapter(canon_cn, town_canon, ex.get("note", ""))
        eff_list = _eff_for(canon_cn)
        row = {
            "cat": ex["cat"],
            "cn": ex["cn"],
            "en": en,
            "itemId": fwi_id_by_cn.get(canon_cn, ""),
            "price": ex.get("price"),
            "stock": ex.get("stock", ""),
            "chapter": ch_txt,
            "note": ex.get("note", ""),
            "src": ex.get("src", ""),
            **wtf,
        }
        if eff_list:
            row["effectiveness"] = eff_list
        add_town_item(ex["town"], row)
        csv_rows.append([
            meta["cn"], meta.get("en", ""), row["cat"], row["cn"], row["en"],
            row["price"] if row["price"] is not None else "", row["stock"], row["note"], row["src"],
        ])

    # 2. 构建四源交叉核验的范达尔商会以物易物全表（118 条）+ 帝都酒馆调制（14 条）
    barter: list[dict[str, Any]] = []
    tavern_drinks: list[dict[str, Any]] = []
    seen_barter_keys: set[tuple[str, str, str]] = set()

    if isinstance(hb, dict) and hb.get("entries"):
        for ent in hb["entries"]:
            item_jp = str(ent.get("item_jp") or "").strip()
            place_jp = str(ent.get("place_jp") or "").strip()
            cond_jp = str(ent.get("cond_jp") or "").strip()
            if not item_jp or not place_jp:
                continue
            cn = all_jp_to_cn.get(item_jp) or _clean_text(item_jp)
            place_meta = barter_places_cfg.get(place_jp) or {
                "cn": _clean_text(place_jp),
                "part1Routes": list(ALL_PART1_HEROES),
                "part3Open": True,
                "defaultChapter": "第1部 自由探索 · 第3部",
            }
            place_cn = _canonicalize_place(str(place_meta["cn"]), place_aliases)
            raw_mats = [{"material": m["material_jp"], "qty": int(m["qty"])} for m in (ent.get("materials") or [])]
            mats, cost_cn = _translate_materials(raw_mats)
            cond_info = parse_barter_cond(cond_jp, place_meta)

            is_drink = "エード" in item_jp or cond_info["isTavern"]
            if is_drink:
                tavern_drinks.append({
                    "cn": cn,
                    "en": _en_name(cn, item_jp),
                    "itemId": fwi_id_by_cn.get(cn, ""),
                    "type": "消耗品",
                    "cost": cost_cn,
                    "materials": mats,
                    "placeCn": place_cn,
                    "location": f"{place_cn} · 酒馆调制",
                    "chapter": cond_info["chapter"] if cond_info["isTavern"] else "第1部 第4章起（酒馆开放）· 第3部",
                    "part": cond_info["part"],
                    "heroes": cond_info["heroes"],
                    "allHeroes": True,
                    "heroBadge": "全部主角",
                    "tavernLv": cond_info["tavernLv"],
                })
                continue

            bkey = (cn, place_cn, cost_cn)
            if bkey in seen_barter_keys:
                continue
            seen_barter_keys.add(bkey)

            en = _en_name(cn, item_jp)
            wtf = _wt_fields(cn, item_jp)
            eff_list = _eff_for(cn)
            cat = fwi_cat_by_cn.get(cn, "道具")
            is_done = bool(barter_done_by_key.get((cn, place_cn), False))
            eb_match = extra_barter_by_cn_place.get((cn, place_cn))
            if not eb_match and cn in extra_barter_by_cn:
                eb_loc = str(extra_barter_by_cn[cn].get("location") or "")
                if (place_cn[:2] in eb_loc) and (("第3部" in eb_loc) == (cond_info["part"] == "第3部")):
                    eb_match = extra_barter_by_cn[cn]
            base_note = (eb_match.get("note") if eb_match else "") or cn_note_map.get(cn, "")
            cross_val = cross_val_cfg.get(f"{cn}@{place_cn}", "")
            note_txt = ("已换完（库存 0）" + (f" · {base_note}" if base_note else "")) if is_done else base_note
            loc_str = f"{place_cn} · 范达尔商会" + ("（第3部）" if cond_info["part"] == "第3部" else "")
            fetop_u = place_url_by_cn.get(place_cn, "")

            b_row: dict[str, Any] = {
                "cn": cn,
                "en": en,
                "itemId": fwi_id_by_cn.get(cn, ""),
                "type": cat,
                "cost": cost_cn,
                "materials": mats,
                "placeCn": place_cn,
                "location": loc_str,
                "placeFetopUrl": fetop_u,
                "chapter": cond_info["chapter"],
                "part": cond_info["part"],
                "heroes": cond_info["heroes"],
                "allHeroes": cond_info["allHeroes"],
                "heroBadge": cond_info["heroBadge"],
                "crossVal": cross_val,
                "done": is_done,
                "note": note_txt,
                "_sortPlace": 0 if place_cn == "帝都鞑古席翁" else 1,
                "_sortCh": cond_info["chapterOrder"],
                **wtf,
            }
            if eff_list:
                b_row["effectiveness"] = eff_list
            barter.append(b_row)
            if wtf and item_jp:
                weapon_places.setdefault(item_jp, []).append({
                    "place": place_cn,
                    "label": f"{place_cn}商会以物易物",
                    "chapter": cond_info["chapter"],
                })
            csv_rows.append([
                loc_str, "Dagsion" if "帝都" in place_cn else "", cat, cn, en,
                "以物易物：" + cost_cn, "0（已换）" if is_done else "",
                f"{cond_info['chapter']}｜{cond_info['heroBadge']}" + (f"｜{note_txt}" if note_txt else ""),
                "天馬騎士団解包+跨源核验",
            ])

    barter.sort(key=lambda x: (x["_sortPlace"], x["_sortCh"], x["placeCn"], x["cn"]))
    for b in barter:
        b.pop("_sortPlace", None)
        b.pop("_sortCh", None)

    if not barter:
        for fb in tsv_barter_fallback:
            b_fb: dict[str, Any] = {
                "cn": fb["cn"], "en": fb["en"], "itemId": fwi_id_by_cn.get(fb["cn"], ""),
                "type": fb["type"], "cost": fb["cost"], "materials": fb["materials"],
                "placeCn": "帝都鞑古席翁", "location": "帝都鞑古席翁 · 范达尔商会",
                "placeFetopUrl": place_url_by_cn.get("帝都鞑古席翁", ""),
                "chapter": "第1部 帝都", "part": "第1部", "heroes": list(ALL_PART1_HEROES),
                "allHeroes": True, "heroBadge": "全部主角", "crossVal": "",
                "done": bool(barter_done_places.get(fb["cn"])), "note": fb["note"],
                **{k: fb[k] for k in ("weaponTier", "weaponForge", "weaponRank", "weaponReason") if k in fb},
            }
            eff_fb = _eff_for(fb["cn"])
            if eff_fb:
                b_fb["effectiveness"] = eff_fb
            barter.append(b_fb)

    # 3. 构建全 527 件道具百科数据（含获取方式 + 章节 + 武器特效 + 全部用途）
    items_catalog, name_to_id, name_to_cat, mounts_by_flavor = _build_items_catalog(
        cfg=cfg,
        towns=towns,
        barter=barter,
        tavern_drinks=tavern_drinks,
        wt_by_jp=wt_by_jp,
        wt_by_cn=wt_by_cn,
        place_url_by_cn=place_url_by_cn,
        place_meta_all=place_meta_all,
        mat_spots=mat_spots,
        fwi=fwi,
        eref=eref,
        hw_shop_chapters=hw_shop_chapters,
        hw_anna_shops=hw_anna_shops,
        weapon_eff_map=weapon_eff_map,
    )
    catalog_by_name = {it["name"]: it for it in items_catalog}

    # 收集被引用地点的精简 placeUrls + placeMeta（含世界地图像素坐标，供全道具页零等待缩略图悬浮卡！）
    used_places: set[str] = set()
    for t in towns.values():
        used_places.add(t["cn"])
        if t.get("placeCn"):
            used_places.add(t["placeCn"])
    for b in barter:
        used_places.add(b["placeCn"])
    for td in tavern_drinks:
        used_places.add(td["placeCn"])
    for it in items_catalog:
        obt = it.get("obtain") or {}
        for s in obt.get("shops") or []:
            used_places.add(s["place"])
        for m in obt.get("map") or []:
            used_places.add(m["place"])
        for b in obt.get("barter") or []:
            used_places.add(b["placeCn"])
        for d in obt.get("dungeons") or []:
            used_places.add(d["place"])
        uses = it.get("uses") or {}
        for rb in uses.get("rebuild") or []:
            used_places.add(rb["place"])

    used_place_urls = {p: place_url_by_cn[p] for p in sorted(used_places) if p in place_url_by_cn}
    used_place_meta: dict[str, dict[str, Any]] = {}
    for p in sorted(used_places):
        pm = place_meta_all.get(p)
        if pm:
            used_place_meta[p] = {
                "name": pm["name"],
                "x": pm["x"],
                "y": pm["y"],
                "kind": pm["kind"],
                "region": pm["region"],
                "nearestStation": pm["nearestStation"],
                "feMapUrl": pm["feMapUrl"],
                "defaultChapter": pm["defaultChapter"],
            }

    # 统计武器兵种特攻定义与实时计数
    eff_counts: dict[str, int] = {}
    eff_super_counts: dict[str, int] = {}
    for it in items_catalog:
        for ef in it.get("effectiveness") or []:
            tk = ef["target"]
            eff_counts[tk] = eff_counts.get(tk, 0) + 1
            if ef.get("tier") == "effplus":
                eff_super_counts[tk] = eff_super_counts.get(tk, 0) + 1
    effectiveness_defs = [
        {
            **td,
            "count": eff_counts.get(td["key"], 0),
            "superCount": eff_super_counts.get(td["key"], 0),
        }
        for td in eff_type_defs
    ]

    # 4. 按材料反查可兑换装备与酒馆/任务/重建用途索引
    mat_map: dict[str, list[dict[str, Any]]] = {}
    for b in barter:
        for m in b["materials"]:
            entry: dict[str, Any] = {
                "cn": b["cn"],
                "en": b.get("en", ""),
                "itemId": b.get("itemId", ""),
                "type": b["type"],
                "qty": m["qty"],
                "cost": b["cost"],
                "placeCn": b["placeCn"],
                "location": b["location"],
                "chapter": b["chapter"],
                "heroBadge": b["heroBadge"],
                "allHeroes": b["allHeroes"],
                "done": b["done"],
                "note": b["note"],
            }
            if b.get("weaponTier"):
                entry["weaponTier"] = b["weaponTier"]
            if b.get("effectiveness"):
                entry["effectiveness"] = b["effectiveness"]
            mat_map.setdefault(m["material"], []).append(entry)

    materials: list[dict[str, Any]] = []
    for mat, uses in sorted(mat_map.items(), key=lambda kv: (-len(kv[1]), kv[0])):
        cat_item = catalog_by_name.get(mat)
        mat_row: dict[str, Any] = {
            "material": mat,
            "itemId": name_to_id.get(mat, ""),
            "cat": name_to_cat.get(mat, "食材"),
            "totalUses": len(uses),
            "usedIn": uses,
            "tavernUses": len((cat_item or {}).get("uses", {}).get("tavernFor") or []),
            "questUses": len((cat_item or {}).get("uses", {}).get("quests") or []),
            "rebuildUses": len((cat_item or {}).get("uses", {}).get("rebuild") or []),
        }
        materials.append(mat_row)

    ordered_towns = sorted(
        towns.values(),
        key=lambda t: (not t["priority"], -len(t["items"]), t["cn"]),
    )
    for t in ordered_towns:
        t.pop("priority", None)

    wt_out: dict[str, Any] | None = None
    if weapon_tiers:
        wt_list = []
        for w in weapon_tiers.get("weapons") or []:
            jp = w.get("jp", "")
            w_cn = w.get("repoName") or w.get("name", "")
            canon_w = aliases.get(w_cn, w_cn)
            raw_places = weapon_places.get(jp, [])
            seen_pl_lbl: set[str] = set()
            place_labels: list[str] = []
            place_objs: list[dict[str, str]] = []
            for po in raw_places:
                lbl = po["label"]
                if lbl in seen_pl_lbl:
                    continue
                seen_pl_lbl.add(lbl)
                place_labels.append(lbl)
                place_objs.append(po)
            eff_w = _eff_for(canon_w)
            wt_entry: dict[str, Any] = {
                "tier": w.get("tier", ""),
                "name": w.get("name", ""),
                "en": w.get("en") or item_en_names.get(jp, ""),
                "repoName": w_cn,
                "itemId": name_to_id.get(canon_w, ""),
                "forge": w.get("forge", ""),
                "type": w.get("type", ""),
                "rank": w.get("rank", ""),
                "might": w.get("might"),
                "hit": w.get("hit"),
                "crit": w.get("crit"),
                "avoid": w.get("avoid"),
                "range": w.get("range", ""),
                "weight": w.get("weight"),
                "durability": w.get("durability"),
                "effect": w.get("effect", ""),
                "description": w.get("description", ""),
                "reason": w.get("reason", ""),
                "shopPlaces": place_labels,
                "shopPlaceLinks": place_objs,
            }
            if eff_w:
                wt_entry["effectiveness"] = eff_w
            wt_list.append(wt_entry)
        wt_out = {
            "source": weapon_tiers.get("source", {}),
            "weapons": wt_list,
        }

    return {
        "towns": ordered_towns,
        "barter": barter,
        "tavernDrinks": tavern_drinks,
        "materials": materials,
        "itemsCatalog": items_catalog,
        "placeUrls": used_place_urls,
        "placeMeta": used_place_meta,
        "effectivenessDefs": effectiveness_defs,
        "mountsByFlavor": mounts_by_flavor,
        "weaponTiers": wt_out,
        "categories": cfg.get("categories", ["全部"]),
        "notes": cfg.get("notes", []),
        "sources": cfg.get("sources", ""),
        "csvRows": csv_rows,
    }


def export_csv(csv_rows: list[list[Any]], out_path: str | Path) -> None:
    with open(out_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["城镇", "英文名", "类别", "物品", "物品英文名", "价格G", "库存", "备注", "来源"])
        writer.writerows(csv_rows)
