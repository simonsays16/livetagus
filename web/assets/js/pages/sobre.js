/* Filename: sobre.js */

// Cada separador tem o seu endereço (#projeto, #guia, #guia-definicoes,
// #bastidores), para se poder partilhar. Não é #definicoes: esse endereço
// abre o painel das Definições em qualquer página (menu.js).
// Ligações antigas continuam a funcionar: ?tab=occ abre a legenda da lotação.
const TABS = {
  geral: "projeto",
  ajuda: "guia",
  definicoes: "guia-definicoes",
  tech: "bastidores",
};
const HASH_PARA_TAB = Object.fromEntries(
  Object.entries(TABS).map(([tab, hash]) => [hash, tab]),
);
// Secções dentro de um separador.
const HASH_SECAO = {
  instalar: { tab: "ajuda", id: "sec-instalar" },
  legenda: { tab: "ajuda", id: "sec-legenda" },
  ocupacao: { tab: "ajuda", id: "sec-legenda", seg: ["leg", "occ"] },
};

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll('button[role="tab"][data-tab]').forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
      history.replaceState(null, "", "#" + TABS[tab]);
    });
  });

  // Teclado nas tabs: setas esquerda/direita.
  const tablist = document.querySelector('[role="tablist"]');
  if (tablist) {
    tablist.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const tabs = [...tablist.querySelectorAll('button[role="tab"]')];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const n =
        tabs[
          (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
        ];
      n.focus();
      n.click();
    });
  }

  initSegmentos();
  escolherSistema();

  // Estatísticas: o mesmo evento que as Definições usam para o link.
  const sa = (nome) => {
    if (typeof window.sa_event === "function") window.sa_event(nome);
  };
  const v2 = document.querySelector("[data-sb-v2]");
  if (v2) v2.addEventListener("click", () => sa("sobre_ver_v2"));
  const stats = document.querySelector("[data-sb-stats]");
  if (stats)
    stats.addEventListener("click", () => sa("sobre_ver_estatisticas"));

  aplicarEndereco();
  window.addEventListener("hashchange", aplicarEndereco);
});

function aplicarEndereco() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("tab") === "occ") return irPara(HASH_SECAO.ocupacao);

  const hash = decodeURIComponent(window.location.hash.slice(1));
  if (HASH_PARA_TAB[hash]) return switchTab(HASH_PARA_TAB[hash]);
  if (HASH_SECAO[hash]) return irPara(HASH_SECAO[hash]);
}

function irPara(alvo) {
  switchTab(alvo.tab);
  if (alvo.seg) escolherSegmento(alvo.seg[0], alvo.seg[1]);
  requestAnimationFrame(() => {
    const sec = document.getElementById(alvo.id);
    if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function switchTab(tabId) {
  // 1. Esconder todos os conteúdos
  document.querySelectorAll(".tab-content").forEach((content) => {
    content.classList.add("hidden");
  });

  // 2. Desativar todos os botões (remover estilo ativo)
  document.querySelectorAll('button[role="tab"]').forEach((btn) => {
    btn.classList.remove("tab-active");
    btn.classList.add("tab-inactive");
    btn.setAttribute("aria-selected", "false");
    btn.setAttribute("tabindex", "-1");
  });

  // 3. Mostrar o conteúdo selecionado
  const selectedContent = document.getElementById("content-" + tabId);
  if (selectedContent) {
    selectedContent.classList.remove("hidden");
    // Reiniciar a animação
    selectedContent.style.animation = "none";
    selectedContent.offsetHeight; /* trigger reflow */
    selectedContent.style.animation = null;
  }

  // 4. Ativar o botão selecionado
  const selectedBtn = document.getElementById("tab-btn-" + tabId);
  if (selectedBtn) {
    selectedBtn.classList.remove("tab-inactive");
    selectedBtn.classList.add("tab-active");
    selectedBtn.setAttribute("aria-selected", "true");
    selectedBtn.removeAttribute("tabindex");
    selectedBtn.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

// ─── SELETORES SEGMENTADOS ───────────────────────────────────────────────
// <div data-seg="grupo"><button data-seg-btn="valor">…  +  [data-seg-panel="grupo:valor"]
function initSegmentos() {
  document.querySelectorAll("[data-seg]").forEach((grupo) => {
    grupo.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-seg-btn]");
      if (!btn) return;
      escolherSegmento(grupo.dataset.seg, btn.dataset.segBtn);
    });
  });
}

function escolherSegmento(grupo, valor) {
  const el = document.querySelector(`[data-seg="${grupo}"]`);
  if (!el) return;
  el.querySelectorAll("[data-seg-btn]").forEach((b) => {
    b.setAttribute(
      "aria-pressed",
      b.dataset.segBtn === valor ? "true" : "false",
    );
  });
  document.querySelectorAll(`[data-seg-panel^="${grupo}:"]`).forEach((p) => {
    p.hidden = p.dataset.segPanel !== `${grupo}:${valor}`;
  });
}

// Instalar a app: abre já nos passos do sistema de quem está a ler.
function escolherSistema() {
  const ua = navigator.userAgent || "";
  if (/android/i.test(ua)) escolherSegmento("os", "android");
  else escolherSegmento("os", "ios");
}
