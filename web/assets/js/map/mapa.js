/**
 * mapa.js
 * Main da página de mapa ao vivo dos comboios Fertagus.
 */

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  // ─── ELEMENTOS DOM ───────────────────────────────────────────────────
  const mapEl = document.getElementById("map");
  const loadingEl = document.getElementById("map-loading");
  const refreshBtn = document.getElementById("btn-refresh");

  // ─── iOS DETECTION ───────────────────────────────────────────────────
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIOS) document.body.classList.add("is-ios");

  const isAndroid = /Android/i.test(navigator.userAgent);
  if (isAndroid) document.body.classList.add("is-android");

  // ─── ESTADO ──────────────────────────────────────────────────────────
  let mapInstance = null;
  let mapaPronto = null; // Promise: o estilo do mapa está carregado
  let latestResult = { trainsForMap: [], trainsForList: [] };
  let apiIntervalId = null;
  let posIntervalId = null;
  let lastBackgroundTime = 0;

  // Expor a lista actual ao modal da estação (callback)
  function getCurrentTrainsForList() {
    return latestResult.trainsForList || [];
  }

  // ─── MENU GLOBAL: BOTÃO DE FERRAMENTAS + PARTILHA passa para nav-tools.js

  // ─── LOOP DE POSIÇÃO ─────────────────────────────────────────────────

  function updateAllPositions() {
    if (!mapInstance || !window.MapaGeo || !window.MapaGeo.isInitialized())
      return;
    const zoom = mapInstance.getZoom();
    const now = new Date();

    const visibleIds = [];
    for (const train of latestResult.trainsForMap || []) {
      let pos;
      if (train.isOffline) {
        // MAPA OFFLINE (manutenção): só horários. A estimativa decide onde
        // está e quando termina (todos os nós passados).
        const est = window.MapaGeo.computeTrainPosition(train, now);
        if (!est || est.segment === "done") continue;
        pos = est;
        pos.isReal = false;
      } else {
        // AO VIVO: o comboio está no mapa porque veio nas posições (v2), que
        // também decidem o fim da viagem (fim). Sem posição fresca, sai.
        const live =
          window.MapaLive && typeof window.MapaLive.getPosition === "function"
            ? window.MapaLive.getPosition(train.id)
            : null;
        if (!live) continue;

        // Força a posição para CIMA da linha e orienta SEMPRE pela linha
        // (sentido de viagem) — evita coordenadas fora dos carris e setas
        // "lixadas" nas estações por causa do ruído do GPS. Sem sentido
        // conhecido, a orientação vem da API.
        const snapped =
          typeof window.MapaGeo.snapToLine === "function"
            ? window.MapaGeo.snapToLine(live.lng, live.lat, train.direction)
            : null;

        const lng = snapped ? snapped.lng : live.lng;
        const lat = snapped ? snapped.lat : live.lat;
        let bearing = snapped ? snapped.bearing : 0;
        if ((!train.direction || !snapped) && live.bearing != null)
          bearing = live.bearing;

        // segment "moving" garante render + animação suave: o mapa-render
        // faz lerp de startPos→targetPos ao longo de POSITION_UPDATE_MS.
        pos = {
          lng,
          lat,
          bearing,
          segment: "moving",
          progress: 0.5,
          isReal: !!live.isReal,
        };
      }

      window.MapaRender.upsertTrain(mapInstance, train, pos, zoom);
      visibleIds.push(train.id);
    }
    window.MapaRender.removeMissingTrains(visibleIds);

    // Se o painel de detalhes está aberto, atualiza-o também
    if (window.MapaDetails && window.MapaDetails.isOpen()) {
      const cur = (latestResult.trainsForList || []).find(
        (t) => t.id === window.MapaDetails.getCurrentId(),
      );
      if (cur) window.MapaDetails.refresh(cur);
    }
    // Se o modal da estação está aberto, re-renderiza a lista
    if (window.MapaStation && window.MapaStation.isOpen()) {
      window.MapaStation.refresh();
    }
  }

  // O comboio que está agora na lista do mapa (a barra do viagem.js abre-o).
  window.MapaComboios = {
    porId: (id) =>
      (latestResult.trainsForList || []).find(
        (t) => String(t.id) === String(id),
      ) || null,
  };

  // ─── LOOP DE API ─────────────────────────────────────────────────────
  // De 15 em 15 s: contexto do dia e a viagem (trip/:id) do comboio aberto
  // no painel. Os comboios no mapa vêm das posições (liveTick).

  function idAberto() {
    return window.MapaDetails && window.MapaDetails.isOpen()
      ? window.MapaDetails.getCurrentId()
      : null;
  }

  async function fetchAndApply() {
    if (refreshBtn) {
      refreshBtn.querySelector("i")?.classList.add("animate-spin");
    }
    try {
      const aberto = idAberto();
      const result = await window.MapaApi.fetchLiveTrains({
        watch: aberto ? [aberto] : [],
      });
      latestResult = result || { trainsForMap: [], trainsForList: [] };
      updateAllPositions();
    } catch (e) {
      console.error("[Mapa] Erro no fetch:", e);
    } finally {
      if (refreshBtn) {
        setTimeout(() => {
          refreshBtn.querySelector("i")?.classList.remove("animate-spin");
        }, 500);
      }
    }
  }

  // ─── LOOP DE POSIÇÕES (v2 vehicle-positions) ─────────────────────────
  // Atualiza o cache de posições (mapa-live.js). Em manutenção (modo offline
  // forçado) não há posições: o mapa vive só dos horários.

  async function refreshLivePositions() {
    if (!window.MapaLive) return;
    if (window.MapaApi.isOfflineMode && window.MapaApi.isOfflineMode()) return;
    try {
      await window.MapaLive.refresh();
    } catch (e) {
      console.warn("[Mapa] refresh posições reais falhou:", e.message);
    }
  }

  // Tick único (5 s): primeiro refresca as posições, SÓ DEPOIS refaz a lista
  // de comboios (entram os novos, saem os que terminaram) e retargeta os
  // pontos. Assim cada novo alvo da animação usa sempre dados frescos — evita
  // ciclos "alvo igual → ponto para → salto" e mantém o movimento contínuo.
  async function liveTick() {
    await refreshLivePositions();
    rebuildFromCache();
    updateAllPositions();
  }

  // Refaz a lista a partir das posições e viagens em memória (sem pedidos).
  function rebuildFromCache() {
    if (window.MapaApi.isOfflineMode && window.MapaApi.isOfflineMode()) return;
    try {
      latestResult = window.MapaApi.buildResult();
    } catch (e) {
      console.warn("[Mapa] buildResult falhou:", e.message);
    }
  }

  // ─── VIAGEM DO COMBOIO ABERTO (trip/:id) ─────────────────────────────
  // Ao abrir um comboio pede-se a viagem dele: percurso real se estiver a
  // circular, estado (suprimido, atraso previsto…) se for um programado.
  // Quando chega, o painel atualiza-se pela lista (updateAllPositions).
  async function carregarViagem(id) {
    if (id == null) return;
    if (window.MapaApi.isOfflineMode && window.MapaApi.isOfflineMode()) return;
    const entry = await window.MapaApi.loadTrip(id);
    if (!entry) return;
    rebuildFromCache();
    updateAllPositions();
  }

  function ligarViagemAoPainel() {
    const D = window.MapaDetails;
    if (!D || typeof D.open !== "function" || D._abrirSemViagem) return;
    const abrir = D.open;
    D._abrirSemViagem = abrir;
    D.open = function (train, opts) {
      const r = abrir.call(this, train, opts);
      if (train && train.id != null) carregarViagem(train.id);
      return r;
    };
  }

  // ─── INICIALIZAÇÃO DO MAPA ───────────────────────────────────────────

  async function initMap() {
    // O basemap (vetorial da OpenFreeMap, com plano B em raster) e o tema
    // claro/escuro são geridos pelo mapa-tema.js.
    mapInstance = new maplibregl.Map({
      container: "map",
      style: window.MapaTema.estiloInicial(),
      center: MAPA.CENTER,
      zoom: MAPA.ZOOM,
      minZoom: MAPA.MIN_ZOOM,
      maxZoom: MAPA.MAX_ZOOM,
      maxBounds: MAPA.MAX_BOUNDS,
      attributionControl: false,
      // Rodar e inclinar: com o botão direito (ou Ctrl) e o rato, com dois
      // dedos a rodar e com dois dedos a subir/descer. Plano por omissão:
      // inclinado, o MapLibre pede mais tiles e trabalha mais por frame, por
      // isso só quando o utilizador quer (ou ao seguir um comboio).
      dragRotate: true,
      pitchWithRotate: true,
      touchZoomRotate: true,
      touchPitch: true,
      maxPitch: 60,
      // Os nomes aparecem de uma vez. Com o fade por omissão (300 ms), depois
      // de cada gesto o mapa continuava a redesenhar-se inteiro só para os
      // nomes acabarem de aparecer: ~16 frames/s medidos, sem nada a mexer.
      fadeDuration: 0,
      // Num ecrã 3x (a maioria dos telemóveis) o canvas tinha 9 vezes os
      // píxeis de um ecrã normal. A 2x já não se distingue a nitidez e a GPU
      // pinta menos de metade. Ecrãs até 2x não mudam.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    });

    window.MapaRender.setMap(mapInstance);

    // No canto de baixo o MapLibre põe cada controlo novo POR CIMA dos
    // anteriores: o "i" entra primeiro para ficar por baixo do zoom.
    mapInstance.addControl(new InfoControl(), "bottom-right");

    // A bússola (por baixo do zoom) só aparece com o mapa rodado ou
    // inclinado: tocá-la volta a norte e a plano (ver .lt-rodado no
    // mapa.html).
    mapInstance.addControl(
      new maplibregl.NavigationControl({
        showCompass: true,
        visualizePitch: true,
      }),
      "bottom-right",
    );
    const marcarRodado = () => {
      const rodado =
        Math.abs(mapInstance.getBearing()) > 0.5 ||
        mapInstance.getPitch() > 0.5;
      document.documentElement.classList.toggle("lt-rodado", rodado);
    };
    mapInstance.on("rotate", marcarRodado);
    mapInstance.on("pitch", marcarRodado);

    mapInstance.on("zoom", () => {
      window.MapaRender.onZoomChange(mapInstance.getZoom());
    });

    // Para desenhar a Fertagus basta o ESTILO estar carregado. O "load"
    // espera também por todos os tiles do fundo e pela primeira pintura
    // completa: no beta eram ~1,6 s em que a linha nem sequer era pedida.
    // O fundo acaba de carregar por baixo; as camadas próprias passam para o
    // plano B (raster) pelo transformStyle do mapa-tema.js, se for preciso.
    return new Promise((resolve) => {
      let feito = false;
      const pronto = () => {
        if (feito) return;
        feito = true;
        resolve();
      };
      mapInstance.once("style.load", pronto);
      mapInstance.once("load", pronto);
    });
  }

  // ─── ATRIBUIÇÃO NUM BOTÃO "i" ────────────────────────────────────────
  // As regras de atribuição da OSMF permitem recolher os créditos desde que
  // comecem visíveis e continuem a um toque de distância (o "(i)"). Por isso
  // o balão abre ao carregar e fecha à primeira interação com o mapa ou ao
  // fim de 5 s. O texto vem do #lt-atribuicao do mapa.html.
  // Tocar no "i" abre o painel da legenda e créditos (mapa-info.js).
  class InfoControl {
    onAdd(map) {
      this._map = map;
      const box = document.createElement("div");
      box.className = "maplibregl-ctrl lt-info";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lt-info-btn";
      btn.setAttribute("aria-label", "Legenda e créditos do mapa");
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';

      let pop = document.getElementById("lt-atribuicao");
      if (!pop) {
        pop = document.createElement("div");
        pop.id = "lt-atribuicao";
        pop.className = "lt-info-pop";
        pop.setAttribute("role", "note");
        pop.innerHTML =
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · Dados Fertagus · Infraestruturas de Portugal';
      }
      pop.hidden = false;
      btn.setAttribute("aria-controls", pop.id);
      box.append(pop, btn);

      const abrir = (on) => {
        box.classList.toggle("is-open", on);
        btn.setAttribute("aria-expanded", on ? "true" : "false");
      };
      this._fechar = () => {
        clearTimeout(this._t);
        abrir(false);
      };
      this._tecla = (e) => {
        if (e.key === "Escape" && box.classList.contains("is-open"))
          this._fechar();
      };
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this._fechar();
        if (window.MapaInfo) window.MapaInfo.openLegenda();
        else abrir(true); // sem o painel, fica pelo menos o balão
      });
      map.on("movestart", this._fechar);
      map.on("click", this._fechar);
      document.addEventListener("keydown", this._tecla);

      abrir(true);
      this._t = setTimeout(this._fechar, 5000);
      this._box = box;
      return box;
    }

    onRemove() {
      clearTimeout(this._t);
      this._map.off("movestart", this._fechar);
      this._map.off("click", this._fechar);
      document.removeEventListener("keydown", this._tecla);
      this._box.remove();
    }
  }

  // ─── CARREGAR LINHA E ESTAÇÕES ───────────────────────────────────────

  // Pedidos à parte do desenho: arrancam logo no boot, ao mesmo tempo que o
  // MapLibre prepara o mapa (e o mapa.html já os pré-carrega).
  function pedirDadosEstaticos() {
    return Promise.all([
      fetch(MAPA.LINE_JSON)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(MAPA.STOPS_JSON)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
  }

  function desenharDadosEstaticos([lineRes, stopsRes]) {
    if (lineRes) {
      window.MapaGeo.initLineGeometry(lineRes);
      window.MapaRender.drawLine(mapInstance, lineRes);
    } else {
      console.warn("[Mapa] Linha não carregou; interpolação linear.");
      window.MapaGeo.initLineGeometry({
        type: "FeatureCollection",
        features: [],
      });
    }
    if (stopsRes) {
      window.MapaRender.drawStations(mapInstance, stopsRes);
    }
  }

  // ─── BOOT ────────────────────────────────────────────────────────────
  function tryOpenFromHash() {
    const hash = window.location.hash.replace("#", "").trim();
    if (!hash) return false;

    const parts = hash.split("&");
    const trainId = parts[0];
    const originKey = parts[1];
    const destKey = parts[2];

    // Limpeza imediata do URL para ficar bonito
    if (parts.length > 1) {
      window.history.replaceState(null, null, "#" + trainId);
    }

    const list = latestResult.trainsForList || [];
    const train = list.find((t) => String(t.id) === trainId);
    if (!train) {
      // Fora do horário do dia (ex.: extra): pergunta à API pela viagem.
      abrirPorViagem(trainId, originKey, destKey);
      return false;
    }
    if (originKey && destKey && window.MapaRender) {
      window.MapaRender.setUserRouteFilter(originKey, destKey);
    }

    // Ao abrir, ele vai puxar o startRouteFocus que já vai ler o filtro acima!
    if (window.MapaDetails) {
      window.LTEvento?.("comboio_abrir", { origem: "link" });
      window.MapaDetails.open(train);
    }

    return true;
  }

  async function abrirPorViagem(trainId, originKey, destKey) {
    if (!trainId) return;
    if (window.MapaApi.isOfflineMode && window.MapaApi.isOfflineMode()) return;
    const entry = await window.MapaApi.loadTrip(trainId);
    if (!entry || !entry.raw) return;
    rebuildFromCache();
    updateAllPositions();
    const train = (latestResult.trainsForList || []).find(
      (t) => String(t.id) === String(trainId),
    );
    if (!train || !window.MapaDetails) return;
    // Entretanto o utilizador pode ter aberto outra coisa.
    if (window.MapaDetails.isOpen()) return;
    if (originKey && destKey && window.MapaRender) {
      window.MapaRender.setUserRouteFilter(originKey, destKey);
    }
    window.LTEvento?.("comboio_abrir", { origem: "link" });
    window.MapaDetails.open(train);
  }

  async function boot() {
    if (!mapEl) {
      console.error("[Mapa] #map não encontrado");
      return;
    }
    if (typeof window.maplibregl === "undefined") {
      console.error("[Mapa] MapLibre GL não carregado");
      if (loadingEl)
        loadingEl.innerHTML =
          '<p class="text-xs uppercase text-zinc-500 tracking-widest">Erro: MapLibre não disponível.</p>';
      return;
    }
    if (typeof window.turf === "undefined") {
      console.warn("[Mapa] Turf.js não carregado — posições lineares.");
    }
    const missing = {
      MAPA: !window.MAPA,
      MapaGeo: !window.MapaGeo,
      MapaApi: !window.MapaApi,
      MapaRender: !window.MapaRender,
      MapaDetails: !window.MapaDetails,
      MapaStation: !window.MapaStation,
      MapaShare: !window.MapaShare,
    };
    if (Object.values(missing).some(Boolean)) {
      console.error("[Mapa] Módulos em falta:", missing);
      return;
    }

    // Regista a fonte de comboios usada pelo modal da estação
    window.MapaStation.setTrainsSource(getCurrentTrainsForList);

    // Abrir um comboio (marcador, estação, link) pede a viagem dele.
    ligarViagemAoPainel();

    try {
      // ─── ARRANQUE EM PARALELO ────────────────────────────────────────
      // Antes era tudo em fila: estilo → tiles do fundo ("load") → linha →
      // avisos → posições → horários, cada passo à espera da rede do
      // anterior. Agora tudo o que não precisa do mapa é pedido já, enquanto
      // o MapLibre carrega o estilo, e os comboios não esperam pelos avisos.
      // Se os avisos disserem manutenção, o mapa bloqueia quando chegarem
      // (onEnterOffline): pode ver-se um instante de comboios antes disso,
      // e compensa face às poucas vezes em que há manutenção.
      const dadosEstaticos = pedirDadosEstaticos();
      const horarios = window.MapaApi.loadOfflineData().catch(() => {});
      const posicoes = refreshLivePositions();
      if (window.MapaAlerts) {
        iniciarAvisos().catch((e) =>
          console.warn("[Mapa] avisos:", e && e.message),
        );
      }

      mapaPronto = initMap();
      await mapaPronto;
      desenharDadosEstaticos(await dadosEstaticos);

      if (window.MapaCM) window.MapaCM.init(mapInstance);

      // Click num comboio → details (em estado mini, com route focus)
      window.MapaRender.setClickHandler((train) => {
        window.LTEvento?.("comboio_abrir", { origem: "toque" });
        window.MapaDetails.open(train);
      });

      // Os avisos podem ter chegado entretanto com manutenção: nesse caso o
      // onEnterOffline já bloqueou a API ao vivo e não se desenha nada (o
      // "Mapa Offline" trata disso). Senão, desenham-se os comboios.
      const emManutencao = () =>
        !!(window.MapaAlerts && window.MapaAlerts.isMaintenance());

      await posicoes; // posições antes do 1º paint
      await horarios;
      if (!emManutencao()) {
        await fetchAndApply();

        // ─── VERIFICAR URL HASH (Autofocus de Comboios) ───
        // Funciona para qualquer comboio (live, programado, extra)
        tryOpenFromHash();
      }

      if (loadingEl) {
        loadingEl.classList.add("opacity-0", "pointer-events-none");
        setTimeout(() => loadingEl.classList.add("hidden"), 400);
      }

      // Loops (só arrancam fora de manutenção)
      if (!emManutencao()) startLoops();

      if (window.lucide) window.lucide.createIcons();
    } catch (e) {
      console.error("[Mapa] Erro no boot:", e);
      if (loadingEl) {
        loadingEl.innerHTML =
          '<p class="text-xs uppercase text-zinc-500 tracking-widest">Erro a carregar o mapa.</p>';
      }
    }
  }

  // Avisos e manutenção (mapa-alerts.js). Os callbacks só mexem no mapa
  // através do MapaRender/loops, que já existem antes de o mapa existir.
  function iniciarAvisos() {
    return window.MapaAlerts.init({
      // Manutenção detetada → bloqueia a API e limpa o mapa.
      onEnterOffline: () => {
        window.MapaApi.setOfflineMode(true);
        stopLoops();
        window.MapaRender.removeAllTrains();
        latestResult = { trainsForMap: [], trainsForList: [] };
      },
      // Botão "Mapa Offline" → revela o mapa offline (horários). Os
      // avisos chegam agora antes do mapa: espera por ele.
      onForceOffline: () => {
        window.MapaApi.setOfflineMode(true);
        Promise.resolve(mapaPronto).then(() => {
          fetchAndApply();
          startLoops();
        });
      },
      // Fim da manutenção → retoma o modo ao vivo.
      onExitOffline: () => {
        window.MapaApi.setOfflineMode(false);
        // As posições não se pediram durante a manutenção.
        Promise.resolve(mapaPronto).then(() => {
          refreshLivePositions().finally(fetchAndApply);
          startLoops();
        });
      },
    });
  }

  // ─── GESTÃO DE LOOPS ─────────────────────────────────────────────────

  function startLoops() {
    if (!apiIntervalId) {
      apiIntervalId = setInterval(fetchAndApply, MAPA.API_REFRESH_MS);
    }
    // Um só loop: refresca GPS e retargeta no mesmo tick (ver liveTick).
    if (!posIntervalId) {
      posIntervalId = setInterval(liveTick, MAPA.POSITION_UPDATE_MS);
    }
  }

  function stopLoops() {
    if (apiIntervalId) {
      clearInterval(apiIntervalId);
      apiIntervalId = null;
    }
    if (posIntervalId) {
      clearInterval(posIntervalId);
      posIntervalId = null;
    }
  }

  // ─── UI HANDLERS ─────────────────────────────────────────────────────

  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => fetchAndApply());
  }

  // ─── HASH CHANGE: permite navegar/partilhar links em runtime ────────
  window.addEventListener("hashchange", () => {
    tryOpenFromHash();
  });

  // ─── VISIBILIDADE: PAUSA/RESUME + HARD RELOAD APÓS LONGA AUSÊNCIA ────
  function onVisible() {
    const bgDurationMs = lastBackgroundTime
      ? Date.now() - lastBackgroundTime
      : 0;
    lastBackgroundTime = 0;

    if (bgDurationMs > 60 * 60 * 1000) {
      try {
        window.location.reload();
      } catch (_) {}
      return;
    }

    retomar();
  }

  // Ao voltar à página: primeiro as posições (e o mapa com elas), só depois
  // o resto. Antes os dois pedidos iam em paralelo e a lista refazia-se com
  // as posições antigas: os comboios sumiam até ao tick seguinte (5 s).
  function retomar() {
    startLoops();
    liveTick().finally(fetchAndApply);
  }

  function onHidden() {
    lastBackgroundTime = Date.now();
    stopLoops();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) onHidden();
    else onVisible();
  });

  window.addEventListener("pageshow", (e) => {
    if (e.persisted) retomar();
  });
  window.addEventListener("focus", () => {
    if (!apiIntervalId || !posIntervalId) retomar();
  });
  boot();
});
