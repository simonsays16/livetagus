"use strict";
/**
 * delay-rule.js — A regra do atraso. Funções puras, sem estado.
 *
 *   • PARTIDA real: manda sempre (atraso = real − programada, nunca < 0).
 *   • CHEGADA real: só conta se BAIXAR o atraso. Se o aumentar, ignora-se e
 *     espera-se pela partida (pode recuperar na estação).
 *   • TERMINAL: a chegada conta sempre (não há partida).
 *   • Chegada sem partida = em boarding (a estação ainda não passou).
 *   • Uma estação sem hora real mas com horas reais depois dela já passou.
 *
 * Nó: { key, arrS, depS, arrR, depR, arrG, depG }  (ms)
 *   *S programada · *R real da IP · *G provisória do GPS (só vale sem a da IP)
 */

const MIN_DWELL_MS = 60 * 1000; // paragem normal no horário

const arrOf = (n) => n.arrR ?? n.arrG ?? null;
const depOf = (n) => n.depR ?? n.depG ?? null;

/**
 * @param {number} inferred  índice da última estação que o GPS mostra para
 *   trás, sem hora conhecida (só no modo GPS). -1 = nenhuma.
 */
const evaluate = (nodes, inferred = -1) => {
  const end = nodes.length - 1;
  let last = -1;
  nodes.forEach((n, i) => {
    if (arrOf(n) != null || depOf(n) != null) last = i;
  });

  let delay = 0; // s
  const at = []; // atraso (s) com que ficou cada estação já passada
  for (let i = 0; i <= last; i++) {
    const n = nodes[i];
    const arr = arrOf(n);
    const dep = depOf(n);
    if (arr != null && n.arrS != null) {
      const a = Math.round((arr - n.arrS) / 1000);
      if (i === end || a < delay) delay = Math.max(0, a);
    }
    if (dep != null && n.depS != null && i !== end)
      delay = Math.max(0, Math.round((dep - n.depS) / 1000));
    at[i] = delay;
  }

  const finished = last === end;
  let boarding = -1;
  let passed = 0;
  if (finished) passed = nodes.length;
  else if (last >= 0) {
    if (depOf(nodes[last]) != null) passed = last + 1;
    else {
      passed = last;
      boarding = last;
    }
  }
  if (inferred + 1 > passed) {
    passed = Math.min(inferred + 1, end);
    boarding = -1;
  }
  return {
    delay,
    at,
    passed, // quantas já passaram; a próxima é nodes[passed]
    boarding, // índice da estação em boarding, ou -1
    finished,
    departed: finished || passed > 0,
    last,
  };
};

/**
 * Previsões das estações por passar.
 * @param {object} o {
 *   delay:    atraso à partida da previsão (s),
 *   shiftS:   atraso extra conhecido no troço atual (parado na linha), s,
 *   floorAt:  instante (ms) antes do qual a próxima partida é impossível
 * }
 * @returns {Array} por índice: { arr, dep, d } — d = atraso à partida (s)
 */
const predict = (nodes, from, o) => {
  const out = [];
  const end = nodes.length - 1;
  let cur = Math.max(0, o.delay || 0);
  for (let i = from; i <= end; i++) {
    const n = nodes[i];
    if (n.arrS == null) {
      out[i] = null; // comboio sem horário
      continue;
    }
    if (i === from && o.shiftS > 0) cur += o.shiftS;
    const arrD = cur;
    // Folga da paragem: só o que passa de 1 min se pode recuperar. Nas
    // estações normais é 0; em Coina (Setúbal → Lisboa) são 3 min.
    const slackS = Math.max(0, (n.depS - n.arrS - MIN_DWELL_MS) / 1000);
    let d = i === end ? arrD : Math.max(0, arrD - slackS);
    if (i === from && o.floorAt != null)
      d = Math.max(d, Math.round((o.floorAt - n.depS) / 1000));
    out[i] = { arr: n.arrS + arrD * 1000, dep: n.depS + d * 1000, d };
    cur = d;
  }
  return out;
};

module.exports = { evaluate, predict, arrOf, depOf, MIN_DWELL_MS };
