"""纯本地生成全站版本更新日志（out/data/changelog.json）。

数据源完全来自本机 Git 提交历史 + levelup/rng/decisions.json + config/route_config.json，
零外部网络调用，保证离线与 CI/GitHub Pages 构建结果一致。
"""
from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]

CATEGORY_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("快照与进度", ("快照", "shot_", "实机", "背包", "库存", "亲密度", "招募", "穆", "班迪兹", "拉朗", "封魔盾")),
    ("离线与移动端", ("离线", "pwa", "mobile", "手机", "移动端", "吸顶", "sticky", "同步包", "changelog", "更新日志", "观星")),
    ("探索与地图", ("chapter", "quests", "explore", "地图", "第9章", "第 9 章", "外传", "支线", "关卡", "开路", "沙漠", "商会", "fireemblem.top", "神道之门")),
    ("路线规划", ("route", "lv35", "lv45", "plan45", "侍道", "高级职业", "上级", "成长诊断", "audit", "乱数", "恶棍", "弓箭手", "诺克裘拉", "迪托利希", "迪哥")),
    ("图鉴与数据", ("chars", "skills", "classes", "图鉴", "sqlite", "db", "hook", "纯本机", "技能", "职业")),
    ("性能优化", ("perf", "性能", "遥测", "telemetry", "提速", "缓存", "轨迹", "并行")),
)


def classify_commit_category(subject: str) -> str:
    low = (subject or "").lower()
    for cat, kws in CATEGORY_RULES:
        if any(kw in low for kw in kws):
            return cat
    return "工程与修复"


def clean_commit_title(subject: str) -> str:
    s = (subject or "").strip()
    s = re.sub(r"^(?:feat|fix|perf|chore|docs|refactor|test|style)(?:\([^)]*\))?!?:\s*", "", s, flags=re.I)
    s = re.sub(r"^perf\+feat:\s*", "", s, flags=re.I)
    return s or (subject or "").strip()


def extract_commit_tags(subject: str) -> list[str]:
    m = re.match(r"^(feat|fix|perf|chore|docs|refactor|test)(?:\(([^)]*)\))?:", (subject or "").strip(), re.I)
    tags: list[str] = []
    if m:
        kind_map = {
            "feat": "新功能",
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


def _read_git_commits(limit: int = 50) -> list[dict[str, str]]:
    fmt = "%h%x1f%H%x1f%cs%x1f%cI%x1f%s"
    try:
        out = subprocess.check_output(
            ["git", "log", f"-n{int(limit)}", f"--format={fmt}"],
            cwd=str(ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        )
    except Exception:
        return []
    rows: list[dict[str, str]] = []
    for line in out.splitlines():
        if not line.strip():
            continue
        parts = line.split("\x1f")
        if len(parts) < 5:
            continue
        short_h, full_h, date_s, iso_s, subj = parts[:5]
        rows.append(
            {
                "version": short_h.strip(),
                "fullHash": full_h.strip(),
                "date": date_s.strip(),
                "committedAt": iso_s.strip(),
                "rawSubject": subj.strip(),
            }
        )
    return rows


def build_changelog_data(limit: int = 50) -> dict[str, Any]:
    """构建结构化版本更新日志（纯本机，含 git 提交历史与决策台账关联）。"""
    commits = _read_git_commits(limit=limit)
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
        # 将同一日期的决策记录挂在当天最新的一条提交上，避免同日多条提交重复展示同一大段决策
        matched_decs: list[dict[str, str]] = []
        if c["date"] in dec_by_date and c["date"] not in used_dates:
            used_dates.add(c["date"])
            matched_decs = dec_by_date[c["date"]]
        entries.append(
            {
                "index": idx,
                "version": c["version"],
                "fullHash": c["fullHash"],
                "date": c["date"],
                "committedAt": c["committedAt"],
                "title": clean_commit_title(subj),
                "rawSubject": subj,
                "category": cat,
                "tags": extract_commit_tags(subj),
                "decisions": matched_decs,
            }
        )

    latest = entries[0] if entries else {}
    return {
        "module": "changelog",
        "schemaVersion": 1,
        "currentVersion": latest.get("version") or "local",
        "currentFullHash": latest.get("fullHash") or "",
        "latestTitle": latest.get("title") or "",
        "latestDate": latest.get("date") or "",
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "shotKey": str(rc.get("shotKey") or ""),
        "renown": rc.get("renown"),
        "totalCount": len(entries),
        "categories": [{"name": k, "count": v} for k, v in sorted(cat_counts.items(), key=lambda kv: (-kv[1], kv[0]))],
        "entries": entries,
    }
