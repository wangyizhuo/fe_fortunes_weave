# AGENTS.md — 万紫千红（fe_fortunes_weave）工程开发与架构守则

本仓库是《火焰纹章：万紫千红》（Fortune's Weave）的养成工具集。所有 Agent 与开发者在改动任何代码或数据前，**必须遵守以下架构边界与验证流程**。

---

## 1. 全站 7+1 模块边界与单一权威注册表（严禁混写）

仓库围绕 **1. 可用性（Usability）**、**2. 速度（Speed）**、**3. 可扩展性（Extensibility）** 划分为 **7 个前端独立数据模块 + 1 个本机结构化 SQLite 数据库**，统一在 [`modules/registry.py`](modules/registry.py) 单点注册（新增模块只需在 `modules/registry.py` 注册一次，`build_site.py`、`scripts/classify_changes.py`、`out/sw-assets.js` 与 `checks.py` `A1`/`A3`/`A4` 自动同步）：

| 功能模块 | 纯配置 / 原始数据 | Python 纯业务逻辑 | 独立构建产物 | 前端纯核心逻辑（零 DOM） | 前端视图渲染 |
|---|---|---|---|---|---|
| **友好度培养** (`affinity`) | `meals/meal_config.json`, `meals/diet_tab.json` | `modules/affinity/` | `out/data/affinity.json` | `web/js/core/affinity_logic.js` | `web/js/views/affinity_view.js` |
| **道具 / 材料采集** (`items`) | `config/items_config.json`, `config/weapon_tier_ref.json`, `dietrich/shops-src/` | `modules/items/` | `out/data/items.json` | `web/js/core/items_logic.js` | `web/js/views/items_view.js` |
| **探索与章节规划** (`explore`) | `config/explore_config.json`, `config/chapter_plan.json`, `config/sidequests_data.json` | `modules/explore/` | `out/data/explore.json` | `web/js/core/{explore,chapter,quests,place_links}_logic.js` | `web/js/views/{explore,chapter,quests}_view.js` |
| **职业图鉴** (`classes`) | `levelup/rng/fw_{classes,skills,weapons,mounts}.json` | `modules/classes/` | `out/data/classes.json` | `web/js/core/classes_logic.js` | `web/js/views/classes_view.js` |
| **技能与角色图鉴** (`skills`) | `config/skills_config.json`, `config/fireemblem_top_recruitment.json`, `config/character_tiers.json` | `modules/skills/` | `out/data/skills.json` | `web/js/core/skills_logic.js` | `web/js/views/{skills,chars}_view.js` |
| **路线规划与观星** (`route`) | `config/route_config.json`, `config/growth_audit_config.json`, `levelup/rng/*.json` | `modules/route/`, `levelup/rng/{fe_growth,planner,run_plans,plan45}.py` | `out/data/route.json` | `web/js/core/{route,audit,stargaze}_logic.js` | `web/js/views/{route_views,audit_view,stargaze_view}.js` |
| **版本更新日志** (`changelog`) | `levelup/rng/decisions.json`, Git 提交历史, 模块指纹 | `modules/changelog/` | `out/data/changelog.json` | `web/js/core/changelog_logic.js` | `web/js/views/changelog_view.js` |
| **本机结构化库** (`db`) | `config/metadata/**` + 上述全部结构化配置 | `modules/db/build_db.py`, `scripts/query_db.py` | `out/data/fefw.db`（仅本机 CLI，禁止打入 SW 缓存） | — | — |

---

## 2. 十四条不可违反的工程铁律

1. **数据与逻辑分离**：
   - 角色优先级、已有/必考/排除职业、特批训练、跳过条件、商店翻译、以物易物配置等**必须写在 `config/*.json` 或 `meals/meal_config.json`**，禁止把配置表硬编码回 `.py` 文件。
   - 已有职业必须以 `config/route_config.json`（`owned`）为**唯一数据源**，禁止在视图层或导出脚本中打 `CUR_CLASS_EXTRA` 类补丁。
2. **网页生成逻辑与数据分离**：
   - `build_site.py --data-only` 只负责生成 `out/data/*.json`（含带逐模块 SHA-256 `hash` 与 `bytes` 的 `manifest.json`，及 `file://` 回退用 `out/data/bundle_data.js`）。
   - `build_site.py --web-only` 只负责拷贝纯静态前端 `web/` 到 `out/` 并生成 `out/sw-assets.js`，**不得依赖任何 Python 规划算法**。
   - `web/index.html` 必须是标准 HTML5（含 `<!DOCTYPE html>`、`<meta charset="utf-8">`、`<meta name="viewport">`），**禁止把 JSON 数据内联进 HTML**（禁止 `/*ROUTE_DATA*/` 占位符）。
3. **核心逻辑脱离 HTML/DOM，且必须 1:1 可单元测试**：
   - 前端计算逻辑（步进推演 `walk`、体格加分 `remain`、离线增量缓存规划 `planIncrementalCacheSync`、快照消解 `reconcileAuxiliaryLocalState`、过滤、反查等）必须放在 `web/js/core/*.js`，**严禁出现 `document.`、`localStorage`、`innerHTML`、`addEventListener`**（由 `checks.py` 的 `A2` 强制拦截）。
   - 每个 `web/js/core/*_logic.js` 文件都必须使用 UMD 导出，并在 `web/tests/*_logic.test.js` 中配有 1:1 的 Node.js 单元测试（`A2` 自动校验配对）。
4. **前端文案由数据驱动，禁止硬编码会过时的规则**：
   - 优先级名单、截图快照标识、名声等级、跳过规则说明等，必须从 `route.json` 的 `rulesMeta` 动态读取渲染，禁止在 HTML/JS 中手写诸如 `11-05 截图`、`法毕欧在 P0`、`不再要求中级` 等易过时文字。
5. **保持净值与成功率判定口径唯一**：
   - 净值统一调用 `Planner.plan_net(...)`（含保底分、手形金币与训练扣分），不要在外部脚本重写 `total - gold / gpp`。
   - 考试通过判定统一调用 `Planner.exam_ok(...)`，禁止用四舍五入后的百分比字符串比较。
6. **禁止污染全局状态与隐式副作用**：
   - 禁止在外部脚本中原地修改 `run_plans.EXAM_CHANCE` / `REQUIRED` / `EXAM_OPTIONS` 等模块全局字典。
   - 禁止用函数属性（如 `fn.attr = ...`）替代返回值；所有核心函数保持纯函数或显式参数传递。
   - `decisions.json` 的代码引用字段统一规范（`checks.py` `D4` 会同时校验 `where` 与 `code`）。
7. **路线取舍比较铁律（严禁「乱数不同硬比」「等级不同只比总能力」与「替用户拉平/下结论」，详见 skill `fe-route-comparison`）**：
   - **严禁不同乱数窗口硬比**：任何两条路线对比必须严格对齐相同乱数个数 `S`；禁止用 `target_level` 截停把多出来的 1 颗乱数白送给某一方。
   - **严禁等级不同只比总能力，也不得用级均/折算把不同等级拉平**：升级数不同（`endA != endB`）时，绝不能只报裸能力差（如 `防-1、魔防-1、幸+1`）就直接判输赢，也不要用「级均成长」「理论期望折算」替用户把不同维度拉平——只给最准确、最全面、最容易决策的原始事实，由用户自己拍板。
   - **代码返回数据结构铁律**：仓库内所有路线比较函数（`compare.py`、`make_options.py`、`make_reasons.py`、`make_detail.py`、`modules/route/service.py`、`modules/route/choice_builder.py`）返回的结果对象，除能力差（`g`/`diff`/`statDiff`）外**必须同时包含**：
     - `levelDiff`（等级差 `endA - endB`，附 `endA` / `endB` / `seeds`）
     - `extraSeeds`（额外消耗/未升级的乱数数组，每项含 `step`、`roll`、`nonLevelLabel`、`nonLevelLv`、`nonLevelAction`、**该乱数对应的能力值** `levelClass`/`levelStats`/`levelPts`/`levelW`、少升级方当前已有最佳职业 `bestOwned`、全职业上限 `bestAll`、以及该乱数按成长分组的完整职业可能排列 `groups`）
   - 上述数据结构与页面显式展示由 `checks.py` **`U12`** 自动守卫，缺项即拦截失败。
8. **大地图深链与外部链接管理铁律**：
   - **常规问答严禁额外联网查链接**：本机 `out/data/fefw.db` 的 `world_map_pins` 表已入库经校验的全 5 线 `fetop_key` 与规范 `fetop_url`（`https://fireemblem.top/maps?...`，`chapter` 为 `カイ`/`ディートリヒ`/`セオドラ`/`レダ`/`救世編`）。对话中提及任意城镇、港口、关隘、采集点、迷宫或驿站时，直接通过 `python3 scripts/query_db.py --map-pin <地名> --route <路线>` 从本机取链接附带即可，**严禁在普通问答中额外 `curl` 外部站点**。
   - **仅在新增/变更外部 URL 或本地游戏数据更新核验时测活**：只有在首次写入新外部 URL 到代码/配置、或运行 `scripts/verify_external_data.py --verify-remote` 核验游戏静态数据时，才用 `curl -s -o /dev/null -w "%{http_code}" -L` 确认返回 2xx/3xx。
9. **全链路分层 Instrumentation 与持续优化铁律（详见 skill `fe-perf-optimization`）**：
   - 任何流水线/查询/前端关键路径必须按 **`phase`（阶段）/ `nature`（性质）/ `purpose`（目的）/ `module`（模块）** 打点计时并能产出 **`topHotspots`**：后端统一通过 `levelup/rng/timing.py`（写入 `out/perf_ledger.jsonl`），前端统一通过 `web/js/core/perf_logic.js`（`window.__FE_PERF__.report().hotspots`）。
   - 优化必须以实测遥测前/后对比为依据，禁止为了“缓存”破坏 `FE_NO_CACHE=1` 零误差复现性与前端单次冷启动渲染约束。
10. **纯本机数据程序化问答与零额外外网查询铁律（由 Hook 与 `checks.py D7` 强制守卫，详见 skill `fe-local-structured-query`）**：
   - **正常请求与问答 100% 纯本机程序化执行，严禁任何外部网络查询（特例：允许查询 Reddit 社区 Tier List）**：本机 `out/data/fefw.db`（26 张完整结构化表，含全职业解锁/成长/补正、全角色招募/装备/技能、Lv35→45 上级路线、全图点位/开路/材料/档案/支线/外传）+ `config/` + `levelup/rng/` 已经是完整权威数据源。**所有正常问答与分析必须通过 `scripts/query_db.py`（`--class` / `--plan45` / `--char` / `--item` / `--material` / `--archive` / `--map-pin` / `--unlock` / `--chapter` / `--route-diff` / 只读 SQL）由本机程序直接回答，严禁调用 `google_search`、`browse`、`curl`/`urllib` 访问外部攻略站、Wiki 或 API**。**用户明确授权的唯一日常外网例外**：允许针对 **Reddit 社区角色 Tier List 讨论贴**（`r/FE_Fortunes_Weave` / `r/fireemblem`）执行外网查询与同步，用于补充和校准社区评价讨论摘要。
   - **仅在本地游戏基础静态数据更新时做外部 Verification**：只有当本地游戏静态数据文件（`GAME_DATA_FILES`：`config/metadata/**`、`levelup/rng/fw_classes.json`、`config/fireemblem_top_recruitment.json`、`config/sidequests_data.json`、`config/community_skills_ref.json`、`config/explore_map_ref.json`、`config/weapon_tier_ref.json`）发生变更、或用户明确要求同步/核验游戏新版本与 DLC 数据时，才允许通过 **`scripts/verify_external_data.py --verify-remote`**（或 `scripts/sync_metadata.py`）与外部原始结构化 JSON 做一致性核验，并将核验摘要与 SHA-256 写入 `config/metadata/verification_ledger.json`。
   - **Hook 与代码守卫强制拦截**：
     - Git Hook `.githooks/pre-commit`（`git config core.hooksPath .githooks`）：改动非游戏静态数据时直接跳过外部核验（零外网）；改动 `GAME_DATA_FILES` 时强制校验外部核验台账与本机 DB 一致性。
     - Agent PreToolUse Hook `.agents/hooks/guard_external_query.py`（`.claude/settings.json`）：默认拦截普通问答中针对外部游戏站/攻略站的搜索与抓取，仅放行 `scripts/verify_external_data.py`、`scripts/sync_metadata.py` 以及经授权的 **Reddit 社区 Tier List** 查询。
     - `checks.py` **`D7`** 与单测守卫 `scripts/query_db.py` 和 `modules/db/` 绝对零网络模块导入。
11. **Prompt 与命令全链路提速、轨迹复盘与每轮耗时分布铁律（详见 skill `fe-perf-optimization`）**：
   - **禁止盲猜字段、禁止无意义外网查询与返工**：查表结构先跑 `python3 scripts/query_db.py --schema [表名]`（~1ms），查职业/转职直接 `query_db.py --class <职业> --char <角色>`，查 Lv35→45 上级方案直接 `query_db.py --plan45 <角色> --part1-only`，查路线等乱数差直接 `query_db.py --route-diff <角色> --exam <步:职业>`；严禁在普通问答中做外部搜索或反复写一次性 `python3 -c` 撞 `KeyError`/`SyntaxError`。
   - **分层并行验证，严禁调试期全量串行重跑**：改完单点/修单测先用 `python3 scripts/fast_verify.py --fast`（<10s）或 `--e2e <域关键词>`（~8~15s）快速闭环，收尾再用 `python3 scripts/fast_verify.py --all --workers 2` 并发跑完全套验证，绝不在迭代排错期连续重跑 80s 串行 `unittest discover`。
   - **零 `sleep` 轮询空转**：后台长任务一律依赖系统 reactive wakeup 或并行处理其他独立步骤，严禁反复 `sleep 9` 空等；推送后仅做一次简洁非阻塞状态确认。
   - **每次执行完毕必附耗时分布与优化分析**：每轮非平凡任务收尾时，用 `scripts/turn_timer.py --record` 记录本轮步骤耗时（自动检测普通问答是否违规触发外网查询）并向用户输出 **「⏱ 本次执行耗时分布与分析」**。
12. **SemVer 2.0.0 语义化版本号、离线增量缓存（单文件 SHA-256 差量复用）、快照自动消解与待同步安全盘铁律（可用性 & 速度，由 `checks.py A1/A4` 与 PWA E2E 强制守卫）**：
   - **全站统一采用 SemVer 2.0.0 版本号**：发布版本统一为 `MAJOR.MINOR.PATCH`（由 `modules/changelog/service.py` 按 Git Tag 与 Conventional Commits 确定性推导：`BREAKING CHANGE`/`!:` → `major`，`feat` → `minor`，`fix`/`perf`/`chore`/`docs`/快照同步 → `patch`），Service Worker 构建版本统一为 `MAJOR.MINOR.PATCH+<sha256_10>`，禁止再把裸 Git 短哈希当作主版本号直接展示（Git `commit` 仅作辅助参考，前端 `changelog_logic` 向下兼容旧缓存哈希平滑迁移）。
   - **离线缓存严禁整库推倒重拉**：Service Worker 必须使用持久共享的 v2 缓存桶（`fe-fw-static-v2`、`fe-fw-data-v2`、`fe-fw-meta-v2`、`fe-fw-fonts-v1`），以 `out/sw-assets.js` 中逐文件 `assetHashes`（SHA-256）与 `out/data/manifest.json` 中逐模块 `hash` 为依据做**单文件增量更新**（`offline_logic.planIncrementalCacheSync`）。每次版本更新只下载哈希变更或本地缺失的文件，100% 原地复用未变更的本地缓存（如未改动的 `route.json`、`explore.json`、`skills.json`、`world_map.jpg` 及 JS/CSS），禁止把 `bundle_data.js`、`fefw.db`、`page_data.json` 等非 HTTP 重型产物塞入 SW 预缓存清单，并在 `#offlinePanel`、`#updateBanner` 与 `#changelog` 中明确告知用户本次更新了哪些数据模块、复用了多少本地缓存文件。
   - **伪待同步自动消解与「🛡 待同步明细与安全盘」**：任何新增或既有的本地离线状态（`prog`、`info`、`chapterDone`、`questDone`、`exploreVisited`、`routePicks`、`stargazeSaved`、`planComments`）必须接入 `sync_logic.reconcileAuxiliaryLocalState`（当本地勾选已被线上最新快照 `defaultDone` / 等级推进吸收时自动静默清理，杜绝找不到来源的幽灵「待同步 N」），并同步接入 `#syncSafetyPanel`（`buildPendingSyncItems` / `revertPendingSyncItem`），确保每一条待同步项在离线面板中都有清晰可读标题、一键 `🎯 定位` 跳转高亮与两步防误触的 `↩ 撤销` / `🛡 安全清空全部` 能力。
13. **可扩展性单点注册与单角色缓存切片隔离铁律（可扩展性 & 速度，由 `checks.py A1/A3/A4` 守卫）**：
   - **新增业务模块单点注册**：新增任何前端独立数据模块或顶层 JSON 配置，必须首先在 `modules/registry.py`（`COMPUTED_DATA_MODULE_SPECS` / `REQUIRED_CONFIG_JSONS`）注册，禁止在 `build_site.py`、`scripts/classify_changes.py`、`checks.py` 中分散手写第二份模块列表。
   - **单角色规划缓存精准切片**：在 `config/route_config.json` 新增任何字段时，必须在 `levelup/rng/rng_cache.py` 明确归入 `_PER_CHAR_DICT_KEYS`、`_PER_CHAR_LIST_KEYS`、`_IGNORE_GLOBAL_KEYS`（仅展示元数据如 `shotKey`）或特定 `scope`（如仅 `plan45` 消费 `advRolePlan`），确保修改单个角色或更新 `shotKey` 时绝不连带击穿其余 10 名未改动角色的规划缓存。
14. **统一事件溯源乱数日志、前后端同构与多用户隔离铁律（由 `checks.py D9` 与 `tests/test_event_log.py` 自动守卫，详见 [`docs/EVENT_LOG_ARCHITECTURE.md`](docs/EVENT_LOG_ARCHITECTURE.md)）**：
   - **所有乱数使用与角色变更统一落盘为 `RngEvent`（Schema v1）**：包括升级（`level_up`）、考试（`exam`）、跳过（`skip`）、0 乱数改职（`change_class`）、技能更新（`skill_update`）与状态校准（`snapshot_sync`）。
   - **Server 与 Client 100% 同构，唯一结构差异仅为 `source` 字段**：服务器端写盘为 `source: "server_data"`（`config/rng_event_log.json` → `out/data/route.json` `chars[].eventLog` → `out/data/fefw.db` `rng_events` 表），网页端用户确认产生 `source: "client_local"`；后端接收客户端同步包只需校验 Schema 并翻转 `source`（`modules.event_log.ingest_client_events`），禁止出现两套互不兼容的增量格式。
   - **跨语言重放等价与多用户 `profileId` 隔离**：`modules/event_log/service.py#replay_events` 与零 DOM 前端 `web/js/core/event_log_logic.js#replayEvents` 保持 1:1 确定性投影等价；所有事件与浏览器本地存储（`fe-fw-profiles-v1`）均按 `profileId`（默认 `"default"`）分区隔离，原生支持多用户与未来云端后端平滑扩展。

---

## 3. 配套项目 Skills（按任务选用）

详见 `.agents/skills/` 目录：
- `fe-route-comparison`：**路线取舍比较铁律与代码数据结构规范**（比较任意路线、输出取舍结论或修改对比代码/页面前必读）。
- `fe-route-planning`：修改路线规则、录入新截图/种子、核对 golden diff 的标准流程。
- `fe-affinity-meals`：修改吃饭配置、招募/支援状态与验证 perfect 组合的标准流程。
- `fe-items-materials`：维护城镇商店、以物易物与材料反查数据的标准流程。
- `fe-web-architecture`：修改前端页面、拆分核心 JS 逻辑与执行前后端分离构建的标准流程。
- `fe-perf-optimization`：**网站 + Prompt/命令全链路 Instrumentation、历史轨迹挖掘、并行验证与持续性能优化闭环**。
- `fe-local-structured-query`：**本机优先原始结构化元数据同步（`config/metadata/`）与 `fefw.db` 毫秒级 SQL 程序化查询规范**。

---

## 4. 按变更类型分层的构建与验证清单（区分纯数据记录 vs 纯前端 vs 路线/代码改动）

仓库提供 `scripts/classify_changes.py`、`scripts/fast_verify.py` 与 `build_site.py --incremental / --only`，**严禁为了记录单条纯数据（如材料库存、吃饭状态、商店价格）触发全量路线重算**：

| 变更类型 | 典型文件 | 本地构建与验证（极速） | GitHub CI / Pages |
|---|---|---|---|
| **① 纯非路线数据记录** | `config/explore_config.json`、`config/items_config.json`、`meals/meal_config.json`、`config/metadata/**` | `python3 build_site.py --data-only --only <mod>`（<1s）+ `python3 scripts/fast_verify.py --auto` | 仅增量重建受影响 JSON + 模块单测，跳过路线规划器 |
| **② 纯前端修改** | `web/**` | `python3 build_site.py --web-only` + `python3 scripts/fast_verify.py --auto`（或 `--e2e <域>`） | 仅跑 JS 单测 + `--web-only` 部署 |
| **③ 路线数据 / 算法 / 核心代码改动** | `config/route_config.json`、`levelup/rng/**`、`modules/**`、`build_site.py`、`tests/**` | `bash levelup/rng/build.sh`（或 `python3 build_site.py`）+ `python3 scripts/fast_verify.py --all --workers 2 --record-ledger` | 跑全套单测 + 全量构建 + 39 项 checks |

涉及路线快照、规划规则或核心代码改动时，推荐一键分层并行验证（等价覆盖全部 JS 单测 + Python 单测 + 39 项 checks + 7 个分域并行 Playwright E2E，并自动输出耗时分布）：

```bash
# 1. 重建数据与网页（改了路线快照/规则需先跑 bash levelup/rng/build.sh；只改前端用 --web-only；单改某模块用 --only <mod>）
python3 build_site.py

# 2. 迭代期极速验证（<10s，不含浏览器）或单域 E2E（~10s）
python3 scripts/fast_verify.py --fast
python3 scripts/fast_verify.py --e2e route

# 3. 提交前全量并行验证（同时记录性能台账）
python3 scripts/fast_verify.py --all --workers 2 --record-ledger
```

若有意修改了规划规则或推进了角色实机快照导致 `G1` 快照变化：
1. 必须先核对 `checks.py` 输出的逐角色收益/成本 diff（按同样多的乱数窗口比较，点数/加权分/金币/训练分开报告）。
2. 在 `levelup/rng/decisions.json` 追加记录（包含 `date`、`scope`、`rule`、`where`）。
3. 确认无误后执行 `python3 levelup/rng/checks.py --update-golden` 并重跑 `python3 levelup/rng/export_data.py`。
