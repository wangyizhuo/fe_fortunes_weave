"""到 Lv45 的最优路线（Yizhuo 11-08）：可以转上级职业，但每人只转一次。
和到 Lv35 的路线分开算；再算「按 35 级路线走到 35、之后再最优」，看 35 级前的选择对 45 级有没有影响。
输出 plan45.json。

假设：上级职业的技能要求（多数是 B）到 35 级时练够了，所以只按等级算成功率（Lv35 起 100%，34 级 50%，33 级 32%）。
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import contextlib, io
import run_plans as R
from planner import plan_all, STATS, exam_tiers
with contextlib.redirect_stdout(io.StringIO()):
    from run_plans import MAX_EXAMS

HERE = os.path.dirname(os.path.abspath(__file__))
MAX45 = 6
ADV = R.ADV_CLASSES


RANKS = ["E", "E+", "D", "D+", "C", "C+", "B", "B+", "A", "A+", "S", "S+"]


def adv_ok(name, cls):
    """上级职业：现在的技能离要求差 ≤ 2 段（到 35 级练得到）才算能转。"""
    r = R.exam_req(name, cls)
    return r is not None and r[1] <= 2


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


def mk45(name):
    p = R.make_planner(name, 45)
    req_adv = [c for c in R.REQUIRED_ADV.get(name, []) if c not in p.owned]
    # 11-17（审查）：名声要求高于现在名声（R.RENOWN）的上级默认不考；但用户明确指定的 Lv35+ 上级目标（requiredAdv）假定后期名声达标并必考
    adv = [c for c in ADV[name] if c not in p.owned and adv_ok(name, c) and ((R.renown_req(c) or 0) <= (R.RENOWN or 99) or c in req_adv)]
    for c in req_adv:
        if c not in adv:
            adv.append(c)
    p.exam_options = tuple(p.exam_options) + tuple(adv)
    for c in adv:
        p.exam_req[c] = (35, 0)
        p.confident.add(c)
    if req_adv:
        p.required = tuple(dict.fromkeys(list(p.required) + req_adv))
    p.adv_cap = 1
    return p


def steps_of(p, plan):
    out, lv = [], p.level
    for r in plan.rows:
        if r.action == "升级":
            out.append({"lv": lv, "cls": r.cls, "gains": [STATS[i] for i, g in enumerate(r.gains) if g], "score": r.score + r.bonus})
            lv += 1
        else:
            out.append({"lv": lv, "exam": r.cls})
    return out


def summary(p, plan):
    add = [0] * 9
    for r in plan.rows:
        if r.action == "升级":
            add = [a + g for a, g in zip(add, r.gains)]
    return add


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
    with timing.timed("plan45.plan35"):
        p35 = R.make_planner(name, R.TARGET[name])   # 11-25：和主路线同一个目标（同样多的乱数）
        plans35, k35 = plan_all(p35, MAX_EXAMS)
        plan35 = plans35[k35]
    with timing.timed("plan45.best45"):
        p = mk45(name)
        best = best_net(p, MAX45)
    # 按 35 级路线走到 35，之后再最优（复用同一 Planner 实例的 _res_cache / _exam_rolls / _fut_memo）
    with timing.timed("plan45.follow45"):
        sv_forced = getattr(p, "forced", None)
        p.forced = tuple(plan35.raw_actions)
        try:
            follow = best_net(p, MAX45)
        finally:
            p.forced = sv_forced
    s35 = steps_of(p35, plan35)
    s45 = steps_of(p, best)
    sf = steps_of(p, follow)
    # 会影响 45 级的只有 35 级前的转职/跳过（时机、次数、拿到哪些职业）；同一级换已有职业只影响那一级的加点
    ex35 = [(x["lv"], x["exam"]) for x in s35 if "exam" in x]
    ex45 = [(x["lv"], x["exam"]) for x in s45 if "exam" in x and x["lv"] < 35]
    diffs = []
    if ex35 != ex45:
        diffs.append({"r35": [f"Lv{l} {e}" for l, e in ex35], "r45": [f"Lv{l} {e}" for l, e in ex45]})
    adv_pool = set(ADV[name]) | set(R.REQUIRED_ADV.get(name, []))
    adv = [x for x in s45 if "exam" in x and x["exam"] in adv_pool]
    fadv = [x for x in sf if "exam" in x and x["exam"] in adv_pool]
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
    }


res = {}
for name in R.OWNED:
    entry = rng_cache.cached_char_build("plan45", name, _CACHE_CODE_FILES, lambda n=name: _build_one(n))
    res[name] = entry
    print(name, "45最优", entry["total"], entry["net"], "按35走", entry["follow"]["total"], entry["follow"]["net"],
          "上级", entry["adv"], "转职", [(x["lv"], x["exam"]) for x in entry["steps"] if "exam" in x],
          "可选上级", entry["advOptions"])
    for d in entry["diffs"]:
        print("    35:", d["r35"], " 45:", d["r45"])
with timing.timed("plan45.json_dump"):
    with open(os.path.join(HERE, "plan45.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
