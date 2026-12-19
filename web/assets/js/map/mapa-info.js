/**
 * mapa-info.js  ·  LiveTagus (mapa)
 * Dois painéis do mapa que antes eram um cartão e um popup soltos:
 *   • "legenda"  → legenda das cores e símbolos + créditos do mapa e dos
 *                  dados. Abre no botão "i" do canto inferior direito.
 *   • "avisos"   → avisos e informações do /v2/alerts. Abre no botão do canto
 *                  inferior esquerdo (mapa-alerts.js).
 *
 * Usam o mesmo #details-panel/#details-backdrop dos outros painéis (comboio,
 * estação, intermodais, Carris): bottom-sheet no telemóvel, que se fecha a
 * arrastar para baixo, e painel no canto inferior direito no computador.
 * Abrir um destes fecha os outros; se outro abrir por cima, este larga o
 * painel sem lhe tocar (observador do data-state).
 *
 * API: window.MapaInfo.openLegenda() | openAvisos() | close() | isOpen(tipo?)
 *      | refreshAvisos()
 */

(function () {
  "use strict";

  const ESTADO = "info"; // data-state do #details-panel (altura no mapa.html)

  let panel, backdrop;
  let aberto = null; // "legenda" | "avisos" | null
  let vigia = false;

  // Arrasto (swipe para baixo → fechar), como no painel da estação.
  let dragActive = false;
  let dragStartY = 0;
  let dragLastY = 0;
  let dragStartTs = 0;

  function ensureElements() {
    if (panel && backdrop) return;
    panel = document.getElementById("details-panel");
    backdrop = document.getElementById("details-backdrop");
    if (!panel || !backdrop) console.error("[MapaInfo] Elementos DOM ausentes");
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ─── ESTILOS ─────────────────────────────────────────────────────────
  // Próprios (.lti-*), para não dependerem do build do Tailwind.
  function injectStyles() {
    if (document.getElementById("lti-styles")) return;
    const el = document.createElement("style");
    el.id = "lti-styles";
    el.textContent = `
    .lti-kicker{display:flex;align-items:center;gap:.5rem;margin-bottom:.75rem}
    .lti-kicker span:first-child{font-size:9px;font-weight:700;letter-spacing:.3em;text-transform:uppercase;color:#71717a}
    html.dark .lti-kicker span:first-child{color:#a1a1aa}
    .lti-kicker .lti-rule{height:1px;flex:1;max-width:4rem;background:#e4e4e7}
    html.dark .lti-kicker .lti-rule{background:#27272a}
    .lti-sec{font-size:9px;font-weight:700;letter-spacing:.3em;text-transform:uppercase;color:#a1a1aa;margin:0 0 .875rem}
    .lti-sec + *{margin-top:0}
    .lti-block + .lti-block{margin-top:1.5rem;padding-top:1.5rem;border-top:1px solid #f4f4f5}
    html.dark .lti-block + .lti-block{border-top-color:#18181b}
    .lti-leg{display:grid;gap:.875rem}
    .lti-leg li{display:flex;align-items:center;gap:.875rem;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#52525b}
    html.dark .lti-leg li{color:#a1a1aa}
    .lti-sw{flex:none;width:14px;display:flex;justify-content:center}
    .lti-dot{width:9px;height:9px;border-radius:999px;background:var(--c);box-shadow:0 0 7px var(--c)}
    .lti-dot.lti-pisca{animation:lti-pisca 1.6s ease-in-out infinite}
    @keyframes lti-pisca{50%{opacity:.35}}
    .lti-sw svg{width:13px;height:13px}
    .lti-nota{font-size:11px;line-height:1.6;font-weight:300;color:#71717a;margin-top:1.25rem}
    html.dark .lti-nota{color:#a1a1aa}
    .lti-cred{font-size:12px;line-height:1.65;color:#52525b}
    html.dark .lti-cred{color:#a1a1aa}
    .lti-cred dt{font-size:10px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#18181b;margin-top:.875rem}
    html.dark .lti-cred dt{color:#f4f4f5}
    .lti-cred dt:first-child{margin-top:0}
    .lti-cred a{color:inherit;text-decoration:underline;text-underline-offset:2px}
    .lti-cred a:hover{color:#18181b}
    html.dark .lti-cred a:hover{color:#fff}
    .lti-avisos{display:flex;flex-direction:column;gap:.625rem}
    .lti-vazio{padding:2.5rem 0;text-align:center;font-size:11px;letter-spacing:.06em;color:#a1a1aa}
    .lti-tour{width:100%;min-height:44px;border:1px solid #18181b;background:transparent;color:#18181b;
      font:inherit;font-size:10px;font-weight:700;letter-spacing:.25em;text-transform:uppercase;cursor:pointer;
      transition:background .15s,color .15s}
    .lti-tour:hover{background:#18181b;color:#fff}
    html.dark .lti-tour{border-color:#f4f4f5;color:#f4f4f5}
    html.dark .lti-tour:hover{background:#f4f4f5;color:#18181b}
    @media (prefers-reduced-motion:reduce){.lti-dot.lti-pisca{animation:none}}`;
    document.head.appendChild(el);
  }

  // ─── CONTEÚDO ────────────────────────────────────────────────────────
  const LEGENDA = [
    { cor: "#10b981", txt: "A horas · até 2 min" },
    { cor: "#f59e0b", txt: "Atraso de 3 a 9 min" },
    { cor: "#ef4444", txt: "Atraso de 10 min ou mais" },
    { cor: "#f97316", txt: "Possível perturbação", pisca: true },
  ];
  const SETA =
    '<svg viewBox="0 0 24 24" fill="#3b82f6" stroke="white" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="6,3 21,12 6,21"/></svg>';

  // Os créditos do mapa são os do balão do "i" (#lt-atribuicao): um texto só.
  function creditosMapa() {
    const pop = document.getElementById("lt-atribuicao");
    const html = pop ? pop.innerHTML : "";
    // Tira o "Dados Fertagus · Infraestruturas de Portugal" do fim: aqui os
    // dados têm a linha deles.
    return html.replace(/\s*·\s*Dados[\s\S]*$/, "").trim();
  }

  function corpoLegenda() {
    const itens = LEGENDA.map(
      (l) =>
        `<li><span class="lti-sw"><span class="lti-dot${l.pisca ? " lti-pisca" : ""}" style="--c:${l.cor}"></span></span>${escapeHtml(l.txt)}</li>`,
    ).join("");
    return `
      <section class="lti-block">
        <ul class="lti-leg">
          ${itens}
          <li><span class="lti-sw">${SETA}</span>Direção de movimento</li>
        </ul>
        <p class="lti-nota">A posição é estimada com base nos horários e dados em tempo real. Toque no comboio para ver o atraso exato. Aproxime o zoom para ver as carruagens, com a cor da lotação.</p>
      </section>
      <section class="lti-block">
        <button type="button" class="lti-tour" data-lti-tour>Ver o tour do mapa</button>
      </section>
      <section class="lti-block">
        <h3 class="lti-sec">Créditos</h3>
        <dl class="lti-cred">
          <dt>Mapa</dt>
          <dd>${creditosMapa()}</dd>
          <dt>Dados</dt>
          <dd>Fertagus · Infraestruturas de Portugal</dd>
        </dl>
      </section>`;
  }

  function contagem(alerts) {
    const av = alerts.filter((a) => a.tipo === "aviso").length;
    const inf = alerts.length - av;
    const partes = [];
    if (av) partes.push(`${av} ${av === 1 ? "aviso" : "avisos"}`);
    if (inf) partes.push(`${inf} ${inf === 1 ? "informação" : "informações"}`);
    return partes.join(" · ");
  }

  function alertas() {
    const A = window.MapaAlerts;
    return A && typeof A.getAlerts === "function" ? A.getAlerts() : [];
  }

  function corpoAvisos() {
    return `<div class="lti-avisos" data-lti-avisos></div>`;
  }

  function preencherAvisos() {
    const box = panel && panel.querySelector("[data-lti-avisos]");
    if (!box) return;
    const lista = alertas();
    const A = window.MapaAlerts;
    box.innerHTML = "";
    if (!lista.length || !A || typeof A._buildItem !== "function") {
      box.innerHTML = `<p class="lti-vazio">Sem avisos nem informações de momento.</p>`;
      return;
    }
    lista.forEach((a) => box.appendChild(A._buildItem(a)));
  }

  function cabecalho(tipo) {
    let titulo = "Legenda";
    let sub = "Cores, símbolos e créditos";
    if (tipo === "avisos") {
      const lista = alertas();
      titulo = lista.some((a) => a.tipo === "aviso") ? "Avisos" : "Informações";
      sub = contagem(lista) || "Nada de momento";
    }
    return { titulo, sub };
  }

  function shellHtml(tipo) {
    const { titulo, sub } = cabecalho(tipo);
    return `
      <div class="lt-shell flex flex-col h-full">
        <div class="dp-handle md:hidden shrink-0" data-drag-area="1" aria-hidden="true">
          <div class="dp-handle-pill"></div>
        </div>

        <div class="dp-header relative shrink-0 px-6 pt-3 md:pt-safe-ios md:pt-5 pb-5 border-b border-zinc-100 dark:border-zinc-900" data-drag-area="1">
          <button data-details-action="close"
            class="absolute right-4 top-3 md:top-5 w-10 h-10 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
            aria-label="Fechar">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
          <div class="lti-kicker"><span>Mapa ao vivo</span><span class="lti-rule"></span></div>
          <h2 class="text-3xl font-light tracking-tighter text-zinc-900 dark:text-white leading-[1.05]" data-lti-titulo>${escapeHtml(titulo)}</h2>
          <p class="text-[11px] uppercase tracking-[0.2em] text-zinc-500 dark:text-zinc-500 mt-2" data-lti-sub>${escapeHtml(sub)}</p>
        </div>

        <div class="flex-1 overflow-y-auto px-6 pt-5 pb-8" data-details-scroll="1">
          ${tipo === "avisos" ? corpoAvisos() : corpoLegenda()}
        </div>
      </div>`;
  }

  // ─── ARRASTO ─────────────────────────────────────────────────────────
  function pointerY(e) {
    if (e.touches && e.touches.length) return e.touches[0].clientY;
    if (e.changedTouches && e.changedTouches.length)
      return e.changedTouches[0].clientY;
    return e.clientY || 0;
  }
  function isDragAreaTarget(target) {
    let el = target;
    while (el && el !== panel) {
      if (el.dataset && el.dataset.dragArea === "1") return true;
      if (el.dataset && el.dataset.detailsScroll === "1") return false;
      el = el.parentElement;
    }
    return false;
  }
  function onPointerDown(e) {
    if (!aberto) return;
    if (!isDragAreaTarget(e.target)) return;
    if (window.matchMedia("(min-width: 768px)").matches) return;
    dragActive = true;
    dragStartY = pointerY(e);
    dragLastY = dragStartY;
    dragStartTs = Date.now();
    panel.style.transition = "none";
  }
  function onPointerMove(e) {
    if (!dragActive) return;
    const y = pointerY(e);
    dragLastY = y;
    const dy = Math.max(0, y - dragStartY);
    panel.style.transform = `translateY(${dy}px)`;
    if (backdrop && !backdrop.classList.contains("hidden")) {
      backdrop.style.opacity = String(Math.max(0, 1 - dy / 300));
    }
  }
  function onPointerUp() {
    if (!dragActive) return;
    dragActive = false;
    const dy = dragLastY - dragStartY;
    const dt = Date.now() - dragStartTs;
    const velocity = dt > 0 ? dy / dt : 0;
    panel.style.transition = "";
    panel.style.transform = "";
    if (backdrop) backdrop.style.opacity = "";
    if (dy > 110 || (velocity > 0.6 && dy > 40)) close();
  }
  const EVENTOS = [
    ["touchstart", onPointerDown],
    ["touchmove", onPointerMove],
    ["touchend", onPointerUp],
    ["touchcancel", onPointerUp],
    ["pointerdown", onPointerDown],
    ["pointermove", onPointerMove],
    ["pointerup", onPointerUp],
    ["pointercancel", onPointerUp],
  ];
  function attachDragHandlers() {
    EVENTOS.forEach(([n, f]) =>
      panel.addEventListener(
        n,
        f,
        n.startsWith("touch") ? { passive: true } : undefined,
      ),
    );
  }
  function detachDragHandlers() {
    if (!panel) return;
    EVENTOS.forEach(([n, f]) => panel.removeEventListener(n, f));
  }

  // ─── ABRIR / FECHAR ──────────────────────────────────────────────────
  function onKey(e) {
    if (e.key === "Escape") close();
  }
  function onBackdropClick() {
    close();
  }

  // Os outros painéis do #details-panel. Fecham-se antes de este abrir.
  function fecharOutros() {
    const W = window;
    if (W.MapaDetails && W.MapaDetails.isOpen()) W.MapaDetails.close();
    if (W.MapaStation && W.MapaStation.isOpen())
      W.MapaStation.close({ silent: true });
    if (W.MapaCM && W.MapaCM.isOpen()) W.MapaCM.close();
    if (W.GtfsHorarios && W.GtfsHorarios.isOpen()) W.GtfsHorarios.close();
  }

  // Larga o painel sem lhe mexer: listeners fora e estado limpo.
  function largar() {
    aberto = null;
    dragActive = false;
    detachDragHandlers();
    document.removeEventListener("keydown", onKey);
    if (backdrop) backdrop.removeEventListener("click", onBackdropClick);
  }

  // Se outro painel abrir por cima (data-state deixa de ser "info"), este
  // deixa de ser o dono.
  function vigiar() {
    if (vigia || !panel || !window.MutationObserver) return;
    vigia = true;
    new MutationObserver(() => {
      if (aberto && panel.dataset.state !== ESTADO) largar();
    }).observe(panel, { attributes: true, attributeFilter: ["data-state"] });
  }

  function mostrarFundo() {
    backdrop.classList.remove("hidden", "opacity-0", "pointer-events-none");
    backdrop.classList.add("opacity-100");
  }

  function open(tipo) {
    injectStyles();
    ensureElements();
    if (!panel || !backdrop) return;
    // O mesmo botão outra vez fecha.
    if (aberto === tipo) {
      close();
      return;
    }
    const jaEra = !!aberto;
    if (!jaEra) fecharOutros();
    vigiar();

    panel.innerHTML = shellHtml(tipo);
    panel.dataset.state = ESTADO;
    aberto = tipo;
    if (tipo === "avisos") preencherAvisos();
    panel
      .querySelectorAll("[data-details-action='close']")
      .forEach((b) => b.addEventListener("click", () => close()));
    // "Ver o tour do mapa" (mapa-tour.js, carregado a pedido).
    panel.querySelectorAll("[data-lti-tour]").forEach((b) =>
      b.addEventListener("click", () => {
        close();
        if (window.MapaTour) window.MapaTour.iniciar({ rever: true });
      }),
    );

    panel.style.transition = "";
    panel.style.transform = "";
    panel.classList.remove("translate-y-full");
    panel.classList.add("translate-y-0");
    mostrarFundo();
    // Quem fechou antes de nós esconde o fundo uns 360 ms depois.
    if (!jaEra)
      setTimeout(() => {
        if (aberto === tipo && panel.dataset.state === ESTADO) mostrarFundo();
      }, 400);

    if (!jaEra) {
      document.addEventListener("keydown", onKey);
      backdrop.addEventListener("click", onBackdropClick);
      attachDragHandlers();
    }
    if (window.lucide) window.lucide.createIcons();
  }

  function close() {
    ensureElements();
    if (!panel || !backdrop || !aberto) return;
    largar();
    panel.style.transition = "";
    panel.style.transform = "";
    panel.classList.add("translate-y-full");
    panel.classList.remove("translate-y-0");
    panel.dataset.state = "closed";
    backdrop.classList.add("opacity-0", "pointer-events-none");
    backdrop.classList.remove("opacity-100");
    setTimeout(() => {
      if (panel.dataset.state !== "closed") return; // outro já abriu
      backdrop.classList.add("hidden");
      panel.innerHTML = "";
    }, 320);
  }

  // Os avisos chegaram de novo (mapa-alerts.js): atualiza o painel aberto.
  function refreshAvisos() {
    if (aberto !== "avisos" || !panel) return;
    const { titulo, sub } = cabecalho("avisos");
    const t = panel.querySelector("[data-lti-titulo]");
    const s = panel.querySelector("[data-lti-sub]");
    if (t) t.textContent = titulo;
    if (s) s.textContent = sub;
    preencherAvisos();
  }

  window.MapaInfo = {
    openLegenda: () => open("legenda"),
    // abre já com o que há e pede os avisos de novo (mapa-alerts.js);
    // quando chegam, refreshAvisos() atualiza o painel aberto
    openAvisos: () => {
      open("avisos");
      if (window.MapaAlerts) window.MapaAlerts.refresh();
    },
    close,
    isOpen: (tipo) => (tipo ? aberto === tipo : !!aberto),
    refreshAvisos,
  };
})();
