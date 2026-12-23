// Tile math and cache helpers shared by the page and the service worker.

export const TILE_HOSTS = [
  'tile.opentopomap.org',
  'tile.openstreetmap.org',
  'tile.waymarkedtrails.org',
  'tile-cyclosm.openstreetmap.fr',
  'www.ign.es',
];

export const SAVED_CACHE = 'saved-tiles';
export const SAVED_PREFIX = 'saved-tiles:';
export const BROWSE_CACHE = 'tiles';

export function isTileUrl(url) {
  const { hostname } = new URL(url);
  return TILE_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
}

/** Strip the a./b./c. subdomain so each tile has a single cache key. */
export function tileKey(url) {
  return url.replace(/^https:\/\/[abc]\./, 'https://');
}

export function lon2x(lon, z) {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

export function lat2y(lat, z) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

function range(bounds, z) {
  const max = 2 ** z - 1;
  return {
    x0: Math.max(0, lon2x(bounds.west, z)),
    x1: Math.min(max, lon2x(bounds.east, z)),
    y0: Math.max(0, lat2y(bounds.north, z)),
    y1: Math.min(max, lat2y(bounds.south, z)),
  };
}

/** Tiles {x, y, z} covering bounds {north, south, east, west} for zooms minZ..maxZ. */
export function tilesForBounds(bounds, minZ, maxZ) {
  const tiles = [];
  for (let z = minZ; z <= maxZ; z++) {
    const { x0, x1, y0, y1 } = range(bounds, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push({ x, y, z });
  }
  return tiles;
}

export function countTiles(bounds, minZ, maxZ) {
  let n = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const { x0, x1, y0, y1 } = range(bounds, z);
    n += Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
  }
  return n;
}

export function fillTemplate(template, { x, y, z }) {
  return template.replace('{s}', 'a').replace('{z}', z).replace('{x}', x).replace('{y}', y);
}
