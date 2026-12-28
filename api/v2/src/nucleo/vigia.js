"use strict";
/**
 * vigia.js — Quando voltar a perguntar à IP por cada comboio. Só se pergunta
 * perto de uma passagem prevista. Funções puras: dizem uma hora, não pedem.
 */
const L = require("./limites.js");
const { arrOf, pending, first, last } = require("./comboio.js");

/** Pelo horário, está em viagem (ou quase a partir)? */
const inService = (t, now) => first(t).depS != null && now > first(t).depS - 10 * L.MIN && now < last(t).arrS + 30 * L.MIN;

/**
 * @param {number} slow   1 = normal · 2 = perto do teto diário
 * @param {boolean} seen  o GPS vê-o: é ele quem dá as passagens primeiro (96%
 *   das vezes a 23/12), e à IP só se pergunta quando já é provável que saiba
 */
const nextPoll = (t, now, slow = 1, seen = false) => {
  const [arrAt, depAt, every] = seen ? [L.CONFIRMA_CHEGADA, L.CONFIRMA_PARTIDA, L.CADA_CONFIRMA] : [L.PUBLICA_CHEGADA, L.PUBLICA_PARTIDA, L.CADA];
  if (t.done || t.locked || t.pseudo) return Infinity;
  const step = (ms) => now + ms * slow;
  const before = L.VERIFICA_ANTES.map((x) => first(t).depS - x).find((x) => x > now);
  if (t.suppressed) {
    if (t.semDados && inService(t, now)) return step(L.CADA_SEM_DADOS);
    if (now >= first(t).depS - L.LISTA_ANTES) return now > last(t).arrS + L.LISTA_DEPOIS ? Infinity : now + L.CADA_SUPRIMIDO;
    return before ?? now + L.CADA_SUPRIMIDO;
  }
  const { ev, pred0, turn } = t.view;
  if (t.ghost) return step(L.MIN);
  const prov = pending(t); // à espera que a IP confirme o GPS
  if (prov) {
    const dep = t.nodes.some((n) => n.depG === prov); // e não uma chegada
    return Math.max(step(now - prov > L.AVISO_CALADA ? L.CADA_LENTO : L.CADA_CONFIRMA), prov + (dep ? depAt : arrAt));
  }
  if (ev.finished) return step(L.CADA);

  if (!ev.departed) {
    if (ev.boarding < 0 && before) return before;
    const exp = first(t).depS + Math.max(0, (turn || 0) - 60) * L.S;
    if (now < exp + depAt) return exp + depAt;
    const late = now - exp;
    return step(late > 20 * L.MIN ? L.MIN : late > 5 * L.MIN ? L.CADA_LENTO : every);
  }
  const p = pred0[ev.passed];
  const C = t.rel && t.rel.chain;
  if (!p || !C) return step(L.CADA);
  const off = t.rel.off * 1000;
  let open;
  if (ev.boarding >= 0) {
    const n = t.nodes[ev.boarding];
    // Pode sair uns segundos antes do previsto se estiver a recuperar.
    open = Math.max(n.depS, (arrOf(n) || now) + 35 * L.S, C[ev.boarding].dep + off - 20 * L.S) + depAt;
  } else open = C[ev.passed].arr + off - 15 * L.S + arrAt;
  if (now < open) return open;
  if (t.rel.halt) return step(45 * L.S);
  return step(now - p.dep > 3 * L.MIN ? L.CADA_LENTO : every);
};

module.exports = { nextPoll, inService };
