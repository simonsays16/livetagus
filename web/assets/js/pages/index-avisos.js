/* ============================================================================
 * index-avisos.js  ·  LiveTagus
 * Avisos em destaque no topo da homepage.
 *
 * <script src="/assets/js/shared/api-v2.js" defer></script>
 * <script src="/assets/js/pages/index-avisos.js" defer></script>
 *
 * Pede o /v2/alerts (o mesmo do mapa e da app) e mostra só os avisos e
 * informações da linha da Fertagus: os que têm "pf" no id (a chave no
 * JSON, ex. "pf12"). Avisos primeiro, informações depois. Sem nenhum, a
 * secção fica escondida. Atualiza de 90 em 90 s com a página à vista.
 *
 * A faixa:
 * - fica fixa, colada por baixo do menu (altura do menu em --nav-h);
 * - um aviso de cada vez: desliza-se para o lado ou usa-se ‹ ›;
 * - título e duas linhas de texto; ao fazer scroll encolhe para ícone e
 *   título; em ecrãs muito pequenos só o título (CSS);
 * - tocar num aviso abre um bottom sheet com o texto todo e o link.
 * Os links seguem o mapa (mapa-alerts.js): "link" com "textolink" (por
 * omissão "Ver") e os <a> da mensagem abrem num separador novo.
 *
 * Markup esperado (index.html):
 *   #avisos                → <section hidden> que guarda o lugar da faixa
 *   [data-avisos-bar]      → a faixa fixa
 *   [data-avisos-ic]       → ícone
 *   [data-avisos-ls]       → <ul> dos avisos
 *   [data-avisos-ant/seg]  → setas
 * ========================================================================== */
(function () {
  "use strict";

  const box = document.getElementById("avisos");
  if (!box) return;
  const bar = box.querySelector("[data-avisos-bar]");
  const lista = box.querySelector("[data-avisos-ls]");
  const icone = box.querySelector("[data-avisos-ic]");
  const ant = box.querySelector("[data-avisos-ant]");
  const seg = box.querySelector("[data-avisos-seg]");
  const POLL_MS = 90000;
  const COMPACTO_Y = 40; // px de scroll a partir dos quais a faixa encolhe

  const SVG = {
    aviso:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  };

  let atuais = []; // avisos mostrados, pela ordem da faixa
  let indice = 0; // o que está à vista

  // Linha da Fertagus: "pf" no id. O número a seguir não interessa.
  function eDaLinha(id) {
    return /pf/i.test(id);
  }
  const tipo = (a) => (a.tipo === "aviso" ? "aviso" : "info");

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
        if (v && typeof v === "object" && (v.nome || v.mensagem) && eDaLinha(k))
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
    li.className = "aviso";
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-haspopup", "dialog");
    li.dataset.i = i;

    const h = document.createElement("h2");
    h.className = "aviso-t";
    h.textContent = a.nome || (tipo(a) === "aviso" ? "Aviso" : "Informação");
    li.appendChild(h);

    if (a.mensagem) {
      // A mensagem traz HTML (links), como no mapa e na app.
      const p = document.createElement("p");
      p.className = "aviso-p";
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

  let rafScroll = 0;
  lista.addEventListener(
    "scroll",
    () => {
      cancelAnimationFrame(rafScroll);
      rafScroll = requestAnimationFrame(() =>
        marcar(Math.round(lista.scrollLeft / (lista.clientWidth || 1))),
      );
    },
    { passive: true },
  );
  ant.addEventListener("click", () => irPara(indice - 1, true));
  seg.addEventListener("click", () => irPara(indice + 1, true));

  lista.addEventListener("click", (e) => {
    if (e.target.closest("a")) return; // um link da mensagem abre-se a si
    const li = e.target.closest(".aviso");
    if (li) abrir(Number(li.dataset.i), li);
  });
  lista.addEventListener("keydown", (e) => {
    const li = e.target.closest(".aviso");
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

  // A <section> guarda o lugar da faixa aberta (medida sem o .compacto).
  function reservarLugar() {
    if (box.hidden) return;
    const c = bar.classList.contains("compacto");
    if (c) bar.classList.remove("compacto");
    box.style.height = bar.offsetHeight + "px";
    if (c) bar.classList.add("compacto");
  }

  function compactar() {
    bar.classList.toggle("compacto", window.scrollY > COMPACTO_Y);
  }

  let rafPag = 0;
  addEventListener(
    "scroll",
    () => {
      if (box.hidden) return;
      cancelAnimationFrame(rafPag);
      rafPag = requestAnimationFrame(compactar);
    },
    { passive: true },
  );
  addEventListener(
    "resize",
    () => {
      medirMenu();
      reservarLugar();
      if (!box.hidden) irPara(indice, false);
    },
    { passive: true },
  );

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
    if (box.hidden) {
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
    sheet.className = "aviso-sheet";
    sheet.hidden = true;
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "aviso-sheet-t");
    sheet.innerHTML =
      '<div class="aviso-sheet-fundo" data-fechar></div>' +
      '<div class="aviso-sheet-p">' +
      '<div class="aviso-sheet-top"><span data-sheet-ic></span><span data-sheet-k></span>' +
      '<button type="button" class="lnk" data-fechar>Fechar</button></div>' +
      '<h2 id="aviso-sheet-t" class="aviso-sheet-t"></h2>' +
      '<div class="aviso-sheet-msg"></div>' +
      '<a class="btn" target="_blank" rel="noopener noreferrer" hidden></a>' +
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
    window.LTEvento?.("aviso_abrir", { tipo: t });
    sheet.dataset.tipo = t;
    sheet.querySelector("[data-sheet-ic]").innerHTML = SVG[t];
    sheet.querySelector("[data-sheet-k]").textContent =
      (t === "aviso" ? "Aviso" : "Informação") +
      (a.origem && String(a.origem).trim() ? " · " + a.origem : "");
    sheet.querySelector(".aviso-sheet-t").textContent =
      a.nome || (t === "aviso" ? "Aviso" : "Informação");
    const msg = sheet.querySelector(".aviso-sheet-msg");
    msg.innerHTML = a.mensagem || "";
    linksNovoSeparador(msg);
    const btn = sheet.querySelector(".btn");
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
      sheet.querySelector(".lnk").focus({ preventScroll: true });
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

  let t = null;
  function ligar() {
    if (t) return;
    atualizar();
    t = setInterval(atualizar, POLL_MS);
  }
  function desligar() {
    clearInterval(t);
    t = null;
  }
  document.addEventListener("visibilitychange", () =>
    document.visibilityState === "visible" ? ligar() : desligar(),
  );
  ligar();
})();
