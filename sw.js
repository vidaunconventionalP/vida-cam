// Vida Cam service worker: opens the app with no signal, and uploads saved photos in the background
// (Android) as soon as the phone is back online, even if the app is closed.
const CACHE = 'vida-cam-v2';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const API = 'https://script.google.com/macros/s/AKfycbxRXTSPlCIocOAlALSiv9TdYprFE08I5hF9dcWR78ETfFYkBy2d_bwqqgYhwvCHksPT7w/exec';

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('./index.html'))));
});

self.addEventListener('sync', e => { if (e.tag === 'vc-upload') e.waitUntil(drain()); });

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('vidacam', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('q', {keyPath: 'key'});
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function all(d) { return new Promise(res => { const r = d.transaction('q').objectStore('q').getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => res([]); }); }
function put(d, v) { return new Promise(res => { const t = d.transaction('q', 'readwrite'); t.objectStore('q').put(v); t.oncomplete = () => res(); t.onerror = () => res(); }); }
function del(d, k) { return new Promise(res => { const t = d.transaction('q', 'readwrite'); t.objectStore('q').delete(k); t.oncomplete = () => res(); t.onerror = () => res(); }); }
async function post(fn, args) {
  const r = await fetch(API, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify({fn, args})});
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'Error');
  return j.r;
}
async function drain() {
  const wins = await self.clients.matchAll({type: 'window'});
  if (wins.some(w => w.visibilityState === 'visible')) { wins.forEach(w => w.postMessage('pump')); return; }
  const d = await db();
  const items = (await all(d)).filter(i => i.fn && !i.fail)
    .sort((a, b) => ((a.kind === 'finish') - (b.kind === 'finish')) || (a.t - b.t));
  for (const it of items) {
    const r = await post(it.fn, it.args); // throws on failure: the browser retries the sync later
    if (it.kind === 'finish' && r && r.ok === false) { it.fail = r; await put(d, it); continue; }
    await del(d, it.key);
  }
  wins.forEach(w => w.postMessage('synced'));
}
