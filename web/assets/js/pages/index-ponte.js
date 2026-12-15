/* ============================================================================
 * index-ponte.js  ·  LiveTagus
 * Faixa de vídeo da Ponte 25 de Abril na homepage.
 *
 * <script src="/assets/js/pages/index-ponte.js" defer></script>
 *
 * O <video> vem com preload="none" e só com a imagem parada: nada se
 * descarrega até o vídeo tocar. Toca quando está no ecrã e para quando sai
 * (ou quando a página fica escondida), para não gastar bateria.
 * Não toca sozinho com "reduzir movimento", no Modo leve (html.lt-leve)
 * nem com poupança de dados; aí fica a imagem e o botão para o pôr a tocar.
 * O botão Pausa/Reproduzir está sempre lá (movimento com mais de 5 s tem
 * de se poder parar).
 *
 * Markup esperado: #ponte com um <video> e um .ponte-btn.
 * ========================================================================== */
(function () {
  "use strict";

  const fig = document.getElementById("ponte");
  if (!fig) return;
  const video = fig.querySelector("video");
  const btn = fig.querySelector(".ponte-btn");
  if (!video || !btn) return;

  const poupar =
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("lt-leve") ||
    !!(navigator.connection && navigator.connection.saveData);

  let parado = poupar; // parado por escolha (ou pelas regras acima)
  let visivel = false;

  function tocar() {
    if (parado || !visivel || document.hidden) return;
    const p = video.play();
    if (p && p.catch) p.catch(() => {}); // sem autoplay: fica a imagem
  }

  function mostrarBotao() {
    const pausado = video.paused;
    btn.textContent = pausado ? "Reproduzir" : "Pausa";
    btn.setAttribute(
      "aria-label",
      pausado ? "Reproduzir o vídeo da ponte" : "Pausar o vídeo da ponte",
    );
  }

  video.addEventListener("play", mostrarBotao);
  video.addEventListener("pause", mostrarBotao);

  btn.addEventListener("click", () => {
    if (video.paused) {
      parado = false;
      visivel = true;
      tocar();
    } else {
      parado = true;
      video.pause();
    }
  });

  document.addEventListener("visibilitychange", () =>
    document.hidden ? video.pause() : tocar(),
  );

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      (entries) => {
        visivel = entries.some((e) => e.isIntersecting);
        if (visivel) tocar();
        else video.pause();
      },
      { threshold: 0.25 },
    ).observe(fig);
  } else {
    visivel = true;
    tocar();
  }
  mostrarBotao();
})();
