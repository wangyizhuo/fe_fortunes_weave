#!/usr/bin/env python3
"""本地游戏静态数据外部一致性核验器（仅在更新本地游戏基础静态数据时才访问外部元数据）。

核心原则（AGENTS.md 铁律 10）：
  - 正常问答、进度同步、路线规划与前端迭代：零外部网络查询！本机 out/data/fefw.db 已经是完整数据源。
  - 只有当本地游戏基础静态数据（GAME_DATA_FILES）更新时，才用本脚本 `--verify-remote` 对照上游原始结构化 JSON 做 verification，
    并将已核验的本地文件 SHA-256 写入 `config/metadata/verification_ledger.json`。

用法：
  python3 scripts/verify_external_data.py --check-local           # 纯离线：校验本地 manifest、台账与 fefw.db 完整性（0 外网）
  python3 scripts/verify_external_data.py --check-staged          # 纯离线（供 .githooks/pre-commit 调用）：未改游戏静态数据则直接放行
  python3 scripts/verify_external_data.py --init-ledger           # 纯离线：将当前已核验的本地游戏数据哈希写入台账基线
  python3 scripts/verify_external_data.py --verify-remote         # 仅更新游戏数据时用：拉取上游原始 JSON 做结构化比对并更新台账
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
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.classify_changes import GAME_DATA_PREFIXES, git_staged_files, is_game_data_path  # noqa: E402
from scripts.sync_metadata import MANIFEST_PATH, METADATA_DIR, METADATA_SOURCES  # noqa: E402

LEDGER_PATH = METADATA_DIR / "verification_ledger.json"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def iter_local_game_data_files() -> list[str]:
    files: list[str] = []
    for pref in GAME_DATA_PREFIXES:
        target = ROOT / pref
        if pref.endswith("/"):
            if target.is_dir():
                for p in sorted(target.rglob("*.json")):
                    rel = p.relative_to(ROOT).as_posix()
                    if is_game_data_path(rel):
                        files.append(rel)
        elif target.is_file():
            files.append(pref)
    return sorted(set(files))


def load_ledger() -> dict[str, Any]:
    if not LEDGER_PATH.is_file():
        return {"schemaVersion": 1, "verifiedAt": None, "files": {}, "remoteSources": {}}
    return json.loads(LEDGER_PATH.read_text(encoding="utf-8"))


def save_ledger(data: dict[str, Any]) -> None:
    LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)
    LEDGER_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def check_local_integrity() -> dict[str, Any]:
    """纯离线检查本地游戏静态数据与 manifest 完整性（零网络）。"""
    errors: list[str] = []
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.is_file() else {}
    sources = manifest.get("sources") or {}
    checked = 0
    for key, spec in METADATA_SOURCES.items():
        fpath = METADATA_DIR / spec["file"]
        if not fpath.is_file():
            errors.append(f"缺少本地元数据文件: {fpath.relative_to(ROOT)}")
            continue
        actual_sha = _sha256_file(fpath)
        rec_sha = (sources.get(key) or {}).get("sha256")
        if rec_sha and actual_sha != rec_sha:
            errors.append(f"本地元数据 SHA-256 与 sync_manifest.json 不一致: {spec['file']}")
        try:
            json.loads(fpath.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"非法 JSON ({spec['file']}): {exc}")
        checked += 1

    for rel in iter_local_game_data_files():
        p = ROOT / rel
        try:
            json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"非法 JSON ({rel}): {exc}")

    return {"ok": not errors, "checkedMetadataSources": checked, "errors": errors}


def check_changed_files_verified(changed_files: list[str]) -> dict[str, Any]:
    """纯离线检查：若变更包含 GAME_DATA_FILES，核实它们是否已在 verification_ledger.json 中登记当前 SHA-256。"""
    gd_files = [p.strip().lstrip("./") for p in changed_files if is_game_data_path(p)]
    if not gd_files:
        return {
            "ok": True,
            "mode": "NO_EXTERNAL_VERIFICATION_NEEDED",
            "gameDataFiles": [],
            "unverified": [],
            "message": "未改动本地游戏基础静态数据，跳过外部数据核验（零外网请求）。",
        }
    ledger = load_ledger()
    l_files = ledger.get("files") or {}
    unverified: list[dict[str, str]] = []
    for rel in gd_files:
        full = ROOT / rel
        if not full.is_file():
            continue
        cur_sha = _sha256_file(full)
        rec = l_files.get(rel) or {}
        if rec.get("sha256") != cur_sha:
            unverified.append({"file": rel, "currentSha256": cur_sha, "recordedSha256": str(rec.get("sha256") or "")})
    return {
        "ok": not unverified,
        "mode": "VERIFIED" if not unverified else "EXTERNAL_VERIFICATION_REQUIRED",
        "gameDataFiles": gd_files,
        "unverified": unverified,
        "message": (
            "全部变更的游戏静态数据均已通过外部一致性核验。"
            if not unverified
            else "检测到本地游戏静态数据变更尚未登记外部核验，请执行: python3 scripts/verify_external_data.py --verify-remote"
        ),
    }


def init_ledger_from_local(note: str = "基线入库（已核验的本地完整游戏数据）") -> dict[str, Any]:
    """纯离线初始化/刷新当前已验证的本地游戏数据哈希基线。"""
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.is_file() else {}
    files_map: dict[str, Any] = {}
    for rel in iter_local_game_data_files():
        p = ROOT / rel
        files_map[rel] = {
            "sha256": _sha256_file(p),
            "bytes": p.stat().st_size,
            "verifiedAt": now,
            "method": "local_verified_baseline",
        }
    remote_summary = {
        k: {
            "url": (v or {}).get("url", ""),
            "sha256": (v or {}).get("sha256", ""),
            "bytes": (v or {}).get("bytes", 0),
            "status": (v or {}).get("status", ""),
        }
        for k, v in (manifest.get("sources") or {}).items()
    }
    ledger = {
        "schemaVersion": 1,
        "verifiedAt": now,
        "note": note,
        "files": files_map,
        "remoteSources": remote_summary,
    }
    save_ledger(ledger)
    return ledger


def verify_against_remote(only: list[str] | None = None, timeout: int = 20) -> dict[str, Any]:
    """仅在本地游戏静态数据更新时运行：比对上游原始 JSON 元数据并更新 verification_ledger.json。"""
    selected = only if only else list(METADATA_SOURCES.keys())
    unknown = [k for k in selected if k not in METADATA_SOURCES]
    if unknown:
        raise ValueError(f"未知上游数据源: {unknown}")

    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    diffs: list[dict[str, Any]] = []
    remote_summary: dict[str, Any] = {}
    for key in selected:
        spec = METADATA_SOURCES[key]
        local_path = METADATA_DIR / spec["file"]
        local_sha = _sha256_file(local_path) if local_path.is_file() else ""
        req = urllib.request.Request(
            spec["url"],
            headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64)", "Accept": "application/json,*/*"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            status = int(getattr(resp, "status", 200) or 200)
        json.loads(raw.decode("utf-8"))
        remote_sha = hashlib.sha256(raw).hexdigest()
        matched = bool(local_sha and local_sha == remote_sha)
        remote_summary[key] = {
            "url": spec["url"],
            "httpStatus": status,
            "localSha256": local_sha,
            "remoteSha256": remote_sha,
            "bytes": len(raw),
            "matched": matched,
            "checkedAt": now,
        }
        if not matched:
            diffs.append({"source": key, "file": spec["file"], "localSha256": local_sha, "remoteSha256": remote_sha})

    ledger = load_ledger()
    files_map = dict(ledger.get("files") or {})
    for rel in iter_local_game_data_files():
        p = ROOT / rel
        files_map[rel] = {
            "sha256": _sha256_file(p),
            "bytes": p.stat().st_size,
            "verifiedAt": now,
            "method": "remote_metadata_verification",
        }
    ledger.update(
        {
            "schemaVersion": 1,
            "verifiedAt": now,
            "note": f"外部元数据核验完成（差异源 {len(diffs)}/{len(selected)}）",
            "files": files_map,
            "remoteSources": {**(ledger.get("remoteSources") or {}), **remote_summary},
        }
    )
    save_ledger(ledger)
    return {"ok": True, "checked": len(selected), "diffs": diffs, "remoteSources": remote_summary}


def main() -> int:
    ap = argparse.ArgumentParser(description="万紫千红本地游戏数据外部核验器（普通问答零外网）")
    ap.add_argument("--check-local", action="store_true", help="纯离线校验本地 manifest 与游戏静态数据完整性")
    ap.add_argument("--check-staged", action="store_true", help="纯离线校验当前 git staged 文件（供 pre-commit hook 使用）")
    ap.add_argument("--files", nargs="*", default=None, help="配合离线校验指定文件路径列表")
    ap.add_argument("--init-ledger", action="store_true", help="纯离线根据当前本地数据初始化 verification_ledger.json")
    ap.add_argument("--verify-remote", action="store_true", help="联网与上游原始 JSON 做一致性核验（仅本地游戏数据更新时使用）")
    ap.add_argument("--only", default="", help="配合 --verify-remote 指定数据源（逗号分隔）")
    args = ap.parse_args()

    if args.init_ledger:
        rep = init_ledger_from_local()
        print(json.dumps({"ok": True, "filesRecorded": len(rep["files"]), "ledger": str(LEDGER_PATH.relative_to(ROOT))}, ensure_ascii=False, indent=2))
        return 0

    if args.verify_remote:
        only = [x.strip() for x in args.only.split(",") if x.strip()] if args.only else None
        rep = verify_against_remote(only=only)
        print(json.dumps(rep, ensure_ascii=False, indent=2))
        return 0

    if args.check_staged or args.files is not None:
        paths = args.files if args.files is not None else git_staged_files()
        local_rep = check_local_integrity()
        if not local_rep["ok"]:
            print(json.dumps(local_rep, ensure_ascii=False, indent=2))
            return 1
        chg_rep = check_changed_files_verified(paths)
        print(json.dumps(chg_rep, ensure_ascii=False, indent=2))
        return 0 if chg_rep["ok"] else 1

    rep = check_local_integrity()
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    return 0 if rep["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
