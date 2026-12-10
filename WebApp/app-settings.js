/**
 * app-settings.js
 * Gestão de tema, definições de utilizador, PWA e injeção de elementos no menu.
 * Depende de: app-config.js
 */

// ─── TEMA ─────────────────────────────────────────────────────────────────────
// O tema é só o do menu.js (setTheme), igual em todas as páginas. Esta página
// tinha uma cópia que se sobrepunha à do menu; saiu.

// ─── DEFINIÇÕES ───────────────────────────────────────────────────────────────

window.loadSettings = function () {
  const savedTheme = localStorage.getItem("theme");
  setTheme(savedTheme || "system");

  // Compatibilidade retroativa: migrar chaves antigas se existirem
  _migrateOldSettings();

  enableSmartSchedule = _isSmartConfigured();
  enableRegularStations = enableSmartSchedule;
};

window.loadStationPrefs = function (direction) {
  if (!_isSmartConfigured()) return;
  const savedOrg = localStorage.getItem(`smart_${direction}_org`);
  const savedDest = localStorage.getItem(`smart_${direction}_dest`);

  if (savedOrg && FERTAGUS_STATIONS.find((s) => s.key === savedOrg))
    fertagusOrigin = savedOrg;
  if (savedDest && FERTAGUS_STATIONS.find((s) => s.key === savedDest))
    fertagusDest = savedDest;
};

// Compatibilidade: não faz nada no novo sistema (o wizard gere as estações)
window.saveStationPrefs = function () {};

function _migrateOldSettings() {
  // Se existiam configurações do sistema antigo mas não do novo, ignora-as silenciosamente.
  // As chaves antigas ficam no localStorage até serem limpas manualmente.
}

// ─── HORÁRIO INTELIGENTE ──────────────────────────────────────────────────────
// Configura-se nas Definições (definicoes.js, separador Trajetos), com as
// mesmas chaves smart_*. Aqui fica só o que a app precisa: saber se está
// ligado, que sentido vale agora, e voltar a aplicá-lo quando muda.

// ─── FUNÇÕES PÚBLICAS ─────────────────────────────────────────────────────────

/**
 * Verifica se o Horário Inteligente está completamente configurado.
 * Exposta globalmente para uso em app-init.js.
 */
window._isSmartConfigured = function () {
  return (
    localStorage.getItem("smart_enabled") === "true" &&
    !!localStorage.getItem("smart_lisboa_org") &&
    !!localStorage.getItem("smart_lisboa_dest") &&
    !!localStorage.getItem("smart_margem_org") &&
    !!localStorage.getItem("smart_margem_dest") &&
    !!localStorage.getItem("smart_lisboa_from") &&
    !!localStorage.getItem("smart_margem_from")
  );
};

/**
 * Deteta qual o sentido ativo com base na hora atual e nas janelas configuradas.
 * Retorna "lisboa", "margem" ou null (fora de qualquer janela).
 * As horas antes das 05:00 são normalizadas para +24h (dia operacional 05:00–02:00).
 */
window._detectSmartTab = function () {
  if (!_isSmartConfigured()) return null;

  const now = new Date();
  let nowMins = now.getHours() * 60 + now.getMinutes();
  // Horas de madrugada (00:00–04:59) pertencem ao dia operacional anterior
  if (nowMins < 5 * 60) nowMins += 24 * 60;

  function parseMins(str) {
    if (!str) return null;
    const [h, m] = str.split(":").map(Number);
    let mins = h * 60 + (m || 0);
    if (mins < 5 * 60) mins += 24 * 60;
    return mins;
  }

  function inWindow(fromStr, toStr) {
    const from = parseMins(fromStr);
    if (from === null) return false;
    if (!toStr) return nowMins >= from; // apenas "a partir de"
    const to = parseMins(toStr);
    if (to === null) return nowMins >= from;
    return nowMins >= from && nowMins < to;
  }

  const lFrom = localStorage.getItem("smart_lisboa_from") || "";
  const lTo = localStorage.getItem("smart_lisboa_to") || "";
  const mFrom = localStorage.getItem("smart_margem_from") || "";
  const mTo = localStorage.getItem("smart_margem_to") || "";

  // Verificar janela autalmente aberta
  const isLisboa = inWindow(lFrom, lTo);
  const isMargem = inWindow(mFrom, mTo);

  // A: so está dentro de uma das janelas
  if (isLisboa && !isMargem) return "lisboa";
  if (isMargem && !isLisboa) return "margem";

  // B: as tuas janelas estão ativas (sobreposição porque faltam horas de fim)
  if (isLisboa && isMargem) {
    // comparar qual começou mais tarde
    if (lFrom > mFrom) {
      return "lisboa";
    } else {
      return "margem";
    }
  }

  // nenhuma
  return null;
};

/**
 * Volta a aplicar o horário inteligente (mudou nas Definições, nesta página
 * ou noutro separador). Se a hora atual cair numa das janelas, os Trajetos
 * passam para essa viagem; desligado, fica a viagem que está.
 */
function _aplicarHorarioInteligente() {
  enableSmartSchedule = _isSmartConfigured();
  enableRegularStations = enableSmartSchedule;
  if (!enableSmartSchedule) return;

  const detected = _detectSmartTab();
  if (!detected) return;
  activeTab = detected;
  localStorage.setItem("ft_tab", activeTab);
  loadStationPrefs(activeTab);

  if (typeof populateOriginSelect === "function") populateOriginSelect();
  if (typeof populateDestSelect === "function")
    populateDestSelect(fertagusOrigin);

  const orgSel = document.getElementById("sel-origin");
  const dstSel = document.getElementById("sel-dest");
  if (orgSel) orgSel.value = fertagusOrigin;
  if (dstSel) dstSel.value = fertagusDest;

  if (typeof updateAppState === "function") updateAppState();
}

if (window.LTDef) {
  // Guardar o horário escreve várias chaves seguidas: aplica uma vez só.
  let _smartT = null;
  window.LTDef.on("smart_*", () => {
    clearTimeout(_smartT);
    _smartT = setTimeout(_aplicarHorarioInteligente, 60);
  });
  // Avisos de ocupação ligados/desligados: a lista volta a desenhar-se.
  window.LTDef.on("lt_occ_off", () => {
    if (typeof loadData === "function") loadData();
  });
}

// ─── PWA ──────────────────────────────────────────────────────────────────────
// A instalação (Android/Windows e o modal do iOS) e o manifesto passaram para
// o módulo global window.LTInstall, no menu.js. Esta página já não tem aviso
// próprio nem manifesto em blob (dava à app instalada daqui uma identidade
// diferente da instalada a partir da página inicial).

// ─── INJEÇÃO NO MENU ──────────────────────────────────────────────────────────

const menuOverlay = document.getElementById("menu-overlay");

if (menuOverlay) {
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isPWA = window.matchMedia("(display-mode: standalone)").matches;
  if (isIOS && isPWA) {
    const existingPT =
      parseFloat(window.getComputedStyle(menuOverlay).paddingTop) || 0;
    if (existingPT < 20) {
      menuOverlay.style.paddingTop = "pt-24 mt-12";
    }
  }
}

/**
 * Injeta o botão de refresh no cabeçalho do menu, à esquerda do botão de
 * partilha. Só a app.html carrega este ficheiro, por isso só ela o tem.
 * Idempotente: se o botão já existir (ou o menu ainda não), não faz nada.
 */
function injectRefreshButton() {
  if (document.getElementById("btn-manual-refresh")) return;
  const share = document.getElementById("nav-share-trigger");
  if (!share || !share.parentNode) return;

  const btn = document.createElement("button");
  btn.id = "btn-manual-refresh";
  btn.type = "button";
  // Mesmas classes do botão de partilha, para ficarem iguais lado a lado.
  btn.className = share.className;
  btn.setAttribute("aria-label", "Atualizar estado");
  btn.innerHTML =
    '<svg id="refresh-icon-menu" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>';
  btn.addEventListener("click", function () {
    if (typeof manualRefresh === "function") manualRefresh();
  });
  share.parentNode.insertBefore(btn, share);

  // Se já houver um carregamento a decorrer, o ícone entra a rodar.
  if (typeof isLoading !== "undefined" && isLoading) {
    const icon = document.getElementById("refresh-icon-menu");
    if (icon) icon.classList.add("animate-spin");
  }
}

function injectCustomMenuElements() {
  // 1. O Horário Inteligente vive nas Definições (separador Trajetos). A
  //    configuração guardada é aplicada ao abrir a app (_detectSmartTab).

  // 3. Botão de Refresh: no menu, à esquerda do botão de partilha.
  injectRefreshButton();

  if (window.lucide) lucide.createIcons();

  // 4. Aviso no footer
  const footer = document.getElementById("global-footer");
  if (footer && !document.getElementById("footer-warning-disclaimer")) {
    const p = document.createElement("p");
    p.id = "footer-warning-disclaimer";
    p.className =
      "text-[0.6rem] text-center text-zinc-500 dark:text-zinc-400 mb-6 opacity-60 block w-full px-4";
    p.innerText =
      "Atenção: Os horários e estado de circulação podem sofrer alterações sem aviso prévio. Esteja na estação à hora programada.";
    footer.insertBefore(p, footer.firstChild);
  }
}
