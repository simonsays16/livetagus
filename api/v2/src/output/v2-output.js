"use strict";
/**
 * v2-output.js — Respostas /v2 no formato que a app já usa (api-v2.js).
 *
 *   comboio  { id, e, ex?, n, st: [{ s, hp, he, d, l }] }
 *   e   0 programado · 1 em circulação · 2 possível perturbação
 *       3 suprimido  · 4 realizado     · 9 sem informação
 *   n   estações já passadas (a próxima é st[n]; em boarding ainda não passou)
 *   st  s estação · hp partida programada · he prevista/real · d atraso (s)
 *       l linha (plataforma)
 *   l (feed e trip, só comboios fora da lista) linhas por estação, de Setúbal
 *       para Roma-Areeiro, separadas por vírgulas: ",,,,,1,2,2,1,1,3,3,2,3"
 *   estação  deps: as próximas · l { id: linha } de TODOS os que hoje ainda lá
 *       vão passar · prox (só Roma-Areeiro, Coina e Setúbal): o dia de serviço
 *       seguinte, à parte, até onde o quadro da IP chega (24 h)
 *   O boarding vai no vehicle-positions: vs = 1 (STOPPED_AT) e s = estação.
 *
 * O desconto (DELAY_DISCOUNT_S) só se aplica aqui: atraso e hora PREVISTA.
 * A hora real é a da IP, sem desconto. Nunca há atrasos negativos.
 */
const { hms } = require("../core/dates.js");
const { BY_ID, STATIONS, idOf, DIR_OUT, DIR_IN } = require("../core/stations.js");
const { arrOf, depOf } = require("../engine/delay-rule.js");

const colorOf = (e, d) => (e === 2 ? 2 : d >= 600 ? 3 : d >= 180 ? 1 : 0);

const createOutput = ({ engine, schedule, boards = null }) => {
  const disc = engine.discountS || 0;
  const less = (d) => Math.max(0, Math.round(d) - disc);

  const codeOf = (t, now) => {
    const s = engine.stateOf(t, now);
    if (s === "suprimido") return 3;
    if (s === "realizado") return 4;
    if (s === "seminfo") return 9;
    if (t.perturb) return 2;
    return t.view.ev.departed || engine.originBoarding(t, now) ? 1 : 0;
  };

  const nodesOf = (t) => {
    const { ev, pred } = t.view;
    const st = [];
    let n = 0;
    t.nodes.forEach((x, i) => {
      const passed = i < ev.passed;
      const real = passed ? depOf(x) ?? arrOf(x) : null;
      if (x.depS == null) {
        // Sem horário (99xxx): só as passagens vistas.
        if (real == null) return;
        st.push({ s: idOf(x.key), hp: hms(real), he: hms(real), d: 0 });
        n++;
        return;
      }
      let d;
      let he;
      if (passed) {
        d = less(ev.at[i] ?? ev.delay);
        he = real != null ? hms(real) : hms(x.depS + d * 1000);
        n++;
      } else {
        d = less(pred[i] ? pred[i].d : ev.delay);
        he = hms(x.depS + d * 1000);
      }
      const o = { s: idOf(x.key), hp: hms(x.depS), he, d };
      if (x.line) o.l = x.line;
      st.push(o);
    });
    return { n, st };
  };

  const delayNow = ({ n, st }) => (n < st.length ? st[n].d : 0);
  const isBase = (id) => schedule.isBase(id);
  const skipIds = (t) => t.skipped.map(idOf).filter((v) => v != null);

  const train = (t, now) => {
    const { n, st } = nodesOf(t);
    const o = { id: t.id, e: codeOf(t, now) };
    if (!isBase(t.id)) o.ex = 1;
    o.n = n;
    o.st = st;
    return o;
  };

  /** Estado de quem não vai na lista: [e] ou [0, atraso]; null = nada a dizer. */
  const special = (t, now) => {
    const s = engine.stateOf(t, now);
    if (s === "suprimido") return [3];
    if (s === "realizado") return [4];
    if (s === "seminfo") return [9];
    if (s === "ghost") return null; // sai da API, como na v1
    const d = t.view && t.view.pred[0] ? less(t.view.pred[0].d) : 0;
    return d >= 60 ? [0, d] : null;
  };

  /** Linhas de um comboio programado, por ordem de STATIONS; null = nenhuma. */
  const linesOf = (t) => {
    const by = Object.fromEntries(t.nodes.map((n) => [n.key, n.line]));
    const s = STATIONS.map((x) => by[x.key] || "");
    return s.some(Boolean) ? s.join(",") : null;
  };

  const inList = (t, now) => engine.stateOf(t, now) === "ativo";

  const feed = (dirOut, now) => {
    const want = DIR_IN[dirOut];
    const trains = [];
    const x = {};
    const ab = {};
    const l = {};
    for (const t of engine.trips().values()) {
      if (t.dir !== want || !t.view) continue;
      if (inList(t, now)) trains.push(train(t, now));
      else {
        const v = special(t, now);
        if (v && (isBase(t.id) || v[0] !== 3)) x[t.id] = v; // extra suprimido desaparece
        const s = engine.stateOf(t, now) === "programado" && linesOf(t);
        if (s) l[t.id] = s;
      }
      if (t.skipped.length && !t.done && !t.suppressed) ab[t.id] = skipIds(t);
    }
    return { trains, x, ab, l };
  };

  const trip = (id, now) => {
    const t = engine.trips().get(String(id));
    if (!t || !t.view) {
      const d = schedule.dirOf(id);
      return d ? { id: String(id), dir: DIR_OUT[d], e: 0 } : null;
    }
    const ab = skipIds(t);
    let out;
    if (inList(t, now)) {
      const { id: tid, e, ex, n, st } = train(t, now);
      out = { id: tid, dir: DIR_OUT[t.dir], e };
      if (ex) out.ex = 1;
      out.n = n;
      out.st = st;
    } else {
      const v = special(t, now);
      out = { id: t.id, dir: DIR_OUT[t.dir], e: v ? v[0] : 0 };
      if (v && v[1]) out.a = v[1];
      const s = engine.stateOf(t, now) === "programado" && linesOf(t);
      if (s) out.l = s;
    }
    if (ab.length) out.ab = ab;
    return out;
  };

  const positions = (now) => {
    const out = {};
    for (const t of engine.trips().values()) {
      if (!t.view || !inList(t, now)) continue;
      const p = engine.positionOf(t, now);
      if (!p) continue;
      out[t.id] = {
        lat: p.lat,
        lng: p.lng,
        bearing: p.bearing,
        c: colorOf(codeOf(t, now), delayNow(nodesOf(t))),
        vs: p.vs,
        s: idOf(p.key),
        r: p.r,
      };
    }
    return out;
  };

  const MAX_DEPS = 30;
  const stop = (id, now, limit = MAX_DEPS) => {
    const s = BY_ID[String(id)];
    if (!s) return null;
    const deps = { lisboa: [], margem: [] };
    const x = {};
    const ab = {};
    const l = {};
    for (const t of engine.trips().values()) {
      if (!t.view || !(t.base.includes(s.key) || t.nodes.some((n) => n.key === s.key))) continue;
      const skips = t.skipped.includes(s.key);
      const at = t.nodes.findIndex((n) => n.key === s.key);
      if (at >= t.view.ev.passed && t.nodes[at].line && !t.done && !t.suppressed && !t.ghost) l[t.id] = t.nodes[at].line;
      if (t.skipped.length && !t.done && !t.suppressed) ab[t.id] = skipIds(t);
      if (!inList(t, now)) {
        const v = special(t, now);
        if (v && v[0] !== 4 && !skips && (isBase(t.id) || v[0] !== 3)) x[t.id] = v;
        continue;
      }
      const { n, st } = nodesOf(t);
      const i = st.findIndex((k) => k.s === s.id);
      if (i < n) continue; // já passou, ou não serve a estação
      const o = { id: t.id, dir: DIR_OUT[t.dir], e: codeOf(t, now) };
      if (!isBase(t.id)) {
        o.ex = 1;
        o.o = st[0].s;
        o.de = st[st.length - 1].s;
      }
      const k = st[i];
      Object.assign(o, { hp: k.hp, he: k.he, d: k.d });
      if (k.l) o.l = k.l;
      const node = t.nodes.find((q) => q.key === s.key);
      deps[t.dir].push({ o, ts: node.depS + k.d * 1000 });
    }
    const all = Object.values(deps).flatMap((a) =>
      a.sort((p, q) => p.ts - q.ts).slice(0, limit),
    );
    all.sort((a, b) => a.ts - b.ts);
    const out = { stop: s.id, deps: all.map((a) => a.o), x, ab, l };
    const nx = boards ? boards.next(s.key, now) : [];
    if (nx.length) out.prox = { sd: nx[0].sd, deps: nx.map(nextRow) };
    return out;
  };

  /** Comboio do dia seguinte: só horário e linha, nunca estado ao vivo. */
  const nextRow = (r) => {
    const o = { id: r.id, dir: DIR_OUT[r.dir], e: r.supr ? 3 : 0 };
    if (!isBase(r.id)) Object.assign(o, { ex: 1, o: idOf(r.from), de: idOf(r.to) });
    o.hp = hms(r.depS);
    if (r.line) o.l = r.line;
    return o;
  };

  return { feed, trip, positions, stop, colorOf };
};

module.exports = { createOutput, colorOf };
