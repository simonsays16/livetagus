"use strict";
/**
 * marcador.js — O ponto que se mostra no mapa.
 *
 * Nunca é puxado para o sítio certo: anda mais depressa ou mais devagar até lá
 * chegar, com a aceleração de um comboio. O único salto permitido é quando fica
 * muito para trás.
 */
const L = require("./limites.js");

const createMarker = ({ line, clock }) => {
  const at = (t, i) => clock.q(t, line.stations[t.nodes[i].key].m);
  /** Distância do centro da estação ao perímetro, do lado de quem chega. */
  const edge = (t, i) => {
    const s = line.stations[t.nodes[i].key];
    const d = line.signOf(t.dir) > 0 ? s.m - s.lo : s.hi - s.m;
    return Math.max(60, Math.min(200, d));
  };

  /**
   * Leva o marcador até ao modelo como um comboio a sério: acelera e trava
   * dentro do que um comboio faz, e trava a tempo de parar na estação seguinte.
   */
  const update = (t, now, aheadMs = 0) => {
    const r = t.rel;
    const target = clock.place(t, now + aheadMs);
    const k = t.mark || (t.mark = { q: null, v: 0, at: now, backAt: 0, back: false, live: null });
    const dt = Math.min(5, Math.max(0, now - k.at) / 1000);
    k.at = now;
    k.live = target;
    const v = Math.max(0, Math.min(L.VMAX_MPS, clock.place(t, now + aheadMs + 1000).m - target.m));
    if (k.q == null || target.m - k.q > L.REPOSICIONA_M) {
      k.q = target.m;
      k.v = v;
      return k;
    }
    if (!dt) return k;
    const e = target.m - k.q;

    // Parado há muito e longe: recua devagar pela linha.
    const far = r.halt && r.halt.i >= 0 ? L.RECUA_ESTACAO_M : L.RECUA_M;
    if (r.halt && (k.back || e < -far)) {
      if (!k.backAt) k.backAt = now;
      if (now - k.backAt >= L.RECUA_ESPERA) {
        k.back = e < -L.MEXEU_M; // já que recua, vai até ao sítio
        k.v = 0;
        k.q = Math.max(target.m, k.q - L.RECUA_MPS * dt);
        return k;
      }
    } else {
      k.backAt = 0;
      k.back = false;
    }

    // À frente do modelo abranda, mas nunca fica parado com o comboio a andar.
    const low = v * L.ABRANDA_MIN;
    let want = Math.min(L.MARCADOR_MPS, Math.max(low, v + e / L.RECUPERA_S));
    // A próxima estação onde o modelo ainda não esteve: parar lá, sem passar.
    let stop = Infinity;
    for (let i = 0; i < t.nodes.length; i++) {
      const s = at(t, i);
      if (s < k.q - 1 || s < target.m - 1) continue;
      stop = Math.max(k.q, s);
      break;
    }
    want = Math.min(want, Math.sqrt(2 * L.TRAVA_MPS2 * (stop - k.q)));
    k.v = Math.max(k.v - L.TRAVA_MPS2 * dt, Math.min(k.v + L.ACELERA_MPS2 * dt, want));
    k.q = Math.min(stop, k.q + k.v * dt);
    if (k.q === stop) k.v = 0;
    return k;
  };

  /** Só leitura: o que sai no vehicle-positions. */
  const output = (t, now) => {
    const k = t.mark;
    if (!k || k.q == null || !k.live) return null;
    const m = k.q * line.signOf(t.dir);
    const pt = line.at(m);
    const { stop, next } = k.live;
    const i = stop >= 0 ? stop : next;
    const real = t.rel.real && now - t.rel.real <= (clock.onBridge(t) ? L.REAL_PONTE : L.REAL);
    return {
      lat: Math.round(pt.lat * 1e6) / 1e6,
      lng: Math.round(pt.lng * 1e6) / 1e6,
      bearing: Math.round(line.bearing(m, t.dir) * 10) / 10,
      // 1 = STOPPED_AT (boarding) · 0 = INCOMING_AT · 2 = IN_TRANSIT_TO
      vs: stop >= 0 ? 1 : at(t, i) - edge(t, i) - k.q <= L.A_CHEGAR_M ? 0 : 2,
      key: t.nodes[i].key,
      r: real ? 1 : 0,
    };
  };

  return { update, output };
};

module.exports = { createMarker };
