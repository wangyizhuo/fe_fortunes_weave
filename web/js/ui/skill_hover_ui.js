/* 全站技能 Hover 悬浮详情卡片（与技能图鉴 DATA.skills 100% 一致：评级 / 参数 / 效果 / 简评） */
(function (root) {
  const U = root.FE.utils;
  const SL = root.FE.skillsLogic;
  const LL = root.FE.linksLogic;

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};

  function initSkillHover(opts) {
    const { getSkills, getRegistry, getCurrentView } = opts;

    let hoverEl = document.getElementById("skillHoverCard");
    if (!hoverEl) {
      hoverEl = document.createElement("div");
      hoverEl.id = "skillHoverCard";
      hoverEl.className = "sk-hover-card";
      hoverEl.setAttribute("role", "tooltip");
      hoverEl.hidden = true;
      document.body.appendChild(hoverEl);
    }

    let timer = null;
    let anchor = null;

    function lookupSkill(rawName) {
      const list = getSkills();
      if (!rawName || !Array.isArray(list)) return null;
      const reg = getRegistry();
      const canon = reg ? (LL.resolveEntity(reg, "skill", rawName) || rawName) : rawName;
      return list.find(s => s.name === canon) || list.find(s => s.name === rawName) || null;
    }

    function renderHtml(sk) {
      const pTxt = SL.formatSkillParams(sk.params);
      const utHtml = (sk.unitTypes || [])
        .map(u => `<span class="sk-ut ut-${U.esc(u)}">${U.esc(SL.formatUnitTypeLabel(u))}</span>`)
        .join(" ");
      const sub = SL.SKILL_TIER_SUB[sk.rating] ? ` · ${SL.SKILL_TIER_SUB[sk.rating]}` : "";
      return `<div class="skh-head">
          <span class="sk-tier sk-tier-badge tier-${U.esc(sk.rating || "B")}">${U.esc(sk.rating || "B")} 级${sub}</span>
          <b class="skh-name">${U.esc(sk.name)}</b>
          ${sk.enName ? `<span class="sk-en">${U.esc(sk.enName)}</span>` : ""}
        </div>
        <div class="skh-meta">
          ${sk.category ? `<span class="cat-pill">${U.esc(sk.category)}</span>` : ""}
          ${SL.isDisplayableDiscipline(sk.discipline) ? `<span class="cat-pill">${U.esc(sk.discipline)}</span>` : ""}
          ${sk.scopeLabel ? `<span class="cat-pill">${U.esc(sk.scopeLabel)}</span>` : ""}
          ${utHtml}
        </div>
        ${pTxt ? `<div class="sk-params skh-params">${pTxt.split(" · ").map(x => `<span>${U.esc(x)}</span>`).join("")}</div>` : ""}
        <div class="skh-eff">${sk.effect ? U.esc(sk.effect) : `<span class="hint">暂无效果描述</span>`}</div>
        ${sk.review ? `<div class="skh-rev"><b>简评：</b>${U.esc(sk.review)}</div>` : ""}
        <div class="skh-foot">点击跳转技能图鉴详情 →</div>`;
    }

    function position(anchorEl) {
      if (!anchorEl || !hoverEl || hoverEl.hidden) return;
      const r = anchorEl.getBoundingClientRect();
      const cw = hoverEl.offsetWidth || 320;
      const ch = hoverEl.offsetHeight || 160;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = r.left;
      if (left + cw > vw - 12) left = Math.max(12, vw - cw - 12);
      let top = r.bottom + 8;
      if (top + ch > vh - 12) top = Math.max(12, r.top - ch - 8);
      hoverEl.style.left = Math.round(left) + "px";
      hoverEl.style.top = Math.round(top) + "px";
    }

    const SEL = 'a.ent-link[data-ent-kind="skill"], [data-skill-hover]';

    function show(anchorEl) {
      if (!anchorEl || getCurrentView() === "skills") return;
      const rawName = anchorEl.dataset.entName || anchorEl.dataset.skillHover || anchorEl.textContent.trim();
      const sk = lookupSkill(rawName);
      if (!sk) return;
      if (timer) { clearTimeout(timer); timer = null; }
      const chEl = document.getElementById("charHoverCard");
      if (chEl && !chEl.hidden) chEl.hidden = true;
      anchor = anchorEl;
      hoverEl.innerHTML = renderHtml(sk);
      hoverEl.hidden = false;
      position(anchorEl);
    }

    function scheduleHide() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        hoverEl.hidden = true;
        anchor = null;
      }, 120);
    }

    document.addEventListener("mouseover", e => {
      const a = e.target.closest(SEL);
      if (a) { show(a); return; }
      if (hoverEl && hoverEl.contains(e.target) && timer) {
        clearTimeout(timer);
        timer = null;
      }
    });
    document.addEventListener("mouseout", e => {
      const a = e.target.closest(SEL);
      const to = e.relatedTarget;
      if (a && (!to || (!a.contains(to) && !hoverEl.contains(to)))) {
        scheduleHide();
      } else if (hoverEl && hoverEl.contains(e.target) && (!to || (!hoverEl.contains(to) && !(anchor && anchor.contains(to))))) {
        scheduleHide();
      }
    });
    document.addEventListener("focusin", e => {
      const a = e.target.closest(SEL);
      if (a) show(a);
    });
    document.addEventListener("focusout", e => {
      if (e.target.closest(SEL)) scheduleHide();
    });
    window.addEventListener("scroll", () => {
      if (hoverEl.hidden) return;
      if (!anchor || !anchor.isConnected) {
        hoverEl.hidden = true;
        anchor = null;
        return;
      }
      const r = anchor.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) {
        hoverEl.hidden = true;
        anchor = null;
      } else {
        position(anchor);
      }
    }, true);
    window.addEventListener("hashchange", () => { if (!hoverEl.hidden) { hoverEl.hidden = true; anchor = null; } });
    document.addEventListener("click", () => { if (!hoverEl.hidden) { hoverEl.hidden = true; anchor = null; } });
  }

  root.FE.ui.skillHover = { initSkillHover };
})(window);
