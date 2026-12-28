"use strict";
/**
 * quadros.js — Os quadros (StopCall) das três estações terminais, de 10 em
 * 10 min. Só guarda o que a IP disse; quem tira conclusões é o ligar.js.
 *
 * Cada quadro tem as próximas 24 h certas, não um dia de serviço. O que é do
 * dia de serviço seguinte só sai por `next`, nunca junto com o de hoje.
 */
const { BY_KEY } = require("../core/stations.js");
const { opDate } = require("../core/dates.js");

const S = 1000;
const MIN = 60 * S;
const TERMINAIS = ["roma_areeiro", "coina", "setubal"];
const CADA = 10 * MIN;
const TENTA = [3 * S, 30 * S, 1 * MIN, 2 * MIN, 5 * MIN]; // depois de um 404 ou de uma falha
const ESCURO = 10 * S; // a IP toda às escuras (ip/client.js)
const VELHO = 25 * MIN; // dois quadros falhados: deixa de servir de prova
const PRESO = 2 * MIN; // pedido que nunca respondeu

/** @param {function|null} o.getStop (node) → resposta; null = só recebe por `put` */
const createBoards = ({ getStop = null, onAnswer = null, clock = Date.now, log = console } = {}) => {
  const st = Object.fromEntries(TERMINAIS.map((k) => [k, { board: null, next: 0, fails: 0, asked: 0 }]));
  let version = 0;

  const put = (key, data, now) => {
    const s = st[key];
    if (!s) return;
    s.board = { at: now, rows: data.rows };
    version++;
  };

  const onResult = (key, r, now) => {
    const s = st[key];
    s.asked = 0;
    if (r.kind === "dark") {
      s.next = now + ESCURO;
      return;
    }
    if (onAnswer) onAnswer(key, r, now);
    if (r.kind === "ok") {
      if (s.fails >= 2) log.log(`[ESTAÇÕES] ${BY_KEY[key].nome}: já responde.`);
      s.fails = 0;
      s.next = now + CADA;
      put(key, r.data, now);
      return;
    }
    // Fica o quadro anterior; tenta-se outra vez daqui a pouco.
    if (++s.fails === 2) log.warn(`[ESTAÇÕES] ${BY_KEY[key].nome}: ${r.kind === "notfound" ? "404" : r.kind}${r.status ? ` ${r.status}` : ""}. Tenta-se outra vez.`);
    s.next = now + TENTA[Math.min(s.fails - 1, TENTA.length - 1)];
  };

  const get = (key, now) => {
    const b = st[key] && st[key].board;
    return b && now - b.at <= VELHO ? b : null;
  };

  return {
    tick: (now) => {
      if (!getStop) return;
      for (const key of TERMINAIS) {
        const s = st[key];
        if (now < s.next || (s.asked && now - s.asked < PRESO)) continue;
        s.asked = now;
        getStop(BY_KEY[key].id)
          .then((r) => onResult(key, r, clock()))
          .catch((e) => onResult(key, { kind: "error", why: e.message }, clock()));
      }
    },
    put,
    get,
    version: () => version,
    /** Passagens do dia de serviço seguinte nesta estação. */
    next: (key, now) => {
      const b = get(key, now);
      const today = opDate(now);
      return b ? [...b.rows.values()].filter((r) => r.sd > today).sort((a, c) => a.depS - c.depS) : [];
    },
    stats: (now) =>
      TERMINAIS.map((k) => ({
        s: BY_KEY[k].id,
        haS: st[k].board ? Math.round((now - st[k].board.at) / S) : null,
        comboios: st[k].board ? st[k].board.rows.size : 0,
        falhas: st[k].fails,
      })),
  };
};

module.exports = { createBoards, TERMINAIS };
