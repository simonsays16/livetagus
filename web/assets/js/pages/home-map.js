/* ============================================================================
 * home-map.js  ·  LiveTagus
 * Mini-mapa ao vivo da homepage (só Fertagus, só visual).
 *
 * <script src="/assets/js/pages/home-map.js" defer></script>   (CSP: script-src 'self')
 *
 * O mesmo que o mapa grande, em pequeno:
 * - MapLibre de /vendor (o mesmo ficheiro e a mesma cache do /mapa), só
 *   carregado quando o mapa se aproxima do ecrã.
 * - Basemap próprio (data/map/claro.json / escuro.json, tiles da
 *   OpenFreeMap) e troca de tema quando o html ganha/perde .dark.
 * - Linha e estações com as cores do mapa-render.js (traço preto/branco,
 *   contorno translúcido, círculos brancos, nomes em maiúsculas).
 * - Comboios com o marcador do mapa: disco, frente, seta pelo bearing e anel
 *   com a cor do atraso que vem nas posições (c): 0 verde · 1 amarelo ·
 *   2 laranja (perturbação) · 3 vermelho. Só o laranja pulsa.
 * - Sem zoom/pan: tocar no mapa leva a /mapa.
 *
 * Também preenche [data-hm-count] com o número de comboios a circular. Se
 * algo falhar (a API não responde, ou a IP ou a TML estão em baixo segundo
 * o /v2/status), em vez do número diz "Serviço em baixo" (ou "Serviço com
 * falhas", se estiver só degradado) e o .live ganha a classe .falha (luz
 * laranja). O estado é pedido logo ao abrir a página, de minuto a minuto,
 * mesmo antes de o mapa carregar.
 *
 * Markup esperado:
 *   #home-map-card     → o <a href="/mapa"> contentor
 *   #home-map          → a <div> do mapa
 *   #home-map-skeleton → estado de carregamento
 * ========================================================================== */
(function () {
  "use strict";

  const CFG = {
    cardSel: "#home-map-card",
    mapSel: "#home-map",
    skeletonSel: "#home-map-skeleton",
    positionsURL: "https://api.livetagus.pt/v2/fertagus/vehicle-positions",
    lineURL: "/data/geojson/fertagus_line.geojson",
    stopsURL: "/data/json/stops_ft.json",
    estilos: { light: "/data/map/claro.json", dark: "/data/map/escuro.json" },
    mlJS: "/vendor/maplibre-gl@4.7.1.min.js",
    mlCSS: "/vendor/maplibre-gl@4.7.1.css",
    pollMs: 10000,
    glideMs: 1200,
    // enquadramento da linha (se o GeoJSON não carregar)
    bounds: [
      [-9.18, 38.5],
      [-8.85, 38.78],
    ],
    // as mesmas de MAPA.STATUS_COLORS (mapa-config.js), pela ordem de c
    cores: ["#10b981", "#f59e0b", "#f97316", "#ef4444"],
    cinza: "#71717a",
    frontSrc: "/assets/img/front_fertagus.webp",
    markerSize: 30,
  };

  const card = document.querySelector(CFG.cardSel);
  const mapEl = document.querySelector(CFG.mapSel);
  if (!card || !mapEl) return;

  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const MK = CFG.markerSize;
  const MK_FRONT = Math.round(MK * 0.15);
  const MK_ARROW = Math.round(MK * 0.55);
  const MK_OUT = Math.round(MK * 0.72);

  let map = null;
  let started = false;
  let pollT = null;
  let tema = null; // "light" | "dark" no basemap
  let linha = null; // GeoJSON da linha (guardado para as trocas de tema)
  let estacoes = null; // FeatureCollection das estações
  const markers = new Map(); // id → { marker, el, arrow, cur, raf, bearing, c }

  const isDark = () => document.documentElement.classList.contains("dark");

  /* ----------------------- CSS dos marcadores ----------------------------- */
  function injectCSS() {
    if (document.getElementById("lt-hm-style")) return;
    const s = document.createElement("style");
    s.id = "lt-hm-style";
    s.textContent = `
      ${CFG.mapSel}{ pointer-events:none; }
      ${CFG.mapSel} .maplibregl-canvas{ outline:none; }
      .lt-hm-mk{ position:relative; width:${MK}px; height:${MK}px; will-change:transform; --ring:${CFG.cores[0]}; }
      .lt-hm-ring{
        position:absolute; inset:0; border-radius:50%;
        border:2.5px solid var(--ring); background:#fff;
        box-shadow:0 0 0 2px rgba(255,255,255,.85), 0 0 12px color-mix(in srgb, var(--ring) 45%, transparent), 0 1px 4px rgba(0,0,0,.2);
      }
      html.dark .lt-hm-ring{
        background:#09090b;
        box-shadow:0 0 0 2px rgba(9,9,11,.85), 0 0 14px color-mix(in srgb, var(--ring) 50%, transparent), 0 1px 6px rgba(0,0,0,.5);
      }
      .lt-hm-mk.pulse .lt-hm-ring{ animation:lt-hm-pulse 1.6s ease-in-out infinite; }
      @keyframes lt-hm-pulse{ 50%{ box-shadow:0 0 0 2px rgba(255,255,255,.85), 0 0 22px var(--ring), 0 1px 4px rgba(0,0,0,.2); } }
      .lt-hm-front{ position:absolute; inset:${MK_FRONT}px; display:flex; align-items:center; justify-content:center; }
      .lt-hm-front img{ width:100%; height:100%; object-fit:contain; display:block; }
      .lt-hm-fallback{ width:50%; height:50%; background:#2563eb; border-radius:3px 3px 5px 5px; }
      .lt-hm-arrow{
        position:absolute; left:50%; top:50%;
        width:${MK_ARROW}px; height:${MK_ARROW}px;
        transform:translate(-50%,-50%) rotate(-90deg) translateX(${MK_OUT}px);
        transition:transform .45s cubic-bezier(.22,.61,.36,1);
        filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));
      }
      .lt-hm-arrow svg{ width:100%; height:100%; display:block; }
      .lt-hm-arrow polygon{ fill:var(--ring); }
      @media (prefers-reduced-motion: reduce){
        .lt-hm-arrow{ transition:none; }
        .lt-hm-mk.pulse .lt-hm-ring{ animation:none; }
      }
    `;
    document.head.appendChild(s);
  }

  /* ------------------------- lazy-load MapLibre --------------------------- */
  // O JS e o CSS (sem o CSS, os marcadores ficam fora do sítio).
  function carregar(tag, attrs) {
    return new Promise((resolve, reject) => {
      const el = document.createElement(tag);
      Object.assign(el, attrs);
      el.setAttribute("data-mlgl", "1");
      const falhou = () => reject(new Error(attrs.src || attrs.href));
      el.addEventListener("load", resolve, { once: true });
      el.addEventListener("error", falhou, { once: true });
      document.head.appendChild(el);
    });
  }

  function loadMapLibre() {
    if (window.maplibregl) return Promise.resolve();
    return Promise.all([
      carregar("link", { rel: "stylesheet", href: CFG.mlCSS }),
      carregar("script", { src: CFG.mlJS, async: true }),
    ]).then(() => {
      if (!window.maplibregl) throw new Error("maplibre");
    });
  }

  /* ------------------------------ camadas --------------------------------- */
  // Recriadas a cada estilo novo (setStyle apaga fontes e camadas).
  function camadas() {
    if (!map) return;
    const escuro = isDark();
    if (linha && !map.getSource("ft-line")) {
      map.addSource("ft-line", { type: "geojson", data: linha });
      map.addLayer({
        id: "ft-line-casing",
        type: "line",
        source: "ft-line",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#1e293b",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 16, 10],
          "line-opacity": 0.35,
        },
      });
      map.addLayer({
        id: "ft-line",
        type: "line",
        source: "ft-line",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": escuro ? "#ffffff" : "#000000",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 16, 5],
          "line-opacity": 0.95,
        },
      });
    }
    if (estacoes && !map.getSource("ft-stops")) {
      map.addSource("ft-stops", { type: "geojson", data: estacoes });
      map.addLayer({
        id: "ft-stops",
        type: "circle",
        source: "ft-stops",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 3.5, 12, 6],
          "circle-color": "#ffffff",
          "circle-stroke-color": "#1e293b",
          "circle-stroke-width": 1.5,
        },
      });
      // Os nomes têm fonte própria: se os glyphs falharem, o MapLibre deita
      // fora os tiles da fonte toda, e os círculos iam com eles.
      map.addSource("ft-stops-nomes", { type: "geojson", data: estacoes });
      map.addLayer({
        id: "ft-stops-labels",
        type: "symbol",
        source: "ft-stops-nomes",
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 9.5,
          "text-transform": "uppercase",
          "text-letter-spacing": 0.05,
          "text-anchor": "left",
          "text-offset": [0.9, 0],
        },
        paint: {
          "text-color": escuro ? "#e4e4e7" : "#0f172a",
          "text-halo-color": escuro ? "#09090b" : "#ffffff",
          "text-halo-width": 1.5,
        },
      });
    }
  }

  // O mapa-tema.js do /mapa faz isto com transformStyle; aqui são só três
  // camadas: troca-se o estilo inteiro (diff:false, para haver style.load) e
  // recriam-se.
  function seguirTema() {
    const alvo = isDark() ? "dark" : "light";
    if (!map || alvo === tema) return;
    tema = alvo;
    map.setStyle(CFG.estilos[alvo], { diff: false });
  }

  /* ----------------------------- marcador --------------------------------- */
  function makeMarkerEl() {
    const el = document.createElement("div");
    el.className = "lt-hm-mk";
    el.innerHTML =
      '<div class="lt-hm-ring"></div>' +
      '<div class="lt-hm-front"><img src="' +
      CFG.frontSrc +
      '" alt="" aria-hidden="true"></div>' +
      '<div class="lt-hm-arrow"><svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<polygon points="6,3 21,12 6,21" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"></polygon>' +
      "</svg></div>";
    const img = el.querySelector("img");
    img.addEventListener("error", () => {
      const fb = document.createElement("span");
      fb.className = "lt-hm-fallback";
      img.replaceWith(fb);
    });
    return { el, arrow: el.querySelector(".lt-hm-arrow") };
  }

  function pintar(entry, c) {
    if (c === entry.c) return;
    entry.c = c;
    entry.el.style.setProperty("--ring", CFG.cores[c] || CFG.cinza);
    entry.el.classList.toggle("pulse", c === 2); // só a possível perturbação
  }

  function glide(entry, target) {
    if (reduce || !entry.cur) {
      entry.cur = target;
      entry.marker.setLngLat([target.lng, target.lat]);
      return;
    }
    cancelAnimationFrame(entry.raf);
    const from = { ...entry.cur };
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / CFG.glideMs);
      const e = ease(k);
      const lng = from.lng + (target.lng - from.lng) * e;
      const lat = from.lat + (target.lat - from.lat) * e;
      entry.marker.setLngLat([lng, lat]);
      entry.cur = { lng, lat };
      if (k < 1) entry.raf = requestAnimationFrame(tick);
    };
    entry.raf = requestAnimationFrame(tick);
  }

  function upsert(id, d) {
    let entry = markers.get(id);
    if (!entry) {
      const { el, arrow } = makeMarkerEl();
      const marker = new window.maplibregl.Marker({ element: el })
        .setLngLat([d.lng, d.lat])
        .addTo(map);
      entry = {
        marker,
        el,
        arrow,
        cur: { lng: d.lng, lat: d.lat },
        bearing: null,
        raf: 0,
        c: null,
      };
      markers.set(id, entry);
    } else {
      glide(entry, { lng: d.lng, lat: d.lat });
    }
    pintar(entry, typeof d.c === "number" ? d.c : 0);
    if (typeof d.bearing === "number" && d.bearing !== entry.bearing) {
      entry.bearing = d.bearing;
      entry.arrow.style.transform =
        "translate(-50%,-50%) rotate(" +
        (d.bearing - 90) +
        "deg) translateX(" +
        MK_OUT +
        "px)";
    }
  }

  /* ------------------------------- fetch ---------------------------------- */
  // ─── ESTADO DO SERVIÇO ────────────────────────────────────────────
  // /v2/status → src.ip / src.tml com s: 0 normal · 1 com falhas · 2 em
  // baixo (IP_BLOCKED com o modo GPS conta como normal: s 0).
  const STATUS_MS = 60000;
  let estadoApi = 0; // o pior s das fontes; 2 também se a API não responder
  let posFalhou = false; // as posições falharam no último pedido
  let ultimoN = null; // último número de comboios
  let mostrado = null; // texto que está no ecrã
  let mostradoN = null; // número que está no ecrã (null: sem número)

  function mostrarEstado() {
    const nivel = Math.max(estadoApi, posFalhou ? 2 : 0);
    const texto =
      nivel === 2
        ? "Serviço em baixo"
        : nivel === 1
          ? "Serviço com falhas"
          : ultimoN === null
            ? "Em direto"
            : ultimoN === 1
              ? "1 comboio a circular"
              : ultimoN + " comboios a circular";
    if (texto === mostrado) return;
    // número de comboios: o algarismo rola quando muda (CSS .hm-n)
    const n = nivel === 0 ? ultimoN : null;
    const rola = n !== null && mostradoN !== null && n !== mostradoN;
    document.querySelectorAll("[data-hm-count]").forEach((e) => {
      if (n === null) {
        e.textContent = texto;
      } else {
        const num = document.createElement("span");
        num.className = rola
          ? "hm-n " + (n > mostradoN ? "sobe" : "desce")
          : "hm-n";
        num.textContent = n;
        e.replaceChildren(
          num,
          n === 1 ? " comboio a circular" : " comboios a circular",
        );
      }
      const live = e.closest(".live");
      if (live) live.classList.toggle("falha", nivel > 0);
    });
    mostrado = texto;
    mostradoN = n;
  }

  function contar(n) {
    ultimoN = n;
    mostrarEstado();
  }

  async function verEstado() {
    const A = window.LTApi;
    try {
      const res = A
        ? await A.get(A.PATHS.status)
        : await fetch("https://api.livetagus.pt/v2/status");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const d = await res.json();
      const src = (d && d.src) || {};
      estadoApi = Math.max(
        0,
        ...Object.values(src).map((f) => Number(f && f.s) || 0),
      );
    } catch (_) {
      estadoApi = 2; // a API não respondeu
    }
    mostrarEstado();
  }

  async function fetchPositions() {
    try {
      const res = await fetch(CFG.positionsURL, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data || typeof data !== "object") throw new Error("vazio");
      posFalhou = false;
      const seen = new Set();
      for (const id in data) {
        const d = data[id];
        if (!d || typeof d.lat !== "number" || typeof d.lng !== "number")
          continue;
        if (d.fim) continue; // já terminou a viagem
        seen.add(id);
        upsert(id, d);
      }
      for (const [id, entry] of markers) {
        if (!seen.has(id)) {
          cancelAnimationFrame(entry.raf);
          entry.marker.remove();
          markers.delete(id);
        }
      }
      contar(seen.size);
    } catch (_) {
      // tenta de novo no próximo ciclo; até lá, o canto diz que falhou
      posFalhou = true;
      mostrarEstado();
    }
  }

  function startPolling() {
    stopPolling();
    fetchPositions();
    pollT = setInterval(() => {
      if (document.visibilityState === "visible") fetchPositions();
    }, CFG.pollMs);
  }
  function stopPolling() {
    if (pollT) clearInterval(pollT);
    pollT = null;
  }

  /* ------------------------------- dados ---------------------------------- */
  async function carregarDados() {
    const [l, s] = await Promise.all([
      fetch(CFG.lineURL)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(CFG.stopsURL)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    linha = l;
    if (Array.isArray(s)) {
      estacoes = {
        type: "FeatureCollection",
        features: s.map((e) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [e.c[1], e.c[0]] },
          properties: { name: e.n },
        })),
      };
    }
  }

  function limites(geo) {
    let minX = 180,
      minY = 90,
      maxX = -180,
      maxY = -90;
    const walk = (c) => {
      if (typeof c[0] === "number") {
        minX = Math.min(minX, c[0]);
        maxX = Math.max(maxX, c[0]);
        minY = Math.min(minY, c[1]);
        maxY = Math.max(maxY, c[1]);
      } else c.forEach(walk);
    };
    ((geo && geo.features) || []).forEach(
      (f) => f.geometry && walk(f.geometry.coordinates),
    );
    return maxX > minX
      ? [
          [minX, minY],
          [maxX, maxY],
        ]
      : CFG.bounds;
  }

  /* ------------------------------- init ----------------------------------- */
  async function init() {
    if (started) return;
    started = true;
    injectCSS();

    try {
      await Promise.all([loadMapLibre(), carregarDados()]);
    } catch (_) {
      fail();
      return;
    }

    tema = isDark() ? "dark" : "light";
    const pad = () => (mapEl.clientWidth < 600 ? 28 : 48);
    map = new window.maplibregl.Map({
      container: mapEl,
      style: CFG.estilos[tema],
      interactive: false,
      attributionControl: false,
      bounds: limites(linha),
      fitBoundsOptions: { padding: pad() },
    });

    let primeiro = true;
    map.on("style.load", () => {
      camadas();
      if (primeiro) {
        primeiro = false;
        hideSkeleton();
        startPolling();
      }
    });
    map.on("error", () => {
      /* um tile falhado não parte o cartão */
    });

    // reenquadra quando o cartão muda de largura (rodar o telemóvel)
    if ("ResizeObserver" in window) {
      let w = mapEl.clientWidth;
      new ResizeObserver(() => {
        if (!map || Math.abs(mapEl.clientWidth - w) < 40) return;
        w = mapEl.clientWidth;
        map.resize();
        map.fitBounds(limites(linha), { padding: pad(), animate: false });
      }).observe(mapEl);
    }

    new MutationObserver(seguirTema).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (!pollT && map) startPolling();
      } else {
        stopPolling();
      }
    });
  }

  function hideSkeleton() {
    const sk = document.querySelector(CFG.skeletonSel);
    if (sk) {
      sk.style.opacity = "0";
      setTimeout(() => sk.remove(), 400);
    }
  }
  function fail() {
    const sk = document.querySelector(CFG.skeletonSel);
    if (sk) sk.textContent = "Mapa indisponível";
  }

  /* ------------- estado do serviço: logo, e de minuto a minuto ------------ */
  verEstado();
  setInterval(() => {
    if (document.visibilityState === "visible") verEstado();
  }, STATUS_MS);

  /* ---------------- arranque: só quando o mapa se aproxima ---------------- */
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          init();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(card);
  } else {
    init();
  }
})();
