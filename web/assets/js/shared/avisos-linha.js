/* ============================================================================
 * avisos-linha.js  ·  LiveTagus
 * Faixa de avisos da linha da Fertagus, para qualquer página.
 *
 * <script src="/assets/js/shared/api-v2.js" defer></script>
 * <script src="/assets/js/shared/avisos-linha.js" defer></script>
 *
 * Pede o /v2/alerts (o mesmo do mapa e da app) e mostra os avisos e as
 * informações com "pf" no id (a chave no JSON, ex. "pf12"): avisos primeiro,
 * a laranja; informações depois, a azul. Sem nenhum, não aparece nada. Os
 * que têm datainicio/datafim só aparecem nesses dias.
 * Atualiza de 90 em 90 s com a página à vista.
 *
 * Opções, na <section id="avisos"> da página:
 * - data-av-todos       todos os avisos, não só os da linha ("pf");
 * - data-av-modo="mini" sempre encolhida (seta, ícone e título), sem crescer
 *                       nem encolher com o scroll. A altura dela fica em
 *                       --av-h (no <html>; 0px sem avisos), para a página
 *                       afastar o que está fixo por baixo.
 *   (app e páginas das estações)
 *
 * A faixa:
 * - fica fixa, colada por baixo do menu (a altura do menu vai para --nav-h);
 * - um aviso de cada vez: desliza-se para o lado ou usa-se ‹ › (a ‹ na ponta,
 *   antes do ícone);
 * - título e duas linhas de texto; com o scroll encolhe para ícone e
 *   título; em ecrãs até 360 px só o título;
 * - tocar num aviso abre um bottom sheet com o texto todo e o link.
 * Os links seguem o mapa (mapa-alerts.js): "link" com "textolink" (por
 * omissão "Ver") e os <a> da mensagem abrem num separador novo.
 *
 * Onde aparece: num <section id="avisos"> que a página tenha; senão, cria-o
 * logo antes do <main>. Essa secção fica no fluxo só a guardar o lugar da
 * faixa aberta (classe .lt-av; escondida com [hidden] quando não há nada),
 * para a página não saltar quando a faixa encolhe. A página ajusta o que
 * vem a seguir, ex.: .lt-av:not([hidden]) + main { padding-top: 40px }.
 *
 * Cores: usa --bg, --fg, --soft, --faint e --accent da página (swiss.css),
 * com valores próprios para as páginas que não os têm.
 * ========================================================================== */
(function () {
  "use strict";
  if (window.__ltAvisosLinha) return;
  window.__ltAvisosLinha = true;

  const POLL_MS = 90000;
  const COMPACTO_Y = 40; // px de scroll a partir dos quais a faixa encolhe

  const SVG = {
    aviso:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    ant: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    seg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  };

  const NAV = "var(--nav-h, calc(69px + env(safe-area-inset-top, 0px)))";
  const CSS = `
.lt-av,.lt-av-sheet{--av-bg:var(--bg,#fff);--av-fg:var(--fg,#0a0a0a);--av-soft:var(--soft,#3f3f46);--av-faint:var(--faint,#71717a);--av-accent:var(--accent,#2563eb)}
html.dark .lt-av,html.dark .lt-av-sheet{--av-bg:var(--bg,#09090b);--av-fg:var(--fg,#fafafa);--av-soft:var(--soft,#b4b4bb);--av-faint:var(--faint,#8b8b94);--av-accent:var(--accent,#3b82f6)}
.lt-av{margin-top:${NAV}}
html.lt-av-on #global-nav header{border-bottom-color:transparent}
.lt-av-bar{position:fixed;left:0;right:0;top:${NAV};z-index:30;background:#f59e0b;color:#0a0a0a;font-family:"Inter",sans-serif;transition:background-color .3s}
.lt-av-bar[data-tipo="info"]{background:var(--av-accent);color:#fff}
.lt-av-in{display:flex;align-items:center;gap:10px;max-width:1280px;margin:0 auto;padding:14px 20px;transition:padding .25s}
@media (min-width:768px){.lt-av-in{padding-left:40px;padding-right:40px}}
.lt-av-ic svg{display:block;width:22px;height:22px}
.lt-av-ls{flex:1;min-width:0;display:flex;margin:0;padding:0;list-style:none;overflow-x:auto;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;scrollbar-width:none}
.lt-av-ls::-webkit-scrollbar{display:none}
.lt-av-item{flex:0 0 100%;min-width:0;scroll-snap-align:start;cursor:pointer}
.lt-av-item:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.lt-av-t{margin:0;font-size:clamp(1.05rem,2vw,1.35rem);font-weight:750;letter-spacing:-.02em;line-height:1.2;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lt-av-p{margin:4px 0 0;max-width:60em;font-size:14px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lt-av-p a{color:inherit;font-weight:600}
.lt-av-seta{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:1.5px solid currentColor;background:transparent;color:inherit;cursor:pointer}
.lt-av-seta svg{width:16px;height:16px}
.lt-av-seta[disabled]{opacity:.3;cursor:default}
.lt-av-seta[hidden]{display:none}
.lt-av-bar.compacto .lt-av-in{padding-top:8px;padding-bottom:8px}
.lt-av-bar.compacto .lt-av-ic svg{width:18px;height:18px}
.lt-av-bar.compacto .lt-av-t{font-size:15px;-webkit-line-clamp:1}
.lt-av-bar.compacto .lt-av-p,.lt-av-bar.compacto .lt-av-seta{display:none}
.lt-av-bar.mini .lt-av-seta:not([hidden]){display:grid;width:26px;height:26px;border-width:1.25px}
.lt-av-bar.mini .lt-av-seta svg{width:14px;height:14px}
@media (max-width:360px){.lt-av-p{display:none}.lt-av-seta{width:28px;height:28px}}
.lt-av-sheet{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-end;justify-content:center;font-family:"Inter",sans-serif}
.lt-av-sheet[hidden]{display:none}
.lt-av-fundo{position:absolute;inset:0;background:rgba(0,0,0,.45);opacity:0;transition:opacity .3s}
.lt-av-painel{position:relative;width:100%;max-width:680px;max-height:85vh;overflow-y:auto;overscroll-behavior:contain;background:var(--av-bg);color:var(--av-fg);border-top:6px solid #f59e0b;padding:18px 20px calc(24px + env(safe-area-inset-bottom,0px));transform:translateY(100%);transition:transform .35s cubic-bezier(.16,1,.3,1)}
.lt-av-sheet[data-tipo="info"] .lt-av-painel{border-top-color:var(--av-accent)}
@media (min-width:768px){.lt-av-painel{padding:24px 32px 32px}}
.lt-av-sheet.aberto .lt-av-fundo{opacity:1}
.lt-av-sheet.aberto .lt-av-painel{transform:none}
@media (prefers-reduced-motion:reduce){.lt-av-fundo,.lt-av-painel,.lt-av-bar,.lt-av-in{transition:none}}
.lt-av-topo{display:flex;align-items:center;gap:10px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--av-faint)}
.lt-av-topo svg{width:18px;height:18px;color:var(--av-fg)}
.lt-av-fechar{margin-left:auto;padding:4px 0;background:none;border:0;cursor:pointer;font:inherit;font-size:15px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--av-fg);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px}
.lt-av-fechar:hover{color:var(--av-accent)}
.lt-av-sheet-t{margin:16px 0 12px;font-size:clamp(1.6rem,4vw,2.4rem);font-weight:750;letter-spacing:-.035em;line-height:1.05}
.lt-av-msg{font-size:16px;line-height:1.55;color:var(--av-soft)}
.lt-av-msg a{color:var(--av-fg);font-weight:600}
.lt-av-btn{display:inline-flex;align-items:center;margin-top:20px;padding:14px 20px;background:var(--av-fg);color:var(--av-bg);border:2px solid var(--av-fg);font-size:15px;font-weight:600;text-decoration:none;transition:background-color .2s,color .2s}
.lt-av-btn:hover{background:var(--av-accent);border-color:var(--av-accent);color:#fff}
.lt-av-btn[hidden]{display:none}
`;

  let box, bar, lista, icone, ant, seg;
  let mini = false; // data-av-modo="mini"
  let todos = false; // data-av-todos
  let atuais = []; // avisos mostrados, pela ordem da faixa
  let indice = 0; // o que está à vista

  // Linha da Fertagus: "pf" no id. O número a seguir não interessa.
  const eDaLinha = (id) => /pf/i.test(id);
  const tipo = (a) => (a.tipo === "aviso" ? "aviso" : "info");

  // "dd/mm/aaaa" (com ou sem hora, que não conta) → meia-noite desse dia.
  function diaPT(s) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s || "").trim());
    return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }
  // Como a app e a página da estação faziam: fora dos dias, não aparece.
  function emVigor(a) {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const ini = diaPT(a.datainicio);
    const fim = diaPT(a.datafim);
    return !(ini && hoje < ini) && !(fim && hoje > fim);
  }
  const titulo = (a) =>
    a.nome || (tipo(a) === "aviso" ? "Aviso" : "Informação");

  // O link como no mapa, mais: "www.x.pt" ganha https:// (senão abria
  // relativo ao site) e javascript: não passa.
  function href(link) {
    const l = String(link || "").trim();
    if (!l || l === "#" || /^javascript:/i.test(l)) return null;
    if (/^(https?:|mailto:|tel:|\/)/i.test(l)) return l;
    return "https://" + l;
  }

  function linksNovoSeparador(el) {
    el.querySelectorAll("a").forEach((x) => {
      x.target = "_blank";
      x.rel = "noopener noreferrer";
    });
  }

  // ─── MONTAGEM ──────────────────────────────────────────────────────────
  function montar() {
    if (!document.getElementById("lt-av-style")) {
      const st = document.createElement("style");
      st.id = "lt-av-style";
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    box = document.getElementById("avisos");
    if (!box) {
      box = document.createElement("section");
      box.id = "avisos";
      const main = document.querySelector("main");
      if (main) main.before(box);
      else document.body.prepend(box);
    }
    box.classList.add("lt-av");
    box.hidden = true;
    mini = box.dataset.avModo === "mini";
    todos = box.hasAttribute("data-av-todos");
    box.setAttribute("aria-label", "Avisos");
    box.innerHTML =
      '<div class="lt-av-bar' +
      (mini ? " compacto mini" : "") +
      '"><div class="lt-av-in">' +
      '<button class="lt-av-seta" type="button" data-ant aria-label="Aviso anterior" hidden>' +
      SVG.ant +
      "</button>" +
      '<span class="lt-av-ic"></span>' +
      '<ul class="lt-av-ls" aria-live="polite"></ul>' +
      '<button class="lt-av-seta" type="button" data-seg aria-label="Aviso seguinte" hidden>' +
      SVG.seg +
      "</button></div></div>";
    bar = box.querySelector(".lt-av-bar");
    lista = box.querySelector(".lt-av-ls");
    icone = box.querySelector(".lt-av-ic");
    ant = box.querySelector("[data-ant]");
    seg = box.querySelector("[data-seg]");
  }

  // ─── API ───────────────────────────────────────────────────────────────
  async function buscar() {
    const A = window.LTApi;
    if (!A) return null;
    try {
      const res = await A.get(A.PATHS.alerts);
      if (!res.ok) return null;
      const data = await res.json();
      const out = [];
      for (const k in data) {
        if (k === "mode") continue;
        const v = data[k];
        if (
          v &&
          typeof v === "object" &&
          (v.nome || v.mensagem) &&
          (todos || eDaLinha(k)) &&
          emVigor(v)
        )
          out.push(v);
      }
      out.sort(
        (a, b) => (tipo(a) === "aviso" ? 0 : 1) - (tipo(b) === "aviso" ? 0 : 1),
      );
      return out;
    } catch (_) {
      return null; // falhou: fica o que estava
    }
  }

  // ─── FAIXA ─────────────────────────────────────────────────────────────
  function item(a, i) {
    const li = document.createElement("li");
    li.className = "lt-av-item";
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-haspopup", "dialog");
    li.dataset.i = i;
    const h = document.createElement("p");
    h.className = "lt-av-t";
    h.textContent = titulo(a);
    li.appendChild(h);
    if (a.mensagem) {
      // A mensagem traz HTML (links), como no mapa e na app.
      const p = document.createElement("p");
      p.className = "lt-av-p";
      p.innerHTML = a.mensagem;
      linksNovoSeparador(p);
      li.appendChild(p);
    }
    return li;
  }

  function marcar(i) {
    indice = Math.max(0, Math.min(atuais.length - 1, i));
    const a = atuais[indice];
    if (!a) return;
    const t = tipo(a);
    if (bar.dataset.tipo !== t) {
      bar.dataset.tipo = t;
      icone.innerHTML = SVG[t];
    }
    ant.disabled = indice === 0;
    seg.disabled = indice === atuais.length - 1;
  }

  function irPara(i, suave) {
    lista.scrollTo({
      left: i * lista.clientWidth,
      behavior: suave ? "smooth" : "auto",
    });
    marcar(i);
  }

  function ligarFaixa() {
    let raf = 0;
    lista.addEventListener(
      "scroll",
      () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() =>
          marcar(Math.round(lista.scrollLeft / (lista.clientWidth || 1))),
        );
      },
      { passive: true },
    );
    ant.addEventListener("click", () => irPara(indice - 1, true));
    seg.addEventListener("click", () => irPara(indice + 1, true));
    lista.addEventListener("click", (e) => {
      if (e.target.closest("a")) return; // um link da mensagem abre-se a si
      const li = e.target.closest(".lt-av-item");
      if (li) abrir(Number(li.dataset.i), li);
    });
    lista.addEventListener("keydown", (e) => {
      const li = e.target.closest(".lt-av-item");
      if (!li) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        abrir(Number(li.dataset.i), li);
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        irPara(indice + (e.key === "ArrowRight" ? 1 : -1), true);
        const prox = lista.children[indice];
        if (prox) prox.focus({ preventScroll: true });
      }
    });
  }

  // ─── MEDIDAS ───────────────────────────────────────────────────────────
  // Altura do menu fixo (muda com a barra de estado do iPhone e ao rodar).
  function medirMenu() {
    const h = document.querySelector("#global-nav header");
    if (h && h.offsetHeight)
      document.documentElement.style.setProperty(
        "--nav-h",
        h.offsetHeight + "px",
      );
  }

  // A secção guarda o lugar da faixa aberta (medida sem o .compacto). No
  // modo mini a faixa é sempre a encolhida, e a altura vai para --av-h.
  function reservarLugar() {
    if (mini) {
      const h = box.hidden ? 0 : bar.offsetHeight;
      if (!box.hidden) box.style.height = h + "px";
      document.documentElement.style.setProperty("--av-h", h + "px");
      return;
    }
    if (box.hidden) return;
    const c = bar.classList.contains("compacto");
    if (c) bar.classList.remove("compacto");
    box.style.height = bar.offsetHeight + "px";
    if (c) bar.classList.add("compacto");
  }

  function compactar() {
    if (mini) return;
    bar.classList.toggle("compacto", window.scrollY > COMPACTO_Y);
  }

  function ligarPagina() {
    let raf = 0;
    addEventListener(
      "scroll",
      () => {
        if (box.hidden) return;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(compactar);
      },
      { passive: true },
    );
    addEventListener(
      "resize",
      () => {
        if (box.hidden) return;
        medirMenu();
        reservarLugar();
        irPara(indice, false);
      },
      { passive: true },
    );
  }

  let ultimo = "";
  function mostrar(avisos) {
    if (avisos === null) return;
    // Igual ao que já está: não refaz (nem volta a anunciar no leitor de ecrã).
    const chave = JSON.stringify(avisos);
    if (chave === ultimo) return;
    ultimo = chave;
    atuais = avisos;
    lista.textContent = "";
    avisos.forEach((a, i) => lista.appendChild(item(a, i)));
    const varios = avisos.length > 1;
    ant.hidden = !varios;
    seg.hidden = !varios;
    box.hidden = avisos.length === 0;
    // Com a faixa à vista, o menu perde a régua de baixo: a régua clara
    // entre os dois parecia um espaço a separá-los.
    document.documentElement.classList.toggle("lt-av-on", !box.hidden);
    if (box.hidden) {
      reservarLugar(); // no modo mini, --av-h volta a 0
      fechar();
      return;
    }
    medirMenu();
    reservarLugar();
    compactar();
    irPara(Math.min(indice, avisos.length - 1), false);
  }

  // ─── BOTTOM SHEET ──────────────────────────────────────────────────────
  let sheet = null;
  let origem = null; // o que tinha o foco antes de abrir

  function criarSheet() {
    sheet = document.createElement("div");
    sheet.className = "lt-av-sheet";
    sheet.hidden = true;
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "lt-av-sheet-t");
    sheet.innerHTML =
      '<div class="lt-av-fundo" data-fechar></div>' +
      '<div class="lt-av-painel">' +
      '<div class="lt-av-topo"><span data-ic></span><span data-k></span>' +
      '<button type="button" class="lt-av-fechar" data-fechar>Fechar</button></div>' +
      '<h2 id="lt-av-sheet-t" class="lt-av-sheet-t"></h2>' +
      '<div class="lt-av-msg"></div>' +
      '<a class="lt-av-btn" target="_blank" rel="noopener noreferrer" hidden></a>' +
      "</div>";
    sheet.addEventListener("click", (e) => {
      if (e.target.closest("[data-fechar]")) fechar();
    });
    sheet.addEventListener("keydown", (e) => {
      if (e.key === "Escape") fechar();
    });
    document.body.appendChild(sheet);
  }

  function abrir(i, de) {
    const a = atuais[i];
    if (!a) return;
    if (!sheet) criarSheet();
    const t = tipo(a);
    sheet.dataset.tipo = t;
    sheet.querySelector("[data-ic]").innerHTML = SVG[t];
    sheet.querySelector("[data-k]").textContent =
      (t === "aviso" ? "Aviso" : "Informação") +
      (a.origem && String(a.origem).trim() ? " · " + a.origem : "");
    sheet.querySelector(".lt-av-sheet-t").textContent = titulo(a);
    const msg = sheet.querySelector(".lt-av-msg");
    msg.innerHTML = a.mensagem || "";
    linksNovoSeparador(msg);
    const btn = sheet.querySelector(".lt-av-btn");
    const url = href(a.link);
    btn.hidden = !url;
    if (url) {
      btn.href = url;
      btn.textContent =
        (a.textolink && String(a.textolink).trim() ? a.textolink : "Ver") +
        " →";
    }
    origem = de || document.activeElement;
    sheet.hidden = false;
    document.documentElement.style.overflow = "hidden";
    requestAnimationFrame(() => {
      sheet.classList.add("aberto");
      sheet.querySelector(".lt-av-fechar").focus({ preventScroll: true });
    });
  }

  function fechar() {
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove("aberto");
    document.documentElement.style.overflow = "";
    const s = sheet;
    setTimeout(() => {
      if (!s.classList.contains("aberto")) s.hidden = true;
    }, 350);
    if (origem && origem.focus) origem.focus({ preventScroll: true });
    origem = null;
  }

  // ─── CICLO ─────────────────────────────────────────────────────────────
  async function atualizar() {
    mostrar(await buscar());
  }

  function iniciar() {
    montar();
    ligarFaixa();
    ligarPagina();
    let t = null;
    const ligar = () => {
      if (t) return;
      atualizar();
      t = setInterval(atualizar, POLL_MS);
    };
    const desligar = () => {
      clearInterval(t);
      t = null;
    };
    document.addEventListener("visibilitychange", () =>
      document.visibilityState === "visible" ? ligar() : desligar(),
    );
    ligar();
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  else iniciar();
})();
