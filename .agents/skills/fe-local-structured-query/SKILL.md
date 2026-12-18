---
name: fe-local-structured-query
description: 查询《火焰纹章：万紫千红》世界地图点位/坐标/材料、四主角章节与阶段、外传时间窗、魔法档案、角色招募、入队自带装备、技能、职业、商店与支线数据时必须优先使用本机结构化元数据与 SQLite SQL 查询，严禁通过大段自然语言猜测答案。
---

# 本机优先结构化元数据同步与 SQL 极速查询（fe-local-structured-query）

## 1. 四项查询铁律

1. **严禁直接阅读攻略长文或凭大模型记忆回答事实性问题**——一律先用本机 SQLite 数据库 `out/data/fefw.db` + `scripts/query_db.py` 进行毫秒级（1~5ms）程序化查询。
2. **仅从外部站点下载原始结构化元数据，不抓取攻略结论文本**：
   - 元数据集中落盘于 `config/metadata/`（由 `config/metadata/sync_manifest.json` 追踪来源、SHA-256 与同步时间）。
   - 默认优先复用本机已缓存元数据（`--if-stale-hours 24`）；确需刷新外部元数据时运行：
     ```bash
     python3 scripts/sync_metadata.py --only <源> --rebuild-db
     ```
3. **本机所有新采集/统计需求先查现有表、缺失字段再补索引到 `modules/db/build_db.py`**，严禁写一次性文本正则凑答案。
4. **任何对外地图深链必须直接查 `world_map_pins`** 拿实测校验过的 `fetop_key` / `fetop_url` / `fw_url`，禁止手工拼接 `chapter|id`。

## 2. `out/data/fefw.db` 核心表速览（20 张结构化表）

- **世界地图与收集**：`world_map_pins`（5 主角全量 2,200+ 点位含 `fetop_key`/`fetop_url`/`fw_url`）、`world_map_materials`（5,100+ 素材-点位倒排索引）、`dungeon_chests`（第 1 部/第 3 部迷宫宝箱与档案标注）、`archives_guide`（全 7 本 P0 魔法档案与四线可达）。
- **剧情章节与排期**：`story_chapters`（四篇 + 序幕 + 救世篇全部章节自由回合/阶段/主线战）、`paralogues`（外传分主角时间窗与报酬）、`chapter_plan_trips`（第 9 章分趟计划）、`chapter_weekly_cycles`（第 9 章周日出发→13天周六回城排期）。
- **角色 / 招募 / 技能 / 职业**：`characters`、`character_recruitment`（64 角色四线名声/支援/章节）、`character_join_equipment`（1,400+ 条按等级段自带装备）、`character_skills`、`skills`、`classes`。
- **道具 / 坐骑 / 例行 / 商会**：`game_items`、`town_shop_items`、`barter_items`、`sidequests`、`mounts`、`weekly_activities`。

## 3. 常用毫秒级 CLI 查询命令（均支持 `--json` 与 `--profile`）

```bash
# 查看全库 20 张表行数
python3 scripts/query_db.py --tables

# 跨 5 线查询素材产地、商会消耗与迷宫来源
python3 scripts/query_db.py --material 佳兰 --profile

# 查询全部 P0 魔法档案与四主角可达性
python3 scripts/query_db.py --archive --profile

# 按地名查精确 fetop_key / 链接（可加 --route dietrich/kai/theodora/leda/salvation）
python3 scripts/query_db.py --map-pin 拜纳 --route dietrich --profile

# 按章节查四主角同章自由回合/阶段、外传及第9章每周半价排期
python3 scripts/query_db.py --chapter 第9章 --profile

# 按入队自带装备 + 路线 + 名声筛选可招角色
python3 scripts/query_db.py --item 铁枪 --route 迪托利希 --max-renown 7 --profile

# 任意复杂聚合直接走只读 SQL
python3 scripts/query_db.py "SELECT route, COUNT(*) AS n FROM world_map_pins GROUP BY route" --json
```
