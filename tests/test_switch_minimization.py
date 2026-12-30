import json
import os
import sys
import unittest

ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), ".."))
RNG_DIR = os.path.join(ROOT, "levelup", "rng")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
if RNG_DIR not in sys.path:
    sys.path.insert(0, RNG_DIR)

import make_options as MO  # noqa: E402
import run_plans as R  # noqa: E402


class TestSwitchMinimizationAndOptions(unittest.TestCase):
    def test_nudinu_real_78_pct_exam_rates_respected_everywhere(self):
        """努蒂奴 Lv21 实机 78% 通过率（轻骑兵 / 天翼兵）同时生效于 Planner 与 make_options.now_pct。"""
        p = R.make_planner("努蒂奴", 35)
        self.assertEqual(p.exam_pct("轻骑兵", 21), 78)
        self.assertEqual(p.exam_pct("天翼兵", 21), 78)
        # S2（0-indexed step=1）判定 71.63% < 78%，0 训练应可通过
        self.assertTrue(p.exam_ok(1, "轻骑兵", 21))
        self.assertTrue(p.exam_ok(1, "天翼兵", 21))
        self.assertEqual(MO.now_pct("努蒂奴", "轻骑兵", 21), 78)
        self.assertEqual(MO.now_pct("努蒂奴", "天翼兵", 21), 78)

    def test_lossless_stay_on_tie_reduces_switches_without_losing_stats(self):
        """同分同加点优先留在当前职业：努蒂奴锁定 S2 轻骑兵后 Lv20→34 切职 5 次，且全员 11 人均无同加点无效换职。"""
        p = R.make_planner("努蒂奴", R.TARGET["努蒂奴"])
        pl = p.rule_plan()
        sw36 = p.count_switches(pl.raw_actions, before_lv=36)
        self.assertEqual(sw36["switches"], 5, f"努蒂奴锁定 S2 轻骑兵后 Lv20→34 切职应为 5 次，实测 {sw36}")
        self.assertEqual(sw36["exams"], 1)
        # 验证全员 11 人均不会出现「同加点无意义跳走又跳回」
        for name in R.ORDER:
            pn = R.make_planner(name, R.TARGET[name])
            pln = pn.rule_plan()
            cur = pn.cur_class or (pn.owned[0] if pn.owned else None)
            lv = pn.level
            for st, (a, c) in enumerate(pln.raw_actions):
                if a == "考试":
                    if c not in (None, "跳过"):
                        if cur is None or R._TIER_RANK_OF(c) >= R._TIER_RANK_OF(cur):
                            cur = c
                    continue
                if a == "升级":
                    if cur and c != cur and cur in pn.owned:
                        # 仅当换职确实改变了本级加点，或从低级职业切入更高级的上级/最上级职业（Tier>=3）才允许切换
                        c_tr = R._TIER_RANK_OF(c)
                        cur_tr = R._TIER_RANK_OF(cur)
                        if not (c_tr >= 3 and c_tr > cur_tr):
                            g_cur = pn.result(st, lv, cur)[1]
                            g_pick = pn.result(st, lv, c)[1]
                            self.assertNotEqual(
                                g_cur,
                                g_pick,
                                f"{name} Lv{lv} 从 {cur} 切到 {c} 但 9 维加点完全相同 {g_pick}，属于无效换职！",
                            )
                    cur = c
                    lv += 1

    def test_make_options_exposes_lv36_switch_metrics(self):
        """make_options 输出的每个有效备选与 skipMid 均包含 switchesBefore36 与 switchDiff。"""
        opt = MO._build_uncached("努蒂奴")
        self.assertIn("baseSwitchesBefore36", opt)
        self.assertEqual(opt["baseSwitchesBefore36"], 5)
        self.assertIn("轻骑兵", opt["required"])
        by_cls = {o["cls"]: o for o in opt["options"] if o.get("ok") and not o.get("floorOnly")}
        self.assertIn("天翼兵", by_cls)
        entry = by_cls["天翼兵"]
        self.assertEqual(entry["lv"], 23, "轻骑兵已占 S2(Lv21) 后，天翼兵备选应在 S5 Lv23 (71.55% < 78%) 0 训通过")
        self.assertEqual(entry["ranks"], 0)
        self.assertFalse(entry["ruleBlocked"])
        self.assertIn("switchesBefore36", entry["toT"])
        self.assertIn("switchDiff", entry["toT"])
        for sm_win in opt["skipMid"]:
            self.assertIn("baseSwitchesBefore36", sm_win)
            for sk in sm_win["skips"]:
                for x in sk["opts"]:
                    if x.get("ok"):
                        self.assertIn("switchesBefore36", x["d"])
                        self.assertIn("switchDiff", x["d"])


if __name__ == "__main__":
    unittest.main()
