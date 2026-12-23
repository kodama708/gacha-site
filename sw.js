// 電波がなくても開けるようにするファイル。つながるときは新しい画面を、だめなら前回の画面を使う
const C = 'gacha-v1', SHELL = ['./', 'index.html', 'style.css', 'app.js', 'icon-180.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(SHELL))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('gacha-') && x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), own = u.origin === location.origin, font = /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (e.request.method !== 'GET' || !(own || font)) return; // 控えの通信（GitHub）には触らない
  e.respondWith((async () => {
    const c = await caches.open(C), old = await c.match(e.request, { ignoreSearch: own });
    if (font && old) return old;
    const net = fetch(e.request, own ? { cache: 'no-cache' } : {}).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!old) return net; net.catch(() => {});
    return Promise.race([net.then(r => r.ok ? r : old), new Promise(ok => setTimeout(ok, 2500, old))]).catch(() => old);
  })());
});
