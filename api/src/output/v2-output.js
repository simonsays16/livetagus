/**
 * v2-output.js
 * Serializador da API v2 (/v2/...). Converte o estado do motor (o mesmo que a
 * v1 serve) num formato curto, só com o que a app usa.
 *
 * REGRAS
 * ─────────────────────────────────────────────────────────────────────────────
 *   • PURO em relação ao motor: lê os objetos do OUTPUT_CACHE / extras /
 *     futureTrains / abnormalRoutes e NUNCA os altera. A v1 continua igual.
 *   • Horas em "HH:MM:SS" (hora de Lisboa, como na v1). Cada nó leva:
 *       hp  hora programada (partida)
 *       he  hora estimada (nós futuros) ou real (nós já passados)
 *       d   atraso em segundos = he − hp
 *   • Estados numéricos (sem texto livre):
 *       0 programado · 1 em circulação · 2 possível perturbação
 *       3 suprimido  · 4 realizado     · 9 sem informação
 *   • Cor do anel no mapa (vehicle-positions):
 *       0 verde (< 3 min) · 1 amarelo (3–9 min) · 2 laranja (perturbação)
 *       3 vermelho (≥ 10 min)
 *   • Vehicle Stop Status (GTFS-RT): 0 INCOMING_AT · 1 STOPPED_AT ·
 *     2 IN_TRANSIT_TO, com a estação de referência em `s` (EstacaoID da IP).
 *   • Sentido: "norte" = sentido Lisboa, "sul" = sentido Margem.
 */

"use strict";

const Geo = require("../realtime/gtfs-geo.js");
const { STATIONS } = require("./estacao-endpoint.js");

// ─── ESTAÇÕES ────────────────────────────────────────────────────────────────

const normName = (s) =>
  String(s || "")
    .toUpperCase()
    .replace(/-A$/, "")
    .trim();

const BY_KEY = {};
const BY_APINAME = {};
const BY_ID = {};
for (const s of STATIONS) {
  BY_KEY[s.key] = s;
  BY_APINAME[normName(s.apiName)] = s;
  BY_ID[String(s.apiId)] = s;
}

/** EstacaoID da IP a partir de uma chave ("pragal"), nome IP ou id. */
const stationId = (ref) => {
  if (ref == null) return null;
  const r = String(ref);
  const s = BY_ID[r] || BY_KEY[r] || BY_APINAME[normName(r)] || null;
  return s ? s.apiId : null;
};

// ─── HORAS ───────────────────────────────────────────────────────────────────

/** "HH:MM" | "HH:MM:SS" → segundos desde as 00:00. Placeholders → null. */
const toSec = (hms) => {
  if (typeof hms !== "string") return null;
  const m = hms.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return +m[1] * 3600 + +m[2] * 60 + (m[3] ? +m[3] : 0);
};

const pad = (n) => String(n).padStart(2, "0");

const fromSec = (s) => {
  const x = ((Math.round(s) % 86400) + 86400) % 86400;
  return `${pad(Math.floor(x / 3600))}:${pad(Math.floor((x % 3600) / 60))}:${pad(x % 60)}`;
};

/** Normaliza para "HH:MM:SS"; null se não for uma hora. */
const hms = (str) => {
  const s = toSec(str);
  return s == null ? null : fromSec(s);
};

/** Diferença a − b em segundos, tolerante à meia-noite (±12 h). */
const diffS = (a, b) => {
  const sa = toSec(a);
  const sb = toSec(b);
  if (sa == null || sb == null) return 0;
  return ((((sa - sb) % 86400) + 86400 + 43200) % 86400) - 43200;
};

/** Segundos ordenáveis no dia de serviço (00:00–04:59 vão para o fim). */
const serviceSec = (str) => {
  const s = toSec(str);
  if (s == null) return Infinity;
  return s < 5 * 3600 ? s + 86400 : s;
};

// ─── ESTADOS ─────────────────────────────────────────────────────────────────

/** Estado de um comboio do OUTPUT_CACHE (SituacaoComboio + Live). */
const trainState = (train) => {
  const sit = String((train && train.SituacaoComboio) || "");
  if (/SUPRIMIDO/i.test(sit)) return 3;
  if (/perturba/i.test(sit)) return 2;
  if (/realizado/i.test(sit)) return 4;
  if (/sem (informa|dados)/i.test(sit)) return 9;
  return train && train.Live ? 1 : 0;
};

/**
 * Estado de um comboio fora da lista ao vivo (futureTrains da v1, ou o estado
 * do /estacao). Devolve [e] ou [e, atrasoS], ou null quando é "programado sem
 * atraso" (não vai na resposta).
 */
const stateFromText = (txt) => {
  const s = String(txt || "").trim();
  if (!s) return null;
  if (/SUPRIMIDO/i.test(s)) return [3];
  if (/realizado/i.test(s)) return [4];
  if (/perturba/i.test(s)) return [2];
  if (/sem (informa|dados)/i.test(s)) return [9];
  if (/atraso/i.test(s)) {
    const m = s.match(/(\d+)/);
    if (m && +m[1] > 0) return [0, +m[1] * 60];
  }
  return null; // Programado, A horas, Em circulação (não iniciado), …
};

// ─── SENTIDO ─────────────────────────────────────────────────────────────────

const ORDER = {};
STATIONS.forEach((s, i) => {
  ORDER[String(s.apiId)] = i;
  ORDER[normName(s.apiName)] = i;
});

/** "lisboa" | "margem" | null, a partir do comboio. */
const trainDirection = (train) => {
  if (!train) return null;
  if (train.direction === "lisboa" || train.direction === "margem")
    return train.direction;
  const nodes = Array.isArray(train.NodesPassagemComboio)
    ? train.NodesPassagemComboio
    : [];
  let first = null;
  let last = null;
  for (const n of nodes) {
    const i =
      ORDER[String(n && n.EstacaoID)] ?? ORDER[normName(n && n.NomeEstacao)];
    if (i == null) continue;
    if (first == null) first = i;
    last = i;
  }
  if (first != null && last != null && first !== last)
    return first < last ? "lisboa" : "margem";
  return null;
};

const DIR_OUT = { lisboa: "norte", margem: "sul" };
const DIR_IN = { norte: "lisboa", sul: "margem" };

// ─── NÓS ─────────────────────────────────────────────────────────────────────

/**
 * Nós de um comboio no formato v2 + `n` (quantos já passaram).
 * Nós dos extras podem não ter HoraProgramada/HoraReal: cai-se para a
 * HoraPrevista, como o normalizeNode do /estacao.
 */
const trainNodes = (train) => {
  const nodes = Array.isArray(train && train.NodesPassagemComboio)
    ? train.NodesPassagemComboio
    : [];
  const st = [];
  let n = 0;
  let seenFuture = false;
  for (const node of nodes) {
    if (!node) continue;
    const s = stationId(node.EstacaoID) || stationId(node.NomeEstacao);
    const hp = hms(node.HoraProgramada) || hms(node.HoraPrevista);
    const passed = !!node.ComboioPassou;
    const he =
      (passed ? hms(node.HoraReal) : null) || hms(node.HoraPrevista) || hp;
    if (s == null || hp == null) continue;
    st.push({ s, hp, he, d: diffS(he, hp) });
    if (passed && !seenFuture) n++;
    if (!passed) seenFuture = true;
  }
  return { n, st };
};

/** Atraso atual (s): o do próximo nó por passar. */
const currentDelay = ({ n, st }) => (n < st.length ? st[n].d : 0);

// ─── COR DO ANEL ─────────────────────────────────────────────────────────────

const colorOf = (e, delayS) => {
  if (e === 2) return 2;
  if (delayS >= 600) return 3;
  if (delayS >= 180) return 1;
  return 0;
};

// ─── SALTOS (trajeto anormal) ────────────────────────────────────────────────

const skippedIds = (skipped) => {
  const out = [];
  for (const sk of Array.isArray(skipped) ? skipped : []) {
    const id = stationId(sk && (sk.key || sk.nome)) || stationId(sk);
    if (id != null && !out.includes(id)) out.push(id);
  }
  return out;
};

// ─── COMBOIO ─────────────────────────────────────────────────────────────────

/**
 * @param {object} train  objeto do OUTPUT_CACHE / extras (v1)
 * @param {object} opts   { isBase: (id) => bool }
 */
const trainV2 = (train, opts = {}) => {
  const id = String(
    train["id-comboio"] != null ? train["id-comboio"] : train.id,
  );
  const { n, st } = trainNodes(train);
  const out = { id, e: trainState(train) };
  if (opts.isBase && !opts.isBase(id)) out.ex = 1;
  out.n = n;
  out.st = st;
  return out;
};

// ─── POSIÇÕES ────────────────────────────────────────────────────────────────

const VS = { INCOMING_AT: 0, STOPPED_AT: 1, IN_TRANSIT_TO: 2 };

/**
 * Campos que a v2 acrescenta a cada comboio do /v2/fertagus/vehicle-positions
 * (lat/lng/bearing continuam a vir da rota, iguais ao que já eram):
 *   c   cor do anel
 *   vs  Vehicle Stop Status
 *   s   estação a que o vs se refere (EstacaoID)
 *   r   1 = localização real (GPS). Hoje todas as posições são reais; quando a
 *       IP voltar haverá posições estimadas (r = 0).
 *   fim 1 = todas as paragens já passaram (viagem terminada). O mapa esconde o
 *       comboio mesmo que a TML ainda o mostre parado no terminal. Omitido
 *       enquanto a viagem decorre.
 *
 * @param {object} train  objeto do OUTPUT_CACHE
 * @param {object} dec    o mesmo comboio decorado (GtfsOutput.decorateTrain)
 */
const positionExtras = (train, dec) => {
  const out = {};
  try {
    const nodes = trainNodes(train);
    out.c = colorOf(trainState(train), currentDelay(nodes));

    const id = String(
      train["id-comboio"] != null ? train["id-comboio"] : train.id,
    );
    const veh = Geo.getVehicle(id);
    const g = dec && dec.gtfs_realtime ? dec.gtfs_realtime : null;
    const cur =
      (veh && veh.status && veh.status.current) ||
      (g && g.current_status) ||
      null;
    if (cur && VS[cur] != null) out.vs = VS[cur];

    const sKey = veh && veh.status ? veh.status.stopKey : null;
    const s =
      stationId(sKey) ||
      (nodes.n < nodes.st.length ? nodes.st[nodes.n].s : null);
    if (s != null) out.s = s;

    if (nodes.st.length > 0 && nodes.n >= nodes.st.length) out.fim = 1;
  } catch (e) {
    console.error("[V2] positionExtras:", e.message);
  }
  out.r = 1; // [PROVISÓRIO] todas reais enquanto a IP estiver bloqueada
  return out;
};

// ─── FEED POR SENTIDO ────────────────────────────────────────────────────────

const RESERVED = new Set(["futureTrains", "extratrains", "abnormalRoutes"]);

/**
 * @param {object} source     o que o /fertagus da v1 serve neste momento
 *                            (OUTPUT_CACHE, ou buildGpsLiveResponse no modo GPS)
 * @param {object} ctx {
 *   dir:            "norte" | "sul",
 *   extraTrains:    EXTRA_TRAINS_CACHE,
 *   futureTrains:   FUTURE_TRAINS_CACHE,
 *   abnormalRoutes: ABNORMAL_ROUTES_CACHE,
 *   dirOf:          (id) => "lisboa" | "margem" | null  (horário base/extras),
 *   isBase:         (id) => bool,
 * }
 */
const buildFeed = (source, ctx) => {
  const want = DIR_IN[ctx.dir];
  const trains = [];
  const seen = new Set();

  const consider = (train) => {
    if (!train || typeof train !== "object") return;
    const id = String(
      train["id-comboio"] != null ? train["id-comboio"] : train.id,
    );
    if (!id || seen.has(id)) return;
    const d = trainDirection(train) || ctx.dirOf(id);
    // Sem sentido conhecido (ex.: comboio vivo na TML ainda sem dados): vai
    // nos dois feeds.
    if (d && d !== want) return;
    seen.add(id);
    trains.push(trainV2(train, { isBase: ctx.isBase }));
  };

  for (const [k, v] of Object.entries(source || {})) {
    if (RESERVED.has(k)) continue;
    consider(v);
  }
  for (const v of Object.values(ctx.extraTrains || {})) consider(v);

  const inDir = (id) => {
    const d = ctx.dirOf(id);
    return !d || d === want;
  };

  const x = {};
  for (const [id, txt] of Object.entries(ctx.futureTrains || {})) {
    if (seen.has(String(id)) || !inDir(id)) continue;
    const v = stateFromText(txt);
    if (v) x[id] = v;
  }

  const ab = {};
  for (const [id, info] of Object.entries(ctx.abnormalRoutes || {})) {
    if (!inDir(id) && !seen.has(String(id))) continue;
    const ids = skippedIds(info && info.skipped);
    if (ids.length) ab[id] = ids;
  }
  // Comboios ao vivo marcados com saltos que ainda não estejam na cache.
  for (const v of Object.values(source || {})) {
    if (!v || !v._isAbnormalRoute) continue;
    const id = String(v["id-comboio"]);
    if (!seen.has(id) || ab[id]) continue;
    const ids = skippedIds(v._skippedStations);
    if (ids.length) ab[id] = ids;
  }

  return { trains, x, ab };
};

// ─── VIAGEM ──────────────────────────────────────────────────────────────────

const buildTrip = (train, ctx) => {
  const t = trainV2(train, { isBase: ctx.isBase });
  const id = t.id;
  const d = trainDirection(train) || ctx.dirOf(id);
  const out = { id, dir: d ? DIR_OUT[d] : null, e: t.e };
  if (t.ex) out.ex = 1;
  out.n = t.n;
  out.st = t.st;
  const abInfo = ctx.abnormalRoutes && ctx.abnormalRoutes[id];
  const ab = skippedIds(
    (abInfo && abInfo.skipped) ||
      (train._isAbnormalRoute && train._skippedStations),
  );
  if (ab.length) out.ab = ab;
  return out;
};

/**
 * Comboio que ainda não está ao vivo (programado, suprimido, realizado…): só
 * o estado, sem percurso — a app tem o horário. `a` = atraso previsto (s).
 */
const buildTripScheduled = (id, ctx) => {
  const d = ctx.dirOf(id);
  const out = { id: String(id), dir: d ? DIR_OUT[d] : null };
  const v = stateFromText(ctx.futureTrains && ctx.futureTrains[id]);
  out.e = v ? v[0] : 0;
  if (v && v[1]) out.a = v[1];
  const abInfo = ctx.abnormalRoutes && ctx.abnormalRoutes[id];
  const ab = skippedIds(abInfo && abInfo.skipped);
  if (ab.length) out.ab = ab;
  return out;
};

// ─── ESTAÇÃO ─────────────────────────────────────────────────────────────────

/**
 * Converte o payload do EstacaoEndpoint.buildStationPayload (o mesmo do
 * /estacao da v1) para o formato v2.
 */
const buildStop = (payload, ctx) => {
  const deps = [];
  for (const [list, dir] of [
    [payload.lisboa, "norte"],
    [payload.margem, "sul"],
  ]) {
    for (const t of Array.isArray(list) ? list : []) {
      const node = t.NodePassagem || {};
      const hp = hms(node.HoraProgramada) || hms(node.HoraPrevista);
      if (!hp) continue;
      let he;
      let d;
      if (t.AtrasoDinamico && typeof t.AtrasoEstacao === "number") {
        // Atraso dinâmico (GPS): manda o AtrasoEstacao, como na v1.
        d = Math.round(t.AtrasoEstacao);
        he = fromSec(toSec(hp) + d);
      } else {
        he = hms(node.HoraPrevista) || hp;
        d = diffS(he, hp);
      }
      const id = String(t["id-comboio"]);
      const dep = { id, dir, e: trainState(t) };
      if (ctx.isBase && !ctx.isBase(id)) {
        dep.ex = 1;
        const o = stationId(t.Origem);
        const de = stationId(t.Destino);
        if (o != null) dep.o = o;
        if (de != null) dep.de = de;
      }
      dep.hp = hp;
      dep.he = he;
      dep.d = d;
      deps.push(dep);
    }
  }
  deps.sort((a, b) => serviceSec(a.he) - serviceSec(b.he));

  const x = {};
  for (const [id, txt] of Object.entries(payload.futureTrains || {})) {
    const v = stateFromText(txt);
    if (v) x[id] = v;
  }
  const ab = {};
  for (const [id, info] of Object.entries(payload.abnormalRoutes || {})) {
    const ids = skippedIds(info && info.skipped);
    if (ids.length) ab[id] = ids;
  }

  return {
    stop: payload.estacao ? payload.estacao.id : null,
    deps,
    x,
    ab,
  };
};

// ─── DIA DE SERVIÇO ──────────────────────────────────────────────────────────

const SRC = {
  ip_crossref: "ip",
  static_fallback: "est",
  live_engine: "motor",
};

/**
 * Converte o payload interno do ServiceDayManager (buildDayPayloadStatic /
 * buildTodayPayload / cache) para o formato v2. Só exceções: suprimidos,
 * realizados, extras, números provisórios e saltos.
 */
const buildServiceDate = (p) => {
  const out = {
    ok: p && p.verified ? 1 : 0,
  };
  if (p && SRC[p.source]) out.src = SRC[p.source];
  out.fds = p && p.isWeekendOrHoliday ? 1 : 0;
  if (!p || !p.verified) return out;

  const x = {};
  for (const [id, estado] of Object.entries(p.future_train_array || {})) {
    if (estado === "Suprimido") x[id] = [3];
    else if (estado === "Realizado") x[id] = [4];
  }
  out.x = x;

  out.rep = { ...(p.replacements || {}) };

  const add = {};
  for (const id of p.extra_trains || []) {
    const det = (p.extra_trains_details || {})[id] || {};
    const a = {};
    if (det.direction === "lisboa" || det.direction === "margem")
      a.dir = DIR_OUT[det.direction];
    const o = stationId(det.origin);
    if (o != null) a.o = o;
    if (Array.isArray(det.expectedRoute)) {
      const st = det.expectedRoute.map(stationId).filter((v) => v != null);
      if (st.length) a.st = st;
    }
    // Hora de referência: partida da origem (changes.json / motor) ou
    // passagem em Corroios (descobertos pela IP).
    const hp = hms(det.departure);
    if (hp) {
      a.s =
        det.source === "ip_discovery"
          ? stationId("corroios")
          : o != null
            ? o
            : null;
      if (a.s == null) delete a.s;
      a.hp = hp;
    }
    add[id] = a;
  }
  out.add = add;

  const ab = {};
  for (const a of p.abnormal_routes || []) {
    const ids = skippedIds(a && a.skipped);
    if (a && ids.length) ab[String(a.id)] = ids;
  }
  out.ab = ab;
  return out;
};

module.exports = {
  // conversões
  trainState,
  stateFromText,
  trainDirection,
  trainNodes,
  trainV2,
  colorOf,
  positionExtras,
  // respostas
  buildFeed,
  buildTrip,
  buildTripScheduled,
  buildStop,
  buildServiceDate,
  // utilitários (testes)
  stationId,
  hms,
  diffS,
  DIR_OUT,
  DIR_IN,
};
