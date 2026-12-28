"use strict";
/**
 * gps.js — O que cada veículo do GPS FEZ, sem acreditar no número dele:
 * posição na linha, sentido, se está parado, e quando entrou e saiu das
 * estações (hora do GPS, ainda com o atraso dele).
 *
 * Um ponto impossível (a mais de 210 km/h do anterior) não conta até o ponto
 * seguinte o confirmar.
 */
const L = require("./limites.js");

const createGps = (line) => {
  const V = new Map();

  const pushEvent = (v, type, key, dir, ts, recv, late = false) => {
    if (v.events.some((e) => e.type === type && e.key === key && e.dir === dir && ts - e.ts < L.REPETIDO)) return;
    // ts = hora do GPS · recv = quando o soubemos · late = sem hora certa
    v.events.push({ type, key, dir, ts, recv, late, seen: false });
    if (v.events.length > 60) v.events.shift();
  };

  const onFix = (f, now) => {
    const v = V.get(f.id);
    if (v && f.ts <= v.ts) return; // o mesmo ponto outra vez
    const p = line.project(f.rlng ?? f.lng, f.rlat ?? f.lat);
    if (!p || p.dist > L.FORA_DA_LINHA_M) return;

    if (!v) {
      if (now - f.ts > L.PONTO_ESQUECE) return; // o último ponto de quem já se foi
      V.set(f.id, {
        id: f.id,
        firstTs: f.ts,
        ts: f.ts,
        recvTs: now,
        m: p.m,
        anchorM: p.m, // último sítio em que se mexeu a sério
        anchorSince: f.ts,
        dir: null,
        hist: [{ ts: f.ts, m: p.m }],
        events: [],
        moveTs: now, // última vez (nossa hora) que o vimos mexer-se
        regainTs: 0, // 1.º ponto depois de um buraco no sinal
        gapMs: 0, // entre os dois últimos pontos
        odd: 0, // ponto impossível à espera de confirmação
        tripId: null,
        confirms: 0,
        contra: 0,
      });
      return;
    }

    const dt = f.ts - v.ts;
    const far = Math.abs(p.m - v.m);
    const jump = far > L.SALTO_M && far / (dt / 1000) > L.SALTO_MPS;
    if (jump && !v.odd) {
      v.odd = f.ts;
      return;
    }
    if (v.odd && f.ts <= v.odd) return;
    v.odd = 0;

    const delta = p.m - v.anchorM;
    if (jump || (dt > L.PONTO_BURACO && Math.abs(delta) >= L.MEXEU_M)) {
      // O sinal voltou noutro sítio: as passagens pelo meio não têm hora.
      const dir = line.dirOf(Math.sign(delta));
      const key = line.stationAt(p.m);
      if (key && dir) pushEvent(v, "arr", key, dir, f.ts, now, true);
      if (dir) v.dir = dir;
      v.anchorM = p.m;
      v.anchorSince = f.ts;
      v.moveTs = now;
      v.regainTs = f.ts;
      v.hist = [];
    } else if (Math.abs(delta) >= L.MEXEU_M) {
      const sign = delta > 0 ? 1 : -1;
      const from = v.anchorM;
      const timeAt = (m) => v.ts + ((m - from) / delta) * dt;
      const dir = line.dirOf(sign);
      const hits = [];
      for (const s of Object.values(line.stations)) {
        const entry = sign > 0 ? s.lo : s.hi;
        const exit = sign > 0 ? s.hi : s.lo;
        if ((entry - from) * sign > 0 && (p.m - entry) * sign >= 0) hits.push(["arr", s.key, entry]);
        if ((exit - from) * sign > 0 && (p.m - exit) * sign >= 0) hits.push(["dep", s.key, exit]);
      }
      hits.sort((a, b) => (a[2] - b[2]) * sign);
      for (const [type, key, m] of hits) pushEvent(v, type, key, dir, timeAt(m), now);
      v.dir = dir;
      v.anchorM = p.m;
      v.anchorSince = f.ts;
      v.moveTs = now;
    }
    v.gapMs = dt;
    v.ts = f.ts;
    v.recvTs = now;
    v.m = p.m;
    v.hist.push({ ts: f.ts, m: p.m });
    while (v.hist.length > 2 && f.ts - v.hist[0].ts > 40000) v.hist.shift();
  };

  return {
    ingest: (list, now) => {
      for (const f of list) onFix(f, now);
      for (const [id, v] of V) if (now - v.recvTs > L.PONTO_ESQUECE) V.delete(id);
    },
    get: (id) => V.get(String(id)) || null,
    all: () => [...V.values()],
    isFresh: (v, now) => !!v && now - v.recvTs <= L.PONTO_FRESCO,
    /** m/s nos últimos ~40 s. */
    speed: (v) => {
      if (!v || v.hist.length < 2) return 0;
      const a = v.hist[0];
      const b = v.hist[v.hist.length - 1];
      return b.ts > a.ts ? (Math.abs(b.m - a.m) * 1000) / (b.ts - a.ts) : 0;
    },
    stationOf: (v) => line.stationAt(v.m),
    /** Metros andados no sentido dado, crescentes com a marcha. */
    along: (v, dir) => v.m * line.signOf(dir),
    /** "Continua no mesmo sítio" depois de um buraco pode ser um ponto antigo. */
    sure: (v) => !!v && v.gapMs <= L.PONTO_DUVIDA,
    /** ms parado, segundo os pontos recebidos. */
    stoppedFor: (v) => (v ? v.ts - v.anchorSince : 0),
    reset: () => V.clear(),
  };
};

module.exports = { createGps };
