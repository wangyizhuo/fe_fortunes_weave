"""4 档路线优先级（P0 / P1 / P2 / P3，由路线定位与长线乱数预期共同决定）与 P1 ≤10 跳过/考试规则 TDD 单元测试。"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "levelup" / "rng") not in sys.path:
    sys.path.insert(0, str(ROOT / "levelup" / "rng"))


class TestFourTierPrioritySystem(unittest.TestCase):
    def test_route_config_defines_exact_four_tiers_and_skip_ladder(self):
        from modules.route.config_loader import load_route_config

        cfg = load_route_config()
        self.assertEqual(cfg.p0, {"迪托利希", "艾丝梅拉尔达", "米迦艾拉"})
        self.assertEqual(cfg.p1, {"法毕欧", "哥莱亚斯", "奇洛伊卡"})
        self.assertEqual(cfg.p2, {"诺克裘拉", "努蒂奴", "杨界"})
        self.assertEqual(cfg.p3, {"乌尔坦德", "伊欧"})
        # 全 11 人不重不漏
        all_t = cfg.p0 | cfg.p1 | cfg.p2 | cfg.p3
        self.assertEqual(all_t, set(cfg.order))
        self.assertEqual(len(cfg.p0) + len(cfg.p1) + len(cfg.p2) + len(cfg.p3), len(cfg.order))

        # 跳过阈值单调递减：P0(12) > P1(10, or=True) > P2(8) > P3(6)
        self.assertEqual(cfg.skip_rule["P0"]["cap"], 12)
        self.assertTrue(cfg.skip_rule["P0"]["or"])
        self.assertEqual(cfg.skip_rule["P1"]["cap"], 10)
        self.assertTrue(cfg.skip_rule["P1"]["or"])
        self.assertEqual(cfg.skip_rule["P2"]["cap"], 8)
        self.assertFalse(cfg.skip_rule["P2"]["or"])
        self.assertEqual(cfg.skip_rule["P3"]["cap"], 6)
        self.assertFalse(cfg.skip_rule["P3"]["or"])

        # P3 铁律仅作用于 P3（伊欧、乌尔坦德），绝不误锁 P2（诺克裘拉/努蒂奴/杨界）
        self.assertEqual(set(cfg.p3_allowed_adv.keys()), {"乌尔坦德", "伊欧"})

    def test_character_tiers_json_and_sort_order_sync_with_route_config(self):
        from modules.character_tiers import PRIORITY_ORDER, char_sort_key, load_character_tiers
        from modules.route.config_loader import load_route_config

        self.assertEqual(PRIORITY_ORDER, {"P0": 0, "P1": 1, "P2": 2, "P3": 3})
        cfg = load_route_config()
        td = load_character_tiers()
        chars = td["characters"]
        expected = {
            **{n: "P0" for n in cfg.p0},
            **{n: "P1" for n in cfg.p1},
            **{n: "P2" for n in cfg.p2},
            **{n: "P3" for n in cfg.p3},
        }
        for nm, exp_p in expected.items():
            self.assertEqual(
                chars[nm].get("dietrichPriority"),
                exp_p,
                f"character_tiers.json[{nm}].dietrichPriority 必须与 route_config.json 一致为 {exp_p}",
            )
        # 排序键单调：P0 < P1 < P2 < P3
        self.assertLess(char_sort_key("米迦艾拉", "P0", "A"), char_sort_key("法毕欧", "P1", "S"))
        self.assertLess(char_sort_key("奇洛伊卡", "P1", "A"), char_sort_key("诺克裘拉", "P2", "A"))
        self.assertLess(char_sort_key("杨界", "P2", "C"), char_sort_key("伊欧", "P3", "B"))
        # priorityLinkNote 明确说明 4 档由路线与长线预期共同决定
        note = td.get("priorityLinkNote") or ""
        for kw in ("P0", "P1", "P2", "P3", "长线"):
            self.assertIn(kw, note)

    def test_run_plans_and_objective_four_tier_policies_and_p1_skip_10(self):
        import run_plans as R
        from modules.route.objective import DEFAULT_TIER_POLICIES

        self.assertEqual(set(DEFAULT_TIER_POLICIES.keys()), {"P0", "P1", "P2", "P3"})
        self.assertEqual(DEFAULT_TIER_POLICIES["P1"].skip_cap, 10.0)
        self.assertTrue(DEFAULT_TIER_POLICIES["P1"].skip_or)
        self.assertEqual(DEFAULT_TIER_POLICIES["P2"].skip_cap, 8.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P3"].skip_cap, 6.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P3"].min_marginal_gain, 6.0)

        for nm, exp in (
            ("迪托利希", "P0"),
            ("法毕欧", "P1"),
            ("哥莱亚斯", "P1"),
            ("奇洛伊卡", "P1"),
            ("诺克裘拉", "P2"),
            ("努蒂奴", "P2"),
            ("杨界", "P2"),
            ("乌尔坦德", "P3"),
            ("伊欧", "P3"),
        ):
            self.assertEqual(R.tier_of(nm), exp)

        # P3 权重5 规则与高级仅限本命仅施加于 P3
        p_io = R.make_planner("伊欧")
        self.assertIsNotNone(p_io.p2_weight5_rule)
        self.assertIsNotNone(p_io.p2_allowed_adv)
        p_noc = R.make_planner("诺克裘拉")
        self.assertIsNone(p_noc.p2_weight5_rule)
        self.assertIsNone(p_noc.p2_allowed_adv)

        # 新 P1（法毕欧）≤10 分种子触发跳过/考试
        p_fab = R.make_planner("法毕欧", min(R.HORIZON_MAX_LEVEL, max(R.HORIZON_MIN_LEVEL, R.current_state("法毕欧")[1] + R.HORIZON_MIN_STEPS)))
        self.assertEqual(p_fab.skip_rule["cap"], 10)
        self.assertTrue(p_fab.skip_rule["or"])
        pl_fab = p_fab.best_plan(R.MAX_EXAMS)
        non_up = [r for r in pl_fab.rows if r.action != "升级"]
        self.assertGreaterEqual(len(non_up), 2, "P1 法毕欧在 ≤10 分线应跳过/考掉低分无魔种子")
        # P1 奇洛伊卡 S13/S14 两个 9 分无力种子应触发跳过
        p_ki = R.make_planner("奇洛伊卡", min(R.HORIZON_MAX_LEVEL, max(R.HORIZON_MIN_LEVEL, R.current_state("奇洛伊卡")[1] + R.HORIZON_MIN_STEPS)))
        pl_ki = p_ki.best_plan(R.MAX_EXAMS)
        skips_ki = [r for r in pl_ki.rows if r.action != "升级" and r.cls == "跳过"]
        self.assertGreaterEqual(len(skips_ki), 3, "P1 奇洛伊卡的 9 分低分种子应触发跳过")


if __name__ == "__main__":
    unittest.main()
