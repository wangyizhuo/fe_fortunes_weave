#!/usr/bin/env python3
"""本地优先外部结构化元数据同步器（只下载原始 JSON 元数据到本地 config/metadata/，绝不抽取/依赖自然语言攻略结果）。

用法：
  python3 scripts/sync_metadata.py --force                  # 强制拉取全部元数据并更新 sync_manifest.json
  python3 scripts/sync_metadata.py --if-stale-hours 24      # 仅当本地不存在或超过 24 小时才拉取（默认优先本机）
  python3 scripts/sync_metadata.py --only world_map,fw_story --rebuild-db
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import timing  # noqa: E402

METADATA_DIR = ROOT / "config" / "metadata"
MANIFEST_PATH = METADATA_DIR / "sync_manifest.json"

METADATA_SOURCES: dict[str, dict[str, str]] = {
    "world_map_fetop": {
        "file": "world_map_fetop.json",
        "url": "https://fireemblem.top/api/world-map",
        "desc": "5主角全量世界地图坐标/点位/nativePins/type图标/material索引",
    },
    "fw_story": {
        "file": "fw_story.json",
        "url": "https://fire-emblem-fw.site/data/story.json",
        "desc": "全篇章/各章节阶段/自由回合数与主线战元数据",
    },
    "fw_paralogues": {
        "file": "fw_paralogues.json",
        "url": "https://fire-emblem-fw.site/data/paralogues.json",
        "desc": "全外传（四线时间窗/前置条件/地点/奖励）元数据",
    },
    "fw_items": {
        "file": "fw_items.json",
        "url": "https://fire-emblem-fw.site/data/items.json",
        "desc": "全武器与全道具/档案元数据（ID/属性/效果/获取途径）",
    },
    "fw_misc": {
        "file": "fw_misc.json",
        "url": "https://fire-emblem-fw.site/data/misc.json",
        "desc": "坐骑/礼物/每周活动/指导/加护/温泉/熟练度公式元数据",
    },
    "fw_supports": {
        "file": "fw_supports.json",
        "url": "https://fire-emblem-fw.site/data/supports.json",
        "desc": "全支援组合与等级上限元数据",
    },
    "fw_quests": {
        "file": "fw_quests.json",
        "url": "https://fire-emblem-fw.site/data/quests.json",
        "desc": "全支线/委托元数据",
    },
}


def _fetch_json_bytes(url: str, timeout: int = 20) -> tuple[int, bytes]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
            "Accept": "application/json,text/plain,*/*",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = getattr(resp, "status", 200) or 200
        raw = resp.read()
    # 验证是合法 UTF-8 JSON 后再落盘
    json.loads(raw.decode("utf-8"))
    return int(status), raw


def sync_metadata(
    only: list[str] | None = None,
    if_stale_hours: float = 24.0,
    force: bool = False,
    rebuild_db: bool = False,
) -> dict[str, Any]:
    METADATA_DIR.mkdir(parents=True, exist_ok=True)
    prev_manifest = {}
    if MANIFEST_PATH.exists():
        try:
            prev_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            prev_manifest = {}

    selected = only if only else list(METADATA_SOURCES.keys())
    unknown = [k for k in selected if k not in METADATA_SOURCES]
    if unknown:
        raise ValueError(f"未知数据源: {unknown}，可选：{list(METADATA_SOURCES)}")

    now_epoch = time.time()
    max_age_sec = max(0.0, float(if_stale_hours) * 3600.0)
    results: dict[str, Any] = dict(prev_manifest.get("sources") or {})
    fetched_count = 0
    skipped_count = 0

    for key in selected:
        spec = METADATA_SOURCES[key]
        out_path = METADATA_DIR / spec["file"]
        t0 = time.perf_counter()

        if (
            not force
            and out_path.exists()
            and max_age_sec > 0
            and (now_epoch - out_path.stat().st_mtime) <= max_age_sec
        ):
            raw_bytes = out_path.read_bytes()
            sha = hashlib.sha256(raw_bytes).hexdigest()
            dt_ms = round((time.perf_counter() - t0) * 1000, 2)
            results[key] = {
                "file": spec["file"],
                "url": spec["url"],
                "desc": spec["desc"],
                "status": "local_fresh",
                "httpStatus": None,
                "bytes": len(raw_bytes),
                "sha256": sha,
                "durationMs": dt_ms,
                "ok": True,
            }
            timing.count("metadata.cache_hit")
            skipped_count += 1
            continue

        with timing.timed(
            f"sync {key}",
            module="sync_metadata",
            phase="ingest",
            nature="io_network",
            purpose="metadata_sync",
        ):
            try:
                http_status, raw_bytes = _fetch_json_bytes(spec["url"])
                tmp_path = out_path.with_suffix(".json.tmp")
                tmp_path.write_bytes(raw_bytes)
                tmp_path.replace(out_path)
                sha = hashlib.sha256(raw_bytes).hexdigest()
                dt_ms = round((time.perf_counter() - t0) * 1000, 2)
                results[key] = {
                    "file": spec["file"],
                    "url": spec["url"],
                    "desc": spec["desc"],
                    "status": "downloaded",
                    "httpStatus": http_status,
                    "bytes": len(raw_bytes),
                    "sha256": sha,
                    "durationMs": dt_ms,
                    "ok": True,
                }
                timing.count("metadata.downloaded")
                fetched_count += 1
            except Exception as exc:
                dt_ms = round((time.perf_counter() - t0) * 1000, 2)
                results[key] = {
                    "file": spec["file"],
                    "url": spec["url"],
                    "desc": spec["desc"],
                    "status": f"error: {exc}",
                    "httpStatus": None,
                    "bytes": out_path.stat().st_size if out_path.exists() else 0,
                    "sha256": results.get(key, {}).get("sha256", ""),
                    "durationMs": dt_ms,
                    "ok": False,
                }
                timing.count("metadata.error")
                raise

    manifest = {
        "schemaVersion": 1,
        "syncedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "fetchedCount": fetched_count,
        "localCachedCount": skipped_count,
        "sources": results,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if rebuild_db:
        from modules.db.build_db import build_sqlite_db

        with timing.timed(
            "rebuild fefw.db",
            module="db",
            phase="index",
            nature="io_disk",
            purpose="sqlite_index",
        ):
            manifest["dbCounts"] = build_sqlite_db()

    return manifest


def main() -> int:
    ap = argparse.ArgumentParser(description="万紫千红本地结构化元数据同步与落盘工具")
    ap.add_argument("--only", default="", help="仅同步指定数据源（逗号分隔），默认全部")
    ap.add_argument("--if-stale-hours", type=float, default=24.0, help="本地文件新于该小时数则跳过联网拉取（默认 24）")
    ap.add_argument("--force", action="store_true", help="忽略本地新鲜度，强制重新拉取全部")
    ap.add_argument("--rebuild-db", action="store_true", help="同步完成后重建 out/data/fefw.db 索引")
    args = ap.parse_args()

    only = [x.strip() for x in args.only.split(",") if x.strip()] if args.only else None
    rep = sync_metadata(only=only, if_stale_hours=args.if_stale_hours, force=args.force, rebuild_db=args.rebuild_db)
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
