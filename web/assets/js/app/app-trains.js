/**
 * app-trains.js
 * Lógica de fetch à API Fertagus e processamento dos dados dos comboios.
 * Depende de: app-config.js
 *
 * CONTRATO DE RETORNO de fetchFertagusNewAPI():
 *   null  → erro de rede / offline  → a UI preserva cartões offline existentes
 *   []    → sem comboios (filtro normal) ou apiIsDown (flag separada)
 *   [...]  → lista de comboios processada com sucesso
 */

// ─── CHANGES MANAGER ────────────────────────────────────────────────────────
// Carrega changes.json e resolve, para a data operacional de hoje, quais
// comboios estão suprimidos e quais sofreram substituição de número.
// Toda a lógica é client-side para contornar falhas/atrasos da API.

const ChangesManager = {
  _cache: null,

  load: async function () {
    if (this._cache !== null) return this._cache;
    try {
      const res = await fetch("/data/json/changes.json?t=" + Date.now());
      if (!res.ok)
        throw new Error("changes.json nao encontrado (" + res.status + ")");
      this._cache = await res.json();
    } catch (e) {
      console.warn("[ChangesManager] Erro a carregar changes.json:", e.message);
      this._cache = { changes: [] };
    }
    return this._cache;
  },

  getActiveChange: async function () {
    const data = await this.load();
    const todayStr = this._todayISO();
    return (
      data.changes.find((c) => {
        const [start, end] = c.targetDates;
        return todayStr >= start && todayStr <= end;
      }) || null
    );
  },

  _todayISO: function () {
    const d = getOperationalDate();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  },
};

// Verifica se a rota é a padrão da Fertagus
function isStandardRoute(origem, destino) {
  if (!origem || !destino) return true; // Fallback de segurança

  // Normaliza os nomes para remover acentos (ex: SETÚBAL -> SETUBAL)
  const org = origem
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const dst = destino
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const isMargem = (val) => val === "COINA" || val === "SETUBAL";
  const isLisboa = (val) => val === "ROMA-AREEIRO";

  if (isLisboa(org) && isMargem(dst)) return true; // Lisboa -> Margem
  if (isMargem(org) && isLisboa(dst)) return true; // Margem -> Lisboa

  return false; // Se fugir disto (ex: Setúbal -> Pragal), é anormal
}

// ────────────────────────────────────────────────────────────────────────────

async function fetchFertagusNewAPI() {
  const currentDB = activeTab === "lisboa" ? DB_LISBOA : DB_MARGEM;
  if (!currentDB) return [];

  // Resolve changes.json ANTES do try/catch da API para que forceSuppressed e
  // replacements estejam sempre definidos, mesmo que o fetch à API falhe.
  const activeChange = await ChangesManager.getActiveChange();
  const forceSuppressed = new Set(
    activeChange ? activeChange.suppressed.map(String) : [],
  );
  const replacements = activeChange ? activeChange.replacements : {};

  try {
    // API v2: só o sentido do separador ativo (a lista só mostra um).
    const dirV2 = window.LTApi.DIR_V2[activeTab] || "norte";
    const res = await window.LTApi.get(window.LTApi.PATHS.feed(dirV2));

    if (res.status === 503) {
      window.apiIsDown = true;
      return [];
    }

    if (!res.ok) throw new Error("API Middleware Error " + res.status);

    const raw = await res.json();
    // Converte para o formato da v1, que o resto deste ficheiro usa. As horas
    // das estações saltadas vêm do horário base, como no motor.
    const data =
      raw && raw.err
        ? { error: raw.err }
        : window.LTApi.feedToV1(raw, dirV2, {
            findTrip: (id) =>
              [
                ...((DB_LISBOA && DB_LISBOA.trips) || []),
                ...((DB_MARGEM && DB_MARGEM.trips) || []),
              ].find((x) => String(x.id) === String(id)) || null,
          });

    if (data.error === "IP_DOWN") {
      window.apiIsDown = true;
      return [];
    }

    window.apiIsDown = false;

    // [TRAJETO ANORMAL] Mapa de desvios devolvido pelo backend.
    const abnormalRoutes = data.abnormalRoutes || {};

    const futureTrains = data.futureTrains || {};
    // Linha (plataforma) dos programados, por estação.
    const linhasProg = data.linhas || {};
    const apiTrains = Object.values(data).filter((v) => v && v["id-comboio"]);
    const orgInfo = FERTAGUS_STATIONS.find((s) => s.key === fertagusOrigin);
    const dstInfo = FERTAGUS_STATIONS.find((s) => s.key === fertagusDest);
    const now = new Date();

    const allDbTrips = currentDB.trips.filter((trip) => {
      if (!trip[fertagusOrigin] || !trip[fertagusDest]) return false;

      const trainDate = window.parseTimeStr(trip[fertagusOrigin]);
      const destDate = window.parseTimeStr(trip[fertagusDest]);
      if (!trainDate || !destDate || trainDate >= destDate) return false;

      const opDate = new Date(trainDate);
      if (opDate.getHours() < 5) opDate.setDate(opDate.getDate() - 1);
      const trainIsWeekend = isWeekendOrHoliday(opDate);

      const hType = parseInt(trip.horario);
      if (hType === 1) return true;
      if (hType === 0 && !trainIsWeekend) return true;
      if (hType === 2 && trainIsWeekend) return true;
      return false;
    });

    const processed = allDbTrips
      .map((dbTrain) => {
        const scheduledTimeStr = dbTrain[fertagusOrigin];
        const scheduledDate = window.parseTimeStr(scheduledTimeStr);
        const scheduledDestStr = dbTrain[fertagusDest];

        const opDate = new Date(scheduledDate);
        if (opDate.getHours() < 5) opDate.setDate(opDate.getDate() - 1);
        const trainIsSpecialDay = isWeekendOrHoliday(opDate);

        // Se há número provisório, procura na API por ele; exibe o original.
        const lookupId = replacements[String(dbTrain.id)] || String(dbTrain.id);
        const apiTrain = apiTrains.find(
          (t) => String(t["id-comboio"]) === lookupId,
        );

        let originNode = null;
        let destNode = null;
        let finalTrainDest = dstInfo.name;
        let reachesUserDest = true;

        if (apiTrain) {
          originNode = apiTrain.NodesPassagemComboio.find(
            (n) => n.EstacaoID == orgInfo.id,
          );

          const realDestNode = apiTrain.NodesPassagemComboio.find(
            (n) => n.NomeEstacao.toUpperCase() === dstInfo.name.toUpperCase(),
          );

          if (realDestNode) {
            destNode = realDestNode;
          } else if (apiTrain.NodesPassagemComboio.length > 0) {
            reachesUserDest = false; // Não encontra o destino do utilizador

            // O nó de destino passa a ser a última paragem que o comboio efetivamente faz
            destNode =
              apiTrain.NodesPassagemComboio[
                apiTrain.NodesPassagemComboio.length - 1
              ];
            // Atualiza o nome do destino visual para não mentir ao utilizador
            finalTrainDest =
              destNode.NomeEstacao.charAt(0).toUpperCase() +
              destNode.NomeEstacao.slice(1).toLowerCase();
          }
        }

        let mainTime = scheduledTimeStr;
        let secondaryTime = null;
        let status = "Programado";
        let dotStatus = "gray";
        let pulse = false;
        let context = null;
        let isLive = false;
        let isSuppressed = false;
        // Factos do COMBOIO para o painel de detalhes (o status acima é
        // relativo à viagem do utilizador: "Percurso Encurtado" não é
        // "suprimido").
        let suprimidoReal = false;
        let perturbacao = false;
        let hasPassedOrigin = false;
        let originLabel = "FERTAGUS";
        if (dbTrain.setubal) originLabel = "SETUBAL";
        else if (dbTrain.coina) originLabel = "COINA";
        if (apiTrain && apiTrain.Origem) {
          originLabel = apiTrain.Origem.toUpperCase();
        }
        let arrTime = scheduledDestStr;

        // FIX PROVISORIO
        // override local para comboios suprimidos por obras
        const isForceSuppr = forceSuppressed.has(String(dbTrain.id));
        if (isForceSuppr) {
          isSuppressed = true;
          status = "SUPRIMIDO";
          dotStatus = "red";
          pulse = true;
        }

        if (apiTrain && originNode) {
          isLive = apiTrain.Live;
          isSuppressed =
            isSuppressed || apiTrain.SituacaoComboio === "SUPRIMIDO";
          suprimidoReal = isSuppressed;
          hasPassedOrigin = originNode.ComboioPassou;
          if (destNode && destNode.HoraPrevista) {
            arrTime = destNode.HoraPrevista.substring(0, 5);
          }
          const isPerturbacao = /poss.{0,2}vel perturba/i.test(
            apiTrain.SituacaoComboio || "",
          );
          perturbacao = isPerturbacao;

          // NOVO: Validar se o percurso não serve para este utilizador
          const orgIdx = apiTrain.NodesPassagemComboio.findIndex(
            (n) => n.EstacaoID == orgInfo.id,
          );
          const dstIdx = apiTrain.NodesPassagemComboio.findIndex(
            (n) => n.NomeEstacao.toUpperCase() === finalTrainDest.toUpperCase(),
          );

          // Se não chega ao destino final OU se a origem já é a última paragem do comboio
          const isShortenedForUser = !reachesUserDest || orgIdx >= dstIdx;

          if (isShortenedForUser) {
            status = "Percurso Encurtado";
            dotStatus = "red";
            pulse = true;
            isSuppressed = true;
          } else if (isSuppressed) {
            status = "SUPRIMIDO";
            dotStatus = "red";
            pulse = true;
          } else if (isPerturbacao) {
            status = "Possível Perturbação";
            dotStatus = "orange";
            pulse = true;
            isLive = true;
          } else if (apiTrain) {
            // Fonte de verdade: HoraPrevista do no de origem.
            // Atraso = HoraPrevista - HoraProgramada (nunca inferido do texto).
            const progStr = originNode.HoraProgramada;
            const prevStr = originNode.HoraPrevista;

            if (prevStr && prevStr.length >= 5) {
              mainTime = prevStr.substring(0, 5);
            } else {
              mainTime = progStr.substring(0, 5);
            }

            const dProg = window.parseTimeStr(progStr);
            const dPrev = window.parseTimeStr(mainTime);
            const diffMin =
              dProg && dPrev ? Math.round((dPrev - dProg) / 60000) : 0;

            if (diffMin > 0) {
              status =
                "Atraso " +
                diffMin +
                ' min (Estimativa) <br /><span style="text-transform: none;" class="text-[10px] text-left text-zinc-500 dark:text-zinc-400 opacity-60">Atrasos podem ser recuperados.</span>';
              dotStatus = "yellow";
              pulse = true;
              secondaryTime = progStr.substring(0, 5);
              isLive = true;
            } else {
              if (isLive && prevStr) {
                status = "A Horas";
                dotStatus = "green";
                pulse = true;
              } else {
                status = "Programado";
                dotStatus = "green";
                pulse = true;
              }
            }
          }
          if (apiTrain && !isSuppressed) {
            const currentIdx = apiTrain.NodesPassagemComboio.findIndex(
              (n) => !n.ComboioPassou,
            );
            if (currentIdx >= 0) {
              const currNode = apiTrain.NodesPassagemComboio[currentIdx];
              const currName = currNode.NomeEstacao;
              if (hasPassedOrigin) status = "Em " + currName;
              const prevNode =
                currentIdx > 0
                  ? apiTrain.NodesPassagemComboio[currentIdx - 1]
                  : null;
              const nextNode = apiTrain.NodesPassagemComboio[currentIdx + 1]
                ? apiTrain.NodesPassagemComboio[currentIdx + 1]
                : null;
              context = {
                prev: prevNode
                  ? {
                      name: prevNode.NomeEstacao,
                      time: prevNode.HoraReal
                        ? prevNode.HoraReal.substring(0, 5)
                        : "--:--",
                    }
                  : null,
                curr: {
                  name: currName,
                  time: currNode.HoraPrevista
                    ? currNode.HoraPrevista.substring(0, 5)
                    : currNode.HoraProgramada.substring(0, 5),
                },
                next: nextNode
                  ? {
                      name: nextNode.NomeEstacao,
                      time: nextNode.HoraPrevista
                        ? nextNode.HoraPrevista.substring(0, 5)
                        : nextNode.HoraProgramada.substring(0, 5),
                    }
                  : null,
              };
            }
          }
        } else if (
          apiTrain &&
          apiTrain.NodesPassagemComboio.length > 0 &&
          !originNode
        ) {
          // NOVO: O comboio existe e tem paragens, mas não passa na estação onde o utilizador está.
          // Logo, para este utilizador, a viagem foi suprimida/encurtada.
          status = "Percurso Encurtado";
          dotStatus = "red";
          pulse = true;
          isSuppressed = true;
        } else {
          // FutureTrains: para comboios sem dados detalhados na API.
          // Se ja esta em forceSuppressed, ignoramos completamente o estado
          // da API — "Realizado" ou outro valor nao pode desfazer a supressao.
          // Para comboios com número provisório (replacements), o estado no
          // futureTrains está sob o novo ID — usa lookupId em vez do original.
          const fStatus = isForceSuppr
            ? null
            : futureTrains[lookupId] || futureTrains[String(dbTrain.id)];
          if (fStatus) {
            if (fStatus.toUpperCase().includes("SUPRIMIDO")) {
              status = "SUPRIMIDO";
              dotStatus = "red";
              pulse = true;
              isSuppressed = true;
            } else if (/perturbação/i.test(fStatus)) {
              status = "Possível Perturbação";
              dotStatus = "orange";
              pulse = true;
            } else if (/atraso/i.test(fStatus)) {
              const match = fStatus.match(/(\d+)/);
              if (match) {
                const delay = parseInt(match[1]);
                status = "Atraso " + delay + " min";
                dotStatus = "yellow";
                pulse = true;
                mainTime = addMinutes(scheduledTimeStr, delay);
                secondaryTime = scheduledTimeStr;
                isLive = true;
              }
            } else if (/programado/i.test(fStatus) || /hora/i.test(fStatus)) {
              status = "Programado";
              dotStatus = "green";
              pulse = true;
            }
          } else if (!isForceSuppr) {
            // A API respondeu e não tem nada a dizer dele: está programado e
            // confirmado pela IP. Por confirmar vem "Sem Informação" (cinzento).
            dotStatus = "green";
            pulse = true;
          }
        }

        // ── FILTROS DE VISIBILIDADE ──────────────────────────────────────────
        // Suprimidos pela API: removidos assim que a hora agendada passa.
        // Suprimidos pelo changes.json (isForceSuppr): visiveis todo o dia
        // operacional — o utilizador precisa de saber que o comboio foi suprimido.
        if (isSuppressed && !isForceSuppr && scheduledDate < now) return null;
        if (isLive && !isForceSuppr) {
          if (destNode && destNode.ComboioPassou) return null;
        } else if (!isSuppressed) {
          if (scheduledDate < now) return null;
        }

        const effectiveDate = window.parseTimeStr(mainTime);

        // --------------------------------------------------------
        // 1. Extrair as estações saltadas deste comboio
        const abnormalData =
          abnormalRoutes[lookupId] || abnormalRoutes[String(dbTrain.id)];
        const skippedHere =
          apiTrain && apiTrain._isAbnormalRoute
            ? apiTrain._skippedStations || []
            : abnormalData
              ? abnormalData.skipped || []
              : [];

        // 2. Se a origem ou destino PESQUISADOS PELO UTILIZADOR foram saltados, o percurso está encurtado para ele!
        if (
          !isSuppressed &&
          (skippedHere.some((s) => s.key === fertagusOrigin) ||
            skippedHere.some((s) => s.key === fertagusDest))
        ) {
          status = "Percurso Encurtado";
          dotStatus = "red";
          pulse = true;
          isSuppressed = true;
        }

        // 3. --- LÓGICA DE ORIGEM E DESTINO REAIS ---
        let apiTrueOrigin = originLabel;
        let apiTrueDest = finalTrainDest;

        if (
          apiTrain &&
          apiTrain.NodesPassagemComboio &&
          apiTrain.NodesPassagemComboio.length > 0
        ) {
          // Se temos dados live da marcha, confiamos cegamente no primeiro e último nó
          apiTrueOrigin = apiTrain.NodesPassagemComboio[0].NomeEstacao;
          apiTrueDest =
            apiTrain.NodesPassagemComboio[
              apiTrain.NodesPassagemComboio.length - 1
            ].NomeEstacao;
        } else {
          // Se for FutureTrain (sem NodesPassagemComboio), deduzimos cruzando o horário programado com os cortes
          const dirStations =
            activeTab === "lisboa"
              ? FERTAGUS_STATIONS
              : [...FERTAGUS_STATIONS].reverse();
          const validStations = dirStations.filter(
            (s) =>
              dbTrain[s.key] && !skippedHere.some((sk) => sk.key === s.key),
          );

          if (validStations.length > 0) {
            apiTrueOrigin = validStations[0].name;
            apiTrueDest = validStations[validStations.length - 1].name;
          }
        }

        let customIsAbnormal = !isStandardRoute(apiTrueOrigin, apiTrueDest);
        if (skippedHere.length > 0) {
          customIsAbnormal = true;
        }
        // --------------------------------------------------------

        const linhas = linhasProg[lookupId] || null;
        const linha =
          (originNode && originNode.Linha) ||
          (linhas && linhas[String(orgInfo.id)]) ||
          null;

        return {
          id: dbTrain.id,
          num: dbTrain.id,
          op: originLabel,
          time: mainTime,
          secTime: secondaryTime,
          dest: finalTrainDest,
          trueOrigin: apiTrueOrigin,
          trueDest: apiTrueDest,
          isAbnormalRoute: !isSuppressed && customIsAbnormal,
          status: status,
          arr: arrTime,
          dotStatus: dotStatus,
          pulse: pulse,
          isLive: isLive,
          isSuppressed: isSuppressed,
          suprimidoReal: suprimidoReal || isForceSuppr,
          perturbacao: perturbacao,
          carriages: trainIsSpecialDay ? 4 : dbTrain.carruagens,
          occupancy: trainIsSpecialDay ? null : dbTrain.ocupacao,
          context: context,
          isPassed: hasPassedOrigin,
          isEffectiveFuture: !hasPassedOrigin && !isSuppressed,
          rawTime: scheduledDate,
          effectiveDate: effectiveDate,
          linha: linha, // na estação de origem escolhida
          linhas: linhas, // de todas, quando ainda está programado
          fullSchedule: apiTrain ? apiTrain.NodesPassagemComboio : null,
          skippedStations: skippedHere,
          isOffline: false,
        };
      })
      .filter((t) => t !== null);

    // ─── EXTRA TRAINS (descobertos dinamicamente pela API) ────────────────
    // Comboios que não existem no JSON estático mas aparecem na IP — ex:
    // comboios especiais/de reforço. Formato minimalista (ver index.js).
    // Mostramos na lista do utilizador se passarem pela origem→destino na
    // ordem correta (sentido compatível com o tab ativo).
    // ─── EXTRA TRAINS (descobertos dinamicamente pela API) ────────────────
    // Comboios que não existem no JSON estático mas aparecem na IP — ex:
    // comboios especiais/de reforço.
    // Combinamos os "extratrains" (não começaram) com os que já estão "live"
    // na raiz da API mas não constam na DB estática (live extras).
    const extraTrains = data.extratrains || {};
    const existingIds = new Set(processed.map((t) => String(t.id)));

    // Extraímos também da raiz (apiTrains) os comboios que não estão no DB (live extras)
    const liveExtraTrains = apiTrains.filter(
      (t) => !existingIds.has(String(t["id-comboio"])),
    );

    const allExtraTrains = [...Object.values(extraTrains), ...liveExtraTrains];

    for (const extra of allExtraTrains) {
      if (!extra || !extra["id-comboio"]) continue;

      const extraId = String(extra["id-comboio"]);
      // Evitar duplicações caso algo venha repetido
      if (existingIds.has(extraId)) continue;

      const nodes = Array.isArray(extra.NodesPassagemComboio)
        ? extra.NodesPassagemComboio
        : [];
      if (nodes.length < 2) continue;

      // --- NOVO: BLOQUEAR COMBOIOS FANTASMAS DO SENTIDO OPOSTO ---
      // Impede que comboios normais da outra via sejam confundidos com Extras
      const firstNode = FERTAGUS_STATIONS.find(
        (s) =>
          s.id == nodes[0].EstacaoID ||
          s.name.toUpperCase() === (nodes[0].NomeEstacao || "").toUpperCase(),
      );
      const lastNode = FERTAGUS_STATIONS.find(
        (s) =>
          s.id == nodes[nodes.length - 1].EstacaoID ||
          s.name.toUpperCase() ===
            (nodes[nodes.length - 1].NomeEstacao || "").toUpperCase(),
      );

      if (firstNode && lastNode) {
        const extraDir = calculateDirection(firstNode.key, lastNode.key);
        // Se o comboio vai para o lado oposto ao que o utilizador está a pesquisar, descarta imediatamente!
        if (extraDir !== activeTab) continue;
      }
      // -----------------------------------------------------------

      existingIds.add(extraId);

      const orgIdx = nodes.findIndex((n) => n && n.EstacaoID == orgInfo.id);
      let dstIdx = nodes.findIndex(
        (n) =>
          n &&
          (n.NomeEstacao || "").toUpperCase() === dstInfo.name.toUpperCase(),
      );

      let finalExtraDest = dstInfo.name;
      // Se não encontrar o destino selecionado (porque a viagem foi cortada a meio)
      if (dstIdx === -1 && nodes.length > 0) {
        dstIdx = nodes.length - 1; // Assume a última paragem do comboio como destino
        finalExtraDest =
          nodes[dstIdx].NomeEstacao.charAt(0).toUpperCase() +
          nodes[dstIdx].NomeEstacao.slice(1).toLowerCase();
      }
      // Tem de passar por ambas as estações, e a origem antes do destino.
      if (orgIdx === -1 || dstIdx === -1 || orgIdx >= dstIdx) continue;

      const orgNode = nodes[orgIdx];
      const dstNode = nodes[dstIdx];

      const progStr = orgNode.HoraProgramada || "";
      const prevStr = orgNode.HoraPrevista || "";

      // Usar HoraProgramada preferencialmente para o horário base, fallback para Prevista
      const scheduledTimeStr =
        progStr.length >= 5
          ? progStr.substring(0, 5)
          : prevStr.length >= 5
            ? prevStr.substring(0, 5)
            : "--:--";

      let mainTime = scheduledTimeStr;
      let secondaryTime = null;
      let isLive = extra.Live || false;
      let isSuppressed = extra.SituacaoComboio === "SUPRIMIDO";
      let hasPassedOrigin = orgNode.ComboioPassou || false;

      let arrTime =
        dstNode.HoraPrevista && dstNode.HoraPrevista.length >= 5
          ? dstNode.HoraPrevista.substring(0, 5)
          : dstNode.HoraProgramada && dstNode.HoraProgramada.length >= 5
            ? dstNode.HoraProgramada.substring(0, 5)
            : "--:--";

      let status = "Programado";
      let dotStatus = "green";
      let pulse = false;
      let context = null;

      const isPerturbacao = /poss.{0,2}vel perturba/i.test(
        extra.SituacaoComboio || "",
      );

      // Processar lógica de Live Tracking tal como nos comboios estáticos
      if (isSuppressed) {
        status = "SUPRIMIDO";
        dotStatus = "red";
        pulse = true;
      } else if (isPerturbacao) {
        status = "Possível Perturbação";
        dotStatus = "orange";
        pulse = true;
        isLive = true;
      } else if (isLive || prevStr) {
        if (prevStr && prevStr.length >= 5) {
          mainTime = prevStr.substring(0, 5);
        }
        const dProg = window.parseTimeStr(progStr || scheduledTimeStr);
        const dPrev = window.parseTimeStr(mainTime);
        const diffMin =
          dProg && dPrev ? Math.round((dPrev - dProg) / 60000) : 0;

        if (diffMin > 0) {
          status =
            "Atraso " +
            diffMin +
            ' min (Estimativa) <br /><span style="text-transform: none;" class="text-[10px] text-left text-zinc-500 dark:text-zinc-400 opacity-60">Atrasos podem ser recuperados.</span>';
          dotStatus = "yellow";
          pulse = true;
          secondaryTime = scheduledTimeStr;
          isLive = true;
        } else {
          status = isLive ? "A Horas" : "Programado";
          dotStatus = "green";
          pulse = true;
          if (isLive) isLive = true;
        }
      }

      // Adicionar tracking da estação atual se estiver Live
      if (!isSuppressed && isLive) {
        const currentIdx = nodes.findIndex((n) => !n.ComboioPassou);
        if (currentIdx >= 0) {
          const currNode = nodes[currentIdx];
          const currName = currNode.NomeEstacao;
          if (hasPassedOrigin) status = "Em " + currName;
          const prevNode = currentIdx > 0 ? nodes[currentIdx - 1] : null;
          const nextNode = nodes[currentIdx + 1] ? nodes[currentIdx + 1] : null;
          context = {
            prev: prevNode
              ? {
                  name: prevNode.NomeEstacao,
                  time: prevNode.HoraReal
                    ? prevNode.HoraReal.substring(0, 5)
                    : "--:--",
                }
              : null,
            curr: {
              name: currName,
              time: currNode.HoraPrevista
                ? currNode.HoraPrevista.substring(0, 5)
                : currNode.HoraProgramada
                  ? currNode.HoraProgramada.substring(0, 5)
                  : "--:--",
            },
            next: nextNode
              ? {
                  name: nextNode.NomeEstacao,
                  time: nextNode.HoraPrevista
                    ? nextNode.HoraPrevista.substring(0, 5)
                    : nextNode.HoraProgramada
                      ? nextNode.HoraProgramada.substring(0, 5)
                      : "--:--",
                }
              : null,
          };
        }
      }

      const scheduledDate = window.parseTimeStr(scheduledTimeStr);
      if (!scheduledDate) continue;

      // Ocultar comboios baseando nas regras live vs programado
      if (isLive) {
        if (dstNode && dstNode.ComboioPassou) continue;
      } else if (!isSuppressed) {
        if (scheduledDate < now) continue;
      }

      const effectiveDate = window.parseTimeStr(mainTime);
      // --- NOVA LÓGICA DE ORIGEM E DESTINO REAIS (EXTRA TRAINS) ---
      let extraTrueOrigin = "FERTAGUS";
      let extraTrueDest = finalExtraDest;

      if (nodes && nodes.length > 0) {
        extraTrueOrigin = nodes[0].NomeEstacao;
        extraTrueDest = nodes[nodes.length - 1].NomeEstacao;
      } else {
        extraTrueOrigin = extra.Origem || "FERTAGUS";
        extraTrueDest = extra.Destino || finalExtraDest;
      }

      let customIsAbnormalExtra = !isStandardRoute(
        extraTrueOrigin,
        extraTrueDest,
      );

      // Captura também interrupções a meio da via
      if (extra._isAbnormalRoute || abnormalRoutes[extraId]) {
        customIsAbnormalExtra = true;
      }

      processed.push({
        id: extraId,
        num: extraId,
        op: "EXTRA", // Label visual específica para comboios extra
        time: mainTime,
        secTime: secondaryTime,
        dest: finalExtraDest,
        trueOrigin: extraTrueOrigin,
        trueDest: extraTrueDest,
        isAbnormalRoute: !isSuppressed && customIsAbnormalExtra,
        status: status,
        arr: arrTime,
        dotStatus: dotStatus,
        pulse: pulse || isSuppressed,
        isLive: isLive,
        isSuppressed: isSuppressed,
        suprimidoReal: isSuppressed,
        perturbacao: isPerturbacao,
        carriages: 4, // Default razoável para comboios extra
        occupancy: null,
        context: context,
        isPassed: hasPassedOrigin,
        isEffectiveFuture: !hasPassedOrigin && !isSuppressed,
        rawTime: window.parseTimeStr(scheduledTimeStr),
        effectiveDate: effectiveDate,
        linha: orgNode.Linha || null,
        fullSchedule: nodes,
        // [TRAJETO ANORMAL]
        skippedStations: extra._isAbnormalRoute
          ? extra._skippedStations || []
          : (abnormalRoutes[extraId] || {}).skipped || [],
        isAbnormalRoute:
          !isSuppressed &&
          (extra._isAbnormalRoute
            ? (extra._skippedStations || []).length > 0
            : ((abnormalRoutes[extraId] || {}).skipped || []).length > 0),
        isOffline: false,
        isExtra: true,
      });
    }

    processed.sort((a, b) => a.effectiveDate - b.effectiveDate);

    return processed;
  } catch (e) {
    console.warn("[Fertagus API] Erro de rede:", e.message);
    return null;
  }
}

async function getTrains() {
  // Tempo real REATIVADO. Esteve forçado a offline enquanto durou o bloqueio
  // da fonte de dados; o curto-circuito foi removido e a app volta a consumir
  // a API. Se ela falhar, o fetchFertagusNewAPI() já marca window.apiIsDown e
  // o loadData() cai nos horários estáticos — a degradação continua suave.
  return await fetchFertagusNewAPI();
}
