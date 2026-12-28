"use strict";
/**
 * repetidos.js — A TML atualiza a frota toda de uma vez, de 30 em 30 a 45 s, e
 * entre atualizações repete os mesmos pontos com a hora de agora (medido a
 * 23/12: 92% dos pontos). Um comboio parado com sinal mexe sempre uns
 * centímetros: coordenadas exatamente iguais não são "parado", são "sem
 * novidade". Por isso o ponto repetido fica com a hora a que se viu primeiro.
 *
 * Pior: às vezes volta a publicar um ponto de há minutos, com hora nova, já o
 * comboio vai 1 a 6 km à frente (23/12: 17 vezes em 7 comboios, até 3 min de
 * idade). Um ponto igual a um anterior, longe do último, deita-se fora.
 */
const MEMORIA_MS = 20 * 60 * 1000;
const LONGE = 0.001; // graus, ~100 m: mais perto do que isto é o comboio parado

const createRepeats = () => {
  const last = new Map(); // id → { lat, lng, ts, old: Map("lat,lng" → ts) }
  /**
   * @returns {number|null} a hora a que este ponto foi visto pela primeira vez;
   *   null = é um ponto antigo que voltou, não se usa
   */
  return (id, lat, lng, ts) => {
    const p = last.get(id);
    if (p && p.lat === lat && p.lng === lng) return Math.min(p.ts, ts);
    if (!p && last.size > 2000) last.clear();
    const old = p ? p.old : new Map();
    const key = `${lat},${lng}`;
    if (p && old.has(key) && Math.max(Math.abs(p.lat - lat), Math.abs(p.lng - lng)) > LONGE) return null;
    old.set(key, ts);
    for (const [k, t] of old) {
      if (ts - t <= MEMORIA_MS) break;
      old.delete(k);
    }
    last.set(id, { lat, lng, ts, old });
    return ts;
  };
};

module.exports = { createRepeats };
