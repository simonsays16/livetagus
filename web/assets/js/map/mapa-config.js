/**
 * mapa-config.js
 * Configuração global da página de mapa ao vivo dos comboios Fertagus.
 */

(function () {
  "use strict";

  // Os workers do MapLibre (que preparam os tiles e o GeoJSON) demoram a
  // arrancar. O prewarm cria-os já, enquanto os outros scripts do mapa
  // carregam, em vez de só no new Map() do mapa.js. O mapa usa os mesmos.
  if (window.maplibregl && typeof window.maplibregl.prewarm === "function") {
    try {
      window.maplibregl.prewarm();
    } catch (_) {}
  }

  const MAPA = {
    // ─── API ───────────────────────────────────────────────────────────
    // Endereços e chave da API v2 em /assets/js/shared/api-v2.js (LTApi):
    // posições (vehicle-positions), viagens (trip/:id) e avisos (/v2/alerts).

    // ─── AVISOS / MANUTENÇÃO ───────────────────────────────────────────
    HORARIOS_URL: "./horarios",
    ALERTS_REFRESH_MS: 30_000, // e sempre que o painel de avisos abre

    // ─── INTERVALOS ────────────────────────────────────────────────────
    API_REFRESH_MS: 15_000,
    POSITION_UPDATE_MS: 5_000,
    LIVE_REFRESH_MS: 5_000, // poll das posições (v2 vehicle-positions)
    // Duração da animação do ponto. Propositadamente MAIOR que POSITION_UPDATE_MS
    // para o comboio estar sempre em movimento (nunca chega ao alvo e "para"
    // à espera do próximo). Trade-off: ligeiro atraso visual (~2 s), invisível.
    TRAIN_GLIDE_MS: 7_500,
    BOARDING_MS: 30_000,
    BOARDING_HEAD_MS: 30_000,
    BOARDING_TAIL_MS: 20_000,

    // Estações que NUNCA acumulam tempo de embarque inicial: são origens
    // de linha (mesmo Coina, que serve como origem dos comboios curtos).
    INITIAL_STATION_KEYS: new Set([
      "setubal",
      "coina",
      "roma_areeiro",
      "corroios",
    ]),

    // ─── MAPA ──────────────────────────────────────────────────────────
    CENTER: [-9.05, 38.65],
    ZOOM: 10,
    MIN_ZOOM: 6,
    MAX_ZOOM: 17,
    ZOOM_DETAIL_CUTOFF: 15,
    ROUTE_FOCUS_MAX_ZOOM: 13.5,
    ROUTE_FOCUS_DURATION_MS: 900,

    MAX_BOUNDS: [
      [-10.0, 36.7], // sudoeste (abaixo de Sagres)
      [-6.0, 42.3], // nordeste (acima de Melgaço)
    ],

    // ─── BASEMAP (mapa-tema.js) ────────────────────────────────────────
    // Estilos próprios (data/map/claro.json e escuro.json) sobre os tiles
    // vetoriais da OpenFreeMap. Se a OpenFreeMap falhar, o mapa volta ao
    // raster do OpenStreetMap.
    BASEMAP: {
      estilos: {
        light: "/data/map/claro.json",
        dark: "/data/map/escuro.json",
      },
      glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
      raster: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    },

    // ─── PATHS DOS JSON ────────────────────────────────────────────────
    STOPS_JSON: "/data/json/stops_ft.json",
    LINE_JSON: "./data/geojson/fertagus_line.geojson",
    LISBOA_JSON: "./data/json/fertagus_sentido_lisboa.json",
    MARGEM_JSON: "./data/json/fertagus_sentido_margem.json",
    HOLIDAYS_JSON: "./data/json/feriados.json",
    CHANGES_JSON: "/data/json/changes.json",

    // ─── PARTILHA (Web Share API + fallback) ───────────────────────────
    SHARE: {
      title: "Mapa ao Vivo · LiveTagus",
      text: "Vê os comboios Fertagus em tempo real no mapa LiveTagus.",
      urlFallback: "https://livetagus.pt/mapa",
      toastDurationMs: 2400,
    },

    // ─── ESTAÇÕES ──────────────────────────────────────────────────────
    // Ordem geográfica Sul → Norte (mesma ordem que na BD).
    STATIONS: [
      {
        key: "setubal",
        name: "Setúbal",
        apiName: "SETÚBAL",
        apiId: 9468122,
        lat: 38.530545,
        lng: -8.884972,
      },
      {
        key: "palmela",
        name: "Palmela",
        apiName: "PALMELA",
        apiId: 9468098,
        lat: 38.571879,
        lng: -8.872821,
      },
      {
        key: "venda_do_alcaide",
        name: "Venda do Alcaide",
        apiName: "VENDA DO ALCAIDE",
        apiId: 9468049,
        lat: 38.605728,
        lng: -8.88824,
      },
      {
        key: "pinhal_novo",
        name: "Pinhal Novo",
        apiName: "PINHAL NOVO",
        apiId: 9468007,
        lat: 38.62997,
        lng: -8.914071,
      },
      {
        key: "penalva",
        name: "Penalva",
        apiName: "PENALVA",
        apiId: 9417095,
        lat: 38.589686,
        lng: -8.995725,
      },
      {
        key: "coina",
        name: "Coina",
        apiName: "COINA",
        apiId: 9417236,
        lat: 38.584603,
        lng: -9.051508,
      },
      {
        key: "fogueteiro",
        name: "Fogueteiro",
        apiName: "FOGUETEIRO",
        apiId: 9417186,
        lat: 38.609899,
        lng: -9.101557,
      },
      {
        key: "foros_de_amora",
        name: "Foros de Amora",
        apiName: "FOROS DE AMORA",
        apiId: 9417152,
        lat: 38.620999,
        lng: -9.129374,
      },
      {
        key: "corroios",
        name: "Corroios",
        apiName: "CORROIOS",
        apiId: 9417137,
        lat: 38.636381,
        lng: -9.15157,
      },
      {
        key: "pragal",
        name: "Pragal",
        apiName: "PRAGAL",
        apiId: 9417087,
        lat: 38.666059,
        lng: -9.179832,
      },
      {
        key: "campolide",
        name: "Campolide",
        apiName: "CAMPOLIDE",
        apiId: 9467033,
        lat: 38.730875,
        lng: -9.169276,
      },
      {
        key: "sete_rios",
        name: "Sete Rios",
        apiName: "SETE RIOS",
        apiId: 9466076,
        lat: 38.740051,
        lng: -9.16695,
      },
      {
        key: "entrecampos",
        name: "Entrecampos",
        apiName: "ENTRECAMPOS",
        apiId: 9466050,
        lat: 38.74454,
        lng: -9.148613,
      },
      {
        key: "roma_areeiro",
        name: "Roma-Areeiro",
        apiName: "ROMA-AREEIRO",
        apiId: 9466035,
        lat: 38.745724,
        lng: -9.134831,
      },
    ],

    // ─── CORES DO ESTADO ───────────────────────────────────────────────
    STATUS_COLORS: {
      green: "#10b981",
      yellow: "#f59e0b",
      orange: "#f97316",
      red: "#ef4444",
      gray: "#71717a",
    },

    OCCUPANCY_COLORS: {
      empty: "#3b82f6",
      low: "#10b981",
      medium: "#eab308",
      high: "#ef4444",
      default: "#3b82f6",
      offline: "#71717a",
      empty_bg: "#d4d4d8",
      empty_bg_dark: "#3f3f46",
    },
  };

  // ─── LOOKUPS ─────────────────────────────────────────────────────────
  MAPA.STATION_BY_API_NAME = Object.fromEntries(
    MAPA.STATIONS.map((s) => [s.apiName, s]),
  );
  MAPA.STATION_BY_API_ID = Object.fromEntries(
    MAPA.STATIONS.map((s) => [s.apiId, s]),
  );
  MAPA.STATION_BY_KEY = Object.fromEntries(
    MAPA.STATIONS.map((s) => [s.key, s]),
  );
  MAPA.STATION_ORDER = MAPA.STATIONS.map((s) => s.key);

  MAPA.resolveStationByApiName = function (rawName) {
    if (!rawName) return null;
    const upper = String(rawName).toUpperCase();
    if (MAPA.STATION_BY_API_NAME[upper]) return MAPA.STATION_BY_API_NAME[upper];
    const norm = upper.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    for (const s of MAPA.STATIONS) {
      const sNorm = s.apiName.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (sNorm === norm) return s;
    }
    return null;
  };

  MAPA.resolveStationByApiId = function (apiId) {
    if (apiId == null) return null;
    if (MAPA.STATION_BY_API_ID[apiId]) return MAPA.STATION_BY_API_ID[apiId];
    const str = String(apiId);
    for (const s of MAPA.STATIONS) {
      if (String(s.apiId) === str) return s;
    }
    return null;
  };

  if (typeof window !== "undefined") {
    window.MAPA = MAPA;

    // Ligações intermodais (data/json/ligacoes_atualizado.json): UM pedido
    // para todos os módulos do mapa. O mapa-cm, o mapa-gtfs-horarios, o
    // partidas, o detalhes-comboio e o menu pediam-no cada um à sua maneira, e
    // o mapa-cm com cache "no-store" — por isso o ficheiro vinha da rede duas
    // vezes. "no-cache" revalida no servidor (304 se não mudou): continua
    // sempre fresco, como o no-store garantia. Os dados são só lidos, nunca
    // alterados, por isso podem ser partilhados. Nas páginas sem este ficheiro
    // cada módulo continua a pedir o seu.
    if (!window.LTLigacoes) {
      let pedido = null;
      window.LTLigacoes = function () {
        if (!pedido) {
          pedido = fetch("/data/json/ligacoes_atualizado.json", {
            cache: "no-cache",
          })
            .then((r) => {
              if (!r.ok) throw new Error("HTTP " + r.status);
              return r.json();
            })
            .catch((e) => {
              pedido = null; // a próxima chamada tenta outra vez
              throw e;
            });
        }
        return pedido;
      };
    }
  }
})();
