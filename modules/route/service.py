"""路线规划 · 数据服务层（纯数据生成，彻底与 HTML 模板解耦）。

负责将规划器结果与辅助 JSON（detail / summary / choices / plan45 / longview / options / reasons / decisions）
组装为干净、结构化的 route.json，供独立前端动态加载，不接触任何 HTML 字符串或 DOM。
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))

from fe_growth import STATS, exam_roll, level_up  # noqa: E402
from planner import _TIER, _TIER_RANK, plan_all, score  # noqa: E402
import rng_cache  # noqa: E402
import run_plans as R  # noqa: E402
import timing  # noqa: E402
from modules.character_tiers import char_sort_key, get_character_tier, get_current_lord, load_character_tiers  # noqa: E402
from modules.event_log import (  # noqa: E402
    DEFAULT_PROFILE_ID,
    EVENT_LOG_SCHEMA_VERSION,
    SOURCE_CLIENT,
    SOURCE_SERVER,
    write_server_event_log,
)
from .audit_builder import build_growth_audit_data  # noqa: E402
from .choice_builder import _exam_skill_details, build_route_proposals  # noqa: E402
from .config_loader import load_route_config, native_classes_of  # noqa: E402

_SERVICE_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/compare.py",
    "modules/route/service.py",
    "modules/route/choice_builder.py",
)


def gain_names(g: list[int] | tuple[int, ...]) -> list[str]:
    return [STATS[i] + ("" if v == 1 else f"+{v}") for i, v in enumerate(g) if v]


def _raw_train_ranks(p: Any) -> dict[str, int]:
    """返回角色对各职业的真实技能差距总段数（兼容 P0/P1 训练开启与 P2 训练关闭两种 Planner 状态）。"""
    out: dict[str, int] = {}
    req_map = getattr(p, "exam_req", None) or {}
    for cls, req in req_map.items():
        if req and len(req) >= 2:
            out[cls] = int(req[1])
    ranks_map = getattr(p, "exam_train_ranks", None) or {}
    for cls, rk in ranks_map.items():
        out[cls] = int(rk)
    return out


def step_routes(name: str, p: Any, step: int, lv: int, have: list[str], cur_str: int | None = None) -> dict[str, Any]:
    """每一级的四种走法（正常/转职/考试/跳过），Lv32+（R.ADV_EXAM_MIN_LEVEL）自动纳入可考上级职业，使用精确 exam_ok 避免浮点舍入偏差。"""
    roll = round(p.exam_value(step), 2)
    exam_pool = list(p.exam_options)
    if lv >= R.ADV_EXAM_MIN_LEVEL:
        for adv_cls in R.ADV_CLASSES.get(name, []):
            if adv_cls not in exam_pool:
                exam_pool.append(adv_cls)
    exams = []
    train_map = getattr(p, "exam_train", {}) or {}
    tr_ranks = _raw_train_ranks(p)
    have_t = tuple(have)
    for cls in exam_pool:
        if cls in have:
            continue
        pct = p.exam_pct(cls, lv)
        sk_det = _exam_skill_details(p, cls, lv, roll=roll)
        cur_pct = sk_det["curPct"] if sk_det else pct
        tr_list = list(train_map.get(cls) or [])
        sc = p.score_at(step, lv, cls, cur_str, have_t)[0]
        tier = _TIER.get(cls, "中级")
        exams.append({
            "cls": cls,
            "tier": tier,
            "pct": pct,
            "curPct": cur_pct,
            "train": tr_list,
            "trainRanks": int(tr_ranks.get(cls, 0)),
            "pass": None if pct is None else p.exam_ok(step, cls, lv),
            "s": sc,
        })
    exams.sort(key=lambda e: (
        e["pass"] is not True,
        -_TIER_RANK.get(e["tier"], 0),
        not (e["curPct"] is not None and e["curPct"] > roll),
        int(e.get("trainRanks", 0)),
        -(e["curPct"] if e["curPct"] is not None else -1),
        -(e["pct"] if e["pct"] is not None else -1),
        e["cls"],
    ))
    fut = [max(p.result(j, lv, c)[0] for c in have) for j in range(step + 1, step + 16)]
    return {
        "roll": roll,
        "exams": exams,
        "avg10": round(sum(fut[:10]) / 10, 1),
        "avg15": round(sum(fut) / 15, 1),
        "thr": round(p.skip_threshold, 1),
    }


def grouped_options(
    name: str,
    seed: int,
    level: int,
    classes: list[str],
    have: list[str],
    w: list[int],
    train_ranks: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """这一步种子下每个职业的加点，加点完全相同的并成一组；组内按已有优先、阶级降序、所需训练段数升序排列。"""
    have_set = set(have)
    have_idx = {c: i for i, c in enumerate(have)}
    tr_map = train_ranks or {}
    groups: dict[tuple[int, ...], list[str]] = {}
    for cls in classes:
        try:
            g = tuple(level_up(seed, R.data.growth(name, cls, level), 2).gains)
        except Exception:
            continue
        groups.setdefault(g, []).append(cls)
    out = []
    for g, cs in groups.items():
        cs_sorted = sorted(
            cs,
            key=lambda c: (
                0 if c in have_set else 1,
                -_TIER_RANK.get(_TIER.get(c, ""), 0),
                have_idx[c] if c in have_set else int(tr_map.get(c, 0)),
                c,
            ),
        )
        out.append({
            "classes": cs_sorted,
            "owned": [c in have_set for c in cs_sorted],
            "gains": gain_names(g),
            "cnt": sum(g),
            "score": score(g, w),
        })
    out.sort(key=lambda o: (-o["score"], -o["cnt"]))
    return out


def _load_json(name: str, default: Any = None) -> Any:
    path = RNG_DIR / name
    if not path.exists():
        return {} if default is None else default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def build_rules_meta(cfg: Any, tiers_data: dict[str, Any] | None = None) -> dict[str, Any]:
    """把当前生效的规则元数据导出给前端说明区，避免 HTML 模板硬编码过时规则。"""
    p0_list = [n for n in cfg.order if n in cfg.p0]
    p1_list = [n for n in cfg.order if n in cfg.p1]
    p2_list = [n for n in cfg.order if n in cfg.p2]
    p3_list = [n for n in cfg.order if n in cfg.p3]
    td = tiers_data if tiers_data is not None else load_character_tiers()
    return {
        "shotKey": cfg.shot_key,
        "renown": cfg.renown,
        "tiers": {"P0": p0_list, "P1": p1_list, "P2": p2_list, "P3": p3_list},
        "skipRule": cfg.skip_rule,
        "p3Weight5Rule": dict(cfg.p3_weight5_rule),
        "p2Weight5Rule": dict(cfg.p3_weight5_rule),
        "badExamRule": dict(cfg.bad_exam_rule),
        "dynamicStrWeightRule": dict(cfg.dynamic_str_weight_rule),
        "lockStrWeight": [n for n in cfg.order if n in cfg.lock_str_weight],
        "advExamMinLevel": cfg.adv_exam_min_level,
        "advEarlyTimingRule": dict(cfg.adv_early_timing_rule),
        "balanceRule": {
            "minWeight": 4,
            "gap": 3,
            "step": 0.5,
            "transferPerPt": 0.25,
            "clamp": [4, 5],
            "tiebreakRule": "职业阶级（上级 > 中级 > 初级 > 基础）→ 必考职业 → 角色优先序",
        },
        "permitGold": cfg.permit_gold,
        "examPassInventory": cfg.exam_pass_inventory,
        "trainAllowed": cfg.train_allowed,
        "trainCase": cfg.train_case,
        "requireMidRule": True,
        "balanceMinWeight": 4,
        "horizonMaxLevel": cfg.horizon_max_level,
        "stopOnBadAtOrAfter": cfg.stop_on_bad_at_or_after,
        "p0IgnoreGold": not cfg.gold_per_pt.get("P0") or cfg.gold_per_pt.get("P0") <= 0,
        "characterTierSource": td.get("source", ""),
        "characterTierScale": td.get("scale", []),
        "priorityLinkNote": td.get("priorityLinkNote", ""),
        "currentLord": get_current_lord(),
        "eventLogSchema": {
            "schemaVersion": EVENT_LOG_SCHEMA_VERSION,
            "defaultProfileId": DEFAULT_PROFILE_ID,
            "sources": {
                SOURCE_SERVER: "服务器端数据更改",
                SOURCE_CLIENT: "网页本地更改",
            },
        },
    }


def build_p2_w5_notices(name: str, p: Any, plan: Any) -> dict[str, Any] | None:
    """为 P3 角色生成权重 5 能力成本规则告知数据（继承原 P2 规则；纯只读分析，不修改任何全局/规划器状态）：
      - activeRuleSkips     : 本次因「0 权 5 能力且纯分 ≤ skipZeroW5Cap」触发跳过或衔接 Lv34 上级停靠的步骤；
      - trainedCandidates   : 需额外练技能（trainRanks > 0）才能考过、但可在主线或 Lv32~45 上级窗口增加权重 5 能力的职业
                              （P3 按规则不自动训练，特此告知所需技能段数、手形金币与具体加点等级）；
      - zeroTrainTradeoffs  : 0 训即可考（免手形金币扣分）、能在未来步骤增加权重 5 能力，但因同乱数考试本身会少升 1 级
                              而未自动采纳的取舍候选（同时给出同乱数差与同等级差，交给用户决定）。
    """
    rule = getattr(p, "p2_weight5_rule", None)
    if not rule or not rule.get("enabled", True) or not rule.get("notifyTrainedW5Options", True):
        return None
    if R.tier_of(name) != "P3":
        return None

    min_w = int(rule.get("minWeight", 5))
    w5_idx = [i for i, v in enumerate(p.weights) if v >= min_w]
    if not w5_idx:
        return None
    w5_stats = [STATS[i] for i in w5_idx]

    # 1) 汇总已触发的 P3 0权5低分跳过（含衔接 Lv34 上级停靠的 stop_adv）
    why = getattr(plan, "why", None) or {}
    active_skips: list[dict[str, Any]] = []
    seen_skip_steps: set[int] = set()
    for r in plan.rows:
        if r.action != "升级" and r.cls == "跳过" and (why.get(r.step) or {}).get("p2_w5_skip"):
            seen_skip_steps.add(r.step)
            wi = why.get(r.step) or {}
            active_skips.append({
                "step": r.step + 1,
                "lv": r.level_at,
                "roll": round(p.exam_value(r.step), 2),
                "origScore": wi.get("s"),
                "origGains": list(wi.get("gains") or []),
                "kind": "skip",
                "gold": int(R.PERMIT_GOLD.get("初级", 300)),
            })
    sa = getattr(plan, "stop_adv", None)
    if sa and sa.get("step") is not None and sa["step"] not in seen_skip_steps:
        if (why.get(sa["step"]) or {}).get("p2_w5_skip"):
            active_skips.append({
                "step": int(sa["step"]) + 1,
                "lv": sa.get("lv"),
                "roll": sa.get("roll"),
                "origScore": sa.get("s"),
                "origGains": list(sa.get("gains") or []),
                "kind": "stop_adv",
                "gold": 0,
            })

    # 2) 扫描主路线窗口 + 延伸至 Lv45 窗口的未拥有候选职业（含初/中级 + 迪线第 1 部可开上级）
    base_acts = list(plan.raw_actions)
    S_main = len(base_acts)
    scheduled_exams = {c for a, c in base_acts if a == "考试" and c not in (None, "跳过")}
    owned_end = list(dict.fromkeys(list(p.owned) + list(scheduled_exams)))
    owned_end_set = set(owned_end)

    p2_adv_allowed = R.p2_allowed_adv_classes(name)
    p2_adv_set = set(p2_adv_allowed) if p2_adv_allowed is not None else None

    part1_adv = [
        c for c in R.ADV_CLASSES.get(name, [])
        if c not in owned_end_set
        and R.is_part1_dietrich_adv(c)
        and (p2_adv_set is None or c in p2_adv_set)
    ]
    cand_pool = list(dict.fromkeys(
        [
            c for c in p.exam_options
            if c not in owned_end_set
            and (p2_adv_set is None or _TIER_RANK.get(_TIER.get(c, ""), 0) < 3 or c in p2_adv_set)
        ]
        + part1_adv
    ))

    # 预先计算主线步及延伸至 Lv45 步的 (step, lv, roll, base_cls, base_sc, base_g, window)
    timeline: list[tuple[int, int, float, str, int, tuple[int, ...], str]] = []
    lv_cur = p.level
    have_walk = list(p.owned)
    for st, (a, cls_act) in enumerate(base_acts):
        rl = round(p.exam_value(st), 2)
        if a == "升级":
            sc_b, g_b = p.result(st, lv_cur, cls_act)
            timeline.append((st, lv_cur, rl, cls_act, sc_b, g_b, "main"))
            lv_cur += 1
        else:
            if cls_act not in (None, "跳过") and cls_act not in have_walk:
                have_walk.append(cls_act)
    st_ext = S_main
    while lv_cur < 45 and st_ext < S_main + 24:
        rl = round(p.exam_value(st_ext), 2)
        best_o = max(have_walk, key=lambda oc: (p.result(st_ext, lv_cur, oc)[0], sum(p.result(st_ext, lv_cur, oc)[1])))
        sc_b, g_b = p.result(st_ext, lv_cur, best_o)
        timeline.append((st_ext, lv_cur, rl, best_o, sc_b, g_b, "l45"))
        lv_cur += 1
        st_ext += 1

    raw_now = list(p.raw_stats) if getattr(p, "raw_stats", None) else None
    trained_cands: list[dict[str, Any]] = []
    zero_train_tradeoffs: list[dict[str, Any]] = []
    adv_min_lv = int(getattr(R, "ADV_EXAM_MIN_LEVEL", 32))

    from planner import exam_rate  # noqa: E402

    for cls in cand_pool:
        tier = _TIER.get(cls, "中级")
        is_adv = _TIER_RANK.get(tier, 0) >= 3
        req = R.exam_req(name, cls)
        tr_ranks = int(req[1]) if req else 0
        tr_skills = list(R.train_need(name, cls) or [])
        gold_cls = int(R.PERMIT_GOLD.get(tier, 500))
        rec_lv = int(req[0]) if req else (35 if is_adv else 20)

        # 检查是否存在早于增益步的可通过考试位（训练后按 0 段差距算，0 训按实际差距 0 算）
        w5_steps: list[dict[str, Any]] = []
        for st, lv_t, rl_t, base_cls, sc_b, g_b, win in timeline:
            if is_adv and lv_t < adv_min_lv:
                continue
            sc_u, g_u = p.result(st, lv_t, cls)
            gain_w5 = [STATS[i] for i in w5_idx if g_u[i] > g_b[i]]
            lose_w5 = [STATS[i] for i in w5_idx if g_u[i] < g_b[i]]
            if len(gain_w5) > len(lose_w5) and sc_u > sc_b:
                # 确认在此步之前至少存在 1 个可通过的考试步（不能是第 0 步无前序步）
                if st == 0:
                    continue
                can_pass_before = False
                for st_p in range(st):
                    lv_p = p.level + sum(1 for s_x, l_x, *_ in timeline if s_x < st_p)
                    if is_adv and lv_p < adv_min_lv:
                        continue
                    pct_p = exam_rate(lv_p - rec_lv, 0)
                    if p.exam_value(st_p) < pct_p:
                        can_pass_before = True
                        break
                if not can_pass_before:
                    continue
                w5_steps.append({
                    "step": st + 1,
                    "lv": lv_t,
                    "gainsW5": gain_w5,
                    "dScore": int(sc_u - sc_b),
                    "window": win,
                })

        # 检查转职保底是否直接抬升权重 5 能力
        fl_w5: list[str] = []
        fl_vec = R.FLOORS.get(cls)
        if raw_now and fl_vec:
            for i in w5_idx:
                if fl_vec[i] > raw_now[i]:
                    fl_w5.append(f"{STATS[i]} {raw_now[i]}→{fl_vec[i]}")

        if not w5_steps and not fl_w5:
            continue

        main_hits = [x for x in w5_steps if x["window"] == "main"]
        scope = "主路线窗口" if main_hits else f"Lv{adv_min_lv}~45 上级窗口"
        entry = {
            "cls": cls,
            "tier": tier,
            "gold": gold_cls,
            "trainRanks": tr_ranks,
            "trainSkills": tr_skills,
            "scope": scope,
            "w5Steps": w5_steps,
            "promoFloorW5": fl_w5,
            "totalW5Pts": sum(len(x["gainsW5"]) for x in w5_steps) + len(fl_w5),
            "maxDScore": max((x["dScore"] for x in w5_steps), default=0),
        }

        if tr_ranks > 0:
            trained_cands.append(entry)
        elif main_hits:
            # 0 训且在主路线窗口内能增权 5，却未在等乱数窗口自动采纳（通常因考试占用 1 颗升级乱数少升 1 级）→ 附同乱数与同等级客观取舍
            trade_note = ""
            # 寻找最佳考试步（早于首个 main_hit，且损失分数最小）
            first_hit_st = main_hits[0]["step"] - 1
            best_ex = None
            for st_e in range(first_hit_st):
                if base_acts[st_e][0] != "升级":
                    continue
                lv_e = p.level + sum(1 for a_x, _ in base_acts[:st_e] if a_x == "升级")
                if is_adv and lv_e < adv_min_lv:
                    continue
                if p.exam_value(st_e) >= exam_rate(lv_e - rec_lv, 0):
                    continue
                sc_e, g_e = p.result(st_e, lv_e, base_acts[st_e][1])
                if best_ex is None or sc_e < best_ex[0]:
                    best_ex = (sc_e, st_e, lv_e, g_e)
            if best_ex is not None:
                sc_e, st_e, lv_e, g_e = best_ex
                gain_sum = sum(x["dScore"] for x in main_hits)
                lost_txt = "/".join(STATS[i] for i in range(9) if g_e[i])
                gain_w5_cnt = sum(len(x["gainsW5"]) for x in main_hits)
                gain_w5_names = "/".join(dict.fromkeys(st_nm for x in main_hits for st_nm in x["gainsW5"]))
                # 顺延 1 颗乱数（S_main）补齐同等级时的收益参考
                next_lv_sc = timeline[len([t for t in timeline if t[6] == "main"])][4] if len(timeline) > len([t for t in timeline if t[6] == "main"]) else None
                eq_lv_txt = (
                    f"；若按同等级补吃下 1 颗乱数则纯能力 {gain_sum - sc_e + next_lv_sc:+d} 分"
                    if next_lv_sc is not None
                    else ""
                )
                trade_note = (
                    f"0 训 {gold_cls}G（免金币扣分），但须在 S{st_e + 1}(Lv{lv_e}) 耗 1 颗乱数考入（原升 {lost_txt} {sc_e}分），"
                    f"换取后续 {len(main_hits)} 级多 +{gain_w5_cnt} {gain_w5_names}（+{gain_sum}分）：同 {S_main} 乱数少升 1 级（纯分 {gain_sum - sc_e:+d}）{eq_lv_txt}"
                )
                entry["tradeNote"] = trade_note
            zero_train_tradeoffs.append(entry)
        elif w5_steps or fl_w5:
            # Lv32~45 窗口内的 0 训涨权 5 候选（如伊欧 Lv32+ 卫士/荣光骑士 +魔防）
            gain_w5_names = "/".join(dict.fromkeys(st_nm for x in w5_steps for st_nm in x["gainsW5"]))
            lvs_txt = "/".join(f"Lv{x['lv']}" for x in w5_steps[:3])
            entry["tradeNote"] = f"0 训 {gold_cls}G（免金币扣分），在 {lvs_txt} 可多涨 +{gain_w5_names}（见 #l45 上级路线）"
            zero_train_tradeoffs.append(entry)

    trained_cands.sort(key=lambda x: (x["scope"] != "主路线窗口", -x["totalW5Pts"], x["trainRanks"], -x["maxDScore"], x["cls"]))
    zero_train_tradeoffs.sort(key=lambda x: (-x["totalW5Pts"], -x["maxDScore"], x["cls"]))

    return {
        "w5Stats": w5_stats,
        "skipZeroW5Cap": int(rule.get("skipZeroW5Cap", 6)),
        "waiveExamGoldOnW5Gain": bool(rule.get("waiveExamGoldOnW5Gain", True)),
        "allowExtraTraining": bool(rule.get("allowExtraTraining", False)),
        "advMustBePrimary": bool(rule.get("advMustBePrimary", True)),
        "activeRuleSkips": active_skips,
        "trainedCandidates": trained_cands,
        "zeroTrainTradeoffs": zero_train_tradeoffs,
    }



def _reasons_exams_spec(rm_entry: Any) -> list[list[Any]]:
    if not isinstance(rm_entry, dict):
        return []
    rt_entry = rm_entry.get("route")
    if not isinstance(rt_entry, dict):
        return []
    specs: list[list[Any]] = []
    for ex_r in rt_entry.get("exams") or []:
        tm_specs = [[tm_r.get("lv"), tm_r.get("roll")] for tm_r in (ex_r.get("timing") or [])]
        specs.append([ex_r.get("cls"), ex_r.get("lv"), ex_r.get("roll"), tm_specs])
    return specs


def _apply_reasons_cur_pct(rm_entry: Any, pct_list: list[dict[str, Any]]) -> None:
    if not isinstance(rm_entry, dict) or not pct_list:
        return
    rt_entry = rm_entry.get("route")
    if not isinstance(rt_entry, dict):
        return
    for ex_r, patch in zip(rt_entry.get("exams") or [], pct_list):
        if patch.get("curPct") is not None:
            ex_r["curPct"] = patch["curPct"]
        for tm_r, tm_cur in zip(ex_r.get("timing") or [], patch.get("timing") or []):
            if tm_cur is not None:
                tm_r["curPct"] = tm_cur


def _build_owned_char_plan_uncached(
    name: str,
    w: list[int],
    cur_cls_in: Any,
    rm_exams_spec: list[list[Any]],
    precomputed_baselines: dict[str, tuple[Any, Any]],
) -> dict[str, Any]:
    c: dict[str, Any] = {"steps": []}
    with timing.timed("route.char_plan_all"):
        p = R.make_planner(name, R.TARGET[name])
        plans, k = plan_all(p, R.MAX_EXAMS)
    p_exam_set = set(p.exam_options)
    plan = plans[k]
    precomputed_baselines[name] = (p, plan)
    c.update({
        "curSeed": int(p.seed_at(0)),
        "planFrom": p.level,
        "planTo": p.level + sum(r.action == "升级" for r in plan.rows),
        "seeds": p.n_seeds,
        "planTotal": plan.total,
        "exams": plan.exams,
        "thr": list(p.thresholds),
        "stopAdv": getattr(plan, "stop_adv", None),
    })

    # 多转一个中级对比 + 替换当前中级对比（统一拆分为「升级乱数能力差」与「额外考试耗掉的乱数」，附带技能训练差与推荐度排序）
    gpp = p.gold_per_pt
    tg = list(getattr(plan, "targets", []))
    base_acts = list(plan.raw_actions)
    base_net = p.plan_net(base_acts, plan.total, plan.gold)
    base_fl_lifts = p.floor_lifts(base_acts)
    base_fl_g = [0] * 9
    for ls_ in base_fl_lifts.values():
        for i_, o_, n_ in ls_:
            base_fl_g[i_] += n_ - o_
    base_ups = sum(1 for a_, _ in base_acts if a_ == "升级")
    g_old = [0] * 9
    for rr in plan.rows:
        if rr.action == "升级":
            g_old = [u + v for u, v in zip(g_old, rr.gains)]

    def _analyze_variant(cls_: str, new_acts: list[tuple[str, str]], new_total: int, new_gold: int, replaces: str = "") -> dict[str, Any]:
        ub_ = p.class_usage_breakdown(new_acts, cls_)
        used_ = ub_["used"]
        g_new, lv_o, lv_n = [0] * 9, p.level, p.level
        cs_o, cs_n = p.str_start, p.str_start
        hv_o, hv_n = list(p.owned), list(p.owned)
        same_up_diff = [0] * 9
        lost_items: list[str] = []
        gained_items: list[str] = []
        exam_loss_w = 0
        exam_loss_pts = 0
        for st_ in range(min(len(base_acts), len(new_acts))):
            ao, co = base_acts[st_]
            an, cn = new_acts[st_]
            go = list(p.result(st_, lv_o, co)[1]) if ao == "升级" else [0] * 9
            gn = list(p.result(st_, lv_n, cn)[1]) if an == "升级" else [0] * 9
            if an == "升级":
                g_new = [u + v for u, v in zip(g_new, gn)]
            if ao == "升级" and an == "升级":
                for i_ in range(9):
                    same_up_diff[i_] += gn[i_] - go[i_]
            elif ao == "升级" and an == "考试":
                sc_o = p.score_at(st_, lv_o, co, cs_o, tuple(hv_o))[0]
                g_txt = "/".join(STATS[i_] for i_ in range(9) if go[i_]) or "无"
                lost_items.append(f"第{st_+1}步 Lv{lv_o} 原用{co}升({g_txt}, -{sc_o}分)→改{cn}")
                exam_loss_w -= sc_o
                exam_loss_pts -= sum(go)
            elif ao == "考试" and an == "升级":
                sc_n = p.score_at(st_, lv_n, cn, cs_n, tuple(hv_n))[0]
                g_txt = "/".join(STATS[i_] for i_ in range(9) if gn[i_]) or "无"
                gained_items.append(f"第{st_+1}步 Lv{lv_n} 原{co}→改用{cn}升({g_txt}, +{sc_n}分)")
                exam_loss_w += sc_n
                exam_loss_pts += sum(gn)
            if ao == "升级":
                if cs_o is not None:
                    cs_o += go[1]
                lv_o += 1
            elif co and co != "跳过" and co not in hv_o:
                hv_o.append(co)
            if an == "升级":
                if cs_n is not None:
                    cs_n += gn[1]
                lv_n += 1
            elif cn and cn != "跳过" and cn not in hv_n:
                hv_n.append(cn)

        # 转职保底差并入升级纯能力差
        new_fl_lifts = p.floor_lifts(new_acts)
        new_fl_g = [0] * 9
        for ls_ in new_fl_lifts.values():
            for i_, o_, n_ in ls_:
                new_fl_g[i_] += n_ - o_
        fl_diff = [new_fl_g[i_] - base_fl_g[i_] for i_ in range(9)]
        up_diff_vec = [same_up_diff[i_] + fl_diff[i_] for i_ in range(9)]
        up_diff_w = sum(up_diff_vec[i_] * p.weights[i_] for i_ in range(9))
        up_diff_txt = "、".join(f"{STATS[i_]}{up_diff_vec[i_]:+d}" for i_ in range(9) if up_diff_vec[i_]) or "无能力差"

        new_ups = sum(1 for a_, _ in new_acts if a_ == "升级")
        levels_lost = base_ups - new_ups
        if not lost_items and not gained_items:
            exam_loss_txt = "0 消耗（未改变升级乱数）"
        else:
            parts_l = []
            if levels_lost > 0:
                parts_l.append(f"少升 {levels_lost} 级")
            elif levels_lost < 0:
                parts_l.append(f"多升 {-levels_lost} 级")
            else:
                parts_l.append("同升级数（乱数置换）")
            parts_l.extend(lost_items + gained_items)
            exam_loss_txt = "；".join(parts_l)

        dg = [(g_new[i_] + new_fl_g[i_]) - (g_old[i_] + base_fl_g[i_]) for i_ in range(9)]
        pts_r = "、".join(f"{STATS[i_]}{dg[i_]:+d}" for i_ in range(9) if dg[i_]) or "能力一样"

        raw_req = R.exam_req(name, cls_)
        tr_ranks = raw_req[1] if raw_req else 0
        tr_skills = R.train_need(name, cls_)
        tr_text = "、".join(tr_skills) if tr_skills else "已达标（0 段）"

        net_new = p.plan_net(new_acts, new_total, new_gold)
        # 若旧规划器未将 P1/P2 训练成本计入 p.exam_train_ranks，这里也补算真实训练成本用于排序与展示
        already_counted_tr = (getattr(p, "exam_train_ranks", {}) or {}).get(cls_, 0)
        extra_uncounted_tr = max(0, tr_ranks - already_counted_tr)
        dnet_raw = round(net_new - base_net, 1)
        dnet_real = round(dnet_raw - extra_uncounted_tr * p.TRAIN_PTS_PER_RANK, 1)

        if dnet_real > 0:
            rec_lv, rec_rk = "推荐", 3
        elif up_diff_w > 0 and dnet_real >= -10 and tr_ranks <= 2:
            rec_lv, rec_rk = "可考虑", 2
        else:
            rec_lv, rec_rk = "不推荐", 1

        from compare import comparison_fields
        lbl_v = f"改考{cls_}替{replaces}" if replaces else f"多考{cls_}"
        cf_v = comparison_fields(p, new_acts, base_acts, lbl_v, "现路线")

        return {
            "cls": cls_,
            "replaces": replaces,
            "endBase": p.level + base_ups,
            "endNew": p.level + new_ups,
            "total": new_total,
            "gold": new_gold,
            "dgold": new_gold - plan.gold,
            "net": round(net_new, 1),
            "dsc": new_total - plan.total,
            "dnet": dnet_raw,
            "dnetReal": dnet_real,
            "used": used_,
            "usedStrict": ub_["strict"],
            "usedTied": ub_["tied"],
            "diff": pts_r,
            "dpts": sum(dg),
            "upDiff": up_diff_txt,
            "upDiffPts": sum(up_diff_vec),
            "upDiffW": up_diff_w,
            "levelsLost": levels_lost,
            "examLoss": exam_loss_txt,
            "examLossW": exam_loss_w,
            "trainRanks": tr_ranks,
            "trainSkills": tr_skills,
            "trainText": tr_text,
            "recLevel": rec_lv,
            "_recRk": rec_rk,
            **cf_v,
        }

    mid_candidates = [x for x in p.exam_options if _TIER_RANK.get(_TIER.get(x, ""), 0) == 2 and x not in tg]
    mg = []
    sv_budget = getattr(p, "seed_budget", None)
    p.seed_budget = len(base_acts)
    try:
        with timing.timed("route.midGain_altMid"):
            for cls in mid_candidates:
                r = p.rule_run(tg + [cls], (cls,))
                if r is None or not any(a == "升级" and x == cls for a, x in r[0]):
                    continue
                mg.append(_analyze_variant(cls, list(r[0]), r[2], r[3]))
            mg.sort(key=lambda x: (-x["_recRk"], -x["dnetReal"], x["trainRanks"], -x["upDiffW"]))
            for row_ in mg:
                row_.pop("_recRk", None)
            c["midGain"] = mg[:8]

            # 替换当前单中级对比（例如杨界：只考牧师 vs 只考萨满巫师，不额外多考一场）
            alt_mid = []
            if len(tg) == 1 and _TIER_RANK.get(_TIER.get(tg[0], ""), 0) == 2:
                base_mid = tg[0]
                sv_ea = getattr(p, "exam_at", None)
                try:
                    for cls in mid_candidates:
                        p.exam_at = {k_: cls for k_, v_ in (sv_ea or {}).items() if v_ == base_mid} or None
                        r = p.rule_run([cls], (cls,))
                        if r is None or ("考试", cls) not in r[0]:
                            p.exam_at = None
                            r = p.rule_run([cls], (cls,))
                        if r is None or ("考试", cls) not in r[0]:
                            continue
                        alt_mid.append(_analyze_variant(cls, list(r[0]), r[2], r[3], replaces=base_mid))
                finally:
                    p.exam_at = sv_ea
                alt_mid.sort(key=lambda x: (-x["dnetReal"], x["trainRanks"], -x["dsc"]))
                for row_ in alt_mid:
                    row_.pop("_recRk", None)
            c["altMid"] = alt_mid[:6]
    finally:
        p.seed_budget = sv_budget

    c["planGold"], c["planNet"], c["targets"], c["gpp"] = plan.gold, round(base_net, 1), tg, round(gpp, 1)
    c["examWarn"] = plan.exams > 4
    c["p0"] = name in R.P0

    bal = []
    cs_bal = p.str_start
    hv_bal = list(R.OWNED[name])
    for r in plan.rows:
        note = getattr(r, "balance_note", "")
        bdet = getattr(r, "balance_detail", None)
        if r.action == "升级":
            if note:
                m = re.search(r"均衡：(.*)，所以用(\S+?)换(\S+?)（多 (.*?)、少 (.*?)）", note)
                if m:
                    why, pick, orig, more, less = m.groups()
                    hv_bal_t = tuple(hv_bal)
                    s1 = p.score_at(r.step, r.level_from, pick, cs_bal, hv_bal_t)[0]
                    s0 = p.score_at(r.step, r.level_from, orig, cs_bal, hv_bal_t)[0]
                    bal_entry: dict[str, Any] = {
                        "lv": f"Lv{r.level_from}→{r.level_from + 1}",
                        "pick": pick,
                        "orig": orig,
                        "more": more,
                        "less": less,
                        "why": why,
                        "dsc": s1 - s0,
                    }
                    if isinstance(bdet, dict):
                        for bk in ("rawWeightsText", "effWeightsText", "statsGapText", "balScorePick", "balScoreOrig", "isBalTie", "tieRule", "shortTag", "inlineExplain", "summary"):
                            if bk in bdet:
                                bal_entry[bk] = bdet[bk]
                    bal.append(bal_entry)
            if cs_bal is not None:
                cs_bal += r.gains[1]
        elif r.cls in p_exam_set and r.cls not in hv_bal:
            hv_bal.append(r.cls)
    c["balance"] = bal

    cur_cls = cur_cls_in
    stay = [0] * 9
    for i in range(p.n_seeds):
        _, g = p.result(i, p.level + i, cur_cls)
        stay = [a + b for a, b in zip(stay, g)]
    p0 = plans[0] if plans[0] is not None and plans[0].total > 0 else None
    best0 = None
    if p0:
        best0 = [0] * 9
        for r in p0.rows:
            if r.action == "升级":
                best0 = [a + b for a, b in zip(best0, r.gains)]

    seg: list[list[Any]] = []
    lv2 = p.level
    train_map_c = getattr(p, "exam_train", {}) or {}
    for r in plan.rows:
        if r.action == "升级":
            if seg and seg[-1][0] == "up" and seg[-1][1] == r.cls:
                seg[-1][3] = lv2 + 1
            else:
                seg.append(["up", r.cls, lv2, lv2 + 1])
            lv2 += 1
        else:
            real = r.cls in p_exam_set
            pc = p.exam_pct(r.cls, lv2) if real else None
            roll_seg = round(p.exam_value(r.step), 2)
            sk_seg = _exam_skill_details(p, r.cls, lv2, roll=roll_seg) if real else None
            seg.append([
                "exam",
                r.cls if real else "",
                roll_seg,
                pc,
                sk_seg["curPct"] if sk_seg else None,
                list(train_map_c.get(r.cls) or []) if real else [],
            ])

    have_, lv_, cs_, rows_ = list(R.OWNED[name]), p.level, p.str_start, []
    for r in plan.rows:
        rows_.append((r, lv_, list(have_), cs_))
        if r.action == "升级":
            if cs_ is not None:
                cs_ += r.gains[1]
            lv_ += 1
        elif r.cls in p_exam_set and r.cls not in have_:
            have_.append(r.cls)
    for x in seg:
        if x[0] != "exam" or not x[1]:
            continue
        cls_ = x[1]
        cur_p_seg, tr_seg = x[4], x[5]
        del x[4:6]
        n_use, dg, dsc = 0, [0] * 9, 0
        for r, lvr, hv, csr in rows_:
            if r.action == "升级" and r.cls == cls_:
                alts = [k_ for k_ in hv if k_ != cls_]
                if not alts:
                    continue
                hv_t = tuple(hv)
                alt = max(alts, key=lambda k_: p.score_at(r.step, lvr, k_, csr, hv_t)[0])
                ga = p.result(r.step, lvr, alt)[1]
                n_use += 1
                dg = [u + v - w_ for u, v, w_ in zip(dg, r.gains, ga)]
                dsc += r.score - p.score_at(r.step, lvr, alt, csr, hv_t)[0]
        ub_seg = p.class_usage_breakdown(plan.raw_actions, cls_)
        txt = "、".join(f"{STATS[i]}{dg[i]:+d}" for i in range(9) if dg[i]) or "能力一样"
        x.extend([n_use, txt, dsc, ub_seg["strict"], ub_seg["tied"], cur_p_seg, tr_seg])
    use_info = {x[1]: x[4:9] for x in seg if x[0] == "exam" and x[1] and len(x) > 4}

    # 为 reasons_map 中每场考试与时机对比补充当前不练成功率 curPct（返回纯补丁便于按角色缓存）
    reasons_cur_pct: list[dict[str, Any]] = []
    for ex_spec in rm_exams_spec:
        ex_cls, ex_lv, ex_roll, tm_specs = ex_spec
        ex_cur = None
        if ex_cls and ex_lv is not None:
            sk_r = _exam_skill_details(p, ex_cls, ex_lv, roll=ex_roll)
            if sk_r:
                ex_cur = sk_r["curPct"]
        tm_curs = []
        for tm_lv, tm_roll in tm_specs:
            tm_cur = None
            if ex_cls and tm_lv is not None:
                sk_t = _exam_skill_details(p, ex_cls, tm_lv, roll=tm_roll)
                if sk_t:
                    tm_cur = sk_t["curPct"]
            tm_curs.append(tm_cur)
        reasons_cur_pct.append({"curPct": ex_cur, "timing": tm_curs})

    c["route"] = seg
    c["trend"] = {"cur": cur_cls, "n": p.n_seeds, "stay": stay, "best0": best0}
    c["planTotal"] = plan.total
    c["tier"] = R.tier_of(name)
    c["str0"] = p.str_start
    c["dynamicStrRule"] = dict(R.DYNAMIC_STR_WEIGHT_RULE)
    c["lockStrWeight"] = bool(getattr(p, "lock_str_weight", False))
    c["tieOrder"] = list(p.tiebreak)
    c["required"] = list(p.required)
    p2_notice = build_p2_w5_notices(name, p, plan)
    if p2_notice is not None:
        c["p3W5Notice"] = p2_notice
        c["p2W5Notice"] = p2_notice

    have = list(R.OWNED[name])
    raw_cur = list(p.raw_stats) if getattr(p, "raw_stats", None) else None
    floors_map = getattr(p, "floors", None) or {}
    tr_ranks_step = _raw_train_ranks(p)
    lv = p.level
    cur_str_step = p.str_start
    for r in plan.rows:
        exam = r.action != "升级"
        adv_step = list(R.ADV_CLASSES.get(name, [])) if lv >= R.ADV_EXAM_MIN_LEVEL else []
        pool = list(dict.fromkeys(have + list(p.exam_options) + adv_step))
        have_before = list(have)
        have_before_t = tuple(have_before)
        dyn_info = p.dynamic_str_weight_info(r.step, lv, cur_str_step, have_before_t)
        w_step = list(p.weights_at(r.step, lv, cur_str_step, have_before_t))
        opts = grouped_options(name, p.seed_at(r.step), lv, pool, have, w_step, train_ranks=tr_ranks_step)
        if exam and r.cls in p_exam_set and r.cls not in have:
            have.append(r.cls)
        pct = p.exam_pct(r.cls, lv) if exam and r.cls in p_exam_set else None
        roll_v = round(p.exam_value(r.step), 2)
        sk_det = (
            _exam_skill_details(p, r.cls, lv, roll=roll_v)
            if exam and r.cls in p_exam_set
            else None
        )
        routes = step_routes(name, p, r.step, lv, have_before, cur_str=cur_str_step)
        pf_step = None
        if raw_cur is not None and hasattr(p, "promo_floor_vs_level"):
            pf_raw = p.promo_floor_vs_level(
                r.step, lv, raw_cur, have_before, level_cls=(None if exam else r.cls), cur_str=cur_str_step
            )
            if pf_raw["candidates"] or exam or roll_v < 5.0:
                pf_step = {
                    "levelCls": pf_raw["levelCls"],
                    "levelPts": pf_raw["levelPts"],
                    "levelW": pf_raw["levelW"],
                    "hasHigher": pf_raw["hasHigher"],
                    "hasPassableHigher": pf_raw["hasPassableHigher"],
                    "candidates": [
                        {
                            "cls": x["cls"],
                            "tier": x["tier"],
                            "floorStats": x["floorStats"],
                            "floorPts": x["floorPts"],
                            "floorW": x["floorW"],
                            "diffPts": x["diffPts"],
                            "diffW": x["diffW"],
                            "higherThanLevel": x["higherThanLevel"],
                            "canPass": x["canPass"],
                            "pct": x["pct"],
                        }
                        for x in pf_raw["candidates"]
                    ],
                }
        c["steps"].append({
            "routes": routes,
            "key": str(r.step + 1),
            "src": "plan",
            "exam": exam,
            "pct": pct,
            "curPct": sk_det["curPct"] if sk_det else None,
            "minTrainRanks": sk_det["minTrainRanks"] if sk_det else None,
            "minPassPct": sk_det["minPassPct"] if sk_det else None,
            "minReqText": sk_det["minReqText"] if sk_det else None,
            "cls": r.cls if (not exam or r.cls in p_exam_set) else "",
            "frm": lv if not exam else None,
            "gains": gain_names(r.gains) if not exam else [],
            "cnt": sum(r.gains) if not exam else 0,
            "score": r.score if not exam else 0,
            "strWeight": dyn_info["weight"],
            "dynStrActive": bool(dyn_info["active"]),
            "dynStrNote": dyn_info["note"],
            "dynStrInfo": (
                {
                    "curStr": int(cur_str_step) if cur_str_step is not None else None,
                    "remainder": dyn_info["remainder"],
                    "gainInWindow": dyn_info["gainInWindow"],
                    "projectedStr": dyn_info["projectedStr"],
                    "nextThreshold": dyn_info["nextThreshold"],
                    "baseWeight": dyn_info["baseWeight"],
                    "weight": dyn_info["weight"],
                    "lookaheadLevels": dyn_info["lookaheadLevels"],
                }
                if dyn_info["active"]
                else None
            ),
            "balanceDetail": dict(r.balance_detail) if isinstance(getattr(r, "balance_detail", None), dict) else None,
            "note": "；".join(x for x in (r.balance_note, r.str_note) if x),
            "opts": opts,
            "ownedAfter": list(have),
            "roll": roll_v,
            "use": use_info.get(r.cls) if exam else None,
            "train": (getattr(p, "exam_train", {}) or {}).get(r.cls) if exam else None,
            "trainOk": bool(
                R.TRAIN_ALLOWED[R.tier_of(name)]
                or r.cls == getattr(p, "mid_trained", None)
                or (getattr(p, "exam_train_ranks", {}) or {}).get(r.cls)
            ),
            "trainLv": lv if exam else None,
            "skillSummary": sk_det["skillSummary"] if sk_det else None,
            "floor": [f"{a} {x}→{v}" for a, x, v in (r.floor or [])] if exam else None,
            "promoFloorVsLevel": pf_step,
            "skipCls": r.skip_class if exam else None,
            "skipFail": r.skip_fail if exam else None,
            "skipLeft": r.skip_left if exam else None,
            "skipNone": bool(r.skip_none) if exam else False,
            "renown": (getattr(p, "renown_req", {}) or {}).get(r.cls) if exam else None,
            "eq": (
                sorted(
                    [
                        k_
                        for k_ in have_before
                        if list(level_up(p.seed_at(r.step), R.data.growth(name, k_, lv), 2).gains) == list(r.gains)
                    ],
                    key=lambda k_: (0 if k_ == r.cls else 1, -_TIER_RANK.get(_TIER.get(k_, ""), 0)),
                )
                if not exam
                else None
            ),
        })
        if not exam:
            if raw_cur is not None:
                raw_cur = [a + b for a, b in zip(raw_cur, r.gains)]
            if cur_str_step is not None:
                cur_str_step += r.gains[1]
            lv += 1
        elif raw_cur is not None and r.cls in floors_map:
            fl_vec = floors_map[r.cls]
            for i in range(9):
                if fl_vec[i] > raw_cur[i]:
                    raw_cur[i] = fl_vec[i]

    lookahead_extra = max(0, int(R.DYNAMIC_STR_WEIGHT_RULE.get("lookaheadLevels", 5)))
    la_pool = list(dict.fromkeys(have + list(p.exam_options) + (list(R.ADV_CLASSES.get(name, [])) if lv >= R.ADV_EXAM_MIN_LEVEL else [])))
    c["lookaheadOpts"] = [
        {
            "step": len(plan.rows) + j + 1,
            "lv": lv + j,
            "opts": grouped_options(name, p.seed_at(len(plan.rows) + j), lv + j, la_pool, have, w, train_ranks=tr_ranks_step),
        }
        for j in range(lookahead_extra)
    ]

    used = {r.cls for r in plan.rows if r.action == "升级"}
    keep_set = set(p.keep_classes)
    c["trainPlan"] = [
        {
            "key": s_["key"],
            "lv": s_["trainLv"],
            "cls": s_["cls"],
            "train": s_["train"],
            "ranks": (getattr(p, "exam_train_ranks", {}) or {}).get(s_["cls"], 0),
        }
        for s_ in c["steps"]
        if s_.get("src") == "plan"
        and s_["exam"]
        and s_.get("train")
        and s_["trainOk"]
        and not (
            s_.get("curPct") is not None
            and s_.get("roll") is not None
            and float(s_["roll"]) < float(s_["curPct"])
        )
        and (s_["cls"] in used or s_["cls"] in keep_set or bool(s_.get("floor")))
    ]

    plan_steps = c.pop("steps")
    return {"fields": c, "planSteps": plan_steps, "reasonsCurPct": reasons_cur_pct}


def _parse_floor_gains(floor_list: list[str] | None, weights: list[int]) -> tuple[int, int]:
    """解析转职保底文案列表（如 ['魔 7→10', '魔防 6→10'] 或 ['魔+3']），返回 (floorPts, floorW)。"""
    stat_idx = {k: i for i, k in enumerate(STATS)}
    pts = 0
    w_tot = 0
    for raw in floor_list or []:
        txt = str(raw or "").strip()
        if not txt:
            continue
        m = re.match(r"^(HP|魔防|力|魔|速|技|防|幸|魅)\s*(\d+)\s*(?:→|->)\s*(\d+)", txt)
        if m:
            idx = stat_idx.get(m.group(1), -1)
            d = int(m.group(3)) - int(m.group(2))
            if idx >= 0 and d > 0:
                pts += d
                w_tot += d * (int(weights[idx]) if idx < len(weights) else 0)
            continue
        m = re.match(r"^(HP|魔防|力|魔|速|技|防|幸|魅)\s*\+\s*(\d+)", txt)
        if m:
            idx = stat_idx.get(m.group(1), -1)
            d = int(m.group(2))
            if idx >= 0 and d > 0:
                pts += d
                w_tot += d * (int(weights[idx]) if idx < len(weights) else 0)
    return pts, w_tot


def _attach_canonical_exam_benefits(
    c: dict[str, Any],
    name: str,
    cfg: Any,
    plan45_entry: dict[str, Any] | None,
    reasons_entry: dict[str, Any] | None,
) -> None:
    """为角色主规划中的每场考试步骤挂接全站唯一权威的 `examBenefit` 结构（#next / #plan / #opts 同构数据源）。"""
    native_set = set(c.get("nativeClasses") or [])
    intended_role = str(c.get("intendedRole") or "")
    weights = list(c.get("weights") or [0] * 9)
    plan_to = c.get("planTo")

    # 从 plan45.steps 统计每个职业在 Lv45 窗口内的实际使用级数（覆盖中级/初级长线收益，如努蒂奴战车兵 8 级）
    l45_counts: dict[str, int] = {}
    for pst in (plan45_entry or {}).get("steps") or []:
        if isinstance(pst, dict) and not pst.get("exam") and pst.get("cls"):
            cl = str(pst["cls"])
            l45_counts[cl] = l45_counts.get(cl, 0) + 1

    # 从 reasons.json 索引每场考试的精确 strictLvs 与等乱数 vsDrop（单一权威来源）
    r_exams = ((reasons_entry or {}).get("route") or {}).get("exams") or []
    reasons_by_key: dict[tuple[str, int | None], dict[str, Any]] = {}
    reasons_by_cls: dict[str, dict[str, Any]] = {}
    for re_item in r_exams:
        if isinstance(re_item, dict) and re_item.get("cls"):
            cl = str(re_item["cls"])
            reasons_by_key[(cl, re_item.get("lv"))] = re_item
            reasons_by_cls.setdefault(cl, re_item)

    lv_walk = c.get("planFrom") if c.get("planFrom") is not None else c.get("level")
    for st in c.get("steps") or []:
        if st.get("src") != "plan":
            continue
        if not st.get("exam"):
            if lv_walk is not None:
                lv_walk += 1
            continue
        cls_name = str(st.get("cls") or "")
        if not cls_name:
            continue
        ex_lv = st.get("trainLv") if st.get("trainLv") is not None else lv_walk
        r_item = reasons_by_key.get((cls_name, ex_lv)) or reasons_by_cls.get(cls_name) or {}

        use_arr = st.get("use") if isinstance(st.get("use"), list) else None
        used = int(use_arr[0]) if use_arr and len(use_arr) >= 1 else int(r_item.get("used") or 0)
        use_diff = str(use_arr[1]) if use_arr and len(use_arr) >= 2 else "能力一样"
        use_score = int(use_arr[2]) if use_arr and len(use_arr) >= 3 else 0
        used_strict = int(use_arr[3]) if use_arr and len(use_arr) >= 4 else int(r_item.get("usedStrict") or 0)
        used_tied = int(use_arr[4]) if use_arr and len(use_arr) >= 5 else int(r_item.get("usedTied") or 0)
        strict_lvs = [int(x) for x in (r_item.get("strictLvs") or [])]

        floor_list = list(st.get("floor") or [])
        floor_pts, floor_w = _parse_floor_gains(floor_list, weights)

        l45_use = dict(st["l45Use"]) if isinstance(st.get("l45Use"), dict) else None
        l45_cnt = l45_counts.get(cls_name, 0)
        if l45_use is None and l45_cnt > used:
            l45_use = {"endLv": 45, "usedLevels": int(l45_cnt)}
        elif l45_use is not None and l45_cnt > int(l45_use.get("usedLevels") or 0):
            l45_use["usedLevels"] = int(l45_cnt)

        vs_drop_raw = r_item.get("vsDrop")
        vs_drop: dict[str, Any] | None = None
        if isinstance(vs_drop_raw, dict):
            vs_drop = {
                "altLabel": "不考它",
                "g": list(vs_drop_raw.get("g") or [0] * 9),
                "pts": int(vs_drop_raw.get("pts") or 0),
                "w": int(vs_drop_raw.get("w") or 0),
                "floorW": int(vs_drop_raw.get("floorW") or 0),
                "gold": int(vs_drop_raw.get("gold") or 0),
                "train": int(vs_drop_raw.get("train") or 0),
                "seeds": vs_drop_raw.get("seeds"),
                "endA": vs_drop_raw.get("endA"),
                "endB": vs_drop_raw.get("endB"),
                "levelDiff": int(vs_drop_raw.get("levelDiff") or 0),
                "extraSeeds": list(vs_drop_raw.get("extraSeeds") or []),
                "seedDiff": list(vs_drop_raw.get("seedDiff") or []),
                "seedDiffDetail": vs_drop_raw.get("seedDiffDetail"),
            }

        is_native = cls_name in native_set
        tier_name = str(_TIER.get(cls_name) or r_item.get("tier") or "中级")
        step_num = int(st["key"]) if str(st.get("key") or "").isdigit() else None
        st["examBenefit"] = {
            "cls": cls_name,
            "tier": tier_name,
            "lv": ex_lv,
            "step": step_num,
            "roll": st.get("roll"),
            "pct": st.get("pct"),
            "curPct": st.get("curPct"),
            "isNative": is_native,
            "roleTag": "本命" if is_native else "非本命",
            "intendedRole": intended_role,
            "planTo": plan_to,
            "used": used,
            "usedStrict": used_strict,
            "usedTied": used_tied,
            "strictLvs": strict_lvs,
            "useDiff": use_diff,
            "useScore": use_score,
            "floor": floor_list,
            "floorPts": floor_pts,
            "floorW": floor_w,
            "l45Use": l45_use,
            "vsDrop": vs_drop,
            "dropNote": "" if vs_drop is not None else str(r_item.get("dropNote") or ""),
            "why": str(r_item.get("why") or ""),
        }


def build_route_data() -> dict[str, Any]:
    """构建路线规划模块的完整纯数据结构（route.json）。"""
    cfg = load_route_config()
    detail_map = _load_json("detail.json", {})
    summary_map = _load_json("summary.json", {})
    text_map = _load_json("summary_text.json", {"chars": {}})
    choices_map = _load_json("choices.json", {})
    plan45_map = _load_json("plan45.json", {})
    guide_map = _load_json("guide_hanse.json", {})
    long_map = _load_json("longview.json", {})
    options_map = _load_json("options.json", {})
    reasons_map = _load_json("reasons.json", {})
    decisions = _load_json("decisions.json", [])
    tiers_data = load_character_tiers()
    current_lord = get_current_lord()

    chars: list[dict[str, Any]] = []
    precomputed_baselines: dict[str, tuple[Any, Any]] = {}
    for name in R.ORDER:
        shot = R.shot(name)
        w = R.W[name]
        ct = get_character_tier(name, tiers_data)
        # 严格以 R.OWNED 为单一数据源（移除已过时的 CUR_CLASS_EXTRA 脏补丁）
        owned = list(dict.fromkeys(R.OWNED.get(name, [])))
        tgt_lv = R.TARGET.get(name, 35)
        req_adv_active = R.active_required_adv(name, tgt_lv)
        adv_for_char = R.ADV_CLASSES.get(name, []) if tgt_lv >= R.ADV_EXAM_MIN_LEVEL else []
        opts_pool = list(dict.fromkeys(owned + R.EXAM_OPTIONS.get(name, []) + req_adv_active + adv_for_char))
        mount_info = None
        if name in R.MOUNT:
            m_id, m_fn = R.MOUNT[name]
            m_lv = m_fn(shot.get("level") or 1)
            m_raw = (R.data.mounts or {}).get(m_id)
            if m_raw and m_lv >= 1:
                stages = m_raw.get("growthStages") or []
                stage_vec = list(stages[min(m_lv, len(stages)) - 1]) if stages else [0] * 9
                mount_info = {
                    "id": m_id,
                    "name": m_raw.get("name") or m_id,
                    "type": m_raw.get("type") or "",
                    "bondLevel": m_lv,
                    "growthBonus": stage_vec,
                    "chariotBonus": [v * 2 for v in stage_vec],
                }
        c: dict[str, Any] = {
            "name": name,
            "enName": ct.get("enName", ""),
            "isLord": name == current_lord,
            "level": shot.get("level"),
            "curClass": shot.get("class"),
            "stats": shot.get("stats"),
            "growth": list(R.data.characters.get(name, [])),
            "boosted": shot.get("boosted", []),
            "skills": shot.get("skills", {}),
            "owned": owned,
            "nativeClasses": native_classes_of(cfg, name),
            "intendedRole": str((cfg.adv_role_plan.get(name) or {}).get("intendedRole") or ""),
            "classChoices": opts_pool,
            "weights": w,
            "required": list(dict.fromkeys(list(R.REQUIRED.get(name, [])) + req_adv_active)),
            "mount": mount_info,
            "strengthTier": ct["strengthTier"],
            "pserTier": ct["pserTier"],
            "redditTier": ct["redditTier"],
            "redditRank": ct["redditRank"],
            "redditNote": ct["redditNote"],
            "role": ct["role"],
            "defaultPriority": ct["defaultPriority"],
            "priorityNote": ct["priorityNote"],
            "tierSummary": ct["tierSummary"],
            "steps": [],
        }

        # 1) 观星历史记录
        if name in R.units:
            recs = R.records(name)
            for r in recs:
                exam = r["ok"] is not True
                cls = r["cls"]
                pool = list(dict.fromkeys(opts_pool + ([cls] if cls else [])))
                c["steps"].append({
                    "key": f"h{r['idx']}",
                    "src": "record",
                    "exam": exam,
                    "cls": cls if not exam else "",
                    "seenCls": cls,
                    "frm": r["frm"],
                    "gains": gain_names(r["gains"]),
                    "cnt": sum(r["gains"]),
                    "score": score(r["gains"], w),
                    "hidden": r["ok"] is None,
                    "inferred": bool(r.get("inferred")),
                    "note": r.get("note", ""),
                    "opts": grouped_options(name, r["seed"], r["frm"], pool, owned, w) if r["seed"] is not None else [],
                    "roll": round(exam_roll(r["seed"]) / 1e4, 2) if r["seed"] is not None else None,
                })
            for i, r in enumerate(recs):
                if r["ok"] is None and i + 1 < len(recs) and recs[i + 1]["cls"] == shot.get("class") and recs[i + 1]["cls"] != r["cls"]:
                    for st in c["steps"]:
                        if st["key"] == f"h{r['idx']}":
                            st["autoDone"] = True
            lv_shot = shot.get("level")
            if lv_shot is not None and R._cut(name) is not None:
                for st in c["steps"]:
                    if st["src"] == "record" and st["frm"] is not None and st["frm"] >= lv_shot:
                        if not st["exam"]:
                            st.update(
                                exam=True,
                                cls="",
                                hidden=True,
                                autoDone=True,
                                note="按截图为准：这个乱数在截图前已经用掉，但等级没涨（当时是考试或跳过），算已完成",
                            )
                        else:
                            st["autoDone"] = True
            for st in c["steps"]:
                if st["key"] in cfg.hidden_done.get(name, []):
                    st["autoDone"] = True
                    if name == "乌尔坦德" and st["key"] in cfg.hidden_note:
                        st["note"] = cfg.hidden_note[st["key"]]

        # 2) 未来规划路线（按角色粒度确定性缓存，热构建/单角色修改时未变动角色 ~1ms 命中）
        if name in R.OWNED:
            cur_cls_in = next(
                (st["cls"] for st in reversed(c["steps"]) if st["src"] == "record" and not st["exam"] and st["cls"]),
                shot.get("class"),
            )
            rm_entry = reasons_map.get(name)
            rm_spec = _reasons_exams_spec(rm_entry)
            cached_plan = rng_cache.cached_char_build(
                "route_char_plan",
                name,
                _SERVICE_CACHE_CODE_FILES,
                lambda _n=name, _w=w, _cc=cur_cls_in, _rs=rm_spec: _build_owned_char_plan_uncached(
                    _n, _w, _cc, _rs, precomputed_baselines
                ),
                extra_inputs={"curCls": cur_cls_in, "rmSpec": rm_spec},
            )
            c.update(cached_plan["fields"])
            c["steps"].extend(cached_plan["planSteps"])
            _apply_reasons_cur_pct(rm_entry, cached_plan.get("reasonsCurPct") or [])

        # 3) 合并档案、期望、长线、Lv45、攻略与长期选择
        if name in plan45_map:
            c["l45"] = plan45_map[name]
            p45_entry = plan45_map[name] or {}
            fa_entry = p45_entry.get("futureAdv") or {}
            cand_by_cls = {cd.get("cls"): cd for cd in (fa_entry.get("candidates") or []) if isinstance(cd, dict) and cd.get("cls")}
            for st in c["steps"]:
                if st.get("src") == "plan" and st.get("exam") and st.get("cls") in cand_by_cls:
                    cd = cand_by_cls[st["cls"]]
                    be = cd.get("bestExam") or {}
                    pg = cd.get("pureGrowthExam") or {}
                    p45_adv = p45_entry.get("adv") or {}
                    used_l45 = be.get("advUsedLevels")
                    if used_l45 is None and p45_adv.get("exam") == st["cls"]:
                        used_l45 = p45_adv.get("usedLevels")
                    st["l45Use"] = {
                        "endLv": be.get("endLv") or 45,
                        "usedLevels": int(used_l45 or 0),
                        "baseStatsDiff": cd.get("baseStatsDiff") or "",
                        "baseStatsDiffW": cd.get("baseStatsDiffW") or 0,
                        "mastery": cd.get("mastery") or "",
                        "pureGrowthLv": pg.get("examLv"),
                        "pureGrowthUsedLevels": pg.get("advUsedLevels"),
                        "pureGrowthTotal": pg.get("total"),
                        "earlyTotal": be.get("total"),
                        "ptsPerEarlyLevel": cfg.adv_early_timing_rule.get("ptsPerEarlyLevel", 1.5),
                        "zeroUsePenalty": cfg.adv_early_timing_rule.get("zeroUsePenalty", 3.0),
                    }
        if name in guide_map:
            c["guide"] = guide_map[name]
        d = detail_map.get(name)
        sm = summary_map.get(name)
        tx = (text_map.get("chars") or {}).get(name)
        if d:
            ps = [s for s in c["steps"] if s["src"] == "plan"]
            assert len(ps) == len(d["future"])
            avg = {(r["lv"], r["cls"]): r for r in (sm or {}).get("rows", [])}
            for s, f in zip(ps, d["future"]):
                assert s["exam"] == (f["kind"] == "考试")
                if f.get("why"):
                    s["why"] = f["why"]
                if f.get("pred"):
                    s["pred"] = f["pred"]
                a = avg.get((f.get("lv"), f.get("cls")))
                if a:
                    s["es"] = a["es"]
            c["hist"] = {
                k: d[k]
                for k in ("join", "gap", "past", "now", "exam_benefit", "plan_scores", "total", "end", "wtotal", "options")
            }
        if sm:
            c["avg"] = {k: sm[k] for k in ("exp", "act", "ws", "wexp")}
            if c.get("planTotal") is not None:
                c["avg"]["ws"] = c["planTotal"]
        if tx:
            c["text"] = tx
        if d and sm and "trend" in c:
            exp, act, flags = sm["exp"], d["total"], []
            to_lv = c.get("planTo", 35)
            for i, k_stat in enumerate(STATS):
                e, a, st0 = exp[i], act[i], c["trend"]["stay"][i]
                wt = c["weights"][i]
                tag = f"（权重 {wt}）" if wt <= 2 else ""
                if a - e <= -2 and (a <= 0.70 * e or a - e <= -3.0):
                    flags.append({
                        "lv": "bad",
                        "t": f"{k_stat}到 Lv{to_lv} 只涨 {a}，平均 {e}{tag}，明显偏低"
                        + (f"；一直用现在的职业也只涨 {st0}" if st0 <= a else f"；一直用现在的职业反而能涨 {st0}"),
                    })
                elif a - e >= 3 and a >= 1.5 * e:
                    flags.append({"lv": "good", "t": f"{k_stat}到 Lv{to_lv} 涨 {a}，平均 {e}{tag}，明显偏高"})
                if st0 - e <= -2.5 and st0 <= 0.5 * e and not (a - e <= -2 and a <= 0.65 * e):
                    flags.append({
                        "lv": "warn",
                        "t": f"一直用现在的职业的话{k_stat}只涨 {st0}（平均 {e}）{tag}，推荐路线补到 {a}",
                    })
            c["trend"]["flags"] = flags
        if name in choices_map:
            c["choices"] = choices_map[name]["opts"]
        if name in long_map:
            c["long"] = long_map[name]

        _attach_canonical_exam_benefits(c, name, cfg, plan45_map.get(name), reasons_map.get(name))

        chars.append(c)

    chars.sort(key=lambda ch: char_sort_key(ch["name"], ch.get("tier", "P3"), ch.get("strengthTier", "D"), current_lord=current_lord))

    # 离线观星算乱数所需的完整成长率表（64 角色 / 86 职业含贵族与下马 / 27 坐骑）与全员元数据
    cur_stats_all = _load_json("current_stats.json", {})
    fw_classes_raw = _load_json("fw_classes.json", [])
    fw_tier_by_name = {
        c["name"]: c.get("tier") or ""
        for c in (fw_classes_raw if isinstance(fw_classes_raw, list) else [])
        if isinstance(c, dict) and c.get("name")
    }

    stargaze_classes = dict(R.data.classes)
    if "贵族" not in stargaze_classes:
        stargaze_classes["贵族"] = {"mod": [0, 0, 0, 0, 0, 0, 0, 0, 0], "mount": "", "mountX": 1, "pathGrowth": []}

    class_meta: dict[str, dict[str, Any]] = {}
    for cls_name, cls_info in stargaze_classes.items():
        dismounted = cls_name.endswith("（下马）")
        base_cls = cls_name[:-4] if dismounted else cls_name
        tier = "下马" if dismounted else (fw_tier_by_name.get(cls_name) or "特殊")
        class_meta[cls_name] = {
            "tier": tier,
            "mount": cls_info.get("mount") or "",
            "mountX": int(cls_info.get("mountX") or 1),
            "dismounted": dismounted,
            "baseClass": base_cls,
        }

    stargaze_presets: list[dict[str, Any]] = []
    seen_preset: set[str] = set()
    roster_mounts: list[dict[str, Any]] = []
    seen_roster_mount: set[tuple[str, int]] = set()
    for ch in chars:
        seen_preset.add(ch["name"])
        m_obj = ch.get("mount")
        if isinstance(m_obj, dict) and m_obj.get("id"):
            rm_key = (m_obj["id"], int(m_obj.get("bondLevel") or 1))
            if rm_key not in seen_roster_mount:
                seen_roster_mount.add(rm_key)
                roster_mounts.append({
                    "id": m_obj["id"],
                    "name": m_obj.get("name") or m_obj["id"],
                    "type": m_obj.get("type") or "",
                    "bondLevel": int(m_obj.get("bondLevel") or 1),
                    "owner": ch["name"],
                })
        stargaze_presets.append({
            "name": ch["name"],
            "level": ch.get("level") or ch.get("planFrom") or 1,
            "curClass": ch.get("curClass") or "平民",
            "seed": ch.get("curSeed"),
            "hasSeed": ch.get("curSeed") is not None,
            "inRoster": True,
            "owned": list(ch.get("owned") or ["平民"]),
            "mount": m_obj,
            "weights": list(ch.get("weights") or [1] * 9),
            "observed": [],
        })
    shot_key = cfg.shot_key
    for cname, entry in cur_stats_all.items():
        if cname in seen_preset or cname not in R.data.characters or not isinstance(entry, dict):
            continue
        sh = entry.get(shot_key) if isinstance(entry.get(shot_key), dict) else {}
        if not sh:
            continue
        obs_list = []
        obs = sh.get("observed")
        if isinstance(obs, dict) and obs.get("gains"):
            raw_gains = obs["gains"]
            # current_stats.json 可能是 ["HP 力 技 防"] 或 ["HP", "力", ...]
            if len(raw_gains) == 1 and isinstance(raw_gains[0], str) and " " in raw_gains[0]:
                g_tokens = [tok for tok in raw_gains[0].split() if tok in STATS]
            else:
                g_tokens = [tok for tok in raw_gains if tok in STATS]
            if g_tokens:
                obs_list.append({
                    "cls": obs.get("class") or sh.get("class") or "平民",
                    "lv": obs.get("from") or sh.get("level") or 1,
                    "gains": g_tokens,
                    "advance": True,
                    "note": obs.get("note") or "",
                })
        cls_now = sh.get("class") or "平民"
        seen_preset.add(cname)
        stargaze_presets.append({
            "name": cname,
            "level": sh.get("level") or 1,
            "curClass": cls_now,
            "seed": None,
            "hasSeed": False,
            "inRoster": True,
            "owned": [cls_now, "平民"] if cls_now != "平民" else ["平民"],
            "mount": None,
            "weights": [3, 5, 1, 5, 3, 2, 2, 2, 1],
            "observed": obs_list,
            "note": sh.get("src") or "",
        })

    preset_by_name = {p["name"]: p for p in stargaze_presets}
    char_aliases = {"伊修玛尔": "救世主"}
    char_meta: dict[str, dict[str, Any]] = {}
    for cname in R.data.characters:
        alias = char_aliases.get(cname, "")
        ct = get_character_tier(cname, tiers_data)
        if not ct.get("strengthTier") and alias:
            ct = get_character_tier(alias, tiers_data)
        p_obj = preset_by_name.get(cname)
        char_meta[cname] = {
            "enName": ct.get("enName") or "",
            "alias": alias,
            "strengthTier": ct.get("strengthTier") or "",
            "role": ct.get("role") or "",
            "inRoster": bool(p_obj),
            "hasSeed": bool(p_obj and p_obj.get("hasSeed")),
            "level": p_obj.get("level") if p_obj else None,
            "curClass": p_obj.get("curClass") if p_obj else "",
        }

    stargaze_payload = {
        "growthData": {
            "characters": R.data.characters,
            "classes": stargaze_classes,
            "class_ids": R.data.class_ids,
            "mounts": R.data.mounts,
        },
        "presets": stargaze_presets,
        "charMeta": char_meta,
        "classMeta": class_meta,
        "rosterMounts": roster_mounts,
        "routeMountRules": dict(cfg.route_mount_rules),
    }

    with timing.timed("route.eventLog"):
        ev_payload = write_server_event_log()
        ev_def = (ev_payload.get("profiles") or {}).get(DEFAULT_PROFILE_ID) or {}
        ev_by_char = ev_def.get("characters") or {}
        for ch in chars:
            ch["eventLog"] = list(ev_by_char.get(ch["name"]) or [])
        event_log_meta = {
            "schemaVersion": ev_payload.get("schemaVersion", EVENT_LOG_SCHEMA_VERSION),
            "defaultProfileId": ev_payload.get("defaultProfileId", DEFAULT_PROFILE_ID),
            "shotKey": ev_payload.get("shotKey", cfg.shot_key),
            "sources": ev_payload.get("sources") or {SOURCE_SERVER: "服务器端数据更改", SOURCE_CLIENT: "网页本地更改"},
            "totalEvents": int(ev_def.get("totalEvents") or 0),
            "seedConsumingEvents": int(ev_def.get("seedConsumingEvents") or 0),
        }

    with timing.timed("route.growthAudit"):
        growth_audit = build_growth_audit_data()
    with timing.timed("route.routeProposals"):
        route_proposals = build_route_proposals(precomputed_baselines=precomputed_baselines)

    return {
        "module": "route",
        "schemaVersion": 2,
        "stats": list(STATS),
        "skills": list(cfg.skills),
        "rulesMeta": build_rules_meta(cfg, tiers_data),
        "eventLogMeta": event_log_meta,
        "chars": chars,
        "stargaze": stargaze_payload,
        "growthAudit": growth_audit,
        "options": options_map,
        "reasons": reasons_map,
        "decisions": decisions,
        "routeProposals": route_proposals,
    }
