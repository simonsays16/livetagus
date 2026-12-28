"use strict";
require("./tz.js");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const dotenv = require("dotenv");
dotenv.config({ path: path.join(ROOT, ".env") });
dotenv.config({ path: path.join(ROOT, "..", ".env") }); // não esmaga o de cima

const num = (v, def) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? n : def;
};

const env = {
  port: num(process.env.V2_PORT, 3001),
  host: process.env.V2_HOST || undefined, // vazio: todas as interfaces
  // Fora de api/ no servidor: aí muda de segundo a segundo.
  stateDir: process.env.STATE_DIR || null,
  ipEnabled: process.env.IP_ENABLED !== "0",
  delayDiscountS: num(process.env.DELAY_DISCOUNT_S, 0),
  ipDailyCap: num(process.env.IP_DAILY_CAP, 19000),
  // "atual" ou "novo" (o núcleo novo). Também: node index.js novo
  motor: process.env.MOTOR === "novo" ? "novo" : "atual",
  comparar: process.env.COMPARAR !== "0",
  gravar: process.env.GRAVAR !== "0",
  // Página de medidas, sem chave. Em produção só com INFO_DELAY=1.
  infoDelay: process.env.INFO_DELAY ? process.env.INFO_DELAY !== "0" : process.env.NODE_ENV !== "production",
  // Adianta a posição (ms) para compensar a animação do site. Por confirmar.
  posAheadMs: num(process.env.POS_ADIANTA_MS, 0),
  tmlPollMs: Math.max(3000, num(process.env.TML_POLL_MS, 3000)),
};

const BOT_UA = "LiveTagusBot/2.0 (+https://livetagus.pt)";

const SECRETS = {
  apiKey: "API-KEY",
  tmlUrl: "API-LOCATION",
  ipBase: "API-CIRC-BASE",
  ipTrain: "API-CIRC-TRAIN",
  ipStop: "API-CIRC-STOP",
  ipPrim: "API-CIRC-PRIM-KEY",
  ipSec: "API-CIRC-SEC-KEY",
  ipActive: "API-CIRC-ACTIVE",
};

const isUrl = (v) => /^https?:\/\//i.test(String(v || ""));

/** Lê os segredos do Key Vault. Só a API_KEY é obrigatória para arrancar. */
const loadSecrets = async () => {
  const link = process.env.AZ_KV_LINK;
  if (!link) throw new Error("[CONFIG] AZ_KV_LINK em falta no .env.");
  const { DefaultAzureCredential } = require("@azure/identity");
  const { SecretClient } = require("@azure/keyvault-secrets");
  const client = new SecretClient(link, new DefaultAzureCredential());
  const out = {};
  await Promise.all(
    Object.entries(SECRETS).map(async ([k, name]) => {
      try {
        out[k] = (await client.getSecret(name)).value || null;
      } catch (e) {
        out[k] = null;
        console.error(`[CONFIG] Segredo "${name}" indisponível (${e.code || e.name}).`);
      }
    }),
  );
  if (!out.apiKey) throw new Error("[CONFIG] API-KEY em falta: a v2 não arranca.");
  return out;
};

/** A IP só liga com base, caminho e pelo menos uma chave. */
const ipReady = (s) =>
  env.ipEnabled && isUrl(s.ipBase) && !!s.ipTrain && !!(s.ipPrim || s.ipSec);

module.exports = { ROOT, env, BOT_UA, loadSecrets, ipReady, isUrl };
