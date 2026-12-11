'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { geoCentroid, geoContains, geoDistance, geoGraticule, geoInterpolate, geoOrthographic, geoPath } from 'd3-geo';
import { IconZoomIn, IconZoomOut, IconRotate } from '@/app/icons';
import { countryOf } from '@/lib/conquest';

// The World Conquest globe (Neil, 2026-12-11): every country in its owner's color (a shared one striped in its owners'
// colors), unclaimed land white. Drag to turn it, zoom with the buttons (or ctrl + wheel), hover for who owns a
// country, click (or Enter) to pick one. Arrow keys turn it, + and - zoom. It spins slowly until someone touches it
// (never with reduced motion). Canvas + d3-geo (orthographic); the shapes (Natural Earth 1:50m, simplified by
// scripts/conquest-world.py) load once, as their own chunk. Small places that have come up in a game are also drawn
// as dots so they can be seen and clicked.
//   colors: { code: [hex, ...] } (owners' colors)   seen: [codes that came up]   selected / onSelect(code | null)
//   describe(code) -> tooltip text   label: the canvas's accessible name

const OCEAN_IN = '#E8F0F6';
const OCEAN_OUT = '#C9DAE7';
const GRID = 'rgba(255,255,255,0.75)';
const LAND = '#FFFFFF';
const BORDER = '#A3AFB9';
const OWNED_EDGE = 'rgba(255,255,255,0.85)';
const RIM = '#93A9BA';
const INK = '#343333';
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const SPIN = 4;                  // degrees a second
const HOME = [80, -28, 0];       // looking at the Carolinas
const DOT_R = 4;                 // small places: CSS px
const GRATICULE = geoGraticule().step([30, 30])();

let worldPromise = null;
function loadWorld() {
  if (!worldPromise) worldPromise = import('./conquest-world.json').then((m) => decode(m.default || m));
  return worldPromise;
}
// { q, f: [[code, [[ring, ...], ...]], ...] }, rings as flat deltas in 1/q degree (closed) -> features with a bounding
// cap (centroid + angular radius) for back-face culling and hit tests.
function decode(w) {
  const q = w.q;
  return w.f.map(([code, polys]) => {
    const coordinates = polys.map((rings) => rings.map((flat) => {
      const out = [];
      let x = 0;
      let y = 0;
      for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; out.push([x / q, y / q]); }
      return out;
    }));
    const f = { type: 'Feature', id: code, properties: {}, geometry: { type: 'MultiPolygon', coordinates } };
    const centroid = geoCentroid(f);
    let radius = 0;
    for (const poly of coordinates) for (const p of poly[0]) radius = Math.max(radius, geoDistance(centroid, p));
    return { code, f, centroid, radius };
  });
}

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function ConquestGlobe({ colors = {}, seen = [], selected = null, onSelect, describe, label }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const st = useRef({
    rot: [...HOME], zoom: 1, size: 0, dpr: 1, world: null, frame: 0, spinning: !reduceMotion(), last: 0,
    drag: null, pointers: new Map(), pinch: null, fly: null, hover: null, visible: true,
    colors, seen, selected, patterns: new Map(),
  });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tip, setTip] = useState(null);         // { x, y, text }
  const [zoomShown, setZoomShown] = useState(1);

  // ------------------------------------------------------------ drawing

  const projection = useCallback(() => {
    const s = st.current;
    const r = s.size / 2 - 2;
    return geoOrthographic().clipAngle(90).precision(0).translate([s.size / 2, s.size / 2]).scale(r * s.zoom).rotate(s.rot);
  }, []);

  const pattern = (ctx, hexes) => {
    const s = st.current;
    const key = `${hexes.join('|')}@${s.dpr}`;
    if (s.patterns.has(key)) return s.patterns.get(key);
    const n = 6 * hexes.length;
    const px = Math.round(n * s.dpr);
    const c = document.createElement('canvas');
    c.width = px;
    c.height = px;
    const g = c.getContext('2d');
    // Diagonal bands, one per owner, repeating seamlessly.
    for (let k = -hexes.length; k < hexes.length * 2; k += 1) {
      g.fillStyle = hexes[((k % hexes.length) + hexes.length) % hexes.length];
      const a = (k * px) / hexes.length;
      const b = a + px / hexes.length;
      g.beginPath();
      g.moveTo(a, 0); g.lineTo(b, 0); g.lineTo(b - px, px); g.lineTo(a - px, px);
      g.closePath();
      g.fill();
    }
    const p = ctx.createPattern(c, 'repeat');
    if (p && p.setTransform && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix().scale(1 / s.dpr));
    s.patterns.set(key, p);
    return p;
  };

  const draw = useCallback(() => {
    const s = st.current;
    const canvas = canvasRef.current;
    if (!canvas || !s.size) return;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    ctx.clearRect(0, 0, s.size, s.size);
    const proj = projection();
    const path = geoPath(proj, ctx);
    const center = [-s.rot[0], -s.rot[1]];
    const cx = s.size / 2;
    const r = proj.scale();

    // Ocean with a soft light from the upper left.
    const grad = ctx.createRadialGradient(cx - r * 0.35, cx - r * 0.4, r * 0.1, cx, cx, r);
    grad.addColorStop(0, OCEAN_IN);
    grad.addColorStop(1, OCEAN_OUT);
    ctx.beginPath();
    path({ type: 'Sphere' });
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.beginPath();
    path(GRATICULE);
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 0.6;
    ctx.stroke();
    if (!s.world) return;

    const facing = s.world.filter((w) => geoDistance(center, w.centroid) - w.radius < Math.PI / 2 + 0.02);
    // Land: unclaimed white, then one fill per owner color, then the shared ones striped.
    const solid = new Map();
    const striped = [];
    ctx.beginPath();
    for (const w of facing) {
      const own = s.colors[w.code];
      if (!own || !own.length) { path(w.f); continue; }
      if (own.length > 1) { striped.push(w); continue; }
      if (!solid.has(own[0])) solid.set(own[0], []);
      solid.get(own[0]).push(w);
    }
    ctx.fillStyle = LAND;
    ctx.fill();
    for (const [hex, list] of solid) {
      ctx.beginPath();
      for (const w of list) path(w.f);
      ctx.fillStyle = hex;
      ctx.fill();
    }
    for (const w of striped) {
      ctx.beginPath();
      path(w.f);
      ctx.fillStyle = pattern(ctx, s.colors[w.code]);
      ctx.fill();
    }
    // Borders: gray everywhere, white around owned countries.
    ctx.beginPath();
    for (const w of facing) path(w.f);
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.beginPath();
    for (const w of facing) if (s.colors[w.code]?.length) path(w.f);
    ctx.strokeStyle = OWNED_EDGE;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // Small places that came up: dots (they stay findable at any zoom).
    s.dots = [];
    for (const code of s.seen) {
      const c = countryOf(code);
      if (!c || !c.dot) continue;
      const ll = [c.lon, c.lat];
      if (geoDistance(center, ll) > Math.PI / 2 - 0.01) continue;
      const [x, y] = proj(ll);
      const own = s.colors[code];
      ctx.beginPath();
      ctx.arc(x, y, DOT_R, 0, 2 * Math.PI);
      ctx.fillStyle = own?.length ? (own.length > 1 ? pattern(ctx, own) : own[0]) : LAND;
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = own?.length ? '#FFFFFF' : INK;
      ctx.stroke();
      s.dots.push({ code, x, y });
    }

    // The hovered and the picked country: an outline (white under ink, so it shows on black too).
    const outline = (code, width) => {
      if (!code) return;
      const w = s.world.find((x) => x.code === code);
      const dot = s.dots.find((d) => d.code === code);
      if (w && geoDistance(center, w.centroid) - w.radius < Math.PI / 2) {
        ctx.beginPath();
        path(w.f);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = width + 2;
        ctx.stroke();
        ctx.strokeStyle = INK;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      if (dot) {
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, DOT_R + 3, 0, 2 * Math.PI);
        ctx.strokeStyle = INK;
        ctx.lineWidth = width;
        ctx.stroke();
      }
    };
    if (s.hover && s.hover !== s.selected) outline(s.hover, 1.25);
    outline(s.selected, 2);

    ctx.beginPath();
    path({ type: 'Sphere' });
    ctx.strokeStyle = RIM;
    ctx.lineWidth = 1;
    ctx.stroke();
  }, [projection]);

  // One animation loop: spin, fly-to, or a single redraw.
  const tick = useCallback((t) => {
    const s = st.current;
    s.frame = 0;
    const dt = s.last ? Math.min(t - s.last, 100) : 16;
    s.last = t;
    let more = false;
    if (s.fly) {
      const k = Math.min(1, (t - s.fly.t0) / s.fly.ms);
      const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
      const [lon, lat] = s.fly.path(e);
      s.rot = [-lon, -lat, 0];
      if (k >= 1) s.fly = null; else more = true;
    } else if (s.spinning && s.visible && !s.drag) {
      s.rot = [s.rot[0] + (SPIN * dt) / 1000, s.rot[1], 0];
      more = true;
    }
    draw();
    if (more) s.frame = requestAnimationFrame(tick);
    else s.last = 0;
  }, [draw]);

  const redraw = useCallback(() => {
    const s = st.current;
    if (!s.frame) s.frame = requestAnimationFrame(tick);
  }, [tick]);

  const stopSpin = () => { st.current.spinning = false; };

  // ------------------------------------------------------------ setup

  useEffect(() => {
    let live = true;
    loadWorld().then((world) => {
      if (!live) return;
      st.current.world = world;
      setReady(true);
      redraw();
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [redraw]);

  // Size: a square as wide as its box (at most 560 px), sharp on high-DPI screens.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return undefined;
    const fit = () => {
      const s = st.current;
      const size = Math.max(200, Math.min(560, Math.floor(wrap.clientWidth)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (size === s.size && dpr === s.dpr) return;
      s.size = size;
      s.dpr = dpr;
      s.patterns = new Map();
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      redraw();
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(wrap);
    // Spinning only while it's on screen and the tab is showing.
    const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([e]) => {
      st.current.visible = e.isIntersecting && !document.hidden;
      if (st.current.visible) redraw();
    }) : null;
    io?.observe(canvas);
    const vis = () => { st.current.visible = !document.hidden; if (!document.hidden) redraw(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', vis);
      if (st.current.frame) cancelAnimationFrame(st.current.frame);
      st.current.frame = 0;
    };
  }, [redraw]);

  // New data: redraw.
  useEffect(() => {
    st.current.colors = colors;
    st.current.seen = seen;
    redraw();
  }, [colors, seen, redraw]);

  // A country picked elsewhere (the search, the table): turn the globe to it.
  useEffect(() => {
    const s = st.current;
    const was = s.selected;
    s.selected = selected;
    // Not when it was picked on the globe itself (s.tapped: that code), which is already in view.
    if (selected && selected !== was && selected !== s.tapped) {
      const c = countryOf(selected);
      const w = s.world?.find((x) => x.code === selected);
      const to = c ? [c.lon, c.lat] : w ? w.centroid : null;
      if (to) {
        stopSpin();
        const from = [-s.rot[0], -s.rot[1]];
        const far = geoDistance(from, to);
        if (far > 0.01) {
          s.fly = { path: geoInterpolate(from, to), t0: performance.now(), ms: reduceMotion() ? 1 : Math.min(1200, 350 + far * 400) };
          // Zoom in a little for small places, out for big ones.
          if (c?.dot && s.zoom < 3) { s.zoom = 3; setZoomShown(3); }
        }
      }
    }
    s.tapped = undefined;
    redraw();
  }, [selected, redraw]);

  // ------------------------------------------------------------ hit testing

  const pick = (x, y) => {
    const s = st.current;
    if (!s.world) return null;
    for (const d of s.dots || []) if ((d.x - x) ** 2 + (d.y - y) ** 2 <= 81) return d.code;
    const proj = projection();
    const cx = s.size / 2;
    if ((x - cx) ** 2 + (y - cx) ** 2 > proj.scale() ** 2) return null;
    const ll = proj.invert([x, y]);
    if (!ll || !Number.isFinite(ll[0])) return null;
    for (const w of s.world) {
      if (geoDistance(ll, w.centroid) > w.radius + 0.001) continue;
      if (geoContains(w.f, ll)) return w.code.startsWith('_') ? null : w.code;
    }
    return null;
  };
  const local = (e) => {
    const b = canvasRef.current.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };

  // ------------------------------------------------------------ input

  const setZoom = (z) => {
    const s = st.current;
    s.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
    setZoomShown(s.zoom);
    stopSpin();
    redraw();
  };

  const onPointerDown = (e) => {
    const s = st.current;
    stopSpin();
    s.fly = null;
    canvasRef.current.setPointerCapture?.(e.pointerId);
    const [x, y] = local(e);
    s.pointers.set(e.pointerId, [x, y]);
    if (s.pointers.size === 2) {
      const [a, b] = [...s.pointers.values()];
      s.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: s.zoom };
      s.drag = null;
    } else {
      s.drag = { x, y, x0: x, y0: y, moved: false };
    }
    setTip(null);
  };
  const onPointerMove = (e) => {
    const s = st.current;
    const [x, y] = local(e);
    if (s.pointers.has(e.pointerId)) s.pointers.set(e.pointerId, [x, y]);
    if (s.pinch && s.pointers.size === 2) {
      const [a, b] = [...s.pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (s.pinch.d > 0) setZoom(s.pinch.zoom * (d / s.pinch.d));
      return;
    }
    if (s.drag) {
      const dx = x - s.drag.x;
      const dy = y - s.drag.y;
      s.drag.x = x;
      s.drag.y = y;
      if (Math.abs(x - s.drag.x0) + Math.abs(y - s.drag.y0) > 4) s.drag.moved = true;
      const k = 180 / (Math.PI * (s.size / 2) * s.zoom);
      s.rot = [s.rot[0] + dx * k, Math.max(-89, Math.min(89, s.rot[1] - dy * k)), 0];
      redraw();
      return;
    }
    if (e.pointerType !== 'mouse') return;
    const code = pick(x, y);
    if (code !== s.hover) {
      s.hover = code;
      redraw();
    }
    setTip(code && describe ? { x, y, text: describe(code) } : null);
  };
  const onPointerUp = (e) => {
    const s = st.current;
    const [x, y] = local(e);
    s.pointers.delete(e.pointerId);
    if (s.pinch) {
      if (s.pointers.size < 2) s.pinch = null;
      return;
    }
    const tap = s.drag && !s.drag.moved;
    s.drag = null;
    if (tap && onSelect) {
      const code = pick(x, y);
      s.tapped = code;             // picked on the globe itself: no fly-to
      onSelect(code);
      if (code && describe && e.pointerType !== 'mouse') setTip({ x, y, text: describe(code) });
    }
  };
  // The browser took the gesture over (a page scroll on a phone): forget it, no tap.
  const onPointerCancel = (e) => {
    const s = st.current;
    s.pointers.delete(e.pointerId);
    if (s.pointers.size < 2) s.pinch = null;
    s.drag = null;
  };
  const onPointerLeave = () => {
    const s = st.current;
    if (s.hover) { s.hover = null; redraw(); }
    setTip(null);
  };
  // ctrl + wheel (and trackpad pinch) zooms; a plain wheel scrolls the page as usual.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const wheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(st.current.zoom * Math.exp(-e.deltaY * 0.01));
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  });
  const onKeyDown = (e) => {
    const s = st.current;
    const step = 12 / s.zoom;
    let used = true;
    if (e.key === 'ArrowLeft') s.rot = [s.rot[0] + step, s.rot[1], 0];
    else if (e.key === 'ArrowRight') s.rot = [s.rot[0] - step, s.rot[1], 0];
    else if (e.key === 'ArrowUp') s.rot = [s.rot[0], Math.max(-89, s.rot[1] - step), 0];
    else if (e.key === 'ArrowDown') s.rot = [s.rot[0], Math.min(89, s.rot[1] + step), 0];
    else if (e.key === '+' || e.key === '=') setZoom(s.zoom * 1.4);
    else if (e.key === '-' || e.key === '_') setZoom(s.zoom / 1.4);
    else if (e.key === 'Enter' && onSelect) {
      // Pick what's under the middle of the globe.
      const code = pick(s.size / 2, s.size / 2);
      s.tapped = code;
      onSelect(code);
    } else if (e.key === 'Escape' && onSelect) onSelect(null);
    else used = false;
    if (used) {
      e.preventDefault();
      stopSpin();
      s.fly = null;
      redraw();
    }
  };
  const reset = () => {
    const s = st.current;
    s.fly = null;
    s.rot = [...HOME];
    setZoom(1);
  };

  return (
    <div className="cq-globe" ref={wrapRef}>
      <canvas ref={canvasRef} className="cq-globe-canvas" tabIndex={0} role="img" aria-label={label}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerLeave} onKeyDown={onKeyDown} />
      {!ready && <div className="cq-globe-wait">{failed ? 'The globe didn’t load. The table below has every country.' : 'Loading the globe…'}</div>}
      {tip && (
        <div className="cq-tip" style={{ left: Math.min(tip.x + 14, (st.current.size || 300) - 180), top: tip.y + 14 }} role="status">
          {tip.text}
        </div>
      )}
      <div className="cq-globe-tools">
        <button type="button" className="cq-tool" onClick={() => setZoom(zoomShown * 1.5)} disabled={zoomShown >= MAX_ZOOM} aria-label="Zoom in" title="Zoom in"><IconZoomIn size={16} /></button>
        <button type="button" className="cq-tool" onClick={() => setZoom(zoomShown / 1.5)} disabled={zoomShown <= MIN_ZOOM} aria-label="Zoom out" title="Zoom out"><IconZoomOut size={16} /></button>
        <button type="button" className="cq-tool" onClick={reset} aria-label="Back to the start" title="Back to the start"><IconRotate size={16} /></button>
      </div>
    </div>
  );
}
