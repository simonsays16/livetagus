/* Filename: index.js */

// === ABERTURA ===
// Telemóvel: a coluna .hero-abre vai da régua do topo aos botões, que ficam
// no fundo do primeiro ecrã. Computador: o .hero ocupa o ecrã, conteúdo ao
// centro, e o vídeo da ponte começa no fundo do ecrã. CSS no index.html; aqui só se
// mede onde começam (dependem do menu e da barra de avisos):
//   --abre-top (telemóvel) e --hero-top (computador).
(() => {
  const abre = document.querySelector(".hero-abre");
  if (!abre) return;
  const hero = abre.closest(".hero");
  const titulo = abre.querySelector(".hero-t");
  const pc = window.matchMedia("(min-width: 900px)");
  const ESPREITA = 0; // quanto do vídeo da ponte se vê no fundo (nada)
  const TITULO_MIN = 96; // px: abaixo disto o título não encolhe
  // altura de 100svh em píxeis
  const sonda = document.createElement("div");
  sonda.setAttribute("aria-hidden", "true");
  sonda.style.cssText =
    "position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none";
  document.body.appendChild(sonda);

  // Computador: o título encolhe o necessário para a abertura caber no ecrã
  // (e fica no tamanho normal se já couber).
  function ajustarTitulo(topo) {
    if (!titulo) return;
    hero.style.removeProperty("--hero-fs");
    const normal = parseFloat(getComputedStyle(titulo).fontSize) || 0;
    const cs = getComputedStyle(hero);
    const pads =
      (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const grelha = hero.querySelector(".sw");
    const conteudo = grelha ? grelha.offsetHeight : 0; // grelha da abertura
    const tituloH = titulo.getBoundingClientRect().height;
    const cabe = sonda.offsetHeight - topo - ESPREITA - pads;
    if (conteudo <= cabe || !normal || !tituloH) return;
    const porPx = tituloH / normal; // altura do título por px de letra
    const fs = (cabe - (conteudo - tituloH)) / porPx;
    hero.style.setProperty(
      "--hero-fs",
      Math.round(Math.max(TITULO_MIN, Math.min(normal, fs))) + "px",
    );
  }

  const medir = () => {
    const y = window.scrollY;
    if (pc.matches) {
      if (!hero) return;
      const topo = Math.round(hero.getBoundingClientRect().top + y);
      hero.style.setProperty("--hero-top", topo + "px");
      ajustarTitulo(topo);
      return;
    }
    if (hero) hero.style.removeProperty("--hero-fs");
    abre.style.setProperty(
      "--abre-top",
      Math.round(abre.getBoundingClientRect().top + y) + "px",
    );
  };
  medir();
  window.addEventListener("resize", medir, { passive: true });
  window.addEventListener("load", medir);
  if (pc.addEventListener) pc.addEventListener("change", medir);
  const av = document.getElementById("avisos");
  if (av && "ResizeObserver" in window) new ResizeObserver(medir).observe(av);
})();

document.addEventListener("DOMContentLoaded", () => {
  // === BOTÃO PRINCIPAL (instalação) ===
  // A decisão "dá para instalar / já está instalada / estamos na app" é do
  // módulo global window.LTInstall (menu.js). Aqui só se traduz o estado no
  // botão principal e nas mensagens desta página.

  const mainBtn = document.getElementById("main-btn");
  const mainBtnText = document.getElementById("main-btn-text");
  const installingMsg = document.getElementById("installing-msg");
  const installedMsg = document.getElementById("installed-msg");
  const browserBtn = document.getElementById("browser-btn");
  const webHint = document.getElementById("web-hint");

  // === FLAG TEMPORÁRIA: App bloqueada (fonte de dados em baixo desde 12/jun) ===
  // Reverter tudo ao normal = APP_OFFLINE = false
  const APP_OFFLINE = true;

  // App em baixo → esconde "Abrir App" em TODOS os estados (inclui iOS sem prompt)
  if (APP_OFFLINE && browserBtn) browserBtn.style.display = "none";

  // O browser-btn está comentado no index.html: sem esta guarda, a linha
  // rebentava e o resto do gestor (botão de instalar incluído) nunca corria.
  if (browserBtn)
    browserBtn.addEventListener("click", () =>
      window.LTEvento?.("app_browser_continuar"),
    );

  const LT = window.LTInstall;
  const isStandalone = LT
    ? LT.isStandalone()
    : window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone;

  if (isStandalone) {
    // DENTRO DA APP: Botão "Ver Tempo Real"
    setupUIForApp();
    return;
  }

  let installClickBound = false;
  if (LT) LT.onChange(applyState);

  function applyState(state) {
    if (state === "pronta" || state === "ios") setupUIForInstall();
    else if (state === "a-instalar") setupUIForInstalling();
    else if (state === "instalada") setupUIForInstalled();
    else setupUIHidden();
  }

  // --- SETUP DE UI ---

  // Onde a app instalada abre (Definições → Geral → Página de abertura,
  // lt_abertura; por omissão os Trajetos). "estacao-hi" depende do horário
  // inteligente: vai pelo mesmo caminho do ícone da app (arranque.js decide).
  function destinoDaApp() {
    let e = null;
    try {
      e = localStorage.getItem("lt_abertura");
    } catch (_) {}
    if (e === "mapa") return "/mapa";
    if (e === "estacoes") return "/estacao/";
    if (e === "estacao-hi") {
      try {
        sessionStorage.removeItem("lt_abertura_feita");
      } catch (_) {}
      return "/app.html?utm_source=pwa";
    }
    return "/app";
  }

  function setupUIForApp() {
    const destino = destinoDaApp();
    if (mainBtn) {
      mainBtn.classList.remove("hidden");
      // CORREÇÃO DO BUG: Novo ID exclusivo 'status-dot-hero' para não roubar o do footer
      mainBtnText.innerHTML =
        'Ver em tempo real&nbsp;&nbsp;<span id="status-dot-hero" class="w-2 h-2 rounded-full bg-zinc-300 dark:bg-zinc-700"></span>';

      mainBtn.addEventListener("click", () => {
        window.location.href = destino;
      });
    }
    // Se a app abre no mapa, o "Abrir mapa" ao lado era o mesmo botão.
    if (destino === "/mapa") {
      const abrirMapa = document.querySelector(
        '.hero-cta a.btn.ghost[href="/mapa"]',
      );
      if (abrirMapa) abrirMapa.hidden = true;
    }

    if (browserBtn) browserBtn.style.display = "none";
    if (webHint) webHint.innerText = "Verifica se há atrasos";
    if (installedMsg) installedMsg.classList.add("hidden");
    if (installingMsg) installingMsg.classList.add("hidden");

    // Lógica para sincronizar a bolinha do botão com a bolinha da API
    setInterval(() => {
      const globalDot = document.getElementById("status-dot"); // Vem do menu superior
      const heroDot = document.getElementById("status-dot-hero");

      if (globalDot && heroDot) {
        heroDot.className = globalDot.className;
      }
    }, 1000);
  }

  function setupUIForInstall() {
    if (mainBtn) {
      mainBtn.classList.remove("hidden");
      mainBtnText.textContent = "Instalar WebApp";
      if (!installClickBound) {
        installClickBound = true;
        mainBtn.addEventListener("click", () => {
          if (window.LTInstall) window.LTInstall.install();
        });
      }
    }

    if (installedMsg) installedMsg.classList.add("hidden");
    if (installingMsg) installingMsg.classList.add("hidden");
    if (browserBtn && !APP_OFFLINE) browserBtn.style.display = "flex";
    if (webHint) webHint.style.display = "block";
  }

  function setupUIForInstalling() {
    if (mainBtn) mainBtn.classList.add("hidden");
    if (installedMsg) installedMsg.classList.add("hidden");
    if (installingMsg) installingMsg.classList.remove("hidden");
  }

  function setupUIForInstalled() {
    if (mainBtn) mainBtn.classList.add("hidden");
    if (installingMsg) installingMsg.classList.add("hidden");
    if (installedMsg) installedMsg.classList.remove("hidden");

    if (browserBtn && !APP_OFFLINE) browserBtn.style.display = "flex";
    if (webHint) webHint.style.display = "block";
  }

  // Browser que não instala (ou que ainda não respondeu): sem botão.
  function setupUIHidden() {
    if (mainBtn) mainBtn.classList.add("hidden");
    if (installingMsg) installingMsg.classList.add("hidden");
    if (installedMsg) installedMsg.classList.add("hidden");
  }
});

(() => {
  const trainTitle = document.getElementById("demo-title");
  const trainBadge = document.getElementById("status-badge");
  const cars = [...document.querySelectorAll(".car-v2")];
  const extras = [...document.querySelectorAll(".extra-v2")];
  const clock = document.getElementById("demo-clock");
  const greeting = document.getElementById("demo-greeting");
  const direction = document.getElementById("demo-direction");

  const scenarios = [
    {
      time: "08:30",
      greet: "Bom dia! Sugestão:",
      dir: "Lisboa",
      train: "short",
      color: "red",
      fill: 4,
      text: "Curto • Cheio",
      badge: "Lotação Esgotada",
      cls: "bg-red-500 text-white",
      dirCls: "bg-blue-600",
    },
    {
      time: "17:45",
      greet: "Boa tarde! Sugestão:",
      dir: "Margem",
      train: "long",
      color: "green",
      fill: 3,
      text: "Longo • Livre",
      badge: "Ocupação Baixa",
      cls: "bg-emerald-500 text-white",
      dirCls: "bg-zinc-800 dark:bg-zinc-700",
    },
  ];

  const colorMap = {
    green: "bg-emerald-500",
    red: "bg-red-500",
  };

  let step = 0;

  function updateDemo() {
    const s = scenarios[step];

    clock.style.opacity = "0";
    direction.style.opacity = "0";

    setTimeout(() => {
      clock.textContent = s.time;
      greeting.textContent = s.greet;
      direction.textContent = s.dir;
      direction.className = `text-[10px] font-bold px-2 py-0.5 rounded text-white uppercase transition-all duration-500 ${s.dirCls}`;
      clock.style.opacity = "1";
      direction.style.opacity = "1";
    }, 300);

    trainTitle.textContent = s.text;
    trainBadge.textContent = s.badge;
    trainBadge.className = `px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider transition-all duration-500 ${s.cls}`;

    extras.forEach((e) => {
      if (s.train === "short") e.classList.add("collapsed");
      else e.classList.remove("collapsed");
    });

    let visibleIdx = 0;
    cars.forEach((c) => {
      c.classList.remove("bg-emerald-500", "bg-red-500", "dimmed-v2");

      if (!c.classList.contains("collapsed")) {
        if (visibleIdx < s.fill) c.classList.add(colorMap[s.color]);
        else c.classList.add("dimmed-v2");
        visibleIdx++;
      } else {
        c.classList.add("dimmed-v2");
      }
    });

    step = (step + 1) % scenarios.length;
  }

  updateDemo();
  setInterval(updateDemo, 2000);
})();
