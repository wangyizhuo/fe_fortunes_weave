"""到 Lv45 的最优路线（Yizhuo 11-08）：可以转上级职业，但每人只转一次。
和到 Lv35 的路线分开算；再算「按 35 级路线走到 35、之后再最优」，看 35 级前的选择对 45 级有没有影响。
输出 plan45.json。

假设：上级职业的技能要求（多数是 B）到 35 级时练够了，所以只按等级算成功率（Lv35 起 100%，34 级 50%，33 级 32%）。
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import contextlib, io
import run_plans as R
from planner import plan_all, STATS, exam_tiers, compute_adv_timing_bonus, exam_rate
with contextlib.redirect_stdout(io.StringIO()):
    from run_plans import MAX_EXAMS

HERE = os.path.dirname(os.path.abspath(__file__))
MAX45 = 6
ADV = R.ADV_CLASSES


RANKS = ["E", "E+", "D", "D+", "C", "C+", "B", "B+", "A", "A+", "S", "S+"]


adv_ok = R.adv_ok


def net(p, plan):
    """总分 − 手形金币扣分（P0 不扣金币）：比较不同转职次数的路线用。"""
    from planner import plan_gold, gold_cost
    return plan.total - gold_cost(plan_gold(p, plan), p.gold_per_pt)


def best_net(p, k):
    # 规则式规划不看转职次数上限（best_plan(i) 每个 i 结果一样），只算一次（11-26 提速：原来同一条路线算 7 遍）
    ks = [0] if getattr(p, "rule_based", False) else range(k + 1)
    plans = [p.best_plan(i) for i in ks]
    plans = [x for x in plans if x is not None and x.total > 0]
    return max(plans, key=lambda x: (net(p, x), -x.exams))


_is_part1_adv_name = R.is_part1_dietrich_adv
_dietrich_part1_avail = R.dietrich_part1_avail


def mk45(name):
    """单一数据源：直接复用 run_plans.make_planner(name, 45, include_part1_adv_pool=True)。"""
    return R.make_planner(name, 45, include_part1_adv_pool=True)


def steps_of(p, plan):
    from fe_growth import exam_roll
    out, lv = [], p.level
    for r in plan.rows:
        rl = round(exam_roll(r.seed) / 10000.0, 2)
        if r.action == "升级":
            out.append({
                "lv": lv, "cls": r.cls,
                "gains": [STATS[i] for i, g in enumerate(r.gains) if g],
                "score": r.score + r.bonus,
                "roll": rl,
            })
            lv += 1
        else:
            out.append({"lv": lv, "exam": r.cls, "roll": rl})
    return out


def summary(p, plan):
    add = [0] * 9
    for r in plan.rows:
        if r.action == "升级":
            add = [a + g for a, g in zip(add, r.gains)]
    return add


_ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
_SKILL_EFFECTS: dict[str, str] = {}
_sk_ref_path = os.path.join(_ROOT, "config", "community_skills_ref.json")
if os.path.exists(_sk_ref_path):
    with open(_sk_ref_path, encoding="utf-8") as _sf:
        _sk_raw = json.load(_sf).get("skills") or {}
        _SKILL_EFFECTS = {k: str((v or {}).get("effect") or "") for k, v in _sk_raw.items()}

_STAT_KEYS = ("hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha")
_LOW_ROLL_THRESHOLD = 20.0


def _unlock_tag(cls_obj: dict, rn: int | None) -> str:
    nm = cls_obj.get("name") or ""
    ul = str(cls_obj.get("unlock") or "").strip()
    if nm == "卫士":
        return "迪线名声6挑战已解锁 ✓（名声8转）"
    if not ul:
        return f"名声 Lv{rn} 常规开放" if rn else "无额外限制"
    if "战技强化" in ul:
        return "战技强化10次全线通用（第1部可开）"
    if "迪托利希篇" in ul:
        return "迪线名声Lv10挑战「必灭的奥科」（第1部可开）" if "LV10" in ul.upper() else "迪线挑战解锁"
    if nm == "舞者" or "舞者的继承人" in ul:
        return "蕾达篇Ch9 / 救世篇全员解锁（迪线首周目无）"
    if nm == "神鸵兵" or "卡司托尔" in ul:
        return "凯伊篇「卡司托尔指导」（迪线首周目无）"
    if nm == "驭龙兵":
        return "凯伊篇名声8 / 赛奥朵拉篇战备（迪线首周目无）"
    if nm == "游唱诗人" or "白发鬼" in ul:
        return "凯伊篇名声10「白发鬼指导」（迪线首周目无）"
    if nm == "铁甲骑兵":
        return "赛奥朵拉篇Ch8前战备强化（迪线首周目无）"
    if nm == "战象兵" or "救世篇" in ul:
        return "第3部救世篇第1区分解锁（第1部无）"
    return "他线解锁（迪线首周目无）"


def _class_groups_for_seed(name: str, sd: int, lv: int, classes: list[str], wt: list[int]) -> list[dict]:
    from fe_growth import level_up
    buckets: dict[tuple[int, ...], list[str]] = {}
    for c in classes:
        g = tuple(level_up(sd, R.data.growth(name, c, lv), 2).gains)
        buckets.setdefault(g, []).append(c)
    groups = []
    for g, clist in buckets.items():
        pts = sum(g)
        w = sum(g[i] * wt[i] for i in range(9))
        groups.append({
            "pts": pts,
            "w": w,
            "stats": [STATS[i] for i, v in enumerate(g) if v],
            "classes": clist,
        })
    groups.sort(key=lambda x: (-x["w"], -x["pts"], x["classes"][0]))
    return groups


def _build_future_adv(name: str, p35, plan35) -> dict | None:
    """面向 Lv32~45（R.ADV_EXAM_MIN_LEVEL 起）未来时期的全高级职业优化分析（不截断名声 Lv8+，Lv32~34 严格按真实公式门控通过率，严格同乱数对照，附实战面板与特技）。"""
    from fe_growth import exam_roll, level_up, next_seed

    adv_min_lv = int(getattr(R, "ADV_EXAM_MIN_LEVEL", 32))
    # 定位到 adv_min_lv（默认 Lv32）起点（沿用 plan35 到该等级的已有职业与裸能力；若当前已 >= adv_min_lv 则从当前起步）
    owned35 = list(dict.fromkeys(list(p35.owned)))
    bare35 = list(p35.stats)
    lv = p35.level
    sd = p35.seeds[0]
    for r in plan35.rows:
        if lv >= adv_min_lv:
            break
        if r.action == "升级":
            bare35 = [a + b for a, b in zip(bare35, r.gains)]
            lv += 1
        elif r.cls and r.cls != "跳过" and r.cls not in owned35:
            owned35.append(r.cls)
            fl = R.FLOORS.get(r.cls)
            if fl:
                bare35 = [max(a, b) for a, b in zip(bare35, fl)]
        sd = next_seed(sd)
    # 若 plan35 不足 adv_min_lv，补齐推进
    while lv < adv_min_lv:
        best_g = None
        for oc in owned35:
            g = list(level_up(sd, R.data.growth(name, oc, lv), 2).gains)
            sc = sum(g[i] * R.W[name][i] for i in range(9))
            if best_g is None or (sc, sum(g)) > best_g[:2]:
                best_g = (sc, sum(g), g)
        bare35 = [a + b for a, b in zip(bare35, best_g[2])]
        lv += 1
        sd = next_seed(sd)

    from_lv = lv
    to_lv = 45
    if from_lv >= to_lv:
        return None
    n_levels_target = to_lv - from_lv  # 通常 13 级 (32->45)
    S = n_levels_target + 1            # 严格同乱数窗口：14 颗种子（0考→Lv46，1考→Lv45）
    S_pair = n_levels_target + 2       # 双上级同乱数窗口：15 颗种子（2考→Lv45）

    from planner import compute_dynamic_str_weight
    lookahead_n = max(0, int(R.DYNAMIC_STR_WEIGHT_RULE.get("lookaheadLevels", 5)))
    seeds = []
    cur_sd = sd
    for _ in range(S_pair + lookahead_n):
        seeds.append(cur_sd)
        cur_sd = next_seed(cur_sd)

    wt = R.W[name]
    sex = R._SEX.get(name)
    cur_cls = R.shot(name).get("class") or owned35[0]
    cur_cls_obj = R._CLASSES.get(cur_cls) or {}
    cur_base = [(cur_cls_obj.get("baseStats") or {}).get(k, 0) for k in _STAT_KEYS]

    p2_allowed_adv = R.p2_allowed_adv_classes(name)
    p2_allowed_set = set(p2_allowed_adv) if p2_allowed_adv is not None else None
    adv_classes = [
        c for c in R._RAW_CLASSES
        if c.get("tier") == "上级"
        and (c.get("limit") != "女性" or sex == "女")
        and (p2_allowed_set is None or c.get("name") in p2_allowed_set)
    ]
    super_classes = [
        c for c in R._RAW_CLASSES
        if c.get("tier") == "最上级"
        and (c.get("limit") != "女性" or sex == "女")
        and (p2_allowed_set is None or c.get("name") in p2_allowed_set)
    ]
    all_adv_names = [c["name"] for c in adv_classes]
    all_pool_names = list(dict.fromkeys(owned35 + all_adv_names))

    # 预计算所有 (seed_idx, cls) 的升级结果，大幅提速
    eval_cache: dict[tuple[int, str], tuple[list[int], int, int]] = {}

    def eval_cls(si: int, cls_nm: str, lv_at: int = 35) -> tuple[list[int], int, int]:
        key = (si, cls_nm)
        hit = eval_cache.get(key)
        if hit is not None:
            return hit
        g = list(level_up(seeds[si], R.data.growth(name, cls_nm, lv_at), 2).gains)
        val = (g, sum(g), sum(g[i] * wt[i] for i in range(9)))
        eval_cache[key] = val
        return val

    def _fut_str_gains(si: int, lv_at: int, cur_s: int, cls_pool: list[str]) -> list[int]:
        sim_s = cur_s
        out_g = []
        for k in range(lookahead_n):
            best_c = None
            for pc in cls_pool:
                g_k, pts_k, sc_k = eval_cls(si + k, pc, lv_at + k)
                b_k = 3 * ((sim_s + g_k[1]) // 5 - sim_s // 5)
                cand_k = (sc_k + b_k, pts_k, g_k[1])
                if best_c is None or cand_k[:2] > best_c[:2]:
                    best_c = cand_k
            g1_k = best_c[2] if best_c is not None else 0
            out_g.append(g1_k)
            sim_s += g1_k
        return out_g

    def sim(ex_map: dict[int, str], n_seeds: int) -> dict:
        pool = list(owned35)
        tot_g = [0] * 9
        cur_bare = list(bare35)
        str_v = cur_bare[1]
        tg = 0
        w_stat = 0
        floor_g = [0] * 9
        cur_lv = from_lv
        strict_wins: list[dict] = []
        adv_used: dict[str, int] = {}
        rows_out = []
        dyn_rem_set = set(R.DYNAMIC_STR_WEIGHT_RULE.get("remainders", (7, 8, 9)))
        dyn_mod_base = int(R.DYNAMIC_STR_WEIGHT_RULE.get("modBase", 10))
        dyn_enabled = bool(R.DYNAMIC_STR_WEIGHT_RULE.get("enabled", True))
        for i in range(n_seeds):
            rl = round(exam_roll(seeds[i]) / 10000.0, 2)
            if i in ex_map:
                ex = ex_map[i]
                fl_add = [0] * 9
                if ex != "跳过" and ex not in pool:
                    pool.append(ex)
                    fl = R.FLOORS.get(ex) or [0] * 9
                    fl_add = [max(0, fl[k] - cur_bare[k]) for k in range(9)]
                    if any(fl_add):
                        cur_bare = [cur_bare[k] + fl_add[k] for k in range(9)]
                        floor_g = [floor_g[k] + fl_add[k] for k in range(9)]
                        str_v = cur_bare[1]
                rows_out.append({
                    "step": i + 1, "lv": cur_lv, "exam": ex, "roll": rl,
                    "floorAdd": fl_add,
                })
                continue
            dw1_o = 0
            dw1_p = 0
            if dyn_enabled and dyn_mod_base > 0 and (str_v % dyn_mod_base) in dyn_rem_set:
                dyn_o = compute_dynamic_str_weight(wt[1], str_v, _fut_str_gains(i, cur_lv, str_v, owned35), R.DYNAMIC_STR_WEIGHT_RULE)
                dw1_o = dyn_o["weight"] - wt[1]
                dyn_p = dyn_o if len(pool) == len(owned35) else compute_dynamic_str_weight(wt[1], str_v, _fut_str_gains(i, cur_lv, str_v, pool), R.DYNAMIC_STR_WEIGHT_RULE)
                dw1_p = dyn_p["weight"] - wt[1]
            # 比较已有池最优 vs 扩展池最优
            best_o = None
            for oc in owned35:
                g, pts, base_sc = eval_cls(i, oc, cur_lv)
                sc = base_sc + (g[1] * dw1_o if (dw1_o and g[1]) else 0)
                b = 3 * ((str_v + g[1]) // 5 - str_v // 5)
                cand = (sc + b, pts, sc, b, g, oc)
                if best_o is None or cand[:2] > best_o[:2]:
                    best_o = cand
            best_p = None
            for pc in pool:
                g, pts, base_sc = eval_cls(i, pc, cur_lv)
                sc = base_sc + (g[1] * dw1_p if (dw1_p and g[1]) else 0)
                b = 3 * ((str_v + g[1]) // 5 - str_v // 5)
                cand = (sc + b, pts, 1 if pc not in owned35 else 0, sc, b, g, pc)
                if best_p is None or cand[:3] > best_p[:3]:
                    best_p = cand
            _, pts, _, sc, b, g, c_pick = best_p
            if c_pick not in owned35:
                adv_used[c_pick] = adv_used.get(c_pick, 0) + 1
            if c_pick not in owned35 and (sc + b, pts) > best_o[:2]:
                dvec = [g[k] - best_o[4][k] for k in range(9)]
                dtxt = " ".join(f"{STATS[k]}{v:+d}" for k, v in enumerate(dvec) if v)
                strict_wins.append({
                    "step": i + 1, "lv": cur_lv, "cls": c_pick,
                    "deltaW": (sc + b) - best_o[0],
                    "deltaPts": pts - best_o[1],
                    "diffText": dtxt,
                })
            tot_g = [tot_g[k] + g[k] for k in range(9)]
            cur_bare = [cur_bare[k] + g[k] for k in range(9)]
            str_v += g[1]
            tg += b
            w_stat += sc
            rows_out.append({
                "step": i + 1, "lv": cur_lv, "cls": c_pick, "roll": rl,
                "gains": [STATS[k] for k, v in enumerate(g) if v],
                "pts": pts, "score": sc + b,
            })
            cur_lv += 1
        comb_g = [tot_g[k] + floor_g[k] for k in range(9)]
        fl_w = sum(floor_g[k] * wt[k] for k in range(9))
        return {
            "endLv": cur_lv, "seeds": n_seeds,
            "g": comb_g, "pts": sum(comb_g),
            "wStat": w_stat, "tg": tg, "floorW": fl_w, "floorPts": sum(floor_g),
            "total": w_stat + tg + fl_w,
            "strictWins": strict_wins, "advUsed": adv_used, "rows": rows_out,
        }

    def build_extra_seed_item(si: int, non_lv: int, non_action: str, non_label: str, lv_row: dict, lv_label: str) -> dict:
        rl = round(exam_roll(seeds[si]) / 10000.0, 2)
        bo = step_groups_owned[si][0]
        ba = step_groups_all[si][0]
        lv_cls = lv_row.get("cls") or ""
        lv_stats = lv_row.get("gains") or []
        lv_pts = lv_row.get("pts") or 0
        lv_w = lv_row.get("score") or 0
        line = (
            f"第 {si + 1} 颗乱数（{non_label} Lv{non_lv} {non_action}，判定 {rl}%）："
            f"{lv_label} Lv{lv_row['lv']} 用 {lv_cls} 升级涨 {' '.join(lv_stats) or '无'}（{lv_pts}点/{lv_w}分）；"
            f"已有最佳 {'/'.join(bo['classes'])}（{bo['pts']}点/{bo['w']}分）"
        )
        return {
            "step": si + 1,
            "roll": rl,
            "nonLevelLabel": non_label,
            "nonLevelLv": non_lv,
            "nonLevelAction": non_action,
            "levelLabel": lv_label,
            "levelLv": lv_row["lv"],
            "levelClass": lv_cls,
            "levelStats": lv_stats,
            "levelPts": lv_pts,
            "levelW": lv_w,
            "bestOwned": bo,
            "bestAll": ba,
            "line": line,
        }

    # 预计算每颗种子的已有池与全上级池分组（只算一次，前端通过 stepRolls[step-1].groups 复用，杜绝 JSON 重复膨胀）
    step_groups_owned = [_class_groups_for_seed(name, seeds[i], from_lv + i, owned35, wt) for i in range(S_pair)]
    step_groups_all = [_class_groups_for_seed(name, seeds[i], from_lv + i, all_pool_names, wt) for i in range(S_pair)]

    def diff_runs(run_a: dict, label_a: str, run_b: dict, label_b: str) -> dict:
        dg = [run_a["g"][k] - run_b["g"][k] for k in range(9)]
        dtxt = " ".join(f"{STATS[k]}{v:+d}" for k, v in enumerate(dg) if v) or "相同"
        lv_diff = run_a["endLv"] - run_b["endLv"]
        extra_seeds = []
        rows_a = run_a["rows"]
        rows_b = run_b["rows"]
        for si in range(min(len(rows_a), len(rows_b))):
            ra, rb = rows_a[si], rows_b[si]
            a_ex = "exam" in ra
            b_ex = "exam" in rb
            if a_ex and not b_ex:
                act = f"考 {ra['exam']}" if ra["exam"] != "跳过" else "跳过"
                extra_seeds.append(build_extra_seed_item(si, ra["lv"], act, label_a, rb, label_b))
            elif b_ex and not a_ex:
                act = f"考 {rb['exam']}" if rb["exam"] != "跳过" else "跳过"
                extra_seeds.append(build_extra_seed_item(si, rb["lv"], act, label_b, ra, label_a))
        return {
            "g": dg,
            "statDiffText": dtxt,
            "pts": run_a["pts"] - run_b["pts"],
            "w": run_a["total"] - run_b["total"],
            "levelDiff": lv_diff,
            "endA": run_a["endLv"],
            "endB": run_b["endLv"],
            "seeds": run_a["seeds"],
            "extraSeeds": extra_seeds,
        }

    # 1) 基准方案（同 S=11 乱数）：0 考试（Lv35→46）与 1 跳过（Lv35→45）
    base_no_exam = sim({}, S)
    best_skip = max(
        (dict(sim({idx: "跳过"}, S), skipIdx=idx) for idx in range(S)),
        key=lambda x: (x["total"], x["pts"], -x["skipIdx"]),
    )
    skip_idx = best_skip["skipIdx"]
    skip_roll = round(exam_roll(seeds[skip_idx]) / 10000.0, 2)

    # 2) 逐颗种子情报（S 颗种子，含 <20% 偷考乱数标记、迪线第1部最高上级与全上级职业排列）
    part1_adv_names = [
        c["name"] for c in adv_classes
        if _dietrich_part1_avail(c, R.renown_req(c["name"]))[2]
    ]
    def _adv_can_pass(si: int, lv_at: int) -> bool:
        return (exam_roll(seeds[si]) / 10000.0) < float(exam_rate(lv_at - 35, 0))

    step_rolls = []
    for i in range(S):
        lv_i = from_lv + i
        rl = round(exam_roll(seeds[i]) / 10000.0, 2)
        p0_i = int(exam_rate(lv_i - 35, 0))
        ob = max((eval_cls(i, oc, lv_i) + (oc,) for oc in owned35), key=lambda x: (x[2], x[1]))
        ab = max((eval_cls(i, ac, lv_i) + (ac,) for ac in all_adv_names), key=lambda x: (x[2], x[1]))
        p1b = (
            max((eval_cls(i, ac, lv_i) + (ac,) for ac in part1_adv_names), key=lambda x: (x[2], x[1]))
            if part1_adv_names else ab
        )
        step_rolls.append({
            "step": i + 1,
            "lvIfNoExam": lv_i,
            "roll": rl,
            "isLowRoll": rl < _LOW_ROLL_THRESHOLD,
            "advPassPct0": p0_i,
            "advCanPass0": rl < p0_i,
            "ownedBestCls": ob[3],
            "ownedBestPts": ob[1],
            "ownedBestW": ob[2],
            "ownedBestGains": [STATS[k] for k, v in enumerate(ob[0]) if v],
            "bestAdvCls": ab[3],
            "bestAdvPts": ab[1],
            "bestAdvW": ab[2],
            "bestAdvDeltaW": ab[2] - ob[2],
            "bestPart1AdvCls": p1b[3],
            "bestPart1AdvPts": p1b[1],
            "bestPart1AdvW": p1b[2],
            "bestPart1AdvDeltaW": p1b[2] - ob[2],
            "groups": step_groups_all[i][:6],
        })

    # 3) 全部上级职业逐一评估（明确区分迪线第1部已解锁 / 迪线第1部可开 / 须他线或救世篇；Lv32~34 按真实公式门控）
    candidates = []
    early_max_lv = 38  # Lv32~38 均纳入早转窗口
    adv_rule = R.ADV_EARLY_TIMING_RULE
    for cobj in adv_classes:
        nm = cobj["name"]
        if nm in owned35:
            continue
        best_all = None
        best_pure = None
        best_early = None
        for idx in range(S):
            exam_lv = from_lv + idx
            if not _adv_can_pass(idx, exam_lv):
                continue
            r = sim({idx: nm}, S)
            used_cnt = int((r.get("advUsed") or {}).get(nm, 0))
            t_bonus = compute_adv_timing_bonus(exam_lv, to_lv, used_cnt, adv_rule)
            t_score = round(r["total"] + t_bonus, 6)
            cand = {
                **r,
                "examIdx": idx,
                "advUsedLevels": used_cnt,
                "earlyLevelsToToLv": max(0, to_lv - exam_lv),
                "timingBonus": t_bonus,
                "timingScore": t_score,
            }
            key_timing = (t_score, cand["total"], cand["pts"], len(cand["strictWins"]), -idx)
            key_pure = (cand["total"], cand["pts"], len(cand["strictWins"]), -idx)
            if best_all is None or key_timing > (
                best_all["timingScore"], best_all["total"], best_all["pts"], len(best_all["strictWins"]), -best_all["examIdx"]
            ):
                best_all = cand
            if best_pure is None or key_pure > (
                best_pure["total"], best_pure["pts"], len(best_pure["strictWins"]), -best_pure["examIdx"]
            ):
                best_pure = cand
            if exam_lv <= early_max_lv:
                if best_early is None or key_timing > (
                    best_early["timingScore"], best_early["total"], best_early["pts"], len(best_early["strictWins"]), -best_early["examIdx"]
                ):
                    best_early = cand
        if best_all is None:
            continue
        if best_early is None:
            best_early = best_all

        # 收集该职业在全部 S 颗种子上相对已有职业严格更优的每一级
        potential_wins = []
        for i in range(S):
            ob = max((eval_cls(i, oc, from_lv + i) + (oc,) for oc in owned35), key=lambda x: (x[2], x[1]))
            cg, cp, cw = eval_cls(i, nm, from_lv + i)
            if (cw, cp) > (ob[2], ob[1]):
                dv = [cg[k] - ob[0][k] for k in range(9)]
                potential_wins.append({
                    "step": i + 1, "lv": from_lv + i,
                    "deltaW": cw - ob[2], "deltaPts": cp - ob[1],
                    "diffText": " ".join(f"{STATS[k]}{v:+d}" for k, v in enumerate(dv) if v),
                })

        cbase = [(cobj.get("baseStats") or {}).get(k, 0) for k in _STAT_KEYS]
        bdiff_vec = [cbase[k] - cur_base[k] for k in range(9)]
        bdiff_w = sum(bdiff_vec[k] * wt[k] for k in range(9))
        bdiff_txt = " ".join(f"{STATS[k]}{v:+d}" for k, v in enumerate(bdiff_vec) if v) or f"同{cur_cls}"
        g_map = cobj.get("growth") or {}
        g_vec = [int(g_map.get(k, 0)) for k in _STAT_KEYS]
        fl_vec = R.FLOORS.get(nm) or [0] * 9
        fl_gains = [f"{STATS[k]} {bare35[k]}→{fl_vec[k]}" for k in range(9) if fl_vec[k] > bare35[k]]
        tr = R.train_need(name, nm)
        req_info = R.exam_req(name, nm)
        tr_ranks = req_info[1] if req_info else 0
        rn = R.renown_req(nm)
        mast = str(cobj.get("mastery") or "")
        avail_grp, avail_lbl, is_p1 = _dietrich_part1_avail(cobj, rn)

        def pack_timing(run_obj: dict) -> dict:
            eidx = run_obj["examIdx"]
            elv = from_lv + eidx
            erl = round(exam_roll(seeds[eidx]) / 10000.0, 2)
            return {
                "examStep": eidx + 1,
                "examLv": elv,
                "examRoll": erl,
                "examPct": int(exam_rate(elv - 35, 0)),
                "examCurPct": int(exam_rate(elv - 35, tr_ranks)),
                "isLowRoll": erl < _LOW_ROLL_THRESHOLD,
                "endLv": run_obj["endLv"],
                "pts": run_obj["pts"],
                "total": run_obj["total"],
                "advUsedLevels": run_obj["advUsedLevels"],
                "earlyLevelsToToLv": run_obj["earlyLevelsToToLv"],
                "timingBonus": round(run_obj["timingBonus"], 2),
                "timingScore": round(run_obj["timingScore"], 2),
                "strictWins": run_obj["strictWins"],
                "diffVsSkip": diff_runs(run_obj, f"转{nm}", best_skip, "1跳不转上级"),
                "diffVsNoExam": diff_runs(run_obj, f"转{nm}", base_no_exam, "0考不转上级"),
            }

        diff_best_vs_pure = (
            diff_runs(
                best_all,
                f"推荐Lv{from_lv + best_all['examIdx']}转{nm}",
                best_pure,
                f"晚转Lv{from_lv + best_pure['examIdx']}转{nm}",
            )
            if best_all["examIdx"] != best_pure["examIdx"]
            else None
        )

        candidates.append({
            "cls": nm,
            "tier": cobj.get("tier") or "上级",
            "move": cobj.get("move"),
            "usableSkills": list(cobj.get("usableSkills") or []),
            "renownReq": rn,
            "unlock": str(cobj.get("unlock") or ""),
            "unlockTag": _unlock_tag(cobj, rn),
            "availGroup": avail_grp,
            "availLabel": avail_lbl,
            "isPart1Dietrich": is_p1,
            "requirement": str(cobj.get("requirement") or ""),
            "trainNeed": tr,
            "trainRanks": tr_ranks,
            "growth": g_vec,
            "growthTotal": sum(g_vec),
            "baseStatsDiff": bdiff_txt,
            "baseStatsDiffVec": bdiff_vec,
            "baseStatsDiffW": bdiff_w,
            "floorGains": fl_gains,
            "innate": list(cobj.get("innate") or []),
            "mastery": mast,
            "masteryEffect": _SKILL_EFFECTS.get(mast, ""),
            "potentialWins": potential_wins,
            "earlyExam": pack_timing(best_early),
            "bestExam": pack_timing(best_all),
            "pureGrowthExam": pack_timing(best_pure),
            "diffBestVsPureGrowth": diff_best_vs_pure,
        })

    # 3.5) 读取 config/route_config.json 中的角色定位规划 advRolePlan（数据与逻辑分离）
    rc_raw = json.load(open(os.path.join(_ROOT, "config", "route_config.json"), encoding="utf-8"))
    rp_cfg = (rc_raw.get("advRolePlan") or {}).get(name) or {}
    prim_list = list(rp_cfg.get("primaryPart1") or [])
    p2_primary_only = p2_allowed_set is not None
    sec_list = [] if p2_primary_only else list(rp_cfg.get("secondaryPart1") or [])
    stat_only_list = [] if p2_primary_only else list(rp_cfg.get("statOnlyDiscuss") or [])
    later_ideal_list = list(rp_cfg.get("laterIdeal") or [])
    prim_rank = {c: i for i, c in enumerate(prim_list)}
    sec_rank = {c: i for i, c in enumerate(sec_list)}
    stat_rank = {c: i for i, c in enumerate(stat_only_list)}
    later_rank = {c: i for i, c in enumerate(later_ideal_list)}

    for cd in candidates:
        nm = cd["cls"]
        if cd["isPart1Dietrich"]:
            if nm in prim_rank:
                cd["roleFit"] = "role_primary"
                cd["roleFitLabel"] = "⭐ 定位主推（第1部可用）"
                cd["roleOrder"] = (0, prim_rank[nm])
            elif nm in sec_rank:
                cd["roleFit"] = "role_fit"
                cd["roleFitLabel"] = "✓ 定位兼容（第1部可用）"
                cd["roleOrder"] = (1, sec_rank[nm])
            elif nm in stat_rank:
                cd["roleFit"] = "stat_only"
                cd["roleFitLabel"] = "💬 纯数值向（偏离定位·需讨论）"
                cd["roleOrder"] = (2, stat_rank[nm])
            else:
                cd["roleFit"] = "other_part1"
                cd["roleFitLabel"] = "第1部可选（非定位向）"
                cd["roleOrder"] = (3, 99)
        else:
            if nm in later_rank:
                cd["roleFit"] = "later_role"
                cd["roleFitLabel"] = "🔒 定位契合（须他线/救世篇）"
                cd["roleOrder"] = (4, later_rank[nm])
            else:
                cd["roleFit"] = "later_other"
                cd["roleFitLabel"] = "🔒 他线/救世篇"
                cd["roleOrder"] = (5, 99)

    # 排序：先按角色定位契合组与顺序，组内按早转加权分、全窗口加权分、少训练排序
    candidates.sort(key=lambda x: (
        x["roleOrder"][0],
        x["roleOrder"][1],
        -x["earlyExam"]["total"],
        -x["bestExam"]["total"],
        x["trainRanks"],
        -len(x["potentialWins"]),
    ))
    for cd in candidates:
        cd.pop("roleOrder", None)

    avail_summary = {
        "unlocked": sum(1 for c in candidates if c["availGroup"] == "unlocked"),
        "part1": sum(1 for c in candidates if c["availGroup"] == "part1_dietrich"),
        "totalPart1": sum(1 for c in candidates if c["isPart1Dietrich"]),
        "later": sum(1 for c in candidates if not c["isPart1Dietrich"]),
        "unlockedNames": [c["cls"] for c in candidates if c["availGroup"] == "unlocked"],
        "part1Names": [c["cls"] for c in candidates if c["availGroup"] == "part1_dietrich"],
        "laterNames": [c["cls"] for c in candidates if not c["isPart1Dietrich"]],
    }
    p1_cands = [c for c in candidates if c["isPart1Dietrich"]]
    p1_by_score = sorted(
        p1_cands,
        key=lambda x: (-x["earlyExam"]["total"], -x["bestExam"]["total"], x["trainRanks"]),
    )
    p1_role_cands = [c for c in p1_cands if c["roleFit"] in ("role_primary", "role_fit")]
    p1_stat_only_cands = [c for c in p1_cands if c["roleFit"] == "stat_only"]
    p1_role_top_cls = p1_role_cands[0]["cls"] if p1_role_cands else (p1_by_score[0]["cls"] if p1_by_score else "")
    p1_top_cls = p1_role_top_cls
    p1_stat_top_cls = p1_role_top_cls if p2_primary_only else (p1_by_score[0]["cls"] if p1_by_score else "")
    best_role_score = max(
        (max(c["earlyExam"]["total"], c["bestExam"]["total"], c["pureGrowthExam"]["total"]) for c in p1_role_cands),
        default=0,
    )
    stat_only_notable = [] if p2_primary_only else [
        c["cls"] for c in sorted(p1_stat_only_cands, key=lambda x: (-x["earlyExam"]["total"], -x["pureGrowthExam"]["total"]))
        if c["earlyExam"]["total"] > best_role_score
        or c["bestExam"]["total"] > best_role_score
        or c["pureGrowthExam"]["total"] > best_role_score
    ]
    role_plan = {
        "intendedRole": str(rp_cfg.get("intendedRole") or ""),
        "primaryPart1": prim_list,
        "secondaryPart1": sec_list,
        "statOnlyDiscuss": stat_only_list,
        "statOnlyNotable": stat_only_notable,
        "laterIdeal": later_ideal_list,
        "rationale": str(rp_cfg.get("rationale") or ""),
        "statDiscussionNote": "" if p2_primary_only else str(rp_cfg.get("statDiscussionNote") or ""),
        "p2PrimaryOnly": p2_primary_only,
        "p3PrimaryOnly": p2_primary_only,
    }

    # 4) 双上级组合优选（同 S+1=12 乱数 → Lv45）：输出「迪线第1部·含定位主推双职」「迪线第1部·全双职」「全周期双职」
    base12_no_exam = sim({}, S_pair)
    base12_one_skip = sim({skip_idx: "跳过"}, S_pair)

    # 预计算每步 owned35 在「力量未逢 4 (无体格跳档)」与「力量逢 4 (力+1 触发 +3 体格加分)」两种状态下的最优升级，
    # 配合无字符串/字典分配的纯数值打分器与跨表 pair_memo，将双职搜索从 ~95,000 次全量 sim 降至 O(1) 步进 + 唯一胜出者回放
    owned_set = set(owned35)
    best_owned_plain: list[tuple[int, int, list[int]]] = []
    best_owned_mod4: list[tuple[int, int, list[int]]] = []
    for i in range(S_pair):
        bp0 = None
        bp4 = None
        for oc in owned35:
            g, pts, sc = eval_cls(i, oc, from_lv + i)
            c0 = (sc, pts, g)
            if bp0 is None or c0[:2] > bp0[:2]:
                bp0 = c0
            sc4 = sc + (3 if g[1] else 0)
            c4 = (sc4, pts, g)
            if bp4 is None or c4[:2] > bp4[:2]:
                bp4 = c4
        best_owned_plain.append(bp0)
        best_owned_mod4.append(bp4)

    floors_by_adv: dict[str, list[int] | None] = {}
    for nm_a in all_adv_names:
        fl = R.FLOORS.get(nm_a)
        # 若该职业所有保底都不超过 bare35，则任何等级下转职均不可能触发 floor 增量，可直接走零拷贝快路径
        if fl and any(fl[k] > bare35[k] for k in range(9)):
            floors_by_adv[nm_a] = fl
        else:
            floors_by_adv[nm_a] = None

    def _fast_pair_score(s1: int, a: str, s2: int, b_cls: str) -> tuple[int, int]:
        fl_a = floors_by_adv.get(a)
        fl_b = floors_by_adv.get(b_cls)
        need_bare = (fl_a is not None) or (fl_b is not None)
        cur_bare = list(bare35) if need_bare else None
        str_v = bare35[1]
        tot_pts = 0
        tot_w = 0
        for i in range(S_pair):
            if i == s1:
                if fl_a is not None and cur_bare is not None:
                    for k in range(9):
                        if fl_a[k] > cur_bare[k]:
                            d = fl_a[k] - cur_bare[k]
                            cur_bare[k] = fl_a[k]
                            tot_pts += d
                            tot_w += d * wt[k]
                    str_v = cur_bare[1]
                continue
            if i == s2:
                if fl_b is not None and cur_bare is not None:
                    for k in range(9):
                        if fl_b[k] > cur_bare[k]:
                            d = fl_b[k] - cur_bare[k]
                            cur_bare[k] = fl_b[k]
                            tot_pts += d
                            tot_w += d * wt[k]
                    str_v = cur_bare[1]
                continue
            mod4 = (str_v % 5) == 4
            bo_w, bo_pts, bo_g = best_owned_mod4[i] if mod4 else best_owned_plain[i]
            best_w = bo_w
            best_pts = bo_pts
            best_is_adv = 0
            best_g = bo_g
            if i > s1 and a not in owned_set:
                ga, pa, sca = eval_cls(i, a)
                wa = sca + (3 if (mod4 and ga[1]) else 0)
                if (wa, pa, 1) > (best_w, best_pts, best_is_adv):
                    best_w, best_pts, best_is_adv, best_g = wa, pa, 1, ga
            if i > s2 and b_cls not in owned_set:
                gb, pb, scb = eval_cls(i, b_cls)
                wb = scb + (3 if (mod4 and gb[1]) else 0)
                if (wb, pb, 1) > (best_w, best_pts, best_is_adv):
                    best_w, best_pts, best_is_adv, best_g = wb, pb, 1, gb
            tot_w += best_w
            tot_pts += best_pts
            str_v += best_g[1]
            if cur_bare is not None:
                for k in range(9):
                    cur_bare[k] += best_g[k]
        return tot_w, tot_pts

    avail_all_map = {c["cls"]: c["isPart1Dietrich"] for c in candidates}
    fit_all_map = {c["cls"]: c.get("roleFit", "") for c in candidates}
    pair_memo: dict[tuple[str, str], dict | None] = {}

    def _eval_unordered_pair(c1: str, c2: str) -> dict | None:
        key = (c1, c2) if c1 <= c2 else (c2, c1)
        if key in pair_memo:
            return pair_memo[key]
        best_key = None
        best_cfg = None
        for s1 in range(S_pair - 2):
            lv1 = from_lv + s1
            if lv1 > early_max_lv:
                break
            if not _adv_can_pass(s1, lv1):
                continue
            for s2 in range(s1 + 1, S_pair - 1):
                lv2 = from_lv + s2 - 1
                if not _adv_can_pass(s2, lv2):
                    continue
                for a, b_cls in ((c1, c2), (c2, c1)):
                    sc_pair = _fast_pair_score(s1, a, s2, b_cls)
                    if best_key is None or sc_pair > best_key:
                        best_key = sc_pair
                        best_cfg = (s1, a, s2, b_cls)
        if best_cfg is None:
            pair_memo[key] = None
            return None
        bs1, ba, bs2, bb = best_cfg
        bp = sim({bs1: ba, bs2: bb}, S_pair)
        res_item = {
            "first": ba,
            "firstStep": bs1 + 1,
            "firstLv": from_lv + bs1,
            "firstRoll": round(exam_roll(seeds[bs1]) / 10000.0, 2),
            "firstPct": int(exam_rate((from_lv + bs1) - 35, 0)),
            "second": bb,
            "secondStep": bs2 + 1,
            "secondLv": from_lv + bs2 - 1,  # 第一次考试消耗 1 颗乱数不升级
            "secondRoll": round(exam_roll(seeds[bs2]) / 10000.0, 2),
            "secondPct": int(exam_rate((from_lv + bs2 - 1) - 35, 0)),
            "isPart1Dietrich": bool(avail_all_map.get(ba) and avail_all_map.get(bb)),
            "includesRolePrimary": bool(
                fit_all_map.get(ba) == "role_primary"
                or fit_all_map.get(bb) == "role_primary"
            ),
            "endLv": bp["endLv"],
            "pts": bp["pts"],
            "total": bp["total"],
            "strictWins": bp["strictWins"],
            "diffVsOneSkip": diff_runs(bp, f"{ba}+{bb}", base12_one_skip, "1跳不转上级"),
            "diffVsNoExam": diff_runs(bp, f"{ba}+{bb}", base12_no_exam, "0考不转上级"),
        }
        pair_memo[key] = res_item
        return res_item

    def _compute_pairs(
        cand_source: list[dict],
        limit_pool: int = 8,
        must_include_set: set[str] | None = None,
        force_pool: list[str] | None = None,
    ) -> list[dict]:
        pool_cls = []
        for nm_f in (force_pool or []):
            if any(c["cls"] == nm_f for c in cand_source) and nm_f not in pool_cls:
                pool_cls.append(nm_f)
        for c in sorted(cand_source, key=lambda x: (-x["earlyExam"]["total"], -x["bestExam"]["total"], x["trainRanks"])):
            if (c["trainRanks"] <= 4 or len(c["potentialWins"]) >= 2) and c["cls"] not in pool_cls:
                pool_cls.append(c["cls"])
            if len(pool_cls) >= limit_pool:
                break
        for c in cand_source:
            if c["trainRanks"] == 0 and c["cls"] not in pool_cls:
                pool_cls.append(c["cls"])
        pairs_out = []
        for i1 in range(len(pool_cls)):
            for i2 in range(i1 + 1, len(pool_cls)):
                c1, c2 = pool_cls[i1], pool_cls[i2]
                if must_include_set and not (c1 in must_include_set or c2 in must_include_set):
                    continue
                res_item = _eval_unordered_pair(c1, c2)
                if res_item is not None:
                    pairs_out.append(res_item)
        pairs_out.sort(key=lambda x: (-x["total"], -x["pts"], 0 if x["includesRolePrimary"] else 1))
        return pairs_out[:6]

    prim_set = set(prim_list)
    top_pairs_part1_role = _compute_pairs(
        p1_cands, limit_pool=9, must_include_set=prim_set if prim_set else None, force_pool=prim_list
    )
    top_pairs_part1 = _compute_pairs(p1_cands, limit_pool=9, force_pool=prim_list)
    top_pairs = _compute_pairs(candidates, limit_pool=8, force_pool=prim_list)

    # 5) Lv45 最上级展望（全部在第 3 部救世篇解锁，迪线第 1 部暂不可转；筛选训练段 <= 4 的高匹配度职业）
    super_preview = []
    for sobj in super_classes:
        snm = sobj["name"]
        req_info = R.exam_req(name, snm)
        tr_ranks = req_info[1] if req_info else 99
        if tr_ranks > 4 and snm not in later_rank:
            continue
        cbase = [(sobj.get("baseStats") or {}).get(k, 0) for k in _STAT_KEYS]
        bdiff_txt = " ".join(f"{STATS[k]}{cbase[k] - cur_base[k]:+d}" for k in range(9) if cbase[k] - cur_base[k]) or f"同{cur_cls}"
        mast = str(sobj.get("mastery") or "")
        super_preview.append({
            "cls": snm,
            "move": sobj.get("move"),
            "usableSkills": list(sobj.get("usableSkills") or []),
            "unlock": str(sobj.get("unlock") or ""),
            "availGroup": "later_route",
            "availLabel": "第3部救世篇解锁（迪线第1部无）",
            "isPart1Dietrich": False,
            "isRoleIdeal": snm in later_rank,
            "requirement": str(sobj.get("requirement") or ""),
            "trainNeed": R.train_need(name, snm),
            "trainRanks": tr_ranks,
            "baseStatsDiff": bdiff_txt,
            "innate": list(sobj.get("innate") or []),
            "mastery": mast,
            "masteryEffect": _SKILL_EFFECTS.get(mast, ""),
        })
    super_preview.sort(key=lambda x: (0 if x["isRoleIdeal"] else 1, x["trainRanks"], x["cls"]))

    return {
        "advMinLv": adv_min_lv,
        "fromLv": from_lv,
        "toLv": to_lv,
        "seeds": S,
        "curClass": cur_cls,
        "ownedAt35": owned35,
        "bareAt35": bare35,
        "advEarlyTimingRule": dict(R.ADV_EARLY_TIMING_RULE),
        "availSummary": avail_summary,
        "rolePlan": role_plan,
        "part1TopCls": p1_top_cls,
        "part1RoleTopCls": p1_role_top_cls,
        "part1StatTopCls": p1_stat_top_cls,
        "lowRollSteps": [x for x in step_rolls if x["isLowRoll"]],
        "stepRolls": step_rolls,
        "baselines": {
            "noExam": {
                "endLv": base_no_exam["endLv"], "seeds": S,
                "pts": base_no_exam["pts"], "total": base_no_exam["total"],
                "wStat": base_no_exam["wStat"], "tg": base_no_exam["tg"], "g": base_no_exam["g"],
            },
            "oneSkip": {
                "endLv": best_skip["endLv"], "seeds": S,
                "skipStep": skip_idx + 1, "skipLv": from_lv + skip_idx, "skipRoll": skip_roll,
                "pts": best_skip["pts"], "total": best_skip["total"],
                "wStat": best_skip["wStat"], "tg": best_skip["tg"], "g": best_skip["g"],
                "diffVsNoExam": diff_runs(best_skip, "1跳(Lv45)", base_no_exam, "0考(Lv46)"),
            },
        },
        "candidates": candidates,
        "topPairsPart1Role": top_pairs_part1_role,
        "topPairsPart1": top_pairs_part1,
        "topPairs": top_pairs,
        "superPreview": super_preview[:6],
    }


import timing
import rng_cache

_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/plan45.py",
    "modules/route/config_loader.py",
)


def _build_one(name):
    adv_min_lv = int(getattr(R, "ADV_EXAM_MIN_LEVEL", 32))
    with timing.timed("plan45.plan35"):
        p35 = R.make_planner(name, R.TARGET[name])   # 11-25：和主路线同一个目标（同样多的乱数）
        plans35, k35 = plan_all(p35, MAX_EXAMS)
        plan35 = plans35[k35]
    with timing.timed("plan45.best45"):
        p = mk45(name)
        best = best_net(p, MAX45)
    # 按主路线走到 adv_min_lv（默认 Lv32，仅锁定 lv < 32 的前半段，不覆盖 Lv32+ 上级转职决策），之后再最优
    with timing.timed("plan45.follow45"):
        pre35_actions = []
        lv_f = p35.level
        for act_f in plan35.raw_actions:
            if lv_f >= adv_min_lv:
                break
            pre35_actions.append(act_f)
            if act_f[0] == "升级":
                lv_f += 1
        sv_forced = getattr(p, "forced", None)
        p.forced = tuple(pre35_actions)
        try:
            follow = best_net(p, MAX45)
        finally:
            p.forced = sv_forced
    with timing.timed("plan45.future_adv"):
        future_adv = _build_future_adv(name, p35, plan35)
    s35 = steps_of(p35, plan35)
    s45 = steps_of(p, best)
    sf = steps_of(p, follow)
    # 会影响 45 级的只有 adv_min_lv（默认 Lv32）前的转职/跳过（时机、次数、拿到哪些职业）；同一级换已有职业只影响那一级的加点
    ex35 = [(x["lv"], x["exam"]) for x in s35 if "exam" in x and x["lv"] < adv_min_lv]
    ex45 = [(x["lv"], x["exam"]) for x in s45 if "exam" in x and x["lv"] < adv_min_lv]
    diffs = []
    if ex35 != ex45:
        diffs.append({"r35": [f"Lv{l} {e}" for l, e in ex35], "r45": [f"Lv{l} {e}" for l, e in ex45]})
    adv_pool = set(ADV[name]) | set(R.REQUIRED_ADV.get(name, []))
    adv = [
        {**x, "usedLevels": sum(1 for y in s45 if y.get("cls") == x["exam"])}
        for x in s45 if "exam" in x and x["exam"] in adv_pool
    ]
    fadv = [
        {**x, "usedLevels": sum(1 for y in sf if y.get("cls") == x["exam"])}
        for x in sf if "exam" in x and x["exam"] in adv_pool
    ]
    req_adv = list(R.REQUIRED_ADV.get(name, []))
    req_adv_train = {c: R.train_need(name, c) for c in req_adv}
    return {
        "from": p.level, "total": best.total, "pts": sum(summary(p, best)), "add": summary(p, best),
        "steps": s45, "adv": adv[0] if adv else None, "exams": best.exams,
        "net": net(p, best), "advOptions": [c for c in ADV[name] if c in p.exam_options],
        "requiredAdv": req_adv, "requiredAdvTrain": req_adv_train,
        "follow": {"total": follow.total, "pts": sum(summary(p, follow)), "net": net(p, follow), "exams": follow.exams,
                   "steps": sf, "adv": fadv[0] if fadv else None},
        "diffs": diffs, "loss": round(net(p, best) - net(p, follow), 1),
        "plan35": {"total": plan35.total},
        "futureAdv": future_adv,
    }


def build_one_cached(name):
    """带单角色切片缓存的 Lv45 规划构建入口（自动感知代码/配置变更，FE_NO_CACHE=1 时直跑 _build_one）。"""
    return rng_cache.cached_char_build("plan45", name, _CACHE_CODE_FILES, lambda n=name: _build_one(n))


def main():
    res = {}
    for name in R.OWNED:
        entry = build_one_cached(name)
        res[name] = entry
        print(name, "45最优", entry["total"], entry["net"], "按35走", entry["follow"]["total"], entry["follow"]["net"],
              "上级", entry["adv"], "转职", [(x["lv"], x["exam"]) for x in entry["steps"] if "exam" in x],
              "可选上级", entry["advOptions"])
        for d in entry["diffs"]:
            print("    35:", d["r35"], " 45:", d["r45"])
    with timing.timed("plan45.json_dump"):
        with open(os.path.join(HERE, "plan45.json"), "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()

