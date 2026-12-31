/**
 * mapa-favoritos.js · LiveTagus (mapa)
 * Favoritos de TODAS as paragens e estações do mapa:
 * Fertagus, Metro de Lisboa, Metro Sul do Tejo, CP e Carris Metropolitana.
 *
 * Onde fica cada coisa (tudo só neste dispositivo):
 *   - Carris: a lista de sempre, localStorage["cm_saved_stops"], através do
 *     paragens-guardadas.js (window.LTParagens). Limite de 25, linhas, nomes
 *     guardadas pela estrela. No mapa desenha-as o mapa-guardadas.js.
 *   - Estações (Fertagus, Metro, MTS, CP): localStorage["lt_saved_stations"],
 *     a mesma chave e forma da estrela da pesquisa ({ op, id, name, addedAt }),
 *     agora também com stopId, lat e lng (as do ponto desenhado no mapa).
 * *
 * No mapa (a qualquer zoom):
 *   - estações favoritas do Metro, MTS e CP: ponto na cor do operador com
 *     borda preta, em cima do ponto da estação (ver acertar()), e o nome a
 *     partir do zoom 12,5;
 *   - estações favoritas da Fertagus: uma auréola amarela à volta
 *     (mapa-render.js pergunta nomesFertagus());
 * *
 * Estrela: botaoHtml(ref) dá o botão que os painéis põem por baixo do X
 * (mapa-station.js, mapa-gtfs-horarios.js, mapa-cm.js). O clique é tratado
 * aqui, para todos os botões com data-lt-fav, e todos os que mostram a mesma
 * paragem mudam juntos.
 *
 * ref = { op, id, stopId?, name, lat?, lng?, lines? }  (lines: só Carris)
 *
 * API: window.MapaFavoritos
 *   has(ref) | toggle(ref) | lista() | abrir(ref) | botaoHtml(ref)
 *   nomesFertagus() | EVENTO
 *
 * Inclusão: <script src="/assets/js/map/mapa-favoritos.js" defer></script>
 *   (depois do paragens-guardadas.js e do mapa-guardadas.js)
 */
(function () {
  "use strict";
  if (window.MapaFavoritos) return;

  const KEY_ST = "lt_saved_stations";
  const KEY_CM = "cm_saved_stops";
  // As antigas "vistas há pouco" (lt_recentes) saíram: apaga o que ficou
  // guardado de versões anteriores.
  try {
    localStorage.removeItem("lt_recentes");
  } catch (_) {}
  const EVENTO = "lt:favoritos";
  // Cores de cada operador, as dos logótipos (assets/img/logos): a Fertagus
  // fica com o azul da LiveTagus, a CP com o verde do logótipo, o MTS com o
  // azul-escuro do logótipo (longe do azul da LiveTagus).
  const OPS = {
    fertagus: { label: "Fertagus", cor: "#5380EE" },
    ml: { label: "Metro de Lisboa", cor: "#e2231a" },
    mts: { label: "Metro Sul do Tejo", cor: "#15397F" },
    cp: { label: "CP", cor: "#388344" },
    cm: { label: "Carris Metropolitana", cor: "#FFDD00" },
  };
  // Onde o mapa desenha as estações de cada operador (ver acertar()).
  const pontos = (d, f) =>
    ((d && d.features) || [])
      .filter((x) => x && x.geometry && x.geometry.type === "Point")
      .map((x) => f(x.properties || {}, x.geometry.coordinates));
  const DESENHO = {
    ml: {
      url: "/data/geojson/estacoes-metro.geojson",
      ler: (d) =>
        pontos(d, (p, c) => ({
          id: p.id_destino,
          name: p.nome_destino,
          lng: c[0],
          lat: c[1],
        })),
    },
    mts: {
      url: "/data/geojson/mts-stations.geojson",
      ler: (d) =>
        pontos(d, (p, c) => ({ id: p.id, name: p.name, lng: c[0], lat: c[1] })),
    },
    cp: {
      url: "/data/geojson/cp-stations.geojson",
      ler: (d) =>
        (Array.isArray(d) ? d : []).map((s) => ({
          id: s.stop_id,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
        })),
    },
  };
  const SRC = "lt-favs";
  const L_FAV = "lt-favs-dot";
  const L_LABEL = "lt-favs-label";

  const SVG_STAR =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 2.8a.6.6 0 0 1 1 0l2.6 5.3 5.8.8a.6.6 0 0 1 .3 1l-4.2 4.1 1 5.8a.6.6 0 0 1-.8.6L12 17.7l-5.2 2.7a.6.6 0 0 1-.8-.6l1-5.8-4.2-4.1a.6.6 0 0 1 .3-1l5.8-.8z"/></svg>';

  // ─── UTILITÁRIOS ─────────────────────────────────────────────────────
  const esc = (v) =>
    String(v == null ? "" : v).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const norm = (v) =>
    String(v == null ? "" : v)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

  function ler(key) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || "null");
      return Array.isArray(v)
        ? v.filter((x) => x && typeof x === "object")
        : [];
    } catch (_) {
      return [];
    }
  }
  function gravar(key, lista) {
    try {
      localStorage.setItem(key, JSON.stringify(lista));
      return true;
    } catch (e) {
      console.warn("[MapaFavoritos] não foi possível guardar:", e && e.message);
      return false;
    }
  }

  // A mesma paragem, venha de onde vier: a pesquisa guardava o id do geojson
  // (Metro) ou o nome normalizado (Fertagus); os painéis sabem o stop_id do
  // horário. Dentro de um operador, o nome também chega.
  function mesma(a, b) {
    if (!a || !b || a.op !== b.op) return false;
    const ids = (x) =>
      [x.id, x.stopId]
        .filter((v) => v != null && v !== "")
        .map((v) => String(v));
    const ia = ids(a);
    if (ids(b).some((v) => ia.includes(v))) return true;
    if (a.op === "cm") return false; // na Carris só o id conta
    return !!a.name && !!b.name && norm(a.name) === norm(b.name);
  }

  function limpo(ref) {
    if (!ref || !OPS[ref.op]) return null;
    const out = { op: ref.op, name: String(ref.name || "").trim() };
    if (ref.id != null && ref.id !== "") out.id = String(ref.id);
    if (ref.stopId != null && ref.stopId !== "")
      out.stopId = String(ref.stopId);
    if (out.id == null) out.id = out.stopId || norm(out.name);
    if (!out.id) return null;
    if (num(ref.lat) != null && num(ref.lng) != null) {
      out.lat = ref.lat;
      out.lng = ref.lng;
    }
    return out;
  }

  // ─── FAVORITOS ───────────────────────────────────────────────────────
  function has(ref) {
    const r = limpo(ref);
    if (!r) return false;
    if (r.op === "cm") {
      if (window.LTParagens) return window.LTParagens.has(r.id);
      return ler(KEY_CM).some((x) => String(x.id) === r.id);
    }
    return ler(KEY_ST).some((x) => mesma(x, r));
  }

  function lista() {
    return ler(KEY_ST).filter((x) => OPS[x.op] && x.op !== "cm");
  }

  function avisar() {
    try {
      window.dispatchEvent(new Event(EVENTO));
    } catch (_) {}
    sincronizarBotoes();
    desenhar();
    if (pronto) acertarTudo();
  }

  // → { saved, message? }
  function toggle(ref) {
    const r = limpo(ref);
    if (!r) return { saved: false };
    if (r.op === "cm") {
      const P = window.LTParagens;
      if (!P) return { saved: false, message: "Não foi possível guardar." };
      let res;
      if (P.has(r.id)) {
        P.remove(r.id);
        res = { saved: false };
      } else {
        const lines = (ref.lines || [])
          .map((l) => (l && typeof l === "object" ? l["line-id"] : l))
          .filter(Boolean);
        const a = P.add({ id: r.id, name: r.name, lines });
        res = a.ok
          ? { saved: true }
          : {
              saved: false,
              message:
                a.motivo === "limite"
                  ? `Já tens ${P.MAX} paragens da Carris Metropolitana guardadas. Remove uma em Paragens.`
                  : "Não foi possível guardar.",
            };
      }
      if (window.MapaGuardadas && window.MapaGuardadas.refresh)
        window.MapaGuardadas.refresh();
      avisar();
      return res;
    }
    const l = ler(KEY_ST);
    const i = l.findIndex((x) => mesma(x, r));
    if (i >= 0) {
      l.splice(i, 1);
      gravar(KEY_ST, l);
      avisar();
      return { saved: false };
    }
    l.push(Object.assign(r, { addedAt: Date.now() }));
    if (!gravar(KEY_ST, l))
      return { saved: false, message: "Não foi possível guardar." };
    avisar();
    return { saved: true };
  }

  // Estações da Fertagus favoritas, pelos nomes que as features do mapa usam
  // (nome e nome da API: a camada tem um ou outro).
  function nomesFertagus() {
    const est = (window.MAPA && window.MAPA.STATIONS) || [];
    const out = [];
    for (const f of lista()) {
      if (f.op !== "fertagus") continue;
      const s = est.find((x) =>
        mesma(f, { op: "fertagus", id: x.key, name: x.name }),
      );
      if (!s) continue;
      out.push(s.name);
      if (s.apiName) out.push(s.apiName);
    }
    return out;
  }

  // ─── ABRIR ───────────────────────────────────────────────────────────
  function abrir(ref) {
    const r = limpo(ref);
    if (!r) return;
    const focar = () => {
      if (r.lat != null && window.MapaRender && window.MapaRender.focusStation)
        window.MapaRender.focusStation({ lat: r.lat, lng: r.lng });
    };
    if (r.op === "fertagus") {
      const s = ((window.MAPA && window.MAPA.STATIONS) || []).find((x) =>
        mesma(r, { op: "fertagus", id: x.key, name: x.name }),
      );
      if (s && window.MapaStation) window.MapaStation.open(s);
      return;
    }
    if (r.op === "cm") {
      const todas = []
        .concat(
          window.MapaGuardadas && window.MapaGuardadas.getStops
            ? window.MapaGuardadas.getStops()
            : [],
        )
        .concat(
          window.MapaCM && window.MapaCM.getStops
            ? window.MapaCM.getStops()
            : [],
        );
      const s = todas.find((x) => String(x.id) === r.id);
      const stop = s || {
        id: r.id,
        name: r.name,
        location: r.lat != null ? [r.lat, r.lng] : null,
        lines: [],
      };
      if (window.MapaCM) window.MapaCM.open(stop);
      return;
    }
    if (!window.GtfsHorarios) return;
    focar();
    if (r.op === "cp")
      window.GtfsHorarios.openStop("cp", r.stopId || r.id, { name: r.name });
    else
      window.GtfsHorarios.open(
        { name: r.name, id: r.id, stop_id: r.stopId },
        { operator: r.op },
      );
  }

  // ─── BOTÃO DA ESTRELA ────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById("lt-fav-styles")) return;
    const s = document.createElement("style");
    s.id = "lt-fav-styles";
    s.textContent = `
      /* Por baixo do X dos painéis (right-4, top-3 / md:top-5, 40 px). */
      .lt-fav-btn{position:absolute;right:1rem;top:3.25rem;z-index:2;width:40px;height:40px;
        display:flex;align-items:center;justify-content:center;border:0;background:none;
        padding:0;cursor:pointer;color:#a1a1aa;border-radius:9999px;transition:color .15s,transform .15s}
      @media (min-width:768px){.lt-fav-btn{top:3.75rem}}
      .lt-fav-btn:hover{color:#52525b}
      html.dark .lt-fav-btn{color:#71717a}
      html.dark .lt-fav-btn:hover{color:#e4e4e7}
      .lt-fav-btn:active{transform:scale(.86)}
      .lt-fav-btn:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
      .lt-fav-btn svg{width:20px;height:20px}
      .lt-fav-btn[aria-pressed="true"],html.dark .lt-fav-btn[aria-pressed="true"]{color:#eab308}
      .lt-fav-btn[aria-pressed="true"] svg{fill:currentColor}
      /* O título não passa por baixo do X nem da estrela. */
      .dp-header:has(> .lt-fav-btn) h2{padding-right:2.25rem}
      .lt-fav-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 1.25rem);
        z-index:80;transform:translate(-50%,12px);opacity:0;pointer-events:none;max-width:min(90vw,26rem);
        background:#18181b;color:#fff;font-size:12px;font-weight:600;padding:.6rem .9rem;border-radius:.6rem;
        box-shadow:0 10px 25px -5px rgba(0,0,0,.3);transition:opacity .2s,transform .2s;text-align:center}
      .lt-fav-toast.is-on{opacity:1;transform:translate(-50%,0)}
      html.dark .lt-fav-toast{background:#f4f4f5;color:#18181b}
      @media (prefers-reduced-motion:reduce){.lt-fav-btn,.lt-fav-toast{transition:none}}`;
    document.head.appendChild(s);
  }

  function botaoHtml(ref) {
    const r = limpo(ref);
    if (!r) return "";
    if (ref.lines && r.op === "cm")
      r.lines = (ref.lines || [])
        .map((l) => (l && typeof l === "object" ? l["line-id"] : l))
        .filter(Boolean);
    injectStyles();
    const on = has(r);
    return `<button type="button" class="lt-fav-btn" data-lt-fav="${esc(JSON.stringify(r))}" data-no-drag="1"
      aria-pressed="${on ? "true" : "false"}" aria-label="${on ? "Tirar dos favoritos" : "Guardar nos favoritos"}"
      title="${on ? "Tirar dos favoritos" : "Guardar nos favoritos"}">${SVG_STAR}</button>`;
  }

  function sincronizarBotoes() {
    document.querySelectorAll("[data-lt-fav]").forEach((b) => {
      let r = null;
      try {
        r = JSON.parse(b.getAttribute("data-lt-fav"));
      } catch (_) {}
      if (!r) return;
      const on = has(r);
      const t = on ? "Tirar dos favoritos" : "Guardar nos favoritos";
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", t);
      b.setAttribute("title", t);
    });
  }

  let toastEl = null;
  let toastT = null;
  function toast(msg) {
    injectStyles();
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "lt-fav-toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add("is-on");
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove("is-on"), 2400);
  }

  // Na fase de captura: os painéis têm os seus próprios cliques (abrir uma
  // linha, arrastar) e a estrela não os pode disparar.
  document.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest && e.target.closest("[data-lt-fav]");
      if (b) {
        e.preventDefault();
        e.stopPropagation();
        let r = null;
        try {
          r = JSON.parse(b.getAttribute("data-lt-fav"));
        } catch (_) {}
        if (!r) return;
        const res = toggle(r);
        toast(
          res.message ||
            (res.saved ? "Guardada nos favoritos" : "Tirada dos favoritos"),
        );
        if (!res.message)
          window.LTEvento?.(
            res.saved ? "favorito_guardar" : "favorito_remover",
            { operador: r.op, origem: "painel" },
          );
      }
    },
    true,
  );

  // ─── MAPA ────────────────────────────────────────────────────────────
  let map = null;

  function colecao() {
    const feats = [];
    const favs = lista();
    for (const f of favs) {
      if (f.op === "fertagus" || num(f.lat) == null) continue;
      feats.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [f.lng, f.lat] },
        properties: {
          tipo: "fav",
          cor: OPS[f.op].cor,
          name: f.name,
          k: JSON.stringify(f),
        },
      });
    }
    return { type: "FeatureCollection", features: feats };
  }

  function camadas() {
    if (!map) return false;
    try {
      if (!map.getSource(SRC))
        map.addSource(SRC, { type: "geojson", data: colecao() });
      // A Fertagus é o centro do mapa: os favoritos dos outros operadores
      // ficam por baixo das estações dela (por cima da linha). Sem a camada da Fertagus, por baixo das guardadas da Carris
      // Metropolitana e do anel da selecção.
      const antes = [
        "fertagus-stations-bg",
        "lt-saved-halo",
        "lt-sel-glow",
      ].find((id) => map.getLayer(id));
      if (!map.getLayer(L_FAV))
        map.addLayer(
          {
            id: L_FAV,
            type: "circle",
            source: SRC,
            filter: ["==", ["get", "tipo"], "fav"],
            paint: {
              // Ao longe, mais pequenos que os pontos da Fertagus.
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["zoom"],
                8,
                2.5,
                11,
                4,
                13,
                6,
                17,
                8,
              ],
              "circle-color": ["get", "cor"],
              "circle-stroke-color": "#000000",
              "circle-stroke-width": 2,
            },
          },
          antes,
        );
      if (!map.getLayer(L_LABEL))
        map.addLayer(
          {
            id: L_LABEL,
            type: "symbol",
            source: SRC,
            minzoom: 12.5,
            filter: ["==", ["get", "tipo"], "fav"],
            layout: {
              "text-field": ["get", "name"],
              "text-font": (window.MapaIcones && window.MapaIcones.FONT) || [
                "Noto Sans Bold",
              ],
              "text-size": [
                "interpolate",
                ["linear"],
                ["zoom"],
                12.5,
                10,
                18,
                13,
              ],
              "text-offset": [0, 1.25],
              "text-anchor": "top",
              "text-max-width": 9,
            },
            paint: {
              "text-color": "#3f3f46",
              "text-halo-color": "#ffffff",
              "text-halo-width": 1.6,
            },
          },
          antes,
        );
      if (!map._ltFavsClick) {
        map._ltFavsClick = true;
        for (const id of [L_FAV]) {
          map.on("click", id, (e) => {
            const f = e.features && e.features[0];
            if (!f) return;
            try {
              const r = JSON.parse(f.properties.k);
              if (!window.LTEvento) return abrir(r);
              window.LTEvento("favorito_abrir", { operador: r.op });
              window.LTEvento.de("favorito", () => abrir(r));
            } catch (_) {}
          });
          map.on("mouseenter", id, () => {
            map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", id, () => {
            map.getCanvas().style.cursor = "";
          });
        }
      }
      tema();
      return true;
    } catch (e) {
      console.warn("[MapaFavoritos] camada falhou:", e && e.message);
      return false;
    }
  }

  function tema() {
    if (!map || !map.getLayer(L_LABEL)) return;
    const dark = document.documentElement.classList.contains("dark");
    try {
      map.setPaintProperty(L_LABEL, "text-color", dark ? "#e4e4e7" : "#3f3f46");
      map.setPaintProperty(
        L_LABEL,
        "text-halo-color",
        dark ? "#09090b" : "#ffffff",
      );
    } catch (_) {}
  }

  function desenhar() {
    if (!map || !pronto) return;
    if (!camadas()) return;
    const s = map.getSource(SRC);
    if (s && s.setData) s.setData(colecao());
  }

  // Onde cada estação está DESENHADA: os mesmos ficheiros que o
  // mapa-metro-lisboa.js, o mapa-mts.js e o mapa-cp.js usam. O horário (o
  // stop_id do painel) põe a estação no cais, que pode ficar longe do ponto
  // da estação no mapa; o favorito fica sempre em cima do ponto. Os favoritos
  // guardados com outra posição são acertados aqui.
  const desenhadas = {};
  function carregarDesenho(op) {
    if (!DESENHO[op]) return Promise.resolve([]);
    if (!desenhadas[op])
      desenhadas[op] = fetch(DESENHO[op].url)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => DESENHO[op].ler(d))
        .catch(() => []);
    return desenhadas[op];
  }
  function noDesenho(lista, f) {
    return (lista || []).find((d) =>
      mesma(f, { op: f.op, id: d.id, name: d.name }),
    );
  }
  async function acertar(key) {
    const l = ler(key);
    const ops = [...new Set(l.map((f) => f.op).filter((op) => DESENHO[op]))];
    if (!ops.length) return false;
    const listas = {};
    for (const op of ops) listas[op] = await carregarDesenho(op);
    // Relê depois dos downloads, para não pisar o que mudou entretanto.
    const atual = ler(key);
    let mudou = false;
    for (const f of atual) {
      const d = DESENHO[f.op] && noDesenho(listas[f.op], f);
      if (!d) continue;
      if (f.lat === d.lat && f.lng === d.lng) continue;
      f.lat = d.lat;
      f.lng = d.lng;
      mudou = true;
    }
    if (mudou) gravar(key, atual);
    return mudou;
  }
  function acertarTudo() {
    acertar(KEY_ST).then((mudou) => {
      if (mudou) desenhar();
    });
  }

  let pronto = false;
  function init(m) {
    map = m;
    const comecar = () => {
      pronto = true;
      desenhar();
      acertarTudo();
    };
    if (window.LTArranque) window.LTArranque.depois(comecar);
    else comecar();
    // Mudança de tema recria o estilo.
    map.on("styledata", () => {
      if (pronto) desenhar();
    });
  }
  if (window.MapaRender && window.MapaRender.quandoMapa)
    window.MapaRender.quandoMapa(init);

  // Outro separador (a pesquisa noutra janela, as Definições).
  window.addEventListener("storage", (e) => {
    if (!e.key || e.key === KEY_ST || e.key === KEY_CM) avisar();
  });
  window.addEventListener("lt:saved-stops-changed", sincronizarBotoes);

  window.MapaFavoritos = {
    EVENTO,
    has,
    toggle,
    lista,
    abrir,
    botaoHtml,
    nomesFertagus,
  };
})();
