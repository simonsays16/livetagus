/* Filename: sudoku.js */

// 1. Definição dos Ícones Lucide (Movido do HTML)
window.lucide = {
  createIcons: () => {
    const icons = {
      "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
      "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
      pause:
        '<rect width="4" height="16" x="6" y="4" /><rect width="4" height="16" x="14" y="4" />',
      play: '<polygon points="5 3 19 12 5 21 5 3" />',
      eraser:
        '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
      settings:
        '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1-1-1.72v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
      "refresh-cw":
        '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
      moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
      x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
      trophy:
        '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
      calendar:
        '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
    };

    document.querySelectorAll("[data-lucide]").forEach((element) => {
      const key = element.getAttribute("data-lucide");
      if (!icons[key]) return;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", "24");
      svg.setAttribute("height", "24");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      const currentClasses = element.getAttribute("class") || "";
      svg.setAttribute(
        "class",
        `lucide lucide-${key} ${currentClasses}`.trim(),
      );
      if (element.id) svg.setAttribute("id", element.id);
      svg.innerHTML = icons[key];
      element.parentNode.replaceChild(svg, element);
    });
  },
};

// ═══ MOTOR ═══════════════════════════════════════════════════════════════
// A grelha é uma lista de 81 casas (0 = vazia); o jogo usa linhas de 9.
// Tudo o que é aleatório passa por um gerador com semente, para o desafio
// diário ser exatamente o mesmo em qualquer telemóvel ou browser.

const sudokuEngine = {
  BLANK: 0,

  // Gerador com semente (mulberry32).
  rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },
  // Texto → semente de 32 bits (FNV-1a).
  hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  },
  // Fisher–Yates. Nunca sort(() => random - 0.5): além de enviesado, o
  // resultado depende do algoritmo de ordenação de cada browser.
  shuffle(arr, rnd) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  },

  bits(m) {
    let n = 0;
    while (m) {
      m &= m - 1;
      n++;
    }
    return n;
  },

  // Números já usados em cada linha, coluna e caixa (bit n = número n).
  masks(g) {
    const row = new Uint16Array(9),
      col = new Uint16Array(9),
      box = new Uint16Array(9);
    for (let i = 0; i < 81; i++) {
      const v = g[i];
      if (!v) continue;
      const r = (i / 9) | 0,
        c = i % 9,
        bit = 1 << v;
      row[r] |= bit;
      col[c] |= bit;
      box[((r / 3) | 0) * 3 + ((c / 3) | 0)] |= bit;
    }
    return { row, col, box };
  },

  // Conta soluções até "limite" (2 chega para saber se é única). Vai sempre
  // à casa com menos candidatos: rápido e sem nada de aleatório.
  countSolutions(grid, limite = 2) {
    const g = Uint8Array.from(grid);
    const { row, col, box } = this.masks(g);
    const bits = this.bits;
    let count = 0;
    (function rec() {
      if (count >= limite) return;
      let best = -1,
        bestCand = 0,
        bestN = 10;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const r = (i / 9) | 0,
          c = i % 9;
        const cand =
          ~(row[r] | col[c] | box[((r / 3) | 0) * 3 + ((c / 3) | 0)]) & 0x3fe;
        const n = bits(cand);
        if (n < bestN) {
          best = i;
          bestCand = cand;
          bestN = n;
          if (n <= 1) break;
        }
      }
      if (best < 0) {
        count++;
        return;
      }
      if (bestN === 0) return;
      const r = (best / 9) | 0,
        c = best % 9,
        b = ((r / 3) | 0) * 3 + ((c / 3) | 0);
      for (let v = 1; v <= 9; v++) {
        const bit = 1 << v;
        if (!(bestCand & bit)) continue;
        g[best] = v;
        row[r] |= bit;
        col[c] |= bit;
        box[b] |= bit;
        rec();
        g[best] = 0;
        row[r] &= ~bit;
        col[c] &= ~bit;
        box[b] &= ~bit;
        if (count >= limite) return;
      }
    })();
    return count;
  },

  // Grelha completa e válida, aleatória.
  fill(rnd) {
    const g = new Uint8Array(81);
    const { row, col, box } = this.masks(g);
    const self = this;
    (function rec(i) {
      if (i === 81) return true;
      const r = (i / 9) | 0,
        c = i % 9,
        b = ((r / 3) | 0) * 3 + ((c / 3) | 0);
      for (const v of self.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], rnd)) {
        const bit = 1 << v;
        if ((row[r] | col[c] | box[b]) & bit) continue;
        g[i] = v;
        row[r] |= bit;
        col[c] |= bit;
        box[b] |= bit;
        if (rec(i + 1)) return true;
        g[i] = 0;
        row[r] &= ~bit;
        col[c] &= ~bit;
        box[b] &= ~bit;
      }
      return false;
    })(0);
    return g;
  },

  // Tira até "remover" números, mantendo a solução única. Simétrico: tira
  // aos pares (a casa e a oposta pelo centro), como nos jornais.
  carve(solution, remover, rnd, simetrico) {
    const p = Uint8Array.from(solution);
    const pos = this.shuffle(
      Array.from({ length: 81 }, (_, i) => i),
      rnd,
    );
    const visto = new Uint8Array(81);
    let tirados = 0;
    for (const i of pos) {
      if (tirados >= remover) break;
      if (visto[i]) continue;
      const par = simetrico && 80 - i !== i ? [i, 80 - i] : [i];
      par.forEach((k) => (visto[k] = 1));
      if (tirados + par.length > remover) continue;
      const antes = par.map((k) => p[k]);
      par.forEach((k) => (p[k] = 0));
      if (this.countSolutions(p, 2) === 1) tirados += par.length;
      else par.forEach((k, n) => (p[k] = antes[n]));
    }
    return p;
  },

  // ─── DIFICULDADE ──────────────────────────────────────────────────────
  // Resolve só com lógica, sempre com a técnica mais simples que funcione,
  // e devolve a mais difícil de que precisou:
  //   1 casa com um só candidato · 2 único lugar de um número numa linha,
  //   coluna ou caixa · 3 candidatos bloqueados · 4 pares (nus e escondidos)
  //   Infinity: estas técnicas não chegam (era preciso adivinhar).
  grade(puzzle) {
    const g = Uint8Array.from(puzzle);
    const U = this.unidades();
    const P = this.vizinhos();
    const cand = new Uint16Array(81);
    const { row, col, box } = this.masks(g);
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const r = (i / 9) | 0,
        c = i % 9;
      cand[i] =
        ~(row[r] | col[c] | box[((r / 3) | 0) * 3 + ((c / 3) | 0)]) & 0x3fe;
    }
    const por = (i, v) => {
      g[i] = v;
      cand[i] = 0;
      const bit = 1 << v;
      for (const k of P[i]) cand[k] &= ~bit;
    };
    let nivel = 0;
    for (;;) {
      let vazia = false,
        feito = false;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        vazia = true;
        if (cand[i] === 0) return Infinity; // contradição
        if (!feito && this.bits(cand[i]) === 1) {
          por(i, 31 - Math.clz32(cand[i]));
          feito = true;
        }
      }
      if (!vazia) return nivel;
      if (feito) {
        nivel = Math.max(nivel, 1);
        continue;
      }
      for (const u of U) {
        for (let v = 1; v <= 9 && !feito; v++) {
          const bit = 1 << v;
          let onde = -1,
            n = 0;
          for (const i of u) {
            if (g[i] === v) {
              n = -1;
              break;
            }
            if (!g[i] && cand[i] & bit) {
              onde = i;
              n++;
            }
          }
          if (n === 1) {
            por(onde, v);
            feito = true;
          }
        }
        if (feito) break;
      }
      if (feito) {
        nivel = Math.max(nivel, 2);
        continue;
      }
      if (this.bloqueados(g, cand)) {
        nivel = Math.max(nivel, 3);
        continue;
      }
      if (this.paresNus(g, cand) || this.paresEscondidos(g, cand)) {
        nivel = Math.max(nivel, 4);
        continue;
      }
      return Infinity;
    }
  },

  // 27 unidades: 9 linhas, 9 colunas, 9 caixas.
  _unidades: null,
  unidades() {
    if (this._unidades) return this._unidades;
    const u = [];
    for (let r = 0; r < 9; r++)
      u.push(Array.from({ length: 9 }, (_, c) => r * 9 + c));
    for (let c = 0; c < 9; c++)
      u.push(Array.from({ length: 9 }, (_, r) => r * 9 + c));
    for (let b = 0; b < 9; b++) {
      const r0 = ((b / 3) | 0) * 3,
        c0 = (b % 3) * 3,
        cel = [];
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) cel.push((r0 + r) * 9 + c0 + c);
      u.push(cel);
    }
    return (this._unidades = u);
  },
  // Casas que partilham linha, coluna ou caixa com cada casa.
  _vizinhos: null,
  vizinhos() {
    if (this._vizinhos) return this._vizinhos;
    const s = Array.from({ length: 81 }, () => new Set());
    for (const un of this.unidades())
      for (const i of un) for (const k of un) if (k !== i) s[i].add(k);
    return (this._vizinhos = s.map((x) => [...x]));
  },

  // Um número que, numa caixa, só cabe numa linha (ou coluna) sai do resto
  // dessa linha; e o inverso, de uma linha para a caixa.
  bloqueados(g, cand) {
    const U = this.unidades();
    const caixaDe = (i) => 18 + (((i / 27) | 0) * 3 + (((i % 9) / 3) | 0));
    let mudou = false;
    for (let b = 18; b < 27; b++) {
      for (let v = 1; v <= 9; v++) {
        const bit = 1 << v;
        const cs = U[b].filter((i) => !g[i] && cand[i] & bit);
        if (cs.length < 2) continue;
        const r0 = (cs[0] / 9) | 0,
          c0 = cs[0] % 9;
        let linha = null;
        if (cs.every((i) => ((i / 9) | 0) === r0)) linha = U[r0];
        else if (cs.every((i) => i % 9 === c0)) linha = U[9 + c0];
        if (!linha) continue;
        for (const i of linha)
          if (caixaDe(i) !== b && !g[i] && cand[i] & bit) {
            cand[i] &= ~bit;
            mudou = true;
          }
      }
    }
    for (let l = 0; l < 18; l++) {
      for (let v = 1; v <= 9; v++) {
        const bit = 1 << v;
        const cs = U[l].filter((i) => !g[i] && cand[i] & bit);
        if (cs.length < 2) continue;
        const b = caixaDe(cs[0]);
        if (!cs.every((i) => caixaDe(i) === b)) continue;
        for (const i of U[b])
          if (!U[l].includes(i) && !g[i] && cand[i] & bit) {
            cand[i] &= ~bit;
            mudou = true;
          }
      }
    }
    return mudou;
  },
  paresNus(g, cand) {
    let mudou = false;
    for (const un of this.unidades()) {
      const dois = un.filter((i) => !g[i] && this.bits(cand[i]) === 2);
      for (let a = 0; a < dois.length; a++)
        for (let b = a + 1; b < dois.length; b++) {
          const m = cand[dois[a]];
          if (m !== cand[dois[b]]) continue;
          for (const i of un)
            if (i !== dois[a] && i !== dois[b] && !g[i] && cand[i] & m) {
              cand[i] &= ~m;
              mudou = true;
            }
        }
    }
    return mudou;
  },
  paresEscondidos(g, cand) {
    let mudou = false;
    for (const un of this.unidades()) {
      const onde = [];
      for (let v = 1; v <= 9; v++) {
        const bit = 1 << v;
        const cs = un.filter((i) => !g[i] && cand[i] & bit);
        if (cs.length === 2) onde.push({ v, cs });
      }
      for (let a = 0; a < onde.length; a++)
        for (let b = a + 1; b < onde.length; b++) {
          const A = onde[a].cs,
            B = onde[b].cs;
          if (A[0] !== B[0] || A[1] !== B[1]) continue;
          const m = (1 << onde[a].v) | (1 << onde[b].v);
          for (const i of A)
            if (cand[i] & ~m) {
              cand[i] &= m;
              mudou = true;
            }
        }
    }
    return mudou;
  },

  to2D(a) {
    return Array.from({ length: 9 }, (_, r) =>
      Array.from(a.slice(r * 9, r * 9 + 9)),
    );
  },

  // Jogo livre: como antes, pelo número de casas tiradas. No difícil, um
  // jogo que só se resolva a adivinhar é trocado por outro.
  generate(removedCount, rnd = Math.random) {
    let solution, puzzle;
    for (let tentativa = 0; tentativa < 20; tentativa++) {
      solution = this.fill(rnd);
      puzzle = this.carve(solution, removedCount, rnd, false);
      if (removedCount < 50 || this.grade(puzzle) !== Infinity) break;
    }
    return { puzzle: this.to2D(puzzle), solution: this.to2D(solution) };
  },

  // Desafio diário: o mesmo jogo para toda a gente nessa data. Média-alta:
  // 30 pistas ou menos e precisa de candidatos bloqueados ou de pares
  // (nível 3–4), mas resolve-se sem adivinhar. As tentativas seguem a
  // mesma sequência em todo o lado, por isso o resultado também é igual.
  // Mudar isto muda os desafios: a versão ("v1") faz parte da semente.
  daily(dateStr) {
    let reserva = null;
    for (let tentativa = 0; tentativa < 80; tentativa++) {
      const rnd = this.rng(
        this.hash(`livetagus-sudoku-v1:${dateStr}:${tentativa}`),
      );
      const solution = this.fill(rnd);
      const puzzle = this.carve(solution, 56, rnd, true);
      const nivel = this.grade(puzzle);
      const pistas = puzzle.reduce((n, v) => n + (v ? 1 : 0), 0);
      if (nivel >= 3 && nivel <= 4 && pistas <= 30)
        return { puzzle: this.to2D(puzzle), solution: this.to2D(solution) };
      if (!reserva && nivel >= 2 && nivel <= 4) reserva = { puzzle, solution };
    }
    // Nunca aconteceu nos testes; fica por segurança (também determinística).
    if (!reserva) {
      const rnd = this.rng(this.hash(`livetagus-sudoku-v1:${dateStr}:r`));
      const solution = this.fill(rnd);
      reserva = { puzzle: this.carve(solution, 50, rnd, true), solution };
    }
    return {
      puzzle: this.to2D(reserva.puzzle),
      solution: this.to2D(reserva.solution),
    };
  },
};

// ═══ GUARDAR ═════════════════════════════════════════════════════════════
// Tudo neste dispositivo (localStorage). "Apagar tudo" nas Definições limpa.
const SD = {
  LIVRE: "lt_sudoku_livre", // jogo livre a meio
  DIA: "lt_sudoku_d_", // + data: desafio diário a meio
  RESULTADOS: "lt_sudoku_diario", // { data: { t, e, desafio } }
  MODO: "lt_sudoku_modo", // último jogo aberto: { m: "livre" | "diario", d }
  get(k) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : null;
    } catch (_) {
      return null;
    }
  },
  set(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(v));
    } catch (_) {}
  },
};

const DIAS_ATRAS = 29; // hoje + 29 dias para trás: os últimos 30 dias
const MESES = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];
const MESES_LONGOS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

// Data de hoje em Lisboa (AAAA-MM-DD): igual para toda a gente, esteja o
// telemóvel em que fuso estiver.
function hojeLisboa() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Lisbon",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch (_) {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
}
// Datas disponíveis: hoje primeiro, depois os 29 dias anteriores.
function diasDisponiveis() {
  const [a, m, d] = hojeLisboa().split("-").map(Number);
  const out = [];
  for (let i = 0; i <= DIAS_ATRAS; i++) {
    const x = new Date(Date.UTC(a, m - 1, d - i));
    out.push(x.toISOString().slice(0, 10));
  }
  return out;
}
function dataCurta(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MESES[m - 1]}`;
}
function nomeDoDia(iso, dias) {
  const i = dias.indexOf(iso);
  if (i === 0) return "Hoje";
  if (i === 1) return "Ontem";
  const [a, m, d] = iso.split("-").map(Number);
  return SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
}
function mmss(s) {
  s = Math.max(0, Math.floor(s));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
// Diferença em texto curto: "34 s" ou "1:22".
function diferenca(s) {
  s = Math.abs(Math.round(s));
  return s < 60
    ? `${s} s`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function sa(nome, dados) {
  window.LTEvento?.(nome, dados);
}

// Link de desafio: /sudoku#d=AAAA-MM-DD&t=segundos. Fragmento (#): não vai
// ao servidor.
function lerDesafioDoLink() {
  const h = window.location.hash;
  if (!h || h.length < 2) return null;
  let p;
  try {
    p = new URLSearchParams(h.slice(1));
  } catch (_) {
    return null;
  }
  if (!p.has("d")) return null;
  const d = p.get("d") || "";
  const t = Number(p.get("t"));
  try {
    history.replaceState(null, "", location.pathname + location.search);
  } catch (_) {}
  const dataOk = /^\d{4}-\d{2}-\d{2}$/.test(d);
  const tempoOk = Number.isInteger(t) && t > 0 && t < 86400;
  return { d: dataOk ? d : null, t: tempoOk ? t : null };
}

// ═══ JOGO ════════════════════════════════════════════════════════════════

const game = {
  state: {
    puzzle: [],
    solution: [],
    userGrid: [],
    selected: null,
    timer: 0,
    isPaused: false,
    difficulty: "medium",
    errors: 0,
    notesMode: false,
    notes: {},
    history: [],
    numberCounts: {},
    // "livre" ou "diario" (com a data em "date")
    mode: "livre",
    date: null,
    // Tempo a bater (vindo de um link de desafio), em segundos.
    desafio: null,
    // Desafio diário já resolvido: tabuleiro só para ver.
    concluido: false,
    // À espera de aceitar o desafio: o tempo ainda não conta.
    aguarda: false,
  },
  timerInterval: null,
  pausaAntes: false,

  init() {
    this.setupEventListeners();
    this.limparAntigos();

    const link = lerDesafioDoLink();
    if (link) this.abrirLink(link);
    else this.retomar();
    // Um link de desafio aberto com a página já aberta (só muda o #).
    window.addEventListener("hashchange", () => {
      const l = lerDesafioDoLink();
      if (l) this.abrirLink(l);
    });

    document.addEventListener("keydown", (e) => {
      if (this.state.isPaused || this.state.aguarda) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
        e.preventDefault();
        this.undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key >= "1" && e.key <= "9") this.inputNumber(parseInt(e.key));
      if (e.key === "Backspace" || e.key === "Delete") this.erase();
      if (e.key === "ArrowUp") this.moveSelection(-1, 0);
      if (e.key === "ArrowDown") this.moveSelection(1, 0);
      if (e.key === "ArrowLeft") this.moveSelection(0, -1);
      if (e.key === "ArrowRight") this.moveSelection(0, 1);
    });

    // Sair da app pausa o jogo (o tempo não conta enquanto não se vê) e
    // guarda-o: ao voltar, continua onde estava.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        if (this.emJogo() && !this.state.isPaused) this.togglePause();
        this.guardar();
      }
    });
    window.addEventListener("pagehide", () => this.guardar());

    this.atualizarPontoDiario();
  },

  emJogo() {
    return !this.state.concluido && !this.state.aguarda;
  },

  // NOVO: Liga todos os cliques aos botões correspondentes sem usar 'onclick' no HTML
  setupEventListeners() {
    const on = (id, fn) =>
      document.getElementById(id)?.addEventListener("click", fn);
    on("btn-pause-header", () => this.togglePause());
    on("btn-settings-header", () => this.openSettings());
    on("btn-daily-header", () => this.abrirDiario());

    on("btn-undo", () => this.undo());
    on("btn-erase", () => this.erase());
    on("btn-notes", () => this.toggleNotes());
    on("btn-new-game", () => this.initGame());

    for (let i = 1; i <= 9; i++) on(`numpad-${i}`, () => this.inputNumber(i));

    on("btn-resume-pause", () => this.togglePause());
    on("settings-overlay-bg", () => this.closeSettings());
    on("btn-settings-close", () => this.closeSettings());
    on("btn-settings-restart", () => {
      this.restartGame();
      this.closeSettings(true);
    });
    on("btn-settings-train", () => {
      this.closeSettings();
      if (typeof window.sudokuPerguntarComboio === "function")
        window.sudokuPerguntarComboio();
    });
    on("btn-win-new-game", () => this.initGame());
    // Tocar fora do cartão fecha-o e mostra o tabuleiro resolvido.
    document.getElementById("win-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "win-modal") this.mostrar("win-modal", false);
    });
    on("btn-win-share", (e) => this.partilhar(e.currentTarget));
    on("daily-overlay-bg", () => this.fecharDiario());
    on("btn-daily-close", () => this.fecharDiario());
    on("cal-prev", () => this.mudarMes(-1));
    on("cal-next", () => this.mudarMes(1));
    on("btn-challenge-go", () => this.fecharDesafio());

    document.querySelectorAll(".diff-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const diff = e.target.closest(".diff-btn").dataset.diff;
        if (diff) this.setDifficulty(diff);
      });
    });

    document.getElementById("daily-list")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-dia]");
      if (!b) return;
      this.fecharDiario(true);
      this.abrirDia(b.dataset.dia);
    });

    // Escape fecha a folha aberta.
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.visivel("daily-modal")) this.fecharDiario();
      else if (this.visivel("settings-modal")) this.closeSettings();
    });
  },

  visivel(id) {
    const el = document.getElementById(id);
    return !!el && !el.classList.contains("hidden");
  },
  mostrar(id, v) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("hidden", !v);
    el.classList.toggle("flex", !!v);
  },

  // ─── ARRANQUE ─────────────────────────────────────────────────────────
  // Continua o último jogo: o desafio diário a meio (se ainda estiver nos
  // 30 dias), ou o jogo livre guardado, ou um jogo livre novo.
  retomar() {
    const ultimo = SD.get(SD.MODO);
    const dias = diasDisponiveis();
    if (
      ultimo &&
      ultimo.m === "diario" &&
      dias.includes(ultimo.d) &&
      SD.get(SD.DIA + ultimo.d) &&
      !this.resultado(ultimo.d)
    ) {
      this.abrirDia(ultimo.d);
      return;
    }
    const livre = SD.get(SD.LIVRE);
    if (this.valido(livre)) {
      this.carregar(livre, "livre");
      return;
    }
    this.initGame();
  },

  // Um jogo guardado tem de ter as grelhas inteiras (o localStorage pode
  // ter sido mexido à mão ou vir de uma versão antiga).
  valido(j) {
    const ok = (g) =>
      Array.isArray(g) &&
      g.length === 9 &&
      g.every(
        (l) =>
          Array.isArray(l) &&
          l.length === 9 &&
          l.every((v) => Number.isInteger(v) && v >= 0 && v <= 9),
      );
    return !!j && ok(j.puzzle) && ok(j.solution) && ok(j.userGrid);
  },

  limparAntigos() {
    const dias = diasDisponiveis();
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (
          k &&
          k.indexOf(SD.DIA) === 0 &&
          !dias.includes(k.slice(SD.DIA.length))
        )
          localStorage.removeItem(k);
      }
    } catch (_) {}
    // Resultados: fica um ano de histórico.
    const r = SD.get(SD.RESULTADOS);
    if (r && typeof r === "object") {
      const limite = new Date(Date.now() - 365 * 864e5)
        .toISOString()
        .slice(0, 10);
      let mudou = false;
      for (const d of Object.keys(r))
        if (d < limite) {
          delete r[d];
          mudou = true;
        }
      if (mudou) SD.set(SD.RESULTADOS, r);
    }
  },

  // Estado de base para um jogo novo (livre ou diário).
  novoEstado(puzzle, solution) {
    Object.assign(this.state, {
      puzzle,
      solution,
      userGrid: puzzle.map((l) => l.slice()),
      notes: {},
      errors: 0,
      timer: 0,
      isPaused: false,
      selected: null,
      history: [],
      desafio: null,
      concluido: false,
      aguarda: false,
      contado: false, // o sudoku_jogar deste jogo já foi contado
    });
  },
  // Para as estatísticas: livre, diario ou desafio (diário aberto por link).
  modoJogo() {
    if (this.state.mode !== "diario") return "livre";
    return this.state.desafio ? "desafio" : "diario";
  },

  fecharModais() {
    [
      "win-modal",
      "settings-modal",
      "pause-overlay",
      "daily-modal",
      "challenge-modal",
    ].forEach((id) => this.mostrar(id, false));
  },

  // Jogo livre novo (botão "Novo", dificuldade, "Novo Jogo" no fim). Um
  // desafio diário a meio fica guardado.
  initGame() {
    if (this.state.mode === "diario") this.guardar();
    this.fecharModais();
    const diffMap = { easy: 30, medium: 40, hard: 50 };
    const removeCount = diffMap[this.state.difficulty] || 40;
    const data = sudokuEngine.generate(removeCount);
    this.state.mode = "livre";
    this.state.date = null;
    this.novoEstado(data.puzzle, data.solution);
    SD.set(SD.MODO, { m: "livre" });
    this.depoisDeCarregar();
    this.guardar();
  },

  // Repõe um jogo guardado.
  carregar(j, modo) {
    this.fecharModais();
    this.state.mode = modo;
    this.state.date = modo === "diario" ? j.date : null;
    if (modo === "livre" && ["easy", "medium", "hard"].includes(j.difficulty))
      this.state.difficulty = j.difficulty;
    this.novoEstado(j.puzzle, j.solution);
    this.state.userGrid = j.userGrid.map((l) => l.slice());
    this.state.notes = j.notes && typeof j.notes === "object" ? j.notes : {};
    this.state.errors = Number(j.errors) || 0;
    this.state.timer = Number(j.timer) || 0;
    this.state.history = Array.isArray(j.history) ? j.history.slice(-100) : [];
    this.state.desafio = Number(j.desafio) > 0 ? Number(j.desafio) : null;
    SD.set(
      SD.MODO,
      modo === "diario" ? { m: "diario", d: j.date } : { m: "livre" },
    );
    this.depoisDeCarregar();
  },

  depoisDeCarregar() {
    this.updateNumpad();
    this.renderBoard();
    this.updateUI();
    this.renderTimer();
    this.startTimer();
    this.loadBestTime();
  },

  guardar() {
    const s = this.state;
    if (!s.puzzle.length || s.concluido) return;
    const j = {
      puzzle: s.puzzle,
      solution: s.solution,
      userGrid: s.userGrid,
      notes: s.notes,
      errors: s.errors,
      timer: s.timer,
      history: s.history.slice(-100),
    };
    if (s.mode === "diario") {
      j.date = s.date;
      if (s.desafio) j.desafio = s.desafio;
      SD.set(SD.DIA + s.date, j);
    } else {
      j.difficulty = s.difficulty;
      SD.set(SD.LIVRE, j);
    }
  },

  // ─── DESAFIO DIÁRIO ───────────────────────────────────────────────────
  resultado(data) {
    const r = SD.get(SD.RESULTADOS);
    const x = r && r[data];
    return x && Number(x.t) > 0 ? x : null;
  },

  // Abre o desafio de uma data (dentro dos 30 dias). Já resolvido: mostra o
  // tabuleiro completo e o resultado; a meio: continua; senão: começa.
  abrirDia(data, opts = {}) {
    this.guardar();
    const res = this.resultado(data);
    const jogo = sudokuEngine.daily(data);
    if (res) {
      this.fecharModais();
      this.state.mode = "diario";
      this.state.date = data;
      this.novoEstado(jogo.puzzle, jogo.solution);
      this.state.userGrid = jogo.solution.map((l) => l.slice());
      this.state.timer = Number(res.t);
      this.state.errors = Number(res.e) || 0;
      this.state.desafio = opts.desafio || Number(res.desafio) || null;
      this.state.concluido = true;
      SD.set(SD.MODO, { m: "diario", d: data });
      this.depoisDeCarregar();
      if (!opts.semResumo) this.mostrarVitoria(true);
      return;
    }
    const guardado = SD.get(SD.DIA + data);
    if (this.valido(guardado) && guardado.date === data) {
      this.carregar(guardado, "diario");
    } else {
      this.state.mode = "diario";
      this.state.date = data;
      this.fecharModais();
      this.novoEstado(jogo.puzzle, jogo.solution);
      SD.set(SD.MODO, { m: "diario", d: data });
      this.depoisDeCarregar();
    }
    if (opts.desafio) this.state.desafio = opts.desafio;
    if (opts.aguarda) this.state.aguarda = true;
    this.loadBestTime();
    this.guardar();
  },

  abrirDiario() {
    if (this.visivel("daily-modal")) return;
    this.pausaAntes = this.state.isPaused;
    this.state.isPaused = true;
    this.guardar();
    // Abre no mês do desafio que está aberto, ou no de hoje.
    const base =
      this.state.mode === "diario" && this.state.date
        ? this.state.date
        : hojeLisboa();
    this.mesCal = base.slice(0, 7);
    this.renderDiario();
    this.mostrar("daily-modal", true);
    sa("sudoku_diario_abrir");
  },
  fecharDiario(semRetomar) {
    this.mostrar("daily-modal", false);
    if (!semRetomar) this.state.isPaused = this.pausaAntes;
  },

  // Calendário do mês (segunda a domingo). Jogam-se os dias dos últimos
  // 30; os outros ficam à vista, mas apagados.
  renderDiario() {
    const grelha = document.getElementById("daily-list");
    if (!grelha) return;
    const dias = diasDisponiveis();
    const hoje = dias[0];
    const maisAntigo = dias[dias.length - 1];
    let mes = this.mesCal || hoje.slice(0, 7);
    if (mes > hoje.slice(0, 7)) mes = hoje.slice(0, 7);
    if (mes < maisAntigo.slice(0, 7)) mes = maisAntigo.slice(0, 7);
    this.mesCal = mes;

    const [a, m] = mes.split("-").map(Number);
    const total = new Date(Date.UTC(a, m, 0)).getUTCDate();
    // getUTCDay: 0 = domingo. A semana começa à segunda.
    const vazios = (new Date(Date.UTC(a, m - 1, 1)).getUTCDay() + 6) % 7;

    let html = "<span></span>".repeat(vazios);
    for (let d = 1; d <= total; d++) {
      const iso = `${mes}-${String(d).padStart(2, "0")}`;
      const jogavel = dias.includes(iso);
      const res = jogavel && this.resultado(iso);
      const meio = jogavel && !res && SD.get(SD.DIA + iso);
      const atual = this.state.mode === "diario" && this.state.date === iso;
      const cls = ["sd-cel"];
      if (iso === hoje) cls.push("is-hoje");
      if (atual) cls.push("is-current");
      let marca = "";
      let estado = "por jogar";
      if (res) {
        marca = `<span class="sd-cel-t">${diferenca(res.t).replace(" s", "s")}</span>`;
        estado = `feito em ${mmss(res.t)}`;
      } else if (meio) {
        marca = '<span class="sd-cel-p"></span>';
        estado = "a meio";
      }
      const nome = iso === hoje ? "Hoje" : iso === dias[1] ? "Ontem" : "";
      const rotulo = `${nome ? nome + ", " : ""}${d} de ${MESES_LONGOS[m - 1]}: ${jogavel ? estado : "indisponível"}`;
      html += `<button type="button" class="${cls.join(" ")}" ${
        jogavel ? `data-dia="${iso}"` : "disabled"
      } aria-label="${rotulo}"${atual ? ' aria-current="date"' : ""}><span class="sd-cel-n">${d}</span>${marca}</button>`;
    }
    grelha.innerHTML = html;

    const titulo = document.getElementById("cal-mes");
    if (titulo) titulo.textContent = `${MESES_LONGOS[m - 1]} ${a}`;
    const prev = document.getElementById("cal-prev");
    const next = document.getElementById("cal-next");
    if (prev) prev.disabled = mes <= maisAntigo.slice(0, 7);
    if (next) next.disabled = mes >= hoje.slice(0, 7);

    const feitos = dias.map((d) => this.resultado(d)).filter(Boolean);
    const resumo = document.getElementById("cal-resumo");
    if (resumo) {
      const melhor = feitos.length
        ? Math.min(...feitos.map((r) => Number(r.t)))
        : 0;
      resumo.innerHTML =
        `<b>${feitos.length}</b> de ${dias.length} feitos` +
        (melhor ? ` · melhor <b>${mmss(melhor)}</b>` : "");
    }
  },

  mudarMes(passo) {
    const [a, m] = (this.mesCal || hojeLisboa().slice(0, 7))
      .split("-")
      .map(Number);
    const x = new Date(Date.UTC(a, m - 1 + passo, 1));
    this.mesCal = x.toISOString().slice(0, 7);
    this.renderDiario();
  },

  atualizarPontoDiario() {
    const dot = document.getElementById("daily-dot");
    if (dot) dot.classList.toggle("hidden", !!this.resultado(hojeLisboa()));
  },

  // ─── LINK DE DESAFIO ──────────────────────────────────────────────────
  abrirLink(link) {
    const dias = diasDisponiveis();
    sa("sudoku_desafio_abrir");
    if (!link.d || !dias.includes(link.d)) {
      // Expirado ou estragado: abre o de hoje e explica.
      const hojeFeito = !!this.resultado(dias[0]);
      this.abrirDia(dias[0], { semResumo: true });
      this.janelaDesafio({
        titulo: link.d ? "Este desafio já acabou" : "Link inválido",
        texto:
          (link.d
            ? "Só dá para jogar os desafios dos últimos 30 dias."
            : "O link do desafio não está completo.") +
          (hojeFeito
            ? " Os outros dias estão no calendário, no topo."
            : " Experimenta o de hoje."),
        botao: hojeFeito ? "OK" : "Jogar o de hoje",
      });
      return;
    }
    const nome = nomeDoDia(link.d, dias).toLowerCase();
    const quando =
      nome === "hoje" || nome === "ontem"
        ? `de ${nome}`
        : `de ${dataCurta(link.d)}`;
    const res = this.resultado(link.d);
    if (res) {
      this.abrirDia(link.d, { desafio: link.t, semResumo: true });
      this.janelaDesafio({
        titulo: link.t ? "Já fizeste este desafio" : "Desafio diário",
        texto: link.t
          ? `Compara o teu tempo no desafio ${quando}.`
          : `Já fizeste o desafio ${quando}.`,
        comparar: link.t ? { tu: res.t, outro: link.t } : null,
        botao: "Ver o tabuleiro",
      });
      return;
    }
    this.abrirDia(link.d, { desafio: link.t, aguarda: !!link.t });
    if (!link.t) return;
    const continua =
      this.state.timer > 0
        ? ` Já tinhas começado: o tempo continua de ${mmss(this.state.timer)}.`
        : "";
    this.janelaDesafio({
      titulo: `Bate ${mmss(link.t)}`,
      texto: `Alguém fez o desafio ${quando} em ${mmss(link.t)}. Consegues fazer melhor?${continua}`,
      botao: "Aceitar o desafio",
    });
  },

  janelaDesafio({ titulo, texto, comparar, botao }) {
    document.getElementById("challenge-title").textContent = titulo;
    document.getElementById("challenge-text").textContent = texto;
    const cmp = document.getElementById("challenge-compare");
    if (comparar) {
      cmp.innerHTML = this.htmlComparar(comparar.tu, comparar.outro);
      cmp.classList.remove("hidden");
    } else cmp.classList.add("hidden");
    document.getElementById("btn-challenge-go").textContent = botao;
    this.mostrar("challenge-modal", true);
  },
  fecharDesafio() {
    this.mostrar("challenge-modal", false);
    if (this.state.aguarda) {
      this.state.aguarda = false;
      sa("sudoku_desafio_aceitar");
    }
  },

  htmlComparar(tu, outro) {
    const d = tu - outro;
    const veredito =
      d < 0
        ? `Ganhaste por ${diferenca(d)}.`
        : d === 0
          ? "Empate."
          : `Ficaste a ${diferenca(d)}.`;
    return `<div class="${d <= 0 ? "is-win" : ""}"><span class="sd-lbl">Tu</span><span class="sd-val">${mmss(tu)}</span></div>
      <div class="${d >= 0 ? "is-win" : ""}"><span class="sd-lbl">A bater</span><span class="sd-val">${mmss(outro)}</span></div>
      <p class="sd-verdict" style="grid-column:1/-1">${veredito}</p>`;
  },

  async partilhar(btn) {
    const s = this.state;
    if (s.mode !== "diario" || !s.date) return;
    const res = this.resultado(s.date);
    const t = res ? res.t : s.timer;
    const url = `${location.origin}/sudoku#d=${s.date}&t=${t}`;
    const texto = `Fiz o desafio diário de Sudoku da LiveTagus (${dataCurta(s.date)}) em ${mmss(t)}. Consegues fazer melhor?`;
    sa("sudoku_diario_partilhar");
    if (navigator.share) {
      try {
        await navigator.share({ title: "Sudoku LiveTagus", text: texto, url });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    const tudo = `${texto} ${url}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(tudo);
      ok = true;
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = tudo;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch (_) {}
      ta.remove();
    }
    if (btn) {
      const antes = "Desafiar alguém";
      btn.textContent = ok ? "Link copiado" : "Não deu para copiar";
      setTimeout(() => (btn.textContent = antes), 2200);
    }
  },

  // ─── TABULEIRO ────────────────────────────────────────────────────────
  renderBoard() {
    const boardEl = document.getElementById("sudoku-board");
    if (!boardEl) return;
    boardEl.innerHTML = "";
    boardEl.classList.toggle("is-done", this.state.concluido);

    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const cell = document.createElement("div");
        const val = this.state.userGrid[r][c];
        const isFixed = this.state.puzzle[r][c] !== 0;

        cell.className = "sudoku-cell";
        cell.dataset.row = r;
        cell.dataset.col = c;

        if (c === 2 || c === 5) cell.classList.add("cell-border-right");
        if (r === 2 || r === 5) cell.classList.add("cell-border-bottom");

        if (val !== 0) {
          cell.textContent = val;
          cell.classList.add(isFixed ? "cell-fixed" : "cell-user");
        } else {
          const noteKey = `${r}-${c}`;
          if (
            this.state.notes[noteKey] &&
            this.state.notes[noteKey].length > 0
          ) {
            cell.innerHTML = `<div class="grid grid-cols-3 text-[var(--text-secondary)] pointer-events-none w-full h-full p-[1px]" style="font-size: 0.5em; line-height: 1;">
                              ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
                                .map(
                                  (n) =>
                                    `<div class="flex items-center justify-center">${this.state.notes[noteKey].includes(n) ? n : ""}</div>`,
                                )
                                .join("")}
                          </div>`;
          }
        }

        if (
          this.state.selected &&
          this.state.selected.r === r &&
          this.state.selected.c === c
        ) {
          cell.classList.add("cell-selected");
        }

        cell.addEventListener("click", () => this.selectCell(r, c));
        boardEl.appendChild(cell);
      }
    }
  },

  selectCell(r, c) {
    if (this.state.isPaused) return;
    this.state.selected = { r, c };

    const cells = document.querySelectorAll(".sudoku-cell");
    const selectedVal = this.state.userGrid[r][c];

    cells.forEach((cell) => {
      const cellR = parseInt(cell.dataset.row);
      const cellC = parseInt(cell.dataset.col);
      const cellVal = this.state.userGrid[cellR][cellC];

      cell.classList.remove("cell-selected", "cell-related", "cell-same-val");

      if (cellR === r && cellC === c) {
        cell.classList.add("cell-selected");
      } else if (
        cellR === r ||
        cellC === c ||
        (Math.floor(cellR / 3) === Math.floor(r / 3) &&
          Math.floor(cellC / 3) === Math.floor(c / 3))
      ) {
        cell.classList.add("cell-related");
      }

      if (selectedVal !== 0 && cellVal === selectedVal) {
        cell.classList.add("cell-same-val");
      }
    });
  },

  moveSelection(dr, dc) {
    if (!this.state.selected) {
      this.selectCell(0, 0);
      return;
    }
    let nr = this.state.selected.r + dr;
    let nc = this.state.selected.c + dc;
    if (nr < 0) nr = 8;
    if (nr > 8) nr = 0;
    if (nc < 0) nc = 8;
    if (nc > 8) nc = 0;
    this.selectCell(nr, nc);
  },

  inputNumber(num) {
    if (!this.state.selected || this.state.isPaused || !this.emJogo()) return;
    const { r, c } = this.state.selected;

    if (this.state.puzzle[r][c] !== 0) return;

    const currentVal = this.state.userGrid[r][c];
    if (currentVal !== 0 && currentVal === this.state.solution[r][c]) return;

    const key = `${r}-${c}`;
    if (this.state.notesMode) {
      const antes = (this.state.notes[key] || []).slice();
      if (!this.state.notes[key]) this.state.notes[key] = [];

      const idx = this.state.notes[key].indexOf(num);
      if (idx > -1) this.state.notes[key].splice(idx, 1);
      else this.state.notes[key].push(num);

      this.state.history.push({ k: "n", r, c, notas: antes });
      this.renderBoard();
      this.selectCell(r, c);
      this.guardar();
      return;
    }

    if (currentVal === num) return;
    if (!this.state.contado) {
      this.state.contado = true;
      sa("sudoku_jogar", { modo: this.modoJogo() });
    }
    const correctVal = this.state.solution[r][c];

    if (num !== correctVal) {
      this.state.errors++;
      this.updateUI();
      this.guardar();

      const cell = document.querySelector(
        `.sudoku-cell[data-row="${r}"][data-col="${c}"]`,
      );
      if (cell) {
        cell.classList.add("cell-error");
        cell.innerText = num;
        cell.style.animation = "shake 0.3s";
        setTimeout(() => {
          cell.classList.remove("cell-error");
          cell.style.animation = "";
          cell.innerText = "";
          // repõe as notas que a casa tinha
          if (this.state.notes[key] && this.state.notes[key].length) {
            this.renderBoard();
            if (this.state.selected)
              this.selectCell(this.state.selected.r, this.state.selected.c);
          }
        }, 500);
      }
    } else {
      // As notas deste número saem das casas vizinhas (e as da própria
      // casa). Tudo fica no histórico, para o "Voltar" repor.
      const tiradas = [];
      for (const k in this.state.notes) {
        const [nr, nc] = k.split("-").map(Number);
        const viz =
          nr === r ||
          nc === c ||
          (Math.floor(nr / 3) === Math.floor(r / 3) &&
            Math.floor(nc / 3) === Math.floor(c / 3));
        if (!viz) continue;
        if (k === key || this.state.notes[k].includes(num)) {
          tiradas.push([k, this.state.notes[k].slice()]);
          if (k === key) delete this.state.notes[k];
          else
            this.state.notes[k] = this.state.notes[k].filter((n) => n !== num);
        }
      }
      this.state.history.push({ k: "v", r, c, notas: tiradas });
      this.state.userGrid[r][c] = num;
      this.updateNumpad();
      this.renderBoard();
      this.selectCell(r, c);
      if (!this.checkWin()) this.guardar();
    }
  },

  erase() {
    if (!this.state.selected || this.state.isPaused || !this.emJogo()) return;
    const { r, c } = this.state.selected;
    if (this.state.puzzle[r][c] !== 0) return;
    const currentVal = this.state.userGrid[r][c];
    if (currentVal !== 0 && currentVal === this.state.solution[r][c]) return;

    const key = `${r}-${c}`;
    if (this.state.notes[key] && this.state.notes[key].length)
      this.state.history.push({
        k: "n",
        r,
        c,
        notas: this.state.notes[key].slice(),
      });
    this.state.userGrid[r][c] = 0;
    delete this.state.notes[key];
    this.renderBoard();
    this.selectCell(r, c);
    this.updateNumpad();
    this.guardar();
  },

  toggleNotes() {
    this.state.notesMode = !this.state.notesMode;
    const btn = document.getElementById("btn-notes");
    const indicator = document.getElementById("note-indicator");

    if (!btn || !indicator) return;

    if (this.state.notesMode) {
      btn.classList.remove("opacity-70");
      btn.style.color = "var(--accent)";
      indicator.classList.remove("hidden");
    } else {
      btn.classList.add("opacity-70");
      btn.style.color = "var(--text-secondary)";
      indicator.classList.add("hidden");
    }
  },

  // Desfaz a última jogada: um número certo, uma nota ou um apagar.
  // Os erros não voltam atrás (nunca chegaram a entrar no tabuleiro).
  undo() {
    if (this.state.isPaused || !this.emJogo()) return;
    const h = this.state.history.pop();
    if (!h) return;
    const key = `${h.r}-${h.c}`;
    if (h.k === "v") {
      this.state.userGrid[h.r][h.c] = 0;
      for (const [k, notas] of h.notas) this.state.notes[k] = notas;
    } else if (h.k === "n") {
      if (h.notas && h.notas.length) this.state.notes[key] = h.notas;
      else delete this.state.notes[key];
    }
    this.updateNumpad();
    this.renderBoard();
    this.selectCell(h.r, h.c);
    this.guardar();
  },

  updateUI() {
    const errEl = document.getElementById("errors-display");
    if (errEl) {
      errEl.innerText = `${this.state.errors}`;
      errEl.style.color =
        this.state.errors > 0
          ? "var(--cell-error-text)"
          : "var(--text-primary)";
    }

    const diffDisplay = { easy: "Fácil", medium: "Médio", hard: "Difícil" };
    const diffEl = document.getElementById("difficulty-display");
    if (diffEl)
      diffEl.innerText =
        this.state.mode === "diario"
          ? `Diário · ${dataCurta(this.state.date)}`
          : diffDisplay[this.state.difficulty];
  },

  renderTimer() {
    const el = document.getElementById("timer-display");
    if (el) el.innerText = mmss(this.state.timer);
    const best = document.getElementById("best-time-display");
    if (best && this.state.desafio)
      best.classList.toggle("is-over", this.state.timer > this.state.desafio);
  },

  startTimer() {
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => {
      if (this.state.isPaused || !this.emJogo()) return;
      this.state.timer++;
      this.renderTimer();
      if (this.state.timer % 5 === 0) this.guardar();
    }, 1000);
  },

  togglePause() {
    if (this.state.concluido) return;
    this.state.isPaused = !this.state.isPaused;
    const overlay = document.getElementById("pause-overlay");
    if (!overlay) return;

    if (this.state.isPaused) {
      const s = this.state;
      const tempo = document.getElementById("pause-time");
      if (tempo) tempo.textContent = mmss(s.timer);
      const sub = document.getElementById("pause-sub");
      if (sub) {
        const nomes = { easy: "Fácil", medium: "Médio", hard: "Difícil" };
        const modo =
          s.mode === "diario"
            ? `Desafio diário · ${dataCurta(s.date)}`
            : `Jogo livre · ${nomes[s.difficulty] || ""}`;
        sub.textContent = `${modo} · ${s.errors} ${s.errors === 1 ? "erro" : "erros"}`;
      }
      overlay.classList.remove("hidden");
      overlay.classList.add("flex");
    } else {
      overlay.classList.add("hidden");
      overlay.classList.remove("flex");
    }
  },

  updateNumpad() {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };

    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const val = this.state.userGrid[r][c];
        if (val !== 0 && val === this.state.solution[r][c]) {
          counts[val]++;
        }
      }
    }

    this.state.numberCounts = counts;

    for (let i = 1; i <= 9; i++) {
      const btn = document.getElementById(`numpad-${i}`);
      if (btn) {
        if (counts[i] >= 9) {
          btn.classList.add("opacity-20", "pointer-events-none");
          this.clearNotesForNumber(i);
        } else {
          btn.classList.remove("opacity-20", "pointer-events-none");
        }
      }
    }
  },

  clearNotesForNumber(num) {
    let notesChanged = false;
    for (const key in this.state.notes) {
      const idx = this.state.notes[key].indexOf(num);
      if (idx > -1) {
        this.state.notes[key].splice(idx, 1);
        notesChanged = true;
      }
    }
    if (notesChanged) {
      this.renderBoard();
    }
  },

  openSettings() {
    this.pausaAntes = this.state.isPaused;
    this.state.isPaused = true;
    const modal = document.getElementById("settings-modal");
    if (modal) {
      modal.classList.remove("hidden");
      modal.classList.add("flex");
    }

    // No desafio diário nenhuma dificuldade está escolhida: tocar numa
    // começa um jogo livre.
    const s = this.state;
    const diario = s.mode === "diario";
    const atual = diario ? null : s.difficulty;
    document.querySelectorAll(".diff-btn").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.diff === atual));
    });
    const descDif = document.getElementById("settings-diff-desc");
    if (descDif)
      descDif.textContent = diario
        ? "O desafio diário é sempre média-alta. Escolher uma começa um jogo livre."
        : "Escolher uma começa um jogo livre novo.";
    // Desafio já resolvido: não há nada para reiniciar.
    const linha = document.getElementById("settings-restart-row");
    if (linha) linha.hidden = diario && s.concluido;
    const descRe = document.getElementById("settings-restart-desc");
    if (descRe)
      descRe.textContent = diario
        ? "Limpa o tabuleiro. O tempo continua a contar."
        : "Um jogo novo, com a mesma dificuldade.";
  },

  setDifficulty(diff) {
    this.state.difficulty = diff;
    this.initGame();
    this.closeSettings(true);
  },

  // retomar: o jogo continua (e a pausa, se havia, sai).
  closeSettings(retomar) {
    this.state.isPaused = retomar === true ? false : this.pausaAntes;
    if (retomar === true) this.mostrar("pause-overlay", false);
    const modal = document.getElementById("settings-modal");
    if (modal) {
      modal.classList.add("hidden");
      modal.classList.remove("flex");
    }
  },

  // Jogo livre: um jogo novo, como antes. Desafio diário: o mesmo jogo de
  // novo, mas o tempo continua (não dá para recomeçar o relógio).
  restartGame() {
    const s = this.state;
    if (s.mode === "diario" && !s.concluido) {
      s.userGrid = s.puzzle.map((l) => l.slice());
      s.notes = {};
      s.history = [];
      s.selected = null;
      this.updateNumpad();
      this.renderBoard();
      this.guardar();
      return;
    }
    if (s.mode === "diario") return; // já resolvido: nada a recomeçar
    this.initGame();
  },

  checkWin() {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (this.state.userGrid[r][c] !== this.state.solution[r][c])
          return false;
      }
    }

    clearInterval(this.timerInterval);
    const s = this.state;
    // Acabou: o tabuleiro fica só para ver e o jogo deixa de ser guardado.
    s.concluido = true;
    s.selected = null;
    sa("sudoku_concluir", { modo: this.modoJogo() });

    if (s.mode === "diario") {
      const r = SD.get(SD.RESULTADOS) || {};
      if (!r[s.date]) {
        r[s.date] = { t: s.timer, e: s.errors };
        if (s.desafio) r[s.date].desafio = s.desafio;
        SD.set(SD.RESULTADOS, r);
      }
      SD.set(SD.DIA + s.date, null);
      this.atualizarPontoDiario();
      this.renderBoard();
    } else {
      this.saveBestTime(s.timer);
      SD.set(SD.LIVRE, null);
      this.renderBoard();
    }
    this.mostrarVitoria(false);
    return true;
  },

  // Fim do jogo. "revisao": abrir um desafio já feito (mostra o resultado).
  mostrarVitoria(revisao) {
    const s = this.state;
    const diario = s.mode === "diario";
    const res = diario ? this.resultado(s.date) : null;
    const tempo = res ? res.t : s.timer;
    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
    setTxt("win-time", mmss(tempo));
    setTxt("win-title", revisao ? "Desafio feito" : "Parabéns!");
    setTxt(
      "win-sub",
      diario ? `Desafio diário · ${dataCurta(s.date)}` : "Sudoku Completado",
    );
    const cmp = document.getElementById("win-compare");
    if (cmp) {
      const outro = s.desafio;
      if (diario && outro) {
        const d = tempo - outro;
        cmp.textContent =
          d < 0
            ? `Ganhaste por ${diferenca(d)} a quem te desafiou (${mmss(outro)}).`
            : d === 0
              ? `Empate com quem te desafiou (${mmss(outro)}).`
              : `Ficaste a ${diferenca(d)} de quem te desafiou (${mmss(outro)}).`;
        cmp.classList.remove("hidden");
      } else cmp.classList.add("hidden");
    }
    document
      .getElementById("btn-win-share")
      ?.classList.toggle("hidden", !diario);
    setTxt("btn-win-new-game", diario ? "Jogo livre" : "Novo Jogo");
    this.mostrar("win-modal", true);
    // Fechar o resumo de um desafio já feito: tocar fora não existe aqui,
    // por isso o "Jogo livre" é a saída; o calendário também.
  },

  loadBestTime() {
    const bestEl = document.getElementById("best-time-display");
    const label = document.getElementById("best-label");
    if (!bestEl) return;
    bestEl.classList.remove("is-over");
    if (this.state.mode === "diario") {
      // No desafio diário, o que interessa é o tempo a bater (se houver).
      if (label)
        label.textContent = this.state.desafio ? "A bater:" : "Melhor:";
      if (this.state.desafio) {
        bestEl.innerText = mmss(this.state.desafio);
        bestEl.classList.toggle(
          "is-over",
          this.state.timer > this.state.desafio,
        );
      } else {
        const res = this.resultado(this.state.date);
        bestEl.innerText = res ? mmss(res.t) : "--:--";
      }
      return;
    }
    if (label) label.textContent = "Melhor:";
    const best = localStorage.getItem(`sudoku-best-${this.state.difficulty}`);
    bestEl.innerText = best ? mmss(Number(best)) : "--:--";
  },

  saveBestTime(time) {
    const key = `sudoku-best-${this.state.difficulty}`;
    const current = localStorage.getItem(key);
    if (!current || time < parseInt(current)) {
      localStorage.setItem(key, time);
    }
  },
};

window.onload = () => {
  if (window.lucide) window.lucide.createIcons();
  game.init();
  if (typeof initSudokuTrainBanner === "function") {
    initSudokuTrainBanner();
  }
};
