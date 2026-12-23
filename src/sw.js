/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';
import { CacheExpiration } from 'workbox-expiration';
import { isTileUrl, tileKey, SAVED_CACHE, SAVED_PREFIX, BROWSE_CACHE } from './tiles.js';

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Tiles viewed while browsing are a short-lived cache: deleted when unused for 7 days,
// and at most ~2000 tiles (~50 MB at ~25 KB per tile). Saved offline areas are separate.
const expiration = new CacheExpiration(BROWSE_CACHE, {
  maxEntries: 2000,
  maxAgeSeconds: 60 * 60 * 24 * 7,
  purgeOnQuotaError: true,
});
let putsSinceExpire = 0;

// The service worker is restarted often, so this runs the clean-up regularly.
expiration.expireEntries().catch(() => {});
self.addEventListener('activate', (event) => event.waitUntil(expiration.expireEntries().catch(() => {})));

async function matchSaved(key) {
  for (const name of await caches.keys()) {
    if (name !== SAVED_CACHE && !name.startsWith(SAVED_PREFIX)) continue;
    const hit = await caches.match(key, { cacheName: name });
    if (hit) return hit;
  }
  return undefined;
}

async function handleTile(request) {
  const key = tileKey(request.url);
  const saved = await matchSaved(key);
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
