---
name: fe-perf-optimization
description: 进行《火焰纹章：万紫千红》性能优化、排查前端渲染/网络或后端构建/规划耗时热点、维护全链路阶段（phase/nature/purpose/module）Instrumentation 与性能台账（perf_ledger.jsonl）时使用。
---

# 全链路分层 Instrumentation 与持续性能优化（fe-perf-optimization）

## 1. 统一遥测分类维度（禁止只打印裸耗时）

任何新增或改造的构建脚本、数据同步、SQL 查询、路线计算或前端渲染环节，必须按以下维度打点记录：

| 维度 | 允许取值 | 说明 |
|---|---|---|
| `phase` | `ingest` / `index` / `query` / `compute` / `build` / `verify` / `render` | 请求/流水线所处阶段 |
| `nature` | `io_network` / `io_disk` / `compute_query` / `compute_plan` / `serialize_build` / `verify_check` / `render_dom` | 开销本质属性 |
| `purpose` | 如 `metadata_sync` / `sqlite_index` / `local_sql_lookup` / `build_explore` / `bundle_data` / `check_D` | 业务目的标识 |
| `module` | 对应业务模块或脚本名（`route` / `explore` / `items` / `db` / `checks` / `build_site` / `query_db` / `sync_metadata`） | 归属模块 |

## 2. 后端 Instrumentation API（`levelup/rng/timing.py`）

- Python 使用 `timing.timed(label, module=..., phase=..., nature=..., purpose=...)` 包裹阶段与 Hotspot。
- 产出 JSONL 日志后解析：
  - `python3 levelup/rng/timing.py --json <log.jsonl>` 输出 `byPhase`、`byNature`、`byPurpose`、`byModule`（含各模块头号 `topHotspot`）及全局 `topHotspots`。
  - `python3 levelup/rng/timing.py --record-ledger <log.jsonl> out/perf_ledger.jsonl --tag <标签>` 追加记录性能台账。

## 3. 前端 Instrumentation API（`web/js/core/perf_logic.js` + `window.__FE_PERF__`）

- `window.__FE_PERF__.report()` 提供：
  - `boot`（`dataLoadMs` / `bootToFirstRenderMs` / `bootTotalMs`）
  - `network`（分文件 `fetchMs` / `parseMs` / `transferBytes` / `decodedBytes` / `fromCache`）
  - `render`（`p50Ms` / `p95Ms` / `maxMs` / `byView` 拆解 `computeMs` vs `domMs`）
  - `hotspots`（`byPhase.{networkMs, computeMs, domMs}`、`slowestViews`、`slowestFetches`）

## 4. 持续优化标准闭环

1. **基线采样**：`python3 scripts/bench_telemetry.py --skip-tests --warm-build --out /tmp/tel_before.json`。
2. **定位头号 Hotspot**：按 `topHotspots` / `hotspots.slowestViews` / `slowestFetches` 定位最高占比瓶颈（如同步布局重排 `getComputedStyle` / `getBoundingClientRect`、重复 `json.dumps`、全量首屏阻断拉取、无缓存 DP 重算）。
3. **实施纯逻辑 / 缓存 / 按需加载优化**，保证：
   - 缓存可旁路（`FE_NO_CACHE=1` 必须与缓存结果 100% 一致）。
   - 冷启动不触发双渲染（`perf_rep.render.count == len(ALL_TABS)`）。
4. **对比复测与入账**：`python3 scripts/bench_telemetry.py --skip-tests --warm-build --out /tmp/tel_after.json && python3 scripts/bench_telemetry.py --compare /tmp/tel_before.json /tmp/tel_after.json`，并将真实对比数写入 `out/perf_ledger.jsonl`。
