/**
 * mapa-simulacao.js · LiveTagus · TESTE
 *
 * Dois comboios a fingir, sem parar nas estações e a velocidade constante,
 * para testar o mapa (e a vista do condutor, do mapa-3d.js) quando não há
 * comboios a circular: o 99001 de Campolide a Coina e o 99002 de Coina a
 * Campolide, acertados para se cruzarem a meio da Ponte 25 de Abril. Ao
 * chegar ao fim cada um espera um pouco e volta ao princípio.
 *
 * Só liga com ?simular no endereço:
 *   /mapa?simular          o comboio aparece no mapa
 *   /mapa?simular=seguir   e abre já o 99001, a seguir
 *   /mapa?simular=3d       e ainda liga a vista 3D do condutor
 * Sem isso o ficheiro não faz nada.
 *
 * MÓDULO À PARTE — não muda nenhum outro ficheiro. Entra embrulhando, em
 * tempo de execução, funções públicas dos outros:
 *  - MapaApi.buildResult e MapaApi.fetchLiveTrains: os comboios juntam-se
 *    às listas (mapa e detalhes), como comboios em viagem;
 *  - MapaLive.getPosition / get / hasReal: a posição dele, calculada na
 *    hora (como se viesse do GPS);
 *  - MapaApi.loadTrip: a viagem deles não se pede à API (não existe lá).
 * A posição sai da geometria da linha (MapaLinha), por isso anda em cima
 * dos carris; o mapa-render desliza-o entre posições como aos outros.
 *
 * Para tirar: apagar este ficheiro, o <script> no mapa.html e a linha no
 * sw.js.
 *
 * Inclusão: <script src="/assets/js/map/mapa-simulacao.js" defer></script>
 * (depois do mapa.js)
 */

(function () {
  "use strict";
  const PARAM = new URLSearchParams(location.search).get("simular");
  if (PARAM === null) return;

  // ─── AJUSTES ─────────────────────────────────────────────────────────
  // Números a fingir (não há comboios da Fertagus com 99…).
  const COMBOIOS = [
    { id: "99001", de: "entrecampos", para: "coina", direction: "margem" },
    { id: "99002", de: "coina", para: "entrecampos", direction: "lisboa" },
  ];
  const KM_H = 50;
  const V = KM_H / 3.6; // m/s
  const PAUSA_FIM_S = 20; // parado no fim antes de recomeçar
  // Onde se cruzam: o meio da Ponte 25 de Abril (entre os pilares).
  const CRUZAR = { lng: -9.17697, lat: 38.68949 };
  // ?simular=seguir abre o 99001 a seguir; ?simular=3d liga também a vista 3D.
  const SEGUIR = PARAM === "seguir" || PARAM === "3d";

  const viagens = new Map(); // id -> viagem
  let epoca = 0; // ms: início comum dos ciclos

  // ─── VIAGEM ──────────────────────────────────────────────────────────
  // As estações entre as duas pontas, pela ordem do percurso, com a posição
  // de cada uma na linha (metros desde a partida). As horas saem do ciclo
  // em curso (ver estado).
  function novaViagem(c) {
    const L = window.MapaLinha;
    const por = (k) => MAPA.STATIONS.find((s) => s.key === k);
    const a = por(c.de);
    const b = por(c.para);
    const pa = L.projectar(a.lng, a.lat);
    const pb = L.projectar(b.lng, b.lat);
    const px = L.projectar(CRUZAR.lng, CRUZAR.lat);
    if (!pa || !pb || !px) return null;
    const sentido = pb.m > pa.m ? 1 : -1;
    const estacoes = [];
    for (const st of MAPA.STATIONS) {
      const p = L.projectar(st.lng, st.lat);
      if (!p) continue;
      const rel = (p.m - pa.m) * sentido; // metros desde a partida
      if (rel < -1 || rel > Math.abs(pb.m - pa.m) + 1) continue;
      estacoes.push({ st, rel: Math.max(0, rel) });
    }
    estacoes.sort((x, y) => x.rel - y.rel);
    const total = Math.abs(pb.m - pa.m);
    return {
      m0: pa.m,
      sentido,
      total,
      estacoes,
      // segundos da partida ao ponto de cruzamento
      aoCruzar: ((px.m - pa.m) * sentido) / V,
      periodo: total / V + PAUSA_FIM_S,
    };
  }

  function viagemDe(c) {
    let v = viagens.get(c.id);
    if (!v) {
      v = novaViagem(c);
      if (v) viagens.set(c.id, v);
    }
    return v;
  }

  // Onde vai agora: metros percorridos e a hora (ms) a que partiu neste
  // ciclo. Todos partem a horas que os põem no ponto de cruzamento ao mesmo
  // tempo (o primeiro da lista, a meio do seu caminho até lá).
  function estado(c) {
    const v = viagemDe(c);
    if (!v) return null;
    if (!epoca) epoca = Date.now();
    const ref = viagemDe(COMBOIOS[0]);
    if (!ref) return null;
    const atraso = ref.aoCruzar * 0.5 - v.aoCruzar; // s
    const P = v.periodo * 1000;
    const fase = ((((Date.now() - epoca - atraso * 1000) % P) + P) % P) / 1000;
    return {
      v,
      d: Math.min(fase * V, v.total),
      partida: Date.now() - fase * 1000,
    };
  }

  function hhmmss(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function rumoEntre(a, b) {
    const RAD = Math.PI / 180;
    const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
    const x =
      Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) -
      Math.sin(a[1] * RAD) *
        Math.cos(b[1] * RAD) *
        Math.cos((b[0] - a[0]) * RAD);
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }

  function porId(id) {
    return COMBOIOS.find((c) => c.id === String(id)) || null;
  }

  function posicao(c) {
    const e = estado(c);
    if (!e) return null;
    const { v, d } = e;
    const L = window.MapaLinha;
    const m = v.m0 + v.sentido * d;
    const p = L.ponto(m);
    const q = L.ponto(m + v.sentido * 20);
    if (!p || !q) return null;
    return { lng: p[0], lat: p[1], bearing: rumoEntre(p, q), isReal: true };
  }

  // O comboio com a forma que o mapa-api dá aos comboios em viagem
  // (trainFromSchedule). Sem atraso: hora prevista = programada.
  function comboio(c) {
    const e = estado(c);
    if (!e) return null;
    const { v, d, partida } = e;
    const nodes = v.estacoes.map((es) => {
      const passou = d >= es.rel;
      const hora = hhmmss(partida + (es.rel / V) * 1000);
      return {
        ComboioPassou: passou,
        HoraProgramada: hora,
        HoraReal: passou ? hora : "HH:MM:SS",
        AtrasoReal: 0,
        HoraPrevista: hora,
        EstacaoID: es.st.apiId,
        NomeEstacao: es.st.apiName,
      };
    });
    return {
      id: c.id,
      numero: c.id,
      origem: v.estacoes[0].st.name,
      destino: v.estacoes[v.estacoes.length - 1].st.name,
      operador: "FERTAGUS",
      nodes,
      dotStatus: "green",
      statusText: "Simulação",
      situacao: "Simulação",
      delayMin: 0,
      isLive: true,
      isSuppressed: false,
      isOffline: false,
      isExtra: false,
      carriages: 4,
      occupancy: null,
      direction: c.direction,
      c: 0,
    };
  }

  function juntar(r) {
    if (!r || r.offline) return r;
    const novos = COMBOIOS.map(comboio).filter(Boolean);
    if (!novos.length) return r;
    const fora = (lista) => (lista || []).filter((x) => !porId(x.id));
    r.trainsForMap = fora(r.trainsForMap).concat(novos);
    r.trainsForList = novos.concat(fora(r.trainsForList));
    return r;
  }

  // ─── LIGAÇÃO AOS OUTROS MÓDULOS ──────────────────────────────────────
  function instalar() {
    const api = window.MapaApi;
    const live = window.MapaLive;

    const buildResult = api.buildResult;
    api.buildResult = function () {
      return juntar(buildResult.apply(this, arguments));
    };
    const fetchLiveTrains = api.fetchLiveTrains;
    api.fetchLiveTrains = async function (opts) {
      const o = Object.assign({}, opts);
      if (Array.isArray(o.watch)) o.watch = o.watch.filter((id) => !porId(id));
      return juntar(await fetchLiveTrains.call(this, o));
    };
    const loadTrip = api.loadTrip;
    api.loadTrip = function (id) {
      if (porId(id)) return Promise.resolve(null);
      return loadTrip.apply(this, arguments);
    };

    const getPosition = live.getPosition;
    live.getPosition = function (id) {
      const c = porId(id);
      return c ? posicao(c) : getPosition.apply(this, arguments);
    };
    const get = live.get;
    live.get = function (id) {
      const c = porId(id);
      if (!c) return get.apply(this, arguments);
      const p = posicao(c);
      const e = estado(c);
      if (!p || !e) return null;
      const prox = e.v.estacoes.find((x) => x.rel > e.d);
      return {
        lat: p.lat,
        lng: p.lng,
        bearing: p.bearing,
        c: 0,
        vs: null,
        s: prox ? prox.st.apiId : null,
        r: 1,
        fim: false,
        ts: Date.now(),
      };
    };
    const hasReal = live.hasReal;
    live.hasReal = function (id) {
      return porId(id) ? true : hasReal.apply(this, arguments);
    };

    console.info(
      `[Simulação] comboios ${COMBOIOS.map((c) => c.id).join(" e ")}: ` +
        `${COMBOIOS[0].de} ⇄ ${COMBOIOS[0].para} a ${KM_H} km/h, sem paragens; ` +
        "cruzam-se na ponte.",
    );
    if (SEGUIR) abrirESeguir();
  }

  // ?simular=seguir: quando o 99001 estiver no mapa, abre os detalhes e
  // liga o seguir; ?simular=3d, também o botão 3D.
  function abrirESeguir() {
    const ID = COMBOIOS[0].id;
    const R = window.MapaRender;
    const D = window.MapaDetails;
    const entry = R && R.getMarkers && R.getMarkers().get(ID);
    if (!entry || !D || !D.open) {
      setTimeout(abrirESeguir, 500);
      return;
    }
    D.open(entry.train);
    // Pelos botões dos detalhes, como o utilizador (o estado deles fica certo).
    setTimeout(() => {
      const e = R.getMarkers().get(ID);
      if (!e || R.isFollowModeActive(ID)) return;
      const b = document.querySelector('[data-details-action="follow"]');
      if (b) b.click();
      else R.toggleFollowMode(e.train);
    }, 800);
    if (PARAM === "3d")
      setTimeout(() => {
        const b = document.querySelector('[data-details-action="3d"]');
        if (b) b.click();
        else if (window.Mapa3D) window.Mapa3D.alternar(ID);
      }, 2200);
  }

  // Espera pelos módulos e pela geometria da linha (chega com o mapa).
  function quandoPronto() {
    const ok =
      window.MAPA &&
      window.MapaApi &&
      window.MapaLive &&
      window.MapaLinha &&
      window.MapaLinha.pronta &&
      window.MapaLinha.pronta();
    if (ok) instalar();
    else setTimeout(quandoPronto, 300);
  }
  quandoPronto();
})();
