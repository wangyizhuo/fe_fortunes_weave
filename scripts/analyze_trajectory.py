#!/usr/bin/env python3
"""历史执行轨迹（Trajectory）挖掘与瓶颈分析工具。

扫描全部历史执行记录，量化 prompt / 命令执行的真实耗时分布、失败重跑浪费与核心优化抓手：
  1. 会话后台长命令日志（~/.gemini/jetski/brain/.../.system_generated/tasks/task-*.log）
  2. 构建流水线历史台账（out/build_history.tsv）
  3. 全链路分层遥测台账（out/perf_ledger.jsonl）
  4. 单轮 Prompt 执行耗时台账（out/turn_telemetry.jsonl）

用法：
  python3 scripts/analyze_trajectory.py
  python3 scripts/analyze_trajectory.py --json
  python3 scripts/analyze_trajectory.py --recent 30 --out out/trajectory_report.json
"""
from __future__ import annotations

import argparse
import collections
import datetime
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import timing  # noqa: E402


def _default_tasks_dirs() -> list[Path]:
    env_dir = os.environ.get("FE_TRAJECTORY_TASKS_DIR", "").strip()
    if env_dir:
        p = Path(env_dir)
        return [p] if p.is_dir() else []
    brain = Path.home() / ".gemini" / "jetski" / "brain"
    if not brain.is_dir():
        return []
    out: list[Path] = []
    for d in brain.rglob("tasks"):
        if d.is_dir() and d.parent.name == ".system_generated":
            out.append(d)
    return sorted(out)


def _pct(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int((len(sorted_vals) - 1) * q + 0.5)))
    return round(sorted_vals[idx], 2)


def classify_task_log(txt: str) -> dict[str, Any]:
    """对单份后台任务日志做结构化分类：category / phase / nature / sec / failed / detail。"""
    m_ut = re.search(r"Ran (\d+) tests? in ([\d.]+)s", txt)
    m_build = re.search(r"==== 计时（总 ([\d.]+) 秒", txt)
    m_bench = re.search(r"buildCold: ok=(\w+) wall=([\d.]+)s", txt)
    is_fail = any(tok in txt for tok in ("FAILED (", "Traceback (", "失败：", "自动检查没通过"))

    sec: float | None = None
    extra: dict[str, Any] = {}
    if m_ut:
        is_e2e = "test_browser_e2e" in txt
        cat = "unittest_e2e" if is_e2e else "unittest_py"
        phase, nature = "verify", "verify_e2e" if is_e2e else "verify_unit"
        sec = float(m_ut.group(2))
        extra["testsRun"] = int(m_ut.group(1))
        failed_methods = re.findall(r"(?:FAIL|ERROR): (\w+) \(test_browser_e2e", txt)
        if failed_methods:
            extra["failedE2eMethods"] = failed_methods
    elif "[telemetry]" in txt or m_bench:
        cat, phase, nature = "bench_telemetry", "verify", "verify_bench"
        if m_bench:
            sec = float(m_bench.group(2))
    elif m_build or ("ok make_detail" in txt):
        cat, phase, nature = "build_sh", "build", "compute_plan"
        if m_build:
            sec = float(m_build.group(1))
    elif "gh run" in txt or "Deploy GitHub Pages" in txt or "CI & Modular Checks" in txt:
        cat, phase, nature = "gh_ci_wait", "deploy", "io_wait"
    elif "checks.py" in txt or "项检查通过" in txt:
        cat, phase, nature = "checks_py", "verify", "verify_check"
    elif "gdrive" in txt.lower() or "drive.google" in txt.lower() or "Downloaded" in txt:
        cat, phase, nature = "gdrive_media", "ingest", "io_network"
    elif "playwright" in txt.lower() or "chromium" in txt.lower():
        cat, phase, nature = "playwright_adhoc", "verify", "verify_e2e"
    elif any(k in txt.lower() for k in ("seed", "2**31", "brute")) or "观星" in txt:
        cat, phase, nature = "rng_search", "compute", "compute_plan"
    elif any(k in txt for k in ("curl", "http", "fireemblem.top", "fire-emblem-fw")):
        cat, phase, nature = "web_fetch", "ingest", "io_network"
    else:
        cat, phase, nature = "other", "other", "other"

    return {
        "category": cat,
        "phase": phase,
        "nature": nature,
        "sec": sec,
        "failed": is_fail,
        **extra,
    }


def analyze_trajectory(
    tasks_dirs: list[Path] | None = None,
    build_history_path: Path | None = None,
    perf_ledger_path: Path | None = None,
    turn_ledger_path: Path | None = None,
    recent_n: int = 20,
) -> dict[str, Any]:
    """聚合全量历史轨迹与构建/遥测台账，产出结构化耗时分布与优化建议。"""
    t0 = time.perf_counter()
    t_dirs = _default_tasks_dirs() if tasks_dirs is None else tasks_dirs
    bh_path = build_history_path or (ROOT / "out" / "build_history.tsv")
    pl_path = perf_ledger_path or (ROOT / "out" / "perf_ledger.jsonl")
    tl_path = turn_ledger_path or (ROOT / "out" / "turn_telemetry.jsonl")

    all_tasks: list[dict[str, Any]] = []
    with timing.timed("trajectory.scan_task_logs", module="trajectory", phase="query", nature="io_disk", purpose="trajectory_mining"):
        for d in t_dirs:
            if not d.is_dir():
                continue
            for fp in sorted(d.glob("task-*.log"), key=lambda p: p.stat().st_mtime):
                try:
                    txt = fp.read_text(encoding="utf-8", errors="replace")
                    mtime = fp.stat().st_mtime
                except OSError:
                    continue
                rec = classify_task_log(txt)
                rec["file"] = fp.name
                rec["mtime"] = round(mtime, 1)
                rec["timeStr"] = datetime.datetime.fromtimestamp(mtime).strftime("%m-%d %H:%M")
                all_tasks.append(rec)

    all_tasks.sort(key=lambda r: r["mtime"])

    cat_stats: dict[str, dict[str, Any]] = {}
    phase_sec: dict[str, float] = collections.defaultdict(float)
    e2e_fail_methods: collections.Counter[str] = collections.Counter()
    consecutive_e2e_streaks: list[dict[str, Any]] = []

    # 识别连续失败重跑 E2E 的“重试链”（连续间隔 <= 10 分钟的 unittest_e2e 串）
    cur_streak: list[dict[str, Any]] = []
    for r in all_tasks:
        cat = r["category"]
        slot = cat_stats.setdefault(cat, {"runs": 0, "fails": 0, "timedRuns": 0, "sumSec": 0.0, "_secs": []})
        slot["runs"] += 1
        if r["failed"]:
            slot["fails"] += 1
        if r["sec"] is not None:
            slot["timedRuns"] += 1
            slot["sumSec"] += r["sec"]
            slot["_secs"].append(r["sec"])
            phase_sec[r["phase"]] += r["sec"]
        for m in r.get("failedE2eMethods") or []:
            e2e_fail_methods[m] += 1

        if cat == "unittest_e2e":
            if cur_streak and (r["mtime"] - cur_streak[-1]["mtime"] > 600):
                if len(cur_streak) >= 3:
                    consecutive_e2e_streaks.append({
                        "start": cur_streak[0]["timeStr"],
                        "end": cur_streak[-1]["timeStr"],
                        "runs": len(cur_streak),
                        "fails": sum(1 for x in cur_streak if x["failed"]),
                        "totalSec": round(sum(x["sec"] or 0.0 for x in cur_streak), 1),
                    })
                cur_streak = [r]
            else:
                cur_streak.append(r)
    if len(cur_streak) >= 3:
        consecutive_e2e_streaks.append({
            "start": cur_streak[0]["timeStr"],
            "end": cur_streak[-1]["timeStr"],
            "runs": len(cur_streak),
            "fails": sum(1 for x in cur_streak if x["failed"]),
            "totalSec": round(sum(x["sec"] or 0.0 for x in cur_streak), 1),
        })

    by_category: dict[str, Any] = {}
    for cat, st in sorted(cat_stats.items(), key=lambda kv: (-kv[1]["sumSec"], -kv[1]["runs"])):
        secs = sorted(st.pop("_secs"))
        st["sumSec"] = round(st["sumSec"], 1)
        st["avgSec"] = round(st["sumSec"] / len(secs), 1) if secs else 0.0
        st["p95Sec"] = _pct(secs, 0.95)
        st["maxSec"] = round(max(secs), 1) if secs else 0.0
        st["failRatePct"] = round((st["fails"] / st["runs"]) * 100, 1) if st["runs"] else 0.0
        by_category[cat] = st

    # 解析 out/build_history.tsv
    build_hist: list[dict[str, Any]] = []
    if bh_path.is_file():
        for line in bh_path.read_text(encoding="utf-8", errors="replace").splitlines():
            parts = line.strip().split("\t")
            if len(parts) >= 2:
                try:
                    build_hist.append({"ts": parts[0], "sec": float(parts[1]), "steps": parts[2] if len(parts) > 2 else ""})
                except ValueError:
                    pass
    build_secs = sorted(x["sec"] for x in build_hist)
    build_summary = {
        "runs": len(build_hist),
        "sumSec": round(sum(build_secs), 1),
        "minSec": round(build_secs[0], 1) if build_secs else 0.0,
        "medianSec": _pct(build_secs, 0.50),
        "maxSec": round(build_secs[-1], 1) if build_secs else 0.0,
        "latest5": build_hist[-5:],
    }

    # 解析 out/perf_ledger.jsonl 与 out/turn_telemetry.jsonl
    perf_entries: list[dict[str, Any]] = []
    if pl_path.is_file():
        for line in pl_path.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.strip():
                try:
                    perf_entries.append(json.loads(line))
                except json.JSONDecodeError:
                    pass

    turn_entries: list[dict[str, Any]] = []
    if tl_path.is_file():
        for line in tl_path.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.strip():
                try:
                    turn_entries.append(json.loads(line))
                except json.JSONDecodeError:
                    pass

    # 自动生成按影响力排序的反模式与优化建议
    anti_patterns: list[dict[str, Any]] = []
    e2e_st = by_category.get("unittest_e2e")
    if e2e_st and e2e_st["runs"] > 0:
        anti_patterns.append({
            "id": "AP1_MONOLITH_E2E_RERUN",
            "title": "单体 80s E2E 全量串行重跑",
            "evidence": f"{e2e_st['runs']} 次运行，累计 {e2e_st['sumSec']}s（{e2e_st['sumSec']/3600:.2f}h），失败率 {e2e_st['failRatePct']}%，连续 >=3 次重跑链 {len(consecutive_e2e_streaks)} 段",
            "action": "拆分 E2E 单体为分域用例 + scripts/fast_verify.py 并行跑 E2E（全量 82s→~30s，单域迭代 82s→~10s）",
        })
    if build_summary["runs"] > 0:
        anti_patterns.append({
            "id": "AP2_BUILD_COLD_AND_MC",
            "title": "全量 build.sh 冷跑与未缓存蒙特卡洛",
            "evidence": f"build_history 共 {build_summary['runs']} 次，累计 {build_summary['sumSec']}s（中位 {build_summary['medianSec']}s，最新 {build_summary['latest5'][-1]['sec'] if build_summary['latest5'] else 0}s）",
            "action": "make_summary 蒙特卡洛期望落盘 rng_cache + build.sh 改用 bash $EPOCHREALTIME + 非路线改动严格走 build_site.py --only/--web-only",
        })
    gh_st = by_category.get("gh_ci_wait")
    if gh_st and gh_st["runs"] > 0:
        anti_patterns.append({
            "id": "AP3_CI_AND_SLEEP_POLLING",
            "title": "GitHub Actions / 后台任务重复轮询等待",
            "evidence": f"gh_ci_wait 后台任务 {gh_st['runs']} 次（另含大量 sleep 轮询回合）",
            "action": "利用系统 reactive wakeup，禁止 sleep 轮询；推送后仅发一次非阻塞状态确认",
        })
    wf_st = by_category.get("web_fetch")
    if wf_st and wf_st["runs"] > 0:
        anti_patterns.append({
            "id": "AP4_EXTERNAL_FETCH_AND_SCHEMA_GUESS",
            "title": "外部重复抓取与 ad-hoc python -c 盲猜字段",
            "evidence": f"web_fetch 后台任务 {wf_st['runs']} 次；临时脚本频繁因 KeyError / no such column 返工",
            "action": "所有事实与表结构一律先查 query_db.py --schema / --material / --archive / --route-diff（1~5ms）",
        })

    worst_streaks = sorted(consecutive_e2e_streaks, key=lambda x: -x["totalSec"])[:8]
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

    return {
        "scannedTasks": len(all_tasks),
        "analyzeMs": elapsed_ms,
        "byCategory": by_category,
        "byPhaseTimedSec": {k: round(v, 1) for k, v in sorted(phase_sec.items(), key=lambda kv: -kv[1])},
        "topFailedE2eMethods": dict(e2e_fail_methods.most_common(8)),
        "worstE2eStreaks": worst_streaks,
        "buildHistory": build_summary,
        "perfLedgerCount": len(perf_entries),
        "turnLedgerCount": len(turn_entries),
        "recentTasks": all_tasks[-recent_n:],
        "antiPatterns": anti_patterns,
    }


def format_report(rep: dict[str, Any]) -> str:
    lines = [
        f"=== 历史轨迹与命令执行瓶颈报告（扫描 {rep['scannedTasks']} 条后台任务，耗时 {rep['analyzeMs']}ms）===",
        "\n[1] 历史后台长任务按类别分布：",
        f"  {'类别':<18} {'次数':>5} {'失败':>5} {'失败率':>7} {'累计(s)':>9} {'均值(s)':>8} {'P95(s)':>8} {'峰值(s)':>8}",
    ]
    for cat, st in rep["byCategory"].items():
        lines.append(
            f"  {cat:<18} {st['runs']:>5} {st['fails']:>5} {st['failRatePct']:>6.1f}% "
            f"{st['sumSec']:>9.1f} {st['avgSec']:>8.1f} {st['p95Sec']:>8.1f} {st['maxSec']:>8.1f}"
        )

    bh = rep["buildHistory"]
    lines.append(
        f"\n[2] 构建流水线历史（build_history.tsv）：{bh['runs']} 次 | 累计 {bh['sumSec']}s | "
        f"中位 {bh['medianSec']}s | 最小 {bh['minSec']}s | 最大 {bh['maxSec']}s"
    )

    if rep["topFailedE2eMethods"]:
        lines.append("\n[3] 历史 E2E 失败最高频用例：")
        for m, c in rep["topFailedE2eMethods"].items():
            lines.append(f"  - {m}: {c} 次")

    if rep["worstE2eStreaks"]:
        lines.append("\n[4] 最严重连续 E2E 重跑链（Top 5）：")
        for st in rep["worstE2eStreaks"][:5]:
            lines.append(f"  - {st['start']}~{st['end']}: 连续 {st['runs']} 次（失败 {st['fails']} 次），耗费 {st['totalSec']}s")

    lines.append("\n[5] 识别出的核心反模式与优化抓手：")
    for ap in rep["antiPatterns"]:
        lines.append(f"  * [{ap['id']}] {ap['title']}")
        lines.append(f"      证据：{ap['evidence']}")
        lines.append(f"      优化：{ap['action']}")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="历史执行轨迹（Trajectory）耗时分布与反模式分析器")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出完整报告")
    ap.add_argument("--recent", type=int, default=15, help="附带最近 N 条任务明细")
    ap.add_argument("--out", default="", help="可选：把 JSON 报告写入文件")
    args = ap.parse_args()

    rep = analyze_trajectory(recent_n=args.recent)
    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.json:
        print(json.dumps(rep, ensure_ascii=False, indent=2))
    else:
        print(format_report(rep))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
