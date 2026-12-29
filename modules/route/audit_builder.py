"""全生命周期成长偏离诊断数据构建器（入队基准 → 过去已升 → 未来 40 级观星）。

纯业务逻辑模块：
  - 读取 config/growth_audit_config.json（入队元数据、培养目标、因果融合规则、永久能力药）
  - 结合 levelup/rng/current_stats.json、di_full_chain.json、fw_characters.json、fw_classes.json、
    meals/four_routes_recruit.json、config/character_tiers.json 与 run_plans 实时快照
  - 生成嵌入 out/data/route.json["growthAudit"] 的结构化数据，供前端 web/js/core/audit_logic.js
    实时切换未来基准职业、切换「全盘/纯手操」口径并动态生成培养、因果融合与转型建议。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
RNG_DIR = ROOT / "levelup" / "rng"
if str(RNG_DIR) not in sys.path:
    sys.path.insert(0, str(RNG_DIR))

from fe_growth import STATS, level_up, next_seed  # noqa: E402
from planner import score  # noqa: E402
import run_plans as R  # noqa: E402
from modules.character_tiers import get_character_tier, load_character_tiers  # noqa: E402

KEYS = ["hp", "str", "mag", "spd", "dex", "def", "res", "lck", "cha"]
JOIN_FIX = {"迪托利希": {"spd": 10, "dex": 11}}
CLS_ALIAS = {"飞驼兵": "飞鸵兵"}
ROUTE_KEYS = ("凯伊", "迪托利希", "赛奥朵拉", "蕾达")


def _norm_cls(cls_name: str) -> str:
    return CLS_ALIAS.get(cls_name, cls_name)


def _load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return {} if default is None else default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _mount_bonus_for(name: str, cls_name: str, level: int) -> list[int]:
    """计算指定角色在某职业下的当前坐骑成长加成（严格校验坐骑类型匹配、战车兵 ×2 与迪线第1部坐骑可用规则）。"""
    if name not in R.MOUNT:
        return [0] * 9
    cls_info = (R.data.classes or {}).get(cls_name) or {}
    cls_mount_type = str(cls_info.get("mount") or "")
    if not cls_mount_type:
        return [0] * 9
    m_id, m_fn = R.MOUNT[name]
    m_lv = m_fn(level)
    m_raw = (R.data.mounts or {}).get(m_id)
    if not m_raw or m_lv < 1:
        return [0] * 9
    if str(m_raw.get("type") or "") != cls_mount_type:
        return [0] * 9
    from modules.route.config_loader import is_mount_available_in_part1_dietrich
    ok_avail, _scope, _lbl = is_mount_available_in_part1_dietrich(
        m_id, name, mount_type=cls_mount_type, rules=R.ROUTE_MOUNT_RULES
    )
    if not ok_avail:
        return [0] * 9
    stages = m_raw.get("growthStages") or []
    if not stages:
        return [0] * 9
    vec = list(stages[min(m_lv, len(stages)) - 1])
    mx = int(cls_info.get("mountX") or 1)
    return [v * mx for v in vec]


def _recorded_levelups_up_to(name: str, cur_lv: int) -> list[dict[str, Any]]:
    """提取某角色截至当前截图等级的全部逐级升级实录（含迪托利希 Lv1→25 完整反推链）。"""
    out: list[dict[str, Any]] = []
    seen_frm: set[int] = set()
    if name == "迪托利希":
        di_chain = _load_json(RNG_DIR / "di_full_chain.json", [])
        for row in di_chain:
            if row.get("kind") != "升级":
                continue
            lv_str = str(row.get("lv") or "")
            if "→" not in lv_str:
                continue
            frm = int(lv_str.split("→")[0].replace("Lv", ""))
            if frm < cur_lv and frm not in seen_frm:
                seen_frm.add(frm)
                out.append({
                    "frm": frm,
                    "to": frm + 1,
                    "cls": _norm_cls(str(row.get("cls") or "平民")),
                    "gains": [int(x) for x in row["g"]],
                })
    for r in R.records(name):
        if not r.get("ok"):
            continue
        frm = int(r["frm"])
        if frm >= cur_lv or frm in seen_frm:
            continue
        cls_name = _norm_cls(str(r.get("cls") or ""))
        gains = [int(x) for x in r["gains"]]
        if r.get("seed") is not None and cls_name:
            try:
                gains = [int(x) for x in level_up(r["seed"], R.data.growth(name, cls_name, frm), 2).gains]
            except Exception:
                pass
        seen_frm.add(frm)
        out.append({"frm": frm, "to": frm + 1, "cls": cls_name, "gains": gains})
    out.sort(key=lambda x: x["frm"])
    return out


def _floor_rescues(name: str, raw_now: list[int], fw_classes: dict[str, Any], core_stats: list[str]) -> list[dict[str, Any]]:
    """找出中级/上级职业中能通过转职保底直接补齐裸能力（尤其是核心属性）的候选职业。"""
    excluded = set(R.EXCLUDE.get(name, []))
    owned = set(R.OWNED.get(name, []))
    core_set = set(core_stats)
    hits: list[dict[str, Any]] = []
    for cname, c in fw_classes.items():
        tier = str(c.get("tier") or "")
        if tier not in ("中级", "上级") or cname in excluded or cname in owned:
            continue
        ms = [int((c.get("minStats") or {}).get(k, 0)) for k in KEYS]
        gains = [{"stat": STATS[i], "gain": ms[i] - raw_now[i], "isCore": STATS[i] in core_set}
                 for i in range(9) if ms[i] > raw_now[i]]
        if not gains:
            continue
        core_gain = sum(g["gain"] for g in gains if g["isCore"])
        tot_gain = sum(g["gain"] for g in gains)
        if core_gain >= 1 or tot_gain >= 3:
            hits.append({
                "cls": cname,
                "tier": tier,
                "coreGain": core_gain,
                "totalGain": tot_gain,
                "gains": gains,
            })
    hits.sort(key=lambda x: (-x["coreGain"], -x["totalGain"], 0 if x["tier"] == "中级" else 1, x["cls"]))
    return hits[:6]


def _four_routes_info(name: str, fr_chars: dict[str, Any]) -> dict[str, Any]:
    raw = fr_chars.get(name) or {}
    routes: list[dict[str, Any]] = []
    for rk in ROUTE_KEYS:
        info = raw.get(rk) or {}
        if not info.get("recruitable"):
            continue
        renown = info.get("renown")
        auto = bool(info.get("auto"))
        diff = str(info.get("difficulty") or ("自动加入" if auto else ""))
        routes.append({
            "route": rk,
            "auto": auto,
            "renown": renown,
            "support": info.get("support"),
            "difficulty": diff,
            "condition": str(info.get("condition") or ""),
        })
    others = [r for r in routes if r["route"] != "迪托利希"]
    # 按其他线入队容易度排序：自动加入最前，其次名声门槛由低到高
    others_sorted = sorted(others, key=lambda r: (0 if r["auto"] else 1, r["renown"] if r["renown"] is not None else 99))
    dt_entry = next((r for r in routes if r["route"] == "迪托利希"), None)
    return {
        "totalRoutes": len(routes),
        "canFuse": len(routes) >= 2,
        "dietrichEntry": dt_entry,
        "routes": routes,
        "bestOtherRoutes": others_sorted[:2],
    }


def build_growth_audit_data() -> dict[str, Any]:
    cfg = _load_json(ROOT / "config" / "growth_audit_config.json", {})
    fw_chars = {c["name"]: c for c in _load_json(RNG_DIR / "fw_characters.json", [])}
    fw_classes = {c["name"]: c for c in _load_json(RNG_DIR / "fw_classes.json", [])}
    fr_chars = (_load_json(ROOT / "meals" / "four_routes_recruit.json", {})).get("characters") or {}
    tiers_data = load_character_tiers()
    join_meta_map = cfg.get("joinMeta") or {}
    goals_map = cfg.get("charGoals") or {}

    items: list[dict[str, Any]] = []
    for name in R.ORDER:
        ch = fw_chars.get(name) or {}
        shot = R.shot(name)
        cur_lv = int(shot["level"])
        cur_cls = _norm_cls(str(shot["class"]))
        bonus = list(R.class_bonus(cur_cls))
        boost, boost_note = R.BOOST.get(name, ([0] * 9, "无"))
        boost = list(boost)
        display_stats = [int(x) for x in shot["stats"]]
        raw_now = [s - b - x for s, b, x in zip(display_stats, bonus, boost)]

        jm = join_meta_map.get(name) or {}
        base_lv = int(jm.get("baseLevel", ch.get("baseLevel", 1)))
        dt_join_lv = int(jm.get("dietrichJoinLevel", base_lv))
        start_cls = _norm_cls(str(jm.get("startClass") or ch.get("startClass") or cur_cls))
        join_mode = str(jm.get("mode") or "early_manual")
        join_note = str(jm.get("note") or "")

        wiki_base = [int((ch.get("baseStats") or {}).get(k, 0)) for k in KEYS]
        for k, v in JOIN_FIX.get(name, {}).items():
            wiki_base[KEYS.index(k)] = v

        rec_ups = _recorded_levelups_up_to(name, cur_lv)
        rec_got = [sum(r["gains"][k] for r in rec_ups) for k in range(9)]
        rec_exp = [0.0] * 9
        cls_counts: dict[str, int] = {}
        rec_steps_out: list[dict[str, Any]] = []
        for r in rec_ups:
            cls_counts[r["cls"]] = cls_counts.get(r["cls"], 0) + 1
            gr = list(R.data.growth(name, r["cls"], r["frm"]))
            for k in range(9):
                rec_exp[k] += max(0, min(100, gr[k])) / 100.0
            rec_steps_out.append({
                "lv": f"Lv{r['frm']}→{r['to']}",
                "cls": r["cls"],
                "gains": r["gains"],
                "growth": gr,
            })
        rec_exp = [round(x, 2) for x in rec_exp]
        rec_diff = [round(g - e, 1) for g, e in zip(rec_got, rec_exp)]

        first_rec_lv = rec_ups[0]["frm"] if rec_ups else cur_lv
        gap_n = 0 if join_mode in ("full_recorded", "wiki_lv15_base") else max(0, first_rec_lv - base_lv)

        if gap_n == 0:
            # 无未记录段：入队基准严格对齐 raw_now - rec_got，避免资料站 1 点笔误污染偏差
            eff_join_stats = [raw_now[k] - rec_got[k] for k in range(9)]
            gap_got = [0] * 9
            gap_exp = [0.0] * 9
        else:
            eff_join_stats = list(wiki_base)
            gap_got = [raw_now[k] - eff_join_stats[k] - rec_got[k] for k in range(9)]
            g_gap = list(R.data.growth(name, start_cls, base_lv))
            gap_exp = [round(gap_n * max(0, min(100, g_gap[k])) / 100.0, 2) for k in range(9)]
        gap_diff = [round(g - e, 1) for g, e in zip(gap_got, gap_exp)]

        past_got = [gap_got[k] + rec_got[k] for k in range(9)]
        past_exp = [round(gap_exp[k] + rec_exp[k], 1) for k in range(9)]
        past_diff = [round(past_got[k] - past_exp[k], 1) for k in range(9)]

        # 未来 40 级默认基线（按当前职业 + 若有坐骑计入坐骑）
        seed, _ = R.current_state(name)
        personal = list(R.data.characters[name])
        class_mod = list((R.data.classes.get(cur_cls) or {}).get("mod", [0] * 9))
        mount_bonus = _mount_bonus_for(name, cur_cls, cur_lv)
        eff_gr = [max(0, p + m + mb) for p, m, mb in zip(personal, class_mod, mount_bonus)]

        N, MAXS = 40, 20
        hits_all: list[list[int]] = []
        s = seed
        for _ in range(N + MAXS):
            hits_all.append([int(x) for x in level_up(s, eff_gr, 2).gains])
            s = next_seed(s)
        hits = hits_all[:N]
        fut_got = [sum(h[k] for h in hits) for k in range(9)]
        fut_exp = [round(N * max(0, min(100, eff_gr[k])) / 100.0, 1) for k in range(9)]
        fut_diff = [round(g - e, 1) for g, e in zip(fut_got, fut_exp)]
        fut_seg = [[sum(hits[i + j][k] for j in range(10)) for i in range(0, N, 10)] for k in range(9)]

        goal = dict(goals_map.get(name) or {})
        ct = get_character_tier(name, tiers_data)
        tier_key = R.tier_of(name)
        rule_tier = tier_key if tier_key in R.SKIP_RULE else ("P0" if name in R.P0 else ("P3" if name in R.P3 else "P2"))
        skip_rule = R.SKIP_RULE[rule_tier]

        # 与 stargaze_logic.js computeLongOutlook 逐位一致预计算默认职业的跳过曲线摘要
        w_vec = list(R.W[name])
        wsc = [score(h, w_vec) for h in hits_all]
        j_i, n_done, w_rec = 0, 0, 0
        while n_done < N and w_rec < MAXS:
            fut_slice = wsc[j_i + 1:min(len(hits_all), j_i + 16)]
            fut_avg = (sum(fut_slice) / len(fut_slice)) if fut_slice else wsc[j_i]
            c1 = wsc[j_i] <= skip_rule["cap"]
            c2 = wsc[j_i] <= fut_avg * (1 - skip_rule["pct"])
            if (c1 or c2) if skip_rule["or"] else (c1 and c2):
                w_rec += 1
            else:
                n_done += 1
            j_i += 1
            if j_i >= len(hits_all) - 1:
                break
        w_no_skip = score(fut_got, w_vec)
        if w_rec > 0:
            skip_ids = set(sorted(
                range(N + w_rec),
                key=lambda idx: (wsc[idx], sum(hits_all[idx]), -idx),
            )[:w_rec])
            tot_w = [0] * 9
            skip_lvs: list[int] = []
            n_up = 0
            for idx in range(N + w_rec):
                if idx in skip_ids:
                    skip_lvs.append(cur_lv + n_up)
                else:
                    for k in range(9):
                        tot_w[k] += hits_all[idx][k]
                    n_up += 1
            w_with_skip = score(tot_w, w_vec)
            soon_skips = [lv_x for lv_x in skip_lvs if lv_x < cur_lv + 10]
        else:
            w_with_skip = w_no_skip
            soon_skips = []

        mount_info = None
        if name in R.MOUNT:
            m_id, m_fn = R.MOUNT[name]
            m_lv = m_fn(cur_lv)
            m_raw = (R.data.mounts or {}).get(m_id)
            if m_raw and m_lv >= 1:
                stages = m_raw.get("growthStages") or []
                stage_vec = list(stages[min(m_lv, len(stages)) - 1]) if stages else [0] * 9
                mount_info = {
                    "id": m_id,
                    "name": m_raw.get("name") or m_id,
                    "type": m_raw.get("type") or "",
                    "bondLevel": m_lv,
                    "growthBonus": stage_vec,
                    "chariotBonus": [v * 2 for v in stage_vec],
                }

        tgt_lv = int(R.TARGET.get(name, 35))
        eff_required = list(dict.fromkeys(list(R.REQUIRED.get(name, [])) + R.active_required_adv(name, tgt_lv)))
        quick_classes = list(dict.fromkeys([
            cur_cls,
            *(goal.get("pivotCandidates") or []),
            *eff_required,
            *(R.OWNED.get(name) or []),
            "个人基础",
        ]))

        items.append({
            "name": name,
            "enName": ct.get("enName", ""),
            "tier": tier_key,
            "strengthTier": ct.get("strengthTier", ""),
            "pserTier": ct.get("pserTier", ""),
            "redditTier": ct.get("redditTier", ""),
            "redditRank": ct.get("redditRank"),
            "tierSummary": ct.get("tierSummary", ""),
            "weights": list(R.W[name]),
            "targetLevel": tgt_lv,
            "skipRule": {"cap": skip_rule["cap"], "pct": skip_rule["pct"], "or": bool(skip_rule["or"])},
            "owned": list(R.OWNED.get(name, [])),
            "required": eff_required,
            "excluded": list(R.EXCLUDE.get(name, [])),
            "mount": mount_info,
            "personal": personal,
            "join": {
                "baseLevel": base_lv,
                "dietrichJoinLevel": dt_join_lv,
                "startClass": start_cls,
                "mode": join_mode,
                "note": join_note,
                "baseStats": eff_join_stats,
                "wikiBaseStats": wiki_base,
            },
            "now": {
                "level": cur_lv,
                "curClass": cur_cls,
                "displayStats": display_stats,
                "classBonus": bonus,
                "boost": boost,
                "boostNote": boost_note,
                "rawStats": raw_now,
            },
            "past": {
                "gap": {
                    "levels": gap_n,
                    "fromLevel": base_lv,
                    "toLevel": first_rec_lv,
                    "assumedClass": start_cls,
                    "actual": gap_got,
                    "expected": [round(x, 1) for x in gap_exp],
                    "diff": gap_diff,
                    "totalActual": sum(gap_got),
                    "totalExpected": round(sum(gap_exp), 1),
                    "totalDiff": round(sum(gap_got) - sum(gap_exp), 1),
                },
                "recorded": {
                    "levels": len(rec_ups),
                    "fromLevel": first_rec_lv,
                    "toLevel": cur_lv,
                    "classesUsed": cls_counts,
                    "actual": rec_got,
                    "expected": [round(x, 1) for x in rec_exp],
                    "diff": rec_diff,
                    "totalActual": sum(rec_got),
                    "totalExpected": round(sum(rec_exp), 1),
                    "totalDiff": round(sum(rec_got) - sum(rec_exp), 1),
                    "steps": rec_steps_out,
                },
                "total": {
                    "levels": gap_n + len(rec_ups),
                    "actual": past_got,
                    "expected": past_exp,
                    "diff": past_diff,
                    "totalActual": sum(past_got),
                    "totalExpected": round(sum(past_exp), 1),
                    "totalDiff": round(sum(past_got) - sum(past_exp), 1),
                },
            },
            "future": {
                "seed": seed,
                "baseClass": cur_cls,
                "levels": N,
                "classMod": class_mod,
                "mountBonus": mount_bonus,
                "growth": eff_gr,
                "got": fut_got,
                "exp": fut_exp,
                "diff": fut_diff,
                "seg": fut_seg,
                "totalGot": sum(fut_got),
                "totalExp": round(sum(fut_exp), 1),
                "totalDiff": round(sum(fut_got) - sum(fut_exp), 1),
                "wGot": w_no_skip,
                "wExp": round(sum(e * w for e, w in zip(fut_exp, w_vec)), 1),
                "wRec": w_rec,
                "wNoSkip": w_no_skip,
                "wWithSkip": w_with_skip,
                "soonSkips": soon_skips,
            },
            "floorRescues": _floor_rescues(name, raw_now, fw_classes, goal.get("coreStats") or []),
            "fourRoutes": _four_routes_info(name, fr_chars),
            "magicProfile": {
                "spells": list((ch.get("learn") or {}).get("magic") or []),
                "hasRemoteHeal": ("远程圣疗" in ((ch.get("learn") or {}).get("magic") or []))
                or ("群体圣疗" in ((ch.get("learn") or {}).get("magic") or [])),
                "hasPhysic": "远程圣疗" in ((ch.get("learn") or {}).get("magic") or []),
                "hasFortify": "群体圣疗" in ((ch.get("learn") or {}).get("magic") or []),
                "hasRecover": "圣愈" in ((ch.get("learn") or {}).get("magic") or []),
                "hasWarpOrRescue": any(
                    x in ((ch.get("learn") or {}).get("magic") or [])
                    for x in ("传送", "救援", "救出")
                ),
            },
            "goal": goal,
            "quickClasses": quick_classes,
        })

    return {
        "schemaVersion": 1,
        "shotKey": R.SHOT_KEY,
        "horizon": 40,
        "stats": list(STATS),
        "fusionRules": cfg.get("fusionRules") or {},
        "statBoosters": cfg.get("statBoosters") or {},
        "mountedClasses": sorted(R.MOUNTED),
        "routeMountRules": dict(R.ROUTE_MOUNT_RULES),
        "chars": items,
    }
