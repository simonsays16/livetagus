"use strict";
// Pedidos sem cache. Todos levam no-cache; se mesmo assim a resposta vier de
// uma cache pelo caminho (Age, X-Cache), os seguintes levam um "?_=" único.
const HEADERS = { "Cache-Control": "no-cache, no-store, max-age=0", Pragma: "no-cache" };
const OLD_S = 5; // até aqui é tempo de rede, não cache
const PAUSE_MS = 10 * 60 * 1000;

const createFresh = ({ name, clock = Date.now, log = console }) => {
  let force = false;
  let offUntil = 0;
  let cached = 0;
  let seq = 0;
  return {
    HEADERS,
    /** → { url, forced }. O URL só muda se já se viu cache. */
    prep: (url) => {
      if (!force || clock() < offUntil) return { url, forced: false };
      return { url: `${url}${url.includes("?") ? "&" : "?"}_=${clock()}${seq++ % 10}`, forced: true };
    },
    /** Ver cada resposta. Devolve true se veio de cache. */
    check: (r, forced) => {
      if (r.status !== 200) {
        if (forced) offUntil = clock() + PAUSE_MS; // pode ser o "?_=": sem ele
        return false;
      }
      const get = (k) => (r.headers && r.headers.get(k)) || "";
      const age = get("age");
      const old = age !== "" ? Number(age) >= OLD_S : /\bhit\b/i.test(`${get("x-cache")} ${get("cf-cache-status")}`);
      if (!old) return false;
      if (!cached++) log.warn(`[${name}] Resposta vinda de cache (${age || "?"} s). A forçar pedidos únicos.`);
      force = true;
      return true;
    },
    cached: () => cached,
  };
};

module.exports = { createFresh, FRESH_HEADERS: HEADERS };
