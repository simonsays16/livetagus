/*
 * api-v2.js
 * Acesso à API v2 da LiveTagus (/v2/...) e adaptadores para o formato da v1.
 *
 * PORQUÊ OS ADAPTADORES
 * ─────────────────────────────────────────────────────────────────────────────
 * A app, o mapa e as estações leem objetos no formato da v1 em muitos sítios
 * (NodesPassagemComboio, SituacaoComboio, futureTrains, abnormalRoutes…).
 * Reescrever essa lógica toda de uma vez seria arriscado. A v2 traz os mesmos
 * dados, mais curtos; aqui convertem-se de volta para os objetos que o código
 * já sabe usar. Os pedidos passam a ser à v2; a lógica de cada página não muda.
 *
 * FORMATO V2 (resumo)
 *   comboio  { id, e, ex?, n, st:[{ s, hp, he, d, l? }] }
 *   e        0 programado · 1 em circulação · 2 possível perturbação
 *            3 suprimido  · 4 realizado     · 9 sem informação
 *   n        nós já passados (o próximo é st[n])
 *   st       s = EstacaoID · hp = hora programada · he = estimada/real · d = atraso (s)
 *            l = linha (plataforma) em que o comboio para
 *   l        linhas dos comboios fora da lista: no stop { id: linha }; no feed
 *            e no trip um texto, uma por estação de Setúbal a Roma-Areeiro
 *   x        { id: [e, atraso?] } comboios fora da lista com estado especial
 *   ab       { id: [EstacaoID, …] } estações saltadas
 *   sentido  "norte" = sentido Lisboa · "sul" = sentido Margem
 */

(function () {
  "use strict";
  if (window.LTApi) return;

  const BASE = "https://api.livetagus.pt";
  //const BASE = "http://localhost:3001";
  // A mesma chave pública que a app já usava na v1 (está no JavaScript da app).
  const KEY = "KoKi30rVWuwkF9lqKL6j4mb0VMg3dIXWs6QDHZ3de0G8lC5qvu";

  // ─── ESTAÇÕES (Sul → Norte) ─────────────────────────────────────────────
  const STATIONS = [
    { key: "setubal", name: "Setúbal", apiName: "SETÚBAL", apiId: 9468122 },
    { key: "palmela", name: "Palmela", apiName: "PALMELA", apiId: 9468098 },
    {
      key: "venda_do_alcaide",
      name: "Venda do Alcaide",
      apiName: "VENDA DO ALCAIDE",
      apiId: 9468049,
    },
    {
      key: "pinhal_novo",
      name: "Pinhal Novo",
      apiName: "PINHAL NOVO",
      apiId: 9468007,
    },
    { key: "penalva", name: "Penalva", apiName: "PENALVA", apiId: 9417095 },
    { key: "coina", name: "Coina", apiName: "COINA", apiId: 9417236 },
    {
      key: "fogueteiro",
      name: "Fogueteiro",
      apiName: "FOGUETEIRO",
      apiId: 9417186,
    },
    {
      key: "foros_de_amora",
      name: "Foros de Amora",
      apiName: "FOROS DE AMORA",
      apiId: 9417152,
    },
    { key: "corroios", name: "Corroios", apiName: "CORROIOS", apiId: 9417137 },
    { key: "pragal", name: "Pragal", apiName: "PRAGAL", apiId: 9417087 },
    {
      key: "campolide",
      name: "Campolide",
      apiName: "CAMPOLIDE",
      apiId: 9467033,
    },
    {
      key: "sete_rios",
      name: "Sete Rios",
      apiName: "SETE RIOS",
      apiId: 9466076,
    },
    {
      key: "entrecampos",
      name: "Entrecampos",
      apiName: "ENTRECAMPOS",
      apiId: 9466050,
    },
    {
      key: "roma_areeiro",
      name: "Roma-Areeiro",
      apiName: "ROMA-AREEIRO",
      apiId: 9466035,
    },
  ];
  const BY_ID = {};
  const BY_KEY = {};
  STATIONS.forEach((s, i) => {
    BY_ID[String(s.apiId)] = Object.assign({ idx: i }, s);
    BY_KEY[s.key] = BY_ID[String(s.apiId)];
  });

  // ─── PEDIDOS ────────────────────────────────────────────────────────────
  function headers(comChave) {
    const h = { Accept: "application/json" };
    if (comChave !== false) h["x-api-key"] = KEY;
    return h;
  }

  // GET a um caminho da v2 (ex.: "/v2/fertagus/feed/norte"). Devolve a
  // Response tal como o fetch (quem chama trata o status, como antes).
  function get(path, opts) {
    const o = opts || {};
    return fetch(BASE + path, {
      method: "GET",
      headers: headers(o.key),
      cache: "no-store",
      signal: o.signal,
    });
  }

  const PATHS = {
    feed: (dir) => `/v2/fertagus/feed/${dir}`,
    trip: (id) => `/v2/fertagus/trip/${encodeURIComponent(id)}`,
    stop: (id) => `/v2/fertagus/stop/${encodeURIComponent(id)}`,
    positions: "/v2/fertagus/vehicle-positions",
    serviceDate: (d) => `/v2/fertagus/service-date/${d}`,
    stats: "/v2/fertagus/stats",
    alerts: "/v2/alerts",
    status: "/v2/status",
  };

  const DIR_V2 = { lisboa: "norte", margem: "sul" };
  const DIR_V1 = { norte: "lisboa", sul: "margem" };

  // ─── CONVERSÕES PARA O FORMATO DA V1 ────────────────────────────────────

  // Texto da situação, igual ao que o motor escrevia na v1.
  function situacao(e, delayS) {
    const min = Math.floor((Number(delayS) || 0) / 60);
    switch (e) {
      case 1:
        return min >= 1 ? `Circula com atraso de ${min} min.` : "Em circulação";
      case 2:
        return "Possível Perturbação";
      case 3:
        return "SUPRIMIDO";
      case 4:
        return "Realizado";
      case 9:
        return "Sem Informação";
      default:
        return min >= 1 ? `Previsto atraso de ${min} min.` : "Programado";
    }
  }

  // Estado de x ([e, atraso?]) → texto do futureTrains da v1. null = não vai.
  function estadoTexto(v) {
    if (!Array.isArray(v)) return null;
    return situacao(v[0], v[1] || 0);
  }

  const live = (e) => e === 1 || e === 2;

  // Nó v2 → nó v1.
  function nodeV1(n, passou) {
    const st = BY_ID[String(n.s)];
    return {
      ComboioPassou: !!passou,
      HoraProgramada: n.hp,
      HoraReal: passou ? n.he : "HH:MM:SS",
      AtrasoReal: passou ? Math.max(0, Number(n.d) || 0) : 0,
      HoraPrevista: n.he,
      EstacaoID: n.s,
      NomeEstacao: st ? st.apiName : String(n.s),
      Linha: n.l ? String(n.l) : null,
    };
  }

  // ",,,,,1,2,…" (Setúbal → Roma-Areeiro) → { EstacaoID: linha }
  function linhasPorEstacao(txt) {
    const out = {};
    if (typeof txt !== "string") return out;
    txt.split(",").forEach((l, i) => {
      if (l && STATIONS[i]) out[String(STATIONS[i].apiId)] = l;
    });
    return out;
  }

  // Estações saltadas (ids) → [{ key, nome, hora }] como na v1. A hora vem do
  // horário base (como no motor), por isso precisa de findTrip(id).
  function skippedV1(ids, id, findTrip) {
    const trip = typeof findTrip === "function" ? findTrip(id) : null;
    return (Array.isArray(ids) ? ids : [])
      .map((sid) => BY_ID[String(sid)])
      .filter(Boolean)
      .map((s) => ({
        key: s.key,
        nome: s.apiName,
        hora:
          trip && trip[s.key] != null
            ? String(trip[s.key]).substring(0, 5)
            : null,
      }));
  }

  // Comboio v2 (feed ou trip) → comboio v1.
  function trainV1(t, dirV2, opts) {
    const o = opts || {};
    const st = Array.isArray(t.st) ? t.st : [];
    const n = Number(t.n) || 0;
    const nodes = st.map((x, i) => nodeV1(x, i < n));
    const delay = n < st.length ? Number(st[n].d) || 0 : 0;
    const first = st.length ? BY_ID[String(st[0].s)] : null;
    const last = st.length ? BY_ID[String(st[st.length - 1].s)] : null;
    const out = {
      "id-comboio": String(t.id),
      Origem: first ? first.apiName : undefined,
      Destino: last ? last.apiName : undefined,
      Operador: "FERTAGUS",
      Live: live(t.e),
      NodesPassagemComboio: nodes,
      SituacaoComboio: situacao(t.e, delay),
    };
    const d = DIR_V1[dirV2];
    if (d) out.direction = d;
    if (Array.isArray(o.ab) && o.ab.length) {
      out._isAbnormalRoute = true;
      out._skippedStations = skippedV1(o.ab, t.id, o.findTrip);
    }
    return out;
  }

  /**
   * Feed v2 de um sentido → objeto com a forma do /fertagus da v1:
   *   { "<id>": comboio, …, futureTrains, extratrains, abnormalRoutes, linhas }
   * Como na v1: os extras vão em `extratrains`; os que já circulam vão também
   * no topo.
   */
  function feedToV1(feed, dirV2, opts) {
    const o = opts || {};
    const out = {};
    const extratrains = {};
    const ab = (feed && feed.ab) || {};
    for (const t of (feed && feed.trains) || []) {
      const v1 = trainV1(t, dirV2, { ab: ab[t.id], findTrip: o.findTrip });
      if (t.ex) {
        extratrains[t.id] = v1;
        if (live(t.e)) out[t.id] = v1;
      } else {
        out[t.id] = v1;
      }
    }
    const futureTrains = {};
    for (const [id, v] of Object.entries((feed && feed.x) || {})) {
      const txt = estadoTexto(v);
      if (txt) futureTrains[id] = txt;
    }
    const abnormalRoutes = {};
    for (const [id, ids] of Object.entries(ab)) {
      abnormalRoutes[id] = { skipped: skippedV1(ids, id, o.findTrip) };
    }
    // Linhas dos programados: { id: { EstacaoID: linha } }.
    const linhas = {};
    for (const [id, txt] of Object.entries((feed && feed.l) || {}))
      linhas[id] = linhasPorEstacao(txt);
    out.linhas = linhas;
    out.futureTrains = futureTrains;
    out.extratrains = extratrains;
    out.abnormalRoutes = abnormalRoutes;
    return out;
  }

  // Origem e destino de um comboio do horário base, tirando as estações
  // saltadas (como a IP dava na v1 para os percursos encurtados).
  function origemDestino(trip, dirV1, skippedIds) {
    if (!trip) return { origem: null, destino: null };
    const skip = new Set((skippedIds || []).map(String));
    const order = dirV1 === "margem" ? STATIONS.slice().reverse() : STATIONS;
    const served = order.filter(
      (s) => trip[s.key] && !skip.has(String(s.apiId)),
    );
    return {
      origem: served.length ? served[0].apiName : null,
      destino: served.length ? served[served.length - 1].apiName : null,
    };
  }

  /**
   * Estação v2 → payload com a forma do /estacao/{id} da v1:
   *   { estacao, lisboa:[…], margem:[…], futureTrains, abnormalRoutes, linhas,
   *     meta }   (linhas: { id: linha nesta estação })
   * findTrip(id) devolve a viagem do horário base (origem, destino, ocupação,
   * carruagens).
   */
  function stopToV1(stop, opts) {
    const o = opts || {};
    const findTrip = typeof o.findTrip === "function" ? o.findTrip : () => null;
    const station = BY_ID[String(stop && stop.stop)] || null;
    const ab = (stop && stop.ab) || {};
    const lisboa = [];
    const margem = [];
    for (const d of (stop && stop.deps) || []) {
      const dir = DIR_V1[d.dir] || "lisboa";
      const trip = findTrip(d.id);
      let origem = null;
      let destino = null;
      if (d.ex) {
        origem = BY_ID[String(d.o)] ? BY_ID[String(d.o)].apiName : null;
        destino = BY_ID[String(d.de)] ? BY_ID[String(d.de)].apiName : null;
      } else {
        const od = origemDestino(trip, dir, ab[d.id]);
        origem = od.origem;
        destino = od.destino;
      }
      const node = {
        ComboioPassou: false,
        HoraProgramada: d.hp,
        HoraReal: "HH:MM:SS",
        AtrasoReal: 0,
        HoraPrevista: d.he,
        EstacaoID: station ? station.apiId : stop.stop,
        NomeEstacao: station ? station.apiName : "",
        Linha: d.l ? String(d.l) : null,
      };
      const t = {
        "id-comboio": String(d.id),
        Destino: destino,
        Operador: "FERTAGUS",
        Origem: origem,
        Live: live(d.e),
        Ocupacao: trip && trip.ocupacao != null ? trip.ocupacao : null,
        Carruagens: trip && trip.carruagens != null ? trip.carruagens : null,
        SituacaoComboio: situacao(d.e, d.d),
        direction: dir,
        AtrasoEstacao: Number(d.d) || 0,
        NodePassagem: node,
        NodesPassagemComboio: [node],
      };
      if (Array.isArray(ab[d.id]) && ab[d.id].length) {
        t._isAbnormalRoute = true;
        t._skippedStations = skippedV1(ab[d.id], d.id, findTrip);
      }
      (dir === "margem" ? margem : lisboa).push(t);
    }
    const futureTrains = {};
    for (const [id, v] of Object.entries((stop && stop.x) || {})) {
      const txt = estadoTexto(v);
      if (txt) futureTrains[id] = txt;
    }
    const abnormalRoutes = {};
    for (const [id, ids] of Object.entries(ab)) {
      abnormalRoutes[id] = {
        estado: futureTrains[id] || null,
        skipped: skippedV1(ids, id, findTrip),
      };
    }
    return {
      estacao: station
        ? { id: station.apiId, key: station.key, nome: station.name }
        : null,
      lisboa,
      margem,
      futureTrains,
      abnormalRoutes,
      linhas: (stop && stop.l) || {},
      meta: { ipDown: false },
    };
  }

  /**
   * trip/:id v2 → comboio v1. Com percurso (ao vivo ou extra): comboio
   * completo. Sem percurso (programado): só estado; nós vazios.
   * Devolve também `scheduled: true` e `linhas` neste segundo caso.
   */
  function tripToV1(trip, opts) {
    const o = opts || {};
    if (Array.isArray(trip.st)) {
      return trainV1(trip, trip.dir, { ab: trip.ab, findTrip: o.findTrip });
    }
    const out = {
      "id-comboio": String(trip.id),
      Operador: "FERTAGUS",
      Live: false,
      NodesPassagemComboio: [],
      SituacaoComboio: situacao(trip.e, trip.a || 0),
      linhas: linhasPorEstacao(trip.l),
      scheduled: true,
    };
    if (DIR_V1[trip.dir]) out.direction = DIR_V1[trip.dir];
    if (Array.isArray(trip.ab) && trip.ab.length) {
      out._isAbnormalRoute = true;
      out._skippedStations = skippedV1(trip.ab, trip.id, o.findTrip);
    }
    return out;
  }

  window.LTApi = {
    BASE,
    PATHS,
    STATIONS,
    DIR_V2,
    DIR_V1,
    headers,
    get,
    situacao,
    feedToV1,
    stopToV1,
    tripToV1,
    trainV1,
    skippedV1,
  };
})();
