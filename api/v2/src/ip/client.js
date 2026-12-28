"use strict";
// Cliente da IP (TrainCall e StopCall). Responsabilidades: chaves, fila, teto diário,
// saúde da ligação. NUNCA escreve URLs nem chaves nos logs.
const fs = require("fs");
const { opDate } = require("../core/dates.js");
const { normalizeTrain, normalizeBoard } = require("./normalize.js");
const { createFresh } = require("../core/fresh.js");

const TIMEOUT_MS = 10000;
const MAX_PARALLEL = 4;
const SPACING_MS = 120;
const DOWN_ERRORS = 10; // falhas seguidas (sem nenhum 200 no último minuto)
// 200 com a trainTimeTable vazia. Um sozinho passa logo: volta-se a perguntar
// daí a segundo e meio. Mas 9 em cada 10 (23/12) são a IP toda às escuras, com
// todos os comboios vazios ao mesmo tempo, de segundos até 6 min. Repetir cada
// um não serve de nada: à segunda resposta seguida, de comboios diferentes, sem
// nenhuma boa pelo meio, só segue UM pedido de cada vez até a IP voltar.
const EMPTY_RETRY_MS = 1500;
const EMPTY_RETRIES = 3;
const DARK_IDS = 2;
const PROBE_MS = 4000;
const DARK_404_MS = 10 * 60 * 1000; // só 404 durante tanto tempo: são a sério
const KEY_SWAP_MS = 10 * 60 * 1000;

/** Forma de uma resposta 200 que não se percebeu, sem os valores. */
const shapeOf = (x) => {
  if (x === null || typeof x !== "object") return x === null ? "null" : typeof x;
  if (Array.isArray(x)) return `lista de ${x.length}`;
  return Object.entries(x)
    .slice(0, 25)
    .map(([k, v]) => k + (v === null ? "=null" : Array.isArray(v) ? `[${v.length}]` : ""))
    .join(",");
};

const createIpClient = ({
  base,
  trainPath,
  stopPath = null,
  keys = {}, // { PRIM, SEC }
  active = "PRIM",
  dailyCap = 19000,
  userAgent,
  fetchImpl = fetch,
  clock = Date.now,
  statePath = null,
  emptyRetryMs = EMPTY_RETRY_MS,
  log = console,
}) => {
  const wanted = /^\s*sec/i.test(String(active || "")) ? "SEC" : "PRIM";
  const other = (k) => (k === "PRIM" ? "SEC" : "PRIM");
  let inUse = keys[wanted] ? wanted : other(wanted);
  let swappedUntil = 0;
  const fresh = createFresh({ name: "IP", clock, log });

  // Saúde do TrainCall. O StopCall não conta aqui: um pode falhar sem o outro.
  const h = { errors: 0, notFound: 0, lastOk: 0, lastTry: 0, pausedUntil: 0 };
  let stopCalls = 0;
  let empty = 0;
  // Às escuras: { since, only404 } · suspects: quem respondeu vazio desde o último bom
  let dark = null;
  const suspects = new Set();
  let nextProbe = 0;
  let blackouts = 0;
  let darkMs = 0;
  let budget = { day: null, n: 0 };
  let savedAt = 0;
  if (statePath) {
    try {
      budget = JSON.parse(fs.readFileSync(statePath, "utf8"));
    } catch (_) {
      /* primeiro arranque */
    }
  }

  const spend = () => {
    const now = clock();
    const day = opDate(now);
    if (budget.day !== day) budget = { day, n: 0 };
    budget.n++;
    if (statePath && now - savedAt > 30000) {
      savedAt = now;
      fs.writeFile(statePath, JSON.stringify(budget), () => {});
    }
  };
  const used = () => (budget.day === opDate(clock()) ? budget.n : 0);

  // ── Fila: no máximo 4 em paralelo, espaçados ──
  const queue = [];
  let running = 0;
  let lastStart = 0;
  let timer = null;
  const pump = () => {
    if (timer || running >= MAX_PARALLEL || !queue.length) return;
    const wait = Math.max(0, lastStart + SPACING_MS - Date.now());
    timer = setTimeout(() => {
      timer = null;
      const job = queue.shift();
      if (!job) return;
      running++;
      lastStart = Date.now();
      job().finally(() => {
        running--;
        pump();
      });
      pump();
    }, wait);
  };

  const call = async (what, key) => {
    spend();
    const { url, forced } = fresh.prep(`${base}${what}`);
    const r = await fetchImpl(url, {
      cache: "no-store",
      headers: {
        ...fresh.HEADERS,
        "User-Agent": userAgent,
        Accept: "application/json",
        "Ocp-Apim-Subscription-Key": key,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status !== 200 && r.body && r.body.cancel)
      r.body.cancel().catch(() => {});
    fresh.check(r, forced);
    // Um 404 a um pedido com "?_=" não prova que o comboio não existe.
    if (forced && r.status === 404) throw new Error("404 com pedido único");
    return r;
  };

  /** Um pedido com a chave ativa; se for recusada, tenta a outra. */
  const ask = async (what) => {
    const now = clock();
    if (swappedUntil && now > swappedUntil) {
      swappedUntil = 0;
      inUse = wanted; // volta a tentar a chave que devia estar ativa
    }
    let r = await call(what, keys[inUse]);
    if ((r.status === 401 || r.status === 403) && keys[other(inUse)]) {
      log.error(
        `[IP] Chave ${inUse} recusada (${r.status}). A tentar a ${other(inUse)}.`,
      );
      inUse = other(inUse);
      swappedUntil = now + KEY_SWAP_MS;
      r = await call(what, keys[inUse]);
    }
    if (r.status === 429) {
      const s = Number(r.headers.get("retry-after")) || 60;
      h.pausedUntil = now + Math.min(s, 900) * 1000;
      log.error(`[IP] Limite de pedidos (429). Pausa de ${s} s.`);
    }
    return r;
  };
  /** Às escuras deixa passar um pedido de cada vez, para saber quando voltou. */
  const blocked = () => {
    const now = clock();
    if (now < h.pausedUntil) return { kind: "paused" };
    if (used() >= dailyCap) return { kind: "cap" };
    if (dark && now < nextProbe) return { kind: "dark" };
    if (dark) nextProbe = now + PROBE_MS;
    return null;
  };
  /** Cada resposta diz se a IP está às claras. Devolve-a já interpretada. */
  const judge = (who, r) => {
    const now = clock();
    if (r.kind === "ok") {
      suspects.clear();
      if (!dark) return r;
      const s = Math.round((now - dark.since) / 1000);
      darkMs += now - dark.since;
      dark = null;
      if (s >= 60) log.log(`[IP] Voltou a dar dados, ${s} s depois.`);
      return r;
    }
    if (r.kind !== "invalid" && r.kind !== "notfound") return r;
    suspects.add(who);
    if (dark) {
      if (r.kind === "invalid") dark.only404 = false;
    } else if (suspects.size >= DARK_IDS) {
      dark = { since: now, only404: r.kind === "notfound" };
      nextProbe = now + PROBE_MS;
      blackouts++;
    }
    // Um 404 às escuras não prova que o comboio não existe.
    return dark && !(dark.only404 && now - dark.since > DARK_404_MS) ? { kind: "dark", why: r.why || r.kind } : r;
  };

  const execStop = async (node) => {
    const no = blocked();
    if (no) return no;
    stopCalls++;
    try {
      const r = await ask(`${stopPath}${node}`);
      if (r.status === 404) return { kind: "notfound" };
      if (r.status !== 200) return { kind: "error", status: r.status };
      const raw = await r.json();
      const data = normalizeBoard(raw, node);
      return data ? { kind: "ok", data } : { kind: "invalid", why: shapeOf(raw) };
    } catch (e) {
      return { kind: "error", why: e.name };
    }
  };

  const exec = async (id, date) => {
    const no = blocked();
    if (no) return no;
    h.lastTry = clock();
    try {
      const r = await ask(`${trainPath}${id}/${date}`);
      if (r.status === 404) {
        h.notFound++;
        return { kind: "notfound" };
      }
      if (r.status === 429) {
        h.errors++;
        return { kind: "error", status: 429 };
      }
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const raw = await r.json();
      const data = normalizeTrain(raw);
      h.errors = 0;
      if (!data || data.id !== String(id)) return { kind: "invalid", why: data ? "outro comboio" : shapeOf(raw) };
      h.notFound = 0;
      h.lastOk = clock();
      return { kind: "ok", data };
    } catch (e) {
      h.errors++;
      if (h.errors === DOWN_ERRORS)
        log.error(`[IP] ${DOWN_ERRORS} falhas seguidas (${e.name}: ${e.message}).`);
      return { kind: "error" };
    }
  };

  const enqueue = (fn, urgent) =>
    new Promise((resolve) => {
      const job = () => fn().then(resolve);
      job.urgent = urgent;
      const i = urgent ? queue.findIndex((j) => !j.urgent) : -1;
      if (i >= 0) queue.splice(i, 0, job);
      else queue.push(job);
      pump();
    });

  /** A espera é fora da fila: não prende os outros pedidos. */
  const persist = async (who, fn, urgent) => {
    for (let i = 0; ; i++) {
      if (dark && clock() < nextProbe) return { kind: "dark" }; // sem `why`: nem se perguntou
      const raw = await enqueue(fn, urgent || i > 0);
      if (raw.kind === "invalid") empty++;
      const r = judge(who, raw);
      if (r.kind !== "invalid" || i >= EMPTY_RETRIES) return r;
      await new Promise((ok) => setTimeout(ok, emptyRetryMs));
    }
  };

  return {
    /** urgent: comboio em viagem, passa à frente da varredura do dia. */
    getTrain: (id, date, urgent = false) => persist(String(id), () => exec(id, date), urgent),
    /** Quadro de uma estação: as próximas 24 h. null = StopCall por configurar. */
    getStop: stopPath ? (node) => persist(`q${node}`, () => execStop(node), true) : null,
    /** false = tratar a IP como em baixo. */
    isUp: () => {
      const now = clock();
      if (used() >= dailyCap || now < h.pausedUntil) return false;
      if (h.errors >= DOWN_ERRORS && now - h.lastOk > 60000) return false;
      // Só 404, sem um único 200 em 10 min: é o caminho/serviço, não os comboios.
      if (h.notFound >= DOWN_ERRORS && now - h.lastOk > 600000) return false;
      return true;
    },
    /** Houve um 200 há pouco, e depois de `since`? (para acreditar num 404) */
    provenAlive: (since = 0) => clock() - h.lastOk < 600000 && h.lastOk > since,
    isDark: () => !!dark,
    pressure: () => used() / dailyCap,
    stats: () => ({
      hoje: used(),
      teto: dailyCap,
      estacoes: stopCalls,
      vazias: empty,
      apagoes: { quantos: blackouts, minutos: Math.round((darkMs + (dark ? clock() - dark.since : 0)) / 6000) / 10, agora: !!dark },
      chave: inUse,
      falhas: h.errors,
      ultimoOk: h.lastOk || null,
      deCache: fresh.cached(),
      fila: queue.length,
    }),
  };
};

module.exports = { createIpClient };
