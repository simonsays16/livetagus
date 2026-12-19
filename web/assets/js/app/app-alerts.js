/**
 * app-alerts.js
 * Modo de manutenção da app (o "mode" do /v2/alerts).
 * Os avisos em si estão na faixa do topo (shared/avisos-linha.js), a mesma da
 * página inicial; a lista de comboios já não tem avisos.
 * Depende de: app-config.js
 */

const AlertsManager = {
  // Só o "mode": os avisos ficam para o avisos-linha.js.
  fetchMode: async () => {
    try {
      const res = await window.LTApi.get(window.LTApi.PATHS.alerts);
      if (!res.ok) return null;
      const data = await res.json();
      return data.mode || null;
    } catch (e) {
      console.error(e);
      return null;
    }
  },

  parseDatePT: (str) => {
    if (!str || typeof str !== "string" || !str.includes("/")) return null;
    const [d, m, y] = str.split("/");
    const date = new Date(y, m - 1, d);
    date.setHours(0, 0, 0, 0);
    return date;
  },
};

async function updateMaintenanceMode() {
  const mode = await AlertsManager.fetchMode();
  if (!mode) return;
  const isMaintenanceTrue =
    mode.maintance === "true" || mode.maintenance === "true";
  const now = new Date();
  let isWithinDates = false;

  if (mode.datainicio && mode.datafim) {
    const start = AlertsManager.parseDatePT(mode.datainicio);
    const end = AlertsManager.parseDatePT(mode.datafim);
    if (start && end && now >= start && now <= end) {
      isWithinDates = true;
    }
  }

  // modo manutençao
  if (isMaintenanceTrue || isWithinDates) {
    showMaintenanceMode(mode);
  } else {
    removeMaintenanceMode();
  }
}

function showMaintenanceMode(mode) {
  if (document.getElementById("maintenance-screen")) return;

  const overlay = document.createElement("div");
  overlay.id = "maintenance-screen";
  overlay.className =
    "fixed inset-0 z-[100] bg-white dark:bg-[#09090b] flex flex-col items-center justify-center p-8 text-center overscroll-none transition-opacity duration-500 opacity-0";

  overlay.innerHTML = `
    <div class="flex flex-col items-center max-w-sm mx-auto">
      <i data-lucide="server-crash" class="w-10 h-10 mb-8 text-zinc-900 dark:text-white stroke-[1.2]"></i>
      
      <h1 class="text-xl font-light tracking-[0.2em] uppercase text-zinc-900 dark:text-white mb-6">
        ${mode.titulo}
      </h1>
      
      <div class="text-xs font-light leading-relaxed text-zinc-500 dark:text-zinc-400 mb-12 tracking-wide text-justify">
        ${mode.texto}
      </div>

      <div class="flex flex-col w-full gap-3">
        <a href="./horarios" class="block text-center w-full py-4 bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 uppercase tracking-[0.15em] text-[10px] font-medium transition-opacity hover:opacity-80">
          Horários Offline
        </a>
        <a href="./sudoku" class="block text-center w-full py-4 bg-transparent border border-zinc-900/20 dark:border-white/20 text-zinc-900 dark:text-white uppercase tracking-[0.15em] text-[10px] font-medium transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
          Jogo Sudoku
        </a>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  if (window.lucide) lucide.createIcons();
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => {
    overlay.classList.remove("opacity-0");
    overlay.classList.add("opacity-100");
  });
}

function removeMaintenanceMode() {
  const screen = document.getElementById("maintenance-screen");
  if (screen) {
    screen.remove();
    document.body.style.overflow = "";
  }
}
