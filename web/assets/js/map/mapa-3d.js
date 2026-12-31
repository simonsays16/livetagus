/**
 * mapa-3d.js · LiveTagus · TESTE
 *
 * Vista do condutor: a seguir um comboio, o botão "3D" dos detalhes (só
 * aparece ao seguir) leva a câmara para a cabine, com a inclinação máxima
 * (85°), aparecem os
 * edifícios em 3D (dados do OpenStreetMap, nos tiles da OpenFreeMap que o
 * mapa já usa) e, por cima de cada estação que falta ao comboio, um painel 3D
 * com o nome, a hora prevista de chegada e o atraso.
 *
 * Quase à parte do resto do mapa (o botão vive no detalhes-comboio.js, pelo
 * mapa-details.js; o seguir no mapa-render.js):
 *  - Mapa3D.alternar(id) liga ou desliga a vista; de meio em meio segundo
 *    vê se o comboio pedido continua a ser seguido
 *    (MapaRender.isFollowModeActive);
 *  - enquanto houver, a câmara é deste módulo: os jumpTo frame-a-frame do
 *    seguir do mapa-render são ignorados (o map.jumpTo é trocado só nesse
 *    tempo e reposto à saída);
 *  - arrastar no mapa olha à volta (360°, e para cima até ~45°) em vez de
 *    o mover; dois dedos (ou a roda do rato) fazem zoom; dois toques voltam
 *    a olhar para a frente, sem zoom;
 *  - expandir o painel do comboio mantém a vista (o seguir volta ao
 *    recolher);
 *  - à saída (o botão 3D, ou deixar de seguir: botão ou fechar o painel)
 *    tira as camadas e volta à câmara de antes: a do seguir, se ainda se
 *    segue, e a inclinação e o zoom máximos de antes;
 *  - enquanto está ligada, uma nota discreta lembra que gasta mais bateria.
 *
 * Bateria (ver RITMO E QUALIDADE):
 *  - 30 imagens por segundo com um só relógio (o deslize dos comboios do
 *    mapa-render anda com este), 60 só a entrar e a olhar à volta, e 4 com
 *    tudo parado;
 *  - desenha-se a 1,5× e sem vidro desfocado por cima do mapa;
 *  - prédios opacos (com transparência, o MapLibre desenha-os duas vezes), a
 *    ponte só quando pode aparecer, e as camadas que ao nível da via não se
 *    veem ficam desligadas;
 *  - se o telemóvel não aguentar, ou em poupança (Modo leve, poupança de
 *    dados, bateria a 20 %), baixa-se a resolução e a distância.
 * Os cartões 2D do percurso (.rsc-pill) ficam escondidos durante a vista,
 * para não aparecerem a dobrar; os outros comboios aparecem como o ícone
 * do mapa 2D, de pé; as estações e paragens dos outros operadores só
 * perto da câmara. A Ponte 25 de Abril é um modelo 3D (ver PONTE): o
 * detalhado, com o comboio a andar lá dentro, ou o simples com a poupança
 * de dados ligada.
 *
 * Para tirar: apagar este ficheiro, o <script> no mapa.html e a linha no
 * sw.js.
 *
 * Inclusão: <script src="/assets/js/map/mapa-3d.js" defer></script>
 * (depois do mapa.js)
 */

(function () {
  "use strict";
  if (window.Mapa3D) return;

  // ─── AJUSTES ─────────────────────────────────────────────────────────
  const PITCH = 85; // o máximo do MapLibre 4
  // Altura da câmara: a cabine.
  const OLHO_M = 5;
  // O MapLibre 4 só desenha o chão até ~100× a altura da câmara (ver
  // HORIZONTE): a 5 m seriam 500 m. Para ver longe sem subir a câmara,
  // diz-se ao MapLibre que o chão mais baixo à volta está CHAO_FALSO_M abaixo
  // do nível do mar (é o valor que ele usa com relevo 3D; sem relevo é 0 e
  // não muda mais nada). Dá ~100× (OLHO_M + CHAO_FALSO_M): ~3 km.
  const CHAO_FALSO_M = 26;
  // Campo de visão vertical: o MapLibre usa ~37° e aceita até 60°. Num
  // telemóvel ao alto, 60° na vertical dão ~31° na horizontal.
  const FOV = 60;
  // Até onde se desenha o chão, em fração do caminho até ao horizonte. O
  // MapLibre usa 0,85 e, a 85° de inclinação, cortava o chão a ~15× a
  // altura da câmara. Acima de ~0,89 manda outro limite interno (um ângulo
  // mínimo de 0,01 rad), que dá ~100× a altura: é o máximo possível.
  const HORIZONTE = 0.97;
  const ZOOM_MAX_3D = 22;
  // O "centro" do MapLibre fica a esta distância do olho, ao longo da linha
  // de vista, à altitude que for preciso (transform.elevation, a que o
  // MapLibre usa com relevo 3D). O plano próximo da projeção fica a ~1/43
  // disto: ~1,3 m, a qualquer altura (na ponte, a câmara deixava de ver o
  // que estava a menos de ~20 m). É a distância que já se tinha no chão:
  // 5 m / cos 85°. Com zoom cresce na proporção do campo de visão: o zoom
  // do MapLibre (e os tiles que pede) e o plano próximo ficam iguais.
  const DIST_CENTRO_M = 57.4;
  // Na ponte e nos acessos a câmara sobe e desce com a via (o perfil vem no
  // modelo, ao longo da linha). Suavizado no tempo (segundos), para não
  // saltar quando a posição salta ou o modelo chega a meio.
  const SUAVE_ALTURA_S = 0.6;
  const TRANSICAO_MS = 1400;
  const SUAVE_RUMO_S = 0.13; // segundos: quanto o rumo demora a seguir a via

  // ─── RITMO E QUALIDADE ───────────────────────────────────────────────
  const FPS = 30;
  const FPS_GESTO = 60;
  const GESTO_MS = 300; // depois do último movimento do dedo
  const PARADO_MS = 250; // de quanto em quanto se olha, com tudo parado
  const PARADO_AO_FIM = 30; // frames seguidos sem nada a mudar
  // px: píxeis por píxel de CSS · chao: ver CHAO_FALSO_M (menos = mais perto).
  // A poupança começa no POUPANCA; só se desce, nunca se volta a subir: um
  // telemóvel quente que recupera voltava logo a aquecer.
  const NIVEIS = [
    { px: 1.5, chao: CHAO_FALSO_M },
    { px: 1.25, chao: CHAO_FALSO_M },
    { px: 1.25, chao: 12 },
    { px: 1, chao: 12 },
  ];
  const POUPANCA = 2;
  const BATERIA_BAIXA = 0.2;
  // Desce um nível se 1 em cada 4 frames demorar mais do que isto (o normal
  // são 33 ms), em AMOSTRA frames seguidos.
  const LENTO_MS = 45;
  const AMOSTRA = 90;
  // Olhar à volta com o dedo (ou o rato): para os lados sem limite, para
  // cima e para baixo entre PITCH_MIN e PITCH. Dois toques repõem.
  const PITCH_MIN = 40;
  // Para cima: o MapLibre 4 não passa dos 85°. Acima disso a vista "sobe"
  // deslocando o centro da perspetiva para baixo (uma lente descentrada,
  // como nas máquinas de arquitetura: as verticais ficam verticais). O
  // máximo é o centro no fundo do ecrã: a meio do ecrã ~25° acima do
  // horizonte, no topo ~45° (com FOV 60°).
  const LENTE_MAX = 0.96; // fração de meio campo de visão
  // Zoom: só o campo de visão (a câmara não sai da cabine).
  const FOV_MIN = 12;
  const ZOOM_RODA = 0.0015; // por unidade de deltaY da roda
  // Graus por píxel arrastado, em múltiplos do "o que se arrasta acompanha o
  // dedo". A 1× uma volta completa eram ~4500 px; a 3× são ~5 arrastos.
  const SENSIBILIDADE = 3;
  const DOIS_TOQUES_MS = 320;

  // Painel: em metros no mundo (a altura sai da textura: 80 × 288/512 = 45 m,
  // mais com as ligações). A base fica acima da maioria dos prédios à volta
  // das estações; um poste liga-o ao chão.
  const PAINEL_W = 80;
  const PAINEL_BASE = 24;
  const POSTE_W = 1.4;
  // Ao longe, o painel cresce com a distância para continuar legível. A partir
  // de ESCALA_DESDE_M encolhe no ecrã só devagar (expoente < 1: os mais
  // longe continuam a parecer mais longe), até ESCALA_MAX.
  const ESCALA_DESDE_M = 450;
  const ESCALA_EXPOENTE = 0.8;
  const ESCALA_MAX = 12;
  // Textura: 512×288 lógicos (16:9, como o painel), a 1,5× para ler de perto.
  const TEX_W = 512;
  const TEX_H = 288;
  const TEX_ESCALA = 1.5;

  // Perto de uma estação (o comboio a chegar ou parado nela) o painel ficava
  // gigante, por cima da câmara: desvanece entre PERTO_M e
  // PERTO_M + PERTO_FADE_M.
  const PERTO_M = 250;
  const PERTO_FADE_M = 200;
  // As ligações (Metro, MTS, CP, Carris) só aparecem no painel da próxima
  // estação e só a menos de LIG_ATE_M dela.
  const LIG_ATE_M = 1500;
  const LIG_H = 96; // altura da faixa das ligações, na textura
  const LIG_ORDEM = ["mts", "ml", "cp", "cm"]; // a ordem do mapa
  const LIG_LOGO = {
    mts: "/assets/img/logos/mts.png",
    ml: "/assets/img/logos/metro.png",
    cp: "/assets/img/logos/cp.png",
    cm: "/assets/img/logos/cm-light.svg",
  };
  // Dois painéis que se tapam no ecrã: fica o mais perto.
  const FOLGA_NDC = 0.02;

  // Outros comboios: o ícone do mapa 2D (disco com a frente do comboio e o
  // anel da cor do estado), de pé, de frente para a câmara, por cima da via.
  // Cresce ao longe como os painéis.
  const COMBOIO_M = 16;
  const COMBOIO_BASE_M = 4;
  const COMBOIO_ATE_M = 25000;
  const OUTROS_PERTO_M = 3000; // mais longe, a andar, não se nota
  const COMBOIO_PERTO_M = 60; // desvanece ao passar mesmo ao lado
  const COMBOIO_TEX = 128;
  const COMBOIO_FRENTE = "/assets/img/front_fertagus.webp";

  // Estações e paragens (as da Fertagus e as dos módulos do Metro, MTS, CP e
  // Carris): a 85° viam-se todas até ao horizonte. Ficam só as que estão a
  // menos de PARAGENS_ATE_M da câmara (filtro "distance" do MapLibre, refeito
  // quando a câmara anda PARAGENS_PASSO_M). Os painéis 3D não mudam.
  const FONTES_PARAGENS = [
    "fertagus-stations",
    "ml-stations",
    "mts-stations",
    "cp-stations",
    "cm-stops",
  ];
  const PARAGENS_ATE_M = 600;
  const PARAGENS_PASSO_M = 150;

  // Edifícios que faltam no OpenStreetMap (Margem Sul), tirados do Overture
  // Maps pelo scripts/overture-edificios.py: o índice que ele grava (release
  // 2026-12-16.0, 15 425 edifícios). null desliga (não se pede nada).
  const EDIFICIOS_EXTRA = "/data/3d/edificios/indice.json";
  const ID_EDIFICIOS_EXTRA = "lt3d-edificios-extra";

  const ID_EDIFICIOS = "lt3d-edificios";
  // Edifícios a menos disto da linha da Fertagus não se desenham: no OSM há
  // coberturas de estação, passagens e armazéns por cima da via, que tapavam
  // a vista. Medido pela expressão "distance" do MapLibre (no worker).
  const LIVRE_DA_LINHA_M = 12;
  const ID_PAINEIS = "lt3d-paineis";
  const ID_PONTE = "lt3d-ponte";
  const FONTE_BASE = "openmaptiles";
  const CLASSE_HTML = "lt3d-condutor";
  // As carruagens desenhadas na via (mapa-render) são linhas com largura em
  // píxeis: a 85° viravam faixas enormes pelo céu. Ficam escondidas.
  const CAMADAS_ESCONDIDAS = [
    "fertagus-carriages-casing",
    "fertagus-carriages-fill",
  ];
  // Do mapa base, o que ao nível da via não se vê ou está por baixo dos
  // prédios 3D; e as estrelas das paragens guardadas. Cada camada é desenhada
  // uma vez por tile (~28), a cada frame.
  const BASE_SEM_USO =
    /^(building|tunnel-.*|boundary-country|road-label-minor|aeroway-taxiway)$/;
  const FONTES_SEM_USO = ["lt-saved", "lt-favs"];

  // ─── ESTADO ──────────────────────────────────────────────────────────
  let map = null;
  let seguido = null; // id do comboio
  let jumpOriginal = null;
  let aNossa = false; // o jumpTo que passa é o nosso
  let raf = 0;
  let rumo = null; // rumo suavizado
  let olharRumo = 0; // para onde se olha, em relação à frente do comboio
  let olharPitch = PITCH;
  let fovAtual = FOV;
  let gesto = null; // arrasto em curso
  let pinca = null; // zoom com dois dedos em curso
  let elevCentro = 0; // altitude do centro do MapLibre (ver DIST_CENTRO_M)
  let alturaSuave = null; // altura da via debaixo da câmara, suavizada
  let desvioSuave = [0, 0]; // metros (leste, norte) até ao meio do tabuleiro
  let tAltura = 0;
  let paragensEm = null; // onde estava a câmara no último filtro
  const filtrosAntes = new Map(); // camada -> filtro antes da vista
  const filtrosNossos = new Map(); // camada -> o último filtro posto aqui
  const comboios = new Map(); // id -> { cor } dos outros comboios
  let indiceExtra = null; // indice.json dos edifícios extra
  let ultimoToque = 0;
  let inicio = 0;
  let partida = null; // câmara no início da transição
  let pedido = null; // o comboio para que se ligou a vista (botão 3D)
  let maxPitchAntes = null;
  let mantido = false; // seguir desligado pelo painel expandido; a vista fica
  let olho = null; // onde está a câmara (o comboio)
  let fovAntes = null;
  let maxZoomAntes = null;
  const paineis = new Map(); // chave da estação -> painel
  const logos = new Map(); // op -> Image
  let ligacoesProntas = false;
  const texturasALargar = []; // texturas de painéis que saíram

  function escuro() {
    return document.documentElement.classList.contains("dark");
  }

  // ─── CONTAS ──────────────────────────────────────────────────────────
  const RAD = Math.PI / 180;

  // Ponto a `m` metros de `ll`, no rumo `graus`.
  function destino(ll, graus, m) {
    const R = 6371008.8;
    const d = m / R;
    const b = graus * RAD;
    const la1 = ll.lat * RAD;
    const lo1 = ll.lng * RAD;
    const la2 = Math.asin(
      Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(b),
    );
    const lo2 =
      lo1 +
      Math.atan2(
        Math.sin(b) * Math.sin(d) * Math.cos(la1),
        Math.cos(d) - Math.sin(la1) * Math.sin(la2),
      );
    return { lng: lo2 / RAD, lat: la2 / RAD };
  }

  function difAngulo(a, b) {
    return ((((b - a) % 360) + 540) % 360) - 180;
  }

  function suavizar(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  // ─── CÂMARA DO CONDUTOR ──────────────────────────────────────────────
  // Câmara em `ll`, a OLHO_M metros acima da via (na ponte, dentro dela), a
  // olhar no rumo do comboio mais o que o utilizador rodou. O centro do
  // MapLibre fica a DIST_CENTRO_M ao longo da linha de vista, à altitude
  // que lhe calhar (elev). Acima dos 85°, a lente (margem de cima).
  function camaraCondutor(ll, graus) {
    const rumoVista = graus + olharRumo;
    const alt = OLHO_M + (alturaSuave || 0);
    const p = Math.min(olharPitch, PITCH);
    const dist =
      (DIST_CENTRO_M * Math.tan((FOV / 2) * RAD)) /
      Math.tan((fovAtual / 2) * RAD);
    const elev = alt - dist * Math.cos(p * RAD);
    const frente = destino(ll, rumoVista, dist * Math.sin(p * RAD));
    const o = map.calculateCameraOptionsFromTo(ll, alt, frente, elev);
    let topo = 0;
    if (olharPitch > PITCH) {
      const h = map.getCanvas().clientHeight || 1;
      const f = h / 2 / Math.tan((fovAtual / 2) * RAD);
      topo = Math.min(
        h * LENTE_MAX,
        2 * f * Math.tan((olharPitch - PITCH) * RAD),
      );
    }
    return {
      center: o.center,
      zoom: Math.min(o.zoom, ZOOM_MAX_3D),
      pitch: Math.min(o.pitch, PITCH),
      bearing: rumoVista,
      // Sem margens (fora a da lente): com a margem de baixo do seguir (42%
      // do ecrã), o MapLibre encurtava a distância a que desenha o chão.
      padding: { top: topo, bottom: 0, left: 0, right: 0 },
      elev,
    };
  }

  // Quanto se pode olhar para cima, em graus acima do PITCH: o centro da
  // perspetiva no fundo do ecrã (ver LENTE_MAX).
  // ─── QUALIDADE ───────────────────────────────────────────────────────
  let nivel = 0; // o que este telemóvel aguenta (fica até sair da página)
  let poupanca = false;
  let bateria = null;
  let bateriaPedida = false;
  let chao = CHAO_FALSO_M;
  let pxAntes = null;
  let tempos = [];
  let medirDesde = 0;

  function aplicarQualidade() {
    if (!map || !seguido) return;
    const q = NIVEIS[Math.max(nivel, poupanca ? POUPANCA : 0)];
    if (pxAntes === null) pxAntes = map.getPixelRatio();
    tempos = [];
    medirDesde = performance.now() + 4000; // os tiles e o canvas a assentar
    chao = q.chao;
    const px = Math.min(q.px, pxAntes);
    if (Math.abs(map.getPixelRatio() - px) > 0.01) map.setPixelRatio(px);
    // O chao entra nas matrizes (o plano de fundo): refazem-se já.
    if (typeof map.transform._calcMatrices === "function")
      map.transform._calcMatrices();
    map.triggerRepaint();
  }

  // Modo leve, poupança de dados, ou pouca bateria sem estar a carregar (só o
  // Chrome a diz; no iPhone contam as outras duas).
  function verPoupanca() {
    if (!bateriaPedida && navigator.getBattery) {
      bateriaPedida = true;
      navigator
        .getBattery()
        .then((b) => (bateria = b))
        .catch(() => {});
    }
    const p = poupar();
    if (p === poupanca) return false;
    poupanca = p;
    return true;
  }

  function medirRitmo(ms) {
    if (nivel >= NIVEIS.length - 1 || performance.now() < medirDesde) return;
    if (ms > 500) return; // esteve em segundo plano
    tempos.push(ms);
    if (tempos.length < AMOSTRA) return;
    tempos.sort((a, b) => a - b);
    const p75 = tempos[Math.floor(AMOSTRA * 0.75)];
    tempos = [];
    if (p75 <= LENTO_MS) return;
    nivel = Math.max(nivel, poupanca ? POUPANCA : 0) + 1;
    nivel = Math.min(nivel, NIVEIS.length - 1);
    aplicarQualidade();
  }

  // ─── RELÓGIO ─────────────────────────────────────────────────────────
  let espera = 0; // setTimeout até perto do próximo frame
  let ultimoT = 0;
  let gestoAte = 0;
  let quietos = 0;

  // Dorme quase até lá e só depois pede o frame: num ecrã de 120 Hz, pedi-los
  // todos para deitar fora 3 em cada 4 não deixava o processador descansar.
  function agendar(ms) {
    if (raf || espera) return;
    if (ms <= 20) raf = requestAnimationFrame(frame);
    else
      espera = setTimeout(() => {
        espera = 0;
        raf = requestAnimationFrame(frame);
      }, ms - 12);
  }
  function pararRelogio() {
    if (raf) cancelAnimationFrame(raf);
    if (espera) clearTimeout(espera);
    raf = 0;
    espera = 0;
  }
  // Mexeu-se: já, e a 60 por um bocado.
  function acordar() {
    gestoAte = performance.now() + GESTO_MS;
    quietos = 0;
    if (!seguido || raf) return;
    if (espera) clearTimeout(espera);
    espera = 0;
    raf = requestAnimationFrame(frame);
  }

  function subidaMax() {
    return (fovAtual / 2) * LENTE_MAX;
  }

  // Campo de visão e distância de desenho (ver FOV e HORIZONTE). Mexe no
  // transform do MapLibre 4 (fov e getHorizon); à saída repõe-se.
  function alargarVista() {
    const t = map.transform;
    if (fovAntes === null) fovAntes = t.fov;
    // A altitude do centro (ver DIST_CENTRO_M). Sem relevo, o MapLibre põe-na
    // a 0 a cada frame: aqui manda o elevCentro. O _elevation é o que ele lê
    // para a distância ao nível do mar (o plano de fundo).
    elevCentro = 0;
    for (const k of ["elevation", "_elevation"])
      Object.defineProperty(t, k, {
        configurable: true,
        get: () => elevCentro,
        set: () => {},
      });
    // Sem relevo, o MapLibre volta a pô-lo a 0 a cada frame: fica fixo
    // enquanto durar a vista (o que ele escreve é ignorado).
    Object.defineProperty(t, "minElevationForCurrentTile", {
      configurable: true,
      get: () => -chao,
      set: () => {},
    });
    // O MapLibre conta o horizonte a partir do meio do ecrã, sem a lente
    // (o centro deslocado): desconta-se aqui, e o céu e o plano de fundo
    // ficam certos ao olhar para cima. Nunca exatamente 0 (divide por ele).
    t.getHorizon = function () {
      const h =
        Math.tan(Math.PI / 2 - this._pitch) *
          this.cameraToCenterDistance *
          HORIZONTE -
        this.centerOffset.y;
      return Math.abs(h) < 0.01 ? 0.01 : h;
    };
    t.fov = fovAtual;
  }

  function reporVista() {
    const t = map.transform;
    delete t.getHorizon;
    delete t.minElevationForCurrentTile;
    t.minElevationForCurrentTile = 0;
    delete t.elevation;
    delete t._elevation;
    t._elevation = 0;
    elevCentro = 0;
    if (fovAntes !== null) t.fov = fovAntes;
    fovAntes = null;
    if (typeof t._calcMatrices === "function") t._calcMatrices();
    map.triggerRepaint();
  }

  // ─── OLHAR À VOLTA ───────────────────────────────────────────────────
  // Arrastar roda a vista como numa foto 360 (ver SENSIBILIDADE). Os eventos são apanhados ANTES de chegarem ao MapLibre (captura
  // no contentor do mapa): o mapa não se mexe e o mapa-render não toma o
  // toque por "o utilizador mexeu no mapa" (que desligava o seguir).
  // Só toques no próprio mapa; os botões por cima ficam como estão.
  const EVENTOS = [
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
    "mousedown",
    "wheel",
    "dblclick",
  ];

  function grausPorPx() {
    const c = map.getCanvas();
    const w = c.clientWidth || 1;
    const h = c.clientHeight || 1;
    // campo de visão horizontal, a partir do vertical (com o zoom)
    const hfov = 2 * Math.atan(Math.tan((fovAtual / 2) * RAD) * (w / h));
    return (hfov / RAD / w) * SENSIBILIDADE;
  }

  function comecar(x, y) {
    gesto = { x, y, rumo: olharRumo, pitch: olharPitch, k: grausPorPx() };
  }

  function mover(x, y) {
    if (!gesto) return;
    olharRumo = gesto.rumo - (x - gesto.x) * gesto.k;
    olharPitch = gesto.pitch + (y - gesto.y) * gesto.k;
    limitarOlhar();
    acordar();
  }

  function limitarOlhar() {
    olharPitch = Math.min(PITCH + subidaMax(), Math.max(PITCH_MIN, olharPitch));
  }

  function mudarFov(f) {
    fovAtual = Math.min(FOV, Math.max(FOV_MIN, f));
    limitarOlhar();
    if (gesto) gesto.k = grausPorPx();
    acordar();
  }

  function reporOlhar() {
    olharRumo = 0;
    olharPitch = PITCH;
    fovAtual = FOV;
    acordar();
  }

  function distToques(e) {
    const a = e.touches[0];
    const b = e.touches[1];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
  }

  function aoMoverRato(e) {
    mover(e.clientX, e.clientY);
  }
  function aoLargarRato() {
    gesto = null;
    window.removeEventListener("mousemove", aoMoverRato);
    window.removeEventListener("mouseup", aoLargarRato);
  }

  function aoEvento(e) {
    if (!seguido || !map) return;
    if (!map.getCanvasContainer().contains(e.target)) return;
    e.stopPropagation();
    switch (e.type) {
      case "touchstart": {
        const t = e.touches[0];
        if (e.touches.length === 2) {
          // dois dedos: zoom (o arrasto para)
          gesto = null;
          pinca = { d: distToques(e), fov: fovAtual };
          return;
        }
        if (e.touches.length !== 1 || !t) {
          gesto = null;
          pinca = null;
          return;
        }
        const agora = performance.now();
        if (agora - ultimoToque < DOIS_TOQUES_MS) reporOlhar();
        ultimoToque = agora;
        comecar(t.clientX, t.clientY);
        return;
      }
      case "touchmove": {
        e.preventDefault(); // sem scroll da página
        const t = e.touches[0];
        if (pinca && e.touches.length === 2)
          mudarFov((pinca.fov * pinca.d) / distToques(e));
        else if (t && e.touches.length === 1) mover(t.clientX, t.clientY);
        return;
      }
      case "touchend":
      case "touchcancel": {
        pinca = null;
        // Largou um dos dois dedos: o que fica continua a olhar à volta, a
        // partir de onde está (sem saltos).
        const t = e.touches[0];
        if (e.type === "touchend" && e.touches.length === 1 && t)
          comecar(t.clientX, t.clientY);
        else gesto = null;
        return;
      }
      case "mousedown":
        if (e.button !== 0) return;
        e.preventDefault();
        comecar(e.clientX, e.clientY);
        window.addEventListener("mousemove", aoMoverRato);
        window.addEventListener("mouseup", aoLargarRato);
        return;
      case "wheel":
        e.preventDefault(); // zoom nosso, não o do mapa
        mudarFov(fovAtual * Math.exp(e.deltaY * ZOOM_RODA));
        return;
      case "dblclick":
        e.preventDefault();
        reporOlhar();
        return;
    }
  }

  function ligarOlhar() {
    const el = map.getContainer();
    for (const t of EVENTOS)
      el.addEventListener(t, aoEvento, { capture: true, passive: false });
  }

  function desligarOlhar() {
    const el = map.getContainer();
    for (const t of EVENTOS)
      el.removeEventListener(t, aoEvento, { capture: true });
    aoLargarRato();
  }

  function entradaSeguida() {
    const R = window.MapaRender;
    const m = R && R.getMarkers ? R.getMarkers() : null;
    return m && seguido ? m.get(seguido) : null;
  }

  // Os outros comboios à vista andaram desde a última vez? Com a câmara
  // parada, são eles que obrigam a redesenhar.
  function outrosMexeram() {
    const R = window.MapaRender;
    const marcas = R && R.getMarkers ? R.getMarkers() : null;
    if (!marcas || !olho) return false;
    let sim = false;
    for (const [id, info] of comboios) {
      const e = marcas.get(id);
      const ll = e && e.marker && e.marker.getLngLat();
      if (!ll || distM(olho, ll) > OUTROS_PERTO_M) continue;
      if (!info.em || distM(info.em, ll) > 0.3) {
        info.em = { lng: ll.lng, lat: ll.lat };
        sim = true;
      }
    }
    return sim;
  }

  function frame(t) {
    raf = 0;
    if (!seguido) return;
    const rapido = !poupanca && (t < gestoAte || t - inicio < TRANSICAO_MS);
    const passo = 1000 / (rapido ? FPS_GESTO : FPS);
    const desde = t - ultimoT;
    // Ainda não é altura (a folga é para o ecrã não cair no frame seguinte).
    if (desde < passo - 5) {
      raf = requestAnimationFrame(frame);
      return;
    }
    ultimoT = t;
    if (!rapido && !quietos) medirRitmo(desde);
    let mexeu = false;
    // Deixou de seguir. Se foi por expandir o painel do comboio (o
    // detalhes-comboio desliga o seguir ao expandir), a vista fica; ao voltar
    // a mini, o seguir volta a ligar-se. Pelo botão ou ao fechar: sai já,
    // para não cortar a animação com que o mapa-render volta ao percurso.
    const R = window.MapaRender;
    if (R && R.isFollowModeActive && !R.isFollowModeActive(seguido)) {
      const estado = estadoDoPainel();
      if (estado === "expanded") {
        mantido = true;
      } else if (mantido && estado === "mini") {
        mantido = false;
        const e = entradaSeguida();
        if (e) R.toggleFollowMode(e.train);
      } else {
        pedido = null;
        sair();
        return;
      }
    } else {
      mantido = false;
    }
    // Primeiro os comboios andam, depois a câmara: no mesmo frame.
    if (R && R.passo3d) R.passo3d(t);
    const entry = entradaSeguida();
    if (entry && entry.marker) {
      let ll = null;
      try {
        ll = entry.marker.getLngLat();
      } catch (_) {}
      if (ll && isFinite(ll.lng) && isFinite(ll.lat)) {
        // A tangente da via quando o comboio está encaixado na linha (como o
        // seguir do mapa-render); senão o rumo do GPS.
        let alvoRumo =
          entry.el &&
          entry.el.dataset.linha === "1" &&
          typeof entry.linhaBearing === "number"
            ? entry.linhaBearing
            : entry.bearing || 0;
        // Na ponte e nos acessos, o rumo do tabuleiro do modelo (no sentido
        // em que o comboio vai).
        const via = viaEm(ll);
        if (via) {
          const r =
            Math.abs(difAngulo(alvoRumo, via.rumo)) > 90
              ? (via.rumo + 180) % 360
              : via.rumo;
          alvoRumo = r;
        }
        // Via (ponte e acessos): altura e meio do tabuleiro, suavizados no
        // tempo. A câmara vai no meio do tabuleiro.
        const agora = performance.now();
        const alvo = via ? [via.h, via.dx, via.dy] : [0, 0, 0];
        const dt = Math.min(0.5, (agora - (tAltura || agora)) / 1000);
        tAltura = agora;
        // Pelo tempo e não por frame: a curva é a mesma a 30 ou a 120.
        rumo =
          rumo === null
            ? alvoRumo
            : rumo +
              difAngulo(rumo, alvoRumo) * (1 - Math.exp(-dt / SUAVE_RUMO_S));
        if (alturaSuave === null) {
          alturaSuave = alvo[0];
          desvioSuave = [alvo[1], alvo[2]];
        } else {
          const k = 1 - Math.exp(-dt / SUAVE_ALTURA_S);
          alturaSuave += (alvo[0] - alturaSuave) * k;
          desvioSuave[0] += (alvo[1] - desvioSuave[0]) * k;
          desvioSuave[1] += (alvo[2] - desvioSuave[1]) * k;
        }
        if (desvioSuave[0] || desvioSuave[1])
          ll = {
            lng: ll.lng + desvioSuave[0] / (111320 * Math.cos(ll.lat * RAD)),
            lat: ll.lat + desvioSuave[1] / 110540,
          };

        const tr = map.transform;
        if (Math.abs(tr.fov - fovAtual) > 1e-6) tr.fov = fovAtual;
        let cam = camaraCondutor(ll, rumo);
        const parte = Math.min(1, (agora - inicio) / TRANSICAO_MS);
        if (parte < 1 && partida) {
          const k = suavizar(parte);
          cam = {
            elev: cam.elev * k,
            center: {
              lng:
                partida.center.lng + (cam.center.lng - partida.center.lng) * k,
              lat:
                partida.center.lat + (cam.center.lat - partida.center.lat) * k,
            },
            zoom: partida.zoom + (cam.zoom - partida.zoom) * k,
            pitch: partida.pitch + (cam.pitch - partida.pitch) * k,
            bearing:
              partida.bearing + difAngulo(partida.bearing, cam.bearing) * k,
            padding: {
              top: partida.padding.top * (1 - k) + cam.padding.top * k,
              bottom: partida.padding.bottom * (1 - k),
              left: partida.padding.left * (1 - k),
              right: partida.padding.right * (1 - k),
            },
          };
        }
        olho = ll;
        // Comboio parado e câmara no sítio: não se redesenha o mapa à toa.
        // Compara com o mapa como ESTÁ (não com o último salto): se alguém
        // o mexeu entretanto (o enquadramento do percurso do mapa-render,
        // com o seguir desligado), volta ao sítio.
        const c = map.getCenter();
        const pad = map.getPadding();
        const igual =
          Math.abs(c.lng - cam.center.lng) < 1e-8 &&
          Math.abs(c.lat - cam.center.lat) < 1e-8 &&
          Math.abs(difAngulo(map.getBearing(), cam.bearing)) < 0.01 &&
          Math.abs(map.getZoom() - cam.zoom) < 1e-4 &&
          Math.abs(map.getPitch() - cam.pitch) < 0.01 &&
          Math.abs(elevCentro - cam.elev) < 0.005 &&
          Math.abs((pad.top || 0) - cam.padding.top) < 0.5 &&
          !pad.bottom &&
          !pad.left &&
          !pad.right;
        mexeu = !igual;
        if (!igual) {
          const mudouElev = Math.abs(elevCentro - cam.elev) >= 0.005;
          elevCentro = cam.elev;
          aNossa = true;
          try {
            jumpOriginal.call(map, cam);
          } finally {
            aNossa = false;
          }
          // Só a altitude mudou: o jumpTo não refaz as matrizes.
          if (mudouElev && typeof tr._calcMatrices === "function") {
            tr._calcMatrices();
            map.triggerRepaint();
          }
        } else if (outrosMexeram()) {
          mexeu = true;
          map.triggerRepaint();
        }
      }
    }
    quietos = mexeu ? 0 : quietos + 1;
    agendar(quietos > PARADO_AO_FIM ? PARADO_MS : passo);
  }

  // ─── CAMADAS SEM USO ─────────────────────────────────────────────────
  const escondidas = new Set();
  function camadas() {
    // O getStyle() copiava o estilo inteiro, com os dados das fontes.
    return map
      .getLayersOrder()
      .map((id) => map.getLayer(id))
      .filter(Boolean);
  }
  function esconderSemUso() {
    for (const l of camadas()) {
      const semUso =
        FONTES_SEM_USO.includes(l.source) ||
        (l.source === FONTE_BASE && BASE_SEM_USO.test(l.id));
      if (!semUso || map.getLayoutProperty(l.id, "visibility") === "none")
        continue;
      escondidas.add(l.id);
      map.setLayoutProperty(l.id, "visibility", "none");
    }
  }
  function mostrarSemUso() {
    for (const id of escondidas)
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "visible");
    escondidas.clear();
  }

  // ─── EDIFÍCIOS 3D ────────────────────────────────────────────────────
  function corEdificios() {
    return escuro() ? "#26282d" : "#e4e0d7";
  }

  // A linha da Fertagus como GeoJSON (a mesma geometria do mapa-linha.js),
  // para o filtro dos edifícios.
  let linhaCache = null;
  function linhaGeo() {
    if (linhaCache) return linhaCache;
    const L = window.MapaLinha;
    if (!L || !L.pronta || !L.pronta()) return null;
    const coords = L.fatia(0, L.comprimento());
    if (!coords || coords.length < 2) return null;
    linhaCache = { type: "LineString", coordinates: coords };
    return linhaCache;
  }

  // Por baixo da primeira camada própria (linha, comboios, estações...): os
  // edifícios são do basemap.
  function antesDasProprias() {
    const layers = (map.getStyle() && map.getStyle().layers) || [];
    for (const l of layers) {
      if (l.type === "background") continue;
      if (l.source !== FONTE_BASE && l.id !== ID_EDIFICIOS) return l.id;
    }
    return undefined;
  }

  function garantirCamadas() {
    if (!map || !seguido) return;
    try {
      // Sem a fonte vetorial (plano B em raster do mapa-tema) não há
      // edifícios; os painéis aparecem na mesma.
      const comFonte = !!map.getSource(FONTE_BASE);
      if (comFonte && !map.getLayer(ID_EDIFICIOS)) {
        map.addLayer(
          {
            id: ID_EDIFICIOS,
            type: "fill-extrusion",
            source: FONTE_BASE,
            "source-layer": "building",
            minzoom: 14,
            ...(linhaGeo()
              ? {
                  filter: [">=", ["distance", linhaGeo()], LIVRE_DA_LINHA_M],
                }
              : {}),
            paint: {
              "fill-extrusion-color": corEdificios(),
              "fill-extrusion-height": [
                "coalesce",
                ["get", "render_height"],
                6,
              ],
              "fill-extrusion-base": [
                "coalesce",
                ["get", "render_min_height"],
                0,
              ],
              "fill-extrusion-opacity": 1,
              "fill-extrusion-vertical-gradient": true,
            },
          },
          antesDasProprias(),
        );
      } else if (comFonte) {
        map.setPaintProperty(
          ID_EDIFICIOS,
          "fill-extrusion-color",
          corEdificios(),
        );
      }
      edificiosExtra();
      for (const id of CAMADAS_ESCONDIDAS)
        if (
          map.getLayer(id) &&
          map.getLayoutProperty(id, "visibility") !== "none"
        )
          map.setLayoutProperty(id, "visibility", "none");
      esconderSemUso();
      filtrarParagens(true);
      // Os painéis por cima de tudo.
      if (ponte && !map.getLayer(ID_PONTE))
        map.addLayer(
          camadaPonte(),
          map.getLayer(ID_PAINEIS) ? ID_PAINEIS : undefined,
        );
      if (!map.getLayer(ID_PAINEIS)) map.addLayer(camadaPaineis());
      map.setSky(
        escuro()
          ? {
              "sky-color": "#0b0d12",
              "horizon-color": "#1c2230",
              "fog-color": "#14171d",
              "sky-horizon-blend": 0.6,
              "horizon-fog-blend": 0.6,
              "fog-ground-blend": 0.75,
              "atmosphere-blend": 0,
            }
          : {
              "sky-color": "#bcd7f0",
              "horizon-color": "#eef3f7",
              "fog-color": "#f2f0ea",
              "sky-horizon-blend": 0.6,
              "horizon-fog-blend": 0.6,
              "fog-ground-blend": 0.75,
              "atmosphere-blend": 0,
            },
      );
    } catch (e) {
      console.warn("[Mapa3D] camadas:", e && e.message);
    }
  }

  function tirarCamadas() {
    try {
      if (map.getLayer(ID_PAINEIS)) map.removeLayer(ID_PAINEIS);
      if (map.getLayer(ID_PONTE)) map.removeLayer(ID_PONTE);
      if (map.getLayer(ID_EDIFICIOS)) map.removeLayer(ID_EDIFICIOS);
      if (map.getLayer(ID_EDIFICIOS_EXTRA)) map.removeLayer(ID_EDIFICIOS_EXTRA);
      if (map.getSource(ID_EDIFICIOS_EXTRA))
        map.removeSource(ID_EDIFICIOS_EXTRA);
      repoeParagens();
      mostrarSemUso();
      for (const id of CAMADAS_ESCONDIDAS)
        if (map.getLayer(id))
          map.setLayoutProperty(id, "visibility", "visible");
      map.setSky(undefined);
    } catch (e) {
      console.warn("[Mapa3D] tirar camadas:", e && e.message);
    }
  }

  // Edifícios extra (ver EDIFICIOS_EXTRA): tiles do próprio site, só dentro
  // dos limites do índice; mesma cor e mesmo filtro da linha que os do OSM.
  function edificiosExtra() {
    if (!EDIFICIOS_EXTRA) return;
    if (!indiceExtra) {
      if (indiceExtra === false) return; // falhou: não se insiste
      indiceExtra = false;
      fetch(EDIFICIOS_EXTRA)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
        .then((j) => {
          indiceExtra = j;
          if (seguido) garantirCamadas();
        })
        .catch((e) => console.warn("[Mapa3D] edifícios extra:", e.message));
      return;
    }
    const I = indiceExtra;
    if (!map.getSource(ID_EDIFICIOS_EXTRA))
      map.addSource(ID_EDIFICIOS_EXTRA, {
        type: "vector",
        // absoluto (o worker não resolve caminhos relativos); sem URL(),
        // que trocava as chavetas de {z}/{x}/{y} por %7B…%7D
        tiles: [/^https?:/.test(I.tiles) ? I.tiles : location.origin + I.tiles],
        minzoom: I.minzoom,
        maxzoom: I.maxzoom,
        bounds: I.bounds,
        attribution: I.attribution,
      });
    if (!map.getLayer(ID_EDIFICIOS_EXTRA))
      map.addLayer(
        {
          id: ID_EDIFICIOS_EXTRA,
          type: "fill-extrusion",
          source: ID_EDIFICIOS_EXTRA,
          "source-layer": I.camada || "building",
          minzoom: 13,
          ...(linhaGeo()
            ? {
                filter: [">=", ["distance", linhaGeo()], LIVRE_DA_LINHA_M],
              }
            : {}),
          paint: {
            "fill-extrusion-color": corEdificios(),
            "fill-extrusion-height": ["coalesce", ["get", "render_height"], 7],
            "fill-extrusion-opacity": 1,
            "fill-extrusion-vertical-gradient": true,
          },
        },
        map.getLayer(ID_EDIFICIOS) ? ID_EDIFICIOS : antesDasProprias(),
      );
    else
      map.setPaintProperty(
        ID_EDIFICIOS_EXTRA,
        "fill-extrusion-color",
        corEdificios(),
      );
  }

  // ─── PARAGENS DOS OUTROS OPERADORES ──────────────────────────────────
  // Só as que estão perto da câmara (ver FONTES_PARAGENS). O filtro que a
  // camada tinha (o da CP esconde as estações da Fertagus) junta-se ao nosso
  // e volta à saída. Se o módulo dela o mudar entretanto, passa a ser esse o
  // de antes (e à saída fica o dele).
  function filtrarParagens(forcar) {
    if (!map || !olho) return;
    if (!forcar && paragensEm && distM(paragensEm, olho) < PARAGENS_PASSO_M)
      return;
    paragensEm = { lng: olho.lng, lat: olho.lat };
    const perto = [
      "<",
      ["distance", { type: "Point", coordinates: [olho.lng, olho.lat] }],
      PARAGENS_ATE_M,
    ];
    for (const l of camadas()) {
      if (!FONTES_PARAGENS.includes(l.source)) continue;
      try {
        const atual = map.getFilter(l.id) || null;
        if (
          !filtrosAntes.has(l.id) ||
          JSON.stringify(atual) !== JSON.stringify(filtrosNossos.get(l.id))
        )
          filtrosAntes.set(l.id, atual);
        const antes = filtrosAntes.get(l.id);
        const f = antes ? ["all", antes, perto] : perto;
        map.setFilter(l.id, f);
        filtrosNossos.set(l.id, f);
      } catch (e) {
        console.warn("[Mapa3D] filtro", l.id, e && e.message);
      }
    }
  }

  function repoeParagens() {
    for (const [id, antes] of filtrosAntes)
      try {
        if (
          map.getLayer(id) &&
          JSON.stringify(map.getFilter(id) || null) ===
            JSON.stringify(filtrosNossos.get(id))
        )
          map.setFilter(id, antes);
      } catch (_) {}
    filtrosAntes.clear();
    filtrosNossos.clear();
    paragensEm = null;
  }

  // ─── PAINÉIS: DADOS ──────────────────────────────────────────────────
  // As mesmas contas do mapa-render (computeNodeDelayMin / nodeTimeString):
  // hora prevista, ou a programada se não houver; atraso em minutos inteiros.
  function horaDoNo(n) {
    const prev = (n.HoraPrevista || "").substring(0, 5);
    const prog = (n.HoraProgramada || "").substring(0, 5);
    if (prev && !prev.startsWith("HH")) return prev;
    if (prog && !prog.startsWith("HH")) return prog;
    return "--:--";
  }

  function atrasoDoNo(n) {
    const G = window.MapaGeo;
    if (!G || !G.parseTimeHHMMSS) return null;
    const prog = G.parseTimeHHMMSS(n.HoraProgramada);
    const prev = G.parseTimeHHMMSS(n.HoraPrevista);
    if (!prog || !prev) return null;
    return Math.floor((prev.getTime() - prog.getTime()) / 60000);
  }

  // Distância plana em metros (chega para escalas e limiares).
  function distM(a, b) {
    const dx = (b.lng - a.lng) * 111320 * Math.cos(a.lat * RAD);
    const dy = (b.lat - a.lat) * 110540;
    return Math.hypot(dx, dy);
  }

  // Ligações diretas da estação (Metro, MTS, CP, Carris), pela ordem do
  // mapa: as mesmas do painel da estação (MapaLigacoes, mapa-details.js).
  function ligacoesDe(nome) {
    const L = window.MapaLigacoes;
    if (!ligacoesProntas || !L || !L.list) return [];
    let alvos = [];
    try {
      alvos = L.list(nome) || [];
    } catch (_) {}
    return LIG_ORDEM.filter((op) => alvos.some((a) => a.op === op));
  }

  function logo(op) {
    let img = logos.get(op);
    if (!img) {
      img = new Image();
      img.onload = () => {
        for (const p of paineis.values()) p.assin = "";
        if (seguido) atualizarPaineis();
      };
      img.src = LIG_LOGO[op];
      logos.set(op, img);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  function atualizarPaineis() {
    const entry = entradaSeguida();
    const train = entry && entry.train;
    const nos = (train && train.nodes) || [];
    // As estações saltadas (NaoPassa) não contam, como nos detalhes.
    const faltam = nos.filter((n) => !n.ComboioPassou && !n.NaoPassa);
    const servidas = nos.filter((n) => !n.NaoPassa);
    const ultimo = servidas[servidas.length - 1];
    const vistos = new Set();
    let mudou = false;
    const tema = escuro() ? "e" : "c";
    let proximaFeita = false;

    faltam.forEach((n) => {
      const st =
        window.MAPA && MAPA.resolveStationByApiId
          ? MAPA.resolveStationByApiId(n.EstacaoID)
          : null;
      if (!st) return;
      vistos.add(st.key);
      const d = olho ? distM(olho, st) : Infinity;
      // A "próxima" é a primeira À FRENTE: com o comboio parado numa
      // estação, essa fica debaixo da câmara (e o painel dela some-se).
      const proxima = !proximaFeita && d > PERTO_M;
      if (proxima) proximaFeita = true;
      const info = {
        nome: st.name,
        hora: horaDoNo(n),
        atraso: atrasoDoNo(n),
        proxima,
        destino: n === ultimo,
        ligs: proxima && d < LIG_ATE_M ? ligacoesDe(st.name) : [],
      };
      const alto = TEX_H + (info.ligs.length ? LIG_H : 0);
      const assin = tema + JSON.stringify(info);
      let p = paineis.get(st.key);
      if (!p) {
        p = {
          lng: st.lng,
          lat: st.lat,
          canvas: document.createElement("canvas"),
          tex: null,
          assin: "",
          alto: 0,
        };
        paineis.set(st.key, p);
      }
      if (p.assin !== assin) {
        p.assin = assin;
        if (p.alto !== alto) {
          p.alto = alto;
          p.canvas.width = Math.round(TEX_W * TEX_ESCALA);
          p.canvas.height = Math.round(alto * TEX_ESCALA);
        }
        desenharPainel(p.canvas, info, alto);
        p.sujo = true;
        mudou = true;
      }
    });

    // Estações que já passaram: o painel sai.
    for (const [k, p] of paineis) {
      if (vistos.has(k)) continue;
      if (p.tex) texturasALargar.push(p.tex);
      paineis.delete(k);
      mudou = true;
    }
    if (map && mudou) map.triggerRepaint();
  }

  // ─── PAINÉIS: DESENHO (Swiss) ────────────────────────────────────────
  // Filete grosso em cima (azul na próxima estação), etiquetas pequenas a
  // cinzento, o nome grande em Inter 800, a hora em JetBrains Mono. Na
  // próxima estação, já perto, uma faixa com os logótipos das ligações.
  function desenharPainel(canvas, info, alto) {
    const ctx = canvas.getContext("2d");
    const esc = escuro();
    const bg = esc ? "#09090b" : "#ffffff";
    const fg = esc ? "#fafafa" : "#09090b";
    const faint = esc ? "#a1a1aa" : "#71717a";
    const hair = esc ? "#27272a" : "#e4e4e7";
    const accent = esc ? "#3b82f6" : "#2563eb";
    const X = 28;

    ctx.setTransform(TEX_ESCALA, 0, 0, TEX_ESCALA, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, TEX_W, alto);

    ctx.fillStyle = info.proxima ? accent : fg;
    ctx.fillRect(0, 0, TEX_W, 12);

    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = info.proxima ? accent : faint;
    ctx.font = '600 20px "Inter", system-ui, sans-serif';
    ctx.fillText(
      info.proxima
        ? info.destino
          ? "Próxima estação · destino"
          : "Próxima estação"
        : info.destino
          ? "Destino"
          : "Estação",
      X,
      50,
    );

    // Nome: encolhe até caber ("Venda do Alcaide").
    ctx.fillStyle = fg;
    let tam = 62;
    const largura = TEX_W - 2 * X;
    if ("letterSpacing" in ctx) ctx.letterSpacing = "-1.5px";
    do {
      ctx.font = `800 ${tam}px "Inter", system-ui, sans-serif`;
      if (ctx.measureText(info.nome).width <= largura) break;
      tam -= 2;
    } while (tam > 30);
    ctx.fillText(info.nome, X, 112);
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";

    ctx.fillStyle = hair;
    ctx.fillRect(X, 136, TEX_W - 2 * X, 2);

    const XA = 300; // coluna do atraso
    ctx.fillStyle = faint;
    ctx.font = '600 20px "Inter", system-ui, sans-serif';
    ctx.fillText("Chegada prevista", X, 172);
    ctx.fillText("Atraso", XA, 172);

    ctx.fillStyle = fg;
    ctx.font = '700 66px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(info.hora, X, 246);

    let txt = "—";
    let cor = faint;
    if (info.atraso !== null && info.atraso !== undefined) {
      if (info.atraso >= 1) {
        txt = "+" + info.atraso + " min";
        cor = esc ? "#f87171" : "#dc2626";
      } else {
        txt = "A horas";
        cor = esc ? "#34d399" : "#059669";
      }
    }
    ctx.fillStyle = cor;
    ctx.font = '800 44px "Inter", system-ui, sans-serif';
    ctx.fillText(txt, XA, 242);

    if (info.ligs.length) {
      const y0 = TEX_H - 14;
      ctx.fillStyle = hair;
      ctx.fillRect(X, y0, TEX_W - 2 * X, 2);
      ctx.fillStyle = faint;
      ctx.font = '600 20px "Inter", system-ui, sans-serif';
      ctx.fillText("Ligações", X, y0 + 52);
      const L = 60; // lado de cada logótipo
      let x = 150;
      for (const op of info.ligs) {
        // Quadrado branco com filete, como os botões das ligações na app:
        // os logótipos foram feitos para fundo claro.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x, y0 + 16, L, L);
        ctx.strokeStyle = hair;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y0 + 17, L - 2, L - 2);
        const img = logo(op);
        if (img) {
          const k = Math.min(
            (L - 16) / img.naturalWidth,
            (L - 16) / img.naturalHeight,
          );
          const w = img.naturalWidth * k;
          const h = img.naturalHeight * k;
          ctx.drawImage(img, x + (L - w) / 2, y0 + 16 + (L - h) / 2, w, h);
        }
        x += L + 14;
      }
    }

    // Filete de baixo: também é a cor do poste (o UV do poste aponta para
    // ele).
    ctx.fillStyle = fg;
    ctx.fillRect(0, alto - 8, TEX_W, 8);
  }

  // ─── PAINÉIS: CAMADA WEBGL ───────────────────────────────────────────
  // Uma camada "custom" do MapLibre em 3D: partilha a profundidade com os
  // edifícios (um prédio à frente tapa o painel). Cada painel roda à volta
  // do poste para ficar sempre de frente para a câmara.
  function camadaPaineis() {
    let prog = null;
    let buf = null;
    let aPos = -1;
    let aUv = -1;
    let uM = null;
    let uTex = null;
    let uAlfa = null;

    function shader(g, tipo, src) {
      const s = g.createShader(tipo);
      g.shaderSource(s, src);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS))
        throw new Error(g.getShaderInfoLog(s));
      return s;
    }

    return {
      id: ID_PAINEIS,
      type: "custom",
      renderingMode: "3d",
      onAdd(_m, g) {
        prog = g.createProgram();
        g.attachShader(
          prog,
          shader(
            g,
            g.VERTEX_SHADER,
            // A 85° o MapLibre só desenha o chão até poucas centenas de
            // metros (o plano de fundo da projeção). Um painel mais longe
            // seria cortado: encosta-se ao plano de fundo em vez disso.
            "attribute vec3 a_pos; attribute vec2 a_uv; uniform mat4 u_m;" +
              "varying vec2 v_uv;" +
              "void main(){ v_uv = a_uv; vec4 p = u_m * vec4(a_pos, 1.0);" +
              " if (p.w > 0.0) p.z = min(p.z, p.w * 0.99999); gl_Position = p; }",
          ),
        );
        g.attachShader(
          prog,
          shader(
            g,
            g.FRAGMENT_SHADER,
            // Textura com alfa pré-multiplicado: o desvanecer multiplica tudo.
            "precision mediump float; uniform sampler2D u_tex; uniform float u_a;" +
              "varying vec2 v_uv;" +
              "void main(){ gl_FragColor = texture2D(u_tex, v_uv) * u_a; }",
          ),
        );
        g.linkProgram(prog);
        if (!g.getProgramParameter(prog, g.LINK_STATUS))
          throw new Error(g.getProgramInfoLog(prog));
        aPos = g.getAttribLocation(prog, "a_pos");
        aUv = g.getAttribLocation(prog, "a_uv");
        uM = g.getUniformLocation(prog, "u_m");
        uTex = g.getUniformLocation(prog, "u_tex");
        uAlfa = g.getUniformLocation(prog, "u_a");
        buf = g.createBuffer();
        // As texturas eram do contexto anterior (a camada sai e volta a
        // entrar na troca de tema): refazem-se.
        for (const p of paineis.values()) {
          p.tex = null;
          p.sujo = true;
        }
      },
      onRemove(_m, g) {
        for (const p of paineis.values()) {
          if (p.tex) g.deleteTexture(p.tex);
          p.tex = null;
        }
        texturasALargar.splice(0).forEach((t) => g.deleteTexture(t));
        for (const t of texComboio.values()) if (t.tex) g.deleteTexture(t.tex);
        texComboio.clear();
        if (buf) g.deleteBuffer(buf);
        if (prog) g.deleteProgram(prog);
        buf = prog = null;
      },
      render(g, matrix) {
        texturasALargar.splice(0).forEach((t) => g.deleteTexture(t));
        if (!prog || (!paineis.size && !comboios.size)) return;

        // Coordenadas relativas ao centro do ecrã: em float32, as absolutas
        // (≈0,47 em Mercator) tremiam ~1 m ao perto. O z desconta a altitude
        // do centro (ver DIST_CENTRO_M), como o MapLibre faz nas camadas dele.
        const MC = maplibregl.MercatorCoordinate;
        const o = MC.fromLngLat(map.getCenter(), -elevCentro);
        const P = matrix;
        const M = new Float32Array(16);
        for (let i = 0; i < 12; i++) M[i] = P[i];
        for (let i = 0; i < 4; i++)
          M[12 + i] = P[i] * o.x + P[4 + i] * o.y + P[8 + i] * o.z + P[12 + i];

        const b = map.getBearing() * RAD;
        const rx = Math.cos(b);
        const ry = Math.sin(b); // Mercator: x para leste, y para sul

        g.useProgram(prog);
        g.uniformMatrix4fv(uM, false, M);
        g.uniform1i(uTex, 0);
        g.activeTexture(g.TEXTURE0);
        g.enable(g.DEPTH_TEST);
        g.depthFunc(g.LEQUAL);
        g.depthMask(true);
        g.disable(g.CULL_FACE);
        g.enable(g.BLEND);
        g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
        g.bindBuffer(g.ARRAY_BUFFER, buf);
        g.enableVertexAttribArray(aPos);
        g.enableVertexAttribArray(aUv);
        g.vertexAttribPointer(aPos, 3, g.FLOAT, false, 20, 0);
        g.vertexAttribPointer(aUv, 2, g.FLOAT, false, 20, 12);

        // 1.º: geometria, distância e transparência de cada painel.
        const ndc = (x, y, z) => {
          const w = M[3] * x + M[7] * y + M[11] * z + M[15];
          if (w <= 1e-9) return null;
          return [
            (M[0] * x + M[4] * y + M[8] * z + M[12]) / w,
            (M[1] * x + M[5] * y + M[9] * z + M[13]) / w,
          ];
        };
        const itens = [];
        for (const p of paineis.values()) {
          if (!p.alto) continue;
          const d = olho ? distM(olho, p) : Infinity;
          const alfa = Math.min(1, Math.max(0, (d - PERTO_M) / PERTO_FADE_M));
          if (alfa <= 0.01) continue;
          const s = Math.min(
            ESCALA_MAX,
            Math.pow(Math.max(1, d / ESCALA_DESDE_M), ESCALA_EXPOENTE),
          );
          const c = MC.fromLngLat([p.lng, p.lat], 0);
          const u = c.meterInMercatorCoordinateUnits();
          const x = c.x - o.x;
          const y = c.y - o.y;
          const hw = (PAINEL_W / 2) * u * s;
          const z0 = PAINEL_BASE * u * s;
          const z1 = z0 + PAINEL_W * (p.alto / TEX_W) * u * s;
          const g4 = {
            ax: x - rx * hw,
            ay: y - ry * hw,
            bx: x + rx * hw,
            by: y + ry * hw,
            x,
            y,
            pw: (POSTE_W / 2) * u * s,
            z0,
            z1,
          };
          // Retângulo no ecrã (NDC); null se parte estiver atrás da câmara.
          const cantos = [
            ndc(g4.ax, g4.ay, z1),
            ndc(g4.bx, g4.by, z1),
            ndc(g4.ax, g4.ay, z0),
            ndc(g4.bx, g4.by, z0),
          ];
          let ret = null;
          if (cantos.every(Boolean)) {
            ret = {
              x0: Math.min(...cantos.map((q) => q[0])),
              x1: Math.max(...cantos.map((q) => q[0])),
              y0: Math.min(...cantos.map((q) => q[1])),
              y1: Math.max(...cantos.map((q) => q[1])),
            };
            // Fora do ecrã: nem conta para as colisões.
            if (ret.x1 < -1 || ret.x0 > 1 || ret.y1 < -1 || ret.y0 > 1)
              continue;
          }
          itens.push({ p, d, alfa, g4, ret });
        }

        // 2.º: colisões, do mais perto para o mais longe. Um painel que tapa
        // um mais perto (já aceite) não se desenha.
        itens.sort((a, b) => a.d - b.d);
        const aceites = [];
        const desenhar = [];
        for (const it of itens) {
          const r = it.ret;
          if (r) {
            const choca = aceites.some(
              (q) =>
                r.x0 < q.x1 + FOLGA_NDC &&
                r.x1 > q.x0 - FOLGA_NDC &&
                r.y0 < q.y1 + FOLGA_NDC &&
                r.y1 > q.y0 - FOLGA_NDC,
            );
            if (choca) continue;
            // Um painel quase transparente não tapa os outros.
            if (it.alfa > 0.5) aceites.push(r);
          }
          desenhar.push(it);
        }

        // 3.º: desenho, do mais longe para o mais perto (a transparência dos
        // que desvanecem fica certa).
        const dados = new Float32Array(12 * 5);
        for (let i = desenhar.length - 1; i >= 0; i--) {
          const { p, alfa, g4 } = desenhar[i];
          if (!p.tex || p.sujo) {
            if (!p.tex) p.tex = g.createTexture();
            g.bindTexture(g.TEXTURE_2D, p.tex);
            g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            g.texImage2D(
              g.TEXTURE_2D,
              0,
              g.RGBA,
              g.RGBA,
              g.UNSIGNED_BYTE,
              p.canvas,
            );
            g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
            p.sujo = false;
          } else {
            g.bindTexture(g.TEXTURE_2D, p.tex);
          }
          g.uniform1f(uAlfa, alfa);

          // O poste usa o filete de baixo da textura.
          const pu = 0.5;
          const pv = 1 - 4 / p.alto;
          let k = 0;
          const v = (vx, vy, vz, tu, tv) => {
            dados[k++] = vx;
            dados[k++] = vy;
            dados[k++] = vz;
            dados[k++] = tu;
            dados[k++] = tv;
          };
          const { ax, ay, bx, by, x, y, pw, z0, z1 } = g4;
          // painel (dois triângulos); a textura de pé: v = 0 em cima
          v(ax, ay, z1, 0, 0);
          v(bx, by, z1, 1, 0);
          v(ax, ay, z0, 0, 1);
          v(bx, by, z1, 1, 0);
          v(bx, by, z0, 1, 1);
          v(ax, ay, z0, 0, 1);
          // poste, do chão à base do painel
          const cx = x - rx * pw;
          const cy = y - ry * pw;
          const dx = x + rx * pw;
          const dy = y + ry * pw;
          v(cx, cy, z0, pu, pv);
          v(dx, dy, z0, pu, pv);
          v(cx, cy, 0, pu, pv);
          v(dx, dy, z0, pu, pv);
          v(dx, dy, 0, pu, pv);
          v(cx, cy, 0, pu, pv);
          g.bufferData(g.ARRAY_BUFFER, dados, g.DYNAMIC_DRAW);
          g.drawArrays(g.TRIANGLES, 0, 12);
        }

        // 4.º: os outros comboios (ícones de pé), do mais longe para o mais
        // perto, por cima de tudo, como no mapa 2D: vê-se onde estão mesmo
        // atrás de prédios ou dentro da ponte (é para ver os cruzamentos).
        const R = window.MapaRender;
        const marcas = R && R.getMarkers ? R.getMarkers() : null;
        if (!marcas || !olho) return;
        const lista = [];
        for (const [id, info] of comboios) {
          const e = marcas.get(id);
          if (!e || !e.marker) continue;
          let ll = null;
          try {
            ll = e.marker.getLngLat();
          } catch (_) {}
          if (!ll || !isFinite(ll.lng) || !isFinite(ll.lat)) continue;
          // na ponte, no meio do tabuleiro e à altura da via (como a câmara)
          const via = viaEm(ll);
          if (via)
            ll = {
              lng: ll.lng + via.dx / (111320 * Math.cos(ll.lat * RAD)),
              lat: ll.lat + via.dy / 110540,
            };
          const d = distM(olho, ll);
          if (d > COMBOIO_ATE_M) continue;
          const alfa = Math.min(
            1,
            Math.max(0, (d - COMBOIO_PERTO_M) / COMBOIO_PERTO_M),
          );
          if (alfa <= 0.01) continue;
          lista.push({ ll, d, alfa, info, h: via ? via.h : 0 });
        }
        lista.sort((a, b) => b.d - a.d);
        if (lista.length) g.disable(g.DEPTH_TEST);
        for (const { ll, d, alfa, info, h } of lista) {
          const tx = texturaComboio(g, info.cor);
          if (!tx) continue;
          g.bindTexture(g.TEXTURE_2D, tx);
          g.uniform1f(uAlfa, alfa);
          const s = Math.min(
            ESCALA_MAX,
            Math.pow(Math.max(1, d / ESCALA_DESDE_M), ESCALA_EXPOENTE),
          );
          const c = MC.fromLngLat([ll.lng, ll.lat], 0);
          const u = c.meterInMercatorCoordinateUnits();
          const x = c.x - o.x;
          const y = c.y - o.y;
          const hw = (COMBOIO_M / 2) * u * s;
          const z0 = (h + COMBOIO_BASE_M) * u;
          const z1 = z0 + COMBOIO_M * u * s;
          let k = 0;
          const v = (vx, vy, vz, tu, tv) => {
            dados[k++] = vx;
            dados[k++] = vy;
            dados[k++] = vz;
            dados[k++] = tu;
            dados[k++] = tv;
          };
          const ax = x - rx * hw;
          const ay = y - ry * hw;
          const bx = x + rx * hw;
          const by = y + ry * hw;
          v(ax, ay, z1, 0, 0);
          v(bx, by, z1, 1, 0);
          v(ax, ay, z0, 0, 1);
          v(bx, by, z1, 1, 0);
          v(bx, by, z0, 1, 1);
          v(ax, ay, z0, 0, 1);
          g.bufferData(g.ARRAY_BUFFER, dados, g.DYNAMIC_DRAW);
          g.drawArrays(g.TRIANGLES, 0, 6);
        }
      },
    };
  }

  // ─── OUTROS COMBOIOS ─────────────────────────────────────────────────
  // Os comboios do mapa (menos o seguido) e a cor do anel de cada um (a do
  // estado, a mesma do mapa 2D). Refeito de meio em meio segundo.
  function atualizarComboios() {
    const R = window.MapaRender;
    const marcas = R && R.getMarkers ? R.getMarkers() : null;
    const antes = new Map(comboios);
    comboios.clear();
    if (!marcas) return;
    let mudou = false;
    for (const [id, e] of marcas) {
      if (String(id) === String(seguido) || !e || !e.el) continue;
      const anel = e.el.querySelector(".train-ring");
      let cor = "#10b981";
      if (anel) {
        const c = getComputedStyle(anel).borderTopColor;
        if (c) cor = c;
      }
      const a = antes.get(id);
      if ((a && a.cor) !== cor) mudou = true;
      comboios.set(id, { cor, em: a && a.em });
    }
    if (mudou || comboios.size !== antes.size) map.triggerRepaint();
  }

  // Textura do ícone, uma por cor de anel (e tema). A frente do comboio é a
  // mesma imagem do marcador 2D.
  const texComboio = new Map(); // "cor|tema" -> { canvas, tex }
  let imgFrente = null;
  function texturaComboio(g, cor) {
    if (!imgFrente) {
      imgFrente = new Image();
      imgFrente.onload = () => {
        for (const t of texComboio.values()) t.sujo = true;
        if (map) map.triggerRepaint();
      };
      imgFrente.src = COMBOIO_FRENTE;
    }
    const esc = escuro();
    const chave = cor + "|" + (esc ? "e" : "c");
    let t = texComboio.get(chave);
    if (!t) {
      t = { canvas: document.createElement("canvas"), tex: null, sujo: true };
      t.canvas.width = t.canvas.height = COMBOIO_TEX;
      texComboio.set(chave, t);
    }
    if (t.sujo || !t.tex) {
      const N = COMBOIO_TEX;
      const ctx = t.canvas.getContext("2d");
      ctx.clearRect(0, 0, N, N);
      const r = N / 2 - 6;
      ctx.beginPath();
      ctx.arc(N / 2, N / 2, r + 4, 0, Math.PI * 2);
      ctx.fillStyle = esc ? "rgba(9,9,11,0.85)" : "rgba(255,255,255,0.9)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(N / 2, N / 2, r - 3, 0, Math.PI * 2);
      ctx.fillStyle = esc ? "#09090b" : "#ffffff";
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = cor;
      ctx.stroke();
      if (imgFrente.complete && imgFrente.naturalWidth) {
        const L = r * 1.25;
        ctx.save();
        ctx.beginPath();
        ctx.arc(N / 2, N / 2, r - 7, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(imgFrente, N / 2 - L / 2, N / 2 - L / 2, L, L);
        ctx.restore();
      }
      if (!t.tex) t.tex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t.tex);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, t.canvas);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      t.sujo = false;
    }
    return t.tex;
  }

  // ─── PONTE 25 DE ABRIL ───────────────────────────────────────────────
  // Modelos 3D da ponte (SketchUp, 3D Warehouse; convertidos com o OpenSKP),
  // já limpos: sem o terreno e as imagens do Google Earth que traziam, com
  // as cores da LiveTagus e as coordenadas em metros (leste, norte, cima) a
  // partir do centro do pilar norte. A posição vem das coordenadas dos
  // pilares do Instituto Hidrográfico (~1 m); o eixo fica a menos de 5 m da
  // linha da Fertagus. Só se descarregam ao entrar na vista.
  //  - detalhe (~610 KB): a via passa DENTRO da ponte,
  //    entre o tabuleiro de baixo e a estrada; a caixa fechada do modelo foi
  //    trocada por uma treliça aberta (vê-se o rio lá de dentro); no
  //    viaduto norte vai no tabuleiro de baixo, debaixo da estrada;
  //  - simples (~490 KB): treliça fechada; a câmara vai por cima da
  //    estrada. Usa-se com a poupança de dados ligada (Save-Data) ou se o
  //    detalhado falhar.
  //   extras.lt.origem       [lng, lat] da origem
  //   extras.lt.perfilLinha  [[lng, lat, altura], …]: altura da via ao longo
  //                          da linha (20 em 20 m, rampas suaves até 0)
  // CRÉDITOS: autor dos modelos a confirmar antes de publicar.
  const PONTE_URL = {
    detalhe: "/data/3d/ponte-25-abril-detalhe.glb",
    simples: "/data/3d/ponte-25-abril.glb",
  };
  // Até onde da linha do perfil (m) a altura conta; mais longe é chão.
  const VIA_ATE_M = 40;
  // Sol (leste, norte, cima), para a luz das faces: de sudoeste, alto.
  const SOL = (() => {
    const v = [-0.45, -0.55, 0.7];
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  })();
  let ponte = null;
  let pontePedido = null;

  // GLB mínimo: só POSITION, NORMAL, índices uint32 e a cor do material.
  function lerGlb(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("não é GLB");
    const jl = dv.getUint32(12, true);
    const J = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
    const binIni = 20 + jl + 8;
    const vista = (i, Tipo) => {
      const a = J.accessors[i];
      const bv = J.bufferViews[a.bufferView];
      const n = { SCALAR: 1, VEC3: 3 }[a.type];
      return new Tipo(
        buf,
        binIni + (bv.byteOffset || 0) + (a.byteOffset || 0),
        a.count * n,
      );
    };
    const partes = J.meshes[0].primitives.map((p) => {
      const m = J.materials[p.material] || {};
      const hex = (m.extras && m.extras.srgb) || "#999999";
      return {
        pos: vista(p.attributes.POSITION, Float32Array),
        nor: vista(p.attributes.NORMAL, Float32Array),
        idx: vista(p.indices, Uint32Array),
        cor: [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255),
        // As faces de trás do SketchUp (cor escura) estão no mesmo plano que
        // as da frente: desenham-se um pouco "atrás", sem cintilar.
        tras: !!(m.extras && m.extras.tras),
      };
    });
    const lt = J.asset.extras.lt;
    const lat0 = lt.origem[1] * RAD;
    // metros por grau na latitude da ponte
    const mLat =
      111132.954 - 559.822 * Math.cos(2 * lat0) + 1.175 * Math.cos(4 * lat0);
    const mLng = 111412.84 * Math.cos(lat0) - 93.5 * Math.cos(3 * lat0);
    const via = (lt.perfilLinha || []).map(([lng, lat, h]) => ({
      x: (lng - lt.origem[0]) * mLng,
      y: (lat - lt.origem[1]) * mLat,
      h,
    }));
    const xs = via.map((p) => p.x);
    const ys = via.map((p) => p.y);
    // Os limites do modelo (metros a partir da origem), para saber se aparece.
    const lim = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const { pos } of partes)
      for (let i = 0; i < pos.length; i++) {
        const k = i % 3;
        if (pos[i] < lim[k]) lim[k] = pos[i];
        if (pos[i] > lim[k + 3]) lim[k + 3] = pos[i];
      }
    return {
      partes,
      lim,
      origem: lt.origem,
      via,
      caixa: via.length
        ? [
            Math.min(...xs) - VIA_ATE_M,
            Math.min(...ys) - VIA_ATE_M,
            Math.max(...xs) + VIA_ATE_M,
            Math.max(...ys) + VIA_ATE_M,
          ]
        : null,
      mLat,
      mLng,
    };
  }

  // Poupança de dados do telemóvel (Save-Data): a ponte simples.
  function poupaDados() {
    try {
      const c = navigator.connection;
      return !!(c && c.saveData);
    } catch (_) {
      return false;
    }
  }
  function poupar() {
    return (
      document.documentElement.classList.contains("lt-leve") ||
      (!!bateria && !bateria.charging && bateria.level <= BATERIA_BAIXA) ||
      poupaDados()
    );
  }

  // A simples só se descarrega mais depressa: tem mais triângulos do que a
  // detalhada, por isso não serve para poupar bateria.
  function carregarPonte() {
    if (pontePedido) return pontePedido;
    const pedir = (qual) =>
      fetch(PONTE_URL[qual])
        .then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.arrayBuffer();
        })
        .then((buf) => {
          ponte = lerGlb(buf);
          ponte.qual = qual;
          if (seguido) garantirCamadas();
        });
    const primeira = poupaDados() ? "simples" : "detalhe";
    pontePedido = pedir(primeira)
      .catch((e) => {
        if (primeira === "simples") throw e;
        console.warn("[Mapa3D] ponte detalhada:", e.message);
        return pedir("simples");
      })
      .catch((e) => {
        pontePedido = null; // tenta outra vez na próxima vista
        console.warn("[Mapa3D] ponte:", e.message);
      });
    return pontePedido;
  }

  // A via neste ponto: o ponto do perfil mais perto, se estiver a menos de
  // VIA_ATE_M: { h: altura, dx, dy: metros até ao meio do tabuleiro, rumo
  // do perfil ali }. Fora
  // dele, null (chão: o mapa não tem relevo). O perfil vai pelo meio do
  // tabuleiro do modelo, que no viaduto norte se afasta da linha do mapa.
  function viaEm(ll) {
    if (!ponte || !ponte.caixa) return null;
    const x = (ll.lng - ponte.origem[0]) * ponte.mLng;
    const y = (ll.lat - ponte.origem[1]) * ponte.mLat;
    const C = ponte.caixa;
    if (x < C[0] || y < C[1] || x > C[2] || y > C[3]) return 0;
    const V = ponte.via;
    let melhor = VIA_ATE_M * VIA_ATE_M;
    let r = null;
    for (let i = 1; i < V.length; i++) {
      const a = V[i - 1];
      const b = V[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L2 = dx * dx + dy * dy || 1;
      const k = Math.max(
        0,
        Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2),
      );
      const px = a.x + dx * k - x;
      const py = a.y + dy * k - y;
      const d2 = px * px + py * py;
      if (d2 < melhor) {
        melhor = d2;
        // rumo do troço (0–360, de a para b): a câmara segue o tabuleiro
        const rumoAB = (Math.atan2(dx, dy) / RAD + 360) % 360;
        r = { h: a.h + (b.h - a.h) * k, dx: px, dy: py, rumo: rumoAB };
      }
    }
    return r;
  }

  // A ponte pode aparecer? Não, se estiver para lá do que o MapLibre desenha
  // (~100× a altura da câmara) ou toda fora do ecrã (os 8 cantos dos limites
  // do mesmo lado de fora). São 12 500 triângulos a menos fora do Tejo.
  function ponteAVista(M) {
    const L = ponte.lim;
    if (olho) {
      const x = (olho.lng - ponte.origem[0]) * ponte.mLng;
      const y = (olho.lat - ponte.origem[1]) * ponte.mLat;
      const dx = Math.max(L[0] - x, 0, x - L[3]);
      const dy = Math.max(L[1] - y, 0, y - L[4]);
      if (Math.hypot(dx, dy) > 120 * (OLHO_M + (alturaSuave || 0) + chao))
        return false;
    }
    const fora = [0, 0, 0, 0];
    for (let i = 0; i < 8; i++) {
      const x = L[i & 1 ? 3 : 0];
      const y = L[i & 2 ? 4 : 1];
      const z = L[i & 4 ? 5 : 2];
      const w = M[3] * x + M[7] * y + M[11] * z + M[15];
      const cx = M[0] * x + M[4] * y + M[8] * z + M[12];
      const cy = M[1] * x + M[5] * y + M[9] * z + M[13];
      if (cx < -w) fora[0]++;
      if (cx > w) fora[1]++;
      if (cy < -w) fora[2]++;
      if (cy > w) fora[3]++;
    }
    return !fora.includes(8);
  }

  function camadaPonte() {
    let prog = null;
    let aPos = -1;
    let aNor = -1;
    let uM = null;
    let uCor = null;
    let uSol = null;
    let bufs = [];

    function shader(g, tipo, src) {
      const s = g.createShader(tipo);
      g.shaderSource(s, src);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS))
        throw new Error(g.getShaderInfoLog(s));
      return s;
    }

    return {
      id: ID_PONTE,
      type: "custom",
      renderingMode: "3d",
      onAdd(_m, g) {
        prog = g.createProgram();
        g.attachShader(
          prog,
          shader(
            g,
            g.VERTEX_SHADER,
            // Luz pelos dois lados da face: o modelo tem faces viradas para
            // os dois lados. Ao longe, encostado ao plano de fundo como os
            // painéis (as torres veem-se de longe).
            "attribute vec3 a_pos; attribute vec3 a_nor; uniform mat4 u_m;" +
              "uniform vec3 u_sol; varying float v_luz;" +
              "void main(){ v_luz = 0.58 + 0.42 * abs(dot(normalize(a_nor), u_sol));" +
              " vec4 p = u_m * vec4(a_pos, 1.0); if (p.w > 0.0) p.z = min(p.z, p.w * 0.99999);" +
              " gl_Position = p; }",
          ),
        );
        g.attachShader(
          prog,
          shader(
            g,
            g.FRAGMENT_SHADER,
            "precision mediump float; uniform vec3 u_cor; varying float v_luz;" +
              "void main(){ gl_FragColor = vec4(u_cor * v_luz, 1.0); }",
          ),
        );
        g.linkProgram(prog);
        if (!g.getProgramParameter(prog, g.LINK_STATUS))
          throw new Error(g.getProgramInfoLog(prog));
        aPos = g.getAttribLocation(prog, "a_pos");
        aNor = g.getAttribLocation(prog, "a_nor");
        uM = g.getUniformLocation(prog, "u_m");
        uCor = g.getUniformLocation(prog, "u_cor");
        uSol = g.getUniformLocation(prog, "u_sol");
        // Os índices são uint32: em WebGL1 precisa da extensão (em WebGL2
        // é de base).
        if (!(
          typeof WebGL2RenderingContext !== "undefined" &&
          g instanceof WebGL2RenderingContext
        ))
          g.getExtension("OES_element_index_uint");
        bufs = ponte.partes.map((p) => {
          const b = {
            pos: g.createBuffer(),
            nor: g.createBuffer(),
            idx: g.createBuffer(),
            n: p.idx.length,
            cor: p.cor,
            tras: p.tras,
          };
          g.bindBuffer(g.ARRAY_BUFFER, b.pos);
          g.bufferData(g.ARRAY_BUFFER, p.pos, g.STATIC_DRAW);
          g.bindBuffer(g.ARRAY_BUFFER, b.nor);
          g.bufferData(g.ARRAY_BUFFER, p.nor, g.STATIC_DRAW);
          g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b.idx);
          g.bufferData(g.ELEMENT_ARRAY_BUFFER, p.idx, g.STATIC_DRAW);
          return b;
        });
      },
      onRemove(_m, g) {
        for (const b of bufs) {
          g.deleteBuffer(b.pos);
          g.deleteBuffer(b.nor);
          g.deleteBuffer(b.idx);
        }
        bufs = [];
        if (prog) g.deleteProgram(prog);
        prog = null;
      },
      render(g, matrix) {
        if (!prog || !bufs.length) return;
        // Metros (leste, norte, cima) → Mercator, relativo ao centro do
        // ecrã (a mesma precisão dos painéis).
        const MC = maplibregl.MercatorCoordinate;
        const o = MC.fromLngLat(map.getCenter(), -elevCentro);
        const m0 = MC.fromLngLat(ponte.origem, 0);
        const s = m0.meterInMercatorCoordinateUnits();
        const dx = m0.x - o.x;
        const dy = m0.y - o.y;
        const P = matrix;
        const M = new Float32Array(16);
        for (let i = 0; i < 4; i++) {
          const ti = P[i] * o.x + P[4 + i] * o.y + P[8 + i] * o.z + P[12 + i];
          M[i] = P[i] * s;
          M[4 + i] = -P[4 + i] * s; // norte = -y em Mercator
          M[8 + i] = P[8 + i] * s;
          M[12 + i] = P[i] * dx + P[4 + i] * dy + ti;
        }
        if (!ponteAVista(M)) return;
        g.useProgram(prog);
        g.uniformMatrix4fv(uM, false, M);
        g.uniform3fv(uSol, SOL);
        g.enable(g.DEPTH_TEST);
        g.depthFunc(g.LEQUAL);
        g.depthMask(true);
        g.disable(g.CULL_FACE);
        g.disable(g.BLEND);
        const k = escuro() ? 0.72 : 1;
        for (const b of bufs) {
          if (b.tras) {
            g.enable(g.POLYGON_OFFSET_FILL);
            g.polygonOffset(2, 2);
          } else g.disable(g.POLYGON_OFFSET_FILL);
          g.uniform3f(uCor, b.cor[0] * k, b.cor[1] * k, b.cor[2] * k);
          g.bindBuffer(g.ARRAY_BUFFER, b.pos);
          g.enableVertexAttribArray(aPos);
          g.vertexAttribPointer(aPos, 3, g.FLOAT, false, 0, 0);
          g.bindBuffer(g.ARRAY_BUFFER, b.nor);
          g.enableVertexAttribArray(aNor);
          g.vertexAttribPointer(aNor, 3, g.FLOAT, false, 0, 0);
          g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b.idx);
          g.drawElements(g.TRIANGLES, b.n, g.UNSIGNED_INT, 0);
        }
        g.disable(g.POLYGON_OFFSET_FILL);
      },
    };
  }

  // ─── ENTRAR E SAIR ───────────────────────────────────────────────────
  function entrar(id) {
    seguido = id;
    rumo = null;
    mantido = false;
    alturaSuave = null;
    tAltura = 0;
    verPoupanca();
    // Antes de guardar a partida: mudar a resolução pára a câmara onde vai.
    aplicarQualidade();
    partida = {
      center: map.getCenter(),
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      padding: Object.assign(
        { top: 0, bottom: 0, left: 0, right: 0 },
        map.getPadding(),
      ),
    };
    inicio = performance.now();
    voltas = 0;
    quietos = 0;
    document.documentElement.classList.add(CLASSE_HTML);
    medirMini();

    if (maxZoomAntes === null) maxZoomAntes = map.getMaxZoom();
    if (maxPitchAntes === null) maxPitchAntes = map.getMaxPitch();
    map.setMaxZoom(ZOOM_MAX_3D);
    map.setMaxPitch(PITCH);
    mostrarNota(true);
    avisar();
    alargarVista();
    reporOlhar();
    ligarOlhar();
    const R = window.MapaRender;
    if (R && R.usarRelogio3d) R.usarRelogio3d(true);

    // O seguir do mapa-render continua a chamar jumpTo a cada frame: a
    // câmara agora é nossa, esses ficam sem efeito até sairmos.
    if (!jumpOriginal) {
      jumpOriginal = map.jumpTo;
      map.jumpTo = function (opts, dados) {
        if (aNossa || !seguido) return jumpOriginal.call(map, opts, dados);
        return map;
      };
    }

    // As ligações vêm do ficheiro de ligações (e do módulo dos horários,
    // que carrega a pedido): quando chegarem, os painéis redesenham-se.
    if (!ligacoesProntas && window.MapaLigacoes && window.MapaLigacoes.load) {
      window.MapaLigacoes.load()
        .then(() => {
          ligacoesProntas = true;
          if (seguido) atualizarPaineis();
        })
        .catch(() => {});
    }

    atualizarPaineis();
    garantirCamadas();
    carregarPonte();
    // As fontes do canvas podem chegar depois do primeiro desenho.
    if (document.fonts && document.fonts.load) {
      Promise.all([
        document.fonts.load('800 62px "Inter"'),
        document.fonts.load('700 66px "JetBrains Mono"', "0123456789:"),
      ])
        .then(() => {
          for (const p of paineis.values()) p.assin = "";
          atualizarPaineis();
        })
        .catch(() => {});
    }
    agendar(0);
  }

  function sair() {
    seguido = null;
    pararRelogio();
    if (jumpOriginal) {
      map.jumpTo = jumpOriginal;
      jumpOriginal = null;
    }
    document.documentElement.classList.remove(CLASSE_HTML);
    document.documentElement.style.removeProperty("--lt3d-mini");
    mostrarNota(false);
    tirarCamadas();
    reporVista();
    // Antes de a câmara do seguir voltar: isto pára as animações do mapa.
    if (pxAntes !== null && Math.abs(map.getPixelRatio() - pxAntes) > 0.01)
      map.setPixelRatio(pxAntes);
    pxAntes = null;
    desligarOlhar();
    olho = null;
    comboios.clear();
    for (const p of paineis.values()) if (p.tex) texturasALargar.push(p.tex);
    paineis.clear();

    // Ainda a seguir (desligou-se só o 3D): volta a câmara do seguir.
    // Sem seguir, o mapa-render já está a enquadrar o percurso, a plano.
    const R = window.MapaRender;
    if (R && R.usarRelogio3d) R.usarRelogio3d(false);
    if (R && R.retomarSeguir) R.retomarSeguir();

    // Os limites de antes, sem cortar essas animações: espera que acabem.
    const maxZoom = maxZoomAntes === null ? 17 : maxZoomAntes;
    const maxPitch = maxPitchAntes === null ? 60 : maxPitchAntes;
    const repor = () => {
      if (seguido) return; // entrou outra vez entretanto
      if (map.isMoving()) {
        map.once("moveend", repor);
        return;
      }
      if (map.getPitch() > maxPitch + 0.5 || map.getZoom() > maxZoom + 0.01) {
        map.easeTo({
          pitch: Math.min(map.getPitch(), maxPitch),
          zoom: Math.min(map.getZoom(), maxZoom - 0.5),
          duration: 700,
        });
        map.once("moveend", repor);
        return;
      }
      map.setMaxPitch(maxPitch);
      map.setMaxZoom(maxZoom);
      maxZoomAntes = null;
      maxPitchAntes = null;
    };
    repor();
    avisar();
  }

  // O botão 3D dos detalhes acompanha o estado (detalhes-comboio.js).
  function avisar() {
    try {
      window.dispatchEvent(
        new CustomEvent("lt:3d", { detail: { ativo: !!seguido } }),
      );
    } catch (_) {}
  }

  // Nota da bateria: pequena, ao lado, enquanto a vista estiver ligada.
  let nota = null;
  function mostrarNota(sim) {
    if (!sim) {
      if (nota) nota.remove();
      nota = null;
      return;
    }
    if (nota) nota.remove();
    nota = document.createElement("div");
    nota.className = "lt3d-nota";
    nota.setAttribute("role", "note");
    nota.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="7" width="16" height="10" rx="2"/><path d="M22 11v2"/><path d="M6 11v2"/></svg>' +
      `<span>${poupanca ? "3D em poupança de bateria" : "A vista 3D gasta mais bateria"}</span>`;
    document.body.appendChild(nota);
  }

  // Liga ou desliga a vista para o comboio `id` (botão 3D). Só se liga a um
  // comboio seguido; devolve se ficou ligada.
  function alternar(id) {
    if (!map) return false;
    if (seguido) {
      pedido = null;
      sair();
      return false;
    }
    if (!id || String(idSeguido()) !== String(id)) return false;
    pedido = id;
    entrar(id);
    return true;
  }

  // ─── VIGIA ───────────────────────────────────────────────────────────
  function idSeguido() {
    const R = window.MapaRender;
    if (!R || !R.getMarkers || !R.isFollowModeActive) return null;
    for (const id of R.getMarkers().keys())
      if (R.isFollowModeActive(id)) return id;
    return null;
  }

  let voltas = 0;
  function vigiar() {
    if (!map || document.hidden) return;
    // Só entra se o utilizador a pediu para este comboio (botão 3D) e ele
    // continua a ser seguido (ex.: ao recolher o painel, ver "mantido").
    const id = idSeguido();
    if (id && id !== seguido && pedido && String(pedido) === String(id)) {
      if (seguido) sair();
      entrar(id);
    }
    // Sem seguir ativo a saída é decidida no frame (ver "mantido").
    if (seguido) {
      atualizarPaineis();
      filtrarParagens(false);
      // Estes leem estilos e medidas da página: de 2 em 2 segundos chega.
      if (!(voltas++ % 4)) {
        atualizarComboios();
        medirMini();
        if (verPoupanca()) {
          aplicarQualidade();
          mostrarNota(true);
        }
      }
    }
  }

  // Estado do painel de detalhes, se estiver aberto com o comboio seguido.
  function estadoDoPainel() {
    const D = window.MapaDetails;
    if (!D || !D.isOpen || !D.isOpen()) return null;
    if (String(D.getCurrentId()) !== String(seguido)) return null;
    const p = document.getElementById("details-panel");
    return p ? p.dataset.state : null;
  }

  // Altura do painel do comboio em mini, na vista do condutor: a pega e o
  // cabeçalho (o texto pode mudar de linhas, por isso mede-se a cada volta).
  function medirMini() {
    const p = document.getElementById("details-panel");
    if (!p) return;
    const pega = p.querySelector(".dp-handle");
    const cab = p.querySelector(".dp-header");
    if (!cab) return;
    const cs = getComputedStyle(p);
    const h = Math.ceil(
      (pega ? pega.getBoundingClientRect().height : 0) +
        cab.getBoundingClientRect().height +
        (parseFloat(cs.borderTopWidth) || 0) +
        (parseFloat(cs.borderBottomWidth) || 0) +
        8,
    );
    if (h > 40)
      document.documentElement.style.setProperty("--lt3d-mini", h + "px");
  }

  function iniciar(m) {
    map = m;
    // Troca de tema: o setStyle leva as camadas (os edifícios são da fonte do
    // basemap e a camada custom não passa no transformStyle). Repõem-se.
    map.on("styledata", () => {
      if (seguido) garantirCamadas();
    });
    window.addEventListener("lt:theme", () => {
      if (!seguido) return;
      for (const p of paineis.values()) p.assin = "";
      atualizarPaineis();
      garantirCamadas();
    });
    setInterval(vigiar, 500);
  }

  // Na vista do condutor: sem os cartões 2D do percurso (os painéis 3D fazem
  // esse papel) e sem os comboios em HTML. Estes são planos deitados no mapa
  // com tamanhos pensados até ao zoom 17: a 85° e zoom ~19,5 viravam formas
  // enormes no céu. Os outros comboios desenham-se na camada dos painéis
  // (ver OUTROS COMBOIOS).
  //
  // E o painel do comboio (detalhes-comboio.js), no telemóvel e em mini,
  // fica só com o cabeçalho (destino, hora, origem e os botões): a ocupação
  // e o atraso deixam de caber, e o atraso já está no painel da próxima
  // estação. Arrastar para cima continua a abrir os detalhes. A altura é a
  // medida do cabeçalho (--lt3d-mini, ver medirMini); enquanto o
  // detalhes-comboio anima ou arrasta, a altura dele (inline) manda.
  const css = document.createElement("style");
  css.textContent = `
    html.${CLASSE_HTML} .maplibregl-marker:has(> .rsc-pill) { display: none !important; }
    html.${CLASSE_HTML} .train-marker { display: none !important; }
    /* O vidro desfocado por cima do mapa era refeito a cada imagem. */
    html.${CLASSE_HTML} body *, html.${CLASSE_HTML} body *::before, html.${CLASSE_HTML} body *::after {
      -webkit-backdrop-filter: none !important; backdrop-filter: none !important;
    }
    html.${CLASSE_HTML} body #details-panel { --lt-glass: rgba(250,250,251,.97); }
    html.dark.${CLASSE_HTML} body #details-panel { --lt-glass: rgba(20,20,24,.97); }
    .lt3d-nota {
      position: fixed; z-index: 20; left: 12px;
      top: calc(env(safe-area-inset-top, 0px) + 74px);
      display: inline-flex; align-items: center; gap: 6px;
      padding: 5px 10px; border-radius: 9999px;
      font: 500 10px/1.2 Inter, system-ui, sans-serif; letter-spacing: .02em;
      color: #52525b; background: rgba(255,255,255,.82);
      border: 1px solid rgba(228,228,231,.6);
      -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
      pointer-events: none; animation: lt3dNota .4s ease both;
    }
    html.dark .lt3d-nota {
      color: #a1a1aa; background: rgba(9,9,11,.8); border-color: rgba(255,255,255,.08);
    }
    @keyframes lt3dNota { from { opacity: 0; transform: translateY(-4px); } }
    @media (max-width: 767.98px) {
      html.${CLASSE_HTML} #details-panel[data-state="mini"]:not([style*="height"]) {
        height: var(--lt3d-mini, 150px) !important;
      }
      html.${CLASSE_HTML} #details-panel[data-state="mini"] .dp-mini-content,
      html.${CLASSE_HTML} #details-panel[data-state="mini"] .dp-toggle-wrap {
        display: none !important;
      }
      html.${CLASSE_HTML} #details-panel[data-state="mini"] .dp-header {
        border-bottom-width: 0;
      }
    }
  `;
  document.head.appendChild(css);

  if (window.MapaRender && window.MapaRender.quandoMapa)
    window.MapaRender.quandoMapa(iniciar);

  window.Mapa3D = {
    ativo: () => !!seguido,
    ligadoEm: (id) => !!seguido && String(seguido) === String(id),
    alternar,
    // Para ver na consola: nível, poupança e resolução em uso.
    qualidade: () => ({ nivel, poupanca, px: map && map.getPixelRatio() }),
    sair: () => {
      pedido = null;
      if (seguido) sair();
    },
  };
})();
