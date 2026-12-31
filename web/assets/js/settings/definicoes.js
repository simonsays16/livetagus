/**
 * definicoes.js · LiveTagus
 * ─────────────────────────────────────────────────────────────────────────────
 * Interface das Definições: o painel "Definições ›" do menu (menu.js). Este
 * ficheiro só é pedido na primeira vez que alguém abre as Definições.
 *
 * Três separadores: Geral, Trajetos e Mapa. Tudo o que se muda aqui fica no
 * localStorage, com as MESMAS chaves que o resto da app já usa (theme,
 * smart_*, mapview, lt_geo_auto…), sempre através do window.LTDef (menu.js),
 * que avisa a página com o evento "lt:def". Cada módulo aplica a mudança na
 * página onde está: o tema muda logo, o mapa mostra/esconde operadores, a app
 * volta a aplicar o horário inteligente.
 *
 * Guarda ao tocar, sem botão "Guardar" — exceto o horário inteligente (vários
 * campos, confirma no fim) e as ações que apagam dados (pedem confirmação).
 *
 * API: window.LTDefinicoes.render(host, { tab: "geral"|"trajetos"|"mapa" })
 */

(function () {
  "use strict";
  if (window.LTDefinicoes) return;

  // ─── PREFERÊNCIAS ──────────────────────────────────────────────────────
  const LT = window.LTDef;
  function get(k, p) {
    if (LT) return LT.get(k, p);
    try {
      const v = localStorage.getItem(k);
      return v == null ? (p === undefined ? null : p) : v;
    } catch (_) {
      return p === undefined ? null : p;
    }
  }
  function set(k, v) {
    if (LT) return LT.set(k, v);
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, String(v));
    } catch (_) {}
  }
  function evento(nome, dados) {
    window.LTEvento?.(nome, dados);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(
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
  }

  const LINK_ESTATISTICAS =
    "https://dashboard.simpleanalytics.com/livetagus.pt";

  // Chaves que "Repor definições" volta ao valor por omissão (apagando-as).
  // A escolha das estatísticas fica de fora: repor não deve voltar a ligar
  // algo que a pessoa desligou por privacidade.
  const CHAVES_DEFINICOES = [
    "theme",
    "lt_abertura",
    "lt_leve",
    "lt_occ_off",
    "mapview",
    "mapview_known",
    "lt_cm_modo",
    "lt_geo_auto",
    "lt_near_open",
    "lt_near_range",
    "lt_near_station",
    "smart_enabled",
    "smart_same_stations",
    "smart_lisboa_org",
    "smart_lisboa_dest",
    "smart_lisboa_from",
    "smart_lisboa_to",
    "smart_margem_org",
    "smart_margem_dest",
    "smart_margem_from",
    "smart_margem_to",
  ];

  // ─── ESTAÇÕES (ordem da linha, de Setúbal a Roma-Areeiro) ──────────────
  // O sentido Lisboa vai para a frente nesta lista; o sentido Margem, para
  // trás. É a mesma ordem do FERTAGUS_STATIONS da app.
  const LINHA = (
    window.LTEstacoes && window.LTEstacoes.LISTA
      ? window.LTEstacoes.LISTA.slice().reverse()
      : []
  ).map((s) => ({ key: s.key, name: s.name }));
  const idx = (k) => LINHA.findIndex((s) => s.key === k);
  const nomeDe = (k) => {
    const s = LINHA.find((x) => x.key === k);
    return s ? s.name : k || "—";
  };

  // ─── HORÁRIO INTELIGENTE ───────────────────────────────────────────────
  // As mesmas regras do app-settings.js (_isSmartConfigured /
  // _detectSmartTab): o dia operacional vai das 05:00 às 02:00.
  function smartTemDados() {
    return (
      idx(get("smart_lisboa_org")) >= 0 &&
      idx(get("smart_lisboa_dest")) >= 0 &&
      idx(get("smart_margem_org")) >= 0 &&
      idx(get("smart_margem_dest")) >= 0 &&
      !!get("smart_lisboa_from") &&
      !!get("smart_margem_from")
    );
  }
  function smartLigado() {
    return get("smart_enabled") === "true" && smartTemDados();
  }
  function minutos(str) {
    if (!str) return null;
    const [h, m] = String(str).split(":").map(Number);
    if (!isFinite(h)) return null;
    let v = h * 60 + (m || 0);
    if (v < 300) v += 1440;
    return v;
  }
  function sentidoAgora() {
    if (!smartLigado()) return null;
    const d = new Date();
    let agora = d.getHours() * 60 + d.getMinutes();
    if (agora < 300) agora += 1440;
    const dentro = (de, ate) => {
      const a = minutos(de);
      if (a === null) return false;
      const b = minutos(ate);
      return b === null ? agora >= a : agora >= a && agora < b;
    };
    const lf = get("smart_lisboa_from", "");
    const mf = get("smart_margem_from", "");
    const l = dentro(lf, get("smart_lisboa_to", ""));
    const m = dentro(mf, get("smart_margem_to", ""));
    if (l && !m) return "lisboa";
    if (m && !l) return "margem";
    if (l && m) return lf > mf ? "lisboa" : "margem";
    return null;
  }

  // Horas: das 05:00 às 02:00, de 30 em 30 minutos.
  const HORAS = (function () {
    const out = [];
    for (let h = 5; h <= 23; h++) out.push(pad(h) + ":00", pad(h) + ":30");
    out.push("00:00", "00:30", "01:00", "01:30", "02:00");
    return out;
    function pad(n) {
      return String(n).padStart(2, "0");
    }
  })();

  // ─── PERTO DE MIM ──────────────────────────────────────────────────────
  // Os mesmos raios do mapa-perto.js.
  const RAIOS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000];
  const RAIO_PADRAO = 500;
  // Distância a uma estação Fertagus para o mapa a abrir no arranque (o
  // mesmo valor do mapa-perto.js, ESTACAO_RAIO).
  const RAIO_ESTACAO = 250;
  function fmtRaio(m) {
    return m < 1000 ? `${m} m` : `${String(m / 1000).replace(".", ",")} km`;
  }

  // ─── CAMADAS DO MAPA ───────────────────────────────────────────────────
  // As do botão do olho (mapa-metro-lisboa.js / mapa-cp.js). A CP só se
  // regista quando o mapa carrega, por isso a lista é fixa aqui; os nomes e
  // as cores são os mesmos do MapaView.
  const CAMADAS = [
    { g: "ml", nome: "Metro de Lisboa", cor: "#e2231a" },
    { g: "mts", nome: "Metro Sul do Tejo", cor: "#15397F" },
    { g: "cp", nome: "CP (Comboios de Portugal)", cor: "#388344" },
  ];
  function camadasVisiveis() {
    if (window.MapaView && typeof window.MapaView.getVisible === "function") {
      try {
        return window.MapaView.getVisible();
      } catch (_) {}
    }
    const raw = get("mapview");
    const conhecidas = new Set(
      String(get("mapview_known", ""))
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    if (raw == null) return new Set(CAMADAS.map((c) => c.g));
    const lista = new Set(
      raw
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    // A CP liga-se por omissão na primeira vez que o mapa a conhece.
    if (!conhecidas.has("cp")) lista.add("cp");
    return lista;
  }
  function mudarCamada(g, on) {
    if (window.MapaView && typeof window.MapaView.set === "function") {
      try {
        window.MapaView.set(g, on);
        return;
      } catch (_) {}
    }
    // Fora do mapa: escreve como o MapaView escreveria.
    const vis = camadasVisiveis();
    if (on) vis.add(g);
    else vis.delete(g);
    const conhecidas = new Set(
      String(get("mapview_known", ""))
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    conhecidas.add("cp"); // a escolha passa a valer também para a CP
    set("mapview_known", Array.from(conhecidas).join(","));
    set(
      "mapview",
      CAMADAS.map((c) => c.g)
        .filter((x) => vis.has(x))
        .join(","),
    );
  }

  // ─── PARAGENS DA CARRIS METROPOLITANA NO MAPA ──────────────────────────
  // As mesmas do menu do olho (mapa-cm.js, lt_cm_modo): "estacoes" e "perto"
  // juntam-se; "todas" já inclui as outras duas e desliga-as; sem nenhuma,
  // voltam as das estações. O raio de "perto" é só para o mapa. Gravado pelo
  // LTDef: o mapa aberto aplica logo (evento "lt:def").
  const KEY_CM = "lt_cm_modo";
  const RAIOS_CM = [500, 1000, 2000];
  function modoCM() {
    try {
      const v = JSON.parse(get(KEY_CM, "null"));
      if (v && typeof v === "object") {
        const raio = RAIOS_CM.includes(v.raio) ? v.raio : 1000;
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
  function mudarModoCM(k, raio) {
    const m = modoCM();
    if (k === "todas") {
      m.todas = !m.todas;
      if (m.todas) m.estacoes = m.perto = false;
      else if (!m.perto) m.estacoes = true;
    } else if (k === "estacoes" || k === "perto") {
      m[k] = !m[k];
      if (m[k]) m.todas = false;
    }
    if (raio) m.raio = raio;
    set(KEY_CM, JSON.stringify(m));
  }

  // ─── ESTILOS ───────────────────────────────────────────────────────────
  // Vivem dentro do #menu-overlay: usam as cores do menu (--ltm-*).
  // Swiss, como as páginas novas: texto em caixa normal (sem etiquetas
  // minúsculas espaçadas), grupos marcados por uma régua de 2 px, controlos
  // quadrados, o escolhido a preto (branco no escuro) e o azul só para o
  // separador aberto, o "ligado" e o foco.
  function injectStyles() {
    if (document.getElementById("ltd-styles")) return;
    const css = `
#menu-overlay{--ltm-bg:#fff;--ltd-accent:#2563eb;--ltd-danger:#dc2626}
html.dark #menu-overlay{--ltm-bg:#09090b;--ltd-accent:#3b82f6;--ltd-danger:#f87171}
.ltd{padding-bottom:2rem}
.ltd :focus-visible{outline:2px solid var(--ltd-accent);outline-offset:2px}
.ltd-tabs{display:flex;gap:1.75rem;border-bottom:1px solid var(--ltm-line);margin-bottom:.25rem}
.ltd-tab{position:relative;padding:.85rem 0 .8rem;background:none;border:0;cursor:pointer;font-family:inherit;font-size:16px;font-weight:600;letter-spacing:-.01em;color:var(--ltm-mute);transition:color .2s ease}
.ltd-tab:hover{color:var(--ltm-ink)}
.ltd-tab[aria-selected="true"]{color:var(--ltm-ink)}
.ltd-tab[aria-selected="true"]::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:3px;background:var(--ltd-accent)}
.ltd-group{display:flex;align-items:center;gap:.75rem;margin:2.5rem 0 0;padding-top:.7rem;border-top:2px solid var(--ltm-ink);font-size:20px;font-weight:650;letter-spacing:-.01em;color:var(--ltm-ink)}
.ltd-group:first-child{margin-top:1.75rem}
.ltd-row{display:flex;align-items:center;gap:1rem;padding:1rem 0;border-bottom:1px solid var(--ltm-line)}
.ltd-row.is-col{flex-direction:column;align-items:stretch;gap:.8rem}
.ltd-row[hidden]{display:none}
.ltd-txt{flex:1;min-width:0}
.ltd-name{font-size:16px;font-weight:600;line-height:1.3;letter-spacing:-.01em;color:var(--ltm-ink)}
.ltd-desc{margin-top:.3rem;font-size:14px;line-height:1.5;color:var(--ltm-mute)}
.ltd-desc a,.ltd-a{color:var(--ltm-ink);font-weight:600;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;background:none;border:0;padding:0;font:inherit;cursor:pointer}
.ltd-desc strong{color:var(--ltm-soft);font-weight:600}
.ltd-hint{margin-top:.4rem;font-size:14px;line-height:1.45;color:var(--ltm-mute)}
.ltd-warn{margin-top:.5rem;font-size:14px;line-height:1.45;color:#b45309}
html.dark .ltd-warn{color:#fbbf24}
.ltd-sw{position:relative;flex-shrink:0;width:46px;height:26px;border-radius:0;border:1.5px solid var(--ltm-ink);padding:0;background:transparent;cursor:pointer;transition:background .2s ease,border-color .2s ease}
.ltd-sw::after{content:"";position:absolute;top:3px;left:3px;width:17px;height:17px;background:var(--ltm-ink);transition:transform .2s ease,background .2s ease}
.ltd-sw[aria-checked="true"]{background:var(--ltd-accent);border-color:var(--ltd-accent)}
.ltd-sw[aria-checked="true"]::after{transform:translateX(20px);background:#fff}
.ltd-sw:disabled{opacity:.35;cursor:not-allowed}
.ltd-seg{display:flex}
.ltd-seg button{flex:1;min-width:0;min-height:42px;padding:0 .5rem;border:1px solid var(--ltm-ink);border-radius:0;background:none;cursor:pointer;font-family:inherit;font-size:16px;font-weight:600;letter-spacing:0;color:var(--ltm-ink);transition:background .15s ease,color .15s ease;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ltd-seg button + button{margin-left:-1px}
.ltd-seg button:hover{color:var(--ltd-accent)}
.ltd-seg button[aria-pressed="true"],.ltd-seg .theme-btn.font-bold{background:var(--ltm-ink);color:var(--ltm-bg)}
.ltd-seg button:disabled{opacity:.35;cursor:not-allowed}
.ltd-btns{display:flex;flex-wrap:wrap;gap:.5rem}
.ltd-btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:44px;padding:0 1.1rem;border:1.5px solid var(--ltm-ink);border-radius:0;background:none;cursor:pointer;font-family:inherit;font-size:16px;font-weight:600;letter-spacing:0;color:var(--ltm-ink);text-decoration:none;transition:background .15s ease,color .15s ease,border-color .15s ease}
.ltd-btn:hover{background:var(--ltm-ink);color:var(--ltm-bg)}
.ltd-btn.is-solid{background:var(--ltm-ink);border-color:var(--ltm-ink);color:var(--ltm-bg)}
.ltd-btn.is-solid:hover{background:var(--ltd-accent);border-color:var(--ltd-accent);color:#fff}
.ltd-btn.is-danger{color:var(--ltd-danger);border-color:var(--ltd-danger)}
.ltd-btn.is-danger:hover{background:var(--ltd-danger);color:#fff}
.ltd-btn.is-danger.is-solid{background:#dc2626;border-color:#dc2626;color:#fff}
.ltd-btn:disabled{opacity:.4;cursor:not-allowed}
.ltd-btn:disabled:hover{background:none;color:var(--ltm-ink)}
.ltd-btn[hidden]{display:none}
.ltd-btn svg{width:14px;height:14px}
.ltd-out{min-height:1.1em;margin-top:.5rem;font-size:14px;line-height:1.4;color:var(--ltm-mute)}
.ltd-out:empty{display:none}
.ltd-ver{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;color:var(--ltm-mute)}
.ltd-sel{width:100%;min-height:44px;padding:0 .75rem;border:1.5px solid var(--ltm-ink);border-radius:0;background:transparent;color:var(--ltm-ink);font-family:inherit;font-size:16px;font-weight:500}
html.dark .ltd-sel{color-scheme:dark}
.ltd-sel.is-short{width:auto;min-width:7.5rem}
.ltd-grid{display:grid;grid-template-columns:1fr 1fr;gap:.9rem .6rem}
.ltd-field{display:flex;flex-direction:column;gap:.35rem;min-width:0}
.ltd-label{font-size:14px;font-weight:600;color:var(--ltm-mute)}
.ltd-usos{margin:0;border-top:1px solid var(--ltm-ink)}
.ltd-usos > div{padding:.75rem 0;border-bottom:1px solid var(--ltm-line)}
.ltd-usos dt{font-size:14px;font-weight:600;color:var(--ltm-ink)}
.ltd-usos dd{margin:.2rem 0 0;font-size:14px;line-height:1.5;color:var(--ltm-mute)}
.ltd-card{padding:.8rem 0 1rem;border-top:1px solid var(--ltm-ink)}
.ltd-card + .ltd-card{margin-top:.6rem}
.ltd-card-top{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.35rem}
.ltd-card-k{font-size:14px;font-weight:600;color:var(--ltm-mute)}
.ltd-card-t{font-size:20px;font-weight:700;letter-spacing:-.03em;color:var(--ltm-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ltd-card-s{margin-top:.2rem;font-size:14px;color:var(--ltm-mute)}
.ltd-now{display:inline-flex;align-items:center;gap:.4rem;font-size:14px;font-weight:600;color:var(--ltd-accent)}
.ltd-now::before{content:"";width:7px;height:7px;border-radius:999px;background:currentColor}
.ltd-state{display:inline-flex;align-items:center;gap:.4rem;font-size:14px;font-weight:600;letter-spacing:0;color:var(--ltm-mute)}
.ltd-state.is-on{color:#059669}
html.dark .ltd-state.is-on{color:#34d399}
.ltd-state::before{content:"";width:7px;height:7px;border-radius:999px;background:currentColor}
.ltd-dot{display:inline-block;width:9px;height:9px;border-radius:999px;margin-right:.5rem;vertical-align:middle}
.ltd-fixed{font-size:14px;font-weight:600;color:var(--ltm-mute);flex-shrink:0}
.ltd-link{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1rem 0;border-bottom:1px solid var(--ltm-line);text-decoration:none;color:inherit}
.ltd-link:hover .ltd-name{color:var(--ltd-accent)}
.ltd-link svg{width:16px;height:16px;flex-shrink:0;color:var(--ltm-ink)}
.ltd-confirm{margin-top:.25rem;padding:.9rem 0 0;border-top:3px solid var(--ltd-danger)}
.ltd-confirm p{font-size:16px;line-height:1.5;color:var(--ltm-ink)}
.ltd-confirm ul{margin:.5rem 0 0 1rem;padding:0;list-style:disc;font-size:14px;line-height:1.6;color:var(--ltm-soft)}
.ltd-confirm .ltd-btns{margin-top:.9rem}
.ltd-sep{height:1px;background:var(--ltm-line);margin:.25rem 0}
@media (max-width:359.98px){.ltd-tabs{gap:1.1rem}.ltd-tab{font-size:14px}.ltd-seg button{font-size:14px}.ltd-grid{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.ltd-sw,.ltd-sw::after,.ltd-seg button,.ltd-tab,.ltd-btn{transition:none}}
html.lt-leve .ltd-sw,html.lt-leve .ltd-sw::after,html.lt-leve .ltd-seg button,html.lt-leve .ltd-btn{transition:none}`;
    const tag = document.createElement("style");
    tag.id = "ltd-styles";
    tag.textContent = css;
    document.head.appendChild(tag);
  }

  // ─── PEÇAS DE INTERFACE ────────────────────────────────────────────────
  let uid = 0;
  function linhaSwitch(o) {
    const id = "ltd-" + ++uid;
    return `
      <div class="ltd-row"${o.attrs || ""}>
        <div class="ltd-txt">
          <p class="ltd-name" id="${id}-n">${o.nome}</p>
          ${o.desc ? `<p class="ltd-desc" id="${id}-d">${o.desc}</p>` : ""}
          ${o.extra || ""}
        </div>
        <button type="button" class="ltd-sw" role="switch" aria-checked="${o.on ? "true" : "false"}"
          aria-labelledby="${id}-n"${o.desc ? ` aria-describedby="${id}-d"` : ""}
          data-ltd="${o.acao}"${o.dados || ""}${o.disabled ? " disabled" : ""}></button>
      </div>`;
  }
  function seg(acao, opcoes, atual, rotulo) {
    return `<div class="ltd-seg" role="group" aria-label="${esc(rotulo)}">${opcoes
      .map(
        (o) =>
          `<button type="button" data-ltd="${acao}" data-v="${o.v}" aria-pressed="${o.v === atual ? "true" : "false"}"${o.disabled ? " disabled" : ""}>${o.t}</button>`,
      )
      .join("")}</div>`;
  }
  const SVG_SETA =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
  const SVG_FORA =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';

  // ─── ESTADO DA INTERFACE ───────────────────────────────────────────────
  let host = null;
  let tab = "geral";
  let confirmar = null; // null | "repor" | "apagar"
  let form = null; // horário inteligente em edição (ou null)
  const saidas = {}; // mensagens curtas por zona (versão, etc.)

  // ═══ SEPARADOR GERAL ═══════════════════════════════════════════════════
  function painelGeral() {
    const tema = get("theme", "system");
    const abertura = get("lt_abertura", "app");
    const abrEstacoes = abertura === "estacoes" || abertura === "estacao-hi";
    const leveExplicito = get("lt_leve");
    const leveOn =
      typeof window.modoLeveAtivo === "function"
        ? window.modoLeveAtivo()
        : leveExplicito === "1";
    const statsOn = get("lt_stats_off") !== "1";
    const smartOk = smartLigado();

    const temaBtns = [
      ["light", "Claro"],
      ["dark", "Escuro"],
      ["system", "Auto"],
    ]
      .map(
        ([m, t]) =>
          `<button type="button" class="theme-btn${m === tema ? " font-bold" : ""}" data-mode="${m}" aria-pressed="${m === tema ? "true" : "false"}">${t}</button>`,
      )
      .join("");

    let html = `
      <p class="ltd-group">Aparência</p>
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Tema</p>
          <p class="ltd-desc">Automático segue o claro ou escuro do sistema. Também está no fundo do menu.</p>
        </div>
        <div class="ltd-seg" role="group" aria-label="Tema">${temaBtns}</div>
      </div>
      ${linhaSwitch({
        nome: "Modo leve",
        desc: "Sem desfoques nem animações contínuas. Ajuda em telemóveis mais lentos.",
        extra:
          leveExplicito == null && leveOn
            ? `<p class="ltd-hint">Ligado automaticamente: o sistema pede menos movimento.</p>`
            : "",
        on: leveOn,
        acao: "leve",
      })}

      <p class="ltd-group">Arranque</p>
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Página de abertura</p>
          <p class="ltd-desc">Onde a app abre quando tocas no ícone da app instalada. Links e endereços escritos abrem sempre onde pediram.</p>
        </div>
        ${seg(
          "abertura",
          [
            { v: "app", t: "Trajetos" },
            { v: "mapa", t: "Mapa" },
            { v: "estacoes", t: "Estações" },
          ],
          abrEstacoes ? "estacoes" : abertura === "mapa" ? "mapa" : "app",
          "Página de abertura",
        )}
        ${
          abrEstacoes
            ? `${seg(
                "abertura-est",
                [
                  { v: "estacoes", t: "Lista" },
                  {
                    v: "estacao-hi",
                    t: "Da tua viagem",
                    disabled: !smartOk,
                  },
                ],
                abertura === "estacao-hi" && smartOk
                  ? "estacao-hi"
                  : "estacoes",
                "Que página das estações",
              )}
              <p class="ltd-hint">${
                smartOk
                  ? "Da tua viagem: abre a estação de partida que o horário inteligente escolhe para essa hora (fora das tuas horas, abre a lista)."
                  : `Para abrir a estação da tua viagem, configura o <button type="button" class="ltd-a" data-ltd="ir-trajetos">horário inteligente</button>.`
              }</p>`
            : ""
        }
      </div>

      <p class="ltd-group">Privacidade</p>
      ${linhaSwitch({
        nome: "Estatísticas anónimas",
        desc: `Contam visitas e toques, sem cookies e sem dados pessoais (Simple Analytics). <a href="${LINK_ESTATISTICAS}" target="_blank" rel="noopener noreferrer" data-ltd="ver-estatisticas">Ver as estatísticas</a>`,
        extra: statsOn
          ? `<p class="ltd-hint">Ao desligar, é enviado um último evento anónimo a indicar que as estatísticas foram desativadas.</p>`
          : `<p class="ltd-hint">Desligadas neste dispositivo.</p>`,
        on: statsOn,
        acao: "estatisticas",
      })}

      <p class="ltd-group">App</p>
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Versão</p>
          <p class="ltd-desc"><span class="ltd-ver" data-ltd-versao>${esc(versaoAtual || "a verificar…")}</span></p>
        </div>
        <div class="ltd-btns">
          <button type="button" class="ltd-btn" data-ltd="atualizar">Procurar atualização</button>
          <button type="button" class="ltd-btn" data-lt-install hidden>Instalar app</button>
        </div>
        <p class="ltd-out" data-ltd-out="versao" role="status" aria-live="polite">${esc(saidas.versao || "")}</p>
      </div>

      <p class="ltd-group">Dados</p>`;

    if (confirmar === "repor") {
      html += `
      <div class="ltd-confirm" role="alertdialog" aria-labelledby="ltd-c-t">
        <p id="ltd-c-t"><strong>Repor as definições?</strong> Tudo o que está nestas três páginas volta ao valor de origem: tema, página de abertura, modo leve, operadores do mapa, Perto de mim e horário inteligente.</p>
        <p class="ltd-hint">Ficam as paragens e estações guardadas, a última viagem, os tempos do Sudoku e a escolha das estatísticas.</p>
        <div class="ltd-btns">
          <button type="button" class="ltd-btn" data-ltd="cancelar">Cancelar</button>
          <button type="button" class="ltd-btn is-danger is-solid" data-ltd="repor-sim">Repor</button>
        </div>
      </div>`;
    } else if (confirmar === "apagar") {
      const perdas = oQueSePerde();
      const offline = navigator.onLine === false;
      html += `
      <div class="ltd-confirm" role="alertdialog" aria-labelledby="ltd-c-t">
        <p id="ltd-c-t"><strong>Apagar todos os dados da LiveTagus neste dispositivo?</strong> A app recomeça como na primeira visita. Não dá para desfazer.</p>
        ${perdas.length ? `<ul>${perdas.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
        <p class="ltd-hint">A autorização de localização e a app instalada são do navegador e do sistema: não lhes toca.</p>
        ${offline ? `<p class="ltd-warn">Estás sem ligação. Para apagar tudo, a app precisa de se voltar a descarregar: tenta quando tiveres rede.</p>` : ""}
        <div class="ltd-btns">
          <button type="button" class="ltd-btn" data-ltd="cancelar">Cancelar</button>
          <button type="button" class="ltd-btn is-danger is-solid" data-ltd="apagar-sim"${offline ? " disabled" : ""}>Apagar tudo</button>
        </div>
      </div>`;
    } else {
      html += `
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Repor definições</p>
          <p class="ltd-desc">Volta tudo o que está aqui ao valor de origem. Não apaga paragens nem estações guardadas.</p>
        </div>
        <div class="ltd-btns"><button type="button" class="ltd-btn" data-ltd="repor">Repor definições</button></div>
      </div>
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Apagar todos os dados</p>
          <p class="ltd-desc">Definições, paragens e estações guardadas, última viagem, tempos do Sudoku e a cópia offline da app.</p>
        </div>
        <div class="ltd-btns"><button type="button" class="ltd-btn is-danger" data-ltd="apagar">Apagar tudo</button></div>
      </div>`;
    }
    return html;
  }

  function contarLista(chave) {
    try {
      const v = JSON.parse(get(chave, "[]"));
      return Array.isArray(v) ? v.length : 0;
    } catch (_) {
      return 0;
    }
  }
  function oQueSePerde() {
    const out = [];
    const p = contarLista("cm_saved_stops");
    const e = contarLista("lt_saved_stations");
    if (p)
      out.push(`${p} ${p === 1 ? "paragem guardada" : "paragens guardadas"}`);
    if (e)
      out.push(`${e} ${e === 1 ? "estação guardada" : "estações guardadas"}`);
    if (smartTemDados()) out.push("O horário inteligente");
    let sudoku = 0;
    try {
      for (let i = 0; i < localStorage.length; i++)
        if (String(localStorage.key(i)).indexOf("sudoku-best-") === 0) sudoku++;
    } catch (_) {}
    if (sudoku) out.push("Os melhores tempos do Sudoku");
    out.push("Todas as outras definições e a cópia offline da app");
    return out;
  }

  // Versão: a mesma que o menu mostra (GLOBAL_VERSION do sw.js).
  let versaoAtual = null;
  function lerVersao() {
    const el = document.getElementById("menu-version-display");
    const m = el && /v\.[\w.]+/.exec(el.textContent || "");
    if (m) versaoAtual = "LiveTagus " + m[0];
    if (versaoAtual) return Promise.resolve(versaoAtual);
    return fetch("/sw.js")
      .then((r) => (r.ok ? r.text() : ""))
      .then((t) => {
        const mm = /GLOBAL_VERSION\s*=\s*["']livetagus-(v\.[^"']+)["']/.exec(t);
        versaoAtual = mm ? "LiveTagus " + mm[1] : "LiveTagus";
        return versaoAtual;
      })
      .catch(() => (versaoAtual = "LiveTagus"));
  }

  function saida(zona, texto) {
    saidas[zona] = texto;
    if (!host) return;
    const el = host.querySelector(`[data-ltd-out="${zona}"]`);
    if (el) el.textContent = texto;
  }

  async function procurarAtualizacao(btn) {
    if (!("serviceWorker" in navigator)) {
      saida(
        "versao",
        "Este navegador não instala atualizações em segundo plano.",
      );
      return;
    }
    if (navigator.onLine === false) {
      saida("versao", "Sem ligação. Tenta outra vez quando tiveres rede.");
      return;
    }
    if (btn) btn.disabled = true;
    saida("versao", "A procurar…");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        saida("versao", "Já tens a versão mais recente.");
        if (btn) btn.disabled = false;
        return;
      }
      await reg.update();
      const nova = reg.installing || reg.waiting;
      if (!nova) {
        saida("versao", "Já tens a versão mais recente.");
        if (btn) btn.disabled = false;
        return;
      }
      evento("definicoes_app_atualizar");
      saida("versao", "Há uma versão nova. A atualizar…");
      // O sw.js faz skipWaiting + clients.claim: a página passa a ser
      // controlada pela versão nova e recarrega-se.
      let feito = false;
      const recarregar = () => {
        if (feito) return;
        feito = true;
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", recarregar, {
        once: true,
      });
      setTimeout(recarregar, 15000);
    } catch (_) {
      saida("versao", "Não foi possível procurar agora. Tenta outra vez.");
      if (btn) btn.disabled = false;
    }
  }

  function aplicarTema(modo) {
    if (typeof window.setTheme === "function") window.setTheme(modo);
    else set("theme", modo);
  }

  function reporDefinicoes() {
    CHAVES_DEFINICOES.forEach((k) => set(k, null));
    aplicarTema("system");
    // No mapa, o MapaView guarda o estado em memória: volta às de origem.
    if (window.MapaView && typeof window.MapaView.set === "function") {
      try {
        CAMADAS.forEach((c) => window.MapaView.set(c.g, true));
      } catch (_) {}
    }
    evento("definicoes_repor");
  }

  async function apagarTudo() {
    evento("definicoes_dados_apagar");
    try {
      localStorage.clear();
    } catch (_) {}
    try {
      sessionStorage.clear();
    } catch (_) {}
    try {
      if (window.caches && caches.keys) {
        const ks = await caches.keys();
        await Promise.all(ks.map((k) => caches.delete(k)));
      }
    } catch (_) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch (_) {}
    window.location.reload();
  }

  function mudarEstatisticas(on) {
    if (on) {
      set("lt_stats_off", null);
      if (window.LTEstatisticas && window.LTEstatisticas.ligar)
        window.LTEstatisticas.ligar();
      return;
    }
    // O último evento sai antes de desligar; o sa_event fica mudo pouco
    // depois, para dar tempo ao pedido.
    evento("estatisticas_desligar");
    set("lt_stats_off", "1");
    setTimeout(() => {
      window.sa_event = function () {};
    }, 1500);
  }

  // ═══ SEPARADOR TRAJETOS ════════════════════════════════════════════════
  function cartaoSentido(chaveSentido, rotulo, agora) {
    const org = get(`smart_${chaveSentido}_org`);
    const dest = get(`smart_${chaveSentido}_dest`);
    const de = get(`smart_${chaveSentido}_from`, "");
    const ate = get(`smart_${chaveSentido}_to`, "");
    return `
      <div class="ltd-card">
        <div class="ltd-card-top">
          <span class="ltd-card-k">${rotulo}</span>
          ${agora ? '<span class="ltd-now">Agora</span>' : ""}
        </div>
        <p class="ltd-card-t">${esc(nomeDe(org))} → ${esc(nomeDe(dest))}</p>
        <p class="ltd-card-s">${de ? (ate ? `Das ${esc(de)} às ${esc(ate)}` : `A partir das ${esc(de)}`) : "Sem hora"}</p>
      </div>`;
  }

  // Onde o horário inteligente conta. Só o que a app faz mesmo: Trajetos
  // (app-init.js), Seguir viagem (viagem.js), pesquisas (planear-searchbar.js)
  // e a abertura na estação (arranque.js).
  function ondeSeUsa() {
    const usos = [
      [
        "Trajetos",
        "Abrem no sentido certo para a hora, já com a tua partida e o teu destino.",
      ],
      [
        "Seguir viagem",
        "Ao seguires um comboio nesse sentido, a entrada e a saída ficam logo marcadas. A estação de onde abriste o comboio conta primeiro, e podes trocar.",
      ],
      [
        "Pesquisa de viagens",
        "As tuas estações aparecem no topo da lista, na app, nos Horários e no Início.",
      ],
      [
        "Abrir a app numa estação",
        `Em <button type="button" class="ltd-a" data-ltd="ir-geral">Geral</button>, com as estações como página de abertura, "Da tua viagem" abre a tua partida dessa hora.`,
      ],
    ];
    return `
      <div class="ltd-row is-col">
        <p class="ltd-name">Onde é usado</p>
        <dl class="ltd-usos">${usos
          .map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`)
          .join("")}</dl>
        <p class="ltd-hint">Fora das tuas horas, os Trajetos abrem no último sentido que usaste. Fica tudo só neste dispositivo.</p>
      </div>`;
  }

  function painelTrajetos() {
    let html = `<p class="ltd-group">Horário inteligente</p>`;
    if (form) {
      html += formularioHorario();
    } else if (smartTemDados()) {
      const ligado = smartLigado();
      const agora = ligado ? sentidoAgora() : null;
      html += `
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">As tuas viagens de ida e de volta <span class="ltd-state${ligado ? " is-on" : ""}" style="margin-left:.4rem">${ligado ? "Ligado" : "Desligado"}</span></p>
          <p class="ltd-desc">A partir das horas que escolheste, a app abre sozinha no sentido Lisboa ou no sentido Margem.</p>
        </div>
        <div>
          ${cartaoSentido("lisboa", "Sentido Lisboa", agora === "lisboa")}
          ${cartaoSentido("margem", "Sentido Margem", agora === "margem")}
        </div>
        <div class="ltd-btns">
          <button type="button" class="ltd-btn" data-ltd="hi-editar">Editar</button>
          ${
            ligado
              ? '<button type="button" class="ltd-btn" data-ltd="hi-desligar">Desligar</button>'
              : '<button type="button" class="ltd-btn is-solid" data-ltd="hi-ligar">Ligar</button>'
          }
        </div>
        ${ligado ? "" : '<p class="ltd-hint">Desligado, as estações e horas ficam guardadas para quando voltares a ligar.</p>'}
      </div>`;
    } else {
      html += `
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">As tuas viagens de ida e de volta</p>
          <p class="ltd-desc">Dizes uma vez as tuas estações e as horas a que costumas ir e voltar. A partir daí a app já sabe para onde vais: de manhã, por exemplo, Corroios → Entrecampos; à tarde, o contrário.</p>
        </div>
        <div class="ltd-btns"><button type="button" class="ltd-btn is-solid" data-ltd="hi-configurar">Configurar</button></div>
      </div>`;
    }
    if (!form) html += ondeSeUsa();

    html += `<p class="ltd-group">Lista de comboios</p>
      ${linhaSwitch({
        nome: "Sugerir comboios menos cheios",
        desc: "Numa pesquisa no sentido Lisboa, avisa quando o comboio vai muito cheio e mostra o mais próximo com lugar.",
        // A mesma lista do SUGGEST_ORIGINS do app-occupancy.js.
        extra:
          '<p class="ltd-hint">Só a partir de Foros de Amora, Corroios, Pragal, Campolide e Sete Rios: são as estações onde os comboios para Lisboa costumam ir cheios.</p>',
        on: get("lt_occ_off") !== "1",
        acao: "ocupacao",
      })}`;
    return html;
  }

  // ── Formulário do horário inteligente ──────────────────────────────────
  function novoFormulario() {
    let lOrg = get("smart_lisboa_org");
    let lDest = get("smart_lisboa_dest");
    // Primeira vez: parte da última viagem escolhida nos Trajetos.
    if (!(idx(lOrg) >= 0 && idx(lDest) > idx(lOrg))) {
      const a = get("ft_org");
      const b = get("ft_dst");
      if (idx(a) >= 0 && idx(b) >= 0 && a !== b) {
        lOrg = idx(a) < idx(b) ? a : b;
        lDest = idx(a) < idx(b) ? b : a;
      } else {
        lOrg = "corroios";
        lDest = "roma_areeiro";
      }
    }
    const f = {
      same: get("smart_same_stations") !== "false",
      lOrg: lOrg,
      lDest: lDest,
      mOrg: get("smart_margem_org"),
      mDest: get("smart_margem_dest"),
      lFrom: get("smart_lisboa_from") || "07:00",
      lTo: get("smart_lisboa_to") || "",
      mFrom: get("smart_margem_from") || "16:00",
      mTo: get("smart_margem_to") || "",
    };
    validarFormulario(f);
    return f;
  }

  // As mesmas regras do assistente antigo: no sentido Lisboa o destino vem
  // depois da partida (na ordem Setúbal → Roma-Areeiro); no sentido Margem,
  // antes. Com "as mesmas", a volta é a ida ao contrário.
  function validarFormulario(f) {
    if (idx(f.lOrg) < 0 || idx(f.lOrg) >= LINHA.length - 1) f.lOrg = "corroios";
    if (idx(f.lDest) <= idx(f.lOrg)) f.lDest = LINHA[idx(f.lOrg) + 1].key;
    if (f.same) {
      f.mOrg = f.lDest;
      f.mDest = f.lOrg;
    } else {
      if (idx(f.mOrg) < 1) f.mOrg = "roma_areeiro";
      if (idx(f.mDest) < 0 || idx(f.mDest) >= idx(f.mOrg))
        f.mDest = LINHA[idx(f.mOrg) - 1].key;
    }
    if (HORAS.indexOf(f.lFrom) < 0) f.lFrom = "07:00";
    if (HORAS.indexOf(f.mFrom) < 0) f.mFrom = "16:00";
    if (f.lTo && HORAS.indexOf(f.lTo) < 0) f.lTo = "";
    if (f.mTo && HORAS.indexOf(f.mTo) < 0) f.mTo = "";
  }

  function opcoes(lista, atual) {
    return lista
      .map(
        (s) =>
          `<option value="${s.key}"${s.key === atual ? " selected" : ""}>${esc(s.name)}</option>`,
      )
      .join("");
  }
  function opcoesHora(atual, vazio) {
    return (
      (vazio ? `<option value="">${vazio}</option>` : "") +
      HORAS.map(
        (h) =>
          `<option value="${h}"${h === atual ? " selected" : ""}>${h}</option>`,
      ).join("")
    );
  }

  function formularioHorario() {
    const f = form;
    const i = idx(f.lOrg);
    const lisbOrg = LINHA.slice(0, -1);
    const lisbDest = LINHA.slice(i + 1);
    const margOrg = LINHA.slice(1).reverse();
    const margDest = LINHA.slice(0, Math.max(0, idx(f.mOrg))).reverse();
    return `
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Sentido Lisboa</p>
        </div>
        <div class="ltd-grid">
          <label class="ltd-field"><span class="ltd-label">Partida</span>
            <select class="ltd-sel" data-ltd-f="lOrg">${opcoes(lisbOrg, f.lOrg)}</select></label>
          <label class="ltd-field"><span class="ltd-label">Destino</span>
            <select class="ltd-sel" data-ltd-f="lDest">${opcoes(lisbDest, f.lDest)}</select></label>
          <label class="ltd-field"><span class="ltd-label">A partir das</span>
            <select class="ltd-sel" data-ltd-f="lFrom">${opcoesHora(f.lFrom)}</select></label>
          <label class="ltd-field"><span class="ltd-label">Até às</span>
            <select class="ltd-sel" data-ltd-f="lTo">${opcoesHora(f.lTo, "Sem limite")}</select></label>
        </div>
      </div>
      ${linhaSwitch({
        nome: "Volta com as mesmas estações",
        desc: f.same
          ? `${esc(nomeDe(f.mOrg))} → ${esc(nomeDe(f.mDest))}`
          : "Escolhe abaixo as estações do sentido Margem.",
        on: f.same,
        acao: "hi-mesmas",
      })}
      <div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Sentido Margem</p>
        </div>
        <div class="ltd-grid">
          ${
            f.same
              ? ""
              : `<label class="ltd-field"><span class="ltd-label">Partida</span>
            <select class="ltd-sel" data-ltd-f="mOrg">${opcoes(margOrg, f.mOrg)}</select></label>
          <label class="ltd-field"><span class="ltd-label">Destino</span>
            <select class="ltd-sel" data-ltd-f="mDest">${opcoes(margDest, f.mDest)}</select></label>`
          }
          <label class="ltd-field"><span class="ltd-label">A partir das</span>
            <select class="ltd-sel" data-ltd-f="mFrom">${opcoesHora(f.mFrom)}</select></label>
          <label class="ltd-field"><span class="ltd-label">Até às</span>
            <select class="ltd-sel" data-ltd-f="mTo">${opcoesHora(f.mTo, "Sem limite")}</select></label>
        </div>
        <p class="ltd-hint">"Até às" é opcional. Entre a meia-noite e as 02:00 conta como o mesmo dia de serviço.</p>
      </div>
      <div class="ltd-row is-col" style="border-bottom:0">
        <div class="ltd-btns">
          <button type="button" class="ltd-btn" data-ltd="hi-cancelar">Cancelar</button>
          <button type="button" class="ltd-btn is-solid" data-ltd="hi-guardar">Guardar e ligar</button>
        </div>
      </div>`;
  }

  function guardarHorario() {
    const f = form;
    validarFormulario(f);
    // Para as estatísticas: se é a primeira configuração, nunca o que tem.
    const primeira = !get("smart_lisboa_org");
    set("smart_same_stations", f.same ? "true" : "false");
    set("smart_lisboa_org", f.lOrg);
    set("smart_lisboa_dest", f.lDest);
    set("smart_margem_org", f.mOrg);
    set("smart_margem_dest", f.mDest);
    set("smart_lisboa_from", f.lFrom);
    set("smart_lisboa_to", f.lTo || "");
    set("smart_margem_from", f.mFrom);
    set("smart_margem_to", f.mTo || "");
    // Por último: é a mudança que os Trajetos usam para voltar a aplicar.
    set("smart_enabled", "true");
    evento("inteligente_configurar", { primeira });
    form = null;
  }

  // ═══ SEPARADOR MAPA ════════════════════════════════════════════════════
  function painelMapa() {
    const vis = camadasVisiveis();
    const auto = get("lt_geo_auto") === "1";
    const abrirLista = get("lt_near_open") !== "0";
    const abrirEstacao = get("lt_near_station") === "1";
    const raio = parseInt(get("lt_near_range", ""), 10);
    const raioAtual = RAIOS.indexOf(raio) >= 0 ? raio : RAIO_PADRAO;
    const cm = modoCM();
    const favs =
      contarLista("cm_saved_stops") + contarLista("lt_saved_stations");

    let html = `
      <p class="ltd-group">Mostrar no mapa</p>
      <p class="ltd-hint">Os outros operadores ajudam-te a chegar à Fertagus e a seguir viagem depois dela.</p>
      <div class="ltd-row">
        <div class="ltd-txt"><p class="ltd-name"><span class="ltd-dot" style="background:#1d4ed8"></span>Fertagus</p></div>
        <span class="ltd-fixed">Sempre</span>
      </div>
      ${CAMADAS.map((c) =>
        linhaSwitch({
          nome: `<span class="ltd-dot" style="background:${c.cor}"></span>${esc(c.nome)}`,
          on: vis.has(c.g),
          acao: "camada",
          dados: ` data-g="${c.g}"`,
        }),
      ).join("")}

      <p class="ltd-group">Paragens da Carris Metropolitana</p>
      ${linhaSwitch({
        nome: "Junto às estações",
        desc: "As paragens junto às estações da Fertagus.",
        on: cm.estacoes,
        acao: "cm-modo",
        dados: ' data-k="estacoes"',
      })}
      ${linhaSwitch({
        nome: "Perto de mim",
        desc: "Todas as que estão num raio à tua volta. A localização fica no dispositivo.",
        on: cm.perto,
        acao: "cm-modo",
        dados: ' data-k="perto"',
      })}
      ${
        cm.perto && !cm.todas
          ? `<div class="ltd-row is-col">
        <div class="ltd-txt">
          <p class="ltd-name">Raio no mapa</p>
          <p class="ltd-desc">Só para as paragens no mapa. O da lista Perto de mim é o de baixo.</p>
        </div>
        ${seg(
          "cm-raio",
          RAIOS_CM.map((r) => ({ v: String(r), t: fmtRaio(r) })),
          String(cm.raio),
          "Raio no mapa",
        )}
      </div>`
          : ""
      }
      ${linhaSwitch({
        nome: "Todas",
        desc: "Todas as paragens da Carris Metropolitana. Descarrega a lista completa.",
        on: cm.todas,
        acao: "cm-modo",
        dados: ' data-k="todas"',
      })}
      <p class="ltd-hint">Aparecem a partir do zoom 13. Também se escolhem no olho do mapa.</p>

      <p class="ltd-group">Perto de mim</p>
      ${linhaSwitch({
        nome: "Localizar ao abrir o mapa",
        desc: "O mapa pede a tua posição e aproxima-se da tua zona. A localização fica só neste dispositivo: não é enviada nem guardada.",
        extra: '<p class="ltd-warn" data-ltd-geo hidden></p>',
        on: auto,
        acao: "geo-auto",
      })}
      ${linhaSwitch({
        nome: "Abrir a lista Perto de mim",
        desc: auto
          ? "Depois de localizar, abre logo a lista das paragens à volta."
          : "Liga primeiro “Localizar ao abrir o mapa”.",
        on: auto && abrirLista,
        disabled: !auto,
        acao: "geo-lista",
      })}
      ${linhaSwitch({
        nome: "Abrir a estação onde estou",
        desc: auto
          ? `Se estiveres a menos de ${RAIO_ESTACAO} m de uma estação Fertagus, o mapa abre essa estação em vez da lista.`
          : "Liga primeiro \u201cLocalizar ao abrir o mapa\u201d.",
        extra: auto
          ? '<p class="ltd-hint">Com o GPS impreciso (dentro de edifícios, por exemplo) fica a lista, para não abrir a estação errada.</p>'
          : "",
        on: auto && abrirEstacao,
        disabled: !auto,
        acao: "geo-estacao",
      })}
      <div class="ltd-row">
        <div class="ltd-txt">
          <p class="ltd-name" id="ltd-raio-n">Raio por omissão</p>
          <p class="ltd-desc">Distância da lista quando a abres. Também se muda no próprio painel.</p>
        </div>
        <select class="ltd-sel is-short" data-ltd="raio" aria-labelledby="ltd-raio-n">${RAIOS.map(
          (r) =>
            `<option value="${r}"${r === raioAtual ? " selected" : ""}>${fmtRaio(r)}</option>`,
        ).join("")}</select>
      </div>

      <p class="ltd-group">Favoritos</p>
      <div class="ltd-row">
        <div class="ltd-txt">
          <p class="ltd-name">Paragens e estações</p>
          <p class="ltd-desc">Guardam-se com a estrela, por baixo do X, em qualquer paragem ou estação do mapa. Ficam sempre à vista no mapa e na pesquisa.</p>
        </div>
        <span class="ltd-fixed">${favs ? `${favs} ${favs === 1 ? "guardada" : "guardadas"}` : "Nenhuma"}</span>
      </div>

      <p class="ltd-group">Ajuda</p>
      <a class="ltd-link" href="/mapa?tour=1" data-ltd="tour">
        <span class="ltd-txt">
          <span class="ltd-name" style="display:block">Tour do mapa</span>
          <span class="ltd-desc" style="display:block">Como funciona o mapa, e estas opções outra vez.</span>
        </span>
        ${SVG_SETA}
      </a>`;
    return html;
  }

  // Autorização de localização recusada no navegador: dizer como a repor
  // (o JavaScript não a consegue pedir outra vez nem retirar).
  function verificarPermissaoGeo() {
    if (!host || !navigator.permissions || !navigator.permissions.query) return;
    navigator.permissions
      .query({ name: "geolocation" })
      .then((st) => {
        const el = host && host.querySelector("[data-ltd-geo]");
        if (!el) return;
        if (st.state === "denied") {
          el.textContent =
            "O navegador tem a localização bloqueada para este site. Para a voltar a permitir, abre as definições do site no navegador.";
          el.hidden = false;
        } else el.hidden = true;
      })
      .catch(() => {});
  }

  // ═══ DESENHO E EVENTOS ═════════════════════════════════════════════════
  const TABS = [
    ["geral", "Geral"],
    ["trajetos", "Trajetos"],
    ["mapa", "Mapa"],
  ];

  function desenhar() {
    if (!host) return;
    const pane = host.querySelector("[data-ltd-pane]");
    if (!pane) return;
    host.querySelectorAll(".ltd-tab").forEach((b) => {
      const on = b.getAttribute("data-tab") === tab;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    pane.setAttribute("aria-labelledby", "ltd-tab-" + tab);
    pane.innerHTML =
      tab === "trajetos"
        ? painelTrajetos()
        : tab === "mapa"
          ? painelMapa()
          : painelGeral();
    if (tab === "geral") {
      if (window.LTInstall && window.LTInstall.refresh)
        window.LTInstall.refresh();
      if (!versaoAtual)
        lerVersao().then((v) => {
          const el = host && host.querySelector("[data-ltd-versao]");
          if (el) el.textContent = v;
        });
    }
    if (tab === "mapa") verificarPermissaoGeo();
  }

  // Mantém o foco no controlo equivalente depois de redesenhar.
  function redesenharMantendoFoco(seletor) {
    desenhar();
    if (!seletor || !host) return;
    const el = host.querySelector(seletor);
    if (el)
      try {
        el.focus({ preventScroll: true });
      } catch (_) {}
  }

  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;

    const tabBtn = t.closest(".ltd-tab");
    if (tabBtn) {
      tab = tabBtn.getAttribute("data-tab");
      confirmar = null;
      desenhar();
      return;
    }

    // Os botões de tema (.theme-btn) são tratados pelo menu.js (setTheme),
    // que também os marca; aqui só se volta a desenhar a seguir.
    if (t.closest(".theme-btn")) {
      setTimeout(desenhar, 0);
      return;
    }

    const el = t.closest("[data-ltd]");
    if (!el || !host.contains(el)) return;
    const acao = el.getAttribute("data-ltd");
    const ligado = el.getAttribute("aria-checked") === "true";

    switch (acao) {
      case "ver-estatisticas":
        evento("estatisticas_abrir");
        return; // segue o link
      case "leve":
        set("lt_leve", ligado ? "0" : "1");
        return redesenharMantendoFoco('[data-ltd="leve"]');
      case "abertura": {
        const v = el.getAttribute("data-v");
        if (v === "estacoes") {
          const atual = get("lt_abertura", "app");
          if (atual !== "estacoes" && atual !== "estacao-hi")
            set("lt_abertura", "estacoes");
        } else set("lt_abertura", v === "app" ? null : v);
        return redesenharMantendoFoco(`[data-ltd="abertura"][data-v="${v}"]`);
      }
      case "abertura-est": {
        const v = el.getAttribute("data-v");
        set("lt_abertura", v);
        return redesenharMantendoFoco(
          `[data-ltd="abertura-est"][data-v="${v}"]`,
        );
      }
      case "ir-geral":
        tab = "geral";
        return desenhar();
      case "estatisticas":
        mudarEstatisticas(!ligado);
        return redesenharMantendoFoco('[data-ltd="estatisticas"]');
      case "atualizar":
        procurarAtualizacao(el);
        return;
      case "ir-trajetos":
        tab = "trajetos";
        return desenhar();
      case "estatisticas":
        mudarEstatisticas(!ligado);
        return redesenharMantendoFoco('[data-ltd="estatisticas"]');
      case "atualizar":
        procurarAtualizacao(el);
        return;
      case "repor":
      case "apagar":
        confirmar = acao;
        return redesenharMantendoFoco('[data-ltd="cancelar"]');
      case "cancelar":
        confirmar = null;
        return redesenharMantendoFoco('[data-ltd="repor"]');
      case "repor-sim":
        reporDefinicoes();
        confirmar = null;
        saida("versao", "");
        desenhar();
        return;
      case "apagar-sim":
        el.disabled = true;
        el.textContent = "A apagar…";
        apagarTudo();
        return;

      // Trajetos
      case "hi-configurar":
      case "hi-editar":
        form = novoFormulario();
        return redesenharMantendoFoco('[data-ltd-f="lOrg"]');
      case "hi-cancelar":
        form = null;
        return redesenharMantendoFoco(
          '[data-ltd="hi-editar"], [data-ltd="hi-configurar"]',
        );
      case "hi-guardar":
        guardarHorario();
        return redesenharMantendoFoco('[data-ltd="hi-editar"]');
      case "hi-desligar":
        // Só desliga: as estações e horas ficam para quando voltar a ligar.
        set("smart_enabled", "false");
        evento("inteligente_mudar", { ligado: false });
        return redesenharMantendoFoco('[data-ltd="hi-ligar"]');
      case "hi-ligar":
        set("smart_enabled", "true");
        evento("inteligente_mudar", { ligado: true });
        return redesenharMantendoFoco('[data-ltd="hi-desligar"]');
      case "hi-mesmas":
        form.same = !ligado;
        if (!form.same) {
          // Parte do inverso da ida, para não começar de uma escolha vazia.
          form.mOrg = form.lDest;
          form.mDest = form.lOrg;
        }
        validarFormulario(form);
        return redesenharMantendoFoco('[data-ltd="hi-mesmas"]');
      case "ocupacao":
        set("lt_occ_off", ligado ? "1" : null);
        return redesenharMantendoFoco('[data-ltd="ocupacao"]');

      // Mapa
      case "camada": {
        const g = el.getAttribute("data-g");
        mudarCamada(g, !ligado);
        return redesenharMantendoFoco(`[data-ltd="camada"][data-g="${g}"]`);
      }
      case "geo-auto":
        if (!ligado) {
          set("lt_geo_auto", "1");
          // Quem liga aqui leu o aviso de privacidade acima: o mapa já não
          // mostra o passo 1 e pede a posição ao abrir.
          set("lt_geo_intro", "1");
        } else set("lt_geo_auto", "0");
        return redesenharMantendoFoco('[data-ltd="geo-auto"]');
      case "geo-lista":
        set("lt_near_open", ligado ? "0" : null);
        return redesenharMantendoFoco('[data-ltd="geo-lista"]');
      case "geo-estacao":
        set("lt_near_station", ligado ? null : "1");
        return redesenharMantendoFoco('[data-ltd="geo-estacao"]');
      case "cm-modo": {
        const k = el.getAttribute("data-k");
        mudarModoCM(k);
        return redesenharMantendoFoco(`[data-ltd="cm-modo"][data-k="${k}"]`);
      }
      case "cm-raio": {
        const v = el.getAttribute("data-v");
        mudarModoCM(null, parseInt(v, 10));
        return redesenharMantendoFoco(`[data-ltd="cm-raio"][data-v="${v}"]`);
      }
      case "tour":
        evento("definicoes_tour_abrir");
        // Já no mapa: fecha o menu e começa aqui, sem recarregar a página.
        if (window.MapaTour && window.MapaTour.iniciar) {
          e.preventDefault();
          if (window.LTMenu) window.LTMenu.fechar();
          setTimeout(() => window.MapaTour.iniciar({ rever: true }), 350);
        }
        return; // fora do mapa, segue o link
    }
  }

  function onChange(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute("data-ltd") === "raio") {
      const r = parseInt(t.value, 10);
      set("lt_near_range", RAIOS.indexOf(r) >= 0 ? String(r) : null);
      return;
    }
    const campo = t.getAttribute("data-ltd-f");
    if (campo && form) {
      form[campo] = t.value;
      validarFormulario(form);
      // As listas de destino dependem da partida.
      if (campo === "lOrg" || campo === "mOrg" || campo === "lDest")
        redesenharMantendoFoco(`[data-ltd-f="${campo}"]`);
    }
  }

  function onKeydown(e) {
    // Separadores: setas esquerda/direita.
    const tabBtn = e.target && e.target.closest && e.target.closest(".ltd-tab");
    if (tabBtn && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      const i = TABS.findIndex(([k]) => k === tab);
      const n =
        (i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
      tab = TABS[n][0];
      confirmar = null;
      desenhar();
      const novo = host.querySelector(`.ltd-tab[data-tab="${tab}"]`);
      if (novo) novo.focus();
      return;
    }
    // Escape com uma confirmação ou o formulário abertos: fecha só isso
    // (sem isto, o menu.js fechava o menu inteiro).
    if (e.key === "Escape" && (confirmar || form)) {
      e.stopPropagation();
      confirmar = null;
      form = null;
      desenhar();
    }
  }

  // Mudanças feitas fora deste painel (outro separador, o olho do mapa…)
  // enquanto ele está aberto.
  if (LT)
    LT.on("*", (v, chave, d) => {
      if (!host || !host.isConnected || form) return;
      if (d && d.outroSeparador) desenhar();
    });

  function render(destino, opts) {
    if (!destino) return;
    injectStyles();
    host = destino;
    const pedido = opts && opts.tab;
    tab = TABS.some(([k]) => k === pedido) ? pedido : "geral";
    confirmar = null;
    form = null;
    saidas.versao = "";
    host.innerHTML = `
      <div class="ltd">
        <div class="ltd-tabs" role="tablist" aria-label="Secções das definições">
          ${TABS.map(
            ([k, t]) =>
              `<button type="button" class="ltd-tab" role="tab" id="ltd-tab-${k}" data-tab="${k}" aria-controls="ltd-pane">${t}</button>`,
          ).join("")}
        </div>
        <div id="ltd-pane" role="tabpanel" data-ltd-pane></div>
      </div>`;
    if (!host._ltd) {
      host._ltd = true;
      host.addEventListener("click", onClick);
      host.addEventListener("change", onChange);
      host.addEventListener("keydown", onKeydown);
    }
    desenhar();
  }

  window.LTDefinicoes = { render: render };
})();
