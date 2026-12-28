"use strict";
/**
 * engine.js — Motor da v2.
 *
 *   A IP diz o que ACONTECEU · o modelo diz onde o comboio DEVE estar ·
 *   o GPS confirma, desmente, ou substitui a IP quando ela falha.
 *
 * tick(now) corre 1×/s e é barato: só pede à IP os comboios cuja janela abriu.
 * Com o mesmo `now` e os mesmos dados dá sempre o mesmo resultado (testável).
 */
const { opDate, fmtDate } = require("../core/dates.js");
const { keysFor } = require("../core/stations.js");
const { evaluate, predict, arrOf, depOf } = require("./delay-rule.js");
const { createTurnaround } = require("./turnaround.js");
const { createLink, listed, missing } = require("../estacoes/ligar.js");

const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;

// Verificações antes da partida (além da varredura do dia).
const PRE_CHECKS = [120 * MIN, 60 * MIN, 20 * MIN, 5 * MIN];
const POLL_MS = 15 * S;
const MIN_STOP_MS = 35 * S;
const PUBLISH_ARR_MS = 25 * S; // a IP não publica mais cedo (ver nucleo/limites.js)
const PUBLISH_DEP_MS = 65 * S;
const SUPPRESSED_RECHECK_MS = 10 * MIN;
const NOT_FOUND_CONFIRM = 5;
const WINDOW_BEFORE_MS = 5 * MIN; // entra na lista 5 min antes de partir
const WINDOW_AFTER_MS = 120 * MIN;
const IP_FRESH_MS = 45 * S;
const FROZEN_MS = 2 * MIN; // regra: 2 min sem informar = fonte congelada
const FROZEN_TRIPS = 3; // comboios congelados ao mesmo tempo → é a fonte toda
const IP_LAG_DEFAULT_MS = 150 * S; // até haver medições
const IP_LAG_MIN_SAMPLES = 20;
const GHOST_STAGE1_MIN = 5;
const GHOST_STAGE2_MIN = 15;
const GHOST_STAGE3_MIN = 60;
const GHOST_MOVED_M = 50;
const PROTECT_STALL_MS = 15 * MIN;
const MOVING_MPS = 1.4;
const GPS_ONLY_LOST_MS = 5 * MIN;
// Ponte 25 de Abril: sem GPS durante 5–7 min, e é normal.
const BRIDGE = new Set(["campolide", "pragal"]);
const BRIDGE_MAX_MS = 7 * MIN;
const BRIDGE_BLIND_MS = 100 * S; // a partir daqui o ponto do GPS já não vale
const BRIDGE_BLIND_STATION_MS = 130 * S; // (na estação antes da ponte)
const BRIDGE_KEEP_MS = 10 * MIN;
const TERMINALS = new Set(["setubal", "coina", "roma_areeiro"]);

const createEngine = ({ schedule, line, observer, matcher, positioner, ip, tmlUp, analytics, probe = null, clock = null, boards = null, finals = null, delayDiscountS = 0, log = console }) => {
  const turnaround = createTurnaround(schedule);
  const link = boards && createLink(boards);
  let trips = new Map();
  let day = null;
  let lastReset = null;
  let ghostSeq = 99001;
  let ipFrozen = false;
  let gpsFrozen = false;
  // A IP publica as horas (certas) com atraso, por vezes > 1 min. Mede-se em
  // contínuo; o p90 é o tempo que se espera antes de estranhar o silêncio.
  const lagSamples = [];
  const ipLag = (p) => {
    if (lagSamples.length < IP_LAG_MIN_SAMPLES) return IP_LAG_DEFAULT_MS;
    const a = [...lagSamples].sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(a.length * p))];
  };
  const ipLateMs = () => Math.max(20 * S, Math.min(3 * MIN, ipLag(0.9) + 10 * S));
  // A IP demora muitas vezes mais de 2 min SEM estar congelada (22/12: p90 de
  // 147 s). Os 2 min contam, mas nunca menos do que o costume dela.
  const ipFrozenMs = () => Math.max(FROZEN_MS, ipLateMs() + 30 * S);
  let lastPing = 0;
  let suprLogged = false;
  let midnightShift = 0; // 0 = runDate é o dia civil; 1 = o dia operacional
  const unknown = new Map(); // nº do GPS fora do horário → próxima tentativa

  // ─── VIAGENS ────────────────────────────────────────────────────────────
  const newTrip = (p) => ({
    ...p,
    base: p.nodes.map((n) => n.key), // percurso normal
    nodes: p.nodes.map((n) => ({ ...n, arrR: null, depR: null, arrG: null, depG: null, line: null })),
    skipped: [...(p.declaredSkipped || [])],
    suppressed: !!p.declaredSuppressed,
    locked: !!p.declaredSuppressed, // decisão manual: não se pergunta à IP
    done: false,
    noInfo: false,
    verify: false, // acabou antes de arrancarmos: confirma-se uma vez na IP
    quadro: null, // o que diz o quadro da estação onde termina (estacoes/ligar.js)
    fromIp: false,
    snapAt: 0,
    snapTry: 0,
    notFound: 0,
    nextPoll: 0,
    inflight: false,
    vehicleId: null,
    inferred: -1,
    ghost: null,
    ghostFinal: false,
    protectedAt: 0,
    perturb: false,
    behindS: 0,
    pos: null,
    view: null,
  });

  const loadDay = (d, now) => {
    trips = new Map();
    day = d;
    for (const p of schedule.buildDay(d)) trips.set(p.id, newTrip(p));
    // Arranque a meio do dia: o que já devia ter acabado há muito não se pede.
    // Primeiro os que estão em viagem, depois os próximos, depois o resto.
    let n = 0;
    const ended = finals ? finals.load(d) : {};
    const far = (t) => {
      const a = t.nodes[0].depS;
      const b = t.nodes[t.nodes.length - 1].arrS;
      return now < a ? a - now : now > b ? now - b : 0;
    };
    for (const t of [...trips.values()].sort((a, b) => far(a) - far(b))) {
      const end = t.nodes[t.nodes.length - 1].arrS;
      if (!t.isExtra && now > end + 90 * MIN) {
        t.done = true;
        if (ended[t.id] === "S") t.suppressed = true;
        else if (finals && !ended[t.id] && !t.locked) {
          t.verify = true;
          t.nextPoll = now + n++ * 400;
        }
      }
      // Em viagem (arranque a meio do dia): já. Os outros, varredura espaçada.
      else if (!t.locked) t.nextPoll = inService(t, now) ? now : now + n++ * 400;
    }
    log.log(`[V2] Dia ${d}: ${trips.size} comboios (${n} por verificar na IP).`);
  };

  const reset = () => {
    trips = new Map();
    day = null;
    observer.reset();
    unknown.clear();
    ghostSeq = 99001;
    ipFrozen = false;
    gpsFrozen = false;
  };

  const first = (t) => t.nodes[0];
  const last = (t) => t.nodes[t.nodes.length - 1];
  /** Pelo horário, está em viagem (ou quase a partir)? */
  const inService = (t, now) => first(t).depS != null && now > first(t).depS - 10 * MIN && now < last(t).arrS + 30 * MIN;

  // ─── IP ─────────────────────────────────────────────────────────────────
  const ipOk = () => !!ip && ip.isUp() && !ipFrozen;

  const runDateOf = (t) => {
    const civil = t.runDate;
    if (civil === t.opDate || !midnightShift) return civil;
    return t.opDate;
  };

  const applySnapshot = (t, d, now) => {
    if (d.suppressed) {
      if (!suprLogged) {
        suprLogged = true;
        log.log(`[IP] 1.º SUPRIMIDO real visto: ${t.id}, situação "${d.situation}". Confirmar.`);
      }
      setSuppressed(t, now, "IP");
      t.snapAt = now;
      return;
    }
    if (t.suppressed && !t.locked && !t.ghostFinal) {
      t.suppressed = false;
      log.log(`[IP] ${t.id} já não está suprimido.`);
    }
    const old = new Map(t.nodes.map((n) => [n.key, n]));
    const gap = t.prevSnapAt ? now - t.prevSnapAt : null; // há quanto tempo não perguntávamos
    const news = [];
    const nodes = d.nodes.map((n) => {
      const o = old.get(n.key);
      // Uma hora real já conhecida não desaparece por uma resposta incompleta.
      const arrR = n.arrR ?? (o && o.arrR) ?? null;
      const depR = n.depR ?? (o && o.depR) ?? null;
      if (arrR != null && !(o && o.arrR)) news.push({ key: n.key, arrR });
      if (probe) {
        if (arrR != null && !(o && o.arrR)) probe.ip(t, n.key, "arr", arrR, now, gap);
        if (depR != null && !(o && o.depR)) probe.ip(t, n.key, "dep", depR, now, gap);
      }
      if ((arrR != null && !(o && o.arrR)) || (depR != null && !(o && o.depR))) {
        for (const [x, had] of [[arrR, o && o.arrR], [depR, o && o.depR]])
          // Só conta se andávamos a perguntar: senão mede-se a nossa espera.
          if (x != null && !had && t.prevSnapAt && x > t.prevSnapAt - 5 * MIN && now - t.prevSnapAt <= 35 * S) {
            lagSamples.push(Math.max(0, now - x));
            if (lagSamples.length > 200) lagSamples.shift();
          }
        const ts = Math.max(arrR ?? 0, depR ?? 0);
        if (ipFrozen && now - ts < 2 * MIN) {
          ipFrozen = false;
          log.log("[IP] Voltou a registar passagens. IP outra vez como principal.");
        }
      }
      return { key: n.key, arrS: n.arrS, depS: n.depS, arrR, depR, arrG: o ? o.arrG : null, depG: o ? o.depG : null, line: n.line ?? (o ? o.line : null) };
    });
    if (!t.fromIp && t.isExtra && !t.base.includes(last({ nodes }).key)) t.base = nodes.map((n) => n.key);
    t.nodes = nodes;
    t.dir = d.dir;
    t.fromIp = true;
    t.prevSnapAt = now;
    t.snapAt = now;
    t.notFound = 0;
    const served = new Set(nodes.map((n) => n.key));
    const missing = t.base.filter((k) => !served.has(k));
    t.skipped = [...new Set([...missing, ...(t.declaredSkipped || [])])];
    if (analytics && t.view)
      for (const x of news) analytics.recordArrival(t.id, x.key, t.dir, x.arrR, t.view.turn > 0);
  };

  /** A resposta é mesmo do dia que queremos? (data errada devolve outro dia) */
  const sameDay = (t, d) => {
    for (const n of d.nodes) {
      const mine = t.nodes.find((x) => x.key === n.key);
      if (mine && mine.depS != null) return Math.abs(mine.depS - n.depS) <= 3 * H;
    }
    return false;
  };

  const gpsSees = (t, now) => {
    if (t.vehicleId && observer.isFresh(observer.get(t.vehicleId), now)) return true;
    const v = observer.get(t.id);
    return observer.isFresh(v, now) && (v.dir === null || v.dir === t.dir) && now > first(t).depS - 15 * MIN;
  };

  const setSuppressed = (t, now, why) => {
    if (!t.suppressed) log.log(`[V2] ${t.id} suprimido (${why}).`);
    t.suppressed = true;
    t.ghost = null;
    t.perturb = false;
    t.nextPoll = planPoll(t, now);
    if (t.vehicleId) {
      const v = observer.get(t.vehicleId);
      if (v) matcher.unbind(v, trips);
    }
  };

  const request = async (t, now) => {
    t.inflight = true;
    t.snapTry = now;
    const date = runDateOf(t);
    const live = !t.suppressed && ((!!t.view && t.view.ev.departed) || inService(t, now));
    const r = await ip.getTrain(t.id, date, live);
    t.inflight = false;
    if (trips.get(t.id) !== t) return; // o dia mudou entretanto
    const at = clock ? clock() : now; // com fila, a resposta chega depois do pedido
    if (r.kind === "ok") t.verify = false;
    if (r.kind === "ok" && sameDay(t, r.data)) {
      applySnapshot(t, r.data, at);
    } else if ((r.kind === "ok" || r.kind === "notfound") && t.runDate !== t.opDate && !t.triedOther) {
      // Parte depois da meia-noite: tentar a outra data, uma vez.
      t.triedOther = true;
      midnightShift = date === t.opDate ? 0 : 1; // o contrário da que falhou
      t.nextPoll = at + S;
      return;
    } else if (r.kind === "ok") {
      log.error(`[IP] ${t.id}: resposta de outro dia (pedido ${date}). Ignorada.`);
      t.nextPoll = at + 5 * MIN;
      return;
    } else if (r.kind === "notfound") {
      // 404 = o número não existe nesse dia. Só passa a suprimido com 5
      // seguidos, a IP a responder bem a outros, e o GPS sem o ver.
      if (!t.notFound++) t.notFoundAt = at;
      const [limit, during] = missing(t) ? [2, MIN] : [NOT_FOUND_CONFIRM, 4 * MIN]; // também falta no quadro da estação
      const enough = t.notFound >= limit && at - t.notFoundAt >= during;
      if (enough && ip.provenAlive(t.notFoundAt) && !gpsSees(t, at) && !t.isExtra)
        return setSuppressed(t, at, `${t.notFound} × 404`);
      t.nextPoll = at + (enough ? 5 * MIN : inService(t, at) ? POLL_MS : MIN);
      return;
    } else if (r.kind === "dark") {
      t.nextPoll = at + (inService(t, at) ? 4 * S : MIN); // o cliente só deixa passar um de cada vez
      return;
    } else {
      // 200 sem dados: costuma passar logo.
      t.nextPoll = at + (r.kind === "error" ? 30 * S : r.kind === "invalid" && inService(t, at) ? POLL_MS : MIN);
      return;
    }
    refresh(t, at);
    t.nextPoll = planPoll(t, at);
  };

  /** Passagem mais ANTIGA que o GPS deu e a IP ainda não (0 = nenhuma). */
  const pendingProv = (t) => {
    let old = 0;
    for (let i = t.nodes.length - 1; i >= 0; i--) {
      const n = t.nodes[i];
      if (n.depR) break;
      if (n.depG) old = n.depG;
      if (n.arrR) break;
      if (n.arrG) old = n.arrG;
    }
    return old;
  };

  /** Quando voltar a perguntar por este comboio. */
  const planPoll = (t, now) => {
    if (t.done || t.locked || t.ghostFinal || t.pseudo) return Infinity;
    if (t.suppressed) {
      const a = first(t).depS - WINDOW_BEFORE_MS;
      if (now >= a) return now > last(t).arrS ? Infinity : now + SUPPRESSED_RECHECK_MS;
      const next = PRE_CHECKS.map((x) => first(t).depS - x).find((x) => x > now);
      return next ?? now + SUPPRESSED_RECHECK_MS;
    }
    const { ev, pred0 } = t.view;
    const slow = ip.pressure() > 0.92 ? 2 : 1;
    const step = (ms) => now + ms * slow;
    if (t.ghost) return step(MIN);
    const prov = pendingProv(t); // à espera que a IP confirme o GPS
    const seenDep = prov && t.nodes.some((n) => n.depG === prov); // e não uma chegada
    if (prov) return Math.max(step(now - prov > FROZEN_MS ? 30 * S : 25 * S), seenDep ? prov + PUBLISH_DEP_MS : 0);
    if (t.view.ev.finished) return step(POLL_MS);

    if (!ev.departed) {
      const dep = first(t).depS;
      if (ev.boarding < 0) {
        const next = PRE_CHECKS.map((x) => dep - x).find((x) => x > now);
        if (next) return next;
      }
      const exp = dep + Math.max(0, (t.view.turn || 0) - 60) * S;
      if (now < exp + PUBLISH_DEP_MS) return exp + PUBLISH_DEP_MS;
      const late = now - exp;
      return step(late > 20 * MIN ? MIN : late > 5 * MIN ? 30 * S : POLL_MS);
    }
    const p = pred0[ev.passed];
    if (!p) return step(POLL_MS);
    let open;
    if (ev.boarding >= 0) {
      // Pode sair uns segundos antes do previsto se estiver a recuperar.
      const n = t.nodes[ev.boarding];
      open = Math.max(n.depS, (arrOf(n) || now) + 35 * S, p.dep - 25 * S) + PUBLISH_DEP_MS;
    } else {
      // Quanto mais atrasado, mais pode recuperar no troço (até ~1 min).
      const lead = Math.max(15, Math.min(60, ev.delay * 0.2)) * S;
      open = p.arr - lead;
      // O GPS mostra quanto vai atrás ou à frente: a janela acompanha.
      const sh = t.pos && t.pos.checked && now - t.pos.checked < MIN ? t.pos.shift : null;
      if (sh != null) open = p.arr + sh - 15 * S;
      open += PUBLISH_ARR_MS;
    }
    if (now < open) return open;
    if (t.pos && t.pos.mode === "parado") return step(45 * S);
    return step(now - p.dep > 3 * MIN ? 30 * S : POLL_MS);
  };

  // ─── PONTE 25 DE ABRIL ──────────────────────────────────────────────────
  /** "troco" entre Campolide e Pragal · "estacao" na última antes dela · null */
  const onBridge = (t) => {
    const ev = t.view && t.view.ev;
    if (!ev || !ev.departed || ev.finished) return null;
    const i = ev.passed;
    const k = (n) => t.nodes[n] && BRIDGE.has(t.nodes[n].key);
    if (ev.boarding >= 0) return k(i) && k(i + 1) ? "estacao" : null;
    return k(i - 1) && k(i) ? "troco" : null;
  };
  /** O GPS deste comboio não vale agora por causa da ponte? */
  const bridgeBlind = (t, now) => {
    const b = onBridge(t);
    const v = b && t.vehicleId && observer.get(t.vehicleId);
    return !!v && now - v.moveTs > (b === "troco" ? BRIDGE_BLIND_MS : BRIDGE_BLIND_STATION_MS);
  };
  /**
   * Mais de 7 min sem sinal, já depois da hora de chegar (mais o que a IP
   * costuma demorar), e sem chegada à estação seguinte: pode ter mesmo parado. (Se a IP o der lá, foi o GPS que
   * congelou, e disso trata o freezeStep.)
   */
  const bridgeOverdue = (t, now) => {
    if (onBridge(t) !== "troco") return false;
    const v = t.vehicleId && observer.get(t.vehicleId);
    const p = t.view.pred0[t.view.ev.passed];
    return !!v && !!p && now - v.moveTs > BRIDGE_MAX_MS && now > p.arr + ipLateMs();
  };

  // ─── GPS → HORAS PROVISÓRIAS ────────────────────────────────────────────
  // Só para comboios já identificados. Com a IP a funcionar, uma hora do GPS
  // só entra se a IP foi consultada DEPOIS do acontecimento e não o tem.
  const applyGps = (t, now) => {
    const v = t.vehicleId && observer.get(t.vehicleId);
    if (!v) return;
    const ok = ipOk();
    const n0 = first(t);
    for (const e of v.events) {
      if (e.dir !== t.dir) continue;
      const i = t.nodes.findIndex((n) => n.key === e.key);
      if (i < 0) continue;
      const n = t.nodes[i];
      if (probe && !e.probed && !e.late && v.confirms >= 1 && (n0.depS == null || matcher.trueTs(e) >= n0.depS - 2 * MIN)) {
        e.probed = true;
        probe.gps(t, e.key, e.type, matcher.trueTs(e), e.recv);
      }
      const isArr = e.type === "arr";
      if (e.late && t.view.ev.boarding === i) continue;
      if (isArr ? i === 0 || n.arrR != null || n.arrG != null : i === t.nodes.length - 1 || n.depR != null || n.depG != null) continue;
      if (i < t.view.ev.last) continue; // já há horas depois desta
      let ts = matcher.trueTs(e);
      if (n0.depS != null && ts < n0.depS - 2 * MIN) continue; // antes do serviço
      // Uma partida não se perde por a hora estimada cair antes da chegada.
      if (!isArr && arrOf(n) != null && ts < arrOf(n) + MIN_STOP_MS) {
        if (e.recv < arrOf(n)) continue;
        ts = Math.max(ts, Math.min(arrOf(n) + MIN_STOP_MS, e.recv));
      }
      // Vale o PRIMEIRO a saber. A hora do GPS (já descontado o atraso dele)
      // é provisória: a da IP substitui-a quando chegar.
      if (ok && !(v.confirms >= 1) && v.id !== t.id) continue;
      if (isArr) n.arrG = ts;
      else n.depG = ts;
      t.view = null;
      refresh(t, now);
    }
    // O que ficou para trás do GPS já passou, mesmo sem hora e com a IP calada
    // (ex.: o sinal voltou já depois da estação). Basta uma fonte dizê-lo.
    if ((!ok || v.confirms >= 1 || v.id === t.id) && observer.isFresh(v, now) && v.dir === t.dir) {
      const s = line.signOf(t.dir);
      let k = -1;
      t.nodes.forEach((n, i) => {
        const st = line.stations[n.key];
        if ((v.m - (s > 0 ? st.hi : st.lo)) * s > 0) k = i;
      });
      if (k >= t.view.ev.passed && k < t.nodes.length - 1 && k > t.inferred && (first(t).depS == null || now > first(t).depS)) {
        t.inferred = k;
        refresh(t, now);
      }
    }
  };

  /**
   * Congelamento, comboio a comboio: um acontecimento que uma fonte já deu e a
   * outra não deu ao fim de 2 min. Passa quando a fonte voltar a informar.
   *   IP:  o GPS viu, e perguntámos à IP já depois dos 2 min.
   *   GPS: a IP registou, e o veículo identificado não o mostrou.
   */
  const freezeStep = (t, now) => {
    const f = t.frozen || (t.frozen = { ip: false, gps: false });
    const prov = pendingProv(t);
    const wasIp = f.ip;
    const lim = ipFrozenMs();
    f.ip = !!prov && now - prov > lim && t.snapAt >= prov + lim;
    if (f.ip && !wasIp) log.log(`[IP] ${t.id}: congelada (${Math.round(lim / S)} s sem registar o que o GPS viu).`);

    const wasGps = f.gps;
    const v = t.vehicleId && observer.get(t.vehicleId);
    f.gps = false;
    // Na ponte, falta de GPS não é congelamento.
    if (v && onBridge(t) !== "troco") {
      const from = Math.max(v.firstTs, v.regainTs) + MIN;
      let ev = null; // último acontecimento da IP com mais de 2 min
      for (const n of t.nodes)
        for (const [type, x] of [["arr", n.arrR], ["dep", n.depR]])
          if (x && now - x > FROZEN_MS && x > from && (!ev || x > ev.x)) ev = { x, type, key: n.key };
      if (ev) f.gps = !v.events.some((e) => e.dir === t.dir && (matcher.trueTs(e) >= ev.x - FROZEN_MS) && (e.key === ev.key ? e.type === ev.type || e.type === "dep" : matcher.trueTs(e) > ev.x));
    }
    if (f.gps && !wasGps) log.log(`[GPS] ${t.id}: congelado (mais de 2 min sem mostrar o que a IP registou).`);
  };

  /** 3 comboios congelados ao mesmo tempo, e metade dos comparáveis → a fonte. */
  const checkFrozen = () => {
    if (!ip) return;
    let nIp = 0;
    let nGps = 0;
    let both = 0;
    for (const t of trips.values()) {
      if (t.done || !t.frozen || !t.view.ev.departed || !t.vehicleId) continue;
      both++;
      if (t.frozen.ip) nIp++;
      if (t.frozen.gps) nGps++;
    }
    if (!ipFrozen && nIp >= FROZEN_TRIPS && nIp * 2 >= both) {
      ipFrozen = true;
      log.error(`[IP] CONGELADA: ${nIp} de ${both} comboios. Modo só-GPS.`);
    }
    const g = nGps >= FROZEN_TRIPS && nGps * 2 >= both;
    if (g !== gpsFrozen) log.error(g ? `[GPS] CONGELADO: ${nGps} de ${both} comboios. Modo só-IP.` : "[GPS] Voltou a mostrar passagens.");
    gpsFrozen = g;
  };

  // ─── VISTA (tudo o que se deduz das horas) ──────────────────────────────
  const refresh = (t, now) => {
    const ev = evaluate(t.nodes, t.inferred);
    const turn = ev.departed || ev.boarding >= 0 ? 0 : turnaround(t, trips);
    const delay = ev.departed || ev.boarding >= 0 ? ev.delay : turn;
    const pred0 = predict(t.nodes, ev.passed, { delay });
    // Já devia ter partido e não partiu: o atraso sobe, mas só até à última
    // PROVA de que continua lá (consulta recente à IP, ou GPS).
    let floorAt = null;
    const p = pred0[ev.passed];
    if (p && !ev.finished && !t.suppressed) {
      const v = t.vehicleId && observer.get(t.vehicleId);
      let proof = t.snapAt && now - t.snapAt <= IP_FRESH_MS * (t.nextPoll - t.snapAt > IP_FRESH_MS ? 3 : 1) ? now - ipLateMs() : t.snapAt ? t.snapAt - ipLateMs() : null;
      if (observer.isFresh(v, now) && !bridgeBlind(t, now) && (!ipOk() || (ev.boarding >= 0 && line.stationAt(v.m) === t.nodes[ev.boarding].key))) proof = Math.max(proof || 0, v.ts - matcher.lagMs());
      if (proof && proof > p.dep) floorAt = proof;
    }
    const pred = predict(t.nodes, ev.passed, { delay, shiftS: ev.boarding < 0 && ev.departed ? t.behindS : 0, floorAt });
    t.view = { ev, turn, pred0, pred, at: now };
    // No terminal espera-se pela outra fonte (até 2 min) antes de fechar: a hora
    // da IP é a que conta, e só com as duas se mede o atraso de cada uma.
    if (ev.finished && !t.done) {
      const e = last(t);
      const v = t.vehicleId && observer.get(t.vehicleId);
      const seen = !v || v.events.some((x) => x.type === "arr" && x.key === e.key && x.dir === t.dir);
      if ((e.arrR && seen) || !ipOk() || now - (e.arrR || e.arrG || 0) > FROZEN_MS + 30 * S) finish(t);
    }
  };

  const finish = (t) => {
    t.done = true;
    t.perturb = false;
    t.ghost = null;
    const v = t.vehicleId && observer.get(t.vehicleId);
    if (v) {
      matcher.unbind(v, trips);
      v.minTs = v.ts; // o que fez até aqui era deste serviço
    }
    if (analytics) analytics.cleanupTrain(t.id);
  };

  // ─── GHOST (mesmos tempos da v1) ────────────────────────────────────────
  const gpsVerdict = (t, now) => {
    const v = t.vehicleId && observer.get(t.vehicleId);
    if (observer.isFresh(v, now)) return observer.speed(v) > MOVING_MPS ? "moving" : "unknown";
    if (onBridge(t)) return "unknown"; // sem GPS na ponte é normal
    // "Ausente" só se TODOS os veículos vivos estiverem identificados: com
    // números errados, o comboio pode estar lá com outro nome.
    // (Os parados num terminal estão entre serviços e não contam.)
    const live = observer.all().filter((x) => observer.isFresh(x, now));
    const doubt = live.some((x) => !x.tripId && !(TERMINALS.has(line.stationAt(x.m)) && observer.stoppedFor(x) > MIN));
    return live.length && !doubt && !gpsSees(t, now) ? "absent" : "unknown";
  };

  const countEvents = (t) => t.nodes.reduce((a, n) => a + (arrOf(n) != null) + (depOf(n) != null), 0);

  const ghostStep = (t, now) => {
    const { ev, pred0 } = t.view;
    t.perturb = false;
    if (!ev.departed || ev.finished || t.done || t.suppressed || t.pseudo || !ipOk()) return;
    const p = pred0[ev.passed];
    if (!p) return;
    const late = (now - p.dep) / MIN; // pela hora ORIGINAL, sem o atraso a subir
    const v = t.vehicleId && observer.get(t.vehicleId);
    const fresh = observer.isFresh(v, now);

    if (t.ghost) {
      const g = t.ghost;
      const n = countEvents(t);
      const moved = fresh && (g.m == null ? ((g.m = v.m), false) : Math.abs(v.m - g.m) > GHOST_MOVED_M);
      if (n > g.events || moved) {
        log.log(`[GHOST] ${t.id} voltou (${moved ? "anda no GPS" : "nova passagem"}).`);
        t.ghost = null;
        if (moved) t.protectedAt = now;
      } else if ((now - g.expected) / MIN >= GHOST_STAGE3_MIN && !listed(t)) {
        t.ghostFinal = true;
        setSuppressed(t, now, "60 min sem progressão");
      }
      return;
    }
    if (late < GHOST_STAGE1_MIN) return;
    const verdict = gpsVerdict(t, now);
    if (verdict === "moving") t.protectedAt = now;
    if (t.protectedAt && now - t.protectedAt < PROTECT_STALL_MS) {
      if (verdict !== "moving") t.perturb = true;
      return;
    }
    // Ainda no quadro da estação onde termina: anda, não sai antes dos 60 min.
    if (listed(t) && late < GHOST_STAGE3_MIN) {
      t.perturb = true;
      return;
    }
    if (late >= GHOST_STAGE2_MIN || verdict === "absent") {
      log.log(`[GHOST] ${t.id}: ${late.toFixed(0)} min sem progressão (${verdict}). Sai da lista.`);
      t.ghost = { expected: p.dep, events: countEvents(t), m: fresh ? v.m : null };
      t.nextPoll = Math.min(t.nextPoll, now + MIN);
    } else t.perturb = true;
  };

  // ─── EXTRAS E SEM HORÁRIO ───────────────────────────────────────────────
  /** Nº do GPS fora do horário: se a IP o conhecer, é um extra. */
  const discover = async (now) => {
    if (!ipOk()) return;
    const found = observer.all().filter((v) => !v.tripId && /^\d{3,6}$/.test(v.id)).map((v) => ({ id: v.id, date: fmtDate(now) }));
    if (link) found.push(...link.extras(day, trips, now));
    for (const { id, date } of found) {
      if (trips.has(id) || now < (unknown.get(id) || 0)) continue;
      unknown.set(id, now + 9 * MIN);
      const r = await ip.getTrain(id, date);
      if (r.kind !== "ok" || trips.has(id) || !/fertagus/i.test(r.data.operator)) continue;
      const d = r.data;
      if (opDate(d.nodes[0].depS) !== day) continue; // é de outro dia de serviço
      const t = newTrip({
        id, dir: d.dir, runDate: date, opDate: day, isExtra: true,
        nodes: d.nodes.map((n) => ({ key: n.key, arrS: n.arrS, depS: n.depS })),
      });
      trips.set(t.id, t);
      applySnapshot(t, d, now);
      refresh(t, now);
      t.nextPoll = planPoll(t, now);
      log.log(`[V2] Extra ${t.id} confirmado na IP.`);
    }
  };

  const onGhost = (v, dir) => {
    const t = newTrip({
      id: String(ghostSeq++), dir, runDate: day, opDate: day, isExtra: true,
      nodes: keysFor(dir).map((key) => ({ key, arrS: null, depS: null })),
    });
    t.pseudo = true;
    t.nextPoll = Infinity;
    trips.set(t.id, t);
    refresh(t, v.recvTs);
    return t;
  };

  /** Quadros das estações terminais: ver estacoes/ligar.js. */
  const boardStep = (t, now) => {
    const act = link.step(t, now, () => gpsSees(t, now));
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

  // ─── CICLO ──────────────────────────────────────────────────────────────
  const tick = (now) => {
    const hour = new Date(now).getHours();
    if (hour === 4) {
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

    const ok = ipOk();
    // Primeiro sentido Lisboa: o turnaround da Margem depende deles.
    const list = [...trips.values()].sort((a, b) => (a.dir === b.dir ? 0 : a.dir === "lisboa" ? -1 : 1));
    for (const t of list) if (!t.view || (!t.done && now >= first(t).depS - H)) refresh(t, now);
    if (link) for (const t of list) boardStep(t, now);

    if (ok)
      for (const t of list)
        if (t.pseudo) {
          // A IP voltou: os sem-horário são identificados a sério.
          const v = observer.get(t.vehicleId);
          if (v) matcher.unbind(v, trips);
          trips.delete(t.id);
        }
    // Onde devia estar o comboio t no instante ts, pelas horas da IP (m na linha).
    const placeOf = (t, ts) =>
      t.fromIp && t.view && t.view.ev.departed && !t.view.ev.finished ? positioner.model(t, ts, {}) * line.signOf(t.dir) : null;
    matcher.run(trips, { now, ipOk: ok, onGhost, placeOf });

    for (const t of list) {
      if (t.done || t.suppressed || !trips.has(t.id)) continue;
      applyGps(t, now);
      if (t.done) continue;
      const active = t.view.ev.departed || t.vehicleId;
      if (!t.view.ev.departed && originBoarding(t, now)) {
        t.pos = t.pos || { mode: "modelo", fix: 0 };
        t.pos.q = line.stations[first(t).key].m * line.signOf(t.dir);
        t.pos.checked = t.pos.real = now;
      }
      if (active) {
        if (ok) freezeStep(t, now);
        t.semSinal = bridgeOverdue(t, now);
        positioner.update(t, now, t.semSinal ? 0 : ipLateMs(), bridgeBlind(t, now) || !!(ok && t.frozen && t.frozen.gps), onBridge(t) === "troco");
        refresh(t, now); // com o que a posição mudou (parado na linha)
      }
      ghostStep(t, now);
      if (t.semSinal && !t.ghost) t.perturb = true;
      if (analytics && t.view.ev.departed)
        for (let i = t.view.ev.passed; i < t.nodes.length; i++) {
          const p = t.view.pred[i];
          if (p) analytics.tryRecordSnapshot(t.id, t.nodes[i].key, t.dir, p.arr, now, false, true);
        }
      if (t.pseudo) {
        const v = observer.get(t.vehicleId);
        if (!v || now - v.recvTs > 10 * MIN) trips.delete(t.id);
        continue;
      }
      // Fim da janela sem chegar ao terminal.
      const end = last(t).arrS;
      const never = !t.view.ev.departed;
      // Sem ainda ter resposta da IP (arranque), espera-se por ela.
      const soon = never && !listed(t) && (t.snapAt || !ok);
      if (now > end + (soon ? 30 * MIN : WINDOW_AFTER_MS) && !gpsSees(t, now)) {
        t.noInfo = never;
        finish(t);
      }
    }
    if (ok) checkFrozen();
    schedulePolls(list, now, ok);
    if (ok) discover(now).catch((e) => log.error("[V2] discover:", e.message));
  };

  const schedulePolls = (list, now, ok) => {
    if (!ip) return;
    const go = (t) => request(t, now).catch((e) => {
      t.inflight = false;
      t.nextPoll = now + 30 * S;
      log.error(`[V2] ${t.id}: ${e.message}`);
    });
    if (!ok) {
      // Em baixo ou congelada: um pedido de teste de 2 em 2 min (30 s se for
      // só congelada, para apanhar logo a recuperação).
      if (now - lastPing < (ipFrozen && ip.isUp() ? 30 * S : 2 * MIN)) return;
      lastPing = now;
      const live = list.filter((t) => !t.done && !t.locked && !t.pseudo && !t.inflight);
      const t = live.filter((x) => x.view.ev.departed).sort((a, b) => a.snapTry - b.snapTry)[0] || live[0];
      if (t) go(t);
      return;
    }
    for (const t of list) {
      if ((t.done && !t.verify) || t.locked || t.pseudo || t.ghostFinal || t.inflight) continue;
      if (now >= t.nextPoll) go(t);
    }
  };

  // ─── LEITURA ────────────────────────────────────────────────────────────
  const originBoarding = (t, now) => {
    if (t.view.ev.departed || t.suppressed || t.done) return false;
    if (now < first(t).depS - 10 * MIN) return false;
    const v = (t.vehicleId && observer.get(t.vehicleId)) || observer.get(t.id);
    return observer.isFresh(v, now) && (!v.tripId || v.tripId === t.id) && line.stationAt(v.m) === first(t).key;
  };

  /** "programado" | "ativo" | "ghost" | "suprimido" | "realizado" | "seminfo" */
  const stateOf = (t, now) => {
    if (t.suppressed) return "suprimido";
    if (t.done || (t.view && t.view.ev.finished)) return t.noInfo ? "seminfo" : "realizado";
    if (t.ghost) return "ghost";
    if (!ipOk()) {
      // Só GPS: mostra-se quem o GPS vê (ou viu há menos de 5 min).
      const v = t.vehicleId && observer.get(t.vehicleId);
      if (v && now - v.recvTs < (onBridge(t) ? BRIDGE_KEEP_MS : GPS_ONLY_LOST_MS)) return "ativo";
      if (t.view.ev.departed && now - Math.max(t.snapAt, t.pos ? t.pos.checked : 0) < GPS_ONLY_LOST_MS) return "ativo";
      return "programado";
    }
    if (t.view.ev.departed || now >= first(t).depS - WINDOW_BEFORE_MS || t.isExtra) return "ativo";
    return "programado";
  };

  return {
    tick,
    reset,
    trips: () => trips,
    day: () => day,
    ipOk,
    ipFrozen: () => ipFrozen,
    gpsFrozen: () => gpsFrozen,
    frozenTrips: () => {
      const l = [...trips.values()].filter((t) => !t.done && t.frozen);
      return { ip: l.filter((t) => t.frozen.ip).map((t) => t.id), gps: l.filter((t) => t.frozen.gps).map((t) => t.id) };
    },
    ponteSemSinal: () => [...trips.values()].filter((t) => !t.done && t.semSinal && onBridge(t)).map((t) => t.id),
    ipLagStats: () => ({ medianaS: Math.round(ipLag(0.5) / S), p90S: Math.round(ipLag(0.9) / S), amostras: lagSamples.length }),
    stateOf,
    originBoarding,
    positionOf: (t, now) => {
      if (t.done || t.suppressed || t.ghost || !t.view || t.view.ev.finished) return null;
      if (!t.view.ev.departed) {
        if (!originBoarding(t, now)) return null;
        if (!t.pos) return null;
      }
      return positioner.output(t, now);
    },
    discountS: delayDiscountS,
    mode: () => (ipOk() ? (tmlUp() && !gpsFrozen ? "ip+gps" : "ip") : tmlUp() ? "gps" : "nenhum"),
    idle: (now) => {
      const h = new Date(now).getHours();
      if (h < 2 || h > 4) return false;
      return ![...trips.values()].some((t) => !t.done && t.view && t.view.ev.departed);
    },
  };
};

module.exports = { createEngine };
