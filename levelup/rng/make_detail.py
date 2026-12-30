"""每个角色的完整成长档案（给「角色成长详情」页用），存为 detail.json。

  * 入队：等级、职业、初始能力（不含职业补正）
  * 过去：逐级加点（迪从 Lv1 起逐级反推；其他人从第一条观星记录起，之前只有合计）
  * 现在：当前截图 → 去掉职业补正、▲（兵种精通 / 坐骑 / 装备）→ 裸能力
  * 未来：到目标级每一步，所有职业（已有 + 可考）各会涨什么、多少分，建议和原因
  * 考试收益：推荐路线里每次考试，和「不考这次」的最优路线比，到目标级多/少几点、几分
"""
import json
import os

from fe_growth import STATS, exam_roll, level_up
from planner import _TIER, _TIER_RANK, gains_text, plan_all
from run_plans import (OWNED, EXAM_OPTIONS, REQUIRED, EXAM_CHANCE, CURRENT, data, make_planner,
                       records, ORDER, MAX_EXAMS, TARGET as _TARGETS, BOOST, class_bonus)
from run_plans import shot as shot_of

HERE = os.path.dirname(os.path.abspath(__file__))
KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"]

_chars = {c["name"]: c for c in json.load(open(os.path.join(HERE, "fw_characters.json"), encoding="utf-8"))}
_cls = {c["name"]: c for c in json.load(open(os.path.join(HERE, "fw_classes.json"), encoding="utf-8"))}


# 入队（初始能力不含职业补正）。来源 fire-emblem-fw.site，按 global.fireemblem.top / Yizhuo 确认的改。
JOIN_FIX = {"迪托利希": {"spd": 10, "dex": 11},   # global 站：速10 技11（种子反推也证实）
            }
JOIN_LEVEL = {"米迦艾拉": 5}                      # Yizhuo 11-02 确认 Lv5 入队
JOIN_NOTE = {"乌尔坦德": "网站的初始能力可能不对（她现在的能力有几项比网站初始值还低）",
             "米迦艾拉": "网站写 Lv1，实际 Lv5 入队；能力按网站（= 她 Lv5 入队时的值）",
             "伊欧": "Lv20 入队，骑罗西南"}

# ▲（截图里黄色上箭头）= 兵种精通技能 / 坐骑属性 / 装备，显示顺序 HP 力 魔 速 技 防 魔防 幸 魅


def _raw_train_ranks(p, cls):
    ranks = getattr(p, "exam_train_ranks", None) or {}
    if cls in ranks:
        return int(ranks[cls])
    req = (getattr(p, "exam_req", None) or {}).get(cls)
    if req and len(req) >= 2:
        return int(req[1])
    return 0


def _dynamic_exam_pred(p, cls, lv):
    if not cls:
        return ""
    pct = p.exam_pct(cls, lv)
    tr = (getattr(p, "exam_train", None) or {}).get(cls) or []
    if pct is None:
        return "待实测"
    if not tr:
        return f"估 {pct}%（技能与等级已达标）"
    return f"练后估 {pct}%（当前缺 {'、'.join(tr)}）"


def vec(d):
    return [d[k] for k in KEYS]


def wsum(g, w):
    return sum(a * b for a, b in zip(g, w))


def _past_tradeoffs(name, seed, lv, kind, actual_cls, actual_gains, owned_pool, all_pool, weights):
    """计算某条历史等级/考试记录在同颗种子下的其他职业取舍（不暴露任何裸种子或判定值）。"""
    if seed is None or lv is None:
        return None
    p_tmp = make_planner(name, _TARGETS[name])
    if kind == "升级":
        act_g = tuple(int(x) for x in actual_gains)
        act_pts = sum(act_g)
        act_w = wsum(act_g, weights)

        # 1) 已有职业池对比
        by_vec_owned = {}
        for c in owned_pool:
            if c == actual_cls:
                continue
            try:
                g = tuple(int(x) for x in level_up(seed, p_tmp._growth_for(c, lv), 2).gains)
            except Exception:
                continue
            by_vec_owned.setdefault(g, []).append(c)

        same_owned = list(by_vec_owned.pop(act_g, []))
        other_owned = []
        for g, clist in by_vec_owned.items():
            dg = [g[i] - act_g[i] for i in range(9)]
            dpts = sum(g) - act_pts
            dw = wsum(g, weights) - act_w
            parts = []
            for i in range(9):
                if dg[i] > 0:
                    parts.append(f"+{STATS[i]}" if dg[i] == 1 else f"+{STATS[i]}{dg[i]}")
                elif dg[i] < 0:
                    parts.append(f"−{STATS[i]}" if dg[i] == -1 else f"−{STATS[i]}{-dg[i]}")
            other_owned.append(dict(
                classes=clist,
                gains=[STATS[i] for i in range(9) if g[i]],
                pts=sum(g),
                w=wsum(g, weights),
                deltaPts=dpts,
                deltaW=dw,
                diffText=" ".join(parts) or "同加点",
            ))
        other_owned.sort(key=lambda x: (-x["deltaW"], -x["deltaPts"], x["classes"][0]))

        # 2) 全初级+中级职业上限（若存在更高分或同分更多点）
        best_all_key = (act_w, act_pts)
        best_all_vec = act_g
        best_all_classes = [actual_cls] if actual_cls else []
        for c in all_pool:
            try:
                g = tuple(int(x) for x in level_up(seed, p_tmp._growth_for(c, lv), 2).gains)
            except Exception:
                continue
            k = (wsum(g, weights), sum(g))
            if k > best_all_key:
                best_all_key = k
                best_all_vec = g
                best_all_classes = [c]
            elif k == best_all_key and g == best_all_vec and c not in best_all_classes:
                best_all_classes.append(c)

        best_all = None
        if best_all_key > (act_w, act_pts):
            dg = [best_all_vec[i] - act_g[i] for i in range(9)]
            parts = []
            for i in range(9):
                if dg[i] > 0:
                    parts.append(f"+{STATS[i]}" if dg[i] == 1 else f"+{STATS[i]}{dg[i]}")
                elif dg[i] < 0:
                    parts.append(f"−{STATS[i]}" if dg[i] == -1 else f"−{STATS[i]}{-dg[i]}")
            best_all = dict(
                classes=best_all_classes,
                gains=[STATS[i] for i in range(9) if best_all_vec[i]],
                pts=sum(best_all_vec),
                w=wsum(best_all_vec, weights),
                deltaPts=sum(best_all_vec) - act_pts,
                deltaW=wsum(best_all_vec, weights) - act_w,
                diffText=" ".join(parts) or "同加点",
            )
        is_best_owned = all(x["deltaW"] <= 0 for x in other_owned)
        return dict(
            kind="level_up",
            isBestOwned=is_best_owned,
            sameOwned=same_owned,
            otherOwned=other_owned,
            bestAll=best_all,
        )

    # 考试 / 跳过步：展示若此步直接升级可获得的已有最佳与全职业上限（不含裸种子/判定值）
    def _best_for_pool(pool):
        bk = (-1, -1)
        bv = None
        bc = []
        for c in pool:
            try:
                g = tuple(int(x) for x in level_up(seed, p_tmp._growth_for(c, lv), 2).gains)
            except Exception:
                continue
            k = (wsum(g, weights), sum(g))
            if k > bk:
                bk = k
                bv = g
                bc = [c]
            elif k == bk and g == bv and c not in bc:
                bc.append(c)
        if bv is None:
            return None
        return dict(
            classes=bc,
            gains=[STATS[i] for i in range(9) if bv[i]],
            pts=sum(bv),
            w=wsum(bv, weights),
        )

    return dict(
        kind="exam",
        ifUpOwned=_best_for_pool(owned_pool),
        ifUpAll=_best_for_pool(all_pool),
    )


def past_rows(name):
    """过去逐级：每条含 lv/cls/kind/g/note/origin/alts（不含裸种子暴露），以及第一条记录前的等级。"""
    p_ref = make_planner(name, _TARGETS[name])
    owned_pool = list(p_ref.owned)
    all_pool = list(dict.fromkeys(list(p_ref.owned) + list(p_ref.exam_options)))
    weights = p_ref.weights

    if name == "迪托利希":
        raw_rows = json.load(open(os.path.join(HERE, "di_full_chain.json"), encoding="utf-8"))
        out = []
        seen_seeds = set()
        for r in raw_rows:
            sd = r.get("seed")
            if sd is not None:
                seen_seeds.add(sd)
            lv_str = str(r.get("lv") or "")
            frm_lv = None
            try:
                frm_lv = int(lv_str.replace("Lv", "").split("→")[0])
            except Exception:
                frm_lv = None
            alts = _past_tradeoffs(name, sd, frm_lv, r["kind"], r.get("cls") or "", r.get("g") or [0] * 9, owned_pool, all_pool, weights)
            out.append(dict(
                lv=r["lv"],
                cls=r["cls"],
                kind=r["kind"],
                g=r["g"],
                note=r.get("note", ""),
                origin="rng_inferred",
                alts=alts,
            ))
        # 追加 di_full_chain.json 之后（Lv25+）来自上传快照的实机记录，补齐至最新等级
        for r in records(name):
            sd = r.get("seed")
            if sd is not None and sd in seen_seeds:
                continue
            if r["frm"] is not None and r["frm"] < 25 and sd is None:
                continue
            orig = r.get("origin") or ("snapshot_upload" if r.get("inferred") else "rng_inferred")
            if r["ok"] is None:
                alts = _past_tradeoffs(name, sd, r["frm"], "考试", "", [0] * 9, owned_pool, all_pool, weights)
                out.append(dict(lv=f"Lv{r['frm']}", cls="", kind="考试", g=[0] * 9, note="未记录的历史考试步", origin=orig, alts=alts))
            elif not r["ok"]:
                alts = _past_tradeoffs(name, sd, r["frm"], "考试", r["cls"], [0] * 9, owned_pool, all_pool, weights)
                out.append(dict(lv=f"Lv{r['frm']}", cls=r["cls"], kind="考试", g=[0] * 9, note=r.get("note") or "考试/跳过", origin=orig, alts=alts))
            else:
                g = r["gains"]
                note = r.get("note", "")
                if sd is not None:
                    pred = [int(x) for x in level_up(sd, data.growth(name, r["cls"], r["frm"]), 2).gains]
                    if pred != g and not r.get("inferred"):
                        note = f"原记录为「{gains_text(g)}」，校正为「{gains_text(pred)}」"
                        g = pred
                alts = _past_tradeoffs(name, sd, r["frm"], "升级", r["cls"], g, owned_pool, all_pool, weights)
                out.append(dict(lv=f"Lv{r['frm']}→{r['frm'] + 1}", cls=r["cls"], kind="升级", g=g, note=note, origin=orig, alts=alts))
        return out, None

    out = []
    first_lv = None
    for r in records(name):
        if first_lv is None:
            first_lv = r["frm"]
        sd = r.get("seed")
        orig = r.get("origin") or ("snapshot_upload" if r.get("inferred") else "rng_inferred")
        if r["ok"] is None:
            alts = _past_tradeoffs(name, sd, r["frm"], "考试", "", [0] * 9, owned_pool, all_pool, weights)
            out.append(dict(lv=f"Lv{r['frm']}", cls="", kind="考试", g=[0] * 9, note="未记录的历史考试步", origin=orig, alts=alts))
        elif not r["ok"]:
            alts = _past_tradeoffs(name, sd, r["frm"], "考试", r["cls"], [0] * 9, owned_pool, all_pool, weights)
            note = r.get("note") or ("跳过" if not r["cls"] else "考试")
            out.append(dict(lv=f"Lv{r['frm']}", cls=r["cls"], kind="考试", g=[0] * 9, note=note, origin=orig, alts=alts))
        else:
            g = r["gains"]
            note = r.get("note", "")
            if sd is not None:
                pred = [int(x) for x in level_up(sd, data.growth(name, r["cls"], r["frm"]), 2).gains]
                if pred != g and not r.get("inferred"):
                    note = f"原记录为「{gains_text(g)}」，校正为「{gains_text(pred)}」"
                    g = pred
            alts = _past_tradeoffs(name, sd, r["frm"], "升级", r["cls"], g, owned_pool, all_pool, weights)
            out.append(dict(lv=f"Lv{r['frm']}→{r['frm'] + 1}", cls=r["cls"], kind="升级", g=g, note=note, origin=orig, alts=alts))
    return out, first_lv


def _build_uncached(name):
    ch = _chars[name]
    shot = shot_of(name)
    cur_cls = shot["class"]
    bonus = class_bonus(cur_cls)
    boost, boost_note = BOOST.get(name, ([0] * 9, "无"))
    raw_now = [s - b - x for s, b, x in zip(shot["stats"], bonus, boost)]

    join = vec(ch["baseStats"])
    for k, v in JOIN_FIX.get(name, {}).items():
        join[KEYS.index(k)] = v
    join_lv = JOIN_LEVEL.get(name, ch["baseLevel"])

    past, first_lv = past_rows(name)
    # 截图之后已经做了的记录（等级 > 截图等级）不算在截图里
    rec_gain = [0] * 9
    for r in past:
        if r["kind"] == "升级":
            rec_gain = [a + b for a, b in zip(rec_gain, r["g"])]
    # 截图等级之后还有的记录加点（规划起点 = 截图 + 这些）
    after = [0] * 9
    for r in records(name):
        if r["ok"] and r["to"] and r["to"] > shot["level"]:
            after = [a + b for a, b in zip(after, r["gains"])]
    raw_start = [a + b for a, b in zip(raw_now, after)]

    if name == "迪托利希":
        gap = None
    else:
        before = [n - j - rg + af for n, j, rg, af in zip(raw_now, join, rec_gain, after)]
        gap = dict(frm=join_lv, to=first_lv, g=before, n=(first_lv or join_lv) - join_lv)

    # ---------- 未来 ----------
    import timing
    p = make_planner(name, _TARGETS[name])
    p_exam_set = set(p.exam_options)
    p_req_set = set(p.required)
    W = p.weights
    with timing.timed("make_detail.plan_all"):
        plans, k = plan_all(p, MAX_EXAMS)
    plan = plans[k]
    everyone = list(dict.fromkeys(list(p.owned) + list(p.exam_options)))
    have = list(p.owned)
    fut = []
    stats = list(raw_start)
    cur_str = p.str_start
    main = OWNED[name][0]
    with timing.timed("make_detail.future_opts"):
        for r in plan.rows:
            have_t = tuple(have)
            if r.action == "升级":
                lv = r.level_from
                opts = []
                for c in everyone:
                    s, g = p.score_at(r.step, lv, c, cur_str, have_t)
                    opts.append(dict(cls=c, owned=c in have, g=list(g), s=s))
                opts.sort(key=lambda o: (
                    -o["s"],
                    -sum(o["g"]),
                    0 if o["owned"] else 1,
                    -_TIER_RANK.get(_TIER.get(o["cls"], ""), 0),
                    _raw_train_ranks(p, o["cls"]),
                    o["cls"],
                ))
                best_owned = max((o for o in opts if o["owned"]), key=lambda o: o["s"])
                why = []
                if r.balance_note:
                    why.append(r.balance_note)
                elif r.score >= best_owned["s"]:
                    tied = [o["cls"] for o in opts if o["owned"] and o["s"] == r.score and o["cls"] != r.cls]
                    why.append(f"已有职业里分最高（{r.score} 分）" + (f"，和{'、'.join(tied)}同分" if tied else ""))
                if r.str_note:
                    why.append(r.str_note)
                if r.cls in p_req_set or r.cls in (p.prefer or {}):
                    why.append(f"同分或差一点时优先用{r.cls}，练兵种精通")
                better = [o for o in opts if not o["owned"] and o["s"] > r.score]
                if better:
                    b = better[0]
                    top_tied = [o["cls"] for o in better if o["s"] == b["s"] and o["g"] == b["g"]]
                    tied_names = "/".join(top_tied)
                    why.append(f"没考到的{tied_names}这一级 {b['s']} 分（{gains_text(b['g'])}），比现在多 {b['s'] - r.score} 分，但为它多考一次不划算或来不及")
                stats = [a + b for a, b in zip(stats, r.gains)]
                if cur_str is not None:
                    cur_str += r.gains[1]
                fut.append(dict(kind="升级", step=r.step + 1, lv=f"Lv{lv}→{lv + 1}", cls=r.cls, g=list(r.gains), s=r.score,
                                opts=opts, why="；".join(why), stats=list(stats)))
            else:
                v = p.exam_value(r.step)
                real = r.cls in p_exam_set
                lv_ex = p.level + sum(f["kind"] == "升级" for f in fut)
                if real and r.cls not in have:
                    have.append(r.cls)
                lvl_opts = []
                for c in everyone:
                    s, g = p.score_at(r.step, lv_ex, c, cur_str, have_t)
                    lvl_opts.append(dict(cls=c, owned=c in have, g=list(g), s=s))
                lvl_opts.sort(key=lambda o: (
                    -o["s"],
                    -sum(o["g"]),
                    0 if o["owned"] else 1,
                    -_TIER_RANK.get(_TIER.get(o["cls"], ""), 0),
                    _raw_train_ranks(p, o["cls"]),
                    o["cls"],
                ))
                chance = (EXAM_CHANCE.get(name) or {}).get(r.cls)
                fut.append(dict(kind="考试", step=r.step + 1, cls=r.cls if real else "", roll=round(v, 2), s=r.score,
                                g=list(r.gains), opts=lvl_opts, chance=chance, pred=_dynamic_exam_pred(p, r.cls, lv_ex) if real else ""))
    total_g = [0] * 9
    for f in fut:
        if f["kind"] == "升级":
            total_g = [a + b for a, b in zip(total_g, f["g"])]

    # ---------- 考试收益（严格同等乱数 + 含转职保底 + 明确等级差与额外消耗乱数能力值/完整排列） ----------
    from compare import comparison_fields
    base_acts = tuple(getattr(plan, "raw_actions", None) or [(r.action, r.cls) for r in plan.rows])
    S_base = len(base_acts)
    base_fl = p.floor_lifts(base_acts)
    base_fl_g = [0] * 9
    for lifts in base_fl.values():
        for i, x, v in lifts:
            base_fl_g[i] += v - x
    base_tot_g = [a + b for a, b in zip(total_g, base_fl_g)]
    base_fl_w = p.floor_value(base_acts)
    base_w_all = plan.total + base_fl_w
    base_gold = getattr(plan, "gold", 0) or 0
    base_net = p.plan_net(base_acts, plan.total, base_gold)
    base_end_lv = p.level + sum(1 for a, _ in base_acts if a == "升级")

    exams = []
    with timing.timed("make_detail.exam_benefit"):
        for f in fut:
            if f["kind"] != "考试":
                continue
            q = make_planner(name, _TARGETS[name])
            q.seed_budget = S_base
            if not f["cls"]:
                q.no_skip_steps = {f["step"] - 1}   # 跳过的价值：这一步不跳、照常升级
            if f["cls"]:
                q.exam_options = tuple(c for c in q.exam_options if c != f["cls"])
                q.required = tuple(c for c in q.required if c != f["cls"])
                q.prefer = {c: v for c, v in (q.prefer or {}).items() if c != f["cls"]}
            try:
                alt = q.best_plan(max(plan.exams - 1, 0))
                if alt is None:   # 去掉这场后满足不了「至少一个中级」：按不要求中级比较这场考试的价值
                    q.require_mid = False
                    alt = q.best_plan(max(plan.exams - 1, 0))
            finally:
                q.seed_budget = None
            alt_acts = tuple(getattr(alt, "raw_actions", None) or [(r.action, r.cls) for r in alt.rows])
            ag = [0] * 9
            for r in alt.rows:
                if r.action == "升级":
                    ag = [a + b for a, b in zip(ag, r.gains)]
            alt_fl = q.floor_lifts(alt_acts)
            alt_fl_g = [0] * 9
            for lifts in alt_fl.values():
                for i, x, v in lifts:
                    alt_fl_g[i] += v - x
            alt_tot_g = [a + b for a, b in zip(ag, alt_fl_g)]
            alt_fl_w = q.floor_value(alt_acts)
            alt_w_all = alt.total + alt_fl_w
            alt_gold = getattr(alt, "gold", 0) or 0
            alt_net = q.plan_net(alt_acts, alt.total, alt_gold)
            alt_end_lv = q.level + sum(1 for a, _ in alt_acts if a == "升级")
            diff = [a - b for a, b in zip(base_tot_g, alt_tot_g)]
            cls_lbl = f["cls"] or "跳过"
            alt_exams = [r.cls for r in alt.rows if r.action == "考试"]
            alt_lbl = "改走(" + "+".join(alt_exams) + ")" if alt_exams else "不考新职业"
            cf = comparison_fields(p, base_acts, alt_acts, f"现路线({cls_lbl})", alt_lbl)
            exams.append(dict(step=f["step"], cls=cls_lbl, roll=f["roll"], diff=diff,
                              pts=sum(diff), pts_no_hp=sum(diff[1:]), pts_hp=diff[0],
                              wdiff=base_w_all - alt_w_all, floorW=base_fl_w - alt_fl_w,
                              endBase=base_end_lv, endAlt=alt_end_lv,
                              alt_exams=alt_exams, alt_label=alt_lbl,
                              req=f["cls"] in p_req_set,
                              dgold=base_gold - alt_gold,
                              net=round(base_net - alt_net, 1),
                              **cf))

    return dict(
        name=name, weights=W,
        join=dict(lv=join_lv, cls=ch["startClass"], stats=join, note=JOIN_NOTE.get(name, "")),
        gap=gap, past=past,
        now=dict(lv=shot["level"], cls=cur_cls, shot=shot["stats"], bonus=bonus, boost=boost, boost_note=boost_note,
                 raw=raw_now, after=after, raw_start=raw_start, start_lv=p.level),
        future=fut, total=total_g, wtotal=plan.total, exams_n=plan.exams,
        plan_scores=[pl.total if pl and pl.rows else None for pl in plans],
        exam_benefit=exams, owned=list(p.owned),
        options=[c for c in p.exam_options if c not in p.owned],
        required=list(p.required),
        end=stats,
    )


_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/compare.py",
    "levelup/rng/make_detail.py",
    "levelup/rng/di_full_chain.json",
    "modules/route/config_loader.py",
)


@__import__("timing").timed("make_detail.build（每人）")
def build(name):
    import rng_cache
    return rng_cache.cached_char_build("make_detail", name, _CACHE_CODE_FILES, lambda: _build_uncached(name))


if __name__ == "__main__":
    import sys
    names = sys.argv[1:] or ORDER
    out = {}
    path = os.path.join(HERE, "detail.json")
    if os.path.exists(path) and sys.argv[1:]:
        out = json.load(open(path, encoding="utf-8"))
    for n in names:
        out[n] = build(n)
        d = out[n]
        print(n, "Lv", d["now"]["start_lv"], "→", _TARGETS[n], "考", d["exams_n"], "次", "合计", gains_text(d["total"]), d["wtotal"],
              [(e["cls"], e["pts"], e["wdiff"]) for e in d["exam_benefit"]], flush=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
