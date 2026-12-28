"use strict";
/**
 * motor.js — Junta as peças. Cada uma tem uma função e só ela mexe nos seus
 * dados; aqui só se diz por que ordem.
 *
 *   gps          o que cada veículo fez
 *   identificar  que veículo é que comboio
 *   comboio      horas por estação e regra do atraso
 *   relogio      um desvio em segundos por comboio
 *   marcador     o ponto no mapa
 *   excecoes     perturbação, sai da lista, sem informação
 *   vigia        quando voltar a perguntar à IP
 *   estacoes/    o que dizem os quadros das estações terminais
 *
 * Entradas: onGps(pontos, agora), onIp(comboio, data, resposta, agora) e
 * tick(agora), 1×/s. Com as mesmas entradas dá sempre o mesmo resultado.
 * Nenhuma leitura (positionOf, stateOf…) altera o estado. Não há modos
 * globais: cada comboio usa a prova que houver dele.
 */
const L = require("./limites.js");
const { opDate, fmtDate } = require("../core/dates.js");
const { keysFor } = require("../core/stations.js");
const { createTurnaround } = require("../engine/turnaround.js");
const T = require("./comboio.js");
const { createGps } = require("./gps.js");
const { createIdentifier } = require("./identificar.js");
const { createClock } = require("./relogio.js");
const { createMarker } = require("./marcador.js");
const { createExceptions } = require("./excecoes.js");
const { nextPoll, inService } = require("./vigia.js");
const { createLink, listed, missing } = require("../estacoes/ligar.js");

const { first, last } = T;
const SAVE_MS = 30 * L.S;

/**
 * @param {object} o
 *   schedule, line, tempos   horário, traçado e tempos aprendidos
 *   ip          cliente da IP, ou null
 *   tmlUp       () → a TML responde?
 *   passive     não pede nada: recebe as respostas que outro motor pediu
 *   memory      { load, save } (memoria.js), ou null
 *   boards      quadros das estações (estacoes/quadros.js), ou null
 *   finals      como acabou cada comboio (estacoes/finais.js), ou null
 *   aheadMs     quanto adiantar a posição para compensar a animação do site
 *   onFinish    (viagem) quando um comboio termina
 *   learn       guardar os tempos dos comboios que terminam
 */
const createMotor = ({
  schedule, line, tempos, ip = null, tmlUp = () => true, passive = false, analytics = null, probe = null,
  memory = null, boards = null, finals = null, onFinish = null, learn = true, aheadMs = 0, clock: now0 = null, delayDiscountS = 0, log = console,
}) => {
  const gps = createGps(line);
  const ident = createIdentifier({ gps, log });
  const clock = createClock({ line, gps, lagMs: ident.lagMs, tempos });
  const marker = createMarker({ line, clock });
  const exceptions = createExceptions({ line, gps, clock, log });
  const turnaround = createTurnaround(schedule);
  const link = boards && createLink(boards);

  let trips = new Map();
  let day = null;
  let lastReset = null;
  let ghostSeq = 99001;
  let midnightShift = 0; // 0 = a IP usa o dia civil; 1 = o dia operacional
  let lastPing = 0;
  let lastIpOk = 0;
  let lastGps = 0;
  let savedAt = 0;
  let booted = false;
  let suprLogged = false;
  let quiet = { ip: [], gps: [], ipAll: false, gpsAll: false };
  const unknown = new Map(); // nº do GPS fora do horário → próxima tentativa

  // ─── ATRASO DA IP ───────────────────────────────────────────────────────
  let lagSamples = [];
  const ipLag = (p) => {
    if (lagSamples.length < L.IP_AMOSTRAS) return L.IP_ATRASO_BASE;
    const a = [...lagSamples].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(a.length * p))];
  };
  /** Silêncio normal da IP: 90% das horas chegam antes disto. */
  const ipLateMs = () => Math.max(20 * L.S, Math.min(3 * L.MIN, ipLag(0.9) + 10 * L.S));
  const ipUp = () => !!ip && ip.isUp();

  // ─── DIA ────────────────────────────────────────────────────────────────
  const loadDay = (d, now) => {
    trips = new Map();
    day = d;
    for (const p of schedule.buildDay(d)) trips.set(p.id, T.create(p));
    if (!booted) {
      booted = true;
      restore(d, now);
    }
    const far = (t) => {
      const a = first(t).depS;
      const b = last(t).arrS;
      return now < a ? a - now : now > b ? now - b : 0;
    };
    let n = 0;
    const ended = finals ? finals.load(d) : {};
    for (const t of [...trips.values()].sort((a, b) => far(a) - far(b))) {
      // Arranque a meio do dia: o que já devia ter acabado há muito dá-se por
      // Realizado. Se não se sabe como acabou, confirma-se uma vez.
      if (!t.isExtra && now > last(t).arrS + 90 * L.MIN) {
        t.done = true;
        if (ended[t.id] === "S") t.suppressed = true;
        else if (ended[t.id] === "N") t.noInfo = true;
        else if (finals && !ended[t.id] && !t.locked) {
          t.verify = true;
          t.nextPoll = now + n++ * 400;
        }
      } else if (!t.locked) t.nextPoll = inService(t, now) ? now : now + n++ * 400;
    }
    log.log(`[V2] Dia ${d}: ${trips.size} comboios (${n} por verificar na IP).`);
  };

  const reset = () => {
    trips = new Map();
    day = null;
    gps.reset();
    ident.reset();
    unknown.clear();
    ghostSeq = 99001;
    if (tempos.reload) tempos.reload();
  };

  const snapshot = (now) => ({
    v: 2,
    day,
    at: now,
    lag: lagSamples,
    ident: ident.save(),
    trips: Object.fromEntries(
      [...trips.values()]
        .filter((t) => !t.pseudo && !t.done && t.view && (t.view.ev.departed || t.view.ev.boarding >= 0))
        .map((t) => [t.id, { f: t.fromIp ? 1 : 0, n: Object.fromEntries(t.nodes.filter((n) => n.arrR || n.depR || n.arrG || n.depG).map((n) => [n.key, [n.arrR, n.depR, n.arrG, n.depG]])) }]),
    ),
  });
  const restore = (d, now) => {
    const m = memory && memory.load();
    if (!m || m.v !== 2) return;
    lagSamples = (m.lag || []).slice(-200);
    ident.load(m.ident);
    if (m.day !== d || Math.abs(now - m.at) > 6 * L.H) return;
    ident.loadKnown(m.ident && m.ident.known);
    let n = 0;
    for (const [id, x] of Object.entries(m.trips || {})) {
      const t = trips.get(id);
      if (!t) continue;
      n++;
      t.fromIp = !!x.f;
      for (const k of t.nodes) if (x.n[k.key]) [k.arrR, k.depR, k.arrG, k.depG] = x.n[k.key];
    }
    if (n) log.log(`[V2] ${n} comboios em viagem recuperados do disco.`);
  };

  // ─── VISTA ──────────────────────────────────────────────────────────────
  const vehicleOf = (t) => (t.vehicleId ? gps.get(t.vehicleId) : null);

  /** Último instante em que se tem a certeza de que não passou nada de novo. */
  const proofOf = (t, now) => {
    let x = t.snapAt ? t.snapAt - ipLateMs() : null;
    const v = vehicleOf(t);
    const ev = t.view && t.view.ev;
    if (ev && ev.boarding >= 0 && gps.isFresh(v, now) && gps.sure(v) && line.stationAt(v.m) === t.nodes[ev.boarding].key) x = Math.max(x || 0, v.ts - ident.lagMs());
    return x;
  };
  /** O desvio só soma ao atraso depois de durar: um ponto mau não o mexe. */
  const driftOf = (t, now) => {
    const off = t.rel ? t.rel.off : 0;
    if (off < (t.driftOn ? L.DESVIO_ESCONDE_S : L.DESVIO_MOSTRA_S)) {
      t.driftAt = 0;
      t.driftOn = false;
    } else if (!t.driftAt) t.driftAt = now;
    else if (now - t.driftAt >= L.DESVIO_DURA) t.driftOn = true;
    return t.driftOn ? off : 0;
  };
  const refresh = (t, now) => T.view(t, now, { turn: turnaround(t, trips), proof: proofOf(t, now), drift: driftOf(t, now) });

  // ─── IP ─────────────────────────────────────────────────────────────────
  const runDateOf = (t) => (t.runDate === t.opDate || !midnightShift ? t.runDate : t.opDate);
  const slow = () => (ip && ip.pressure && ip.pressure() > 0.92 ? 2 : 1);

  /** Com o GPS a ver o comboio, a IP só confirma: pode-se perguntar menos. */
  const plan = (t, now) => nextPoll(t, now, slow(), !!t.vehicleId && gps.isFresh(vehicleOf(t), now));

  const suppress = (t, why, semDados = false) => {
    if (!t.suppressed) log.log(`[V2] ${t.id} suprimido (${why}).`);
    t.suppressed = true;
    t.semDados = semDados;
    t.ghost = null;
    t.perturb = false;
    const v = vehicleOf(t);
    if (v) ident.unbind(v, trips);
  };

  /** Suprimido só porque a IP não o tinha, mas o GPS vê-o a fazer a viagem. */
  const comeBack = (t, now) => {
    const v = gps.get(t.id);
    if (!t.semDados || t.locked || now < t.nodes[0].depS || !gps.isFresh(v, now) || (v.tripId && v.tripId !== t.id)) return;
    if (!v.events.some((e) => e.dir === t.dir && e.ts > t.nodes[0].depS - L.MIN)) return;
    t.suppressed = t.semDados = false;
    t.voltou = true;
    log.log(`[GPS] ${t.id} afinal anda: já não está suprimido.`);
  };

  /** Uma resposta da IP, pedida por este motor ou por outro. */
  const onIp = (id, date, r, now) => {
    if (r.kind === "ok") lastIpOk = now;
    const t = trips.get(String(id));
    if (t && r.kind === "ok") t.verify = false;
    if (!t) return addExtra(id, date, r, now);
    const again = (ms) => (t.nextPoll = now + ms);
    if (r.kind === "ok" && T.sameDay(t, r.data)) {
      if (r.data.suppressed) {
        if (!suprLogged) {
          suprLogged = true;
          log.log(`[IP] 1.º SUPRIMIDO real visto: ${t.id}, situação "${r.data.situation}". Confirmar.`);
        }
        suppress(t, "IP");
        t.snapAt = now;
      } else {
        if (t.suppressed && !t.locked) {
          t.suppressed = t.semDados = false;
          t.voltou = true;
          log.log(`[IP] ${t.id} já não está suprimido.`);
        }
        const prev = t.snapAt;
        for (const n of T.applyIp(t, r.data, now)) {
          if (probe) probe.ip(t, n.key, n.type, n.x, now, prev ? now - prev : null);
          // Só conta se andávamos a perguntar: senão mede-se a nossa espera.
          if (prev && n.x > prev - 5 * L.MIN && now - prev <= 35 * L.S) {
            lagSamples.push(Math.max(0, now - n.x));
            if (lagSamples.length > 200) lagSamples.shift();
          }
          if (analytics && t.view && n.type === "arr") analytics.recordArrival(t.id, n.key, t.dir, n.x, t.view.turn > 0);
        }
      }
      refresh(t, now);
      t.nextPoll = plan(t, now);
    } else if ((r.kind === "ok" || r.kind === "notfound") && t.runDate !== t.opDate && !t.triedOther) {
      // Parte depois da meia-noite: tentar a outra data, uma vez.
      t.triedOther = true;
      midnightShift = date === t.opDate ? 0 : 1; // o contrário da que falhou
      again(L.S);
    } else if (r.kind === "ok") {
      log.error(`[IP] ${t.id}: resposta de outro dia (pedido ${date}). Ignorada.`);
      again(5 * L.MIN);
    } else if (t.suppressed && !t.done) {
      t.nextPoll = plan(t, now); // sem dados: continua suprimido, volta-se daí a 10 min
    } else if (r.kind === "notfound" || (r.kind === "invalid" && !t.done)) {
      // Sem dados (404 ou vazio). O mesmo que o NULL GUARD da v1: quem já partiu
      // fica como está; quem ainda não partiu é suprimido depois de vários
      // seguidos, com a IP a responder bem a outros pelo meio e o GPS sem o ver.
      // Só passa da viagem a suprimido quem já saiu da lista há os 15 min.
      if (!t.notFound++) t.notFoundAt = now;
      // Um extra que só nós declarámos tem até à hora de partir para aparecer na IP.
      const free = t.view && t.view.ev.departed ? !!t.ghost && now - t.ghost.expected >= L.SAI_DA_LISTA : !t.isExtra || now > t.nodes[0].depS + L.NAO_EXISTE.durante;
      const lim = missing(t) ? L.NAO_EXISTE_QUADRO : L.NAO_EXISTE;
      const alive = ip && ip.provenAlive ? ip.provenAlive(t.notFoundAt) : now - lastIpOk < 10 * L.MIN;
      const enough = t.notFound >= lim.vezes && now - t.notFoundAt >= lim.durante;
      if (enough && alive && free && !exceptions.seenByGps(t, now)) {
        suppress(t, `${t.notFound} respostas sem dados`, true);
        t.verify = false;
        t.nextPoll = plan(t, now);
      } else again(inService(t, now) ? L.CADA : enough ? 5 * L.MIN : L.MIN);
    } else if (r.kind === "invalid" && ++t.notFound >= L.NAO_EXISTE.vezes) t.verify = false; // já acabou e a IP não o tem: fica como estava
    else if (r.kind === "dark") again(inService(t, now) ? L.CADA_ESCURO : L.MIN);
    else again(r.kind === "error" ? 30 * L.S : L.MIN);
  };

  const request = async (t, now) => {
    t.inflight = true;
    t.snapTry = now;
    const date = runDateOf(t);
    let r;
    try {
      r = await ip.getTrain(t.id, date, !t.suppressed && inService(t, now));
    } finally {
      t.inflight = false;
    }
    // Com fila, a resposta chega depois do pedido; o dia pode ter mudado.
    if (trips.get(t.id) === t) onIp(t.id, date, r, now0 ? now0() : now);
  };

  /** Um número que não está no horário mas a IP conhece: é um extra. */
  const addExtra = (id, date, r, now) => {
    if (!day || r.kind !== "ok" || !/fertagus/i.test(r.data.operator)) return;
    const d = r.data;
    if (opDate(d.nodes[0].depS) !== day) return; // é de outro dia de serviço
    const t = T.create({
      id: String(id), dir: d.dir, runDate: date, opDate: day, isExtra: true,
      nodes: d.nodes.map((n) => ({ key: n.key, arrS: n.arrS, depS: n.depS })),
    });
    trips.set(t.id, t);
    T.applyIp(t, d, now);
    refresh(t, now);
    t.nextPoll = plan(t, now);
    if (d.suppressed) suppress(t, "IP");
    log.log(`[V2] Extra ${t.id} confirmado na IP.`);
  };
  const askExtra = (id, date, now) => {
    if (now < (unknown.get(id) || 0)) return;
    unknown.set(id, now + 9 * L.MIN);
    ip.getTrain(id, date).then((r) => onIp(id, date, r, now0 ? now0() : now)).catch((e) => log.error("[V2] extra:", e.message));
  };

  const discover = (now) => {
    for (const v of gps.all()) {
      if (!trips.has(v.id) && !v.tripId && /^\d{3,6}$/.test(v.id)) askExtra(v.id, fmtDate(now), now);
    }
    if (link) for (const x of link.extras(day, trips, now)) askExtra(x.id, x.date, now);
  };

  const poll = (list, now) => {
    const go = (t) =>
      request(t, now).catch((e) => {
        t.nextPoll = now + 30 * L.S;
        log.error(`[V2] ${t.id}: ${e.message}`);
      });
    if (!ipUp()) {
      // Em baixo: um pedido de teste de 2 em 2 min.
      if (now - lastPing < 2 * L.MIN) return;
      lastPing = now;
      const live = list.filter((t) => !t.done && !t.locked && !t.pseudo && !t.inflight);
      const t = live.filter((x) => x.view && x.view.ev.departed).sort((a, b) => a.snapTry - b.snapTry)[0] || live[0];
      if (t) go(t);
      return;
    }
    for (const t of list) if ((!t.done || t.verify) && !t.locked && !t.pseudo && !t.inflight && now >= t.nextPoll) go(t);
    discover(now);
  };

  // ─── GPS ────────────────────────────────────────────────────────────────
  const onGps = (points, now) => {
    lastGps = now;
    gps.ingest(points, now);
  };

  /** Por onde passou e quando, para a curva de cada troço (schedule/curvas.js). */
  const keepTrack = (t, v) => {
    if (!learn || v.ts <= (t.trackTs || 0) || !(v.confirms >= 1)) return;
    t.trackTs = v.ts;
    // Um ponto depois de um buraco no sinal pode ser antigo.
    if (v.firstTs !== v.ts && v.regainTs !== v.ts) (t.track || (t.track = [])).push([v.ts - ident.lagMs(), clock.q(t, v.m)]);
  };

  /** Passagens vistas pelo GPS → horas provisórias. Vale o primeiro a saber. */
  const applyEvents = (t, v, now) => {
    const n0 = first(t);
    for (const e of v.events) {
      const ts = ident.trueTs(e);
      if (probe && !e.probed && !e.late && v.confirms >= 1 && e.dir === t.dir && t.nodes.some((n) => n.key === e.key) && (n0.depS == null || ts >= n0.depS - 2 * L.MIN)) {
        e.probed = true;
        probe.gps(t, e.key, e.type, ts, e.recv);
      }
      if (T.applyGps(t, e, ts)) refresh(t, now);
    }
    // O que ficou para trás do GPS já passou, mesmo sem hora e com a IP calada
    // (ex.: o sinal voltou já depois da estação). Basta uma fonte dizê-lo.
    if (gps.isFresh(v, now) && v.dir === t.dir && (n0.depS == null || now > n0.depS)) {
      const s = line.signOf(t.dir);
      let k = -1;
      t.nodes.forEach((n, i) => {
        const st = line.stations[n.key];
        if ((v.m - (s > 0 ? st.hi : st.lo)) * s > 0) k = i;
      });
      if (k >= t.view.ev.passed && k < t.nodes.length - 1 && k > t.inferred) {
        t.inferred = k;
        refresh(t, now);
      }
    }
  };

  /** O veículo que está na origem à espera de partir, ou null. */
  const atOriginOf = (t, now) => {
    if (t.view.ev.departed || t.suppressed || t.done || t.pseudo || now < first(t).depS - 10 * L.MIN) return null;
    const v = vehicleOf(t) || gps.get(t.id);
    return gps.isFresh(v, now) && (!v.tripId || v.tripId === t.id) && line.stationAt(v.m) === first(t).key ? v : null;
  };

  const onGhost = (v, dir) => {
    const t = T.create({
      id: String(ghostSeq++), dir, runDate: day, opDate: day, isExtra: true,
      nodes: keysFor(dir).map((key) => ({ key, arrS: null, depS: null })),
    });
    t.pseudo = true;
    t.nextPoll = Infinity;
    trips.set(t.id, t);
    refresh(t, v.recvTs);
    return t;
  };

  // ─── FIM DE VIAGEM ──────────────────────────────────────────────────────
  const finish = (t) => {
    t.done = true;
    t.perturb = false;
    t.ghost = null;
    const v = vehicleOf(t);
    if (v) {
      ident.unbind(v, trips);
      v.minTs = v.ts; // o que fez até aqui era deste serviço
    }
    if (t.pseudo) return;
    if (analytics) analytics.cleanupTrain(t.id);
    if (!t.noInfo && learn) tempos.learn(t, t.track && { m: t.nodes.map((n) => clock.q(t, line.stations[n.key].m)), p: t.track });
    if (onFinish) onFinish(t);
  };

  /** No terminal espera-se pela hora da IP, que é a que conta. */
  const endStep = (t, now) => {
    const e = last(t);
    const v = vehicleOf(t);
    if (t.view.ev.finished) {
      const seen = !v || v.events.some((x) => x.type === "arr" && x.key === e.key && x.dir === t.dir);
      if (e.arrR ? seen || now - e.arrR > 150 * L.S : !ipUp() || now - e.arrG > L.ESPERA_FIM) finish(t);
      return;
    }
    if (e.arrS == null) return;
    const never = !t.view.ev.departed;
    // Sem ainda ter resposta da IP (arranque), espera-se por ela.
    const soon = never && !listed(t) && !t.voltou && (t.snapAt || !ipUp());
    // Material parado muito depois da janela já não é este serviço.
    const here = exceptions.seenByGps(t, now) && !(gps.stoppedFor(v) > L.PARADO_FIM);
    if (now > e.arrS + (soon ? 30 * L.MIN : L.LISTA_DEPOIS) && !here) {
      t.noInfo = never || !!t.ghost;
      finish(t);
    }
  };

  /** Quadros das estações terminais: ver estacoes/ligar.js. */
  const boardStep = (t, now) => {
    const act = link.step(t, now, () => exceptions.seenByGps(t, now));
    if (act === "ver") t.nextPoll = Math.min(t.nextPoll, now);
    else if (act === "realizado") {
      log.log(`[ESTAÇÕES] ${t.id} saiu do quadro de ${last(t).key}: Realizado.`);
      finish(t);
    } else if (act === "reabrir") {
      log.log(`[ESTAÇÕES] ${t.id} ainda está no quadro de ${last(t).key}: volta a ser seguido.`);
      t.done = t.noInfo = t.verify = false;
      t.nextPoll = now;
      refresh(t, now);
    }
  };

  // ─── AVISOS PARA O /v2/status (não mudam nada no funcionamento) ─────────
  const watchSources = (now) => {
    const lim = Math.max(L.AVISO_CALADA, ipLateMs() + 30 * L.S);
    const q = { ip: [], gps: [] };
    let both = 0;
    for (const t of trips.values()) {
      const v = vehicleOf(t);
      if (t.done || !t.view || !t.view.ev.departed || !v) continue;
      both++;
      const prov = T.pending(t);
      if (prov && now - prov > lim && t.snapAt >= prov + lim) q.ip.push(t.id);
      if (clock.onBridge(t) === "troco") continue;
      const from = Math.max(v.firstTs, v.regainTs) + L.MIN;
      let ev = null; // última hora da IP com mais de 2 min
      for (const n of t.nodes)
        for (const [type, x] of [["arr", n.arrR], ["dep", n.depR]]) if (x && now - x > L.AVISO_CALADA && x > from && (!ev || x > ev.x)) ev = { x, type, key: n.key };
      if (ev && !v.events.some((e) => e.dir === t.dir && ident.trueTs(e) >= ev.x - L.AVISO_CALADA && (e.key === ev.key ? e.type === ev.type || e.type === "dep" : ident.trueTs(e) > ev.x))) q.gps.push(t.id);
    }
    const all = (l) => l.length >= L.AVISO_COMBOIOS && l.length * 2 >= both;
    const next = { ...q, ipAll: ip ? all(q.ip) : false, gpsAll: all(q.gps) };
    if (next.ipAll !== quiet.ipAll) log.log(next.ipAll ? `[IP] Calada em ${q.ip.length} de ${both} comboios. Segue-se com o GPS.` : "[IP] Voltou a registar passagens.");
    if (next.gpsAll !== quiet.gpsAll) log.log(next.gpsAll ? `[GPS] Calado em ${q.gps.length} de ${both} comboios. Segue-se com a IP.` : "[GPS] Voltou a mostrar passagens.");
    quiet = next;
  };

  // ─── CICLO ──────────────────────────────────────────────────────────────
  const tick = (now) => {
    if (new Date(now).getHours() === 4) {
      const d = fmtDate(now);
      if (lastReset !== d) {
        lastReset = d;
        reset();
        log.log("[V2] Reset diário das 04:00.");
      }
      return;
    }
    const d = opDate(now);
    if (d !== day) loadDay(d, now);

    // Primeiro sentido Lisboa: o turnaround da Margem depende deles.
    const list = [...trips.values()].sort((a, b) => (a.dir === b.dir ? 0 : a.dir === "lisboa" ? -1 : 1));
    for (const t of list) if (!t.view || (!t.done && now >= (first(t).depS || 0) - L.H)) refresh(t, now);
    if (link) for (const t of list) boardStep(t, now);

    const up = ipUp();
    if (up)
      for (const t of list)
        if (t.pseudo) {
          // A IP voltou: os sem-horário são identificados a sério.
          const v = vehicleOf(t);
          if (v) ident.unbind(v, trips);
          trips.delete(t.id);
        }
    ident.run(trips, { now, ipUp: up, onGhost, placeOf: (t, ts) => (t.view && t.view.ev.departed && !t.view.ev.finished ? clock.expected(t, ts) : null) });

    const src = { ipUp: up, ipDark: !!(ip && ip.isDark && ip.isDark()), gpsUp: !!tmlUp(), ipLateMs: ipLateMs() };
    for (const t of trips.values()) {
      if (t.suppressed && !t.done) comeBack(t, now);
      if (t.done || t.suppressed || !t.view) continue;
      const v = vehicleOf(t);
      if (v) {
        applyEvents(t, v, now);
        keepTrack(t, v);
      }
      const o = atOriginOf(t, now);
      // Ao sair há uns segundos em que já não está na origem e ainda não se
      // sabe que partiu: não pode desaparecer do mapa.
      if (o) t.originAt = now;
      t.atOrigin = !t.view.ev.departed && now - (t.originAt || 0) < L.PONTO_FRESCO;
      if ((t.view.ev.departed || t.atOrigin) && !t.view.ev.finished) {
        clock.update(t, now, t.atOrigin, o || vehicleOf(t));
        marker.update(t, now, aheadMs);
        refresh(t, now); // com o desvio que o relógio mediu
      }
      exceptions.step(t, now, src);
      if (t.ghost) t.mark = null; // se voltar, volta no sítio certo
      if (analytics && t.view.ev.departed)
        for (let i = t.view.ev.passed; i < t.nodes.length; i++) {
          const p = t.view.pred[i];
          if (p) analytics.tryRecordSnapshot(t.id, t.nodes[i].key, t.dir, p.arr, now, false, true);
        }
      if (t.pseudo) {
        const x = vehicleOf(t);
        if (!x || now - x.recvTs > 10 * L.MIN || t.view.ev.finished) trips.delete(t.id);
        continue;
      }
      endStep(t, now);
    }
    watchSources(now);
    if (ip && !passive) poll(list, now);
    if (memory && now - savedAt >= SAVE_MS) {
      savedAt = now;
      memory.save(snapshot(now));
    }
  };

  // ─── LEITURA (nunca altera nada) ────────────────────────────────────────
  const originBoarding = (t) => !!t.atOrigin && !t.suppressed && !t.done && !t.view.ev.departed;

  /** "programado" | "ativo" | "ghost" | "suprimido" | "realizado" | "seminfo" */
  const stateOf = (t, now) => {
    if (t.suppressed) return "suprimido";
    if (t.done || (t.view && t.view.ev.finished)) return t.noInfo ? "seminfo" : "realizado";
    if (t.ghost) return t.ghost.lost ? "seminfo" : "ghost";
    if (t.view.ev.departed) return "ativo";
    // Sem IP, um comboio que ninguém viu continua programado.
    if (!ipUp()) return t.atOrigin ? "ativo" : "programado";
    return now >= first(t).depS - L.LISTA_ANTES || t.isExtra ? "ativo" : "programado";
  };

  const mode = (now = now0 ? now0() : lastSeen()) => {
    const a = ipUp();
    const b = !!tmlUp();
    if (a || b) return a && b ? "ip+gps" : a ? "ip" : "gps";
    return now - Math.max(lastIpOk, lastGps) < L.SEM_FONTES ? "modelo" : "nenhum";
  };
  const lastSeen = () => Math.max(lastIpOk, lastGps);

  return {
    tick, reset, onIp, onGps, mode, stateOf, originBoarding,
    trips: () => trips,
    day: () => day,
    ipOk: ipUp,
    ipFrozen: () => quiet.ipAll,
    gpsFrozen: () => quiet.gpsAll,
    frozenTrips: () => ({ ip: quiet.ip, gps: quiet.gps }),
    ponteSemSinal: () => [...trips.values()].filter((t) => !t.done && t.semSinal).map((t) => t.id),
    ipLagStats: () => ({ medianaS: Math.round(ipLag(0.5) / L.S), p90S: Math.round(ipLag(0.9) / L.S), amostras: lagSamples.length }),
    positionOf: (t, now) => {
      if (t.done || t.suppressed || t.ghost || !t.view || t.view.ev.finished || !(t.view.ev.departed || t.atOrigin)) return null;
      return marker.output(t, now);
    },
    discountS: delayDiscountS,
    idle: (now) => {
      const h = new Date(now).getHours();
      if (h < 2 || h > 4) return false;
      return ![...trips.values()].some((t) => !t.done && t.view && t.view.ev.departed);
    },
    save: (now) => memory && day && memory.save(snapshot(now), true),
    gps,
    matcher: { stats: ident.stats, lagMs: ident.lagMs, trueTs: ident.trueTs },
  };
};

module.exports = { createMotor };
