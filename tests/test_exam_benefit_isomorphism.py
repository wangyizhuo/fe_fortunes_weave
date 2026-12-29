"""转职/考试收益与「本命 vs 非本命」同构契约（单一数据源 + 跨 #next / #plan / #opts 一致性）TDD 单元测试。"""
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


class TestExamBenefitIsomorphism(unittest.TestCase):
    def test_native_classes_single_source_of_truth(self):
        from modules.route.config_loader import load_route_config, native_classes_of

        cfg = load_route_config()
        for nm in cfg.order:
            nat = native_classes_of(cfg, nm)
            self.assertIsInstance(nat, list)
            self.assertTrue(nat, f"{nm} 必须有单一数据源派生的本命职业集合")

        # 精确区分本命 vs 非本命（数值过渡职业）
        self.assertNotIn("恶棍", native_classes_of(cfg, "伊欧"))
        self.assertIn("战车兵", native_classes_of(cfg, "伊欧"))
        self.assertIn("卫士", native_classes_of(cfg, "伊欧"))
        self.assertIn("铁甲骑兵", native_classes_of(cfg, "伊欧"))

        self.assertNotIn("战车兵", native_classes_of(cfg, "奇洛伊卡"))
        self.assertIn("弓箭手", native_classes_of(cfg, "奇洛伊卡"))
        self.assertIn("游侠", native_classes_of(cfg, "奇洛伊卡"))

        self.assertNotIn("弓箭手", native_classes_of(cfg, "米迦艾拉"))
        self.assertIn("巨型重甲兵", native_classes_of(cfg, "米迦艾拉"))

        self.assertNotIn("士兵", native_classes_of(cfg, "哥莱亚斯"))
        self.assertIn("重装步兵", native_classes_of(cfg, "哥莱亚斯"))

        self.assertIn("侍道", native_classes_of(cfg, "迪托利希"))
        self.assertIn("重装步兵", native_classes_of(cfg, "艾丝梅拉尔达"))
        self.assertIn("牧师", native_classes_of(cfg, "努蒂奴"))
        self.assertIn("战车兵", native_classes_of(cfg, "努蒂奴"))
        self.assertIn("牧师", native_classes_of(cfg, "诺克裘拉"))

    def test_route_json_exam_benefit_canonical_and_isomorphic_with_reasons(self):
        from modules.route.config_loader import load_route_config, native_classes_of

        cfg = load_route_config()
        route = json.loads((ROOT / "out" / "data" / "route.json").read_text(encoding="utf-8"))
        reasons = route.get("reasons") or {}

        by_name = {c["name"]: c for c in route.get("chars") or []}
        self.assertTrue(by_name)

        exam_count = 0
        non_native_exams = {}
        for nm, ch in by_name.items():
            self.assertEqual(
                ch.get("nativeClasses"),
                native_classes_of(cfg, nm),
                f"route.json[{nm}].nativeClasses 必须严格来自 config/route_config.json",
            )
            r_exams = {
                (e.get("cls"), e.get("lv")): e
                for e in ((reasons.get(nm) or {}).get("route") or {}).get("exams") or []
                if e.get("cls")
            }
            for st in ch.get("steps") or []:
                if st.get("src") != "plan" or not st.get("exam") or not st.get("cls"):
                    continue
                exam_count += 1
                eb = st.get("examBenefit")
                self.assertIsInstance(eb, dict, f"{nm} 考试步 {st['cls']} 必须附带规范化 examBenefit")
                for req_k in (
                    "cls",
                    "tier",
                    "lv",
                    "step",
                    "isNative",
                    "roleTag",
                    "planTo",
                    "used",
                    "usedStrict",
                    "usedTied",
                    "strictLvs",
                    "useDiff",
                    "useScore",
                    "floor",
                    "floorPts",
                    "floorW",
                    "vsDrop",
                ):
                    self.assertIn(req_k, eb, f"{nm} {st['cls']} examBenefit 缺少字段 {req_k}")
                self.assertEqual(eb["cls"], st["cls"])
                self.assertEqual(eb["isNative"], st["cls"] in ch["nativeClasses"])
                self.assertEqual(eb["roleTag"], "本命" if eb["isNative"] else "非本命")
                if not eb["isNative"]:
                    non_native_exams[(nm, st["cls"])] = eb
                # 同源校验：vsDrop 必须与 reasons.json 逐字段完全一致
                r_match = r_exams.get((st["cls"], eb["lv"]))
                if r_match and r_match.get("vsDrop"):
                    vd_r = r_match["vsDrop"]
                    vd_eb = eb["vsDrop"]
                    self.assertIsInstance(vd_eb, dict)
                    for fk in ("g", "pts", "w", "levelDiff", "endA", "endB", "seeds", "gold", "train"):
                        self.assertEqual(
                            vd_eb.get(fk),
                            vd_r.get(fk),
                            f"{nm} {st['cls']} examBenefit.vsDrop.{fk} 必须与 reasons.json 逐位一致",
                        )

        self.assertGreaterEqual(exam_count, 6)
        # 验证实机 4 个非本命过渡转职均被清晰标注且具备明确收益数据
        for pair, exp_diff_sub, exp_min_score in (
            (("伊欧", "恶棍"), "速+2", 10),
            (("哥莱亚斯", "士兵"), "防+1", 11),
            (("奇洛伊卡", "战车兵"), "力+1", 6),
            (("米迦艾拉", "弓箭手"), "技+2", 15),
        ):
            self.assertIn(pair, non_native_exams, f"{pair} 必须被识别为非本命转职")
            eb = non_native_exams[pair]
            self.assertFalse(eb["isNative"])
            self.assertEqual(eb["roleTag"], "非本命")
            self.assertIn(exp_diff_sub, eb["useDiff"], f"{pair} 必须明确写出收益 {exp_diff_sub}")
            self.assertGreaterEqual(eb["useScore"], exp_min_score)
            self.assertTrue(eb["strictLvs"], f"{pair} 必须列出严格更优生效等级 strictLvs")

        # 努蒂奴 战车兵（Lv34 截点同分，但 Lv45 长线共用 8 级）必须附带 l45Use
        nut_chariot = next(
            (st["examBenefit"] for st in by_name["努蒂奴"]["steps"] if st.get("src") == "plan" and st.get("exam") and st.get("cls") == "战车兵"),
            None,
        )
        self.assertIsNotNone(nut_chariot)
        self.assertTrue(nut_chariot["isNative"])
        self.assertIsInstance(nut_chariot.get("l45Use"), dict)
        self.assertGreaterEqual(nut_chariot["l45Use"]["usedLevels"], 8)


if __name__ == "__main__":
    unittest.main()
