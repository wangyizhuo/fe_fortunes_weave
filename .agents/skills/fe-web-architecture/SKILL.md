---
name: fe-web-architecture
description: 修改网页结构、CSS 样式、前端 JS 核心逻辑或网站构建脚本 build_site.py 时使用。
---

# 前端架构与数据解耦开发指南（fe-web-architecture）

## 分层架构与单点注册表
- `modules/registry.py`：**全站 7 大数据模块（`affinity` / `items` / `explore` / `classes` / `skills` / `route` / `changelog`）与配置 JSON 的单一权威注册表**。新增模块只需在此注册一次，`build_site.py`、`scripts/classify_changes.py`、`out/sw-assets.js` 与 `checks.py`（`A1`/`A3`/`A4`）自动同步。
- `web/index.html`：标准 HTML5 壳（含 `<!DOCTYPE html>`、`charset="utf-8"`、`viewport`），全站模块导航，**严禁内联业务 JSON**。
- `web/styles.css`：共享设计系统（深浅色主题、响应式表格、吸顶镜像表头、离线安全盘样式，移动端 `<=768px` 零横向溢出）。
- `web/js/core/*.js`：**零 DOM 依赖纯函数层**（UMD 导出，同时支持浏览器、Service Worker 与 Node.js）。严禁引用 `document.`、`localStorage`、`innerHTML`、`addEventListener`；每个 `*_logic.js` 必须配有 `web/tests/*_logic.test.js`（`checks.py A2` 自动守卫）。
- `web/js/state/store.js`：状态管理、`localStorage` 持久化、主快照消解（`reconcileSnapshot`）与辅助状态自动消解（`reconcileAuxState`）、安全盘单条撤销（`revertSyncItem`）与全量安全清空（`clearAllOfflineChanges`）。
- `web/js/ui/offline_ui.js` & `web/sw.js` & `modules/changelog/service.py`：
  - **SemVer 2.0.0 语义化版本号**：全站版本统一为 `MAJOR.MINOR.PATCH`（`manifest.json` / `changelog.json`，按 Git Tag 与 Conventional Commits 单调递增：`BREAKING`/`!:`→major，`feat`→minor，`fix`/`perf`/`chore`/快照→patch），`out/sw-assets.js` 为 `MAJOR.MINOR.PATCH+<sha256_10>`（`checks.py A1/A4` 自动校验）。
  - **按单文件 SHA-256 指纹的增量离线缓存**：使用持久共享桶 `fe-fw-static-v2` / `fe-fw-data-v2` / `fe-fw-meta-v2` / `fe-fw-fonts-v1`，依据 `out/sw-assets.js` 的 `assetHashes`（`offline_logic.planIncrementalCacheSync`）只拉取变更或缺失文件、原地复用全部未变更缓存，并在 `REFRESH_CACHE` 后按需热重载更新的数据模块（`hotReloadUpdatedModules`），明确展示本次更新的数据模块与复用缓存数。严禁将 `bundle_data.js`、`fefw.db`、`page_data.json` 打入 SW 预缓存（`checks.py A4` 守卫）。
  - **「🛡 待同步明细与安全盘」（`#syncSafetyPanel`）**：任何新增本地持久化字段必须同时接入 `sync_logic.reconcileAuxiliaryLocalState`（自动剔除与线上 `defaultDone` 一致的伪待同步项）与 `buildPendingSyncItems` / `revertPendingSyncItem`（支持可读明细、一键 `🎯 定位` 跳转高亮与两步安全 `↩ 撤销`）。
- `web/js/views/*.js`：按功能域拆分的纯渲染函数，所有用户输入和动态文本必须经 `U.esc()` 转义。
- `web/js/app.js`：HTTP 下通过 `fetch('./data/*.json')` 按首屏需用模块优先加载（保持冷启动 `render.count == 1`），空闲期后台预取其余模块并静默完成辅助快照消解，`file://` 下回退至 `./data/bundle_data.js`。

## 开发与验证流程
1. 新增或修改任何前端计算逻辑（状态推演、过滤、排序、增量缓存比对、待同步消解/撤销）→ 必须先写在 `web/js/core/*.js`，再在 `web/tests/*.test.js` 补单元测试。
2. 只改了前端代码时，用轻量构建即可，无需重跑规划算法：
   ```bash
   python3 build_site.py --web-only
   ```
3. 必跑验证（优先用分层并行工具）：
   ```bash
   node --test web/tests/*.test.js
   python3 levelup/rng/checks.py U6 U7 A1 A2 A3 A4
   python3 scripts/fast_verify.py --e2e pwa
   ```

## 外部链接守则
- 普通修改与问答一律从本机 `out/data/fefw.db`（`python3 scripts/query_db.py --map-pin <地名> --route <路线>`）读取已校验的 `https://fireemblem.top/maps?...` 深链，**严禁在普通任务中额外联网抓取外部站点**。
- 仅在首次写入全新外部 URL 到代码/配置时，使用 `curl -s -o /dev/null -w "%{http_code}" -L <url>` 实测确认 HTTP 2xx/3xx。


