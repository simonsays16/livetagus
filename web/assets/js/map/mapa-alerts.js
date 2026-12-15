/**
 * mapa-alerts.js
 * Sistema de avisos da página do mapa ao vivo (Fertagus · LiveTagus).
 *
 * Liga o endpoint /v2/alerts (LTApi, api-v2.js) ao mapa:
 *   • Botão flutuante no canto inferior esquerdo, com o número de ativos:
 *       - laranja + ícone de aviso  → existe ≥1 aviso (tipo "aviso"); o
 *                                     número é o dos avisos
 *       - vidro + megafone          → só existem informações; o número é o
 *                                     das informações
 *       - escondido                 → não há nada
 *   • Painel com todos os avisos/informações: o mesmo #details-panel dos
 *     outros painéis do mapa (mapa-info.js).
 *   • Atualiza de 30 em 30 s (MAPA.ALERTS_REFRESH_MS) e sempre que o painel
 *     de avisos abre (mapa-info.js chama refresh()). Pedidos sobrepostos
 *     juntam-se num só.
 *   • Modo de Manutenção: enquanto a API marcar manutenção, o mapa fica
 *     PROIBIDO de pedir à API ao vivo (alucina nesse período). Mostra
 *     um popup bloqueante com o texto da manutenção e dois botões:
 *       - "Mapa Offline"      → força o mapa para modo offline (horários)
 *       - "Horários Offline"  → navega para /horarios
 *
 * Depende de: api-v2.js (LTApi) e mapa-config.js (MAPA.HORARIOS_URL, …)
 * Coordena-se com mapa.js via callbacks (onEnterOffline / onForceOffline /
 * onExitOffline) — este módulo nunca toca diretamente na API ao vivo.
 */

(function () {
  "use strict";

  // ─── ÍCONES (SVG inline → independentes do set de ícones) ────────────
  const SVG = {
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    // No botão, só com informações: um "i" ficava igual ao da legenda e
    // créditos, no canto oposto.
    megaphone:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14"/><path d="M8 6v8"/></svg>',
    external:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>',
    serverCrash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M6 14H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2h-2"/><path d="M6 6h.01"/><path d="M6 18h.01"/><path d="m13 6-4 6h6l-4 6"/></svg>',
  };

  // ─── ESTADO ──────────────────────────────────────────────────────────
  let cb = {};
  let state = { alerts: [], mode: null, maintenance: false };
  let pollId = null;
  let bound = false;

  // ─── HELPERS ─────────────────────────────────────────────────────────
  function el(tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function parseDatePT(str) {
    if (!str || typeof str !== "string" || !str.includes("/")) return null;
    const parts = str.trim().split(" ");
    const dmy = parts[0].split("/");
    if (dmy.length < 3) return null;
    const d = parseInt(dmy[0], 10);
    const m = parseInt(dmy[1], 10);
    const y = parseInt(dmy[2], 10);
    if (!d || !m || !y) return null;
    const date = new Date(y, m - 1, d);
    if (parts[1]) {
      const t = parts[1].split(":");
      date.setHours(parseInt(t[0] || 0, 10), parseInt(t[1] || 0, 10), 0, 0);
    } else {
      date.setHours(0, 0, 0, 0);
    }
    return isNaN(date.getTime()) ? null : date;
  }

  function isMaintenanceActive(mode) {
    if (!mode || typeof mode !== "object") return false;
    const flag = [mode.maintance, mode.maintenance].some(
      (v) => v === true || String(v).toLowerCase() === "true",
    );
    let within = false;
    const s = parseDatePT(mode.datainicio);
    const e = parseDatePT(mode.datafim);
    if (s && e) {
      const now = new Date();
      within = now >= s && now <= e;
    }
    return flag || within;
  }

  // ─── FETCH ───────────────────────────────────────────────────────────
  async function fetchAvisos() {
    try {
      const A = window.LTApi;
      if (!A) throw new Error("api-v2.js em falta");
      const res = await A.get(A.PATHS.alerts);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const mode = data && data.mode ? data.mode : null;
      const alerts = [];
      for (const k in data) {
        if (k === "mode") continue;
        const v = data[k];
        if (v && typeof v === "object" && (v.nome || v.mensagem)) {
          alerts.push(v);
        }
      }
      // Avisos primeiro, informações depois.
      alerts.sort((a, b) => {
        const aw = a.tipo === "aviso" ? 0 : 1;
        const bw = b.tipo === "aviso" ? 0 : 1;
        return aw - bw;
      });
      return { alerts, mode };
    } catch (e) {
      console.warn("[MapaAlerts] /v2/alerts indisponível:", e.message);
      return { alerts: [], mode: null };
    }
  }

  // ─── BOTÃO FLUTUANTE ─────────────────────────────────────────────────
  function renderButton() {
    const btn = document.getElementById("btn-alerts");
    if (!btn) return;

    const total = state.alerts.length;
    if (total === 0) {
      btn.classList.add("lt-hidden");
      btn.setAttribute("aria-hidden", "true");
      btn.innerHTML = "";
      return;
    }

    const avisos = state.alerts.filter((a) => a.tipo === "aviso").length;
    const hasAviso = avisos > 0;
    const n = hasAviso ? avisos : total;

    btn.classList.remove("lt-hidden");
    btn.removeAttribute("aria-hidden");
    btn.classList.toggle("lt-state-aviso", hasAviso);
    btn.setAttribute(
      "aria-label",
      hasAviso
        ? `Ver avisos (${n} ${n === 1 ? "aviso" : "avisos"})`
        : `Ver informações (${n} ${n === 1 ? "informação" : "informações"})`,
    );

    const badge = `<span class="lt-alert-badge${hasAviso ? "" : " lt-alert-badge--info"}" aria-hidden="true">${n}</span>`;
    btn.innerHTML = (hasAviso ? SVG.warn : SVG.megaphone) + badge;
  }

  // ─── ITEM DE AVISO (usado pelo painel, mapa-info.js) ─────────────────
  function buildItem(alert) {
    const isAviso = alert.tipo === "aviso";
    const item = el(
      "div",
      "lt-item " + (isAviso ? "lt-item--aviso" : "lt-item--info"),
    );

    const icon = el("div", "lt-item-icon", isAviso ? SVG.warn : SVG.info);

    const main = el("div", "lt-item-main");

    const top = el("div", "lt-item-top");
    const title = el("h3", "lt-item-title");
    title.textContent = alert.nome || (isAviso ? "Aviso" : "Informação");
    top.appendChild(title);
    if (alert.origem && String(alert.origem).trim() !== "") {
      const chip = el("span", "lt-item-origem");
      chip.textContent = alert.origem;
      top.appendChild(chip);
    }
    main.appendChild(top);

    const msg = el("p", "lt-item-msg", alert.mensagem || "");
    // Liga os <a> embebidos na mensagem em separador novo e estiliza-os.
    msg.querySelectorAll("a").forEach((a) => {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    });
    main.appendChild(msg);

    const link = alert.link && alert.link !== "#" ? alert.link : null;
    if (link) {
      const txt =
        alert.textolink && alert.textolink.trim() ? alert.textolink : "Ver";
      const action = el("a", "lt-item-action center", txt + " " + SVG.external);
      action.href = link;
      action.target = "_blank";
      action.rel = "noopener noreferrer";
      main.appendChild(action);
    }

    item.appendChild(icon);
    item.appendChild(main);
    return item;
  }

  // O painel é o #details-panel partilhado (mapa-info.js).
  function openModal() {
    if (window.MapaInfo) window.MapaInfo.openAvisos();
  }
  function closeModal() {
    if (window.MapaInfo && window.MapaInfo.isOpen("avisos"))
      window.MapaInfo.close();
  }

  // ─── POPUP DE MANUTENÇÃO ─────────────────────────────────────────────
  function showMaintenance(mode) {
    if (document.getElementById("lt-maint")) return;
    const m = mode || {};

    const overlay = el("div", "lt-maint");
    overlay.id = "lt-maint";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const inner = el("div", "lt-maint-inner");
    inner.appendChild(el("div", "lt-maint-icon", SVG.serverCrash));

    const title = el("h1", "lt-maint-title");
    title.textContent = m.titulo || "Manutenção";
    inner.appendChild(title);

    inner.appendChild(el("div", "lt-maint-text", m.texto || ""));

    const actions = el("div", "lt-maint-actions");

    const offlineBtn = el("button", "lt-maint-btn lt-maint-btn--primary");
    offlineBtn.type = "button";
    offlineBtn.textContent = "Mapa Offline";
    offlineBtn.addEventListener("click", () => {
      hideMaintenance();
      if (typeof cb.onForceOffline === "function") cb.onForceOffline();
    });
    actions.appendChild(offlineBtn);

    const horariosBtn = el("a", "lt-maint-btn lt-maint-btn--ghost");
    horariosBtn.href = (MAPA && MAPA.HORARIOS_URL) || "./horarios";
    horariosBtn.textContent = "Horários Offline";
    actions.appendChild(horariosBtn);

    inner.appendChild(actions);
    overlay.appendChild(inner);
    document.body.appendChild(overlay);

    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => overlay.classList.add("lt-open"));
  }

  function hideMaintenance() {
    const overlay = document.getElementById("lt-maint");
    if (!overlay) return;
    overlay.classList.remove("lt-open");
    document.body.style.overflow = "";
    setTimeout(() => overlay.remove(), 500);
  }

  // ─── CICLO DE ATUALIZAÇÃO ────────────────────────────────────────────
  // Um pedido de cada vez: se o painel abre a meio de um ciclo, espera
  // pelo mesmo pedido em vez de fazer outro.
  let emCurso = null;
  function refresh() {
    if (!emCurso) {
      emCurso = atualizar().finally(() => {
        emCurso = null;
      });
    }
    return emCurso;
  }

  async function atualizar() {
    const { alerts, mode } = await fetchAvisos();
    state.alerts = alerts;
    state.mode = mode;

    const wasMaint = state.maintenance;
    state.maintenance = isMaintenanceActive(mode);

    renderButton();
    if (window.MapaInfo) window.MapaInfo.refreshAvisos();

    if (state.maintenance && !wasMaint) {
      // Entra em manutenção → bloqueia a API ao vivo e mostra popup.
      if (typeof cb.onEnterOffline === "function") cb.onEnterOffline();
      showMaintenance(mode);
    } else if (!state.maintenance && wasMaint) {
      // Saiu da manutenção → retoma o modo ao vivo.
      hideMaintenance();
      if (typeof cb.onExitOffline === "function") cb.onExitOffline();
    } else if (state.maintenance && wasMaint) {
      // Continua em manutenção: atualiza o texto se o popup estiver aberto.
      const txt = document.querySelector("#lt-maint .lt-maint-text");
      const ttl = document.querySelector("#lt-maint .lt-maint-title");
      if (txt && mode) txt.innerHTML = mode.texto || "";
      if (ttl && mode) ttl.textContent = mode.titulo || "Manutenção";
    }

    return state.maintenance;
  }

  function startPolling() {
    if (pollId) return;
    const ms = (MAPA && MAPA.ALERTS_REFRESH_MS) || 30_000;
    pollId = setInterval(refresh, ms);
  }

  function stopPolling() {
    if (pollId) {
      clearInterval(pollId);
      pollId = null;
    }
  }

  // ─── INIT ────────────────────────────────────────────────────────────
  async function init(callbacks) {
    cb = callbacks || {};

    const btn = document.getElementById("btn-alerts");
    if (btn && !bound) {
      bound = true;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openModal();
      });
    }

    // Primeiro fetch — síncrono o suficiente para o mapa decidir o modo
    // antes do primeiro pedido à API ao vivo.
    await refresh();
    startPolling();

    // Pausa/retoma o polling com a visibilidade do separador.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopPolling();
      } else {
        refresh();
        startPolling();
      }
    });

    return { maintenance: state.maintenance };
  }

  // ─── EXPORT ──────────────────────────────────────────────────────────
  window.MapaAlerts = {
    init,
    refresh,
    openModal,
    closeModal,
    isMaintenance: () => state.maintenance,
    getAlerts: () => state.alerts.slice(),
    _buildItem: buildItem,
    _parseDatePT: parseDatePT,
    _isMaintenanceActive: isMaintenanceActive,
  };
})();
