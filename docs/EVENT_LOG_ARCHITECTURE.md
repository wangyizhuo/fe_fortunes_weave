# 统一事件溯源乱数日志与多用户架构规范（Unified Event-Sourced RNG Changelog · Schema v1）

本文档定义《火焰纹章：万紫千红》（`fe_fortunes_weave`）全站统一的 **Event-Sourced 乱数变更日志架构**，确保**服务器端（仓库 / 构建管线 / SQLite）**与**客户端（浏览器离线 / 多用户档案）**采用 100% 同构的数据格式，彻底消除前后端结构割裂，并为未来多用户并发协作打下可扩展地基。

---

## 1. 核心不变量（Invariants）

1. **每一次乱数使用与角色状态变更均为追加式事件（Append-Only Event）**：
   - 消耗 1 颗乱数的动作：`level_up`（升级）、`exam`（考试，无论过否均推进 1 步乱数）、`skip`（跳过）。
   - 不消耗乱数的动作：`change_class`（切换已有职业，0 金币 0 乱数）、`skill_update`（技能熟练度更新）、`snapshot_sync`（手动状态校准/快照同步）。
2. **Server 与 Client 100% 同构，唯一结构差异仅为 `source` 字段**：
   - `"server_data"`：**服务器端数据更改**（落盘于 [`config/rng_event_log.json`](../config/rng_event_log.json)，构建输出至 `out/data/route.json` 的 `chars[].eventLog` 与本机 SQLite `out/data/fefw.db` 的 `rng_events` 表）。
   - `"client_local"`：**网页本地更改**（浏览器在用户点击「确认完成 / 确认已换职 / 确认保存改动」时实时生成，按 `profileId` 分区持久化）。
   - 服务端接收客户端同步包时，无需做任何字段映射转换——只需调用 `modules.event_log.ingest_client_events()` 校验 Schema 并翻转 `source: "client_local" → "server_data"` 即可无损合入。
3. **跨语言确定性重放等价（Python ↔ JavaScript 1:1 Parity）**：
   - 后端 [`modules/event_log/service.py`](../modules/event_log/service.py)（`make_event` / `validate_event` / `replay_events`）与零 DOM 前端纯核心 [`web/js/core/event_log_logic.js`](../web/js/core/event_log_logic.js)（`createEvent` / `validateEvent` / `replayEvents`）保持完全一致的 Xorshift-31 推进公式、字段校验与状态折叠逻辑，并由 `tests/test_event_log.py` 跨语言对比测试守卫。
4. **多用户 / 多存档隔离（Multi-User `profileId` Partitioning）**：
   - 所有事件均携带 `profileId`（默认 `"default"`）与 `actor`。
   - 浏览器端通过 `fe-fw-profiles-v1` 按 `profileId` 独立存储每位玩家的事件日志与本地进度（默认主档同时镜像写回 `route-state2` 保持向下兼容）；支持在离线面板一键新建、切换、删除与导出独立档案。
   - SQLite `rng_events` 表以 `(profile_id, char_name, seq)` 建立复合索引，服务端与未来云端 API 可无缝按 `profileId` 水平扩展多租户存储，且所有静态游戏元数据与规划算法均保持无状态（Stateless）共享。

---

## 2. 标准 `RngEvent` Schema（`schemaVersion: 1`）

```json
{
  "schemaVersion": 1,
  "id": "evt:default:esmeralda:12:exam:123456789",
  "seq": 12,
  "profileId": "default",
  "char": "艾丝梅拉尔达",
  "slug": "esmeralda",
  "type": "exam",
  "source": "client_local",
  "consumesSeed": true,
  "seedBefore": 123456789,
  "seedAfter": 987654321,
  "roll": 96.19,
  "levelBefore": 24,
  "levelAfter": 24,
  "classBefore": "天翼兵",
  "classAfter": "骑甲鸵兵",
  "examTarget": "骑甲鸵兵",
  "examPassed": true,
  "examChance": 100.0,
  "gains": [],
  "gainsVec": [0, 0, 0, 0, 0, 0, 0, 0, 0],
  "skillsDelta": null,
  "stepKey": "1",
  "shotKey": "shot_1227",
  "at": "2026-12-27T16:40:00Z",
  "actor": "default",
  "note": "网页确认 Lv24 考试「骑甲鸵兵」通过"
}
```

### 字段说明

| 字段 | 类型 | 说明 |
|---|---|---|
| `schemaVersion` | `int` | 固定为 `1` |
| `id` | `string` | 确定性全局唯一事件 ID：`evt:<profileId>:<slug>:<seq>:<type>:<seedBefore>` |
| `seq` | `int` | 角色维度单调递增序号（从 1 开始） |
| `profileId` | `string` | 用户/存档分区 ID（默认 `"default"`） |
| `char` / `slug` | `string` | 角色中文名与稳定英文 slug |
| `type` | `enum` | `level_up` \| `exam` \| `skip` \| `change_class` \| `skill_update` \| `snapshot_sync` |
| `source` | `enum` | **`"server_data"`**（服务器端数据）或 **`"client_local"`**（网页本地更改）——唯一来源差异字段 |
| `consumesSeed` | `bool` | 是否消耗 1 颗乱数；为 `true` 时 `seedAfter === next_seed(seedBefore)`，为 `false` 时 `seedAfter === seedBefore` |
| `seedBefore` / `seedAfter` | `int \| null` | 31 位 Xorshift 乱数推进前后值 |
| `roll` | `float \| null` | 考试判定百分值 `0.00 ~ 99.99` |
| `levelBefore` / `levelAfter` | `int \| null` | 动作前后等级 |
| `classBefore` / `classAfter` | `string` | 动作前后职业 |
| `examTarget` / `examPassed` / `examChance` | `string\|null`, `bool\|null`, `float\|null` | 考试目标职业、是否通过及游戏实测/预估成功率 |
| `gains` / `gainsVec` | `string[]` / `int[9]` | 本步成长属性名与 9 维向量（`HP 力 魔 速 技 防 魔防 幸 魅`） |
| `skillsDelta` | `object \| null` | 技能熟练度变化增量（如 `{"枪": "A"}`） |
| `stepKey` / `shotKey` | `string` | 对应界面步骤键与快照批次键 |
| `at` / `actor` / `note` | `string` | UTC ISO-8601 时间戳、操作者标识与人类可读备注 |

---

## 3. 全链路数据流与零转换同步闭环

```mermaid
flowchart LR
  subgraph Client["浏览器端（多用户 profileId 隔离）"]
    UI["用户操作：确认升级 / 考试 / 仅换职 / 改技能"]
    ELJS["event_log_logic.js\n生成 RngEvent (source=client_local)"]
    LS["localStorage fe-fw-profiles-v1\n按 profileId 隔离"]
    PAST["#past 回顾时间线\n🌐 server_data + 💻 client_local"]
    UI --> ELJS --> LS --> PAST
  end

  subgraph Sync["同步通道（零字段转换）"]
    EXPORT["一键复制同步包 / 标准事件日志 JSON\n(source=client_local)"]
    INGEST["modules/event_log/service.py\ningest_client_events()\n校验 Schema + 翻转 source=server_data"]
    LS --> EXPORT --> INGEST
  end

  subgraph Server["仓库与构建管线（单点权威）"]
    CFG["config/rng_event_log.json\n(source=server_data)"]
    ROUTE["out/data/route.json\nchars[].eventLog"]
    DB["out/data/fefw.db\nrng_events 表 (profile_id 索引)"]
    CHK["checks.py D9 自动守卫\n链连续 + 零偏差"]
    INGEST --> CFG --> ROUTE
    CFG --> DB
    CFG --> CHK
    ROUTE --> PAST
  end
```

---

## 4. 可扩展性与多用户演进路径

- **零状态计算 + 轻量事件流**：规划器（`levelup/rng/`）与前端纯计算模块（`web/js/core/*_logic.js`）均无全局可变状态；任意用户的任意角色当前状态可由 `initialSnapshot + replayEvents(events)` 在 `<1ms` 内确定性重建。
- **单点注册与增量缓存**：`config/rng_event_log.json` 已注册于 [`modules/registry.py`](../modules/registry.py)，且仅当内容字节变化时才写盘，确保热构建缓存零误击穿。
- **未来后端化无缝对接**：当从静态站升级为多用户后端服务时，客户端仅需将 `exportProfileEnvelope()` 的 `events[]` POST 到服务端 `/api/v1/profiles/:profileId/events`，服务端直接调用现有 `ingest_client_events()` 持久化至关系库（同 `rng_events` 表结构），前端完全无需改动事件模型。
