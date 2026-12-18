"""构建本地结构化 SQLite 数据库（out/data/fefw.db），支持对角色、招募、入队装备、技能、职业、商店、以物易物与支线进行毫秒级 SQL 检索。"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DB_PATH = ROOT / "out" / "data" / "fefw.db"


def _load_json(path: Path) -> Any:
    if not path.exists():
        return None
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


SCHEMA_SQL = """
PRAGMA journal_mode = OFF;
PRAGMA synchronous = OFF;

DROP TABLE IF EXISTS characters;
DROP TABLE IF EXISTS character_recruitment;
DROP TABLE IF EXISTS character_join_equipment;
DROP TABLE IF EXISTS character_skills;
DROP TABLE IF EXISTS skills;
DROP TABLE IF EXISTS classes;
DROP TABLE IF EXISTS town_shop_items;
DROP TABLE IF EXISTS barter_items;
DROP TABLE IF EXISTS sidequests;

CREATE TABLE characters (
    name TEXT PRIMARY KEY,
    en_name TEXT,
    pid TEXT,
    faction TEXT,
    start_class TEXT,
    strength_tier TEXT,
    pser_tier TEXT,
    role TEXT,
    default_priority TEXT,
    dietrich_priority TEXT,
    recruited INTEGER,
    dietrich_route INTEGER,
    mount_restricted INTEGER,
    hp INTEGER, str INTEGER, mag INTEGER, spd INTEGER, dex INTEGER,
    def INTEGER, res INTEGER, lck INTEGER, cha INTEGER,
    growth_total INTEGER,
    personal_skill TEXT,
    personal_skill_text TEXT,
    recruit_note TEXT
);

CREATE TABLE character_recruitment (
    char_name TEXT NOT NULL,
    route TEXT NOT NULL,
    status TEXT,
    recruitable INTEGER,
    is_auto INTEGER,
    renown INTEGER,
    support INTEGER,
    difficulty TEXT,
    chapter TEXT,
    joining TEXT,
    condition TEXT,
    quest TEXT,
    negotiation TEXT,
    time_limit TEXT,
    PRIMARY KEY (char_name, route)
);
CREATE INDEX idx_rec_route_renown ON character_recruitment (route, recruitable, renown);

CREATE TABLE character_join_equipment (
    char_name TEXT NOT NULL,
    min_lv INTEGER NOT NULL,
    max_lv INTEGER NOT NULL,
    job TEXT,
    item_name TEXT NOT NULL
);
CREATE INDEX idx_join_eq_item ON character_join_equipment (item_name);
CREATE INDEX idx_join_eq_char ON character_join_equipment (char_name, min_lv, max_lv);

CREATE TABLE character_skills (
    char_name TEXT NOT NULL,
    discipline TEXT NOT NULL,
    rank TEXT,
    skill_name TEXT NOT NULL,
    category TEXT,
    rating TEXT,
    scope TEXT,
    is_universal INTEGER
);
CREATE INDEX idx_char_sk_name ON character_skills (char_name, discipline);
CREATE INDEX idx_char_sk_skill ON character_skills (skill_name);

CREATE TABLE skills (
    name TEXT PRIMARY KEY,
    en_name TEXT,
    category TEXT,
    discipline TEXT,
    rating TEXT,
    scope TEXT,
    scope_label TEXT,
    owner_count INTEGER,
    unit_types TEXT,
    effect TEXT,
    review TEXT
);
CREATE INDEX idx_skills_scope_rating ON skills (scope, rating);

CREATE TABLE classes (
    name TEXT PRIMARY KEY,
    en_name TEXT,
    tier TEXT,
    family TEXT,
    mastery TEXT,
    growth_total INTEGER,
    min_total INTEGER
);

CREATE TABLE town_shop_items (
    town_cn TEXT NOT NULL,
    town_en TEXT,
    category TEXT,
    item_cn TEXT NOT NULL,
    item_en TEXT,
    price INTEGER,
    stock TEXT,
    note TEXT
);
CREATE INDEX idx_shop_item ON town_shop_items (item_cn);

CREATE TABLE barter_items (
    item_cn TEXT NOT NULL,
    item_en TEXT,
    item_type TEXT,
    cost TEXT,
    location TEXT,
    done INTEGER,
    note TEXT
);
CREATE INDEX idx_barter_item ON barter_items (item_cn);

CREATE TABLE sidequests (
    id TEXT PRIMARY KEY,
    title TEXT,
    part TEXT,
    chapter TEXT,
    route TEXT,
    giver TEXT,
    location TEXT,
    deadline TEXT,
    reward TEXT,
    done INTEGER
);
"""


def build_sqlite_db(db_path: Path = DEFAULT_DB_PATH) -> dict[str, int]:
    """将全站结构化数据汇总写入 SQLite 数据库，返回各表行数统计。"""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = db_path.with_suffix(".db.tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    conn = sqlite3.connect(str(tmp_path))
    cur = conn.cursor()
    cur.executescript(SCHEMA_SQL)

    data_dir = db_path.parent
    skills_data = _load_json(data_dir / "skills.json") or _load_json(ROOT / "out" / "data" / "skills.json") or {}
    fetop_data = _load_json(ROOT / "config" / "fireemblem_top_recruitment.json") or {}
    classes_data = _load_json(data_dir / "classes.json") or _load_json(ROOT / "out" / "data" / "classes.json") or {}
    items_data = _load_json(data_dir / "items.json") or _load_json(ROOT / "out" / "data" / "items.json") or {}
    sidequests_data = _load_json(ROOT / "config" / "sidequests_data.json") or {}

    # 1. characters + character_skills + character_recruitment + character_join_equipment
    seen_chars: set[str] = set()
    for ch in skills_data.get("characters") or []:
        name = ch.get("name") or ""
        if not name:
            continue
        seen_chars.add(name)
        g = ch.get("growth") or {}
        ps = ch.get("personalSkill") or {}
        cur.execute(
            """INSERT INTO characters VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                name,
                ch.get("enName") or "",
                ch.get("pid") or "",
                ch.get("faction") or "",
                ch.get("startClass") or "",
                ch.get("strengthTier") or "",
                ch.get("pserTier") or "",
                ch.get("role") or "",
                ch.get("defaultPriority") or "",
                ch.get("dietrichPriority") or "",
                1 if ch.get("recruited") else 0,
                1 if ch.get("dietrichRoute") else 0,
                1 if ch.get("mountRestricted") else 0,
                int(g.get("hp") or 0),
                int(g.get("str") or 0),
                int(g.get("mag") or 0),
                int(g.get("spd") or 0),
                int(g.get("dex") or 0),
                int(g.get("def") or 0),
                int(g.get("res") or 0),
                int(g.get("lck") or 0),
                int(g.get("cha") or 0),
                int(ch.get("growthTotal") or 0),
                ps.get("name") or "",
                ps.get("text") or "",
                ch.get("recruitNote") or "",
            ),
        )
        for disc, lst in (ch.get("matrix") or {}).items():
            for it in lst or []:
                cur.execute(
                    "INSERT INTO character_skills VALUES (?,?,?,?,?,?,?,?)",
                    (
                        name,
                        disc,
                        it.get("rank") or "",
                        it.get("name") or "",
                        it.get("category") or "",
                        it.get("rating") or "",
                        it.get("scope") or "",
                        1 if it.get("universal") else 0,
                    ),
                )

    # Recruitment & per-level equipment from authoritative fireemblem.top structured JSON (all 64 chars incl. 安娜)
    for cname, ft in (fetop_data.get("characters") or {}).items():
        if cname not in seen_chars:
            cur.execute(
                """INSERT OR IGNORE INTO characters (name, pid, recruited, dietrich_route, mount_restricted)
                   VALUES (?, ?, 0, 0, 0)""",
                (cname, ft.get("pid") or ""),
            )
        for rt, info in (ft.get("routes") or {}).items():
            cur.execute(
                """INSERT OR REPLACE INTO character_recruitment
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    cname,
                    rt,
                    info.get("status") or "",
                    1 if info.get("recruitable") else 0,
                    1 if info.get("auto") else 0,
                    info.get("renown"),
                    info.get("support"),
                    info.get("difficulty") or "",
                    info.get("chapter") or "",
                    info.get("joining") or "",
                    info.get("condition") or "",
                    info.get("quest") or "",
                    info.get("negotiation") or "",
                    info.get("timeLimit") or "",
                ),
            )
        for band in ft.get("joinLoadouts") or []:
            min_lv = int(band.get("minLv") or 1)
            max_lv = int(band.get("maxLv") or min_lv)
            job = band.get("job") or ""
            for item_name in band.get("items") or []:
                cur.execute(
                    "INSERT INTO character_join_equipment VALUES (?,?,?,?,?)",
                    (cname, min_lv, max_lv, job, item_name),
                )

    # 2. skills
    for sk in skills_data.get("skills") or []:
        cur.execute(
            "INSERT OR REPLACE INTO skills VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                sk.get("name") or "",
                sk.get("enName") or "",
                sk.get("category") or "",
                sk.get("discipline") or "",
                sk.get("rating") or "",
                sk.get("scope") or "",
                sk.get("scopeLabel") or "",
                int(sk.get("ownerCount") or 0),
                ",".join(sk.get("unitTypes") or []),
                sk.get("effect") or "",
                sk.get("review") or "",
            ),
        )

    # 3. classes
    for cl in classes_data.get("classes") or []:
        cur.execute(
            "INSERT OR REPLACE INTO classes VALUES (?,?,?,?,?,?,?)",
            (
                cl.get("name") or "",
                cl.get("enName") or "",
                cl.get("tier") or "",
                cl.get("family") or "",
                cl.get("mastery") or "",
                int(cl.get("growthTotal") or 0),
                int(cl.get("minTotal") or 0),
            ),
        )

    # 4. town shops & barter
    for town in items_data.get("towns") or []:
        t_cn = town.get("cn") or ""
        t_en = town.get("en") or ""
        for it in town.get("items") or []:
            price_raw = it.get("price")
            try:
                price_int = int(price_raw) if price_raw is not None and str(price_raw).strip() != "" else None
            except (ValueError, TypeError):
                price_int = None
            cur.execute(
                "INSERT INTO town_shop_items VALUES (?,?,?,?,?,?,?,?)",
                (
                    t_cn,
                    t_en,
                    it.get("cat") or "",
                    it.get("cn") or "",
                    it.get("en") or "",
                    price_int,
                    str(it.get("stock") or ""),
                    it.get("note") or "",
                ),
            )
    for bt in items_data.get("barter") or []:
        cur.execute(
            "INSERT INTO barter_items VALUES (?,?,?,?,?,?,?)",
            (
                bt.get("cn") or "",
                bt.get("en") or "",
                bt.get("type") or "",
                bt.get("cost") or "",
                bt.get("location") or "",
                1 if bt.get("done") else 0,
                bt.get("note") or "",
            ),
        )

    # 5. sidequests
    for q in sidequests_data.get("quests") or []:
        cur.execute(
            "INSERT OR REPLACE INTO sidequests VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                str(q.get("id") or q.get("title") or ""),
                q.get("title") or "",
                q.get("part") or "",
                str(q.get("chapter") or ""),
                q.get("route") or "",
                q.get("giver") or "",
                q.get("location") or "",
                q.get("deadline") or "",
                q.get("reward") or "",
                1 if q.get("done") else 0,
            ),
        )

    conn.commit()
    counts: dict[str, int] = {}
    for tbl in (
        "characters",
        "character_recruitment",
        "character_join_equipment",
        "character_skills",
        "skills",
        "classes",
        "town_shop_items",
        "barter_items",
        "sidequests",
    ):
        counts[tbl] = cur.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
    conn.close()
    tmp_path.replace(db_path)
    return counts


if __name__ == "__main__":
    res = build_sqlite_db()
    print("Built", DEFAULT_DB_PATH, res)
