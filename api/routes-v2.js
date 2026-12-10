"use strict";
// routes-v2.js — Rotas da API v2 (/v2/...). Formato curto, só com o que a app
// usa (ver src/output/v2-output.js). A v1 (routes.js) NÃO é tocada: estas
// rotas leem o mesmo estado do motor através do getState() e servem-no de
// outra forma.
//
// Autenticação: a mesma API_KEY da v1 (o mesmo protectRoute, recebido no ctx).
// Exceção: o /v2/fertagus/vehicle-positions continua no routes.js e aberto,
// porque a página inicial (home-map.js) o pede sem chave.
//
// Chamado pelo index.js DEPOIS do registerRoutes(), já com o Key Vault
// carregado.
const config = require("./config.js");
const { GPS_AUTONOMOUS_MODE } = config; // constante pura: seguro destruturar
const V2 = require("./src/output/v2-output.js");

module.exports = function registerRoutesV2(app, ctx) {
  const {
    protectRoute,
    AvisosManager,
    EstacaoEndpoint,
    GtfsOutput,
    ServiceDayManager,
    AnalyticsManager,
    GetLocation,
    MapAuthority,
    parseSmartTime,
    getOperationalInfo,
    getState,
  } = ctx;

  if (typeof protectRoute !== "function") {
    throw new Error("[ROUTES-V2] protectRoute em falta no ctx.");
  }

  const BASE = "/v2/fertagus";

  // ─── AJUDAS ───────────────────────────────────────────────────────────────

  const maxAge = (res, s) => res.set("Cache-Control", `public, max-age=${s}`);

  const envelope = (sd) => ({
    v: 2,
    ts: Math.floor(Date.now() / 1000),
    sd: sd || getOperationalInfo().operationalDateStr,
  });

  // Mesma regra da v1: com a IP em baixo e SEM modo GPS não há dados.
  // Com IP_BLOCKED o IP_IS_DOWN nunca chega a true (o fetch nem é feito) e o
  // modo GPS serve os dados — como no /fertagus.
  const ipDown = (st) => st.IP_IS_DOWN && !GPS_AUTONOMOUS_MODE;
  const sendIpDown = (res) => res.status(503).json({ err: "IP_DOWN" });

  // O mesmo que o /fertagus serve neste momento.
  const liveSource = (st) =>
    GPS_AUTONOMOUS_MODE
      ? MapAuthority.buildGpsLiveResponse(st.OUTPUT_CACHE)
      : st.OUTPUT_CACHE;

  // Sentido e "é do horário base?" por id (horário base + extras dinâmicos).
  const lookups = (st) => {
    const dir = new Map();
    for (const t of st.RICH_SCHEDULE || []) {
      if (t && t.id != null) dir.set(String(t.id), t.direction || null);
    }
    const dyn = st.DYNAMIC_EXTRA_SCHEDULE || {};
    return {
      isBase: (id) => dir.has(String(id)),
      dirOf: (id) => {
        const k = String(id);
        if (dir.has(k)) return dir.get(k);
        const e = dyn[k];
        return e && (e.direction === "lisboa" || e.direction === "margem")
          ? e.direction
          : null;
      },
    };
  };

  const RESERVED = new Set(["futureTrains", "extratrains", "abnormalRoutes"]);

  // ─── FERTAGUS ─────────────────────────────────────────────────────────────

  // Feed de um sentido (a app pede um de cada vez). O feed dos dois sentidos
  // é interno: o /v2/fertagus/feed que já existe no routes.js fica como está
  // e o Nginx não o expõe.
  app.get(`${BASE}/feed/:dir`, protectRoute, (req, res) => {
    const dir = String(req.params.dir || "").toLowerCase();
    if (dir !== "norte" && dir !== "sul") {
      return res.status(404).json({ err: "BAD_DIR" });
    }
    const st = getState();
    if (ipDown(st)) return sendIpDown(res);

    const lk = lookups(st);
    const body = V2.buildFeed(liveSource(st), {
      dir,
      extraTrains: st.EXTRA_TRAINS_CACHE,
      futureTrains: st.FUTURE_TRAINS_CACHE,
      abnormalRoutes: st.ABNORMAL_ROUTES_CACHE,
      dirOf: lk.dirOf,
      isBase: lk.isBase,
    });
    maxAge(res, 2);
    res.json({ ...envelope(), ...body });
  });

  // Um comboio (painel de detalhes; o mapa pede-o ao tocar num comboio).
  // Ao vivo ou extra: percurso completo (st). Programado (horário base ou
  // futureTrains), ainda sem estar ao vivo: só o estado, sem `st` — a app
  // monta o percurso a partir do horário.
  app.get(`${BASE}/trip/:id`, protectRoute, (req, res) => {
    const id = String(req.params.id || "");
    if (!/^\d{3,6}$/.test(id)) return res.status(400).json({ err: "BAD_ID" });

    const st = getState();
    if (ipDown(st)) return sendIpDown(res);

    const src = liveSource(st);
    let train = !RESERVED.has(id) && src ? src[id] : null;
    if (!train && st.EXTRA_TRAINS_CACHE) train = st.EXTRA_TRAINS_CACHE[id];

    const lk = lookups(st);
    if (!train) {
      const known =
        lk.isBase(id) ||
        (st.FUTURE_TRAINS_CACHE && st.FUTURE_TRAINS_CACHE[id] !== undefined);
      if (!known) return res.status(404).json({ err: "TRIP_UNKNOWN" });
      maxAge(res, 2);
      return res.json({
        ...envelope(),
        ...V2.buildTripScheduled(id, {
          dirOf: lk.dirOf,
          futureTrains: st.FUTURE_TRAINS_CACHE,
          abnormalRoutes: st.ABNORMAL_ROUTES_CACHE,
        }),
      });
    }

    const body = V2.buildTrip(train, {
      dirOf: lk.dirOf,
      isBase: lk.isBase,
      abnormalRoutes: st.ABNORMAL_ROUTES_CACHE,
    });
    maxAge(res, 2);
    res.json({ ...envelope(), ...body });
  });

  // Próximas partidas numa estação. Usa o mesmo construtor do /estacao.
  app.get(`${BASE}/stop/:id`, protectRoute, (req, res) => {
    const st = getState();
    if (ipDown(st)) return sendIpDown(res);

    const station = EstacaoEndpoint.resolveStation(req.params.id);
    if (!station) return res.status(404).json({ err: "STOP_UNKNOWN" });

    const payload = EstacaoEndpoint.buildStationPayload(station, {
      OUTPUT_CACHE: st.OUTPUT_CACHE,
      EXTRA_TRAINS_CACHE: st.EXTRA_TRAINS_CACHE,
      GtfsOutput,
      FUTURE_TRAINS_CACHE: st.FUTURE_TRAINS_CACHE,
      ABNORMAL_ROUTES_CACHE: st.ABNORMAL_ROUTES_CACHE,
      RICH_SCHEDULE: st.RICH_SCHEDULE,
      DYNAMIC_EXTRA_SCHEDULE: st.DYNAMIC_EXTRA_SCHEDULE,
      parseSmartTime,
      now: new Date(),
      ipDown: st.IP_IS_DOWN,
      operationalDate: getOperationalInfo().operationalDateStr,
      limit: req.query.limit ? parseInt(req.query.limit, 10) : undefined,
    });

    const lk = lookups(st);
    maxAge(res, 5);
    res.json({
      ...envelope(),
      ...V2.buildStop(payload, { isBase: lk.isBase }),
    });
  });

  // O que muda num dia (hoje até hoje + WINDOW_DAYS). Usa os mesmos
  // construtores do service-day; só muda o formato da resposta.
  let todayMemo = { date: null, ts: 0, payload: null };
  const TODAY_TTL_MS = 15000;

  app.get(`${BASE}/service-date/:date`, protectRoute, (req, res) => {
    const date = String(req.params.date || "");
    if (!ServiceDayManager._isValidDateStr(date)) {
      return res.status(400).json({ err: "BAD_DATE" });
    }

    const todayStr = getOperationalInfo().operationalDateStr;
    const dayMs = (s) => {
      const [y, m, d] = s.split("-").map(Number);
      return Date.UTC(y, m - 1, d);
    };
    const diff = Math.round((dayMs(date) - dayMs(todayStr)) / 86400000);
    const fds = getOperationalInfo(new Date(`${date}T12:00:00`))
      .isWeekendOrHoliday
      ? 1
      : 0;

    if (diff < 0 || diff > ServiceDayManager.WINDOW_DAYS) {
      maxAge(res, 300);
      return res.json({ ...envelope(date), ok: 0, fds });
    }

    let payload = null;
    try {
      if (date === todayStr) {
        if (
          todayMemo.date === date &&
          Date.now() - todayMemo.ts < TODAY_TTL_MS
        ) {
          payload = todayMemo.payload;
        } else {
          payload = ServiceDayManager.buildTodayPayload(date, Date.now());
          todayMemo = { date, ts: Date.now(), payload };
        }
      } else {
        const cache = ServiceDayManager._cache() || {};
        payload =
          cache[date] ||
          ServiceDayManager.buildDayPayloadStatic(date, Date.now());
      }
    } catch (e) {
      console.error("[V2] service-date:", e.message);
      try {
        payload = ServiceDayManager.buildDayPayloadStatic(date, Date.now());
      } catch (_) {
        payload = null;
      }
    }

    maxAge(res, date === todayStr ? 30 : 300);
    if (!payload) return res.json({ ...envelope(date), ok: 0, fds });
    res.json({ ...envelope(date), ...V2.buildServiceDate(payload) });
  });

  // Estatísticas: o mesmo payload do /stats.
  app.get(`${BASE}/stats`, protectRoute, (req, res) => {
    maxAge(res, 60);
    res.json(AnalyticsManager.getStats());
  });

  // ─── GLOBAIS ──────────────────────────────────────────────────────────────

  // Avisos: EXATAMENTE o mesmo payload do /avisos (incluindo o "mode").
  app.get("/v2/alerts", protectRoute, (req, res) => {
    maxAge(res, 30);
    res.json(AvisosManager.getAvisos());
  });

  // Estado das fontes. Montado só com o estado em memória: nunca espera por
  // uma fonte externa, por isso responde mesmo com a IP e a TML em baixo.
  const SOURCES = {
    ip: { s: 0, c: null, desde: 0 },
    tml: { s: 0, c: null, desde: 0 },
  };
  let lastFertagusSeen = Date.now();
  const TML_STALE_MS = 2 * 60 * 1000;

  const setSource = (k, s, c, now) => {
    const cur = SOURCES[k];
    if (cur.c !== c) {
      cur.c = c;
      cur.desde = Math.floor(now / 1000);
    }
    cur.s = s;
  };

  const evalSources = () => {
    const now = Date.now();
    try {
      const st = getState();
      if (config.IP_BLOCKED) {
        // Bloqueio intencional. Com o modo GPS os dados vêm da TML: normal.
        setSource("ip", GPS_AUTONOMOUS_MODE ? 0 : 2, "IP_BLOCKED", now);
      } else if (st.IP_IS_DOWN) {
        if (GPS_AUTONOMOUS_MODE) setSource("ip", 1, "GPS_ONLY", now);
        else setSource("ip", 2, "IP_DOWN", now);
      } else {
        setSource("ip", 0, "IP_OK", now);
      }

      const md = GetLocation.getMapData();
      if (!md || md.erro) {
        setSource("tml", 2, "TML_DOWN", now);
      } else {
        if (Object.keys(md).length > 0) lastFertagusSeen = now;
        const h = new Date(now).getHours();
        const inService = h >= 6; // 06:00–23:59: há sempre comboios
        if (inService && now - lastFertagusSeen > TML_STALE_MS) {
          setSource("tml", 1, "TML_STALE", now);
        } else {
          setSource("tml", 0, "TML_OK", now);
        }
      }
    } catch (e) {
      console.error("[V2] status:", e.message);
    }
  };
  evalSources();
  const statusTimer = setInterval(evalSources, 5000);
  if (statusTimer.unref) statusTimer.unref();

  app.get("/v2/status", protectRoute, (req, res) => {
    maxAge(res, 5);
    res.json({
      v: 2,
      ts: Math.floor(Date.now() / 1000),
      gps: GPS_AUTONOMOUS_MODE ? 1 : 0,
      src: {
        ip: { ...SOURCES.ip },
        tml: { ...SOURCES.tml },
      },
    });
  });

  console.log("[ROUTES-V2] Rotas v2 registadas.");
};
