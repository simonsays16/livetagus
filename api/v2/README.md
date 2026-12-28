# LiveTagus API v2

Processo independente da v1 (`api/`). Nada aqui altera a v1.

> O motor calcula onde está cada comboio. A IP diz a que horas passou. O GPS confirma ou desmente.

## Correr

```
cd api/v2
npm install
npm test
node index.js          # responde o motor atual; o novo corre ao lado
node index.js novo     # responde o núcleo novo; o atual corre ao lado
```

Cada linha dos logs começa pelo dia e pela hora de Lisboa: `[24/12 01:25:03] [IP] …`.

Lê `api/v2/.env` e depois `api/.env` (o `AZ_KV_LINK` já lá está). Opções em `.env.example`. Porta: `V2_PORT` (3001); o segredo `PORT` é da v1.

Segredos: `API-KEY`, `API-LOCATION`, `API-CIRC-BASE`, `API-CIRC-TRAIN`, `API-CIRC-STOP`, `API-CIRC-PRIM-KEY`, `API-CIRC-SEC-KEY`, `API-CIRC-ACTIVE` (`PRIM` ou `SEC`). Só a `API-KEY` é obrigatória: sem IP arranca só com o GPS.

## Dois motores, até à fase 5

Um responde e pede à IP; o outro ouve as mesmas respostas, sem pedidos a mais.

- `/v2/info-delay` compara os dois, comboio a comboio (secção "Os dois motores").
- `/v2/fertagus/vehicle-positions?motor=novo` (ou `atual`) mostra as posições do outro.
- `node tools/repetir.js 2026-12-23 17:00 20:00` repete uma gravação nos dois e mede-os.

O novo só passa a responder por omissão quando ganhar em 3 dias úteis e um fim de semana.

## Núcleo novo (`src/nucleo`)

| Ficheiro | Única função |
|---|---|
| `limites.js` | Todos os limites de tempo e distância, cada um com a medição que o justifica |
| `gps.js` | O que cada veículo do GPS fez: onde está, se parou, quando entrou e saiu das estações |
| `identificar.js` | Que veículo é que comboio |
| `comboio.js` | Horas por estação, com a origem de cada uma, e a regra do atraso |
| `relogio.js` | Um desvio em segundos por comboio |
| `marcador.js` | O ponto no mapa |
| `excecoes.js` | Perturbação, sai da lista, sem informação |
| `vigia.js` | Quando voltar a perguntar à IP |
| `memoria.js` | O que se guarda para um reinício (`state/nucleo.json`) |
| `motor.js` | A ordem por que tudo isto corre |

Regras que não se quebram:

- Ler nunca altera o estado do motor.
- Não há modos globais: cada comboio usa a prova que houver dele.
- Com as mesmas entradas e a mesma hora, o resultado é sempre o mesmo.

### Posição

Posição = modelo no instante (agora − desvio).

1. **Cadeia de horas:** reais onde as há; daí para a frente, `src/schedule/tempos.js` diz quanto se demora mesmo em cada troço e em cada paragem.
2. **Curva do troço:** entre duas estações, `src/schedule/curvas.js` diz que parte do caminho já fez a cada parte do tempo, medida com o GPS.
3. **Desvio:** cada ponto do GPS mexe nele, tanto mais quanto mais tempo passou desde a última hora real. Uma diferença acima de 30 s só conta com dois pontos seguidos.
4. **Marcador:** acelera e trava como um comboio (1,3 m/s² no máximo) até bater certo, e trava a tempo da estação seguinte. Só salta se ficar mais de 2,5 km para trás.
5. **Parado na linha:** 20 s sem se mexer no GPS param o relógio. Se o marcador estiver mais de 1 km à frente, recua devagar ao fim de 1 min.
6. **Origem:** sai à hora provável se o GPS o viu lá; se afinal ficou, volta.
7. **Ponte 25 de Abril:** o modelo atravessa sozinho. Um GPS que não se mexe na ponte não prova que parou.

### O que é um ponto novo do GPS

A TML atualiza a frota toda de uma vez, de 30 em 30 a 45 s, com pontos que já têm uns 23 s (23/12). Entre atualizações repete os mesmos pontos com a hora de agora. Coordenadas exatamente iguais não são "parado", são "sem novidade": `src/gps/repetidos.js` deixa-lhes a hora a que se viram primeiro.

Às vezes volta a publicar um ponto de há minutos com hora nova, já o comboio vai quilómetros à frente (17 vezes em 9 h). Esses deitam-se fora.

Um comboio pode mudar de número a meio da viagem: se o antigo deixa de aparecer, o novo fica com o lugar.

### Tempos aprendidos

O horário falha sempre nos mesmos troços. Usa-se a mediana dos últimos 15 comboios que passaram em cada um: erra 7 s, contra 17 s do horário. Conta logo no próprio dia. As curvas refazem-se todas as noites com os últimos 30 dias (`state/percursos`). Até haver medidas valem `data/tempos-base.json` e `data/curvas-base.json` (23/12/2026), feitos com `node tools/base-de-tempos.js`. Em dias de obras, `data/tempos-manuais.json` manda: `{ "r|lisboa|coina": 400 }`.

O atraso continua a ser contra o horário.

## Estações (`src/estacoes`)

O StopCall dá as **próximas 24 h** de uma estação, não um dia de serviço, e não tem o estado "Realizado". Pedem-se só as três onde os comboios terminam (Roma-Areeiro, Coina, Setúbal), de 10 em 10 min: 432 pedidos por dia. Com 404 ou erro fica o quadro anterior e tenta-se ao fim de 3 s, 30 s, 1, 2 e 5 min. Passados 25 min sem resposta, o quadro deixa de contar.

| O quadro da estação final diz | O que se faz |
|---|---|
| A hora de partida já passou e o comboio ainda lá está | Anda na linha: pergunta-se já por ele e não sai da lista antes dos 60 min |
| Já devia ter chegado e saiu do quadro (2 seguidos), o TrainCall responde e o GPS não o vê | **Realizado** |
| Falta, ou vem suprimido | O TrainCall decide. Se ainda não partiu e der 404 ou vazio, basta 1 min em vez de 4 |
| Está lá e não está no nosso horário | Extra |

- **Hoje e amanhã têm os mesmos números.** Um comboio só é o mesmo se baterem o número e o `runDate`, que é o dia civil da partida na origem.
- `quadros.js` pede e guarda; `ligar.js` conclui, para os dois motores; `finais.js` guarda como acabou cada comboio (`state/finais.json`), para um reinício não dar um suprimido como Realizado.
- **`/v2/fertagus/stop/:id`**: `deps[].l` é a linha; `l` é `{ comboio: linha }` de todos os que hoje ainda lá vão passar; `prox` (só nas três) é o dia de serviço seguinte, à parte: `{ sd, deps: [{ id, dir, e, hp, l }] }`. Nas outras estações a linha vem do TrainCall.
- **`feed` e `trip`**: `st[].l` nos comboios em viagem. Nos programados, `l` é um texto com a linha em cada estação, de Setúbal para Roma-Areeiro: `",,,,,1,2,2,1,1,3,3,2,3"`.
- `/v2/status`: `estacoes` (idade de cada quadro) e `aAndar`.
- `node tools/testar-ip.js 9417236` faz um pedido a uma estação e mostra o que veio.

O `service-date` deixou de existir.

## Regras do atraso

- **Atraso:** a partida real manda. A chegada só conta se o baixar; no terminal conta sempre. Nunca é negativo.
- **Boarding:** sai em `vehicle-positions`: `vs: 1` e `s` = estação. É quase sempre previsão: a IP confirma-o em mediana 93 s depois e a paragem dura 63 s.
- **Atraso a subir:** se já devia ter partido e há prova de que não partiu, ou se o desvio passar de 1 min durante 1 min.
- **Vale o primeiro a saber (IP ou GPS).** Assim que um deles mostra que o comboio saiu de uma estação, ela conta como passada, mesmo sem hora e com o outro calado. A hora do GPS é provisória: a da IP substitui-a.
- **Perturbação:** 5 min depois da partida prevista sem nada de novo; na ponte, 7 min sem GPS e já passada a hora de chegar. **Sai da lista:** 15 min (60 se ainda estiver no quadro da estação final). **Sem informação:** 60 min sem notícias; volta se houver uma passagem nova ou se o GPS o vir andar.
- **Suprimido:** a IP di-lo, ou o NULL GUARD (ver abaixo). Estar 60 min sem progredir já não chega: a 27/12 a IP deixou de registar passagens entre Pinhal Novo e Setúbal e o 14249, que ia à tabela, ficou suprimido por engano.
- **O GPS vê-o parado na linha:** fica em perturbação, por mais tempo que passe.
- **Real ou estimada:** `r: 1` = GPS deste comboio nos últimos 3 min (8 min na ponte).
- **Uma fonte calada** só dá aviso em `/v2/status`. Com as duas caladas segue-se o modelo; ao fim de 5 min, 503.
- **Desconto** (`DELAY_DISCOUNT_S`): 0 por omissão.

### NULL GUARD

"Sem dados" é um 404 ou uma resposta vazia. Contam-se as seguidas; uma resposta boa põe a conta a zero.

| O comboio | O que se faz |
|---|---|
| Ainda não partiu | Suprimido com 5 respostas em 4 min (2 em 1 min se também faltar no quadro), se a IP estiver a responder a outros e o GPS não o vir |
| Já partiu | Congela: ficam as horas que havia e segue-se com o GPS e o modelo |
| Já partiu, sem GPS, e fora da lista há 15 min de atraso | Suprimido |
| Extra só declarado no `changes.json` | Suprimido (sai da API) só 4 min depois da hora de partida |

Um suprimido por falta de dados volta a ser perguntado de 2 em 2 min, e volta logo se o GPS o vir a fazer a viagem. Um suprimido pela IP pergunta-se de 10 em 10 min, até 2 h depois da hora de chegada.

O motor atual (`src/engine`, `src/gps/observer.js`, `matcher.js`, `jump-guard.js`) sai na fase 5.

## Gravações

`state/gravacoes/AAAA-MM-DD.jsonl`: tudo o que a IP e a TML disseram, só quando muda (uns 10 MB por dia no máximo, 14 dias). Sem URLs nem chaves. `GRAVAR=0` desliga.

## Pedidos

- **Sem cache:** levam `no-cache`. Se mesmo assim vier uma resposta de cache, os seguintes levam um `?_=` único. Ver `deCache` em `/v2/status`.
- **`trainTimeTable` vazia, um comboio só:** pergunta-se outra vez daí a 1,5 s, até 3 vezes (`vazias` em `/v2/status`).
- **IP às escuras:** 9 em cada 10 respostas vazias são a IP inteira a falhar, de segundos a 6 min. Ao segundo comboio seguido sem dados só passa um pedido de 4 em 4 s até ela voltar (`apagoes`). Nesse tempo um 404 não conta e ninguém sai da lista.
- **Com o GPS a ver o comboio** pergunta-se mais tarde: 40 s depois de uma chegada, 85 s depois de uma partida.
- **IP:** no máximo 19 000 por dia, só perto de uma passagem prevista; estações, de 10 em 10 min. **TML:** de 3 em 3 s.

## `/v2/info-delay` (provisório)

Quanto demora cada fonte a informar, face à hora real da IP, e a comparação dos dois motores. Sem chave. Em produção só existe com `INFO_DELAY=1`. No browser abre uma página; `?formato=json` dá os dados; `?dia=`, `?dias=` e `?tipo=chegada|partida` filtram.

Para retirar: apagar `src/extra/info-delay.js` e `.html`, as partes dele em `test/5-fontes.test.js`, e as linhas `[INFO-DELAY]` do `src/app.js`.

## Falta

Rotas de gestão da v1 (os avisos continuam a editar-se na v1, e a v2 lê o mesmo ficheiro) e passagem a produção: fase 7.

## No servidor, em testes, ao lado da v1

A v1 continua a servir os utilizadores. A v2 corre noutro processo, grava tudo e responde em `/v2/`.

```
cd <pasta da API>/v2
npm ci --omit=dev
pm2 start servidor/ecosystem.config.js && pm2 save
```

Depois, `servidor/nginx-v2.conf` para dentro do `server { }` da API, `sudo nginx -t` e `sudo systemctl reload nginx`.

- **Quem vê a v2:** a beta e quem abrir `/v2/…` à mão. Os pedidos com origem em `livetagus.pt` vão sempre para a v1, porque o mini-mapa da página inicial usa `/v2/fertagus/vehicle-positions`.
- **O que grava** fica em `~/livetagus-v2-state`, fora de `api/`: se o pm2 vigiar essa pasta, cada escrita reiniciava a v1.
- **Memória:** uns 155 MB com os dois motores. O pm2 reinicia-a aos 300 MB.
- **Uma só v2 a pedir à IP.** Com esta ligada, no PC só com `IP_ENABLED=0`.
- **Desligar:** `pm2 stop livetagus-v2`. A v1 não dá por isso. Para o `/v2/` voltar à v1, tira-se o bloco do Nginx.
- `data/changes.json` é uma cópia do da v1 e só se lê ao arrancar: `pm2 restart livetagus-v2`.
