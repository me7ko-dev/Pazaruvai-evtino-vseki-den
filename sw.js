// Приложението работи и без интернет с последните заредени цени.
const CACHE = 'pazar-v2';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon.svg'];

// При обновяване пренасяме само цените, не стария HTML или JavaScript.
async function installShell() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL.map((asset) => new Request(asset, { cache: 'reload' })));
  const names = await caches.keys();
  if (names.includes('pazar-v1')) {
    const previous = await caches.open('pazar-v1');
    const dataBase = new URL('data/', self.registration.scope);
    for (const request of await previous.keys()) {
      const url = new URL(request.url);
      if (url.origin !== dataBase.origin || !url.pathname.startsWith(dataBase.pathname)) continue;
      const key = url.pathname.slice(dataBase.pathname.length);
      if (key !== 'meta.json' && !/^c\/[^/]+\.json$/.test(key)) continue;
      const response = await previous.match(request);
      if (response?.ok && !(await cache.match(request))) await cache.put(request, response);
    }
  }
  await self.skipWaiting();
}

self.addEventListener('install', (e) => {
  e.waitUntil(installShell());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => /^pazar-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Първо мрежата (за да са цените свежи), при липса на интернет – кешът.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true }))),
  );
});

