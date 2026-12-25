"""当前章节具体规划（文字版 + 地图版）纯业务逻辑：
结合 config/chapter_plan.json、explore_map_ref.json、meals/meal_config.json、
meals/diet_tab.json、config/route_config.json 与实时商会库存构建前端渲染数据。
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]


def _load_json(path: Path) -> Any:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _compass_region(x: float, y: float, cx: float, cy: float) -> str:
    dx = x - cx
    dy = y - cy
    if math.hypot(dx, dy) < 240:
        return "帝都周边"
    angle = math.degrees(math.atan2(dy, dx))
    if -22.5 <= angle < 22.5:
        return "帝都正东"
    if 22.5 <= angle < 67.5:
        return "帝都东南"
    if 67.5 <= angle < 112.5:
        return "帝都正南"
    if 112.5 <= angle < 157.5:
        return "帝都西南"
    if angle >= 157.5 or angle < -157.5:
        return "帝都正西"
    if -157.5 <= angle < -112.5:
        return "帝都西北"
    if -112.5 <= angle < -67.5:
        return "帝都正北"
    return "帝都东北"


def _nearest_station(x: float, y: float, stations: list[dict[str, Any]]) -> tuple[str, int | None]:
    if not stations:
        return "", None
    best = min(stations, key=lambda s: math.hypot(float(s["x"]) - x, float(s["y"]) - y))
    return str(best["n"]), round(math.hypot(float(best["x"]) - x, float(best["y"]) - y))


def _build_fetop_url(
    fe_chapter: str,
    fe_key: str,
    fallback_name: str,
    fame: int | None = None,
) -> str:
    params: list[str] = []
    if fe_chapter:
        params.append("chapter=" + quote(fe_chapter, safe=""))
    if isinstance(fame, int) and 1 <= fame <= 12:
        params.append(f"fame={fame}")
    if fe_chapter and fe_key:
        params.append("focus=" + quote(fe_key, safe=""))
        return "https://fireemblem.top/maps?" + "&".join(params)
    if fallback_name:
        params.append("q=" + quote(fallback_name, safe=""))
        params.append("scope=all")
        return "https://fireemblem.top/maps?" + "&".join(params)
    return "https://fireemblem.top/maps" + (("?" + "&".join(params)) if params else "")


def _load_recruit_context() -> tuple[set[str], set[str], set[str], dict[str, dict[str, Any]], dict[str, int]]:
    recruited: set[str] = set()
    maxed: set[str] = set()
    sup_done: set[str] = set()
    diet_rows: dict[str, dict[str, Any]] = {}
    sup_levels: dict[str, int] = {}

    mc_path = ROOT / "meals" / "meal_config.json"
    if mc_path.exists():
        mc = _load_json(mc_path)
        recruited = set(mc.get("recruited") or [])
        maxed = set(mc.get("maxed") or [])
        lord = mc.get("current_lord") or "迪托利希"
        for pair in mc.get("pairs_done") or []:
            if isinstance(pair, list) and len(pair) == 2 and pair[0] == lord:
                sup_done.add(pair[1])
        raw_lv = ((mc.get("support_snapshot") or {}).get("levels") or {}).get(lord) or {}
        sup_levels = {str(k): int(v) for k, v in raw_lv.items() if isinstance(v, (int, float))}

    dt_path = ROOT / "meals" / "diet_tab.json"
    if dt_path.exists():
        raw = _load_json(dt_path)
        if isinstance(raw, list) and len(raw) > 1:
            for row in raw[1:]:
                if not isinstance(row, list) or len(row) < 13:
                    continue
                name = str(row[8] or "").strip()
                if not name:
                    continue
                renown_raw = str(row[6] or "").strip()
                sup_raw = str(row[7] or "").strip()
                diet_rows[name] = {
                    "tier": str(row[0] or "").strip(),
                    "method": str(row[4] or "").strip(),
                    "chapter": str(row[5] or "").strip(),
                    "renown": int(renown_raw) if renown_raw.isdigit() else None,
                    "support": int(sup_raw) if sup_raw.isdigit() else None,
                    "cond": str(row[10] or "").strip(),
                    "difficulty": str(row[11] or "").strip(),
                }

    return recruited, maxed, sup_done, diet_rows, sup_levels


def build_chapter_plan(
    ref: dict[str, Any],
    barter_summary: dict[str, Any] | None = None,
    current_renown: int | None = None,
    shot_key: str = "",
) -> dict[str, Any] | None:
    """构建当前章节（文字版 + 地图版）结构化数据，嵌入 out/data/explore.json。"""
    cfg_path = ROOT / "config" / "chapter_plan.json"
    if not cfg_path.exists():
        return None
    cfg = _load_json(cfg_path)
    chapters = cfg.get("chapters") or []
    active_id = cfg.get("activeChapterId") or (chapters[0]["id"] if chapters else "")
    ch = next((c for c in chapters if c.get("id") == active_id), chapters[0] if chapters else None)
    if not ch:
        return None

    rkey = ch.get("routeKey") or "dietrich"
    fe_ch_default = ch.get("feChapter") or "ディートリヒ"
    all_pins = [p for p in (ref.get("pins") or []) if p.get("r") == rkey]
    by_id = {str(p.get("id")): p for p in all_pins}
    stations = [p for p in all_pins if p.get("t") == "驿站"]
    hubs = [p for p in all_pins if p.get("t") in ("据点", "小据点")]
    capital = next((h for h in hubs if "帝都" in str(h.get("n") or "")), None)
    cx = float(capital["x"]) if capital else 1595.4
    cy = float(capital["y"]) if capital else 1134.2

    phase_map = {ph["id"]: ph for ph in (ch.get("phases") or [])}

    # 实时立换 P0/P1 商会道具（从 barterSummary 动态同步）
    ready_barter_now: list[dict[str, Any]] = []
    ready_by_place: dict[str, list[dict[str, Any]]] = {}
    for ent in (barter_summary or {}).get("entries") or []:
        if ent.get("done") or not ent.get("canExchangeNow"):
            continue
        if ent.get("priority") not in ("P0", "P1") and ent.get("item") != "追击宝珠":
            continue
        rec = {
            "priority": ent.get("priority", "P2"),
            "weaponTier": ent.get("weaponTier", ""),
            "item": ent.get("item", ""),
            "place": ent.get("place", ""),
            "costText": " + ".join(
                f"{c['mat']} {c['have']}/{c['qty']}" for c in (ent.get("cost") or [])
            ),
            "note": ent.get("note", ""),
        }
        ready_barter_now.append(rec)
        if rec["place"]:
            ready_by_place.setdefault(rec["place"], []).append(rec)

    # 构建地图版点位（解析精确坐标 + 最近驿站 + 实测可用的 fireemblem.top/maps 深链）
    resolved_nodes: list[dict[str, Any]] = []
    nodes_by_id: dict[str, dict[str, Any]] = {}
    for raw in ch.get("mapNodes") or []:
        ref_id = str(raw.get("refId") or "").strip()
        ref_pin = by_id.get(ref_id) if ref_id else None
        if ref_pin:
            x = round(float(ref_pin["x"]), 1)
            y = round(float(ref_pin["y"]), 1)
        else:
            x = round(float(raw.get("x", cx)), 1)
            y = round(float(raw.get("y", cy)), 1)

        st_name, st_dist = _nearest_station(x, y, stations)
        region = _compass_region(x, y, cx, cy)
        fe_ch = str(raw.get("feChapter") or fe_ch_default)
        fe_key = str(raw.get("feKey") or "")
        fe_url = _build_fetop_url(fe_ch, fe_key, raw.get("name", ""), fame=current_renown)
        ph = phase_map.get(raw.get("phase", ""), {})
        node_obj = {
            "id": raw["id"],
            "step": int(raw.get("step") or len(resolved_nodes) + 1),
            "name": raw["name"],
            "refId": ref_id,
            "x": x,
            "y": y,
            "phase": raw.get("phase", ""),
            "phaseLabel": ph.get("label", ""),
            "phaseColor": ph.get("color", "#0284c7"),
            "kind": raw.get("kind", "支线"),
            "priority": raw.get("priority", "P1"),
            "defaultDone": bool(raw.get("defaultDone", False)),
            "window": raw.get("window", ""),
            "shortTag": raw.get("shortTag", ""),
            "summary": raw.get("summary", ""),
            "actions": list(raw.get("actions") or []),
            "region": region,
            "nearestStation": st_name,
            "stationDist": st_dist,
            "feKey": fe_key,
            "feMapUrl": fe_url,
            "feNote": raw.get("feNote", ""),
            "readyBarter": ready_by_place.get(raw["name"], []),
        }
        resolved_nodes.append(node_obj)
        nodes_by_id[node_obj["id"]] = node_obj

    resolved_nodes.sort(key=lambda n: n["step"])

    # 构建阶段/趟次路线连线段（区分神道之门传送 vs 顺路徒步）
    resolved_segments: list[dict[str, Any]] = []
    for seg in ch.get("routeSegments") or []:
        n_from = nodes_by_id.get(seg.get("from", ""))
        n_to = nodes_by_id.get(seg.get("to", ""))
        if not n_from or not n_to:
            continue
        ph = phase_map.get(seg.get("phase", ""), {})
        resolved_segments.append({
            "phase": seg.get("phase", ""),
            "tripId": seg.get("tripId", ""),
            "travelMode": seg.get("travelMode", "walk"),
            "color": ph.get("color", "#0284c7"),
            "from": n_from["id"],
            "to": n_to["id"],
            "x1": n_from["x"],
            "y1": n_from["y"],
            "x2": n_to["x"],
            "y2": n_to["y"],
            "label": seg.get("label", ""),
        })

    # 构建分趟次实操路线（供逐阶段图文一体卡片、T数缩略表与地图一键聚焦联动）
    pins_by_name: dict[str, dict[str, Any]] = {}
    for _p in all_pins:
        _nm = str(_p.get("n") or "").strip()
        if _nm and _nm not in pins_by_name:
            pins_by_name[_nm] = _p
    for _p in ref.get("pins") or []:
        _nm = str(_p.get("n") or "").strip()
        if _nm and _nm not in pins_by_name:
            pins_by_name[_nm] = _p
    nodes_by_name: dict[str, dict[str, Any]] = {str(n["name"]): n for n in resolved_nodes}

    def _resolve_stage_wp(wp_raw: dict[str, Any]) -> dict[str, Any] | None:
        nm = str(wp_raw.get("name") or "").strip()
        nid = str(wp_raw.get("nodeId") or "").strip()
        nd = nodes_by_id.get(nid) if nid else nodes_by_name.get(nm)
        pin = pins_by_name.get(nm)
        x = y = None
        fe_url = ""
        if nd is not None:
            x, y = nd["x"], nd["y"]
            fe_url = nd.get("feMapUrl", "")
            nid = nid or nd["id"]
        elif pin is not None:
            x = round(float(pin["x"]), 1)
            y = round(float(pin["y"]), 1)
            fe_url = _build_fetop_url(fe_ch_default, "", nm, fame=current_renown)
        if x is None or y is None:
            return None
        return {
            "name": nm or (nd["name"] if nd else ""),
            "tag": str(wp_raw.get("tag") or ""),
            "nodeId": nid,
            "step": nd["step"] if nd else None,
            "primary": bool(wp_raw.get("primary", False)),
            "x": x,
            "y": y,
            "feMapUrl": fe_url,
        }

    resolved_trips: list[dict[str, Any]] = []
    for raw_t in ch.get("trips") or []:
        ph = phase_map.get(raw_t.get("phase", ""), {})
        t_steps = []
        for st in raw_t.get("steps") or []:
            nd = nodes_by_id.get(st.get("nodeId", ""))
            st_turns = st.get("estTurns")
            t_steps.append({
                "nodeId": st.get("nodeId", ""),
                "step": nd["step"] if nd else None,
                "name": st.get("name") or (nd["name"] if nd else ""),
                "kind": nd["kind"] if nd else "",
                "defaultDone": bool(st["defaultDone"]) if "defaultDone" in st else (bool(nd.get("defaultDone", False)) if nd else False),
                "x": nd["x"] if nd else None,
                "y": nd["y"] if nd else None,
                "feMapUrl": nd["feMapUrl"] if nd else "",
                "estTurns": int(st_turns) if isinstance(st_turns, (int, float)) else None,
                "turnsLabel": str(st.get("turnsLabel") or (f"{int(st_turns)}T" if isinstance(st_turns, (int, float)) else "")),
                "action": st.get("action", ""),
            })
        # 解析每阶段专属小地图（stageRoute）
        raw_sr = raw_t.get("stageRoute") or {}
        sr_wps: list[dict[str, Any]] = []
        wp_by_name: dict[str, dict[str, Any]] = {}
        for idx_wp, rwp in enumerate(raw_sr.get("waypoints") or [], start=1):
            res_wp = _resolve_stage_wp(rwp)
            if res_wp:
                res_wp["seq"] = idx_wp
                sr_wps.append(res_wp)
                wp_by_name[res_wp["name"]] = res_wp
        sr_segs: list[dict[str, Any]] = []
        for rseg in raw_sr.get("segments") or []:
            wf = wp_by_name.get(str(rseg.get("from") or "").strip())
            wt = wp_by_name.get(str(rseg.get("to") or "").strip())
            if not wf or not wt:
                continue
            sr_segs.append({
                "from": wf["name"],
                "to": wt["name"],
                "x1": wf["x"],
                "y1": wf["y"],
                "x2": wt["x"],
                "y2": wt["y"],
                "travelMode": rseg.get("travelMode", "walk"),
                "label": str(rseg.get("label") or ""),
                "color": raw_t.get("color") or ph.get("color", "#0284c7"),
            })
        resolved_trips.append({
            "id": raw_t["id"],
            "order": int(raw_t.get("order", len(resolved_trips))),
            "code": raw_t.get("code", ""),
            "shortLabel": raw_t.get("shortLabel", raw_t.get("code", "")),
            "title": raw_t.get("title", ""),
            "phase": raw_t.get("phase", ""),
            "color": raw_t.get("color") or ph.get("color", "#0284c7"),
            "window": raw_t.get("window", ""),
            "departDate": raw_t.get("departDate", ""),
            "returnByDate": raw_t.get("returnByDate", ""),
            "weeklyCycleTag": raw_t.get("weeklyCycleTag", ""),
            "estTurns": int(raw_t.get("estTurns", 0)),
            "estTurnsLabel": raw_t.get("estTurnsLabel", ""),
            "estLevels": raw_t.get("estLevels", ""),
            "travelMode": raw_t.get("travelMode", "walk"),
            "departure": raw_t.get("departure", ""),
            "prepInTown": list(raw_t.get("prepInTown") or []),
            "nodeIds": [nid for nid in (raw_t.get("nodeIds") or []) if nid in nodes_by_id],
            "focusNodeIds": [nid for nid in (raw_t.get("focusNodeIds") or raw_t.get("nodeIds") or []) if nid in nodes_by_id],
            "stageRoute": {"waypoints": sr_wps, "segments": sr_segs},
            "steps": t_steps,
            "rewards": list(raw_t.get("rewards") or []),
            "tip": raw_t.get("tip", ""),
        })
    resolved_trips.sort(key=lambda t: t["order"])

    # 动态关联招募名单状态（meal_config.json + diet_tab.json + current_renown）
    recruited_set, maxed_set, sup_done_set, diet_rows, sup_levels = _load_recruit_context()
    resolved_recruits: list[dict[str, Any]] = []
    for rec in ch.get("recruitTargets") or []:
        nm = rec["name"]
        drow = diet_rows.get(nm, {})
        req_renown = drow.get("renown")
        req_sup = drow.get("support")
        cur_sup = sup_levels.get(nm)
        cond_text = rec.get("customCond") or drow.get("cond") or "无"
        is_recruited = nm in recruited_set
        is_maxed = nm in maxed_set
        is_sup_done = is_recruited or is_maxed or (nm in sup_done_set)
        renown_met = (
            True
            if req_renown is None
            else (current_renown is not None and current_renown >= req_renown)
        )
        if is_recruited:
            status_code = "recruited"
            status_label = "已入队"
        elif rec.get("group") == "future" and req_renown is None:
            status_code = "future_quest"
            status_label = "第 2 部加入 · 本章必清支线"
        elif rec.get("group") == "now" and renown_met and is_sup_done:
            status_code = "ready"
            status_label = "可立刻挖角"
        elif renown_met and is_sup_done:
            status_code = "wait_quest"
            if "外传" in cond_text or "支线" in cond_text:
                status_label = "名声/支援已够 · 等外传或支线"
            else:
                status_label = "名声/支援已够 · 补道具即挖"
        elif renown_met:
            status_code = "need_support"
            status_label = "名声已够 · 补支援"
        elif is_sup_done and req_renown is not None:
            status_code = "future"
            status_label = f"支援已达标 ✓ · 等名声 Lv{req_renown}"
        else:
            status_code = "future"
            status_label = f"等名声 Lv{req_renown}" if req_renown else "后续章节铺路"

        nd = nodes_by_id.get(rec.get("nodeId", ""))
        resolved_recruits.append({
            "id": f"rec_{nm}",
            "name": nm,
            "group": rec.get("group", "prep"),
            "tier": rec.get("customTier") or drow.get("tier") or "可选",
            "renown": req_renown,
            "support": req_sup,
            "currentSupport": cur_sup,
            "chapter": drow.get("chapter", ""),
            "cond": cond_text,
            "isRecruited": is_recruited,
            "isMaxed": is_maxed,
            "supportDone": is_sup_done,
            "renownMet": renown_met,
            "statusCode": status_code,
            "statusLabel": status_label,
            "note": rec.get("note", ""),
            "nodeId": rec.get("nodeId", ""),
            "feMapUrl": nd["feMapUrl"] if nd else "",
        })

    # 给日历/外传/支线全部附上对应地图链接，方便文字版一键跳站内地图或外链
    calendar_out = []
    for item in ch.get("calendarMarks") or []:
        nd = nodes_by_id.get(item.get("nodeId", ""))
        calendar_out.append({
            **item,
            "feMapUrl": nd["feMapUrl"] if nd else "",
        })

    paralogues_out = []
    for item in ch.get("paralogues") or []:
        nd = nodes_by_id.get(item.get("nodeId", ""))
        paralogues_out.append({
            **item,
            "feMapUrl": nd["feMapUrl"] if nd else "",
            "feNote": nd.get("feNote", "") if nd else "",
        })

    quests_out = []
    for item in ch.get("quests") or []:
        nd = nodes_by_id.get(item.get("nodeId", ""))
        quests_out.append({
            **item,
            "defaultDone": bool(item.get("defaultDone", False)),
            "feMapUrl": nd["feMapUrl"] if nd else "",
        })

    trips_by_id = {t["id"]: t for t in resolved_trips}
    raw_wk = ch.get("weeklySchedule") or {}
    wk_cycles: list[dict[str, Any]] = []
    for cy in raw_wk.get("cycles") or []:
        t_ids = [tid for tid in (cy.get("tripIds") or []) if tid in trips_by_id]
        t_badges = [
            {
                "id": tid,
                "code": trips_by_id[tid]["code"],
                "shortLabel": trips_by_id[tid]["shortLabel"],
                "color": trips_by_id[tid]["color"],
            }
            for tid in t_ids
        ]
        wk_cycles.append({
            **cy,
            "tripIds": t_ids,
            "tripBadges": t_badges,
        })
    resolved_weekly = (
        {
            "headline": raw_wk.get("headline", ""),
            "rulePoints": list(raw_wk.get("rulePoints") or []),
            "specialDays": list(raw_wk.get("specialDays") or []),
            "cycles": wk_cycles,
        }
        if raw_wk
        else {}
    )

    cur_para_count = sum(1 for p in paralogues_out if p.get("scope") == "current")
    ready_rec_count = sum(1 for r in resolved_recruits if r["statusCode"] == "ready")

    unlocks_path = ROOT / "config" / "metadata" / "map_unlocks.json"
    map_unlock_rules: dict[str, Any] = {}
    if unlocks_path.exists():
        raw_ul = _load_json(unlocks_path)
        map_unlock_rules = {
            "connections": raw_ul.get("connections") or [],
            "checkpoints": raw_ul.get("checkpoints") or [],
            "stations": raw_ul.get("stations") or [],
            "shrineGates": raw_ul.get("shrine_gates") or [],
            "movementRules": raw_ul.get("movementRules") or {},
            "explorationLogic": raw_ul.get("explorationLogic") or {},
        }

    return {
        "schemaVersion": cfg.get("schemaVersion", 1),
        "id": ch["id"],
        "routeKey": rkey,
        "routeName": ch.get("routeName", "迪托利希篇"),
        "part": ch.get("part", "第 1 部"),
        "chapterNum": ch.get("chapterNum", 9),
        "title": ch["title"],
        "freeTurns": ch.get("freeTurns", 160),
        "dateRange": ch.get("dateRange", ""),
        "deployLimit": ch.get("deployLimit", 7),
        "currentRenown": current_renown,
        "shotKey": shot_key,
        "summary": ch.get("summary", ""),
        "criticalAlerts": ch.get("criticalAlerts") or [],
        "phases": ch.get("phases") or [],
        "trips": resolved_trips,
        "weeklySchedule": resolved_weekly,
        "levelingMilestones": list(ch.get("levelingMilestones") or []),
        "mapNodes": resolved_nodes,
        "routeSegments": resolved_segments,
        "calendarMarks": calendar_out,
        "paralogues": paralogues_out,
        "quests": quests_out,
        "recruits": resolved_recruits,
        "readyBarterNow": ready_barter_now,
        "weeklyRoutine": ch.get("weeklyRoutine") or [],
        "bossPrep": ch.get("bossPrep") or {},
        "mapUnlockRules": map_unlock_rules,
        "summaryCounts": {
            "nodeCount": len(resolved_nodes),
            "tripCount": len(resolved_trips),
            "weeklyCycleCount": len(wk_cycles),
            "currentParalogues": cur_para_count,
            "upcomingParalogues": len(paralogues_out) - cur_para_count,
            "questCount": len(quests_out),
            "recruitReadyCount": ready_rec_count,
            "recruitTotalCount": len(resolved_recruits),
            "readyBarterCount": len(ready_barter_now),
            "unlockRuleCount": len(map_unlock_rules.get("connections") or []),
            "checkpointCount": len(map_unlock_rules.get("checkpoints") or []),
        },
    }
