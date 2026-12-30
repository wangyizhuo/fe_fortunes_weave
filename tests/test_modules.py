"""三大功能模块与前后端分离架构的 Python 单元测试（unittest / pytest 双兼容）。

运行：
    python3 -m unittest discover -s tests -v
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
if str(ROOT / "levelup" / "rng") not in sys.path:
    sys.path.insert(0, str(ROOT / "levelup" / "rng"))

from modules.affinity.planner import compute_pair_weights, is_perfect, plan_meals
from modules.affinity.service import build_affinity_data
from modules.classes.service import build_classes_data
from modules.items.catalog import parse_materials
from modules.items.service import build_items_data
from modules.route.config_loader import load_route_config
import build_site
import make_options
import run_plans as R


class TestAffinityModule(unittest.TestCase):
    def test_perfect_rules(self):
        self.assertTrue(is_perfect([2, 2, 2]))
        self.assertTrue(is_perfect([1, 3, 3]))
        self.assertFalse(is_perfect([1, 2, 3]))
        self.assertFalse(is_perfect([0, 3, 3]))

    def test_compute_pair_weights_is_pure(self):
        people = [
            {"name": "迪托利希", "pref": [2] * 12, "rep": {}, "sup": {}, "tier": ""},
            {"name": "丹提", "pref": [2] * 12, "rep": {"迪托利希": 8}, "sup": {"迪托利希": 2}, "tier": "可选"},
        ]
        cfg = {
            "recruited": ["迪托利希"],
            "goals": [{"lord": "迪托利希", "route": "迪托利希", "renown_weight": {"6": 3}, "support_weight": {"2": 1}, "min_support": 2, "tiers": ["必招", "可选"]}],
        }
        w, need = compute_pair_weights(people, cfg)
        self.assertEqual(w, {("迪托利希", "丹提"): 1})
        self.assertEqual(need, {("迪托利希", "丹提"): 2})

    def test_build_affinity_data_schema(self):
        d = build_affinity_data()
        self.assertEqual(d["module"], "affinity")
        self.assertEqual(d["schemaVersion"], 3)
        self.assertEqual(len(d["dishes"]), 12)
        self.assertTrue(any(x["perfect"] for x in d["dishes"]))
        self.assertEqual([x["name"] for x in d["lords"]], ["迪托利希", "蕾达", "凯伊", "赛奥朵拉"])
        # 四大主角均有独立吃饭规划 routePlans，且每桌无凑数、无讨厌
        self.assertEqual(set(d["routePlans"].keys()), {"迪托利希", "蕾达", "凯伊", "赛奥朵拉"})
        for ln in ("迪托利希", "蕾达", "凯伊", "赛奥朵拉"):
            rp = d["routePlans"][ln]
            self.assertEqual(len(rp["dishes"]), 12)
            min_pf = 4 if ln == "迪托利希" else 8
            self.assertGreaterEqual(rp["summary"]["perfectCount"], min_pf, f"{ln}线 perfect 菜数偏低")
            self.assertGreaterEqual(len(rp["roster"]), 40, f"{ln}线名册过少")
            for dish in rp["dishes"]:
                for opt in dish["options"]:
                    self.assertEqual(opt["filler"], [], f"{ln}线 {dish['dish']} 不应有凑数座位")
                    self.assertGreater(min(opt["pref"]), 0, f"{ln}线 {dish['dish']} 不应有讨厌此菜的角色")
        self.assertEqual(d["routePlans"]["凯伊"]["summary"]["perfectCount"], 12)
        self.assertEqual(d["supportSnapshot"]["date"], "2026-12-14")
        by_name = {x["name"]: x for x in d["roster"]}
        self.assertGreaterEqual(len(by_name), 40)
        # 迪线已满足友好度（待招）角色（2026-12-28 班迪兹/穆/莱桑达/奥琳琵娅均已入队）
        for met_name in ("杰斯塔", "索绯雅", "乌修拉", "盖茨", "佩佩"):
            self.assertIn(met_name, by_name)
            self.assertTrue(by_name[met_name]["dietAffinityMet"], f"{met_name} 应标记为迪线友好度已满足")
            self.assertEqual(by_name[met_name]["statusKey"], "met")
        self.assertEqual(by_name["奥琳琵娅"]["statusKey"], "recruited")
        self.assertEqual(by_name["班迪兹"]["statusKey"], "recruited")
        self.assertEqual(by_name["班迪兹"]["currentSupport"], 2)
        self.assertEqual(by_name["穆"]["statusKey"], "recruited")
        self.assertEqual(by_name["穆"]["currentSupport"], 3)
        self.assertEqual(by_name["莱桑达"]["statusKey"], "recruited")
        self.assertEqual(by_name["莱桑达"]["currentSupport"], 3)
        self.assertEqual(by_name["盖茨"]["currentSupport"], 3)
        self.assertEqual(by_name["佩佩"]["currentSupport"], 3)
        # 迪线待刷友好度角色（沙兰/巴卡尼亚 Lv1，丹提/易尼奥尼未满；希蒙与绯亚娜迪线已跳过改单线）
        for todo_name in ("沙兰", "丹提", "巴卡尼亚", "易尼奥尼"):
            self.assertEqual(by_name[todo_name]["statusKey"], "todo")
            self.assertFalse(by_name[todo_name]["dietAffinityMet"])
        for skip_name in ("希蒙", "绯亚娜"):
            self.assertEqual(by_name[skip_name]["statusKey"], "other_route")
            self.assertIn("已跳过", by_name[skip_name]["dietAffinityReason"])
        self.assertEqual(by_name["希蒙"]["currentSupport"], 2)
        self.assertEqual(by_name["沙兰"]["currentSupport"], 1)
        # 蕾达线 2026-12-14 实测：罗蕾塔 Lv3 已达标，绯亚娜 Lv2 待刷，班迪兹/希蒙 Lv1 未满
        leda_by_name = {x["name"]: x for x in d["routePlans"]["蕾达"]["roster"]}
        self.assertEqual(leda_by_name["罗蕾塔"]["statusKey"], "met")
        self.assertEqual(leda_by_name["罗蕾塔"]["currentSupport"], 3)
        self.assertEqual(leda_by_name["绯亚娜"]["statusKey"], "todo")
        self.assertEqual(leda_by_name["绯亚娜"]["currentSupport"], 2)
        self.assertEqual(leda_by_name["希蒙"]["statusKey"], "todo")
        self.assertEqual(leda_by_name["希蒙"]["currentSupport"], 1)
        self.assertEqual(leda_by_name["班迪兹"]["statusKey"], "todo")
        self.assertEqual(leda_by_name["班迪兹"]["currentSupport"], 1)
        # 已入队角色（含新招募的哥莱亚斯/诺克裘拉/班迪兹）
        self.assertEqual(by_name["迪托利希"]["statusKey"], "recruited")
        self.assertEqual(by_name["哥莱亚斯"]["statusKey"], "recruited")
        self.assertEqual(by_name["班迪兹"]["statusKey"], "recruited")



class TestItemsModule(unittest.TestCase):
    def test_parse_materials(self):
        self.assertEqual(
            parse_materials("バクx10,キンバイx3"),
            [{"material": "バク", "qty": 10}, {"material": "キンバイ", "qty": 3}],
        )
        self.assertEqual(
            parse_materials("Paradise Fish ×1"),
            [{"material": "Paradise Fish", "qty": 1}],
        )

    def test_build_items_data_schema_and_reverse_index(self):
        import json as _json
        import re as _re
        d = build_items_data()
        self.assertEqual(d["module"], "items")
        self.assertGreater(d["summary"]["townCount"], 10)
        self.assertGreater(d["summary"]["barterCount"], 5)
        self.assertGreater(d["summary"]["materialCount"], 5)
        self.assertEqual(d["summary"]["ratedWeaponCount"], 38)
        barter_by_cn = {b["cn"]: b for b in d["barter"]}
        self.assertEqual(barter_by_cn["雷电剑"]["weaponTier"], "SS")
        self.assertEqual(barter_by_cn["雷电剑"]["en"], "Levin Sword")
        self.assertTrue(barter_by_cn["雷电剑"]["done"])
        self.assertEqual(barter_by_cn["伏力萨"]["weaponTier"], "S")
        self.assertEqual(barter_by_cn["伏力萨"]["en"], "Flyssa")
        self.assertTrue(barter_by_cn["伏力萨"]["done"])
        self.assertTrue(barter_by_cn["净化剑"]["done"])
        self.assertFalse(barter_by_cn["铁枪"]["done"])
        self.assertTrue(barter_by_cn["巨人戒指"]["done"])
        self.assertIn("王都布雷斯顿", barter_by_cn["达·米纳剑"]["location"])
        self.assertIn("菲那礁岩", barter_by_cn["达·米纳枪"]["location"])
        self.assertIn("海都阿雷库托", barter_by_cn["达·米纳斧"]["location"])
        self.assertIn("黑翼之谷", barter_by_cn["达·米纳弓"]["location"])
        self.assertIn("佐托湖", barter_by_cn["达·米纳手甲"]["location"])
        for dm_cn in ("达·米纳剑", "达·米纳枪", "达·米纳弓", "达·米纳手甲"):
            self.assertIn("优先范达尔商会兑换", barter_by_cn[dm_cn]["note"])
        for mask_cn in ("魅惑面具", "迷人面具", "疯狂面具"):
            self.assertIn(mask_cn, barter_by_cn)
            self.assertIn("黑翼之谷", barter_by_cn[mask_cn]["location"])
            self.assertIn("P0", barter_by_cn[mask_cn]["note"])
        mons = next(t for t in d["towns"] if "蒙斯" in t["cn"])
        silver_sh = next(it for it in mons["items"] if it["cn"] == "银盾")
        self.assertIn("防守+5", silver_sh["note"])
        self.assertIn("P0", silver_sh["note"])
        mats = {m["material"]: m for m in d["materials"]}
        self.assertIn("巴谷", mats)
        self.assertGreaterEqual(mats["巴谷"]["totalUses"], 2)
        self.assertIn("辉光鱼", mats)
        # 全部武器与装备必须有英文名，且整个 items.json 不含任何日文假名
        for w in d["weaponTiers"]["weapons"]:
            self.assertTrue(w.get("en"), f"强榜武器缺少英文名: {w['name']}")
        for t in d["towns"]:
            for it in t["items"]:
                self.assertTrue(it.get("en"), f"商店物品缺少英文名: {it['cn']}")
        kana_hits = _re.findall(r"[\u3040-\u30ff]+", _json.dumps(d, ensure_ascii=False))
        self.assertEqual(kana_hits, [], f"items.json 不应包含任何日文假名: {kana_hits[:10]}")

        # 四源交叉核验：118 条旺达尔商会以物易物全部具备可换章节与主角徽章，且 527 件道具均有独立百科数据
        self.assertEqual(d["schemaVersion"], 3)
        self.assertGreaterEqual(d["summary"]["barterCount"], 110)
        self.assertGreaterEqual(d["summary"]["catalogItemCount"], 520)
        self.assertEqual(d["summary"]["tavernDrinkCount"], 14)
        for b in d["barter"]:
            self.assertTrue(b.get("chapter"), f"以物易物缺少可换章节: {b}")
            self.assertTrue(b.get("heroBadge"), f"以物易物缺少主角标记: {b}")
            self.assertIsInstance(b.get("allHeroes"), bool)
        # 魅惑面具（黑翼之谷）已四源交叉核验为全部主角可换（修正安娜手帖误标赛奥朵拉限定）
        charm = next(b for b in d["barter"] if b["cn"] == "魅惑面具")
        self.assertTrue(charm["allHeroes"])
        self.assertEqual(charm["heroBadge"], "全部主角")
        self.assertIn("安娜手帖", charm["crossVal"])
        # 达·米纳弓（黑翼之谷）与帝都12章版分列：野外版仅迪/蕾，第12章帝都版全部主角
        dm_bows = [b for b in d["barter"] if b["cn"] == "达·米纳弓"]
        self.assertEqual(len(dm_bows), 2)
        bow_wild = next(b for b in dm_bows if b["placeCn"] == "黑翼之谷")
        bow_cap = next(b for b in dm_bows if b["placeCn"] == "帝都鞑古席翁")
        self.assertFalse(bow_wild["allHeroes"])
        self.assertEqual(bow_wild["heroBadge"], "仅迪 / 蕾")
        self.assertTrue(bow_cap["allHeroes"])
        self.assertIn("第12章", bow_cap["chapter"])
        # 佳兰独立道具百科应同时包含：商会兑换(档案Γ)、招募(穆)、第3部重建与地图采集点
        cat_by_name = {it["name"]: it for it in d["itemsCatalog"]}
        jialan = cat_by_name["佳兰"]
        self.assertTrue(any(x["targetName"] == "档案Γ" for x in jialan["uses"]["barterFor"]))
        self.assertTrue(any(x.get("char") == "穆" for x in jialan["uses"]["quests"]))
        self.assertGreaterEqual(len(jialan["uses"]["rebuild"]), 1)
        self.assertGreaterEqual(len(jialan["obtain"]["map"]), 3)
        self.assertIn("黑翼之谷", d["placeUrls"])

        # 新增：placeMeta 完整坐标索引 + 全部获取渠道章节非空 + 武器兵种特攻交叉核验
        pm = d.get("placeMeta") or {}
        self.assertGreaterEqual(len(pm), 300)
        for sample_pl in ("菲那渔村", "城塞都市蒙思", "黑翼之谷", "涅梅亚大洞窟", "瓦卢哈拉矿山"):
            self.assertIn(sample_pl, pm)
            self.assertIsInstance(pm[sample_pl]["x"], (int, float))
            self.assertIsInstance(pm[sample_pl]["y"], (int, float))
        eff_defs = {e["key"]: e for e in (d.get("effectivenessDefs") or [])}
        self.assertEqual(eff_defs["cavalry"]["count"], 29)
        self.assertEqual(eff_defs["armored"]["count"], 6)
        self.assertEqual(eff_defs["flying"]["count"], 16)
        self.assertEqual(eff_defs["beast"]["count"], 1)
        self.assertEqual(eff_defs["noboon"]["count"], 1)
        self.assertEqual(cat_by_name["战锤"]["effectiveness"][0]["tier"], "effplus")
        self.assertEqual(len(cat_by_name["斧枪"]["effectiveness"]), 2)
        cat_ids = {it["id"] for it in d["itemsCatalog"]}
        for w in d["weaponTiers"]["weapons"]:
            self.assertIn(w.get("itemId"), cat_ids, f"评级武器 {w['name']} 未关联到 itemsCatalog")
        for it in d["itemsCatalog"]:
            obt = it.get("obtain") or {}
            for ch_key in ("barter", "tavern", "shops", "map", "dungeons", "quests", "joinEquip"):
                for row in obt.get(ch_key) or []:
                    self.assertTrue(row.get("chapter"), f"{it['name']} obtain.{ch_key} 缺少获取章节: {row}")


class TestRouteConfigAndBugfixes(unittest.TestCase):
    def test_route_config_loaded_from_json(self):
        cfg = load_route_config()
        self.assertEqual(cfg.order, R.ORDER)
        self.assertEqual(cfg.p0, R.P0)
        self.assertEqual(cfg.p2, R.P2)
        self.assertEqual(cfg.renown, R.RENOWN)
        for n in cfg.order:
            self.assertIn("平民", cfg.owned[n])

    def test_make_options_train_true_does_not_short_circuit_on_train_case(self):
        for name in ("奇洛伊卡", "努蒂奴", "乌尔坦德"):
            p = make_options.planner(name, R.TARGET[name], True)
            remaining_gaps = {c: r for c, r in p.exam_req.items() if r[1] > 0}
            self.assertEqual(remaining_gaps, {}, f"{name} train=True still had untrained skill gaps")

    def test_web_only_build_is_decoupled_from_data(self):
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            copied = build_site.build_web(out_dir)
            self.assertIn("index.html", copied)
            self.assertIn("styles.css", copied)
            self.assertIn("manifest.webmanifest", copied)
            self.assertIn("sw.js", copied)
            self.assertIn("sw-assets.js", copied)
            self.assertFalse((out_dir / "data").exists())
            html = (out_dir / "index.html").read_text(encoding="utf-8")
            self.assertIn("<!DOCTYPE html>", html)
            self.assertNotIn("/*ROUTE_DATA*/", html)
            self.assertIn('rel="manifest"', html)
            sw_assets = (out_dir / "sw-assets.js").read_text(encoding="utf-8")
            self.assertIn("self.__FE_SW_MANIFEST__", sw_assets)
            self.assertIn("./js/core/offline_logic.js", sw_assets)
            self.assertIn("./assets/world_map.jpg", sw_assets)
            # 当 data/*.json 存在时，write_sw_assets_manifest 应包含全部模块 JSON 并在内容变化时变更版本指纹
            (out_dir / "data").mkdir()
            (out_dir / "data" / "manifest.json").write_text('{"v":1}', encoding="utf-8")
            (out_dir / "data" / "route.json").write_text('{"a":1}', encoding="utf-8")
            m1 = build_site.write_sw_assets_manifest(out_dir)
            self.assertIn("./data/manifest.json", m1["dataAssets"])
            self.assertIn("./data/route.json", m1["dataAssets"])
            (out_dir / "data" / "route.json").write_text('{"a":2}', encoding="utf-8")
            m2 = build_site.write_sw_assets_manifest(out_dir)
            self.assertNotEqual(m1["version"], m2["version"], "数据变更时 sw-assets.js 版本指纹必须变化")


class TestClassesModule(unittest.TestCase):
    def test_build_classes_data_schema_and_tiers(self):
        d = build_classes_data()
        self.assertEqual(d["module"], "classes")
        self.assertEqual(d["schemaVersion"], 3)
        self.assertEqual(d["defaultMountSelection"]["owner"], "伊欧")
        self.assertEqual(d["defaultMountSelection"]["mountName"], "罗西南")
        self.assertEqual(d["defaultMountSelection"]["bondLevel"], 5)
        self.assertEqual(d["tierOrder"], ["基础", "初级", "中级", "上级", "最上级", "神将"])
        self.assertEqual(d["summary"]["classCount"], 60)
        self.assertEqual(d["summary"]["tierCounts"]["初级"], 5)
        self.assertEqual(d["summary"]["tierCounts"]["中级"], 12)
        self.assertTrue(all(len(c["usableSkills"]) >= 1 for c in d["classes"]))
        # 验证按阶级顺序排列，并计算优势/劣势属性
        tier_indices = [d["tierOrder"].index(c["tier"]) for c in d["classes"]]
        self.assertEqual(tier_indices, sorted(tier_indices))
        by_cls = {c["name"]: c for c in d["classes"]}
        self.assertEqual(by_cls["战车兵"]["mountType"], "马")
        self.assertEqual(by_cls["战车兵"]["mountMultiplier"], 2)
        self.assertEqual(by_cls["轻骑兵"]["mountMultiplier"], 1)
        self.assertIn("防", by_cls["重装步兵"]["advantageStats"])
        self.assertIn("力", by_cls["重装步兵"]["advantageStats"])
        self.assertIn("魔防", by_cls["重装步兵"]["disadvantageStats"])
        self.assertIn("魔", by_cls["萨满巫师"]["advantageStats"])
        self.assertIn("防", by_cls["萨满巫师"]["disadvantageStats"])
        # 全 60 职业均应有官方英文名
        self.assertEqual([c["name"] for c in d["classes"] if not (c.get("enName") or "").strip()], [])
        self.assertEqual(by_cls["剑客"]["enName"], "Myrmidon")
        self.assertEqual(by_cls["圣转神将"]["enName"], "The Avatar")

    def test_route_proposals_include_9stat_diffs_and_defaults(self):
        from modules.route.choice_builder import build_route_proposals
        props = build_route_proposals()
        self.assertEqual(len(props), 11)
        # 严格按 当前主角 -> P(P0>P1>P2>P3) -> 综合强度(SS~D) -> 名字(拼音) 排序；原 P1 拆为 P1/P2，原 P2 下移为 P3
        self.assertEqual(
            [p["name"] for p in props],
            ["迪托利希", "艾丝梅拉尔达", "米迦艾拉", "法毕欧", "哥莱亚斯", "奇洛伊卡", "诺克裘拉", "努蒂奴", "杨界", "乌尔坦德", "伊欧"],
        )
        by_name = {p["name"]: p for p in props}
        self.assertEqual(by_name["伊欧"]["tier"], "P3")
        self.assertEqual(by_name["乌尔坦德"]["tier"], "P3")
        self.assertEqual(by_name["伊欧"]["strengthTier"], "B")
        self.assertEqual(by_name["迪托利希"]["strengthTier"], "S")
        self.assertEqual(by_name["法毕欧"]["tier"], "P1")
        self.assertEqual(by_name["哥莱亚斯"]["tier"], "P1")
        self.assertEqual(by_name["奇洛伊卡"]["tier"], "P1")
        self.assertEqual(by_name["诺克裘拉"]["tier"], "P2")
        self.assertEqual(by_name["努蒂奴"]["tier"], "P2")
        self.assertEqual(by_name["杨界"]["tier"], "P2")
        self.assertEqual(by_name["迪托利希"]["redditTier"], "S+")
        self.assertIsNone(by_name["迪托利希"]["redditRank"])
        self.assertEqual(by_name["奇洛伊卡"]["redditTier"], "A")
        self.assertEqual(by_name["努蒂奴"]["redditTier"], "C")
        # P1 新增 <=10 分跳过/考试窗口后，法毕欧/哥莱亚斯在 #mine 出现两阶段候选（pending）；杨界已确认 S6 Lv32 考弓箭手（old_baseline）；其余人新旧一致或已确认默认
        for p in props:
            if p["name"] in ("法毕欧", "哥莱亚斯"):
                self.assertEqual(p["status"], "pending", f"{p['name']} 新 P1 窗口应提供待确认对比选项")
            elif p["name"] in ("诺克裘拉", "米迦艾拉"):
                self.assertIn(p["status"], ("identical", "confirmed_default"))
                self.assertEqual(p["defaultPick"], "new_best")
            elif p["name"] == "杨界":
                self.assertEqual(p["status"], "confirmed_default")
                self.assertEqual(p["defaultPick"], "old_baseline")
            elif p["name"] == "努蒂奴":
                self.assertIn(p["status"], ("identical", "confirmed_default"))
                self.assertIn(p["defaultPick"], ("old_baseline", "new_best"))
            else:
                self.assertEqual(p["status"], "identical", f"{p['name']} 应已新旧一致")
                self.assertEqual(p["defaultPick"], "new_best", f"{p['name']} 应默认确认 new_best")
        self.assertEqual(by_name["迪托利希"]["options"][0]["title"], "Lv36 考侍道")
        self.assertEqual(by_name["艾丝梅拉尔达"]["options"][0]["title"], "Lv29 考重装步兵 + 跳过 3 次")
        self.assertEqual(by_name["米迦艾拉"]["options"][0]["title"], "Lv29 考弓箭手 + 跳过 1 次")
        self.assertEqual(by_name["奇洛伊卡"]["options"][0]["title"], "Lv25 考战车兵 + 跳过 3 次")
        self.assertEqual(by_name["诺克裘拉"]["options"][0]["title"], "不考新职业")
        self.assertEqual(by_name["伊欧"]["options"][0]["title"], "Lv27 考恶棍")
        self.assertEqual(by_name["杨界"]["options"][0]["title"], "Lv32 考弓箭手")
        self.assertEqual(by_name["杨界"]["options"][1]["title"], "Lv27 考弓箭手")
        self.assertIn("考斗士", by_name["法毕欧"]["options"][0]["title"])
        self.assertEqual(by_name["乌尔坦德"]["options"][0]["title"], "不考新职业")
        self.assertEqual(by_name["努蒂奴"]["options"][0]["title"], "Lv21 考轻骑兵 + 跳过 1 次")
        self.assertIn("Lv31 考士兵", by_name["哥莱亚斯"]["options"][0]["title"])
        self.assertEqual(len(by_name["努蒂奴"]["options"][0]["diffVsBaseline"]["statDiff"]), 9)
        # 直接校验 _exam_skill_details：shot_1228 艾丝梅拉尔达 格斗术已升至 D（32% -> 练 1 段 D→D+ 50%）与 努蒂奴 Lv16 已练满技能（斧 C + 重装 E+ -> 8%）
        from modules.route.choice_builder import _exam_skill_details
        from modules.route.two_stage_planner import prepare_goal_first_planner
        p_es, _ = prepare_goal_first_planner("艾丝梅拉尔达")
        brawler_sk = _exam_skill_details(p_es, "斗拳手", 26, roll=45.60)
        self.assertEqual(brawler_sk["curPct"], 32)
        self.assertEqual(brawler_sk["minTrainRanks"], 1)
        self.assertEqual(brawler_sk["minPassPct"], 50)
        self.assertIn("格斗术 D→D+", brawler_sk["minReqText"])
        self.assertIn("格斗术 D（要求 C，差2段）", brawler_sk["skillSummary"])
        p_nu, _ = prepare_goal_first_planner("努蒂奴")
        armor_sk = _exam_skill_details(p_nu, "重装步兵", 16, roll=7.31)
        self.assertEqual(armor_sk["curPct"], 8)
        self.assertEqual(armor_sk["minTrainRanks"], 0)


class TestSkillsModule(unittest.TestCase):
    def test_build_skills_data_completeness_and_scopes(self):
        from modules.skills.service import build_skills_data
        d = build_skills_data()
        self.assertGreater(d["summary"]["skillCount"], 500)
        self.assertEqual(d["summary"]["charCount"], 63)
        self.assertEqual(d["summary"]["recruitedCount"], 15)
        by_name = {s["name"]: s for s in d["skills"]}
        self.assertEqual(by_name["传送"]["rating"], "S")
        self.assertEqual(by_name["体格+"]["rating"], "S")
        # 体格/体格+、步行移动术/+、计略达人、7 系 S+ 奥妙及马术/飞行术全 5 项均为全员通用熟练度特技（common_rank）
        self.assertEqual(by_name["体格"]["scope"], "common_rank")
        self.assertIn("全员通用", by_name["体格"]["scopeLabel"])
        self.assertEqual(len(by_name["体格"]["classSources"]), 0)
        self.assertEqual(by_name["体格"]["ownerCount"], 63)
        self.assertEqual(by_name["体格+"]["ownerCount"], 63)
        for univ_nm in ("骑士的感觉", "骑士先阵", "骑兵移动术", "骑士先阵+", "骑兵移动术+",
                        "判读风向", "高速飞行术", "飞行战斗术", "高速飞行术+", "飞行战斗术+"):
            self.assertEqual(by_name[univ_nm]["scope"], "common_rank", f"{univ_nm} 应为 common_rank")
            self.assertEqual(by_name[univ_nm]["ownerCount"], 59, f"{univ_nm} 应为 59 名可骑乘角色通用")
        self.assertEqual(by_name["传送"]["scope"], "common_learn")
        self.assertIn("角色表限定", by_name["传送"]["scopeLabel"])
        self.assertEqual(by_name["秘传·落燕+"]["scope"], "unique")
        self.assertEqual(by_name["秘传·落燕+"]["charSources"][0]["char"], "迪托利希")
        self.assertEqual(by_name["大反击"]["scope"], "common_class")
        self.assertIn("全员通用", by_name["大反击"]["scopeLabel"])
        self.assertEqual(by_name["大反击"]["classSources"][0]["cls"], "重装步兵")
        # 生效兵种限制校验：严格区分自身兵种条件（如 [Armored]）与对敌特攻/通用重装术习得（如体格）
        self.assertEqual(by_name["重装移动术+1"]["unitTypes"], ["重装"])
        self.assertEqual(by_name["步行再移动"]["unitTypes"], ["步兵"])
        self.assertEqual(by_name["骑兵移动术+"]["unitTypes"], ["骑兵"])
        self.assertEqual(by_name["与爱马连携"]["unitTypes"], ["骑兵"])
        self.assertEqual(by_name["高速飞行术+"]["unitTypes"], ["飞行"])
        self.assertEqual(by_name["乘降术"]["unitTypes"], ["仅限本职业"])
        self.assertEqual(by_name["体格+"]["unitTypes"], [])
        self.assertEqual(by_name["穿铠"]["unitTypes"], [])
        utc = d["summary"]["unitTypeCounts"]
        self.assertGreaterEqual(utc["重装"], 15)
        self.assertGreaterEqual(utc["步兵"], 25)
        self.assertGreaterEqual(utc["骑兵"], 7)
        self.assertGreaterEqual(utc["飞行"], 4)
        self.assertGreaterEqual(utc["仅限本职业"], 45)
        # 角色表已招 12 人排在最前面，且全部 63 人均配有 SS~D 综合强度评级
        self.assertTrue(all(c["recruited"] for c in d["characters"][:9]))
        valid_tiers = {"SS", "S", "A", "B", "C", "D"}
        self.assertTrue(all(c["strengthTier"] in valid_tiers for c in d["characters"]))
        c_by_name = {c["name"]: c for c in d["characters"]}
        self.assertEqual(c_by_name["迪托利希"]["strengthTier"], "S")
        self.assertEqual(c_by_name["救世主"]["strengthTier"], "SS")
        self.assertEqual(c_by_name["蕾达"]["strengthTier"], "SS")
        self.assertEqual(c_by_name["伊欧"]["strengthTier"], "B")
        self.assertEqual(c_by_name["伊欧"]["dietrichPriority"], "P3")
        # 露露蒂雅（Ludia）须含完整马术 D~S+（5 项）与飞行术 D~S+（5 项），且接入 fireemblem.top 迪线名声 9 与入队装备
        ludia = c_by_name["露露蒂雅"]
        self.assertEqual(
            [(x["rank"], x["name"]) for x in ludia["matrix"]["马术"]],
            [("D", "骑士的感觉"), ("C+", "骑士先阵"), ("A", "骑兵移动术"), ("S", "骑士先阵+"), ("S+", "骑兵移动术+")],
        )
        self.assertEqual(
            [(x["rank"], x["name"]) for x in ludia["matrix"]["飞行术"]],
            [("D", "判读风向"), ("C+", "高速飞行术"), ("A", "飞行战斗术"), ("S", "高速飞行术+"), ("S+", "飞行战斗术+")],
        )
        self.assertTrue(all(x["universal"] for x in ludia["matrix"]["马术"] + ludia["matrix"]["飞行术"]))
        self.assertEqual(ludia["recruitRoutes"]["迪托利希"]["renown"], 9)
        self.assertTrue(any(e["item"] == "铁剑" for e in ludia["joinEquipment"]))
        self.assertTrue(any(e["item"] == "铁枪" for e in c_by_name["莱桑达"]["joinEquipment"]))
        # 无法骑乘/锁定步兵的 4 位角色不应拥有马术/飞行术特技
        for nm in ("哥莱亚斯", "欧露赫露", "塔霍尼雅", "库拉普卡"):
            self.assertTrue(c_by_name[nm]["mountRestricted"], f"{nm} 应标记 mountRestricted")
            self.assertNotIn("马术", c_by_name[nm]["matrix"])
            self.assertNotIn("飞行术", c_by_name[nm]["matrix"])
        # 全量技能均应有非空中文效果与官方英文名，全 63 角色均应有官方英文名，不含占位血印「（隐藏）」，且每条技能角色来源不重复
        self.assertEqual([s["name"] for s in d["skills"] if not (s.get("effect") or "").strip()], [])
        self.assertEqual([s["name"] for s in d["skills"] if not (s.get("enName") or "").strip()], [])
        self.assertEqual([c["name"] for c in d["characters"] if not (c.get("enName") or "").strip()], [])
        self.assertEqual(by_name["永远之天冠"]["enName"], "Diadem of the Endless")
        self.assertNotIn("（隐藏）", by_name)
        for s in d["skills"]:
            chars_seen = [cs["char"] for cs in (s.get("charSources") or [])]
            self.assertEqual(len(chars_seen), len(set(chars_seen)), f"技能 {s['name']} 存在重复角色来源")
        # 全 63 位角色均含 9 项个人成长率，50 位四线角色含完整 4 条主角线招募条件，其余 13 位含后篇/隐藏加入说明
        self.assertEqual(d["recruitRouteKeys"], ["凯伊", "迪托利希", "赛奥朵拉", "蕾达"])
        g_keys = {"hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"}
        for ch in d["characters"]:
            self.assertEqual(set((ch.get("growth") or {}).keys()), g_keys, f"{ch['name']} 缺少 9 项成长率")
            self.assertGreater(ch["growthTotal"], 0, f"{ch['name']} 成长合计应 > 0")
            if ch.get("recruitRoutes"):
                self.assertEqual(set(ch["recruitRoutes"].keys()), {"凯伊", "迪托利希", "赛奥朵拉", "蕾达"})
            else:
                self.assertTrue((ch.get("recruitNote") or "").strip(), f"{ch['name']} 既无四线招募表也无后篇加入说明")
        self.assertEqual(sum(1 for ch in d["characters"] if ch.get("recruitRoutes")), 50)
        self.assertEqual(c_by_name["迪托利希"]["growth"]["spd"], 50)
        self.assertEqual(c_by_name["杨界"]["growth"]["str"], 35)

        # 全角色招募任务详情核验：全部 26 名含任务/外传/隐藏支线/剧情战角色均有结构化 recruitQuests，
        # 每条目的地均附已校验 fireemblem.top/maps 深链且零日文假名
        self.assertEqual(d["recruitQuestsMeta"]["charCount"], 26)
        self.assertGreaterEqual(d["recruitQuestsMeta"]["questCount"], 32)
        jester_qs = c_by_name["杰斯塔"]["recruitQuests"]
        self.assertEqual([q["title"] for q in jester_qs], ["杰斯塔的要求", "杰斯塔的要求2", "杰斯塔的要求3"])
        self.assertTrue(all(q["needBattle"] is True for q in jester_qs))
        self.assertEqual([dest["place"] for dest in jester_qs[1]["destinations"]], ["塞多堡垒", "瓦卢哈拉矿山"])
        olympia_qs = c_by_name["奥琳琵娅"]["recruitQuests"]
        self.assertEqual(len(olympia_qs), 3)
        self.assertIs(olympia_qs[0]["needBattle"], False)
        self.assertIs(olympia_qs[1]["needBattle"], False)
        self.assertEqual(olympia_qs[2]["needBattle"], "route_varies")
        self.assertEqual([dest["place"] for dest in olympia_qs[1]["destinations"]], ["拜纳绿洲", "克利提奥斯平原"])
        self.assertEqual([dest["place"] for dest in olympia_qs[2]["destinations"]], ["碧晶洞穴", "瓦卢哈拉矿山"])
        # 已核实修正：迪雅各全 4 线均须欧露赫露外传、伊欧凯伊篇 4000G、露露蒂雅迪线名声 9、沙兰蕾线名声 8、盛托利翁救援战
        for rt in ("凯伊", "迪托利希", "赛奥朵拉", "蕾达"):
            self.assertIn("欧露赫露外传", c_by_name["迪雅各"]["recruitRoutes"][rt]["condition"])
        self.assertEqual(c_by_name["伊欧"]["recruitRoutes"]["凯伊"]["condition"], "支付4000G")
        self.assertEqual(c_by_name["沙兰"]["recruitRoutes"]["蕾达"]["renown"], 8)
        self.assertIn("迪托利希外传", c_by_name["法毕欧"]["recruitRoutes"]["蕾达"]["condition"])
        self.assertEqual(c_by_name["盛托利翁"]["recruitQuests"][0]["destinations"][0]["place"], "埃利萨岭")
        self.assertIs(c_by_name["盛托利翁"]["recruitQuests"][0]["needBattle"], True)
        self.assertEqual(len(c_by_name["齐利科"]["recruitQuests"]), 2)
        self.assertEqual(len(c_by_name["内森"]["recruitQuests"]), 2)
        self.assertEqual([dest["place"] for dest in c_by_name["西提司"]["recruitQuests"][0]["destinations"]], ["欧加斯山道", "乌拉诺司山"])
        self.assertEqual([dest["place"] for dest in c_by_name["西洛可"]["recruitQuests"][0]["destinations"]], ["亚特拉山顶", "秘奥祭坛"])
        import json as _json, re as _re
        for ch in d["characters"]:
            for rq in ch.get("recruitQuests") or []:
                self.assertTrue(rq["acceptAt"], f"{ch['name']} {rq['title']} 缺少接取位置")
                self.assertTrue(rq["battleLabel"], f"{ch['name']} {rq['title']} 缺少是否战斗标签")
                self.assertTrue(rq["destinations"], f"{ch['name']} {rq['title']} 缺少目的地")
                for dest in rq["destinations"]:
                    self.assertTrue(
                        str(dest.get("feMapUrl") or "").startswith("https://fireemblem.top/maps?"),
                        f"{ch['name']} {rq['title']} {dest.get('place')} 缺少 fireemblem.top/maps 定位链接",
                    )
        rq_payload = [ch.get("recruitQuests") or [] for ch in d["characters"]] + [d.get("recruitQuestsMeta")]
        kana_hits = _re.findall(r"[\u3040-\u30ff]+", _json.dumps(rq_payload, ensure_ascii=False))
        self.assertEqual(kana_hits, [], f"recruitQuests 不应包含日文假名: {kana_hits[:10]}")
        self.assertEqual(c_by_name["杨界"]["growthTotal"], 330)
        self.assertEqual(c_by_name["乌尔坦德"]["recruitRoutes"]["迪托利希"]["renown"], 5)
        self.assertIn("乌尔坦德的委托", c_by_name["乌尔坦德"]["recruitRoutes"]["迪托利希"]["condition"])

    def test_sqlite_db_structured_search(self):
        import sqlite3
        import tempfile
        from pathlib import Path
        from modules.db.build_db import build_sqlite_db

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "fefw.db"
            counts = build_sqlite_db(db_path)
            self.assertGreaterEqual(counts["characters"], 63)
            self.assertGreaterEqual(counts["character_recruitment"], 250)
            self.assertGreater(counts["character_join_equipment"], 300)
            conn = sqlite3.connect(str(db_path))
            # SQL 查询：迪线所有入队自带铁枪的角色（含名声门槛）
            rows = conn.execute(
                """
                SELECT DISTINCT e.char_name, r.renown
                FROM character_join_equipment e
                JOIN character_recruitment r ON r.char_name = e.char_name AND r.route = '迪托利希'
                WHERE e.item_name = '铁枪'
                ORDER BY COALESCE(r.renown, 0), e.char_name
                """
            ).fetchall()
            conn.close()
            names = {r[0] for r in rows}
            self.assertTrue({"伊欧", "莱桑达", "亚历珊德拉", "卡塔妮雅", "妮涅", "罗蕾塔", "盖茨", "艾丝梅拉尔达"} <= names)


class TestExploreModule(unittest.TestCase):
    def test_build_explore_data_priorities_and_spots(self):
        from modules.explore.service import build_explore_data
        d = build_explore_data()
        self.assertEqual(d["module"], "explore")
        self.assertEqual(d["defaultRoute"], "dietrich")
        self.assertIn("dietrich", d["routes"])
        # 验证基于 2026-12-12 实机商会/背包快照与招募素材（穆=佳兰×3）重整的优先级
        bs = d["barterSummary"]
        by_entry = {(e["item"], e["place"]): e for e in bs["entries"]}
        self.assertEqual(by_entry[("雷电剑", "帝都鞑古席翁")]["weaponTier"], "SS")
        self.assertTrue(by_entry[("雷电剑", "帝都鞑古席翁")]["done"])
        self.assertEqual(by_entry[("雷电剑", "帝都鞑古席翁")]["priority"], "—")
        self.assertEqual(by_entry[("伏力萨", "帝都鞑古席翁")]["weaponTier"], "S")
        self.assertTrue(by_entry[("伏力萨", "帝都鞑古席翁")]["done"])
        self.assertTrue(by_entry[("净化剑", "帝都鞑古席翁")]["done"])
        self.assertEqual(by_entry[("屠马弓", "帝都鞑古席翁")]["weaponTier"], "S")
        self.assertTrue(by_entry[("屠马弓", "帝都鞑古席翁")]["done"])
        self.assertEqual(by_entry[("屠马弓", "帝都鞑古席翁")]["priority"], "—")
        self.assertEqual(by_entry[("战锤", "帝都鞑古席翁")]["priority"], "P0")
        self.assertEqual(by_entry[("战锤", "帝都鞑古席翁")]["weaponTier"], "S")
        self.assertTrue(by_entry[("战锤", "帝都鞑古席翁")]["canExchangeNow"])
        self.assertEqual(by_entry[("封魔盾", "帝都鞑古席翁")]["priority"], "P0")
        self.assertFalse(by_entry[("封魔盾", "帝都鞑古席翁")]["canExchangeNow"])
        self.assertTrue(by_entry[("招募·穆", "帝都鞑古席翁")]["done"])
        self.assertEqual(by_entry[("招募·穆", "帝都鞑古席翁")]["priority"], "—")
        self.assertFalse(by_entry[("招募·穆", "帝都鞑古席翁")]["canExchangeNow"])
        self.assertEqual(by_entry[("达·米纳手甲", "佐托湖")]["priority"], "P1")
        self.assertEqual(by_entry[("达·米纳手甲", "佐托湖")]["weaponTier"], "A")
        self.assertEqual(by_entry[("达·米纳剑", "王都布雷斯顿")]["priority"], "P1")
        self.assertEqual(by_entry[("达·米纳枪", "菲那礁岩")]["priority"], "P1")
        self.assertEqual(by_entry[("达·米纳弓", "黑翼之谷")]["priority"], "P1")
        self.assertEqual(by_entry[("达·米纳盾", "戈拉草原带")]["priority"], "P1")
        for mask_nm in ("魅惑面具", "迷人面具", "疯狂面具"):
            self.assertEqual(by_entry[(mask_nm, "黑翼之谷")]["priority"], "P0", f"{mask_nm} 应为 P0")
        self.assertTrue(by_entry[("魅惑面具", "黑翼之谷")]["canExchangeNow"])
        self.assertFalse(by_entry[("铁枪", "帝都鞑古席翁")]["done"])
        self.assertEqual(by_entry[("铁枪", "帝都鞑古席翁")]["priority"], "P2")
        self.assertTrue(by_entry[("风来宝珠", "佩鲁萨海岬")]["canExchangeNow"])
        self.assertTrue(by_entry[("达·米纳斧", "海都阿雷库托")]["done"])
        self.assertEqual(by_entry[("达·米纳斧", "海都阿雷库托")]["priority"], "—")
        self.assertTrue(by_entry[("祝胜宝珠", "戈拉草原带")]["done"])
        self.assertTrue(by_entry[("必圣宝珠", "佐托湖")]["done"])
        self.assertEqual(by_entry[("青津吉（材料）", "桑塔纳桥")]["priority"], "P2")
        self.assertTrue(by_entry[("巨人戒指", "海都阿雷库托")]["done"])
        # 通用不变量：未换完且所有材料 lack==0 时 canExchangeNow 必须为 True，否则为 False
        for e in bs["entries"]:
            expected_now = (not e["done"]) and all(c["lack"] == 0 for c in e["cost"])
            self.assertEqual(e["canExchangeNow"], expected_now, f"{e['item']}({e['place']}) canExchangeNow 判定不一致")

        dt = d["routes"]["dietrich"]
        self.assertGreater(dt["summary"]["totalSpots"], 150)
        self.assertGreater(dt["summary"]["tierCounts"]["P0"], 30)
        by_name = {s["name"]: s for s in dt["spots"]}
        self.assertEqual(by_name["亚特拉山顶"]["priority"], "P0")
        self.assertIn("奥利哈钢", by_name["亚特拉山顶"]["highlights"])
        self.assertEqual(by_name["帝都鞑古席翁（范达尔商会）"]["highlights"][:3], ["战锤", "封魔盾", "档案B（史莱姆B）"])
        self.assertEqual(by_name["黑翼之谷（范达尔商会）"]["priority"], "P0")
        self.assertIn("魅惑面具", by_name["黑翼之谷（范达尔商会）"]["highlights"])
        self.assertEqual(by_name["王都布雷斯顿（范达尔商会）"]["priority"], "P1")
        # 雷电剑已换，达玛先海岬保持 P2；挪亚果 0/1（封魔盾第2面）继续点亮观日岭为 P0；2026-12-22 穆已招且佳兰余 1/1 够档案Γ，巨人之丘等佳兰点降为非 P0
        self.assertEqual(by_name["达玛先海岬"]["priority"], "P2")
        self.assertFalse(by_name["达玛先海岬"]["hasBarterLack"])
        self.assertEqual(by_name["观日岭"]["priority"], "P0")
        self.assertTrue(by_name["观日岭"]["hasBarterLack"])
        for jialan_spot in ("巨人之丘", "奥加斯山道", "不归之森"):
            self.assertEqual(by_name[jialan_spot]["priority"], "P2", f"穆已招且佳兰 1/1 够档案Γ，{jialan_spot} 不应再抢占 P0")
            self.assertFalse(by_name[jialan_spot]["hasBarterLack"])
        # 屠马弓已换完，阳光花园不再为 P0（现仅因 P1 达·米纳弓菱花缺口亮 P1）
        self.assertEqual(by_name["阳光花园"]["priority"], "P1")
        # 迷宫宝箱 S 级武器猎兽弓同步升为 P0
        self.assertEqual(by_name["迦连堡垒残迹"]["priority"], "P0")
        # 巨人戒指已换完且辉光鱼 2/1 已够招募妮涅，布隆提斯湖保持 P2
        self.assertEqual(by_name["布隆提斯湖"]["priority"], "P2")
        self.assertTrue(by_name["亚特拉山顶"]["nearestStation"])
        self.assertTrue(
            by_name["亚特拉山顶"]["feMapUrl"].startswith("https://fireemblem.top/maps?chapter="),
            f"探索点位外链应指向 fireemblem.top/maps: {by_name['亚特拉山顶'].get('feMapUrl')}",
        )
        self.assertTrue(
            all("fire-emblem-fw.site/map.html" not in str(s.get("feMapUrl") or "") and "fwMapUrl" not in s for s in dt["spots"]),
            "探索点位不得残留 fire-emblem-fw.site 地图链接",
        )
        pi = d.get("placeIndex") or []
        self.assertGreaterEqual(len(pi), 280, "placeIndex 应覆盖全图 280+ 地标供描述自动双链与缩略图使用")
        pi_by_name = {p["name"]: p for p in pi}
        for must_pl in ("帝都鞑古席翁", "马兹神殿 主殿", "费扎恩关", "后山道", "奥加斯山道", "不归之森", "拜纳绿洲", "塔尔伯斯南道", "凯隆站", "碧晶洞穴", "巨人之丘", "封咒祭坛", "乌尔卡站"):
            self.assertIn(must_pl, pi_by_name, f"placeIndex 缺失关键地点: {must_pl}")
            self.assertGreater(pi_by_name[must_pl]["x"], 0)
            self.assertGreater(pi_by_name[must_pl]["y"], 0)
            self.assertTrue(pi_by_name[must_pl]["feMapUrl"].startswith("https://fireemblem.top/maps"))

        # 验证当前章节具体规划（文字版 + 地图版）数据完整性、实时招募联动与零日文假名展示文案
        import re as _re
        cp = d.get("chapterPlan")
        self.assertIsInstance(cp, dict, "explore.json 应包含 chapterPlan 字段")
        self.assertEqual(cp["id"], "dietrich_p1_ch9")
        self.assertEqual(len(cp["mapNodes"]), 21)
        self.assertGreaterEqual(len(cp["routeSegments"]), 16)
        self.assertGreaterEqual(len(cp.get("trips") or []), 7)
        self.assertEqual(sum(int(t.get("estTurns") or 0) for t in cp["trips"]), cp["freeTurns"])
        t1 = next(t for t in cp["trips"] if t["id"] == "trip_1_west")
        t1_txt = json.dumps(t1, ensure_ascii=False)
        for desert_spot in ("索尔特北关", "塔尔伯斯南道", "沙虫之巢", "拜纳绿洲", "凯隆站"):
            self.assertIn(desert_spot, t1_txt, f"第 1 趟应走南路索尔特北关→塔尔伯斯南道入沙开拜纳并经凯隆站回城: {desert_spot}")
        self.assertEqual(
            [w["name"] for w in t1["stageRoute"]["waypoints"][:5]],
            ["帝都鞑古席翁", "索尔特南关", "索尔特北关", "塔尔伯斯南道", "沙虫之巢"],
        )
        mul = cp.get("mapUnlockRules") or {}
        self.assertEqual((mul.get("movementRules") or {}).get("normalRoad", {}).get("tilesPerTurn"), 3)
        self.assertEqual((mul.get("movementRules") or {}).get("desertOneWay", {}).get("tilesPerTurn"), 1)
        self.assertFalse((mul.get("explorationLogic") or {}).get("deployToSearch", {}).get("canDiscoverHidden", True))
        self.assertTrue(all(s.get("travelMode") in ("teleport", "carriage", "walk") and s.get("tripId") for s in cp["routeSegments"]))
        self.assertIsNone(
            _re.search(r"神道之门\s*[→\->传]+\s*(卡拉|芙托娜|柯雷尔|茱拉|史米尔诺斯|欧若拉)", json.dumps(cp, ensure_ascii=False)),
            "第 1 部迪线仅开放马兹神道之门，禁止误写其他神殿神道之门传送",
        )
        self.assertEqual(d.get("shotKey"), "shot_1228", "explore.json 应透传当前 shotKey 供前端首屏检测快照推进")
        self.assertRegex(str(d.get("exploreSnapshotKey") or ""), r"^2026-12-27:[0-9a-f]{10}$", "explore.json 应生成确定性 exploreSnapshotKey")
        nodes_by_id = {n["id"]: n for n in cp["mapNodes"]}
        self.assertTrue(nodes_by_id["ch9_dione"]["defaultDone"], "已完成的迪欧涅堡垒应标 defaultDone=True")
        self.assertTrue(nodes_by_id["ch9_fezzan"]["defaultDone"], "8/27 已确认费扎恩关绿勾与拜纳绿洲 #2 完成，应标 defaultDone=True")
        quests_by_id = {q["id"]: q for q in cp["quests"]}
        self.assertTrue(quests_by_id["q_chal_lv6"]["defaultDone"], "已完成的名声 6 挑战状应标 defaultDone=True")
        self.assertTrue(quests_by_id["q_olympia_2"]["defaultDone"], "8/27 已完成奥琳琵娅 #2 应标 defaultDone=True")
        for nd in cp["mapNodes"]:
            self.assertGreater(nd["x"], 0)
            self.assertGreater(nd["y"], 0)
            self.assertTrue(nd["feMapUrl"].startswith("https://fireemblem.top/maps"), f"节点外链异常: {nd}")
            self.assertEqual(_re.findall(r"[\u3040-\u30ff]+", nd["name"] + nd["summary"]), [])
        cur_paras = [p for p in cp["paralogues"] if p["scope"] == "current"]
        up_paras = [p for p in cp["paralogues"] if p["scope"] != "current"]
        self.assertEqual(len(cur_paras), 4)
        self.assertEqual(len(up_paras), 4)
        rec_by_name = {r["name"]: r for r in cp["recruits"]}
        self.assertEqual(rec_by_name["班迪兹"]["statusCode"], "recruited")
        self.assertTrue(rec_by_name["班迪兹"]["isRecruited"])
        self.assertEqual(rec_by_name["穆"]["statusCode"], "recruited")
        self.assertTrue(rec_by_name["穆"]["isRecruited"])
        self.assertNotIn("希蒙", rec_by_name)
        self.assertEqual(rec_by_name["杰斯塔"]["statusCode"], "ready")
        self.assertEqual(rec_by_name["奇里克"]["statusCode"], "future_quest")
        self.assertEqual(rec_by_name["乌修拉"]["statusCode"], "wait_quest")
        self.assertTrue(rec_by_name["盖茨"]["supportDone"])
        self.assertEqual(rec_by_name["盖茨"]["currentSupport"], 3)
        self.assertIn("支援已达标", rec_by_name["盖茨"]["statusLabel"])
        self.assertTrue(rec_by_name["佩佩"]["supportDone"])
        self.assertEqual(rec_by_name["佩佩"]["currentSupport"], 3)

        # 验证全支线任务数据（sidequests）完整性、背包/招募/名声联动、外链与零日文假名
        sq = d.get("sidequests")
        self.assertIsInstance(sq, dict, "explore.json 应包含 sidequests 字段")
        sq_sum = sq["summary"]
        self.assertEqual(sq_sum["totalCount"], 95)
        self.assertEqual(sq_sum["visibleFirstRouteCount"], 72)
        self.assertEqual(sq_sum["dietrichP1Count"], 79)
        self.assertEqual(sq_sum["dietrichCycle0Count"], 56)
        self.assertEqual(sq_sum["dietrichCycle23Count"], 23)
        self.assertEqual(sq_sum["crossChapterP1Count"], 69)
        self.assertEqual(sq_sum["sameChapterP1Count"], 10)
        self.assertEqual(sq_sum["crossChapterCycle0Count"], 52)
        self.assertEqual(sq_sum["sameChapterCycle0Count"], 4)
        self.assertEqual(sq_sum["part3Count"], 15)
        self.assertEqual(sq_sum["challengeCount"], 9)
        self.assertEqual(sq_sum["recruitCount"], 10)
        self.assertEqual(sq_sum["readyInBagCount"], 1)
        self.assertEqual(sq_sum["alreadyRecruitedCount"], 4)
        q_by_name = {q["name"]: q for q in sq["quests"]}
        self.assertTrue(q_by_name["神明吃的东西"]["readyInBag"])
        self.assertEqual(q_by_name["神明吃的东西"]["inventoryCheck"]["item"], "拉朗")
        self.assertTrue(q_by_name["乌尔坦德的要求"]["alreadyRecruited"])
        self.assertTrue(q_by_name["亡妹的饰品"]["missable"])
        self.assertGreaterEqual(sum(1 for q in sq["quests"] if q.get("exploreSpotId")), 20)
        for q in sq["quests"]:
            self.assertTrue(q["destUrl"].startswith("https://fireemblem.top/maps"), f"支线外链异常: {q['name']} -> {q['destUrl']}")
            visible_txt = " ".join([
                q["name"], q.get("npc", ""), q.get("acceptAt", ""), q.get("dest", ""),
                q.get("destNote", ""), q.get("cond", ""), q.get("turnsText", ""),
                q.get("via", ""), q.get("note", ""), q.get("mutex", ""),
                *q.get("rewards", []), *q.get("prereqs", []),
            ])
            self.assertEqual(_re.findall(r"[\u3040-\u30ff]+", visible_txt), [], f"支线可见字段含日文假名: {q['name']}")


class TestIncrementalBuildAndClassifier(unittest.TestCase):
    def test_classify_changes_distinguishes_data_web_and_full(self):
        from scripts.classify_changes import classify_paths

        r_data = classify_paths(["config/explore_config.json"])
        self.assertEqual(r_data["category"], "data-only")
        self.assertEqual(r_data["modules"], ["explore"])
        self.assertFalse(r_data["run_route_checks"])
        self.assertFalse(r_data["run_js_tests"])

        r_chp = classify_paths(["config/chapter_plan.json"])
        self.assertEqual(r_chp["category"], "data-only")
        self.assertEqual(r_chp["modules"], ["explore"])
        self.assertFalse(r_chp["run_route_checks"])

        r_sq = classify_paths(["config/sidequests_data.json"])
        self.assertEqual(r_sq["category"], "data-only")
        self.assertEqual(r_sq["modules"], ["explore"])
        self.assertFalse(r_sq["run_route_checks"])

        r_web = classify_paths(["web/styles.css", "web/js/ui/explore_map_ui.js"])
        self.assertEqual(r_web["category"], "web-only")
        self.assertTrue(r_web["run_js_tests"])
        self.assertFalse(r_web["run_route_checks"])

        r_route = classify_paths(["config/route_config.json"])
        self.assertEqual(r_route["category"], "full")
        self.assertTrue(r_route["run_route_checks"])

        r_code = classify_paths(["modules/explore/service.py"])
        self.assertEqual(r_code["category"], "full")

        r_meal = classify_paths(["meals/meal_config.json"])
        self.assertEqual(r_meal["category"], "data-only")
        self.assertEqual(r_meal["modules"], ["affinity", "explore", "skills"])
        import build_site as _bs
        self.assertIn("meals/meal_config.json", _bs.MODULE_INPUT_PATHS["skills"])
        self.assertIn("meals/diet_tab.json", _bs.MODULE_INPUT_PATHS["skills"])

        r_docs = classify_paths(["AGENTS.md", "README.md"])
        self.assertEqual(r_docs["category"], "docs-only")


class TestGrowthAuditModule(unittest.TestCase):
    def test_build_growth_audit_data_invariants(self):
        import re as _re
        from modules.route.audit_builder import build_growth_audit_data
        ga = build_growth_audit_data()
        self.assertEqual(len(ga["chars"]), 11)
        by_name = {c["name"]: c for c in ga["chars"]}
        for name, c in by_name.items():
            # 不变量：入队有效基准 + 过去实涨 == 当前裸属性（9 项逐项相等）
            rebuilt = [b + g for b, g in zip(c["join"]["baseStats"], c["past"]["total"]["actual"])]
            self.assertEqual(rebuilt, c["now"]["rawStats"], f"{name} 过去实涨与裸属性不守恒")
            self.assertEqual(c["future"]["levels"], 40)
            self.assertEqual(len(c["future"]["got"]), 9)
            visible = " ".join([
                c["name"], c["join"]["note"], c["goal"].get("intendedRole", ""),
                c["goal"].get("purpose", ""), c["goal"].get("keyMasteries", ""),
            ])
            self.assertEqual(_re.findall(r"[\u3040-\u30ff]+", visible), [], f"{name} 诊断文本含日文假名")
        self.assertFalse(by_name["迪托利希"]["fourRoutes"]["canFuse"])
        self.assertEqual(by_name["迪托利希"]["past"]["recorded"]["levels"], 30)
        self.assertEqual(by_name["乌尔坦德"]["join"]["baseLevel"], 15)
        self.assertEqual(by_name["乌尔坦德"]["past"]["recorded"]["levels"], 7)
        self.assertEqual(by_name["诺克裘拉"]["join"]["mode"], "auto_leveled")
        self.assertEqual(by_name["伊欧"]["mount"]["name"], "罗西南")
        self.assertFalse(by_name["乌尔坦德"]["magicProfile"]["hasRemoteHeal"])
        self.assertFalse(by_name["乌尔坦德"]["magicProfile"]["hasPhysic"])
        self.assertTrue(by_name["杨界"]["magicProfile"]["hasRemoteHeal"])
        self.assertTrue(by_name["杨界"]["magicProfile"]["hasPhysic"])
        self.assertAlmostEqual(
            by_name["艾丝梅拉尔达"]["past"]["total"]["totalDiff"] + by_name["艾丝梅拉尔达"]["future"]["totalDiff"],
            27.6,
            places=1,
        )


class TestWebMobilePwaRegressions(unittest.TestCase):
    """Web / 手机端 / PWA 独立应用静态回归守卫（在无 Chromium 的 GitHub Actions CI 中亦实时拦截回归）。"""

    def test_sticky_header_mobile_and_pwa_assets_integrity(self):
        index_html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        styles_css = (ROOT / "web" / "styles.css").read_text(encoding="utf-8")
        manifest_txt = (ROOT / "web" / "manifest.webmanifest").read_text(encoding="utf-8")

        # 1) HTML 必须引入纯核心吸顶逻辑与吸顶控制器
        self.assertIn("./js/core/sticky_header_logic.js", index_html)
        self.assertIn("./js/ui/sticky_table_ui.js", index_html)
        self.assertIn("viewport-fit=cover", index_html)

        # 2) CSS 必须定义安全区变量且不得在 .mx-table-wrap 重新引入 max-height: 75vh 纵向锁死
        for token in ("--safe-top:", "--safe-bottom:", "--fe-sticky-top:", ".fe-sticky-thead-host", ".fe-sticky-thead-scroll"):
            self.assertIn(token, styles_css, f"styles.css 缺少关键吸顶/PWA 样式: {token}")
        self.assertIn("top: var(--safe-top)", styles_css)
        self.assertNotIn("max-height: 75vh", styles_css, "禁止重新在 .mx-table-wrap 上设置 max-height: 75vh 导致手机端表头滚出失效")
        self.assertIn(".exp-ready-tag { font-size: 12.5px; font-weight: 800; color: var(--good); white-space: normal;", styles_css)

        # 3) PWA Manifest 独立安装规范 + 构建产物 sw-assets.js 必须预缓存新脚本
        manifest = json.loads(manifest_txt)
        self.assertEqual(manifest.get("display"), "standalone")
        sw_assets = ROOT / "out" / "sw-assets.js"
        if sw_assets.is_file():
            sw_txt = sw_assets.read_text(encoding="utf-8")
            self.assertIn("sticky_header_logic.js", sw_txt)
            self.assertIn("sticky_table_ui.js", sw_txt)


class TestArchivesChapterDbAndTelemetry(unittest.TestCase):
    """魔法档案 P0 与四线可达性、Ch.9 周目排期重构、20 表 SQLite 查询与结构化遥测回归校验。"""

    def test_explore_archives_and_chapter_weekly_schedule(self):
        from modules.explore.service import build_explore_data

        d = build_explore_data()
        ag = d.get("archiveGuide") or []
        self.assertEqual(len(ag), 7)
        for item in ag:
            self.assertEqual(item.get("tier"), "P0", f"档案 {item.get('name')} 应为 P0")
            self.assertEqual(
                set((item.get("routes") or {}).keys()),
                {"dietrich", "kai", "theodora", "leda"},
                f"档案 {item.get('name')} 应覆盖四主角路线",
            )

        bs = d["barterSummary"]
        by_entry = {(e["item"], e["place"]): e for e in bs["entries"]}
        gamma = by_entry[("档案Γ（死神Γ）", "帝都鞑古席翁")]
        self.assertEqual(gamma["priority"], "P0")
        self.assertEqual(gamma["wikiUrl"], "https://fire-emblem-fw.site/items.html#it-296")
        self.assertEqual(
            set((gamma.get("routeAvailability") or {}).keys()),
            {"dietrich", "kai", "theodora", "leda"},
        )
        b_arc = by_entry[("档案B（史莱姆B）", "帝都鞑古席翁")]
        self.assertEqual(b_arc["priority"], "P0")
        self.assertEqual(b_arc["wikiUrl"], "https://fire-emblem-fw.site/items.html#it-164")
        self.assertEqual(
            set((b_arc.get("routeAvailability") or {}).keys()),
            {"dietrich", "kai", "theodora", "leda"},
        )

        for mat in bs["materials"]:
            self.assertEqual(
                set((mat.get("routeSpotCounts") or {}).keys()),
                {"dietrich", "kai", "theodora", "leda"},
                f"材料 {mat.get('material')} 缺少四线点位统计",
            )

        dt_spots = {s["name"]: s for s in d["routes"]["dietrich"]["spots"]}
        self.assertIn("档案T", dt_spots["地图上没有的岛"].get("p3Archives") or [])
        self.assertTrue(dt_spots["地图上没有的岛"].get("hasArchive"))

        cp = d["chapterPlan"]
        ws = cp.get("weeklySchedule") or {}
        cycles = ws.get("cycles") or []
        self.assertEqual(len(cycles), 5)
        self.assertEqual(
            [c["id"] for c in cycles],
            ["w0_open", "w3_olympia_east", "w4_para1", "w5_para2", "w6_final"],
        )
        rec_names = [r["name"] for r in cp["recruits"]]
        self.assertNotIn("绯亚娜", rec_names)
        self.assertNotIn("希蒙", rec_names)
        self.assertIn("穆", rec_names)
        self.assertLess(rec_names.index("奥琳琵娅"), rec_names.index("杰斯塔"))
        self.assertTrue(
            any("0 考试" in m and "31" in m for m in (cp.get("levelingMilestones") or [])),
            "Ch.9 升级卡点应反映迪托利希 0 考试保留 Lv31 五点升级",
        )

    def test_sqlite_20_tables_and_query_cli(self):
        import subprocess
        from modules.db.build_db import build_sqlite_db

        new_tables = (
            "world_map_pins",
            "world_map_materials",
            "dungeon_chests",
            "archives_guide",
            "story_chapters",
            "paralogues",
            "game_items",
            "mounts",
            "weekly_activities",
            "chapter_plan_trips",
            "chapter_weekly_cycles",
            "map_checkpoints",
            "map_unlock_rules",
            "map_stations",
            "map_shrine_gates",
            "plan45_summary",
            "plan45_candidates",
            "character_recruit_quests",
        )
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "fefw_27.db"
            counts = build_sqlite_db(db_path)
            self.assertEqual(len(counts), 28)
            self.assertGreater(counts["rng_events"], 100)
            for tbl in new_tables:
                self.assertGreater(counts.get(tbl, 0), 0, f"新表 {tbl} 行数应 > 0")
            self.assertEqual(counts.get("map_checkpoints"), 28)
            self.assertGreaterEqual(counts.get("map_unlock_rules", 0), 20)
            self.assertEqual(counts.get("map_stations"), 11)
            self.assertEqual(counts.get("map_shrine_gates"), 7)
            self.assertEqual(counts.get("plan45_summary"), 11)
            self.assertGreaterEqual(counts.get("plan45_candidates", 0), 140)
            self.assertGreaterEqual(counts.get("character_recruit_quests", 0), 32)
            # 校验 P2 角色（乌尔坦德/伊欧；努蒂奴已升格 P1）在 plan45_candidates 中严格仅含本命上级（role_primary / later_role）
            import sqlite3
            with sqlite3.connect(str(db_path)) as _conn:
                p2_bad = _conn.execute(
                    "SELECT char_name, cls_name, role_fit FROM plan45_candidates "
                    "WHERE char_name IN ('乌尔坦德', '伊欧') AND role_fit NOT IN ('role_primary', 'later_role')"
                ).fetchall()
            self.assertEqual(p2_bad, [], f"P2 角色 plan45_candidates 不得出现非本命高级职业: {p2_bad}")

            cli = str(ROOT / "scripts" / "query_db.py")
            for args, check_fn in (
                (["--tables", "--json"], lambda res: len(res) == 28 and {r["table"] for r in res} >= set(new_tables) | {"rng_events"}),
                (["--events", "艾丝梅拉尔达", "--json"], lambda res: isinstance(res, list) and len(res) >= 15 and all(r.get("source") == "server_data" for r in res)),
                (["--char", "杰斯塔", "--json"], lambda res: isinstance(res, dict) and len(res.get("recruitQuests") or []) == 3),
                (["--material", "佳兰", "--json"], lambda res: isinstance(res, dict) and len(res.get("materials") or []) > 0),
                (["--archive", "--json"], lambda res: isinstance(res, dict) and len(res.get("archives") or []) == 7 and len(res.get("dungeonChests") or []) >= 5),
                (["--map-pin", "帝都", "--route", "dietrich", "--json"], lambda res: len(res) > 0),
                (["--chapter", "第9章", "--json"], lambda res: isinstance(res, dict) and len(res.get("storyChapters") or []) >= 4),
                (["--unlock", "拜纳绿洲", "--json"], lambda res: isinstance(res, dict) and any("塔尔伯斯南道" in (r.get("首次起点") or "") for r in (res.get("unlockRules") or []))),
                (["--unlock", "碧晶洞穴", "--json"], lambda res: isinstance(res, dict) and any("城塞都市蒙思" in (r.get("首次起点") or "") for r in (res.get("unlockRules") or []))),
                (["--unlock", "封咒祭坛", "--json"], lambda res: isinstance(res, dict) and any("费罗尼亚站" in (r.get("首次起点") or "") for r in (res.get("unlockRules") or []))),
                (["--class", "侍道", "--char", "迪托利希", "--json"], lambda res: isinstance(res, dict) and any(c["name"] == "侍道" and c["is_dietrich_part1"] == 1 and c["renown_req"] == 8 for c in (res.get("classes") or [])) and any(m["cls_name"] == "侍道" and m["role_fit"] == "role_primary" for m in (res.get("charPlan45") or []))),
                (["--plan45", "迪托利希", "--part1-only", "--json"], lambda res: isinstance(res, dict) and (res.get("summary") or {}).get("part1_role_top_cls") == "侍道" and len(res.get("candidates") or []) == 11),
            ):
                proc = subprocess.run(
                    [sys.executable, cli, "--db", str(db_path), *args],
                    capture_output=True,
                    text=True,
                    check=True,
                )
                parsed = json.loads(proc.stdout)
                self.assertTrue(check_fn(parsed), f"query_db {' '.join(args)} 返回异常: {parsed}")

    def test_local_only_hooks_and_external_verification_policy(self):
        import importlib.util
        from scripts.classify_changes import classify_paths
        from scripts.turn_timer import summarize_turn
        from scripts.verify_external_data import check_changed_files_verified, check_local_integrity

        # 1) Agent PreToolUse Hook 拦截普通问答中的外网搜索/抓取，放行本机查询与专用核验脚本
        hook_path = ROOT / ".agents" / "hooks" / "guard_external_query.py"
        spec = importlib.util.spec_from_file_location("guard_external_query", str(hook_path))
        mod = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(mod)

        ok1, _ = mod.evaluate_tool_call("google_search", {"queries": ["万紫千红 侍道 解锁"]}, env={})
        self.assertFalse(ok1, "普通问答中搜游戏 Wiki 必须被 Hook 拦截")
        ok2, _ = mod.evaluate_tool_call("run_command", {"CommandLine": "curl -sL https://appmedia.jp/fe_banshisenkou/80402857"}, env={})
        self.assertFalse(ok2, "普通问答中直接 curl 外部攻略站必须被 Hook 拦截")
        ok3, _ = mod.evaluate_tool_call("run_command", {"CommandLine": "python3 scripts/query_db.py --class 侍道 --char 迪托利希"}, env={})
        self.assertTrue(ok3, "本机 query_db.py 查询必须放行")
        ok4, _ = mod.evaluate_tool_call("run_command", {"CommandLine": "python3 scripts/verify_external_data.py --verify-remote"}, env={})
        self.assertTrue(ok4, "专用外部核验脚本 verify_external_data.py 必须放行")
        ok5, _ = mod.evaluate_tool_call("run_command", {"CommandLine": "curl -sL https://fireemblem.top/api/world-map"}, env={"FE_ALLOW_EXTERNAL_VERIFY": "1"})
        self.assertTrue(ok5, "显式开启 FE_ALLOW_EXTERNAL_VERIFY=1 时应放行外部核验")
        ok6, _ = mod.evaluate_tool_call("google_search", {"queries": ["reddit FE_Fortunes_Weave community tier list Dietrich"]}, env={})
        self.assertTrue(ok6, "经授权的 Reddit Tier List 搜索必须放行")
        ok7, _ = mod.evaluate_tool_call("google:browse", {"urls": ["https://www.reddit.com/r/FE_Fortunes_Weave/comments/1xku76d/"]}, env={})
        self.assertTrue(ok7, "经授权的 r/FE_Fortunes_Weave 原帖浏览必须放行")
        ok8, _ = mod.evaluate_tool_call("google_search", {"queries": ["reddit appmedia.jp tier list 万紫千红"]}, env={})
        self.assertFalse(ok8, "混入外部攻略站域名时即使带 reddit/tier list 也必须拦截")

        # 2) classify_changes & verify_external_data：非游戏静态数据零外部核验，游戏静态数据须查台账
        c_normal = classify_paths(["config/route_config.json", "web/styles.css"])
        self.assertFalse(c_normal["game_data_changed"])
        c_gd = classify_paths(["levelup/rng/fw_classes.json"])
        self.assertTrue(c_gd["game_data_changed"])
        self.assertEqual(c_gd["game_data_files"], ["levelup/rng/fw_classes.json"])

        self.assertTrue(check_local_integrity()["ok"])
        v_normal = check_changed_files_verified(["config/route_config.json", "web/styles.css"])
        self.assertEqual(v_normal["mode"], "NO_EXTERNAL_VERIFICATION_NEEDED")
        v_gd = check_changed_files_verified(["levelup/rng/fw_classes.json"])
        self.assertTrue(v_gd["ok"])
        self.assertEqual(v_gd["mode"], "VERIFIED")

        # 3) turn_timer 自动捕获普通问答违规外网查询，但放行经授权的 reddit_tierlist
        t_bad = summarize_turn("问答", [{"label": "查Wiki", "phase": "verify", "nature": "io_network", "module": "web_verify", "sec": 5.0}])
        self.assertEqual(len(t_bad["policyWarnings"]), 1)
        t_reddit = summarize_turn("查Reddit榜", [{"label": "拉取Reddit Tier List", "phase": "query", "nature": "io_network", "module": "reddit_tierlist", "sec": 2.5}])
        self.assertEqual(t_reddit["policyWarnings"], [])
        t_good = summarize_turn("问答", [{"label": "本机SQL", "phase": "query", "nature": "compute_query", "module": "query_db", "sec": 0.02}])
        self.assertEqual(t_good["policyWarnings"], [])

    def test_timing_parse_log_structured_telemetry(self):
        import timing

        sample_rows = [
            {"script": "build_site.py", "pid": 1, "label": "build_site/explore", "module": "explore", "phase": "build", "nature": "serialize_build", "purpose": "explore_json", "sec": 0.42, "calls": 1, "max_sec": 0.42, "p50_sec": 0.42, "p95_sec": 0.42},
            {"script": "build_site.py", "pid": 1, "label": "build_sqlite_db", "module": "db", "phase": "index", "nature": "io_disk", "purpose": "sqlite_index", "sec": 0.18, "calls": 1, "max_sec": 0.18, "p50_sec": 0.18, "p95_sec": 0.18},
            {"script": "build_site.py", "pid": 1, "label": "总时间", "sec": 0.65, "cpu_sec": 0.60, "rss_kb": 12345, "ts_start": 100.0, "ts_end": 100.65, "calls": 1},
        ]
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".jsonl") as tf:
            for r in sample_rows:
                tf.write(json.dumps(r, ensure_ascii=False) + "\n")
            tf.flush()
            rep = timing.parse_log(tf.name)
        for key in ("byPhase", "byNature", "byPurpose", "byModule", "topHotspots"):
            self.assertIn(key, rep, f"parse_log 缺少 {key}")
        self.assertIn("build", rep["byPhase"])
        self.assertIn("serialize_build", rep["byNature"])
        self.assertEqual(rep["byModule"]["explore"]["topHotspot"]["label"], "build_site/explore")
        self.assertEqual(rep["topHotspots"][0]["label"], "build_site/explore")

    def test_trajectory_fast_verify_turn_timer_and_schema_cli(self):
        import subprocess
        from scripts.analyze_trajectory import analyze_trajectory, classify_task_log
        from scripts.fast_verify import (
            _partition_e2e_into_buckets,
            _select_auto_e2e_methods,
            _sort_fast_jobs_lpt,
            build_verify_plan,
            discover_e2e_methods,
        )
        from scripts.turn_timer import format_turn_markdown, summarize_turn

        # 1) 轨迹分类与聚合（使用临时样例日志目录）
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            (td / "task-1.log").write_text("Ran 44 tests in 78.500s\nFAILED (failures=1)\nFAIL: test_x (test_browser_e2e.TestBrowserE2E.test_x)\n", encoding="utf-8")
            (td / "task-2.log").write_text("ok make_detail 1.5s\n==== 计时（总 13.1 秒，并行）====\n", encoding="utf-8")
            (td / "task-3.log").write_text("completed success Deploy GitHub Pages\n", encoding="utf-8")
            rep = analyze_trajectory(tasks_dirs=[td], build_history_path=td / "none.tsv", perf_ledger_path=td / "none.jsonl", turn_ledger_path=td / "none2.jsonl")
            self.assertEqual(rep["scannedTasks"], 3)
            self.assertEqual(rep["byCategory"]["unittest_e2e"]["fails"], 1)
            self.assertAlmostEqual(rep["byCategory"]["unittest_e2e"]["sumSec"], 78.5, places=1)
            self.assertEqual(rep["byCategory"]["build_sh"]["runs"], 1)
            self.assertEqual(rep["byCategory"]["gh_ci_wait"]["runs"], 1)
            self.assertEqual(classify_task_log("Ran 19 tests in 2.1s")["category"], "unittest_py")

        # 2) fast_verify 分层计划、按域精准裁切 E2E、LPT 排序与多桶均衡切分
        e2e_methods = discover_e2e_methods()
        self.assertGreaterEqual(len(e2e_methods), 7)
        self.assertIn("test_interactive_affinity_items_explore", e2e_methods)
        self.assertIn("test_interactive_codex_classes_skills_chars", e2e_methods)
        self.assertIn("test_interactive_route_plan_opts_mine", e2e_methods)
        buckets = _partition_e2e_into_buckets(e2e_methods, 2)
        self.assertEqual(len(buckets), 2)
        self.assertEqual(sorted(m for b in buckets for m in b), sorted(e2e_methods))

        # 仅改 tab_sync / store.js 时自动只选离线/PWA 域 E2E，不跑全部 9 组
        sliced_sync = _select_auto_e2e_methods(["web/js/core/tab_sync_logic.js"], e2e_methods, "web-only")
        self.assertIn("test_offline_pwa_and_mobile_app_experience", sliced_sync)
        self.assertLess(len(sliced_sync), len(e2e_methods))
        sliced_codex = _select_auto_e2e_methods(["web/js/views/skills_view.js"], e2e_methods, "web-only")
        self.assertEqual(sliced_codex, ["test_interactive_codex_classes_skills_chars"])

        plan_data = build_verify_plan("auto", dirty_files=["config/explore_config.json"])
        self.assertEqual(plan_data["e2eMethods"], [])
        self.assertEqual(plan_data["classification"]["category"], "data-only")

        plan_fast = build_verify_plan("fast")
        self.assertEqual(plan_fast["e2eMethods"], [])
        self.assertGreaterEqual(len(plan_fast["fastJobs"]), 5)
        lpt_fast = _sort_fast_jobs_lpt(plan_fast["fastJobs"])
        self.assertEqual(lpt_fast[0]["id"], "tests.test_adv_timing")

        # 3) turn_timer 聚合与 Markdown 输出
        trec = summarize_turn(
            "测试本轮任务",
            [
                {"label": "SQL 查询", "phase": "query", "nature": "compute_query", "module": "query_db", "sec": 0.2},
                {"label": "并行验证", "phase": "verify", "nature": "verify_e2e", "module": "fast_verify", "sec": 18.0},
            ],
            wall_sec=18.2,
            wasted_calls=0,
            note="零返工",
        )
        self.assertEqual(trec["topHotspots"][0]["label"], "并行验证")
        md = format_turn_markdown(trec)
        self.assertIn("本次执行耗时分布与分析", md)
        self.assertIn("`verify`", md)

        # 4) query_db --schema 与 --route-diff CLI 零报错
        cli = str(ROOT / "scripts" / "query_db.py")
        sc_proc = subprocess.run([sys.executable, cli, "--schema", "chapter_weekly_cycles", "--json"], capture_output=True, text=True, check=True)
        sc_data = json.loads(sc_proc.stdout)
        self.assertEqual(len(sc_data), 1)
        self.assertIn("cycle_id", {c["name"] for c in sc_data[0]["columns"]})

        rd_proc = subprocess.run([sys.executable, cli, "--route-diff", "迪托利希", "--exam", "2:恶棍", "--json"], capture_output=True, text=True, check=True)
        rd_data = json.loads(rd_proc.stdout)
        self.assertEqual(rd_data["zeroExam"]["score"], 98)
        self.assertEqual(rd_data["compare"]["levelDiff"], -1)
        self.assertEqual(len(rd_data["compare"]["extraSeeds"]), 1)

    def test_plan45_future_adv_and_chapter_stage_routes(self):
        # 1) Lv35->45 未来上级转职全景优化数据契约（角色定位契合优先 + 迪线首周目第 1 部 1+10 vs 6）
        p45 = json.loads((ROOT / "levelup" / "rng" / "plan45.json").read_text(encoding="utf-8"))
        self.assertIn("迪托利希", p45)
        self.assertEqual((p45["迪托利希"].get("adv") or {}).get("exam"), "侍道")
        self.assertEqual((p45["迪托利希"].get("adv") or {}).get("lv"), 36)
        self.assertEqual((p45["迪托利希"].get("adv") or {}).get("usedLevels"), 5)
        self.assertEqual(p45["迪托利希"]["total"], 217)
        self.assertEqual(p45["迪托利希"]["follow"]["total"], 217)
        fa = p45["迪托利希"].get("futureAdv")
        self.assertIsInstance(fa, dict)
        self.assertEqual(fa["fromLv"], 32)
        self.assertEqual(fa["seeds"], 14)
        self.assertEqual(len(fa["stepRolls"]), 14)
        self.assertEqual(len(fa["candidates"]), 17)
        avail = fa.get("availSummary") or {}
        self.assertEqual(avail.get("unlocked"), 1)
        self.assertEqual(avail.get("unlockedNames"), ["卫士"])
        self.assertEqual(avail.get("part1"), 10)
        self.assertEqual(avail.get("totalPart1"), 11)
        self.assertEqual(avail.get("later"), 6)
        self.assertEqual(set(avail.get("laterNames") or []), {"舞者", "神鸵兵", "驭龙兵", "游唱诗人", "铁甲骑兵", "战象兵"})
        self.assertEqual(fa.get("part1RoleTopCls"), "侍道")
        self.assertEqual(fa.get("part1TopCls"), "侍道")
        self.assertEqual(fa.get("part1StatTopCls"), "巨型重甲兵")
        self.assertEqual((fa.get("rolePlan") or {}).get("primaryPart1"), ["侍道", "游侠"])
        self.assertIn("巨型重甲兵", (fa.get("rolePlan") or {}).get("statOnlyNotable") or [])
        # 全员 11 人均具备角色定位主推，且 mk45 不泄露非迪线第1部职业（游唱诗人/驭龙兵）
        for nm, entry in p45.items():
            rp = (entry.get("futureAdv") or {}).get("rolePlan") or {}
            self.assertGreaterEqual(len(rp.get("primaryPart1") or []), 1, f"{nm} 缺少第1部定位主推 primaryPart1")
            if nm not in ("伊欧",):
                self.assertNotIn("游唱诗人", entry.get("advOptions") or [])
                self.assertNotIn("驭龙兵", entry.get("advOptions") or [])
        # 校验低乱数 (<20%) 自动识别（Lv32起：S+2 15.49% / S+7 19.45% / S+8 19.47%）
        low_steps = [x["step"] for x in fa["lowRollSteps"]]
        self.assertIn(2, low_steps)
        self.assertIn(7, low_steps)
        self.assertIn(8, low_steps)
        by_cls = {c["cls"]: c for c in fa["candidates"]}
        self.assertEqual(by_cls["卫士"]["availGroup"], "unlocked")
        self.assertEqual(by_cls["侍道"]["roleFit"], "role_primary")
        self.assertEqual(by_cls["巨型重甲兵"]["roleFit"], "stat_only")
        self.assertTrue(by_cls["巨型重甲兵"]["isPart1Dietrich"])
        self.assertFalse(by_cls["舞者"]["isPart1Dietrich"])
        self.assertFalse(by_cls["游唱诗人"]["isPart1Dietrich"])
        for must_cls in ("舞者", "巨型重甲兵", "勇士", "游侠", "卫士", "侍道"):
            self.assertIn(must_cls, by_cls)
            ee = by_cls[must_cls]["earlyExam"]
            self.assertIn("levelDiff", ee["diffVsNoExam"])
            self.assertIn("extraSeeds", ee["diffVsNoExam"])
            self.assertGreaterEqual(len(ee["diffVsNoExam"]["extraSeeds"]), 1)
        self.assertGreaterEqual(len(fa.get("topPairsPart1Role") or []), 3)
        self.assertTrue(any(p["second"] == "侍道" or p["first"] == "侍道" for p in fa["topPairsPart1Role"]))
        self.assertGreaterEqual(len(fa.get("topPairsPart1") or []), 3)
        self.assertTrue(all(p.get("isPart1Dietrich") for p in fa["topPairsPart1"]), "topPairsPart1 必须严格限定双方均为迪线第 1 部可用职业")
        self.assertGreaterEqual(len(fa["topPairs"]), 3)
        self.assertGreaterEqual(len(fa["superPreview"]), 3)
        self.assertTrue(all(not sp.get("isPart1Dietrich") for sp in fa["superPreview"]), "全部 Lv45 最上级均为第 3 部救世篇解锁")
        # 每步规划 steps 均带 roll，供 <20% 高亮
        for st in p45["迪托利希"]["steps"]:
            self.assertIsNotNone(st.get("roll"))

        # 2) #chapter 章节规划：每阶段 stageRoute 坐标与 T 数守恒、且无过期矛盾文案
        exp = json.loads((ROOT / "out" / "data" / "explore.json").read_text(encoding="utf-8"))
        cp = exp["chapterPlan"]
        trips = cp["trips"]
        self.assertEqual(len(trips), 8)
        self.assertEqual(sum(t["estTurns"] for t in trips), cp["freeTurns"])
        for tr in trips:
            sr = tr.get("stageRoute") or {}
            wps = sr.get("waypoints") or []
            self.assertGreaterEqual(len(wps), 2, f"{tr['id']} 缺少 stageRoute waypoints")
            for wp in wps:
                self.assertIsNotNone(wp.get("x"))
                self.assertIsNotNone(wp.get("y"))
                self.assertTrue(str(wp.get("feMapUrl") or "").startswith("https://fireemblem.top/maps"))
            st_turns = [st["estTurns"] for st in tr.get("steps") or [] if st.get("estTurns") is not None]
            self.assertEqual(sum(st_turns), tr["estTurns"], f"{tr['id']} 单步 T 数合计与本趟不符")
        # 安娜外传遵循「不在迪哥打」且无过期「Lv31 恶棍」
        anna = next(p for p in cp["paralogues"] if p["id"] == "para_05_anna")
        self.assertTrue(anna.get("skippedByChoice"))
        self.assertTrue(anna.get("defaultDone"))
        self.assertNotIn("Lv31 恶棍", json.dumps(cp, ensure_ascii=False))

    def test_io_armored_cav_res_plan_and_changelog_build(self):
        # 1) 伊欧未来规划：重装+骑兵（铁甲骑兵/英勇骑士）+ 第1部补魔防（卫士/荣光骑士，Lv32 判 10.75%<18% 即可偷考）+ 战车兵涨数据
        p45 = json.loads((ROOT / "levelup" / "rng" / "plan45.json").read_text(encoding="utf-8"))
        io_fa = p45["伊欧"]["futureAdv"]
        io_rp = io_fa["rolePlan"]
        self.assertEqual(io_rp["primaryPart1"], ["卫士", "荣光骑士", "森林骑士"])
        self.assertTrue(io_rp.get("p2PrimaryOnly"), "P2 伊欧高级职业必须标记 p2PrimaryOnly=True")
        self.assertEqual(io_rp["secondaryPart1"], [])
        self.assertEqual(io_rp["statOnlyDiscuss"], [])
        self.assertIn("铁甲骑兵", io_rp["laterIdeal"])
        self.assertIn("英勇骑士", io_rp["laterIdeal"])
        self.assertIn("魔防", io_rp["rationale"])
        self.assertIn("战车兵", io_rp["rationale"])
        super_by_cls = {sp["cls"]: sp for sp in io_fa["superPreview"]}
        self.assertIn("英勇骑士", super_by_cls)
        self.assertTrue(super_by_cls["英勇骑士"]["isRoleIdeal"])
        self.assertEqual(io_fa["fromLv"], 32)
        self.assertEqual(io_fa["baselines"]["noExam"]["total"], 227)
        cand_by_cls = {c["cls"]: c for c in io_fa["candidates"]}
        self.assertNotIn("巨型重甲兵", cand_by_cls)
        self.assertNotIn("先知", cand_by_cls)
        self.assertEqual(cand_by_cls["卫士"]["bestExam"]["examLv"], 33)
        self.assertEqual(cand_by_cls["卫士"]["bestExam"]["examPct"], 32)
        self.assertEqual(cand_by_cls["卫士"]["bestExam"]["total"], 217)
        self.assertEqual(cand_by_cls["卫士"]["pureGrowthExam"]["examLv"], 41)
        self.assertEqual(cand_by_cls["卫士"]["pureGrowthExam"]["total"], 222)
        self.assertEqual(cand_by_cls["荣光骑士"]["bestExam"]["examLv"], 33)
        self.assertEqual(cand_by_cls["荣光骑士"]["bestExam"]["examPct"], 32)
        self.assertEqual(cand_by_cls["荣光骑士"]["bestExam"]["total"], 216)
        self.assertEqual(cand_by_cls["荣光骑士"]["pureGrowthExam"]["examLv"], 41)
        self.assertEqual(cand_by_cls["荣光骑士"]["pureGrowthExam"]["total"], 222)

        # 2) 全站版本更新日志（SemVer 2.0.0：changelog.json + manifest.json + sw-assets.js）数据契约
        import re as _re
        from modules.changelog.service import build_changelog_data, classify_semver_bump, is_valid_semver
        self.assertEqual(classify_semver_bump("feat(offline): add safety panel"), "minor")
        self.assertEqual(classify_semver_bump("fix(mobile): sticky header"), "patch")
        self.assertEqual(classify_semver_bump("同步 12-22 实机快照"), "patch")
        self.assertEqual(classify_semver_bump("feat!: breaking schema change"), "major")

        chg_live = build_changelog_data(limit=20)
        self.assertGreaterEqual(len(chg_live["entries"]), 5)
        self.assertEqual(chg_live["versionFormat"], "semver")
        self.assertTrue(is_valid_semver(chg_live["currentVersion"]), f"currentVersion 非合法 SemVer: {chg_live['currentVersion']}")
        self.assertTrue(chg_live["currentCommit"])
        self.assertTrue(chg_live["latestTitle"])
        live_tuples = [tuple(int(x) for x in e["version"].split(".")) for e in chg_live["entries"]]
        for prev_t, next_t in zip(live_tuples, live_tuples[1:]):
            self.assertGreater(prev_t, next_t, f"changelog SemVer 必须按时间严格递减: {prev_t} <= {next_t}")

        chg_path = ROOT / "out" / "data" / "changelog.json"
        self.assertTrue(chg_path.exists(), "缺少 out/data/changelog.json")
        chg_out = json.loads(chg_path.read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(chg_out["entries"]), 10)
        self.assertTrue(is_valid_semver(chg_out["currentVersion"]))
        self.assertEqual(chg_out["currentVersion"], chg_out["entries"][0]["version"])

        manifest_out = json.loads((ROOT / "out" / "data" / "manifest.json").read_text(encoding="utf-8"))
        self.assertIn("changelog", manifest_out["modules"])
        self.assertTrue(is_valid_semver(manifest_out["version"]), f"manifest.json version 非合法 SemVer: {manifest_out['version']}")
        self.assertEqual(manifest_out["version"], chg_out["currentVersion"])
        self.assertTrue(manifest_out.get("latestTitle"))
        self.assertGreaterEqual(len(manifest_out.get("recentChangelog") or []), 5)

        sw_assets_txt = (ROOT / "out" / "sw-assets.js").read_text(encoding="utf-8")
        self.assertIn("./data/changelog.json", sw_assets_txt)
        sw_obj = json.loads(sw_assets_txt[sw_assets_txt.find("{") : sw_assets_txt.rfind("}") + 1])
        self.assertRegex(sw_obj["version"], _re.compile(r"^\d+\.\d+\.\d+\+[0-9a-f]{10}$"))

    def test_registry_incremental_sw_and_rng_cache_slicing(self):
        from unittest import mock
        from modules.registry import (
            ALL_SITE_MODULES,
            COMPUTED_DATA_MODULES,
            MODULE_INPUT_PATHS,
            SW_FORBIDDEN_ASSETS,
        )
        from scripts import classify_changes
        import rng_cache

        # 1) 单一注册表与 build_site / classify_changes 完全一致
        self.assertEqual(
            ALL_SITE_MODULES,
            ("affinity", "items", "explore", "classes", "skills", "route", "changelog"),
        )
        self.assertEqual(build_site.ALL_DATA_MODULES, COMPUTED_DATA_MODULES)
        self.assertEqual(build_site.MODULE_INPUT_PATHS, MODULE_INPUT_PATHS)
        self.assertEqual(classify_changes.COMPUTED_DATA_MODULES, COMPUTED_DATA_MODULES)

        # 2) write_sw_assets_manifest 生成逐文件 SHA-256 指纹且仅对变更文件更新哈希
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            build_site.build_web(out_dir)
            (out_dir / "data").mkdir()
            (out_dir / "data" / "manifest.json").write_text('{"v":1}', encoding="utf-8")
            (out_dir / "data" / "route.json").write_text('{"r":1}', encoding="utf-8")
            (out_dir / "data" / "explore.json").write_text('{"e":1}', encoding="utf-8")
            # 放入禁止进入 SW 预缓存的重型非 HTTP 文件，确认被过滤
            (out_dir / "data" / "bundle_data.js").write_text("window.__B=1;", encoding="utf-8")
            (out_dir / "data" / "fefw.db").write_bytes(b"SQLite format 3\x00")
            (out_dir / "page_data.json").write_text("{}", encoding="utf-8")

            m1 = build_site.write_sw_assets_manifest(out_dir)
            self.assertEqual(m1["schemaVersion"], 2)
            for fb in SW_FORBIDDEN_ASSETS:
                self.assertNotIn(fb, m1["staticAssets"])
                self.assertNotIn(fb, m1["dataAssets"])
            for rel in m1["staticAssets"] + m1["dataAssets"]:
                self.assertIn(rel, m1["assetHashes"])
                self.assertEqual(len(m1["assetHashes"][rel]), 12)
                self.assertIn(rel, m1["assetSizes"])

            # 仅修改 route.json，其余所有静态资源与 explore.json 的指纹必须 100% 保持不变
            (out_dir / "data" / "route.json").write_text('{"r":2}', encoding="utf-8")
            m2 = build_site.write_sw_assets_manifest(out_dir)
            self.assertNotEqual(m1["assetHashes"]["./data/route.json"], m2["assetHashes"]["./data/route.json"])
            self.assertEqual(m1["assetHashes"]["./data/explore.json"], m2["assetHashes"]["./data/explore.json"])
            self.assertEqual(m1["assetHashes"]["./styles.css"], m2["assetHashes"]["./styles.css"])

        # 3) rng_cache._char_config_slice 单角色切片隔离：改 shotKey / 他人字段 / advRolePlan 不击穿无关缓存
        base_cfg = json.loads((ROOT / "config" / "route_config.json").read_text(encoding="utf-8"))
        mutated_cfg = json.loads(json.dumps(base_cfg))
        mutated_cfg["shotKey"] = "shot_9999_future"
        mutated_cfg["description"] = "changed description"
        mutated_cfg["examPassInventory"] = {"mid": 99}
        mutated_cfg["owned"]["伊欧"] = list(mutated_cfg["owned"]["伊欧"]) + ["重装步兵"]
        mutated_cfg["confirmedNewBest"] = [x for x in mutated_cfg.get("confirmedNewBest", []) if x != "伊欧"] + ["伊欧"]
        mutated_cfg["replanFromShot"] = list(mutated_cfg.get("replanFromShot", [])) + ["诺克裘拉"]
        mutated_cfg.setdefault("advRolePlan", {})["迪托利希"] = {"primaryPart1": ["勇士"]}

        with mock.patch.dict(rng_cache._SHARED_JSON_MEMO, {"config/route_config.json": base_cfg}, clear=False):
            dt_plan_1 = rng_cache._char_config_slice("迪托利希", scope="checks_plan_v2")
            dt_p45_1 = rng_cache._char_config_slice("迪托利希", scope="plan45")
        with mock.patch.dict(rng_cache._SHARED_JSON_MEMO, {"config/route_config.json": mutated_cfg}, clear=False):
            dt_plan_2 = rng_cache._char_config_slice("迪托利希", scope="checks_plan_v2")
            dt_p45_2 = rng_cache._char_config_slice("迪托利希", scope="plan45")

        self.assertEqual(
            dt_plan_1,
            dt_plan_2,
            "修改 shotKey、伊欧/诺克裘拉配置及 advRolePlan 时，迪托利希 Lv35 主规划缓存切片必须完全不变",
        )
        self.assertNotEqual(
            dt_p45_1,
            dt_p45_2,
            "修改迪托利希自身 advRolePlan 时，plan45 作用域缓存切片必须随之更新",
        )

    def test_concrete_explanations_changelog_impacts_and_sw_version_sync(self):
        from modules.changelog.service import build_changelog_data
        from modules.route.service import build_route_data

        # 1) route.json 暴露具体规则元数据、努蒂奴 Lv18 balanceDetail 与迪托利希 Lv36 l45Use
        rd = build_route_data()
        rm = rd["rulesMeta"]
        self.assertIn("advEarlyTimingRule", rm)
        self.assertIn("balanceRule", rm)
        self.assertEqual(rm["balanceRule"]["gap"], 3)
        self.assertAlmostEqual(rm["balanceRule"]["transferPerPt"], 0.25)

        by_name = {c["name"]: c for c in rd["chars"]}
        nut = by_name["努蒂奴"]
        self.assertEqual(nut["weights"][3], 5, "努蒂奴原始速度权重必须保持 5")
        gol = by_name["哥莱亚斯"]
        gol_st = next(st for st in gol["steps"] if st.get("src") == "plan" and st.get("frm") == 28)
        bd = gol_st.get("balanceDetail")
        self.assertIsNotNone(bd, "哥莱亚斯 Lv28 均衡换职步应携带结构化 balanceDetail")
        self.assertIn("原始权重 力5/技4/防5/魔防3/幸2", bd["inlineExplain"])
        self.assertIn("17=17", bd["inlineExplain"])
        self.assertIn("中级>基础", bd["inlineExplain"])

        dt = by_name["迪托利希"]
        dt_exam = next(st for st in dt["steps"] if st.get("src") == "plan" and st.get("exam") and st.get("cls") == "侍道")
        self.assertEqual(dt_exam["l45Use"]["usedLevels"], 6)
        self.assertEqual(dt_exam["l45Use"]["endLv"], 45)

        # 2) changelog.json 提取逐版具体规划/建议变化（planChanges）且版本号严格单调递增
        chg = build_changelog_data()
        entries = chg["entries"]
        self.assertGreaterEqual(len(entries), 10)
        for i in range(len(entries) - 1):
            v_cur = tuple(int(x) for x in entries[i]["version"].split("."))
            v_older = tuple(int(x) for x in entries[i + 1]["version"].split("."))
            self.assertGreater(v_cur, v_older, f"SemVer 必须严格递增: {entries[i]['version']} vs {entries[i+1]['version']}")
        has_plan_changes = [e for e in entries if e.get("planChanges")]
        self.assertGreaterEqual(len(has_plan_changes), 5, "历史版本中应提取出多条具体规划与建议变化")
        v161 = next((e for e in entries if e["version"] == "1.61.0"), None)
        if v161:
            self.assertTrue(
                any(pc.get("char") == "迪托利希" and "侍道" in pc.get("summary", "") for pc in v161.get("planChanges", [])),
                f"v1.61.0 应在 planChanges 中反映迪托利希 Lv36 考侍道: {v161}",
            )

        # 3) build_site.build_web(sync_meta=True)（对应 --web-only）必须同步更新 manifest.json / changelog.json / bundle_data.js / page_data.json 并写入 sw.js 版本头
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td)
            (out_dir / "data").mkdir(parents=True)
            (out_dir / "data" / "manifest.json").write_text(
                json.dumps({"version": "1.0.0", "commit": "0000000", "modules": {}}, ensure_ascii=False),
                encoding="utf-8",
            )
            for mod in ("affinity", "items", "explore", "classes", "skills", "route"):
                (out_dir / "data" / f"{mod}.json").write_text('{"ok":1}', encoding="utf-8")
            (out_dir / "data" / "bundle_data.js").write_text(
                'window.FE_BUNDLE_DATA = {"manifest":{"version":"1.0.0"},"changelog":{"currentVersion":"1.0.0"}};\n',
                encoding="utf-8",
            )
            (out_dir / "page_data.json").write_text(
                json.dumps({"schemaVersion": 2, "manifest": {"version": "1.0.0"}}, ensure_ascii=False),
                encoding="utf-8",
            )
            build_site.build_web(out_dir, sync_meta=True)
            synced_manifest = json.loads((out_dir / "data" / "manifest.json").read_text(encoding="utf-8"))
            synced_chg = json.loads((out_dir / "data" / "changelog.json").read_text(encoding="utf-8"))
            synced_bundle = (out_dir / "data" / "bundle_data.js").read_text(encoding="utf-8")
            synced_page_data = json.loads((out_dir / "page_data.json").read_text(encoding="utf-8"))
            sw_js_first_line = (out_dir / "sw.js").read_text(encoding="utf-8").splitlines()[0]
            self.assertEqual(synced_manifest["version"], chg["currentVersion"])
            self.assertEqual(synced_chg["currentVersion"], chg["currentVersion"])
            self.assertIn(f'"version":"{chg["currentVersion"]}"', synced_bundle, "bundle_data.js 必须随 --web-only 同步至最新版本号")
            self.assertEqual(synced_page_data["manifest"]["version"], chg["currentVersion"], "page_data.json manifest 必须同步至最新版本号")
            self.assertTrue(
                sw_js_first_line.startswith(f"/* FE-SW-VERSION: {chg['currentVersion']}+"),
                f"out/sw.js 首行必须印刻最新 SemVer+hash 指纹以触发浏览器 SW 更新: {sw_js_first_line}",
            )


if __name__ == "__main__":
    unittest.main()



