"use strict";
// Respostas do TrainCall e do StopCall → formato interno. É o ÚNICO sítio que conhece os
// nomes dos campos da IP.
const { parseIp, opDate } = require("../core/dates.js");
const { BY_ID } = require("../core/stations.js");

const SUPR = /suprimid/i;

/**
 * @returns {object|null} {
 *   id, dir, runDate, situation, suppressed,
 *   nodes: [{ key, arrS, depS, arrR, depR, line }],  // só as que servem
 *   suppressedKeys: [key]                            // suprimidas só em parte
 * } — null se a resposta não tiver a forma esperada.
 */
const normalizeTrain = (raw) => {
  if (!raw || typeof raw !== "object" || raw.trainNumber == null) return null;
  const table = raw.trainTimeTable || raw.TrainTimeTable;
  if (!Array.isArray(table) || table.length === 0) return null;

  const all = [];
  const texts = new Set([raw.trainSituation]);
  for (const n of table) {
    const st = n && BY_ID[String(n.node)];
    if (!st) continue; // estação fora da linha da Fertagus
    texts.add(n.obs);
    const arrS = parseIp(n.arrivalScheduledDateTime);
    const depS = parseIp(n.departureScheduledDateTime);
    if (arrS == null && depS == null) continue;
    all.push({
      key: st.key,
      arrS: arrS ?? depS,
      depS: depS ?? arrS,
      arrR: parseIp(n.arrivalRealDateTime),
      depR: parseIp(n.departureRealDateTime),
      line: n.lineNumber != null ? String(n.lineNumber) : null,
      supr: SUPR.test(n.obs || ""),
      idx: st.idx,
    });
  }
  if (all.length < 2) return null;
  all.sort((a, b) => a.depS - b.depS);

  const everySupr = all.every((n) => n.supr);
  const suppressed = everySupr || SUPR.test(raw.trainSituation || "");
  const nodes = suppressed ? all : all.filter((n) => !n.supr);
  if (nodes.length < 2 && !suppressed) return null;
  const dir =
    all[all.length - 1].idx > all[0].idx ? "lisboa" : "margem";

  return {
    id: String(raw.trainNumber),
    dir,
    runDate: String(raw.runDate || "").slice(0, 10),
    situation: raw.trainSituation || "",
    operator: raw.operator || "",
    suppressed,
    nodes: nodes.map(({ supr, idx, ...n }) => n),
    // Textos da IP sem os números: para saber como escreve cada situação.
    texts: [...texts].filter(Boolean).map((x) => String(x).replace(/\d+/g, "#")),
    suppressedKeys: suppressed ? [] : all.filter((n) => n.supr).map((n) => n.key),
  };
};

/**
 * StopCall: tudo o que passa numa estação nas próximas 24 h.
 *
 * `runDate` é o dia civil da partida na origem, e o mesmo número aparece duas
 * vezes (hoje e amanhã): a chave é sempre número + runDate. `sd` é o dia de
 * serviço (05:00 → 04:59) a que a passagem pertence.
 *
 * @returns {object|null} { key, rows: Map("número|runDate" → linha), texts }
 */
const normalizeBoard = (raw, node) => {
  const st = BY_ID[String(node)];
  if (!st || !Array.isArray(raw)) return null;
  const rows = new Map();
  const texts = new Set();
  for (const x of raw) {
    if (!x || x.trainNumber == null || String(x.node) !== String(node)) continue;
    const arrS = parseIp(x.arrivalScheduledDateTime);
    const depS = parseIp(x.departureScheduledDateTime);
    const runDate = String(x.runDate || "").slice(0, 10);
    if ((arrS == null && depS == null) || !/^\d{4}-\d\d-\d\d$/.test(runDate)) continue;
    const from = BY_ID[String(x.fromNode)];
    const to = BY_ID[String(x.toNode)];
    if (x.obs) texts.add(String(x.obs).replace(/\d+/g, "#"));
    const id = String(x.trainNumber);
    rows.set(`${id}|${runDate}`, {
      id,
      runDate,
      sd: opDate(depS ?? arrS),
      from: from ? from.key : null,
      to: to ? to.key : null,
      dir: from && to ? (to.idx > from.idx ? "lisboa" : "margem") : null,
      arrS: arrS ?? depS,
      depS: depS ?? arrS,
      arrR: parseIp(x.arrivalRealDateTime),
      depR: parseIp(x.departureRealDateTime),
      line: x.lineNumber != null && x.lineNumber !== "" ? String(x.lineNumber) : null,
      supr: SUPR.test(x.obs || ""),
      operator: x.operator || "",
    });
  }
  // Uma estação sem um único comboio em 24 h não é resposta, é avaria.
  return rows.size ? { key: st.key, rows, texts: [...texts] } : null;
};

module.exports = { normalizeTrain, normalizeBoard };
