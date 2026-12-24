"""把程序里用到的所有角色数据导出成人能读的文件，放在仓库根目录 data/（每个角色一份 .json + 一份 .md）。

    python3 export_data.py           # 重新导出（build.sh 最后会自动跑）
    python3 export_data.py --check   # 只检查 data/ 是不是最新的（checks.py 的 D5 用它）

data/ 是「看」的副本，不是输入：要改数据请改 levelup/rng 下的源文件（见 docs/ARCHITECTURE.md），再重新导出。
每份角色文件包含：
  基本：优先级、成长率、初始能力、擅长技能
  当前：截图等级 / 职业 / 能力 / 12 项技能，规划起点（等级、种子、能力）
  职业：已有职业、可考职业、必考、排除、坐骑
  权重：9 项能力的权重
  种子：第一条已知种子、每条观星记录（种子、职业、记录的加点、种子算出的加点、是否一致）、
        从现在起往后 25 步的种子链（每步种子 + 考试判定值）
  规划：到 Lv35 的路线（和 checks.py 快照一致）、到 Lv45 的路线（plan45.json）
  吃饭：12 道菜的喜好（0 讨厌 / 1 普通 / 2 喜欢 / 3 最爱，来自迪线招募表）
  装备 / 友好度：目前没有任何数据来源，留空待补
"""
from __future__ import annotations

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import demo  # noqa: E402
import run_plans as R  # noqa: E402
from fe_growth import STATS, exam_roll, level_up, next_seed  # noqa: E402
from run_plans import ORDER  # noqa: E402

ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
DATA = os.path.join(ROOT, "data")
DISHES = ["岩盐火腿", "鱼酱汤", "玛达津", "烤山羊肉", "炭烤蒜香扇贝", "南瓜汤", "豆炖沙猪", "芝士烤小龙虾",
          "糖浆炖梨", "卤甜辣鞑古扎七节虫", "炭烤鱼", "特芙果酱"]
PREF_NAME = {0: "讨厌", 1: "普通", 2: "喜欢", 3: "最爱"}   # 迪线招募表「Recruit - Diet」的编码（见 meals/meal_planner.py）
CHAIN_STEPS = 25
_KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"]


def _stats(v):
    return dict(zip(STATS, v)) if v else None


def _meal_prefs():
    path = os.path.join(ROOT, "meals", "diet_tab.json")
    if not os.path.exists(path):
        return {}
    rows = json.load(open(path, encoding="utf-8"))
    out = {}
    for r in rows[1:]:
        if len(r) >= 25 and r[8] and r[8] not in out:
            try:
                out[r[8]] = {d: int(x) for d, x in zip(DISHES, r[13:25])}
            except ValueError:
                pass
    return out


def _fw_chars():
    return {c["name"]: c for c in json.load(open(os.path.join(HERE, "fw_characters.json"), encoding="utf-8"))}


_P35_CACHE_CODE_FILES = (
    "levelup/rng/fe_growth.py",
    "levelup/rng/planner.py",
    "levelup/rng/run_plans.py",
    "levelup/rng/export_data.py",
)


def _plan35():
    import checks
    import rng_cache

    out = {}
    for n in ORDER:
        def _build_one(name=n):
            p, pl = checks.plan(name)
            pts = [0] * 9
            for r in pl.rows:
                if r.action == "升级":
                    pts = [a + b for a, b in zip(pts, r.gains)]
            return {
                "from": p.level,
                "to": p.level + sum(r.action == "升级" for r in pl.rows),
                "乱数": p.n_seeds,
                "加权分": pl.total,
                "点数": sum(pts),
                "各项": dict(zip(STATS, pts)),
                "净值": round(p.plan_net(pl.raw_actions, pl.total, pl.gold), 2),
                "手形金币": pl.gold,
                "训练段": p.train_ranks(pl.raw_actions),
                "保底分": p.floor_value(pl.raw_actions),
                "路线": " ".join(
                    f"{r.level_from}{r.cls}" if r.action == "升级" else f"[{r.cls}]"
                    for r in pl.rows
                ),
            }

        out[n] = rng_cache.cached_char_build("export_p35", n, _P35_CACHE_CODE_FILES, _build_one)
    return out


def _reasons():
    """make_reasons.py 生成的「为什么这样选」（11-25 Yizhuo：记下来，不临时算）。"""
    path = os.path.join(HERE, "reasons.json")
    return json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}


def _d(v, unit=""):
    return f"{'+' if v > 0 else ''}{v}{unit}"


def _g(g):
    return " ".join(f"{s}{_d(v)}" for s, v in zip(STATS, g) if v) or "能力一样"


def reasons_md(r):
    if not r:
        return []
    rt = r["route"]
    L = ["", "## 选择原因（程序生成，make_reasons.py）",
         f"- 路线到 Lv{rt['endLv']}（用 {rt['seeds']} 个乱数）：" + " ".join(f"{s}{v}" for s, v in zip(STATS, rt["end"]))
         + f"；点数 +{rt['pts']}，加权分 +{rt['w']}；金币 {rt['gold']}G；练技能 {rt['train']} 段；跳过 {rt['skips']} 次",
         f"- {r['tier']}：{'可以' if r['trainAllowed'] else '不'}练技能考试"]
    if rt.get("stopAdv"):
        sa = rt["stopAdv"]
        L.append(f"- 上级转职提前停止：Lv{sa['lv']}（第 {sa['step'] + 1} 个乱数）{sa.get('reason', '差乱数')}，假定留作上级职业转职并停止后续规划")
    L += ["", "### 路线里的考试"]
    for e in rt["exams"]:
        used = e.get("used", 0)
        us, ut = e.get("usedStrict", 0), e.get("usedTied", 0)
        if used == 0 and e.get("floor"):
            use_txt = "仅吃转职保底（不拿它升级）"
        else:
            use_txt = f"用它升 {used} 级（严格更优 {us} 级 + 同分 {ut} 级）"
        L.append(f"- **Lv{e['lv']} {e['cls']}**（{e['tier']}，判定值 {e['roll']}，成功率 {e['pct']}%，{use_txt}）：{e['why']}")
        if e.get("trainSkills"):
            L.append(f"  - 🎯 Lv{e['lv']} 考试前练好：{'、'.join(e['trainSkills'])}（共 {e['trainRanks']} 段）")
        tm = e.get("timing") or []
        if tm:
            L.append(f"  - 换到别的乱数考（现在减它，同样多的乱数；①考试用掉的乱数 ②用不同职业升级 ③转职保底）：")
            for t in tm:
                f = lambda x: f"{x['pts']:+d} 点/{x['w']:+d}"
                L.append(f"    - Lv{t['lv']}（第 {t['step'] + 1} 个乱数，判定值 {t['roll']}，成功率 {t['pct']}%）：①{f(t['exam'])} ②{f(t['cls'])} ③{f(t['floor'])} → 合计 {f(t['total'])}，金币 {t['gold']:+d}G")
            L.append("    - 最接近的那个：" + "；".join(tm[0]["explain"]))
        d = e.get("vsDrop")
        if d:
            lv_tag = f"（考 Lv{d.get('endA')} vs 不考 Lv{d.get('endB')}，等级差 {d.get('levelDiff', 0):+d}）" if d.get("levelDiff") else ""
            L.append(f"  - 和不考它比（同样 {d.get('seeds', rt['seeds'])} 个乱数{lv_tag}；不考时考 {'、'.join(d['dropExams']) or '无'}、跳过 {d['dropSkips']} 次）："
                     f"{_g(d['g'])}；点数 {_d(d['pts'])}，加权分 {_d(d['w'])}；金币 {_d(d['gold'], 'G')}；练技能 {_d(d['train'], ' 段')}")
            for es in (d.get("extraSeeds") or []):
                L.append(f"    - 🎲 {es['line']}")
        else:
            L.append(f"  - {e.get('dropNote', '')}")
    if r["mids"]:
        L += ["", "### 没选的中级职业"]
        for m in r["mids"]:
            v = m.get("vsRoute")
            if v:
                lv_tag = f"（等级差 {v.get('levelDiff', 0):+d}，考它 Lv{v.get('endA')} vs 现路线 Lv{v.get('endB')}）" if v.get("levelDiff") else ""
                tail = (f"；和现在路线比{lv_tag}：{_g(v['g'])}，点数 {_d(v['pts'])}，加权分 {_d(v['w'])}，金币 {_d(v['gold'], 'G')}，练技能 {_d(v['train'], ' 段')}")
            else:
                tail = ""
            L.append(f"- {m['cls']}：{m['why']}{tail}")
            if v:
                for es in (v.get("extraSeeds") or []):
                    L.append(f"  - 🎲 {es['line']}")
    if r["excluded"]:
        L += ["", "### 不考虑的职业", "、".join(f"{x['cls']}（{x['why']}）" for x in r["excluded"])]
    if r["decisions"]:
        L += ["", "### 你的决定"] + [f"- {x['date']}：{x['rule']}" for x in r["decisions"]]
    return L


def character(name, fw, meals, p35, p45):
    shot = R.shot(name)
    seed0, first = demo.KNOWN_SEEDS[name]
    seed, level = R.current_state(name)
    recs = []
    for r in R.records(name):
        e = {"序号": str(r["idx"]), "种子": r["seed"], "从等级": r["frm"],
             "动作": "升级" if r["ok"] else ("没记下的一步" if r["ok"] is None else "考试/没升级"),
             "职业": r["cls"] or None, "记录的加点": [s for s, g in zip(STATS, r["gains"]) if g]}
        if r["ok"] and r["seed"] is not None:
            pred = list(level_up(r["seed"], R.data.growth(name, r["cls"], r["frm"]), 2).gains)
            e["种子算出的加点"] = [s for s, g in zip(STATS, pred) if g]
            e["一致"] = pred == r["gains"]
        if r.get("inferred"):
            e["说明"] = r.get("note", "按种子推算，备份里没有")
        recs.append(e)
    chain, s = [], seed
    for k in range(CHAIN_STEPS):
        chain.append({"第几步": k + 1, "种子": s, "考试判定值": exam_roll(s)})
        s = next_seed(s)
    f = fw.get(name, {})
    return {
        "角色": name,
        "优先级": R.tier_of(name),
        "成长率": _stats(R.data.characters.get(name)),
        "初始能力": {"等级": f.get("baseLevel"), "能力": _stats([f["baseStats"][k] for k in _KEYS]) if f.get("baseStats") else None},
        "擅长技能": f.get("skillsGood", []),
        "当前（截图）": {"等级": shot.get("level"), "职业": shot.get("class"), "能力": _stats(shot.get("stats")),
                     "技能": shot.get("skills"), "来源": shot.get("skills_src")},
        "规划起点": {"等级": level, "种子": seed, "能力": _stats(R.start_stats(name))},
        "职业": {"已有": R.OWNED[name], "可考": list(dict.fromkeys(list(R.EXAM_OPTIONS[name]) + R.active_required_adv(name, R.TARGET[name]))),
               "必考": list(dict.fromkeys(list(R.REQUIRED.get(name, [])) + R.active_required_adv(name, R.TARGET[name]))),
               "排除": R.EXCLUDE.get(name, []), "坐骑": R.MOUNT[name][0] if name in R.MOUNT else None},
        "权重": dict(zip(STATS, R.W[name])),
        "种子": {"第一条已知种子": seed0, "从第几条记录开始": first, "观星记录": recs,
               "往后种子链": chain, "不跳过的种子": sorted(R.NO_SKIP_SEEDS.get(name, []))},
        "规划": {"到Lv35": p35.get(name), "到Lv45": p45.get(name)},
        "选择原因": _reasons().get(name),
        "吃饭喜好": {d: PREF_NAME[v] for d, v in meals[name].items()} if name in meals else None,
        "装备": None,
        "友好度": None,
    }


def to_md(c):
    L = [f"# {c['角色']}（{c['优先级']}）", "", "> 自动导出（levelup/rng/export_data.py），不要手改。", ""]
    cur, st = c["当前（截图）"], c["规划起点"]
    L += ["## 当前", f"- 截图：Lv{cur['等级']} {cur['职业']}（{cur['来源'] or '—'}）",
          f"- 规划起点：Lv{st['等级']}，种子 {st['种子']}",
          f"- 已有职业：{'、'.join(c['职业']['已有'])}",
          f"- 必考：{'、'.join(c['职业']['必考']) or '—'}；排除：{'、'.join(c['职业']['排除']) or '—'}；坐骑：{c['职业']['坐骑'] or '—'}",
          f"- 擅长技能：{'、'.join(c['擅长技能']) or '—'}", ""]
    L += ["| | " + " | ".join(STATS) + " |", "|---" * 10 + "|"]
    for label, v in (("截图能力", cur["能力"]), ("起点能力", st["能力"]), ("成长率 %", c["成长率"]),
                     ("初始能力", c["初始能力"]["能力"]), ("权重", c["权重"])):
        if v:
            L.append(f"| {label} | " + " | ".join(str(v[s]) for s in STATS) + " |")
    if cur["技能"]:
        L += ["", "技能：" + "，".join(f"{k} {v}" for k, v in cur["技能"].items())]
    sd = c["种子"]
    L += ["", "## 过去的成长（观星记录）", f"第一条已知种子 {sd['第一条已知种子']}（从第 {sd['从第几条记录开始']} 条记录开始）", "",
          "| # | Lv | 动作 | 职业 | 种子 | 记录的加点 | 种子算出 | 一致 |", "|---|---|---|---|---|---|---|---|"]
    for r in sd["观星记录"]:
        ok = "" if "一致" not in r else ("✓" if r["一致"] else "✗")
        L.append(f"| {r['序号']} | {r['从等级']} | {r['动作']} | {r['职业'] or ''} | {r['种子'] or '—'} | "
                 f"{' '.join(r['记录的加点'])} | {' '.join(r.get('种子算出的加点', []))} | {ok} |")
    L += ["", f"## 往后 {CHAIN_STEPS} 步种子", "判定值 < 成功率×10000 就能考过（例：成功率 60% → 判定值 < 600000）。", "", "| 步 | 种子 | 考试判定值 |", "|---|---|---|"]
    L += [f"| {x['第几步']} | {x['种子']} | {x['考试判定值']} |" for x in sd["往后种子链"]]
    L += ["", "## 规划"]
    p = c["规划"]["到Lv35"]
    if p:
        L.append(f"- 到 Lv{p.get('to', 35)}：点数 {p['点数']}，加权分 {p['加权分']}；手形金币 {p['手形金币']}G；训练 {p.get('训练段', 0)} 段")
        L.append(f"  - 路线：{p['路线']}")
    p = c["规划"]["到Lv45"]
    if p:
        L.append(f"- 到 Lv45：加权分 {p.get('total')}，点数 {p.get('pts')}")
    L += reasons_md(c.get("选择原因"))
    if c["吃饭喜好"]:
        L += ["", "## 吃饭喜好", "，".join(f"{d} {v}" for d, v in c["吃饭喜好"].items())]
    L += ["", "## 装备 / 友好度", "还没有数据来源（截图或表格提供后补上）。", ""]
    return "\n".join(L)


def build(p35=None):
    """返回 {相对路径: 文本}，不写盘。"""
    fw, meals = _fw_chars(), _meal_prefs()
    if p35 is None:
        p35 = _plan35()
    p45_path = os.path.join(HERE, "plan45.json")
    p45 = json.load(open(p45_path, encoding="utf-8")) if os.path.exists(p45_path) else {}
    files, index = {}, []
    for n in ORDER:
        c = character(n, fw, meals, p35, p45)
        files[f"characters/{n}.json"] = json.dumps(c, ensure_ascii=False, indent=1) + "\n"
        files[f"characters/{n}.md"] = to_md(c)
        index.append(f"| [{n}](characters/{n}.md) | {c['优先级']} | Lv{c['规划起点']['等级']} | {c['当前（截图）']['职业']} | "
                     f"{(c['规划']['到Lv35'] or {}).get('加权分', '—')} | {(c['规划']['到Lv45'] or {}).get('total', '—')} |")
    files["classes.json"] = json.dumps({"所有人可考（初级/中级 17 个）": R.ALL_CLASSES, "骑乘职业": R.MOUNTED,
                                        "考试费用": R.PERMIT_GOLD, "职业数据": json.load(open(os.path.join(HERE, "fw_classes.json"), encoding="utf-8"))},
                                       ensure_ascii=False, indent=1) + "\n"
    files["rules.json"] = json.dumps({"优先级": {n: R.tier_of(n) for n in ORDER}, "跳过条件": R.SKIP_RULE,
                                      "每分值多少金币": R.GOLD_PER_PT, "每级目标": 35, "最多考试数": R.MAX_EXAMS,
                                      "不跳过的种子": {k: sorted(v) for k, v in R.NO_SKIP_SEEDS.items()}},
                                     ensure_ascii=False, indent=1) + "\n"
    files["README.md"] = "\n".join([
        "# 数据（自动导出，只读）", "",
        "由 `levelup/rng/export_data.py` 生成，`bash levelup/rng/build.sh` 最后会自动更新；",
        "改数据请改 `levelup/rng/` 下的源文件（current_stats.json、run_plans.py 等，见 docs/ARCHITECTURE.md）。",
        "`python3 levelup/rng/checks.py` 的 D5～D8 会检查这里是不是最新、种子链是否连续、能力和技能是否合理。", "",
        "| 角色 | 优先级 | 规划起点 | 截图职业 | 到目标级 加权分 | Lv45 加权分 |", "|---|---|---|---|---|---|", *index, "",
        "- `characters/<角色>.json / .md`：种子、观星记录（过去的成长）、等级、职业、能力、技能、权重、规划、吃饭喜好",
        "- `classes.json`：职业数据和可考清单；`rules.json`：优先级、跳过条件等规则常数",
        "- 装备、友好度：目前程序和表格里都没有，字段留空（null）待补", ""])
    return files


def stale(p35=None):
    """data/ 里和重新导出结果不一样的文件。"""
    out = []
    for rel, text in build(p35=p35).items():
        p = os.path.join(DATA, rel)
        if not os.path.exists(p) or open(p, encoding="utf-8").read() != text:
            out.append(rel)
    return out


if __name__ == "__main__":
    if "--check" in sys.argv:
        s = stale()
        print("\n".join(s) or "data/ 是最新的")
        sys.exit(1 if s else 0)
    files = build()
    for rel, text in files.items():
        p = os.path.join(DATA, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text)
    print(f"导出 {len(files)} 个文件到 {DATA}")
