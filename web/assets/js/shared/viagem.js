/**
 * viagem.js · LiveTagus
 * ─────────────────────────────────────────────────────────────────────────────
 * "Seguir Viagem": a pessoa diz, no painel de detalhes de um comboio da
 * Fertagus, que vai nele. Fica guardado SÓ no telemóvel (localStorage,
 * lt_viagem) e aparece numa barra em baixo, em todas as páginas, até o comboio
 * terminar ou a pessoa chegar.
 *
 * Quem o carrega: o menu.js, e só quando há uma viagem guardada ou quando se
 * toca no botão. Sem viagem, nenhuma página paga este ficheiro.
 *
 * O que se guarda: o comboio, o dia de serviço, o percurso (para funcionar sem
 * rede), a estação de entrada e a de saída. As horas, a próxima estação e o que
 * a barra diz calculam-se sempre a partir disso e do relógio.
 *
 * Tempo real: GET /v2/fertagus/trip/{id}, um só comboio, de 30 em 30 s e só com
 * a página à vista. Sem rede vale o último percurso conhecido.
 *
 * Ligações na barra: os mesmos botões do painel. Com saída escolhida, a partir
 * de "Sais na próxima" e até apagar; sem saída, as da próxima estação, sempre.
 *
 * Antes de entrar, a barra diz por onde anda o comboio ("Passou em Coina") e,
 * na última estação antes da entrada, "Comboio a chegar".
 *
 * Sugestão: já a bordo e com tempo pela frente, uma linha discreta por cima da
 * barra com o Sudoku. Fechada, não volta durante 7 dias
 * (localStorage, lt_viagem_sugestao: a hora a que se fechou).
 *
 * Quando se apaga:
 *   · chegou à estação de saída (a barra diz "Chegaste" 5 minutos, com as
 *     ligações da estação);
 *   · o comboio terminou (sem estação de saída, apaga-se logo);
 *   · sem tempo real, 15 minutos depois da chegada prevista;
 *   · mudou o dia de serviço (às 4:00).
 *
 * API: window.LTViagem
 *   iniciar(train, { entrada }) · terminar() · definir("entra"|"sai", key)
 *   get() · id() · comboio() · estado(agora) · chaveDe(nome) · nomeDe(key)
 * Evento: "lt:viagem" no window, a cada mudança.
 */

(function () {
  "use strict";
  if (window.LTViagem) return;

  const CHAVE = "lt_viagem";
  const PEDIDO_MS = 30000;
  const RELOGIO_MS = 5000;
  const FRESCO_MS = 120000; // até aqui, o tempo real ainda vale
  const CHEGOU_MS = 300000;
  const SEM_REDE_MS = 15 * 60000;
  const CHAVE_SUG = "lt_viagem_sugestao";
  const SUG_FECHADA_MS = 7 * 86400000;
  const SUG_MINIMO_MS = 6 * 60000; // com menos do que isto já não vale a pena
  const LIMITE_MS = 4 * 3600000; // rede de segurança: nada dura mais do que isto

  // Sul → Norte
  const EST = [
    ["setubal", "Setúbal", 9468122],
    ["palmela", "Palmela", 9468098],
    ["venda_do_alcaide", "Venda do Alcaide", 9468049],
    ["pinhal_novo", "Pinhal Novo", 9468007],
    ["penalva", "Penalva", 9417095],
    ["coina", "Coina", 9417236],
    ["fogueteiro", "Fogueteiro", 9417186],
    ["foros_de_amora", "Foros de Amora", 9417152],
    ["corroios", "Corroios", 9417137],
    ["pragal", "Pragal", 9417087],
    ["campolide", "Campolide", 9467033],
    ["sete_rios", "Sete Rios", 9466076],
    ["entrecampos", "Entrecampos", 9466050],
    ["roma_areeiro", "Roma-Areeiro", 9466035],
  ];
  const ORDEM = EST.map((e) => e[0]);

  const norm = (v) =>
    String(v == null ? "" : v)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/-A$/, "")
      .replace(/[^A-Z0-9]+/g, " ")
      .trim();
  const POR_NOME = new Map();
  for (const [k, n, id] of EST) {
    POR_NOME.set(norm(n), k);
    POR_NOME.set(norm(k), k);
    POR_NOME.set(String(id), k);
  }
  const chaveDe = (v) => POR_NOME.get(norm(v)) || null;
  const nomeDe = (k) => {
    const e = EST[ORDEM.indexOf(k)];
    return e ? e[1] : "";
  };

  // ─── DIAS E HORAS ──────────────────────────────────────────────────────
  // O dia de serviço começa às 4:00: a última hora do dia é da véspera.

  const z = (n) => String(n).padStart(2, "0");
  function diaDeServico(ts) {
    const d = new Date(ts - 4 * 3600000);
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  }
  function msDe(dia, hora) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(hora || ""));
    if (!m) return null;
    const [a, me, d] = dia.split("-").map(Number);
    const h = +m[1] % 24;
    return new Date(
      a,
      me - 1,
      d + (h < 4 ? 1 : 0),
      h,
      +m[2],
      +m[3] || 0,
    ).getTime();
  }
  const hhmm = (ts) => {
    const d = new Date(ts);
    return `${z(d.getHours())}:${z(d.getMinutes())}`;
  };

  // ─── GUARDAR E LER ─────────────────────────────────────────────────────
  // nos: [chave, programada, prevista|"", passou 0/1, linha|"", saltada 0/1]

  let v = ler();

  function ler() {
    try {
      const x = JSON.parse(localStorage.getItem(CHAVE) || "null");
      if (!x || x.v !== 1 || !x.id || !x.dia || !Array.isArray(x.nos))
        return null;
      return x.nos.length > 1 ? x : null;
    } catch (_) {
      return null;
    }
  }

  function gravar() {
    try {
      if (v) localStorage.setItem(CHAVE, JSON.stringify(v));
      else localStorage.removeItem(CHAVE);
    } catch (_) {}
  }

  function mudou() {
    gravar();
    desenhar();
    try {
      window.dispatchEvent(new CustomEvent("lt:viagem"));
    } catch (_) {}
  }

  const previstaBoa = (h) => !!h && /^\d/.test(h);

  function nosDe(nodes) {
    const out = [];
    for (const n of nodes || []) {
      const k = chaveDe(n.NomeEstacao) || chaveDe(n.EstacaoID);
      if (!k || out.some((x) => x[0] === k)) continue;
      const prog = n.HoraProgramada || n.HoraPrevista || "";
      if (!previstaBoa(prog)) continue;
      out.push([
        k,
        prog,
        previstaBoa(n.HoraPrevista) ? n.HoraPrevista : "",
        n.ComboioPassou ? 1 : 0,
        n.Linha ? String(n.Linha) : "",
        n.NaoPassa ? 1 : 0,
      ]);
    }
    return out;
  }

  // ─── HORÁRIO INTELIGENTE ───────────────────────────────────────────────
  // Só se estiver ligado e completo, no sentido deste comboio, e se ele parar
  // nas duas estações pela ordem certa.
  function doHorarioInteligente(nos) {
    const ls = (k) => {
      try {
        return localStorage.getItem(k) || "";
      } catch (_) {
        return "";
      }
    };
    if (ls("smart_enabled") !== "true") return null;
    const norte =
      ORDEM.indexOf(nos[0][0]) < ORDEM.indexOf(nos[nos.length - 1][0]);
    const s = norte ? "lisboa" : "margem";
    const org = ls(`smart_${s}_org`);
    const dst = ls(`smart_${s}_dest`);
    const para = (k) => nos.findIndex((n) => n[0] === k && !n[5]);
    const i = para(org);
    const j = para(dst);
    return i >= 0 && j > i ? { org, dst } : null;
  }

  // ─── AÇÕES ─────────────────────────────────────────────────────────────

  function iniciar(train, opts) {
    const nos = nosDe(train && train.nodes);
    if (nos.length < 2) return false;
    const agora = Date.now();
    const vivo = !!(train.live || train.isLive);
    v = {
      v: 1,
      id: String(train.id),
      num: String(train.numero || train.id),
      dia: diaDeServico(agora),
      carr: train.carriages || 4,
      occ: train.occupancy == null ? null : train.occupancy,
      extra: train.isExtra ? 1 : 0,
      nos,
      entra: null,
      sai: null,
      hi: "", // "e", "s" ou "es": o que veio do horário inteligente
      atraso: vivo ? 0 : Math.max(0, Math.floor(Number(train.delayMin) || 0)),
      e: train.isSuppressed ? 3 : train.isPerturbacao ? 2 : vivo ? 1 : 0,
      t: vivo ? agora : 0, // último percurso ao vivo
      ok: vivo ? agora : 0, // última resposta da API
      chegou: 0,
    };
    const para = (k) => nos.findIndex((n) => n[0] === k && !n[5]);
    const hi = doHorarioInteligente(nos);
    const entrada = opts && opts.entrada;
    const iE = entrada ? para(entrada) : -1;
    if (iE >= 0 && iE < nos.length - 1) v.entra = entrada;
    else if (hi) {
      v.entra = hi.org;
      v.hi += "e";
    }
    if (hi) {
      const j = para(hi.dst);
      if (j > (v.entra ? para(v.entra) : -1) && !nos[j][3]) {
        v.sai = hi.dst;
        v.hi += "s";
      }
    }
    ligar();
    mudou();
    atualizar();
    return true;
  }

  function definir(qual, key) {
    if (!v || (qual !== "entra" && qual !== "sai")) return false;
    const i = key ? v.nos.findIndex((n) => n[0] === key && !n[5]) : -1;
    if (key && i < 0) return false;
    v[qual] = key || null;
    v.hi = v.hi.replace(qual === "entra" ? "e" : "s", "");
    const pos = (k) => v.nos.findIndex((n) => n[0] === k);
    // Entrar depois de sair não existe: a outra ponta fica por escolher.
    if (v.entra && v.sai && pos(v.entra) >= pos(v.sai)) {
      const outra = qual === "entra" ? "sai" : "entra";
      v[outra] = null;
      v.hi = v.hi.replace(outra === "entra" ? "e" : "s", "");
    }
    v.chegou = 0;
    mudou();
    return true;
  }

  function terminar() {
    if (!v) return;
    v = null;
    desligar();
    mudou();
  }

  // ─── ESTADO ────────────────────────────────────────────────────────────

  const vivoAgora = (agora) => !!v.t && agora - v.t < FRESCO_MS;

  // A hora a contar para um nó: a prevista, se veio com o percurso ao vivo;
  // senão a programada mais o atraso conhecido.
  function horaDoNo(n) {
    const usaPrev = v.t && n[2];
    const ms = msDe(v.dia, usaPrev ? n[2] : n[1]);
    return ms == null ? 0 : ms + (usaPrev ? 0 : v.atraso * 60000);
  }

  function atrasoMin(n) {
    if (!n) return v.atraso;
    if (!v.t || !n[2]) return v.atraso;
    const a = msDe(v.dia, n[2]) - msDe(v.dia, n[1]);
    return Math.max(0, Math.floor(a / 60000));
  }

  function estado(agora) {
    if (!v) return null;
    agora = agora || Date.now();
    const vivo = vivoAgora(agora);
    const nos = v.nos.filter((n) => !n[5]);
    const h = nos.map(horaDoNo);
    const passou = nos.map((n, i) => !!n[3] || (!vivo && agora >= h[i]));
    // Um nó passado arrasta os anteriores (uma falha da fonte não recua).
    for (let i = nos.length - 2; i >= 0; i--)
      if (passou[i + 1]) passou[i] = true;

    const ult = nos.length - 1;
    const iE = v.entra ? nos.findIndex((n) => n[0] === v.entra) : -1;
    const iS = v.sai ? nos.findIndex((n) => n[0] === v.sai) : -1;
    const fim = iS >= 0 ? iS : ult;
    const ini = iE >= 0 ? iE : 0;
    const prox = passou.indexOf(false);
    const no = (i) =>
      i >= 0 && nos[i]
        ? {
            key: nos[i][0],
            nome: nomeDe(nos[i][0]),
            ts: h[i],
            linha: nos[i][4],
          }
        : null;

    const r = {
      vivo,
      semRede: typeof navigator !== "undefined" && navigator.onLine === false,
      destino: nomeDe(nos[ult][0]),
      prox: no(prox),
      anterior: no((prox < 0 ? nos.length : prox) - 1), // a última já passada
      faltam: iE >= 0 && prox >= 0 ? iE - prox + 1 : 0, // até à entrada
      entra: no(iE),
      sai: no(iS),
      primeira: no(0),
      fimTs: h[fim],
      atraso: atrasoMin(nos[prox < 0 ? ult : prox]),
      perturbacao: v.e === 2,
      passadas: Math.max(0, passou.slice(ini, fim + 1).filter(Boolean).length),
      total: fim - ini + 1,
      fase: "anda",
    };

    const saltou = v.sai && v.nos.some((n) => n[0] === v.sai && n[5]);
    if (v.e === 3) r.fase = "suprimido";
    else if (saltou) {
      r.fase = "salta";
      r.saiNome = nomeDe(v.sai);
    } else if (passou[fim]) r.fase = "chegou";
    else if (prox === 0 || (iE >= 0 && prox <= iE)) r.fase = "antes";
    else if (iS >= 0 && prox === iS) r.fase = "proxima";
    return r;
  }

  // Já não interessa? (e o que o decide, para nada ficar guardado a mais)
  function acabou(agora, r) {
    if (v.dia !== diaDeServico(agora)) return true;
    const ultimo = v.nos.filter((n) => !n[5]).pop();
    if (!ultimo) return true;
    if (agora > msDe(v.dia, ultimo[1]) + LIMITE_MS) return true;
    if (r.fase === "suprimido" || r.fase === "salta")
      return agora > horaDoNo(ultimo);
    if (r.fase !== "chegou") return false;
    if (!r.vivo) return agora > r.fimTs + SEM_REDE_MS;
    if (!v.sai) return true; // o comboio terminou
    // Voltar à app muito depois não repete o "Chegaste".
    if (!v.chegou) {
      v.chegou = Math.min(agora, Math.max(r.fimTs, agora - CHEGOU_MS + 60000));
      gravar();
    }
    return agora - v.chegou > CHEGOU_MS;
  }

  // O comboio no formato do painel de detalhes, com o que se sabe agora.
  function comboio() {
    if (!v) return null;
    const agora = Date.now();
    const vivo = vivoAgora(agora);
    const nodes = v.nos.map((n) => {
      const ts = horaDoNo(n);
      const d = new Date(ts);
      return {
        ComboioPassou: !!n[3] || (!vivo && agora >= ts),
        HoraProgramada: n[1],
        HoraReal: "HH:MM:SS",
        AtrasoReal: 0,
        HoraPrevista: ts ? `${hhmm(ts)}:${z(d.getSeconds())}` : "",
        NomeEstacao: nomeDe(n[0]),
        Linha: n[4] || null,
        NaoPassa: !!n[5],
      };
    });
    const servidas = nodes.filter((n) => !n.NaoPassa);
    return {
      id: v.id,
      numero: v.num,
      origem: servidas.length ? servidas[0].NomeEstacao : "",
      destino: servidas.length ? servidas[servidas.length - 1].NomeEstacao : "",
      nodes,
      carriages: v.carr,
      occupancy: v.occ,
      live: vivo && (v.e === 1 || v.e === 2),
      isExtra: !!v.extra,
      isSuppressed: v.e === 3,
      isPerturbacao: v.e === 2,
      delayMin: v.t ? 0 : v.atraso,
      isOffline: !v.ok || agora - v.ok > FRESCO_MS,
      semMapa: true,
    };
  }

  // ─── TEMPO REAL ────────────────────────────────────────────────────────

  const carregados = new Map();
  function script(src, pronto) {
    if (pronto()) return Promise.resolve();
    if (!carregados.has(src)) {
      carregados.set(
        src,
        new Promise((ok, erro) => {
          const s = document.createElement("script");
          s.src = src;
          s.async = true;
          s.onload = () => (pronto() ? ok() : erro(new Error(src)));
          s.onerror = () => {
            carregados.delete(src); // deixa tentar outra vez
            s.remove();
            erro(new Error(src));
          };
          document.head.appendChild(s);
        }),
      );
    }
    return carregados.get(src);
  }

  let aPedir = false;
  async function atualizar() {
    if (!v || aPedir || document.hidden || navigator.onLine === false) return;
    aPedir = true;
    const id = v.id;
    const corta = window.AbortController ? new AbortController() : null;
    const t = corta && setTimeout(() => corta.abort(), 10000);
    try {
      await script("/assets/js/shared/api-v2.js", () => !!window.LTApi);
      const A = window.LTApi;
      const r = await A.get(
        A.PATHS.trip(id),
        corta ? { signal: corta.signal } : undefined,
      );
      if (!r.ok) return;
      const raw = await r.json();
      if (!v || v.id !== id || !raw || raw.err || String(raw.id) !== id) return;
      aplicar(raw, A.tripToV1(raw));
    } catch (_) {
      // sem rede ou sem resposta: fica o último percurso conhecido
    } finally {
      if (t) clearTimeout(t);
      aPedir = false;
      relogio();
    }
  }

  function aplicar(raw, t) {
    const agora = Date.now();
    const antes = JSON.stringify([v.nos, v.e, v.atraso]);
    v.ok = agora;
    if (raw.e !== 9) v.e = Number(raw.e) || 0;
    const novos = nosDe(t.NodesPassagemComboio);
    if (novos.length > 1) {
      // Os saltados não vêm no percurso: ficam os que já se conheciam.
      const vem = new Map(novos.map((n) => [n[0], n]));
      const todos = v.nos.map((n) => vem.get(n[0]) || n);
      for (const n of novos)
        if (!todos.some((x) => x[0] === n[0])) todos.push(n);
      const norte =
        ORDEM.indexOf(novos[0][0]) < ORDEM.indexOf(novos[novos.length - 1][0]);
      todos.sort(
        (a, b) =>
          (ORDEM.indexOf(a[0]) - ORDEM.indexOf(b[0])) * (norte ? 1 : -1),
      );
      v.nos = todos;
      v.t = agora;
      v.atraso = Math.max(
        0,
        Math.floor((Number((raw.st[raw.n] || {}).d) || 0) / 60),
      );
    } else {
      v.t = 0; // só o estado: ainda está programado
      v.atraso = Math.max(0, Math.floor((Number(raw.a) || 0) / 60));
      const linhas = t.linhas || {};
      for (const id in linhas) {
        const n = v.nos.find((x) => x[0] === chaveDe(id));
        if (n) n[4] = String(linhas[id]);
      }
    }
    const saltadas = new Set((t._skippedStations || []).map((x) => x.key));
    for (const n of v.nos) n[5] = saltadas.has(n[0]) ? 1 : 0;
    // "Realizado" sem percurso: já não anda.
    if (v.e === 4) {
      for (const n of v.nos) n[3] = 1;
      v.t = agora;
    }
    gravar();
    if (JSON.stringify([v.nos, v.e, v.atraso]) !== antes)
      window.dispatchEvent(new CustomEvent("lt:viagem"));
  }

  // ─── BARRA ─────────────────────────────────────────────────────────────

  let barra = null;
  let partes = null;
  let ultimo = "";

  function estilos() {
    if (document.getElementById("lt-vg-css")) return;
    const el = document.createElement("style");
    el.id = "lt-vg-css";
    // --vg-h: o espaço que a página guarda em baixo. Nas páginas que já põem o
    // conteúdo num <main> fixo (app) ou por cima do mapa, são elas que o leem.
    el.textContent = `
    :root{--vg-h:0px}
    html.lt-vg-on{--vg-h:calc(64px + env(safe-area-inset-bottom,0px))}
    html.lt-vg-on body{padding-bottom:var(--vg-h)}
    .lt-vg{position:fixed;left:0;right:0;bottom:0;z-index:34;box-sizing:border-box;width:100%;
      height:calc(64px + env(safe-area-inset-bottom,0px));
      padding:4px max(16px,env(safe-area-inset-right,0px)) env(safe-area-inset-bottom,0px) max(16px,env(safe-area-inset-left,0px));
      display:flex;align-items:center;gap:12px;text-align:left;
      background:#09090b;color:#fff;font-family:"Inter",system-ui,sans-serif;
      touch-action:manipulation;transition:background-color .2s ease,transform .3s cubic-bezier(.22,.61,.36,1)}
    html.dark .lt-vg{background:#1c1c20}
    .lt-vg.is-ja,html.dark .lt-vg.is-ja{background:#2563eb}
    .lt-vg.is-mal,html.dark .lt-vg.is-mal{background:#b91c1c}
    .lt-vg-ab{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;background:none;cursor:pointer;
      -webkit-tap-highlight-color:transparent}
    .lt-vg-ab:focus-visible{outline:2px solid #fff;outline-offset:-4px}
    .lt-vg-tr,.lt-vg-tx,.lt-vg-h{pointer-events:none}
    .lt-vg-l{position:relative;flex:none;display:flex;gap:6px}
    .lt-vg-l:empty{display:none}
    .lt-vg-l button{position:relative;width:32px;height:32px;padding:0;display:inline-flex;align-items:center;justify-content:center;
      border:0;border-radius:999px;background:#fff;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s ease}
    .lt-vg-l button::after{content:"";position:absolute;inset:-12px -3px}
    .lt-vg-l button:active{transform:scale(.9)}
    .lt-vg-l button:focus-visible{outline:2px solid #fff;outline-offset:2px}
    .lt-vg-l button.is-busy{opacity:.5;pointer-events:none}
    .lt-vg-l img{width:19px;height:19px;object-fit:contain;display:block}
    .lt-vg-tr{position:absolute;left:0;right:0;top:0;height:4px;display:flex;gap:2px}
    .lt-vg-tr i{flex:1;background:#fff;opacity:.26}
    .lt-vg-tr i.on{opacity:1}
    .lt-vg-tx{flex:1;min-width:0;display:block}
    .lt-vg-a,.lt-vg-b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .lt-vg-a{font-size:15px;line-height:1.25;font-weight:600;letter-spacing:-.012em}
    .lt-vg-b{margin-top:2px;font-size:13px;line-height:1.25;font-weight:400;color:rgba(255,255,255,.78)}
    .lt-vg.is-ja .lt-vg-b,.lt-vg.is-mal .lt-vg-b{color:rgba(255,255,255,.92)}
    .lt-vg-h{flex:none;font-size:22px;font-weight:300;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
    .lt-vg-h:empty{display:none}
    /* A sugestão: uma linha por cima da barra, nas cores da página. */
    html.lt-vg-sug{--vg-h:calc(108px + env(safe-area-inset-bottom,0px))}
    .lt-vg-s{position:absolute;left:0;right:0;bottom:100%;height:44px;box-sizing:border-box;padding-left:inherit;padding-right:4px;
      display:flex;align-items:center;gap:12px;background:#fff;color:#71717a;border-top:1px solid #e4e4e7;
      font-size:14px;line-height:1.2;white-space:nowrap}
    html.dark .lt-vg-s{background:#09090b;color:#a1a1aa;border-color:rgba(255,255,255,.12)}
    .lt-vg-s[hidden]{display:none}
    .lt-vg-s a{display:inline-flex;align-items:center;height:44px;color:#09090b;font-weight:600;text-decoration:underline;
      text-decoration-thickness:1px;text-underline-offset:3px}
    html.dark .lt-vg-s a{color:#fafafa}
    .lt-vg-s a:hover{color:#2563eb}
    html.dark .lt-vg-s a:hover{color:#3b82f6}
    .lt-vg-s button{flex:none;width:44px;height:44px;margin-left:auto;padding:0;border:0;background:none;color:inherit;cursor:pointer;
      display:inline-flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent}
    .lt-vg-s svg{width:16px;height:16px}
    .lt-vg-s :focus-visible{outline:2px solid #2563eb;outline-offset:-2px}
    body:has(#details-panel:not([data-state="closed"])) .lt-vg{transform:translateY(100%);visibility:hidden;
      transition:transform .3s cubic-bezier(.22,.61,.36,1),visibility 0s linear .3s}
    /* Tablets: a toda a largura, para não tapar o conteúdo, com o texto ao
       centro. Computador: um cartão ao canto. */
    @media (min-width:680px){.lt-vg{padding-left:calc(50% - 320px);padding-right:calc(50% - 320px)}
      .lt-vg-s{padding-left:calc(50% - 320px);padding-right:calc(50% - 334px)}}
    @media (min-width:1280px){
      html.lt-vg-on{--vg-h:0px}
      html.lt-vg-on body{padding-bottom:7rem}
      html.lt-vg-sug body{padding-bottom:9.75rem}
      .lt-vg-s{padding:0 0 0 16px;border:1px solid #e4e4e7;border-bottom:0}
      .lt-vg{left:auto;right:2rem;bottom:2rem;width:360px;height:64px;padding:4px 16px 0}
      body:has(#details-panel:not([data-state="closed"])) .lt-vg{transform:translateY(calc(100% + 2rem))}
    }
    @media (max-width:339.98px){.lt-vg{gap:8px;padding-left:12px;padding-right:12px}.lt-vg-a{font-size:14px}.lt-vg-b{font-size:12.5px}.lt-vg-h{font-size:19px}.lt-vg-l{gap:4px}.lt-vg-l button{width:30px;height:30px}.lt-vg-s span{display:none}}
    @media (prefers-reduced-motion:reduce){.lt-vg{transition:none!important}}
    @media print{.lt-vg{display:none}}`;
    document.head.appendChild(el);
  }

  function criarBarra() {
    if (barra) return;
    estilos();
    barra = document.createElement("div");
    barra.className = "lt-vg";
    barra.innerHTML =
      '<button type="button" class="lt-vg-ab"></button>' +
      '<span class="lt-vg-tr" aria-hidden="true"></span>' +
      '<span class="lt-vg-tx"><span class="lt-vg-a"></span><span class="lt-vg-b"></span></span>' +
      '<span class="lt-vg-h"></span>' +
      '<div class="lt-vg-l" role="group" aria-label="Ligações"></div>' +
      '<div class="lt-vg-s" role="group" aria-label="Sugestão para o caminho" hidden>' +
      "<span>Entretanto</span>" +
      '<a href="/sudoku" data-s="sudoku">Sudoku</a>' +
      '<button type="button" data-s="fechar" aria-label="Fechar sugestão"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>' +
      "</div>";
    partes = {
      tr: barra.querySelector(".lt-vg-tr"),
      a: barra.querySelector(".lt-vg-a"),
      b: barra.querySelector(".lt-vg-b"),
      h: barra.querySelector(".lt-vg-h"),
      ab: barra.querySelector(".lt-vg-ab"),
      l: barra.querySelector(".lt-vg-l"),
      s: barra.querySelector(".lt-vg-s"),
    };
    partes.s.addEventListener("click", tocarSugestao);
    partes.ab.addEventListener("click", abrir);
    partes.l.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b) abrirLigacao(b);
    });
    document.body.appendChild(barra);
  }

  // ─── SUGESTÃO PARA O CAMINHO ───────────────────────────────────────────

  let sugFechada = false; // se o localStorage falhar, vale até sair da página
  function sugestaoCabe(r, agora) {
    if (sugFechada || r.fase !== "anda" || r.fimTs - agora < SUG_MINIMO_MS)
      return false;
    if (/^\/sudoku(\.html)?\/?$/.test(window.location.pathname)) return false;
    try {
      const idade = agora - Number(localStorage.getItem(CHAVE_SUG) || 0);
      return idade < 0 || idade > SUG_FECHADA_MS;
    } catch (_) {
      return true;
    }
  }

  function desenharSugestao(r, agora) {
    const ver = sugestaoCabe(r, agora);
    partes.s.hidden = !ver;
    document.documentElement.classList.toggle("lt-vg-sug", ver);
    // Conta uma vez por viagem, mesmo mudando de página.
    if (ver && !v.sug) {
      v.sug = 1;
      gravar();
      window.LTEvento?.("viagem_sugestao_mostrar");
    }
  }

  function tocarSugestao(e) {
    const alvo = e.target.closest("[data-s]");
    if (!alvo) return;
    const qual = alvo.getAttribute("data-s");
    window.LTEvento?.("viagem_sugestao_escolher", { escolha: qual });
    if (qual !== "fechar") return;
    sugFechada = true;
    try {
      localStorage.setItem(CHAVE_SUG, String(Date.now()));
    } catch (_) {}
    relogio();
    if (partes) partes.ab.focus({ preventScroll: true });
  }

  // ─── LIGAÇÕES NA BARRA ─────────────────────────────────────────────────

  // A estação cujas ligações interessam agora, ou null.
  function estacaoLig(r) {
    if (r.fase === "proxima" || (r.fase === "chegou" && r.sai)) return r.sai;
    return r.fase === "anda" && !r.sai ? r.prox : null;
  }

  // Os dados vêm do detalhes-comboio.js, pedido só quando fazem falta. Se
  // falhar (sem rede), tenta outra vez passado um minuto.
  let ligProntas = false;
  let ligTentou = 0;
  function pedirLigacoes() {
    if (Date.now() - ligTentou < 60000) return;
    ligTentou = Date.now();
    carregarPainel()
      .then(() => window.DetalhesComboio.carregarLigacoes())
      .then(() => {
        ligProntas = true;
        desenhar();
      })
      .catch(() => {});
  }
  function botoesLig(est) {
    if (!est) return [];
    if (ligProntas) return window.DetalhesComboio.botoesLigacao(est.nome);
    pedirLigacoes();
    return [];
  }

  // Com os botões à direita, a hora passa para a segunda linha.
  function textosCurtos(r, est) {
    const quando = `às ${hhmm(est.ts)}`;
    if (r.fase === "proxima")
      return { a: "Sais na próxima", b: `${est.nome} ${quando}`, c: "is-ja" };
    if (r.fase === "chegou")
      return r.vivo
        ? { a: "Chegaste", b: est.nome, c: "is-ja" }
        : { a: est.nome, b: "Já deves ter chegado", c: "" };
    const nota =
      r.atraso >= 1 ? `+${r.atraso} min` : r.semRede ? "sem rede" : "";
    return {
      a: est.nome,
      b: `Próxima, ${quando}${nota ? " · " + nota : ""}`,
      c: "",
    };
  }

  async function abrirLigacao(b) {
    const r = estado();
    const est = r && estacaoLig(r);
    const a = est && botoesLig(est)[Number(b.dataset.i)];
    if (!a || barra.querySelector(".is-busy")) return;
    const alvo = {
      op: a.op,
      name: a.name,
      stopId: a.stopId,
      // Já lá está? As partidas contam a partir de agora.
      fromTime: est.ts > Date.now() ? est.ts : undefined,
    };
    const t = comboio();
    b.classList.add("is-busy");
    try {
      await painelDaPagina().ligacaoDe(t, alvo);
    } catch (_) {
      if (partes) partes.b.textContent = "Sem ligação à internet";
      ultimo = ""; // o próximo desenhar() repõe o texto
    } finally {
      b.classList.remove("is-busy");
    }
  }

  function textos(r) {
    const atraso = r.atraso >= 1 ? `atraso de ${r.atraso} min` : "";
    const nota = r.semRede ? "sem rede" : "pelo horário";
    const junta = (...x) => x.filter(Boolean).join(" · ");
    if (r.fase === "suprimido")
      return {
        a: "Comboio suprimido",
        b: "Toca para ver as próximas partidas",
        h: "",
        c: "is-mal",
      };
    if (r.fase === "salta")
      return {
        a: `Não para em ${r.saiNome}`,
        b: "Trajeto alterado. Toca para ver",
        h: "",
        c: "is-mal",
      };
    if (r.fase === "chegou") {
      const onde = r.sai ? r.sai.nome : r.destino;
      return r.vivo
        ? { a: `Chegaste a ${onde}`, b: "Boa continuação", h: "", c: "is-ja" }
        : {
            a: `Já deves estar em ${onde}`,
            b: r.semRede ? "Sem rede, pelo horário" : "Pelo horário",
            h: "",
            c: "",
          };
    }
    if (r.fase === "antes") {
      const e = r.entra || r.primeira;
      // Entra mais à frente: interessa saber por onde anda o comboio.
      if (r.entra && r.entra.key !== r.primeira.key) {
        const extra = r.perturbacao
          ? "possível perturbação"
          : r.atraso >= 1
            ? `+${r.atraso} min`
            : r.vivo
              ? ""
              : nota;
        if (!r.anterior)
          return {
            a: `Ainda não saiu de ${r.primeira.nome}`,
            b: junta(`Chega a ${e.nome}`, extra),
            h: hhmm(e.ts),
            c: "",
          };
        // Pelo horário é uma conta, não uma posição: não se afirma.
        if (r.faltam === 1)
          return {
            a: r.vivo ? "Comboio a chegar" : "Deve estar a chegar",
            b: junta(
              e.nome + (e.linha ? `, linha ${e.linha}` : ""),
              extra || `passou em ${r.anterior.nome}`,
            ),
            h: hhmm(e.ts),
            c: r.vivo ? "is-ja" : "",
          };
        // A primeira estação é de onde sai; nas outras, passa.
        const onde =
          r.anterior.key === r.primeira.key
            ? `${r.vivo ? "Saiu" : "Deve ter saído"} de `
            : `${r.vivo ? "Passou" : "Deve ter passado"} em `;
        return {
          a: onde + r.anterior.nome,
          b: extra
            ? `${r.faltam} estações até ${e.nome} · ${extra}`
            : `Faltam ${r.faltam} estações até ${e.nome}`,
          h: hhmm(e.ts),
          c: "",
        };
      }
      return {
        a: `Para ${r.destino}`,
        b: junta(
          `Em ${e.nome}`,
          r.perturbacao
            ? "possível perturbação"
            : atraso || (r.vivo ? "a horas" : nota),
          e.linha && !atraso && !r.perturbacao ? `linha ${e.linha}` : "",
        ),
        h: hhmm(e.ts),
        c: "",
      };
    }
    if (r.fase === "proxima")
      return {
        a: `Sais na próxima: ${r.sai.nome}`,
        b: r.vivo
          ? atraso
            ? atraso[0].toUpperCase() + atraso.slice(1)
            : "A horas"
          : r.semRede
            ? "Sem rede, pelo horário"
            : "Pelo horário",
        h: hhmm(r.sai.ts),
        c: "is-ja",
      };
    return {
      a: `Próxima: ${r.prox.nome}`,
      b: r.sai
        ? r.vivo
          ? `Sais em ${r.sai.nome} às ${hhmm(r.sai.ts)}`
          : `Sais às ${hhmm(r.sai.ts)} · ${nota}`
        : junta(
            `Para ${r.destino}`,
            r.perturbacao ? "possível perturbação" : r.vivo ? atraso : nota,
          ),
      h: hhmm(r.prox.ts),
      c: "",
    };
  }

  function desenhar() {
    if (!v) {
      if (barra) barra.remove();
      barra = partes = null;
      ultimo = "";
      document.documentElement.classList.remove("lt-vg-on", "lt-vg-sug");
      return;
    }
    const agora = Date.now();
    const r = estado(agora);
    if (acabou(agora, r)) return terminar();
    const est = estacaoLig(r);
    const ligs = botoesLig(est);
    const t = ligs.length
      ? Object.assign({ h: "" }, textosCurtos(r, est))
      : textos(r);
    const idLigs = ligs.length ? est.key : "";
    const assinatura = [t.a, t.b, t.h, t.c, r.passadas, r.total, idLigs].join(
      "|",
    );
    if (barra) desenharSugestao(r, agora);
    if (assinatura === ultimo && barra) return; // nada mudou: não toca no DOM
    ultimo = assinatura;
    if (!barra) {
      criarBarra();
      desenharSugestao(r, agora);
    }
    document.documentElement.classList.add("lt-vg-on");
    barra.className = `lt-vg ${t.c}`.trim();
    partes.a.textContent = t.a;
    partes.b.textContent = t.b;
    partes.h.textContent = t.h;
    partes.tr.innerHTML = Array.from(
      { length: r.total },
      (_, i) => `<i${i < r.passadas ? ' class="on"' : ""}></i>`,
    ).join("");
    if (partes.l.dataset.k !== idLigs) {
      partes.l.dataset.k = idLigs;
      partes.l.innerHTML = ligs
        .map(
          (a, i) =>
            `<button type="button" data-i="${i}" title="${a.nome}" aria-label="Ver ${a.nome} em ${a.name}"><img src="${a.src}" alt=""></button>`,
        )
        .join("");
    }
    partes.ab.setAttribute(
      "aria-label",
      `${t.a}${t.h ? ", " + t.h : ""}. ${t.b}. Abrir o comboio`,
    );
  }

  // ─── ABRIR O COMBOIO ───────────────────────────────────────────────────

  let painel = null;
  const carregarPainel = () =>
    script(
      "/assets/js/shared/detalhes-comboio.js",
      () => !!window.DetalhesComboio,
    );

  // No mapa é o painel do mapa (seguir, 3D…); nas outras páginas, um igual.
  function painelDaPagina() {
    if (window.MapaDetails) return window.MapaDetails;
    if (!painel)
      painel = window.DetalhesComboio.create({
        panelId: "details-panel",
        backdropId: "details-backdrop",
        autoMount: true,
        zIndex: 60,
        semMini: true,
        stationName: (n) => n,
        mapUrl: (t) => (t.live ? "/mapa#" + encodeURIComponent(t.id) : null),
        shareUrl: (t) =>
          `${window.location.origin}/mapa#${encodeURIComponent(t.id)}`,
        getLiveTrain: (id) => (v && v.id === id ? comboio() : null),
        ligacoes: window.DetalhesComboio.ligacoesPadrao(),
      });
    return painel;
  }

  async function abrir() {
    if (!v) return;
    window.LTEvento?.("viagem_abrir");
    const r = estado();
    if (r.fase === "suprimido") {
      const k = v.entra || v.nos[0][0];
      window.location.href = `/estacao/${k.replace(/_/g, "-")}`;
      return;
    }
    if (window.MapaDetails) {
      const M = window.MapaComboios;
      const t = M && M.porId ? M.porId(v.id) : null;
      window.MapaDetails.open(t || comboio(), { state: "expanded" });
      return;
    }
    try {
      await carregarPainel();
    } catch (_) {
      return;
    }
    if (v) painelDaPagina().open(comboio());
  }

  // ─── RELÓGIO ───────────────────────────────────────────────────────────

  let tRelogio = 0;
  let tPedido = 0;
  function relogio() {
    desenhar();
    if (painel && painel.isOpen() && v) painel.refresh(comboio());
  }
  function ligar() {
    desligar();
    tRelogio = setInterval(() => {
      if (!document.hidden) relogio();
    }, RELOGIO_MS);
    tPedido = setInterval(atualizar, PEDIDO_MS);
  }
  function desligar() {
    clearInterval(tRelogio);
    clearInterval(tPedido);
    tRelogio = tPedido = 0;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !v) return;
    relogio();
    atualizar();
  });
  window.addEventListener("online", () => v && atualizar());
  window.addEventListener("offline", () => v && relogio());
  // Outro separador começou, mudou ou acabou a viagem.
  window.addEventListener("storage", (e) => {
    if (e.key !== CHAVE && e.key !== null) return;
    v = ler();
    if (v) ligar();
    else desligar();
    desenhar();
    window.dispatchEvent(new CustomEvent("lt:viagem"));
  });

  window.LTViagem = {
    iniciar,
    terminar,
    definir,
    get: () => (v ? Object.assign({}, v) : null),
    id: () => (v ? v.id : null),
    comboio,
    estado,
    abrir,
    chaveDe,
    nomeDe,
  };

  if (v) {
    ligar();
    desenhar();
    if (v) atualizar();
  }
  window.dispatchEvent(new CustomEvent("lt:viagem"));
})();
