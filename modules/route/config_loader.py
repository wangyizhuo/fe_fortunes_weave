"""路线规划 · 纯配置加载器（将配置数据 config/route_config.json 与规划逻辑彻底解耦）。"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ROUTE_CONFIG = ROOT / "config" / "route_config.json"


@dataclass(frozen=True)
class RouteConfig:
    raw: dict[str, Any]
    shot_key: str
    horizon_min_level: int
    horizon_min_steps: int
    horizon_max_level: int
    stop_on_bad_at_or_after: int
    renown: int | None
    max_exams: int
    equal_seeds: bool
    train_to_pass: bool
    magic_min_weight: int
    min_exam_gain: float
    p2_skip_below: int
    p3_skip_below: int
    p2_weight5_rule: dict[str, Any]
    p3_weight5_rule: dict[str, Any]
    dynamic_str_weight_rule: dict[str, Any]
    lock_str_weight: set[str]
    adv_exam_min_level: int
    adv_early_timing_rule: dict[str, Any]
    order: list[str]
    p0: set[str]
    p1: set[str]
    p2: set[str]
    p3: set[str]
    permit_gold: dict[str, int]
    exam_pass_inventory: dict[str, int]
    gold_per_pt: dict[str, float]
    skip_rule: dict[str, dict[str, Any]]
    bad_exam_rule: dict[str, Any]
    train_allowed: dict[str, bool]
    train_pts: dict[str, float]
    physical: list[str]
    mounted: list[str]
    magic: list[str]
    all_classes: list[str]
    owned: dict[str, list[str]]
    exclude: dict[str, list[str]]
    required: dict[str, list[str]]
    required_adv: dict[str, list[str]]
    skip_take: dict[str, list[str]]
    prefer: dict[str, dict[str, float]]
    confident: dict[str, list[str]]
    tiebreak: dict[str, list[str]]
    exam_at_override: dict[str, dict[str, int]]
    train_case: dict[str, list[str]]
    no_skip_seeds: dict[str, set[int]]
    mount: dict[str, tuple[str, Callable[[int], int]]]
    boost: dict[str, tuple[list[int], str]]
    level_fix: dict[str, int]
    extra_after: dict[str, list[dict[str, Any]]]
    record_fix: dict[str, dict[int, dict[str, Any]]]
    replan_from_shot: set[str]
    keep_after_shot: dict[str, int]
    hidden_done: dict[str, list[str]]
    hidden_note: dict[str, str]
    skills: list[str]
    ranks: list[str]
    adv_classes: dict[str, list[str]]
    adv_role_plan: dict[str, dict[str, Any]]
    p2_allowed_adv: dict[str, list[str]]
    p3_allowed_adv: dict[str, list[str]]
    route_mount_rules: dict[str, Any]


DEFAULT_ROUTE_MOUNT_RULES: dict[str, Any] = {
    "currentRoute": "dietrich",
    "currentPart": 1,
    "part1WildMountsAvailable": False,
    "wildHorseUnlockPart": 3,
    "wildMountUnlockNote": (
        "第 1 部仅凯伊篇大地图可捕获野生坐骑；迪托利希篇（第 1 部）大地图无野生马及其他野生坐骑，"
        "仅伊欧自带专属马「罗西南」为例外；野生马/汗血马/莫诺凯洛斯/黑马等均须第 3 部救世篇（或凯伊篇）才可获取。"
        "迪线第 1 部其余角色考/转战车兵、轻骑兵、森林骑士、荣光骑士等骑马职时均使用默认马（0 坐骑成长加成）。"
    ),
    "part1DietrichExceptions": {
        "伊欧": ["RID_ロシナン"],
    },
}


def is_mount_available_in_part1_dietrich(
    mount_id: str,
    char_name: str | None = None,
    *,
    mount_type: str | None = None,
    rules: dict[str, Any] | None = None,
) -> tuple[bool, str, str]:
    """判定坐骑在当前路线/部数（默认迪托利希篇第 1 部）是否可获取。

    返回 (available, scope, label)：
      - default        : 默认基础坐骑（RID_デフォルト*，全员可用，0 加成）
      - part1_personal : 迪线第 1 部角色自带专属坐骑（仅伊欧「罗西南」）
      - other_owner    : 他人专属坐骑（迪线第 1 部其他角色不可用）
      - part3_or_kai   : 须第 3 部救世篇或凯伊篇才可获取的野生/他线坐骑
      - unlocked       : 第 3 部救世篇或凯伊篇已开放全部野生坐骑
    """
    r = {**DEFAULT_ROUTE_MOUNT_RULES, **(rules or {})}
    mid = str(mount_id or "")
    if not mid or mid.startswith("RID_デフォルト"):
        return (True, "default", "默认坐骑（0 加成）")

    is_dietrich_p1 = (
        str(r.get("currentRoute") or "dietrich") == "dietrich"
        and int(r.get("currentPart") or 1) == 1
        and not bool(r.get("part1WildMountsAvailable", False))
    )
    if not is_dietrich_p1:
        return (True, "unlocked", "当前部数可用")

    exc_map = r.get("part1DietrichExceptions") or {}
    owner_of_mount = ""
    for owner, mids in exc_map.items():
        if mid in (mids or []):
            owner_of_mount = str(owner)
            break

    if owner_of_mount:
        if char_name is None or str(char_name) == owner_of_mount:
            return (True, "part1_personal", f"迪线第1部唯一马匹（仅{owner_of_mount}自带）")
        return (False, "other_owner", f"{owner_of_mount}专属（迪线第1部其他角色无马）")

    is_horse = (mount_type == "马") or any(k in mid for k in ("馬", "ユニコーン", "ロシナン"))
    if is_horse:
        return (False, "part3_or_kai", "仅第3部救世篇/凯伊篇可获（迪线第1部无马）")
    return (False, "part3_or_kai", "仅第3部救世篇/凯伊篇可捕（迪线第1部无野生坐骑）")


def validate_route_mounts(raw_or_cfg: dict[str, Any] | RouteConfig) -> list[str]:
    """校验 route_config.json 中的 mount 配置是否符合当前路线/部数的坐骑获取铁律。"""
    raw = raw_or_cfg.raw if isinstance(raw_or_cfg, RouteConfig) else (raw_or_cfg or {})
    rules = {**DEFAULT_ROUTE_MOUNT_RULES, **(raw.get("routeMountRules") or {})}
    mount_map = raw.get("mount") or {}
    errors: list[str] = []
    for char_name, m_entry in mount_map.items():
        mid = m_entry.get("id") if isinstance(m_entry, dict) else (m_entry[0] if isinstance(m_entry, (list, tuple)) and m_entry else "")
        ok, _scope, lbl = is_mount_available_in_part1_dietrich(str(mid or ""), str(char_name), rules=rules)
        if not ok:
            errors.append(f"{char_name} 配置了非法坐骑 {mid}：{lbl}")
    return errors


def native_classes_of(raw_or_cfg: RouteConfig | dict[str, Any], name: str) -> list[str]:
    """返回角色唯一权威「本命职业」列表（来自 config/route_config.json advRolePlan 的 nativeMid ∪ primaryPart1 ∪ laterIdeal）。"""
    if isinstance(raw_or_cfg, RouteConfig):
        rp_map = raw_or_cfg.adv_role_plan or {}
    else:
        rp_map = (raw_or_cfg or {}).get("advRolePlan") or {}
    rp = rp_map.get(name) or {}
    return list(
        dict.fromkeys(
            [
                *(rp.get("nativeMid") or []),
                *(rp.get("primaryPart1") or []),
                *(rp.get("laterIdeal") or []),
            ]
        )
    )


def _make_mount_fn(thresholds: list[dict[str, int]]) -> Callable[[int], int]:
    ordered = sorted(thresholds, key=lambda x: -x["minLevel"])

    def fn(lv: int) -> int:
        for t in ordered:
            if lv >= t["minLevel"]:
                return t["mountLevel"]
        return ordered[-1]["mountLevel"]

    return fn


def load_route_config(path: str | Path = DEFAULT_ROUTE_CONFIG) -> RouteConfig:
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)

    owned = {n: list(cs) for n, cs in raw["owned"].items()}
    for n in owned:
        if "平民" not in owned[n]:
            owned[n].append("平民")

    cls_cfg = raw["classes"]
    physical = list(cls_cfg["physical"]) + list(cls_cfg["mounted"])
    mounted = list(cls_cfg["mounted"])
    magic = list(cls_cfg["magic"])
    all_classes = physical + magic

    tiers_raw = raw.get("tiers") or {}
    p0_set = set(tiers_raw.get("P0") or [])
    if "P3" in tiers_raw:
        p3_set = set(tiers_raw.get("P3") or [])
        p1_set = set(tiers_raw.get("P1") or [])
        p2_set = set(tiers_raw.get("P2") or [])
        for n in raw["order"]:
            if n not in p0_set and n not in p1_set and n not in p2_set and n not in p3_set:
                p2_set.add(n)
    else:
        p3_set = set(tiers_raw.get("P2") or [])
        p1_set = set(tiers_raw.get("P1") or [])
        p2_set = {n for n in raw["order"] if n not in p0_set and n not in p1_set and n not in p3_set}

    p3_w5_rule = dict(
        raw.get(
            "p3Weight5Rule",
            raw.get(
                "p2Weight5Rule",
                {
                    "enabled": True,
                    "minWeight": 5,
                    "skipZeroW5Cap": 6,
                    "waiveExamGoldOnW5Gain": True,
                    "allowExtraTraining": False,
                    "notifyTrainedW5Options": True,
                    "advMustBePrimary": True,
                },
            ),
        )
    )
    adv_role_plan = {k: dict(v) for k, v in (raw.get("advRolePlan") or {}).items()}
    req_adv_map = {k: list(v) for k, v in raw.get("requiredAdv", {}).items()}

    # 读取职业阶级映射以区分 Tier-3 上级与 Tier-4 最上级（不硬编码名单）
    tier_by_cls: dict[str, str] = {}
    fw_cls_path = ROOT / "levelup" / "rng" / "fw_classes.json"
    if fw_cls_path.is_file():
        for cl in json.loads(fw_cls_path.read_text(encoding="utf-8")):
            if cl.get("name"):
                tier_by_cls[cl["name"]] = str(cl.get("tier") or "")

    # P3 铁律（继承原 P2 铁律）：P3 角色高级职业（上级/最上级）严格仅限本命（primaryPart1 + laterIdeal + requiredAdv），
    # 严禁为了纯数值成长优化去转非本命高级职业。
    p3_allowed_adv: dict[str, list[str]] = {}
    if p3_w5_rule.get("advMustBePrimary", True):
        for n in p3_set:
            rp = adv_role_plan.get(n) or {}
            allowed = list(
                dict.fromkeys(
                    list(rp.get("primaryPart1") or [])
                    + list(rp.get("laterIdeal") or [])
                    + list(req_adv_map.get(n) or [])
                )
            )
            if allowed:
                p3_allowed_adv[n] = allowed

    adv_classes: dict[str, list[str]] = {}
    for n, grp in cls_cfg.get("advGroup", {}).items():
        if n in p3_allowed_adv:
            adv_classes[n] = [
                c for c in p3_allowed_adv[n]
                if not tier_by_cls or tier_by_cls.get(c) == "上级"
            ]
        else:
            base = list(cls_cfg.get(grp, []))
            extra = list(cls_cfg.get("advExtra", {}).get(n, []))
            adv_classes[n] = list(dict.fromkeys(base + extra))

    route_mount_rules = {**DEFAULT_ROUTE_MOUNT_RULES, **(raw.get("routeMountRules") or {})}
    mount = {
        n: (m["id"], _make_mount_fn(m["levelThresholds"]))
        for n, m in raw.get("mount", {}).items()
    }
    boost = {
        n: (list(v["stats"]), v["note"])
        for n, v in raw.get("boost", {}).items()
    }
    record_fix = {
        n: {int(k): v for k, v in fixes.items()}
        for n, fixes in raw.get("recordFix", {}).items()
    }
    no_skip_seeds = {
        n: set(seeds)
        for n, seeds in raw.get("noSkipSeeds", {}).items()
    }
    p3_skip_below_val = int(raw.get("p3SkipBelow", raw.get("p2SkipBelow", 6)))

    return RouteConfig(
        raw=raw,
        shot_key=raw["shotKey"],
        horizon_min_level=raw["horizon"]["minLevel"],
        horizon_min_steps=raw["horizon"]["minSteps"],
        horizon_max_level=raw["horizon"].get("maxLevel", 37),
        stop_on_bad_at_or_after=raw["horizon"].get("stopOnBadAtOrAfter", 34),
        renown=raw.get("renown"),
        max_exams=raw["maxExams"],
        equal_seeds=bool(raw["equalSeeds"]),
        train_to_pass=bool(raw["trainToPass"]),
        magic_min_weight=raw["magicMinWeight"],
        min_exam_gain=float(raw["minExamGain"]),
        p2_skip_below=p3_skip_below_val,
        p3_skip_below=p3_skip_below_val,
        p2_weight5_rule=p3_w5_rule,
        p3_weight5_rule=p3_w5_rule,
        dynamic_str_weight_rule=dict(
            raw.get(
                "dynamicStrWeightRule",
                {
                    "enabled": True,
                    "modBase": 10,
                    "remainders": [7, 8, 9],
                    "lookaheadLevels": 5,
                    "forcedWeight": 5,
                },
            )
        ),
        lock_str_weight=set(raw.get("lockStrWeight", [])),
        adv_exam_min_level=int(raw.get("advExamMinLevel", 32)),
        adv_early_timing_rule=dict(
            raw.get(
                "advEarlyTimingRule",
                {
                    "enabled": True,
                    "minTierRank": 3,
                    "ptsPerEarlyLevel": 1.5,
                    "minAdvUsedLevels": 1,
                    "zeroUsePenalty": 3.0,
                },
            )
        ),
        order=list(raw["order"]),
        p0=p0_set,
        p1=p1_set,
        p2=p2_set,
        p3=p3_set,
        permit_gold=dict(raw["permitGold"]),
        exam_pass_inventory={k: int(v) for k, v in raw.get("examPassInventory", {}).items()},
        gold_per_pt=dict(raw["goldPerPt"]),
        skip_rule={k: dict(v) for k, v in raw["skipRule"].items()},
        bad_exam_rule=dict(raw.get("badExamRule") or {"cap": 8, "pct": 0.35, "or": True}),
        train_allowed=dict(raw["trainAllowed"]),
        train_pts=dict(raw["trainPts"]),
        physical=physical,
        mounted=mounted,
        magic=magic,
        all_classes=all_classes,
        owned=owned,
        exclude={k: list(v) for k, v in raw.get("exclude", {}).items()},
        required={k: list(v) for k, v in raw.get("required", {}).items()},
        required_adv=req_adv_map,
        skip_take={k: list(v) for k, v in raw.get("skipTake", {}).items()},
        prefer={k: dict(v) for k, v in raw.get("prefer", {}).items()},
        confident={k: list(v) for k, v in raw.get("confident", {}).items()},
        tiebreak={k: list(v) for k, v in raw.get("tiebreak", {}).items()},
        exam_at_override={k: dict(v) for k, v in raw.get("examAtOverride", {}).items()},
        train_case={k: list(v) for k, v in raw.get("trainCase", {}).items()},
        no_skip_seeds=no_skip_seeds,
        mount=mount,
        boost=boost,
        level_fix=dict(raw.get("levelFix", {})),
        extra_after={k: list(v) for k, v in raw.get("extraAfter", {}).items()},
        record_fix=record_fix,
        replan_from_shot=set(raw.get("replanFromShot", [])),
        keep_after_shot=dict(raw.get("keepAfterShot", {})),
        hidden_done={k: list(v) for k, v in raw.get("hiddenDone", {}).items()},
        hidden_note=dict(raw.get("hiddenNote", {})),
        skills=list(raw["skills"]),
        ranks=list(raw["ranks"]),
        adv_classes=adv_classes,
        adv_role_plan=adv_role_plan,
        p2_allowed_adv=p3_allowed_adv,
        p3_allowed_adv=p3_allowed_adv,
        route_mount_rules=route_mount_rules,
    )
