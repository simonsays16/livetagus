/**
 * mapa-tour.js · LiveTagus (mapa)
 * Tour do mapa e dicas na primeira utilização de cada função.
 *
 * A Fertagus é o centro: o tour mostra a linha ao vivo, um comboio, o seguir
 * e uma estação. Os outros operadores (Metro, MTS, CP, Carris Metropolitana)
 * aparecem como o que são aqui: ajuda para chegar a uma estação da Fertagus e
 * para continuar a viagem depois dela. A vista 3D fica de fora.
 *
 * TOUR (8 passos, cerca de um minuto)
 *   1 A linha ao vivo        (sem alvo; o mapa mostra a linha inteira)
 *   2 Mostrar no mapa        (escolha: Metro, MTS, CP, Carris Metropolitana)
 *   3 Perto de mim           (escolha: localizar ao abrir, o que abre, raio)
 *   4 Tocar num comboio      (gesto: o toque no comboio abre o painel)
 *   5 Seguir o comboio       (gesto: o botão de seguir no painel)
 *   6 Tocar numa estação     (gesto: o toque na estação abre as partidas)
 *   7 Avisos e legenda       (os avisos e o "i")
 *   8 Definições             (escolha: abrir a app no mapa; onde mudar tudo)
 * Nas escolhas (2, 3 e 8) as opções estão na própria bolha, já com o que a
 * pessoa tem agora: "Guardar" grava (as mesmas chaves das Definições, pelo
 * LTDef), "Ignorar" passa sem mudar nada. O recorte mostra onde se muda
 * depois (o olho, a mira, o menu). Nos passos 4 a 6 o recorte deixa tocar
 * no próprio alvo, e o tour avança quando o painel abre; "Seguinte" faz o
 * mesmo por quem só quer ler. O X da bolha e o Escape saem do tour.
 *
 * Quando aparece: na primeira visita, um convite ("Ver como funciona" /
 * "Agora não") depois de o mapa e os comboios estarem desenhados. Nunca com
 * um link direto (#comboio, ?...), em manutenção, sem rede, com um painel
 * aberto ou para quem já usa o mapa (camadas escolhidas, favoritos). Volta a
 * pedido: "Ver o tour do mapa" na legenda ("i"), as Definições (separador
 * Mapa, /mapa?tour=1) ou MapaTour.iniciar().
 *
 * Casos-limite (sem inventar nada): sem comboios a circular, o passo 4 diz
 * isso e o 5 salta-se; o comboio escolhido que sai do mapa troca por outro;
 * sem avisos, o passo 7 mostra só o "i"; ecrãs até 360 px mostram só a
 * primeira frase.
 *
 * DICAS (uma bolha pequena, sem escurecer; sai ao fim de 7 s ou ao primeiro
 * toque; cada uma uma vez só e nunca durante o tour):
 *   seguir, rodar, partidas, ligacoes, operador, cm_paragem, cm_percurso,
 *   favorito, offline, partilha
 *
 * Estado (só neste dispositivo): localStorage["lt_tour_mapa"]
 *   { v, feito: "fim"|"saltado"|"recusado"|null, passo, dicas: [], completo }
 * completo = tour respondido e todas as dicas vistas: o mapa-config.js deixa
 * de descarregar este ficheiro (só a pedido).
 *
 * Eventos (Simple Analytics, sem dados pessoais): tour_convite, tour_inicio,
 * tour_passo_N, tour_<passo>_guardar|ignorar, tour_saltar, tour_fim,
 * tour_rever, dica_<nome>. O que se escolhe não vai nos eventos.
 *
 * API: window.MapaTour.iniciar({ rever }) | parar() | ativo()
 */
(function () {
  "use strict";
  if (window.MapaTour && !window.MapaTour._substituto) return;

  const KEY = "lt_tour_mapa";
  const VERSAO = 1;
  const DICAS = [
    "seguir",
    "rodar",
    "partidas",
    "ligacoes",
    "operador",
    "cm_paragem",
    "cm_percurso",
    "favorito",
    "offline",
    "partilha",
  ];

  // ─── ESTADO ──────────────────────────────────────────────────────────
  function ler() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "null");
      if (v && typeof v === "object" && v.v === VERSAO)
        return {
          v: VERSAO,
          feito: v.feito || null,
          passo: v.passo | 0,
          dicas: Array.isArray(v.dicas) ? v.dicas : [],
          completo: !!v.completo,
        };
    } catch (_) {}
    return { v: VERSAO, feito: null, passo: 0, dicas: [], completo: false };
  }
  function gravar(mudar) {
    const e = Object.assign(ler(), mudar || {});
    e.completo = !!e.feito && DICAS.every((d) => e.dicas.includes(d));
    try {
      localStorage.setItem(KEY, JSON.stringify(e));
    } catch (_) {}
    return e;
  }
  const evento = (nome, dados) => window.LTEvento?.(nome, dados);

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
  const $ = (s, r) => (r || document).querySelector(s);
  const aberto = (nome) => {
    const m = window[nome];
    try {
      return !!(m && m.isOpen && m.isOpen());
    } catch (_) {
      return false;
    }
  };
  const algumPainel = () =>
    [
      "MapaDetails",
      "MapaStation",
      "GtfsHorarios",
      "MapaCM",
      "MapaInfo",
      "MapaPerto",
    ].some(aberto);
  const visivel = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };
  const juntar = (rs) => {
    rs = rs.filter(Boolean);
    if (!rs.length) return null;
    const l = Math.min(...rs.map((r) => r.left));
    const t = Math.min(...rs.map((r) => r.top));
    const ri = Math.max(...rs.map((r) => r.right));
    const b = Math.max(...rs.map((r) => r.bottom));
    return {
      left: l,
      top: t,
      right: ri,
      bottom: b,
      width: ri - l,
      height: b - t,
    };
  };
  const ecraPequeno = () => window.innerWidth <= 360;
  const telemovel = () => window.innerWidth < 768;

  let map = null;
  if (window.MapaRender && window.MapaRender.quandoMapa)
    window.MapaRender.quandoMapa((m) => (map = m));

  // ─── ESTILOS ─────────────────────────────────────────────────────────
  function estilos() {
    if (document.getElementById("lt-tour-styles")) return;
    const s = document.createElement("style");
    s.id = "lt-tour-styles";
    s.textContent = `
      .ltt{position:fixed;inset:0;z-index:60;pointer-events:none}
      .ltt-blk{position:fixed;pointer-events:auto;background:transparent}
      .ltt-hole{position:fixed;border-radius:14px;pointer-events:none;
        box-shadow:0 0 0 9999px rgba(9,9,11,.58);outline:3px solid #5380EE;outline-offset:3px;
        transition:left .3s cubic-bezier(.22,.61,.36,1),top .3s cubic-bezier(.22,.61,.36,1),
          width .3s cubic-bezier(.22,.61,.36,1),height .3s cubic-bezier(.22,.61,.36,1)}
      .ltt-hole.is-vazio{outline:0;width:0!important;height:0!important}
      .ltt-hole.is-movel{transition:none}
      /* Swiss, como as Definições: fundo liso, cantos retos, régua de 2 px,
         texto em 14/16/20 em caixa normal, o azul só para estados. */
      .ltt-bub,.ltt-dica{--sw-bg:#fff;--sw-ink:#09090b;--sw-soft:#3f3f46;--sw-mute:#71717a;
        --sw-line:#e4e4e7;--sw-accent:#2563eb;
        position:fixed;z-index:61;pointer-events:auto;box-sizing:border-box;
        background:var(--sw-bg);color:var(--sw-ink);border:1px solid var(--sw-ink);border-top-width:2px;
        font-family:inherit}
      html.dark .ltt-bub,html.dark .ltt-dica{--sw-bg:#09090b;--sw-ink:#fafafa;--sw-soft:#d4d4d8;
        --sw-mute:#a1a1aa;--sw-line:rgba(255,255,255,.12);--sw-accent:#3b82f6}
      .ltt-bub :focus-visible,.ltt-dica :focus-visible{outline:2px solid var(--sw-accent);outline-offset:2px}
      .ltt-bub{width:min(380px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow-y:auto;
        overscroll-behavior:contain;padding:4px 20px 16px}
      .ltt-cab{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-right:-14px}
      .ltt-k{margin:0;font-size:14px;font-weight:600;color:var(--sw-mute);font-variant-numeric:tabular-nums}
      .ltt-k-c{padding:12px 0 8px}
      .ltt-x{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:44px;height:44px;
        border:0;padding:0;background:none;color:var(--sw-ink);cursor:pointer}
      .ltt-x:hover{color:var(--sw-accent)}
      .ltt-x svg{width:20px;height:20px}
      .ltt-t{font-size:20px;font-weight:650;letter-spacing:-.02em;line-height:1.2;margin:0 0 8px}
      .ltt-p{font-size:16px;line-height:1.5;color:var(--sw-soft);margin:0}
      .ltt-p b{color:var(--sw-ink);font-weight:600}
      .ltt-p+.ltt-p{margin-top:8px}
      .ltt-pe{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:16px}
      .ltt-b{font:inherit;font-size:16px;font-weight:600;min-height:44px;padding:0 16px;cursor:pointer;
        border:2px solid var(--sw-ink);background:transparent;color:var(--sw-ink);
        transition:background-color .15s,border-color .15s,color .15s}
      .ltt-b:hover{background:var(--sw-ink);color:var(--sw-bg)}
      .ltt-b.is-p{background:var(--sw-ink);color:var(--sw-bg)}
      .ltt-b.is-p:hover{background:var(--sw-accent);border-color:var(--sw-accent);color:#fff}
      .ltt-dot{display:inline-block;width:.55rem;height:.55rem;border-radius:9999px;vertical-align:-1px;margin-right:4px}
      /* Escolhas dentro da bolha: as linhas e os interruptores das Definições. */
      .ltt-g{margin:14px 0 0;padding-top:8px;border-top:2px solid var(--sw-ink);font-size:14px;font-weight:600}
      .ltt-r{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:6px 0;border:0;
        border-bottom:1px solid var(--sw-line);background:none;font:inherit;color:inherit;cursor:pointer;text-align:left}
      .ltt-r.is-fixa{cursor:default}
      .ltt-r-l{flex:1;min-width:0;font-size:16px;font-weight:600;letter-spacing:-.01em;line-height:1.3;transition:color .15s}
      .ltt-r:not(.is-fixa):hover .ltt-r-l{color:var(--sw-accent)}
      .ltt-r-s{display:block;margin-top:2px;font-size:14px;font-weight:400;color:var(--sw-mute);letter-spacing:0}
      .ltt-fixo{flex-shrink:0;font-size:14px;font-weight:600;color:var(--sw-mute)}
      .ltt-logo{width:26px;height:26px;flex-shrink:0;border-radius:50%;background:#fff;border:1px solid var(--sw-line);
        display:inline-flex;align-items:center;justify-content:center}
      .ltt-logo img{width:18px;height:18px;object-fit:contain;display:block}
      .ltt-sw{position:relative;flex-shrink:0;width:46px;height:26px;box-sizing:border-box;
        border:1.5px solid var(--sw-ink);transition:background .2s ease,border-color .2s ease}
      .ltt-sw::after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;background:var(--sw-ink);
        transition:transform .2s ease,background .2s ease}
      .ltt-r[aria-checked="true"] .ltt-sw{background:var(--sw-accent);border-color:var(--sw-accent)}
      .ltt-r[aria-checked="true"] .ltt-sw::after{transform:translateX(20px);background:#fff}
      .ltt-l{margin:14px 0 6px;font-size:14px;font-weight:600;color:var(--sw-mute)}
      .ltt-seg{display:flex}
      .ltt-seg button{flex:1;min-width:0;min-height:44px;padding:0 6px;border:1px solid var(--sw-ink);background:none;
        font:inherit;font-size:14px;font-weight:600;color:var(--sw-ink);cursor:pointer;white-space:nowrap;
        overflow:hidden;text-overflow:ellipsis;transition:background .15s,color .15s}
      .ltt-seg button+button{margin-left:-1px}
      .ltt-seg button:hover{color:var(--sw-accent)}
      .ltt-seg button[aria-pressed="true"]{background:var(--sw-ink);color:var(--sw-bg)}
      .ltt-h{margin:8px 0 0;font-size:14px;line-height:1.45;color:var(--sw-mute)}
      .ltt-a{font:inherit;font-size:16px;font-weight:600;color:var(--sw-ink);background:none;border:0;padding:0;
        margin-top:12px;min-height:44px;cursor:pointer;text-decoration:underline;text-decoration-thickness:1px;
        text-underline-offset:4px}
      .ltt-a:hover{color:var(--sw-accent)}
      .ltt-dica{max-width:min(320px,calc(100vw - 24px));padding:12px 16px 4px;font-size:14px;line-height:1.45;color:var(--sw-soft)}
      .ltt-dica b{display:block;font-size:16px;font-weight:600;color:var(--sw-ink);margin-bottom:2px}
      .ltt-dica .ltt-ok{display:block;margin:4px 0 0 auto;font:inherit;font-size:14px;font-weight:600;
        background:none;border:0;color:var(--sw-ink);cursor:pointer;min-height:44px;padding:0 2px;
        text-decoration:underline;text-underline-offset:3px}
      .ltt-dica .ltt-ok:hover{color:var(--sw-accent)}
      .ltt-entra{animation:ltt-in .22s cubic-bezier(.22,.61,.36,1)}
      @keyframes ltt-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
      @media (prefers-reduced-motion:reduce){.ltt-hole,.ltt-sw,.ltt-sw::after,.ltt-b{transition:none}.ltt-entra{animation:none}}`;
    document.head.appendChild(s);
  }

  // ═══════════════════════════════════════════════════════════════════
  //  TOUR
  // ═══════════════════════════════════════════════════════════════════
  let raiz = null; // .ltt
  let hole = null;
  let bub = null;
  let blks = [];
  let i = 0; // passo atual (índice em PASSOS)
  let ativo = false;
  let raf = 0;
  let vigia = 0;
  let avancar = 0;
  let abertosPeloTour = false;
  let comboioEscolhido = null; // id
  let escolha = null; // o que se está a escolher no passo atual
  let estacaoEscolhida = null;
  let seguiu = false;

  const offline = () => {
    try {
      return !!(window.MapaApi && window.MapaApi.isOfflineMode());
    } catch (_) {
      return false;
    }
  };

  // ── Alvos ──
  // O elemento do marcador do MapLibre não tem tamanho (o desenho está nos
  // filhos): a posição vem do próprio mapa.
  function noEcra(lng, lat) {
    if (!map) return null;
    const p = map.project([lng, lat]);
    const r = map.getContainer().getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }
  function pontoComboio(e) {
    if (!e || !e.marker) return null;
    let ll = null;
    try {
      ll = e.marker.getLngLat();
    } catch (_) {}
    return ll ? noEcra(ll.lng, ll.lat) : null;
  }
  const dentro = (pt) =>
    !!pt &&
    pt.x > 24 &&
    pt.x < window.innerWidth - 24 &&
    pt.y > 96 &&
    pt.y < window.innerHeight - 48;
  const centro = () => ({
    x: window.innerWidth / 2,
    y: window.innerHeight * (telemovel() ? 0.4 : 0.5),
  });
  function comboioNoEcra() {
    const ms = window.MapaRender && window.MapaRender.getMarkers();
    if (!ms || !ms.size) return null;
    const c = centro();
    let melhor = null;
    let dMin = Infinity;
    for (const [id, e] of ms) {
      const pt = pontoComboio(e);
      if (!dentro(pt)) continue;
      const d = (pt.x - c.x) ** 2 + (pt.y - c.y) ** 2;
      if (d < dMin) {
        dMin = d;
        melhor = { id, train: e.train };
      }
    }
    return melhor;
  }
  function haComboios() {
    const ms = window.MapaRender && window.MapaRender.getMarkers();
    return !!(ms && ms.size);
  }
  function rectPonto(pt, raio) {
    return {
      left: pt.x - raio,
      top: pt.y - raio,
      right: pt.x + raio,
      bottom: pt.y + raio,
      width: raio * 2,
      height: raio * 2,
    };
  }
  function rectComboio() {
    const ms = window.MapaRender && window.MapaRender.getMarkers();
    let pt =
      comboioEscolhido != null && ms
        ? pontoComboio(ms.get(comboioEscolhido))
        : null;
    if (!dentro(pt)) {
      // O escolhido saiu do mapa (ou do ecrã): outro perto.
      const n = comboioNoEcra();
      if (!n) return null;
      comboioEscolhido = n.id;
      pt = pontoComboio(ms.get(n.id));
    }
    return pt ? rectPonto(pt, 22) : null;
  }
  // A estação mais perto do centro que não tenha um comboio por cima (o
  // toque abria o comboio e não a estação).
  function estacaoPerto() {
    const est = (window.MAPA && window.MAPA.STATIONS) || [];
    if (!map || !est.length) return null;
    const ms =
      (window.MapaRender && window.MapaRender.getMarkers()) || new Map();
    const comboios = [...ms.values()].map(pontoComboio).filter(Boolean);
    const c = centro();
    let melhor = null;
    let dMin = Infinity;
    for (const s of est) {
      const pt = noEcra(s.lng, s.lat);
      if (!pt) continue;
      const livre = comboios.every(
        (q) => (q.x - pt.x) ** 2 + (q.y - pt.y) ** 2 > 40 * 40,
      );
      const d = (pt.x - c.x) ** 2 + (pt.y - c.y) ** 2 + (livre ? 0 : 1e9);
      if (d < dMin) {
        dMin = d;
        melhor = s;
      }
    }
    return melhor;
  }
  function rectEstacao() {
    const s = estacaoEscolhida;
    if (!s || !map) return null;
    const pt = noEcra(s.lng, s.lat);
    return pt ? rectPonto(pt, map.getZoom() >= 9.5 ? 22 : 14) : null;
  }

  // ── Escolhas ──
  // As mesmas chaves e regras das Definições (definicoes.js), gravadas pelo
  // LTDef: o mapa aplica logo (o olho, a Carris, o Perto de mim).
  function pref(k) {
    try {
      return window.LTDef ? window.LTDef.get(k) : localStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }
  function definir(k, v) {
    if (window.LTDef) return window.LTDef.set(k, v);
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, String(v));
    } catch (_) {}
  }
  const OPERADORES = [
    { g: "ml", nome: "Metro de Lisboa", logo: "/assets/img/logos/metro.png" },
    { g: "mts", nome: "Metro Sul do Tejo", logo: "/assets/img/logos/mts.png" },
    { g: "cp", nome: "CP", logo: "/assets/img/logos/cp.png" },
  ];
  // Paragens da Carris no mapa (mapa-cm.js, lt_cm_modo): "estacoes" e
  // "perto" juntam-se; "todas" desliga as outras; desligar "todas" sem mais
  // nada volta às das estações.
  const MODOS_CM = [
    ["estacoes", "Junto às estações"],
    ["perto", "Perto de mim"],
    ["todas", "Todas"],
  ];
  function modoCM() {
    try {
      const v = JSON.parse(pref("lt_cm_modo") || "null");
      if (v && typeof v === "object") {
        const raio = [500, 1000, 2000].includes(v.raio) ? v.raio : 1000;
        if (typeof v.modo === "string")
          return {
            estacoes: v.modo === "estacoes",
            perto: v.modo === "perto",
            todas: v.modo === "todas",
            raio,
          };
        return {
          estacoes: !!v.estacoes,
          perto: !!v.perto,
          todas: !!v.todas,
          raio,
        };
      }
    } catch (_) {}
    return { estacoes: true, perto: false, todas: false, raio: 1000 };
  }
  function proximoModoCM(m, k) {
    if (k === "todas") {
      m.todas = !m.todas;
      if (m.todas) m.estacoes = m.perto = false;
      else if (!m.perto) m.estacoes = true;
    } else {
      m[k] = !m[k];
      if (m[k]) m.todas = false;
    }
  }
  // Os raios do Perto de mim (mapa-perto.js); a bolha mostra só alguns, mais
  // o que a pessoa já tiver escolhido.
  const RAIOS_PERTO = [
    100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000,
  ];
  const RAIOS_TOUR = [300, 500, 1000, 2000];
  const fmtRaio = (m) =>
    m < 1000 ? `${m} m` : `${String(m / 1000).replace(".", ",")} km`;
  // Linha com interruptor; k identifica-a no clique (data-ltt-k).
  function linha(k, nome, on, antes, sub) {
    return `<button type="button" class="ltt-r" role="switch" aria-checked="${on ? "true" : "false"}" data-ltt-k="${esc(k)}">
      ${antes || ""}<span class="ltt-r-l">${esc(nome)}${sub ? `<span class="ltt-r-s">${esc(sub)}</span>` : ""}</span>
      <span class="ltt-sw" aria-hidden="true"></span></button>`;
  }
  function seg(nome, opcoes, atual, rotulo) {
    return `<div class="ltt-seg" role="group" aria-labelledby="${rotulo}">${opcoes
      .map(
        ([v, t]) =>
          `<button type="button" data-ltt-k="${esc(nome + ":" + v)}" aria-pressed="${v === atual ? "true" : "false"}">${esc(t)}</button>`,
      )
      .join("")}</div>`;
  }
  const SVG_X =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  // ── Passos ──
  // titulo, texto (frases: em ecrãs pequenos só a primeira), alvo() →
  // { el | rect, passa }, antes(), feito(), seguinte() (o "Seguinte"),
  // escolha { ler(), html(e), clique(k, e), aplicar(e) } (Guardar/Ignorar).
  const PASSOS = [
    {
      id: "linha",
      titulo: "Isto é a Fertagus, ao vivo",
      texto: () =>
        offline()
          ? [
              "Cada círculo na linha é um comboio. Agora estás sem rede: as posições vêm do horário, não do comboio real.",
              "São 8 passos curtos. Nos primeiros escolhes o que queres ver; podes ignorar e mudar depois.",
            ]
          : [
              "Cada círculo na linha é um comboio, no sítio onde está agora.",
              "São 8 passos curtos. Nos primeiros escolhes o que queres ver; podes ignorar e mudar depois.",
            ],
      antes() {
        fecharPaineis();
        if (window.MapaRender && window.MapaRender.showWholeLine)
          window.MapaRender.showWholeLine();
      },
      alvo: () => null,
    },
    {
      id: "mostrar",
      // Sem o menu do olho (o ficheiro do Metro não carregou) não há onde
      // mudar depois: o passo salta-se.
      saltar: () => !window.MapaView || !window.MapaView.getVisible,
      titulo: "O que mostrar no mapa",
      texto: () => [
        "O Metro, o MTS, a CP e a Carris Metropolitana ajudam-te a chegar à Fertagus e a seguir viagem depois dela.",
        "A Fertagus aparece sempre.",
      ],
      antes: fecharPaineis,
      alvo: () => {
        const el = document.getElementById("btn-mapview");
        return visivel(el) ? { el, passa: false, folga: 6 } : null;
      },
      escolha: {
        ler() {
          const v = window.MapaView.getVisible();
          const gs = window.MapaView.groups ? window.MapaView.groups() : [];
          return {
            ops: OPERADORES.filter((o) => gs.includes(o.g)).map((o) => ({
              g: o.g,
              on: v.has(o.g),
            })),
            cm: modoCM(),
          };
        },
        html(e) {
          const ops = e.ops
            .map((o) => {
              const op = OPERADORES.find((x) => x.g === o.g);
              return linha(
                "op:" + o.g,
                op.nome,
                o.on,
                `<span class="ltt-logo"><img src="${op.logo}" alt=""></span>`,
              );
            })
            .join("");
          const cm = MODOS_CM.map(([k, t]) =>
            linha("cm:" + k, t, !!e.cm[k]),
          ).join("");
          return `${ops ? `<p class="ltt-g">Comboio e metro</p>${ops}` : ""}
            <p class="ltt-g">Paragens da Carris Metropolitana</p>${cm}
            <p class="ltt-h">Muda-se quando quiseres no olho${telemovel() ? ", aqui em cima" : ""}.</p>`;
        },
        clique(k, e) {
          const [t, v] = k.split(":");
          if (t === "op") {
            const o = e.ops.find((x) => x.g === v);
            if (o) o.on = !o.on;
          } else if (t === "cm") proximoModoCM(e.cm, v);
        },
        aplicar(e) {
          const V = window.MapaView;
          for (const o of e.ops)
            if (V.isVisible(o.g) !== o.on) V.set(o.g, o.on);
          if (JSON.stringify(e.cm) !== JSON.stringify(modoCM()))
            definir("lt_cm_modo", JSON.stringify(e.cm));
        },
      },
    },
    {
      id: "perto",
      titulo: "Perto de mim",
      texto: () => [
        "A mira mostra as estações e paragens à tua volta; a lupa procura-as pelo nome. A localização fica só no teu dispositivo.",
      ],
      alvo: () => {
        const a = document.getElementById("lt-near-btn");
        const b = document.getElementById("lt-search-btn");
        const r = juntar(
          [a, b].filter(visivel).map((e) => e.getBoundingClientRect()),
        );
        return r ? { rect: r, passa: false, folga: 6 } : null;
      },
      escolha: {
        ler() {
          const raio = parseInt(pref("lt_near_range"), 10);
          return {
            auto: pref("lt_geo_auto") === "1",
            depois:
              pref("lt_near_station") === "1"
                ? "estacao"
                : pref("lt_near_open") === "0"
                  ? "nada"
                  : "lista",
            raio: RAIOS_PERTO.includes(raio) ? raio : 500,
          };
        },
        html(e) {
          const raios = [...new Set(RAIOS_TOUR.concat(e.raio))].sort(
            (a, b) => a - b,
          );
          const notas = {
            nada: "O mapa só se aproxima da tua zona.",
            lista: "Abre a lista das paragens à tua volta.",
            estacao:
              "A menos de 250 m de uma estação da Fertagus, abre essa estação; senão, a lista.",
          };
          return `${linha(
            "auto",
            "Localizar ao abrir o mapa",
            e.auto,
            "",
            "Pede a posição e aproxima o mapa da tua zona.",
          )}
            ${
              e.auto
                ? `<p class="ltt-l" id="ltt-l-depois">Depois de localizar, abrir</p>
              ${seg(
                "depois",
                [
                  ["nada", "Nada"],
                  ["lista", "A lista"],
                  ["estacao", "A estação"],
                ],
                e.depois,
                "ltt-l-depois",
              )}
              <p class="ltt-h">${notas[e.depois]}</p>`
                : ""
            }
            <p class="ltt-l" id="ltt-l-raio">Raio da lista</p>
            ${seg(
              "raio",
              raios.map((r) => [String(r), fmtRaio(r)]),
              String(e.raio),
              "ltt-l-raio",
            )}`;
        },
        clique(k, e) {
          const [t, v] = k.split(":");
          if (t === "auto") e.auto = !e.auto;
          else if (t === "depois") e.depois = v;
          else if (t === "raio") e.raio = parseInt(v, 10);
        },
        aplicar(e) {
          const antes = this.ler();
          if (e.auto !== antes.auto) {
            definir("lt_geo_auto", e.auto ? "1" : "0");
            // Quem liga aqui leu que a localização fica no dispositivo: o
            // Perto de mim já não mostra o passo do aviso.
            if (e.auto) definir("lt_geo_intro", "1");
          }
          if (e.auto && e.depois !== antes.depois) {
            definir("lt_near_open", e.depois === "nada" ? "0" : null);
            definir("lt_near_station", e.depois === "estacao" ? "1" : null);
          }
          if (e.raio !== antes.raio) definir("lt_near_range", String(e.raio));
          // A autorização pede-se já, aqui, e não de surpresa no próximo
          // arranque do mapa.
          const P = window.MapaPerto;
          if (e.auto && !antes.auto && P && P.locate && !P.position())
            P.locate({ silent: true, semMover: true });
        },
      },
    },
    {
      id: "comboio",
      titulo: () =>
        haComboios() ? "Toca num comboio" : "Agora não há comboios na linha",
      texto: () =>
        haComboios()
          ? [
              "Abre o painel com a hora a que chega a cada estação e as paragens que faltam.",
              '<span class="ltt-dot" style="background:#10b981"></span>a horas · <span class="ltt-dot" style="background:#f59e0b"></span>atraso · <span class="ltt-dot" style="background:#ef4444"></span>atraso grande · <span class="ltt-dot" style="background:#f97316"></span>a piscar, possível perturbação.',
            ]
          : [
              "Quando houver comboios a circular, aparecem aqui, cada um com a cor do seu estado: verde a horas, amarelo ou vermelho com atraso.",
            ],
      html: true,
      antes() {
        const n = comboioNoEcra();
        comboioEscolhido = n ? n.id : null;
        // Sem comboio à vista (o Perto de mim pode ter aproximado o mapa da
        // pessoa): a linha inteira outra vez. O alvo aparece quando um
        // comboio entrar no ecrã.
        if (!n && window.MapaRender && window.MapaRender.showWholeLine)
          window.MapaRender.showWholeLine();
      },
      alvo: () => {
        const r = haComboios() ? rectComboio() : null;
        return r ? { rect: r, passa: true, movel: true, folga: 4 } : null;
      },
      feito: () => aberto("MapaDetails"),
      seguinte() {
        const ms = window.MapaRender && window.MapaRender.getMarkers();
        const e = comboioEscolhido != null && ms && ms.get(comboioEscolhido);
        if (e && e.train && window.MapaDetails) {
          window.MapaDetails.open(e.train);
          abertosPeloTour = true;
        }
      },
    },
    {
      id: "seguir",
      // Só com um comboio aberto e o botão de seguir (os programados sem
      // posição não o têm).
      saltar: () =>
        !aberto("MapaDetails") ||
        !$('#details-panel [data-details-action="follow"]'),
      titulo: "Segue o comboio",
      texto: () => [
        "O mapa inclina-se e vai com o comboio. A linha azul é o caminho que ainda lhe falta.",
        "Toca outra vez para parar de seguir.",
      ],
      antes() {
        seguiu = false;
      },
      alvo: () => {
        const el = $('#details-panel [data-details-action="follow"]');
        return visivel(el) ? { el, passa: true, folga: 6 } : null;
      },
      feito: () => seguiu,
      depoisDeFeito: 1400,
    },
    {
      id: "estacao",
      titulo: "Toca numa estação",
      texto: () => [
        "Vês as próximas partidas para cada lado. Toca num comboio da lista para o abrires no mesmo painel; “Partidas” volta atrás.",
        "A estrela, por baixo do X, guarda a estação nos favoritos.",
      ],
      antes() {
        fecharPaineis();
        estacaoEscolhida = estacaoPerto();
        // Perto o suficiente para a estação ser um alvo fácil.
        if (map && estacaoEscolhida) {
          map.stop();
          map.easeTo({
            center: [estacaoEscolhida.lng, estacaoEscolhida.lat],
            zoom: Math.max(map.getZoom(), 11.5),
            bearing: 0,
            pitch: 0,
            offset: [0, telemovel() ? -window.innerHeight * 0.08 : 0],
            duration: 600,
          });
        }
      },
      alvo: () => {
        const r = rectEstacao();
        return r ? { rect: r, passa: true, movel: true } : null;
      },
      feito: () => aberto("MapaStation"),
      seguinte() {
        if (estacaoEscolhida && window.MapaStation) {
          const abrir = () => window.MapaStation.open(estacaoEscolhida);
          // Foi o tour que a abriu: não conta como estação aberta.
          if (window.LTEvento) window.LTEvento.de(null, abrir);
          else abrir();
          abertosPeloTour = true;
        }
      },
      depoisDeFeito: 1800,
    },
    {
      id: "avisos",
      titulo: () => (temAvisos() ? "Avisos e legenda" : "Legenda"),
      texto: () =>
        temAvisos()
          ? [
              "O botão dos avisos diz o que se passa na linha.",
              "No “i” está o que cada cor quer dizer, e podes rever este tour.",
            ]
          : [
              "No “i” está o que cada cor quer dizer, e podes rever este tour quando quiseres.",
            ],
      alvo: () => {
        const info = $(".lt-info-btn");
        const av = document.getElementById("btn-alerts");
        const rs = [info]
          .concat(temAvisos() ? [av] : [])
          .filter(visivel)
          .map((e) => e.getBoundingClientRect());
        // Avisos à esquerda e "i" à direita: um recorte para cada um ficava
        // maior que o ecrã; fica o do "i" e o dos avisos por cima.
        if (rs.length === 2) return { rects: rs, passa: false, folga: 6 };
        return rs[0] ? { rect: rs[0], passa: false, folga: 6 } : null;
      },
    },
    {
      id: "definicoes",
      titulo: "Tudo isto nas Definições",
      texto: () => [
        "No menu, em <b>Definições</b>, separador <b>Mapa</b>, mudas o que aparece no mapa, o Perto de mim e vês os favoritos. A página de abertura e o tema estão em <b>Geral</b>.",
      ],
      html: true,
      antes: fecharPaineis,
      alvo: () => {
        const el = document.getElementById("menu-trigger");
        return visivel(el) ? { el, passa: false, folga: 4 } : null;
      },
      escolha: {
        ler: () => ({ abrir: pref("lt_abertura") === "mapa" }),
        html: (e) =>
          linha(
            "abrir",
            "Abrir a app no mapa",
            e.abrir,
            "",
            "Quando tocas no ícone da app instalada.",
          ) +
          '<button type="button" class="ltt-a" data-ltt="defs">Abrir as Definições</button>',
        clique(k, e) {
          if (k === "abrir") e.abrir = !e.abrir;
        },
        aplicar(e) {
          const a = pref("lt_abertura");
          if (e.abrir && a !== "mapa") definir("lt_abertura", "mapa");
          else if (!e.abrir && a === "mapa") definir("lt_abertura", null);
        },
      },
    },
  ];
  function temAvisos() {
    const av = document.getElementById("btn-alerts");
    return !!av && !av.classList.contains("lt-hidden") && visivel(av);
  }

  function fecharPaineis() {
    for (const n of [
      "MapaDetails",
      "MapaStation",
      "GtfsHorarios",
      "MapaCM",
      "MapaInfo",
    ]) {
      if (aberto(n)) {
        try {
          window[n].close();
        } catch (_) {}
      }
    }
    if (aberto("MapaPerto")) window.MapaPerto.close();
  }

  // ── DOM do tour ──
  function montar() {
    estilos();
    raiz = document.createElement("div");
    raiz.className = "ltt";
    raiz.innerHTML = `<div class="ltt-hole is-vazio"></div>`;
    hole = raiz.firstElementChild;
    blks = [0, 1, 2, 3, 4].map(() => {
      const b = document.createElement("div");
      b.className = "ltt-blk";
      // Fora do recorte não se mexe no mapa; um toque mostra a bolha.
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (bub)
          bub.querySelector(".is-p") && bub.querySelector(".is-p").focus();
      });
      b.addEventListener("click", (e) => e.stopPropagation());
      b.addEventListener("wheel", (e) => e.preventDefault(), {
        passive: false,
      });
      raiz.appendChild(b);
      return b;
    });
    bub = document.createElement("div");
    bub.className = "ltt-bub";
    bub.setAttribute("role", "dialog");
    bub.setAttribute("aria-modal", "true");
    bub.setAttribute("aria-live", "polite");
    raiz.appendChild(bub);
    document.body.appendChild(raiz);
    bub.addEventListener("click", (e) => {
      const k = e.target.closest("[data-ltt-k]");
      const p = PASSOS[i];
      if (k && p && p.escolha && escolha) {
        const chave = k.getAttribute("data-ltt-k");
        p.escolha.clique(chave, escolha);
        redesenhar(chave);
        return;
      }
      const b = e.target.closest("[data-ltt]");
      if (!b) return;
      const a = b.getAttribute("data-ltt");
      if (a === "sair") parar("saltado");
      else if (a === "seguinte") seguinte();
      else if (a === "guardar") responder(true);
      else if (a === "ignorar") responder(false);
      else if (a === "defs") {
        // Guarda o que estiver escolhido, termina e abre o separador Mapa.
        responder(true);
        setTimeout(() => {
          if (window.LTMenu && window.LTMenu.abrirDefinicoes)
            window.LTMenu.abrirDefinicoes("mapa");
        }, 250);
      }
    });
    document.addEventListener("keydown", onTecla, true);
    document.addEventListener("click", onCliqueCaptura, true);
  }
  function desmontar() {
    cancelAnimationFrame(raf);
    clearInterval(vigia);
    clearTimeout(avancar);
    document.removeEventListener("keydown", onTecla, true);
    document.removeEventListener("click", onCliqueCaptura, true);
    if (raiz) raiz.remove();
    raiz = hole = bub = null;
    blks = [];
  }
  function onTecla(e) {
    if (!ativo) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      parar("saltado");
      return;
    }
    // Foco preso na bolha.
    if (e.key === "Tab" && bub) {
      const f = [...bub.querySelectorAll("button")];
      if (!f.length) return;
      const k = f.indexOf(document.activeElement);
      e.preventDefault();
      const n = e.shiftKey
        ? k <= 0
          ? f.length - 1
          : k - 1
        : (k + 1) % f.length;
      f[n].focus();
    }
  }
  // O botão de seguir no passo 3 (o painel trata do resto).
  function onCliqueCaptura(e) {
    if (!ativo || !PASSOS[i] || PASSOS[i].id !== "seguir") return;
    if (e.target.closest && e.target.closest('[data-details-action="follow"]'))
      setTimeout(() => (seguiu = true), 300);
  }

  // ── Posições ──
  function colocar() {
    if (!ativo || !raiz) return;
    const p = PASSOS[i];
    let a = null;
    try {
      a = p.alvo();
    } catch (_) {}
    const W = window.innerWidth;
    const H = window.innerHeight;
    let r = null;
    if (a) {
      const f = a.folga || 0;
      const base = a.rects
        ? juntar(a.rects)
        : a.rect || (a.el && a.el.getBoundingClientRect());
      if (a.rects && base && base.width > W * 0.6) {
        // Dois alvos longe um do outro: recorte no último (o "i").
        const u = a.rects[0];
        r = {
          left: u.left - f,
          top: u.top - f,
          width: u.width + 2 * f,
          height: u.height + 2 * f,
        };
      } else if (base)
        r = {
          left: base.left - f,
          top: base.top - f,
          width: base.width + 2 * f,
          height: base.height + 2 * f,
        };
    }
    // Recorte
    if (r) {
      hole.classList.remove("is-vazio");
      hole.classList.toggle("is-movel", !!a.movel);
      hole.style.left = r.left + "px";
      hole.style.top = r.top + "px";
      hole.style.width = r.width + "px";
      hole.style.height = r.height + "px";
      hole.style.borderRadius = Math.min(r.width, r.height) / 2 + "px";
    } else {
      hole.classList.add("is-vazio");
      hole.style.left = W / 2 + "px";
      hole.style.top = H / 2 + "px";
    }
    // Bloqueios: 4 à volta do recorte, e um por cima quando não se passa.
    const caixas = r
      ? [
          [0, 0, W, Math.max(0, r.top)],
          [0, r.top + r.height, W, Math.max(0, H - r.top - r.height)],
          [0, r.top, Math.max(0, r.left), r.height],
          [
            r.left + r.width,
            r.top,
            Math.max(0, W - r.left - r.width),
            r.height,
          ],
          a.passa ? null : [r.left, r.top, r.width, r.height],
        ]
      : [[0, 0, W, H], null, null, null, null];
    caixas.forEach((c, k) => {
      const b = blks[k];
      if (!c) {
        b.style.display = "none";
        return;
      }
      b.style.display = "block";
      b.style.left = c[0] + "px";
      b.style.top = c[1] + "px";
      b.style.width = c[2] + "px";
      b.style.height = c[3] + "px";
    });
    // Bolha: no telemóvel por cima ou por baixo do alvo (nunca em cima do
    // painel); no computador, à esquerda de um alvo à direita.
    const bw = bub.offsetWidth;
    const bh = bub.offsetHeight;
    const m = 12;
    let x;
    let y;
    const noPainel =
      a && a.el && a.el.closest && a.el.closest("#details-panel");
    if (r && noPainel && !telemovel()) {
      // Alvo dentro do painel do computador (à direita): a bolha fica ao lado
      // do painel, sem o tapar.
      x = noPainel.getBoundingClientRect().left - bw - 16;
      y = r.top + r.height / 2 - bh / 2;
    } else if (!r) {
      x = (W - bw) / 2;
      y = telemovel() ? H - bh - Math.max(24, H * 0.12) : (H - bh) / 2;
    } else if (!telemovel() && r.left + r.width / 2 > W * 0.6) {
      x = r.left - bw - 18;
      y = r.top + r.height / 2 - bh / 2;
      if (x < m) {
        x = Math.min(Math.max(m, r.left + r.width / 2 - bw / 2), W - bw - m);
        y = r.top + r.height + 16;
      }
    } else {
      x = r.left + r.width / 2 - bw / 2;
      const cy = r.top + r.height / 2;
      y = cy > H * 0.5 ? r.top - bh - 16 : r.top + r.height + 16;
    }
    // O painel aberto no telemóvel (passo 3): a bolha fica por cima dele.
    if (telemovel() && p.id === "seguir") {
      const pn = document.getElementById("details-panel");
      const top = pn ? pn.getBoundingClientRect().top : H;
      y = Math.min(y, top - bh - 12);
    }
    x = Math.min(Math.max(m, x), W - bw - m);
    y = Math.min(Math.max(m + 56, y), H - bh - m);
    bub.style.left = Math.round(x) + "px";
    bub.style.top = Math.round(y) + "px";
  }
  function ciclo() {
    colocar();
    raf = requestAnimationFrame(ciclo);
  }

  function texto(p) {
    const t = typeof p.titulo === "function" ? p.titulo() : p.titulo;
    let fr = p.texto();
    if (ecraPequeno()) fr = fr.slice(0, 1);
    const ps = fr
      .map((f) => `<p class="ltt-p">${p.html ? f : esc(f)}</p>`)
      .join("");
    const ult = i === PASSOS.length - 1;
    const botoes =
      p.escolha && escolha
        ? `<button type="button" class="ltt-b" data-ltt="ignorar">Ignorar</button>
          <button type="button" class="ltt-b is-p" data-ltt="guardar">${ult ? "Guardar e terminar" : "Guardar"}</button>`
        : `<button type="button" class="ltt-b is-p" data-ltt="seguinte">${ult ? "Terminar" : "Seguinte"}</button>`;
    return `
      <div class="ltt-cab">
        <p class="ltt-k">Tour do mapa · ${i + 1} de ${PASSOS.length}</p>
        <button type="button" class="ltt-x" data-ltt="sair" aria-label="Sair do tour">${SVG_X}</button>
      </div>
      <h2 class="ltt-t" id="ltt-t">${esc(t)}</h2>
      ${ps}
      ${p.escolha && escolha ? p.escolha.html(escolha) : ""}
      <div class="ltt-pe">${botoes}</div>`;
  }

  // Depois de um toque numa escolha: a bolha volta a desenhar-se e o foco
  // fica no mesmo controlo.
  function redesenhar(chave) {
    const p = PASSOS[i];
    if (!bub || !p) return;
    const top = bub.scrollTop;
    bub.innerHTML = texto(p);
    bub.scrollTop = top;
    const el =
      chave && bub.querySelector(`[data-ltt-k="${CSS.escape(chave)}"]`);
    if (el) el.focus({ preventScroll: true });
  }

  // Guardar ou Ignorar num passo de escolha.
  function responder(guardar) {
    const p = PASSOS[i];
    if (!p) return;
    if (guardar && p.escolha && escolha) {
      try {
        p.escolha.aplicar(escolha);
      } catch (e) {
        console.warn("[MapaTour]", p.id, e);
      }
    }
    evento("tour_escolha_responder", {
      passo: p.id,
      resposta: guardar ? "guardar" : "ignorar",
    });
    mostrar(i + 1);
  }

  function mostrar(n) {
    clearInterval(vigia);
    clearTimeout(avancar);
    // Passos que não fazem sentido agora (o 3 sem comboio aberto).
    while (n < PASSOS.length && PASSOS[n].saltar && PASSOS[n].saltar()) n++;
    if (n >= PASSOS.length) return parar("fim");
    i = n;
    const p = PASSOS[i];
    try {
      if (p.antes) p.antes();
    } catch (e) {
      console.warn("[MapaTour]", p.id, e);
    }
    escolha = null;
    if (p.escolha) {
      try {
        escolha = p.escolha.ler();
      } catch (e) {
        console.warn("[MapaTour]", p.id, e);
      }
    }
    bub.innerHTML = texto(p);
    bub.setAttribute("aria-labelledby", "ltt-t");
    bub.classList.remove("ltt-entra");
    void bub.offsetWidth;
    bub.classList.add("ltt-entra");
    gravar({ passo: i });
    evento("tour_passo_ver", { passo: p.id });
    const prim = bub.querySelector(".is-p");
    if (prim) prim.focus({ preventScroll: true });
    // O gesto feito pela pessoa avança sozinho.
    if (p.feito)
      vigia = setInterval(() => {
        let ok = false;
        try {
          ok = p.feito();
        } catch (_) {}
        if (!ok) return;
        clearInterval(vigia);
        avancar = setTimeout(() => mostrar(i + 1), p.depoisDeFeito || 700);
      }, 250);
  }

  function seguinte() {
    const p = PASSOS[i];
    let ja = false;
    try {
      ja = p.feito ? p.feito() : false;
    } catch (_) {}
    if (!ja && p.seguinte) {
      try {
        p.seguinte();
      } catch (_) {}
      // Deixa o painel abrir antes do passo seguinte apontar para ele.
      clearInterval(vigia);
      clearTimeout(avancar);
      avancar = setTimeout(() => mostrar(i + 1), 650);
      return;
    }
    mostrar(i + 1);
  }

  function iniciar(opts) {
    if (ativo) return;
    fecharConvite();
    fecharDica();
    if (
      window.MapaAlerts &&
      window.MapaAlerts.isMaintenance &&
      window.MapaAlerts.isMaintenance()
    )
      return;
    ativo = true;
    abertosPeloTour = false;
    montar();
    evento("tour_iniciar", { revisao: !!(opts && opts.rever) });
    mostrar(0);
    ciclo();
  }

  function parar(como) {
    if (!ativo) return;
    ativo = false;
    gravar({ feito: como === "fim" ? "fim" : "saltado", passo: i });
    evento(como === "fim" ? "tour_concluir" : "tour_saltar");
    desmontar();
    // O que o tour abriu fecha; o que a pessoa abriu também (fica o mapa
    // limpo, como no início).
    if (como === "fim" || abertosPeloTour) fecharPaineis();
  }

  // ─── CONVITE (primeira visita) ───────────────────────────────────────
  let convite = null;
  function fecharConvite() {
    if (convite) convite.remove();
    convite = null;
  }
  function mostrarConvite() {
    estilos();
    convite = document.createElement("div");
    convite.className = "ltt-bub ltt-entra";
    convite.setAttribute("role", "dialog");
    convite.setAttribute("aria-labelledby", "ltt-c-t");
    convite.innerHTML = `
      <p class="ltt-k ltt-k-c">Tour do mapa · 8 passos</p>
      <h2 class="ltt-t" id="ltt-c-t">Primeira vez no mapa?</h2>
      <p class="ltt-p">Em cerca de um minuto mostramos-te como seguir os comboios da Fertagus e escolhes o que queres ver no mapa.</p>
      <div class="ltt-pe">
        <button type="button" class="ltt-b" data-c="nao">Agora não</button>
        <button type="button" class="ltt-b is-p" data-c="sim">Ver como funciona</button>
      </div>`;
    document.body.appendChild(convite);
    const W = window.innerWidth;
    const H = window.innerHeight;
    convite.style.left = Math.round((W - convite.offsetWidth) / 2) + "px";
    convite.style.top =
      Math.round(
        H - convite.offsetHeight - Math.max(24, H * (telemovel() ? 0.1 : 0.08)),
      ) + "px";
    convite.addEventListener("click", (e) => {
      const b = e.target.closest("[data-c]");
      if (!b) return;
      if (b.getAttribute("data-c") === "sim") iniciar();
      else {
        gravar({ feito: "recusado" });
        evento("tour_recusar");
        fecharConvite();
      }
    });
    evento("tour_convidar");
  }

  // Quem já usa o mapa (escolheu camadas ou tem favoritos) não recebe o
  // convite; fica com as dicas e o "Ver o tour" na legenda. O "mapview" é
  // gravado sozinho com as camadas por omissão (Metro, MTS e CP): só conta
  // se alguma tiver sido desligada.
  function jaUsaOMapa() {
    try {
      const mv = localStorage.getItem("mapview");
      if (mv != null) {
        const on = mv.split(",");
        if (!["ml", "mts", "cp"].every((g) => on.includes(g))) return true;
      }
      if (localStorage.getItem("lt_cm_modo") != null) return true;
      for (const k of ["cm_saved_stops", "lt_saved_stations"]) {
        const v = JSON.parse(localStorage.getItem(k) || "[]");
        if (Array.isArray(v) && v.length) return true;
      }
    } catch (_) {}
    return false;
  }
  function podeConvidar() {
    const e = ler();
    if (e.feito) return false;
    if (window.location.hash.length > 1 || window.location.search.length > 1)
      return false;
    if (jaUsaOMapa()) return false;
    if (
      window.MapaAlerts &&
      window.MapaAlerts.isMaintenance &&
      window.MapaAlerts.isMaintenance()
    )
      return false;
    if (offline() || navigator.onLine === false) return false;
    if (algumPainel()) return false;
    if (document.hidden) return false;
    return true;
  }

  // ═══════════════════════════════════════════════════════════════════
  //  DICAS
  // ═══════════════════════════════════════════════════════════════════
  const TEXTOS = {
    seguir: [
      "O mapa vai contigo",
      "A linha azul é o caminho que ainda falta. Toca no mesmo botão para parar.",
    ],
    rodar: ["Mapa rodado", "Toca na bússola para o pôr a direito e a norte."],
    partidas: [
      "Voltar às partidas",
      "Toca aqui para voltares à lista da estação.",
    ],
    ligacoes: [
      "Ligações nesta estação",
      "Os outros operadores que te ajudam a chegar aqui ou a seguir viagem.",
    ],
    operador: [
      "Horários de outro operador",
      "Para chegares à Fertagus ou continuares depois dela. Toca numa partida para ver o percurso.",
    ],
    cm_paragem: [
      "Paragem da Carris Metropolitana",
      "Toca numa partida para ver o percurso. Se o autocarro já vai a caminho, aparece no mapa.",
    ],
    cm_percurso: [
      "Percurso do autocarro",
      "As setas mostram o sentido. Podes mexer no mapa com o painel em baixo.",
    ],
    favorito: [
      "Guardar nos favoritos",
      "A estrela guarda esta paragem. Os favoritos ficam sempre à vista no mapa.",
    ],
    offline: [
      "Sem rede",
      "Os comboios aparecem pelo horário, não pela posição real, até a rede voltar.",
    ],
    partilha: ["Partilhado", "Quem abrir o link vê este comboio no mapa."],
  };
  let dicaEl = null;
  let dicaT = 0;
  function fecharDica() {
    clearTimeout(dicaT);
    if (dicaEl) dicaEl.remove();
    dicaEl = null;
    document.removeEventListener("pointerdown", foraDaDica, true);
  }
  function foraDaDica(e) {
    if (dicaEl && !dicaEl.contains(e.target)) fecharDica();
  }
  function dica(id, ancora) {
    if (ativo || convite || dicaEl) return false;
    const e = ler();
    if (e.dicas.includes(id)) return false;
    gravar({ dicas: e.dicas.concat(id) });
    evento("dica_ver", { dica: id });
    estilos();
    const [t, p] = TEXTOS[id];
    dicaEl = document.createElement("div");
    dicaEl.className = "ltt-dica ltt-entra";
    dicaEl.setAttribute("role", "status");
    dicaEl.innerHTML = `<b>${esc(t)}</b>${esc(p)}<button type="button" class="ltt-ok">Percebi</button>`;
    document.body.appendChild(dicaEl);
    dicaEl.querySelector(".ltt-ok").addEventListener("click", fecharDica);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const w = dicaEl.offsetWidth;
    const h = dicaEl.offsetHeight;
    let x = (W - w) / 2;
    let y = H - h - 96;
    const r = ancora && visivel(ancora) ? ancora.getBoundingClientRect() : null;
    if (r) {
      x = r.left + r.width / 2 - w / 2;
      y = r.top + r.height / 2 > H / 2 ? r.top - h - 12 : r.bottom + 12;
    }
    dicaEl.style.left =
      Math.round(Math.min(Math.max(12, x), W - w - 12)) + "px";
    dicaEl.style.top = Math.round(Math.min(Math.max(68, y), H - h - 12)) + "px";
    dicaT = setTimeout(fecharDica, 7000);
    setTimeout(
      () => document.addEventListener("pointerdown", foraDaDica, true),
      0,
    );
    return true;
  }

  // O que está no painel diz que dica dar (uma por vez, por esta ordem).
  let painelT = 0;
  function verPainel() {
    clearTimeout(painelT);
    painelT = setTimeout(() => {
      if (ativo) return;
      const pn = document.getElementById("details-panel");
      if (!pn || pn.dataset.state === "closed") return;
      const voltar = $('[data-details-action="voltar"]', pn);
      if (voltar && dica("partidas", voltar)) return;
      if (aberto("MapaCM")) {
        if (pn.hasAttribute("data-cm-percurso")) {
          if (dica("cm_percurso", $(".dp-header", pn))) return;
        } else if (dica("cm_paragem", $("[data-cm-arrivals]", pn))) return;
      }
      if (aberto("GtfsHorarios") && dica("operador", $(".dp-header", pn)))
        return;
      if (aberto("MapaStation")) {
        const l = $("[data-lts-ligs]", pn);
        if (l && dica("ligacoes", l)) return;
      }
      const s = $(".lt-fav-btn", pn);
      if (
        s &&
        visivel(s) &&
        (aberto("MapaStation") || aberto("GtfsHorarios") || aberto("MapaCM"))
      )
        dica("favorito", s);
    }, 900);
  }

  function ligarDicas() {
    const pn = document.getElementById("details-panel");
    if (pn)
      new MutationObserver(verPainel).observe(pn, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-state", "data-cm-percurso"],
      });
    document.addEventListener(
      "click",
      (e) => {
        if (ativo || !e.target.closest) return;
        if (e.target.closest('[data-details-action="follow"]'))
          setTimeout(() => {
            const b = $('#details-panel [data-details-action="follow"]');
            if (
              b &&
              window.MapaRender &&
              window.MapaRender.isFollowModeActive
            ) {
              const ms = window.MapaRender.getMarkers();
              for (const id of ms.keys())
                if (window.MapaRender.isFollowModeActive(id))
                  return dica("seguir", b);
            }
          }, 900);
        else if (e.target.closest('[data-details-action="share"]'))
          setTimeout(
            () => dica("partilha", $("#details-panel .dp-header")),
            1500,
          );
      },
      true,
    );
    if (map)
      for (const ev of ["rotateend", "pitchend"])
        map.on(ev, (e) => {
          if (ativo || !e.originalEvent) return;
          if (Math.abs(map.getBearing()) < 5 && map.getPitch() < 10) return;
          setTimeout(() => {
            const c = $(".maplibregl-ctrl-compass");
            if (visivel(c)) dica("rodar", c);
          }, 400);
        });
    setInterval(() => {
      if (!document.hidden && offline()) dica("offline", null);
    }, 20000);
  }

  // ─── ARRANQUE ────────────────────────────────────────────────────────
  function arrancar() {
    // /mapa?tour=1 (o menu): começa já e limpa o URL.
    const q = new URLSearchParams(window.location.search);
    if (q.has("tour")) {
      q.delete("tour");
      const s = q.toString();
      history.replaceState(
        null,
        "",
        window.location.pathname + (s ? "?" + s : "") + window.location.hash,
      );
      setTimeout(() => iniciar({ rever: true }), 600);
    } else {
      // Depois do "Perto de mim" automático (se estiver ligado) ter a sua vez.
      setTimeout(() => {
        if (!ativo && podeConvidar()) mostrarConvite();
      }, 2500);
    }
    const ligar = () => ligarDicas();
    if (map) ligar();
    else if (window.MapaRender && window.MapaRender.quandoMapa)
      window.MapaRender.quandoMapa((m) => {
        map = m;
        ligar();
      });
  }
  if (window.LTArranque) window.LTArranque.depois(arrancar);
  else if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", arrancar, { once: true });
  else arrancar();

  window.MapaTour = {
    iniciar,
    parar: () => parar("saltado"),
    ativo: () => ativo,
  };
})();
