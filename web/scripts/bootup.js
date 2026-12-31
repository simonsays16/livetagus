#!/usr/bin/env node
/**
 * bootup.js · LiveTagus
 * Preparação dos dados no deploy. Corre no Netlify, antes da publicação.
 *
 * Quatro passos, independentes uns dos outros:
 *   1. Gerar os bundles GTFS (CP, MTS, Metro de Lisboa) com o gtfs-departures.
 *   2. Corrigir o calendário do MTS, que o feed publica sempre a acabar em 2025.
 *   3. Actualizar as paragens da Carris Metropolitana: o stops_cm.json e, no
 *      ligacoes_atualizado.json, APENAS o bloco "cm" de cada estação.
 *   4. Minificar TODO o JavaScript do site, sw.js incluído. O Netlify
 *      descontinuou a optimização de assets, por isso ia tudo para produção
 *      com comentários e espaços.
 *      SÓ corre no Netlify: o site é publicado a partir da raiz, e isto
 *      reescreve os ficheiros de origem — localmente estragava a árvore de
 *      trabalho.
 *
 * Filosofia de falha: um passo que corre mal não impede os outros, porque
 * ficar com dados de ontem é melhor do que não publicar. Mas o resumo final
 * diz o que falhou, e o passo 1 faz o build falhar se rebentar — sem bundles
 * não vale a pena publicar.
 *
 * Uso (sempre a partir da raiz do site: os caminhos são relativos à pasta
 * onde se corre, não a este ficheiro):
 *   node scripts/bootup.js              tudo
 *   node scripts/bootup.js --skip-gtfs  só os passos 2 e 3 (útil a testar localmente)
 *   node scripts/bootup.js --testar-gtfs  descarrega e confere os GTFS novos, sem
 *                               trocar nada
 *   node scripts/bootup.js --so-gtfs      actualiza só os GTFS; os anteriores ficam
 *                               em data/gtfs/.anterior
 *   node scripts/bootup.js --repor-gtfs   volta aos anteriores
 *   node scripts/bootup.js --strict     qualquer falha faz o build falhar
 *   node scripts/bootup.js --so-bibliotecas   só o passo 0 (para correr em localhost
 *                               depois de um npm install)
 *   node scripts/bootup.js --minify     minifica mesmo fora do Netlify (reescreve os ficheiroS)
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

// ─── CAMINHOS ───────────────────────────────────────────────────────────────
const RAIZ = process.cwd();
const DIR_GTFS = path.join(RAIZ, "data/gtfs");
const CAL_MTS = path.join(
  DIR_GTFS,
  "metro-transportes-do-sul-gtfs-departures/calendar.json",
);
// Inicio restruturação da app
const STOPS_CM = path.join(RAIZ, "data/json/stops_cm.json");
const LIGACOES = path.join(RAIZ, "data/json/ligacoes_atualizado.json");

// ─── FONTES ─────────────────────────────────────────────────────────────────
// pasta e estacoes: o que o site espera encontrar em cada bundle. Se um feed
// novo não as trouxer, não substitui o que está (ver conferirBundle).
const FEEDS = [
  {
    nome: "CP",
    url: "https://publico.cp.pt/gtfs/gtfs.zip",
    pasta: "cp-comboios-de-portugal-gtfs-departures",
    // Pelos códigos: são eles que ligam a CP às estações da Fertagus.
    estacoes: ["94_66050", "94_66076", "94_60004", "94_66035", "94_17087"],
  },
  {
    nome: "MTS",
    url: "https://mts.pt/imt/MTS-20240129.zip",
    pasta: "metro-transportes-do-sul-gtfs-departures",
    estacoes: ["Corroios", "Pragal"],
    calendarioFixo: true, // acaba em 2025; é o passo 2 que o estende
  },
  //{
  //  nome: "MTS",
  //  url: "https://files.mobilitydatabase.org/mdb-2408/mdb-2408-202610130122/mdb-2408-202610130122.zip",
  //},
  {
    nome: "Metro de Lisboa",
    url: "https://www.metrolisboa.pt/google_transit/googleTransit.zip",
    pasta: "metropolitano-de-lisboa-e-p-e-gtfs-departures",
    estacoes: ["Areeiro", "Roma", "Entre Campos", "Jardim Zoológico"],
  },
];

const API_CM = "https://api.carrismetropolitana.pt/v2";
const CSV_LIGACOES =
  "https://raw.githubusercontent.com/carrismetropolitana/datasets/latest/connections/train_stations/train_stations.csv";

// Até que ano estender o calendário do MTS.
const ANO_FIM = 2027;

// As 14 estações da Fertagus, com o id da IP que é a chave do ligacoes.json.
const ESTACOES = [
  { id: "9468122", nome: "Setúbal" },
  { id: "9468098", nome: "Palmela" },
  { id: "9468049", nome: "Venda do Alcaide" },
  { id: "9468007", nome: "Pinhal Novo" },
  { id: "9417095", nome: "Penalva" },
  { id: "9417236", nome: "Coina" },
  { id: "9417186", nome: "Fogueteiro" },
  { id: "9417152", nome: "Foros de Amora" },
  { id: "9417137", nome: "Corroios" },
  { id: "9417087", nome: "Pragal" },
  { id: "9467033", nome: "Campolide" },
  { id: "9466076", nome: "Sete Rios" },
  { id: "9466050", nome: "Entrecampos" },
  { id: "9466035", nome: "Roma-Areeiro" },
];

// O CSV chama "Areeiro" ao que a Fertagus chama "Roma-Areeiro". É a única
// divergência nas 14 — verificada contra o ficheiro, não adivinhada.
const ALIAS_CSV = { "roma areeiro": "areeiro" };

// ─── UTILITÁRIOS ────────────────────────────────────────────────────────────
const falhas = [];
const log = (...a) => console.log(...a);
const aviso = (...a) => console.warn("  aviso:", ...a);

function norm(v) {
  return String(v == null ? "" : v)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function lerJSON(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function escreverJSON(p, dados, bonito) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(dados, null, bonito ? 4 : 0));
}

async function baixar(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${url}`);
  return r;
}

// Um CSV com aspas e vírgulas dentro dos campos (os nomes de freguesia têm
// ambos). Um split(",") partia essas linhas ao meio.
function lerCSV(texto) {
  const linhas = [];
  let campo = "";
  let linha = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else aspas = false;
      } else campo += c;
      continue;
    }
    if (c === '"') aspas = true;
    else if (c === ",") {
      linha.push(campo);
      campo = "";
    } else if (c === "\n") {
      linha.push(campo.replace(/\r$/, ""));
      linhas.push(linha);
      linha = [];
      campo = "";
    } else campo += c;
  }
  if (campo || linha.length) {
    linha.push(campo.replace(/\r$/, ""));
    linhas.push(linha);
  }
  const cab = linhas.shift() || [];
  return linhas
    .filter((l) => l.length > 1)
    .map((l) => Object.fromEntries(cab.map((h, i) => [h, l[i] ?? ""])));
}

// ─── 0. BIBLIOTECAS ─────────────────────────────────────────────────────────
//
// O MapLibre vinha do unpkg por um proxy do netlify.toml. Passa a vir do
// node_modules, na versão FIXADA no package.json, copiado para /vendor/ com a
// versão no nome. Três ganhos:
//   - o Netlify serve-o com a sua compressão (o proxy chegava maior do que o
//     ficheiro comprimido em Brotli);
//   - com a versão no URL pode ter cache imutável de um ano: quem volta ao
//     mapa não o volta a descarregar, e uma versão nova é um URL novo;
//   - o unpkg sai do caminho em produção.
//
// A versão e o hash SRI tinham de bater certo à mão em três sítios. Agora o
// build CONFIRMA que o HTML aponta para o ficheiro e o hash certos, e FALHA se
// não — com a tag exacta a copiar. Um mapa partido em produção passa a ser um
// build vermelho, e o Netlify mantém o deploy anterior.
//
// O .min.js no nome não é enfeite: o passo 4 salta esses ficheiros. O
// MapLibre já vem minificado, e reminificá-lo ganhava 2 KB e arriscava partir
// o worker, que é construído a partir do texto das próprias funções.
//
// Este passo corre SEMPRE, também em localhost: só escreve em vendor/, que é
// gerado (vai no .gitignore), e nunca toca nos ficheiros de origem.
const BIBLIOTECAS = [
  {
    pacote: "maplibre-gl",
    origem: "dist/maplibre-gl.js",
    destino: (v) => `vendor/maplibre-gl@${v}.min.js`,
  },
  {
    pacote: "maplibre-gl",
    origem: "dist/maplibre-gl.css",
    destino: (v) => `vendor/maplibre-gl@${v}.css`,
  },
];
const PAGINAS_COM_BIBLIOTECAS = ["mapa.html"];

// O source map não vai: sem ele, a última linha fazia quem abrisse as
// ferramentas de programador ver um 404.
function semSourceMap(texto) {
  return texto
    .replace(/\n\/\/# sourceMappingURL=[^\n]*\s*$/, "\n")
    .replace(/\n?\/\*# sourceMappingURL=[^*]*\*\/\s*$/, "\n");
}

function sri(buf) {
  return "sha384-" + crypto.createHash("sha384").update(buf).digest("base64");
}

// A tag (script ou link) que aponta para `caminho`, e o integrity que tem.
function tagQueAponta(html, caminho) {
  const re = /<(script|link)\b[^>]*>/gis;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const url = /\b(?:src|href)\s*=\s*"([^"]+)"/i.exec(tag);
    if (!url || url[1] !== caminho) continue;
    const integ = /\bintegrity\s*=\s*["']([^"']+)["']/i.exec(tag);
    return { tag, integrity: integ ? integ[1] : null };
  }
  return null;
}

function passoBibliotecas() {
  log("\n[0/4] Bibliotecas");
  let ok = true;
  const esperado = [];
  for (const b of BIBLIOTECAS) {
    let versao;
    try {
      versao = lerJSON(
        path.join(RAIZ, "node_modules", b.pacote, "package.json"),
      ).version;
    } catch (_) {
      falhas.push(`${b.pacote} não instalado`);
      aviso(
        `falta o ${b.pacote} no node_modules. No package.json: "dependencies": { "${b.pacote}": "<versão>" }`,
      );
      ok = false;
      continue;
    }
    const origem = path.join(RAIZ, "node_modules", b.pacote, b.origem);
    const destinoRel = b.destino(versao);
    const destino = path.join(RAIZ, destinoRel);
    const buf = Buffer.from(
      semSourceMap(fs.readFileSync(origem, "utf8")),
      "utf8",
    );
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, buf);
    const hash = sri(buf);
    esperado.push({
      caminho: "/" + destinoRel.replace(/\\/g, "/"),
      hash,
      versao,
      pacote: b.pacote,
    });
    log(
      `  ${destinoRel} · ${(buf.length / 1024).toFixed(0)} KB · ${hash.slice(0, 22)}…`,
    );
  }

  // O HTML aponta mesmo para estes ficheiros, com estes hashes?
  for (const pag of PAGINAS_COM_BIBLIOTECAS) {
    let html;
    try {
      html = fs.readFileSync(path.join(RAIZ, pag), "utf8");
    } catch (_) {
      continue;
    }
    for (const e of esperado) {
      const t = tagQueAponta(html, e.caminho);
      const sugestao = e.caminho.endsWith(".css")
        ? `<link rel="stylesheet" href="${e.caminho}" integrity="${e.hash}" />`
        : `<script src="${e.caminho}" integrity="${e.hash}" defer></script>`;
      if (!t) {
        ok = false;
        falhas.push(`${pag} não aponta para ${e.caminho}`);
        console.error(
          `  FALHA ${pag} não carrega ${e.caminho} (o package.json instala o ${e.pacote} ${e.versao}).\n` +
            `        Tag certa:\n        ${sugestao}`,
        );
      } else if (!t.integrity) {
        // Sem integrity: aceite. Para ficheiros servidos pelo próprio site o
        // SRI protege pouco (quem alterasse o /vendor/ alterava o HTML), e a
        // integridade do pacote já é verificada pelo package-lock.json. O que
        // parte o mapa é a VERSÃO não bater, e isso continua a falhar acima.
        // Com integrity o Mozilla Observatory dá +5; sem ele, fica neutro.
        log(`  aviso: ${pag} carrega ${e.caminho} sem integrity (aceite).`);
      } else if (t.integrity !== e.hash) {
        // Com integrity, tem de bater: senão o browser recusa o ficheiro e o
        // mapa não arranca.
        ok = false;
        falhas.push(`${pag}: integrity errado em ${e.caminho}`);
        console.error(
          `  FALHA ${pag}: o integrity de ${e.caminho} não bate — o browser recusava o ficheiro.\n` +
            `        Encontrado: ${t.integrity}\n` +
            `        Esperado:   ${e.hash}\n` +
            `        Tag certa (ou tira o integrity):\n        ${sugestao}`,
        );
      }
    }
  }
  if (ok) log("  o HTML aponta para as versões certas");
  return ok;
}

// ─── 1. BUNDLES GTFS ────────────────────────────────────────────────────────
//
// O bundle novo é gerado à parte (data/gtfs/.novo), conferido, e só depois
// troca com o que está. O data/gtfs não vai para o git, por isso o que sai
// fica guardado em data/gtfs/.anterior: "--repor-gtfs" traz de volta.
const DIR_NOVO = path.join(DIR_GTFS, ".novo");
const DIR_ANTERIOR = path.join(DIR_GTFS, ".anterior");
const apagar = (p) =>
  fs.rmSync(p, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });

// Um ficheiro que o antivírus ou o editor tenha aberto solta-se num instante.
function insistir(fn) {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

// Põe `para` igual a `de`, ficheiro a ficheiro. No Windows não se pode mudar o
// nome a uma pasta que outro programa esteja a vigiar (VS Code, Live Server…):
// dava EPERM. Escrever e apagar ficheiros lá dentro pode-se sempre. As pastas
// que sobrem vazias ficam.
function espelhar(de, para) {
  fs.mkdirSync(para, { recursive: true });
  const nomes = new Set();
  for (const e of fs.readdirSync(de, { withFileTypes: true })) {
    nomes.add(e.name);
    const a = path.join(de, e.name);
    const b = path.join(para, e.name);
    if (e.isDirectory()) espelhar(a, b);
    else insistir(() => fs.copyFileSync(a, b));
  }
  const limpar = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) limpar(p);
      else insistir(() => fs.unlinkSync(p));
    }
  };
  for (const e of fs.readdirSync(para, { withFileTypes: true })) {
    if (nomes.has(e.name)) continue;
    const p = path.join(para, e.name);
    if (e.isDirectory()) limpar(p);
    else insistir(() => fs.unlinkSync(p));
  }
}

function hojeLisboa() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Lisbon" })
    .format(new Date())
    .replace(/-/g, "");
}

function calendarioCobre(dir, dia) {
  try {
    return Object.values(lerJSON(path.join(dir, "calendar.json"))).some(
      (v) =>
        (v.added_dates || []).includes(dia) ||
        (v.start_date &&
          v.end_date &&
          v.start_date <= dia &&
          dia <= v.end_date),
    );
  } catch (_) {
    return false;
  }
}

const contarPartidas = (dir, e) =>
  e && e.file ? lerJSON(path.join(dir, e.file)).length : 0;

// O que impede o bundle novo de entrar. grave: não serve para publicar, mesmo
// que não haja outro; sem isso, só não substitui um que esteja melhor.
function conferirBundle(f, dir, atual) {
  const graves = [];
  const avisos = [];
  if (!fs.existsSync(dir)) {
    const veio = fs.existsSync(DIR_NOVO) ? fs.readdirSync(DIR_NOVO) : [];
    graves.push(
      `a pasta devia ser ${f.pasta} e veio ${veio.join(", ") || "nenhuma"}`,
    );
    return { graves, avisos };
  }
  const paragens = Object.values(lerJSON(path.join(dir, "stops/index.json")));
  for (const q of f.estacoes) {
    const es = paragens.filter(
      (s) => String(s.stop_id) === q || norm(s.stop_name) === norm(q),
    );
    if (!es.length) graves.push(`falta a estação ${q}`);
    else if (!es.some((e) => contarPartidas(dir, e)))
      graves.push(`${q} não tem partidas`);
  }
  const hoje = hojeLisboa();
  if (!f.calendarioFixo && !calendarioCobre(dir, hoje))
    avisos.push(
      `o calendário não cobre hoje${calendarioCobre(atual, hoje) ? ", e o que está cobre" : ""}`,
    );
  if (fs.existsSync(path.join(atual, "stops/index.json"))) {
    const antes = Object.keys(
      lerJSON(path.join(atual, "stops/index.json")),
    ).length;
    if (paragens.length < antes * 0.7)
      avisos.push(`tem ${paragens.length} paragens e o que está tem ${antes}`);
  }
  return { graves, avisos };
}

function passoGtfs() {
  log("\n[1/4] Bundles GTFS");
  if (process.argv.includes("--skip-gtfs")) {
    log("  saltado (--skip-gtfs)");
    return true;
  }
  const testar = process.argv.includes("--testar-gtfs");
  const hoje = hojeLisboa();
  let todosOk = true;
  // Um a um, e não encadeados com &&: assim uma fonte em baixo não impede as
  // outras de serem geradas.
  for (const f of FEEDS) {
    const atual = path.join(DIR_GTFS, f.pasta);
    const novo = path.join(DIR_NOVO, f.pasta);
    const haAtual = fs.existsSync(path.join(atual, "stops/index.json"));
    try {
      log(`  ${f.nome}…`);
      apagar(DIR_NOVO);
      fs.mkdirSync(DIR_NOVO, { recursive: true });
      execSync(
        `npx --yes gtfs-departures --url ${JSON.stringify(f.url)} --out ${JSON.stringify(DIR_NOVO + "/")} --minify`,
        { stdio: "inherit", cwd: RAIZ },
      );
      const { graves, avisos } = conferirBundle(f, novo, atual);
      for (const a of avisos) aviso(`${f.nome}: ${a}`);
      if (graves.length) throw new Error(graves.join("; "));
      // Com avisos, só entra se o que está também já não servir.
      if (avisos.length && haAtual && calendarioCobre(atual, hoje))
        throw new Error(avisos.join("; "));
      if (f.nome === "CP") passoLinhasCP(novo);
      if (testar) {
        log(`  ok   ${f.nome}: o novo está bom. Nada foi trocado.`);
        continue;
      }
      const guardado = path.join(DIR_ANTERIOR, f.pasta);
      if (haAtual) espelhar(atual, guardado);
      try {
        espelhar(novo, atual);
      } catch (e) {
        if (haAtual) espelhar(guardado, atual); // fica como estava
        throw e;
      }
      log(
        `  ok   ${f.nome}: trocado${haAtual ? " (o anterior ficou guardado)" : ""}`,
      );
    } catch (e) {
      // Sem nada que sirva não se publica; com um bundle ainda válido, sim.
      if (!haAtual || (!f.calendarioFixo && !calendarioCobre(atual, hoje)))
        todosOk = false;
      falhas.push(`GTFS ${f.nome}: ${e.message}`);
      aviso(
        `${f.nome} não entrou: ${e.message}.` +
          (haAtual ? " Fica o que estava." : ""),
      );
    }
  }
  try {
    apagar(DIR_NOVO);
  } catch (_) {
    aviso("não deu para apagar data/gtfs/.novo; podes apagá-la à mão.");
  }
  return todosOk;
}

// Troca de volta: o que está passa a .anterior, e vice-versa.
function reporGtfs() {
  log("\nRepor os GTFS anteriores");
  for (const f of FEEDS) {
    const atual = path.join(DIR_GTFS, f.pasta);
    const guardado = path.join(DIR_ANTERIOR, f.pasta);
    if (!fs.existsSync(path.join(guardado, "stops/index.json"))) {
      log(`  ${f.nome}: não há anterior`);
      continue;
    }
    const tmp = `${guardado}.tmp`;
    apagar(tmp);
    if (fs.existsSync(atual)) espelhar(atual, tmp);
    espelhar(guardado, atual);
    if (fs.existsSync(tmp)) espelhar(tmp, guardado);
    apagar(tmp);
    log(`  ok   ${f.nome}: reposto`);
  }
}

// ─── 2. CALENDÁRIO DO MTS ───────────────────────────────────────────────────
//
// O feed do MTS é um ficheiro fixo de 2024 e o calendário acaba em 2025. Sem
// isto, a app não mostra partida nenhuma do MTS — foi exactamente o que
// aconteceu com o Metro quando o feed passou a começar no dia seguinte.
//
// O que se preserva do original, e é importante:
//   - os feriados já lá estão listados até 2030 (added_dates no DOM,
//     removed_dates nos restantes);
//   - a divisão Verão/Inverno nos dias úteis.
// O que se estende são só os intervalos de validade.
function passoCalendario() {
  log("\n[2/4] Calendário do MTS");
  if (!fs.existsSync(CAL_MTS)) {
    falhas.push("calendário do MTS não encontrado");
    aviso(`não existe: ${CAL_MTS}`);
    return false;
  }
  const cal = lerJSON(CAL_MTS);
  const fim = `${ANO_FIM}1231`;

  // Feriados: a lista de added_dates do serviço de domingo é a fonte.
  const feriados = new Set((cal.DOM && cal.DOM.added_dates) || []);
  if (!feriados.size) aviso("sem lista de feriados no serviço DOM.");

  // A janela de Verão vem do próprio ficheiro, não é inventada aqui: se o MTS
  // mudar as datas da época alta, isto acompanha.
  const verao = cal.DS_verao;
  let mdIni = "0715";
  let mdFim = "0907";
  if (verao && verao.start_date && verao.end_date) {
    mdIni = verao.start_date.slice(4);
    mdFim = verao.end_date.slice(4);
  } else {
    aviso("DS_verao sem datas; a assumir 15/07 a 07/09.");
  }

  const anoIni = Number((cal.DS_inverno || {}).start_date || "20240908").slice
    ? Number(
        String((cal.DS_inverno || {}).start_date || "20240908").slice(0, 4),
      )
    : 2024;

  const juntar = (a, b) => Array.from(new Set([...(a || []), ...b])).sort();

  // Todos os dias úteis de Verão, ano a ano, sem feriados.
  const uteisVerao = [];
  for (let ano = anoIni; ano <= ANO_FIM; ano++) {
    const de = new Date(
      `${ano}-${mdIni.slice(0, 2)}-${mdIni.slice(2)}T12:00:00`,
    );
    const ate = new Date(
      `${ano}-${mdFim.slice(0, 2)}-${mdFim.slice(2)}T12:00:00`,
    );
    for (let d = new Date(de); d <= ate; d.setDate(d.getDate() + 1)) {
      const dow = d.getDay();
      if (dow === 0 || dow === 6) continue; // fins-de-semana têm serviço próprio
      const s =
        `${d.getFullYear()}` +
        String(d.getMonth() + 1).padStart(2, "0") +
        String(d.getDate()).padStart(2, "0");
      if (feriados.has(s)) continue; // feriado é serviço de domingo
      uteisVerao.push(s);
    }
  }

  // Domingos e feriados, e sábados: só o fim da validade muda.
  if (cal.DOM) cal.DOM.end_date = fim;
  if (cal.SAB) cal.SAB.end_date = fim;

  // Nos outros serviços, os feriados TÊM de estar removidos — nesses dias
  // corre o horário de domingo.
  //
  // O feed não é consistente nisto: o DS_inverno só exclui os feriados de data
  // fixa e esquece os móveis (Sexta-Feira Santa, Corpo de Deus). Com a
  // validade original isso quase não se via; ao estender para 2027 passavam a
  // existir dias com DOIS serviços activos ao mesmo tempo. A lista do DOM é a
  // fonte de verdade dos feriados, e é dela que se tiram.
  let conflitos = 0;
  for (const sid of ["SAB", "DS_inverno", "DS_verao"]) {
    const v = cal[sid];
    if (!v) continue;
    const antes = new Set(v.removed_dates || []);
    for (const f of feriados) if (!antes.has(f)) conflitos++;
    v.removed_dates = juntar(v.removed_dates, Array.from(feriados));
  }
  if (conflitos) {
    aviso(
      `${conflitos} feriados não estavam excluídos dos serviços de dias úteis/sábado no feed; acrescentados.`,
    );
  }

  // Dias úteis de Inverno: passa a cobrir até ao fim, menos o Verão.
  if (cal.DS_inverno) {
    cal.DS_inverno.end_date = fim;
    cal.DS_inverno.removed_dates = juntar(
      cal.DS_inverno.removed_dates,
      uteisVerao,
    );
  }

  // Dias úteis de Verão: em vez de um intervalo (que só sabe representar uma
  // época), passa a correr nas datas listadas. Os dias da semana vão a zero
  // para as added_dates mandarem sozinhas.
  if (cal.DS_verao) {
    cal.DS_verao.start_date = `${anoIni}0101`;
    cal.DS_verao.end_date = fim;
    for (const d of ["monday", "tuesday", "wednesday", "thursday", "friday"])
      cal.DS_verao[d] = 0;
    cal.DS_verao.added_dates = juntar(cal.DS_verao.added_dates, uteisVerao);
  }

  // "DS_inveno" (sem o "r") não tem dias da semana nem intervalo: nunca corre.
  // É lixo do feed. Não o apago — se alguma viagem lhe apontar, apagá-lo fazia
  // desaparecer partidas em silêncio. Fica o aviso.
  if (cal.DS_inveno) {
    aviso(
      'existe um serviço "DS_inveno" (erro de escrita no feed) sem dias nem datas: nunca corre.',
    );
  }

  // As excepções são avaliadas ANTES do intervalo de validade, por isso um
  // feriado listado para 2028 ainda activava o serviço de domingo depois de o
  // calendário ter expirado — dias soltos com serviço no meio de nada, que é
  // pior do que não haver serviço nenhum. Cortar as excepções à validade faz
  // o calendário acabar mesmo onde diz que acaba.
  let cortadas = 0;
  for (const sid of Object.keys(cal)) {
    const v = cal[sid];
    if (!v || !v.start_date || !v.end_date) continue;
    for (const campo of ["added_dates", "removed_dates"]) {
      const antes = (v[campo] || []).length;
      v[campo] = (v[campo] || []).filter(
        (d) => d >= v.start_date && d <= v.end_date,
      );
      cortadas += antes - v[campo].length;
    }
  }

  escreverJSON(CAL_MTS, cal, false);
  log(
    `  validade estendida até ${fim} · ${uteisVerao.length} dias úteis de Verão marcados · ${feriados.size} feriados na origem · ${cortadas} excepções fora da validade removidas`,
  );
  return true;
}

// ─── 3. CARRIS METROPOLITANA ────────────────────────────────────────────────
async function passoCarris() {
  log("\n[3/4] Carris Metropolitana");
  const [stopsRes, linesRes, csvRes] = await Promise.all([
    baixar(`${API_CM}/stops`),
    baixar(`${API_CM}/lines`),
    baixar(CSV_LIGACOES),
  ]);
  const stops = await stopsRes.json();
  const lines = await linesRes.json();
  const csv = lerCSV(await csvRes.text());

  // ── 3a. stops_cm.json ──
  const daMargem = stops.filter(
    (s) => s.line_ids && s.line_ids.some((id) => /^[1234]/.test(String(id))),
  );
  escreverJSON(
    STOPS_CM,
    daMargem.map((s) => ({
      id: s.id,
      n: s.long_name,
      l: s.line_ids,
      c: [s.lat, s.lon],
    })),
    false,
  );
  log(`  stops_cm.json: ${daMargem.length} paragens`);

  // ── 3b. ligações ──
  if (!fs.existsSync(LIGACOES)) {
    falhas.push("ligacoes_atualizado.json não encontrado");
    aviso(`não existe: ${LIGACOES}`);
    return false;
  }
  const lig = lerJSON(LIGACOES);
  const linhasPorId = new Map(lines.map((l) => [String(l.id), l]));
  const stopsPorId = new Map(stops.map((s) => [String(s.id), s]));

  // O CSV da Carris diz, por estação de comboio, que paragens fazem ligação.
  // Substitui a heurística por nome que o update_cm.js usava — "contém
  // Estação" apanhava paragens erradas e falhava outras.
  const csvPorNome = new Map(csv.map((r) => [norm(r.name), r]));

  let totalParagens = 0;
  let semCorrespondencia = 0;
  for (const est of ESTACOES) {
    const entrada = lig[est.id];
    if (!entrada || !entrada.ligacoes) {
      aviso(`${est.nome}: sem entrada no ligacoes_atualizado.json`);
      continue;
    }
    // O nome da Fertagus primeiro, o alias a seguir: se a Carris um dia
    // passar a chamar "Roma-Areeiro" ao "Areeiro", continua a funcionar.
    const linhaCsv =
      csvPorNome.get(norm(est.nome)) ||
      csvPorNome.get(ALIAS_CSV[norm(est.nome)] || "");
    if (!linhaCsv) {
      semCorrespondencia++;
      aviso(
        `${est.nome}: sem linha no CSV; ligações CM mantidas como estavam.`,
      );
      continue;
    }
    const ids = String(linhaCsv.stops || "")
      .split("|")
      .map((x) => x.trim())
      .filter(Boolean);

    const novas = [];
    for (const id of ids) {
      const s = stopsPorId.get(id);
      if (!s) {
        aviso(`${est.nome}: paragem ${id} não existe na API da Carris.`);
        continue;
      }
      novas.push({
        id: s.id,
        name: s.long_name,
        location: [s.lat, s.lon],
        gmapslink: `https://www.google.com/maps?q=${s.lat},${s.lon}`,
        lines: (s.line_ids || []).map((lid) => {
          const l = linhasPorId.get(String(lid));
          return {
            "line-id": lid,
            "line-name": l ? l.short_name : lid,
            "line-long-name": l ? l.long_name : "",
            "route-type": 3,
            "route-color": l ? l.color : "#FDB71A",
          };
        }),
      });
    }

    // Lista vazia não apaga o que lá está: uma resposta incompleta da API não
    // pode fazer desaparecer ligações que existem.
    if (!novas.length) {
      if (ids.length)
        aviso(
          `${est.nome}: nenhuma das ${ids.length} paragens do CSV foi resolvida; mantidas as anteriores.`,
        );
      else log(`  ${est.nome}: 0 paragens no CSV (mantidas as anteriores)`);
      continue;
    }

    // SÓ o bloco "cm". Metro, CP, Carris, TCB e Rede Expressos ficam intactos.
    entrada.ligacoes.cm = novas;
    totalParagens += novas.length;
    log(`  ${est.nome}: ${novas.length} paragens CM`);
  }

  escreverJSON(LIGACOES, lig, true);
  log(
    `  ligacoes_atualizado.json: ${totalParagens} paragens em ${ESTACOES.length - semCorrespondencia} estações`,
  );
  return semCorrespondencia === 0;
}

// ─── 4. MINIFICAÇÃO ─────────────────────────────────────────────────────────
//
// Porquê aqui e não num passo à parte: o site é publicado a partir da raiz
// (publish = "."), portanto não há pasta de saída — minificar é reescrever os
// ficheiros no sítio, no ambiente descartável do build.

// Todos os ficheiros do site são minificados, sw.js incluído. O browser
// detecta um service worker novo comparando bytes, mas com o terser numa
// versão FIXA no package.json a saída é determinista: um sw.js que não mudou
// sai byte a byte igual e não força ninguém a recarregar. Subir a versão do
// terser causa um refresh — uma vez, e de propósito.
//
// De fora ficam só pastas que não são código do site: as dependências (com
// milhares de ficheiros, incluindo o próprio terser), o repositório, a cache
// do Netlify e os dados gerados, que são só JSON.
const MIN_EXCLUIR_PASTAS = new Set([
  "node_modules",
  ".git",
  ".netlify",
  "resources",
  "scripts", // ferramentas de build e de desenvolvimento, não vão para o browser
]);

function listarJs(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") && e.name !== ".") {
      if (e.isDirectory()) continue;
    }
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!MIN_EXCLUIR_PASTAS.has(e.name)) out.push(...listarJs(p));
      continue;
    }
    // .min.js já vem minificado: correr outra vez não ganha nada.
    if (!e.name.endsWith(".js") || e.name.endsWith(".min.js")) continue;
    out.push(p);
  }
  return out;
}

// ─── JSON E GEOJSON ─────────────────────────────────────────────────────────
//
// Minificar JSON quase não rende (os espaços desaparecem na compressão do
// Netlify: medido, −5% no total). O ganho a sério está nos GeoJSON:
//   - Coordenadas com 15+ casas decimais — precisão ao nível do átomo, e
//     números aleatórios que a compressão não consegue apertar. 6 casas são
//     cerca de 10 cm, muito mais do que o mapa precisa. Medido: −31% no total
//     comprimido, e −67% na linha da Fertagus. Só dentro de
//     geometry.coordinates: um número nas propriedades nunca é tocado.
//   - Propriedades começadas por "@" (@id, @relations…): metadados da
//     exportação do OpenStreetMap. Nenhum módulo as lê.
//   - Pontos que, sem essas propriedades, ficam vazios, num ficheiro com
//     linhas: são as paragens que a exportação de uma rota traz agarradas
//     (56 no metro-shape.geojson). Os pontos com dados — estações — ficam.
//
// O data/gtfs fica de fora: o gtfs-departures já o escreve minificado, e são
// milhares de ficheiros que só atrasavam o build.
const JSON_EXCLUIR_PASTAS = new Set([
  "node_modules",
  ".git",
  ".netlify",
  "vendor",
  "resources",
  "scripts",
]);
const JSON_EXCLUIR_CAMINHOS = ["data/gtfs"];
const JSON_EXCLUIR_FICHEIROS = new Set(["package.json", "package-lock.json"]);
const CASAS_DECIMAIS = 6; // ≈ 10 cm

function listarJson(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") && e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    const rel = path.relative(RAIZ, p).split(path.sep).join("/");
    if (e.isDirectory()) {
      if (JSON_EXCLUIR_PASTAS.has(e.name)) continue;
      if (
        JSON_EXCLUIR_CAMINHOS.some((c) => rel === c || rel.startsWith(c + "/"))
      )
        continue;
      listarJson(p, out);
    } else if (
      /\.(geo)?json$/i.test(e.name) &&
      !JSON_EXCLUIR_FICHEIROS.has(e.name)
    ) {
      out.push(p);
    }
  }
  return out;
}

function eGeojson(d) {
  return (
    !!d &&
    typeof d === "object" &&
    (d.type === "FeatureCollection" ||
      d.type === "Feature" ||
      (typeof d.type === "string" &&
        (Array.isArray(d.coordinates) || Array.isArray(d.geometries))))
  );
}

function arredondarCoords(c) {
  if (Array.isArray(c)) return c.map(arredondarCoords);
  if (typeof c === "number" && !Number.isInteger(c))
    return +c.toFixed(CASAS_DECIMAIS);
  return c;
}

function limparGeometria(g) {
  if (!g || typeof g !== "object") return;
  if (g.type === "GeometryCollection")
    (g.geometries || []).forEach(limparGeometria);
  else if (Array.isArray(g.coordinates))
    g.coordinates = arredondarCoords(g.coordinates);
}

// Altera `d` no sítio e devolve o que fez, para o log.
function limparGeojson(d) {
  let arrobas = 0;
  let pontos = 0;
  const limparFeature = (f) => {
    if (!f || typeof f !== "object") return;
    limparGeometria(f.geometry);
    if (f.properties && typeof f.properties === "object") {
      for (const k of Object.keys(f.properties)) {
        if (k.startsWith("@")) {
          delete f.properties[k];
          arrobas++;
        }
      }
    }
  };
  if (d.type === "FeatureCollection" && Array.isArray(d.features)) {
    d.features.forEach(limparFeature);
    const temLinhas = d.features.some(
      (f) => f && f.geometry && /LineString$/.test(f.geometry.type || ""),
    );
    if (temLinhas) {
      const antes = d.features.length;
      d.features = d.features.filter(
        (f) =>
          !(
            f &&
            f.geometry &&
            f.geometry.type === "Point" &&
            (!f.properties || !Object.keys(f.properties).length)
          ),
      );
      pontos = antes - d.features.length;
    }
  } else if (d.type === "Feature") {
    limparFeature(d);
  } else {
    limparGeometria(d);
  }
  return { arrobas, pontos };
}

function passoMinifyJson() {
  const ficheiros = listarJson(RAIZ);
  let antes = 0;
  let depois = 0;
  let feitos = 0;
  let geo = 0;
  let arrobas = 0;
  let pontos = 0;
  for (const f of ficheiros) {
    const rel = path.relative(RAIZ, f);
    let src;
    try {
      src = fs.readFileSync(f, "utf8");
    } catch (_) {
      continue;
    }
    let d;
    try {
      d = JSON.parse(src.replace(/^\uFEFF/, ""));
    } catch (e) {
      // Um JSON partido já estava partido: fica como está, com aviso.
      aviso(`${rel}: JSON inválido — publicado como está`);
      continue;
    }
    if (eGeojson(d)) {
      const r = limparGeojson(d);
      geo++;
      arrobas += r.arrobas;
      pontos += r.pontos;
    }
    const out = JSON.stringify(d);
    if (Buffer.byteLength(out) >= Buffer.byteLength(src)) continue;
    fs.writeFileSync(f, out);
    antes += Buffer.byteLength(src);
    depois += Buffer.byteLength(out);
    feitos++;
  }
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  const pct = antes ? ((1 - depois / antes) * 100).toFixed(0) : "0";
  log(
    `  JSON: ${feitos} de ${ficheiros.length} ficheiros · ${kb(antes)} → ${kb(depois)} (−${pct}%)` +
      (geo ? ` · ${geo} GeoJSON: coordenadas a ${CASAS_DECIMAIS} casas` : "") +
      (arrobas ? `, ${arrobas} propriedades "@" do OSM` : "") +
      (pontos ? `, ${pontos} pontos vazios` : ""),
  );
}

// ─── HTML ───────────────────────────────────────────────────────────────────

const HTML_EXCLUIR_PASTAS = new Set([
  "node_modules",
  ".git",
  ".netlify",
  "vendor",
  "resources",
  "scripts",
]);
const HTML_EXCLUIR_CAMINHOS = ["data/gtfs"];
const HTML_OPCOES = {
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: true,
  // defer, async, crossorigin… na forma curta: sem isto saíam como defer="defer".
  collapseBooleanAttributes: true,
  minifyCSS: true,
  minifyJS: false,
  keepClosingSlash: true,
  decodeEntities: false,
};

function listarHtml(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") && e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    const rel = path.relative(RAIZ, p).split(path.sep).join("/");
    if (e.isDirectory()) {
      if (HTML_EXCLUIR_PASTAS.has(e.name)) continue;
      if (
        HTML_EXCLUIR_CAMINHOS.some((c) => rel === c || rel.startsWith(c + "/"))
      )
        continue;
      listarHtml(p, out);
    } else if (/\.html?$/i.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

async function passoMinifyHtml() {
  let minificar;
  try {
    ({ minify: minificar } = require("html-minifier-terser"));
  } catch (_) {
    falhas.push(
      "html-minifier-terser não instalado; HTML publicado sem minificar",
    );
    aviso(
      'falta o html-minifier-terser. Acrescenta ao package.json: "devDependencies": { "html-minifier-terser": "7.2.0" }',
    );
    return;
  }
  const ficheiros = listarHtml(RAIZ);
  let antes = 0;
  let depois = 0;
  let feitos = 0;
  for (const f of ficheiros) {
    const rel = path.relative(RAIZ, f);
    let src;
    try {
      src = fs.readFileSync(f, "utf8");
    } catch (_) {
      continue;
    }
    try {
      const out = await minificar(src, HTML_OPCOES);
      if (typeof out !== "string" || !out.length)
        throw new Error("o minificador não devolveu HTML");
      if (Buffer.byteLength(out) >= Buffer.byteLength(src)) continue;
      fs.writeFileSync(f, out);
      antes += Buffer.byteLength(src);
      depois += Buffer.byteLength(out);
      feitos++;
    } catch (e) {
      // O ficheiro fica intacto: só se escreve depois de correr bem.
      aviso(`${rel}: ${(e && e.message) || e} — publicado sem minificar`);
    }
  }
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  const pct = antes ? ((1 - depois / antes) * 100).toFixed(0) : "0";
  log(
    `  HTML: ${feitos} de ${ficheiros.length} ficheiros · ${kb(antes)} → ${kb(depois)} (−${pct}%)`,
  );
}

async function passoMinify() {
  log("\n[4/4] Minificação de JavaScript, JSON e HTML");
  const noNetlify = process.env.NETLIFY === "true";
  if (!noNetlify && !process.argv.includes("--minify")) {
    log("  saltado fora do Netlify (reescreveria os ficheiros de origem)");
    return true;
  }

  // Primeiro o JSON e o HTML: não precisam do terser, e não devem depender
  // dele. O passo 0 já leu o mapa.html original para verificar o MapLibre.
  passoMinifyJson();
  await passoMinifyHtml();

  let terser;
  try {
    terser = require("terser");
  } catch (_) {
    falhas.push("terser não instalado; JS publicado sem minificar");
    aviso(
      'falta o terser. Acrescenta ao package.json: "devDependencies": { "terser": "5.51.2" }',
    );
    return false;
  }

  const ficheiros = listarJs(RAIZ);
  let antes = 0;
  let depois = 0;
  let feitos = 0;
  let falhados = 0;
  for (const f of ficheiros) {
    const rel = path.relative(RAIZ, f);
    let src;
    try {
      src = fs.readFileSync(f, "utf8");
    } catch (e) {
      continue;
    }
    try {
      const r = await terser.minify(src, {
        // Scripts clássicos, não módulos: uma função no topo de um ficheiro é
        // global e pode ser chamada por outro script. toplevel:false (o
        // omissão) garante que esses nomes não são encurtados.
        module: false,
        toplevel: false,
        compress: { passes: 2 },
        mangle: true,
        // As licenças de terceiros ficam: /*! … */, @license, @preserve.
        format: { comments: /^!|@license|@preserve/i },
      });
      if (!r || typeof r.code !== "string" || !r.code.length) {
        throw new Error("o minificador não devolveu código");
      }
      // Um ficheiro que não encolhe fica como está: não há nada a ganhar e
      // perdia-se a legibilidade.
      if (r.code.length >= src.length) continue;
      fs.writeFileSync(f, r.code);
      antes += Buffer.byteLength(src);
      depois += Buffer.byteLength(r.code);
      feitos++;
    } catch (e) {
      // O ficheiro fica intacto: só se escreve depois de a minificação correr
      // bem. Um erro aqui nunca estraga o que estava a funcionar.
      falhados++;
      aviso(`${rel}: ${(e && e.message) || e} — publicado sem minificar`);
    }
  }
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  const pct = antes ? ((1 - depois / antes) * 100).toFixed(0) : "0";
  log(
    `  JS: ${feitos} de ${ficheiros.length} ficheiros · ${kb(antes)} → ${kb(depois)} (−${pct}%)` +
      (falhados ? ` · ${falhados} ficaram por minificar` : ""),
  );
  if (falhados) falhas.push(`${falhados} ficheiro(s) JS não minificado(s)`);
  return falhados === 0;
}

// ─── LINHAS DA CP ───────────────────────────────────────────────────────────
//
// O feed da CP trazia nos urbanos o nome e a cor da linha ("Linha de Sintra",
// verde) e passou a trazer só "U", a branco. A linha vê-se pelas estações: a
// primeira regra com uma estação por onde a rota passa é a linha dela. A ordem
// conta (Aveiro → Leça do Balio é da de Leixões, Alverca → Sintra é da da
// Azambuja) e, com as cores, sai das rotas de setembro de 2026.
// Só mexe nos urbanos. Os que não batem em nenhuma regra (Coimbra - Figueira
// da Foz) ficam como vêm no feed.
const LINHAS_CP = [
  ["Linha de Leixões", "A988A7", ["Leca do Balio"]],
  ["Linha de Guimarães", "FF0000", ["Guimaraes"]],
  ["Linha de Braga", "008000", ["Braga", "Famalicao"]],
  [
    "Linha do Marco",
    "0000FF",
    ["Marco de Canaveses", "Caide", "Penafiel", "Valongo"],
  ],
  ["Linha de Aveiro", "FFA500", ["Aveiro", "Ovar"]],
  ["Linha do Sado", "0000FF", ["Barreiro", "Praias do Sado-A"]],
  ["Linha de Cascais", "FFA500", ["Cais do Sodre", "Cascais", "Oeiras"]],
  [
    "Linha da Azambuja",
    "FF0000",
    ["Azambuja", "Castanheira do Ribatejo", "Alverca"],
  ],
  ["Linha de Sintra", "008000", ["Sintra", "Mira Sintra - Melecas"]],
];

function linhaCP(estacoes) {
  const nomes = new Set(estacoes.map(norm));
  return LINHAS_CP.find(([, , sinais]) =>
    sinais.some((s) => nomes.has(norm(s))),
  );
}

function passoLinhasCP(
  dir = path.join(DIR_GTFS, "cp-comboios-de-portugal-gtfs-departures"),
) {
  log("\nLinhas dos urbanos da CP");
  const pRotas = path.join(dir, "routes.json");
  if (!fs.existsSync(pRotas)) return aviso("sem bundle da CP.");
  const rotas = lerJSON(pRotas);

  // Estações por onde passa cada rota.
  const passa = {};
  for (const s of Object.values(lerJSON(path.join(dir, "stops/index.json"))))
    for (const r of s.route_ids || []) (passa[r] ||= []).push(s.stop_name);

  // Se os percursos de uma rota forem de linhas diferentes (uma só rota "U"
  // para tudo, por exemplo), mais vale "U" do que uma linha errada.
  const nomesPar = {};
  for (const s of Object.values(lerJSON(path.join(dir, "stops/index.json"))))
    nomesPar[s.stop_id] = s.stop_name;
  const pIndice = path.join(dir, "patterns/index.json");
  const percursos = fs.existsSync(pIndice)
    ? Object.values(lerJSON(pIndice))
    : [];
  const linhaDaRota = (id) => {
    const vistas = new Set();
    for (const m of percursos) {
      if (m.route_id !== id) continue;
      const p = path.join(dir, m.file);
      if (fs.existsSync(p))
        vistas.add(
          linhaCP(lerJSON(p).stop_sequence.map((x) => nomesPar[x.stop_id])),
        );
    }
    if (vistas.size > 1) return null;
    return vistas.size ? [...vistas][0] : linhaCP(passa[id] || []);
  };

  // Um urbano é o "U", ou o que já vinha com o nome da linha.
  const urbano = (r) =>
    /^(u|urbanos?|linha\b.*)$/i.test(r.route_short_name || "");
  const novo = {}; // route_id → nome da linha
  const semLinha = [];
  for (const r of Object.values(rotas)) {
    if (!urbano(r)) continue;
    const l = linhaDaRota(r.route_id);
    if (!l) {
      semLinha.push(r.route_id);
      continue;
    }
    [r.route_short_name, r.route_color] = l;
    r.route_text_color = "FFFFFF";
    novo[r.route_id] = l[0];
  }
  escreverJSON(pRotas, rotas);

  // O nome curto está repetido nas partidas de cada estação e nos percursos.
  const trocar = (x) => {
    if (x && novo[x.route_id]) x.route_short_name = novo[x.route_id];
  };
  for (const sub of ["stops", "patterns"]) {
    const pasta = path.join(dir, sub);
    for (const f of fs.readdirSync(pasta)) {
      if (!f.endsWith(".json") || f === "sequencias.json") continue;
      const p = path.join(pasta, f);
      const d = lerJSON(p);
      trocar(d);
      Object.values(d).forEach(trocar);
      if (sub === "stops" && f === "index.json")
        for (const s of Object.values(d))
          if (s.route_ids)
            s.route_short_names = [
              ...new Set(s.route_ids.map((id) => rotas[id]?.route_short_name)),
            ].filter(Boolean);
      escreverJSON(p, d);
    }
  }
  const cont = {};
  for (const n of Object.values(novo)) cont[n] = (cont[n] || 0) + 1;
  for (const [n, k] of Object.entries(cont)) log(`  ok   ${n} · ${k} rotas`);
  if (semLinha.length)
    log(`  sem linha conhecida, ficam como no feed: ${semLinha.join(", ")}`);
}

// ─── SEQUÊNCIAS DOS PERCURSOS ───────────────────────────────────────────────
//
// A lupa das partidas ("Para onde vais?", mapa-gtfs-horarios.js) precisa de
// saber onde para cada percurso e quanto demora. Isso já está nos patterns/,
// mas com todas as viagens do dia: no Metro são mais de 1 MB por sentido. Aqui
// fica um ficheiro por operador só com as paragens e os tempos, que se
// descarrega de uma vez.
//   { "<pattern_id>": { s: [stop_id], t: [[segundos desde a 1.ª paragem]],
//                       v?: { trip_id: índice em t, quando não é o 0 } } }
function passoSequencias() {
  const kb = (n) => (n / 1024).toFixed(0) + " KB";
  log("\nSequências dos percursos (lupa das partidas)");
  const seg = (h) => {
    const m = /^(\d+):(\d{2})(?::(\d{2}))?/.exec(String(h || ""));
    return m ? +m[1] * 3600 + +m[2] * 60 + (+m[3] || 0) : null;
  };
  const dirs = fs
    .readdirSync(DIR_GTFS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(DIR_GTFS, d.name));
  for (const dir of dirs) {
    const pasta = path.join(dir, "patterns");
    const indice = path.join(pasta, "index.json");
    if (!fs.existsSync(indice)) continue;
    const out = {};
    for (const meta of Object.values(lerJSON(indice))) {
      const p = path.join(dir, meta.file);
      if (!fs.existsSync(p)) continue;
      const reg = lerJSON(p);
      const perfis = new Map(); // tempos → [trip_id]
      for (const t of reg.trips || []) {
        const h = t.stop_times.map((x) =>
          seg(x.departure_time || x.arrival_time),
        );
        if (h.length !== reg.stop_sequence.length || h.includes(null)) continue;
        const k = h.map((x) => x - h[0]).join(",");
        if (!perfis.has(k)) perfis.set(k, []);
        perfis.get(k).push(t.trip_id);
      }
      if (!perfis.size) continue;
      // O perfil mais usado é o 0: só os outros precisam de dizer qual são.
      const lista = [...perfis].sort((a, b) => b[1].length - a[1].length);
      const e = {
        s: reg.stop_sequence.map((x) => x.stop_id),
        t: lista.map(([k]) => k.split(",").map(Number)),
      };
      if (lista.length > 1) {
        e.v = {};
        lista.forEach(([, ids], i) => {
          if (i) for (const id of ids) e.v[id] = i;
        });
      }
      out[reg.pattern_id] = e;
    }
    const json = JSON.stringify(out);
    fs.writeFileSync(path.join(pasta, "sequencias.json"), json);
    log(
      `  ok   ${path.basename(dir)} · ${Object.keys(out).length} percursos · ${kb(json.length)}`,
    );
  }
}

// ─── VERIFICAÇÃO FINAL ──────────────────────────────────────────────────────
//
// O incidente do Metro (feed a começar no dia seguinte, app sem partidas
// nenhumas em produção) só se descobriu com o site já publicado. Isto
// custa uma leitura de ficheiro e apanha-o antes.
function verificarCobertura() {
  log("\nVerificação: os calendários cobrem hoje?");
  const hoje = new Date();
  const s =
    `${hoje.getFullYear()}` +
    String(hoje.getMonth() + 1).padStart(2, "0") +
    String(hoje.getDate()).padStart(2, "0");
  let algumFora = false;
  let dirs = [];
  try {
    dirs = fs
      .readdirSync(DIR_GTFS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch (_) {
    aviso("pasta dos bundles não encontrada.");
    return false;
  }
  for (const d of dirs) {
    const p = path.join(DIR_GTFS, d, "calendar.json");
    if (!fs.existsSync(p)) continue;
    let cal;
    try {
      cal = lerJSON(p);
    } catch (_) {
      continue;
    }
    const servicos = Object.values(cal);
    const cobre = servicos.some(
      (v) =>
        (v.added_dates || []).includes(s) ||
        (v.start_date && v.end_date && v.start_date <= s && s <= v.end_date),
    );
    const inicios = servicos
      .map((v) => v.start_date)
      .filter(Boolean)
      .sort();
    const fins = servicos
      .map((v) => v.end_date)
      .filter(Boolean)
      .sort();
    if (cobre) {
      log(`  ok   ${d}`);
    } else {
      algumFora = true;
      falhas.push(`${d}: calendário não cobre ${s}`);
      console.warn(
        `  FALHA ${d}: nenhum serviço cobre ${s}. Validade: ${inicios[0] || "?"} → ${fins[fins.length - 1] || "?"}.\n` +
          `        Publicar isto deixa a app sem partidas deste operador.`,
      );
    }
  }
  return !algumFora;
}

// ─── ARRANQUE ───────────────────────────────────────────────────────────────
(async function main() {
  const t0 = Date.now();
  log("bootup.js · preparação dos dados");

  // Primeiro: se o MapLibre não bater certo com o HTML, o resto não interessa.
  // Os modos dos GTFS não tocam em mais nada.
  const soGtfs = ["--testar-gtfs", "--so-gtfs", "--repor-gtfs"].some((a) =>
    process.argv.includes(a),
  );
  const okBibliotecas = soGtfs || passoBibliotecas();
  if (process.argv.includes("--so-bibliotecas")) {
    process.exit(okBibliotecas ? 0 : 1);
  }

  if (process.argv.includes("--repor-gtfs")) {
    reporGtfs();
    process.exit(0);
  }

  const okGtfs = passoGtfs();
  if (process.argv.includes("--testar-gtfs")) {
    log(falhas.length ? "\nHá problemas:" : "\nTudo bom.");
    for (const f of falhas) log(`  · ${f}`);
    log("Nada foi alterado.");
    process.exit(falhas.length ? 1 : 0);
  }

  // Com os bundles acabados de gerar já foi feito, antes da troca.
  if (process.argv.includes("--skip-gtfs"))
    try {
      passoLinhasCP();
    } catch (e) {
      falhas.push(`linhas da CP: ${e.message}`);
      aviso(e.message);
    }

  try {
    passoSequencias();
  } catch (e) {
    falhas.push(`sequências dos percursos: ${e.message}`);
    aviso(e.message);
  }

  try {
    passoCalendario();
  } catch (e) {
    falhas.push(`calendário do MTS: ${e.message}`);
    aviso(e.message);
  }

  if (process.argv.includes("--so-gtfs")) {
    log("\n[3/4] e [4/4] saltados (--so-gtfs)");
  } else {
    try {
      await passoCarris();
    } catch (e) {
      falhas.push(`Carris: ${e.message}`);
      aviso(e.message);
    }
  }

  try {
    if (!process.argv.includes("--so-gtfs")) await passoMinify();
  } catch (e) {
    falhas.push(`minificação: ${e.message}`);
    aviso(e.message);
  }

  verificarCobertura();

  log(`\nconcluído em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (falhas.length) {
    log(`${falhas.length} problema(s):`);
    for (const f of falhas) log(`  · ${f}`);
  } else {
    log("sem problemas.");
  }

  // Sem bundles não vale a pena publicar. O resto degrada para os ficheiros
  // que já estão no repositório, o que é preferível a não publicar.
  const estrito = process.argv.includes("--strict");
  // Sem bundles ou com o MapLibre desencontrado do HTML, não se publica: o
  // mapa não funcionava. O Netlify mantém o deploy anterior.
  if (!okGtfs || !okBibliotecas || (estrito && falhas.length)) process.exit(1);
})();
