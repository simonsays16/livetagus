"use strict";
/**
 * identificar.js — Que veículo do GPS é que comboio.
 *
 * O número que o GPS declara não chega: às vezes vem errado. Um veículo é o
 * comboio que, segundo a IP, passou na MESMA estação, no MESMO sentido, à
 * MESMA hora. Enquanto isso não se sabe, aceita-se o número declarado se o
 * veículo estiver onde esse comboio devia estar (provisório: a IP confirma-o
 * ou desmente-o nas estações seguintes).
 *
 * De caminho mede-se o atraso do GPS: a diferença entre a hora do GPS e a da
 * IP para a mesma passagem.
 */
const L = require("./limites.js");
const { median } = require("../schedule/tempos.js");

const MIN_SAMPLES = 8;
const MIN_LOCAL = 5;
const KEEP = 400; // com 80 o atraso andava entre 22 e 31 s conforme as estações da última hora
// Chegada = entrar no perímetro (antes de parar); partida = sair dele (depois
// de arrancar). A média das duas é o atraso do GPS.
const DEF = { arr: 11000, dep: 45000 }; // medianas de 23/12, até haver medidas próprias

const createIdentifier = ({ gps, log = console }) => {
  const samples = { arr: [], dep: [] };
  const local = new Map(); // "tipo|estação|sentido" → medidas
  const known = new Map(); // nº do GPS → comboio, de antes de um reinício

  const off = (type) => (samples[type].length >= MIN_SAMPLES ? median(samples[type]) : DEF[type]);
  const offAt = (e) => {
    const a = local.get(`${e.type}|${e.key}|${e.dir}`);
    return a && a.length >= MIN_LOCAL ? median(a) : off(e.type);
  };
  const lagMs = () => L.LAG_FIXO ?? Math.max(0, Math.min(120000, (off("arr") + off("dep")) / 2));
  /** Hora verdadeira estimada de uma passagem vista pelo GPS. */
  const trueTs = (e) => e.ts - offAt(e);
  const learn = (e, diff) => {
    if (diff < -60000 || diff > 180000) return;
    const push = (a, max) => {
      a.push(Math.round(diff));
      if (a.length > max) a.shift();
    };
    push(samples[e.type], KEEP);
    const k = `${e.type}|${e.key}|${e.dir}`;
    if (!local.has(k)) local.set(k, []);
    push(local.get(k), 20);
  };

  const timeOf = (t, e, real) => {
    const n = t.nodes.find((x) => x.key === e.key);
    return n ? n[(e.type === "arr" ? "arr" : "dep") + (real ? "R" : "S")] : null;
  };

  const bind = (v, t, how) => {
    if (t.vehicleId && t.vehicleId !== v.id) {
      const old = gps.get(t.vehicleId);
      if (old) old.tripId = null;
    }
    v.tripId = t.id;
    v.how = how;
    v.confirms = how === "ip" ? 1 : 0;
    v.contra = 0;
    t.vehicleId = v.id;
    if (v.id !== t.id) log.log(`[GPS] Veículo "${v.id}" é o comboio ${t.id} (${how}).`);
  };
  const unbind = (v, trips, why) => {
    const t = trips.get(v.tripId);
    if (t && t.vehicleId === v.id) t.vehicleId = null;
    if (v.tripId && why) {
      // Era engano: as horas que só ele deu deixam de valer.
      if (t) {
        for (const n of t.nodes) n.arrG = n.depG = null;
        t.inferred = -1;
      }
      known.delete(v.id);
      log.log(`[GPS] Veículo "${v.id}" deixou de ser o ${v.tripId}: ${why}.`);
    }
    v.tripId = null;
    v.confirms = 0;
    v.contra = 0;
  };

  /**
   * Uma ligação só provisória cede a uma provada pela IP. E um comboio pode
   * mudar de número a meio da viagem (o maquinista corrige-o): se o número
   * antigo deixou de aparecer e este continua, o lugar está livre.
   */
  const free = (t, v) => {
    if (!t.vehicleId || t.vehicleId === v.id) return true;
    const o = gps.get(t.vehicleId);
    return !o || o.tripId !== t.id || !(o.confirms >= 1) || v.recvTs - o.recvTs > L.MUDOU_NUMERO;
  };

  /** O comboio que passou ali àquela hora, pela IP. null se houver dúvida. */
  const byIp = (v, e, trips) => {
    const c = [];
    for (const t of trips.values()) {
      if (t.dir !== e.dir || t.pseudo || t.done || !free(t, v)) continue;
      const x = timeOf(t, e, true);
      if (x == null) continue;
      const diff = Math.abs(trueTs(e) - x);
      if (diff <= L.MESMA_HORA) c.push({ t, diff });
    }
    if (!c.length) return null;
    c.sort((a, b) => a.diff - b.diff);
    if (c.length === 1 || c[1].diff - c[0].diff >= L.VANTAGEM) return c[0].t;
    const said = c.find((x) => x.t.id === v.id);
    return said ? said.t : null;
  };

  /**
   * Sem IP: este serviço já tem o seu comboio? (o veículo ligado a ele ainda
   * aparece, ou há um com esse número, no sentido dele ou parado na origem)
   */
  const taken = (t, v, now) => {
    const o = t.vehicleId && t.vehicleId !== v.id ? gps.get(t.vehicleId) : null;
    if (o && o.tripId === t.id && v.recvTs - o.recvTs <= L.MUDOU_NUMERO) return true;
    const own = t.id !== v.id ? gps.get(t.id) : null;
    return gps.isFresh(own, now) && !own.tripId && own.not !== t.id && (own.dir === t.dir || own.dir === null);
  };

  /**
   * Sem IP: o comboio cujo número sumiu quando este apareceu, no mesmo sítio e
   * no mesmo sentido. É o mesmo, que mudou de número a meio.
   */
  const heirOf = (v, trips) => {
    const c = [];
    for (const t of trips.values()) {
      if (!t.vehicleId || t.vehicleId === v.id || t.done || t.dir !== v.dir) continue;
      const o = gps.get(t.vehicleId);
      if (!o || o.tripId !== t.id || v.recvTs - o.recvTs <= L.MUDOU_NUMERO) continue;
      const dt = v.firstTs - o.ts;
      const d = gps.along(v, v.dir) - gps.along(o, v.dir);
      if (dt >= 0 && dt <= L.HERDA && d >= -L.HERDA_M && d <= ((v.ts - o.ts) / 1000) * L.VMAX_MPS + L.HERDA_M) c.push(t);
    }
    return c.length === 1 ? c[0] : null;
  };

  const check = (v, trips, ipUp) => {
    const t = trips.get(v.tripId);
    if (!t || t.vehicleId !== v.id) return unbind(v, trips);
    for (const e of v.events) {
      if (e.seen) continue;
      if (e.late) {
        e.seen = true; // sem hora certa: não confirma nem desmente
        continue;
      }
      if (e.dir !== t.dir) {
        // Antes de partir é o serviço anterior a acabar; depois é contradição.
        const n0 = t.nodes[0];
        e.seen = true;
        if (trueTs(e) > (n0.depR ?? n0.depS ?? Infinity) + 60000) v.contra++;
      } else {
        const x = timeOf(t, e, true);
        if (x == null) {
          // A IP ainda não disse: fica pendente. Sem ela, vale o horário.
          const s = ipUp ? null : timeOf(t, e, false);
          if (s == null || trueTs(e) - s >= -L.ADIANTADO) continue;
          v.not = t.id;
          return unbind(v, trips, `passou em ${e.key} ${Math.round((s - trueTs(e)) / 60000)} min antes da hora`);
        }
        e.seen = true;
        const diff = e.ts - x;
        if (Math.abs(diff - offAt(e)) > L.DESMENTE) v.contra++;
        else {
          v.contra = 0;
          v.confirms++;
          v.how = "ip";
          known.set(v.id, t.id);
          learn(e, diff);
        }
      }
      if (v.contra >= 2) return unbind(v, trips, "duas contradições seguidas");
    }
  };

  /**
   * @param {object} o { now, ipUp, placeOf(t, ts) → m, onGhost(v, dir) → viagem }
   */
  const run = (trips, { now, ipUp, placeOf, onGhost }) => {
    for (const v of gps.all()) {
      if (v.tripId) check(v, trips, ipUp);
      if (!gps.isFresh(v, now) || (v.tripId && v.confirms >= 1)) continue;
      const evs = v.events.filter((e) => now - e.ts <= L.RECENTE && e.ts > (v.minTs || 0));

      // 1. Provado pela IP.
      let got = null;
      for (let i = evs.length - 1; i >= 0 && !got; i--) if (!evs[i].late) got = byIp(v, evs[i], trips);
      if (got) {
        if (got.id !== v.tripId) {
          if (v.tripId) unbind(v, trips, "a IP diz que é outro");
          bind(v, got, "ip");
        }
        continue;
      }
      if (v.tripId || !v.dir) continue;

      // 2. O número declarado (ou o que já se sabia dele), se estiver no sítio.
      const said = trips.get(known.get(v.id)) || trips.get(v.id);
      const usable = said && !said.done && !said.pseudo && !said.suppressed && said.dir === v.dir && free(said, v) && !v.contra && v.not !== said.id;
      if (usable) {
        const n0 = said.nodes[0];
        const e = evs.find((x) => x.type === "dep" && x.key === n0.key && x.dir === said.dir);
        const late = e && n0.depS != null ? trueTs(e) - n0.depS : null;
        if (late != null && late >= -60000 && late <= L.ORIGEM_ATRASO) {
          bind(v, said, "origem");
          continue;
        }
        const m = placeOf(said, v.ts - lagMs());
        if (m != null && Math.abs(m - v.m) <= L.NO_SITIO_M) {
          bind(v, said, "posição");
          continue;
        }
      }
      // 3. Sem IP, ou com ela a não ter dados deste comboio: o horário.
      const mute = usable && said.notFound >= L.NAO_EXISTE.vezes;
      if (ipUp && !mute) continue;
      const last = evs[evs.length - 1];
      if (usable && now >= said.nodes[0].depS - 15 * L.MIN) {
        const s = last ? timeOf(said, last, false) : null;
        const diff = s == null ? null : trueTs(last) - s;
        if (diff == null || (diff >= -8 * L.MIN && diff <= L.LISTA_DEPOIS)) {
          bind(v, said, "declarado");
          continue;
        }
      }
      if (ipUp) continue;
      const heir = heirOf(v, trips);
      if (heir) {
        bind(v, heir, "mudou de número");
        continue;
      }
      // Número errado: precisa de duas estações seguidas no mesmo sentido.
      if (new Set(evs.map((e) => e.key)).size < 2 || evs[evs.length - 2].dir !== last.dir) continue;
      let best = null;
      for (const t of trips.values()) {
        if (t.dir !== last.dir || t.done || t.pseudo || t.suppressed || t.id === v.not || taken(t, v, now)) continue;
        const s = timeOf(t, last, false);
        if (s == null) continue;
        const diff = Math.abs(trueTs(last) - s);
        if (diff <= L.HORARIO_BATE && (!best || diff < best.diff)) best = { t, diff };
      }
      // Pode ir vazio a caminho da origem do serviço que declara: esse não se mostra.
      const own = trips.get(v.id);
      if (!best && own && !own.done && last.dir !== own.dir && now < own.nodes[0].depS + 5 * L.MIN) continue;
      const g = best ? best.t : onGhost && onGhost(v, last.dir);
      if (g) bind(v, g, best ? "horário" : "sem horário");
    }
  };

  return {
    run,
    unbind,
    trueTs,
    lagMs,
    stats: () => ({
      atrasoGpsS: Math.round(lagMs() / 1000),
      amostras: samples.arr.length + samples.dep.length,
      medido: samples.arr.length >= MIN_SAMPLES && samples.dep.length >= MIN_SAMPLES,
    }),
    save: () => ({ arr: samples.arr, dep: samples.dep, local: [...local], known: [...known] }),
    load: (d) => {
      if (!d) return;
      samples.arr = (d.arr || []).slice(-KEEP);
      samples.dep = (d.dep || []).slice(-KEEP);
      local.clear();
      for (const [k, a] of d.local || []) local.set(k, a);
    },
    /** Só vale no mesmo dia: os números mudam de comboio. */
    loadKnown: (list) => {
      known.clear();
      for (const [a, b] of list || []) known.set(a, b);
    },
    reset: () => known.clear(),
  };
};

module.exports = { createIdentifier };
