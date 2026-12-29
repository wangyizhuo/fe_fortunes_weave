"""确定性按角色粒度的 SHA-256 磁盘缓存（.cache/fe_rng_cache/）。

设计原则：
  - 仅按单角色精准切片做指纹（代码文件 + 共享成长/职业/角色表 + 该角色的 current_stats/观星记录/route_config 切片），
    更新某 1~3 个角色的实机截图时，其余未变动角色 100% 命中缓存（~1ms）。
  - 环境变量 FE_NO_CACHE=1 可随时彻底绕过磁盘缓存，保证冷算与 CI 复算口径完全一致。
  - 原子写入（临时文件 + os.replace），支持 build.sh 多进程并发安全读写。
  - 通过 timing.count() 上报精确的 rng_cache.hit / rng_cache.miss 遥测计数。
"""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Callable

import timing

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CACHE_DIR = ROOT / ".cache" / "fe_rng_cache"
SCHEMA_VER = "v1"

# 共享基础数据表（改动任意一项会刷新全部角色缓存）
SHARED_DATA_FILES = (
    "levelup/rng/growth_data.json",
    "levelup/rng/fw_classes.json",
    "levelup/rng/fw_characters.json",
    "levelup/rng/fw_mounts.json",
    "levelup/rng/weights.json",
)

# 路由配置中按角色名索引的 dict 字段（只取目标角色切片，未改动角色不失效）
_PER_CHAR_DICT_KEYS = (
    "owned",
    "exclude",
    "required",
    "requiredAdv",
    "advRolePlan",
    "skipTake",
    "prefer",
    "levelFix",
    "extraAfter",
    "recordFix",
    "keepAfterShot",
    "boost",
    "confident",
    "tiebreak",
    "examAtOverride",
    "trainCase",
    "trainToPass",
    "noSkipSeeds",
    "equalSeeds",
    "advClasses",
    "hiddenDone",
    "mount",
)

# 路由配置中以角色名列表存储的字段（仅记录 name in list 布尔值）
_PER_CHAR_LIST_KEYS = (
    "replanFromShot",
    "confirmedNewBest",
    "confirmedBaseline",
    "lockStrWeight",
    "p0",
    "p2",
)

# 不影响任何单角色种子/路线数学结果的纯展示或全局统计字段
_IGNORED_META_KEYS = (
    "schemaVersion",
    "description",
    "shotKey",
    "order",
    "examPassInventory",
)

_FILE_HASH_MEMO: dict[str, str] = {}
_SHARED_JSON_MEMO: dict[str, Any] = {}


def cache_enabled() -> bool:
    return os.environ.get("FE_NO_CACHE", "").strip() not in ("1", "true", "TRUE", "yes")


def _file_sha256(rel_path: str) -> str:
    hit = _FILE_HASH_MEMO.get(rel_path)
    if hit is not None:
        return hit
    p = ROOT / rel_path
    h = hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else "MISSING"
    _FILE_HASH_MEMO[rel_path] = h
    return h


def _load_json_memo(rel_path: str) -> Any:
    if rel_path not in _SHARED_JSON_MEMO:
        p = ROOT / rel_path
        _SHARED_JSON_MEMO[rel_path] = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else None
    return _SHARED_JSON_MEMO[rel_path]


def _char_config_slice(name: str, scope: str = "") -> dict[str, Any]:
    cfg = _load_json_memo("config/route_config.json") or {}
    out: dict[str, Any] = {}
    tiers_cfg = cfg.get("tiers") or {}
    p3_members = tiers_cfg.get("P3") if "P3" in tiers_cfg else (tiers_cfg.get("P2") or [])
    for k, v in cfg.items():
        if k in _IGNORED_META_KEYS:
            continue
        if k == "advRolePlan" and scope != "plan45" and name not in p3_members:
            # 非 P3 角色的 advRolePlan 仅用于 plan45 Lv35→45 角色定位分析；P3 角色的本命上级约束同步生效于主规划与 route_service
            continue
        if k == "advEarlyTimingRule" and scope != "plan45" and name not in (cfg.get("requiredAdv") or {}):
            # advEarlyTimingRule 仅影响 plan45 及配置了 requiredAdv 的角色，不击穿其余无上级必考角色的主规划缓存
            continue
        if k in ("p3Weight5Rule", "p2Weight5Rule") and name not in p3_members:
            # p3Weight5Rule 仅作用于 P3 角色，改动该规则绝不击穿其余非 P3 角色缓存
            continue
        if k == "routeMountRules" and name not in (cfg.get("mount") or {}):
            # routeMountRules 仅作用于挂载了坐骑的角色与元数据校验，不击穿无坐骑角色缓存
            continue
        if k in _PER_CHAR_DICT_KEYS and isinstance(v, dict):
            if name in v:
                out[k] = v[name]
        elif k in _PER_CHAR_LIST_KEYS and isinstance(v, list):
            out[k] = name in v
        elif k == "tiers" and isinstance(v, dict):
            out[k] = {tk: (name in tv) for tk, tv in v.items() if isinstance(tv, list)}
        elif k == "classes" and isinstance(v, dict):
            cls_slice: dict[str, Any] = {}
            for ck, cv in v.items():
                if ck in ("advExtra", "advGroup") and isinstance(cv, dict):
                    if name in cv:
                        cls_slice[ck] = cv[name]
                else:
                    cls_slice[ck] = cv
            out[k] = cls_slice
        else:
            out[k] = v
    return out


def _char_backup_slice(name: str) -> Any:
    raw = _load_json_memo("levelup/观星凹点模拟备份-导入.json")
    if isinstance(raw, dict):
        units = raw.get("units")
        if isinstance(units, dict):
            return units.get(name)
        if isinstance(units, list):
            return [u for u in units if isinstance(u, dict) and u.get("name") == name]
    return raw


def _char_stats_slice(name: str) -> Any:
    raw = _load_json_memo("levelup/rng/current_stats.json") or {}
    return raw.get(name) if isinstance(raw, dict) else None


def char_cache_key(
    scope: str,
    name: str,
    code_files: tuple[str, ...],
    extra_inputs: Any = None,
) -> str:
    h = hashlib.sha256()
    h.update(f"{SCHEMA_VER}|{scope}|{name}\0".encode("utf-8"))
    for cf in sorted(set(code_files) | set(SHARED_DATA_FILES)):
        h.update(f"{cf}:{_file_sha256(cf)}\0".encode("utf-8"))
    slice_obj = {
        "cfg": _char_config_slice(name, scope=scope),
        "stats": _char_stats_slice(name),
        "backup": _char_backup_slice(name),
        "extra": extra_inputs,
    }
    h.update(json.dumps(slice_obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    return h.hexdigest()[:24]


def cached_char_build(
    scope: str,
    name: str,
    code_files: tuple[str, ...],
    builder: Callable[[], Any],
    extra_inputs: Any = None,
) -> Any:
    if not cache_enabled():
        timing.count("rng_cache.bypass")
        return builder()

    key = char_cache_key(scope, name, code_files, extra_inputs=extra_inputs)
    sub = CACHE_DIR / scope
    path = sub / f"{key}.json"
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            timing.count("rng_cache.hit")
            return data
        except Exception:
            pass

    timing.count("rng_cache.miss")
    val = builder()
    try:
        sub.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(sub))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(val, f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp_name, path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
    except OSError:
        pass
    return val


def cached_kv(
    scope: str,
    key_obj: Any,
    builder: Callable[[], Any],
) -> Any:
    """通用确定性纯函数结果磁盘缓存（如 make_summary 蒙特卡洛期望表）。FE_NO_CACHE=1 时严格绕过。"""
    if not cache_enabled():
        timing.count(f"rng_cache.{scope}_bypass")
        return builder()

    raw = json.dumps(key_obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    key = hashlib.sha256(f"{SCHEMA_VER}|{scope}|{raw}".encode("utf-8")).hexdigest()[:24]
    sub = CACHE_DIR / scope
    path = sub / f"{key}.json"
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            timing.count(f"rng_cache.{scope}_hit")
            return data
        except Exception:
            pass

    timing.count(f"rng_cache.{scope}_miss")
    val = builder()
    try:
        sub.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=str(sub))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(val, f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp_name, path)
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
    except OSError:
        pass
    return val
