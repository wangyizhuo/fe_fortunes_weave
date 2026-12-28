/* 全站零 DOM 汉语拼音匹配引擎（全拼 / 首字母 / 音节前缀 / 混拼 / 多音字 / 精准高亮，Browser + Node.js 通用） */
(function (root, factory) {
  const utils =
    typeof module === "object" && module.exports
      ? require("./utils.js")
      : root.FE.utils;
  const api = factory(utils);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FE = root.FE || {};
  root.FE.pinyinLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function (U) {
  // 经 ICU CLDR zh-CN-u-co-pinyin 逐音节实测校准的 402 组音节边界锚点（严格单调递增）
  const ANCHORS = [
    ["a","吖"],["ai","哎"],["an","安"],["ang","肮"],["ao","凹"],
    ["ba","八"],["bai","掰"],["ban","班"],["bang","邦"],["bao","包"],["bei","卑"],["ben","奔"],["beng","崩"],["bi","逼"],["bian","边"],["biao","标"],["bie","憋"],["bin","宾"],["bing","冰"],["bo","波"],["bu","卜"],
    ["ca","嚓"],["cai","猜"],["can","参"],["cang","仓"],["cao","操"],["ce","冊"],["cen","岑"],["ceng","曽"],["cha","叉"],["chai","拆"],["chan","搀"],["chang","昌"],["chao","抄"],["che","车"],["chen","抻"],["cheng","称"],["chi","吃"],["chong","充"],["chou","抽"],["chu","出"],["chua","歘"],["chuai","揣"],["chuan","川"],["chuang","窗"],["chui","吹"],["chun","春"],["chuo","戳"],["ci","疵"],["cong","匆"],["cou","凑"],["cu","粗"],["cuan","汆"],["cui","崔"],["cun","村"],["cuo","搓"],
    ["da","哒"],["dai","呆"],["dan","丹"],["dang","当"],["dao","刀"],["de","嘚"],["den","扽"],["deng","灯"],["di","低"],["dia","嗲"],["dian","掂"],["diao","雕"],["die","爹"],["ding","丁"],["diu","丢"],["dong","东"],["dou","都"],["du","督"],["duan","端"],["dui","堆"],["dun","吨"],["duo","多"],
    ["e","妸"],["ei","诶"],["en","恩"],["eng","鞥"],["er","儿"],
    ["fa","发"],["fan","帆"],["fang","方"],["fei","飞"],["fen","分"],["feng","丰"],["fiao","覅"],["fo","仏"],["fou","紑"],["fu","夫"],
    ["ga","嘎"],["gai","该"],["gan","甘"],["gang","冈"],["gao","高"],["ge","戈"],["gei","给"],["gen","根"],["geng","耕"],["gong","工"],["gou","勾"],["gu","估"],["gua","瓜"],["guai","乖"],["guan","关"],["guang","光"],["gui","归"],["gun","衮"],["guo","郭"],
    ["ha","哈"],["hai","咳"],["han","酣"],["hang","夯"],["hao","蒿"],["he","喝"],["hei","黑"],["hen","痕"],["heng","亨"],["hong","轰"],["hou","齁"],["hu","乎"],["hua","花"],["huai","怀"],["huan","欢"],["huang","荒"],["hui","灰"],["hun","昏"],["huo","豁"],
    ["ji","击"],["jia","加"],["jian","尖"],["jiang","江"],["jiao","交"],["jie","阶"],["jin","今"],["jing","京"],["jiong","窘"],["jiu","纠"],["ju","居"],["juan","捐"],["jue","撅"],["jun","军"],
    ["ka","咖"],["kai","开"],["kan","刊"],["kang","康"],["kao","尻"],["ke","苛"],["kei","剋"],["ken","肯"],["keng","坑"],["kong","空"],["kou","抠"],["ku","枯"],["kua","夸"],["kuai","块"],["kuan","宽"],["kuang","筐"],["kui","亏"],["kun","坤"],["kuo","扩"],
    ["la","拉"],["lai","来"],["lan","兰"],["lang","郎"],["lao","捞"],["le","乐"],["lei","雷"],["leng","棱"],["li","哩"],["lia","俩"],["lian","连"],["liang","良"],["liao","撩"],["lie","咧"],["lin","拎"],["ling","伶"],["liu","溜"],["long","龙"],["lou","搂"],["lu","撸"],["lv","驴"],["luan","挛"],["lve","掠"],["lun","抡"],["luo","罗"],
    ["ma","妈"],["mai","埋"],["man","嫚"],["mang","芒"],["mao","猫"],["me","么"],["mei","没"],["men","门"],["meng","蒙"],["mi","咪"],["mian","棉"],["miao","喵"],["mie","咩"],["min","民"],["ming","名"],["miu","谬"],["mo","摸"],["mou","谋"],["mu","母"],
    ["na","拿"],["nai","乃"],["nan","男"],["nang","囊"],["nao","挠"],["ne","呢"],["nei","内"],["nen","嫩"],["neng","能"],["ni","妮"],["nian","拈"],["niang","娘"],["niao","鸟"],["nie","捏"],["nin","您"],["ning","宁"],["niu","妞"],["nong","农"],["nou","耨"],["nu","奴"],["nv","女"],["nuan","暖"],["nve","虐"],["nuo","挪"],
    ["o","哦"],["ou","欧"],
    ["pa","趴"],["pai","拍"],["pan","潘"],["pang","乓"],["pao","抛"],["pei","胚"],["pen","喷"],["peng","烹"],["pi","批"],["pian","偏"],["piao","飘"],["pie","撇"],["pin","拼"],["ping","乒"],["po","坡"],["pou","剖"],["pu","扑"],
    ["qi","七"],["qia","掐"],["qian","千"],["qiang","枪"],["qiao","敲"],["qie","且"],["qin","亲"],["qing","青"],["qiong","穷"],["qiu","丘"],["qu","区"],["quan","圈"],["que","缺"],["qun","群"],
    ["ran","然"],["rang","嚷"],["rao","饶"],["re","惹"],["ren","人"],["reng","扔"],["ri","日"],["rong","容"],["rou","柔"],["ru","如"],["rua","挼"],["ruan","软"],["rui","蕊"],["run","润"],["ruo","若"],
    ["sa","撒"],["sai","塞"],["san","三"],["sang","桑"],["sao","骚"],["se","色"],["sen","森"],["seng","僧"],["sha","杀"],["shai","筛"],["shan","山"],["shang","伤"],["shao","烧"],["she","奢"],["shei","谁"],["shen","申"],["sheng","升"],["shi","尸"],["shou","収"],["shu","书"],["shua","刷"],["shuai","衰"],["shuan","栓"],["shuang","双"],["shui","水"],["shun","吮"],["shuo","说"],["si","丝"],["song","松"],["sou","捜"],["su","苏"],["suan","酸"],["sui","虽"],["sun","孙"],["suo","缩"],
    ["ta","他"],["tai","胎"],["tan","坍"],["tang","汤"],["tao","涛"],["te","忒"],["teng","疼"],["ti","剔"],["tian","天"],["tiao","挑"],["tie","帖"],["ting","厅"],["tong","通"],["tou","偷"],["tu","突"],["tuan","湍"],["tui","推"],["tun","吞"],["tuo","托"],
    ["wa","挖"],["wai","歪"],["wan","弯"],["wang","汪"],["wei","危"],["wen","温"],["weng","翁"],["wo","涡"],["wu","乌"],
    ["xi","夕"],["xia","虾"],["xian","先"],["xiang","香"],["xiao","消"],["xie","些"],["xin","心"],["xing","星"],["xiong","凶"],["xiu","休"],["xu","须"],["xuan","宣"],["xue","削"],["xun","勋"],
    ["ya","丫"],["yan","烟"],["yang","央"],["yao","腰"],["ye","椰"],["yi","一"],["yin","因"],["ying","英"],["yo","哟"],["yong","佣"],["you","优"],["yu","淤"],["yuan","冤"],["yue","约"],["yun","晕"],
    ["za","匝"],["zai","灾"],["zan","簪"],["zang","脏"],["zao","遭"],["ze","则"],["zei","贼"],["zen","怎"],["zeng","增"],["zha","扎"],["zhai","斋"],["zhan","沾"],["zhang","张"],["zhao","招"],["zhe","遮"],["zhei","这"],["zhen","针"],["zheng","争"],["zhi","之"],["zhong","中"],["zhou","州"],["zhu","朱"],["zhua","抓"],["zhuai","拽"],["zhuan","专"],["zhuang","妆"],["zhui","追"],["zhun","谆"],["zhuo","捉"],["zi","兹"],["zong","宗"],["zou","邹"],["zu","租"],["zuan","钻"],["zui","厜"],["zun","尊"],["zuo","嘬"]
  ];

  // 常见多音字与游戏专有名词多读音表（覆盖长/重/都/调/传/藏/骑/奇/解/血/绿/女等）
  const POLYPHONES = {
    "阿": ["a", "e"], "艾": ["ai", "yi"], "堡": ["bao", "bu", "pu"], "暴": ["bao", "pu"],
    "背": ["bei"], "秘": ["mi", "bi"], "薄": ["bo", "bao"], "泊": ["bo", "po"],
    "参": ["can", "shen", "cen"], "藏": ["cang", "zang"], "曾": ["zeng", "ceng"],
    "差": ["cha", "chai", "ci"], "长": ["chang", "zhang"], "朝": ["chao", "zhao"],
    "称": ["cheng", "chen"], "重": ["zhong", "chong"], "传": ["chuan", "zhuan"],
    "大": ["da", "dai"], "单": ["dan", "shan", "chan"], "弹": ["dan", "tan"],
    "得": ["de", "dei"], "的": ["de", "di"], "地": ["di", "de"], "调": ["tiao", "diao"],
    "都": ["du", "dou"], "度": ["du", "duo"], "恶": ["e", "wu"], "佛": ["fo", "fu"],
    "干": ["gan"], "给": ["gei", "ji"], "龟": ["gui", "jun"], "还": ["hai", "huan"],
    "行": ["xing", "hang"], "和": ["he", "huo"], "黑": ["hei"], "黒": ["hei"],
    "会": ["hui", "kuai"], "奇": ["qi", "ji"], "骑": ["qi", "ji"], "系": ["xi", "ji"],
    "降": ["jiang", "xiang"], "角": ["jiao", "jue"], "校": ["xiao", "jiao"],
    "教": ["jiao"], "觉": ["jue", "jiao"], "解": ["jie", "xie"], "劲": ["jin", "jing"],
    "炯": ["jiong"], "圈": ["quan", "juan"], "卡": ["ka", "qia"], "咖": ["ka", "ga"],
    "壳": ["ke", "qiao"], "乐": ["le", "yue"], "了": ["le", "liao"], "露": ["lu", "lou"],
    "落": ["luo", "la"], "绿": ["lv", "lu"], "率": ["lv", "lu", "shuai"],
    "略": ["lve", "lue"], "掠": ["lve", "lue"], "脉": ["mai", "mo"], "没": ["mei", "mo"],
    "模": ["mo", "mu"], "那": ["na", "nei"], "哪": ["na", "ne"], "女": ["nv", "nu"],
    "虐": ["nve", "nue"], "炮": ["pao", "bao"], "朴": ["pu", "piao"], "栖": ["qi", "xi"],
    "强": ["qiang", "jiang"], "区": ["qu", "ou"], "塞": ["sai", "se"], "色": ["se", "shai"],
    "刹": ["sha", "cha"], "舍": ["she"], "什": ["shen", "shi"], "省": ["sheng", "xing"],
    "盛": ["sheng", "cheng"], "石": ["shi", "dan"], "说": ["shuo", "shui"],
    "似": ["si", "shi"], "宿": ["su", "xiu"], "提": ["ti", "di"], "铁": ["tie"],
    "鉄": ["tie"], "削": ["xiao", "xue"], "血": ["xue", "xie"], "燕": ["yan"],
    "叶": ["ye"], "扎": ["zha", "za"], "折": ["zhe", "she"], "这": ["zhe", "zhei"],
    "着": ["zhe", "zhuo", "zhao"], "爪": ["zhao", "zhua"], "中": ["zhong"],
    "种": ["zhong"], "转": ["zhuan"], "钻": ["zuan"], "作": ["zuo"], "佐": ["zuo"]
  };

  let collator = null;
  let collatorWorks = false;
  try {
    if (typeof Intl !== "undefined" && Intl.Collator) {
      collator = new Intl.Collator("zh-CN-u-co-pinyin");
      // 自检确保当前运行环境确实启用了拼音排序（而非按码点排序）
      collatorWorks = collator.compare("阿", "巴") < 0 && collator.compare("巴", "擦") < 0 && collator.compare("魅", "面") < 0;
    }
  } catch (_) {
    collator = null;
    collatorWorks = false;
  }

  const charCache = new Map();
  const tokenCache = new Map();
  const MAX_TOKEN_CACHE = 4000;

  function isHanzi(ch) {
    const code = ch.charCodeAt(0);
    return code >= 0x4e00 && code <= 0x9fff;
  }

  function isBridgePunct(ch) {
    return ch === "·" || ch === "・" || ch === "‧" || ch === "-" || ch === "—";
  }

  function expandVVariants(syls) {
    const out = [];
    for (const s of syls) {
      if (!s) continue;
      if (!out.includes(s)) out.push(s);
      if (s.includes("v")) {
        const u = s.replace(/v/g, "u");
        if (!out.includes(u)) out.push(u);
      }
    }
    return out;
  }

  function getCharPinyin(ch) {
    if (!ch) return [];
    const hit = charCache.get(ch);
    if (hit) return hit;

    const poly = POLYPHONES[ch];
    if (!isHanzi(ch)) {
      const res = poly ? expandVVariants(poly) : [];
      charCache.set(ch, res);
      return res;
    }

    let base = "";
    if (collatorWorks && collator) {
      let lo = 0;
      let hi = ANCHORS.length - 1;
      let ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (collator.compare(ch, ANCHORS[mid][1]) >= 0) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      base = ANCHORS[ans][0];
    }

    const list = [];
    if (poly) {
      for (const p of poly) if (!list.includes(p)) list.push(p);
    }
    if (base && !list.includes(base)) list.push(base);
    const finalList = expandVVariants(list);
    charCache.set(ch, finalList);
    return finalList;
  }

  function toPinyinTokens(text) {
    const s = String(text || "");
    if (!s) return [];
    const cached = tokenCache.get(s);
    if (cached) return cached;

    const tokens = [];
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (isHanzi(ch)) {
        tokens.push({ idx: i, ch, lower: ch, hanzi: true, bridge: false, syls: getCharPinyin(ch) });
      } else {
        tokens.push({ idx: i, ch, lower: ch.toLowerCase(), hanzi: false, bridge: isBridgePunct(ch), syls: null });
      }
    }
    if (tokenCache.size >= MAX_TOKEN_CACHE) tokenCache.clear();
    tokenCache.set(s, tokens);
    return tokens;
  }

  function normalizeQueryToken(qt) {
    return String(qt || "")
      .trim()
      .toLowerCase()
      .replace(/ü/g, "v")
      .replace(/[·・‧']/g, "");
  }

  function stripBridges(s) {
    return String(s || "").toLowerCase().replace(/[·・‧]/g, "");
  }

  /**
   * 在 text 中定位单个词元 qt 的最佳匹配区间 [start, end)（支持原字、忽略中点、全拼、首字母、音节前缀与混拼）。
   * 命中返回 { start, end }，未命中返回 null。
   */
  function findTokenMatchSpan(text, rawToken) {
    const s = String(text || "");
    const raw = String(rawToken || "").trim();
    if (!raw) return null;
    if (!s) return null;

    // 1. 直接大小写不敏感子串（最快路径）
    const lowS = s.toLowerCase();
    const lowRaw = raw.toLowerCase();
    const directIdx = lowS.indexOf(lowRaw);
    if (directIdx >= 0) {
      return { start: directIdx, end: directIdx + raw.length };
    }

    const qt = normalizeQueryToken(raw);
    if (!qt) return null;

    // 2. 忽略中点（如「达米纳」匹配「达·米纳剑」）
    if (!/[a-z]/.test(qt)) {
      const tokens = toPinyinTokens(s);
      for (let start = 0; start < tokens.length; start++) {
        if (tokens[start].bridge) continue;
        let ti = start;
        let qi = 0;
        while (ti < tokens.length && qi < qt.length) {
          if (tokens[ti].bridge && qi > 0) { ti++; continue; }
          if (tokens[ti].lower === qt[qi]) { ti++; qi++; }
          else break;
        }
        if (qi === qt.length) return { start, end: ti };
      }
      return null;
    }

    // 3. 含英文字母：执行音节边界对齐的拼音 / 首字母 / 混拼匹配（防跨音节误判）
    const tokens = toPinyinTokens(s);
    const n = tokens.length;
    const qLen = qt.length;

    for (let start = 0; start < n; start++) {
      const firstTok = tokens[start];
      if (firstTok.bridge) continue;
      // 快速剪枝：起始字符必须匹配字面字符或拼音首字母
      if (firstTok.hanzi) {
        let canStart = firstTok.lower === qt[0];
        if (!canStart) {
          for (let k = 0; k < firstTok.syls.length; k++) {
            if (firstTok.syls[k][0] === qt[0]) { canStart = true; break; }
          }
        }
        if (!canStart) continue;
      } else if (firstTok.lower !== qt[0]) {
        continue;
      }

      // 记忆化 DFS：(ti, qi) -> 最短结束位置 end（-1 表示失败）
      const memo = new Map();
      const dfs = (ti, qi) => {
        if (qi >= qLen) return ti;
        if (ti >= n) return -1;
        const mkey = (ti << 8) | qi;
        if (memo.has(mkey)) return memo.get(mkey);

        const tok = tokens[ti];
        let best = -1;

        if (tok.bridge && qi > 0) {
          best = dfs(ti + 1, qi);
          memo.set(mkey, best);
          return best;
        }

        if (!tok.hanzi) {
          if (tok.lower === qt[qi]) {
            best = dfs(ti + 1, qi + 1);
          }
          memo.set(mkey, best);
          return best;
        }

        // 字面汉字直匹配（支持「魅惑mj」「mh面具」等混拼）
        if (tok.lower === qt[qi]) {
          const endLit = dfs(ti + 1, qi + 1);
          if (endLit >= 0 && (best < 0 || endLit < best)) best = endLit;
        }

        const rem = qt.slice(qi);
        for (let k = 0; k < tok.syls.length; k++) {
          const syl = tok.syls[k];
          if (!syl || syl[0] !== qt[qi]) continue;

          // (a) 整音节匹配（如 mei 匹配 魅）
          if (rem.length >= syl.length && rem.startsWith(syl)) {
            const end = dfs(ti + 1, qi + syl.length);
            if (end >= 0 && (best < 0 || end < best)) best = end;
          }
          // (b) 末尾音节前缀匹配（如 meih 匹配 魅惑，或 meihu 匹配 魅惑）
          if (rem.length < syl.length && syl.startsWith(rem)) {
            const end = ti + 1;
            if (best < 0 || end < best) best = end;
          }
          // (c) 首字母匹配（如 mhmj 匹配 魅惑面具，或 zh/ch/sh 声母前缀后接下一字）
          if (syl.length > 1) {
            const end1 = dfs(ti + 1, qi + 1);
            if (end1 >= 0 && (best < 0 || end1 < best)) best = end1;
            // 支持 zh/ch/sh 双字母声母缩写（如 zhz 匹配 重装）
            if ((syl.startsWith("zh") || syl.startsWith("ch") || syl.startsWith("sh")) && rem.startsWith(syl.slice(0, 2)) && syl.length > 2) {
              const end2 = dfs(ti + 1, qi + 2);
              if (end2 >= 0 && (best < 0 || end2 < best)) best = end2;
            }
          }
        }

        memo.set(mkey, best);
        return best;
      };

      const endPos = dfs(start, 0);
      if (endPos >= 0) {
        return { start, end: endPos };
      }
    }

    return null;
  }

  /**
   * 统一全站查询匹配入口：
   * 支持空格分隔多词元 AND 匹配，每个词元均支持原字、英文、忽略中点、拼音全拼、首字母与混拼。
   */
  function matchesQuery(haystack, query) {
    const q = String(query || "").trim();
    if (!q) return true;
    const h = String(haystack || "");
    if (!h) return false;

    // 极速单串直命中路径
    const lowH = h.toLowerCase();
    const lowQ = q.toLowerCase();
    if (lowH.includes(lowQ)) return true;

    const parts = q.split(/\s+/).filter(Boolean);
    if (!parts.length) return true;

    // 整段拼音匹配（如 "mei huo" 合并为 "meihuo" 也能命中连续汉字，同时兼容空格分拆 AND）
    let allPartsHit = true;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const lp = p.toLowerCase();
      if (lowH.includes(lp)) continue;
      if (stripBridges(lowH).includes(normalizeQueryToken(lp))) continue;
      if (!findTokenMatchSpan(h, p)) {
        allPartsHit = false;
        break;
      }
    }
    if (allPartsHit) return true;

    if (parts.length > 1) {
      const joined = parts.join("");
      if (findTokenMatchSpan(h, joined)) return true;
    }
    return false;
  }

  /**
   * 高亮文本中命中的字面子串或拼音对应汉字片段（返回安全转义后的 HTML）。
   */
  function highlightMatch(text, query) {
    const raw = String(text ?? "");
    const q = String(query || "").trim();
    if (!q || !raw) return U.esc(raw);

    const span =
      findTokenMatchSpan(raw, q) ||
      (q.includes(" ") ? findTokenMatchSpan(raw, q.replace(/\s+/g, "")) : null) ||
      q.split(/\s+/).filter(Boolean).map(p => findTokenMatchSpan(raw, p)).find(Boolean);

    if (!span) return U.esc(raw);
    return (
      U.esc(raw.slice(0, span.start)) +
      "<mark>" +
      U.esc(raw.slice(span.start, span.end)) +
      "</mark>" +
      U.esc(raw.slice(span.end))
    );
  }

  /**
   * 将中文字符串转为全拼与首字母摘要（供单元测试与调试查验）。
   */
  function toPinyinSummary(text) {
    const tokens = toPinyinTokens(text);
    const full = [];
    const initials = [];
    for (const t of tokens) {
      if (t.hanzi && t.syls.length) {
        full.push(t.syls[0]);
        initials.push(t.syls[0][0]);
      } else if (!t.bridge && t.lower.trim()) {
        full.push(t.lower);
        initials.push(t.lower);
      }
    }
    return { full: full.join(""), initials: initials.join("") };
  }

  return {
    getCharPinyin,
    toPinyinTokens,
    toPinyinSummary,
    findTokenMatchSpan,
    matchesQuery,
    highlightMatch,
  };
});
