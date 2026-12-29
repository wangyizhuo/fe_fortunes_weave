"""路线规划 · 交互式候选方案构建器（供网页端选择、记录与展开 9 项具体能力差）。

为全部 9 位角色生成：
  - 旧基准路线（old_baseline）
  - 新纯以终为始最优路线（new_best）
  - 若含提前 S/L 提醒，同时生成不赌公式的稳过备选（safe_fallback）
  - 所有方案均完整展开相对旧基准的 9 项具体能力差（HP/力/魔/速/技/防/魔防/幸/魅）、转职保底明细、
    金币/训练/精通/净值差，以及每个额外职业的边际 9 项能力差。
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))

from fe_growth import STATS  # noqa: E402
from planner import _TIER, exam_rate, plan_all  # noqa: E402
import run_plans as R  # noqa: E402
from modules.character_tiers import char_sort_key, get_character_tier, get_current_lord, load_character_tiers  # noqa: E402
from .objective import DEFAULT_TIER_POLICIES  # noqa: E402
from .two_stage_planner import (  # noqa: E402
    EvaluatedPlan,
    exam_margin,
    plan_two_stage,
    prepare_goal_first_planner,
)

def _load_confirmed_new_best() -> set[str]:
    import json
    cfg_path = ROOT / "config" / "route_config.json"
    if cfg_path.exists():
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        return set(data.get("confirmedNewBest") or [])
    return set()


def _load_confirmed_baseline() -> set[str]:
    import json
    cfg_path = ROOT / "config" / "route_config.json"
    if cfg_path.exists():
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
        return set(data.get("confirmedBaseline") or [])
    return set()


def _fmt_stat_diff(vec: list[int] | tuple[int, ...]) -> str:
    parts = [f"{STATS[i]}{v:+d}" for i, v in enumerate(vec) if v]
    return "、".join(parts) if parts else "9 项能力完全相同"


def _fmt_promo_lifts(lifts: dict[int, list[tuple[int, int, int]]]) -> list[str]:
    out = []
    for st, items in sorted(lifts.items()):
        for i, o, n in items:
            out.append(f"{STATS[i]} {o}→{n} (+{n - o})")
    return out


def _exam_skill_details(p: Any, cls: str, lv: int, roll: float | None = None) -> dict[str, Any]:
    """按当前快照技能与考试等级计算真实预估通过率（不假定已练满）；若不足 100%，按乱数判定值反推最低训练要求。"""
    name = getattr(p, "name", "") or getattr(p, "character", "")
    skills = (R.shot(name) or {}).get("skills", {})
    req_text = R._CLS_REQ.get(cls, "")
    m_lv = re.search(r"推荐 Lv(\d+)", req_text)
    rec_lv = int(m_lv.group(1)) if m_lv else None
    ranks = R.RANKS

    def eval_pair(sk: str, rk: str) -> tuple[int, int, str]:
        need = ranks.index(rk)
        cur = skills.get(sk)
        if cur not in ranks:
            gap = 0 if need <= 1 else 1
            return gap, -1, cur or "未知"
        cur_idx = ranks.index(cur)
        return max(0, need - cur_idx), cur_idx, cur

    checks: list[dict[str, Any]] = []
    cur_parts: list[str] = []

    for part in req_text.split("·"):
        part = part.strip()
        pairs = re.findall(r"(\S+术) ([EDCBAS]\+?)", part)
        if not pairs:
            continue
        if part.startswith("主要"):
            for sk, rk in pairs:
                gap, cur_idx, cur = eval_pair(sk, rk)
                checks.append({
                    "group": "主要",
                    "skill": sk,
                    "cur": cur,
                    "curIdx": cur_idx,
                    "req": rk,
                    "gap": gap,
                })
                if gap == 0:
                    cur_parts.append(f"{sk} {cur}（要求 {rk}，已达标）")
                else:
                    cur_parts.append(f"{sk} {cur}（要求 {rk}，差{gap}段）")
        elif part.startswith("任选其一"):
            best = min(
                ((eval_pair(sk, rk), sk, rk) for sk, rk in pairs),
                key=lambda item: (item[0][0], -item[0][1]),
            )
            (gap, cur_idx, cur), sk, rk = best
            alts = "/".join(f"{a}{b}" for a, b in pairs)
            checks.append({
                "group": "任选其一",
                "skill": sk,
                "cur": cur,
                "curIdx": cur_idx,
                "req": rk,
                "gap": gap,
                "alts": alts,
            })
            if gap == 0:
                cur_parts.append(f"{sk} {cur}（任选 {alts}，已达标）")
            else:
                cur_parts.append(f"{sk} {cur}（任选 {alts}，差{gap}段）")

    if rec_lv is not None:
        if lv >= rec_lv:
            cur_parts.append(f"Lv{lv}≥推荐Lv{rec_lv}")
        else:
            cur_parts.append(f"Lv{lv}<推荐Lv{rec_lv}（差{rec_lv - lv}级）")

    raw_gap = sum(ch["gap"] for ch in checks)
    cur_pct = exam_rate(lv - rec_lv, raw_gap) if rec_lv is not None else None
    full_pct = exam_rate(lv - rec_lv, 0) if rec_lv is not None else None

    min_train_ranks: int | None = None
    min_pass_pct: int | None = None
    min_req_text = ""

    if cur_pct is not None and cur_pct < 100 and roll is not None and rec_lv is not None:
        for t in range(raw_gap + 1):
            cand_pct = exam_rate(lv - rec_lv, raw_gap - t)
            if cand_pct > roll:
                min_train_ranks = t
                min_pass_pct = cand_pct
                break

        if min_train_ranks == 0:
            tail = f"；练满 {raw_gap} 段可到 {full_pct}%" if raw_gap > 0 and full_pct != cur_pct else ""
            min_req_text = f"按判定 {roll:.2f}% 最低要求：当前无需练技能即可过（估 {cur_pct}% > {roll:.2f}%{tail}）"
        elif min_train_ranks is not None and min_pass_pct is not None:
            rem = min_train_ranks
            step_parts: list[str] = []
            full_parts: list[str] = []
            for ch in checks:
                g = ch["gap"]
                if g <= 0:
                    continue
                full_parts.append(f"{ch['skill']} {ch['cur']}→{ch['req']}")
                take = min(rem, g)
                if take > 0:
                    if ch["curIdx"] >= 0 and ch["curIdx"] + take < len(ranks):
                        tgt_rk = ranks[ch["curIdx"] + take]
                    else:
                        tgt_rk = ch["req"]
                    step_parts.append(f"{ch['skill']} {ch['cur']}→{tgt_rk}")
                    rem -= take
            lv_cap = f"，受 Lv{lv}<推荐Lv{rec_lv} 限制" if lv < rec_lv else ""
            margin_min = round(min_pass_pct - roll, 2)
            warn_s = f"，余量 +{margin_min}% ⚠️建议S/L" if min_pass_pct < 100 and margin_min < 5 else ""
            extra_full = (
                f"；练满 {raw_gap} 段（{'、'.join(full_parts)}）可到 {full_pct}% 稳过"
                if min_train_ranks < raw_gap and full_pct is not None and full_pct > min_pass_pct
                else ""
            )
            min_req_text = (
                f"按判定 {roll:.2f}% 最低要求：{'、'.join(step_parts)}"
                f"（练 {min_train_ranks} 段 → 估 {min_pass_pct}%{lv_cap}{warn_s}{extra_full}）"
            )
        else:
            min_req_text = f"按判定 {roll:.2f}%：即使练满技能也仅估 {full_pct}% ≤ {roll:.2f}%，本步考不过"

    return {
        "clsReq": req_text,
        "recLv": rec_lv,
        "rawGap": raw_gap,
        "curPct": cur_pct,
        "fullPct": full_pct,
        "minTrainRanks": min_train_ranks,
        "minPassPct": min_pass_pct,
        "minReqText": min_req_text,
        "skillChecks": [{k: v for k, v in ch.items() if k != "curIdx"} for ch in checks],
        "skillSummary": "、".join(cur_parts),
    }


def _describe_exams(p: Any, acts: tuple[tuple[str, str], ...]) -> list[dict[str, Any]]:
    exams = []
    lv = p.level
    lifts = p.floor_lifts(acts)
    for st, (a, c) in enumerate(acts):
        if a == "升级":
            lv += 1
            continue
        if c == "跳过":
            continue
        ok, pct, margin, roll, is_certain = exam_margin(p, st, c, lv)
        tr_rk = (getattr(p, "exam_train_ranks", {}) or {}).get(c, 0)
        tr_sk = (getattr(p, "exam_train", {}) or {}).get(c, []) if tr_rk else []
        fl = [f"{STATS[i]} {o}→{n}" for i, o, n in lifts.get(st, [])]
        sk_det = _exam_skill_details(p, c, lv, roll=round(roll, 2))
        exams.append({
            "step": st + 1,
            "lv": lv,
            "cls": c,
            "tier": _TIER.get(c, "中级"),
            "pct": pct,
            "curPct": sk_det["curPct"],
            "fullPct": sk_det["fullPct"],
            "minTrainRanks": sk_det["minTrainRanks"],
            "minPassPct": sk_det["minPassPct"],
            "minReqText": sk_det["minReqText"],
            "roll": round(roll, 2),
            "margin": margin,
            "isCertain": is_certain,
            "trainRanks": tr_rk,
            "trainSkills": list(tr_sk),
            "clsReq": sk_det["clsReq"],
            "recLv": sk_det["recLv"],
            "skillChecks": sk_det["skillChecks"],
            "skillSummary": sk_det["skillSummary"],
            "promoFloor": fl,
        })
    return exams


def _title_from_exams(exams: list[dict[str, Any]], skips: int) -> str:
    parts = [f"Lv{e['lv']} 考{e['cls']}" for e in exams]
    if skips:
        parts.append(f"跳过 {skips} 次")
    return " + ".join(parts) if parts else "不考新职业"


def _pack_option(
    opt_id: str,
    tag: str,
    p: Any,
    acts: tuple[tuple[str, str], ...],
    stat_vec: tuple[int, ...] | list[int],
    stat_w: float,
    promo_floor_w: float,
    gold: int,
    train_ranks: int,
    mastery_levels: int,
    net: float,
    objective: float,
    baseline_summary: dict[str, Any],
    sl_warnings: list[dict[str, Any]] | None = None,
    marginals: list[dict[str, Any]] | None = None,
    summary_note: str = "",
) -> dict[str, Any]:
    skips = sum(1 for a, c in acts if a == "考试" and c == "跳过")
    exams = _describe_exams(p, acts)
    lifts = p.floor_lifts(acts)
    sv = list(stat_vec)
    bv = baseline_summary["statVec"]
    sdiff = [sv[i] - bv[i] for i in range(9)]
    end_lv = p.level + sum(1 for a, _ in acts if a == "升级")
    seeds_used = len(acts)
    base_acts = baseline_summary.get("acts")
    base_end_lv = baseline_summary.get("endLevel", end_lv)
    base_seeds = baseline_summary.get("seeds", seeds_used)
    seed_diff_list: list[str] = []
    seed_diff_detail: dict[str, Any] | None = None
    extra_seeds: list[dict[str, Any]] = []
    level_diff = 0
    if opt_id != "old_baseline" and base_acts is not None:
        from compare import comparison_fields
        cf = comparison_fields(p, acts, base_acts, "此方案", "旧路线")
        level_diff = cf["levelDiff"]
        extra_seeds = cf["extraSeeds"]
        seed_diff_list = cf["seedDiff"]
        seed_diff_detail = cf["seedDiffDetail"]

    if opt_id == "old_baseline":
        scope_text = f"同 {seeds_used} 颗乱数（到 Lv{end_lv} · 升 {end_lv - p.level} 级 · 跳 {skips} 次 · 当前基准）"
    elif seeds_used == base_seeds and not seed_diff_list:
        scope_text = f"同 {seeds_used} 颗乱数（同到 Lv{end_lv} · 升 {end_lv - p.level} 级，与旧路线消耗相同乱数）"
    elif seeds_used == base_seeds and end_lv == base_end_lv:
        scope_text = f"同 {seeds_used} 颗乱数（同到 Lv{end_lv} · 升 {end_lv - p.level} 级，考试/跳过乱数差异 {len(seed_diff_list)} 处）"
    else:
        base_skips = sum(1 for a, c in (base_acts or ()) if a == "考试" and c == "跳过")
        scope_text = f"同到 Lv{end_lv}（同样升 {end_lv - p.level} 级）· 本方案用 {seeds_used} 乱数（跳 {skips} 次）vs 旧路线用 {base_seeds} 乱数（跳 {base_skips} 次）"

    return {
        "id": opt_id,
        "tag": tag,
        "title": _title_from_exams(exams, skips),
        "summaryNote": summary_note,
        "scopeText": scope_text,
        "seedsUsed": seeds_used,
        "baselineEndLevel": base_end_lv,
        "baselineSeedsUsed": base_seeds,
        "levelDiff": level_diff,
        "extraSeeds": extra_seeds,
        "seedDiff": seed_diff_list,
        "seedDiffDetail": seed_diff_detail,
        "exams": exams,
        "skips": skips,
        "endLevel": end_lv,
        "statVec": sv,
        "rawPoints": sum(sv),
        "statWeighted": round(stat_w, 1),
        "promoFloorWeighted": round(promo_floor_w, 1),
        "promoFloorDetails": _fmt_promo_lifts(lifts),
        "gold": gold,
        "trainRanks": train_ranks,
        "masteryLevels": mastery_levels,
        "net": round(net, 1),
        "objective": round(objective, 2),
        "slWarnings": sl_warnings or [],
        "marginals": marginals or [],
        "diffVsBaseline": {
            "seeds": max(seeds_used, base_seeds),
            "endA": end_lv,
            "endB": base_end_lv,
            "levelDiff": level_diff,
            "extraSeeds": extra_seeds,
            "statDiff": sdiff,
            "statDiffText": _fmt_stat_diff(sdiff),
            "pts": sum(sv) - baseline_summary["rawPoints"],
            "statW": round(stat_w - baseline_summary["statWeighted"], 1),
            "promoFloorW": round(promo_floor_w - baseline_summary["promoFloorWeighted"], 1),
            "gold": gold - baseline_summary["gold"],
            "trainRanks": train_ranks - baseline_summary["trainRanks"],
            "masteryLevels": mastery_levels - baseline_summary["masteryLevels"],
            "net": round(net - baseline_summary["net"], 1),
        },
    }


def _pack_evaluated(
    opt_id: str,
    tag: str,
    p: Any,
    ev: EvaluatedPlan,
    baseline_summary: dict[str, Any],
    marginals: list[dict[str, Any]] | None = None,
    summary_note: str = "",
) -> dict[str, Any]:
    b = ev.breakdown
    warns = [
        {
            "step": w.step + 1,
            "level": w.level,
            "cls": w.cls,
            "estPct": w.est_pct,
            "roll": w.roll,
            "margin": w.margin,
            "message": w.message,
        }
        for w in ev.sl_warnings
    ]
    return _pack_option(
        opt_id=opt_id,
        tag=tag,
        p=p,
        acts=ev.actions,
        stat_vec=b.stat_vector,
        stat_w=b.stat_weighted + b.physique_bonus,
        promo_floor_w=b.promo_floor_weighted,
        gold=b.gold,
        train_ranks=b.train_ranks,
        mastery_levels=b.mastery_levels,
        net=b.net_without_mastery,
        objective=b.objective,
        baseline_summary=baseline_summary,
        sl_warnings=warns,
        marginals=marginals,
        summary_note=summary_note,
    )


_PROPOSAL_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/compare.py",
    "modules/route/config_loader.py",
    "modules/route/objective.py",
    "modules/route/two_stage_planner.py",
    "modules/route/choice_builder.py",
    "config/character_tiers.json",
)


def _build_char_proposal(
    name: str,
    tiers_data: dict[str, Any],
    current_lord: str,
    confirmed_set: set[str],
    confirmed_baseline_set: set[str],
    precomputed: tuple[Any, Any] | None = None,
) -> dict[str, Any]:
    import timing
    ct = get_character_tier(name, tiers_data)
    tier = R.tier_of(name)
    pol = DEFAULT_TIER_POLICIES[tier]
    _, lv = R.current_state(name)
    target = min(R.HORIZON_MAX_LEVEL, max(R.HORIZON_MIN_LEVEL, lv + R.HORIZON_MIN_STEPS))

    # 1) 旧基准路线（当前 golden 基线）：若 route/service.py 已算好则直接复用，冷构建也不重复跑 plan_all
    if precomputed is not None:
        p_old, old_plan = precomputed
    else:
        with timing.timed("choice_builder.old_baseline"):
            p_old = R.make_planner(name, target)
            plans, k = plan_all(p_old, R.MAX_EXAMS)
            old_plan = plans[k]
    old_acts = tuple((r.action, r.cls) for r in old_plan.rows)
    old_lifts = p_old.floor_lifts(old_acts)
    old_fl_g = [0] * 9
    for ls in old_lifts.values():
        for i, o, n in ls:
            old_fl_g[i] += n - o
    old_g = [0] * 9
    for r in old_plan.rows:
        if r.action == "升级":
            old_g = [a + b for a, b in zip(old_g, r.gains)]
    old_tot_g = [a + b for a, b in zip(old_g, old_fl_g)]
    old_fl_w = sum(p_old.weights[i] * old_fl_g[i] for i in range(9))
    old_gold = sum(
        p_old.permit_gold["初级"] if c == "跳过" else p_old.permit_gold.get(_TIER.get(c, "中级"), 500)
        for a, c in old_acts
        if a == "考试"
    )
    old_tr = p_old.train_ranks(old_acts)
    old_net = p_old.plan_net(old_acts, old_plan.total, old_gold)
    old_exam_set = {c for a, c in old_acts if a == "考试" and c != "跳过"}
    old_mastery = sum(1 for a, c in old_acts if a == "升级" and c in old_exam_set)
    old_obj = old_net + old_mastery * pol.mastery_pts_per_lv

    baseline_summary = {
        "acts": old_acts,
        "endLevel": p_old.level + sum(1 for a, _ in old_acts if a == "升级"),
        "seeds": len(old_acts),
        "statVec": old_tot_g,
        "rawPoints": sum(old_tot_g),
        "statWeighted": float(old_plan.total),
        "promoFloorWeighted": float(old_fl_w),
        "gold": old_gold,
        "trainRanks": old_tr,
        "masteryLevels": old_mastery,
        "net": float(old_net),
    }

    # 2) 新纯以终为始两阶段规划（严格与基准对齐至同一终点等级 baseline_summary["endLevel"] 且总消耗乱数不超过 baseline_summary["seeds"]）
    with timing.timed("choice_builder.two_stage"):
        p_new, _ = prepare_goal_first_planner(name, target)
        res = plan_two_stage(
            p_new,
            tier,
            include_timing_matrix=False,
            target_level=baseline_summary["endLevel"],
            max_seeds=baseline_summary["seeds"],
        )
    best = res.best

    def _exam_lv_sig(acts_seq):
        sig, cur_l = [], lv
        for a_i, c_i in acts_seq:
            if a_i == "升级":
                cur_l += 1
            elif a_i == "考试" and c_i != "跳过":
                sig.append((cur_l, c_i))
        return sig

    old_skips = sum(1 for a, c in old_acts if a == "跳过" or c == "跳过")
    same_as_old = (
        _exam_lv_sig(best.actions) == _exam_lv_sig(old_acts)
        and list(best.breakdown.stat_vector) == old_tot_g
        and best.breakdown.skips == old_skips
        and best.breakdown.gold == baseline_summary["gold"]
        and best.breakdown.train_ranks == baseline_summary["trainRanks"]
        and (
            [(i, c) for i, (a, c) in enumerate(best.actions) if a == "考试" and c != "跳过"]
            == [(i, c) for i, (a, c) in enumerate(old_acts) if a == "考试" and c != "跳过"]
            or not best.sl_warnings
        )
    )

    from compare import comparison_fields
    marginals_packed = []
    for m in res.marginal_gains:
        ub = p_new.class_usage_breakdown(best.actions, m.cls)
        cf_m = (
            comparison_fields(p_new, best.actions, m.sub_actions, f"考{m.cls}", f"不考{m.cls}")
            if m.sub_actions
            else {
                "seeds": m.seeds,
                "endA": m.end_best,
                "endB": m.end_sub,
                "levelDiff": m.end_best - m.end_sub,
                "extraSeeds": [],
                "seedDiff": [],
                "seedDiffDetail": None,
            }
        )
        marginals_packed.append({
            "cls": m.cls,
            "isRequired": m.is_required,
            "usedLevels": m.used_levels,
            "strictUsedLevels": ub["strict"],
            "tiedUsedLevels": ub["tied"],
            "endBest": m.end_best,
            "endSub": m.end_sub,
            "statDiff": list(m.delta_stat_vector),
            "statDiffText": _fmt_stat_diff(m.delta_stat_vector),
            "deltaPts": m.delta_pts,
            "deltaStatW": round(m.delta_stat_w, 1),
            "deltaPromoFloorW": round(m.delta_promo_floor_w, 1),
            "deltaGold": m.delta_gold,
            "deltaTrainRanks": m.delta_train_ranks,
            "deltaMasteryLv": m.delta_mastery_lv,
            "deltaNet": round(m.delta_net, 1),
            "deltaObjective": round(m.delta_objective, 2),
            **cf_m,
        })

    options: list[dict[str, Any]] = []
    if same_as_old:
        options.append(
            _pack_evaluated(
                "new_best",
                "新旧完全一致",
                p_new,
                best,
                baseline_summary,
                marginals=marginals_packed,
                summary_note="新纯目标函数与当前路线结果完全一致，无需改动。",
            )
        )
        default_pick: str | None = "new_best"
        status = "identical"
    else:
        is_confirmed = name in confirmed_set
        is_confirmed_base = name in confirmed_baseline_set
        best_tag = (
            "新最优（已确认默认）"
            if is_confirmed
            else ("新最优（⚠️ 需提前 S/L 实测）" if best.sl_warnings else "新最优（纯以终为始）")
        )
        base_opt = _pack_option(
            opt_id="old_baseline",
            tag="当前执行路线（已拍板确认）" if is_confirmed_base else "保留旧路线",
            p=p_old,
            acts=old_acts,
            stat_vec=old_tot_g,
            stat_w=float(old_plan.total),
            promo_floor_w=float(old_fl_w),
            gold=old_gold,
            train_ranks=old_tr,
            mastery_levels=old_mastery,
            net=float(old_net),
            objective=float(old_obj),
            baseline_summary=baseline_summary,
            summary_note="已拍板确认并写入主规划器的执行路线。" if is_confirmed_base else "当前页面正在执行的旧规划器基准路线。",
        )
        new_opt = _pack_evaluated(
            "new_best",
            best_tag,
            p_new,
            best,
            baseline_summary,
            marginals=marginals_packed,
            summary_note="按统一目标函数 J(π) 算出的全局最优路线。",
        )
        if is_confirmed_base:
            options.append(base_opt)
            options.append(new_opt)
        else:
            options.append(new_opt)
        if res.safe_fallback is not None and res.safe_fallback.exam_at != best.exam_at:
            options.append(
                _pack_evaluated(
                    "safe_fallback",
                    "稳过备选（无需赌公式）",
                    p_new,
                    res.safe_fallback,
                    baseline_summary,
                    summary_note="若提前 S/L 实测不通过并校准公式后，自动切换的稳过次优路线。",
                )
            )
        if not is_confirmed_base:
            options.append(base_opt)
        if is_confirmed_base:
            default_pick = "old_baseline"
            status = "confirmed_default"
        elif is_confirmed:
            default_pick = "new_best"
            status = "confirmed_default"
        else:
            default_pick = None
            status = "pending"

    return {
        "name": name,
        "isLord": name == current_lord,
        "tier": tier,
        "strengthTier": ct["strengthTier"],
        "pserTier": ct["pserTier"],
        "redditTier": ct["redditTier"],
        "redditRank": ct["redditRank"],
        "role": ct["role"],
        "defaultPriority": ct["defaultPriority"],
        "priorityNote": ct["priorityNote"],
        "level": lv,
        "target": target,
        "seeds": p_new.n_seeds,
        "weights": list(p_new.weights),
        "curSkills": dict((R.shot(name) or {}).get("skills", {})),
        "defaultPick": default_pick,
        "status": status,  # identical | confirmed_default | pending
        "options": options,
    }


def build_route_proposals(precomputed_baselines: dict[str, tuple[Any, Any]] | None = None) -> list[dict[str, Any]]:
    """生成全员交互式候选方案对照（含 9 项具体能力差、转职保底明细、边际收益与 S/L 预警），支持按角色缓存与基准复用。"""
    import rng_cache
    proposals: list[dict[str, Any]] = []
    tiers_data = load_character_tiers()
    current_lord = get_current_lord()
    confirmed_set = _load_confirmed_new_best()
    confirmed_baseline_set = _load_confirmed_baseline()

    for name in R.ORDER:
        if name not in R.OWNED:
            continue
        pre = (precomputed_baselines or {}).get(name)
        extra = {
            "confirmed": name in confirmed_set,
            "confirmedBase": name in confirmed_baseline_set,
            "lord": current_lord,
        }
        pr = rng_cache.cached_char_build(
            "route_proposals",
            name,
            _PROPOSAL_CODE_FILES,
            lambda n=name, pr_pre=pre: _build_char_proposal(
                n, tiers_data, current_lord, confirmed_set, confirmed_baseline_set, precomputed=pr_pre
            ),
            extra_inputs=extra,
        )
        proposals.append(pr)

    proposals.sort(key=lambda pr: char_sort_key(pr["name"], pr["tier"], pr["strengthTier"], current_lord=current_lord))
    return proposals
