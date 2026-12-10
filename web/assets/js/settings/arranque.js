/**
 * arranque.js · LiveTagus
 * ─────────────────────────────────────────────────────────────────────────────
 * Página de abertura da app instalada (Definições → Geral → Página de
 * abertura). Carregado de forma SÍNCRONA no topo do <head> do app.html, para
 * mudar de página antes de a app desenhar o que quer que seja.
 *
 * A app instalada abre sempre em /app.html?utm_source=pwa (start_url do
 * manifest, que não muda: sem "id" no manifest, mudar o start_url mudava a
 * identidade da app instalada no Android). Daqui segue para onde a pessoa
 * escolheu. Só atua quando TODAS estas condições se verificam:
 *   · o endereço traz utm_source=pwa (aberta pelo ícone da app);
 *   · não traz hash (#…): um link direto manda mais do que a preferência;
 *   · é a primeira página desta sessão (sessionStorage): voltar aos Trajetos
 *     a seguir já não é redirecionado, e não há ciclos;
 *   · lt_abertura tem um valor conhecido diferente de "app".
 * Qualquer erro ou valor desconhecido = fica nos Trajetos.
 *
 * lt_abertura: "app" (ou sem valor) · "mapa" · "estacoes" · "estacao-hi"
 *   "estacao-hi" abre a estação de partida da viagem que o horário inteligente
 *   escolhe para esta hora (mesma regra do _detectSmartTab do app-settings.js);
 *   fora das janelas do horário, ou sem ele configurado, abre a lista.
 */
(function () {
  "use strict";
  try {
    if (!/[?&]utm_source=pwa(?:&|$)/.test(window.location.search)) return;
    if (window.location.hash && window.location.hash.length > 1) return;
    if (sessionStorage.getItem("lt_abertura_feita") === "1") return;
    sessionStorage.setItem("lt_abertura_feita", "1");

    const escolha = localStorage.getItem("lt_abertura");
    let destino = null;
    if (escolha === "mapa") destino = "/mapa";
    else if (escolha === "estacoes") destino = "/estacao/";
    else if (escolha === "estacao-hi")
      destino = estacaoDoHorario() || "/estacao/";
    if (destino) window.location.replace(destino);
  } catch (_) {
    /* fica nos Trajetos */
  }

  function estacaoDoHorario() {
    const ls = (k) => localStorage.getItem(k) || "";
    const ESTACOES = [
      "setubal",
      "palmela",
      "venda_do_alcaide",
      "pinhal_novo",
      "penalva",
      "coina",
      "fogueteiro",
      "foros_de_amora",
      "corroios",
      "pragal",
      "campolide",
      "sete_rios",
      "entrecampos",
      "roma_areeiro",
    ];
    const ok = (k) => ESTACOES.indexOf(k) >= 0;
    if (
      ls("smart_enabled") !== "true" ||
      !ok(ls("smart_lisboa_org")) ||
      !ok(ls("smart_lisboa_dest")) ||
      !ok(ls("smart_margem_org")) ||
      !ok(ls("smart_margem_dest")) ||
      !ls("smart_lisboa_from") ||
      !ls("smart_margem_from")
    )
      return null;

    // Dia operacional das 05:00 às 02:00 (madrugada conta como o dia anterior).
    const mins = (str) => {
      if (!str) return null;
      const p = str.split(":").map(Number);
      if (!isFinite(p[0])) return null;
      let v = p[0] * 60 + (p[1] || 0);
      if (v < 300) v += 1440;
      return v;
    };
    const d = new Date();
    let agora = d.getHours() * 60 + d.getMinutes();
    if (agora < 300) agora += 1440;
    const dentro = (de, ate) => {
      const a = mins(de);
      if (a === null) return false;
      const b = mins(ate);
      return b === null ? agora >= a : agora >= a && agora < b;
    };
    const lf = ls("smart_lisboa_from");
    const mf = ls("smart_margem_from");
    const l = dentro(lf, ls("smart_lisboa_to"));
    const m = dentro(mf, ls("smart_margem_to"));
    let sentido = null;
    if (l && !m) sentido = "lisboa";
    else if (m && !l) sentido = "margem";
    else if (l && m) sentido = lf > mf ? "lisboa" : "margem";
    if (!sentido) return null;

    // A chave da estação dá o endereço: "foros_de_amora" → /estacao/foros-de-amora
    const org = ls(`smart_${sentido}_org`);
    return "/estacao/" + org.replace(/_/g, "-");
  }
})();
