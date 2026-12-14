"""
构建与规划全链路 Instrumentation & Telemetry（结构化计时、分位耗时、调用/缓存计数器与关键路径分析）。

用法：
    import timing
    with timing.timed("plan 迪托利希"):          # 计一段代码
        ...
    @timing.timed("make_options.build")          # 或者计一个函数
    def build(...): ...
    timing.count("cache.hit")                    # 计数器（命中/未命中/调用次数）
    timing.metric("bytes.route.json", 2496500)   # 指标值（文件字节数等）

环境变量：
  - FE_TIMING_LOG=<path>  写入 JSONL 遥测流（每行一条 JSON，build.sh 会自动设置）
  - FE_TIMING=1           同时向 stderr 打印实时计时

CLI：
  - python3 timing.py <log.jsonl>                          打印人类可读汇总表（含关键路径与分位数）
  - python3 timing.py --json <log.jsonl> [--out file.json] 输出结构化 JSON 遥测报告
  - python3 timing.py --diff <before.jsonl> <after.jsonl>  输出优化前后遥测对比表
"""
from __future__ import annotations

import atexit
import json
import os
import sys
import time
from collections import defaultdict
from contextlib import ContextDecorator
from typing import Any

try:
    import resource as _resource
except ImportError:  # pragma: no cover
    _resource = None

_LOG = os.environ.get("FE_TIMING_LOG")
_ECHO = os.environ.get("FE_TIMING") == "1"
ENABLED = bool(_LOG or _ECHO)
_SCRIPT = os.path.splitext(os.path.basename(sys.argv[0] or "python"))[0] or "python"
_TS_START = time.time()
_T0 = time.perf_counter()
_CPU0 = time.process_time()

# label -> [total_sec, calls, max_sec, samples(capped)]
_SPAN_SAMPLES_CAP = 512
_SPANS: dict[str, list[Any]] = {}
COUNTERS: dict[str, int] = defaultdict(int)
METRICS: dict[str, float] = {}


def _pct(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int((len(sorted_vals) - 1) * q + 0.5)))
    return sorted_vals[idx]


class timed(ContextDecorator):
    """计时：同一个 label 多次调用会累加并记录 max / p50 / p95，退出时每个 label 记一条。"""

    def __init__(self, label: str):
        self.label = label
        self._t = 0.0

    def __enter__(self):
        self._t = time.perf_counter()
        return self

    def __exit__(self, *exc):
        dt = time.perf_counter() - self._t
        slot = _SPANS.get(self.label)
        if slot is None:
            _SPANS[self.label] = [dt, 1, dt, [dt]]
        else:
            slot[0] += dt
            slot[1] += 1
            if dt > slot[2]:
                slot[2] = dt
            if len(slot[3]) < _SPAN_SAMPLES_CAP:
                slot[3].append(dt)
        if _ECHO:
            print(f"[计时] {_SCRIPT} {self.label} {dt:.3f}s", file=sys.stderr)
        return False


def count(name: str, n: int = 1) -> None:
    COUNTERS[name] += n


def metric(name: str, value: float) -> None:
    METRICS[name] = value


def _flush() -> None:
    if not (_LOG or _ECHO):
        return
    ts_end = time.time()
    total = time.perf_counter() - _T0
    cpu_sec = time.process_time() - _CPU0
    rss_kb = _resource.getrusage(_resource.RUSAGE_SELF).ru_maxrss if _resource else 0
    pid = os.getpid()

    rows: list[dict[str, Any]] = []
    for k, (tot, calls, mx, samples) in _SPANS.items():
        s_sorted = sorted(samples)
        rows.append({
            "script": _SCRIPT,
            "pid": pid,
            "label": k,
            "sec": round(tot, 4),
            "calls": calls,
            "max_sec": round(mx, 4),
            "p50_sec": round(_pct(s_sorted, 0.50), 4),
            "p95_sec": round(_pct(s_sorted, 0.95), 4),
        })
    for k, v in COUNTERS.items():
        rows.append({"script": _SCRIPT, "pid": pid, "label": f"#{k}", "count": int(v)})
    for k, v in METRICS.items():
        rows.append({"script": _SCRIPT, "pid": pid, "label": f"@{k}", "metric": v})
    rows.append({
        "script": _SCRIPT,
        "pid": pid,
        "label": "总时间",
        "sec": round(total, 4),
        "cpu_sec": round(cpu_sec, 4),
        "rss_kb": int(rss_kb),
        "ts_start": round(_TS_START, 3),
        "ts_end": round(ts_end, 3),
        "calls": 1,
    })

    if _LOG:
        try:
            payload = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
            with open(_LOG, "a", encoding="utf-8") as f:
                f.write(payload)
        except OSError:
            pass
    if _ECHO:
        print(f"[计时] {_SCRIPT} 总时间 {total:.2f}s (cpu {cpu_sec:.2f}s)", file=sys.stderr)


atexit.register(_flush)


def parse_log(path: str) -> dict[str, Any]:
    """解析 JSONL 遥测日志为按脚本聚合的结构化报告（含并发墙钟跨度、CPU 合计与所有计数器）。"""
    by_script: dict[str, list[dict[str, Any]]] = defaultdict(list)
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            r = json.loads(line)
            by_script[r["script"]].append(r)

    scripts: dict[str, Any] = {}
    min_start: float | None = None
    max_end: float | None = None
    sum_wall = 0.0
    sum_cpu = 0.0
    total_counters: dict[str, int] = defaultdict(int)

    for s, rows in by_script.items():
        tot_rows = [r for r in rows if r["label"] == "总时间"]
        sec = round(sum(r.get("sec", 0.0) for r in tot_rows), 4)
        cpu = round(sum(r.get("cpu_sec", 0.0) for r in tot_rows), 4)
        rss_kb = max((r.get("rss_kb", 0) for r in tot_rows), default=0)
        starts = [r["ts_start"] for r in tot_rows if "ts_start" in r]
        ends = [r["ts_end"] for r in tot_rows if "ts_end" in r]
        ts_start = min(starts) if starts else None
        ts_end = max(ends) if ends else None
        if ts_start is not None:
            min_start = ts_start if min_start is None else min(min_start, ts_start)
        if ts_end is not None:
            max_end = ts_end if max_end is None else max(max_end, ts_end)

        sum_wall += sec
        sum_cpu += cpu

        spans: dict[str, dict[str, Any]] = {}
        counters: dict[str, int] = defaultdict(int)
        metrics: dict[str, float] = {}
        for r in rows:
            lbl = r["label"]
            if lbl == "总时间":
                continue
            if "count" in r:
                cname = lbl[1:] if lbl.startswith("#") else lbl
                counters[cname] += int(r["count"])
                total_counters[cname] += int(r["count"])
            elif "metric" in r:
                mname = lbl[1:] if lbl.startswith("@") else lbl
                metrics[mname] = r["metric"]
            elif "sec" in r:
                cur = spans.get(lbl)
                if cur is None:
                    spans[lbl] = {
                        "sec": round(r["sec"], 4),
                        "calls": int(r.get("calls", 1)),
                        "max_sec": round(r.get("max_sec", r["sec"]), 4),
                        "p50_sec": round(r.get("p50_sec", r["sec"]), 4),
                        "p95_sec": round(r.get("p95_sec", r["sec"]), 4),
                    }
                else:
                    cur["sec"] = round(cur["sec"] + r["sec"], 4)
                    cur["calls"] += int(r.get("calls", 1))
                    cur["max_sec"] = max(cur["max_sec"], round(r.get("max_sec", r["sec"]), 4))
                    cur["p95_sec"] = max(cur["p95_sec"], round(r.get("p95_sec", r["sec"]), 4))

        scripts[s] = {
            "sec": sec,
            "cpu_sec": cpu,
            "rss_kb": rss_kb,
            "ts_start": ts_start,
            "ts_end": ts_end,
            "spans": dict(sorted(spans.items(), key=lambda kv: -kv[1]["sec"])),
            "counters": dict(sorted(counters.items())),
            "metrics": dict(sorted(metrics.items())),
        }

    wall_span = round(max_end - min_start, 3) if (min_start is not None and max_end is not None) else round(sum_wall, 3)
    ordered_scripts = dict(sorted(scripts.items(), key=lambda kv: -kv[1]["sec"]))
    return {
        "wallSpanSec": wall_span,
        "sumScriptWallSec": round(sum_wall, 3),
        "sumCpuSec": round(sum_cpu, 3),
        "totalCounters": dict(sorted(total_counters.items())),
        "scripts": ordered_scripts,
    }


def summary(path: str) -> str:
    """把计时记录汇总成表（build.sh 最后调用：python3 timing.py <log>）。"""
    rep = parse_log(path)
    out = []
    for s, info in rep["scripts"].items():
        cpu_tag = f" (cpu {info['cpu_sec']:5.1f}s)" if info["cpu_sec"] else ""
        out.append(f"{s:<16} {info['sec']:7.2f}s{cpu_tag}")
        for lbl, sp in list(info["spans"].items())[:8]:
            p95_tag = f"  p95={sp['p95_sec']:.3f}s" if sp["calls"] > 1 else ""
            out.append(f"    {lbl:<32} {sp['sec']:7.2f}s  ×{sp['calls']}{p95_tag}")
        for ck, cv in info["counters"].items():
            out.append(f"    #{ck:<31} {cv:>9}")
    if rep["totalCounters"]:
        out.append("-" * 60)
        out.append(
            f"合计：并发墙钟 {rep['wallSpanSec']:.2f}s | 脚本累加 {rep['sumScriptWallSec']:.2f}s | CPU {rep['sumCpuSec']:.2f}s"
        )
        for ck, cv in rep["totalCounters"].items():
            out.append(f"  TOTAL #{ck:<30} {cv:>10}")
    return "\n".join(out)


def diff_logs(before_path: str, after_path: str) -> str:
    """对比两次遥测日志的耗时与计数器变化。"""
    b = parse_log(before_path)
    a = parse_log(after_path)
    lines = [
        f"并发墙钟: {b['wallSpanSec']:.2f}s -> {a['wallSpanSec']:.2f}s ({a['wallSpanSec'] - b['wallSpanSec']:+.2f}s)",
        f"脚本累加: {b['sumScriptWallSec']:.2f}s -> {a['sumScriptWallSec']:.2f}s ({a['sumScriptWallSec'] - b['sumScriptWallSec']:+.2f}s)",
        f"CPU 合计: {b['sumCpuSec']:.2f}s -> {a['sumCpuSec']:.2f}s ({a['sumCpuSec'] - b['sumCpuSec']:+.2f}s)",
        "",
        f"{'脚本':<16} {'Before':>8} {'After':>8} {'Delta':>9} {'提速':>8}",
        "-" * 55,
    ]
    all_s = sorted(set(b["scripts"]) | set(a["scripts"]), key=lambda s: -(b["scripts"].get(s, {}).get("sec", 0.0)))
    for s in all_s:
        bs = b["scripts"].get(s, {}).get("sec", 0.0)
        as_ = a["scripts"].get(s, {}).get("sec", 0.0)
        ratio = f"{bs / as_:.1f}x" if as_ > 0.001 and bs > 0 else "—"
        lines.append(f"{s:<16} {bs:7.2f}s {as_:7.2f}s {as_ - bs:+8.2f}s {ratio:>8}")
    all_c = sorted(set(b["totalCounters"]) | set(a["totalCounters"]))
    if all_c:
        lines.extend(["", "计数器变化："])
        for ck in all_c:
            bc = b["totalCounters"].get(ck, 0)
            ac = a["totalCounters"].get(ck, 0)
            lines.append(f"  #{ck:<32} {bc:>10} -> {ac:>10} ({ac - bc:+d})")
    return "\n".join(lines)


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) >= 2 and args[0] == "--json":
        rep = parse_log(args[1])
        txt = json.dumps(rep, ensure_ascii=False, indent=2)
        if len(args) >= 4 and args[2] == "--out":
            with open(args[3], "w", encoding="utf-8") as f:
                f.write(txt + "\n")
        else:
            print(txt)
    elif len(args) >= 3 and args[0] == "--diff":
        print(diff_logs(args[1], args[2]))
    elif args:
        print(summary(args[0]))
