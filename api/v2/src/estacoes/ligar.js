"use strict";
/**
 * ligar.js — O que os quadros das estações terminais dizem dos comboios de
 * HOJE. Serve os dois motores: aqui só se conclui, quem age é o motor.
 *
 *   Hora de partida passada e ainda no quadro da estação onde termina
 *     → anda na linha: verifica-se um a um e não sai da lista.
 *   Saiu do quadro depois da hora de chegar
 *     → Realizado (o StopCall não tem este estado; somos nós que o damos).
 *   Devia lá estar e não está, ou vem suprimido
 *     → pergunta-se por ele ao TrainCall, que é quem decide.
 *   Está lá e não está no nosso horário → extra.
 *
 * Um comboio só é o mesmo se baterem o número E o runDate: o de amanhã tem o
 * mesmo número e não pode mexer no de hoje.
 */
const { TERMINAIS } = require("./quadros.js");

const MIN = 60 * 1000;
const H = 60 * MIN;
const AUSENTE = 2; // quadros seguidos sem ele
const FOLGA = 3 * MIN;
const JANELA = 23 * H; // o quadro dá 24 h; a última não conta
const TRAINCALL_CALADO = 2 * MIN; // só aí valem as horas do quadro
const TRAINCALL_RECENTE = 5 * MIN;
const REABRE = 120 * MIN;

const key = (t) => `${t.id}|${t.runDate}`;
const end = (t) => t.nodes[t.nodes.length - 1];

const createLink = (boards) => {
  let seen = 0;

  /** Linha de cada estação e, se o TrainCall estiver calado, horas reais. */
  const fill = (t, now) => {
    for (const k of TERMINAIS) {
      const b = boards.get(k, now);
      const r = b && b.rows.get(key(t));
      const n = r && t.nodes.find((x) => x.key === k);
      if (!n) continue;
      if (r.line && b.at > (t.snapAt || 0)) n.line = r.line; // vale a mais recente
      if (r.supr || now - (t.snapAt || 0) <= TRAINCALL_CALADO) continue;
      if (n !== t.nodes[0]) n.arrR = n.arrR ?? r.arrR;
      if (n !== end(t)) n.depR = n.depR ?? r.depR;
    }
  };

  /**
   * @param {function} sees () → o GPS vê este comboio?
   * @returns {"ver"|"realizado"|"reabrir"|null}
   *   ver: perguntar já por ele ao TrainCall · reabrir: afinal ainda anda
   */
  const step = (t, now, sees) => {
    if (t.pseudo || t.locked) return null;
    if (t.quadroV !== boards.version()) {
      t.quadroV = boards.version();
      fill(t, now);
    }
    const e = end(t);
    const b = e.arrS == null ? null : boards.get(e.key, now);
    if (!b) {
      t.quadro = null; // não termina numa das três, ou quadro velho: não prova nada
      return null;
    }
    const q = t.quadro || (t.quadro = { at: 0, sig: null, listed: false, absent: 0 });
    const ev = t.view && t.view.ev;
    let ask = false;
    if (q.at !== b.at) {
      const r = b.rows.get(key(t));
      const due = e.arrS > b.at + FOLGA && e.arrS < b.at + JANELA;
      const sig = r ? (r.supr ? "suprimido" : "sim") : due ? "falta" : "saiu";
      const changed = sig !== q.sig;
      q.at = b.at;
      q.sig = sig;
      q.listed = sig === "sim" && r.arrR == null;
      q.absent = r ? 0 : q.absent + 1;
      const on = q.listed && now >= t.nodes[0].depS;
      if (t.done) {
        if (on && !t.suppressed && !(ev && ev.finished) && now < e.arrS + REABRE) return "reabrir";
        return null;
      }
      if (t.suppressed) ask = changed && sig === "sim";
      else ask = on || (changed && (sig === "suprimido" || sig === "falta"));
    }
    if (ask) return "ver";
    if (t.done || t.suppressed || q.absent < AUSENTE || !ev || ev.finished) return null;

    // Saiu do quadro. Só é Realizado se já devia ter chegado, se o TrainCall
    // continua a responder por ele, e se o GPS não o vê.
    const p = ev.departed ? t.view.pred0[t.nodes.length - 1] : null;
    const due = Math.max(e.arrS, p ? p.arr : 0);
    if (q.at < due + FOLGA || !t.fromIp || now - t.snapAt > TRAINCALL_RECENTE) return null;
    // Sumiu a meio da linha sem progredir: trata disso a regra dos 15/60 min.
    if (t.ghost && ev.passed < t.nodes.length - 1) return null;
    return sees() ? null : "realizado";
  };

  /** Comboios de hoje que os quadros têm e nós não: [{ id, date }]. */
  const extras = (day, trips, now) => {
    if (seen === boards.version()) return [];
    seen = boards.version();
    const out = new Map();
    for (const k of TERMINAIS) {
      const b = boards.get(k, now);
      if (!b) continue;
      for (const r of b.rows.values())
        if (r.sd === day && !r.supr && !trips.has(r.id) && /fertagus/i.test(r.operator) && !(r.to === k && r.arrR)) out.set(r.id, { id: r.id, date: r.runDate });
    }
    return [...out.values()];
  };

  return { step, extras };
};

/** Está no quadro da estação onde termina, sem hora de chegada? */
const listed = (t) => !!t.quadro && t.quadro.listed;
/** Devia estar no quadro e não está: basta-lhe menos 404 para ser suprimido. */
const missing = (t) => !!t.quadro && t.quadro.sig === "falta";

module.exports = { createLink, listed, missing };
