"""构建本地结构化 SQLite 数据库（out/data/fefw.db），支持对角色、招募、入队装备、技能、职业、商店、以物易物与支线进行毫秒级 SQL 检索。"""
from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from typing import Any
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))

import timing  # noqa: E402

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
DROP TABLE IF EXISTS character_recruit_quests;
DROP TABLE IF EXISTS character_join_equipment;
DROP TABLE IF EXISTS character_skills;
DROP TABLE IF EXISTS skills;
DROP TABLE IF EXISTS classes;
DROP TABLE IF EXISTS town_shop_items;
DROP TABLE IF EXISTS barter_items;
DROP TABLE IF EXISTS sidequests;
DROP TABLE IF EXISTS world_map_pins;
DROP TABLE IF EXISTS world_map_materials;
DROP TABLE IF EXISTS dungeon_chests;
DROP TABLE IF EXISTS archives_guide;
DROP TABLE IF EXISTS story_chapters;
DROP TABLE IF EXISTS paralogues;
DROP TABLE IF EXISTS game_items;
DROP TABLE IF EXISTS mounts;
DROP TABLE IF EXISTS weekly_activities;
DROP TABLE IF EXISTS chapter_plan_trips;
DROP TABLE IF EXISTS chapter_weekly_cycles;
DROP TABLE IF EXISTS map_checkpoints;
DROP TABLE IF EXISTS map_unlock_rules;
DROP TABLE IF EXISTS map_stations;
DROP TABLE IF EXISTS map_shrine_gates;
DROP TABLE IF EXISTS plan45_summary;
DROP TABLE IF EXISTS plan45_candidates;
DROP TABLE IF EXISTS rng_events;

CREATE TABLE characters (
    name TEXT PRIMARY KEY,
    en_name TEXT,
    pid TEXT,
    faction TEXT,
    start_class TEXT,
    strength_tier TEXT,
    pser_tier TEXT,
    reddit_tier TEXT,
    reddit_rank INTEGER,
    reddit_note TEXT,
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

CREATE TABLE character_recruit_quests (
    char_name TEXT NOT NULL,
    quest_id TEXT NOT NULL,
    step INTEGER NOT NULL,
    title TEXT NOT NULL,
    kind TEXT,
    routes TEXT,
    accept_at TEXT,
    need_battle TEXT,
    battle_label TEXT,
    destinations_json TEXT,
    objective TEXT,
    deadline TEXT,
    unlocks TEXT,
    note TEXT,
    PRIMARY KEY (char_name, quest_id)
);
CREATE INDEX idx_rec_quest_char ON character_recruit_quests (char_name, step);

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
    unit_type TEXT,
    move INTEGER,
    requirement TEXT,
    renown_req INTEGER,
    unlock TEXT,
    dietrich_part1_group TEXT,
    dietrich_part1_label TEXT,
    is_dietrich_part1 INTEGER,
    usable_skills_json TEXT,
    innate_json TEXT,
    mastery TEXT,
    mastery_effect TEXT,
    growth_json TEXT,
    growth_total INTEGER,
    base_stats_json TEXT,
    min_stats_json TEXT,
    min_total INTEGER
);
CREATE INDEX idx_classes_tier_p1 ON classes (tier, is_dietrich_part1, renown_req);

CREATE TABLE plan45_summary (
    char_name TEXT PRIMARY KEY,
    from_lv INTEGER,
    total INTEGER,
    pts INTEGER,
    exams INTEGER,
    adv_exam TEXT,
    adv_lv INTEGER,
    required_adv_json TEXT,
    adv_options_json TEXT,
    intended_role TEXT,
    part1_role_top_cls TEXT,
    part1_stat_top_cls TEXT,
    primary_part1_json TEXT,
    stat_only_discuss_json TEXT,
    stat_only_notable_json TEXT,
    later_ideal_json TEXT,
    rationale TEXT,
    stat_discussion_note TEXT,
    no_exam_pts INTEGER,
    no_exam_total INTEGER,
    one_skip_pts INTEGER,
    one_skip_total INTEGER
);

CREATE TABLE plan45_candidates (
    char_name TEXT NOT NULL,
    cls_name TEXT NOT NULL,
    avail_group TEXT,
    avail_label TEXT,
    is_part1_dietrich INTEGER,
    role_fit TEXT,
    role_fit_label TEXT,
    renown_req INTEGER,
    train_ranks INTEGER,
    train_need_json TEXT,
    potential_wins_cnt INTEGER,
    early_step INTEGER,
    early_lv INTEGER,
    early_roll REAL,
    early_pts INTEGER,
    early_total INTEGER,
    early_vs_skip_w INTEGER,
    early_vs_skip_pts INTEGER,
    early_vs_skip_stat_diff TEXT,
    early_vs_no_exam_w INTEGER,
    early_vs_no_exam_pts INTEGER,
    early_vs_no_exam_level_diff INTEGER,
    best_step INTEGER,
    best_lv INTEGER,
    best_roll REAL,
    best_pts INTEGER,
    best_total INTEGER,
    best_vs_skip_w INTEGER,
    base_stats_diff TEXT,
    innate_json TEXT,
    mastery TEXT,
    mastery_effect TEXT,
    PRIMARY KEY (char_name, cls_name)
);
CREATE INDEX idx_p45_char_fit ON plan45_candidates (char_name, is_part1_dietrich, role_fit);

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
    chapter TEXT,
    hero_badge TEXT,
    all_heroes INTEGER,
    done INTEGER,
    note TEXT,
    cross_val TEXT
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

CREATE TABLE world_map_pins (
    pin_key TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    route TEXT NOT NULL,
    route_zh TEXT,
    pin_id TEXT,
    name_zh TEXT,
    name_jp TEXT,
    pin_type TEXT,
    pin_group TEXT,
    x REAL,
    y REAL,
    region TEXT,
    lv INTEGER,
    items_json TEXT,
    desc TEXT,
    fetop_key TEXT,
    fetop_url TEXT,
    fw_url TEXT
);
CREATE INDEX idx_wmp_route_type ON world_map_pins (route, pin_type);
CREATE INDEX idx_wmp_name_route ON world_map_pins (name_zh, route);
CREATE INDEX idx_wmp_type ON world_map_pins (pin_type);

CREATE TABLE world_map_materials (
    material_zh TEXT NOT NULL,
    route TEXT NOT NULL,
    pin_key TEXT NOT NULL,
    pin_name TEXT,
    pin_type TEXT,
    source_kind TEXT
);
CREATE INDEX idx_wmm_mat_route ON world_map_materials (material_zh, route);
CREATE INDEX idx_wmm_route_name ON world_map_materials (route, pin_name);

CREATE TABLE dungeon_chests (
    place TEXT NOT NULL,
    part INTEGER NOT NULL,
    lv INTEGER,
    item_name TEXT NOT NULL,
    is_rare INTEGER,
    is_archive INTEGER
);
CREATE INDEX idx_dc_item ON dungeon_chests (item_name);
CREATE INDEX idx_dc_place_part ON dungeon_chests (place, part);
CREATE INDEX idx_dc_arch ON dungeon_chests (is_archive);

CREATE TABLE archives_guide (
    id TEXT PRIMARY KEY,
    wiki_id TEXT,
    name TEXT NOT NULL,
    spell TEXT,
    tier TEXT,
    barter_place TEXT,
    barter_cost TEXT,
    dungeon_place TEXT,
    dungeon_part INTEGER,
    dungeon_lv INTEGER,
    dietrich_ok INTEGER,
    kai_ok INTEGER,
    theodora_ok INTEGER,
    leda_ok INTEGER,
    wiki_url TEXT
);

CREATE TABLE story_chapters (
    part_key TEXT NOT NULL,
    part_title TEXT,
    chapter_idx INTEGER NOT NULL,
    chapter_title TEXT NOT NULL,
    free_turns INTEGER,
    battle TEXT,
    phase_count INTEGER,
    phases_json TEXT
);
CREATE INDEX idx_story_part_idx ON story_chapters (part_key, chapter_idx);

CREATE TABLE paralogues (
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    route TEXT NOT NULL,
    window_text TEXT,
    place TEXT,
    cond TEXT,
    rewards_json TEXT
);
CREATE INDEX idx_para_route_name ON paralogues (route, name);

CREATE TABLE game_items (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    category TEXT,
    name TEXT NOT NULL,
    rank TEXT,
    might TEXT,
    hit TEXT,
    crit TEXT,
    range TEXT,
    weight TEXT,
    dur TEXT,
    text TEXT,
    obtain_json TEXT,
    wiki_url TEXT
);
CREATE INDEX idx_gi_name ON game_items (name);
CREATE INDEX idx_gi_cat ON game_items (category);
CREATE INDEX idx_gi_kind ON game_items (kind);

CREATE TABLE mounts (
    name TEXT PRIMARY KEY,
    mount_type TEXT,
    bonus TEXT,
    food TEXT,
    growth TEXT,
    where_text TEXT,
    obtain TEXT
);

CREATE TABLE weekly_activities (
    name TEXT PRIMARY KEY,
    text TEXT,
    note TEXT
);

CREATE TABLE chapter_plan_trips (
    chapter_id TEXT NOT NULL,
    trip_id TEXT NOT NULL,
    trip_order INTEGER NOT NULL,
    badge TEXT,
    title TEXT,
    est_turns INTEGER,
    depart_date TEXT,
    return_by_date TEXT,
    weekly_cycle TEXT,
    nodes_json TEXT
);

CREATE TABLE chapter_weekly_cycles (
    chapter_id TEXT NOT NULL,
    cycle_id TEXT NOT NULL,
    week_label TEXT,
    date_span TEXT,
    hub_window TEXT,
    depart_window TEXT,
    return_window TEXT,
    focus TEXT,
    trips_json TEXT
);

CREATE TABLE map_checkpoints (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_jp TEXT,
    fe_key_dt TEXT,
    x REAL,
    y REAL,
    renown_req INTEGER,
    unlock_type TEXT,
    routes_json TEXT,
    region TEXT,
    note TEXT
);
CREATE INDEX idx_mcp_name ON map_checkpoints (name);
CREATE INDEX idx_mcp_renown ON map_checkpoints (renown_req);

CREATE TABLE map_unlock_rules (
    id TEXT PRIMARY KEY,
    target_name TEXT NOT NULL,
    target_jp TEXT,
    target_key TEXT,
    category TEXT NOT NULL,
    part TEXT,
    routes_allowed_json TEXT,
    routes_blocked_json TEXT,
    prereq_renown INTEGER,
    prereq_action TEXT,
    first_visit_from TEXT,
    first_visit_path TEXT,
    opens_connection TEXT,
    oneway_exit TEXT,
    est_turns_hint TEXT,
    pitfall TEXT
);
CREATE INDEX idx_mur_target ON map_unlock_rules (target_name);
CREATE INDEX idx_mur_cat ON map_unlock_rules (category);

CREATE TABLE map_stations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_jp TEXT,
    network TEXT NOT NULL,
    fe_key_dt TEXT,
    x REAL,
    y REAL,
    destinations_json TEXT,
    unlock_note TEXT
);
CREATE INDEX idx_mst_net ON map_stations (network, name);

CREATE TABLE map_shrine_gates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_jp TEXT,
    fe_key_dt TEXT,
    p1_route TEXT,
    p1_chapter TEXT,
    p3_unlock TEXT,
    note TEXT
);

CREATE TABLE rng_events (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    char_name TEXT NOT NULL,
    slug TEXT,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    source TEXT NOT NULL,
    consumes_seed INTEGER NOT NULL,
    seed_before INTEGER,
    seed_after INTEGER,
    roll REAL,
    level_before INTEGER,
    level_after INTEGER,
    class_before TEXT,
    class_after TEXT,
    exam_target TEXT,
    exam_passed INTEGER,
    exam_chance REAL,
    gains_json TEXT,
    gains_vec_json TEXT,
    skills_delta_json TEXT,
    step_key TEXT,
    shot_key TEXT,
    at TEXT,
    actor TEXT,
    note TEXT
);
CREATE INDEX idx_rng_ev_profile_char ON rng_events (profile_id, char_name, seq);
CREATE INDEX idx_rng_ev_char_seed ON rng_events (char_name, seed_before);
CREATE INDEX idx_rng_ev_source_type ON rng_events (source, event_type);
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
            """INSERT INTO characters VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                name,
                ch.get("enName") or "",
                ch.get("pid") or "",
                ch.get("faction") or "",
                ch.get("startClass") or "",
                ch.get("strengthTier") or "",
                ch.get("pserTier") or "",
                ch.get("redditTier") or "",
                ch.get("redditRank"),
                ch.get("redditNote") or "",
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

    for ch in skills_data.get("characters") or []:
        cname = ch.get("name") or ""
        for rq in ch.get("recruitQuests") or []:
            nb = rq.get("needBattle")
            nb_str = "true" if nb is True else ("false" if nb is False else str(nb or ""))
            cur.execute(
                """INSERT OR REPLACE INTO character_recruit_quests
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    cname,
                    str(rq.get("id") or ""),
                    int(rq.get("step") or 1),
                    str(rq.get("title") or ""),
                    str(rq.get("kind") or ""),
                    "/".join(rq.get("routes") or []),
                    str(rq.get("acceptAt") or ""),
                    nb_str,
                    str(rq.get("battleLabel") or ""),
                    json.dumps(rq.get("destinations") or [], ensure_ascii=False),
                    str(rq.get("objective") or ""),
                    str(rq.get("deadline") or ""),
                    str(rq.get("unlocks") or ""),
                    str(rq.get("note") or ""),
                ),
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

    # 3. classes（合并 fw_classes.json + classes.json，完整写入解锁条件/名声/迪线第1部可用性/移动/武器/成长/补正/保底/特技）
    fw_classes_list = _load_json(ROOT / "levelup" / "rng" / "fw_classes.json") or []
    fw_cls_by_name = {c.get("name"): c for c in fw_classes_list if isinstance(c, dict) and c.get("name")}
    sk_ref = (_load_json(ROOT / "config" / "community_skills_ref.json") or {}).get("skills") or {}
    import re as _re

    def _parse_renown(req_txt: str) -> int | None:
        m = _re.search(r"名声\s*(?:Lv|LV)\.?\s*(\d+)", str(req_txt or ""), _re.I)
        return int(m.group(1)) if m else None

    def _p1_avail(nm: str, tier: str, ul: str, rn: int | None) -> tuple[str, str, int]:
        if tier in ("基础", "初级", "中级"):
            return ("part1_dietrich", f"迪线第1部可开（{tier}）", 1)
        if tier in ("最上级", "神将"):
            return ("later_route", "第3部救世篇解锁（迪线第1部无）", 0)
        if nm == "卫士":
            return ("unlocked", "已解锁 ✓（名声8可转）", 1)
        if not ul:
            return ("part1_dietrich", f"迪线第1部可开（名声Lv{rn}）" if rn else "迪线第1部可开", 1)
        if "战技强化" in ul:
            return ("part1_dietrich", "迪线第1部可开（战技强化10次）", 1)
        if "迪托利希篇" in ul:
            return ("part1_dietrich", "迪线第1部可开（名声Lv10挑战）", 1)
        return ("later_route", "须他线/救世篇（迪线首周目无）", 0)

    seen_cls: set[str] = set()
    for cl in (classes_data.get("classes") or []) + fw_classes_list:
        nm = str((cl or {}).get("name") or "")
        if not nm or nm in seen_cls:
            continue
        seen_cls.add(nm)
        fw = fw_cls_by_name.get(nm) or {}
        tier = str(cl.get("tier") or fw.get("tier") or "")
        req_txt = str(cl.get("requirement") or fw.get("requirement") or "")
        rn = _parse_renown(req_txt)
        ul = str(cl.get("unlock") or fw.get("unlock") or "").strip()
        p1_grp, p1_lbl, is_p1 = _p1_avail(nm, tier, ul, rn)
        mast = str(cl.get("mastery") or fw.get("mastery") or "")
        mast_eff = str((sk_ref.get(mast) or {}).get("effect") or "")
        g_obj = cl.get("growth") or fw.get("growth") or {}
        b_obj = cl.get("baseStats") or fw.get("baseStats") or {}
        m_obj = cl.get("minStats") or fw.get("minStats") or {}
        min_tot = int(cl.get("minTotal") or (sum(int(v or 0) for v in m_obj.values()) if isinstance(m_obj, dict) else 0))
        cur.execute(
            "INSERT OR REPLACE INTO classes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                nm,
                str(cl.get("enName") or fw.get("enName") or ""),
                tier,
                str(cl.get("family") or fw.get("family") or ""),
                str(cl.get("unitType") or fw.get("unitType") or ""),
                cl.get("move") if cl.get("move") is not None else fw.get("move"),
                req_txt,
                rn,
                ul,
                p1_grp,
                p1_lbl,
                is_p1,
                json.dumps(cl.get("usableSkills") or fw.get("usableSkills") or [], ensure_ascii=False),
                json.dumps(cl.get("innate") or fw.get("innate") or [], ensure_ascii=False),
                mast,
                mast_eff,
                json.dumps(g_obj, ensure_ascii=False),
                int(cl.get("growthTotal") or fw.get("growthTotal") or 0),
                json.dumps(b_obj, ensure_ascii=False),
                json.dumps(m_obj, ensure_ascii=False),
                min_tot,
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
            "INSERT INTO barter_items VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                bt.get("cn") or "",
                bt.get("en") or "",
                bt.get("type") or "",
                bt.get("cost") or "",
                bt.get("location") or "",
                bt.get("chapter") or "",
                bt.get("heroBadge") or "",
                1 if bt.get("allHeroes", True) else 0,
                1 if bt.get("done") else 0,
                bt.get("note") or "",
                bt.get("crossVal") or "",
            ),
        )

    # 5. sidequests
    for q in sidequests_data.get("quests") or []:
        rews = q.get("rewards")
        rew_str = q.get("reward") or (", ".join(str(x) for x in rews) if isinstance(rews, list) else str(rews or ""))
        cur.execute(
            "INSERT OR REPLACE INTO sidequests VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                str(q.get("id") or q.get("title") or q.get("name") or ""),
                q.get("title") or q.get("name") or "",
                str(q.get("part") or ""),
                str(q.get("chapter") or q.get("startChapter") or ""),
                q.get("route") or q.get("group") or "",
                q.get("giver") or q.get("npc") or "",
                q.get("location") or q.get("dest") or "",
                q.get("deadline") or "",
                rew_str,
                1 if q.get("done") else 0,
            ),
        )

    # 6. world_map_pins & world_map_materials & dungeon_chests & archives_guide
    with timing.timed("index map & archives", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        map_ref = _load_json(ROOT / "config" / "explore_map_ref.json") or {}
        explore_cfg = _load_json(ROOT / "config" / "explore_config.json") or {}
        meta_dir = ROOT / "config" / "metadata"
        wm_fetop = _load_json(meta_dir / "world_map_fetop.json") or {}
        fw_story = _load_json(meta_dir / "fw_story.json") or {}
        fw_paras = _load_json(meta_dir / "fw_paralogues.json") or []
        fw_items = _load_json(meta_dir / "fw_items.json") or {}
        fw_misc = _load_json(meta_dir / "fw_misc.json") or {}
        ch_plan_cfg = _load_json(ROOT / "config" / "chapter_plan.json") or {}

        fetop_ch_map = {
            "dietrich": "ディートリヒ",
            "kai": "カイ",
            "theodora": "セオドラ",
            "leda": "レダ",
            "salvation": "救世編",
        }
        route_zh_map = {
            "dietrich": "迪托利希",
            "kai": "凯伊",
            "theodora": "赛奥朵拉",
            "leda": "蕾达",
            "salvation": "救世",
        }
        chest_by_place = {c.get("place"): c for c in (map_ref.get("chests") or []) if c.get("place")}

        pin_rows: list[tuple[Any, ...]] = []
        mat_rows: list[tuple[Any, ...]] = []

        for p in map_ref.get("pins") or []:
            rk = p.get("r") or ""
            pid = str(p.get("id") or "")
            pname = p.get("n") or ""
            ptype = p.get("t") or ""
            pk = f"fw:{rk}:{pid}:{pname}"
            ch_jp = fetop_ch_map.get(rk, "")
            fk = f"{ch_jp}|{pid}" if (ch_jp and pid) else ""
            f_url = f"https://fireemblem.top/maps?chapter={quote(ch_jp)}&focus={quote(fk)}" if fk else ""
            fw_url = f"https://fire-emblem-fw.site/map.html#{rk}:{pid}" if pid else ""
            chest = chest_by_place.get(pname) if ptype == "迷宫" else None
            lv = chest.get("lv") if chest else None
            items_list = p.get("items") or []
            pin_rows.append((
                pk,
                "fw_map",
                rk,
                route_zh_map.get(rk, rk),
                pid,
                pname,
                "",
                ptype,
                "",
                float(p.get("x") or 0),
                float(p.get("y") or 0),
                "",
                lv,
                json.dumps(items_list, ensure_ascii=False),
                " · ".join(p.get("d") or []),
                fk,
                f_url,
                fw_url,
            ))
            for it_name in items_list:
                mat_rows.append((str(it_name), rk, pk, pname, ptype, "fw_gather"))

        jp_type_to_zh = {t.get("jp"): t.get("zh") for t in (wm_fetop.get("types") or []) if t.get("jp")}
        jp_type_to_grp: dict[str, str] = {}
        for grp in wm_fetop.get("groups") or []:
            gzh = grp.get("zh") or ""
            for jt in grp.get("types") or []:
                jp_type_to_grp[jt] = gzh

        fetop_pin_lookup: dict[str, tuple[str, str, str]] = {}
        slug_by_jp_ch = {m.get("id"): m.get("slug") for m in (wm_fetop.get("maps") or []) if m.get("id")}
        for m in wm_fetop.get("maps") or []:
            ch_id = m.get("id") or ""
            slug = m.get("slug") or ch_id
            rzh = m.get("zh") or route_zh_map.get(slug, slug)
            for p in m.get("pins") or []:
                pid = str(p.get("id") or "")
                fk = str(p.get("k") or f"{ch_id}|{pid}")
                pk = f"fetop:{fk}"
                pname = p.get("n") or ""
                jtype = p.get("t") or ""
                ptype_zh = jp_type_to_zh.get(jtype, jtype)
                pgroup = jp_type_to_grp.get(jtype, "")
                f_url = f"https://fireemblem.top/maps?chapter={quote(ch_id)}&focus={quote(fk)}"
                bx_list = p.get("bx") or []
                pin_rows.append((
                    pk,
                    "fetop",
                    slug,
                    rzh,
                    pid,
                    pname,
                    p.get("j") or "",
                    ptype_zh,
                    pgroup,
                    float(p.get("x") or 0),
                    float(p.get("y") or 0),
                    "",
                    None,
                    json.dumps(bx_list, ensure_ascii=False),
                    p.get("d") or "",
                    fk,
                    f_url,
                    "",
                ))
                fetop_pin_lookup[fk] = (pk, pname, ptype_zh)

        for mt in wm_fetop.get("mats") or []:
            mzh = mt.get("zh") or ""
            if not mzh:
                continue
            for atk in mt.get("at") or []:
                parts = str(atk).split("|", 1)
                if len(parts) != 2:
                    continue
                ch_jp, _pid = parts
                slug = slug_by_jp_ch.get(ch_jp, ch_jp)
                pk, pname, ptype_zh = fetop_pin_lookup.get(atk, (f"fetop:{atk}", "", ""))
                mat_rows.append((mzh, slug, pk, pname, ptype_zh, "fetop_mat"))

        cur.executemany(
            "INSERT OR REPLACE INTO world_map_pins VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            pin_rows,
        )
        cur.executemany("INSERT INTO world_map_materials VALUES (?,?,?,?,?,?)", mat_rows)

        chest_rows: list[tuple[Any, ...]] = []
        for c in map_ref.get("chests") or []:
            pl = c.get("place") or ""
            rare1 = set(c.get("rare") or [])
            for b in c.get("boxes") or []:
                bname = str(b)
                chest_rows.append((
                    pl,
                    1,
                    c.get("lv"),
                    bname,
                    1 if bname in rare1 else 0,
                    1 if ("档案" in bname or "之书" in bname) else 0,
                ))
            p3 = c.get("p3") or {}
            for b in p3.get("boxes") or []:
                bname = str(b)
                chest_rows.append((
                    pl,
                    3,
                    p3.get("lv"),
                    bname,
                    0,
                    1 if ("档案" in bname or "之书" in bname) else 0,
                ))
        cur.executemany("INSERT INTO dungeon_chests VALUES (?,?,?,?,?,?)", chest_rows)

        ag_rows: list[tuple[Any, ...]] = []
        for ag in explore_cfg.get("archiveGuide") or []:
            rt = ag.get("routes") or {}
            cost_str = " + ".join(f"{x.get('mat')}×{x.get('qty')}" for x in (ag.get("barterCost") or []))
            ag_rows.append((
                ag.get("id") or "",
                ag.get("wikiId") or "",
                ag.get("name") or "",
                ag.get("spell") or "",
                ag.get("tier") or "P0",
                ag.get("barterPlace") or "",
                cost_str,
                ag.get("dungeonPlace") or "",
                ag.get("dungeonPart"),
                ag.get("dungeonLv"),
                1 if (rt.get("dietrich") or {}).get("reachable") else 0,
                1 if (rt.get("kai") or {}).get("reachable") else 0,
                1 if (rt.get("theodora") or {}).get("reachable") else 0,
                1 if (rt.get("leda") or {}).get("reachable") else 0,
                ag.get("wikiUrl") or "",
            ))
        cur.executemany("INSERT OR REPLACE INTO archives_guide VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", ag_rows)

    # 7. story_chapters & paralogues & game_items & mounts & weekly_activities
    with timing.timed("index story, items, misc", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        story_rows: list[tuple[Any, ...]] = []
        for part in fw_story.get("parts") or []:
            pkey = part.get("key") or ""
            ptitle = part.get("title") or ""
            for idx, ch in enumerate(part.get("chapters") or []):
                story_rows.append((
                    pkey,
                    ptitle,
                    idx,
                    ch.get("title") or "",
                    ch.get("free"),
                    ch.get("battle") or "",
                    len(ch.get("chart") or []),
                    json.dumps(
                        {
                            "summary": ch.get("summary") or "",
                            "chart": ch.get("chart") or [],
                            "tips": ch.get("tips") or [],
                            "paras": ch.get("paras") or [],
                        },
                        ensure_ascii=False,
                    ),
                ))
        cur.executemany("INSERT INTO story_chapters VALUES (?,?,?,?,?,?,?,?)", story_rows)

        para_rows: list[tuple[Any, ...]] = []
        for p in fw_paras if isinstance(fw_paras, list) else []:
            rw_json = json.dumps(p.get("rewards") or [], ensure_ascii=False)
            for rk, win in (p.get("heroes") or {}).items():
                if not win or str(win).strip() == "-":
                    continue
                para_rows.append((
                    str(p.get("id") or ""),
                    p.get("name") or "",
                    rk,
                    str(win),
                    p.get("place") or "",
                    str(p.get("cond") or ""),
                    rw_json,
                ))
        cur.executemany("INSERT INTO paralogues VALUES (?,?,?,?,?,?,?)", para_rows)

        gi_rows: list[tuple[Any, ...]] = []
        for w in fw_items.get("weapons") or []:
            wid = str(w.get("id") or "")
            gi_rows.append((
                wid,
                "weapon",
                w.get("type") or "",
                w.get("name") or "",
                str(w.get("rank") or ""),
                str(w.get("might") or ""),
                str(w.get("hit") or ""),
                str(w.get("crit") or ""),
                str(w.get("range") or ""),
                str(w.get("weight") or ""),
                str(w.get("dur") or ""),
                w.get("text") or "",
                json.dumps(w.get("obtain") or [], ensure_ascii=False),
                f"https://fire-emblem-fw.site/items.html#{wid}" if wid else "",
            ))
        for it in fw_items.get("items") or []:
            iid = str(it.get("id") or "")
            gi_rows.append((
                iid,
                "item",
                it.get("cat") or "",
                it.get("name") or "",
                "",
                "",
                "",
                "",
                "",
                "",
                str(it.get("dur") or ""),
                it.get("text") or "",
                json.dumps(it.get("obtain") or [], ensure_ascii=False),
                f"https://fire-emblem-fw.site/items.html#{iid}" if iid else "",
            ))
        cur.executemany("INSERT OR REPLACE INTO game_items VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", gi_rows)

        cur.executemany(
            "INSERT OR REPLACE INTO mounts VALUES (?,?,?,?,?,?,?)",
            [
                (
                    m.get("name") or "",
                    m.get("type") or "",
                    m.get("bonus") or "",
                    m.get("food") or "",
                    m.get("growth") or "",
                    m.get("where") or "",
                    m.get("obtain") or "",
                )
                for m in (fw_misc.get("mounts") or [])
                if m.get("name")
            ],
        )
        cur.executemany(
            "INSERT OR REPLACE INTO weekly_activities VALUES (?,?,?)",
            [
                (w.get("name") or "", w.get("text") or "", w.get("note") or "")
                for w in (fw_misc.get("weekly") or [])
                if w.get("name")
            ],
        )

    # 8. chapter_plan_trips & chapter_weekly_cycles
    with timing.timed("index chapter_plan", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        trip_rows: list[tuple[Any, ...]] = []
        wk_rows: list[tuple[Any, ...]] = []
        for chp in ch_plan_cfg.get("chapters") or []:
            cid = chp.get("id") or ""
            for tr in chp.get("trips") or []:
                trip_rows.append((
                    cid,
                    tr.get("id") or "",
                    int(tr.get("order") or 0),
                    tr.get("code") or "",
                    tr.get("title") or "",
                    int(tr.get("estTurns") or 0),
                    tr.get("departDate") or "",
                    tr.get("returnByDate") or "",
                    tr.get("weeklyCycleTag") or "",
                    json.dumps(tr.get("nodeIds") or [], ensure_ascii=False),
                ))
            wk_obj = chp.get("weeklySchedule") or {}
            for cy in wk_obj.get("cycles") or []:
                wk_rows.append((
                    cid,
                    cy.get("id") or "",
                    cy.get("weekLabel") or "",
                    cy.get("dateSpan") or "",
                    cy.get("hubWindow") or "",
                    cy.get("departWindow") or "",
                    cy.get("returnWindow") or "",
                    cy.get("focus") or "",
                    json.dumps(cy.get("tripIds") or [], ensure_ascii=False),
                ))
        cur.executemany("INSERT INTO chapter_plan_trips VALUES (?,?,?,?,?,?,?,?,?,?)", trip_rows)
        cur.executemany("INSERT INTO chapter_weekly_cycles VALUES (?,?,?,?,?,?,?,?,?)", wk_rows)

    # 9. map_checkpoints, map_unlock_rules, map_stations, map_shrine_gates
    with timing.timed("index map_unlocks", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        ul_data = _load_json(ROOT / "config" / "metadata" / "map_unlocks.json") or {}
        cur.executemany(
            "INSERT OR REPLACE INTO map_checkpoints VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [
                (
                    cp.get("id") or "",
                    cp.get("name") or "",
                    cp.get("name_jp") or "",
                    cp.get("fe_key_dt") or "",
                    cp.get("x"),
                    cp.get("y"),
                    cp.get("renown_req"),
                    cp.get("unlock_type") or "",
                    json.dumps(cp.get("routes") or [], ensure_ascii=False),
                    cp.get("region") or "",
                    cp.get("note") or "",
                )
                for cp in (ul_data.get("checkpoints") or [])
                if cp.get("id")
            ],
        )
        cur.executemany(
            "INSERT OR REPLACE INTO map_unlock_rules VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
                (
                    r.get("id") or "",
                    r.get("target_name") or "",
                    r.get("target_jp") or "",
                    r.get("target_key") or "",
                    r.get("category") or "",
                    r.get("part") or "",
                    json.dumps(r.get("routes_allowed") or [], ensure_ascii=False),
                    json.dumps(r.get("routes_blocked") or [], ensure_ascii=False),
                    r.get("prereq_renown"),
                    r.get("prereq_action") or "",
                    r.get("first_visit_from") or "",
                    r.get("first_visit_path") or "",
                    r.get("opens_connection") or "",
                    r.get("oneway_exit") or "",
                    r.get("est_turns_hint") or "",
                    r.get("pitfall") or "",
                )
                for r in (ul_data.get("connections") or [])
                if r.get("id")
            ],
        )
        cur.executemany(
            "INSERT OR REPLACE INTO map_stations VALUES (?,?,?,?,?,?,?,?,?)",
            [
                (
                    s.get("id") or "",
                    s.get("name") or "",
                    s.get("name_jp") or "",
                    s.get("network") or "",
                    s.get("fe_key_dt") or "",
                    s.get("x"),
                    s.get("y"),
                    json.dumps(s.get("destinations") or [], ensure_ascii=False),
                    s.get("unlock_note") or "",
                )
                for s in (ul_data.get("stations") or [])
                if s.get("id")
            ],
        )
        cur.executemany(
            "INSERT OR REPLACE INTO map_shrine_gates VALUES (?,?,?,?,?,?,?,?)",
            [
                (
                    sg.get("id") or "",
                    sg.get("name") or "",
                    sg.get("name_jp") or "",
                    sg.get("fe_key_dt") or "",
                    sg.get("p1_route") or "",
                    sg.get("p1_chapter") or "",
                    sg.get("p3_unlock") or "",
                    sg.get("note") or "",
                )
                for sg in (ul_data.get("shrine_gates") or [])
                if sg.get("id")
            ],
        )

    # 10. plan45_summary & plan45_candidates（纯本机 Lv35→45 上级路线与角色定位索引）
    with timing.timed("index plan45", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        p45_data = _load_json(ROOT / "levelup" / "rng" / "plan45.json") or {}
        sum_rows = []
        cand_rows = []
        for ch_nm, entry in p45_data.items():
            if not isinstance(entry, dict):
                continue
            fa = entry.get("futureAdv") or {}
            rp = fa.get("rolePlan") or {}
            b0 = (fa.get("baselines") or {}).get("noExam") or {}
            bs = (fa.get("baselines") or {}).get("oneSkip") or {}
            adv_obj = entry.get("adv") or {}
            sum_rows.append(
                (
                    ch_nm,
                    int(entry.get("from") or 0),
                    int(entry.get("total") or 0),
                    int(entry.get("pts") or 0),
                    int(entry.get("exams") or 0),
                    str(adv_obj.get("exam") or ""),
                    adv_obj.get("lv"),
                    json.dumps(entry.get("requiredAdv") or [], ensure_ascii=False),
                    json.dumps(entry.get("advOptions") or [], ensure_ascii=False),
                    str(rp.get("intendedRole") or ""),
                    str(fa.get("part1RoleTopCls") or fa.get("part1TopCls") or ""),
                    str(fa.get("part1StatTopCls") or ""),
                    json.dumps(rp.get("primaryPart1") or [], ensure_ascii=False),
                    json.dumps(rp.get("statOnlyDiscuss") or [], ensure_ascii=False),
                    json.dumps(rp.get("statOnlyNotable") or [], ensure_ascii=False),
                    json.dumps(rp.get("laterIdeal") or [], ensure_ascii=False),
                    str(rp.get("rationale") or ""),
                    str(rp.get("statDiscussionNote") or ""),
                    int(b0.get("pts") or 0),
                    int(b0.get("total") or 0),
                    int(bs.get("pts") or 0),
                    int(bs.get("total") or 0),
                )
            )
            for cd in fa.get("candidates") or []:
                ee = cd.get("earlyExam") or {}
                be = cd.get("bestExam") or {}
                ds = ee.get("diffVsSkip") or {}
                dn = ee.get("diffVsNoExam") or {}
                bds = be.get("diffVsSkip") or {}
                cand_rows.append(
                    (
                        ch_nm,
                        str(cd.get("cls") or ""),
                        str(cd.get("availGroup") or ""),
                        str(cd.get("availLabel") or ""),
                        1 if cd.get("isPart1Dietrich") else 0,
                        str(cd.get("roleFit") or ""),
                        str(cd.get("roleFitLabel") or ""),
                        cd.get("renownReq"),
                        int(cd.get("trainRanks") or 0),
                        json.dumps(cd.get("trainNeed") or [], ensure_ascii=False),
                        len(cd.get("potentialWins") or []),
                        int(ee.get("examStep") or 0),
                        int(ee.get("examLv") or 0),
                        float(ee.get("examRoll") or 0.0),
                        int(ee.get("pts") or 0),
                        int(ee.get("total") or 0),
                        int(ds.get("w") or 0),
                        int(ds.get("pts") or 0),
                        str(ds.get("statDiffText") or ""),
                        int(dn.get("w") or 0),
                        int(dn.get("pts") or 0),
                        int(dn.get("levelDiff") or 0),
                        int(be.get("examStep") or 0),
                        int(be.get("examLv") or 0),
                        float(be.get("examRoll") or 0.0),
                        int(be.get("pts") or 0),
                        int(be.get("total") or 0),
                        int(bds.get("w") or 0),
                        str(cd.get("baseStatsDiff") or ""),
                        json.dumps(cd.get("innate") or [], ensure_ascii=False),
                        str(cd.get("mastery") or ""),
                        str(cd.get("masteryEffect") or ""),
                    )
                )
        cur.executemany(
            "INSERT OR REPLACE INTO plan45_summary VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            sum_rows,
        )
        cur.executemany(
            "INSERT OR REPLACE INTO plan45_candidates VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            cand_rows,
        )

    # 11. rng_events（统一事件溯源乱数变更日志，按 profile_id 与角色索引）
    with timing.timed("index rng_events", module="db", phase="index", nature="io_disk", purpose="sqlite_index"):
        ev_doc = _load_json(ROOT / "config" / "rng_event_log.json") or {}
        ev_rows: list[tuple[Any, ...]] = []
        for prof_id, prof in (ev_doc.get("profiles") or {}).items():
            if not isinstance(prof, dict):
                continue
            for ch_nm, ev_list in (prof.get("characters") or {}).items():
                for ev in ev_list or []:
                    ep = ev.get("examPassed")
                    ev_rows.append(
                        (
                            str(ev.get("id") or ""),
                            str(ev.get("profileId") or prof_id),
                            str(ev.get("char") or ch_nm),
                            str(ev.get("slug") or ""),
                            int(ev.get("seq") or 0),
                            str(ev.get("type") or ""),
                            str(ev.get("source") or "server_data"),
                            1 if ev.get("consumesSeed") else 0,
                            ev.get("seedBefore"),
                            ev.get("seedAfter"),
                            ev.get("roll"),
                            ev.get("levelBefore"),
                            ev.get("levelAfter"),
                            str(ev.get("classBefore") or ""),
                            str(ev.get("classAfter") or ""),
                            ev.get("examTarget"),
                            None if ep is None else (1 if ep else 0),
                            ev.get("examChance"),
                            json.dumps(ev.get("gains") or [], ensure_ascii=False),
                            json.dumps(ev.get("gainsVec") or [0] * 9, ensure_ascii=False),
                            json.dumps(ev.get("skillsDelta") or {}, ensure_ascii=False),
                            str(ev.get("stepKey") or ""),
                            str(ev.get("shotKey") or ""),
                            str(ev.get("at") or ""),
                            str(ev.get("actor") or ""),
                            str(ev.get("note") or ""),
                        )
                    )
        if ev_rows:
            cur.executemany(
                "INSERT OR REPLACE INTO rng_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                ev_rows,
            )

    conn.commit()
    counts: dict[str, int] = {}
    for tbl in (
        "characters",
        "character_recruitment",
        "character_recruit_quests",
        "character_join_equipment",
        "character_skills",
        "skills",
        "classes",
        "town_shop_items",
        "barter_items",
        "sidequests",
        "world_map_pins",
        "world_map_materials",
        "dungeon_chests",
        "archives_guide",
        "story_chapters",
        "paralogues",
        "game_items",
        "mounts",
        "weekly_activities",
        "chapter_plan_trips",
        "chapter_weekly_cycles",
        "map_checkpoints",
        "map_unlock_rules",
        "map_stations",
        "map_shrine_gates",
        "plan45_summary",
        "plan45_candidates",
        "rng_events",
    ):
        counts[tbl] = cur.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0]
    conn.close()
    tmp_path.replace(db_path)
    return counts


if __name__ == "__main__":
    res = build_sqlite_db()
    print("Built", DEFAULT_DB_PATH, res)
