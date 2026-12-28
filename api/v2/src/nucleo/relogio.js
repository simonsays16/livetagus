"use strict";
/**
 * relogio.js — A que "hora do modelo" vai o comboio.
 *
 * A posição é o modelo no instante (agora − desvio). A cadeia de horas usa as
 * reais onde as há e, daí para a frente, os tempos aprendidos. O desvio é UM
 * número em segundos por comboio, e é tudo o que o GPS pode mexer.
 */
const L = require("./limites.js");
const { BY_KEY } = require("../core/stations.js");
const { arrOf, depOf } = require("../engine/delay-rule.js");

const ACCEL = 0.9; // m/s² (UQE 3500)
const BRIDGE = new Set(L.PONTE);

/**
 * Metros andados ao fim de t segundos num troço de d metros e T segundos.
 * Só para os troços sem curva medida (schedule/curvas.js).
 */
const profile = (d, T, t) => {
  if (t <= 0 || d <= 0) return 0;
  if (t >= T) return d;
  const disc = ACCEL * ACCEL * T * T - 4 * ACCEL * d;
  // Troço mais rápido do que 0,9 m/s² permite: acelera e trava sem patamar.
  const a = disc >= 0 ? ACCEL : (4 * d) / (T * T);
  const v = disc >= 0 ? (a * T - Math.sqrt(disc)) / 2 : (a * T) / 2;
  const ta = v / a;
  if (t < ta) return 0.5 * a * t * t;
  if (t <= T - ta) return 0.5 * a * ta * ta + v * (t - ta);
  return d - 0.5 * a * (T - t) * (T - t);
};

const createClock = ({ line, gps, lagMs, tempos }) => {
  /** Progresso em m, crescente no sentido de marcha. */
  const q = (t, m) => m * line.signOf(t.dir);
  const at = (t, i) => q(t, line.stations[t.nodes[i].key].m);

  /** "troco" entre Campolide e Pragal · "estacao" na última antes · null */
  const onBridge = (t) => {
    const ev = t.view && t.view.ev;
    if (!ev || !ev.departed || ev.finished) return null;
    const k = (i) => !!t.nodes[i] && BRIDGE.has(t.nodes[i].key);
    if (ev.boarding >= 0) return k(ev.boarding) && k(ev.boarding + 1) ? "estacao" : null;
    return k(ev.passed - 1) && k(ev.passed) ? "troco" : null;
  };

  /**
   * Horas de todas as estações. atOrigin: o GPS viu-o na origem, por isso
   * conta-se com a partida; senão só anda depois de se saber que partiu.
   */
  const chain = (t, atOrigin) => {
    const N = t.nodes;
    const { ev, turn } = t.view;
    const end = N.length - 1;
    const C = [];
    for (let i = 0; i <= end; i++) {
      const n = N[i];
      let arr = arrOf(n);
      let dep = depOf(n);
      if (arr == null) {
        if (i === 0) arr = n.depS;
        else {
          const plan = n.arrS != null && N[i - 1].depS != null ? (n.arrS - N[i - 1].depS) / 1000 : 240;
          arr = C[i - 1].dep + 1000 * tempos.run(t.dir, N[i - 1].key, plan);
        }
      }
      if (i === end) dep = Infinity;
      else if (dep == null) {
        if (i === 0 && !ev.departed) dep = atOrigin && n.depS != null ? n.depS + Math.max(L.SAI_ORIGEM, turn * 1000) : Infinity;
        else if (i === 0) dep = n.depS != null ? n.depS + ev.delay * 1000 : Infinity;
        else {
          const stop = tempos.dwell(t.dir, n.key);
          const min = stop == null ? L.PARAGEM : Math.max(L.PARAGEM_MIN, stop * 1000);
          dep = Math.max(n.depS != null ? n.depS + L.SAI_DEPOIS : 0, arr + min);
        }
        // Já se sabe que passou à frente: partiu antes disso.
        for (let j = i + 1; j <= end; j++) {
          const x = arrOf(N[j]) ?? depOf(N[j]);
          if (x != null) {
            dep = Math.min(dep, x - 60000 * (j - i));
            break;
          }
        }
      }
      C.push({ arr, dep });
    }
    return C;
  };

  /** Metros andados desde a estação i, t segundos depois de sair dela. */
  const along = (t, i, d, T, s) => {
    const x = tempos.progress ? tempos.progress(t.dir, t.nodes[i].key, s / T) : null;
    // A curva é entre estações seguidas: se saltou alguma, não serve.
    return x == null || Math.abs(BY_KEY[t.nodes[i].key].idx - BY_KEY[t.nodes[i + 1].key].idx) !== 1 ? profile(d, T, s) : d * x;
  };

  /** Onde está o modelo no instante x → { m, stop, next } (índices). */
  const model = (t, C, x) => {
    const end = t.nodes.length - 1;
    for (let i = 0; i < end; i++) {
      if (x < C[i].dep) return { m: at(t, i), stop: i, next: i };
      const d = at(t, i + 1) - at(t, i);
      const T = Math.max((C[i + 1].arr - C[i].dep) / 1000, d / L.VMAX_MPS);
      if (x < C[i].dep + T * 1000) return { m: at(t, i) + along(t, i, d, T, (x - C[i].dep) / 1000), stop: -1, next: i + 1 };
    }
    return { m: at(t, end), stop: end, next: end };
  };

  /** Instante em que o modelo passa por m (o primeiro, ou o último com m). */
  const when = (t, C, m, lo, hi, lastOne = false) => {
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      const z = model(t, C, mid).m;
      if (lastOne ? z <= m : z < m) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  const signature = (t, atOrigin) =>
    `${atOrigin ? 1 : 0}|${t.view.turn}|${tempos.version()}|${t.inferred}|` + t.nodes.map((n) => `${arrOf(n) || ""}/${depOf(n) || ""}`).join();

  /**
   * Atualiza o relógio com o que houver de novo.
   * @param {object|null} v  o veículo do GPS deste comboio
   * @returns {object} { chain, off (s), halt: null | { m, i } }
   */
  const update = (t, now, atOrigin, v = null) => {
    const r = t.rel || (t.rel = { off: 0, P: L.CERTEZA0, at: now, fix: 0, cand: null, sig: "", step: "", chain: null, halt: null, real: 0 });
    const sig = signature(t, atOrigin);
    if (sig !== r.sig) {
      r.sig = sig;
      r.chain = chain(t, atOrigin);
      // Passou numa estação: a cadeia fica certa e o desvio volta a zero. Uma
      // hora que só substitui outra (IP por GPS) não apaga o que se sabe.
      const step = `${t.view.ev.passed}|${t.view.ev.boarding}`;
      if (step !== r.step) {
        r.step = step;
        r.off = 0;
        r.P = L.CERTEZA0;
        r.cand = null;
        r.halt = null;
      }
    }
    r.P += (L.INCERTEZA * Math.max(0, now - r.at)) / 1000;
    r.at = now;

    if (v && gps.isFresh(v, now)) r.real = now;
    if (v && v.ts > r.fix) {
      r.fix = v.ts;
      if (v.regainTs !== v.ts) onPoint(t, r, v, now);
      // senão: 1.º ponto depois de um buraco, pode ser antigo.
    }
    if (r.halt) {
      // Enquanto está parado o relógio não anda.
      const x = when(t, r.chain, r.halt.m, now - 2 * L.H, now, r.halt.i >= 0);
      r.off = Math.max(0, (now - x) / 1000);
    }
    return r;
  };

  const onPoint = (t, r, v, now) => {
    const C = r.chain;
    const seen = v.ts - lagMs(); // a que horas esteve MESMO ali
    const g = q(t, v.m);
    const firstPoint = v.firstTs === v.ts;
    const moved = v.anchorSince === v.ts && !firstPoint;
    const key = line.stationAt(v.m);

    if (moved && r.halt) {
      // Voltou a andar: o relógio acerta-se logo por este ponto.
      r.halt = null;
      r.off = Math.max(0, (seen - when(t, C, g, seen - 2 * L.H, seen + L.MIN)) / 1000);
      r.P = 2 * L.CERTEZA0;
      r.cand = null;
      return;
    }
    // A meio da viagem sem nenhuma hora conhecida: vale logo o ponto do GPS.
    const lost = t.view.ev.departed && t.view.ev.last < 0;
    if (!moved && !(lost && firstPoint)) {
      // Na ponte um GPS que não se mexe não prova nada.
      if (onBridge(t) === "troco" || r.halt || !gps.sure(v)) return;
      if (!key) {
        if (gps.stoppedFor(v) >= L.PARADO && g > at(t, 0) && g < at(t, t.nodes.length - 1)) r.halt = { m: g, i: -1, since: now };
        return;
      }
      // Ainda na estação depois da hora de sair.
      const i = t.nodes.findIndex((n) => n.key === key);
      if (i < 0 || i >= t.nodes.length - 1 || depOf(t.nodes[i]) != null || i < t.view.ev.passed) return;
      const late = seen - C[i].dep;
      if (late > (i === 0 ? L.RETIDO_ORIGEM : L.RETIDO)) r.halt = { m: at(t, i), i, since: now };
      else if (late > L.SAIU_TARDE) r.off = Math.max(r.off, late / 1000); // não saiu antes disto
      return;
    }

    // Quanto vai atrás (+) ou à frente (−), com folga à volta do ponto.
    const lo = when(t, C, g - L.FOLGA_M, seen - 20 * L.MIN, seen + 6 * L.MIN);
    const hi = when(t, C, g + L.FOLGA_M, seen - 20 * L.MIN, seen + 6 * L.MIN, true);
    const x = seen - r.off * 1000;
    const err = x < lo ? (x - lo) / 1000 : x > hi ? (x - hi) / 1000 : 0;
    const big = Math.abs(err) > L.DISCORDA_S;
    if (big && !lost && !(r.cand != null && r.cand * err > 0)) {
      r.cand = err; // à espera de um segundo ponto que concorde
      return;
    }
    const K = big ? 1 : r.P / (r.P + L.GPS_ERRO_S ** 2);
    r.off = Math.max(-L.ADIANTADO_MAX_S, r.off + K * err);
    r.P *= 1 - Math.min(K, 0.95);
    r.cand = big ? err : null;
  };

  /** O modelo já com o desvio (e parado, se estiver parado). */
  const place = (t, x) => {
    const r = t.rel;
    if (t.pseudo && t.view.ev.last < 0) {
      // Sem horário e sem nenhuma passagem: só há o ponto do GPS.
      const v = t.vehicleId && gps.get(t.vehicleId);
      if (v) return { m: q(t, v.m), stop: -1, next: Math.min(t.view.ev.passed, t.nodes.length - 1) };
    }
    if (r.halt) {
      const i = r.halt.i;
      return { m: r.halt.m, stop: i, next: i >= 0 ? i : model(t, r.chain, x - r.off * 1000).next };
    }
    return model(t, r.chain, x - r.off * 1000);
  };

  /** m na linha onde o comboio devia estar em ts (para identificar o GPS). */
  const expected = (t, ts) => (t.view ? model(t, chain(t, false), ts).m * line.signOf(t.dir) : null);

  return { update, place, expected, onBridge, q };
};

module.exports = { createClock, profile };
