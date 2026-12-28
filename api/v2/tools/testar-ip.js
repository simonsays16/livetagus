"use strict";
// Pedidos de teste à IP (poucos e à mão). Não mostra URLs nem chaves.
//   node tools/testar-ip.js 14283              → hoje
//   node tools/testar-ip.js 14200 2026-12-21 2026-12-22
//   node tools/testar-ip.js 9417236            → quadro de uma estação
// As respostas ficam em gravacoes/ (fora do git).
const fs = require("fs");
const path = require("path");
const { ROOT, BOT_UA, loadSecrets, ipReady } = require("../src/core/config.js");
const { FRESH_HEADERS } = require("../src/core/fresh.js");
const { fmtDate } = require("../src/core/dates.js");
const { normalizeTrain, normalizeBoard } = require("../src/ip/normalize.js");

(async () => {
  const [id, ...dates] = process.argv.slice(2);
  const stop = /^\d{7}$/.test(id || "");
  if (!stop && !/^\d{3,6}$/.test(id || "")) throw new Error("Uso: node tools/testar-ip.js <comboio> [AAAA-MM-DD ...]  ou  <estação, 7 algarismos>");
  const s = await loadSecrets();
  if (!ipReady(s)) throw new Error("Segredos API-CIRC-* incompletos (ou IP_ENABLED=0).");
  const act = /^\s*sec/i.test(s.ipActive || "") ? "SEC" : "PRIM";
  const key = act === "SEC" ? s.ipSec : s.ipPrim;
  if (!key) throw new Error(`Falta a chave ${act}, que é a que está ativa.`);
  const dir = path.join(ROOT, "gravacoes");
  fs.mkdirSync(dir, { recursive: true });
  if (stop && !s.ipStop) throw new Error("Falta o segredo API-CIRC-STOP.");
  for (const d of !stop && dates.length ? dates : [fmtDate(Date.now())]) {
    const t0 = Date.now();
    const r = await fetch(stop ? `${s.ipBase}${s.ipStop}${id}` : `${s.ipBase}${s.ipTrain}${id}/${d}`, {
      cache: "no-store",
      headers: { ...FRESH_HEADERS, "User-Agent": BOT_UA, Accept: "application/json", "Ocp-Apim-Subscription-Key": key },
      signal: AbortSignal.timeout(15000),
    });
    const txt = await r.text();
    console.log(`\n${id} ${d} → HTTP ${r.status} em ${Date.now() - t0} ms (chave ${act})`);
    for (const [k, v] of r.headers) if (/limit|quota|retry|cache|^age$/i.test(k)) console.log(`  ${k}: ${v}`);
    if (r.status !== 200) continue;
    const f = path.join(dir, `ip-${id}-${d}.json`);
    fs.writeFileSync(f, txt);
    const n = stop ? normalizeBoard(JSON.parse(txt), id) : normalizeTrain(JSON.parse(txt));
    if (n && stop) console.log(`  ${n.key}: ${n.rows.size} passagens · obs: ${n.texts.join(", ")}`);
    else if (!n) console.log("  Forma inesperada. Ver o ficheiro guardado.");
    else console.log(`  runDate ${n.runDate} · ${n.nodes.length} estações · parte ${new Date(n.nodes[0].depS).toLocaleString("pt-PT")} · suprimido: ${n.suppressed} · "${n.situation}"`);
    console.log(`  guardado em gravacoes/${path.basename(f)}`);
  }
})().catch((e) => {
  console.error("[ERRO]", e.message);
  process.exit(1);
});
