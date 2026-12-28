#!/usr/bin/env python3
"""本地结构化数据 SQL 极速查询 CLI（基于 out/data/fefw.db，优先本机结构化索引与毫秒级计时）。

用法示例：
  python3 scripts/query_db.py "SELECT name, strength_tier, growth_total FROM characters WHERE dietrich_route=1 ORDER BY growth_total DESC LIMIT 10"
  python3 scripts/query_db.py --item 铁枪 --route 迪托利希 --max-renown 9
  python3 scripts/query_db.py --char 露露蒂雅
  python3 scripts/query_db.py --material 佳兰 --profile
  python3 scripts/query_db.py --archive --profile
  python3 scripts/query_db.py --map-pin 帝都 --route dietrich --profile
  python3 scripts/query_db.py --chapter 9 --profile
  python3 scripts/query_db.py --tables
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
RNG_DIR = ROOT / "levelup" / "rng"
for p in (str(ROOT), str(RNG_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import timing  # noqa: E402
from modules.db.build_db import DEFAULT_DB_PATH, build_sqlite_db  # noqa: E402

ROUTE_ZH_TO_SLUG = {
    "迪托利希": "dietrich",
    "迪": "dietrich",
    "凯伊": "kai",
    "凯": "kai",
    "赛奥朵拉": "theodora",
    "赛": "theodora",
    "蕾达": "leda",
    "蕾": "leda",
    "救世": "salvation",
    "救世编": "salvation",
    "救世編": "salvation",
}


def _norm_route_slug(route: str) -> str:
    r = (route or "").strip()
    if not r:
        return ""
    return ROUTE_ZH_TO_SLUG.get(r, r.lower())


def _ensure_db(db_path: Path, rebuild: bool = False) -> tuple[sqlite3.Connection, float]:
    t0 = time.perf_counter()
    if rebuild or not db_path.exists():
        with timing.timed("rebuild fefw.db", module="query_db", phase="index", nature="io_disk", purpose="sqlite_index"):
            build_sqlite_db(db_path)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn, round((time.perf_counter() - t0) * 1000, 3)


def _print_rows(rows: list[sqlite3.Row], as_json: bool = False) -> None:
    if as_json:
        print(json.dumps([dict(r) for r in rows], ensure_ascii=False, indent=2))
        return
    if not rows:
        print("(0 rows)")
        return
    cols = list(rows[0].keys())
    widths = {c: max(len(c), *(len(str(r[c] if r[c] is not None else "")) for r in rows)) for c in cols}
    print(" | ".join(c.ljust(widths[c]) for c in cols))
    print("-+-".join("-" * widths[c] for c in cols))
    for r in rows:
        print(" | ".join(str(r[c] if r[c] is not None else "").ljust(widths[c]) for c in cols))


def _print_profile(timings_ms: dict[str, float]) -> None:
    print(f"[query_db profile] {json.dumps(timings_ms, ensure_ascii=False)}", file=sys.stderr)


def main() -> int:
    ap = argparse.ArgumentParser(description="万紫千红本地结构化 SQLite 极速查询工具")
    ap.add_argument("sql", nargs="?", help="直接执行的只读 SQL 语句")
    ap.add_argument("--db", default=str(DEFAULT_DB_PATH), help="SQLite 数据库路径")
    ap.add_argument("--rebuild", action="store_true", help="先重建数据库再查询")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    ap.add_argument("--profile", action="store_true", help="在 stderr 打印各阶段耗时（ms）")
    ap.add_argument("--tables", action="store_true", help="列出全部表名与行数")
    ap.add_argument("--schema", nargs="?", const="*", default=None, help="查看全部或指定表的精确列名与类型（防盲猜字段）")
    ap.add_argument("--route-diff", metavar="CHAR", help="按路线比较铁律输出指定角色的等乱数差（levelDiff + extraSeeds 全职业排列）")
    ap.add_argument("--exam", default="", help="配合 --route-diff 指定对比考试（格式 步号(1起):职业，如 2:恶棍）")
    ap.add_argument("--item", help="查入队自带该道具的角色及商店/商会来源")
    ap.add_argument("--route", default="", help="主角线过滤（如 迪托利希 / dietrich / kai / theodora / leda / salvation）")
    ap.add_argument("--max-renown", type=int, default=None, help="名声上限过滤（如 7）")
    ap.add_argument("--level", type=int, default=None, help="入队等级过滤（如 22）")
    ap.add_argument("--char", help="查指定角色的招募条件与入队装备（也可配合 --class 查看该角色转职分析）")
    ap.add_argument("--class", dest="cls_query", help="纯本机查询职业解锁条件、名声门槛、迪线第1部可用性、成长/面板/特技（配合 --char 查个人转职收益）")
    ap.add_argument("--tier", default="", help="配合 --class 过滤阶级（如 上级 / 最上级 / 中级）")
    ap.add_argument("--plan45", metavar="CHAR", help="纯本机查询角色 Lv35→45 上级路线规划（定位主推 vs 纯数值讨论 vs 他线锁定）")
    ap.add_argument("--part1-only", action="store_true", help="配合 --class / --plan45 仅显示迪线首周目第1部可用职业")
    ap.add_argument("--role-only", action="store_true", help="配合 --plan45 仅显示角色定位契合（主推/兼容）职业")
    ap.add_argument("--cls", default="", help="配合 --plan45 过滤特定职业并打印完整消耗乱数明细")
    ap.add_argument("--material", help="跨四线/五线查询采集素材点位、商会用途与迷宫获取")
    ap.add_argument("--archive", nargs="?", const="*", default=None, help="查询 P0 魔法档案与四主角路线可达性（可选名称关键词）")
    ap.add_argument("--map-pin", help="按地名/类型查询世界地图 pin（含 fireemblem.top/maps 与 fw 链接）")
    ap.add_argument("--unlock", nargs="?", const="*", default=None, help="查询地图开路/单向通道/探索显形/关卡名声/驿站网/神道之门规则（可选地名或类别关键词）")
    ap.add_argument("--chapter", help="按章节关键词（如 9 / 昆仑）查主线章节、外传与第9章每周/分趟计划")
    ap.add_argument("--part", default="", help="配合 --chapter 过滤部/篇关键词")
    ap.add_argument("--events", nargs="?", const="*", default=None, help="纯本机查询统一乱数变更日志 rng_events（可选角色名关键词，如 艾丝梅拉尔达）")
    ap.add_argument("--profile-id", default="", help="配合 --events 过滤多用户档案 profile_id（默认查全部）")
    ap.add_argument("--event-type", default="", help="配合 --events 过滤事件类型（level_up / exam / skip / change_class / skill_update）")
    args = ap.parse_args()

    t_start = time.perf_counter()
    if args.route_diff:
        import compare as C
        from modules.route.objective import DEFAULT_TIER_POLICIES
        from modules.route.two_stage_planner import prepare_goal_first_planner, simulate_fixed_exams

        t_sql0 = time.perf_counter()
        char_name = args.route_diff
        p_c, t_c = prepare_goal_first_planner(char_name)
        ev0 = simulate_fixed_exams(p_c, {}, DEFAULT_TIER_POLICIES[t_c], ())
        out_diff: dict[str, Any] = {
            "char": char_name,
            "tier": t_c,
            "fromLevel": p_c.level,
            "seeds": p_c.n_seeds,
            "zeroExam": {
                "score": ev0.breakdown.pure_stat_score if ev0 else None,
                "gold": ev0.breakdown.gold if ev0 else None,
                "actions": [list(a) for a in (ev0.actions if ev0 else ())],
            },
        }
        if args.exam and ":" in args.exam and ev0 is not None:
            st_s, cls_name = args.exam.split(":", 1)
            st_idx = max(0, int(st_s) - 1)
            ev_alt = simulate_fixed_exams(p_c, {st_idx: cls_name}, DEFAULT_TIER_POLICIES[t_c], (cls_name,))
            if ev_alt is not None:
                sd = C.seed_diff(p_c, ev_alt.actions, ev0.actions)
                cf = C.comparison_fields(p_c, ev_alt.actions, ev0.actions, f"第{st_idx+1}步考{cls_name}", "0考试基准")
                out_diff["compare"] = {
                    "altScore": ev_alt.breakdown.pure_stat_score,
                    "altGold": ev_alt.breakdown.gold,
                    "statDiff": sd["total"],
                    **cf,
                }
        t_fmt0 = time.perf_counter()
        if args.json:
            print(json.dumps(out_diff, ensure_ascii=False, indent=2))
        else:
            print(f"=== {char_name}（{t_c}｜起点 Lv{p_c.level}｜同 {p_c.n_seeds} 颗乱数）===")
            print(f"0 考试基准：加权分 {out_diff['zeroExam']['score']} | 手形 {out_diff['zeroExam']['gold']}G")
            if "compare" in out_diff:
                cmp = out_diff["compare"]
                print(f"对比 {args.exam}：加权分 {cmp['altScore']} | 手形 {cmp['altGold']}G | levelDiff={cmp['levelDiff']} (Lv{cmp['endA']} vs Lv{cmp['endB']})")
                print(f"能力差：{cmp['statDiff']}")
                for ex in cmp.get("extraSeeds") or []:
                    print("  •", ex["line"])
                    for grp in ex.get("groups") or []:
                        print(f"      - {grp['pts']}点/{grp['w']}分（{' '.join(grp['stats'])}）：{'/'.join(grp['classes'])}")
        if args.profile:
            _print_profile({"open_db_ms": 0.0, "sql_exec_ms": round((t_fmt0 - t_sql0) * 1000, 3), "format_ms": round((time.perf_counter() - t_fmt0) * 1000, 3), "total_ms": round((time.perf_counter() - t_start) * 1000, 3)})
        return 0

    conn, open_ms = _ensure_db(Path(args.db), rebuild=args.rebuild)
    t_sql0 = time.perf_counter()
    payload_out: dict[str, Any] = {}

    def finish(t_fmt0: float) -> int:
        total_ms = round((time.perf_counter() - t_start) * 1000, 3)
        sql_ms = round((t_fmt0 - t_sql0) * 1000, 3)
        fmt_ms = round((time.perf_counter() - t_fmt0) * 1000, 3)
        if args.profile:
            _print_profile({"open_db_ms": open_ms, "sql_exec_ms": sql_ms, "format_ms": fmt_ms, "total_ms": total_ms})
        return 0

    with timing.timed("sql query", module="query_db", phase="query", nature="compute_query", purpose="local_sql_lookup"):
        if args.schema is not None:
            tbls = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
            if args.schema != "*":
                kw = args.schema.lower()
                tbls = [t for t in tbls if kw in t.lower()]
            schema_out = []
            for t in tbls:
                cnt = conn.execute(f"SELECT COUNT(*) FROM [{t}]").fetchone()[0]
                cols = [{"name": r[1], "type": r[2]} for r in conn.execute(f"PRAGMA table_info([{t}])").fetchall()]
                schema_out.append({"table": t, "rows": cnt, "columns": cols})
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps(schema_out, ensure_ascii=False, indent=2))
            else:
                for it in schema_out:
                    c_str = ", ".join(f"{c['name']}:{c['type']}" for c in it["columns"])
                    print(f"{it['table']} ({it['rows']} rows): {c_str}")
            return finish(t_fmt0)

        if args.tables:
            tbls = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
            rows = []
            for t in tbls:
                cnt = conn.execute(f"SELECT COUNT(*) FROM [{t}]").fetchone()[0]
                rows.append({"table": t, "rows": cnt})
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps(rows, ensure_ascii=False, indent=2))
            else:
                for r in rows:
                    print(f"{r['table']:<28} {r['rows']:>6}")
            return finish(t_fmt0)

        if args.sql:
            rows = conn.execute(args.sql).fetchall()
            t_fmt0 = time.perf_counter()
            _print_rows(rows, as_json=args.json)
            return finish(t_fmt0)

        if args.item:
            route_zh = args.route or "迪托利希"
            clauses = ["e.item_name LIKE ?"]
            params: list[object] = [f"%{args.item}%"]
            if route_zh:
                clauses.append("r.route = ?")
                params.append(route_zh)
            if args.max_renown is not None:
                clauses.append("(r.renown IS NULL OR r.renown <= ?)")
                params.append(args.max_renown)
            if args.level is not None:
                clauses.append("e.min_lv <= ? AND e.max_lv >= ?")
                params.extend([args.level, args.level])
            sql = f"""
                SELECT c.name AS 角色, c.recruited AS 已招, r.status AS 状态,
                       r.renown AS 名声, r.support AS 支援,
                       GROUP_CONCAT(DISTINCT e.item_name || '(Lv' || e.min_lv || '-' || e.max_lv || ')') AS 入队携带,
                       r.condition AS 招募条件
                FROM character_join_equipment e
                JOIN characters c ON c.name = e.char_name
                LEFT JOIN character_recruitment r ON r.char_name = c.name
                WHERE {' AND '.join(clauses)}
                GROUP BY c.name, r.route
                ORDER BY c.recruited DESC, COALESCE(r.renown, 0), c.name
            """
            rows = conn.execute(sql, params).fetchall()
            shop_rows = conn.execute(
                "SELECT town_cn AS 城镇, item_cn AS 物品, price AS 价格, stock AS 库存, note AS 备注 FROM town_shop_items WHERE item_cn LIKE ? ORDER BY price",
                (f"%{args.item}%",),
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({"join": [dict(r) for r in rows], "shops": [dict(r) for r in shop_rows]}, ensure_ascii=False, indent=2))
            else:
                print(f"=== 入队自带「{args.item}」（路线：{route_zh}）===")
                _print_rows(rows)
                if shop_rows:
                    print(f"\n=== 城镇商店售卖「{args.item}」===")
                    _print_rows(shop_rows)
            return finish(t_fmt0)

        if args.cls_query:
            kw = args.cls_query.strip()
            clauses = ["(name LIKE ? OR en_name LIKE ? OR unlock LIKE ? OR requirement LIKE ? OR mastery LIKE ?)"]
            params = [f"%{kw}%", f"%{kw}%", f"%{kw}%", f"%{kw}%", f"%{kw}%"]
            if args.tier:
                clauses.append("tier = ?")
                params.append(args.tier.strip())
            if args.part1_only:
                clauses.append("is_dietrich_part1 = 1")
            cls_rows = conn.execute(
                f"""SELECT name, en_name, tier, family, unit_type, move, requirement, renown_req, unlock,
                           dietrich_part1_group, dietrich_part1_label, is_dietrich_part1,
                           usable_skills_json, innate_json, mastery, mastery_effect,
                           growth_json, growth_total, base_stats_json, min_stats_json
                    FROM classes
                    WHERE {' AND '.join(clauses)}
                    ORDER BY CASE WHEN name = ? THEN 0 ELSE 1 END, is_dietrich_part1 DESC, tier, name""",
                [*params, kw],
            ).fetchall()
            char_match: list[dict[str, Any]] = []
            rc_renown = None
            rc_path = ROOT / "config" / "route_config.json"
            if rc_path.is_file():
                rc_renown = json.loads(rc_path.read_text(encoding="utf-8")).get("renown")
            if args.char and cls_rows:
                cls_names = [r["name"] for r in cls_rows]
                qmarks = ",".join("?" for _ in cls_names)
                c_rows = conn.execute(
                    f"SELECT * FROM plan45_candidates WHERE char_name = ? AND cls_name IN ({qmarks})",
                    [args.char, *cls_names],
                ).fetchall()
                p45_raw = json.loads((ROOT / "levelup" / "rng" / "plan45.json").read_text(encoding="utf-8")) if (ROOT / "levelup" / "rng" / "plan45.json").is_file() else {}
                fa_cands = {
                    x["cls"]: x for x in (((p45_raw.get(args.char) or {}).get("futureAdv") or {}).get("candidates") or [])
                }
                for cr in c_rows:
                    item = dict(cr)
                    raw_c = fa_cands.get(cr["cls_name"]) or {}
                    item["earlyExtraSeeds"] = ((raw_c.get("earlyExam") or {}).get("diffVsSkip") or {}).get("extraSeeds") or []
                    item["bestExtraSeeds"] = ((raw_c.get("bestExam") or {}).get("diffVsNoExam") or {}).get("extraSeeds") or []
                    char_match.append(item)
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({
                    "currentRenown": rc_renown,
                    "classes": [dict(r) for r in cls_rows],
                    "charPlan45": char_match,
                }, ensure_ascii=False, indent=2))
            else:
                print(f"=== 职业纯本机查询「{kw}」（当前实机名声 Lv{rc_renown}）===")
                for r in cls_rows:
                    print(
                        f"• {r['name']} ({r['en_name']}) [{r['tier']} · {r['family']} · {r['unit_type']} · 移{r['move']}]\n"
                        f"  迪线第1部可用性：{r['dietrich_part1_label']}（is_part1={r['is_dietrich_part1']}）\n"
                        f"  转职要求：{r['requirement'] or '—'} | 额外解锁：{r['unlock'] or '无（名声达标即开放）'}\n"
                        f"  可用武器：{r['usable_skills_json']} | 固有：{r['innate_json']} | 精通：{r['mastery']}（{r['mastery_effect'] or '—'}）\n"
                        f"  成长修正({r['growth_total']}%)：{r['growth_json']}\n"
                        f"  基础补正：{r['base_stats_json']}"
                    )
                if char_match:
                    print(f"\n=== 角色「{args.char}」Lv35→45 等乱数实测 ===")
                    for m in char_match:
                        print(
                            f"• {m['cls_name']} [{m['role_fit_label']}] | 训练 {m['train_ranks']} 段 {m['train_need_json']}\n"
                            f"  早转 Lv{m['early_lv']}(S+{m['early_step']} 判{m['early_roll']}%)：{m['early_pts']}点/{m['early_total']}分（vs 1跳 {m['early_vs_skip_w']:+d}分/{m['early_vs_skip_pts']:+d}点 {m['early_vs_skip_stat_diff']}；vs 0考 levelDiff={m['early_vs_no_exam_level_diff']} {m['early_vs_no_exam_w']:+d}分）\n"
                            f"  最佳 Lv{m['best_lv']}(S+{m['best_step']} 判{m['best_roll']}%)：{m['best_pts']}点/{m['best_total']}分（vs 1跳 {m['best_vs_skip_w']:+d}分）| 面板 {m['base_stats_diff']}"
                        )
            return finish(t_fmt0)

        if args.plan45:
            ch_nm = args.plan45.strip()
            sum_row = conn.execute("SELECT * FROM plan45_summary WHERE char_name = ?", (ch_nm,)).fetchone()
            clauses = ["char_name = ?"]
            params = [ch_nm]
            if args.part1_only:
                clauses.append("is_part1_dietrich = 1")
            if args.role_only:
                clauses.append("role_fit IN ('role_primary', 'role_fit')")
            if args.cls:
                clauses.append("cls_name LIKE ?")
                params.append(f"%{args.cls.strip()}%")
            cand_rows = conn.execute(
                f"""SELECT cls_name AS 职业, role_fit_label AS 定位契合, avail_label AS 第1部可用性,
                           train_ranks AS 训段, early_lv AS 早转Lv, early_pts AS 早点, early_total AS 早分,
                           early_vs_skip_w AS 早vs1跳, best_lv AS 佳转Lv, best_total AS 佳分,
                           base_stats_diff AS 面板补正, mastery AS 精通
                    FROM plan45_candidates
                    WHERE {' AND '.join(clauses)}
                    ORDER BY CASE role_fit
                        WHEN 'role_primary' THEN 0
                        WHEN 'role_fit' THEN 1
                        WHEN 'stat_only' THEN 2
                        WHEN 'other_part1' THEN 3
                        WHEN 'later_role' THEN 4
                        ELSE 5 END, early_total DESC, train_ranks ASC""",
                params,
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({
                    "summary": dict(sum_row) if sum_row else None,
                    "candidates": [dict(r) for r in cand_rows],
                }, ensure_ascii=False, indent=2))
            else:
                if sum_row:
                    adv_disp = (
                        f"{sum_row['adv_exam']}@Lv{sum_row['adv_lv']}"
                        if sum_row["adv_exam"] and sum_row["adv_lv"]
                        else (sum_row["adv_exam"] or "无")
                    )
                    print(
                        f"=== {ch_nm} Lv35→45 上级路线规划（纯本机 SQLite）===\n"
                        f"定位：{sum_row['intended_role']}\n"
                        f"Lv45 主路线：{sum_row['pts']}点/{sum_row['total']}分 | 上级={adv_disp} | 第1部定位主推={sum_row['primary_part1_json']} | 纯数值讨论={sum_row['stat_only_notable_json']}\n"
                        f"契合说明：{sum_row['rationale']}\n"
                        f"数值讨论：{sum_row['stat_discussion_note']}\n"
                        f"基准：0考 {sum_row['no_exam_pts']}点/{sum_row['no_exam_total']}分 | 1跳 {sum_row['one_skip_pts']}点/{sum_row['one_skip_total']}分\n"
                    )
                _print_rows(cand_rows)
            return finish(t_fmt0)

        if args.char:
            r_rows = conn.execute(
                "SELECT route AS 路线, status AS 状态, renown AS 名声, support AS 支援, difficulty AS 难度, chapter AS 章节, condition AS 条件 FROM character_recruitment WHERE char_name = ?",
                (args.char,),
            ).fetchall()
            q_rows = conn.execute(
                "SELECT step AS 步, title AS 任务名, kind AS 类型, battle_label AS 战斗, routes AS 路线, accept_at AS 接取, objective AS 目标, deadline AS 期限, destinations_json AS 地点JSON FROM character_recruit_quests WHERE char_name = ? ORDER BY step",
                (args.char,),
            ).fetchall()
            e_rows = conn.execute(
                "SELECT item_name AS 装备, MIN(min_lv) AS 起始Lv, MAX(max_lv) AS 最高Lv FROM character_join_equipment WHERE char_name = ? GROUP BY item_name ORDER BY MIN(min_lv)",
                (args.char,),
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({
                    "recruitment": [dict(r) for r in r_rows],
                    "recruitQuests": [dict(r) for r in q_rows],
                    "equipment": [dict(r) for r in e_rows],
                }, ensure_ascii=False, indent=2))
            else:
                print(f"=== 角色「{args.char}」四线招募 ===")
                _print_rows(r_rows)
                if q_rows:
                    print(f"\n=== 角色「{args.char}」招募相关任务详情 ===")
                    _print_rows(q_rows)
                print(f"\n=== 角色「{args.char}」入队自带装备 ===")
                _print_rows(e_rows)
            return finish(t_fmt0)

        if args.material:
            slug = _norm_route_slug(args.route)
            m_sql = """
                SELECT m.route AS 路线, COUNT(DISTINCT m.pin_key) AS 点位数,
                       GROUP_CONCAT(DISTINCT m.pin_name || '(' || COALESCE(m.pin_type, m.source_kind) || ')') AS 点位
                FROM world_map_materials m
                WHERE m.material_zh LIKE ?
            """
            m_params: list[object] = [f"%{args.material}%"]
            if slug:
                m_sql += " AND m.route = ?"
                m_params.append(slug)
            m_sql += " GROUP BY m.route ORDER BY m.route"
            mat_rows = conn.execute(m_sql, m_params).fetchall()
            barter_rows = conn.execute(
                "SELECT item_cn AS 兑换物, item_type AS 类型, cost AS 所需素材, location AS 地点, chapter AS 可换章节, hero_badge AS 可换主角, done AS 已换, note AS 备注 FROM barter_items WHERE cost LIKE ? OR item_cn LIKE ?",
                (f"%{args.material}%", f"%{args.material}%"),
            ).fetchall()
            chest_rows = conn.execute(
                "SELECT place AS 迷宫, part AS 部, lv AS 推荐Lv, item_name AS 物品, is_rare AS 稀有, is_archive AS 档案 FROM dungeon_chests WHERE item_name LIKE ?",
                (f"%{args.material}%",),
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({"materials": [dict(r) for r in mat_rows], "barter": [dict(r) for r in barter_rows], "dungeons": [dict(r) for r in chest_rows]}, ensure_ascii=False, indent=2))
            else:
                print(f"=== 素材「{args.material}」分线地图产出 ===")
                _print_rows(mat_rows)
                if barter_rows:
                    print(f"\n=== 范达尔商会关联「{args.material}」===")
                    _print_rows(barter_rows)
                if chest_rows:
                    print(f"\n=== 迷宫宝箱包含「{args.material}」===")
                    _print_rows(chest_rows)
            return finish(t_fmt0)

        if args.archive is not None:
            kw = "" if args.archive == "*" else args.archive
            arch_rows = conn.execute(
                """SELECT id, name AS 档案, tier AS 评级, spell AS 习得魔法, barter_place AS 商会地点,
                          barter_cost AS 商会消耗, dungeon_place AS 迷宫, dungeon_part AS 部, dungeon_lv AS Lv,
                          dietrich_ok AS 迪, kai_ok AS 凯, theodora_ok AS 赛, leda_ok AS 蕾, wiki_url AS 链接
                   FROM archives_guide
                   WHERE name LIKE ? OR spell LIKE ? OR id LIKE ?
                   ORDER BY rowid""",
                (f"%{kw}%", f"%{kw}%", f"%{kw}%"),
            ).fetchall()
            chest_rows = conn.execute(
                "SELECT place AS 迷宫, part AS 部, lv AS Lv, item_name AS 物品 FROM dungeon_chests WHERE is_archive=1 ORDER BY part, lv"
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({"archives": [dict(r) for r in arch_rows], "dungeonChests": [dict(r) for r in chest_rows]}, ensure_ascii=False, indent=2))
            else:
                print("=== P0 全魔法档案与四主角路线可达性 ===")
                _print_rows(arch_rows)
                print("\n=== 迷宫档案宝箱位置 ===")
                _print_rows(chest_rows)
            return finish(t_fmt0)

        if args.map_pin:
            slug = _norm_route_slug(args.route)
            clauses = ["(name_zh LIKE ? OR pin_type LIKE ? OR desc LIKE ?)"]
            params = [f"%{args.map_pin}%", f"%{args.map_pin}%", f"%{args.map_pin}%"]
            if slug:
                clauses.append("route = ?")
                params.append(slug)
            pin_rows = conn.execute(
                f"""SELECT source AS 来源, route AS 路线, pin_id AS PinID, name_zh AS 地点, pin_type AS 类型,
                           lv AS Lv, region AS 方位, fetop_key AS FetopKey, fetop_url AS Fetop地图链接, fw_url AS FW地图链接
                    FROM world_map_pins
                    WHERE {' AND '.join(clauses)}
                    ORDER BY CASE source WHEN 'fetop' THEN 0 ELSE 1 END, route, name_zh
                    LIMIT 40""",
                params,
            ).fetchall()
            t_fmt0 = time.perf_counter()
            _print_rows(pin_rows, as_json=args.json)
            return finish(t_fmt0)

        if args.unlock is not None:
            kw = "" if args.unlock == "*" else args.unlock.strip()
            like = f"%{kw}%"
            rule_rows = conn.execute(
                """SELECT id, target_name AS 地点, category AS 类型, prereq_renown AS 名声,
                          first_visit_from AS 首次起点, first_visit_path AS 首次走法,
                          opens_connection AS 打通连接, pitfall AS 避坑提示
                   FROM map_unlock_rules
                   WHERE target_name LIKE ? OR target_jp LIKE ? OR category LIKE ?
                         OR first_visit_from LIKE ? OR first_visit_path LIKE ?
                         OR opens_connection LIKE ? OR pitfall LIKE ?
                   ORDER BY rowid""",
                (like, like, like, like, like, like, like),
            ).fetchall()
            cp_rows = conn.execute(
                """SELECT name AS 关卡, name_jp AS 日文, renown_req AS 名声, unlock_type AS 类型,
                          region AS 区域, routes_json AS 路线, note AS 说明
                   FROM map_checkpoints
                   WHERE name LIKE ? OR name_jp LIKE ? OR region LIKE ? OR note LIKE ?
                   ORDER BY COALESCE(renown_req, 99), name""",
                (like, like, like, like),
            ).fetchall()
            st_rows = conn.execute(
                """SELECT name AS 车站, network AS 线网, destinations_json AS 可直达站, unlock_note AS 说明
                   FROM map_stations
                   WHERE name LIKE ? OR network LIKE ? OR destinations_json LIKE ? OR unlock_note LIKE ?
                   ORDER BY network, name""",
                (like, like, like, like),
            ).fetchall()
            sg_rows = conn.execute(
                """SELECT name AS 神殿, p1_route AS 第1部专属, p1_chapter AS 解锁章, p3_unlock AS 第3部解锁, note AS 说明
                   FROM map_shrine_gates
                   WHERE name LIKE ? OR p1_route LIKE ? OR note LIKE ?
                   ORDER BY rowid""",
                (like, like, like),
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({
                    "unlockRules": [dict(r) for r in rule_rows],
                    "checkpoints": [dict(r) for r in cp_rows],
                    "stations": [dict(r) for r in st_rows],
                    "shrineGates": [dict(r) for r in sg_rows],
                }, ensure_ascii=False, indent=2))
            else:
                if rule_rows:
                    print(f"=== 地图开路/特殊连接规则（匹配「{kw or '全部'}」：{len(rule_rows)} 条）===")
                    _print_rows(rule_rows)
                if cp_rows:
                    print(f"\n=== 关卡名声要求（匹配「{kw or '全部'}」：{len(cp_rows)} 座）===")
                    _print_rows(cp_rows)
                if st_rows:
                    print(f"\n=== 合乘马车站网（匹配「{kw or '全部'}」：{len(st_rows)} 座）===")
                    _print_rows(st_rows)
                if sg_rows:
                    print(f"\n=== 神道之门（匹配「{kw or '全部'}」：{len(sg_rows)} 座）===")
                    _print_rows(sg_rows)
                if not (rule_rows or cp_rows or st_rows or sg_rows):
                    print("(0 rows)")
            return finish(t_fmt0)

        if args.chapter:
            ch_kw = args.chapter.strip()
            ch_alt = ch_kw.lstrip("第").rstrip("章")
            clauses = [
                "(chapter_title LIKE ? OR part_title LIKE ? OR battle LIKE ? OR phases_json LIKE ? OR chapter_title = ?)"
            ]
            params = [f"%{ch_kw}%", f"%{ch_kw}%", f"%{ch_kw}%", f"%{ch_kw}%", f"{ch_alt}章"]
            if ch_alt and ch_alt != ch_kw:
                clauses[0] = "(chapter_title LIKE ? OR part_title LIKE ? OR battle LIKE ? OR phases_json LIKE ? OR chapter_title LIKE ?)"
                params[4] = f"%{ch_alt}章%"
            if args.part:
                clauses.append("(part_key LIKE ? OR part_title LIKE ?)")
                params.extend([f"%{args.part}%", f"%{args.part}%"])
            st_rows = conn.execute(
                f"SELECT part_title AS 篇章, chapter_title AS 章节, free_turns AS 自由回合, battle AS 主线战, phase_count AS 阶段数 FROM story_chapters WHERE {' AND '.join(clauses)} ORDER BY rowid",
                params,
            ).fetchall()
            trip_rows = conn.execute(
                "SELECT trip_order AS 序号, badge AS 趟次, title AS 路线标题, est_turns AS 回合, depart_date AS 出发, return_by_date AS 回城, weekly_cycle AS 周排期 FROM chapter_plan_trips ORDER BY trip_order"
            ).fetchall()
            wk_rows = conn.execute(
                "SELECT week_label AS 周次, date_span AS 日期范围, hub_window AS 回城枢纽, depart_window AS 出发窗, return_window AS 回城窗, focus AS 重点 FROM chapter_weekly_cycles ORDER BY rowid"
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps({
                    "storyChapters": [dict(r) for r in st_rows],
                    "chapterTrips": [dict(r) for r in trip_rows],
                    "weeklyCycles": [dict(r) for r in wk_rows],
                }, ensure_ascii=False, indent=2))
            else:
                print(f"=== 剧情章节元数据匹配「{args.chapter}」===")
                _print_rows(st_rows)
                print("\n=== 第 9 章迪线分趟次实操计划 ===")
                _print_rows(trip_rows)
                print("\n=== 第 9 章每周六/周日半价 & 13 天周六回城排期 ===")
                _print_rows(wk_rows)
            return finish(t_fmt0)

        if args.events is not None:
            conds = ["1=1"]
            params: list[Any] = []
            if args.events and args.events != "*":
                conds.append("(char_name LIKE ? OR slug LIKE ?)")
                params.extend([f"%{args.events}%", f"%{args.events}%"])
            if args.profile_id:
                conds.append("profile_id = ?")
                params.append(args.profile_id)
            if args.event_type:
                conds.append("event_type = ?")
                params.append(args.event_type)
            where_sql = " AND ".join(conds)
            rows = conn.execute(
                f"""SELECT profile_id, char_name, seq, event_type, source, consumes_seed,
                           seed_before, seed_after, roll, level_before, level_after,
                           class_before, class_after, exam_target, gains_json, step_key, note
                    FROM rng_events
                    WHERE {where_sql}
                    ORDER BY profile_id, char_name, seq""",
                params,
            ).fetchall()
            t_fmt0 = time.perf_counter()
            if args.json:
                print(json.dumps([dict(r) for r in rows], ensure_ascii=False, indent=2))
            else:
                print(f"=== 统一乱数变更日志 rng_events（匹配 {len(rows)} 条）===")
                _print_rows(rows)
            return finish(t_fmt0)

    ap.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
