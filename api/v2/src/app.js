"use strict";
require("./core/tz.js");
// Montagem da v2. Recebe tudo o que é externo (segredos, fetch, relógio) para
// se poder testar sem rede.
const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const { createLine } = require("./core/geometry.js");
const { BOT_UA, ipReady, isUrl } = require("./core/config.js");
const { createSchedule } = require("./schedule/schedule.js");
const verify = require("./schedule/verify.js");
const analytics = require("./extra/analytics.js");
const avisos = require("./extra/avisos.js");
const { createInfoDelay } = require("./extra/info-delay.js"); // [INFO-DELAY]
const JumpGuard = require("./gps/jump-guard.js");
const { createIpClient } = require("./ip/client.js");
const { createTmlPoller } = require("./gps/tml.js");
const { createObserver } = require("./gps/observer.js");
const { createMatcher } = require("./gps/matcher.js");
const { createPositioner } = require("./engine/position.js");
const { createEngine } = require("./engine/engine.js");
const { createMotor } = require("./nucleo/motor.js");
const { createMemory } = require("./nucleo/memoria.js");
const { createTempos } = require("./schedule/tempos.js");
const { createRecorder } = require("./gravador.js");
const { createEcho } = require("./ip/eco.js");
const { createBoards } = require("./estacoes/quadros.js");
const { createFinals } = require("./estacoes/finais.js");
const { createCompare } = require("./extra/comparar.js");
const { createOutput } = require("./output/v2-output.js");
const routes = require("./output/routes.js");

const createApp = ({ root, env, secrets, fetchImpl = fetch, log = console }) => {
  const data = path.join(root, "data");
  const state = env.stateDir || path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const json = (f) => JSON.parse(fs.readFileSync(path.join(data, "geo", f), "utf8"));
  const stationsDetailed = json("fertagus_stations_detailed.json");
  const line = createLine(json("fertagus_line_detailed.json"), stationsDetailed);
  const schedule = createSchedule(data, verify);

  const ip = ipReady(secrets)
    ? createIpClient({
        base: secrets.ipBase,
        trainPath: secrets.ipTrain,
        stopPath: secrets.ipStop || null,
        keys: { PRIM: secrets.ipPrim, SEC: secrets.ipSec },
        active: secrets.ipActive,
        dailyCap: env.ipDailyCap,
        userAgent: BOT_UA,
        statePath: path.join(state, "ip-pedidos.json"),
        fetchImpl,
        log,
      })
    : null;
  if (!ip) log.warn("[V2] IP desligada ou sem segredos API-CIRC-*: modo só-GPS.");

  // ── Os dois motores (até à fase 5) ──
  // Um responde e pede à IP; o outro ouve as mesmas respostas, sem pedidos a
  // mais, só para se comparar.
  const main = env.motor === "novo" ? "novo" : "atual";
  const both = env.comparar !== false;
  const mute = { log() {}, warn() {}, error: (...a) => log.error("[SOMBRA]", ...a) };
  const recorder = env.gravar ? createRecorder({ dir: path.join(state, "gravacoes"), log }) : null;
  const echo = createEcho({ up: () => !!ip && ip.isUp() });
  const listeners = [];
  const ipBus = ip && {
    ...ip,
    getTrain: async (id, date, urgent) => {
      const r = await ip.getTrain(id, date, urgent);
      if (r.kind === "dark" && !r.why) return r; // às escuras: nem chegou a perguntar
      const at = Date.now();
      for (const f of listeners)
        try {
          f(id, date, r, at);
        } catch (e) {
          log.error("[SOMBRA]", e.stack || e.message);
        }
      return r;
    },
  };
  if (recorder) listeners.push(recorder.ip);

  // ── Estações terminais (StopCall) ── um só conjunto de quadros para os dois.
  const boards = ip && ip.getStop ? createBoards({ getStop: ip.getStop, onAnswer: recorder ? recorder.board : null, log }) : null;
  if (ip && !boards) log.warn("[V2] API-CIRC-STOP em falta: sem quadros das estações.");
  const finals = ip ? createFinals({ file: path.join(state, "finais.json"), log }) : null;

  let engine;
  let seen = 0;
  const ears = []; // quem recebe os pontos da TML
  const poller = isUrl(secrets.tmlUrl)
    ? createTmlPoller({
        url: secrets.tmlUrl,
        userAgent: BOT_UA,
        everyMs: env.tmlPollMs,
        idle: () => engine.idle(Date.now()),
        onVehicles: (list, now) => {
          seen = list.length;
          for (const f of ears) f(list, now);
        },
        onError: recorder ? recorder.gpsError : null,
        fetchImpl,
        log,
      })
    : null;
  if (!poller) log.warn("[V2] API-LOCATION em falta: sem GPS.");
  const tml = { isUp: () => !!poller && poller.isUp(), seen: () => seen, stats: () => (poller ? poller.stats() : null) };
  if (recorder) ears.push(recorder.gps);

  const infoDelay = createInfoDelay({ dir: path.join(state, "info-delay"), log }); // [INFO-DELAY]
  const tempos = createTempos({ dir: path.join(state, "percursos"), dataDir: data, log });
  const probe = env.infoDelay === false ? null : infoDelay.probe; // [INFO-DELAY]
  const engines = {};
  let compare = null;

  const buildOld = (first) => {
    const observer = createObserver(line);
    const matcher = createMatcher({ observer, log: first ? log : mute });
    const positioner = createPositioner({ line, observer, matcher });
    ears.push((list, now) => observer.ingest(list, now));
    if (!first) listeners.push(echo.hear);
    engines.atual = createEngine({
      probe: first ? probe : null, clock: Date.now,
      schedule, line, observer, matcher, positioner, ip: ip && (first ? ipBus : echo), tmlUp: tml.isUp, boards, finals,
      analytics: first ? analytics : null, delayDiscountS: env.delayDiscountS, log: first ? log : mute,
    });
    engines.atual.matcher = matcher;
  };
  const buildNew = (first) => {
    const m = createMotor({
      schedule, line, tempos, ip: ipBus, passive: !first, tmlUp: tml.isUp, clock: Date.now, boards, finals,
      analytics: first ? analytics : null, probe: first ? probe : null,
      memory: createMemory({ file: path.join(state, "nucleo.json"), log }),
      onFinish: (t) => compare && compare.finish(t),
      aheadMs: env.posAheadMs || 0, delayDiscountS: env.delayDiscountS, log: first ? log : mute,
    });
    ears.push(m.onGps);
    if (!first) listeners.push(m.onIp);
    engines.novo = m;
  };
  if (main === "atual" || both) buildOld(main === "atual");
  if (main === "novo" || both) buildNew(main === "novo");
  engine = engines[main];
  const outs = Object.fromEntries(Object.entries(engines).map(([k, e]) => [k, createOutput({ engine: e, schedule, boards })]));
  const out = outs[main];
  if (both) compare = createCompare({ dir: path.join(state, "comparar"), line, outs, progress: tempos.progress, log });

  const app = express();
  app.disable("x-powered-by");
  app.use(cors());
  const auth = routes(app, { root, apiKey: secrets.apiKey, engine, out, outs, main, boards, avisos, analytics, ip, tml, matcher: engine.matcher, tempos, recorder });
  if (env.infoDelay !== false) infoDelay.mount(app, compare); // [INFO-DELAY]

  let timer = null;
  let lastReset = null;
  let savedAt = 0;
  const step = () => {
    const now = Date.now();
    const d = new Date(now);
    if (d.getHours() === 4 && lastReset !== d.getDate()) {
      lastReset = d.getDate();
      JumpGuard.reset();
      if (compare) compare.clean();
    }
    if (boards) boards.tick(now);
    for (const [k, e] of Object.entries(engines))
      try {
        e.tick(now);
      } catch (err) {
        log.error(`[V2] tick (${k}):`, err.stack || err.message);
      }
    if (finals && engine.day() && now - savedAt > 30000) {
      savedAt = now;
      finals.save(engine.day(), engine.trips());
    }
    if (compare)
      try {
        compare.tick(now, engines.novo.trips());
      } catch (err) {
        log.error("[COMPARAR]", err.stack || err.message);
      }
  };

  return {
    app, engine, engines, out, ip,
    start: () => {
      if (poller) poller.start();
      step();
      timer = setInterval(step, 1000);
    },
    stop: () => {
      clearInterval(timer);
      if (poller) poller.stop();
      if (engines.novo) engines.novo.save(Date.now());
      if (finals && engine.day()) finals.save(engine.day(), engine.trips(), true);
      if (recorder) recorder.stop();
    },
  };
};

module.exports = { createApp };
