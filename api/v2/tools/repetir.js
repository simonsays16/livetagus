"use strict";
/**
 * Banco de ensaio: repete uma gravação nos dois motores e mede-os.
 *   node tools/repetir.js                    a gravação mais recente
 *   node tools/repetir.js 2026-12-23         um dia
 *   node tools/repetir.js 2026-12-23 17:00 20:00
 *   … --plano    o motor novo só com o horário, sem os tempos aprendidos
 * A mesma gravação dá sempre o mesmo relatório.
 */
require("../src/core/tz.js");
const fs = require("fs");
const path = require("path");
const { readRecording } = require("../src/gravador.js");
const { createSchedule } = require("../src/schedule/schedule.js");
const verify = require("../src/schedule/verify.js");
const { createTempos } = require("../src/schedule/tempos.js");
const { createLine } = require("../src/core/geometry.js");
const { createEcho } = require("../src/ip/eco.js");
const { createBoards } = require("../src/estacoes/quadros.js");
const JumpGuard = require("../src/gps/jump-guard.js");
const { createRepeats } = require("../src/gps/repetidos.js");
const { createObserver } = require("../src/gps/observer.js");
const { createMatcher } = require("../src/gps/matcher.js");
const { createPositioner } = require("../src/engine/position.js");
const { createEngine } = require("../src/engine/engine.js");
const { createMotor } = require("../src/nucleo/motor.js");
const { createOutput } = require("../src/output/v2-output.js");
const { createMeter, summarize } = require("../src/extra/medidor.js");

const ROOT = path.join(__dirname, "..");
const mute = { log() {}, warn() {}, error() {} };

const replay = async (events, { data = path.join(ROOT, "data"), plan = false, from = 0, to = Infinity, motors = ["atual", "novo"], each = null, curves = null } = {}) => {
  const ev = events.filter((e) => e.t >= from && e.t <= to).sort((a, b) => a.t - b.t);
  if (!ev.length) throw new Error("Gravação vazia nesse intervalo.");
  const json = (f) => JSON.parse(fs.readFileSync(path.join(data, "geo", f), "utf8"));
  const line = createLine(json("fertagus_line_detailed.json"), json("fertagus_stations_detailed.json"));
  const schedule = createSchedule(data, verify);
  let now = ev[0].t;
  const st = { ipOk: 0, ipBad: 0, tmlOk: 0, tmlBad: 0 };
  const ipUp = () => st.ipOk > 0 && !(st.ipBad >= 10 && now - st.ipOk > 60000);
  const tmlUp = () => st.tmlOk > 0 && st.tmlBad < 3;
  const echo = createEcho({ clock: () => now, up: ipUp });
  const truth = new Map(); // comboio → última resposta (as horas reais todas)
  const lastOk = new Map();

  const boards = createBoards({ clock: () => now, log: mute });
  const rows = new Map(); // estação → linhas do último quadro

  const run = {};
  const tempos = createTempos({ dataDir: plan ? null : data, curves, clock: () => now, log: mute });
  if (motors.includes("atual")) {
    const observer = createObserver(line);
    const matcher = createMatcher({ observer, log: mute });
    const positioner = createPositioner({ line, observer, matcher });
    const engine = createEngine({ schedule, line, observer, matcher, positioner, ip: echo, tmlUp, boards, clock: () => now, log: mute });
    run.atual = { engine, gps: (l) => observer.ingest(l, now), ip: echo.hear };
  }
  if (motors.includes("novo")) {
    const engine = createMotor({ schedule, line, tempos, ip: echo, passive: true, learn: !plan, tmlUp, boards, clock: () => now, log: mute });
    run.novo = { engine, gps: (l) => engine.onGps(l, now), ip: (id, d, r) => engine.onIp(id, d, r, now) };
    if (!run.atual) run.novo.also = echo.hear;
  }
  for (const r of Object.values(run)) {
    r.out = createOutput({ engine: r.engine, schedule });
    r.meter = createMeter(line, tempos.progress);
  }

  JumpGuard.reset();
  const firstSeen = createRepeats();
  let i = 0;
  const end = ev[ev.length - 1].t;
  for (; now <= end; now += 1000) {
    for (; i < ev.length && ev[i].t <= now; i++) {
      const e = ev[i];
      if (e.g) {
        st.tmlOk = e.t;
        st.tmlBad = 0;
        const list = e.g.map(([id, lat, lng, raw]) => [id, lat, lng, firstSeen(id, lat, lng, raw)]).filter((x) => x[3] != null).map(([id, lat, lng, ts]) => ({ id, ts, rlat: lat, rlng: lng, ...JumpGuard.check(id, lat, lng, ts) }));
        for (const r of Object.values(run)) r.gps(list);
      } else if (e.gn) st.tmlBad = 0;
      else if (e.ge) st.tmlBad++;
      else if (e.q) {
        if (e.k !== "ok") continue;
        const m = new Map(rows.get(e.q));
        for (const k of e.x) m.delete(k);
        for (const r of e.s) m.set(`${r.id}|${r.runDate}`, r);
        rows.set(e.q, m);
        boards.put(e.q, { rows: m }, now);
      } else if (e.i) {
        const k = `${e.i}|${e.d}`;
        const r = { kind: e.k };
        if (e.k === "ok") {
          r.data = e.s || lastOk.get(k);
          if (!r.data) continue; // a gravação começou a meio
          lastOk.set(k, r.data);
          truth.set(e.i, r.data);
          st.ipOk = e.t;
          st.ipBad = 0;
        } else if (e.k === "error") st.ipBad++;
        for (const m of Object.values(run)) {
          m.ip(e.i, e.d, r);
          if (m.also) m.also(e.i, e.d, r);
        }
      }
    }
    for (const r of Object.values(run)) {
      r.engine.tick(now);
      const trips = r.engine.trips();
      r.meter.sample(r.out.positions(now), (id) => (trips.get(id) ? trips.get(id).dir : null), now);
    }
    if (each) each(run, now);
    await null; // o motor atual recebe a IP por promessas
    await null;
    await null;
    await null;
  }

  const seen = (id) => {
    const t = run.novo && run.novo.engine.trips().get(id);
    return (t && t.track) || [];
  };
  // Só entram os comboios que os dois puderam medir.
  const byMotor = Object.fromEntries(Object.keys(run).map((k) => [k, []]));
  for (const [id, d] of truth) {
    const got = Object.entries(run).map(([k, r]) => [k, r.meter.close(id, d.dir, d.nodes, seen(id))]);
    if (got.every(([, o]) => o)) for (const [k, o] of got) byMotor[k].push(o);
  }
  return Object.fromEntries(Object.entries(byMotor).map(([k, l]) => [k, summarize(l)]));
};

const LINES = [
  ["Comboios", (x) => x.comboios, ""],
  ["Erro nas estações, mediana", (x) => x.estacao.mediana, " m"],
  ["Erro nas estações, pior 10%", (x) => x.estacao.p90, " m"],
  ["Erro entre estações, mediana", (x) => x.troco.mediana, " m", "120 m"],
  ["Erro entre estações, pior 10%", (x) => x.troco.p90, " m", "500 m"],
  ["Contra o GPS seguinte, mediana", (x) => x.gps.mediana, " m"],
  ["Contra o GPS seguinte, pior 10%", (x) => x.gps.p90, " m"],
  ["Parado com o comboio a andar", (x) => x.parado, "%", "0,2%"],
  ["Saltos", (x) => x.saltos, "", "0"],
  ["Mudanças bruscas de velocidade", (x) => x.solavancos, "%", "2%"],
  ["Acima de 150 km/h", (x) => x.depressa, "%", "0%"],
  ["Boarding certo", (x) => x.boarding, "%", "85%"],
  ["Boarding sem lá estar", (x) => x.boardingFalso, "%", "8%"],
  ["Posição marcada como real", (x) => x.real, "%"],
];
const table = (rep) => {
  const ks = Object.keys(rep);
  const f = (v, u) => (v == null ? "–" : String(v).replace(".", ",") + u);
  return [
    ["", ...ks, "meta"],
    ...LINES.map(([n, g, u, meta]) => [n, ...ks.map((k) => f(g(rep[k]), u)), meta || ""]),
  ].map((r) => r[0].padEnd(34) + r.slice(1).map((c) => c.padStart(10)).join("")).join("\n");
};

/** O que a gravação diz dos pontos da TML. */
const gpsFacts = (events) => {
  const last = new Map();
  const age = [];
  const gap = [];
  let same = 0;
  let n = 0;
  for (const e of events)
    for (const [id, lat, lng, ts] of e.g || []) {
      n++;
      age.push((e.t - ts) / 1000);
      const p = last.get(id);
      if (p && ts > p.ts) {
        gap.push((ts - p.ts) / 1000);
        if (p.lat === lat && p.lng === lng) same++;
      }
      last.set(id, { lat, lng, ts });
    }
  const q = (a, p) => (a.length ? Math.round([...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)]) : "–");
  return [
    `Pontos da TML: ${n} · falhas: ${events.filter((e) => e.ge).length}`,
    `Idade ao chegar: mínimo ${q(age, 0)} s, mediana ${q(age, 0.5)} s, 90% até ${q(age, 0.9)} s`,
    `Entre pontos do mesmo comboio: mediana ${q(gap, 0.5)} s, 90% até ${q(gap, 0.9)} s`,
    `Sítio exatamente igual com hora nova: ${n ? Math.round((100 * same) / n) : 0}%`,
  ].join("\n");
};

module.exports = { replay, table, gpsFacts };

if (require.main === module)
  (async () => {
    const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
    const dir = path.join(ROOT, "state", "gravacoes");
    const day = args[0] || (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().pop() : "")?.slice(0, 10);
    if (!day) throw new Error("Ainda não há gravações em state/gravacoes.");
    const T = (h, def) => (h ? new Date(`${day}T${h.length === 5 ? `${h}:00` : h}`).getTime() : def);
    const events = readRecording(path.join(dir, `${day}.jsonl`));
    const at = Date.now();
    const rep = await replay(events, { from: T(args[1], 0), to: T(args[2], Infinity), plan: process.argv.includes("--plano") });
    console.log(`\nGravação de ${day}: ${events.length} linhas, repetida em ${Math.round((Date.now() - at) / 1000)} s\n`);
    console.log(table(rep));
    console.log(`\n${gpsFacts(events)}`);
    const texts = [...new Set(events.filter((e) => e.txt).map((e) => e.txt))];
    if (texts.length) console.log(`\nTextos da IP: ${texts.join(" · ")}`);
  })().catch((e) => {
    console.error("[ERRO]", e.message);
    process.exit(1);
  });
