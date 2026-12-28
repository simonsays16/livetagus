"use strict";
require("./tz.js");
// Datas da v2. Internamente tudo é timestamp (ms); "HH:MM" só entra (horário
// JSON) e só sai (resposta). Dia operacional: 05:00 → 04:59.

const pad = (n) => String(n).padStart(2, "0");

const fmtDate = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const hms = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** Dia operacional ("YYYY-MM-DD") de um instante. */
const opDate = (ms) => {
  const d = new Date(ms);
  if (d.getHours() < 5) d.setDate(d.getDate() - 1);
  return fmtDate(d.getTime());
};

/** "HH:MM[:SS]" num dia operacional → ms. 00:00–04:59 é o dia civil seguinte. */
const atOpDate = (opDateStr, timeStr) => {
  if (timeStr == null) return null;
  const m = String(timeStr).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [y, mo, da] = opDateStr.split("-").map(Number);
  const h = +m[1];
  return new Date(
    y,
    mo - 1,
    da + (h < 5 ? 1 : 0),
    h,
    +m[2],
    m[3] ? +m[3] : 0,
  ).getTime();
};

/** Data/hora da IP ("2026-12-21T19:15:18", hora de Lisboa) → ms ou null. */
const parseIp = (s) => {
  if (typeof s !== "string") return null;
  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
  );
  if (!m || +m[1] < 2000) return null; // 1900-01-01 = "sem data"
  if (m[7]) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
};

module.exports = { fmtDate, hms, opDate, atOpDate, parseIp };
