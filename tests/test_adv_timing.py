"""上级职业(Tier-3+)早转实战时效择时规则（advEarlyTimingRule）与迪托利希 Lv36 考侍道专项单测。"""
from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import planner  # noqa: E402
import plan45  # noqa: E402
import rng_cache  # noqa: E402
import run_plans as R  # noqa: E402


class TestAdvEarlyTiming(unittest.TestCase):
    def test_compute_adv_timing_bonus_pure_function(self):
        rule = {
            "enabled": True,
            "minTierRank": 3,
            "ptsPerEarlyLevel": 1.5,
            "minAdvUsedLevels": 1,
            "zeroUsePenalty": 3.0,
        }
        # Lv36 提前 9 级（到 Lv45）且升级使用 6 级 → +13.5
        self.assertAlmostEqual(planner.compute_adv_timing_bonus(36, 45, 6, rule), 13.5)
        # Lv44 仅提前 1 级且 0 级使用 → 1.5 - 3.0 = -1.5
        self.assertAlmostEqual(planner.compute_adv_timing_bonus(44, 45, 0, rule), -1.5)
        # 相同 0 级使用下，早转依然严格优于晚转（保留实战面板时长区分）
        self.assertGreater(
            planner.compute_adv_timing_bonus(35, 45, 0, rule),
            planner.compute_adv_timing_bonus(42, 45, 0, rule),
        )
        # 超过终点等级不给负提前级数
        self.assertAlmostEqual(planner.compute_adv_timing_bonus(46, 45, 1, rule), 0.0)
        # 禁用时恒为 0
        self.assertEqual(planner.compute_adv_timing_bonus(36, 45, 6, {**rule, "enabled": False}), 0.0)

    def test_dietrich_mk45_recommends_lv36_shido_with_pure_stat_total(self):
        p = plan45.mk45("迪托利希")
        best = plan45.best_net(p, plan45.MAX45)
        self.assertIsNotNone(best)
        # 真实加权分绝不能混入虚拟早转加分（P10 守恒）
        sum_rows = sum(r.score + r.bonus for r in best.rows if r.action == "升级")
        self.assertEqual(best.total, sum_rows)
        self.assertEqual(best.total, 237)
        self.assertEqual(best.gold, 3800)

        steps = plan45.steps_of(p, best)
        exams = [s for s in steps if "exam" in s]
        adv_exams = [s for s in exams if s["exam"] == "侍道"]
        self.assertEqual(len(adv_exams), 1)
        self.assertEqual(adv_exams[0]["lv"], 36, f"迪托利希应推荐 Lv36 早转侍道，实得 {adv_exams[0]}")

        # Lv35 24分神级必须保留升级，绝不能为了提前 1 级吃掉神级
        lv35_step = next(s for s in steps if s.get("lv") == 35 and "cls" in s)
        self.assertEqual(lv35_step["cls"], "斗士")
        self.assertEqual(lv35_step["score"], 24)

        # 侍道升级使用必须 >= 5 级（P0 cap=12 下为 5 级）
        sam_used = sum(1 for s in steps if s.get("cls") == "侍道")
        self.assertEqual(sam_used, 5)

        # 同等 16 乱数：P0 cap=12 跳过低分乱数（Lv36 土匪 + Lv36 侍道 + Lv42 跳过），终点 Lv43
        lv_ups = sum(1 for s in steps if "cls" in s)
        self.assertEqual(p.level + lv_ups, 43)

    def test_dietrich_plan45_entry_and_future_adv_contract(self):
        entry = plan45._build_one("迪托利希")
        self.assertEqual(entry["total"], 237)
        self.assertEqual(entry["adv"]["exam"], "侍道")
        self.assertEqual(entry["adv"]["lv"], 36)
        self.assertEqual(entry["adv"]["usedLevels"], 5)
        # follow 仅锁定 Lv35 前步，不应阻塞 Lv36 考侍道
        self.assertEqual(entry["follow"]["total"], 237)
        self.assertEqual(entry["follow"]["adv"]["lv"], 36)
        self.assertEqual(entry["loss"], 0.0)
        self.assertEqual(entry["diffs"], [])

        fa = entry["futureAdv"]
        self.assertEqual(fa.get("fromLv"), 32)
        self.assertEqual(fa.get("advMinLv"), 32)
        self.assertTrue((fa.get("advEarlyTimingRule") or {}).get("enabled"))
        sam = next(c for c in fa["candidates"] if c["cls"] == "侍道")
        self.assertEqual(sam["baseStatsDiffW"], 47)
        self.assertEqual(sam["bestExam"]["examLv"], 36)
        self.assertEqual(sam["bestExam"]["total"], 219)
        self.assertEqual(sam["bestExam"]["advUsedLevels"], 6)
        self.assertEqual(sam["pureGrowthExam"]["examLv"], 44)
        self.assertEqual(sam["pureGrowthExam"]["total"], 226)
        self.assertEqual(sam["pureGrowthExam"]["advUsedLevels"], 0)

        # fe-route-comparison 严格同乱数对比契约（推荐早转 Lv36 vs 晚转 Lv44）
        diff = sam["diffBestVsPureGrowth"]
        self.assertIsNotNone(diff)
        self.assertEqual(diff["seeds"], 14)
        self.assertEqual(diff["levelDiff"], 0)
        self.assertEqual(diff["endA"], 45)
        self.assertEqual(diff["endB"], 45)
        self.assertEqual(diff["pts"], -2)
        self.assertEqual(diff["w"], -7)
        self.assertEqual(len(diff["extraSeeds"]), 2)

    def test_other_chars_no_regression_and_cache_scope_isolation(self):
        # 1) 非迪托利希关键角色：法毕欧 262/254.8，米迦艾拉 锻造师@Lv35，伊欧（保证单考战车兵后）铁甲骑兵@Lv42
        fabio = plan45._build_one("法毕欧")
        self.assertEqual(fabio["total"], 262)
        self.assertAlmostEqual(fabio["net"], 254.8, places=1)
        mika = plan45._build_one("米迦艾拉")
        self.assertEqual((mika.get("adv") or {}).get("exam"), "锻造师")
        self.assertEqual((mika.get("adv") or {}).get("lv"), 35)
        io = plan45._build_one("伊欧")
        self.assertEqual((io.get("adv") or {}).get("exam"), "铁甲骑兵")
        self.assertEqual((io.get("adv") or {}).get("lv"), 42)
        # Lv32 起评估上级职业：法毕欧 Lv33 先知(估32% > 30.96%)、伊欧 Lv32 卫士(估18% > 10.75%)、乌尔坦德 Lv34 主教(估50% > 30.74%)
        fb_fa = fabio["futureAdv"]
        self.assertEqual(fb_fa["fromLv"], 32)
        fb_sage = next(c for c in fb_fa["candidates"] if c["cls"] == "先知")
        self.assertEqual(fb_sage["bestExam"]["examLv"], 33)
        self.assertEqual(fb_sage["bestExam"]["examPct"], 32)
        self.assertLess(fb_sage["bestExam"]["examRoll"], fb_sage["bestExam"]["examPct"])
        io_guard = next(c for c in io["futureAdv"]["candidates"] if c["cls"] == "卫士")
        self.assertEqual(io_guard["bestExam"]["examLv"], 32)
        self.assertEqual(io_guard["bestExam"]["examPct"], 18)
        self.assertLess(io_guard["bestExam"]["examRoll"], io_guard["bestExam"]["examPct"])

        # 2) rng_cache 切片隔离：修改 advEarlyTimingRule 仅刷新 plan45 及配置了 requiredAdv 的角色（迪托利希），
        # 绝不击穿其余无 requiredAdv 角色（如法毕欧）的 Lv1→35 主规划缓存
        base_cfg = json.loads((ROOT / "config" / "route_config.json").read_text(encoding="utf-8"))
        mut_cfg = copy.deepcopy(base_cfg)
        mut_cfg["advEarlyTimingRule"]["ptsPerEarlyLevel"] = 2.5
        with mock.patch.object(rng_cache, "_load_json_memo", return_value=base_cfg):
            s_fb_main_1 = rng_cache._char_config_slice("法毕欧", scope="checks_plan_v2")
            s_di_main_1 = rng_cache._char_config_slice("迪托利希", scope="checks_plan_v2")
            s_p45_1 = rng_cache._char_config_slice("迪托利希", scope="plan45")
        with mock.patch.object(rng_cache, "_load_json_memo", return_value=mut_cfg):
            s_fb_main_2 = rng_cache._char_config_slice("法毕欧", scope="checks_plan_v2")
            s_di_main_2 = rng_cache._char_config_slice("迪托利希", scope="checks_plan_v2")
            s_p45_2 = rng_cache._char_config_slice("迪托利希", scope="plan45")
        self.assertEqual(s_fb_main_1, s_fb_main_2, "修改 advEarlyTimingRule 不得击穿无 requiredAdv 角色的主规划缓存")
        self.assertNotEqual(s_di_main_1, s_di_main_2, "配置了 requiredAdv 的角色（迪托利希）主规划必须随 advEarlyTimingRule 刷新")
        self.assertNotEqual(s_p45_1, s_p45_2, "修改 advEarlyTimingRule 必须刷新 plan45 缓存")

    def test_single_source_of_truth_dietrich_shido_in_main_planner_and_route_json(self):
        # 唯一数据源 make_planner(TARGET=37) 必须直接产出迪托利希 Lv36 考侍道，与 #plan route.json 和 #l45 plan45.json 完全一致
        p_main = R.make_planner("迪托利希", R.TARGET["迪托利希"])
        self.assertIn("侍道", p_main.required)
        self.assertIn("侍道", p_main.exam_options)
        pl_main = p_main.rule_plan()
        self.assertIsNotNone(pl_main)
        self.assertEqual(pl_main.total, 128)
        self.assertEqual(pl_main.gold, 3000)
        ex_rows = []
        cur_lv = p_main.level
        for r in pl_main.rows:
            if r.action == "升级":
                cur_lv += 1
            else:
                ex_rows.append((r.step, cur_lv, r.cls))
        self.assertEqual(ex_rows, [(6, 36, "侍道")])

        # 校验 out/data/route.json 中 #plan 表格 steps 与 route 均直接包含 Lv36 考侍道、Lv32+ 上级可考、伊欧保底战车兵、哥莱亚斯考士兵
        route_path = ROOT / "out" / "data" / "route.json"
        if route_path.exists():
            rt = json.loads(route_path.read_text(encoding="utf-8"))
            self.assertEqual((rt.get("rulesMeta") or {}).get("advExamMinLevel"), 32)
            di = next(c for c in rt["chars"] if c["name"] == "迪托利希")
            self.assertIn("侍道", di.get("required") or [])
            plan_exams = [s for s in di.get("steps") or [] if s.get("src") == "plan" and s.get("exam") and s.get("cls") == "侍道"]
            self.assertEqual(len(plan_exams), 1)
            self.assertEqual(plan_exams[0].get("key"), "7")
            self.assertEqual(di["l45"]["adv"]["exam"], "侍道")
            self.assertEqual(di["l45"]["adv"]["lv"], 36)
            io_c = next(c for c in rt["chars"] if c["name"] == "伊欧")
            self.assertIn("战车兵", io_c.get("required") or [])
            self.assertTrue(any(s.get("src") == "plan" and s.get("exam") and s.get("cls") == "战车兵" for s in io_c["steps"]))
            io_lv32 = next(s for s in io_c["steps"] if s.get("src") == "plan" and s.get("frm") == 32)
            self.assertTrue(any(e.get("tier") == "上级" and e.get("cls") == "卫士" and e.get("pass") for e in (io_lv32.get("routes") or {}).get("exams") or []))
            go_c = next(c for c in rt["chars"] if c["name"] == "哥莱亚斯")
            self.assertIn("士兵", go_c.get("required") or [])
            self.assertTrue(any(s.get("src") == "plan" and s.get("exam") and s.get("cls") == "士兵" for s in go_c["steps"]))


if __name__ == "__main__":
    unittest.main()
