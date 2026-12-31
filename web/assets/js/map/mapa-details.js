/**
 * mapa-details.js
 * Painel de detalhes de um comboio no MAPA, em bottom sheet com 2 estados:
 *   • "mini"      — mostra dados essenciais
 *   • "expanded"  — mostra também a timeline das estações
 *
 * O painel em si vive em detalhes-comboio.js (módulo partilhado por todas as
 * páginas). Aqui fica só a ligação ao mapa: posição real/estimada, seguir o
 * comboio, foco do percurso e ligações intermodais que abrem os painéis do
 * Metro, MTS, CP e Carris. A API pública (window.MapaDetails) mantém-se.
 *
 * Inclusão: <script src="/assets/js/shared/detalhes-comboio.js" defer></script> ANTES deste.
 */

(function () {
  "use strict";

  if (!window.DetalhesComboio) {
    console.error("[MapaDetails] detalhes-comboio.js não carregado");
    return;
  }

  const R = () => window.MapaRender;

  // ─── LIGAÇÕES INTERMODAIS (partilhadas) ─────────────────────────────
  // As ligações de uma estação da Fertagus a Metro, MTS, CP e Carris. Usadas
  // pelo percurso de um comboio (aqui) e pelo cabeçalho do painel de uma
  // estação (mapa-station.js): a mesma lista e o mesmo comportamento.
  //   load()        → Promise, quando o ficheiro de ligações estiver pronto
  //   list(nome)    → [{ op, name, stopId?, key? }] (Carris = um alvo só)
  //   open(alvo)    → abre o painel desse operador (alvo.fromTime opcional)
  window.MapaLigacoes = {
    load: () => {
      const G = window.GtfsHorarios;
      return G && typeof G.loadLigacoes === "function"
        ? G.loadLigacoes()
        : Promise.resolve();
    },
    // Metro, MTS e CP vêm do ficheiro de ligações; a Carris não passa pelo
    // painel dos intermodais: um botão só, que abre todas as paragens da
    // estação de uma vez.
    list: (nomeEstacao) => {
      let alvos = [];
      const G = window.GtfsHorarios;
      if (G && typeof G.interchangesFor === "function") {
        try {
          alvos = G.interchangesFor(nomeEstacao) || [];
        } catch (_) {
          alvos = [];
        }
      }
      const CM = window.MapaCM;
      if (CM && typeof CM.paragensDaEstacao === "function") {
        try {
          if (CM.paragensDaEstacao(nomeEstacao).length) {
            alvos = alvos.concat([{ op: "cm", name: nomeEstacao }]);
          }
        } catch (_) {}
      }
      return alvos;
    },
    // Abre o painel do outro operador, já filtrado pela hora de chegada do
    // comboio àquela estação.
    open: (alvo) => {
      if (alvo.op === "cm") {
        const CM = window.MapaCM;
        if (CM && typeof CM.openEstacao === "function") {
          return CM.openEstacao(alvo.name, alvo);
        }
        return false;
      }
      const G = window.GtfsHorarios;
      if (!G) return false;
      // recenter: o mapa aproxima-se da estação do outro operador, com o
      // desvio do painel. Sem isto o painel abria sobre um mapa que ainda
      // mostrava o comboio, e não se via onde era a ligação.
      const opts = {
        fromTime: alvo.fromTime,
        name: alvo.name,
        recenter: true,
        voltar: alvo.voltar,
        aoFechar: alvo.aoFechar,
      };
      if (alvo.stopId) return G.openStop(alvo.op, alvo.stopId, opts);
      return G.open(
        { name: alvo.name },
        Object.assign({ operator: alvo.op }, opts),
      );
    },
  };

  const painel = window.DetalhesComboio.create({
    panelId: "details-panel",
    backdropId: "details-backdrop",

    stationName: (apiName) => {
      const s = MAPA.resolveStationByApiName(apiName);
      return s ? s.name : apiName;
    },
    statusColors: MAPA.STATUS_COLORS,

    carriages: (train) => ({
      filled: R()._filledCarriages(train),
      fill: R()._carriageFillColor(train),
    }),

    // Localização REAL (r = 1 nas posições v2) vs ESTIMADA (mapa-geo / servidor).
    // Sem marcador no mapa (ex.: programado aberto por link) não há
    // localização nenhuma a mostrar.
    positionSource: (train) => {
      const r = R();
      if (r && r.getMarkers && !r.getMarkers().has(train.id)) return null;
      return r &&
        typeof r.isRealPosition === "function" &&
        r.isRealPosition(train.id)
        ? "real"
        : "estimated";
    },

    follow: {
      isActive: (id) =>
        !!(R() && R().isFollowModeActive && R().isFollowModeActive(id)),
      toggle: (train) => {
        const ligou = R() ? R().toggleFollowMode(train) : false;
        if (ligou) window.LTEvento?.("comboio_seguir", { vista: "2d" });
        return ligou;
      },
    },

    // Vista 3D do condutor (mapa-3d.js): um botão ao lado do seguir, só
    // enquanto se segue. Sem o módulo, não há botão.
    vista3d: {
      disponivel: () => !!window.Mapa3D,
      isActive: (id) => !!(window.Mapa3D && window.Mapa3D.ligadoEm(id)),
      toggle: (train) => {
        const ligou = window.Mapa3D ? window.Mapa3D.alternar(train.id) : false;
        if (ligou) window.LTEvento?.("comboio_seguir", { vista: "3d" });
        return ligou;
      },
    },

    routeFocus: {
      start: (train) => {
        if (R()) R().startRouteFocus(train);
      },
      end: () => {
        if (R()) {
          R().endRouteFocus();
          R().showWholeLine();
        }
      },
      isFocused: () => !!(R() && R().isRouteFocused()),
      // Sem foco (aberto a partir de uma estação): só o trajeto que falta.
      mostrar: (train) => {
        if (R() && R().mostrarTrajeto) R().mostrarTrajeto(train);
      },
      esconder: () => {
        if (R() && R().esconderTrajeto) R().esconderTrajeto();
      },
    },

    // Os marcadores são a fonte mais fresca do comboio.
    getLiveTrain: (id) => {
      if (R() && R().getMarkers) {
        const m = R().getMarkers().get(id);
        if (m && m.train) return m.train;
      }
      return null;
    },

    // O #details-panel é partilhado: fecha os outros painéis antes de abrir.
    beforeOpen: () => {
      if (window.MapaCM && window.MapaCM.isOpen()) window.MapaCM.close();
      if (window.MapaStation && window.MapaStation.isOpen()) {
        window.MapaStation.close({ silent: true });
      }
    },

    ligacoes: window.MapaLigacoes,
  });

  window.MapaDetails = painel;
})();
