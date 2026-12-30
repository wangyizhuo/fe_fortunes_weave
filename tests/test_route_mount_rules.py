"""迪线坐骑获取规则（第 1 部无野生马、仅伊欧自带罗西南为例外、第 3 部救世篇解锁）与诺克裘拉实机转职牧师的 TDD 单元测试。"""
from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "levelup" / "rng") not in sys.path:
    sys.path.insert(0, str(ROOT / "levelup" / "rng"))


class TestDietrichPart1MountRules(unittest.TestCase):
    def test_route_mount_rules_config_and_validator(self):
        from modules.route.config_loader import load_route_config, validate_route_mounts

        cfg = load_route_config()
        rules = cfg.route_mount_rules
        self.assertEqual(rules["currentRoute"], "dietrich")
        self.assertEqual(rules["currentPart"], 1)
        self.assertFalse(rules["part1WildMountsAvailable"])
        self.assertEqual(rules["wildHorseUnlockPart"], 3)
        self.assertEqual(rules["part1DietrichExceptions"], {"伊欧": ["RID_ロシナン"]})
        self.assertIn("伊欧", rules.get("wildMountUnlockNote", ""))
        self.assertIn("第 3 部", rules.get("wildMountUnlockNote", ""))

        # 实机配置必须 100% 通过校验（仅伊欧配置罗西南）
        self.assertEqual(validate_route_mounts(cfg.raw), [])

        # 违规 1：迪线第 1 部给努蒂奴挂载野生马/汗血马 → 必须拦截！
        for bad_mid in ("RID_馬", "RID_汗血馬", "RID_ユニコーン", "RID_黒馬"):
            mut = copy.deepcopy(cfg.raw)
            mut["mount"]["努蒂奴"] = {"id": bad_mid, "levelThresholds": [{"minLevel": 1, "mountLevel": 5}]}
            errs = validate_route_mounts(mut)
            self.assertTrue(errs, f"迪线第 1 部给努蒂奴配置 {bad_mid} 必须被拦截")
            self.assertTrue(any("努蒂奴" in e and bad_mid in e for e in errs), errs)

        # 违规 2：迪线第 1 部把伊欧专属罗西南挂给奇洛伊卡 → 必须拦截！
        mut_steal = copy.deepcopy(cfg.raw)
        mut_steal["mount"]["奇洛伊卡"] = {"id": "RID_ロシナン", "levelThresholds": [{"minLevel": 1, "mountLevel": 5}]}
        errs_steal = validate_route_mounts(mut_steal)
        self.assertTrue(any("奇洛伊卡" in e for e in errs_steal), errs_steal)

        # 违规 3：迪线第 1 部给伊欧换成野生汗血马 → 必须拦截！
        mut_io_wild = copy.deepcopy(cfg.raw)
        mut_io_wild["mount"]["伊欧"]["id"] = "RID_汗血馬"
        errs_io = validate_route_mounts(mut_io_wild)
        self.assertTrue(any("伊欧" in e and "RID_汗血馬" in e for e in errs_io), errs_io)

        # 合规：切换到第 3 部救世篇（currentPart=3）后，野生马/汗血马正常放行！
        mut_p3 = copy.deepcopy(cfg.raw)
        mut_p3["routeMountRules"]["currentPart"] = 3
        mut_p3["routeMountRules"]["part1WildMountsAvailable"] = True
        mut_p3["mount"]["努蒂奴"] = {"id": "RID_汗血馬", "levelThresholds": [{"minLevel": 1, "mountLevel": 5}]}
        self.assertEqual(validate_route_mounts(mut_p3), [])

    def test_is_mount_available_in_part1_dietrich_helper(self):
        from modules.route.config_loader import is_mount_available_in_part1_dietrich, load_route_config

        rules = load_route_config().route_mount_rules

        # 默认马：所有人第 1 部均可骑（0 加成）
        ok_def, scope_def, _ = is_mount_available_in_part1_dietrich("RID_デフォルト騎馬", "努蒂奴", rules=rules)
        self.assertTrue(ok_def)
        self.assertEqual(scope_def, "default")

        # 罗西南：仅伊欧可用，其余角色不可用
        ok_io, scope_io, _ = is_mount_available_in_part1_dietrich("RID_ロシナン", "伊欧", rules=rules)
        self.assertTrue(ok_io)
        self.assertEqual(scope_io, "part1_personal")

        ok_nu_roci, scope_nu_roci, lbl_nu_roci = is_mount_available_in_part1_dietrich("RID_ロシナン", "努蒂奴", rules=rules)
        self.assertFalse(ok_nu_roci)
        self.assertEqual(scope_nu_roci, "other_owner")
        self.assertIn("伊欧", lbl_nu_roci)

        # 野生马 / 汗血马 / 莫诺凯洛斯 / 黑马：迪线第 1 部全部不可用（第 3 部救世篇 / 凯伊篇）
        for mid in ("RID_馬", "RID_汗血馬", "RID_ユニコーン", "RID_黒馬"):
            ok_w, scope_w, lbl_w = is_mount_available_in_part1_dietrich(mid, "努蒂奴", mount_type="马", rules=rules)
            self.assertFalse(ok_w, f"{mid} 在迪线第 1 部必须不可用")
            self.assertEqual(scope_w, "part3_or_kai")
            self.assertIn("第3部", lbl_w)
            self.assertIn("迪线第1部无马", lbl_w)

        # 切到第 3 部（currentPart=3）后野生马全部开放
        p3_rules = {**rules, "currentPart": 3, "part1WildMountsAvailable": True}
        ok_p3, _, _ = is_mount_available_in_part1_dietrich("RID_汗血馬", "努蒂奴", mount_type="马", rules=p3_rules)
        self.assertTrue(ok_p3)

    def test_audit_mount_bonus_checks_mount_type_and_zero_for_non_io(self):
        from modules.route.audit_builder import _mount_bonus_for

        # 伊欧 + 罗西南 Lv5（马）：战车兵 ×2、轻骑兵/森林骑士 ×1；飞鸵兵/天翼兵不是马，必须严格为 0！
        self.assertEqual(_mount_bonus_for("伊欧", "战车兵", 25), [10, 0, 0, 10, 10, 20, 10, 0, 0])
        self.assertEqual(_mount_bonus_for("伊欧", "轻骑兵", 25), [5, 0, 0, 5, 5, 10, 5, 0, 0])
        self.assertEqual(_mount_bonus_for("伊欧", "森林骑士", 25), [5, 0, 0, 5, 5, 10, 5, 0, 0])
        self.assertEqual(_mount_bonus_for("伊欧", "飞鸵兵", 25), [0] * 9, "马类坐骑罗西南绝不能加到飞鸵兵上")
        self.assertEqual(_mount_bonus_for("伊欧", "天翼兵", 25), [0] * 9, "马类坐骑罗西南绝不能加到天翼兵上")
        self.assertEqual(_mount_bonus_for("伊欧", "恶棍", 25), [0] * 9, "步行职业恶棍无坐骑加成")

        # 迪线第 1 部非伊欧角色：无论骑兵还是战车兵均无马匹坐骑加成（默认马 0 加成）
        self.assertEqual(_mount_bonus_for("努蒂奴", "战车兵", 20), [0] * 9)
        self.assertEqual(_mount_bonus_for("努蒂奴", "轻骑兵", 20), [0] * 9)
        self.assertEqual(_mount_bonus_for("奇洛伊卡", "战车兵", 25), [0] * 9)

    def test_classes_catalog_annotates_dietrich_part1_mount_availability(self):
        from modules.classes.catalog import load_classes_catalog

        cat = load_classes_catalog()
        mounts = cat["mounts"]
        by_id = {m["id"]: m for m in mounts}
        self.assertIn("RID_ロシナン", by_id)
        self.assertTrue(by_id["RID_ロシナン"]["part1DietrichAvailable"])
        self.assertEqual(by_id["RID_ロシナン"]["part1Owner"], "伊欧")
        self.assertIn("伊欧", by_id["RID_ロシナン"]["availabilityLabel"])

        for mid in ("RID_馬", "RID_汗血馬", "RID_ユニコーン", "RID_黒馬"):
            self.assertIn(mid, by_id)
            self.assertFalse(by_id[mid]["part1DietrichAvailable"], f"{mid} 必须标为迪线第 1 部不可用")
            self.assertEqual(by_id[mid]["part1Owner"], "")
            self.assertIn("迪线第1部无马", by_id[mid]["availabilityLabel"])

        # 非伊欧角色文案中不得再错误宣称迪线第 1 部骑野生马享坐骑×2
        rc = json.loads((ROOT / "config" / "route_config.json").read_text(encoding="utf-8"))
        ga = json.loads((ROOT / "config" / "growth_audit_config.json").read_text(encoding="utf-8"))
        nut_rat = rc["advRolePlan"]["努蒂奴"]["rationale"]
        self.assertIn("无野生马", nut_rat)
        self.assertNotIn("且骑马享坐骑×2", nut_rat)
        nut_goal = ga["charGoals"]["努蒂奴"]["purpose"]
        self.assertIn("无野生马", nut_goal)

    def test_nocturna_promoted_to_lv22_priest_and_nutino_stays_lv20_armor(self):
        import run_plans as R

        noc_shot = R.shot("诺克裘拉")
        self.assertEqual(noc_shot["level"], 22)
        self.assertEqual(noc_shot["class"], "牧师")
        self.assertEqual(noc_shot["seed_index"], 3)
        self.assertEqual(noc_shot["skills"]["白魔术"], "E+")
        self.assertEqual(noc_shot["stats"], [37, 18, 11, 15, 13, 13, 13, 15, 11])
        self.assertIn("牧师", R.OWNED["诺克裘拉"])
        self.assertNotIn("牧师", R.REQUIRED.get("诺克裘拉", []))
        self.assertNotIn("牧师", R.TRAIN_CASE.get("诺克裘拉", []))

        # shot_1230 努蒂奴已实机升至 Lv21 并 0 训考过转职轻骑兵（seed_index=9）
        nut_shot = R.shot("努蒂奴")
        self.assertEqual(nut_shot["level"], 21)
        self.assertEqual(nut_shot["class"], "轻骑兵")
        self.assertEqual(nut_shot["seed_index"], 9)
        self.assertIn("轻骑兵", R.OWNED["努蒂奴"])


if __name__ == "__main__":
    unittest.main()
