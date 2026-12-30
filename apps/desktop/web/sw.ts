/// <reference lib="webworker" />
const worker = self as unknown as ServiceWorkerGlobalScope;
const cacheName = 'odm-web-static-v1';
worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('odm-web-static-') && name !== cacheName) await caches.delete(name);
      await worker.clients.claim();
    })()
  )
);
worker.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Do not cache HTML. A cold offline launch must never show an old
  // conversation, an unverified pairing form or a browser error page.
  if (request.mode === 'navigate' && url.origin === worker.location.origin && url.pathname === '/web/') {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
              '<title>OpenDeskMate offline</title><main><h1>Cannot reach your PC</h1>' +
              '<p>Reconnect this device and keep OpenDeskMate running on the PC. Work already started can continue on the PC.</p>' +
              '<a href="/web/">Try again</a></main></html>',
            {
              status: 503,
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
              },
            }
          )
      )
    );
    return;
  }
  // Only immutable assets. No credentials, events, conversations, RPC results or downloads.
  if (url.origin !== worker.location.origin || !url.pathname.startsWith('/web/assets/') || url.search) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (
        response.ok &&
        response.type === 'basic' &&
        response.headers.get('Cache-Control')?.includes('immutable')
      ) {
        const keys = await cache.keys();
        if (keys.length >= 100) await cache.delete(keys[0]);
        await cache.put(request, response.clone());
      }
      return response;
    })()
  );
});
worker.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const clients = await worker.clients.matchAll({ type: 'window' });
      const found = clients.find((c) => new URL(c.url).pathname.startsWith('/web/'));
      if (!found) return worker.clients.openWindow('/web/#inbox');
      found.postMessage({ type: 'odm-open-inbox' });
      return found.focus();
    })()
  );
});
