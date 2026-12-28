"use strict";
// PM2 da v2 em testes no servidor, ao lado da v1:
//   pm2 start servidor/ecosystem.config.js && pm2 save
const os = require("os");
const path = require("path");

module.exports = {
  apps: [
    {
      name: "livetagus-v2",
      cwd: path.join(__dirname, ".."),
      script: "index.js",
      args: "novo", // responde o motor novo; o atual corre ao lado, para comparar
      watch: false,
      instances: 1, // nunca duas: cada uma pede à IP por si
      exec_mode: "fork",
      node_args: "--max-old-space-size=200",
      max_memory_restart: "300M", // usa uns 155 MB; a VM tem 1 GB
      restart_delay: 10000,
      kill_timeout: 5000, // para guardar os comboios em viagem
      env: {
        NODE_ENV: "production",
        V2_HOST: "127.0.0.1", // só o Nginx lhe chega
        V2_PORT: "3001",
        STATE_DIR: path.join(os.homedir(), "livetagus-v2-state"),
        COMPARAR: "1",
        GRAVAR: "1",
        INFO_DELAY: "1", // provisório, sem chave
      },
    },
  ],
};
