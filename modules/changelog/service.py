"""纯本地生成全站 SemVer 2.0.0 版本号与版本更新日志（out/data/changelog.json）。

版本规则（SemVer 2.0.0 · MAJOR.MINOR.PATCH）：
  - 数据源 100% 来自本机 Git 提交历史与 Git Tag + levelup/rng/decisions.json + config/route_config.json，零外部网络调用。
  - 首个主线提交基线为 1.0.0；若某提交带有显式 SemVer Git Tag（如 v2.0.0），则以该 Tag 为锚点。
  - 后续每次非空合并提交按 Conventional Commits 严格单调递增：
      * MAJOR (X.0.0) : `feat!:` / `fix!:` / `BREAKING CHANGE` / `[semver:major]`
      * MINOR (1.Y.0) : `feat:` / `feat(...):` / `perf+feat:` / `[semver:minor]` 及早期新增功能特性提交
      * PATCH (1.Y.Z) : `fix:` / `perf:` / `chore:` / `docs:` / `refactor:` / `test:` / 实机快照同步与规则微调
  - 纯 `Merge pull request / branch` 合并节点自动归并至对应功能版本（不产生重复噪音条目，但保留合并哈希别名以兼容旧缓存识别）。
"""
from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]

SEMVER_STRICT_RE = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?"
    r"(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$"
)
_TAG_SEMVER_RE = re.compile(r"^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$")

CATEGORY_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("快照与进度", ("快照", "shot_", "实机", "背包", "库存", "亲密度", "招募", "穆", "班迪兹", "拉朗", "封魔盾")),
    ("离线与移动端", ("离线", "pwa", "mobile", "手机", "移动端", "吸顶", "sticky", "同步包", "changelog", "更新日志", "观星", "semver", "版本号")),
    ("探索与地图", ("chapter", "quests", "explore", "地图", "第9章", "第 9 章", "外传", "支线", "关卡", "开路", "沙漠", "商会", "fireemblem.top", "神道之门")),
    ("路线规划", ("route", "lv35", "lv45", "plan45", "侍道", "高级职业", "上级", "成长诊断", "audit", "乱数", "恶棍", "弓箭手", "诺克裘拉", "迪托利希", "迪哥")),
    ("图鉴与数据", ("chars", "skills", "classes", "图鉴", "sqlite", "db", "hook", "纯本机", "技能", "职业")),
    ("性能优化", ("perf", "性能", "遥测", "telemetry", "提速", "缓存", "轨迹", "并行")),
)


def is_valid_semver(version: str) -> bool:
    return bool(SEMVER_STRICT_RE.fullmatch(str(version or "").strip()))


def classify_semver_bump(subject: str) -> str:
    """根据提交标题判定 SemVer 递增级别：'major' | 'minor' | 'patch'。"""
    s = (subject or "").strip()
    if not s:
        return "patch"
    if re.search(r"\[semver:\s*major\]", s, flags=re.I) or re.search(r"\bBREAKING[\s_-]+CHANGE\b", s):
        return "major"
    if re.match(r"^[a-z]+(?:\+[a-z]+)?(?:\([^)]*\))?!:", s, flags=re.I):
        return "major"
    if re.search(r"\[semver:\s*patch\]", s, flags=re.I):
        return "patch"
    if re.search(r"\[semver:\s*minor\]", s, flags=re.I):
        return "minor"
    if re.match(r"^(?:feat|perf\+feat)(?:\([^)]*\))?:", s, flags=re.I):
        return "minor"
    if re.match(r"^(?:fix|perf|chore|docs|refactor|test|style|build|ci)(?:\([^)]*\))?:", s, flags=re.I):
        return "patch"
    # 早期未带 Conventional Commits 前缀的新功能特性提交
    if re.search(r"(?:新增|加「|加上|加 \d+ 项|上传养成规划|重做)", s):
        return "minor"
    return "patch"


def classify_commit_category(subject: str) -> str:
    low = (subject or "").lower()
    for cat, kws in CATEGORY_RULES:
        if any(kw in low for kw in kws):
            return cat
    return "工程与修复"


def clean_commit_title(subject: str) -> str:
    s = (subject or "").strip()
    s = re.sub(r"^(?:feat|fix|perf|chore|docs|refactor|test|style|build|ci)(?:\([^)]*\))?!?:\s*", "", s, flags=re.I)
    s = re.sub(r"^perf\+feat(?:\([^)]*\))?!?:\s*", "", s, flags=re.I)
    return s or (subject or "").strip()


def extract_commit_tags(subject: str) -> list[str]:
    m = re.match(r"^(feat|fix|perf|chore|docs|refactor|test|perf\+feat)(?:\(([^)]*)\))?!?:", (subject or "").strip(), re.I)
    tags: list[str] = []
    if m:
        kind_map = {
            "feat": "新功能",
            "perf+feat": "新功能",
            "fix": "修复",
            "perf": "优化",
            "chore": "配置",
            "docs": "文档",
            "refactor": "重构",
            "test": "测试",
        }
        k = kind_map.get(m.group(1).lower())
        if k:
            tags.append(k)
        if m.group(2):
            for part in m.group(2).split(","):
                p = part.strip()
                if p and p not in tags:
                    tags.append(p)
    return tags[:4]


def _read_git_semver_tags() -> dict[str, tuple[int, int, int]]:
    """读取本机 Git SemVer 标签（兼容轻量标签与附注标签），返回 {full_commit_sha: (major, minor, patch)}。"""
    try:
        out = subprocess.check_output(
            ["git", "show-ref", "--tags", "-d"],
            cwd=str(ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        )
    except Exception:
        return {}
    tag_map: dict[str, tuple[int, int, int]] = {}
    for line in out.splitlines():
        parts = line.strip().split()
        if len(parts) != 2:
            continue
        sha, ref = parts
        is_deref = ref.endswith("^{}")
        tag_name = ref[len("refs/tags/") : -3 if is_deref else len(ref)]
        m = _TAG_SEMVER_RE.fullmatch(tag_name)
        if not m:
            continue
        ver_tuple = (int(m.group(1)), int(m.group(2)), int(m.group(3)))
        prev = tag_map.get(sha)
        if prev is None or ver_tuple > prev:
            tag_map[sha] = ver_tuple
    return tag_map


def _is_noise_merge_commit(parents_str: str, subject: str) -> bool:
    parent_count = len([p for p in (parents_str or "").split() if p])
    if parent_count < 2:
        return False
    return bool(re.match(r"^Merge (?:pull request|branch|remote-tracking branch)\b", (subject or "").strip(), flags=re.I))


def _compute_semver_releases() -> tuple[list[dict[str, Any]], dict[str, str]]:
    """从最早提交到 HEAD 顺序推导全历史 SemVer 2.0.0 版本流（返回按时间倒序排列的条目 + 当前 HEAD 元信息）。"""
    fmt = "%h%x1f%H%x1f%P%x1f%cs%x1f%cI%x1f%s"
    try:
        out = subprocess.check_output(
            ["git", "log", "--reverse", f"--format={fmt}"],
            cwd=str(ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        )
    except Exception:
        return [], {"version": "1.0.0", "commit": "local", "fullHash": ""}

    tag_map = _read_git_semver_tags()
    releases_asc: list[dict[str, Any]] = []
    major, minor, patch = 1, 0, 0
    started = False
    head_commit = "local"
    head_full = ""

    for line in out.splitlines():
        if not line.strip():
            continue
        parts = line.split("\x1f")
        if len(parts) < 6:
            continue
        short_h, full_h, parents_s, date_s, iso_s, subj = (p.strip() for p in parts[:6])
        head_commit = short_h
        head_full = full_h
        tagged_ver = tag_map.get(full_h)

        if _is_noise_merge_commit(parents_s, subj) and tagged_ver is None and releases_asc:
            # 纯 PR/分支合并节点不单独递增版本号，将其短哈希挂载到最近一条正式版本以便旧缓存无缝识别
            releases_asc[-1]["mergeCommits"].append(short_h)
            continue

        if not started:
            started = True
            if tagged_ver is not None:
                major, minor, patch = tagged_ver
                bump = "tag"
            else:
                major, minor, patch = 1, 0, 0
                bump = "init"
        elif tagged_ver is not None and tagged_ver > (major, minor, patch):
            major, minor, patch = tagged_ver
            bump = "tag"
        else:
            bump = classify_semver_bump(subj)
            if bump == "major":
                major += 1
                minor = 0
                patch = 0
            elif bump == "minor":
                minor += 1
                patch = 0
            else:
                patch += 1

        ver_str = f"{major}.{minor}.{patch}"
        releases_asc.append(
            {
                "version": ver_str,
                "semver": ver_str,
                "bump": bump,
                "commit": short_h,
                "fullHash": full_h,
                "mergeCommits": [],
                "date": date_s,
                "committedAt": iso_s,
                "rawSubject": subj,
            }
        )

    releases_desc = list(reversed(releases_asc))
    cur_ver = releases_desc[0]["version"] if releases_desc else "1.0.0"
    head_info = {
        "version": cur_ver,
        "commit": head_commit,
        "fullHash": head_full,
    }
    return releases_desc, head_info


def get_current_semver_info() -> dict[str, str]:
    """获取当前工作树 HEAD 对应的 SemVer 2.0.0 版本号与 Git 提交短哈希（纯标准库，<5ms）。"""
    _, head_info = _compute_semver_releases()
    return head_info


def build_changelog_data(limit: int = 50) -> dict[str, Any]:
    """构建结构化 SemVer 2.0.0 版本更新日志（纯本机，含 git 提交历史与决策台账关联）。"""
    all_releases, head_info = _compute_semver_releases()
    commits = all_releases[: max(1, int(limit))] if all_releases else []

    rc_path = ROOT / "config" / "route_config.json"
    rc = json.loads(rc_path.read_text(encoding="utf-8")) if rc_path.is_file() else {}
    dec_path = ROOT / "levelup" / "rng" / "decisions.json"
    decisions = json.loads(dec_path.read_text(encoding="utf-8")) if dec_path.is_file() else []

    dec_by_date: dict[str, list[dict[str, str]]] = {}
    for d in decisions:
        dt = str((d or {}).get("date") or "").strip()
        if not dt:
            continue
        dec_by_date.setdefault(dt, []).append(
            {
                "scope": str(d.get("scope") or ""),
                "rule": str(d.get("rule") or ""),
                "where": str(d.get("where") or d.get("code") or ""),
            }
        )

    used_dates: set[str] = set()
    entries: list[dict[str, Any]] = []
    cat_counts: dict[str, int] = {}
    for idx, c in enumerate(commits):
        subj = c["rawSubject"]
        cat = classify_commit_category(subj)
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        # 将同一日期的决策记录挂在当天最新的一条版本上，避免同日多条版本重复展示同一大段决策
        matched_decs: list[dict[str, str]] = []
        if c["date"] in dec_by_date and c["date"] not in used_dates:
            used_dates.add(c["date"])
            matched_decs = dec_by_date[c["date"]]
        entry_obj: dict[str, Any] = {
            "index": idx,
            "version": c["version"],
            "semver": c["semver"],
            "bump": c["bump"],
            "commit": c["commit"],
            "fullHash": c["fullHash"],
            "date": c["date"],
            "committedAt": c["committedAt"],
            "title": clean_commit_title(subj),
            "rawSubject": subj,
            "category": cat,
            "tags": extract_commit_tags(subj),
            "decisions": matched_decs,
        }
        if c.get("mergeCommits"):
            entry_obj["mergeCommits"] = list(c["mergeCommits"])
        entries.append(entry_obj)

    latest = entries[0] if entries else {}
    return {
        "module": "changelog",
        "schemaVersion": 2,
        "versionFormat": "semver",
        "currentVersion": latest.get("version") or head_info["version"],
        "currentCommit": head_info["commit"],
        "currentFullHash": head_info["fullHash"] or latest.get("fullHash") or "",
        "totalReleases": len(all_releases),
        "latestTitle": latest.get("title") or "",
        "latestDate": latest.get("date") or "",
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "shotKey": str(rc.get("shotKey") or ""),
        "renown": rc.get("renown"),
        "totalCount": len(entries),
        "categories": [{"name": k, "count": v} for k, v in sorted(cat_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "entries": entries,
    }
