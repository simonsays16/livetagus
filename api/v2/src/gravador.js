"use strict";
/**
 * gravador.js — Grava o que as duas fontes disseram, para se poder repetir o
 * dia no motor (tools/repetir.js). Só escreve o que mudou.
 *
 *   state/gravacoes/AAAA-MM-DD.jsonl, uma linha por acontecimento:
 *   { t, g: [[id, lat, lng, ts], …] }   pontos novos da TML, em bruto
 *   { t, gn }                           leituras da TML no último minuto
 *   { t, ge: "HTTP 500" }               a TML falhou
 *   { t, i, d, k, s? }                  resposta da IP: comboio, data, tipo e,
 *                                       se mudou, os dados (w: a forma do que
 *                                       não se percebeu)
 *   { t, q, k, s?, x? }                 quadro de uma estação: linhas novas ou
 *                                       mudadas (s) e as que saíram (x)
 *   { t, txt }                          texto da IP nunca visto (situação, obs)
 *
 * Nunca guarda URLs nem chaves. Se falhar, cala-se: gravar não pode estragar
 * a API.
 */
const fs = require("fs");
const path = require("path");
const { opDate } = require("./core/dates.js");

const KEEP_DAYS = 14;
const FLUSH_MS = 5000;
const MAX_BUFFER = 2e6; // caracteres: disco cheio não pode encher a memória

const createRecorder = ({ dir, clock = Date.now, log = console, max = 60e6 }) => {
  let buf = [];
  let size = 0;
  let day = null;
  let written = 0;
  let busy = false;
  let broken = false;
  let polls = 0;
  let minute = 0;
  const lastFix = new Map(); // id → ts
  const lastIp = new Map(); // comboio → JSON
  const lastBoard = new Map(); // estação → Map(chave → JSON)
  const texts = new Set();

  const file = (d) => path.join(dir, `${d}.jsonl`);
  const setDay = (d) => {
    day = d;
    lastIp.clear();
    lastFix.clear();
    lastBoard.clear();
    try {
      fs.mkdirSync(dir, { recursive: true });
      written = fs.existsSync(file(d)) ? fs.statSync(file(d)).size : 0;
      const keep = opDate(clock() - KEEP_DAYS * 864e5);
      for (const f of fs.readdirSync(dir)) if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < keep) fs.unlinkSync(path.join(dir, f));
    } catch (e) {
      fail(e);
    }
  };
  const fail = (e) => {
    if (!broken) log.error(`[GRAVADOR] ${e.code || e.message}. A API continua sem gravar.`);
    broken = true;
  };
  const roll = (t) => {
    const d = opDate(t);
    if (d === day) return;
    flush(true);
    setDay(d);
  };
  const push = (o) => {
    roll(o.t);
    if (written + size > max || size > MAX_BUFFER) return;
    const s = JSON.stringify(o) + "\n";
    buf.push(s);
    size += s.length;
  };
  const flush = (sync = false) => {
    if (!buf.length || !day || (busy && !sync)) return;
    const s = buf.join("");
    buf = [];
    size = 0;
    written += s.length;
    if (sync) {
      try {
        fs.appendFileSync(file(day), s);
      } catch (e) {
        fail(e);
      }
      return;
    }
    busy = true;
    fs.appendFile(file(day), s, (e) => {
      busy = false;
      if (e) fail(e);
      else broken = false;
    });
  };
  const note = (list, t) => {
    for (const x of list)
      if (!texts.has(x)) {
        texts.add(x);
        push({ t, txt: x });
      }
  };
  const timer = setInterval(() => flush(), FLUSH_MS);
  timer.unref();
  const safe = (f) => (...a) => {
    try {
      f(...a);
    } catch (e) {
      fail(e);
    }
  };

  return {
    gps: safe((list, t) => {
      roll(t);
      polls++;
      const m = Math.floor(t / 60000);
      if (m !== minute) {
        if (minute) push({ t, gn: polls });
        minute = m;
        polls = 0;
      }
      const g = [];
      for (const f of list) {
        if (lastFix.get(f.id) === f.ts) continue;
        lastFix.set(f.id, f.ts);
        g.push([f.id, f.rlat ?? f.lat, f.rlng ?? f.lng, f.ts]);
      }
      if (g.length) push({ t, g });
    }),
    gpsError: safe((msg, t) => push({ t, ge: String(msg).slice(0, 80) })),
    ip: safe((id, date, r, t) => {
      const o = { t, i: String(id), d: date, k: r.kind };
      if (r.why) o.w = String(r.why).slice(0, 300);
      if (r.kind === "ok") {
        roll(t);
        const { texts: seen = [], ...data } = r.data;
        const s = JSON.stringify(data);
        if (lastIp.get(o.i) !== s) {
          lastIp.set(o.i, s);
          o.s = data;
        }
        note(seen, t);
      }
      push(o);
    }),
    board: safe((key, r, t) => {
      const o = { t, q: key, k: r.kind };
      if (r.why) o.w = String(r.why).slice(0, 300);
      if (r.kind === "ok") {
        roll(t);
        const old = lastBoard.get(key) || new Map();
        const cur = new Map([...r.data.rows].map(([k, row]) => [k, JSON.stringify(row)]));
        lastBoard.set(key, cur);
        o.s = [...cur].filter(([k, s]) => old.get(k) !== s).map(([k]) => r.data.rows.get(k));
        o.x = [...old.keys()].filter((k) => !cur.has(k));
        note(r.data.texts, t);
      }
      push(o);
    }),
    stop: () => {
      clearInterval(timer);
      flush(true);
    },
    stats: () => ({ dia: day, MB: Math.round((written + size) / 1e5) / 10, parado: broken }),
  };
};

/** Lê uma gravação. Linhas cortadas por um reinício são ignoradas. */
const readRecording = (f) => {
  const out = [];
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    if (!l) continue;
    try {
      out.push(JSON.parse(l));
    } catch (_) {
      /* linha cortada */
    }
  }
  return out;
};

module.exports = { createRecorder, readRecording };
