/**
 * detalhes-comboio.js · LiveTagus
 * ─────────────────────────────────────────────────────────────────────────────
 * Painel de detalhes de um comboio Fertagus — MÓDULO PARTILHADO.
 *
 * Um só painel para todas as páginas. A base é o painel do mapa (era o
 * mapa-details.js), que é o único terminado: bottom sheet em mobile com dois
 * estados ("mini" e "expanded", arrastável), painel lateral em desktop, vidro,
 * cabeçalho com destino/origem, carruagens + ocupação, estado, e o percurso
 * com as ligações intermodais de cada estação.
 *
 * O que muda de página para página entra por "ganchos" (create(cfg)). Sem um
 * gancho, a funcionalidade simplesmente não aparece:
 *
 *   panelId / backdropId  ids do painel e do fundo (por omissão os do mapa:
 *                         "details-panel" / "details-backdrop")
 *   autoMount             true → cria o painel e o fundo se não existirem e
 *                         injeta o CSS do invólucro (páginas sem o mapa.html)
 *   stationName(apiName)  nome bonito de uma estação (ex: "ROMA-AREEIRO")
 *   statusColors          { green, yellow, orange, red, gray }
 *   carriages(train)      { filled, fill } — carruagens pintadas e cor
 *   positionSource(train) "real" | "estimated" | null (null = sem linha)
 *   follow                { isActive(id), toggle(train) }  (só mapa)
 *   vista3d               { disponivel(), isActive(id), toggle(train) }
 *                         (só mapa; o botão "3D" aparece ao seguir)
 *   routeFocus            { start(train), end(), isFocused() } (só mapa)
 *   mapUrl(train)         URL para ver o comboio no mapa (botão "Ver no mapa")
 *   shareUrl(train)       URL a partilhar
 *   getLiveTrain(id)      versão mais fresca do comboio (refresh/acções)
 *   beforeOpen()          fecha outros painéis que partilhem o mesmo DOM
 *   ligacoes              { load(), list(nome) → [{op,name,stopId}],
 *                           preparar?(alvo) → Promise, open(alvo) }
 *                         Fora do mapa: DetalhesComboio.ligacoesPadrao().
 *                         Ao tocar, as partidas do operador ocupam este mesmo
 *                         painel. O alvo leva fromTime (a hora a que o comboio
 *                         lá chega), voltar (função) e aoFechar (função)
 *   defaultState          "mini" | "expanded" (por omissão "mini")
 *   semMini               true → sem estado "mini": abre sempre expandido, não
 *                         há botão para reduzir e arrastar para baixo só fecha
 *                         (app e páginas das estações)
 *   zIndex                só com autoMount: camada do painel e do fundo
 *                         (ex.: acima de um cabeçalho fixo da página)
 *
 * API da instância: open(train, {state, semFoco, onClose, voltar, entrada}) · close() · isOpen() · refresh(train)
 *                   (entrada: chave da estação de onde se abriu o comboio; é a
 *                    entrada proposta no "Seguir Viagem", ver viagem.js)
 *                   (semFoco: true → abre sem foco do percurso; o mapa não se mexe;
 *                    com routeFocus.mostrar/esconder, o trajeto que falta vê-se
 *                    na mesma)
 *                   (voltar: função → botão "Partidas" no cabeçalho. Fecha este
 *                    painel sem animar e chama-a no mesmo instante: quem abriu
 *                    volta a ocupar o mesmo painel, sem descer nem subir)
 *                   (onClose: chamado só quando o UTILIZADOR fecha o painel — X,
 *                    fundo, Escape ou arrasto; não num close() programático
 *                    nem ao saltar para uma ligação)
 *                   getCurrentId() · getModalState() · setState(s)
 *
 * O "train" tem o formato do mapa: { id, numero, origem, destino, nodes
 * (NodesPassagemComboio), carriages, occupancy, isExtra, isSuppressed,
 * isOffline, isPerturbacao, live/isLive, delayMin }.
 *
 * O ESTADO (suprimido, atraso, a horas…) é o painel que o calcula, a partir
 * destes factos e das horas do percurso — nunca do texto de cada página. Assim
 * o mesmo comboio diz o mesmo em todo o lado, e nenhuma página consegue meter
 * texto seu no painel. (statusText só é lido para detetar "perturbação" em
 * quem ainda não manda isPerturbacao, como o mapa.)
 *
 * Um nó com NaoPassa: true é uma estação
 * do trajeto normal que este comboio salta (trajeto anormal): aparece riscada,
 * com "Não passa nesta estação". Com semMapa: true (comboio sem marcador,
 * ex.: programado aberto a partir de uma estação) não há seguir, foco do
 * percurso nem linha de localização. Com foraDeHoje: true (comboio de outro
 * dia) não há "Seguir Viagem".
 */

(function () {
  "use strict";
  if (window.DetalhesComboio) return;

  // ─── HELPERS ───────────────────────────────────────────────────────────

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isMobile() {
    return window.innerWidth < 768;
  }

  const STATUS_COLORS_DEFAULT = {
    green: "#10b981",
    yellow: "#f59e0b",
    orange: "#f97316",
    red: "#ef4444",
    gray: "#71717a",
  };

  const OCCUPANCY_COLORS_DEFAULT = {
    empty: "#3b82f6",
    low: "#10b981",
    medium: "#eab308",
    high: "#ef4444",
    default: "#3b82f6",
    offline: "#71717a",
  };

  // Mesmo critério do mapa-render: a sigla não diz quantas carruagens vão
  // cheias, por isso conta como "sem número" (todas pintadas a azul).
  function carriagesDefault(train) {
    const n = train.carriages || 4;
    const o = train.occupancy;
    const occ = typeof o === "number" && Number.isFinite(o) ? o : null;
    const c =
      (window.MAPA && window.MAPA.OCCUPANCY_COLORS) || OCCUPANCY_COLORS_DEFAULT;
    let fill;
    if (train.isOffline && train.occupancy == null) fill = c.offline;
    else if (occ == null) fill = c.default;
    else if (occ === 0) fill = c.empty;
    else if (occ <= 50) fill = c.low;
    else if (occ <= 85) fill = c.medium;
    else fill = c.high;
    return { filled: occ == null ? n : Math.round((occ / 100) * n), fill };
  }

  function stationNameDefault(apiName) {
    if (
      window.MAPA &&
      typeof window.MAPA.resolveStationByApiName === "function"
    ) {
      const s = window.MAPA.resolveStationByApiName(apiName);
      if (s) return s.name;
    }
    if (
      window.Partidas &&
      typeof window.Partidas.resolveStationByApiName === "function"
    ) {
      const s = window.Partidas.resolveStationByApiName(apiName);
      if (s) return s.name;
    }
    return String(apiName || "").replace(/-A$/, "");
  }

  const LIG_LOGO = {
    ml: { src: "/assets/img/logos/metro.png", nome: "Metro de Lisboa" },
    mts: { src: "/assets/img/logos/mts.png", nome: "Metro Sul do Tejo" },
    cp: { src: "/assets/img/logos/cp.png", nome: "CP" },
    cm: {
      src: "/assets/img/logos/cm-light.svg",
      nome: "Carris Metropolitana",
    },
  };

  function horaDoNo(n) {
    const prog = (n.HoraProgramada || n.HoraPrevista || "").substring(0, 5);
    const prev = (n.HoraPrevista || "").substring(0, 5);
    const atraso = prog && prev && !prev.startsWith("HH") && prev !== prog;
    return {
      mostrar: atraso ? prev : prog,
      riscada: atraso ? prog : "",
      atraso,
    };
  }

  // A hora de chegada como epoch, para o filtro dos outros painéis. Usa a
  // prevista quando existe: é a que vale para quem vai lá mudar de comboio.
  function chegadaEpoch(n) {
    const str =
      n.HoraPrevista && !n.HoraPrevista.startsWith("HH")
        ? n.HoraPrevista
        : n.HoraProgramada;
    if (!str) return null;
    if (window.MapaGeo && window.MapaGeo.parseTimeHHMMSS) {
      try {
        const d = window.MapaGeo.parseTimeHHMMSS(str);
        if (d && isFinite(d.getTime())) return d.getTime();
      } catch (_) {}
    }
    const [h, m, sg] = str.split(":").map(Number);
    if (!isFinite(h) || !isFinite(m)) return null;
    const d = new Date();
    d.setHours(h, m, sg || 0, 0);
    return d.getTime();
  }

  // ─── ESTADO DO COMBOIO ─────────────────────────────────────────────────
  // Igual ao do mapa (mapa-api.js): suprimido → perturbação → atraso → a
  // horas (ao vivo) → programado. O atraso é o da primeira estação servida
  // que o comboio ainda não passou (prevista − programada).

  function segDoDia(str) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(str || ""));
    if (!m) return null;
    return +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0);
  }

  function atrasoDosNos(nodes) {
    const servidas = (nodes || []).filter((n) => n && !n.NaoPassa);
    if (!servidas.length) return 0;
    const n =
      servidas.find((x) => !x.ComboioPassou) || servidas[servidas.length - 1];
    const prog = segDoDia(n.HoraProgramada);
    const prev = segDoDia(n.HoraPrevista);
    if (prog == null || prev == null) return 0;
    let d = prev - prog;
    if (d < -43200) d += 86400; // passou a meia-noite
    if (d > 43200) d -= 86400;
    return Math.floor(d / 60);
  }

  function estadoDoComboio(train) {
    if (train.isSuppressed) return { cor: "red", texto: "Suprimido" };
    if (train.isOffline) return { cor: "gray", texto: "Horário Programado" };
    if (train.isPerturbacao || /perturba/i.test(train.statusText || ""))
      return { cor: "orange", texto: "Possível Perturbação" };
    const live = !!(train.live || train.isLive);
    let atraso = atrasoDosNos(train.nodes);
    // Sem dados ao vivo o percurso vem do horário (prevista = programada);
    // aí vale o atraso que a fonte já conhecia, se o deu.
    if (atraso <= 0 && !live && Number(train.delayMin) > 0)
      atraso = Math.floor(Number(train.delayMin));
    if (atraso > 0)
      return { cor: "yellow", texto: `Atraso ${atraso} min`, atraso };
    if (live) return { cor: "green", texto: "A Horas" };
    return { cor: "green", texto: "Programado" };
  }

  // ─── ÍCONES ────────────────────────────────────────────────────────────
  // Os mesmos desenhos do lucide-icons.js, já em SVG. Antes o painel deixava
  // <i data-lucide> e chamava lucide.createIcons(), que percorre a página
  // INTEIRA a cada abertura e a cada actualização (no mapa, de 5 em 5 s).

  const ICONES = {
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    map: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
    "locate-fixed":
      '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>',
    ban: '<circle cx="12" cy="12" r="10"/><path d="M4.929 4.929 19.07 19.071"/>',
    "wifi-off":
      '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
    "satellite-dish":
      '<path d="M4 10a7.31 7.31 0 0 0 10 10Z"/><path d="m9 15 3-3"/><path d="M17 13a6 6 0 0 0-6-6"/><path d="M21 13A10 10 0 0 0 11 3"/>',
    entrar:
      '<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
    sair: '<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>',
    route:
      '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  };

  function icone(nome, classes) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-${nome} ${classes || ""}" aria-hidden="true">${ICONES[nome] || ""}</svg>`;
  }

  // ─── CSS ───────────────────────────────────────────────────────────────

  // Percurso (igual em todas as páginas).
  function ensureTimelineStyles() {
    if (document.getElementById("lt-dp-tl-styles")) return;
    const el = document.createElement("style");
    el.id = "lt-dp-tl-styles";
    el.textContent = `
    .dp-tl{--dp-line:#3b82f6}
    .dp-row{display:flex;align-items:center;gap:12px;padding:10px 2px;
      border-bottom:1px solid rgba(0,0,0,.06);min-height:48px}
    html.dark .dp-row{border-bottom-color:rgba(255,255,255,.05)}
    .dp-row:last-child{border-bottom:0}
    .dp-rail{position:relative;width:14px;flex-shrink:0;align-self:stretch;
      display:flex;align-items:center;justify-content:center;margin:-10px 0}
    .dp-rail::before{content:"";position:absolute;top:0;bottom:0;width:2px;background:rgba(0,0,0,.1)}
    html.dark .dp-rail::before{background:rgba(255,255,255,.12)}
    .dp-rail.is-todo::before{background:var(--dp-line)}
    .dp-rail.is-from::before{top:50%}
    .dp-rail.is-first::before{top:50%}
    .dp-rail.is-last::before{bottom:50%}
    .dp-dot{position:relative;z-index:1;width:9px;height:9px;border-radius:999px;
      background:#fff;border:2px solid var(--dp-line)}
    html.dark .dp-dot{background:#09090b}
    .dp-dot.is-past{background:rgb(161,161,170);border-color:rgb(161,161,170)}
    html.dark .dp-dot.is-past{background:rgb(82,82,91);border-color:rgb(82,82,91)}
    .dp-dot.is-next{width:12px;height:12px;background:var(--dp-line);
      box-shadow:0 0 0 4px rgba(59,130,246,.18)}
    .dp-name{flex:1;min-width:0}
    .dp-nm{font-size:13px;font-weight:500;color:rgb(24,24,27);white-space:nowrap;
      overflow:hidden;text-overflow:ellipsis;letter-spacing:.01em}
    html.dark .dp-nm{color:#fff}
    .dp-row.is-next .dp-nm{font-weight:700}
    .dp-row.is-past .dp-nm{color:var(--lt-ink-3);text-decoration:line-through;text-decoration-thickness:.5px}
    .dp-tag{display:block;margin-top:2px;font-size:8px;font-weight:700;letter-spacing:.24em;
      text-transform:uppercase;color:var(--lt-ink-3)}
    .dp-tag.is-next{color:var(--dp-line)}
    .dp-sub{display:flex;align-items:center;gap:7px;margin-top:3px}
    .dp-sub .dp-tag{margin-top:0;white-space:nowrap}
    .dp-linha{font-size:10px;font-weight:500;line-height:1.2;color:var(--lt-ink-3);white-space:nowrap}
    .dp-row.is-next .dp-linha{color:var(--dp-line);font-weight:700}
    .dp-ligs{display:flex;align-items:center;gap:4px;flex-shrink:0}
    .dp-lig{width:26px;height:26px;padding:0;display:inline-flex;align-items:center;justify-content:center;
      border-radius:999px;border:1px solid rgba(0,0,0,.55);background:#fff;cursor:pointer;
      transition:transform .12s ease,box-shadow .16s ease}
    html.dark .dp-lig{border-color:rgba(255,255,255,.4)}
    .dp-lig img{width:15px;height:15px;object-fit:contain;display:block}
    .dp-lig:hover{box-shadow:0 2px 8px rgba(0,0,0,.16)}
    .dp-lig:active{transform:scale(.9)}
    .dp-lig:focus-visible{outline:2px solid var(--dp-line);outline-offset:2px}
    .dp-time{flex-shrink:0;min-width:3.2rem;display:flex;flex-direction:column;align-items:flex-end}
    .dp-t{font-size:14px;font-variant-numeric:tabular-nums;color:var(--lt-ink-2)}
    html.dark .dp-t{color:var(--lt-ink-2)}
    .dp-t.is-next{color:var(--dp-line);font-weight:600}
    .dp-t.is-late{color:rgb(217,119,6);font-weight:600}
    html.dark .dp-t.is-late{color:rgb(251,191,36)}
    .dp-row.is-past .dp-t{color:var(--lt-ink-3)}
    .dp-row.is-skip .dp-nm,.dp-row.is-skip .dp-t{color:var(--lt-ink-3);text-decoration:line-through;
      text-decoration-color:rgba(245,158,11,.7)}
    .dp-dot.is-skip{background:transparent;border-color:rgba(245,158,11,.75)}
    .dp-tag.is-skip{color:#b45309}
    html.dark .dp-tag.is-skip{color:#f59e0b}
    .dp-t-old{font-size:9px;color:var(--lt-ink-3);text-decoration:line-through;
      font-variant-numeric:tabular-nums;margin-top:1px}
    .dp-past-toggle{display:flex;align-items:center;justify-content:space-between;width:100%;
      padding:11px 2px;margin-bottom:2px;background:none;border:0;
      border-bottom:1px dashed rgba(0,0,0,.12);font:inherit;cursor:pointer;
      font-size:10px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:var(--lt-ink-3)}
    html.dark .dp-past-toggle{border-bottom-color:rgba(255,255,255,.1);color:var(--lt-ink-3)}
    .dp-past-toggle:hover{color:rgb(24,24,27)}
    html.dark .dp-past-toggle:hover{color:#fff}
    .dp-past-n{display:inline-block;margin-left:.4rem;padding:1px 6px;border-radius:999px;
      background:rgba(0,0,0,.06);font-size:9px;letter-spacing:.05em}
    html.dark .dp-past-n{background:rgba(255,255,255,.08)}
    .dp-chev{transition:transform .2s ease}
    .dp-past-toggle[aria-expanded="false"] .dp-chev{transform:rotate(180deg)}
    .dp-past{padding-bottom:4px;border-bottom:1px dashed rgba(0,0,0,.12)}
    html.dark .dp-past{border-bottom-color:rgba(255,255,255,.1)}
    /* Zona de toque de 40px à volta do logótipo de 26, sem mexer no desenho */
    .dp-lig{position:relative}
    .dp-lig::after{content:"";position:absolute;inset:-10px -2px}
    .dp-lig.is-busy{opacity:.45;pointer-events:none}
    /* "Seguir Viagem" (viagem.js): por baixo dos botões do cabeçalho */
    .dp-de{margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:32px}
    .dp-de p{margin:0;min-width:0}
    /* O contorno e as letras do painel ("Mais detalhes", "Entras em"): sem
       cheios. O azul do símbolo é o do percurso. */
    .dp-vou{position:relative;flex:none;display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 11px;
      background:none;border:1px solid var(--lt-line-strong);border-radius:0;cursor:pointer;font:inherit;font-size:9px;
      font-weight:700;letter-spacing:.2em;text-transform:uppercase;line-height:1;color:var(--lt-ink);white-space:nowrap;
      transition:border-color .15s ease,color .15s ease}
    .dp-vou::after{content:"";position:absolute;inset:-2px -8px -12px}
    .dp-vou svg{flex:none;width:13px;height:13px;color:#2563eb}
    html.dark .dp-vou svg{color:#60a5fa}
    .dp-vou.is-on{color:var(--lt-ink-2)}
    @media (hover:hover){.dp-vou:hover{border-color:var(--lt-ink);color:var(--lt-ink)}}
    .dp-vou:focus-visible,.dp-vg button:focus-visible,.dp-marca:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
    .dp-vou[disabled]{opacity:.5;cursor:default}
    .dp-vg{margin:-6px 0 14px}
    /* Origem da localização: só o símbolo, ao lado do número */
    .dp-pos{display:inline-flex;flex:none;color:var(--lt-ink-3)}
    .dp-pos.is-real{color:rgb(5,150,105)}
    html.dark .dp-pos.is-real{color:rgb(52,211,153)}
    .dp-pos svg{width:12px;height:12px}
    .dp-vg-slots{display:flex;border:1px solid var(--lt-line-strong)}
    .dp-vg-slots button{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:9px;min-height:56px;padding:7px 10px;
      background:none;border:0;border-radius:0;cursor:pointer;font:inherit;text-align:left;color:var(--lt-ink)}
    .dp-vg-slots button+button{border-left:1px solid var(--lt-line-strong)}
    .dp-vg-slots button:hover{background:var(--lt-hover)}
    .dp-vg-slots [aria-pressed="true"]{box-shadow:inset 0 -2px #3b82f6}
    .dp-vg-slots svg{flex:none;width:17px;height:17px;color:var(--lt-ink-3)}
    .dp-vg-slots [aria-pressed="true"] svg{color:#3b82f6}
    .dp-vg-slots small{display:block;font-size:12px;line-height:1.2;color:var(--lt-ink-3)}
    .dp-vg-slots b{display:block;margin-top:2px;font-size:14px;line-height:1.2;font-weight:600;letter-spacing:-.015em;
      overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .dp-vg-slots .is-vazio b{font-weight:500;color:var(--lt-ink-3)}
    .dp-vg-nota{margin:9px 0 0;font-size:13px;line-height:1.4;color:var(--lt-ink-3)}
    /* Entrar e sair: o símbolo ocupa o lugar do ponto na linha. As ligações e
       a hora não se mexem. Cheio, é a estação escolhida. */
    .dp-marca,.dp-marcada{position:absolute;z-index:2;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;
      display:flex;align-items:center;justify-content:center;padding:0;background:none;border:0;color:var(--dp-line)}
    .dp-marca{cursor:pointer}
    .dp-marca::before,.dp-marcada::before{content:"";position:absolute;inset:9px;border-radius:999px;background:#fff;
      border:1.5px solid var(--dp-line)}
    html.dark .dp-marca::before{background:#09090b}
    .dp-marcada{pointer-events:none;color:#fff}
    .dp-marcada::before,html.dark .dp-marcada::before{background:var(--dp-line)}
    .dp-marca svg,.dp-marcada svg{position:relative;width:14px;height:14px}
    @media (hover:hover){.dp-marca:hover{color:#fff}.dp-marca:hover::before,html.dark .dp-marca:hover::before{background:var(--dp-line)}}
    .dp-row.is-escolher{cursor:pointer}
    .dp-row.is-fora{opacity:.5}
    .dp-row.is-fora .dp-rail::before{background:rgba(127,127,135,.3)}
    @media (max-width:339.98px){.dp-vg-slots button{padding:7px 7px;gap:7px}.dp-vg-slots b{font-size:13px}.dp-vou{padding:0 9px;letter-spacing:.14em}.dp-de{gap:8px}}
    /* Roma-Areeiro tem quatro ligações: em 320px o nome ficava cortado */
    @media (max-width:359.98px){.dp-marca::before,.dp-marcada::before{inset:11px}.dp-row{gap:8px}.dp-ligs{gap:2px}.dp-lig{width:24px;height:24px}.dp-time{min-width:2.5rem}
      .dp-sub{gap:5px}.dp-sub .dp-tag{letter-spacing:.12em}}
    .dp-pill{position:absolute;left:50%;bottom:calc(16px + env(safe-area-inset-bottom,0px));
      z-index:5;transform:translate(-50%,8px);opacity:0;pointer-events:none;
      max-width:calc(100% - 32px);padding:8px 14px;border-radius:999px;
      background:rgba(24,24,27,.92);color:#fff;font-size:11px;font-weight:600;
      letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      box-shadow:0 6px 20px -6px rgba(0,0,0,.4);transition:opacity .18s ease,transform .18s ease}
    html.dark .dp-pill{background:rgba(250,250,250,.94);color:#09090b}
    .dp-pill.is-on{opacity:1;transform:translate(-50%,0)}
    .dp-st{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0}
    .dp-note{display:block;font-size:9px;line-height:1.25;font-weight:500;letter-spacing:.01em;
      color:var(--lt-ink-3);opacity:.85}
    .dp-voltar{display:inline-flex;align-items:center;gap:4px;margin:0 0 8px -3px;padding:4px 0;
      background:none;border:0;cursor:pointer;font:inherit;font-size:10px;font-weight:700;
      letter-spacing:.2em;text-transform:uppercase;color:var(--lt-ink-3,#71717a);position:relative}
    .dp-voltar::after{content:"";position:absolute;inset:-9px -14px}
    .dp-voltar:hover{color:#18181b} html.dark .dp-voltar:hover{color:#fff}`;
    document.head.appendChild(el);
  }

  // Invólucro do painel (só para páginas sem o CSS do mapa.html). É uma cópia
  // das regras do #details-panel do mapa.html: o painel tem de ser IGUAL.
  function ensureShellStyles(panelId, backdropId, zIndex, semMini) {
    const id = "lt-dp-shell-styles-" + panelId;
    if (document.getElementById(id)) return;
    const P = "#" + panelId;
    const B = "#" + backdropId;
    const el = document.createElement("style");
    el.id = id;
    el.textContent = `
    ${P}{transition:transform .36s cubic-bezier(.22,.61,.36,1),height .32s cubic-bezier(.22,.61,.36,1),visibility 0s linear 0s;
      overscroll-behavior:contain;-webkit-overflow-scrolling:touch;will-change:transform;
      overflow-y:auto!important}
    ${P}[data-state="closed"]{visibility:hidden;transition:transform .36s cubic-bezier(.22,.61,.36,1),height .32s cubic-bezier(.22,.61,.36,1),visibility 0s linear .36s}
    ${B}{transition:opacity .3s ease}
    /* As ligações escurecem o fundo, o comboio não: aqui o painel é o mesmo e
       não pode mudar de cor de um para o outro. */
    @media (max-width:767.98px){${B}{opacity:0!important}}
    ${zIndex != null ? `${P},${B}{z-index:${Number(zIndex)}}` : ""}
    @media (max-width:767.98px){
      ${P}{left:0;right:0;bottom:0;height:50dvh;max-height:92dvh}
      ${P}[data-state="mini"]{height:max(clamp(250px,36dvh,310px),min(var(--dp-mini-min,0px),60dvh))}
      ${P}[data-state="expanded"]{height:92dvh}
      ${P}[data-state="station"]{height:92dvh}
      ${P}[data-state="closed"]{height:${semMini ? "92dvh" : "max(clamp(250px,36dvh,310px),min(var(--dp-mini-min,0px),60dvh))"}}
      ${P}[data-state="mini"] .dp-expanded-content{display:none}
    }
    @media (min-width:768px){
      ${P}{left:auto;right:2rem;bottom:2rem;top:auto;width:440px;max-height:80dvh;height:auto}
      ${P}[data-state="mini"],${P}[data-state="expanded"],${P}[data-state="station"]{height:auto}
      ${P}>.lt-shell{max-height:calc(80dvh - 2px)}
      ${P}[data-state="closed"]{transform:translateY(calc(100% + 4rem))!important;pointer-events:none}
      ${P} .dp-expanded-content{display:block}
      ${P} .dp-toggle-wrap{display:none}
      ${P} .dp-handle{display:none}
    }
    ${P} .dp-handle{height:22px;display:flex;align-items:center;justify-content:center;cursor:grab;
      touch-action:none;user-select:none;-webkit-user-select:none}
    ${P} .dp-handle:active{cursor:grabbing}
    @media (min-width:768px){${P} .dp-handle{display:none}}
    ${P} .dp-handle-pill{width:38px;height:4px;border-radius:999px;background:var(--lt-line-strong);
      transition:background .2s ease}
    ${P} .dp-header,${P} .dp-mini-content{touch-action:none}
    ${P} .dp-toggle-chevron{transition:transform .28s cubic-bezier(.22,.61,.36,1);transform:rotate(0deg)}
    ${P} [data-details-scroll]{scrollbar-width:thin;scrollbar-color:rgba(161,161,170,.25) transparent}
    ${P} [data-details-scroll]::-webkit-scrollbar{width:4px}
    ${P} [data-details-scroll]::-webkit-scrollbar-thumb{background:rgba(161,161,170,.25);border-radius:2px}
    body.is-ios ${P} .pb-safe-ios{padding-bottom:env(safe-area-inset-bottom)}
    ${P} .cm-logo-light{display:block}
    ${P} .cm-logo-dark,html.dark ${P} .cm-logo-light{display:none}
    html.dark ${P} .cm-logo-dark{display:block}
    @media (prefers-reduced-motion:reduce){
      ${P},${P} .dp-toggle-chevron{animation:none!important;transition:none!important}
    }
    ${P}{
      --lt-glass:rgba(250,250,251,.74);--lt-edge:rgba(255,255,255,.75);
      --lt-shadow:0 -12px 40px -14px rgba(0,0,0,.28);--lt-blur:blur(28px) saturate(175%);
      --lt-ink:#09090b;--lt-ink-2:#27272a;--lt-ink-3:#52525b;
      --lt-line:rgba(9,9,11,.09);--lt-line-strong:rgba(9,9,11,.2);--lt-hover:rgba(9,9,11,.045);
      color:var(--lt-ink)}
    html.dark ${P}{
      --lt-glass:rgba(20,20,24,.74);--lt-edge:rgba(255,255,255,.09);
      --lt-shadow:0 -12px 40px -14px rgba(0,0,0,.7);--lt-blur:blur(28px) saturate(140%);
      --lt-ink:#fafafa;--lt-ink-2:#e4e4e7;--lt-ink-3:#a1a1aa;
      --lt-line:rgba(255,255,255,.08);--lt-line-strong:rgba(255,255,255,.22);--lt-hover:rgba(255,255,255,.05)}
    @supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){
      ${P}{--lt-glass:rgba(250,250,251,.97)} html.dark ${P}{--lt-glass:rgba(20,20,24,.97)}
    }
    @media (prefers-reduced-transparency:reduce){
      ${P}{--lt-glass:rgba(250,250,251,.97)} html.dark ${P}{--lt-glass:rgba(20,20,24,.97)}
    }
    ${P}.lt-glass{background:var(--lt-glass);-webkit-backdrop-filter:var(--lt-blur);backdrop-filter:var(--lt-blur)}
    @media (max-width:767.98px){
      ${P}.lt-glass{border:0;border-top:1px solid var(--lt-edge);border-radius:20px 20px 0 0;box-shadow:var(--lt-shadow)}
    }
    @media (min-width:768px){
      ${P}.lt-glass{border:1px solid var(--lt-edge);border-radius:18px;
        box-shadow:0 24px 60px -24px rgba(0,0,0,.35),0 2px 8px rgba(0,0,0,.06)}
      html.dark ${P}.lt-glass{box-shadow:0 24px 60px -20px rgba(0,0,0,.8),0 2px 8px rgba(0,0,0,.4)}
    }
    html:not(.dark) ${P} :is(.text-zinc-400,.text-zinc-500,.text-zinc-600,.text-gray-400,.text-gray-500){color:var(--lt-ink-3)}
    html:not(.dark) ${P} :is(.text-zinc-700,.text-zinc-800){color:var(--lt-ink-2)}
    html.dark ${P} :is(.dark\\:text-zinc-400,.dark\\:text-zinc-500,.dark\\:text-zinc-600,.dark\\:text-zinc-700){color:var(--lt-ink-3)}
    html.dark ${P} :is(.dark\\:text-zinc-300,.dark\\:text-zinc-200){color:var(--lt-ink-2)}
    html.dark ${P} :is(.text-zinc-400,.text-zinc-500,.text-zinc-600):not([class*="dark:text-"]){color:var(--lt-ink-3)}
    html:not(.dark) ${P} :is(.hover\\:text-zinc-900,.hover\\:text-zinc-700):hover{color:var(--lt-ink)}
    html.dark ${P} .dark\\:hover\\:text-white:hover{color:var(--lt-ink)}
    html:not(.dark) ${P} :is(.border-zinc-100,.border-zinc-200){border-color:var(--lt-line)}
    html.dark ${P} :is(.dark\\:border-zinc-800,.dark\\:border-zinc-900){border-color:var(--lt-line)}
    html:not(.dark) ${P} :is(.text-blue-600,.text-blue-500){color:#1d4ed8}
    html:not(.dark) ${P} :is(.text-emerald-500,.text-emerald-600,.text-green-600){color:#046c4e}
    html:not(.dark) ${P} :is(.dp-tag.is-next,.dp-t.is-next){color:#1d4ed8}
    html.dark ${P} :is(.dp-tag.is-next,.dp-t.is-next){color:#60a5fa}
    ${P} .lt-occ{color:var(--occ);font-weight:700}
    html:not(.dark) ${P} .lt-occ{color:color-mix(in srgb,var(--occ) 55%,#000)}
    html.dark ${P} .lt-occ{color:color-mix(in srgb,var(--occ) 72%,#fff)}`;
    document.head.appendChild(el);
  }

  // ═══ LIGAÇÕES DA FERTAGUS (páginas sem o mapa) ═══════════════════════════
  // O mesmo ficheiro que o mapa e a página da estação usam. Devolve, por
  // estação, os operadores com ligação, já com os códigos dos logótipos.
  const LIGACOES_JSON = "/data/json/ligacoes_atualizado.json";
  const LIG_TIPO_OP = { metro: "ml", mts: "mts", cp: "cp", cm: "cm" };
  // Ordem das ligações em todos os painéis: a do mapa (MTS, Metro, CP,
  // Carris Metropolitana). O ficheiro de ligações traz cada estação por
  // outra ordem, por isso sem isto a app, a estação e os horários diferiam.
  const LIG_ORDEM = { mts: 0, ml: 1, cp: 2, cm: 3 };
  const ordemLig = (op) => (op in LIG_ORDEM ? LIG_ORDEM[op] : 9);
  const ordenarLig = (alvos) =>
    alvos
      .filter((a) => LIG_LOGO[a.op])
      .map((a, k) => ({ a, k }))
      .sort((x, y) => ordemLig(x.a.op) - ordemLig(y.a.op) || x.k - y.k)
      .map(({ a }) => a);
  let ligMapa = null;
  let ligPromessa = null;

  function normEstacao(v) {
    return String(v == null ? "" : v)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/-A$/, "")
      .replace(/[^A-Z0-9]+/g, " ")
      .trim();
  }

  function carregarLigacoes() {
    if (ligMapa) return Promise.resolve(ligMapa);
    if (ligPromessa) return ligPromessa;
    // No mapa, o pedido é partilhado com os outros módulos (mapa-config.js).
    ligPromessa = (
      window.LTLigacoes
        ? window.LTLigacoes()
        : fetch(LIGACOES_JSON).then((r) => (r.ok ? r.json() : null))
    )
      .then((data) => {
        const m = new Map();
        for (const id in data || {}) {
          const e = data[id];
          if (!e || !e.name || !e.ligacoes) continue;
          const tipos = Object.keys(e.ligacoes).filter(
            (t) => (e.ligacoes[t] || []).length && LIG_TIPO_OP[t],
          );
          if (tipos.length) m.set(normEstacao(e.name), { id, tipos });
        }
        ligMapa = m;
        return m;
      })
      .catch(() => {
        ligMapa = new Map();
        return ligMapa;
      });
    return ligPromessa;
  }

  function ligacoesDaEstacao(nome) {
    if (!ligMapa) return [];
    const e = ligMapa.get(normEstacao(nome));
    if (!e) return [];
    const out = [];
    for (const t of e.tipos) {
      const op = LIG_TIPO_OP[t];
      if (op === "cp")
        out.push({
          op,
          name: nome,
          stopId: "94_" + (CP_STOP[e.id] || e.id).slice(2),
        });
      else if (op === "cm") out.push({ op, name: nome });
      else
        for (const n of (LIG_NOMES[op] || {})[e.id] || [])
          out.push({ op, name: n });
    }
    return out;
  }

  // Como a mesma estação se chama no Metro e no MTS, e os dois códigos que na
  // CP não são os da IP (o mesmo cruzamento do mapa-gtfs-horarios.js).
  const LIG_NOMES = {
    mts: { 9417087: ["Pragal"], 9417137: ["Corroios"] },
    ml: {
      9466076: ["Jardim Zoológico"],
      9466050: ["Entre Campos"],
      9466035: ["Areeiro", "Roma"],
    },
  };
  const CP_STOP = { 9467033: "9460004", 9468098: "9468080" };

  // Ligações fora do mapa: os painéis são os mesmos do mapa, carregados só
  // quando se toca num logótipo (a Carris à parte, que é a maior).
  const SRC_HORARIOS = "/assets/js/map/mapa-gtfs-horarios.js";
  const SRC_CM = "/assets/js/map/mapa-cm.js";
  const scripts = new Map();
  function carregarScript(src, pronto) {
    if (pronto()) return Promise.resolve();
    if (!scripts.has(src))
      scripts.set(
        src,
        new Promise((ok, erro) => {
          const s = document.createElement("script");
          s.src = src;
          s.async = true;
          s.onload = () => (pronto() ? ok() : erro(new Error(src)));
          s.onerror = () => {
            scripts.delete(src); // deixa tentar outra vez
            s.remove();
            erro(new Error(src));
          };
          document.head.appendChild(s);
        }),
      );
    return scripts.get(src);
  }

  function ligacoesPadrao() {
    return {
      load: carregarLigacoes,
      list: ligacoesDaEstacao,
      preparar: (alvo) =>
        alvo.op === "cm"
          ? carregarScript(SRC_CM, () => !!window.MapaCM).then(() =>
              window.MapaCM.prepararSemMapa(),
            )
          : carregarScript(SRC_HORARIOS, () => !!window.GtfsHorarios),
      open: (alvo) => {
        if (alvo.op === "cm") return window.MapaCM.openEstacao(alvo.name, alvo);
        const G = window.GtfsHorarios;
        return alvo.stopId
          ? G.openStop(alvo.op, alvo.stopId, alvo)
          : G.open(
              { name: alvo.name },
              Object.assign({ operator: alvo.op }, alvo),
            );
      },
    };
  }

  // ═══ INSTÂNCIA ══════════════════════════════════════════════════════════

  function create(cfg) {
    cfg = cfg || {};
    const panelId = cfg.panelId || "details-panel";
    const backdropId = cfg.backdropId || "details-backdrop";
    const stationName = cfg.stationName || stationNameDefault;
    const statusColors = cfg.statusColors || STATUS_COLORS_DEFAULT;
    const carriagesOf = cfg.carriages || carriagesDefault;
    const lig = cfg.ligacoes || null;
    const semMini = !!cfg.semMini;

    let panel, backdrop;
    let currentTrainId = null;
    let currentState = "closed"; // 'closed' | 'mini' | 'expanded'
    let aoFechar = null; // opts.onClose do open() em curso
    let voltarFn = null; // opts.voltar do open() em curso
    let optsAbertura = null; // o opts inteiro, para voltar de uma ligação
    let entradaKey = null; // opts.entrada
    let escolher = null; // "entra" | "sai": o que as estações do percurso marcam
    let soTrajeto = false; // semFoco com o trajeto à vista (routeFocus.mostrar)
    let dragActive = false;
    let dragStartY = 0;
    let dragLastY = 0;
    let dragStartState = null;
    let dragStartHeightPx = 0;
    let dragPointerId = null;
    let dragAttached = false;
    let dragMode = null; // null | "up" (a crescer a partir do mini)
    let dragRaf = 0;
    let dragTr = 0; // translateY aplicado no último frame
    let dragExpH = 0; // altura posta durante um arrasto para cima
    let dragPrevY = 0;
    let dragPrevT = 0;
    let dragVel = 0; // px/ms, positivo = para baixo
    let refreshPendente = null; // refresh() pedido a meio de um arrasto
    let ultimoHtml = ""; // o que está desenhado (refresh sem mudanças = nada)
    let alturaPresa = null; // fecho sem animar a altura (ver close())
    let animEstado = null; // mini ⇄ expandido em curso (ver animarAltura)
    let miniMedido = 0; // altura que o conteúdo do mini precisa (ver medirMini)
    let pillTimer = null;

    // Estado da linha "Ver paragens anteriores", por comboio. Sobrevive aos
    // refresh() periódicos, que redesenham o painel inteiro.
    const passadasAbertas = new Set();

    // O último comboio desenhado neste painel. A fonte "viva" (getLiveTrain)
    // é a mais fresca, mas um comboio pode deixar de vir na API com o painel
    // ainda aberto — e aí os botões deixavam de responder.
    let ultimoComboio = null;

    function ensureElements() {
      if (panel && backdrop) return;
      panel = document.getElementById(panelId);
      backdrop = document.getElementById(backdropId);
      if ((!panel || !backdrop) && cfg.autoMount) {
        if (!backdrop) {
          backdrop = document.createElement("div");
          backdrop.id = backdropId;
          backdrop.className =
            "hidden fixed inset-0 z-30 bg-black/40 opacity-0 pointer-events-none";
          document.body.appendChild(backdrop);
        }
        if (!panel) {
          panel = document.createElement("div");
          panel.id = panelId;
          panel.className =
            "lt-glass fixed z-30 translate-y-full overflow-hidden";
          panel.dataset.state = "closed";
          panel.setAttribute("role", "dialog");
          panel.setAttribute("aria-modal", "true");
          document.body.appendChild(panel);
        }
      }
      if (cfg.autoMount)
        ensureShellStyles(panelId, backdropId, cfg.zIndex, semMini);
      if (!panel || !backdrop) {
        console.error("[DetalhesComboio] Elementos DOM ausentes");
      }
    }

    function shareUrlOf(train) {
      if (typeof cfg.shareUrl === "function") return cfg.shareUrl(train);
      try {
        const base = window.location.origin + window.location.pathname;
        return `${base}#${encodeURIComponent(train.id)}`;
      } catch (_) {
        return `https://livetagus.pt/mapa#${train.id}`;
      }
    }

    // ─── BUILDERS DE BLOCOS ──────────────────────────────────────────────

    /** Carruagens + ocupação compactados numa célula. */
    function combinedCarriagesHtml(train) {
      const count = train.carriages || 4;
      const c = carriagesOf(train);
      const filled = c.filled;
      const fill = c.fill;
      const blocks = [];
      for (let i = 0; i < count; i++) {
        const on = i < filled;
        blocks.push(
          `<div class="h-1.5 flex-1" style="background-color:${on ? fill : "rgba(161,161,170,.25)"}"></div>`,
        );
      }
      const LABELS = {
        MB: "Muito Baixa",
        B: "Baixa",
        M: "Média",
        A: "Média Alta",
        MA: "Muito Alta",
      };
      const occ = train.occupancy;
      let occupancyPart = "";
      if (occ != null) {
        // As carruagens ficam azuis com a sigla; o texto mantém a cor do nível.
        const SIGLA_COR = {
          MB: "#10b981",
          B: "#22c55e",
          M: "#eab308",
          A: "#f97316",
          MA: "#ef4444",
        };
        const cor = typeof occ === "string" ? SIGLA_COR[occ] || fill : fill;
        const txt = typeof occ === "string" ? LABELS[occ] || occ : `${occ}%`;
        occupancyPart = ` / Ocp. <span class="lt-occ" style="--occ:${cor}">${txt}</span>`;
      }
      return `
      <div class="flex flex-col">
        <span class="text-[11px] text-zinc-500 font-medium leading-none">${count} carruagens${occupancyPart}</span>
        <div class="mt-2 flex gap-[2px]">${blocks.join("")}</div>
        ${occ != null ? `<span class="dp-note" style="margin-top:6px">Ocupação Estimada</span>` : ""}
      </div>`;
    }

    /** Status chip, para a coluna direita do mini. O estado é calculado
     *  aqui (estadoDoComboio), não vem escrito pela página. Sem
     *  backdrop-blur: por cima do vidro do painel não se via diferença, e
     *  era um segundo desfoque a recalcular em cada frame. */
    function statusNextStationHtml(train) {
      const e = estadoDoComboio(train);
      const ring = statusColors[e.cor] || statusColors.gray;
      const pulse = e.cor === "orange" || e.cor === "red";
      return `
      <div class="dp-st">
        <div class="inline-flex items-center gap-2 px-3 py-1.5 border border-zinc-200 dark:border-zinc-800 rounded-full bg-white/40 dark:bg-zinc-900/40">
          <span class="block w-1.5 h-1.5 rounded-full ${pulse ? "animate-pulse" : ""}" style="background-color:${ring}; box-shadow:0 0 6px ${ring}"></span>
          <span class="text-[9px] font-bold tracking-[0.2em] uppercase text-zinc-700 dark:text-zinc-300">${escapeHtml(e.texto)}</span>
        </div>
        ${e.atraso ? `<span class="dp-note" style="padding-left:2px">Estimativa, pode ser recuperado</span>` : ""}
      </div>`;
    }

    // ─── TIMELINE ──────────────────────────────────────────────────────
    //
    // Trilho à esquerda, nome ao meio, hora encostada à direita. As estações
    // já passadas ficam fechadas numa linha só — são as que menos interessam
    // e, a meio do percurso, empurravam a próxima estação para fora do ecrã.
    //
    // Antes da hora, um botão por cada ligação intermodal da estação: abre as
    // partidas desse operador, já filtradas pela hora de chegada.

    function ligacoesHtml(nomeEstacao, n) {
      if (!lig || typeof lig.list !== "function") return "";
      let alvos = [];
      try {
        alvos = lig.list(nomeEstacao) || [];
      } catch (_) {
        alvos = [];
      }
      if (!alvos.length) return "";
      const ts = chegadaEpoch(n);
      return ordenarLig(alvos)
        .map((a) => {
          const l = LIG_LOGO[a.op];
          return `<button type="button" class="dp-lig" data-dp-lig="1"
          data-op="${a.op}" data-name="${escapeHtml(a.name || "")}"
          data-stop="${escapeHtml(a.stopId || "")}" data-ts="${ts || ""}"
          title="${escapeHtml(l.nome)} a partir da chegada"
          aria-label="Ver ${escapeHtml(l.nome)} em ${escapeHtml(a.name || nomeEstacao)} a partir da chegada">
          <img src="${l.src}" alt="" data-dp-lig-img></button>`;
        })
        .join("");
    }

    function linhaHtml(train, n, i, nodes, opts) {
      const nome = stationName(n.NomeEstacao) || n.NomeEstacao;
      const passou = n.ComboioPassou;
      // As estações saltadas (NaoPassa) não contam para "próxima", "partida"
      // nem "chegada": só as servidas.
      let ant = null;
      for (let k = i - 1; k >= 0; k--) {
        if (!nodes[k].NaoPassa) {
          ant = nodes[k];
          break;
        }
      }
      const servidas = nodes.filter((x) => !x.NaoPassa);
      const proxima = !n.NaoPassa && !passou && (!ant || ant.ComboioPassou);
      const h = horaDoNo(n);
      const atraso = h.atraso && !train.isSuppressed;

      const trilho = [
        "dp-rail",
        i === 0 ? "is-first" : "",
        i === nodes.length - 1 ? "is-last" : "",
        !passou ? "is-todo" : "",
        proxima ? "is-from" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const bola = [
        "dp-dot",
        passou ? "is-past" : "",
        proxima ? "is-next" : "",
        !passou && !proxima ? "is-on" : "",
      ]
        .filter(Boolean)
        .join(" ");

      if (n.NaoPassa) {
        return `
      <div class="dp-row is-skip">
        <span class="${trilho}"><span class="dp-dot is-skip"></span></span>
        <div class="dp-name">
          <p class="dp-nm">${escapeHtml(nome)}</p>
          <span class="dp-tag is-skip">Não passa nesta estação</span>
        </div>
        <div class="dp-time"><span class="dp-t">${h.mostrar || "--:--"}</span></div>
      </div>`;
      }

      // A viagem de quem disse que vai neste comboio (viagem.js).
      const vg = opts.viagem;
      const k = vg ? vg.chave(n) : null;
      const eEntra = !!k && k === vg.entra;
      const eSai = !!k && k === vg.sai;
      const fora = !!vg && (i < vg.iE || (vg.iS >= 0 && i > vg.iS));
      const marca = vg && k ? vg.marca(i, k, passou) : "";

      const etiqueta = eEntra
        ? `<span class="dp-tag is-next">Entras aqui</span>`
        : eSai
          ? `<span class="dp-tag is-next">Sais aqui</span>`
          : proxima
            ? `<span class="dp-tag is-next">Próxima</span>`
            : n === servidas[servidas.length - 1]
              ? `<span class="dp-tag">Chegada</span>`
              : n === servidas[0]
                ? `<span class="dp-tag">Partida</span>`
                : "";

      // Linha (plataforma) em que para. Numa estação já passada não serve.
      const escolhida =
        eEntra || eSai
          ? `<span class="dp-marcada">${icone(eSai ? "sair" : "entrar")}</span>`
          : "";
      const linha =
        n.Linha && !passou && !train.isSuppressed
          ? `<span class="dp-linha">Linha ${escapeHtml(n.Linha)}</span>`
          : "";

      // Ligações só onde ainda há viagem a fazer: numa estação já passada o
      // filtro "a partir da chegada" não filtrava nada.
      const ligs = !passou && !opts.semLigacoes ? ligacoesHtml(nome, n) : "";

      return `
      <div class="dp-row ${passou ? "is-past" : ""} ${proxima ? "is-next" : ""}${fora && !marca ? " is-fora" : ""}${marca ? " is-escolher" : ""}">
        <span class="${trilho}">${marca || escolhida || `<span class="${bola}"></span>`}</span>
        <div class="dp-name">
          <p class="dp-nm">${escapeHtml(nome)}</p>
          ${linha ? `<div class="dp-sub">${etiqueta}${linha}</div>` : etiqueta}
        </div>
        ${ligs ? `<div class="dp-ligs">${ligs}</div>` : ""}
        <div class="dp-time">
          <span class="dp-t ${atraso ? "is-late" : ""} ${proxima ? "is-next" : ""}">${h.mostrar || "--:--"}</span>
          ${atraso && h.riscada ? `<span class="dp-t-old">${h.riscada}</span>` : ""}
        </div>
      </div>`;
    }

    function timelineHtml(train) {
      const nodes = train.nodes || [];
      if (!nodes.length) {
        return `<p class="text-[10px] text-zinc-400 italic text-center py-8">Sem paragens registadas.</p>`;
      }
      ensureTimelineStyles();

      const passadas = [];
      const resto = [];
      nodes.forEach((n, i) => (n.ComboioPassou ? passadas : resto).push(i));

      const viagem = viagemDe(train, nodes);
      // Já dentro do comboio, a entrada pode ser uma estação que já passou.
      const aberto =
        passadasAbertas.has(train.id) ||
        !!(viagem && viagem.escolher === "entra");
      let html = "";
      if (passadas.length) {
        html += `
        <button type="button" class="dp-past-toggle" data-dp-past="1"
          aria-expanded="${aberto ? "true" : "false"}">
          <span>${aberto ? "Esconder" : "Ver"} paragens anteriores
            <span class="dp-past-n">${passadas.length}</span></span>
          <svg class="dp-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><path d="m18 15-6-6-6 6"/></svg>
        </button>`;
        if (aberto) {
          html += `<div class="dp-past">${passadas
            .map((i) =>
              linhaHtml(train, nodes[i], i, nodes, {
                semLigacoes: true,
                viagem,
              }),
            )
            .join("")}</div>`;
        }
      }
      html += resto
        .map((i) => linhaHtml(train, nodes[i], i, nodes, { viagem }))
        .join("");
      return `<div class="dp-tl">${html}</div>`;
    }

    // ─── "SEGUIR VIAGEM" (viagem.js) ───────────────────────────────
    // O botão e as estações de entrada e de saída vivem aqui; o que fica
    // guardado, as regras e a barra vivem no viagem.js, que só é carregado
    // quando alguém toca no botão ou já vai num comboio.

    function vaiNeste(train) {
      const V = window.LTViagem;
      return !!(V && train && V.id() === String(train.id));
    }

    // Só em comboios de hoje, a andar ou que partem na próxima hora: marcar
    // o de logo à noite já era planear.
    function podeIr(train) {
      if (!window.LTCarregarViagem || train.isSuppressed || train.foraDeHoje)
        return false;
      const nos = (train.nodes || []).filter((n) => !n.NaoPassa);
      if (nos.length < 2 || nos[nos.length - 1].ComboioPassou) return false;
      const agora = new Date();
      const seg =
        agora.getHours() * 3600 + agora.getMinutes() * 60 + agora.getSeconds();
      const daqui = (n) => {
        const s = segDoDia(
          n.HoraPrevista && !n.HoraPrevista.startsWith("HH")
            ? n.HoraPrevista
            : n.HoraProgramada,
        );
        if (s == null) return null;
        return ((s - seg + 43200 + 86400) % 86400) - 43200; // −12 h … +12 h
      };
      const ini = daqui(nos[0]);
      const fim = daqui(nos[nos.length - 1]);
      return ini != null && ini <= 3600 && fim != null && fim > 0;
    }

    function viagemDe(train, nodes) {
      if (!vaiNeste(train)) return null;
      const V = window.LTViagem;
      const g = V.get();
      const chave = (n) => V.chaveDe(n.NomeEstacao);
      const pos = (key) =>
        key ? nodes.findIndex((n) => chave(n) === key) : -1;
      const iE = pos(g.entra);
      const iS = pos(g.sai);
      return {
        chave,
        entra: g.entra,
        sai: g.sai,
        hi: g.hi,
        iE,
        iS,
        escolher,
        marca: (i, key, passou) => {
          if (!escolher || key === g[escolher]) return "";
          // Sai-se depois de entrar e ainda à frente do comboio; entra-se em
          // qualquer estação antes da saída.
          if (escolher === "sai" && (passou || i <= iE || i === 0)) return "";
          if (
            escolher === "entra" &&
            (i === nodes.length - 1 || (iS >= 0 && i >= iS))
          )
            return "";
          const nome = V.nomeDe(key);
          return `<button type="button" class="dp-marca" data-dp-marca="${escapeHtml(key)}"
            title="${escolher === "sai" ? "Sair" : "Entrar"} em ${escapeHtml(nome)}"
            aria-label="${escolher === "sai" ? "Sair" : "Entrar"} em ${escapeHtml(nome)}">${icone(escolher === "sai" ? "sair" : "entrar")}</button>`;
        },
      };
    }

    function viagemHtml(train) {
      const vg = viagemDe(train, train.nodes || []);
      if (!vg) return "";
      const V = window.LTViagem;
      const lado = (qual, rotulo) => {
        const nome = vg[qual] ? V.nomeDe(vg[qual]) : "";
        return `<button type="button" data-dp-lado="${qual}" aria-pressed="${escolher === qual}"${nome ? "" : ' class="is-vazio"'}>
            ${icone(qual === "sai" ? "sair" : "entrar")}
            <span style="min-width:0"><small>${rotulo}</small><b>${escapeHtml(nome || "Escolher")}</b></span>
          </button>`;
      };
      const nota =
        escolher === "sai"
          ? "Toca no símbolo de saída da estação onde sais."
          : escolher === "entra"
            ? "Toca no símbolo de entrada da estação onde entras."
            : vg.hi === "es"
              ? "Entrada e saída do teu horário inteligente."
              : vg.hi === "s"
                ? "Saída do teu horário inteligente."
                : vg.hi === "e"
                  ? "Entrada do teu horário inteligente."
                  : "";
      return `
        <div class="dp-vg">
          <div class="dp-vg-slots">${lado("entra", "Entras em")}${lado("sai", "Sais em")}</div>
          ${nota ? `<p class="dp-vg-nota">${nota}</p>` : ""}
        </div>`;
    }

    // No cabeçalho, por baixo dos botões: está sempre à vista, também no
    // painel reduzido do mapa.
    function vouHtml(train) {
      if (vaiNeste(train))
        return `<button type="button" class="dp-vou is-on" data-dp-naovou="1">Deixar viagem</button>`;
      return podeIr(train)
        ? `<button type="button" class="dp-vou" data-dp-vou="1">${icone("entrar")}Seguir viagem</button>`
        : "";
    }

    function redesenhar() {
      const train = getCurrentTrain();
      if (!train) return;
      // O teclado não perde o sítio quando o conteúdo é trocado.
      const a = document.activeElement;
      const attr =
        a && panel.contains(a)
          ? ["data-dp-lado", "data-dp-vou", "data-dp-naovou"].find((x) =>
              a.hasAttribute(x),
            )
          : null;
      const sel = attr ? `[${attr}="${a.getAttribute(attr)}"]` : null;
      refresh(train);
      const novo = sel && panel.querySelector(sel);
      if (novo) novo.focus({ preventScroll: true });
    }

    function irNeste(b) {
      const train = getCurrentTrain();
      if (!train || b.disabled) return;
      b.disabled = true;
      window
        .LTCarregarViagem()
        .then((V) => {
          if (currentTrainId !== train.id) return;
          const agora = getCurrentTrain() || train;
          if (!V.iniciar(agora, { entrada: entradaKey })) {
            b.disabled = false;
            return;
          }
          window.LTEvento?.("viagem_iniciar");
          escolher = V.get().sai ? null : "sai";
          redesenhar();
          if (!semMini && currentState === "mini") setState("expanded");
        })
        .catch(() => {
          b.disabled = false;
          showPill("Sem ligação à internet");
        });
    }

    function marcar(key) {
      const V = window.LTViagem;
      if (!V || !escolher) return;
      const qual = escolher;
      escolher = null;
      V.definir(qual, key);
      // Mudar a entrada para depois da saída deixa a saída por escolher.
      if (qual === "entra" && !V.get().sai) escolher = "sai";
      redesenhar();
    }

    let ligadoViagem = false;
    function ouvirViagem() {
      if (ligadoViagem) return;
      ligadoViagem = true;
      window.addEventListener("lt:viagem", () => {
        if (!isOpen()) return;
        if (!vaiNeste(getCurrentTrain())) escolher = null;
        redesenhar();
      });
    }

    // ─── LIGAÇÕES NO MESMO PAINEL ──────────────────────────────────────
    // As partidas do outro operador ocupam este painel, e "Voltar ao comboio"
    // traz o comboio de volta, no mesmo sítio do percurso. O Voltar do
    // telemóvel faz o mesmo: enquanto as partidas estão abertas há uma entrada
    // a mais no histórico, que sai com elas.

    async function abrirLigacao(b) {
      if (!lig || typeof lig.open !== "function") return;
      const train = getCurrentTrain();
      if (!train || panel.querySelector(".dp-lig.is-busy")) return;
      const ts = Number(b.dataset.ts);
      const alvo = {
        op: b.dataset.op,
        name: b.dataset.name,
        stopId: b.dataset.stop,
        fromTime: isFinite(ts) && ts > 0 ? ts : undefined,
      };
      if (typeof lig.preparar === "function") {
        b.classList.add("is-busy");
        try {
          await lig.preparar(alvo);
        } catch (_) {
          b.classList.remove("is-busy");
          showPill("Sem ligação à internet");
          return;
        }
        if (currentTrainId !== train.id) return; // entretanto fechou
      }

      const sc = panel.querySelector('[data-details-scroll="1"]');
      const topo = sc ? sc.scrollTop : 0;
      const opts = Object.assign({}, optsAbertura, {
        state: currentState,
        scroll: topo,
      });
      mostrarLigacao(train, alvo, opts);
    }

    // Uma ligação sem ter o painel do comboio aberto (a barra do viagem.js):
    // "Voltar ao comboio" abre-o na mesma. Falha se não houver rede.
    async function ligacaoDe(train, alvo) {
      if (typeof lig.preparar === "function") await lig.preparar(alvo);
      ensureElements();
      mostrarLigacao(train, alvo, { state: "expanded" });
    }

    function mostrarLigacao(train, alvo, opts) {
      const reabrir = () => {
        const agora =
          (typeof cfg.getLiveTrain === "function" &&
            cfg.getLiveTrain(train.id)) ||
          train;
        instancia.open(agora, opts);
      };

      let noHistorico = false;
      let aVoltar = false;
      const onPop = () => {
        if (!noHistorico) return;
        // Dentro do percurso de uma partida: um passo de cada vez.
        const M = alvo.op === "cm" ? window.MapaCM : window.GtfsHorarios;
        if (M && typeof M.recuar === "function" && M.recuar()) {
          history.pushState({ ltLigacao: 1 }, "");
          return;
        }
        noHistorico = false;
        window.removeEventListener("popstate", onPop);
        aVoltar = true;
        M.close();
        reabrir();
      };
      const largarHistorico = () => {
        if (!noHistorico) return;
        noHistorico = false;
        window.removeEventListener("popstate", onPop);
        // A entrada de baixo pode trazer o #comboio (mapa): fechado o painel,
        // o endereço fica limpo para não o voltar a abrir.
        const limpo = !isOpen();
        window.addEventListener(
          "popstate",
          () => {
            if (limpo && /^#\d+$/.test(location.hash))
              history.replaceState(
                null,
                "",
                location.pathname + location.search,
              );
          },
          { once: true },
        );
        history.back();
      };

      alvo.voltar = () => {
        aVoltar = true;
        reabrir();
        largarHistorico();
      };
      alvo.aoFechar = () => {
        if (!aVoltar) largarHistorico();
      };

      close();
      const r = lig.open(alvo);
      if (r === false) return reabrir();
      try {
        history.pushState({ ltLigacao: 1 }, "");
        noHistorico = true;
        window.addEventListener("popstate", onPop);
      } catch (_) {}
      window.LTEvento?.("ligacao_abrir", { operador: alvo.op });
    }

    // ─── PAINEL COMPLETO ───────────────────────────────────────────────

    function followActive(id) {
      return !!(cfg.follow && cfg.follow.isActive(id));
    }
    function ha3d() {
      return !!(cfg.vista3d && cfg.vista3d.disponivel());
    }
    function ativo3d(id) {
      return ha3d() && !!cfg.vista3d.isActive(id);
    }

    // O foco do percurso só existe para comboios que estão no mapa; e só se
    // desfaz se tiver sido feito.
    let focoAtivo = false;
    function focar(train) {
      if (!cfg.routeFocus || !train) return;
      // Sem marcador: largar o foco de um comboio anterior, se houver.
      if (train.semMapa) return desfocar();
      cfg.routeFocus.start(train);
      focoAtivo = true;
    }
    function desfocar() {
      if (!cfg.routeFocus || !focoAtivo) return;
      focoAtivo = false;
      cfg.routeFocus.end();
    }

    function positionHtml(train) {
      if (typeof cfg.positionSource !== "function" || train.semMapa) return "";
      // Horário programado (sem dados ao vivo): não há localização nenhuma,
      // nem estimada — a nota de horário programado mais abaixo diz o resto.
      if (train.isOffline) return "";
      const src = cfg.positionSource(train);
      if (src !== "real" && src !== "estimated") return "";
      const real = src === "real";
      const texto = real
        ? "Localização real do comboio"
        : "Localização estimada do comboio";
      return `<span class="dp-pos${real ? " is-real" : ""}" role="img" aria-label="${texto}" title="${texto}">${icone(real ? "satellite-dish" : "route")}</span>`;
    }

    function buildContent(train) {
      ultimoComboio = train;
      ensureTimelineStyles(); // .dp-note / .dp-st também vivem lá
      const isFollow = followActive(train.id);
      const followColor = isFollow
        ? "text-blue-500 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10"
        : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white";
      const is3d = ativo3d(train.id);
      const cor3d = is3d
        ? "text-blue-500 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10"
        : "text-zinc-400 hover:text-zinc-900 dark:hover:text-white";
      const servidas = (train.nodes || []).filter((n) => !n.NaoPassa);
      const firstNode = servidas[0];
      const lastNode = servidas[servidas.length - 1];
      const departTime =
        (firstNode &&
          (firstNode.HoraPrevista || firstNode.HoraProgramada || "").substring(
            0,
            5,
          )) ||
        "--:--";
      const arriveTime =
        (lastNode &&
          (lastNode.HoraPrevista || lastNode.HoraProgramada || "").substring(
            0,
            5,
          )) ||
        "--:--";
      const mapUrl =
        typeof cfg.mapUrl === "function" ? cfg.mapUrl(train) : null;
      const vou = vouHtml(train);

      return `
    <div class="lt-shell flex flex-col h-full" data-dp-shell="1">

        <!-- DRAG HANDLE (visível em mobile) -->
        <div class="dp-handle md:hidden shrink-0" data-drag-area="1" aria-hidden="true">
          <div class="dp-handle-pill"></div>
        </div>

        <!-- HEADER COMPACTO -->
        <div class="dp-header relative shrink-0 px-6 pt-3 md:pt-safe-ios md:pt-5 pb-4 border-b border-zinc-100 dark:border-zinc-900" data-drag-area="1">
          ${
            voltarFn
              ? `<button type="button" class="dp-voltar" data-details-action="voltar">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
            Partidas</button>`
              : ""
          }
          <div class="absolute right-3 flex items-center gap-1" style="top:${voltarFn ? 63 : 35}px">
            ${
              cfg.follow && !train.semMapa
                ? `<button
              data-details-action="follow"
              class="w-9 h-9 flex items-center justify-center transition-colors rounded-full ${followColor}"
              aria-label="Seguir o comboio">
              ${icone("locate-fixed", "w-[18px] h-[18px]")}
            </button>`
                : ""
            }
            ${
              cfg.follow && ha3d() && !train.semMapa
                ? `<button
              data-details-action="3d"
              ${isFollow || is3d ? "" : "hidden"}
              class="w-9 h-9 flex items-center justify-center transition-colors rounded-full text-[11px] font-bold tracking-tight ${cor3d}"
              aria-label="Vista 3D do condutor" aria-pressed="${is3d}">3D</button>`
                : ""
            }
            ${
              mapUrl
                ? `<a
              href="${escapeHtml(mapUrl)}"
              data-details-action="map"
              class="w-9 h-9 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors rounded-full"
              aria-label="Ver no mapa" title="Ver no mapa">
              ${icone("map", "w-[18px] h-[18px]")}
            </a>`
                : ""
            }
            <button
              data-details-action="share"
              class="w-9 h-9 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors rounded-full"
              aria-label="Partilhar comboio">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"
                   viewBox="0 0 24 24" fill="none" stroke="currentColor"
                   stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>
                <polyline points="16 6 12 2 8 6"/>
                <line x1="12" x2="12" y1="2" y2="15"/>
              </svg>
            </button>
            <button
              data-details-action="close"
              class="w-9 h-9 flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors rounded-full"
              aria-label="Fechar">
              ${icone("x", "w-5 h-5")}
            </button>
          </div>

          <div class="flex items-center gap-2 mb-2 pr-24">
            <span class="text-[9px] font-bold tracking-[0.3em] uppercase text-blue-600 dark:text-blue-400">Fertagus</span>
            ${train.isExtra ? `<span class="text-[9px] font-bold tracking-[0.3em] uppercase text-blue-500 border border-blue-500/30 px-2 py-0.5">Extra</span>` : ""}
            <span class="h-px flex-1 max-w-12 bg-zinc-200 dark:bg-zinc-800"></span>
            <span class="text-[9px] font-mono tracking-wider text-zinc-400">#${escapeHtml(train.numero)}</span>
            ${positionHtml(train)}
          </div>

          <h2 class="text-[22px] md:text-2xl font-light tracking-tighter text-zinc-900 dark:text-white leading-tight pr-24">
            ${escapeHtml(train.destino)} <span class="font-mono text-base font-light text-zinc-400 tracking-tight">${arriveTime}</span>
          </h2>
          <div class="dp-de">
          <p class="text-[10px] uppercase tracking-[0.2em] text-zinc-500 dark:text-zinc-500">
            De <span class="text-zinc-700 dark:text-zinc-300">${escapeHtml(train.origem)}</span>
            <span class="font-mono text-[10px] text-zinc-400 normal-case tracking-tight ml-1">${departTime}</span>
          </p>
          ${vou}
          </div>
        </div>

        <!-- MINI CONTENT (sempre visível) -->
        <div class="dp-mini-content shrink-0 px-6 pt-4 pb-3 border-b border-zinc-100 dark:border-zinc-900" data-drag-area="1">
          <div class="grid grid-cols-2 gap-5">
            ${combinedCarriagesHtml(train)}
            ${statusNextStationHtml(train)}
          </div>
          ${
            train.isSuppressed
              ? `<div class="mt-4 flex items-start gap-2 p-3 rounded-sm bg-red-500/5 border border-red-500/20">
                   ${icone("ban", "w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5")}
                   <p class="text-[10px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                     Comboio <strong class="text-red-500">suprimido</strong>. Consulte a Fertagus.
                   </p>
                 </div>`
              : ""
          }
          ${
            train.isOffline
              ? `<div class="mt-4 flex items-start gap-2 p-3 rounded-sm bg-zinc-500/5 border border-zinc-500/20">
                   ${icone("wifi-off", "w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5")}
                   <p class="text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-500">
                     Dados ao vivo indisponíveis · horário programado.
                   </p>
                 </div>`
              : ""
          }
        </div>

        <!-- EXPANDIR / COLAPSAR (só onde há mini) -->
        ${
          semMini
            ? ""
            : `<div class="dp-toggle-wrap shrink-0">
          <button
            data-details-action="toggle-expand"
            class="dp-toggle w-full py-3 flex items-center justify-center gap-2 text-[9px] font-bold uppercase tracking-[0.3em] text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors border-b border-zinc-100 dark:border-zinc-900"
            aria-label="Mostrar todas as paragens">
            <span data-toggle-text>Mais detalhes</span>
            <svg class="dp-toggle-chevron" xmlns="http://www.w3.org/2000/svg" width="14" height="14"
                 viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </button>
        </div>`
        }

        <!-- EXPANDED CONTENT (só visível em state="expanded") -->
        <div class="dp-expanded-content flex-1 overflow-y-auto px-6 py-6" data-details-scroll="1">
          ${viagemHtml(train)}
          ${timelineHtml(train)}
          <div class="h-4 pb-safe-ios"></div>
        </div>
      </div>`;
    }

    // ─── DRAG GESTURES ─────────────────────────────────────────────────

    function pointerY(e) {
      if (e.touches && e.touches.length) return e.touches[0].clientY;
      if (e.changedTouches && e.changedTouches.length)
        return e.changedTouches[0].clientY;
      return e.clientY;
    }

    function isDragAreaTarget(target) {
      let el = target;
      while (el && el !== panel) {
        if (el.matches && el.matches("button, a, input, [data-no-drag]"))
          return false;
        if (el.dataset && el.dataset.dragArea === "1") return true;
        el = el.parentElement;
      }
      return false;
    }

    // O arrasto mexe só no transform (composição na GPU, sem layout). Antes
    // mudava a altura a cada pointermove: o browser refazia o layout do painel
    // inteiro — e o desfoque do vidro — várias vezes por frame. O aspeto é o
    // mesmo: o topo da folha segue o dedo e o resto sai pelo fundo do ecrã.
    // Só no fim (largar) se passa, uma vez, para a altura do estado final.

    // Igual ao CSS: max(clamp(250px, 36dvh, 310px), min(--dp-mini-min, 60dvh)).
    function alturaMini() {
      const vh = window.innerHeight;
      return Math.max(
        Math.max(250, Math.min(vh * 0.36, 310)),
        Math.min(miniMedido, vh * 0.6),
      );
    }

    // Em ecrãs pequenos ou baixos a altura fixa do mini não chegava para o
    // conteúdo (cabeçalho, carruagens, estado e o botão "Mais detalhes", que
    // ficava cortado). Mede-se o que o mini precisa e o CSS usa-o como
    // mínimo. Nos ecrãs maiores a altura fixa já chega: nada muda.
    function medirMini() {
      if (!panel || semMini || !isMobile()) return;
      const shell = panel.querySelector("[data-dp-shell]");
      if (!shell) return;
      let h = 0;
      for (const el of shell.children) {
        if (!el.classList.contains("dp-expanded-content"))
          h += el.getBoundingClientRect().height;
      }
      const cs = getComputedStyle(panel); // + as bordas do próprio painel
      h +=
        (parseFloat(cs.borderTopWidth) || 0) +
        (parseFloat(cs.borderBottomWidth) || 0);
      h = Math.ceil(h);
      if (!h || Math.abs(h - miniMedido) < 1) return;
      miniMedido = h;
      panel.style.setProperty("--dp-mini-min", `${h}px`);
    }

    function largarMedidaMini() {
      miniMedido = 0;
      if (!panel) return;
      if (panel.dataset.state === "closed") {
        // já fora do ecrã: sem animar a altura que ninguém vê
        panel.style.transition = "none";
        panel.style.removeProperty("--dp-mini-min");
        void panel.offsetHeight;
        panel.style.transition = "";
      } else panel.style.removeProperty("--dp-mini-min");
    }

    function amortecer(x) {
      return x < 180 ? x : 180 + (x - 180) * 0.4;
    }

    function onPointerDown(e) {
      if (!isMobile()) return;
      if (!panel || currentState === "closed") return;
      if (!isDragAreaTarget(e.target)) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      acabarAnimEstado(); // agarrou a meio de uma animação: salta para o fim

      dragActive = true;
      dragStartY = pointerY(e);
      dragLastY = dragStartY;
      dragPrevY = dragStartY;
      dragPrevT = e.timeStamp || performance.now();
      dragVel = 0;
      dragStartState = currentState;
      dragStartHeightPx = panel.getBoundingClientRect().height;
      dragPointerId = e.pointerId != null ? e.pointerId : null;
      dragMode = null;
      dragTr = 0;

      panel.style.transition = "none";
      if (dragPointerId != null && panel.setPointerCapture) {
        try {
          panel.setPointerCapture(dragPointerId);
        } catch (_) {}
      }
    }

    function onPointerMove(e) {
      if (!dragActive) return;
      const y = pointerY(e);
      const t = e.timeStamp || performance.now();
      if (t > dragPrevT) {
        // velocidade suavizada, para o "atirar para baixo"
        dragVel = 0.7 * ((y - dragPrevY) / (t - dragPrevT)) + 0.3 * dragVel;
        dragPrevY = y;
        dragPrevT = t;
      }
      dragLastY = y;
      // Um só desenho por frame, por muitos eventos que cheguem.
      if (!dragRaf) dragRaf = requestAnimationFrame(desenharArrasto);
    }

    function desenharArrasto() {
      dragRaf = 0;
      if (!dragActive || !panel) return;
      const dy = dragLastY - dragStartY;
      const h0 = dragStartHeightPx;
      let off; // deslocação do topo da folha (negativo = para cima)

      if (dy >= 0) {
        if (dragStartState === "mini") off = amortecer(dy);
        else if (semMini) off = dy;
        else {
          // expanded no mapa: até à altura do mini segue o dedo, depois
          // amortece (como quando encolhia a altura)
          const encolher = Math.max(0, h0 - alturaMini());
          off = dy <= encolher ? dy : encolher + amortecer(dy - encolher);
        }
      } else if (dragStartState === "mini" && !semMini) {
        off = Math.max(dy, -(window.innerHeight * 0.92 - h0));
      } else {
        off = 0; // para cima já expandido: não faz nada
      }

      // Para cima a partir do mini: a folha passa (uma vez) para a altura
      // de expandido, empurrada para baixo o que for preciso para não se ver
      // diferença; a partir daí, só o transform.
      if (off < 0 && dragMode !== "up") {
        dragMode = "up";
        dragExpH = window.innerHeight * 0.92;
        panel.style.height = `${dragExpH}px`;
      }
      dragTr = dragMode === "up" ? dragExpH - h0 + off : off;
      panel.style.transform = `translate3d(0,${dragTr}px,0)`;
    }

    // A altura que se vê agora (altura da folha − o que está abaixo do ecrã).
    function alturaVisivel() {
      return (dragMode === "up" ? dragExpH : dragStartHeightPx) - dragTr;
    }

    function alturaDoEstado(st) {
      return st === "mini" ? alturaMini() : window.innerHeight * 0.92;
    }

    // Mini ⇄ expandido sem animar a altura. A folha fica (inline) com a maior
    // das duas alturas e o que muda durante a animação é só o transform — o
    // topo faz o mesmo caminho que fazia com a altura. No fim, uma única vez,
    // passa para a altura do estado final (sem se ver diferença).
    //   hAgora: altura da folha agora · trAgora: o transform agora
    //   aplicar(): muda o estado (data-state) no momento certo
    function animarAltura(hAgora, trAgora, hFim, aplicar) {
      acabarAnimEstado();
      const hMax = Math.max(hAgora, hFim);
      panel.style.transition = "none";
      panel.style.height = `${hMax}px`;
      panel.style.transform = `translate3d(0,${trAgora + hMax - hAgora}px,0)`;
      if (aplicar) aplicar();
      void panel.offsetHeight; // ponto de partida da transição
      panel.style.transition = "";
      panel.style.transform = `translate3d(0,${hMax - hFim}px,0)`;
      const marca = {};
      animEstado = { marca, t: setTimeout(() => acabarAnimEstado(marca), 380) };
    }

    function acabarAnimEstado(marca) {
      if (!animEstado || (marca && animEstado.marca !== marca)) return;
      clearTimeout(animEstado.t);
      animEstado = null;
      if (!panel || currentState === "closed") return;
      panel.style.transition = "none";
      panel.style.height = "";
      panel.style.transform = "";
      void panel.offsetHeight;
      panel.style.transition = "";
    }

    // Cancela a animação sem mexer nos estilos (fecho, abertura).
    function largarAnimEstado() {
      if (!animEstado) return;
      clearTimeout(animEstado.t);
      animEstado = null;
    }

    function onPointerUp(e) {
      if (!dragActive) return;
      if (dragRaf) {
        cancelAnimationFrame(dragRaf);
        dragRaf = 0;
      }
      if (e && e.type === "pointerup") dragLastY = pointerY(e);
      // parou antes de largar: não conta como "atirar"
      if (
        (e && e.timeStamp ? e.timeStamp : performance.now()) - dragPrevT >
        100
      )
        dragVel = 0;
      desenharArrasto(); // último frame (dragActive ainda true)
      const dy = dragLastY - dragStartY;
      dragActive = false;
      if (dragPointerId != null && panel.releasePointerCapture) {
        try {
          panel.releasePointerCapture(dragPointerId);
        } catch (_) {}
      }
      dragPointerId = null;

      const THRESH_TOGGLE = 70;
      const THRESH_CLOSE = 110;
      let alvo;
      if (semMini) {
        alvo =
          dy > THRESH_CLOSE || (dragVel > 0.6 && dy > 40)
            ? "closed"
            : "expanded";
      } else if (dragStartState === "mini") {
        alvo =
          dy < -THRESH_TOGGLE
            ? "expanded"
            : dy > THRESH_CLOSE
              ? "closed"
              : "mini";
      } else {
        alvo =
          dy > window.innerHeight * 0.55
            ? "closed"
            : dy > THRESH_TOGGLE
              ? "mini"
              : "expanded";
      }

      if (alvo === "closed") {
        // A altura fica onde está: o fecho anima só o transform.
        panel.style.height = `${dragMode === "up" ? dragExpH : dragStartHeightPx}px`;
        panel.style.transition = "";
        panel.style.transform = "";
        dragMode = null;
        fecharPeloUtilizador();
        return;
      }
      const hAgora = dragMode === "up" ? dragExpH : dragStartHeightPx;
      const mesmaAltura = alvo === dragStartState && dragMode !== "up";
      dragMode = null;
      if (mesmaAltura) {
        // volta ao sítio: só o transform regressa a 0
        panel.style.transition = "";
        panel.style.transform = "";
        setState(alvo);
      } else if (alvo === dragStartState) {
        // cresceu para cima mas voltou ao mini
        animarAltura(hAgora, dragTr, alturaDoEstado(alvo));
        setState(alvo);
      } else {
        setState(alvo, { h: hAgora, tr: dragTr });
      }

      if (refreshPendente) {
        const t = refreshPendente;
        refreshPendente = null;
        refresh(t);
      }
    }

    function attachDragHandlers() {
      // O #details-panel é o MESMO elemento entre aberturas (no mapa é
      // partilhado com outros painéis): os listeners só se ligam uma vez.
      if (!panel || dragAttached) return;
      dragAttached = true;
      panel.addEventListener("pointerdown", onPointerDown);
      panel.addEventListener("pointermove", onPointerMove);
      panel.addEventListener("pointerup", onPointerUp);
      panel.addEventListener("pointercancel", onPointerUp);
      // Cliques e logótipos em falta: um só listener cada, por delegação, em
      // vez de religar todos os botões a cada redesenho.
      panel.addEventListener("click", onPanelClick);
      panel.addEventListener("error", onPanelImgError, true); // não borbulha
      // A vista 3D liga-se e desliga-se também sem o botão (deixar de
      // seguir, fechar): o botão acompanha.
      if (ha3d()) window.addEventListener("lt:3d", sync3dButton);
    }

    function sync3dButton() {
      if (!panel) return;
      const b3 = panel.querySelector('[data-details-action="3d"]');
      if (!b3) return;
      const on = ativo3d(currentTrainId);
      set3dButton(b3, on);
      b3.hidden = !on && !followActive(currentTrainId);
    }

    // ─── AVISO (pill) ──────────────────────────────────────────────────

    function showPill(text) {
      if (!panel) return;
      let pill = panel.querySelector("[data-dp-pill]");
      if (!pill) {
        pill = document.createElement("div");
        pill.className = "dp-pill";
        pill.setAttribute("data-dp-pill", "1");
        pill.setAttribute("role", "status");
        pill.setAttribute("aria-live", "polite");
        panel.appendChild(pill);
      }
      pill.textContent = text;
      // força o reflow para a transição repetir em toques seguidos
      void pill.offsetWidth;
      pill.classList.add("is-on");
      if (pillTimer) clearTimeout(pillTimer);
      pillTimer = setTimeout(() => pill.classList.remove("is-on"), 2200);
    }

    // ─── ACÇÕES / EVENT HANDLERS ───────────────────────────────────────

    function setFollowButton(b, on) {
      const OFF = [
        "text-zinc-400",
        "hover:text-zinc-900",
        "dark:hover:text-white",
      ];
      const ON = [
        "text-blue-500",
        "dark:text-blue-400",
        "bg-blue-50",
        "dark:bg-blue-500/10",
      ];
      if (on) {
        b.classList.remove(...OFF);
        b.classList.add(...ON);
      } else {
        b.classList.add(...OFF);
        b.classList.remove(...ON);
      }
      // O botão 3D acompanha o seguir: aparece com ele e sai com ele (a não
      // ser que a vista 3D continue, com o painel aberto).
      if (b.getAttribute("data-details-action") !== "follow" || !panel) return;
      const b3 = panel.querySelector('[data-details-action="3d"]');
      if (b3) b3.hidden = !on && !ativo3d(currentTrainId);
    }

    function set3dButton(b, on) {
      setFollowButton(b, on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }

    // Só reage a cliques no conteúdo DESTE painel: no mapa o mesmo elemento
    // serve também a estação e a Carris, que têm os seus próprios botões.
    function onPanelClick(e) {
      if (!currentTrainId) return;
      const alvo =
        e.target && e.target.closest
          ? e.target.closest(
              "[data-details-action],[data-dp-past],[data-dp-lig],[data-dp-vou],[data-dp-lado],[data-dp-naovou],.dp-row.is-escolher",
            )
          : null;
      if (!alvo || !panel.contains(alvo) || !alvo.closest("[data-dp-shell]"))
        return;

      if (alvo.hasAttribute("data-dp-lig")) {
        e.stopPropagation();
        abrirLigacao(alvo);
        return;
      }

      if (alvo.hasAttribute("data-dp-vou")) return irNeste(alvo);
      if (alvo.hasAttribute("data-dp-naovou")) {
        escolher = null;
        window.LTViagem.terminar(); // o "lt:viagem" redesenha
        return;
      }
      if (alvo.hasAttribute("data-dp-lado")) {
        const qual = alvo.getAttribute("data-dp-lado");
        escolher = escolher === qual ? null : qual;
        redesenhar();
        return;
      }
      // A escolher: a linha inteira conta, não só o símbolo.
      if (alvo.classList.contains("is-escolher")) {
        const m = alvo.querySelector("[data-dp-marca]");
        if (m) marcar(m.getAttribute("data-dp-marca"));
        return;
      }

      // "Ver paragens anteriores": abre e fecha sem perder a posição do scroll.
      if (alvo.hasAttribute("data-dp-past")) {
        e.stopPropagation();
        const train = getCurrentTrain();
        if (!train) return;
        if (passadasAbertas.has(train.id)) passadasAbertas.delete(train.id);
        else passadasAbertas.add(train.id);
        refresh(train);
        return;
      }

      const accao = alvo.getAttribute("data-details-action");
      if (accao === "map") return; // é um link: segue normalmente
      e.stopPropagation();
      if (accao === "close") fecharPeloUtilizador();
      else if (accao === "voltar") voltarAtras();
      else if (accao === "share") shareCurrent();
      else if (accao === "toggle-expand")
        setState(currentState === "expanded" ? "mini" : "expanded");
      else if (accao === "follow") {
        // Seguir o comboio (só onde há mapa).
        const train = getCurrentTrain();
        if (!train || !cfg.follow) return;
        const isActive = cfg.follow.toggle(train);
        setFollowButton(alvo, !!isActive);
        if (isActive) setState("mini"); // Força o painel a ficar reduzido
      } else if (accao === "3d") {
        // Vista 3D do condutor: só a partir do seguir (o botão só aparece aí).
        const train = getCurrentTrain();
        if (!train || !ha3d()) return;
        set3dButton(alvo, !!cfg.vista3d.toggle(train));
      }
    }

    // Sem onerror inline (CSP): um logótipo em falta tira o botão, em vez de
    // deixar um círculo vazio a pedir para ser tocado.
    function onPanelImgError(e) {
      const img = e.target;
      if (!img || !img.hasAttribute || !img.hasAttribute("data-dp-lig-img"))
        return;
      const b = img.closest(".dp-lig");
      if (b) b.remove();
    }

    function shareCurrent() {
      const train = getCurrentTrain();
      if (!train) return;
      const url = shareUrlOf(train);
      const payload = {
        title: `Fertagus #${train.numero || train.id}`,
        text: `Comboio Fertagus ${train.origem || ""} → ${train.destino || ""} (#${train.numero || train.id}) no LiveTagus`,
        url,
      };
      if (navigator.share) {
        navigator.share(payload).catch((err) => {
          if (err && err.name === "AbortError") return;
          fallbackCopy(url);
        });
      } else {
        fallbackCopy(url);
      }
    }

    function fallbackCopy(url) {
      if (window.MapaShare && window.MapaShare._copyToClipboard) {
        window.MapaShare._copyToClipboard(url).then((ok) => {
          if (ok && window.MapaShare.showToast) {
            window.MapaShare.showToast("Link Copiado!");
          }
        });
        return;
      }
      // Fora do mapa: área de transferência + o mesmo pill do painel.
      try {
        navigator.clipboard
          .writeText(url)
          .then(() => showPill("Link copiado"))
          .catch(() => {});
      } catch (_) {}
    }

    function getCurrentTrain() {
      if (!currentTrainId) return null;
      if (typeof cfg.getLiveTrain === "function") {
        const t = cfg.getLiveTrain(currentTrainId);
        if (t) return t;
      }
      return ultimoComboio && ultimoComboio.id === currentTrainId
        ? ultimoComboio
        : null;
    }

    function applyStateVisuals(s) {
      panel.dataset.state = s;
      currentState = s;
      const chev = panel.querySelector(".dp-toggle-chevron");
      const text = panel.querySelector("[data-toggle-text]");
      if (chev) {
        chev.style.transform =
          s === "expanded" ? "rotate(180deg)" : "rotate(0deg)";
      }
      if (text) {
        text.textContent =
          s === "expanded" ? "Menos detalhes" : "Mais detalhes";
      }
    }

    function setState(newState, origem) {
      if (!panel) return;
      if (newState !== "mini" && newState !== "expanded") return;
      if (semMini) newState = "expanded"; // aqui não há versão reduzida

      // Se o utilizador expandir manualmente a sheet, deixa de o "conduzir".
      if (newState === "expanded" && followActive(currentTrainId)) {
        cfg.follow.toggle(getCurrentTrain());
        const b = panel.querySelector('[data-details-action="follow"]');
        if (b) setFollowButton(b, false);
      }

      const prev = currentState;
      if (
        isMobile() &&
        prev !== newState &&
        (prev === "mini" || prev === "expanded")
      ) {
        // origem: posição deixada por um arrasto; sem ela, a de agora
        let hAgora, trAgora;
        if (origem) {
          hAgora = origem.h;
          trAgora = origem.tr;
        } else {
          acabarAnimEstado();
          hAgora = panel.getBoundingClientRect().height;
          trAgora = 0;
        }
        animarAltura(hAgora, trAgora, alturaDoEstado(newState), () =>
          applyStateVisuals(newState),
        );
      } else {
        applyStateVisuals(newState);
      }
      panel.classList.remove("translate-y-full");
      panel.classList.add("translate-y-0");

      if (newState === "expanded") {
        const sc = panel.querySelector('[data-details-scroll="1"]');
        if (sc) sc.scrollTop = 0;
      }

      if (cfg.routeFocus && cfg.routeFocus.isFocused())
        focar(getCurrentTrain());
    }

    function open(train, opts) {
      if (typeof cfg.beforeOpen === "function") cfg.beforeOpen();
      ensureElements();
      if (!panel || !backdrop || !train) return;
      currentTrainId = train.id;
      aoFechar =
        opts && typeof opts.onClose === "function" ? opts.onClose : null;
      voltarFn = opts && typeof opts.voltar === "function" ? opts.voltar : null;
      optsAbertura = opts || null;
      entradaKey = (opts && opts.entrada) || null;
      escolher = null;
      ouvirViagem();
      const initialState = semMini
        ? "expanded"
        : (opts && opts.state) || cfg.defaultState || "mini";
      // Um arrasto, uma animação ou um fecho a meio deixam estilos inline:
      // fora com eles.
      largarAnimEstado();
      soltarAltura();
      panel.style.height = "";
      if (dragRaf) cancelAnimationFrame(dragRaf);
      dragRaf = 0;
      dragActive = false;
      refreshPendente = null;
      panel.style.transition = "";
      panel.style.transform = "";
      ultimoHtml = buildContent(train);
      panel.innerHTML = ultimoHtml;
      panel.dataset.state = initialState;
      currentState = initialState;
      medirMini();

      attachDragHandlers();

      // Os botões intermodais dependem do ficheiro de ligações. Se ainda não
      // estiver carregado, o painel abre sem eles e redesenha-se quando chegar
      // — em vez de os botões simplesmente não existirem.
      if (lig && typeof lig.load === "function") {
        const id = train.id;
        Promise.resolve()
          .then(() => lig.load())
          .then(() => {
            if (isOpen() && currentTrainId === id)
              refresh(getCurrentTrain() || train);
          })
          .catch(() => {});
      }

      // Reset do scroll
      const sc = panel.querySelector('[data-details-scroll="1"]');
      if (sc) sc.scrollTop = (opts && opts.scroll) || 0;

      panel.classList.remove("translate-y-full");
      panel.classList.add("translate-y-0");

      backdrop.classList.remove("hidden");
      // Em mini o fundo não escurece nem bloqueia (o que está atrás continua
      // utilizável); em expanded escurece.
      updateBackdropForState();

      backdrop.addEventListener("click", onBackdropClick);
      document.addEventListener("keydown", onKey);

      // semFoco: aberto a partir de outro painel (ex.: a estação no mapa) —
      // a câmara fica onde está, para se poder voltar facilmente ao sítio.
      if (!(opts && opts.semFoco)) focar(train);
      else if (
        cfg.routeFocus &&
        typeof cfg.routeFocus.mostrar === "function" &&
        !train.semMapa
      ) {
        cfg.routeFocus.mostrar(train);
        soTrajeto = true;
      }

      // Chevron / texto inicial
      setStateInternal(initialState);
    }

    function setStateInternal(s) {
      // Aplica visualmente o estado SEM disparar novo route focus.
      applyStateVisuals(s);
      updateBackdropForState();
    }

    function updateBackdropForState() {
      if (!backdrop) return;
      if (currentState === "expanded") {
        backdrop.classList.remove("pointer-events-none", "rounded-t-2xl");
        backdrop.classList.add("md:opacity-100", "rounded-none");
        backdrop.dataset.intensity = "soft";
      } else {
        backdrop.classList.add("pointer-events-none", "rounded-t-2xl");
        backdrop.classList.remove("md:opacity-100", "rounded-none");
        backdrop.dataset.intensity = "soft";
      }
    }

    function onBackdropClick() {
      fecharPeloUtilizador();
    }

    // Fechar a partir do expandido mudava também a altura (92dvh → a do
    // fechado) durante a animação: layout a cada frame. A altura fica presa
    // onde está e só se solta quando o painel já saiu do ecrã.
    function prenderAltura() {
      if (!isMobile()) return;
      if (!panel.style.height && currentState === "expanded" && !semMini) {
        panel.style.height = `${panel.getBoundingClientRect().height}px`;
      }
      if (!panel.style.height) return;
      const marca = {};
      alturaPresa = marca;
      // No mapa o mesmo elemento pode ser logo aberto por outro painel
      // (estação, Carris): aí a altura solta-se já, antes do 1.º frame.
      requestAnimationFrame(() => {
        if (alturaPresa === marca && panel.dataset.state !== "closed")
          soltarAltura();
      });
      setTimeout(() => {
        if (alturaPresa !== marca) return;
        if (panel.dataset.state === "closed") {
          panel.style.transition = "none";
          panel.style.height = "";
          void panel.offsetHeight;
          panel.style.transition = "";
          alturaPresa = null;
        } else soltarAltura();
      }, 380);
    }

    function soltarAltura() {
      if (alturaPresa === null) return;
      alturaPresa = null;
      if (panel) panel.style.height = "";
    }

    function close() {
      ensureElements();
      if (!panel || !backdrop) return;
      if (dragRaf) cancelAnimationFrame(dragRaf);
      dragRaf = 0;
      dragActive = false;
      refreshPendente = null;
      ultimoHtml = "";
      largarAnimEstado(); // a altura que deixou fica presa (prenderAltura)
      if (currentState !== "closed") {
        prenderAltura();
        // A medida do mini é só deste painel: no mapa o mesmo elemento serve
        // a estação e a Carris. Sai quando o painel já saiu do ecrã — ou já,
        // se outro painel o abrir entretanto.
        if (miniMedido) {
          const medida = miniMedido;
          const largar = () => {
            if (miniMedido === medida && !currentTrainId) largarMedidaMini();
          };
          requestAnimationFrame(() => {
            if (panel.dataset.state !== "closed") largar();
          });
          setTimeout(largar, 380);
        }
      }
      panel.style.transition = "";
      panel.style.transform = "";
      panel.classList.add("translate-y-full");
      panel.classList.remove("translate-y-0");
      panel.dataset.state = "closed";
      currentState = "closed";
      backdrop.classList.add("opacity-0", "pointer-events-none");
      backdrop.classList.remove("opacity-100");

      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKey);

      setTimeout(() => {
        // Se outro painel já ocupou este (o "Partidas", por exemplo), o fundo
        // é dele.
        if (panel.dataset.state === "closed") backdrop.classList.add("hidden");
        if (currentTrainId !== null && currentState === "closed") {
          panel.innerHTML = "";
        }
      }, 360);

      currentTrainId = null;
      aoFechar = null;
      voltarFn = null;
      desfocar();
      if (soTrajeto) {
        soTrajeto = false;
        if (cfg.routeFocus && typeof cfg.routeFocus.esconder === "function")
          cfg.routeFocus.esconder();
      }
    }

    // "Partidas": fecha e, no mesmo instante, quem abriu volta a pôr o seu
    // conteúdo. As classes de fechado e de aberto trocam-se antes de o browser
    // desenhar, por isso o painel não chega a descer.
    function voltarAtras() {
      const fn = voltarFn;
      close();
      if (fn) {
        try {
          fn();
        } catch (_) {}
      }
    }

    // Fecho pedido pelo utilizador: fecha e avisa quem abriu (onClose).
    function fecharPeloUtilizador() {
      const cb = aoFechar;
      close();
      if (cb) {
        try {
          cb();
        } catch (_) {}
      }
    }

    function onKey(e) {
      if (e.key === "Escape") fecharPeloUtilizador();
    }

    function isOpen() {
      return !!currentTrainId;
    }

    function getCurrentId() {
      return currentTrainId;
    }

    function getModalState() {
      return currentState;
    }

    function refresh(train) {
      if (!isOpen() || !train || train.id !== currentTrainId) return;
      // A meio de um arrasto não se troca o conteúdo debaixo do dedo.
      if (dragActive) {
        refreshPendente = train;
        return;
      }
      // No mapa isto corre de 5 em 5 s: se nada mudou, não se toca no DOM.
      const html = buildContent(train);
      if (html === ultimoHtml) return;
      ultimoHtml = html;
      // Captura scroll
      const sc = panel.querySelector('[data-details-scroll="1"]');
      const top = sc ? sc.scrollTop : 0;

      // Recria o conteúdo mas preserva o estado actual
      const prevState = currentState;
      panel.innerHTML = html;
      panel.dataset.state = prevState;
      currentState = prevState;
      medirMini();

      attachDragHandlers();
      setStateInternal(prevState);

      const newSc = panel.querySelector('[data-details-scroll="1"]');
      if (newSc) newSc.scrollTop = top;
    }

    // As ligações reabrem o comboio por aqui e não pelo open() de dentro: o
    // mapa envolve este método (pede a viagem do comboio que se abre).
    const instancia = {
      open,
      close,
      isOpen,
      refresh,
      getCurrentId,
      getModalState,
      setState,
      ligacaoDe, // (train, alvo) → Promise
      montar: ensureElements, // o painel no DOM, para as partidas de outro operador
    };
    return instancia;
  }

  window.DetalhesComboio = {
    create,
    carregarLigacoes, // → Promise; depois disso, ligacoesDaEstacao(nome)
    ligacoesDaEstacao, // → [{ op, name, stopId? }]
    // As mesmas, pela ordem dos botões e com o logótipo: [{ …, src, nome }]
    botoesLigacao: (nome) =>
      ordenarLig(ligacoesDaEstacao(nome)).map((a) =>
        Object.assign({}, a, LIG_LOGO[a.op]),
      ),
    ligacoesPadrao, // o gancho "ligacoes" das páginas sem mapa
  };
})();
