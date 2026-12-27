"""统一网站构建入口：彻底分离「数据生成」与「网页静态资源部署」，并支持按模块增量构建。

用法：
    python3 build_site.py                      # 全量生成全部模块数据 + 部署前端静态资源
    python3 build_site.py --incremental        # 仅重算输入文件有变化的模块（其余复用 out/data/*.json 缓存）
    python3 build_site.py --data-only          # 只重算业务数据（out/data/*.json + out/page_data.json）
    python3 build_site.py --only explore       # 只重算指定模块（可逗号分隔，如 explore,items），未指定模块自动复用缓存
    python3 build_site.py --web-only           # 只部署前端静态网页（web/ -> out/，不跑规划算法，耗时 <0.1s）
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from modules.affinity.service import build_affinity_data  # noqa: E402
from modules.changelog.service import build_changelog_data, get_current_semver_info  # noqa: E402
from modules.classes.service import build_classes_data  # noqa: E402
from modules.db.build_db import build_sqlite_db  # noqa: E402
from modules.explore.service import build_explore_data  # noqa: E402
from modules.items.service import build_items_data  # noqa: E402
from modules.registry import (  # noqa: E402
    COMPUTED_DATA_MODULES,
    MODULE_INPUT_PATHS,
    MODULE_LABELS_ZH,
)
from modules.route.service import build_route_data  # noqa: E402
from modules.skills.service import build_skills_data  # noqa: E402

RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))
import timing  # noqa: E402

WEB_SRC = ROOT / "web"
DEFAULT_OUT = Path(os.environ.get("FE_OUT_DIR") or (ROOT / "out"))
ALL_DATA_MODULES = COMPUTED_DATA_MODULES

MODULE_BUILDERS: dict[str, Callable[[], dict[str, Any]]] = {
    "affinity": build_affinity_data,
    "items": build_items_data,
    "explore": build_explore_data,
    "classes": build_classes_data,
    "skills": build_skills_data,
    "route": build_route_data,
}


def _write_json(path: Path, payload: Any) -> int:
    sz, _ = _write_json_raw(path, payload)
    return sz


def _write_json_raw(path: Path, payload: Any) -> tuple[int, str]:
    path.parent.mkdir(parents=True, exist_ok=True)
    txt = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(txt, encoding="utf-8")
    sz = len(txt.encode("utf-8"))
    timing.metric(f"bytes.{path.name}", sz)
    return sz, txt


def _iter_input_files(rel_paths: tuple[str, ...]) -> list[Path]:
    files: list[Path] = []
    for rel in rel_paths:
        p = ROOT / rel
        if p.is_file():
            files.append(p)
        elif p.is_dir():
            for child in sorted(p.rglob("*")):
                if child.is_file() and "__pycache__" not in child.parts and ".cache" not in child.parts and child.suffix != ".pyc":
                    files.append(child)
    return files


def module_fingerprint(mod: str) -> str:
    """计算单个模块全部输入文件内容的 SHA-256 指纹，用于 --incremental 精准跳过未改动模块。"""
    h = hashlib.sha256()
    for p in _iter_input_files(MODULE_INPUT_PATHS[mod]):
        rel = str(p.relative_to(ROOT))
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def _fefw_db_fingerprint(cur_fps: dict[str, str]) -> str:
    h = hashlib.sha256()
    for m in ("skills", "classes", "items", "explore"):
        h.update(f"mod:{m}={cur_fps.get(m, '')}\0".encode("utf-8"))
    db_inputs = (
        "modules/db",
        "config/explore_map_ref.json",
        "config/explore_config.json",
        "config/chapter_plan.json",
        "config/fireemblem_top_recruitment.json",
        "config/sidequests_data.json",
        "config/metadata",
    )
    for p in _iter_input_files(db_inputs):
        rel = str(p.relative_to(ROOT))
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        h.update(p.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def _load_cache_meta(cache_path: Path) -> dict[str, str]:
    if not cache_path.exists():
        return {}
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def build_data(
    out_dir: Path = DEFAULT_OUT,
    only_modules: list[str] | None = None,
    incremental: bool = False,
) -> dict[str, Any]:
    """数据层构建：按功能模块独立输出 JSON 数据文件（不接触任何 HTML 模板）。

    支持两种增量模式：
      - only_modules=['explore']：强制只重算指定模块，其余若 out/data/<mod>.json 已存在则直接复用；
      - incremental=True：比对每个模块的输入文件 SHA-256，仅重算有变更或缺失缓存的模块。
    """
    t0 = time.perf_counter()
    data_dir = out_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    cache_path = data_dir / ".build_cache.json"
    prev_fps = _load_cache_meta(cache_path)
    with timing.timed("build_site.fingerprints", module="build_site", phase="build", nature="io_disk", purpose="fingerprint"):
        cur_fps = {m: module_fingerprint(m) for m in ALL_DATA_MODULES}

    only_set = set(only_modules) if only_modules else None
    payloads: dict[str, dict[str, Any]] = {}
    raw_texts: dict[str, str] = {}
    rebuilt: list[str] = []
    reused: list[str] = []

    for mod in ALL_DATA_MODULES:
        mod_file = data_dir / f"{mod}.json"
        should_rebuild = True
        if only_set is not None:
            should_rebuild = (mod in only_set) or (not mod_file.exists())
        elif incremental:
            should_rebuild = (not mod_file.exists()) or (prev_fps.get(mod) != cur_fps[mod])

        if should_rebuild:
            with timing.timed(f"build_site.mod:{mod}", module="build_site", phase="compute", nature="compute_plan", purpose=f"build_{mod}"):
                payloads[mod] = MODULE_BUILDERS[mod]()
            with timing.timed(f"build_site.write:{mod}", module="build_site", phase="build", nature="serialize_build", purpose=f"write_{mod}"):
                _, raw_texts[mod] = _write_json_raw(mod_file, payloads[mod])
            rebuilt.append(mod)
            timing.count("build_site.rebuilt_modules")
        else:
            with timing.timed(f"build_site.reuse:{mod}", module="build_site", phase="build", nature="io_disk", purpose=f"reuse_{mod}"):
                raw_txt = mod_file.read_text(encoding="utf-8")
                raw_texts[mod] = raw_txt
                payloads[mod] = json.loads(raw_txt)
            reused.append(mod)
            timing.count("build_site.reused_modules")

    affinity = payloads["affinity"]
    items = payloads["items"]
    explore = payloads["explore"]
    classes = payloads["classes"]
    skills = payloads["skills"]
    route = payloads["route"]

    # 更新已重算模块的指纹缓存（未重算但已存在的模块保留原有或当前指纹）
    new_fps = dict(prev_fps)
    for mod in rebuilt:
        new_fps[mod] = cur_fps[mod]
    for mod in reused:
        new_fps.setdefault(mod, cur_fps[mod])

    with timing.timed("build_site.mod:changelog", module="build_site", phase="compute", nature="io_disk", purpose="build_changelog"):
        changelog = build_changelog_data()
    with timing.timed("build_site.write:changelog", module="build_site", phase="build", nature="serialize_build", purpose="write_changelog"):
        _, raw_changelog = _write_json_raw(data_dir / "changelog.json", changelog)

    recent_changelog = _build_recent_changelog_slice(changelog)

    def _text_meta(raw_s: str, mod_key: str) -> dict[str, Any]:
        b = raw_s.encode("utf-8")
        return {
            "label": MODULE_LABELS_ZH.get(mod_key, mod_key),
            "hash": hashlib.sha256(b).hexdigest()[:12],
            "bytes": len(b),
        }

    ver_info = get_current_semver_info()
    manifest = {
        "schemaVersion": 3,
        "version": changelog.get("currentVersion") or ver_info["version"],
        "versionFormat": "semver",
        "commit": changelog.get("currentCommit") or ver_info["commit"],
        "shotKey": (route.get("rulesMeta") or {}).get("shotKey") or "",
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "latestTitle": changelog.get("latestTitle") or "",
        "latestDate": changelog.get("latestDate") or "",
        "recentChangelog": recent_changelog,
        "modules": {
            "affinity": {
                "path": "./data/affinity.json",
                **_text_meta(raw_texts["affinity"], "affinity"),
                "dishes": len(affinity["dishes"]),
                "perfectDishes": sum(1 for d in affinity["dishes"] if d["perfect"]),
            },
            "items": {
                "path": "./data/items.json",
                **_text_meta(raw_texts["items"], "items"),
                **items["summary"],
            },
            "explore": {
                "path": "./data/explore.json",
                **_text_meta(raw_texts["explore"], "explore"),
                "routeCount": explore["summary"]["routeCount"],
                "totalSpots": explore["summary"]["totalSpots"],
            },
            "classes": {
                "path": "./data/classes.json",
                **_text_meta(raw_texts["classes"], "classes"),
                "classCount": classes["summary"]["classCount"],
                "tierCount": classes["summary"]["tierCount"],
            },
            "skills": {
                "path": "./data/skills.json",
                **_text_meta(raw_texts["skills"], "skills"),
                "skillCount": skills["summary"]["skillCount"],
                "charCount": skills["summary"]["charCount"],
            },
            "route": {
                "path": "./data/route.json",
                **_text_meta(raw_texts["route"], "route"),
                "characters": len(route["chars"]),
                "decisions": len(route["decisions"]),
            },
            "changelog": {
                "path": "./data/changelog.json",
                **_text_meta(raw_changelog, "changelog"),
                "entryCount": len(changelog.get("entries") or []),
                "latestVersion": changelog.get("currentVersion") or "",
            },
        },
    }

    _, manifest_txt = _write_json_raw(data_dir / "manifest.json", manifest)

    # file:// 离线打开回退用的纯数据脚本：直接拼接已序列化的各模块 raw JSON，避免二次 json.dump 全量对象
    bundle_path = data_dir / "bundle_data.js"
    with timing.timed("build_site.write:bundle_data.js", module="build_site", phase="build", nature="serialize_build", purpose="bundle_data"):
        parts = [
            "window.FE_BUNDLE_DATA = {\"manifest\":",
            manifest_txt,
            ",\"affinity\":",
            raw_texts["affinity"],
            ",\"items\":",
            raw_texts["items"],
            ",\"explore\":",
            raw_texts["explore"],
            ",\"classes\":",
            raw_texts["classes"],
            ",\"skills\":",
            raw_texts["skills"],
            ",\"route\":",
            raw_texts["route"],
            ",\"changelog\":",
            raw_changelog,
            "};\n",
        ]
        bundle_txt = "".join(parts)
        bundle_path.write_text(bundle_txt, encoding="utf-8")
        timing.metric("bytes.bundle_data.js", bundle_path.stat().st_size)

    # 兼容 checks.py 的 page_data.json（保留旧字段，同时新增 items / explore / classes / skillsCatalog / manifest）
    compat_page_data = {
        "schemaVersion": 2,
        "manifest": manifest,
        "options": route["options"],
        "reasons": route["reasons"],
        "meals": affinity,
        "items": items,
        "explore": explore,
        "classes": classes,
        "skillsCatalog": skills,
        "chars": route["chars"],
        "stats": route["stats"],
        "skills": route["skills"],
        "decisions": route["decisions"],
        "rulesMeta": route["rulesMeta"],
    }
    with timing.timed("build_site.write:page_data.json", module="build_site", phase="build", nature="serialize_build", purpose="compat_page_data"):
        _write_json(out_dir / "page_data.json", compat_page_data)

    db_path = data_dir / "fefw.db"
    db_fp = _fefw_db_fingerprint(cur_fps)
    use_cache = os.environ.get("FE_NO_CACHE") != "1"
    if use_cache and db_path.exists() and prev_fps.get("__fefw_db__") == db_fp:
        timing.count("build_site.fefw_db_cache_hit")
    else:
        with timing.timed("build_site.write:fefw.db", module="build_site", phase="index", nature="io_disk", purpose="sqlite_index"):
            build_sqlite_db(db_path)
        new_fps["__fefw_db__"] = db_fp
        timing.count("build_site.fefw_db_rebuilt")

    _write_json(cache_path, new_fps)

    if (out_dir / "sw.js").exists() or (out_dir / "index.html").exists():
        with timing.timed("build_site.write:sw-assets.js", module="build_site", phase="build", nature="io_disk", purpose="sw_assets"):
            write_sw_assets_manifest(out_dir)

    dt = time.perf_counter() - t0
    mode_tag = f"rebuilt=[{','.join(rebuilt)}]" + (f" cached=[{','.join(reused)}]" if reused else "")
    print(
        f"[data] ok ({dt:.2f}s) {mode_tag} -> {data_dir} | "
        f"affinity:{len(affinity['dishes'])} dishes, "
        f"items:{items['summary']['townCount']} towns/{items['summary']['barterCount']} barter/{items['summary']['materialCount']} materials, "
        f"explore:{explore['summary']['totalSpots']} spots ({explore['summary']['routeCount']} routes), "
        f"classes:{classes['summary']['classCount']} classes, "
        f"skills:{skills['summary']['skillCount']} skills/{skills['summary']['charCount']} chars, "
        f"route:{len(route['chars'])} chars, "
        f"changelog:{len(changelog.get('entries') or [])} versions"
    )
    return {
        "manifest": manifest,
        "affinity": affinity,
        "items": items,
        "explore": explore,
        "classes": classes,
        "skills": skills,
        "route": route,
        "changelog": changelog,
    }


def _build_recent_changelog_slice(changelog: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "version": e.get("version") or "",
            "commit": e.get("commit") or "",
            "bump": e.get("bump") or "",
            "date": e.get("date") or "",
            "category": e.get("category") or "更新",
            "title": e.get("title") or e.get("rawSubject") or "",
            "ruleChanges": list((e.get("ruleChanges") or [])[:4]),
            "planChanges": list((e.get("planChanges") or [])[:8]),
        }
        for e in (changelog.get("entries") or [])[:12]
    ]


def sync_version_metadata(out_dir: Path = DEFAULT_OUT) -> None:
    """轻量刷新 out/data/changelog.json 与 out/data/manifest.json 的 SemVer 版本信息（<35ms，零路线算法依赖），
    确保 --web-only 构建在 Git 提交后也不会让 manifest.json 滞留在旧版本号。"""
    data_dir = out_dir / "data"
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.is_file():
        return
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if not isinstance(manifest, dict):
            return
    except Exception:
        return
    changelog = build_changelog_data()
    _, raw_changelog = _write_json_raw(data_dir / "changelog.json", changelog)
    ver_info = get_current_semver_info()
    cur_ver = changelog.get("currentVersion") or ver_info["version"]
    cur_commit = changelog.get("currentCommit") or ver_info["commit"]
    manifest["version"] = cur_ver
    manifest["versionFormat"] = "semver"
    manifest["commit"] = cur_commit
    manifest["builtAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    manifest["latestTitle"] = changelog.get("latestTitle") or ""
    manifest["latestDate"] = changelog.get("latestDate") or ""
    manifest["recentChangelog"] = _build_recent_changelog_slice(changelog)
    mods = manifest.setdefault("modules", {})
    chg_bytes = raw_changelog.encode("utf-8")
    mods["changelog"] = {
        "path": "./data/changelog.json",
        "label": MODULE_LABELS_ZH.get("changelog", "changelog"),
        "hash": hashlib.sha256(chg_bytes).hexdigest()[:12],
        "bytes": len(chg_bytes),
        "entryCount": len(changelog.get("entries") or []),
        "latestVersion": cur_ver,
    }
    _, manifest_txt = _write_json_raw(manifest_path, manifest)

    # 同步刷新 file:// 回退用 bundle_data.js 与兼容 page_data.json 中的 manifest/changelog 版本，避免本地文件模式停留在旧版
    bundle_path = data_dir / "bundle_data.js"
    if bundle_path.is_file() and all((data_dir / f"{m}.json").is_file() for m in ALL_DATA_MODULES):
        parts = [
            "window.FE_BUNDLE_DATA = {\"manifest\":",
            manifest_txt,
        ]
        for m in ALL_DATA_MODULES:
            parts.append(f",\"{m}\":")
            parts.append((data_dir / f"{m}.json").read_text(encoding="utf-8"))
        parts.append(",\"changelog\":")
        parts.append(raw_changelog)
        parts.append("};\n")
        bundle_path.write_text("".join(parts), encoding="utf-8")

    page_data_path = out_dir / "page_data.json"
    if page_data_path.is_file():
        try:
            pd = json.loads(page_data_path.read_text(encoding="utf-8"))
            if isinstance(pd, dict):
                pd["manifest"] = manifest
                _write_json(page_data_path, pd)
        except Exception:
            pass


def _stamp_sw_script_version(out_dir: Path, sw_version: str, commit: str) -> None:
    """在 out/sw.js 首行写入构建版本指纹注释，保证任意数据或前端提交都会使 sw.js 字节发生变化，
    彻底消除浏览器 / iOS PWA 因 sw.js 字节未变而跳过 Service Worker 更新检查的问题。"""
    sw_dst = out_dir / "sw.js"
    sw_src = WEB_SRC / "sw.js"
    base_txt = ""
    if sw_src.is_file():
        base_txt = sw_src.read_text(encoding="utf-8")
    elif sw_dst.is_file():
        base_txt = sw_dst.read_text(encoding="utf-8")
    if not base_txt:
        return
    if base_txt.startswith("/* FE-SW-VERSION:"):
        nl = base_txt.find("\n")
        base_txt = base_txt[nl + 1 :] if nl >= 0 else ""
    banner = f"/* FE-SW-VERSION: {sw_version} | commit:{commit} */\n"
    sw_dst.write_text(banner + base_txt, encoding="utf-8")


def write_sw_assets_manifest(out_dir: Path = DEFAULT_OUT) -> dict[str, Any]:
    """扫描 out/ 下的静态资源与模块数据 JSON，生成带逐文件内容指纹（assetHashes）的 out/sw-assets.js，
    驱动 Service Worker 按文件 SHA-256 增量差量更新本地缓存（未变更文件直接复用，无需全量重拉）。
    """
    static_rels: list[str] = []
    if (out_dir / "index.html").exists():
        static_rels.append("./")
    for top_name in ("index.html", "growth-route.html", "styles.css", "manifest.webmanifest"):
        if (out_dir / top_name).exists():
            static_rels.append(f"./{top_name}")
    for sub in ("js", "assets"):
        sub_dir = out_dir / sub
        if sub_dir.is_dir():
            for p in sorted(sub_dir.rglob("*")):
                if p.is_file():
                    static_rels.append("./" + p.relative_to(out_dir).as_posix())

    data_rels: list[str] = []
    data_dir = out_dir / "data"
    for name in ("manifest.json", "changelog.json", *(f"{m}.json" for m in ALL_DATA_MODULES)):
        if (data_dir / name).exists():
            data_rels.append(f"./data/{name}")

    h = hashlib.sha256()
    asset_hashes: dict[str, str] = {}
    asset_sizes: dict[str, int] = {}
    for rel in [*static_rels, *data_rels]:
        if rel == "./":
            continue
        fp = out_dir / rel[2:]
        if fp.is_file():
            raw = fp.read_bytes()
            file_hash = hashlib.sha256(raw).hexdigest()[:12]
            asset_hashes[rel] = file_hash
            asset_sizes[rel] = len(raw)
            h.update(rel.encode("utf-8"))
            h.update(b"\0")
            h.update(raw)
            h.update(b"\0")
    if "./" in static_rels and "./index.html" in asset_hashes:
        asset_hashes["./"] = asset_hashes["./index.html"]
        asset_sizes["./"] = asset_sizes["./index.html"]

    ver_info = get_current_semver_info()
    sw_ver_full = f"{ver_info['version']}+{h.hexdigest()[:10]}"
    sw_manifest = {
        "schemaVersion": 2,
        "version": sw_ver_full,
        "semver": ver_info["version"],
        "commit": ver_info["commit"],
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "staticAssets": static_rels,
        "dataAssets": data_rels,
        "assetHashes": asset_hashes,
        "assetSizes": asset_sizes,
        "moduleLabels": MODULE_LABELS_ZH,
    }
    sw_manifest_path = out_dir / "sw-assets.js"
    sw_manifest_path.write_text(
        "/* Auto-generated by build_site.py for Service Worker incremental offline precaching */\n"
        "self.__FE_SW_MANIFEST__ = "
        + json.dumps(sw_manifest, ensure_ascii=False)
        + ";\n",
        encoding="utf-8",
    )
    if (out_dir / "sw.js").exists() or (WEB_SRC / "sw.js").exists():
        _stamp_sw_script_version(out_dir, sw_ver_full, ver_info["commit"])
    return sw_manifest


def build_web(out_dir: Path = DEFAULT_OUT, *, sync_meta: bool = False) -> list[str]:
    """前端层构建：将纯静态前端 web/ 部署到 out/，完全不依赖业务数据与规划算法。"""
    t0 = time.perf_counter()
    out_dir.mkdir(parents=True, exist_ok=True)
    copied: list[str] = []

    for rel in ("index.html", "styles.css", "manifest.webmanifest", "sw.js"):
        src = WEB_SRC / rel
        if src.exists():
            dst = out_dir / rel
            shutil.copy2(src, dst)
            copied.append(rel)

    # 同时保留 growth-route.html 别名，兼容原有链接与 check_layout.js
    shutil.copy2(WEB_SRC / "index.html", out_dir / "growth-route.html")
    copied.append("growth-route.html")

    js_src = WEB_SRC / "js"
    js_dst = out_dir / "js"
    if js_dst.exists():
        shutil.rmtree(js_dst)
    shutil.copytree(js_src, js_dst)
    for p in js_dst.rglob("*.js"):
        copied.append(str(p.relative_to(out_dir)))

    assets_src = WEB_SRC / "assets"
    if assets_src.exists():
        assets_dst = out_dir / "assets"
        if assets_dst.exists():
            shutil.rmtree(assets_dst)
        shutil.copytree(assets_src, assets_dst)
        for p in assets_dst.rglob("*"):
            if p.is_file():
                copied.append(str(p.relative_to(out_dir)))

    if sync_meta:
        sync_version_metadata(out_dir)
    write_sw_assets_manifest(out_dir)
    copied.append("sw-assets.js")

    dt = time.perf_counter() - t0
    print(f"[web]  ok ({dt:.2f}s) -> {out_dir} ({len(copied)} static files)")
    return copied


def main() -> None:
    ap = argparse.ArgumentParser(description="构建万紫千红模块化网站（数据与网页生成逻辑分离，支持按模块增量构建）")
    ap.add_argument("--data-only", action="store_true", help="只重新生成 out/data/*.json 与 page_data.json")
    ap.add_argument("--web-only", action="store_true", help="只部署前端静态文件 web/ -> out/")
    ap.add_argument("--incremental", action="store_true", help="按输入文件 SHA-256 仅重算变更的模块，未变更模块复用缓存")
    ap.add_argument("--only", default="", help="只重算指定数据模块（逗号分隔：affinity,items,explore,classes,skills,route）")
    ap.add_argument("--out", default=str(DEFAULT_OUT), help="输出目录（默认 out/）")
    args = ap.parse_args()

    out_dir = Path(args.out)
    if args.data_only and args.web_only:
        ap.error("--data-only 和 --web-only 不能同时使用")

    only_modules: list[str] | None = None
    if args.only.strip():
        only_modules = [m.strip() for m in args.only.split(",") if m.strip()]
        invalid = [m for m in only_modules if m not in ALL_DATA_MODULES]
        if invalid:
            ap.error(f"未知模块：{invalid}，可选：{list(ALL_DATA_MODULES)}")

    if not args.web_only:
        build_data(out_dir, only_modules=only_modules, incremental=args.incremental)
    if not args.data_only:
        build_web(out_dir, sync_meta=bool(args.web_only))


if __name__ == "__main__":
    main()
