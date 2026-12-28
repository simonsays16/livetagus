"use strict";
/**
 * curvas.js — Como o comboio anda ENTRE duas estações: que parte do caminho já
 * fez a cada parte do tempo. O modelo de acelerar, andar e travar falha sempre
 * para o mesmo lado em cada troço (limites de velocidade, sinais, curvas): a
 * 23/12 errava 172 m na mediana; a curva medida erra 98 m em comboios que não
 * entraram na conta.
 *
 *   data/curvas-base.json   { "lisboa|coina": [0, …, 1] }  21 valores por troço
 *
 * Aprende-se com os pontos do GPS dos comboios com as duas horas reais da IP.
 */
const fs = require("fs");
const path = require("path");

const N = 20; // partes em que se divide o tempo do troço
const MIN_PONTOS = 40; // menos do que isto num troço não faz uma curva
const SUAVE = 0.02; // peso da suavidade: escolhido com comboios fora da conta
const DESVIO = 0.03; // a partir daqui um ponto pesa cada vez menos
const VOLTAS = 12;

/** Resolve A·x = b (A pequena, simétrica e definida positiva). */
const solve = (A, b) => {
  const n = b.length;
  for (let i = 0; i < n; i++)
    for (let r = i + 1; r < n; r++) {
      const k = A[r][i] / A[i][i];
      if (!k) continue;
      for (let c = i; c < n; c++) A[r][c] -= k * A[i][c];
      b[r] -= k * b[i];
    }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c];
    b[i] /= A[i][i];
  }
  return b;
};

/**
 * A curva mais suave que passa pelo meio dos pontos.
 * @param {Array} pts [[u, x]]  parte do tempo e parte do caminho, 0 a 1
 * @returns {number[]|null} N+1 valores crescentes, de 0 a 1
 */
const fit = (pts, smooth = SUAVE) => {
  const P = pts.filter((p) => p[0] > 0 && p[0] < 1);
  if (P.length < MIN_PONTOS) return null;
  let f = Array.from({ length: N + 1 }, (_, i) => i / N);
  for (let v = 0; v < VOLTAS; v++) {
    // Incógnitas f[1..N-1]; f[0] = 0 e f[N] = 1.
    const A = Array.from({ length: N - 1 }, () => new Array(N - 1).fill(0));
    const b = new Array(N - 1).fill(0);
    const row = (w, terms, y) => {
      let rest = y;
      const t = [];
      for (const [i, c] of terms) {
        if (i === N) rest -= c;
        else if (i > 0) t.push([i - 1, c]);
      }
      for (const [i, c] of t) {
        b[i] += w * c * rest;
        for (const [j, d] of t) A[i][j] += w * c * d;
      }
    };
    for (const [u, x] of P) {
      const i = Math.min(N - 1, Math.floor(u * N));
      const z = u * N - i;
      const e = Math.abs(f[i] * (1 - z) + f[i + 1] * z - x);
      row((v ? Math.min(1, DESVIO / Math.max(e, 1e-9)) : 1) / P.length, [[i, 1 - z], [i + 1, z]], x);
    }
    // Suavidade: a aceleração muda devagar. Nas pontas o comboio está parado.
    const k = smooth;
    for (let i = 1; i < N - 1; i++) row(k * N, [[i - 1, -1], [i, 3], [i + 1, -3], [i + 2, 1]], 0);
    row(k * N, [[0, -2], [1, 3], [2, -1]], 0);
    row(k * N, [[N, -2], [N - 1, 3], [N - 2, -1]], 0);
    f = [0, ...solve(A, b), 1];
  }
  for (let i = 1; i < N; i++) f[i] = Math.round(1e4 * Math.min(1, Math.max(f[i - 1], f[i]))) / 1e4;
  return f;
};

/** Inclinação em cada nó (Fritsch–Carlson): nunca anda para trás. */
const slopes = (f) => {
  const d = f.slice(1).map((x, i) => x - f[i]);
  return f.map((_, i) => {
    if (i === 0 || i === f.length - 1) return 0; // parado nas estações
    return d[i - 1] > 0 && d[i] > 0 ? (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]) : 0;
  });
};
/** Parte do caminho feita à parte u do tempo. */
const evalAt = (c, u) => {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const i = Math.min(N - 1, Math.floor(u * N));
  const t = u * N - i;
  const [a, b, p, q] = [c.f[i], c.f[i + 1], c.s[i], c.s[i + 1]];
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * p + (3 * t2 - 2 * t3) * b + (t3 - t2) * q;
};

const valid = (f) => Array.isArray(f) && f.length === N + 1 && f[0] === 0 && f[N] === 1 && f.every((x, i) => Number.isFinite(x) && (!i || x >= f[i - 1]));

const createCurves = ({ dataDir = null, table = null, log = console } = {}) => {
  let raw = table || {};
  if (dataDir)
    try {
      raw = JSON.parse(fs.readFileSync(path.join(dataDir, "curvas-base.json"), "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") log.error(`[CURVAS] ${e.message}`);
    }
  const C = new Map();
  const set = (k, f) => valid(f) && C.set(k, { f, s: slopes(f) });
  for (const [k, f] of Object.entries(raw)) set(k, f);
  return {
    /** 0 a 1, ou null se este troço não tem curva. */
    at: (dir, key, u) => {
      const c = C.get(`${dir}|${key}`);
      return c ? evalAt(c, u) : null;
    },
    set,
    size: () => C.size,
  };
};

/**
 * Pontos de uma viagem, prontos para `fit`.
 * @param {Array} nodes  { key, m, arrR, depR }, m crescente no sentido de marcha
 * @param {Array} pts    [[hora verdadeira (ms), m]]
 * @returns {Array} [{ k: "sentido|estação", u, x }]
 */
const pointsOf = (dir, nodes, pts) => {
  const out = [];
  nodes.forEach((a, i) => {
    const b = nodes[i + 1];
    if (!b || !a.depR || !b.arrR || b.arrR <= a.depR) return;
    const T = b.arrR - a.depR;
    const D = b.m - a.m;
    for (const [ts, m] of pts) {
      const u = (ts - a.depR) / T;
      const x = (m - a.m) / D;
      if (u > -0.1 && u < 1.1 && x > -0.1 && x < 1.1) out.push({ k: `${dir}|${a.key}`, u, x });
    }
  });
  return out;
};

module.exports = { createCurves, fit, evalAt, slopes, pointsOf, N };
