"""探索规划纯业务逻辑：融合 PR #31 最强武器评级、旺达尔商会实测库存/配方与迷宫宝箱构建地图规划数据。"""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import defaultdict
from pathlib import Path
from typing import Any
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
TIER_RANK = {"P0": 0, "P1": 1, "P2": 2, "—": 9}
WEAPON_TO_PRIO = {"SS": "P0", "S": "P0", "A": "P1", "B": "P2"}


def _load_json(path: Path) -> Any:
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def strip_weapon_suffix(name: str) -> str:
    """去除武器名称后的 +3 / +5 / III 等强化后缀（如「雷电剑+3」→「雷电剑」）。"""
    return re.sub(r"(\+\d+|III|II|I)$", "", str(name or "").strip()).strip()


def _compass_region(x: float, y: float, cx: float, cy: float) -> str:
    dx = x - cx
    dy = y - cy
    dist = math.hypot(dx, dy)
    if dist < 240:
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


def _nearest_station(x: float, y: float, stations: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not stations:
        return None
    best = min(stations, key=lambda s: math.hypot(s["x"] - x, s["y"] - y))
    return {"name": best["n"], "dist": round(math.hypot(best["x"] - x, best["y"] - y))}


def _build_barter_summary(
    cfg: dict[str, Any],
    weapon_tiers: dict[str, dict[str, Any]],
    dietrich_spots_by_mat: dict[str, list[str]],
    canon,
    route_spots_by_mat: dict[str, dict[str, list[str]]] | None = None,
    route_pin_by_place: dict[str, dict[str, str]] | None = None,
    route_order: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    """根据 PR #31 武器评级（SS/S→P0, A→P1, B→P2）与实测库存重整 Google Sheet 置换优先级与材料缺口。"""
    bp = cfg.get("barterPlan") or {}
    inv: dict[str, int] = {canon(k): int(v) for k, v in (bp.get("inventory") or {}).items()}
    free_credits: dict[str, dict[str, Any]] = bp.get("freeBarterCredits") or {}
    buy_notes: dict[str, str] = bp.get("buyNotes") or {}
    r_order = list(route_order or ["dietrich", "kai", "theodora", "leda"])
    r_spots_map = route_spots_by_mat or {"dietrich": dietrich_spots_by_mat}
    r_pins_map = route_pin_by_place or {}

    resolved_entries: list[dict[str, Any]] = []
    mat_uses: dict[str, list[dict[str, Any]]] = defaultdict(list)
    mat_done_uses: dict[str, list[dict[str, Any]]] = defaultdict(list)
    sheet_merchant_by_place: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for raw in bp.get("entries") or []:
        item = raw["item"]
        orig_p = raw.get("origPriority", "P2")
        done = bool(raw.get("done")) or orig_p == "—"
        base = strip_weapon_suffix(item)
        w_info = weapon_tiers.get(base)
        wtier = w_info["tier"] if w_info else ""

        if done:
            new_p = "—"
            change_reason = "已换完"
        elif raw.get("forcePriority"):
            new_p = raw["forcePriority"]
            f_reason = raw.get("forceReason") or "人工调整"
            change_reason = f"{orig_p}→{new_p}（{f_reason}）" if orig_p != new_p else f_reason
        elif wtier:
            new_p = WEAPON_TO_PRIO.get(wtier, orig_p)
            if new_p != orig_p:
                change_reason = f"{orig_p}→{new_p}（武器榜 {wtier} 级）"
            else:
                change_reason = f"武器榜 {wtier} 级确认 {new_p}"
        else:
            new_p = orig_p
            change_reason = ""

        costs = []
        lack_parts = []
        for c in raw.get("cost") or []:
            m = canon(c["mat"])
            q = int(c["qty"])
            have = inv.get(m, 0)
            lack = max(0, q - have)
            costs.append({"mat": m, "qty": q, "have": have, "lack": lack})
            if lack > 0:
                lack_parts.append(f"{m}缺{lack}")
            use_rec = {
                "priority": new_p,
                "item": item,
                "weaponTier": wtier,
                "qty": q,
                "place": raw.get("place", ""),
            }
            if done:
                mat_done_uses[m].append(use_rec)
            else:
                mat_uses[m].append(use_rec)

        place_name = raw.get("place", "")
        route_avail: dict[str, dict[str, Any]] = {}
        for rkey in r_order:
            r_pins = r_pins_map.get(rkey, {})
            place_pin = r_pins.get(place_name, "")
            has_place = bool(place_pin) or (not r_pins)
            mat_counts: dict[str, int] = {}
            missing_mats: list[str] = []
            for cf in costs:
                mname = cf["mat"]
                cnt = len((r_spots_map.get(rkey) or {}).get(mname, []))
                mat_counts[mname] = cnt
                can_buy_oasis = (mname in ("炼狱草", "椰枣", "槟迦舍")) and ("拜纳绿洲" in r_pins)
                if cnt == 0 and not can_buy_oasis:
                    missing_mats.append(mname)
            reachable = bool(has_place and not missing_mats)
            if not has_place:
                st = "missing_place"
            elif missing_mats:
                st = "cultivate"
            else:
                st = "ok"
            route_avail[rkey] = {
                "reachable": reachable,
                "hasPlace": bool(has_place),
                "placePin": place_pin,
                "matCounts": mat_counts,
                "missingMats": missing_mats,
                "status": st,
            }

        entry_obj = {
            "priority": new_p,
            "origPriority": orig_p,
            "changed": (not done) and (new_p != orig_p),
            "changeReason": change_reason,
            "item": item,
            "weaponTier": wtier,
            "type": raw.get("type", ""),
            "place": place_name,
            "stock": raw.get("stock", ""),
            "done": done,
            "cost": costs,
            "canExchangeNow": (not done) and len(lack_parts) == 0,
            "lackText": "已换" if done else ("✅ 可换" if not lack_parts else "、".join(lack_parts)),
            "source": raw.get("source", ""),
            "wikiUrl": raw.get("wikiUrl", ""),
            "note": raw.get("note", ""),
            "routeAvailability": route_avail,
        }
        resolved_entries.append(entry_obj)
        if not done and raw.get("place"):
            sheet_merchant_by_place[raw["place"]].append(entry_obj)

    resolved_entries.sort(
        key=lambda e: (
            TIER_RANK.get(e["priority"], 9),
            0 if e["weaponTier"] in ("SS", "S") else (1 if e["weaponTier"] == "A" else 2),
            0 if e["changed"] else 1,
            e["item"],
        )
    )

    # 按材料汇总 P0 / P1 真实缺口与地图有效优先级
    all_mats = sorted(set(mat_uses.keys()) | set(mat_done_uses.keys()))
    materials_summary: list[dict[str, Any]] = []
    mat_override: dict[str, dict[str, Any]] = {}

    for m in all_mats:
        uses = sorted(mat_uses.get(m, []), key=lambda u: (TIER_RANK.get(u["priority"], 9), -u["qty"], u["item"]))
        done_uses = mat_done_uses.get(m, [])
        have = inv.get(m, 0)
        credit_info = free_credits.get(m) or {}
        credit_qty = int(credit_info.get("qty") or 0)

        need_p0 = sum(u["qty"] for u in uses if u["priority"] == "P0")
        need_p01 = sum(u["qty"] for u in uses if u["priority"] in ("P0", "P1"))
        lack_p0 = max(0, need_p0 - have - credit_qty)
        lack_p01 = max(0, need_p01 - have - credit_qty)

        spots_cnt = len(dietrich_spots_by_mat.get(m, []))
        top_uses = [u for u in uses if u["priority"] in ("P0", "P1")]
        if not top_uses:
            top_uses = uses[:2]
        use_label = " / ".join(
            f"{(u['weaponTier'] + ' ' if u['weaponTier'] else u['priority'] + ' ')}{u['item']}×{u['qty']}"
            for u in top_uses[:3]
        )

        if lack_p0 > 0:
            eff_tier = "P0"
            # P0 缺口素材分数极高，稀缺度越高越靠前（SS/S 武器材料优先）
            has_ss = any(u["weaponTier"] == "SS" for u in uses if u["priority"] == "P0")
            has_s = any(u["weaponTier"] == "S" for u in uses if u["priority"] == "P0")
            score = 106 if has_ss else (103 if has_s else 100)
            first_u = next(u for u in uses if u["priority"] == "P0")
            tag = f"缺{lack_p0}·{(first_u['weaponTier'] or 'P0')}{first_u['item']}"
            reason = f"实测库存 {have}，P0 需 {need_p0}（还缺 {lack_p0}）→ {use_label}"
        elif lack_p01 > 0:
            eff_tier = "P1"
            # 稀缺点位（2~3处）分数高，满图 26 处的姬金鱼草给 58 分避免盖过稀缺素材
            has_a = any(u["weaponTier"] == "A" for u in uses if u["priority"] == "P1")
            if has_a:
                score = 79
            elif spots_cnt <= 3:
                score = 76
            elif spots_cnt <= 10:
                score = 68
            else:
                score = 58
            first_u = next((u for u in uses if u["priority"] == "P1"), uses[0])
            tag = f"缺{lack_p01}·{(first_u['weaponTier'] or 'P1')}{first_u['item']}"
            p0_uses = [u for u in uses if u["priority"] == "P0"]
            p1_uses = [u for u in uses if u["priority"] == "P1"]
            extra = ""
            if p0_uses and p1_uses and have >= need_p0:
                p0_names = "/".join(u["item"] for u in p0_uses)
                p1_names = "/".join(u["item"] for u in p1_uses)
                extra = f"（P0 {p0_names} {need_p0}/{need_p0} 已够，P1 {p1_names} 缺 {lack_p01}）"
            reason = f"实测库存 {have}，P0+P1 需 {need_p01}（还缺 {lack_p01}）→ {use_label}{extra}"
        elif need_p01 > 0:
            # 已有库存已够 P0/P1！不再占地图 P0/P1 红橙大标
            eff_tier = "P2"
            score = 32
            tag = f"库存已够({have}/{need_p01})"
            reason = f"已有 {have} ≥ 需 {need_p01}（暂不缺）→ {use_label}"
        elif done_uses and not uses:
            eff_tier = "P2"
            score = 20
            done_names = "、".join(u["item"] for u in done_uses)
            tag = f"{done_names}已换"
            reason = f"{done_names}已换完（库存剩余 {have}），无需再专门采集"
        else:
            eff_tier = "P2"
            score = 26
            tag = "P2备选兑换"
            reason = f"P2 备选（已有 {have}）→ {use_label}" if use_label else ""

        if buy_notes.get(m):
            reason = f"{reason}｜可买：{buy_notes[m]}" if reason else buy_notes[m]

        need_all = sum(u["qty"] for u in uses)
        mat_obj = {
            "material": m,
            "priority": eff_tier,
            "hasShortage": lack_p01 > 0,
            "shortageTier": "P0" if lack_p0 > 0 else ("P1" if lack_p01 > 0 else ""),
            "have": have,
            "credit": credit_qty,
            "creditNote": credit_info.get("note", ""),
            "needP0": need_p0,
            "needP01": need_p01,
            "needAll": need_all,
            "lackP0": lack_p0,
            "lackP01": lack_p01,
            "buyNote": buy_notes.get(m, ""),
            "dietrichSpots": dietrich_spots_by_mat.get(m, []),
            "routeSpots": {r: (r_spots_map.get(r) or {}).get(m, []) for r in r_order},
            "routeSpotCounts": {r: len((r_spots_map.get(r) or {}).get(m, [])) for r in r_order},
            "uses": uses,
            "doneUses": done_uses,
            "tag": tag,
            "reason": reason,
        }
        materials_summary.append(mat_obj)
        mat_override[m] = {
            "tier": eff_tier,
            "score": score,
            "tag": tag,
            "reason": reason,
            "have": have,
            "lackP0": lack_p0,
            "lackP01": lack_p01,
            "shortageTier": mat_obj["shortageTier"],
            "buyNote": buy_notes.get(m, ""),
        }

    materials_summary.sort(
        key=lambda x: (
            0 if x["lackP0"] > 0 else (1 if x["lackP01"] > 0 else 2),
            TIER_RANK.get(x["priority"], 9),
            -x["lackP0"],
            -x["lackP01"],
            len(x["dietrichSpots"]) if x["dietrichSpots"] else 999,
            x["material"],
        )
    )

    barter_summary = {
        "title": bp.get("title", ""),
        "sheetUrl": bp.get("sheetUrl", ""),
        "snapshotDate": bp.get("snapshotDate", ""),
        "weaponTierRule": bp.get("weaponTierRule", ""),
        "counts": {
            "P0": sum(1 for e in resolved_entries if e["priority"] == "P0"),
            "P1": sum(1 for e in resolved_entries if e["priority"] == "P1"),
            "P2": sum(1 for e in resolved_entries if e["priority"] == "P2"),
            "done": sum(1 for e in resolved_entries if e["done"]),
            "changed": sum(1 for e in resolved_entries if e["changed"]),
            "lackP0Mats": sum(1 for m in materials_summary if m["lackP0"] > 0),
            "lackP1Mats": sum(1 for m in materials_summary if m["lackP0"] == 0 and m["lackP01"] > 0),
        },
        "entries": resolved_entries,
        "materials": materials_summary,
    }
    return barter_summary, mat_override, sheet_merchant_by_place


def _classify_item(
    name: str,
    item_priorities: dict[str, dict[str, Any]],
    mat_override: dict[str, dict[str, Any]],
    weapon_tiers: dict[str, dict[str, Any]],
    barter_by_mat: dict[str, list[dict[str, Any]]],
    dungeon_rules: list[dict[str, Any]],
    is_dungeon: bool = False,
) -> dict[str, Any]:
    clean = name.replace("★", "").strip()
    exchanges = barter_by_mat.get(clean, [])

    # 1) 优先匹配 Google Sheet 实测库存 + PR #31 重整后的商会素材优先级
    ov = mat_override.get(clean)
    if ov and not is_dungeon:
        return {
            "name": clean,
            "tier": ov["tier"],
            "score": int(ov["score"]),
            "tag": ov["tag"],
            "reason": ov["reason"],
            "have": ov["have"],
            "lackP0": ov["lackP0"],
            "lackP01": ov["lackP01"],
            "shortageTier": ov["shortageTier"],
            "buyNote": ov["buyNote"],
            "exchanges": exchanges,
        }

    # 2) 迷宫或道具点直接产出武器时，按 PR #31 最强武器评级（SS/S→P0, A→P1, B→P2）
    w = weapon_tiers.get(strip_weapon_suffix(clean))
    if w:
        wt = w["tier"]
        prio = WEAPON_TO_PRIO.get(wt, "P2")
        score = 98 if wt == "SS" else (93 if wt == "S" else (76 if wt == "A" else 42))
        return {
            "name": clean,
            "tier": prio,
            "score": score,
            "tag": f"武器榜{wt}级",
            "reason": f"最强武器榜 {wt} 级：{w.get('reason', '')}",
            "exchanges": exchanges,
        }

    # 3) 静态配置表（矿石 / 指南书 / 能力露 / 稀有箱）
    cfg = item_priorities.get(clean)
    if cfg:
        return {
            "name": clean,
            "tier": cfg["tier"],
            "score": int(cfg["score"]),
            "tag": cfg.get("tag", ""),
            "reason": cfg.get("reason", ""),
            "exchanges": exchanges,
        }

    # 4) 迷宫宝箱关键词规则
    if is_dungeon:
        for rule in dungeon_rules:
            if rule["keyword"] in clean:
                return {
                    "name": clean,
                    "tier": rule["tier"],
                    "score": int(rule["score"]),
                    "tag": rule.get("tag", ""),
                    "reason": f"迷宫宝箱：{clean}",
                    "exchanges": exchanges,
                }

    # 5) 其余全图商会可换素材归为 P2
    if exchanges:
        top_ex = "、".join(f"{e['reward']}({e['place']})" for e in exchanges[:2])
        return {
            "name": clean,
            "tier": "P2",
            "score": 28,
            "tag": "商会兑换",
            "reason": f"可兑换：{top_ex}",
            "exchanges": exchanges,
        }

    return {
        "name": clean,
        "tier": "P2",
        "score": 15,
        "tag": "",
        "reason": "",
        "exchanges": [],
    }


def build_explore_plan(
    cfg_path: Path | None = None,
    ref_path: Path | None = None,
) -> dict[str, Any]:
    cfg = _load_json(cfg_path or (ROOT / "config" / "explore_config.json"))
    ref = _load_json(ref_path or (ROOT / cfg["mapRefPath"]))
    wt_path = ROOT / cfg.get("weaponTierRefPath", "config/weapon_tier_ref.json")
    wt_data = _load_json(wt_path) if wt_path.exists() else {"weapons": []}
    weapon_tiers: dict[str, dict[str, Any]] = {
        strip_weapon_suffix(w["name"]): w for w in (wt_data.get("weapons") or []) if w.get("name")
    }

    aliases: dict[str, str] = cfg.get("aliases") or {}
    item_priorities: dict[str, dict[str, Any]] = cfg.get("itemPriorities") or {}
    dungeon_rules: list[dict[str, Any]] = cfg.get("dungeonKeywordRules") or []
    route_order: list[str] = list(cfg.get("routeOrder") or ["dietrich"])

    def canon(name: str) -> str:
        c = str(name or "").replace("★", "").strip()
        return aliases.get(c, c)

    all_pins = ref.get("pins") or []

    # 预统计各主角篇每个素材的采集点列表与各据点/迷宫 Pin ID（供 barterSummary 与 archiveGuide 展示）
    route_spots_by_mat: dict[str, dict[str, list[str]]] = {r: defaultdict(list) for r in route_order}
    route_pin_by_place: dict[str, dict[str, str]] = {r: {} for r in route_order}
    for p in all_pins:
        r = p.get("r")
        if r not in route_spots_by_mat:
            continue
        pname = p.get("n") or ""
        pid = str(p.get("id") or "").strip()
        if pname and pid and pname not in route_pin_by_place[r]:
            route_pin_by_place[r][pname] = pid
        if p.get("t") in ("矿石", "道具", "鱼", "蔬菜"):
            for it in p.get("items") or []:
                m = canon(it)
                if pname and pname not in route_spots_by_mat[r][m]:
                    route_spots_by_mat[r][m].append(pname)
    dietrich_spots_by_mat = route_spots_by_mat.get("dietrich", defaultdict(list))

    # 1) 重整 Google Sheet 置换优先级与真实缺口
    barter_summary, mat_override, sheet_merchant_by_place = _build_barter_summary(
        cfg,
        weapon_tiers,
        dietrich_spots_by_mat,
        canon,
        route_spots_by_mat=route_spots_by_mat,
        route_pin_by_place=route_pin_by_place,
        route_order=route_order,
    )

    # 2) 索引全部旺达尔商会以物易物关系（Sheet 实测优先，其次资料站补充）
    barter_by_mat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    merchant_by_place: dict[str, list[dict[str, Any]]] = defaultdict(list)
    seen_place_reward: set[tuple[str, str]] = set()

    for place, entries in sheet_merchant_by_place.items():
        for e in entries:
            seen_place_reward.add((place, e["item"]))
            cost_fmt = [{"mat": c["mat"], "qty": c["qty"]} for c in e["cost"]]
            merchant_by_place[place].append({
                "reward": e["item"],
                "priority": e["priority"],
                "weaponTier": e["weaponTier"],
                "qty": e["stock"],
                "cost": cost_fmt,
                "lackText": e["lackText"],
                "canExchangeNow": e["canExchangeNow"],
                "note": e["note"],
            })
            for cf in cost_fmt:
                barter_by_mat[cf["mat"]].append({
                    "place": place,
                    "reward": f"{(e['weaponTier'] + ' ' if e['weaponTier'] else '')}{e['item']}",
                    "qty": cf["qty"],
                    "priority": e["priority"],
                })

    for m in ref.get("merchants") or []:
        if m.get("kind") not in ("旺达尔商会", "范达尔商会"):
            continue
        place = m.get("place", "")
        for st in m.get("stock") or []:
            reward = st.get("n", "")
            cost_list = st.get("cost") or []
            if not reward or not cost_list or (place, reward) in seen_place_reward:
                continue
            cost_fmt = [
                {"mat": canon(c[0]), "qty": int(c[1]) if len(c) > 1 else 1}
                for c in cost_list
            ]
            w = weapon_tiers.get(strip_weapon_suffix(reward))
            wt = w["tier"] if w else ""
            prio = WEAPON_TO_PRIO.get(wt, "P2") if wt else "P2"
            merchant_by_place[place].append({
                "reward": reward,
                "priority": prio,
                "weaponTier": wt,
                "qty": st.get("qty"),
                "cost": cost_fmt,
                "lackText": "",
                "note": "资料站参考",
            })
            for cf in cost_fmt:
                barter_by_mat[cf["mat"]].append({
                    "place": place,
                    "reward": reward,
                    "qty": cf["qty"],
                    "priority": prio,
                })

    # 3) 索引迷宫宝箱表
    chest_by_place: dict[str, dict[str, Any]] = {
        c["place"]: c for c in (ref.get("chests") or []) if c.get("place")
    }

    # 3.5) 读取当前名声与快照标识 + 加载 fireemblem.top 世界地图点位索引
    default_route = cfg.get("defaultRoute", "dietrich")
    current_renown: int | None = None
    shot_key = ""
    route_cfg_path = ROOT / "config" / "route_config.json"
    if route_cfg_path.exists():
        try:
            with open(route_cfg_path, encoding="utf-8") as rf:
                rcfg = json.load(rf)
                current_renown = rcfg.get("renown")
                shot_key = str(rcfg.get("shotKey") or "")
        except Exception:
            current_renown = None

    fetop_ch_by_route = {
        "kai": "カイ",
        "cai": "カイ",
        "dietrich": "ディートリヒ",
        "theodora": "セオドラ",
        "leda": "レダ",
        "salvation": "救世編",
    }
    fetop_by_ch_id: dict[tuple[str, str], str] = {}
    fetop_by_ch_name: dict[tuple[str, str], str] = {}
    fetop_by_ch_pin: dict[tuple[str, str], dict[str, Any]] = {}
    fetop_salv_by_name: dict[str, str] = {}
    fetop_salv_pin: dict[str, dict[str, Any]] = {}
    fetop_path = ROOT / "config" / "metadata" / "world_map_fetop.json"
    if fetop_path.exists():
        try:
            with open(fetop_path, encoding="utf-8") as ff:
                wm_fetop = json.load(ff)
            for m in wm_fetop.get("maps") or []:
                ch_id = str(m.get("id") or "")
                if not ch_id:
                    continue
                for fp in m.get("pins") or []:
                    fk = str(fp.get("k") or f"{ch_id}|{fp.get('id')}")
                    tail = fk.split("|", 1)[1] if "|" in fk else str(fp.get("id") or "")
                    if tail:
                        fetop_by_ch_id[(ch_id, tail)] = fk
                        fetop_by_ch_pin[(ch_id, tail)] = fp
                    fn = str(fp.get("n") or "").strip()
                    if fn:
                        fetop_by_ch_name.setdefault((ch_id, fn), fk)
                        if ch_id == "救世編":
                            fetop_salv_by_name.setdefault(fn, fk)
                            fetop_salv_pin.setdefault(fn, fp)
        except Exception:
            pass

    def _norm_place_spell(nm: str) -> list[str]:
        base = str(nm or "").strip()
        if not base:
            return []
        cands = [base]
        swaps = [
            ("奥加斯", "欧加斯"),
            ("欧加斯", "奥加斯"),
            ("塔尔博斯", "塔尔伯斯"),
            ("塔尔伯斯", "塔尔博斯"),
            ("索尔特", "索鲁特"),
            ("索鲁特", "索尔特"),
            ("雷利亚", "雷里亚"),
            ("雷里亚", "雷利亚"),
            ("穆斯塔", "姆斯特"),
            ("姆斯特", "穆斯塔"),
            ("昆仑之里", "昆仑之乡"),
            ("昆仑之乡", "昆仑之里"),
            (" 主殿", ""),
        ]
        for a, b in swaps:
            if a in base:
                v = base.replace(a, b).strip()
                if v and v not in cands:
                    cands.append(v)
        return cands

    def _resolve_fetop_url(rkey: str, pin_id: str, pname: str) -> tuple[str, str]:
        ch_jp = fetop_ch_by_route.get(rkey, "ディートリヒ")
        fame_part = f"&fame={current_renown}" if isinstance(current_renown, int) and 1 <= current_renown <= 12 else ""
        # 1) Exact match by (chapter, pin_id)
        if pin_id and (ch_jp, pin_id) in fetop_by_ch_id:
            fk = fetop_by_ch_id[(ch_jp, pin_id)]
            return fk, f"https://fireemblem.top/maps?chapter={quote(ch_jp, safe='')}{fame_part}&focus={quote(fk, safe='')}"
        # 2) Match by place name (including minor spelling variants) in current chapter
        for cand in _norm_place_spell(pname):
            if (ch_jp, cand) in fetop_by_ch_name:
                fk = fetop_by_ch_name[(ch_jp, cand)]
                return fk, f"https://fireemblem.top/maps?chapter={quote(ch_jp, safe='')}{fame_part}&focus={quote(fk, safe='')}"
        # 3) Fallback to 救世編 pin key if absent in Part 1 route (e.g., 不归之森 / 碧晶洞穴 / 禊祭坛)
        for cand in _norm_place_spell(pname):
            if cand in fetop_salv_by_name:
                fk = fetop_salv_by_name[cand]
                salv = "救世編"
                return fk, f"https://fireemblem.top/maps?chapter={quote(salv, safe='')}{fame_part}&focus={quote(fk, safe='')}"
        # 4) Fallback to fireemblem.top/maps keyword search
        if pname:
            return "", f"https://fireemblem.top/maps?chapter={quote(ch_jp, safe='')}{fame_part}&q={quote(pname, safe='')}&scope=all"
        return "", f"https://fireemblem.top/maps?chapter={quote(ch_jp, safe='')}{fame_part}"

    # 4) 按路线组装点位（采集点 + 迷宫宝箱 + 范达尔商会）
    maps_meta = ref.get("maps") or {}
    routes_out: dict[str, Any] = {}

    for rkey in route_order:
        if rkey not in maps_meta:
            continue
        rpins = [p for p in all_pins if p.get("r") == rkey]
        stations = [p for p in rpins if p.get("t") == "驿站"]
        hubs = [p for p in rpins if p.get("t") == "据点"]
        capital = next((p for p in hubs if "帝都" in p.get("n", "")), None)
        cx = capital["x"] if capital else ref.get("mapWidth", 3328) / 2
        cy = capital["y"] if capital else ref.get("mapHeight", 2560) / 2

        spots: list[dict[str, Any]] = []
        seen_merchant_places: set[str] = set()

        for p in rpins:
            ptype = p.get("t", "")
            pname = p.get("n", "")
            px = float(p.get("x", 0))
            py = float(p.get("y", 0))
            st_info = _nearest_station(px, py, stations)
            region = _compass_region(px, py, cx, cy)
            pin_id = str(p.get("id") or "").strip()
            fe_key, fe_url = _resolve_fetop_url(rkey, pin_id, pname)

            if ptype in ("矿石", "道具", "鱼", "蔬菜"):
                raw_items = [canon(i) for i in (p.get("items") or []) if str(i).strip()]
                unique_items = list(dict.fromkeys(raw_items))
                if not unique_items:
                    continue
                item_objs = [
                    _classify_item(it, item_priorities, mat_override, weapon_tiers, barter_by_mat, dungeon_rules, is_dungeon=False)
                    for it in unique_items
                ]
                item_objs.sort(key=lambda it: (TIER_RANK[it["tier"]], -it["score"], it["name"]))
                best_tier = item_objs[0]["tier"]
                top_score = item_objs[0]["score"]
                bonus = sum(
                    round(it["score"] * (0.28 if it["tier"] == "P0" else (0.18 if it["tier"] == "P1" else 0.04)))
                    for it in item_objs[1:]
                )
                spot_score = top_score + min(bonus, 60)
                highlights = []
                for it in item_objs:
                    if it["tier"] == best_tier:
                        lbl = f"{it['name']}(缺{it['lackP0'] if it.get('lackP0') else it['lackP01']})" if (it.get("lackP0") or it.get("lackP01")) else it["name"]
                        highlights.append(lbl)
                highlights = highlights[:3] or [item_objs[0]["name"]]

                lack_tiers = [it.get("shortageTier") for it in item_objs if it.get("shortageTier")]
                barter_lack_tier = "P0" if "P0" in lack_tiers else ("P1" if "P1" in lack_tiers else "")

                spots.append({
                    "id": str(p.get("id") or f"{rkey}-{pname}"),
                    "fetopPinId": pin_id,
                    "feKey": fe_key,
                    "route": rkey,
                    "name": pname,
                    "type": ptype,
                    "x": round(px, 1),
                    "y": round(py, 1),
                    "priority": best_tier,
                    "score": spot_score,
                    "hasBarterLack": bool(barter_lack_tier),
                    "barterLackTier": barter_lack_tier,
                    "highlights": highlights,
                    "items": item_objs,
                    "desc": " · ".join(p.get("d") or []),
                    "region": region,
                    "nearestStation": st_info["name"] if st_info else "",
                    "stationDist": st_info["dist"] if st_info else None,
                    "feMapUrl": fe_url,
                })

            elif ptype == "迷宫":
                chest = chest_by_place.get(pname)
                if not chest or not chest.get("boxes"):
                    continue
                boxes = list(dict.fromkeys(canon(b) for b in chest["boxes"] if str(b).strip()))
                item_objs = [
                    _classify_item(b, item_priorities, mat_override, weapon_tiers, barter_by_mat, dungeon_rules, is_dungeon=True)
                    for b in boxes
                ]
                item_objs.sort(key=lambda it: (TIER_RANK[it["tier"]], -it["score"], it["name"]))
                best_tier = item_objs[0]["tier"]
                spot_score = item_objs[0]["score"] + min(
                    sum(round(it["score"] * 0.2) for it in item_objs[1:] if it["tier"] in ("P0", "P1")),
                    45,
                )
                highlights = [it["name"] for it in item_objs if it["tier"] == best_tier][:3]
                p3 = chest.get("p3") or {}
                p3_archives = [canon(b) for b in (p3.get("boxes") or []) if ("档案" in str(b) or "之书" in str(b))]
                has_arch = bool(p3_archives) or any(("档案" in b or "之书" in b) for b in boxes)
                desc_txt = f"推荐 Lv{chest.get('lv', '?')} 迷宫宝箱"
                if p3_archives:
                    desc_txt += f"｜第3部 Lv{p3.get('lv', '?')} 宝箱含：{'、'.join(p3_archives)}"
                spots.append({
                    "id": str(p.get("id") or f"{rkey}-dg-{pname}"),
                    "fetopPinId": pin_id,
                    "feKey": fe_key,
                    "route": rkey,
                    "name": pname,
                    "type": "迷宫",
                    "lv": chest.get("lv"),
                    "x": round(px, 1),
                    "y": round(py, 1),
                    "priority": best_tier,
                    "score": spot_score,
                    "hasBarterLack": False,
                    "barterLackTier": "",
                    "hasArchive": has_arch,
                    "p3Archives": p3_archives,
                    "highlights": highlights,
                    "items": item_objs,
                    "desc": desc_txt,
                    "region": region,
                    "nearestStation": st_info["name"] if st_info else "",
                    "stationDist": st_info["dist"] if st_info else None,
                    "feMapUrl": fe_url,
                })

            if pname in merchant_by_place and pname not in seen_merchant_places:
                seen_merchant_places.add(pname)
                m_stock = merchant_by_place[pname]
                m_items = []
                for st in m_stock:
                    rew = st["reward"]
                    cost_txt = " + ".join(f"{c['mat']}×{c['qty']}" for c in st["cost"])
                    tier = st.get("priority", "P2")
                    wt = st.get("weaponTier", "")
                    lack_t = st.get("lackText", "")
                    ready_now = bool(st.get("canExchangeNow"))
                    if tier == "P0":
                        score = 99 if wt == "SS" else (98 if ready_now else (96 if wt == "S" else 94))
                    elif tier == "P1":
                        score = 78 if ready_now else (76 if wt == "A" else 74)
                    else:
                        score = 30
                    m_items.append({
                        "name": rew,
                        "tier": tier,
                        "score": score,
                        "tag": f"武器榜{wt}级" if wt else ("现可兑换" if ready_now else "范达尔兑换"),
                        "reason": f"需 {cost_txt}" + (f"（{lack_t}）" if lack_t else ""),
                        "cost": st["cost"],
                    })
                m_items.sort(key=lambda it: (TIER_RANK[it["tier"]], -it["score"], it["name"]))
                best_tier = m_items[0]["tier"]
                spots.append({
                    "id": f"{rkey}-mer-{pname}",
                    "fetopPinId": pin_id,
                    "feKey": fe_key,
                    "route": rkey,
                    "name": f"{pname}（范达尔商会）",
                    "placeName": pname,
                    "type": "商会",
                    "x": round(px, 1),
                    "y": round(py, 1),
                    "priority": best_tier,
                    "score": m_items[0]["score"],
                    "hasBarterLack": best_tier in ("P0", "P1"),
                    "barterLackTier": best_tier if best_tier in ("P0", "P1") else "",
                    "highlights": [it["name"] for it in m_items if it["tier"] == best_tier][:3],
                    "items": m_items,
                    "desc": f"范达尔商会素材兑换点（共 {len(m_items)} 项）",
                    "region": region,
                    "nearestStation": st_info["name"] if st_info else "",
                    "stationDist": st_info["dist"] if st_info else None,
                    "feMapUrl": fe_url,
                })

        type_rank = {t: i for i, t in enumerate(cfg["pinTypes"])}
        spots.sort(key=lambda s: (TIER_RANK[s["priority"]], -s["score"], type_rank.get(s["type"], 9), s["name"]))
        for idx, s in enumerate(spots, 1):
            s["rank"] = idx

        tier_counts = {
            t["key"]: sum(1 for s in spots if s["priority"] == t["key"])
            for t in cfg["tiers"]
        }
        type_counts = {
            t: sum(1 for s in spots if s["type"] == t)
            for t in cfg["pinTypes"]
        }

        routes_out[rkey] = {
            "key": rkey,
            "name": maps_meta[rkey]["name"],
            "view": maps_meta[rkey].get("view") or [0, 0, ref["mapWidth"], ref["mapHeight"]],
            "summary": {
                "totalSpots": len(spots),
                "tierCounts": tier_counts,
                "typeCounts": type_counts,
                "barterLackCount": sum(1 for s in spots if s.get("hasBarterLack") and s["type"] != "商会"),
                "stationCount": len(stations),
            },
            "stations": [
                {
                    "name": s["n"],
                    "x": round(float(s["x"]), 1),
                    "y": round(float(s["y"]), 1),
                    "feMapUrl": _resolve_fetop_url(rkey, str(s.get("id") or ""), str(s.get("n") or ""))[1],
                }
                for s in stations
            ],
            "hubs": [
                {
                    "name": h["n"],
                    "x": round(float(h["x"]), 1),
                    "y": round(float(h["y"]), 1),
                    "feMapUrl": _resolve_fetop_url(rkey, str(h.get("id") or ""), str(h.get("n") or ""))[1],
                }
                for h in hubs
            ],
            "spots": spots,
        }

    default_sum = routes_out[default_route]["summary"] if default_route in routes_out else {}

    from .chapter_builder import build_chapter_plan
    from .quests_builder import build_sidequests_data

    chapter_plan = build_chapter_plan(
        ref=ref,
        barter_summary=barter_summary,
        current_renown=current_renown,
        shot_key=shot_key,
    )

    # 5) 构造全量结构化地点索引 placeIndex（供全站描述文本自动注入本地缩略图 + 本地定位 + fireemblem.top/maps 外链）
    def_rkey = default_route
    def_ch_jp = fetop_ch_by_route.get(def_rkey, "ディートリヒ")
    def_pins = [p for p in all_pins if p.get("r") == def_rkey]
    def_stations = [p for p in def_pins if p.get("t") == "驿站"]
    def_hubs = [p for p in def_pins if p.get("t") == "据点"]
    def_cap = next((p for p in def_hubs if "帝都" in p.get("n", "")), None)
    def_cx = float(def_cap["x"]) if def_cap else ref.get("mapWidth", 3328) / 2
    def_cy = float(def_cap["y"]) if def_cap else ref.get("mapHeight", 2560) / 2

    # 拟合 fetop -> local(3328x2560) 仿射换算（中位误差 <3px），供救世篇独有/额外点位精准定位
    aff_pairs: list[tuple[float, float, float, float]] = []
    for p in def_pins:
        fp = fetop_by_ch_pin.get((def_ch_jp, str(p.get("id") or "")))
        if fp and fp.get("x") and fp.get("y"):
            aff_pairs.append((float(fp["x"]), float(fp["y"]), float(p["x"]), float(p["y"])))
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

    place_map: dict[str, dict[str, Any]] = {}
    def_spots_by_place: dict[str, str] = {}
    for sp in (routes_out.get(def_rkey) or {}).get("spots") or []:
        sid = str(sp.get("id") or "")
        nm = str(sp.get("name") or "").strip()
        pl_nm = str(sp.get("placeName") or "").strip()
        if nm and nm not in def_spots_by_place:
            def_spots_by_place[nm] = sid
        if pl_nm and pl_nm not in def_spots_by_place:
            def_spots_by_place[pl_nm] = sid

    # 5.1) 先写入默认路线全部 283 个 ref pins（据点/小据点/迷宫/驿站/神殿/28关卡/采集点全覆盖）
    for p in def_pins:
        nm = str(p.get("n") or "").strip()
        if not nm:
            continue
        px, py = round(float(p.get("x") or 0), 1), round(float(p.get("y") or 0), 1)
        pid = str(p.get("id") or "").strip()
        fk, furl = _resolve_fetop_url(def_rkey, pid, nm)
        st_info = _nearest_station(px, py, def_stations)
        rec = {
            "name": nm,
            "kind": str(p.get("t") or ""),
            "x": px,
            "y": py,
            "region": _compass_region(px, py, def_cx, def_cy),
            "nearestStation": st_info["name"] if st_info else "",
            "feKey": fk,
            "feMapUrl": furl,
            "chapterNodeId": "",
            "exploreSpotId": def_spots_by_place.get(nm, ""),
        }
        place_map.setdefault(nm, rec)

    # 5.2) 合并章节规划节点（关联 chapterNodeId 并补充 碧晶洞穴 / 禊祭坛 等节点坐标与链接）
    for nd in (chapter_plan or {}).get("mapNodes") or []:
        nm = str(nd.get("name") or "").strip()
        if not nm:
            continue
        if nm in place_map:
            place_map[nm]["chapterNodeId"] = nd["id"]
            if nd.get("feMapUrl"):
                place_map[nm]["feMapUrl"] = nd["feMapUrl"]
        else:
            place_map[nm] = {
                "name": nm,
                "kind": str(nd.get("kind") or "关键点"),
                "x": round(float(nd.get("x") or def_cx), 1),
                "y": round(float(nd.get("y") or def_cy), 1),
                "region": str(nd.get("region") or ""),
                "nearestStation": str(nd.get("nearestStation") or ""),
                "feKey": str(nd.get("feKey") or ""),
                "feMapUrl": str(nd.get("feMapUrl") or ""),
                "chapterNodeId": nd["id"],
                "exploreSpotId": def_spots_by_place.get(nm, ""),
            }

    # 5.3) 补充 fetop 独有关键地标（帕恩朵拉鱼巢 / 希帕提娅 / 麦哲伦 / 托勒密 / 观日岭等若 ref 缺席）
    extra_fetop_names = [
        "帕恩朵拉鱼巢", "希帕提娅", "麦哲伦", "托勒密", "碧晶洞穴", "禊祭坛",
        "塔尔伯斯南道", "塔尔伯斯北道", "欧加斯山道", "索鲁特南关", "索鲁特北关",
        "雷里亚关", "姆斯特桥关", "里贝鲁塔斯关",
    ]
    for enm in extra_fetop_names:
        if enm in place_map:
            continue
        # 若只是拼写别名（如 塔尔伯斯南道 <-> 塔尔博斯南道），直接复用精确 ref 坐标
        alias_hit = None
        for cand in _norm_place_spell(enm):
            if cand in place_map:
                alias_hit = place_map[cand]
                break
        if alias_hit:
            place_map[enm] = {**alias_hit, "name": enm}
            continue
        # 否则从 fetop（迪线或救世篇）换算本地精确坐标
        fp = None
        src_ch = def_ch_jp
        for (cid, _tail), p_obj in fetop_by_ch_pin.items():
            if cid == def_ch_jp and str(p_obj.get("n") or "").strip() == enm:
                fp = p_obj
                src_ch = def_ch_jp
                break
        if not fp and enm in fetop_salv_pin:
            fp = fetop_salv_pin[enm]
            src_ch = "救世編"
        if fp and fp.get("x") and fp.get("y"):
            lx = round(ax * float(fp["x"]) + bx, 1)
            ly = round(ay * float(fp["y"]) + by, 1)
            fk = str(fp.get("k") or "")
            fame_part = f"&fame={current_renown}" if isinstance(current_renown, int) and 1 <= current_renown <= 12 else ""
            furl = f"https://fireemblem.top/maps?chapter={quote(src_ch, safe='')}{fame_part}&focus={quote(fk, safe='')}" if fk else ""
            st_info = _nearest_station(lx, ly, def_stations)
            place_map[enm] = {
                "name": enm,
                "kind": "地标",
                "x": lx,
                "y": ly,
                "region": _compass_region(lx, ly, def_cx, def_cy),
                "nearestStation": st_info["name"] if st_info else "",
                "feKey": fk,
                "feMapUrl": furl,
                "chapterNodeId": "",
                "exploreSpotId": def_spots_by_place.get(enm, ""),
            }

    place_index = sorted(place_map.values(), key=lambda r: r["name"])

    sidequests_data = build_sidequests_data(
        routes_out=routes_out,
        current_renown=current_renown,
        shot_key=shot_key,
        place_index=place_index,
    )

    # 用全量 place_index 为每阶段专属地图航点补齐坐标与精确 fireemblem.top/maps 深链（兼容别名如 塔尔伯斯南道）
    if chapter_plan and isinstance(chapter_plan.get("trips"), list):
        _raw_ch_cfg = _load_json(ROOT / "config" / "chapter_plan.json")
        _raw_trips_by_id = {
            t["id"]: t
            for ch_i in (_raw_ch_cfg.get("chapters") or [])
            for t in (ch_i.get("trips") or [])
        }
        _pi_by_name = {p["name"]: p for p in place_index if p.get("name")}
        _nodes_by_id = {n["id"]: n for n in (chapter_plan.get("mapNodes") or [])}
        for _tr in chapter_plan["trips"]:
            _raw_sr = (_raw_trips_by_id.get(_tr["id"]) or {}).get("stageRoute") or {}
            _raw_wps = _raw_sr.get("waypoints") or []
            _sr = _tr.get("stageRoute") or {}
            _cur_wps = _sr.get("waypoints") or []
            if len(_cur_wps) < len(_raw_wps):
                _rebuilt_wps: list[dict[str, Any]] = []
                _wp_by_nm: dict[str, dict[str, Any]] = {}
                for _i, _rwp in enumerate(_raw_wps, start=1):
                    _nm = str(_rwp.get("name") or "").strip()
                    _nid = str(_rwp.get("nodeId") or "").strip()
                    _nd = _nodes_by_id.get(_nid) if _nid else None
                    _hit = _pi_by_name.get(_nm)
                    if _nd is not None:
                        _x, _y = _nd["x"], _nd["y"]
                        _furl = (_hit or {}).get("feMapUrl") or _nd.get("feMapUrl", "")
                    elif _hit is not None:
                        _x, _y = _hit["x"], _hit["y"]
                        _furl = _hit.get("feMapUrl", "")
                        _nid = _nid or _hit.get("chapterNodeId", "")
                    else:
                        continue
                    _wobj = {
                        "seq": _i,
                        "name": _nm,
                        "tag": str(_rwp.get("tag") or ""),
                        "nodeId": _nid,
                        "step": _nd["step"] if _nd else None,
                        "primary": bool(_rwp.get("primary", False)),
                        "x": _x,
                        "y": _y,
                        "feMapUrl": _furl,
                    }
                    _rebuilt_wps.append(_wobj)
                    _wp_by_nm[_nm] = _wobj
                _rebuilt_segs: list[dict[str, Any]] = []
                for _rseg in _raw_sr.get("segments") or []:
                    _wf = _wp_by_nm.get(str(_rseg.get("from") or "").strip())
                    _wt = _wp_by_nm.get(str(_rseg.get("to") or "").strip())
                    if not _wf or not _wt:
                        continue
                    _rebuilt_segs.append({
                        "from": _wf["name"],
                        "to": _wt["name"],
                        "x1": _wf["x"],
                        "y1": _wf["y"],
                        "x2": _wt["x"],
                        "y2": _wt["y"],
                        "travelMode": _rseg.get("travelMode", "walk"),
                        "label": str(_rseg.get("label") or ""),
                        "color": _tr.get("color", "#0284c7"),
                    })
                _tr["stageRoute"] = {"waypoints": _rebuilt_wps, "segments": _rebuilt_segs}
            else:
                for _wp in _cur_wps:
                    _hit = _pi_by_name.get(_wp.get("name", ""))
                    if _hit and _hit.get("feMapUrl"):
                        _wp["feMapUrl"] = _hit["feMapUrl"]

    archive_guide: list[dict[str, Any]] = []
    for raw_ag in cfg.get("archiveGuide") or []:
        ag = dict(raw_ag)
        b_place = str(ag.get("barterPlace") or "")
        d_place = str(ag.get("dungeonPlace") or "")
        ag_mats = [canon(m) for m in (ag.get("materials") or [])]
        enriched_routes: dict[str, Any] = {}
        for rkey in route_order:
            r_meta = dict((ag.get("routes") or {}).get(rkey) or {})
            r_pins = route_pin_by_place.get(rkey, {})
            r_meta["barterPinId"] = r_pins.get(b_place, "") if b_place else ""
            r_meta["dungeonPinId"] = r_pins.get(d_place, "") if d_place else ""
            r_meta["matSpotCounts"] = {
                m: len((route_spots_by_mat.get(rkey) or {}).get(m, []))
                for m in ag_mats
            }
            enriched_routes[rkey] = r_meta
        ag["routes"] = enriched_routes
        archive_guide.append(ag)

    # 构建确定性探索/章节/支线/材料快照指纹，供前端检测线上数据推进并自动清空旧本地标记状态
    _ch_done_ids: list[str] = []
    if isinstance(chapter_plan, dict):
        for _nd in chapter_plan.get("mapNodes") or []:
            if _nd.get("defaultDone") and _nd.get("id"):
                _ch_done_ids.append(f"node:{_nd['id']}")
        for _cy in chapter_plan.get("weeklyCycles") or []:
            if _cy.get("defaultDone") and _cy.get("id"):
                _ch_done_ids.append(f"week:{_cy['id']}")
        for _cm in chapter_plan.get("calendarMarks") or []:
            if _cm.get("defaultDone") and _cm.get("id"):
                _ch_done_ids.append(f"cal:{_cm['id']}")
        for _pr in chapter_plan.get("paralogues") or []:
            if _pr.get("defaultDone") and _pr.get("id"):
                _ch_done_ids.append(f"para:{_pr['id']}")
        for _qu in chapter_plan.get("quests") or []:
            if _qu.get("defaultDone") and _qu.get("id"):
                _ch_done_ids.append(f"quest:{_qu['id']}")
    _sq_done_ids = sorted(
        str(q.get("id"))
        for q in (sidequests_data.get("quests") or [])
        if q.get("id") and (q.get("done") or q.get("alreadyRecruited"))
    )
    _snap_date = str((cfg.get("barterPlan") or {}).get("snapshotDate") or "").strip()
    _snap_payload = {
        "shotKey": shot_key,
        "snapshotDate": _snap_date,
        "dateRange": str((chapter_plan or {}).get("dateRange") or ""),
        "chapterDone": sorted(_ch_done_ids),
        "sidequestsDone": _sq_done_ids,
    }
    _snap_digest = hashlib.sha256(
        json.dumps(_snap_payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()[:10]
    explore_snapshot_key = f"{_snap_date or shot_key or 'exp'}:{_snap_digest}"

    return {
        "module": "explore",
        "schemaVersion": cfg.get("schemaVersion", 2),
        "shotKey": shot_key,
        "exploreSnapshotKey": explore_snapshot_key,
        "defaultRoute": default_route,
        "currentRenown": current_renown,
        "materialJpNames": cfg.get("materialJpNames") or {},
        "routeOrder": [r for r in route_order if r in routes_out],
        "mapImage": "./assets/world_map.jpg",
        "mapWidth": ref.get("mapWidth", 3328),
        "mapHeight": ref.get("mapHeight", 2560),
        "defaultViewBox": cfg.get("defaultViewBox", [210, 230, 2900, 2100]),
        "tiers": cfg["tiers"],
        "pinTypes": cfg["pinTypes"],
        "arrows": ref.get("arrows") or [],
        "externalMaps": cfg.get("externalMaps") or [],
        "notes": cfg.get("notes") or [],
        "placeIndex": place_index,
        "barterSummary": barter_summary,
        "archiveGuide": archive_guide,
        "chapterPlan": chapter_plan,
        "sidequests": sidequests_data,
        "routes": routes_out,
        "summary": {
            "routeCount": len(routes_out),
            "defaultRoute": default_route,
            **default_sum,
        },
    }
