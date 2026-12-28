"use strict";
// Horário base (JSON) → viagens de um dia. Com a IP a funcionar as horas são as
// da IP; isto serve para saber QUE comboios existem e como reserva sem IP.
const fs = require("fs");
const path = require("path");
const { atOpDate, fmtDate } = require("../core/dates.js");
const { keysFor } = require("../core/stations.js");

// A IP dá 4 min de paragem em Coina aos comboios Setúbal → Lisboa (chegada
// 13:09, partida 13:13). O JSON tem a mesma hora nas duas.
const COINA_STOP_MS = 4 * 60 * 1000;

const createSchedule = (dataDir, verify) => {
  const read = (f) =>
    JSON.parse(fs.readFileSync(path.join(dataDir, "schedules", f), "utf8"));
  const trips = (f, direction) => {
    const raw = read(f);
    return (raw.trips || raw).map((t) => ({
      ...t,
      id: String(t.id),
      direction,
    }));
  };
  const rich = [
    ...trips("fertagus_sentido_lisboa_chegada.json", "lisboa"),
    ...trips("fertagus_sentido_margem_chegadas.json", "margem"),
  ];
  const partidas = [
    ...trips("fertagus_sentido_lisboa_partida.json", "lisboa"),
    ...trips("fertagus_sentido_margem_partida.json", "margem"),
  ];
  const holidays = read("feriados.json");
  const richById = new Map(rich.map((t) => [t.id, t]));
  const depById = new Map(partidas.map((t) => [t.id, t]));

  const isWeekendOrHoliday = (opDateStr) => {
    const [y, m, d] = opDateStr.split("-").map(Number);
    const wd = new Date(y, m - 1, d, 12).getDay();
    return wd === 0 || wd === 6 || !!holidays[opDateStr];
  };

  const runsOn = (t, opDateStr) => {
    const h = parseInt(t.horario, 10);
    return h === 1 || h === (isWeekendOrHoliday(opDateStr) ? 2 : 0);
  };

  /** Nós { key, arrS, depS } (ms) de uma viagem do horário. */
  const nodesOf = (t, opDateStr, depId = t.id) => {
    const dep = depById.get(String(depId));
    const nodes = [];
    for (const key of keysFor(t.direction)) {
      const arrS = atOpDate(opDateStr, t[key]);
      if (arrS == null) continue;
      let depS = dep ? atOpDate(opDateStr, dep[key]) : null;
      // Partidas vêm truncadas ao minuto (19:15 em vez de 19:15:30).
      if (depS == null) depS = arrS;
      else if (arrS + 60000 >= depS && arrS + 60000 < depS + 60000)
        depS = arrS + 60000;
      nodes.push({ key, arrS, depS });
    }
    if (nodes.length) {
      nodes[0].arrS = nodes[0].depS;
      nodes[nodes.length - 1].depS = nodes[nodes.length - 1].arrS;
      const c = nodes.find((n) => n.key === "coina");
      if (nodes[0].key === "setubal" && c && c.depS - c.arrS < COINA_STOP_MS)
        c.arrS = c.depS - COINA_STOP_MS;
    }
    return nodes;
  };

  /** Viagens previstas para um dia operacional. */
  const buildDay = (opDateStr) => {
    const out = [];
    const push = (t, extra = {}) => {
      const nodes = nodesOf(t, opDateStr, extra.depId);
      if (!nodes.length) return;
      out.push({
        id: String(extra.id || t.id),
        dir: t.direction,
        nodes,
        runDate: fmtDate(nodes[0].depS),
        opDate: opDateStr,
        isExtra: !!extra.isExtra,
        isReplacement: !!extra.isReplacement,
        declaredSuppressed: !!extra.declaredSuppressed,
        declaredSkipped: extra.declaredSkipped || [],
        expectedRoute: extra.expectedRoute || null,
      });
    };
    for (const t of rich) {
      if (!runsOn(t, opDateStr)) continue;
      const nodes = nodesOf(t, opDateStr);
      if (nodes.length < 2) continue;
      const date = fmtDate(nodes[0].depS);
      push(t, {
        declaredSuppressed:
          verify.isSuppressed(t.id, date) ||
          !!verify.getReplacementId(t.id, date),
        declaredSkipped: verify.getAbnormalStations(t.id, date) || [],
      });
    }
    for (const r of verify.buildReplacementRichInfoList(opDateStr, rich))
      push(r, { id: r.id, depId: r._replacesId, isReplacement: true });
    for (const e of verify.buildExtraRichInfoList(opDateStr))
      push(e, { isExtra: true, expectedRoute: e._expectedRoute ? keysFor(e.direction).filter((k) => e._expectedRoute.includes(k)) : null });
    return out;
  };

  return {
    rich,
    partidas,
    holidays,
    richById,
    isWeekendOrHoliday,
    runsOn,
    nodesOf,
    buildDay,
    isBase: (id) => richById.has(String(id)),
    dirOf: (id) => {
      const t = richById.get(String(id));
      return t ? t.direction : null;
    },
  };
};

module.exports = { createSchedule };
