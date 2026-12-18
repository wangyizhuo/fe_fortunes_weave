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


def _infer_span_meta(script: str, label: str, module: str, phase: str, nature: str, purpose: str) -> dict[str, str]:
    s_low = (script or "").lower()
    l_low = (label or "").lower()
    mod = module or script or "python"
    if not phase:
        if any(k in s_low or k in l_low for k in ("sync", "fetch", "download")):
            phase = "ingest"
        elif any(k in s_low or k in l_low for k in ("db", "sqlite", "index")):
            phase = "index"
        elif any(k in s_low or k in l_low for k in ("query", "sql")):
            phase = "query"
        elif any(k in s_low or k in l_low for k in ("check", "verify")):
            phase = "verify"
        elif any(k in s_low or k in l_low for k in ("build", "export", "bundle", "copy", "write")):
            phase = "build"
        elif any(k in s_low or k in l_low for k in ("plan", "option", "reason", "detail", "summary", "choice", "long", "sheet")):
            phase = "compute"
        else:
            phase = "other"
    if not nature:
        if phase == "ingest" or "http" in l_low or "curl" in l_low:
            nature = "io_network"
        elif phase == "index" or "sqlite" in l_low or "file" in l_low or "copy" in l_low or "disk" in l_low:
            nature = "io_disk"
        elif phase == "query":
            nature = "compute_query"
        elif phase == "verify":
            nature = "verify_check"
        elif phase == "build" or "json" in l_low or "bundle" in l_low:
            nature = "serialize_build"
        elif phase == "compute":
            nature = "compute_plan"
        else:
            nature = "other"
    purp = purpose or phase or "general"
    return {"module": mod, "phase": phase, "nature": nature, "purpose": purp}


class timed(ContextDecorator):
    """计时：同一个 (label, module, phase, nature, purpose) 多次调用会累加并记录 max / p50 / p95。"""

    def __init__(self, label: str, *, module: str = "", phase: str = "", nature: str = "", purpose: str = ""):
        self.label = label
        self.meta = _infer_span_meta(_SCRIPT, label, module, phase, nature, purpose)
        self._key = (label, self.meta["module"], self.meta["phase"], self.meta["nature"], self.meta["purpose"])
        self._t = 0.0

    def __enter__(self):
        self._t = time.perf_counter()
        return self

    def __exit__(self, *exc):
        dt = time.perf_counter() - self._t
        slot = _SPANS.get(self._key)
        if slot is None:
            _SPANS[self._key] = [dt, 1, dt, [dt], self.meta]
        else:
            slot[0] += dt
            slot[1] += 1
            if dt > slot[2]:
                slot[2] = dt
            if len(slot[3]) < _SPAN_SAMPLES_CAP:
                slot[3].append(dt)
        if _ECHO:
            m = self.meta
            print(f"[计时] {m['module']}[{m['phase']}/{m['nature']}] {self.label} {dt:.3f}s", file=sys.stderr)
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
    for key, (tot, calls, mx, samples, meta) in _SPANS.items():
        lbl = key[0]
        s_sorted = sorted(samples)
        rows.append({
            "script": _SCRIPT,
            "pid": pid,
            "label": lbl,
            "module": meta["module"],
            "phase": meta["phase"],
            "nature": meta["nature"],
            "purpose": meta["purpose"],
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
    """解析 JSONL 遥测日志为按脚本、阶段(phase)、性质(nature)、目的(purpose)、模块与 Hotspot 聚合的结构化报告。"""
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

    phase_acc: dict[str, dict[str, Any]] = defaultdict(lambda: {"sec": 0.0, "calls": 0})
    nature_acc: dict[str, dict[str, Any]] = defaultdict(lambda: {"sec": 0.0, "calls": 0})
    purpose_acc: dict[str, dict[str, Any]] = defaultdict(lambda: {"sec": 0.0, "calls": 0})
    module_acc: dict[str, dict[str, Any]] = {}
    all_hotspots: dict[tuple[str, str, str, str, str], dict[str, Any]] = {}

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
                meta = _infer_span_meta(
                    s,
                    lbl,
                    str(r.get("module") or ""),
                    str(r.get("phase") or ""),
                    str(r.get("nature") or ""),
                    str(r.get("purpose") or ""),
                )
                r_sec = float(r["sec"])
                r_calls = int(r.get("calls", 1))
                cur = spans.get(lbl)
                if cur is None:
                    spans[lbl] = {
                        "sec": round(r_sec, 4),
                        "calls": r_calls,
                        "max_sec": round(r.get("max_sec", r_sec), 4),
                        "p50_sec": round(r.get("p50_sec", r_sec), 4),
                        "p95_sec": round(r.get("p95_sec", r_sec), 4),
                        "module": meta["module"],
                        "phase": meta["phase"],
                        "nature": meta["nature"],
                        "purpose": meta["purpose"],
                    }
                else:
                    cur["sec"] = round(cur["sec"] + r_sec, 4)
                    cur["calls"] += r_calls
                    cur["max_sec"] = max(cur["max_sec"], round(r.get("max_sec", r_sec), 4))
                    cur["p95_sec"] = max(cur["p95_sec"], round(r.get("p95_sec", r_sec), 4))

                phase_acc[meta["phase"]]["sec"] += r_sec
                phase_acc[meta["phase"]]["calls"] += r_calls
                nature_acc[meta["nature"]]["sec"] += r_sec
                nature_acc[meta["nature"]]["calls"] += r_calls
                purpose_acc[meta["purpose"]]["sec"] += r_sec
                purpose_acc[meta["purpose"]]["calls"] += r_calls

                mod_slot = module_acc.setdefault(meta["module"], {"sec": 0.0, "calls": 0, "_spans": defaultdict(float)})
                mod_slot["sec"] += r_sec
                mod_slot["calls"] += r_calls
                mod_slot["_spans"][lbl] += r_sec

                h_key = (meta["module"], lbl, meta["phase"], meta["nature"], meta["purpose"])
                hs = all_hotspots.get(h_key)
                if hs is None:
                    all_hotspots[h_key] = {
                        "script": s,
                        "module": meta["module"],
                        "label": lbl,
                        "phase": meta["phase"],
                        "nature": meta["nature"],
                        "purpose": meta["purpose"],
                        "sec": r_sec,
                        "calls": r_calls,
                        "p95_sec": round(float(r.get("p95_sec", r_sec)), 4),
                    }
                else:
                    hs["sec"] += r_sec
                    hs["calls"] += r_calls
                    hs["p95_sec"] = max(hs["p95_sec"], round(float(r.get("p95_sec", r_sec)), 4))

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

    total_span_sec = sum(v["sec"] for v in phase_acc.values()) or 0.0
    def _finalize_group(acc: dict[str, dict[str, Any]]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in sorted(acc.items(), key=lambda kv: -kv[1]["sec"]):
            pct = round((v["sec"] / total_span_sec) * 100, 1) if total_span_sec > 0 else 0.0
            out[k] = {"sec": round(v["sec"], 4), "pct": pct, "calls": v["calls"]}
        return out

    by_module: dict[str, Any] = {}
    for mod, mv in sorted(module_acc.items(), key=lambda kv: -kv[1]["sec"]):
        top_lbl, top_sec = max(mv["_spans"].items(), key=lambda kv: kv[1], default=("", 0.0))
        mod_sec = mv["sec"]
        by_module[mod] = {
            "sec": round(mod_sec, 4),
            "pct": round((mod_sec / total_span_sec) * 100, 1) if total_span_sec > 0 else 0.0,
            "calls": mv["calls"],
            "topHotspot": {
                "label": top_lbl,
                "sec": round(top_sec, 4),
                "pctOfModule": round((top_sec / mod_sec) * 100, 1) if mod_sec > 0 else 0.0,
            },
        }

    top_hotspots = []
    for hs in sorted(all_hotspots.values(), key=lambda x: -x["sec"])[:12]:
        pct = round((hs["sec"] / total_span_sec) * 100, 1) if total_span_sec > 0 else 0.0
        top_hotspots.append({
            **hs,
            "sec": round(hs["sec"], 4),
            "pct": pct,
        })

    wall_span = round(max_end - min_start, 3) if (min_start is not None and max_end is not None) else round(sum_wall, 3)
    ordered_scripts = dict(sorted(scripts.items(), key=lambda kv: -kv[1]["sec"]))
    return {
        "wallSpanSec": wall_span,
        "sumScriptWallSec": round(sum_wall, 3),
        "sumCpuSec": round(sum_cpu, 3),
        "totalCounters": dict(sorted(total_counters.items())),
        "byPhase": _finalize_group(phase_acc),
        "byNature": _finalize_group(nature_acc),
        "byPurpose": _finalize_group(purpose_acc),
        "byModule": by_module,
        "topHotspots": top_hotspots,
        "scripts": ordered_scripts,
    }


def append_perf_ledger(report: dict[str, Any], ledger_path: str | os.PathLike[str], tag: str = "") -> None:
    """将结构化性能与 Hotspot 摘要追加记录到持续优化台账 JSONL。"""
    entry = {
        "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "tag": tag or _SCRIPT,
        "wallSpanSec": report.get("wallSpanSec"),
        "sumScriptWallSec": report.get("sumScriptWallSec"),
        "sumCpuSec": report.get("sumCpuSec"),
        "byPhase": report.get("byPhase") or {},
        "byNature": report.get("byNature") or {},
        "topHotspots": (report.get("topHotspots") or [])[:5],
        "totalCounters": report.get("totalCounters") or {},
    }
    os.makedirs(os.path.dirname(os.path.abspath(str(ledger_path))), exist_ok=True)
    with open(ledger_path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")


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
    if rep["byPhase"]:
        out.append("-" * 60)
        out.append("按阶段(phase) / 性质(nature) 分解：")
        for ph, pv in rep["byPhase"].items():
            out.append(f"  phase:{ph:<16} {pv['sec']:7.2f}s ({pv['pct']:4.1f}%) ×{pv['calls']}")
        for nt, nv in rep["byNature"].items():
            out.append(f"  nature:{nt:<15} {nv['sec']:7.2f}s ({nv['pct']:4.1f}%) ×{nv['calls']}")
    if rep["topHotspots"]:
        out.append("Top Hotspots:")
        for hs in rep["topHotspots"][:5]:
            out.append(f"  * {hs['module']}:{hs['label']} [{hs['phase']}/{hs['nature']}] {hs['sec']:.3f}s ({hs['pct']}%)")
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
    elif len(args) >= 3 and args[0] == "--record-ledger":
        rep = parse_log(args[1])
        tag = args[4] if len(args) >= 5 and args[3] == "--tag" else ""
        append_perf_ledger(rep, args[2], tag=tag)
        print(f"recorded ledger -> {args[2]} ({len(rep['topHotspots'])} hotspots)")
    elif len(args) >= 3 and args[0] == "--diff":
        print(diff_logs(args[1], args[2]))
    elif args:
        print(summary(args[0]))

