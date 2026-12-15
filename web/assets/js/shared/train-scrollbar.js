/* ============================================================================
 * train-scrollbar.js  ·  LiveTagus
 * Scrollbar personalizada "comboio na linha", plug-and-play e arrastável.
 *
 * <script src="/assets/js/shared/train-scrollbar.js" defer></script>   (CSP: script-src 'self')
 *
 * - Auto-injeta CSS + DOM (document.createElement) + lógica.
 * - Esconde a scrollbar nativa (o scroll da página continua a funcionar).
 * - DESKTOP (≥768px): comboio ~24px numa linha fina (carris + travessas),
 *   centrado e alinhado com o #menu-trigger.
 * - MOBILE (<768px): o MESMO comboio mas mais pequeno, sobre um traço fino,
 *   afastado da margem (respeita ecrãs curvos via safe-area-inset).
 * - ARRASTÁVEL (desktop e mobile): agarra o comboio e arrasta para fazer
 *   scroll, como uma scrollbar normal. Só o comboio capta toques; o resto da
 *   página continua a fazer scroll normalmente.
 * - A seta inverte conforme a direção do scroll (baixo / cima / fundo).
 * - ESTAÇÕES: cada elemento com data-estacao="Nome" vira uma paragem na
 *   linha, no ponto onde o comboio fica quando essa secção chega ao topo.
 *   Toque/clique leva lá; no computador o nome aparece ao passar por cima.
 *   As já passadas ficam cheias, as que faltam ficam vazias.
 * - Põe html.ltts-on (o swiss.css afasta o texto do comboio no telemóvel)
 *   e começa abaixo da barra de avisos (avisos-linha.js), se houver.
 * ========================================================================== */
(function () {
  "use strict";
  if (window.__ltTrainScrollbar) return;
  window.__ltTrainScrollbar = true;

  /* ----------------------------- CONFIG ----------------------------------- */
  const CFG = {
    brand: "#10b981", // cor da marca (Emerald). Azul: "#3b82f6"
    glow: "rgba(16,185,129,.55)", // halo/glow da marca
    frontSrc: "/assets/img/front_fertagus.webp", // frente do comboio
    trainSize: 40, // px — comboio (desktop)
    trainSizeMobile: 20, // px — comboio (mobile, mais pequeno)
    railLineGap: 15, // px — distância entre os dois carris (desktop)
    mobileRightPx: 0, // px — afastamento da margem (mobile / ecrãs curvos)
    gapTop: 14, // px — folga abaixo do menu
    gapBottom: 26, // px — folga acima do fundo
    footerPad: 14, // px — não sobrepor o footer
    breakpoint: 768, // px — corte desktop/mobile
    zIndex: 30,
    triggerSel: "#menu-trigger",
    footerSel: "#global-footer",
    avisosSel: ".lt-av-bar", // barra fixa de avisos (avisos-linha.js)
    stationSel: "[data-estacao]",
  };

  const doc = document.documentElement;
  const isDesktop = () => window.innerWidth >= CFG.breakpoint;

  /* ----------------------------- ESTILOS ---------------------------------- */
  function injectCSS() {
    if (document.getElementById("ltts-style")) return;
    const s = document.createElement("style");
    s.id = "ltts-style";
    s.textContent = `
      /* esconder a scrollbar nativa (scroll continua funcional) */
      html { scrollbar-width: none; -ms-overflow-style: none; }
      html::-webkit-scrollbar, body::-webkit-scrollbar { width:0; height:0; display:none; }

      #ltts-root{
        position:fixed; z-index:${CFG.zIndex};
        pointer-events:none;            /* só o comboio é interativo */
        opacity:0; transition:opacity .45s cubic-bezier(.16,1,.3,1);
        --ltts-brand:${CFG.brand}; --ltts-glow:${CFG.glow};
        --ltts-bg:#fff; --ltts-halo:rgba(255,255,255,.85);
        --ltts-tie:rgba(9,9,11,.13); --ltts-line:rgba(9,9,11,.20);
        --ltts-st:rgba(9,9,11,.55); --ltts-fg:#0a0a0a;
      }
      html.dark #ltts-root{
        --ltts-bg:#09090b; --ltts-halo:rgba(9,9,11,.85);
        --ltts-tie:rgba(255,255,255,.13); --ltts-line:rgba(255,255,255,.20);
        --ltts-st:rgba(255,255,255,.55); --ltts-fg:#fafafa;
      }
      #ltts-root.is-ready{ opacity:1; }

      /* traço/linha */
      .ltts-rail{ position:absolute; inset:0; width:100%; height:100%; display:block; }
      .ltts-tie{ fill:var(--ltts-tie); }
      .ltts-line{ fill:var(--ltts-line); }
      .ltts-track{
        position:absolute; left:50%; top:0; transform:translateX(-50%);
        width:2px; height:100%; border-radius:2px; background:var(--ltts-line);
      }

      /* comboio (tamanho relativo via --ts-size → serve desktop e mobile) */
      .ltts-train{
        position:absolute; left:50%; top:0;
        width:var(--ts-size); height:var(--ts-size);
        --ts-half:calc(var(--ts-size)/2); --ts-gap:calc(var(--ts-size)*0.32);
        transform:translateX(-50%);
        pointer-events:auto; touch-action:none; cursor:grab;
        will-change:transform; /* <-- ALTERADO AQUI */
      }
      .ltts-train.is-drag{ cursor:grabbing; }
      /* área de toque maior (não visível) p/ arrastar com o dedo */
      .ltts-train::before{ content:""; position:absolute; inset:var(--ts-hit,-8px); border-radius:50%; }

      .ltts-disc{ position:absolute; inset:0; }
      .ltts-ring{
        position:absolute; inset:0; border-radius:50%;
        border:2px solid var(--ltts-brand); background:var(--ltts-bg);
        box-shadow:0 0 0 2px var(--ltts-halo), 0 0 12px var(--ltts-glow), 0 1px 4px rgba(0,0,0,.25);
      }
      @media (prefers-reduced-motion: no-preference){
        .ltts-ring{ animation:ltts-pulse 1.8s ease-in-out infinite; }
      }
      @keyframes ltts-pulse{
        0%,100%{ box-shadow:0 0 0 2px var(--ltts-halo), 0 0 12px var(--ltts-glow), 0 1px 4px rgba(0,0,0,.25); }
        50%{ box-shadow:0 0 0 2px var(--ltts-halo), 0 0 0 5px var(--ltts-glow), 0 0 18px var(--ltts-brand), 0 1px 4px rgba(0,0,0,.25); }
      }.ltts-front{ position:absolute; inset:0; object-fit:contain; display:block; transform: scale(0.7); }
      .ltts-fallback{ position:absolute; inset:16%; display:grid; place-items:center; }
      .ltts-fallback svg{ width:100%; height:100%; }

      .ltts-arrow{
        position:absolute; left:50%; top:50%;
        width:calc(var(--ts-size)*0.58); height:calc(var(--ts-size)*0.58);
        transform:translate(-50%,-50%) translateY(calc(var(--ts-half) + var(--ts-gap))) rotate(90deg);
        transition:transform .45s cubic-bezier(.16,1,.3,1);
        filter:drop-shadow(0 1px 2px rgba(0,0,0,.35)); pointer-events:none;
      }
      .ltts-train.is-up .ltts-arrow{
        transform:translate(-50%,-50%) translateY(calc((var(--ts-half) + var(--ts-gap)) * -1)) rotate(-90deg);
      }
      .ltts-arrow svg{ width:100%; height:100%; display:block; }

      /* estações (data-estacao) */
      .ltts-st{
        position:absolute; left:50%; top:0; z-index:0;
        width:var(--st-size); height:var(--st-size); margin:0; padding:0;
        border:2px solid var(--ltts-st); border-radius:50%;
        background:var(--ltts-bg); cursor:pointer; pointer-events:auto;
        font:inherit; color:inherit; -webkit-tap-highlight-color:transparent;
        transition:background-color .15s, border-color .15s;
      }
      .ltts-st.is-past{ background:var(--ltts-brand); border-color:var(--ltts-brand); }
      .ltts-st::before{ content:""; position:absolute; inset:-10px; border-radius:50%; }
      .ltts-st-n{
        position:absolute; right:calc(100% + 12px); top:50%;
        transform:translate(4px,-50%); opacity:0; pointer-events:none;
        padding:4px 8px; white-space:nowrap;
        font-family:"Inter",sans-serif; font-size:14px; font-weight:600; line-height:1.2;
        background:var(--ltts-bg); color:var(--ltts-fg); border:1px solid var(--ltts-line);
        transition:opacity .15s, transform .15s;
      }
      .ltts-st:hover .ltts-st-n, .ltts-st:focus-visible .ltts-st-n{ opacity:1; transform:translate(0,-50%); }
      .ltts-st:focus-visible{ outline:2px solid var(--ltts-brand); outline-offset:3px; }
      .ltts-train{ z-index:1; }

      @media (prefers-reduced-motion: reduce){
        #ltts-root, .ltts-arrow, .ltts-st, .ltts-st-n { transition:none; }
      }
    `;
    document.head.appendChild(s);
  }

  /* ----------------------- SVG da linha (desktop) ------------------------- */
  function buildRailSVG(w) {
    const tieGap = 14,
      tieH = 3,
      tieW = Math.max(14, CFG.railLineGap + 8);
    const railTh = 2,
      cx = w / 2;
    const tieX = cx - tieW / 2;
    const r1 = cx - CFG.railLineGap / 2 - railTh / 2;
    const r2 = cx + CFG.railLineGap / 2 - railTh / 2;
    const uid = "ltts-ties-" + Math.random().toString(36).slice(2, 7);
    return (
      '<svg class="ltts-rail" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs><pattern id="' +
      uid +
      '" x="0" y="0" width="' +
      w +
      '" height="' +
      tieGap +
      '" patternUnits="userSpaceOnUse">' +
      '<rect class="ltts-tie" x="' +
      tieX +
      '" y="' +
      (tieGap - tieH) / 2 +
      '" width="' +
      tieW +
      '" height="' +
      tieH +
      '" rx="' +
      tieH / 2 +
      '"></rect></pattern></defs>' +
      '<rect x="0" y="0" width="100%" height="100%" fill="url(#' +
      uid +
      ')"></rect>' +
      '<rect class="ltts-line" x="' +
      r1 +
      '" y="0" width="' +
      railTh +
      '" height="100%" rx="' +
      railTh / 2 +
      '"></rect>' +
      '<rect class="ltts-line" x="' +
      r2 +
      '" y="0" width="' +
      railTh +
      '" height="100%" rx="' +
      railTh / 2 +
      '"></rect>' +
      "</svg>"
    );
  }

  /* ----------------------- comboio (desktop + mobile) --------------------- */
  function buildTrain(sizePx, hitPx) {
    const t = document.createElement("div");
    t.className = "ltts-train";
    t.style.setProperty("--ts-size", sizePx + "px");
    t.style.setProperty("--ts-hit", hitPx + "px");
    t.setAttribute("role", "scrollbar");
    t.setAttribute("aria-label", "Posição na página (arrastável)");
    t.innerHTML =
      '<div class="ltts-disc">' +
      '<span class="ltts-ring"></span>' +
      '<img class="ltts-front" src="' +
      CFG.frontSrc +
      '" alt="" aria-hidden="true">' +
      "</div>" +
      '<div class="ltts-arrow">' +
      '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<polygon points="6,3 21,12 6,21" style="fill:var(--ltts-brand);stroke:#fff;" stroke-width="1.8" stroke-linejoin="round"></polygon>' +
      "</svg></div>";

    const img = t.querySelector(".ltts-front");
    img.addEventListener("error", () => {
      img.remove();
      const fb = document.createElement("span");
      fb.className = "ltts-fallback";
      fb.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M7 4.5h10a2 2 0 0 1 2 2V15a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 15V6.5a2 2 0 0 1 2-2Z" style="fill:var(--ltts-brand);opacity:.18"></path>' +
        '<path d="M7 4.5h10a2 2 0 0 1 2 2V15a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 15V6.5a2 2 0 0 1 2-2Z" style="stroke:var(--ltts-brand)" stroke-width="1.5"></path>' +
        '<rect x="7.5" y="7.5" width="9" height="4" rx="1" style="fill:var(--ltts-brand)"></rect>' +
        '<circle cx="8.5" cy="14.5" r="1" style="fill:var(--ltts-brand)"></circle>' +
        '<circle cx="15.5" cy="14.5" r="1" style="fill:var(--ltts-brand)"></circle></svg>';
      t.querySelector(".ltts-disc").appendChild(fb);
    });

    attachDrag(t);
    return t;
  }

  /* ------------------------- arrastar (drag) ------------------------------ */
  function attachDrag(handle) {
    let dragging = false;
    const moveTo = (clientY) => {
      const trackH = parseFloat(root.style.height) || 0;
      const span = Math.max(1, trackH - curTrainSize);
      let top = clientY - baseTop - curTrainSize / 2;
      top = Math.min(span, Math.max(0, top));
      const max = Math.max(0, doc.scrollHeight - window.innerHeight);
      window.scrollTo(0, (top / span) * max);
    };
    handle.addEventListener("pointerdown", (e) => {
      dragging = true;
      handle.classList.add("is-drag");
      try {
        handle.setPointerCapture(e.pointerId);
      } catch (_) {}
      document.body.style.userSelect = "none";
      moveTo(e.clientY);
      e.preventDefault();
    });
    handle.addEventListener("pointermove", (e) => {
      if (dragging) {
        moveTo(e.clientY);
        e.preventDefault();
      }
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove("is-drag");
      document.body.style.userSelect = "";
      try {
        handle.releasePointerCapture(e.pointerId);
      } catch (_) {}
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /* ----------------------------- ESTAÇÕES --------------------------------- */
  const reduceMotion = () =>
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Um botão por secção marcada. O alvo (scroll) é calculado em measure().
  function buildStations() {
    stations = [];
    document.querySelectorAll(CFG.stationSel).forEach((el) => {
      const nome = (el.getAttribute("data-estacao") || "").trim();
      if (!nome) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ltts-st";
      b.tabIndex = -1; // as secções já se alcançam pelo teclado
      b.setAttribute("aria-label", "Ir para: " + nome);
      const n = document.createElement("span");
      n.className = "ltts-st-n";
      n.textContent = nome;
      b.appendChild(n);
      const st = { el, b, alvo: 0, off: false };
      b.addEventListener("click", () => {
        window.scrollTo({
          top: st.alvo,
          behavior: reduceMotion() ? "auto" : "smooth",
        });
      });
      root.appendChild(b);
      stations.push(st);
    });
  }

  // Onde a página tem de estar para a secção ficar logo abaixo do menu.
  function measure() {
    const max = Math.max(0, doc.scrollHeight - window.innerHeight);
    const y = window.scrollY || doc.scrollTop || 0;
    const topo = baseTop - CFG.gapTop;
    stations.forEach((st) => {
      // secção escondida (p.ex. noutro separador): a estação sai da linha
      const r = st.el.getBoundingClientRect();
      st.off = st.el.offsetParent === null || r.height === 0;
      st.b.hidden = st.off;
      // scroll-margin-top da secção: folga para barras fixas da página
      const sm = parseFloat(getComputedStyle(st.el).scrollMarginTop) || 0;
      const t = r.top + y - topo - sm;
      st.alvo = Math.min(max, Math.max(0, Math.round(t)));
    });
  }

  /* ------------------------------ ESTADO ---------------------------------- */
  let root,
    train,
    stations = [],
    mode = null, // 'desktop' | 'mobile'
    builtRailW = 0,
    baseTop = 0,
    lastScroll = 0,
    curTrainSize = CFG.trainSize,
    idleT = null,
    ticking = false,
    started = false;

  const W_DESKTOP = CFG.trainSize + 6;

  function anchor() {
    const trigger = document.querySelector(CFG.triggerSel);
    if (!trigger) return null;
    const line = trigger.querySelector("span") || trigger;
    const lr = line.getBoundingClientRect();
    const header = trigger.closest("header");
    const hb = header
      ? header.getBoundingClientRect().bottom
      : trigger.getBoundingClientRect().bottom;
    if (lr.width === 0 && hb === 0) return null;
    return { centerX: lr.left + lr.width / 2, headerBottom: topo(hb) };
  }

  // Fundo do menu ou, se houver, da barra de avisos (fixa, encolhe no scroll).
  function topo(hb) {
    const av = document.querySelector(CFG.avisosSel);
    // fixa: offsetParent é sempre null, por isso vê-se pelas caixas
    if (av && av.getClientRects().length) {
      const b = av.getBoundingClientRect().bottom;
      if (b > hb) return b;
    }
    return hb;
  }

  function buildForMode(next) {
    mode = next;
    root.innerHTML = "";
    builtRailW = 0;
    if (mode === "desktop") {
      curTrainSize = CFG.trainSize;
      train = buildTrain(CFG.trainSize, -6); // a linha (SVG) é inserida no layout
      root.appendChild(train);
    } else {
      curTrainSize = CFG.trainSizeMobile;
      const track = document.createElement("div");
      track.className = "ltts-track";
      root.appendChild(track);
      train = buildTrain(CFG.trainSizeMobile, -10);
      root.appendChild(train);
    }
    root.style.setProperty("--st-size", mode === "desktop" ? "12px" : "10px");
    buildStations();
  }

  function ensureRailSVG(w) {
    if (mode !== "desktop") return;
    if (w !== builtRailW) {
      builtRailW = w;
      const old = root.querySelector(".ltts-rail");
      if (old) old.remove();
      root.insertAdjacentHTML("afterbegin", buildRailSVG(w));
    }
  }

  function layout() {
    const want = isDesktop() ? "desktop" : "mobile";
    if (want !== mode) buildForMode(want);

    const a = anchor();
    if (!a) {
      root.classList.remove("is-ready");
      return;
    }
    baseTop = a.headerBottom + CFG.gapTop;

    if (mode === "desktop") {
      const w = W_DESKTOP;
      ensureRailSVG(w);
      root.style.right = "";
      root.style.width = w + "px";
      root.style.left = a.centerX - w / 2 + "px";
    } else {
      const w = curTrainSize + 12;
      root.style.left = "";
      root.style.width = w + "px";
      // afastado da margem + respeita o recorte de ecrãs curvos
      root.style.right = `max(${CFG.mobileRightPx}px, env(safe-area-inset-right, 0px))`;
    }
    root.style.top = baseTop + "px";
    measure();
    update();
  }

  function setUp(up) {
    if (train) train.classList.toggle("is-up", up);
  }

  function update() {
    const scrollTop = window.scrollY || doc.scrollTop || 0;
    const max = doc.scrollHeight - window.innerHeight;
    if (max <= 4) {
      root.classList.remove("is-ready");
      return;
    }

    // a barra de avisos encolhe ao descer: a linha acompanha
    const hdr = document.querySelector(CFG.triggerSel);
    const header = hdr && hdr.closest("header");
    if (header) {
      const t = topo(header.getBoundingClientRect().bottom) + CFG.gapTop;
      if (Math.abs(t - baseTop) > 0.5) {
        baseTop = t;
        root.style.top = baseTop + "px";
      }
    }

    // fundo dinâmico: encolhe acima do footer (sem o sobrepor)
    let bottomY = window.innerHeight - CFG.gapBottom;
    const footer = document.querySelector(CFG.footerSel);
    if (footer) {
      const fr = footer.getBoundingClientRect();
      if (fr.top < bottomY)
        bottomY = Math.max(baseTop + 60, fr.top - CFG.footerPad);
    }
    const trackH = Math.max(0, bottomY - baseTop);
    root.style.height = trackH + "px";

    const progress = Math.min(1, Math.max(0, scrollTop / max));
    const span = Math.max(0, trackH - curTrainSize);
    const yPos = progress * span;
    train.style.transform = `translate(-50%, ${yPos}px)`;

    // estações: no ponto onde fica o centro do comboio quando lá chega
    stations.forEach((st) => {
      if (st.off) return;
      const y = (st.alvo / max) * span + curTrainSize / 2;
      st.b.style.transform = `translate(-50%, calc(${y}px - 50%))`;
      st.b.classList.toggle("is-past", scrollTop >= st.alvo - 2);
    });

    // seta: baixo por defeito; cima ao subir ou no fundo
    const atBottom = progress >= 0.992;
    const goingUp = scrollTop < lastScroll - 1;
    const goingDown = scrollTop > lastScroll + 1;
    if (atBottom || goingUp) setUp(true);
    else if (goingDown) setUp(false);
    clearTimeout(idleT);
    if (!atBottom) idleT = setTimeout(() => setUp(false), 700);

    lastScroll = scrollTop;
    if (!root.classList.contains("is-ready")) root.classList.add("is-ready");
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      update();
      ticking = false;
    });
  }

  function start() {
    if (started) return;
    started = true;
    injectCSS();

    root = document.createElement("div");
    root.id = "ltts-root";
    document.body.appendChild(root);
    doc.classList.add("ltts-on");

    layout();
    // a página muda de altura (mapa, pesquisa, avisos): refaz as estações
    if (stations.length && "ResizeObserver" in window) {
      let rT = null;
      new ResizeObserver(() => {
        clearTimeout(rT);
        rT = setTimeout(layout, 150);
      }).observe(document.body);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", layout, { passive: true });
    // a barra de avisos acaba de encolher depois do último scroll
    document.addEventListener("transitionend", (e) => {
      const t = e.target;
      if (t && t.closest && t.closest(CFG.avisosSel)) onScroll();
    });
    window.addEventListener(
      "orientationchange",
      () => setTimeout(layout, 120),
      { passive: true },
    );
    window.addEventListener("load", () => setTimeout(layout, 60), {
      once: true,
    });
  }

  /* -------- esperar que o menu.js injete o #menu-trigger ------------------ */
  function waitForMenu() {
    if (document.querySelector(CFG.triggerSel)) return start();
    let tries = 0;
    const iv = setInterval(() => {
      if (document.querySelector(CFG.triggerSel)) {
        clearInterval(iv);
        start();
      } else if (++tries > 60) clearInterval(iv);
    }, 60);
    const nav = document.getElementById("global-nav");
    if (nav && "MutationObserver" in window) {
      const mo = new MutationObserver(() => {
        if (document.querySelector(CFG.triggerSel)) {
          mo.disconnect();
          clearInterval(iv);
          start();
        }
      });
      mo.observe(nav, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", waitForMenu);
  } else {
    waitForMenu();
  }
})();
