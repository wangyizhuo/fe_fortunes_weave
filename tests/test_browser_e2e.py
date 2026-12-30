"""真实浏览器（Playwright Chromium）端到端页面验证套件。

验证内容：
  1. 桌面（1200×900）与手机（390×844）双视口访问全部 9 个视图：
     #meal / #items / #next / #plan / #past / #l45 / #long / #opts / #mine
  2. 零 JS 报错、零 console.error、零失败网络请求（HTTP >= 400）、零横向溢出、零 undefined/NaN/[object Object]
  3. 验证页面确实通过 HTTP 动态加载独立的 ./data/*.json 模块数据
  4. 真实交互验证：友好度搜索与筛选、道具分类与材料反查、路线角色切换与展开、无过时 11-05 文案与无幽灵职业
"""
from __future__ import annotations

import http.server
import json
import os
import socketserver
import threading
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "out"
ALL_TABS = ["next", "plan", "past", "l45", "long", "audit", "opts", "mine", "stargaze", "meal", "chapter", "quests", "explore", "items", "classes", "skills", "chars"]


class _QuietUTF8Handler(http.server.SimpleHTTPRequestHandler):
    _MEM_CACHE: dict[str, tuple[bytes, str]] = {}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(OUT_DIR), **kwargs)

    def guess_type(self, path):
        if str(path).endswith(".webmanifest"):
            return "application/manifest+json; charset=utf-8"
        t = super().guess_type(path)
        if t in ("text/html", "application/json", "text/plain", "text/css", "application/javascript"):
            return t + "; charset=utf-8"
        return t

    def do_GET(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            index_p = os.path.join(path, "index.html")
            if os.path.isfile(index_p):
                path = index_p
        if os.path.isfile(path):
            cached = self._MEM_CACHE.get(path)
            if cached is None:
                with open(path, "rb") as fh:
                    raw = fh.read()
                ctype = self.guess_type(path)
                cached = self._MEM_CACHE[path] = (raw, ctype)
            raw, ctype = cached
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            try:
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        super().do_GET()

    def log_message(self, format, *args):
        pass


class _ReuseTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


class TestBrowserE2E(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (OUT_DIR / "index.html").exists():
            raise RuntimeError("请先运行 python3 build_site.py 生成 out/")
        _QuietUTF8Handler._MEM_CACHE.clear()
        cls.route_data = json.loads((OUT_DIR / "data" / "route.json").read_text(encoding="utf-8"))
        cls.httpd = _ReuseTCPServer(("127.0.0.1", 0), _QuietUTF8Handler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}/index.html"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.pw = sync_playwright().start()
        cls._launch_browser()

    @classmethod
    def _launch_browser(cls):
        args = ["--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--disable-setuid-sandbox"]
        try:
            cls.browser = cls.pw.chromium.launch(channel="chromium", args=args)
        except Exception:
            cls.browser = cls.pw.chromium.launch(args=args)

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "browser", None):
            try:
                cls.browser.close()
            except Exception:
                pass
        cls.pw.stop()
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        if not getattr(self.__class__, "browser", None) or not self.__class__.browser.is_connected():
            self.__class__._launch_browser()
        self.browser = self.__class__.browser

    def tearDown(self):
        pass

    def _new_ctx_page(self, width: int, height: int, allow_sw: bool = False):
        ctx = self.browser.new_context(
            viewport={"width": width, "height": height},
            service_workers="allow" if allow_sw else "block",
            reduced_motion="reduce",
        )
        ctx.route("**/*fonts.g*/*", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
        page = ctx.new_page()
        return ctx, page

    def _goto_safe(self, ctx, page, url: str, on_new_page=None):
        """在容器环境中若 Chromium 渲染进程偶发崩溃或中断静态脚本加载，重建标签页重试导航（不吞真实 JS/断言错误）。"""
        for attempt in range(5):
            try:
                page.goto(url, wait_until="load")
                loaded_ok = page.evaluate("() => Boolean(window.FE && window.FE.routeLogic && window.FE.utils)")
                if loaded_ok or attempt == 4:
                    return page
                raise RuntimeError("Page crashed (transient script abort)")
            except Exception as exc:
                msg = str(exc)
                if ("Page crashed" not in msg and "Target crashed" not in msg) or attempt == 4:
                    raise
                try:
                    page.close()
                except Exception:
                    pass
                page = ctx.new_page()
                if on_new_page:
                    on_new_page(page)
        return page

    def test_all_tabs_desktop_and_mobile_no_errors_no_overflow(self):
        import json as _json
        with open(OUT_DIR / "data" / "classes.json", encoding="utf-8") as fh:
            cls_names = {c["name"] for c in _json.load(fh)["classes"]}
        with open(OUT_DIR / "data" / "skills.json", encoding="utf-8") as fh:
            sk_data = _json.load(fh)
        sk_names = {s["name"] for s in sk_data["skills"]}
        ch_names = {c["name"] for c in sk_data["characters"]}
        valid_by_kind = {"class": cls_names, "skill": sk_names, "char": ch_names}

        fetched_json = set()
        seen_link_kinds = set()
        ctx, page = self._new_ctx_page(1200, 900)
        page_errors = []
        console_errors = []
        failed_reqs = []

        def _bind(pg):
            page_errors.clear()
            console_errors.clear()
            failed_reqs.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))
            pg.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            pg.on(
                "response",
                lambda resp: (
                    fetched_json.add(resp.url.split("/")[-1]) if resp.url.endswith(".json") and resp.status == 200 else None,
                    failed_reqs.append(f"{resp.status} {resp.url}") if resp.status >= 400 and "fonts.googleapis" not in resp.url else None,
                ),
            )

        _bind(page)
        try:
            for vp_idx, (width, height) in enumerate(((1200, 900), (390, 844))):
                if vp_idx > 0:
                    page_errors.clear()
                    console_errors.clear()
                    failed_reqs.clear()
                    page.set_viewport_size({"width": width, "height": height})

                for idx, tab in enumerate(ALL_TABS):
                    if vp_idx == 0 and idx == 0:
                        page = self._goto_safe(ctx, page, f"{self.base_url}#{tab}", _bind)
                    else:
                        page.evaluate("t => { location.hash = '#' + t; }", tab)
                    page.wait_for_function(
                        "() => { const v = document.querySelector('#view'); return Boolean(v && v.children.length > 0 && (v.textContent || '').trim().length > 50); }",
                        timeout=20000,
                    )

                    if vp_idx == 0 and idx == 0:
                        dom_order = page.evaluate("""() => [...document.querySelectorAll('#domains a')].map(a => a.dataset.domain)""")
                        self.assertEqual(
                            dom_order,
                            ["route", "affinity", "explore", "items", "classes", "skills", "chars"],
                            f"顶部导航 Tab 顺序不符: {dom_order}",
                        )

                    # 展开所有折叠块一起检查排版、渲染内容和实体超链接有效性（单次 evaluate 合并展开 + 审计，减少往返与重复排版）
                    check = page.evaluate(
                        """(vw) => {
                          document.querySelectorAll('#view details').forEach(d => { d.open = true; });
                          const sw = document.documentElement.scrollWidth;
                          const txt = document.querySelector('#view')?.textContent || '';
                          const badWords = ['undefined', 'NaN', '[object Object]'].filter(w => txt.includes(w));
                          const kanaMatches = txt.match(/[\\u3040-\\u30ff]+/g) || [];
                          const entLinks = [...document.querySelectorAll('#view a[data-ent-kind]')].map(a => ({
                            kind: a.dataset.entKind,
                            name: a.dataset.entName,
                            href: a.getAttribute('href') || '',
                          }));
                          return { overflow: sw > vw + 1 ? sw : 0, badWords, kanaMatches: [...new Set(kanaMatches)].slice(0, 8), textLen: txt.trim().length, entLinks };
                        }""",
                        width,
                    )
                    self.assertGreater(check["textLen"], 50, f"[{width}px #{tab}] 页面渲染内容为空")
                    self.assertEqual(check["overflow"], 0, f"[{width}px #{tab}] 页面横向溢出 {check['overflow']}px > {width}px")
                    self.assertEqual(check["badWords"], [], f"[{width}px #{tab}] 页面出现异常文字: {check['badWords']}")
                    self.assertEqual(check["kanaMatches"], [], f"[{width}px #{tab}] 页面不允许出现日文假名: {check['kanaMatches']}")
                    for lk in check["entLinks"]:
                        k = lk["kind"]
                        seen_link_kinds.add(k)
                        self.assertIn(k, valid_by_kind, f"[{width}px #{tab}] 未知实体链接类型: {lk}")
                        self.assertIn(lk["name"], valid_by_kind[k], f"[{width}px #{tab}] 死链实体: {lk}")
                        self.assertTrue(lk["href"].startswith("#"), f"[{width}px #{tab}] 非规范 hash 链接: {lk}")

                if width == 1200:
                    perf_rep = page.evaluate("() => window.__FE_PERF__ ? window.__FE_PERF__.report() : null")
                    self.assertIsNotNone(perf_rep, "前端性能遥测 window.__FE_PERF__ 必须就绪")
                    self.assertGreaterEqual(perf_rep["network"]["fileCount"], 7, f"应记录全部 7 份 JSON 拉取遥测: {perf_rep['network']}")
                    self.assertGreaterEqual(perf_rep["render"]["count"], len(ALL_TABS), f"应记录全部 17 视图渲染遥测: {perf_rep['render']}")
                    self.assertEqual(perf_rep["render"]["count"], len(ALL_TABS), f"冷启动不应触发重复双渲染: {perf_rep['render']}")

                self.assertEqual(page_errors, [], f"[{width}px] JS pageerror: {page_errors}")
                self.assertEqual(console_errors, [], f"[{width}px] console.error: {console_errors}")
                self.assertEqual(failed_reqs, [], f"[{width}px] HTTP 错误请求: {failed_reqs}")
        finally:
            ctx.close()

        self.assertEqual(seen_link_kinds, {"class", "skill", "char"}, f"应覆盖全部三类实体超链接，实际: {seen_link_kinds}")

        # 确认浏览器通过 HTTP 动态拉取了全部独立 JSON 数据文件
        self.assertTrue(
            {"manifest.json", "affinity.json", "items.json", "explore.json", "classes.json", "skills.json", "route.json"} <= fetched_json,
            f"未检测到独立 JSON 加载，实际加载: {fetched_json}",
        )

    def test_interactive_affinity_items_explore(self):
        ctx, page = self._new_ctx_page(1200, 900)
        page_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        # 1) 友好度培养：四大主角、待挖角名册与迪线已满足筛选 + 菜单搜索
        def on_err(pg):
            page_errors.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))

        page = self._goto_safe(ctx, page, f"{self.base_url}#meal", on_err)
        page.wait_for_selector("#affQuery")
        meal_txt = page.inner_text("#view")
        for lord in ("迪托利希", "蕾达", "凯伊", "赛奥朵拉"):
            self.assertIn(lord, meal_txt)
        self.assertIn("待挖角名册", meal_txt)
        page.click('button[data-aff-rf="met"]')
        page.wait_for_timeout(20)
        met_txt = page.inner_text("#view")
        for met_name in ("杰斯塔", "索绯雅", "乌修拉", "盖茨", "佩佩"):
            self.assertIn(met_name, met_txt)
        page.click('button[data-aff-rf="recruited"]')
        page.wait_for_timeout(20)
        rec_txt = page.inner_text("#view")
        self.assertIn("班迪兹", rec_txt)
        self.assertIn("穆", rec_txt)
        self.assertIn("莱桑达", rec_txt)
        page.click('button[data-aff-rf="todo"]')
        page.wait_for_timeout(20)
        todo_txt = page.inner_text("#view")
        self.assertNotIn("希蒙", todo_txt)
        self.assertIn("沙兰", todo_txt)
        self.assertIn("巴卡尼亚", todo_txt)
        page.click('button[data-aff-rf="important"]')
        page.fill("#affQuery", "糖浆炖梨")
        page.wait_for_timeout(20)
        self.assertIn("显示 1 道", page.inner_text("#view"))
        page.fill("#affQuery", "")
        page.wait_for_timeout(50)
        # 切换其他三位主角路线，验证各线独立待挖角名册、12 道菜 perfect 组合与讨厌菜提醒
        page.click('button.fchip[data-aff-lord="蕾达"]')
        page.wait_for_timeout(20)
        leda_txt = page.inner_text("#view")
        self.assertIn("蕾达线 · 每道菜带谁", leda_txt)
        self.assertIn("9/12 道 perfect", leda_txt)
        self.assertIn("蕾达讨厌这道菜", leda_txt)
        self.assertIn("罗蕾塔", leda_txt)
        page.click('button.fchip[data-aff-lord="凯伊"]')
        page.wait_for_timeout(20)
        kai_txt = page.inner_text("#view")
        self.assertIn("凯伊线 · 每道菜带谁", kai_txt)
        self.assertIn("12/12 道 perfect", kai_txt)
        page.click('button.fchip[data-aff-lord="赛奥朵拉"]')
        page.wait_for_timeout(20)
        theo_txt = page.inner_text("#view")
        self.assertIn("赛奥朵拉线 · 每道菜带谁", theo_txt)
        self.assertIn("11/12 道 perfect", theo_txt)
        self.assertIn("赛奥朵拉讨厌这道菜", theo_txt)
        page.click('button.fchip[data-aff-lord="迪托利希"]')
        page.wait_for_timeout(20)
        self.assertIn("迪托利希线 · 每道菜带谁", page.inner_text("#view"))

        # 2) 道具图鉴 5 域场景化架构：极简顶栏（零死筛选控件）+ 道具百科 + 武器评级与兵种特效总表 + 商会与酒馆 + 材料反查 + 城镇商店
        page.click('#domains a[data-domain="items"]')
        page.wait_for_selector("#itemQuery")
        # 2.0) 极简顶栏守卫：默认落入「📖 道具百科」，无「all」全量混合杂烩、无死控件泄漏；移动端 390px 顶栏高度 < 360px（首屏即见内容）
        self.assertEqual(page.locator('button[data-item-tab="catalog"][aria-pressed="true"]').count(), 1)
        self.assertEqual(page.locator('button[data-item-tab="all"]').count(), 0, "已移除低效杂烩「全部」标签")
        self.assertEqual(page.locator('button[data-item-hero]').count(), 0, "道具百科页不应展示无作用的「主角可换」控件")
        self.assertEqual(page.locator('input[data-item-eff]').count(), 0, "道具百科页不应堆叠武器专属「兵种特效」行")
        self.assertEqual(page.locator('button[data-item-cat-all]').count(), 1, "527 件默认分页先展前 60 件以保持流畅")
        # 动态细分类：点击「装备与饰品」后自动展开「面具」细分类
        page.click('button[data-item-db-group="装备与饰品"]')
        page.wait_for_timeout(20)
        page.click('button[data-item-db-sub="面具"]')
        page.wait_for_timeout(20)
        mask_txt = page.inner_text("#view")
        self.assertIn("魅惑面具", mask_txt)
        self.assertIn("命中 3 /", mask_txt)
        page.click('button[data-item-reset-tab]')
        page.wait_for_timeout(20)
        # 手机 390px 顶栏高度与零溢出守卫（重排前高达 984px，重排后应 < 360px！）
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(25)
        mob_metrics = page.evaluate("""() => {
            const lede = document.querySelector('.item-lede') || document.querySelector('.item-search-bar');
            const sub = document.querySelector('.item-subtabs');
            const view = document.querySelector('#view');
            const rLede = lede ? lede.getBoundingClientRect() : { top: 0 };
            const rSub = sub ? sub.getBoundingClientRect() : { bottom: 0 };
            const rView = view ? view.getBoundingClientRect() : { top: 0 };
            return {
                itemsChromeH: Math.round(rSub.bottom - rLede.top),
                totalTopH: Math.round(rSub.bottom - rView.top),
                overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
        }""")
        self.assertLess(mob_metrics["itemsChromeH"], 240, f"手机端道具页全局筛选顶栏过高: {mob_metrics['itemsChromeH']}px")
        self.assertLess(mob_metrics["totalTopH"], 440, f"手机端含批注栏总顶栏过高: {mob_metrics['totalTopH']}px")
        self.assertLessEqual(mob_metrics["overflow"], 1, f"道具百科手机端不应横向溢出: {mob_metrics['overflow']}px")
        page.set_viewport_size({"width": 1280, "height": 900})
        page.wait_for_timeout(20)

        # 2.1) ⚔ 武器评级与特效总表（单表合一 106 把：类型 + 评级 + 5 种游戏内 SVG 兵种特效复选框联动）
        page.click('button[data-item-tab="tiers"]')
        page.wait_for_selector("#weaponsUnifiedSection")
        wt_txt = page.inner_text("#weaponsUnifiedSection")
        self.assertIn("雷电剑", wt_txt)
        self.assertIn("Levin Sword", wt_txt)
        self.assertIn("净化剑", wt_txt)
        self.assertIn("伏力萨", wt_txt)
        self.assertIn("Flyssa", wt_txt)
        self.assertEqual(page.locator('input[data-item-eff]').count(), 5)
        self.assertGreaterEqual(page.locator('.weff-chk svg.weff-svg').count(), 5)
        # 勾选「骑兵」：29 件全部在 #weaponsUnifiedSection 同一张表内（已评级 13 + 未评级 16）
        page.check('input[data-item-eff="cavalry"]')
        page.wait_for_timeout(25)
        cav_sec = page.locator("#weaponsUnifiedSection").inner_text()
        self.assertIn("武器评级与特效总表（命中 29/106 件 · 已评级 13 · 未评级 16）", cav_sec)
        self.assertIn("索雷尔的辉枪", cav_sec)
        self.assertIn("骑士杀手", cav_sec)
        self.assertIn("铁枪", cav_sec)
        self.assertGreaterEqual(page.locator("#weaponsUnifiedSection .ctier-NA").count(), 16)
        page.click('[data-item-eff-clear]')
        page.wait_for_timeout(25)
        # 勾选「重装」：6 件 -> 叠加「仅特效 ×3」缩至 2 件（战锤、柯雷尔的大锤）-> 清空恢复
        page.check('input[data-item-eff="armored"]')
        page.wait_for_timeout(25)
        arm_sec = page.locator("#weaponsUnifiedSection").inner_text()
        self.assertIn("武器评级与特效总表（命中 6/106 件", arm_sec)
        self.assertIn("伏力萨", arm_sec)
        self.assertIn("战锤", arm_sec)
        self.assertIn("斧枪", arm_sec)
        self.assertGreaterEqual(page.locator("#weaponsUnifiedSection .weff-badge svg.weff-svg").count(), 6)
        page.check('input[data-item-eff-super]')
        page.wait_for_timeout(25)
        arm_super_sec = page.locator("#weaponsUnifiedSection").inner_text()
        self.assertIn("命中 2/106 件", arm_super_sec)
        self.assertIn("战锤", arm_super_sec)
        self.assertIn("柯雷尔的大锤", arm_super_sec)
        self.assertNotIn("伏力萨", arm_super_sec)
        page.click('[data-item-eff-clear]')
        page.wait_for_timeout(25)
        self.assertFalse(page.is_checked('input[data-item-eff="armored"]'))
        self.assertFalse(page.is_checked('input[data-item-eff-super]'))
        # 点击「未评级」评级胶囊：只展示 68 件未评级武器，每行均标「未评级」
        page.click('button[data-item-wt="未评级"]')
        page.wait_for_timeout(25)
        na_sec = page.locator("#weaponsUnifiedSection").inner_text()
        self.assertIn("命中 68/106 件 · 已评级 0 · 未评级 68", na_sec)
        page.click('button[data-item-reset-tab]')
        page.wait_for_timeout(20)

        # 2.2) 🔄 商会与酒馆：拼音搜索 mhmj + 主角限定 + 第3部筛选 + 隐藏已换 + 帝都酒馆调制 14 款曝光
        page.click('button[data-item-tab="barter"]')
        page.wait_for_selector("#tavernDrinksSection")
        self.assertIn("帝都酒馆调制全表（14/14 款", page.locator("#tavernDrinksSection").inner_text())
        page.fill("#itemQuery", "mhmj")
        page.wait_for_timeout(20)
        mhmj_txt = page.inner_text("#view")
        self.assertIn("魅惑面具", mhmj_txt)
        self.assertIn("全部主角", mhmj_txt)
        self.assertIn("安娜手帖", mhmj_txt)
        page.click('[data-item-q-clear]')
        page.wait_for_timeout(20)
        page.click('button[data-item-hero="仅限定"]')
        page.wait_for_timeout(20)
        lim_txt = page.inner_text("#view")
        self.assertIn("仅迪 / 蕾", lim_txt)
        self.assertNotIn("魅惑面具", lim_txt, "魅惑面具经核验为全部主角，筛选「仅限定」时不应出现")
        page.click('button[data-item-hero="全部"]')
        page.click('button[data-item-bpart="第3部"]')
        page.wait_for_timeout(20)
        self.assertIn("命中 5/", page.inner_text("#view"))
        page.click('button[data-item-bpart="全部"]')
        page.fill("#itemQuery", "雷电剑")
        page.wait_for_timeout(20)
        self.assertIn("已换", page.inner_text("#view"))
        page.check('input[data-item-hide-done]')
        page.wait_for_timeout(20)
        self.assertIn("没有匹配的以物易物装备", page.inner_text("#view"))
        page.uncheck('input[data-item-hide-done]')
        # 搜酒馆材料「姬金鱼草」自动展开帝都酒馆调制表
        page.fill("#itemQuery", "姬金鱼草")
        page.wait_for_timeout(20)
        self.assertTrue(page.locator("#tavernDrinksSection details").evaluate("el => el.open"))
        self.assertIn("姬金艾德", page.locator("#tavernDrinksSection").inner_text())
        page.click('[data-item-q-clear]')
        page.wait_for_timeout(20)

        # 2.3) 🌿 材料反查
        page.click('button[data-item-tab="materials"]')
        page.fill("#itemQuery", "巴谷")
        page.wait_for_timeout(20)
        mat_txt = page.inner_text("#view")
        self.assertIn("采集 / 钓鱼材料反查", mat_txt)
        self.assertIn("斩马刀", mat_txt)
        self.assertIn("Zanbato", mat_txt)
        page.click('[data-item-q-clear]')
        page.wait_for_timeout(20)

        # 2.4) 🏪 城镇商店：智能默认折叠（仅展开帝都达格席翁）+ 仅含真实 10 个商店类别 + 跨页最低价速查
        page.click('button[data-item-tab="shops"]')
        page.wait_for_selector("#shop-town-0")
        open_shops_default = page.locator("details.char[open]").count()
        self.assertEqual(open_shops_default, 1, f"商店默认应只展开帝都达格席翁 1 城，实测 {open_shops_default} 城")
        page.click('button[data-item-shop-cat="教本"]')
        page.wait_for_timeout(20)
        self.assertIn("魔法教本", page.inner_text("#view"))
        page.click('button[data-item-shop-cat="全部"]')
        # 搜「铁枪」自动展开命中城镇并置顶最低价速查吉玛港 600G
        page.fill("#itemQuery", "铁枪")
        page.wait_for_timeout(20)
        iron_txt = page.inner_text("#view")
        self.assertIn("最低价速查", iron_txt)
        self.assertIn("吉玛港 600G", iron_txt)
        page.click('[data-item-q-clear]')
        page.wait_for_timeout(20)

        # 2.5) 角色感知独立单道具百科页：
        #   - 佳兰（材料/任务品）：先「能拿去换什么 & 任务/重建用途」，后「全部获取方式」，悬停采集点弹缩略图悬浮卡
        page.click('button[data-item-tab="catalog"]')
        page.fill("#itemQuery", "jialan")
        page.wait_for_timeout(20)
        self.assertIn("佳兰", page.inner_text("#view"))
        page.click('a.item-link[href="#items/%E4%BD%B3%E5%85%B0"]')
        page.wait_for_selector(".item-hero")
        jl_page = page.inner_text("#view")
        self.assertIn("返回道具总览", jl_page)
        self.assertIn("能拿去旺达尔商会换什么", jl_page)
        self.assertIn("档案Γ", jl_page)
        self.assertIn("第1部 第10章起", jl_page)
        self.assertIn("全部主角", jl_page)
        self.assertIn("招募 · 穆", jl_page)
        self.assertIn("第 3 部据点 / 神殿重建需求", jl_page)
        self.assertIn("世界地图采集 / 探索点", jl_page)
        self.assertIn("第1部 第5章起", jl_page)
        jl_order_ok = page.evaluate("""() => {
            const b = document.getElementById('sec-item-barter-for');
            const o = document.getElementById('sec-item-obtain');
            return !!(b && o && (b.compareDocumentPosition(o) & Node.DOCUMENT_POSITION_FOLLOWING));
        }""")
        self.assertTrue(jl_order_ok, "材料类道具页（佳兰）应先展示「可换什么」再展示「获取方式」")
        jl_chip = page.locator(".item-map-pill .pl-ref").first
        self.assertGreaterEqual(page.locator(".item-map-pill .pl-ref").count(), 3)
        jl_chip.scroll_into_view_if_needed()
        page.wait_for_timeout(60)
        jl_chip.hover()
        page.wait_for_selector("#placeThumbHoverCard:not([hidden])")
        self.assertTrue(page.locator("#placeThumbHoverCard .plh-map").is_visible())
        self.assertIn("fireemblem.top", page.locator("#placeThumbHoverCard").inner_text())
        page.mouse.move(4, 4)

        #   - 战锤（直装武器，无缴纳用途）：Hero 下首块直接是「📦 全部获取方式」+ 默认展开的「🔨 锻造强化表」，省去空「其他用途」占位卡！
        page.evaluate("() => { location.hash = '#items/' + encodeURIComponent('战锤'); }")
        page.wait_for_selector(".item-eff-hero .weff-badge.tier-effplus")
        hm_page = page.inner_text("#view")
        self.assertIn("对重装特效（威力×3）", hm_page)
        self.assertIn("可购章节", hm_page)
        self.assertIn("可进章节", hm_page)
        self.assertIn("王都格兰·亚拉功", hm_page)
        self.assertIn("涅梅亚大洞窟", hm_page)
        self.assertEqual(page.locator("#sec-item-uses").count(), 0, "无缴纳用途的武器详情页不应渲染空的「其他用途」占位卡")
        self.assertTrue(page.locator("#sec-item-forge details").evaluate("el => el.open"), "武器详情页锻造表应默认展开")
        hm_shop_chip = page.locator('[data-cmt-target="item:obtain:战锤"] .pl-ref').first
        hm_shop_chip.scroll_into_view_if_needed()
        page.wait_for_timeout(60)
        hm_shop_chip.hover()
        page.wait_for_selector("#placeThumbHoverCard:not([hidden])")
        self.assertTrue(page.locator("#placeThumbHoverCard .plh-map").is_visible())
        page.mouse.move(4, 4)

        #   - 魅惑面具：跨源核验纠错提示 + 黑翼之谷全部主角 + 390px 手机零横向溢出
        page.evaluate("() => { location.hash = '#items/' + encodeURIComponent('魅惑面具'); }")
        page.wait_for_selector(".item-cv-note")
        cm_page = page.inner_text("#view")
        self.assertIn("魅惑面具", cm_page)
        self.assertIn("多源交叉核验说明", cm_page)
        self.assertIn("全部主角", cm_page)
        self.assertIn("黑翼之谷", cm_page)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(30)
        ov_item_mob = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        self.assertLessEqual(ov_item_mob, 1, f"单道具详情页在 390px 手机端不应横向溢出: {ov_item_mob}px")
        page.set_viewport_size({"width": 1280, "height": 900})
        page.click('a[data-item-back]')
        page.wait_for_selector("#itemQuery")
        page.wait_for_timeout(20)

        # 2.5) 探索规划：先验证当前章节具体规划（#chapter 文字版 + 地图版），再切回全图素材与商会（#explore）
        page.click('#domains a[data-domain="explore"]')
        page.wait_for_selector("#expMapSvg")
        page.wait_for_selector('#exploreTabs:not([hidden]) a[data-v="chapter"]')
        page.click('#exploreTabs a[data-v="chapter"]')
        page.wait_for_selector("#chMapSvg")
        chp_txt = page.inner_text("#view")
        self.assertIn("白卵传说", chp_txt)
        self.assertIn("费扎恩关", chp_txt)
        self.assertIn("布里基特王的友谊赛", chp_txt)
        self.assertIn("亡妹的饰物", chp_txt)
        self.assertIn("分趟次实操路线规划", chp_txt)
        self.assertEqual(page.locator("#chMapSvg .chp-pin").count(), 21)
        self.assertGreaterEqual(page.locator("#chMapSvg .chp-seg").count(), 16)
        self.assertGreater(page.locator("#chMapSvg .chp-seg.is-tp").count(), 0, "应区分渲染马兹神道之门传送弧线")
        self.assertGreater(page.locator("#chMapSvg .chp-seg.is-car").count(), 0, "应区分渲染驿站合乘马车点线")
        self.assertGreater(page.locator("#chMapSvg .chp-seg.is-walk").count(), 0, "应区分渲染顺路徒步实线")
        self.assertGreaterEqual(page.locator("#sec-chp-itinerary .chp-trip-card").count(), 8)
        self.assertEqual(page.locator("#chpTurnSummaryTable tbody tr").count(), 8, "160T 缩略总表应展示全部 8 个阶段")
        self.assertIn("53T", page.inner_text("#chpTurnSummaryTable"))
        self.assertIn("33T", page.inner_text("#chpTurnSummaryTable"))
        self.assertGreaterEqual(page.locator("#sec-chp-itinerary .chp-step-t").count(), 12, "每步文字应显式展示 T 数徽标")
        self.assertNotIn("Lv31 恶棍", chp_txt, "章节文字版不应残留过期 Lv31 恶棍表述")
        self.assertIn("按选择跳过", chp_txt, "安娜外传应遵循用户选择标注跳过")
        # 验证逐阶段图文一体：每张阶段卡片均包含内嵌 .chp-stage-svg 且图片严格位于文字步骤之前
        interleave_chk = page.evaluate("""() => {
            const cards = [...document.querySelectorAll('#sec-chp-itinerary .chp-trip-card')];
            return cards.map(c => {
                const m = c.querySelector('.chp-stage-svg');
                const t = c.querySelector('.chp-tc-text-body');
                return {
                    id: c.id,
                    hasMap: !!m,
                    hasText: !!t,
                    mapBeforeText: !!(m && t && (m.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)),
                };
            });
        }""")
        self.assertEqual(len(interleave_chk), 8)
        self.assertTrue(all(x["hasMap"] and x["hasText"] and x["mapBeforeText"] for x in interleave_chk), f"每个阶段应严格呈现「图→文」顺序: {interleave_chk}")
        self.assertTrue(page.locator('input[data-chp-done="quest:q_chal_lv6"]').is_checked(), "已完成的名声 6 挑战状应默认勾选")
        self.assertTrue(page.locator('input[data-chp-done="quest:q_olympia_2"]').is_checked(), "8/27 已完成的奥琳琵娅 #2 应默认勾选")
        # 验证全图常驻标签零重叠
        ov_lbls = page.evaluate("""() => {
            const boxes = [...document.querySelectorAll('#chMapSvg .chp-lbl-box')].map(el => ({
                x: Number(el.getAttribute('x')), y: Number(el.getAttribute('y')),
                w: Number(el.getAttribute('width')), h: Number(el.getAttribute('height')),
                txt: el.parentElement.querySelector('text')?.textContent || '',
            }));
            const bad = [];
            for (let i = 0; i < boxes.length; i++) {
                for (let j = i + 1; j < boxes.length; j++) {
                    const a = boxes[i], b = boxes[j];
                    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
                    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
                    if (ox > 0 && oy > 0) bad.push([a.txt, b.txt]);
                }
            }
            return { count: boxes.length, bad };
        }""")
        self.assertGreaterEqual(ov_lbls["count"], 17)
        self.assertEqual(ov_lbls["bad"], [], f"#chapter 地图标签不应发生重叠: {ov_lbls}")
        # 回归：闭合 <details> 内的节点速查表绝不能在滚动到 #sec-chp-calendar 时劫持吸顶表头
        phantom_chk = page.evaluate("""() => {
            document.getElementById('sec-chp-calendar').scrollIntoView();
            if (window.__FE_STICKY__) window.__FE_STICKY__.syncNow();
            const h = document.getElementById('feStickyTheadHost');
            return { hidden: h.hidden, txt: (h.innerText || '').trim() };
        }""")
        self.assertNotIn("行动摘要", phantom_chk["txt"], f"闭合 <details> 表格不应劫持 #sec-chp-calendar 吸顶表头: {phantom_chk}")
        # 按趟次聚焦路线图（第 2 趟：乌尔卡直飞封咒 + 瀑布档案B）并校验图文同步筛选、横幅、零重叠与恢复全图
        page.click('button[data-chp-trip="trip_2c_ne"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chp-itinerary .chp-trip-card").count(), 1, "顶部按趟筛选时文字版阶段卡片应同步过滤")
        self.assertEqual(page.locator(".chp-trip-banner").count(), 1)
        self.assertIn("第 2 趟", page.inner_text(".chp-trip-banner"))
        self.assertEqual(page.locator("#chMapSvg .chp-pin").count(), 5)
        page.click('button[data-chp-trip="all"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chp-itinerary .chp-trip-card").count(), 8)
        self.assertEqual(page.locator("#chMapSvg .chp-pin").count(), 21)
        # 切换「仅看文字版」与「仅看地图版」再切回「地图 + 文字总览」
        page.click('button[data-chp-mode="text"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chapter-map").count(), 0)
        self.assertEqual(page.locator("#sec-chapter-text").count(), 1)
        # 在纯文字版分趟卡片中点「🗺 地图看这趟」应自动切回双显并聚焦对应趟次
        page.locator('#sec-chp-itinerary button[data-chp-trip-jump="trip_3_south"]').first.click()
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chapter-map").count(), 1)
        self.assertIn("第 1 趟", page.inner_text(".chp-trip-banner"))
        page.click('button[data-chp-trip="all"]')
        page.wait_for_timeout(20)
        # 在纯文字版中点「📍 地图定位」应自动切回双显模式并居中对应节点
        page.click('button[data-chp-mode="text"]')
        page.wait_for_timeout(20)
        page.locator('#sec-chapter-text button[data-chp-jump="ch9_fezzan"]').first.click()
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chapter-map").count(), 1)
        self.assertIn("费扎恩关", page.inner_text(".chp-node-detail"))
        page.click('button[data-chp-mode="map"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-chapter-map").count(), 1)
        self.assertEqual(page.locator("#sec-chapter-text").count(), 0)
        page.click('button[data-chp-phase="p2_ne"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#chMapSvg .chp-pin").count(), 8)
        page.click('button[data-chp-phase="all"]')
        page.click('button[data-chp-mode="both"]')
        page.wait_for_timeout(20)
        # 校验 #sec-chp-weekly 8/27 起剩余排期（5 周期，W0~W2 默认已勾）与勾选持久化
        self.assertEqual(page.locator("#sec-chp-weekly .chp-wk-card").count(), 5)
        self.assertTrue(page.locator('input[data-chp-done="week:w0_open"]').is_checked(), "W0~W2 已完成周期应默认勾选")
        page.locator('input[data-chp-done="week:w3_olympia_east"]').check()
        page.wait_for_timeout(20)
        stored_wk = page.evaluate("""() => (JSON.parse(localStorage.getItem("route-state2") || "{}").chapterDone || {})["week:w3_olympia_east"] === true""")
        self.assertTrue(stored_wk, "半价排期周次勾选应持久化到 localStorage")
        page.locator('input[data-chp-done="week:w3_olympia_east"]').uncheck()
        page.wait_for_timeout(20)
        # 勾选完成项应写入 localStorage，并同步更新核心进度计数
        page.locator('input[data-chp-done="quest:q_god_food"]').check()
        page.wait_for_timeout(20)
        stored_chp = page.evaluate("""() => (JSON.parse(localStorage.getItem("route-state2") || "{}").chapterDone || {})["quest:q_god_food"] === true""")
        self.assertTrue(stored_chp, "章节清单勾选应持久化到 localStorage")
        page.locator('input[data-chp-done="quest:q_god_food"]').uncheck()
        page.wait_for_timeout(20)
        # 校验 #chapter 描述内所有地点均带本地缩略图 + fireemblem.top 外链 + 点击非节点地点（如「塔尔伯斯南道」）在本地大地图精准打点居中
        self.assertEqual(page.locator('a[href^="https://fire-emblem-fw.site/map.html"]').count(), 0)
        self.assertGreaterEqual(page.locator('#sec-chapter-text .pl-mini-thumb').count(), 25, "章节描述应为提及的所有地点渲染本地地图微缩略图")
        self.assertGreaterEqual(page.locator('#sec-chapter-text .pl-ext[href^="https://fireemblem.top/maps"]').count(), 25, "章节描述应为提及的所有地点渲染 fireemblem.top 外链")
        self.assertGreaterEqual(page.locator('.chp-step-thumb').count(), 10, "分趟步骤应渲染本地地图缩略图")
        page.locator('#sec-chapter-text .pl-ref[data-pl-name="塔尔伯斯南道"] .pl-loc-btn').first.click()
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('#chMapSvg .pl-focus-beacon').count(), 1, "点击描述内非节点地点「塔尔伯斯南道」应在本站地图打点高亮")
        self.assertIn("塔尔伯斯南道", page.locator('#chMapSvg .pl-focus-beacon').text_content() or "")
        # 切回全图素材与商会（#explore）继续探索地图交互验证
        page.click('#exploreTabs a[data-v="explore"]')
        page.wait_for_selector("#expMapSvg")
        self.assertGreater(page.locator("#expMapSvg .exp-pin").count(), 10)
        exp_txt = page.inner_text("#view")
        self.assertIn("亚特拉山顶", exp_txt)
        self.assertIn("采集材料缺口交叉验证", exp_txt)
        self.assertIn("现可直接兑换", exp_txt)
        self.assertIn("战锤", exp_txt)
        self.assertIn("招募·穆", exp_txt)
        self.assertIn("雷电剑", exp_txt)
        self.assertIn("祝胜宝珠", exp_txt)
        self.assertIn("魅惑面具", exp_txt)
        self.assertIn("黑翼之谷", exp_txt)
        self.assertIn("导出 PNG", exp_txt)
        self.assertIn("范达尔商会", exp_txt)
        self.assertNotIn("旺达尔商会", exp_txt)
        self.assertNotIn("PR#31", exp_txt)
        self.assertGreater(page.locator("table.exp-gap-tbl tbody tr").count(), 5)
        page.click('button[data-exp-mat="佳兰"]')
        page.wait_for_timeout(20)
        exp_q_txt = page.inner_text("#view")
        self.assertIn("巨人之丘", exp_q_txt)
        self.assertIn("奥加斯山道", exp_q_txt)
        # 2026-12-22 穆已招且佳兰 1/1 已够档案Γ；挪亚果 0/1（封魔盾第 2 面）、炼狱草 0/3（档案B）、塞姆芋/哈库桑（黑翼之谷 P0 面具）为 P0 缺口；屠马弓已换阳光花园不在 P0
        page.click('button[data-exp-preset="barter_p0"]')
        page.wait_for_timeout(20)
        bp0_txt = page.inner_text("#view")
        self.assertIn("观日岭", bp0_txt)
        self.assertIn("焚草沙丘", bp0_txt)
        self.assertIn("艾基纳山", bp0_txt)
        self.assertNotIn("阳光花园", bp0_txt)
        page.click('button[data-exp-preset="barter_p01"]')
        page.wait_for_timeout(20)
        bp01_txt = page.inner_text("#view")
        self.assertIn("梅拉库岭", bp01_txt)
        self.assertIn("笑面岩", bp01_txt)
        self.assertIn("阳光花园", bp01_txt)
        self.assertNotIn("达玛先海岬", bp01_txt)
        # 在「全部商会缺口（P0+P1）」模式下点击缺口点位清单里的「本站定位」，不应破坏 onlyBarterLack 筛选
        bp01_count_before = page.locator("#expMapSvg .exp-pin").count()
        self.assertGreater(bp01_count_before, 5)
        page.locator('tr[data-exp-row] button[data-exp-focus]').first.click()
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#expMapSvg .exp-pin").count(), bp01_count_before, "定位缺口点位不应破坏 onlyBarterLack 筛选")
        page.click('button[data-exp-preset="dungeons"]')
        page.wait_for_timeout(20)
        self.assertIn("迦连堡垒残迹", page.inner_text("#view"))
        # 验证 #sec-exp-archives 全部 7 本 P0 魔法档案与「仅看地图档案相关点位」筛选
        self.assertEqual(page.locator("#sec-exp-archives table.exp-arch-tbl tbody tr").count(), 7)
        arch_txt = page.inner_text("#sec-exp-archives")
        self.assertIn("档案Γ（死神Γ）", arch_txt)
        self.assertIn("阿格尼亚之书", arch_txt)
        page.locator('#sec-exp-archives button[data-exp-preset="archives"]').click()
        page.wait_for_timeout(20)
        self.assertIn("地图上没有的岛", page.inner_text("#view"))
        page.locator('button[data-exp-preset="p0_gather"]').first.click()
        page.wait_for_timeout(20)
        # 点击缺口表中的可点击地点按钮（如「戈拉草原带」）-> 自动跳转选中并居中对应商会点位
        place_btn = page.locator('button.exp-place-btn[data-exp-focus="dietrich-mer-戈拉草原带"]').first
        place_btn.click()
        page.wait_for_timeout(20)
        self.assertIn("戈拉草原带（范达尔商会）", page.inner_text(".exp-detail"))
        # 地图滚轮不再拦截缩放（viewBox 不变），仅「＋ 放大 / － 缩小」按钮可缩放
        vb_before = page.locator("#expMapSvg").get_attribute("viewBox")
        wheel_prevented = page.evaluate("""() => {
          const el = document.getElementById("expCanvasWrap");
          const ev = new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          return ev.defaultPrevented;
        }""")
        self.assertFalse(wheel_prevented, "地图滚轮事件不应被 preventDefault 拦截")
        self.assertEqual(page.locator("#expMapSvg").get_attribute("viewBox"), vb_before, "滚轮上下滚动不应改变地图缩放")
        # 真实鼠标滚轮在地图上方上下滚动：必须正常滚动整页（scrollY 增减），且绝不缩放地图 viewBox
        page.evaluate("document.getElementById('expMapSvg').scrollIntoView({ block: 'center', behavior: 'instant' })")
        page.wait_for_timeout(120)
        box = page.locator("#expMapSvg").bounding_box()
        self.assertIsNotNone(box)
        mx = box["x"] + box["width"] / 2
        my = max(80, min(700, box["y"] + box["height"] / 2))
        page.mouse.move(mx, my)
        sy0 = page.evaluate("window.scrollY")
        page.mouse.wheel(0, 320)
        page.wait_for_timeout(200)
        sy_down = page.evaluate("window.scrollY")
        self.assertGreater(sy_down, sy0 + 50, f"在地图上向下滚轮必须正常向下滚动页面（{sy0} -> {sy_down}）")
        page.mouse.wheel(0, -240)
        page.wait_for_timeout(200)
        sy_up = page.evaluate("window.scrollY")
        self.assertLess(sy_up, sy_down - 50, f"在地图上向上滚轮必须正常向上滚动页面（{sy_down} -> {sy_up}）")
        self.assertEqual(page.locator("#expMapSvg").get_attribute("viewBox"), vb_before, "真实滚轮上下滚页不应触发地图缩放")
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(20)
        page.click('button[data-exp-zoom="in"]')
        page.wait_for_timeout(20)
        vb_after_zoom = page.locator("#expMapSvg").get_attribute("viewBox")
        self.assertNotEqual(vb_after_zoom, vb_before, "点击放大按钮应正常缩放地图")
        # 触控板捏合 / Ctrl+滚轮在地图内：必须 preventDefault 阻止整页缩放，并仅缩放地图 viewBox
        ctrl_zoom = page.evaluate("""() => {
          const el = document.getElementById("expCanvasWrap");
          const svg = document.getElementById("expMapSvg");
          const r = svg.getBoundingClientRect();
          const before = svg.getAttribute("viewBox");
          const ev = new WheelEvent("wheel", {
            deltaY: -30, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
            bubbles: true, cancelable: true,
          });
          el.dispatchEvent(ev);
          return { prevented: ev.defaultPrevented, before, after: svg.getAttribute("viewBox") };
        }""")
        self.assertTrue(ctrl_zoom["prevented"], "地图内 Ctrl+滚轮/捏合必须阻止整页缩放")
        self.assertNotEqual(ctrl_zoom["after"], ctrl_zoom["before"], "地图内 Ctrl+滚轮/捏合应仅缩放地图 viewBox")
        # 鼠标悬停地图数字标记（如 #1 / #36）展开悬浮详情卡片，数据与下方表格一致
        hover_res = page.evaluate("""() => {
          const pin = document.querySelector('#expMapSvg g[data-exp-pin]');
          if (!pin) return { ok: false };
          pin.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
          const card = document.getElementById("expPinHoverCard");
          return {
            ok: !!card && !card.hidden,
            pinId: pin.dataset.expPin,
            cardText: card ? card.innerText : "",
          };
        }""")
        self.assertTrue(hover_res["ok"], "悬停地图标记应展开悬浮详情卡片 #expPinHoverCard")
        self.assertIn("#", hover_res["cardText"])
        self.assertIn("交互地图定位", hover_res["cardText"])
        # 移出标记后悬浮卡片自动收起
        page.evaluate("""() => {
          const pin = document.querySelector('#expMapSvg g[data-exp-pin]');
          if (pin) pin.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
        }""")
        page.wait_for_timeout(200)
        self.assertTrue(page.evaluate("() => document.getElementById('expPinHoverCard')?.hidden === true"))
        # 外部地图深链应全部指向 fireemblem.top/maps，且零 fire-emblem-fw.site/map.html 地图链接；同时展示本地地图缩略图与行内地点双链
        self.assertEqual(
            page.locator('a[href^="https://fire-emblem-fw.site/map.html"]').count(),
            0,
            "探索页不得生成 fire-emblem-fw.site 地图链接，应全部切换为 fireemblem.top/maps",
        )
        self.assertGreaterEqual(
            page.locator('a[href^="https://fireemblem.top/maps"]').count(),
            15,
            "探索页顶部入口、缺口素材表、商会表与点位清单应生成 fireemblem.top/maps 定位链接",
        )
        self.assertGreaterEqual(
            page.locator(".pl-card-thumb").count(),
            6,
            "探索页详情卡与点位清单应展示本地裁剪地图缩略图",
        )
        self.assertGreaterEqual(
            page.locator(".pl-mini-thumb").count(),
            6,
            "探索页缺口表与描述地点应附带行内本地地图微缩略图",
        )
        page.click('button[data-exp-preset="p0_gather"]')
        page.wait_for_timeout(20)
        # 探索点位「已采」checkbox 需点确认键才生效，点取消不改动已采计数
        page.locator('table.exp-tbl input[data-exp-visit]').first.click()
        page.wait_for_selector('table.exp-tbl button[data-confirm-ok]')
        self.assertIn("已采 0/", page.inner_text(".exp-ctrl"), "勾选已采但未点确认前不应自动写入")
        page.click('table.exp-tbl button[data-confirm-cancel]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('table.exp-tbl button[data-confirm-ok]').count(), 0)

        # 2.5) 全支线任务规划 (#quests)：跨章机制说明、背包秒交/招募联动、范围切换、搜索、离线勾选持久化、本地地图缩略图与探索图一键跳转
        page.click('#exploreTabs a[data-v="quests"]')
        page.wait_for_selector("#questQuery")
        q_txt = page.inner_text("#view")
        self.assertIn("不需要！第 1 线 52/56 支持跨章保留", q_txt)
        self.assertIn("亡妹的饰品", q_txt)
        self.assertIn("神明吃的东西", q_txt)
        self.assertIn("背包秒交", q_txt)
        self.assertGreaterEqual(page.locator('a[href^="https://fireemblem.top/maps"]').count(), 10)
        self.assertGreaterEqual(page.locator(".q-dest-thumb").count(), 10, "支线表目的地应展示本地地图缩略图")
        self.assertGreaterEqual(page.locator(".pl-mini-thumb").count(), 10, "支线描述中提及的地点应展示本地微缩略图与双链")
        # 切换至 9 张凶战士挑战书 -> 精确 9 条且含秘传·必杀碎
        page.click('button[data-q-scope="challenge"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("tr.q-row").count(), 9)
        self.assertIn("秘传·必杀碎", page.inner_text("#view"))
        # 切换至 1 线+救世全部 -> 精确 72 条（严禁混入 23 个第 2/3 线才出现的任务），再搜索「秘传·必杀碎」锁定 1 条
        page.click('button[data-q-scope="all"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("tr.q-row").count(), 72)
        self.assertEqual(page.locator('tr.q-row:has-text("鱼酱")').count(), 0, "第 2 线旅舍鱼酱不得出现在第 1 线列表")
        self.assertEqual(page.locator('tr.q-row:has-text("虫珍珠")').count(), 0, "第 2 线商会虫珍珠不得出现在第 1 线列表")
        page.fill("#questQuery", "秘传·必杀碎")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("tr.q-row").count(), 1)
        self.assertIn("寻求挑战者！猎剑骑士卡巴伊艾", page.inner_text("#view"))
        # 勾选已完成 -> 持久化到 localStorage["route-state2"].questDone，再取消勾选自动清理
        chk = page.locator("tr.q-row input[data-q-done]").first
        qid = chk.get_attribute("data-q-done")
        chk.click()
        page.wait_for_timeout(20)
        saved_q = page.evaluate("() => JSON.parse(localStorage.getItem('route-state2') || '{}').questDone || {}")
        self.assertEqual(saved_q.get(qid), True)
        page.locator("tr.q-row input[data-q-done]").first.click()
        page.wait_for_timeout(20)
        saved_q2 = page.evaluate("() => JSON.parse(localStorage.getItem('route-state2') || '{}').questDone || {}")
        self.assertNotIn(qid, saved_q2)
        # 重置筛选并测试「🗺 探索图」一键跳转至 #explore 地图
        page.click("button[data-q-clear]")
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("button[data-q-jump-spot]").count(), 0)
        page.locator("button[data-q-jump-spot]").first.click()
        page.wait_for_selector("#expCanvasWrap")
        self.assertEqual(page.evaluate("() => location.hash"), "#explore")
        self.assertEqual(page_errors, [])
        page.close()
        ctx.close()

    def test_interactive_codex_classes_skills_chars(self):
        ctx, page = self._new_ctx_page(1200, 900)
        page_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def on_err(pg):
            page_errors.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))

        # 3) 职业图鉴：统一单表 + 坐骑/亲密度双倍战车奖励 + 左侧按阶段合并列 + 固有特技/精通分列 + 兵系/可用技能/优势属性筛选 + 阶段内排序
        page = self._goto_safe(ctx, page, f"{self.base_url}#classes", on_err)
        page.wait_for_selector("#clsQuery")
        page.fill("#clsQuery", "zzbb")
        page.wait_for_timeout(20)
        self.assertIn("重装步兵", page.inner_text("#view"))
        page.fill("#clsQuery", "")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("section[data-cls-unified]").count(), 1)
        self.assertEqual(page.locator("section[data-cls-unified] table.cls-tbl").count(), 1)
        self.assertGreater(page.locator('button[data-cmt-open^="class:"]').count(), 50)
        cls_txt = page.inner_text("#view")
        self.assertNotIn("minStats", cls_txt)
        self.assertIn("罗西南", cls_txt)
        self.assertIn("战车兵 ×2 双倍坐骑奖励", cls_txt)
        self.assertIn("坐骑×2 +60%", page.inner_text('tr[data-cls-name="战车兵"]'))
        self.assertIn("0+5", page.inner_text('tr[data-cls-name="铁甲骑兵"]'))
        # 切换为「不计坐骑」验证战车兵加成归零，再切回罗西南亲密 5
        page.select_option('select[data-cls-mount]', "")
        page.wait_for_timeout(20)
        self.assertNotIn("坐骑×2", page.inner_text('tr[data-cls-name="战车兵"]'))
        page.select_option('select[data-cls-mount]', "RID_ロシナン")
        page.wait_for_timeout(20)
        self.assertIn("坐骑×2 +60%", page.inner_text('tr[data-cls-name="战车兵"]'))
        cls_mount_opts = page.evaluate("""() => [...document.querySelectorAll('select[data-cls-mount] option')].map(o => ({v: o.value, t: o.textContent.trim()}))""")
        roci_opt = next((o for o in cls_mount_opts if o["v"] == "RID_ロシナン"), None)
        self.assertIsNotNone(roci_opt)
        self.assertNotIn("[第3部/凯伊]", roci_opt["t"], f"罗西南为伊欧专属，不应标第3部限定: {roci_opt}")
        self.assertGreaterEqual(sum(1 for o in cls_mount_opts if "[第3部/凯伊]" in o["t"]), 3, f"野生马应在 #classes 下拉中标 [第3部/凯伊]: {cls_mount_opts}")
        for t in ("基础", "初级", "中级", "上级", "最上级", "神将"):
            self.assertIn(t, cls_txt)
        cls_hdrs = page.evaluate("""() => [...document.querySelectorAll('table.cls-tbl thead th')].map(th => th.textContent.trim())""")
        self.assertIn("阶段", cls_hdrs)
        self.assertIn("固有特技", cls_hdrs)
        self.assertIn("精通", cls_hdrs)
        tier_spans = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('td[data-cls-tier-cell]')].map(td => [td.dataset.clsTierCell, td.rowSpan]))""")
        self.assertEqual(tier_spans, {"基础": 2, "初级": 5, "中级": 12, "上级": 17, "最上级": 16, "神将": 8})
        # 兵系快捷筛选（飞行系）
        page.click('button[data-cls-family="飞行系"]')
        page.wait_for_timeout(20)
        fly_txt = page.inner_text("#view")
        self.assertIn("天翼兵", fly_txt)
        self.assertNotIn("萨满巫师", fly_txt)
        page.click('button[data-cls-clear]')
        page.wait_for_timeout(20)
        page.check('input[data-cls-skill="剑术"]')
        page.check('input[data-cls-skill="马术"]')
        page.wait_for_timeout(20)
        and_txt = page.inner_text("#view")
        self.assertIn("轻骑兵", and_txt)
        self.assertNotIn("萨满巫师", and_txt)
        page.click('button[data-cls-tier="中级"]')
        page.wait_for_timeout(20)
        mid_txt = page.inner_text("#view")
        self.assertIn("轻骑兵", mid_txt)
        self.assertEqual(page.locator('tbody[data-cls-tier-sec="上级"]').count(), 0)
        page.click('button[data-cls-clear]')
        page.wait_for_timeout(20)
        self.assertIn("当前匹配 60 / 60", page.inner_text("#view"))
        # 优势属性 Checkbox 筛选：力 + 防 -> 命中重装步兵，不命中萨满巫师
        page.check('input[data-cls-stat="力"]')
        page.check('input[data-cls-stat="防"]')
        page.wait_for_timeout(20)
        adv_txt = page.inner_text("#view")
        self.assertIn("重装步兵", adv_txt)
        self.assertNotIn("萨满巫师", adv_txt)
        page.click('button[data-cls-clear]')
        page.wait_for_timeout(20)
        # 职业保底每属性一列 + 阶段内独立排序（点击 防 降序/升序，初级与中级各自独立排序不跨阶段混排）+ 数值列宽度守卫
        self.assertIn("转职保底（每属性一列", page.inner_text("#view"))
        max_num_w = page.evaluate("""() => Math.max(...[...document.querySelectorAll('table.cls-tbl td.n')].map(td => Math.round(td.getBoundingClientRect().width)))""")
        self.assertLessEqual(max_num_w, 90, f"职业表格数值列异常撑宽：{max_num_w}px > 90px")
        page.locator('button[data-cls-sort="min:def"]').first.click()
        page.wait_for_timeout(20)
        sorted_desc = page.evaluate("""() => ({
          basic: [...document.querySelectorAll('[data-cls-tier-sec="初级"] tr[data-cls-name]')].map(r => r.dataset.clsName),
          mid: [...document.querySelectorAll('[data-cls-tier-sec="中级"] tr[data-cls-name]')].map(r => r.dataset.clsName),
        })""")
        self.assertEqual(len(sorted_desc["basic"]), 5)
        self.assertEqual(len(sorted_desc["mid"]), 12)
        self.assertEqual(sorted_desc["basic"][0], "士兵")
        self.assertEqual(sorted_desc["basic"][-1], "诅咒师")
        self.assertIn(sorted_desc["mid"][0], ("重装步兵", "轻骑兵", "战车兵", "骑甲鸵兵"))
        page.locator('button[data-cls-sort="min:def"]').first.click()
        page.wait_for_timeout(20)
        sorted_asc_basic = page.evaluate("""() => [...document.querySelectorAll('[data-cls-tier-sec="初级"] tr[data-cls-name]')].map(r => r.dataset.clsName)""")
        self.assertEqual(sorted_asc_basic[0], "诅咒师")
        self.assertEqual(sorted_asc_basic[-1], "士兵")
        page.click('button[data-cls-sort-reset]')
        page.wait_for_timeout(20)

        # 4) 技能图鉴：全中文效果与数值 + Plan Mode 右下角浮窗不跳滚动 + 生效兵种 Checkbox + 黑魔术的探究效果 + 职业技能 Hover 卡片 + 深链互通
        page.click('#domains a[data-domain="skills"]')
        page.wait_for_selector("#skSearch")
        self.assertGreater(page.locator("table.sk-tbl tbody tr.sk-row").count(), 20)
        # 验证技能图鉴也具备全局 Plan Mode 批注工具栏与行内批注入口
        self.assertIn("Plan Mode 批注：已开启", page.inner_text("#view"))
        # 验证「黑魔术的探究」已有明确中文效果，且无占位「（隐藏）」血印
        page.fill("#skSearch", "黑魔术的探究")
        page.wait_for_timeout(20)
        bm_txt = page.inner_text("#view")
        self.assertIn("黑魔术使用次数 ×2", bm_txt)
        page.fill("#skSearch", "（隐藏）")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("table.sk-tbl tbody tr.sk-row").count(), 0, "不应包含占位血印「（隐藏）」")
        page.click('button[data-sk-clear]')
        page.wait_for_timeout(20)
        # 生效兵种 Checkbox：勾选重装 -> 命中重装移动术+1（且效果已汉化为【重装】）、排除体格+与穿铠，并验证列间零重叠 + 点击角色跳转角色详情页
        page.check('input[data-sk-ut="重装"]')
        page.wait_for_timeout(20)
        arm_txt = page.inner_text("#view")
        self.assertIn("重装移动术+1", arm_txt)
        self.assertIn("【重装】移动力+1", arm_txt)
        self.assertNotIn("[Armored]", arm_txt)
        self.assertIn("限 重装", arm_txt)
        self.assertIn("S 级", arm_txt)
        self.assertIn("重装术 D", arm_txt)
        self.assertIn("重装术 C", arm_txt)
        self.assertIn("重装术 B", arm_txt)
        arm_tbl_txt = page.inner_text("table.sk-tbl")
        self.assertNotIn("穿铠", arm_tbl_txt)
        self.assertNotIn("传送", arm_tbl_txt)
        # 测试在技能图鉴滚动后点击行内 💬：弹出右下角浮窗 .cmt-float-composer，且不把页面滚回顶部
        page.evaluate("() => window.scrollTo(0, 500)")
        page.wait_for_timeout(20)
        y_before = page.evaluate("() => window.scrollY")
        page.click('button[data-cmt-open="skill:重装移动术+1"]')
        page.wait_for_selector(".cmt-float-composer #cmtDraftInput")
        y_after = page.evaluate("() => window.scrollY")
        self.assertIn("技能图鉴 · 重装移动术+1", page.inner_text(".cmt-float-composer"))
        self.assertLess(abs(y_after - y_before), 30, f"点击行内 💬 不应跳回页面顶部: {y_before} -> {y_after}")
        page.click("button[data-cmt-cancel]")
        page.wait_for_timeout(20)
        # 校验表格所有单元格无横向文字溢出导致相邻列重叠，且评级列紧凑
        layout_chk = page.evaluate("""() => {
          const tbl = document.querySelector('table.sk-tbl');
          const tierW = tbl.querySelector('td.sk-c-tier').getBoundingClientRect().width;
          const overflows = [];
          for (const td of tbl.querySelectorAll('tbody td')) {
            if (td.scrollWidth > td.clientWidth + 2) {
              overflows.push({ cls: td.className, sw: td.scrollWidth, cw: td.clientWidth });
            }
          }
          return { tierW, overflows };
        }""")
        self.assertLess(layout_chk["tierW"], 95, f"评级列过宽: {layout_chk['tierW']}px")
        self.assertEqual(layout_chk["overflows"], [], f"技能表单元格文字溢出重叠: {layout_chk['overflows']}")
        # 在 #skills 悬停技能行内角色超链接 -> 弹出全局 #charHoverCard（含独有特技「强行突破」与 Reddit C），点击后再跳转详情页
        sk_nu_link = page.locator('a.sk-char-link[data-ent-kind="char"][data-ent-name="努蒂奴"]').first
        sk_nu_link.hover()
        page.wait_for_selector('#charHoverCard:not([hidden]) [data-chh-personal-skill="1"]', timeout=5000)
        chh_sk_txt = page.inner_text("#charHoverCard")
        for kw in ("努蒂奴", "Nydine", "Reddit C", "独有特技", "强行突破"):
            self.assertIn(kw, chh_sk_txt, f"#skills 全局 #charHoverCard 缺少「{kw}」: {chh_sk_txt}")
        # 点击技能行内角色超链接 -> 自动切到独立 #chars/努蒂奴 角色详情页（含 6 档技能表）
        sk_nu_link.click()
        page.wait_for_selector('[data-ent-focused="true"]')
        jump_txt = page.inner_text("#view")
        self.assertIn("🎯 努蒂奴", jump_txt)
        self.assertIn("查看路线", jump_txt)
        self.assertGreater(page.locator("table.ch-sk-tbl").count(), 0)
        # 在角色卡内点击初始职业「飞驼兵」（自动归一化至 飞鸵兵） -> 跳至 #classes/飞鸵兵 深链定位页
        page.click('a.ent-link[data-ent-kind="class"][data-ent-name="飞鸵兵"]')
        page.wait_for_selector('tr[data-cls-name="飞鸵兵"][data-ent-focused="true"]')
        cls_jump_txt = page.inner_text("#view")
        self.assertIn("当前定位职业：飞鸵兵 Ornius Rider", cls_jump_txt)
        # 悬停职业图鉴中的固有特技与精通技能胶囊 -> 弹出 #skillHoverCard 并显示中英双语、评级、效果与简评（且无原生 title 干扰）
        innate_sk = page.locator('tr[data-cls-name="飞鸵兵"] td.cls-innate a.cls-sk-link[data-ent-kind="skill"]').first
        self.assertIsNone(innate_sk.get_attribute("title"), "职业技能胶囊不应有原生 title 干扰 Hover 卡片")
        innate_sk.hover()
        page.wait_for_selector('#skillHoverCard:not([hidden])')
        hover_txt = page.inner_text("#skillHoverCard")
        self.assertIn("乘降术", hover_txt)
        self.assertIn("Mount/Dismount", hover_txt)
        self.assertIn("级", hover_txt)
        self.assertIn("点击跳转技能图鉴详情", hover_txt)
        mast_sk = page.locator('tr[data-cls-name="飞鸵兵"] td.cls-mastery a.cls-sk-link[data-ent-kind="skill"]').first
        mast_sk.hover()
        page.wait_for_selector('#skillHoverCard:not([hidden])')
        mast_hover_txt = page.inner_text("#skillHoverCard")
        self.assertIn("攻势的基本", mast_hover_txt)
        self.assertIn("Offense Basics", mast_hover_txt)
        # 在职业行内点击技能超链接 -> 跳回 #skills/<技能名> 深链定位页
        innate_sk.click()
        page.wait_for_selector('tr.sk-row[data-ent-focused="true"]')
        self.assertIn("当前定位技能：", page.inner_text("#view"))

        page.click('a[data-sk-clear]')
        page.wait_for_timeout(20)
        page.check('input[data-sk-ut="飞行"]')
        page.wait_for_timeout(20)
        arm_fly_txt = page.inner_text("#view")
        self.assertIn("高速飞行术+", arm_fly_txt)
        self.assertIn("【飞行】", arm_fly_txt)
        self.assertIn("限 飞行", arm_fly_txt)
        page.click('button[data-sk-clear]')
        page.wait_for_timeout(20)
        page.click('button[data-sk-rating="S"]')
        page.wait_for_timeout(20)
        s_txt = page.inner_text("#view")
        self.assertIn("体格+", s_txt)
        self.assertIn("全员通用（全 63 人熟练度）", s_txt)
        self.assertIn("角色表限定", s_txt)
        self.assertIn("传送", s_txt)
        page.click('button[data-sk-scope="unique"]')
        page.wait_for_timeout(20)
        u_txt = page.inner_text("#view")
        self.assertIn("秘传·落燕+", u_txt)
        self.assertIn("角色特有（唯一）", u_txt)

        # 4.5) 独立顶栏「角色图鉴」（#chars）：按四主角线分组 + 9 项个人成长率 + 四线招募条件 + 入队自带装备 + 通用熟练度特技开关
        page.click('#domains a[data-domain="chars"]')
        page.wait_for_selector("#charSearch")
        ch_txt = page.inner_text("#view")
        self.assertIn("迪线已招（15）", ch_txt)
        self.assertIn("迪线可招（46）", ch_txt)
        self.assertIn("凯伊线（", ch_txt)
        self.assertIn("赛奥朵拉线（", ch_txt)
        self.assertIn("蕾达线（", ch_txt)
        self.assertIn("全强度（15）", ch_txt)
        self.assertIn("S（4）", ch_txt)
        self.assertTrue(page.locator('button[data-ch-tier="SS"]').is_disabled(), "0 人档位按钮应 disabled")
        self.assertIn("迪托利希", ch_txt)
        self.assertIn("班迪兹", ch_txt)
        self.assertIn("穆", ch_txt)
        self.assertIn("莱桑达", ch_txt)
        self.assertIn("奥琳琵娅", ch_txt)
        self.assertIn("个人成长率（%）", ch_txt)
        self.assertIn("各线招募（凯/迪/赛/蕾）", ch_txt)
        self.assertGreater(page.locator("table.ch-list-tbl").count(), 0)
        self.assertGreaterEqual(page.locator("[data-ch-growth]").count(), 9)
        self.assertGreaterEqual(page.locator("[data-ch-recruit]").count(), 9)
        # 四档优先级（P0/P1/P2/P3）与 Reddit Tier List 梯队校验
        self.assertEqual(page.locator('[data-ch-reddit-legend="1"]').count(), 1, "#chars 顶部应展示 Reddit Tier List 梯队图例")
        self.assertIn("F (1)", page.inner_text('[data-ch-reddit-legend="1"]'), "#chars 顶部 Reddit 图例应包含 F (1) 档")
        for nm, exp_p, exp_rd in (
            ("迪托利希", "P0", "Reddit S+"),
            ("艾丝梅拉尔达", "P0", "Reddit A+"),
            ("法毕欧", "P1", "Reddit B"),
            ("哥莱亚斯", "P1", "Reddit B"),
            ("奇洛伊卡", "P1", "Reddit A"),
            ("诺克裘拉", "P2", "Reddit B+"),
            ("努蒂奴", "P2", "Reddit C"),
            ("杨界", "P2", "Reddit B"),
            ("乌尔坦德", "P3", "Reddit C"),
            ("伊欧", "P3", "Reddit C+"),
            ("穆", "已招", "Reddit A+"),
            ("奥琳琵娅", "已招", "Reddit A+"),
        ):
            row_txt = page.inner_text(f'tr[data-ch-list-row="{nm}"]')
            self.assertIn(exp_p, row_txt, f"#chars 列表 {nm} 应显示 {exp_p}，实得: {row_txt}")
            self.assertIn(exp_rd, row_txt, f"#chars 列表 {nm} 应显示 {exp_rd}，实得: {row_txt}")
        # 在 #chars 列表悬停角色超链接 -> 弹出全局 #charHoverCard（含独有特技 + 综合/憨色/Reddit 多源 Tier List）
        page.locator('a.ch-detail-link[data-ent-name="法毕欧"]').hover()
        page.wait_for_selector('#charHoverCard:not([hidden]) [data-chh-personal-skill="1"]', timeout=5000)
        chh_fb_txt = page.inner_text("#charHoverCard")
        for kw in ("法毕欧", "Fabio", "综合 S", "憨色 T0.5", "Reddit B", "独有特技", "唤暗"):
            self.assertIn(kw, chh_fb_txt, f"#chars 列表悬停法毕欧 #charHoverCard 缺少「{kw}」: {chh_fb_txt}")
        page.keyboard.press("Escape")
        page.wait_for_timeout(20)
        # 搜索「迪」仅命中名字含「迪」的迪托利希与班迪兹（2 人），不因 note 或「迪线」招募说明误命中其他角色
        page.fill("#charSearch", "迪")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("tr[data-ch-list-row]").count(), 2)
        # 拼音首字母 dtlx 精准命中迪托利希
        page.fill("#charSearch", "dtlx")
        page.wait_for_timeout(20)
        self.assertIn("迪托利希", page.inner_text("#view"))
        page.click('[data-ch-clear]')
        page.wait_for_timeout(20)
        # 从列表点击乌尔坦德进入详情页 -> 验证 9 项成长率表、四线招募条件表、Reddit 社区讨论摘要与原帖外链、入队自带装备与 6 档技能表
        page.click('a.ch-detail-link[data-ent-name="乌尔坦德"]')
        page.wait_for_selector("table.ch-sk-tbl")
        ut_det_txt = page.inner_text("#view")
        self.assertIn("🎯 乌尔坦德", ut_det_txt)
        self.assertIn("Reddit C", ut_det_txt)
        self.assertEqual(page.locator('[data-ch-reddit-note="1"]').count(), 1, "角色详情页应展示 Reddit 社区讨论摘要")
        self.assertEqual(page.locator('[data-ch-reddit-link="1"]').count(), 1, "角色详情页应附 r/FE_Fortunes_Weave 原帖外链")
        self.assertIn("个人成长率（%）", ut_det_txt)
        self.assertIn("不同主角线招募条件", ut_det_txt)
        self.assertIn("凯伊篇", ut_det_txt)
        self.assertIn("迪托利希篇", ut_det_txt)
        self.assertIn("赛奥朵拉篇", ut_det_txt)
        self.assertIn("蕾达篇", ut_det_txt)
        self.assertIn("乌尔坦德的委托", ut_det_txt)
        self.assertIn("核心差异化习得", ut_det_txt)
        self.assertIn("入队自带装备", ut_det_txt)
        page.click('a[data-ch-showall]')
        page.wait_for_selector("#charSearch")
        self.assertIn("on", page.locator('button[data-ch-grp="recruited"]').get_attribute("class") or "", "返回列表应保留当前分组")
        # 切换迪线可招并验证露露蒂雅（Ludia）完整马术/飞行术 C+~S+ + 通用标签与一键隐藏开关 + 搜「铁枪」命中入队携带者
        page.click('button[data-ch-grp="dietrich"]')
        page.wait_for_timeout(20)
        page.fill("#charSearch", "铁枪")
        page.wait_for_timeout(20)
        spear_txt = page.inner_text("#view")
        self.assertIn("莱桑达", spear_txt)
        self.assertIn("亚历珊德拉", spear_txt)
        self.assertIn("卡塔妮雅", spear_txt)
        page.fill("#charSearch", "露露蒂雅")
        page.wait_for_timeout(20)
        page.click('a.ch-detail-link[data-ent-name="露露蒂雅"]')
        page.wait_for_selector("table.ch-sk-tbl")
        lud_txt = page.inner_text("#view")
        for sk_nm in ("骑士的感觉", "骑士先阵", "骑兵移动术", "骑士先阵+", "骑兵移动术+", "判读风向", "高速飞行术", "飞行战斗术", "高速飞行术+", "飞行战斗术+"):
            self.assertIn(sk_nm, lud_txt, f"露露蒂雅详情页应显示 {sk_nm}")
        self.assertIn("通用", lud_txt)
        self.assertIn("入队自带装备", lud_txt)
        page.check("input[data-ch-hide-univ]")
        page.wait_for_timeout(20)
        lud_diff_txt = page.inner_text("table.ch-sk-tbl")
        self.assertNotIn("骑士的感觉", lud_diff_txt)
        self.assertNotIn("判读风向", lud_diff_txt)
        self.assertIn("穿行", lud_diff_txt)
        page.uncheck("input[data-ch-hide-univ]")
        page.wait_for_timeout(20)
        page.click('a[data-ch-showall]')
        page.wait_for_selector("#charSearch")
        # 4.6) 角色图鉴招募任务详情 E2E：搜「塞多堡垒」命中杰斯塔，详情页核验杰斯塔 3 步全战、奥琳琵娅 3 步、迪雅各全4线欧露赫露外传、齐利科隐藏支线「亡妹的饰品」
        page.click('button[data-ch-grp="dietrich"]')
        page.wait_for_timeout(20)
        page.fill("#charSearch", "塞多堡垒")
        page.wait_for_timeout(20)
        self.assertIn("杰斯塔", page.inner_text("#view"))
        self.assertIn("3步任务", page.inner_text('tr[data-ch-list-row="杰斯塔"]'))
        page.click('a.ch-detail-link[data-ent-name="杰斯塔"]')
        page.wait_for_selector('[data-ch-recruit-quests="杰斯塔"]')
        jes_txt = page.inner_text('[data-ch-recruit-quests="杰斯塔"]')
        self.assertEqual(page.locator('[data-ch-recruit-quests="杰斯塔"] .ch-q-card').count(), 3)
        for must_have in ("杰斯塔的要求", "杰斯塔的要求2", "杰斯塔的要求3", "达妲平原", "塞多堡垒", "瓦卢哈拉矿山", "低语岩", "需战斗"):
            self.assertIn(must_have, jes_txt)
        jes_links = page.evaluate("""() => [...document.querySelectorAll('[data-ch-recruit-quests="杰斯塔"] a.ch-q-dest-link')].map(a => a.href)""")
        self.assertGreaterEqual(len(jes_links), 4)
        self.assertTrue(all(u.startswith("https://fireemblem.top/maps?") for u in jes_links))

        page = self._goto_safe(ctx, page, f"{self.base_url}#chars/%E5%A5%A5%E7%90%B3%E7%90%B5%E5%A8%85", on_err)
        page.wait_for_selector('[data-ch-recruit-quests="奥琳琵娅"]')
        oly_txt = page.inner_text('[data-ch-recruit-quests="奥琳琵娅"]')
        self.assertEqual(page.locator('[data-ch-recruit-quests="奥琳琵娅"] .ch-q-card').count(), 3)
        for must_have in ("拂晓平原", "拜纳绿洲", "克利提奥斯平原", "碧晶洞穴", "瓦卢哈拉矿山", "免战"):
            self.assertIn(must_have, oly_txt)

        page = self._goto_safe(ctx, page, f"{self.base_url}#chars/%E9%BD%90%E5%88%A9%E7%A7%91", on_err)
        page.wait_for_selector('[data-ch-recruit-quests="齐利科"]')
        crk_txt = page.inner_text('[data-ch-recruit-quests="齐利科"]')
        for must_have in ("亡妹的饰品", "亚库席翁溪谷", "需战斗", "阿格里斯关"):
            self.assertIn(must_have, crk_txt)

        page = self._goto_safe(ctx, page, f"{self.base_url}#chars/%E8%BF%AA%E9%9B%85%E5%90%84", on_err)
        page.wait_for_selector('[data-ch-recruit-quests="迪雅各"]')
        die_txt = page.inner_text('[data-ch-recruit-detail="迪雅各"]')
        self.assertIn("欧露赫露外传", die_txt)
        self.assertIn("加尔戈要塞", die_txt)
        self.assertNotIn("无额外条件", die_txt)

        page = self._goto_safe(ctx, page, f"{self.base_url}#chars", on_err)
        page.wait_for_selector("#charSearch")
        page.click('[data-ch-clear]')
        page.wait_for_timeout(20)
        # 切换赛奥朵拉线筛选
        page.click('button[data-ch-grp="theodora"]')
        page.wait_for_timeout(20)
        self.assertIn("赛奥朵拉", page.inner_text("#view"))
        page.click('button[data-ch-grp="all"]')
        page.wait_for_timeout(20)
        for nm, exp_p, exp_rd in (
            ("齐利科", "P1", "Reddit A"),
            ("内森", "P1", "Reddit B"),
            ("佩佩", "P3", "Reddit F"),
        ):
            row_txt = page.inner_text(f'tr[data-ch-list-row="{nm}"]')
            self.assertIn(exp_p, row_txt, f"#chars 全部列表 {nm} 应显示 {exp_p}，实得: {row_txt}")
            self.assertIn(exp_rd, row_txt, f"#chars 全部列表 {nm} 应显示 {exp_rd}，实得: {row_txt}")
        page.click('button[data-ch-tier="SS"]')
        page.wait_for_timeout(20)
        ss_txt = page.inner_text("#view")
        for top3 in ("救世主", "蕾达", "赛奥朵拉"):
            self.assertIn(top3, ss_txt)
        self.assertIn("展示 3 位角色", ss_txt)
        self.assertEqual(page_errors, [])
        page.close()
        ctx.close()

    def test_interactive_route_plan_opts_mine(self):
        ctx, page = self._new_ctx_page(1200, 900)
        page_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def on_err(pg):
            page_errors.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))

        # 5) 路线规划：验证顶部 #who 分列 P0/P1/P2 且当前主角首位，#next「升级前先看」置顶、分表严格互斥、先转职与先考试同色、完成操作需显式确认
        page = self._goto_safe(ctx, page, f"{self.base_url}#next", on_err)
        page.wait_for_selector('tr[data-next-row]')
        who_tiers = page.evaluate("""() => [...document.querySelectorAll('#who [data-who-tier]')].map(e => e.dataset.whoTier)""")
        self.assertEqual(who_tiers, ["P0", "P1", "P2", "P3"])
        # 验证「升级前先看」(#sec-next-alerts) 位于全员下一步总览 (#sec-next-overview) 之前（最上面）
        alerts_before_overview = page.evaluate("""() => {
            const a = document.getElementById('sec-next-alerts');
            const b = document.getElementById('sec-next-overview');
            if (!a || !b) return false;
            return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        }""")
        self.assertTrue(alerts_before_overview, "「升级前先看」应位于 #next 最上方（总览表之前）")
        alerts_txt = page.inner_text("#sec-next-alerts")
        self.assertNotIn("Wing Soldier", alerts_txt, "升级前先看职业引用处不应显示英文")
        self.assertNotIn("Gladiator", alerts_txt, "升级前先看职业引用处不应显示英文")

        next_rows = page.evaluate(
            """() => [...document.querySelectorAll('table[data-next-table="all"] tbody tr[data-next-row]')].map(tr => ({
                name: tr.dataset.nextRow,
                group: tr.dataset.nextGroup,
                hasOptionalSwitch: tr.dataset.hasOptionalSwitch === "1",
                tier: tr.dataset.tier,
                strength: tr.dataset.strength,
                levelsToAction: tr.dataset.levelsToAction === "" ? null : Number(tr.dataset.levelsToAction),
                curLv: tr.dataset.curLv === "" ? null : Number(tr.dataset.curLv),
            }))"""
        )
        next_names = [r["name"] for r in next_rows]
        self.assertEqual(
            next_names,
            ["诺克裘拉", "哥莱亚斯", "法毕欧", "米迦艾拉", "迪托利希", "努蒂奴", "奇洛伊卡", "乌尔坦德", "伊欧", "艾丝梅拉尔达", "杨界"],
            f"#next 应按距下次必须行动等级升序 → 当前等级升序排列，实际: {next_rows}",
        )
        fb_row = next(r for r in next_rows if r["name"] == "法毕欧")
        self.assertEqual(fb_row["levelsToAction"], 1, "shot_1230 P1 法毕欧 Lv26 升 1 级后于 Lv27 换平民")
        self.assertEqual(fb_row["group"], "direct")
        self.assertEqual(fb_row["tier"], "P1")
        noc_row = next(r for r in next_rows if r["name"] == "诺克裘拉")
        self.assertEqual(noc_row["levelsToAction"], 1, "shot_1230 诺克裘拉 Lv22 牧师，升 1 级后于 Lv23 换斗拳手")
        self.assertEqual(noc_row["tier"], "P2")
        nut_row = next(r for r in next_rows if r["name"] == "努蒂奴")
        self.assertEqual(nut_row["levelsToAction"], 2, "shot_1230 P2 努蒂奴已实机转 Lv21 轻骑兵，升 2 级后于 Lv23 跳过")
        self.assertEqual(nut_row["tier"], "P2")
        chilo_row = next(r for r in next_rows if r["name"] == "奇洛伊卡")
        self.assertEqual(chilo_row["levelsToAction"], 2, "shot_1230 P1 奇洛伊卡已切 Lv22 斗士，升 2 级后于 Lv24 跳过")
        self.assertEqual(chilo_row["tier"], "P1")
        yokai_row = next(r for r in next_rows if r["name"] == "杨界")
        self.assertEqual(yokai_row["levelsToAction"], 2, "shot_1230 P2 杨界已切 Lv27 牧师，升 2 级后于 Lv29 换重装步兵")
        self.assertEqual(yokai_row["tier"], "P2")
        self.assertFalse(yokai_row["hasOptionalSwitch"], "杨界 Lv27 牧师无需可选换职")
        io_row = next(r for r in next_rows if r["name"] == "伊欧")
        self.assertEqual(io_row["levelsToAction"], 2, "shot_1230 P3 伊欧 Lv25 升 2 级后于 Lv27 0 训考恶棍补 2 速")
        self.assertEqual(io_row["tier"], "P3")
        # 验证单调性：距下次行动升序，相同时当前等级升序
        for a, b in zip(next_rows, next_rows[1:]):
            da = a["levelsToAction"] if a["levelsToAction"] is not None else 10**9
            db = b["levelsToAction"] if b["levelsToAction"] is not None else 10**9
            self.assertLessEqual(da, db, f"距下次行动未升序: {a} vs {b}")
            if da == db:
                self.assertLessEqual(a["curLv"], b["curLv"], f"同行动距离下当前等级未升序: {a} vs {b}")
        self.assertEqual(next(r["tier"] for r in next_rows if r["name"] == "乌尔坦德"), "P3")
        self.assertEqual(next(r["tier"] for r in next_rows if r["name"] == "哥莱亚斯"), "P1")
        # 验证下方角色卡片顺序与总览表一致
        card_names = page.evaluate("""() => [...document.querySelectorAll('#view .grid article.card h3')].map(h => h.textContent.trim().replace(/^★\\s*/, "").split(/\\s+/)[0])""")
        self.assertEqual(card_names, next_names, "下方角色卡片顺序应与总览表一致")
        # 全局角色 Hyperlink Hovercard E2E（未访问 #chars 前在 #next 悬停即可按需拉取图鉴，展示独有特技 + 综合/憨色/Reddit 多源 Tier List + 视口防裁切）
        ch_link_next = page.locator('#sec-next-overview tr[data-next-row="奇洛伊卡"] a[data-ent-kind="char"]').first
        self.assertIsNone(ch_link_next.get_attribute("title"), "角色超链接不应带原生 title 干扰全局 #charHoverCard")
        ch_link_next.hover()
        page.wait_for_selector('#charHoverCard:not([hidden]) [data-chh-personal-skill="1"]', timeout=5000)
        chh_next_txt = page.inner_text("#charHoverCard")
        for kw in ("奇洛伊卡", "Kiroc", "迪线 P1", "综合 A", "憨色 T1.5", "Reddit A", "独有特技", "暴虐", "315%", "点击跳转角色图鉴详情"):
            self.assertIn(kw, chh_next_txt, f"#next 全局 #charHoverCard 缺少「{kw}」: {chh_next_txt}")
        chh_box = page.evaluate("""() => {
            const r = document.getElementById('charHoverCard').getBoundingClientRect();
            return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: window.innerWidth, vh: window.innerHeight };
        }""")
        self.assertGreaterEqual(chh_box["l"], 0, f"#charHoverCard 左越界: {chh_box}")
        self.assertLessEqual(chh_box["r"], chh_box["vw"] + 1, f"#charHoverCard 右越界: {chh_box}")
        self.assertGreaterEqual(chh_box["t"], 0, f"#charHoverCard 上越界: {chh_box}")
        self.assertLessEqual(chh_box["b"], chh_box["vh"] + 1, f"#charHoverCard 下越界: {chh_box}")
        page.keyboard.press("Escape")
        page.wait_for_timeout(30)
        self.assertTrue(page.evaluate("() => document.getElementById('charHoverCard').hidden"), "按 Escape 应立刻关闭 #charHoverCard")
        # 验证 #next 总览表与角色卡片对非本命转职同构展示 canonical examBenefit（与 #plan / #opts 一致）
        next_io_exb = page.locator('#sec-next-overview tr[data-next-row="伊欧"] [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="恶棍"]').first
        self.assertEqual(next_io_exb.count(), 1, "#next 总览表伊欧行应展示非本命恶棍同构 examBenefit")
        next_io_exb_txt = next_io_exb.inner_text()
        for kw in ("非本命·收益", "速+2", "+10 分"):
            self.assertIn(kw, next_io_exb_txt, f"#next 伊欧恶棍 examBenefit 缺少「{kw}」: {next_io_exb_txt}")
        next_mi_exb = page.locator('#sec-next-overview tr[data-next-row="米迦艾拉"] [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="弓箭手"]').first
        self.assertEqual(next_mi_exb.count(), 1, "#next 总览表米迦艾拉行应展示非本命弓箭手同构 examBenefit")
        self.assertIn("速+1、技+2", next_mi_exb.inner_text())
        self.assertIn("+15 分", next_mi_exb.inner_text())
        next_gol_exb = page.locator('#sec-next-overview tr[data-next-row="哥莱亚斯"] [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="士兵"]').first
        self.assertEqual(next_gol_exb.count(), 1, "#next 总览表哥莱亚斯行应展示非本命士兵同构 examBenefit")
        self.assertIn("技+1、防+1、幸+1", next_gol_exb.inner_text())
        self.assertIn("+11 分", next_gol_exb.inner_text())
        self.assertGreaterEqual(page.locator('#sec-next-overview [data-exam-benefit="1"][data-exam-role="native"]').count(), 2, "#next 总览表本命考试应标注 ⭐ 本命")
        self.assertGreaterEqual(page.locator('#view .grid article.card [data-exam-benefit="1"][data-exam-role="non-native"]').count(), 1, "#next 角色卡片内应同构展示非本命考试收益")
        # 验证「立刻要做」列在升级步骤均展示升级数值（仅法毕欧 Lv25 当级跳过，其余 10 人含诺克裘拉当级为升级均应展示）
        next_gains = page.evaluate("""() => {
            const out = {};
            document.querySelectorAll('#sec-next-overview tr[data-next-row]').forEach(tr => {
                const g = tr.querySelector('[data-next-gains]');
                if (g) out[tr.dataset.nextRow] = g.textContent.trim();
            });
            return out;
        }""")
        self.assertIn("米迦艾拉", next_gains, "米迦艾拉应在「立刻要做」展示升级数值")
        self.assertIn("诺克裘拉", next_gains, "诺克裘拉已实机转 Lv22 牧师，当级直升应展示升级数值")
        self.assertIn("奇洛伊卡", next_gains, "奇洛伊卡 Lv21 当级升级应展示升级数值")
        self.assertIn("哥莱亚斯", next_gains)
        self.assertIn("伊欧", next_gains)
        self.assertIn("法毕欧", next_gains, "shot_1230 法毕欧已过 Lv25 跳过，当级 Lv26→27 升级应展示升级数值")
        self.assertEqual(len(next_gains), 11, f"shot_1230 全部 11 位当级均为升级，应均展示升级数值，实际: {next_gains}")
        # 验证 #next 总览表与卡片高亮 <20% 低转职乱数
        self.assertGreaterEqual(page.locator('#view .grid li.is-low-roll').count(), 2, "#next 下方步骤卡片应高亮 <20% 低转职乱数步骤")
        # 回归守卫 1：验证路线规划职业阶级色标图例、升级与考试职业均着区分色，且每个阶级徽章及可选徽章满足 WCAG AA >= 4.5:1 对比度
        tier_audit = page.evaluate("""() => {
            const parseRgb = s => {
                const m = (s || "").match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
                return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255];
            };
            const relLum = ([r, g, b]) => [r, g, b].map(v => {
                const x = v / 255;
                return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
            }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
            const contrast = (c1, c2) => {
                const l1 = relLum(parseRgb(c1)), l2 = relLum(parseRgb(c2));
                return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            };
            const legend = document.querySelector(".cls-tier-legend")?.textContent || "";
            const byTier = {};
            for (const el of document.querySelectorAll("a.ent-class.cls-tier-badge[data-cls-tier]")) {
                const t = el.dataset.clsTier;
                if (!byTier[t]) {
                    const cs = getComputedStyle(el);
                    byTier[t] = {
                        color: cs.color,
                        bg: cs.backgroundColor,
                        contrast: Math.round(contrast(cs.color, cs.backgroundColor) * 100) / 100,
                        sample: el.textContent.trim(),
                    };
                }
            }
            const soonEl = document.querySelector("#sec-next-overview .sev.soon");
            const soonContrast = soonEl ? Math.round(contrast(getComputedStyle(soonEl).color, getComputedStyle(soonEl).backgroundColor) * 100) / 100 : null;
            const optEl = document.querySelector("#sec-next-overview .sev.opt");
            const optContrast = optEl ? Math.round(contrast(getComputedStyle(optEl).color, getComputedStyle(optEl).backgroundColor) * 100) / 100 : null;
            return { legend, byTier, soonContrast, optContrast };
        }""")
        self.assertIn("职业阶级色标", tier_audit["legend"])
        for req_tier in ("基础", "初级", "中级"):
            self.assertIn(req_tier, tier_audit["byTier"], f"#next 应展示「{req_tier}」阶级职业色标")
            self.assertGreaterEqual(
                tier_audit["byTier"][req_tier]["contrast"],
                4.5,
                f"职业阶级「{req_tier}」色标对比度不足 4.5:1: {tier_audit['byTier'][req_tier]}",
            )
        self.assertNotEqual(tier_audit["byTier"]["初级"]["color"], tier_audit["byTier"]["中级"]["color"])
        self.assertNotEqual(tier_audit["byTier"]["初级"]["bg"], tier_audit["byTier"]["中级"]["bg"])
        self.assertNotEqual(tier_audit["byTier"]["基础"]["bg"], tier_audit["byTier"]["中级"]["bg"])
        self.assertGreaterEqual(tier_audit["soonContrast"], 4.5, f".sev.soon 对比度不足 4.5:1: {tier_audit['soonContrast']}")
        if tier_audit["optContrast"] is not None:
            self.assertGreaterEqual(tier_audit["optContrast"], 4.5, f".sev.opt 对比度不足 4.5:1: {tier_audit['optContrast']}")

        # 回归守卫 2：验证 #sec-next-overview 统一单表在 1200px / 1024px 桌面宽下零横向溢出、单元格零裁切、表头吸顶
        def _check_next_tables_fit(tag: str):
            fit = page.evaluate("""() => [...document.querySelectorAll('#sec-next-overview .next-table-wrap')].map((sc, i) => {
                const tbl = sc.querySelector('table.next-tbl');
                const th0 = tbl.querySelector('thead th');
                const thStyle = th0 ? getComputedStyle(th0) : null;
                const cellOverflows = [...tbl.querySelectorAll('td, th')]
                  .filter(td => td.scrollWidth > td.clientWidth + 2)
                  .map(td => ({ txt: td.textContent.trim().slice(0, 20), sw: td.scrollWidth, cw: td.clientWidth }));
                return {
                  idx: i,
                  key: tbl.dataset.nextTable,
                  scClientW: sc.clientWidth,
                  scScrollW: sc.scrollWidth,
                  overflowPx: sc.scrollWidth - sc.clientWidth,
                  cols: [...tbl.querySelectorAll('thead th')].map(th => Math.round(th.getBoundingClientRect().width)),
                  thPos: thStyle ? thStyle.position : "",
                  thTop: thStyle ? thStyle.top : "",
                  cellOverflows,
                };
            })""")
            self.assertEqual(len(fit), 1, f"[{tag}] 应存在 1 张统一单表")
            tb = fit[0]
            self.assertEqual(tb["key"], "all")
            self.assertEqual(tb["thPos"], "sticky", f"[{tag}] #next 总览表表头应吸顶")
            self.assertEqual(tb["thTop"], "0px", f"[{tag}] #next 总览表表头 top 应为 0px")
            self.assertLessEqual(tb["overflowPx"], 1, f"[{tag}] #{tb['key']} 表格横向溢出 {tb['overflowPx']}px: {tb}")
            self.assertEqual(tb["cellOverflows"], [], f"[{tag}] #{tb['key']} 单元格溢出: {tb['cellOverflows']}")
            return tb["cols"]

        cols_before_confirm = _check_next_tables_fit("1200px")
        page.set_viewport_size({"width": 1024, "height": 900})
        page.wait_for_timeout(80)
        _check_next_tables_fit("1024px")
        page.set_viewport_size({"width": 1200, "height": 900})
        page.wait_for_timeout(80)

        # 验证 #next 总览表的完成按钮需先显式确认，展开确认条时同样零溢出且列宽零重排，取消时不改动数据
        page.locator('#sec-next-overview button[data-stage-done]').first.click()
        page.wait_for_selector('#sec-next-overview button[data-confirm-ok]')
        cols_during_confirm = _check_next_tables_fit("1200px-confirm")
        self.assertEqual(cols_before_confirm, cols_during_confirm, "展开确认条不应引起总览表列宽重排")
        self.assertEqual(page.locator('#sec-next-overview tr[data-next-row]').count(), 11, "未点确认前不应自动完成")
        page.click('#sec-next-overview button[data-confirm-cancel]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('#sec-next-overview button[data-confirm-ok]').count(), 0)

        next_txt = page.inner_text("#view")
        self.assertIn("全员下一步总览（11 人）", next_txt)
        self.assertIn("距下次行动", next_txt)
        self.assertIn("1 级后", next_txt)
        self.assertIn("后续节点（换职 / 考试 / 跳过）", next_txt)
        self.assertNotIn("下一次跳过", next_txt)
        dt_tr_txt = " ".join(page.inner_text('#sec-next-overview tr[data-next-row="迪托利希"]').split())
        self.assertIn("直升 Lv32→33", dt_tr_txt)
        self.assertIn("换职 Lv33", dt_tr_txt)
        michaela_tr_txt = " ".join(page.inner_text('#sec-next-overview tr[data-next-row="米迦艾拉"]').split())
        self.assertIn("换职 Lv28 士兵 → 斗士", michaela_tr_txt, "米迦艾拉 Lv28 士兵→斗士 应在后续节点标注换职")
        self.assertIn("+速", michaela_tr_txt)
        noc_tr_txt = " ".join(page.inner_text('#sec-next-overview tr[data-next-row="诺克裘拉"]').split())
        self.assertIn("Lv22 牧师", noc_tr_txt, f"shot_1230 诺克裘拉为 Lv22 牧师: {noc_tr_txt}")
        self.assertIn("直升 Lv22→23", noc_tr_txt, f"shot_1230 诺克裘拉立刻要做应为直升 Lv22→23: {noc_tr_txt}")
        self.assertIn("重防魔武前排", noc_tr_txt, f"shot_1230 诺克裘拉应展示新定位「重防魔武前排」: {noc_tr_txt}")
        fb_tr_txt = " ".join(page.inner_text('#sec-next-overview tr[data-next-row="法毕欧"]').split())
        self.assertIn("Lv26 诅咒师", fb_tr_txt, f"shot_1230 法毕欧已过 Lv25 跳过并升至 Lv26 诅咒师: {fb_tr_txt}")
        self.assertIn("直升 Lv26→27", fb_tr_txt, f"shot_1230 法毕欧立刻要做应为直升 Lv26→27: {fb_tr_txt}")
        self.assertNotIn("换职升", page.inner_text("#view"), "#next 严禁再用同一个按钮合并确认换职与升级两个动作")
        # 法毕欧 Lv26 诅咒师直接「直升 Lv26→27」；升完到达 Lv27 诅咒师后，下步为「必须换职 诅咒师 → 平民」，
        # 此时同时提供独立的「⇄ 仅换职」与「✓ 升完此级」按钮；
        # 点击「⇄ 仅换职」并确认后，仅更新当前职业为平民而等级保持 Lv27（不推进升级），且同步写入 client_local RngEvent
        fb_row_loc = page.locator('#sec-next-overview tr[data-next-row="法毕欧"]')
        self.assertEqual(fb_row_loc.locator("button[data-stage-switch]").count(), 0, "法毕欧 Lv26 无需换职，不应显示仅换职按钮")
        self.assertEqual(fb_row_loc.locator("button[data-stage-done]").count(), 1, "法毕欧 Lv26 应提供已升级按钮")
        fb_row_loc.locator("button[data-stage-done]").click()
        page.wait_for_selector('#sec-next-overview tr[data-next-row="法毕欧"] button[data-confirm-ok]')
        fb_row_loc.locator("button[data-confirm-ok]").click()
        page.wait_for_timeout(20)
        self.assertIn("Lv27 诅咒师", " ".join(page.inner_text('#sec-next-overview tr[data-next-row="法毕欧"]').split()))
        self.assertEqual(fb_row_loc.locator("button[data-stage-switch]").count(), 1, "需换职角色（法毕欧 Lv27 诅咒师→平民）应提供独立的仅换职按钮")
        self.assertEqual(fb_row_loc.locator("button[data-stage-done]").count(), 1, "需换职角色应同时提供独立的已升级按钮")
        fb_row_loc.locator("button[data-stage-switch]").click()
        page.wait_for_selector('#sec-next-overview tr[data-next-row="法毕欧"] button[data-confirm-ok]')
        fb_row_loc.locator("button[data-confirm-ok]").click()
        page.wait_for_timeout(20)
        fb_after_sw = " ".join(page.inner_text('#sec-next-overview tr[data-next-row="法毕欧"]').split())
        self.assertIn("Lv27 平民", fb_after_sw, f"单独确认换职后当前职业应变为平民且等级保持 Lv27: {fb_after_sw}")
        self.assertIn("直升 Lv27→28", fb_after_sw, f"单独确认换职后立刻要做应保持直升 Lv27→28: {fb_after_sw}")
        # 验证「升级 + 仅换职」已同步写入标准 RngEvent（source=client_local），并在 #past 回顾中：
        # 1) 完全隐藏裸乱数/乱数推进列；2) 明确区分三类来源（🔮 过往乱数推算 / 📸 上传快照 / 💻 本地更新）；3) 可展开查看「其他取舍」
        page.click('#routeTabs a[data-v="past"]')
        page.click('#who button[data-who="fabio"]')
        page.wait_for_selector('[data-event-log-section="fabio"]')
        self.assertGreater(page.locator('[data-event-log-section="fabio"] tr[data-event-origin="rng_inferred"]').count(), 0, "#past 应标注过往乱数推算事件")
        self.assertGreater(page.locator('[data-event-log-section="fabio"] tr[data-event-origin="snapshot_upload"]').count(), 0, "#past 应标注上传快照事件")
        self.assertEqual(page.locator('[data-event-log-section="fabio"] tr[data-event-origin="client_local"]').count(), 2, "#past 应展示刚刚确认的 2 条本地更新事件（Lv26 升级 + Lv27 仅换职）")
        past_fb_txt = page.inner_text("#view")
        self.assertNotIn("乱数推进", past_fb_txt, "#past 不应再展示乱数推进列")
        self.assertNotIn("命中种子", past_fb_txt, "#past 不应再展示命中种子裸数值")
        self.assertNotRegex(past_fb_txt, r"\b\d{8,10}\b", f"#past 不应泄露 8~10 位裸乱数种子: {past_fb_txt[:300]}")
        for origin_lbl in ("🔮 过往乱数推算", "📸 上传快照", "💻 本地更新"):
            self.assertIn(origin_lbl, past_fb_txt, f"#past 必须明确展示记录来源「{origin_lbl}」")
        self.assertGreater(page.locator("#view details.past-alt-fold").count(), 0, "#past 必须保留可展开的「其他取舍」")
        page.locator("#view details.past-alt-fold > summary").first.click()
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("#view details.past-alt-fold[open] ul.past-alt-list li").count(), 0, "展开「其他取舍」后应显示同级其他职业取舍明细")
        # 同时检查迪托利希 #past 已补全至 Lv31→32 且零裸乱数
        page.click('#who button[data-who="dietrich"]')
        page.wait_for_selector('#dietrich')
        past_di_txt = page.inner_text("#view")
        self.assertIn("Lv31→32", past_di_txt, "迪托利希 #past 逐级记录应补全至 shot_1230 Lv31→32")
        self.assertIn("🔮 过往乱数推算", past_di_txt)
        self.assertIn("📸 上传快照", past_di_txt)
        self.assertNotRegex(past_di_txt, r"\b\d{8,10}\b", "迪托利希 #past 不应泄露裸乱数种子")
        page.click('#who button[data-who=""]')
        page.click('#routeTabs a[data-v="next"]')
        page.wait_for_selector('#sec-next-overview tr[data-next-row="法毕欧"]')
        # 通过安全盘逐条撤销恢复法毕欧原始快照态（同步撤销对应 client_local 事件），确保后续断言无污染
        page.click("#offlineBtn")
        page.wait_for_selector('[data-client-event-pill]')
        self.assertIn("本地事件 2", " ".join(page.inner_text('[data-client-event-pill]').split()))
        page.wait_for_selector('[data-sync-revert-ask="info:fabio"]')
        page.click('[data-sync-revert-ask="info:fabio"]')
        page.click("[data-sync-revert-ok]")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('[data-client-event-pill]').count(), 0, "撤销 info:fabio 后对应 client_local 升级与换职事件应同步清理")
        page.click("[data-offline-close]")
        page.wait_for_timeout(20)
        self.assertIn("Lv26 诅咒师", " ".join(page.inner_text('#sec-next-overview tr[data-next-row="法毕欧"]').split()))
        self.assertNotIn("剑客 Myrmidon", page.inner_text("#sec-next-overview"), "总览表引用处应只显示中文以节省空间")
        rm_meta = self.route_data["rulesMeta"]
        inv_map = rm_meta["examPassInventory"]
        char_by_name = {c["name"]: c for c in self.route_data["chars"]}
        mi_char = char_by_name["米迦艾拉"]
        yk_char = char_by_name["杨界"]
        self.assertIn(f"现有 初{inv_map['初级']}/中{inv_map['中级']}/上{inv_map['上级']}", next_txt)
        self.assertIn(f"Lv{mi_char['level']} {mi_char['curClass']}", next_txt)
        self.assertIn("若升级", next_txt)

        page.wait_for_selector('#who button[data-who="esmeralda"]')
        page.click('#routeTabs a[data-v="plan"]')
        page.wait_for_timeout(30)
        # 默认直接进入独立 Section「📋 逐级路线和所有选择（可以改）」，顶部固定 Section 栏可一键切换无需滚屏
        self.assertEqual(
            page.get_attribute('.plan-sec-bar button[data-plan-sec="steps"]', "aria-pressed"),
            "true",
            "#plan 默认应停在独立的「逐级路线和所有选择（可以改）」Section",
        )
        # 点击切到「🗺 路线一览 & 考试券」Section，验证总览表与考试券统计
        page.click('.plan-sec-bar button[data-plan-sec="overview"]')
        page.wait_for_timeout(30)
        plan_txt = page.inner_text("#view")
        self.assertNotIn("11-05 截图", plan_txt)
        self.assertNotIn("11-11 起不再要求", plan_txt)
        self.assertIn("Lv34 留作上级转职停止", plan_txt)
        # 验证「考试券总体需求统计」模块渲染（数据驱动核对库存与缺口结构）
        passes_txt = page.inner_text("#sec-plan-passes")
        self.assertIn("考试券总体需求统计", passes_txt)
        self.assertNotIn("规划总计需要", passes_txt)
        self.assertIn("初级考试券", passes_txt)
        self.assertIn("中级考试券", passes_txt)
        self.assertIn("消耗乱数若升级（当前最佳）", passes_txt)
        self.assertIn("预留上级考试券", passes_txt)
        self.assertIn(f"初 {inv_map['初级']} / 中 {inv_map['中级']} / 上 {inv_map['上级']}", passes_txt)

        # 点击切到「🎯 考试值不值与改考对比」Section，验证卡片中英双语标题与任意单中级角色的改考对比表
        page.click('.plan-sec-bar button[data-plan-sec="exam"]')
        page.wait_for_timeout(30)
        exam_sec_txt = page.inner_text("#view")
        self.assertIn("迪托利希 Dietrich", exam_sec_txt)
        altmid_char = next((c for c in self.route_data["chars"] if c.get("altMid") and any(a.get("used") for a in c["altMid"])), None)
        self.assertIsNotNone(altmid_char, "应至少存在 1 位带 altMid 且有用新职业升级的改考对比角色")
        altmid_txt = page.text_content(f'[data-cmt-label="{altmid_char["name"]}（改考其他单中级对比）"]') or page.inner_text("#view")
        self.assertIn(f"替换 {altmid_char['altMid'][0]['replaces']}", altmid_txt)
        self.assertIn("相对原已有职业", altmid_txt)
        self.assertIn("严格更优", altmid_txt)

        # 验证 #l45 视图展示伊欧上级目标「铁甲骑兵」并着「上级」紫色色标（满足 WCAG >= 4.5:1）
        page.click('#routeTabs a[data-v="l45"]')
        page.wait_for_timeout(30)
        l45_txt = page.inner_text("#view")
        self.assertIn("铁甲骑兵", l45_txt)
        self.assertIn("重装术 E→E+（1 段）", l45_txt)
        adv_audit = page.evaluate("""() => {
            const els = [...document.querySelectorAll('a.ent-class.cls-tier-badge[data-cls-tier="上级"]')];
            if (!els.length) return null;
            const parseRgb = s => {
                const m = (s || "").match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
                return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255];
            };
            const relLum = ([r, g, b]) => [r, g, b].map(v => {
                const x = v / 255;
                return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
            }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
            const items = els.map(el => {
                const cs = getComputedStyle(el);
                const l1 = relLum(parseRgb(cs.color)), l2 = relLum(parseRgb(cs.backgroundColor));
                return { name: el.textContent.trim(), color: cs.color, bg: cs.backgroundColor, contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) };
            });
            return { items, paladin: items.find(x => x.name === "铁甲骑兵") || null };
        }""")
        self.assertIsNotNone(adv_audit, "#l45 应渲染「上级」职业色标徽章")
        self.assertIsNotNone(adv_audit["paladin"], f"#l45 应渲染伊欧上级目标「铁甲骑兵」徽章: {adv_audit['items']}")
        for item in adv_audit["items"]:
            self.assertGreaterEqual(item["contrast"], 4.5, f"上级职业色标对比度不足 4.5:1: {item}")
        self.assertNotEqual(adv_audit["paladin"]["color"], tier_audit["byTier"]["中级"]["color"])
        # 验证迪托利希 Lv35→45 未来上级转职全景优化默认展开、以角色定位契合为主推（侍道排首位）+ 纯数值向单列讨论 + 第 1 部 1+10 vs 6 清晰区分 + 高亮 <20% 偷考乱数
        fa_box = page.locator('[data-future-adv="迪托利希"]')
        self.assertEqual(fa_box.count(), 1, "#l45 应为迪托利希默认渲染 Lv35→45 未来上级转职优化面板")
        self.assertEqual(fa_box.locator('[data-role-plan="1"]').count(), 1, "#l45 应渲染角色定位与成长契合原则横幅")
        fa_txt = fa_box.inner_text()
        for kw in ("角色定位与成长契合原则", "侍道", "纯数值向额外讨论", "迪托利希篇（第 1 条线 · 第 1 部）", "已解锁 1 个（卫士）", "迪线第1部可开 10 个", "须他线/救世篇 6 个", "迪线第 1 部 · 含定位主推双上级组合", "舞者", "巨型重甲兵", "勇士", "游侠", "卫士", "刀剑将领", "19.45%", "19.47%"):
            self.assertIn(kw, fa_txt, f"迪托利希 futureAdv 面板缺少关键内容: {kw}")
        adv_tbl0 = fa_box.locator(".l45-adv-tbl").first
        self.assertEqual(adv_tbl0.locator("tbody tr[data-avail]").count(), 17, "迪托利希 futureAdv 应列出全部 17 个上级职业对比")
        self.assertEqual(adv_tbl0.locator('tbody tr[data-avail="unlocked"]').count(), 1, "已解锁上级应为 1 个（卫士）")
        self.assertEqual(adv_tbl0.locator('tbody tr[data-avail="part1_dietrich"]').count(), 10, "迪线第 1 部可开上级应为 10 个")
        self.assertEqual(adv_tbl0.locator('tbody tr[data-avail="later_route"]').count(), 6, "须他线/救世篇上级应为 6 个")
        self.assertEqual(adv_tbl0.locator('tbody tr[data-role-fit="role_primary"]').count(), 2, "迪托利希定位主推应为 2 个（侍道/游侠）")
        dt_sam_row_txt = adv_tbl0.locator('tbody tr[data-role-fit="role_primary"]').first.inner_text()
        self.assertIn("侍道", dt_sam_row_txt, "迪托利希定位主推首行应为侍道")
        self.assertIn("Lv36", dt_sam_row_txt, "迪托利希侍道推荐时机应为 Lv36")
        self.assertIn("用 6 级", dt_sam_row_txt, "迪托利希 Lv36 侍道应展示升级使用 6 级")
        self.assertIn("纯成长晚转对照：Lv44", dt_sam_row_txt, "应透明展示 Lv44 纯成长晚转对照")
        self.assertNotIn("零损/最佳：Lv44", dt_sam_row_txt, "不得将 0 级使用的 Lv44 晚转误标为「零损/最佳」")
        self.assertEqual(adv_tbl0.locator('tbody tr[data-role-fit="stat_only"]').count(), 2, "迪托利希纯数值讨论项应为 2 个（巨型重甲兵/主教）")
        self.assertEqual(fa_box.locator('[data-part1-pairs="1"]').count(), 1, "应单独展示迪线第 1 部双上级优选表")
        self.assertGreaterEqual(fa_box.locator('[data-low-exam-roll="1"]').count(), 2, "#l45 应高亮迪托利希 <20% 低转职乱数")

        # 验证 #long（长线观星）：按真实当前职业成长率推演（去除虚构 +15%），并可实时切换基准职业且保持卡片展开
        page.click('#routeTabs a[data-v="long"]')
        page.wait_for_selector("#yokai")
        page.locator("#yokai > summary > span").click(position={"x": 20, "y": 10})
        page.wait_for_timeout(30)
        yokai_long_txt = page.inner_text("#yokai")
        self.assertIn(f"职业 {yk_char['curClass']}", yokai_long_txt)
        self.assertIn("35%", yokai_long_txt)
        self.assertNotIn("统一 +15%", page.inner_text("#view"))
        page.click('button[data-long-slug="yokai"][data-long-cls="__personal__"]')
        page.wait_for_timeout(30)
        self.assertTrue(page.evaluate("() => document.getElementById('yokai')?.open === true"), "切换基准职业后 #yokai 应保持展开")
        yokai_pers_txt = page.inner_text("#yokai")
        self.assertIn("个人基础", yokai_pers_txt)
        self.assertIn("个人 330% → 当前口径 330%", yokai_pers_txt)
        page.select_option('select[data-long-cls-sel="yokai"]', "牧师")
        page.wait_for_timeout(30)
        self.assertTrue(page.evaluate("() => document.getElementById('yokai')?.open === true"), "下拉切换牧师后 #yokai 应保持展开")
        yokai_priest_txt = page.inner_text("#yokai")
        self.assertIn("职业 牧师", yokai_priest_txt)
        self.assertIn("30%", yokai_priest_txt)

        # 验证 #audit（全程成长诊断）：入队至今+未来40级全周期偏离、多线因果融合（合成）与职业转型建议
        page.click('#routeTabs a[data-v="audit"]')
        page.wait_for_selector("#sec-audit-matrix")
        self.assertEqual(page.locator("#sec-audit-matrix tr.au-ov-row").count(), 11)
        au_txt = page.inner_text("#view")
        self.assertIn("因果融合（合成）", au_txt)
        self.assertIn("艾丝梅拉尔达", au_txt)
        self.assertIn("天选核心", au_txt)
        self.assertIn("诺克裘拉", au_txt)
        self.assertIn("止损预警", au_txt)
        self.assertIn("强烈推荐多线互补合成", au_txt)
        # 切换为「纯手操实录口径」-> 哥莱亚斯/诺克裘拉剥离入队前自动升折损
        page.click('button[data-au-gap="0"]')
        page.wait_for_timeout(20)
        self.assertIn("剥离入队前自动升", page.inner_text("#sec-audit-matrix"))
        page.click('button[data-au-gap="1"]')
        page.wait_for_timeout(20)
        # 切换伊欧未来基准职业为「战车兵」-> 自动叠加罗西南×2坐骑成长并实时重算
        page.click('button[data-au-cls="io"][data-au-val="战车兵"]')
        page.wait_for_timeout(20)
        io_au_txt = page.inner_text("#audit-io")
        self.assertIn("含 罗西南 亲密5 ×2", io_au_txt)
        # 筛选「多线互补合成」-> shot_1230 法毕欧 Lv26 晋升核心母体，仅剩哥莱亚斯（1 人）；全员零「止损预警」，再重置回全部 11 人
        page.click('button[data-au-filter="fusion"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-audit-matrix tr.au-ov-row").count(), 1)
        fus_txt = page.inner_text("#sec-audit-matrix")
        self.assertIn("哥莱亚斯", fus_txt)
        page.click('button[data-au-filter="warn"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-audit-matrix tr.au-ov-row").count(), 0, "诺克裘拉转 Lv22 牧师吃满保底后全员应脱离止损预警")
        page.click('button[data-au-filter="all"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-audit-matrix tr.au-ov-row").count(), 11)

        page.click('#routeTabs a[data-v="plan"]')
        page.wait_for_timeout(20)
        page.click('.plan-sec-bar button[data-plan-sec="steps"]')
        page.wait_for_timeout(20)

        # 先在伊欧卡片验证低乱数横幅、P2 权5 告知、Lv32 上级推荐与行展开 0px 列宽重排，再在奇洛伊卡验证考试汇总表、机会成本行(step-opp)与联动重算
        page.click('#who button[data-who="io"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-steps-io .low-roll-banner").count(), 1, "#plan 应展示未来 <20% 低转职乱数汇总提示条")
        self.assertGreaterEqual(page.locator("#sec-steps-io tr.step-main.is-low-roll").count(), 3, "伊欧 #plan 应高亮全部 3 步 <20% 低转职乱数行（6.63%/10.75%/2.32%）")
        self.assertIn("2.32%", page.inner_text("#sec-steps-io .low-roll-banner"))
        self.assertIn("10.75%", page.inner_text("#sec-steps-io .low-roll-banner"))
        io_w_before = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-steps-io table.plan-matrix');
          return [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
        }""")
        page.locator("#sec-steps-io tbody.step-grp:not(.done) [data-step-toggle]").first.click()
        page.wait_for_timeout(20)
        io_w_after = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-steps-io table.plan-matrix');
          return [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
        }""")
        self.assertEqual(io_w_after, io_w_before, f"点击伊欧行展开后 table.plan-matrix 不得重排: {io_w_after} vs {io_w_before}")
        # 验证伊欧 #plan 展示 P3 权重5 告知横幅（已主路线考恶棍补2速，告知卫士/荣光骑士魔防取舍）
        io_p3_txt = page.inner_text('#io [data-p2-w5-notice="1"]')
        self.assertIn("P3 权重5", io_p3_txt)
        self.assertIn("卫士", io_p3_txt)
        self.assertIn("荣光骑士", io_p3_txt)
        # 验证同构契约（#plan steps / route / exam 三子节完全一致展示伊欧非本命恶棍收益）+ 4 档优先级说明（overview）
        io_steps_exb = page.locator('#sec-steps-io [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="恶棍"]').first
        self.assertEqual(io_steps_exb.count(), 1, "#plan steps 应渲染伊欧非本命恶棍同构 examBenefit")
        for kw in ("非本命·收益", "速+2", "+10 分"):
            self.assertIn(kw, io_steps_exb.inner_text())
        for sub_sec in ("route", "exam"):
            page.click(f'.plan-sec-bar button[data-plan-sec="{sub_sec}"]')
            page.wait_for_timeout(20)
            sub_exb = page.locator('#io [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="恶棍"]').first
            self.assertEqual(sub_exb.count(), 1, f"#plan {sub_sec} 应同构渲染伊欧非本命恶棍 examBenefit")
            sub_exb_txt = sub_exb.inner_text()
            for kw in ("非本命·收益", "速+2", "+10 分"):
                self.assertIn(kw, sub_exb_txt, f"#plan {sub_sec} 伊欧恶棍 examBenefit 缺少「{kw}」: {sub_exb_txt}")
        page.click('.plan-sec-bar button[data-plan-sec="overview"]')
        page.wait_for_timeout(20)
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => { d.open = true; })")
        ov_txt = page.inner_text("#view")
        for tier_kw in ("P0", "P1", "P2", "P3", "10"):
            self.assertIn(tier_kw, ov_txt, f"#plan overview 应展示四档优先级及 P1 ≤10 规则，缺「{tier_kw}」")
        page.click('.plan-sec-bar button[data-plan-sec="steps"]')
        page.wait_for_timeout(20)
        # 验证伊欧 #plan Lv33 步展示 Lv32+ 上级推荐徽章（卫士 · 估 32%）且关键信息列按种类分段（状态/乱数/操作/收益/权重/取舍）
        io_cats = page.evaluate("""() => [...new Set([...document.querySelectorAll('#sec-steps-io .mx-note-groups .mx-note-seg')].map(el => el.dataset.noteCat))]""")
        for req_cat in ("seed", "gain", "tradeoff"):
            self.assertIn(req_cat, io_cats, f"伊欧 #plan 关键信息应按种类分段包含 {req_cat}，实得: {io_cats}")
        self.assertGreaterEqual(page.locator('#sec-steps-io [data-adv-rec="卫士"]').count(), 1, "伊欧 #plan Lv33 应展示 Lv32+ 上级早转推荐「卫士」")

        # 验证 #plan 考试/跳过汇总表(mx-sum-tbl)、机会成本行(step-opp)与关键信息列权重≥4 取舍（奇洛伊卡 shot_1228 Lv22），全包时不误显
        page.click('#who button[data-who="chiloica"]')
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("#sec-steps-chiloica table.mx-sum-tbl").count(), 0)
        self.assertIn("转职与考试数据一览", page.inner_text("#sec-steps-chiloica"))
        self.assertGreater(page.locator("#sec-steps-chiloica table.plan-matrix tr.step-opp").count(), 0, "考试/跳过行下方应常驻对齐的「↳ 若升级」9 维机会成本行")
        chilo_hw = page.evaluate("""() => [...document.querySelectorAll('#sec-steps-chiloica [data-hw-tradeoff="1"]')].map(el => el.textContent.trim())""")
        self.assertEqual(len(chilo_hw), 1, f"奇洛伊卡 shot_1228 应有 1 步在关键信息列出权重≥4 取舍，实际: {chilo_hw}")
        self.assertTrue(any("弓箭手/猎兵(+技 −力" in t and "斗拳手/重装步兵(+技" in t for t in chilo_hw), f"奇洛伊卡 Lv22 应列出已有/未考权≥4取舍: {chilo_hw}")

        # 端到端回归：在奇洛伊卡 Lv21（第 1 步）手动选择「考试（到 恶棍）」并确认后，
        # 后续所有步立刻将「恶棍」标为「已有」而非「要先考试」，且自动联动重算后续最优升级（含 ⚡ 联动重算徽章）；撤销后完全复原
        ch_step1_tog = page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] [data-step-toggle]')
        ch_step1_tog.click()
        page.wait_for_timeout(20)
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] details.exam-pick-fold > summary').click()
        page.wait_for_timeout(20)
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] input[name="fo-chiloica-1"][value="exam:恶棍"]').check()
        page.wait_for_timeout(20)
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] .mx-exam-apply-bar button[data-apply]').click()
        page.wait_for_timeout(40)
        self.assertGreater(
            page.locator('#sec-steps-chiloica [data-auto-reopt="1"]').count(),
            0,
            "在奇洛伊卡第 1 步考恶棍后，后续步应自动联动重算并展示 ⚡ 联动重算徽章",
        )
        # 展开第 2 步，确认「恶棍」出现在已有行而不是「要先考试」行，且后续至少有 1 步联动重算采用已考到的恶棍
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="2"] [data-step-toggle]').click()
        page.wait_for_timeout(20)
        step2_check = page.evaluate("""() => {
          const tb = document.querySelector('#sec-steps-chiloica tbody.step-grp[data-key="2"]');
          const ownedTxt = [...tb.querySelectorAll('tr.step-alt.is-own')].map(tr => tr.textContent).join(' ');
          const needTxt = [...tb.querySelectorAll('tr.step-alt.is-need')].map(tr => tr.textContent).join(' ');
          const laterMainClasses = [...document.querySelectorAll('#sec-steps-chiloica tbody.step-grp')]
            .filter(g => Number(g.dataset.key) > 1)
            .map(g => g.querySelector('tr.step-main td.c-cls')?.textContent.trim() || '');
          return {
            ownedHasRogue: ownedTxt.includes('恶棍'),
            needHasRogue: needTxt.includes('恶棍'),
            anyLaterUsesRogue: laterMainClasses.some(t => t.includes('恶棍')),
            laterMainClasses,
          };
        }""")
        self.assertTrue(step2_check["anyLaterUsesRogue"], f"后续步应联动重算采用已考到的恶棍: {step2_check}")
        self.assertTrue(step2_check["ownedHasRogue"], f"后续步展开后恶棍应在已有行: {step2_check}")
        self.assertFalse(step2_check["needHasRogue"], f"后续步展开后恶棍绝不应再出现在要先考试行: {step2_check}")
        # 撤销第 1 步修改，确认完全复原
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] [data-reset-step]').first.click()
        page.locator('#sec-steps-chiloica tbody.step-grp[data-key="1"] [data-confirm-ok]').first.click()
        page.wait_for_timeout(40)
        self.assertEqual(page.locator('#sec-steps-chiloica [data-auto-reopt="1"]').count(), 0, "恢复第 1 步后联动重算徽章应清空")

        # 验证米迦艾拉第 6 步（shot_1228 Lv31，4 个同分未考更优职业）不静默截断，展示前 3 职 + 「等4职」及完整 tooltip
        page.click('#who button[data-who="michaela"]')
        page.wait_for_timeout(20)
        mika_s6_pill = page.evaluate("""() => {
          const el = document.querySelector('#sec-steps-michaela tbody.step-grp[data-key="6"] tr.step-main .mx-pill.up-pill');
          return el ? { text: el.textContent.trim(), title: el.getAttribute('title') || '' } : null;
        }""")
        self.assertIsNotNone(mika_s6_pill, "米迦艾拉第 6 步应展示未考更优徽标")
        self.assertIn("等4职", mika_s6_pill["text"], f"4 个同分未考职业必须显式标出等4职: {mika_s6_pill}")
        for cn in ("天翼兵", "轻骑兵", "骑甲鸵兵", "飞鸵兵"):
            self.assertIn(cn, mika_s6_pill["title"], f"米迦艾拉第 6 步 tooltip 应列出全部 4 个同分职业: {mika_s6_pill}")

        # 聚焦迪托利希：验证 9 维属性逐级矩阵表格、终点 Lv37（含 Lv36 考试 侍道）、表头滚屏吸顶、已有/要先考试独立分行与阶级排序
        page.click('#who button[data-who="dietrich"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('#sec-steps-dietrich [data-hw-tradeoff="1"]').count(), 0, "迪托利希各步均全包或仅低权差异，不应误显权重≥4取舍")
        di_s2_pill = page.locator('#sec-steps-dietrich tbody.step-grp[data-key="2"] tr.step-main .mx-pill.up-pill').first.inner_text()
        self.assertIn("游侠", di_s2_pill, f"迪托利希第 2 步未考更优应展示游侠: {di_s2_pill}")
        self.assertGreater(page.locator("table.plan-matrix").count(), 0)
        self.assertGreater(page.locator("table.plan-matrix tr.step-base").count(), 0)
        self.assertIn("剩余升级合计", page.inner_text("#sec-steps-dietrich"))
        self.assertIn("终点 Lv37", page.inner_text("#sec-steps-dietrich"))
        # 验证「▸ 其他职业 / 转职」位于职业列左侧，且点击单行与一键展开后 16 列列宽零重排（0px 变化）
        pos_and_widths_before = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-steps-dietrich table.plan-matrix');
          const ths = [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')];
          const tr = tbl.querySelector('tbody.step-grp:not(.done) tr.step-main');
          const tog = tr.querySelector('[data-step-toggle]').getBoundingClientRect();
          const cls = tr.querySelector('td.c-cls').getBoundingClientRect();
          return {
            widths: ths.map(th => Math.round(th.getBoundingClientRect().width * 10) / 10),
            togLeft: tog.left,
            clsLeft: cls.left,
          };
        }""")
        self.assertEqual(len(pos_and_widths_before["widths"]), 16)
        self.assertLess(pos_and_widths_before["togLeft"], pos_and_widths_before["clsLeft"], "展开按钮应位于职业列左侧")
        page.locator('#sec-steps-dietrich tbody.step-grp[data-key="2"] [data-step-toggle]').click()
        page.wait_for_timeout(20)
        di_s2_cur_alt = page.locator('#sec-steps-dietrich tbody.step-grp[data-key="2"] tr.step-alt.is-cur .mx-pill.up-pill').first.inner_text()
        self.assertIn("游侠", di_s2_cur_alt, f"迪托利希第 2 步展开当前行应展示未考最高职业: {di_s2_cur_alt}")
        widths_after_step = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-steps-dietrich table.plan-matrix');
          return [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
        }""")
        self.assertEqual(widths_after_step, pos_and_widths_before["widths"], f"点击升级行展开后 table.plan-matrix 不得重排: {widths_after_step} vs {pos_and_widths_before['widths']}")
        page.click('button[data-expand-all]')
        page.wait_for_timeout(20)
        widths_after_all = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-steps-dietrich table.plan-matrix');
          return [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
        }""")
        self.assertEqual(widths_after_all, pos_and_widths_before["widths"], f"展开所有等级后 table.plan-matrix 不得重排: {widths_after_all} vs {pos_and_widths_before['widths']}")
        # 验证展开其他职业后：已有与要先考试分处不同行、已有在前、且每行内职业按阶级降序排列
        alt_split_chk = page.evaluate("""() => {
          const order = { "神将": 6, "最上级": 5, "上级": 4, "中级": 3, "初级": 2, "基础": 1 };
          const groups = [...document.querySelectorAll('table.plan-matrix tbody.step-grp.is-open')];
          let checkedSteps = 0, ownCount = 0, needCount = 0;
          for (const tb of groups) {
            const rows = [...tb.querySelectorAll('tr.step-alt')];
            if (!rows.length) continue;
            checkedSteps++;
            let seenNeed = false;
            for (const tr of rows) {
              const kind = tr.dataset.altKind;
              if (kind === "owned") {
                ownCount++;
                if (seenNeed) return { ok: false, reason: "owned row appeared after need row" };
              } else if (kind === "need") {
                needCount++;
                seenNeed = true;
              } else {
                return { ok: false, reason: "missing data-alt-kind" };
              }
              const tiers = [...tr.querySelectorAll('td.c-cls a.ent-class[data-cls-tier]')].map(a => order[a.dataset.clsTier] || 0);
              for (let i = 1; i < tiers.length; i++) {
                if (tiers[i] > tiers[i - 1]) {
                  return { ok: false, reason: `classes not sorted by tier desc: ${tiers}` };
                }
              }
            }
          }
          return { ok: checkedSteps > 0 && ownCount > 0 && needCount > 0, checkedSteps, ownCount, needCount };
        }""")
        self.assertTrue(alt_split_chk["ok"], f"展开其他职业应区分已有/要先考试到不同行并按阶级排序: {alt_split_chk}")
        # 验证滚屏向下穿过表头后，顶部 Section 栏与 table.plan-matrix 表头始终可见（sticky 吸顶不滚出视口）
        sticky_chk = page.evaluate("""() => {
          const th = document.querySelector('table.plan-matrix thead th');
          const initY = th ? Math.round(th.getBoundingClientRect().top + window.scrollY) : 0;
          window.scrollTo(0, initY + 400);
          const bar = document.querySelector('.plan-sec-bar');
          const barRect = bar ? bar.getBoundingClientRect() : null;
          const thRect = th ? th.getBoundingClientRect() : null;
          const scY = Math.round(window.scrollY);
          window.scrollTo(0, 0);
          return {
            initY,
            scY,
            barTop: barRect ? Math.round(barRect.top) : null,
            barBottom: barRect ? Math.round(barRect.bottom) : null,
            thTop: thRect ? Math.round(thRect.top) : null,
            thHeight: thRect ? Math.round(thRect.height) : null,
          };
        }""")
        self.assertIsNotNone(sticky_chk["thTop"])
        self.assertGreater(sticky_chk["scY"], sticky_chk["initY"], f"应已滚过表头初始位置: {sticky_chk}")
        self.assertLessEqual(abs(sticky_chk["barTop"]), 2, f"滚屏后顶部 Section 栏应吸顶在 top=0: {sticky_chk}")
        self.assertGreaterEqual(sticky_chk["thTop"], sticky_chk["barBottom"] - 3, f"滚屏后表头不得被顶部 Section 栏遮挡: {sticky_chk}")
        self.assertLessEqual(sticky_chk["thTop"], sticky_chk["barBottom"] + 8, f"滚屏后表头应紧贴 Section 栏下方可见: {sticky_chk}")
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => d.open = true)")
        dt_txt = page.inner_text("#view")
        self.assertIn("含上级职业", dt_txt)
        self.assertIn("上级 考试（到 侍道）", dt_txt)
        dt_step5_txt = " ".join(page.inner_text('#sec-steps-dietrich tbody.step-grp[data-key="5"] tr.step-main').split())
        self.assertIn("Lv36 考试", dt_step5_txt, "单一数据源下 #plan 迪托利希矩阵表必须直接安排 Lv36 考试 侍道")
        self.assertIn("侍道", dt_step5_txt, "单一数据源下 #plan 迪托利希矩阵表第 5 步必须直接为侍道考试")
        self.assertIn("延伸至 Lv45 共用 6 级", dt_step5_txt, "迪托利希 Lv36 侍道应在 #plan 显式说明延伸至 Lv45 共用 6 级及早转规则")
        self.assertNotIn("⭐ 推荐转 侍道", dt_txt, "已排入主表规划的 Lv36 侍道不应再重复挂推荐贴纸")
        self.assertNotIn("侍道 Shido", dt_txt, "步骤选项引用处不应展示英文")
        self.assertGreater(page.locator("table.plan-matrix tbody.step-grp.is-open tr.step-alt").count(), 0)
        self.assertGreater(page.locator("table.plan-matrix .mx-cell-up, table.plan-matrix .mx-cell-dn").count(), 0)
        first_undone_chk = page.locator('table.plan-matrix tbody.step-grp:not(.done) input[data-f="done"]').first
        first_undone_chk.click()
        page.wait_for_selector('table.plan-matrix button[data-confirm-ok]')
        self.assertEqual(
            page.locator('table.plan-matrix tbody.step-grp.done input[data-f="done"]').count(),
            page.evaluate("""() => document.querySelectorAll('table.plan-matrix tbody.step-grp.done').length"""),
        )
        page.click('table.plan-matrix button[data-confirm-cancel]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('table.plan-matrix button[data-confirm-ok]').count(), 0)

        # 验证 Plan Mode 批注修复：在逐级矩阵「改为考试」表格（table.mx-exam-tbl）整行点选任意非当前转职项，
        # 必须无 JS 报错、无列宽重排、立即弹出顶部与表底双确认/取消栏，且支持取消与确认生效+撤销
        exam_pick_res = page.evaluate("""() => {
          const tbl = document.querySelector('table.plan-matrix');
          const measure = () => [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
          const before = measure();
          const row = [...document.querySelectorAll('table.plan-matrix tbody.step-grp.is-open table.mx-exam-tbl tr.mx-ex-row:not(.is-cur)')][0];
          if (!row) return null;
          const tb = row.closest('tbody.step-grp');
          const key = tb.dataset.key;
          const rad = row.querySelector('input[data-f="pick"]');
          const pickLabel = rad ? rad.dataset.pickLabel : "";
          const pickTd = row.querySelector('td.mx-ex-pick');
          pickTd.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          const bars = [...tb.querySelectorAll('[data-apply-bar]')];
          const visBars = bars.filter(b => b.style.display !== 'none');
          const btnTexts = [...tb.querySelectorAll('[data-apply]')].map(b => b.textContent.trim());
          const after = measure();
          return {
            key,
            pickLabel,
            radChecked: !!(rad && rad.checked),
            rowPicked: row.classList.contains('is-picked'),
            visBarCount: visBars.length,
            btnTexts,
            before,
            after,
          };
        }""")
        self.assertIsNotNone(exam_pick_res, "应找到可点选的非当前考试行 tr.mx-ex-row")
        self.assertTrue(exam_pick_res["radChecked"], f"整行点击 tr.mx-ex-row 应勾选单选: {exam_pick_res}")
        self.assertTrue(exam_pick_res["rowPicked"], f"选中考试行应高亮 .is-picked: {exam_pick_res}")
        self.assertGreaterEqual(exam_pick_res["visBarCount"], 2, f"选中考试项后顶部与表底双确认栏均须可见: {exam_pick_res}")
        self.assertTrue(
            any("确认：" in t and exam_pick_res["pickLabel"] in t for t in exam_pick_res["btnTexts"]),
            f"确认按钮文案应包含目标转职名称: {exam_pick_res}",
        )
        self.assertEqual(exam_pick_res["after"], exam_pick_res["before"], f"勾选考试项不得引起表格列宽重排: {exam_pick_res}")
        # 点「取消」恢复原选中态并隐藏确认栏
        page.locator(f'table.plan-matrix tbody.step-grp[data-key="{exam_pick_res["key"]}"] .mx-exam-apply-bar button[data-apply-cancel]').click()
        page.wait_for_timeout(20)
        cancel_vis = page.evaluate(f"""() =>
          [...document.querySelectorAll('table.plan-matrix tbody.step-grp[data-key="{exam_pick_res["key"]}"] [data-apply-bar]')].filter(b => b.style.display !== 'none').length
        """)
        self.assertEqual(cancel_vis, 0, "点击取消后双确认栏均应隐藏")
        # 再次点选并点击表底「确认更改」按钮，确认真实生效后撤销
        page.locator(f'table.plan-matrix tbody.step-grp[data-key="{exam_pick_res["key"]}"] table.mx-exam-tbl tr.mx-ex-row:not(.is-cur) input[data-f="pick"]').first.check()
        page.wait_for_timeout(20)
        page.locator(f'table.plan-matrix tbody.step-grp[data-key="{exam_pick_res["key"]}"] .mx-exam-apply-bar button[data-apply]').click()
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("button[data-reset-char-steps]").count(), 0, "点击考试确认按钮后应出现撤销修改按钮")
        page.locator("button[data-reset-char-steps]").first.click()
        page.wait_for_selector(".fullwrap button[data-confirm-ok]")
        page.click(".fullwrap button[data-confirm-ok]")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("button[data-reset-char-steps]").count(), 0)

        # 切到「📈 推荐路线与能力」验证 #sec-stats-dietrich（含上级）与 #sec-stats-esmeralda（<Lv35 不含上级）三行成长率
        page.click('.plan-sec-bar button[data-plan-sec="route"]')
        page.wait_for_timeout(20)
        dt_stats_txt = page.inner_text("#sec-stats-dietrich")
        self.assertIn("角色本身成长", dt_stats_txt)
        self.assertIn("415%", dt_stats_txt)
        self.assertIn("单项最高（已有+已规划）", dt_stats_txt)
        self.assertIn("单项最高（理论上限）", dt_stats_txt)
        self.assertIn("≤Lv37 含上级", dt_stats_txt)
        self.assertIn("勇士", dt_stats_txt)
        self.assertIn("狙击手", dt_stats_txt)
        # 新 P1 法毕欧推进至 Lv36（含上级理论上限）；乌尔坦德终点 Lv34（stop_adv），理论上限不应计入 Lv35 上级职业狙击手
        page.click('#who button[data-who="fabio"]')
        page.wait_for_timeout(20)
        fb_stats_txt = page.inner_text("#sec-stats-fabio")
        self.assertIn("≤Lv36 含上级", fb_stats_txt)
        page.click('#who button[data-who="urtand"]')
        page.wait_for_timeout(20)
        urt_stats_txt = page.inner_text("#sec-stats-urtand")
        self.assertIn("≤Lv34 不含上级", urt_stats_txt)
        self.assertIn("土匪", urt_stats_txt)
        self.assertNotIn("狙击手", urt_stats_txt, "终点 Lv34 不应计入 Lv35 上级职业狙击手")

        # 聚焦米迦艾拉并切到「🎯 考试值不值与改考对比」验证「改考其他单中级对比（替换 弓箭手）」及展开乱数详情零重排（奇洛伊卡现为双中级 弓箭手+战车兵）
        page.click('#who button[data-who="michaela"]')
        page.click('.plan-sec-bar button[data-plan-sec="exam"]')
        page.wait_for_timeout(20)
        self.assertIn("改考其他单中级对比（替换 弓箭手", page.inner_text("#view"))
        var_reflow_chk = page.evaluate("""() => {
          const tbl = document.querySelector('#sec-altmid-michaela table.plan-var-tbl');
          if (!tbl) return null;
          const measure = () => [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
          const before = measure();
          tbl.querySelectorAll('details').forEach(d => { d.open = true; });
          const after = measure();
          return { before, after };
        }""")
        self.assertIsNotNone(var_reflow_chk)
        self.assertEqual(var_reflow_chk["after"], var_reflow_chk["before"], f"展开改考对比表乱数详情后不得重排: {var_reflow_chk}")

        # 切回「📋 逐级路线和所有选择（可以改）」聚焦努蒂奴验证：现为 P2 严格 0 训（无 P3 权重5 横幅），主路线展示 S2/S5 跳过且跨阶级同成长全部列出
        page.click('.plan-sec-bar button[data-plan-sec="steps"]')
        page.click('#who button[data-who="nutino"]')
        page.wait_for_timeout(20)
        nut_steps_txt = page.inner_text("#sec-steps-nutino")
        self.assertIn("重装步兵 / 飞鸵兵 / 平民", nut_steps_txt)
        self.assertIn("跳过", nut_steps_txt)
        self.assertEqual(page.locator('#nutino [data-p2-w5-notice="1"]').count(), 0, "P2 努蒂奴不应展示 P3 权重5 横幅")
        page.click('#who button[data-who="urtand"]')
        page.wait_for_timeout(20)
        urt_p3_txt = page.inner_text('#urtand [data-p2-w5-notice="1"]')
        self.assertIn("P3 权重5", urt_p3_txt)
        self.assertIn("Lv34", urt_p3_txt)
        self.assertIn("高级职业仅限本命", urt_p3_txt)
        self.assertIn("先知", urt_p3_txt)
        self.assertNotIn("锻造师", urt_p3_txt)
        self.assertNotIn("游侠", urt_p3_txt)

        # 聚焦杨界验证牧师+重装步兵新路线（shot_1214 已考过重装步兵）、折叠式考试选择器、以及两步显式确认的提前考联动试改与确认撤销
        page.click('#who button[data-who="yokai"]')
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("details.exam-pick-fold").count(), 0)
        page.click('button[data-expand-all]')
        page.wait_for_timeout(20)
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => d.open = true)")
        yk_txt = page.inner_text("#view")
        self.assertIn("Lv27→28", yk_txt)
        self.assertIn("牧师", yk_txt)
        self.assertIn("重装步兵", yk_txt)
        self.assertIn("考试（到 土匪）", yk_txt)
        self.assertIn("想换本步更高的未考职业？", yk_txt)
        self.assertIn("改用 土匪", yk_txt)
        # 点选联动试改：第一步仅展开显式预览确认框，不静默改写；第二步点击确认后生效，再点撤销也需要显式确认
        stage_btn = page.locator('button[data-early-exam-stage][data-early-exam-cls="土匪"]').first
        stage_btn.click()
        page.wait_for_timeout(20)
        self.assertIn("请确认以下 2 步联动修改", page.inner_text("#view"))
        self.assertEqual(page.locator("button[data-reset-char-steps]").count(), 0, "点击预览前不应静默修改步骤")
        page.locator('button[data-early-exam-apply][data-early-exam-cls="土匪"]').first.click()
        page.wait_for_timeout(20)
        self.assertGreater(page.locator("button[data-reset-char-steps]").count(), 0)
        page.locator("button[data-reset-char-steps]").first.click()
        page.wait_for_selector(".fullwrap button[data-confirm-ok]")
        page.click(".fullwrap button[data-confirm-ok]")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("button[data-reset-char-steps]").count(), 0)

        # 其余 8 人新旧一致；验证艾丝梅拉尔达一键展开所有等级与一键展开全部转职数据
        page.click('#who button[data-who="esmeralda"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator("#sec-decision-esmeralda").count(), 0, "艾丝梅拉尔达已新旧一致，不应再出现误导性斗拳手方案框")
        page.click('button[data-expand-all]')
        page.wait_for_timeout(20)
        sd_el = page.query_selector('.fullwrap input.sd')
        if sd_el:
            self.assertFalse(sd_el.is_checked(), "展开所有等级不应自动勾选显示已经走过的步骤")
        expand_chk = page.evaluate("""() => ({
          openExamSteps: document.querySelectorAll('table.plan-matrix tbody.step-grp.isx.is-open:not(.done)').length,
          openExamFolds: document.querySelectorAll('table.plan-matrix tbody.step-grp details.exam-pick-fold[open]').length,
          openEarlyFolds: document.querySelectorAll('table.plan-matrix tbody.step-grp details.early-exam-fold[open]').length,
          openLevelSteps: document.querySelectorAll('table.plan-matrix tbody.step-grp.is-open:not(.done):not(.isx)').length,
        })""")
        self.assertGreater(expand_chk["openLevelSteps"], 0)
        self.assertEqual(expand_chk["openExamSteps"], 0, "展开所有等级不应展开考试/跳过步骤")
        self.assertEqual(expand_chk["openExamFolds"], 0, "展开所有等级不应展开内部「改为考试」折叠")
        self.assertEqual(expand_chk["openEarlyFolds"], 0, "展开所有等级不应展开内部「提前考」折叠")
        self.assertIn("当前选择", page.inner_text("#view"))
        # 一键展开全部转职数据，再一键收起所有等级时「展开全部转职数据」按钮必须同步恢复
        page.click('button[data-expand-exams]')
        page.wait_for_timeout(20)
        self.assertGreater(
            page.locator("table.plan-matrix tbody.step-grp.isx.is-open:not(.done)").count(),
            0,
            "点击「展开全部转职数据」应展开考试/跳过步骤的转职面板",
        )
        self.assertIn("收起全部转职数据", page.inner_text('button[data-expand-exams]'))
        # 艾丝梅拉尔达 step 4（shot_1230 S4 考重装步兵）改为升级时，不得选到未拥有的「重装步兵」
        ex_radio_vals = page.evaluate("""() =>
          [...document.querySelectorAll('table.plan-matrix tbody.step-grp[data-key="4"] tr.step-alt input[data-f="pick"]')]
            .map(i => ({ val: i.value, need: i.dataset.need || "" }))
        """)
        self.assertTrue(ex_radio_vals, "考试步展开后应列出其他职业单选")
        self.assertTrue(
            all(x["val"] != "重装步兵" for x in ex_radio_vals if not x["need"]),
            f"考试步改为已有职业升级不得选到未拥有的考试目标职业: {ex_radio_vals}",
        )
        # 一键收起所有等级后，转职按钮状态应同步回「展开」
        page.click('button[data-expand-all]')
        page.wait_for_timeout(20)
        self.assertIn("展开全部转职数据", page.inner_text('button[data-expand-exams]'))
        self.assertEqual(page.locator("table.plan-matrix tbody.step-grp.is-open:not(.done)").count(), 0)
        # 勾选 .sd 显示已走步骤后，点击取消某历史步已完成时，.sd 必须保持勾选且确认框可见（P0-2）
        if sd_el:
            page.locator('.fullwrap input.sd').check()
            page.wait_for_timeout(20)
            first_done_chk = page.locator('table.plan-matrix tbody.step-grp.done input[data-f="done"]').first
            first_done_chk.click()
            page.wait_for_timeout(20)
            self.assertTrue(page.locator('.fullwrap input.sd').is_checked(), "取消历史步已完成时 .sd 不得重置丢失")
            self.assertTrue(
                page.locator('table.plan-matrix tbody.step-grp.done button[data-confirm-ok]').first.is_visible(),
                "取消已完成待确认按钮必须保持可见",
            )
            page.locator('table.plan-matrix tbody.step-grp.done button[data-confirm-cancel]').first.click()
            page.wait_for_timeout(20)
            page.locator('.fullwrap input.sd').uncheck()
        # 验证艾丝梅拉尔达 Lv28->29（shot_1230 S2，所有职业同分）不存在无用的提前考按钮
        self.assertEqual(
            page.locator('table.plan-matrix tbody.step-grp[data-key="2"] details.early-exam-fold').count(),
            0,
            "全职业同分的等级不应出现无用的提前考按钮",
        )
        page.click('button[data-expand-exams]')
        page.wait_for_timeout(20)
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => d.open = true)")
        es_steps_txt = page.inner_text("#view")
        self.assertIn("当前裸属性已超全部可考初级/中级保底线", es_steps_txt)
        self.assertIn("当前不练 32%", es_steps_txt)
        self.assertIn("格斗术 D→C（2 段）", es_steps_txt)
        # 点击切到「📈 推荐路线与能力」Section，验证艾丝梅拉尔达推荐路线与完整角色快照
        page.click('.plan-sec-bar button[data-plan-sec="route"]')
        page.wait_for_timeout(20)
        es_txt = page.inner_text("#view")
        self.assertIn("已有 飞鸵兵、斗士、士兵、天翼兵、骑甲鸵兵、平民", es_txt)
        self.assertIn("考试（到 重装步兵）（新职业", es_txt)
        snap_txt = page.inner_text('[data-char-snapshot="艾丝梅拉尔达"]')
        self.assertIn("Lv27", snap_txt)
        self.assertIn("怪力", snap_txt)
        self.assertIn("能力快照", snap_txt)
        self.assertIn("角色成长率", snap_txt)
        self.assertIn("55%", snap_txt)
        self.assertIn("335%", snap_txt)
        self.assertIn("技能等级", snap_txt)

        # 验证 #opts（职业选择）：移除 Lv35->45 额外影响列 + 明确标注转职保底/无转职保底 + 红绿着色 + 改去该级变化 + 核心属性速览 + 严格更优/同分口径
        page.click('#who button[data-who="michaela"]')
        page.click('#routeTabs a[data-v="opts"]')
        page.wait_for_timeout(20)
        opts_reflow_chk = page.evaluate("""() => {
          document.querySelectorAll('#view details.char').forEach(d => { d.open = true; });
          const tbl = document.querySelector('#view table.opts-tbl');
          if (!tbl) return null;
          const measure = () => [...tbl.querySelectorAll(':scope > thead > tr:first-child > th')].map(th => Math.round(th.getBoundingClientRect().width * 10) / 10);
          const before = measure();
          tbl.querySelectorAll('details').forEach(d => { d.open = true; });
          const after = measure();
          return { before, after };
        }""")
        self.assertIsNotNone(opts_reflow_chk)
        self.assertEqual(opts_reflow_chk["after"], opts_reflow_chk["before"], f"#opts 主表展开内部详情后不得重排: {opts_reflow_chk}")
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => d.open = true)")
        opts_txt = page.inner_text("#view")
        self.assertNotIn("→45 额外影响", opts_txt)
        self.assertNotIn("现在减它", opts_txt)
        self.assertIn("无转职保底", opts_txt)
        self.assertIn("已含转职保底口径", opts_txt)
        self.assertIn("核心属性最高选项速览", opts_txt)
        self.assertIn("改去该级变化", opts_txt)
        self.assertIn("严格更优", opts_txt)
        self.assertIn("Lv36前换职", opts_txt)
        self.assertGreater(page.locator("#view .sdiff.up, #view .sdiff.dn").count(), 0)
        # 同构契约校验（#opts）：与 #next / #plan 共用同一 examBenefit 数据与渲染模板（先验当前聚焦的米迦艾拉，再切伊欧/哥莱亚斯）
        opts_mi_exb = page.locator('#view [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="弓箭手"]').first
        self.assertEqual(opts_mi_exb.count(), 1, "#opts 应渲染米迦艾拉非本命弓箭手的同构 examBenefit 块")
        self.assertIn("速+1、技+2", opts_mi_exb.inner_text())
        self.assertIn("+15 分", opts_mi_exb.inner_text())
        page.click('#who button[data-who="io"]')
        page.wait_for_timeout(20)
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => { d.open = true; })")
        opts_io_exb = page.locator('#view [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="恶棍"]').first
        self.assertEqual(opts_io_exb.count(), 1, "#opts 应渲染伊欧非本命恶棍的同构 examBenefit 块")
        opts_io_exb_txt = opts_io_exb.inner_text()
        for kw in ("非本命·收益", "速+2", "+10 分"):
            self.assertIn(kw, opts_io_exb_txt, f"#opts 伊欧恶棍 examBenefit 缺少「{kw}」: {opts_io_exb_txt}")
        page.click('#who button[data-who="goliath"]')
        page.wait_for_timeout(20)
        page.evaluate("() => document.querySelectorAll('#view details').forEach(d => { d.open = true; })")
        opts_gol_exb = page.locator('#view [data-exam-benefit="1"][data-exam-role="non-native"][data-exam-cls="士兵"]').first
        self.assertEqual(opts_gol_exb.count(), 1, "#opts 应渲染哥莱亚斯非本命士兵的同构 examBenefit 块")
        self.assertIn("技+1、防+1、幸+1", opts_gol_exb.inner_text())
        self.assertIn("+11 分", opts_gol_exb.inner_text())

        # 努蒂奴：展示 力+速 之和排行 与「仅吃转职保底 · 不升级」方案；杨界：跳过/考试改用纯整数加权分（无 7.5 小数）
        page.click('#who button[data-who="nutino"]')
        page.wait_for_timeout(20)
        nu_opts_txt = page.inner_text("#view")
        self.assertIn("力+速 之和排行", nu_opts_txt)
        self.assertIn("仅吃转职保底 · 不升级", nu_opts_txt)
        page.click('#who button[data-who="yokai"]')
        page.wait_for_timeout(20)
        yk_opts_txt = page.inner_text("#view")
        self.assertNotIn("7.5 分", yk_opts_txt)
        self.assertIn("不考新职业", yk_opts_txt)

        # 6) 我的决定（#mine）：验证全员排序与确认计数（数据驱动自 routeProposals）、备注改动需显式点击确认键、Plan Mode 内联批注与持久化
        page.click('#who button[data-who=""]')
        page.click('#routeTabs a[data-v="mine"]')
        page.wait_for_selector('article[data-rp-char="努蒂奴"]')
        mine_chars = page.evaluate("""() => [...document.querySelectorAll('article[data-rp-char]')].map(el => el.dataset.rpChar)""")
        expected_mine = [pr["name"] for pr in self.route_data["routeProposals"]]
        self.assertEqual(mine_chars, expected_mine)
        mine_txt = page.inner_text("#view")
        self.assertIn("路线方案选择", mine_txt)
        n_conf = sum(1 for pr in self.route_data["routeProposals"] if pr.get("defaultPick"))
        self.assertIn(f"已确认 {n_conf}/{len(expected_mine)} 人", mine_txt)
        self.assertIn("个人决定（基于迪线乱数成长诊断）", mine_txt, "#mine 应展示基于乱数成长诊断的诺克裘拉个人决定")
        self.assertIn("魔 1→4、速 5→3、防 3→5", mine_txt, "#mine 应展示诺克裘拉权重变更记录")
        self.assertIn("Plan Mode 批注：已开启", mine_txt)
        # 修改备注草稿未点确认键前不会立即持久化，点击「✓ 确认保存选择」后才写入 localStorage
        page.fill('input[data-rpick-note="努蒂奴"]', "实机 S/L 8% 已通过")
        page.wait_for_selector('button[data-rpick-save="努蒂奴"]')
        stored_before = page.evaluate("""() => (JSON.parse(localStorage.getItem("route-state2") || "{}").routeNotes || {})["努蒂奴"] || "" """)
        self.assertEqual(stored_before, "", "未点击确认保存前不应直接写入备注")
        page.click('button[data-rpick-save="努蒂奴"]')
        page.wait_for_timeout(20)

        # Plan Mode 内联批注：打开法毕欧卡片批注、验证定位与版本号显示、输入并保存、刷新确认持久化
        page.click('button[data-cmt-open="char:法毕欧"]')
        page.wait_for_selector("#cmtDraftInput")
        page.fill("#cmtDraftInput", "法毕欧我要萨满精通，先留着 s2 方案")
        page.click("button[data-cmt-save]")
        page.wait_for_timeout(20)
        saved_txt = page.inner_text("#view")
        self.assertIn("法毕欧我要萨满精通", saved_txt)
        self.assertIn("#mine", saved_txt)
        self.assertIn("待处理 1", saved_txt)

        # 重新打开页面确认备注确认保存 + Plan Mode 批注均已保存在浏览器 localStorage
        page2 = ctx.new_page()
        page.close()
        page = page2
        on_err(page)
        page = self._goto_safe(ctx, page, f"{self.base_url}#mine", on_err)
        page.wait_for_selector('input[data-rpick-note="努蒂奴"]')
        self.assertEqual(page.input_value('input[data-rpick-note="努蒂奴"]'), "实机 S/L 8% 已通过")
        self.assertIn("法毕欧我要萨满精通", page.inner_text("#view"))

        # 展开批注清单抽屉验证展示与解决
        page.click("button[data-pm-drawer]")
        page.wait_for_timeout(20)
        self.assertIn("法毕欧（P1）", page.inner_text(".pm-drawer"))

        # 模拟旧快照遗留 localStorage（无 progShotKey 且杨界第 2 步考试被覆盖为诅咒师）-> 刷新后自动清理，不再误报「前面没有考到它」
        page.evaluate("""() => {
            const cur = JSON.parse(localStorage.getItem("route-state2") || "{}");
            delete cur.progShotKey;
            cur.prog = { ...(cur.prog || {}), "yokai:2": { choice: "诅咒师" } };
            localStorage.setItem("route-state2", JSON.stringify(cur));
        }""")
        page = self._goto_safe(ctx, page, f"{self.base_url}#next", on_err)
        page.wait_for_selector("#sec-next-alerts")
        self.assertNotIn("前面没有考到它", page.inner_text("#sec-next-alerts"), "旧快照错位覆盖应被自动清理")

        # 可选截图导出（供视觉验收）
        shot_dir = os.environ.get("FE_E2E_SCREENSHOT_DIR")
        if shot_dir:
            Path(shot_dir).mkdir(parents=True, exist_ok=True)
            for tab, fname in (
                ("next", "01_next.png"),
                ("meal", "02_affinity.png"),
                ("explore", "03_explore.png"),
                ("items", "04_items.png"),
                ("classes", "05_classes.png"),
                ("skills", "06_skills.png"),
                ("chars", "07_chars.png"),
                ("opts", "08_opts.png"),
            ):
                page.goto(f"{self.base_url}#{tab}", wait_until="domcontentloaded")
                page.wait_for_selector("#view > *")
                page.wait_for_timeout(200)
                page.screenshot(path=str(Path(shot_dir) / fname), full_page=False)

        self.assertEqual(page_errors, [])
        page.close()
        ctx.close()

    def test_unequal_level_comparisons_visibly_show_level_diff_and_extra_seeds(self):
        ctx, page = self._new_ctx_page(1200, 900)
        page_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        def on_err(pg):
            page_errors.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))

        # 1) #opts：展开卡片（不强制展开内部完整排列折叠），确认等级差与额外消耗乱数对应能力值直接可见，且无旧版武断判差文案
        page = self._goto_safe(ctx, page, f"{self.base_url}#opts", on_err)
        page.wait_for_selector("details.char")
        page.evaluate("() => document.querySelectorAll('details.char').forEach(d => d.open = true)")
        page.wait_for_timeout(40)
        opts_res = page.evaluate("""() => {
            const badges = [...document.querySelectorAll('#view [data-level-diff]')];
            const visibleBadges = badges.filter(el => el.offsetParent !== null);
            const seeds = [...document.querySelectorAll('#view [data-extra-seed]')];
            const visibleSeeds = seeds.filter(el => el.offsetParent !== null);
            const txt = document.querySelector('#view')?.innerText || '';
            return {
                badgeCount: visibleBadges.length,
                seedCount: visibleSeeds.length,
                hasOldVerdict: txt.includes('和现在路线比到目标级更差（同样多的乱数）'),
                hasPerLevelAvg: txt.includes('级均成长'),
            };
        }""")
        self.assertGreater(opts_res["badgeCount"], 0, "#opts 应直接显式展示等级差徽标")
        self.assertGreater(opts_res["seedCount"], 0, "#opts 升级数不同的对比应直接显式展示额外消耗乱数及能力值（不折起隐藏）")
        self.assertFalse(opts_res["hasOldVerdict"], "#opts 不应再出现旧版等级不同却武断标为更差的文案")
        self.assertFalse(opts_res["hasPerLevelAvg"], "#opts 不应出现级均拉平对比文案")

        # 2) #plan：点击「🎯 考试值不值与改考对比」Section，确认考试收益/多转中级对比里等级差与额外消耗乱数直接可见
        page = self._goto_safe(ctx, page, f"{self.base_url}#plan", on_err)
        page.wait_for_selector('.plan-sec-bar button[data-plan-sec="exam"]')
        page.click('.plan-sec-bar button[data-plan-sec="exam"]')
        page.wait_for_timeout(20)
        plan_res = page.evaluate("""() => {
            const visibleBadges = [...document.querySelectorAll('#view [data-level-diff]')].filter(el => el.offsetParent !== null);
            const visibleSeeds = [...document.querySelectorAll('#view [data-extra-seed]')].filter(el => el.offsetParent !== null);
            const txt = document.querySelector('#view')?.innerText || '';
            return { badgeCount: visibleBadges.length, seedCount: visibleSeeds.length, hasPerLevelAvg: txt.includes('级均成长') };
        }""")
        self.assertGreater(plan_res["badgeCount"], 0, "#plan 应直接显式展示等级差徽标")
        self.assertGreater(plan_res["seedCount"], 0, "#plan 应直接显式展示额外消耗乱数及对应能力值")
        self.assertFalse(plan_res["hasPerLevelAvg"], "#plan 不应出现级均拉平对比文案")

        # 3) #mine：确认边际收益中等级不同时直接可见等级差与额外消耗乱数
        page = self._goto_safe(ctx, page, f"{self.base_url}#mine", on_err)
        page.wait_for_selector(".rp-card")
        page.wait_for_timeout(20)
        mine_res = page.evaluate("""() => {
            const visibleBadges = [...document.querySelectorAll('#view [data-level-diff]')].filter(el => el.offsetParent !== null);
            const visibleSeeds = [...document.querySelectorAll('#view [data-extra-seed]')].filter(el => el.offsetParent !== null);
            const txt = document.querySelector('#view')?.innerText || '';
            return { badgeCount: visibleBadges.length, seedCount: visibleSeeds.length, hasPerLevelAvg: txt.includes('级均成长') };
        }""")
        self.assertGreater(mine_res["badgeCount"], 0, "#mine 应直接显式展示等级差徽标")
        self.assertGreater(mine_res["seedCount"], 0, "#mine 应直接显式展示额外消耗乱数及对应能力值")
        self.assertFalse(mine_res["hasPerLevelAvg"], "#mine 不应出现级均拉平对比文案")

        self.assertEqual(page_errors, [])
        page.close()
        ctx.close()

    def test_offline_pwa_and_mobile_app_experience(self):
        """验证真实 Chromium 下的 PWA 离线缓存、断网重载全站 7 大模块可用，以及 390px 手机端卡片流与底部导航栏。"""
        import json as _json
        # 1) 验证 PWA Manifest 规范（独立安装所需 id / start_url / standalone / any + maskable 图标 / shortcuts）
        manifest_path = OUT_DIR / "manifest.webmanifest"
        self.assertTrue(manifest_path.exists(), "缺少 out/manifest.webmanifest")
        m = _json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(m.get("display"), "standalone")
        self.assertEqual(m.get("start_url"), "./#next")
        self.assertEqual(m.get("scope"), "./")
        purposes = {(ic.get("sizes"), ic.get("purpose")) for ic in m.get("icons", [])}
        self.assertIn(("192x192", "any"), purposes)
        self.assertIn(("512x512", "any"), purposes)
        self.assertIn(("192x192", "maskable"), purposes)
        self.assertIn(("512x512", "maskable"), purposes)
        self.assertGreaterEqual(len(m.get("shortcuts", [])), 3)
        self.assertTrue((OUT_DIR / "sw.js").exists(), "缺少 out/sw.js")
        self.assertTrue((OUT_DIR / "sw-assets.js").exists(), "缺少 out/sw-assets.js")

        # 2) 在 390×844 手机视口打开根路径 /#next，等待 Service Worker 激活并完成全站 precache
        ctx, page = self._new_ctx_page(390, 844, allow_sw=True)
        page_errors = []
        console_errors = []
        page.on("pageerror", lambda err: page_errors.append(str(err)))
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

        root_url = f"http://127.0.0.1:{self.port}/#next"
        page = self._goto_safe(ctx, page, root_url)
        page.wait_for_selector('#sec-next-overview tr[data-next-row]')
        page.wait_for_function(
            """() => {
                const btn = document.getElementById('offlineBtn');
                return btn && btn.classList.contains('ok') && btn.textContent.includes('离线可用');
            }""",
            timeout=15000,
        )

        # 3) 验证移动端 App 壳层：底部导航栏可见、顶栏 #domains 隐藏、#next 总览转为零横滚垂直卡片
        mob_audit = page.evaluate("""() => {
            const tabbar = document.getElementById('mobTabbar');
            const domains = document.getElementById('domains');
            const tbl = document.querySelector('#sec-next-overview table.next-tbl');
            const thead = tbl ? tbl.querySelector('thead') : null;
            const rows = [...document.querySelectorAll('#sec-next-overview tr[data-next-row]')];
            const maxRowRight = Math.max(...rows.map(r => Math.ceil(r.getBoundingClientRect().right)));
            const tabHeights = [...tabbar.querySelectorAll('a, button')].map(el => Math.round(el.getBoundingClientRect().height));
            return {
                tabbarDisplay: getComputedStyle(tabbar).display,
                domainsDisplay: getComputedStyle(domains).display,
                theadDisplay: thead ? getComputedStyle(thead).display : '',
                tableOverflow: tbl ? tbl.scrollWidth - tbl.clientWidth : -1,
                docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                maxRowRight,
                rowCount: rows.length,
                minTabHeight: Math.min(...tabHeights),
            };
        }""")
        self.assertEqual(mob_audit["tabbarDisplay"], "grid", "手机端应展示底部 5 格导航栏")
        self.assertEqual(mob_audit["domainsDisplay"], "none", "手机端应隐藏顶部重复的一级导航以节省首屏空间")
        self.assertEqual(mob_audit["theadDisplay"], "none", "手机端 #next 总览表应转为卡片流（隐藏表头）")
        self.assertEqual(mob_audit["rowCount"], 11)
        self.assertLessEqual(mob_audit["tableOverflow"], 1, f"手机端 #next 卡片流不应横向溢出: {mob_audit}")
        self.assertLessEqual(mob_audit["docOverflow"], 1, f"手机端页面不应横向溢出: {mob_audit}")
        self.assertGreaterEqual(mob_audit["minTabHeight"], 44, "手机端底部导航触控目标高度应 >= 44px")

        # 4) 验证底部导航「图鉴」弹出条可切换至职业图鉴，再切回「路线」
        page.click("#mobCodexBtn")
        page.wait_for_selector("#mobCodexSheet:not([hidden])")
        page.click('#mobCodexSheet a[data-mob-codex="classes"]')
        page.wait_for_selector("#clsQuery")
        self.assertEqual(page.get_attribute('#mobTabbar [data-mob-tab="codex"]', "aria-current"), "true")
        page.click('#mobTabbar a[data-mob-tab="route"]')
        page.wait_for_selector('#sec-next-overview tr[data-next-row]')

        def _bind_off(pg):
            page_errors.clear()
            console_errors.clear()
            pg.on("pageerror", lambda err: page_errors.append(str(err)))
            pg.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)

        # 5) 真正切断网络（Chromium set_offline(True)）并全新导航重开 /#next！
        ctx.set_offline(True)
        offline_page = ctx.new_page()
        page.close()
        page = offline_page
        _bind_off(page)
        page = self._goto_safe(ctx, page, root_url, _bind_off)
        page.wait_for_selector('#sec-next-overview tr[data-next-row]')
        page.wait_for_function(
            """() => {
                const btn = document.getElementById('offlineBtn');
                return btn && btn.textContent.includes('离线模式');
            }""",
            timeout=10000,
        )
        self.assertEqual(page.locator('#sec-next-overview tr[data-next-row]').count(), 11, "断网刷新后 #next 应完整渲染全部 11 人")
        next_offline_txt = page.inner_text("#sec-next-overview")
        self.assertIn("米迦", next_offline_txt)
        self.assertIn("★ 迪", next_offline_txt)
        self.assertIn("哥莱", next_offline_txt)
        self.assertIn("诺克", next_offline_txt)
        self.assertIn("直升", next_offline_txt)
        self.assertIn("可换", next_offline_txt)
        self.assertIn("换职", next_offline_txt)

        # 6) 断网状态下点击离线面板与 Google Sheet 同步按钮均应优雅提示
        page.click("#offlineBtn")
        page.wait_for_selector("#offlinePanel:not([hidden])")
        panel_txt = page.inner_text("#offlinePanel")
        self.assertIn("离线状态", panel_txt)
        self.assertTrue(page.is_disabled("[data-offline-refresh]"), "断网时手动刷新缓存按钮应置灰禁用")
        page.click("[data-offline-close]")
        page.click("#syncBtn")
        page.wait_for_timeout(20)
        self.assertIn("离线模式", page.inner_text("#syncStatus"))

        # 7) 保持 100% 断网状态，验证全部 7 大模块 + 当前章节规划 + 离线观星 + 版本更新日志（含世界地图图片）均可离线访问且零横向溢出
        for tab_hash, expected_text in (
            ("plan", "迪托利希"),
            ("audit", "全程成长诊断"),
            ("stargaze", "离线观星算乱数"),
            ("meal", "迪托利希"),
            ("chapter", "白卵传说"),
            ("quests", "亡妹的饰品"),
            ("explore", "亚特拉山顶"),
            ("items", "雷电剑"),
            ("classes", "剑客"),
            ("skills", "技能"),
            ("chars", "迪托利希"),
            ("changelog", "版本更新日志"),
        ):
            page.evaluate(f"() => {{ location.hash = '#{tab_hash}'; }}")
            page.wait_for_timeout(200)
            res = page.evaluate("""() => ({
                txt: document.getElementById('view')?.innerText || '',
                overflow: document.documentElement.scrollWidth - window.innerWidth,
            })""")
            self.assertIn(expected_text, res["txt"], f"断网下 #{tab_hash} 应完整渲染「{expected_text}」")
            self.assertLessEqual(res["overflow"], 1, f"断网 390px 下 #{tab_hash} 发生横向溢出: {res['overflow']}px")

        # 7.2) 断网状态下验证 #changelog 搜索筛选与当前版本显示
        self.assertGreaterEqual(page.locator("#sec-chg-timeline .chg-item").count(), 5, "断网下 #changelog 应展示完整版本时间线")
        page.fill("#chgSearch", "侍道")
        page.wait_for_timeout(30)
        self.assertIn("侍道", page.inner_text("#sec-chg-timeline"))
        page.click("[data-chg-clear]")
        page.wait_for_timeout(30)

        # 7.5) 100% 断网状态实测 #stargaze：切换诺克裘拉（已转 Lv22 牧师）应直接推演未来乱数表；验证迪线第1部无野生马规则（努蒂奴战车兵无野马快捷项，伊欧战车兵独享罗西南）
        page.evaluate("() => { location.hash = '#stargaze'; }")
        page.wait_for_selector("#sec-stargaze")
        self.assertGreaterEqual(page.locator("#sec-sg-forecast tbody tr").count(), 10, "断网下默认角色应立刻推演出未来乱数表")
        page.click('button[data-sg-preset="诺克裘拉"]')
        page.wait_for_timeout(20)
        sg_n_txt = page.inner_text("#sec-stargaze")
        self.assertIn("牧师", sg_n_txt)
        noc_live_seed = str(next(c["curSeed"] for c in self.route_data["chars"] if c["name"] == "诺克裘拉"))
        self.assertEqual(page.input_value("[data-sg-seed-input]"), noc_live_seed)
        self.assertGreaterEqual(page.locator("#sec-sg-forecast tbody tr").count(), 10, "诺克裘拉已有种子，切换后应立即推演未来乱数表")
        # 迪线第1部无野生马（仅伊欧自带罗西南）：切努蒂奴 + 战车兵应展示不可用提示且无野马快捷按钮；切伊欧 + 战车兵应保留罗西南快捷按钮
        page.click('button[data-sg-preset="努蒂奴"]')
        page.wait_for_timeout(20)
        page.select_option("[data-sg-cur-cls]", "战车兵")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('[data-sg-mount-unavail="1"]').count(), 1, "努蒂奴战车兵在迪线第1部应展示无野生马提示")
        self.assertIn("迪线第1部无马", page.inner_text('[data-sg-mount-unavail="1"]'))
        self.assertEqual(page.locator('button[data-sg-quick-mount]').count(), 0, "努蒂奴战车兵在迪线第1部不得提供野生马快捷按钮")
        page.click('button[data-sg-preset="伊欧"]')
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('button[data-sg-quick-mount="RID_ロシナン"]').count(), 1, "伊欧为迪线第1部唯一例外，战车兵应保留罗西南快捷选配")
        self.assertEqual(page.locator('[data-sg-mount-unavail="1"]').count(), 0, "伊欧自带罗西南不应展示无野生马提示")

        # 7.6) 验证支持全部非阵容角色 + 任意职业 + 任意坐骑观星（搜索「救世主」命中「伊修玛尔」，切换天翼兵+暗飞马，单条观测坐骑生效 + 100% 断网 Web Worker 反推）
        page.fill("#sgCharQuery", "救世主")
        page.wait_for_timeout(20)
        self.assertIn("伊修玛尔", page.inner_text(".sg-search-hits"), "搜索「救世主」应快速命中全图鉴角色「伊修玛尔」")
        page.click('.sg-search-hits button[data-sg-preset="伊修玛尔"]')
        page.wait_for_timeout(20)
        page.select_option("[data-sg-cur-cls]", "天翼兵")
        page.wait_for_timeout(20)
        page.select_option("[data-sg-mount]", "RID_ダークペガサス")
        page.wait_for_timeout(20)
        self.assertIn("坐骑生效", page.inner_text(".sg-m-status"), "天翼兵配暗飞马应实时显示坐骑加成生效")
        page.select_option('[data-sg-obs-cls="0"]', "天翼兵")
        page.wait_for_timeout(20)
        self.assertEqual(page.locator('[data-sg-obs-mount="0"]').count(), 1, "骑乘职业观星行应展示单条坐骑选择器")
        # 勾选 HP / 力 / 速 三项观测并用区间 [500000, 520000) 离线验证真实 Web Worker 反推（100% 断网从 Service Worker 缓存加载 Worker 与核心逻辑）
        for chip in ("0:0", "0:1", "0:3"):
            page.click(f'button[data-sg-chip="{chip}"]')
        page.wait_for_timeout(20)
        self.assertIn("已选 3 项：HP 力 速", page.inner_text("#sec-sg-solve"))
        page.click("details.sg-adv-range summary")
        page.fill("[data-sg-range-start]", "500000")
        page.fill("[data-sg-range-end]", "520000")
        page.click("[data-sg-solve-full]")
        page.wait_for_function(
            """() => {
                const box = document.querySelector('[data-sg-solver-box]');
                return box && box.textContent.includes('扫描完成');
            }""",
            timeout=15000,
        )
        self.assertGreaterEqual(page.locator("[data-sg-hits] .sg-hit-row").count(), 1, "断网 Web Worker 应命中至少 1 个候选种子")

        # 回到阵容内角色「迪托利希」验证「全 86 职业最优」对比模式与「保存到离线同步包」
        page.click('button[data-sg-preset="迪托利希"]')
        page.wait_for_timeout(20)
        page.click('button[data-sg-cmp-mode="all"]')
        page.wait_for_timeout(20)
        self.assertIn("86 职业", page.inner_text("#sec-sg-forecast"), "切到全86职业对比模式后应覆盖全部职业池")
        self.assertLessEqual(
            page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth"),
            1,
            "全86职业对比模式下 390px 不应横向溢出",
        )
        page.click("[data-sg-save-local]")
        page.wait_for_timeout(20)
        self.assertIn("待同步 1", page.inner_text("#offlineBtn"), "保存离线观星记录后顶部按钮应实时显示待同步数")

        # 打开离线同步中心，验证同步报告预览 + JSON 备份合并导入（含手动改转职与探索点位）
        page.click("[data-sg-open-sync]")
        page.wait_for_selector("#offlineSyncSec")
        page.click("[data-sync-preview-toggle]")
        page.wait_for_selector("[data-sync-preview-ta]")
        md_val = page.input_value("[data-sync-preview-ta]")
        self.assertIn("离线进度同步包", md_val)
        self.assertIn("迪托利希", md_val)
        self.assertIn("离线观星记录与 31 位种子", md_val)

        page.click("[data-sync-import-toggle]")
        page.wait_for_selector("[data-sync-import-ta]")
        # 同时注入一条与线上 defaultDone: true 完全一致的伪待同步项（para:para_05_anna），验证自动消解不产生幽灵「待同步」
        page.fill(
            "[data-sync-import-ta]",
            '{"schemaVersion":1,"data":{"chapterDone":{"para:para_05_anna":true},"exploreVisited":{"spot_test_1":true},"stargazeSaved":{"哥莱亚斯":{"level":20,"curClass":"重装步兵","seed":7654321,"seedAfter":7654321,"observations":[]}}}}',
        )
        page.click('[data-sync-import-apply="merge"]')
        page.wait_for_timeout(30)
        sync_txt = " ".join(page.inner_text("#offlineSyncSec").split())
        self.assertIn("观星种子 2", sync_txt)
        self.assertIn("探索采集 1", sync_txt)
        self.assertNotIn("章节清单", sync_txt, "与线上 defaultDone 一致的章节勾选应自动消解，不计入伪待同步")
        self.assertIn("待同步 3", page.inner_text("#offlineBtn"))

        # 验证「🛡 待同步明细与安全盘」(#syncSafetyPanel)：逐条展示清晰标题、两步防误触单条撤销、一键 🎯 定位跳转
        self.assertEqual(page.locator('#syncSafetyPanel[data-sync-safety="active"] .sync-item-row').count(), 3)
        safety_txt = page.inner_text("#syncSafetyPanel")
        self.assertIn("迪托利希", safety_txt)
        self.assertIn("哥莱亚斯", safety_txt)
        self.assertIn("spot_test_1", safety_txt)
        page.click('[data-sync-revert-ask="spot:spot_test_1"]')
        page.wait_for_selector("[data-sync-revert-ok]")
        page.click("[data-sync-revert-ok]")
        page.wait_for_timeout(30)
        self.assertEqual(page.locator('#syncSafetyPanel[data-sync-safety="active"] .sync-item-row').count(), 2)
        self.assertIn("待同步 2", page.inner_text("#offlineBtn"), "单条撤销后待同步计数应精准从 3 减为 2")
        # 验证多用户档案隔离（#profileBar）：新建「玩家B」切入后待同步归 0，切回 default 仍完整保留 2 项，最后删除测试档案
        page.wait_for_selector("#profileBar")
        page.click("[data-profile-add-toggle]")
        page.fill("[data-profile-new-name]", "玩家B")
        page.click("[data-profile-add-ok]")
        page.wait_for_timeout(30)
        self.assertEqual(page.locator("#profileBar").get_attribute("data-active-profile"), "玩家b")
        self.assertEqual(page.locator('#syncSafetyPanel[data-sync-safety="clean"]').count(), 1, "新建用户档案应与主档严格隔离（0 待同步）")
        page.click('[data-profile-del="玩家b"]')
        page.wait_for_timeout(30)
        self.assertEqual(page.locator("#profileBar").get_attribute("data-active-profile"), "default")
        self.assertEqual(page.locator('#syncSafetyPanel[data-sync-safety="active"] .sync-item-row').count(), 2, "删档切回主档后原有 2 项待同步应毫发无损")
        # 点击第一条的「🎯 定位」按钮，应自动关闭面板并定位到对应页面
        page.click('[data-sync-jump="0"]')
        page.wait_for_timeout(40)
        self.assertTrue(page.evaluate("() => document.getElementById('offlinePanel')?.hidden === true"))
        self.assertTrue(page.evaluate("() => location.hash.startsWith('#stargaze')"))

        # 8) 恢复网络，确认状态自动切回「离线可用」，点击「立即更新离线缓存」按单文件 SHA-256 指纹增量校验复用（0 个文件需重新下载），
        #    并模拟离线切换新版（fe-fw-pending-update: v旧 → v新）验证顶部 #updateBanner 与 #changelog 模块指纹条及更新记录
        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        page.wait_for_function(
            """() => {
                const btn = document.getElementById('offlineBtn');
                return btn && btn.textContent.includes('离线可用');
            }""",
            timeout=10000,
        )
        chg_data = _json.loads((OUT_DIR / "data" / "changelog.json").read_text(encoding="utf-8"))
        cur_ver = chg_data["currentVersion"]
        old_ver = chg_data["entries"][2]["version"]
        self.assertRegex(cur_ver, r"^\d+\.\d+\.\d+$", f"当前版本号应为标准 SemVer: {cur_ver}")
        self.assertRegex(old_ver, r"^\d+\.\d+\.\d+$", f"历史版本号应为标准 SemVer: {old_ver}")
        self.assertIn(f"v{cur_ver}", page.inner_text("#versionBtn"), "顶部版本徽章应显示 SemVer 版本号")
        page.click("#offlineBtn")
        page.wait_for_selector("[data-offline-refresh]:not([disabled])")
        page.click("[data-offline-refresh]")
        page.wait_for_function(
            f"""() => {{
                const fb = document.querySelector('#offlinePanel .offline-panel-fb');
                return fb && fb.textContent.includes('v{cur_ver}');
            }}""",
            timeout=15000,
        )
        refresh_fb = page.inner_text("#offlinePanel .offline-panel-fb")
        self.assertTrue(
            ("0 个文件需重新下载" in refresh_fb) or ("直接复用" in refresh_fb),
            f"增量刷新离线缓存应原地复用未变更本地缓存而非全量重拉: {refresh_fb}",
        )
        page.click("[data-offline-close]")

        # 模拟用户点击「立即切换新版」后从 old_ver 重载到 cur_ver（同源 hash 跳转不触发重载，必须真实 reload）
        page.evaluate(
            f"""() => {{
                localStorage.setItem('fe-fw-pending-update', JSON.stringify({{
                    fromVersion: '{old_ver}',
                    fromSwVersion: '',
                    trigger: 'apply_update',
                    at: new Date().toISOString()
                }}));
            }}"""
        )
        page.reload(wait_until="load")
        page.wait_for_selector("#updateBanner:not([hidden])")
        banner_txt = page.inner_text("#updateBanner")
        self.assertIn(f"v{old_ver} → v{cur_ver}", banner_txt, f"#updateBanner 应明确显示版本变化: {banner_txt}")
        self.assertIn("新增 2 个版本变化", banner_txt)
        self.assertIn(chg_data["entries"][0]["title"], banner_txt)
        # 点击横幅直达 #changelog，验证「数据模块指纹与增量离线缓存」、「最近一次版本更新变化」与「本机离线更新记录」完整展示且 390px 零横向溢出
        page.click('[data-upd-goto-changelog]')
        page.wait_for_selector("#sec-chg-recent")
        self.assertEqual(page.locator("#sec-chg-modules .chg-mod-chip").count(), 7, "#changelog 应展示全部 7 大数据模块指纹卡片")
        chg_page_txt = page.inner_text("#view")
        self.assertIn(f"v{old_ver} → v{cur_ver}", chg_page_txt)
        self.assertIn("规划与建议变化", chg_page_txt, "#changelog 应直接展示逐版规划与建议变化明细")
        self.assertGreaterEqual(page.locator('#sec-chg-timeline [data-chg-plan-box="1"]').count(), 3, "版本时间线应渲染多个版本的规划与建议变化卡片")
        self.assertGreaterEqual(page.locator("#sec-chg-history tbody tr").count(), 2, "本机离线更新记录应包含刷新与切换新版两条记录")
        self.assertLessEqual(
            page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth"),
            1,
            "390px 下 #changelog（含模块指纹与更新记录表）不应横向溢出",
        )

        self.assertEqual(page_errors, [], f"离线/移动端 E2E 出现 pageerror: {page_errors}")
        self.assertEqual(console_errors, [], f"离线/移动端 E2E 出现 console.error: {console_errors}")
        page.close()
        ctx.close()

        # 9) 验证桌面端隐藏移动底栏、iOS Safari 展示「安装 App」入口与添加到主屏幕指引
        ios_ctx = self.browser.new_context(
            viewport={"width": 390, "height": 844},
            service_workers="block",
            reduced_motion="reduce",
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        )
        ios_ctx.route("**/*fonts.g*/*", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
        ios_page = ios_ctx.new_page()
        ios_page = self._goto_safe(ios_ctx, ios_page, root_url)
        ios_page.wait_for_selector("#installAppBtn:not([hidden])")
        ios_page.click("#installAppBtn")
        ios_page.wait_for_selector("#offlinePanel:not([hidden])")
        self.assertIn("添加到主屏幕", ios_page.inner_text("#offlinePanel"))
        ios_page.close()
        ios_ctx.close()

        desk_ctx, desk_page = self._new_ctx_page(1200, 900)
        desk_page = self._goto_safe(desk_ctx, desk_page, root_url)
        desk_page.wait_for_selector("#mobTabbar", state="attached")
        desk_check = desk_page.evaluate("""() => ({
            tabbar: getComputedStyle(document.getElementById('mobTabbar')).display,
            domains: getComputedStyle(document.getElementById('domains')).display,
        })""")
        self.assertEqual(desk_check["tabbar"], "none", "桌面端应隐藏移动底部导航栏")
        self.assertNotEqual(desk_check["domains"], "none", "桌面端应显示顶部模块导航")
        desk_page.close()
        desk_ctx.close()

        # 10) 端到端回归：版本更新后「语义去重」——与服务端相同/已吸收的改动自动去重，仅保留服务端尚无的本地改动
        reset_ctx, reset_page = self._new_ctx_page(1200, 900)
        reset_ctx.add_init_script(
            """(() => {
                if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
                if (sessionStorage.getItem('__seeded_old_snap')) return;
                sessionStorage.setItem('__seeded_old_snap', '1');
                localStorage.setItem('route-state2', JSON.stringify({
                    progShotKey: 'shot_1222',
                    exploreShotKey: '2026-12-22:oldhash000',
                    prog: { 'dietrich-1': { done: true } },
                    info: { 'yokai': { level: 26, curClass: '牧师', owned: ['平民', '牧师', '重装步兵'], skills: { '杖术': 'S' } } },
                    stargazeSaved: { '法毕欧': { level: 23, seed: 40235901, seedAfter: 29944871, observations: [{ lv: 23 }] } },
                    chapterDone: { 'quest:q_olympia_2': true, 'node:ch9_dagsion': true },
                    questDone: { 'SQID_オリンピア交渉2': true, 'SQID_ジェスター交渉1': true },
                    exploreVisited: { '14024': true },
                    routePicks: {},
                    planComments: [
                        { id: 'cmt-survive-1', targetLabel: '测试批注', viewHash: '#plan', text: '新版本去重不应误删未处理批注', resolved: false }
                    ],
                }));
            })();"""
        )
        reset_page = self._goto_safe(reset_ctx, reset_page, f"{self.base_url}#chapter")
        reset_page.wait_for_selector("#sec-chapter-text")
        dedup_after = reset_page.evaluate("""() => JSON.parse(localStorage.getItem('route-state2') || '{}')""")
        self.assertEqual(dedup_after.get("progShotKey"), "shot_1230", "首屏直开 #chapter 应后台完成 route 去重并推进 progShotKey 至 shot_1230")
        self.assertRegex(str(dedup_after.get("exploreShotKey") or ""), r"^2026-12-27:[0-9a-f]{10}$")
        self.assertEqual(dedup_after.get("prog"), {}, "无种子锚点且角色已推进的旧 prog 应安全剔除")
        self.assertEqual(dedup_after.get("stargazeSaved"), {}, "已被服务端推进吸收的观星记录应去重")
        # 杨界 info 中落后的 level=26 与已一致的 curClass/owned 被去重，但服务端尚未包含的 杖术=S 完整保留！
        self.assertIn("yokai", dedup_after.get("info") or {}, "服务端尚无的本地技能改动应保留在 info 中")
        self.assertEqual((dedup_after.get("info") or {})["yokai"].get("skills", {}).get("杖术"), "S")
        # 章节/支线/探索：服务端已完成的 q_olympia_2 / オリンピア交渉2 去重，服务端尚未完成的 ch9_dagsion / ジェスター交渉1 / 14024 完整保留！
        self.assertEqual(dedup_after.get("chapterDone"), {"node:ch9_dagsion": True}, "chapterDone 应去重已同步项并保留服务端尚无项")
        self.assertEqual(dedup_after.get("questDone"), {"SQID_ジェスター交渉1": True}, "questDone 应去重已同步项并保留服务端尚无项")
        self.assertEqual(dedup_after.get("exploreVisited"), {"14024": True}, "exploreVisited 应保留服务端尚未标记的采集点")
        self.assertEqual(len(dedup_after.get("planComments") or []), 1, "未处理批注应完整保留")
        reset_page.click("#offlineBtn")
        reset_page.wait_for_selector('#offlinePanel [data-snapshot-reset-notice="1"]')
        notice_txt = reset_page.inner_text('#offlinePanel [data-snapshot-reset-notice="1"]')
        self.assertIn("版本更新去重", notice_txt)
        self.assertIn("保留服务端尚未包含", notice_txt)
        reset_page.click("[data-offline-close]")
        reset_page.close()
        reset_ctx.close()

        # 11) 真实双标签页 E2E：多标签页跨档案隔离（互不污染）、同档案实时同步、无冲突三路合并、并发同项冲突检测与一键解决
        mt_ctx, tab_a = self._new_ctx_page(1200, 900)
        tab_a = self._goto_safe(mt_ctx, tab_a, f"{self.base_url}#chapter")
        tab_a.wait_for_selector("#sec-chapter-text")
        tab_b = mt_ctx.new_page()
        tab_b = self._goto_safe(mt_ctx, tab_b, f"{self.base_url}#chapter")
        tab_b.wait_for_selector("#sec-chapter-text")

        # 11.1 同档案（default）实时同步：Tab A 勾选「quest:q_god_food」，Tab B 无需刷新立即同步为已勾选且顶部待同步计数一致
        cb_sel = 'input[data-chp-done="quest:q_god_food"]'
        tab_a.locator(cb_sel).first.check()
        tab_b.wait_for_function(
            f"() => {{ const el = document.querySelector({cb_sel!r}); return Boolean(el && el.checked); }}",
            timeout=5000,
        )
        self.assertIn("待同步 1", tab_b.inner_text("#offlineBtn"), "Tab B 应实时同步 Tab A 的勾选并更新待同步计数")

        # 11.2 跨档案完全隔离（互不污染）：Tab B 创建并切到「二周目」档案后修改另一任务，Tab A 保持在 default 不受任何污染
        tab_b.click("#offlineBtn")
        tab_b.wait_for_selector("[data-profile-add-toggle]")
        tab_b.click("[data-profile-add-toggle]")
        tab_b.fill("[data-profile-new-name]", "二周目")
        tab_b.click("[data-profile-add-ok]")
        tab_b.wait_for_selector('#profileBar[data-active-profile="二周目"]')
        tab_b.click("[data-offline-close]")
        # 在「二周目」中勾选 quest:q_sister_acc（default 中未勾），且 quest:q_god_food 在二周目应为未勾
        self.assertFalse(tab_b.locator(cb_sel).first.is_checked(), "新档案「二周目」不应继承或污染主档勾选")
        tab_b.locator('input[data-chp-done="quest:q_sister_acc"]').first.check()
        tab_b.wait_for_function("() => document.getElementById('offlineBtn').textContent.includes('待同步 1')", timeout=5000)
        # Tab A 仍在 default：既保留 q_god_food，也绝不被「二周目」的 q_sister_acc 污染
        self.assertTrue(tab_a.locator(cb_sel).first.is_checked(), "Tab A 主档原勾选绝不能被 Tab B 切档案操作抹掉")
        self.assertFalse(tab_a.locator('input[data-chp-done="quest:q_sister_acc"]').first.is_checked(), "Tab B 新档案改动绝不能污染 Tab A 主档")

        # 11.3 切回同一档案（default）后模拟真实并发写（同基线 rev 下两页修改不同字段 vs 修改同一字段）
        tab_b.click("#offlineBtn")
        tab_b.select_option("[data-profile-select]", "default")
        tab_b.wait_for_selector('#profileBar[data-active-profile="default"]')
        tab_b.click("[data-offline-close]")
        self.assertTrue(tab_b.locator(cb_sel).first.is_checked(), "Tab B 切回 default 后应完整恢复主档数据")

        # 模拟并发竞态：把磁盘上 default 的 rev 往前推进 1 个版本（相当于另一标签页刚刚先落盘），
        # 同时写入一个非冲突项（node:ch9_dada=true）和一个冲突项（quest:q_sister_acc=true），
        # 然后在 Tab B 上点击勾选 quest:q_sister_acc=true（同值收敛）与取消勾选 quest:q_god_food（冲突：远端改为 false vs 本页操作）
        tab_b.evaluate(
            """() => {
                const k = 'fe-fw-profile-data-v2:default';
                const env = JSON.parse(localStorage.getItem(k));
                env.rev = (env.rev || 1) + 1;
                env.writerTabId = 'tab_simulated_peer';
                env.data.chapterDone = { ...(env.data.chapterDone || {}), 'node:ch9_dada': true, 'quest:q_god_food': true, 'node:ch9_dagsion': true };
                env.data.prog = { ...(env.data.prog || {}), 'dietrich-1': { choice: '斗士' } };
                localStorage.setItem(k, JSON.stringify(env));
            }"""
        )
        # 此时 Tab B 内存 syncedRev 落后于磁盘 rev，再由 Tab B 并发修改同一项 node:ch9_dagsion（先标 false 或通过改选同字段冲突）
        # 我们先在 Tab B 触发一次非冲突勾选（quest:q_olympia_3），验证远端 node:ch9_dada 与本页 quest:q_olympia_3 无损合并、零冲突
        tab_b.locator('input[data-chp-done="quest:q_olympia_3"]').first.check()
        merged_after = tab_b.evaluate("""() => JSON.parse(localStorage.getItem('fe-fw-profile-data-v2:default')).data.chapterDone""")
        self.assertTrue(merged_after.get("node:ch9_dada"), "三路合并必须保留另一标签页并发写入的 node:ch9_dada（严禁覆盖丢失）")
        self.assertTrue(merged_after.get("quest:q_olympia_3"), "三路合并必须保留本页写入的 quest:q_olympia_3")

        # 11.4 真实并发冲突检测 + 顶部警告 + 面板对比展示 + 一键解决并跨标签页收敛
        # 让磁盘上的 rev 模拟另一标签页先把 quest:q_god_food 改成了取消（从 true 删掉），同时 Tab B 在未收到前改了同一键或另一键不同值：
        # 基准此时为 quest:q_sister_acc 未设；磁盘远端将 quest:q_sister_acc 设为 false，Tab B 将 quest:q_sister_acc 设为 true -> 必检出冲突！
        tab_b.evaluate(
            """() => {
                const k = 'fe-fw-profile-data-v2:default';
                const env = JSON.parse(localStorage.getItem(k));
                env.rev = (env.rev || 1) + 1;
                env.writerTabId = 'tab_simulated_conflict_peer';
                env.data.chapterDone = { ...(env.data.chapterDone || {}), 'quest:q_sister_acc': false };
                localStorage.setItem(k, JSON.stringify(env));
            }"""
        )
        tab_b.locator('input[data-chp-done="quest:q_sister_acc"]').first.check()
        tab_b.wait_for_function("() => document.getElementById('offlineBtn').textContent.includes('冲突 1')", timeout=5000)
        tab_b.click("#offlineBtn")
        tab_b.wait_for_selector('#tabConflictPanel[data-tab-conflicts="1"]')
        cf_txt = tab_b.inner_text("#tabConflictPanel")
        self.assertIn("quest:q_sister_acc", cf_txt)
        self.assertIn("本页", cf_txt)
        self.assertIn("另一标签页", cf_txt)
        # 一键点击「↻ 采用另一标签页」解决冲突 -> 冲突清零、quest:q_sister_acc 收敛为未勾选并同步回 Tab A
        tab_b.click('[data-conflict-resolve="remote"]')
        tab_b.wait_for_function("() => !document.getElementById('tabConflictPanel')", timeout=5000)
        self.assertNotIn("冲突", tab_b.inner_text("#offlineBtn"))
        tab_a.wait_for_function(
            "() => { const el = document.querySelector('input[data-chp-done=\"quest:q_olympia_3\"]'); return Boolean(el && el.checked); }",
            timeout=5000,
        )
        self.assertFalse(tab_a.locator('input[data-chp-done="quest:q_sister_acc"]').first.is_checked(), "冲突解决后 Tab A 应同步收敛为最终选定值")

        tab_b.close()
        tab_a.close()
        mt_ctx.close()

    def test_pwa_two_version_upgrade_displays_accurate_semver(self):
        """TDD 端到端回归：真实两版本 (v1 -> v2) Service Worker 升级与 GitHub Pages CDN max-age=600 场景，
        验证所有更新路径下全站版本号（#versionBtn / #foot / #offlinePanel / #changelog / #updateBanner）绝不显示更新前旧版本号。"""
        import hashlib as _hashlib
        import http.server as _http_server
        import json as _json
        import shutil as _shutil
        import tempfile as _tempfile
        import threading as _threading
        import urllib.parse as _urlparse

        def _make_version_dir(base_out: Path, dst: Path, semver: str, build_tag: str, shot_key: str, entries: list, js_marker: str, mtime_shift: int = 0):
            _shutil.copytree(
                base_out,
                dst,
                ignore=_shutil.ignore_patterns(
                    "bundle_data.js",
                    "page_data.json",
                    "fefw.db",
                    "build_telemetry.json",
                    "perf_ledger.jsonl",
                    "turn_telemetry.jsonl",
                    "build_history.tsv",
                ),
            )
            app_p = dst / "js" / "app.js"
            app_p.write_text(f"window.__FE_TEST_BUILD__ = { _json.dumps(js_marker) };\n" + app_p.read_text(encoding="utf-8"), encoding="utf-8")

            m_path = dst / "data" / "manifest.json"
            c_path = dst / "data" / "changelog.json"
            m = _json.loads(m_path.read_text(encoding="utf-8"))
            c = _json.loads(c_path.read_text(encoding="utf-8"))
            m["version"] = semver
            m["shotKey"] = shot_key
            m["builtAt"] = f"2026-12-27 08:00 UTC ({semver})"
            m["latestTitle"] = entries[0]["title"]
            m["recentChangelog"] = entries
            c["currentVersion"] = semver
            c["shotKey"] = shot_key
            c["builtAt"] = m["builtAt"]
            c["latestTitle"] = entries[0]["title"]
            c["entries"] = entries
            c_raw = _json.dumps(c, ensure_ascii=False, separators=(",", ":"))
            c_path.write_text(c_raw, encoding="utf-8")
            m["modules"]["changelog"]["hash"] = _hashlib.sha256(c_raw.encode("utf-8")).hexdigest()[:12]
            m["modules"]["changelog"]["bytes"] = len(c_raw.encode("utf-8"))
            m["modules"]["changelog"]["latestVersion"] = semver
            m_raw = _json.dumps(m, ensure_ascii=False, separators=(",", ":"))
            m_path.write_text(m_raw, encoding="utf-8")

            swa_path = dst / "sw-assets.js"
            swa_txt = swa_path.read_text(encoding="utf-8")
            swa = _json.loads(swa_txt[swa_txt.index("{") : swa_txt.rindex("}") + 1])
            sw_ver = f"{semver}+{build_tag}"
            swa["version"] = sw_ver
            swa["semver"] = semver
            swa["builtAt"] = m["builtAt"]
            mutated_rels = {"./js/app.js", "./data/manifest.json", "./data/changelog.json"}
            for rel in [*swa["staticAssets"], *swa["dataAssets"]]:
                if rel == "./":
                    continue
                if rel not in mutated_rels and rel in swa["assetHashes"] and rel in swa["assetSizes"]:
                    continue
                fp = dst / rel[2:]
                if fp.is_file():
                    raw = fp.read_bytes()
                    swa["assetHashes"][rel] = _hashlib.sha256(raw).hexdigest()[:12]
                    swa["assetSizes"][rel] = len(raw)
            if "./index.html" in swa["assetHashes"]:
                swa["assetHashes"]["./"] = swa["assetHashes"]["./index.html"]
                swa["assetSizes"]["./"] = swa["assetSizes"]["./index.html"]
            swa_path.write_text(
                "/* Auto-generated test sw-assets */\nself.__FE_SW_MANIFEST__ = "
                + _json.dumps(swa, ensure_ascii=False)
                + ";\n",
                encoding="utf-8",
            )
            sw_path = dst / "sw.js"
            sw_lines = sw_path.read_text(encoding="utf-8").splitlines()
            if sw_lines and sw_lines[0].startswith("/* FE-SW-VERSION:"):
                sw_lines = sw_lines[1:]
            sw_path.write_text(f"/* FE-SW-VERSION: {sw_ver} | commit:{build_tag[:7]} */\n" + "\n".join(sw_lines) + "\n", encoding="utf-8")
            if mtime_shift:
                for p in dst.rglob("*"):
                    if p.is_file():
                        st_info = p.stat()
                        os.utime(p, (st_info.st_atime + mtime_shift, st_info.st_mtime + mtime_shift))

        v1_entries = [
            {"version": "1.65.0", "commit": "3a17b66", "date": "2026-12-27", "category": "快照与进度", "title": "Release 1.65.0", "planChanges": [], "ruleChanges": [], "decisions": []},
            {"version": "1.64.0", "commit": "98370d1", "date": "2026-12-26", "category": "图鉴与数据", "title": "Release 1.64.0", "planChanges": [], "ruleChanges": [], "decisions": []},
        ]
        v2_entries = [
            {"version": "1.66.0", "commit": "ee4b4f3", "date": "2026-12-27", "category": "路线规划", "title": "Release 1.66.0 新版更新", "planChanges": [], "ruleChanges": [], "decisions": []},
            *v1_entries,
        ]

        with _tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            v1_dir = td_path / "v1"
            v2_dir = td_path / "v2"
            # 刻意仅变更 js/app.js + manifest.json + changelog.json + sw-assets.js + sw.js（不改 route.json），
            # 覆盖「非当前 Tab 数据模块更新 / 纯前端更新」场景！
            _make_version_dir(OUT_DIR, v1_dir, "1.65.0", "1111111111", "shot_1227", v1_entries, "build-v165", mtime_shift=0)
            _make_version_dir(OUT_DIR, v2_dir, "1.66.0", "2222222222", "shot_1227b", v2_entries, "build-v166", mtime_shift=60)

            srv_state = {"dir": v1_dir, "stale_cdn_plain_meta": False}

            class _VersionedPagesHandler(_http_server.SimpleHTTPRequestHandler):
                def __init__(self, *args, **kwargs):
                    super().__init__(*args, directory=str(srv_state["dir"]), **kwargs)

                def translate_path(self, path):
                    parsed = _urlparse.urlsplit(path)
                    # 模拟 GitHub Pages Fastly CDN：无 ?v= 缓存穿透参数访问 manifest/changelog 时返回旧边缘缓存 v1.65.0，
                    # 带 ?v= 参数时穿透至源站返回最新 v1.66.0
                    if (
                        srv_state["stale_cdn_plain_meta"]
                        and parsed.path in ("/data/manifest.json", "/data/changelog.json")
                        and "v=" not in parsed.query
                    ):
                        return str(v1_dir / parsed.path.lstrip("/"))
                    return super().translate_path(path)

                def end_headers(self):
                    # 与真实 GitHub Pages 一致发送 Cache-Control: max-age=600
                    self.send_header("Cache-Control", "max-age=600")
                    super().end_headers()

                def log_message(self, fmt, *args):
                    return

            srv = _http_server.ThreadingHTTPServer(("127.0.0.1", 0), _VersionedPagesHandler)
            port = srv.server_address[1]
            t = _threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            base_url = f"http://127.0.0.1:{port}/"

            def _read_all_version_surfaces(pg):
                return pg.evaluate(
                    """() => {
                        const vb = document.getElementById('versionBtn');
                        const ub = document.getElementById('offlineUpdateBtn');
                        const ft = document.getElementById('foot');
                        const bn = document.getElementById('updateBanner');
                        const pm = document.querySelector('#offlinePanel .offline-panel-meta');
                        const chgVer = document.querySelector('[data-chg-cur-ver]');
                        return {
                            buildMarker: window.__FE_TEST_BUILD__ || '',
                            versionBtn: vb ? vb.textContent.trim() : '',
                            updateBtnHidden: !ub || ub.hidden,
                            updateBtn: ub && !ub.hidden ? ub.textContent.trim() : '',
                            foot: ft ? ft.textContent.trim() : '',
                            bannerHidden: !bn || bn.hidden,
                            banner: bn && !bn.hidden ? bn.textContent.replace(/\\s+/g, ' ').trim() : '',
                            panelMeta: pm ? pm.textContent.replace(/\\s+/g, ' ').trim() : '',
                            chgCurVer: chgVer ? chgVer.textContent.trim() : '',
                        };
                    }"""
                )

            def _wait_sw_ready_and_controlled(pg):
                pg.wait_for_function(
                    """() => {
                        const btn = document.getElementById('offlineBtn');
                        return navigator.serviceWorker && navigator.serviceWorker.controller
                            && btn && btn.textContent.includes('离线可用');
                    }""",
                    timeout=20000,
                )

            try:
                # ===== 路径 1：停留在 v1.65.0 页面 -> 部署 v1.66.0（不改 route.json）-> 点击「↻ 立即更新离线缓存」 =====
                ctx1 = self.browser.new_context(viewport={"width": 390, "height": 844}, service_workers="allow", reduced_motion="reduce")
                ctx1.route("**/*fonts.g*/*", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
                p1 = ctx1.new_page()
                p1.goto(base_url + "#next", wait_until="load", timeout=20000)
                p1.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.ready", timeout=15000)
                p1.reload(wait_until="load")
                _wait_sw_ready_and_controlled(p1)
                init1 = _read_all_version_surfaces(p1)
                self.assertEqual(init1["versionBtn"], "v1.65.0")
                self.assertIn("版本 v1.65.0", init1["foot"])
                self.assertEqual(init1["buildMarker"], "build-v165")

                # 部署 v1.66.0 后点击「立即更新离线缓存」
                srv_state["dir"] = v2_dir
                p1.click("#offlineBtn")
                p1.wait_for_selector("[data-offline-refresh]:not([disabled])")
                p1.click("[data-offline-refresh]")
                # 应自动等待新 SW 安装并切换激活至 v1.66.0（新 JS + 新版本全站一致），页脚与页面绝不停留在 v1.65.0
                p1.wait_for_function(
                    """() => window.__FE_TEST_BUILD__ === 'build-v166'
                        && document.getElementById('versionBtn')?.textContent.trim() === 'v1.66.0'
                        && document.getElementById('foot')?.textContent.includes('版本 v1.66.0')""",
                    timeout=20000,
                )
                p1.wait_for_selector("#updateBanner:not([hidden])", timeout=10000)
                after1 = _read_all_version_surfaces(p1)
                self.assertEqual(after1["buildMarker"], "build-v166", "点击立即更新离线缓存后必须切到新版 JS 而非留在旧版")
                self.assertEqual(after1["versionBtn"], "v1.66.0")
                self.assertIn("版本 v1.66.0", after1["foot"], f"更新后页脚绝不能残留旧版本号 v1.65.0: {after1['foot']}")
                self.assertNotIn("v1.65.0", after1["foot"])
                self.assertIn("v1.65.0 → v1.66.0", after1["banner"], f"更新横幅必须展示准确区间 v1.65.0 → v1.66.0: {after1['banner']}")
                self.assertIn("仅增量更新", after1["banner"], f"增量升级横幅缓存摘要应展示增量更新而非旧版首次缓存: {after1['banner']}")
                p1.click("[data-upd-goto-changelog]")
                p1.wait_for_selector("[data-chg-cur-ver]", timeout=10000)
                chg1 = _read_all_version_surfaces(p1)
                self.assertEqual(chg1["chgCurVer"], "v1.66.0", f"#changelog 当前版本绝不能停在旧版 v1.65.0: {chg1}")

                # ===== 路径 2：已升到 v1.66.0 后，模拟 GitHub Pages Fastly CDN 对无参 manifest/changelog 返回旧版 v1.65.0 =====
                srv_state["stale_cdn_plain_meta"] = True
                p1.reload(wait_until="load")
                _wait_sw_ready_and_controlled(p1)
                p1.wait_for_selector("[data-chg-cur-ver]", timeout=10000)
                p1.click("#offlineBtn")
                p1.wait_for_selector("#offlinePanel .offline-panel-meta")
                cdn_after = _read_all_version_surfaces(p1)
                self.assertEqual(cdn_after["versionBtn"], "v1.66.0", f"CDN 滞后返回旧 manifest 时顶部徽章绝不能倒退回 v1.65.0: {cdn_after}")
                self.assertIn("版本 v1.66.0", cdn_after["foot"], f"CDN 滞后时页脚绝不能倒退回 v1.65.0: {cdn_after}")
                self.assertEqual(cdn_after["chgCurVer"], "v1.66.0", f"CDN 滞后时 #changelog 绝不能倒退回 v1.65.0: {cdn_after}")
                self.assertIn("版本 v1.66.0", cdn_after["panelMeta"], f"CDN 滞后时离线面板绝不能倒退回 v1.65.0: {cdn_after}")
                p1.close()
                ctx1.close()

                # ===== 路径 3：旧 SW (v1.65.0) 控场下，服务端升级到 v1.66.0 后重新打开页面 -> 点「↻ 切换到 v1.66.0」 =====
                srv_state["stale_cdn_plain_meta"] = False
                srv_state["dir"] = v1_dir
                ctx2 = self.browser.new_context(viewport={"width": 390, "height": 844}, service_workers="allow", reduced_motion="reduce")
                ctx2.route("**/*fonts.g*/*", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
                p2 = ctx2.new_page()
                p2.goto(base_url + "#next", wait_until="load", timeout=20000)
                p2.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.ready", timeout=15000)
                p2.reload(wait_until="load")
                _wait_sw_ready_and_controlled(p2)
                p2.close()

                # 服务端升级至 v1.66.0 后重新打开新标签页（此时 v1.65.0 SW 仍在控场）
                srv_state["dir"] = v2_dir
                p3 = ctx2.new_page()
                p3.goto(base_url + "#next", wait_until="load", timeout=20000)
                p3.wait_for_selector("#offlineUpdateBtn:not([hidden])", timeout=15000)
                before_switch = _read_all_version_surfaces(p3)
                # 切换前还在跑 v1.65.0：徽章应诚实显示 v1.65.0 · 新版（绝不出现 v1.66.0 · 新版 + 切换到 v1.66.0 的矛盾），且不提前弹已更新横幅
                self.assertEqual(before_switch["versionBtn"], "v1.65.0 · 新版", f"旧 SW 控场等待切换时徽章应显示当前运行版: {before_switch}")
                self.assertIn("v1.66.0", before_switch["updateBtn"], f"切换按钮应明确指向目标新版 v1.66.0: {before_switch}")
                self.assertTrue(before_switch["bannerHidden"], f"尚未切换新版前不应提前弹出已更新横幅: {before_switch}")

                # 点击「↻ 切换到 v1.66.0」重载后：全站一致 v1.66.0，且横幅完整保留 v1.65.0 → v1.66.0 变化与增量缓存摘要
                with p3.expect_navigation(wait_until="load", timeout=20000):
                    p3.click("#offlineUpdateBtn")
                _wait_sw_ready_and_controlled(p3)
                p3.wait_for_selector("#updateBanner:not([hidden])", timeout=10000)
                after_switch = _read_all_version_surfaces(p3)
                self.assertEqual(after_switch["buildMarker"], "build-v166")
                self.assertEqual(after_switch["versionBtn"], "v1.66.0")
                self.assertIn("版本 v1.66.0", after_switch["foot"])
                self.assertNotIn("v1.65.0", after_switch["foot"])
                self.assertIn("v1.65.0 → v1.66.0", after_switch["banner"], f"切新版后横幅必须保留完整 diff 而非「当前已是最新版本」: {after_switch['banner']}")
                self.assertIn("点击「立即切换新版」", after_switch["banner"], f"切新版后横幅触发来源应准确显示而非 MouseEvent 串味: {after_switch['banner']}")
                self.assertIn("仅增量更新", after_switch["banner"], f"切新版后横幅缓存摘要必须为增量更新而非旧版首次缓存: {after_switch['banner']}")
                hist_raw = p3.evaluate("() => localStorage.getItem('fe-fw-update-history') || ''")
                self.assertNotIn("[object Object]", hist_raw, f"更新历史 trigger 不得序列化为 DOM 事件对象: {hist_raw}")
                p3.click("[data-upd-goto-changelog]")
                p3.wait_for_selector("[data-chg-cur-ver]", timeout=10000)
                chg3 = _read_all_version_surfaces(p3)
                self.assertEqual(chg3["chgCurVer"], "v1.66.0")
                p3.close()
                ctx2.close()
            finally:
                srv.shutdown()
                srv.server_close()

    def test_web_mobile_and_app_sticky_headers_and_usability(self):
        """端到端回归测试：覆盖 Web 桌面/窄屏、手机端（390/360px）与 PWA/APP 独立离线模式下的吸顶表头与基础可用性。"""
        root_url = f"http://127.0.0.1:{self.port}/"

        def _audit_plan_sticky(page, expect_source, safe_top=0):
            if safe_top:
                page.evaluate(
                    f"""() => {{
                        document.documentElement.style.setProperty('--safe-top', '{safe_top}px');
                        document.documentElement.style.setProperty('--safe-bottom', '34px');
                        if (window.__FE_STICKY__) window.__FE_STICKY__.syncNow();
                    }}"""
                )
            return page.evaluate(
                """(expectSource) => {
                    const bar = document.querySelector('.plan-sec-bar');
                    const tbl = document.querySelector('#dietrich table.plan-matrix');
                    const wrap = tbl.closest('.mx-table-wrap');
                    const th = tbl.tHead.querySelector('th');
                    const targetY = window.scrollY + wrap.getBoundingClientRect().top + 220;
                    window.scrollTo(0, targetY);
                    if (window.__FE_STICKY__) window.__FE_STICKY__.syncNow();
                    const host = document.getElementById('feStickyTheadHost');
                    const st = window.__FE_STICKY__ ? window.__FE_STICKY__.getState() : { active: false };
                    const barRect = bar.getBoundingClientRect();
                    const nativeRect = th.getBoundingClientRect();
                    const health = window.FE.stickyHeaderLogic.auditStickyTableHealth({
                        barBottom: barRect.bottom,
                        viewportWidth: window.innerWidth,
                        viewportHeight: window.innerHeight,
                        mirrorState: st.active ? st.geo : { active: false },
                        nativeTheadRect: nativeRect,
                    });
                    let colDiffMax = 0, fwdSyncOk = true, revSyncOk = true, lvPinDiff = 0, headerText = "";
                    if (!host.hidden) {
                        headerText = host.textContent.trim();
                        const realThs = [...tbl.tHead.querySelectorAll('th')];
                        const mirThs = [...host.querySelectorAll('thead th')];
                        colDiffMax = Math.max(
                            ...realThs.map((el, i) => Math.abs(el.getBoundingClientRect().width - mirThs[i].getBoundingClientRect().width))
                        );
                        // 正向横向滑动（表格 -> 吸顶表头）
                        const maxH = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
                        const targetFwd = Math.min(220, maxH);
                        const targetRev = Math.round(targetFwd * 0.5);
                        if (maxH >= 10) {
                            wrap.scrollLeft = targetFwd;
                            wrap.dispatchEvent(new Event('scroll'));
                            const mirScroll = host.querySelector('.fe-sticky-thead-scroll');
                            fwdSyncOk = Math.abs(mirScroll.scrollLeft - wrap.scrollLeft) <= 1.5;
                            const mirLv = host.querySelector('thead th.c-lv');
                            const realLv = tbl.querySelector('tbody td.c-lv');
                            if (mirLv && realLv) {
                                lvPinDiff = Math.abs(mirLv.getBoundingClientRect().left - realLv.getBoundingClientRect().left);
                            }
                            // 反向横向滑动（直接拖吸顶表头 -> 同步下方表格）
                            mirScroll.scrollLeft = targetRev;
                            mirScroll.dispatchEvent(new Event('scroll'));
                            revSyncOk = Math.abs(wrap.scrollLeft - mirScroll.scrollLeft) <= 1.5 && Math.abs(wrap.scrollLeft - targetRev) <= 1.5;
                            wrap.scrollLeft = 0;
                            wrap.dispatchEvent(new Event('scroll'));
                        }
                    }
                    return {
                        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
                        wrapScrollH: wrap.scrollHeight,
                        wrapClientH: wrap.clientHeight,
                        wrapScrollW: wrap.scrollWidth,
                        wrapClientW: wrap.clientWidth,
                        barTop: Math.round(barRect.top),
                        barBottom: Math.round(barRect.bottom),
                        hostHidden: host.hidden,
                        hostTop: host.hidden ? null : Math.round(host.getBoundingClientRect().top),
                        headerText,
                        colDiffMax: Math.round(colDiffMax * 10) / 10,
                        fwdSyncOk,
                        revSyncOk,
                        lvPinDiff: Math.round(lvPinDiff * 10) / 10,
                        health,
                    };
                }""",
                expect_source,
            )

        # ---- 1) Web 桌面端（1280x900）与窄屏 Web/平板（1024x768）----
        ctx, page = self._new_ctx_page(1280, 900)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page = self._goto_safe(ctx, page, root_url + "#plan")
        for idx_vp, (vw, vh, exp_src) in enumerate([(1280, 900, "native"), (1024, 768, "mirror")]):
            errors.clear()
            if idx_vp > 0:
                page.set_viewport_size({"width": vw, "height": vh})
                page.evaluate("() => { location.hash = '#plan'; window.scrollTo(0, 0); }")
            page.wait_for_selector("table.plan-matrix")
            res = _audit_plan_sticky(page, exp_src)
            self.assertLessEqual(res["docOverflow"], 1, f"{vw}px #plan 不应有水平溢出: {res}")
            self.assertTrue(res["health"]["ok"], f"{vw}px #plan 吸顶健康校验失败: {res}")
            self.assertEqual(res["health"]["source"], exp_src, f"{vw}px 吸顶模式应为 {exp_src}: {res}")
            if exp_src == "mirror":
                self.assertGreater(res["wrapScrollW"], res["wrapClientW"], "1024px 窄屏表格应允许横向滚动而非裁切")
                self.assertLessEqual(res["colDiffMax"], 1.5, f"1024px 镜像列宽应对齐: {res}")
                self.assertTrue(res["fwdSyncOk"] and res["revSyncOk"], f"1024px 双向横向滚动同步失败: {res}")
                self.assertLessEqual(res["lvPinDiff"], 1.5, f"1024px 左侧等级列应对齐: {res}")
            else:
                self.assertTrue(res["hostHidden"], "1280px 宽屏应走原生 sticky，不挂载镜像")
            # 验证 #skills 超长表在桌面端滚屏同样吸顶可见
            page.evaluate("() => { location.hash = '#skills'; }")
            page.wait_for_selector("table.sk-tbl")
            sk_sticky = page.evaluate(
                """() => {
                    const tbl = document.querySelector('table.sk-tbl');
                    const y = window.scrollY + tbl.getBoundingClientRect().top + 500;
                    window.scrollTo(0, y);
                    window.__FE_STICKY__.syncNow();
                    const host = document.getElementById('feStickyTheadHost');
                    return { hidden: host.hidden, top: host.hidden ? null : Math.round(host.getBoundingClientRect().top), txt: host.textContent.trim() };
                }"""
            )
            self.assertFalse(sk_sticky["hidden"], f"{vw}px #skills 超长表滚屏时应展示吸顶表头: {sk_sticky}")
            self.assertIn("技能", sk_sticky["txt"])
            self.assertEqual(errors, [], f"{vw}px 出现运行时错误: {errors}")

        # ---- 2) 手机 Web（390x844 iPhone + 360x740 小屏 Android）----
        for vw, vh in [(390, 844), (360, 740)]:
            errors.clear()
            page.set_viewport_size({"width": vw, "height": vh})
            page.evaluate("() => { location.hash = '#plan'; window.scrollTo(0, 0); }")
            page.wait_for_selector(".plan-sec-bar")
            if page.locator('.plan-sec-bar button[data-plan-sec="steps"]').count():
                page.click('.plan-sec-bar button[data-plan-sec="steps"]')
            page.wait_for_selector("table.plan-matrix")
            page.evaluate("() => { const d = document.querySelector('#esmeralda details.cbody'); if (d) d.open = false; window.scrollTo(0, 0); window.__FE_STICKY__ && window.__FE_STICKY__.syncNow(); }")

            # 2.1 迪托利希主表：无 75vh 纵向锁死 + 吸顶可见 + 列对齐 + 双向横向滑 + 左侧 Lv 固定
            m_res = _audit_plan_sticky(page, "mirror")
            self.assertLessEqual(m_res["docOverflow"], 1, f"{vw}px #plan 不应水平溢出: {m_res}")
            self.assertLessEqual(
                m_res["wrapScrollH"] - m_res["wrapClientH"],
                4,
                f"{vw}px #plan 表格容器不应被 max-height 锁死纵向滚动: {m_res}",
            )
            self.assertTrue(m_res["health"]["ok"], f"{vw}px #plan 手机端吸顶健康校验失败: {m_res}")
            self.assertEqual(m_res["health"]["source"], "mirror")
            self.assertIn("等级", m_res["headerText"])
            self.assertIn("加权分", m_res["headerText"])
            self.assertLessEqual(m_res["colDiffMax"], 1.5, f"{vw}px 手机端镜像列宽偏差过大: {m_res}")
            self.assertTrue(m_res["fwdSyncOk"] and m_res["revSyncOk"], f"{vw}px 手机端双向横滑不同步: {m_res}")
            self.assertLessEqual(m_res["lvPinDiff"], 1.5, f"{vw}px 手机端左侧等级列未对齐: {m_res}")

            # 2.2 滚至表底触发平滑推离，滚出表外自动隐藏；再真实点击展开第 2 位角色（艾丝梅拉尔达）无缝切换吸顶
            pushed_chk = page.evaluate(
                """() => {
                    const bar = document.querySelector('.plan-sec-bar');
                    const dtTbl = document.querySelector('#dietrich table.plan-matrix');
                    const dtBottomY = window.scrollY + dtTbl.getBoundingClientRect().bottom;
                    const barH = bar.getBoundingClientRect().height;
                    window.scrollTo(0, dtBottomY - barH - 12);
                    window.__FE_STICKY__.syncNow();
                    const pushedState = window.__FE_STICKY__.getState();
                    return {
                        pushedOk: pushedState.active && pushedState.geo && pushedState.geo.pushed === true,
                        pushedState,
                    };
                }"""
            )
            self.assertTrue(pushed_chk["pushedOk"], f"{vw}px 滚至表底应平滑上推: {pushed_chk}")
            page.locator("#esmeralda details.cbody > summary").click()
            page.wait_for_selector("#esmeralda table.plan-matrix")
            es_chk = page.evaluate(
                """() => {
                    const bar = document.querySelector('.plan-sec-bar');
                    const host = document.getElementById('feStickyTheadHost');
                    const esTbl = document.querySelector('#esmeralda table.plan-matrix');
                    const esTopY = window.scrollY + esTbl.getBoundingClientRect().top + 220;
                    window.scrollTo(0, esTopY);
                    window.__FE_STICKY__.syncNow();
                    const esState = window.__FE_STICKY__.getState();
                    const esHostTop = host.hidden ? null : Math.round(host.getBoundingClientRect().top);
                    const esBarBottom = Math.round(bar.getBoundingClientRect().bottom);
                    return {
                        esActive: esState.active,
                        esTag: esState.tableTag,
                        esAligned: esHostTop !== null && Math.abs(esHostTop - esBarBottom) <= 2,
                        esHostTop,
                        esBarBottom,
                    };
                }"""
            )
            self.assertTrue(es_chk["esActive"] and "esmeralda" in es_chk["esTag"], f"{vw}px 展开第二位角色后应切换吸顶: {es_chk}")
            self.assertTrue(es_chk["esAligned"], f"{vw}px 第二位角色吸顶应紧贴顶部栏下方: {es_chk}")

            # 2.3 验证手机端展开单步「其他职业」交互不报错、吸顶仍对齐
            page.evaluate("() => window.scrollTo(0, 0)")
            tog = page.locator("#dietrich table.plan-matrix [data-step-toggle]").first
            tog.click()
            after_tog = _audit_plan_sticky(page, "mirror")
            self.assertTrue(after_tog["health"]["ok"], f"{vw}px 展开步骤后吸顶应保持正常: {after_tog}")

            # 2.4 验证 #plan 的 overview / exam 子区吸顶，以及切走至 #next 时立即卸载镜像
            page.click('.plan-sec-bar button[data-plan-sec="overview"]')
            page.wait_for_selector("table.ovt")
            ov_chk = page.evaluate(
                """() => {
                    const tbl = document.querySelector('table.ovt');
                    const bar = document.querySelector('.plan-sec-bar');
                    const y = window.scrollY + tbl.getBoundingClientRect().top + 160;
                    window.scrollTo(0, y);
                    window.__FE_STICKY__.syncNow();
                    const host = document.getElementById('feStickyTheadHost');
                    return { hidden: host.hidden, top: host.hidden ? null : Math.round(host.getBoundingClientRect().top), barBottom: Math.round(bar.getBoundingClientRect().bottom), txt: host.textContent.trim() };
                }"""
            )
            self.assertFalse(ov_chk["hidden"], f"{vw}px #plan 总览表滚屏应吸顶: {ov_chk}")
            self.assertLessEqual(abs(ov_chk["top"] - ov_chk["barBottom"]), 2)
            self.assertIn("角色", ov_chk["txt"])

            # 2.5 验证 #classes 手机端无纵向锁死且双行表头吸顶对齐
            page.evaluate("() => { location.hash = '#classes'; }")
            page.wait_for_selector("table.cls-tbl")
            cls_chk = page.evaluate(
                """() => {
                    const tbl = document.querySelector('table.cls-tbl');
                    const wrap = tbl.closest('.cls-scroll');
                    const y = window.scrollY + tbl.getBoundingClientRect().top + 360;
                    window.scrollTo(0, y);
                    window.__FE_STICKY__.syncNow();
                    const host = document.getElementById('feStickyTheadHost');
                    return {
                        wrapScrollH: wrap.scrollHeight,
                        wrapClientH: wrap.clientHeight,
                        hidden: host.hidden,
                        top: host.hidden ? null : Math.round(host.getBoundingClientRect().top),
                        rows: host.querySelectorAll('thead tr').length,
                        txt: host.textContent.trim(),
                    };
                }"""
            )
            self.assertLessEqual(cls_chk["wrapScrollH"] - cls_chk["wrapClientH"], 4, f"{vw}px #classes 手机端不应纵向锁死: {cls_chk}")
            self.assertFalse(cls_chk["hidden"], f"{vw}px #classes 手机端滚屏应吸顶: {cls_chk}")
            self.assertEqual(cls_chk["rows"], 2, f"{vw}px #classes 应保留双行表头结构: {cls_chk}")

            # 2.6 切走至非表页 #next 自动隐藏镜像 + 底部 5 键触控尺寸 + main 防遮挡留白（17 视图 390px 零溢出已由 test_all_tabs 覆盖）
            if vw == 390:
                page.evaluate("() => { location.hash = '#next'; window.scrollTo(0, 0); }")
                page.wait_for_selector("#sec-next-overview")
                mob_ergo = page.evaluate(
                    """() => {
                        window.__FE_STICKY__.syncNow();
                        const host = document.getElementById('feStickyTheadHost');
                        const btns = [...document.querySelectorAll('#mobTabbar a, #mobTabbar button')];
                        const minBtnH = Math.min(...btns.map(b => Math.round(b.getBoundingClientRect().height)));
                        const mainPadB = parseFloat(getComputedStyle(document.querySelector('main')).paddingBottom) || 0;
                        return { hostHidden: host.hidden, btnCount: btns.length, minBtnH, mainPadB };
                    }"""
                )
                self.assertTrue(mob_ergo["hostHidden"], "切到 #next 卡片视图顶部后镜像表头应隐藏")
                self.assertEqual(mob_ergo["btnCount"], 5)
                self.assertGreaterEqual(mob_ergo["minBtnH"], 44, f"移动底栏触控高度应 >=44px: {mob_ergo}")
                self.assertGreaterEqual(mob_ergo["mainPadB"], 72, f"main 底部应留足防底栏遮挡空间: {mob_ergo}")

            self.assertEqual(errors, [], f"{vw}px 手机端出现运行时错误: {errors}")

        page.close()
        ctx.close()

        # ---- 3) PWA / APP 独立安装模式（Standalone + 灵动岛 safe-area + Service Worker 断网直开 #plan）----
        app_ctx = self.browser.new_context(
            viewport={"width": 390, "height": 844},
            service_workers="allow",
            reduced_motion="reduce",
        )
        app_ctx.route("**/*fonts.g*/*", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
        app_page = app_ctx.new_page()
        app_errors = []
        app_page.on("pageerror", lambda e: app_errors.append(str(e)))
        app_page.on("console", lambda m: app_errors.append(m.text) if m.type == "error" else None)
        app_page = self._goto_safe(app_ctx, app_page, root_url + "#plan")
        app_page.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.controller != null", timeout=15000)
        app_page.wait_for_function(
            """async () => {
                const keys = await caches.keys();
                const sc = keys.find(k => k.includes('static'));
                if (!sc) return false;
                const cache = await caches.open(sc);
                const urls = (await cache.keys()).map(r => r.url);
                return urls.some(u => u.includes('sticky_header_logic.js')) && urls.some(u => u.includes('sticky_table_ui.js'));
            }""",
            timeout=15000,
        )
        # 彻底断网并在 Standalone 灵动岛模式下直接刷新 #plan
        app_ctx.set_offline(True)
        app_page.reload(wait_until="domcontentloaded", timeout=15000)
        app_page.wait_for_selector("table.plan-matrix", timeout=15000)
        app_res = _audit_plan_sticky(app_page, "mirror", safe_top=47)
        app_chrome = app_page.evaluate(
            """() => {
                const hdr = document.querySelector('header.top');
                const bar = document.querySelector('.plan-sec-bar');
                const tabbar = document.getElementById('mobTabbar');
                return {
                    hdrPadTop: Math.round(parseFloat(getComputedStyle(hdr).paddingTop) || 0),
                    barTop: Math.round(bar.getBoundingClientRect().top),
                    tabbarH: Math.round(tabbar.getBoundingClientRect().height),
                };
            }"""
        )
        self.assertTrue(app_res["health"]["ok"], f"PWA 断网离线 + 灵动岛模式下 #plan 吸顶应完全正常: {app_res}")
        self.assertGreaterEqual(app_chrome["hdrPadTop"], 55, f"PWA 顶栏应避开 47px 刘海安全区: {app_chrome}")
        self.assertGreaterEqual(app_chrome["barTop"], 46, f"PWA .plan-sec-bar 应吸顶在 47px 刘海下方: {app_chrome}")
        self.assertGreaterEqual(app_res["hostTop"], 93, f"PWA 吸顶表头应紧贴刘海+Section栏下方（>=93px）: {app_res}")
        self.assertGreaterEqual(app_chrome["tabbarH"], 80, f"PWA 移动底栏应计入 34px Home Indicator 安全区: {app_chrome}")
        self.assertTrue(app_res["fwdSyncOk"] and app_res["revSyncOk"], "PWA 离线模式下双向横滑同步应正常")
        self.assertLessEqual(app_res["docOverflow"], 1, "PWA 离线模式下不应有水平溢出")
        self.assertEqual(app_errors, [], f"PWA 离线模式出现错误: {app_errors}")
        app_ctx.set_offline(False)
        app_page.close()
        app_ctx.close()

    def test_badge_layout_no_vertical_stacking_and_compact_optional_switch_copy(self):
        """TDD 排布回归守卫：桌面/平板/手机端 #next/#plan/#chapter/#items 所有徽章严禁竖排换行或被 grid 劫持，同成长换职统一两字「可换」。"""
        root_url = f"http://127.0.0.1:{self.port}/index.html"
        viewports = [
            ("desktop_1280", {"width": 1280, "height": 900}),
            ("tablet_820", {"width": 820, "height": 1180}),
            ("mobile_390", {"width": 390, "height": 844}),
        ]
        ctx, page = self._new_ctx_page(1280, 900)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page = self._goto_safe(ctx, page, root_url + "#next")
        for idx_vp, (vp_name, vp) in enumerate(viewports):
            errors.clear()
            if idx_vp > 0:
                page.set_viewport_size(vp)
                page.evaluate("() => { location.hash = '#next'; window.scrollTo(0, 0); }")
            page.wait_for_selector("#sec-next-overview")

            # 1) #next 严禁再出现四字「可选换职」，全部同成长可选换职徽章统一为两字「可换」且单行水平渲染
            next_audit = page.evaluate("""() => {
              const txt = document.getElementById('view').innerText || '';
              const optBadges = [...document.querySelectorAll('#view .sev.opt')].map(el => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                const range = document.createRange();
                range.selectNodeContents(el);
                const rects = [...range.getClientRects()].filter(x => x.width > 0.5 && x.height > 0.5);
                const lines = new Set(rects.map(x => Math.round(x.top / 4))).size;
                return {
                  text: el.textContent.trim(),
                  w: Math.round(r.width * 10) / 10,
                  h: Math.round(r.height * 10) / 10,
                  lines,
                  display: cs.display,
                  ws: cs.whiteSpace,
                };
              });
              const allSevIssues = [];
              for (const el of document.querySelectorAll('#view .sev')) {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                const cs = getComputedStyle(el);
                const range = document.createRange();
                range.selectNodeContents(el);
                const rects = [...range.getClientRects()].filter(x => x.width > 0.5 && x.height > 0.5);
                const lines = new Set(rects.map(x => Math.round(x.top / 4))).size;
                if (lines > 1 || cs.display === 'grid' || r.height > 28) {
                  allSevIssues.push({
                    cls: el.className,
                    text: el.textContent.trim(),
                    w: Math.round(r.width * 10) / 10,
                    h: Math.round(r.height * 10) / 10,
                    lines,
                    display: cs.display,
                    ws: cs.whiteSpace,
                  });
                }
              }
              return {
                hasFourCharOpt: txt.includes('可选换职'),
                optBadges,
                allSevIssues,
                docOverflow: Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth),
              };
            }""")
            self.assertFalse(next_audit["hasFourCharOpt"], f"{vp_name} #next 不应残留四字「可选换职」")
            # 同加点滞留优化可能将 #next 无效「可换」清零；无论是否存在真实 .sev.opt，均验证 .sev.opt 实时 CSS 排布不被 .opt grid 劫持
            probe_opt = page.evaluate("""() => {
              const p = document.createElement('span');
              p.className = 'sev opt';
              p.textContent = '可换';
              const host = document.querySelector('#view .card') || document.querySelector('#view');
              host.appendChild(p);
              const r = p.getBoundingClientRect();
              const cs = getComputedStyle(p);
              const range = document.createRange();
              range.selectNodeContents(p);
              const rects = [...range.getClientRects()].filter(x => x.width > 0.5 && x.height > 0.5);
              const lines = new Set(rects.map(x => Math.round(x.top / 4))).size;
              p.remove();
              return { text: '可换', display: cs.display, lines, h: Math.round(r.height * 10) / 10 };
            }""")
            for b in [*next_audit["optBadges"], probe_opt]:
                self.assertEqual(b["text"], "可换", f"{vp_name} #next .sev.opt 应为两字「可换」: {b}")
                self.assertNotEqual(b["display"], "grid", f"{vp_name} .sev.opt 绝不能被 .opt grid 劫持: {b}")
                self.assertEqual(b["lines"], 1, f"{vp_name} .sev.opt 必须单行水平展示: {b}")
                self.assertLessEqual(b["h"], 26, f"{vp_name} .sev.opt 高度不得竖向拉长: {b}")
            self.assertEqual(next_audit["allSevIssues"], [], f"{vp_name} #next 存在竖排/折行/被劫持的 .sev 徽章: {next_audit['allSevIssues']}")
            self.assertLessEqual(next_audit["docOverflow"], 1, f"{vp_name} #next 不应产生水平溢出: {next_audit['docOverflow']}")

            # 2) 验证 #next 独立「未来技能训练总览 & 非100%考试告知」专区（#sec-next-training）在桌面端与手机端均默认可见、零页面溢出，
            #    验证「非100%非本命考试告知」（预计转职等级、乱数、当前技能通过率%）与「需练技能表」（主路线必练 0 项、P2 无非本命高级职业）
            page.wait_for_selector("#sec-next-training table.next-train-tbl")
            train_chk = page.evaluate("""() => {
              const sec = document.querySelector('#sec-next-training');
              const rows = [...sec.querySelectorAll('table.next-train-tbl tbody tr')];
              const gapBox = sec.querySelector('#sec-next-exam-gap-notice');
              const gapRows = gapBox ? [...gapBox.querySelectorAll('tbody tr')] : [];
              const nutRowsTxt = [...sec.querySelectorAll('table.next-train-tbl tbody tr[data-train-slug="nutino"]')].map(r => r.innerText).join(' | ');
              const badBadges = [...sec.querySelectorAll('.train-cat, .train-gap')].filter(el => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 28;
              }).map(el => ({ text: el.textContent.trim(), h: Math.round(el.getBoundingClientRect().height) }));
              return {
                visible: sec.getBoundingClientRect().height > 100,
                rowCount: rows.length,
                gapVisible: Boolean(gapBox && gapBox.getBoundingClientRect().height > 60),
                gapCount: gapRows.length,
                gapText: gapBox ? gapBox.innerText : '',
                nutRowsTxt,
                text: sec.innerText,
                badBadges,
                docOverflow: Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth),
              };
            }""")
            self.assertTrue(train_chk["visible"], f"{vp_name} #sec-next-training 应默认可见: {train_chk['visible']}")
            self.assertTrue(train_chk["gapVisible"], f"{vp_name} #sec-next-exam-gap-notice 应默认可见")
            self.assertEqual(train_chk["gapCount"], 3, f"{vp_name} 非100%非本命考试告知应包含 3 项（米迦艾拉/奇洛伊卡/法毕欧）: {train_chk['gapCount']}")
            for gap_kw in ("非100%非本命考试告知", "米迦", "弓箭手", "Lv29", "17.87%", "50%", "奇洛", "战车兵", "Lv25", "3.81%", "32%", "法毕欧", "斗士", "Lv32", "30.96%", "0训可过", "非本命·收益"):
                self.assertIn(gap_kw, train_chk["gapText"], f"{vp_name} 非100%非本命考试告知缺少「{gap_kw}」: {train_chk['gapText']}")
            self.assertEqual(
                page.locator('#sec-next-exam-gap-notice [data-exam-benefit="1"][data-exam-role="non-native"]').count(),
                3,
                f"{vp_name} #sec-next-exam-gap-notice 3 项非本命告知均应同构挂载 data-exam-benefit",
            )
            self.assertGreaterEqual(train_chk["rowCount"], 10, f"{vp_name} #sec-next-training 应列出至少 10 条未来技能训练需求: {train_chk['rowCount']}")
            self.assertEqual(train_chk["badBadges"], [], f"{vp_name} #sec-next-training 徽章不得竖排换行: {train_chk['badBadges']}")
            self.assertLessEqual(train_chk["docOverflow"], 1, f"{vp_name} #next 技能训练专区不应引起页面水平溢出: {train_chk['docOverflow']}")
            for needle in ("未来技能训练总览", "主路线必练 1 项", "杨界", "D → C", "非100%非本命告知 3 项", "诺克", "重装术", "E → D", "巨型重甲兵", "要塞", "努蒂奴", "森林骑士", "米迦", "枪术", "C+ → B", "奇洛", "C → B", "最低练 1 段", "伊欧", "E → E+", "铁甲骑兵", "迪（第1部全0训"):
                self.assertIn(needle, train_chk["text"], f"{vp_name} #sec-next-training 缺少关键信息「{needle}」")
            self.assertIn("森林骑士", train_chk["nutRowsTxt"], f"{vp_name} P2 努蒂奴未来上级训练行应包含森林骑士")
            self.assertIn("巨型重甲兵", train_chk["nutRowsTxt"], f"{vp_name} P2 努蒂奴未来上级训练行应包含巨型重甲兵")

            # 3) 验证卡片内 radio 选项 <label class="opt"> 仍保留正常 grid 排版（限定 label.opt 无回归）
            first_more = page.locator("article.card ol.next li.first .acts details.more > summary").first
            first_more.scroll_into_view_if_needed()
            first_more.click()
            page.wait_for_selector("article.card ol.next li.first label.opt")
            radio_opt_display = page.evaluate("""() => {
              const el = document.querySelector('article.card ol.next li.first label.opt');
              return el ? getComputedStyle(el).display : null;
            }""")
            self.assertEqual(radio_opt_display, "grid", f"{vp_name} 卡片单选行 label.opt 应保持 grid 布局")

            # 4) 跨视图校验 #chapter 与 #items：.tag.opt 绝不被 grid 劫持，所有短分类胶囊 .cat-pill（≤8字）绝不竖排换行
            for route_hash, wait_sel in (("#chapter", "#sec-chapter-hero"), ("#items", "#itemQuery")):
                page.evaluate(f"location.hash = {route_hash!r}")
                page.wait_for_selector(wait_sel)
                cross_audit = page.evaluate("""(route) => {
                  const bad = [];
                  for (const el of document.querySelectorAll('#view .sev, #view .tag.opt, #view .cat-pill')) {
                    const r = el.getBoundingClientRect();
                    if (r.width === 0 || r.height === 0) continue;
                    const cs = getComputedStyle(el);
                    const text = el.textContent.trim();
                    if (!text) continue;
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    const rects = [...range.getClientRects()].filter(x => x.width > 0.5 && x.height > 0.5);
                    const lines = new Set(rects.map(x => Math.round(x.top / 4))).size;
                    const checkWrap = el.classList.contains('sev') || el.classList.contains('opt') || text.length <= 8;
                    if (cs.display === 'grid' || (checkWrap && (lines > 1 || r.height > 28))) {
                      bad.push({ route, cls: el.className, text, w: Math.round(r.width), h: Math.round(r.height), lines, display: cs.display, ws: cs.whiteSpace });
                    }
                  }
                  return {
                    bad,
                    docOverflow: Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth),
                  };
                }""", route_hash)
                self.assertEqual(cross_audit["bad"], [], f"{vp_name} {route_hash} 存在竖排或被 grid 劫持的徽章: {cross_audit['bad']}")
                self.assertLessEqual(cross_audit["docOverflow"], 1, f"{vp_name} {route_hash} 不应产生页面级水平溢出: {cross_audit['docOverflow']}")

            if vp_name == "desktop_1280":
                # 4.5) 验证 #l45 P3 角色（乌尔坦德）严格仅限本命高级职业且显式展示 P3 铁律徽章；P2 努蒂奴展示骑兵/重甲/白魔法本命线
                page.evaluate("location.hash = '#l45'")
                page.wait_for_selector('#who button[data-who="urtand"]')
                page.click('#who button[data-who="urtand"]')
                page.wait_for_selector('details.l45-future-fold')
                page.evaluate("() => document.querySelectorAll('details.l45-future-fold').forEach(d => { d.open = true; })")
                page.wait_for_selector('[data-future-adv="乌尔坦德"] [data-p2-primary-only="1"]')
                urt_l45_txt = page.inner_text('[data-future-adv="乌尔坦德"]')
                self.assertIn("P3 铁律：高级职业仅限本命", urt_l45_txt)
                self.assertIn("主教", urt_l45_txt)
                self.assertNotIn("纯数值向额外讨论", urt_l45_txt)
                self.assertNotIn("锻造师", urt_l45_txt)
                self.assertNotIn("游侠", urt_l45_txt)
                # 同步校验新 P2 努蒂奴 #l45 骑兵/重甲/白魔法定位
                page.click('#who button[data-who="nutino"]')
                page.wait_for_selector('[data-future-adv="努蒂奴"]')
                page.evaluate("() => document.querySelectorAll('details.l45-future-fold').forEach(d => { d.open = true; })")
                nut_l45_txt = page.inner_text('[data-future-adv="努蒂奴"]')
                self.assertIn("森林骑士", nut_l45_txt)
                self.assertIn("荣光骑士", nut_l45_txt)
                self.assertIn("主教", nut_l45_txt)
                # 还原角色筛选为「全部」，避免后续 #plan 聚焦残留努蒂奴
                page.click('#who button[data-who=""]')

            # 5) 验证 #plan 逐级矩阵「取舍」列：所有职业相同或严格更差时直接显示「无（所有职业相同或严格更差）」，绝不把单纯变差的职业放进取舍
            if vp_name == "desktop_1280":
                page.evaluate("location.hash = '#plan'")
                page.wait_for_selector("#sec-steps-dietrich tbody.step-grp[data-key='1']")
                di_s1_tradeoff = page.evaluate("""() => {
                  const seg = document.querySelector('#sec-steps-dietrich tbody.step-grp[data-key="1"] tr.step-main .mx-note-seg[data-note-cat="tradeoff"]');
                  return seg ? {
                    text: seg.textContent.trim(),
                    noTradeoff: seg.querySelector('[data-no-tradeoff]')?.getAttribute('data-no-tradeoff') || '',
                  } : null;
                }""")
                self.assertIsNotNone(di_s1_tradeoff, "迪托利希 S1 应有取舍分段")
                self.assertEqual(di_s1_tradeoff["noTradeoff"], "dominated", f"迪托利希 S1 全职业相同或严格更差应标 data-no-tradeoff=dominated: {di_s1_tradeoff}")
                self.assertIn("无（所有职业相同或严格更差）", di_s1_tradeoff["text"], f"单纯变差不应列进取舍，应直接说无: {di_s1_tradeoff}")
                self.assertNotIn("已有其他", di_s1_tradeoff["text"], f"迪托利希 S1 不应再列出单纯变差的已有其他职业: {di_s1_tradeoff}")

                # 6) 显性取舍回归（shot_1230）：杨界 S10(权≥4取舍 主教 +魔防 −防)、诺克裘拉 S6(战车兵 +魅 −HP 且不含被支配的天翼兵/轻骑兵)、
                #    哥莱亚斯 S4(已有互换 平民) & S6(剑客/恶棍/弓箭手 等4职 +速 −魔防) 均显性展示，且全站 #plan 零「无（其余仅低权折损项）」
                for slug, step_key, expect_sub, forbid_sub in [
                    ("yokai", "10", "权≥4取舍：未考 主教(+魔防 −防·0分)", "其余仅低权"),
                    ("noctula", "6", "战车兵（+魅 −HP · -2分）", "天翼兵"),
                    ("goliath", "4", "已有互换：平民（+魔防+幸 −技 · +1分）", "其余仅低权"),
                    ("goliath", "6", "未考互换：剑客/恶棍/弓箭手 等4职（+速 −魔防 · -1分）", "其余仅低权"),
                ]:
                    page.click(f'#who button[data-who="{slug}"]')
                    page.wait_for_selector(f'#sec-steps-{slug} tbody.step-grp[data-key="{step_key}"]')
                    chk = page.evaluate("""([sl, sk]) => {
                      const sec = document.querySelector(`#sec-steps-${sl}`);
                      const seg = sec.querySelector(`tbody.step-grp[data-key="${sk}"] tr.step-main .mx-note-seg[data-note-cat="tradeoff"]`);
                      return {
                        text: seg ? seg.textContent.trim() : "",
                        noBetterCount: sec.querySelectorAll('[data-no-tradeoff="no-better"]').length,
                        hasHiddenText: (sec.innerText || "").includes("无（其余仅低权折损项）"),
                      };
                    }""", [slug, step_key])
                    self.assertIn(expect_sub, chk["text"], f"{slug} S{step_key} 应显性展示非支配互换取舍: {chk}")
                    self.assertNotIn(forbid_sub, chk["text"], f"{slug} S{step_key} 不应出现被支配项或隐藏占位: {chk}")
                    self.assertEqual(chk["noBetterCount"], 0, f"{slug} #plan 绝不应再有 data-no-tradeoff=no-better: {chk}")
                    self.assertFalse(chk["hasHiddenText"], f"{slug} #plan 绝不应再有「无（其余仅低权折损项）」: {chk}")
                # 还原角色筛选为「全部」，确保后续平板/手机端视图干净
                page.click('#who button[data-who=""]')

            self.assertEqual(errors, [], f"{vp_name} 出现运行时错误: {errors}")

        page.close()
        ctx.close()


if __name__ == "__main__":
    unittest.main()
