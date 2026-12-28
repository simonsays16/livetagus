"use strict";
/**
 * turnaround.js — Mesma regra da v1: na hora de ponta (outra partida de Roma a
 * ≤ 10 min), o comboio que parte de Roma é o que lá chegou 7 min antes. Se só
 * chega em cima da hora, a partida atrasa: chegada + 3 min.
 * Diferença: usa a chegada REAL a Roma quando já existe (a v1 perdia o comboio
 * assim que ele chegava).
 */
const MIN_TURN_MS = 3 * 60 * 1000;
const MIN_DELAY_S = 100;

const mins = (s) => {
  const m = String(s || "").match(/^(\d{1,2}):(\d{2})/);
  return m ? +m[1] * 60 + +m[2] : null;
};

const createTurnaround = (schedule) => {
  const partidas = schedule.partidas
    .filter((t) => t.direction === "margem" && t.roma_areeiro)
    .map((t) => mins(t.roma_areeiro));
  const incoming = new Map(); // minutos de chegada a Roma → ids
  for (const t of schedule.rich) {
    if (t.direction !== "lisboa" || !t.roma_areeiro) continue;
    const k = mins(t.roma_areeiro);
    incoming.set(k, [...(incoming.get(k) || []), t.id]);
  }

  /** Atraso previsto à partida de Roma, em s (0 = nenhum). */
  return (trip, trips) => {
    if (trip.dir !== "margem" || trip.nodes[0].key !== "roma_areeiro") return 0;
    const dep = trip.nodes[0].depS;
    if (dep == null) return 0;
    const d = new Date(dep);
    const k = d.getHours() * 60 + d.getMinutes();
    if (!partidas.some((x) => x !== k && Math.abs(x - k) <= 10)) return 0;
    for (const id of incoming.get((k - 7 + 1440) % 1440) || []) {
      const t = trips.get(id);
      if (!t || !t.view || t.suppressed || t.ghost) continue;
      const end = t.nodes.length - 1;
      if (t.nodes[end].key !== "roma_areeiro") continue;
      const p = t.view.pred[end];
      const arr = t.nodes[end].arrR ?? t.nodes[end].arrG ?? (p && p.arr);
      if (arr == null) continue;
      const late = Math.floor((arr + MIN_TURN_MS - dep) / 1000);
      if (late > MIN_DELAY_S) return late;
    }
    return 0;
  };
};

module.exports = { createTurnaround };
