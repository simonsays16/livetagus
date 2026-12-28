"use strict";
/**
 * tempos.js — Quanto se demora MESMO entre estações e parado em cada uma.
 *
 * O horário falha até 74 s, quase sempre nos mesmos troços (Coina → Fogueteiro
 * tem 240 s e já demorou 314). Usa-se a mediana dos últimos 15 comboios que lá
 * passaram: erra 7 s, contra 17 s do horário (23/12, 1535 medidas), e segue
 * sozinha um afrouxamento que apareça ou acabe a meio do dia. Serve só para a
 * posição: o atraso continua a ser contra o horário.
 *
 *   state/percursos/AAAA-MM-DD.jsonl   uma linha por comboio terminado
 *                                      (p: por onde o GPS o viu passar, para
 *                                      a curva de cada troço, curvas.js)
 *   data/tempos-base.json              medidos a 22/12/2026 (arranque)
 *   data/curvas-base.json              medidas a 23/12/2026 (arranque)
 *   data/tempos-manuais.json           correções à mão (obras), opcional:
 *                                      { "r|lisboa|coina": 400 }
 */
const fs = require("fs");
const path = require("path");
const { BY_KEY, BY_ID } = require("../core/stations.js");
const { createCurves, fit, pointsOf } = require("./curvas.js");

const DAYS = 30; // a curva de cada troço é que precisa deles todos
const KEEP_DAYS = 45;
const MIN_N = 3;
const RECENTES = 15;
const OFF_PLAN = 0.5; // aceita-se até metade a mais ou a menos do horário
const ON_TIME_MS = 30000; // só quem chega em cima da hora mostra a paragem mínima
const DWELL = [25, 150]; // s
const MIN_CURVA = 150; // pontos próprios para trocar a curva de arranque

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/** Medidas de uma viagem: nós { key, arrS, depS, arrR, depR } (ms). */
const measure = (dir, nodes) => {
  const out = [];
  nodes.forEach((n, i) => {
    const x = nodes[i + 1];
    if (n.depR && x && x.arrR && x.arrR > n.depR)
      out.push({ k: `r|${dir}|${n.key}`, to: x.key, s: (x.arrR - n.depR) / 1000, at: n.depR });
    if (i && x && n.arrR && n.depR && n.depR > n.arrR && n.depS - n.arrR < ON_TIME_MS)
      out.push({ k: `d|${dir}|${n.key}`, s: (n.depR - n.arrR) / 1000, at: n.arrR });
  });
  return out;
};

/** @param {object} o.curves  curvas já feitas (banco de ensaio), em vez das de dataDir */
const createTempos = ({ dir = null, dataDir = null, curves: given = null, clock = Date.now, log = console } = {}) => {
  const read = (f) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") log.error(`[TEMPOS] ${f}: ${e.message}`);
      return {};
    }
  };
  let base = dataDir ? read("tempos-base.json") : {};
  let manual = dataDir ? read("tempos-manuais.json") : {};
  let raw = new Map(); // chave → [{ s, at }], por ordem de hora
  const table = new Map(); // chave → mediana dos últimos (s)
  let version = 1;
  const loadCurves = () => given || createCurves({ dataDir, log });
  let curves = loadCurves();

  const add = (m) => {
    if (!raw.has(m.k)) raw.set(m.k, []);
    const a = raw.get(m.k);
    a.push({ s: m.s, at: m.at });
    if (a.length > 1 && m.at < a[a.length - 2].at) a.sort((x, y) => x.at - y.at);
    if (a.length > RECENTES) a.shift();
  };
  const build = () => {
    table.clear();
    for (const [k, a] of raw) if (a.length >= MIN_N) table.set(k, median(a.map((x) => x.s)));
    version++;
  };

  const files = () => {
    try {
      return fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).sort();
    } catch (_) {
      return [];
    }
  };
  /** Relê os últimos 30 dias (arranque e todas as noites). */
  const reload = () => {
    if (dataDir) {
      base = read("tempos-base.json");
      manual = read("tempos-manuais.json");
    }
    raw = new Map();
    curves = loadCurves();
    const seen = new Map(); // troço → [[u, x]]
    if (dir) {
      const all = files();
      const day = (n) => new Date(clock() - n * 864e5).toISOString().slice(0, 10);
      for (const f of all) {
        if (f.slice(0, 10) < day(KEEP_DAYS)) {
          fs.unlink(path.join(dir, f), () => {});
          continue;
        }
        if (f.slice(0, 10) < day(DAYS)) continue;
        for (const l of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
          if (!l) continue;
          try {
            const r = JSON.parse(l);
            const T = (x) => (x == null ? null : r.t + x * 1000);
            const nodes = r.n.map((x) => ({ key: BY_ID[x[0]].key, arrS: T(x[1]), depS: T(x[2]), arrR: T(x[3]), depR: T(x[4]) }));
            for (const m of measure(r.d, nodes)) add(m);
            if (!r.p || !r.m) continue;
            nodes.forEach((n, i) => (n.m = r.m[i]));
            for (const z of pointsOf(r.d, nodes, r.p.map(([x, m]) => [T(x), m]))) {
              if (!seen.has(z.k)) seen.set(z.k, []);
              seen.get(z.k).push([z.u, z.x]);
            }
          } catch (_) {
            /* linha cortada por um reinício */
          }
        }
      }
    }
    for (const [k, a] of seen) if (a.length >= MIN_CURVA) curves.set(k, fit(a));
    build();
  };

  if (dir) fs.mkdirSync(dir, { recursive: true });
  reload();

  const lookup = (k) => {
    if (manual[k] > 0) return { s: manual[k], manual: true };
    if (table.has(k)) return { s: table.get(k) };
    if (Array.isArray(base[k])) return { s: base[k][0] };
    return null;
  };

  return {
    /** s entre a partida de key e a chegada à seguinte. planS = o do horário. */
    run: (dirc, key, planS) => {
      const x = lookup(`r|${dirc}|${key}`);
      if (!x) return planS;
      if (!x.manual && planS > 0 && Math.abs(x.s - planS) > planS * OFF_PLAN) return planS;
      return x.s;
    },
    /** s parado na estação quando chega em cima da hora; null = não se sabe. */
    dwell: (dirc, key) => {
      const x = lookup(`d|${dirc}|${key}`);
      return x ? Math.max(DWELL[0], Math.min(DWELL[1], x.s)) : null;
    },
    /** Parte do caminho feita à parte u do tempo entre key e a seguinte. */
    progress: (dirc, key, u) => curves.at(dirc, key, u),
    /**
     * Comboio terminado: os tempos contam logo; a curva, na noite seguinte.
     * @param {object|null} track { m: [m de cada estação], p: [[ms, m]] }, com m
     *   crescente no sentido de marcha e as horas do GPS já sem o atraso dele
     */
    learn: (trip, track = null) => {
      const N = trip.nodes;
      if (N[0].depS == null || !N.some((n) => n.arrR || n.depR)) return;
      // Estações saltadas mudam o tempo do troço: não servem.
      if (trip.skipped && trip.skipped.length) return;
      for (const m of measure(trip.dir, N)) add(m);
      build();
      if (!dir) return;
      const t = N[0].depS;
      const D = (x) => (x == null ? null : Math.round((x - t) / 1000));
      const row = { c: trip.id, d: trip.dir, t, n: N.map((n) => [BY_KEY[n.key].id, D(n.arrS), D(n.depS), D(n.arrR), D(n.depR)]) };
      if (track && track.p.length) {
        row.m = track.m.map(Math.round);
        row.p = track.p.map(([ts, m]) => [D(ts), Math.round(m)]);
      }
      fs.appendFile(path.join(dir, `${trip.opDate}.jsonl`), JSON.stringify(row) + "\n", (e) => {
        if (e) log.error("[TEMPOS]", e.code);
      });
    },
    reload,
    version: () => version,
    stats: () => ({ trocos: [...table.keys()].filter((k) => k[0] === "r").length, curvas: curves.size(), medidas: [...raw.values()].reduce((a, l) => a + l.length, 0) }),
  };
};

module.exports = { createTempos, measure, median };
