"use strict";
// Dá a um segundo motor as respostas que o primeiro já recebeu da IP, sem
// fazer nenhum pedido. Serve para comparar motores e para repetir gravações.
const createEcho = ({ clock = Date.now, up = () => true } = {}) => {
  const last = new Map(); // comboio|data → resposta
  let okAt = 0;
  return {
    hear: (id, date, r) => {
      if (r.kind === "ok") okAt = clock();
      if (r.kind === "ok" || r.kind === "notfound") last.set(`${id}|${date}`, r);
    },
    getTrain: async (id, date) => last.get(`${id}|${date}`) || { kind: "paused" },
    isUp: () => up(),
    provenAlive: (since = 0) => clock() - okAt < 600000 && okAt > since,
    pressure: () => 0,
    stats: () => null,
  };
};

module.exports = { createEcho };
