"""每个角色的中长期选择：成本 + 收益 + 建议 → choices.json（全数据驱动，零过时硬编码与全局状态修改）。"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from compare import comparison_fields  # noqa: E402
from planner import plan_all, plan_gold  # noqa: E402
import rng_cache  # noqa: E402
from run_plans import MAX_EXAMS, ORDER, PERMIT_GOLD, TARGET, make_planner  # noqa: E402
from modules.route.choice_builder import _exam_skill_details  # noqa: E402

CLS = {c["name"]: c for c in json.load(open(os.path.join(HERE, "fw_classes.json"), encoding="utf-8"))}
ST = ["HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅"]


def _plan_acts(pl):
    return getattr(pl, "raw_actions", None) or [(r.action, r.cls) for r in pl.rows]


def _plan_net(p, pl):
    g = getattr(pl, "gold", None)
    if g is None:
        g = plan_gold(p, pl)
    return p.plan_net(_plan_acts(pl), pl.total, g)


def tot(plan):
    g = [0] * 9
    for r in plan.rows:
        if r.action == "升级":
            g = [a + b for a, b in zip(g, r.gains)]
    return g


def exams_of(p, plan):
    out = []
    lv = p.level
    exam_set = set(p.exam_options)
    for r in plan.rows:
        if r.action == "升级":
            lv += 1
            continue
        real = r.cls in exam_set
        tier = CLS.get(r.cls, {}).get("tier", "中级") if real else "初级"
        roll = round(p.exam_value(r.step), 2)
        pct = p.exam_pct(r.cls, lv) if real else None
        det = _exam_skill_details(p, r.cls, lv, roll=roll) if real else None
        out.append({
            "cls": r.cls if real else "",
            "lv": lv,
            "roll": roll,
            "tier": tier,
            "step": r.step + 1,
            "pct": pct,
            "curPct": det["curPct"] if det else pct,
            "rawGap": det["rawGap"] if det else 0,
            "skillSummary": det["skillSummary"] if det else "",
        })
    return out


def gdiff(a, b):
    return [x - y for x, y in zip(a, b)]


def gtxt(g):
    return " ".join(ST[i] + (f"+{v}" if v > 0 else str(v)) for i, v in enumerate(g) if v) or "能力一样"


def _permit_price(tier):
    return int(PERMIT_GOLD.get(tier, PERMIT_GOLD.get("中级", 500)))


def _run_with_override(name, *, fail_cls=None, unlock_cls=None, fixed_seeds=None):
    """在不污染全局状态的前提下，针对单个 Planner 实例运行反事实规划（支持锁定相同乱数窗口 fixed_seeds）。"""
    p = make_planner(name, TARGET[name])
    if fixed_seeds is not None:
        p.n_seeds = int(fixed_seeds)
        p.stop_on_bad_at_or_after = None
    if fail_cls:
        p.required = tuple(c for c in p.required if c != fail_cls)
        p.exam_chance = dict(p.exam_chance or {}, **{fail_cls: 0})
        if getattr(p, "exam_at_override", None):
            p.exam_at_override = {s: c for s, c in p.exam_at_override.items() if c != fail_cls}
    if unlock_cls:
        req = (p.exam_req or {}).get(unlock_cls)
        if req:
            p.exam_req = dict(p.exam_req, **{unlock_cls: (req[0], 0)})
        if getattr(p, "exam_train_ranks", None):
            p.exam_train_ranks = {k: v for k, v in p.exam_train_ranks.items() if k != unlock_cls}
        if getattr(p, "exam_chance", None) and unlock_cls in p.exam_chance:
            p.exam_chance = {k: v for k, v in p.exam_chance.items() if k != unlock_cls}
    plans, k = plan_all(p, MAX_EXAMS)
    return p, plans, k


def ex_cost(exs, skip=()):
    money = sum(_permit_price(e["tier"]) for e in exs)
    names = "、".join((e["cls"] or "跳过") for e in exs) or "不考"
    risk = []
    hard = False
    for e in exs:
        cls = e["cls"]
        if not cls or cls in skip:
            continue
        cur_pct = e.get("curPct")
        pct = e.get("pct")
        if cur_pct is None or cur_pct < 100:
            if e["roll"] >= 30 and (cur_pct is None or cur_pct <= e["roll"]):
                risk.append(f"{cls}（Lv{e['lv']}，判定 {e['roll']}%，当前估 {cur_pct if cur_pct is not None else '?'}% / 练后 {pct if pct is not None else '?'}%）")
            if e["roll"] >= 90 and (cur_pct is None or cur_pct <= e["roll"]):
                hard = True
    risk_txt = ("；风险：" + "、".join(risk) + "，游戏显示需高于判定值才过" if risk else "")
    return money, names, risk_txt, hard


def _lv_diff_note(cf):
    ld = cf.get("levelDiff", 0)
    if not ld:
        return f"同 {cf['seeds']} 乱数同 Lv{cf['endA']}"
    return f"同 {cf['seeds']} 乱数，等级差 {ld:+d} 级（Lv{cf['endA']} vs Lv{cf['endB']}）"


_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/compare.py",
    "levelup/rng/make_choices.py",
    "modules/route/choice_builder.py",
    "modules/route/config_loader.py",
)


def _build_one(name):
    p, plans, k = _run_with_override(name)
    TM, TB = p.thresholds
    base = plans[k]
    base_acts = _plan_acts(base)
    S = len(base_acts)
    bt = tot(base)
    bex = exams_of(p, base)
    base_net = _plan_net(p, base)
    base_money = sum(_permit_price(e["tier"]) for e in bex)
    opts = []

    # 1) 不同考试次数的方案对比（严格同乱数窗口 + comparison_fields + PERMIT_GOLD 真实手形价）
    prev = None
    for j, pl in enumerate(plans):
        if pl is None or pl.total <= 0 or (prev is not None and pl.total == prev):
            continue
        prev = pl.total
        pl_acts = _plan_acts(pl)
        if len(pl_acts) != S:
            continue
        exs = exams_of(p, pl)
        money, names, risk, hard = ex_cost(exs)
        d = pl.total - base.total
        dnet = round(_plan_net(p, pl) - base_net, 1)
        cf = comparison_fields(p, pl_acts, base_acts, f"考试{j}次", "当前路线")
        lv_note = _lv_diff_note(cf)
        if j == k:
            rec = "推荐（现在的路线）"
            why = "按当前规则与跳过条件逐级走出来的路线"
        elif hard:
            rec = "不建议"
            why = f"{lv_note}；含高判定未达标考试；加权分 {d:+d}，金币 {money - base_money:+d}G"
        else:
            rec = "可选" if dnet > 0 else "不建议"
            why = f"{lv_note}；加权分 {d:+d}，金币 {money - base_money:+d}G（中级门槛 {TM} / 初级门槛 {TB}，净值 {dnet:+.1f}）"
        opts.append({
            "kind": "budget",
            "title": f"考试 {j} 次：{names}",
            "cost": f"{len(exs)} 张手形，约 {money}G" + risk,
            "gain": d,
            "pts": sum(gdiff(tot(pl), bt)),
            "tpts": sum(tot(pl)),
            "diff": gtxt(gdiff(tot(pl), bt)),
            "total": pl.total,
            "rec": rec,
            "why": why,
            "cur": j == k,
            "money": money,
            "dnet": dnet,
            **cf,
        })

    # 2) 已规划但尚有技能差距的考试：严格同乱数窗口对比「未过改走备选」，精确区分「不练当前已可过」与「不练会挂」
    train_map = getattr(p, "exam_train", None) or {}
    for e in bex:
        cls = e["cls"]
        if not cls or e["rawGap"] <= 0:
            continue
        tr = train_map.get(cls) or []
        tr_txt = "、".join(tr) if tr else e["skillSummary"]
        pf, fp, fk = _run_with_override(name, fail_cls=cls, fixed_seeds=S)
        best = fp[fk]
        best_acts = _plan_acts(best)
        cf = comparison_fields(pf, best_acts, base_acts, f"未考{cls}备选", "当前路线")
        lv_note = _lv_diff_note(cf)
        alt_d_w = best.total - base.total
        alt_d_pts = sum(gdiff(tot(best), bt))
        loss = -alt_d_w
        fb_diff = gtxt(gdiff(tot(best), bt))
        dnet = round(_plan_net(pf, best) - base_net, 1)
        cur_pct = e["curPct"]
        cur_pass = cur_pct is not None and cur_pct > e["roll"]
        alt_summary = f"{lv_note}，备选较当前：点数 {alt_d_pts:+d}、加权分 {alt_d_w:+d}（{fb_diff}）"
        if cur_pass:
            opts.append({
                "kind": "risk",
                "title": f"{cls}考试（Lv{e['lv']}）：不练当前已可过（估 {cur_pct}% > 判 {e['roll']}%）",
                "cost": f"0 训练可直接考（{e['skillSummary']}）；若要拉满至 100% 需补：{tr_txt}",
                "gain": loss,
                "pts": -alt_d_pts,
                "diff": f"当前不练估计成功率 {cur_pct}% > 判定值 {e['roll']}%；若游戏实际未过改走备选：{alt_summary}",
                "total": base.total,
                "rec": "可选",
                "dnet": dnet,
                "why": f"当前不练估计 {cur_pct}% 已高于判定值 {e['roll']}%，直接考即可；若游戏实际显示 ≤ {e['roll']}% 再补训练（{alt_summary}）",
                "cur": False,
                **cf,
            })
        else:
            opts.append({
                "kind": "risk",
                "title": f"{cls}考试（Lv{e['lv']}）：需先练技能再考",
                "cost": f"需补：{tr_txt}（Lv{e['lv']} 考前）",
                "gain": loss,
                "pts": -alt_d_pts,
                "diff": f"不练直接考：当前估 {cur_pct if cur_pct is not None else '?'}% ≤ 判定值 {e['roll']}%；挂了后最优备选：{alt_summary}",
                "total": base.total,
                "rec": "建议" if loss >= 8 else "可选",
                "dnet": dnet,
                "why": f"不练直接考大概率失败（{alt_summary}）" + ("，值得提前补齐技能" if loss >= 8 else "，可视等级差与精通需求取舍"),
                "cur": False,
                **cf,
            })

    # 3) 仅在「尚未拥有、未进当前路线、补训练解锁后在相同乱数窗口内真的会考并用上且加权分严格更高」时才列出练技能解锁选项
    owned_set = set(p.owned)
    planned_exam_set = {e["cls"] for e in bex if e["cls"]}
    for cls in p.exam_options:
        if cls in owned_set or cls in planned_exam_set:
            continue
        tr = train_map.get(cls) or []
        if not tr:
            continue
        if cls in (getattr(p, "exam_train_ranks", None) or {}):
            continue
        p2, pl2, k2 = _run_with_override(name, unlock_cls=cls, fixed_seeds=S)
        best = pl2[k2]
        best_acts = _plan_acts(best)
        if ("考试", cls) not in best_acts:
            continue
        ub = p2.class_usage_breakdown(best_acts, cls)
        fl = p2.floor_lifts(best_acts).get(cls) or []
        if ub["used"] <= 0 and not fl:
            continue
        d = best.total - base.total
        if d <= 0:
            continue
        cf = comparison_fields(p2, best_acts, base_acts, f"解锁{cls}", "当前路线")
        lv_note = _lv_diff_note(cf)
        exs = exams_of(p2, best)
        money, names, risk, _ = ex_cost(exs, skip=(cls,))
        dnet = round(_plan_net(p2, best) - base_net, 1)
        tr_short = "、".join(tr)
        opts.append({
            "kind": "grind",
            "title": f"练技能解锁{cls}（考试 {len(exs)} 次：{names}）",
            "cost": f"需补：{tr_short}；{len(exs)} 张手形约 {money}G{risk}",
            "gain": d,
            "pts": sum(gdiff(tot(best), bt)),
            "diff": gtxt(gdiff(tot(best), bt)),
            "money": money,
            "total": best.total,
            "rec": "可选" if dnet > 0 else "不建议",
            "why": f"{lv_note}；比当前路线多 {d} 加权分（用 {cls} 升 {ub['used']} 级）；金币 {money - base_money:+d}G，净值 {dnet:+.1f}（练技能回合另算）",
            "cur": False,
            "dnet": dnet,
            **cf,
        })

    return {"base": base.total, "k": k, "opts": opts}


if __name__ == "__main__":
    out = {}
    for name in ORDER:
        entry = rng_cache.cached_char_build("make_choices", name, _CACHE_CODE_FILES, lambda n=name: _build_one(n))
        out[name] = entry
        print(name, entry["base"], [(o["title"], o["gain"], o["rec"]) for o in entry["opts"]])
    with open(os.path.join(HERE, "choices.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
