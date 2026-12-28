#!/usr/bin/env python3
"""智能分层并行验证与全链路耗时分析入口（取代串行 85s 全量重跑）。

基于历史 531 条执行轨迹分析设计：
  - `--auto`：按 `git status` 变更文件自动调用 `scripts/classify_changes.py` 决策最小验证集并并行执行。
  - `--fast`：并行运行 JS 单测 + Python 非浏览器单测 + checks.py（通常 <10s，零 Chromium 开销）。
  - `--e2e <关键词>`：仅运行匹配的 Playwright E2E 用例（单域迭代 ~8~15s，而非 85s 全量重跑）。
  - `--all`：全量验证，并将 Playwright E2E 用例按 `--workers`（默认 2，适配 2 核 VM）多进程并行执行，
    与 JS 单测 / Python 单测 / checks.py 流水重叠，输出按 phase/nature/module 分组的耗时报告。

用法：
  python3 scripts/fast_verify.py --auto
  python3 scripts/fast_verify.py --fast
  python3 scripts/fast_verify.py --e2e route
  python3 scripts/fast_verify.py --all --workers 2 --record-ledger
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import datetime
import json
import os
import subprocess
import sys
import time
import unittest
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from scripts.classify_changes import classify_paths  # noqa: E402


def discover_e2e_methods() -> list[str]:
    """发现 tests.test_browser_e2e.TestBrowserE2E 下的全部测试方法名（AST 静态解析，无需安装 Playwright）。"""
    import ast

    e2e_file = ROOT / "tests" / "test_browser_e2e.py"
    if e2e_file.exists():
        tree = ast.parse(e2e_file.read_text(encoding="utf-8"))
        for node in tree.body:
            if isinstance(node, ast.ClassDef) and node.name == "TestBrowserE2E":
                names = [
                    item.name
                    for item in node.body
                    if isinstance(item, ast.FunctionDef) and item.name.startswith("test_")
                ]
                if names:
                    return sorted(names)
    suite = unittest.defaultTestLoader.loadTestsFromName("tests.test_browser_e2e.TestBrowserE2E")
    return sorted(t._testMethodName for t in suite)


def detect_dirty_files() -> list[str]:
    proc = subprocess.run(
        ["git", "status", "--porcelain"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    files: list[str] = []
    for line in proc.stdout.splitlines():
        if len(line) >= 4:
            path = line[3:].strip()
            if " -> " in path:
                path = path.split(" -> ", 1)[1].strip()
            path = path.strip('"')
            if path:
                files.append(path)
    return files


def _select_auto_e2e_methods(files: list[str], all_methods: list[str], cat: str) -> list[str]:
    """按变更文件路径精准映射受影响的 E2E 域，避免改单模块被迫全量重跑 9 组浏览器用例。"""
    if cat == "full":
        return list(all_methods)
    pats: set[str] = set()
    for raw in files:
        p = str(raw).replace("\\", "/")
        if any(k in p for k in ("index.html", "styles.css", "app.js", "utils.js", "sticky_header")):
            pats.update(("all_tabs", "sticky", "badge"))
        if any(k in p for k in ("sw.js", "sw-assets", "offline", "sync_logic", "tab_sync", "store.js", "changelog", "manifest")):
            pats.update(("offline_pwa", "pwa_two_version"))
        if any(k in p for k in ("route", "audit", "stargaze", "planner", "plan45")):
            pats.update(("route_plan", "badge", "unequal"))
        if any(k in p for k in ("affinity", "meal", "items", "explore", "chapter", "quests", "place_links", "place_thumb")):
            pats.add("affinity_items_explore")
        if any(k in p for k in ("classes", "skills", "chars", "links_logic")):
            pats.add("codex_classes_skills")
        if "test_browser_e2e" in p:
            return list(all_methods)
    if not pats:
        pats.add("all_tabs")
    return [m for m in all_methods if any(pt in m.lower() for pt in pats)]


def build_verify_plan(
    mode: str,
    e2e_filter: str = "",
    dirty_files: list[str] | None = None,
) -> dict[str, Any]:
    """构建分波次并行验证计划（pure function，可直接单元测试）。"""
    fast_jobs: list[dict[str, Any]] = []
    e2e_methods: list[str] = []
    classification: dict[str, Any] | None = None

    js_files = sorted(str(p.relative_to(ROOT)) for p in (ROOT / "web" / "tests").glob("*.test.js"))

    if mode == "e2e":
        all_m = discover_e2e_methods()
        pat = (e2e_filter or "").strip().lower()
        e2e_methods = [m for m in all_m if not pat or pat in m.lower()]
        return {"mode": mode, "classification": None, "fastJobs": [], "e2eMethods": e2e_methods}

    if mode == "auto":
        files = detect_dirty_files() if dirty_files is None else list(dirty_files)
        classification = classify_paths(files) if files else {"category": "docs-only", "run_js_tests": False, "run_unit_tests": [], "run_route_checks": False, "checks_args": [], "modules": []}
        cat = classification["category"]
        if classification.get("run_js_tests"):
            fast_jobs.append({"id": "js_tests", "phase": "verify", "nature": "verify_unit", "module": "web_core", "cmd": ["node", "--test", *js_files]})
        for mod in classification.get("run_unit_tests") or []:
            fast_jobs.append({"id": mod, "phase": "verify", "nature": "verify_unit", "module": mod.split(".")[-1], "cmd": [sys.executable, "-m", "unittest", mod]})
        if classification.get("run_route_checks"):
            fast_jobs.append({"id": "checks_full", "phase": "verify", "nature": "verify_check", "module": "checks", "cmd": [sys.executable, "levelup/rng/checks.py"]})
        elif classification.get("checks_args"):
            fast_jobs.append({"id": "checks_light", "phase": "verify", "nature": "verify_check", "module": "checks", "cmd": [sys.executable, "levelup/rng/checks.py", *classification["checks_args"]]})
        if cat in ("web-only", "data-and-web", "full"):
            # 仅在涉及前端/全量改动时纳入 E2E，并按改动域精准裁切
            all_m = discover_e2e_methods()
            if e2e_filter:
                pat = e2e_filter.lower()
                e2e_methods = [m for m in all_m if pat in m.lower()]
            else:
                e2e_methods = _select_auto_e2e_methods(files, all_m, cat)
        return {"mode": mode, "classification": classification, "fastJobs": fast_jobs, "e2eMethods": e2e_methods}

    # fast 或 all 模式（自动覆盖 tests/ 下全部非浏览器 Python 单元测试模块）
    from scripts.classify_changes import discover_unit_test_modules

    fast_jobs = [
        {"id": "js_tests", "phase": "verify", "nature": "verify_unit", "module": "web_core", "cmd": ["node", "--test", *js_files]},
        *[
            {"id": mod, "phase": "verify", "nature": "verify_unit", "module": mod.split(".")[-1], "cmd": [sys.executable, "-m", "unittest", mod]}
            for mod in discover_unit_test_modules()
        ],
        {"id": "checks_full", "phase": "verify", "nature": "verify_check", "module": "checks", "cmd": [sys.executable, "levelup/rng/checks.py"]},
    ]
    if mode == "all":
        all_m = discover_e2e_methods()
        pat = (e2e_filter or "").strip().lower()
        e2e_methods = [m for m in all_m if not pat or pat in m.lower()]
    return {"mode": mode, "classification": None, "fastJobs": fast_jobs, "e2eMethods": e2e_methods}


def _run_job(job: dict[str, Any]) -> dict[str, Any]:
    t0 = time.perf_counter()
    proc = subprocess.run(
        job["cmd"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    dt = round(time.perf_counter() - t0, 3)
    return {
        "id": job["id"],
        "phase": job["phase"],
        "nature": job["nature"],
        "module": job["module"],
        "sec": dt,
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "tail": (proc.stderr + "\n" + proc.stdout).strip()[-1200:] if proc.returncode != 0 else "",
    }


def _sort_fast_jobs_lpt(fast_jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """按 2026-12-28 实测耗时降序排列快速任务（LPT），杜绝慢任务落到队尾拖长墙钟。"""
    hints = {
        "tests.test_adv_timing": 9,
        "tests.test_two_stage_planner": 6,
        "tests.test_modules": 5,
        "tests.test_dynamic_str_weight": 3,
        "tests.test_p2_weight5_rule": 3,
        "checks_full": 3,
        "js_tests": 3,
        "tests.test_logic_integrity": 2,
        "tests.test_event_log": 1,
    }
    return sorted(fast_jobs, key=lambda j: (-hints.get(j["id"], 2), j["id"]))


def _partition_e2e_into_buckets(methods: list[str], workers: int) -> list[list[str]]:
    """把 Playwright E2E 用例按真实实测耗时权重均衡切分为 workers 个进程桶，最大化并行度且消除木桶长尾。"""
    if not methods:
        return []
    k = max(1, min(workers, len(methods)))
    # 权重取自 2026-12-28 优化后实测逐项耗时画像（LPT 贪心装箱确保多 worker 同刻收尾）
    weight_hints = {
        "test_offline_pwa_and_mobile_app_experience": 24,
        "test_interactive_affinity_items_explore": 23,
        "test_all_tabs_desktop_and_mobile_no_errors_no_overflow": 16,
        "test_interactive_route_plan_opts_mine": 16,
        "test_pwa_two_version_upgrade_displays_accurate_semver": 11,
        "test_interactive_codex_classes_skills_chars": 10,
        "test_badge_layout_no_vertical_stacking_and_compact_optional_switch_copy": 8,
        "test_web_mobile_and_app_sticky_headers_and_usability": 7,
        "test_unequal_level_comparisons_visibly_show_level_diff_and_extra_seeds": 2,
    }
    ordered = sorted(methods, key=lambda m: (-weight_hints.get(m, 10), m))
    buckets: list[list[str]] = [[] for _ in range(k)]
    loads = [0] * k
    for m in ordered:
        idx = min(range(k), key=lambda i: loads[i])
        buckets[idx].append(m)
        loads[idx] += weight_hints.get(m, 10)
    return [b for b in buckets if b]


def _build_e2e_jobs(e2e_methods: list[str], workers: int) -> list[dict[str, Any]]:
    buckets = _partition_e2e_into_buckets(e2e_methods, workers)
    e2e_jobs = []
    for idx, b in enumerate(buckets):
        targets = [f"tests.test_browser_e2e.TestBrowserE2E.{m}" for m in b]
        label = b[0] if len(b) == 1 else f"e2e_worker_{idx+1}({len(b)} tests)"
        e2e_jobs.append({
            "id": label,
            "phase": "verify",
            "nature": "verify_e2e",
            "module": "browser_e2e",
            "cmd": [sys.executable, "-m", "unittest", *targets],
            "methods": b,
        })
    return e2e_jobs


def execute_plan(plan: dict[str, Any], workers: int = 2, failfast: bool = False) -> dict[str, Any]:
    t_start = time.perf_counter()
    results: list[dict[str, Any]] = []
    fast_jobs = _sort_fast_jobs_lpt(list(plan["fastJobs"]))
    e2e_methods = list(plan["e2eMethods"])
    cpu_cnt = max(1, os.cpu_count() or 2)

    if failfast or not e2e_methods or not fast_jobs:
        # 单层或 failfast 模式：严格按 CPU 核数限流并 LPT 降序调度，避免 CPU-bound 进程超发抖动
        if fast_jobs:
            fast_workers = max(1, min(len(fast_jobs), cpu_cnt))
            with concurrent.futures.ThreadPoolExecutor(max_workers=fast_workers) as ex:
                futs = [ex.submit(_run_job, j) for j in fast_jobs]
                for f in concurrent.futures.as_completed(futs):
                    results.append(f.result())
        fast_failed = any(not r["ok"] for r in results)
        if e2e_methods and not (failfast and fast_failed):
            e2e_jobs = _build_e2e_jobs(e2e_methods, workers)
            with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(len(e2e_jobs), max(workers, 1)))) as ex:
                futs = [ex.submit(_run_job, j) for j in e2e_jobs]
                for f in concurrent.futures.as_completed(futs):
                    results.append(f.result())
    else:
        # 统一无屏障、按真实 CPU 核数精准限流的 LPT 单池调度：
        # 1) 杜绝「2 Chromium + 1 Python = 3 重进程争抢 2 核」导致的 L2/L3 抖动（102s → ~75s）；
        # 2) 当 workers <= cpu_cnt 且 E2E 项数足够时多拆 1 桶（如 2 核拆 3 桶），让 3 桶 E2E + 全部快速单测在 2 核上紧密装箱、同刻收尾。
        pool_slots = max(1, min(cpu_cnt, max(workers, 2)))
        bucket_cnt = workers + 1 if (len(e2e_methods) >= workers + 2 and workers <= cpu_cnt) else workers
        e2e_jobs = _build_e2e_jobs(e2e_methods, bucket_cnt)
        # 统一 LPT 顺序：先排 3 个 E2E 重桶（约 43s / 40s / 34s），再排 LPT 降序快速单测，让先空闲的核无缝吃掉全部快速层
        unified_jobs = [*e2e_jobs, *fast_jobs]
        with concurrent.futures.ThreadPoolExecutor(max_workers=pool_slots) as ex:
            futs = [ex.submit(_run_job, j) for j in unified_jobs]
            for f in concurrent.futures.as_completed(futs):
                results.append(f.result())

    wall_sec = round(time.perf_counter() - t_start, 3)
    sum_sec = round(sum(r["sec"] for r in results), 3)
    by_nature: dict[str, dict[str, Any]] = collections.defaultdict(lambda: {"sec": 0.0, "calls": 0})
    for r in results:
        by_nature[r["nature"]]["sec"] += r["sec"]
        by_nature[r["nature"]]["calls"] += 1
    denom = sum_sec or 1.0
    nature_out = {
        k: {"sec": round(v["sec"], 3), "pct": round(v["sec"] / denom * 100, 1), "calls": v["calls"]}
        for k, v in sorted(by_nature.items(), key=lambda kv: -kv[1]["sec"])
    }
    results.sort(key=lambda r: -r["sec"])
    return {
        "ts": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mode": plan["mode"],
        "workers": workers,
        "ok": all(r["ok"] for r in results),
        "wallSec": wall_sec,
        "sumSec": sum_sec,
        "parallelSpeedup": round(sum_sec / wall_sec, 2) if wall_sec > 0 else 1.0,
        "byNature": nature_out,
        "jobs": results,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="智能分层并行验证与耗时分析器")
    grp = ap.add_mutually_exclusive_group()
    grp.add_argument("--auto", action="store_true", help="按当前 git 变更自动选最小验证集")
    grp.add_argument("--fast", action="store_true", help="并行跑全部非浏览器单测 + checks.py")
    grp.add_argument("--all", action="store_true", help="全量验证（统一无屏障并发：单测 + checks + 并行 Playwright E2E）")
    grp.add_argument("--e2e", metavar="PATTERN", help="仅跑匹配的 E2E 测试方法（支持子串，'all' 跑全部 E2E）")
    ap.add_argument("--workers", type=int, default=2, help="E2E 并发进程数（默认 2，适配 2 核 VM）")
    ap.add_argument("--failfast", action="store_true", help="快速层失败时跳过 E2E")
    ap.add_argument("--record-ledger", action="store_true", help="写入 out/perf_ledger.jsonl")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = ap.parse_args()

    if args.e2e is not None:
        mode = "e2e"
        ef = "" if args.e2e == "all" else args.e2e
    elif args.fast:
        mode, ef = "fast", ""
    elif args.all:
        mode, ef = "all", ""
    else:
        mode, ef = "auto", ""

    plan = build_verify_plan(mode, e2e_filter=ef)
    rep = execute_plan(plan, workers=args.workers, failfast=args.failfast)

    if args.record_ledger:
        lp = ROOT / "out" / "perf_ledger.jsonl"
        lp.parent.mkdir(parents=True, exist_ok=True)
        entry = {
            "ts": rep["ts"],
            "tag": f"fast_verify:{mode}",
            "wallSpanSec": rep["wallSec"],
            "sumScriptWallSec": rep["sumSec"],
            "parallelSpeedup": rep["parallelSpeedup"],
            "ok": rep["ok"],
            "byNature": rep["byNature"],
            "topHotspots": [
                {"module": j["module"], "label": j["id"], "phase": j["phase"], "nature": j["nature"], "sec": j["sec"]}
                for j in rep["jobs"][:5]
            ],
        }
        with open(lp, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    if args.json:
        print(json.dumps(rep, ensure_ascii=False, indent=2))
    else:
        status = "PASS" if rep["ok"] else "FAIL"
        print(f"=== fast_verify [{mode}] {status} | 墙钟 {rep['wallSec']:.2f}s | 串行累加 {rep['sumSec']:.2f}s | 并行加速 {rep['parallelSpeedup']}x ===")
        for j in rep["jobs"]:
            mark = "✓" if j["ok"] else "✗"
            print(f"  {mark} {j['id']:<42} [{j['nature']:<12}] {j['sec']:6.2f}s")
            if not j["ok"] and j["tail"]:
                print("    --- failure tail ---")
                for ln in j["tail"].splitlines()[-12:]:
                    print("    " + ln)
        print("按性质(nature)分解：" + " | ".join(f"{k}={v['sec']}s ({v['pct']}%)" for k, v in rep["byNature"].items()))

    return 0 if rep["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
