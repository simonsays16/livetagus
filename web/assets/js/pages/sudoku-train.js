/* sudoku-train.js - Gestão da barra de tempo real do Sudoku */
//
// Em cada visita, a barra pergunta a estação e o sentido (já preenchidos
// com a última escolha). Não é obrigatório: o "×" esconde-a até à próxima
// visita, e as definições do Sudoku têm "Escolher estação e sentido".
//
// O próximo comboio vem do horário (os JSON, guardados para funcionar sem
// rede), corrigido com o tempo real da API quando há rede: atrasos,
// suprimidos e comboios que já passaram.

const FERTAGUS_STATIONS_SUDOKU = [
  { id: "9468122", key: "setubal", name: "Setúbal" },
  { id: "9468098", key: "palmela", name: "Palmela" },
  { id: "9468049", key: "venda_do_alcaide", name: "Venda do Alcaide" },
  { id: "9468007", key: "pinhal_novo", name: "Pinhal Novo" },
  { id: "9417095", key: "penalva", name: "Penalva" },
  { id: "9417236", key: "coina", name: "Coina" },
  { id: "9417186", key: "fogueteiro", name: "Fogueteiro" },
  { id: "9417152", key: "foros_de_amora", name: "Foros de Amora" },
  { id: "9417137", key: "corroios", name: "Corroios" },
  { id: "9417087", key: "pragal", name: "Pragal" },
  { id: "9467033", key: "campolide", name: "Campolide" },
  { id: "9466076", key: "sete_rios", name: "Sete Rios" },
  { id: "9466050", key: "entrecampos", name: "Entrecampos" },
  { id: "9466035", key: "roma_areeiro", name: "Roma-Areeiro" },
];
// Ordem no sentido de Lisboa (de Setúbal para Roma-Areeiro).
const ORDEM_LISBOA = FERTAGUS_STATIONS_SUDOKU.map((s) => s.key);

// Tempo real: /v2/fertagus/feed/{norte|sul} via window.LTApi (api-v2.js).

const ESCOLHA_KEY = "lt_sudoku_comboio"; // { st, dir } — só para preencher

let liveTargetDate = null;
let uiUpdateInterval = null;
let apiFetchInterval = null;
let escolha = null; // { st, dir } desta visita

const byId = (id) => document.getElementById(id);

// ─── HORAS ───────────────────────────────────────────────────────────────
// O dia de serviço começa às 04:00: os comboios da madrugada ainda são do
// dia anterior.
const INICIO_DIA_MIN = 4 * 60;
function minutosServico(hhmm) {
  const [h, m] = String(hhmm || "")
    .split(":")
    .map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const v = h * 60 + m;
  return v < INICIO_DIA_MIN ? v + 1440 : v;
}
function agoraServico() {
  const d = new Date();
  const v = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  return v < INICIO_DIA_MIN ? v + 1440 : v;
}
// Data (Date) de um "minuto de serviço" de hoje.
function dataDe(minServ) {
  const d = new Date();
  const agora = d.getHours() * 60 + d.getMinutes();
  d.setHours(0, 0, 0, 0);
  if (agora < INICIO_DIA_MIN) d.setDate(d.getDate() - 1);
  return new Date(d.getTime() + minServ * 60000);
}
function hhmm(minServ) {
  const m = Math.round(minServ) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

// ─── HORÁRIO (JSON) ──────────────────────────────────────────────────────
let horarioPromise = null;
function carregarHorario() {
  if (!horarioPromise) {
    horarioPromise = Promise.all(
      [
        "/data/json/fertagus_sentido_lisboa.json",
        "/data/json/fertagus_sentido_margem.json",
        "/data/json/feriados.json",
      ].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null))),
    )
      .then(([lisboa, margem, feriados]) => ({ lisboa, margem, feriados }))
      .catch(() => {
        horarioPromise = null; // tenta outra vez da próxima
        return null;
      });
  }
  return horarioPromise;
}

function tipoDeHoje(feriados) {
  const d = new Date();
  if (d.getHours() * 60 + d.getMinutes() < INICIO_DIA_MIN)
    d.setDate(d.getDate() - 1);
  const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return feriados && feriados[k] ? "fimdesemana" : "semana";
}

// Partidas do horário na estação e sentido escolhidos (o comboio tem de
// continuar para lá da estação: os que lá terminam não contam).
function partidasDoHorario(h, st, dir) {
  if (!h || !h.lisboa || !h.margem) return [];
  const dados = dir === "lisboa" ? h.lisboa : h.margem;
  const ordem = dir === "lisboa" ? ORDEM_LISBOA : [...ORDEM_LISBOA].reverse();
  const i = ordem.indexOf(st);
  const fds = tipoDeHoje(h.feriados) === "fimdesemana";
  const out = [];
  for (const t of dados.trips || []) {
    const ok = fds
      ? t.horario === 1 || t.horario === 2
      : t.horario === 0 || t.horario === 1;
    if (!ok || !t[st]) continue;
    if (!ordem.slice(i + 1).some((k) => t[k])) continue;
    const m = minutosServico(t[st]);
    if (m != null) out.push({ id: String(t.id), min: m, prog: m });
  }
  return out.sort((a, b) => a.min - b.min);
}

// ─── TEMPO REAL (API) ────────────────────────────────────────────────────
// Só o sentido escolhido: "lisboa" → feed/norte, "margem" → feed/sul.
async function comboiosAoVivo(dir) {
  const A = window.LTApi;
  if (!A) throw new Error("LTApi em falta");
  const dirV2 = A.DIR_V2[dir] || "norte";
  const res = await A.get(A.PATHS.feed(dirV2));
  if (!res.ok) throw new Error("Erro na API");
  const raw = await res.json();
  if (!raw || raw.err) throw new Error("Erro na API");
  const data = A.feedToV1(raw, dirV2);
  return Object.values(data).filter((t) => t && t["id-comboio"]);
}

const KEY_POR_ID = Object.fromEntries(
  FERTAGUS_STATIONS_SUDOKU.map((s) => [s.id, s.key]),
);

// O que a API diz deste comboio nesta estação: null = não passa aqui neste
// sentido; senão { min, atraso, suprimido, passou }.
function estadoAoVivo(t, st, dir) {
  const nodes = t.NodesPassagemComboio || [];
  const i = nodes.findIndex((n) => KEY_POR_ID[String(n.EstacaoID)] === st);
  if (i < 0 || i === nodes.length - 1) return null; // não passa ou termina aqui
  const seguinte = KEY_POR_ID[String(nodes[i + 1].EstacaoID)];
  const vaiParaLisboa =
    ORDEM_LISBOA.indexOf(seguinte) > ORDEM_LISBOA.indexOf(st);
  if ((dir === "lisboa") !== vaiParaLisboa) return null;
  const n = nodes[i];
  const prog = minutosServico(String(n.HoraProgramada || "").slice(0, 5));
  let prev = minutosServico(String(n.HoraPrevista || "").slice(0, 5));
  let atraso = prev != null && prog != null ? Math.max(0, prev - prog) : 0;
  const m = /atraso\D*(\d+)/i.exec(t.SituacaoComboio || "");
  if (m && Number(m[1]) > atraso) atraso = Number(m[1]);
  if (prog == null) return null;
  return {
    prog,
    min: prog + atraso,
    atraso,
    suprimido: /suprimido/i.test(t.SituacaoComboio || ""),
    passou: !!n.ComboioPassou,
  };
}

// ─── BARRA ───────────────────────────────────────────────────────────────
function lerEscolha() {
  try {
    const v = JSON.parse(localStorage.getItem(ESCOLHA_KEY) || "null");
    if (v && ORDEM_LISBOA.includes(v.st)) return v;
  } catch (_) {}
  // Primeira vez: a origem do app, se houver.
  const org = localStorage.getItem("ft_org");
  return ORDEM_LISBOA.includes(org) ? { st: org, dir: null } : null;
}

function mostrarPergunta() {
  const anterior = lerEscolha();
  const sel = byId("banner-station");
  if (sel && !sel.options.length) {
    sel.innerHTML =
      `<option value="">Estação</option>` +
      FERTAGUS_STATIONS_SUDOKU.map(
        (s) => `<option value="${s.key}">${s.name}</option>`,
      ).join("");
  }
  if (sel) sel.value = anterior ? anterior.st : "";
  atualizarBotoesSentido(anterior && anterior.dir);
  byId("train-info-banner").classList.remove("hidden");
  byId("banner-live").classList.add("hidden");
  byId("banner-ask").classList.remove("hidden");
  pararAtualizacoes();
}

// Lisboa não faz sentido em Roma-Areeiro, nem Margem em Setúbal.
function atualizarBotoesSentido(ultimo) {
  const st = byId("banner-station") ? byId("banner-station").value : "";
  document.querySelectorAll(".sd-ask-dir").forEach((b) => {
    const dir = b.dataset.dir;
    b.disabled =
      !st ||
      (dir === "lisboa" && st === "roma_areeiro") ||
      (dir === "margem" && st === "setubal");
    b.classList.toggle("is-last", !!ultimo && dir === ultimo && !b.disabled);
  });
}

function esconderBarra() {
  byId("train-info-banner").classList.add("hidden");
  pararAtualizacoes();
}

function pararAtualizacoes() {
  if (uiUpdateInterval) clearInterval(uiUpdateInterval);
  if (apiFetchInterval) clearInterval(apiFetchInterval);
  uiUpdateInterval = apiFetchInterval = null;
  liveTargetDate = null;
}

function escolher(st, dir) {
  escolha = { st, dir };
  try {
    localStorage.setItem(ESCOLHA_KEY, JSON.stringify(escolha));
  } catch (_) {}
  const info = FERTAGUS_STATIONS_SUDOKU.find((s) => s.key === st);
  byId("banner-org").innerText = info ? info.name : "";
  byId("banner-dst").innerText = dir === "lisboa" ? "Lisboa" : "Margem Sul";
  byId("banner-status").innerText = "A atualizar...";
  byId("banner-countdown").innerText = "--:--";
  byId("banner-dot").className =
    "w-1.5 h-1.5 rounded-full bg-yellow-500 animate-pulse shrink-0";
  byId("banner-ask").classList.add("hidden");
  byId("banner-live").classList.remove("hidden");

  fetchNextTrainAndSetupBanner();
  pararAtualizacoesSoTimers();
  uiUpdateInterval = setInterval(updateLiveCountdown, 1000);
  apiFetchInterval = setInterval(fetchNextTrainAndSetupBanner, 30000);
  window.LTEvento?.("sudoku_comboio_escolher");
}
function pararAtualizacoesSoTimers() {
  if (uiUpdateInterval) clearInterval(uiUpdateInterval);
  if (apiFetchInterval) clearInterval(apiFetchInterval);
}

let pedidoAtual = 0;
async function fetchNextTrainAndSetupBanner() {
  if (!escolha) return;
  const { st, dir } = escolha;
  const pedido = ++pedidoAtual;

  const [horario, vivo] = await Promise.all([
    carregarHorario(),
    comboiosAoVivo(dir).catch(() => null),
  ]);
  if (
    pedido !== pedidoAtual ||
    !escolha ||
    escolha.st !== st ||
    escolha.dir !== dir
  )
    return;

  const agora = agoraServico();
  const candidatos = new Map(); // id → { min, atraso, live }

  for (const p of partidasDoHorario(horario, st, dir))
    candidatos.set(p.id, { min: p.min, atraso: 0, live: false });

  if (vivo) {
    for (const t of vivo) {
      const id = String(t["id-comboio"]);
      const e = estadoAoVivo(t, st, dir);
      if (!e) continue;
      if (e.suprimido || e.passou) {
        candidatos.delete(id);
        continue;
      }
      candidatos.set(id, { min: e.min, atraso: e.atraso, live: true });
    }
  }

  // Um comboio que devia ter passado há mais de 2 minutos e de que a API
  // não sabe nada já não conta.
  const lista = [...candidatos.values()]
    .filter((c) => c.min >= agora - (c.live ? 0 : 2))
    .sort((a, b) => a.min - b.min);
  const proximo = lista[0];

  if (!proximo) {
    byId("banner-status").innerText =
      horario || vivo ? "Fim de serviço" : "Sem dados";
    byId("banner-countdown").innerText = horario || vivo ? "AMANHÃ" : "--:--";
    byId("banner-countdown").classList.remove("animate-pulse");
    byId("banner-dot").className =
      "w-1.5 h-1.5 rounded-full shrink-0 bg-zinc-500";
    liveTargetDate = null;
    return;
  }

  let statusText, dotColor;
  if (!vivo) {
    statusText = "Horário programado";
    dotColor = "bg-zinc-500";
  } else if (!proximo.live) {
    statusText = `Programado · ${hhmm(proximo.min)}`;
    dotColor = "bg-zinc-500";
  } else if (proximo.atraso > 0) {
    statusText = `Atraso ${proximo.atraso} min · ${hhmm(proximo.min)}`;
    dotColor = "bg-yellow-500 animate-pulse";
  } else {
    statusText = `A horas · ${hhmm(proximo.min)}`;
    dotColor = "bg-emerald-500 animate-pulse";
  }
  byId("banner-status").innerText = statusText;
  byId("banner-when").innerText = "Próximo";
  byId("banner-dot").className =
    `w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`;
  liveTargetDate = dataDe(proximo.min);
  updateLiveCountdown();
}

function updateLiveCountdown() {
  if (!liveTargetDate) return;
  const now = new Date();
  let diff = Math.floor((liveTargetDate - now) / 1000);

  if (diff <= 0) {
    byId("banner-countdown").innerText = "A Chegar";
    byId("banner-countdown").classList.add("animate-pulse");
    return;
  }

  const min = Math.floor(diff / 60);
  const sec = Math.floor((diff % 60) / 10) * 10;
  // Mais de uma hora: a hora da partida em vez da contagem.
  byId("banner-countdown").innerText =
    min >= 60
      ? liveTargetDate.toLocaleTimeString("pt-PT", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : `${min} min ${sec.toString().padStart(2, "0")} s`;
  byId("banner-countdown").classList.remove("animate-pulse");
}

function initSudokuTrainBanner() {
  const sel = byId("banner-station");
  if (!sel || !byId("banner-ask")) return;

  sel.addEventListener("change", () => atualizarBotoesSentido(null));
  document.querySelectorAll(".sd-ask-dir").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.disabled || !sel.value) return;
      escolher(sel.value, b.dataset.dir);
    }),
  );
  byId("banner-ask-close").addEventListener("click", esconderBarra);
  const live = byId("banner-live");
  live.addEventListener("click", mostrarPergunta);
  live.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      mostrarPergunta();
    }
  });

  // As definições do Sudoku reabrem a pergunta.
  window.sudokuPerguntarComboio = mostrarPergunta;

  // Quem já vai num comboio (viagem.js) tem a barra dele em baixo: esta, que
  // pergunta por que comboio se espera, só volta quando essa viagem acabar.
  const vaiNumComboio = () => {
    try {
      return !!localStorage.getItem("lt_viagem");
    } catch (_) {
      return false;
    }
  };
  let escondida = vaiNumComboio();
  window.addEventListener("lt:viagem", () => {
    const vai = vaiNumComboio();
    if (vai === escondida) return;
    escondida = vai;
    if (vai) esconderBarra();
    else mostrarPergunta();
  });

  // O horário fica pronto antes de a pessoa escolher.
  carregarHorario();
  if (!escondida) mostrarPergunta();
}
