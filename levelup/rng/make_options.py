"""每人职业选择清单（Yizhuo 11-16：「主要转职的中级职业 + 额外的中级/初级职业」列成清单，自己选）→ options.json。

每个可考职业单独算一遍：一定要考到它（rule_run 的 must），其余照规则走，和「只考必考职业」的基准路线比。
  * 到目标级（Lv35 或 +15）和到 Lv45 各算一次；「35 级之后」= 到 Lv45 的差 − 到目标级的差
  * 11-17 Yizhuo：两条路线按「用掉同样多的乱数」比（考了的那条会少升一级），不按到同一级比
  * 训练：P0 允许先练技能（标出要练几段、按本档每段扣分）；P1/P2 按规则不练（只有规则破例的那个中级可以练），
    不练考不过的职业按「先练够」算出来、标 ruleBlocked，页面折起来不当建议（11-23 Yizhuo）
  * 判定值、估计成功率、考试时等级、用它升几级、保底补的项
"""
import json, os
import run_plans as R
from planner import STATS, gold_cost
from compare import comparison_fields, seed_diff, exam_seed_summary, exam_seed_detail

HERE = os.path.dirname(os.path.abspath(__file__))


def planner(name, target, train):
    p = R.make_planner(name, target)
    if train:   # 清单里算「先练够」的版本：对所有仍有技能差的职业补齐训练并移除练前成功率
        extra_ranks = {c: r[1] for c, r in p.exam_req.items() if r[1] > 0}
        if extra_ranks:
            p.exam_train_ranks = dict(p.exam_train_ranks or {}, **extra_ranks)
            p.exam_req = {c: (r[0], 0) for c, r in p.exam_req.items()}
            p.exam_chance = {k: v for k, v in (p.exam_chance or {}).items() if k not in extra_ranks}
    p.min_exam_gain = 0
    return p


def run(p, targets, S=None, no_level=()):
    p.seed_budget = S
    try:
        r = p.rule_run(list(dict.fromkeys(list(p.required) + targets)), tuple(targets), no_level=no_level)
    finally:
        p.seed_budget = None
    if r is None:
        return None
    acts, _, total, gold, _ = r
    g, done, lv_exam, used = [0] * 9, 0, {}, {}
    for st, (a, c) in enumerate(acts):
        if a == "升级":
            g = [x + y for x, y in zip(g, p.result(st, p.level + done, c)[1])]
            used[c] = used.get(c, 0) + 1
            done += 1
        elif c not in (None, "跳过"):
            lv_exam.setdefault(c, (st, p.level + done))
    fl = p.floor_lifts(acts)
    for lifts in fl.values():
        for i, x, v in lifts:
            g[i] += v - x
    floor_w = p.floor_value(acts)
    sw36 = p.count_switches(acts, before_lv=36)
    return dict(acts=acts, total=total + floor_w, gold=gold, g=g, net=p.plan_net(acts, total, gold), end=p.level + done,
                train=p.train_ranks(acts), floor=fl, floorW=floor_w, lv_exam=lv_exam, used=used,
                sw36=sw36["switches"], exams36=sw36["exams"])


def eq(p, ta, tb, S=None):
    """11-25 Yizhuo：两条路线都在同样多的乱数（S 或 p.n_seeds）里走，直接比。"""
    return run(p, ta, S=S), run(p, tb, S=S)


def diff(a, b, p=None, label_a="考它", label_b="基准"):
    sw_a = int(a.get("sw36", 0))
    sw_b = int(b.get("sw36", 0))
    ex_a = int(a.get("exams36", 0))
    ex_b = int(b.get("exams36", 0))
    out = {"g": [x - y for x, y in zip(a["g"], b["g"])], "total": a["total"] - b["total"],
           "net": round(a["net"] - b["net"], 1), "gold": a["gold"] - b["gold"], "train": a["train"] - b["train"],
           "floorW": a.get("floorW", 0) - b.get("floorW", 0),
           "switchesBefore36": sw_a, "baseSwitchesBefore36": sw_b, "switchDiff": sw_a - sw_b,
           "examsBefore36": ex_a, "baseExamsBefore36": ex_b, "examDiff": ex_a - ex_b,
           "seeds": len(a["acts"]), "endA": a["end"], "endB": b["end"],
           "levelDiff": a["end"] - b["end"], "extraSeeds": []}
    if p is not None:
        out.update(comparison_fields(p, a["acts"], b["acts"], label_a, label_b))
    return out


def now_pct(name, c, lv):
    """不练技能、按现在技能的估计成功率（若 exam_chance.json 已录入实机观察值则优先使用）。"""
    ch = (R.EXAM_CHANCE.get(name) or {}).get(c)
    if ch is not None:
        return ch
    q = R.exam_req(name, c)
    if not q:
        return None
    from planner import exam_rate
    return exam_rate(lv - q[0], q[1])


MID = "中级"


def _metrics(p, acts, total, gold):
    """路线的能力加点、点数、加权分、保底（点数/加权）、金币、Lv36 前换职/考试次数——分开给，不合成净值（Yizhuo 11-17）。"""
    g, done, used = [0] * 9, 0, {}
    for st, (a, c) in enumerate(acts):
        if a == "升级":
            g = [x + y for x, y in zip(g, p.result(st, p.level + done, c)[1])]
            used[c] = used.get(c, 0) + 1
            done += 1
    lifts = [(i, x, v) for ls in p.floor_lifts(acts).values() for i, x, v in ls]
    sw36 = p.count_switches(acts, before_lv=36)
    return {"g": g, "total": total, "gold": gold, "end": p.level + done, "used": used,
            "sw36": sw36["switches"], "exams36": sw36["exams"],
            "floorPts": sum(v - x for _, x, v in lifts), "floorW": sum(p.weights[i] * (v - x) for i, x, v in lifts),
            "floor": [f"{STATS[i]} {x}→{v}" for i, x, v in lifts]}


def skip_mid(name, target, pre=None):
    """11-18 Yizhuo：规划里要「跳过」的那一级，判定值好（能考过）的话改成考一个中级职业，能不能提高数值。
    每个跳过的种子 × 每个没有的中级职业：这一步改考它（考过才算）、其余照规则走，和原路线按同样多的乱数比。
    所有档位都列（不分 P0/P1/P2）；要练技能的写段数，不练的成功率也写出来。"""
    if pre is not None:
        p, pl = pre
    else:
        p = R.make_planner(name, target)
        pl = p.rule_plan()
    # 11-23 Yizhuo（「要先练 6 段的为什么需要考虑」）：不练技能的档位（P1/P2）只有规则破例的那个中级可以练，其余要练的标「规则不考虑」，页面不拿它当建议
    no_train = not R.TRAIN_ALLOWED[R.tier_of(name)]
    mid_ok = getattr(p, "mid_trained", None)
    if pl is None:
        return {"target": target, "skips": []}
    base_acts, base_at, base_tg = pl.raw_actions, dict(p.exam_at or {}), list(pl.targets)
    S = len(base_acts)
    base_exams = [c for a, c in base_acts if a == "考试"]
    if not any(a != "升级" and c0 == "跳过" for a, c0 in base_acts):
        return {"target": target, "seeds": S, "skips": [], "baseExams": base_exams}
    # 原路线（同一个窗口）重算一遍，拿加点/保底
    sv_budget, sv_ea = getattr(p, "seed_budget", None), p.exam_at
    p.seed_budget, p.exam_at = S, base_at
    try:
        rb = p.rule_run(base_tg)
    finally:
        p.seed_budget, p.exam_at = sv_budget, sv_ea
    base = _metrics(p, rb[0], rb[2], rb[3])
    base["gold"] = pl.gold          # 没用来升级的职业按跳过算钱（和路线页一致）
    q = planner(name, target, True)   # 允许先练技能的版本（只用来判断能不能考过、算这个职业）
    q.exam_at = {}
    mids = [c for c in R.EXAM_OPTIONS[name] if R._TIER_OF(c) == MID and c not in R.OWNED[name] and c not in base_tg]
    out = []
    done = 0
    for st, (a, c0) in enumerate(base_acts):
        lv = p.level + done
        if a == "升级":
            done += 1
            continue
        if c0 != "跳过":
            continue
        row = {"step": st, "lv": lv, "roll": round(p.exam_value(st), 2), "opts": []}
        for c in mids:
            pct, pnow = q.exam_pct(c, lv), now_pct(name, c, lv)
            roll = p.exam_value(st)
            ok, oknow = pct is not None and roll < pct, pnow is not None and roll < pnow
            o = {"cls": c, "pct": pct, "pctNow": pnow, "ok": ok, "okNow": oknow,
                 "ranks": 0 if oknow else q.exam_train_ranks.get(c, 0), "train": [] if oknow else (q.exam_train.get(c) or [])}
            o["ruleBlocked"] = bool(o["ranks"]) and no_train and c != mid_ok
            if not ok:
                out_why = "判定值高于成功率，考不过" if pct else "等级/技能不够，成功率 0"
                row["opts"].append(dict(o, why=out_why))
                continue
            q.exam_at, q.seed_budget = {**base_at, st: c}, S
            try:
                r = q.rule_run(base_tg + [c], (c,))
            finally:
                q.seed_budget = None
            if r is None or ("考试", c) not in r[0]:
                row["opts"].append(dict(o, ok=False, why="照规则走不通"))
                continue
            m = _metrics(q, r[0], r[2], r[3])
            ub = q.class_usage_breakdown(r[0], c)
            # 考进去却没用来升级：页面上会显示成「跳过」，金币按初级算，但保底照拿
            if not m["used"].get(c):
                m["gold"] -= p.permit_gold[MID] - p.permit_gold["初级"]
            cf_sm = comparison_fields(q, r[0], rb[0], f"改考{c}", "原跳过路线")
            sw_a = int(m.get("sw36", 0))
            sw_b = int(base.get("sw36", 0))
            ex_a = int(m.get("exams36", 0))
            ex_b = int(base.get("exams36", 0))
            d = {"g": [x - y for x, y in zip(m["g"], base["g"])], "pts": sum(m["g"]) - sum(base["g"]),
                 "total": round(m["total"] - base["total"], 1),
                 "floorPts": m["floorPts"] - base["floorPts"], "floorW": m["floorW"] - base["floorW"],
                 "gold": m["gold"] - base["gold"],
                 "switchesBefore36": sw_a, "baseSwitchesBefore36": sw_b, "switchDiff": sw_a - sw_b,
                 "examsBefore36": ex_a, "baseExamsBefore36": ex_b, "examDiff": ex_a - ex_b,
                 **cf_sm}
            # 只用来排序/标记：规划器内部换算（加权分 + 转职保底 − 金币折算 − 段×每段扣分），页面不合成一个数
            inner = d["total"] + d["floorW"] - gold_cost(d["gold"], p.gold_per_pt) - o["ranks"] * R.TRAIN_PTS[R.tier_of(name)]
            later = [(x, c2) for x, (a2, c2) in enumerate(r[0]) if a2 == "考试" and x != st]
            o.update(d=d, used=ub["used"], usedStrict=ub["strict"], usedTied=ub["tied"],
                     floor=[f for f in m["floor"] if f not in base["floor"]],
                     worth=inner >= R.MIN_EXAM_GAIN and not o["ruleBlocked"], inner=round(inner, 1),
                     acts=[f"{'跳过' if c2 == '跳过' else '考' + c2}@{x}" for x, c2 in later])
            row["opts"].append(o)
        row["opts"].sort(key=lambda o: (not o["ok"], -o.get("inner", -999), o.get("d", {}).get("switchesBefore36", 99), o.get("d", {}).get("examsBefore36", 99)))
        out.append(row)
    return {"target": target, "seeds": S, "skips": out, "baseExams": base_exams,
            "baseSwitchesBefore36": int(base.get("sw36", 0)), "baseExamsBefore36": int(base.get("exams36", 0))}


def floor_only_option(P, bT, c, name, rec, blocked, S=None, base_label="基准"):
    """11-27 Yizhuo：显式评估「只考进该职业吃转职保底、全程不用它升级」的方案（如努蒂奴重装步兵只吃防保底、仍用飞鸵兵升级）。"""
    if not (getattr(P, "floors", None) or {}).get(c) or not bT:
        return None
    best = None
    sv_ea = getattr(P, "exam_at", None)
    lim = S if S is not None else P.n_seeds
    try:
        for st in range(lim):
            P.exam_at = {**(sv_ea or {}), st: c}
            a_fo = run(P, [c], S=S, no_level=(c,))
            if not a_fo or st >= len(a_fo["acts"]) or a_fo["acts"][st] != ("考试", c):
                continue
            if st not in a_fo["floor"]:
                continue   # 这一步考进去没有触发转职保底，不算「仅吃转职保底」
            key = (a_fo["total"], sum(a_fo["g"]), -a_fo["gold"], -st)
            if best is None or key > best[0]:
                best = (key, st, a_fo)
    finally:
        P.exam_at = sv_ea
    if best is None:
        return None
    _, st, a_fo = best
    lv = a_fo["lv_exam"][c][1]
    dT = diff(a_fo, bT, P, f"仅吃{c}转职保底", base_label)
    if rec and rec.raw_actions:
        cf_r = comparison_fields(P, a_fo["acts"], rec.raw_actions, f"仅吃{c}转职保底", "现在路线")
        dT["levelDiffVsRoute"] = cf_r["levelDiff"]
        dT["extraSeedsVsRoute"] = cf_r["extraSeeds"]
        dT["seedDiffVsRoute"] = cf_r["seedDiff"]
        dT["seedDiffVsRouteDetail"] = cf_r["seedDiffDetail"]
    return {
        "cls": c, "tier": R._TIER_OF(c), "ok": True, "floorOnly": True, "lv": lv, "roll": round(P.exam_value(st), 2),
        "pct": P.exam_pct(c, lv), "pctNow": now_pct(name, c, lv),
        "train": (P.exam_train.get(c) or []) if P.exam_train_ranks.get(c) else [], "ranks": P.exam_train_ranks.get(c, 0),
        "used": 0, "usedStrict": 0, "usedTied": 0, "used45": 0,
        "floor": [f"{STATS[i]} {x}→{v}" for lifts in a_fo["floor"].values() for i, x, v in lifts],
        "toT": dT, "after": None, "rec": False,
        "ruleBlocked": blocked,
    }


_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/compare.py",
    "levelup/rng/make_options.py",
    "modules/route/config_loader.py",
)


def _build_uncached(name):
    T = R.TARGET[name]
    rp = R.make_planner(name, T)
    req_list = list(rp.required)
    req_set = set(req_list)
    base_label = f"仅考必考({'+'.join(req_list)})基准" if req_list else "不考新职业基准"
    out = {"name": name, "tier": R.tier_of(name), "level": R.current_state(name)[1], "target": T,
           "owned": list(R.OWNED[name]), "required": req_list, "baselineLabel": base_label,
           "trainAllowed": R.TRAIN_ALLOWED[R.tier_of(name)], "options": []}
    pT = planner(name, T, True)
    import timing
    with timing.timed("make_options.rec_plan"):
        rec = rp.rule_plan()
    S_T = len(rec.raw_actions) if rec and rec.raw_actions else pT.n_seeds
    mid_ok = getattr(rp, "mid_trained", None)   # P1/P2 规则破例可以练的那个中级
    # 11-23 Yizhuo（「要先练 6 段的为什么需要考虑」）：不练技能的档位按规则算（不练，只有破例的那个中级可以练）；
    # 不练考不过的职业才用「先练够」的版本算出来，标「规则不考虑」，页面折起来
    pR = pT
    if not out["trainAllowed"]:
        pR = planner(name, T, False)
        if mid_ok and mid_ok in pR.exam_req and pR.exam_req[mid_ok][1] > 0:
            pR.exam_train_ranks = {mid_ok: pR.exam_req[mid_ok][1]}
            pR.exam_req = dict(pR.exam_req, **{mid_ok: (pR.exam_req[mid_ok][0], 0)})
            pR.exam_chance = {k: v for k, v in (pR.exam_chance or {}).items() if k != mid_ok}
    out["recommended"] = [c for a, c in rec.raw_actions if a == "考试" and c != "跳过" and c not in req_set]
    # 基准路线只算一次（此前在每个职业循环内重复算 15 遍）；且 PR40 已移除「→45 额外影响」列，不再做无效 p45 求解
    with timing.timed("make_options.baseline"):
        bR = run(pR, [], S=S_T)
    out["baseSwitchesBefore36"] = int(bR.get("sw36", 0)) if bR else 0
    out["baseExamsBefore36"] = int(bR.get("exams36", 0)) if bR else 0
    bT_cache = [bR if pT is pR else None]
    def get_bT():
        if bT_cache[0] is None:
            with timing.timed("make_options.baseline"):
                bT_cache[0] = run(pT, [], S=S_T)
        return bT_cache[0]

    # 现在规划器推荐的组合，和基准比（严格按同乱数长度 S_T）
    if out["recommended"]:
        with timing.timed("make_options.recRow_toT"):
            rT = run(pR, out["recommended"], S=S_T)
        dT = diff(rT, bR, pR, "推荐组合", base_label)
        out["recRow"] = {"toT": dT, "after": None}
    for c in rp.exam_options:
        if c in R.OWNED[name] or c in req_set:
            continue
        P, b_cur, blocked = pR, bR, False
        with timing.timed("make_options.cls_toT"):
            aT = run(P, [c], S=S_T)
        if P is not pT and (not aT or c not in aT["lv_exam"]):
            P, b_cur, blocked = pT, get_bT(), True
            with timing.timed("make_options.cls_toT"):
                aT = run(P, [c], S=S_T)
        if not aT or c not in aT["lv_exam"]:
            out["options"].append({"cls": c, "tier": R._TIER_OF(c), "ok": False, "why": "到目标级前没有能考过的种子"})
            continue
        st, lv = aT["lv_exam"][c]
        ub = P.class_usage_breakdown(aT["acts"], c)
        dT = diff(aT, b_cur, P, f"考{c}", base_label)
        if rec and rec.raw_actions:
            cf_r = comparison_fields(P, aT["acts"], rec.raw_actions, f"考{c}", "现在路线")
            dT["levelDiffVsRoute"] = cf_r["levelDiff"]
            dT["extraSeedsVsRoute"] = cf_r["extraSeeds"]
            dT["seedDiffVsRoute"] = cf_r["seedDiff"]
            dT["seedDiffVsRouteDetail"] = cf_r["seedDiffDetail"]
        out["options"].append({
            "cls": c, "tier": R._TIER_OF(c), "ok": True, "lv": lv, "roll": round(P.exam_value(st), 2),
            "pct": P.exam_pct(c, lv), "pctNow": now_pct(name, c, lv),
            "train": (P.exam_train.get(c) or []) if P.exam_train_ranks.get(c) else [], "ranks": P.exam_train_ranks.get(c, 0),
            "used": ub["used"], "usedStrict": ub["strict"], "usedTied": ub["tied"], "used45": 0,
            "floor": [f"{STATS[i]} {x}→{v}" for lifts in aT["floor"].values() for i, x, v in lifts],
            "toT": dT, "after": None, "rec": c in out["recommended"],
            "ruleBlocked": blocked})
        # 若该职业存在转职保底且常规方案里用它升了级，额外列出「仅吃转职保底、升级不切它」方案供对比
        if ub["used"] > 0:
            with timing.timed("make_options.floor_only"):
                fo = floor_only_option(P, b_cur, c, name, rec, blocked, S=S_T, base_label=base_label)
            if fo:
                out["options"].append(fo)
    with timing.timed("make_options.skip_mid_T"):
        smT = skip_mid(name, T, pre=(rp, rec))
    sm45 = []
    if T < 45:
        with timing.timed("make_options.skip_mid_45"):
            sm45 = [skip_mid(name, 45)]
    out["skipMid"] = [smT] + sm45
    out["options"].sort(key=lambda o: (
        not o.get("ok"),
        -(o.get("toT", {}).get("total", -999)),
        o.get("toT", {}).get("switchesBefore36", 99),
        o.get("toT", {}).get("examsBefore36", 99),
        bool(o.get("floorOnly")),
    ))
    return out


@__import__("timing").timed("make_options.build（每人）")
def build(name):
    import rng_cache
    return rng_cache.cached_char_build("make_options", name, _CACHE_CODE_FILES, lambda: _build_uncached(name))


if __name__ == "__main__":
    import timing
    res = {n: build(n) for n in R.ORDER}
    with timing.timed("make_options.json_dump"):
        with open(os.path.join(HERE, "options.json"), "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    for n, v in res.items():
        print(n, v["tier"], f"Lv{v['level']}→{v['target']}", "推荐", v["recommended"])
        for o in v["options"][:6]:
            if o.get("ok"):
                tag = "[仅吃转职保底]" if o.get("floorOnly") else ("*" if o["rec"] else "")
                print(f"   {o['cls']}{tag} Lv{o['lv']} 判定{o['roll']} 估{o['pct']} 练{o['ranks']} 用{o['used']}({o.get('usedStrict',0)}优+{o.get('usedTied',0)}同) "
                      f"到{v['target']} 净{o['toT']['net']:+} 分{o['toT']['total']:+} 金{o['toT']['gold']:+}")
