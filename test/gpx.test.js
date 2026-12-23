// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { computeStats, elevationGainLoss, haversine, parseGpx } from '../src/gpx.js';
import { countTiles, fillTemplate, isTileUrl, tileKey, tilesForBounds } from '../src/tiles.js';
import { expiredAreas, zoomRange } from '../src/offline.js';
import { fileName, shouldAddPoint, toGpx } from '../src/recorder.js';

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="42.65" lon="0.65"><ele>2500</ele><name>Summit</name></wpt>
  <trk><name>Test hike</name>
    <trkseg>
      <trkpt lat="42.6000" lon="0.6000"><ele>1000</ele><time>2026-07-01T08:00:00Z</time></trkpt>
      <trkpt lat="42.6010" lon="0.6000"><ele>1003</ele><time>2026-07-01T08:01:00Z</time></trkpt>
      <trkpt lat="42.6020" lon="0.6000"><ele>1050</ele><time>2026-07-01T08:02:00Z</time></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="42.7000" lon="0.6000"><ele>1100</ele><time>2026-07-01T09:00:00Z</time></trkpt>
      <trkpt lat="42.7010" lon="0.6000"><ele>1080</ele><time>2026-07-01T09:30:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('parseGpx', () => {
  it('reads track segments, waypoints and name', () => {
    const gpx = parseGpx(GPX);
    expect(gpx.name).toBe('Test hike');
    expect(gpx.segments).toHaveLength(2);
    expect(gpx.segments[0][2]).toMatchObject({ lat: 42.602, lon: 0.6, ele: 1050 });
    expect(gpx.waypoints).toEqual([expect.objectContaining({ name: 'Summit', ele: 2500 })]);
  });

  it('falls back to routes when there are no tracks', () => {
    const gpx = parseGpx(
      `<gpx><rte><name>R</name><rtept lat="1" lon="2"/><rtept lat="1.1" lon="2"/></rte></gpx>`,
    );
    expect(gpx.name).toBe('R');
    expect(gpx.segments[0]).toHaveLength(2);
    expect(gpx.segments[0][0].ele).toBeNull();
  });

  it('rejects non-GPX input', () => {
    expect(() => parseGpx('not xml')).toThrow();
    expect(() => parseGpx('<kml></kml>')).toThrow(/GPX/);
    expect(() => parseGpx('<gpx></gpx>')).toThrow(/No track/);
  });
});

describe('computeStats', () => {
  it('sums distance within segments only and ignores noise in elevation', () => {
    const s = computeStats(parseGpx(GPX).segments);
    const seg1 = haversine({ lat: 42.6, lon: 0.6 }, { lat: 42.602, lon: 0.6 });
    const seg2 = haversine({ lat: 42.7, lon: 0.6 }, { lat: 42.701, lon: 0.6 });
    expect(s.distance).toBeCloseTo(seg1 + seg2, 3);
    expect(s.gain).toBe(50);
    expect(s.loss).toBe(20);
    expect(s.minEle).toBe(1000);
    expect(s.maxEle).toBe(1100);
    expect(s.duration).toBe(90 * 60 * 1000);
    // The 30-min gap in the second segment is a pause, not moving time.
    expect(s.movingTime).toBe(2 * 60 * 1000);
    expect(s.profile).toHaveLength(5);
  });

  it('reports null elevation and time stats when the data is missing', () => {
    const s = computeStats([[{ lat: 0, lon: 0, ele: null, time: null }, { lat: 0, lon: 0.01, ele: null, time: null }]]);
    expect(s.gain).toBeNull();
    expect(s.duration).toBeNull();
    expect(s.distance).toBeGreaterThan(1000);
  });
});

describe('elevationGainLoss', () => {
  it('applies a hysteresis threshold', () => {
    expect(elevationGainLoss([100, 102, 99, 103, 101, 110, 104])).toEqual({ gain: 10, loss: 6 });
  });
});

describe('tiles', () => {
  const bounds = { north: 42.7, south: 42.6, east: 0.7, west: 0.6 };

  it('counts the same tiles it lists', () => {
    expect(tilesForBounds(bounds, 12, 15)).toHaveLength(countTiles(bounds, 12, 15));
  });

  it('normalizes subdomains in cache keys', () => {
    expect(tileKey('https://b.tile.opentopomap.org/1/2/3.png')).toBe('https://tile.opentopomap.org/1/2/3.png');
  });

  it('limits the saved zoom range to the layer max zoom', () => {
    expect(zoomRange(12)).toEqual({ minZ: 12, maxZ: 15 });
    expect(zoomRange(16.4)).toEqual({ minZ: 16, maxZ: 17 });
    expect(zoomRange(18)).toEqual({ minZ: 17, maxZ: 17 });
  });
});

describe('new tile layers', () => {
  it('fills WMTS query templates and recognises IGN and CyclOSM hosts', () => {
    const url = fillTemplate('https://www.ign.es/wmts/mapa-raster?TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { x: 4110, y: 3020, z: 13 });
    expect(url).toBe('https://www.ign.es/wmts/mapa-raster?TILEMATRIX=13&TILEROW=3020&TILECOL=4110');
    expect(isTileUrl(url)).toBe(true);
    expect(tileKey('https://b.tile-cyclosm.openstreetmap.fr/cyclosm/1/0/0.png')).toBe('https://tile-cyclosm.openstreetmap.fr/cyclosm/1/0/0.png');
  });
});

describe('expiredAreas', () => {
  const day = 86400000;
  const now = 100 * day;
  const areas = [{ savedAt: now - 2 * day }, { savedAt: now - 10 * day }];
  it('returns areas older than the keep period', () => {
    expect(expiredAreas(areas, 7, now)).toEqual([areas[1]]);
  });
  it('keeps everything when set to never (0)', () => {
    expect(expiredAreas(areas, 0, now)).toEqual([]);
  });
});
describe('track recording', () => {
  const a = { lat: 42.6, lon: 0.6 };
  const near = { lat: 42.60002, lon: 0.6 }; // ~2 m
  const far = { lat: 42.6001, lon: 0.6 }; // ~11 m
  it('filters inaccurate and too-close fixes', () => {
    expect(shouldAddPoint(null, a, 10)).toBe(true);
    expect(shouldAddPoint(null, a, 50)).toBe(false);
    expect(shouldAddPoint(a, near, 5)).toBe(false);
    expect(shouldAddPoint(a, far, 5)).toBe(true);
    expect(shouldAddPoint(a, far, 28)).toBe(false); // must move at least half the accuracy
  });
  it('exports GPX that parses back with segments, elevation and time', () => {
    const t = Date.parse('2026-12-23T10:00:00Z');
    const rec = {
      name: 'Pic <test> & co',
      segments: [
        [{ ...a, ele: 1000, time: t }, { ...far, ele: null, time: t + 60000 }],
        [{ lat: 42.61, lon: 0.61, ele: 1010.25, time: null }],
      ],
    };
    const gpx = parseGpx(toGpx(rec));
    expect(gpx.name).toBe('Pic <test> & co');
    expect(gpx.segments.map((s) => s.length)).toEqual([2, 1]);
    expect(gpx.segments[0][0]).toEqual({ lat: 42.6, lon: 0.6, ele: 1000, time: t });
    expect(gpx.segments[0][1].ele).toBeNull();
    expect(gpx.segments[1][0].ele).toBeCloseTo(1010.3, 1);
    expect(fileName('Track 2026-12-23 10:00')).toBe('Track 2026-12-23 10-00.gpx');
  });
});