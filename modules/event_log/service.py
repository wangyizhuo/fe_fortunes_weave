"""全站统一事件溯源（Event-Sourced）乱数变更日志服务。

核心架构守则（Server 与 Client 100% 同构，唯一区别为 source 来源标记）：
  1. 每一次乱数使用与角色状态变更——包括升级（level_up）、考试（exam）、跳过（skip）、
     不耗乱数的切换职业（change_class）、技能变化（skill_update）与快照同步（snapshot_sync）——
     均以同一标准 RngEvent 结构追加记录。
  2. 客户端本地确认（web/js/core/event_log_logic.js）与服务器端写入（本模块）产出完全一致的 JSON 结构，
     **唯一结构差异**为 `source` 字段：
       - `"server_data"`  ：服务器端数据更改（仓库 config/rng_event_log.json、route.json、fefw.db）
       - `"client_local"` ：网页本地更改（浏览器按 profileId 隔离保存，可无损同步回服务端）
  3. 多用户与可扩展性设计：所有事件与快照投影均按 `profileId`（默认 `"default"`）分区隔离，
     `replay_events` 与前端 `event_log_logic.js#replayEvents` 保持 1:1 确定性投影等价，
     服务端接收客户端同步包时只需校验 schema 并翻转 `source: "client_local" → "server_data"` 即可零转换合并。
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))

from fe_growth import STATS, exam_roll, next_seed  # noqa: E402

EVENT_LOG_SCHEMA_VERSION = 1
DEFAULT_PROFILE_ID = "default"
DEFAULT_EVENT_LOG_PATH = ROOT / "config" / "rng_event_log.json"

SOURCE_SERVER = "server_data"
SOURCE_CLIENT = "client_local"
VALID_SOURCES = (SOURCE_SERVER, SOURCE_CLIENT)

ORIGIN_RNG_INFERRED = "rng_inferred"
ORIGIN_SNAPSHOT_UPLOAD = "snapshot_upload"
ORIGIN_CLIENT_LOCAL = "client_local"
VALID_ORIGINS = (ORIGIN_RNG_INFERRED, ORIGIN_SNAPSHOT_UPLOAD, ORIGIN_CLIENT_LOCAL)
ORIGIN_LABELS: dict[str, str] = {
    ORIGIN_RNG_INFERRED: "过往乱数推算",
    ORIGIN_SNAPSHOT_UPLOAD: "上传快照",
    ORIGIN_CLIENT_LOCAL: "本地更新",
}

VALID_EVENT_TYPES = (
    "level_up",
    "exam",
    "skip",
    "change_class",
    "skill_update",
    "snapshot_sync",
)
SEED_CONSUMING_TYPES = frozenset(("level_up", "exam", "skip"))

CHAR_SLUGS: dict[str, str] = {
    "迪托利希": "dietrich",
    "法毕欧": "fabio",
    "米迦艾拉": "michaela",
    "杨界": "yokai",
    "努蒂奴": "nutino",
    "乌尔坦德": "urtand",
    "艾丝梅拉尔达": "esmeralda",
    "伊欧": "io",
    "奇洛伊卡": "chiloica",
    "哥莱亚斯": "goliath",
    "诺克裘拉": "noctula",
}


def _stat_vec_from_gains(gains: list[str] | tuple[str, ...] | None, gains_vec: list[int] | None = None) -> tuple[list[str], list[int]]:
    if gains_vec is not None and len(gains_vec) == 9:
        vec = [int(x) for x in gains_vec]
        names = [STATS[i] for i, v in enumerate(vec) if v]
        return names, vec
    vec = [0] * 9
    names_out: list[str] = []
    for g in (gains or ()):
        s = str(g).strip()
        if s in STATS:
            idx = STATS.index(s)
            vec[idx] += 1
            names_out.append(s)
    return names_out, vec


def make_event(
    *,
    char: str,
    event_type: str,
    seq: int,
    source: str = SOURCE_SERVER,
    origin: str | None = None,
    profile_id: str = DEFAULT_PROFILE_ID,
    seed_before: int | None = None,
    seed_after: int | None = None,
    consumes_seed: bool | None = None,
    roll: float | None = None,
    level_before: int | None = None,
    level_after: int | None = None,
    class_before: str = "",
    class_after: str = "",
    exam_target: str | None = None,
    exam_passed: bool | None = None,
    exam_chance: float | None = None,
    gains: list[str] | None = None,
    gains_vec: list[int] | None = None,
    skills_delta: dict[str, str] | None = None,
    step_key: str = "",
    shot_key: str = "",
    at: str = "",
    actor: str = "",
    note: str = "",
    event_id: str = "",
) -> dict[str, Any]:
    """构造并规范化单条标准 RngEvent（Server 与 Client 共享同一 Schema）。"""
    if event_type not in VALID_EVENT_TYPES:
        raise ValueError(f"不支持的事件类型: {event_type!r}")
    if source not in VALID_SOURCES:
        raise ValueError(f"不支持的变更来源: {source!r}")
    orig = str(origin or (ORIGIN_CLIENT_LOCAL if source == SOURCE_CLIENT else ORIGIN_RNG_INFERRED))
    if orig not in VALID_ORIGINS:
        raise ValueError(f"不支持的记录出处 origin: {orig!r}")

    slug = CHAR_SLUGS.get(char, char)
    prof = str(profile_id or DEFAULT_PROFILE_ID).strip() or DEFAULT_PROFILE_ID
    cons = (event_type in SEED_CONSUMING_TYPES) if consumes_seed is None else bool(consumes_seed)

    sb = int(seed_before) if seed_before is not None else None
    if seed_after is not None:
        sa = int(seed_after)
    elif sb is not None:
        sa = int(next_seed(sb)) if cons else sb
    else:
        sa = None

    rl = roll
    if rl is None and cons and sb is not None:
        rl = round(exam_roll(sb) / 10000.0, 2)

    g_names, g_vec = _stat_vec_from_gains(gains, gains_vec)
    lv_b = int(level_before) if level_before is not None else None
    if level_after is not None:
        lv_a = int(level_after)
    elif lv_b is not None:
        lv_a = lv_b + 1 if event_type == "level_up" else lv_b
    else:
        lv_a = None

    cls_b = str(class_before or "")
    cls_a = str(class_after or cls_b)
    eid = str(event_id or f"evt:{prof}:{slug}:{int(seq)}:{event_type}:{sb if sb is not None else 0}")
    ts = str(at or "")
    act = str(actor or ("server" if source == SOURCE_SERVER else prof))

    ev: dict[str, Any] = {
        "schemaVersion": EVENT_LOG_SCHEMA_VERSION,
        "id": eid,
        "seq": int(seq),
        "profileId": prof,
        "char": char,
        "slug": slug,
        "type": event_type,
        "source": source,
        "origin": orig,
        "consumesSeed": cons,
        "seedBefore": sb,
        "seedAfter": sa,
        "roll": rl,
        "levelBefore": lv_b,
        "levelAfter": lv_a,
        "classBefore": cls_b,
        "classAfter": cls_a,
        "examTarget": str(exam_target) if exam_target else None,
        "examPassed": bool(exam_passed) if exam_passed is not None else None,
        "examChance": float(exam_chance) if exam_chance is not None else None,
        "gains": g_names,
        "gainsVec": g_vec,
        "skillsDelta": dict(skills_delta) if isinstance(skills_delta, dict) and skills_delta else None,
        "stepKey": str(step_key or ""),
        "shotKey": str(shot_key or ""),
        "at": ts,
        "actor": act,
        "note": str(note or ""),
    }
    return ev


def validate_event(ev: Any) -> list[str]:
    """严格校验单条 RngEvent 是否符合跨端统一 Schema，返回错误列表（空即通过）。"""
    errs: list[str] = []
    if not isinstance(ev, dict):
        return ["事件必须为 JSON 对象"]
    if ev.get("schemaVersion") != EVENT_LOG_SCHEMA_VERSION:
        errs.append(f"schemaVersion 必须为 {EVENT_LOG_SCHEMA_VERSION}")
    for req_str in ("id", "profileId", "char", "slug"):
        if not isinstance(ev.get(req_str), str) or not ev.get(req_str):
            errs.append(f"缺少非空字符串字段 {req_str}")
    if not isinstance(ev.get("seq"), int) or ev["seq"] < 1:
        errs.append("seq 必须为正整数")
    et = ev.get("type")
    if et not in VALID_EVENT_TYPES:
        errs.append(f"非法 type: {et!r}")
    src = ev.get("source")
    if src not in VALID_SOURCES:
        errs.append(f"非法 source: {src!r}（仅允许 {VALID_SOURCES}）")
    orig = ev.get("origin")
    if orig is not None and orig not in VALID_ORIGINS:
        errs.append(f"非法 origin: {orig!r}（仅允许 {VALID_ORIGINS}）")
    if not isinstance(ev.get("consumesSeed"), bool):
        errs.append("consumesSeed 必须为布尔值")
    else:
        sb = ev.get("seedBefore")
        sa = ev.get("seedAfter")
        if sb is not None and sa is not None:
            exp_sa = next_seed(int(sb)) if ev["consumesSeed"] else int(sb)
            if int(sa) != exp_sa:
                errs.append(f"种子推进不一致：seedBefore={sb}, consumesSeed={ev['consumesSeed']}, 期望 seedAfter={exp_sa}, 实得 {sa}")
    gv = ev.get("gainsVec")
    if not isinstance(gv, list) or len(gv) != 9 or not all(isinstance(x, int) for x in gv):
        errs.append("gainsVec 必须为长度 9 的整数数组")
    return errs


def replay_events(initial_state: dict[str, Any], events: list[dict[str, Any]]) -> dict[str, Any]:
    """确定性纯投影函数：从初始态按序重放事件流，与 web/js/core/event_log_logic.js#replayEvents 保持 1:1 等价。"""
    st = {
        "char": initial_state.get("char") or "",
        "level": initial_state.get("level"),
        "curClass": initial_state.get("curClass") or "",
        "owned": list(dict.fromkeys(initial_state.get("owned") or [])),
        "skills": dict(initial_state.get("skills") or {}),
        "seed": initial_state.get("seed"),
        "gainsTotal": [0] * 9,
        "seedConsumedCount": 0,
        "eventCount": 0,
        "clientEventCount": 0,
        "serverEventCount": 0,
        "lastSource": None,
        "lastEventId": None,
    }
    ordered = sorted(events or [], key=lambda e: (int(e.get("seq", 0)), str(e.get("at", "")), str(e.get("id", ""))))
    for ev in ordered:
        et = ev.get("type")
        if ev.get("consumesSeed"):
            st["seedConsumedCount"] += 1
            if ev.get("seedAfter") is not None:
                st["seed"] = int(ev["seedAfter"])
            elif st["seed"] is not None:
                st["seed"] = int(next_seed(int(st["seed"])))
        elif ev.get("seedAfter") is not None:
            st["seed"] = int(ev["seedAfter"])

        if et == "level_up":
            if ev.get("levelAfter") is not None:
                st["level"] = int(ev["levelAfter"])
            elif st["level"] is not None:
                st["level"] += 1
            if ev.get("classAfter"):
                st["curClass"] = str(ev["classAfter"])
                if st["curClass"] not in st["owned"]:
                    st["owned"].append(st["curClass"])
            gv = ev.get("gainsVec") or []
            if len(gv) == 9:
                st["gainsTotal"] = [st["gainsTotal"][i] + int(gv[i]) for i in range(9)]
        elif et == "exam":
            if ev.get("levelAfter") is not None:
                st["level"] = int(ev["levelAfter"])
            tgt = ev.get("examTarget") or ev.get("classAfter")
            if ev.get("examPassed") is not False and tgt:
                if tgt not in st["owned"]:
                    st["owned"].append(str(tgt))
                if ev.get("classAfter"):
                    st["curClass"] = str(ev["classAfter"])
        elif et == "skip":
            if ev.get("levelAfter") is not None:
                st["level"] = int(ev["levelAfter"])
        elif et == "change_class":
            if ev.get("classAfter"):
                st["curClass"] = str(ev["classAfter"])
                if st["curClass"] not in st["owned"]:
                    st["owned"].append(st["curClass"])
        elif et in ("skill_update", "snapshot_sync"):
            if ev.get("levelAfter") is not None:
                st["level"] = int(ev["levelAfter"])
            if ev.get("classAfter"):
                st["curClass"] = str(ev["classAfter"])
                if st["curClass"] not in st["owned"]:
                    st["owned"].append(st["curClass"])
            if isinstance(ev.get("skillsDelta"), dict):
                for k, v in ev["skillsDelta"].items():
                    if v:
                        st["skills"][str(k)] = str(v)

        st["eventCount"] += 1
        if ev.get("source") == SOURCE_CLIENT:
            st["clientEventCount"] += 1
        else:
            st["serverEventCount"] += 1
        st["lastSource"] = ev.get("source")
        st["lastEventId"] = ev.get("id")
    return st


def merge_and_reconcile_events(
    server_events: list[dict[str, Any]],
    client_events: list[dict[str, Any]],
) -> dict[str, Any]:
    """合并服务器事件流与客户端本地事件流：已被服务器同种子或更高等级吸收的客户端事件自动标记消解。"""
    srv_by_char_seed: set[tuple[str, int]] = set()
    srv_ids: set[str] = set()
    srv_max_lv: dict[str, int] = {}
    for ev in (server_events or []):
        if ev.get("id"):
            srv_ids.add(str(ev["id"]))
        ch = str(ev.get("char") or "")
        if ev.get("consumesSeed") and ev.get("seedBefore") is not None:
            srv_by_char_seed.add((ch, int(ev["seedBefore"])))
        if ev.get("levelAfter") is not None:
            lv = int(ev["levelAfter"])
            if ch not in srv_max_lv or lv > srv_max_lv[ch]:
                srv_max_lv[ch] = lv

    active_client: list[dict[str, Any]] = []
    absorbed_client: list[dict[str, Any]] = []
    for ev in (client_events or []):
        ch = str(ev.get("char") or "")
        eid = str(ev.get("id") or "")
        absorbed = False
        if eid and eid in srv_ids:
            absorbed = True
        elif ev.get("consumesSeed") and ev.get("seedBefore") is not None and (ch, int(ev["seedBefore"])) in srv_by_char_seed:
            absorbed = True
        elif ev.get("levelAfter") is not None and ch in srv_max_lv and int(ev["levelAfter"]) <= srv_max_lv[ch] and ev.get("type") in ("level_up", "snapshot_sync"):
            absorbed = True
        if absorbed:
            absorbed_client.append(ev)
        else:
            active_client.append(ev)

    merged = list(server_events or []) + active_client
    return {
        "merged": merged,
        "activeClient": active_client,
        "absorbedClient": absorbed_client,
    }


def build_server_event_log(profile_id: str = DEFAULT_PROFILE_ID) -> dict[str, Any]:
    """从仓库权威数据（run_plans.records + current_stats + route_config）构建全员标准服务器事件日志。"""
    import run_plans as R  # noqa: E402

    shot_key = R.SHOT_KEY
    profiles_chars: dict[str, list[dict[str, Any]]] = {}
    all_events: list[dict[str, Any]] = []

    for name in R.ORDER:
        recs = R.records(name)
        sh = R.shot(name) or {}
        cur_seed, cur_lv = R.current_state(name)
        char_events: list[dict[str, Any]] = []
        last_cls = sh.get("class") or (R.OWNED.get(name) or ["平民"])[0]
        seq = 0
        for rec in recs:
            seq += 1
            sd = rec.get("seed")
            ok = rec.get("ok")
            cls = str(rec.get("cls") or "")
            frm = rec.get("frm")
            to = rec.get("to")
            gains_vec = list(rec.get("gains") or [0] * 9)
            idx_key = str(rec.get("idx") or seq)
            note = str(rec.get("note") or "")
            rec_origin = str(rec.get("origin") or (ORIGIN_SNAPSHOT_UPLOAD if rec.get("inferred") else ORIGIN_RNG_INFERRED))
            if ok is True:
                et = "level_up"
                cls_after = cls or last_cls
                ev = make_event(
                    char=name,
                    event_type=et,
                    seq=seq,
                    source=SOURCE_SERVER,
                    origin=rec_origin,
                    profile_id=profile_id,
                    seed_before=sd,
                    consumes_seed=True,
                    level_before=frm,
                    level_after=to if to is not None else (frm + 1 if frm is not None else None),
                    class_before=last_cls,
                    class_after=cls_after,
                    gains_vec=gains_vec,
                    step_key=idx_key,
                    shot_key=shot_key,
                    actor="server",
                    note=note or (f"上传快照实录 {idx_key}" if rec_origin == ORIGIN_SNAPSHOT_UPLOAD else f"过往观星记录 #{idx_key}"),
                )
                last_cls = cls_after
            elif ok is False:
                et = "exam" if cls else "skip"
                ev = make_event(
                    char=name,
                    event_type=et,
                    seq=seq,
                    source=SOURCE_SERVER,
                    origin=rec_origin,
                    profile_id=profile_id,
                    seed_before=sd,
                    consumes_seed=True,
                    level_before=frm,
                    level_after=frm,
                    class_before=last_cls,
                    class_after=cls or last_cls,
                    exam_target=cls or None,
                    exam_passed=True if cls else None,
                    gains_vec=[0] * 9,
                    step_key=idx_key,
                    shot_key=shot_key,
                    actor="server",
                    note=note or (f"考试记录 #{idx_key}" if cls else f"跳过记录 #{idx_key}"),
                )
            else:
                # 隐藏耗种步（未记具体职业/升级，但确实推进 1 步种子）
                ev = make_event(
                    char=name,
                    event_type="skip",
                    seq=seq,
                    source=SOURCE_SERVER,
                    origin=ORIGIN_RNG_INFERRED,
                    profile_id=profile_id,
                    seed_before=sd,
                    consumes_seed=True,
                    level_before=frm,
                    level_after=frm,
                    class_before=last_cls,
                    class_after=last_cls,
                    gains_vec=[0] * 9,
                    step_key=idx_key,
                    shot_key=shot_key,
                    actor="server",
                    note=note or f"未记录的历史考试/跳过步 #{idx_key}",
                )
            char_events.append(ev)
            all_events.append(ev)

        # 验证最终锚点：有种子的最后一条事件 seedAfter 必须与 current_state(name) 严格一致
        seeded = [e for e in char_events if e["seedAfter"] is not None]
        if seeded and cur_seed is not None and seeded[-1]["seedAfter"] != cur_seed:
            raise ValueError(
                f"{name} 事件链末端种子 {seeded[-1]['seedAfter']} 与 current_state {cur_seed} 不一致！"
            )
        profiles_chars[name] = char_events

    return {
        "schemaVersion": EVENT_LOG_SCHEMA_VERSION,
        "description": "全站统一事件溯源乱数变更日志（Server 与 Client 同构，唯一区别为 source: server_data | client_local；origin 细分过往乱数推算 / 上传快照 / 本地更新；按 profileId 分区支持多用户扩展）。",
        "shotKey": shot_key,
        "defaultProfileId": profile_id,
        "sources": {
            SOURCE_SERVER: "服务器端数据更改",
            SOURCE_CLIENT: "网页本地更改",
        },
        "origins": dict(ORIGIN_LABELS),
        "profiles": {
            profile_id: {
                "profileId": profile_id,
                "label": "默认主档（迪托利希篇）",
                "shotKey": shot_key,
                "totalEvents": len(all_events),
                "seedConsumingEvents": sum(1 for e in all_events if e["consumesSeed"]),
                "characters": profiles_chars,
            }
        },
    }


def write_server_event_log(
    path: str | Path = DEFAULT_EVENT_LOG_PATH,
    profile_id: str = DEFAULT_PROFILE_ID,
) -> dict[str, Any]:
    payload = build_server_event_log(profile_id=profile_id)
    save_event_log(payload, path=path)
    return payload


def load_event_log(path: str | Path = DEFAULT_EVENT_LOG_PATH) -> dict[str, Any]:
    p = Path(path)
    if not p.is_file():
        return build_server_event_log()
    return json.loads(p.read_text(encoding="utf-8"))


def save_event_log(payload: dict[str, Any], path: str | Path = DEFAULT_EVENT_LOG_PATH) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    if p.is_file() and p.read_text(encoding="utf-8") == text:
        return
    p.write_text(text, encoding="utf-8")


def ingest_client_events(
    client_events: list[dict[str, Any]],
    *,
    profile_id: str | None = None,
    log_payload: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], int]:
    """零转换合入客户端导出的 RngEvent 列表：校验 Schema 后仅翻转 source 为 server_data 并按序去重追加。"""
    base = json.loads(json.dumps(log_payload)) if log_payload is not None else load_event_log()
    added = 0
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for raw_ev in (client_events or []):
        errs = validate_event(raw_ev)
        if errs:
            raise ValueError(f"非法客户端事件 {raw_ev.get('id')}: {'; '.join(errs)}")
        prof_id = str(profile_id or raw_ev.get("profileId") or DEFAULT_PROFILE_ID)
        profs = base.setdefault("profiles", {})
        prof = profs.setdefault(
            prof_id,
            {
                "profileId": prof_id,
                "label": prof_id,
                "shotKey": raw_ev.get("shotKey") or base.get("shotKey") or "",
                "totalEvents": 0,
                "seedConsumingEvents": 0,
                "characters": {},
            },
        )
        chars_map = prof.setdefault("characters", {})
        ch = raw_ev["char"]
        existing = chars_map.setdefault(ch, [])
        existing_ids = {e.get("id") for e in existing}
        existing_seeds = {e.get("seedBefore") for e in existing if e.get("consumesSeed") and e.get("seedBefore") is not None}
        if raw_ev["id"] in existing_ids:
            continue
        if raw_ev.get("consumesSeed") and raw_ev.get("seedBefore") is not None and raw_ev["seedBefore"] in existing_seeds:
            continue
        next_seq = (max((int(e.get("seq", 0)) for e in existing), default=0)) + 1
        promoted = dict(raw_ev)
        promoted["source"] = SOURCE_SERVER
        promoted["profileId"] = prof_id
        promoted["seq"] = next_seq
        if not promoted.get("at"):
            promoted["at"] = now_iso
        existing.append(promoted)
        added += 1

    for prof in (base.get("profiles") or {}).values():
        all_ev = [e for lst in (prof.get("characters") or {}).values() for e in lst]
        prof["totalEvents"] = len(all_ev)
        prof["seedConsumingEvents"] = sum(1 for e in all_ev if e.get("consumesSeed"))
    return base, added
