"use strict";
/**
 * limites.js — TODOS os limites de tempo e distância do núcleo, num só sítio.
 * Cada um diz de onde vem. "22/12" = medido nas passagens de 22/12/2026.
 */
const S = 1000;
const MIN = 60 * S;
const H = 60 * MIN;

module.exports = {
  S,
  MIN,
  H,

  // ── GPS (TML) ──
  PONTO_FRESCO: 100 * S, // 22/12: ponto novo de cada comboio de 20 em 20 a 75 s
  PONTO_DUVIDA: 75 * S, // parado depois de tanto tempo sem pontos: só se acredita no 2.º
  PONTO_BURACO: 110 * S, // mais do que isto: não se sabe a que horas passou
  PONTO_ESQUECE: 15 * MIN,
  FORA_DA_LINHA_M: 500,
  MEXEU_M: 15, // menos é ruído do GPS
  SALTO_M: 300, // salto = longe E impossível (> 210 km/h, como na v1)
  SALTO_MPS: 58.3,
  REPETIDO: 5 * MIN, // a mesma passagem não conta duas vezes

  // ── Identificação ──
  MESMA_HORA: 2 * MIN, // hora do GPS contra a da IP
  VANTAGEM: 1 * MIN, // sobre o 2.º candidato
  DESMENTE: 3 * MIN,
  RECENTE: 10 * MIN,
  MUDOU_NUMERO: 40 * S, // faltou a uma atualização da frota inteira
  NO_SITIO_M: 2000, // ~2 min de viagem; entre comboios há pelo menos 10
  ORIGEM_ATRASO: 10 * MIN,
  HORARIO_BATE: 3 * MIN, // sem IP: que serviço do horário é este
  ADIANTADO: 8 * MIN, // v1: ninguém passa tão cedo, o número está errado
  HERDA: 3 * MIN, // sem IP: um número sumiu e outro apareceu logo a seguir…
  HERDA_M: 500, // … no mesmo sítio

  // ── IP ──
  IP_ATRASO_BASE: 150 * S, // até haver 20 medidas (22/12: p90 de 152 s)
  IP_AMOSTRAS: 20,
  AVISO_CALADA: 2 * MIN, // só para o /v2/status; nunca menos do que o costume + 30 s
  AVISO_COMBOIOS: 3,

  // ── Horas previstas do modelo ──
  SAI_DEPOIS: 20 * S, // 22/12: quem chega a horas sai ~20 s depois da hora
  SAI_ORIGEM: 45 * S, // 22/12: mediana de 43 s, 30 partidas
  PARAGEM: 55 * S, // sem medidas para a estação
  PARAGEM_MIN: 35 * S,

  // ── Relógio (desvio, em segundos) ──
  GPS_ERRO_S: 7, // este e os seguintes afinados com 7,5 h reais de 23/12
  CERTEZA0: 16, // s², logo a seguir a uma hora real
  INCERTEZA: 2, // s² por segundo sem horas reais
  DISCORDA_S: 30, // acima disto só com dois pontos seguidos
  ADIANTADO_MAX_S: 90,
  FOLGA_M: 80, // o GPS e o centro da estação não coincidem

  // ── Comboio parado ──
  PARADO: 20 * S, // sem se mexer, fora das estações
  SAIU_TARDE: 10 * S, // ainda na estação depois da hora de sair: vai sair agora
  RETIDO: 75 * S, // e a partir daqui está retido: o marcador espera
  RETIDO_ORIGEM: 25 * S, // na origem saímos por palpite: espera-se mais cedo

  // ── Marcador ──
  VMAX_MPS: 39, // 140 km/h
  MARCADOR_MPS: 40, // 144 km/h, o máximo que se mostra
  ACELERA_MPS2: 1.3, // é o que garante que não há solavancos
  TRAVA_MPS2: 1.3,
  RECUPERA_S: 12, // em quanto tempo desfaz a diferença para o modelo
  ABRANDA_MIN: 0.2, // parte da velocidade abaixo da qual não abranda
  REPOSICIONA_M: 2500, // atrás disto salta: é o único salto permitido
  RECUA_M: 1000, // parado na linha
  RECUA_ESTACAO_M: 300, // retido numa estação
  RECUA_ESPERA: 1 * MIN,
  RECUA_MPS: 30,
  A_CHEGAR_M: 300,

  // ── O que se mostra ──
  REAL: 3 * MIN, // r: 1
  REAL_PONTE: 8 * MIN,
  DESVIO_MOSTRA_S: 60, // a partir daqui, se durar, o desvio soma ao atraso
  DESVIO_ESCONDE_S: 30, // e abaixo disto deixa de somar
  DESVIO_DURA: 60 * S, // mais do que o intervalo entre dois pontos do GPS
  LISTA_ANTES: 5 * MIN,
  LISTA_DEPOIS: 120 * MIN,
  PERTURBACAO: 5 * MIN, // tempos da v1
  SAI_DA_LISTA: 15 * MIN,
  SEM_INFO: 60 * MIN, // já partiu e ninguém sabe dele: "Sem informação", não suprimido
  PROTEGE: 15 * MIN, // o GPS viu-o andar há pouco
  PARADO_FIM: 60 * MIN, // depois da janela: parado há tanto tempo já não é viagem
  ANDA_MPS: 1.4,
  VOLTOU_M: 50,
  PONTE_SEM_GPS: 7 * MIN,
  PONTE: ["campolide", "pragal"],
  SEM_FONTES: 5 * MIN, // as duas caladas: 503

  // ── Pedidos à IP ──
  VERIFICA_ANTES: [120 * MIN, 60 * MIN, 20 * MIN, 5 * MIN],
  // 22/12, 264 passagens: nenhuma chegada publicada antes de 17 s e nenhuma
  // partida antes de 72 s. Somam-se à margem de 15 a 20 s antes da hora prevista.
  PUBLICA_CHEGADA: 25 * S,
  PUBLICA_PARTIDA: 65 * S,
  // Com o GPS a vê-lo: 23/12, 921 passagens, 1 em 10 chegadas publicada antes
  // de 37 s e 1 em 10 partidas antes de 86 s.
  CONFIRMA_CHEGADA: 40 * S,
  CONFIRMA_PARTIDA: 85 * S,
  CADA: 15 * S,
  CADA_CONFIRMA: 20 * S, // o GPS já viu, falta a hora da IP
  CADA_LENTO: 30 * S,
  CADA_SUPRIMIDO: 10 * MIN,
  CADA_SEM_DADOS: 2 * MIN, // suprimido só por falta de dados: pode ser engano
  CADA_ESCURO: 4 * S, // a IP está às escuras: o cliente só deixa passar um de cada vez
  // O NULL GUARD da v1: respostas sem dados (404 ou vazias) seguidas, e há quanto
  // tempo. Só para quem ainda não partiu. A IP também as dá a comboios que
  // existem (23/12: 72 × 404 em 7 h, todos passaram), por isso contam os dois.
  NAO_EXISTE: { vezes: 5, durante: 4 * MIN },
  NAO_EXISTE_QUADRO: { vezes: 2, durante: 1 * MIN }, // também falta no quadro da estação
  ESPERA_FIM: 5 * MIN, // no terminal, espera-se pela hora da IP
};
