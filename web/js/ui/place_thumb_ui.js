/* 全站地点缩略图高清悬浮预览卡片（悬停任意行内地点或小缩略图即展示 240×164 本地大地图局部裁剪 + 双链快捷操作） */
(function (root) {
  const U = root.FE.utils;
  const PL = root.FE.placeLinksLogic;

  function bindPlaceThumbHover(viewEl, opts) {
    if (!viewEl || !PL) return;
    const getExploreData = (opts && opts.getExploreData) || (() => null);

    let card = document.getElementById("placeThumbHoverCard");
    if (!card) {
      card = document.createElement("div");
      card.id = "placeThumbHoverCard";
      card.className = "pl-hover-card";
      card.setAttribute("role", "tooltip");
      card.hidden = true;
      document.body.appendChild(card);
    }

    let hideTimer = null;
    let activeTrigger = null;

    function hideNow() {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      card.hidden = true;
      activeTrigger = null;
    }

    function scheduleHide() {
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        card.hidden = true;
        activeTrigger = null;
      }, 150);
    }

    function positionCard(anchor) {
      if (!anchor || card.hidden) return;
      const r = anchor.getBoundingClientRect();
      const cw = card.offsetWidth || 264;
      const ch = card.offsetHeight || 240;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = r.left;
      if (left + cw > vw - 12) left = vw - cw - 12;
      if (left < 12) left = 12;
      let top = r.bottom + 8;
      if (top + ch > vh - 12) top = r.top - ch - 8;
      if (top < 12) top = 12;
      card.style.left = Math.round(left) + "px";
      card.style.top = Math.round(top) + "px";
    }

    function readPlaceData(el) {
      if (!el) return null;
      const x = Number(el.dataset.plX);
      const y = Number(el.dataset.plY);
      const name = el.dataset.plName || "";
      if (!name || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return {
        name,
        x,
        y,
        kind: el.dataset.plKind || "",
        region: el.dataset.plRegion || "",
        nearestStation: el.dataset.plStn || "",
        feMapUrl: el.dataset.plFe || "",
        chapterNodeId: el.dataset.plNode || "",
        exploreSpotId: el.dataset.plSpot || "",
        scope: el.dataset.plScope || el.dataset.plJump || "chapter",
      };
    }

    function showCard(trigger) {
      const p = readPlaceData(trigger);
      if (!p) return;
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
      activeTrigger = trigger;
      const data = getExploreData() || {};
      const mapImage = data.mapImage || "./assets/world_map.jpg";
      const mapWidth = data.mapWidth || 3328;
      const mapHeight = data.mapHeight || 2560;
      const W = 240, H = 160;
      const crop = PL.computeMapThumbCrop(p.x, p.y, {
        mapWidth,
        mapHeight,
        width: W,
        height: H,
        cropWidth: 860,
      });

      const metaBits = [
        p.kind ? `<span class="cat-pill">${U.esc(p.kind)}</span>` : "",
        p.region ? `<span>${U.esc(p.region)}</span>` : "",
        p.nearestStation ? `<span>近 <b>${U.esc(p.nearestStation)}</b></span>` : "",
      ].filter(Boolean).join(" ");

      card.innerHTML = `
        <div class="plh-hd">
          <b>${U.esc(p.name)}</b>
          <div class="plh-meta">${metaBits}</div>
        </div>
        <div class="plh-map" style="width:${W}px;height:${H}px;background-image:url('${U.esc(mapImage)}');background-size:${crop.bgWidth}px ${crop.bgHeight}px;background-position:${crop.bgPosX}px ${crop.bgPosY}px">
          <span class="plh-ring" style="left:${crop.dotX}px;top:${crop.dotY}px"></span>
          <span class="plh-dot" style="left:${crop.dotX}px;top:${crop.dotY}px"></span>
          <span class="plh-lbl" style="left:${Math.min(W - 92, Math.max(6, crop.dotX + 10))}px;top:${Math.min(H - 24, Math.max(6, crop.dotY - 12))}px">${U.esc(p.name)}</span>
        </div>
        <div class="plh-acts">
          <button type="button" class="btn ghost" data-pl-jump="${U.esc(p.scope)}" data-pl-name="${U.esc(p.name)}" data-pl-x="${U.esc(String(p.x))}" data-pl-y="${U.esc(String(p.y))}" data-pl-node="${U.esc(p.chapterNodeId)}" data-pl-spot="${U.esc(p.exploreSpotId)}" data-pl-fe="${U.esc(p.feMapUrl)}" data-pl-kind="${U.esc(p.kind)}" data-pl-region="${U.esc(p.region)}" data-pl-stn="${U.esc(p.nearestStation)}">📍 本站地图定位</button>
          ${p.feMapUrl ? `<a class="btn pri" href="${U.esc(p.feMapUrl)}" target="_blank" rel="noopener">fireemblem.top ↗</a>` : ""}
        </div>
      `;
      card.hidden = false;
      positionCard(trigger);
    }

    viewEl.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      const trig = e.target && e.target.closest ? e.target.closest(".pl-ref, .pl-card-thumb") : null;
      if (!trig) return;
      if (trig === activeTrigger && !card.hidden) return;
      showCard(trig);
    });

    viewEl.addEventListener("pointerout", (e) => {
      if (!activeTrigger) return;
      const to = e.relatedTarget;
      if (to && (card.contains(to) || activeTrigger.contains(to))) return;
      scheduleHide();
    });

    card.addEventListener("pointerenter", () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });
    card.addEventListener("pointerleave", () => scheduleHide());
    card.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest("[data-pl-jump]") : null;
      if (btn && typeof opts.onJump === "function") {
        hideNow();
        opts.onJump(readPlaceData(btn));
      }
    });
    window.addEventListener("scroll", hideNow, { passive: true });
    window.addEventListener("hashchange", hideNow);
  }

  root.FE = root.FE || {};
  root.FE.ui = root.FE.ui || {};
  root.FE.ui.bindPlaceThumbHover = bindPlaceThumbHover;
})(window);
