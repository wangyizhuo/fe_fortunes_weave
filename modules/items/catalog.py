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
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    by_jp: dict[str, dict[str, Any]] = {}
    by_cn: dict[str, dict[str, Any]] = {}
    if not weapon_tiers:
        return by_jp, by_cn
    for w in weapon_tiers.get("weapons") or []:
        if w.get("jp"):
            by_jp[w["jp"]] = w
        for k in (w.get("name"), w.get("repoName"), w.get("officialName")):
            if k:
                by_cn[k] = w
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


def _build_fetop_map_indexes(
    wmap: dict[str, Any] | None,
) -> tuple[dict[str, str], dict[str, list[dict[str, Any]]]]:
    """从 world_map_fetop.json 提取：(地点中文名→最优 fireemblem.top URL, 材料中文名→5线采集点列表)。"""
    place_urls: dict[str, tuple[int, str]] = {}
    pin_info_by_key: dict[str, dict[str, Any]] = {}
    if not isinstance(wmap, dict):
        return {}, {}

    for m in wmap.get("maps") or []:
        rid = str(m.get("id") or "")
        pref = FETOP_ROUTE_PREF.index(rid) if rid in FETOP_ROUTE_PREF else 99
        for p in m.get("pins") or []:
            pk = str(p.get("k") or "")
            name = str(p.get("n") or "").strip()
            if not pk or not name:
                continue
            url = _fetop_url(rid, pk)
            pin_info_by_key[pk] = {
                "routeId": rid,
                "hero": ROUTE_ID_TO_HERO.get(rid, ""),
                "isPart3": rid == "救世編",
                "name": name,
                "url": url,
                "pref": pref,
            }
            base_name = re.sub(r"[（(].*?[）)]$", "", name).strip()
            for cand in (name, base_name):
                if cand and (cand not in place_urls or pref < place_urls[cand][0]):
                    place_urls[cand] = (pref, url)

    place_url_by_cn = {k: v[1] for k, v in place_urls.items()}

    mat_spots: dict[str, list[dict[str, Any]]] = {}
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
            if not h_list and rec["hasPart3"]:
                all_h, badge = True, "第3部 救世篇"
            else:
                part_lbl = "第1部 / 第3部" if rec["hasPart3"] else "第1部"
                all_h, badge = format_hero_badge(h_list, part=part_lbl, place_restricted=(len(h_list) == 3))
            spots_list.append({
                "place": pname,
                "allHeroes": all_h,
                "heroBadge": badge,
            })
        mat_spots[zh] = spots_list

    return place_url_by_cn, mat_spots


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


def _extract_quest_hero_info(heroes_dict: dict[str, Any] | None) -> tuple[list[str], bool, str, str]:
    """从 fw_quests / fw_paralogues 的 heroes 字典提取可用主角、徽章与代表章节文本。"""
    if not isinstance(heroes_dict, dict):
        return list(ALL_PART1_HEROES), True, "全部主角", ""
    avail: list[str] = []
    chapters: list[str] = []
    for h in ALL_PART1_HEROES:
        val = str(heroes_dict.get(h) or "").strip()
        if val and val not in ("-", "—", "×", "无", "不可"):
            avail.append(h)
            m = re.search(r"(\d+章(?:[～~]\d+章)?|第\d+部)", val)
            if m and m.group(1) not in chapters:
                chapters.append(m.group(1))
    all_h, badge = format_hero_badge(avail or list(ALL_PART1_HEROES), part="第1部")
    ch_str = " / ".join(chapters[:2]) if chapters else ""
    return avail, all_h, badge, ch_str


def _build_items_catalog(
    cfg: dict[str, Any],
    towns: dict[str, dict[str, Any]],
    barter: list[dict[str, Any]],
    tavern_drinks: list[dict[str, Any]],
    wt_by_jp: dict[str, dict[str, Any]],
    wt_by_cn: dict[str, dict[str, Any]],
    place_url_by_cn: dict[str, str],
    mat_spots: dict[str, list[dict[str, Any]]],
    fwi: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, str]]:
    """构建全 527 件道具独立百科 itemsCatalog（含完整获取方式与全部用途），并返回 name→id / name→cat 索引。"""
    aliases: dict[str, str] = cfg.get("itemAliases") or {}
    item_en_names: dict[str, str] = cfg.get("itemEnNames") or {}
    weapon_names: dict[str, str] = cfg.get("weaponNames") or {}
    jp_item_names: dict[str, str] = cfg.get("jpItemNames") or {}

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
            stats: dict[str, Any] = {}
            for sk in ("rank", "might", "hit", "crit", "avo", "range", "weight", "dur", "eff"):
                val = str(w.get(sk) or "").strip()
                if not val or val in ("-", "—", "～", "~", "0"):
                    continue
                stats[sk] = val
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
    # 登记别名反向映射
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

    # 4. 注入城镇商店（合并 towns 与 fw_items 【据点商店】/【商店】/【旅行商人】）
    shop_seen: dict[str, set[str]] = {}
    for t in towns.values():
        t_cn = t["cn"]
        for it in t["items"]:
            rec = _get(it["cn"])
            if not rec:
                continue
            key = f"{t_cn}|{it.get('price')}"
            s = shop_seen.setdefault(rec["name"], set())
            if key in s:
                continue
            s.add(key)
            rec["obtain"]["shops"].append({
                "place": t_cn,
                "kind": "据点商店",
                "price": f"{it['price']:,}G" if it.get("price") is not None else (rec["price"] or ""),
                "stock": str(it.get("stock") or ""),
                "note": _clean_text(it.get("note") or ""),
            })

    # 解析 fw_items 的 _rawObtain 补充商店 / 地图探索 / 迷宫宝箱 / 任务报酬 / 其他
    for nm in ordered_names:
        rec = entries_by_name[nm]
        # 世界地图采集（优先使用 fireemblem.top 精确 5 线索引）
        if nm in mat_spots and mat_spots[nm]:
            rec["obtain"]["map"] = list(mat_spots[nm])
        seen_map_places = {sp["place"] for sp in rec["obtain"]["map"]}
        seen_shops = {sh["place"] for sh in rec["obtain"]["shops"]}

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
                for seg in re.split(r"[、，,]+", body):
                    seg = seg.strip()
                    if not seg:
                        continue
                    m_st = re.match(r"^([^（(]+?)(?:[（(]([^）)]+)[）)])?$", seg)
                    pl = m_st.group(1).strip() if m_st else seg
                    meta_txt = m_st.group(2).strip() if (m_st and m_st.group(2)) else ""
                    if pl in seen_shops or any(pl[:2] == s[:2] and len(pl) >= 3 for s in seen_shops):
                        continue
                    seen_shops.add(pl)
                    rec["obtain"]["shops"].append({
                        "place": pl,
                        "kind": "据点商店",
                        "price": rec["price"] or "",
                        "stock": meta_txt,
                        "note": "",
                    })
                continue
            if line.startswith("【旅行商人】"):
                body = line.replace("【旅行商人】", "", 1).strip()
                rec["obtain"]["shops"].append({
                    "place": "旅行商人",
                    "kind": "旅行商人",
                    "price": "",
                    "stock": "",
                    "note": body,
                })
                continue
            if line.startswith("【地图探索】"):
                body = line.replace("【地图探索】", "", 1).strip()
                for seg in re.split(r"[、，,]+", body):
                    seg = seg.strip()
                    if not seg:
                        continue
                    m_mp = re.match(r"^([^（(]+?)(?:[（(]([^）)]+)[）)])?$", seg)
                    pl = m_mp.group(1).strip() if m_mp else seg
                    route_hint = m_mp.group(2).strip() if (m_mp and m_mp.group(2)) else "四篇"
                    if pl in seen_map_places:
                        continue
                    seen_map_places.add(pl)
                    all_h = "四篇" in route_hint or "全" in route_hint
                    badge = "全部主角" if all_h else route_hint
                    rec["obtain"]["map"].append({
                        "place": pl,
                        "allHeroes": all_h,
                        "heroBadge": badge,
                    })
                continue
            if line.startswith("【迷宫宝箱"):
                body = re.sub(r"^【迷宫宝箱[^】]*】", "", line).strip()
                part_num = 3 if "第3部" in line or "第 3 部" in line else 1
                rec["obtain"]["dungeons"].append({
                    "place": body,
                    "part": part_num,
                    "lv": None,
                    "rare": False,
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
    eref = _load_json_safe(ROOT / "config" / "explore_map_ref.json")
    if isinstance(eref, dict):
        for ch in eref.get("chests") or []:
            pl = str(ch.get("place") or "").strip()
            rare1 = set(ch.get("rare") or [])
            for b in ch.get("boxes") or []:
                rec = _get(str(b))
                if rec and not any(d["place"] == pl and d["part"] == 1 for d in rec["obtain"]["dungeons"]):
                    rec["obtain"]["dungeons"].append({
                        "place": pl,
                        "part": 1,
                        "lv": ch.get("lv"),
                        "rare": str(b) in rare1,
                    })
            p3 = ch.get("p3") or {}
            for b in p3.get("boxes") or []:
                rec = _get(str(b))
                if rec and not any(d["place"] == pl and d["part"] == 3 for d in rec["obtain"]["dungeons"]):
                    rec["obtain"]["dungeons"].append({
                        "place": pl,
                        "part": 3,
                        "lv": p3.get("lv"),
                        "rare": False,
                    })

    # 6. 注入支线任务 & 外传（交付用途 uses.quests + 报酬 obtain.quests）
    match_names_desc = sorted([n for n in valid_names if len(n) >= 2], key=len, reverse=True)
    fwq = _load_json_safe(ROOT / "config" / "metadata" / "fw_quests.json") or []
    fwp = _load_json_safe(ROOT / "config" / "metadata" / "fw_paralogues.json") or []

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
        heroes, all_h, h_badge, ch_str = _extract_quest_hero_info(q.get("heroes"))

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
            existing = next((x for x in rec["obtain"]["quests"] if x["title"] == q_name), None)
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

    # 7. 注入角色招募交涉用途（uses.quests）+ 角色入队自带装备（obtain.joinEquip）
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
            # 招募道具交涉按 (道具, 文本) 聚合跨路线主角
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
                    "chapter": "第1部 招募交涉",
                    "heroBadge": h_badge,
                    "allHeroes": all_h,
                    "rewards": f"招募 {cname} 加入",
                })

            # 入队自带装备（按角色聚合等级区间，避免重复刷屏）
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
                })

    # 8. 注入第 3 部据点/神殿重建（uses.rebuild）、坐骑食物（uses.mounts）、角色礼物喜好（uses.gifts）
    fwm = _load_json_safe(ROOT / "config" / "metadata" / "fw_misc.json")
    if isinstance(fwm, dict):
        # (a) 第3部重建
        for rb in ((fwm.get("rebuild") or {}).get("list") or []):
            rb_cat = _clean_text(rb.get("cat") or "")
            rb_place = _clean_text(rb.get("place") or "")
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
                        "qty": int(m[1]),
                        "allMats": all_mats_str,
                    })

        # (b) 礼物喜好（最爱 / 喜欢）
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

        # (c) 坐骑偏爱食材口味（按 cat 中的 甜味/辣味/苦味/珍馐 匹配）
        mounts_by_flavor: dict[str, list[dict[str, str]]] = {}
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
    wt_by_jp, wt_by_cn = _index_weapon_tiers(weapon_tiers)

    # 加载本地结构化元数据（零网络！）
    fwi = _load_json_safe(ROOT / "config" / "metadata" / "fw_items.json")
    hb = _load_json_safe(ROOT / "config" / "metadata" / "hyperwiki_barter.json")
    wmap = _load_json_safe(ROOT / "config" / "metadata" / "world_map_fetop.json")
    place_url_by_cn, mat_spots = _build_fetop_map_indexes(wmap)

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
    weapon_places: dict[str, list[str]] = {}

    def add_town_item(jp_town: str, row: dict[str, Any]) -> None:
        meta = town_meta[jp_town]
        towns.setdefault(
            jp_town,
            {
                "cn": meta["cn"],
                "en": meta.get("en", ""),
                "priority": bool(meta.get("priority", False)),
                "fetopUrl": place_url_by_cn.get(meta["cn"], ""),
                "items": [],
            },
        )["items"].append(row)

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
            row = {
                "cat": cat,
                "cn": cn,
                "en": en,
                "itemId": fwi_id_by_cn.get(canon_cn, ""),
                "price": price_val,
                "stock": "" if stock == "-" else stock,
                "note": note,
                "src": "AppMedia",
                **wtf,
            }
            add_town_item(shop, row)
            meta = town_meta[shop]
            if wtf:
                p_txt = f"{meta['cn']}（{price_val}G）" if price_val is not None else meta["cn"]
                weapon_places.setdefault(name_jp, []).append(p_txt)
            csv_rows.append([meta["cn"], meta.get("en", ""), cat, cn, en, price_clean, stock, note, "AppMedia"])

    for ex in cfg.get("extraShopItems", []):
        wtf = _wt_fields(ex["cn"], ex["jp"])
        en = _en_name(ex["cn"], ex["jp"], ex.get("en", ""))
        canon_cn = aliases.get(ex["cn"], ex["cn"])
        row = {
            "cat": ex["cat"],
            "cn": ex["cn"],
            "en": en,
            "itemId": fwi_id_by_cn.get(canon_cn, ""),
            "price": ex.get("price"),
            "stock": ex.get("stock", ""),
            "note": ex.get("note", ""),
            "src": ex.get("src", ""),
            **wtf,
        }
        add_town_item(ex["town"], row)
        meta = town_meta[ex["town"]]
        csv_rows.append([
            meta["cn"], meta.get("en", ""), row["cat"], row["cn"], row["en"],
            row["price"] if row["price"] is not None else "", row["stock"], row["note"], row["src"],
        ])

    # 2. 构建四源交叉核验的范达尔商会以物易物全表（118 条）+ 帝都酒馆调制（14 条）
    barter: list[dict[str, Any]] = []
    tavern_drinks: list[dict[str, Any]] = []
    seen_barter_keys: set[tuple[str, str, str]] = set()
    cn_to_jp_lookup = {v: k for k, v in all_jp_to_cn.items()}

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
            place_cn = str(place_meta["cn"])
            raw_mats = [{"material": m["material_jp"], "qty": int(m["qty"])} for m in (ent.get("materials") or [])]
            mats, cost_cn = _translate_materials(raw_mats)
            cond_info = parse_barter_cond(cond_jp, place_meta)

            # 14 款エード饮品归类为「帝都酒馆调制」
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
            cat = fwi_cat_by_cn.get(cn, "道具")
            is_done = bool(barter_done_by_key.get((cn, place_cn), False))
            # 备注优先取 extraBarter（如黑翼之谷 3 面具 P0、必圣/祝胜宝珠 P0），再取 itemNotes
            eb_match = extra_barter_by_cn_place.get((cn, place_cn))
            if not eb_match and cn in extra_barter_by_cn:
                # 若 extraBarter 地点含 place_cn 关键词（如阿莱克托/阿雷库托、帝都）则匹配
                eb_loc = str(extra_barter_by_cn[cn].get("location") or "")
                if (place_cn[:2] in eb_loc) and (("第3部" in eb_loc) == (cond_info["part"] == "第3部")):
                    eb_match = extra_barter_by_cn[cn]
            base_note = (eb_match.get("note") if eb_match else "") or cn_note_map.get(cn, "")
            cross_val = cross_val_cfg.get(f"{cn}@{place_cn}", "")
            note_txt = ("已换完（库存 0）" + (f" · {base_note}" if base_note else "")) if is_done else base_note
            loc_str = f"{place_cn} · 范达尔商会" + ("（第3部）" if cond_info["part"] == "第3部" else "")
            fetop_u = place_url_by_cn.get(place_cn, "")

            barter.append({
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
            })
            if wtf and item_jp:
                weapon_places.setdefault(item_jp, []).append(f"{place_cn}商会以物易物")
            csv_rows.append([
                loc_str, "Dagsion" if "帝都" in place_cn else "", cat, cn, en,
                "以物易物：" + cost_cn, "0（已换）" if is_done else "",
                f"{cond_info['chapter']}｜{cond_info['heroBadge']}" + (f"｜{note_txt}" if note_txt else ""),
                "天馬騎士団解包+跨源核验",
            ])

    # 排序：帝都按章节升序排前，野外据点按地点+道具名排后（同时保持野外达·米纳/宝珠等条目在 barter_by_cn 兼容）
    barter.sort(key=lambda x: (x["_sortPlace"], x["_sortCh"], x["placeCn"], x["cn"]))
    for b in barter:
        b.pop("_sortPlace", None)
        b.pop("_sortCh", None)

    # 若 hyperwiki 文件不存在时的兜底
    if not barter:
        for fb in tsv_barter_fallback:
            barter.append({
                "cn": fb["cn"], "en": fb["en"], "itemId": fwi_id_by_cn.get(fb["cn"], ""),
                "type": fb["type"], "cost": fb["cost"], "materials": fb["materials"],
                "placeCn": "帝都鞑古席翁", "location": "帝都鞑古席翁 · 范达尔商会",
                "placeFetopUrl": place_url_by_cn.get("帝都鞑古席翁", ""),
                "chapter": "第1部 帝都", "part": "第1部", "heroes": list(ALL_PART1_HEROES),
                "allHeroes": True, "heroBadge": "全部主角", "crossVal": "",
                "done": bool(barter_done_places.get(fb["cn"])), "note": fb["note"],
                **{k: fb[k] for k in ("weaponTier", "weaponForge", "weaponRank", "weaponReason") if k in fb},
            })

    # 3. 构建全 527 件道具百科数据（含获取方式 + 全部用途）
    items_catalog, name_to_id, name_to_cat, mounts_by_flavor = _build_items_catalog(
        cfg=cfg,
        towns=towns,
        barter=barter,
        tavern_drinks=tavern_drinks,
        wt_by_jp=wt_by_jp,
        wt_by_cn=wt_by_cn,
        place_url_by_cn=place_url_by_cn,
        mat_spots=mat_spots,
        fwi=fwi,
    )
    catalog_by_name = {it["name"]: it for it in items_catalog}

    # 收集被引用地点的精简 placeUrls（零冗余重复）
    used_places: set[str] = set()
    for t in towns.values():
        used_places.add(t["cn"])
    for b in barter:
        used_places.add(b["placeCn"])
    for it in items_catalog:
        obt = it.get("obtain") or {}
        for s in obt.get("shops") or []:
            used_places.add(s["place"])
        for m in obt.get("map") or []:
            used_places.add(m["place"])
        for b in obt.get("barter") or []:
            used_places.add(b["placeCn"])
    used_place_urls = {p: place_url_by_cn[p] for p in sorted(used_places) if p in place_url_by_cn}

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
            places = list(dict.fromkeys(weapon_places.get(jp, [])))
            wt_list.append({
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
                "shopPlaces": places,
            })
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
