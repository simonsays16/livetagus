"use strict";
// Rotas /v2. Só leem o estado do motor; nenhuma espera por fontes externas.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { opDate } = require("../core/dates.js");
const { listed } = require("../estacoes/ligar.js");

const same = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

module.exports = (app, { root, apiKey, engine, out, outs = {}, main = null, tempos = null, recorder = null, boards = null, avisos, analytics, ip, tml, matcher, clock = Date.now }) => {
  const page403 = fs.readFileSync(path.join(root, "public", "403.html"), "utf8");
  const auth = (req, res, next) =>
    same(req.headers["x-api-key"], apiKey) ? next() : res.status(403).type("html").send(page403);

  const maxAge = (res, s) => res.set("Cache-Control", `public, max-age=${s}`);
  const env = (now) => ({ v: 2, ts: Math.floor(now / 1000), sd: opDate(now) });
  // Sem nenhuma fonte ao vivo não se inventa: 503, como hoje.
  const live = (req, res, next) =>
    engine.mode(clock()) === "nenhum"
      ? res.status(503).json({ err: "IP_DOWN", error: "IP_DOWN", status: "offline" })
      : next();
  const B = "/v2/fertagus";

  app.get(`${B}/feed/:dir`, auth, live, (req, res) => {
    const dir = String(req.params.dir).toLowerCase();
    if (dir !== "norte" && dir !== "sul") return res.status(404).json({ err: "BAD_DIR" });
    const now = clock();
    maxAge(res, 2);
    res.json({ ...env(now), ...out.feed(dir, now) });
  });

  app.get(`${B}/trip/:id`, auth, live, (req, res) => {
    const id = String(req.params.id);
    if (!/^\d{3,6}$/.test(id)) return res.status(400).json({ err: "BAD_ID" });
    const now = clock();
    const t = out.trip(id, now);
    if (!t) return res.status(404).json({ err: "TRIP_UNKNOWN" });
    maxAge(res, 2);
    res.json({ ...env(now), ...t });
  });

  // Aberta (sem chave), como hoje: a página inicial pede-a sem chave.
  // ?motor=novo|atual mostra o outro motor (só para testes, até à fase 5).
  const memos = {};
  app.get(`${B}/vehicle-positions`, live, (req, res) => {
    const now = clock();
    const k = Object.hasOwn(outs, req.query.motor) ? req.query.motor : "";
    let memo = memos[k];
    if (!memo || now - memo.t >= 1000) memo = memos[k] = { t: now, body: (k ? outs[k] : out).positions(now) };
    maxAge(res, 1);
    res.json(memo.body);
  });

  app.get(`${B}/stop/:id`, auth, live, (req, res) => {
    const now = clock();
    const lim = parseInt(req.query.limit, 10);
    const s = out.stop(req.params.id, now, lim > 0 && lim <= 200 ? lim : undefined);
    if (!s) return res.status(404).json({ err: "STOP_UNKNOWN" });
    maxAge(res, 5);
    res.json({ ...env(now), ...s });
  });

  app.get(`${B}/stats`, auth, (req, res) => {
    maxAge(res, 60);
    res.json(analytics.getStats());
  });
  app.get("/v2/alerts", auth, (req, res) => {
    maxAge(res, 30);
    res.json(avisos.getAvisos());
  });

  // ── Estado das fontes ──
  const src = { ip: { s: 0, c: null, desde: 0 }, tml: { s: 0, c: null, desde: 0 } };
  let lastSeen = clock();
  const set = (k, s, c, now) => {
    if (src[k].c !== c) src[k] = { s, c, desde: Math.floor(now / 1000) };
  };
  const evalSources = () => {
    const now = clock();
    const gpsUp = tml.isUp() && !engine.gpsFrozen();
    if (!ip) set("ip", gpsUp ? 0 : 2, "IP_BLOCKED", now);
    else if (engine.ipOk() && engine.ipFrozen()) set("ip", 1, "IP_FROZEN", now);
    else if (engine.ipOk()) set("ip", 0, "IP_OK", now);
    else set("ip", gpsUp ? 1 : 2, gpsUp ? (engine.ipFrozen() ? "IP_FROZEN" : "GPS_ONLY") : "IP_DOWN", now);
    if (!gpsUp) set("tml", engine.ipOk() ? 1 : 2, tml.isUp() ? "TML_FROZEN" : "TML_DOWN", now);
    else {
      if (tml.seen() > 0) lastSeen = now;
      const quiet = new Date(now).getHours() >= 6 && now - lastSeen > 120000;
      set("tml", quiet ? 1 : 0, quiet ? "TML_STALE" : "TML_OK", now);
    }
  };
  evalSources();
  const timer = setInterval(evalSources, 5000);
  timer.unref();

  /** No quadro da estação onde termina, com a hora de partida já passada. */
  const running = (now) => [...engine.trips().values()].filter((t) => !t.done && !t.suppressed && listed(t) && now >= t.nodes[0].depS).map((t) => t.id);

  app.get("/v2/status", auth, (req, res) => {
    maxAge(res, 5);
    const now = clock();
    res.json({
      v: 2,
      ts: Math.floor(now / 1000),
      gps: engine.ipOk() ? 0 : 1,
      modo: engine.mode(now),
      ...(main && { motor: main }),
      src,
      ipPedidos: ip ? ip.stats() : null,
      tmlPedidos: tml.stats ? tml.stats() : null,
      gpsMedido: matcher.stats(),
      ipMedido: engine.ipLagStats(),
      congelados: engine.frozenTrips(),
      ponteSemSinal: engine.ponteSemSinal(),
      ...(boards && { estacoes: boards.stats(now), aAndar: running(now) }),
      ...(tempos && { tempos: tempos.stats() }),
      ...(recorder && { gravador: recorder.stats() }),
    });
  });

  // Rotas de módulos à parte usam a mesma chave.
  app.get("/", (req, res) => res.json({ status: "online", version: "8.0.0-beta.1" }));
  return auth;
};
