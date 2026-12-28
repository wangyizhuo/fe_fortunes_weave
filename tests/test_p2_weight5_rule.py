"""P2 权重 5 能力成本规则（p2Weight5Rule）的 TDD 单元测试与实机集成测试。

覆盖：
  1. 0 权 5 低分跳过（skipZeroW5Cap=6）：
     - 本级纯能力分 ≤ 6 且不涨任何权重 5 能力（含跨 5 倍体格+3 虚拟加分但纯能力分仍 ≤ 6，如乌尔坦德 S14）→ P2 自动花 300G 跳过；
     - 同样 6 分但涨了权重 5 能力，或纯能力分 > 6（如 8 分 / 10 分）→ 不触发此跳过。
  2. 0 训涨权 5 考试豁免手形金币扣分（waiveExamGoldOnW5Gain=True, allowExtraTraining=False）：
     - 0 训可考新职业若在升级或转职保底中独有解锁权重 5 能力增益 → 豁免手形金币扣分，P2 自动采用；
     - 0 训新职业仅增加权重 < 5 的属性（无权 5 增量）→ 不豁免 500G/31.25=16 分金币扣分，P2 仍省钱不考；
     - 需额外训练（train_ranks > 0）才能过的涨权 5 职业 → P2 不自动训练（保持 0 训），但通过 build_p2_w5_notices 显式告知用户。
  3. 实机 3 名 P2 角色集成（努蒂奴、乌尔坦德、伊欧）与非 P2 角色零回归：
     - 努蒂奴跳过 S4(Lv21) 与 S7(Lv23) 两个 6 分 0力0速 种子（安全跳过不拿多余职业，600G，0 训）；
     - 乌尔坦德在 S14(Lv34) 6 分 0魔 种子触发跳过并顺畅衔接 Lv34 上级转职窗（stopAdv @ Lv34, roll 30.74%）；
     - 伊欧 S1 战车兵与 0 跳过保持稳定，告知卡明确给出 0 训剑客/恶棍（+2速取舍）与需训练上级选项；
     - 所有非 P2 角色 p2_weight5_rule 为 None，路线零变化；rng_cache 仅对 P2 切片生效。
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
from modules.route.config_loader import load_route_config  # noqa: E402
from modules.route.objective import DEFAULT_TIER_POLICIES  # noqa: E402
from modules.route.service import build_p2_w5_notices  # noqa: E402
from modules.route.two_stage_planner import (  # noqa: E402
    plan_two_stage,
    prepare_goal_first_planner,
    simulate_fixed_exams,
)


class _StepGrowthData:
    """按等级/职业返回确定性 0/100 成长率的测试桩。"""

    def __init__(self, table: dict[str, tuple[int, ...]] | callable):
        self._table = table

    def growth(self, character: str, cls: str, level: int = 1):
        if callable(self._table):
            return self._table(cls, level)
        return self._table[cls]


class TestP2Weight5RuleUnit(unittest.TestCase):
    def test_config_exposes_p2_weight5_rule_and_only_attaches_to_p2(self):
        cfg = load_route_config()
        self.assertTrue(hasattr(cfg, "p2_weight5_rule"))
        rule = cfg.p2_weight5_rule
        self.assertTrue(rule["enabled"])
        self.assertEqual(rule["minWeight"], 5)
        self.assertEqual(rule["skipZeroW5Cap"], 6)
        self.assertTrue(rule["waiveExamGoldOnW5Gain"])
        self.assertFalse(rule["allowExtraTraining"])
        self.assertTrue(rule["notifyTrainedW5Options"])

        for p2_name in ("努蒂奴", "乌尔坦德", "伊欧"):
            p = R.make_planner(p2_name, R.TARGET[p2_name])
            self.assertIsNotNone(p.p2_weight5_rule, f"P2 角色 {p2_name} 应启用 p2_weight5_rule")
        for non_p2 in ("迪托利希", "法毕欧", "哥莱亚斯"):
            p = R.make_planner(non_p2, R.TARGET[non_p2])
            self.assertIsNone(p.p2_weight5_rule, f"非 P2 角色 {non_p2} 不应启用 p2_weight5_rule")

    def test_zero_w5_low_score_skip_handles_physique_bonus_and_protects_w5_steps(self):
        # 权重：[HP=2, 力=1, 魔=5, 速=3, 技=3, 防=2, 魔防=4, 幸=3, 魅=1]（仅「魔」为权重 5）
        # 当前裸力=14（差 1 点跨 15 触发体格+3）
        # 步级构造：
        #   - 6 分 0 魔但带力(+3体格=9总分)：pure_stat_sc=6 <= 6 且 0 魔 → 必须触发跳过！
        #   - 6 分含魔(魔+1, 魅+1 = 6 分)：含权重 5「魔」→ 绝不触发跳过！
        #   - 8 分 0 魔(HP+2, 速+3, 幸+3 = 8 分)：pure_stat_sc=8 > 6 → 不触发跳过！
        gd = _StepGrowthData({"牧师": (100, 100, 0, 0, 0, 0, 0, 100, 0)})
        p = P.Planner(
            gd,
            "P2测试",
            123456,
            20,
            24,
            owned=["牧师"],
            exam_options=[],
            weights=[2, 1, 5, 3, 3, 2, 4, 3, 1],
            stats=[30, 14, 20, 10, 10, 10, 15, 10, 10],
        )
        p.p2_weight5_rule = {
            "enabled": True,
            "minWeight": 5,
            "skipZeroW5Cap": 6,
            "waiveExamGoldOnW5Gain": True,
            "allowExtraTraining": False,
            "notifyTrainedW5Options": True,
        }
        # 1) pure_stat_sc=6（即使带体格+3 总分9），0 项权5 → True
        self.assertTrue(p.p2_w5_zero_skip_triggered(6, (1, 1, 0, 0, 0, 0, 0, 1, 0), p.weights))
        # 2) pure_stat_sc=6 但涨了权5「魔」 → False
        self.assertFalse(p.p2_w5_zero_skip_triggered(6, (0, 0, 1, 0, 0, 0, 0, 0, 1), p.weights))
        # 3) pure_stat_sc=8，0 项权5，高于 cap=6 → False
        self.assertFalse(p.p2_w5_zero_skip_triggered(8, (1, 0, 0, 1, 0, 0, 0, 1, 0), p.weights))

    def test_zero_train_w5_exam_waives_gold_while_non_w5_and_trained_do_not(self):
        # 权重：[HP=2, 力=5, 魔=1, 速=5, 技=3, 防=3, 魔防=2, 幸=2, 魅=1]（力、速为权重 5）
        # 已有「平民」每级涨 HP+技+幸 (7分 > skipZeroW5Cap=6，不触发 0权5 跳过)；4 乱数基准 4×7=28分, 0G, 净值 28.0：
        # - 「剑客」(中级 500G, 0训)：每级涨 HP+速+技+幸 (12分，多+1速[权5]=+5分)：S1考+S2~S4升3级=36分（纯分+8 < 16金币分）；
        #   豁免 500G 金币扣分后净值 36 > 28+2，P2 自动考剑客！
        # - 「重装步兵」(中级 500G, 0训)：每级涨 HP+技+防+幸 (10分，仅多+1防[权3]=+3分，无权5)：S1考+S2~S4升3级=30分（纯分+2）；
        #   不豁免 500G 金币扣分 → 净值 30 - 16 = 14 < 28，P2 仍省钱不考！
        # - 「恶棍」(中级 500G, 需练2段)：同样涨 HP+速+技+幸 (36分)，但 allowExtraTraining=False → 不豁免金币且扣训练6分，净值 14 < 28，不考！
        gd = _StepGrowthData({
            "平民": (100, 0, 0, 0, 100, 0, 0, 100, 0),
            "剑客": (100, 0, 0, 100, 100, 0, 0, 100, 0),
            "重装步兵": (100, 0, 0, 0, 100, 100, 0, 100, 0),
            "恶棍": (100, 0, 0, 100, 100, 0, 0, 100, 0),
        })
        w = [2, 5, 1, 5, 3, 3, 2, 2, 1]
        rule = {
            "enabled": True,
            "minWeight": 5,
            "skipZeroW5Cap": 6,
            "waiveExamGoldOnW5Gain": True,
            "allowExtraTraining": False,
            "notifyTrainedW5Options": True,
        }

        def _mk(exam_opts, train_ranks=None):
            p = P.Planner(
                gd, "P2金币测", 77777, 20, 23,  # n_seeds = 4
                owned=["平民"], exam_options=exam_opts, weights=w,
            )
            p.rule_based = True
            p.gold_per_pt = 31.25  # P2: 500G = 16分
            p.TRAIN_PTS_PER_RANK = 3.0
            p.skip_rule = {"cap": 6, "pct": 0.60, "or": False}
            p.exam_req = {c: (20, 0) for c in exam_opts}
            p.exam_train_ranks = dict(train_ranks or {})
            p.min_exam_gain = 2.0
            p.p2_weight5_rule = dict(rule)
            return p

        # 1) 0 训剑客：纯分 36 vs 基准 28（+8分 < 16金币分），豁免 500G 后净 +8 > 2 自动考！
        p_sw = _mk(["剑客"])
        pl_sw = p_sw.rule_plan()
        self.assertIn(("考试", "剑客"), pl_sw.raw_actions, "0 训涨权 5 的剑客豁免金币后应被 P2 采纳")
        self.assertEqual(p_sw.p2_w5_waived_exam_gold(pl_sw.raw_actions), 500)

        # 2) 0 训重装步兵：只多 +1 防(权3)，无权5增益 → 不豁免 500G(扣16分)，净值 14 < 28，不考！
        p_ar = _mk(["重装步兵"])
        pl_ar = p_ar.rule_plan()
        self.assertNotIn(("考试", "重装步兵"), pl_ar.raw_actions, "仅涨权 3 的重装步兵不得豁免金币")
        self.assertEqual(p_ar.p2_w5_waived_exam_gold((("考试", "重装步兵"), ("升级", "重装步兵"), ("升级", "重装步兵"), ("升级", "重装步兵"))), 0)

        # 3) 需练 2 段的恶棍：train_ranks=2，allowExtraTraining=False → 不豁免金币，净值 36 - 16 - 6 = 14 < 28，P2 不自动训练！
        p_rg = _mk(["恶棍"], train_ranks={"恶棍": 2})
        pl_rg = p_rg.rule_plan()
        self.assertNotIn(("考试", "恶棍"), pl_rg.raw_actions, "需训练的恶棍在 allowExtraTraining=False 下不得豁免金币自动考")
        self.assertEqual(p_rg.p2_w5_waived_exam_gold((("考试", "恶棍"), ("升级", "恶棍"), ("升级", "恶棍"), ("升级", "恶棍"))), 0)


class TestP2Weight5RuleRealRoster(unittest.TestCase):
    def test_nutino_skips_zero_w5_seeds_and_emits_train_notice(self):
        p = R.make_planner("努蒂奴", R.TARGET["努蒂奴"])
        pl = p.rule_plan()
        skips = [(r.step + 1, r.level_at) for r in pl.rows if r.action != "升级" and r.cls == "跳过"]
        self.assertEqual(skips, [(2, 21), (5, 23)], f"shot_1228 努蒂奴(Lv20)应精准跳过 S2(Lv21) 与 S5(Lv23) 两个 6 分 0力0速 种子: {skips}")
        self.assertEqual(pl.gold, 600)
        self.assertEqual(p.train_ranks(pl.raw_actions), 0)

        # 两阶段规划器口径一致
        p_gf, tier = prepare_goal_first_planner("努蒂奴")
        res = plan_two_stage(p_gf, tier, include_timing_matrix=False)
        self.assertEqual(res.best.exam_at, {})
        self.assertEqual(res.best.breakdown.skips, 2)
        self.assertEqual(res.best.breakdown.gold, 600)

        notice = build_p2_w5_notices("努蒂奴", p, pl)
        self.assertIsNotNone(notice)
        self.assertEqual(notice["w5Stats"], ["力", "速"])
        self.assertTrue(notice.get("advMustBePrimary"))
        self.assertEqual(len(notice["activeRuleSkips"]), 2)
        self.assertGreater(len(notice["trainedCandidates"]), 0, "努蒂奴应告知需训练才能涨速的中级候选职业（如剑客/恶棍）")
        p2_adv_set = set(R.p2_allowed_adv_classes("努蒂奴") or [])
        for cand in notice["trainedCandidates"] + notice["zeroTrainTradeoffs"]:
            if cand.get("tier") in ("上级", "最上级"):
                self.assertIn(cand["cls"], p2_adv_set, f"努蒂奴 P2 告知不得渗漏非本命高级职业: {cand}")
        self.assertNotIn("侍道", {x["cls"] for x in notice["trainedCandidates"]})
        self.assertNotIn("游侠", {x["cls"] for x in notice["trainedCandidates"]})

    def test_urtand_triggers_p2_w5_skip_into_lv34_adv_stop_and_emits_prophet_notice(self):
        p = R.make_planner("乌尔坦德", R.TARGET["乌尔坦德"])
        pl = p.rule_plan()
        sa = getattr(pl, "stop_adv", None)
        self.assertIsNotNone(sa, "shot_1228 乌尔坦德(Lv22) S13(Lv34, 6分 0魔) 应触发跳过并衔接 Lv34 上级转职停靠")
        self.assertEqual(sa["lv"], 34)
        self.assertEqual(sa["step"], 12)
        self.assertEqual(pl.gold, 0)

        notice = build_p2_w5_notices("乌尔坦德", p, pl)
        self.assertIsNotNone(notice)
        self.assertEqual(notice["w5Stats"], ["魔", "魔防"])
        self.assertTrue(
            any(x["cls"] == "先知" for x in notice["trainedCandidates"]),
            f"乌尔坦德应显式告知需训练的「先知（+魔）」候选: {notice['trainedCandidates']}",
        )

    def test_io_already_owns_chariot_zero_skip_and_notifies_sword_rogue_and_adv_options(self):
        p = R.make_planner("伊欧", R.TARGET["伊欧"])
        pl = p.rule_plan()
        self.assertIn("战车兵", p.owned)
        self.assertEqual(pl.exams, 0)
        self.assertEqual(pl.gold, 0)

        notice = build_p2_w5_notices("伊欧", p, pl)
        self.assertIsNotNone(notice)
        self.assertEqual(notice["w5Stats"], ["速", "技", "防", "魔防"])
        self.assertTrue(
            any(x["cls"] in ("剑客", "恶棍") for x in notice["zeroTrainTradeoffs"]),
            f"伊欧应显式告知 0 训剑客/恶棍（S4/S8 各+速）同乱数 vs 同等级取舍: {notice}",
        )
        self.assertTrue(
            any(x["cls"] in ("卫士", "荣光骑士") for x in notice["zeroTrainTradeoffs"]),
            f"伊欧应显式告知 Lv32~45 0 训卫士/荣光骑士（+魔防）: {notice}",
        )

    def test_p2_adv_must_be_primary_rule_enforced_end_to_end(self):
        import json

        self.assertTrue(R.P2_WEIGHT5_RULE.get("advMustBePrimary"))
        self.assertIsNone(R.p2_allowed_adv_classes("迪托利希"), "非 P2 角色不应受 P2 高级职业本命硬约束")

        expected_allowed = {
            "努蒂奴": {"锻造师", "荣光骑士", "卫士", "驭龙兵", "圣天翼兵"},
            "乌尔坦德": {"主教", "先知", "游唱诗人", "贤士"},
            "伊欧": {"卫士", "荣光骑士", "森林骑士", "铁甲骑兵", "英勇骑士", "奥利哈铁骑"},
        }
        for name, exp_set in expected_allowed.items():
            allowed = set(R.p2_allowed_adv_classes(name) or [])
            self.assertEqual(allowed, exp_set, f"{name} 允许的高级职业集合不匹配")
            self.assertTrue(set(R.ADV_CLASSES.get(name, [])).issubset(exp_set))
            p = R.make_planner(name, R.TARGET[name])
            self.assertEqual(set(p.p2_allowed_adv or ()), exp_set)
            # 即使在 Lv35 且手写 100% 成功率，Planner.exam_ok 也必须拦截所有非本命上级职业
            for forbidden in ("侍道", "游侠", "狙击手", "勇士", "巨型重甲兵", "舞者", "锻造师", "先知", "主教"):
                if forbidden in exp_set:
                    continue
                p.exam_chance[forbidden] = 100
                self.assertFalse(p.exam_ok(0, forbidden, 35), f"P2 {name} 的 Planner.exam_ok 必须拒绝非本命上级 {forbidden}")

        # 校验 plan45.json 与 out/data/route.json 全链路零渗漏
        route_path = ROOT / "out" / "data" / "route.json"
        if route_path.exists():
            route = json.loads(route_path.read_text(encoding="utf-8"))
            tier_map = {c["name"]: c["tier"] for c in json.loads((ROOT / "levelup" / "rng" / "fw_classes.json").read_text(encoding="utf-8"))}
            by_name = {c["name"]: c for c in route.get("chars") or []}
            for name, exp_set in expected_allowed.items():
                ch = by_name[name]
                fa = (ch.get("l45") or {}).get("futureAdv") or {}
                rp = fa.get("rolePlan") or {}
                self.assertTrue(rp.get("p2PrimaryOnly"), f"{name} futureAdv.rolePlan 应标明 p2PrimaryOnly=True")
                self.assertEqual(rp.get("secondaryPart1"), [])
                self.assertEqual(rp.get("statOnlyDiscuss"), [])
                self.assertEqual(rp.get("statDiscussionNote"), "")
                for cd in fa.get("candidates") or []:
                    self.assertIn(cd["cls"], exp_set, f"{name} #l45 candidates 不得含非本命上级 {cd['cls']}")
                for sp in fa.get("superPreview") or []:
                    self.assertIn(sp["cls"], exp_set, f"{name} #l45 superPreview 不得含非本命最上级 {sp['cls']}")
                for pr in (fa.get("topPairs") or []) + (fa.get("topPairsPart1") or []):
                    self.assertIn(pr["first"], exp_set)
                    self.assertIn(pr["second"], exp_set)
                for st in ch.get("steps") or []:
                    for ex in ((st.get("routes") or {}).get("exams") or []):
                        if tier_map.get(ex["cls"]) in ("上级", "最上级"):
                            self.assertIn(ex["cls"], exp_set, f"{name} S{st.get('key')} routes.exams 不得含非本命上级 {ex['cls']}")
                    for grp in st.get("opts") or []:
                        for cls_nm in grp.get("classes") or []:
                            if tier_map.get(cls_nm) in ("上级", "最上级"):
                                self.assertIn(cls_nm, exp_set, f"{name} S{st.get('key')} opts 不得含非本命上级 {cls_nm}")
            # 校验米迦艾拉 Lv29 考弓箭手 (roll 17.87% < curPct 50%) 不再误标入 trainPlan
            micha = by_name["米迦艾拉"]
            self.assertEqual(micha.get("trainPlan"), [], f"米迦艾拉 Lv29 考弓箭手当前 50% > 判 17.87%，不应列入 trainPlan: {micha.get('trainPlan')}")


if __name__ == "__main__":
    unittest.main()
