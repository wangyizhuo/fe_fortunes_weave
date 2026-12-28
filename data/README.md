# 数据（自动导出，只读）

由 `levelup/rng/export_data.py` 生成，`bash levelup/rng/build.sh` 最后会自动更新；
改数据请改 `levelup/rng/` 下的源文件（current_stats.json、run_plans.py 等，见 docs/ARCHITECTURE.md）。
`python3 levelup/rng/checks.py` 的 D5～D8 会检查这里是不是最新、种子链是否连续、能力和技能是否合理。

| 角色 | 优先级 | 规划起点 | 截图职业 | 到目标级 加权分 | Lv45 加权分 |
|---|---|---|---|---|---|
| [迪托利希](characters/迪托利希.md) | P0 | Lv31 | 剑客 | 108 | 217 |
| [法毕欧](characters/法毕欧.md) | P1 | Lv25 | 萨满巫师 | 118 | 262 |
| [艾丝梅拉尔达](characters/艾丝梅拉尔达.md) | P0 | Lv26 | 骑甲鸵兵 | 152 | 300 |
| [米迦艾拉](characters/米迦艾拉.md) | P0 | Lv27 | 士兵 | 139 | 244 |
| [杨界](characters/杨界.md) | P1 | Lv27 | 重装步兵 | 172 | 314 |
| [伊欧](characters/伊欧.md) | P2 | Lv25 | 战车兵 | 204 | 322 |
| [奇洛伊卡](characters/奇洛伊卡.md) | P1 | Lv21 | 弓箭手 | 213 | 337 |
| [努蒂奴](characters/努蒂奴.md) | P2 | Lv20 | 重装步兵 | 194 | 311 |
| [乌尔坦德](characters/乌尔坦德.md) | P2 | Lv22 | 牧师 | 200 | 354 |
| [哥莱亚斯](characters/哥莱亚斯.md) | P1 | Lv24 | 重装步兵 | 170 | 318 |
| [诺克裘拉](characters/诺克裘拉.md) | P1 | Lv22 | 平民 | 246 | 339 |

- `characters/<角色>.json / .md`：种子、观星记录（过去的成长）、等级、职业、能力、技能、权重、规划、吃饭喜好
- `classes.json`：职业数据和可考清单；`rules.json`：优先级、跳过条件等规则常数
- 装备、友好度：目前程序和表格里都没有，字段留空（null）待补
