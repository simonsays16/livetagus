/**
 * mapa-cm.js  ·  LiveTagus (mapa)
 * Paragens de autocarro Carris Metropolitana (CM) no mapa, a partir do
 * data/json/ligacoes_atualizado.json (ligações intermodais por estação Fertagus).
 *
 * Aparecem as paragens de todas as estações do ficheiro de ligações.
 * Cada paragem (poste) é um marcador; ao clicar abre uma sheet (reaproveita
 * #details-panel/#details-backdrop, igual aos detalhes do mapa) com dois
 * estados — tal como o modal do comboio:
 *   • MINI: nome, operador (CM) + logo, pills das linhas (cores reais) e as
 *     3 próximas partidas + botão "Ver Mais Partidas".
 *   • EXPANDIDO: todas as partidas que faltam no dia (a API dá o dia todo) e,
 *     atrás de um botão, as que já passaram.
 * Qualquer partida abre o percurso da viagem, mesmo a que ainda não começou
 * (a API só dá o trip_id das que já estão a andar: as outras encontram-se no
 * padrão pela hora programada nesta paragem). O trajeto completo fica
 * desenhado no mapa, com as paragens; se a viagem estiver a andar, o
 * autocarro aparece no mapa (posição e rumo do /vehicles, de 20 em 20 s).
 * É possível filtrar por linha, tal como na página "A Minha Paragem".
 * A paragem selecionada fica destacada com outra cor no mapa.
 *
 * Edge cases (sem JSON, sem linhas, API CM em baixo, sem previsões, filtro
 * sem resultados) tratados localmente — mesma lógica de estacao.js/paragens.js.
 */

(function () {
  "use strict";

  // ─── CONFIG ──────────────────────────────────────────────────────────
  const CM_API_BASE = "https://api.carrismetropolitana.pt/v2";
  // Pedidos à Carris Metropolitana e à TML sem cookies: credentials "omit"
  // não envia nenhum e faz o browser ignorar os Set-Cookie das respostas.
  const SEM_COOKIES = { credentials: "omit" };

  // A API da Carris passou a pôr um código entre parênteses rectos antes dos
  // ids ("[YA15B]3521", "[YA15B]3521_1_1"). O id verdadeiro é o que sobra.
  const limparIdCM = (v) =>
    v == null
      ? v
      : String(v)
          .replace(/\[[^\]]*\]/g, "")
          .trim();
  function limparChegadasCM(arr) {
    if (!Array.isArray(arr)) return [];
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      // O original fica em b._raw. O trip_id NÃO é limpo: o ETA da TML
      // (go.tmlmobilidade.pt) precisa dele com o código, e é com ele que o
      // percurso encontra a viagem dentro do padrão.
      b._raw = b._raw || {};
      for (const k of ["line_id", "pattern_id", "route_id"])
        if (b[k] != null) {
          if (b._raw[k] == null) b._raw[k] = b[k];
          b[k] = limparIdCM(b[k]);
        }
    }
    return arr;
  }
  const LIGACOES_JSON = "/data/json/ligacoes_atualizado.json";
  const ARRIVALS_REFRESH_MS = 30_000;
  const MINI_ARRIVALS = 3; // partidas visíveis no estado minimizado
  // Uma partida conta como passada 30 s depois da hora (prevista ou
  // programada); a partir daí sai da lista e vai para "as que já passaram".

  const SRC_ID = "cm-stops";
  const LAYER_ID = "cm-stops-layer";
  const CM_LOGO_LIGHT = "/assets/img/logos/cm-light.svg";
  const CM_LOGO_DARK = "/assets/img/logos/cm-dark.svg";
  const CM_MARKER_COLOR = "#FFDD00";
  const CM_SELECTED_COLOR = "#22C55E"; // paragem selecionada (destaque)

  // ─── ESTADO ──────────────────────────────────────────────────────────
  let map = null;
  let ligacoesCache = null;
  const stopsById = new Map(); // poleId -> { id, name, lines[], location[lat,lng], station }

  let panel = null;
  let backdrop = null;
  let currentStop = null;
  let selectedId = null; // paragem destacada no mapa
  let activeLine = null; // filtro de linha (null = todas)
  let refreshTimer = null;
  let arrivalsAbort = null;

  // Drag (swipe → fechar/expandir)
  let dragActive = false;
  let dragStartY = 0;
  let dragLastY = 0;
  let dragStartTs = 0;

  // ─── HELPERS ───────────────────────────────────────────────────────────
  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normColor(c) {
    if (!c) return "#18181b";
    const s = String(c).trim();
    return s.startsWith("#") ? s : "#" + s.replace(/^#/, "");
  }

  function isMobile() {
    return !window.matchMedia("(min-width: 768px)").matches;
  }

  // Linhas únicas (por line-id), preservando ordem e cor.
  // Texto legível sobre a cor de uma linha. Os feeds mandam muitas vezes
  // branco sobre amarelo ou verde-lima (o Metro e o MTS) e texto da cor da
  // própria linha nas pastilhas de contorno. Escolhe-se pelo contraste.
  function luminancia(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    const lin = (c) => {
      c /= 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return (
      0.2126 * lin(n >> 16) +
      0.7152 * lin((n >> 8) & 255) +
      0.0722 * lin(n & 255)
    );
  }
  function contrasteCores(a, b) {
    const la = luminancia(a),
      lb = luminancia(b);
    if (la == null || lb == null) return 21;
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  // Mantém a cor do feed se já se lê bem (≥ 4,5:1); senão preto ou branco.
  function corTexto(bg, preferida) {
    if (preferida && contrasteCores(bg, preferida) >= 4.5) return preferida;
    const L = luminancia(bg);
    if (L == null) return "#fff";
    return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#09090b" : "#fff";
  }
  // Cores quase brancas ou quase pretas desaparecem num dos temas: levam um
  // contorno, e nas pastilhas de contorno usa-se a linha neutra do painel.
  function corExtrema(bg) {
    const L = luminancia(bg);
    return L != null && (L > 0.8 || L < 0.02);
  }

  function uniqueLines(stop) {
    const out = [];
    const seen = new Set();
    for (const l of stop.lines || []) {
      // Limpo como as chegadas, para o filtro e as cores baterem certo.
      const id = l && limparIdCM(l["line-id"]);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id: String(id),
        name: limparIdCM(l["line-name"] != null ? l["line-name"] : id),
        color: normColor(l["route-color"]),
      });
    }
    return out;
  }

  function lineColorMap(stop) {
    const m = {};
    for (const l of uniqueLines(stop)) m[l.id] = l.color;
    return m;
  }

  // ─── LOAD + GATE ───────────────────────────────────────────────────────
  async function loadLigacoes() {
    if (ligacoesCache !== null) return ligacoesCache;
    try {
      if (window.LTLigacoes) {
        // Pedido partilhado com os outros módulos (mapa-config.js).
        ligacoesCache = await window.LTLigacoes();
      } else {
        const res = await fetch(LIGACOES_JSON, { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        ligacoesCache = await res.json();
      }
    } catch (e) {
      console.warn("[MapaCM] ligacoes JSON indisponível:", e.message);
      ligacoesCache = {};
    }
    return ligacoesCache;
  }

  // Constrói as features GeoJSON de todas as estações e popula stopsById.
  function buildFeatures(data) {
    stopsById.clear();
    const features = [];
    for (const key in data) {
      if (key === "operador") continue;
      const station = data[key];
      if (!station) continue;
      const cm = (station.ligacoes && station.ligacoes.cm) || [];
      for (const stop of cm) {
        if (!stop || !stop.id || !Array.isArray(stop.location)) continue;
        // Uma paragem que sirva duas estações entra uma vez: senão ficavam
        // dois marcadores um em cima do outro.
        if (stopsById.has(String(stop.id))) continue;
        const [lat, lng] = stop.location;
        if (typeof lat !== "number" || typeof lng !== "number") continue;
        const entry = {
          id: String(stop.id),
          name: stop.name || `Paragem: ${stop.id}`,
          lines: stop.lines || [],
          location: [lat, lng],
          gmapslink: stop.gmapslink || "",
          station: station.name,
        };
        stopsById.set(entry.id, entry);
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
          properties: { id: entry.id },
        });
      }
    }
    return { type: "FeatureCollection", features };
  }

  // Fora do mapa (app, estações, horários): só os dados das paragens, para o
  // openEstacao() ter o que mostrar. O que é do mapa não aparece.
  async function prepararSemMapa() {
    if (map || stopsById.size) return;
    const dados = await loadLigacoes();
    if (!Object.keys(dados).length) {
      ligacoesCache = null; // sem rede: tenta outra vez da próxima
      throw new Error("ligações indisponíveis");
    }
    buildFeatures(dados);
  }

  // ─── MAP LAYER ─────────────────────────────────────────────────────────
  async function init(mapInstance) {
    if (!mapInstance) return;
    // O mapa fica conhecido já: um toque nos primeiros segundos não pode
    // encontrar map a null. O resto — descarregar as ligações e criar a camada
    // das paragens — espera que a Fertagus esteja desenhada (mapa-render.js).
    map = mapInstance;
    if (window.LTArranque && !window.LTArranque.aberto()) {
      window.LTArranque.depois(() => init(mapInstance));
      return;
    }
    const data = await loadLigacoes();
    const geojson = buildFeatures(data);
    // Sem nada verificado e só "junto às estações": nem há camada.
    if (geojson.features.length === 0 && !modo.todas && !modo.perto) return;

    if (!map.getSource(SRC_ID)) {
      map.addSource(SRC_ID, { type: "geojson", data: geojson });
    }
    if (!map.getLayer(LAYER_ID)) {
      map.addLayer(stopLayerDef());
      // O logótipo é composto de forma assíncrona (mapa-icones.js): entra já o
      // círculo amarelo e a camada é trocada quando o ícone estiver pronto.
      ensureStopIcon();
      watchSelection();

      map.on("click", LAYER_ID, (e) => {
        const f = e.features && e.features[0];
        if (!f) return;
        const id = String(f.properties.id);
        const stop = stopsById.get(id) || entradaCatalogo(id);
        if (stop) open(stop);
      });
      map.on("mouseenter", LAYER_ID, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", LAYER_ID, () => {
        map.getCanvas().style.cursor = "";
      });
    }
    applySelectionPaint();
    secaoNoOlho();
    if (modo.todas || modo.perto || !modo.estacoes) aplicarModo();
  }

  // ═══════════════════════════════════════════════════════════════════
  //  QUE PARAGENS APARECEM (botão do olho)
  // ═══════════════════════════════════════════════════════════════════
  //
  // - "estacoes": as do ficheiro das ligações, junto às estações Fertagus
  //   (como sempre foi).
  // - "perto": todas as da Carris num raio à volta de quem usa a app. Este
  //   raio é só para o mapa; o do Perto de mim (mapa-perto.js) é para a lista.
  // - "todas": todas as paragens da Carris.
  // "estacoes" e "perto" podem estar ligadas ao mesmo tempo (juntam-se);
  // "todas" já inclui as outras duas e desliga-as. As duas últimas vêm da API da Carris (/stops + /lines), o mesmo download
  // que a página /paragens usa (LTParagens.catalogo()). As paragens das
  // ligações continuam a ser as de referência (têm a estação).
  //
  // A localização segue a regra do mapa-perto.js: só em memória, nunca num
  // pedido, num URL ou no localStorage. Guarda-se só o modo e o raio.
  const KEY_MODO = "lt_cm_modo";
  const RAIOS = [500, 1000, 2000];
  const MODOS = [
    ["estacoes", "Junto às estações"],
    ["perto", "Perto de mim"],
    ["todas", "Todas"],
  ];
  const SRC_RAIO = "cm-raio";
  const L_RAIO = "cm-raio-linha";
  let modo = lerModo();
  let posCM = null; // { lat, lng }, só em memória
  let catalogoCM = null; // { stops: Map, lines: Map } da API
  let modoPedido = 0;
  let modoNota = "";
  let secaoEl = null;
  let pertoTimer = null;

  // { estacoes, perto, todas, raio }
  function lerModo() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_MODO) || "null");
      if (v && typeof v === "object") {
        const raio = RAIOS.includes(v.raio) ? v.raio : 1000;
        // Formato antigo, de um modo só: { modo: "perto", raio }.
        if (typeof v.modo === "string")
          return {
            estacoes: v.modo === "estacoes",
            perto: v.modo === "perto",
            todas: v.modo === "todas",
            raio,
          };
        return {
          estacoes: !!v.estacoes,
          perto: !!v.perto,
          todas: !!v.todas,
          raio,
        };
      }
    } catch (_) {}
    return { estacoes: true, perto: false, todas: false, raio: 1000 };
  }
  // O raio só conta com "perto" ligada e sem "todas".
  const comRaio = () => modo.perto && !modo.todas;
  function gravarModo() {
    try {
      localStorage.setItem(KEY_MODO, JSON.stringify(modo));
    } catch (_) {}
  }

  function distM(aLat, aLng, bLat, bLng) {
    const R = 6371000;
    const rad = Math.PI / 180;
    const dLat = (bLat - aLat) * rad;
    const dLng = (bLng - aLng) * rad;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function carregarCatalogoCM() {
    if (catalogoCM) return Promise.resolve(catalogoCM);
    const P = window.LTParagens;
    if (!P || !P.catalogo) return Promise.reject(new Error("sem LTParagens"));
    return P.catalogo().then((c) => (catalogoCM = c));
  }

  // Uma paragem do catálogo na forma das ligações (o que a sheet espera).
  function entradaCatalogo(id) {
    const P = window.LTParagens;
    const s = catalogoCM && catalogoCM.stops.get(String(id));
    if (!s || !P || !P.detalheDaApi) return null;
    const d = P.detalheDaApi(String(id), s, catalogoCM.lines);
    if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) return null;
    return {
      id: String(id),
      name: d.name || `Paragem: ${id}`,
      location: [d.lat, d.lon],
      gmapslink: `https://www.google.com/maps?q=${d.lat},${d.lon}`,
      station: "",
      lines: d.lines.map((l) => ({
        "line-id": l.id,
        "line-name": l.short,
        "line-long-name": l.long,
        "route-type": 3,
        "route-color": l.color,
      })),
    };
  }

  function posicao() {
    const mp =
      window.MapaPerto && window.MapaPerto.position
        ? window.MapaPerto.position()
        : null;
    if (mp) {
      posCM = { lat: mp.lat, lng: mp.lng };
      return Promise.resolve(posCM);
    }
    if (posCM) return Promise.resolve(posCM);
    if (!navigator.geolocation) return Promise.resolve(null);
    return new Promise((res) =>
      navigator.geolocation.getCurrentPosition(
        (p) => {
          posCM = { lat: p.coords.latitude, lng: p.coords.longitude };
          res(posCM);
        },
        () => res(null),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 },
      ),
    );
  }

  const ponto = (id, lat, lng) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { id },
  });

  function doCatalogo(cat, p) {
    const out = [];
    const vistos = new Set();
    const dentro = (lat, lng) =>
      !p || distM(p.lat, p.lng, lat, lng) <= modo.raio;
    for (const s of stopsById.values()) {
      const [lat, lng] = s.location;
      if (!dentro(lat, lng)) continue;
      out.push(ponto(s.id, lat, lng));
      vistos.add(s.id);
    }
    for (const [id, s] of cat.stops) {
      if (vistos.has(id)) continue;
      const lat = Number(s.lat);
      const lng = Number(s.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (!dentro(lat, lng)) continue;
      out.push(ponto(id, lat, lng));
    }
    return out;
  }

  function dasEstacoes() {
    return Array.from(stopsById.values()).map((s) =>
      ponto(s.id, s.location[0], s.location[1]),
    );
  }

  // O círculo do raio, para se perceber até onde vão as paragens.
  function desenharRaio(p) {
    if (!map) return;
    try {
      if (!p) {
        if (map.getLayer(L_RAIO)) map.removeLayer(L_RAIO);
        if (map.getSource(SRC_RAIO)) map.removeSource(SRC_RAIO);
        return;
      }
      const pts = [];
      const dLat = modo.raio / 111320;
      const dLng = modo.raio / (111320 * Math.cos((p.lat * Math.PI) / 180));
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * 2 * Math.PI;
        pts.push([p.lng + dLng * Math.cos(a), p.lat + dLat * Math.sin(a)]);
      }
      const dados = {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: pts },
      };
      const src = map.getSource(SRC_RAIO);
      if (src) src.setData(dados);
      else map.addSource(SRC_RAIO, { type: "geojson", data: dados });
      if (!map.getLayer(L_RAIO))
        map.addLayer(
          {
            id: L_RAIO,
            type: "line",
            source: SRC_RAIO,
            paint: {
              "line-color": "#eab308",
              "line-width": 1.5,
              "line-opacity": 0.8,
              "line-dasharray": [2, 2],
            },
          },
          map.getLayer(LAYER_ID) ? LAYER_ID : undefined,
        );
    } catch (e) {
      console.warn("[CM] raio:", e && e.message);
    }
  }

  async function aplicarModo() {
    if (!map) return;
    const pedido = ++modoPedido;
    let p = null;
    const porId = new Map(); // id → feature: as duas listas juntam-se
    const juntar = (fs) => fs.forEach((f) => porId.set(f.properties.id, f));
    modoNota = "";
    if (modo.todas || modo.perto) {
      modoNota = modo.todas
        ? "A descarregar as paragens da Carris Metropolitana…"
        : "A obter a localização…";
      syncSecao();
      const cat = await carregarCatalogoCM().catch(() => null);
      if (pedido !== modoPedido) return;
      if (!cat) {
        modoNota =
          "Não deu para descarregar as paragens da Carris Metropolitana.";
      } else if (modo.todas) {
        juntar(doCatalogo(cat, null));
        modoNota = "";
      } else {
        p = await posicao();
        if (pedido !== modoPedido) return;
        if (p) {
          juntar(doCatalogo(cat, p));
          modoNota = "";
        } else
          modoNota = "Sem localização: não dá para mostrar as que estão perto.";
      }
    }
    if (modo.estacoes && !modo.todas) juntar(dasEstacoes());
    // Pediu-se mais e falhou, sem mais nada ligado: ficam as das estações,
    // como sempre foi.
    if (!porId.size && modoNota) juntar(dasEstacoes());
    const dados = { type: "FeatureCollection", features: [...porId.values()] };
    if (!map.getSource(SRC_ID))
      map.addSource(SRC_ID, { type: "geojson", data: dados });
    else map.getSource(SRC_ID).setData(dados);
    desenharRaio(comRaio() ? p : null);
    syncSecao();
    clearInterval(pertoTimer);
    pertoTimer = null;
    if (comRaio() && p) pertoTimer = setInterval(vigiarPosicao, 60000);
  }

  // Com o Perto de mim a saber de uma posição nova, longe da anterior, as
  // paragens do raio acompanham.
  function vigiarPosicao() {
    if (document.hidden || !comRaio() || !posCM) return;
    const mp =
      window.MapaPerto && window.MapaPerto.position
        ? window.MapaPerto.position()
        : null;
    if (mp && distM(mp.lat, mp.lng, posCM.lat, posCM.lng) > modo.raio / 4) {
      posCM = null;
      aplicarModo();
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !comRaio() || !map) return;
    posCM = null; // ao voltar à app, a posição pode ser outra
    aplicarModo();
  });

  // "estacoes" e "perto" ligam e desligam cada uma; "todas" desliga as
  // outras. Desligar "todas" sem mais nada volta às das estações.
  function mudarModo(k, raio) {
    if (k === "todas") {
      modo.todas = !modo.todas;
      if (modo.todas) modo.estacoes = modo.perto = false;
      else if (!modo.perto) modo.estacoes = true;
    } else if (k === "estacoes" || k === "perto") {
      const antes = modo[k];
      modo[k] = !antes;
      if (modo[k]) modo.todas = false;
      if (k === "perto" && !antes) posCM = null;
    }
    if (raio) modo.raio = raio;
    gravarModo();
    if (k)
      window.LTEvento?.("mapa_camada_mudar", {
        camada: `cm_${k}`,
        ligada: modo[k],
      });
    aplicarModo();
  }

  // O interruptor quadrado do menu do olho (mapa-metro-lisboa.js).
  const SWITCH = '<span class="lt-eye-sw" aria-hidden="true"></span>';
  const fmtRaio = (m) => (m < 1000 ? `${m} m` : `${m / 1000} km`);

  function secaoHtml() {
    const ligadas = modo.todas
      ? ["todas"]
      : ["estacoes", "perto"].filter((k) => modo[k]);
    const notas = {
      estacoes: "As paragens junto às estações da Fertagus.",
      perto:
        "Num raio à tua volta. A localização fica no dispositivo. Este raio é só para o mapa: o do Perto de mim é para a lista.",
      todas:
        "Todas as paragens da Carris Metropolitana. Descarrega a lista completa.",
    };
    return `
      <p class="lt-eye-grupo">Paragens da Carris Metropolitana</p>
      ${MODOS.map(
        ([k, t]) => `
        <button type="button" class="lt-eye-row${modo[k] ? " lt-on" : ""}" data-cm-modo="${k}" role="switch" aria-checked="${!!modo[k]}">
          <span class="lt-eye-label">${t}</span>${SWITCH}
        </button>`,
      ).join("")}
      ${
        comRaio()
          ? `<div class="lt-cm-raios" role="group" aria-label="Raio no mapa">${RAIOS.map(
              (r) =>
                `<button type="button" class="lt-cm-raio${modo.raio === r ? " lt-on" : ""}" data-cm-raio="${r}" aria-pressed="${modo.raio === r}">${fmtRaio(r)}</button>`,
            ).join("")}</div>`
          : ""
      }
      <p class="lt-eye-foot">${escapeHtml(
        modoNota ||
          (ligadas.length
            ? ligadas.map((k) => notas[k]).join(" ") +
              " Aparecem a partir do zoom 13."
            : "Nenhuma paragem da Carris Metropolitana no mapa."),
      )}</p>`;
  }

  function syncSecao() {
    if (secaoEl) secaoEl.innerHTML = secaoHtml();
  }

  // Mudado nas Definições ou no tour (LTDef.set): volta a ler e aplica.
  if (window.LTDef && window.LTDef.on)
    window.LTDef.on("lt_cm_modo", () => {
      const antes = modo;
      modo = lerModo();
      if (modo.perto && !antes.perto) posCM = null;
      syncSecao();
      aplicarModo();
    });

  function secaoNoOlho() {
    if (secaoEl || !window.MapaView || !window.MapaView.secao) return;
    if (!document.getElementById("lt-cm-modo-styles")) {
      const s = document.createElement("style");
      s.id = "lt-cm-modo-styles";
      s.textContent = `
        /* Os botões do painel (Lisboa, Coina, Setúbal). */
        .lt-cm-raios{display:flex;gap:8px;padding:14px 0 2px}
        .lt-cm-raio{flex:1;min-width:0;min-height:44px;border:1px solid #333;border-radius:2px;background:none;
          font:inherit;font-size:13px;font-weight:500;color:var(--lt-ink-2);cursor:pointer;transition:background .15s,color .15s}
        html.dark .lt-cm-raio{border-color:#ccc}
        .lt-cm-raio:hover{background:var(--lt-hover)}
        .lt-cm-raio.lt-on{background:var(--lt-ink);border-color:var(--lt-ink);color:var(--lt-botao)}`;
      document.head.appendChild(s);
    }
    secaoEl = document.createElement("div");
    secaoEl.className = "lt-cm-modo";
    secaoEl.addEventListener("click", (e) => {
      e.stopPropagation();
      const m = e.target.closest("[data-cm-modo]");
      if (m) return mudarModo(m.getAttribute("data-cm-modo"));
      const r = e.target.closest("[data-cm-raio]");
      if (r) mudarModo(null, parseInt(r.getAttribute("data-cm-raio"), 10));
    });
    syncSecao();
    window.MapaView.secao(secaoEl);
  }

  // ─── MARCADOR DAS PARAGENS ───────────────────────────────────────────
  // Logótipo da Carris sobre fundo branco. Diâmetros 8/14/20 px: menores que
  // os do Metro e da CP, e bem menores que os da Fertagus — são postes de
  // autocarro, não devem competir com as estações.
  //
  // A variante escolhida é a cm-light.svg: é a que tem tinta escura, feita
  // para fundos claros, e o fundo do ícone é branco em qualquer tema.
  //
  // Só a partir do zoom 13, como os restantes intermodais: abaixo disso o mapa
  // fica limpo e as paragens não são sequer clicáveis, porque o MapLibre não
  // consulta uma camada que não desenha. (Opacidade a zero não servia: as
  // features continuavam a responder ao rato.) As paragens guardadas, essas,
  // aparecem a qualquer zoom — são as do utilizador.
  const STOPS_MINZOOM = 15;
  const STOP_ICON = "cm-logo-icon";
  const STOP_LOGO = "/assets/img/logos/cm-light.svg";
  const STOP_FADE = ["interpolate", ["linear"], ["zoom"], 13, 0.55, 15, 1];
  const STOP_ICON_SEL = STOP_ICON + "-sel";
  let stopIconReady = false;

  // Pinta a paragem seleccionada: o fundo do logótipo fica verde. Substitui o
  // antigo applySelectionPaint, que só funcionava com a camada de círculos.
  function applySelection(sel) {
    const layer = map && map.getLayer(LAYER_ID);
    if (!layer) return;
    const mine = sel && sel.op === "cm" ? sel : null;
    const expr = window.MapaSelecao
      ? window.MapaSelecao.matchExpr(mine, ["id"])
      : false;
    try {
      if (layer.type === "symbol") {
        map.setLayoutProperty(LAYER_ID, "icon-image", [
          "case",
          expr,
          STOP_ICON_SEL,
          STOP_ICON,
        ]);
      } else {
        map.setPaintProperty(LAYER_ID, "circle-color", [
          "case",
          expr,
          CM_SELECTED_COLOR,
          CM_MARKER_COLOR,
        ]);
      }
    } catch (e) {
      console.warn("[CM] selecção falhou:", e && e.message);
    }
  }

  function stopLayerDef() {
    if (stopIconReady && window.MapaIcones) {
      return {
        id: LAYER_ID,
        type: "symbol",
        source: SRC_ID,
        minzoom: STOPS_MINZOOM,
        layout: {
          "icon-image": STOP_ICON,
          "icon-size": window.MapaIcones.sizeExpr([
            [12, 8],
            [15, 14],
            [17, 20],
          ]),
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
        paint: { "icon-opacity": STOP_FADE },
      };
    }
    return {
      id: LAYER_ID,
      type: "circle",
      source: SRC_ID,
      minzoom: STOPS_MINZOOM,
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          12,
          4,
          15,
          7,
          17,
          10,
        ],
        "circle-color": CM_MARKER_COLOR,
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          13,
          1.5,
          17,
          2.5,
        ],
        "circle-stroke-color": "#000000",
        "circle-opacity": STOP_FADE,
        "circle-stroke-opacity": STOP_FADE,
      },
    };
  }

  function ensureStopIcon() {
    if (stopIconReady || !window.MapaIcones || !map) return;
    Promise.all([
      window.MapaIcones.ensure(map, { id: STOP_ICON, url: STOP_LOGO }),
      window.MapaIcones.ensure(map, {
        id: STOP_ICON_SEL,
        url: STOP_LOGO,
        bgColor: CM_SELECTED_COLOR,
      }),
    ]).then((r) => {
      if (!r[0] || !r[1]) return; // sem logótipo fica o círculo amarelo
      stopIconReady = true;
      if (map.getLayer(LAYER_ID)) {
        window.MapaIcones.replaceLayer(map, stopLayerDef());
        // A camada é nova: a expressão da selecção tem de ser reposta.
        applySelection(window.MapaSelecao && window.MapaSelecao.current());
      }
    });
  }

  function watchSelection() {
    if (!window.MapaSelecao || !map || map._ltSelCm) return;
    map._ltSelCm = true;
    window.MapaSelecao.register(applySelection);
  }

  // Destaca a paragem selecionada (cor + anel maior) via paint properties.
  function applySelectionPaint() {
    if (!map || !map.getLayer(LAYER_ID)) return;
    // Com o logótipo a camada é symbol e estas propriedades não existem. O
    // destaque da selecionada passa a ser o anel verde do mapa-selecao.js,
    // que já cobre todos os operadores.
    if (map.getLayer(LAYER_ID).type !== "circle") return;
    const sel = selectedId || "__none__";
    map.setPaintProperty(LAYER_ID, "circle-color", [
      "case",
      ["==", ["get", "id"], sel],
      CM_SELECTED_COLOR,
      CM_MARKER_COLOR,
    ]);
    map.setPaintProperty(LAYER_ID, "circle-radius", [
      "interpolate",
      ["linear"],
      ["zoom"],
      13,
      ["case", ["==", ["get", "id"], sel], 6, 4],
      15,
      ["case", ["==", ["get", "id"], sel], 10, 7],
      17,
      ["case", ["==", ["get", "id"], sel], 13, 10],
    ]);
    map.setPaintProperty(LAYER_ID, "circle-stroke-color", [
      "case",
      ["==", ["get", "id"], sel],
      "#0f172a",
      "#000000",
    ]);
  }

  // ─── DOM DO PAINEL ───────────────────────────────────────────────────
  function ensureElements() {
    if (panel && backdrop) return;
    panel = document.getElementById("details-panel");
    backdrop = document.getElementById("details-backdrop");
    if (!panel || !backdrop) console.error("[MapaCM] Elementos DOM ausentes");
  }

  function operatorHeaderHtml() {
    return `
      <div class="flex items-center gap-2.5">
        <div class="leading-tight">
          <p class="text-[9px] font-mono tracking-wider text-zinc-400">ID: #${escapeHtml(currentStop.id)}</p>
        </div>
      </div>`;
  }

  // Pills das linhas (cores reais). Clicáveis → filtram as partidas.
  function linePillsHtml() {
    const lines = uniqueLines(currentStop);
    if (lines.length === 0) {
      return `<p class="text-[10px] uppercase tracking-[0.2em] text-zinc-400 font-bold mt-4">Sem carreiras registadas</p>`;
    }
    const pills = lines
      .map((l) => {
        const isActive = activeLine === l.id;
        const dimmed = activeLine && !isActive;
        const borda = corExtrema(l.color) ? "var(--lt-line-strong)" : l.color;
        const style = isActive
          ? `background:${l.color};color:${corTexto(l.color, "#fff")};border-color:${borda}`
          : `background:transparent;color:var(--lt-ink);border-color:${borda}`;
        return `<button type="button" data-cm-line="${escapeHtml(l.id)}"
          class="px-2 py-1 text-[10px] font-extrabold tracking-widest border rounded-[3px] transition-all duration-150${dimmed ? " opacity-35" : ""}"
          style="${style}"
          title="${isActive ? "Mostrar todas" : "Filtrar por " + escapeHtml(l.name)}"
        >${escapeHtml(l.name)}</button>`;
      })
      .join("");

    const reset = activeLine
      ? `<button type="button" data-cm-line-reset="1"
          class="px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors">Todas</button>`
      : "";

    return `
      <div class="mt-4">
        <p class="text-[9px] uppercase tracking-[0.25em] text-zinc-400 font-bold mb-2.5">Carreiras${activeLine ? " · a filtrar " + escapeHtml(activeLine) : ""}</p>
        <div class="flex flex-wrap items-center gap-1.5">${pills}${reset}</div>
      </div>`;
  }

  // A paragem como o mapa-favoritos.js a conhece (a estrela).
  function refParagem(stop) {
    const loc = Array.isArray(stop.location) ? stop.location : [];
    return {
      op: "cm",
      id: stop.id,
      name: stop.name,
      lat: loc[0],
      lng: loc[1],
      lines: stop.lines || [],
    };
  }

  function shellHtml() {
    const gmaps = currentStop.gmapslink
      ? `<a href="${escapeHtml(currentStop.gmapslink)}" target="_blank" rel="noopener"
          class="inline-flex items-center gap-1.5 mt-4 text-[9px] font-bold uppercase tracking-[0.2em] text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors">
          <i data-lucide="map-pin" class="w-3 h-3"></i> Abrir no Google Maps
        </a>`
      : "";

    return `
      <div class="lt-shell flex flex-col h-full">
        <div class="dp-handle md:hidden shrink-0" data-drag-area="1" aria-hidden="true">
          <div class="dp-handle-pill"></div>
        </div>

        <div class="dp-header relative shrink-0 px-6 pt-3 md:pt-safe-ios md:pt-5 pb-5 border-b border-zinc-100 dark:border-zinc-900" data-drag-area="1">
          <button data-cm-action="close"
            class="absolute right-4 top-3 md:top-5 w-10 h-10 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
            aria-label="Fechar">
            <i data-lucide="x" class="w-5 h-5"></i>
          </button>
          ${window.MapaFavoritos ? window.MapaFavoritos.botaoHtml(refParagem(currentStop)) : ""}

          <div class="cm-op flex items-center gap-2 mb-3">
            <img src="${CM_LOGO_LIGHT}" alt="Carris Metropolitana" class="w-5 h-5 object-contain cm-logo-light" onerror="this.style.display='none'"/>
            <img src="${CM_LOGO_DARK}" alt="Carris Metropolitana" class="w-5 h-5 object-contain cm-logo-dark" onerror="this.style.display='none'"/>
            <span class="text-[9px] font-bold tracking-[0.3em] uppercase text-yellow-500">Carris Metropolitana</span>
            <span class="h-px flex-1 max-w-16 bg-zinc-200 dark:bg-zinc-800"></span>
          </div>
          <h2 class="text-2xl md:text-2xl font-light tracking-tighter text-zinc-900 dark:text-white leading-[1.1] pr-12">
            ${escapeHtml(currentStop.name)}
          </h2>
          ${operatorHeaderHtml()}
          ${linePillsHtml()}
          ${gmaps}
        </div>

        <!-- PARTIDAS (3 no mini, as do dia todo no expandido) -->
        <!-- A lista faz scroll dentro do painel: com 15 partidas, ou um
             percurso de 50 paragens, passava do fundo e ficava cortada.
             data-details-scroll: arrastar aqui dentro faz scroll, não arrasta
             o painel. -->
        <div class="px-5 pt-4" data-details-scroll="1" data-cm-scroll="1"
          style="flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-bottom:calc(16px + env(safe-area-inset-bottom, 0px))">
          <p class="text-[9px] uppercase tracking-[0.25em] text-zinc-400 font-bold mb-3 px-1" data-cm-lista-titulo="1">Próximas Partidas</p>
          <div data-cm-arrivals="1">${skeletonHtml()}</div>
        </div>
      </div>`;
  }

  function skeletonHtml() {
    let rows = "";
    for (let i = 0; i < 3; i++) {
      rows += `
        <div class="flex items-center justify-between px-1 py-3 border-b border-zinc-100 dark:border-zinc-900 animate-pulse">
          <div class="flex items-center gap-3 flex-1 min-w-0">
            <span class="block bg-zinc-200 dark:bg-zinc-800 rounded" style="width:42px;height:22px"></span>
            <span class="block bg-zinc-200 dark:bg-zinc-800 rounded h-2.5" style="width:55%"></span>
          </div>
          <span class="block bg-zinc-200 dark:bg-zinc-800 rounded h-2.5" style="width:40px"></span>
        </div>`;
    }
    return rows;
  }

  function stateMsg(text, icon) {
    const ic = icon
      ? `<i data-lucide="${icon}" class="w-4 h-4 shrink-0"></i>`
      : "";
    return `
      <div class="px-1 py-8 flex items-center justify-center gap-2.5 text-zinc-400">
        ${ic}<span class="text-[10px] uppercase tracking-[0.2em] font-bold">${escapeHtml(text)}</span>
      </div>`;
  }

  // `paragem` só vem no modo estação: acrescenta o botão da paragem antes da
  // carreira e o nome dela por baixo do destino. Sem ele, a linha é igual.
  // Atributos que tornam a linha clicável para ver o percurso. Basta o padrão:
  // a API só dá o trip_id das viagens já a andar, e as outras encontram-se no
  // padrão pela hora programada (ver encontrarViagem).
  function temPercurso(b) {
    return !!(b && b.pattern_id);
  }

  function percursoAttrs(b, colour, paragem) {
    if (!temPercurso(b)) return "";
    const stopId = paragem ? paragem.id : currentStop ? currentStop.id : "";
    const at = (k, v) =>
      ` data-${k}="${escapeHtml(v == null ? "" : String(v))}"`;
    return (
      ' role="button" tabindex="0" data-cm-percurso="1"' +
      at("pattern", b.pattern_id) +
      at("trip", b.trip_id) +
      at("seq", b.stop_sequence) +
      at("stop", stopId) +
      at("sched", b.scheduled_arrival_unix) +
      at("est", b.estimated_arrival_unix) +
      at("hms", b.scheduled_arrival) +
      at("veic", b.vehicle_id) +
      at("line", b.line_id) +
      at("headsign", b.headsign) +
      at("cor", colour) +
      ` aria-label="Ver o percurso da carreira ${escapeHtml(String(b.line_id))} para ${escapeHtml(b.headsign || "")}"`
    );
  }

  function arrivalRowHtml(b, now, colorMap, withBorder, paragem) {
    const diff = Math.floor((b.ts - now) / 60);
    let timeStr;
    let timeCls = "text-zinc-900 dark:text-white font-bold";
    let pulse = "";
    if (b.passada) {
      timeStr = horaDe(b.ts);
      timeCls = "text-zinc-400 font-medium";
    } else if (diff <= 0) {
      timeStr = "A chegar";
      timeCls = "text-emerald-600 dark:text-emerald-400 font-extrabold";
      pulse = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 animate-pulse"></span>`;
    } else if (diff < 60) {
      timeStr = `${diff} min`;
    } else {
      const d = new Date(b.ts * 1000);
      timeStr = d.toLocaleTimeString("pt-PT", {
        hour: "2-digit",
        minute: "2-digit",
      });
      timeCls = "text-zinc-500 font-medium";
    }
    const liveDot =
      b.live && diff > 0 && !b.passada
        ? `<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 animate-pulse"></span>`
        : "";
    const colour = normColor(
      b.route_color || colorMap[String(b.line_id)] || "#18181b",
    );
    const border = withBorder
      ? "border-b border-zinc-100 dark:border-zinc-900"
      : "";
    return `
      <div class="flex items-center justify-between px-1 py-3.5 ${border}${temPercurso(b) ? " cm-linha-percurso" : ""}${b.passada ? " opacity-60" : ""}"${percursoAttrs(b, colour, paragem)}>
        <div class="flex items-center gap-3 flex-1 min-w-0 pr-3">
          ${paragem ? paragemBtnHtml(paragem) + "\n          " : ""}<span class="text-[10px] font-bold tracking-widest text-center px-1.5 py-1 rounded-[3px] shrink-0"
            style="background:${colour};color:${corTexto(colour, "#fff")};min-width:42px">${escapeHtml(b.line_id)}</span>
          ${
            paragem
              ? `<span class="min-w-0 flex flex-col">
                  <span class="truncate text-zinc-600 dark:text-zinc-400 text-[12px]">${escapeHtml(b.headsign || "—")}</span>
                  <span class="truncate text-zinc-400 text-[10px]">${escapeHtml(paragem.nome)}</span>
                </span>`
              : `<span class="truncate text-zinc-600 dark:text-zinc-400 text-[12px]">${escapeHtml(b.headsign || "—")}</span>`
          }
        </div>
        <div class="flex items-center shrink-0">
          ${pulse}${liveDot}
          <span class="text-[10px] uppercase tracking-[0.15em] ${timeCls}">${escapeHtml(timeStr)}${b.passada ? ' <span class="text-zinc-400 normal-case font-light">(passou)</span>' : b.live ? "" : ' <span class="text-zinc-400 normal-case font-light">(prog.)</span>'}</span>
        </div>
      </div>`;
  }

  function toggleWrapHtml(expanded) {
    if (!map) return ""; // sem mapa por trás não há versão reduzida
    return `
      <div class="dp-toggle-wrap shrink-0">
        <button type="button" data-cm-toggle="1"
          class="dp-toggle w-full py-3 flex items-center justify-center gap-2 text-[9px] font-bold uppercase tracking-[0.3em] text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors border-t border-zinc-100 dark:border-zinc-900"
          aria-label="Ver mais partidas">
          <span data-cm-toggle-text>${expanded ? "Ver Menos Partidas" : "Ver Mais Partidas"}</span>
          <svg class="dp-toggle-chevron" xmlns="http://www.w3.org/2000/svg" width="14" height="14"
               viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
               style="transform:rotate(${expanded ? 180 : 0}deg)">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
      </div>`;
  }

  function footerNoteHtml() {
    return `
      <div class="px-1 py-6 text-center">
        <p class="text-[9px] leading-relaxed text-zinc-400 dark:text-zinc-600 tracking-wide max-w-xs mx-auto">
          Previsões em tempo real fornecidas pela Carris Metropolitana. Podem variar.
        </p>
      </div>`;
  }

  // ─── PARTIDAS (CM API) ───────────────────────────────────────────────
  // A API dá as partidas do dia todo. As que faltam: as 3 primeiras no mini,
  // as restantes no expandido. As que já passaram ficam no expandido, por
  // cima, atrás de um botão (fechado por omissão; o estado dura até fechar a
  // paragem). Tudo se redesenha a partir do que está em memória.
  let chegadasUltimas = null; // a última resposta da paragem aberta
  let verPassadas = false;

  function separarPartidas(lista, now) {
    const passadas = [];
    const faltam = [];
    for (const b of lista) {
      b.passada = b.ts < now - 30;
      (b.passada ? passadas : faltam).push(b);
    }
    passadas.sort((x, y) => x.ts - y.ts);
    faltam.sort((x, y) => x.ts - y.ts);
    return { passadas, faltam };
  }

  function passadasHtml(passadas, now, cores) {
    if (!passadas.length) return "";
    let h = `<div class="dp-expanded-content">
      <button type="button" data-cm-passadas="1" aria-expanded="${verPassadas}"
        class="w-full py-3 flex items-center justify-center gap-2 text-[9px] font-bold uppercase tracking-[0.3em] text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors border-b border-zinc-100 dark:border-zinc-900">
        ${verPassadas ? "Esconder" : "Ver"} as que já passaram hoje (${passadas.length})
      </button>`;
    if (verPassadas)
      h += passadas
        .map((b) => arrivalRowHtml(b, now, cores, true, b._p))
        .join("");
    return h + "</div>";
  }

  function ligarPassadas(target) {
    const bt = target.querySelector("[data-cm-passadas]");
    if (!bt) return;
    bt.addEventListener("click", (e) => {
      e.stopPropagation();
      verPassadas = !verPassadas;
      if (hub) hubDesenharLista();
      else desenharChegadas();
    });
  }

  // A lista toda (as que faltam e as que passaram) em HTML. `cores` dá a cor
  // de cada carreira; `nota` vai para o fim, só no expandido.
  function listaHtml(passadas, faltam, now, cores, expanded, nota) {
    const visiveis = faltam.slice(0, MINI_ARRIVALS);
    const resto = faltam.slice(MINI_ARRIVALS);
    let html = passadasHtml(passadas, now, cores);
    html += visiveis
      .map((b, i) =>
        arrivalRowHtml(
          b,
          now,
          cores,
          i < visiveis.length - 1 || resto.length > 0,
          b._p,
        ),
      )
      .join("");
    if (resto.length) {
      // O botão vem DEPOIS das partidas extra: minimizado (conteúdo extra
      // escondido) fica logo a seguir às 3; aberto, fica no fim da lista.
      html += `<div class="dp-expanded-content">`;
      html += resto
        .map((b, i) =>
          arrivalRowHtml(b, now, cores, i < resto.length - 1, b._p),
        )
        .join("");
      html += `</div>`;
      html += toggleWrapHtml(expanded);
    }
    html += `<div class="dp-expanded-content">${nota || ""}${footerNoteHtml()}</div>`;
    return html;
  }

  async function renderArrivals() {
    if (!panel) return;
    // Com o percurso aberto a lista não se actualiza — nem pede nada à rede.
    if (percurso) return;
    const target = panel.querySelector("[data-cm-arrivals]");
    if (!target) return;

    if (arrivalsAbort) {
      try {
        arrivalsAbort.abort();
      } catch (_) {}
    }
    arrivalsAbort = new AbortController();
    const signal = arrivalsAbort.signal;
    const stopId = currentStop && currentStop.id;

    try {
      const res = await fetch(
        `${CM_API_BASE}/arrivals/by_stop/${encodeURIComponent(stopId)}`,
        { ...SEM_COOKIES, cache: "no-store", signal },
      );
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = limparChegadasCM(await res.json());
      if (signal.aborted || !currentStop || currentStop.id !== stopId) return;
      chegadasUltimas = Array.isArray(data) ? data : [];
      desenharChegadas();
    } catch (e) {
      if (signal.aborted || percurso) return;
      target.innerHTML =
        stateMsg("Sem ligação ao servidor", "wifi-off") +
        `<div class="dp-expanded-content">${footerNoteHtml()}</div>`;
      ajustarMini();
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function desenharChegadas() {
    if (!panel || percurso || !chegadasUltimas) return;
    const target = panel.querySelector("[data-cm-arrivals]");
    if (!target) return;
    const colorMap = lineColorMap(currentStop);
    const expanded = panel.dataset.state === "expanded";
    const now = Math.floor(Date.now() / 1000);
    let buses = chegadasUltimas
      .map((b) => ({
        ...b,
        ts: b.estimated_arrival_unix || b.scheduled_arrival_unix,
        live: !!b.estimated_arrival_unix,
      }))
      .filter((b) => b.ts);
    if (activeLine)
      buses = buses.filter((b) => String(b.line_id) === activeLine);
    const { passadas, faltam } = separarPartidas(buses, now);

    if (faltam.length === 0) {
      target.innerHTML =
        stateMsg(
          activeLine
            ? "Sem mais partidas desta carreira hoje"
            : passadas.length
              ? "Sem mais partidas hoje"
              : "Sem previsões",
          null,
        ) +
        passadasHtml(passadas, now, colorMap) +
        `<div class="dp-expanded-content">${footerNoteHtml()}</div>`;
    } else {
      target.innerHTML = listaHtml(
        passadas,
        faltam,
        now,
        colorMap,
        expanded,
        "",
      );
    }
    attachToggleListener();
    ligarPassadas(target);
    ligarPercursos(target);
    ajustarMini();
    if (window.lucide) window.lucide.createIcons();
  }

  // ─── ESTADO MINI / EXPANDIDO ─────────────────────────────────────────
  function setState(s) {
    if (!panel) return;
    panel.dataset.state = s;
    updateBackdropForState();
    syncToggle();
    ajustarMini();
  }

  // ─── ALTURA DO MINIMIZADO ────────────────────────────────────────────
  const MINI_MIN_PX = 250;
  // Com o percurso, minimizado é só o cabeçalho dele: o resto é mapa.
  const MINI_MIN_PERCURSO_PX = 150;
  const MINI_MAX_DVH = 70; // o mapa tem de continuar à vista

  (function estiloMini() {
    if (document.getElementById("lt-cm-mini-css")) return;
    const el = document.createElement("style");
    el.id = "lt-cm-mini-css";
    el.textContent =
      '@media (max-width: 767.98px){#details-panel[data-state="mini"][data-cm-mini="1"]{' +
      `height:min(calc(var(--cm-mini-h) + env(safe-area-inset-bottom, 0px)), ${MINI_MAX_DVH}dvh)}}`;
    document.head.appendChild(el);
  })();

  function limparMini() {
    if (!panel) return;
    panel.removeAttribute("data-cm-mini");
    panel.style.removeProperty("--cm-mini-h");
  }

  function medirMini() {
    if (!panel || (!currentStop && !hub)) return;
    if (!isMobile()) {
      limparMini();
      return;
    }
    // Só se mede minimizado: aberto, o botão está no fim da lista e a medida
    // saía com a lista inteira.
    if (panel.dataset.state !== "mini") return;
    const minimo = percurso ? MINI_MIN_PERCURSO_PX : MINI_MIN_PX;
    // Com o percurso aberto, minimizado mostra só o cabeçalho dele (a carreira,
    // o resumo e o autocarro): o resto do ecrã fica para o trajeto no mapa.
    const alvo =
      (percurso && panel.querySelector(".cmr-cab")) ||
      panel.querySelector("[data-cm-toggle]") ||
      Array.from(panel.querySelectorAll("[data-cm-arrivals] > *"))
        .filter((el) => !el.classList.contains("dp-expanded-content"))
        .pop();
    if (!alvo) return;
    // Diferença de posições: não depende da animação de entrada, que move os
    // dois juntos.
    const h = Math.ceil(
      alvo.getBoundingClientRect().bottom -
        panel.getBoundingClientRect().top +
        12,
    );
    if (!isFinite(h) || h <= 0) return;
    const px = Math.max(minimo, h) + "px";
    if (panel.style.getPropertyValue("--cm-mini-h") !== px)
      panel.style.setProperty("--cm-mini-h", px);
    if (panel.dataset.cmMini !== "1") panel.dataset.cmMini = "1";
  }

  // Depois de o browser dispor o conteúdo novo.
  function ajustarMini() {
    if (typeof requestAnimationFrame === "function")
      requestAnimationFrame(medirMini);
    else medirMini();
  }

  function syncToggle() {
    if (!panel) return;
    const expanded = panel.dataset.state === "expanded";
    const txt = panel.querySelector("[data-cm-toggle-text]");
    const chev = panel.querySelector("[data-cm-toggle] .dp-toggle-chevron");
    if (txt)
      txt.textContent = expanded ? "Ver Menos Partidas" : "Ver Mais Partidas";
    if (chev) chev.style.transform = `rotate(${expanded ? 180 : 0}deg)`;
  }

  function updateBackdropForState() {
    if (!backdrop || !panel) return;
    // Com o percurso aberto o mapa fica sempre livre (é para o explorar):
    // nunca há fundo a tapá-lo, nem aberto.
    if (panel.dataset.state === "expanded" && !percurso) {
      backdrop.classList.remove("opacity-0", "pointer-events-none");
      backdrop.classList.add("opacity-100");
      backdrop.dataset.intensity = "strong";
    } else {
      // mini → backdrop subtil para o mapa continuar legível
      backdrop.classList.add("opacity-0", "pointer-events-none");
      backdrop.classList.remove("opacity-100");
      backdrop.dataset.intensity = "soft";
    }
  }

  function attachToggleListener() {
    const btn = panel.querySelector("[data-cm-toggle]");
    if (!btn) return;
    btn.addEventListener("click", () => {
      setState(panel.dataset.state === "expanded" ? "mini" : "expanded");
    });
  }

  // ─── EVENTOS DO SHELL (close + filtro de linha) ──────────────────────
  function attachShellListeners() {
    panel.querySelectorAll("[data-cm-action='close']").forEach((b) => {
      b.addEventListener("click", () => close());
    });
    panel.querySelectorAll("[data-cm-line]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.cmLine;
        activeLine = activeLine === id ? null : id;
        rerenderHeaderAndArrivals();
      });
    });
    const reset = panel.querySelector("[data-cm-line-reset]");
    if (reset) {
      reset.addEventListener("click", () => {
        activeLine = null;
        rerenderHeaderAndArrivals();
      });
    }
  }

  // Re-render do shell ao mudar o filtro (mantém estado mini/expandido).
  function rerenderHeaderAndArrivals() {
    if (!panel || !currentStop) return;
    const prevState = panel.dataset.state;
    panel.innerHTML = shellHtml();
    panel.dataset.state = prevState;
    attachShellListeners();
    if (window.lucide) window.lucide.createIcons();
    if (percurso) desenharPercurso();
    else renderArrivals();
  }

  // ─── DRAG (swipe → fechar/expandir) ──────────────────────────────────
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
    // O modo estação não tem currentStop: com a guarda antiga o gesto nunca
    // começava e o painel ficava preso.
    if (!currentStop && !hub) return;
    if (!isDragAreaTarget(e.target)) return;
    if (!isMobile()) return;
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
    const dy = y - dragStartY;
    panel.style.transform = `translateY(${Math.max(0, dy)}px)`;
    if (backdrop && !backdrop.classList.contains("hidden") && dy > 0) {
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

    // Swipe up significativo no estado mini → expande.
    if (panel.dataset.state === "mini" && (dy < -60 || velocity < -0.5)) {
      setState("expanded");
      return;
    }
    // Swipe down → expandido recolhe para mini; mini fecha.
    if (dy > 110 || (velocity > 0.6 && dy > 40)) {
      if (panel.dataset.state === "expanded" && map) setState("mini");
      else close();
    }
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

  // ─── AÇÕES PÚBLICAS ──────────────────────────────────────────────────
  function contarParagem(padrao) {
    const origem = window.LTEvento && window.LTEvento.origem(padrao);
    if (origem)
      window.LTEvento("operador_paragem_abrir", { operador: "cm", origem });
  }

  function open(stop) {
    // Pinta de verde o fundo do logótipo desta paragem. Directo, pela mesma
    // razão que no mapa-station.js.
    if (stop && window.MapaSelecao) {
      const loc = Array.isArray(stop.location) ? stop.location : [];
      window.MapaSelecao.set({
        op: "cm",
        id: stop.id,
        name: stop.name || null,
        lat: typeof loc[0] === "number" ? loc[0] : null,
        lng: typeof loc[1] === "number" ? loc[1] : null,
      });
    }
    ensureElements();
    if (!panel || !backdrop || !stop) return;

    contarParagem("mapa");

    // Fecha outras sheets que partilham o mesmo painel.
    if (window.MapaDetails && window.MapaDetails.isOpen())
      window.MapaDetails.close();
    if (window.MapaStation && window.MapaStation.isOpen())
      window.MapaStation.close({ silent: true });

    currentStop = stop;
    activeLine = null;
    hub = null;
    chegadasUltimas = null;
    verPassadas = false;
    pararPercurso();
    limparMini();
    selectedId = stop.id;
    applySelectionPaint();

    if (map && Array.isArray(stop.location)) {
      const [lat, lng] = stop.location;
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 15.5),
        offset: isMobile() ? [0, -window.innerHeight * 0.2] : [-180, 0],
        speed: 1.1,
        essential: true,
      });
    }

    panel.innerHTML = shellHtml();
    attachShellListeners();

    // Abre MINIMIZADO (igual ao modal do comboio).
    panel.dataset.state = "mini";
    panel.classList.remove("translate-y-full");
    panel.classList.add("translate-y-0");
    backdrop.classList.remove("hidden");
    updateBackdropForState();

    document.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", onBackdropClick);
    attachDragHandlers();

    if (window.lucide) window.lucide.createIcons();

    renderArrivals();
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(renderArrivals, ARRIVALS_REFRESH_MS);
  }

  function onBackdropClick() {
    close();
  }

  function close() {
    // Tira o verde da paragem. Aqui e não no window.MapaCM.close, porque os
    // handlers internos chamam esta função local directamente.
    if (window.MapaSelecao) window.MapaSelecao.clear();
    ensureElements();
    if (!panel || !backdrop) return;
    // O painel é partilhado: a altura medida não pode passar para o próximo.
    limparMini();
    pararPercurso();

    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (arrivalsAbort) {
      try {
        arrivalsAbort.abort();
      } catch (_) {}
      arrivalsAbort = null;
    }

    panel.classList.add("translate-y-full");
    panel.classList.remove("translate-y-0");
    panel.dataset.state = "closed";
    backdrop.classList.add("opacity-0", "pointer-events-none");
    backdrop.classList.remove("opacity-100");

    backdrop.removeEventListener("click", onBackdropClick);
    document.removeEventListener("keydown", onKey);
    detachDragHandlers();

    setTimeout(() => {
      if (panel.dataset.state !== "closed") return; // já é de outro painel
      backdrop.classList.add("hidden");
      panel.innerHTML = "";
    }, 320);
    currentStop = null;
    activeLine = null;
    hub = null;
    chegadasUltimas = null;
    verPassadas = false;
    selectedId = null;
    applySelectionPaint();

    const v = volta;
    volta = null;
    if (v && v.aoFechar) v.aoFechar();

    //if (window.MapaRender) window.MapaRender.showWholeLine();
  }

  function onKey(e) {
    if (e.key === "Escape") close();
  }
  function isOpen() {
    // O modo estação não tem currentStop. Sem o hub aqui, os outros painéis
    // perguntavam isto, achavam a Carris fechada e abriam-se por cima dela.
    return !!currentStop || !!hub;
  }

  // Paragens já indexadas (após init) — usado pela pesquisa (mapa-search.js).
  function getStops() {
    return Array.from(stopsById.values());
  }

  // ═══════════════════════════════════════════════════════════════════
  //  MODO ESTAÇÃO — todas as paragens da Carris de uma estação da Fertagus
  // ═══════════════════════════════════════════════════════════════════
  //
  // Aberto a partir das ligações no percurso de um comboio. Junta as partidas
  // de todas as paragens da estação numa lista só, com filtro por carreira
  // (várias ao mesmo tempo) e, em cada partida, um botão que mostra no mapa a
  // paragem de onde sai.
  //
  // A API da Carris só dá partidas por paragem, uma de cada vez. Para não
  // levar com o limite de pedidos:
  //   - no máximo HUB_CONCORRENCIA pedidos em voo;
  //   - cada paragem fica em cache HUB_CACHE_MS — mudar o filtro, voltar a
  //     abrir ou mostrar uma paragem não pede nada à rede;
  //   - um 429 pára o resto dessa ronda, e as paragens que falharam ficam com
  //     as partidas que já tinham;
  //   - com o separador em segundo plano, o refresh não corre.
  // As paragens de cada estação vêm do ligacoes_atualizado.json (o bootup.js
  // actualiza-as a partir do CSV da Carris), portanto saber QUAIS são não
  // custa pedido nenhum.

  const HUB_CONCORRENCIA = 2;
  const HUB_CACHE_MS = 25_000;
  const cacheChegadas = new Map(); // id da paragem → { t, dados }
  let hub = null;
  let volta = null; // { voltar, aoFechar }: quem abriu foi um comboio

  function voltarAoComboio() {
    if (!volta) return close();
    const fn = volta.voltar;
    volta = null;
    close();
    fn();
  }

  // Um passo atrás dentro do painel (o Voltar do telemóvel). false = já não há.
  function recuar() {
    if (!percurso) return false;
    fecharPercurso();
    return true;
  }

  const normNome = (v) =>
    String(v == null ? "" : v)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  function paragensDaEstacao(nome) {
    const alvo = normNome(nome);
    if (!alvo) return [];
    return getStops().filter((s) => normNome(s.station) === alvo);
  }

  async function buscarParagem(id, signal) {
    const c = cacheChegadas.get(id);
    if (c && Date.now() - c.t < HUB_CACHE_MS) return c.dados;
    const res = await fetch(
      `${CM_API_BASE}/arrivals/by_stop/${encodeURIComponent(id)}`,
      { ...SEM_COOKIES, cache: "no-store", signal },
    );
    if (!res.ok) {
      const e = new Error("HTTP " + res.status);
      e.status = res.status;
      throw e;
    }
    const dados = await res.json();
    const arr = limparChegadasCM(Array.isArray(dados) ? dados : []);
    cacheChegadas.set(id, { t: Date.now(), dados: arr });
    return arr;
  }

  async function buscarTodas(ids, signal) {
    const fila = ids.slice();
    const res = new Map();
    const falhas = new Set();
    let limitado = false;
    async function trabalhador() {
      while (fila.length && !signal.aborted && !limitado) {
        const id = fila.shift();
        try {
          res.set(id, await buscarParagem(id, signal));
        } catch (e) {
          if (signal.aborted) return;
          if (e && e.status === 429) limitado = true;
          falhas.add(id);
        }
      }
    }
    const n = Math.min(HUB_CONCORRENCIA, fila.length);
    await Promise.all(Array.from({ length: n }, trabalhador));
    // As que ficaram por pedir depois de um 429 também contam como falhadas.
    for (const id of fila) falhas.add(id);
    return { res, falhas, limitado };
  }

  // As carreiras do ficheiro (para o filtro existir antes de a API responder)
  // MAIS as que aparecem nas partidas. Só do ficheiro, uma carreira nova da
  // Carris que ainda lá não estivesse aparecia na lista mas não dava para
  // filtrar.
  function hubLinhas() {
    const m = new Map();
    for (const p of hub.paragens) {
      for (const l of uniqueLines(p)) if (!m.has(l.id)) m.set(l.id, l);
    }
    for (const arr of hub.dados.values()) {
      for (const b of arr) {
        const id = b && b.line_id != null ? String(b.line_id) : "";
        if (!id || m.has(id)) continue;
        m.set(id, {
          id,
          name: id,
          color: normColor(b.route_color || "#18181b"),
        });
      }
    }
    return Array.from(m.values()).sort((a, b) =>
      a.name.localeCompare(b.name, "pt", { numeric: true }),
    );
  }

  const PARAGEM_SVG =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6.5" y="2" width="11" height="8" rx="2"/><path d="M12 10v11"/><path d="M9 21h6"/></svg>';

  function paragemBtnHtml(p) {
    if (!map) return "";
    const ativa = hub && hub.paragemVista === p.id;
    return `<button type="button" data-cm-paragem="${escapeHtml(p.id)}"
      class="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-full border transition-colors ${
        ativa
          ? "bg-yellow-400 border-yellow-400 text-zinc-900"
          : "border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:border-zinc-500"
      }"
      title="Mostrar a paragem ${escapeHtml(p.nome)}" aria-label="Mostrar a paragem ${escapeHtml(p.nome)} no mapa">${PARAGEM_SVG}</button>`;
  }

  function hubChipsHtml() {
    const linhas = hubLinhas();
    if (!linhas.length) return "";
    const sel = hub.sel;
    const pills = linhas
      .map((l) => {
        const ativa = sel.has(l.id);
        const apagada = sel.size && !ativa;
        const style = ativa
          ? `background:${l.color};color:${corTexto(l.color, "#fff")};border-color:${corExtrema(l.color) ? "var(--lt-line-strong)" : l.color}`
          : `background:transparent;color:var(--lt-ink);border-color:${corExtrema(l.color) ? "var(--lt-line-strong)" : l.color}`;
        return `<button type="button" data-cm-hub-line="${escapeHtml(l.id)}" aria-pressed="${ativa}"
          class="px-2 py-1 text-[10px] font-extrabold tracking-widest border rounded-[3px] transition-all duration-150${apagada ? " opacity-35" : ""}"
          style="${style}">${escapeHtml(l.name)}</button>`;
      })
      .join("");
    const reset = sel.size
      ? `<button type="button" data-cm-hub-reset="1"
          class="px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors">Todas</button>`
      : "";
    const rotulo = sel.size
      ? ` · ${sel.size} ${sel.size === 1 ? "seleccionada" : "seleccionadas"}`
      : "";
    return `
      <div class="mt-4">
        <p class="text-[9px] uppercase tracking-[0.25em] text-zinc-400 font-bold mb-2.5">Carreiras${rotulo}</p>
        <div class="flex flex-wrap items-center gap-1.5">${pills}${reset}</div>
      </div>`;
  }

  function hubHoraTxt() {
    const d = new Date(hub.fromTs * 1000);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function hubFromBarHtml() {
    if (!hub.fromTs) return "";
    return `
      <div class="mt-4 flex items-center gap-2 pl-3 pr-1 py-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300">
        <span class="flex-1 text-[10px] font-bold uppercase tracking-[0.14em]">Partidas a partir das ${hubHoraTxt()}</span>
        <button type="button" data-cm-hub-from-clear="1" aria-label="Mostrar todas as partidas"
          class="w-6 h-6 inline-flex items-center justify-center rounded-full opacity-70 hover:opacity-100">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>`;
  }

  function shellHubHtml() {
    const n = hub.paragens.length;
    return `
      <div class="lt-shell flex flex-col h-full">
        <div class="dp-handle md:hidden shrink-0" data-drag-area="1" aria-hidden="true">
          <div class="dp-handle-pill"></div>
        </div>
        <div class="dp-header relative shrink-0 px-6 pt-3 md:pt-safe-ios md:pt-5 pb-5 border-b border-zinc-100 dark:border-zinc-900" data-drag-area="1">
          <button data-cm-action="close"
            class="absolute right-4 top-3 md:top-5 w-10 h-10 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
            aria-label="Fechar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="w-5 h-5"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
          <div class="cm-op flex items-center gap-2 mb-3">
            <img src="${CM_LOGO_LIGHT}" alt="" class="w-5 h-5 object-contain cm-logo-light"/>
            <img src="${CM_LOGO_DARK}" alt="" class="w-5 h-5 object-contain cm-logo-dark"/>
            <span class="text-[9px] font-bold tracking-[0.3em] uppercase text-yellow-500">Carris Metropolitana</span>
            <span class="h-px flex-1 max-w-16 bg-zinc-200 dark:bg-zinc-800"></span>
          </div>
          ${
            volta
              ? `<button type="button" class="dp-voltar" data-cm-voltar="1">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
            Voltar ao comboio</button>`
              : ""
          }
          <h2 class="text-2xl font-light tracking-tighter text-zinc-900 dark:text-white leading-[1.1] pr-12">${escapeHtml(hub.nome)}</h2>
          <p class="text-[9px] uppercase tracking-[0.25em] text-zinc-400 font-bold mt-2">${n} ${n === 1 ? "paragem" : "paragens"} da estação</p>
          ${hubFromBarHtml()}
          ${hubChipsHtml()}
        </div>
        <!-- A lista faz scroll dentro do painel: com 15 partidas, ou um
             percurso de 50 paragens, passava do fundo e ficava cortada.
             data-details-scroll: arrastar aqui dentro faz scroll, não arrasta
             o painel. -->
        <div class="px-5 pt-4" data-details-scroll="1" data-cm-scroll="1"
          style="flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-bottom:calc(16px + env(safe-area-inset-bottom, 0px))">
          <p class="text-[9px] uppercase tracking-[0.25em] text-zinc-400 font-bold mb-3 px-1" data-cm-lista-titulo="1">Próximas Partidas</p>
          <div data-cm-arrivals="1">${skeletonHtml()}</div>
        </div>
      </div>`;
  }

  // Desenha a lista a partir do que já está em memória. Mudar o filtro, fechar
  // o aviso da hora ou mostrar uma paragem passa por aqui — sem rede.
  function hubDesenharLista() {
    if (!hub || !panel) return;
    if (percurso) return; // o percurso está por cima da lista
    const target = panel.querySelector("[data-cm-arrivals]");
    if (!target) return;
    const now = Math.floor(Date.now() / 1000);
    // Com hora escolhida ("a partir das…"), só dessa hora para a frente e sem
    // as que já passaram; sem ela, o dia todo.
    const corte = hub.fromTs || 0;
    const cores = {};
    for (const l of hubLinhas()) cores[l.id] = l.color;
    const porId = new Map(hub.paragens.map((p) => [p.id, p]));

    const todas = [];
    for (const [id, arr] of hub.dados) {
      const p = porId.get(id);
      if (!p) continue;
      for (const b of arr) {
        const ts = b.estimated_arrival_unix || b.scheduled_arrival_unix;
        if (!ts || ts < corte) continue;
        if (hub.sel.size && !hub.sel.has(String(b.line_id))) continue;
        todas.push({
          ...b,
          ts,
          live: !!b.estimated_arrival_unix,
          _p: { id, nome: p.name },
        });
      }
    }
    const { passadas, faltam } = separarPartidas(todas, now);

    const expanded = panel.dataset.state === "expanded";
    const nota = hubNotaHtml();
    if (!faltam.length) {
      const semNada = hub.dados.size === 0 && hub.falhas.size > 0;
      target.innerHTML =
        stateMsg(
          semNada
            ? "Sem ligação ao servidor"
            : hub.sel.size
              ? "Sem mais partidas nestas carreiras hoje"
              : hub.fromTs
                ? `Sem partidas depois das ${hubHoraTxt()}`
                : passadas.length
                  ? "Sem mais partidas hoje"
                  : "Sem previsões",
          semNada ? "wifi-off" : null,
        ) +
        passadasHtml(passadas, now, cores) +
        nota +
        `<div class="dp-expanded-content">${footerNoteHtml()}</div>`;
      ligarPassadas(target);
      ligarPercursos(target);
      ajustarMini();
      if (window.lucide) window.lucide.createIcons();
      return;
    }
    const html = listaHtml(passadas, faltam, now, cores, expanded, nota);
    target.innerHTML = html;
    attachToggleListener();
    ligarPassadas(target);
    ligarPercursos(target);
    ajustarMini();
    target.querySelectorAll("[data-cm-paragem]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        mostrarParagem(btn.dataset.cmParagem);
      });
    });
    if (window.lucide) window.lucide.createIcons();
  }

  function hubNotaHtml() {
    if (!hub.falhas.size) return "";
    const txt = hub.limitado
      ? "A Carris Metropolitana está a limitar pedidos; algumas paragens mostram os dados anteriores."
      : `${hub.falhas.size} ${hub.falhas.size === 1 ? "paragem sem resposta" : "paragens sem resposta"}; a mostrar o que chegou.`;
    return `<p class="text-[10px] text-zinc-400 px-1 pt-3">${escapeHtml(txt)}</p>`;
  }

  async function hubAtualizar() {
    if (!hub) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (arrivalsAbort) {
      try {
        arrivalsAbort.abort();
      } catch (_) {}
    }
    arrivalsAbort = new AbortController();
    const signal = arrivalsAbort.signal;
    const eu = hub;
    const r = await buscarTodas(
      eu.paragens.map((p) => p.id),
      signal,
    );
    if (signal.aborted || hub !== eu) return;
    // Uma paragem que falhou fica com o que já tinha, em vez de desaparecer.
    const antes = hubLinhas().length;
    for (const [id, arr] of r.res) eu.dados.set(id, arr);
    eu.falhas = r.falhas;
    eu.limitado = r.limitado;
    // Carreiras novas vindas da API: os chips também têm de as ter.
    if (hubLinhas().length !== antes) hubRedesenharTudo();
    else hubDesenharLista();
  }

  function hubRedesenharTudo() {
    if (!panel || !hub) return;
    const estado = panel.dataset.state;
    panel.innerHTML = shellHubHtml();
    panel.dataset.state = estado;
    hubLigarCabecalho();
    if (window.lucide) window.lucide.createIcons();
    if (percurso) desenharPercurso();
    else hubDesenharLista();
  }

  function hubLigarCabecalho() {
    const vt = panel.querySelector("[data-cm-voltar]");
    if (vt) vt.addEventListener("click", voltarAoComboio);
    panel
      .querySelectorAll("[data-cm-action='close']")
      .forEach((b) => b.addEventListener("click", () => close()));
    // Várias carreiras ao mesmo tempo: tocar acrescenta ou tira. Sem nenhuma
    // escolhida, mostram-se todas.
    panel.querySelectorAll("[data-cm-hub-line]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.cmHubLine;
        if (hub.sel.has(id)) hub.sel.delete(id);
        else hub.sel.add(id);
        hubRedesenharTudo();
      });
    });
    const reset = panel.querySelector("[data-cm-hub-reset]");
    if (reset)
      reset.addEventListener("click", () => {
        hub.sel.clear();
        hubRedesenharTudo();
      });
    const semHora = panel.querySelector("[data-cm-hub-from-clear]");
    if (semHora)
      semHora.addEventListener("click", () => {
        hub.fromTs = null;
        hubRedesenharTudo();
      });
  }

  // Mostra no mapa a paragem de uma partida, sem fechar a lista.
  function mostrarParagem(id) {
    const stop = stopsById.get(String(id));
    if (!stop || !hub) return;
    hub.paragemVista = stop.id;
    const [lat, lng] = stop.location;
    if (window.MapaSelecao) {
      window.MapaSelecao.set({
        op: "cm",
        id: stop.id,
        name: stop.name,
        lat,
        lng,
      });
    }
    selectedId = stop.id;
    applySelectionPaint();
    if (map) {
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 17),
        offset: isMobile() ? [0, -window.innerHeight * 0.2] : [-180, 0],
        speed: 1.1,
        essential: true,
      });
    }
    hubDesenharLista(); // só para marcar o botão desta paragem
  }

  // Enquadra todas as paragens da estação, para se ver onde fica cada uma.
  function hubEnquadrar() {
    if (!map || typeof maplibregl === "undefined" || !hub.paragens.length)
      return;
    try {
      const b = new maplibregl.LngLatBounds();
      for (const p of hub.paragens) b.extend([p.location[1], p.location[0]]);
      const mob = isMobile();
      map.fitBounds(b, {
        padding: {
          top: 70,
          left: 40,
          right: mob ? 40 : 420,
          bottom: mob ? Math.round(window.innerHeight * 0.45) : 60,
        },
        maxZoom: 17,
        duration: 800,
        essential: true,
      });
    } catch (_) {}
  }

  /**
   * Abre as partidas de todas as paragens da Carris de uma estação.
   * @param {string} nome  nome da estação da Fertagus
   * @param {{fromTime?: number}} opts  fromTime em ms: só partidas a partir daí
   * @returns {boolean} false se a estação não tiver paragens conhecidas
   */
  function openEstacao(nome, opts) {
    ensureElements();
    if (!panel || !backdrop) return false;
    const paragens = paragensDaEstacao(nome);
    if (!paragens.length) return false;
    contarParagem("ligacao");

    if (window.MapaDetails && window.MapaDetails.isOpen())
      window.MapaDetails.close();
    if (window.MapaStation && window.MapaStation.isOpen())
      window.MapaStation.close({ silent: true });

    volta =
      opts && typeof opts.voltar === "function"
        ? { voltar: opts.voltar, aoFechar: opts.aoFechar }
        : null;
    const ft = opts && opts.fromTime;
    limparMini();
    verPassadas = false;
    pararPercurso();
    currentStop = null;
    activeLine = null;
    hub = {
      nome: paragens[0].station || nome,
      paragens,
      sel: new Set(),
      // Uma hora já passada não filtra nada — como no painel dos intermodais.
      fromTs:
        typeof ft === "number" && isFinite(ft) && ft > Date.now() + 60000
          ? Math.floor(ft / 1000)
          : null,
      dados: new Map(),
      falhas: new Set(),
      limitado: false,
      paragemVista: null,
    };
    // O que já estiver em cache aparece logo, sem esperar pela rede.
    for (const p of paragens) {
      const c = cacheChegadas.get(p.id);
      if (c && Date.now() - c.t < HUB_CACHE_MS) hub.dados.set(p.id, c.dados);
    }
    if (window.MapaSelecao) window.MapaSelecao.clear();
    selectedId = null;
    applySelectionPaint();

    panel.innerHTML = shellHubHtml();
    hubLigarCabecalho();
    // Abre maximizado: é uma lista longa, de várias paragens.
    panel.dataset.state = "expanded";
    panel.classList.remove("translate-y-full");
    panel.classList.add("translate-y-0");
    backdrop.classList.remove("hidden");
    updateBackdropForState();
    document.addEventListener("keydown", onKey);
    backdrop.addEventListener("click", onBackdropClick);
    attachDragHandlers();
    if (window.lucide) window.lucide.createIcons();

    hubEnquadrar();
    if (hub.dados.size) hubDesenharLista();
    hubAtualizar();
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(hubAtualizar, ARRIVALS_REFRESH_MS);
    return true;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  PERCURSO DE UMA PARTIDA
  // ═══════════════════════════════════════════════════════════════════
  //
  // Tocar numa partida mostra o trajecto todo da viagem. A API dá o padrão
  // (/patterns/:id) com a sequência de paragens e o horário de cada viagem;
  // os nomes vêm do catálogo que a app já tem (/data/json/stops_cm.json), porque o
  // padrão só traz IDs.
  //
  // Quando uma paragem do percurso é uma das paragens de uma estação da
  // Fertagus (as do ligacoes_atualizado.json), aparecem as ligações — Fertagus
  // e o que houver na estação — como no percurso de um comboio, a abrir a
  // partir da hora a que o autocarro lá chega.
  //
  // Pedidos: um padrão por toque, guardado em memória para a sessão (é o
  // mesmo o dia todo); o catálogo uma vez por sessão. Enquanto o percurso
  // está aberto, a lista de partidas não se actualiza — nem pede nada.

  const STOPS_CATALOGO = "/data/json/stops_cm.json";
  const cachePadroes = new Map(); // pattern_id → Promise<padrão>
  let catalogoPromise = null;
  let percurso = null;

  function carregarCatalogo() {
    if (!catalogoPromise) {
      catalogoPromise = fetch(STOPS_CATALOGO)
        .then((r) => (r.ok ? r.json() : []))
        .then(
          (arr) =>
            new Map(
              (Array.isArray(arr) ? arr : []).map((x) => [String(x.id), x]),
            ),
        )
        .catch(() => {
          catalogoPromise = null; // tenta outra vez da próxima
          return new Map();
        });
    }
    return catalogoPromise;
  }

  function carregarPadrao(id) {
    if (!cachePadroes.has(id)) {
      const idLimpo = encodeURIComponent(limparIdCM(id));
      const pr = fetch(`${CM_API_BASE}/patterns/${idLimpo}`, {
        ...SEM_COOKIES,
        cache: "no-store",
      })
        .then((r) => {
          if (!r.ok) {
            const e = new Error("HTTP " + r.status);
            e.status = r.status;
            throw e;
          }
          return r.json();
        })
        // A documentação mostra a resposta dentro de um array.
        .then((j) => (Array.isArray(j) ? j[0] : j));
      pr.catch(() => cachePadroes.delete(id)); // um erro não fica em cache
      cachePadroes.set(id, pr);
    }
    return cachePadroes.get(id);
  }

  const segundosDe = (hms) => {
    if (hms == null) return null;
    const [h, m, sg] = String(hms).split(":").map(Number);
    if (!isFinite(h) || !isFinite(m)) return null;
    return h * 3600 + m * 60 + (isFinite(sg) ? sg : 0);
  };
  const horaDe = (unix) => {
    const d = new Date(unix * 1000);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  const LIG_PERCURSO = {
    fertagus: { src: "/assets/img/logos/fertagus.png", nome: "Fertagus" },
    ml: { src: "/assets/img/logos/metro.png", nome: "Metro de Lisboa" },
    mts: { src: "/assets/img/logos/mts.png", nome: "Metro Sul do Tejo" },
    cp: { src: "/assets/img/logos/cp.png", nome: "CP" },
  };

  // Ligações de uma paragem do percurso: só se for uma paragem de estação.
  function ligacoesDaParagem(stopId, unix) {
    if (!map) return "";
    const st = stopsById.get(String(stopId));
    const estacao = st && st.station;
    if (!estacao) return "";
    const ts = unix ? unix * 1000 : "";
    const botao = (op, extra, titulo) => {
      const l = LIG_PERCURSO[op];
      return `<button type="button" class="cmr-lig" data-cm-lig="${op}"${extra} data-ts="${ts}"
        title="${escapeHtml(titulo)}" aria-label="${escapeHtml(titulo)}"><img src="${l.src}" alt="" data-cmr-lig-img></button>`;
    };
    let html = botao(
      "fertagus",
      ` data-estacao="${escapeHtml(estacao)}"`,
      `Fertagus em ${estacao}, a partir da chegada`,
    );
    const G = window.GtfsHorarios;
    if (G && typeof G.interchangesFor === "function") {
      try {
        for (const a of G.interchangesFor(estacao) || []) {
          if (!LIG_PERCURSO[a.op]) continue;
          html += botao(
            a.op,
            ` data-name="${escapeHtml(a.name || "")}" data-stopid="${escapeHtml(a.stopId || "")}"`,
            `${LIG_PERCURSO[a.op].nome} em ${a.name || estacao}, a partir da chegada`,
          );
        }
      } catch (_) {}
    }
    return `<div class="cmr-ligs">${html}</div>`;
  }

  function estiloPercurso() {
    if (document.getElementById("lt-cm-percurso-css")) return;
    const el = document.createElement("style");
    el.id = "lt-cm-percurso-css";
    el.textContent = `
    #details-panel[data-cm-percurso] .dp-header>:not(.cm-op):not([data-cm-action="close"]){display:none}
    #details-panel[data-cm-percurso] .dp-header{padding-bottom:4px;border-bottom:0}
    #details-panel[data-cm-percurso] .dp-header .cm-op{margin-bottom:0;min-height:28px}
    #details-panel[data-cm-percurso] [data-cm-lista-titulo]{display:none}
    #details-panel[data-cm-percurso] [data-cm-scroll]{padding-top:4px}
    .cm-linha-percurso{cursor:pointer;border-radius:6px;transition:background .12s ease}
    .cm-linha-percurso:hover{background:rgba(0,0,0,.025)}
    html.dark .cm-linha-percurso:hover{background:rgba(255,255,255,.04)}
    .cm-linha-percurso:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
    .cmr{--cmr:#FDB71A}
    .cmr-cab{padding:2px 4px 12px}
    .cmr-voltar{display:inline-flex;align-items:center;gap:6px;padding:6px 0;background:none;border:0;cursor:pointer;
      font:inherit;font-size:10px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--lt-ink-3)}
    .cmr-voltar:hover{color:rgb(24,24,27)} html.dark .cmr-voltar:hover{color:#fff}
    .cmr-linha{display:flex;align-items:center;gap:10px;margin-top:8px}
    .cmr-pill{color:#fff;font-size:10px;font-weight:700;letter-spacing:.14em;padding:4px 6px;border-radius:3px;min-width:42px;text-align:center}
    .cmr-dest{font-size:15px;color:rgb(24,24,27);font-weight:500}
    html.dark .cmr-dest{color:#fff}
    .cmr-res{font-size:10px;color:var(--lt-ink-3);margin-top:6px;font-variant-numeric:tabular-nums}
    .cmr-row{display:flex;align-items:center;gap:12px;padding:9px 2px;min-height:44px;border-bottom:1px solid rgba(0,0,0,.05)}
    html.dark .cmr-row{border-bottom-color:rgba(255,255,255,.05)}
    .cmr-rail{position:relative;width:14px;flex-shrink:0;align-self:stretch;display:flex;align-items:center;justify-content:center;margin:-9px 0}
    .cmr-rail::before{content:"";position:absolute;top:0;bottom:0;width:3px;background:var(--cmr)}
    .cmr-row.is-past .cmr-rail::before{background:rgba(0,0,0,.12)}
    html.dark .cmr-row.is-past .cmr-rail::before{background:rgba(255,255,255,.14)}
    .cmr-rail.is-first::before{top:50%} .cmr-rail.is-last::before{bottom:50%}
    .cmr-dot{position:relative;z-index:1;width:9px;height:9px;border-radius:999px;background:#fff;border:2px solid var(--cmr)}
    html.dark .cmr-dot{background:#09090b}
    .cmr-row.is-past .cmr-dot{background:rgb(161,161,170);border-color:rgb(161,161,170)}
    .cmr-row.is-here .cmr-dot{width:13px;height:13px;background:var(--cmr);box-shadow:0 0 0 4px rgba(0,0,0,.08)}
    .cmr-name{flex:1;min-width:0}
    .cmr-nm{font-size:13px;color:rgb(24,24,27);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    html.dark .cmr-nm{color:#fff}
    .cmr-row.is-here .cmr-nm{font-weight:700}
    .cmr-row.is-past .cmr-nm{color:var(--lt-ink-3)}
    .cmr-tag{display:block;margin-top:2px;font-size:8px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:var(--lt-ink-3)}
    .cmr-row.is-here .cmr-tag{color:rgb(217,119,6)}
    .cmr-ligs{display:flex;gap:4px;flex-shrink:0}
    .cmr-lig{width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;
      border:1px solid rgba(0,0,0,.55);background:#fff;cursor:pointer}
    html.dark .cmr-lig{border-color:rgba(255,255,255,.4)}
    .cmr-lig img{width:15px;height:15px;object-fit:contain}
    .cmr-lig:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
    .cmr-time{flex-shrink:0;min-width:3.2rem;text-align:right;font-size:14px;font-variant-numeric:tabular-nums;color:var(--lt-ink-2)}
    html.dark .cmr-time{color:var(--lt-ink-2)}
    .cmr-row.is-here .cmr-time{font-weight:700;color:rgb(217,119,6)}
    .cmr-row.is-past .cmr-time{color:var(--lt-ink-3)}
    .cmr-ant{display:flex;align-items:center;justify-content:space-between;width:100%;padding:11px 2px;background:none;border:0;
      border-bottom:1px dashed rgba(0,0,0,.12);font:inherit;cursor:pointer;font-size:10px;font-weight:700;letter-spacing:.18em;
      text-transform:uppercase;color:var(--lt-ink-3)}
    html.dark .cmr-ant{border-bottom-color:rgba(255,255,255,.1);color:var(--lt-ink-3)}
    @media (max-width: 767.98px){
      .cmr-row.is-past{min-height:30px;padding:4px 2px;gap:10px}
      .cmr-row.is-past .cmr-rail{margin:-4px 0}
      .cmr-row.is-past .cmr-dot{width:7px;height:7px}
      .cmr-row.is-past .cmr-nm,.cmr-row.is-past .cmr-time{font-size:11.5px}
      .cmr-row.is-past:not(.is-here) .cmr-tag{display:none}
    }
    .cmr-msg{font-size:12px;color:var(--lt-ink-3);text-align:center;padding:28px 0}
    .cmr-topo{display:flex;align-items:center;justify-content:space-between;gap:8px}
    .cmr-vivo{display:flex;align-items:center;gap:8px;width:100%;margin-top:10px;padding:8px 10px;border-radius:8px;border:0;cursor:pointer;
      background:rgba(16,185,129,.08);font:inherit;font-size:11px;color:rgb(4,120,87);text-align:left}
    html.dark .cmr-vivo{background:rgba(16,185,129,.12);color:rgb(110,231,183)}
    .cmr-vivo.is-velho{background:rgba(0,0,0,.04);color:var(--lt-ink-3)}
    html.dark .cmr-vivo.is-velho{background:rgba(255,255,255,.05)}
    .cmr-vivo-pt{width:7px;height:7px;border-radius:999px;background:currentColor;flex-shrink:0;animation:cmrPulso 1.6s ease-in-out infinite}
    .cmr-vivo.is-velho .cmr-vivo-pt{animation:none}
    .cmr-vivo-tx{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    @keyframes cmrPulso{50%{opacity:.35}}
    .cm-veic{position:relative;width:36px;height:36px;cursor:pointer}
    .cm-veic-disco{position:absolute;inset:5px;border-radius:999px;background:var(--cmv);border:2px solid #fff;
      box-shadow:0 2px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}
    html.dark .cm-veic-disco{border-color:#09090b}
    .cm-veic-disco svg{width:14px;height:14px}
    .cm-veic-seta{position:absolute;inset:0;transition:transform .6s ease}
    .cm-veic-seta::before{content:"";position:absolute;left:50%;top:-4px;margin-left:-5px;border-left:5px solid transparent;
      border-right:5px solid transparent;border-bottom:7px solid var(--cmv)}
    .cm-veic.is-velho{opacity:.55}`;
    document.head.appendChild(el);
  }

  function percursoCabecalhoHtml(d, resumo, vivo) {
    return `
      <div class="cmr-cab">
        <div class="cmr-topo">
          <button type="button" class="cmr-voltar" data-cm-percurso-voltar="1">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            Partidas</button>
          ${
            map
              ? `<button type="button" class="cmr-voltar" data-cm-percurso-mapa="1" aria-label="Ver o trajeto no mapa">
            Ver no mapa
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/></svg></button>`
              : ""
          }
        </div>
        <div class="cmr-linha">
          <span class="cmr-pill" style="background:${escapeHtml(d.cor)};color:${corTexto(d.cor, "#fff")}">${escapeHtml(d.line)}</span>
          <span class="cmr-dest">${escapeHtml(d.headsign || "—")}</span>
        </div>
        ${resumo ? `<p class="cmr-res">${escapeHtml(resumo)}</p>` : ""}
        ${vivo || ""}
      </div>`;
  }

  // A linha do autocarro no cabeçalho: onde está e há quanto tempo veio a
  // posição. Toca-se para o ver no mapa.
  function veicHtml(v, nomeDe) {
    if (!v) return "";
    const s = Math.max(
      0,
      Math.round((Date.now() - Number(v.timestamp)) / 1000),
    );
    const idade = s < 90 ? `há ${s} s` : `há ${Math.round(s / 60)} min`;
    const nome = v.stop_id ? nomeDe(v.stop_id) : "";
    const onde = nome
      ? v.current_status === "STOPPED_AT"
        ? `em ${nome}`
        : `a caminho de ${nome}`
      : "a andar";
    return `<button type="button" class="cmr-vivo${s > 120 ? " is-velho" : ""}" data-cm-veic="1">
      <span class="cmr-vivo-pt"></span>
      <span class="cmr-vivo-tx">Autocarro ${escapeHtml(limparIdCM(v.id))} · ${escapeHtml(onde)} · ${idade}</span>
    </button>`;
  }

  // O percurso a partir do padrão já carregado. Sem rede.
  function desenharPercurso() {
    if (!percurso || !panel) return;
    const target = panel.querySelector("[data-cm-arrivals]");
    if (!target) return;
    estiloPercurso();
    const titulo = panel.querySelector("[data-cm-lista-titulo]");
    if (titulo) titulo.textContent = "Percurso";
    const d = percurso.d;

    if (percurso.estado === "a carregar") {
      target.innerHTML =
        percursoCabecalhoHtml(d, "") +
        `<p class="cmr-msg">A carregar o percurso…</p>`;
      ligarPercursoCabecalho(target);
      return;
    }
    if (percurso.estado === "erro") {
      target.innerHTML =
        percursoCabecalhoHtml(d, "") +
        `<p class="cmr-msg">${escapeHtml(percurso.erro || "Não foi possível carregar o percurso.")}</p>`;
      ligarPercursoCabecalho(target);
      return;
    }

    const padrao = percurso.padrao || {};
    const cat = percurso.catalogo || new Map();
    const eta = (percurso.eta || [])
      .slice()
      .sort((x, y) => x.stop_sequence - y.stop_sequence);
    const caminho = (padrao.path || [])
      .slice()
      .sort((x, y) => x.stop_sequence - y.stop_sequence);
    // A viagem certa dentro do padrão (ver encontrarViagem).
    const viagem = percurso.viagem;
    const horarioSeq = new Map();
    if (viagem) {
      for (const h of viagem.schedule || []) {
        const sgs = segundosDe(h.arrival_time || h.arrival_time_24h);
        if (sgs != null) horarioSeq.set(Number(h.stop_sequence), sgs);
      }
    }
    // Horas programadas: a partir da hora da partida NA TUA PARAGEM (vem da
    // API, com a data certa) mais as diferenças do horário.
    const seqMinha =
      (
        caminho.find((x) => String(x.stop_sequence) === String(d.seq)) ||
        caminho.find((x) => String(x.stop_id) === String(d.stop)) ||
        {}
      ).stop_sequence ?? Number(d.seq);
    const base = Number(d.sched) || Number(d.est) || 0;
    const segAqui = horarioSeq.get(Number(seqMinha));
    const programado = (seq) => {
      const sgs = horarioSeq.get(Number(seq));
      if (!base || segAqui == null || sgs == null) return null;
      return base + (sgs - segAqui);
    };
    // O catálogo primeiro (os nomes da Carris, como no resto da app); o nome
    // do ETA vem com maiúsculas misturadas.
    const nomeDe = (id, alternativa) => {
      const c = cat.get(String(id));
      return (
        (c && (c.n || c.long_name || c.name)) || alternativa || `Paragem ${id}`
      );
    };

    // As linhas do percurso, por ordem.
    //   Com tempo real: as que o autocarro JÁ PASSOU vêm do padrão (hora
    //   programada, compactas); as que ainda vai passar vêm do ETA, com a hora
    //   prevista. Assim vê-se onde o autocarro vem.
    //   Sem tempo real (viagem por começar, sem veículo, rede): o padrão todo,
    //   com as horas programadas — como antes.
    const tempoReal = eta.length > 0;
    const linhas = [];
    if (tempoReal) {
      const primeira = eta[0].stop_sequence;
      const ultima = eta[eta.length - 1].stop_sequence;
      for (const x of caminho)
        if (x.stop_sequence < primeira)
          linhas.push({
            id: x.stop_id,
            seq: x.stop_sequence,
            unix: programado(x.stop_sequence),
            passada: true,
          });
      for (const e of eta)
        linhas.push({
          id: e.stop_id,
          seq: e.stop_sequence,
          nome: e.stop_name,
          unix: e.eta_at ? Math.round(e.eta_at / 1000) : null,
          real: true,
        });
      // Se o ETA acabar antes do destino, o resto do padrão entra com o mesmo
      // atraso que a última previsão tem sobre o horário.
      const ultimaEta = linhas[linhas.length - 1];
      const progUltima = programado(ultima);
      const atraso =
        ultimaEta.unix && progUltima ? ultimaEta.unix - progUltima : 0;
      for (const x of caminho)
        if (x.stop_sequence > ultima) {
          const u = programado(x.stop_sequence);
          linhas.push({
            id: x.stop_id,
            seq: x.stop_sequence,
            unix: u ? u + atraso : null,
          });
        }
    } else {
      // Sem ETA mas com o autocarro no /vehicles: já passou as paragens antes
      // daquela onde está (ou para onde vai). Sem nenhum dos dois, as que
      // ficam antes da tua paragem só se mostram atrás de um botão.
      const v = percurso.veiculo;
      const iVeic = v
        ? caminho.findIndex((x) => String(x.stop_id) === String(v.stop_id))
        : -1;
      const iAqui = caminho.findIndex((x) => x.stop_sequence === seqMinha);
      const corte = iVeic >= 0 ? iVeic : iAqui;
      caminho.forEach((x, i) =>
        linhas.push({
          id: x.stop_id,
          seq: x.stop_sequence,
          unix: programado(x.stop_sequence),
          passada: corte >= 0 && i < corte,
        }),
      );
    }
    let iAqui = linhas.findIndex((l) => Number(l.seq) === Number(seqMinha));
    if (iAqui < 0)
      iAqui = linhas.findIndex((l) => String(l.id) === String(d.stop));
    // Na tua paragem, a previsão mais fresca que houver.
    if (
      iAqui >= 0 &&
      !linhas[iAqui].real &&
      Number(d.est) &&
      !linhas[iAqui].passada
    )
      linhas[iAqui].unix = Number(d.est);
    const veic = percurso.veiculo;
    const iProxima = tempoReal
      ? linhas.findIndex((l) => l.real)
      : veic
        ? linhas.findIndex((l) => String(l.id) === String(veic.stop_id))
        : -1;
    const tagVeic =
      !tempoReal && veic && veic.current_status === "STOPPED_AT"
        ? "Autocarro aqui"
        : "Próxima do autocarro";

    const linhaHtml = (l, i) => {
      const eAqui = i === iAqui;
      const tag = eAqui
        ? i === iProxima && tagVeic === "Autocarro aqui"
          ? "A tua paragem · autocarro aqui"
          : "A tua paragem"
        : i === iProxima
          ? tagVeic
          : i === linhas.length - 1
            ? "Destino"
            : i === 0
              ? "Origem"
              : "";
      const rail = [
        "cmr-rail",
        i === 0 ? "is-first" : "",
        i === linhas.length - 1 ? "is-last" : "",
      ]
        .filter(Boolean)
        .join(" ");
      // Ligações só onde o autocarro ainda vai passar.
      const lig = l.passada ? "" : ligacoesDaParagem(l.id, l.unix);
      return `<div class="cmr-row${l.passada ? " is-past" : ""}${eAqui ? " is-here" : ""}${l.real ? " is-real" : ""}" data-cmr-stop="${escapeHtml(String(l.id))}">
        <span class="${rail}"><span class="cmr-dot"></span></span>
        <div class="cmr-name"><p class="cmr-nm">${escapeHtml(nomeDe(l.id, l.nome))}</p>${tag ? `<span class="cmr-tag">${tag}</span>` : ""}</div>
        ${lig}
        <div class="cmr-time">${l.unix ? horaDe(l.unix) : "—"}</div>
      </div>`;
    };

    let corpo = "";
    const nAnt = linhas.filter((l) => l.passada).length;
    if (nAnt) {
      const aberto = !!percurso.anterioresAbertas;
      const rotulo = tempoReal ? "paragens já passadas" : "paragens anteriores";
      corpo += `<button type="button" class="cmr-ant" data-cm-percurso-ant="1" aria-expanded="${aberto}">
        <span>${aberto ? "Esconder" : "Ver"} ${rotulo} (${nAnt})</span>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" style="transform:rotate(${aberto ? 0 : 180}deg)"><path d="m18 15-6-6-6 6"/></svg>
      </button>`;
      if (aberto)
        corpo += linhas
          .map((l, i) => (l.passada ? linhaHtml(l, i) : ""))
          .join("");
    }
    corpo += linhas.map((l, i) => (l.passada ? "" : linhaHtml(l, i))).join("");
    if (!linhas.length)
      corpo = `<p class="cmr-msg">A Carris Metropolitana não devolveu as paragens deste percurso.</p>`;

    const fim = linhas.length ? linhas[linhas.length - 1].unix : null;
    const resto =
      iAqui >= 0
        ? linhas.length - iAqui - 1
        : linhas.filter((l) => !l.passada).length;
    const fonte = tempoReal
      ? "tempo real"
      : veic
        ? "autocarro a andar · horas programadas"
        : viagem
          ? "horário programado"
          : "sem horário desta viagem";
    const resumo = linhas.length
      ? `${resto} ${resto === 1 ? "paragem" : "paragens"} até ao destino${fim ? ` · chega às ${horaDe(fim)}` : ""} · ${fonte}`
      : "";
    target.innerHTML =
      `<div class="cmr" style="--cmr:${escapeHtml(d.cor)}">` +
      percursoCabecalhoHtml(d, resumo, veicHtml(veic, nomeDe)) +
      corpo +
      `</div>`;
    ligarPercursoCabecalho(target);
    ajustarMini();
    const ant = target.querySelector("[data-cm-percurso-ant]");
    if (ant)
      ant.addEventListener("click", () => {
        percurso.anterioresAbertas = !percurso.anterioresAbertas;
        desenharPercurso();
      });
    ligarLigacoesPercurso(target);
  }

  function ligarPercursoCabecalho(target) {
    const v = target.querySelector("[data-cm-percurso-voltar]");
    if (v) v.addEventListener("click", fecharPercurso);
    // No telemóvel o percurso ocupa o ecrã: baixa-se a folha e enquadra-se.
    const m = target.querySelector("[data-cm-percurso-mapa]");
    if (m)
      m.addEventListener("click", () => {
        const eu = percurso;
        if (isMobile() && panel.dataset.state === "expanded") {
          setState("mini");
          // depois da folha descer (a transição é de 0,32 s)
          setTimeout(() => enquadrarPercurso(eu, true), 380);
        } else enquadrarPercurso(eu, true);
      });
    const b = target.querySelector("[data-cm-veic]");
    if (b)
      b.addEventListener("click", () => {
        const x = percurso && percurso.veiculo;
        if (!x || !map) return;
        if (isMobile() && panel.dataset.state === "expanded") setState("mini");
        map.flyTo({
          center: [x.lon, x.lat],
          zoom: Math.max(map.getZoom(), 15.5),
          offset: isMobile() ? [0, -window.innerHeight * 0.2] : [-180, 0],
          speed: 1.2,
          essential: true,
        });
      });
  }

  function ligarLigacoesPercurso(target) {
    target.querySelectorAll("[data-cmr-lig-img]").forEach((img) =>
      img.addEventListener(
        "error",
        function () {
          const b = this.closest(".cmr-lig");
          if (b) b.remove(); // sem logótipo não fica um círculo vazio para tocar
        },
        { once: true },
      ),
    );
    target.querySelectorAll("[data-cm-lig]").forEach((b) => {
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        const ts = Number(b.dataset.ts);
        // Uma chegada já passada não filtra nada.
        const fromTime =
          isFinite(ts) && ts > Date.now() + 60000 ? ts : undefined;
        const op = b.dataset.cmLig;
        if (op === "fertagus") {
          const alvo = normNome(b.dataset.estacao);
          const est = ((window.MAPA && window.MAPA.STATIONS) || []).find(
            (x) =>
              normNome(x.name) === alvo || normNome(x.apiName || "") === alvo,
          );
          if (est && window.MapaStation) {
            contarLigacao(op);
            comoLigacao(() => window.MapaStation.open(est, { fromTime }));
          }
          return;
        }
        const G = window.GtfsHorarios;
        if (!G) return;
        const opts = { fromTime, name: b.dataset.name, recenter: true };
        contarLigacao(op);
        comoLigacao(() => {
          if (b.dataset.stopid) G.openStop(op, b.dataset.stopid, opts);
          else
            G.open(
              { name: b.dataset.name },
              Object.assign({ operator: op }, opts),
            );
        });
      });
    });
  }

  const contarLigacao = (operador) =>
    window.LTEvento?.("ligacao_abrir", { operador });
  const comoLigacao = (fn) =>
    window.LTEvento ? window.LTEvento.de("ligacao", fn) : fn();

  function abrirPercurso(el) {
    if (!panel) return;
    window.LTEvento?.("operador_percurso_abrir", { operador: "cm" });
    const d = {
      pattern: el.dataset.pattern,
      trip: el.dataset.trip,
      seq: el.dataset.seq,
      stop: el.dataset.stop,
      sched: el.dataset.sched,
      est: el.dataset.est,
      hms: el.dataset.hms,
      veic: el.dataset.veic,
      line: el.dataset.line,
      headsign: el.dataset.headsign,
      cor: el.dataset.cor || "#FDB71A",
    };
    percurso = { d, estado: "a carregar", estadoAnterior: panel.dataset.state };
    // O painel fica só da carreira: sem o nome da paragem, as carreiras e o
    // resto do cabeçalho (ver estiloPercurso).
    panel.dataset.cmPercurso = "1";
    // Um percurso é longo: maximiza, e volta ao que estava ao sair.
    if (panel.dataset.state !== "expanded") setState("expanded");
    else updateBackdropForState();
    irAoTopo();
    desenharPercurso();
    const eu = percurso;
    Promise.all([
      // O padrão dá as paragens, o horário e o trajeto; o ETA, as seguintes
      // em tempo real. Basta um dos dois para haver percurso.
      carregarPadrao(d.pattern).catch((e) => ({ __erro: e })),
      carregarCatalogo(),
      carregarEta(d.trip),
    ]).then(([padrao, catalogo, eta]) => {
      if (percurso !== eu) return; // entretanto voltou atrás ou fechou
      const erro = padrao && padrao.__erro;
      if (erro && !(eta && eta.length)) {
        eu.estado = "erro";
        eu.erro =
          erro.status === 429
            ? "A Carris Metropolitana está a limitar pedidos. Tenta outra vez daqui a pouco."
            : "Não foi possível carregar o percurso.";
        desenharPercurso();
        return;
      }
      eu.padrao = erro ? null : padrao;
      eu.catalogo = catalogo;
      eu.eta = eta || [];
      eu.viagem = encontrarViagem(eu.padrao, d);
      eu.grupo = new Set(
        ((eu.viagem && eu.viagem.trip_ids) || []).map((x) => limparIdCM(x)),
      );
      if (d.trip) eu.grupo.add(limparIdCM(d.trip));
      eu.janela = janelaViagem(eu.viagem, d);
      eu.estado = "pronto";
      desenharPercurso();
      desenharNoMapa(eu);
      enquadrarPercurso(eu, false);
      // O trajeto exato (a forma) vem à parte; até lá, a linha liga as
      // paragens.
      if (eu.padrao && eu.padrao.shape_id)
        carregarForma(eu.padrao.shape_id).then((f) => {
          if (percurso !== eu || !f) return;
          eu.forma = f;
          desenharNoMapa(eu);
        });
      atualizarAoVivo(eu, false);
      agendarAoVivo(eu);
    });
  }

  // A viagem dentro do padrão. Com trip_id (só as que já estão a andar),
  // por ele; os ids vêm com códigos diferentes entre parênteses rectos nas
  // partidas ([0YAF4][LA77N]…) e no padrão ([XS3H8]…), por isso comparam-se
  // limpos. Sem trip_id, pela hora programada nesta paragem, num grupo de
  // viagens válido no dia de serviço da partida.
  function encontrarViagem(padrao, d) {
    const trips = (padrao && padrao.trips) || [];
    if (!trips.length) return null;
    if (d.trip) {
      const t = limparIdCM(d.trip);
      const v = trips.find((tr) =>
        (tr.trip_ids || []).some((x) => limparIdCM(x) === t),
      );
      if (v) return v;
    }
    if (!d.hms) return null;
    const seq = Number(d.seq);
    const naHora = (tr) =>
      (tr.schedule || []).some(
        (h) =>
          Number(h.stop_sequence) === seq &&
          (h.arrival_time === d.hms || h.arrival_time_24h === d.hms),
      );
    const dia = diaDeServico(d);
    return (
      trips.find(
        (tr) => naHora(tr) && (!dia || (tr.valid_on || []).includes(dia)),
      ) ||
      trips.find(naHora) ||
      null
    );
  }

  // AAAAMMDD do dia de serviço: a hora programada pode passar das 24:00
  // ("24:33:00" é 00:33 do dia seguinte, mas ainda do serviço de hoje).
  function diaDeServico(d) {
    const sched = Number(d.sched);
    const sgs = segundosDe(d.hms);
    if (!sched || sgs == null) return null;
    const meioDia = new Date((sched - sgs + 12 * 3600) * 1000);
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Lisbon",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .format(meioDia)
        .replace(/-/g, "");
    } catch (_) {
      return null;
    }
  }

  // Início e fim da viagem (unix), pelo horário e pela hora desta paragem.
  function janelaViagem(viagem, d) {
    const base = Number(d.sched) || Number(d.est) || 0;
    if (!viagem || !base) return null;
    const hs = (viagem.schedule || [])
      .map((h) => ({
        seq: Number(h.stop_sequence),
        s: segundosDe(h.arrival_time || h.arrival_time_24h),
      }))
      .filter((h) => h.s != null)
      .sort((x, y) => x.seq - y.seq);
    const aqui = hs.find((h) => h.seq === Number(d.seq));
    if (!hs.length || !aqui) return null;
    return {
      ini: base + (hs[0].s - aqui.s),
      fim: base + (hs[hs.length - 1].s - aqui.s),
    };
  }

  // ─── O AUTOCARRO E O TRAJETO NO MAPA ──────────────────────────────────
  // O /vehicles dá todos os veículos da Carris (~130 KB comprimido): só se
  // pede com um percurso aberto, de uma viagem a andar ou perto da hora
  // (15 min antes do início a 15 min depois do fim), de 20 em 20 s e nunca
  // com a app em segundo plano. O autocarro é o que vai numa das viagens do
  // grupo (os ids limpos).
  const VEICULOS_MS = 20_000;
  const SRC_FORMA = "cm-percurso-forma";
  const SRC_PARAGENS_P = "cm-percurso-paragens";
  const L_CASING = "cm-percurso-casing";
  const L_LINHA = "cm-percurso-linha";
  const L_PARAGENS_P = "cm-percurso-paragens";
  const L_SETAS = "cm-percurso-setas";
  const cacheFormas = new Map(); // shape_id → Promise<Feature|null>
  let veiculosPedido = null;
  let rodarLigado = false;
  let setaLigada = false;
  let veiculosDados = null;
  let veiculosT = 0;

  function carregarVeiculos() {
    if (veiculosDados && Date.now() - veiculosT < 8000)
      return Promise.resolve(veiculosDados);
    if (!veiculosPedido)
      veiculosPedido = fetch(`${CM_API_BASE}/vehicles`, {
        ...SEM_COOKIES,
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (Array.isArray(j)) {
            veiculosDados = j;
            veiculosT = Date.now();
            return j;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => {
          veiculosPedido = null;
        });
    return veiculosPedido;
  }

  // O shape_id vai COM o código entre parênteses rectos: sem ele, 404.
  function carregarForma(id) {
    if (!cacheFormas.has(id)) {
      const pr = fetch(`${CM_API_BASE}/shapes/${encodeURIComponent(id)}`, {
        ...SEM_COOKIES,
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const f = j && (Array.isArray(j) ? j[0] : j);
          const g = f && f.geojson;
          return g && g.geometry && g.geometry.coordinates ? g : null;
        })
        .catch(() => null);
      pr.then((f) => {
        if (!f) cacheFormas.delete(id); // uma falha não fica em cache
      });
      cacheFormas.set(id, pr);
    }
    return cacheFormas.get(id);
  }

  async function atualizarAoVivo(eu, comEta) {
    if (percurso !== eu || eu.estado !== "pronto") return;
    if (typeof document !== "undefined" && document.hidden) return;
    const agora = Date.now() / 1000;
    const j = eu.janela;
    // Sem mapa não se pedem os veículos todos só para uma frase.
    const perto =
      !!map &&
      (!!eu.d.trip || (j && agora > j.ini - 900 && agora < j.fim + 900));
    if (perto) {
      const lista = await carregarVeiculos();
      if (percurso !== eu) return;
      if (lista) {
        const v =
          lista.find(
            (x) => x && x.trip_id && eu.grupo.has(limparIdCM(x.trip_id)),
          ) || null;
        const novo = v && !eu.veiculo;
        eu.veiculo = v;
        if (v) eu.tripReal = v.trip_id;
        // O autocarro apareceu agora: o ETA da TML já se pode pedir.
        if (novo && !eu.d.trip) comEta = true;
      }
    }
    const trip = eu.d.trip || eu.tripReal;
    if (comEta && trip) {
      const eta = await carregarEta(trip);
      if (percurso !== eu) return;
      // Uma falha momentânea, ou a viagem a acabar, não apaga o que já se viu.
      if (eta && eta.length) eu.eta = eta;
    }
    atualizarVeiculoNoMapa(eu);
    desenharPercurso();
  }

  function agendarAoVivo(eu) {
    clearInterval(eu.timer);
    eu.timer = setInterval(() => {
      if (percurso !== eu) return clearInterval(eu.timer);
      atualizarAoVivo(eu, true);
    }, VEICULOS_MS);
  }

  function fonteMapa(id, dados) {
    const src = map.getSource(id);
    if (src) src.setData(dados);
    else map.addSource(id, { type: "geojson", data: dados });
  }

  // Trajeto (a forma; enquanto não chega, as paragens ligadas) e paragens do
  // padrão, por baixo das paragens da Carris que já estavam no mapa.
  function desenharNoMapa(eu) {
    if (!map || percurso !== eu) return;
    const cor = eu.d.cor;
    const cat = eu.catalogo || new Map();
    const caminho = ((eu.padrao && eu.padrao.path) || [])
      .slice()
      .sort((x, y) => x.stop_sequence - y.stop_sequence);
    const pts = [];
    for (const x of caminho) {
      const c = cat.get(String(x.stop_id));
      if (!c || !Array.isArray(c.c)) continue;
      pts.push({
        type: "Feature",
        properties: { aqui: String(x.stop_id) === String(eu.d.stop) ? 1 : 0 },
        geometry: { type: "Point", coordinates: [c.c[1], c.c[0]] },
      });
    }
    const linha =
      eu.forma ||
      (pts.length > 1
        ? {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: pts.map((p) => p.geometry.coordinates),
            },
          }
        : null);
    eu.linhaMapa = linha;
    const escuro = document.documentElement.classList.contains("dark");
    try {
      const antes = map.getLayer(LAYER_ID) ? LAYER_ID : undefined;
      fonteMapa(SRC_FORMA, {
        type: "FeatureCollection",
        features: linha ? [linha] : [],
      });
      fonteMapa(SRC_PARAGENS_P, { type: "FeatureCollection", features: pts });
      if (!map.getLayer(L_CASING))
        map.addLayer(
          {
            id: L_CASING,
            type: "line",
            source: SRC_FORMA,
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": escuro ? "#09090b" : "#ffffff",
              "line-width": [
                "interpolate",
                ["linear"],
                ["zoom"],
                10,
                4,
                16,
                10,
              ],
            },
          },
          antes,
        );
      if (!map.getLayer(L_LINHA))
        map.addLayer(
          {
            id: L_LINHA,
            type: "line",
            source: SRC_FORMA,
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": cor,
              "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 6],
            },
          },
          antes,
        );
      else map.setPaintProperty(L_LINHA, "line-color", cor);
      // Setas do sentido, ao longo do trajeto: uma a cada ~100–150 px de
      // ecrã (o MapLibre espaça-as sozinho; com mais zoom ficam mais longe
      // umas das outras em metros, nunca amontoadas).
      const seta = garantirSeta(cor);
      if (!map.getLayer(L_SETAS))
        map.addLayer(
          {
            id: L_SETAS,
            type: "symbol",
            source: SRC_FORMA,
            minzoom: 11,
            layout: {
              "symbol-placement": "line",
              "symbol-spacing": [
                "interpolate",
                ["linear"],
                ["zoom"],
                11,
                100,
                16,
                150,
              ],
              "icon-image": seta,
              "icon-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                11,
                0.85,
                16,
                1.25,
              ],
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
              "icon-rotation-alignment": "map",
              "icon-pitch-alignment": "map",
            },
          },
          antes,
        );
      else map.setLayoutProperty(L_SETAS, "icon-image", seta);
      const aqui = ["==", ["get", "aqui"], 1];
      if (!map.getLayer(L_PARAGENS_P))
        map.addLayer(
          {
            id: L_PARAGENS_P,
            type: "circle",
            source: SRC_PARAGENS_P,
            minzoom: 11,
            paint: {
              "circle-radius": ["case", aqui, 6, 3.5],
              "circle-color": escuro ? "#09090b" : "#ffffff",
              "circle-stroke-color": cor,
              "circle-stroke-width": ["case", aqui, 3, 2],
            },
          },
          antes,
        );
      else map.setPaintProperty(L_PARAGENS_P, "circle-stroke-color", cor);
    } catch (e) {
      console.warn("[CM] percurso no mapa:", e && e.message);
    }
  }

  // A seta: um "›" branco com contorno na cor da carreira, a apontar para a
  // direita (o MapLibre roda-a no sentido da linha, do início para o fim).
  // Uma imagem por cor; uma troca de estilo (tema, mapa preto) apaga-as e o
  // "styleimagemissing" volta a pô-las.
  const SETA_PREFIXO = "cm-seta-";
  function garantirSeta(cor) {
    const id = SETA_PREFIXO + String(cor).replace(/[^0-9a-z]/gi, "");
    if (!setaLigada) {
      setaLigada = true;
      map.on("styleimagemissing", (e) => {
        if (e && e.id && e.id.startsWith(SETA_PREFIXO) && percurso)
          garantirSeta(percurso.d.cor);
      });
    }
    try {
      if (map.hasImage(id)) return id;
      const N = 44; // 22 px com pixelRatio 2
      const c = document.createElement("canvas");
      c.width = c.height = N;
      const x = c.getContext("2d");
      x.lineCap = "round";
      x.lineJoin = "round";
      const traco = () => {
        x.beginPath();
        x.moveTo(15, 10);
        x.lineTo(28, 22);
        x.lineTo(15, 34);
        x.stroke();
      };
      x.strokeStyle = cor;
      x.lineWidth = 11;
      traco();
      x.strokeStyle = "#ffffff";
      x.lineWidth = 5;
      traco();
      map.addImage(id, x.getImageData(0, 0, N, N), { pixelRatio: 2 });
    } catch (e) {
      console.warn("[CM] seta:", e && e.message);
    }
    return id;
  }

  // Enquadra o trajeto no que fica do mapa à vista: no telemóvel, acima da
  // folha minimizada; no computador, ao lado do painel.
  function enquadrarPercurso(eu, animar) {
    if (!map || !eu || percurso !== eu || !eu.linhaMapa) return;
    const cs = eu.linhaMapa.geometry.coordinates;
    if (!cs || cs.length < 2) return;
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const [x, y] of cs) {
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
    }
    const W = window.innerWidth;
    const H = window.innerHeight;
    const pad = { top: 70, bottom: 50, left: 40, right: 40 };
    if (isMobile()) {
      // Com a folha em baixo, acima dela (medida); aberta, tapa quase tudo e
      // conta-se com a altura que terá quando se baixar.
      const topo =
        panel && panel.dataset.state === "mini"
          ? panel.getBoundingClientRect().top
          : H * 0.58;
      pad.bottom = Math.round(Math.max(H * 0.25, H - topo + 24));
      pad.top = Math.min(pad.top, Math.max(16, topo - pad.bottom));
    } else if (panel) {
      const r = panel.getBoundingClientRect();
      if (r.left > W / 2) pad.right = Math.round(W - r.left + 40);
      else pad.left = Math.round(r.right + 40);
    }
    try {
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        {
          padding: pad,
          maxZoom: 16,
          duration: animar ? 900 : 700,
          essential: true,
        },
      );
    } catch (_) {}
  }

  const SVG_AUTOCARRO =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>';

  // O autocarro: disco da cor da carreira e uma seta à volta no rumo dele.
  function atualizarVeiculoNoMapa(eu) {
    const v = eu.veiculo;
    const ok = v && map && isFinite(Number(v.lat)) && isFinite(Number(v.lon));
    if (!ok) {
      if (eu.marcador) eu.marcador.remove();
      eu.marcador = null;
      return;
    }
    const ll = [Number(v.lon), Number(v.lat)];
    // O mapa pode rodar: a seta conta o rumo a partir do norte do ecrã.
    if (!rodarLigado) {
      rodarLigado = true;
      map.on("rotate", () => {
        if (percurso && percurso.marcador) atualizarVeiculoNoMapa(percurso);
      });
    }
    if (!eu.marcador) {
      const el = document.createElement("div");
      el.className = "cm-veic";
      el.style.setProperty("--cmv", eu.d.cor);
      el.style.color = corTexto(eu.d.cor, "#fff");
      el.innerHTML = `<span class="cm-veic-seta"></span><span class="cm-veic-disco">${SVG_AUTOCARRO}</span>`;
      el.setAttribute("aria-label", `Autocarro da carreira ${eu.d.line}`);
      eu.marcador = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat(ll)
        .addTo(map);
    } else eu.marcador.setLngLat(ll);
    const el = eu.marcador.getElement();
    const seta = el.querySelector(".cm-veic-seta");
    const rumo = Number(v.bearing);
    if (seta) {
      seta.style.display = isFinite(rumo) ? "" : "none";
      seta.style.transform = `rotate(${(rumo || 0) - map.getBearing()}deg)`;
    }
    el.classList.toggle("is-velho", Date.now() - Number(v.timestamp) > 120_000);
  }

  function limparMapaPercurso(eu) {
    if (eu && eu.marcador) {
      eu.marcador.remove();
      eu.marcador = null;
    }
    if (!map) return;
    try {
      for (const id of [L_PARAGENS_P, L_SETAS, L_LINHA, L_CASING])
        if (map.getLayer(id)) map.removeLayer(id);
      for (const id of [SRC_PARAGENS_P, SRC_FORMA])
        if (map.getSource(id)) map.removeSource(id);
    } catch (_) {}
  }

  // ─── TEMPO REAL DA VIAGEM (TML) ────────────────────────────────────────
  // O ETA por viagem só traz as paragens por onde o autocarro ainda não
  // passou, cada uma com a hora prevista. O endereço leva o trip_id com os
  // "|" codificados e os "[ ]" em claro, como o próprio exemplo da TML.
  const TML_ETA_BASE =
    "https://go.tmlmobilidade.pt/hub/api/v1/0XJC9/eta/by-trip/";

  function urlEta(trip) {
    return (
      TML_ETA_BASE +
      encodeURIComponent(trip).replace(/%5B/gi, "[").replace(/%5D/gi, "]")
    );
  }

  // null = não se sabe (erro, rede); [] = a TML não tem previsões desta viagem.
  async function carregarEta(trip) {
    if (!trip) return null;
    try {
      const r = await fetch(urlEta(trip), {
        ...SEM_COOKIES,
        cache: "no-store",
      });
      if (!r.ok) return null;
      const j = await r.json();
      const lista = Array.isArray(j)
        ? j
        : j && Array.isArray(j.data)
          ? j.data
          : null;
      if (!lista) return null;
      return lista.filter(
        (e) =>
          e &&
          e.stop_id != null &&
          isFinite(Number(e.stop_sequence)) &&
          (!e.trip_id || e.trip_id === trip),
      );
    } catch (_) {
      return null;
    }
  }

  // Fechar, voltar atrás, abrir outra paragem: o percurso sai, e o relógio
  // dele, e o trajeto e o autocarro do mapa.
  function pararPercurso() {
    if (percurso && percurso.timer) clearInterval(percurso.timer);
    limparMapaPercurso(percurso);
    percurso = null;
    if (panel) delete panel.dataset.cmPercurso;
  }

  function fecharPercurso() {
    if (!percurso) return;
    const antes = percurso.estadoAnterior;
    pararPercurso();
    const titulo = panel && panel.querySelector("[data-cm-lista-titulo]");
    if (titulo) titulo.textContent = "Próximas Partidas";
    if (antes && antes !== panel.dataset.state) setState(antes);
    else updateBackdropForState();
    irAoTopo();
    if (hub) hubDesenharLista();
    else renderArrivals();
  }

  function irAoTopo() {
    const sc = panel && panel.querySelector("[data-cm-scroll]");
    if (sc) sc.scrollTop = 0;
  }

  // Liga as linhas de partida ao percurso (clique e teclado).
  function ligarPercursos(target) {
    target.querySelectorAll("[data-cm-percurso]").forEach((el) => {
      el.addEventListener("click", () => abrirPercurso(el));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          abrirPercurso(el);
        }
      });
    });
  }

  window.MapaCM = {
    init,
    open,
    close,
    isOpen,
    getStops,
    openEstacao,
    prepararSemMapa,
    recuar,
    paragensDaEstacao,
    _hub: () => hub,
    _percurso: () => percurso,
  };
})();
