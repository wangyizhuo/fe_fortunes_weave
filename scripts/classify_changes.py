"""按修改文件路径智能分类变更类型，驱动本地与 GitHub Actions 增量构建/校验。

分类规则（严格区分「纯数据记录」「纯前端修改」「路线/算法/架构代码修改」）：
  - data-only : 仅改动非路线业务纯数据（如 explore/items/affinity 的 JSON/TSV）→ 只重建受影响模块 JSON + 跑模块单测，不跑路线规划器与全量检查
  - web-only  : 仅改动 web/ 纯静态前端 → 只跑前端 JS 单测 + --web-only 构建 + 前端架构检查
  - full      : 改动路线数据/规划算法/Python 服务代码/构建脚本/测试/CI → 跑完整构建与全套检查

用法：
  python3 scripts/classify_changes.py --files config/explore_config.json
  python3 scripts/classify_changes.py --base origin/main --head HEAD --github-output
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Iterable

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from modules.registry import COMPUTED_DATA_MODULES  # noqa: E402

# 非路线纯数据文件 → 对应 build_site.py 模块名（无需触发 route 规划器与重型检查）
NON_ROUTE_DATA_PREFIXES: tuple[tuple[str, str], ...] = (
    ("config/explore_config.json", "explore"),
    ("config/chapter_plan.json", "explore"),
    ("config/sidequests_data.json", "explore"),
    ("config/metadata/", "explore"),
    ("config/explore_map_ref.json", "explore"),
    ("config/weapon_tier_ref.json", "explore"),
    ("config/items_config.json", "items"),
    ("config/skills_config.json", "skills"),
    ("config/community_skills_ref.json", "skills"),
    ("config/fireemblem_top_recruitment.json", "skills"),
    ("config/recruit_quests.json", "skills"),
    ("dietrich/shops-src/", "items"),
    ("meals/", "affinity"),
)

# 路线纯数据/算法文件（只要改动任一项，必须走 full 路线重算与全检）
ROUTE_OR_CODE_PREFIXES: tuple[str, ...] = (
    "config/route_config.json",
    "levelup/rng/",
    "levelup/",
    "modules/",
    "build_site.py",
    "tests/",
    "scripts/",
    ".github/",
)

# 游戏基础静态数据文件（如世界地图/职业/技能/外传/支线/招募/道具元数据）：
# 只有改动这些文件时才需要与外部数据源做一致性 verification；其余改动（含进度快照/库存/前端/规划代码）一律零外网！
GAME_DATA_PREFIXES: tuple[str, ...] = (
    "config/metadata/",
    "levelup/rng/fw_classes.json",
    "config/fireemblem_top_recruitment.json",
    "config/recruit_quests.json",
    "config/sidequests_data.json",
    "config/community_skills_ref.json",
    "config/explore_map_ref.json",
    "config/weapon_tier_ref.json",
)

DOC_ONLY_FILES = {"README.md", "AGENTS.md", ".gitignore"}


def is_game_data_path(path: str) -> bool:
    p = path.strip().lstrip("./")
    if p in ("config/metadata/sync_manifest.json", "config/metadata/verification_ledger.json"):
        return False
    return any(p == pref or (pref.endswith("/") and p.startswith(pref)) for pref in GAME_DATA_PREFIXES)


def _match_non_route_data(path: str) -> list[str]:
    mods: list[str] = []
    if path == "config/weapon_tier_ref.json":
        return ["explore", "items"]
    if path == "meals/four_routes_recruit.json":
        return ["affinity", "skills"]
    if path in ("meals/meal_config.json", "meals/diet_tab.json"):
        return ["affinity", "explore", "skills"]
    for prefix, mod in NON_ROUTE_DATA_PREFIXES:
        if prefix.endswith("/"):
            if path.startswith(prefix):
                mods.append(mod)
        elif path == prefix:
            mods.append(mod)
    return mods


def discover_unit_test_modules() -> list[str]:
    """自动发现 tests/ 下除浏览器 E2E 外的全部 Python 单元测试模块，杜绝新增测试文件被漏跑。"""
    tests_dir = ROOT / "tests"
    if not tests_dir.is_dir():
        return ["tests.test_modules", "tests.test_logic_integrity", "tests.test_two_stage_planner"]
    mods = sorted(
        f"tests.{p.stem}"
        for p in tests_dir.glob("test_*.py")
        if p.stem != "test_browser_e2e"
    )
    return mods or ["tests.test_modules", "tests.test_logic_integrity", "tests.test_two_stage_planner"]


def classify_paths(paths: Iterable[str]) -> dict[str, object]:
    """根据变更文件路径列表返回精确的构建与校验计划（纯函数，便于单元测试）。"""
    clean = [p.strip().lstrip("./") for p in paths if p and p.strip()]
    game_data_files = [p for p in clean if is_game_data_path(p)]
    all_unit_mods = discover_unit_test_modules()
    if not clean:
        return {
            "category": "full",
            "modules": list(COMPUTED_DATA_MODULES),
            "run_js_tests": True,
            "run_unit_tests": all_unit_mods,
            "run_route_checks": True,
            "checks_args": [],
            "game_data_changed": False,
            "game_data_files": [],
            "files": [],
        }

    if all(p in DOC_ONLY_FILES or p.startswith(".agents/") or p.startswith(".claude/") for p in clean):
        return {
            "category": "docs-only",
            "modules": [],
            "run_js_tests": False,
            "run_unit_tests": [],
            "run_route_checks": False,
            "checks_args": [],
            "game_data_changed": False,
            "game_data_files": [],
            "files": clean,
        }

    affected_data_mods: list[str] = []
    has_web = False
    has_route_or_code = False

    for p in clean:
        if p in DOC_ONLY_FILES or p.startswith(".agents/") or p.startswith(".claude/"):
            continue
        if p.startswith("web/"):
            has_web = True
            continue
        data_mods = _match_non_route_data(p)
        if data_mods:
            for m in data_mods:
                if m not in affected_data_mods:
                    affected_data_mods.append(m)
            continue
        if any(p == pref or (pref.endswith("/") and p.startswith(pref)) for pref in ROUTE_OR_CODE_PREFIXES):
            has_route_or_code = True
            continue
        # 未知路径保守走 full
        has_route_or_code = True

    if has_route_or_code:
        return {
            "category": "full",
            "modules": list(COMPUTED_DATA_MODULES),
            "run_js_tests": True,
            "run_unit_tests": all_unit_mods,
            "run_route_checks": True,
            "checks_args": [],
            "game_data_changed": bool(game_data_files),
            "game_data_files": game_data_files,
            "files": clean,
        }

    if has_web and not affected_data_mods:
        return {
            "category": "web-only",
            "modules": [],
            "run_js_tests": True,
            "run_unit_tests": [],
            "run_route_checks": False,
            "checks_args": ["A1", "A2", "A3"],
            "game_data_changed": False,
            "game_data_files": [],
            "files": clean,
        }

    if affected_data_mods and not has_web:
        return {
            "category": "data-only",
            "modules": affected_data_mods,
            "run_js_tests": False,
            "run_unit_tests": ["tests.test_modules"],
            "run_route_checks": False,
            "checks_args": ["A1", "A2"],
            "game_data_changed": bool(game_data_files),
            "game_data_files": game_data_files,
            "files": clean,
        }

    # 同时改了非路线纯数据 + web/
    return {
        "category": "data-and-web",
        "modules": affected_data_mods,
        "run_js_tests": True,
        "run_unit_tests": ["tests.test_modules"],
        "run_route_checks": False,
        "checks_args": ["A1", "A2", "A3"],
        "game_data_changed": bool(game_data_files),
        "game_data_files": game_data_files,
        "files": clean,
    }


def git_changed_files(base: str, head: str) -> list[str]:
    try:
        out = subprocess.check_output(
            ["git", "diff", "--name-only", base, head],
            cwd=str(ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return [line.strip() for line in out.splitlines() if line.strip()]
    except Exception:
        return []


def git_staged_files() -> list[str]:
    try:
        out = subprocess.check_output(
            ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR"],
            cwd=str(ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return [line.strip() for line in out.splitlines() if line.strip()]
    except Exception:
        return []


def main() -> None:
    ap = argparse.ArgumentParser(description="按文件路径分类变更，驱动增量构建与 CI")
    ap.add_argument("--base", default="", help="git diff base ref")
    ap.add_argument("--head", default="HEAD", help="git diff head ref")
    ap.add_argument("--staged", action="store_true", help="检查当前 git staged 文件列表")
    ap.add_argument("--files", nargs="*", default=None, help="显式传入文件路径列表")
    ap.add_argument("--github-output", action="store_true", help="输出到 $GITHUB_OUTPUT")
    args = ap.parse_args()

    if args.files is not None:
        paths = args.files
    elif args.staged:
        paths = git_staged_files()
    elif args.base:
        paths = git_changed_files(args.base, args.head)
    else:
        paths = git_changed_files("HEAD~1", "HEAD")

    result = classify_paths(paths)
    print(json.dumps(result, ensure_ascii=False, indent=2))

    if args.github_output and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as fh:
            fh.write(f"category={result['category']}\n")
            fh.write(f"modules={','.join(result['modules'])}\n")
            fh.write(f"run_js_tests={'true' if result['run_js_tests'] else 'false'}\n")
            fh.write(f"run_unit_tests={' '.join(result['run_unit_tests'])}\n")
            fh.write(f"run_route_checks={'true' if result['run_route_checks'] else 'false'}\n")
            fh.write(f"checks_args={' '.join(result['checks_args'])}\n")


if __name__ == "__main__":
    main()
