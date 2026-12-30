"""
成长路线规划：已知种子后，决定接下来每一步种子怎么用。

每一步种子只有两种用法（见 fe_growth.py）：
  * 升级：用某个「已有职业」升 1 级。已有职业之间随时换，不推进种子，
          所以每一级都可以临时换成最划算的已有职业（包括转回低级职业）。
  * 考试：吃掉这一步（不涨能力）。考的是一个新职业的话，假定考过，
          之后的升级就多了这个职业可以用（例如考土匪、恶棍）。
          不想要新职业时，考任意一个初级职业当作纯跳过。

目标：升到目标等级为止，Σ(权重 × 加点) 最大。
限制：考试次数 ≤ K。对 K = 0,1,2,... 分别求最优路线，再按「每多考一次能多拿几分」给建议。

注意：
  * 默认考试一定通过。实际通过率看游戏里考试画面显示的 %（等级、技能等级越高越容易过）。
    没过也会推进种子，但拿不到新职业。
  * 只按成长率算，没考虑职业的能力补正、最低能力、技能和兵种精通。
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from fe_growth import STATS, GrowthData, level_up, level_up_gains, next_seed, exam_roll
import timing


@dataclass
class PlanRow:
    step: int                 # 第几步种子（从 0 数）
    seed: int
    action: str               # "升级" / "考试"
    cls: str                  # 升级用的职业 / 考的职业
    level_from: int | None    # 升级前等级（考试时为 None）
    gains: list[int]          # 升级时的加点；考试时为「这一步如果升级、用最好职业」的加点
    score: int
    compare: str              # 这一步各可用职业的得分
    alternatives: str = ""    # 换别的职业会涨「不同」的项（不是单纯少涨）
    balance_note: str = ""    # 均衡调整说明（为了补落后的能力，选了加权分不是最高的职业）
    bonus: int = 0            # 体格阈值加分：力量涨到 5 的倍数（体格 +1）时额外加的分
    str_note: str = ""
    floor: list = None        # 11-16：考进新职业时保底补上的项 [(能力, 原值, 补到)]
    skip_class: str = None    # 跳过时只能用会考过的初级考试 → 用掉的职业（11-16 Yizhuo：多拿职业不是好事）
    skip_fail: list = None    # 跳过时可以用、会考不过（不拿职业）的初级考试
    skip_left: int = None     # 跳过之后还剩几个没拿到的初级职业可以拿来跳过
    skip_none: bool = False   # 没有任何初级考试可以拿来跳过
    level_at: int = None      # 考试/跳过发生时的等级
    str_weight: int = None    # 该步实际生效的动态力量权重
    balance_detail: dict = None  # 均衡换职的完整结构化解释（原始权重/裸值/规则/调权结果/均衡分/破平依据）


@dataclass
class Plan:
    exams: int
    total: int
    rows: list[PlanRow]


DEFAULT_DYNAMIC_STR_WEIGHT_RULE = {
    "enabled": True,
    "modBase": 10,
    "remainders": (7, 8, 9),
    "lookaheadLevels": 5,
    "forcedWeight": 5,
}


def compute_dynamic_str_weight(
    base_str_weight: int,
    cur_str: int | None,
    normal_future_str_gains: tuple[int, ...] | list[int] = (),
    rule: dict | None = None,
) -> dict:
    """逐级动态力量权重纯函数方程（2026-12-23 Yizhuo）：
    若当前力量 cur_str 除以 10 的余数为 7~9（距下一个 10 的整数倍体格阈值差 1~3 点），
    且未来 5 级正常升级无法达到该 10 的整数倍体格阈值（cur_str + sum(gains[:5]) < next_10），
    则该角色在该级的力量权重恒为 5（且锁定为 5，不受均衡微调下调）。
    """
    cfg = DEFAULT_DYNAMIC_STR_WEIGHT_RULE if rule is None else rule
    base_w = int(base_str_weight)
    enabled = bool(cfg.get("enabled", True))
    mod_base = int(cfg.get("modBase", 10))
    lookahead = int(cfg.get("lookaheadLevels", 5))
    forced_w = int(cfg.get("forcedWeight", 5))
    rems = tuple(int(x) for x in cfg.get("remainders", (7, 8, 9)))

    if not enabled or cur_str is None or mod_base <= 0:
        return {
            "weight": base_w,
            "baseWeight": base_w,
            "active": False,
            "locked": False,
            "remainder": None,
            "nextThreshold": None,
            "gainInWindow": None,
            "projectedStr": None,
            "lookaheadLevels": lookahead,
            "note": "",
        }

    s_val = int(cur_str)
    rem = s_val % mod_base
    if rem not in rems:
        return {
            "weight": base_w,
            "baseWeight": base_w,
            "active": False,
            "locked": False,
            "remainder": rem,
            "nextThreshold": None,
            "gainInWindow": None,
            "projectedStr": None,
            "lookaheadLevels": lookahead,
            "note": "",
        }

    next_thr = ((s_val // mod_base) + 1) * mod_base
    window_gains = tuple(int(x) for x in (normal_future_str_gains or ())[: max(0, lookahead)])
    gain_sum = sum(window_gains)
    proj_str = s_val + gain_sum
    if proj_str >= next_thr:
        return {
            "weight": base_w,
            "baseWeight": base_w,
            "active": False,
            "locked": False,
            "remainder": rem,
            "nextThreshold": next_thr,
            "gainInWindow": gain_sum,
            "projectedStr": proj_str,
            "lookaheadLevels": lookahead,
            "note": "",
        }

    action_txt = (
        f"力权重 {base_w}→{forced_w}（锁定不降）"
        if base_w != forced_w
        else f"力权重锁定 {forced_w}（免受均衡下调）"
    )
    rem_range_txt = f"{min(rems)}~{max(rems)}" if rems else "7~9"
    note = (
        f"动态力权重：当前裸力 {s_val}（÷{mod_base} 余 {rem}；规则余{rem_range_txt}且{lookahead}级达不到整{mod_base}体格线→力权重恒{forced_w}），"
        f"未来 {lookahead} 级正常 +{gain_sum} 仅到 {proj_str}<{next_thr}，{action_txt}"
    )
    return {
        "weight": forced_w,
        "baseWeight": base_w,
        "active": True,
        "locked": True,
        "remainder": rem,
        "nextThreshold": next_thr,
        "gainInWindow": gain_sum,
        "projectedStr": proj_str,
        "lookaheadLevels": lookahead,
        "note": note,
    }


DEFAULT_ADV_EARLY_TIMING_RULE = {
    "enabled": True,
    "minTierRank": 3,
    "ptsPerEarlyLevel": 1.5,
    "minAdvUsedLevels": 1,
    "zeroUsePenalty": 3.0,
}


def compute_adv_timing_bonus(
    exam_lv: int,
    target_lv: int,
    adv_used_levels: int,
    rule: dict | None = None,
) -> float:
    """上级(Tier-3+)早转实战时效加分（2026-12-24 Yizhuo，纯函数，仅用于择时/比较，绝不计入真实成长分）。

    - 每比终点 target_lv 提前 1 级进入上级职业，计 ptsPerEarlyLevel 分（反映上级面板跳升、固有特技与实战周期价值）；
    - 若整个规划窗口内该上级职业升级使用级数 < minAdvUsedLevels（例如拖到 Lv44 考完即切回旧职，0 级使用），
      施加 zeroUsePenalty 扣分，避免算法为省几分纯成长把必考上级推迟到窗口末尾吃 0 级实战与 0 精通。
    """
    cfg = DEFAULT_ADV_EARLY_TIMING_RULE if rule is None else rule
    if not cfg or not cfg.get("enabled", True):
        return 0.0
    pts_per_lv = float(cfg.get("ptsPerEarlyLevel", 1.5))
    min_used = int(cfg.get("minAdvUsedLevels", 1))
    zero_pen = float(cfg.get("zeroUsePenalty", 3.0))
    rem = max(0, int(target_lv) - int(exam_lv))
    bonus = pts_per_lv * rem
    if int(adv_used_levels) < min_used:
        bonus -= zero_pen
    return round(bonus, 6)


def score(gains, weights):
    return sum(g * w for g, w in zip(gains, weights))


def gold_cost(gold, gpp):
    """手形金币折算为加权分扣分；gpp <= 0 或 None 表示本档（如 P0）不计金币成本。"""
    return 0.0 if not gpp or gpp <= 0 else gold / gpp


def gains_text(gains):
    return " ".join(STATS[i] + ("" if g == 1 else f"+{g}") for i, g in enumerate(gains) if g) or "—"



def exam_rate(d, g):
    """考试成功率公式（11-25 Yizhuo 游戏里读的数拟合，见 exam_rates_observed.json / checks E1）：
    技能都够、等级 ≥ 推荐等级 → 100%；否则 2 ×［(6 + 等级差) × (1 − 技能差段数 ÷ 6)］²，四舍五入，最高 100、最低 0。
    d = 等级 − 推荐等级，g = 技能还差几段（任选其一取差得最少的那项）。
    等级高于推荐且技能不够时没有游戏数据，保守按等级差 0 算。
    已知偏差：差的技能有两项时游戏比公式低（奇洛 轻骑兵 2% vs 4.5%，杨界 重装步兵 16% vs 18%），可能按技能经验算。"""
    if g <= 0 and d >= 0:
        return 100
    d = min(d, 0)   # 等级高于推荐、技能又不够：没有游戏数据，保守按刚好推荐等级算（Game8：差 1 段时 50～85%，公式给 50）
    x = (6 + d) * (1 - g / 6)
    if x <= 0:
        return 0
    return min(100, int(2 * x * x + 0.5))


class Planner:
    def __init__(self, data: GrowthData, name: str, seed: int, level: int, target_level: int,
                 owned: list[str], exam_options: list[str], weights: list[int], min_stats: int = 2,
                 required: list[str] = (), prefer: dict[str, float] | None = None,
                 stats: list[int] | None = None, balance_gap: int = 3, balance_step: float = 0.5,
                 exam_chance: dict[str, float] | None = None):
        self.data, self.name, self.weights, self.min_stats = data, name, weights, min_stats
        # 11-25 Yizhuo：比较路线按「用掉的乱数个数」，不按到第几级。每人固定 n_seeds 个乱数 =
        # 到目标级要升的级数 + EXTRA_SEEDS（给一场考试）；多考一场的路线结束等级低一级，不白拿一个乱数。
        self.level, self.target_level = level, target_level
        self.n_seeds = target_level - level + self.EXTRA_SEEDS
        self.owned = tuple(owned)
        self.exam_options = tuple(c for c in exam_options if c not in owned)
        self.required = tuple(required)   # 一定要考到的职业（例如为了拿精通技能）
        # 想多用的职业 → 每用它升一级加的「虚拟分」（例如练恶棍的兵种精通）。
        # 只用来在得分接近时偏向它，表里显示的仍是真实加权分。
        self.prefer = prefer or {}
        self.seeds = [seed]
        # 成长均衡：当前能力（显示顺序）。高权重（≥4）的几项里，某项比最低的那项多出 balance_gap 点以上时，
        # 每多 1 点，它的权重 −balance_step，落后那项的权重 +balance_step（各最多 ±2）。
        # 只影响「同一级选哪个职业」，不影响什么时候考试。
        self.stats = list(stats) if stats else None
        self.balance_gap, self.balance_step = balance_gap, balance_step
        # 考试成功率（游戏里显示的 %）。考试成败由种子决定：判定值 exam_roll < 成功率×10000 才过。
        # 填了成功率的职业，只在「这一步考得过」时才算拿到；没填的默认能过（页面会标出判定值）。
        self.exam_chance = exam_chance or {}
        self.confident = set()
        self.exam_req = {}          # 职业 -> (推荐等级, 技能差几段)
        self.tiebreak = []          # 同分时优先的职业（按顺序）
        # 体格阈值（Yizhuo 11-07，所有角色）：力量每到 5 的倍数体格 +1，那一点力量额外 +STR_BONUS 分
        self.str_bonus = self.STR_BONUS
        self.str_start = self.stats[1] if self.stats else None
        self.require_mid = False    # 路线里至少要考进一个新的中级职业（Yizhuo 11-06）
        self.dynamic_str_rule = dict(DEFAULT_DYNAMIC_STR_WEIGHT_RULE)
        self.lock_str_weight = False
        self.adv_early_timing_rule = dict(DEFAULT_ADV_EARLY_TIMING_RULE)
        self.p2_weight5_rule = None
        self.p2_allowed_adv = None
        self._exam_rolls = []
        self._growth_cache = {}
        self._res_cache = {}
        self._fut_memo = {}
        self._fut_avg_memo = {}
        self._fut_avg_lv_memo = {}
        self._bw_memo = {}
        self._dyn_str_wl_memo = {}

    @property
    def keep_classes(self):
        """考了但没用来升级也照样保留（不显示成跳过）的职业：必考 + 「跳过时顺便考到」的（skip_take，11-25 伊欧战车兵）。"""
        return set(self.required) | set(getattr(self, "skip_take", ()) or ())

    def seed_at(self, step):
        seeds = self.seeds
        while len(seeds) <= step:
            seeds.append(next_seed(seeds[-1]))
        return seeds[step]

    def _exam_roll_at(self, step):
        rolls = self._exam_rolls
        while len(rolls) <= step:
            rolls.append(exam_roll(self.seed_at(len(rolls))))
        return rolls[step]

    def _growth_for(self, cls, level):
        gc = self._growth_cache
        k = (cls, level)
        g = gc.get(k)
        if g is None:
            g = gc[k] = tuple(self.data.growth(self.name, cls, level))
        return g

    def result(self, step, level, cls):
        """第 step 步、等级 level 时用职业 cls 升级的 (得分, 加点)。"""
        rc = self._res_cache
        k = (step, level, cls)
        hit = rc.get(k)
        if hit is not None:
            return hit
        g_vec = self._growth_for(cls, level)
        gains = level_up_gains(self.seed_at(step), g_vec, self.min_stats)
        w = self.weights
        sc = (
            gains[0] * w[0] + gains[1] * w[1] + gains[2] * w[2] + gains[3] * w[3]
            + gains[4] * w[4] + gains[5] * w[5] + gains[6] * w[6] + gains[7] * w[7] + gains[8] * w[8]
        )
        out = (sc, gains)
        rc[k] = out
        return out

    def exam_value(self, step):
        """第 step 步考试的判定值（%）。"""
        return self._exam_roll_at(step) / 10_000

    # 没填游戏成功率的考试：判定值 ≥ UNKNOWN_CAP% 时保守按「过不了」算（要游戏显示接近 100% 才过），
    # 除非这个职业在 confident 里（技能、等级都够，预测 100%）。
    UNKNOWN_CAP = 90
    STR_BONUS = 3
    EXTRA_SEEDS = 1   # 11-25：到目标级的级数 + 1 个乱数（每人都要考一个中级）
    EARLY_EPS = 1e-4
    # 11-23 Yizhuo：考进新职业，早考和晚考差不多时越早越好（用它升级的级数多，熟练度更高）。
    # 「差不多」= 点数不少、金币不多、规划器内部分最多少这么多（约等于加权分 −3）
    EARLY_EXAM_TOL = 3.0

    def str_gain_bonus(self, cur_str, g):
        """当前力量 cur_str，这一级加点 g：跨过 5 的倍数几次 × STR_BONUS。"""
        if cur_str is None or not self.str_bonus or not g[1]:
            return 0
        return self.str_bonus * ((cur_str + g[1]) // 5 - cur_str // 5)

    def exam_pct(self, cls, level):
        """估计游戏显示的成功率（%）：填了游戏数字用游戏数字；否则按 exam_rate（等级差、技能差几段，见 run_plans.exam_req）。
        没有要求数据时返回 None。"""
        ch = self.exam_chance.get(cls)
        if ch is not None:
            return ch
        req = self.exam_req.get(cls)
        if cls in self.confident:
            if req is None:
                return 100
            req = (req[0], 0)     # 技能确认够了，但等级不够推荐等级时照样封顶
        if req is None:
            return None
        return exam_rate(level - req[0], req[1])

    def exam_ok(self, step, cls, level=None):
        lv_check = self.level if level is None else level
        tier_rank = _TIER_RANK.get(_TIER.get(cls, ""), 0)
        p2_adv = getattr(self, "p2_allowed_adv", None)
        if p2_adv is not None and tier_rank >= 3 and cls not in p2_adv:
            return False
        adv_min = getattr(self, "adv_exam_min_level", 32)
        if adv_min and tier_rank >= 3 and lv_check < adv_min:
            return False
        pct = self.exam_pct(cls, lv_check)
        roll = self._exam_roll_at(step)
        if pct is None:
            return roll < self.UNKNOWN_CAP * 10_000
        return roll < pct * 10_000

    def _parsed_dyn_str_rule(self):
        cfg = getattr(self, "dynamic_str_rule", None)
        if cfg is None:
            cfg = DEFAULT_DYNAMIC_STR_WEIGHT_RULE
        sig = (
            bool(cfg.get("enabled", True)),
            int(cfg.get("modBase", 10)),
            tuple(int(x) for x in cfg.get("remainders", (7, 8, 9))),
            int(cfg.get("lookaheadLevels", 5)),
            int(cfg.get("forcedWeight", 5)),
        )
        if self.__dict__.get("_dyn_str_sig") != sig:
            self._dyn_str_sig = sig
            self._dyn_str_parsed = (sig[0], sig[1], frozenset(sig[2]), sig[3], sig[4], cfg)
            self._dyn_str_memo = {}
            self._dyn_str_wl_memo = {}
            self._norm_fut_str_memo = {}
        return self._dyn_str_parsed

    def normal_future_str_gains(self, step, lv, cur_str=None, owned=None, lookahead=None) -> tuple[int, ...]:
        """从 (step, lv) 起连续正常升级 lookahead 级（默认 5 级：step..step+4），
        按角色原始权重 self.weights + 体格加分 + 同分职业阶级偏好挑选已有最佳职业时，逐级的力量加点元组。"""
        _, _, _, def_la, _, _ = self._parsed_dyn_str_rule()
        la = def_la if lookahead is None else int(lookahead)
        if la <= 0:
            return ()
        owned_t = tuple(owned) if owned is not None else tuple(self.owned)
        if not owned_t:
            return (0,) * la
        sb_val = self.str_bonus
        str_mod5 = (int(cur_str) % 5) if (cur_str is not None and sb_val) else None
        key = (step, lv, owned_t, str_mod5, la)
        memo = self.__dict__.setdefault("_norm_fut_str_memo", {})
        hit = memo.get(key)
        if hit is not None:
            return hit
        tie_map = self._tie_dict()
        tie_get = tie_map.get
        tie_fb = self._tie_terms()
        res = self.result
        fs = str_mod5
        gains = []
        for k in range(la):
            st_k = step + k
            lv_k = lv + k
            best_v = -1e18
            best_g1 = 0
            for x in owned_t:
                sc, g = res(st_k, lv_k, x)
                g1 = g[1]
                tx = tie_get(x)
                if tx is None:
                    tx = tie_fb(x)
                v = sc + (sb_val if (fs is not None and g1 and fs + g1 >= 5) else 0) + tx
                if v > best_v:
                    best_v = v
                    best_g1 = g1
            gains.append(best_g1)
            if fs is not None and best_g1:
                fs = (fs + best_g1) % 5
        out = tuple(gains)
        memo[key] = out
        return out

    def dynamic_str_weight_info(self, step, lv, cur_str, owned=None) -> dict:
        """计算 (step, lv, cur_str, owned) 处的动态力量权重结果字典（非余 7~9 时 O(1) 极速返回）。"""
        base_w1 = int(self.weights[1])
        perm_lock = bool(getattr(self, "lock_str_weight", False))
        enabled, mod_base, rem_set, lookahead, forced_w, cfg = self._parsed_dyn_str_rule()
        if not enabled or cur_str is None or mod_base <= 0:
            return {
                "weight": forced_w if perm_lock else base_w1,
                "baseWeight": base_w1,
                "active": perm_lock,
                "locked": perm_lock,
                "remainder": None,
                "nextThreshold": None,
                "gainInWindow": None,
                "projectedStr": None,
                "lookaheadLevels": lookahead,
                "note": f"力量权重永久锁定为 {forced_w}（不因均衡规则下调）" if perm_lock else "",
            }
        s_val = int(cur_str)
        rem = s_val % mod_base
        if rem not in rem_set:
            return {
                "weight": forced_w if perm_lock else base_w1,
                "baseWeight": base_w1,
                "active": perm_lock,
                "locked": perm_lock,
                "remainder": rem,
                "nextThreshold": None,
                "gainInWindow": None,
                "projectedStr": None,
                "lookaheadLevels": lookahead,
                "note": f"力量权重永久锁定为 {forced_w}（不因均衡规则下调）" if perm_lock else "",
            }
        owned_t = tuple(owned) if owned is not None else tuple(self.owned)
        key = (step, lv, s_val, owned_t, perm_lock)
        memo = self.__dict__.setdefault("_dyn_str_memo", {})
        hit = memo.get(key)
        if hit is not None:
            return hit
        fut_str = self.normal_future_str_gains(step, lv, s_val, owned_t, lookahead=lookahead)
        info = compute_dynamic_str_weight(base_w1, s_val, fut_str, cfg)
        if perm_lock and (not info.get("locked") or info.get("weight") != forced_w):
            info = dict(info)
            info["weight"] = forced_w
            info["active"] = True
            info["locked"] = True
            if not info.get("note"):
                info["note"] = f"力量权重永久锁定为 {forced_w}（不因均衡规则下调）"
        memo[key] = info
        return info

    def weights_at(self, step, lv, cur_str, owned=None) -> tuple[int, ...]:
        """返回 (step, lv, cur_str, owned) 处生效的 9 维整数能力权重元组。"""
        info = self.dynamic_str_weight_info(step, lv, cur_str, owned)
        w1 = info["weight"]
        if w1 == self.weights[1]:
            return tuple(self.weights)
        w = list(self.weights)
        w[1] = w1
        return tuple(w)

    def score_at(self, step, level, cls, cur_str=None, owned=None):
        """返回 (动态加权分, 加点)：当 cur_str 触发动态力量权重规则时自动按力权重=5 计分。"""
        base_sc, gains = self.result(step, level, cls)
        if cur_str is None:
            return base_sc, gains
        info = self.dynamic_str_weight_info(step, level, cur_str, owned)
        dw1 = info["weight"] - self.weights[1]
        if not dw1 or not gains[1]:
            return base_sc, gains
        return base_sc + gains[1] * dw1, gains

    def ranked(self, step, level, classes):
        """按（真实分 + 偏好分）从高到低排；返回 [(真实分, 职业), ...]。"""
        rows = [(self.result(step, level, c)[0], c) for c in classes]
        # 同分时优先用阶级高的职业（中级 > 初级 > 基础），顺便练兵种精通
        return sorted(rows, key=lambda x: (-(x[0] + self.prefer.get(x[1], 0)), -_TIER_RANK.get(_TIER.get(x[1], ""), 0), self._tb(x[1])))

    def ranked_at(self, step, level, classes, cur_str=None, owned=None):
        """按当前步动态力量权重计算的（真实分 + 偏好分）从高到低排；返回 [(真实分, 职业), ...]。"""
        if cur_str is None:
            return self.ranked(step, level, classes)
        info = self.dynamic_str_weight_info(step, level, cur_str, owned)
        dw1 = info["weight"] - self.weights[1]
        if not dw1:
            return self.ranked(step, level, classes)
        rows = []
        for c in classes:
            sc, g = self.result(step, level, c)
            rows.append((sc + (g[1] * dw1 if g[1] else 0), c))
        return sorted(rows, key=lambda x: (-(x[0] + self.prefer.get(x[1], 0)), -_TIER_RANK.get(_TIER.get(x[1], ""), 0), self._tb(x[1])))

    def _tb(self, cls):
        """同分同阶级时按 tiebreak 列表的顺序优先（列表外的排后面）。"""
        return self.tiebreak.index(cls) if cls in self.tiebreak else len(self.tiebreak)

    def best_plan(self, max_exams: int) -> Plan:
        if getattr(self, "rule_based", False):
            return self.rule_plan()
        return self.dp_plan(max_exams)

    def dp_plan(self, max_exams: int) -> Plan:
        cs0 = self.str_start

        @lru_cache(maxsize=None)
        def go(step, done, extra, exams_left, cs, nb=0):
            """返回 (之后能拿的最高分, 动作列表)。extra = 考到手的新职业；cs = 当前力量（用于体格阈值与动态力量权重）。"""
            if step == self.n_seeds:
                missing = [c for c in self.required if c not in extra]
                if self.require_mid and not any(_TIER_RANK.get(_TIER.get(c, ""), 0) >= 2 for c in extra):
                    missing.append("中级")
                return (0, ()) if not missing else (float("-inf"), ())
            usable = self.owned + extra
            lv = self.level + done
            fz = getattr(self, "forced", None)
            if fz and step < len(fz):   # 前面几步按给定的动作走（算「按 35 级路线走、之后再最优」用）
                a, c = fz[step]
                if a == "升级":
                    if c not in usable:
                        return (float("-inf"), ())
                    s, g = self.score_at(step, lv, c, cs, usable)
                    b = self.str_gain_bonus(cs, g) if cs is not None else 0
                    cs2 = (cs + g[1]) if cs is not None else None
                    rest, acts = go(step + 1, done + 1, extra, exams_left, cs2, nb)
                    return (s + self.prefer.get(c, 0) + b + rest, (("升级", c),) + acts)
                if exams_left <= 0:
                    return (float("-inf"), ())
                new = None if c == "跳过" or not self.exam_ok(step, c, lv) else c
                nxt = extra if new is None or new in extra else tuple(sorted(extra + (new,)))
                rest, acts = go(step + 1, done, nxt, exams_left - 1, cs, nb + 1)
                return (rest, (("考试", c),) + acts)
            # 选项 1：用已有职业升级（考虑体格阈值与动态力量权重）
            best = (float("-inf"), ())
            rk = self.ranked_at(step, lv, usable, cs, usable)
            for s, cls in rk:
                g = self.result(step, lv, cls)[1]
                b = self.str_gain_bonus(cs, g) if cs is not None else 0
                cs2 = (cs + g[1]) if cs is not None else None
                rest, acts = go(step + 1, done + 1, extra, exams_left, cs2, nb)
                v = s + self.prefer.get(cls, 0) + b + rest
                if v > best[0]:
                    best = (v, (("升级", cls),) + acts)
            # 剩下的考试次数不够考完必考职业时，只能先考
            need = sum(1 for c in self.required if c not in extra)
            if need > exams_left:
                best = (float("-inf"), ())
            # 选项 2：考试（考一个新职业，或纯跳过）
            # Yizhuo 11-08（P2）：这一级升级的加权分 ≥ skip_below 时不跳过（纯跳过、或考一个初级职业当跳过都不行）
            sb = getattr(self, "skip_below", None)
            lv_best = max((s for s, _ in rk), default=0) if sb is not None else None
            if exams_left > 0:
                for new in (None,) + tuple(sorted((c for c in self.exam_options if c not in extra),
                                                  key=lambda c: _TIER_RANK.get(_TIER.get(c, ""), 2))):
                    if new is not None and not self.exam_ok(step, new, lv):
                        continue
                    ac = getattr(self, "adv_cap", None)
                    if ac is not None and new is not None and _TIER_RANK.get(_TIER.get(new, ""), 2) >= 3 and \
                            sum(_TIER_RANK.get(_TIER.get(x, ""), 2) >= 3 for x in extra) >= ac:
                        continue   # 上级职业每人只转一次
                    mc = getattr(self, "mid_cap", None)
                    if mc is not None and new is not None and _TIER_RANK.get(_TIER.get(new, ""), 2) >= 2 and \
                            sum(_TIER_RANK.get(_TIER.get(x, ""), 2) >= 2 for x in extra) >= mc:
                        continue   # 限制中级职业个数（算「多转一个中级值多少」用）
                    if sb is not None and lv_best >= sb and new not in self.required and \
                            (new is None or _TIER_RANK.get(_TIER.get(new, ""), 2) < 2):
                        continue   # 升级够 sb 分：不当跳过用   # 这一步考这个职业会失败（等于纯跳过，已由 None 覆盖）
                    basic = new is None or _TIER_RANK.get(_TIER.get(new, ""), 2) < 2
                    bc = getattr(self, "basic_cap", None)
                    if bc is not None and basic and nb >= bc:
                        continue   # 初级/跳过次数固定（算「多转一个中级值多少」用）
                    nxt = extra if new is None else tuple(sorted(extra + (new,)))
                    rest, acts = go(step + 1, done, nxt, exams_left - 1, cs, nb + basic)
                    # Yizhuo 11-08：同分时，能考过的新职业优先于跳过，而且越早考越好（极小的虚拟分，只破平局）
                    # 同分的几个新职业里先取级别低的（手形便宜、门槛按初级算）
                    if new is not None:
                        rest += self.EARLY_EPS * (self.n_seeds - step)
                    gpp = getattr(self, "gold_per_pt", None)
                    if gpp:   # 11-08 晚：手形金币换成加权分扣掉（跳过按初级手形）
                        t = "初级" if new is None else _TIER.get(new, "中级")
                        rest -= self.permit_gold.get(t, self.permit_gold["中级"]) / gpp
                    if rest > best[0]:
                        best = (rest, (("考试", new or "跳过"),) + acts)
            return best

        best_score, actions = go(0, 0, (), max_exams, cs0)
        if best_score == float("-inf"):
            return None   # 这个考试次数下满足不了必考条件（必考职业 / 至少一个中级）
        raw_actions = actions
        actions, notes = self.rebalance(actions)
        # Yizhuo 11-08：转职到的职业后面没用来升级（也不是必考的）→ 只是为了跳过，就写「跳过」
        used = {c for a, c in actions if a == "升级"}
        actions = tuple(("考试", "跳过") if a == "考试" and c != "跳过" and c not in used and c not in self.keep_classes else (a, c)
                        for a, c in actions)
        rows = self._rows(actions)
        bdet_map = notes.get("balance_detail") or {}
        for r in rows:
            r.balance_note = notes.get(r.step, "")
            r.balance_detail = bdet_map.get(r.step)
        total = sum(r.score + r.bonus for r in rows if r.action == "升级")
        pl = Plan(sum(a == "考试" for a, _ in actions), total, rows)
        pl.raw_actions = raw_actions
        return pl

    # ================= 11-08 晚：规则式规划（Yizhuo 定的逻辑，取代按 K 次转职求最优的 DP） =================
    # 每一级：先按「均衡后的权重 + 体格加分」挑已有职业里最好的升级；
    #   这一级最好的分 < 跳过阈值 → 不升级，用这个种子转职：有「要转的职业」且这一步能过就转职，否则跳过；
    #   要转的职业（必转 + 值得转的）如果一直遇不到低分级，就在「升级分 < 该职业手形价换算的分」的第一个能过的级转。
    # 要转哪些职业：从必转出发，逐个试加候选职业，净值（加权分 − 手形金币 ÷ 每分金币）变高才加。
    def _tie_dict(self):
        """同分时的微小偏好字典（阶级高 > 必考 > tiebreak 顺序）；required/tiebreak 变了会重算。"""
        key = (tuple(self.required), tuple(self.tiebreak))
        if self.__dict__.get("_tie_key") != key:
            self._tie_key = key
            req_set = set(self.required)
            d = {}
            for c in (*self.owned, *self.exam_options, *self.required):
                d[c] = 1e-6 * _TIER_RANK.get(_TIER.get(c, ""), 0) + 5e-7 * (c in req_set) - 1e-9 * self._tb(c)
            self._tie_map = d
            self._tie_req_set = req_set
        return self._tie_map

    def _tie_terms(self):
        """兼容旧调用：返回按职业查询偏好的函数。"""
        d = self._tie_dict()
        req_set = self._tie_req_set
        def tie(c):
            v = d.get(c)
            if v is None:
                v = d[c] = 1e-6 * _TIER_RANK.get(_TIER.get(c, ""), 0) + 5e-7 * (c in req_set) - 1e-9 * self._tb(c)
            return v
        return tie

    def count_switches(self, acts, before_lv: int = 36, start_cls: str | None = None) -> dict:
        """统计在达到 before_lv（默认 36 级）之前的实际换职（切职）次数与新职考试次数。"""
        cur = start_cls or getattr(self, "cur_class", None) or (self.owned[0] if self.owned else None)
        lv = self.level
        switches = 0
        exams = 0
        skips = 0
        for a, c in acts or ():
            if a == "升级":
                if lv < before_lv:
                    if cur and c != cur:
                        switches += 1
                    cur = c
                lv += 1
            else:
                if lv < before_lv:
                    if c in (None, "", "跳过"):
                        skips += 1
                    else:
                        exams += 1
        return {
            "switches": switches,
            "exams": exams,
            "skips": skips,
            "beforeLv": before_lv,
        }

    def _future15(self, step, lv, owned, w, cur_str):
        """跳过条件②用的「未来 15 级」每级最好分（含均衡权重和体格加分）。
        用有效成长率签名 gr_sig 替代裸 lv 做键：绝大多数职业成长率不随 lv 变化，命中率大幅提升且对战车兵/坐骑 100% 精确。"""
        str_bonus = self.str_bonus
        str_mod = (cur_str % 5) if (cur_str is not None and str_bonus) else None
        w_self = tuple(self.weights)
        use_raw_sc = (w == w_self)
        gf = self._growth_for
        gr_sig = tuple(gf(x, lv) for x in owned)
        key = (step, owned, w, str_mod, str_bonus, self.min_stats, gr_sig)
        memo = self.__dict__.setdefault("_fut_memo", {})
        hit = memo.get(key)
        if hit is not None:
            if timing.ENABLED:
                timing.COUNTERS["planner._future15_hit"] += 1
            return hit
        if timing.ENABLED:
            timing.COUNTERS["planner._future15_miss"] += 1
        fut = []
        fs = str_mod
        res = self.result
        for j in range(step + 1, step + 16):
            best_v = -1e18
            best_g1 = 0
            if use_raw_sc:
                for x in owned:
                    sc, g = res(j, lv, x)
                    g1 = g[1]
                    v = sc + (str_bonus if (fs is not None and g1 and fs + g1 >= 5) else 0)
                    if v > best_v:
                        best_v = v
                        best_g1 = g1
            else:
                w0, w1, w2, w3, w4, w5, w6, w7, w8 = w
                for x in owned:
                    g = res(j, lv, x)[1]
                    g1 = g[1]
                    v = (g[0] * w0 + g1 * w1 + g[2] * w2 + g[3] * w3 + g[4] * w4 + g[5] * w5 + g[6] * w6 + g[7] * w7 + g[8] * w8)
                    if fs is not None and g1 and fs + g1 >= 5:
                        v += str_bonus
                    if v > best_v:
                        best_v = v
                        best_g1 = g1
            fut.append(best_v)
            if fs is not None and best_g1:
                fs = (fs + best_g1) % 5
        memo[key] = fut
        return fut

    def _future15_avg(self, step, lv, owned, w, cur_str):
        """缓存的未来 15 级均分，避免 _sim 内层重复 sum(fut)/len(fut)。"""
        str_bonus = self.str_bonus
        str_mod = (cur_str % 5) if (cur_str is not None and str_bonus) else None
        gf = self._growth_for
        gr_sig = tuple(gf(x, lv) for x in owned)
        key = (step, owned, w, str_mod, str_bonus, self.min_stats, gr_sig)
        avg_memo = self._fut_avg_memo
        avg = avg_memo.get(key)
        if avg is not None:
            if timing.ENABLED:
                timing.COUNTERS["planner._future15_hit"] += 1
            return avg
        fut = self._future15(step, lv, owned, w, cur_str)
        avg = avg_memo[key] = sum(fut) / len(fut)
        return avg

    def _sim(self, targets, t_class=None, no_level=(), need_notes=True, _ok_cache=None, _block_info=None):
        tc = dict(t_class or {})
        no_lv = set(no_level or ())
        gpp = getattr(self, "gold_per_pt", 62.5)
        pg = getattr(self, "permit_gold", {"初级": 300, "中级": 500, "上级": 3000})
        t_skip = getattr(self, "skip_threshold", gold_cost(300, gpp))
        no_skip = getattr(self, "no_skip_steps", set())
        forced = getattr(self, "forced", None) or ()
        owned, pend = list(self.owned), [c for c in targets]
        cur_cls = getattr(self, "cur_class", None) or (owned[0] if owned else None)
        owned_t = tuple(owned)
        lv_pool = [x for x in owned if x not in no_lv] or owned if no_lv else owned
        lv_pool_t = tuple(lv_pool) if no_lv else owned_t
        stats = list(self.stats) if self.stats else None
        cur_str = self.str_start
        str_bonus = self.str_bonus
        min_stats = self.min_stats
        acts, notes, step, done, gold, total = [], {}, 0, 0, 0, 0
        if timing.ENABLED:
            timing.COUNTERS["模拟次数 _sim"] += 1
        reasons = (notes.setdefault("why", {})) if need_notes else None
        budget = getattr(self, "seed_budget", None)   # 11-17 Yizhuo：按用掉的乱数个数比，不按等级
        limit = self.n_seeds if budget is None else budget
        ea = getattr(self, "exam_at", None) or {}
        ea_vals = set(ea.values()) if ea else ()
        rule = getattr(self, "skip_rule", None)
        nss = set(getattr(self, "no_skip_seeds", ()) or ())
        skip_take = tuple(getattr(self, "skip_take", ()) or ())
        tie_map = self._tie_dict()
        tie_get = tie_map.get
        tie_fallback = self._tie_terms()
        res = self.result
        res_get = self._res_cache.get
        fut_avg = self._future15_avg
        fut_lv_memo = self._fut_avg_lv_memo
        fut_lv_get = fut_lv_memo.get
        seed_at = self.seed_at
        w_self = tuple(self.weights)
        w_self1 = int(w_self[1])
        w_float = tuple(float(x) for x in w_self)
        ok_cache = _ok_cache if _ok_cache is not None else {}
        ok_get = ok_cache.get
        exam_ok_fn = self.exam_ok
        bw_fn = self._balanced_weights_tuple
        bw_group = tuple(i for i in range(9) if w_self[i] in (4, 5))
        bw_len = len(bw_group)
        bw_memo = self._bw_memo
        bw_get = bw_memo.get
        b_gap = self.balance_gap
        b_step = self.balance_step

        def exam_ok_cached(st, cls, lv_):
            k = (st, cls, lv_)
            v = ok_get(k)
            if v is None:
                v = ok_cache[k] = exam_ok_fn(st, cls, lv_)
            return v

        pg_basic = pg["初级"]
        rule_cap = (rule["cap"] + 1e-6) if rule else 0.0
        rule_pct_mul = (1.0 - rule["pct"]) if rule else 0.0
        rule_or = rule["or"] if rule else False
        default_thr_cache = {}
        p2_w5_enabled = bool(self.p2_weight5_rule)

        dyn_info_fn = self.dynamic_str_weight_info
        dyn_enabled, dyn_mod_base, dyn_rem_set, _dyn_la, dyn_forced_w, _dyn_cfg = self._parsed_dyn_str_rule()
        perm_lock = bool(getattr(self, "lock_str_weight", False))
        default_w_str = dyn_forced_w if perm_lock else w_self1
        dyn_wl_memo = self._dyn_str_wl_memo
        dyn_wl_get = dyn_wl_memo.get
        timing_on = timing.ENABLED
        timing_counters = timing.COUNTERS

        while step < limit:
            lv = self.level + done
            if step < len(forced):
                a, c = forced[step]
                chosen_sc_g = None
            else:
                if need_notes:
                    dyn_info = dyn_info_fn(step, lv, cur_str, lv_pool_t)
                    w_str = dyn_info["weight"]
                    str_locked = dyn_info["locked"]
                else:
                    if not dyn_enabled or cur_str is None or dyn_mod_base <= 0 or (cur_str % dyn_mod_base) not in dyn_rem_set:
                        w_str = default_w_str
                        str_locked = perm_lock
                    else:
                        dwl_k = (step, lv, cur_str, lv_pool_t, perm_lock)
                        dwl = dyn_wl_get(dwl_k)
                        if dwl is None:
                            di_tmp = dyn_info_fn(step, lv, cur_str, lv_pool_t)
                            dwl = dyn_wl_memo[dwl_k] = (di_tmp["weight"], di_tmp["locked"])
                        w_str, str_locked = dwl
                dw1 = w_str - w_self1
                if stats is not None and bw_len >= 2:
                    st_proj = tuple(stats[i] for i in bw_group)
                    bw_k = (st_proj, w_self, w_str, str_locked, b_gap, b_step)
                    bw_hit = bw_get(bw_k)
                    if bw_hit is None:
                        w, why = bw_fn(tuple(stats), w_str, str_locked)
                        bw_memo[bw_k] = (w, why)
                    else:
                        w, why = bw_hit
                else:
                    w = (w_float[0], float(w_str), *w_float[2:]) if dw1 else w_float
                    why = ""
                w0, w1, w2, w3, w4, w5, w6, w7, w8 = w
                has_str = cur_str is not None and str_bonus
                str_mod = (cur_str % 5) if has_str else 0

                # 单遍扫描 lv_pool 同时求出均衡最优 best 与当前步整数动态权重最优 raw_best_cls
                best = None
                best_v = -1e18
                raw_best_cls = None
                raw_best_s = -1e18
                raw_best_sc = 0
                raw_best_tie = -1e18
                raw_best_g = None
                best_sc_g = None
                raw_sc_map = {} if (why and need_notes) else None

                for x in lv_pool:
                    hit_r = res_get((step, lv, x))
                    if hit_r is not None:
                        base_sc, g = hit_r
                    else:
                        base_sc, g = res(step, lv, x)
                    g1 = g[1]
                    sc = base_sc + (g1 * dw1 if (dw1 and g1) else 0)
                    sb = str_bonus if (has_str and g1 and str_mod + g1 >= 5) else 0
                    tx = tie_get(x)
                    if tx is None:
                        tx = tie_fallback(x)
                    rv = sc + sb
                    if rv > raw_best_s or (rv == raw_best_s and tx > raw_best_tie):
                        raw_best_s = rv
                        raw_best_sc = sc
                        raw_best_tie = tx
                        raw_best_cls = x
                        raw_best_g = g
                    if why:
                        bv = (g[0] * w0 + g1 * w1 + g[2] * w2 + g[3] * w3 + g[4] * w4 + g[5] * w5 + g[6] * w6 + g[7] * w7 + g[8] * w8) + sb + tx
                        if raw_sc_map is not None:
                            raw_sc_map[x] = (rv, g)
                    else:
                        bv = rv + tx
                    if bv > best_v:
                        best_v = bv
                        best = x
                        best_sc_g = (sc, g, sb)

                # 无损同分滞留：若上一级所在职业 cur_cls 在本级打出与最优 best 完全相同的 9 维加点，优先留在原职避免无效来回换职；
                # 若 best 为更高级的上级/最上级职业（Tier>=3），同加点仍优先切回上级以享受高面板补正与精通。
                if cur_cls is not None and cur_cls != best and cur_cls in lv_pool and best_sc_g is not None:
                    best_tr = _TIER_RANK.get(_TIER.get(best, ""), 0)
                    cur_tr = _TIER_RANK.get(_TIER.get(cur_cls, ""), 0)
                    if not (best_tr >= 3 and best_tr > cur_tr):
                        cur_hit = res_get((step, lv, cur_cls))
                        cur_base_sc, cur_g = cur_hit if cur_hit is not None else res(step, lv, cur_cls)
                        if cur_g == best_sc_g[1]:
                            best = cur_cls
                            best_sc_g = (best_sc_g[0], cur_g, best_sc_g[2])

                s_skip = raw_best_s
                p2_w5_skip = False
                if rule:
                    c1 = s_skip <= rule_cap
                    if not need_notes and ((rule_or and c1) or ((not rule_or) and (not c1))):
                        avg15 = None
                        c2 = False
                        want_skip = c1
                    else:
                        str_mod_k = str_mod if has_str else None
                        flv_k = (step, lv, lv_pool_t, str_mod_k, w_self, str_bonus, min_stats)
                        avg15 = fut_lv_get(flv_k)
                        if avg15 is None:
                            avg15 = fut_lv_memo[flv_k] = fut_avg(step, lv, lv_pool_t, w_self, cur_str)
                        elif timing_on:
                            timing_counters["planner._future15_hit"] += 1
                        c2 = s_skip <= avg15 * rule_pct_mul + 1e-6
                        want_skip = (c1 or c2) if rule_or else (c1 and c2)
                else:
                    avg15 = None
                    c1 = c2 = False
                    want_skip = s_skip < t_skip

                if not want_skip and raw_best_g is not None and p2_w5_enabled:
                    step_base_w_chk = (w_self[0], w_str, *w_self[2:])
                    if self.p2_w5_zero_skip_triggered(raw_best_sc, raw_best_g, step_base_w_chk):
                        want_skip = True
                        p2_w5_skip = True

                keep = bool(nss) and (seed_at(step) in nss)   # Yizhuo 指定保留的级：不跳也不考
                if keep:
                    want_skip = False
                    p2_w5_skip = False
                pick = None
                if not keep and pend:
                    for x in pend:
                        if ea_vals and x in ea_vals:
                            continue
                        if not exam_ok_cached(step, x, lv):
                            continue
                        thr = tc.get(x)
                        if thr is None:
                            thr = default_thr_cache.get(x)
                            if thr is None:
                                thr = default_thr_cache[x] = gold_cost(pg.get(_TIER.get(x, "中级"), 500), gpp)
                        if want_skip or s_skip < thr:
                            pick = x
                            break
                        elif _block_info is not None:
                            prev_min = _block_info.get(x)
                            if prev_min is None or s_skip < prev_min:
                                _block_info[x] = s_skip

                # 11-17：指定在这一步考（挑了用哪个种子考，见 _retime）
                if ea and step in ea and not keep:
                    ea_cls = ea[step]
                    if ea_cls not in owned and exam_ok_cached(step, ea_cls, lv):
                        pick = ea_cls
                        if pick not in pend:
                            pend = pend + [pick]

                if need_notes:
                    gains_skip = [STATS[i] for i, v in enumerate(raw_best_g) if v]
                    r_entry = {
                        "s": int(s_skip), "raw_s": int(s_skip), "best_cls": raw_best_cls,
                        "gains": gains_skip, "bal_why": "",
                        "want_skip": want_skip, "keep": keep, "pick": pick,
                        "str_w": w_str,
                    }
                    if p2_w5_skip:
                        r_entry["p2_w5_skip"] = True
                    if dyn_info["active"]:
                        r_entry["dyn_str"] = dyn_info["note"]
                    if rule:
                        r_entry["avg15"] = round(avg15, 2)
                        r_entry["c1"] = c1
                        r_entry["c2"] = c2
                    reasons[step] = r_entry

                if pick is not None:
                    a, c = "考试", pick
                    chosen_sc_g = None
                elif want_skip and step not in no_skip:
                    a, c = "考试", "跳过"
                    chosen_sc_g = None
                    # 11-25 Yizhuo：伊欧要跳过时用「考战车兵」来跳，保证拿到这个职业（skip_take，能考过才用）
                    for x in skip_take:
                        if x not in owned and exam_ok_cached(step, x, lv):
                            c = x
                            break
                else:
                    a, c = "升级", best
                    chosen_sc_g = best_sc_g
                    if need_notes and why:
                        raw_best = max(lv_pool, key=lambda x: (raw_sc_map[x][0], x == best))
                        if raw_best != best:
                            g0, g1 = raw_sc_map[raw_best][1], best_sc_g[1]
                            rv_orig = raw_sc_map[raw_best][0]
                            rv_pick = best_sc_g[0] + best_sc_g[2]
                            step_base_w = (w_self[0], w_str, *w_self[2:])
                            bdet = self.describe_balance_switch(
                                step=step,
                                lv=lv,
                                stats=stats,
                                pick_cls=best,
                                orig_cls=raw_best,
                                g_pick=g1,
                                g_orig=g0,
                                raw_score_pick=int(rv_pick),
                                raw_score_orig=int(rv_orig),
                                w_bal=w,
                                step_base_w=step_base_w,
                                why=why,
                                sb_pick=best_sc_g[2],
                                sb_orig=int(rv_orig - (raw_sc_map[raw_best][0] - (str_bonus if (has_str and g0[1] and str_mod + g0[1] >= 5) else 0))),
                            )
                            notes[step] = bdet["fullNote"]
                            notes.setdefault("balance_detail", {})[step] = bdet
            if a == "考试":
                if c != "跳过" and c is not None and exam_ok_cached(step, c, lv):
                    owned.append(c)
                    if cur_cls is None or _TIER_RANK.get(_TIER.get(c, ""), 0) >= _TIER_RANK.get(_TIER.get(cur_cls, ""), 0):
                        cur_cls = c
                    owned_t = tuple(owned)
                    if no_lv:
                        lv_pool = [x for x in owned if x not in no_lv] or owned
                        lv_pool_t = tuple(lv_pool)
                    else:
                        lv_pool = owned
                        lv_pool_t = owned_t
                    if c in pend:
                        pend.remove(c)
                    gold += pg.get(_TIER.get(c, "中级"), 500)
                else:
                    gold += pg_basic
                acts.append(("考试", c if c else "跳过"))
            else:
                if chosen_sc_g is not None:
                    sc, g, sb = chosen_sc_g
                else:
                    sc, g = self.score_at(step, lv, c, cur_str, owned_t)
                    sb = str_bonus if (cur_str is not None and str_bonus and g[1] and (cur_str % 5) + g[1] >= 5) else 0
                total += sc + sb
                if stats is not None:
                    stats = [stats[0] + g[0], stats[1] + g[1], stats[2] + g[2], stats[3] + g[3],
                             stats[4] + g[4], stats[5] + g[5], stats[6] + g[6], stats[7] + g[7], stats[8] + g[8]]
                if cur_str is not None:
                    cur_str += g[1]
                acts.append(("升级", c))
                cur_cls = c
                done += 1
            step += 1
        return tuple(acts), notes, total, gold, pend

    def rule_run(self, targets, must=(), no_level=(), need_notes=True, _ok_cache=None):
        """按规则走一遍（targets = 要转的职业，按优先顺序）；must 里的职业一定要转到（放宽转职分门槛直到转到）。
        返回 (动作, 均衡说明, 加权分, 手形金币, 没转到的) 或 None。"""
        gpp = getattr(self, "gold_per_pt", 62.5)
        pg = getattr(self, "permit_gold", {"初级": 300, "中级": 500, "上级": 3000})
        must = set(self.required) | set(must)
        tc = {}
        ok_cache = _ok_cache if _ok_cache is not None else {}
        tgt_list = list(targets)
        def _def_t(c):
            return gold_cost(pg.get(_TIER.get(c, "中级"), 500), gpp)
        for _ in range(40):
            block_info = {}
            acts, notes, total, gold, pend = self._sim(
                tgt_list, tc, no_level=no_level, need_notes=False, _ok_cache=ok_cache, _block_info=block_info
            )
            miss = [c for c in pend if c in must]
            if not miss:
                if need_notes:
                    acts, notes, total, gold, pend = self._sim(
                        tgt_list, tc, no_level=no_level, need_notes=True, _ok_cache=ok_cache
                    )
                return acts, notes, total, gold, pend
            # 如果任一 miss 职业在整个窗口内没有任何「能过但被分数门槛挡住」的步，再怎么放宽 tc 也不可能考到，立即返回 None
            if any(c not in block_info for c in miss):
                return None
            # 按全体 miss 职业中最小需要步长同步跳跃（+2*min_steps），在越过首个门槛前中间轨迹严格相同，结果 100% 数学等价
            min_steps = min(
                max(1, int((block_info[c] - tc.get(c, _def_t(c))) // 2) + 1)
                for c in miss
            )
            inc = 2 * min_steps
            for c in miss:
                tc[c] = tc.get(c, _def_t(c)) + inc
        return None

    # 11-11 Yizhuo：考前练技能也有成本。每练 1 段（E→E+、E+→D…）扣 0.5 加权分（Yizhuo 定：米迦考弓箭手，分界 0.9）
    TRAIN_PTS_PER_RANK = 0.5

    def train_ranks(self, acts):
        """路线里真正考进并保留（用来升级、吃转职保底或必考/跳过必拿）的职业，考前一共要练几段。"""
        used = {c for a, c in acts if a == "升级"}
        lifted = {acts[st][1] for st in self.floor_lifts(acts)}
        keep = self.keep_classes
        ranks = getattr(self, "exam_train_ranks", {}) or {}
        return sum(ranks.get(c, 0) for a, c in acts if a == "考试" and (c in used or c in lifted or c in keep))

    def class_usage_breakdown(self, acts, cls):
        """统计某个职业在路线中升级的严格口径：
        - used: 总共标为用它升级的级数
        - strict: 严格比其他已有职业更好（只有切它才能多拿属性/分）的级数
        - tied: 与其他已有职业加点完全相同，仅因同分优先高级职业才选它的级数
        """
        owned = list(self.owned)
        lv = self.level
        strict_lvs, tied_lvs = [], []
        for step, (a, c) in enumerate(acts):
            if a == "考试":
                if c not in (None, "跳过") and c not in owned:
                    owned.append(c)
                continue
            if c == cls:
                g_cls = self.result(step, lv, cls)[1]
                others = [o for o in owned if o != cls]
                if any(self.result(step, lv, o)[1] == g_cls for o in others):
                    tied_lvs.append(lv)
                else:
                    strict_lvs.append(lv)
            lv += 1
        return {
            "used": len(strict_lvs) + len(tied_lvs),
            "strict": len(strict_lvs),
            "tied": len(tied_lvs),
            "strictLvs": strict_lvs,
            "tiedLvs": tied_lvs,
        }

    def floor_lifts(self, acts):
        """11-16：考进新职业时的保底。返回 {步: [(能力下标, 原值, 补到)]}，按裸能力比（raw_stats + 之前的加点）。"""
        raw = getattr(self, "raw_stats", None)
        floors = getattr(self, "floors", None) or {}
        if not raw or not floors:
            return {}
        st, owned, done, out = list(raw), set(self.owned), 0, {}
        for step, (a, c) in enumerate(acts):
            lv = self.level + done
            if a == "升级":
                st = [x + y for x, y in zip(st, self.result(step, lv, c)[1])]
                done += 1
            elif c not in (None, "跳过") and c not in owned and self.exam_ok(step, c, lv):
                owned.add(c)
                f = floors.get(c)
                if f:
                    lift = [(i, st[i], f[i]) for i in range(9) if f[i] > st[i]]
                    if lift:
                        out[step] = lift
                        for i, _, v in lift:
                            st[i] = v
        return out

    def floor_value(self, acts):
        """保底补上的点按权重算分（计入净值，不计入「加权分」）。"""
        return sum(self.weights[i] * (v - a) for lifts in self.floor_lifts(acts).values() for i, a, v in lifts)

    def promo_floor_vs_level(
        self,
        step,
        lv,
        raw_stats,
        owned,
        *,
        level_cls=None,
        candidates=None,
        cur_str=None,
    ):
        """量化对比同一颗乱数（step, lv）上「转职拿职业保底」与「本步留作升级」的数值差。

        返回字典包含：
          - levelCls / levelGains / levelPts / levelW：本步不转职直接升级（取已有最佳职业）的收益
          - candidates：所有能吃到转职保底（floorPts > 0）的未有可考职业列表，每项含
            cls, tier, floorGains, floorStats, floorPts, floorW, diffW(floorW-levelW),
            diffPts(floorPts-levelPts), higherThanLevel(floorW > levelW),
            canPass, pct, trainRanks, gold
          - bestPromo：保底加权最高的候选职业（无则 None）
          - hasHigher：是否存在任何可考职业仅靠转职保底就高于本步升级
        """
        raw = list(raw_stats) if raw_stats else None
        floors = getattr(self, "floors", None) or {}
        owned_set = set(owned or self.owned)
        owned_list = list(owned or self.owned)
        owned_t = tuple(owned_list)
        if level_cls and level_cls in owned_set:
            lv_cls = level_cls
        elif owned_list:
            lv_cls = max(
                owned_list,
                key=lambda c: (self.score_at(step, lv, c, cur_str, owned_t)[0], sum(self.result(step, lv, c)[1])),
            )
        else:
            lv_cls = None
        if lv_cls is not None:
            lv_w, lv_g = self.score_at(step, lv, lv_cls, cur_str, owned_t)
            lv_g = list(lv_g)
            lv_pts = sum(lv_g)
        else:
            lv_w, lv_g, lv_pts = 0, [0] * 9, 0

        roll = round(self.exam_value(step), 2)
        cands_out = []
        if raw and floors:
            pool = list(candidates) if candidates is not None else list(self.exam_options)
            pg = getattr(self, "permit_gold", {"初级": 300, "中级": 500, "上级": 3000})
            tr_map = getattr(self, "exam_train_ranks", None) or {}
            for cls in pool:
                if cls in owned_set:
                    continue
                fl = floors.get(cls)
                if not fl:
                    continue
                fl_g = [max(0, fl[i] - raw[i]) for i in range(9)]
                fl_pts = sum(fl_g)
                if fl_pts <= 0:
                    continue
                fl_w = sum(self.weights[i] * fl_g[i] for i in range(9))
                tier = _TIER.get(cls, "中级")
                pct = self.exam_pct(cls, lv)
                cands_out.append({
                    "cls": cls,
                    "tier": tier,
                    "floorGains": fl_g,
                    "floorStats": [f"{STATS[i]}+{fl_g[i]}" for i in range(9) if fl_g[i]],
                    "floorPts": fl_pts,
                    "floorW": fl_w,
                    "diffPts": fl_pts - lv_pts,
                    "diffW": fl_w - lv_w,
                    "higherThanLevel": fl_w > lv_w,
                    "canPass": bool(self.exam_ok(step, cls, lv)),
                    "pct": round(float(pct), 1) if pct is not None else None,
                    "trainRanks": int(tr_map.get(cls, 0)),
                    "gold": int(pg.get(tier, 500)),
                })
            cands_out.sort(key=lambda x: (-x["floorW"], -x["floorPts"], -int(x["canPass"]), x["cls"]))

        return {
            "step": step + 1,
            "level": lv,
            "roll": roll,
            "levelCls": lv_cls,
            "levelGains": lv_g,
            "levelStats": [STATS[i] for i in range(9) if lv_g[i]],
            "levelPts": lv_pts,
            "levelW": lv_w,
            "candidates": cands_out,
            "bestPromo": cands_out[0] if cands_out else None,
            "hasHigher": any(x["higherThanLevel"] for x in cands_out),
            "hasPassableHigher": any(x["higherThanLevel"] and x["canPass"] for x in cands_out),
        }

    def promo_floor_opportunities(self, acts):
        """沿行动序列逐级推进裸属性与已有职业，返回每一步的 promo_floor_vs_level 比较列表。"""
        raw = getattr(self, "raw_stats", None)
        floors = getattr(self, "floors", None) or {}
        if not raw or not floors:
            return []
        st, owned, done, out = list(raw), list(self.owned), 0, []
        cs = self.str_start
        for step, (a, c) in enumerate(acts):
            lv = self.level + done
            lv_cls = c if a == "升级" else None
            out.append(self.promo_floor_vs_level(step, lv, st, owned, level_cls=lv_cls, cur_str=cs))
            if a == "升级":
                g = self.result(step, lv, c)[1]
                st = [x + y for x, y in zip(st, g)]
                if cs is not None:
                    cs += g[1]
                done += 1
            elif c not in (None, "跳过") and c not in owned and self.exam_ok(step, c, lv):
                owned.append(c)
                f = floors.get(c)
                if f:
                    for i in range(9):
                        if f[i] > st[i]:
                            st[i] = f[i]
        return out

    def p2_w5_zero_skip_triggered(self, raw_stat_score, gains, step_w) -> bool:
        """P2 权重 5 规则（2026-12-28 Yizhuo）：若当前级纯能力分（不含跨 5 倍体格虚拟加分）≤ skipZeroW5Cap（默认 6）
        且不涨任何权重 ≥ minWeight（默认 5）的核心能力，允许 P2 花 300G 跳过该烂种子。"""
        cfg = getattr(self, "p2_weight5_rule", None)
        if not cfg or not cfg.get("enabled", True):
            return False
        min_w = int(cfg.get("minWeight", 5))
        cap = float(cfg.get("skipZeroW5Cap", 6))
        if raw_stat_score > cap + 1e-6:
            return False
        return not any(gains[i] > 0 and step_w[i] >= min_w for i in range(9))

    def p2_w5_waived_exam_gold(self, acts, train_ranks_by_cls: dict[str, int] | None = None) -> int:
        """P2 权重 5 规则（2026-12-28 Yizhuo）：对 0 训（allowExtraTraining=False 时）且在升级或转职保底中
        独有解锁权重 ≥ minWeight（默认 5）能力增益的考试职业，豁免其手形金币扣分（仍记录真实花费金币，仅不作负分惩罚）。"""
        cfg = getattr(self, "p2_weight5_rule", None)
        if not cfg or not cfg.get("enabled", True) or not cfg.get("waiveExamGoldOnW5Gain", True):
            return 0
        min_w = int(cfg.get("minWeight", 5))
        allow_tr = bool(cfg.get("allowExtraTraining", False))
        w5_idx = tuple(i for i, v in enumerate(self.weights) if v >= min_w)
        if not w5_idx:
            return 0
        tr_map = train_ranks_by_cls if train_ranks_by_cls is not None else (getattr(self, "exam_train_ranks", None) or {})
        pg = getattr(self, "permit_gold", {"初级": 300, "中级": 500, "上级": 3000})
        lifts = self.floor_lifts(acts)
        owned = list(self.owned)
        exam_before: dict[str, tuple[str, ...]] = {}
        w5_unlocked: set[str] = set()
        done = 0
        for step, (a, c) in enumerate(acts):
            lv = self.level + done
            if a == "考试":
                if c not in (None, "跳过") and c not in owned:
                    exam_before[c] = tuple(owned)
                    owned.append(c)
                    if any(i in w5_idx and new_v > old_v for i, old_v, new_v in lifts.get(step, ())):
                        w5_unlocked.add(c)
            else:
                if c in exam_before and c not in w5_unlocked:
                    g_c = self.result(step, lv, c)[1]
                    w5_c = sum(g_c[i] for i in w5_idx)
                    prev_owned = exam_before[c]
                    max_prev_w5 = max((sum(self.result(step, lv, o)[1][i] for i in w5_idx) for o in prev_owned), default=0)
                    if w5_c > max_prev_w5:
                        w5_unlocked.add(c)
                done += 1
        p2_adv = getattr(self, "p2_allowed_adv", None)
        waived = 0
        for cls in w5_unlocked:
            if p2_adv is not None and _TIER_RANK.get(_TIER.get(cls, ""), 0) >= 3 and cls not in p2_adv:
                continue
            rk = int(tr_map.get(cls, 0))
            if allow_tr or rk == 0:
                waived += int(pg.get(_TIER.get(cls, "中级"), 500))
        return waived

    def plan_net(self, acts, total, gold):
        """净值 = 加权分 + 转职保底分 − 手形金币扣分（P0 为 0；P2 0 训涨权 5 职业豁免手形金币扣分） − 训练段数 × 每段扣分。"""
        gpp = getattr(self, "gold_per_pt", 62.5)
        waived = self.p2_w5_waived_exam_gold(acts)
        eff_gold = max(0, gold - waived)
        return total + self.floor_value(acts) - gold_cost(eff_gold, gpp) - self.train_ranks(acts) * self.TRAIN_PTS_PER_RANK

    def adv_timing_bonus(self, acts):
        """整条路线中全部上级(Tier-3+)考试的早转实战时效加分总和（无上级考试时恒为 0.0，绝不计入 pl.total）。"""
        cfg = getattr(self, "adv_early_timing_rule", None)
        if not cfg or not cfg.get("enabled", True):
            return 0.0
        min_rank = int(cfg.get("minTierRank", 3))
        bonus = 0.0
        done = 0
        for st, (a, c) in enumerate(acts):
            if a == "升级":
                done += 1
                continue
            if c and c != "跳过" and _TIER_RANK.get(_TIER.get(c, ""), 0) >= min_rank:
                exam_lv = self.level + done
                used_lvs = sum(1 for a2, c2 in acts[st + 1:] if a2 == "升级" and c2 == c)
                bonus += compute_adv_timing_bonus(exam_lv, self.target_level, used_lvs, cfg)
        return round(bonus, 6)

    def rule_plan(self):
        with timing.timed(f"规划 {self.name}"):
            return self._rule_plan_timed()

    def _apply_stop_adv(self, pl):
        """11-27 Yizhuo：Lv34 以后如果乱数很差（跳过或 ≤8 分且低于未来 15 级均分 35%），假设用来考上级职业，在此停止规划。"""
        stop_lv = getattr(self, "stop_on_bad_at_or_after", None)
        if pl is None or stop_lv is None:
            return pl
        why = getattr(pl, "why", {}) or {}
        lv = self.level
        cut = None
        stop_info = None
        for idx, ((a, c), r) in enumerate(zip(pl.raw_actions, pl.rows)):
            w = why.get(r.step) or {}
            if lv >= stop_lv:
                s_val = w.get("s")
                avg15 = w.get("avg15")
                is_bad = (a == "考试" and c == "跳过") or (
                    a == "升级" and s_val is not None and s_val <= 8
                    and (avg15 is None or s_val <= avg15 * 0.65 + 1e-6)
                )
                if is_bad:
                    cut = idx
                    stop_info = {
                        "step": r.step, "lv": lv, "s": s_val, "avg15": avg15,
                        "roll": round(self.exam_value(r.step), 2),
                        "gains": w.get("gains") or [], "cls": w.get("best_cls") or c,
                    }
                    break
            if a == "升级":
                lv += 1
        if cut is None:
            pl.stop_adv = None
            return pl
        pl.raw_actions = pl.raw_actions[:cut]
        pl.rows = pl.rows[:cut]
        pl.exams = sum(1 for a, _ in pl.raw_actions if a == "考试")
        pl.total = sum(r.score + r.bonus for r in pl.rows if r.action == "升级")
        pl.gold = plan_gold(self, pl)
        pl.stop_adv = stop_info
        return pl

    def _rule_plan_timed(self):
        """11-25 Yizhuo：所有路线都在同样多的乱数（self.n_seeds）里走和比，不按到第几级比。
        先按规则挑要考的职业，再用 _pair_polish 在同一窗口里试 1～2 个职业的组合。"""
        self.seed_budget = None
        pl = self._rule_plan()
        pl = self._pair_polish(pl)
        if getattr(self, "first_bad_exam", False) and pl is not None:
            pl = self._first_bad_timing(pl)
        elif (getattr(self, "exam_at_override", None) or {}) and pl is not None:
            ov = self.exam_at_override
            targets = list(pl.targets)
            ea = {st - 1: c for c, st in ov.items() if c in targets}
            if ea:
                sv = self.exam_at
                self.exam_at = {**(sv or {}), **ea}
                new = self._rule_plan(fixed=targets, mid=getattr(self, "mid_trained", None))
                if new is not None and all(("考试", c) in new.raw_actions for c in ea.values()):
                    pl = new
                    self.first_bad_info = {c: {"how": "你指定", "step": st - 1} for c, st in ov.items() if c in targets}
                else:
                    self.exam_at = sv
        pl = self._apply_stop_adv(pl)
        self.window = len(pl.raw_actions) if pl is not None else self.n_seeds
        mt = getattr(self, "mid_train", None) or {}
        pt = getattr(self, "_mid_patched", set())
        self.mid_trained = next((c for c in (pl.targets if pl else []) if c in pt), None)
        return pl

    def _first_bad_timing(self, pl):
        """11-25 Yizhuo：P0 以外的人，每场考试默认放在「第一个不好、又能考过」的乱数上考（不好 = 跳过条件成立）。
        更早考能早拿到职业，但会用掉一个好乱数——这个取舍由 Yizhuo 决定（run_plans.EXAM_AT_OVERRIDE），
        选择原因里列出每个能考过的乱数和默认比的 ①考试用掉的乱数 ②用不同职业升级 ③转职保底。"""
        targets = list(pl.targets)
        order = [c for a, c in pl.raw_actions if a == "考试" and c != "跳过" and c in targets]
        plan_step = {c: next(i for i, (a, x) in enumerate(pl.raw_actions) if (a, x) == ("考试", c)) for c in order}
        override = getattr(self, "exam_at_override", None) or {}
        ea, info = {}, {}
        sv = self.exam_at
        for c in order:
            if c in override:
                ea[override[c] - 1] = c
                info[c] = {"how": "你指定", "step": override[c] - 1}
                continue
            chosen = None
            for st in range(self.n_seeds):
                if st in ea:
                    continue
                self.exam_at = {**ea, st: c}
                r = self.rule_run(targets)
                if r is None or st >= len(r[0]) or r[0][st] != ("考试", c) or (
                    ("升级", c) not in r[0][st:] and not any(r[0][s2][1] == c for s2 in self.floor_lifts(r[0]))
                ):
                    continue   # 要考得过，而且考完还要用它升级或吃到转职保底
                why = (r[1].get("why") or {}).get(st) or {}
                br = getattr(self, "bad_rule", None)   # 11-25 Yizhuo 规则 1：P0 以外按本档跳过条件或统一坏乱数线判断可考乱数
                bad = bool(why.get("want_skip")) or (
                    bool(br) and "avg15" in why and (
                        (why["s"] <= br["cap"] + 1e-6) or (why["s"] <= why["avg15"] * (1 - br["pct"]) + 1e-6)
                    )
                )
                if bad:
                    chosen = st
                    info[c] = {
                        "how": "第一个不好的乱数", "step": st,
                        "s": why.get("s"), "raw_s": why.get("raw_s"),
                        "best_cls": why.get("best_cls"), "gains": why.get("gains") or [],
                        "bal_why": why.get("bal_why") or "", "avg15": why.get("avg15"),
                    }
                    break
            if chosen is None:
                chosen = plan_step[c]
                info[c] = {"how": "没有不好、能考过、考完还能用来升级的乱数，按规则挑的乱数", "step": chosen}
            ea[chosen] = c
        self.exam_at = ea
        new = self._rule_plan(fixed=targets, mid=getattr(self, "mid_trained", None))
        if new is None or any(("考试", c) not in new.raw_actions for c in order):
            self.exam_at = sv
            return pl
        self.first_bad_info = info
        return new

    PAIR_TOL = 1.0   # 和 checks.P12 同一个容差：差 1 分以内算一样

    def _pair_polish(self, pl):
        """11-25（重开后 P12 抓到艾丝、伊欧）：贪心 + 「必须考到中级」的补丁会漏掉更好的组合。
        最后把要考的职业整体换成任意 1～2 个职业（含与必考职业的不同先后顺序），在现在路线用掉的乱数窗口里比净值，
        高出 PAIR_TOL 以上、且完整走到目标级时每个职业都真的考到并用上（或吃到转职保底），就换成最高的那个。"""
        import itertools
        if pl is None or getattr(self, "_polishing", False):
            return pl
        self._polishing = True
        sv_at, sv_win = getattr(self, "exam_at", None), getattr(self, "window", None)
        sv_ns = set(getattr(self, "no_skip_seeds", ()) or ())
        ac = getattr(self, "adv_cap", None)
        try:
            polish_ok_cache = {}
            def own(x):
                self.window = len(x.raw_actions)
                r = self.window_value(x.targets, self.window, _ok_cache=polish_ok_cache)
                return (r[3] + self.adv_timing_bonus(r[0])) if r else float("-inf")
            req = list(dict.fromkeys(self.required))
            S = len(pl.raw_actions)
            # 预筛候选：若某职业在窗口内所有可能等级下都无法通过任何一颗乱数，必不可能满足 must=tuple(tg)
            lv_hi = self.level + S
            def _can_ever_pass(cls):
                for st in range(S):
                    for lv_ in range(self.level, lv_hi):
                        k_ok = (st, cls, lv_)
                        v_ok = polish_ok_cache.get(k_ok)
                        if v_ok is None:
                            v_ok = polish_ok_cache[k_ok] = self.exam_ok(st, cls, lv_)
                        if v_ok:
                            return True
                return False
            cands = [c for c in self.exam_options if c not in req and _can_ever_pass(c)]
            mine = own(pl)
            best = None
            for k in (1, 2):
                for combo in itertools.combinations(cands, k):
                    pool = req + list(combo)
                    if ac is not None and sum(_TIER_RANK.get(_TIER.get(cx, ""), 0) >= 3 for cx in pool) > ac:
                        continue
                    orders = list(itertools.permutations(pool)) if len(pool) <= 3 else [req + list(o) for o in itertools.permutations(combo)]
                    for order in orders:
                        tg = list(order)
                        q = self.window_value(tg, S, must=tuple(tg), _ok_cache=polish_ok_cache)   # 必须真的考进组合里的职业
                        q_obj = (q[3] + self.adv_timing_bonus(q[0])) if q is not None else float("-inf")
                        if q is None or q_obj <= mine + self.PAIR_TOL + 1e-9:
                            continue
                        self.exam_at = None
                        x = self._rule_plan(fixed=tg, mid=getattr(self, "mid_trained", None))
                        if x is None:
                            continue
                        x_lifted = {x.raw_actions[st][1] for st in self.floor_lifts(x.raw_actions)}
                        if not all(any(a == "升级" and c2 == c for a, c2 in x.raw_actions) or c in x_lifted for c in combo):
                            continue
                        if getattr(self, "require_mid", False) and not any(
                                a == "考试" and _TIER_RANK.get(_TIER.get(c, ""), 0) == 2
                                and (("升级", c) in x.raw_actions or c in x_lifted)
                                for a, c in x.raw_actions):
                            continue
                        v = self.plan_net(x.raw_actions, x.total, x.gold) + self.adv_timing_bonus(x.raw_actions)
                        if v > (best[0] if best else mine + self.PAIR_TOL) + 1e-9:
                            best = (v, x, dict(self.exam_at or {}), set(getattr(self, "no_skip_seeds", ()) or ()))
            if best is None:
                self.exam_at, self.window, self.no_skip_seeds = sv_at, sv_win, sv_ns
                return pl
            self.exam_at, self.no_skip_seeds = best[2], best[3]
            return best[1]
        finally:
            self._polishing = False

    def window_value(self, targets, S=None, must=(), _ok_cache=None):
        """同一个乱数窗口（前 S 个）里，按 targets 走的 (动作, 加权分, 金币, 净值)。"""
        sv, se = getattr(self, "seed_budget", None), getattr(self, "exam_at", None)
        self.seed_budget = S or self.n_seeds
        self.exam_at = {k: v for k, v in (se or {}).items() if v in targets}   # 选定的考试时机只对还在的职业有效
        try:
            r = self.rule_run(list(targets), tuple(must), need_notes=False, _ok_cache=_ok_cache)
        finally:
            self.seed_budget, self.exam_at = sv, se
        if r is None:
            return None
        return r[0], r[2], r[3], self.plan_net(r[0], r[2], r[3])

    def _pts(self, acts):
        """路线的总加点数（不加权）。"""
        done, n = 0, 0
        for st, (a, c) in enumerate(acts):
            if a == "升级":
                n += sum(self.result(st, self.level + done, c)[1])
                done += 1
        return n

    def _retime(self, targets, cur, run, net, got):
        """11-17（审查）+ 12-24（上级早转择时）：考试用哪个种子考也要挑。
        ① 初/中级职业：试着换到窗口里别的能过的种子考，同样多的乱数下纯净值更高就换（努蒂奴土匪别吃掉好种子）；
           上级(Tier-3+)职业：按「真实净值 + adv_timing_bonus」在全部可行步（含不触发多余跳过的同终级变体）里择优，
           避免为省几分纯成长把必考上级拖到窗口末尾（如 Lv44 考侍道却仅用 0 级、白丢 8 级上级战力与精通）；
        ② 考试和跳过挨着时，让跳过用判定值高的那个种子（更稳考不过，不会多拿职业），考试用低的（更稳考过），分不变才换（艾丝 Lv30）。"""
        if cur is None:
            return cur
        base_t = set(self.required)
        ov_cls = set((getattr(self, "exam_at_override", None) or {}).keys())
        adv_cfg = getattr(self, "adv_early_timing_rule", None) or {}
        adv_enabled = bool(adv_cfg.get("enabled", True))
        adv_min_rank = int(adv_cfg.get("minTierRank", 3))
        is_adv_cls = lambda x: adv_enabled and _TIER_RANK.get(_TIER.get(x, ""), 0) >= adv_min_rank
        obj = lambda r: (net(r) + self.adv_timing_bonus(r[0])) if r is not None else float("-inf")
        for c in list(targets):
            if c in ov_cls:
                continue
            n = len(cur[0])
            if is_adv_cls(c):
                cur_obj = obj(cur)
                cur_lvs = sum(a == "升级" for a, _ in cur[0])
                nk0 = set(getattr(self, "no_skip_seeds", ()) or ())
                sv_at = self.exam_at
                best_pick = None  # (key_tuple, score, trial, nk, r)
                for st in range(n):
                    if st < len(cur[0]) and cur[0][st][0] == "考试" and cur[0][st][1] not in ("跳过", c):
                        continue
                    trial = {k: v for k, v in (sv_at or {}).items() if v != c}
                    trial[st] = c
                    self.exam_at = trial
                    self.no_skip_seeds = nk0
                    r_raw = run(targets)
                    cands_r = [(nk0, r_raw)]
                    if r_raw is not None and (r_raw[3] > cur[3] or sum(a == "升级" for a, _ in r_raw[0]) < cur_lvs):
                        # 提前转上级后若暴露出原本被上级考试吃掉的烂种子导致规则多跳一次：同时评估「保持不额外跳过」的同终级同金币变体
                        extra = {
                            self.seed_at(k) for k, (a, x) in enumerate(r_raw[0])
                            if a == "考试" and x == "跳过"
                            and (k >= len(cur[0]) or cur[0][k] != ("考试", "跳过"))
                        }
                        if extra:
                            nk_ns = nk0 | extra
                            self.no_skip_seeds = nk_ns
                            r_ns = run(targets)
                            cands_r.append((nk_ns, r_ns))
                    self.exam_at, self.no_skip_seeds = sv_at, nk0
                    for nk_try, r in cands_r:
                        if r is None or ("考试", c) not in r[0] or list(r[0]).index(("考试", c)) != st:
                            continue
                        if not all(got(r, x) for x in targets if x not in base_t):
                            continue
                        sc = obj(r)
                        key_cand = (round(sc, 6), -st)
                        if best_pick is None or key_cand > best_pick[0]:
                            best_pick = (key_cand, sc, trial, nk_try, r)
                if best_pick is not None and best_pick[1] > cur_obj + 1e-9:
                    _, _, self.exam_at, self.no_skip_seeds, cur = best_pick
                continue
            for st in range(n):
                trial = dict(self.exam_at or {})
                trial = {k: v for k, v in trial.items() if v != c}
                trial[st] = c
                sv = self.exam_at
                self.exam_at = trial
                r = run(targets)
                self.exam_at = sv
                if r is not None and ("考试", c) in r[0] and list(r[0]).index(("考试", c)) == st \
                        and all(got(r, x) for x in targets if x not in base_t) and net(r) > net(cur) + 1e-9:
                    self.exam_at, cur = trial, r
        # ③ 11-23 Yizhuo：差不多时早考（熟练度更高）。每个要考的职业，从最早的种子开始试，第一个「差不多」的就用
        tol = getattr(self, "early_exam_tol", self.EARLY_EXAM_TOL)
        for c in list(targets):
            if c in ov_cls or is_adv_cls(c):
                continue
            acts0 = list(cur[0])
            if ("考试", c) not in acts0:
                continue
            i = acts0.index(("考试", c))
            for st in range(i):
                if acts0[st][0] == "考试":
                    continue
                trial = {k: v for k, v in (self.exam_at or {}).items() if v != c}
                trial[st] = c
                sv, nk0 = self.exam_at, set(getattr(self, "no_skip_seeds", ()) or ())
                self.exam_at = trial
                r = run(targets)
                nk = nk0
                if r is not None and r[3] > cur[3]:
                    # 早考后规则又多跳过一次（多花钱）：再试「原来不跳的那几级照样不跳」，金币不变才算差不多
                    extra = {self.seed_at(k) for k, (a, x) in enumerate(r[0]) if a == "考试" and x == "跳过"
                             and k < len(cur[0]) and cur[0][k] != ("考试", "跳过")}
                    nk = nk0 | extra
                    self.no_skip_seeds = nk
                    r = run(targets)
                self.exam_at, self.no_skip_seeds = sv, nk0
                if r is not None and ("考试", c) in r[0] and list(r[0]).index(("考试", c)) == st \
                        and all(got(r, x) for x in targets if x not in base_t) and r[3] <= cur[3] \
                        and self._pts(r[0]) >= self._pts(cur[0]) and net(r) >= net(cur) - tol - 1e-9:
                    self.exam_at, self.no_skip_seeds, cur = trial, nk, r
                    break
        # ② 挨着的 考试/跳过 对调
        acts = list(cur[0])
        for i in range(len(acts) - 1):
            pair = (acts[i], acts[i + 1])
            if not all(a == "考试" for a, _ in pair):
                continue
            (a1, c1), (a2, c2) = pair
            if (c1 == "跳过") == (c2 == "跳过"):
                continue
            ex, sk = (i, i + 1) if c2 == "跳过" else (i + 1, i)
            if self.exam_value(sk) >= self.exam_value(ex):
                continue
            c = acts[ex][1]
            trial = {k: v for k, v in (self.exam_at or {}).items() if v != c}
            trial[sk] = c
            sv = self.exam_at
            self.exam_at = trial
            r = run(targets)
            self.exam_at = sv
            if r is not None and r[0][sk] == ("考试", c) and obj(r) >= obj(cur) - 1e-9:
                self.exam_at, cur = trial, r
                acts = list(cur[0])
        return cur

    def _rule_plan(self, fixed=None, mid=None):
        if fixed is None:
            self.exam_at = {}
            # ③ 早考时为了不多花钱锁住的「不跳」种子只属于那一次规划，重新规划时恢复原样
            if not hasattr(self, "_base_no_skip"):
                self._base_no_skip = set(getattr(self, "no_skip_seeds", ()) or ())
            self.no_skip_seeds = set(self._base_no_skip)
        gpp = getattr(self, "gold_per_pt", 62.5)
        base_t = list(dict.fromkeys(self.required))
        run = self.rule_run
        def net(r):
            return self.plan_net(r[0], r[2], r[3]) if r else float("-inf")
        def got(r, c):
            if r is None or ("考试", c) not in r[0]:
                return False
            if any(a == "升级" and x == c for a, x in r[0]):
                return True
            # 11-27 Yizhuo：只为吃转职保底考进职业（不拿它升级）也算有效利用
            return any(r[0][st][1] == c for st in self.floor_lifts(r[0]))
        def margin(r, c):
            """这场考试的把握：估计成功率 − 判定值（%）。同分时选把握大的（11-25：杨界 萨满 100% 和 弓箭手 8% 同分时选萨满）。"""
            lv = self.level
            for st, (a, x) in enumerate(r[0]):
                if a == "升级":
                    lv += 1
                elif x == c:
                    pct = self.exam_pct(c, lv)
                    return (100 if pct is None else pct) - exam_roll(self.seed_at(st)) / 10_000
            return 0
        targets = list(base_t)
        cur = run(targets)
        cands = [c for c in self.exam_options if c not in targets]
        ac = getattr(self, "adv_cap", None)
        if fixed is not None:
            targets = list(fixed)
            cur = run(targets)
            if cur is None or not all(got(cur, c) for c in targets if c not in base_t):
                cur = run(targets, tuple(targets))
            cands = []
        while fixed is None:
            best, bv = None, net(cur)
            for c in cands:
                if c in targets:
                    continue
                if ac is not None and _TIER_RANK.get(_TIER.get(c, ""), 2) >= 3 and \
                        sum(_TIER_RANK.get(_TIER.get(x, ""), 2) >= 3 for x in targets) >= ac:
                    continue
                r = run(targets + [c])
                # 11-16：单独加这场考试至少要多 min_exam_gain 分净值（米迦战车兵 +0.8 那种不考）
                if got(r, c) and net(r) > bv + getattr(self, "min_exam_gain", 0) + 1e-9:
                    best, bv = (c, r), net(r)
            if best is None:
                # 11-16：单场都不够 min_exam_gain 时，再试两场一起（P12 抓到杨界「重装步兵+萨满」合起来 +7）
                mg = getattr(self, "min_exam_gain", 0)
                if mg <= 0:
                    break
                rest = [c for c in cands if c not in targets]
                for i, c1 in enumerate(rest):
                    for c2 in rest:
                        if c2 == c1:
                            continue
                        r = run(targets + [c1, c2])
                        if got(r, c1) and got(r, c2) and net(r) > bv + 2 * mg + 1e-9:
                            best, bv = ((c1, c2), r), net(r)
                if best is None:
                    break
                targets.extend(best[0]); cur = best[1]
                continue
            targets.append(best[0]); cur = best[1]
        self.mid_missing = False
        if fixed is None and getattr(self, "require_mid", False) and not any(
                _TIER_RANK.get(_TIER.get(c, ""), 0) >= 2 and got(cur, c) for c in targets):
            # 至少转进一个新的中级（并用它升级或吃转职保底）：净值最高的那个，就算亏也加
            opts = []
            for c in cands:
                if _TIER_RANK.get(_TIER.get(c, ""), 0) == 2 and c not in targets:
                    # 11-11：也试「只要必考 + 这个中级」，免得前面加的初级职业把中级挤掉
                    for tg in (targets + [c], list(base_t) + [c]):
                        r = run(tg, (c,))
                        if got(r, c):
                            opts.append((net(r), c, r, tg))
            mt = getattr(self, "mid_train", None) or {}
            if not opts and mt:
                # 11-17 Yizhuo：每人都要考进中级。不练技能的档位（P1/P2）考不过任何中级时，
                # 只为这一个中级破例练技能（练的段数照样按本档每段扣分），挑净值最高的那个
                sv_req, sv_rk, sv_ch = dict(self.exam_req), dict(self.exam_train_ranks or {}), dict(self.exam_chance or {})
                for c, (rec, rk) in mt.items():
                    if c in targets:
                        continue
                    self.exam_req = dict(sv_req, **{c: (rec, 0)})
                    self.exam_train_ranks = dict(sv_rk, **{c: rk})
                    self.exam_chance = {k: v for k, v in sv_ch.items() if k != c}
                    for tg in (targets + [c], list(base_t) + [c]):
                        r = run(tg, (c,))
                        if got(r, c):
                            opts.append((net(r), c, r, tg))
                self.exam_req, self.exam_train_ranks, self.exam_chance = sv_req, sv_rk, sv_ch
                if opts:
                    v, c, r, tg = max(opts, key=lambda x: x[0])
                    rec, rk = mt[c]
                    self.exam_req = dict(sv_req, **{c: (rec, 0)})
                    self.exam_train_ranks = dict(sv_rk, **{c: rk})
                    self.exam_chance = {k: v for k, v in sv_ch.items() if k != c}
                    self.mid_trained = c
                    self._mid_patched = getattr(self, "_mid_patched", set()) | {c}
            if opts:
                v, c, r, tg = max(opts, key=lambda x: (round(x[0], 6), margin(x[2], x[1])))
                targets = list(tg); cur = r
            else:
                self.mid_missing = True
        if fixed is None and cur is not None:
            # 11-17：贪心先加的职业，后来别的职业加进来后可能已经没用了（米迦：猎兵+弓箭手 和 只考弓箭手 同分同金币）。
            # 去掉不减分的那个——多拿一个职业不是好事（Yizhuo 11-16）
            changed = True
            while changed:
                changed = False
                for c in [t for t in targets if t not in base_t]:
                    rest = [t for t in targets if t != c]
                    r = run(rest)
                    if r is not None and all(got(r, x) for x in rest if x not in base_t) and net(r) >= net(cur) - 1e-9 \
                            and (not getattr(self, "require_mid", False) or any(_TIER_RANK.get(_TIER.get(x, ""), 0) == 2 and got(r, x) for x in rest)
                                 or not any(_TIER_RANK.get(_TIER.get(x, ""), 0) == 2 and got(cur, x) for x in targets)):
                        targets, cur, changed = rest, r, True
                        break
        if cur is not None:
            adv_cfg = getattr(self, "adv_early_timing_rule", None) or {}
            adv_min_rank = int(adv_cfg.get("minTierRank", 3))
            has_adv_target = bool(adv_cfg.get("enabled", True)) and any(
                _TIER_RANK.get(_TIER.get(t, ""), 0) >= adv_min_rank for t in targets
            )
            if fixed is None or (not self.exam_at and has_adv_target):
                cur = self._retime([t for t in targets], cur, run, net, got)
        if cur is None:
            return None
        acts, notes, total, gold, pend = cur
        # 转过去后面没用来升级、也没吃到转职保底、也不是必转的 → 显示成「跳过」（价格按实际买的手形）
        used = {c for a, c in acts if a == "升级"}
        lifted_cls = {acts[st][1] for st in self.floor_lifts(acts)}
        keep_exam = used | lifted_cls | set(self.keep_classes)
        shown = tuple(("考试", "跳过") if a == "考试" and c != "跳过" and c not in keep_exam else (a, c) for a, c in acts)
        rows = self._rows(shown)
        bdet_map = notes.get("balance_detail") or {}
        for r in rows:
            r.balance_note = notes.get(r.step, "")
            r.balance_detail = bdet_map.get(r.step)
        total = sum(r.score + r.bonus for r in rows if r.action == "升级")
        pl = Plan(sum(a == "考试" for a, _ in acts), total, rows)
        pl.why = notes.get("why", {})
        pl.stop_adv = notes.get("stop_adv")
        # 11-11 Yizhuo：跳过 = 不学会新职业。考进去却从没用来升级也没吃到转职保底（也不是必考）的职业，当成真正的跳过
        fixed_acts = []
        for a, c in acts:
            if a == "考试" and c not in (None, "跳过") and c not in keep_exam:
                gold -= self.permit_gold.get(_TIER.get(c, "中级"), 500) - self.permit_gold["初级"]
                targets = [t for t in targets if t != c]
                c = "跳过"
            fixed_acts.append((a, c))
        acts = tuple(fixed_acts)
        pl.raw_actions, pl.gold, pl.targets = acts, gold, list(targets)
        self.annotate(pl)
        return pl

    def skip_pct(self, cls, level):
        """跳过用的初级考试：按现在的真实技能估成功率（不假设先练）。"""
        req = (getattr(self, "skip_req", {}) or {}).get(cls)
        if req is None:
            return None
        return exam_rate(level - req[0], req[1])

    def annotate(self, pl):
        """11-16：每个考试/跳过行写上保底收益；跳过用哪场初级考试。
        Yizhuo 11-16：跳过时多拿一个职业不是好事（以后能拿来跳过的考试就少一个）→ 优先选这一步会「考不过」的初级考试，
        职业池不变；只有都会考过时才用掉一个，并记下还剩几个。"""
        lifts = self.floor_lifts(pl.raw_actions)
        owned, done = set(self.owned), 0
        pool = [c for c in (getattr(self, "skip_pool", None) or []) if c not in owned]
        roll_of = lambda st: exam_roll(self.seed_at(st))
        for r, (a, c) in zip(pl.rows, pl.raw_actions):
            lv = self.level + done
            if a == "升级":
                done += 1
                continue
            r.level_at = lv
            r.floor = [(STATS[i], x, v) for i, x, v in lifts.get(r.step, [])]
            if c == "跳过":
                fail, pas = [], []
                for x in pool:
                    pc = self.skip_pct(x, lv)
                    (pas if pc is not None and roll_of(r.step) < pc * 10_000 else fail).append(x)
                r.skip_fail, r.skip_class = fail, None
                if not fail and pas:
                    r.skip_class = pas[0]        # 只能用会考过的：用掉一个职业
                    pool.remove(pas[0])
                r.skip_none = not fail and not pas
                r.skip_left = len(pool)
            else:
                owned.add(c)
                if c in pool and self.exam_ok(r.step, c, lv):
                    pool.remove(c)

    def _balanced_weights_tuple(self, stats_tuple, w_str_override=None, lock_str_5=False):
        eff_w1 = self.weights[1] if w_str_override is None else int(w_str_override)
        lock_flag = bool(lock_str_5)
        key = (stats_tuple, tuple(self.weights), eff_w1, lock_flag, self.balance_gap, self.balance_step)
        memo = self.__dict__.setdefault("_bw_memo", {})
        hit = memo.get(key)
        if hit is None:
            w, why = self._balanced_weights(stats_tuple, w_str_override=eff_w1, lock_str_5=lock_flag)
            hit = memo[key] = (tuple(w), why)
        return hit

    def balanced_weights(self, stats, w_str_override=None, lock_str_5=False):
        """按当前能力算出调整后的权重和说明。当 lock_str_5=True 时，力量权重锁定为 5.0 绝不因均衡下调。"""
        hit = self._balanced_weights_tuple(
            tuple(stats) if stats else None,
            w_str_override=w_str_override,
            lock_str_5=lock_str_5,
        )
        return list(hit[0]), hit[1]

    def _balanced_weights(self, stats, w_str_override=None, lock_str_5=False):
        eff_w1 = self.weights[1] if w_str_override is None else int(w_str_override)
        step_base = list(self.weights)
        step_base[1] = eff_w1
        w = [float(x) for x in step_base]
        if not stats:
            return w, ""
        # 11-27 Yizhuo：仅在原始权重为 4 或 5 的核心属性之间做均衡微调，且调整后权重锁定在 [4, 5] 区间内；
        # 12-23 Yizhuo：若当前步触发动态力量权重规则（lock_str_5=True），力量权重永远锁定为 5，绝不因均衡被扣减。
        group = [i for i in range(9) if self.weights[i] in (4, 5)]
        if len(group) < 2:
            if lock_str_5:
                w[1] = float(eff_w1)
            return w, ""
        notes = []
        for i in group:
            for j in group:
                gap = stats[i] - stats[j]
                if gap > self.balance_gap:
                    if lock_str_5 and i == 1:
                        continue
                    d = min(2.0, (gap - self.balance_gap) * self.balance_step)
                    w[i] -= d / 2
                    w[j] += d / 2
                    notes.append(f"{STATS[i]}{stats[i]} 比 {STATS[j]}{stats[j]} 高 {gap}")
        for i in group:
            w[i] = max(4.0, min(5.0, w[i]))
        if lock_str_5:
            w[1] = float(eff_w1)
        if not any(abs(w[i] - step_base[i]) > 1e-9 for i in group):
            return w, ""
        return w, "；".join(notes)

    def describe_balance_switch(
        self,
        *,
        step: int,
        lv: int,
        stats: list[int] | tuple[int, ...] | None,
        pick_cls: str,
        orig_cls: str,
        g_pick: list[int] | tuple[int, ...],
        g_orig: list[int] | tuple[int, ...],
        raw_score_pick: int,
        raw_score_orig: int,
        w_bal: list[float] | tuple[float, ...],
        step_base_w: list[int] | tuple[int, ...],
        why: str,
        sb_pick: int = 0,
        sb_orig: int = 0,
    ) -> dict:
        def _fmt_num(v: float) -> str:
            return str(int(round(v))) if abs(v - round(v)) < 1e-6 else f"{v:.2f}".rstrip("0").rstrip(".")

        more_idx = [i for i in range(9) if g_pick[i] > g_orig[i]]
        less_idx = [i for i in range(9) if g_pick[i] < g_orig[i]]
        more_names = [STATS[i] for i in more_idx]
        less_names = [STATS[i] for i in less_idx]
        core_idx = [i for i in range(9) if self.weights[i] in (4, 5)]
        shifted_idx = [i for i in range(9) if abs(w_bal[i] - step_base_w[i]) > 1e-6]
        rel_idx = sorted({*more_idx, *less_idx, *core_idx, *shifted_idx})
        raw_weights_txt = "/".join(f"{STATS[i]}{step_base_w[i]}" for i in rel_idx)
        eff_shift_parts = [f"{STATS[i]}{step_base_w[i]}→{_fmt_num(w_bal[i])}" for i in shifted_idx]
        eff_shift_txt = "、".join(eff_shift_parts)

        bal_pick = round(sum(g_pick[i] * w_bal[i] for i in range(9)) + sb_pick, 4)
        bal_orig = round(sum(g_orig[i] * w_bal[i] for i in range(9)) + sb_orig, 4)
        is_bal_tie = abs(bal_pick - bal_orig) < 1e-6
        tier_pick = _TIER.get(pick_cls, "")
        tier_orig = _TIER.get(orig_cls, "")
        rk_pick = _TIER_RANK.get(tier_pick, 0)
        rk_orig = _TIER_RANK.get(tier_orig, 0)
        if is_bal_tie:
            if rk_pick > rk_orig and tier_pick and tier_orig:
                tie_rule = f"同分按{tier_pick}>{tier_orig}破平选{pick_cls}"
            elif pick_cls in self.required:
                tie_rule = f"同分优先必考{pick_cls}"
            else:
                tie_rule = f"同分按优先序选{pick_cls}"
            bal_cmp_txt = f"{_fmt_num(bal_pick)}={_fmt_num(bal_orig)} 打平，{tie_rule}"
        else:
            tie_rule = ""
            bal_cmp_txt = f"{pick_cls} {_fmt_num(bal_pick)}>{orig_cls} {_fmt_num(bal_orig)}"

        stats_gap_parts = []
        if stats:
            for i in core_idx:
                for j in core_idx:
                    gap = stats[i] - stats[j]
                    if gap > self.balance_gap:
                        if abs(step_base_w[1] - 5) < 1e-6 and i == 1 and abs(w_bal[1] - 5.0) < 1e-6 and self.weights[1] != 5:
                            continue
                        stats_gap_parts.append(f"裸{STATS[i]}{stats[i]}>{STATS[j]}{stats[j]}(+{gap})")
        stats_gap_txt = "、".join(stats_gap_parts) or why
        transfer_per_pt = round(self.balance_step / 2.0, 4)
        short_tag = f"均衡补{more_names[0]}" if len(more_names) == 1 else "均衡加点"
        raw_dsc = int(raw_score_pick - raw_score_orig)
        inline_explain = (
            f"原始权重 {raw_weights_txt}（{orig_cls}{raw_score_orig} vs {pick_cls}{raw_score_pick}，{raw_dsc:+d}分）；"
            f"因{stats_gap_txt}超差{self.balance_gap}阈值（每超1点转{_fmt_num(transfer_per_pt)}权重，限4~5），"
            f"调权 {eff_shift_txt}，均衡分 {bal_cmp_txt}"
        )
        summary = f"{short_tag}：{inline_explain}"
        full_note = (
            f"均衡：{why}（规则：权重≥4项差>{self.balance_gap}每超1点转{_fmt_num(transfer_per_pt)}权重，限4~5；"
            f"原始权重 {raw_weights_txt} → 调权 {eff_shift_txt}；均衡分 {bal_cmp_txt}），"
            f"所以用{pick_cls}换{orig_cls}（多 {' '.join(more_names) or '—'}、少 {' '.join(less_names) or '—'}）"
        )
        return {
            "lv": lv,
            "pick": pick_cls,
            "orig": orig_cls,
            "more": more_names,
            "less": less_names,
            "rawWeightsText": raw_weights_txt,
            "effWeightsText": eff_shift_txt,
            "statsGapText": stats_gap_txt,
            "gapThreshold": self.balance_gap,
            "transferPerPt": transfer_per_pt,
            "rawScorePick": int(raw_score_pick),
            "rawScoreOrig": int(raw_score_orig),
            "rawScoreDiff": raw_dsc,
            "balScorePick": bal_pick,
            "balScoreOrig": bal_orig,
            "isBalTie": is_bal_tie,
            "tieRule": tie_rule,
            "shortTag": short_tag,
            "inlineExplain": inline_explain,
            "summary": summary,
            "fullNote": full_note,
        }

    def rebalance(self, actions):
        """按成长均衡重选每一级的职业（考试位置不变），返回新动作和每步说明。"""
        if not self.stats:
            return actions, {}
        stats, usable, out, notes = list(self.stats), list(self.owned), [], {}
        cur_str = self.str_start
        done = 0
        for step, (act, cls) in enumerate(actions):
            if act != "升级":
                if cls in self.exam_options:
                    usable.append(cls)
                out.append((act, cls))
                continue
            lv = self.level + done
            usable_t = tuple(usable)
            dyn_info = self.dynamic_str_weight_info(step, lv, cur_str, usable_t)
            step_w = self.weights_at(step, lv, cur_str, usable_t)
            w, why = self.balanced_weights(stats, w_str_override=dyn_info["weight"], lock_str_5=dyn_info["locked"])
            def bal(c):
                g = self.result(step, lv, c)[1]
                return sum(a * b for a, b in zip(g, w)) + self.prefer.get(c, 0)
            cand = usable
            if self.str_start is not None and self.str_bonus:
                # 体格阈值：均衡只在「力量涨不涨」和原选择一样的职业里换，不打乱力量凑 5 的计划
                g_cls1 = self.result(step, lv, cls)[1][1]
                cand = [c for c in usable if self.result(step, lv, c)[1][1] == g_cls1] or usable
            pick = max(cand, key=lambda c: (round(bal(c), 9), c == cls, _TIER_RANK.get(_TIER.get(c, ""), 0), -self._tb(c)))
            boosted = [i for i in range(9) if w[i] > step_w[i] + 1e-9]
            g0_, g1_ = self.result(step, lv, cls)[1], self.result(step, lv, pick)[1]
            if pick != cls and not any(g1_[i] > g0_[i] for i in boosted):
                pick = cls    # 换了也补不到落后的那项，不换
            if pick != cls and bal(pick) > bal(cls) + 1e-9:
                sc0, g0 = self.score_at(step, lv, cls, cur_str, usable_t)
                sc1, g1 = self.score_at(step, lv, pick, cur_str, usable_t)
                sb0 = self.str_gain_bonus(cur_str, g0) if cur_str is not None else 0
                sb1 = self.str_gain_bonus(cur_str, g1) if cur_str is not None else 0
                bdet = self.describe_balance_switch(
                    step=step,
                    lv=lv,
                    stats=stats,
                    pick_cls=pick,
                    orig_cls=cls,
                    g_pick=g1,
                    g_orig=g0,
                    raw_score_pick=int(sc1 + sb1),
                    raw_score_orig=int(sc0 + sb0),
                    w_bal=w,
                    step_base_w=step_w,
                    why=why,
                    sb_pick=sb1,
                    sb_orig=sb0,
                )
                notes[step] = bdet["fullNote"]
                notes.setdefault("balance_detail", {})[step] = bdet
            else:
                pick = cls
            out.append((act, pick))
            g_pick = self.result(step, lv, pick)[1]
            stats = [a + b for a, b in zip(stats, g_pick)]
            if cur_str is not None:
                cur_str += g_pick[1]
            done += 1
        return out, notes

    def _rows(self, actions):
        rows, done, usable = [], 0, list(self.owned)
        cur_str = self.str_start
        dyn_notes = {}
        for step, (act, cls) in enumerate(actions):
            lv = self.level + done
            usable_t = tuple(usable)
            dyn_info = self.dynamic_str_weight_info(step, lv, cur_str, usable_t)
            ranked = self.ranked_at(step, lv, usable, cur_str, usable_t)
            compare = "  ".join(f"{c}{s}" for s, c in ranked)
            if act == "升级":
                s, g = self.score_at(step, lv, cls, cur_str, usable_t)
                alts = []
                # 所有候选职业（已有 + 可考）里，有没有涨「不同项」的；没到手的标「需考」
                everyone = list(dict.fromkeys(usable + list(self.exam_options)))
                for s2, c2 in self.ranked_at(step, lv, everyone, cur_str, usable_t):
                    g2 = self.result(step, lv, c2)[1]
                    gained = [STATS[i] for i in range(9) if g2[i] > g[i]]
                    lost = [STATS[i] for i in range(9) if g2[i] < g[i]]
                    if c2 != cls and gained:      # 至少多涨了一项 → 不是单纯变差
                        alts.append(f"{c2}{'' if c2 in usable else '[需考]'}{s2}（+{' '.join(gained)}" + (f" −{' '.join(lost)}" if lost else "") + "）")
                row = PlanRow(step, self.seed_at(step), act, cls, lv, list(g), s, compare, "；".join(alts))
                row.str_weight = dyn_info["weight"]
                row._best = ranked[0][0]
                if dyn_info["active"] and dyn_info["note"]:
                    dyn_notes[step] = dyn_info["note"]
                if cur_str is not None:
                    row.bonus = self.str_gain_bonus(cur_str, g)
                    if row.bonus:
                        row.str_note = f"体格：力量 {cur_str}→{cur_str + g[1]}（5 的倍数，体格 +1），+{row.bonus} 分"
                    cur_str += g[1]
                rows.append(row)
                done += 1
            else:
                s, c = ranked[0]
                g = self.result(step, lv, c)[1]
                row = PlanRow(step, self.seed_at(step), act, cls, None, list(g), s, compare)
                row.str_weight = dyn_info["weight"]
                rows.append(row)
                if cls in self.exam_options:
                    usable.append(cls)
        # 为了体格少拿分的级：这一级不是最高分、但多 1 点力量，让后面某一级力量到 5 的倍数
        ups = [r for r in rows if r.action == "升级"]
        for i, r in enumerate(ups):
            best = getattr(r, "_best", r.score)
            if r.score < best and r.gains[1] > 0 and not r.str_note:
                end = (cur_str if cur_str is not None else 0)
                if cur_str is None:
                    continue
                if end % 5 == 0:
                    r.str_note = (f"体格：这一级比最高分少 {best - r.score} 分，换 1 点力量。少了这 1 点，"
                                  f"力量到 Lv{self.level + len(ups)} 只有 {end - 1}，拿不到 {end} 的体格 +1（+{self.str_bonus} 分）")
                else:
                    r.str_note = f"体格：这一级比最高分少 {best - r.score} 分，换 1 点力量，让力量更早到 5 的倍数（体格 +1）"
        for r in ups:
            dn = dyn_notes.get(r.step)
            if dn:
                r.str_note = f"{r.str_note}；{dn}" if r.str_note else dn
        return rows


def exam_tiers(planner, plan):
    """这条路线里每场考试的级别：新职业按 fw_classes 的级别，纯跳过按初级（考任意一个初级就行）。"""
    # 考到但路线里从没用来升级的职业 = 等于跳过（只是顺便拿到职业），门槛按初级算
    used = {r.cls for r in plan.rows if r.action == "升级"}
    return ["初级" if (r.cls not in planner.exam_options or r.cls not in used) else _TIER.get(r.cls, "中级")
            for r in plan.rows if r.action != "升级"]


def _load_tiers():
    import json, os
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fw_classes.json")
    try:
        return {c["name"]: c["tier"] for c in json.load(open(path, encoding="utf-8"))}
    except OSError:
        return {}


_TIER = _load_tiers()
_TIER_RANK = {"基础": 0, "初级": 1, "中级": 2, "高级": 3, "上级": 3, "最上级": 4}


def exam_gold(planner, tiers):
    """这些级别的转职要花多少手形金币。"""
    g = planner.permit_gold
    return sum(g.get(t, g["中级"]) for t in tiers)


def plan_gold(planner, plan):
    """一条路线实际花的手形金币：按考的那个职业的真实级别（考试当下就买手形）；纯跳过按初级。
    和 DP 里扣的完全一致（审查 11-08：以前最终净值把「没用上的中级」按初级算，两套成本）。"""
    acts = getattr(plan, "raw_actions", None) or tuple(("考试", r.cls) for r in plan.rows if r.action != "升级")
    return exam_gold(planner, ["初级" if c in (None, "跳过") else _TIER.get(c, "中级") for a, c in acts if a == "考试"])


def plan_all(planner: Planner, max_exams: int, min_gain_per_exam: int | None = None, min_gain_basic: int | None = None):
    """对每个考试上限求最优，再定建议考几次：
    多考的每一场，中级（及以上）要多 min_gain_per_exam 分、初级（含纯跳过）要多 min_gain_basic 分；
    可以一次多考几场（门槛相加），这样「先亏一点、再多考一场大赚」的组合不会漏掉。"""
    # 门槛默认用角色自己的（P0 角色 8/4，其他角色更高，省资源）
    th = getattr(planner, "thresholds", (8, 4))
    min_gain_per_exam = th[0] if min_gain_per_exam is None else min_gain_per_exam
    min_gain_basic = th[1] if min_gain_basic is None else min_gain_basic
    if getattr(planner, "rule_based", False):
        g = planner.rule_plan()
        plans = [None] * (g.exams + 1)
        plans[g.exams] = g
        if g.exams > 0:
            planner.rule_based = False
            try:
                p0 = planner.dp_plan(0)   # 不转职不跳过的对照（满足不了必转时为 None）
            finally:
                planner.rule_based = True
            plans[0] = p0
        return plans, g.exams
    plans = [planner.best_plan(k) for k in range(max_exams + 1)]
    ok = [p is not None and p.total > 0 for p in plans]
    if not any(ok) and getattr(planner, "require_mid", False):
        # 怎么考都进不了中级（考试都过不了）：放宽这条，照常规划，并记下来
        planner.require_mid, planner.mid_dropped = False, True
        plans = [planner.best_plan(k) for k in range(max_exams + 1)]
        ok = [p is not None and p.total > 0 for p in plans]
    if getattr(planner, "gold_per_pt", None) and any(ok):
        # 11-08 晚：目标 = 加权分 − 手形金币/（每分金币），规划时已经扣了；挑净值最高的（同分取转职少的）
        netv = lambda p: p.total - plan_gold(planner, p) / planner.gold_per_pt
        k = max((i for i in range(len(plans)) if ok[i]), key=lambda i: (round(netv(plans[i]), 6), -plans[i].exams, -i))
        return plans, k
    k = next((i for i, v in enumerate(ok) if v), 0)
    while True:
        base = exam_tiers(planner, plans[k])
        nxt, best = None, -1
        for m in range(k + 1, len(plans)):
            if not ok[m]:
                continue
            t = exam_tiers(planner, plans[m])
            if getattr(planner, "gold_per_pt", None):
                # 11-08 晚：按手形金币算（跳过按初级手形），换成加权分
                need = (exam_gold(planner, t) - exam_gold(planner, base)) / planner.gold_per_pt
            else:
                mid = max(0, sum(x != "初级" for x in t) - sum(x != "初级" for x in base))
                need = mid * min_gain_per_exam + (m - k - mid) * min_gain_basic
            surplus = plans[m].total - plans[k].total - need
            if surplus >= 0 and (nxt is None or surplus > best):
                nxt, best = m, surplus
        if nxt is None:
            return plans, k
        k = nxt
