"use strict";
/**
 * comboio.js — O que se sabe de um comboio: as horas de cada estação, com a
 * origem de cada uma, e o que se deduz delas (atraso, boarding, previsões).
 * A regra do atraso é a de engine/delay-rule.js, sem alterações.
 *
 * Nó: *S programada · *R real da IP · *G vista pelo GPS (provisória: vale até
 * a da IP chegar).
 */
const L = require("./limites.js");
const { evaluate, predict, arrOf, depOf } = require("../engine/delay-rule.js");

const first = (t) => t.nodes[0];
const last = (t) => t.nodes[t.nodes.length - 1];

const create = (p) => ({
  ...p,
  // Percurso normal. Um extra do changes.json só traz a origem: vale o expectedRoute.
  base: p.expectedRoute && p.expectedRoute.length ? [...p.expectedRoute] : p.nodes.map((n) => n.key),
  nodes: p.nodes.map((n) => ({ ...n, arrR: null, depR: null, arrG: null, depG: null, line: null })),
  skipped: [...(p.declaredSkipped || [])],
  suppressed: !!p.declaredSuppressed,
  locked: !!p.declaredSuppressed, // suprimido por nós (overrides): não se pergunta
  fromIp: false,
  done: false,
  noInfo: false,
  verify: false, // acabou antes de arrancarmos: confirma-se uma vez na IP
  quadro: null, // o que diz o quadro da estação onde termina (estacoes/ligar.js)
  pseudo: false, // 99xxx: sem horário
  perturb: false,
  ghost: null,
  semDados: false, // suprimido por 404 ou vazios, e não pela IP
  voltou: false, // esteve suprimido e voltou a circular
  protectedAt: 0,
  vehicleId: null,
  inferred: -1, // última estação que o GPS mostra para trás, mesmo sem hora
  // pedidos à IP
  nextPoll: 0,
  inflight: false,
  snapTry: 0,
  snapAt: 0, // última resposta boa
  notFound: 0, // respostas sem dados seguidas (404 ou vazias)
  notFoundAt: 0, // a primeira delas
  triedOther: false,
  // relógio e marcador
  rel: null,
  mark: null,
  view: null,
});

/** Junta uma resposta da IP. Devolve as horas reais novas. */
const applyIp = (t, d, now) => {
  const old = new Map(t.nodes.map((n) => [n.key, n]));
  const news = [];
  const nodes = d.nodes.map((n) => {
    const o = old.get(n.key) || {};
    // Uma hora real já conhecida não desaparece por uma resposta incompleta.
    const arrR = n.arrR ?? o.arrR ?? null;
    const depR = n.depR ?? o.depR ?? null;
    if (arrR != null && o.arrR == null) news.push({ key: n.key, type: "arr", x: arrR });
    if (depR != null && o.depR == null) news.push({ key: n.key, type: "dep", x: depR });
    return { key: n.key, arrS: n.arrS, depS: n.depS, arrR, depR, arrG: o.arrG ?? null, depG: o.depG ?? null, line: n.line ?? o.line ?? null };
  });
  // Um extra pode ser descoberto com o percurso ainda incompleto.
  if (!t.fromIp && t.isExtra && !t.base.includes(nodes[nodes.length - 1].key)) t.base = nodes.map((n) => n.key);
  t.nodes = nodes;
  t.dir = d.dir;
  t.fromIp = true;
  t.snapAt = now;
  t.notFound = 0;
  const served = new Set(nodes.map((n) => n.key));
  t.skipped = [...new Set([...t.base.filter((k) => !served.has(k)), ...(t.declaredSkipped || [])])];
  return news;
};

/** A resposta é mesmo do dia que queremos? */
const sameDay = (t, d) => {
  for (const n of d.nodes) {
    const mine = t.nodes.find((x) => x.key === n.key);
    if (mine && mine.depS != null) return Math.abs(mine.depS - n.depS) <= 3 * L.H;
  }
  return false;
};

/**
 * Junta uma passagem vista pelo GPS (ts já sem o atraso dele).
 * Uma partida nunca se perde por a hora estimada cair antes da chegada da IP:
 * o comboio já lá não está, e é isso que conta.
 * @returns {boolean} mudou alguma coisa?
 */
const applyGps = (t, e, est) => {
  let ts = est;
  const i = t.nodes.findIndex((n) => n.key === e.key);
  if (i < 0 || e.dir !== t.dir) return false;
  const n = t.nodes[i];
  const arr = e.type === "arr";
  if (e.late && t.view && t.view.ev.boarding === i) return false;
  if (arr ? i === 0 || arrOf(n) != null : i === t.nodes.length - 1 || depOf(n) != null) return false;
  if (t.view && i < t.view.ev.last) return false; // já há horas depois desta
  if (first(t).depS != null && ts < first(t).depS - 2 * L.MIN) return false; // antes do serviço
  if (!arr && arrOf(n) != null && ts < arrOf(n) + L.PARAGEM_MIN) {
    if (e.recv < arrOf(n)) return false; // visto a sair antes de chegar: não é este
    ts = Math.max(ts, Math.min(arrOf(n) + L.PARAGEM_MIN, e.recv));
  }
  if (arr) n.arrG = ts;
  else n.depG = ts;
  return true;
};

/**
 * Passagem mais antiga que o GPS deu e a IP ainda não (0 = nenhuma).
 */
const pending = (t) => {
  let old = 0;
  for (let i = t.nodes.length - 1; i >= 0; i--) {
    const n = t.nodes[i];
    if (n.depR) break;
    if (n.depG) old = n.depG;
    if (n.arrR) break;
    if (n.arrG) old = n.arrG;
  }
  return old;
};

/**
 * Tudo o que se deduz das horas.
 * @param {object} o {
 *   turn:   atraso previsto à partida da origem (turnaround), s
 *   proof:  último instante em que há PROVA de que não passou nada de novo
 *   drift:  desvio medido na linha, já confirmado, s
 * }
 */
const view = (t, now, { turn = 0, proof = null, drift = 0 } = {}) => {
  const ev = evaluate(t.nodes, t.inferred);
  const started = ev.departed || ev.boarding >= 0;
  const delay = started ? ev.delay : turn;
  const pred0 = predict(t.nodes, ev.passed, { delay });
  const p = pred0[ev.passed];
  // Já devia ter partido e não partiu: o atraso sobe até à última prova.
  const floorAt = p && !ev.finished && !t.suppressed && proof && proof > p.dep ? proof : null;
  const shiftS = ev.departed && ev.boarding < 0 && drift > 0 ? Math.round(drift) : 0;
  t.view = { ev, turn: started ? 0 : turn, pred0, pred: predict(t.nodes, ev.passed, { delay, shiftS, floorAt }), at: now };
  return t.view;
};

const countEvents = (t) => t.nodes.reduce((a, n) => a + (arrOf(n) != null) + (depOf(n) != null), 0);

module.exports = { create, applyIp, applyGps, sameDay, pending, view, countEvents, first, last, arrOf, depOf };
