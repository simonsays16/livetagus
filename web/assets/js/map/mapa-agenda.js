/**
 * mapa-agenda.js · LiveTagus (mapa) · TESTE
 *
 * Os eventos da Agenda Cultural de Lisboa no mapa: um símbolo por local (com
 * o número de eventos, se houver mais do que um). Tocar abre um bottom sheet
 * com a imagem e a informação; num local com vários eventos abre primeiro a
 * lista.
 *
 * Liga-se em "Mostrar no mapa" (botão do olho) ou com /mapa?agenda. Vem
 * DESLIGADO: enquanto não for ligado, não faz nenhum pedido.
 * Ligado no interruptor, fica ligado até ser desligado lá. Pelo ?agenda ou
 * pela sugestão do "Seguir Viagem" (mostrar) vale só para essa visita, a não
 * ser que já estivesse ligado no interruptor.
 *
 * Dados (API pública da agendalx.pt, directamente do browser):
 *   /events?per_page=50&page=N   a API não passa de 50 por página; pede-se
 *                                até vir uma página incompleta
 *   /venues                      1,1 MB (170 KB comprimidos); guarda-se só o
 *                                ponto e a morada, durante 7 dias
 * O evento traz o id do local e as coordenadas vêm dos locais (id = term_id).
 * Um local sem coordenadas válidas não aparece: não se inventa a posição.
 *
 * PRIVACIDADE: a localização do utilizador não entra aqui. Com a camada
 * ligada, o telemóvel fala directamente com a agendalx.pt (que vê o IP, como
 * em qualquer site).
 *
 * MÓDULO À PARTE — não muda nenhum outro. Usa só o que já é público:
 * MapaRender.quandoMapa, LTArranque, MapaView.secao e o evento "lt:painel".
 * Para tirar: apagar este ficheiro, o <script> no mapa.html e
 * "https://www.agendalx.pt" no netlify.toml (img-src e connect-src).
 *
 * API: window.MapaAgenda.ligar(bool) | ligada() | mostrar() | abrir(idLocal)
 *      | close() | isOpen()
 *   mostrar(): liga e leva o mapa a Lisboa (sugestão do viagem.js)
 *
 * Inclusão: <script src="/assets/js/map/mapa-agenda.js" defer></script> (depois do mapa.js)
 */

(function () {
  "use strict";
  if (window.MapaAgenda) return;

  // ═══ CONFIGURAÇÃO ══════════════════════════════════════════════════════
  const SITE = "https://www.agendalx.pt";
  const API = SITE + "/wp-json/agendalx/v1";
  const POR_PAGINA = 50; // o máximo que a API aceita
  const MAX_PAGINAS = 20; // travão, se a API deixar de paginar
  const TIMEOUT = 15000;

  const KEY = "lt_agenda"; // { on, temas }: on = ligada no interruptor
  const KEY_LOCAIS = "lt_agenda_locais"; // { t, v: { id: [lat, lng, morada] } }
  const KEY_EVENTOS = "lt_agenda_eventos"; // sessionStorage: { t, v }
  const VALE_LOCAIS = 7 * 864e5;
  const VALE_EVENTOS = 36e5;

  // Há locais em (0,0), com as coordenadas trocadas ou noutro sítio.
  const AREA = { minLat: 38.4, maxLat: 39.1, minLng: -9.6, maxLng: -8.7 };
  // Ponto por omissão (Terreiro do Paço) de 10 locais que não ficam lá, como
  // a Biblioteca do ISCTE.
  const PONTO_FALSO = "38.707751,-9.136592";

  const SRC = "lt-agenda";
  const LAYER = "lt-agenda-locais";
  const LISBOA = { center: [-9.15, 38.728], zoom: 12 };
  // Conta como um gesto da pessoa: o "localizar ao abrir" (mapa-perto.js) não
  // tira depois o mapa de Lisboa.
  const PEDIDO = { originalEvent: { type: "agenda" } };
  const FERTAGUS = "fertagus-stations-fav"; // a primeira camada das estações
  const SEM_TEMA = "Outros"; // eventos que a API manda sem categoria

  // ═══ ESTADO ════════════════════════════════════════════════════════════
  let map = null;
  // on: está no mapa agora; fixa: foi a pessoa que a ligou no interruptor.
  // Sem temas escolhidos = tudo.
  let prefs = { on: false, fixa: false, temas: [] };
  let locais = null; // { id: [lat, lng, morada] }
  let eventos = [];
  let temas = []; // [nome, n.º de eventos no mapa], do maior para o menor
  let porLocal = new Map(); // id → { id, nome, morada, lat, lng, eventos }
  let selecionado = null;
  let fase = "parado"; // parado | a-carregar | pronto | erro
  let emCurso = null;

  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p) {
      prefs.on = prefs.fixa = p.on === true;
      if (Array.isArray(p.temas))
        prefs.temas = p.temas.filter((t) => typeof t === "string");
    }
  } catch (_) {}
  // O ?agenda sai do endereço depois de lido: recarregar não volta a ligar.
  let veioDoLink = false;
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has("agenda")) {
      prefs.on = veioDoLink = true;
      u.searchParams.delete("agenda");
      window.history.replaceState(window.history.state, "", u);
    }
  } catch (_) {}

  function guardarPrefs() {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ on: prefs.fixa, temas: prefs.temas }),
      );
    } catch (_) {}
  }

  const escuro = () => document.documentElement.classList.contains("dark");

  // ═══ TEXTO ═════════════════════════════════════════════════════════════
  // A API traz HTML e entidades. Passa a texto num documento inerte (não
  // corre scripts nem pede imagens) e só entra na página por textContent.
  function texto(html) {
    if (!html) return "";
    const s = String(html).replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, "\n");
    const d = new DOMParser().parseFromString(s, "text/html");
    return (d.body.textContent || "")
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/ *\n\s*/g, "\n")
      .trim();
  }

  // A descrição vem cortada aos ~500 caracteres: às vezes a meio de uma
  // etiqueta ("<e...") ou de uma letra com acento ("tem?...").
  function descricao(html) {
    const s = String(html || "").replace(/<[^<>]*\.\.\.\s*$/, "...");
    return texto(s).replace(/\?*\.\.\.$/, "…");
  }

  const maiuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

  // O preço vem serializado pelo PHP: a:1:{i:0;a:2:{s:5:"value";s:1:"6";…}}
  function precos(cat, serial) {
    const out = [];
    const re = /s:\d+:"(value|description)";s:\d+:"([\s\S]*?)";(?=s:\d+:"|\})/g;
    let m;
    let atual = null;
    while ((m = re.exec(String(serial || "")))) {
      const v = texto(m[2]);
      if (m[1] === "value") {
        atual = { valor: valorEuros(v), nota: "" };
        out.push(atual);
      } else if (atual && !atual.nota) atual.nota = v;
      else out.push({ valor: "", nota: v });
    }
    const uteis = out.filter((p) => p.valor || p.nota);
    if (cat === "free" && !uteis.some((p) => p.valor))
      uteis.unshift({ valor: "Gratuito", nota: "" });
    return uteis;
  }
  // "6" → "6 €"; "20€ a 30" → "20 € a 30 €"; o resto fica como veio.
  function valorEuros(v) {
    const n = "\\d+(?:[.,]\\d+)?";
    const limpo = v.replace(/\s*€/g, "").trim();
    return new RegExp(`^${n}(?:\\s*(?:a|e|-|/|,)\\s+${n})*$`).test(limpo)
      ? limpo.replace(new RegExp(n, "g"), "$&\u00a0€")
      : v;
  }

  // Só endereços da própria agenda (imagem e página do evento).
  function enderecoSeguro(u) {
    try {
      const url = new URL(u, SITE);
      return url.origin === SITE ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  // ═══ DADOS ═════════════════════════════════════════════════════════════
  async function pedir(caminho) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), TIMEOUT);
    try {
      const r = await fetch(API + caminho, {
        signal: c.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error("resposta inesperada");
      return j;
    } finally {
      clearTimeout(t);
    }
  }

  function lerGuardado(onde, chave, validade) {
    try {
      const g = JSON.parse(onde.getItem(chave) || "null");
      const idade = g ? Date.now() - g.t : Infinity;
      return idade >= 0 && idade < validade ? g.v : null;
    } catch (_) {
      return null;
    }
  }
  function guardar(onde, chave, v) {
    try {
      onde.setItem(chave, JSON.stringify({ t: Date.now(), v }));
    } catch (_) {} // sem espaço: pede-se outra vez na próxima
  }

  function emagrecerLocais(lista) {
    const out = {};
    for (const l of lista) {
      const m = l.meta || {};
      const um = (k) => String((m[k] && m[k][0]) || "").trim();
      const lat = parseFloat(um("_lat"));
      const lng = parseFloat(um("_lng"));
      if (
        !(lat > AREA.minLat && lat < AREA.maxLat) ||
        !(lng > AREA.minLng && lng < AREA.maxLng) ||
        lat + "," + lng === PONTO_FALSO
      )
        continue;
      // Muitas moradas já trazem o código postal: não se repete.
      const rua = texto(um("_address"));
      const zona = /\d{4}-\d{3}/.test(rua)
        ? ""
        : texto(um("_postcode") + " " + um("_city"));
      out[l.term_id] = [lat, lng, [rua, zona].filter(Boolean).join(", ")];
    }
    return out;
  }

  function emagrecerEvento(e) {
    return {
      id: e.id,
      titulo: texto(e.title && e.title.rendered),
      sub: texto(e.subtitle),
      tema: maiuscula(texto(e.subject)),
      datas: texto(e.string_dates),
      horas: texto(e.string_times),
      desc: descricao((e.description || [])[0]),
      preco: precos(e.price_cat, e.price_val),
      acesso: Object.values(e.accessibility || {})
        .map((a) => maiuscula(texto(a && a.name)))
        .filter(Boolean),
      img: enderecoSeguro(e.featured_media_large),
      link: enderecoSeguro(e.link),
      dias: Array.isArray(e.occurences) ? e.occurences : [],
      locais: Object.values(e.venue || {}).map((v) => ({
        id: v.id,
        nome: texto(v.name),
      })),
    };
  }

  // Cada página desenha-se logo que chega: a primeira traz os mais próximos.
  async function carregar() {
    const guardados = lerGuardado(sessionStorage, KEY_EVENTOS, VALE_EVENTOS);
    locais = lerGuardado(localStorage, KEY_LOCAIS, VALE_LOCAIS);
    const pLocais = locais
      ? Promise.resolve()
      : pedir("/venues").then((l) => {
          locais = emagrecerLocais(l);
          guardar(localStorage, KEY_LOCAIS, locais);
        });
    if (guardados) {
      await pLocais;
      eventos = guardados;
      agrupar();
      return;
    }
    const vistos = new Set();
    const novos = [];
    pLocais.catch(() => {}); // o erro é tratado no await, mais abaixo
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const pagina = await pedir(`/events?per_page=${POR_PAGINA}&page=${p}`);
      let inedito = false;
      for (const e of pagina) {
        if (!e || vistos.has(e.id)) continue;
        vistos.add(e.id);
        inedito = true;
        novos.push(emagrecerEvento(e));
      }
      await pLocais;
      eventos = novos;
      agrupar();
      if (pagina.length < POR_PAGINA || !inedito) break;
    }
    guardar(sessionStorage, KEY_EVENTOS, novos);
  }

  function garantirDados() {
    if (fase === "pronto") return Promise.resolve();
    if (emCurso) return emCurso;
    fase = "a-carregar";
    sincronizarSecao();
    emCurso = carregar()
      .then(() => {
        fase = "pronto";
      })
      .catch((e) => {
        fase = "erro";
        console.warn("[MapaAgenda]", e && e.message);
      })
      .then(() => {
        emCurso = null;
        sincronizarSecao();
      });
    return emCurso;
  }

  // "2026-12-27" em Lisboa, seja qual for o fuso do telemóvel.
  function hojeLisboa() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Lisbon",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }

  // "Artes, visitas guiadas" → as duas categorias
  function temasDe(e) {
    const t = e.tema.split(",").map((x) => maiuscula(x.trim()));
    const uteis = t.filter(Boolean);
    return uteis.length ? uteis : [SEM_TEMA];
  }

  // Os escolhidos que ainda existem na agenda: uma categoria que deixou de
  // ter eventos não pode deixar o mapa vazio.
  function temasAtivos() {
    return prefs.temas.filter((t) => temas.some((x) => x[0] === t));
  }

  function agrupar() {
    const hoje = hojeLisboa();
    // Tudo o que ainda não acabou e tem um local com posição.
    const visiveis = eventos.filter(
      (e) =>
        e.dias.some((d) => d >= hoje) &&
        e.locais.some((l) => locais && locais[l.id]),
    );
    const conta = new Map();
    for (const e of visiveis)
      for (const t of temasDe(e)) conta.set(t, (conta.get(t) || 0) + 1);
    temas = Array.from(conta).sort(
      (a, b) =>
        (a[0] === SEM_TEMA) - (b[0] === SEM_TEMA) ||
        b[1] - a[1] ||
        a[0].localeCompare(b[0], "pt"),
    );
    const ativos = temasAtivos();
    porLocal = new Map();
    for (const e of visiveis) {
      if (ativos.length && !temasDe(e).some((t) => ativos.includes(t)))
        continue;
      for (const l of e.locais) {
        const g = locais && locais[l.id];
        if (!g) continue;
        let alvo = porLocal.get(l.id);
        if (!alvo) {
          alvo = {
            id: l.id,
            nome: l.nome,
            lat: g[0],
            lng: g[1],
            morada: g[2],
            eventos: [],
          };
          porLocal.set(l.id, alvo);
        }
        alvo.eventos.push(e);
      }
    }
    desenhar();
    sincronizarSecao();
  }

  // ═══ MAPA ══════════════════════════════════════════════════════════════
  // O símbolo é um quadrado com um bilhete; com mais do que um evento cresce
  // para a direita com o número. Tinta contra o mapa (preto no claro, branco
  // no escuro) e azul quando está aberto. O nome da imagem diz o que ela é e
  // o mapa pede-a quando precisa ("styleimagemissing"), por isso volta
  // sozinha depois de uma troca de estilo.
  const nomeIcone = (n, sel) =>
    `lt-agenda|${escuro() ? "e" : "c"}|${sel ? 1 : 0}|${n > 99 ? 99 : n}`;

  function criarIcone(nome) {
    const [, tema, sel, num] = nome.split("|");
    const n = +num;
    const R = 3; // píxeis por píxel de ecrã
    const L = 24;
    const extra = n > 1 ? (n > 9 ? 20 : 14) : 0;
    const c = document.createElement("canvas");
    c.width = (L + extra) * R;
    c.height = L * R;
    const x = c.getContext("2d");
    x.scale(R, R);
    const claro = tema === "c";
    const tinta = sel === "1" ? "#2563eb" : claro ? "#09090b" : "#fafafa";
    const papel = sel === "1" ? "#ffffff" : claro ? "#ffffff" : "#09090b";
    x.fillStyle = papel; // contorno, para se ver em cima de qualquer fundo
    x.fillRect(0, 0, L + extra, L);
    x.fillStyle = tinta;
    x.fillRect(1, 1, L + extra - 2, L - 2);
    // o bilhete, com o picotado
    x.strokeStyle = papel;
    x.lineWidth = 1.6;
    x.lineJoin = "round";
    x.beginPath();
    x.moveTo(5.5, 8);
    x.lineTo(18.5, 8);
    x.lineTo(18.5, 10.3);
    x.arc(18.5, 12, 1.7, -Math.PI / 2, Math.PI / 2, true);
    x.lineTo(18.5, 16);
    x.lineTo(5.5, 16);
    x.lineTo(5.5, 13.7);
    x.arc(5.5, 12, 1.7, Math.PI / 2, -Math.PI / 2, true);
    x.closePath();
    x.stroke();
    x.setLineDash([1.5, 1.4]);
    x.lineWidth = 1.3;
    x.beginPath();
    x.moveTo(14, 8.9);
    x.lineTo(14, 15.5);
    x.stroke();
    if (n > 1) {
      x.fillStyle = papel;
      x.font = "700 13px Inter, system-ui, sans-serif";
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.fillText(String(n), L + extra / 2 - 2, 12.6);
    }
    map.addImage(nome, x.getImageData(0, 0, c.width, c.height), {
      pixelRatio: R,
    });
  }

  function geojson() {
    return {
      type: "FeatureCollection",
      features: Array.from(porLocal.values(), (l) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [l.lng, l.lat] },
        properties: {
          id: l.id,
          n: l.eventos.length,
          sel: l.id === selecionado ? 1 : 0,
          icone: nomeIcone(l.eventos.length, l.id === selecionado),
        },
      })),
    };
  }

  function desenhar() {
    if (!map) return;
    try {
      const dados = prefs.on
        ? geojson()
        : { type: "FeatureCollection", features: [] };
      const src = map.getSource(SRC);
      if (src) src.setData(dados);
      else if (prefs.on) map.addSource(SRC, { type: "geojson", data: dados });
      else return;
      if (!map.getLayer(LAYER)) {
        // Por baixo das estações da Fertagus, que mandam no mapa.
        const antes = map.getLayer(FERTAGUS) ? FERTAGUS : undefined;
        const def = {
          id: LAYER,
          type: "symbol",
          source: SRC,
          layout: {
            "icon-image": ["get", "icone"],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              10,
              0.72,
              13,
              0.9,
              15,
              1.1,
            ],
            // Sem sobreposição: ao longe ficam os locais com mais eventos e
            // os outros aparecem à medida que se aproxima. O que está aberto
            // ganha sempre.
            "icon-allow-overlap": false,
            "icon-padding": 1,
            "symbol-sort-key": [
              "-",
              0,
              ["+", ["get", "n"], ["*", 1000, ["get", "sel"]]],
            ],
          },
        };
        map.addLayer(def, antes);
      }
    } catch (_) {
      // Estilo a meio de uma troca: o "styledata" volta a chamar isto.
    }
  }

  function init(m) {
    map = m;
    map.on("styleimagemissing", (e) => {
      if (!e.id.startsWith("lt-agenda|") || map.hasImage(e.id)) return;
      criarIcone(e.id);
    });
    map.on("click", LAYER, (e) => {
      const f = e.features && e.features[0];
      // Depois dos outros: se havia uma paragem por baixo, abre só o evento.
      if (f) setTimeout(() => abrir(f.properties.id), 0);
    });
    map.on("mouseenter", LAYER, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", LAYER, () => {
      map.getCanvas().style.cursor = "";
    });
    // Pelo ?agenda o mapa abre já em Lisboa, onde estão os eventos. Um link
    // para um comboio ou uma estação (#…) manda mais.
    if (veioDoLink && window.location.hash.length < 2)
      map.jumpTo(LISBOA, PEDIDO);
    let tema = escuro();
    const rever = () => {
      if (!prefs.on || fase === "parado") return;
      if (tema === escuro() && map.getLayer(LAYER)) return;
      tema = escuro();
      desenhar();
    };
    map.on("styledata", rever);
    window.addEventListener("lt:theme", rever);

    const arrancar = () => {
      criarSecao();
      if (prefs.on) garantirDados();
    };
    if (window.LTArranque) window.LTArranque.depois(arrancar);
    else arrancar();
  }

  // ═══ "MOSTRAR NO MAPA" ═════════════════════════════════════════════════
  let secaoEl = null;
  function criarSecao() {
    if (secaoEl || !window.MapaView || !window.MapaView.secao) return;
    estilos();
    secaoEl = document.createElement("div");
    // As classes lt-eye-* são as do menu (mapa-metro-lisboa.js).
    secaoEl.innerHTML = `
      <p class="lt-eye-grupo">Fim de semana em Lisboa</p>
      <p class="lt-ag-intro">Exposições, concertos, teatro e visitas, para sábado, domingo ou outro dia qualquer.</p>
      <button type="button" class="lt-eye-row" role="switch" data-ag-ligar>
        <span class="lt-eye-logo lt-ag-logo">${BILHETE}</span>
        <span class="lt-eye-label">Agenda Cultural de Lisboa</span>
        <span class="lt-eye-sw" aria-hidden="true"></span>
      </button>
      <div data-ag-opcoes>
        <button type="button" class="lt-eye-row lt-ag-abrir" aria-expanded="false" aria-controls="lt-ag-temas" data-ag-abrir>
          <span class="lt-eye-label">Categorias</span>
          <span class="lt-ag-escolha"></span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div class="lt-ag-temas" id="lt-ag-temas" role="group" aria-label="Categorias a mostrar" hidden></div>
        <p class="lt-eye-foot" role="status" data-ag-nota></p>
      </div>`;
    secaoEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target.closest("[data-ag-ligar]")) return ligar(!prefs.on);
      const abre = e.target.closest("[data-ag-abrir]");
      if (abre) {
        const host = secaoEl.querySelector(".lt-ag-temas");
        host.hidden = !host.hidden;
        abre.setAttribute("aria-expanded", host.hidden ? "false" : "true");
        return;
      }
      const b = e.target.closest("[data-ag-tema]");
      if (!b) return;
      const t = b.getAttribute("data-ag-tema");
      const ativos = temasAtivos();
      prefs.temas = !t
        ? []
        : ativos.includes(t)
          ? ativos.filter((x) => x !== t)
          : ativos.concat(t);
      guardarPrefs();
      agrupar();
    });
    sincronizarSecao();
    window.MapaView.secao(secaoEl);
    // Fica sempre em último, por baixo das paragens da Carris: a secção delas
    // entra mais tarde (mapa-cm.js) e o menu volta a pendurar todas por ordem
    // de chegada.
    const menu = document.getElementById("mapview-menu");
    const paraOFim = () => {
      const host = secaoEl.parentNode;
      if (host && host.lastElementChild !== secaoEl) host.appendChild(secaoEl);
    };
    if (menu && window.MutationObserver)
      new MutationObserver(paraOFim).observe(menu, {
        childList: true,
        subtree: true,
      });
  }

  // Um botão por categoria que exista na agenda. Podem escolher-se várias.
  // Os botões que já lá estão reaproveitam-se, para não perder o foco.
  function sincronizarTemas() {
    const host = secaoEl.querySelector(".lt-ag-temas");
    const ativos = temasAtivos();
    // Com a lista fechada, a linha diz o que está escolhido.
    secaoEl.querySelector("[data-ag-abrir]").hidden = !temas.length;
    secaoEl.querySelector(".lt-ag-escolha").textContent = !ativos.length
      ? "Tudo"
      : ativos.length === 1
        ? ativos[0]
        : ativos.length + " escolhidas";
    const lista = temas.length ? [["", 0], ...temas] : [];
    const botoes = new Map(
      Array.from(host.children, (b) => [b.getAttribute("data-ag-tema"), b]),
    );
    lista.forEach(([t, n], i) => {
      let b = botoes.get(t);
      if (!b) {
        b = el("button");
        b.type = "button";
        b.setAttribute("data-ag-tema", t);
        b.append(el("span", "", t || "Tudo"));
        if (t) b.append(el("small"));
      }
      botoes.delete(t);
      if (t) b.lastChild.textContent = n;
      const on = t ? ativos.includes(t) : !ativos.length;
      b.classList.toggle("lt-on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      if (host.children[i] !== b) host.insertBefore(b, host.children[i] || null);
    });
    botoes.forEach((b) => b.remove());
  }

  function sincronizarSecao() {
    if (!secaoEl) return;
    const linha = secaoEl.querySelector("[data-ag-ligar]");
    linha.classList.toggle("lt-on", prefs.on);
    linha.setAttribute("aria-checked", prefs.on ? "true" : "false");
    secaoEl.querySelector("[data-ag-opcoes]").hidden = !prefs.on;
    sincronizarTemas();
    const n = porLocal.size;
    const nota =
      fase === "erro"
        ? "Não foi possível carregar a agenda. Desliga e volta a ligar para tentar outra vez."
        : fase !== "pronto"
          ? "A carregar…"
          : n
            ? `Eventos em ${n} ${n === 1 ? "local" : "locais"}. Aproxima o mapa para os veres todos.`
            : "Sem eventos para mostrar.";
    const el = secaoEl.querySelector("[data-ag-nota]");
    if (el.textContent !== nota) el.textContent = nota;
  }

  // O interruptor: a escolha fica guardada.
  function ligar(v) {
    prefs.fixa = !!v;
    guardarPrefs();
    aplicar(v);
  }

  function aplicar(v) {
    prefs.on = !!v;
    if (!prefs.on) close();
    desenhar();
    sincronizarSecao();
    if (prefs.on) garantirDados();
  }

  // A sugestão: só para esta visita, não mexe no que está guardado.
  function mostrar() {
    aplicar(true);
    const R = window.MapaRender;
    const aSeguir = R && R.isRouteFocused && R.isRouteFocused();
    if (map && !aSeguir)
      map.easeTo(Object.assign({ duration: 800 }, LISBOA), PEDIDO);
  }

  // ═══ BOTTOM SHEET ══════════════════════════════════════════════════════
  const BILHETE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18v3.5a2.5 2.5 0 0 0 0 5V18H3v-3.5a2.5 2.5 0 0 0 0-5z"/><path d="M15 7v10" stroke-dasharray="2 2"/></svg>`;
  const X = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
  const VOLTAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>`;

  let ov = null;
  let folha = null;
  let aberto = false;
  let local = null;
  let focoAntes = null;

  function estilos() {
    if (document.getElementById("lt-agenda-styles")) return;
    const s = document.createElement("style");
    s.id = "lt-agenda-styles";
    // Swiss, como o Perto de mim e o Mostrar no mapa: fundo liso, cantos
    // retos, régua de 2 px, texto em 14/16/24. Mesmas camadas (z 35).
    s.textContent = `
      .lt-ag-logo svg{width:16px;height:16px;color:#09090b}
      .lt-ag-intro{margin:4px 0 0;font-size:14px;line-height:1.45;color:var(--sw-mute)}
      .lt-ag-temas{display:flex;flex-wrap:wrap;gap:8px;padding:12px 0 2px}
      .lt-ag-temas[hidden],.lt-ag-abrir[hidden]{display:none}
      .lt-ag-escolha{flex-shrink:0;font-size:14px;font-weight:600;color:var(--sw-mute)}
      .lt-ag-abrir svg{flex-shrink:0;width:20px;height:20px;transition:transform .2s ease}
      .lt-ag-abrir[aria-expanded="true"] svg{transform:rotate(180deg)}
      @media (prefers-reduced-motion:reduce){.lt-ag-abrir svg{transition:none}}
      .lt-ag-temas button{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 12px;
        border:1px solid var(--sw-ink);border-radius:0;background:none;
        font:inherit;font-size:16px;font-weight:600;color:var(--sw-ink);cursor:pointer;transition:background .15s,color .15s}
      .lt-ag-temas small{font-size:14px;font-weight:400;color:var(--sw-mute);font-variant-numeric:tabular-nums}
      .lt-ag-temas button:not(.lt-on):hover{color:var(--sw-accent)}
      .lt-ag-temas button.lt-on{background:var(--sw-ink);color:var(--sw-bg)}
      .lt-ag-temas button.lt-on small{color:inherit}

      .lt-ag-ov{position:fixed;inset:0;z-index:35;background:rgba(0,0,0,0);pointer-events:none;transition:background .3s ease}
      .lt-ag{--sw-bg:#fff;--sw-ink:#09090b;--sw-soft:#3f3f46;--sw-mute:#71717a;--sw-line:#e4e4e7;--sw-accent:#2563eb;
        position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;max-height:85dvh;box-sizing:border-box;
        background:var(--sw-bg);color:var(--sw-ink);border-top:2px solid var(--sw-ink);pointer-events:auto;
        visibility:hidden;transform:translateY(100%);
        transition:transform .36s cubic-bezier(.22,.61,.36,1),visibility 0s linear .36s}
      html.dark .lt-ag{--sw-bg:#09090b;--sw-ink:#fafafa;--sw-soft:#d4d4d8;--sw-mute:#a1a1aa;--sw-line:rgba(255,255,255,.12);--sw-accent:#3b82f6}
      .lt-ag:focus{outline:none}
      .lt-ag [hidden]{display:none!important}
      .lt-ag :focus-visible{outline:2px solid var(--sw-accent);outline-offset:2px}
      .lt-ag-ov.lt-open .lt-ag{transform:none;visibility:visible;transition:transform .36s cubic-bezier(.22,.61,.36,1),visibility 0s}
      .lt-ag.lt-drag,.lt-ag-ov.lt-open .lt-ag.lt-drag{transition:none}
      .lt-ag-topo{flex:0 0 auto;touch-action:none}
      .lt-ag-pega{width:32px;height:3px;background:var(--sw-line);margin:9px auto 0}
      .lt-ag-barra{display:flex;align-items:center;min-height:48px;padding:0 8px 0 20px}
      .lt-ag-barra.tem-voltar{padding-left:8px}
      .lt-ag-onde{flex:1;min-width:0;margin:0;font-size:14px;font-weight:600;line-height:1.3;color:var(--sw-mute);
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .lt-ag-bt{flex-shrink:0;width:44px;height:44px;border:0;padding:0;display:inline-flex;align-items:center;justify-content:center;
        background:none;color:var(--sw-ink);cursor:pointer}
      .lt-ag-bt:hover{color:var(--sw-accent)}
      .lt-ag-bt svg{width:20px;height:20px}
      .lt-ag-corpo{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;
        padding:0 20px calc(env(safe-area-inset-bottom,0px) + 20px)}
      .lt-ag h2{margin:0;font-size:24px;font-weight:700;letter-spacing:-.03em;line-height:1.15;overflow-wrap:anywhere}
      .lt-ag p{margin:0}
      .lt-ag-sub{margin-top:4px!important;font-size:16px;line-height:1.4;color:var(--sw-soft)}
      .lt-ag-img{display:block;width:calc(100% + 40px);max-width:none;height:auto;margin:0 -20px 16px;aspect-ratio:16/9;object-fit:cover;background:var(--sw-line)}
      .lt-ag-tema{margin-bottom:6px!important;font-size:14px;font-weight:600;color:var(--sw-mute)}
      .lt-ag dl{margin:16px 0 0;border-top:2px solid var(--sw-ink)}
      .lt-ag dl>div{display:grid;grid-template-columns:5.5rem 1fr;gap:12px;padding:10px 0;border-bottom:1px solid var(--sw-line)}
      .lt-ag dt{font-size:14px;line-height:1.7;color:var(--sw-mute)}
      .lt-ag dd{margin:0;min-width:0;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
      .lt-ag dd strong{font-weight:600}
      .lt-ag dd small{display:block;font-size:14px;color:var(--sw-mute)}
      .lt-ag-desc{margin-top:16px!important;font-size:16px;line-height:1.55;color:var(--sw-soft);white-space:pre-line}
      .lt-ag-link{display:flex;align-items:center;justify-content:center;min-height:48px;margin-top:20px;box-sizing:border-box;
        background:var(--sw-ink);color:var(--sw-bg);font-size:16px;font-weight:600;text-decoration:none}
      .lt-ag-link:hover{background:var(--sw-accent);color:#fff}
      .lt-ag-fonte{margin-top:12px!important;font-size:14px;line-height:1.45;color:var(--sw-mute)}
      .lt-ag-fonte a{color:inherit;text-decoration:underline;text-underline-offset:2px}
      .lt-ag ul{list-style:none;margin:16px 0 0;padding:0;border-top:2px solid var(--sw-ink)}
      .lt-ag li button{display:block;width:100%;padding:12px 0;border:0;border-bottom:1px solid var(--sw-line);background:none;
        font:inherit;color:inherit;text-align:left;cursor:pointer}
      .lt-ag li strong{display:block;font-size:16px;font-weight:600;line-height:1.35;letter-spacing:-.01em;overflow-wrap:anywhere}
      .lt-ag li button:hover strong{color:var(--sw-accent)}
      .lt-ag li span{display:block;margin-top:2px;font-size:14px;line-height:1.45;color:var(--sw-mute)}
      @media (max-width:767.98px){.lt-ag-ov.lt-open{background:rgba(0,0,0,.4);pointer-events:auto}}
      @media (min-width:768px){
        .lt-ag{left:auto;right:2rem;bottom:2rem;width:440px;max-height:80dvh;border:1px solid var(--sw-ink);border-top-width:2px;transform:translateY(calc(100% + 4rem))}
        .lt-ag-topo{touch-action:auto}
        .lt-ag-pega{display:none}
      }
      @media (prefers-reduced-motion:reduce){.lt-ag,.lt-ag-ov,.lt-ag-ov.lt-open .lt-ag{transition:none}}`;
    document.head.appendChild(s);
  }

  // Elemento com texto (nunca HTML vindo da API).
  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function construir() {
    estilos();
    ov = el("div", "lt-ag-ov");
    ov.innerHTML = `
      <div class="lt-ag" role="dialog" aria-label="Agenda Cultural de Lisboa" tabindex="-1">
        <div class="lt-ag-topo">
          <div class="lt-ag-pega" aria-hidden="true"></div>
          <div class="lt-ag-barra">
            <button type="button" class="lt-ag-bt" data-ag-voltar aria-label="Voltar à lista" hidden>${VOLTAR}</button>
            <p class="lt-ag-onde"></p>
            <button type="button" class="lt-ag-bt" data-ag-fechar aria-label="Fechar">${X}</button>
          </div>
        </div>
        <div class="lt-ag-corpo"></div>
      </div>`;
    folha = ov.firstElementChild;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest("[data-ag-fechar]"))
        return close();
      if (e.target.closest("[data-ag-voltar]")) return mostrarLista(true);
      const b = e.target.closest("[data-ag-evento]");
      if (b && local)
        mostrarEvento(local.eventos[+b.getAttribute("data-ag-evento")]);
    });
    arrastar();

    // Um painel de cada vez, como os outros (ver mapa-perto.js).
    window.addEventListener("lt:painel", (e) => {
      if (e.detail !== "agenda") close();
    });
    const dp = document.getElementById("details-panel");
    if (dp && window.MutationObserver)
      new MutationObserver(() => {
        const st = dp.getAttribute("data-state");
        if (aberto && st && st !== "closed") close();
      }).observe(dp, { attributes: true, attributeFilter: ["data-state"] });
  }

  // Arrastar o topo para baixo fecha (telemóvel).
  function arrastar() {
    const topo = folha.querySelector(".lt-ag-topo");
    let y0 = null;
    let dy = 0;
    topo.addEventListener("pointerdown", (e) => {
      if (window.innerWidth >= 768 || e.target.closest("button")) return;
      y0 = e.clientY;
      dy = 0;
      folha.classList.add("lt-drag");
      try {
        topo.setPointerCapture(e.pointerId);
      } catch (_) {}
    });
    topo.addEventListener("pointermove", (e) => {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      folha.style.transform = `translateY(${dy}px)`;
    });
    const largar = () => {
      if (y0 == null) return;
      y0 = null;
      folha.classList.remove("lt-drag");
      folha.style.transform = "";
      if (dy > 80) close();
    };
    topo.addEventListener("pointerup", largar);
    topo.addEventListener("pointercancel", largar);
  }

  function pintar(onde, voltar, nos) {
    folha.querySelector(".lt-ag-onde").textContent = onde;
    folha.querySelector("[data-ag-voltar]").hidden = !voltar;
    folha
      .querySelector(".lt-ag-barra")
      .classList.toggle("tem-voltar", !!voltar);
    const corpo = folha.querySelector(".lt-ag-corpo");
    corpo.replaceChildren(...nos.filter(Boolean));
    corpo.scrollTop = 0;
  }

  // Os dados são CC BY 4.0 (dados.gov.pt): pede-se o autor e a licença.
  function fonte(antes, depois) {
    const p = el("p", "lt-ag-fonte", antes + "Agenda Cultural de Lisboa (");
    const a = el("a", "", "CC BY 4.0");
    a.href = "https://creativecommons.org/licenses/by/4.0/deed.pt";
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    p.append(a, ")." + (depois || ""));
    return p;
  }

  function mostrarLista(aVoltar) {
    const ul = el("ul");
    local.eventos.forEach((e, i) => {
      const b = el("button");
      b.type = "button";
      b.setAttribute("data-ag-evento", i);
      b.append(
        el("strong", "", e.titulo),
        el("span", "", [e.tema, e.datas].filter(Boolean).join(" · ")),
      );
      const li = el("li");
      li.append(b);
      ul.append(li);
    });
    pintar(`${local.eventos.length} eventos`, false, [
      el("h2", "", local.nome),
      local.morada && el("p", "lt-ag-sub", local.morada),
      ul,
      fonte("Fonte: "),
    ]);
    if (aVoltar) folha.focus({ preventScroll: true });
  }

  function linha(dl, nome, partes) {
    const uteis = partes.filter(Boolean);
    if (!uteis.length) return;
    const d = el("div");
    const dd = el("dd");
    dd.append(...uteis);
    d.append(el("dt", "", nome), dd);
    dl.append(d);
  }

  function mostrarEvento(e) {
    const varios = local.eventos.length > 1;
    let img = null;
    if (e.img) {
      // Só aqui se pede a imagem: há originais com mais de 2 MB.
      img = el("img", "lt-ag-img");
      img.alt = "";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => img.remove();
      img.src = e.img;
    }
    const dl = el("dl");
    linha(dl, "Quando", [e.datas && el("strong", "", e.datas)]);
    linha(
      dl,
      "Horário",
      // "qua: 21h; dom: 17h" → uma linha por dia
      e.horas.split(/;\s*/).map((h) => h && el("div", "", h)),
    );
    linha(dl, "Onde", [
      el("strong", "", local.nome),
      local.morada && el("small", "", local.morada),
    ]);
    linha(
      dl,
      "Preço",
      e.preco.flatMap((p) => [
        p.valor && el("strong", "", p.valor),
        p.nota && el("small", "", p.nota),
      ]),
    );
    linha(dl, "Acesso", [e.acesso.length && document.createTextNode(e.acesso.join(", "))]);
    let link = null;
    if (e.link) {
      link = el("a", "lt-ag-link", "Ver na Agenda Cultural");
      link.href = e.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    pintar(local.nome, varios, [
      img,
      e.tema && el("p", "lt-ag-tema", e.tema),
      el("h2", "", e.titulo),
      e.sub && el("p", "lt-ag-sub", e.sub),
      dl,
      e.desc && el("p", "lt-ag-desc", e.desc),
      link,
      fonte("Informação e imagem: ", " Confirma antes de ires."),
    ]);
    folha.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key === "Escape") close();
  }

  function abrir(id) {
    const l = porLocal.get(+id);
    if (!l) return;
    if (!ov) construir();
    // Fecha o Perto de mim, a pesquisa, o Mostrar no mapa e os painéis.
    window.dispatchEvent(new CustomEvent("lt:painel", { detail: "agenda" }));
    local = l;
    selecionado = l.id;
    desenhar();
    if (!aberto) {
      aberto = true;
      focoAntes = document.activeElement;
      document.addEventListener("keydown", onKey);
      ov.classList.add("lt-open");
    }
    if (l.eventos.length > 1) mostrarLista(true);
    else mostrarEvento(l.eventos[0]);
  }

  function close() {
    if (!aberto) return;
    aberto = false;
    selecionado = null;
    ov.classList.remove("lt-open");
    document.removeEventListener("keydown", onKey);
    desenhar();
    if (focoAntes && focoAntes.focus) focoAntes.focus({ preventScroll: true });
    focoAntes = null;
  }

  window.MapaAgenda = {
    ligar,
    ligada: () => prefs.on,
    mostrar,
    abrir,
    close,
    isOpen: () => aberto,
  };

  if (window.MapaRender && window.MapaRender.quandoMapa)
    window.MapaRender.quandoMapa(init);
})();
