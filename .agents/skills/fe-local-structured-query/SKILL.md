---
name: fe-local-structured-query
description: 查询《火焰纹章：万紫千红》世界地图点位/坐标/材料/开路规则、四主角章节与阶段、外传时间窗、魔法档案、角色招募、入队自带装备、技能、职业解锁与转职条件、Lv35-45上级规划、商店与支线数据时必须100%纯本机SQLite程序化查询，严禁普通问答期间联网搜索或抓取外部网站；仅在本地游戏静态数据更新时才运行外部 verification。
---

# 纯本机结构化数据程序化问答与按需外部 Verification（fe-local-structured-query）

## 1. 五条不可违反的查询与验证铁律

1. **普通请求与问答 100% 纯本机程序化执行，严禁任何额外外部查询**：
   - 严禁在正常问答/规划分析中调用 `google_search`、`browse`、`WebFetch` 或 `curl`/`urllib` 访问 AppMedia / Game8 / GameWith / fireemblem.top / fire-emblem-fw.site 等外部站点。
   - 本机 `out/data/fefw.db`（26 张完整结构化表）+ `config/` + `levelup/rng/` 已覆盖全部游戏数据，**所有事实与数值必须通过 `scripts/query_db.py` 由本机程序毫秒级（1~5ms）直接算出**。
2. **仅在「本地游戏基础静态数据更新」时才做外部 Verification**：
   - 只有改动 `GAME_DATA_FILES`（`config/metadata/**`、`levelup/rng/fw_classes.json`、`config/fireemblem_top_recruitment.json`、`config/sidequests_data.json`、`config/community_skills_ref.json`、`config/explore_map_ref.json`、`config/weapon_tier_ref.json`）或用户明确要求同步/验证新版本、DLC 数据时，才允许运行：
     ```bash
     python3 scripts/verify_external_data.py --verify-remote
     # 或刷新原始结构化 JSON 元数据
     python3 scripts/sync_metadata.py --only <源> --rebuild-db
     ```
   - 校验摘要与 SHA-256 自动写入 `config/metadata/verification_ledger.json`，供 Git Hook `.githooks/pre-commit` 自动查验。
3. **Hook 物理守卫（零额外外网）**：
   - `.githooks/pre-commit`：非游戏静态数据提交自动跳过外部验证（0 网络）；改动 `GAME_DATA_FILES` 时强制检查外部核验记录与本地 DB 一致性。
   - `.agents/hooks/guard_external_query.py`（`.claude/settings.json`）：拦截普通问答期间对外部游戏站/攻略站的搜索与抓取命令。
   - `checks.py` **`D7`**：守卫 `scripts/query_db.py` 与 `modules/db/` 零网络导入。
4. **任何对外地图深链直接查 `world_map_pins`** 拿已入库的 `fetop_key` / `fetop_url`，无需重复 `curl` 测活。
5. **缺失维度先补 `modules/db/build_db.py` 建表与索引**，严禁写一次性文本正则或盲猜字段。

## 2. `out/data/fefw.db` 核心表速览（26 张结构化表）

- **职业与 Lv35→45 上级路线**：`classes`（全 60 职完整字段：转职要求/名声门槛/解锁条件/迪线第1部可用性/移动/可用武器/9维成长/面板补正/保底/固有与精通特技）、`plan45_summary`、`plan45_candidates`（全 11 人 Lv35→45 定位主推 vs 纯数值讨论 vs 他线锁定，含早转/最佳时机与等乱数差值）。
- **角色 / 招募 / 技能**：`characters`、`character_recruitment`（64 角色四线名声/支援/章节）、`character_join_equipment`（1,400+ 条按等级段自带装备）、`character_skills`、`skills`。
- **世界地图与收集**：`world_map_pins`（5 主角全量 2,200+ 点位含 `fetop_key`/`fetop_url`）、`world_map_materials`（5,100+ 素材-点位倒排索引）、`map_checkpoints`、`map_unlock_rules`、`map_stations`、`map_shrine_gates`、`dungeon_chests`、`archives_guide`。
- **剧情章节与排期**：`story_chapters`、`paralogues`、`chapter_plan_trips`、`chapter_weekly_cycles`。
- **道具 / 坐骑 / 例行 / 商会**：`game_items`、`town_shop_items`、`barter_items`、`sidequests`、`mounts`、`weekly_activities`。

## 3. 常用毫秒级纯本机 CLI 查询命令（均支持 `--json` 与 `--profile`）

```bash
# 查看全库 26 张表行数 / 查精确字段（防盲猜）
python3 scripts/query_db.py --tables
python3 scripts/query_db.py --schema classes

# 查任意职业解锁条件、名声门槛、迪线第1部可用性与指定角色转职/等乱数收益
python3 scripts/query_db.py --class 侍道 --char 迪托利希 --profile

# 查角色 Lv35→45 定位主推上级 vs 纯数值讨论项（可加 --part1-only / --role-only）
python3 scripts/query_db.py --plan45 迪托利希 --part1-only --profile

# 查角色路线等乱数差（严格含 levelDiff + extraSeeds 全职业排列）
python3 scripts/query_db.py --route-diff 迪托利希 --exam 2:恶棍

# 查素材 / 档案 / 地图点位 / 开路规则 / 章节 / 入队自带装备
python3 scripts/query_db.py --material 佳兰 --profile
python3 scripts/query_db.py --archive --profile
python3 scripts/query_db.py --map-pin 拜纳 --route dietrich --profile
python3 scripts/query_db.py --unlock 碧晶洞穴 --profile
python3 scripts/query_db.py --chapter 第9章 --profile
python3 scripts/query_db.py --item 铁枪 --route 迪托利希 --max-renown 7 --profile

# 仅在本地游戏静态数据更新时执行外部 verification
python3 scripts/verify_external_data.py --check-local
python3 scripts/verify_external_data.py --verify-remote
```
