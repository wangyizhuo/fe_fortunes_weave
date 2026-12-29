#!/usr/bin/env python3
"""Agent PreToolUse 守卫钩子：禁止在普通问答/规划期间查询外部攻略站或游戏数据 API。

工作机制：
  - 支持读取 stdin JSON（Claude/Antigravity PreToolUse 规范：`{"tool_name": ..., "tool_input": ...}`）
    或通过命令行参数 `--tool <name> --input <text>` 进行单测校验。
  - 默认策略（普通问答与日常迭代）：
      * 拦截针对游戏 Wiki / 数据站（appmedia.jp / game8.jp / gamewith.jp / fireemblem.top /
        fire-emblem-fw.site / yuphastemple.com / kamikouryaku.com / serenesforest.net 等）的
        WebSearch / WebFetch / google_search / browse / curl / wget / urllib / requests 调用；
      * 始终放行本机程序化查询（`scripts/query_db.py`、`modules/db/build_db.py`、`fast_verify.py` 等）；
      * 始终放行专用数据更新核验入口（`scripts/verify_external_data.py`、`scripts/sync_metadata.py`）
        以及 Git / GitHub / Google Drive 操作；
      * 仅当显式设置环境变量 `FE_ALLOW_EXTERNAL_VERIFY=1`（本地游戏静态数据更新核验阶段）时才允许外部核验。
  - 退出码：0 = 放行；2 = 拦截并输出原因到 stderr。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from typing import Any

EXTERNAL_GAME_DOMAINS = (
    "appmedia.jp",
    "game8.jp",
    "gamewith.jp",
    "fireemblem.top",
    "fire-emblem-fw.site",
    "yuphastemple.com",
    "kamikouryaku.com",
    "serenesforest.net",
    "kmhgame.com",
)

GAME_QUERY_KEYWORDS = (
    "万紫千红",
    "万缕千丝",
    "万紫千紅",
    "banshisenkou",
    "fe-banshisenko",
    "fefw",
    "fortune's weave",
    "fortunes weave",
    "シドー",
    "ディートリヒ",
    "侍道",
)

ALLOWED_VERIFY_SCRIPTS = (
    "scripts/verify_external_data.py",
    "scripts/sync_metadata.py",
)

ALLOWED_REDDIT_TIERLIST_URLS = (
    "reddit.com/r/fe_fortunes_weave",
    "reddit.com/r/fireemblem",
)

REDDIT_TIERLIST_KEYWORDS = (
    "tier list",
    "tierlist",
    "community tier",
    "retier",
    "梯队",
    "强度榜",
)

SEARCH_TOOLS = {"google_search", "websearch", "web_search", "browse", "webfetch", "web_fetch", "google:browse"}
SHELL_TOOLS = {"bash", "run_command", "shell"}
NET_CMD_RE = re.compile(r"\b(curl|wget|httpie|urllib\.request|requests\.get|requests\.post)\b", re.I)


def is_allowed_reddit_tierlist_query(low: str) -> bool:
    """用户明确授权：允许查询 Reddit（r/FE_Fortunes_Weave、r/fireemblem）社区 Tier List 讨论贴。"""
    if any(dom in low for dom in EXTERNAL_GAME_DOMAINS):
        return False
    if any(u in low for u in ALLOWED_REDDIT_TIERLIST_URLS):
        return True
    if "reddit" in low and any(kw in low for kw in REDDIT_TIERLIST_KEYWORDS):
        return True
    return False


def evaluate_tool_call(tool_name: str, tool_input: Any, env: dict[str, str] | None = None) -> tuple[bool, str]:
    """纯函数评估某次工具调用是否符合「普通问答纯本机、仅数据更新核验与 Reddit Tier List 外网查询放行」规则。"""
    env_map = env if env is not None else os.environ
    if env_map.get("FE_ALLOW_EXTERNAL_VERIFY") == "1":
        return True, "FE_ALLOW_EXTERNAL_VERIFY=1 已开启，放行外部数据核验。"

    tname = (tool_name or "").strip().lower()
    raw_text = json.dumps(tool_input, ensure_ascii=False) if not isinstance(tool_input, str) else tool_input
    low = raw_text.lower()

    # 1. 直接搜索/浏览工具：放行经授权的 Reddit Tier List 查询；禁止在普通问答中搜其他游戏 Wiki/攻略站
    if tname in SEARCH_TOOLS:
        if is_allowed_reddit_tierlist_query(low):
            return True, "经用户授权的 Reddit Tier List 外网查询，放行。"
        if any(dom in low for dom in EXTERNAL_GAME_DOMAINS) or any(kw.lower() in low for kw in GAME_QUERY_KEYWORDS):
            return (
                False,
                "⛔ [Local-Only Q&A Hook] 本地 out/data/fefw.db 已完整包含游戏数据，普通问答严禁外部搜索/抓取攻略站！"
                "请改用 `python3 scripts/query_db.py`（如 `--class` / `--plan45` / `--char` / `--map-pin` / `--unlock` / SQL）；"
                "仅当更新本地游戏静态数据时运行 `python3 scripts/verify_external_data.py --verify-remote`（另已授权放行 Reddit 社区 Tier List 查询）。",
            )
        return True, "非游戏数据外部搜索，放行。"

    # 2. Shell 命令：放行专用核验脚本、Reddit Tier List 查询与纯本机脚本；拦截临时 curl/urllib 查外部游戏站
    if tname in SHELL_TOOLS:
        cmd = (
            str(tool_input.get("command") or tool_input.get("CommandLine") or "")
            if isinstance(tool_input, dict)
            else str(tool_input or "")
        )
        cmd_low = cmd.lower()
        if any(sc in cmd_low for sc in ALLOWED_VERIFY_SCRIPTS):
            return True, "专用外部核验/同步脚本，放行。"
        if is_allowed_reddit_tierlist_query(cmd_low):
            return True, "经用户授权的 Reddit Tier List 外网查询，放行。"
        if NET_CMD_RE.search(cmd) and any(dom in cmd_low for dom in EXTERNAL_GAME_DOMAINS):
            return (
                False,
                "⛔ [Local-Only Q&A Hook] 禁止在普通问答中用 curl/urllib 直接抓取外部游戏站！"
                "请直接通过 `python3 scripts/query_db.py` 查询本机 SQLite；"
                "仅当更新本地游戏静态数据时使用 `python3 scripts/verify_external_data.py --verify-remote`。",
            )
        return True, "本地命令放行。"

    return True, "工具调用放行。"


def main() -> int:
    ap = argparse.ArgumentParser(description="万紫千红 Agent 外部查询拦截 Hook")
    ap.add_argument("--tool", default="", help="显式测试工具名")
    ap.add_argument("--input", default="", help="显式测试工具输入文本或 JSON")
    args = ap.parse_args()

    if args.tool:
        try:
            parsed: Any = json.loads(args.input) if args.input.strip().startswith("{") else args.input
        except json.JSONDecodeError:
            parsed = args.input
        ok, msg = evaluate_tool_call(args.tool, parsed)
    else:
        raw = sys.stdin.read().strip()
        if not raw:
            return 0
        payload = json.loads(raw)
        ok, msg = evaluate_tool_call(
            str(payload.get("tool_name") or payload.get("tool") or ""),
            payload.get("tool_input") if "tool_input" in payload else payload.get("input", ""),
        )

    if not ok:
        print(msg, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
