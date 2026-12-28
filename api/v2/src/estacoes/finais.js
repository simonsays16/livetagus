"use strict";
/**
 * finais.js — Como acabou cada comboio do dia (Realizado, Suprimido ou Sem
 * informação), em disco. Sem isto, um reinício à tarde dava como Realizado um
 * comboio que foi suprimido de manhã.
 */
const fs = require("fs");

const V = 2;

const createFinals = ({ file, log = console }) => {
  let last = "";
  return {
    /** → { id: "R" | "S" | "N" } desse dia */
    load: (day) => {
      try {
        const d = JSON.parse(fs.readFileSync(file, "utf8"));
        if (d.day !== day || !d.s) return {};
        // Até 27/12 um "S" também podia ser só falta de notícias: confirma-se.
        return d.v === V ? d.s : Object.fromEntries(Object.entries(d.s).filter((x) => x[1] !== "S"));
      } catch (_) {
        return {};
      }
    },
    save: (day, trips, sync = false) => {
      const s = {};
      for (const t of trips.values()) {
        if (t.pseudo || t.locked || t.verify) continue;
        if (t.suppressed) s[t.id] = "S";
        else if (t.done) s[t.id] = t.noInfo ? "N" : "R";
      }
      const txt = JSON.stringify({ v: V, day, s });
      if (txt === last) return;
      last = txt;
      const tmp = `${file}.tmp`;
      const fail = (e) => log.error("[FINAIS]", e.code || e.message);
      try {
        if (sync) {
          fs.writeFileSync(tmp, txt);
          fs.renameSync(tmp, file);
        } else fs.writeFile(tmp, txt, (e) => (e ? fail(e) : fs.rename(tmp, file, (x) => x && fail(x))));
      } catch (e) {
        fail(e);
      }
    },
  };
};

module.exports = { createFinals };
