---
name: fe-perf-optimization
description: 进行《火焰纹章：万紫千红》网站与 Agent 命令/Prompt 全链路性能优化、分析历史 Trajectory 瓶颈、使用分层并行验证（fast_verify.py）、维护 phase/nature/purpose/module Instrumentation 与每轮耗时分布复盘（turn_timer.py / perf_ledger.jsonl）时使用。
---
# 网站 + 命令/Prompt 全链路 Instrumentation、轨迹挖掘与持续优化（fe-perf-optimization）

## 1. 统一遥测分类维度（覆盖网站构建/渲染 + Agent 命令/Prompt 全链路）

任何构建流水线、数据同步、SQL 查询、测试验证、前端渲染以及单轮 Prompt 执行步骤，必须按以下四维分类记录：

| 维度 | 允许取值 | 说明 |
|---|---|---|
| `phase` | `ingest` / `index` / `query` / `edit` / `compute` / `build` / `verify` / `render` / `deploy` | 请求/流水线所处阶段 |
| `nature` | `io_network` / `io_disk` / `io_wait` / `compute_query` / `compute_plan` / `code_edit` / `serialize_build` / `verify_unit` / `verify_check` / `verify_e2e` / `render_dom` | 开销本质属性 |
| `purpose` | 如 `trajectory_mining` / `metadata_sync` / `sqlite_index` / `local_sql_lookup` / `mc_expect` / `bundle_data` / `parallel_e2e` | 业务目的标识 |
| `module` | 对应业务模块或脚本名（`route` / `explore` / `items` / `db` / `checks` / `build_site` / `query_db` / `browser_e2e` / `trajectory`） | 归属模块 |

## 2. 四套核心工具命令

1. **历史轨迹瓶颈挖掘**（`scripts/analyze_trajectory.py`）：
   - `python3 scripts/analyze_trajectory.py`：扫描全部历史后台任务日志、`out/build_history.tsv`、`out/perf_ledger.jsonl` 与 `out/turn_telemetry.jsonl`，自动量化各类命令的累计耗时、失败率、连续重试链（如单体 E2E 6 连重跑）与 Top 反模式。
2. **智能分层并行验证**（`scripts/fast_verify.py`）：
   - `python3 scripts/fast_verify.py --auto`：按 `git status` 自动裁切最小验证集并行执行。
   - `python3 scripts/fast_verify.py --fast`：并行跑 JS 单测 + Python 非浏览器单测 + 39 项 `checks.py`（<10s）。
   - `python3 scripts/fast_verify.py --e2e <domain>`：仅跑单域 Playwright E2E（`affinity` / `codex` / `route` / `all_tabs` / `pwa` / `sticky` / `unequal`，单域 ~8~15s）。
   - `python3 scripts/fast_verify.py --all --workers 2 --record-ledger`：全量并行验证（双进程均衡分桶 E2E）并将耗时与 Top Hotspots 写入 `out/perf_ledger.jsonl`。
3. **单轮 Prompt 耗时记录与复盘**（`scripts/turn_timer.py`）：
   - 每轮执行结束记录步骤耗时到 `out/turn_telemetry.jsonl` 并输出标准 **「⏱ 本次执行耗时分布与分析」**（阶段占比 + Top Hotspots + 返工次数 + 下步优化建议）。
4. **全链路基线与网页遥测**（`scripts/bench_telemetry.py` & `levelup/rng/timing.py` & `window.__FE_PERF__`）：
   - `python3 scripts/bench_telemetry.py --skip-tests --warm-build --out /tmp/tel_after.json`
   - `python3 levelup/rng/timing.py --record-ledger /tmp/build_timings.jsonl out/perf_ledger.jsonl --tag <标签>`

## 3. 从历史 Trajectory 提炼的 8 条必守提速铁律

1. **普通问答 100% 纯本机程序查询，严禁额外外网查询**：所有游戏事实/职业/转职/路线问答一律通过 `scripts/query_db.py` 毫秒级本机算出；只有本地游戏静态数据文件（`GAME_DATA_FILES`）更新时才运行 `scripts/verify_external_data.py --verify-remote`（由 `.githooks/pre-commit`、`.agents/hooks/guard_external_query.py` 与 `turn_timer.py` 政策告警共同守卫）。
2. **绝不在排错迭代期跑 80s 串行全量 E2E**：先用 `--fast` 或 `--e2e <单域>` 秒级定位，全部修完后再用 `fast_verify.py --all --workers 2` 并行验收。
3. **零 Schema 盲猜**：写 SQL 前先 `query_db.py --schema [表]`（~1ms）；查职业/Lv45 直接 `--class` / `--plan45`；做角色等乱数对比直接 `query_db.py --route-diff <角色> --exam <步:职业>`，杜绝 `python3 -c` 反复报错返工。
4. **零 `sleep` 轮询空转**：后台长任务交给系统 reactive wakeup 或并行处理独立文件，严禁多轮 `sleep 9` 空等。
5. **按变更类型分层构建**：纯数据改动用 `build_site.py --data-only --only <mod>`（<1s），纯前端用 `--web-only`（<0.1s），增量站点构建用 `build_site.py --incremental`（依赖 `modules/registry.py` 单一输入路径映射），仅路线算法/快照改动跑 `build.sh`（`FE_NO_CACHE=1` 保证 100% 零误差复现）。
6. **单角色 `rng_cache` 严格按角色切片，严禁全局字段误击穿**：`levelup/rng/rng_cache.py` 的 `_char_config_slice(name, scope)` 必须忽略纯展示元数据（如 `shotKey`、`examPassInventory`），将角色字典/角色列表（`owned`、`required`、`confirmedNewBest`、`replanFromShot`、`tiers` 等）裁剪到仅含当前 `name`，并将 `advRolePlan` 严格限定在 `scope == "plan45"`，保证单角色改动只重算该 1 名角色（其余 10 人 100% 命中缓存）。
7. **Service Worker 增量差量更新与零冗余后台重拉**：`web/sw.js` 在持久共享桶 `fe-fw-static-v2` / `fe-fw-data-v2` 中按 `sw-assets.js` 的单文件 SHA-256 `assetHashes` 差量更新；当已缓存 `./data/*.json` 的指纹与当前激活 `assetHashes` 一致时，直接命中本地缓存返回，禁止每次打开页面后台盲目重复下载 6MB+ 未变更 JSON，同时保持首屏冷启动 `window.__FE_PERF__.report().render.count == 1`。
8. **每轮交付必附耗时分布与优化分析**：在回复末尾调用 `scripts/turn_timer.py --record`（注意步骤耗时字段为 `"sec"` 秒），明确列出本轮 `phase`/`nature` 耗时占比、头号 Hotspot、返工次数及针对性优化建议。

