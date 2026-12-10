const CACHE_NAME = 'csl-training-v3';
const ASSETS = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first para HTML (para que siempre traiga la última versión si hay internet),
// cache-first para el resto (íconos, manifest).
self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Fix (bug real en producción: "No me deja entrar a la app" — el login
  // fallaba con "FetchEvent.respondWith received an error: TypeError: Load
  // failed"). Esto interceptaba TODAS las peticiones, incluidas las de otro
  // origen — el POST de login y cualquier llamada a la API de Supabase, que
  // vive en un dominio distinto al de la app. Ni cachearlas tiene sentido
  // (son llamadas de API con datos, no assets estáticos) ni es seguro
  // re-despacharlas desde acá: Safari/WebKit puede fallar al reenviar un
  // fetch cross-origin interceptado, sobre todo con body (como un login).
  // Se dejan pasar sin tocar — el navegador las maneja directo, igual que
  // si no hubiera service worker instalado para ellas.
  if(new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate' || req.destination === 'document') {
    event.respondWith(
      fetch(req).then((res) => {
        caches.open(CACHE_NAME).then((cache) => cache.put(req, res.clone()));
        return res;
      }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
