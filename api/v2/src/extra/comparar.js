"use strict";
/**
 * comparar.js — Os dois motores lado a lado, com as mesmas respostas da IP e
 * da TML. PROVISÓRIO: sai na fase 5, com o motor antigo.
 *   state/comparar/AAAA-MM-DD.jsonl: uma linha por comboio e por motor.
 */
const fs = require("fs");
const path = require("path");
const { createMeter, summarize } = require("./medidor.js");
const { opDate } = require("../core/dates.js");

const KEEP_DAYS = 45;
const WAIT_MS = 6 * 60 * 1000; // o outro motor pode fechar o comboio mais tarde

const createCompare = ({ dir, line, outs, progress = null, clock = Date.now, log = console }) => {
  fs.mkdirSync(dir, { recursive: true });
  const meters = Object.fromEntries(Object.keys(outs).map((k) => [k, createMeter(line, progress)]));
  const closing = new Map(); // comboio → { t, trip }

  const parse = (s) => s.split("\n").flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : [];
    } catch (_) {
      return [];
    }
  });
  const file = (d) => path.join(dir, `${d}.jsonl`);
  const read = async (d) => {
    try {
      return parse(await fs.promises.readFile(file(d), "utf8"));
    } catch (_) {
      return [];
    }
  };

  const tick = (now, trips) => {
    const dirOf = (id) => (trips.get(id) ? trips.get(id).dir : null);
    for (const k of Object.keys(outs)) meters[k].sample(outs[k].positions(now), dirOf, now);
    for (const [id, c] of closing) {
      if (now - c.t < WAIT_MS) continue;
      closing.delete(id);
      const got = Object.keys(outs).map((k) => [k, meters[k].close(id, c.dir, c.nodes, c.track)]);
      // Só conta se os dois se puderam medir: senão não é comparação.
      if (got.some(([, o]) => !o)) continue;
      const s = got.map(([k, o]) => JSON.stringify({ m: k, h: new Date(c.t).getHours(), ...o })).join("\n") + "\n";
      fs.appendFile(file(c.day), s, (e) => e && log.error("[COMPARAR]", e.code));
    }
  };

  return {
    tick,
    /** O comboio acabou: já se sabem as horas reais todas. */
    finish: (t) => closing.set(t.id, { t: clock(), dir: t.dir, day: t.opDate, nodes: t.nodes.map((n) => ({ key: n.key, arrR: n.arrR, depR: n.depR })), track: t.track || [] }),
    report: async (days) => {
      const list = (await Promise.all(days.map(read))).flat();
      return Object.fromEntries(Object.keys(outs).map((k) => [k, summarize(list.filter((r) => r.m === k))]));
    },
    clean: () => {
      const keep = opDate(clock() - KEEP_DAYS * 864e5);
      for (const f of fs.readdirSync(dir)) if (/^\d{4}/.test(f) && f.slice(0, 10) < keep) fs.unlink(path.join(dir, f), () => {});
    },
  };
};

module.exports = { createCompare };
