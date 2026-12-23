import { haversine } from './gpx.js';

const REC_KEY = 'trail-maps:recording';
export const MAX_ACCURACY = 30; // metres; worse fixes are ignored
export const MIN_DISTANCE = 5; // metres between stored points

/** Whether a new GPS fix should be stored after `prev` (null for the first point of a segment). */
export function shouldAddPoint(prev, next, accuracy) {
  if (accuracy > MAX_ACCURACY) return false;
  if (!prev) return true;
  return haversine(prev, next) >= Math.max(MIN_DISTANCE, accuracy / 2);
}

const esc = (s) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Build a GPX 1.1 document from {name, segments: [[{lat, lon, ele, time}]]}. */
export function toGpx({ name, segments }) {
  const pt = (p) =>
    `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">` +
    (p.ele !== null ? `<ele>${p.ele.toFixed(1)}</ele>` : '') +
    (p.time !== null ? `<time>${new Date(p.time).toISOString()}</time>` : '') +
    '</trkpt>';
  const segs = segments
    .filter((s) => s.length)
    .map((s) => `    <trkseg>\n${s.map(pt).join('\n')}\n    </trkseg>`)
    .join('\n');
  const start = segments.find((s) => s.length)?.[0]?.time;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trail Maps" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name>${start ? `<time>${new Date(start).toISOString()}</time>` : ''}</metadata>
  <trk>
    <name>${esc(name)}</name>
${segs}
  </trk>
</gpx>
`;
}

export function defaultName(time = Date.now()) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, '0');
  return `Track ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fileName(name) {
  return `${name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'track'}.gpx`;
}

/** Recording state: {name, state: 'recording' | 'paused' | 'stopped', segments}. */
export function loadRecording() {
  try {
    return JSON.parse(localStorage.getItem(REC_KEY));
  } catch {
    return null;
  }
}

export function saveRecording(rec) {
  if (rec) localStorage.setItem(REC_KEY, JSON.stringify(rec));
  else localStorage.removeItem(REC_KEY);
}
