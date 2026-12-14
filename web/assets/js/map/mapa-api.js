/*
 * mapa-api.js
 * Comboios do mapa a partir da API v2 da LiveTagus e fallback offline com
 * base nos JSONs de horários.
 *
 * O mapa já não pede o feed geral. Quem está no mapa vem das posições
 * (mapa-live.js, vehicle-positions, de 5 em 5 s); o resto de cada comboio
 * (horas, estações, atraso) vem do horário base e, quando alguém abre o
 * comboio, da viagem (trip/:id), guardada em cache e refrescada enquanto o
 * painel estiver aberto. Os objetos devolvidos têm a mesma forma de antes.
 */

(function () {
  "use strict";

  // ─── CACHES DE DADOS OFFLINE ─────────────────────────────────────────
  let schedLisboa = null;
  let schedMargem = null;
  let holidays = null;
  let changesCache = null;

  // Modo offline forçado: enquanto ativo, NUNCA se contacta a API ao vivo.
  // Usado durante a manutenção (a API ao vivo alucina nesse período).
  let forcedOffline = false;
  function setOfflineMode(v) {
    forcedOffline = !!v;
  }
  function isOfflineMode() {
    return forcedOffline;
  }

  // ─── CHANGES MANAGER ─────────────────────────────────────────────────
  async function loadChanges() {
    if (changesCache !== null) return changesCache;
    try {
      const res = await fetch(MAPA.CHANGES_JSON + "?t=" + Date.now());
      if (!res.ok) throw new Error("HTTP " + res.status);
      changesCache = await res.json();
    } catch (e) {
      console.warn("[MapaApi] changes.json indisponível:", e.message);
      changesCache = { changes: [] };
    }
    return changesCache;
  }

  function getOperationalDateIso() {
    const d = new Date();
    if (d.getHours() < 5) d.setDate(d.getDate() - 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  async function getActiveChange() {
    const data = await loadChanges();
    const todayStr = getOperationalDateIso();
    return (
      (data.changes || []).find((c) => {
        const [start, end] = c.targetDates || [];
        return start && end && todayStr >= start && todayStr <= end;
      }) || null
    );
  }

  // ─── HOLIDAYS / WEEKEND ──────────────────────────────────────────────
  async function loadHolidays() {
    if (holidays !== null) return holidays;
    try {
      const res = await fetch(MAPA.HOLIDAYS_JSON + "?t=" + Date.now());
      if (!res.ok) throw new Error("HTTP " + res.status);
      holidays = await res.json();
    } catch (e) {
      holidays = {};
    }
    return holidays;
  }

  function isWeekendOrHoliday(date) {
    const d = new Date(date);
    if (d.getHours() < 5) d.setDate(d.getDate() - 1);
    const day = d.getDay();
    if (day === 0 || day === 6) return true;
    if (holidays) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      return !!holidays[`${y}-${m}-${dd}`];
    }
    return false;
  }

  // ─── LOAD DATA OFFLINE ───────────────────────────────────────────────
  // Um pedido de cada vez: o mapa.js pede os horários logo no arranque e o
  // primeiro fetchLiveTrains volta a pedi-los antes de terem chegado. Sem
  // isto, iam dois pedidos de cada ficheiro.
  let offlineEmCurso = null;
  function loadOfflineData() {
    if (!offlineEmCurso) {
      offlineEmCurso = carregarOffline().finally(() => {
        offlineEmCurso = null;
      });
    }
    return offlineEmCurso;
  }

  async function carregarOffline() {
    const tasks = [];
    if (!schedLisboa) {
      tasks.push(
        fetch(MAPA.LISBOA_JSON)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            schedLisboa = j;
          })
          .catch((e) => console.warn("[MapaApi] Lisboa JSON:", e.message)),
      );
    }
    if (!schedMargem) {
      tasks.push(
        fetch(MAPA.MARGEM_JSON)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            schedMargem = j;
          })
          .catch((e) => console.warn("[MapaApi] Margem JSON:", e.message)),
      );
    }
    tasks.push(loadHolidays());
    tasks.push(loadChanges());
    await Promise.all(tasks);
  }

  // ─── DIRECTION ─────────────────────────────────────────────────────────
  function inferDirection(train) {
    const nodes = train.nodes || train.NodesPassagemComboio || [];
    const firstName = (
      (nodes[0] && nodes[0].NomeEstacao) ||
      train.Origem ||
      train.origem ||
      ""
    ).toUpperCase();
    return /ROMA/.test(firstName) ? "margem" : "lisboa";
  }

  // Paragens de uma viagem do horário base, pela ordem do sentido.
  function tripStops(trip, direction, now) {
    const order =
      direction === "margem"
        ? MAPA.STATION_ORDER.slice().reverse()
        : MAPA.STATION_ORDER.slice();
    const stops = [];
    for (const key of order) {
      const timeStr = trip[key];
      if (!timeStr) continue;
      const station = MAPA.STATION_BY_KEY[key];
      if (!station) continue;
      const d = window.MapaGeo.parseTimeHHMMSS(timeStr + ":00", now);
      if (!d) continue;
      stops.push({
        station,
        timeStr: timeStr + ":00",
        ts: d.getTime(),
      });
    }
    return stops;
  }

  // ─── OFFLINE: SYNTHESIZE TRAINS ──────────────────────────────────────
  function buildOfflineTrains(opts = {}) {
    const allForToday = !!opts.allForToday;
    const trains = [];
    const now = new Date();
    const nowTs = now.getTime();
    const isSpecialDay = isWeekendOrHoliday(now);

    const sources = [
      { data: schedLisboa, direction: "lisboa" },
      { data: schedMargem, direction: "margem" },
    ];

    for (const src of sources) {
      if (!src.data || !src.data.trips) continue;
      for (const trip of src.data.trips) {
        const hType = parseInt(trip.horario, 10);
        if (hType === 0 && isSpecialDay) continue;
        if (hType === 2 && !isSpecialDay) continue;

        const stops = tripStops(trip, src.direction, now);
        if (stops.length < 2) continue;

        if (!allForToday) {
          const startTs = stops[0].ts - 3 * 60 * 1000;
          const endTs = stops[stops.length - 1].ts + 3 * 60 * 1000;
          if (nowTs < startTs || nowTs > endTs) continue;
        } else {
          // Só mantém comboios cuja chegada final ainda não passou há muito
          const lastTs = stops[stops.length - 1].ts;
          if (nowTs > lastTs + 5 * 60 * 1000) continue;
        }

        const nodes = stops.map((s) => ({
          ComboioPassou: nowTs >= s.ts,
          HoraProgramada: s.timeStr,
          HoraReal: nowTs >= s.ts ? s.timeStr : "HH:MM:SS",
          AtrasoReal: 0,
          HoraPrevista: s.timeStr,
          EstacaoID: s.station.apiId,
          NomeEstacao: s.station.apiName,
        }));

        const carriages = isSpecialDay ? 4 : trip.carruagens || 4;
        const occupancy = isSpecialDay ? null : trip.ocupacao;

        const origem = stops[0].station.name;
        const destino = stops[stops.length - 1].station.name;

        trains.push({
          id: String(trip.id),
          numero: String(trip.id),
          origem,
          destino,
          operador: "FERTAGUS",
          nodes,
          dotStatus: "gray",
          statusText: "Horário Programado",
          delayMin: 0,
          isLive: false,
          isSuppressed: false,
          isOffline: true,
          isExtra: false,
          carriages,
          occupancy,
          direction: src.direction,
        });
      }
    }
    return trains;
  }

  // ─── ONLINE: PROCESS API TRAIN ────────────────────────────────────
  function processApiTrain(apiTrain, activeChange, isSpecialDay, isExtraTrain) {
    const nodes = apiTrain.NodesPassagemComboio || [];
    if (nodes.length === 0) return null;

    const id = String(apiTrain["id-comboio"]);
    const suppressed =
      (apiTrain.SituacaoComboio || "").toUpperCase().includes("SUPRIMIDO") ||
      (activeChange &&
        activeChange.suppressed &&
        activeChange.suppressed.map(String).includes(id));
    const isPerturbacao = /poss.{0,2}vel perturba/i.test(
      apiTrain.SituacaoComboio || "",
    );

    let delayMin = 0;
    const firstFuture =
      nodes.find((n) => !n.ComboioPassou) || nodes[nodes.length - 1];
    if (firstFuture) {
      const prog = window.MapaGeo.parseTimeHHMMSS(firstFuture.HoraProgramada);
      const prev = window.MapaGeo.parseTimeHHMMSS(firstFuture.HoraPrevista);
      if (prog && prev) {
        delayMin = Math.floor((prev.getTime() - prog.getTime()) / 60000);
      }
    }

    let dotStatus = "green";
    let statusText = "A Horas";
    if (suppressed) {
      dotStatus = "red";
      statusText = "Suprimido";
    } else if (isPerturbacao) {
      dotStatus = "orange";
      statusText = "Possível Perturbação";
    } else if (delayMin > 0) {
      dotStatus = "yellow";
      statusText = `Atraso ${delayMin} min`;
    } else if (apiTrain.Live) {
      dotStatus = "green";
      statusText = "A Horas";
    } else {
      dotStatus = "green";
      statusText = "Programado";
    }

    const origemStation = MAPA.resolveStationByApiName(apiTrain.Origem);
    const destinoStation = MAPA.resolveStationByApiName(apiTrain.Destino);
    const origem = origemStation ? origemStation.name : apiTrain.Origem || "—";
    const destino = destinoStation
      ? destinoStation.name
      : apiTrain.Destino || "—";

    let carriages = 4;
    let occupancy = null;
    const dbTrip = findDbTrip(id);
    if (dbTrip && !isExtraTrain) {
      carriages = isSpecialDay ? 4 : dbTrip.carruagens || 4;
      occupancy = isSpecialDay ? null : dbTrip.ocupacao;
    }
    if (isSpecialDay) {
      carriages = 4;
      occupancy = null;
    }
    if (isExtraTrain) {
      occupancy = apiTrain.Ocupacao != null ? apiTrain.Ocupacao : null;
    }

    const direction =
      apiTrain.direction || inferDirection({ nodes, Origem: apiTrain.Origem });

    return {
      id,
      numero: id,
      origem,
      destino,
      operador: apiTrain.Operador || "FERTAGUS",
      nodes,
      dotStatus,
      statusText,
      delayMin: Math.max(0, delayMin),
      isLive: !!apiTrain.Live,
      isSuppressed: suppressed,
      isOffline: false,
      isExtra: !!isExtraTrain,
      carriages,
      occupancy,
      direction,
      situacao: apiTrain.SituacaoComboio || "",
    };
  }

  function findDbTrip(id) {
    const sources = [schedLisboa, schedMargem];
    for (const src of sources) {
      if (!src || !src.trips) continue;
      const match = src.trips.find((t) => String(t.id) === String(id));
      if (match) return match;
    }
    return null;
  }

  // Viagem do horário base + sentido (lisboa/margem), ou null.
  function findDbTripDir(id) {
    const sources = [
      { data: schedLisboa, direction: "lisboa" },
      { data: schedMargem, direction: "margem" },
    ];
    for (const src of sources) {
      if (!src.data || !src.data.trips) continue;
      const match = src.data.trips.find((t) => String(t.id) === String(id));
      if (match) return { trip: match, direction: src.direction };
    }
    return null;
  }

  // ─── VIAGENS (trip/:id) ──────────────────────────────────────────────
  // Cache por comboio: { raw (v2), v1 (forma da v1), ts }. raw null = a API
  // não conhece o comboio (404). Pede-se quando alguém abre um comboio e,
  // depois, de 15 em 15 s enquanto o painel estiver aberto (mapa.js).
  const TRIPS = new Map();
  const TRIP_PEDIDOS = new Map(); // id -> Promise (um pedido de cada vez)
  // Uma viagem guardada há mais do que isto já não descreve onde o comboio
  // vai: no mapa passa a valer o horário base + a posição.
  const TRIP_FRESCA_MS = 45 * 1000;
  // Comboios no mapa sem horário base (extras): a viagem pede-se sozinha,
  // no máximo uma vez neste intervalo.
  const TRIP_EXTRA_MS = 60 * 1000;
  const TRIP_TENTADO = new Map(); // id -> ts do último pedido automático

  async function pedirViagem(id) {
    const A = window.LTApi;
    if (!A) return null;
    try {
      await loadOfflineData();
      const res = await A.get(A.PATHS.trip(id));
      if (res.status === 404) {
        const entry = { raw: null, v1: null, ts: Date.now() };
        TRIPS.set(id, entry);
        return entry;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const raw = await res.json();
      if (!raw || typeof raw !== "object" || raw.err) return null;
      const v1 = A.tripToV1(raw, { findTrip: findDbTrip });
      const entry = { raw, v1, ts: Date.now() };
      TRIPS.set(id, entry);
      return entry;
    } catch (e) {
      console.warn("[MapaApi] trip/" + id + " falhou:", e.message);
      return null; // fica a cache anterior, se houver
    }
  }

  // Pede (ou junta-se ao pedido em curso) a viagem de um comboio.
  // Devolve a entrada da cache, ou null se falhou.
  function loadTrip(id) {
    const key = String(id);
    if (forcedOffline) return Promise.resolve(null);
    if (TRIP_PEDIDOS.has(key)) return TRIP_PEDIDOS.get(key);
    const p = pedirViagem(key).finally(() => TRIP_PEDIDOS.delete(key));
    TRIP_PEDIDOS.set(key, p);
    return p;
  }

  function tripFresca(entry) {
    return !!entry && Date.now() - entry.ts <= TRIP_FRESCA_MS;
  }

  // ─── COMBOIOS DO MAPA (posições) ─────────────────────────────────────
  // Contexto do dia, atualizado a cada fetchLiveTrains (15 s).
  let ctxChange = null;
  let ctxSpecialDay = false;

  // Cor do anel (c) → estado do painel enquanto a viagem não chega.
  const DOT_POR_COR = ["green", "yellow", "orange", "yellow"];

  // Comboio em viagem a partir do horário base: as estações já passadas vêm
  // da posição (s = estação a que vai chegar / onde está parado). Serve até
  // haver viagem (trip/:id) — o painel pede-a ao abrir.
  function trainFromSchedule(id, pos) {
    const found = findDbTripDir(id);
    if (!found) return null;
    const now = new Date();
    const nowTs = now.getTime();
    const stops = tripStops(found.trip, found.direction, now);
    if (stops.length < 2) return null;

    const k =
      pos && pos.s != null
        ? stops.findIndex((s) => String(s.station.apiId) === String(pos.s))
        : -1;
    const nodes = stops.map((s, i) => {
      const passou = k >= 0 ? i < k : nowTs >= s.ts;
      return {
        ComboioPassou: passou,
        HoraProgramada: s.timeStr,
        HoraReal: passou ? s.timeStr : "HH:MM:SS",
        AtrasoReal: 0,
        HoraPrevista: s.timeStr,
        EstacaoID: s.station.apiId,
        NomeEstacao: s.station.apiName,
      };
    });

    const c = pos ? pos.c : null;
    const suppressed = !!(
      ctxChange &&
      ctxChange.suppressed &&
      ctxChange.suppressed.map(String).includes(String(id))
    );
    return {
      id: String(id),
      numero: String(id),
      origem: stops[0].station.name,
      destino: stops[stops.length - 1].station.name,
      operador: "FERTAGUS",
      nodes,
      dotStatus: suppressed ? "red" : DOT_POR_COR[c] || "green",
      statusText: suppressed
        ? "Suprimido"
        : c === 2
          ? "Possível Perturbação"
          : "A Horas",
      delayMin: 0,
      isLive: true,
      isSuppressed: suppressed,
      isOffline: false,
      isExtra: false,
      carriages: ctxSpecialDay ? 4 : found.trip.carruagens || 4,
      occupancy: ctxSpecialDay ? null : found.trip.ocupacao,
      direction: found.direction,
      situacao: "",
    };
  }

  // Comboio a partir da viagem em cache (só se trouxer o percurso).
  function trainFromTrip(entry) {
    if (!entry || !entry.raw || !entry.v1) return null;
    if (!entry.v1.NodesPassagemComboio.length) return null; // programado
    return processApiTrain(
      entry.v1,
      ctxChange,
      ctxSpecialDay,
      entry.raw.ex === 1,
    );
  }

  // Comboios a desenhar: um por posição (sem fim de viagem), como antes sem
  // os suprimidos. Viagem fresca → percurso real; senão horário base +
  // posição; sem horário base (extra) → viagem, mesmo antiga, pedida sozinha.
  function buildMapTrains() {
    const out = [];
    const live = window.MapaLive ? window.MapaLive.list() : [];
    const now = Date.now();
    for (const pos of live) {
      const id = String(pos.id);
      const entry = TRIPS.get(id);
      let train = null;
      if (tripFresca(entry)) train = trainFromTrip(entry);
      if (!train) train = trainFromSchedule(id, pos);
      if (!train) {
        train = trainFromTrip(entry);
        if (
          !tripFresca(entry) &&
          now - (TRIP_TENTADO.get(id) || 0) > TRIP_EXTRA_MS
        ) {
          TRIP_TENTADO.set(id, now);
          loadTrip(id);
        }
      }
      // Sem nada sobre o percurso ainda (como o /fertagus sem nós): fica de
      // fora até a viagem chegar.
      if (!train || train.isSuppressed) continue;
      train.isLive = true; // está a circular: tem posição
      train.c = pos.c;
      out.push(train);
    }
    return out;
  }

  // Estado de um programado (trip/:id sem percurso) aplicado ao comboio do
  // horário: suprimido, perturbação, atraso previsto, estações saltadas.
  // Realizado e sem informação ficam como horário.
  function withScheduledState(t, entry) {
    const raw = entry && entry.raw;
    if (!raw || Array.isArray(raw.st)) return t;
    const e = raw.e;
    if (e !== 0 && e !== 2 && e !== 3) return t;
    const atraso = e === 0 ? Math.floor((Number(raw.a) || 0) / 60) : 0;
    const saltadas = new Set(
      (entry.v1._skippedStations || []).map((s) => s.key),
    );
    const nodes = saltadas.size
      ? t.nodes.map((n) => {
          const st = MAPA.resolveStationByApiId(n.EstacaoID);
          return st && saltadas.has(st.key)
            ? Object.assign({}, n, { NaoPassa: true })
            : n;
        })
      : t.nodes;
    return Object.assign({}, t, {
      nodes,
      dotStatus:
        e === 3 ? "red" : e === 2 ? "orange" : atraso > 0 ? "yellow" : "green",
      statusText: entry.v1.SituacaoComboio,
      situacao: entry.v1.SituacaoComboio,
      delayMin: atraso,
      isSuppressed: e === 3,
      isPerturbacao: e === 2,
      isOffline: false,
    });
  }

  // Resultado com a forma de sempre, a partir do que já está em memória
  // (posições + viagens). Síncrono: o mapa.js chama-o a cada posição nova.
  function buildResult() {
    if (forcedOffline) return offlineResult();
    const trainsForMap = buildMapTrains();

    // Listagens: comboios do mapa + viagens frescas com percurso (ex.: ao vivo
    // sem posição) + horário do dia com o estado dos programados que já se
    // pediram (dedupe por id, por esta ordem).
    const fromTrips = [];
    for (const entry of TRIPS.values()) {
      if (!tripFresca(entry)) continue;
      const t = trainFromTrip(entry);
      if (t) fromTrips.push(t);
    }
    const offlineAll = buildOfflineTrains({ allForToday: true }).map((t) =>
      withScheduledState(t, TRIPS.get(t.id)),
    );
    const seen = new Set();
    const trainsForList = [];
    for (const t of [...trainsForMap, ...fromTrips, ...offlineAll]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      trainsForList.push(t);
    }

    return {
      trainsForMap,
      trainsForList,
      futureTrains: {},
      apiDown: !!(window.MapaLive && window.MapaLive.isOffline()),
      error: null,
    };
  }

  function offlineResult() {
    return {
      trainsForMap: buildOfflineTrains({ allForToday: false }),
      trainsForList: buildOfflineTrains({ allForToday: true }),
      futureTrains: {},
      apiDown: false,
      offline: true,
      error: null,
    };
  }

  // ─── PUBLIC: FETCH LIVE TRAINS ───────────────────────────────────────
  // opts.watch: ids cujas viagens se refrescam agora (o comboio aberto).
  async function fetchLiveTrains(opts) {
    await loadOfflineData();

    // ── MODO OFFLINE FORÇADO (manutenção) ──────────────────────────────
    // Não há qualquer pedido à API ao vivo. O mapa funciona só com os
    // horários (posições estimadas a partir da tabela).
    if (forcedOffline) return offlineResult();

    ctxChange = await getActiveChange();
    ctxSpecialDay = isWeekendOrHoliday(new Date());

    const watch = (opts && Array.isArray(opts.watch) ? opts.watch : []).filter(
      (id) => id != null && id !== "",
    );
    if (watch.length) await Promise.all(watch.map((id) => loadTrip(id)));

    return buildResult();
  }

  // ─── EXPORT ──────────────────────────────────────────────────────────
  window.MapaApi = {
    fetchLiveTrains,
    buildResult,
    loadTrip,
    loadOfflineData,
    buildOfflineTrains,
    isWeekendOrHoliday,
    getActiveChange,
    setOfflineMode,
    isOfflineMode,
    _findDbTrip: findDbTrip,
    _processApiTrain: processApiTrain,
    _inferDirection: inferDirection,
  };
})();
