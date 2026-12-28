"use strict";
/**
 * position.js — Onde o comboio deve estar AGORA.
 *
 * O MODELO sai das horas (reais da IP + previstas): entre duas estações o
 * comboio acelera, segue e trava a 0,9 m/s² (UQE 3500). O GPS chega com ~40 s
 * de atraso, por isso compara-se sempre com o que o modelo dizia HÁ esse tempo.
 *   • a andar        → o desvio medido em SEGUNDOS desloca o modelo todo;
 *   • parado na linha → fica onde o GPS o vê parado;
 *   • sem GPS         → vale o modelo (falta de sinal não prova nada).
 */
const { arrOf, depOf } = require("./delay-rule.js");

const MIN_STOP_MS = 40 * 1000; // paragem mais curta observada
// O GPS ainda o vê na estação depois da hora de sair (sair do perímetro leva
// ~20 s): primeiro espera, depois volta à estação.
const HELD_MS = 25 * 1000;
const HELD_BACK_MS = 75 * 1000;
const ACCEL = 0.9; // m/s²
const VMAX = 140 / 3.6;
const MAX_SHIFT_MS = 90 * 1000; // quanto se aceita que vá à frente do previsto
const STOPPED_MS = 45 * 1000;
const GPS_LOST_MS = 120 * 1000;
// O marcador nunca salta nem pára por causa de uma correção: anda mais
// depressa ou mais devagar até bater certo. Só salta se estiver mesmo errado.
const CATCH_S = 15; // tempo para recuperar um avanço em falta
const MAX_SHOW = 62; // m/s, máximo a recuperar
const SLOW_MIN = 0.3; // à frente do real: anda no mínimo a 30%
const SLOW_M = 700;
const JUMP_M = 2500;
const FADE_MS = 45 * 1000; // sem pontos novos, um desvio pequeno esbate-se
// "r: 1" = posição baseada no GPS do comboio. Há pontos só de 20 em 20 a 75 s,
// e na ponte é normal não haver durante 5–7 min.
const REAL_MS = 3 * 60 * 1000;
const REAL_BRIDGE_MS = 8 * 60 * 1000;
const BACK_M = 1000; // só recua acima disto…
const BACK_MS = 60 * 1000; // …e se durar
const NEAR_M = 300; // "a chegar"

/** Metros andados ao fim de t segundos num troço de d metros e T segundos. */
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

const createPositioner = ({ line, observer, matcher }) => {
  const st = (key) => line.stations[key];

  /** Progresso (m, crescente no sentido de marcha) → e o inverso. */
  const q = (trip, m) => m * line.signOf(trip.dir);
  const holdOf = (trip, key) => {
    const s = st(key);
    const d = line.signOf(trip.dir) > 0 ? s.m - s.lo : s.hi - s.m;
    return Math.max(60, Math.min(200, d));
  };

  /**
   * Modelo puro: progresso no instante t. Nunca entra numa estação sem
   * chegada confirmada, nem sai de uma sem partida confirmada.
   */
  const model = (trip, t, live = null) => {
    const { nodes } = trip;
    const { ev, pred0 } = trip.view;
    const at = (i) => q(trip, st(nodes[i].key).m);
    const depT = (i) => {
      const r = depOf(nodes[i]);
      if (r != null) return r;
      if (i >= ev.passed) {
        // Estação sem partida conhecida: na versão estrita não sai; na versão
        // ao vivo (IP atrasada) assume-se a partida prevista.
        if (!live || i === 0 || !pred0[i]) return Infinity;
        return Math.max(pred0[i].dep, (arrOf(nodes[i]) ?? pred0[i].arr) + MIN_STOP_MS);
      }
      const nx = i + 1 < nodes.length ? arrOf(nodes[i + 1]) : null;
      const guess = (nodes[i].depS ?? t) + ev.delay * 1000;
      return nx != null ? Math.min(guess, nx - 60000) : guess;
    };
    for (let i = 0; i < nodes.length - 1; i++) {
      const d0 = depT(i);
      if (t < d0) {
        if (live) live.at = i;
        return at(i);
      }
      const real = arrOf(nodes[i + 1]);
      const p = pred0[i + 1];
      const a1 =
        real ??
        (p ? p.arr : nodes[i + 1].arrS != null ? nodes[i + 1].arrS + ev.delay * 1000 : null);
      const d = at(i + 1) - at(i);
      if (a1 == null) return at(i);
      const T = Math.max((a1 - d0) / 1000, d / VMAX, 30);
      if (real != null && t >= real) continue;
      const s = profile(d, T, (t - d0) / 1000);
      const confirmed = real != null || i + 1 < ev.passed;
      if (!confirmed && !live) return at(i) + Math.min(s, d - holdOf(trip, nodes[i + 1].key));
      if (live) live.next = i + 1;
      if (t < d0 + T * 1000) return at(i) + s;
    }
    return at(nodes.length - 1);
  };

  /** Instante em que o modelo passa por um progresso, entre from e to. */
  const timeAt = (trip, target, from, to) => {
    let lo = from;
    let hi = to;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (model(trip, mid, {}) < target) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  /**
   * As fontes sabem tarde (GPS ~40 s, IP ~1 min). Enquanto esse silêncio for
   * normal segue-se o previsto: o comboio entra, pára e sai da estação sem
   * esperar pela confirmação. t = agora menos o desvio visto no GPS.
   * Se afinal ficou retido, é o GPS que o diz (held). null = silêncio longo demais.
   */
  const ahead = (trip, t, lateMs) => {
    const { ev, pred0 } = trip.view;
    if (!lateMs || trip.pseudo || !ev.departed || ev.finished) return null;
    const i = ev.passed;
    const p = pred0[i];
    if (!p || i === 0) return null;
    const due = ev.boarding >= 0 ? Math.max(p.dep, arrOf(trip.nodes[i]) + MIN_STOP_MS) : p.arr;
    if (t > due + lateMs) return null;
    const live = { at: -1, next: i };
    return { m: model(trip, t, live), ...live };
  };

  /**
   * Leva o marcador até ao alvo sem parar nem saltar. at(x) = alvo no instante x.
   * proof: o alvo tem prova? O silêncio das fontes nunca faz recuar.
   */
  const glide = (trip, p, now, at, proof = true) => {
    const target = at(now);
    const dt = Math.min(5, (now - (p.lt ?? now)) / 1000);
    p.lt = now;
    if (p.q == null) return (p.q = target);
    const e = target - p.q;
    if (e > -BACK_M || !proof) p.backAt = 0;
    else if (!p.backAt) p.backAt = now;
    if (e > JUMP_M || (p.backAt && now - p.backAt >= BACK_MS)) {
      p.backAt = 0;
      return (p.q = target);
    }
    const v = Math.max(0, Math.min(VMAX, at(now + 1000) - target));
    if (e >= 0) p.q += Math.min(e + v * dt, Math.min(MAX_SHOW, v + Math.max(3, e / CATCH_S)) * dt);
    else {
      // À frente: abranda, sem passar a próxima estação antes da hora.
      let q1 = p.q + v * dt * Math.max(SLOW_MIN, 1 + e / SLOW_M);
      const s = trip.nodes.map((n) => q(trip, st(n.key).m)).find((x) => x >= p.q - 1);
      if (s != null && q1 > s) q1 = Math.max(p.q, s);
      p.q = q1;
    }
    return p.q;
  };

  /**
   * @param {number} lateMs  quanto silêncio da IP é normal
   * @param {boolean} gpsOff o GPS deste comboio está congelado: ignorar
   * @param {boolean} bridge na ponte o GPS parado não quer dizer nada
   */
  const update = (trip, now, lateMs = 0, gpsOff = false, bridge = false) => {
    const { ev, pred0 } = trip.view;
    const { nodes } = trip;
    const p = trip.pos || (trip.pos = { mode: "modelo", shift: 0, fix: 0, q: null, checked: 0 });
    const v = !gpsOff && trip.vehicleId ? observer.get(trip.vehicleId) : null;
    const fresh = observer.isFresh(v, now);
    const lag = matcher.lagMs();
    p.bridge = bridge;
    if (fresh) p.real = now;
    trip.behindS = 0;
    p.live = null;
    p.t = now;
    if (ev.finished) return p;

    // ── Numa estação ──
    if (ev.boarding >= 0 || !ev.departed) {
      const i = Math.max(0, ev.boarding);
      const key = nodes[i].key;
      const here = q(trip, st(key).m);
      p.mode = "modelo";
      p.shift = 0;
      const inside = fresh && line.stationAt(v.m) === key;
      if (inside) p.checked = now;
      const due = ev.departed && pred0[i] ? Math.max(pred0[i].dep, arrOf(nodes[i]) + MIN_STOP_MS) : Infinity;
      // Já descontado o atraso, o GPS ainda o vê cá depois da hora de sair?
      const held = inside && v.anchorSince !== v.ts ? v.ts - lag - due : -Infinity;
      if (held > HELD_BACK_MS && p.q != null && p.q > here) {
        p.q = here; // está mesmo retido
        p.lt = now;
        return p;
      }
      const ask = (x) => (held > HELD_MS ? null : ahead(trip, x, lateMs));
      p.live = ask(now);
      glide(trip, p, now, (x) => {
        const f = ask(x);
        return Math.max(here, f ? f.m : here);
      }, !!p.live || inside);
      return p;
    }

    // ── Entre estações ──
    const prev = ev.passed - 1;
    const next = nodes[ev.passed];
    const min = q(trip, st(nodes[prev].key).m);
    const max = q(trip, st(next.key).m);
    const d0 = depOf(nodes[prev]);
    const a1 = pred0[ev.passed] ? pred0[ev.passed].arr : null;
    const timed = !trip.pseudo && d0 != null && a1 != null;
    if (p.seg !== prev) {
      p.seg = prev; // troço novo: o desvio recomeça do zero
      p.shift = 0;
      if (p.mode !== "modelo") p.mode = "modelo";
    }
    const invert = (g) => timeAt(trip, g, d0, Math.max(a1, d0 + 30000));

    if (v && v.ts > p.fix) {
      p.fix = v.ts;
      p.gq = q(trip, v.m);
      p.gt = v.ts - lag; // a que horas esteve MESMO ali
      const stopped = observer.stoppedFor(v) >= STOPPED_MS && !line.stationAt(v.m);
      if (stopped && !bridge && p.gq > min && p.gq < max) {
        p.mode = "parado";
        p.checked = now;
      } else if (!timed) {
        p.mode = "corrigido";
        p.checked = now;
      } else if (v.regainTs === v.ts) {
        // 1.º ponto depois de um buraco: pode ser antigo. Espera pelo seguinte.
      } else if (p.mode !== "parado" && v.anchorSince !== v.ts) {
        // Ponto repetido: parou agora ou ficou preso. Ainda não se sabe.
      } else if (p.gt >= d0 && p.gq > min + 60 && p.gq < max - 60) {
        // Desvio em TEMPO: quantos segundos vai atrás (+) ou à frente (−) do
        // modelo. O modelo inteiro anda esse tempo, e por isso continua a
        // entrar, parar e sair das estações em vez de ficar à porta.
        p.shift = Math.max(-MAX_SHIFT_MS, p.gt - invert(p.gq));
        p.shiftAt = now;
        p.mode = Math.abs(p.shift) > 20000 ? "corrigido" : "modelo";
        p.checked = now;
      } else if (p.mode === "parado") p.mode = "modelo";
    }
    const lost = v ? now - v.recvTs : Infinity;
    if (p.mode === "parado" && lost > GPS_LOST_MS) p.mode = "modelo";

    let at;
    let proof = true;
    if (p.mode === "parado") {
      at = () => p.gq;
      if (timed) p.shift = now - invert(p.gq);
    } else if (!timed) {
      // Sem horas: último ponto do GPS avançado pela velocidade dele.
      const speed = Math.min(VMAX, v ? observer.speed(v) : 0);
      at = (x) =>
        p.gq != null && lost <= GPS_LOST_MS
          ? Math.min(max, p.gq + (speed * Math.min(x - p.gt, GPS_LOST_MS)) / 1000)
          : trip.pseudo ? min : model(trip, x);
      if (at(now) >= max - 1) p.live = { at: ev.passed, next: ev.passed };
    } else {
      // Um desvio < 1 min medido à entrada (ainda a acelerar) não é atraso: sem
      // GPS para o confirmar, volta a valer a hora prevista de chegada.
      const off = (x) => {
        if (Math.abs(p.shift) > 60000 || !p.shiftAt) return p.shift;
        const from = p.shiftAt + FADE_MS;
        return p.shift * Math.max(0, Math.min(1, 1 - (x - from) / Math.max(30000, a1 - 60000 - from)));
      };
      const f = ahead(trip, Math.max(d0, now - off(now)), lateMs);
      if (f) p.live = f;
      proof = !!f || fresh;
      at = (x) => {
        const t = Math.max(d0, x - off(x));
        const g = ahead(trip, t, lateMs);
        return g ? g.m : model(trip, t);
      };
    }
    if (timed && p.shift > 60000) trip.behindS = Math.round(p.shift / 1000);
    // Parado na linha e o marcador bem à frente: aí o sítio do GPS é exato.
    if (p.mode === "parado" && p.q != null && p.q - p.gq > SLOW_M) {
      p.q = p.gq;
      p.lt = now;
    } else glide(trip, p, now, (x) => Math.max(min, at(x)), proof);
    return p;
  };

  /** Saída para o vehicle-positions. */
  const output = (trip, now) => {
    const p = trip.pos;
    if (!p || p.q == null) return null;
    const m = p.q * line.signOf(trip.dir);
    const pt = line.at(m);
    const { ev } = trip.view;
    let vs = 2; // IN_TRANSIT_TO
    let key;
    if (p.live) {
      const i = p.live.at >= 0 ? p.live.at : p.live.next;
      key = trip.nodes[i].key;
      const left = q(trip, st(key).m) - holdOf(trip, key) - p.q;
      vs = p.live.at >= 0 ? 1 : left <= NEAR_M ? 0 : 2;
    } else if (!ev.departed || (ev.boarding >= 0 && (ev.boarding === trip.nodes.length - 1 || p.q - q(trip, st(trip.nodes[ev.boarding].key).m) <= holdOf(trip, trip.nodes[ev.boarding].key)))) {
      vs = 1; // STOPPED_AT = em boarding
      key = trip.nodes[Math.max(0, ev.boarding)].key;
    } else if (ev.boarding >= 0) {
      key = trip.nodes[ev.boarding + 1].key; // já saiu da plataforma no mapa
    } else {
      const next = trip.nodes[ev.passed] || trip.nodes[trip.nodes.length - 1];
      key = next.key;
      const left = q(trip, st(key).m) - holdOf(trip, key) - p.q;
      if (left <= NEAR_M) vs = 0; // INCOMING_AT
    }
    return {
      lat: Math.round(pt.lat * 1e6) / 1e6,
      lng: Math.round(pt.lng * 1e6) / 1e6,
      bearing: Math.round(line.bearing(m, trip.dir) * 10) / 10,
      vs,
      key,
      r: p.real && now - p.real <= (p.bridge ? REAL_BRIDGE_MS : REAL_MS) ? 1 : 0,
    };
  };

  return { update, output, model, profile };
};

module.exports = { createPositioner, profile };
