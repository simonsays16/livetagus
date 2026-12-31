/**
 * mapa-render.js
 * Renderização visual do mapa: linha da Fertagus, estações, comboios e
 * cartões de "trajeto restante" para o comboio focado.
 */

(function () {
  "use strict";

  // ─── ESTADO INTERNO ──────────────────────────────────────────────────
  const markers = new Map(); // trainId → entry
  const routeCardMarkers = new Map(); // stationKey → entry
  const routeEndMarkers = [];
  let clickHandler = null;
  let animationFrameId = null;

  let mainMap = null;
  let routeFocusTrainId = null;
  let followModeTrainId = null;
  let routeFocusSignature = "";
  let routeFocusUserDetached = false; // user fez drag/wheel manualmente
  let isFlying = false;
  let voo = 0; // número do movimento de câmara nosso em curso (ver voar)

  // Estações em cluster denso (norte) — precisam de slot system.
  const NORTH_CLUSTER = new Set([
    "campolide",
    "sete_rios",
    "entrecampos",
    "roma_areeiro",
  ]);

  const IMPORTANT_STATIONS = new Set([
    "sete_rios",
    "entrecampos",
    "pragal",
    "corroios",
    "coina",
    "pinhal_novo",
    "palmela",
  ]);
  let lastZoomStateWasDetailed = false;

  let userOriginKey = null;
  let userDestKey = null;

  // Função para injetar o filtro que vem do link
  function setUserRouteFilter(origin, dest) {
    userOriginKey = origin;
    userDestKey = dest;
  }

  // ─── HELPERS ─────────────────────────────────────────────────────────

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function getModalState() {
    if (
      window.MapaDetails &&
      typeof window.MapaDetails.getModalState === "function"
    ) {
      return window.MapaDetails.getModalState();
    }
    if (window.MapaDetails && window.MapaDetails.isOpen()) return "mini";
    if (window.MapaStation && window.MapaStation.isOpen()) return "station";
    return "closed";
  }

  // ─── CÂMERA: PADDING POR ESTADO DO MODAL ─────────────────────────────

  function getRouteFocusPadding() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isMobile = w < 768;
    const state = getModalState();

    if (isMobile) {
      // Aumentamos o padding do topo para compensar o menu global
      // e a altura do próprio marcador quando fazemos zoom
      const topPad = 130;

      if (state === "expanded") {
        const visibleTop = Math.max(topPad, h * 0.12);
        return {
          top: visibleTop,
          bottom: Math.round(h * 0.85),
          left: 40,
          right: 40,
        };
      }

      if (state === "mini" || state === "station") {
        // Garantimos um mínimo de píxeis (350px ou 400px) para que
        // a margem nunca seja menor do que a altura mínima do painel (320px)
        const bottomPad =
          state === "station"
            ? Math.max(400, Math.round(h * 0.55))
            : Math.max(350, Math.round(h * 0.45));

        return {
          top: topPad,
          bottom: bottomPad,
          left: 40,
          right: 40,
        };
      }

      return { top: topPad, bottom: 120, left: 40, right: 40 };
    }

    // Desktop
    if (state === "mini" || state === "expanded" || state === "station") {
      return { top: 120, bottom: 120, left: 100, right: 500 };
    }
    return { top: 120, bottom: 120, left: 100, right: 100 };
  }

  // ─── CÂMERA: FOCO NO TRAJECTO RESTANTE ───────────────────────────────

  function trainById(id) {
    const entry = markers.get(id);
    return entry ? entry.train : null;
  }

  function remainingNodes(train) {
    return (train && train.nodes ? train.nodes : []).filter(
      (n) => !n.ComboioPassou,
    );
  }

  function applyRouteFocus(train, opts) {
    if (!train || !mainMap) return;
    if (typeof maplibregl === "undefined") return;
    const subtle = opts && opts.subtle;
    // A seguir este comboio, a câmara é do seguir: um enquadramento aqui
    // (os detalhes pedem-no ao mudar de estado) cortava-lhe a animação.
    if (followModeTrainId === train.id) return;

    // A âncora é onde o comboio está DESENHADO, não um recálculo da posição.
    // O computeTrainPosition pode discordar do marcador — devolve null se o
    // MapaGeo ainda não estiver iniciado, usa um "agora" diferente do da
    // animação, e não sabe da interpolação em curso. Enquadrar por ele fazia
    // o mapa começar na estação seguinte em vez de no comboio.
    const entry = markers.get(train.id);
    let pos = null;
    if (entry && entry.marker && entry.marker.getLngLat) {
      try {
        const ll = entry.marker.getLngLat();
        if (ll && isFinite(ll.lng) && isFinite(ll.lat)) pos = ll;
      } catch (_) {}
    }
    if (!pos && window.MapaGeo) {
      pos = window.MapaGeo.computeTrainPosition(train, new Date());
    }
    if (!pos) return;

    let remaining = remainingNodes(train);
    // Sem estações em falta (comboio no fim do percurso, ou ComboioPassou mal
    // marcado) o enquadramento não pode desistir: fica ao menos o último nó,
    // para haver sempre um par comboio → terminal.
    if (remaining.length === 0) {
      const todos = train.nodes || [];
      if (todos.length) remaining = [todos[todos.length - 1]];
    }

    // Quando há filtro de rota do utilizador, limita o enquadramento
    // entre a posição actual do comboio e a estação de destino do user
    // (não o destino final do comboio).
    if (userDestKey) {
      const destIdx = remaining.findIndex((n) => {
        const st = MAPA.resolveStationByApiId(n.EstacaoID);
        return st && st.key === userDestKey;
      });
      if (destIdx !== -1) {
        remaining = remaining.slice(0, destIdx + 1);
      }
    }

    const bounds = new maplibregl.LngLatBounds(
      [pos.lng, pos.lat],
      [pos.lng, pos.lat],
    );
    let apanhouEstacao = false;
    for (const node of remaining) {
      const st = MAPA.resolveStationByApiId(node.EstacaoID);
      if (st) {
        bounds.extend([st.lng, st.lat]);
        apanhouEstacao = true;
      }
    }
    // Se nenhum nó foi reconhecido, o enquadramento seria um ponto só — e o
    // fitBounds de um ponto salta para o zoom máximo. Melhor ficar pela
    // terminal do percurso, mesmo que venha por nome em vez de id.
    if (!apanhouEstacao && !userDestKey) {
      const todos = train.nodes || [];
      const ult = todos[todos.length - 1];
      const st =
        ult &&
        (MAPA.resolveStationByApiId(ult.EstacaoID) ||
          (MAPA.resolveStationByApiName
            ? MAPA.resolveStationByApiName(ult.NomeEstacao)
            : null));
      if (st) bounds.extend([st.lng, st.lat]);
      else return; // sem par não vale a pena mexer o mapa
    }

    const padding = getRouteFocusPadding();
    const duration = subtle ? 700 : MAPA.ROUTE_FOCUS_DURATION_MS;

    voar(() =>
      mainMap.fitBounds(bounds, {
        padding,
        duration,
        maxZoom: MAPA.ROUTE_FOCUS_MAX_ZOOM,
        essential: true,
        linear: false,
        // A plano e a norte: o seguir inclina e roda o mapa, e o
        // enquadramento só se reaplica enquanto o utilizador não mexe no
        // mapa (se rodar ou inclinar, deixa de se reaplicar).
        bearing: 0,
        pitch: 0,
      }),
    );
  }

  // Um movimento da câmara feito por nós (enquadrar, focar, seguir). Cada um
  // leva um número, e só o "moveend" do que está em curso tira o isFlying.
  // Antes, o moveend do enquadramento do percurso, interrompido por um toque
  // em "seguir" logo a seguir a abrir o comboio, tirava-o a meio do easeTo
  // do seguir: o jumpTo de cada frame cancelava esse easeTo e o mapa só
  // rodava, sem zoom nem inclinação. Sem animação (o sistema a pedir menos
  // movimento) o moveend já passou durante o mover().
  function voar(mover, depois) {
    const meu = ++voo;
    isFlying = true;
    const fim = () => {
      if (meu !== voo) return;
      isFlying = false;
      if (depois) depois();
    };
    try {
      mover();
    } catch (e) {
      console.warn("[MapaRender] movimento da câmara falhou:", e.message);
    }
    if (mainMap.isMoving()) mainMap.once("moveend", fim);
    else fim();
  }

  function recomputeRouteFocusIfNeeded(train) {
    if (!train || routeFocusTrainId !== train.id) return;
    if (routeFocusUserDetached) return;
    if (followModeTrainId === train.id) return;
    const remaining = remainingNodes(train);
    const sig = remaining.map((n) => n.EstacaoID).join(",");
    const changed = sig !== routeFocusSignature;
    routeFocusSignature = sig;
    if (remaining.length === 0) return;
    // Mudou o conjunto de estações (passou uma) → reaplica com mais ênfase
    applyRouteFocus(train, { subtle: !changed });
  }

  function updateFocusClasses() {
    for (const entry of markers.values()) {
      entry.el.classList.toggle(
        "is-focused",
        routeFocusTrainId === entry.train.id,
      );
    }
  }

  // ─── TRAJETO QUE FALTA (azul da LiveTagus) ───────────────────────────
  // Com um comboio aberto, a linha do sítio onde ele está até à estação de
  // destino (ou à do utilizador, se veio num link) fica a azul, por cima da
  // linha e por baixo das estações. Acompanha o comboio de segundo a segundo
  // e sai quando se larga o comboio. Sem foco do percurso (o comboio aberto a
  // partir de uma estação) vê-se na mesma: mostrarTrajeto / esconderTrajeto.
  // Um comboio sem marcador (programado, ainda por partir) mostra o trajeto
  // desde a primeira estação que lhe falta.
  const SRC_FUTURO = "lt-trajeto-futuro";
  const LYR_FUTURO = "lt-trajeto-futuro";
  const COR_LIVETAGUS = "#5380EE";
  let futuroTimer = null;
  let futuroId = null;
  let futuroComboio = null; // o objecto de quem abriu (sem marcador)

  function destinoDoFoco(train) {
    const rest = remainingNodes(train);
    let no = rest[rest.length - 1];
    if (userDestKey) {
      const d = rest.find((n) => {
        const st = MAPA.resolveStationByApiId(n.EstacaoID);
        return st && st.key === userDestKey;
      });
      if (d) no = d;
    }
    if (!no) {
      const todos = train.nodes || [];
      no = todos[todos.length - 1];
    }
    if (!no) return null;
    return (
      MAPA.resolveStationByApiId(no.EstacaoID) ||
      (MAPA.resolveStationByApiName
        ? MAPA.resolveStationByApiName(no.NomeEstacao)
        : null)
    );
  }

  function desenharTrajetoFuturo() {
    const map = mainMap;
    const L = window.MapaLinha;
    if (!map || futuroId == null || !L || !L.pronta()) return;
    // Na vista do condutor o princípio do trajeto fica para trás da câmara: não
    // é preciso refazê-lo a cada segundo.
    if (relogio3d && Date.now() - ultimoFuturo < 10000) return;
    ultimoFuturo = Date.now();
    const entry = markers.get(futuroId);
    const train = (entry && entry.train) || futuroComboio;
    if (!train) return;
    let ll = null;
    try {
      if (entry && entry.marker) ll = entry.marker.getLngLat();
    } catch (_) {}
    if (!ll) {
      const prim = remainingNodes(train)[0];
      const o = prim && MAPA.resolveStationByApiId(prim.EstacaoID);
      if (o) ll = { lng: o.lng, lat: o.lat };
    }
    const st = destinoDoFoco(train);
    if (!ll || !st) return;
    const pa = L.projectar(ll.lng, ll.lat);
    const pb = L.projectar(st.lng, st.lat);
    if (!pa || !pb) return;
    const dados = {
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: L.fatia(pa.m, pb.m) },
    };
    try {
      const src = map.getSource(SRC_FUTURO);
      if (src) src.setData(dados);
      else map.addSource(SRC_FUTURO, { type: "geojson", data: dados });
      if (!map.getLayer(LYR_FUTURO))
        map.addLayer(
          {
            id: LYR_FUTURO,
            type: "line",
            source: SRC_FUTURO,
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": COR_LIVETAGUS,
              "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 8],
              "line-opacity": 0.95,
            },
          },
          map.getLayer("fertagus-stations-bg")
            ? "fertagus-stations-bg"
            : undefined,
        );
    } catch (e) {
      console.warn("[MapaRender] trajeto:", e && e.message);
    }
  }

  let ultimoFuturo = 0;
  function mostrarTrajeto(train) {
    if (!train || !mainMap) return;
    futuroId = train.id;
    futuroComboio = train;
    ultimoFuturo = 0;
    desenharTrajetoFuturo();
    clearInterval(futuroTimer);
    futuroTimer = setInterval(desenharTrajetoFuturo, 1000);
  }

  function limparTrajetoFuturo() {
    clearInterval(futuroTimer);
    futuroTimer = null;
    futuroId = null;
    futuroComboio = null;
    if (!mainMap) return;
    try {
      if (mainMap.getLayer(LYR_FUTURO)) mainMap.removeLayer(LYR_FUTURO);
      if (mainMap.getSource(SRC_FUTURO)) mainMap.removeSource(SRC_FUTURO);
    } catch (_) {}
  }

  function startRouteFocus(train) {
    if (!train || !mainMap) return;
    routeFocusTrainId = train.id;
    routeFocusSignature = "";
    routeFocusUserDetached = false;
    drawRouteStationCards(train);
    applyRouteFocus(train, { subtle: false });
    mostrarTrajeto(train);
    try {
      window.history.replaceState(null, null, "#" + train.id);
    } catch (_) {}
    updateFocusClasses();
  }

  function endRouteFocus() {
    // Fechar os detalhes a seguir um comboio: o mapa volta a plano e a norte,
    // sem as margens do seguir.
    if (followModeTrainId && mainMap)
      mainMap.easeTo({
        pitch: 0,
        bearing: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 600,
      });
    routeFocusTrainId = null;
    followModeTrainId = null;
    userOriginKey = null;
    userDestKey = null;
    limparTrajetoFuturo();
    routeFocusSignature = "";
    routeFocusUserDetached = false;
    clearRouteStationCards();
    try {
      window.history.replaceState(
        null,
        null,
        window.location.pathname + window.location.search,
      );
    } catch (_) {}
    updateFocusClasses();
  }

  function isRouteFocused() {
    return routeFocusTrainId != null;
  }

  function recenterTracking() {
    // Quando um modal fecha mas há um comboio focado, refaz o
    // enquadramento com o novo padding (sem modal).
    if (!mainMap) return;
    if (routeFocusTrainId) {
      const t = trainById(routeFocusTrainId);
      if (t) {
        applyRouteFocus(t, { subtle: true });
      }
    } else {
      // Sem comboio focado → mostra toda a linha
      showWholeLine({ duration: 500 });
    }
  }

  function showWholeLine(opts) {
    if (!mainMap || typeof maplibregl === "undefined") return;
    const bounds = new maplibregl.LngLatBounds(
      [MAPA.STATIONS[0].lng, MAPA.STATIONS[0].lat],
      [MAPA.STATIONS[0].lng, MAPA.STATIONS[0].lat],
    );
    for (const s of MAPA.STATIONS) bounds.extend([s.lng, s.lat]);
    try {
      // Sem as margens que o seguir deixa no mapa (somadas a estas, já não
      // cabiam no ecrã e o MapLibre não fazia nada), a plano e a norte.
      const p = mainMap.getPadding();
      if (p.top || p.bottom || p.left || p.right)
        mainMap.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      mainMap.fitBounds(bounds, {
        padding: { top: 80, bottom: 80, left: 50, right: 50 },
        duration: (opts && opts.duration) || 700,
        maxZoom: 11.5,
        essential: true,
        bearing: 0,
        pitch: 0,
      });
    } catch (_) {}
  }

  function focusStation(station) {
    // Limpa qualquer focus em comboio para evitar conflitos visuais.
    if (routeFocusTrainId) endRouteFocus();
    if (!mainMap || !station) return;
    voar(() =>
      mainMap.flyTo({
        center: [station.lng, station.lat],
        zoom: Math.max(mainMap.getZoom(), 14.5),
        offset: getStationFocusOffset(),
        speed: 1.1,
        essential: true,
      }),
    );
  }

  function getStationFocusOffset() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w < 768) {
      // Estação ligeiramente para cima do centro para deixar espaço ao modal
      return [0, -h * 0.18];
    }
    return [-180, 0]; // empurra centro à esquerda do modal lateral
  }

  // ─── BACKWARD-COMPAT API ─────────────────────────────────────────────
  //
  // startTracking(id), startTrackingTrain(id), stopTracking() continuam
  // a existir e mapeiam para o novo modelo.

  function startTracking(id) {
    const t = trainById(id);
    if (t) startRouteFocus(t);
  }

  function startTrackingTrain(id) {
    return startTracking(id);
  }

  function stopTracking() {
    endRouteFocus();
  }

  // ─── ANIMAÇÃO SUAVE DOS MARKERS ──────────────────────────────────────

  // O ciclo corria a 60 fps para sempre, mesmo com todos os comboios parados:
  // reposicionava cada marcador no sítio onde já estava, a cada frame. Num
  // telemóvel isso mantém o CPU e o compositor acordados e gasta bateria sem
  // mostrar nada de novo. Agora dorme quando todos os deslizes acabaram, e
  // acorda quando chega uma posição nova (acordarCiclo). Os movimentos do mapa
  // não precisam dele: o MapLibre reposiciona os marcadores sozinho.
  // Para voltar ao comportamento antigo: PARAR_QUANDO_QUIETO = false.
  const PARAR_QUANDO_QUIETO = true;

  // Comboios fora do ecrã não são redesenhados a meio do deslize. Com zoom
  // vêem-se dois ou três de vinte, e os outros eram reposicionados a cada
  // frame para ninguém os ver — 95% do trabalho dos marcadores.
  // Para voltar ao comportamento antigo: SALTAR_FORA_DO_ECRA = false.
  const SALTAR_FORA_DO_ECRA = true;

  // A margem tem de cobrir um comboio inteiro: a posição do GPS é a FRENTE,
  // e com a frente fora do ecrã a cauda pode estar dentro. Uma unidade dupla
  // tem 213 m. Também absorve o que o mapa anda entre dois frames num gesto
  // rápido, para um comboio não aparecer já tarde ao entrar no ecrã.
  const MARGEM_VISTA_M = 600;

  // Os limites do ecrã com folga, em graus. null quer dizer "não sei a vista"
  // — e aí trata-se tudo como visível, que é o comportamento antigo e seguro.
  function vistaComMargem() {
    if (!SALTAR_FORA_DO_ECRA || !mainMap) return null;
    let b = null;
    try {
      b = mainMap.getBounds();
    } catch (_) {
      return null;
    }
    if (!b || typeof b.getNorth !== "function") return null;
    const n = b.getNorth();
    const s = b.getSouth();
    const e = b.getEast();
    const w = b.getWest();
    if (![n, s, e, w].every(isFinite)) return null;
    const lat = (n + s) / 2;
    const dLat = Math.max((n - s) * 0.25, MARGEM_VISTA_M / 111320);
    const dLng = Math.max(
      (e - w) * 0.25,
      MARGEM_VISTA_M /
        (111320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180))),
    );
    return { n: n + dLat, s: s - dLat, e: e + dLng, w: w - dLng };
  }

  function naVista(v, lng, lat) {
    return !v || (lat <= v.n && lat >= v.s && lng <= v.e && lng >= v.w);
  }

  // Só mexe num comboio quando a mudança se vê. A 80 km/h um comboio anda
  // ~22 m/s; na vista geral isso é menos de um píxel por segundo, e o ciclo
  // reposicionava-o a cada frame do ecrã (120 vezes por segundo num ecrã de
  // 120 Hz) — cada setLngLat ainda fazia o MapLibre pedir outro frame. Agora:
  //   • um comboio só é reposicionado quando andou LIMIAR_PX píxeis no mundo
  //     (ou rodou LIMIAR_RUMO graus) desde a última vez;
  //   • o ciclo dorme até ao momento em que o comboio mais rápido à vista
  //     andar LIMIAR_PX — na vista geral ~1 vez por segundo, com zoom alto
  //     continua a cada frame. O comboio seguido corre sempre a cada frame.
  // O fim de cada deslize aplica-se sempre, como antes.
  // Para voltar ao comportamento antigo: SO_QUANDO_SE_NOTA = false.
  const SO_QUANDO_SE_NOTA = true;
  const LIMIAR_PX = 0.5;
  const LIMIAR_RUMO = 1; // graus
  const ESPERA_MAX_MS = 1000;
  const FRAME_MS = 16;
  let esperaId = null;

  // Píxeis "do mundo" ao zoom actual (independente de onde está a câmara).
  function mundoPx(lng, lat, escala) {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat]);
    return { x: m.x * escala, y: m.y * escala };
  }

  // Na vista do condutor (mapa-3d.js) o relógio é o dela: chama passo() a cada
  // frame seu, e aqui só se guarda quando vale a pena voltar. Com dois ciclos
  // desencontrados, o mapa redesenhava-se por um e pelo outro.
  let relogio3d = false;
  let acordaEm = 0;
  function usarRelogio3d(sim) {
    if (relogio3d === !!sim) return;
    if (esperaId) clearTimeout(esperaId);
    esperaId = null;
    if (animationFrameId > 0) cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
    relogio3d = !!sim;
    // As carruagens e o trajeto ficaram por atualizar durante a vista.
    ultimaAssinatura = "";
    ultimoFuturo = 0;
    acordarCiclo();
  }
  function passo3d(time) {
    if (relogio3d && animationFrameId && time >= acordaEm) animateMarkers(time);
  }

  function agendarCiclo(esperaMs) {
    if (relogio3d) {
      animationFrameId = -1;
      acordaEm = esperaMs <= FRAME_MS ? 0 : performance.now() + esperaMs;
      return;
    }
    if (esperaMs <= FRAME_MS) {
      animationFrameId = requestAnimationFrame(animateMarkers);
      return;
    }
    // animationFrameId fica ocupado enquanto dorme, para ninguém arrancar
    // um segundo ciclo; acordarCiclo() interrompe a espera.
    animationFrameId = -1;
    esperaId = setTimeout(() => {
      esperaId = null;
      animationFrameId = requestAnimationFrame(animateMarkers);
    }, esperaMs);
  }

  function acordarCiclo() {
    if (relogio3d) {
      animationFrameId = -1;
      acordaEm = 0;
      return;
    }
    if (esperaId) {
      clearTimeout(esperaId);
      esperaId = null;
      animationFrameId = null;
    }
    if (!animationFrameId)
      animationFrameId = requestAnimationFrame(animateMarkers);
  }

  function animateMarkers(time) {
    const glideMs = MAPA.TRAIN_GLIDE_MS || MAPA.POSITION_UPDATE_MS;
    let algumAMover = false;
    // Uma vez por frame, não uma por comboio.
    const vista = vistaComMargem();
    const poupar =
      SO_QUANDO_SE_NOTA && mainMap && typeof maplibregl !== "undefined";
    const escala = poupar ? 512 * Math.pow(2, mainMap.getZoom()) : 0;
    // Píxeis (ou graus) por milissegundo do comboio visível mais rápido: diz
    // quando é que vale a pena voltar.
    let pxPorMs = 0;
    let rumoPorMs = 0;
    let aCorrer = false; // comboio seguido: a cada frame
    for (const entry of markers.values()) {
      if (entry.startPos && entry.targetPos) {
        let t = (time - entry.animationStartTime) / glideMs;
        if (t > 1) t = 1;
        // Já no destino e já desenhado lá: não há nada a fazer por ele.
        if (t >= 1 && entry._assente) continue;
        let lng = lerp(entry.startPos.lng, entry.targetPos.lng, t);
        let lat = lerp(entry.startPos.lat, entry.targetPos.lat, t);
        // A posição crua fica guardada: é por ela que se decide se o comboio
        // está perto o suficiente da via para ser encaixado. Se a decisão
        // fosse tomada sobre a posição já encaixada, a distância seria sempre
        // zero e um comboio que se afastasse nunca se soltava. É actualizada
        // mesmo para os comboios fora do ecrã: são duas contas, e o
        // atualizarCarruagens precisa dela fresca.
        entry.rawLngLat = { lng, lat };
        if (t >= 1) {
          // O FIM do deslize aplica-se sempre, visível ou não. É um só frame
          // por deslize, e é o que garante que, ao arrastar o mapa até um
          // comboio mais tarde — com o ciclo já a dormir —, ele está onde deve.
          entry._assente = true;
        } else {
          algumAMover = true;
          // A meio do deslize e fora do ecrã: ninguém o vê. Salta-se o
          // trabalho no DOM — encaixe, reposicionamento, rotação. O comboio
          // seguido nunca é saltado: é a ele que a câmara está presa.
          if (
            vista &&
            followModeTrainId !== entry.train.id &&
            !naVista(vista, lng, lat)
          )
            continue;
          if (poupar) {
            if (followModeTrainId === entry.train.id) {
              aCorrer = true;
            } else {
              const a = mundoPx(entry.startPos.lng, entry.startPos.lat, escala);
              const b = mundoPx(
                entry.targetPos.lng,
                entry.targetPos.lat,
                escala,
              );
              const v = Math.hypot(b.x - a.x, b.y - a.y) / glideMs;
              if (v > pxPorMs) pxPorMs = v;
              if (
                entry.startBearing !== undefined &&
                entry.targetBearing !== undefined
              ) {
                const vr =
                  Math.abs(entry.targetBearing - entry.startBearing) / glideMs;
                if (vr > rumoPorMs) rumoPorMs = vr;
              }
              // Mexeu-se o suficiente para se ver desde a última vez?
              const aqui = mundoPx(lng, lat, escala);
              const ult = entry._pxAplicado;
              const rumoAgora =
                entry.startBearing !== undefined &&
                entry.targetBearing !== undefined
                  ? lerp(entry.startBearing, entry.targetBearing, t)
                  : entry.bearing || 0;
              if (
                ult &&
                ult.escala === escala &&
                Math.hypot(aqui.x - ult.x, aqui.y - ult.y) < LIMIAR_PX &&
                Math.abs(rumoAgora - (entry.bearing || 0)) < LIMIAR_RUMO
              )
                continue;
              entry._pxAplicado = { x: aqui.x, y: aqui.y, escala };
            }
          }
        }
        const enc = encaixarNaLinha(entry, lng, lat);
        if (enc) {
          lng = enc[0];
          lat = enc[1];
        }
        entry.marker.setLngLat([lng, lat]);

        // NOVO: Interpolar Rotação em vez de "Snap" a cada 5 segundos
        if (
          entry.startBearing !== undefined &&
          entry.targetBearing !== undefined
        ) {
          const currentBearing = lerp(
            entry.startBearing,
            entry.targetBearing,
            t,
          );
          if (Math.abs((entry.bearing || 0) - currentBearing) > 0.1) {
            applyRotation(entry, currentBearing);
            entry.bearing = currentBearing;
          }
        }

        // NOVO: Prender a Câmara Frame-a-Frame ao Comboio
        if (
          followModeTrainId === entry.train.id &&
          !routeFocusUserDetached &&
          !isFlying &&
          mainMap
        ) {
          mainMap.jumpTo({
            center: [lng, lat],
            // Com o comboio encaixado na linha, a câmara segue a tangente da
            // via, como o sinal de sentido. O rumo do GPS é a corda entre duas
            // posições e, numa curva, a câmara olhava para fora dos carris.
            bearing:
              entry.el.dataset.linha === "1" &&
              typeof entry.linhaBearing === "number"
                ? entry.linhaBearing
                : entry.bearing,
            padding: paddingSeguir(),
          });
        }
      }
    }
    // Ao adormecer, uma última actualização desenha as posições finais.
    if (time - ultimaLinha >= LINHA_UPDATE_MS || !algumAMover) {
      ultimaLinha = time;
      atualizarCarruagens();
    }
    if (PARAR_QUANDO_QUIETO && !algumAMover) {
      animationFrameId = null;
      return;
    }
    if (!poupar || aCorrer) {
      agendarCiclo(0);
      return;
    }
    // Volta quando o comboio mais rápido à vista tiver andado LIMIAR_PX (ou
    // rodado LIMIAR_RUMO). Sem nenhum à vista, uma vez por segundo chega para
    // os que estão fora do ecrã acabarem o deslize.
    let espera = ESPERA_MAX_MS;
    if (pxPorMs > 0) espera = Math.min(espera, LIMIAR_PX / pxPorMs);
    if (rumoPorMs > 0) espera = Math.min(espera, LIMIAR_RUMO / rumoPorMs);
    agendarCiclo(espera);
  }

  // ─── ACESSIBILIDADE ──────────────────────────────────────────────────
  function nomeDoComboio(train) {
    const num = train && (train.numero || train.id);
    const dest = train && train.destino;
    let nome = num ? `Comboio ${num}` : "Comboio";
    if (dest) nome += ` para ${dest}`;
    return nome;
  }

  function tornarAcessivel(el, train) {
    if (!el) return;
    if (el.getAttribute("role") !== "button") el.setAttribute("role", "button");
    if (el.tabIndex !== 0) el.tabIndex = 0;
    const nome = nomeDoComboio(train);
    // Só escreve se mudou: isto corre a cada actualização da API.
    if (el.getAttribute("aria-label") !== nome)
      el.setAttribute("aria-label", nome);
  }

  // O painel de detalhes é um role="dialog" partilhado por quatro módulos
  // (comboio, estação, intermodais, Carris), e tinha dois problemas: não tinha
  // nome, e ficava com aria-modal="true" mesmo fechado — um leitor de ecrã
  // podia tratar a página como se o diálogo estivesse sempre aberto, e o Tab
  // entrava nos botões de um painel fora do ecrã.
  //
  // Um só observador trata disto para todos, incluindo os que não sabem nada
  // de acessibilidade: fechado → aria-hidden e inert; aberto → nome tirado do
  // título que estiver lá dentro. Nenhum dos painéis faz focus() ao abrir, por
  // isso o inert não lhes rouba nada.
  function acessibilidadePainel() {
    const p = document.getElementById("details-panel");
    if (!p || p._ltA11y) return;
    p._ltA11y = true;
    const aplicar = () => {
      const fechado =
        p.classList.contains("translate-y-full") ||
        p.dataset.state === "closed";
      if (fechado) {
        if (p.getAttribute("aria-hidden") !== "true")
          p.setAttribute("aria-hidden", "true");
        if (p.getAttribute("aria-modal") !== null)
          p.removeAttribute("aria-modal");
        if (!p.inert) p.inert = true;
        return;
      }
      if (p.getAttribute("aria-hidden") !== null)
        p.removeAttribute("aria-hidden");
      if (p.getAttribute("aria-modal") !== "true")
        p.setAttribute("aria-modal", "true");
      if (p.inert) p.inert = false;
      const titulo = p.querySelector("h1, h2, h3");
      if (titulo) {
        if (!titulo.id) titulo.id = "lt-painel-titulo";
        if (p.getAttribute("aria-labelledby") !== titulo.id)
          p.setAttribute("aria-labelledby", titulo.id);
        if (p.getAttribute("aria-label") !== null)
          p.removeAttribute("aria-label");
      } else if (p.getAttribute("aria-label") !== "Detalhes") {
        p.removeAttribute("aria-labelledby");
        p.setAttribute("aria-label", "Detalhes");
      }
    };
    try {
      new MutationObserver(aplicar).observe(p, {
        attributes: true,
        attributeFilter: ["class", "data-state"],
        childList: true,
        subtree: true,
      });
    } catch (_) {}
    aplicar();
  }

  // ─── ARRANQUE: A FERTAGUS PRIMEIRO ───────────────────────────────────
  //
  // O mapa só precisa da Fertagus para aparecer. Metro, MTS, CP, Carris e as
  // paragens guardadas arrancavam todos no mesmo instante e competiam com ela
  // pela rede e pela thread principal — JSON para analisar, camadas para
  // criar, logótipos para compor em canvas.
  //
  // Os módulos põem o seu trabalho AUTOMÁTICO de arranque atrás deste portão.
  // Ele abre quando a linha e as estações da Fertagus estão desenhadas e o mapa
  // pintou pela primeira vez. Aí, o que estava à espera corre um a um em
  // momentos livres, para não engasgar as primeiras interacções.
  //
  // Depois de aberto, depois(fn) corre fn na hora: o que o utilizador pede
  // (ligar uma camada, abrir a pesquisa) nunca fica à espera.
  //
  // Dois limites, para nada ficar bloqueado se algo correr mal: 2,5 s depois
  // de as estações estarem desenhadas (os tiles do fundo podem demorar e o
  // "idle" só vem com eles) e 6 s depois de o mapa existir (se a linha nunca
  // chegar a ser desenhada).
  const LTArranque = (function () {
    let aberto = false;
    let fila = [];
    const agendar = (fn) =>
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(fn, { timeout: 1200 })
        : setTimeout(fn, 0);
    function correr(fn) {
      try {
        fn();
      } catch (e) {
        console.error("[LTArranque]", e);
      }
    }
    return {
      depois(fn) {
        if (aberto) correr(fn);
        else fila.push(fn);
      },
      abrir(motivo) {
        if (aberto) return;
        aberto = true;
        this.motivo = motivo;
        const f = fila;
        fila = [];
        for (const fn of f) agendar(() => correr(fn));
      },
      aberto: () => aberto,
      motivo: null,
    };
  })();
  window.LTArranque = LTArranque;

  // ─── CARRUAGENS NA LINHA ─────────────────────────────────────────────
  //
  // Com zoom, cada carruagem é desenhada como uma FATIA da geometria da
  // linha (mapa-linha.js), numa camada da GPU, em vez de uma coluna de divs
  // rodada em bloco. Uma coluna rodada só pode ser recta: numa curva o
  // comboio inteiro tomava o ângulo de um ponto e as carruagens das pontas
  // saíam dos carris. Uma fatia da linha curva por construção, porque É a
  // linha.
  //
  // A posição da API é a FRENTE do comboio: as carruagens estendem-se para
  // trás dela, e o sinal de sentido do marcador HTML fica em cima da posição.
  // O resto do marcador (a coluna de carruagens) é escondido enquanto a camada
  // as desenha; os cliques no corpo do comboio passam a ser apanhados por ela.
  //
  // Para voltar ao comportamento antigo: CARRUAGENS_NA_LINHA = false.
  const CARRUAGENS_NA_LINHA = true;
  // Comprimento real: 4 carruagens são 106,6 m e 8 são 213,2 m. Inclui o
  // intervalo entre elas. O scaleCarriagesToRealWorld usa o mesmo.
  const CARRUAGEM_M = 106.6 / 4;
  const CARRUAGEM_GAP_M = 1.6;
  // A posição da API pode vir desviada da via. Até aqui encaixa-se na linha;
  // para lá disto é um dado mau e fica o desenho antigo, sem inventar.
  const MAX_DESVIO_M = 150;
  // 10 Hz chega: a esta escala o comboio anda dois ou três píxeis entre
  // actualizações. Fazer setData() a cada frame é que pesaria.
  const LINHA_UPDATE_MS = 100;

  const SRC_CARR = "fertagus-carriages";
  const LYR_CARR = "fertagus-carriages-fill";
  const LYR_CARR_CASING = "fertagus-carriages-casing";
  const VAZIO = { type: "FeatureCollection", features: [] };
  let ultimaLinha = 0;
  let carrVazio = true;
  // Resumo do que está desenhado. Se não mudou, não há setData — que é o mais
  // caro de tudo (serializa o GeoJSON, envia ao worker, refaz os tiles e
  // recarrega os buffers da GPU). Antes corria 9 vezes por segundo com os
  // comboios parados.
  let ultimaAssinatura = "";

  // Largura real de 10 m, com mínimo de 6 px — os mesmos números do
  // scaleCarriagesToRealWorld. A 38,6° de latitude, 10 m são
  // 10 × 2^z / 122 340 px; entre pontos a curva é exponencial de base 2,
  // que é como os metros por píxel variam com o zoom.
  const LARGURA_PONTOS = [
    [16, 6],
    [17, 10.71],
    [18, 21.43],
    [20, 85.7],
  ];

  function larguraCarr(extra) {
    const e = ["interpolate", ["exponential", 2], ["zoom"]];
    for (const [z, w] of LARGURA_PONTOS) e.push(z, w + extra);
    return e;
  }

  // ─── VIA DUPLA ───────────────────────────────────────────────────────
  // A linha da Fertagus é via dupla, e dois comboios em sentidos opostos
  // ficavam desenhados um em cima do outro — nos terminais durante minutos.
  // Cada sentido passa a ir para o seu lado do eixo.
  //
  // O afastamento é ESQUEMÁTICO: as vias reais estão a ~4 m e uma carruagem
  // desenhada tem 10 m, portanto a distância real não separava nada. Meia
  // largura de carruagem mais uma folga põe os dois comboios lado a lado.
  //
  // LADO_CIRCULACAO: de que lado do eixo vai cada comboio, visto no sentido
  // em que anda. Confirma no OSM (via ascendente/descendente) — se o comboio
  // aparecer na via errada em relação ao cais, é trocar para "direita".
  const VIA_DUPLA = true;
  const LADO_CIRCULACAO = "esquerda";
  const SINAL_LADO = LADO_CIRCULACAO === "esquerda" ? -1 : 1;
  const FOLGA_VIAS_PX = 0.5;
  // Até ao zoom 16 a linha tem 4 a 5 px e o comboio desenhado 6 px: com o
  // desvio, ficava ao lado da linha em vez de em cima dela. Aí vai no eixo;
  // o desvio entra entre o 16 e o 17, quando as carruagens já tapam a linha.
  const DESVIO_PONTOS = [
    [16, 0],
    ...LARGURA_PONTOS.filter(([z]) => z > 16).map(([z, w]) => [
      z,
      w / 2 + FOLGA_VIAS_PX,
    ]),
  ];

  // Desvio em píxeis a partir do eixo, por zoom. A camada usa o line-offset
  // (em píxeis, relativo ao sentido da geometria); o marcador HTML usa o
  // mesmo número por uma variável CSS.
  function desvioCarr(sinalExpr) {
    const e = ["interpolate", ["exponential", 2], ["zoom"]];
    for (const [z, d] of DESVIO_PONTOS) e.push(z, ["*", sinalExpr, d]);
    return e;
  }

  // O mesmo em JS, para o marcador. Exponencial de base 2 entre pontos, como
  // a camada — senão o sinal e as carruagens separavam-se a meio de um zoom.
  function desvioPxEm(zoom) {
    const P = DESVIO_PONTOS;
    if (zoom <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++) {
      const [z0, d0] = P[i - 1];
      const [z1, d1] = P[i];
      if (zoom <= z1) {
        const t = (Math.pow(2, zoom - z0) - 1) / (Math.pow(2, z1 - z0) - 1);
        return d0 + (d1 - d0) * t;
      }
    }
    return P[P.length - 1][1];
  }

  let ultimoDesvio = null;
  // Uma escrita por zoom, num só elemento — não uma por marcador.
  function atualizarDesvioCss() {
    if (!VIA_DUPLA || !mainMap || typeof mainMap.getContainer !== "function")
      return;
    const px = Math.round(desvioPxEm(mainMap.getZoom()) * 10) / 10;
    if (px === ultimoDesvio) return;
    ultimoDesvio = px;
    try {
      mainMap.getContainer().style.setProperty("--lt-desvio-via", px + "px");
    } catch (_) {}
  }

  // Transformação do corpo do marcador. Em modo linha leva o desvio da via:
  // o translateX vem DEPOIS do rotate, por isso anda no referencial do
  // comboio — o lado dele, perpendicular à via, qualquer que seja o rumo.
  function transformCorpo(entry, rumo) {
    const base = `translate(-50%, -50%) rotate(${rumo}deg)`;
    if (!VIA_DUPLA || entry.el.dataset.linha !== "1") return base;
    return `${base} translateX(calc(var(--lt-desvio-via, 0px) * ${SINAL_LADO}))`;
  }

  function corVazia() {
    try {
      const v = getComputedStyle(document.documentElement)
        .getPropertyValue("--car-empty")
        .trim();
      if (v) return v;
    } catch (_) {}
    return "#3b82f6";
  }

  function carriageLayerDefs() {
    return [
      {
        id: LYR_CARR_CASING,
        type: "line",
        source: SRC_CARR,
        minzoom: MAPA.ZOOM_DETAIL_CUTOFF,
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          "line-color": "rgba(0,0,0,0.35)",
          "line-width": larguraCarr(1.5),
          ...(VIA_DUPLA ? { "line-offset": desvioCarr(["get", "lado"]) } : {}),
        },
      },
      {
        id: LYR_CARR,
        type: "line",
        source: SRC_CARR,
        minzoom: MAPA.ZOOM_DETAIL_CUTOFF,
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          // Igual ao HTML: as primeiras N carruagens com a cor da ocupação,
          // as restantes com a cor de "vazia".
          "line-color": [
            "case",
            ["==", ["get", "cheia"], 1],
            ["get", "cor"],
            corVazia(),
          ],
          "line-width": larguraCarr(0),
          ...(VIA_DUPLA ? { "line-offset": desvioCarr(["get", "lado"]) } : {}),
        },
      },
    ];
  }

  // As carruagens são desenhadas pela camada; no marcador HTML ficam só o
  // anel, a seta e o wifi. A barra transparente continua a apanhar cliques.
  function injectCarriageCss() {
    if (document.getElementById("lt-carr-linha-css")) return;
    const el = document.createElement("style");
    el.id = "lt-carr-linha-css";
    // Com as carruagens na camada, do marcador HTML sobra só o sinal de
    // sentido. Sem a coluna de carruagens, o corpo passa a ser só esse sinal
    // — e como o corpo está centrado na âncora do marcador, o sinal fica
    // exactamente na posição do GPS, que é a frente do comboio.
    el.textContent =
      `.train-marker[data-linha="1"] .train-cars-wrapper{display:none}` +
      `.train-marker[data-linha="1"] .train-wifi-badge{margin-bottom:0}`;
    document.head.appendChild(el);
  }

  // Os comboios em HTML ficavam sempre por cima de tudo. A camada tem de
  // ficar no topo para o comboio não desaparecer debaixo da estação quando
  // está parado no cais.
  function carruagensAoTopo(map) {
    if (!map) return;
    try {
      if (map.getLayer(LYR_CARR_CASING)) map.moveLayer(LYR_CARR_CASING);
      if (map.getLayer(LYR_CARR)) map.moveLayer(LYR_CARR);
    } catch (_) {}
  }

  function ensureCarriageLayers(map) {
    if (!CARRUAGENS_NA_LINHA || !map) return;
    injectCarriageCss();
    if (!map.getSource(SRC_CARR)) {
      map.addSource(SRC_CARR, { type: "geojson", data: VAZIO });
      carrVazio = true;
    }
    for (const def of carriageLayerDefs()) {
      if (!map.getLayer(def.id)) map.addLayer(def);
    }
    if (!map._ltCarrClick) {
      map._ltCarrClick = true;
      // As zonas curvas ficam fora da barra HTML (transparente) que apanha
      // os cliques; aqui apanham-se esses.
      map.on("click", LYR_CARR, (e) => {
        const f = e.features && e.features[0];
        const entry = f && markers.get(f.properties.id);
        if (entry && typeof clickHandler === "function")
          clickHandler(entry.train);
      });
      // Com o ciclo a dormir, é o fim de cada gesto que actualiza: um comboio
      // que entra no ecrã ao arrastar, ou o zoom que passa o corte. Dispara
      // uma vez por gesto, não por frame. A geometria em si não muda com o
      // zoom — é geográfica —, e o minzoom da camada trata da visibilidade.
      map.on("moveend", () => atualizarCarruagens());
      // O desvio da via é em píxeis e muda com o zoom. O evento "zoom" dispara
      // durante o gesto, para o sinal não se descolar das carruagens; a
      // escrita só acontece quando o valor muda.
      map.on("zoom", atualizarDesvioCss);
      atualizarDesvioCss();
      map.on(
        "mouseenter",
        LYR_CARR,
        () => (map.getCanvas().style.cursor = "pointer"),
      );
      map.on("mouseleave", LYR_CARR, () => (map.getCanvas().style.cursor = ""));
      // A cor de "vazia" vem do CSS e muda com o tema.
      map.on("styledata", () => {
        if (map.getLayer(LYR_CARR)) {
          try {
            map.setPaintProperty(LYR_CARR, "line-color", [
              "case",
              ["==", ["get", "cheia"], 1],
              ["get", "cor"],
              corVazia(),
            ]);
          } catch (_) {}
        }
      });
    }
  }

  // Sentido do comboio ao longo da linha: +1 se avança para metros maiores
  // (Roma-Areeiro → Setúbal), −1 no sentido contrário. Decide-se pelo
  // DESTINO, que está sempre à frente; a estação seguinte falhava quando o
  // comboio estava parado nela. Guarda-se por objecto de comboio, porque
  // só muda quando chegam dados novos.
  function sentido(entry, m) {
    const t = entry.train;
    if (entry._dirTrain === t && entry._dir) return entry._dir;
    let dir = 0;
    const nodes = (t && t.nodes) || [];
    const ult = nodes[nodes.length - 1];
    const st =
      ult &&
      (MAPA.resolveStationByApiId(ult.EstacaoID) ||
        (MAPA.resolveStationByApiName
          ? MAPA.resolveStationByApiName(ult.NomeEstacao)
          : null));
    if (st) {
      const p = window.MapaLinha.projectar(st.lng, st.lat);
      if (p && Math.abs(p.m - m) > 20) dir = p.m > m ? 1 : -1;
    }
    if (!dir) dir = entry._dir || 1;
    entry._dir = dir;
    entry._dirTrain = t;
    return dir;
  }

  // Rumo da linha num ponto, no sentido do comboio (0 = norte, horário — a
  // mesma convenção do applyRotation).
  //
  // O rumo que vinha do GPS é a corda entre duas posições sucessivas: numa
  // curva corta por dentro, e o sinal de sentido apontava para fora dos
  // carris. A tangente da própria linha não tem esse problema. Mede-se entre
  // 12 m para trás e 12 m para a frente, para uma curva apertada não o fazer
  // saltar entre vértices.
  function rumoNaLinha(m, dir) {
    const L = window.MapaLinha;
    let a = L.ponto(m - dir * 12);
    let b = L.ponto(m + dir * 12);
    if (!a || !b) return null;
    let dx = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
    let dy = b[1] - a[1];
    // Na ponta da linha as duas projecções podem colapsar no mesmo ponto;
    // aí usa-se só o troço de trás.
    if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) {
      a = L.ponto(m - dir * 24);
      b = L.ponto(m);
      dx = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
      dy = b[1] - a[1];
      if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return null;
    }
    return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  }

  // Põe o marcador em cima da linha. O GPS vem desviado da via (dezenas de
  // metros não é raro), e as carruagens já eram desenhadas na projecção —
  // mas o marcador ficava na coordenada crua, com o sinal de sentido ao lado
  // dos carris em vez de na frente do comboio. Custa uma projecção com pista
  // por frame, ~0,5 µs.
  function encaixarNaLinha(entry, lng, lat) {
    if (!CARRUAGENS_NA_LINHA || entry.el.dataset.linha !== "1") return null;
    const L = window.MapaLinha;
    if (!L || !L.pronta()) return null;
    const p = L.projectar(lng, lat, entry.linhaM);
    if (!p || p.dist > MAX_DESVIO_M) return null;
    entry.linhaM = p.m;
    return L.ponto(p.m);
  }

  // Escrever um atributo, mesmo com o mesmo valor, invalida os estilos que
  // dependem dele (o CSS usa [data-linha="1"]). Antes eram 73 escritas por
  // segundo com os comboios parados.
  function definirLinha(entry, v) {
    if (entry.el.dataset.linha === v) return;
    entry.el.dataset.linha = v;
    // O desvio da via entra ou sai do transform: forçar a reescrita, que o
    // rodarCorpo saltaria por o rumo não ter mudado.
    entry._rumoAplicado = undefined;
  }

  // Põe o marcador onde deve estar para o estado actual, SEM depender do
  // ciclo de animação. Com o ciclo a dormir, um comboio já parado que passasse
  // a ser encaixável (ou deixasse de o ser) ficava na posição antiga: o ciclo
  // salta os comboios assentes. Só escreve se a diferença se notar.
  function posicionarMarcador(entry, alvo) {
    if (!alvo) return;
    let atual = null;
    try {
      atual = entry.marker.getLngLat();
    } catch (_) {}
    if (
      atual &&
      window.MapaLinha &&
      window.MapaLinha._internals.metros(
        atual.lng,
        atual.lat,
        alvo[0],
        alvo[1],
      ) < 0.5
    )
      return;
    entry.marker.setLngLat(alvo);
  }

  function corpoDe(entry) {
    // O corpo é guardado para não haver um querySelector por comboio e por
    // actualização. Se o HTML do marcador for refeito, é procurado de novo.
    const b = entry._body;
    if (b && entry.el.contains(b)) return b;
    entry._body = entry.el.querySelector(".train-cars-body");
    return entry._body;
  }

  function rodarCorpo(entry, rumo) {
    // Menos de 0,2° não se vê; poupa a escrita no estilo.
    const antes = entry._rumoAplicado;
    if (typeof antes === "number") {
      const d = Math.abs(antes - rumo) % 360;
      if ((d > 180 ? 360 - d : d) < 0.2) return;
    }
    const body = corpoDe(entry);
    if (body) {
      body.style.transform = transformCorpo(entry, rumo);
      entry._rumoAplicado = rumo;
    }
  }

  let ultimas3d = 0;
  function atualizarCarruagens() {
    if (!CARRUAGENS_NA_LINHA || !mainMap) return;
    // Na vista do condutor as carruagens estão escondidas: daqui só interessa
    // saber quem está encaixado na via, e isso não muda a cada frame.
    if (relogio3d) {
      const agora = performance.now();
      if (agora - ultimas3d < 500) return;
      ultimas3d = agora;
    }
    const L = window.MapaLinha;
    const src = mainMap.getSource(SRC_CARR);
    if (!src || !L || !L.pronta()) return;

    const zoom = mainMap.getZoom();
    if (zoom < MAPA.ZOOM_DETAIL_CUTOFF) {
      if (!carrVazio) {
        src.setData(VAZIO);
        carrVazio = true;
      }
      ultimaAssinatura = "";
      for (const entry of markers.values()) {
        const estavaNaLinha = entry.el.dataset.linha === "1";
        if (estavaNaLinha && entry.rawLngLat) {
          posicionarMarcador(entry, [entry.rawLngLat.lng, entry.rawLngLat.lat]);
        }
        definirLinha(entry, "0");
        entry.linhaBearing = null;
        // Tira o desvio da via do transform.
        if (estavaNaLinha && typeof entry.bearing === "number")
          rodarCorpo(entry, entry.bearing);
      }
      return;
    }

    // A mesma vista com margem do ciclo. Antes usava os limites exactos do
    // ecrã e a posição da frente: com a frente mesmo fora e a cauda dentro,
    // o comboio caía no desenho antigo, uma barra recta a meio do ecrã.
    const vista = vistaComMargem();
    const feats = [];
    const partesAssinatura = [];
    for (const entry of markers.values()) {
      // A posição CRUA, não a do marcador: essa já vem encaixada, e projectá-la
      // daria sempre distância zero.
      let ll = entry.rawLngLat || null;
      if (!ll) {
        try {
          ll = entry.marker.getLngLat();
        } catch (_) {}
      }
      const visivel = ll && naVista(vista, ll.lng, ll.lat);
      const proj = visivel ? L.projectar(ll.lng, ll.lat, entry.linhaM) : null;
      if (!proj || proj.dist > MAX_DESVIO_M) {
        const estavaNaLinha = entry.el.dataset.linha === "1";
        // Primeiro o estado, depois o transform: ao contrário, o transform era
        // escrito ainda com o desvio da via e ficava com ele.
        definirLinha(entry, "0"); // fica o desenho HTML antigo
        if (estavaNaLinha) {
          entry.linhaBearing = null;
          if (typeof entry.bearing === "number")
            rodarCorpo(entry, entry.bearing);
          // Volta à posição do GPS: o encaixe já não se justifica.
          if (ll) posicionarMarcador(entry, [ll.lng, ll.lat]);
        }
        continue;
      }
      entry.linhaM = proj.m;
      const dir = sentido(entry, proj.m);
      const t = entry.train;
      const n = t.carriages || 4;
      const total = n * CARRUAGEM_M;
      const cheias = filledCarriages(t);
      const cor = carriageFillColor(t);
      for (let i = 0; i < n; i++) {
        // A posição que o GPS emite é a FRENTE do comboio, não o meio. As
        // carruagens estendem-se para trás dela: i = 0 é a da frente, colada
        // à posição, e a última fica a `total` metros atrás.
        const a =
          dir > 0 ? proj.m - (i + 1) * CARRUAGEM_M : proj.m + i * CARRUAGEM_M;
        const coords = L.fatia(
          a + CARRUAGEM_GAP_M / 2,
          a + CARRUAGEM_M - CARRUAGEM_GAP_M / 2,
        );
        if (coords.length < 2) continue;
        feats.push({
          type: "Feature",
          // A fatia vai sempre no sentido dos metros a crescer. Um comboio
          // com dir = +1 anda nesse sentido; com −1 anda ao contrário, e o
          // "seu lado" fica do outro lado da geometria.
          properties: {
            id: t.id,
            cheia: i < cheias ? 1 : 0,
            cor,
            lado: SINAL_LADO * dir,
          },
          geometry: { type: "LineString", coordinates: coords },
        });
      }
      // Meio metro de resolução: menos do que isso não se vê em nenhum zoom.
      partesAssinatura.push(
        `${t.id}:${Math.round(proj.m * 2)}:${dir}:${n}:${cheias}:${cor}:${SINAL_LADO}`,
      );
      definirLinha(entry, "1");
      // Com o comboio parado o ciclo não passa por aqui; o encaixe tem de
      // acontecer já. A deslizar, o ciclo faz o mesmo e isto é um no-op.
      posicionarMarcador(entry, L.ponto(proj.m));
      // O sinal de sentido alinha com a linha na posição da frente.
      const rumo = rumoNaLinha(proj.m, dir);
      if (rumo != null) {
        entry.linhaBearing = rumo;
        rodarCorpo(entry, rumo);
      }
    }
    const assinatura = partesAssinatura.join("|");
    if (assinatura === ultimaAssinatura) return; // nada mudou: sem setData
    ultimaAssinatura = assinatura;
    if (relogio3d) return;
    src.setData({ type: "FeatureCollection", features: feats });
    carrVazio = !feats.length;
  }

  // ─── HELPERS DE ESTILO ───────────────────────────────────────────────

  // A ocupação chega como percentagem (número) ou como sigla qualitativa
  // ("MB", "B", "M", "A", "MA"). A sigla não diz quantas carruagens vão
  // cheias, por isso é tratada como "sem número": todas pintadas a azul.
  function ocupacaoNumerica(train) {
    const o = train.occupancy;
    return typeof o === "number" && Number.isFinite(o) ? o : null;
  }

  function carriageFillColor(train) {
    const c = MAPA.OCCUPANCY_COLORS;
    const occ = ocupacaoNumerica(train);
    if (train.isOffline && train.occupancy == null) return c.offline;
    if (occ == null) return c.default;
    if (occ === 0) return c.empty;
    if (occ <= 50) return c.low;
    if (occ <= 85) return c.medium;
    return c.high;
  }

  function filledCarriages(train) {
    const n = train.carriages || 4;
    const occ = ocupacaoNumerica(train);
    if (occ == null) return n;
    return Math.round((occ / 100) * n);
  }

  // O anel no mapa é mais tolerante do que o painel: um ou dois minutos de
  // atraso não merecem alarme a esta escala, e um atraso grande tem de se
  // ver de longe. No painel o estado continua o mesmo (dotStatus).
  const ANEL_ATRASO_VERDE_ATE = 3; // menos do que isto: verde
  const ANEL_ATRASO_VERMELHO = 10; // isto ou mais: vermelho

  // Com a API v2 a cor vem pronta nas posições (c), com estes mesmos limites:
  // 0 verde (< 3 min) · 1 amarelo · 2 laranja (perturbação) · 3 vermelho (≥ 10).
  const ANEL_POR_COR = ["green", "yellow", "orange", "red"];

  function estadoDoAnel(train) {
    if (typeof train.c === "number" && ANEL_POR_COR[train.c])
      return ANEL_POR_COR[train.c];
    if (train.dotStatus !== "yellow") return train.dotStatus;
    const d = Number(train.delayMin) || 0;
    if (d < ANEL_ATRASO_VERDE_ATE) return "green";
    if (d >= ANEL_ATRASO_VERMELHO) return "red";
    return "yellow";
  }

  function ringColor(train) {
    return MAPA.STATUS_COLORS[estadoDoAnel(train)] || MAPA.STATUS_COLORS.gray;
  }

  // Pisca só a possível perturbação. Os suprimidos nunca chegam ao mapa
  // (buildMapTrains, mapa-api.js), por isso não há "vermelho a piscar".
  function isPulsing(train) {
    return train.dotStatus === "orange" || train.c === 2;
  }

  function isAtRest(position) {
    if (!position) return true;
    return position.segment === "boarding" || position.segment === "before";
  }

  // ─── LINHA DA FERTAGUS ────────────────────────────────────────────────

  function drawLine(map, geojson) {
    if (!geojson) return;
    // A mesma geometria que desenha a linha serve para pôr as carruagens nela.
    if (CARRUAGENS_NA_LINHA && window.MapaLinha && !window.MapaLinha.pronta()) {
      window.MapaLinha.carregar(geojson);
    }
    if (!map.getSource("fertagus-line")) {
      map.addSource("fertagus-line", { type: "geojson", data: geojson });
    }
    if (!map.getLayer("fertagus-line-casing")) {
      map.addLayer({
        id: "fertagus-line-casing",
        type: "line",
        source: "fertagus-line",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#1e293b",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 10],
          "line-opacity": 0.35,
        },
      });
    }
    if (!map.getLayer("fertagus-line")) {
      map.addLayer({
        id: "fertagus-line",
        type: "line",
        source: "fertagus-line",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": LINHA_CLARO,
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 16, 5],
          "line-opacity": 0.95,
        },
      });
    }
    aplicarTemaLinha(map);
    ensureCarriageLayers(map);
    // O mapa-tema.js dispara "styledata" quando o tema muda, e é também o que
    // acontece numa troca de estilo a sério. Serve para os dois casos.
    if (!map._ltLinhaTema) {
      map._ltLinhaTema = true;
      map.on("styledata", () => aplicarTemaLinha(map));
    }
  }

  // ─── COR DA LINHA CONFORME O TEMA ────────────────────────────────────
  // Só o traço da linha muda: sobre o basemap invertido, preto sobre escuro
  // desaparecia. O casing (o contorno largo e translúcido, #1e293b a 35%)
  // fica como está — é ele que dá volume ao traço nos dois temas.
  const LINHA_CLARO = "#000000";
  const LINHA_ESCURO = "#ffffff";

  function aplicarTemaLinha(map) {
    if (!map || !map.getLayer("fertagus-line")) return;
    const escuro = document.documentElement.classList.contains("dark");
    try {
      map.setPaintProperty(
        "fertagus-line",
        "line-color",
        escuro ? LINHA_ESCURO : LINHA_CLARO,
      );
    } catch (e) {
      console.warn("[MapaRender] cor da linha:", e && e.message);
    }
  }

  // ─── ESTAÇÕES (pontos + labels) ──────────────────────────────────────
  //
  // O marcador da Fertagus são DUAS camadas: um círculo branco com contorno
  // ("fertagus-stations-bg") e, por cima, o logótipo. O logótipo é composto
  // pelo mapa-icones.js com background "none" — se trouxesse fundo próprio
  // ficava um quadrado dentro do círculo.
  //
  // Regra entre as duas: o icon-size é ~68% do DIÂMETRO do círculo, que é
  // 2 × circle-radius. Mais do que isso e o logótipo encosta ao contorno,
  // dando a sensação de não haver círculo nenhum.
  //
  //   zoom   raio   diâmetro   icon-size
  //     6      5       10          7
  //     9      8       16         11
  //    12     16       32         22
  //    15     22       44         30
  //    17     30       60         41
  //
  // Do zoom 12 para cima nada mudou. Abaixo disso o marcador encolhe: com os
  // intermodais escondidos e as linhas a 0 px até ao zoom 10, a Fertagus fica
  // sozinha no mapa e ao tamanho grande tapava metade da margem sul. A partir
  // do 12 volta ao destaque de sempre.

  // ─── SELECÇÃO ────────────────────────────────────────────────────────
  // Sem anel por cima: o círculo branco de fundo passa à cor da selecção. As
  // estações favoritas (mapa-favoritos.js) têm uma sombra amarela esbatida à
  // volta do círculo, que fica branco como os outros.
  const FAVORITA = "#FFDD00";
  const FAV_LAYER = "fertagus-stations-fav";
  function selectionColorExpr(sel) {
    const mine = sel && sel.op === "fertagus" ? sel : null;
    const expr = window.MapaSelecao
      ? window.MapaSelecao.matchExpr(mine, ["name", "id"])
      : false;
    const green = (window.MapaSelecao && window.MapaSelecao.GREEN) || "#22C55E";
    return ["case", expr, green, "#ffffff"];
  }

  function filtroFavoritas() {
    const favs =
      window.MapaFavoritos && window.MapaFavoritos.nomesFertagus
        ? window.MapaFavoritos.nomesFertagus()
        : [];
    return ["in", ["get", "name"], ["literal", favs]];
  }

  // Por baixo do círculo da estação: amarelo cheio até à borda dele e a
  // desvanecer até ao raio de fora (cerca do dobro do raio do círculo, ver
  // stationBackgroundLayerDef). Sem contorno: é uma sombra, não um anel.
  function favoritaLayerDef() {
    return {
      id: FAV_LAYER,
      type: "circle",
      source: "fertagus-stations",
      filter: filtroFavoritas(),
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          8,
          ESTACAO_LOGO_ZOOM - 0.3,
          10,
          ESTACAO_LOGO_ZOOM,
          20,
          12,
          35,
          15,
          47,
          17,
          62,
        ],
        "circle-color": FAVORITA,
        "circle-blur": 0.6,
        "circle-opacity": 0.95,
      },
    };
  }

  function applyStationSelection(map, sel) {
    if (!map || !map.getLayer("fertagus-stations-bg")) return;
    try {
      map.setPaintProperty(
        "fertagus-stations-bg",
        "circle-color",
        selectionColorExpr(sel),
      );
    } catch (e) {
      console.warn("[MapaRender] selecção falhou:", e && e.message);
    }
  }

  const FERTAGUS_ICON = "fertagus-logo-icon";
  // Abaixo deste zoom as estações são só pontos brancos (sem logótipo). O
  // mapa abre no 10: aí já se vêem os logótipos.
  const ESTACAO_LOGO_ZOOM = 9.5;
  const FERTAGUS_LOGO = "/assets/img/logos/fertagus.png";
  let fertagusIconReady = false;

  // ─── SELO DA CP NAS ESTAÇÕES PARTILHADAS ─────────────────────────────
  // Estações onde a Fertagus e a CP param. O selo aparece ao lado do marcador
  // da Fertagus, mas só quando a camada da CP está ligada e com zoom suficiente
  // — caso contrário anunciava um operador que não está no mapa.
  // O clique continua a abrir a Fertagus: o selo é informação, não um atalho.
  const CP_BADGE_ICON = "cp-badge-icon";
  const CP_BADGE_LOGO = "/assets/img/logos/cp.png";
  const CP_BADGE_LAYER = "fertagus-cp-badge";
  const CP_BADGE_MINZOOM = 13; // igual ao dos restantes intermodais

  function cpBadgeLayerDef() {
    return {
      id: CP_BADGE_LAYER,
      type: "symbol",
      source: "fertagus-stations",
      minzoom: CP_BADGE_MINZOOM,
      // Sem nomes ainda: nada é desenhado até o cruzamento estar feito.
      filter: ["in", ["get", "name"], ["literal", []]],
      layout: {
        "icon-image": CP_BADGE_ICON,
        // Cerca de 45% do marcador da Fertagus.
        "icon-size": window.MapaIcones.sizeExpr([
          [8, 12],
          [12, 15],
          [15, 20],
          [17, 26],
        ]),
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
      paint: {
        // icon-translate é em pixéis e não é multiplicado pelo icon-size, o que
        // o torna previsível: encosta o selo à direita do círculo, cujo raio
        // vai de 12 a 30 px.
        "icon-translate": [
          "interpolate",
          ["linear"],
          ["zoom"],
          8,
          ["literal", [18, -8]],
          12,
          ["literal", [23, -10]],
          15,
          ["literal", [31, -14]],
          17,
          ["literal", [42, -19]],
        ],
      },
    };
  }

  function applyCpBadgeVisibility(map) {
    if (!map || !map.getLayer(CP_BADGE_LAYER)) return;
    const on = !window.MapaView || window.MapaView.isVisible("cp");
    try {
      map.setLayoutProperty(
        CP_BADGE_LAYER,
        "visibility",
        on ? "visible" : "none",
      );
    } catch (_) {}
  }

  function refreshCpBadges(map) {
    if (!map || !window.GtfsHorarios || !window.GtfsHorarios.sharedFertagusCp)
      return;
    // Se a camada da CP está desligada, os dados nem sequer são descarregados.
    const on = !window.MapaView || window.MapaView.isVisible("cp");
    if (!on) {
      applyCpBadgeVisibility(map);
      return;
    }
    const ready =
      window.MapaCP && window.MapaCP.ensureLoaded
        ? window.MapaCP.ensureLoaded()
        : Promise.resolve();
    Promise.all([ready, window.MapaIcones ? ensureCpBadgeIcon(map) : false])
      .then(([, iconOk]) => {
        if (!iconOk) return null;
        return window.GtfsHorarios.sharedFertagusCp();
      })
      .then((shared) => {
        if (!shared || !map.getSource("fertagus-stations")) return;
        // O filtro compara pelo nome tal como está no geojson das estações.
        const nomes = [];
        for (const st of window.MAPA && window.MAPA.STATIONS
          ? window.MAPA.STATIONS
          : [])
          if (shared.has(normName(st.name))) nomes.push(st.name);
        if (!map.getLayer(CP_BADGE_LAYER)) map.addLayer(cpBadgeLayerDef());
        map.setFilter(CP_BADGE_LAYER, [
          "in",
          ["get", "name"],
          ["literal", nomes],
        ]);
        applyCpBadgeVisibility(map);
        // Clicar no selo abre a Fertagus, tal como o resto do marcador.
        if (!map._ltCpBadgeClick) {
          map._ltCpBadgeClick = true;
          map.on("click", CP_BADGE_LAYER, onStationFeatureClick);
          map.on("mouseenter", CP_BADGE_LAYER, () => {
            map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", CP_BADGE_LAYER, () => {
            map.getCanvas().style.cursor = "";
          });
        }
      })
      .catch((e) => console.warn("[MapaRender] selos da CP:", e && e.message));
  }

  function ensureCpBadgeIcon(map) {
    return window.MapaIcones.ensure(map, {
      id: CP_BADGE_ICON,
      url: CP_BADGE_LOGO,
      // Redondo com traço, para ler como um selo ao lado do círculo maior.
      background: "circle",
      padding: 0.18,
    });
  }

  function normName(v) {
    return String(v == null ? "" : v)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // Círculo branco de fundo. É também o alvo de clique: é um círculo perfeito
  // e já responde antes de o logótipo carregar.
  function stationBackgroundLayerDef() {
    return {
      id: "fertagus-stations-bg",
      type: "circle",
      source: "fertagus-stations",
      paint: {
        // Ao longe (abaixo de ESTACAO_LOGO_ZOOM) só um ponto branco: com o
        // logótipo eram dezenas de círculos amontoados na linha.
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          2.5,
          ESTACAO_LOGO_ZOOM - 0.3,
          3.5,
          ESTACAO_LOGO_ZOOM,
          8.5,
          12,
          16,
          15,
          22,
          17,
          30,
        ],
        // Verde na estação seleccionada. É este círculo que faz de fundo do
        // logótipo, por isso é aqui que a selecção se vê.
        "circle-color": selectionColorExpr(
          window.MapaSelecao && window.MapaSelecao.current(),
        ),
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          1,
          ESTACAO_LOGO_ZOOM,
          1.5,
          15,
          2.5,
        ],
        "circle-stroke-color": "#0f172a",
      },
    };
  }

  function stationLayerDef() {
    if (fertagusIconReady && window.MapaIcones) {
      return {
        id: "fertagus-stations-layer",
        type: "symbol",
        source: "fertagus-stations",
        minzoom: ESTACAO_LOGO_ZOOM,
        layout: {
          "icon-image": FERTAGUS_ICON,
          // ~68% do diâmetro do círculo em todos os pontos, para o logótipo
          // não encostar ao contorno nem se perder no branco.
          "icon-size": window.MapaIcones.sizeExpr([
            [6, 7],
            [9, 11],
            [12, 22],
            [15, 30],
            [17, 41],
          ]),
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      };
    }
    // Enquanto o logótipo não chega, esta camada não desenha nada — quem se vê
    // é o círculo branco de baixo. rgba(0,0,0,0) em vez de "transparent", para
    // não depender de o parser de cores aceitar nomes CSS.
    return {
      id: "fertagus-stations-layer",
      type: "circle",
      source: "fertagus-stations",
      paint: { "circle-radius": 0, "circle-color": "rgba(0,0,0,0)" },
    };
  }

  function ensureStationIcon(map) {
    if (fertagusIconReady || !window.MapaIcones) return;
    window.MapaIcones.ensure(map, {
      id: FERTAGUS_ICON,
      url: FERTAGUS_LOGO,
      // Sem fundo: o círculo por baixo já é o fundo branco. Com "none" o
      // icon-size passa a ser exactamente o tamanho do logótipo.
      background: "none",
    }).then((ok) => {
      if (!ok) return; // sem logótipo fica só o círculo branco
      fertagusIconReady = true;
      if (map.getLayer("fertagus-stations-layer"))
        window.MapaIcones.replaceLayer(map, stationLayerDef());
    });
  }

  function onStationFeatureClick(e) {
    const f = e.features && e.features[0];
    if (!f) return;
    const station = MAPA.STATIONS.find(
      (s) => s.name === f.properties.name || s.apiName === f.properties.name,
    );
    if (station && window.MapaStation) window.MapaStation.open(station);
  }

  function drawStations(map, stops) {
    if (!stops) return;
    const features = stops.map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.c[1], s.c[0]] },
      properties: { id: s.id, name: s.n },
    }));

    if (!map.getSource("fertagus-stations")) {
      map.addSource("fertagus-stations", {
        type: "geojson",
        data: { type: "FeatureCollection", features },
      });
    }

    // A. Círculo de fundo primeiro. É também o que fica verde na estação
    // seleccionada.
    if (!map.getLayer("fertagus-stations-bg")) {
      map.addLayer(favoritaLayerDef());
      map.addLayer(stationBackgroundLayerDef());
      if (window.MapaSelecao && !map._ltSelFertagus) {
        map._ltSelFertagus = true;
        window.MapaSelecao.register((sel) => applyStationSelection(map, sel));
        // Uma estrela a mais ou a menos põe ou tira a auréola.
        window.addEventListener("lt:favoritos", () => {
          if (map.getLayer(FAV_LAYER))
            map.setFilter(FAV_LAYER, filtroFavoritas());
        });
      }
    }

    // B. Logótipo por cima.
    if (!map.getLayer("fertagus-stations-layer")) {
      map.addLayer(stationLayerDef());
      ensureStationIcon(map);
    }

    // C. Nomes no topo.
    if (!map.getLayer("fertagus-stations-labels")) {
      map.addLayer({
        id: "fertagus-stations-labels",
        type: "symbol",
        source: "fertagus-stations",
        minzoom: 11,
        layout: {
          "text-field": ["get", "name"],
          // Uma fonte só: o servidor de glyphs deste estilo devolve 404 para
          // fontstacks combinados. Ver a nota no mapa-icones.js.
          "text-font": (window.MapaIcones && window.MapaIcones.FONT) || [
            "Noto Sans Bold",
          ],
          "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 16, 14],
          // 2,5 em a 14 px dá ~35 px, mais do que os 30 px de raio do círculo
          // ao zoom 17 — o nome fica abaixo do marcador, não por cima.
          "text-offset": [0, 2.5],
          "text-anchor": "top",
          "text-letter-spacing": 0.05,
          "text-transform": "uppercase",
        },
        paint: {
          "text-color": "#0f172a",
          "text-halo-color": "#ffffff",
          "text-halo-width": 2,
          "text-halo-blur": 0.5,
        },
      });
    }

    // D. Interacção no círculo de fundo, não no logótipo: a área de clique é um
    // círculo perfeito e funciona mesmo antes de o ícone carregar.
    map.on("click", "fertagus-stations-bg", onStationFeatureClick);
    // As estações entram depois da linha: as carruagens voltam para cima.
    ensureCarriageLayers(map);
    carruagensAoTopo(map);

    // Selos da CP nas estações partilhadas, e a acompanhar o botão do olho.
    // Atrás do portão: com a camada da CP ligada, isto descarregava a CP
    // inteira ao mesmo tempo que as estações da Fertagus eram desenhadas.
    LTArranque.depois(() => refreshCpBadges(map));

    // A Fertagus está desenhada. O portão abre no primeiro "idle" (o mapa
    // acabou de pintar) ou ao fim de 2,5 s, o que vier primeiro.
    if (!LTArranque.aberto()) {
      const abrir = (m) => LTArranque.abrir(m);
      try {
        map.once("idle", () => abrir("fertagus desenhada"));
      } catch (_) {}
      setTimeout(() => abrir("limite de 2,5 s depois das estações"), 2500);
    }
    if (window.MapaView && !map._ltCpBadgeWatch) {
      map._ltCpBadgeWatch = true;
      // O onChange chama o ouvinte logo ao registar, com o estado actual —
      // era por aqui que a CP inteira escapava ao portão.
      window.MapaView.onChange(() =>
        LTArranque.depois(() => refreshCpBadges(map)),
      );
    }

    map.on("mouseenter", "fertagus-stations-bg", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "fertagus-stations-bg", () => {
      map.getCanvas().style.cursor = "";
    });
  }

  // ─── CARTÕES DE ESTAÇÃO NO TRAJECTO ──────────────────────────────────

  function computeNodeDelayMin(node) {
    if (!node || !window.MapaGeo) return null;
    const prog = window.MapaGeo.parseTimeHHMMSS(node.HoraProgramada);
    const prev = window.MapaGeo.parseTimeHHMMSS(node.HoraPrevista);
    if (!prog || !prev) return null;
    return Math.floor((prev.getTime() - prog.getTime()) / 60000);
  }

  function nodeTimeString(node) {
    if (!node) return "--:--";
    const prev = (node.HoraPrevista || "").substring(0, 5);
    const prog = (node.HoraProgramada || "").substring(0, 5);
    if (prev && !prev.startsWith("HH")) return prev;
    if (prog && !prog.startsWith("HH")) return prog;
    return "--:--";
  }

  function offsetForCard(stationKey, idxInCluster, totalInCluster) {
    // Estações distantes → posicionar acima da estação.
    if (!NORTH_CLUSTER.has(stationKey)) return [0, -10];

    // Cluster norte: spread em 4 quadrantes
    const slot = idxInCluster % 4;
    const offsets = [
      [-58, -14],
      [58, -14],
      [-58, 30],
      [58, 30],
    ];
    return offsets[slot];
  }

  // Resolver problema de cartões sobre estações futuras

  function buildStationCardHtml(station, timeStr, delayMin, isDestination) {
    const onTime = delayMin == null || delayMin < 1;
    const ringHex = onTime ? "#10b981" : "#f59e0b";
    const ringRgb = onTime ? "16,185,129" : "245,158,11";
    const delayBadge = !onTime
      ? `<span class="rsc-delay">+${delayMin} MIN</span>`
      : `<span class="rsc-ontime">A horas</span>`;

    const destTag = isDestination
      ? `<span class="rsc-dest" aria-label="Destino"></span>`
      : "";
    return `
      <div class="rsc-pill" data-station-key="${escapeHtml(station.key)}"
           style="--rsc-ring:${ringHex}; --rsc-glow:rgba(${ringRgb},.35);">
        ${destTag}
        <div class="rsc-row1">
          <span class="rsc-name">${escapeHtml(station.name)}</span>
          <span class="rsc-time">${escapeHtml(timeStr)}</span>
        </div>
        <div class="rsc-row2">${delayBadge}</div>
      </div>`;
  }

  function drawRouteStationCards(train) {
    clearRouteStationCards();
    if (!train || !mainMap || typeof maplibregl === "undefined") return;
    const allRemaining = remainingNodes(train);
    if (allRemaining.length === 0) return;
    let remaining = [];

    // 3. A LÓGICA DO FILTRO:
    // Se o userOriginKey e userDestKey existirem (vieram do link),
    // filtramos TODOS os nós do comboio (mesmo os que já passaram) para mostrar só estes dois.
    if (userOriginKey && userDestKey) {
      // PRIORIDADE 1: LINK (Mostra apenas as duas escolhidas)
      remaining = train.nodes.filter((node) => {
        const st = MAPA.resolveStationByApiId(node.EstacaoID);
        return st && (st.key === userOriginKey || st.key === userDestKey);
      });
    } else {
      // PRIORIDADE 2: NAVEGAÇÃO NORMAL (Respeita o Zoom)
      const currentZoom = mainMap.getZoom();
      lastZoomStateWasDetailed = currentZoom >= 10.8; // O nosso limite de zoom

      remaining = allRemaining.filter((node, idx) => {
        const isDestination = idx === allRemaining.length - 1;
        // Mostra se: for o destino final OR houver zoom suficiente OR for estação importante
        if (isDestination || lastZoomStateWasDetailed) return true;

        const st = MAPA.resolveStationByApiId(node.EstacaoID);
        return st && IMPORTANT_STATIONS.has(st.key);
      });
    }

    if (remaining.length === 0) return;
    let clusterIdx = 0;
    const clusterCount = remaining.filter((n) => {
      const st = MAPA.resolveStationByApiId(n.EstacaoID);
      return st && NORTH_CLUSTER.has(st.key);
    }).length;

    const lastNode = remaining[remaining.length - 1];

    remaining.forEach((node) => {
      const st = MAPA.resolveStationByApiId(node.EstacaoID);
      if (!st) return;
      const inCluster = NORTH_CLUSTER.has(st.key);
      const idx = inCluster ? clusterIdx++ : 0;

      const delayMin = computeNodeDelayMin(node);
      const timeStr = nodeTimeString(node);
      const isDestination = node === lastNode;

      const el = document.createElement("div");
      el.className = ""; // estacao removida
      el.innerHTML = buildStationCardHtml(st, timeStr, delayMin, isDestination);

      const offset = offsetForCard(st.key, idx, clusterCount);
      const m = new maplibregl.Marker({
        element: el,
        anchor: "bottom-right",
        offset: [0, -10],
      })
        .setLngLat([st.lng, st.lat])
        .addTo(mainMap);

      routeCardMarkers.set(st.key, { marker: m, el, station: st, node });
    });
  }

  function updateRouteStationCards(train) {
    if (!train) return;

    let remaining = [];
    if (userOriginKey && userDestKey) {
      remaining = train.nodes.filter((node) => {
        const st = MAPA.resolveStationByApiId(node.EstacaoID);
        return st && (st.key === userOriginKey || st.key === userDestKey);
      });
    } else {
      const allRemaining = remainingNodes(train);
      remaining = allRemaining.filter((node, idx) => {
        const isDestination = idx === allRemaining.length - 1;
        if (isDestination || lastZoomStateWasDetailed) return true;
        const st = MAPA.resolveStationByApiId(node.EstacaoID);
        return st && IMPORTANT_STATIONS.has(st.key);
      });
    }

    const remainingKeys = new Set();
    for (const node of remaining) {
      const st = MAPA.resolveStationByApiId(node.EstacaoID);
      if (!st) continue;
      remainingKeys.add(st.key);
      const entry = routeCardMarkers.get(st.key);
      if (!entry) continue;
      const delayMin = computeNodeDelayMin(node);
      const timeStr = nodeTimeString(node);
      const isDestination = node === remaining[remaining.length - 1];
      entry.el.innerHTML = buildStationCardHtml(
        entry.station,
        timeStr,
        delayMin,
        isDestination,
      );
      entry.node = node;
    }
    // Remove cards de estações já passadas
    for (const [key, entry] of Array.from(routeCardMarkers.entries())) {
      if (!remainingKeys.has(key)) {
        try {
          entry.marker.remove();
        } catch (_) {}
        routeCardMarkers.delete(key);
      }
    }
  }

  function clearRouteStationCards() {
    for (const e of routeCardMarkers.values()) {
      try {
        e.marker.remove();
      } catch (_) {}
    }
    routeCardMarkers.clear();
  }

  // ─── MARKER DOS COMBOIOS ─────────────────────────────────────────────

  function buildMarkerHtml(train) {
    const carCount = train.carriages || 4;
    const filled = filledCarriages(train);
    const fill = carriageFillColor(train);
    const ring = ringColor(train);

    const carriagesHtml = [];
    for (let i = 0; i < carCount; i++) {
      const active = i < filled;
      const bg = active ? fill : "var(--car-empty, #3f3f46)";
      const bc = active ? fill : "var(--car-empty, #3f3f46)";
      carriagesHtml.push(
        `<div class="train-carriage" data-active="${active ? "1" : "0"}"
               style="background-color:${bg}; border-color:${bc};"></div>`,
      );
    }

    const wifiHtml = `
      <svg class="train-wifi" viewBox="0 0 24 18" xmlns="http://www.w3.org/2000/svg"
           style="--wifi-color:${ring};">
        <path class="wifi-arc wifi-arc-3" d="M3 11 Q 12 -1 21 11" />
        <path class="wifi-arc wifi-arc-2" d="M6 13 Q 12 5 18 13" />
        <path class="wifi-arc wifi-arc-1" d="M9 15 Q 12 11 15 15" />
        <circle class="wifi-dot" cx="12" cy="17" r="1.1" />
      </svg>`;

    const frontSvg = `
      <img src="/assets/img/front_fertagus.webp" class="train-front-img" alt="" aria-hidden="true"
           data-front-img="1" />
    `;

    const arrowSvg = `
      <svg class="train-arrow-svg" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <polygon points="6,3 21,12 6,21" fill="${ring}"
                 stroke="white" stroke-width="1.8" stroke-linejoin="round" />
      </svg>`;

    return `
      <div class="train-view train-view-icon ${isPulsing(train) ? "pulse" : ""}"
           style="--ring-color:${ring}; --ring-glow:${ring}55;">
        <div class="train-icon-disc">
          <div class="train-ring"></div>
          <div class="train-front">${frontSvg}</div>
        </div>
        <div class="train-arrow" data-at-rest="0">
          ${arrowSvg}
        </div>
      </div>

      <div class="train-view train-view-cars ${isPulsing(train) ? "pulse" : ""}"
           style="--ring-color:${ring};">
        <div class="train-cars-body">
          <div class="train-wifi-badge">${wifiHtml}</div>
          <div class="train-cars-wrapper" data-car-count="${carCount}">
            ${carriagesHtml.join("")}
          </div>
        </div>
      </div>
    `;
  }

  function updateMarkerStyle(entry, train) {
    const el = entry.el;
    const ring = ringColor(train);
    const fill = carriageFillColor(train);
    const filled = filledCarriages(train);

    const iconView = el.querySelector(".train-view-icon");
    const carsView = el.querySelector(".train-view-cars");
    if (iconView) {
      iconView.style.setProperty("--ring-color", ring);
      iconView.style.setProperty("--ring-glow", ring + "55");
      const poly = iconView.querySelector(".train-arrow-svg polygon");
      if (poly) poly.setAttribute("fill", ring);
    }
    if (carsView) {
      carsView.style.setProperty("--ring-color", ring);
      const wifi = carsView.querySelector(".train-wifi");
      if (wifi) wifi.style.setProperty("--wifi-color", ring);
    }

    const carriageEls = el.querySelectorAll(".train-carriage");
    const carCount = train.carriages || 4;
    if (carriageEls.length !== carCount) {
      el.innerHTML = buildMarkerHtml(train);
      ensureFrontFallback(el);
      return;
    }
    carriageEls.forEach((c, i) => {
      const active = i < filled;
      c.dataset.active = active ? "1" : "0";
      c.style.backgroundColor = active ? fill : "";
      c.style.borderColor = active ? fill : "";
    });

    iconView.classList.toggle("pulse", isPulsing(train));
    carsView.classList.toggle("pulse", isPulsing(train));
  }

  /**
   * Liga onerror em JS (em vez de inline) para cumprir CSP.
   */
  function ensureFrontFallback(el) {
    const img = el.querySelector('[data-front-img="1"]');
    if (!img) return;
    img.addEventListener("error", () => {
      const span = document.createElement("span");
      span.className = "train-front-fallback";
      img.replaceWith(span);
    });
  }

  function scaleCarriagesToRealWorld(entry, zoom) {
    if (zoom < MAPA.ZOOM_DETAIL_CUTOFF || !entry.map) return;

    const train = entry.train;
    const carCount = train.carriages || 4;

    const carLengthMeters = CARRUAGEM_M - CARRUAGEM_GAP_M;
    const carWidthMeters = 10;

    const coords = entry.marker.getLngLat();
    const metersPerPixel =
      (156543.03392 * Math.cos((coords.lat * Math.PI) / 180)) /
      Math.pow(2, zoom);
    const pixelsPerMeter = 1 / metersPerPixel;

    let carLengthPx = carLengthMeters * pixelsPerMeter;
    let carWidthPx = carWidthMeters * pixelsPerMeter;

    carLengthPx = Math.max(carLengthPx, 6);
    carWidthPx = Math.max(carWidthPx, 6);

    const wrapper = entry.el.querySelector(".train-cars-wrapper");
    if (wrapper) {
      const gapPx = Math.max(1, CARRUAGEM_GAP_M * pixelsPerMeter);
      wrapper.style.gap = `${gapPx}px`;
      wrapper.style.padding = "0";
      wrapper.style.width = `${carWidthPx}px`;
    }

    const carriages = entry.el.querySelectorAll(".train-carriage");
    carriages.forEach((c) => {
      c.style.height = `${carLengthPx}px`;
      c.style.width = "100%";
      c.style.flex = "0 0 auto";
    });
  }

  function applyRotation(entry, bearing) {
    const arrow = entry.el.querySelector(".train-arrow");
    const body = entry.el.querySelector(".train-cars-body");

    if (arrow) {
      arrow.style.transform = `translate(-50%, -50%) rotate(${bearing - 90}deg) translateX(30px)`;
    }
    if (body) {
      // Com o comboio encaixado na linha manda o rumo da linha. Sem isto, o
      // animateMarkers repunha o rumo do GPS a cada frame de deslize, e o
      // sinal voltava a desalinhar entre actualizações.
      const b =
        entry.el.dataset.linha === "1" && typeof entry.linhaBearing === "number"
          ? entry.linhaBearing
          : bearing;
      body.style.transform = transformCorpo(entry, b);
      entry._rumoAplicado = b;
    }
  }

  function applyViewState(entry, zoom, position) {
    const isDetail = zoom >= MAPA.ZOOM_DETAIL_CUTOFF;
    entry.el.dataset.view = isDetail ? "cars" : "icon";

    const atRest = isAtRest(position);
    const arrow = entry.el.querySelector(".train-arrow");
    if (arrow) arrow.dataset.atRest = atRest ? "1" : "0";
  }

  // ─── API PÚBLICA: MARKERS ────────────────────────────────────────────

  function upsertTrain(map, train, position, zoom) {
    if (!position) return;
    let entry = markers.get(train.id);
    const now = performance.now();

    if (!entry) {
      const el = document.createElement("div");
      el.className = "train-marker";
      el.innerHTML = buildMarkerHtml(train);
      ensureFrontFallback(el);

      const onPress = (e) => {
        e.stopPropagation();
        userOriginKey = null;
        userDestKey = null;
        if (typeof clickHandler === "function") {
          const currentEntry = markers.get(train.id);
          const freshTrain = currentEntry ? currentEntry.train : train;
          clickHandler(freshTrain);
        }
      };
      el.addEventListener("click", onPress);
      // Teclado: Enter e Espaço abrem o comboio, como um botão.
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPress(e);
        }
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: "center",
        rotationAlignment: "map",
        pitchAlignment: "map",
      })
        .setLngLat([position.lng, position.lat])
        .addTo(map);
      tornarAcessivel(el, train);

      entry = {
        marker,
        el,
        train,
        bearing: position.bearing || 0,
        startBearing: position.bearing || 0,
        targetBearing: position.bearing || 0,
        map,
        startPos: { lng: position.lng, lat: position.lat },
        targetPos: { lng: position.lng, lat: position.lat },
        animationStartTime:
          now - (MAPA.TRAIN_GLIDE_MS || MAPA.POSITION_UPDATE_MS || 0),
        _assente: true,
        rawLngLat: { lng: position.lng, lat: position.lat },
        isRealPosition: !!position.isReal,
      };
      markers.set(train.id, entry);

      applyViewState(entry, zoom, position);
      applyRotation(entry, position.bearing || 0);
      scaleCarriagesToRealWorld(entry, zoom);

      acordarCiclo();

      // Se este é o comboio focado, atualiza cards e foco
      if (routeFocusTrainId === train.id) {
        drawRouteStationCards(train);
        recomputeRouteFocusIfNeeded(train);
      }

      entry.el.classList.toggle("is-focused", routeFocusTrainId === train.id);
      return;
    }

    entry.map = map;
    tornarAcessivel(entry.el, train);
    // O deslize novo começa onde o comboio ESTÁ — calculado a partir do
    // deslize anterior —, e não onde está desenhado. Um comboio fora do ecrã
    // não é redesenhado (ver animateMarkers); partir da posição desenhada
    // deixava-o para trás, e ao arrastar o mapa até ele vias-o a correr para
    // apanhar o atraso. Para um comboio visível é o mesmo ponto.
    const glideMsU = MAPA.TRAIN_GLIDE_MS || MAPA.POSITION_UPDATE_MS;
    const tAgora =
      entry.startPos && entry.targetPos && glideMsU
        ? Math.max(0, Math.min(1, (now - entry.animationStartTime) / glideMsU))
        : 1;
    let pontoLogico;
    if (entry.startPos && entry.targetPos) {
      pontoLogico = {
        lng: lerp(entry.startPos.lng, entry.targetPos.lng, tAgora),
        lat: lerp(entry.startPos.lat, entry.targetPos.lat, tAgora),
      };
    } else {
      const v = entry.marker.getLngLat();
      pontoLogico = { lng: v.lng, lat: v.lat };
    }
    // O mesmo para o rumo: o valor em entry.bearing é o último APLICADO, que
    // fica parado enquanto o comboio está fora do ecrã.
    const rumoLogico =
      entry.startBearing !== undefined && entry.targetBearing !== undefined
        ? lerp(entry.startBearing, entry.targetBearing, tAgora)
        : entry.bearing || 0;
    entry.startPos = pontoLogico;
    entry.targetPos = { lng: position.lng, lat: position.lat };
    entry.animationStartTime = now;
    // Deslize novo: o ciclo pode estar a dormir, e este comboio volta a mexer.
    entry._assente = false;
    acordarCiclo();

    const newBearing = position.bearing || 0;
    let delta = newBearing - rumoLogico;

    // Contornar bloqueios de 360º para girar sempre pelo caminho mais curto
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    if (Math.abs(delta) > 0.5) {
      entry.startBearing = rumoLogico;
      entry.targetBearing = entry.startBearing + delta;
    } else {
      entry.startBearing = rumoLogico;
      entry.targetBearing = rumoLogico;
    }

    if (
      entry.train.dotStatus !== train.dotStatus ||
      estadoDoAnel(entry.train) !== estadoDoAnel(train) ||
      entry.train.occupancy !== train.occupancy ||
      entry.train.carriages !== train.carriages ||
      entry.train.isOffline !== train.isOffline
    ) {
      updateMarkerStyle(entry, train);
    }
    entry.train = train;
    entry.isRealPosition = !!position.isReal;

    applyViewState(entry, zoom, position);
    scaleCarriagesToRealWorld(entry, zoom);

    if (routeFocusTrainId === train.id) {
      updateRouteStationCards(train);
      recomputeRouteFocusIfNeeded(train);
    }
  }

  function onZoomChange(zoom) {
    for (const entry of markers.values()) {
      applyViewState(entry, zoom, null);
      scaleCarriagesToRealWorld(entry, zoom);
    }
    const isDetailed = zoom >= 10.8;
    // Só recalculamos os cartões se o utilizador cruzou a linha de zoom (para não sobrecarregar o browser)
    if (routeFocusTrainId && isDetailed !== lastZoomStateWasDetailed) {
      lastZoomStateWasDetailed = isDetailed;
      const t = trainById(routeFocusTrainId);
      if (t) drawRouteStationCards(t); // Redesenha magicamente as estações em falta!
    }
  }

  function removeTrain(trainId) {
    const entry = markers.get(trainId);
    if (!entry) return;
    try {
      entry.marker.remove();
    } catch (_) {}
    markers.delete(trainId);
  }

  // Indica se o marcador deste comboio está a usar posição REAL (TML) ou
  // a estimativa do mapa-geo. Usado pelo modal de detalhes para o rótulo.
  function isRealPosition(trainId) {
    const entry = markers.get(trainId);
    return !!(entry && entry.isRealPosition);
  }

  function removeMissingTrains(currentIds) {
    const keep = new Set(currentIds);
    for (const id of Array.from(markers.keys())) {
      if (!keep.has(id)) removeTrain(id);
    }
  }

  function removeAllTrains() {
    for (const id of Array.from(markers.keys())) removeTrain(id);
  }

  function setClickHandler(fn) {
    clickHandler = fn;
  }

  function getMarkers() {
    return markers;
  }

  // ─── QUEM PRECISA DO MAPA ────────────────────────────────────────────
  // Os módulos que desenham por cima (Metro, MTS, CP, guardadas, perto de
  // mim, tema) registam-se aqui, em vez de cada um envolver o setMap com um
  // setInterval à espera do MapaRender. Correm pela ordem de registo, logo a
  // seguir ao setMap; quem se registar depois de o mapa existir corre já.
  // Um que falhe não impede os outros nem o arranque do mapa.
  const aEsperaDoMapa = [];
  function correrComMapa(fn) {
    try {
      fn(mainMap);
    } catch (e) {
      console.error("[MapaRender] quandoMapa:", e);
    }
  }
  function quandoMapa(fn) {
    if (typeof fn !== "function") return;
    if (mainMap) correrComMapa(fn);
    else aEsperaDoMapa.push(fn);
  }

  // ─── INTERAÇÃO MANUAL DO USER COM O MAPA ─────────────────────────────
  function setMap(mapInstance) {
    mainMap = mapInstance;
    acessibilidadePainel();
    // Se a linha nunca chegar a ser desenhada (a rede falhou), o resto do mapa
    // não pode ficar à espera para sempre.
    setTimeout(() => LTArranque.abrir("limite de 6 s depois do mapa"), 6000);
    const detachIfUser = (e) => {
      if (!routeFocusTrainId) return;
      if (isFlying) return; // movimento causado pelo nosso fitBounds
      if (e && e.originalEvent) {
        routeFocusUserDetached = true;
        // NOVO: Desativar followMode e repor botão se houver interação mecânica do utilizador (pan, scroll, pitch)
        if (followModeTrainId) {
          followModeTrainId = null;
          // o botão 3D só existe enquanto se segue
          const b3 = document.querySelector('[data-details-action="3d"]');
          if (b3) b3.hidden = true;
          const b = document.querySelector('[data-details-action="follow"]');
          if (b) {
            b.classList.remove(
              "text-blue-500",
              "dark:text-blue-400",
              "bg-blue-50",
              "dark:bg-blue-500/10",
            );
            b.classList.add(
              "text-zinc-400",
              "hover:text-zinc-900",
              "dark:hover:text-white",
            );
          }
        }
      }
    };
    // Com mais zoom os comboios andam mais píxeis: o ciclo recalcula já em
    // vez de esperar pelo fim da espera anterior.
    mainMap.on("zoomend", acordarCiclo);
    // Um comboio que entra no ecrã depois de arrastar o mapa é posto no sítio
    // logo, sem esperar pelo fim da espera.
    mainMap.on("moveend", acordarCiclo);
    mainMap.on("dragstart", detachIfUser);
    mainMap.on("touchstart", detachIfUser);
    mainMap.on("wheel", detachIfUser);
    mainMap.on("rotatestart", detachIfUser);
    mainMap.on("pitchstart", detachIfUser);
    aEsperaDoMapa.splice(0).forEach(correrComMapa);
  }

  function isFollowModeActive(trainId) {
    return followModeTrainId === trainId;
  }

  // ─── SEGUIR O COMBOIO ────────────────────────────────────────────────
  // A câmara vai atrás do comboio, inclinada, a olhar no sentido da viagem:
  // o comboio fica em baixo, logo acima da folha dos detalhes (minimizada),
  // e o resto do ecrã é o que vem à frente. O jumpTo frame-a-frame mantém o
  // centro e o rumo; a inclinação e o zoom são deste easeTo de entrada.
  const SEGUIR_PITCH = 55;
  const SEGUIR_ZOOM = 16.3;
  function paddingSeguir() {
    const H = window.innerHeight;
    // No computador o painel fica à direita (440px): o comboio fica à
    // esquerda dele, a ~65% da altura.
    if (window.innerWidth >= 768)
      return {
        top: Math.round(H * 0.4),
        bottom: Math.round(H * 0.1),
        left: 0,
        right: 480,
      };
    // No telemóvel, centro a ~55% da altura: margem de baixo = a folha
    // minimizada (~36%).
    return {
      top: Math.round(H * 0.46),
      bottom: Math.round(Math.max(260, H * 0.36)),
      left: 0,
      right: 0,
    };
  }

  function camaraSeguir(train, duracao) {
    const entry = markers.get(train.id);
    const pos = entry
      ? { lng: entry.targetPos.lng, lat: entry.targetPos.lat }
      : window.MapaGeo.computeTrainPosition(train, new Date());
    const bearing = entry
      ? entry.el.dataset.linha === "1" && typeof entry.linhaBearing === "number"
        ? entry.linhaBearing
        : entry.targetBearing || entry.bearing || 0
      : pos.bearing || 0;

    // No fim, a câmara passa a ser atualizada frame-a-frame no jumpTo().
    voar(
      () =>
        mainMap.easeTo({
          center: [pos.lng, pos.lat],
          zoom: SEGUIR_ZOOM,
          pitch: SEGUIR_PITCH,
          bearing: bearing,
          padding: paddingSeguir(),
          duration: duracao,
        }),
      acordarCiclo,
    );
    acordarCiclo();
  }

  function toggleFollowMode(train) {
    if (!mainMap || !train) return false;
    if (followModeTrainId === train.id) {
      // Desativar: o mapa volta a plano e a norte e larga as margens do
      // seguir (ficam no mapa e, somadas às do enquadramento, já não cabiam
      // no ecrã: o MapLibre desistia em silêncio); depois, o foco do
      // percurso.
      followModeTrainId = null;
      voar(
        () =>
          mainMap.easeTo({
            pitch: 0,
            bearing: 0,
            padding: { top: 0, bottom: 0, left: 0, right: 0 },
            duration: 500,
          }),
        () => {
          if (routeFocusTrainId === train.id && !followModeTrainId)
            applyRouteFocus(train, { subtle: false });
        },
      );
      return false;
    } else {
      followModeTrainId = train.id;
      routeFocusTrainId = train.id;
      routeFocusUserDetached = false;
      camaraSeguir(train, 1200);
      return true;
    }
  }

  // Depois da vista 3D (mapa-3d.js), a câmara do seguir volta a ser esta.
  function retomarSeguir() {
    if (!mainMap || !followModeTrainId) return false;
    const entry = markers.get(followModeTrainId);
    if (!entry) return false;
    camaraSeguir(entry.train, 900);
    return true;
  }

  // ─── EXPORT ──────────────────────────────────────────────────────────
  window.MapaRender = {
    setMap,
    quandoMapa,
    // Focus
    toggleFollowMode,
    isFollowModeActive,
    retomarSeguir,
    usarRelogio3d,
    passo3d,
    // Novo modelo
    startRouteFocus,
    endRouteFocus,
    mostrarTrajeto,
    esconderTrajeto: limparTrajetoFuturo,
    isRouteFocused,
    drawRouteStationCards,
    updateRouteStationCards,
    clearRouteStationCards,
    showWholeLine,
    setUserRouteFilter,
    // Compat
    startTracking,
    startTrackingTrain,
    stopTracking,
    focusStation,
    recenterTracking,
    // Render
    drawLine,
    drawStations,
    upsertTrain,
    removeTrain,
    removeMissingTrains,
    removeAllTrains,
    onZoomChange,
    setClickHandler,
    getMarkers,
    isRealPosition,
    _ringColor: ringColor,
    _carriageFillColor: carriageFillColor,
    _atualizarCarruagens: atualizarCarruagens,
    _rumoNaLinha: rumoNaLinha,
    _filledCarriages: filledCarriages,
  };
})();
