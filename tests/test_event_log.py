"""统一事件溯源乱数日志（Server/Client 同构 + 多用户隔离）与 P0 12 分跳过阈值单元测试。"""
from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from modules.event_log import (  # noqa: E402
    DEFAULT_EVENT_LOG_PATH,
    DEFAULT_PROFILE_ID,
    SOURCE_CLIENT,
    SOURCE_SERVER,
    build_server_event_log,
    ingest_client_events,
    make_event,
    replay_events,
    validate_event,
)
import planner as PL  # noqa: E402
import run_plans as R  # noqa: E402


class TestUnifiedEventLog(unittest.TestCase):
    def test_server_and_client_schema_parity_only_source_differs(self) -> None:
        base_kwargs = dict(
            char="艾丝梅拉尔达",
            event_type="exam",
            seq=9,
            profile_id="default",
            seed_before=123456789,
            level_before=24,
            class_before="天翼兵",
            class_after="骑甲鸵兵",
            exam_target="骑甲鸵兵",
            exam_passed=True,
            exam_chance=100.0,
            step_key="1",
            shot_key="shot_1227",
            at="2026-12-27T16:40:00Z",
            actor="userA",
            note="Lv24 考骑甲鸵兵",
        )
        ev_srv = make_event(source=SOURCE_SERVER, **base_kwargs)
        ev_cli = make_event(source=SOURCE_CLIENT, **base_kwargs)
        self.assertEqual(validate_event(ev_srv), [])
        self.assertEqual(validate_event(ev_cli), [])
        # 跨端同构差异仅限于来源与出处标记（source / origin），其余全部字段 100% 字节级一致
        diff_keys = sorted(k for k in ev_srv.keys() | ev_cli.keys() if ev_srv.get(k) != ev_cli.get(k))
        self.assertEqual(diff_keys, ["origin", "source"])
        self.assertEqual(ev_srv["source"], "server_data")
        self.assertEqual(ev_srv["origin"], "rng_inferred")
        self.assertEqual(ev_cli["source"], "client_local")
        self.assertEqual(ev_cli["origin"], "client_local")

    def test_python_and_js_replay_events_strict_parity(self) -> None:
        """Python replay_events 与 Node.js web/js/core/event_log_logic.js#replayEvents 100% 字节级等价。"""
        init = {
            "char": "艾丝梅拉尔达",
            "level": 24,
            "curClass": "天翼兵",
            "owned": ["平民", "飞鸵兵", "天翼兵"],
            "skills": {"枪": "A", "重装": "C"},
            "seed": 123456789,
        }
        e1 = make_event(
            char="艾丝梅拉尔达",
            event_type="exam",
            seq=1,
            source=SOURCE_SERVER,
            seed_before=123456789,
            level_before=24,
            class_before="天翼兵",
            class_after="骑甲鸵兵",
            exam_target="骑甲鸵兵",
            exam_passed=True,
            at="2026-12-27T10:00:00Z",
        )
        e2 = make_event(
            char="艾丝梅拉尔达",
            event_type="change_class",
            seq=2,
            source=SOURCE_CLIENT,
            seed_before=e1["seedAfter"],
            consumes_seed=False,
            level_before=24,
            class_before="骑甲鸵兵",
            class_after="飞鸵兵",
            at="2026-12-27T10:05:00Z",
        )
        e3 = make_event(
            char="艾丝梅拉尔达",
            event_type="level_up",
            seq=3,
            source=SOURCE_CLIENT,
            seed_before=e2["seedAfter"],
            level_before=24,
            class_before="飞鸵兵",
            class_after="骑甲鸵兵",
            gains=["HP", "力", "速", "技", "防", "幸"],
            at="2026-12-27T10:10:00Z",
        )
        e4 = make_event(
            char="艾丝梅拉尔达",
            event_type="skill_update",
            seq=4,
            source=SOURCE_CLIENT,
            seed_before=e3["seedAfter"],
            consumes_seed=False,
            level_before=25,
            class_before="骑甲鸵兵",
            class_after="骑甲鸵兵",
            skills_delta={"重装": "C+"},
            at="2026-12-27T10:15:00Z",
        )
        events = [e1, e2, e3, e4]
        py_res = replay_events(init, events)

        js_script = (
            "const EL = require('./web/js/core/event_log_logic.js');"
            "const payload = JSON.parse(process.argv[1]);"
            "for (const ev of payload.events) {"
            "  const errs = EL.validateEvent(ev);"
            "  if (errs.length) { console.error(errs); process.exit(2); }"
            "}"
            "console.log(JSON.stringify(EL.replayEvents(payload.init, payload.events)));"
        )
        proc = subprocess.run(
            ["node", "-e", js_script, json.dumps({"init": init, "events": events}, ensure_ascii=False)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        js_res = json.loads(proc.stdout)
        self.assertEqual(py_res, js_res)
        self.assertEqual(py_res["level"], 25)
        self.assertEqual(py_res["curClass"], "骑甲鸵兵")
        self.assertIn("骑甲鸵兵", py_res["owned"])
        self.assertEqual(py_res["skills"]["重装"], "C+")
        self.assertEqual(py_res["seedConsumedCount"], 2)
        self.assertEqual(py_res["serverEventCount"], 1)
        self.assertEqual(py_res["clientEventCount"], 3)

    def test_ingest_client_events_zero_translation_and_multi_profile_isolation(self) -> None:
        base = build_server_event_log()
        cli_ev = make_event(
            char="艾丝梅拉尔达",
            event_type="exam",
            seq=99,
            source=SOURCE_CLIENT,
            profile_id="player_b",
            seed_before=777777,
            level_before=24,
            class_before="天翼兵",
            class_after="骑甲鸵兵",
            exam_target="骑甲鸵兵",
            exam_passed=True,
            step_key="1",
            at="2026-12-27T16:45:00Z",
        )
        merged, added = ingest_client_events([cli_ev], log_payload=base)
        self.assertEqual(added, 1)
        self.assertIn("player_b", merged["profiles"])
        # 默认主档完全不受 player_b 污染
        self.assertEqual(
            merged["profiles"][DEFAULT_PROFILE_ID]["totalEvents"],
            base["profiles"][DEFAULT_PROFILE_ID]["totalEvents"],
        )
        promoted = merged["profiles"]["player_b"]["characters"]["艾丝梅拉尔达"][0]
        self.assertEqual(promoted["source"], SOURCE_SERVER)
        self.assertEqual(promoted["examTarget"], "骑甲鸵兵")
        # 幂等去重：同事件再次合入 added == 0
        _, added_again = ingest_client_events([cli_ev], log_payload=merged)
        self.assertEqual(added_again, 0)

    def test_persisted_config_event_log_matches_live_state(self) -> None:
        self.assertTrue(DEFAULT_EVENT_LOG_PATH.is_file())
        doc = json.loads(DEFAULT_EVENT_LOG_PATH.read_text(encoding="utf-8"))
        prof = doc["profiles"][DEFAULT_PROFILE_ID]
        self.assertGreater(prof["totalEvents"], 100)
        for nm in R.ORDER:
            evs = prof["characters"][nm]
            for ev in evs:
                self.assertEqual(validate_event(ev), [])
                self.assertEqual(ev["source"], SOURCE_SERVER)


class TestP0SkipThreshold12(unittest.TestCase):
    def test_p0_skip_cap_is_12_and_bad_exam_isolated_at_8(self) -> None:
        self.assertEqual(R.SKIP_RULE["P0"]["cap"], 12)
        self.assertEqual(R.BAD_EXAM_RULE["cap"], 8)

    def test_esmeralda_takes_armored_ostrich_s1_for_extra_def(self) -> None:
        p = R.make_planner("艾丝梅拉尔达", R.TARGET["艾丝梅拉尔达"])
        # shot_1230 艾丝梅拉尔达已实机考过骑甲鸵兵并升至 Lv27 天翼兵
        self.assertIn("骑甲鸵兵", p.owned)
        plans, k = PL.plan_all(p, R.MAX_EXAMS)
        pl = plans[k]
        # 后续仍在 P0 <=12 规则下于 S3(Lv29) 跳过、S4 考重装步兵，并再于 S7/S8 跳过低分乱数；S1 同加点留在当前职业天翼兵（避免无效切职）
        self.assertEqual(pl.raw_actions[0], ("升级", "天翼兵"))
        self.assertEqual(pl.raw_actions[2], ("考试", "跳过"))
        self.assertEqual(pl.raw_actions[3], ("考试", "重装步兵"))
        self.assertEqual(sum(1 for a, c in pl.raw_actions if a == "考试" and c == "跳过"), 3)

    def test_goliath_p1_not_regressed_by_p0_cap_12(self) -> None:
        # 哥莱亚斯（shot_1230 Lv25 重装步兵）为新 P1（≤10 跳过/考试线，不受 P0 ≤12 影响），考士兵 + 0训考猎兵吃保底至 Lv36 (175分)
        self.assertEqual(R.SKIP_RULE["P1"]["cap"], 10)
        self.assertEqual(R.SKIP_RULE["P2"]["cap"], 8)
        p = R.make_planner("哥莱亚斯", R.TARGET["哥莱亚斯"])
        plans, k = PL.plan_all(p, R.MAX_EXAMS)
        pl = plans[k]
        self.assertEqual(pl.total, 175)
        self.assertIn(("考试", "士兵"), pl.raw_actions)
        self.assertIn(("考试", "猎兵"), pl.raw_actions)

    def test_adv_exam_min_level_enforced_in_exam_ok(self) -> None:
        import plan45
        p = plan45.mk45("艾丝梅拉尔达")
        # Lv30 < 32 时上级职业（如 锻造师）不得通过 exam_ok
        self.assertFalse(p.exam_ok(0, "锻造师", 30))


if __name__ == "__main__":
    unittest.main()
