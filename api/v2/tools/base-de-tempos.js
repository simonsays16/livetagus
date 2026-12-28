"use strict";
/**
 * Faz data/tempos-base.json e data/curvas-base.json (o ponto de partida de quem
 * ainda não aprendeu nada) a partir das gravações.
 *   node tools/base-de-tempos.js                    todas as de state/gravacoes
 *   node tools/base-de-tempos.js ficheiro.jsonl …   estas
 */
require("../src/core/tz.js");
const fs = require("fs");
const path = require("path");
const { readRecording } = require("../src/gravador.js");
const { createLine } = require("../src/core/geometry.js");
const { createRepeats } = require("../src/gps/repetidos.js");
const { BY_KEY } = require("../src/core/stations.js");
const { fit, pointsOf } = require("../src/schedule/curvas.js");
const { measure, median } = require("../src/schedule/tempos.js");

const ROOT = path.join(__dirname, "..");
const LAG_MS = 28000; // atraso do GPS medido a 23/12, o que o motor também desconta
const NEAR_M = 500;
const MIN_N = 5;

/** @param {function} use (comboio) → entra na conta? */
const learn = (recordings, line, { use = () => true, lagMs = LAG_MS } = {}) => {
  const P = new Map();
  const T = new Map(); // tempos: chave → [s]
  for (const events of recordings) {
    const truth = new Map(); // comboio → última resposta da IP
    for (const e of events) if (e.i && e.s) truth.set(e.i, e.s);
    for (const [id, t] of truth)
      if (use(id))
        for (const m of measure(t.dir, t.nodes)) {
          if (!T.has(m.k)) T.set(m.k, []);
          T.get(m.k).push(m.s);
        }
    const first = createRepeats();
    const seen = new Map();
    const pts = new Map();
    for (const e of events)
      for (const [id, lat, lng, raw] of e.g || []) {
        const ts = first(id, lat, lng, raw);
        const old = seen.get(id);
        if (ts == null || old === ts) continue;
        seen.set(id, ts);
        if (old == null || !truth.has(id) || !use(id)) continue;
        const p = line.project(lng, lat);
        if (p.dist > NEAR_M) continue;
        if (!pts.has(id)) pts.set(id, []);
        pts.get(id).push([ts - lagMs, p.m * line.signOf(truth.get(id).dir)]);
      }
    for (const [id, a] of pts) {
      const t = truth.get(id);
      const s = line.signOf(t.dir);
      const nodes = t.nodes.map((n) => ({ ...n, m: line.stations[n.key].m * s }));
      // Estações saltadas mudam a curva do troço: não servem.
      if (nodes.some((n, i) => i && Math.abs(BY_KEY[n.key].idx - BY_KEY[nodes[i - 1].key].idx) !== 1)) continue;
      for (const z of pointsOf(t.dir, nodes, a)) {
        if (!P.has(z.k)) P.set(z.k, []);
        P.get(z.k).push([z.u, z.x]);
      }
    }
  }
  const out = {};
  for (const k of [...P.keys()].sort()) {
    const f = fit(P.get(k));
    if (f) out[k] = f;
  }
  const times = {};
  for (const k of [...T.keys()].sort()) if (T.get(k).length >= MIN_N) times[k] = [Math.round(median(T.get(k))), T.get(k).length];
  return { curves: out, times, points: [...P.values()].reduce((a, l) => a + l.length, 0) };
};

module.exports = { learn };

if (require.main === module) {
  const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", "geo", f), "utf8"));
  const line = createLine(json("fertagus_line_detailed.json"), json("fertagus_stations_detailed.json"));
  const dir = path.join(ROOT, "state", "gravacoes");
  const files = process.argv.length > 2 ? process.argv.slice(2) : fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f));
  const { curves, times, points } = learn(files.map(readRecording), line);
  const write = (f, o) => fs.writeFileSync(path.join(ROOT, "data", f), `{\n${Object.entries(o).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
  write("curvas-base.json", curves);
  write("tempos-base.json", times);
  console.log(`${Object.keys(times).length} tempos e ${Object.keys(curves).length} curvas em data/ (${points} pontos, ${files.length} gravações).`);
}
