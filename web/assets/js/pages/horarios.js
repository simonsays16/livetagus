/* Filename: horarios.js */

const stationsMap = {
  setubal: "Setúbal",
  palmela: "Palmela",
  venda_do_alcaide: "Venda do Alcaide",
  pinhal_novo: "Pinhal Novo",
  penalva: "Penalva",
  coina: "Coina",
  fogueteiro: "Fogueteiro",
  foros_de_amora: "Foros de Amora",
  corroios: "Corroios",
  pragal: "Pragal",
  campolide: "Campolide",
  sete_rios: "Sete Rios",
  entrecampos: "Entrecampos",
  roma_areeiro: "Roma-Areeiro",
};

// Cabeçalho: os nomes compridos partem-se numa sílaba (hífen suave) e não a
// meio de uma letra, nas colunas estreitas do telemóvel.
const stationsHeader = {
  campolide: "Campo&shy;lide",
  entrecampos: "Entre&shy;campos",
  fogueteiro: "Fogue&shy;teiro",
  corroios: "Cor&shy;roios",
};

const orderNorth = [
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

const orderSouth = [...orderNorth].reverse();

let currentDirection = "lisboa";
let currentDay = "semana";
let cachedData = {};
// Comboios da tabela desenhada agora, por id (para o painel de detalhes).
let tripsById = new Map();

document.addEventListener("DOMContentLoaded", async () => {
  // Configurar Event Listeners dos botões (substitui os onclicks do HTML)
  const btnLisboa = document.getElementById("btn-lisboa");
  const btnMargem = document.getElementById("btn-margem");
  const btnSemana = document.getElementById("btn-semana");
  const btnFimDeSemana = document.getElementById("btn-fimdesemana");

  if (btnLisboa)
    btnLisboa.addEventListener("click", () => changeDirection("lisboa"));
  if (btnMargem)
    btnMargem.addEventListener("click", () => changeDirection("margem"));
  if (btnSemana) btnSemana.addEventListener("click", () => changeDay("semana"));
  if (btnFimDeSemana)
    btnFimDeSemana.addEventListener("click", () => changeDay("fimdesemana"));

  // Ctrl+P (folha A4 no @media print do HTML): durante a impressão, o título
  // da página é o nome do PDF ("Horários Fertagus - Para Lisboa - Dias úteis").
  let tituloAntes = null;
  window.addEventListener("beforeprint", () => {
    const pdf = window.LTHorariosPDF;
    if (!pdf || tituloAntes !== null) return;
    tituloAntes = document.title;
    document.title = pdf.titulo();
  });
  window.addEventListener("afterprint", () => {
    if (tituloAntes === null) return;
    document.title = tituloAntes;
    tituloAntes = null;
  });

  // Um comboio da tabela → painel de detalhes (delegação: a tabela é
  // redesenhada a cada mudança de sentido ou de dia).
  const tableWrapper = document.getElementById("table-wrapper");
  if (tableWrapper) {
    tableWrapper.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-train-id]");
      if (tr) openDetails(tr.dataset.trainId);
    });
    tableWrapper.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const tr = e.target.closest("tr[data-train-id]");
      if (!tr) return;
      e.preventDefault();
      openDetails(tr.dataset.trainId);
    });
  }

  await loadSchedules();
  detectInitialDay();

  if (window.lucide) lucide.createIcons();
});

// ─── TIPO DE DIA E HORAS ─────────────────────────────────────────────────

// O dia de serviço começa às 04:00: os comboios da madrugada (00:xx) ainda
// são do dia anterior.
const INICIO_DIA_MIN = 4 * 60;

function minutosDoDia(hhmm) {
  const [h, m] = String(hhmm || "")
    .split(":")
    .map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const min = h * 60 + m;
  return min < INICIO_DIA_MIN ? min + 1440 : min;
}

function agoraMinutos() {
  const d = new Date();
  const min = d.getHours() * 60 + d.getMinutes();
  return min < INICIO_DIA_MIN ? min + 1440 : min;
}

// Tipo de dia (útil / fim de semana e feriados) do dia de serviço atual.
// feriados.json tem os feriados e os fins de semana.
function tipoDeHoje() {
  const d = new Date();
  if (d.getHours() * 60 + d.getMinutes() < INICIO_DIA_MIN)
    d.setDate(d.getDate() - 1);
  const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return cachedData.feriados && cachedData.feriados[todayStr]
    ? "fimdesemana"
    : "semana";
}

function detectInitialDay() {
  changeDay(tipoDeHoje());
}

async function loadSchedules() {
  const loader = document.getElementById("loader");
  const tableWrapper = document.getElementById("table-wrapper");

  if (loader) loader.classList.remove("hidden");

  try {
    const [lisboaRes, margemRes, feriadosRes] = await Promise.all([
      fetch("./data/json/fertagus_sentido_lisboa.json"),
      fetch("./data/json/fertagus_sentido_margem.json"),
      fetch("./data/json/feriados.json"),
    ]);
    cachedData.lisboa = await lisboaRes.json();
    cachedData.margem = await margemRes.json();
    cachedData.feriados = await feriadosRes.json();
    render();
  } catch (error) {
    console.error("Erro:", error);
    if (tableWrapper) {
      tableWrapper.innerHTML = `<div class="p-8 text-center text-red-500">Erro de carregamento.</div>`;
    }
  } finally {
    if (loader) loader.classList.add("hidden");
  }
}

function changeDirection(dir) {
  if (currentDirection === dir) return;
  currentDirection = dir;
  updateButtonState("btn-lisboa", dir === "lisboa");
  updateButtonState("btn-margem", dir === "margem");
  render();
}

function changeDay(day) {
  currentDay = day;
  updateButtonState("btn-semana", day === "semana");
  updateButtonState("btn-fimdesemana", day === "fimdesemana");
  render();
}

function updateButtonState(id, isActive) {
  const el = document.getElementById(id);
  if (!el) return;
  el.setAttribute("aria-pressed", isActive ? "true" : "false");

  if (isActive) {
    el.classList.remove(
      "text-zinc-500",
      "hover:text-zinc-700",
      "dark:hover:text-zinc-300",
    );
    el.classList.add(
      "bg-white",
      "dark:bg-zinc-800",
      "text-zinc-900",
      "dark:text-white",
      "shadow-sm",
    );
  } else {
    el.classList.add(
      "text-zinc-500",
      "hover:text-zinc-700",
      "dark:hover:text-zinc-300",
    );
    el.classList.remove(
      "bg-white",
      "dark:bg-zinc-800",
      "text-zinc-900",
      "dark:text-white",
      "shadow-sm",
    );
  }
}

// Carruagens como na tabela: ao fim de semana e feriados são sempre 4.
function carruagensDe(trip) {
  return currentDay === "fimdesemana" ? 4 : trip.carruagens || 4;
}

// Hora de partida (primeira estação com hora, no sentido da tabela).
function partidaDe(trip, stationsOrder) {
  for (const key of stationsOrder) if (trip[key]) return trip[key];
  return null;
}

function render() {
  const tableWrapper = document.getElementById("table-wrapper");
  const noTrains = document.getElementById("no-trains");

  if (!tableWrapper || !noTrains) return;
  if (!cachedData.lisboa || !cachedData.margem) return;

  const data =
    currentDirection === "lisboa" ? cachedData.lisboa : cachedData.margem;
  const stationsOrder = currentDirection === "lisboa" ? orderNorth : orderSouth;

  const filteredTrips = data.trips.filter((trip) => {
    if (currentDay === "semana") {
      return trip.horario === 0 || trip.horario === 1;
    } else {
      return trip.horario === 1 || trip.horario === 2;
    }
  });

  tripsById = new Map(filteredTrips.map((t) => [String(t.id), t]));

  if (filteredTrips.length === 0) {
    tableWrapper.classList.add("hidden");
    noTrains.classList.remove("hidden");
    return;
  }

  tableWrapper.classList.remove("hidden");
  noTrains.classList.add("hidden");

  // Próximo comboio: só quando a tabela é a do tipo de dia de hoje.
  let nextId = null;
  if (currentDay === tipoDeHoje()) {
    const agora = agoraMinutos();
    for (const trip of filteredTrips) {
      const m = minutosDoDia(partidaDe(trip, stationsOrder));
      if (m != null && m >= agora) {
        nextId = String(trip.id);
        break;
      }
    }
  }

  let html = `
      <table class="schedule-table">
          <thead>
              <tr>
                  <th class="details-col font-bold uppercase tracking-wider text-xs">Destino</th>
                  ${stationsOrder.map((key) => `<th class="station-col font-bold uppercase tracking-wider text-xs">${stationsHeader[key] || stationsMap[key]}</th>`).join("")}
              </tr>
          </thead>
          <tbody>
  `;

  filteredTrips.forEach((trip) => {
    const isSetubal = trip.service === 1;
    const textClass = isSetubal ? "hz-setubal" : "hz-coina";

    // LÓGICA DE CARRUAGENS: Forçar 4 em Fim de Semana / Feriados
    const carruagensNum = carruagensDe(trip);
    const isDouble = carruagensNum === 8;
    const underlineClass = isDouble ? "train-underline" : "";

    const trainBadge = `<span class="hz-badge${isDouble ? " is-8" : ""}" title="${carruagensNum} carruagens">${carruagensNum}</span>`;
    const destText = isSetubal ? "Setúbal" : "Coina";
    const partida = partidaDe(trip, stationsOrder) || "";
    const isNext = String(trip.id) === nextId;

    html += `
          <tr class="${isNext ? "is-next" : ""}" data-train-id="${trip.id}" tabindex="0" role="button"
              aria-label="Comboio ${trip.id} para ${destText}, parte às ${partida}. Ver percurso">
              <td class="details-col">
                  <div class="flex items-center justify-between">
                      <span class="hz-dest ${textClass}">${destText}</span>
                      ${trainBadge}
                  </div>
              </td>
              ${stationsOrder
                .map((station) => {
                  const time = trip[station];
                  return `
                    <td class="station-col ${textClass} ${time ? underlineClass : ""}">
                        ${time || '<span class="hz-none">—</span>'}
                    </td>`;
                })
                .join("")}
          </tr>
      `;
  });

  html += `</tbody></table>`;
  tableWrapper.innerHTML = html;

  // Abre no próximo comboio (por baixo do cabeçalho fixo); noutro tipo de
  // dia, ou depois do último, abre no início.
  tableWrapper.scrollLeft = 0;
  const nextRow = nextId
    ? tableWrapper.querySelector(`tr[data-train-id="${nextId}"]`)
    : null;
  const head = tableWrapper.querySelector("thead");
  tableWrapper.scrollTop = nextRow
    ? Math.max(0, nextRow.offsetTop - (head ? head.offsetHeight : 0))
    : 0;
}

// ─── PAINEL DE DETALHES ─────────────────────────────────────────────────
// O mesmo painel do mapa, da app e das estações (detalhes-comboio.js),
// sempre em horário programado: esta página não pede nada à rede, e o
// painel funciona offline (está guardado pelo service worker).

let painelDetalhes = null;

function getPainel() {
  if (painelDetalhes) return painelDetalhes;
  const DC = window.DetalhesComboio;
  if (!DC) return null;
  painelDetalhes = DC.create({
    panelId: "details-panel",
    backdropId: "details-backdrop",
    autoMount: true,
    zIndex: 60, // acima do cabeçalho fixo (z-50)
    semMini: true, // abre sempre inteiro; arrastar para baixo fecha
    // O percurso já vem com os nomes bonitos.
    stationName: (nome) => nome,
    // Horário programado: não há comboio no mapa.
    mapUrl: () => null,
    shareUrl: () => window.location.href,
    // As ligações aparecem como na app; aqui ainda não abrem nada.
    ligacoes: {
      unavailable: true,
      load: () => DC.carregarLigacoes(),
      list: (nome) => DC.ligacoesDaEstacao(nome),
    },
  });
  return painelDetalhes;
}

function comboioParaPainel(trip) {
  const stationsOrder = currentDirection === "lisboa" ? orderNorth : orderSouth;
  // "Já passou" só faz sentido na tabela do tipo de dia de hoje.
  const deHoje = currentDay === tipoDeHoje();
  const agora = agoraMinutos();
  const nodes = [];
  for (const key of stationsOrder) {
    const hora = trip[key];
    if (!hora) continue;
    const m = minutosDoDia(hora);
    nodes.push({
      ComboioPassou: deHoje && m != null && m < agora,
      HoraProgramada: hora + ":00",
      HoraReal: "HH:MM:SS",
      AtrasoReal: 0,
      HoraPrevista: hora + ":00",
      EstacaoID: key,
      NomeEstacao: stationsMap[key],
    });
  }
  const primeira = nodes[0];
  const ultima = nodes[nodes.length - 1];
  return {
    id: String(trip.id),
    numero: String(trip.id),
    origem: primeira ? primeira.NomeEstacao : "—",
    destino: ultima ? ultima.NomeEstacao : "—",
    nodes,
    carriages: carruagensDe(trip),
    // A lotação estimada só existe para os dias úteis (como na app).
    occupancy: currentDay === "semana" ? trip.ocupacao || null : null,
    live: false,
    isExtra: false,
    isSuppressed: false,
    isPerturbacao: false,
    isOffline: true,
    semMapa: true,
  };
}

function openDetails(trainId) {
  const trip = tripsById.get(String(trainId));
  if (!trip) return;
  const painel = getPainel();
  if (!painel) return;
  if (typeof window.sa_event === "function")
    window.sa_event("horarios_open_details");
  painel.open(comboioParaPainel(trip));
}
