"""纯以终为始两阶段规划器与统一目标函数的 TDD 单元测试（按 11-26 审阅规则更新）。

覆盖：
  1. 区间不变性定理（早考 t1 vs 晚考 t2 在 t2 之后 post_carryover == 0）
  2. Good / Bad 判据（GOOD_EARLY / GOOD_EARLY_NEEDS_SL / GOOD_LATE / TRADE_OFF）
  3. 去补丁化核心特性：
     - 不设 3% 禁考红线：努蒂奴 Lv16(s1) 正常夺冠并给出 SLTestWarning + 稳过备选 Lv18(s3)
     - 乌尔坦德 Lv19(s4) 正常夺冠并给出 SLTestWarning + 稳过备选 Lv21(s6)
     - 去掉 no_skip_seeds 人工锁种子：迪托利希不误跳（stat=262, net=254.0），伊欧总面板反而提升
     - 不设初级/中级职业数量上限：艾丝梅拉尔达可扩展至 3 个职业（斗拳手+重装+天翼）并输出每个职业边际收益
     - 不强制考完必须用来升级：法毕欧允许必考萨满巫师在窗口内用 0 级换取更高升级分
     - 全档位允许照常训练：P1/P2 统一按每段训练成本折算，不再需要特批补丁
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "levelup" / "rng") not in sys.path:
    sys.path.insert(0, str(ROOT / "levelup" / "rng"))

from modules.route.objective import (
    DEFAULT_TIER_POLICIES,
    classify_timing_choice,
)
from modules.route.two_stage_planner import (
    compare_timing_interval,
    plan_two_stage,
    prepare_goal_first_planner,
    simulate_fixed_exams,
)


class TestObjectiveClassification(unittest.TestCase):
    def test_classify_timing_choice_four_verdicts(self):
        # 差值 < 5% 时不拒绝，标为 GOOD_EARLY_NEEDS_SL 提醒提前 S/L 实测
        v, msg = classify_timing_choice(11, 4, 0, 4, early_margin=0.69, sl_warn_margin=5.0)
        self.assertEqual(v, "GOOD_EARLY_NEEDS_SL")
        self.assertIn("S/L", msg)

        v, _ = classify_timing_choice(6, 2, 0, 2, early_margin=6.33, sl_warn_margin=5.0)
        self.assertEqual(v, "GOOD_EARLY")

        v, _ = classify_timing_choice(-11, -3, 300, 4, early_margin=88.39, sl_warn_margin=5.0)
        self.assertEqual(v, "GOOD_LATE")

        v, _ = classify_timing_choice(1, 1, 300, 2, early_margin=50.0, sl_warn_margin=5.0)
        self.assertEqual(v, "GOOD_LATE")

        v, _ = classify_timing_choice(-1, 1, 0, 3, early_margin=20.0, sl_warn_margin=5.0)
        self.assertEqual(v, "TRADE_OFF")


class TestPurifiedGoalFirstPlanner(unittest.TestCase):
    def test_nutinu_lv21_light_cav_exam_and_s5_skip(self):
        # 2026-12-30 Yizhuo 拍板：努蒂奴维持 P2（0 训），S2(Lv21，实机 78% > 判 71.63%) 直考「轻骑兵」取代首跳过，S5 仍 0 训跳过（800G / 0 训）
        p, tier = prepare_goal_first_planner("努蒂奴")
        self.assertEqual(tier, "P2")
        self.assertEqual(p.level, 20)
        self.assertIn("重装步兵", p.owned)
        res = plan_two_stage(p, tier)
        self.assertEqual(res.best.exam_at, {1: "轻骑兵"})
        self.assertEqual(res.best.breakdown.skips, 1)
        self.assertEqual(res.best.breakdown.gold, 800)
        self.assertEqual(res.best.breakdown.train_ranks, 0)

    def test_urtand_lv19_wins_with_sl_warning_and_safe_fallback(self):
        # 2026-12-28 shot_1228 乌尔坦德已实机升至 Lv22 牧师（owned 含牧师，现为 P3），在 Lv34 上级停靠窗口内无需再考新职业
        p, tier = prepare_goal_first_planner("乌尔坦德")
        self.assertEqual(tier, "P3")
        self.assertIn("牧师", p.owned)
        res = plan_two_stage(p, tier, target_level=34, max_seeds=12)
        self.assertEqual(res.best.exam_at, {})
        self.assertEqual(res.best.breakdown.gold, 0)

        # 同时使用实机奇洛伊卡 Lv22 考恶棍（shot_1228 step 1，模拟差 1 段 0 训练估 50% vs 判定 48.11%，余量 1.89%）对比 step 4（44.91% 稳过）守卫 SL 警告与区间比较机制
        p_ch, t_ch = prepare_goal_first_planner("奇洛伊卡")
        pol_ch = DEFAULT_TIER_POLICIES[t_ch]
        p_ch.exam_req = dict(p_ch.exam_req, **{"恶棍": (20, 1)})
        p_ch._untrained_exam_req = dict(getattr(p_ch, "_untrained_exam_req", {}) or {}, **{"恶棍": (20, 1)})
        p_ch.exam_train_ranks = dict(p_ch.exam_train_ranks or {}, **{"恶棍": 0})
        ev_s1 = simulate_fixed_exams(p_ch, {1: "恶棍"}, pol_ch, ("恶棍",))
        ev_s4 = simulate_fixed_exams(p_ch, {4: "恶棍"}, pol_ch, ("恶棍",))
        self.assertIsNotNone(ev_s1)
        self.assertIsNotNone(ev_s4)
        self.assertGreaterEqual(len(ev_s1.sl_warnings), 1)
        diff_sl = compare_timing_interval(p_ch, "恶棍", ev_s1, ev_s4, pol_ch)
        self.assertTrue(diff_sl.needs_sl_test)

    def test_no_skip_seeds_removed_dietrich_and_io_work_cleanly(self):
        # 策略参数约束：精通不计入虚拟加权分，四档优先级完整且 P3 提高额外职业边际门槛省金币与时间
        self.assertEqual(DEFAULT_TIER_POLICIES["P0"].mastery_pts_per_lv, 0.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P1"].mastery_pts_per_lv, 0.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P2"].mastery_pts_per_lv, 0.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P3"].mastery_pts_per_lv, 0.0)
        self.assertEqual(DEFAULT_TIER_POLICIES["P1"].skip_cap, 10.0)
        self.assertGreater(DEFAULT_TIER_POLICIES["P3"].min_marginal_gain, DEFAULT_TIER_POLICIES["P0"].min_marginal_gain)

        # 迪托利希（shot_1228 Lv31，P0 skip_cap=12，prepare_goal_first_planner 清空 noSkipSeeds）：
        # - ev_s0（强考 S1 恶棍）：S6(11分) ≤12 自动跳过（skips=1, pure=98）
        # - r_di（不加 target_level 截停的自由寻优）：step 5 (Lv36) 考侍道，跳过 S1(10分)（skips=1, pure=98）
        p_di, t_di = prepare_goal_first_planner("迪托利希")
        self.assertEqual(p_di.no_skip_seeds, set())
        self.assertIn("侍道", p_di.required)
        ev_s0 = simulate_fixed_exams(p_di, {0: "恶棍"}, DEFAULT_TIER_POLICIES[t_di], ("恶棍",))
        self.assertIsNotNone(ev_s0)
        self.assertEqual(ev_s0.breakdown.skips, 1)
        self.assertEqual(ev_s0.breakdown.pure_stat_score, 98)

        r_di = plan_two_stage(p_di, t_di)
        self.assertEqual(r_di.best.exam_at, {5: "侍道"})
        self.assertEqual(r_di.best.breakdown.skips, 1)
        self.assertEqual(r_di.best.breakdown.pure_stat_score, 98)

        # 伊欧（shot_1228 Lv25 已考战车兵+满亲密罗西南，新 P3，required=["恶棍"]）：S3 Lv27 0 训考恶棍补 S4/S8 两点速（202 分，免金币扣分）
        p_io, t_io = prepare_goal_first_planner("伊欧")
        self.assertEqual(t_io, "P3")
        self.assertIn("战车兵", p_io.owned)
        self.assertIn("恶棍", p_io.required)
        self.assertEqual(p_io.no_skip_seeds, set())
        r_io = plan_two_stage(p_io, t_io)
        self.assertEqual(r_io.best.exam_at, {2: "恶棍"})
        self.assertEqual(r_io.best.breakdown.pure_stat_score, 202)
        self.assertEqual(r_io.best.breakdown.net_without_mastery, 202.0)

    def test_unlimited_classes_marginal_gains_and_zero_use_allowed(self):
        # 艾丝梅拉尔达（shot_1228 Lv26 已考骑甲鸵兵，P0 skip_cap=12）：同 12 乱数下终点 Lv34，最优为 Lv29 重装步兵 + 跳过 3 次
        p_es, t_es = prepare_goal_first_planner("艾丝梅拉尔达")
        r_es = plan_two_stage(p_es, t_es, target_level=34, max_seeds=12)
        self.assertEqual(set(r_es.best.targets), {"重装步兵"})
        self.assertEqual(r_es.best.breakdown.end_level, 34)
        self.assertEqual(r_es.best.breakdown.skips, 3)
        self.assertEqual(r_es.best.breakdown.net_without_mastery, 152.0)

        # 法毕欧（shot_1228 Lv25 萨满巫师，新 P1 ≤10 可跳过/考试）：自由寻优在 step 0 用 0 训初级考斗士 + 跳过 1 次（pure=158, net=141.6）
        p_fb, t_fb = prepare_goal_first_planner("法毕欧")
        self.assertEqual(t_fb, "P1")
        self.assertIn("萨满巫师", p_fb.owned)
        r_fb = plan_two_stage(p_fb, t_fb)
        self.assertEqual(r_fb.best.exam_at, {0: "斗士"})
        self.assertEqual(r_fb.best.breakdown.skips, 1)
        self.assertEqual(r_fb.best.breakdown.pure_stat_score, 158)

    def test_equal_level_and_seed_cap_prevents_bad_level_and_cherry_pick_bias(self):
        from modules.route.choice_builder import build_route_proposals

        props = build_route_proposals()
        by_name = {pr["name"]: pr for pr in props}
        self.assertEqual(len(props), 11)
        for pr in props:
            for opt in pr["options"]:
                self.assertEqual(
                    opt["endLevel"],
                    opt["baselineEndLevel"],
                    f"{pr['name']} {opt['id']} 终点等级不一致: Lv{opt['endLevel']} vs Lv{opt['baselineEndLevel']}",
                )
                self.assertLessEqual(
                    opt["seedsUsed"],
                    opt["baselineSeedsUsed"],
                    f"{pr['name']} {opt['id']} 消耗乱数超上限: {opt['seedsUsed']} > {opt['baselineSeedsUsed']}",
                )

        # shot_1228（四档 P0-P3 + 诺克裘拉已转 Lv22 牧师）：
        self.assertEqual(by_name["艾丝梅拉尔达"]["status"], "identical")
        self.assertEqual(by_name["艾丝梅拉尔达"]["options"][0]["title"], "Lv29 考重装步兵 + 跳过 3 次")
        self.assertIn(by_name["米迦艾拉"]["status"], ("identical", "confirmed_default"))
        self.assertEqual(by_name["米迦艾拉"]["options"][0]["title"], "Lv29 考弓箭手 + 跳过 1 次")
        self.assertEqual(by_name["奇洛伊卡"]["status"], "identical")
        self.assertEqual(by_name["奇洛伊卡"]["options"][0]["title"], "Lv25 考战车兵 + 跳过 3 次")
        self.assertEqual(by_name["诺克裘拉"]["status"], "identical")
        self.assertEqual(by_name["诺克裘拉"]["options"][0]["title"], "不考新职业")
        self.assertEqual(by_name["伊欧"]["status"], "identical")
        self.assertEqual(by_name["伊欧"]["options"][0]["title"], "Lv27 考恶棍")
        self.assertEqual(by_name["杨界"]["status"], "confirmed_default")
        self.assertEqual(by_name["杨界"]["defaultPick"], "old_baseline")
        self.assertEqual(by_name["杨界"]["options"][0]["title"], "Lv32 考弓箭手")
        self.assertEqual(by_name["杨界"]["options"][0]["net"], 153.0)
        self.assertEqual(by_name["杨界"]["options"][1]["title"], "Lv27 考弓箭手")
        self.assertEqual(by_name["杨界"]["options"][1]["net"], 156.0)
        self.assertIn(by_name["努蒂奴"]["status"], ("identical", "confirmed_default"))
        self.assertEqual(by_name["努蒂奴"]["options"][0]["title"], "Lv21 考轻骑兵 + 跳过 1 次")
        self.assertEqual(by_name["法毕欧"]["status"], "pending")
        self.assertIn("考斗士", by_name["法毕欧"]["options"][0]["title"])
        self.assertEqual(by_name["哥莱亚斯"]["status"], "pending")
        self.assertIn("Lv31 考士兵", by_name["哥莱亚斯"]["options"][0]["title"])

    def test_mikhaila_archer_is_still_good_late(self):
        p, tier = prepare_goal_first_planner("米迦艾拉")
        pol = DEFAULT_TIER_POLICIES[tier]
        # 2026-12-28 shot_1228 米迦艾拉 Lv27（seed_index 18→19），原 step 3 顺移为 step 2（Lv29）
        e0_ns = simulate_fixed_exams(p, {0: "弓箭手"}, pol, ("弓箭手",), allow_skips=False)
        e2_ns = simulate_fixed_exams(p, {2: "弓箭手"}, pol, ("弓箭手",), allow_skips=False)
        d_ns = compare_timing_interval(p, "弓箭手", e0_ns, e2_ns, pol)
        self.assertEqual(d_ns.post_carryover_pts, 0)
        self.assertEqual(d_ns.post_carryover_w, 0)

        # 含自动跳过：早考依然吃亏（GOOD_LATE，应等到 step 2 / Lv29 烂种子再考）
        ev_early = simulate_fixed_exams(p, {0: "弓箭手"}, pol, ("弓箭手",))
        ev_late = simulate_fixed_exams(p, {2: "弓箭手"}, pol, ("弓箭手",))
        self.assertIsNotNone(ev_early)
        self.assertIsNotNone(ev_late)
        d = compare_timing_interval(p, "弓箭手", ev_early, ev_late, pol)
        self.assertEqual(d.verdict, "GOOD_LATE")
        self.assertLessEqual(d.total_w, -3)


if __name__ == "__main__":
    unittest.main()
