/* StudyLens AI - Service Worker */
/* Pages: network first, cache when offline. Versioned assets: cache first. */

'use strict';

// Bump VERSION on every release, together with the ?v= numbers in index.html.
const VERSION = '13';
const CACHE_PREFIX = 'studylens-';
const CACHE_NAME = CACHE_PREFIX + 'v' + VERSION;
const PRECACHE_URLS = [
  './',
  './index.html',
  ...[
    './styles.css',
    './src/nlp.js',
    './src/ml-classifier.js',
    './src/sm2.js',
    './src/exam-sim.js',
    './src/export.js',
    './src/storage.js',
    './src/presets.js',
    './src/quiz.js',
    './app.js',
  ].map((path) => path + '?v=' + VERSION),
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Skip the HTTP cache so a release never stores an older file.
      cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Cache storage is shared by every app on this origin. Only old StudyLens
  // caches are removed.
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      const fromNetwork = () =>
        fetch(request).then((response) => {
          if (response.ok) event.waitUntil(cache.put(request, response.clone()));
          return response;
        });
      if (request.mode === 'navigate') {
        return fromNetwork().catch(() =>
          cache.match(request, { ignoreSearch: true }).then((hit) => hit || cache.match('./index.html'))
        );
      }
      return cache.match(request).then((hit) => hit || fromNetwork());
    })
  );
});
