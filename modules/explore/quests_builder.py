"""全支线任务数据组装器（纯配置驱动 + 动态联动实机状态）。

读取 config/sidequests_data.json，结合：
  - config/route_config.json（当前名声等级 current_renown 与快照标识 shot_key）
  - meals/meal_config.json（已招募角色列表，自动标记已入队的招募支线）
  - config/explore_config.json（背包材料实时库存，自动标记可 0 回合秒交的交付支线）
  - routes_out["dietrich"]["spots"]（匹配本站探索地图点位 ID，实现一键跳转定位）

生成供前端 #quests 视图渲染的结构化 sidequests 对象（嵌入 out/data/explore.json）。
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
SIDEQUESTS_PATH = ROOT / "config" / "sidequests_data.json"
MEAL_CFG_PATH = ROOT / "meals" / "meal_config.json"
EXPLORE_CFG_PATH = ROOT / "config" / "explore_config.json"


def _load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def build_sidequests_data(
    *,
    routes_out: dict[str, Any],
    current_renown: int | None = None,
    shot_key: str = "",
    place_index: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    raw = _load_json(SIDEQUESTS_PATH)
    if not raw:
        return {}

    meal_cfg = _load_json(MEAL_CFG_PATH)
    recruited: set[str] = set(meal_cfg.get("recruited") or [])

    exp_cfg = _load_json(EXPLORE_CFG_PATH)
    inventory: dict[str, int] = dict(((exp_cfg.get("barterPlan") or {}).get("inventory")) or {})

    # 匹配迪托利希线探索地图点位 ID（优先普通点位，其次商会点位）
    dt_spots = ((routes_out.get("dietrich") or {}).get("spots")) or []
    spot_by_exact: dict[str, str] = {}
    spot_by_place: dict[str, str] = {}
    for s in dt_spots:
        nm = str(s.get("name") or "")
        sid = str(s.get("id") or "")
        if not sid:
            continue
        if nm and nm not in spot_by_exact:
            spot_by_exact[nm] = sid
        pl = str(s.get("placeName") or "")
        if pl and pl not in spot_by_place:
            spot_by_place[pl] = sid

    coords_by_name: dict[str, tuple[float, float]] = {}
    for pl_item in place_index or []:
        nm = str(pl_item.get("name") or "").strip()
        if nm and nm not in coords_by_name and pl_item.get("x") is not None and pl_item.get("y") is not None:
            coords_by_name[nm] = (float(pl_item["x"]), float(pl_item["y"]))
    for s in dt_spots:
        nm = str(s.get("placeName") or s.get("name") or "").strip()
        if nm and nm not in coords_by_name and s.get("x") is not None and s.get("y") is not None:
            coords_by_name[nm] = (float(s["x"]), float(s["y"]))

    cur_renown = int(current_renown) if current_renown is not None else 7
    quests_enriched: list[dict[str, Any]] = []

    for q in raw.get("quests") or []:
        item = dict(q)
        dest = str(item.get("dest") or "")
        item["exploreSpotId"] = spot_by_exact.get(dest) or spot_by_place.get(dest) or ""
        if dest in coords_by_name:
            item["destX"], item["destY"] = coords_by_name[dest]
        elif dest:
            for k, xy in coords_by_name.items():
                if len(k) >= 2 and k in dest:
                    item["destX"], item["destY"] = xy
                    break

        # 名声是否达标
        req_r = item.get("renownReq")
        item["renownMet"] = (cur_renown >= int(req_r)) if req_r is not None else True

        # 招募支线是否已入队
        rec_char = str(item.get("recruitChar") or "")
        item["alreadyRecruited"] = bool(rec_char and rec_char in recruited)

        # 交付材料与实机背包库存联动
        deliver = item.get("deliver")
        inv_check = None
        if isinstance(deliver, dict) and deliver.get("item"):
            mat = str(deliver["item"])
            need = int(deliver.get("qty") or 1)
            if mat in inventory:
                have = int(inventory[mat])
                inv_check = {
                    "item": mat,
                    "have": have,
                    "need": need,
                    "ready": have >= need,
                }
        item["inventoryCheck"] = inv_check
        item["readyInBag"] = bool(inv_check and inv_check["ready"] and item.get("part") == 1 and item.get("group") != "early")

        quests_enriched.append(item)

    p1_all = [q for q in quests_enriched if q.get("part") == 1 and q.get("category") != "DLC"]
    p1_cycle0 = [q for q in p1_all if int(q.get("cycle") or 0) == 0]
    p3_all = [q for q in quests_enriched if q.get("part") == 3]
    dlc_all = [q for q in quests_enriched if q.get("category") == "DLC"]

    same_ch_p1 = [q for q in p1_all if q.get("sameChapterOnly")]
    same_ch_c0 = [q for q in p1_cycle0 if q.get("sameChapterOnly")]
    same_ch_early_c0 = [q for q in p1_cycle0 if q.get("sameChapterOnly") and int(q.get("startChapter") or 0) < 12]
    visible_first_route = [q for q in quests_enriched if int(q.get("cycle") or 0) == 0]

    summary = {
        "totalCount": len(quests_enriched),
        "visibleFirstRouteCount": len(visible_first_route),
        "dietrichP1Count": len(p1_all),
        "dietrichCycle0Count": len(p1_cycle0),
        "dietrichCycle23Count": len(p1_all) - len(p1_cycle0),
        "dlcCount": len(dlc_all),
        "part3Count": len(p3_all),
        "crossChapterP1Count": len(p1_all) - len(same_ch_p1),
        "sameChapterP1Count": len(same_ch_p1),
        "crossChapterCycle0Count": len(p1_cycle0) - len(same_ch_c0),
        "sameChapterCycle0Count": len(same_ch_c0),
        "sameChapterEarlyCycle0Count": len(same_ch_early_c0),
        "urgent919Count": sum(1 for q in p1_cycle0 if q.get("group") == "urgent_919"),
        "urgent1004Count": sum(1 for q in p1_cycle0 if q.get("group") == "urgent_1004"),
        "challengeCount": sum(1 for q in p1_cycle0 if q.get("group") == "challenge"),
        "recruitCount": sum(1 for q in p1_cycle0 if q.get("group") == "recruit"),
        "readyInBagCount": sum(1 for q in visible_first_route if q.get("readyInBag")),
        "alreadyRecruitedCount": sum(1 for q in visible_first_route if q.get("alreadyRecruited")),
    }

    return {
        "schemaVersion": raw.get("schemaVersion", 1),
        "shotKey": shot_key,
        "currentRoute": raw.get("currentRoute", "dietrich"),
        "currentRouteName": raw.get("currentRouteName", "迪托利希篇"),
        "currentChapter": raw.get("currentChapter", 9),
        "currentRenown": cur_renown,
        "sourceNote": raw.get("sourceNote", ""),
        "sourceUrl": raw.get("sourceUrl", ""),
        "dagsionMapUrl": raw.get("dagsionMapUrl", ""),
        "mechanics": raw.get("mechanics") or {},
        "otherRoutes": raw.get("otherRoutes") or [],
        "summary": summary,
        "quests": quests_enriched,
    }
