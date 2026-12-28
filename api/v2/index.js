"use strict";
require("./src/core/tz.js");
require("./src/core/logs.js").stampLogs(); // antes dos outros, que já podem escrever
const { ROOT, env, loadSecrets } = require("./src/core/config.js");
const { createApp } = require("./src/app.js");

(async () => {
  if (["novo", "atual"].includes(process.argv[2])) env.motor = process.argv[2];
  const secrets = await loadSecrets();
  const v2 = createApp({ root: ROOT, env, secrets });
  const server = v2.app.listen(env.port, env.host, () => {
    console.log(`LiveTagus API v2 (8.0.0-beta.1) na porta ${env.port}, motor ${env.motor}.`);
    v2.start();
  });
  server.on("error", (e) => {
    console.error(`[V2] Porta ${env.port}: ${e.message}`);
    process.exit(1);
  });
  const bye = () => {
    v2.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on("SIGTERM", bye);
  process.on("SIGINT", bye);
})().catch((e) => {
  console.error("[BOOT FATAL]", e.message);
  process.exit(1);
});
