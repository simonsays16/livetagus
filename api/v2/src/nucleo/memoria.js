"use strict";
// Guarda em disco o que se perderia num reinício: horas do dia, atrasos
// medidos das fontes e que GPS é que comboio.
const fs = require("fs");

const createMemory = ({ file = null, log = console } = {}) => ({
  load: () => {
    if (!file) return null;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") log.error(`[MEMÓRIA] ${e.message}`);
      return null;
    }
  },
  /** sync: ao desligar, não há tempo para esperar. */
  save: (d, sync = false) => {
    if (!file) return;
    const tmp = `${file}.tmp`;
    const s = JSON.stringify(d);
    try {
      if (sync) {
        fs.writeFileSync(tmp, s);
        fs.renameSync(tmp, file);
        return;
      }
    } catch (e) {
      log.error("[MEMÓRIA]", e.code || e.message);
      return;
    }
    fs.writeFile(tmp, s, (e) => (e ? log.error("[MEMÓRIA]", e.code) : fs.rename(tmp, file, () => {})));
  },
});

module.exports = { createMemory };
