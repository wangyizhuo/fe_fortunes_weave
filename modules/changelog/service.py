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


_IMPACT_TRACKED_PATHS: tuple[str, ...] = (
    "levelup/rng/decisions.json",
    "levelup/rng/tests/golden_plans.json",
    "levelup/rng/plan45.json",
    "config/route_config.json",
)

_CHAR_SLUGS: dict[str, str] = {
    "迪托利希": "dietrich",
    "法毕欧": "fabio",
    "艾丝梅拉尔达": "esmeralda",
    "米迦艾拉": "michaela",
    "杨界": "yokai",
    "伊欧": "io",
    "奇洛伊卡": "chiloica",
    "努蒂奴": "nutino",
    "乌尔坦德": "urtand",
    "哥莱亚斯": "goliath",
    "诺克裘拉": "noctula",
}

_STAT_ORDER: tuple[str, ...] = ("HP", "力", "魔", "速", "技", "防", "魔防", "幸", "魅")
_IMPACT_CACHE_PATH = ROOT / ".cache" / "fe_rng_cache" / "changelog_impacts_v3.json"
_MEM_BLOB_JSON: dict[str, Any] = {}


def _cache_allowed() -> bool:
    import os

    return os.environ.get("FE_NO_CACHE", "").strip() not in ("1", "true", "TRUE", "yes")


def _parse_golden_route_tokens(
    route_str: str, start_lv: int
) -> tuple[dict[int, tuple[int, str]], list[tuple[int, int, str]]]:
    """解析 golden_plans.json 的 '路线' 字符串为 (按乱数步序升级字典 {seed_idx: (lv, cls)}, 考试列表 [(seed_idx, lv, cls)])。"""
    up_by_seed: dict[int, tuple[int, str]] = {}
    exams: list[tuple[int, int, str]] = []
    cur_lv = int(start_lv or 1)
    for seed_idx, tok in enumerate((route_str or "").split(), start=1):
        if tok.startswith("[") and tok.endswith("]"):
            exams.append((seed_idx, cur_lv, tok[1:-1]))
            continue
        m = re.match(r"^(\d+)(\S+)$", tok)
        if m:
            lv_i = int(m.group(1))
            up_by_seed[seed_idx] = (lv_i, m.group(2))
            cur_lv = lv_i + 1
    return up_by_seed, exams


def _fmt_stat_deltas(cur_stats: dict[str, int] | None, prev_stats: dict[str, int] | None) -> str:
    if not isinstance(cur_stats, dict) or not isinstance(prev_stats, dict):
        return ""
    parts: list[str] = []
    for k in _STAT_ORDER:
        d = int(cur_stats.get(k, 0)) - int(prev_stats.get(k, 0))
        if d:
            parts.append(f"{k}{d:+d}")
    return " ".join(parts)


def _diff_golden_plans(g_cur: dict[str, Any] | None, g_prev: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not isinstance(g_cur, dict) or not g_cur:
        return []
    prev = g_prev if isinstance(g_prev, dict) else {}
    if not prev:
        return []
    changes: list[dict[str, Any]] = []
    for name, cur in g_cur.items():
        if not isinstance(cur, dict):
            continue
        slug = _CHAR_SLUGS.get(name, "")
        target_hash = f"#plan/{slug}" if slug else "#plan"
        old = prev.get(name)
        if not isinstance(old, dict):
            _, exams = _parse_golden_route_tokens(str(cur.get("路线") or ""), int(cur.get("from") or 1))
            ex_real = [f"Lv{lv} {c}" for _, lv, c in exams if c != "跳过"]
            ex_txt = f" · 考 {'/'.join(ex_real)}" if ex_real else ""
            changes.append(
                {
                    "char": name,
                    "slug": slug,
                    "kind": "new_char",
                    "kindLabel": "新纳入规划",
                    "targetHash": target_hash,
                    "summary": f"Lv{cur.get('from')}→Lv{cur.get('to')}（{cur.get('乱数')}乱数）：+{cur.get('点数')}点 / {cur.get('加权分')}分{ex_txt}",
                    "detail": f"手形 {cur.get('手形金币', 0)}G · 训练 {cur.get('训练段', 0)} 段",
                }
            )
            continue
        if cur == old:
            continue

        cur_from, old_from = int(cur.get("from") or 0), int(old.get("from") or 0)
        cur_to, old_to = int(cur.get("to") or 0), int(old.get("to") or 0)
        if cur_from != old_from:
            _, cur_exams = _parse_golden_route_tokens(str(cur.get("路线") or ""), cur_from)
            ex_real = [f"Lv{lv} {c}" for _, lv, c in cur_exams if c != "跳过"]
            ex_txt = f" · 待考 {'/'.join(ex_real)}" if ex_real else ""
            changes.append(
                {
                    "char": name,
                    "slug": slug,
                    "kind": "snapshot",
                    "kindLabel": "快照推进",
                    "targetHash": target_hash,
                    "summary": f"实机 Lv{old_from}→Lv{cur_from}（后续 →Lv{cur_to}：+{cur.get('点数')}点 / {cur.get('加权分')}分{ex_txt}）",
                    "detail": "",
                }
            )
            continue

        # 同起点（from 相同）：规则、权重、择时或必考改动导致的路线重算（严格按同一颗乱数 seed_idx 对齐比较升级职业）
        cur_up, cur_ex = _parse_golden_route_tokens(str(cur.get("路线") or ""), cur_from)
        old_up, old_ex = _parse_golden_route_tokens(str(old.get("路线") or ""), old_from)

        cur_real_ex = {c: lv for _, lv, c in cur_ex if c != "跳过"}
        old_real_ex = {c: lv for _, lv, c in old_ex if c != "跳过"}
        cur_skips = sum(1 for _, _, c in cur_ex if c == "跳过")
        old_skips = sum(1 for _, _, c in old_ex if c == "跳过")

        act_parts: list[str] = []
        for cls_nm, lv_at in cur_real_ex.items():
            if cls_nm not in old_real_ex:
                act_parts.append(f"+考 Lv{lv_at} {cls_nm}")
            elif old_real_ex[cls_nm] != lv_at:
                act_parts.append(f"考 {cls_nm} Lv{old_real_ex[cls_nm]}→Lv{lv_at}")
        for cls_nm, lv_at in old_real_ex.items():
            if cls_nm not in cur_real_ex:
                act_parts.append(f"取消考 Lv{lv_at} {cls_nm}")
        if cur_skips != old_skips:
            act_parts.append(f"跳过 {old_skips}→{cur_skips} 次")

        sw_diffs = [
            f"Lv{cur_up[s_i][0]} {old_up[s_i][1]}→{cur_up[s_i][1]}"
            for s_i in sorted(set(cur_up) & set(old_up))
            if cur_up[s_i][1] != old_up[s_i][1]
        ]
        if sw_diffs:
            shown_sw = "、".join(sw_diffs[:4]) + (f" 等 {len(sw_diffs)} 级" if len(sw_diffs) > 4 else "")
            act_parts.append(f"换职调整：{shown_sw}")

        if cur_to != old_to:
            lv_diff = cur_to - old_to
            act_parts.append(f"终点 Lv{old_to}→Lv{cur_to}（同{cur.get('乱数')}乱数·等级差 {lv_diff:+d}）")

        stat_delta = _fmt_stat_deltas(cur.get("各项"), old.get("各项"))
        d_pts = int(cur.get("点数", 0)) - int(old.get("点数", 0))
        d_w = int(cur.get("加权分", 0)) - int(old.get("加权分", 0))
        d_gold = int(cur.get("手形金币", 0)) - int(old.get("手形金币", 0))
        d_tr = int(cur.get("训练段", 0)) - int(old.get("训练段", 0))
        d_fl = int(cur.get("保底分", 0)) - int(old.get("保底分", 0))

        metric_parts: list[str] = [f"点数 {d_pts:+d}", f"加权 {d_w:+d} 分（{old.get('加权分')}→{cur.get('加权分')}）"]
        if d_fl:
            metric_parts.append(f"保底 {d_fl:+d} 分")
        if d_gold:
            metric_parts.append(f"金币 {d_gold:+d}G")
        if d_tr:
            metric_parts.append(f"训练 {d_tr:+d} 段")

        headline = "；".join(act_parts) if act_parts else f"Lv{cur_from}→Lv{cur_to} 动态权重计分更新"
        detail_txt = "｜".join(p for p in (stat_delta or "9项加点不变", " · ".join(metric_parts)) if p)
        changes.append(
            {
                "char": name,
                "slug": slug,
                "kind": "replan",
                "kindLabel": "路线变更",
                "targetHash": target_hash,
                "summary": headline,
                "detail": detail_txt,
            }
        )
    return changes


def _diff_plan45_and_recs(
    p45_cur: dict[str, Any] | None,
    p45_prev: dict[str, Any] | None,
    rc_cur: dict[str, Any] | None,
    rc_prev: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[str]]:
    rec_changes: list[dict[str, Any]] = []
    rule_changes: list[str] = []

    # 1) Lv35~45 上级路线与定位主推早转择时变化（仅在 exam/lv 实质变化时记录，忽略纯 schema 字段新增）
    if isinstance(p45_cur, dict) and isinstance(p45_prev, dict) and p45_prev:
        for name, cur_e in p45_cur.items():
            old_e = p45_prev.get(name)
            if not isinstance(cur_e, dict) or not isinstance(old_e, dict):
                continue
            if cur_e.get("from") != old_e.get("from"):
                continue
            cur_adv = cur_e.get("adv") if isinstance(cur_e.get("adv"), dict) else {}
            old_adv = old_e.get("adv") if isinstance(old_e.get("adv"), dict) else {}
            cur_sig = (cur_adv.get("exam") or "", cur_adv.get("lv"))
            old_sig = (old_adv.get("exam") or "", old_adv.get("lv"))
            slug = _CHAR_SLUGS.get(name, "")
            target_hash = f"#l45/{slug}" if slug else "#l45"

            if cur_sig != old_sig:
                def _fmt_adv(a: dict[str, Any], tot: Any) -> str:
                    if not a.get("exam"):
                        return f"不考上级（{tot}分）"
                    ul = f"·用{a['usedLevels']}级" if a.get("usedLevels") is not None else ""
                    lv_t = f"Lv{a['lv']} " if a.get("lv") is not None else ""
                    return f"{lv_t}{a['exam']}（{tot}分{ul}）"

                rec_changes.append(
                    {
                        "char": name,
                        "slug": slug,
                        "kind": "adv_plan",
                        "kindLabel": "Lv45上级建议",
                        "targetHash": target_hash,
                        "summary": f"Lv35→45 上级主线：{_fmt_adv(old_adv, old_e.get('total'))} → {_fmt_adv(cur_adv, cur_e.get('total'))}",
                        "detail": "",
                    }
                )
                continue

            # 若主线未变，但第 1 部定位主推职业（part1RoleTopCls）的推荐转职等级（bestExam.examLv）发生变化，也明确记录
            cur_fa = cur_e.get("futureAdv") if isinstance(cur_e.get("futureAdv"), dict) else {}
            old_fa = old_e.get("futureAdv") if isinstance(old_e.get("futureAdv"), dict) else {}
            top_cls = cur_fa.get("part1RoleTopCls")
            if top_cls and old_fa.get("part1RoleTopCls") == top_cls:
                cur_cd = next((x for x in (cur_fa.get("candidates") or []) if isinstance(x, dict) and x.get("cls") == top_cls), None)
                old_cd = next((x for x in (old_fa.get("candidates") or []) if isinstance(x, dict) and x.get("cls") == top_cls), None)
                cur_be = (cur_cd or {}).get("bestExam") or {}
                old_be = (old_cd or {}).get("bestExam") or {}
                if cur_be.get("examLv") and old_be.get("examLv") and cur_be.get("examLv") != old_be.get("examLv"):
                    ul_txt = f"·用{cur_be['advUsedLevels']}级" if cur_be.get("advUsedLevels") is not None else ""
                    rec_changes.append(
                        {
                            "char": name,
                            "slug": slug,
                            "kind": "adv_plan",
                            "kindLabel": "Lv45早转择时",
                            "targetHash": target_hash,
                            "summary": f"第1部主推「{top_cls}」择时：Lv{old_be['examLv']}（{old_be.get('total')}分）→ Lv{cur_be['examLv']}（{cur_be.get('total')}分{ul_txt}）",
                            "detail": "",
                        }
                    )

    # 2) route_config.json 中的定位建议（advRolePlan）、拍板方案与全局规则变更
    if isinstance(rc_cur, dict) and isinstance(rc_prev, dict) and rc_prev:
        if rc_cur.get("shotKey") != rc_prev.get("shotKey") and rc_cur.get("shotKey"):
            rule_changes.append(f"快照 {rc_prev.get('shotKey') or '旧'} → {rc_cur.get('shotKey')}")
        if rc_cur.get("renown") != rc_prev.get("renown") and rc_cur.get("renown") is not None:
            rule_changes.append(f"名声 Lv{rc_prev.get('renown')} → Lv{rc_cur.get('renown')}")
        if rc_cur.get("dynamicStrWeightRule") != rc_prev.get("dynamicStrWeightRule"):
            rule_changes.append("新增/更新动态力权重方程（裸力÷10余7~9且5级升不到整10线→力权重恒5）")
        if rc_cur.get("lockStrWeight") != rc_prev.get("lockStrWeight"):
            locked_names = rc_cur.get("lockStrWeight") or []
            rule_changes.append(
                f"力量权重永久锁定=5：{'、'.join(locked_names)}" if locked_names else "清空永久锁定力量权重名单"
            )
        if rc_cur.get("tiers") != rc_prev.get("tiers"):
            def _tier_map(tcfg: dict[str, Any]) -> dict[str, str]:
                out_t: dict[str, str] = {}
                p0s = set((tcfg or {}).get("P0") or [])
                p2s = set((tcfg or {}).get("P2") or [])
                for nm in (rc_cur.get("order") or []):
                    out_t[nm] = "P0" if nm in p0s else ("P2" if nm in p2s else "P1")
                return out_t
            tm_cur = _tier_map(rc_cur.get("tiers") or {})
            tm_prev = _tier_map(rc_prev.get("tiers") or {})
            moved = [f"{nm} {tm_prev.get(nm)}→{tm_cur.get(nm)}" for nm in (rc_cur.get("order") or []) if tm_cur.get(nm) != tm_prev.get(nm)]
            if moved:
                rule_changes.append(f"优先级调整：{'、'.join(moved)}")
        if rc_cur.get("advExamMinLevel") != rc_prev.get("advExamMinLevel") and rc_cur.get("advExamMinLevel") is not None:
            rule_changes.append(f"上级职业考虑起始等级 Lv{rc_prev.get('advExamMinLevel') or 35} → Lv{rc_cur.get('advExamMinLevel')}")
        if rc_cur.get("advEarlyTimingRule") != rc_prev.get("advEarlyTimingRule"):
            rule_changes.append("新增/更新上级早转实战时效择时规则（advEarlyTimingRule）")
        if rc_cur.get("skipRule") != rc_prev.get("skipRule"):
            sr_c = rc_cur.get("skipRule") or {}
            sr_p = rc_prev.get("skipRule") or {}
            diffs_sr = []
            for tk, lbl in (("P0", "P0"), ("other", "P1"), ("P2", "P2")):
                if sr_c.get(tk) != sr_p.get(tk):
                    c_cap = (sr_c.get(tk) or {}).get("cap")
                    p_cap = (sr_p.get(tk) or {}).get("cap")
                    if c_cap != p_cap:
                        diffs_sr.append(f"{lbl} 跳过阈值 ≤{p_cap} → ≤{c_cap} 分")
                    else:
                        diffs_sr.append(f"{lbl} 跳过条件更新")
            rule_changes.append("；".join(diffs_sr) if diffs_sr else "更新跳过阈值规则（skipRule）")

        rp_cur = rc_cur.get("advRolePlan") or {}
        rp_prev = rc_prev.get("advRolePlan") or {}
        if rp_cur and not rp_prev and len(rp_cur) >= 5:
            sample_pairs = [
                f"{nm}→{'/'.join((rp_cur[nm].get('primaryPart1') or [])[:2])}"
                for nm in ("迪托利希", "法毕欧", "艾丝梅拉尔达", "米迦艾拉", "伊欧", "奇洛伊卡")
                if isinstance(rp_cur.get(nm), dict) and rp_cur[nm].get("primaryPart1")
            ]
            rec_changes.append(
                {
                    "char": f"全员 {len(rp_cur)} 人",
                    "slug": "",
                    "kind": "role_rec",
                    "kindLabel": "定位建议",
                    "targetHash": "#l45",
                    "summary": "新增定位契合优先的上级推荐（" + "、".join(sample_pairs) + " 等）",
                    "detail": "偏离角色定位的跨系高成长职业单独划入「纯数值向讨论」",
                }
            )
        elif rp_cur and rp_prev:
            already_adv_chars = {x["char"] for x in rec_changes}
            for nm, cur_rp in rp_cur.items():
                old_rp = rp_prev.get(nm)
                if cur_rp == old_rp or not isinstance(cur_rp, dict):
                    continue
                old_rp_d = old_rp if isinstance(old_rp, dict) else {}
                parts_rp: list[str] = []
                if cur_rp.get("primaryPart1") != old_rp_d.get("primaryPart1"):
                    parts_rp.append(f"第1部主推 → {'/'.join(cur_rp.get('primaryPart1') or [])}")
                if cur_rp.get("laterIdeal") != old_rp_d.get("laterIdeal"):
                    parts_rp.append(f"终盘目标 → {'/'.join(cur_rp.get('laterIdeal') or [])}")
                if cur_rp.get("intendedRole") != old_rp_d.get("intendedRole") and cur_rp.get("intendedRole"):
                    parts_rp.append(f"定位：{cur_rp['intendedRole']}")
                if not parts_rp and nm in already_adv_chars:
                    continue
                slug = _CHAR_SLUGS.get(nm, "")
                rec_changes.append(
                    {
                        "char": nm,
                        "slug": slug,
                        "kind": "role_rec",
                        "kindLabel": "定位建议",
                        "targetHash": f"#l45/{slug}" if slug else "#l45",
                        "summary": "；".join(parts_rp) if parts_rp else f"更新上级培养建议（主推 {'/'.join(cur_rp.get('primaryPart1') or [])}）",
                        "detail": "",
                    }
                )

        # 拍板方案（confirmedNewBest / confirmedBaseline）变更
        for key_cfg, label_cfg in (("confirmedNewBest", "确认采用新最优路线"), ("confirmedBaseline", "确认拍板基准路线")):
            cur_set = set(rc_cur.get(key_cfg) or [])
            prev_set = set(rc_prev.get(key_cfg) or [])
            for nm in sorted(cur_set - prev_set):
                slug = _CHAR_SLUGS.get(nm, "")
                rec_changes.append(
                    {
                        "char": nm,
                        "slug": slug,
                        "kind": "role_rec",
                        "kindLabel": "方案拍板",
                        "targetHash": f"#mine/{slug}" if slug else "#mine",
                        "summary": label_cfg,
                        "detail": "",
                    }
                )

    return rec_changes, rule_changes


def _batch_load_git_json_for_commits(commit_hashes: list[str]) -> dict[tuple[str, str], Any]:
    """用 git cat-file --batch-check 去重 OID + 单次 git cat-file --batch 读取全部唯一 JSON 对象（<30ms）。"""
    if not commit_hashes:
        return {}
    specs = [(ch, p) for ch in commit_hashes for p in _IMPACT_TRACKED_PATHS]
    check_input = ("\n".join(f"{ch}:{p}" for ch, p in specs) + "\n").encode("utf-8")
    try:
        chk = subprocess.run(
            ["git", "cat-file", "--batch-check"],
            cwd=str(ROOT),
            input=check_input,
            capture_output=True,
            check=False,
        )
    except Exception:
        return {}
    lines = chk.stdout.decode("utf-8", "replace").splitlines()
    if len(lines) != len(specs):
        return {}

    spec_to_oid: dict[tuple[str, str], str] = {}
    missing_oids: list[str] = []
    seen_missing: set[str] = set()
    for spec, line in zip(specs, lines):
        if line.endswith(" missing"):
            continue
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "blob":
            oid = parts[0]
            spec_to_oid[spec] = oid
            if oid not in _MEM_BLOB_JSON and oid not in seen_missing:
                seen_missing.add(oid)
                missing_oids.append(oid)

    if missing_oids:
        try:
            proc = subprocess.run(
                ["git", "cat-file", "--batch"],
                cwd=str(ROOT),
                input=("\n".join(missing_oids) + "\n").encode("utf-8"),
                capture_output=True,
                check=False,
            )
            raw = proc.stdout
            pos = 0
            for oid in missing_oids:
                nl = raw.find(b"\n", pos)
                if nl < 0:
                    break
                hdr = raw[pos:nl].decode("utf-8", "replace")
                pos = nl + 1
                if hdr.endswith(" missing"):
                    _MEM_BLOB_JSON[oid] = None
                    continue
                sz = int(hdr.split()[2])
                body = raw[pos : pos + sz]
                pos += sz + 1
                try:
                    _MEM_BLOB_JSON[oid] = json.loads(body.decode("utf-8"))
                except Exception:
                    _MEM_BLOB_JSON[oid] = None
        except Exception:
            pass

    return {spec: _MEM_BLOB_JSON.get(oid) for spec, oid in spec_to_oid.items()}


def _extract_release_impacts(all_releases_desc: list[dict[str, Any]], limit: int) -> dict[str, dict[str, Any]]:
    """为前 limit 个版本对比其上一版本，提取精确新增决策（decisions）、具体角色规划/建议变化（planChanges）与规则变更（ruleChanges）。"""
    window = all_releases_desc[: min(len(all_releases_desc), max(1, int(limit)) + 1)]
    if not window:
        return {}

    disk_cache: dict[str, Any] = {}
    use_disk = _cache_allowed()
    if use_disk and _IMPACT_CACHE_PATH.is_file():
        try:
            loaded = json.loads(_IMPACT_CACHE_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                disk_cache = loaded
        except Exception:
            disk_cache = {}

    results: dict[str, dict[str, Any]] = {}
    uncached_pairs: list[tuple[str, str]] = []
    needed_commits: list[str] = []
    needed_set: set[str] = set()

    count = min(len(all_releases_desc), max(1, int(limit)))
    for i in range(count):
        cur_fh = window[i]["fullHash"]
        prev_fh = window[i + 1]["fullHash"] if i + 1 < len(window) else ""
        ck = f"{cur_fh}:{prev_fh}"
        if use_disk and ck in disk_cache:
            results[cur_fh] = disk_cache[ck]
        else:
            uncached_pairs.append((cur_fh, prev_fh))
            for fh in (cur_fh, prev_fh):
                if fh and fh not in needed_set:
                    needed_set.add(fh)
                    needed_commits.append(fh)

    if uncached_pairs:
        blobs = _batch_load_git_json_for_commits(needed_commits)
        dirty = False
        for cur_fh, prev_fh in uncached_pairs:
            d_cur = blobs.get((cur_fh, "levelup/rng/decisions.json"))
            d_prev = blobs.get((prev_fh, "levelup/rng/decisions.json")) if prev_fh else None
            matched_decs: list[dict[str, str]] = []
            has_dec_blob = isinstance(d_cur, list)
            if isinstance(d_cur, list):
                prev_rules = {
                    (str((x or {}).get("scope") or ""), str((x or {}).get("rule") or ""))
                    for x in (d_prev if isinstance(d_prev, list) else [])
                    if isinstance(x, dict)
                }
                # 首版引入 decisions.json 时若一次性导入上百条历史记录，仅取最新 3 条避免刷屏
                added_raw = [
                    x
                    for x in d_cur
                    if isinstance(x, dict)
                    and (str(x.get("scope") or ""), str(x.get("rule") or "")) not in prev_rules
                ]
                if not isinstance(d_prev, list) and len(added_raw) > 5:
                    added_raw = added_raw[-3:]
                for d in added_raw:
                    matched_decs.append(
                        {
                            "scope": str(d.get("scope") or ""),
                            "rule": str(d.get("rule") or ""),
                            "where": str(d.get("where") or d.get("code") or ""),
                        }
                    )

            g_cur = blobs.get((cur_fh, "levelup/rng/tests/golden_plans.json"))
            g_prev = blobs.get((prev_fh, "levelup/rng/tests/golden_plans.json")) if prev_fh else None
            p45_cur = blobs.get((cur_fh, "levelup/rng/plan45.json"))
            p45_prev = blobs.get((prev_fh, "levelup/rng/plan45.json")) if prev_fh else None
            rc_cur = blobs.get((cur_fh, "config/route_config.json"))
            rc_prev = blobs.get((prev_fh, "config/route_config.json")) if prev_fh else None

            golden_changes = _diff_golden_plans(g_cur, g_prev)
            rec_changes, rule_changes = _diff_plan45_and_recs(p45_cur, p45_prev, rc_cur, rc_prev)
            # 排序优先级：主路线变更(replan) > Lv45上级建议(adv_plan) > 定位/拍板建议(role_rec) > 新角色(new_char) > 快照推进(snapshot)
            kind_order = {"replan": 0, "adv_plan": 1, "role_rec": 2, "new_char": 3, "snapshot": 4}
            plan_changes = sorted(
                [*golden_changes, *rec_changes],
                key=lambda x: kind_order.get(x.get("kind", ""), 9),
            )
            impact_obj = {
                "hasDecBlob": has_dec_blob,
                "decisions": matched_decs,
                "planChanges": plan_changes,
                "ruleChanges": rule_changes,
            }
            results[cur_fh] = impact_obj
            disk_cache[f"{cur_fh}:{prev_fh}"] = impact_obj
            dirty = True

        if use_disk and dirty:
            try:
                _IMPACT_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
                _IMPACT_CACHE_PATH.write_text(
                    json.dumps(disk_cache, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
            except Exception:
                pass

    return results


def build_changelog_data(limit: int = 50) -> dict[str, Any]:
    """构建结构化 SemVer 2.0.0 版本更新日志（纯本机，含 git 提交历史、逐版规划/建议变更与决策台账关联）。"""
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

    impacts_by_hash = _extract_release_impacts(all_releases, limit=max(1, int(limit)))

    used_fallback_dates: set[str] = set()
    entries: list[dict[str, Any]] = []
    cat_counts: dict[str, int] = {}
    for idx, c in enumerate(commits):
        subj = c["rawSubject"]
        cat = classify_commit_category(subj)
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        imp = impacts_by_hash.get(c["fullHash"]) or {}
        if imp.get("hasDecBlob"):
            matched_decs = list(imp.get("decisions") or [])
        else:
            matched_decs = []
            if c["date"] in dec_by_date and c["date"] not in used_fallback_dates:
                used_fallback_dates.add(c["date"])
                matched_decs = dec_by_date[c["date"]]
        plan_changes = list(imp.get("planChanges") or [])
        rule_changes = list(imp.get("ruleChanges") or [])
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
            "planChanges": plan_changes,
            "ruleChanges": rule_changes,
        }
        if c.get("mergeCommits"):
            entry_obj["mergeCommits"] = list(c["mergeCommits"])
        entries.append(entry_obj)

    latest = entries[0] if entries else {}
    return {
        "module": "changelog",
        "schemaVersion": 3,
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
