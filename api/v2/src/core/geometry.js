"use strict";
// Geometria da linha, em METROS desde o início do traçado. Substitui o turf:
// só precisamos de projetar, andar ao longo da linha e tirar a tangente.
const { keysFor } = require("./stations.js");

const R = 6371008.8;
const RAD = Math.PI / 180;
const HALF_PLATFORM_M = 150;

const nameToKey = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const createLine = (lineJson, stationsJson) => {
  const lines = [];
  for (const f of lineJson.features || [lineJson]) {
    const g = f.geometry || f;
    if (g.type === "LineString") lines.push(g.coordinates);
    else if (g.type === "MultiLineString") lines.push(...g.coordinates);
  }
  if (lines.length !== 1) {
    throw new Error(`[GEO] Esperava 1 traçado contínuo, vieram ${lines.length}.`);
  }
  const coords = lines[0];
  const k = Math.cos((coords[0][1] || 38.6) * RAD);
  const X = coords.map((c) => c[0] * RAD * R * k);
  const Y = coords.map((c) => c[1] * RAD * R);
  const cum = [0];
  for (let i = 1; i < X.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]));
  }
  const total = cum[cum.length - 1];

  /** Ponto da linha mais próximo → { m, dist } (metros). */
  const project = (lng, lat) => {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    const px = lng * RAD * R * k;
    const py = lat * RAD * R;
    let best = Infinity;
    let m = 0;
    for (let i = 0; i < X.length - 1; i++) {
      const vx = X[i + 1] - X[i];
      const vy = Y[i + 1] - Y[i];
      const l2 = vx * vx + vy * vy;
      if (l2 === 0) continue;
      let t = ((px - X[i]) * vx + (py - Y[i]) * vy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = X[i] + t * vx - px;
      const dy = Y[i] + t * vy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        m = cum[i] + t * Math.sqrt(l2);
      }
    }
    return { m, dist: Math.sqrt(best) };
  };

  const segOf = (m) => {
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= m) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const at = (mRaw) => {
    const m = Math.max(0, Math.min(total, mRaw));
    const i = segOf(m);
    const len = cum[i + 1] - cum[i] || 1;
    const t = (m - cum[i]) / len;
    return {
      lng: coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
      lat: coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
    };
  };

  // ── Estações ──
  const stations = {};
  for (const s of stationsJson) {
    const key = nameToKey(s.n);
    const c = project(s.c[1], s.c[0]).m;
    const ent = ["north", "south"]
      .map((n) => s.entrances && s.entrances[n])
      .filter((e) => Array.isArray(e) && e.length >= 2)
      .map((e) => project(e[1], e[0]).m)
      // entrada a mais de 1,5 km do centro = dado errado → ±150 m
      .map((m) =>
        Math.abs(m - c) > 1500 ? c + Math.sign(m - c) * HALF_PLATFORM_M : m,
      );
    let lo = Math.min(...ent, c);
    let hi = Math.max(...ent, c);
    // Perímetro degenerado (terminais) ou centro fora: alarga à plataforma.
    const eLo = ent.length ? Math.min(...ent) : c;
    const eHi = ent.length ? Math.max(...ent) : c;
    if (ent.length < 2 || c < eLo || c > eHi || eHi - eLo < 50) {
      lo = Math.min(lo, c - HALF_PLATFORM_M);
      hi = Math.max(hi, c + HALF_PLATFORM_M);
    }
    stations[key] = { key, m: c, lo, hi };
  }

  // +1 se os metros crescem no sentido Lisboa (sul → norte).
  const norte = keysFor("lisboa").filter((x) => stations[x]);
  const signLisboa =
    stations[norte[norte.length - 1]].m > stations[norte[0]].m ? 1 : -1;
  const signOf = (dir) => (dir === "margem" ? -signLisboa : signLisboa);
  const dirOf = (sign) =>
    sign === 0 ? null : sign === signLisboa ? "lisboa" : "margem";

  /** Rumo da via em m, no sentido de marcha (tangente de ±20 m). */
  const bearing = (m, dir) => {
    const a = at(Math.max(0, m - 20));
    const b = at(Math.min(total, m + 20));
    const y = Math.sin((b.lng - a.lng) * RAD) * Math.cos(b.lat * RAD);
    const x =
      Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
      Math.sin(a.lat * RAD) *
        Math.cos(b.lat * RAD) *
        Math.cos((b.lng - a.lng) * RAD);
    const inc = Math.atan2(y, x) / RAD;
    return (inc + (signOf(dir) > 0 ? 0 : 180) + 360) % 360;
  };

  /** Estação cujo perímetro contém m, ou null. */
  const stationAt = (m) => {
    for (const s of Object.values(stations))
      if (m >= s.lo && m <= s.hi) return s.key;
    return null;
  };

  return { total, project, at, bearing, stations, signOf, dirOf, stationAt };
};

module.exports = { createLine };
