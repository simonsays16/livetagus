/**
 * mapa-live.js  ·  LiveTagus (mapa)
 * Posições dos comboios Fertagus via /v2/fertagus/vehicle-positions.
 *
 * O endpoint devolve { "<id-comboio>": { lat, lng, bearing, c, vs, s, r,
 * fim? }, ... } (sem chave). Este módulo faz o poll (cadência controlada pelo
 * mapa.js, 5 s) e mantém um cache SÍNCRONO consultável por id de comboio.
 *
 *   c    cor do anel: 0 verde · 1 amarelo · 2 laranja (perturbação) · 3 vermelho
 *   vs   0 a chegar · 1 parado na estação · 2 a caminho de (estação s)
 *   s    EstacaoID dessa estação
 *   r    1 = localização real (GPS), 0 = estimada pelo servidor
 *   fim  1 = já passou todas as estações (fim de viagem)
 *
 * É a fonte do mapa: um comboio está no mapa enquanto vier aqui e não tiver
 * fim. Os dados de cada viagem (horas, estações) só se pedem quando alguém
 * abre o comboio (mapa-api.js, trip/:id).
 *
 * O bearing vem da API; quando não vem, deriva-se do deslocamento entre
 * leituras consecutivas. Sem nenhum dos dois fica null → o chamador
 * (updateAllPositions) orienta-se pela linha.
 */

(function () {
  "use strict";

  // id-comboio (string) -> { lat, lng, bearing, c, vs, s, r, fim, ts }
  const LIVE = new Map();
  let isDown = false;
  let refreshing = null; // poll em curso (quem chega a meio espera por ele)

  // Se o endpoint deixar de responder, as últimas posições valem durante este
  // tempo e depois os comboios saem do mapa (antes, com o /fertagus a decidir
  // o ciclo de vida, eram 5 min; agora é esta a fonte e um ponto parado tanto
  // tempo enganava).
  const MAX_AGE_MS = 60 * 1000;
  // Deslocamento mínimo (km) para recalcular bearing — evita jitter parado.
  const MIN_MOVE_KM = 0.005; // ~5 m

  // ─── HELPERS GEO (usa turf se presente, senão fallback próprio) ──────

  function computeBearing(fromLng, fromLat, toLng, toLat) {
    if (typeof turf !== "undefined") {
      try {
        const b = turf.bearing(
          turf.point([fromLng, fromLat]),
          turf.point([toLng, toLat]),
        );
        return (b + 360) % 360;
      } catch (_) {}
    }
    const toRad = (d) => (d * Math.PI) / 180;
    const toDeg = (r) => (r * 180) / Math.PI;
    const y = Math.sin(toRad(toLng - fromLng)) * Math.cos(toRad(toLat));
    const x =
      Math.cos(toRad(fromLat)) * Math.sin(toRad(toLat)) -
      Math.sin(toRad(fromLat)) *
        Math.cos(toRad(toLat)) *
        Math.cos(toRad(toLng - fromLng));
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function distanceKm(aLng, aLat, bLng, bLat) {
    if (typeof turf !== "undefined") {
      try {
        return turf.distance(
          turf.point([aLng, aLat]),
          turf.point([bLng, bLat]),
          { units: "kilometers" },
        );
      } catch (_) {}
    }
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(bLat - aLat);
    const dLng = toRad(bLng - aLng);
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

  // ─── POLL ────────────────────────────────────────────────────────────

  function refresh() {
    if (!refreshing) {
      refreshing = doRefresh().finally(() => {
        refreshing = null;
      });
    }
    return refreshing; // não empilha polls
  }

  async function doRefresh() {
    const A = window.LTApi;
    if (!A) {
      isDown = true;
      return;
    }
    let payload = null;
    try {
      const res = await A.get(A.PATHS.positions, { key: false });
      if (res.status === 503) {
        // A API diz que não há dados ao vivo: tira-se tudo já (como antes,
        // com o 503 do /fertagus).
        isDown = true;
        LIVE.clear();
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      payload = await res.json();
    } catch (e) {
      // Falha de rede → mantém o último cache (expira por MAX_AGE_MS).
      isDown = true;
      return;
    }

    if (
      !payload ||
      typeof payload !== "object" ||
      payload.error ||
      payload.erro === "down"
    ) {
      isDown = true;
      return; // idem
    }

    isDown = false;
    const now = Date.now();
    const seen = new Set();

    for (const id in payload) {
      if (!Object.prototype.hasOwnProperty.call(payload, id)) continue;
      const p = payload[id];
      if (!p || num(p.lat) == null || num(p.lng) == null) continue;
      seen.add(id);

      const prev = LIVE.get(id);
      let bearing = num(p.bearing);
      if (bearing == null) {
        bearing = prev ? prev.bearing : null;
        if (prev) {
          const moved = distanceKm(prev.lng, prev.lat, p.lng, p.lat);
          if (moved >= MIN_MOVE_KM) {
            bearing = computeBearing(prev.lng, prev.lat, p.lng, p.lat);
          }
        }
      }

      LIVE.set(id, {
        lat: p.lat,
        lng: p.lng,
        bearing,
        c: num(p.c),
        vs: num(p.vs),
        s: p.s != null ? p.s : null,
        r: p.r === 0 ? 0 : 1,
        fim: p.fim === 1,
        ts: now,
      });
    }

    // Comboios que saíram do feed → saem do cache (e do mapa).
    for (const id of Array.from(LIVE.keys())) {
      if (!seen.has(id)) LIVE.delete(id);
    }
  }

  // ─── CONSULTA SÍNCRONA ───────────────────────────────────────────────

  function fresh(entry) {
    return !!entry && Date.now() - entry.ts <= MAX_AGE_MS;
  }

  // Entrada completa (c, vs, s, r, fim…) ou null se não houver/estiver velha.
  function get(trainId) {
    const entry = LIVE.get(String(trainId));
    return fresh(entry) ? entry : null;
  }

  // Comboios em viagem neste momento: [{ id, ...entrada }] (sem os de fim).
  function list() {
    const out = [];
    for (const [id, entry] of LIVE) {
      if (!fresh(entry) || entry.fim) continue;
      out.push(Object.assign({ id }, entry));
    }
    return out;
  }

  // getPosition(trainId) → { lat, lng, bearing, isReal } ou null.
  // (O segundo argumento da versão anterior — nº de estações passadas, para
  // detetar GPS congelado — deixou de ser preciso: é o servidor que decide.)
  function getPosition(trainId) {
    const entry = get(trainId);
    if (!entry) return null;
    return {
      lat: entry.lat,
      lng: entry.lng,
      bearing: entry.bearing,
      isReal: entry.r === 1,
    };
  }

  function hasReal(trainId) {
    const entry = get(trainId);
    return !!entry && entry.r === 1;
  }

  function isOffline() {
    return isDown;
  }

  window.MapaLive = { refresh, getPosition, hasReal, isOffline, get, list };
})();
