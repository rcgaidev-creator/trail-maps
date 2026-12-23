const R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;

export function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function byTag(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function childText(node, name) {
  const el = byTag(node, name)[0];
  return el ? el.textContent.trim() : null;
}

function toPoint(el) {
  const lat = parseFloat(el.getAttribute('lat'));
  const lon = parseFloat(el.getAttribute('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const eleText = childText(el, 'ele');
  const timeText = childText(el, 'time');
  const ele = eleText !== null ? parseFloat(eleText) : NaN;
  const time = timeText ? Date.parse(timeText) : NaN;
  return {
    lat,
    lon,
    ele: Number.isFinite(ele) ? ele : null,
    time: Number.isFinite(time) ? time : null,
  };
}

/**
 * Parse GPX text into { name, segments: [[point]], waypoints: [{lat, lon, ele, name}] }.
 * Routes are used as segments only when the file has no tracks.
 */
export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('The file is not valid GPX/XML.');
  }
  const root = doc.documentElement;
  if (!root || root.localName !== 'gpx') throw new Error('The file is not a GPX file.');

  const segments = [];
  for (const seg of byTag(root, 'trkseg')) {
    const pts = byTag(seg, 'trkpt').map(toPoint).filter(Boolean);
    if (pts.length) segments.push(pts);
  }
  if (!segments.length) {
    for (const rte of byTag(root, 'rte')) {
      const pts = byTag(rte, 'rtept').map(toPoint).filter(Boolean);
      if (pts.length) segments.push(pts);
    }
  }

  const waypoints = byTag(root, 'wpt')
    .map((el) => {
      const p = toPoint(el);
      return p && { ...p, name: childText(el, 'name') || '' };
    })
    .filter(Boolean);

  const trk = byTag(root, 'trk')[0] || byTag(root, 'rte')[0];
  const metadata = byTag(root, 'metadata')[0];
  const name = (trk && childText(trk, 'name')) || (metadata && childText(metadata, 'name')) || '';

  if (!segments.length && !waypoints.length) throw new Error('No track, route or waypoints found.');
  return { name, segments, waypoints };
}

/** Elevation gain/loss with a hysteresis threshold to ignore GPS/barometer noise. */
export function elevationGainLoss(eles, threshold = 5) {
  let gain = 0;
  let loss = 0;
  let ref = null;
  for (const e of eles) {
    if (e === null) continue;
    if (ref === null) {
      ref = e;
      continue;
    }
    const d = e - ref;
    if (d >= threshold) {
      gain += d;
      ref = e;
    } else if (d <= -threshold) {
      loss -= d;
      ref = e;
    }
  }
  return { gain, loss };
}

const MOVING_SPEED = 0.3; // m/s
const MAX_GAP = 5 * 60 * 1000; // pauses longer than this are not moving time

/**
 * Compute stats and a profile ([{dist, ele, lat, lon}]) over all segments.
 * Distance does not include jumps between segments.
 */
export function computeStats(segments) {
  let distance = 0;
  let gain = 0;
  let loss = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let firstTime = null;
  let lastTime = null;
  let movingTime = 0;
  const profile = [];

  for (const seg of segments) {
    for (let i = 0; i < seg.length; i++) {
      const p = seg[i];
      if (i > 0) {
        const prev = seg[i - 1];
        const d = haversine(prev, p);
        distance += d;
        if (prev.time !== null && p.time !== null) {
          const dt = p.time - prev.time;
          if (dt > 0 && dt <= MAX_GAP && d / (dt / 1000) >= MOVING_SPEED) movingTime += dt;
        }
      }
      if (p.ele !== null) {
        minEle = Math.min(minEle, p.ele);
        maxEle = Math.max(maxEle, p.ele);
      }
      if (p.time !== null) {
        if (firstTime === null || p.time < firstTime) firstTime = p.time;
        if (lastTime === null || p.time > lastTime) lastTime = p.time;
      }
      profile.push({ dist: distance, ele: p.ele, lat: p.lat, lon: p.lon });
    }
    const gl = elevationGainLoss(seg.map((p) => p.ele));
    gain += gl.gain;
    loss += gl.loss;
  }

  const hasEle = Number.isFinite(minEle);
  const hasTime = firstTime !== null && lastTime !== null && lastTime > firstTime;
  return {
    distance,
    gain: hasEle ? gain : null,
    loss: hasEle ? loss : null,
    minEle: hasEle ? minEle : null,
    maxEle: hasEle ? maxEle : null,
    duration: hasTime ? lastTime - firstTime : null,
    movingTime: hasTime ? movingTime : null,
    profile,
  };
}

export function formatDistance(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

export function formatDuration(ms) {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
