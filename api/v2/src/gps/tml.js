"use strict";
// Posições da TML. Só busca e filtra: a identificação é do matcher.
const JumpGuard = require("./jump-guard.js");
const { createRepeats } = require("./repetidos.js");
const { createFresh } = require("../core/fresh.js");

const TIMEOUT_MS = 5000;

const AGENCY_ID = "7NTB1"; // Fertagus
const clean = (raw) => String(raw || "").replace(/^(?:\[[^\]]+\])+/, "");

/**
 * Payload cru → [{ id, lat, lng, ts, kind, rlat, rlng }] só da Fertagus.
 * rlat/rlng = como veio, antes do filtro de saltos. firstSeen: repetidos.js.
 */
const parsePayload = (json, now, guard = JumpGuard, firstSeen = (id, lat, lng, ts) => ts) => {
  if (!json || !Array.isArray(json.data)) return null;
  const out = [];
  for (const v of json.data) {
    if (!v || v.agency_id !== AGENCY_ID) continue;
    if (typeof v.latitude !== "number" || typeof v.longitude !== "number")
      continue;
    const id = clean(v.vehicle_id);
    if (!id) continue;
    const raw =
      typeof v.timestamp === "number" && v.timestamp > 0
        ? v.timestamp * 1000
        : now;
    const ts = firstSeen(id, v.latitude, v.longitude, raw);
    if (ts == null) continue; // ponto antigo que voltou
    const g = guard.check(id, v.latitude, v.longitude, ts);
    out.push({ id, lat: g.lat, lng: g.lng, ts, kind: g.kind, rlat: v.latitude, rlng: v.longitude });
  }
  return out;
};

const createTmlPoller = ({ url, userAgent, everyMs, idle, onVehicles, onError = null, fetchImpl = fetch, log = console }) => {
  const s = { up: false, lastOk: 0, fails: 0 };
  const fresh = createFresh({ name: "TML", log });
  const firstSeen = createRepeats();
  // Quantas leituras trouxeram pontos novos, e a idade do ponto mais recente.
  const q = { n: 0, novas: 0, ts: 0, age: null };
  let busy = false;
  let timer = null;
  let lastRun = 0;

  const poll = async () => {
    if (busy) return;
    const now = Date.now();
    if (idle && idle() && now - lastRun < 60000) return; // noite: 1×/min
    lastRun = now;
    busy = true;
    try {
      const u = fresh.prep(url);
      const r = await fetchImpl(u.url, {
        cache: "no-store",
        headers: { "User-Agent": userAgent, Accept: "application/json", ...fresh.HEADERS },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      fresh.check(r, u.forced);
      if (!r.ok) {
        if (r.body) r.body.cancel().catch(() => {});
        throw new Error(`HTTP ${r.status}`);
      }
      const t = Date.now();
      const list = parsePayload(await r.json(), t, JumpGuard, firstSeen);
      if (!list) throw new Error("resposta sem data[]");
      if (!s.up && s.fails) log.log("[TML] Voltou a responder.");
      s.up = true;
      s.fails = 0;
      s.lastOk = t;
      if (list.length) {
        const ts = Math.max(...list.map((v) => v.ts));
        if (q.ts) {
          q.n++;
          if (ts > q.ts) q.novas++;
        }
        q.ts = Math.max(q.ts, ts);
        q.age = Math.round((t - ts) / 1000);
      }
      onVehicles(list, t);
    } catch (e) {
      s.fails++;
      if (onError) onError(`${e.name}: ${e.message}`, Date.now());
      if (s.fails === 3) {
        s.up = false;
        log.error(`[TML] Em baixo (${e.name}: ${e.message}).`);
      }
    } finally {
      busy = false;
    }
  };

  return {
    start: () => {
      poll();
      timer = setInterval(poll, everyMs);
    },
    stop: () => clearInterval(timer),
    isUp: () => s.up,
    stats: () => ({
      cadaS: everyMs / 1000,
      deCache: fresh.cached(),
      idadeS: q.age, // idade do ponto mais recente, segundo a TML
      comNovidades: q.n ? Math.round((q.novas / q.n) * 100) : null, // % das leituras
      ultimoOk: s.lastOk || null,
    }),
  };
};

module.exports = { createTmlPoller, parsePayload, AGENCY_ID };
