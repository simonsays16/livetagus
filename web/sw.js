// --- BEGIN VERSIONS ---
const GLOBAL_VERSION = "livetagus-v.rc6.31122026";
const ASSETS_VERSIONS = {
  "./index.html": "v.rc20.15122026",
  "./assets/js/pages/index.js": "v.rc1.31122026",
  "./assets/js/pages/index-home.js": "v.rc1.22062026",
  "./assets/js/pages/home-map.js": "v.rc7.31122026",
  "./assets/js/pages/index-ponte.js": "v.rc1.14122026",
  "./assets/img/ponte-faixa.webp": "v.rc2.14122026",
  "./app.html": "v.rc1.26122026",
  "./assets/js/app/app-alerts.js": "v.rc2.19122026",
  "./assets/js/app/app-config.js": "v.rc1.19122026",
  "./assets/js/app/app-occupancy.js": "v.rc4.10122026",
  "./assets/js/app/app-timefilter.js": "v.rc1.31122026",
  "./assets/js/shared/planear-searchbar.js": "v.rc1.31122026",
  "./assets/js/app/app-init.js": "v.rc1.31122026",
  "./assets/js/app/app-settings.js": "v.rc4.10122026",
  "./assets/js/app/app-trains.js": "v.rc1.23122026",
  "./assets/js/app/app-ui.js": "v.rc1.31122026",
  "./assets/js/shared/detalhes-comboio.js": "v.rc1.31122026",
  "./assets/js/shared/viagem.js": "v.rc1.31122026",
  "./assets/js/shared/api-v2.js": "v.rc4.31122026",
  "./assets/js/shared/avisos-linha.js": "v.rc2.19122026",
  "./assets/js/shared/lucide-icons.js": "v.rc1.25062026",
  "./sudoku.html": "v.rc1.26122026",
  "./assets/js/pages/sudoku.js": "v.rc1.31122026",
  "./assets/js/pages/sudoku-train.js": "v.rc1.31122026",
  "./horarios.html": "v.rc13.15122026",
  "./assets/js/pages/horarios.js": "v.rc1.31122026",
  "./assets/js/pages/horarios-pdf.js": "v.rc2.15122026",
  "./privacidade.html": "v.rc1.31122026",
  "./assets/js/pages/privacidade.js": "v.rc1.31122026",
  "./assets/js/shared/tabs.js": "v.rc1.24052026",
  "./assets/js/shared/train-scrollbar.js": "v.rc2.14122026",
  "./assets/css/output.css": "v.rc1.23102026",
  "./assets/css/swiss.css": "v.rc5.14122026",
  "./assets/fonts/fonts.css": "v.rc1.16122026",
  "./assets/fonts/inter-setas-v4.woff2": "v.rc1.14122026",
  "./assets/fonts/inter-normal-variavel-v20-latin.woff2": "v.rc1.30092026",
  "./assets/fonts/jetbrains-mono-normal-variavel-v24-latin.woff2":
    "v.rc1.30092026",
  "./assets/fonts/jetbrains-mono-normal-variavel-v24-horas.woff2":
    "v.rc1.16122026",
  "./assets/js/shared/menu.js": "v.rc1.31122026",
  "./assets/js/settings/definicoes.js": "v.rc1.31122026",
  "./assets/js/settings/arranque.js": "v.rc6.10122026",
  "./assets/js/shared/offline.js": "v.rc1.24052026",
  "./assets/img/icon.svg": "v.rc1.24052026",
  "./assets/img/logotransparente.svg": "v.rc1.24052026",
  "./assets/img/favicon-96x96.png": "v.rc1.24052026",
  "./assets/img/badge_coded_in_europe_portugal_margem_sul.svg":
    "v.rc1.24052026",
  "./assets/img/netlify-dark.svg": "v.rc1.24052026",
  "./assets/img/netlify-light.svg": "v.rc1.24052026",
  "./data/json/fertagus_sentido_lisboa.json": "v.rc4.23102026",
  "./data/json/fertagus_sentido_margem.json": "v.rc2.23102026",
  "./data/json/feriados.json": "v.rc3.23102026",
  "./mapa.html": "v.rc1.31122026",
  "./assets/js/map/turf-lite.js": "v.rc1.14122026",
  "./assets/js/map/mapa-config.js": "v.rc1.19122026",
  "./assets/js/map/mapa-geo.js": "v.rc1.14122026",
  "./assets/js/map/mapa-api.js": "v.rc1.14122026",
  "./assets/js/map/mapa-render.js": "v.rc2.31122026",
  "./assets/js/map/mapa-icones.js": "v.rc1.14122026",
  "./assets/js/map/mapa-tema.js": "v.rc1.31122026",
  "./assets/js/map/mapa-linha.js": "v.rc1.14122026",
  "./assets/js/map/mapa-selecao.js": "v.rc1.16122026",
  "./assets/js/map/mapa-live.js": "v.rc1.14122026",
  "./assets/js/map/mapa-details.js": "v.rc1.31122026",
  "./assets/js/map/mapa-station.js": "v.rc1.31122026",
  "./assets/js/map/mapa-share.js": "v.rc1.31122026",
  "./assets/js/map/mapa-alerts.js": "v.rc2.15122026",
  "./assets/js/map/mapa-info.js": "v.rc1.19122026",
  "./assets/js/map/mapa-search.js": "v.rc1.14122026",
  "./assets/js/map/mapa-perto.js": "v.rc1.31122026",
  "./assets/js/map/mapa-favoritos.js": "v.rc1.31122026",
  "./assets/js/map/mapa.js": "v.rc1.31122026",
  "./assets/js/map/mapa-3d.js": "v.rc1.26122026",
  "./assets/js/map/mapa-simulacao.js": "v.rc5.19122026",
  "./assets/js/shared/partidas.js": "v.rc1.31122026",
  "./data/geojson/fertagus_line.geojson": "v.rc1.14122026",
  "./data/json/stops_ft.json": "v.rc1.14122026",
  "./data/map/claro.json": "v.rc1.14122026",
  "./data/map/escuro.json": "v.rc1.14122026",
};
// --- END VERSIONS ---

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const newCache = await caches.open(GLOBAL_VERSION);

      // Encontra a cache antiga para podermos reaproveitar ficheiros
      const cacheNames = await caches.keys();
      const oldCacheName = cacheNames.find(
        (name) => name.startsWith("livetagus-") && name !== GLOBAL_VERSION,
      );
      const oldCache = oldCacheName ? await caches.open(oldCacheName) : null;

      // Obtém o dicionário de versões antigas (se existir)
      let oldVersions = {};
      if (oldCache) {
        const oldVersionsRes = await oldCache.match("/virtual-versions-dict");
        if (oldVersionsRes) oldVersions = await oldVersionsRes.json();
      }

      const filesToCache = Object.keys(ASSETS_VERSIONS);

      // Verifica cada ficheiro individualmente
      await Promise.all(
        filesToCache.map(async (url) => {
          const newVer = ASSETS_VERSIONS[url];
          const oldVer = oldVersions[url];

          if (oldCache && newVer === oldVer) {
            // Se a versão é igual, copia da cache antiga (poupa tráfego)
            const response = await oldCache.match(url);
            if (response) {
              return newCache.put(url, await semRedirecao(response));
            }
          }

          // Se a versão mudou ou não estava na cache, vai buscar à rede
          try {
            const req = new Request(url, { cache: "no-cache" }); // Força a ignorar a cache do browser
            const response = await fetch(req);
            if (response.ok)
              await newCache.put(url, await semRedirecao(response));
          } catch (err) {
            console.error(`[SW] Falha ao fazer cache de ${url}:`, err);
          }
        }),
      );

      // Guarda o novo dicionário de versões na cache para a próxima atualização
      const versionsResponse = new Response(JSON.stringify(ASSETS_VERSIONS), {
        headers: { "Content-Type": "application/json" },
      });
      await newCache.put("/virtual-versions-dict", versionsResponse);

      self.skipWaiting();
    })(),
  );
});

// O Netlify responde a /mapa.html com um 301 para /mapa, e a resposta que
// fica guardada vem marcada como "redirected". O Chrome não a aceita para
// abrir uma página (sem rede, o /mapa não abria). Guarda-se uma cópia limpa.
async function semRedirecao(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keyList) => {
        return Promise.all(
          keyList.map((key) => {
            if (key !== GLOBAL_VERSION && key.startsWith("livetagus-")) {
              return caches.delete(key);
            }
          }),
        );
      })
      .then(() => self.clients.claim()),
  );
});

// Ficheiros com a versão no nome
const CACHE_IMUTAVEIS = "lt-imutaveis";

function eImutavel(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/vendor/") ||
      /-v\d+-[\w-]+\.woff2$/.test(url.pathname))
  );
}

// "maplibre-gl@4.7.1.min.js" e "maplibre-gl@4.8.0.min.js" são a mesma
// família: ao guardar uma versão nova, a anterior sai.
function familia(pathname) {
  return pathname
    .replace(/@\d[\w.-]*?(?=\.(?:min\.)?(?:js|css)$)/, "@*")
    .replace(/-v\d+-/, "-v*-");
}

async function guardarImutavel(request, response) {
  const cache = await caches.open(CACHE_IMUTAVEIS);
  const fam = familia(new URL(request.url).pathname);
  for (const antigo of await cache.keys()) {
    const p = new URL(antigo.url).pathname;
    if (antigo.url !== request.url && familia(p) === fam)
      await cache.delete(antigo);
  }
  await cache.put(request, response);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Pelo nome do servidor e não pelo URL inteiro: com includes("api."), o
  // /assets/js/map/mapa-api.js também passava ao lado do service worker
  // (sempre da rede, e sem mapa offline).
  if (
    url.hostname.startsWith("api.") ||
    url.hostname.endsWith("openstreetmap.org") ||
    url.hostname.endsWith("openfreemap.org") ||
    // Vídeo: direto à rede (pedidos com Range; o Safari não os aceita
    // bem através do service worker)
    url.pathname.startsWith("/assets/video/")
  )
    return;

  if (url.origin === self.location.origin && url.searchParams.has("t")) {
    event.respondWith(
      fetch(event.request).catch(async (err) => {
        const guardado = await caches.match(event.request, {
          ignoreSearch: true,
        });
        if (guardado) return guardado;
        console.warn("[SW] Sem rede:", url.pathname, err.message);
        return Response.error();
      }),
    );
    return;
  }

  event.respondWith(
    caches
      .match(event.request)
      .then(async (response) => {
        if (response) return response;

        // Imutáveis: à primeira vez, da rede, e ficam guardados.
        if (event.request.method === "GET" && eImutavel(url)) {
          const res = await fetch(event.request);
          if (res.ok)
            event.waitUntil(guardarImutavel(event.request, res.clone()));
          return res;
        }

        if (
          event.request.mode === "navigate" &&
          !url.pathname.endsWith(".html")
        ) {
          const htmlMatch = await caches.match(url.pathname + ".html");
          if (htmlMatch) return htmlMatch;

          const indexMatch = await caches.match(url.pathname + "/index.html");
          if (indexMatch) return indexMatch;
        }

        // Sem rede e sem cópia: devolve um erro de rede normal. Antes devolvia
        // undefined ("Failed to convert value to 'Response'" na consola).
        return fetch(event.request).catch(async (err) => {
          console.warn("[SW] Sem rede:", url.pathname, err.message);
          if (event.request.mode === "navigate") {
            const app = await caches.match("./app.html");
            if (app) return app;
          }
          return Response.error();
        });
      })
      // os imutáveis, sem rede e sem cópia, também vêm parar aqui
      .catch(() => Response.error()),
  );
});
