const CACHE_NAME = 'purple-china-journey-v6';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './assets/css/styles.css', './assets/js/app.js',
  './assets/img/favicon.svg', './assets/img/app-icon.png', './assets/img/kuromi-cutout.png',
  './data/complete_dataset_v6.json', './data/china_regions.json', './data/snack_choices_408.json'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).catch(() => null));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
});
