"use strict";
/**
 * observer.js — O que cada veículo do GPS FEZ, sem acreditar no número dele.
 * Para cada veículo: posição na linha, sentido, se está parado, e os eventos
 * "chegou a X" / "saiu de X" (hora do GPS, ainda com o atraso do GPS).
 */
const MAX_OFF_LINE_M = 500;
const MOVE_M = 15; // menos do que isto é ruído, não movimento
// A TML só tem ponto novo de cada comboio de 20 em 20 a 75 s, em rajadas.
const FRESH_MS = 100 * 1000;
const FORGET_MS = 15 * 60 * 1000; // a ponte tira o GPS 5–7 min
const GAP_MS = 110 * 1000; // buraco no sinal: não se sabe a que horas passou
const DUP_MS = 5 * 60 * 1000;

const createObserver = (line) => {
  const V = new Map();

  const pushEvent = (v, type, key, dir, ts, recv, late = false) => {
    const dup = v.events.find(
      (e) => e.type === type && e.key === key && e.dir === dir && ts - e.ts < DUP_MS,
    );
    if (dup) return;
    // ts = hora do GPS · recv = quando o soubemos
    v.events.push({ type, key, dir, ts, recv, late, seen: false });
    if (v.events.length > 60) v.events.shift();
  };

  const onFix = (f, now) => {
    let v = V.get(f.id);
    if (v && f.ts <= v.ts) return; // o mesmo ponto outra vez
    const p = line.project(f.lng, f.lat);
    if (!p || p.dist > MAX_OFF_LINE_M) return;
    if (f.kind === "held") return; // salto por confirmar

    if (!v) {
      if (now - f.ts > FORGET_MS) return; // o último ponto de quem já se foi
      v = {
        id: f.id,
        firstTs: f.ts,
        ts: f.ts,
        recvTs: now,
        m: p.m,
        anchorM: p.m, // último ponto em que se mexeu a sério
        anchorSince: f.ts,
        dir: null,
        hist: [],
        events: [],
        moveTs: now, // última vez (nossa hora) que o vimos mexer-se
        regainTs: 0, // última vez que o sinal voltou depois de um buraco
        tripId: null, // ligação feita pelo matcher
        fixes: 0,
      };
      V.set(f.id, v);
    } else if (f.kind === "jump_accepted" || (f.ts - v.ts > GAP_MS && Math.abs(p.m - v.anchorM) >= MOVE_M)) {
      // O sinal voltou noutro sítio (ponte, túnel): as passagens pelo meio não
      // têm hora. Só se sabe que JÁ está onde está ("late").
      const dir = line.dirOf(Math.sign(p.m - v.anchorM));
      const key = line.stationAt(p.m);
      if (key && dir) pushEvent(v, "arr", key, dir, f.ts, now, true);
      if (dir) v.dir = dir;
      v.anchorM = p.m;
      v.anchorSince = f.ts;
      v.moveTs = now;
      v.regainTs = f.ts;
      v.hist = [];
    } else {
      const delta = p.m - v.anchorM;
      if (Math.abs(delta) >= MOVE_M) {
        const sign = delta > 0 ? 1 : -1;
        const t0 = v.ts; // última vez que o vimos ainda na âncora
        const from = v.anchorM;
        const timeAt = (m) => t0 + ((m - from) / delta) * (f.ts - t0);
        const dir = line.dirOf(sign);
        const hits = [];
        for (const s of Object.values(line.stations)) {
          const entry = sign > 0 ? s.lo : s.hi;
          const exit = sign > 0 ? s.hi : s.lo;
          if ((entry - from) * sign > 0 && (p.m - entry) * sign >= 0)
            hits.push(["arr", s.key, entry]);
          if ((exit - from) * sign > 0 && (p.m - exit) * sign >= 0)
            hits.push(["dep", s.key, exit]);
        }
        hits.sort((a, b) => (a[2] - b[2]) * sign);
        for (const [type, key, m] of hits) pushEvent(v, type, key, dir, timeAt(m), now);
        v.dir = dir;
        v.anchorM = p.m;
        v.anchorSince = f.ts;
        v.moveTs = now;
      }
    }
    v.ts = f.ts;
    v.recvTs = now;
    v.m = p.m;
    v.fixes++;
    v.hist.push({ ts: f.ts, m: p.m });
    while (v.hist.length > 2 && f.ts - v.hist[0].ts > 40000) v.hist.shift();
  };

  return {
    ingest: (list, now) => {
      for (const f of list) onFix(f, now);
      for (const [id, v] of V) if (now - v.recvTs > FORGET_MS) V.delete(id);
    },
    get: (id) => V.get(String(id)) || null,
    all: () => [...V.values()],
    isFresh: (v, now) => !!v && now - v.recvTs <= FRESH_MS,
    /** m/s nos últimos ~40 s. */
    speed: (v) => {
      if (!v || v.hist.length < 2) return 0;
      const a = v.hist[0];
      const b = v.hist[v.hist.length - 1];
      return b.ts > a.ts ? (Math.abs(b.m - a.m) * 1000) / (b.ts - a.ts) : 0;
    },
    /** ms parado, segundo os pontos recebidos. */
    stoppedFor: (v) => (v ? v.ts - v.anchorSince : 0),
    reset: () => V.clear(),
  };
};

module.exports = { createObserver, FRESH_MS };
