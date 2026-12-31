/* privacidade.js · LiveTagus
 * A lista dos eventos das estatísticas, numa janela por cima da política de
 * privacidade. A lista está no HTML (dialog #ev-lista); aqui só abre e fecha.
 * /privacidade#eventos abre-a diretamente.
 */
document.addEventListener("DOMContentLoaded", () => {
  const janela = document.getElementById("ev-lista");
  if (!janela || !janela.showModal) return;

  function abrir() {
    if (janela.open) return;
    document.documentElement.style.overflow = "hidden";
    janela.showModal();
  }

  document.querySelectorAll("[data-ev-abrir]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      abrir();
    }),
  );
  janela.addEventListener("click", (e) => {
    // Só o fundo é a própria janela: o conteúdo cobre-a toda.
    if (e.target === janela || e.target.closest("[data-ev-fechar]"))
      janela.close();
  });
  janela.addEventListener("close", () => {
    document.documentElement.style.overflow = "";
  });

  if (window.location.hash === "#eventos") {
    const separador = document.getElementById("btn-privacy");
    if (separador) separador.click();
    abrir();
  }
});
