/**
 * mapa-station.js  ·  LiveTagus (mapa)
 * Modal de detalhes de uma ESTAÇÃO no mapa: próximas partidas por sentido.
 *
 * v3 (2026-06): a renderização das partidas passou para o módulo PARTILHADO
 * window.Partidas (partidas.js) — o mesmo usado na página /estacao. Aqui ficam
 * apenas: gestão da sheet (#details-panel/#details-backdrop reaproveitados do
 * mapa-details), drag-to-close, e a ponte de clique no comboio (o comboio abre
 * no MESMO painel, com um botão "Partidas" para voltar a esta estação):
 *   • Comboio AO VIVO  → abre o detalhe rico do mapa (MapaDetails) com o objeto
 *     completo (nós + geo) resolvido a partir da fonte de comboios do mapa.
 *   • Não-vivo (extra/programado/suprimido) → o Partidas trata (sheet própria
 *     com o percurso via trip/:id da v2 ou via JSON de horários).
 *
 * Edge cases (manutenção, IP/API offline, modo offline, trajetos anormais, sem
 * partidas) são todos tratados dentro do Partidas.
 */

(function () {
  "use strict";

  let panel, backdrop;
  let currentStation = null;
  // Hora (epoch ms) a partir da qual as partidas interessam. Vem de quem abre o
  // painel — por exemplo, o percurso de um comboio da CP que faz ligação aqui:
  // só as partidas que a pessoa consegue apanhar à chegada.
  let currentFrom = null;
  let partidasCtrl = null;
  let trainsSource = null; // () => Array (comboios processados do mapa)

  // Drag state
  let dragActive = false;
  let dragStartY = 0;
  let dragLastY = 0;
  let dragStartTs = 0;

  function ensureElements() {
    if (panel && backdrop) return;
    panel = document.getElementById("details-panel");
    backdrop = document.getElementById("details-backdrop");
    if (!panel || !backdrop)
      console.error("[MapaStation] Elementos DOM ausentes");
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ─── LIGAÇÕES DA ESTAÇÃO ─────────────────────────────────────────────
  // No cabeçalho, ao lado da cruz, um botão por ligação da estação: Metro,
  // MTS, CP e Carris Metropolitana (esta abre todas as paragens da estação).
  // São iguais aos botões do percurso de um comboio e usam a mesma lista e o
  // mesmo comportamento: window.MapaLigacoes (mapa-details.js). Substituem o
  // botão da CP, que só existia nas estações partilhadas com a CP.
  const LIG_LOGO = {
    ml: { src: "/assets/img/logos/metro.png", nome: "Metro de Lisboa" },
    mts: { src: "/assets/img/logos/mts.png", nome: "Metro Sul do Tejo" },
    cp: { src: "/assets/img/logos/cp.png", nome: "CP" },
    cm: { src: "/assets/img/logos/cm-light.svg", nome: "Carris Metropolitana" },
  };
  let ligAlvos = []; // alvos dos botões desenhados agora (índice = data-lts-lig)
  let ligTentativas = 0;
  let ligTimer = null;

  function ligacoesDe(station) {
    const L = window.MapaLigacoes;
    if (!L || typeof L.list !== "function" || !station) return [];
    try {
      return (L.list(station.name) || []).filter((a) => a && LIG_LOGO[a.op]);
    } catch (_) {
      return [];
    }
  }

  function ligacoesHtml(alvos, station) {
    if (!alvos.length) return "";
    return `<div class="lts-ligs" data-lts-ligs role="group" aria-label="Ligações em ${escapeHtml(station.name)}">${alvos
      .map((a, i) => {
        const l = LIG_LOGO[a.op];
        return `<button type="button" class="lts-lig" data-lts-lig="${i}"
          title="${escapeHtml(l.nome)} · ${escapeHtml(a.name || station.name)}"
          aria-label="Ver ${escapeHtml(l.nome)} em ${escapeHtml(a.name || station.name)}">
          <img src="${l.src}" alt="" data-lts-lig-img></button>`;
      })
      .join("")}</div>`;
  }

  // Desenha (ou volta a desenhar) os botões no cabeçalho aberto. A linha do
  // "FERTAGUS" ganha espaço à direita para nunca ficar por baixo deles.
  function desenharLigacoes(station) {
    // O #details-panel é partilhado: só mexe se ainda for esta estação.
    if (
      !panel ||
      currentStation !== station ||
      panel.dataset.state !== "station"
    )
      return;
    const header = panel.querySelector(".dp-header");
    if (!header) return;
    const alvos = ligacoesDe(station);
    const chave = alvos.map((a) => a.op + ":" + (a.stopId || a.name)).join("|");
    const atual = header.querySelector("[data-lts-ligs]");
    if (atual && atual.dataset.chave === chave) return;
    if (atual) atual.remove();
    ligAlvos = alvos;
    const linha = header.querySelector("[data-lts-linha]");
    if (linha) {
      const n = alvos.length;
      // cruz (3.5rem) + botões de 30px com 5px entre eles + folga (em ecrãs
      // com menos de 360px os botões são de 26px: sobra um pouco mais)
      linha.style.paddingRight = n ? `${56 + n * 30 + (n - 1) * 5 + 8}px` : "";
    }
    if (!alvos.length) return;
    header.insertAdjacentHTML("afterbegin", ligacoesHtml(alvos, station));
    const grupo = header.querySelector("[data-lts-ligs]");
    if (grupo) grupo.dataset.chave = chave;
    ligarBotoesLigacoes();
  }

  // As ligações dependem do ficheiro de ligações, do cruzamento com a CP e
  // das paragens da Carris — tudo assíncrono. A sheet abre com o que já há e
  // os botões entram quando os dados chegarem (a Carris pode demorar um
  // pouco mais: volta a ver algumas vezes enquanto a estação estiver aberta).
  function atualizarLigacoes(station) {
    clearTimeout(ligTimer);
    ligTentativas = 0;
    desenharLigacoes(station);
    const G = window.GtfsHorarios;
    const L = window.MapaLigacoes;
    const esperas = [];
    if (L && typeof L.load === "function") esperas.push(L.load());
    if (G && typeof G.sharedFertagusCp === "function")
      esperas.push(G.sharedFertagusCp());
    Promise.all(esperas.map((p) => Promise.resolve(p).catch(() => {})))
      .then(() => {
        desenharLigacoes(station);
        verCarrisMaisTarde(station);
      })
      .catch(() => {});
  }
  function verCarrisMaisTarde(station) {
    const CM = window.MapaCM;
    const temCarris = ligAlvos.some((a) => a.op === "cm");
    const carrisPronta =
      CM && typeof CM.getStops === "function" && CM.getStops().length > 0;
    if (temCarris || carrisPronta || ligTentativas >= 5) return;
    ligTentativas++;
    ligTimer = setTimeout(() => {
      if (!isOpen() || currentStation !== station) return;
      desenharLigacoes(station);
      verCarrisMaisTarde(station);
    }, 1200);
  }

  function ligarBotoesLigacoes() {
    panel.querySelectorAll("[data-lts-lig]").forEach((b) => {
      if (b.dataset.bound === "1") return;
      b.dataset.bound = "1";
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const alvo = ligAlvos[Number(b.getAttribute("data-lts-lig"))];
        const L = window.MapaLigacoes;
        if (!alvo || !L || typeof L.open !== "function") return;
        // Se a estação foi aberta com uma hora (ex.: chegada de um comboio da
        // CP), a ligação segue a partir dessa hora; senão, a partir de agora.
        const destino = Object.assign({}, alvo, {
          fromTime: currentFrom != null ? currentFrom : undefined,
        });
        close({ silent: true });
        window.LTEvento?.("ligacao_abrir", { operador: alvo.op });
        setTimeout(() => {
          if (window.LTEvento)
            window.LTEvento.de("ligacao", () => L.open(destino));
          else L.open(destino);
        }, 140);
      });
    });
    // Sem onerror inline (CSP): sem logótipo, o botão sairia vazio.
    panel.querySelectorAll("[data-lts-lig-img]").forEach((img) => {
      if (img.dataset.bound === "1") return;
      img.dataset.bound = "1";
      img.addEventListener(
        "error",
        function () {
          const b = this.closest(".lts-lig");
          if (b) b.remove();
        },
        { once: true },
      );
    });
  }

  function injectLigStyles() {
    if (document.getElementById("lts-lig-styles")) return;
    const el = document.createElement("style");
    el.id = "lts-lig-styles";
    // Os mesmos botões do percurso (.dp-lig do detalhes-comboio.js), à
    // esquerda da cruz e centrados com ela (mesmo top e altura de 40px).
    el.textContent = `
    .lts-ligs{position:absolute;right:3.5rem;top:.75rem;height:40px;display:flex;align-items:center;gap:5px;z-index:1}
    @media (min-width:768px){.lts-ligs{top:1.25rem}}
    .lts-lig{width:30px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;
      border-radius:999px;border:1px solid rgba(0,0,0,.55);background:#fff;cursor:pointer;
      transition:transform .12s ease,box-shadow .16s ease}
    html.dark .lts-lig{border-color:rgba(255,255,255,.4)}
    .lts-lig img{width:18px;height:18px;object-fit:contain;display:block}
    @media (max-width:359.98px){.lts-ligs{gap:4px}.lts-lig{width:26px;height:26px}.lts-lig img{width:15px;height:15px}}
    .lts-lig:hover{box-shadow:0 2px 8px rgba(0,0,0,.16)}
    .lts-lig:active{transform:scale(.9)}
    .lts-lig:focus-visible{outline:2px solid rgb(59 130 246);outline-offset:2px}
    @media (prefers-reduced-motion:reduce){.lts-lig{transition:none}}`;
    document.head.appendChild(el);
  }

  // ─── SHELL DO PAINEL ─────────────────────────────────────────────────
  // A estação como o mapa-favoritos.js a conhece (a estrela).
  function refFavorito(station) {
    return {
      op: "fertagus",
      id: station.key,
      name: station.name,
      lat: station.lat,
      lng: station.lng,
    };
  }
  function favoritoHtml(station) {
    return window.MapaFavoritos
      ? window.MapaFavoritos.botaoHtml(refFavorito(station))
      : "";
  }

  function shellHtml(station) {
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
          ${favoritoHtml(station)}

          <div class="flex items-center gap-2 mb-3" data-lts-linha>
            <img src="./assets/img/logos/fertagus.png" alt="MTS" class="w-5 h-5 object-contain" onerror="this.style.display='none'">
            <span class="text-[9px] font-bold tracking-[0.3em] uppercase text-blue-600 dark:text-blue-400">Fertagus</span>
            <span class="h-px flex-1 max-w-16 bg-zinc-200 dark:bg-zinc-800"></span>
          </div>
          <h2 class="text-3xl font-light tracking-tighter text-zinc-900 dark:text-white leading-[1.05]">
            ${escapeHtml(station.name)}
          </h2>
          <p class="text-[11px] uppercase tracking-[0.2em] text-zinc-500 dark:text-zinc-500 mt-2">Próximas Partidas</p>
        </div>

        <div class="flex-1 overflow-y-auto px-5 pt-5 pb-2" data-details-scroll="1">
          <div data-ltp-mount="1"></div>
          <div class="px-1 py-6 text-center">
            <p class="text-[9px] leading-relaxed text-zinc-400 dark:text-zinc-600 tracking-wide max-w-xs mx-auto">
              Partidas ao vivo ou previstas no horário. Os dados podem variar em função da Fertagus/Infraestruturas de Portugal.
            </p>
          </div>
        </div>
      </div>`;
  }

  // O comboio aberto daqui ocupa o mesmo painel. O botão "Partidas" dele
  // volta a esta estação (com o mesmo filtro de hora), para se poderem ver
  // vários comboios seguidos. É chamado no mesmo instante em que o painel do
  // comboio fecha: o painel não desce. O X fecha tudo.
  function voltarAEstacao() {
    const estacao = currentStation;
    const from = currentFrom;
    return function () {
      if (isOpen()) return; // entretanto abriu-se outra estação
      const abrir = () =>
        open(estacao, from != null ? { fromTime: from } : undefined);
      // Voltar atrás não conta como estação aberta.
      if (window.LTEvento) window.LTEvento.de(null, abrir);
      else abrir();
    };
  }

  // Troca a estação pelo comboio sem fechar o painel: o fecho e a abertura
  // acontecem antes de o browser desenhar. No telemóvel abre expandido, a
  // altura mais perto da da estação.
  function abrirComboioAqui(train) {
    const voltar = voltarAEstacao();
    const entrada = currentStation && currentStation.key;
    close({ silent: true });
    window.LTEvento?.("comboio_abrir", { origem: "toque" });
    window.MapaDetails.open(train, {
      entrada,
      semFoco: true,
      state: "expanded",
      voltar,
    });
  }

  // ─── CLIQUE NUM COMBOIO AO VIVO (caso 1) ─────────────────────────────
  function onLiveTrain(dep) {
    const src = trainsSource && trainsSource();
    const full = Array.isArray(src)
      ? src.find((t) => String(t.id) === String(dep.id))
      : null;
    // O painel abre SEM foco do percurso: o mapa continua na estação.
    if (full && window.MapaDetails) abrirComboioAqui(full);
    else {
      close({ silent: true });
      // Fallback: deep-link por hash (o mapa abre o comboio se existir).
      window.location.href = `/mapa#${encodeURIComponent(dep.id)}`;
    }
  }

  // Comboio que está no mapa (ao vivo ou estimado): painel completo do mapa.
  // Os restantes (programados ainda sem marcador, extras): o mesmo painel,
  // sem seguir nem foco do percurso. As ligações funcionam nos dois casos.
  let pedidoDetalhes = 0;
  async function onOpenTrain(dep) {
    if (!dep) return;
    const src = trainsSource && trainsSource();
    const noMapa =
      Array.isArray(src) && src.some((t) => String(t.id) === String(dep.id));
    if (dep.live || noMapa) return onLiveTrain(dep);
    if (!window.MapaDetails || !window.Partidas) return;
    const pedido = ++pedidoDetalhes;
    const train = await window.Partidas.loadTrain(dep);
    if (pedido !== pedidoDetalhes || !currentStation || !train) return;
    abrirComboioAqui(train);
  }

  // ─── partidas.js A PEDIDO ─────────────────────────────────────────────
  // É o maior ficheiro do mapa (~15 KiB transferidos) e ~95% dele só serve
  // quando se abre uma estação. Deixou de estar no mapa.html: carrega em
  // fundo depois de a Fertagus estar desenhada — quando alguém tocar numa
  // estação.
  // Na página /estacao continua a ser carregado directamente pelo HTML.
  const PARTIDAS_SRC = "/assets/js/shared/partidas.js";
  let partidasPromise = null;

  function carregarPartidas() {
    if (window.Partidas) return Promise.resolve(true);
    if (partidasPromise) return partidasPromise;
    partidasPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = PARTIDAS_SRC;
      s.async = true;
      s.onload = () => resolve(!!window.Partidas);
      s.onerror = () => {
        // Deixa tentar outra vez na próxima abertura (rede de volta, etc.).
        partidasPromise = null;
        resolve(false);
      };
      document.head.appendChild(s);
    });
    return partidasPromise;
  }

  // Em fundo, atrás do portão da Fertagus (ver mapa-render.js).
  if (window.LTArranque) window.LTArranque.depois(() => carregarPartidas());

  function mountPartidas() {
    const host = panel.querySelector("[data-ltp-mount]");
    if (!host) return;
    if (!window.Partidas) {
      // O toque chegou antes do ficheiro. Mostra que está a carregar, e monta
      // quando chegar — se o painel ainda estiver aberto na MESMA estação.
      const estacao = currentStation;
      host.innerHTML = `<p class="text-[11px] text-zinc-400 text-center py-8" data-ltp-a-carregar="1">A carregar partidas…</p>`;
      carregarPartidas().then((ok) => {
        if (!isOpen() || currentStation !== estacao) return;
        if (ok) mountPartidas();
        else
          host.innerHTML = `<p class="text-[11px] text-zinc-400 text-center py-8">Não foi possível carregar as partidas. Fecha e volta a abrir a estação para tentar outra vez.</p>`;
      });
      return;
    }
    if (partidasCtrl) {
      try {
        partidasCtrl.destroy();
      } catch (_) {}
      partidasCtrl = null;
    }
    host.innerHTML = "";
    partidasCtrl = window.Partidas.mount({
      container: host,
      station: currentStation,
      context: "map",
      fromTime: currentFrom,
      autoRefresh: 0, // o mapa controla via refresh()
      detectMaintenance: true, // mostra aviso de manutenção se ativo
      onOpenTrain,
    });
  }

  // ─── DRAG GESTURES (swipe down → fechar) ─────────────────────────────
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
    if (!currentStation) return;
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
  function attachDragHandlers() {
    if (!panel) return;
    panel.addEventListener("touchstart", onPointerDown, { passive: true });
    panel.addEventListener("touchmove", onPointerMove, { passive: true });
    panel.addEventListener("touchend", onPointerUp, { passive: true });
    panel.addEventListener("touchcancel", onPointerUp, { passive: true });
    panel.addEventListener("pointerdown", onPointerDown);
    panel.addEventListener("pointermove", onPointerMove);
    panel.addEventListener("pointerup", onPointerUp);
    panel.addEventListener("pointercancel", onPointerUp);
  }
  function detachDragHandlers() {
    if (!panel) return;
    panel.removeEventListener("touchstart", onPointerDown);
    panel.removeEventListener("touchmove", onPointerMove);
    panel.removeEventListener("touchend", onPointerUp);
    panel.removeEventListener("touchcancel", onPointerUp);
    panel.removeEventListener("pointerdown", onPointerDown);
    panel.removeEventListener("pointermove", onPointerMove);
    panel.removeEventListener("pointerup", onPointerUp);
    panel.removeEventListener("pointercancel", onPointerUp);
  }

  // ─── EVENTOS DO SHELL ────────────────────────────────────────────────
  function attachShellListeners() {
    // Cada botão é marcado depois de ligado, para nunca ficar com dois handlers.
    panel.querySelectorAll("[data-details-action='close']").forEach((b) => {
      if (b.dataset.bound === "1") return;
      b.dataset.bound = "1";
      b.addEventListener("click", () => close());
    });
  }

  // ─── AÇÕES PÚBLICAS ──────────────────────────────────────────────────
  function open(station, opts) {
    currentFrom =
      opts && typeof opts.fromTime === "number" && isFinite(opts.fromTime)
        ? opts.fromTime
        : null;
    if (window.MapaCM && window.MapaCM.isOpen()) window.MapaCM.close();
    injectLigStyles();
    ensureElements();
    if (!panel || !backdrop || !station) return;
    const origem = window.LTEvento && window.LTEvento.origem("mapa");
    if (origem) window.LTEvento("estacao_abrir", { origem });

    if (window.MapaDetails && window.MapaDetails.isOpen())
      window.MapaDetails.close();

    currentStation = station;
    // Pinta de verde o círculo desta estação. Directo, e não à espera de que o
    // mapa-selecao.js envolva este método: o envolvimento depende da ordem de
    // carregamento dos scripts e é resolvido por polling.
    if (window.MapaSelecao)
      window.MapaSelecao.set({
        op: "fertagus",
        id: station.id != null ? station.id : null,
        name: station.name || null,
        lng: typeof station.lng === "number" ? station.lng : null,
        lat: typeof station.lat === "number" ? station.lat : null,
      });
    if (window.MapaRender) window.MapaRender.focusStation(station);

    panel.innerHTML = shellHtml(station);
    attachShellListeners();
    mountPartidas();

    const sc = panel.querySelector('[data-details-scroll="1"]');
    if (sc) sc.scrollTop = 0;

    panel.dataset.state = "station";
    // Depois do state: desenharLigacoes só mexe num painel que é desta estação.
    atualizarLigacoes(station);
    panel.classList.remove("translate-y-full");
    panel.classList.add("translate-y-0");
    backdrop.classList.remove("hidden", "opacity-0", "pointer-events-none");
    backdrop.classList.add("opacity-100");

    document.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", onBackdropClick);
    attachDragHandlers();

    if (window.lucide) window.lucide.createIcons();
  }

  function onBackdropClick() {
    close();
  }

  function close(opts) {
    ensureElements();
    if (!panel || !backdrop) return;
    const silent = !!(opts && opts.silent);

    // Tira o verde da estação. Tem de ser AQUI e não no window.MapaStation.close:
    // o X, o Escape, o clique no fundo e o arrasto chamam esta função local
    // directamente, sem passar pela propriedade exportada — que é a única coisa
    // que o mapa-selecao.js consegue envolver de fora.
    if (window.MapaSelecao) window.MapaSelecao.clear();

    if (partidasCtrl) {
      try {
        partidasCtrl.destroy();
      } catch (_) {}
      partidasCtrl = null;
    }
    // O filtro é de quem abriu esta vez: não pode sobreviver ao fecho.
    currentFrom = null;
    clearTimeout(ligTimer);

    panel.classList.add("translate-y-full");
    panel.classList.remove("translate-y-0");
    panel.dataset.state = "closed";
    backdrop.classList.add("opacity-0", "pointer-events-none");
    backdrop.classList.remove("opacity-100");

    backdrop.removeEventListener("click", onBackdropClick);
    document.removeEventListener("keydown", onKey);
    detachDragHandlers();

    setTimeout(() => {
      // Se o painel já é de outro (o comboio aberto daqui), o fundo é dele.
      if (panel.dataset.state === "closed") backdrop.classList.add("hidden");
      if (currentStation !== null && panel.dataset.state === "closed")
        panel.innerHTML = "";
    }, 320);
    currentStation = null;

    //if (!silent && window.MapaRender) window.MapaRender.showWholeLine();
  }

  function onKey(e) {
    if (e.key === "Escape") close();
  }
  function isOpen() {
    return !!currentStation;
  }
  function refresh() {
    if (!isOpen() || !partidasCtrl) return;
    partidasCtrl.refresh(false);
  }
  function setTrainsSource(fn) {
    trainsSource = fn;
  }

  window.MapaStation = { open, close, isOpen, refresh, setTrainsSource };
})();
