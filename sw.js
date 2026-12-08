/*
 * sw.js — Burn-Rate Clock 서비스 워커
 *
 * • 앱 셸(HTML/CSS/JS/아이콘)은 캐시 우선 → 지하·비행기 모드에서도 열린다.
 * • 문서 요청은 네트워크 우선 → 새 버전이 있으면 바로 반영하고, 실패하면 캐시를 쓴다.
 * • 캐시 버전을 올리면 이전 캐시는 activate에서 지운다.
 */
const VERSION = 'brc-v2';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './docs.css',
  './app.js',
  './app-core.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './guide.html',
  './privacy.html',
  './terms.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 광고·분석 스크립트는 그대로 통과

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return response;
          })
          .catch(() => caches.match('./index.html'))
    )
  );
});
