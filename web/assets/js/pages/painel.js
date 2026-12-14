/**
 * painel.js  ·  LiveTagus
 * Painel de próximas partidas para ecrãs 16:9 (horizontal e vertical), por
 * exemplo num café perto de uma estação. A estação vem do endereço:
 *   /painel#corroios · /painel#foros-de-amora · /painel#roma-areeiro …
 *
 * Os dados são exatamente os das páginas das estações: Partidas (partidas.js)
 * junta o horário base com o tempo real da v2 (stop/:id), aplica supressões,
 * atrasos previstos e o filtro dos comboios "suspensos". Sem rede, fica o
 * horário. Em manutenção (a API ao vivo não é fiável) mostra só o horário, sem
 * aviso nenhum.
 *
 * Sem menu, título nem avisos: o próximo comboio de cada sentido em grande e,
 * ao lado (ou por baixo, na vertical), os seguintes em linhas, tantas quantas
 * couberem. Nos terminais só há um sentido e esse fica maior.
 *
 * Embarque: quando um comboio está parado nesta estação (Vehicle Stop Status
 * STOPPED_AT do /v2/fertagus/vehicle-positions) e já é a hora de partida do
 * horário, o bloco dele pisca suavemente em negativo. As posições só se pedem quando há um comboio ao
 * vivo perto da hora (de 5 em 5 s, como o mapa); no resto do tempo, nada.
 */
(function () {
  "use strict";

  const REFRESH_MS = 30 * 1000; // dados (o mesmo ritmo das estações)
  const MAINT_MS = 5 * 60 * 1000; // verificar manutenção
  const AGORA_MS = 60 * 1000; // um comboio ao vivo fica em "Agora" até 1 min depois
  const IDLE_MS = 3000; // esconder o cursor
  const POS_MS = 5000; // posições (embarque), o mesmo ritmo do mapa
  const POS_ANTES = 8 * 60 * 1000; // pedir posições a partir de 8 min antes…
  const POS_DEPOIS = 5 * 60 * 1000; // …até 5 min depois da hora prevista
  const VS_STOPPED_AT = 1; // GTFS-RT VehicleStopStatus na v2

  const $ = (s) => document.querySelector(s);
  const heroEl = $("[data-pn-hero]");
  const rowsEl = $("[data-pn-rows]");
  const clockEl = $("[data-pn-clock]");
  const brandEl = $("[data-pn-brand]");

  let station = null;
  let items = [];
  let maint = false;
  let maintTs = 0;
  let sentidos = []; // [{ dir, label, el, id, html }]
  let embarque = new Set(); // ids parados agora nesta estação
  let posAPedir = false;
  let lastRows = "";
  let pedido = null;

  // ─── ESTAÇÃO (pelo #) ─────────────────────────────────────────────────
  const norm = (s) =>
    String(s || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

  function estacaoDoEndereco() {
    const P = window.Partidas;
    let h = window.location.hash.replace(/^#/, "");
    try {
      h = decodeURIComponent(h);
    } catch (_) {}
    const alvo = norm(h);
    if (!P || !alvo) return null;
    return (
      P.STATIONS.find(
        (s) =>
          norm(s.key) === alvo ||
          norm(s.name) === alvo ||
          String(s.apiId) === alvo,
      ) || null
    );
  }

  // ─── DADOS ────────────────────────────────────────────────────────────
  async function emManutencao() {
    const P = window.Partidas;
    if (Date.now() - maintTs < MAINT_MS) return maint;
    maintTs = Date.now();
    try {
      maint = !!(P._fetchMaintenance && (await P._fetchMaintenance()));
    } catch (_) {
      maint = false;
    }
    return maint;
  }

  async function carregar() {
    const P = window.Partidas;
    if (!P || !station) return;
    try {
      let lista;
      if (await emManutencao()) {
        await P._ensureStatic();
        lista = P._buildOfflineForStation(station).sort((a, b) => a.ts - b.ts);
      } else {
        const model = await P._fetchStationModel(station);
        lista = model.items;
      }
      // Os que não param aqui não interessam a quem está à espera.
      items = lista.filter((d) => !d.shortened && isFinite(d.ts));
    } catch (e) {
      console.warn("[painel] falhou:", e && e.message);
    }
    desenhar();
  }

  function agendar() {
    clearTimeout(pedido);
    pedido = setTimeout(async () => {
      if (!document.hidden) await carregar();
      agendar();
    }, REFRESH_MS);
  }

  // ─── EMBARQUE (vehicle-positions) ─────────────────────────────────────
  function precisaPosicoes(now) {
    return (
      !maint &&
      items.some(
        (d) =>
          d.live &&
          !d.suppressed &&
          d.ts > now - POS_DEPOIS &&
          d.ts < now + POS_ANTES,
      )
    );
  }

  async function carregarPosicoes() {
    const A = window.LTApi;
    if (!A || !station || posAPedir) return;
    posAPedir = true;
    const novo = new Set();
    try {
      const res = await A.get(A.PATHS.positions, { key: false });
      if (res.ok) {
        const pl = await res.json();
        for (const id in pl) {
          const p = pl[id];
          if (
            p &&
            p.vs === VS_STOPPED_AT &&
            p.fim !== 1 &&
            String(p.s) === String(station.apiId)
          )
            novo.add(String(id));
        }
      }
    } catch (_) {
      // sem posições, sem embarque: o resto do painel continua igual
    }
    posAPedir = false;
    embarque = novo;
    desenhar();
  }

  function cicloPosicoes() {
    if (document.hidden || !station) return;
    if (precisaPosicoes(Date.now())) carregarPosicoes();
    else if (embarque.size) {
      embarque = new Set();
      desenhar();
    }
  }

  const parado = (d) => embarque.has(String(d.id));

  // Hora de partida do horário (não a prevista). Há estações com paragem
  // técnica (Coina, por exemplo, ~3 min) e a prevista pode trazer um atraso
  // maior do que o real: o piscar só começa quando o comboio está parado E
  // já chegou a hora do horário.
  function partidaHorario(d, now) {
    const P = window.Partidas;
    const hp = d.node && d.node.HoraProgramada;
    const t =
      hp && P && P._parseTimeHHMMSS
        ? P._parseTimeHHMMSS(String(hp), new Date(now))
        : null;
    return t ? t.getTime() : d.ts;
  }

  const aEmbarcar = (d, now) => parado(d) && now >= partidaHorario(d, now);

  // ─── FORMATOS ─────────────────────────────────────────────────────────
  const esc = (s) =>
    String(s == null ? "" : s).replace(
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

  const hhmm = (d) =>
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0");

  // Minutos que faltam (para baixo: "4 min" até faltarem 4 min e 59 s).
  function faltam(dep, now) {
    return Math.floor((dep.ts - now) / 60000);
  }

  function horaProgramada(dep) {
    const p = dep.node && dep.node.HoraProgramada;
    const s = p ? String(p).substring(0, 5) : "";
    return s && !s.startsWith("HH") && s !== dep.timeStr ? s : "";
  }

  // Estado: [classe, texto, ponto ao vivo?]
  function estado(dep) {
    if (dep.suppressed) return ["bad", "Suprimido", false];
    if (dep.perturbacao) return ["warn", "Perturbação", false];
    if (dep.delayMin >= 1) return ["late", `Atraso ${dep.delayMin} min`, false];
    if (dep.live) return ["ok", "A horas", true];
    if (dep.extra) return ["", "Extra", false];
    return ["", "Programado", false];
  }

  function estadoHtml(dep) {
    const [cls, txt, ponto] = estado(dep);
    return `<span class="pn-st ${cls}">${ponto ? '<span class="pn-dot"></span>' : ""}${esc(txt)}</span>`;
  }

  function carsHtml(n) {
    const total = n === 8 ? 8 : 4;
    return `<span class="pn-cars" aria-label="${total} carruagens">${"<i></i>".repeat(total)}</span>`;
  }

  // ─── DESENHO ──────────────────────────────────────────────────────────
  function visiveis(now) {
    // Um comboio parado aqui fica até sair, mesmo que a hora já tenha passado.
    return items.filter((d) =>
      parado(d) ? true : d.live ? d.ts > now - AGORA_MS : d.ts > now - 1000,
    );
  }

  function heroHtml(dep, now, label) {
    const lab = `<span class="pn-label">${esc(label)}</span>`;
    if (!dep) {
      return `
        <div class="pn-top">${lab}<p class="pn-empty">Sem mais comboios<br />por hoje.</p></div>`;
    }
    const m = faltam(dep, now);
    const prog = horaProgramada(dep);
    const n = dep.carriages === 8 ? 8 : 4;
    // Até 1 h: os minutos em grande. Mais do que isso (de madrugada, por
    // exemplo) uma contagem de horas não diz nada: vai a hora em grande.
    const longe = m >= 60;
    let count;
    if (m <= 0) count = `<span class="pn-now">Agora</span>`;
    else if (!longe)
      count = `<span class="pn-num">${m}</span><span class="pn-unit">min</span>`;
    else count = `<span class="pn-num pn-num-hora">${esc(dep.timeStr)}</span>`;
    const quando = longe
      ? `<span class="pn-time">Daqui a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}</span>`
      : `<span class="pn-time">${esc(dep.timeStr)}${prog ? ` <span class="pn-old">${esc(prog)}</span>` : ""}</span>`;
    return `
      <div class="pn-top">
        ${lab}
        <p class="pn-dest">${esc(dep.destino)}</p>
      </div>
      <div class="pn-count">${count}</div>
      <div class="pn-meta">
        ${quando}
        <span class="pn-sep"></span>
        ${longe && !dep.suppressed && !dep.delayMin && !dep.perturbacao ? "" : `${estadoHtml(dep)}<span class="pn-sep"></span>`}
        <span class="pn-cars-txt">${carsHtml(n)}${n} carruagens</span>
      </div>`;
  }

  function linhaHtml(dep, now) {
    const m = faltam(dep, now);
    const prog = horaProgramada(dep);
    let em;
    if (dep.suppressed) em = "—";
    else if (m <= 0) em = "Agora";
    else if (m < 60) em = `${m}<small>min</small>`;
    else em = ""; // a mais de 1 h chega a hora, na primeira coluna
    const cls = dep.suppressed
      ? " sup"
      : aEmbarcar(dep, now)
        ? " pn-board"
        : "";
    return `<div class="pn-row${cls}">
        <span class="pn-time"><span>${esc(dep.timeStr)}</span>${prog && !dep.suppressed ? `<span class="pn-old">${esc(prog)}</span>` : ""}</span>
        <span class="pn-dw"><span class="pn-d">${esc(dep.destino)}</span>${estadoHtml(dep)}</span>
        ${carsHtml(dep.carriages)}
        ${estadoHtml(dep)}
        <span class="pn-in">${em}</span>
      </div>`;
  }

  function desenhar() {
    const now = Date.now();
    clockEl.textContent = hhmm(new Date(now));
    if (!station) return;

    const lista = visiveis(now);
    // Em grande vai, por sentido, o primeiro que ainda vem mesmo (um
    // suprimido não conta). Setúbal e Coina são o mesmo sentido ("margem").
    const herois = [];
    for (const s of sentidos) {
      const dep =
        lista.find((d) => !d.suppressed && sentidoDe(d) === s.dir) || null;
      if (dep) herois.push(dep);
      s.el.classList.toggle("pn-board", !!dep && aEmbarcar(dep, now));
      const h = heroHtml(dep, now, s.label);
      if (h === s.html) continue;
      s.el.innerHTML = h;
      const novo = dep ? dep.id : "";
      if (novo !== s.id) {
        s.el.classList.remove("pn-fade");
        void s.el.offsetWidth; // reinicia a animação
        s.el.classList.add("pn-fade");
        s.id = novo;
      }
      s.html = h;
    }
    const resto = lista.filter((d) => !herois.includes(d)).slice(0, 24);

    const r = resto.map((d) => linhaHtml(d, now)).join("");
    if (r !== lastRows) {
      rowsEl.innerHTML = r;
      lastRows = r;
      cortarLinhas();
    }
  }

  // Só linhas inteiras: as que não cabem saem.
  function cortarLinhas() {
    const fundo = rowsEl.getBoundingClientRect().bottom;
    let cabe = true;
    for (const row of Array.from(rowsEl.children)) {
      row.hidden = false;
      if (cabe && row.getBoundingClientRect().bottom > fundo + 1) cabe = false;
      row.hidden = !cabe;
    }
  }

  // ─── SENTIDOS ─────────────────────────────────────────────────────────
  const sentidoDe = (d) => (d.direction === "margem" ? "margem" : "lisboa");

  // STATIONS vai de sul para norte: Setúbal só tem o sentido Lisboa e
  // Roma-Areeiro só o sentido Setúbal.
  function montarSentidos() {
    const P = window.Partidas;
    const i = P.STATIONS.indexOf(station);
    const lista = [];
    if (i < P.STATIONS.length - 1)
      lista.push({ dir: "lisboa", label: "Sentido Lisboa" });
    if (i > 0) lista.push({ dir: "margem", label: "Sentido Setúbal" });
    heroEl.innerHTML = "";
    heroEl.classList.toggle("pn-one", lista.length < 2);
    sentidos = lista.map((s) => {
      const el = document.createElement("div");
      el.className = "pn-h";
      heroEl.appendChild(el);
      return { ...s, el, id: null, html: "" };
    });
  }

  // ─── ARRANQUE ─────────────────────────────────────────────────────────
  function escolherEstacao() {
    station = estacaoDoEndereco();
    document.body.classList.toggle("pn-nostation", !station);
    items = [];
    embarque = new Set();
    sentidos = [];
    lastRows = "";
    heroEl.innerHTML = "";
    rowsEl.innerHTML = "";
    if (!station) return;
    montarSentidos();
    carregar();
  }

  function marca() {
    brandEl.innerHTML = `<img src="/assets/img/logotransparente.svg" alt="" /><span>Powered by <b>LiveTagus</b></span>`;
  }

  // Ecrã sempre ligado (onde o browser deixa).
  let wakeLock = null;
  async function manterLigado() {
    try {
      if ("wakeLock" in navigator && !document.hidden)
        wakeLock = await navigator.wakeLock.request("screen");
    } catch (_) {
      wakeLock = null;
    }
  }

  // Cursor escondido quando ninguém mexe no rato.
  let idle = null;
  function acordarCursor() {
    document.body.classList.remove("pn-idle");
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.add("pn-idle"), IDLE_MS);
  }

  // Recarrega uma vez por dia, de madrugada (fora de serviço): apanha versões
  // novas do site e limpa a memória de um ecrã ligado semanas a fio.
  function recarregarDeMadrugada() {
    const agora = new Date();
    const alvo = new Date(agora);
    alvo.setHours(3, 30, 0, 0);
    if (alvo <= agora) alvo.setDate(alvo.getDate() + 1);
    setTimeout(() => window.location.reload(), alvo - agora);
  }

  function boot() {
    marca();
    escolherEstacao();
    agendar();
    setInterval(desenhar, 1000);
    setInterval(cicloPosicoes, POS_MS);
    window.addEventListener("hashchange", escolherEstacao);
    window.addEventListener("resize", () => {
      lastRows = "";
      desenhar();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      manterLigado();
      carregar();
    });
    ["mousemove", "pointerdown", "keydown"].forEach((ev) =>
      document.addEventListener(ev, acordarCursor, { passive: true }),
    );
    acordarCursor();
    manterLigado();
    recarregarDeMadrugada();
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
