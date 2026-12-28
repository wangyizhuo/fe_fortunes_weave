"""全链路业务逻辑完整性 TDD 测试套件（unittest / pytest 双兼容）。

覆盖：
  1. fe_growth RNG 引擎边界（种子域、严格小于判定、保底项数、>100% 成长、封顶属性）
  2. modules.affinity 友好度培养业务不变量
  3. modules.items 道具/材料采集双向一致性
  4. modules.route 路线规划数据完整性、rulesMeta 一致性与 bug 回归防线
"""
from __future__ import annotations

import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (ROOT, RNG_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

import fe_growth as FG  # noqa: E402
import run_plans as R  # noqa: E402
from planner import exam_rate  # noqa: E402
from modules.affinity.planner import compute_pair_weights, is_perfect, plan_meals  # noqa: E402
from modules.affinity.service import build_affinity_data  # noqa: E402
from modules.items.catalog import build_catalog, export_csv, parse_materials  # noqa: E402
from modules.items.service import build_items_data  # noqa: E402
from modules.route.service import build_route_data  # noqa: E402


class TestRNGMechanics(unittest.TestCase):
    def test_next_seed_stays_within_31_bit_unsigned_range(self):
        s = 1320706839
        seen = set()
        for _ in range(100):
            s = FG.next_seed(s)
            self.assertGreaterEqual(s, 0)
            self.assertLess(s, 1 << 31)
            seen.add(s)
        self.assertEqual(len(seen), 100)

    def test_exam_passes_strict_less_than_boundary(self):
        seed = 1060419758
        roll = FG.exam_roll(seed)
        self.assertGreaterEqual(roll, 0)
        self.assertLess(roll, 1_000_000)
        exact_pct = roll / 10_000
        self.assertFalse(FG.exam_passes(seed, exact_pct))
        self.assertTrue(FG.exam_passes(seed, exact_pct + 0.0001))

    def test_level_up_respects_floor_and_caps_and_over_100_growth(self):
        # 极低成长率 + 保底 2 项 => 至少涨 2 项
        res = FG.level_up(12345, [5, 5, 5, 5, 5, 5, 5, 5, 5], min_stats=2)
        self.assertGreaterEqual(sum(1 for g in res.gains if g > 0), 2)

        # 封顶属性绝不上涨
        capped = [True, True, True, False, False, True, True, True, True]
        res_cap = FG.level_up(12345, [90] * 9, min_stats=2, capped=capped)
        for i, is_cap in enumerate(capped):
            if is_cap:
                self.assertEqual(res_cap.gains[i], 0)
        self.assertEqual(res_cap.gains[3], 1)
        self.assertEqual(res_cap.gains[4], 1)

        # 120% 成长率至少 +1，最高 +2
        res_hi = FG.level_up(999, [120, 0, 0, 0, 0, 0, 0, 0, 0], min_stats=0)
        self.assertIn(res_hi.gains[0], (1, 2))

    def test_exam_rate_formula_monotonicity_and_bounds(self):
        self.assertEqual(exam_rate(0, 0), 100)
        self.assertEqual(exam_rate(5, 0), 100)
        self.assertEqual(exam_rate(-6, 0), 0)
        self.assertEqual(exam_rate(0, 6), 0)
        # 技能差越少，成功率越高
        rates = [exam_rate(0, g) for g in range(7)]
        self.assertEqual(rates, sorted(rates, reverse=True))


class TestAffinityIntegrity(unittest.TestCase):
    def test_all_tables_have_no_filler_no_hated_and_consistent_scores(self):
        data = build_affinity_data()
        with open(ROOT / "meals" / "meal_config.json", encoding="utf-8") as f:
            cfg = json.load(f)
        excluded = set(cfg["maxed"]) | set(cfg["absent"])
        recruited_non_lord = set(cfg["recruited"]) - {cfg["current_lord"]}
        pairs_done = {tuple(x) for x in cfg["pairs_done"]}

        self.assertEqual(len(data["dishes"]), 12)
        for dish in data["dishes"]:
            self.assertTrue(dish["options"], f"{dish['dish']} 没有任何可用组合")
            if dish["perfect"]:
                self.assertTrue(all(t["perfect"] for t in dish["options"]))
            for t in dish["options"]:
                self.assertEqual(len(t["who"]), 3)
                self.assertEqual(len(set(t["who"])), 3)
                self.assertEqual(t["filler"], [])
                self.assertGreater(min(t["pref"]), 0)
                self.assertEqual(t["perfect"], is_perfect(t["pref"]))
                self.assertFalse(excluded & set(t["who"]))
                self.assertFalse(recruited_non_lord & set(t["who"]))
                for pair in t["pairs"]:
                    self.assertNotIn(tuple(pair), pairs_done)


class TestItemsIntegrity(unittest.TestCase):
    def test_barter_and_reverse_materials_index_are_consistent(self):
        data = build_items_data()
        # 优先城镇（帝都达格席翁）排在首位
        self.assertEqual(data["towns"][0]["cn"], "帝都达格席翁")
        self.assertEqual(
            data["summary"]["shopItemCount"],
            sum(len(t["items"]) for t in data["towns"]),
        )
        # 校验每条以物易物所需材料都能在 materials 反查表里精确找到
        mat_lookup = {m["material"]: m["usedIn"] for m in data["materials"]}
        for b in data["barter"]:
            self.assertTrue(b["materials"], f"{b['cn']} 缺少结构化材料解析")
            for m in b["materials"]:
                self.assertIn(m["material"], mat_lookup)
                entries = [u for u in mat_lookup[m["material"]] if u["cn"] == b["cn"] and u["qty"] == m["qty"]]
                self.assertTrue(entries, f"材料 {m['material']} 反查表缺少 {b['cn']}×{m['qty']}")

    def test_csv_export_matches_catalog(self):
        with open(ROOT / "config" / "items_config.json", encoding="utf-8") as f:
            cfg = json.load(f)
        cat = build_catalog(cfg, ROOT / cfg["weaponsTsv"])
        with tempfile.TemporaryDirectory() as td:
            csv_path = Path(td) / "shops.csv"
            export_csv(cat["csvRows"], csv_path)
            lines = csv_path.read_text(encoding="utf-8-sig").splitlines()
            self.assertEqual(len(lines), len(cat["csvRows"]) + 1)
            self.assertTrue(lines[0].startswith("城镇,英文名,类别"))


class TestRouteDataIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.route_data = build_route_data()

    def test_owned_classes_match_config_without_ghost_patches(self):
        by_name = {c["name"]: c for c in self.route_data["chars"]}
        for name in R.ORDER:
            self.assertEqual(by_name[name]["owned"], R.OWNED[name], f"{name} 网页 owned 与 config/route_config.json 不一致")
        # 2026-12-28 shot_1228 实机快照：艾丝梅拉尔达已考过天翼兵与骑甲鸵兵、尚未考重装步兵；伊欧已考过战车兵
        self.assertIn("天翼兵", by_name["艾丝梅拉尔达"]["owned"])
        self.assertIn("骑甲鸵兵", by_name["艾丝梅拉尔达"]["owned"])
        self.assertNotIn("重装步兵", by_name["艾丝梅拉尔达"]["owned"])
        self.assertIn("战车兵", by_name["伊欧"]["owned"])

    def test_rules_meta_reflects_live_config(self):
        rm = self.route_data["rulesMeta"]
        self.assertEqual(rm["shotKey"], R.SHOT_KEY)
        self.assertEqual(rm["renown"], R.RENOWN)
        self.assertIn("法毕欧", rm["tiers"]["P1"])
        self.assertNotIn("法毕欧", rm["tiers"]["P0"])
        self.assertTrue(rm["requireMidRule"])
        self.assertEqual(rm["balanceMinWeight"], 4)

    def test_step_routes_pass_matches_exact_exam_ok(self):
        by_name = {c["name"]: c for c in self.route_data["chars"]}
        for name in ("迪托利希", "乌尔坦德", "艾丝梅拉尔达"):
            p = R.make_planner(name, R.TARGET[name])
            plan_steps = [s for s in by_name[name]["steps"] if s["src"] == "plan"]
            lv = p.level
            for s in plan_steps:
                step_idx = int(s["key"]) - 1
                for e in s["routes"]["exams"]:
                    if e["pct"] is not None:
                        self.assertEqual(
                            e["pass"],
                            p.exam_ok(step_idx, e["cls"], lv),
                            f"{name} step {step_idx} {e['cls']} pass mismatch",
                        )
                if not s["exam"]:
                    lv += 1

    def test_comparison_fields_returns_level_diff_and_extra_seeds_with_groups(self):
        from compare import comparison_fields

        # 艾丝梅拉尔达主路线含考试/跳过（消耗乱数不升级），与同等乱数全天翼兵升级对照形成负 levelDiff
        p = R.make_planner("艾丝梅拉尔达", R.TARGET["艾丝梅拉尔达"])
        pl = p.rule_plan()
        acts_a = list(pl.raw_actions)
        acts_b = [("升级", "天翼兵")] * len(acts_a)
        self.assertEqual(len(acts_a), len(acts_b))

        cf = comparison_fields(p, acts_a, acts_b, "现路线", "全天翼兵升级")
        self.assertIn("levelDiff", cf)
        self.assertIn("extraSeeds", cf)
        self.assertIsInstance(cf["levelDiff"], int)
        self.assertNotEqual(cf["levelDiff"], 0)
        self.assertTrue(cf["extraSeeds"])
        for es in cf["extraSeeds"]:
            for k in ("step", "roll", "nonLevelLv", "nonLevelAction", "levelClass", "levelStats", "levelPts", "levelW", "bestOwned", "bestAll", "groups", "promoFloorVsLevel"):
                self.assertIn(k, es, f"extraSeeds 缺少字段 {k}")
            self.assertTrue(es["groups"], "extraSeeds 缺少完整职业可能排列 groups")

    def test_promo_floor_vs_level_detects_higher_floor_and_guides_planner(self):
        from modules.route.two_stage_planner import _promo_floor_higher_steps

        # 1) 杨界 shot_1228 第 1 步（0-based step=0, Lv27 牧师 魔+技 2 点 / 10 分）：当前裸属性已全面超标全部初级/中级保底线
        p = R.make_planner("杨界", R.TARGET["杨界"])
        pl = p.rule_plan()
        opps = p.promo_floor_opportunities(pl.raw_actions)
        self.assertTrue(opps, "杨界应存在可用未来步用于保底对照校验")
        gold_seed = opps[0]
        gold_step0 = gold_seed["step"] - 1
        self.assertEqual(gold_seed["levelPts"], 2)
        self.assertEqual(gold_seed["levelW"], 10)
        self.assertEqual(gold_seed["candidates"], [])
        self.assertFalse(gold_seed["hasHigher"])

        # 2) 构造低裸防场景（裸防 2 vs 重装步兵下限 10 → 保底防+8 = 24分 > 该步升级 14分）
        low_raw = list(p.raw_stats)
        low_raw[5] = 2  # 防=2
        res_low = p.promo_floor_vs_level(gold_step0, p.level, low_raw, ["诅咒师", "平民", "牧师"], candidates=["重装步兵"])
        self.assertTrue(res_low["hasHigher"])
        self.assertEqual(len(res_low["candidates"]), 1)
        cand = res_low["candidates"][0]
        self.assertEqual(cand["cls"], "重装步兵")
        self.assertEqual(cand["floorPts"], 8)
        self.assertEqual(cand["floorW"], 8 * p.weights[5])
        self.assertEqual(cand["diffW"], cand["floorW"] - res_low["levelW"])
        self.assertTrue(cand["higherThanLevel"])

        # 3) 验证 two_stage_planner 的 _promo_floor_higher_steps 会命中该高保底步（构造尚未拥有重装步兵的测试态）
        p_sim = R.make_planner("杨界", R.TARGET["杨界"])
        p_sim.owned = tuple(c for c in p_sim.owned if c != "重装步兵")
        p_sim.raw_stats = list(low_raw)
        hits = _promo_floor_higher_steps(p_sim, "重装步兵", 10, set())
        self.assertIn(gold_step0, hits)

    def test_walk_step1_aligns_with_snapshot_level(self):
        """回归守卫：防止历史隐藏步错位导致前端 walk() 把未来 step 1 误标为已完成。"""
        import json
        import subprocess

        js = (
            'const RL = require("./web/js/core/route_logic.js");'
            'const D = JSON.parse(require("fs").readFileSync("out/data/route.json", "utf8"));'
            'const bad = [];'
            'for (const c of D.chars) {'
            '  const w = RL.walk(c, {}, {}, D.stats);'
            '  const s1 = w.rows.find(r => r.s.key === "1");'
            '  if (!s1 || s1.done || s1.frm !== c.level) bad.push({name: c.name, level: c.level, s1: s1 && {frm: s1.frm, done: s1.done}});'
            '}'
            'console.log(JSON.stringify(bad));'
        )
        out = subprocess.check_output(["node", "-e", js], cwd=str(ROOT), text=True)
        bad = json.loads(out)
        self.assertEqual(bad, [], f"前端 walk() 未来第 1 步与当前快照等级错位: {bad}")

    def test_choices_and_detail_precision_zero_stale_entries(self):
        """choices.json 与 detail.json 必须全数据驱动：上级手形 3000G、零已拥有/零收益 grind、零空标题与 11-05 过时文案。"""
        choices_path = ROOT / "levelup" / "rng" / "choices.json"
        detail_path = ROOT / "levelup" / "rng" / "detail.json"
        cfg_path = ROOT / "config" / "route_config.json"
        choices = json.loads(choices_path.read_text(encoding="utf-8"))
        detail = json.loads(detail_path.read_text(encoding="utf-8"))
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        owned_map = cfg.get("owned", {})

        # 1) 迪托利希侍道为上级职业，手形价格必须是 3000G（绝不能因「高级/上级」笔误回退成 500G）
        di_cur = next(o for o in choices["迪托利希"]["opts"] if o.get("cur"))
        self.assertIn("侍道", di_cur["title"])
        self.assertEqual(di_cur["money"], 3000, f"迪托利希侍道手形应为 3000G: {di_cur}")
        self.assertIn("3000G", di_cur["cost"])

        # 2) 全员 choices.json 无空标题、无已拥有职业 grind、无 gain<=0 的无意义 grind、无 11-05 过时硬编码
        for name, entry in choices.items():
            owned_set = set(owned_map.get(name, []))
            for opt in entry.get("opts", []):
                title = opt.get("title", "")
                self.assertNotIn("（考试 0 次：）", title, f"{name} 出现空考试标题: {opt}")
                self.assertNotIn("箭 D→C", opt.get("cost", ""), f"{name} 残留过时技能文案: {opt}")
                self.assertNotIn("11-05", json.dumps(opt, ensure_ascii=False))
                if opt.get("kind") == "grind":
                    self.assertGreater(opt.get("gain", 0), 0, f"{name} 出现无增益 grind 卡片: {opt}")
                    for cls in owned_set:
                        self.assertNotIn(f"解锁{cls}", title, f"{name} 误推已拥有职业 grind: {opt}")

        # 3) detail.json 无过时 EXAM_PRED 预测文案
        detail_str = json.dumps(detail, ensure_ascii=False)
        self.assertNotIn("预测接近 100%（重装术够就 100%）", detail_str)
        self.assertNotIn("白魔差一段", detail_str)

    def test_route_json_reachability_order_and_train_ranks(self):
        """route.json 每个规划步的 routes.exams 必须携带 trainRanks，且同阶级同可过下 0 训职业排在高训练职业前。"""
        route = json.loads((ROOT / "out" / "data" / "route.json").read_text(encoding="utf-8"))
        for c in route.get("chars", []):
            for st in c.get("steps", []):
                if st.get("src") != "plan":
                    continue
                exams = (st.get("routes") or {}).get("exams") or []
                for ex in exams:
                    self.assertIn("trainRanks", ex, f"{c['name']} step {st['key']} {ex['cls']} 缺 trainRanks")
                    self.assertIsInstance(ex["trainRanks"], int)
                    self.assertGreaterEqual(ex["trainRanks"], 0)
                # 同一 (pass, tier, curPass) 桶内，trainRanks 必须单调非降
                roll = (st.get("routes") or {}).get("roll")
                buckets = {}
                for ex in exams:
                    cur_pass = ex.get("curPct") is not None and roll is not None and ex["curPct"] > roll
                    bkey = (ex.get("pass"), ex.get("tier"), cur_pass)
                    buckets.setdefault(bkey, []).append(ex["trainRanks"])
                for bkey, rks in buckets.items():
                    self.assertEqual(rks, sorted(rks), f"{c['name']} step {st['key']} 桶 {bkey} trainRanks 未升序: {rks}")

    def test_css_badge_layout_and_optional_switch_copy_invariants(self):
        """TDD 守卫：禁止未限定标签的 .opt grid/flex 规则污染徽章；.sev/.cat-pill 必须单行不竖排；#next 同成长换职统一用两字「可换」。"""
        css = (ROOT / "web" / "styles.css").read_text(encoding="utf-8")
        route_views = (ROOT / "web" / "js" / "views" / "route_views.js").read_text(encoding="utf-8")

        # 1) 严禁未限定标签的裸 .opt { ... display: grid/flex ... } 污染 .sev.opt / .tag.opt / .cat-pill.opt
        unscoped_opt = re.findall(r"(?m)^\s*\.opt\s*\{[^}]*display\s*:\s*(?:grid|flex)", css)
        self.assertEqual(
            unscoped_opt,
            [],
            f"发现未限定 label.opt 的裸 .opt 网格/弹性规则，会劫持 .sev.opt / .tag.opt 导致竖排换行: {unscoped_opt}",
        )

        # 2) .sev 与 .cat-pill 基础规则必须明确 inline-block + nowrap，杜绝在窄列内被挤压成竖排
        sev_match = re.search(r"(?m)^\s*\.sev\s*\{([^}]*)\}", css)
        self.assertIsNotNone(sev_match, "web/styles.css 缺少 .sev 基础规则")
        sev_body = sev_match.group(1)
        self.assertIn("white-space: nowrap", sev_body, ".sev 必须声明 white-space: nowrap 防止竖排")
        self.assertIn("display: inline-block", sev_body, ".sev 必须声明 display: inline-block")

        cat_match = re.search(r"(?m)^\s*\.cat-pill\s*\{([^}]*)\}", css)
        self.assertIsNotNone(cat_match, "web/styles.css 缺少 .cat-pill 基础规则")
        self.assertIn("white-space: nowrap", cat_match.group(1), ".cat-pill 必须声明 white-space: nowrap 防止短标签竖排")

        # 3) #next / #plan 的同成长可选换职徽章统一改为两字「可换」，严禁残留四字「可选换职」徽章
        self.assertNotIn("可选换职", route_views, "route_views.js 不应再残留四字「可选换职」，应统一为两字「可换」")
        self.assertIn('<span class="sev opt">可换</span>', route_views, "route_views.js 应使用两字「可换」徽章")

        # 4) #plan「取舍」严禁把非支配低权互换隐藏为「无（其余仅低权折损项）」，所有非支配互换必须显性展示
        self.assertNotIn("无（其余仅低权折损项）", route_views, "有真实属性互换时必须显性展示，禁止写成「无（其余仅低权折损项）」")
        self.assertNotIn('data-no-tradeoff="no-better"', route_views, "route_views.js 不应再存在 data-no-tradeoff=no-better 分支")



if __name__ == "__main__":
    unittest.main()
