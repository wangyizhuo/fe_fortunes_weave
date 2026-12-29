"""全站业务模块与配置文件单一权威注册表（Single Source of Truth）。

设计目标（可扩展性 & 一致性）：
  - 新增或调整业务数据模块时，只需在此注册一次，build_site.py、scripts/classify_changes.py、
    levelup/rng/checks.py（A1/A3/A4）自动同步，彻底消除多处手写模块列表导致遗漏的问题。
  - 零重型依赖（仅标准库），导入耗时 < 1ms。
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class DataModuleSpec:
    name: str
    label_zh: str
    filename: str
    input_paths: tuple[str, ...]
    incremental_cached: bool = True


COMPUTED_DATA_MODULE_SPECS: tuple[DataModuleSpec, ...] = (
    DataModuleSpec(
        name="affinity",
        label_zh="友好度培养",
        filename="affinity.json",
        input_paths=("meals", "modules/affinity"),
    ),
    DataModuleSpec(
        name="items",
        label_zh="道具与材料采集",
        filename="items.json",
        input_paths=(
            "config/items_config.json",
            "config/weapon_tier_ref.json",
            "config/explore_config.json",
            "config/explore_map_ref.json",
            "config/sidequests_data.json",
            "config/fireemblem_top_recruitment.json",
            "config/metadata/hyperwiki_barter.json",
            "config/metadata/hyperwiki_obtain_chapters.json",
            "config/metadata/weapon_effectiveness.json",
            "config/metadata/map_unlocks.json",
            "config/metadata/fw_items.json",
            "config/metadata/fw_misc.json",
            "config/metadata/fw_quests.json",
            "config/metadata/fw_paralogues.json",
            "config/metadata/world_map_fetop.json",
            "dietrich/shops-src",
            "modules/items",
        ),
    ),
    DataModuleSpec(
        name="explore",
        label_zh="探索与章节规划",
        filename="explore.json",
        input_paths=(
            "config/explore_config.json",
            "config/chapter_plan.json",
            "config/sidequests_data.json",
            "config/explore_map_ref.json",
            "config/weapon_tier_ref.json",
            "config/route_config.json",
            "meals/meal_config.json",
            "meals/diet_tab.json",
            "modules/explore",
        ),
    ),
    DataModuleSpec(
        name="classes",
        label_zh="职业图鉴",
        filename="classes.json",
        input_paths=(
            "levelup/rng/fw_classes.json",
            "levelup/rng/fw_skills.json",
            "levelup/rng/fw_weapons.json",
            "levelup/rng/fw_mounts.json",
            "config/route_config.json",
            "levelup/rng/current_stats.json",
            "modules/classes",
        ),
    ),
    DataModuleSpec(
        name="skills",
        label_zh="技能与角色图鉴",
        filename="skills.json",
        input_paths=(
            "levelup/rng/fw_skills.json",
            "levelup/rng/fw_classes.json",
            "levelup/rng/fw_characters.json",
            "levelup/rng/growth_data.json",
            "meals/meal_config.json",
            "meals/diet_tab.json",
            "meals/four_routes_recruit.json",
            "config/fireemblem_top_recruitment.json",
            "config/recruit_quests.json",
            "config/metadata/world_map_fetop.json",
            "config/skills_config.json",
            "config/community_skills_ref.json",
            "config/character_tiers.json",
            "config/route_config.json",
            "levelup/rng/current_stats.json",
            "modules/skills",
        ),
    ),
    DataModuleSpec(
        name="route",
        label_zh="路线规划",
        filename="route.json",
        input_paths=(
            "config/route_config.json",
            "config/rng_event_log.json",
            "config/growth_audit_config.json",
            "config/character_tiers.json",
            "meals/four_routes_recruit.json",
            "levelup/rng",
            "levelup/观星凹点模拟备份-导入.json",
            "modules/route",
            "modules/event_log",
        ),
    ),
)

CHANGELOG_MODULE_SPEC = DataModuleSpec(
    name="changelog",
    label_zh="版本更新日志",
    filename="changelog.json",
    input_paths=("levelup/rng/decisions.json", "config/route_config.json", "modules/changelog"),
    incremental_cached=False,
)

ALL_SITE_MODULE_SPECS: tuple[DataModuleSpec, ...] = (*COMPUTED_DATA_MODULE_SPECS, CHANGELOG_MODULE_SPEC)

COMPUTED_DATA_MODULES: tuple[str, ...] = tuple(s.name for s in COMPUTED_DATA_MODULE_SPECS)
ALL_SITE_MODULES: tuple[str, ...] = tuple(s.name for s in ALL_SITE_MODULE_SPECS)
MODULE_LABELS_ZH: dict[str, str] = {s.name: s.label_zh for s in ALL_SITE_MODULE_SPECS}
MODULE_INPUT_PATHS: dict[str, tuple[str, ...]] = {
    s.name: s.input_paths for s in COMPUTED_DATA_MODULE_SPECS
}

# 所有必须保持独立且 JSON 合法的业务配置文件（由 checks.py A3 自动守卫）
REQUIRED_CONFIG_JSONS: tuple[str, ...] = (
    "config/route_config.json",
    "config/rng_event_log.json",
    "config/growth_audit_config.json",
    "config/character_tiers.json",
    "config/items_config.json",
    "config/explore_config.json",
    "config/chapter_plan.json",
    "config/sidequests_data.json",
    "config/skills_config.json",
    "config/recruit_quests.json",
    "meals/meal_config.json",
    "meals/diet_tab.json",
)

# 严禁进入 HTTP Service Worker 预缓存清单的重型非 HTTP 文件（由 checks.py A4 自动守卫）
SW_FORBIDDEN_ASSETS: tuple[str, ...] = (
    "./data/bundle_data.js",
    "./data/fefw.db",
    "./page_data.json",
)
