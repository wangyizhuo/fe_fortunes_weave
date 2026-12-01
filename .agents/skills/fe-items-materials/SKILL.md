---
name: fe-items-materials
description: 更新万紫千红的城镇商店物品、范达尔商会以物易物或采集/钓鱼材料反查数据时使用。
---

# 道具 / 材料采集模块修改指南（fe-items-materials）

## 职责边界
- **纯配置与原始表**：`config/items_config.json`、`dietrich/shops-src/weapons.tsv`
- **纯业务逻辑**：`modules/items/catalog.py`、`modules/items/service.py`（`dietrich/shops-src/build.py` 为 CSV 导出入口）
- **前端核心与视图**：`web/js/core/items_logic.js`、`web/js/views/items_view.js`

## 修改规范
1. 新增商店非武器道具、翻译映射、地名或以物易物戒指 → 只改 `config/items_config.json`。
2. 新增武器行 → 追加到 `dietrich/shops-src/weapons.tsv`，并确保 `config/items_config.json` 的 `weaponNames` 和 `towns` 已包含对应日文键。
3. 以物易物的材料字段需遵循 `材料名x数量`（多项用逗号分隔），以便 `parse_materials()` 自动生成「采集材料反查表」。
4. **商店/地点回复与外部链接实测守则**：
   - 回答商店价格、材料采集点、以物易物或城镇路线时，**必须按用户当前所处篇章/部数与名声等级区分**（例如第 1 部无复兴系统，不可混入第 3 部救世篇限定商店或复兴价格）。
   - 提及任何城镇、港口、采集点、迷宫或驿站时，自动附带指向 **`https://fireemblem.top/maps?...`** 的精确地图深链，并在发出前用 `curl -s -o /dev/null -w "%{http_code}" -L` 实测确认非 404，同时对照 `https://fireemblem.top/api/world-map` 校验 `chapter` 与点位 `focus` key（严禁使用 404 的 `/zh-CN/maps`）。

## 验证命令
```bash
python3 dietrich/shops-src/build.py
python3 build_site.py --data-only --only items
python3 -m unittest tests.test_modules -v
node --test web/tests/items_logic.test.js web/tests/explore_logic.test.js
```

