"""长线观星（按单项能力）：每人从现在的种子起往后 40 级，默认按角色当前实机职业的真实成长率
（个人基础 + 职业修正，下限 0%，单次升级保底 2 项）推演，不再叠加脱离游戏的统一 +15% 假加成。
同时输出 seed / personal / classMod / baseClass / skipRule，供前端实时切换为「纯个人裸成长」或任意职业重算。
输出 longview.json。"""
import json
import os
from math import comb
import run_plans as R
from fe_growth import level_up, next_seed, STATS
from planner import score

HERE = os.path.dirname(os.path.abspath(__file__))
N, MAXS = 40, 20


def pct_le(k, n, p):
    """二项分布：涨 ≤k 次的概率（%）。"""
    return 100 * sum(comb(n, i) * p ** i * (1 - p) ** (n - i) for i in range(k + 1))


def luck_pct(k, n, p):
    """运气百分位：比 k 少的概率 + 一半等于 k 的概率（50 = 正好平均）。"""
    lo = pct_le(k - 1, n, p) if k > 0 else 0
    return round((lo + pct_le(k, n, p)) / 2)


def _fmt_rate_breakdown(base_cls, pers, mod, rate):
    if mod == 0:
        return f"{base_cls} {rate}%（个人 {pers}%）" if base_cls != "个人基础" else f"个人 {pers}%"
    sign = f"+{mod}%" if mod > 0 else f"{mod}%"
    return f"{base_cls} {rate}% = 个人 {pers}% {sign}"


def build_long_entry(name):
    seed, lv = R.current_state(name)
    cur_cls = R.shot(name)["class"]
    personal = list(R.data.characters[name])
    class_mod = list(R.data.classes[cur_cls]["mod"])
    gr = [max(0, b + m) for b, m in zip(personal, class_mod)]

    hits = []          # hits[j][k] = 第 j 个种子这一项涨不涨
    s = seed
    for _ in range(N + MAXS):
        hits.append(list(level_up(s, gr, 2).gains))
        s = next_seed(s)

    stats = []
    for k in range(9):
        p = max(0, min(100, gr[k])) / 100
        col = [h[k] for h in hits]
        got = sum(col[:N])
        exp = round(N * p, 1)
        per = []
        for S in range(MAXS + 1):
            win = col[:N + S]
            c = sum(win)
            mx = min(N, c)                      # 跳过 S 个「不涨这项」的级
            mn = c - min(S, c)                  # 跳过 S 个「涨这项」的级
            miss = [j for j in range(N + S) if not win[j]][:S]
            per.append({"S": S, "max": mx, "min": mn, "skip": miss})
        seg = [sum(col[i:i + 10]) for i in range(0, N, 10)]
        stats.append({
            "k": STATS[k],
            "personal": personal[k],
            "classMod": class_mod[k],
            "rate": gr[k],
            "got": got,
            "exp": exp,
            "diff": round(got - exp, 1),
            "luck": luck_pct(got, N, p),
            "seg": seg,
            "per": per,
        })

    # ---- 加权：整体跳过（跳过加权分最低的级），规则同「到目标级」 ----
    w = R.W[name]
    wsc = [score(h, w) for h in hits]

    def wpick(S, worst=True):
        idx = sorted(
            range(N + S),
            key=(lambda j: (wsc[j], sum(hits[j]), -j)) if worst else (lambda j: (-wsc[j], -sum(hits[j]), -j)),
        )[:S]
        ids = set(idx)
        used = [j for j in range(N + S) if j not in ids]
        tot = [sum(hits[j][k] for j in used) for k in range(9)]
        lvs, n = [], 0
        for j in range(N + S):
            if j in ids:
                lvs.append(lv + n)
            else:
                n += 1
        return {"S": S, "tot": tot, "pts": sum(tot), "sc": score(tot, w), "lvs": lvs}

    wcur = [wpick(S) for S in range(MAXS + 1)]
    wlo = [wpick(S, False) for S in range(MAXS + 1)]

    tier = R.tier_of(name)
    rule = R.SKIP_RULE.get(tier) or R.SKIP_RULE.get("P2") or R.SKIP_RULE["other"]
    target_lv = R.TARGET[name]
    j, n_done, wrec = 0, 0, 0
    while n_done < N and wrec < MAXS:
        fut = [score(h, w) for h in hits[j + 1:j + 16]] or [wsc[j]]
        c1 = wsc[j] <= rule["cap"]
        c2 = wsc[j] <= sum(fut) / len(fut) * (1 - rule["pct"])
        if (c1 or c2) if rule["or"] else (c1 and c2):
            wrec += 1
        else:
            n_done += 1
        j += 1
        if j >= len(hits) - 1:
            break

    tot_got = sum(x["got"] for x in stats)
    tot_exp = round(sum(x["exp"] for x in stats), 1)
    d = {
        "seed": seed,
        "level": lv,
        "end": lv + N,
        "target": target_lv,
        "tier": tier,
        "skipRule": {"cap": rule["cap"], "pct": rule["pct"], "or": bool(rule["or"])},
        "baseClass": cur_cls,
        "personal": personal,
        "classMod": class_mod,
        "growth": gr,
        "hits": hits,
        "stats": stats,
        "got": tot_got,
        "exp": tot_exp,
        "w": w,
        "wsc": wsc,
        "wcur": wcur,
        "wlo": wlo,
        "wrec": wrec,
        "wexp": round(sum(x["exp"] * ww for x, ww in zip(stats, w)), 1),
    }

    # ---------- 总结（全部用「和期望的差值」，并明确展示真实成长率拆解） ----------
    f1 = lambda v: f"{v:+.1f}".replace(".0", "")
    st = d["stats"]
    by_d = sorted(st, key=lambda x: (x["diff"], x["got"]))
    best_d, worst_d = by_d[-1], by_d[0]
    by_got = sorted(st, key=lambda x: (x["got"], x["rate"]))
    top_g, low_g = by_got[-1], by_got[0]
    good = [x for x in st if x["diff"] >= 3]
    bad = [x for x in st if x["diff"] <= -3]
    tot = d["got"] - d["exp"]
    s_lines = [
        f"整体（按当前职业「{cur_cls}」真实成长率）：40 级共涨 {d['got']} 点，期望 {d['exp']}，差 {f1(tot)}"
        + ("，偏好运。" if tot >= 5 else "，偏差运。" if tot <= -5 else "，接近期望。"),
        f"加权：不跳过 {wcur[0]['sc']}（期望 {d['wexp']}）；按到目标级（Lv{target_lv}）同一套跳过条件是 {wcur[wrec]['sc']}，要跳 {wrec} 次（约 {wrec * 300}G 初级手形），比不跳多 {wcur[wrec]['sc'] - wcur[0]['sc']}。再多跳也只到 {wcur[MAXS]['sc']}（跳 {MAXS} 次），不划算。",
        f"涨得最多：{top_g['k']} {top_g['got']} 点（{_fmt_rate_breakdown(cur_cls, top_g['personal'], top_g['classMod'], top_g['rate'])}）；涨得最少：{low_g['k']} {low_g['got']} 点（{_fmt_rate_breakdown(cur_cls, low_g['personal'], low_g['classMod'], low_g['rate'])}）。",
        f"比期望多得最多：{best_d['k']} {f1(best_d['diff'])}（{best_d['got']} vs {best_d['exp']}）；少得最多：{worst_d['k']} {f1(worst_d['diff'])}（{worst_d['got']} vs {worst_d['exp']}）。",
    ]
    if good:
        s_lines.append("比期望多 3 点以上：" + "、".join(f"{x['k']} {f1(x['diff'])}" for x in good) + "。")
    if bad:
        s_lines.append("比期望少 3 点以上：" + "、".join(f"{x['k']} {f1(x['diff'])}" for x in bad) + "。")

    adv = []
    for x in sorted(bad, key=lambda x: x["diff"])[:3]:
        p5 = x["per"][5]
        adv.append(
            f"{x['k']}少 {-x['diff']:.0f}：专门为它跳 5 次最多到 {p5['max']}（不跳 {x['got']}，期望 {x['exp']}）；"
            + ("跳过补得回来。" if p5["max"] >= x["exp"] else "跳过也补不到期望，要靠职业成长加成或道具。")
        )
    for x in sorted(good, key=lambda x: -x["diff"])[:2]:
        adv.append(f"{x['k']}多 {x['diff']:.0f}：不跳也有 {x['got']}（期望 {x['exp']}），定位可以往这项靠。")
    if not adv:
        adv.append(f"各项都在期望 ±3 以内，没有特别要补的；跳过按「到目标级（Lv{target_lv}）」页的路线来就行。")
    soon = [l for l in wcur[wrec]["lvs"] if l < d["level"] + 10]
    if soon:
        adv.insert(0, "最近 10 级里值得跳的：" + "、".join(f"Lv{l}" for l in soon) + f"（升级前考一次试）；具体职业和考试以「到目标级（Lv{target_lv}）」页为准。")
    role = [x for x, ww in zip(st, d["w"]) if ww >= 4 and x["diff"] <= -2]
    if role:
        adv.append("主力能力（权重≥4）里偏少的：" + "、".join(f"{x['k']} {f1(x['diff'])}" for x in role) + "，选职业时优先挑这几项成长高的。")

    d["summary"], d["advice"] = s_lines, adv
    hi_ = "、".join(f"{x['k']}{f1(x['diff'])}" for x in sorted(good, key=lambda x: -x["diff"])[:3]) or "无"
    lo_ = "、".join(f"{x['k']}{f1(x['diff'])}" for x in sorted(bad, key=lambda x: x["diff"])[:3]) or "无"
    tone = "整体好运" if tot >= 5 else "整体差运" if tot <= -5 else "整体接近期望"
    d["oneline"] = f"{tone}（{f1(tot)}）；多：{hi_}；少：{lo_}；加权最高 {wcur[wrec]['sc']}（跳 {wrec} 次）。"
    for x in st:
        if x["diff"] >= 3:
            t = f"比期望多 {x['diff']:.0f}，好运"
        elif x["diff"] <= -3:
            p5 = x["per"][5]
            t = f"比期望少 {-x['diff']:.0f}，差运；" + ("单项跳 5 次能补到期望" if p5["max"] >= x["exp"] else "跳过也补不到期望")
        else:
            t = "接近期望"
        x["note"] = t
    return d


if __name__ == "__main__":
    out = {}
    for name in R.OWNED:
        d = build_long_entry(name)
        out[name] = d
        print(f"{name} ({d['baseClass']}) {d['oneline']}")
    with open(os.path.join(HERE, "longview.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
