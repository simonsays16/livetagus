"use strict";
/**
 * logs.js — Põe dia e hora (de Lisboa) à frente de tudo o que a API escreve:
 *   [24/12 01:25:03] [IP] Voltou a dar dados, 312 s depois.
 * Liga-se uma vez, no index.js. Os módulos escrevem como sempre.
 */
const { fmtDate, hms } = require("./dates.js");

const stamp = (ms) => {
  const [, m, d] = fmtDate(ms).split("-");
  return `[${d}/${m} ${hms(ms)}]`;
};

const stampLogs = (target = console, clock = Date.now) => {
  for (const k of ["log", "info", "warn", "error"]) {
    const write = target[k].bind(target);
    // Junto ao texto e não à parte: senão perdem-se os %s e %d.
    target[k] = (a, ...rest) => (typeof a === "string" ? write(`${stamp(clock())} ${a}`, ...rest) : write(stamp(clock()), a, ...rest));
  }
};

module.exports = { stampLogs };
