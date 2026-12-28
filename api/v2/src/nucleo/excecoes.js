"use strict";
/**
 * excecoes.js — Quando um comboio não faz o que se espera: possível
 * perturbação, sai da lista, sem informação. Os tempos são os da v1 (5, 15 e
 * 60 min depois da hora ORIGINAL a que devia ter partido da estação seguinte).
 *
 * Quem já partiu nunca é suprimido por falta de notícias: a IP às vezes deixa
 * de registar passagens numa zona inteira (27/12, 14249). Isso só o diz a IP.
 */
const L = require("./limites.js");
const { countEvents } = require("./comboio.js");
const { listed } = require("../estacoes/ligar.js");

const TERMINALS = new Set(["setubal", "coina", "roma_areeiro"]);

const createExceptions = ({ line, gps, clock, log = console }) => {
  const vehicleOf = (t) => (t.vehicleId ? gps.get(t.vehicleId) : null);

  /** O GPS vê este comboio (mesmo que ainda não esteja identificado)? */
  const seenByGps = (t, now) => {
    if (gps.isFresh(vehicleOf(t), now)) return true;
    const v = gps.get(t.id);
    return gps.isFresh(v, now) && (!v.tripId || v.tripId === t.id) && (v.dir === null || v.dir === t.dir) && now > t.nodes[0].depS - 15 * L.MIN;
  };

  /** "moving" | "absent" | "unknown" */
  const verdict = (t, now) => {
    const v = vehicleOf(t);
    if (gps.isFresh(v, now)) return gps.speed(v) > L.ANDA_MPS && gps.stoppedFor(v) === 0 ? "moving" : "unknown";
    if (clock.onBridge(t)) return "unknown"; // sem GPS na ponte é normal
    // "Ausente" só se TODOS os veículos vivos estiverem identificados (os
    // parados num terminal estão entre serviços e não contam).
    const live = gps.all().filter((x) => gps.isFresh(x, now));
    const doubt = live.some((x) => !x.tripId && !(TERMINALS.has(line.stationAt(x.m)) && gps.stoppedFor(x) > L.MIN));
    return live.length && !doubt && !seenByGps(t, now) ? "absent" : "unknown";
  };

  /** Mais de 7 min sem GPS na ponte, passada a hora de chegar e o atraso da IP. */
  const bridgeOverdue = (t, now, ipLateMs) => {
    if (clock.onBridge(t) !== "troco") return false;
    const v = vehicleOf(t);
    const C = t.rel && t.rel.chain;
    return !!v && !!C && now - v.moveTs > L.PONTE_SEM_GPS && now > C[t.view.ev.passed].arr + ipLateMs;
  };

  /**
   * @param {object} o { ipUp, ipDark, gpsUp, ipLateMs }  ipDark: responde, mas
   *   tudo vazio. Não se conclui nada de quem não aparece.
   */
  const step = (t, now, { ipUp, ipDark = false, gpsUp, ipLateMs }) => {
    const { ev, pred0 } = t.view;
    t.perturb = false;
    t.semSinal = false;
    if (!ev.departed || ev.finished || t.done || t.suppressed || t.pseudo) return;
    const p = pred0[ev.passed];
    if (!p) return;
    const late = now - p.dep;
    const v = vehicleOf(t);
    const fresh = gps.isFresh(v, now);

    if (t.ghost) {
      const g = t.ghost;
      const moved = fresh && (g.m == null ? ((g.m = v.m), false) : Math.abs(v.m - g.m) > L.VOLTOU_M);
      if (countEvents(t) > g.events || moved) {
        log.log(`[GHOST] ${t.id} voltou (${moved ? "anda no GPS" : "nova passagem"}).`);
        t.ghost = null;
        if (moved) t.protectedAt = now;
      } else if (!g.lost && now - g.expected >= L.SEM_INFO && !listed(t)) {
        g.lost = true;
        log.log(`[GHOST] ${t.id}: 60 min sem notícias. Fica "Sem informação".`);
      }
      return;
    }
    t.semSinal = bridgeOverdue(t, now, ipLateMs);
    t.perturb = t.semSinal;
    if (late < L.PERTURBACAO) return;
    const seen = verdict(t, now);
    if (seen === "moving") t.protectedAt = now;
    if (t.protectedAt && now - t.protectedAt < L.PROTEGE) {
      if (seen !== "moving") t.perturb = true;
      return;
    }
    // O GPS vê-o parado na linha: está lá, por mais tempo que passe. Num
    // terminal não conta, porque o material fica lá estacionado.
    if (fresh && !TERMINALS.has(line.stationAt(v.m))) {
      t.perturb = true;
      return;
    }
    // Ainda no quadro da estação onde termina: anda, não sai antes dos 60 min.
    if (listed(t) && late < L.SEM_INFO) {
      t.perturb = true;
      return;
    }
    // Sem nenhuma fonte viva não se conclui que desapareceu.
    if (!ipDark && (ipUp || gpsUp) && (late >= L.SAI_DA_LISTA || seen === "absent")) {
      log.log(`[GHOST] ${t.id}: ${Math.round(late / L.MIN)} min sem progressão (${seen}). Sai da lista.`);
      t.ghost = { expected: p.dep, events: countEvents(t), m: fresh ? v.m : null };
    } else t.perturb = true;
  };

  return { step, seenByGps };
};

module.exports = { createExceptions };
