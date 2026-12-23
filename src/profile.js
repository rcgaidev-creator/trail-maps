import { formatDistance } from './gpx.js';

const PAD = { left: 44, right: 10, top: 10, bottom: 20 };

function niceStep(range, target) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

/**
 * Elevation profile drawn on a canvas. onSelect(index|null) fires when the user touches the chart.
 */
export function createProfile(canvas, onSelect) {
  const ctx = canvas.getContext('2d');
  let data = [];
  let selected = null;
  let minE = 0;
  let maxE = 1;
  let total = 1;

  function size() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width, height };
  }

  function draw() {
    const { width, height } = size();
    ctx.clearRect(0, 0, width, height);
    const pts = data.filter((p) => p.ele !== null);
    if (pts.length < 2) {
      ctx.fillStyle = '#666';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('No elevation data in this GPX', PAD.left, height / 2);
      return;
    }
    const w = width - PAD.left - PAD.right;
    const h = height - PAD.top - PAD.bottom;
    const x = (d) => PAD.left + (d / total) * w;
    const y = (e) => PAD.top + h - ((e - minE) / (maxE - minE)) * h;

    ctx.font = '11px system-ui, sans-serif';
    ctx.strokeStyle = '#e3e3e3';
    ctx.fillStyle = '#666';
    ctx.lineWidth = 1;
    const eStep = niceStep(maxE - minE, 4);
    for (let e = Math.ceil(minE / eStep) * eStep; e <= maxE; e += eStep) {
      ctx.beginPath();
      ctx.moveTo(PAD.left, y(e));
      ctx.lineTo(width - PAD.right, y(e));
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(e)}`, PAD.left - 4, y(e));
    }
    const dStep = niceStep(total, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let d = 0; d <= total; d += dStep) {
      ctx.fillText(total >= 2000 ? `${+(d / 1000).toFixed(1)}` : `${Math.round(d)}`, x(d), height - PAD.bottom + 4);
    }
    ctx.textAlign = 'left';
    ctx.fillText(total >= 2000 ? 'km' : 'm', width - PAD.right - 14, height - PAD.bottom + 4);

    const grad = ctx.createLinearGradient(0, PAD.top, 0, PAD.top + h);
    grad.addColorStop(0, 'rgba(230, 74, 25, 0.45)');
    grad.addColorStop(1, 'rgba(230, 74, 25, 0.05)');
    ctx.beginPath();
    ctx.moveTo(x(pts[0].dist), PAD.top + h);
    for (const p of pts) ctx.lineTo(x(p.dist), y(p.ele));
    ctx.lineTo(x(pts[pts.length - 1].dist), PAD.top + h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(x(p.dist), y(p.ele)) : ctx.moveTo(x(p.dist), y(p.ele))));
    ctx.strokeStyle = '#e64a19';
    ctx.lineWidth = 2;
    ctx.stroke();

    const s = selected !== null ? data[selected] : null;
    if (s) {
      const sx = x(s.dist);
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, PAD.top);
      ctx.lineTo(sx, PAD.top + h);
      ctx.stroke();
      if (s.ele !== null) {
        ctx.fillStyle = '#222';
        ctx.beginPath();
        ctx.arc(sx, y(s.ele), 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      const GAP = 6;
      const tag = (text, lx) => {
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillRect(lx - 3, PAD.top, tw + 6, 16);
        ctx.fillStyle = '#222';
        ctx.textAlign = 'left';
        ctx.fillText(text, lx, PAD.top + 2);
      };
      // Distance to the left of the cursor line, elevation to the right (kept inside the chart).
      const distText = formatDistance(s.dist);
      const distW = ctx.measureText(distText).width;
      tag(distText, Math.max(sx - GAP - distW, PAD.left));
      if (s.ele !== null) {
        const eleText = `${Math.round(s.ele)} m`;
        const eleW = ctx.measureText(eleText).width;
        tag(eleText, Math.min(sx + GAP, width - PAD.right - eleW));
      }
    }
  }

  function indexAt(clientX) {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width - PAD.left - PAD.right;
    const d = Math.min(Math.max((clientX - rect.left - PAD.left) / w, 0), 1) * total;
    let lo = 0;
    let hi = data.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (data[mid].dist < d) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && d - data[lo - 1].dist < data[lo].dist - d) lo--;
    return lo;
  }

  function pick(e) {
    if (!data.length) return;
    selected = indexAt(e.clientX);
    draw();
    onSelect(selected);
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pick(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || canvas.hasPointerCapture(e.pointerId)) pick(e);
  });

  new ResizeObserver(() => data.length && draw()).observe(canvas);

  return {
    setData(profile) {
      data = profile;
      selected = null;
      const eles = profile.map((p) => p.ele).filter((e) => e !== null);
      total = profile.length ? profile[profile.length - 1].dist || 1 : 1;
      if (eles.length) {
        minE = Math.min(...eles);
        maxE = Math.max(...eles);
        const padE = Math.max(10, (maxE - minE) * 0.08);
        minE -= padE;
        maxE += padE;
      }
      draw();
    },
    clearSelection() {
      selected = null;
      if (data.length) draw();
    },
  };
}
