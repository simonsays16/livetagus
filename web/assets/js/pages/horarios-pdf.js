/* horarios-pdf.js · LiveTagus
 * ---------------------------------------------------------------------------
 * PDF dos horários feito aqui mesmo, sem bibliotecas.
 * Porquê: o @page { size: A4 landscape } da impressão é ignorado no Chrome do
 * Android e no Safari (sai sempre na vertical). Assim sai sempre uma A4
 * deitada, com nome de ficheiro com sentido e dia, e livetagus.pt clicável.
 *
 * Lê a tabela que está no ecrã (#table-wrapper): o PDF tem sempre o mesmo
 * que se vê (sentido e dia escolhidos). Letra: Helvetica, uma das fontes base
 * de qualquer leitor de PDF (não vai embutida); larguras das letras abaixo
 * (métricas iguais às da Helvetica, em milésimos, cp1252 de 32 a 255).
 * Botão: #hz-pdf, por baixo da tabela (horarios.html).
 * ------------------------------------------------------------------------- */
(() => {
  "use strict";

  const W_R = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
    278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
    584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
    833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
    278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
    500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
    500, 334, 260, 334, 584, 0, 556, 0, 222, 556, 333, 1000, 556, 556, 333,
    1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333,
    1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556,
    333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 537,
    333, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667,
    1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778,
    778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556,
    556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 549, 611, 556, 556, 556, 556, 500, 556, 500,
  ];
  const W_B = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278,
    278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584,
    584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611,
    833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
    278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
    556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556,
    500, 389, 280, 389, 584, 0, 556, 0, 278, 556, 500, 1000, 556, 556, 333,
    1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333,
    1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556,
    333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 556,
    333, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722,
    1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778,
    778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556,
    556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611,
    611, 611, 611, 611, 549, 611, 611, 611, 611, 611, 556, 611, 556,
  ];

  // página A4 deitada, em pontos
  const PW = 841.89;
  const PH = 595.28;
  const M = 28.35; // 10 mm
  const AZUL = "#1d4ed8";
  const PRETO = "#0a0a0a";
  const CINZA = "#71717a";
  const LINHA = "#d4d4d8";
  const VAZIO = "#c4c4c8";

  // ---- texto em WinAnsi (cp1252) ----
  const CP = {
    0x2014: 0x97,
    0x2013: 0x96,
    0x2019: 0x92,
    0x201c: 0x93,
    0x201d: 0x94,
    0x2026: 0x85,
    0x20ac: 0x80,
  };
  const cod = (ch) => {
    const c = ch.charCodeAt(0);
    return c < 256 ? c : CP[c] || 63;
  };
  const larg = (txt, size, bold) => {
    const t = bold ? W_B : W_R;
    let w = 0;
    for (const ch of txt) w += t[cod(ch) - 32] || 556;
    return (w * size) / 1000;
  };
  const esc = (txt) => {
    let o = "";
    for (const ch of txt) {
      const c = cod(ch);
      if (c === 40 || c === 41 || c === 92) o += "\\" + String.fromCharCode(c);
      else if (c < 32 || c > 126) o += "\\" + c.toString(8).padStart(3, "0");
      else o += String.fromCharCode(c);
    }
    return o;
  };
  const rgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
      .map((v) => (v / 255).toFixed(3))
      .join(" ");
  };
  const n2 = (v) => (Math.round(v * 100) / 100).toString();
  const limpa = (s) => (s || "").replace(/­/g, "").replace(/\s+/g, " ").trim();

  // ---- uma página: comandos de desenho em coordenadas a partir do topo ----
  class Pagina {
    constructor() {
      this.ops = [];
      this.links = [];
    }
    texto(x, y, txt, size, bold, cor) {
      this.ops.push(
        `BT /${bold ? "F2" : "F1"} ${n2(size)} Tf ${rgb(cor)} rg ${n2(x)} ${n2(PH - y)} Td (${esc(txt)}) Tj ET`,
      );
    }
    linha(x1, y1, x2, y2, esp, cor) {
      this.ops.push(
        `${n2(esp)} w ${rgb(cor)} RG ${n2(x1)} ${n2(PH - y1)} m ${n2(x2)} ${n2(PH - y2)} l S`,
      );
    }
    caixa(x, y, w, h, cor, cheia, esp) {
      const r = `${n2(x)} ${n2(PH - y - h)} ${n2(w)} ${n2(h)} re`;
      this.ops.push(
        cheia
          ? `${rgb(cor)} rg ${r} f`
          : `${n2(esp || 0.6)} w ${rgb(cor)} RG ${r} S`,
      );
    }
    imagem(x, y, w, h) {
      this.ops.push(
        `q ${n2(w)} 0 0 ${n2(h)} ${n2(x)} ${n2(PH - y - h)} cm /Im1 Do Q`,
      );
    }
    link(x, y, w, h, url) {
      this.links.push({ x, y, w, h, url });
    }
  }

  // ---- ler a tabela do ecrã ----
  function lerTabela() {
    const t = document.querySelector("#table-wrapper table");
    if (!t) return null;
    const cab = [...t.querySelectorAll("thead th")].map((th) =>
      (th.textContent || "").replace(/\s+/g, " ").trim().toUpperCase(),
    );
    const linhas = [...t.querySelectorAll("tbody tr")].map((tr) => {
      const dest = tr.querySelector(".hz-dest");
      const badge = tr.querySelector(".hz-badge");
      return {
        coina: !!(dest && dest.classList.contains("hz-coina")),
        dest: limpa(dest ? dest.textContent : "").toUpperCase(),
        carr: limpa(badge ? badge.textContent : ""),
        oito: !!(badge && badge.classList.contains("is-8")),
        horas: [...tr.querySelectorAll("td.station-col")].map((td) => ({
          h: td.querySelector(".hz-none") ? "" : limpa(td.textContent),
          sub: td.classList.contains("train-underline"),
        })),
      };
    });
    if (!cab.length || !linhas.length) return null;
    return { cab, linhas };
  }

  const escolhido = (ids) => {
    for (const id of ids) {
      const b = document.getElementById(id);
      if (b && b.getAttribute("aria-pressed") === "true")
        return limpa(b.textContent);
    }
    return "";
  };

  // nome da página, do ficheiro e do PDF: "Horários Fertagus - Para Lisboa - Dias úteis"
  function titulo() {
    const s = escolhido(["btn-lisboa", "btn-margem"]);
    const d = escolhido(["btn-semana", "btn-fimdesemana"]);
    return ["Horários Fertagus", s, d.replace(/\s*\/\s*/g, " e ")]
      .filter(Boolean)
      .join(" - ");
  }

  // partir o nome de uma estação em linhas que caibam na coluna
  function partir(txt, max, size) {
    const out = [];
    let cur = "";
    const cabe = (s) => larg(limpa(s), size, true) <= max;
    for (let w of txt.split(" ")) {
      const cand = cur ? cur + " " + w : w;
      if (cabe(cand)) {
        cur = cand;
        continue;
      }
      if (cur) out.push(cur);
      cur = w;
      // palavra maior do que a coluna: parte no hífen ou no &shy;
      while (!cabe(cur)) {
        let corte = -1;
        for (let i = cur.length - 1; i > 0; i--) {
          const c = cur[i];
          if (c === "­" && cabe(cur.slice(0, i) + "-")) {
            corte = i;
            break;
          }
          if (c === "-" && cabe(cur.slice(0, i + 1))) {
            corte = i + 1;
            break;
          }
        }
        if (corte < 0) break;
        const ini = cur.slice(0, corte);
        out.push(cur[corte] === "­" || !ini.endsWith("-") ? ini + "-" : ini);
        cur = cur.slice(corte).replace(/^­/, "");
      }
    }
    if (cur) out.push(cur);
    return out.map(limpa);
  }

  // símbolo da LiveTagus em JPEG (fundo branco), via canvas
  function logoJPEG() {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        try {
          const N = 240;
          const c = document.createElement("canvas");
          c.width = N;
          c.height = N;
          const g = c.getContext("2d");
          g.fillStyle = "#fff";
          g.fillRect(0, 0, N, N);
          g.drawImage(img, 0, 0, N, N);
          const b64 = c.toDataURL("image/jpeg", 0.92).split(",")[1];
          res({ bin: atob(b64), w: N, h: N });
        } catch (_) {
          res(null);
        }
      };
      img.onerror = () => res(null);
      img.src = "/assets/img/logotransparente.svg";
    });
  }

  // ---- desenhar ----
  function desenhar(dados, nomeTitulo, comLogo) {
    const { cab, linhas } = dados;
    const nc = cab.length;
    const CW = PW - 2 * M;
    const cw = CW / nc;
    const TH = 24; // cabeçalho da tabela
    const RH = 14; // linha
    const FIM = PH - M - 10; // a tabela acaba aqui; o rodapé vem depois
    const sentido = escolhido(["btn-lisboa", "btn-margem"]);
    const dia = escolhido(["btn-semana", "btn-fimdesemana"]);
    const hoje = new Date().toLocaleDateString("pt-PT");
    const paginas = [];

    // topo da 1.ª página: "Horários" e o símbolo; legenda e escolha
    function topo(p) {
      const yT = M + 24; // linha de base de "Horários"
      p.texto(M - 1, yT, "Horários", 28, true, PRETO);
      // símbolo + livetagus.pt, à direita, à altura do título
      const L = 40;
      const xL = PW - M - L;
      const yL = yT - 10 - L / 2;
      if (comLogo) p.imagem(xL, yL, L, L);
      const tw = larg("livetagus.pt", 9, false);
      const xt = (comLogo ? xL - 6 : PW - M) - tw;
      p.texto(xt, yT - 7, "livetagus.pt", 9, false, CINZA);
      p.link(xt, yL, PW - M - xt, L, "https://livetagus.pt");

      // legenda
      const y2 = yT + 24;
      let x = M;
      p.texto(x, y2, "Coina", 10, true, AZUL);
      x += larg("Coina", 10, true) + 14;
      p.texto(x, y2, "Setúbal", 10, false, PRETO);
      x += larg("Setúbal", 10, false) + 14;
      p.linha(x, y2 - 9, x, y2 + 2, 0.6, LINHA);
      x += 14;
      for (const [n, oito, txt] of [
        ["4", false, "4 carruagens"],
        ["8", true, "8 carruagens"],
      ]) {
        badge(p, x, y2 - 8.5, 10, n, oito);
        x += 15;
        p.texto(x, y2, txt, 10, false, PRETO);
        const w = larg(txt, 10, false);
        if (oito) p.linha(x, y2 + 2.5, x + w, y2 + 2.5, 1, PRETO);
        x += w + 16;
      }
      // sentido e dia, à direita
      const esc2 = [sentido, dia].filter(Boolean);
      let xr = PW - M;
      for (let i = esc2.length - 1; i >= 0; i--) {
        const w = larg(esc2[i], 12, true);
        xr -= w;
        p.texto(xr, y2 + 0.5, esc2[i], 12, true, PRETO);
        xr -= 16;
      }
      return y2 + 12; // topo da tabela
    }

    function badge(p, x, y, s, n, oito) {
      if (oito) p.caixa(x, y, s, s, PRETO, true);
      else p.caixa(x + 0.3, y + 0.3, s - 0.6, s - 0.6, PRETO, false, 0.6);
      const fs = s * 0.62;
      const w = larg(n, fs, true);
      p.texto(
        x + (s - w) / 2,
        y + s * 0.73,
        n,
        fs,
        true,
        oito ? "#ffffff" : PRETO,
      );
    }

    function cabecalho(p, y0) {
      for (let i = 0; i < nc; i++) {
        const x = M + i * cw;
        const fs = 6.5;
        const ls = i === 0 ? [cab[0]] : partir(cab[i], cw - 4, fs);
        const lh = fs + 1.5;
        const yb = y0 + (TH - ls.length * lh) / 2 + fs;
        ls.forEach((t, k) => {
          const w = larg(t, fs, true);
          const tx = i === 0 ? x + 3 : x + (cw - w) / 2;
          p.texto(tx, yb + k * lh, t, fs, true, PRETO);
        });
      }
      p.linha(M, y0 + TH, PW - M, y0 + TH, 1.4, PRETO);
      return y0 + TH;
    }

    function grelha(p, yTopo, yFundo) {
      for (let i = 1; i < nc; i++) {
        const x = M + i * cw;
        p.linha(x, yTopo, x, yFundo, 0.4, LINHA);
      }
    }

    function linhaHoras(p, r, y) {
      const cor = r.coina ? AZUL : PRETO;
      // destino: nome à esquerda, carruagens à direita (sempre dentro da coluna)
      p.texto(M + 3, y + RH / 2 + 2.4, r.dest, 6.5, r.coina, cor);
      if (r.carr) badge(p, M + cw - 3 - 9, y + (RH - 9) / 2, 9, r.carr, r.oito);
      r.horas.forEach((c, i) => {
        const x = M + (i + 1) * cw;
        const yb = y + RH / 2 + 2.8;
        if (!c.h) {
          const w = larg("—", 7, false);
          p.texto(x + (cw - w) / 2, yb - 0.5, "—", 7, false, VAZIO);
          return;
        }
        const fs = 8;
        const w = larg(c.h, fs, r.coina);
        const tx = x + (cw - w) / 2;
        p.texto(tx, yb, c.h, fs, r.coina, cor);
        if (c.sub) p.linha(tx, yb + 2, tx + w, yb + 2, 1, cor);
      });
      p.linha(M, y + RH, PW - M, y + RH, 0.4, LINHA);
    }

    let i = 0;
    while (i < linhas.length || !paginas.length) {
      const p = new Pagina();
      paginas.push(p);
      const yTab = paginas.length === 1 ? topo(p) : M;
      let y = cabecalho(p, yTab);
      while (i < linhas.length && y + RH <= FIM) {
        linhaHoras(p, linhas[i], y);
        y += RH;
        i++;
      }
      grelha(p, yTab, y);
    }

    // rodapé: livetagus.pt (clicável), o que é, quando, página
    paginas.forEach((p, k) => {
      const yb = PH - M + 6;
      const a = "livetagus.pt";
      const wa = larg(a, 7, true);
      p.texto(M, yb, a, 7, true, CINZA);
      p.link(M, yb - 7, wa, 9, "https://livetagus.pt");
      p.texto(
        M + wa,
        yb,
        `  ·  ${nomeTitulo}  ·  Gerado a ${hoje}`,
        7,
        false,
        CINZA,
      );
      const pg = `${k + 1} / ${paginas.length}`;
      p.texto(PW - M - larg(pg, 7, false), yb, pg, 7, false, CINZA);
    });
    return paginas;
  }

  // ---- montar o ficheiro PDF (1.4) ----
  function montar(paginas, nomeTitulo, logo, assunto) {
    let out = "%PDF-1.4\n%âãÏÓ\n";
    const offs = [];
    const obj = (id, corpo) => {
      offs[id] = out.length;
      out += `${id} 0 obj\n${corpo}\nendobj\n`;
    };
    const fluxo = (dic, dados) =>
      `<< ${dic} /Length ${dados.length} >>\nstream\n${dados}\nendstream`;

    // 1 catálogo, 2 páginas, 3-4 letras, 5 símbolo, 6 info, 7+ páginas
    let prox = 7;
    const ids = paginas.map((p) => {
      const r = { pag: prox++, cont: prox++, links: p.links.map(() => prox++) };
      return r;
    });
    // /Lang: os leitores (e os resumos automáticos do telemóvel) sabem que é
    // português de Portugal
    obj(1, "<< /Type /Catalog /Pages 2 0 R /Lang (pt-PT) >>");
    obj(
      2,
      `<< /Type /Pages /Kids [${ids.map((r) => r.pag + " 0 R").join(" ")}] /Count ${ids.length} >>`,
    );
    obj(
      3,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    );
    obj(
      4,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    );
    if (logo)
      obj(
        5,
        fluxo(
          `/Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
          logo.bin,
        ),
      );
    else obj(5, "null");
    obj(
      6,
      `<< /Title (${esc(nomeTitulo)}) /Subject (${esc(assunto)}) /Keywords (Fertagus, comboios, horários, Lisboa, Setúbal) /Author (LiveTagus) /Creator (livetagus.pt) /Producer (LiveTagus) >>`,
    );
    paginas.forEach((p, k) => {
      const r = ids[k];
      const res = `/Resources << /Font << /F1 3 0 R /F2 4 0 R >>${logo ? " /XObject << /Im1 5 0 R >>" : ""} >>`;
      const annots = r.links.length
        ? ` /Annots [${r.links.map((l) => l + " 0 R").join(" ")}]`
        : "";
      obj(
        r.pag,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] ${res} /Contents ${r.cont} 0 R${annots} >>`,
      );
      obj(r.cont, fluxo("", p.ops.join("\n")));
      p.links.forEach((l, j) => {
        const x1 = n2(l.x);
        const y1 = n2(PH - l.y - l.h);
        const x2 = n2(l.x + l.w);
        const y2 = n2(PH - l.y);
        obj(
          r.links[j],
          `<< /Type /Annot /Subtype /Link /Rect [${x1} ${y1} ${x2} ${y2}] /Border [0 0 0] /A << /S /URI /URI (${esc(l.url)}) >> >>`,
        );
      });
    });
    const xref = out.length;
    const n = prox;
    out += `xref\n0 ${n}\n0000000000 65535 f \n`;
    for (let id = 1; id < n; id++)
      out += String(offs[id]).padStart(10, "0") + " 00000 n \n";
    out += `trailer\n<< /Size ${n} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(out.length);
    for (let k = 0; k < out.length; k++) bytes[k] = out.charCodeAt(k) & 255;
    return bytes;
  }

  async function gerar(btn) {
    const dados = lerTabela();
    if (!dados) return;
    if (btn) btn.disabled = true;
    try {
      const nome = titulo();
      const logo = await logoJPEG();
      const paginas = desenhar(dados, nome, !!logo);
      const hoje = new Date().toLocaleDateString("pt-PT");
      const sentido = escolhido(["btn-lisboa", "btn-margem"]);
      const dia = escolhido(["btn-semana", "btn-fimdesemana"]);
      // descrição do PDF, em português de Portugal
      const assunto = `Horários planeados dos comboios da Fertagus: ${sentido}, ${dia.toLowerCase()}. Gerado a ${hoje} em livetagus.pt.`;
      const bytes = montar(paginas, nome, logo, assunto);
      const url = URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = nome.replace(/[\\/:*?"<>|]/g, "-") + ".pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // para o horarios.js (título da impressão) e para testes
  window.LTHorariosPDF = { gerar, titulo };

  document.addEventListener("DOMContentLoaded", () => {
    const btn = document.getElementById("hz-pdf");
    if (btn) btn.addEventListener("click", () => gerar(btn));
  });
})();
