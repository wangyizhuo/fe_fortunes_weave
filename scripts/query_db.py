#!/usr/bin/env python3
"""本地结构化数据 SQL 极速查询 CLI（基于 out/data/fefw.db）。

用法示例：
  # 1) 直接执行任意只读 SQL
  python3 scripts/query_db.py "SELECT name, strength_tier, growth_total FROM characters WHERE dietrich_route=1 ORDER BY growth_total DESC LIMIT 10"

  # 2) 按入队携带装备 + 路线 + 名声上限查询（如：迪线名声≤7谁入队自带铁枪）
  python3 scripts/query_db.py --item 铁枪 --route 迪托利希 --max-renown 9

  # 3) 按角色名查完整招募/入队装备/技能
  python3 scripts/query_db.py --char 露露蒂雅
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from modules.db.build_db import DEFAULT_DB_PATH, build_sqlite_db


def _ensure_db(db_path: Path, rebuild: bool = False) -> sqlite3.Connection:
    if rebuild or not db_path.exists():
        build_sqlite_db(db_path)
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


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


def main() -> int:
    ap = argparse.ArgumentParser(description="万紫千红本地结构化 SQLite 极速查询工具")
    ap.add_argument("sql", nargs="?", help="直接执行的只读 SQL 语句")
    ap.add_argument("--db", default=str(DEFAULT_DB_PATH), help="SQLite 数据库路径")
    ap.add_argument("--rebuild", action="store_true", help="先重建数据库再查询")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    ap.add_argument("--item", help="查入队自带该道具的角色及商店/商会来源")
    ap.add_argument("--route", default="迪托利希", help="主角线过滤（默认 迪托利希）")
    ap.add_argument("--max-renown", type=int, default=None, help="名声上限过滤（如 7）")
    ap.add_argument("--level", type=int, default=None, help="入队等级过滤（如 22）")
    ap.add_argument("--char", help="查指定角色的招募条件与入队装备")
    args = ap.parse_args()

    conn = _ensure_db(Path(args.db), rebuild=args.rebuild)

    if args.sql:
        rows = conn.execute(args.sql).fetchall()
        _print_rows(rows, as_json=args.json)
        return 0

    if args.item:
        clauses = ["e.item_name LIKE ?"]
        params: list[object] = [f"%{args.item}%"]
        if args.route:
            clauses.append("r.route = ?")
            params.append(args.route)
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
        print(f"=== 入队自带「{args.item}」（路线：{args.route}）===")
        _print_rows(rows, as_json=args.json)
        shop_rows = conn.execute(
            "SELECT town_cn AS 城镇, item_cn AS 物品, price AS 价格, stock AS 库存, note AS 备注 FROM town_shop_items WHERE item_cn LIKE ? ORDER BY price",
            (f"%{args.item}%",),
        ).fetchall()
        if shop_rows:
            print(f"\n=== 城镇商店售卖「{args.item}」===")
            _print_rows(shop_rows, as_json=args.json)
        return 0

    if args.char:
        print(f"=== 角色「{args.char}」四线招募 ===")
        r_rows = conn.execute(
            "SELECT route AS 路线, status AS 状态, renown AS 名声, support AS 支援, difficulty AS 难度, chapter AS 章节, condition AS 条件 FROM character_recruitment WHERE char_name = ?",
            (args.char,),
        ).fetchall()
        _print_rows(r_rows, as_json=args.json)
        print(f"\n=== 角色「{args.char}」入队自带装备 ===")
        e_rows = conn.execute(
            "SELECT item_name AS 装备, MIN(min_lv) AS 起始Lv, MAX(max_lv) AS 最高Lv FROM character_join_equipment WHERE char_name = ? GROUP BY item_name ORDER BY MIN(min_lv)",
            (args.char,),
        ).fetchall()
        _print_rows(e_rows, as_json=args.json)
        return 0

    ap.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
