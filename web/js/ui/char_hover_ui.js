/* 全站角色 Hyperlink 全局 Hover 悬浮图鉴卡片（#charHoverCard：独有特技 / 综合+憨色+Reddit多源TierList / 成长 / 招募，全站生效） */
(function (root) {
  const U = root.FE.utils;
  const LL = root.FE.linksLogic;
  const CHL = root.FE.charHoverLogic;

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  function initCharHover(opts) {
    const {
      getCharacters,
      getSkills,
      getRouteChars,
      getRegistry,
      getCurrentView,
      getCurrentFocus,
      ensureSkills,
    } = opts;

    let hoverEl = document.getElementById("charHoverCard");
    if (!hoverEl) {
      hoverEl = document.createElement("div");
      hoverEl.id = "charHoverCard";
      hoverEl.className = "ch-hover-card";
      hoverEl.setAttribute("role", "tooltip");
      hoverEl.hidden = true;
      document.body.appendChild(hoverEl);
    }

    let timer = null;
    let anchor = null;
    let reqSeq = 0;

    function extractRawName(el) {
      if (!el) return "";
      if (el.dataset && el.dataset.entName) return el.dataset.entName;
      if (el.dataset && el.dataset.charHover) return el.dataset.charHover;
      const href = el.getAttribute && el.getAttribute("href");
      if (href && href.startsWith("#chars/")) {
        const seg = href.slice("#chars/".length).split(/[?#]/)[0];
        if (seg) {
          try { return decodeURIComponent(seg); } catch (_) { return seg; }
        }
      }
      return (el.textContent || "").trim();
    }

    function renderHtml(m, loadingFull) {
      const tiersHtml = (m.tierLists || []).map(t => {
        const titleAttr = t.source === "reddit" && m.redditNote ? ` title="${U.esc(m.redditNote)}"` : "";
        return `<span class="${U.esc(t.cls)}" data-chh-tier-src="${U.esc(t.source)}"${titleAttr}>${U.esc(t.text)}</span>`;
      }).join("");

      const prioHtml = m.priorityLabel
        ? `<span class="rec ${U.esc(m.priorityTone)}">${U.esc(m.priorityLabel)}</span>`
        : "";
      const statusHtml = m.statusText
        ? `<span class="cat-pill">${U.esc(m.statusText)}</span>`
        : "";

      const psHtml = m.personalSkill
        ? `<div class="chh-ps" data-chh-personal-skill="1">
            <div class="chh-ps-hd">
              <span class="chh-lbl">独有特技</span>
              ${m.personalSkill.rating ? `<span class="sk-tier sk-tier-badge tier-${U.esc(m.personalSkill.rating)}">${U.esc(m.personalSkill.rating)}</span>` : ""}
              <b>${U.esc(m.personalSkill.name)}</b>
              ${m.personalSkill.enName ? `<span class="sk-en">${U.esc(m.personalSkill.enName)}</span>` : ""}
            </div>
            ${m.personalSkill.text ? `<div class="chh-ps-txt">${U.esc(m.personalSkill.text)}</div>` : ""}
          </div>`
        : (loadingFull ? `<div class="chh-ps hint">正在加载角色图鉴与独有特技…</div>` : "");

      const growthHtml = m.growth
        ? `<div class="chh-growth" data-chh-growth="1">
            <span class="chh-lbl">个人成长 ${m.growth.total}%</span>
            <span class="chh-gstats">${m.growth.stats.map(s => `<span class="chh-gs${s.isHigh ? " hi" : ""}">${U.esc(s.label)}<b>${s.val}</b></span>`).join("")}</span>
          </div>`
        : "";

      const recruitHtml = m.recruitChips && m.recruitChips.length
        ? `<div class="chh-rec-row">
            <span class="chh-lbl">四线招募</span>
            ${m.recruitChips.map(r => `<span class="chh-rc ${r.ok ? "ok" : "no"}">${U.esc(r.short)}:${r.ok ? (r.isAuto ? "主线" : "可招") : "无"}</span>`).join("")}
          </div>`
        : "";

      const subMeta = [
        m.role ? `<b>${U.esc(m.role)}</b>` : "",
        m.startClass ? `初始 ${U.esc(m.startClass)}` : "",
        m.faction ? U.esc(m.faction) : "",
      ].filter(Boolean).join(" · ");

      return `<div class="chh-head">
          <b class="chh-name">${U.esc(m.name)}</b>
          ${m.enName ? `<span class="sk-en">${U.esc(m.enName)}</span>` : ""}
          ${prioHtml}
          ${statusHtml}
        </div>
        <div class="chh-tiers" data-chh-tiers="1">${tiersHtml}</div>
        ${subMeta ? `<div class="chh-sub">${subMeta}</div>` : ""}
        ${psHtml}
        ${growthHtml}
        ${recruitHtml}
        ${m.summary ? `<div class="chh-rev"><b>图鉴评价：</b>${U.esc(m.summary)}</div>` : ""}
        ${m.redditNote ? `<div class="chh-rd-note"><b>Reddit 参考：</b>${U.esc(m.redditNote)}</div>` : ""}
        <div class="chh-foot"><a href="${U.esc(m.detailHref)}" class="chh-jump">点击跳转角色图鉴详情 →</a></div>`;
    }

    function position(anchorEl) {
      if (!anchorEl || !hoverEl || hoverEl.hidden) return;
      const r = anchorEl.getBoundingClientRect();
      const cw = hoverEl.offsetWidth || 360;
      const ch = hoverEl.offsetHeight || 220;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = r.left;
      if (left + cw > vw - 12) left = Math.max(12, vw - cw - 12);
      if (left < 12) left = 12;
      let top = r.bottom + 8;
      if (top + ch > vh - 12) {
        const above = r.top - ch - 8;
        top = above >= 12 ? above : Math.max(12, vh - ch - 12);
      }
      hoverEl.style.left = Math.round(left) + "px";
      hoverEl.style.top = Math.round(top) + "px";
    }

    function hideOtherHover() {
      const skEl = document.getElementById("skillHoverCard");
      if (skEl && !skEl.hidden) skEl.hidden = true;
    }

    const SEL = 'a[data-ent-kind="char"], a[href^="#chars/"], [data-char-hover]';

    function show(anchorEl) {
      if (!anchorEl) return;
      if (hoverEl.contains(anchorEl)) return;
      const rawName = extractRawName(anchorEl);
      if (!rawName) return;

      const reg = getRegistry();
      const sChars = getCharacters();
      const rChars = getRouteChars();
      const resolved = CHL.resolveCharEntry(rawName, sChars, rChars, reg, LL);
      const curView = getCurrentView();
      const curFocus = getCurrentFocus ? getCurrentFocus() : "";
      if (curView === "chars" && curFocus && resolved.canonName && curFocus === resolved.canonName) {
        return;
      }

      const needLazySkills = (!Array.isArray(sChars) || !sChars.length) && typeof ensureSkills === "function";
      const model = CHL.buildCharHoverModel(resolved.charObj, {
        routeChar: resolved.routeObj,
        skillsList: getSkills(),
      });

      if (timer) { clearTimeout(timer); timer = null; }
      const mySeq = ++reqSeq;
      anchor = anchorEl;

      if (model) {
        hideOtherHover();
        hoverEl.setAttribute("data-char-name", model.name);
        hoverEl.innerHTML = renderHtml(model, needLazySkills);
        hoverEl.hidden = false;
        position(anchorEl);
      }

      if (needLazySkills) {
        Promise.resolve(ensureSkills()).then(() => {
          if (mySeq !== reqSeq || anchor !== anchorEl || !anchorEl.isConnected) return;
          const res2 = CHL.resolveCharEntry(rawName, getCharacters(), getRouteChars(), getRegistry(), LL);
          const m2 = CHL.buildCharHoverModel(res2.charObj, {
            routeChar: res2.routeObj,
            skillsList: getSkills(),
          });
          if (!m2) return;
          hideOtherHover();
          hoverEl.setAttribute("data-char-name", m2.name);
          hoverEl.innerHTML = renderHtml(m2, false);
          hoverEl.hidden = false;
          position(anchorEl);
        }).catch(() => {});
      }
    }

    function hideNow() {
      if (timer) { clearTimeout(timer); timer = null; }
      reqSeq++;
      hoverEl.hidden = true;
      anchor = null;
    }

    function scheduleHide() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        hoverEl.hidden = true;
        anchor = null;
      }, 130);
    }

    document.addEventListener("mouseover", e => {
      const a = e.target && e.target.closest ? e.target.closest(SEL) : null;
      if (a && !hoverEl.contains(a)) { show(a); return; }
      if (hoverEl && hoverEl.contains(e.target) && timer) {
        clearTimeout(timer);
        timer = null;
      }
    });
    document.addEventListener("mouseout", e => {
      const a = e.target && e.target.closest ? e.target.closest(SEL) : null;
      const to = e.relatedTarget;
      if (a && !hoverEl.contains(a) && (!to || (!a.contains(to) && !hoverEl.contains(to)))) {
        scheduleHide();
      } else if (hoverEl && hoverEl.contains(e.target) && (!to || (!hoverEl.contains(to) && !(anchor && anchor.contains(to))))) {
        scheduleHide();
      }
    });
    document.addEventListener("focusin", e => {
      const a = e.target && e.target.closest ? e.target.closest(SEL) : null;
      if (a && !hoverEl.contains(a)) show(a);
    });
    document.addEventListener("focusout", e => {
      const a = e.target && e.target.closest ? e.target.closest(SEL) : null;
      if (a && !hoverEl.contains(a)) scheduleHide();
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && !hoverEl.hidden) hideNow();
    });
    window.addEventListener("scroll", () => {
      if (hoverEl.hidden) return;
      if (!anchor || !anchor.isConnected) {
        hideNow();
        return;
      }
      const r = anchor.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) {
        hideNow();
      } else {
        position(anchor);
      }
    }, true);
    window.addEventListener("hashchange", hideNow);
    document.addEventListener("click", e => {
      if (!hoverEl.hidden && (!e.target || !hoverEl.contains(e.target))) hideNow();
    });
  }

  root.FE.ui.charHover = { initCharHover };
})(window);
