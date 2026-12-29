"""逐级动态力量权重方程（compute_dynamic_str_weight）与规划器联动单元测试。

覆盖：
  1. 余数边界：cur_str % 10 in {0..6} 永不触发；{7, 8, 9} 跨各十位段（7~9 / 17~19 / 27~29 / 37~39）精准判定。
  2. 未来 5 级正常升级窗口边界：
     - 未来 5 级正常升级力量增量使 cur_str + sum(gains[:5]) >= next_10 时不触发（保持原权重）；
     - 未来 5 级正常升级力量增量使 cur_str + sum(gains[:5]) < next_10 时触发（权重恒为 5，locked=True）；
     - 超过第 5 级（如第 6 级才涨力）不计入 5 级窗口，仍触发权重=5。
  3. 均衡权重锁定（_balanced_weights）：
     - 基础力权重 < 4 的角色（如法毕欧 1、杨界 3）触发时力权重升为 5.0，且不反向拖累其原本高魔力/高速度的均衡权重；
     - 基础力权重为 4 或 5 的角色（如奇洛伊卡 4、迪托利希 5）当力量领先速度/技巧超过 balance_gap 时，
       未触发规则时力权重会被下调至 [4.0, 5.0)，触发规则（lock_str_5=True）时力权重严格锁定为 5.0。
  4. 逐级动态切换与规划行为：
     - 构造确定性 MockGrowthData 验证：力=18（余 8，5 级难达 20）时规划器因力权重 1→5 自动切去涨力的职业、且保护涨力级不被误跳过；
       一旦力量升至 20（余 0）或未来 5 级内可正常达 20，力权重立即回落至原值 1；
     - DP 规划（dp_plan）、规则规划（rule_plan）与两阶段规划（two_stage_planner.simulate_fixed_exams）三者口径 100% 一致；
     - 实机 11 人快照（杨界 Lv25→45 的 3→5→3 动态曲线、法毕欧 Lv23、奇洛伊卡 Lv21~22）行为验证。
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

import planner as P  # noqa: E402
import run_plans as R  # noqa: E402
from modules.route.objective import DEFAULT_TIER_POLICIES  # noqa: E402
from modules.route.two_stage_planner import (  # noqa: E402
    prepare_goal_first_planner,
    simulate_fixed_exams,
)


class _DeterministicGrowthData:
    """可控确定性成长表：用 0% / 100% 成长率精准控制每职业每级的力量与其他属性加点。"""

    def __init__(self, table: dict[str, tuple[int, ...]]):
        self._table = table

    def growth(self, character: str, cls: str, level: int = 1):
        return self._table[cls]


class TestDynamicStrWeightEquation(unittest.TestCase):
    def test_remainders_0_to_6_never_trigger_across_decades(self):
        for decade in (0, 10, 20, 30):
            for rem in range(0, 7):
                cur_str = decade + rem
                info = P.compute_dynamic_str_weight(2, cur_str, (0, 0, 0, 0, 0))
                self.assertFalse(info["active"], f"cur_str={cur_str} 不应触发")
                self.assertFalse(info["locked"])
                self.assertEqual(info["weight"], 2)
                self.assertEqual(info["remainder"], rem)
                self.assertEqual(info["note"], "")

    def test_remainders_7_8_9_trigger_iff_5_level_gain_misses_next_multiple_of_10(self):
        cases = [
            # (base_w, cur_str, gains_5, expect_active, expect_weight, expect_next10, expect_proj)
            (1, 7, (1, 1, 0, 0, 0), True, 5, 10, 9),      # 7 + 2 = 9 < 10 -> 触发 1->5
            (1, 7, (1, 1, 1, 0, 0), False, 1, 10, 10),    # 7 + 3 = 10 >= 10 -> 不触发
            (3, 18, (0, 0, 0, 0, 1), True, 5, 20, 19),    # 18 + 1 = 19 < 20 -> 触发 3->5
            (3, 18, (1, 0, 0, 1, 0), False, 3, 20, 20),   # 18 + 2 = 20 >= 20 -> 不触发
            (4, 19, (0, 0, 0, 0, 0), True, 5, 20, 19),    # 19 + 0 = 19 < 20 -> 触发 4->5
            (4, 19, (0, 0, 0, 0, 1), False, 4, 20, 20),   # 第 5 级涨 +1 力达 20 -> 不触发
            (4, 19, (0, 0, 0, 0, 0, 1), True, 5, 20, 19), # 第 6 级才涨力（超出 5 级窗口）-> 触发 4->5
            (5, 27, (1, 0, 1, 0, 0), True, 5, 30, 29),    # 基础已是 5，27+2=29<30 -> active & locked=True
            (5, 28, (1, 1, 1, 0, 0), False, 5, 30, 31),   # 28 + 3 = 31 >= 30 -> 不触发
        ]
        for base_w, cur_str, gains, exp_act, exp_w, exp_thr, exp_proj in cases:
            with self.subTest(cur_str=cur_str, gains=gains):
                info = P.compute_dynamic_str_weight(base_w, cur_str, gains)
                self.assertEqual(info["active"], exp_act)
                self.assertEqual(info["locked"], exp_act)
                self.assertEqual(info["weight"], exp_w)
                self.assertEqual(info["nextThreshold"], exp_thr)
                self.assertEqual(info["projectedStr"], exp_proj)
                if exp_act:
                    self.assertIn("动态力权重", info["note"])
                else:
                    self.assertEqual(info["note"], "")

    def test_disabled_or_none_cur_str_returns_base_weight(self):
        self.assertEqual(P.compute_dynamic_str_weight(3, None, (0, 0, 0, 0, 0))["weight"], 3)
        off_rule = {"enabled": False, "modBase": 10, "remainders": [7, 8, 9], "lookaheadLevels": 5, "forcedWeight": 5}
        info = P.compute_dynamic_str_weight(2, 19, (0, 0, 0, 0, 0), rule=off_rule)
        self.assertFalse(info["active"])
        self.assertEqual(info["weight"], 2)

    def test_balanced_weights_locks_str_at_5_and_does_not_penalize_mage_core_stats(self):
        gd = _DeterministicGrowthData({"平民": (100, 0, 0, 100, 0, 0, 0, 0, 0)})
        # 1) 物理角色（基础力权重=5，速=5，技=5），当前力 29 比速 21 / 技 21 高 8 点
        p_phys = P.Planner(
            gd, "测试物理", 12345, 30, 35,
            owned=["平民"], exam_options=[], weights=[2, 5, 1, 5, 5, 3, 2, 2, 1],
            stats=[40, 29, 10, 21, 21, 18, 12, 15, 15],
        )
        # 未锁定力权重时，力因领先过多被均衡下调至 4.0
        w_normal, why_normal = p_phys.balanced_weights(p_phys.stats, lock_str_5=False)
        self.assertLess(w_normal[1], 5.0)
        self.assertTrue(why_normal)
        # 触发动态阈值规则锁定力权重=5 时，w[1] 永远为 5.0！
        w_locked, _ = p_phys.balanced_weights(p_phys.stats, w_str_override=5, lock_str_5=True)
        self.assertEqual(w_locked[1], 5.0)

        # 2) 法系角色（基础力权重=1，魔=5，速=4，魔防=4），当前力 8 远低于魔 28 / 速 22 / 魔防 22
        p_mage = P.Planner(
            gd, "测试法师", 12345, 23, 30,
            owned=["平民"], exam_options=[], weights=[2, 1, 5, 4, 3, 2, 4, 2, 1],
            stats=[34, 8, 28, 22, 19, 10, 22, 14, 15],
        )
        w_mage_dyn, _ = p_mage.balanced_weights(p_mage.stats, w_str_override=5, lock_str_5=True)
        self.assertEqual(w_mage_dyn[1], 5.0)
        # 魔力（28）绝不因力量（8）低 20 点而被反向扣分（魔/速/魔防只在本组内比较：28 比 22 高 6）
        w_mage_base, _ = p_mage.balanced_weights(p_mage.stats, lock_str_5=False)
        self.assertEqual(w_mage_dyn[2], w_mage_base[2])
        self.assertEqual(w_mage_dyn[3], w_mage_base[3])
        self.assertEqual(w_mage_dyn[6], w_mage_base[6])


class TestDynamicStrWeightPlannerIntegration(unittest.TestCase):
    def test_synthetic_planner_switches_to_str_class_when_stuck_at_7_or_8_and_reverts_when_reachable_or_at_10(self):
        # 两个已有职业：
        #   - 牧师：必涨 魔(+3) + 速(+4) = 基础 7 分（0% 力量）
        #   - 斗士：必涨 力(基础+2，动态+5) + 技(+3) = 基础 5 分 < 牧师 7 分，但动态力权重=5 时为 8 分 > 牧师 7 分！
        # 角色基础权重：[HP=1, 力=2, 魔=3, 速=4, 技=3, 防=1, 魔防=1, 幸=1, 魅=1]，初始力=7。
        # 逐级演进完整覆盖四种状态：
        #   - 第 1 级（力=7，余 7，原始权重下正常全选牧师 7>5，5 级仅 7<10）：触发力权重 2→5，改选「斗士」8>7，力 7→8！
        #   - 第 2 级（力=8，余 8，原始权重下正常仍全选牧师，5 级仅 8<10）：触发力权重 2→5，改选「斗士」8>7，力 8→9！
        #   - 第 3 级（力=9，余 9，原始权重下斗士 5+体格3=8>牧师7，第 1 级即可正常达 10>=10）：不需动态接管，力权重回落为 2（靠体格+3 选斗士，力 9→10）！
        #   - 第 4 级（力=10，余 0）：已达 10 阈值，力权重保持 2，自动切回「牧师」（7>5）！
        gd = _DeterministicGrowthData({
            "牧师": (0, 0, 100, 100, 0, 0, 0, 0, 0),
            "斗士": (0, 100, 0, 0, 100, 0, 0, 0, 0),
        })
        base_weights = [1, 2, 3, 4, 3, 1, 1, 1, 1]
        init_stats = [30, 7, 15, 15, 15, 10, 10, 10, 10]

        # A) 纯动态力权重（关闭 5 倍数 +3 体格加分，单独隔离测试 mod 10 动态方程）：
        #    力 7→8→9 三级均因正常选牧师（7>5）无法达 10 而触发 str_w=5（选斗士 8>7），升至力=10（余 0）后立即回落为 2 切回牧师！
        p_pure = P.Planner(
            gd, "动态纯测", 424242, 20, 23,
            owned=["牧师", "斗士"], exam_options=[], weights=base_weights,
            stats=init_stats,
        )
        p_pure.str_bonus = 0
        p_pure.rule_based = True
        p_pure.skip_threshold = 0.0
        pl_pure = p_pure.best_plan(0)
        self.assertEqual([r.cls for r in pl_pure.rows], ["斗士", "斗士", "斗士", "牧师"])
        self.assertEqual([r.str_weight for r in pl_pure.rows], [5, 5, 5, 2])
        self.assertEqual([r.score for r in pl_pure.rows], [8, 8, 8, 7])

        p_pure_dp = P.Planner(
            gd, "动态纯测", 424242, 20, 23,
            owned=["牧师", "斗士"], exam_options=[], weights=base_weights,
            stats=init_stats,
        )
        p_pure_dp.str_bonus = 0
        pl_pure_dp = p_pure_dp.dp_plan(0)
        self.assertEqual([r.cls for r in pl_pure_dp.rows], ["斗士", "斗士", "斗士", "牧师"])
        self.assertEqual(pl_pure_dp.total, pl_pure.total)

        # B) 叠加 5 倍数体格 +3 加分时的联动：
        #    力 7→8、8→9 两级触发动态力权重=5；到力=9 时原始权重下斗士 5+体格3=8>牧师7 已可正常升到 10，
        #    因此第 3 级动态力权重自动回落为 2（仍靠体格+3 升到力 10），第 4 级切回牧师！
        p_rule = P.Planner(
            gd, "动态测试", 424242, 20, 23,  # n_seeds = (23 - 20) + 1 = 4 步
            owned=["牧师", "斗士"], exam_options=[], weights=base_weights,
            stats=init_stats,
        )
        p_rule.rule_based = True
        p_rule.skip_threshold = 0.0
        pl = p_rule.best_plan(0)

        self.assertEqual([r.cls for r in pl.rows], ["斗士", "斗士", "斗士", "牧师"])
        self.assertEqual([r.str_weight for r in pl.rows], [5, 5, 2, 2])
        self.assertEqual([r.score for r in pl.rows], [8, 8, 5, 7])
        self.assertEqual(pl.rows[2].bonus, 3)  # 9→10 体格+1 (+3 分)
        self.assertIn("动态力权重", pl.rows[0].str_note)
        self.assertIn("动态力权重", pl.rows[1].str_note)
        self.assertNotIn("动态力权重", pl.rows[2].str_note)
        self.assertEqual(pl.rows[3].str_note, "")

        # DP 在第 3/4 步（9→10 体格+3 在第 3 或第 4 步拿总分均为 31）同分等价，前两步动态力权重=5 必选斗士且总分严格一致
        p_dp = P.Planner(
            gd, "动态测试", 424242, 20, 23,
            owned=["牧师", "斗士"], exam_options=[], weights=base_weights,
            stats=init_stats,
        )
        pl_dp = p_dp.dp_plan(0)
        self.assertEqual([r.cls for r in pl_dp.rows[:2]], ["斗士", "斗士"])
        self.assertEqual(sum(r.gains[1] for r in pl_dp.rows), 3)  # 7 + 3 = 10
        self.assertEqual(pl_dp.total, pl.total)

        pol_no_skip = DEFAULT_TIER_POLICIES["P0"]
        ev = simulate_fixed_exams(p_rule, {}, pol_no_skip, (), allow_skips=False)
        self.assertIsNotNone(ev)
        self.assertEqual([c for _, c in ev.actions], ["斗士", "斗士", "斗士", "牧师"])
        self.assertEqual(ev.breakdown.pure_stat_score, pl.total)

    def test_dynamic_str_weight_protects_str_level_from_being_skipped(self):
        # 当某级只涨 力 + 幸（基础力权重=1、幸权重=2 -> 原仅 3 分 <= P0 skip_cap 8，原本必跳；
        # 若涨 力 + 技(4) = 原 5 分 <= 8 也会跳，而动态力权重=5 时 5 + 4 = 9 分 > 8 分，免于被当成烂级跳过！）
        gd = _DeterministicGrowthData({
            "猎兵": (0, 100, 0, 0, 100, 0, 0, 0, 0),  # 必涨 力 + 技
            "牧师": (0, 0, 100, 100, 0, 0, 0, 0, 0),  # 必涨 魔(5) + 速(5) = 10 分（作为正常高分职业，0 力）
        })
        # 让第 0 步只能用「猎兵」测试：如果只拥有「猎兵」吗？若只拥有猎兵，未来 5 级都涨力，5 级涨 +5 力就不触发了！
        # 所以设计成等级相关成长：仅 Lv20 猎兵涨力+技，Lv21+ 猎兵只涨速+技（0% 力）！
        class _LevelAwareGrowth:
            def growth(self, character: str, cls: str, level: int = 1):
                if level == 20:
                    return (0, 100, 0, 0, 100, 0, 0, 0, 0)  # 力 + 技
                return (0, 0, 0, 100, 100, 0, 0, 0, 0)      # 速(5) + 技(4) = 9 分，0 力

        p = P.Planner(
            _LevelAwareGrowth(), "防跳测试", 99991, 20, 24,
            owned=["猎兵"], exam_options=[], weights=[2, 2, 1, 5, 4, 2, 2, 2, 1],
            stats=[32, 18, 8, 20, 20, 12, 10, 12, 10],  # 力=18（余 8），Lv20 涨 +1 到 19，Lv21~24 涨 0 -> 5 级仅到 19 < 20！
        )
        p.rule_based = True
        p.skip_rule = {"cap": 8, "pct": 0.35, "or": True}
        pl = p.best_plan(4)
        # 原力权重=2 时 Lv20 仅 2+4=6 分 <= 8 会被跳过；动态力权重=5 时 Lv20 为 5+4=9 分 > 8，成功保留升级！
        self.assertEqual(pl.rows[0].action, "升级")
        self.assertEqual(pl.rows[0].str_weight, 5)
        self.assertEqual(pl.rows[0].score, 9)

    def test_real_roster_yokai_dynamic_3_to_5_to_3_trajectory(self):
        # 实机杨界（2026-12-28 shot_1228 Lv27，基础力权重维持为 3，当前裸力=18；2026-12-29 拍板 S6 Lv32 考弓箭手后乱数顺移 1 级）：
        #   - Lv27~34（力=18，余 8，未来 5 级均达不到 20）：力权重全程动态抬至 5
        #   - Lv35（力=18，未来 5 级窗口内 2 次涨力直达 20）：力权重自动回落为基础权重 3！
        p45 = R.make_planner("杨界", 45)
        pl45 = p45.best_plan(6)
        up_by_lv = {r.level_from: r for r in pl45.rows if r.action == "升级"}
        for lv in range(27, 35):
            self.assertEqual(up_by_lv[lv].str_weight, 5, f"杨界 Lv{lv} 力权重应为 5")
        self.assertEqual(up_by_lv[35].str_weight, 3)

    def test_chiloica_permanent_str_weight_lock_and_zero_train_chariot_exam(self):
        # 奇洛伊卡力量权重永久锁定为 5（无论当前裸力余几、是否领先速度/技巧，均不下调）
        p = R.make_planner("奇洛伊卡")
        self.assertTrue(p.lock_str_weight)
        info = p.dynamic_str_weight_info(0, 20, 20)  # 余 0，常规不触发，但永久锁仍返回 5 且 locked=True
        self.assertEqual(info["weight"], 5)
        self.assertTrue(info["locked"])
        w_bal, _ = p.balanced_weights([40, 30, 8, 20, 20, 12, 8, 12, 7], w_str_override=info["weight"], lock_str_5=info["locked"])
        self.assertEqual(w_bal[1], 5.0)

        # 奇洛伊卡（P1 ≤10 跳过/考试线）已考过弓箭手，在同主窗口（16 乱数 → Lv33）两阶段规划于 S6 (roll 3.81% < 0训 32%) 考战车兵按 0 训计费
        p_gf, tier = prepare_goal_first_planner("奇洛伊卡")
        self.assertEqual(tier, "P1")
        self.assertIn("弓箭手", p_gf.owned)
        from modules.route.two_stage_planner import plan_two_stage
        ts = plan_two_stage(p_gf, tier=tier, target_level=33, max_seeds=16)
        self.assertEqual(ts.best.breakdown.train_ranks, 0)
        ex_steps = [(st + 1, cls) for st, cls in sorted(ts.best.exam_at.items())]
        self.assertEqual(ex_steps, [(6, "战车兵")])
        # 同样验证：伊欧已统一调档为 P3
        self.assertEqual(R.tier_of("伊欧"), "P3")


if __name__ == "__main__":
    unittest.main()

