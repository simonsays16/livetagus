/* pagina-404.js · LiveTagus
   Mostra, riscado, o caminho que a pessoa pediu ("comboio suprimido").
   Só textContent: o caminho vem do endereço e nunca entra como HTML.
   CSP: ficheiro externo (script-src 'self'). */
(() => {
  "use strict";
  const el = document.getElementById("p404-path");
  if (!el) return;
  let p = location.pathname || "";
  try {
    p = decodeURIComponent(p);
  } catch (_) {
    /* endereço mal formado: fica como veio */
  }
  if (!p || p === "/404" || p === "/404.html") return;
  if (p.length > 48) p = p.slice(0, 47) + "…";
  el.textContent = p;
})();
