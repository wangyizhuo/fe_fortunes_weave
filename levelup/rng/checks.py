"""
自动检查：把 Yizhuo 过去检查产出的方式写成程序，每次 build.sh 都跑，有问题就不发布。

    python3 checks.py                 # 跑全部检查（页面数据要先 build 出来，没有就跳过页面类检查）
    python3 checks.py --update-golden # 规则或数据有意改动后，更新「结果快照」（会打印改了什么）

每条检查都写明「来自 Yizhuo 的哪种检查 / 想要什么」，见 docs/检查规则.md。
检查分四类：
  D 数据：种子回测、截图等级/职业、已有职业、权重、技能、规则记录（decisions.json）
  P 规划：职业先拿到再用、考试按种子能过、每级选最好的已有职业、跳过有理由、必考/排除、局部最优……
  U 页面：每个考试都有成功率、所有人同一套职业清单、比较都有具体数值差、没有过时/坏掉的文字……
  G 快照：每个角色的路线结果和上次确认的一样（变了要说清楚变了什么）
"""
from __future__ import annotations

import dataclasses
import functools
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import run_plans as R
from run_plans import ORDER, TARGET, MAX_EXAMS
from fe_growth import STATS, level_up
from timing import timed
from planner import Plan, PlanRow, plan_all, _TIER, _TIER_RANK, plan_gold
import rng_cache

OUT_DIR = os.environ.get("FE_OUT_DIR") or os.path.join(HERE, "..", "..", "out")
GOLDEN = os.path.join(HERE, "tests", "golden_plans.json")

CHECKS = []   # (编号, 说明, 函数)；函数返回问题列表（空 = 通过）


def check(cid, desc):
    def deco(f):
        CHECKS.append((cid, desc, f))
        return f
    return deco


@functools.lru_cache(None)
def plan(name):
    p = R.make_planner(name, TARGET[name])

    def _build_best():
        plans, k = plan_all(p, MAX_EXAMS)
        best = plans[k]
        return {
            "exams": best.exams,
            "total": best.total,
            "rows": [dataclasses.asdict(r) for r in best.rows],
            "raw_actions": [list(x) for x in getattr(best, "raw_actions", ())],
            "gold": getattr(best, "gold", 0),
            "targets": list(getattr(best, "targets", [])),
            "stop_adv": getattr(best, "stop_adv", None),
            "why": dict(getattr(best, "why", None) or {}),
            "planner_state": {
                "window": getattr(p, "window", p.n_seeds),
                "exam_at": ({str(k2): v2 for k2, v2 in p.exam_at.items()}
                            if getattr(p, "exam_at", None) is not None else None),
                "first_bad_info": getattr(p, "first_bad_info", None),
                "no_skip_seeds": sorted(getattr(p, "no_skip_seeds", ()) or ()),
                "mid_trained": getattr(p, "mid_trained", None),
                "mid_dropped": bool(getattr(p, "mid_dropped", False)),
                "mid_missing": bool(getattr(p, "mid_missing", False)),
                "require_mid": bool(getattr(p, "require_mid", False)),
                "_mid_patched": sorted(getattr(p, "_mid_patched", set()) or set()),
                "exam_req": {k2: list(v2) for k2, v2 in (p.exam_req or {}).items()},
                "exam_train_ranks": dict(getattr(p, "exam_train_ranks", None) or {}),
                "exam_chance": dict(p.exam_chance or {}),
            },
        }

    cached = rng_cache.cached_char_build(
        "checks_plan_v2",
        name,
        ("levelup/rng/planner.py", "levelup/rng/fe_growth.py", "levelup/rng/run_plans.py"),
        _build_best,
        extra_inputs={"target": TARGET[name], "max_exams": MAX_EXAMS},
    )
    rows = []
    for rd in cached["rows"]:
        rd_copy = dict(rd)
        if rd_copy.get("floor") is not None:
            rd_copy["floor"] = [tuple(x) for x in rd_copy["floor"]]
        rows.append(PlanRow(**rd_copy))
    pl = Plan(exams=cached["exams"], total=cached["total"], rows=rows)
    pl.raw_actions = tuple(tuple(x) for x in cached["raw_actions"])
    pl.gold = cached["gold"]
    pl.targets = list(cached["targets"])
    pl.stop_adv = cached.get("stop_adv")
    pl.why = {int(k2): v2 for k2, v2 in (cached.get("why") or {}).items()}

    ps = cached["planner_state"]
    p.window = ps["window"]
    p.exam_at = ({int(k2): v2 for k2, v2 in ps["exam_at"].items()}
                 if ps.get("exam_at") is not None else None)
    p.first_bad_info = ps.get("first_bad_info")
    p.no_skip_seeds = set(ps.get("no_skip_seeds") or ())
    p.mid_trained = ps.get("mid_trained")
    p.mid_dropped = bool(ps.get("mid_dropped", False))
    p.mid_missing = bool(ps.get("mid_missing", False))
    p.require_mid = bool(ps.get("require_mid", False))
    p._mid_patched = set(ps.get("_mid_patched") or ())
    p.exam_req = {k2: tuple(v2) for k2, v2 in (ps.get("exam_req") or {}).items()}
    p.exam_train_ranks = dict(ps.get("exam_train_ranks") or {})
    p.exam_chance = dict(ps.get("exam_chance") or {})
    return p, pl


@functools.lru_cache(None)
def page():
    path = os.path.join(OUT_DIR, "page_data.json")
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else None


def tier_rank(c):
    return _TIER_RANK.get(_TIER.get(c, ""), 0)


# ============================== D 数据 ==============================

# 种子和观星记录对不上的已知条目（2026-11-05 回测时就查过，都是记录本身的问题）。新出现的不对 = 种子/等级标签/成长率出错。
KNOWN_RECORD_MISMATCH = {
    ("迪托利希", 3): "19 级记录只写了「HP 力」，公式是 HP 力 魔 技（主表那行合计也是空的）",
    ("法毕欧", 2): "记录少了技", ("法毕欧", 12): "记录少了幸",
    ("杨界", 3): "种子从第 3 条起算，第 3 条差两项",
    ("乌尔坦德", 2): "第 2 条没记录加点",
    ("米迦艾拉", 7): "记录多了防",
    ("艾丝梅拉尔达", 3): "第 3 条差 1 项",
    ("奇洛伊卡", 1): "差 1 项（防/魔防）", ("奇洛伊卡", 3): "差 1 项（技/防）",
}


@check("D1", "观星记录回测：有种子的每条升级记录，按种子算出的加点和记录一致（Yizhuo：『实际升级和你的种子预测对不上』）")
def d_backtest():
    bad = []
    for n in ORDER:
        for r in R.records(n):
            if not r["ok"] or r["seed"] is None or r.get("inferred"):
                continue
            g = list(level_up(r["seed"], R.data.growth(n, r["cls"], r["frm"]), 2).gains)
            if g != r["gains"] and (n, r["idx"]) not in KNOWN_RECORD_MISMATCH:
                bad.append(f"{n} 第 {r['idx']} 条 Lv{r['frm']} {r['cls']}：记录 {r['gains']}，种子算出 {g}")
    return bad


@check("D2", "规划起点 = 截图等级，截图职业是已有职业（Yizhuo：『伊欧为什么是 Lv23 轻骑兵，不是战车么』『米迦现在 22』）")
def d_start_matches_shot():
    bad = []
    for n in ORDER:
        shot = R.shot(n)
        p, _ = plan(n)
        if p.level != shot["level"]:
            bad.append(f"{n}：规划从 Lv{p.level} 开始，截图是 Lv{shot['level']}")
        if shot["class"] not in R.OWNED[n]:
            bad.append(f"{n}：截图职业 {shot['class']} 不在 OWNED 里")
    return bad


@check("S1", "当前种子对得上重开后的观星：截图快照的 seed_index 往后连续升级，算出的加点和观星截图逐条一样（11-25 重开章节，30 张升级截图）")
def s_snapshot_observed():
    from fe_growth import level_up, next_seed, STATS as ST
    bad = []
    for n in ORDER:
        ob = R.shot(n).get("observed")
        if not ob:
            continue
        seed, lv = R.current_state(n)
        if lv != ob["from"]:
            bad.append(f"{n}：观星从 Lv{ob['from']} 起，规划起点是 Lv{lv}")
        for j, g in enumerate(ob["gains"]):
            pred = [1 if x else 0 for x in level_up(seed, R.data.growth(n, ob["class"], lv + j), 2).gains]
            want = [1 if s in g.split() else 0 for s in ST]
            if pred != want:
                bad.append(f"{n} Lv{lv + j}→{lv + j + 1} {ob['class']}：观星「{g}」，种子算出「{' '.join(s for s, x in zip(ST, pred) if x)}」")
            seed = next_seed(seed)
    return bad


@check("D3", "基础数据完整：每人都有种子、权重（9 项 1～5）、已有职业（都含平民）、截图能力和 12 项技能（Yizhuo：『所有人都有平民』）")
def d_base_data():
    bad, cls = [], set(_TIER)
    for n in ORDER:
        w = R.W.get(n)
        if not w or len(w) != 9 or any(not isinstance(x, int) or not 1 <= x <= 5 for x in w):
            bad.append(f"{n}：权重不对 {w}")
        if n not in __import__("demo").KNOWN_SEEDS:
            bad.append(f"{n}：没有种子")
        if "平民" not in R.OWNED[n]:
            bad.append(f"{n}：已有职业里没有平民")
        bad += [f"{n}：已有职业 {c} 不在职业表里" for c in R.OWNED[n] if c not in cls]
        shot = R.shot(n)
        if len(shot.get("stats", [])) != 9:
            bad.append(f"{n}：截图能力不是 9 项")
        sk = shot.get("skills", {})
        if len(sk) != 12 or any(v not in R.RANKS for v in sk.values()):
            bad.append(f"{n}：技能不是 12 项或等级写错 {sk}")
    return bad


@check("D4", "规则记录 decisions.json 格式统一、日期不倒退，写了代码位置的要真的存在（Yizhuo：『找一个地方，记录我所有的决定』）")
def d_decisions():
    bad, last = [], ""
    ds = json.load(open(os.path.join(HERE, "decisions.json"), encoding="utf-8"))
    src = {f[:-3]: open(os.path.join(HERE, f), encoding="utf-8").read() for f in os.listdir(HERE) if f.endswith(".py")}
    for i, d in enumerate(ds):
        if not isinstance(d, dict) or not {"date", "scope", "rule"} <= set(d):
            bad.append(f"第 {i + 1} 条格式不对：{d}")
            continue
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", d["date"]) or d["date"] < last:
            bad.append(f"第 {i + 1} 条日期 {d['date']} 不对或倒退")
        last = max(last, d["date"])
        loc = (d.get("where") or "") + " " + (d.get("code") or "")
        for mod, sym in re.findall(r"\b(planner|run_plans|make_html|plan45|make_choices|make_options|make_reasons)\.([A-Za-z_][A-Za-z0-9_]*)", loc):
            if sym not in ("py",) and not re.search(rf"\b{sym}\b", src.get(mod, "")):
                bad.append(f"第 {i + 1} 条写的代码位置 {mod}.{sym} 已经不存在")
    return bad


# ============================== P 规划 ==============================

@check("D5", "data/ 里每个角色的可读数据和程序一致（Yizhuo 11-11：『所有数据按可读方式存一份，并且有校验』）；不一致 → 跑 export_data.py")
def d_export_fresh():
    import export_data
    return [f"data/{p} 过期或缺失" for p in export_data.stale(p35=snapshot())]


@check("D6", "种子链连续：每条有种子的记录往后推一步 = 下一条的种子，最后推到的就是规划起点的种子（防止漏记/多记一步）")
def d_seed_chain():
    from fe_growth import next_seed
    bad = []
    for n in ORDER:
        recs = [r for r in R.records(n) if r["seed"] is not None]
        for a, b in zip(recs, recs[1:]):
            if next_seed(a["seed"]) != b["seed"]:
                bad.append(f"{n}：第 {a['idx']} 条种子 {a['seed']} 推一步不是第 {b['idx']} 条的 {b['seed']}")
        seed, _ = R.current_state(n)
        if recs and next_seed(recs[-1]["seed"]) != seed:
            bad.append(f"{n}：最后一条记录推一步 ≠ 规划起点种子 {seed}")
    return bad


@check("D7", "能力和技能合理：9 项能力都在 0～99、HP 最高之一不为 0；起点能力 ≥ 截图能力；技能等级是 E～S+；已有职业都在职业表里；等级随记录单调上升")
def d_sane_values():
    bad, cls = [], {c["name"] for c in json.load(open(os.path.join(HERE, "fw_classes.json"), encoding="utf-8"))}
    for n in ORDER:
        shot = R.shot(n)
        st = R.start_stats(n)
        for label, v in (("截图", shot["stats"]), ("起点", st)):
            if len(v) != 9 or any(not (0 <= x <= 99) for x in v) or v[0] <= 0:
                bad.append(f"{n}：{label}能力不合理 {v}")
        if any(a < b for a, b in zip(st, shot["stats"])):
            bad.append(f"{n}：起点能力比截图还低 {st} < {shot['stats']}")
        bad += [f"{n}：技能 {k} 等级 {v} 不认识" for k, v in shot["skills"].items() if v not in R.RANKS]
        bad += [f"{n}：已有职业 {c} 不在职业表" for c in R.OWNED[n] if c not in cls]
        lv = [r["frm"] for r in R.records(n)]
        if lv != sorted(lv):
            bad.append(f"{n}：记录里的等级倒退 {lv}")
        if not (1 <= shot["level"] <= 99):
            bad.append(f"{n}：截图等级 {shot['level']} 不合理")
    return bad


@check("D8", "吃饭喜好：每个已招角色在迪线招募表里都有 12 道菜、每道 0～3（讨厌/普通/喜欢/最爱）；迪的最爱 = 表里「最爱的菜」一栏")
def d_meals():
    import export_data
    path = os.path.join(export_data.ROOT, "meals", "diet_tab.json")
    rows = json.load(open(path, encoding="utf-8"))
    bad, seen = [], {}
    for r in rows[1:]:
        if len(r) >= 25 and r[8] in ORDER and r[8] not in seen:
            seen[r[8]] = r
    for n in ORDER:
        r = seen.get(n)
        if r is None:
            bad.append(f"{n}：吃饭表里没有")
            continue
        v = r[13:25]
        if len(v) != 12 or any(x not in ("0", "1", "2", "3") for x in v):
            bad.append(f"{n}：喜好不是 12 个 0～3：{v}")
            continue
        fav = {d for d, x in zip(export_data.DISHES, v) if x == "3"}
        listed = {x for x in (r[25] if len(r) > 25 else "").replace("，", "、").split("、") if x}
        if listed and fav != listed:
            bad.append(f"{n}：最爱的菜 {sorted(fav)} 和表里写的 {sorted(listed)} 不一致")
    return bad


@check("P1", "职业先拿到再用：每级用的职业是已有的或之前考过的，考进的职业按种子判定能过（Yizhuo：『保证后面需要的职业，前面已经获得了』『后续职业是考过的』）")
def p_owned_before_use():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        have, lv = set(p.owned), p.level
        for (a, c), r in zip(pl.raw_actions, pl.rows):
            if a == "升级":
                if c not in have:
                    bad.append(f"{n} Lv{lv}：用 {c} 升级，但还没拿到")
                lv += 1
            elif c not in (None, "跳过"):
                if not p.exam_ok(r.step, c, lv):
                    bad.append(f"{n} 第 {r.step + 1} 步：考 {c}，但这个种子考不过")
                have.add(c)
    return bad


@check("P2", "每人的路线都正好用掉 n_seeds 个乱数（或 Lv34+ 遇差乱数留作上级转职提前停止）：比较按用掉的乱数个数，不按到第几级")
def p_reach_target():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        sa = getattr(pl, "stop_adv", None)
        if sa is not None:
            if len(pl.raw_actions) != sa["step"] or sa["lv"] < R.STOP_ON_BAD_AT_OR_AFTER:
                bad.append(f"{n}：Lv34+ 停止位置异常（步数 {len(pl.raw_actions)}，stop_adv={sa}）")
        elif len(pl.raw_actions) != p.n_seeds or p.n_seeds != TARGET[n] - p.level + p.EXTRA_SEEDS:
            bad.append(f"{n}：用了 {len(pl.raw_actions)} 个乱数，应为 {p.n_seeds}")
    return bad


@check("P3", "必考职业都考到，排除的职业不出现（Yizhuo：迪必考侍道、艾丝重装、米迦/奇洛弓箭手、伊欧恶棍+战车；迪不要重装步兵）")
def p_required_excluded():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        ex = {c for a, c in pl.raw_actions if a == "考试"}
        req_all = list(dict.fromkeys(list(R.REQUIRED.get(n, [])) + list(p.required)))
        bad += [f"{n}：必考的 {c} 没考" for c in req_all if c not in ex and c not in p.owned]
        for c in R.EXCLUDE.get(n, []):
            if c in p.exam_options or any(r.cls == c for r in pl.rows):
                bad.append(f"{n}：排除的 {c} 还在候选或路线里")
    return bad


@check("P4", "所有人用同一套职业清单：全部 17 个初级+中级职业减去个人排除（Yizhuo：『保证所有的角色的生成逻辑都一样』『所有职业都要考虑并且列出』）")
def p_same_class_pool():
    bad, allc = [], set(R.ALL_CLASSES)
    if len(allc) != 17:
        bad.append(f"初级+中级职业应是 17 个，现在 {len(allc)} 个")
    for c in allc:
        if _TIER.get(c) not in ("初级", "中级"):
            bad.append(f"{c} 在职业表里不是初级/中级（是 {_TIER.get(c)}）")
    for n in ORDER:
        want = {c for c in allc if R._allowed(n, c)}   # 11-16：个人排除 + 天翼兵女性限定 + 魔力权重 ≤1 不考法系
        if set(R.EXAM_OPTIONS[n]) != want:
            bad.append(f"{n}：可考职业和统一清单不一样，多 {set(R.EXAM_OPTIONS[n]) - want}，少 {want - set(R.EXAM_OPTIONS[n])}")
    return bad


@check("P5", "每级用最好的已有职业：加权分（含体格）不是最高就必须写明原因（均衡/体格）；同加点优先留在当前职业（减少无效换职），必须切职时再取级别高的")
def p_best_class():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        have = set(p.owned)
        cur_cls = getattr(p, "cur_class", None) or (p.owned[0] if p.owned else None)
        cs = p.str_start
        for (a, c), r in zip(pl.raw_actions, pl.rows):
            if a != "升级":
                if c not in (None, "跳过"):
                    have.add(c)
                    if cur_cls is None or tier_rank(c) >= tier_rank(cur_cls):
                        cur_cls = c
                continue
            lv = r.level_from
            have_t = tuple(have)

            def val(x):
                s, g = p.score_at(r.step, lv, x, cs, have_t)
                return s + (p.str_gain_bonus(cs, g) if cs is not None else 0)
            best = max(val(x) for x in have)
            mine = val(r.cls)
            if mine < best - 1e-9 and not (r.balance_note or r.str_note):
                bad.append(f"{n} Lv{lv}→{lv + 1}：用 {r.cls}（{mine}）不是最高（{best}），也没写原因")
            same = [x for x in have if p.result(r.step, lv, x)[1] == p.result(r.step, lv, r.cls)[1]]
            top = max(tier_rank(x) for x in same)
            if top >= 3 and (cur_cls is None or tier_rank(cur_cls) < top):
                if tier_rank(r.cls) < top and not r.balance_note:
                    bad.append(f"{n} Lv{lv}→{lv + 1}：{r.cls} 和更高级的上级职业 {[x for x in same if tier_rank(x) == top]} 加点一样，应该用上级职业")
            elif cur_cls in same and r.cls != cur_cls and not r.balance_note:
                bad.append(f"{n} Lv{lv}→{lv + 1}：当前职业 {cur_cls} 与 {r.cls} 加点完全相同，应留在原职避免无效换职")
            elif cur_cls not in same:
                if tier_rank(r.cls) < top and not r.balance_note:
                    bad.append(f"{n} Lv{lv}→{lv + 1}：必须换职时 {r.cls} 和更高级的 {[x for x in same if tier_rank(x) == top]} 加点一样，应该用高级的")
            cur_cls = r.cls
            if cs is not None:
                cs += r.gains[1]
    return bad


@check("P6", "每次考试/跳过都有规则依据：这一步按跳过条件该跳，或者是值得的转职（Yizhuo：『艾丝 31 级为什么跳过』『Lv42 跳过为什么』『米迦 33 级为什么要考剑客』）")
def p_skip_justified():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        why = getattr(pl, "why", {}) or {}
        for (a, c), r in zip(pl.raw_actions, pl.rows):
            if a != "考试":
                continue
            w = why.get(r.step)
            if w is None:
                bad.append(f"{n} 第 {r.step + 1} 步：考试/跳过没有记录原因")
            elif c in (None, "跳过") and not w.get("want_skip"):
                bad.append(f"{n} 第 {r.step + 1} 步：跳过了，但这一级（{w.get('s')} 分）不满足跳过条件")
            elif w.get("keep"):
                bad.append(f"{n} 第 {r.step + 1} 步：这一级是 Yizhuo 指定保留的，却拿来考试/跳过")
    return bad


@check("P7", "Yizhuo 指定保留的种子不跳过也不拿来考试（迪 Lv25『力 技 幸 魅』、Lv31『魔 防 魔防 幸 魅』）")
def p_no_skip_seeds():
    bad = []
    for n, seeds in R.NO_SKIP_SEEDS.items():
        p, pl = plan(n)
        bad += [f"{n} 第 {r.step + 1} 步：种子 {r.seed} 应保留，却是 {r.action}" for r in pl.rows if r.seed in seeds and r.action != "升级"]
    return bad


@check("P8", "考进去的新职业至少用来升一级或吃到转职保底，否则显示成跳过")
def p_exam_used():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        used = {r.cls for r in pl.rows if r.action == "升级"}
        bad += [f"{n}：考了 {r.cls} 却既没用来升级也没吃到转职保底" for r in pl.rows
                if r.action != "升级" and r.cls != "跳过" and r.cls not in used and r.cls not in p.keep_classes and not r.floor]
    return bad


def _mid_ok(p, acts):
    """11-17 Yizhuo：每人都要考到中级。require_mid 的人，路线里要考进并用一个中级升级。"""
    if not getattr(p, "require_mid", False):
        return True
    used = {c for a, c in acts if a == "升级"}
    return any(a == "考试" and c in used and tier_rank(c) == 2 for a, c in acts)


@check("P9", "局部最优：去掉路线里任何一个非必考的考试（按规则重走），净值都不会更高（Yizhuo：『米迦为什么要考诅咒师，这个算法不对吧』）")
def p_local_optimum():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        # 11-17 Yizhuo：按用掉同样多的乱数比（窗口 = 现在路线到目标级用掉的乱数）
        mine = p.window_value(pl.targets)[3]
        for c in [t for t in pl.targets if t not in p.required]:
            alt = p.window_value([t for t in pl.targets if t != c])
            if alt and _mid_ok(p, alt[0]) and alt[3] > mine + 1e-6:
                bad.append(f"{n}：不考 {c} 净值 {alt[3]:.1f} > 现在 {mine:.1f}（同样 {p.window} 个乱数）")
    return bad


@check("P13", "每人都考到中级（Yizhuo 11-17）：已有中级职业的算满足，其他人的路线要考进一个中级并用它升级")
def p_mid_required():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        if not _mid_ok(p, pl.raw_actions):
            bad.append(f"{n}：路线里没有考进中级职业")
    return bad


@check("P10", "合计口径一致：路线加权分 = 每级分 + 体格加分；手形金币 = 实际买的手形（Yizhuo：『页面 171 你说 174』这类口径不一致）")
def p_totals():
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        s = sum(r.score + r.bonus for r in pl.rows if r.action == "升级")
        if s != pl.total:
            bad.append(f"{n}：合计 {pl.total} ≠ 逐级相加 {s}")
        g = sum(p.permit_gold["初级"] if c in (None, "跳过") else p.permit_gold.get(_TIER.get(c, "中级"), 500)
                for a, c in pl.raw_actions if a == "考试")
        if g != pl.gold or g != plan_gold(p, pl):
            bad.append(f"{n}：手形金币对不上 {pl.gold} / {g} / {plan_gold(p, pl)}")
    return bad


@check("P11", "到 Lv45：每人最多转一次上级职业（Yizhuo 11-08）")
def p_lv45():
    path = os.path.join(HERE, "plan45.json")
    if not os.path.exists(path):
        return []
    adv = {"上级", "高级"}
    bad = []
    for n, d in json.load(open(path, encoding="utf-8")).items():
        ex = [s.get("exam") for s in d.get("steps", []) if s.get("exam")]
        k = sum(_TIER.get(c) in adv for c in ex)
        if k > 1:
            bad.append(f"{n}：到 Lv45 转了 {k} 次上级 {ex}")
    return bad


@check("P12", "全局对比：只换 1～2 个要考的职业（任意组合和顺序），净值都不会比现在的路线高出 1 分以上（P9 的加强版，抓贪心漏掉的组合）")
def p_pair_search():
    import itertools
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        if getattr(p, "first_bad_info", None):
            continue   # 11-25 Yizhuo：P0 以外考试时机按默认/他指定，换职业、换时机的取舍列给他选（选择原因 timing），不算漏掉
        mine = p.window_value(pl.targets)[3]
        req = list(dict.fromkeys(p.required))
        cands = [c for c in p.exam_options if c not in req]
        for k in (1, 2):
            for combo in itertools.combinations(cands, k):
                for order in itertools.permutations(combo):
                    r = p.window_value(req + list(order))
                    if r is None or not all(any(a == "升级" and x == c for a, x in r[0]) for c in combo) \
                            or not _mid_ok(p, r[0]):
                        continue
                    v = r[3]
                    if v > mine + PAIR_TOL:
                        bad.append(f"{n}：考 {'、'.join(order)} 净值 {v:.1f}，比现在 {mine:.1f} 高")
    return bad


PAIR_TOL = 1.0   # 差 1 分以内算一样（训练成本本身是估计的）；11-11 米迦「猎兵+诅咒师」比「弓箭手」高 0.2，Yizhuo 已定考弓箭手


# ============================== U 页面 ==============================

def _plan_chars(pg):
    return [c for c in pg["chars"] if "planTotal" in c]


@check("U1", "页面和规划器一致：总分、考试次数、步数、优先级标签（Yizhuo：『确定全部都更新好了么』）")
def u_consistent():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        p, pl = plan(c["name"])
        if c["planTotal"] != pl.total:
            bad.append(f"{c['name']}：页面总分 {c['planTotal']} ≠ 规划 {pl.total}")
        steps = [s for s in c["steps"] if s["src"] == "plan"]
        if len(steps) != len(pl.rows):
            bad.append(f"{c['name']}：页面 {len(steps)} 步 ≠ 规划 {len(pl.rows)} 步")
        if c.get("tier") != R.tier_of(c["name"]):
            bad.append(f"{c['name']}：页面优先级 {c.get('tier')} ≠ {R.tier_of(c['name'])}")
        if c.get("examWarn") != (pl.exams > 4):
            bad.append(f"{c['name']}：考试+跳过 {pl.exams} 次，警告标记不对")
        if c.get("avg", {}).get("ws") not in (None, pl.total):
            bad.append(f"{c['name']}：平均对比用的加权分 {c['avg']['ws']} ≠ {pl.total}")
    return bad


@check("U2", "每个考试/跳过都显示判定值和成功率；每级都有四种走法（正常/转职/考试/跳过）（Yizhuo 11-09：『每个考试或跳过都要显示具体的通过概率』）")
def u_exam_info():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        for s in c["steps"]:
            if s["src"] != "plan":
                continue
            if s.get("roll") is None:
                bad.append(f"{c['name']} 第 {s['key']} 步：没有判定值")
            if s["exam"] and s.get("cls") and s.get("pct") is None:
                bad.append(f"{c['name']} 第 {s['key']} 步：考 {s['cls']} 没有成功率")
            rt = s.get("routes") or {}
            if "exams" not in rt or "avg15" not in rt:
                bad.append(f"{c['name']} 第 {s['key']} 步：缺四种走法数据")
            for e in rt.get("exams", []):
                if e.get("pct") is None or e.get("pass") is None:
                    bad.append(f"{c['name']} 第 {s['key']} 步：考 {e['cls']} 的成功率/能否通过缺失")
    return bad


@check("U3", "每级的选项列出全部职业（已有 + 17 个可考），所有人一样（Yizhuo：『Fabio 每个等级为什么没有像迪一样显示所有其他职业』）")
def u_all_options():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        want = set(c["owned"]) | set(R.EXAM_OPTIONS[c["name"]]) | set(R.active_required_adv(c["name"], R.TARGET.get(c["name"], 35)))
        for s in c["steps"]:
            if s["src"] != "plan":
                continue
            got = {x for o in s["opts"] for x in o["classes"]}
            if not want <= got:
                bad.append(f"{c['name']} 第 {s['key']} 步：选项少了 {sorted(want - got)}")
                break
    return bad


@check("U9", "路线里每个跳过的等级都列出改考中级的全部选项（Yizhuo 11-18：『有谁要跳过的等级转职乱数好，可以转职中等职业提高数值的，都考虑进去…不区分优先级，都列出选项』）")
def u_skip_mid():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        o = (pg.get("options") or {}).get(c["name"])
        if not o or not o.get("skipMid"):
            bad.append(f"{c['name']}：没有「跳过那一级改考中级」的数据")
            continue
        rows = {r["step"]: r for r in o["skipMid"][0]["skips"]}
        mids = [x for x in R.EXAM_OPTIONS[c["name"]] if R._TIER_OF(x) == "中级" and x not in R.OWNED[c["name"]]]
        for s in c["steps"]:
            if s["src"] != "plan" or not s["exam"] or s.get("cls"):
                continue
            r = rows.get(int(s["key"]) - 1)
            if r is None:
                bad.append(f"{c['name']} 第 {s['key']} 步（跳过）：没有改考中级的选项")
                continue
            if abs(r["roll"] - s["roll"]) > 0.01:
                bad.append(f"{c['name']} 第 {s['key']} 步：改考中级的判定值 {r['roll']} 和路线 {s['roll']} 不一样")
            for x in r["opts"]:
                if x["ok"] and not ("d" in x and "gold" in x["d"] and "pts" in x["d"] and "total" in x["d"]):
                    bad.append(f"{c['name']} 第 {s['key']} 步 改考 {x['cls']}：缺点数/加权分/金币差")
            if len(r["opts"]) < len([m for m in mids if m not in (o["skipMid"][0].get("baseExams") or [])]):
                bad.append(f"{c['name']} 第 {s['key']} 步：中级选项不全")
    return bad


@check("U4", "比较都给具体数值差（每项能力 ± 和净值），不只给加权分（Yizhuo：『不讲成长率，只讲具体的数值区别』『展示具体的数值差距，包括差值和净值』）")
def u_concrete_diffs():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        for m in c.get("midGain", []):
            if not m.get("diff") or m.get("dnet") is None:
                bad.append(f"{c['name']}：多转 {m['cls']} 的比较缺能力差或净值差")
        for s in c["steps"]:
            if s["src"] == "plan" and s["exam"] and s.get("cls") and s.get("use") is None:
                bad.append(f"{c['name']} 第 {s['key']} 步：考 {s['cls']} 没写之后用几级、多哪些能力")
        for o in c.get("choices", []):
            if "diff" not in o or "dnet" not in o:
                bad.append(f"{c['name']}：长期选择「{o.get('title')}」缺能力差或净值差")
    return bad


@check("U5", "同一级加点一样、级别一样的已有职业全部列出（Yizhuo：『剑客和恶棍升级结果一样，都显示出来』）")
def u_equal_classes():
    pg = page()
    if pg is None:
        return []
    bad = []
    for c in _plan_chars(pg):
        for s in c["steps"]:
            if s["src"] == "plan" and not s["exam"] and s.get("cls") and s["cls"] not in (s.get("eq") or []):
                bad.append(f"{c['name']} 第 {s['key']} 步：并列职业列表里没有用的那个 {s['cls']}")
    return bad


BANNED = {
    "随便考": "11-06 起统一叫「跳过」", "[需考]": "11-08 起写「要先转职：X」", "需考": "11-08 起写「要先转职/考试」",
    "技能没确认": "11-08 技能都有了，这个标签是过时的", "undefined": "页面渲染出错", "NaN": "页面渲染出错",
    "[object Object]": "页面渲染出错",
}


def _web_sources():
    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    web_dir = os.path.join(root, "web")
    out = {}
    if os.path.isdir(web_dir):
        for dp, dn, fn in os.walk(web_dir):
            dn[:] = [d for d in dn if d != "tests"]
            for f in fn:
                if f.endswith((".html", ".js", ".css")):
                    p = os.path.join(dp, f)
                    out[os.path.relpath(p, root)] = open(p, encoding="utf-8").read()
    return out


@check("U6", "页面里没有过时或坏掉的文字（Yizhuo：『为什么迪线还有技能没确认』『不要用考试这种 ambiguous word』『我的决定』表里的 undefined）")
def u_banned_words():
    pg = page()
    if pg is None:
        return []
    text = json.dumps({k: v for k, v in pg.items() if k != "decisions"}, ensure_ascii=False)
    bad = [f"页面数据里有「{w}」：{why}" for w, why in BANNED.items() if w in text]
    for rel, src in _web_sources().items():
        for w, why in BANNED.items():
            if w in ("随便考", "[需考]", "需考", "技能没确认") and w in src:
                bad.append(f"前端文件 {rel} 里有「{w}」：{why}")
    return bad


@check("U7", "四种走法的名称在页面上统一：正常 / 转职 / 考试 / 跳过（Yizhuo 11-09：『使用我要求的术语』）")
def u_terms():
    merged = "\n".join(_web_sources().values())
    return [f"前端源码里没有「{t}」这个走法名" for t in ("正常", "转职", "考试", "跳过") if t not in merged]


@check("U8", "手写说明里不写数字：分数、等级、判定值一律由程序生成（Yizhuo：『所有的规则都应该固化在程序里，用数据 + 程序生成』；11-11 发现手写说明还停在 11-05 的旧路线）")
def u_no_handwritten_numbers():
    d = json.load(open(os.path.join(HERE, "summary_text.json"), encoding="utf-8"))
    return [f"{n} 的手写简介里有数字：{v['intro']}" for n, v in d["chars"].items() if re.search(r"\d", json.dumps(v, ensure_ascii=False))]


# ============================== A 架构守卫 ==============================

@check("A1", "网页与数据分离与 SemVer 版本规范：web/index.html 含标准 HTML5/UTF-8/viewport 头且不内联业务数据；out/data/ 完整输出 7 大模块与 SemVer 2.0.0 版本号")
def a_web_data_separation():
    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    if root not in sys.path:
        sys.path.insert(0, root)
    from modules.changelog.service import is_valid_semver
    from modules.registry import ALL_SITE_MODULE_SPECS

    bad = []
    idx_path = os.path.join(root, "web", "index.html")
    if not os.path.exists(idx_path):
        return ["缺少 web/index.html"]
    html = open(idx_path, encoding="utf-8").read()
    if "<!DOCTYPE html>" not in html:
        bad.append("web/index.html 缺少 <!DOCTYPE html>")
    if 'charset="utf-8"' not in html.lower():
        bad.append("web/index.html 缺少 UTF-8 charset 声明")
    if 'name="viewport"' not in html.lower():
        bad.append("web/index.html 缺少 viewport 声明")
    if "/*ROUTE_DATA*/" in html:
        bad.append("web/index.html 不应内联 /*ROUTE_DATA*/ 数据占位符")
    data_dir = os.path.join(OUT_DIR, "data")
    manifest_path = os.path.join(data_dir, "manifest.json")
    if os.path.exists(os.path.join(OUT_DIR, "page_data.json")) or os.path.exists(manifest_path):
        if not os.path.exists(manifest_path):
            bad.append("out/data/manifest.json 缺失（请运行 build_site.py）")
        else:
            mf = json.load(open(manifest_path, encoding="utf-8"))
            if not is_valid_semver(str(mf.get("version") or "")):
                bad.append(f"out/data/manifest.json version 必须遵循 SemVer 2.0.0，实为 {mf.get('version')!r}")
            mods = mf.get("modules") or {}
            for spec in ALL_SITE_MODULE_SPECS:
                fp = os.path.join(data_dir, spec.filename)
                if not os.path.exists(fp):
                    bad.append(f"out/data/{spec.filename} 缺失（模块 {spec.name}，请运行 build_site.py）")
                m_entry = mods.get(spec.name) or {}
                if not m_entry.get("hash") or not isinstance(m_entry.get("bytes"), int):
                    bad.append(f"out/data/manifest.json 中 modules.{spec.name} 缺少 SHA-256 hash 或 bytes 元数据")
            chg_fp = os.path.join(data_dir, "changelog.json")
            if os.path.exists(chg_fp):
                chg = json.load(open(chg_fp, encoding="utf-8"))
                if not is_valid_semver(str(chg.get("currentVersion") or "")):
                    bad.append(f"out/data/changelog.json currentVersion 必须遵循 SemVer 2.0.0，实为 {chg.get('currentVersion')!r}")
                for e in (chg.get("entries") or [])[:50]:
                    if not is_valid_semver(str(e.get("version") or "")):
                        bad.append(f"changelog.json 条目版本号不符合 SemVer：{e.get('version')!r}")
                        break
    return bad


@check("A2", "前端核心逻辑与 HTML/DOM 解耦：web/js/core/*.js 禁止直接访问 document / localStorage，且每个 *_logic.js 均配有 Node.js 单测")
def a_frontend_core_pure():
    bad = []
    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    core_dir = os.path.join(root, "web", "js", "core")
    test_dir = os.path.join(root, "web", "tests")
    if not os.path.isdir(core_dir):
        return ["缺少 web/js/core/ 目录"]
    for fn in sorted(os.listdir(core_dir)):
        if not fn.endswith(".js"):
            continue
        src = open(os.path.join(core_dir, fn), encoding="utf-8").read()
        for forbidden in ("document.", "localStorage", "innerHTML", "addEventListener"):
            if forbidden in src:
                bad.append(f"web/js/core/{fn} 耦合了浏览器/DOM API：{forbidden}")
        if "module.exports" not in src:
            bad.append(f"web/js/core/{fn} 缺少 UMD module.exports 导出")
        if fn.endswith("_logic.js"):
            test_fn = fn[:-3] + ".test.js"
            if not os.path.isfile(os.path.join(test_dir, test_fn)):
                bad.append(f"web/js/core/{fn} 缺少配套单元测试 web/tests/{test_fn}")
    return bad


@check("A3", "全站模块单一注册表（modules/registry.py）与全部业务配置 JSON 独立合法")
def a_module_configs():
    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    if root not in sys.path:
        sys.path.insert(0, root)
    from modules.registry import ALL_SITE_MODULES, REQUIRED_CONFIG_JSONS

    bad = []
    if len(ALL_SITE_MODULES) < 7:
        bad.append(f"modules/registry.py 注册模块不完整：{ALL_SITE_MODULES}")
    for rel in REQUIRED_CONFIG_JSONS:
        p = os.path.join(root, rel)
        if not os.path.exists(p):
            bad.append(f"缺少配置文件 {rel}")
            continue
        try:
            json.load(open(p, encoding="utf-8"))
        except Exception as e:
            bad.append(f"配置文件 {rel} JSON 损坏：{e}")
    return bad


@check("A4", "离线增量缓存清单与前端引用完整性：sw-assets.js 采用 SemVer+Build 版本号、含逐文件 SHA-256 指纹、不打包重型非 HTTP 产物")
def a_incremental_sw_and_refs():
    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    if root not in sys.path:
        sys.path.insert(0, root)
    from modules.changelog.service import is_valid_semver
    from modules.registry import SW_FORBIDDEN_ASSETS

    bad = []
    idx_path = os.path.join(root, "web", "index.html")
    html = open(idx_path, encoding="utf-8").read() if os.path.isfile(idx_path) else ""
    script_srcs = re.findall(r'<script\b[^>]*\bsrc="(\./[^"?]+)', html)
    for rel in script_srcs:
        disk_p = os.path.join(root, "web", rel[2:])
        if not os.path.isfile(disk_p):
            bad.append(f"web/index.html 引用了不存在的前端脚本：{rel}")

    sw_manifest_p = os.path.join(OUT_DIR, "sw-assets.js")
    if os.path.isfile(sw_manifest_p):
        txt = open(sw_manifest_p, encoding="utf-8").read()
        b0, b1 = txt.find("{"), txt.rfind("}")
        if b0 < 0 or b1 <= b0:
            return ["out/sw-assets.js 缺少合法 JSON 对象载荷"]
        try:
            mf = json.loads(txt[b0 : b1 + 1])
        except Exception as e:
            return [f"out/sw-assets.js JSON 解析失败：{e}"]
        if (mf.get("schemaVersion") or 0) < 2:
            bad.append(f"out/sw-assets.js schemaVersion 应 >= 2（支持增量指纹缓存），实为 {mf.get('schemaVersion')}")
        sw_ver = str(mf.get("version") or "")
        if not is_valid_semver(sw_ver) or "+" not in sw_ver:
            bad.append(f"out/sw-assets.js version 必须为 SemVer 2.0.0 MAJOR.MINOR.PATCH+<build>，实为 {sw_ver!r}")
        static_assets = mf.get("staticAssets") or []
        data_assets = mf.get("dataAssets") or []
        hashes = mf.get("assetHashes") or {}
        sizes = mf.get("assetSizes") or {}
        all_assets = list(static_assets) + list(data_assets)
        for fb in SW_FORBIDDEN_ASSETS:
            if fb in all_assets:
                bad.append(f"out/sw-assets.js 禁止将重型非 HTTP 产物打入预缓存：{fb}")
        for rel in all_assets:
            h = hashes.get(rel) or ""
            if not re.fullmatch(r"[0-9a-f]{12,64}", str(h)):
                bad.append(f"out/sw-assets.js 缺少文件指纹 assetHashes[{rel!r}]")
            if rel not in sizes or not isinstance(sizes[rel], int) or sizes[rel] < 0:
                bad.append(f"out/sw-assets.js 缺少文件大小 assetSizes[{rel!r}]")
        static_set = set(static_assets)
        for rel in script_srcs:
            if rel not in ("./sw.js", "./sw-assets.js") and rel not in static_set:
                bad.append(f"web/index.html 脚本 {rel} 未纳入 sw-assets.js staticAssets")

        sw_js_p = os.path.join(OUT_DIR, "sw.js")
        if os.path.isfile(sw_js_p):
            sw_first = open(sw_js_p, encoding="utf-8").readline().strip()
            if not sw_first.startswith(f"/* FE-SW-VERSION: {sw_ver} "):
                bad.append(f"out/sw.js 首行未注入最新构建版本指纹 FE-SW-VERSION（期望 {sw_ver}，实得 {sw_first!r}）")

        mf_data_p = os.path.join(OUT_DIR, "data", "manifest.json")
        chg_data_p = os.path.join(OUT_DIR, "data", "changelog.json")
        if os.path.isfile(mf_data_p) and os.path.isfile(chg_data_p):
            mf_data = json.load(open(mf_data_p, encoding="utf-8"))
            chg_data = json.load(open(chg_data_p, encoding="utf-8"))
            v_mf = str(mf_data.get("version") or "")
            v_chg = str(chg_data.get("currentVersion") or "")
            v_sw_sem = str(mf.get("semver") or sw_ver.split("+")[0])
            if not (v_mf and v_mf == v_chg == v_sw_sem):
                bad.append(f"版本号未全局同步：manifest.json={v_mf!r}, changelog.json={v_chg!r}, sw-assets.js={v_sw_sem!r}")
            ver_tuples = [
                tuple(int(x) for x in str(e.get("version") or "0.0.0").split("."))
                for e in (chg_data.get("entries") or [])
                if re.fullmatch(r"\d+\.\d+\.\d+", str(e.get("version") or ""))
            ]
            for prev_v, next_v in zip(ver_tuples, ver_tuples[1:]):
                if not (prev_v > next_v):
                    bad.append(f"changelog.json 版本号未严格递增（出现重复或倒退）：{prev_v} <= {next_v}")
                    break
    return bad


# ============================== G 快照 ==============================

def snapshot():
    out = {}
    for n in ORDER:
        p, pl = plan(n)
        pts = [0] * 9
        for r in pl.rows:
            if r.action == "升级":
                pts = [a + b for a, b in zip(pts, r.gains)]
        out[n] = {"from": p.level, "to": p.level + sum(r.action == "升级" for r in pl.rows), "乱数": p.n_seeds, "加权分": pl.total, "点数": sum(pts),
                  "各项": dict(zip(STATS, pts)), "净值": round(p.plan_net(pl.raw_actions, pl.total, pl.gold), 2),
                  "手形金币": pl.gold, "训练段": p.train_ranks(pl.raw_actions), "保底分": p.floor_value(pl.raw_actions), "路线": " ".join(f"{r.level_from}{r.cls}" if r.action == "升级" else f"[{r.cls}]" for r in pl.rows)}
    return out


def golden_diff(old, new):
    lines = []
    for n in ORDER:
        a, b = old.get(n), new.get(n)
        if a == b:
            continue
        if a is None:
            lines.append(f"{n}：新加入")
            continue
        # 11-16 Yizhuo：报收益，不报改了什么 → 收益（净值/加权分/能力）在前，成本（金币/训练）在后，路线放最后
        d = lambda k: (b.get(k) or 0) - (a.get(k) or 0)
        st = [f"{s}{b['各项'][s] - a['各项'][s]:+d}" for s in STATS if a["各项"].get(s) != b["各项"].get(s)]
        rng = "" if (a.get("from"), a.get("to")) == (b.get("from"), b.get("to")) else \
            f"（范围 Lv{a.get('from')}→{a.get('to')} 变成 Lv{b.get('from')}→{b.get('to')}，不同范围的总数不能直接比）"
        # 11-17 Yizhuo：钱和点数分开讲，不合成净值
        ch = [f"点数 {d('点数'):+d}，加权分 {d('加权分'):+d}"
              + (f"，保底 {d('保底分'):+d}" if d('保底分') else "") + (f"（能力 {' '.join(st)}）" if st else ""),
              f"金币 {d('手形金币'):+d}G", f"训练 {d('训练段'):+d} 段" + rng]
        if a["路线"] != b["路线"]:
            ch.append(f"新路线：{b['路线']}")
        lines.append(f"{n}：" + "；".join(ch))
    return lines


@check("E1", "考试成功率公式对得上游戏里读到的数（exam_rates_observed.json，11-25 Yizhuo）：差 ≤1%；记了 known 的两项技能差的情况只要公式不比游戏低太多（≤3%）")
def e_exam_rate():
    from planner import exam_rate
    obs = json.load(open(os.path.join(HERE, "exam_rates_observed.json"), encoding="utf-8"))["rows"]
    bad = []
    for r in obs:
        got = exam_rate(r["d"], r["g"])
        tol = 3 if r.get("known") else 1
        if abs(got - r["pct"]) > tol:
            bad.append(f"{r['who']} Lv{r['lv']} {r['cls']}：游戏 {r['pct']}%，公式 {got}%")
    return bad


@check("U11", "考试时机：路线里每场考试，换到窗口里别的能考过的乱数考（同样多的乱数、按乱数对齐比），都不会多出 2 加权分以上又不多花钱（11-25 Yizhuo：比较两个考试时机）")
def u_exam_timing():
    path = os.path.join(HERE, "reasons.json")
    if not os.path.exists(path):
        return ["没有 reasons.json：先跑 make_reasons.py"]
    bad = []
    for n, r in json.load(open(path, encoding="utf-8")).items():
        for e in r.get("route", {}).get("exams", []):
            if (e.get("why") or "").startswith(("默认", "你指定")):
                continue   # 11-25 Yizhuo：P0 以外按「第一个不好的乱数」或他指定的时机，换时机的取舍由他定，不算错
            for t in e.get("timing", []):
                if t["total"]["w"] <= -2 and t["gold"] >= 0 and t["total"]["pts"] <= 0:
                    bad.append(f"{n} {e['cls']}：改在 Lv{t['lv']}（第 {t['step'] + 1} 个乱数）考，加权分多 {-t['total']['w']}、点数多 {-t['total']['pts']}，金币不多")
    return bad


@check("U10", "每人路线里的每场考试都有记下的选择原因，和规划器一致（11-25 Yizhuo：选择原因记下来，不临时再算）")
def u_reasons():
    path = os.path.join(HERE, "reasons.json")
    if not os.path.exists(path):
        return ["没有 reasons.json：先跑 make_reasons.py"]
    rs = json.load(open(path, encoding="utf-8"))
    bad = []
    for n in ORDER:
        p, pl = plan(n)
        want = [c for a, c in pl.raw_actions if a == "考试" and c != "跳过"]
        r = rs.get(n)
        got = [e["cls"] for e in (r or {}).get("route", {}).get("exams", [])]
        if got != want:
            bad.append(f"{n}：原因记录里的考试 {got} ≠ 路线 {want}（重跑 make_reasons.py）")
        for e in (r or {}).get("route", {}).get("exams", []):
            if not e.get("why"):
                bad.append(f"{n}：{e['cls']} 没写原因")
    return bad


@check("U12", "路线比较数据结构铁律（AGENTS.md 铁律 7）：全站所有路线比较结果除能力差外必带 levelDiff 与 extraSeeds（含额外消耗乱数对应能力值与完整职业排列），且等级不同绝不武断判「更差」")
def u_comparison_contract():
    pg = page()
    if pg is None:
        return []
    bad = []

    def _verify(ctx, obj):
        if not isinstance(obj, dict):
            return
        if "levelDiff" not in obj or not isinstance(obj["levelDiff"], int):
            bad.append(f"{ctx}：缺少整数 levelDiff 字段")
            return
        if "extraSeeds" not in obj or not isinstance(obj["extraSeeds"], list):
            bad.append(f"{ctx}：缺少 extraSeeds 列表字段")
            return
        ld = obj["levelDiff"]
        es = obj["extraSeeds"]
        if ld != 0 and not es:
            bad.append(f"{ctx}：levelDiff={ld} 但 extraSeeds 为空")
        for it in es:
            for req_k in ("step", "roll", "nonLevelLv", "nonLevelAction", "levelClass", "levelStats", "levelPts", "levelW", "bestOwned", "bestAll", "groups"):
                if req_k not in it:
                    bad.append(f"{ctx} 第 {it.get('step')} 颗乱数：缺少 {req_k}")
            if not it.get("groups"):
                bad.append(f"{ctx} 第 {it.get('step')} 颗乱数：缺少完整职业可能排列 groups")

    # 1. routeProposals（#mine 方案对照 + 边际收益）
    for pr in pg.get("routeProposals") or []:
        nm = pr.get("name", "?")
        for opt in pr.get("options") or []:
            oid = opt.get("id", "?")
            if oid != "old_baseline":
                _verify(f"routeProposals[{nm}].{oid}", opt)
                _verify(f"routeProposals[{nm}].{oid}.diffVsBaseline", opt.get("diffVsBaseline"))
            for m in opt.get("marginals") or []:
                _verify(f"routeProposals[{nm}].{oid}.marginals[{m.get('cls')}]", m)

    # 2. chars（#plan 的 exam_benefit / midGain / altMid + 全站同构 steps[].examBenefit）
    reasons_all = pg.get("reasons") or {}
    for c in _plan_chars(pg):
        nm = c.get("name", "?")
        native_set = set(c.get("nativeClasses") or [])
        r_exams_by_key = {
            (e.get("cls"), e.get("lv")): e
            for e in ((reasons_all.get(nm) or {}).get("route") or {}).get("exams") or []
            if e.get("cls")
        }
        for st in c.get("steps") or []:
            if st.get("src") == "plan" and st.get("exam") and st.get("cls"):
                eb_s = st.get("examBenefit")
                if not isinstance(eb_s, dict):
                    bad.append(f"chars[{nm}].steps[{st.get('key')}] ({st.get('cls')}) 缺少规范化同构字段 examBenefit")
                    continue
                exp_native = st["cls"] in native_set
                if eb_s.get("isNative") != exp_native:
                    bad.append(f"chars[{nm}].steps[{st.get('key')}] ({st.get('cls')}) examBenefit.isNative={eb_s.get('isNative')} 与 nativeClasses 不一致")
                vd_s = eb_s.get("vsDrop")
                if isinstance(vd_s, dict):
                    _verify(f"chars[{nm}].steps[{st.get('key')}].examBenefit.vsDrop", vd_s)
                    r_match = r_exams_by_key.get((st.get("cls"), eb_s.get("lv")))
                    if r_match and isinstance(r_match.get("vsDrop"), dict):
                        for fk in ("g", "pts", "w", "levelDiff", "endA", "endB", "seeds"):
                            if vd_s.get(fk) != r_match["vsDrop"].get(fk):
                                bad.append(
                                    f"chars[{nm}].steps[{st.get('key')}] examBenefit.vsDrop.{fk} ({vd_s.get(fk)}) "
                                    f"与 reasons.json ({r_match['vsDrop'].get(fk)}) 不同构"
                                )
        for eb in (c.get("hist") or {}).get("exam_benefit") or []:
            _verify(f"detail[{nm}].exam_benefit[{eb.get('cls')}]", eb)
        for mg in c.get("midGain") or []:
            _verify(f"chars[{nm}].midGain[{mg.get('cls')}]", mg)
        for am in c.get("altMid") or []:
            _verify(f"chars[{nm}].altMid[{am.get('cls')}]", am)

    # 3. options（#opts 的 toT / recRow / skipMid）
    for nm, o in (pg.get("options") or {}).items():
        if o.get("recRow") and o["recRow"].get("toT"):
            _verify(f"options[{nm}].recRow.toT", o["recRow"]["toT"])
        for opt in o.get("options") or []:
            if opt.get("ok") and opt.get("toT"):
                _verify(f"options[{nm}].options[{opt.get('cls')}].toT", opt["toT"])
        for sm in o.get("skipMid") or []:
            for sk in sm.get("skips") or []:
                for so in sk.get("opts") or []:
                    if so.get("ok") and so.get("d"):
                        _verify(f"options[{nm}].skipMid[Lv{sk.get('lv')}->{so.get('cls')}]", so["d"])

    # 4. reasons（#opts 选择原因的 vsDrop / vsRoute）
    for nm, r in (pg.get("reasons") or {}).items():
        for e in (r.get("route") or {}).get("exams") or []:
            if e.get("vsDrop"):
                _verify(f"reasons[{nm}].exams[{e.get('cls')}].vsDrop", e["vsDrop"])
        for m in r.get("mids") or []:
            vr = m.get("vsRoute")
            if vr:
                _verify(f"reasons[{nm}].mids[{m.get('cls')}].vsRoute", vr)
                if vr.get("levelDiff", 0) != 0 and "更差" in (m.get("why") or ""):
                    bad.append(f"reasons[{nm}].mids[{m.get('cls')}]：levelDiff={vr.get('levelDiff')} 却将 why 武断标为「更差」：{m.get('why')}")

    return bad


@check("D7", "纯本机程序问答零外网、Hook 守卫就绪与全员高级职业定位规划（含迪托利希侍道）完整")
def d_local_policy_and_role_adv():
    import ast

    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    bad = []

    # 1. query_db.py 与 build_db.py 必须 100% 离线纯本机（禁止网络库导入）
    forbidden = {"urllib", "requests", "http", "aiohttp", "httpx"}
    for rel in ("scripts/query_db.py", "modules/db/build_db.py"):
        fp = os.path.join(root, rel)
        if not os.path.isfile(fp):
            bad.append(f"缺少本地查询模块：{rel}")
            continue
        tree = ast.parse(open(fp, encoding="utf-8").read(), filename=fp)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name.split(".")[0] in forbidden and alias.name != "urllib.parse":
                        bad.append(f"{rel} 禁止导入外网模块：{alias.name}")
            elif isinstance(node, ast.ImportFrom) and node.module:
                if node.module.split(".")[0] in forbidden and node.module != "urllib.parse":
                    bad.append(f"{rel} 禁止导入外网模块：{node.module}")

    # 2. Hook 与外部核验工具就绪
    for rel, need_exec in (
        (".githooks/pre-commit", True),
        (".agents/hooks/guard_external_query.py", True),
        (".claude/settings.json", False),
        ("scripts/verify_external_data.py", True),
        ("config/metadata/verification_ledger.json", False),
    ):
        fp = os.path.join(root, rel)
        if not os.path.isfile(fp):
            bad.append(f"缺少本地问答/外网拦截守卫文件：{rel}")
        elif need_exec and not os.access(fp, os.X_OK):
            bad.append(f"钩子脚本缺少可执行权限：{rel}")

    # 3. 全员高级职业定位规划 advRolePlan 与迪托利希侍道必含
    rc = json.load(open(os.path.join(root, "config", "route_config.json"), encoding="utf-8"))
    if "侍道" not in ((rc.get("requiredAdv") or {}).get("迪托利希") or []):
        bad.append("config/route_config.json：迪托利希 requiredAdv 未包含「侍道」")
    rp_all = rc.get("advRolePlan") or {}
    p45_path = os.path.join(HERE, "plan45.json")
    p45 = json.load(open(p45_path, encoding="utf-8")) if os.path.isfile(p45_path) else {}
    for nm in R.OWNED:
        cfg_rp = rp_all.get(nm) or {}
        if not cfg_rp.get("primaryPart1"):
            bad.append(f"config/route_config.json：advRolePlan[{nm}] 缺少 primaryPart1")
        fa = (p45.get(nm) or {}).get("futureAdv") or {}
        if not (fa.get("rolePlan") or {}).get("primaryPart1"):
            bad.append(f"plan45.json：{nm} 缺少 futureAdv.rolePlan.primaryPart1")
    dt_p45 = p45.get("迪托利希") or {}
    dt_adv = dt_p45.get("adv") or {}
    if dt_adv.get("exam") != "侍道":
        bad.append(f"plan45.json：迪托利希 Lv45 主路线应包含「侍道」，实得 {dt_adv}")
    elif dt_adv.get("lv") != 36 or int(dt_adv.get("usedLevels") or 0) < 1:
        bad.append(f"plan45.json：迪托利希侍道应早转于 Lv36 且实际升级使用 >=1 级，实得 {dt_adv}")
    dt_fa = dt_p45.get("futureAdv") or {}
    if dt_fa.get("part1RoleTopCls") != "侍道":
        bad.append(f"plan45.json：迪托利希第1部定位主推应为「侍道」，实得 {dt_fa.get('part1RoleTopCls')}")
    dt_sam = next((x for x in (dt_fa.get("candidates") or []) if x.get("cls") == "侍道"), None)
    if dt_sam and (dt_sam.get("bestExam") or {}).get("examLv") != 36:
        bad.append(f"plan45.json：迪托利希 futureAdv 侍道推荐时机应为 Lv36，实得 {dt_sam.get('bestExam')}")
    # 单一数据源守卫：#plan 主规划、out/data/route.json 表格步骤与 plan45.json 必须一致包含迪托利希 Lv36 考侍道
    _, dt_main_pl = plan("迪托利希")
    dt_main_shido = [r for r in dt_main_pl.rows if r.action == "考试" and r.cls == "侍道" and r.level_at == 36]
    if not dt_main_shido:
        bad.append("主规划 checks.plan('迪托利希') 未在 Lv36 安排考试「侍道」（与 plan45 割裂）")
    route_json_path = os.path.join(OUT_DIR, "data", "route.json")
    if os.path.isfile(route_json_path):
        rj = json.load(open(route_json_path, encoding="utf-8"))
        dt_ch = next((c for c in (rj.get("chars") or []) if c.get("name") == "迪托利希"), None)
        if dt_ch:
            dt_tbl_shido = [s for s in (dt_ch.get("steps") or []) if s.get("src") == "plan" and s.get("exam") and s.get("cls") == "侍道" and s.get("trainLv") == 36]
            if not dt_tbl_shido:
                bad.append("out/data/route.json：迪托利希 #plan 表格步骤未反映 Lv36 考试「侍道」（单一数据源未同步）")
    from modules.route.config_loader import validate_route_mounts
    bad.extend(validate_route_mounts(R.CFG))
    return bad


@check("D9", "统一事件溯源乱数日志（config/rng_event_log.json / route.json / fefw.db）Schema 完整、乱数链连续、source 同构无偏差")
def d_unified_event_log():
    import sqlite3

    root = os.path.normpath(os.path.join(HERE, "..", ".."))
    if root not in sys.path:
        sys.path.insert(0, root)
    from modules.event_log import (
        DEFAULT_EVENT_LOG_PATH,
        DEFAULT_PROFILE_ID,
        EVENT_LOG_SCHEMA_VERSION,
        SOURCE_SERVER,
        validate_event,
    )

    bad = []
    if not os.path.isfile(DEFAULT_EVENT_LOG_PATH):
        return ["缺少统一事件日志文件：config/rng_event_log.json"]
    try:
        ev_doc = json.load(open(DEFAULT_EVENT_LOG_PATH, encoding="utf-8"))
    except Exception as ex:
        return [f"config/rng_event_log.json 解析失败：{ex}"]

    if ev_doc.get("schemaVersion") != EVENT_LOG_SCHEMA_VERSION:
        bad.append(f"config/rng_event_log.json schemaVersion 异常：{ev_doc.get('schemaVersion')}")
    prof = (ev_doc.get("profiles") or {}).get(DEFAULT_PROFILE_ID)
    if not isinstance(prof, dict):
        return bad + [f"config/rng_event_log.json 缺少默认档案 {DEFAULT_PROFILE_ID}"]

    chars_map = prof.get("characters") or {}
    total_cnt = 0
    for nm in R.ORDER:
        evs = chars_map.get(nm)
        if evs is None:
            bad.append(f"config/rng_event_log.json 缺少角色：{nm}")
            continue
        prev_seed_after = None
        for ev in evs:
            total_cnt += 1
            errs = validate_event(ev)
            if errs:
                bad.append(f"{nm} 事件 {ev.get('id')} 非法：{'; '.join(errs)}")
            if ev.get("source") != SOURCE_SERVER:
                bad.append(f"{nm} 服务端事件 source 必须为 {SOURCE_SERVER}，实得 {ev.get('source')}")
            if prev_seed_after is not None and ev.get("seedBefore") is not None and ev["seedBefore"] != prev_seed_after:
                bad.append(f"{nm} seq={ev.get('seq')} 乱数链断裂：{prev_seed_after} != {ev['seedBefore']}")
            if ev.get("seedAfter") is not None:
                prev_seed_after = ev["seedAfter"]
        if nm in R.OWNED and prev_seed_after is not None:
            cur_seed, _ = R.current_state(nm)
            if prev_seed_after != cur_seed:
                bad.append(f"{nm} 事件链末端种子 {prev_seed_after} ≠ current_state {cur_seed}")

    if total_cnt != prof.get("totalEvents"):
        bad.append(f"totalEvents 统计不一致：计算 {total_cnt} ≠ 字段 {prof.get('totalEvents')}")

    route_json_path = os.path.join(OUT_DIR, "data", "route.json")
    if os.path.isfile(route_json_path):
        rj = json.load(open(route_json_path, encoding="utf-8"))
        if not (rj.get("rulesMeta") or {}).get("eventLogSchema"):
            bad.append("out/data/route.json 缺少 rulesMeta.eventLogSchema")
        rj_chars = {c["name"]: c for c in (rj.get("chars") or [])}
        for nm in R.ORDER:
            ch = rj_chars.get(nm)
            if ch is None:
                continue
            if len(ch.get("eventLog") or []) != len(chars_map.get(nm) or []):
                bad.append(f"out/data/route.json {nm} eventLog 条数与 config/rng_event_log.json 不一致")

    db_path = os.path.join(OUT_DIR, "data", "fefw.db")
    if os.path.isfile(db_path):
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        try:
            tbl_ok = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rng_events'").fetchone()
            if not tbl_ok:
                bad.append("out/data/fefw.db 缺少 rng_events 表")
            else:
                db_cnt = conn.execute(
                    "SELECT COUNT(*) FROM rng_events WHERE profile_id=?", (DEFAULT_PROFILE_ID,)
                ).fetchone()[0]
                if db_cnt != total_cnt:
                    bad.append(f"out/data/fefw.db rng_events 行数 {db_cnt} ≠ config/rng_event_log.json {total_cnt}")
        finally:
            conn.close()
    return bad


@check("G1", "结果快照：每人的路线、加权分、点数、净值和上次确认的一样；有意改了规则就跑 --update-golden，并把变化告诉 Yizhuo")
def g_golden():
    if not os.path.exists(GOLDEN):
        return ["还没有快照，先跑 python3 checks.py --update-golden"]
    return golden_diff(json.load(open(GOLDEN, encoding="utf-8")), snapshot())


def run(ids=None):
    failed = 0
    for cid, desc, f in CHECKS:
        if ids and cid not in ids:
            continue
        t0 = time.perf_counter()
        with timed(
            f"检查 {cid}",
            module="checks",
            phase="verify",
            nature="verify_check",
            purpose=f"check_{cid[:1].upper()}",
        ):
            probs = f()
        dt = time.perf_counter() - t0
        print((f"[{dt:5.1f}s] " if dt >= 1 else "") + ("✗ " if probs else "✓ ") + cid + " " + desc.split("（")[0])
        for x in probs[:20]:
            print("    " + x)
        failed += bool(probs)
    return failed


if __name__ == "__main__":
    if "--update-golden" in sys.argv:
        new = snapshot()
        old = json.load(open(GOLDEN, encoding="utf-8")) if os.path.exists(GOLDEN) else {}
        print("\n".join(golden_diff(old, new)) or "快照没有变化")
        json.dump(new, open(GOLDEN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        sys.exit(0)
    n = run([a for a in sys.argv[1:] if not a.startswith("-")])
    print(f"\n{len(CHECKS) - n}/{len(CHECKS)} 项检查通过" if n else f"\n全部 {len(CHECKS)} 项检查通过")
    sys.exit(1 if n else 0)
