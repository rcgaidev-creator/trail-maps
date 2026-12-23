import 'leaflet/dist/leaflet.css';
import './style.css';
import L from 'leaflet';
import { registerSW } from 'virtual:pwa-register';
import { computeStats, formatDistance, formatDuration, parseGpx } from './gpx.js';
import { createProfile } from './profile.js';
import {
  MAX_TILES,
  clearSavedAreas,
  deleteArea,
  downloadArea,
  getKeepDays,
  getSavedAreas,
  planDownload,
  pruneExpiredAreas,
  setKeepDays,
  storageSummary,
} from './offline.js';

registerSW({ immediate: true });
navigator.storage?.persist?.();

const $ = (id) => document.getElementById(id);

// ---------- Map & layers ----------

const TOPO_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
const TRAILS_URL = 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ignWmts = (service, layer) =>
  `https://www.ign.es/wmts/${service}?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}` +
  '&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg';
const IGN_ATTR = '&copy; <a href="https://www.ign.es">Instituto Geográfico Nacional</a> (CC-BY 4.0)';

// offline: whether "Save visible area" may download this layer (OSM's tile policy forbids it).
const BASE_DEFS = [
  {
    name: 'OpenTopoMap',
    url: TOPO_URL,
    offline: true,
    options: {
      subdomains: 'abc',
      maxNativeZoom: 17,
      attribution: `${OSM_ATTR}, SRTM | Style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
    },
  },
  {
    name: 'IGN España – Topo (MTN)',
    url: ignWmts('mapa-raster', 'MTN'),
    offline: true,
    options: { minZoom: 6, maxNativeZoom: 17, attribution: IGN_ATTR },
  },
  {
    name: 'IGN España – Aerial (PNOA)',
    url: ignWmts('pnoa-ma', 'OI.OrthoimageCoverage'),
    offline: true,
    options: { minZoom: 6, maxNativeZoom: 18, attribution: `PNOA ${IGN_ATTR}` },
  },
  {
    name: 'CyclOSM',
    url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
    offline: true,
    options: {
      subdomains: 'abc',
      maxNativeZoom: 18,
      attribution: `${OSM_ATTR} | Style: <a href="https://www.cyclosm.org">CyclOSM</a>, hosted by OSM France`,
    },
  },
  {
    name: 'OpenStreetMap',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    offline: false,
    options: { attribution: OSM_ATTR },
  },
];
for (const d of BASE_DEFS) d.layer = L.tileLayer(d.url, { maxZoom: 18, ...d.options });

const trails = L.tileLayer(TRAILS_URL, {
  maxNativeZoom: 17,
  maxZoom: 18,
  opacity: 0.8,
  attribution: 'Trails: &copy; <a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>',
});
const savedAreasLayer = L.layerGroup();

const VIEW_KEY = 'trail-maps:view';
const LAYERS_KEY = 'trail-maps:layers';
const savedView = (() => {
  try {
    return JSON.parse(localStorage.getItem(VIEW_KEY));
  } catch {
    return null;
  }
})();
const savedLayers = (() => {
  try {
    return JSON.parse(localStorage.getItem(LAYERS_KEY)) || {};
  } catch {
    return {};
  }
})();

const map = L.map('map', {
  zoomControl: false,
  center: savedView?.center || [42.6, 0.6],
  zoom: savedView?.zoom ?? 7,
  maxZoom: 18,
});
L.control.zoom({ position: 'topleft' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

const baseLayers = Object.fromEntries(BASE_DEFS.map((d) => [d.name, d.layer]));
(BASE_DEFS.find((d) => d.name === savedLayers.base) || BASE_DEFS[0]).layer.addTo(map);
if (savedLayers.trails !== false) trails.addTo(map);
L.control
  .layers(baseLayers, { 'Hiking trails': trails, 'Saved offline areas': savedAreasLayer }, { position: 'topright' })
  .addTo(map);

function currentBase() {
  return BASE_DEFS.find((d) => map.hasLayer(d.layer)) || BASE_DEFS[0];
}

function persistLayers() {
  localStorage.setItem(LAYERS_KEY, JSON.stringify({ base: currentBase().name, trails: map.hasLayer(trails) }));
}
map.on('baselayerchange overlayadd overlayremove', persistLayers);
map.on('moveend', () => {
  const c = map.getCenter();
  localStorage.setItem(VIEW_KEY, JSON.stringify({ center: [c.lat, c.lng], zoom: map.getZoom() }));
});

// ---------- Toast ----------

let toastTimer;
function toast(msg, ms = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

// ---------- GPX track ----------

const trackLayer = L.featureGroup().addTo(map);
const hoverMarker = L.circleMarker([0, 0], {
  radius: 7,
  color: '#fff',
  weight: 3,
  fillColor: '#222',
  fillOpacity: 1,
});
let currentProfile = [];

const sheet = $('track-sheet');
const profile = createProfile($('profile'), (i) => {
  const p = currentProfile[i];
  if (!p) return;
  hoverMarker.setLatLng([p.lat, p.lon]).addTo(map);
  if (!map.getBounds().contains(hoverMarker.getLatLng())) map.panTo(hoverMarker.getLatLng());
});

function updateSheetHeight() {
  document.documentElement.style.setProperty('--sheet-h', sheet.hidden ? '0px' : `${sheet.offsetHeight}px`);
}
new ResizeObserver(updateSheetHeight).observe(sheet);

function renderStats(stats) {
  const rows = [['Distance', formatDistance(stats.distance)]];
  if (stats.gain !== null) {
    rows.push(['Ascent', `${Math.round(stats.gain)} m`], ['Descent', `${Math.round(stats.loss)} m`]);
    rows.push(['Max elev.', `${Math.round(stats.maxEle)} m`], ['Min elev.', `${Math.round(stats.minEle)} m`]);
  }
  if (stats.duration !== null) {
    rows.push(['Duration', formatDuration(stats.duration)], ['Moving', formatDuration(stats.movingTime)]);
  }
  const dl = $('stats');
  dl.replaceChildren(
    ...rows.map(([k, v]) => {
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      div.append(dt, dd);
      return div;
    }),
  );
}

function showGpx(gpx, fileName) {
  trackLayer.clearLayers();
  hoverMarker.remove();

  for (const seg of gpx.segments) {
    const latlngs = seg.map((p) => [p.lat, p.lon]);
    L.polyline(latlngs, { color: '#fff', weight: 7, opacity: 0.9, interactive: false }).addTo(trackLayer);
    L.polyline(latlngs, { color: '#e64a19', weight: 4, opacity: 1, interactive: false }).addTo(trackLayer);
  }
  const first = gpx.segments[0]?.[0];
  const lastSeg = gpx.segments[gpx.segments.length - 1];
  const last = lastSeg?.[lastSeg.length - 1];
  const endpoint = (p, color, label) =>
    L.circleMarker([p.lat, p.lon], { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
      .bindTooltip(label)
      .addTo(trackLayer);
  if (first) endpoint(first, '#2e7d32', 'Start');
  if (last && last !== first) endpoint(last, '#c62828', 'Finish');

  for (const w of gpx.waypoints) {
    const m = L.circleMarker([w.lat, w.lon], {
      radius: 6,
      color: '#fff',
      weight: 2,
      fillColor: '#6a1b9a',
      fillOpacity: 1,
    }).addTo(trackLayer);
    const label = [w.name, w.ele !== null ? `${Math.round(w.ele)} m` : ''].filter(Boolean).join(' · ');
    if (label) m.bindPopup(label);
  }

  $('track-name').textContent = gpx.name || fileName.replace(/\.gpx$/i, '');
  if (gpx.segments.length) {
    const stats = computeStats(gpx.segments);
    currentProfile = stats.profile;
    renderStats(stats);
    $('profile').hidden = false;
  } else {
    currentProfile = [];
    $('stats').replaceChildren();
    $('profile').hidden = true;
  }
  sheet.hidden = false;
  sheet.classList.remove('collapsed');
  updateSheetHeight();
  if (currentProfile.length) profile.setData(currentProfile);
  map.fitBounds(trackLayer.getBounds(), {
    paddingTopLeft: [30, 30],
    paddingBottomRight: [70, sheet.offsetHeight + 30],
    maxZoom: 16,
  });
}

async function loadFile(file) {
  if (!file) return;
  try {
    showGpx(parseGpx(await file.text()), file.name);
  } catch (err) {
    toast(`Could not open ${file.name}: ${err.message}`);
  }
}

$('gpx-input').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = '';
});

$('track-close').addEventListener('click', () => {
  trackLayer.clearLayers();
  hoverMarker.remove();
  currentProfile = [];
  sheet.hidden = true;
  updateSheetHeight();
});
$('sheet-toggle').addEventListener('click', () => {
  sheet.classList.toggle('collapsed');
  updateSheetHeight();
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  $('drop-overlay').hidden = false;
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('drop-overlay').hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('drop-overlay').hidden = true;
  loadFile(e.dataTransfer.files[0]);
});

// ---------- Geolocation ----------

const locateBtn = $('locate-btn');
const posMarker = L.circleMarker([0, 0], {
  radius: 8,
  color: '#fff',
  weight: 3,
  fillColor: '#1a73e8',
  fillOpacity: 1,
});
const accCircle = L.circle([0, 0], { radius: 1, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false });
let watchId = null;
let following = false;
let lastPos = null;

function updateLocateBtn() {
  locateBtn.classList.toggle('active', watchId !== null);
  locateBtn.classList.toggle('following', following);
  locateBtn.title = watchId === null ? 'Show my location' : following ? 'Stop location' : 'Follow my location';
}

function stopLocating() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  following = false;
  lastPos = null;
  posMarker.remove();
  accCircle.remove();
  updateLocateBtn();
}

function startLocating() {
  if (!('geolocation' in navigator)) {
    toast('Geolocation is not available on this device.');
    return;
  }
  following = true;
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      const isFirst = !lastPos;
      lastPos = ll;
      posMarker.setLatLng(ll).addTo(map);
      accCircle.setLatLng(ll).setRadius(pos.coords.accuracy).addTo(map);
      posMarker.bringToFront();
      if (isFirst) map.setView(ll, Math.max(map.getZoom(), 15));
      else if (following) map.panTo(ll);
    },
    (err) => {
      toast(err.code === 1 ? 'Location permission denied.' : `Location error: ${err.message}`);
      if (err.code === 1) stopLocating();
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
  );
  toast('Finding your location…', 2000);
  updateLocateBtn();
}

locateBtn.addEventListener('click', () => {
  if (watchId === null) startLocating();
  else if (!following) {
    following = true;
    if (lastPos) map.setView(lastPos, Math.max(map.getZoom(), 15));
  } else stopLocating();
  updateLocateBtn();
});
map.on('dragstart', () => {
  if (following) {
    following = false;
    updateLocateBtn();
  }
});

// ---------- Offline areas ----------

const dlg = $('offline-dialog');
let abortCtrl = null;

function boundsObj() {
  const b = map.getBounds();
  return { north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() };
}

/** Base layer used for saved areas: the visible one, unless its tile policy forbids offline use. */
function offlineBase() {
  const base = currentBase();
  return base.offline ? base : BASE_DEFS[0];
}

function selectedTemplates() {
  const base = offlineBase().url;
  return $('offline-trails').checked ? [base, TRAILS_URL] : [base];
}

function drawSavedAreas() {
  savedAreasLayer.clearLayers();
  for (const a of getSavedAreas()) {
    L.rectangle(
      [
        [a.south, a.west],
        [a.north, a.east],
      ],
      { color: '#2f6b3a', weight: 2, dashArray: '6 4', fill: false, interactive: false },
    ).addTo(savedAreasLayer);
  }
}

function fmtMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

function renderAreaList() {
  const list = $('offline-areas');
  list.replaceChildren();
  const keep = getKeepDays();
  for (const a of getSavedAreas()) {
    const li = document.createElement('li');
    const text = document.createElement('span');
    const date = new Date(a.savedAt).toLocaleDateString();
    const left = keep ? Math.max(0, Math.ceil(keep - (Date.now() - a.savedAt) / 86400000)) : null;
    text.textContent = `${a.label || 'Area'} · ${date}${left !== null ? ` · ${left} day(s) left` : ''}`;
    const show = document.createElement('button');
    show.type = 'button';
    show.textContent = 'Show';
    show.style.color = '#2f6b3a';
    show.addEventListener('click', () => {
      dlg.close();
      savedAreasLayer.addTo(map);
      map.fitBounds([
        [a.south, a.west],
        [a.north, a.east],
      ]);
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      await deleteArea(a);
      drawSavedAreas();
      refreshOfflineDialog();
    });
    li.append(text, show, del);
    list.append(li);
  }
}

async function refreshOfflineDialog() {
  const plan = planDownload(boundsObj(), map.getZoom(), selectedTemplates());
  const tooMany = plan.total > MAX_TILES;
  const base = offlineBase();
  const note = base === currentBase() ? '' : ` (${currentBase().name} can't be saved offline, so ${base.name} is used.)`;
  $('offline-plan').textContent = tooMany
    ? `This area needs ${plan.total} tiles (zoom ${plan.minZ}–${plan.maxZ}). The limit is ${MAX_TILES}: zoom in to a smaller area.`
    : `Saves ${base.name}${$('offline-trails').checked ? ' and the trails overlay' : ''} for the visible area, zoom ${plan.minZ}–${plan.maxZ}: ${plan.total} tiles (≈${Math.max(1, Math.round((plan.total * 25) / 1024))} MB).${note}`;
  $('offline-save').disabled = tooMany || !!abortCtrl;
  $('offline-keep').value = String(getKeepDays());
  renderAreaList();
  const s = await storageSummary();
  $('offline-storage').textContent =
    `${getSavedAreas().length} saved area(s)` +
    (s.usage !== null ? ` · Storage used: ${fmtMB(s.usage)}${s.quota ? ` of ${fmtMB(s.quota)}` : ''}` : '');
}

$('offline-btn').addEventListener('click', () => {
  if (!abortCtrl) {
    $('offline-status').textContent = '';
    $('offline-progress').hidden = true;
  }
  refreshOfflineDialog();
  dlg.showModal();
});
$('offline-trails').addEventListener('change', refreshOfflineDialog);
$('offline-keep').addEventListener('change', async (e) => {
  setKeepDays(Number(e.target.value));
  const n = await pruneExpiredAreas();
  if (n) {
    drawSavedAreas();
    $('offline-status').textContent = `Deleted ${n} expired area(s).`;
  }
  refreshOfflineDialog();
});

$('offline-save').addEventListener('click', async () => {
  if (!navigator.onLine) {
    $('offline-status').textContent = 'You are offline. Connect to download an area.';
    return;
  }
  const bounds = boundsObj();
  const plan = planDownload(bounds, map.getZoom(), selectedTemplates());
  if (plan.total > MAX_TILES) return;
  abortCtrl = new AbortController();
  $('offline-save').disabled = true;
  const progress = $('offline-progress');
  progress.hidden = false;
  progress.max = plan.total;
  progress.value = 0;
  try {
    const { done, failed } = await downloadArea(
      bounds,
      plan.minZ,
      plan.maxZ,
      selectedTemplates(),
      (d, f, total) => {
        progress.value = d + f;
        $('offline-status').textContent = `Downloading ${d + f} / ${total}${f ? ` (${f} failed)` : ''}…`;
      },
      abortCtrl.signal,
      offlineBase().name,
    );
    $('offline-status').textContent = failed
      ? `Saved ${done} tiles, ${failed} failed. Try again to retry the missing ones.`
      : `Saved ${done} tiles. This area now works offline.`;
    drawSavedAreas();
    savedAreasLayer.addTo(map);
  } catch (err) {
    $('offline-status').textContent = `Download failed: ${err.message}`;
  } finally {
    abortCtrl = null;
    refreshOfflineDialog();
  }
});

$('offline-clear').addEventListener('click', async () => {
  if (!confirm('Delete all saved offline areas?')) return;
  abortCtrl?.abort();
  await clearSavedAreas();
  drawSavedAreas();
  $('offline-status').textContent = 'Saved areas deleted.';
  refreshOfflineDialog();
});

drawSavedAreas();
pruneExpiredAreas().then((n) => {
  if (n) {
    drawSavedAreas();
    toast(`Deleted ${n} expired offline area(s).`);
  }
});

// ---------- Install hint ----------

const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const HINT_KEY = 'trail-maps:install-dismissed';
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferredPrompt = null;

function showHint(text, withButton) {
  if (isStandalone || localStorage.getItem(HINT_KEY)) return;
  $('install-text').textContent = text;
  $('install-btn').hidden = !withButton;
  $('install-hint').hidden = false;
}

// Install page: opened with a link ending in ?install
const installPage = new URLSearchParams(location.search).has('install');
const IOS_TEXT = 'On iPhone: tap Share, then "Add to Home Screen".';
const ANDROID_TEXT = 'If no install button appears, open the Chrome menu (⋮) and tap "Install app" or "Add to Home screen".';

function setInstallPage(text, withButton) {
  $('install-page-text').textContent = text;
  $('install-page-btn').hidden = !withButton;
}

function closeInstallPage() {
  $('install-page').hidden = true;
  history.replaceState(null, '', location.pathname);
}

if (installPage) {
  $('install-page').hidden = false;
  if (isStandalone) setInstallPage('Trail Maps is already installed.', false);
  else setInstallPage(isIOS ? IOS_TEXT : 'Preparing install…', false);
  // Chrome may not offer the install prompt (e.g. already installed, or not Chrome).
  if (!isIOS && !isStandalone) setTimeout(() => !deferredPrompt && setInstallPage(ANDROID_TEXT, false), 4000);
}
$('install-page-skip').addEventListener('click', closeInstallPage);
$('install-page-btn').addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  if (outcome === 'accepted') setInstallPage('Installing… you can open Trail Maps from your home screen.', false);
  else setInstallPage(ANDROID_TEXT, false);
});
window.addEventListener('appinstalled', () => {
  $('install-hint').hidden = true;
  if (installPage) setInstallPage('Installed! Open Trail Maps from your home screen.', false);
});

if (isIOS && !installPage) showHint('Install: tap Share, then "Add to Home Screen".', false);
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (installPage) setInstallPage('Tap to add Trail Maps to your home screen.', true);
  else showHint('Install Trail Maps on this device.', true);
});
$('install-btn').addEventListener('click', async () => {
  $('install-hint').hidden = true;
  deferredPrompt?.prompt();
  deferredPrompt = null;
});
$('install-dismiss').addEventListener('click', () => {
  localStorage.setItem(HINT_KEY, '1');
  $('install-hint').hidden = true;
});
