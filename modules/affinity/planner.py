"""友好度培养 · 纯业务算法（无全局状态、无函数属性副作用、无 HTML 耦合）。

规则摘要：
- 闪光：最爱(3)→2、喜欢(2)→1、普通(1)→0；三人 1+1+1 或 2+2+0 = perfect。
- 讨厌(0)、好感已满(maxed)、不在场(absent)、已入队非领主均不上桌。
- 按有用支援对 (领主, 目标) 计分；每个座位必须参与至少一对有用支援（无凑数）。
- 排序：perfect 优先 → 分数高 → 闪光总和高 → 表顺序靠前；每个 goal 至少保留一桌。
"""
from __future__ import annotations

import itertools
import json
import re
from pathlib import Path
from typing import Any

SPK = ["讨厌", "普通", "喜欢", "最爱"]


def load_people(tab_path: str | Path, cfg: dict[str, Any]) -> tuple[list[str], list[dict[str, Any]]]:
    """解析 diet_tab.json 与配置里的领主喜好，返回 (菜品名列表, 角色列表)。"""
    with open(tab_path, encoding="utf-8") as f:
        rows = json.load(f)
    dishes = [h.split(" - ")[1] for h in rows[0][13:25]]
    people: list[dict[str, Any]] = []
    seen: set[str] = set()
    cur_lord = cfg.get("current_lord", "迪托利希")
    for r in rows[1:]:
        if len(r) < 25 or not r[8] or r[8] in seen:
            continue
        seen.add(r[8])
        text = (r[1] or "") + " " + (r[2] or "")
        rep = {m.group(1): int(m.group(2)) for m in re.finditer(r"(\S+?)（名声(\d+)", text)}
        sup = {m.group(1): int(m.group(2)) for m in re.finditer(r"(\S+?)（名声\d+/支援(\d+)", text)}
        col_rep = _parse_int(r[6])
        col_sup = _parse_int(r[7])
        if cur_lord and col_rep is not None and cur_lord not in rep:
            rep[cur_lord] = col_rep
        if cur_lord and col_sup is not None and cur_lord not in sup:
            sup[cur_lord] = col_sup
        people.append({
            "name": r[8],
            "pref": [int(x) for x in r[13:25]],
            "rep": rep,
            "sup": sup,
            "tier": r[0] or "",
        })
    for n, p in cfg.get("lord_prefs", {}).items():
        if n not in seen:
            people.append({"name": n, "pref": list(p), "rep": {}, "sup": {}, "lord": True})
    return dishes, people


def sparkle(prefs: list[int]) -> list[int]:
    """好感编码(1~3)转闪光值(0~2)。"""
    return [x - 1 for x in prefs]


def is_perfect(prefs: list[int]) -> bool:
    """判断三人对某道菜的好感(0~3)能否达成 perfect（1+1+1 或 2+2+0，且无人讨厌）。"""
    if not prefs or min(prefs) == 0:
        return False
    sp = sorted(sparkle(prefs))
    return sp[0] >= 1 or sp == [0, 2, 2]


def compute_pair_weights(
    people: list[dict[str, Any]],
    cfg: dict[str, Any],
) -> tuple[dict[tuple[str, str], int], dict[tuple[str, str], int | None]]:
    """纯函数计算 {(领主, 目标): 分数} 及 {(领主, 目标): 所需支援等级}。"""
    rec = set(cfg.get("recruited", []))
    names = {p["name"] for p in people}
    done = {tuple(x) for x in cfg.get("pairs_done", [])}
    weights: dict[tuple[str, str], int] = {}
    need: dict[tuple[str, str], int | None] = {}
    for g in cfg.get("goals", []):
        if g["lord"] not in names:
            continue
        skip = set(g.get("skip", []))
        for p in people:
            n = p["name"]
            r = p["rep"].get(g["route"])
            if r is None or n in rec or n in skip or n == g["lord"]:
                continue
            if (g["lord"], n) in done:
                continue
            if p["sup"].get(g["route"], 99) < g.get("min_support", 0):
                continue
            if "tiers" in g and not any(p.get("tier", "").startswith(t) for t in g["tiers"]):
                continue
            if "renown_weight" in g:
                s = g["renown_weight"].get(str(r), 0) or g.get("support_weight", {}).get(
                    str(p["sup"].get(g["route"])), 0
                )
            else:
                s = g.get("weight", 1) if r <= g.get("max_renown", 99) else 0
            if s:
                key = (g["lord"], n)
                weights[key] = weights.get(key, 0) + s
                need[key] = p["sup"].get(g["route"])
    return weights, need


def table_score(names: list[str], weights: dict[tuple[str, str], int]) -> int:
    return sum(weights.get((a, b), 0) + weights.get((b, a), 0) for a, b in itertools.combinations(names, 2))


def plan_meals_from_people(
    dishes: list[str],
    people: list[dict[str, Any]],
    cfg: dict[str, Any],
) -> dict[str, Any]:
    """纯函数：根据给定的菜品列表、角色喜好/招募表与配置，生成 12 道菜的三人同桌方案和目标支援权重清单。"""
    out_of = set(cfg.get("maxed", [])) | set(cfg.get("absent", []))
    cand = [p for p in people if p["name"] not in out_of]
    order = {p["name"]: i for i, p in enumerate(cand)}
    pref = {p["name"]: p["pref"] for p in cand}
    weights, need = compute_pair_weights(cand, cfg)
    rec = set(cfg.get("recruited", []))
    lord = cfg.get("current_lord")
    need_lord = bool(cfg.get("unscouted_need_current_lord", False) and lord)
    useful = {n for pr in weights for n in pr}
    lord_rank = {lord: 0, **{g["lord"]: 1 for g in cfg.get("goals", []) if g["lord"] != lord}}
    k = cfg.get("options_per_dish", 3)

    res = []
    for i, d in enumerate(dishes):
        allowed = useful | ({lord} if need_lord else set())
        pool = [p for p in cand if p["pref"][i] > 0 and p["name"] in allowed]
        tables = []
        for t in itertools.combinations(pool, 3):
            ns = sorted((p["name"] for p in t), key=lambda n: (lord_rank.get(n, 9), order[n]))
            s = table_score(ns, weights)
            if s <= 0:
                continue
            if need_lord and lord not in ns and any(n not in rec for n in ns):
                continue
            v = [pref[n][i] for n in ns]
            pairs = [[a, b] for a, b in weights if a in ns and b in ns]
            filler = [n for n in ns if not any(n in x for x in pairs)]
            if filler:
                continue
            pf = is_perfect(v)
            tables.append({
                "who": ns,
                "pref": v,
                "sparkle": sparkle(v),
                "perfect": pf,
                "score": s,
                "pairs": pairs,
                "filler": filler,
                "_k": (not pf, -s, -sum(v), sorted(order[n] for n in ns)),
            })
        tables.sort(key=lambda x: x["_k"])
        pick = tables[:k]
        any_pf = bool(tables) and tables[0]["perfect"]
        for g in cfg.get("goals", []):
            hit = [t for t in tables if any(a == g["lord"] for a, _ in t["pairs"]) and (t["perfect"] or not any_pf)]
            if hit and not any(t in pick for t in hit):
                pick.append(hit[0])
        if any_pf:
            pick = [t for t in pick if t["perfect"]]
        for t in tables:
            t.pop("_k", None)
        res.append({"dish": d, "perfect": any_pf, "options": pick})

    snap_levels = (cfg.get("support_snapshot") or {}).get("levels") or {}
    weight_rows = [
        {
            "lord": a,
            "target": b,
            "score": s,
            "support": need.get((a, b)),
            "currentSupport": (snap_levels.get(a) or {}).get(b),
        }
        for (a, b), s in sorted(weights.items(), key=lambda x: (-x[1], order[x[0][1]]))
    ]
    return {"dishes": res, "weights": weight_rows}


def plan_meals(cfg: dict[str, Any], tab_path: str | Path) -> dict[str, Any]:
    """生成 12 道菜的三人同桌方案和目标支援权重清单。"""
    dishes, people = load_people(tab_path, cfg)
    return plan_meals_from_people(dishes, people, cfg)


def fmt_table(t: dict[str, Any]) -> str:
    sp = "+".join(str(x) for x in t["sparkle"])
    fl = f"，{'、'.join(t['filler'])}凑数" if t.get("filler") else ""
    return f"{' + '.join(t['who'])}（{sp}，{'perfect' if t['perfect'] else '非 perfect'}，分 {t['score']}{fl}）"


def _parse_int(val: Any) -> int | None:
    s = str(val or "").strip()
    if not s:
        return None
    if s.endswith(".0") and s[:-2].isdigit():
        return int(s[:-2])
    return int(s) if s.isdigit() else None


def build_roster(
    tab_path: str | Path,
    cfg: dict[str, Any],
    current_renown: int | None = None,
) -> dict[str, Any]:
    """构建友好度培养页的主角（领主）卡片与全部待挖角角色名册（含声望/友好度要求及迪线满足标记）。"""
    with open(tab_path, encoding="utf-8") as f:
        rows = json.load(f)
    dishes = [h.split(" - ")[1] for h in rows[0][13:25]]

    recruited = set(cfg.get("recruited", []))
    maxed = set(cfg.get("maxed", []))
    absent = set(cfg.get("absent", []))
    pairs_done_list = [tuple(x) for x in cfg.get("pairs_done", [])]
    pairs_done = set(pairs_done_list)
    current_lord = cfg.get("current_lord", "迪托利希")
    snap_levels = (cfg.get("support_snapshot") or {}).get("levels") or {}
    cur_lord_snap = snap_levels.get(current_lord) or {}

    _, people = load_people(tab_path, cfg)
    weights, _ = compute_pair_weights(people, cfg)

    # 1) 四大主角（领主）信息
    lord_names = [current_lord] + [n for n in cfg.get("lord_prefs", {}) if n != current_lord]
    people_by_name = {p["name"]: p for p in people}
    lords = []
    for ln in lord_names:
        p = people_by_name.get(ln)
        prefs = p["pref"] if p else []
        favs = [d for d, v in zip(dishes, prefs) if v == 3]
        likes = [d for d, v in zip(dishes, prefs) if v == 2]
        hates = [d for d, v in zip(dishes, prefs) if v == 0]
        active_targets = [b for (a, b) in weights if a == ln and b not in maxed and b not in absent]
        done_targets = [b for (a, b) in pairs_done_list if a == ln]
        if ln == current_lord:
            for m in cfg.get("maxed", []):
                if m not in done_targets and m not in recruited:
                    done_targets.append(f"{m}（满好感）")
        lords.append({
            "name": ln,
            "isCurrent": ln == current_lord,
            "favoriteDishes": favs,
            "likedDishes": likes,
            "hatedDishes": hates,
            "activeTargets": active_targets,
            "doneTargets": done_targets,
        })

    cur_lord_skip = {
        n
        for g in cfg.get("goals", [])
        if g.get("lord") == current_lord
        for n in g.get("skip", [])
    }

    # 2) 待挖角与已招角色名册（基于 Recruit - Diet 表格）
    roster: list[dict[str, Any]] = []
    seen: set[str] = set()
    for r in rows[1:]:
        if len(r) < 9 or not r[8] or r[8] in seen:
            continue
        name = r[8].strip()
        seen.add(name)
        diet_tier = (r[0] or "").strip()
        easiest = (r[1] or "").strip()
        second = (r[2] or "").strip()
        method = (r[4] or "").strip()
        chapter = (r[5] or "").strip()
        diet_renown = _parse_int(r[6])
        diet_support = _parse_int(r[7])
        jp_name = (r[9] if len(r) > 9 else "").strip()
        condition = (r[10] if len(r) > 10 else "").strip()
        difficulty = (r[11] if len(r) > 11 else "").strip()
        note = (r[12] if len(r) > 12 else "").strip()
        prefs = [int(x) for x in r[13:25]] if len(r) >= 25 and all(str(x).isdigit() for x in r[13:25]) else []
        favs = [d for d, v in zip(dishes, prefs) if v == 3]

        is_recruited = name in recruited
        is_maxed = name in maxed
        is_absent = name in absent
        is_diet_pair_done = (current_lord, name) in pairs_done
        is_sheet_met = diet_tier == "满足"
        is_story = method == "剧情加入"
        is_part2 = diet_tier == "第二部" or method == "第二部"
        is_skipped = name in cur_lord_skip
        is_important = diet_tier in ("必招", "满足", "可选") and not is_skipped

        if is_recruited:
            diet_affinity_met = True
            diet_affinity_reason = "已入队"
            status_key = "recruited"
        elif is_maxed:
            diet_affinity_met = True
            diet_affinity_reason = "好感已满（已满足）"
            status_key = "met"
        elif is_diet_pair_done:
            diet_affinity_met = True
            diet_affinity_reason = "迪线支援已达标"
            status_key = "met"
        elif is_sheet_met:
            diet_affinity_met = True
            diet_affinity_reason = "表格标记已满足"
            status_key = "met"
        elif is_part2:
            diet_affinity_met = False
            diet_affinity_reason = "第二部事件加入"
            status_key = "part2"
        elif is_story:
            diet_affinity_met = True
            diet_affinity_reason = "剧情自动加入"
            status_key = "recruited"
        elif is_skipped:
            diet_affinity_met = False
            diet_affinity_reason = "迪线已跳过（改别线/单线）"
            status_key = "other_route"
        elif diet_support == 1:
            diet_affinity_met = False
            diet_affinity_reason = "支援 1（无需吃饭）"
            status_key = "todo" if is_important else "other_route"
        else:
            diet_affinity_met = False
            diet_affinity_reason = "待刷迪线支援" if is_important else "别线更易（迪线未刷）"
            status_key = "todo" if is_important else "other_route"

        renown_met = (
            True
            if (is_recruited or is_story or diet_renown is None)
            else (None if current_renown is None else current_renown >= diet_renown)
        )

        # 检查是否同时是其他领主（如蕾达）的刷支援对象
        other_lords = []
        for g in cfg.get("goals", []):
            gl = g["lord"]
            if gl == current_lord:
                continue
            if (gl, name) in pairs_done:
                other_lords.append({"lord": gl, "met": True, "label": f"{gl}线支援已达标"})
            elif (gl, name) in weights:
                other_lords.append({"lord": gl, "met": False, "label": f"{gl}线待刷（分{weights[(gl, name)]}）"})

        roster.append({
            "name": name,
            "jpName": jp_name,
            "isLord": name in lord_names,
            "dietTier": diet_tier,
            "isImportant": is_important,
            "method": method,
            "chapter": chapter,
            "dietRenown": diet_renown,
            "dietSupport": diet_support,
            "currentSupport": cur_lord_snap.get(name),
            "renownMet": renown_met,
            "condition": condition,
            "difficulty": difficulty,
            "note": note,
            "easiestRoute": easiest,
            "secondRoute": second,
            "favoriteDishes": favs,
            "recruited": is_recruited,
            "maxed": is_maxed,
            "absent": is_absent,
            "dietAffinityMet": diet_affinity_met,
            "dietAffinityReason": diet_affinity_reason,
            "statusKey": status_key,
            "otherLords": other_lords,
        })

    return {"lords": lords, "roster": roster, "currentRenown": current_renown}


def build_all_lord_route_plans(
    tab_path: str | Path,
    cfg: dict[str, Any],
    four_routes_path: str | Path | None = None,
    current_renown: int | None = None,
) -> dict[str, dict[str, Any]]:
    """为四大主角（迪托利希 / 蕾达 / 凯伊 / 赛奥朵拉）分别生成独立的吃饭规划与待挖角名册。"""
    current_lord = cfg.get("current_lord", "迪托利希")
    lord_names = [current_lord] + [n for n in cfg.get("lord_prefs", {}) if n != current_lord]
    dishes, base_people = load_people(tab_path, cfg)
    people_by_name = {p["name"]: p for p in base_people}

    four_chars: dict[str, dict[str, Any]] = {}
    if four_routes_path and Path(four_routes_path).exists():
        with open(four_routes_path, encoding="utf-8") as f:
            four_chars = json.load(f).get("characters", {})

    # 1) 当前存档主线（默认迪托利希）复用完整定制进度
    cur_plan = plan_meals_from_people(dishes, base_people, cfg)
    cur_roster = build_roster(tab_path, cfg, current_renown=current_renown)["roster"]
    cur_lord_p = people_by_name.get(current_lord)
    cur_hated = [d for d, v in zip(dishes, cur_lord_p["pref"]) if v == 0] if cur_lord_p else []
    snap = cfg.get("support_snapshot") or {}
    snap_levels = snap.get("levels") or {}
    snap_meta = {"date": snap.get("date", ""), "source": snap.get("source", "")} if snap else None
    route_plans: dict[str, dict[str, Any]] = {
        current_lord: {
            "lord": current_lord,
            "isCurrentSave": True,
            "currentRenown": current_renown,
            "supportSnapshot": snap_meta,
            "dishes": cur_plan["dishes"],
            "weights": cur_plan["weights"],
            "roster": cur_roster,
            "goals": [g.get("why", "") for g in cfg.get("goals", [])],
            "pairsDone": cfg.get("pairs_done", []),
            "maxed": cfg.get("maxed", []),
            "absent": cfg.get("absent", []),
            "hatedDishes": cur_hated,
            "summary": {
                "totalDishes": len(cur_plan["dishes"]),
                "perfectCount": sum(1 for d in cur_plan["dishes"] if d.get("perfect")),
                "targetCount": len(cur_plan["weights"]),
            },
        }
    }

    # 2) 其他三条主角路线：基于四线招募表 + route_profiles 独立算 12 道菜 perfect 组合与全员名册
    profiles = cfg.get("route_profiles", {})
    all_pairs_done_list = [tuple(x) for x in cfg.get("pairs_done", [])]
    all_pairs_done = set(all_pairs_done_list)
    for ln in lord_names:
        if ln == current_lord:
            continue
        prof = profiles.get(ln) or {
            "renown_weight": {"3": 4, "4": 4, "5": 4, "6": 3, "7": 2, "8": 1},
            "min_support": 2,
            "why": f"{ln}线：名声 ≤5（易招）4 分、名声 6 3 分、名声 7 2 分、名声 8 1 分；仅含需支援 ≥2 且非剧情加入的角色",
        }
        story_auto = [
            name for name, routes in four_chars.items()
            if (routes.get(ln) or {}).get("auto")
        ]
        story_set = set(story_auto)
        lord_pairs_done = [[a, b] for (a, b) in all_pairs_done_list if a == ln]
        lord_snap = snap_levels.get(ln) or {}

        # 合并四线招募表的 rep / sup 到每个拥有料理喜好的角色，保持纯函数不修改 base_people
        merged_people: list[dict[str, Any]] = []
        for p in base_people:
            n = p["name"]
            rec_info = (four_chars.get(n) or {}).get(ln)
            rep = dict(p.get("rep", {}))
            sup = dict(p.get("sup", {}))
            if rec_info is not None:
                if rec_info.get("recruitable") and not rec_info.get("auto") and rec_info.get("renown") is not None:
                    rep[ln] = int(rec_info["renown"])
                    if rec_info.get("support") is not None:
                        sup[ln] = int(rec_info["support"])
                else:
                    rep.pop(ln, None)
                    sup.pop(ln, None)
            merged_people.append({**p, "rep": rep, "sup": sup})

        route_cfg = {
            "current_lord": ln,
            "unscouted_need_current_lord": False,
            "recruited": sorted(story_set),
            "maxed": [],
            "absent": [],
            "pairs_done": lord_pairs_done,
            "support_snapshot": snap,
            "options_per_dish": cfg.get("options_per_dish", 3),
            "goals": [
                {
                    "lord": ln,
                    "route": ln,
                    "renown_weight": prof.get("renown_weight", {"3": 4, "4": 4, "5": 4, "6": 3, "7": 2, "8": 1}),
                    "min_support": prof.get("min_support", 2),
                    "why": prof.get("why", ""),
                }
            ],
        }
        plan = plan_meals_from_people(dishes, merged_people, route_cfg)

        # 构建该主角路线的完整招募名册
        route_roster: list[dict[str, Any]] = []
        base_roster_by_name = {r["name"]: r for r in cur_roster}
        ordered_names = list(four_chars.keys()) + [n for n in base_roster_by_name if n not in four_chars]
        for n in ordered_names:
            rec_info = (four_chars.get(n) or {}).get(ln)
            if not rec_info or not rec_info.get("recruitable"):
                continue
            p_obj = people_by_name.get(n)
            base_r = base_roster_by_name.get(n) or {}
            prefs = p_obj["pref"] if p_obj else []
            favs = [d for d, v in zip(dishes, prefs) if v == 3]
            is_auto = bool(rec_info.get("auto"))
            rep_v = rec_info.get("renown")
            sup_v = rec_info.get("support")
            diff = rec_info.get("difficulty") or ""
            cond = rec_info.get("condition") or ""
            is_pair_done = (ln, n) in all_pairs_done
            has_pref = bool(prefs)
            is_important = is_auto or diff in ("易", "中")

            if is_auto:
                status_key = "recruited"
                reason = "剧情自动加入"
                tier_label = "自动加入"
                aff_met = True
            elif is_pair_done:
                status_key = "met"
                reason = f"{ln}线支援已达标"
                tier_label = diff or "已达标"
                aff_met = True
            elif sup_v == 1:
                status_key = "todo" if is_important else "other_route"
                reason = "支援 1（无需吃饭）"
                tier_label = diff or "易"
                aff_met = False
            elif not has_pref:
                status_key = "todo" if is_important else "other_route"
                reason = f"待刷{ln}线支援（料理喜好待补录）"
                tier_label = diff or "可选"
                aff_met = False
            else:
                status_key = "todo" if is_important else "other_route"
                reason = f"待刷{ln}线支援" if is_important else f"高难度（名声 {rep_v}）"
                tier_label = diff or "可选"
                aff_met = False

            route_roster.append({
                "name": n,
                "jpName": "",
                "isLord": n in lord_names,
                "dietTier": tier_label,
                "isImportant": is_important,
                "method": "剧情加入" if is_auto else "挖角",
                "chapter": "",
                "dietRenown": rep_v,
                "dietSupport": sup_v,
                "currentSupport": lord_snap.get(n),
                "renownMet": True if is_auto else None,
                "condition": cond,
                "difficulty": diff,
                "note": "" if has_pref else "料理喜好待补录",
                "easiestRoute": base_r.get("easiestRoute", ""),
                "secondRoute": base_r.get("secondRoute", ""),
                "favoriteDishes": favs,
                "recruited": is_auto,
                "maxed": False,
                "absent": False,
                "dietAffinityMet": aff_met,
                "dietAffinityReason": reason,
                "statusKey": status_key,
                "otherLords": [],
            })

        # 按 剧情加入 → 易/中低名声 → 难/极难 排序
        diff_rank = {"自动加入": 0, "易": 1, "中": 2, "难": 3, "极难": 4}
        route_roster.sort(key=lambda x: (diff_rank.get(x["difficulty"], 5), x["dietRenown"] or 99, x["dietSupport"] or 99, x["name"]))

        lord_p = people_by_name.get(ln)
        hated = [d for d, v in zip(dishes, lord_p["pref"]) if v == 0] if lord_p else []
        route_plans[ln] = {
            "lord": ln,
            "isCurrentSave": False,
            "currentRenown": None,
            "supportSnapshot": snap_meta if lord_snap else None,
            "dishes": plan["dishes"],
            "weights": plan["weights"],
            "roster": route_roster,
            "goals": [prof.get("why", "")],
            "pairsDone": lord_pairs_done,
            "maxed": [],
            "absent": [],
            "storyAuto": story_auto,
            "hatedDishes": hated,
            "summary": {
                "totalDishes": len(plan["dishes"]),
                "perfectCount": sum(1 for d in plan["dishes"] if d.get("perfect")),
                "targetCount": len(plan["weights"]),
            },
        }

    return route_plans
