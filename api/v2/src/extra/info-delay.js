"use strict";
/**
 * info-delay.js — Quanto tempo cada fonte demora a INFORMAR. Módulo à parte e
 * provisório: só observa, e nada no motor depende dele.
 *
 * PARA RETIRAR: apagar este ficheiro, o info-delay.html e as 4 linhas marcadas [INFO-DELAY] no
 * app.js. O motor funciona igual sem ele.
 *
 * Por cada chegada/partida junta-se:
 *   real    hora do acontecimento, dada pela IP (a verdadeira)
 *   ipVisto quando a IP no-la mostrou pela 1.ª vez
 *   gpsVisto quando o GPS mostrou o veículo a entrar/sair da estação
 * e o atraso de cada fonte é (visto − real).
 *
 * Limites a ter em conta:
 *   • A IP só é consultada de 15 em 15–25 s: o atraso medido tem até `margem`
 *     a mais. Quando não andávamos a perguntar (> 35 s) a medida é deitada fora.
 *   • O GPS deteta o PERÍMETRO: a entrada é antes de parar, a saída é depois de
 *     arrancar. Por isso as chegadas dão menos e as partidas mais; a média das
 *     duas é o atraso do GPS.
 *
 * Registos em state/info-delay/AAAA-MM-DD.jsonl (um por acontecimento), 45 dias.
 */
const fs = require("fs");
const path = require("path");
const { opDate, hms } = require("../core/dates.js");
const { STATIONS, BY_KEY } = require("../core/stations.js");

const MAX_GAP_MS = 35 * 1000;
const WAIT_MS = 10 * 60 * 1000; // espera pela outra fonte
const KEEP_DAYS = 45;
const MAX_DAYS = 31;

const stats = (a) => {
  if (!a.length) return { n: 0 };
  const s = [...a].sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    n: s.length,
    media: Math.round(s.reduce((x, y) => x + y, 0) / s.length),
    mediana: q(0.5),
    p90: q(0.9),
    min: s[0],
    max: s[s.length - 1],
  };
};

const createInfoDelay = ({ dir, clock = Date.now, log = console }) => {
  fs.mkdirSync(dir, { recursive: true });
  const file = (d) => path.join(dir, `${d}.jsonl`);
  const open = new Map(); // acontecimentos à espera da outra fonte
  let day = null;
  let rows = []; // registos fechados do dia

  const parse = (txt) => {
    const out = [];
    for (const l of txt.split("\n")) {
      if (!l) continue;
      try {
        out.push(JSON.parse(l));
      } catch (_) {
        /* linha cortada por um reinício */
      }
    }
    return out;
  };

  const setDay = (d) => {
    if (d === day) return;
    day = d;
    try {
      rows = parse(fs.readFileSync(file(d), "utf8"));
    } catch (_) {
      rows = [];
    }
    fs.readdir(dir, (e, list) => {
      if (e) return;
      const keep = opDate(clock() - KEEP_DAYS * 864e5);
      for (const f of list)
        if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < keep)
          fs.unlink(path.join(dir, f), () => {});
    });
  };

  const close = (k, r) => {
    open.delete(k);
    const o = {
      c: r.id,
      e: BY_KEY[r.key].id,
      t: r.type === "arr" ? "chegada" : "partida",
    };
    if (r.real != null) {
      o.h = new Date(r.real).getHours();
      o.real = hms(r.real);
      if (r.ip != null) {
        o.ip = Math.max(0, Math.round((r.ip - r.real) / 1000));
        o.m = Math.round(r.gap / 1000); // intervalo desde a consulta anterior
      }
      if (r.gps != null) o.gps = Math.round((r.gps - r.real) / 1000);
      else if (r.bound) o.semGps = 1;
    } else {
      o.h = new Date(r.est).getHours();
      o.semIp = 1; // o GPS viu; a IP nunca registou
    }
    if (o.ip == null && o.gps == null && !o.semIp && !o.semGps) return;
    rows.push(o);
    fs.appendFile(file(day), JSON.stringify(o) + "\n", (e) => {
      if (e) log.error("[INFO-DELAY]", e.code);
    });
  };

  const get = (t, key, type, now) => {
    setDay(opDate(now));
    for (const [k, r] of open) if (now - r.t0 > WAIT_MS) close(k, r);
    const k = `${t.id}|${key}|${type}`;
    if (!open.has(k))
      open.set(k, {
        id: t.id,
        key,
        type,
        t0: now,
        real: null,
        ip: null,
        gps: null,
      });
    return [k, open.get(k)];
  };

  // ── Chamado pelo motor ──
  const probe = {
    ip: (t, key, type, real, seen, gap) => {
      if (seen - real > WAIT_MS) return; // arranque: já tinha passado há muito
      const [k, r] = get(t, key, type, seen);
      r.real = real;
      r.bound = !!t.vehicleId;
      if (gap != null && gap <= MAX_GAP_MS) {
        r.ip = seen;
        r.gap = gap;
      }
      if (r.gps != null) close(k, r);
    },
    gps: (t, key, type, est, seen) => {
      if (clock() - seen > WAIT_MS) return;
      const [k, r] = get(t, key, type, clock());
      r.gps = seen;
      r.est = est;
      if (r.real != null) close(k, r);
    },
  };

  // ── Resumos ──
  const sum = (list) => {
    const ip = list.filter((r) => r.ip != null).map((r) => r.ip);
    const gps = list.filter((r) => r.gps != null).map((r) => r.gps);
    const both = list.filter((r) => r.ip != null && r.gps != null);
    const out = { ip: stats(ip), gps: stats(gps) };
    if (both.length)
      out.primeiro = {
        ip: both.filter((r) => r.ip <= r.gps).length,
        gps: both.filter((r) => r.gps < r.ip).length,
      };
    const a = list.filter((r) => r.semIp).length;
    const b = list.filter((r) => r.semGps).length;
    if (a) out.semIp = a;
    if (b) out.semGps = b;
    return out;
  };
  const byType = (list) => ({
    ...sum(list),
    chegada: sum(list.filter((r) => r.t === "chegada")),
    partida: sum(list.filter((r) => r.t === "partida")),
  });
  const byHour = (list) => {
    const g = {};
    for (const r of list) (g[String(r.h).padStart(2, "0")] ||= []).push(r);
    return Object.fromEntries(
      Object.keys(g)
        .sort()
        .map((h) => [h, sum(g[h])]),
    );
  };

  const report = (list, dias) => {
    const m = list.filter((r) => r.m != null).map((r) => r.m);
    const estacoes = {};
    for (const s of STATIONS) {
      const l = list.filter((r) => r.e === s.id);
      if (l.length)
        estacoes[s.id] = { nome: s.nome, ordem: s.idx, ...byType(l), horas: byHour(l) };
    }
    return {
      dias,
      unidade:
        "segundos entre a hora real (IP) e o momento em que a fonte a mostrou",
      margemIp: m.length
        ? Math.round(m.reduce((a, b) => a + b, 0) / m.length)
        : null,
      total: byType(list),
      horas: byHour(list),
      estacoes,
    };
  };

  /** Dias pedidos: ?dia=AAAA-MM-DD ou ?dias=N (a contar de hoje). */
  const load = async (days) => {
    const all = await Promise.all(
      days.map(async (d) => {
        if (d === day) return rows;
        try {
          return parse(await fs.promises.readFile(file(d), "utf8"));
        } catch (_) {
          return [];
        }
      }),
    );
    return all.flat();
  };

  /**
   * GET /v2/info-delay — página no browser; JSON com ?formato=json.
   *   ?dias=N · ?dia=AAAA-MM-DD · ?tipo=chegada|partida
   * compare: os dois motores lado a lado (comparar.js), até à fase 5.
   */
  const mount = (app, compare = null) => {
    let memo = { k: null, t: 0, body: null };
    app.get("/v2/info-delay", async (req, res) => {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
      const wantsPage =
        !req.query.formato && /text\/html/.test(req.headers.accept || "");
      if (wantsPage) return res.sendFile(path.join(__dirname, "info-delay.html"));

      const now = clock();
      setDay(opDate(now));
      const one = req.query.dia;
      if (one != null && !/^\d{4}-\d\d-\d\d$/.test(String(one)))
        return res.status(400).json({ err: "BAD_DATE" });
      const tipo = ["chegada", "partida"].includes(req.query.tipo)
        ? req.query.tipo
        : null;
      const n = Math.min(
        MAX_DAYS,
        Math.max(1, parseInt(req.query.dias, 10) || 1),
      );
      const days =
        one != null
          ? [String(one)]
          : Array.from({ length: n }, (_, i) => opDate(now - i * 864e5));
      const k = `${days.join()}|${tipo}`;
      if (memo.k !== k || now - memo.t > 10000) {
        const all = await load(days);
        const list = tipo ? all.filter((r) => r.t === tipo) : all;
        const body = report(list, days);
        // As últimas passagens do dia mais recente, para conferir à mão.
        body.ultimas = (days[0] === day ? rows : list)
          .filter((r) => r.real && (!tipo || r.t === tipo))
          .slice(-40)
          .reverse();
        if (compare) body.motores = await compare.report(days);
        memo = { k, t: now, body };
      }
      res.json({ v: 2, ts: Math.floor(now / 1000), ...memo.body });
    });
  };

  setDay(opDate(clock()));
  return { probe, mount };
};

module.exports = { createInfoDelay };
