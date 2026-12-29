#!/usr/bin/env python3
"""单轮 Prompt 执行耗时记录与分布分析工具（持久化至 out/turn_telemetry.jsonl）。

用途：
  - 把每次用户 Prompt 从「理解/查询 → 修改/计算 → 构建 → 验证 → 提交」的全链路步骤耗时落盘，
    按 phase / nature / purpose / module 聚合占比并输出 Top Hotspot 与优化分析。
  - 配合 AGENTS.md 铁律 11，让每一次执行结束后都能给出真实可复查的耗时分布表。

用法示例：
  python3 scripts/turn_timer.py --record \
    --prompt "优化命令执行与轨迹分析" \
    --steps '[{"label":"轨迹挖掘","phase":"query","nature":"io_disk","module":"trajectory","sec":0.8}, ...]' \
    --note "并行验证将 E2E 墙钟从 85s 压至 38s"
  python3 scripts/turn_timer.py --summary --last 10
"""
from __future__ import annotations

import argparse
import collections
import datetime
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_LEDGER = ROOT / "out" / "turn_telemetry.jsonl"

VALID_PHASES = ("ingest", "index", "query", "compute", "edit", "build", "verify", "deploy", "other")
VALID_NATURES = (
    "io_network",
    "io_disk",
    "io_wait",
    "compute_query",
    "compute_plan",
    "code_edit",
    "serialize_build",
    "verify_unit",
    "verify_check",
    "verify_e2e",
    "render_dom",
    "other",
)


def summarize_turn(
    prompt: str,
    steps: list[dict[str, Any]],
    wall_sec: float | None = None,
    wasted_calls: int = 0,
    note: str = "",
) -> dict[str, Any]:
    """把单轮执行的步骤数组聚合为按 phase / nature / module 分组的耗时分布与 Top Hotspots。"""
    norm_steps: list[dict[str, Any]] = []
    phase_acc: dict[str, dict[str, Any]] = collections.defaultdict(lambda: {"sec": 0.0, "calls": 0})
    nature_acc: dict[str, dict[str, Any]] = collections.defaultdict(lambda: {"sec": 0.0, "calls": 0})
    mod_acc: dict[str, dict[str, Any]] = collections.defaultdict(lambda: {"sec": 0.0, "calls": 0})

    sum_sec = 0.0
    for s in steps:
        sec = round(max(0.0, float(s.get("sec", 0.0))), 3)
        calls = int(s.get("calls", 1) or 1)
        phase = str(s.get("phase") or "other")
        nature = str(s.get("nature") or "other")
        module = str(s.get("module") or "general")
        purpose = str(s.get("purpose") or phase)
        label = str(s.get("label") or f"{module}:{purpose}")
        sum_sec += sec
        item = {
            "label": label,
            "phase": phase,
            "nature": nature,
            "purpose": purpose,
            "module": module,
            "sec": sec,
            "calls": calls,
        }
        norm_steps.append(item)
        phase_acc[phase]["sec"] += sec
        phase_acc[phase]["calls"] += calls
        nature_acc[nature]["sec"] += sec
        nature_acc[nature]["calls"] += calls
        mod_acc[module]["sec"] += sec
        mod_acc[module]["calls"] += calls

    denom = sum_sec if sum_sec > 0 else 1.0

    def _pack(acc: dict[str, dict[str, Any]]) -> dict[str, Any]:
        return {
            k: {
                "sec": round(v["sec"], 3),
                "pct": round((v["sec"] / denom) * 100, 1),
                "calls": v["calls"],
            }
            for k, v in sorted(acc.items(), key=lambda kv: -kv[1]["sec"])
        }

    top_hotspots = sorted(norm_steps, key=lambda x: -x["sec"])[:5]
    for h in top_hotspots:
        h["pct"] = round((h["sec"] / denom) * 100, 1)

    # 政策审计：普通问答严禁额外外部游戏站查询（仅允许 git/gh/gdrive、sync_metadata/verify_external_data 及经授权的 reddit_tierlist）
    allowed_ext_mods = {"git_gh", "gdrive", "sync_metadata", "verify_external_data", "deploy", "reddit_tierlist"}
    policy_warnings: list[str] = []
    for item in norm_steps:
        if item["nature"] in ("io_network", "external_io") and item["module"] not in allowed_ext_mods:
            policy_warnings.append(
                f"检测到非数据更新阶段的外部查询 `{item['label']}` ({item['module']}/{item['sec']}s)："
                "普通问答必须 100% 使用本机 `scripts/query_db.py`，仅更新游戏静态数据时运行 `verify_external_data.py`。"
            )

    return {
        "ts": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "prompt": prompt,
        "sumStepSec": round(sum_sec, 3),
        "wallSec": round(wall_sec if wall_sec is not None else sum_sec, 3),
        "stepCount": len(norm_steps),
        "wastedCalls": int(wasted_calls),
        "byPhase": _pack(phase_acc),
        "byNature": _pack(nature_acc),
        "byModule": _pack(mod_acc),
        "topHotspots": top_hotspots,
        "policyWarnings": policy_warnings,
        "note": note,
    }


def append_turn(record: dict[str, Any], ledger_path: Path = DEFAULT_LEDGER) -> None:
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    with open(ledger_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def format_turn_markdown(rec: dict[str, Any]) -> str:
    lines = [
        f"### ⏱ 本次执行耗时分布与分析（步骤累加 `{rec['sumStepSec']}s`｜墙钟 `{rec['wallSec']}s`｜返工/空转 `{rec['wastedCalls']}` 次）",
        "",
        "| 阶段 (`phase`) | 耗时 | 占比 | 次数 |",
        "|---|---:|---:|---:|",
    ]
    for ph, st in rec["byPhase"].items():
        lines.append(f"| `{ph}` | `{st['sec']}s` | `{st['pct']}%` | {st['calls']} |")
    if rec["topHotspots"]:
        lines.append("")
        lines.append("**Top Hotspots：**")
        for h in rec["topHotspots"][:3]:
            lines.append(f"- `{h['label']}` (`{h['phase']}/{h['nature']}`): **`{h['sec']}s` ({h['pct']}%)**")
    for w in rec.get("policyWarnings") or []:
        lines.append(f"- **⚠️ 外网查询违规告警**：{w}")
    if rec.get("note"):
        lines.append(f"- **优化复盘**：{rec['note']}")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="单轮 Prompt 执行耗时台账与分析器")
    ap.add_argument("--ledger", default=str(DEFAULT_LEDGER), help="台账 JSONL 路径")
    ap.add_argument("--record", action="store_true", help="记录本轮执行耗时")
    ap.add_argument("--prompt", default="", help="本轮任务摘要")
    ap.add_argument("--steps", default="[]", help="JSON 数组：每项含 label/phase/nature/module/sec")
    ap.add_argument("--wall", type=float, default=None, help="本轮实际墙钟耗时（秒）")
    ap.add_argument("--wasted", type=int, default=0, help="返工/报错重试次数")
    ap.add_argument("--note", default="", help="本轮优化复盘结论")
    ap.add_argument("--summary", action="store_true", help="查看最近 N 轮趋势")
    ap.add_argument("--last", type=int, default=10, help="查看最近 N 轮")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    args = ap.parse_args()

    ledger = Path(args.ledger)
    if args.record:
        steps = json.loads(args.steps)
        rec = summarize_turn(args.prompt, steps, wall_sec=args.wall, wasted_calls=args.wasted, note=args.note)
        append_turn(rec, ledger)
        if args.json:
            print(json.dumps(rec, ensure_ascii=False, indent=2))
        else:
            print(format_turn_markdown(rec))
        return 0

    if args.summary:
        rows = []
        if ledger.is_file():
            for line in ledger.read_text(encoding="utf-8", errors="replace").splitlines():
                if line.strip():
                    try:
                        rows.append(json.loads(line))
                    except json.JSONDecodeError:
                        pass
        recent = rows[-args.last:]
        if args.json:
            print(json.dumps(recent, ensure_ascii=False, indent=2))
        else:
            print(f"最近 {len(recent)} 轮执行台账（共 {len(rows)} 轮）：")
            for r in recent:
                top = r["topHotspots"][0]["label"] if r.get("topHotspots") else "—"
                print(f"  {r['ts']} | wall={r['wallSec']:5.1f}s | wasted={r.get('wastedCalls',0)} | top={top} | {r['prompt'][:40]}")
        return 0

    ap.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
