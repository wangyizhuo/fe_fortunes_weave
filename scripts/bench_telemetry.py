#!/usr/bin/env python3
"""全链路性能遥测基准与对比脚本（构建流水线 + 真实 Chromium 17 视图 + 测试套件逐用例计时）。

用法：
    python3 scripts/bench_telemetry.py --out /tmp/tel_baseline.json
    python3 scripts/bench_telemetry.py --out /tmp/tel_after.json --warm-build
    python3 scripts/bench_telemetry.py --compare /tmp/tel_baseline.json /tmp/tel_after.json
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import socketserver
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "out"
ALL_VIEWS = [
    "next", "plan", "past", "l45", "long", "audit", "opts", "mine", "stargaze",
    "meal", "chapter", "quests", "explore", "items", "classes", "skills", "chars",
]


def _file_sizes(out_dir: Path) -> dict[str, int]:
    res: dict[str, int] = {}
    data_dir = out_dir / "data"
    if data_dir.is_dir():
        for p in sorted(data_dir.iterdir()):
            if p.is_file() and not p.name.startswith("."):
                res[f"data/{p.name}"] = p.stat().st_size
    if (out_dir / "page_data.json").is_file():
        res["page_data.json"] = (out_dir / "page_data.json").stat().st_size
    return res


def run_build_telemetry(no_cache: bool = False) -> dict[str, Any]:
    env = dict(os.environ)
    if no_cache:
        env["FE_NO_CACHE"] = "1"
    else:
        env.pop("FE_NO_CACHE", None)
    t0 = time.perf_counter()
    proc = subprocess.run(
        ["bash", "levelup/rng/build.sh"],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    wall = round(time.perf_counter() - t0, 3)
    tel_path = OUT_DIR / "build_telemetry.json"
    tel = json.loads(tel_path.read_text(encoding="utf-8")) if tel_path.exists() else {}
    sizes = _file_sizes(OUT_DIR)
    data_json_bytes = sum(v for k, v in sizes.items() if k.startswith("data/") and k.endswith(".json"))
    data_total_bytes = sum(v for k, v in sizes.items() if k.startswith("data/"))
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "wallSec": wall,
        "noCache": no_cache,
        "telemetry": tel,
        "sizes": sizes,
        "dataJsonBytes": data_json_bytes,
        "dataTotalBytes": data_total_bytes,
        "stderrTail": proc.stderr[-800:] if proc.returncode != 0 else "",
        "stdoutTail": proc.stdout[-800:] if proc.returncode != 0 else "",
    }


def run_browser_telemetry(out_dir: Path = OUT_DIR) -> dict[str, Any]:
    """用真实 Chromium 测量冷启动、6 份 JSON 拉取/解析耗时与字节数、以及全站 17 个视图的渲染耗时与 DOM 规模。"""
    from playwright.sync_api import sync_playwright

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

    handler = functools.partial(QuietHandler, directory=str(out_dir))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    base_url = f"http://127.0.0.1:{port}"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
            page = ctx.new_page()
            page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(status=200, body="", content_type="text/css"))
            page.route("https://fonts.gstatic.com/**", lambda r: r.fulfill(status=200, body=""))
            t0 = time.perf_counter()
            page.goto(f"{base_url}/#next", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.__FE_PERF__ && window.__FE_PERF__.report().boot.bootDone != null || (window.__FE_PERF__ && window.__FE_PERF__.report().render.count > 0)", timeout=20000)
            # 等待 bootDone mark 就绪
            page.wait_for_function("() => window.__FE_PERF__ && window.__FE_PERF__.report().boot.marks.bootDone != null", timeout=15000)
            first_boot_wall_ms = round((time.perf_counter() - t0) * 1000, 1)

            # 依次遍历全站 17 个视图，采集真实 computeMs / domMs / totalMs / domNodes / htmlBytes
            for v in ALL_VIEWS:
                if v == "next":
                    continue
                page.evaluate(f"() => {{ location.hash = '#{v}'; }}")
                page.wait_for_function(
                    f"() => window.__FE_PERF__.snapshot().renders.some(r => r.view === '{v}')",
                    timeout=10000,
                )

            report = page.evaluate("() => window.__FE_PERF__.report()")
            report["playwrightBootWallMs"] = first_boot_wall_ms
            ctx.close()
            browser.close()
            return report
    finally:
        httpd.shutdown()
        httpd.server_close()


def run_tests_telemetry() -> dict[str, Any]:
    # 1) Node.js pure core tests
    t0 = time.perf_counter()
    node_proc = subprocess.run(
        ["node", "--test", *sorted(str(p) for p in (ROOT / "web" / "tests").glob("*.test.js"))],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
    )
    node_sec = round(time.perf_counter() - t0, 3)

    # 2) Python unittest per-test timing
    class TimedResult(unittest.TextTestResult):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.timings: list[dict[str, Any]] = []
            self._t = 0.0

        def startTest(self, test):
            self._t = time.perf_counter()
            super().startTest(test)

        def _rec(self, test, status):
            dt = round(time.perf_counter() - self._t, 3)
            self.timings.append({"test": test.id(), "sec": dt, "status": status})

        def addSuccess(self, test):
            self._rec(test, "ok")
            super().addSuccess(test)

        def addFailure(self, test, err):
            self._rec(test, "fail")
            super().addFailure(test, err)

        def addError(self, test, err):
            self._rec(test, "error")
            super().addError(test, err)

        def addSkip(self, test, reason):
            self._rec(test, "skip")
            super().addSkip(test, reason)

    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    t1 = time.perf_counter()
    suite = unittest.defaultTestLoader.discover(str(ROOT / "tests"))
    runner = unittest.TextTestRunner(stream=open(os.devnull, "w"), verbosity=0, resultclass=TimedResult)
    res: TimedResult = runner.run(suite)  # type: ignore[assignment]
    py_sec = round(time.perf_counter() - t1, 3)
    sorted_t = sorted(res.timings, key=lambda x: -x["sec"])
    by_mod: dict[str, float] = {}
    for item in res.timings:
        mod = item["test"].split(".")[0]
        by_mod[mod] = round(by_mod.get(mod, 0.0) + item["sec"], 3)

    return {
        "node": {"ok": node_proc.returncode == 0, "sec": node_sec},
        "python": {
            "ok": res.wasSuccessful(),
            "sec": py_sec,
            "testsRun": res.testsRun,
            "failures": len(res.failures),
            "errors": len(res.errors),
            "byModule": dict(sorted(by_mod.items(), key=lambda kv: -kv[1])),
            "slowest": sorted_t[:12],
        },
    }


def format_compare(before: dict[str, Any], after: dict[str, Any]) -> str:
    lines: list[str] = []
    lines.append("=== 1. 构建流水线遥测对比（build.sh 冷启动）===")
    bc = before.get("buildCold", {})
    ac = after.get("buildCold", {})
    aw = after.get("buildWarm", {})
    lines.append(f"  总墙钟 (冷): {bc.get('wallSec', 0):.2f}s -> {ac.get('wallSec', 0):.2f}s ({ac.get('wallSec', 0) - bc.get('wallSec', 0):+.2f}s)")
    if aw:
        lines.append(f"  总墙钟 (热/增量): {aw.get('wallSec', 0):.2f}s")
    bs = (bc.get("telemetry") or {}).get("scripts") or {}
    as_ = (ac.get("telemetry") or {}).get("scripts") or {}
    ws = (aw.get("telemetry") or {}).get("scripts") or {}
    for s in sorted(set(bs) | set(as_), key=lambda k: -(bs.get(k, {}).get("sec", 0.0))):
        b_v = bs.get(s, {}).get("sec", 0.0)
        a_v = as_.get(s, {}).get("sec", 0.0)
        w_v = ws.get(s, {}).get("sec", 0.0) if ws else None
        w_str = f" | 热 {w_v:5.2f}s" if w_v is not None else ""
        lines.append(f"    {s:<16} {b_v:6.2f}s -> {a_v:6.2f}s ({a_v - b_v:+6.2f}s){w_str}")

    lines.append("\n=== 2. 网站产物与传输体积对比 ===")
    lines.append(
        f"  data/*.json 合计: {bc.get('dataJsonBytes', 0)/1024:.1f} KB -> {ac.get('dataJsonBytes', 0)/1024:.1f} KB "
        f"({(ac.get('dataJsonBytes', 0) - bc.get('dataJsonBytes', 0))/1024:+.1f} KB)"
    )
    lines.append(
        f"  out/data/ 全部:   {bc.get('dataTotalBytes', 0)/1024:.1f} KB -> {ac.get('dataTotalBytes', 0)/1024:.1f} KB "
        f"({(ac.get('dataTotalBytes', 0) - bc.get('dataTotalBytes', 0))/1024:+.1f} KB)"
    )

    lines.append("\n=== 3. 真实 Chromium 17 视图遥测对比 ===")
    bb = before.get("browser", {})
    ab = after.get("browser", {})
    if bb and ab:
        lines.append(
            f"  首屏 bootToFirstRenderMs: {bb['boot']['bootToFirstRenderMs']}ms -> {ab['boot']['bootToFirstRenderMs']}ms"
        )
        lines.append(
            f"  JSON 解码总字节: {bb['network']['totalDecodedBytes']/1024:.1f} KB -> {ab['network']['totalDecodedBytes']/1024:.1f} KB"
        )
        lines.append(
            f"  JSON parseMs 合计: {bb['network']['totalParseMs']}ms -> {ab['network']['totalParseMs']}ms"
        )
        lines.append(
            f"  17 视图渲染 p50 / p95 / max: {bb['render']['p50Ms']} / {bb['render']['p95Ms']} / {bb['render']['maxMs']}ms -> "
            f"{ab['render']['p50Ms']} / {ab['render']['p95Ms']} / {ab['render']['maxMs']}ms"
        )

    lines.append("\n=== 4. 测试套件遥测对比 ===")
    bt = before.get("tests", {})
    at = after.get("tests", {})
    if bt and at:
        lines.append(f"  Node.js 单测: {bt['node']['sec']:.2f}s -> {at['node']['sec']:.2f}s")
        lines.append(f"  Python 测试:  {bt['python']['sec']:.2f}s -> {at['python']['sec']:.2f}s ({at['python']['sec'] - bt['python']['sec']:+.2f}s)")
        for mod in sorted(set(bt["python"]["byModule"]) | set(at["python"]["byModule"])):
            bv = bt["python"]["byModule"].get(mod, 0.0)
            av = at["python"]["byModule"].get(mod, 0.0)
            lines.append(f"    {mod:<26} {bv:6.2f}s -> {av:6.2f}s ({av - bv:+6.2f}s)")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description="全链路性能遥测采集与对比工具")
    ap.add_argument("--out", default="", help="输出遥测 JSON 路径")
    ap.add_argument("--warm-build", action="store_true", help="冷构建后再测一次热/增量缓存构建")
    ap.add_argument("--skip-tests", action="store_true", help="跳过测试套件计时")
    ap.add_argument("--compare", nargs=2, metavar=("BEFORE", "AFTER"), help="对比两份遥测 JSON")
    args = ap.parse_args()

    if args.compare:
        b = json.loads(Path(args.compare[0]).read_text(encoding="utf-8"))
        a = json.loads(Path(args.compare[1]).read_text(encoding="utf-8"))
        print(format_compare(b, a))
        return

    report: dict[str, Any] = {"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    print("[telemetry] 1/3 运行冷构建 build.sh (FE_NO_CACHE=1)...", flush=True)
    report["buildCold"] = run_build_telemetry(no_cache=True)
    print(f"            buildCold: ok={report['buildCold']['ok']} wall={report['buildCold']['wallSec']}s", flush=True)

    if args.warm_build:
        print("[telemetry] 1b/3 运行热缓存构建 build.sh...", flush=True)
        report["buildWarm"] = run_build_telemetry(no_cache=False)
        print(f"            buildWarm: ok={report['buildWarm']['ok']} wall={report['buildWarm']['wallSec']}s", flush=True)

    print("[telemetry] 2/3 运行真实 Chromium 17 视图性能遥测...", flush=True)
    report["browser"] = run_browser_telemetry(OUT_DIR)
    print(
        f"            browser: boot={report['browser']['boot']['bootToFirstRenderMs']}ms "
        f"decoded={report['browser']['network']['totalDecodedBytes']/1024:.1f}KB "
        f"render_p95={report['browser']['render']['p95Ms']}ms max={report['browser']['render']['maxMs']}ms",
        flush=True,
    )

    if not args.skip_tests:
        print("[telemetry] 3/3 运行前后端测试套件逐用例遥测...", flush=True)
        report["tests"] = run_tests_telemetry()
        print(
            f"            tests: node={report['tests']['node']['sec']}s "
            f"python={report['tests']['python']['sec']}s (ok={report['tests']['python']['ok']})",
            flush=True,
        )

    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[telemetry] 已写入 {out_p}", flush=True)


if __name__ == "__main__":
    main()
