"use strict";
/**
 * matcher.js — Liga cada veículo do GPS a um número de comboio.
 *
 * COM A IP: o número do GPS não conta. Um veículo é o comboio que, segundo a
 * IP, chegou (ou partiu) à MESMA estação, no MESMO sentido, à MESMA hora
 * (descontado o atraso do GPS). O número declarado só desempata.
 *
 * SEM A IP: usa-se o número declarado se o sentido e a hora fizerem sentido;
 * senão, o horário que bate certo a ≤ 3 min; senão, fica sem horário (99xxx).
 *
 * De caminho mede-se o atraso do GPS: a diferença entre a hora do GPS e a da
 * IP para o mesmo acontecimento.
 */
const TOL_MS = 2 * 60 * 1000;
const CLEAR_MS = 60 * 1000; // vantagem mínima sobre o 2.º candidato
const CONTRA_MS = 3 * 60 * 1000;
const RECENT_MS = 10 * 60 * 1000;
const SCHED_MS = 3 * 60 * 1000;
const EARLY_MS = -8 * 60 * 1000;
const LATE_MS = 120 * 60 * 1000;
const MIN_SAMPLES = 8;
const MIN_LOCAL = 5;
const PLACE_M = 2000; // ~2 min de viagem; entre comboios há pelo menos 10
const ORIGIN_LATE_MS = 10 * 60 * 1000;

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

const createMatcher = ({ observer, log = console }) => {
  // Diferença GPS − IP por tipo de evento (ms). A entrada no perímetro é uns
  // segundos ANTES de parar e a saída uns segundos DEPOIS de arrancar; por
  // isso medem-se à parte e a média das duas é o atraso do GPS.
  const DEF = { arr: 18000, dep: 58000 };
  const samples = { arr: [], dep: [] };
  const off = (type) =>
    samples[type].length >= MIN_SAMPLES ? median(samples[type]) : DEF[type];
  // O perímetro muda de estação para estação: com medidas que cheguem, usa-se
  // o desvio dessa estação, nesse sentido.
  const local = new Map();
  const offAt = (ev) => {
    const a = local.get(`${ev.type}|${ev.key}|${ev.dir}`);
    return a && a.length >= MIN_LOCAL ? median(a) : off(ev.type);
  };
  const lagMs = () =>
    Math.max(0, Math.min(120000, (off("arr") + off("dep")) / 2));
  const learn = (ev, diff) => {
    if (diff < -60000 || diff > 180000) return;
    samples[ev.type].push(diff);
    if (samples[ev.type].length > 80) samples[ev.type].shift();
    const k = `${ev.type}|${ev.key}|${ev.dir}`;
    if (!local.has(k)) local.set(k, []);
    const a = local.get(k);
    a.push(diff);
    if (a.length > 20) a.shift();
  };

  /** Hora verdadeira estimada de um evento do GPS. */
  const trueTs = (ev) => ev.ts - offAt(ev);

  const ipTime = (trip, ev) => {
    const n = trip.nodes.find((x) => x.key === ev.key);
    return n ? (ev.type === "arr" ? n.arrR : n.depR) : null;
  };
  const schedTime = (trip, ev) => {
    const n = trip.nodes.find((x) => x.key === ev.key);
    return n ? (ev.type === "arr" ? n.arrS : n.depS) : null;
  };

  const bind = (v, trip, how) => {
    if (trip.vehicleId && trip.vehicleId !== v.id) {
      const old = observer.get(trip.vehicleId);
      if (old) old.tripId = null;
    }
    v.tripId = trip.id;
    v.how = how;
    v.confirms = how === "ip" || how === "origem" ? 1 : 0;
    v.boundTs = v.ts;
    v.contra = 0;
    trip.vehicleId = v.id;
    if (v.id !== trip.id)
      log.log(`[GPS] Veículo "${v.id}" é o comboio ${trip.id} (${how}).`);
  };
  const unbind = (v, trips, why) => {
    const t = trips.get(v.tripId);
    if (t && t.vehicleId === v.id) t.vehicleId = null;
    // Era engano: as horas que só ele deu deixam de valer.
    if (t && why) {
      for (const n of t.nodes) n.arrG = n.depG = null;
      t.inferred = -1;
    }
    if (v.tripId && why)
      log.log(`[GPS] Veículo "${v.id}" deixou de ser o ${v.tripId}: ${why}.`);
    v.tripId = null;
    v.confirms = 0;
    v.contra = 0;
  };

  const free = (trip, v) => {
    if (!trip.vehicleId || trip.vehicleId === v.id) return true;
    const o = observer.get(trip.vehicleId);
    // Uma ligação só declarada cede a uma provada pela IP.
    return !o || o.tripId !== trip.id || o.how !== "ip";
  };

  /** Melhor comboio para um evento, pela IP. null se não houver ou houver dúvida. */
  const byIp = (v, ev, trips) => {
    const c = [];
    for (const t of trips.values()) {
      if (t.dir !== ev.dir || t.pseudo || t.done || !free(t, v)) continue;
      const ip = ipTime(t, ev);
      if (ip == null) continue;
      const diff = Math.abs(trueTs(ev) - ip);
      if (diff <= TOL_MS) c.push({ t, diff });
    }
    if (!c.length) return null;
    c.sort((a, b) => a.diff - b.diff);
    if (c.length === 1 || c[1].diff - c[0].diff >= CLEAR_MS) return c[0].t;
    const said = c.find((x) => x.t.id === v.id);
    return said ? said.t : null;
  };

  const checkBound = (v, trips) => {
    const t = trips.get(v.tripId);
    if (!t || t.vehicleId !== v.id) return unbind(v, trips);
    for (const ev of v.events) {
      if (ev.seen) continue;
      if (ev.late) {
        ev.seen = true; // sem hora certa: não confirma nem desmente
        continue;
      }
      if (ev.dir !== t.dir) {
        // Antes de partir é o serviço anterior a acabar; depois é contradição.
        const n0 = t.nodes[0];
        ev.seen = true;
        if (trueTs(ev) > (n0.depR ?? n0.depS ?? Infinity) + 60000) v.contra++;
      } else {
        const ip = ipTime(t, ev);
        if (ip == null) continue; // a IP ainda não disse nada: fica pendente
        ev.seen = true;
        const diff = ev.ts - ip;
        if (Math.abs(diff - offAt(ev)) > CONTRA_MS) v.contra++;
        else {
          v.contra = 0;
          v.confirms = (v.confirms || 0) + 1;
          v.how = "ip";
          learn(ev, diff);
        }
      }
      if (v.contra >= 2) return unbind(v, trips, "duas contradições seguidas");
    }
  };

  /**
   * @param {Map} trips  viagens do dia (id → viagem)
   * @param {object} o   { now, ipOk, onGhost(v) → viagem sem horário | null }
   */
  const run = (trips, { now, ipOk, onGhost, placeOf }) => {
    for (const v of observer.all()) {
      if (v.tripId) checkBound(v, trips);
      if (v.tripId || !observer.isFresh(v, now)) continue;
      const evs = v.events.filter((e) => now - e.ts <= RECENT_MS && e.ts > (v.minTs || 0));

      if (ipOk) {
        for (let i = evs.length - 1; i >= 0; i--) {
          const t = evs[i].late ? null : byIp(v, evs[i], trips);
          if (t && t.id !== v.tripId) {
            bind(v, t, "ip");
            break;
          }
        }
        // Partida da origem: ainda não há nada da IP com que comparar. Serve o
        // número declarado se saiu da origem dele, no sentido e à hora dele.
        const own = !v.tripId && trips.get(v.id);
        if (own && !own.done && !own.pseudo && !own.suppressed && free(own, v)) {
          const n0 = own.nodes[0];
          const e = evs.find((x) => x.type === "dep" && x.key === n0.key && x.dir === own.dir);
          const late = e && n0.depS != null ? trueTs(e) - n0.depS : null;
          if (late != null && late >= -60000 && late <= ORIGIN_LATE_MS) bind(v, own, "origem");
          else if (placeOf && v.dir === own.dir && !v.contra) {
            // Já em viagem (a API arrancou, ou o sinal voltou): serve o número
            // declarado se está onde a IP diz que esse comboio devia estar.
            // Provisório: a IP confirma-o ou desmente-o nas estações seguintes.
            const m = placeOf(own, v.ts - lagMs());
            if (m != null && Math.abs(m - v.m) <= PLACE_M) bind(v, own, "posição");
          }
        }
        continue;
      }

      // ── Sem IP ──
      const said = trips.get(v.id);
      if (said && !said.done && free(said, v) && now >= said.nodes[0].depS - 15 * 60000) {
        const last = evs[evs.length - 1];
        if (!last) {
          if (v.dir === said.dir) bind(v, said, "declarado");
        } else if (last.dir === said.dir) {
          const s = schedTime(said, last);
          const diff = s == null ? null : trueTs(last) - s;
          if (diff == null || (diff >= EARLY_MS && diff <= LATE_MS))
            bind(v, said, "declarado");
        }
        if (v.tripId) continue;
      }
      // Número errado: precisa de duas estações seguidas no mesmo sentido.
      const keys = [...new Set(evs.map((e) => e.key))];
      if (keys.length < 2) continue;
      const last = evs[evs.length - 1];
      if (evs[evs.length - 2].dir !== last.dir) continue;
      // Ainda a caminho da origem para começar o serviço que declara.
      if (said && !said.done && last.dir !== said.dir && now < said.nodes[0].depS + 5 * 60000)
        continue;
      let best = null;
      for (const t of trips.values()) {
        if (t.dir !== last.dir || t.done || t.pseudo || t.vehicleId) continue;
        const s = schedTime(t, last);
        if (s == null) continue;
        const diff = Math.abs(trueTs(last) - s);
        if (diff <= SCHED_MS && (!best || diff < best.diff)) best = { t, diff };
      }
      if (best) bind(v, best.t, "horário");
      else if (onGhost) {
        const g = onGhost(v, last.dir);
        if (g) bind(v, g, "sem horário");
      }
    }
  };

  return {
    run,
    trueTs,
    lagMs,
    unbind,
    stats: () => ({
      atrasoGpsS: Math.round(lagMs() / 1000),
      amostras: samples.arr.length + samples.dep.length,
      medido: samples.arr.length >= MIN_SAMPLES && samples.dep.length >= MIN_SAMPLES,
    }),
  };
};

module.exports = { createMatcher };
