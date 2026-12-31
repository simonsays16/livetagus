/**
 * partidas.js  ·  LiveTagus
 * ─────────────────────────────────────────────────────────────────────────────
 * Vista PARTILHADA de partidas por estação. É usada em DOIS sítios:
 *   • Página de estação  (/estacao/{slug})  → estacao.js monta-a no separador Fertagus.
 *   • Modal do mapa       (/mapa)            → mapa-station.js monta-a no painel.
 *
 * Centralizar aqui significa: um único sítio para mexer no visual / debug das
 * partidas, em vez de manter duas implementações.
 *
 * Dados:
 *   • Fonte primária: endpoint magro  GET /estacao/{apiId}  (partidas ao vivo já
 *     separadas por sentido, 1 nó por comboio, futureTrains só com estado).
 *   • Enriquecimento/timetable: horários JSON locais (programados futuros) — para
 *     cobrir comboios ainda fora da janela ao vivo do motor. Estado dos
 *     programados vem de futureTrains (SUPRIMIDO/Realizado/…).
 *   • Fallback total: se o endpoint falha (IP down / API down / offline) usa só os
 *     JSON locais. Tudo cacheado pelo Service Worker → funciona offline.
 *
 * Clique num comboio → opts.onOpenTrain(dep). Quem monta abre o painel de
 * detalhes partilhado (detalhes-comboio.js); o comboio para o painel vem de
 * Partidas.loadTrain(dep), que resolve o percurso:
 *   • ao vivo ou extra → GET /fertagus (NodesPassagemComboio reais);
 *   • normal           → construído a partir dos JSON de horários.
 *
 * Edge cases preparados: manutenção, IP offline, API LiveTagus offline, modo
 * offline do browser, trajetos anormais (comboio não para aqui), sem partidas.
 *
 * Auto-contido: injeta o próprio CSS (.ltp-*) (não depende do CSS da página
 * nem de DOM específico). Mobile-first, iOS+Android.
 */

(function () {
  "use strict";
  if (window.Partidas) return; // idempotente

  // ═══ CONFIG ═══════════════════════════════════════════════════════════════
  // Pedidos à API v2 através do window.LTApi (shared/api-v2.js):
  //   /v2/fertagus/stop/{id}  partidas da estação (convertidas para o formato
  //                           do antigo /estacao/{id});
  //   /v2/fertagus/trip/{id}  percurso de um comboio ao vivo ou extra;
  //   /v2/alerts              avisos (o mesmo payload do antigo /avisos).
  const api = () => window.LTApi || null;

  const PATH_LISBOA = "/data/json/fertagus_sentido_lisboa.json";
  const PATH_MARGEM = "/data/json/fertagus_sentido_margem.json";
  const PATH_HOLIDAYS = "/data/json/feriados.json";
  const PATH_CHANGES = "/data/json/changes.json";

  const MAX_LIST = 40; // limite do que se MOSTRA (ambos os sentidos juntos)
  // O modelo guarda mais do que se mostra. Com um filtro "a partir das XX:XX"
  // activo, as primeiras 40 do dia podem ser todas anteriores a essa hora e a
  // lista sairia vazia — o corte tem de ser feito DEPOIS de filtrar.
  const MAX_MODEL = 160;
  // Margem de transbordo, em minutos. A zero mostra as partidas a partir da
  // hora de chegada, à letra. Qualquer valor acima disso é um palpite sobre
  // quanto tempo se leva a mudar de cais, e varia de estação para estação.
  const TRANSFER_MARGIN_MIN = 0;

  // ═══ ESTAÇÕES (Sul → Norte) ════════════════════════════════════════════════
  const STATIONS = [
    { key: "setubal", name: "Setúbal", apiName: "SETÚBAL", apiId: 9468122 },
    { key: "palmela", name: "Palmela", apiName: "PALMELA", apiId: 9468098 },
    {
      key: "venda_do_alcaide",
      name: "Venda do Alcaide",
      apiName: "VENDA DO ALCAIDE",
      apiId: 9468049,
    },
    {
      key: "pinhal_novo",
      name: "Pinhal Novo",
      apiName: "PINHAL NOVO",
      apiId: 9468007,
    },
    { key: "penalva", name: "Penalva", apiName: "PENALVA", apiId: 9417095 },
    { key: "coina", name: "Coina", apiName: "COINA", apiId: 9417236 },
    {
      key: "fogueteiro",
      name: "Fogueteiro",
      apiName: "FOGUETEIRO",
      apiId: 9417186,
    },
    {
      key: "foros_de_amora",
      name: "Foros de Amora",
      apiName: "FOROS DE AMORA",
      apiId: 9417152,
    },
    { key: "corroios", name: "Corroios", apiName: "CORROIOS", apiId: 9417137 },
    { key: "pragal", name: "Pragal", apiName: "PRAGAL", apiId: 9417087 },
    {
      key: "campolide",
      name: "Campolide",
      apiName: "CAMPOLIDE",
      apiId: 9467033,
    },
    {
      key: "sete_rios",
      name: "Sete Rios",
      apiName: "SETE RIOS",
      apiId: 9466076,
    },
    {
      key: "entrecampos",
      name: "Entrecampos",
      apiName: "ENTRECAMPOS",
      apiId: 9466050,
    },
    {
      key: "roma_areeiro",
      name: "Roma-Areeiro",
      apiName: "ROMA-AREEIRO",
      apiId: 9466035,
    },
  ];
  const ORDER_KEYS = STATIONS.map((s) => s.key);
  const BY_KEY = Object.fromEntries(STATIONS.map((s) => [s.key, s]));
  const BY_API_ID = Object.fromEntries(
    STATIONS.map((s) => [String(s.apiId), s]),
  );

  // ── DESTINOS ──────────────────────────────────────────────────────────────
  // O sentido deixou de ser "Lisboa / Margem" e passou a ser o destino real:
  // Lisboa, Coina e Setúbal. A linha tem dois términos a sul, e a maioria dos
  // comboios fica em Coina — dizer só "margem" escondia essa diferença, que é
  // exactamente a que faz alguém perder ou não perder o comboio.
  //
  // As STATIONS estão ordenadas de Setúbal (0) a Roma-Areeiro (13), por isso a
  // posição na linha diz tudo o que é preciso.
  const COINA_IDX = 5; // ORDER_KEYS: setubal, palmela, venda_do_alcaide, pinhal_novo, penalva, coina, …

  // "lisboa" | "setubal" | "coina" | "margem" (retorno curto antes de Coina)
  function destGroup(dep) {
    if (!dep) return null;
    if (dep.direction !== "margem") return "lisboa";
    const st = resolveStationByName(dep.destino);
    const i = st ? ORDER_KEYS.indexOf(st.key) : -1;
    if (i < 0) return "margem";
    if (i === COINA_IDX) return "coina";
    return i < COINA_IDX ? "setubal" : "margem";
  }

  // ── LIGAÇÕES NAS ESTAÇÕES ────────────────────────────────────────────────
  // Tipos de ligação de cada estação (metro, cm, cp, mts, …), para o painel de
  // detalhes partilhado. Vem do mesmo ficheiro que o mapa usa.
  const LIGACOES_JSON = "/data/json/ligacoes_atualizado.json";
  let ligacoesPorEstacao = null; // Map(chaveEstacao → ["metro","cm",…])
  let ligacoesPromise = null;

  function loadLigacoes() {
    if (ligacoesPorEstacao) return Promise.resolve(ligacoesPorEstacao);
    if (ligacoesPromise) return ligacoesPromise;
    // No mapa, o pedido é partilhado com os outros módulos (mapa-config.js).
    ligacoesPromise = (
      window.LTLigacoes
        ? window.LTLigacoes()
        : fetch(LIGACOES_JSON).then((r) => (r.ok ? r.json() : null))
    )
      .then((data) => {
        const m = new Map();
        for (const id in data || {}) {
          const e = data[id];
          if (!e || !e.name || !e.ligacoes) continue;
          const st = resolveStationByName(e.name);
          if (!st) continue;
          m.set(
            st.key,
            Object.keys(e.ligacoes).filter((t) => (e.ligacoes[t] || []).length),
          );
        }
        ligacoesPorEstacao = m;
        return m;
      })
      .catch((err) => {
        console.warn("[Partidas] ligações indisponíveis:", err && err.message);
        ligacoesPorEstacao = new Map();
        return ligacoesPorEstacao;
      });
    return ligacoesPromise;
  }

  function resolveStationByApiId(id) {
    return BY_API_ID[String(id)] || null;
  }
  function resolveStationByApiName(name) {
    if (!name) return null;
    const up = String(name).toUpperCase().replace(/-A$/, "").trim();
    let m = STATIONS.find((s) => s.apiName === up);
    if (m) return m;
    const norm = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return STATIONS.find((s) => norm(s.apiName) === norm(up)) || null;
  }
  function resolveStationByName(name) {
    if (!name) return null;
    const norm = (x) =>
      String(x || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
    const n = norm(name);
    let m = STATIONS.find((s) => norm(s.name) === n);
    if (m) return m;
    return (
      STATIONS.find(
        (s) => norm(s.name).includes(n) || n.includes(norm(s.name)),
      ) || null
    );
  }
  function listStations() {
    return STATIONS.map((s) => ({ id: s.apiId, key: s.key, name: s.name }));
  }

  // ═══ HELPERS ═══════════════════════════════════════════════════════════════
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Parser com semântica de dia operacional Fertagus (05h00 → 02h30).
  function parseTimeHHMMSS(timeStr, now) {
    if (!timeStr || typeof timeStr !== "string") return null;
    if (timeStr.startsWith("HH")) return null;
    const parts = timeStr.split(":");
    if (parts.length < 2) return null;
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const s = parts[2] ? parseInt(parts[2], 10) : 0;
    if (isNaN(h) || isNaN(m)) return null;
    const ref = now instanceof Date ? new Date(now) : new Date();
    const d = new Date(ref);
    d.setHours(h, m, s, 0);
    const nowH = ref.getHours();
    if (nowH < 5 && h >= 18) d.setDate(d.getDate() - 1);
    else if (nowH >= 5 && h < 5) d.setDate(d.getDate() + 1);
    else if (nowH >= 18 && h < 16) d.setDate(d.getDate() + 1);
    return d;
  }
  function nodeTimeStr(node) {
    if (!node) return null;
    const prev = (node.HoraPrevista || "").substring(0, 5);
    const prog = (node.HoraProgramada || "").substring(0, 5);
    if (prev && !prev.startsWith("HH")) return prev;
    if (prog && !prog.startsWith("HH")) return prog;
    return null;
  }
  function nodeTs(node) {
    if (!node) return Infinity;
    const d =
      parseTimeHHMMSS(node.HoraPrevista) ||
      parseTimeHHMMSS(node.HoraProgramada);
    return d ? d.getTime() : Infinity;
  }
  function nodeDelayMin(node) {
    if (!node) return null;
    if (node.ComboioPassou && typeof node.AtrasoReal === "number") {
      return Math.floor(node.AtrasoReal / 60);
    }
    const prog = parseTimeHHMMSS(node.HoraProgramada);
    const prev = parseTimeHHMMSS(node.HoraPrevista);
    if (!prog || !prev) return null;
    return Math.floor((prev.getTime() - prog.getTime()) / 60000);
  }
  function getOperationalDateIso() {
    const d = new Date();
    if (d.getHours() < 5) d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
  }
  // Dia de serviço (05:00 → 04:59) a seguir a este.
  function diaSeguinteIso(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const x = new Date(y, m - 1, d + 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  }
  // "HH:MM" de um dia de serviço → ms. 00:00–04:59 é já o dia civil seguinte.
  function horaNoDia(iso, hhmm) {
    const p = String(hhmm || "").split(":");
    const h = parseInt(p[0], 10);
    const min = parseInt(p[1], 10);
    if (isNaN(h) || isNaN(min)) return null;
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d + (h < 5 ? 1 : 0), h, min).getTime();
  }
  function isOperationalSpecialDay(ts, holidays) {
    const d = new Date(ts);
    const h = d.getHours();
    const m = d.getMinutes();
    if (h < 2 || (h === 2 && m < 30)) d.setDate(d.getDate() - 1);
    const day = d.getDay();
    if (day === 0 || day === 6) return true;
    const y = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return !!(holidays && holidays[`${y}-${mm}-${dd}`]);
  }

  // ═══ DADOS ESTÁTICOS (cache de módulo) ══════════════════════════════════════
  const staticCache = {
    lisboa: null,
    margem: null,
    holidays: null,
    changes: null,
    loaded: false,
  };
  async function loadJson(path) {
    try {
      const r = await fetch(path);
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    }
  }
  async function ensureStatic() {
    if (staticCache.loaded) return staticCache;
    const [l, m, h, c] = await Promise.all([
      loadJson(PATH_LISBOA),
      loadJson(PATH_MARGEM),
      loadJson(PATH_HOLIDAYS),
      loadJson(PATH_CHANGES),
    ]);
    staticCache.lisboa = l;
    staticCache.margem = m;
    staticCache.holidays = h || {};
    staticCache.changes = c || { changes: [] };
    staticCache.loaded = true;
    return staticCache;
  }
  function getActiveChange(diaIso) {
    const today = diaIso || getOperationalDateIso();
    const list = (staticCache.changes && staticCache.changes.changes) || [];
    return (
      list.find((c) => {
        const dates = c.targetDates || [];
        if (dates.length === 0) return false;
        if (dates.length === 1) return today === dates[0];
        return today >= dates[0] && today <= dates[dates.length - 1];
      }) || null
    );
  }
  function findTripById(id) {
    const all = [
      ...((staticCache.lisboa && staticCache.lisboa.trips) || []),
      ...((staticCache.margem && staticCache.margem.trips) || []),
    ];
    return all.find((t) => String(t.id) === String(id)) || null;
  }

  // Constrói partidas PROGRAMADAS (futuras) que servem ESTA estação, a partir
  // dos JSON. Usado como timetable e como fallback offline total.
  // A partir das 18:00, e até às 05:00, vão também as do dia de serviço
  // seguinte (amanha: true), até 24 h. O número do comboio é o mesmo todos os
  // dias: nada do que a API diz sobre o de hoje se aplica ao de amanhã.
  function buildOfflineForStation(station) {
    const hoje = getOperationalDateIso();
    const h = new Date().getHours();
    const out = partidasDoDia(station, hoje, false);
    if (h < 18 && h >= 5) return out;
    return out.concat(partidasDoDia(station, diaSeguinteIso(hoje), true));
  }

  function partidasDoDia(station, diaIso, amanha) {
    const out = [];
    const nowTs = Date.now();
    const activeChange = getActiveChange(diaIso);
    const forceSup = new Set(
      activeChange ? (activeChange.suppressed || []).map(String) : [],
    );
    const sources = [
      {
        data: staticCache.lisboa,
        direction: "lisboa",
        order: ORDER_KEYS.slice(),
      },
      {
        data: staticCache.margem,
        direction: "margem",
        order: ORDER_KEYS.slice().reverse(),
      },
    ];
    for (const src of sources) {
      if (!src.data || !Array.isArray(src.data.trips)) continue;
      for (const trip of src.data.trips) {
        const hType = parseInt(trip.horario, 10);
        const stops = [];
        for (const key of src.order) {
          const t = trip[key];
          if (!t) continue;
          const st = BY_KEY[key];
          if (!st) continue;
          const ts = horaNoDia(diaIso, t);
          if (ts == null) continue;
          stops.push({ st, key, timeStr: t + ":00", ts });
        }
        if (stops.length < 2) continue;

        const special = isOperationalSpecialDay(
          stops[0].ts,
          staticCache.holidays,
        );
        if (hType === 0 && special) continue;
        if (hType === 2 && !special) continue;

        // Só interessa se servir ESTA estação e ainda não passou aqui (futuro).
        const sNode = stops.find((s) => s.key === station.key);
        if (!sNode) continue;
        if (nowTs >= sNode.ts) continue; // só futuros (passou nesta estação)
        if (sNode.ts - nowTs >= 24 * 3600000) continue;

        const id = String(trip.id);
        const suppressed = forceSup.has(id);
        out.push({
          id,
          numero: id,
          origem: stops[0].st.name,
          destino: stops[stops.length - 1].st.name,
          direction: src.direction,
          dia: diaIso,
          amanha,
          live: false,
          extra: false,
          offline: true,
          suppressed,
          shortened: false,
          abnormal: false,
          skipped: [],
          perturbacao: false,
          statusText: suppressed ? "Suprimido" : "Programado",
          dotStatus: suppressed ? "red" : "gray",
          delayMin: 0,
          occupancy: special
            ? null
            : trip.ocupacao != null
              ? trip.ocupacao
              : null,
          carriages: special ? 4 : trip.carruagens || 4,
          timeStr: sNode.timeStr.substring(0, 5),
          ts: sNode.ts,
          node: {
            ComboioPassou: false,
            HoraProgramada: sNode.timeStr,
            HoraReal: "HH:MM:SS",
            AtrasoReal: 0,
            HoraPrevista: sNode.timeStr,
            EstacaoID: station.apiId,
            NomeEstacao: station.apiName,
          },
        });
      }
    }
    return out;
  }

  // ═══ COMBOIOS "SUSPENSOS" NA API ════════════════════════════════════════════
  // A API depende da IP e às vezes deixa ficar comboios que já terminaram, com
  // o nó desta estação por passar. Não se resolve lá; filtra-se aqui. Sai da
  // lista um comboio:
  //   • cuja hora (estimada) nesta estação já passou há mais de 2 min;
  //   • ou que, pelo horário base, já devia ter chegado ao destino há mais de
  //     20 min, contando com o atraso que a API lhe dá.
  // As horas contam-se em minutos do dia de serviço (a partir das 05:00), para
  // um comboio da manhã nunca passar por "amanhã" à noite.
  const PASSOU_MARGEM_MIN = 2;
  const FIM_MARGEM_MIN = 20;

  function minDeServico(hhmm) {
    if (!hhmm || typeof hhmm !== "string" || hhmm.startsWith("HH")) return null;
    const p = hhmm.split(":");
    const h = parseInt(p[0], 10);
    const m = parseInt(p[1], 10);
    if (isNaN(h) || isNaN(m)) return null;
    return (((h * 60 + m - 300) % 1440) + 1440) % 1440;
  }

  function agoraDeServico() {
    const d = new Date();
    return minDeServico(`${d.getHours()}:${d.getMinutes()}`);
  }

  function comboioJaPassou(dep, agora) {
    const node = dep.node;
    let aqui = node ? minDeServico(node.HoraPrevista) : null;
    if (aqui == null && node) aqui = minDeServico(node.HoraProgramada);
    if (aqui != null && aqui < agora - PASSOU_MARGEM_MIN) return true;

    const trip = findTripById(dep.id);
    if (!trip) return false;
    let fim = null;
    for (const key of Object.keys(BY_KEY)) {
      const v = minDeServico(trip[key]);
      if (v != null && (fim == null || v > fim)) fim = v;
    }
    const atraso = Math.max(0, Number(dep.delayMin) || 0);
    return fim != null && agora > fim + atraso + FIM_MARGEM_MIN;
  }

  // ═══ NORMALIZAÇÃO DO ENDPOINT /estacao/{id} ═════════════════════════════════
  function depFromEndpoint(t) {
    const node =
      t.NodePassagem ||
      (t.NodesPassagemComboio && t.NodesPassagemComboio[0]) ||
      null;
    const sit = (t.SituacaoComboio || "").toString();
    const suppressed = /SUPRIMIDO/i.test(sit);
    const perturbacao = /perturba/i.test(sit);
    const delayMin =
      typeof t.AtrasoEstacao === "number"
        ? Math.floor(t.AtrasoEstacao / 60)
        : nodeDelayMin(node);

    let dotStatus = "green";
    let statusText = "A Horas";
    const extra = !t.Live && /extra/i.test(sit) ? true : false; // raramente marcado; refinado abaixo
    if (suppressed) {
      dotStatus = "red";
      statusText = "Suprimido";
    } else if (perturbacao) {
      dotStatus = "orange";
      statusText = "Possível Perturbação";
    } else if (delayMin != null && delayMin >= 1) {
      dotStatus = "yellow";
      statusText = `Atraso ${delayMin} min`;
    } else if (t.Live) {
      dotStatus = "green";
      statusText = "A Horas";
    } else {
      dotStatus = "green";
      statusText = "Programado";
    }

    const orig = resolveStationByApiName(t.Origem);
    const dest = resolveStationByApiName(t.Destino);
    // Fim de semana/feriado: sem ocupação (como no horário, em
    // buildOfflineForStation). Faltava aqui e partia as partidas ao vivo.
    const special = isOperationalSpecialDay(Date.now(), staticCache.holidays);
    return {
      id: String(t["id-comboio"]),
      numero: String(t["id-comboio"]),
      origem: orig ? orig.name : t.Origem || "—",
      destino: dest ? dest.name : t.Destino || "—",
      direction: t.direction === "margem" ? "margem" : "lisboa",
      live: !!t.Live,
      extra,
      offline: false,
      suppressed,
      perturbacao,
      statusText,
      dotStatus,
      delayMin: delayMin != null ? delayMin : 0,
      occupancy: special ? null : t.Ocupacao != null ? t.Ocupacao : null,
      carriages: special ? 4 : t.Carruagens != null ? t.Carruagens : 4,
      timeStr: node ? nodeTimeStr(node) || "--:--" : "--:--",
      ts: node ? nodeTs(node) : Infinity,
      node,
      linha: (node && node.Linha) || null,
      raw: t,
      abnormal: !!t._isAbnormalRoute,
      shortened: false,
      skipped: Array.isArray(t._skippedStations) ? t._skippedStations : [],
    };
  }

  // ═══ FETCH DA ESTAÇÃO (endpoint + merge + offline) ══════════════════════════
  // Devolve { lisboa:[], margem:[], futureTrains:{}, abnormalRoutes:{},
  //           ok, ipDown, offline }
  async function fetchStationModel(station) {
    await ensureStatic();

    const model = {
      items: [],
      futureTrains: {},
      abnormalRoutes: {},
      linhas: {},
      ok: false,
      ipDown: false,
      offline: !navigator.onLine,
    };

    let live = [];
    let endpointOk = false;
    const terminados = new Set(); // ids que a API deu mas já passaram aqui

    try {
      const A = api();
      if (!A) throw new Error("LTApi em falta");
      const res = await A.get(A.PATHS.stop(station.apiId));
      if (res.status === 503) {
        model.ipDown = true;
      } else if (res.ok) {
        const raw = await res.json();
        // Formato da v1 (o que o resto deste ficheiro lê). Origem, destino e
        // ocupação vêm do horário base, como o motor fazia.
        const data =
          raw && raw.err
            ? { error: raw.err }
            : A.stopToV1(raw, { findTrip: findTripById });
        if (data && data.error) {
          if (data.error === "IP_DOWN") model.ipDown = true;
        } else {
          endpointOk = true;
          model.ok = true;
          model.offline = false;
          model.futureTrains = data.futureTrains || {};
          model.abnormalRoutes = data.abnormalRoutes || {};
          model.linhas = data.linhas || {};
          const lis = Array.isArray(data.lisboa) ? data.lisboa : [];
          const mar = Array.isArray(data.margem) ? data.margem : [];
          live = [...lis, ...mar].map(depFromEndpoint);
          // Fora os que a API deixou "suspensos" (ver comboioJaPassou).
          const agora = agoraDeServico();
          live = live.filter((d) => {
            if (!comboioJaPassou(d, agora)) return true;
            terminados.add(d.id);
            return false;
          });
          // Marca extras: comboios não vivos cujo id não existe no horário base.
          live.forEach((d) => {
            if (!d.live && !findTripById(d.id)) d.extra = true;
          });
        }
      }
    } catch (_) {
      // rede falhou → fallback offline
    }

    // Base = horário programado (timetable). Live sobrepõe-se por id.
    const base = new Map();
    // Um comboio que já passou hoje não tira da lista o de amanhã; e o de
    // amanhã nunca substitui o de hoje (24 h menos uma, na mudança da hora).
    for (const o of buildOfflineForStation(station))
      if (o.amanha ? !base.has(o.id) : !terminados.has(o.id)) base.set(o.id, o);
    for (const d of live) base.set(d.id, d); // live ganha

    // Linha (plataforma) dos que ainda estão programados.
    for (const dep of base.values())
      if (!dep.linha && !dep.amanha)
        dep.linha = model.linhas[dep.id] || null;

    // futureTrains (estado) para os que NÃO são live.
    for (const dep of base.values()) {
      if (dep.live || dep.amanha) continue;
      const status = model.futureTrains[dep.id];
      if (!status) {
        // A API respondeu e não tem nada a dizer dele: programado e confirmado.
        if (endpointOk && !dep.suppressed) dep.dotStatus = "green";
        continue;
      }
      const up = String(status).toUpperCase();
      if (up.includes("SUPRIMIDO")) {
        dep.suppressed = true;
        dep.dotStatus = "red";
        dep.statusText = "Suprimido";
      } else if (status === "Realizado") {
        dep._drop = true;
      } else if (/perturba/i.test(status)) {
        dep.perturbacao = true;
        dep.dotStatus = "orange";
        dep.statusText = "Possível Perturbação";
      } else if (/atraso/i.test(status)) {
        const mm = status.match(/(\d+)/);
        if (mm) {
          dep.delayMin = parseInt(mm[1], 10);
          dep.dotStatus = "yellow";
          dep.statusText = `Atraso ${dep.delayMin} min`;
        }
      }
    }

    // TRAJETO ANORMAL — nunca esconder. abnormalRoutes lista comboios desviados.
    //   • Se SALTA esta estação        → "Não para aqui" (shortened).
    //   • Se passa aqui mas salta OUTRAS → "Trajeto anormal" (abnormal).
    // Aplica-se a comboios live E não-vivos (programados/futuros), para que o
    // aviso apareça mesmo fora da janela ao vivo, tal como na app.
    for (const [id, info] of Object.entries(model.abnormalRoutes || {})) {
      const dep = base.get(String(id));
      if (!dep || dep.amanha) continue;
      const skipped = Array.isArray(info && info.skipped) ? info.skipped : [];
      dep.abnormal = true;
      dep.skipped = skipped;
      const skipsHere = skipped.some((s) => s && s.key === station.key);
      if (skipsHere) {
        dep.shortened = true;
        dep.dotStatus = "red";
        dep.statusText = "Não para aqui";
      }
    }

    // Lista única ordenada por hora (sem separação por sentido).
    model.items = Array.from(base.values())
      .filter((d) => !d._drop)
      .sort((a, b) => a.ts - b.ts)
      .slice(0, MAX_MODEL);
    if (!endpointOk && !navigator.onLine) model.offline = true;
    return model;
  }

  // ═══ DETEÇÃO DE MANUTENÇÃO (opcional) ═══════════════════════════════════════
  async function fetchMaintenance() {
    try {
      const A = api();
      if (!A) return null;
      const r = await A.get(A.PATHS.alerts);
      if (!r.ok) return null;
      const data = await r.json();
      const mode = data && data.mode;
      if (!mode) return null;
      const active =
        mode.maintance === true ||
        mode.maintance === "true" ||
        mode.maintenance === true ||
        mode.maintenance === "true";
      // datas (DD/MM/YYYY [HH:MM]) — se presentes, respeita a janela
      const parsePT = (s, end) => {
        if (!s) return null;
        const mm = String(s)
          .trim()
          .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
        if (!mm) return null;
        const d = new Date(
          +mm[3],
          +mm[2] - 1,
          +mm[1],
          mm[4] != null ? +mm[4] : end ? 23 : 0,
          mm[5] != null ? +mm[5] : end ? 59 : 0,
        );
        return d;
      };
      let within = false;
      if (mode.datainicio && mode.datafim) {
        const a = parsePT(mode.datainicio, false),
          b = parsePT(mode.datafim, true);
        const now = new Date();
        if (a && b && now >= a && now <= b) within = true;
      }
      if (active || within) return mode;
      return null;
    } catch (_) {
      return null;
    }
  }

  // ═══ CSS INJETADO (.ltp-*) ══════════════════════════════════════════════════
  const SVG_CLOCK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const SVG_X_SMALL =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" width="12" height="12"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  function fmtHM(ts) {
    const d = new Date(ts);
    return (
      String(d.getHours()).padStart(2, "0") +
      ":" +
      String(d.getMinutes()).padStart(2, "0")
    );
  }

  function injectStyles() {
    if (document.getElementById("ltp-styles")) return;
    const css = `
/* ─── Cores por função ───
   Na página da estação valem os valores por omissão. Dentro do painel de vidro
   do mapa, o mapa.html define --lt-ink…, e estes passam a usá-los: o mesmo
   CSS serve um fundo sólido e um fundo de vidro sem mexer na página. */
.ltp-wrap{--ltp-ink:var(--lt-ink,#18181b);--ltp-ink-2:var(--lt-ink-2,#3f3f46);--ltp-ink-3:var(--lt-ink-3,#71717a);--ltp-line:var(--lt-line,#e4e4e7);--ltp-card:var(--lt-card,rgba(255,255,255,.6));--ltp-card-line:var(--lt-card-line,#f4f4f5);--ltp-card-hover:var(--lt-line-strong,#d4d4d8);--ltp-soft:var(--lt-soft,rgba(244,244,245,.7))}
html.dark .ltp-wrap{--ltp-ink:var(--lt-ink,#fafafa);--ltp-ink-2:var(--lt-ink-2,#d4d4d8);--ltp-ink-3:var(--lt-ink-3,#a1a1aa);--ltp-line:var(--lt-line,#27272a);--ltp-card:var(--lt-card,rgba(24,24,27,.25));--ltp-card-line:var(--lt-card-line,#18181b);--ltp-card-hover:var(--lt-line-strong,#3f3f46);--ltp-soft:var(--lt-soft,rgba(24,24,27,.6))}

.ltp-wrap{font-family:"Inter",-apple-system,BlinkMacSystemFont,sans-serif;-webkit-tap-highlight-color:transparent}
.ltp-fade{animation:ltp-fade .4s ease both}
@keyframes ltp-fade{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}

/* Filtro de sentido */
.ltp-filter{display:flex;gap:.5rem;margin-bottom:1.5rem;scroll-margin-top:130px}
.ltp-dir{flex:1;padding:.7rem .5rem;font-size:9px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;border:1px solid #333;background:transparent;color:var(--ltp-ink-2);cursor:pointer;transition:all .2s ease;border-radius:2px}
html.dark .ltp-dir{border-color:#ccc;color:var(--ltp-ink-2)}
.ltp-dir[aria-pressed="true"]{background:rgb(24,24,27);border-color:rgb(24,24,27);color:#fff}
html.dark .ltp-dir[aria-pressed="true"]{background:rgb(244,244,245);border-color:rgb(244,244,245);color:rgb(9,9,11)}
/* Segundo nível de Coina: mesma selecção, mas apertada. O anel distingue-o do
   primeiro toque sem precisar de ler o texto. */
.ltp-dir-strict{box-shadow:0 0 0 2px rgba(24,24,27,.25)}
html.dark .ltp-dir-strict{box-shadow:0 0 0 2px rgba(244,244,245,.3)}
/* Três destinos em vez de dois: os nomes são curtos, mas o Setúbal não pode
   partir a linha em ecrãs estreitos. */
.ltp-dir{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:360px){.ltp-dir{letter-spacing:.12em;padding-left:.25rem;padding-right:.25rem}}

/* Lupa: no fim dos filtros, com o contorno deles. Aberta, a linha dos filtros
   passa a ser o campo, no mesmo sítio e com a mesma altura. */
.ltp-procura{container-type:inline-size}
.ltp-dir{min-height:40px}
.ltp-lupa{position:relative;flex:none;width:44px;min-height:40px;display:inline-flex;align-items:center;justify-content:center;gap:.5rem;padding:0;border:1px solid #333;border-radius:2px;background:transparent;color:var(--ltp-ink-2);cursor:pointer;font-size:9px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;transition:background-color .2s ease,color .2s ease}
html.dark .ltp-lupa{border-color:#ccc}
.ltp-lupa::after{content:"";position:absolute;inset:-3px 0}
.ltp-lupa span{display:none}
@container (min-width:520px){.ltp-lupa{width:auto;padding:0 1rem}.ltp-lupa span{display:inline}}
.ltp-campo{flex:1;min-width:0;display:flex;align-items:center;gap:.7rem;height:40px;padding-left:.8rem;border:1px solid #333;border-radius:2px;color:var(--ltp-ink)}
html.dark .ltp-campo{border-color:#ccc}
.ltp-campo:focus-within{border-color:#3b82f6;box-shadow:inset 0 0 0 1px #3b82f6}
.ltp-campo svg{flex:none}
.ltp-campo input{flex:1;min-width:0;height:38px;padding:0;border:0;border-radius:0;background:none;outline:0;box-shadow:none;color:inherit;font:500 16px/1.2 "Inter",sans-serif}
.ltp-campo input::placeholder{color:var(--ltp-ink-3);opacity:1}
.ltp-campo b{flex:1;min-width:0;font-size:15px;font-weight:600;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ltp-campo button{position:relative;flex:none;width:44px;height:38px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;background:none;color:var(--ltp-ink-3);cursor:pointer}
.ltp-campo button::after{content:"";position:absolute;inset:-4px 0}
.ltp-campo button:hover{color:var(--ltp-ink)}
.ltp-destino{display:flex;align-items:center;justify-content:space-between;gap:.75rem;width:100%;min-height:48px;padding:0 .15rem;background:none;border:0;border-bottom:1px solid var(--ltp-line);font:inherit;text-align:left;cursor:pointer;color:var(--ltp-ink)}
.ltp-destino b{min-width:0;font-size:15px;font-weight:500;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ltp-destino span{flex:none;font-size:12.5px;color:var(--ltp-ink-3);font-variant-numeric:tabular-nums}
.ltp-destino:hover{background:var(--ltp-soft)}
.ltp-lupa:focus-visible,.ltp-campo button:focus-visible,.ltp-destino:focus-visible{outline:2px solid #3b82f6;outline-offset:-2px}
.ltp-chega{font-size:13px;font-weight:600;letter-spacing:-.005em;text-transform:none;color:#1d4ed8;font-variant-numeric:tabular-nums;white-space:nowrap}
html.dark .ltp-chega{color:#60a5fa}
.ltp-via.tem-chega{flex-wrap:wrap;margin-top:.4rem}
.ltp-card.vou{border-color:#3b82f6}

/* Cabeçalho de grupo por sentido */
.ltp-group{margin-bottom:2rem}
.ltp-group-head{display:flex;align-items:center;gap:.75rem;margin:0 0 .85rem}
.ltp-group-label{font-size:9px;font-weight:800;letter-spacing:.3em;text-transform:uppercase;color:var(--ltp-ink-3);white-space:nowrap}
html.dark .ltp-group-label{color:var(--ltp-ink-3)}
.ltp-group-rule{height:1px;flex:1;background:var(--ltp-line)}

.ltp-group-count{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:10px;color:var(--ltp-ink-3);font-variant-numeric:tabular-nums}

/* Cartão de comboio — separação clara entre comboios */
.ltp-card{display:block;text-decoration:none;color:inherit;position:relative;padding:1rem 1.1rem;margin-bottom:.6rem;border:1px solid var(--ltp-card-line);border-radius:10px;background:var(--ltp-card);transition:border-color .2s ease,transform .15s ease,box-shadow .2s ease;cursor:pointer;overflow:hidden}

.ltp-card:hover{border-color:var(--ltp-card-hover);box-shadow:0 6px 22px -16px rgba(0,0,0,.5)}

.ltp-card:active{transform:scale(.992)}
.ltp-card.sup{opacity:.62}
.ltp-accent{position:absolute;left:0;top:0;bottom:0;width:3px;background:#10b981}
.ltp-accent[data-status="yellow"]{background:#f59e0b}
.ltp-accent[data-status="orange"]{background:#f97316}
.ltp-accent[data-status="red"]{background:#ef4444}
.ltp-accent[data-status="gray"]{background:#d4d4d8}
html.dark .ltp-accent[data-status="gray"]{background:#3f3f46}

.ltp-row1{display:flex;align-items:baseline;justify-content:space-between;gap:.75rem;padding-left:.55rem}
.ltp-list{display:block}
.ltp-r1{display:flex;align-items:flex-start;justify-content:space-between;gap:.75rem;padding-left:.55rem}
.ltp-r1r{display:flex;flex-direction:column;align-items:flex-end;gap:.3rem;flex-shrink:0}
.ltp-dir-tag{font-size:8px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:var(--ltp-ink-3)}
html.dark .ltp-dir-tag{color:var(--ltp-ink-3)}
.ltp-time{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:1.9rem;font-weight:300;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums;color:rgb(24,24,27)}
html.dark .ltp-time{color:#fff}
.ltp-time.sup{text-decoration:line-through;opacity:.6}
.ltp-prog{font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px;color:var(--ltp-ink-3);text-decoration:line-through;margin-left:.4rem;font-variant-numeric:tabular-nums}
.ltp-badge{font-size:9px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;white-space:nowrap}
.ltp-badge.live{color:#059669}
html.dark .ltp-badge.live{color:#34d399}
.ltp-badge.sup{color:#ef4444}
.ltp-badge.extra{color:#3b82f6}
.ltp-badge.warn{color:#f97316}
.ltp-badge.prog{color:var(--ltp-ink-3)}
.ltp-badge.delay{color:#d97706}
html.dark .ltp-badge.delay{color:#fbbf24}
.ltp-live-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:#10b981;margin-right:5px;vertical-align:middle}
.ltp-live-dot.pulse{animation:ltp-pulse 1.7s ease-in-out infinite}
@keyframes ltp-pulse{0%,100%{box-shadow:0 0 0 0 rgba(16,185,129,.5)}50%{box-shadow:0 0 0 5px rgba(16,185,129,0)}}

/* Destino em destaque (info mais importante) */
.ltp-dest-arrow{font-size:13px;color:var(--ltp-ink-3)}
html.dark .ltp-dest-arrow{color:var(--ltp-ink-3)}
html.dark .ltp-dest-name{color:rgb(244,244,245)}
.ltp-via{padding-left:.55rem;margin-top:.25rem;font-size:9px;letter-spacing:.16em;text-transform:uppercase;color:var(--ltp-ink-3);display:flex;align-items:center;justify-content:space-between;gap:.5rem}

/* Destino: agora com o #num no canto */
.ltp-dest{padding-left:.55rem;margin-top:.55rem;display:flex;align-items:baseline;gap:.5rem;justify-content:space-between}
.ltp-dest-name{font-size:1.05rem;font-weight:500;letter-spacing:-.01em;color:rgb(24,24,27);line-height:1.1;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* #num sobe um bocadinho e encosta ao topo da linha do destino */
.ltp-num{font-family:"JetBrains Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums;flex-shrink:0;align-self:flex-start;color:var(--ltp-ink-3);font-size:11px}

/* Linha (plataforma) nesta estação */
.ltp-linha{flex-shrink:0;align-self:center;padding:.28rem .5rem;border-radius:999px;background:rgba(59,130,246,.1);color:rgb(37,99,235);font-size:9px;font-weight:800;letter-spacing:.12em;line-height:1;text-transform:uppercase;white-space:nowrap}
html.dark .ltp-linha{color:rgb(96,165,250)}

/* Ocupação / carruagens */
.ltp-cars{padding-left:.55rem;margin-top:.75rem}
.ltp-cars-bar{display:flex;gap:2px;width:100%}
.ltp-cars-bar span{height:4px;flex:1;border-radius:1px}
.ltp-cars-txt{display:block;margin-top:.45rem;font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--ltp-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* Cor da ocupação: a cor da sigla vem em --occ. No claro escurece-se, no
   escuro clareia-se, para ler em letra pequena (≥ 4,5:1) sem mudar o tom. */
.lt-occ{color:var(--occ);font-weight:700}
html:not(.dark) .lt-occ{color:color-mix(in srgb,var(--occ) 55%,#000)}
html.dark .lt-occ{color:color-mix(in srgb,var(--occ) 72%,#fff)}

/* Aviso de trajeto anormal */
.ltp-warn{display:flex;align-items:flex-start;gap:.5rem;margin:.7rem 0 0 .55rem;padding:.55rem .7rem;border-radius:8px;font-size:10px;line-height:1.4;font-weight:500}
.ltp-warn svg{flex-shrink:0;margin-top:1px}
.ltp-warn.abn{border:1px solid rgba(245,158,11,.35);background:rgba(245,158,11,.08);color:rgb(146,64,14)}
html.dark .ltp-warn.abn{color:rgb(252,211,77)}
.ltp-warn.enc{border:1px solid rgba(239,68,68,.35);background:rgba(239,68,68,.07);color:rgb(153,27,27)}
html.dark .ltp-warn.enc{color:rgb(252,165,165)}
.ltp-warn b{font-weight:700}
.ltp-foot{margin-top:.5rem;font-size:10px;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:var(--ltp-ink-3);text-align:center;min-height:1em}

/* Banners de estado */
.ltp-bar{display:flex;align-items:center;gap:.6rem;padding:.6rem 1rem;margin-bottom:1.25rem;font-size:10px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:var(--ltp-ink-2);background:var(--ltp-soft);border:1px solid var(--ltp-line);border-radius:8px}
.ltp-bar-from{color:rgb(29,78,216);background:rgba(59,130,246,.08);border-color:rgba(59,130,246,.35)}
html.dark .ltp-bar-from{color:rgb(147,197,253);background:rgba(59,130,246,.12);border-color:rgba(59,130,246,.3)}
.ltp-bar-from span{flex:1;min-width:0}
.ltp-from-x{flex-shrink:0;width:26px;height:26px;margin:-.3rem -.5rem -.3rem 0;display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:inherit;opacity:.7;cursor:pointer;border-radius:9999px}
.ltp-from-x:hover{opacity:1;background:rgba(59,130,246,.14)}
html.dark .ltp-bar{color:var(--ltp-ink-2);background:rgba(24,24,27,.6);border-color:rgb(39,39,42)}

/* Vazio / manutenção */
.ltp-empty{padding:3.5rem 1rem;text-align:center}
.ltp-empty-t{font-size:11px;font-weight:800;letter-spacing:.25em;text-transform:uppercase;color:var(--ltp-ink-3)}
.ltp-empty-s{font-size:11px;font-weight:300;line-height:1.6;color:var(--ltp-ink-3);max-width:20rem;margin:.75rem auto 0}
html.dark .ltp-empty-s{color:var(--ltp-ink-3)}
.ltp-maint{padding:1.25rem;border:1px solid rgba(249,115,22,.3);background:rgba(249,115,22,.05);border-radius:10px}

/* Skeleton */
.ltp-skel{background:linear-gradient(90deg,rgb(244,244,245) 0%,rgb(228,228,231) 50%,rgb(244,244,245) 100%);background-size:200% 100%;animation:ltp-skel 1.6s ease-in-out infinite;border-radius:8px}
html.dark .ltp-skel{background:linear-gradient(90deg,rgb(24,24,27) 0%,rgb(39,39,42) 50%,rgb(24,24,27) 100%);background-size:200% 100%}
@keyframes ltp-skel{0%,100%{opacity:1}50%{opacity:.45}}

@media(prefers-reduced-motion:reduce){.ltp-live-dot.pulse,.ltp-skel{animation:none!important}}
`;
    const tag = document.createElement("style");
    tag.id = "ltp-styles";
    tag.textContent = css;
    document.head.appendChild(tag);
  }

  // ═══ RENDER ════════════════════════════════════════════════════════════════
  const SVG_LUPA = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.4-4.4"/></svg>`;
  const SVG_ALERT = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
  const SVG_WIFI = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12" y2="20"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;
  const SVG_SERVER = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>`;
  const SVG_MOON = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 5h4"/><path d="M20 3v4"/><path d="M21.17 11A8 8 0 1 1 13 2.83"/></svg>`;
  const SVG_WRENCH = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;

  function carBars(dep, noNet) {
    const occ = dep.occupancy;
    const n = dep.carriages || 4;
    const LABELS = {
      MB: { label: "Muito Baixa", color: "#10b981" },
      B: { label: "Baixa", color: "#22c55e" },
      M: { label: "Média", color: "#eab308" },
      A: { label: "Média Alta", color: "#f97316" },
      MA: { label: "M. Alta", color: "#ef4444" },
    };

    // Sigla → carruagens azuis, label colorido
    if (typeof occ === "string" && LABELS[occ]) {
      let s = "";
      for (let i = 0; i < n; i++)
        s += `<span style="background-color:#3b82f6"></span>`;
      return {
        bars: s,
        n,
        occ,
        isCode: true,
        label: LABELS[occ].label,
        labelColor: LABELS[occ].color,
        // labelColor: "rgb(161,161,170)", - verificar cor do ocupacao quatitativa
      };
    }

    // Percentagem (hora de ponta) → barras coloridas
    let fill = "#3b82f6";
    if (noNet && occ == null) fill = "#71717a";
    else if (occ != null && occ > 85) fill = "#ef4444";
    else if (occ != null && occ > 50) fill = "#f59e0b";
    else if (occ != null) fill = "#10b981";
    const filled = occ != null ? Math.round((occ / 100) * n) : n;
    let s = "";
    for (let i = 0; i < n; i++)
      s += `<span style="background-color:${i < filled ? fill : "rgba(161,161,170,.25)"}"></span>`;
    return { bars: s, n, occ, isCode: false, label: null, labelColor: fill };
  }

  function badgeHtml(dep) {
    if (dep.shortened) return `<span class="ltp-badge sup">Não Para</span>`;
    if (dep.suppressed) return `<span class="ltp-badge sup">Suprimido</span>`;
    if (dep.perturbacao)
      return `<span class="ltp-badge warn">Perturbação</span>`;
    if (dep.delayMin >= 1)
      return `<span class="ltp-badge delay">+${dep.delayMin} min</span>`;
    if (dep.live)
      return `<span class="ltp-badge live"><span class="ltp-live-dot pulse"></span>A Horas</span>`;
    if (dep.extra) return `<span class="ltp-badge extra">Extra</span>`;
    return `<span class="ltp-badge prog">Programado</span>`;
  }

  // Aviso inline POR comboio (baseado no _abnormalHtml da app). Nunca números.
  function warnHtml(dep) {
    if (dep.shortened) {
      return `<div class="ltp-warn enc">${SVG_ALERT}<div>Devido a obras, este comboio <b>não para nesta estação</b> hoje.</div></div>`;
    }
    if (dep.abnormal) {
      const stationName = (s) => {
        const st = resolveStationByApiName(s);
        return st ? st.name : s;
      };
      const sk = (dep.skipped || [])
        .map((s) => (s && s.nome ? stationName(s.nome) : ""))
        .filter(Boolean);
      const list = sk.slice(0, 4).join(", ");
      const extra = list ? ` · não para em <b>${esc(list)}</b>` : "";
      return `<div class="ltp-warn abn">${SVG_ALERT}<div><b>Trajeto anormal</b>${extra}</div></div>`;
    }
    return "";
  }

  const dirLabel = (d) => (d === "margem" ? "Margem" : "Lisboa");

  // innerHTML de um cartão (sem o elemento raiz — o reconciliador gere a raiz).
  // Vai neste comboio (viagem.js)?
  function vaiNeste(dep) {
    const V = window.LTViagem;
    return !!V && V.id() === String(dep.id);
  }

  // ─── DESTINO (a lupa) ─────────────────────────────────────────────────────
  // A que horas chega este comboio a outra estação, saindo desta? null = não
  // vai lá. "" = vai, mas não se sabe a hora (comboios extra, fora do horário).
  function chegadaA(dep, station, key) {
    const aqui = ORDER_KEYS.indexOf(station.key);
    const la = ORDER_KEYS.indexOf(key);
    const norte = dep.direction !== "margem";
    if (la === aqui || (la > aqui) !== norte) return null;
    if (dep.suppressed || dep.shortened) return null;
    if ((dep.skipped || []).some((s) => s && s.key === key)) return null;
    // Um percurso encurtado acaba antes do destino do horário.
    const fim = resolveStationByName(dep.destino);
    const iFim = fim ? ORDER_KEYS.indexOf(fim.key) : -1;
    if (iFim >= 0 && (norte ? la > iFim : la < iFim)) return null;
    const trip = dep.extra ? null : findTripById(dep.id);
    if (!trip) return iFim >= 0 ? "" : null;
    if (!trip[key]) return null;
    const m = minDeServico(trip[key]);
    const base = minDeServico(trip[station.key]);
    if (m == null || base == null || !dep.ts) return "";
    // Da hora a que passa aqui mais o tempo do horário. O atraso já vem na
    // hora dos que andam; nos programados é um número à parte.
    const n = dep.node;
    const atraso =
      n && n.HoraPrevista !== n.HoraProgramada
        ? 0
        : Math.max(0, Number(dep.delayMin) || 0);
    const viagem = (((m - base) % 1440) + 1440) % 1440;
    return fmtHM(dep.ts + (viagem + atraso) * 60000);
  }

  function cardInner(dep, noNet, chega) {
    const vai = vaiNeste(dep);
    const { bars, n, occ, isCode, label, labelColor } = carBars(dep, noNet);
    const status = dep.dotStatus || "gray";
    const timeCls = dep.suppressed || dep.shortened ? " sup" : "";
    let prog = "";
    const occLabel =
      occ == null
        ? ""
        : typeof occ === "string"
          ? ` · ${{ MB: "Muito Baixa", B: "Baixa", M: "Média", A: "Alta", MA: "Muito Alta" }[occ] || occ}`
          : ` · ${occ}%`;
    const node = dep.node;
    if (!dep.suppressed && !dep.shortened && dep.delayMin >= 1 && node) {
      const p = (node.HoraProgramada || "").substring(0, 5);
      if (p && !p.startsWith("HH") && p !== dep.timeStr)
        prog = `<span class="ltp-prog">${esc(p)}</span>`;
    }
    return `
      <span class="ltp-accent" data-status="${status}"></span>
      <div class="ltp-r1">
        <div style="min-width:0"><span class="ltp-time${timeCls}">${esc(dep.timeStr || "--:--")}</span>${prog}</div>
        <div class="ltp-r1r">
          <span class="ltp-dir-tag">#${esc(dep.numero || dep.id)} · ${dirLabel(dep.direction)}</span>
          ${badgeHtml(dep)}
        </div>
      </div>
      <div class="ltp-dest">
        <span class="ltp-dest-arrow">→</span>
        <span class="ltp-dest-name">${esc(dep.destino || "—")}</span>
        ${dep.linha && !dep.suppressed && !dep.shortened ? `<span class="ltp-linha">Linha ${esc(dep.linha)}</span>` : ""}
      </div>
      <div class="ltp-via${vai || chega ? " tem-chega" : ""}">
        ${
          vai || chega
            ? `<span class="ltp-chega">${vai ? "Vais neste comboio" : esc(chega)}</span>`
            : `<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">de ${esc(dep.origem || "—")}</span>`
        }
        <span class="ltp-cars-txt">${n} carr${
          occ == null
            ? " · Apenas dias úteis"
            : isCode
              ? ` · <b class="lt-occ" style="--occ:${labelColor}">${esc(label)}</b>`
              : ` · <b class="lt-occ" style="--occ:${labelColor}">${occ}%</b>`
        }</span>
      </div>
      <div class="ltp-cars">
        <div class="ltp-cars-bar">${bars}</div>
      </div>
      ${warnHtml(dep)}`;
  }

  // Assinatura dos campos visíveis → o reconciliador só re-renderiza se mudar.
  function depSig(dep, noNet, chega) {
    return [
      chega || "",
      vaiNeste(dep) ? 1 : 0,
      dep.timeStr,
      dep.dotStatus,
      dep.statusText,
      dep.delayMin,
      dep.occupancy,
      dep.carriages,
      dep.destino,
      dep.origem,
      dep.live ? 1 : 0,
      dep.suppressed ? 1 : 0,
      dep.shortened ? 1 : 0,
      dep.abnormal ? 1 : 0,
      (dep.skipped || []).length,
      dep.extra ? 1 : 0,
      dep.direction,
      dep.linha || "",
      noNet ? 1 : 0,
    ].join("|");
  }
  function rootClass(dep) {
    return (
      "ltp-card" +
      (dep.suppressed || dep.shortened ? " sup" : "") +
      (vaiNeste(dep) ? " vou" : "")
    );
  }

  // ─── Cartão: criar / patch (in-place) ───────────────────────────────────────
  function makeCard(dep, noNet, chega) {
    const el = document.createElement("a");
    el.href = "#";
    el.dataset.key = "ltp-" + dep.id;
    el.dataset.ltpTrain = dep.id;
    el.className = rootClass(dep) + " ltp-fade";
    el.innerHTML = cardInner(dep, noNet, chega);
    el._sig = depSig(dep, noNet, chega);
    return el;
  }
  function patchCard(el, dep, noNet, chega) {
    const sig = depSig(dep, noNet, chega);
    if (el._sig === sig) return; // nada mudou → não toca no DOM
    el.className = rootClass(dep); // sem ltp-fade no patch (sem flicker)
    el.innerHTML = cardInner(dep, noNet, chega);
    el._sig = sig;
  }

  // ─── Reconciliador da lista (deps já filtrados e ordenados por hora) ─────────
  // chegaDe(dep): "Entrecampos às 18:54", com um destino procurado; senão "".
  function reconcileList(listEl, deps, noNet, chegaDe) {
    listEl.querySelectorAll(".ltp-skelrow").forEach((e) => e.remove());

    if (deps.length === 0) {
      listEl.querySelectorAll("[data-key]").forEach((e) => {
        if (e.dataset.key !== "__empty__") e.remove();
      });
      if (!listEl.querySelector("[data-key='__empty__']")) {
        const e = document.createElement("div");
        e.dataset.key = "__empty__";
        e.className = "ltp-empty ltp-fade";
        e.innerHTML = `<div style="color:rgb(212,212,216);margin-bottom:1.1rem">${SVG_MOON}</div>
          <p class="ltp-empty-t">Sem próximas partidas</p>
          <p class="ltp-empty-s">${noNet ? "Sem dados em tempo real — liga-te à internet." : "Verifica os filtros de sentido ou tenta mais tarde."}</p>`;
        listEl.appendChild(e);
      }
      return;
    }
    const emptyNode = listEl.querySelector("[data-key='__empty__']");
    if (emptyNode) emptyNode.remove();

    const existing = new Map();
    listEl
      .querySelectorAll("[data-key]")
      .forEach((el) => existing.set(el.dataset.key, el));
    const desiredKeys = new Set(deps.map((d) => "ltp-" + d.id));
    existing.forEach((el, key) => {
      if (!desiredKeys.has(key)) {
        el.remove();
        existing.delete(key);
      }
    });

    let anchor = null;
    for (let i = deps.length - 1; i >= 0; i--) {
      const dep = deps[i];
      const key = "ltp-" + dep.id;
      let el = existing.get(key);
      if (el) {
        patchCard(el, dep, noNet, chegaDe(dep));
        const correct = anchor
          ? el.nextElementSibling === anchor
          : el === listEl.lastElementChild;
        if (!correct) listEl.insertBefore(el, anchor);
      } else {
        el = makeCard(dep, noNet, chegaDe(dep));
        listEl.insertBefore(el, anchor);
      }
      anchor = el;
    }
  }

  // Percurso completo (NodesPassagemComboio) de uma partida:
  //   ao vivo ou extra → /fertagus; normal (ou sem resposta) → JSON de horários.
  // Também usado pelo painel de detalhes partilhado (detalhes-comboio.js).
  async function loadTrainNodes(dep) {
    try {
      await ensureStatic(); // horários JSON (já em cache se a lista montou)
    } catch (_) {}
    let nodes = null;
    let linhas = {}; // { EstacaoID: linha } de um programado
    const aoVivo = dep.live || dep.extra;
    try {
      const A = api();
      // Um programado só lá vai buscar as linhas: o painel não fica à espera.
      const corta = !aoVivo && window.AbortController ? new AbortController() : null;
      const t = corta && setTimeout(() => corta.abort(), 1500);
      // O de amanhã não se pergunta: a API responderia com o de hoje.
      const r = A && !dep.amanha
        ? await A.get(A.PATHS.trip(dep.id), corta ? { signal: corta.signal } : undefined)
        : null;
      if (r && r.ok) {
        const raw = await r.json();
        const found = raw ? A.tripToV1(raw, { findTrip: findTripById }) : null;
        // Só um comboio ao vivo ou extra traz percurso (st).
        if (found && aoVivo && Array.isArray(raw.st) && raw.st.length)
          nodes = found.NodesPassagemComboio;
        else if (found && !aoVivo) {
          linhas = found.linhas || {};
          (found.NodesPassagemComboio || []).forEach((n) => {
            if (n.Linha) linhas[String(n.EstacaoID)] = n.Linha;
          });
        }
      }
      if (t) clearTimeout(t);
    } catch (_) {}
    if (dep.linha && dep.node && !linhas[String(dep.node.EstacaoID)])
      linhas[String(dep.node.EstacaoID)] = dep.linha;
    if (!nodes) {
      // Normal (ou extra sem resposta): construir a partir do JSON.
      const trip = findTripById(dep.id);
      if (trip) {
        const dir = dep.direction;
        const order =
          dir === "margem" ? ORDER_KEYS.slice().reverse() : ORDER_KEYS.slice();
        const dia = dep.dia || getOperationalDateIso();
        nodes = [];
        for (const key of order) {
          const t = trip[key];
          if (!t) continue;
          const st = BY_KEY[key];
          if (!st) continue;
          const ts = horaNoDia(dia, t);
          nodes.push({
            ComboioPassou: ts != null && Date.now() >= ts,
            HoraProgramada: t + ":00",
            HoraReal: "HH:MM:SS",
            AtrasoReal: 0,
            HoraPrevista: t + ":00",
            EstacaoID: st.apiId,
            NomeEstacao: st.apiName,
            Linha: linhas[String(st.apiId)] || null,
          });
        }
      }
    }
    if (!nodes && dep.node) nodes = [dep.node];
    return nodes || [];
  }

  // Comboio no formato do painel de detalhes partilhado (o mesmo do mapa),
  // com o percurso completo. semMapa: não há marcador no mapa para ele, por
  // isso o painel não oferece seguir nem foca o percurso.
  async function loadTrain(dep) {
    let nodes = [];
    try {
      [nodes] = await Promise.all([loadTrainNodes(dep), loadLigacoes()]);
    } catch (_) {}
    return {
      id: String(dep.id),
      numero: dep.numero || dep.id,
      origem: dep.origem,
      destino: dep.destino,
      nodes: nodes || [],
      carriages: dep.carriages,
      occupancy: dep.occupancy,
      // Só factos: o estado é o painel que o calcula (igual ao mapa e à app).
      // O statusText desta lista é relativo a ESTA estação ("Não para
      // aqui", atraso aqui) e não entra no painel.
      live: !!dep.live,
      isExtra: !!dep.extra,
      isSuppressed: !!dep.suppressed,
      isPerturbacao: !!dep.perturbacao,
      // atraso conhecido sem percurso ao vivo (estado dos comboios futuros)
      delayMin: dep.live ? 0 : dep.delayMin || 0,
      isOffline: false,
      foraDeHoje: !!dep.amanha,
      semMapa: true,
    };
  }

  // ═══ CONTROLLER / MOUNT ═════════════════════════════════════════════════════
  // Compatibilidade com quem ainda passa { lisboa, margem }.
  function initialDest(df) {
    if (!df) return null;
    const l = df.lisboa !== false;
    const m = df.margem !== false;
    if (l && !m) return "lisboa";
    if (m && !l) return "coina"; // sul, no sentido lato
    return null;
  }

  const DEST_BTNS = [
    { id: "lisboa", label: "Lisboa" },
    { id: "coina", label: "Coina" },
    { id: "setubal", label: "Setúbal" },
  ];

  // Que botões fazem sentido nesta estação.
  //
  // Nas estações a sul de Coina — Penalva, Pinhal Novo, Venda do Alcaide,
  // Palmela e Setúbal — o botão Coina não filtra nada de útil: dali para sul o
  // único destino é Setúbal, e um comboio que TERMINE em Coina vai no sentido
  // de Lisboa, portanto já está no botão Lisboa. Ficam só Lisboa e Setúbal.
  function destBtnsFor(station) {
    const i = station ? ORDER_KEYS.indexOf(station.key) : -1;
    if (i >= 0 && i < COINA_IDX)
      return DEST_BTNS.filter((b) => b.id !== "coina");
    return DEST_BTNS;
  }

  function mount(opts) {
    injectStyles();
    const container = opts.container;
    if (!container) throw new Error("Partidas.mount: container em falta");
    const station =
      opts.station && opts.station.apiId
        ? opts.station
        : resolveStationByName(opts.station && opts.station.name);
    if (!station) throw new Error("Partidas.mount: estação inválida");

    const ctrl = {
      station,
      model: null,
      maintenanceMode: null,
      // Um destino selecionado de cada vez (null = todos). O "strict" só tem
      // significado em Coina, que é o único com dois níveis: primeiro toque =
      // tudo o que vai para sul, segundo = só os que terminam em Coina.
      dest: null, // ajustado logo abaixo, quando os botões já são conhecidos
      destStrict: false,
      btns: destBtnsFor(station),
      // A lupa: null = fechada · texto = a escolher (o que se escreveu).
      procura: null,
      para: null, // chave da estação escolhida
      // Filtro "a partir de": epoch em ms, ou null. Vem de quem abriu o painel
      // — por exemplo, ao tocar na ligação à Fertagus a meio de uma viagem da
      // CP, para mostrar só o que se apanha à chegada.
      fromTs:
        typeof opts.fromTime === "number" && isFinite(opts.fromTime)
          ? opts.fromTime + TRANSFER_MARGIN_MIN * 60000
          : null,
      _timer: null,
      _destroyed: false,
      _built: false,
      _maintBuilt: false,
    };
    container.classList.add("ltp-wrap");

    // Tocar numa partida abre o painel de detalhes partilhado
    // (detalhes-comboio.js) — quem monta decide como, via opts.onOpenTrain.
    // Sem isso, os comboios ao vivo abrem no mapa e os outros não fazem nada.
    function handleClick(dep) {
      if (!dep) return;
      if (typeof opts.onOpenTrain === "function") return opts.onOpenTrain(dep);
      if (dep.live)
        window.location.href = `/mapa#${encodeURIComponent(dep.id)}`;
    }

    // Sequência desejada (lista única ordenada por hora, conforme filtro).
    // Um comboio passa o filtro se:
    //   Lisboa   → vai para norte
    //   Coina    → vai para sul (Coina, Setúbal ou retorno curto)
    //   Coina²   → termina mesmo em Coina
    //   Setúbal  → termina em Setúbal ou para lá dele
    function matchesDest(d) {
      if (ctrl.para) return chegadaA(d, station, ctrl.para) != null;
      if (!ctrl.dest) return true;
      const g = destGroup(d);
      if (ctrl.dest === "lisboa") return g === "lisboa";
      if (ctrl.dest === "setubal") return g === "setubal";
      // coina
      return ctrl.destStrict ? g === "coina" : g !== "lisboa";
    }

    function desiredDeps() {
      const m = ctrl.model;
      if (!m) return [];
      let out = m.items.filter(matchesDest);
      // O filtro de hora é aplicado ANTES do corte, senão as 40 primeiras do
      // dia podiam ser todas anteriores à hora pedida.
      if (ctrl.fromTs) out = out.filter((d) => d.ts >= ctrl.fromTs);
      return out.slice(0, MAX_LIST);
    }

    function chegaDe(d) {
      if (!ctrl.para) return "";
      const h = chegadaA(d, station, ctrl.para);
      if (h == null) return "";
      const nome = BY_KEY[ctrl.para].name;
      if (!h) return `Para em ${nome}`;
      return d.destino === nome ? `Chega às ${h}` : `${nome} às ${h}`;
    }

    // ── A linha dos filtros, ou o campo da lupa no lugar dela ─────────────
    function filtrosHtml() {
      if (ctrl.para || ctrl.procura != null)
        return `<div class="ltp-campo">${SVG_LUPA}${
          ctrl.para
            ? `<b>${esc(BY_KEY[ctrl.para].name)}</b>`
            : `<input type="text" data-ltp-q placeholder="Para onde vais?" aria-label="Para onde vais?" value="${esc(ctrl.procura)}"
                 autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search">`
        }<button type="button" data-ltp-lupa-x="1" aria-label="${ctrl.para ? "Tirar o destino" : "Fechar a procura"}">${SVG_X_SMALL}</button></div>`;
      return `${ctrl.btns
        .map(
          (b) =>
            `<button class="ltp-dir" data-ltp-dir-btn="${b.id}" aria-pressed="false">
                   <span data-ltp-dir-label>${esc(b.label)}</span>
                 </button>`,
        )
        .join(
          "",
        )}<button type="button" class="ltp-lupa" data-ltp-lupa="1" aria-label="Procurar por destino">${SVG_LUPA}<span>Destino</span></button>`;
    }
    function desenharFiltros() {
      const el = container.querySelector(".ltp-filter");
      if (el) el.innerHTML = filtrosHtml();
    }

    // As estações da linha, pela ordem dela a partir daqui, com o próximo
    // comboio que lá para.
    function desenharProcura() {
      const listEl = container.querySelector("[data-ltp-list]");
      if (!listEl) return;
      const chave = (v) =>
        String(v)
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      const q = chave(ctrl.procura);
      const items = (ctrl.model ? ctrl.model.items : []).filter(
        (d) => !ctrl.fromTs || d.ts >= ctrl.fromTs,
      );
      const html = STATIONS.filter(
        (s) => s.key !== station.key && chave(s.name).includes(q),
      )
        .map((s) => {
          const d = items.find((x) => chegadaA(x, station, s.key) != null);
          return `<button type="button" class="ltp-destino" data-ltp-para="${s.key}"><b>${esc(s.name)}</b><span>${
            d ? `próximo às ${esc(d.timeStr)}` : ctrl.model ? "sem mais hoje" : ""
          }</span></button>`;
        })
        .join("");
      listEl.innerHTML =
        html ||
        `<div class="ltp-empty"><p class="ltp-empty-t">A Fertagus não para aí</p>
           <p class="ltp-empty-s">Só aparecem as estações da linha da Fertagus.</p></div>`;
    }

    function abrirProcura() {
      ctrl.procura = "";
      ctrl.para = null;
      paint(true);
      // Num ecrã tátil o teclado tapava metade das estações, e são só 13:
      // escolhe-se com o dedo. Quem quiser escrever toca no campo.
      if (window.matchMedia && matchMedia("(pointer:fine)").matches) {
        const i = container.querySelector("[data-ltp-q]");
        if (i) i.focus({ preventScroll: true });
      }
      window.LTEvento?.("partidas_procura_abrir");
    }
    function irPara(key) {
      window.LTEvento?.("partidas_destino_escolher");
      ctrl.para = key;
      ctrl.procura = null;
      // O destino diz mais do que o sentido.
      ctrl.dest = null;
      ctrl.destStrict = false;
      paint(true);
    }
    function fecharProcura() {
      ctrl.para = null;
      ctrl.procura = null;
      paint(true);
      const b = container.querySelector("[data-ltp-lupa]");
      if (b) b.focus({ preventScroll: true });
    }

    function buildShell() {
      container.innerHTML = `
        <div class="ltp-wrap ltp-procura">
          <div data-ltp-from></div>
          <div data-ltp-state></div>
          <div class="ltp-filter" role="group" aria-label="Filtrar por destino">${filtrosHtml()}</div>
          <div class="ltp-list" data-ltp-list></div>
          <div class="ltp-foot" data-ltp-foot></div>
        </div>`;

      // Cruz da barra "a partir de": volta a mostrar tudo.
      container.addEventListener("click", (e) => {
        if (!e.target.closest("[data-ltp-from-clear]")) return;
        ctrl.fromTs = null;
        updateFromBar();
        paint();
      });

      // Filtro — toggle + reconciliar (sem rebuild). Delegado: a linha troca
      // com o campo da lupa.
      const filtro = container.querySelector(".ltp-filter");
      filtro.addEventListener("click", (e) => {
        if (e.target.closest("[data-ltp-lupa]")) return abrirProcura();
        if (e.target.closest("[data-ltp-lupa-x]")) return fecharProcura();
        const b = e.target.closest("[data-ltp-dir-btn]");
        if (!b) return;
        const d = b.dataset.ltpDirBtn;
        if (ctrl.dest !== d) {
          // Carregar num destino selecciona-o, não acumula com o anterior.
          ctrl.dest = d;
          ctrl.destStrict = false;
        } else if (d === "coina" && !ctrl.destStrict) {
          // Segundo toque seguido em Coina: só os que terminam lá.
          ctrl.destStrict = true;
        } else {
          // Terceiro toque (ou segundo nos outros): volta a mostrar tudo, para
          // haver sempre saída pelo mesmo botão.
          ctrl.dest = null;
          ctrl.destStrict = false;
        }
        paint();
      });
      filtro.addEventListener("input", (e) => {
        if (!e.target.matches("[data-ltp-q]")) return;
        ctrl.procura = e.target.value;
        desenharProcura();
      });
      filtro.addEventListener("keydown", (e) => {
        if (!e.target.matches("[data-ltp-q]")) return;
        if (e.key === "Escape") {
          e.stopPropagation(); // no mapa, o Escape fechava o painel
          fecharProcura();
        } else if (e.key === "Enter" && ctrl.procura.trim()) {
          const b = container.querySelector("[data-ltp-para]");
          if (b) irPara(b.dataset.ltpPara);
        }
      });

      // Clique nos cartões — delegação (1 listener, sobrevive ao reconcile).
      const listEl = container.querySelector("[data-ltp-list]");
      listEl.addEventListener("click", (e) => {
        const p = e.target.closest("[data-ltp-para]");
        if (p) return irPara(p.dataset.ltpPara);
        const card = e.target.closest("[data-ltp-train]");
        if (!card) return;
        e.preventDefault();
        const id = card.dataset.ltpTrain;
        const dep = (ctrl.model ? ctrl.model.items : []).find(
          (x) => String(x.id) === String(id),
        );
        handleClick(dep);
      });

      // Skeleton inicial
      let sk = "";
      for (let i = 0; i < 4; i++)
        sk += `<div class="ltp-skel ltp-skelrow" style="height:104px;margin-bottom:.6rem"></div>`;
      listEl.innerHTML = sk;
      ctrl._built = true;
    }

    // Barra "Partidas a partir das XX:XX". Só aparece se a hora ainda estiver
    // à frente: filtrar por uma hora já passada não esconde nada, e a barra
    // seria ruído.
    function updateFromBar() {
      const el = container.querySelector("[data-ltp-from]");
      if (!el) return;
      const activo = ctrl.fromTs && ctrl.fromTs > Date.now() + 60000;
      const html = activo
        ? `<div class="ltp-bar ltp-bar-from">
             ${SVG_CLOCK}
             <span>Partidas a partir das ${fmtHM(ctrl.fromTs)}</span>
             <button type="button" class="ltp-from-x" data-ltp-from-clear="1"
               aria-label="Mostrar todas as partidas" title="Mostrar todas">${SVG_X_SMALL}</button>
           </div>`
        : "";
      if (el.innerHTML !== html) el.innerHTML = html;
    }

    function updateState() {
      const stateEl = container.querySelector("[data-ltp-state]");
      if (!stateEl) return;
      const m = ctrl.model;
      let html = "";
      if (m && m.offline)
        html = `<div class="ltp-bar">${SVG_WIFI}<span>Sem ligação · Horário programado</span></div>`;
      else if (m && m.ipDown)
        html = `<div class="ltp-bar">${SVG_SERVER}<span>Informação em Tempo Real Indisponível - Visite o Mapa</span></div>`;
      if (stateEl.innerHTML !== html) stateEl.innerHTML = html;
    }
    function updateFilterPressed() {
      container.querySelectorAll("[data-ltp-dir-btn]").forEach((b) => {
        const id = b.dataset.ltpDirBtn;
        const escolhido = ctrl.dest === id;
        // O primeiro toque em Coina mostra tudo o que vai para sul, o que
        // inclui os comboios para Setúbal — por isso o Setúbal também aparece
        // aceso. Não é o destino escolhido, é um destino incluído: carregar
        // nele aperta para só Setúbal, em vez de desligar.
        const incluido =
          id === "setubal" && ctrl.dest === "coina" && !ctrl.destStrict;
        const on = escolhido || incluido;
        // O estado restrito tem de se ver: sem isto os dois níveis de Coina
        // eram indistinguíveis e o segundo toque parecia não fazer nada.
        const strict = escolhido && id === "coina" && ctrl.destStrict;
        const lbl = b.querySelector("[data-ltp-dir-label]");
        if (lbl) {
          const txt = strict
            ? "Só Coina"
            : DEST_BTNS.find((x) => x.id === id).label;
          if (lbl.textContent !== txt) lbl.textContent = txt;
        }
        b.classList.toggle("ltp-dir-strict", !!strict);
        b.classList.toggle("ltp-dir-incluido", !!incluido);
        const nome = DEST_BTNS.find((x) => x.id === id).label;
        b.setAttribute(
          "title",
          incluido
            ? "Incluído no sentido sul · toca para ver só Setúbal"
            : escolhido
              ? strict
                ? "A mostrar só os que terminam em Coina · toca para ver todos"
                : id === "coina"
                  ? "A mostrar tudo para sul · toca para ver só os que terminam em Coina"
                  : "A mostrar só " + nome + " · toca para ver todos"
              : "Ver só " + nome,
        );
        const v = on ? "true" : "false";
        if (b.getAttribute("aria-pressed") !== v)
          b.setAttribute("aria-pressed", v);
      });
    }

    function paintMaintenance() {
      const mode = ctrl.maintenanceMode;
      container.innerHTML = `
        <div class="ltp-wrap ltp-fade">
          <div class="ltp-maint">
            <div style="display:flex;align-items:center;gap:.7rem;margin-bottom:.9rem;color:#f97316">
              ${SVG_WRENCH}
              <h3 style="font-size:.95rem;font-weight:700;color:inherit">${esc(mode.titulo || "Manutenção")}</h3>
            </div>
            <div style="font-size:11px;line-height:1.6;color:rgb(113,113,122)">${mode.texto || "Serviço temporariamente em manutenção."}</div>
          </div>
        </div>`;
      ctrl._built = false; // próximo paint normal reconstrói o shell
      ctrl._maintBuilt = true;
    }

    // trocou: a lupa abriu, fechou ou escolheu — a linha dos filtros é outra e
    // a lista começa de novo.
    function paint(trocou) {
      if (ctrl._destroyed) return;
      if (ctrl.maintenanceMode) {
        if (!ctrl._maintBuilt) paintMaintenance();
        return;
      }
      ctrl._maintBuilt = false;
      if (!ctrl._built) buildShell();

      updateFromBar();
      updateState();
      const lista = container.querySelector("[data-ltp-list]");
      if (trocou === true) {
        desenharFiltros();
        if (lista) lista.innerHTML = "";
        // A lista encolhe ou cresce: o campo tem de ficar à vista.
        container
          .querySelector(".ltp-filter")
          .scrollIntoView({ block: "nearest" });
      }
      updateFilterPressed();

      if (ctrl.procura != null) {
        desenharProcura();
        const pe = container.querySelector("[data-ltp-foot]");
        if (pe) pe.textContent = "";
        return;
      }

      const noNet = !!(ctrl.model && (ctrl.model.offline || ctrl.model.ipDown));
      const deps = desiredDeps();
      const listEl = container.querySelector("[data-ltp-list]");
      if (listEl) reconcileList(listEl, deps, noNet, chegaDe);

      const footEl = container.querySelector("[data-ltp-foot]");
      if (footEl) {
        const txt = deps.length
          ? `${deps.length} ${deps.length === 1 ? "partida" : "partidas"}`
          : "";
        if (footEl.textContent !== txt) footEl.textContent = txt;
      }

      // Lista vazia por causa do filtro é diferente de não haver serviço: a
      // pessoa tem de perceber que o botão para ver tudo está ali em cima.
      if (!deps.length && ctrl.para && listEl) {
        listEl.innerHTML = `<div class="ltp-empty">
          <p class="ltp-empty-t">Sem mais comboios para ${esc(BY_KEY[ctrl.para].name)}</p>
          <p class="ltp-empty-s">${ctrl.fromTs ? "A partir da hora escolhida. " : ""}Fecha a procura para ver as outras partidas.</p></div>`;
      } else if (!deps.length && ctrl.fromTs && listEl) {
        const total = (ctrl.model ? ctrl.model.items : []).filter(
          matchesDest,
        ).length;
        listEl.innerHTML = `<div class="ltp-empty">
          <p class="ltp-empty-t">Sem partidas depois das ${esc(fmtHM(ctrl.fromTs))}</p>
          <p class="ltp-empty-s">${
            total
              ? "Há partidas mais cedo. Fecha o aviso em cima para as ver."
              : "Não há mais partidas hoje a partir desta estação."
          }</p></div>`;
      }
    }

    async function refresh(showSkeleton) {
      if (ctrl._destroyed) return;
      if (showSkeleton && !ctrl._built && !ctrl.maintenanceMode) buildShell();
      // Manutenção tem prioridade (se a deteção estiver ativa).
      if (opts.detectMaintenance) {
        const mode = await fetchMaintenance();
        if (ctrl._destroyed) return;
        ctrl.maintenanceMode = mode || null;
        if (mode) {
          paint();
          return;
        }
      }
      const model = await fetchStationModel(station);
      if (ctrl._destroyed) return;
      ctrl.model = model;
      paint();
    }

    // O cartão do comboio em que se vai muda logo, sem esperar pelo refresh.
    const aoMudarViagem = () => {
      if (ctrl._built && ctrl.model) paint();
    };
    window.addEventListener("lt:viagem", aoMudarViagem);

    function destroy() {
      window.removeEventListener("lt:viagem", aoMudarViagem);
      ctrl._destroyed = true;
      if (ctrl._timer) clearInterval(ctrl._timer);
      ctrl._timer = null;
    }

    // Auto-refresh opcional (página). O mapa controla via ctrl.refresh().
    const autoMs = opts.autoRefresh == null ? 30000 : opts.autoRefresh;
    // O directionFilter antigo pode pedir "sul", que nas estações a sul de
    // Coina não tem botão: aí o equivalente é Setúbal.
    ctrl.dest = initialDest(opts.directionFilter);
    if (ctrl.dest && !ctrl.btns.some((b) => b.id === ctrl.dest))
      ctrl.dest = ctrl.dest === "coina" ? "setubal" : null;

    if (autoMs > 0) {
      ctrl._timer = setInterval(() => {
        if (document.hidden) return;
        refresh(false);
      }, autoMs);
    }

    loadLigacoes(); // em paralelo: só é preciso ao abrir um comboio
    buildShell();
    refresh(false);

    ctrl.refresh = refresh;
    ctrl.destroy = destroy;
    ctrl.paint = paint;
    ctrl.el = container;
    // Permite acender ou apagar o filtro sem voltar a montar o painel.
    ctrl.setFromTime = function (ts) {
      ctrl.fromTs =
        typeof ts === "number" && isFinite(ts)
          ? ts + TRANSFER_MARGIN_MIN * 60000
          : null;
      if (ctrl._built) {
        updateFromBar();
        paint();
      }
    };
    return ctrl;
  }

  // ═══ API PÚBLICA ════════════════════════════════════════════════════════════
  window.Partidas = {
    mount,
    STATIONS,
    resolveStationByApiId,
    resolveStationByApiName,
    resolveStationByName,
    listStations,
    loadTrainNodes,
    loadTrain,
    loadLigacoes,
    // Tipos de ligação (metro, cm, cp, mts, …) de uma estação, depois de
    // loadLigacoes() resolver. Aceita a chave ou o nome da estação.
    ligacoesDe: (keyOrName) => {
      if (!ligacoesPorEstacao) return [];
      const st = BY_KEY[keyOrName] || resolveStationByName(keyOrName);
      return st ? (ligacoesPorEstacao.get(st.key) || []).slice() : [];
    },
    // utilitários expostos para testes/integração
    _fetchStationModel: fetchStationModel,
    _fetchMaintenance: fetchMaintenance,
    _buildOfflineForStation: buildOfflineForStation,
    _depFromEndpoint: depFromEndpoint,
    _parseTimeHHMMSS: parseTimeHHMMSS,
    _ensureStatic: ensureStatic,
  };
})();
