"use strict";
/**
 * medidor.js — Mede um motor pelo que ele MOSTRA (vehicle-positions), contra as
 * horas reais da IP, que só se sabem depois. Usa-se ao vivo (comparar.js) e a
 * repetir gravações (tools/repetir.js).
 *
 *   estacao   m entre o marcador e a estação à hora real de chegar e partir
 *   troco     m entre o marcador e o percurso medido entre as duas horas reais
 *   gps       m entre o marcador e os pontos do GPS que chegaram DEPOIS: é a
 *             medida que não depende de nenhum modelo nosso
 *   parado    marcador imóvel fora das estações com o comboio a andar
 *   saltos    mais de 250 m em 3 s para a frente, ou mais de 35 m/s para trás
 *   solavanco velocidade muda mais de 4,5 m/s entre duas leituras
 *   boarding  na estação e a dizê-lo · falso = a dizê-lo sem lá estar
 */
const { profile } = require("../nucleo/relogio.js");
const { idOf } = require("../core/stations.js");

const EVERY_MS = 3000;
const KEEP_MS = 4 * 3600 * 1000;

/** @param {function|null} progress  (sentido, estação, u) → parte do caminho (tempos.js) */
const createMeter = (line, progress = null) => {
  const S = new Map(); // comboio → [{ t, q, vs, s, r }]
  let at = 0;

  const sample = (positions, dirOf, now) => {
    if (now - at < EVERY_MS - 50) return;
    at = now;
    for (const [id, p] of Object.entries(positions)) {
      const dir = dirOf(id);
      if (!dir) continue;
      if (!S.has(id)) S.set(id, []);
      S.get(id).push({ t: now, q: line.project(p.lng, p.lat).m * line.signOf(dir), vs: p.vs, s: p.s, r: p.r });
    }
    if (S.size > 60) for (const [id, a] of S) if (now - a[a.length - 1].t > KEEP_MS) S.delete(id);
  };

  /**
   * Fecha um comboio. null se não há com que medir.
   * @param {Array} nodes  { key, arrR, depR }
   * @param {Array} track  [[hora verdadeira (ms), m]] do GPS, m no sentido de marcha
   */
  const close = (id, dir, nodes, track = []) => {
    const a = S.get(id);
    S.delete(id);
    if (!a || a.length < 20) return null;
    const sign = line.signOf(dir);
    const Q = (n) => line.stations[n.key].m * sign;
    const at2 = (t) => {
      let lo = 0;
      let hi = a.length - 1;
      if (t < a[0].t || t > a[hi].t) return null;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (a[m].t <= t) lo = m;
        else hi = m;
      }
      if (a[hi].t - a[lo].t > 15000) return null;
      const k = (t - a[lo].t) / (a[hi].t - a[lo].t || 1);
      return a[lo].q + (a[hi].q - a[lo].q) * k;
    };
    const o = { c: id, n: 0, est: [], tro: [], gps: [], par: 0, sal: 0, sol: 0, vel: 0, bt: 0, bok: 0, fora: 0, bf: 0, real: 0 };

    const runs = []; // troços com as duas horas reais
    const stops = [];
    nodes.forEach((n, i) => {
      const x = nodes[i + 1];
      if (i && n.arrR) {
        const q = at2(n.arrR);
        if (q != null) o.est.push(Math.round(Math.abs(q - Q(n))));
      }
      if (x && n.depR) {
        const q = at2(n.depR);
        if (q != null) o.est.push(Math.round(Math.abs(q - Q(n))));
      }
      if (x && n.depR && x.arrR > n.depR) runs.push({ a: n.depR, b: x.arrR, q: Q(n), d: Q(x) - Q(n), key: n.key });
      if (i && x && n.arrR && n.depR > n.arrR) stops.push({ a: n.arrR, b: n.depR, s: idOf(n.key) });
    });
    if (!runs.length) return null;
    const from = Math.min(...runs.map((r) => r.a));
    const to = Math.max(...runs.map((r) => r.b));

    for (const [ts, m] of track) {
      if (ts < from || ts > to || line.stationAt(m * sign)) continue;
      const q = at2(ts);
      if (q != null) o.gps.push(Math.round(Math.abs(q - m)));
    }
    const way = (r, t) => {
      const T = (r.b - r.a) / 1000;
      const x = progress && progress(dir, r.key, (t - r.a) / 1000 / T);
      return r.q + (x == null ? profile(r.d, T, (t - r.a) / 1000) : r.d * x);
    };

    let prev = null;
    a.forEach((p, i) => {
      if (p.t < from || p.t > to) return void (prev = null);
      const run = runs.find((r) => p.t >= r.a && p.t < r.b);
      const stop = stops.find((r) => p.t >= r.a && p.t < r.b);
      if (stop) {
        o.bt++;
        if (p.vs === 1 && p.s === stop.s) o.bok++;
      } else if (run) {
        o.fora++;
        if (p.vs === 1) o.bf++;
        if (i % 5 === 0) o.tro.push(Math.round(Math.abs(p.q - way(run, p.t))));
      }
      if (prev && p.t - prev.t < 10000) {
        const dt = (p.t - prev.t) / 1000;
        const v = (p.q - prev.q) / dt;
        o.n++;
        o.real += p.r;
        if (v > 83 || v < -35) o.sal++;
        else if (v > 41.7) o.vel++;
        if (run && p.t - run.a > 25000 && run.b - p.t > 25000 && v < 2 && !line.stationAt(p.q * sign)) o.par++;
        if (prev.v != null && p.vs !== 1 && Math.abs(v - prev.v) > 4.5) o.sol++;
        prev = { t: p.t, q: p.q, v };
      } else prev = { t: p.t, q: p.q, v: null };
    });
    return o;
  };

  return { sample, close, ids: () => [...S.keys()] };
};

const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : null);
/** Junta as medidas de muitos comboios. */
const summarize = (list) => {
  const sum = (k) => list.reduce((x, o) => x + o[k], 0);
  const all = (k) => list.flatMap((o) => o[k] || []).sort((x, y) => x - y);
  const rate = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
  const est = all("est");
  const tro = all("tro");
  const gps = all("gps");
  const n = sum("n");
  return {
    comboios: list.length,
    estacao: { mediana: pct(est, 0.5), p90: pct(est, 0.9), n: est.length },
    troco: { mediana: pct(tro, 0.5), p90: pct(tro, 0.9), n: tro.length },
    gps: { mediana: pct(gps, 0.5), p90: pct(gps, 0.9), n: gps.length },
    parado: rate(sum("par"), n),
    saltos: sum("sal"),
    solavancos: rate(sum("sol"), n),
    depressa: rate(sum("vel"), n),
    boarding: rate(sum("bok"), sum("bt")),
    boardingFalso: rate(sum("bf"), sum("fora")),
    real: rate(sum("real"), n),
  };
};

module.exports = { createMeter, summarize };
