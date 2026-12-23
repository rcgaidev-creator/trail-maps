import { SAVED_CACHE, countTiles, fillTemplate, tileKey, tilesForBounds } from './tiles.js';

export const MAX_TILES = 3000;
const CONCURRENCY = 2;
const AREAS_KEY = 'trail-maps:saved-areas';

export function zoomRange(currentZoom, layerMaxZoom = 17) {
  const minZ = Math.min(Math.floor(currentZoom), layerMaxZoom);
  const maxZ = Math.min(layerMaxZoom, Math.max(minZ + 1, 15));
  return { minZ, maxZ };
}

export function planDownload(bounds, currentZoom, templates) {
  const { minZ, maxZ } = zoomRange(currentZoom);
  const perLayer = countTiles(bounds, minZ, maxZ);
  return { minZ, maxZ, total: perLayer * templates.length };
}

/** Download tiles into the saved cache. onProgress(done, failed, total). Returns {done, failed}. */
export async function downloadArea(bounds, minZ, maxZ, templates, onProgress, signal) {
  const tiles = tilesForBounds(bounds, minZ, maxZ);
  const urls = templates.flatMap((t) => tiles.map((tile) => fillTemplate(t, tile)));
  if (urls.length > MAX_TILES) throw new Error(`Too many tiles (${urls.length}).`);
  const cache = await caches.open(SAVED_CACHE);
  let next = 0;
  let done = 0;
  let failed = 0;

  async function worker() {
    while (next < urls.length && !signal?.aborted) {
      const url = urls[next++];
      const key = tileKey(url);
      try {
        if (!(await cache.match(key))) {
          const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
          if (!res.ok) throw new Error(res.status);
          await cache.put(key, res);
          await new Promise((r) => setTimeout(r, 50));
        }
        done++;
      } catch {
        if (signal?.aborted) break;
        failed++;
      }
      onProgress(done, failed, urls.length);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (done) {
    const areas = getSavedAreas();
    areas.push({ ...bounds, minZ, maxZ, savedAt: Date.now() });
    localStorage.setItem(AREAS_KEY, JSON.stringify(areas));
  }
  return { done, failed };
}

export function getSavedAreas() {
  try {
    return JSON.parse(localStorage.getItem(AREAS_KEY)) || [];
  } catch {
    return [];
  }
}

export async function clearSavedAreas() {
  await caches.delete(SAVED_CACHE);
  localStorage.removeItem(AREAS_KEY);
}

export async function storageSummary() {
  let tiles = 0;
  if (await caches.has(SAVED_CACHE)) {
    tiles = (await (await caches.open(SAVED_CACHE)).keys()).length;
  }
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  return { tiles, usage: est?.usage ?? null, quota: est?.quota ?? null };
}
