"use strict";
// Tabela única de estações (Sul → Norte). `id` = campo `node` da IP. As
// estações da IP identificam-se SEMPRE pelo id: os nomes trazem sufixos
// ("PALMELA-A", "CAMPOLIDE-A").
const STATIONS = [
  ["setubal", "SETÚBAL", 9468122],
  ["palmela", "PALMELA", 9468098],
  ["venda_do_alcaide", "VENDA DO ALCAIDE", 9468049],
  ["pinhal_novo", "PINHAL NOVO", 9468007],
  ["penalva", "PENALVA", 9417095],
  ["coina", "COINA", 9417236],
  ["fogueteiro", "FOGUETEIRO", 9417186],
  ["foros_de_amora", "FOROS DE AMORA", 9417152],
  ["corroios", "CORROIOS", 9417137],
  ["pragal", "PRAGAL", 9417087],
  ["campolide", "CAMPOLIDE", 9467033],
  ["sete_rios", "SETE RIOS", 9466076],
  ["entrecampos", "ENTRECAMPOS", 9466050],
  ["roma_areeiro", "ROMA-AREEIRO", 9466035],
].map(([key, nome, id], idx) => ({ key, nome, id, idx }));

const BY_KEY = Object.fromEntries(STATIONS.map((s) => [s.key, s]));
const BY_ID = Object.fromEntries(STATIONS.map((s) => [String(s.id), s]));
const KEYS_NORTE = STATIONS.map((s) => s.key); // sentido Lisboa
const KEYS_SUL = [...KEYS_NORTE].reverse(); // sentido Margem

const keysFor = (dir) => (dir === "margem" ? KEYS_SUL : KEYS_NORTE);
const idOf = (key) => (BY_KEY[key] ? BY_KEY[key].id : null);

const DIR_OUT = { lisboa: "norte", margem: "sul" };
const DIR_IN = { norte: "lisboa", sul: "margem" };

module.exports = { STATIONS, BY_KEY, BY_ID, keysFor, idOf, DIR_OUT, DIR_IN };
