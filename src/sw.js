/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';
import { CacheExpiration } from 'workbox-expiration';
import { isTileUrl, tileKey, SAVED_CACHE, BROWSE_CACHE } from './tiles.js';

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Tiles viewed while browsing: roughly 200 MB at ~25 KB per tile.
const expiration = new CacheExpiration(BROWSE_CACHE, {
  maxEntries: 8000,
  maxAgeSeconds: 60 * 60 * 24 * 90,
  purgeOnQuotaError: true,
});
let putsSinceExpire = 0;

async function handleTile(request) {
  const key = tileKey(request.url);
  const saved = await caches.match(key, { cacheName: SAVED_CACHE });
  if (saved) return saved;

  const cache = await caches.open(BROWSE_CACHE);
  const hit = await cache.match(key);
  if (hit) {
    expiration.updateTimestamp(key);
    return hit;
  }

  let response;
  try {
    response = await fetch(request.url, { mode: 'cors', credentials: 'omit' });
  } catch {
    // Offline, or the server does not allow CORS: let the browser load it normally (not cached).
    try {
      return await fetch(request);
    } catch {
      return Response.error();
    }
  }

  if (response.ok) {
    await cache.put(key, response.clone());
    await expiration.updateTimestamp(key);
    if (++putsSinceExpire >= 50) {
      putsSinceExpire = 0;
      expiration.expireEntries();
    }
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only map <img> tile loads. fetch() calls from the page (the "save area" download) pass through.
  if (request.method !== 'GET' || request.destination !== 'image' || !isTileUrl(request.url)) return;
  event.respondWith(handleTile(request));
});
