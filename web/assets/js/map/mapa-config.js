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

    prepararModulosAPedido();
  }

  // ─── MÓDULOS A PEDIDO ────────────────────────────────────────────────
  // Os horários do Metro, MTS e CP (mapa-gtfs-horarios.js) e a Carris
  // (mapa-cm.js) não fazem falta para desenhar a Fertagus. Como <script defer>
  // no mapa.html, o mapa só arrancava depois de os descarregar (~45 KB
  // comprimidos). Em vez deles fica aqui um substituto de cada um, com a mesma
  // forma: as consultas respondem como os verdadeiros antes de terem dados
  // (fechado, sem paragens, sem ligações); o resto descarrega o módulo e
  // passa-lhe a chamada. Ao carregar, o módulo põe-se no window (no lugar do
  // substituto) e avisa com o evento "lt:modulo" — o mapa-selecao.js volta a
  // ligar-se a ele.
  // Sem nada pedido antes, descarregam quando o portão do arranque abre
  // (LTArranque, mapa-render.js): a Carris pelo init() do mapa.js, os
  // horários pelos selos da CP (se a camada estiver ligada) ou pelo primeiro
  // toque que precise deles.
  function prepararModulosAPedido() {
    const pedidos = {};
    function carregar(src, nome, aoCarregar) {
      if (!pedidos[src]) {
        pedidos[src] = new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = src;
          s.async = true;
          s.onload = () => {
            const real = window[nome];
            if (!real || real._substituto) {
              reject(new Error(src + " carregado sem window." + nome));
              return;
            }
            if (aoCarregar) {
              try {
                aoCarregar(real);
              } catch (e) {
                console.error("[Mapa]", nome, e);
              }
            }
            window.dispatchEvent(
              new CustomEvent("lt:modulo", { detail: nome }),
            );
            resolve(real);
          };
          s.onerror = () => {
            delete pedidos[src]; // um toque seguinte tenta outra vez
            s.remove();
            reject(new Error("falhou " + src));
          };
          document.head.appendChild(s);
        });
      }
      return pedidos[src];
    }

    // consultas: respondem já (valor por omissão). acoes: carregam e passam a
    // chamada (sem resposta). promessas: carregam e devolvem a do verdadeiro.
    function substituto(nome, carregarEste, def) {
      if (window[nome]) return;
      const sub = { _substituto: true };
      for (const k in def.consultas || {}) sub[k] = def.consultas[k];
      for (const k of def.acoes || []) {
        sub[k] = function () {
          const args = arguments;
          carregarEste()
            .then((real) => real[k].apply(real, args))
            .catch((e) => console.warn("[Mapa]", nome + "." + k, e.message));
        };
      }
      for (const k of def.promessas || []) {
        sub[k] = function () {
          const args = arguments;
          return carregarEste().then((real) => real[k].apply(real, args));
        };
      }
      window[nome] = sub;
    }

    const nada = () => {};
    const vazio = () => [];

    const GTFS_SRC = "/assets/js/map/mapa-gtfs-horarios.js";
    const gtfs = () => carregar(GTFS_SRC, "GtfsHorarios");
    substituto("GtfsHorarios", gtfs, {
      consultas: {
        isOpen: () => false,
        operator: () => null,
        close: nada,
        refresh: nada,
        interchangesFor: vazio,
        cpStationFor: () => null,
      },
      acoes: ["open", "openStop", "audit"],
      promessas: ["sharedFertagusCp", "loadLigacoes"],
    });
    // Os aliases antigos (mapa-mts.js, mapa-search-motor.js): o módulo
    // verdadeiro também os substitui ao carregar.
    for (const alias of ["MtsHorarios", "MlHorarios"]) {
      substituto(alias, () => gtfs().then(() => window[alias]), {
        consultas: {
          isOpen: () => false,
          operator: () => null,
          close: nada,
          refresh: nada,
        },
        acoes: ["open"],
      });
    }

    // A Carris: o init(map) do mapa.js fica guardado e é o próprio módulo que
    // o corre ao carregar, antes de qualquer outra chamada (o open precisa do
    // mapa). O descarregar espera pelo portão do arranque, como o init já
    // esperava.
    const CM_SRC = "/assets/js/map/mapa-cm.js";
    let cmMapa = null;
    const cm = () =>
      carregar(CM_SRC, "MapaCM", (real) => {
        if (cmMapa) real.init(cmMapa);
      });
    substituto("MapaCM", cm, {
      consultas: {
        isOpen: () => false,
        close: nada,
        getStops: vazio,
        paragensDaEstacao: vazio,
        _hub: () => null,
        _percurso: () => null,
        init: (map) => {
          if (!map) return;
          cmMapa = map;
          const ir = () => cm().catch((e) => console.warn("[Mapa]", e.message));
          if (window.LTArranque) window.LTArranque.depois(ir);
          else ir();
        },
      },
      acoes: ["open", "openEstacao"],
    });

    // O tour do mapa (mapa-tour.js): convite na primeira visita, os passos e
    // as dicas na primeira vez de cada função. Descarrega depois do portão do
    // arranque enquanto houver alguma coisa por mostrar (completo = tour
    // respondido e todas as dicas vistas); depois disso, só quando se pede
    // ("Ver o tour do mapa" na legenda, ou /mapa?tour=1 do menu).
    const TOUR_SRC = "/assets/js/map/mapa-tour.js";
    const tour = () => carregar(TOUR_SRC, "MapaTour");
    substituto("MapaTour", tour, {
      consultas: { ativo: () => false, parar: nada },
      acoes: ["iniciar"],
    });
    const precisaTour = () => {
      if (/[?&]tour\b/.test(window.location.search)) return true;
      try {
        const e = JSON.parse(localStorage.getItem("lt_tour_mapa") || "null");
        return !(e && e.completo);
      } catch (_) {
        return true;
      }
    };
    const irTour = () => {
      if (precisaTour()) tour().catch((e) => console.warn("[Mapa]", e.message));
    };
    const agendarTour = () =>
      window.LTArranque ? window.LTArranque.depois(irTour) : irTour();
    if (document.readyState === "complete") agendarTour();
    else window.addEventListener("load", agendarTour, { once: true });
  }
})();
