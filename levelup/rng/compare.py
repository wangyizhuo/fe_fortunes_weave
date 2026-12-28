"""两条路线按乱数对齐比较（11-25 Yizhuo）。

两条路线用掉同样多的乱数，逐个乱数对齐（不按等级对齐），差别拆成三部分：
  1. 考试用掉的乱数：一条路线拿这个乱数考试、另一条拿它升级 → 这个乱数本来能涨的点
  2. 用不同职业升级的乱数：两条都升级、但职业不同（例如早拿到重装步兵）→ 每个乱数的加点差
  3. 保底：考进新职业时补到最低能力，补的点不同
合计 = 1 + 2 + 3 = 走完两条路线的能力差。
"""
from planner import STATS, _TIER, _TIER_RANK


def _raw_train_ranks(p, cls):
    ranks = getattr(p, "exam_train_ranks", None) or {}
    if cls in ranks:
        return int(ranks[cls])
    req = (getattr(p, "exam_req", None) or {}).get(cls)
    if req and len(req) >= 2:
        return int(req[1])
    return 0


def _walk(p, acts):
    """每个乱数：(动作, 职业, 当时等级, 加点, 当时已有职业列表, 步前裸属性, 步前力量)；考试/跳过的加点为 None。"""
    out, lv = [], p.level
    owned = list(p.owned)
    raw0 = getattr(p, "raw_stats", None)
    raw = list(raw0) if raw0 else None
    cs = getattr(p, "str_start", None)
    floors = getattr(p, "floors", None) or {}
    for k, (a, c) in enumerate(acts):
        raw_snap = tuple(raw) if raw is not None else None
        if a == "升级":
            g = tuple(p.result(k, lv, c)[1])
            out.append((a, c, lv, g, tuple(owned), raw_snap, cs))
            if raw is not None:
                raw = [x + y for x, y in zip(raw, g)]
            if cs is not None:
                cs += g[1]
            lv += 1
        else:
            out.append((a, c, lv, None, tuple(owned), raw_snap, cs))
            if c and c != "跳过" and c not in owned:
                owned.append(c)
                if raw is not None and c in floors:
                    f = floors[c]
                    for i in range(9):
                        if f[i] > raw[i]:
                            raw[i] = f[i]
    return out


def _floor_total(p, acts):
    t = [0] * 9
    for lifts in p.floor_lifts(acts).values():
        for i, x, v in lifts:
            t[i] += v - x
    return t


def _pw(p, g):
    return {"g": list(g), "pts": sum(g), "w": sum(w * x for w, x in zip(p.weights, g))}


def gtxt(g):
    return " ".join(f"{s}{v:+d}" for s, v in zip(STATS, g) if v) or "一样"


def seed_class_groups(p, step, lv, owned=None, cur_str=None):
    """计算单个乱数在全部可选职业下的完整可能排列（按成长分组，降序），及当前已有/全职业最佳。"""
    owned_list = list(owned if owned is not None else p.owned)
    owned_set = set(owned_list)
    owned_t = tuple(owned_list)
    pool = list(dict.fromkeys(list(p.owned) + list(getattr(p, "exam_options", ()) or ())))
    grouped = {}
    score_fn = p.score_at if hasattr(p, "score_at") else (lambda st, l, cl, cs=None, ow=None: p.result(st, l, cl))
    for cls in pool:
        s, g = score_fn(step, lv, cls, cur_str, owned_t)
        key = (tuple(g), int(s))
        if key not in grouped:
            grouped[key] = {"g": list(g), "stats": [STATS[i] for i, v in enumerate(g) if v],
                            "pts": sum(g), "w": int(s), "classes": []}
        grouped[key]["classes"].append(cls)
    for grp in grouped.values():
        grp["classes"].sort(
            key=lambda c: (
                0 if c in owned_set else 1,
                -_TIER_RANK.get(_TIER.get(c, ""), 0),
                _raw_train_ranks(p, c),
                c,
            )
        )
    groups = sorted(grouped.values(), key=lambda x: (-x["w"], -x["pts"], x["classes"][0]))

    def _pick_best(filter_owned):
        best = None
        for grp in groups:
            cands = [c for c in grp["classes"] if (c in owned_set)] if filter_owned else list(grp["classes"])
            if not cands:
                continue
            cand = {"cls": cands[0], "classes": cands, "pts": grp["pts"], "w": grp["w"],
                    "stats": grp["stats"], "g": grp["g"]}
            if best is None or (cand["w"], cand["pts"]) > (best["w"], best["pts"]):
                best = cand
        return best

    return {
        "step": step + 1,
        "lv": lv,
        "roll": round(p.exam_value(step), 2),
        "bestOwned": _pick_best(True),
        "bestAll": _pick_best(False),
        "groups": [
            {"pts": grp["pts"], "w": grp["w"], "stats": grp["stats"], "classes": grp["classes"]}
            for grp in groups
        ],
    }


def seed_diff(p, acts_a, acts_b):
    """路线 A 减路线 B。两条要用同样多的乱数（不够长的按没有这个乱数算）。"""
    wa, wb = _walk(p, acts_a), _walk(p, acts_b)
    n = max(len(wa), len(wb))
    end_a = p.level + sum(1 for a, _ in acts_a if a == "升级")
    end_b = p.level + sum(1 for a, _ in acts_b if a == "升级")
    exam_seeds, class_seeds = [], []
    tot_lv = [0] * 9
    for k in range(n):
        x = wa[k] if k < len(wa) else ("无", None, end_a, None, wa[-1][4] if wa else tuple(p.owned), wa[-1][5] if wa else None, wa[-1][6] if wa else None)
        y = wb[k] if k < len(wb) else ("无", None, end_b, None, wb[-1][4] if wb else tuple(p.owned), wb[-1][5] if wb else None, wb[-1][6] if wb else None)
        ga, gb = x[3] or (0,) * 9, y[3] or (0,) * 9
        d = [i - j for i, j in zip(ga, gb)]
        tot_lv = [a + b for a, b in zip(tot_lv, d)]
        if (x[3] is None) != (y[3] is None):
            non_lv = x[2] if x[3] is None else y[2]
            non_owned = x[4] if x[3] is None else y[4]
            non_raw = x[5] if x[3] is None else y[5]
            non_cs = x[6] if x[3] is None else y[6]
            sinfo = seed_class_groups(p, k, non_lv, non_owned, cur_str=non_cs)
            pf_raw = (
                p.promo_floor_vs_level(k, non_lv, non_raw, non_owned, cur_str=non_cs)
                if (non_raw is not None and hasattr(p, "promo_floor_vs_level"))
                else None
            )
            pf_compact = (
                {
                    "levelCls": pf_raw["levelCls"],
                    "levelPts": pf_raw["levelPts"],
                    "levelW": pf_raw["levelW"],
                    "hasHigher": pf_raw["hasHigher"],
                    "hasPassableHigher": pf_raw["hasPassableHigher"],
                    "candidates": [
                        {
                            "cls": c_["cls"],
                            "tier": c_["tier"],
                            "floorStats": c_["floorStats"],
                            "floorPts": c_["floorPts"],
                            "floorW": c_["floorW"],
                            "diffPts": c_["diffPts"],
                            "diffW": c_["diffW"],
                            "higherThanLevel": c_["higherThanLevel"],
                            "canPass": c_["canPass"],
                            "pct": c_["pct"],
                        }
                        for c_ in pf_raw["candidates"]
                    ],
                }
                if pf_raw is not None
                else None
            )
            exam_seeds.append({"step": k, "a": x[1] if x[3] is None else f"{x[1]}升级", "b": y[1] if y[3] is None else f"{y[1]}升级",
                               "lvA": x[2], "lvB": y[2], "roll": sinfo["roll"],
                               "lost": [STATS[i] for i, v in enumerate(gb if x[3] is None else ga) if v],
                               "seedInfo": sinfo, "promoFloorVsLevel": pf_compact, **_pw(p, d)})
        elif x[3] is not None and d != [0] * 9:
            class_seeds.append({"step": k, "a": x[1], "b": y[1], "lvA": x[2], "lvB": y[2],
                                "gA": [STATS[i] for i, v in enumerate(ga) if v], "gB": [STATS[i] for i, v in enumerate(gb) if v], **_pw(p, d)})
    fl = [a - b for a, b in zip(_floor_total(p, acts_a), _floor_total(p, acts_b))]
    tot = [a + b for a, b in zip(tot_lv, fl)]
    sum_g = lambda rows: [sum(r["g"][i] for r in rows) for i in range(9)]
    return {"seeds": n, "seedsA": len(wa), "seedsB": len(wb), "endA": end_a, "endB": end_b,
            "levelDiff": end_a - end_b,
            "examSeeds": exam_seeds, "examPart": _pw(p, sum_g(exam_seeds)),
            "classSeeds": class_seeds, "classPart": _pw(p, sum_g(class_seeds)),
            "floorPart": _pw(p, fl), "total": _pw(p, tot)}


def explain(d, label_a="A", label_b="B"):
    """拆成三部分的一段中文说明（页面和 data/*.md 用）。"""
    L = []
    e = d["examPart"]
    seeds = "；".join(f"第 {r['step'] + 1} 个乱数（判定值 {r['roll']}）{label_a if '升级' not in r['a'] else label_b}拿来考试，"
                      f"{label_b if '升级' not in r['a'] else label_a}拿来升级涨 {'、'.join(r['lost']) or '无'}"
                      for r in d["examSeeds"])
    L.append(f"① 考试用掉的乱数（{label_a}减{label_b}）：{seeds or '同一个'}　→ {gtxt(e['g'])}（{e['pts']:+d} 点，{e['w']:+d} 加权）")
    c = d["classPart"]
    rows = "；".join(f"第 {r['step'] + 1} 个乱数 {label_a}用{r['a']}（{'、'.join(r['gA'])}），{label_b}用{r['b']}（{'、'.join(r['gB'])}）"
                     for r in d["classSeeds"])
    L.append(f"② 用不同职业升级：{rows or '没有'}　→ {gtxt(c['g'])}（{c['pts']:+d} 点，{c['w']:+d} 加权）")
    f = d["floorPart"]
    L.append(f"③ 转职保底：{gtxt(f['g'])}（{f['pts']:+d} 点，{f['w']:+d} 加权）")
    t = d["total"]
    lv_diff = d.get("levelDiff", (d.get("endA") or 0) - (d.get("endB") or 0))
    lv_note = f"，等级差 {lv_diff:+d}（Lv{d.get('endA')} vs Lv{d.get('endB')}）" if lv_diff else ""
    L.append(f"合计（同样 {d['seeds']} 个乱数{lv_note}）：{gtxt(t['g'])}（{t['pts']:+d} 点，{t['w']:+d} 加权）")
    return L


def exam_seed_detail(d, label_a="路线A", label_b="路线B"):
    """按全局永久规则生成结构化等乱数对比说明：多升 N 级整体数值差 + 未升级乱数最佳职业 + 完整职业排列（不做级均拉平）。"""
    end_a, end_b = d.get("endA"), d.get("endB")
    lv_diff = (end_a - end_b) if (end_a is not None and end_b is not None) else 0
    tot = d.get("total") or {"g": [0] * 9, "pts": 0, "w": 0}
    headline = ""
    if lv_diff != 0:
        if lv_diff > 0:
            more_lbl, less_lbl = label_a, label_b
            more_end, less_end = end_a, end_b
            more_g, more_pts, more_w = tot["g"], tot["pts"], tot["w"]
        else:
            more_lbl, less_lbl = label_b, label_a
            more_end, less_end = end_b, end_a
            more_g, more_pts, more_w = [-x for x in tot["g"]], -tot["pts"], -tot["w"]
        headline = (
            f"同 {d['seeds']} 颗乱数：{more_lbl}多升 {abs(lv_diff)} 级（Lv{more_end} vs Lv{less_end}），"
            f"整体数值差（{more_lbl}减{less_lbl}）：{gtxt(more_g)}（{more_pts:+d} 点 / {more_w:+d} 加权分）"
        )
    items = []
    for r in d.get("examSeeds") or []:
        step_no = r["step"] + 1
        roll = r["roll"]
        lost = "、".join(r.get("lost") or []) or "无"
        a_is_exam = "升级" not in str(r["a"])
        sinfo = r.get("seedInfo") or {}
        bo = sinfo.get("bestOwned")
        ba = sinfo.get("bestAll")
        if a_is_exam:
            non_lbl, non_lv = label_a, r["lvA"]
            non_act = "已停止规划" if r["a"] is None else ("跳过" if r["a"] == "跳过" else f"考{r['a']}")
            up_lbl, up_lv, up_cls = label_b, r["lvB"], str(r["b"]).replace("升级", "")
        else:
            non_lbl, non_lv = label_b, r["lvB"]
            non_act = "已停止规划" if r["b"] is None else ("跳过" if r["b"] == "跳过" else f"考{r['b']}")
            up_lbl, up_lv, up_cls = label_a, r["lvA"], str(r["a"]).replace("升级", "")
        bo_cls = "/".join(bo["classes"][:3]) + (f"等{len(bo['classes'])}职" if len(bo["classes"]) > 3 else "") if bo else ""
        ba_cls = "/".join(ba["classes"][:3]) + (f"等{len(ba['classes'])}职" if len(ba["classes"]) > 3 else "") if ba else ""
        bo_txt = (
            f"{bo_cls}（{bo['pts']} 点 / {bo['w']} 加权分｜{'、'.join(bo['stats']) or '无'}）"
            if bo else "—"
        )
        ba_txt = (
            f"{ba_cls}（{ba['pts']} 点 / {ba['w']} 加权分｜{'、'.join(ba['stats']) or '无'}）"
            if ba else "—"
        )
        best_note = f"当前已有最佳 {bo_txt}" + (
            f"；全职业上限 {ba_txt}" if (ba and bo and (ba["w"], ba["pts"]) > (bo["w"], bo["pts"])) else ""
        )
        line = (
            f"第 {step_no} 颗乱数（{non_lbl} Lv{non_lv} 未升级·{non_act}，判定值 {roll}%；"
            f"{up_lbl}在 Lv{up_lv} 用{up_cls}升级涨 {lost}，{abs(r['pts'])} 点 / {abs(r['w'])} 加权分）｜{best_note}"
        )
        items.append({
            "step": step_no,
            "roll": roll,
            "nonLevelLabel": non_lbl,
            "nonLevelLv": non_lv,
            "nonLevelAction": non_act,
            "levelLabel": up_lbl,
            "levelLv": up_lv,
            "levelClass": up_cls,
            "levelStats": list(r.get("lost") or []),
            "levelPts": abs(r["pts"]),
            "levelW": abs(r["w"]),
            "bestOwned": bo,
            "bestAll": ba,
            "groups": sinfo.get("groups") or [],
            "promoFloorVsLevel": r.get("promoFloorVsLevel"),
            "line": line,
        })
    return {
        "seeds": d["seeds"],
        "endA": end_a,
        "endB": end_b,
        "levelDiff": lv_diff,
        "headline": headline,
        "items": items,
    }


def comparison_fields(p, acts_a, acts_b, label_a="路线A", label_b="路线B"):
    """所有路线比较结果的统一必备字段（AGENTS.md 铁律 7）：等级差 + 额外消耗乱数及其对应能力值与完整职业排列。"""
    sd = seed_diff(p, acts_a, acts_b)
    det = exam_seed_detail(sd, label_a, label_b)
    return {
        "seeds": det["seeds"],
        "endA": det["endA"],
        "endB": det["endB"],
        "levelDiff": det["levelDiff"],
        "extraSeeds": det["items"],
        "seedDiff": [it["line"] for it in det["items"]],
        "seedDiffDetail": {
            "seeds": det["seeds"],
            "endA": det["endA"],
            "endB": det["endB"],
            "levelDiff": det["levelDiff"],
            "headline": det["headline"],
        },
    }


def exam_seed_summary(d, label_a="路线A", label_b="路线B"):
    """仅提取两条路线「考试/跳过用掉的乱数」差异，便于页面直观说明消耗了哪一个乱数与最佳可升级职业。"""
    det = exam_seed_detail(d, label_a, label_b)
    return [it["line"] for it in det["items"]]



