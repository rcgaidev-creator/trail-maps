import { SAVED_CACHE, SAVED_PREFIX, countTiles, fillTemplate, tileKey, tilesForBounds } from './tiles.js';

export const MAX_TILES = 3000;
const CONCURRENCY = 2;
const AREAS_KEY = 'trail-maps:saved-areas';
const KEEP_KEY = 'trail-maps:keep-days';
export const DEFAULT_KEEP_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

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

/** Each area gets its own cache so it can be deleted on its own. Older areas share SAVED_CACHE. */
const cacheOf = (area) => area.cache || SAVED_CACHE;

/** Download tiles into a new per-area cache. onProgress(done, failed, total). Returns {done, failed}. */
export async function downloadArea(bounds, minZ, maxZ, templates, onProgress, signal, label = '') {
  const tiles = tilesForBounds(bounds, minZ, maxZ);
  const urls = templates.flatMap((t) => tiles.map((tile) => fillTemplate(t, tile)));
  if (urls.length > MAX_TILES) throw new Error(`Too many tiles (${urls.length}).`);
  const id = Date.now().toString(36);
  const cacheName = `${SAVED_PREFIX}${id}`;
  const cache = await caches.open(cacheName);
  let next = 0;
  let done = 0;
  let failed = 0;

  async function worker() {
    while (next < urls.length && !signal?.aborted) {
      const url = urls[next++];
      const key = tileKey(url);
      try {
        const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
        if (!res.ok) throw new Error(res.status);
        await cache.put(key, res);
        await new Promise((r) => setTimeout(r, 50));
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
    areas.push({ ...bounds, minZ, maxZ, savedAt: Date.now(), id, cache: cacheName, label, tiles: done });
    saveAreas(areas);
  } else {
    await caches.delete(cacheName);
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

function saveAreas(areas) {
  if (areas.length) localStorage.setItem(AREAS_KEY, JSON.stringify(areas));
  else localStorage.removeItem(AREAS_KEY);
}

/** Delete one area (areas saved before per-area caches share one cache and are deleted together). */
export async function deleteArea(area) {
  const cache = cacheOf(area);
  await caches.delete(cache);
  saveAreas(getSavedAreas().filter((a) => cacheOf(a) !== cache));
}

export async function clearSavedAreas() {
  for (const name of await caches.keys()) {
    if (name === SAVED_CACHE || name.startsWith(SAVED_PREFIX)) await caches.delete(name);
  }
  localStorage.removeItem(AREAS_KEY);
}

/** Days to keep saved areas; 0 means keep until deleted by hand. */
export function getKeepDays() {
  const v = localStorage.getItem(KEEP_KEY);
  return v === null ? DEFAULT_KEEP_DAYS : Number(v);
}

export function setKeepDays(days) {
  localStorage.setItem(KEEP_KEY, String(days));
}

export function expiredAreas(areas, keepDays, now = Date.now()) {
  if (!keepDays) return [];
  return areas.filter((a) => now - a.savedAt > keepDays * DAY);
}

/** Delete saved areas older than the keep setting. Returns how many were removed. */
export async function pruneExpiredAreas() {
  const old = expiredAreas(getSavedAreas(), getKeepDays());
  for (const a of old) await deleteArea(a);
  return old.length;
}

export async function storageSummary() {
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  return { usage: est?.usage ?? null, quota: est?.quota ?? null };
}
