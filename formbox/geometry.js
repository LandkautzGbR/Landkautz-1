// Formbox – Geometriekern. Läuft im Web Worker und (für Tests) in Node.
// Alle Maße in mm, Z zeigt nach oben, das Modell steht auf z = 0 und ist in XY zentriert.
import Module from './vendor/manifold.js';
import wasm64 from './vendor/manifold-wasm.js';

const LIP = 3;          // so tief greift die Wand über das Podest der Grundplatte
const RIM = 5;          // Rand über dem Füllstand
const PIN_R = 2, PIN_L = 3;
const rad = a => a * Math.PI / 180;

export const DEFAULTS = {
  mode: 'box',          // box = Gießkasten, shell = Stützschale, direct = Direktform
  outline: 'adaptive',  // adaptive | rect | round
  gap: 10, smooth: 12, wall: 2.4, detail: 110,
  planes: [{ angle: 0, offset: 0 }],
  flange: 12, flangeT: 4, tol: 0.2, clamp: 'screw', screw: 4.4, spacing: 40,
  channels: 'off',
  base: 3, fused: false,
  funnel: 14, vents: true, pour: 'bottom',
};

let wasmBin;
export async function freshWasm() {  // je Durchlauf eine neue Instanz: gibt den gesamten WASM-Speicher wieder frei
  if (!wasmBin) { const s = atob(wasm64); wasmBin = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) wasmBin[i] = s.charCodeAt(i); }
  const w = await Module({ wasmBinary: wasmBin }); w.setup(); w.setCircularSegments(48); return w;
}

/* ---------- Netz einlesen ---------- */
function weld(pos) {
  const map = new Map(), v = [], n = pos.length / 3, id = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
    const k = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
    let j = map.get(k);
    if (j === undefined) { j = v.length / 3; map.set(k, j); v.push(x, y, z); }
    id[i] = j;
  }
  const t = [];
  for (let i = 0; i < n; i += 3) { const a = id[i], b = id[i + 1], c = id[i + 2]; if (a !== b && b !== c && a !== c) t.push(a, b, c); }
  return { v: new Float32Array(v), t: new Uint32Array(t) };
}
function toManifold(W, pos) {
  const { v, t } = weld(pos);
  const make = tri => { const m = new W.Mesh({ numProp: 3, vertProperties: v, triVerts: tri }); m.merge(); return new W.Manifold(m); };
  let m = make(t);
  if (m.status() !== 'NoError' || m.isEmpty()) throw new Error('nicht geschlossen');
  if (m.volume() < 0) { const f = t.slice(); for (let i = 0; i < f.length; i += 3) { const a = f[i]; f[i] = f[i + 1]; f[i + 1] = a; } m = make(f); }
  const parts = m.decompose();
  if (parts.length > 1 && parts.length < 80 && parts.every(p => p.volume() > 0)) m = W.Manifold.union(parts);
  return m;
}

/* ---------- Voxel und Abstandsfeld ---------- */
export function voxelize(pos, bb, pad, detail, vote = false) {
  const dx = bb.max[0] - bb.min[0] + 2 * pad, dy = bb.max[1] - bb.min[1] + 2 * pad, dz = bb.max[2] + pad + LIP + 2;
  const h = Math.max(dx, dy, dz) / detail;
  const nx = Math.ceil(dx / h) + 3, ny = Math.ceil(dy / h) + 3, nz = Math.ceil(dz / h) + 5;
  // winzige Verschiebung, damit Strahlen nicht genau durch Kanten laufen
  const ox = bb.min[0] - pad - h + h * 0.00137, oy = bb.min[1] - pad - h + h * 0.00211, oz = -LIP - 2 - 2 * h;
  const g = { nx, ny, nz, h, ox, oy, oz }, s = rays(pos, g, 2);
  if (vote) {   // Löcher im Netz: aus drei Richtungen abtasten, die Mehrheit entscheidet
    const a = rays(pos, g, 0), b = rays(pos, g, 1);
    for (let i = 0; i < s.length; i++) s[i] = s[i] + a[i] + b[i] > 1 ? 1 : 0;
  }
  return { ...g, s };
}
function rays(pos, { nx, ny, nz, h, ox, oy, oz }, W) {   // Strahlen entlang Achse W, Windungszahl füllt den Körper
  const U = (W + 1) % 3, V = (W + 2) % 3, n = [nx, ny, nz], o = [ox, oy, oz], st = [1, nx, nx * ny];
  const cols = new Array(n[U] * n[V]), s = new Uint8Array(nx * ny * nz);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i + U], ay = pos[i + V], az = pos[i + W], bx = pos[i + 3 + U], by = pos[i + 3 + V], bz = pos[i + 3 + W], cx = pos[i + 6 + U], cy = pos[i + 6 + V], cz = pos[i + 6 + W];
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(det) < 1e-12) continue;
    const x0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - o[U]) / h)), x1 = Math.min(n[U] - 1, Math.floor((Math.max(ax, bx, cx) - o[U]) / h));
    const y0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - o[V]) / h)), y1 = Math.min(n[V] - 1, Math.floor((Math.max(ay, by, cy) - o[V]) / h));
    for (let yi = y0; yi <= y1; yi++) for (let xi = x0; xi <= x1; xi++) {
      const x = o[U] + xi * h - ax, y = o[V] + yi * h - ay;
      const u = (x * (cy - ay) - (cx - ax) * y) / det, v = ((bx - ax) * y - x * (by - ay)) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const c = yi * n[U] + xi; (cols[c] || (cols[c] = [])).push([az + u * (bz - az) + v * (cz - az), det > 0 ? -1 : 1]);
    }
  }
  for (let c = 0; c < cols.length; c++) {
    const l = cols[c]; if (!l) continue;
    l.sort((a, b) => a[0] - b[0]);
    const base = (c % n[U]) * st[U] + Math.floor(c / n[U]) * st[V];
    let w = 0;
    for (let i = 0; i < l.length - 1; i++) {
      w += l[i][1]; if (!w) continue;
      const a = Math.max(0, Math.ceil((l[i][0] - o[W]) / h)), b = Math.min(n[W] - 1, Math.floor((l[i + 1][0] - o[W]) / h));
      for (let z = a; z <= b; z++) s[base + z * st[W]] = 1;
    }
  }
  return s;
}
function edt(mask, val, nx, ny, nz, h) {   // Abstand jedes Voxels zum nächsten Voxel mit mask === val
  const f = new Float32Array(mask.length); for (let i = 0; i < f.length; i++) f[i] = mask[i] === val ? 0 : 1e9;
  const N = Math.max(nx, ny, nz), g = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
  const line = (o, st, n) => {
    for (let i = 0; i < n; i++) g[i] = f[o + i * st];
    let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s; do { const p = v[k]; s = (g[q] + q * q - g[p] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && --k > -1);
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; f[o + q * st] = (q - v[k]) * (q - v[k]) + g[v[k]]; }
  };
  for (let c = 0; c < nz; c++) for (let b = 0; b < ny; b++) line((c * ny + b) * nx, 1, nx);
  for (let c = 0; c < nz; c++) for (let a = 0; a < nx; a++) line(c * ny * nx + a, nx, ny);
  for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) line(b * nx + a, nx * ny, nz);
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]) * h;
  return f;
}
function blur(f, nx, ny, nz) {
  const n = [nx, ny, nz], st = [1, nx, nx * ny];
  for (let ax = 0; ax < 3; ax++) {
    const o = f.slice(), s = st[ax];
    for (let i = 0; i < f.length; i++) { const p = Math.floor(i / s) % n[ax]; f[i] = (o[p ? i - s : i] + 2 * o[i] + o[p < n[ax] - 1 ? i + s : i]) / 4; }
  }
}
function sampler(g, f) {
  const { nx, ny, nz, h, ox, oy, oz } = g, sx = nx, sy = nx * ny;
  return (x, y, z) => {
    x = Math.min(nx - 1.001, Math.max(0, (x - ox) / h)); y = Math.min(ny - 1.001, Math.max(0, (y - oy) / h)); z = Math.min(nz - 1.001, Math.max(0, (z - oz) / h));
    const a = x | 0, b = y | 0, c = z | 0; x -= a; y -= b; z -= c;
    const i = c * sy + b * sx + a, l = (p, q, t) => p + (q - p) * t;
    return l(l(l(f[i], f[i + 1], x), l(f[i + sx], f[i + sx + 1], x), y), l(l(f[i + sy], f[i + sy + 1], x), l(f[i + sy + sx], f[i + sy + sx + 1], x), y), z);
  };
}
function repair(W, g, bb) {   // löchrige oder kaputte Netze über das Voxelgitter neu aufbauen
  const out = edt(g.s, 1, g.nx, g.ny, g.nz, g.h), ins = edt(g.s, 0, g.nx, g.ny, g.nz, g.h);
  for (let i = 0; i < out.length; i++) out[i] = ins[i] - out[i];
  blur(out, g.nx, g.ny, g.nz);
  const d = sampler(g, out), p = 2 * g.h;
  const m = W.Manifold.levelSet(q => d(q[0], q[1], q[2]), { min: [bb.min[0] - p, bb.min[1] - p, -p], max: [bb.max[0] + p, bb.max[1] + p, bb.max[2] + p] }, g.h);
  return m.trimByPlane([0, 0, 1], 0);
}
function peaks(g, topOf, sep, max) {   // höchste Stellen: dort sammelt sich Luft
  const { nx, ny, nz, s, h, ox, oy, oz } = g, H = new Float32Array(nx * ny).fill(-1e9), cand = [];
  for (let c = 0; c < nx * ny; c++) for (let z = nz - 1; z >= 0; z--) if (s[z * nx * ny + c]) { H[c] = z; break; }
  const r = Math.max(2, Math.round(sep / 2 / h));
  for (let y = r; y < ny - r; y++) for (let x = r; x < nx - r; x++) {
    const v = H[y * nx + x]; if (v < 0) continue;
    let ok = true, lower = false;
    for (let b = -r; b <= r && ok; b++) for (let a = -r; a <= r; a++) { const w = H[(y + b) * nx + x + a]; if (w > v) { ok = false; break; } if (w < v) lower = true; }
    if (ok && lower) cand.push([ox + x * h, oy + y * h, oz + v * h]);
  }
  cand.sort((a, b) => b[2] - a[2]);
  // Plateaus auf ihren Schwerpunkt zusammenziehen
  const res = [];
  for (const p of cand) {
    const q = res.find(o => Math.hypot(o.x - p[0], o.y - p[1]) < sep);
    if (!q) { if (res.length < max) res.push({ x: p[0], y: p[1], z: p[2], sx: p[0], sy: p[1], n: 1 }); }
    else if (Math.abs(q.z - p[2]) < h / 2) { q.sx += p[0]; q.sy += p[1]; q.n++; }
  }
  return res.map(p => { const x = p.sx / p.n, y = p.sy / p.n, i = Math.round((y - oy) / h) * nx + Math.round((x - ox) / h); return Math.abs(oz + H[i] * h - p.z) < h ? { x, y, z: p.z } : { x: p.x, y: p.y, z: p.z }; });
}

/* ---------- Hinterschnitte ---------- */
export function undercut(g, angle, offset) {
  const { nx, ny, nz, s, h, ox, oy, oz } = g, a = rad(angle), ux = Math.cos(a), uy = Math.sin(a), px = -uy, py = ux;
  const R = Math.hypot(nx, ny) * h / 2, cx = ox + nx * h / 2, cy = oy + ny * h / 2, st = h * 1.5;
  const mid = cx * px + cy * py, cu = cx * ux + cy * uy;
  let bad = 0, all = 0;
  for (let z = 0; z < nz; z += 2) for (let u = -R; u < R; u += st) for (const sg of [1, -1]) {
    let open = false, run = 0;
    for (let k = 0.5; k * st < 2 * R; k++) {
      const v = offset + sg * k * st, X = ux * (cu + u) + px * v, Y = uy * (cu + u) + py * v;
      const i = Math.round((X - ox) / h), j = Math.round((Y - oy) / h);
      if (i < 0 || j < 0 || i >= nx || j >= ny) { if (Math.abs(v - mid) > R) break; open = true; run = 0; continue; }
      if (s[(z * ny + j) * nx + i]) { all++; if (open) bad++; } else { run++; if (run > 0) open = true; }
    }
  }
  return all ? bad / all : 0;
}
export function bestPlane(pos, detail = 60) {
  const bb = bounds(pos), g = voxelize(pos, bb, 2, detail);
  let best = { angle: 0, offset: 0, u: 9 };
  for (let a = 0; a < 180; a += 5) { const u = undercut(g, a, 0); if (u < best.u - 1e-4) best = { angle: a, offset: 0, u }; }
  const w = Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]);
  for (let k = -6; k <= 6; k++) { const o = Math.round(k * w / 20 * 2) / 2, u = undercut(g, best.angle, o); if (u < best.u - 1e-4) best = { angle: best.angle, offset: o, u }; }
  return best;
}
export function bounds(p) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < min[k]) min[k] = p[i]; if (p[i] > max[k]) max[k] = p[i]; }
  return { min, max };
}

/* ---------- Umriss ---------- */
const area = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; };
function outlineOf(W, model, S, bb, gap) {
  const CS = W.CrossSection;
  if (S.outline === 'rect') {
    const r = Math.min(4, gap), w = bb.max[0] - bb.min[0] + 2 * gap - 2 * r, d = bb.max[1] - bb.min[1] + 2 * gap - 2 * r;
    return CS.square([w, d], true).translate([(bb.max[0] + bb.min[0]) / 2, (bb.max[1] + bb.min[1]) / 2]).offset(r, 'Round');
  }
  let sil = model.project();
  if (S.outline === 'round') {
    const pts = sil.toPolygons().flat(); let c = [0, 0], f;
    for (let i = 1; i < 400; i++) { f = pts.reduce((m, p) => Math.hypot(p[0] - c[0], p[1] - c[1]) > Math.hypot(m[0] - c[0], m[1] - c[1]) ? p : m, pts[0]); c = [c[0] + (f[0] - c[0]) / (i + 1), c[1] + (f[1] - c[1]) / (i + 1)]; }
    const r = Math.max(...pts.map(p => Math.hypot(p[0] - c[0], p[1] - c[1])));
    return CS.circle(r + gap, 128).translate(c);
  }
  const fill = cs => CS.ofPolygons(cs.toPolygons().filter(p => area(p) > 0.5));
  let k = S.smooth, o;
  if (sil.offset(gap, 'Round', 2, 64).decompose().length > 1) return sil.hull().offset(gap, 'Round', 2, 64);   // lose Teile gemeinsam umhüllen
  do { o = fill(sil.simplify(0.05).offset(gap + k, 'Round', 2, 64)).offset(-k, 'Round', 2, 64).simplify(0.03); k += 15; } while (o.decompose().length > 1 && k < 200);
  return o.decompose().length > 1 ? o.hull() : o;
}

/* ---------- Hauptfunktion ---------- */
export async function generate(pos, settings, progress = () => {}) {
  const S = { ...DEFAULTS, ...settings }, warn = [], W = await freshWasm(), { Manifold: M, CrossSection: CS } = W;
  const bb = bounds(pos), top = bb.max[2], t = S.gap, w = S.wall, fw = S.flange, ft = S.flangeT;
  progress('Modell prüfen');
  let model, repaired = false, g = null;
  const grid = pad => voxelize(pos, bb, pad, S.detail, repaired);
  try { model = toManifold(W, pos); } catch (e) {
    repaired = true; model = repair(W, grid(3), bb);
    if (model.isEmpty()) throw new Error('Das Modell hat keinen geschlossenen Körper. Bitte im Slicer oder CAD reparieren und neu laden.');
    warn.push('Das Netz war nicht geschlossen und wurde neu aufgebaut. Feine Details können weicher sein; ein höherer Detailgrad hilft.');
  }
  if (model.numTri() > 200000) model = model.simplify(0.03);

  const planes = S.planes.map(p => { const a = rad(p.angle); return { u: [Math.cos(a), Math.sin(a)], n: [-Math.sin(a), Math.cos(a)], c: p.offset, angle: p.angle }; });
  const at = (p, u, z) => [p.u[0] * u + p.n[0] * p.c, p.u[1] * u + p.n[1] * p.c, z];
  const slab = (p, u0, u1, z0, z1, half) => M.cube([u1 - u0, 2 * half, z1 - z0]).translate([u0, p.c - half, z0]).rotate([0, 0, p.angle]);
  const across = (p, q, r, half) => M.cylinder(2 * half, r, r, 32, true).rotate([90, 0, p.angle]).translate(q);

  let inner, outer, z0, z1, padShape = null, silicone = null, marks = [], fillZ = 0;
  let flanges = [], spots = [];  // Flansche; Punkte für Schrauben, Klammern und Zapfen
  const cuts = [], adds = [];
  const rows = (lo, hi) => {     // Höhen für Schrauben und Zapfen
    const len = hi - lo, e = Math.min(9, len / 4), n = Math.max(len > 34 ? 2 : 1, Math.round((len - 2 * e) / S.spacing) + 1), bolt = [], pin = [];
    if (n === 1) { bolt.push((lo + hi) / 2); if (len > 26) pin.push(lo + 5, hi - 5); return { bolt, pin }; }
    for (let i = 0; i < n; i++) bolt.push(lo + e + (len - 2 * e) * i / (n - 1));
    for (let i = 0; i < n - 1; i++) pin.push((bolt[i] + bolt[i + 1]) / 2);
    return { bolt, pin };
  };

  if (S.mode === 'shell') {
    progress('Schale berechnen');
    g = grid(t + w + fw + 3);
    const { nx, ny, nz, h } = g, F = g.s.slice(), A = nx * ny;
    for (let z = nz - 2; z >= 0; z--) for (let c = 0; c < A; c++) if (F[(z + 1) * A + c]) F[z * A + c] = 1;   // nach unten auffüllen: Schale lässt sich immer abheben
    const f = edt(F, 1, nx, ny, nz, h); blur(f, nx, ny, nz); const d = sampler(g, f);
    const level = (L, k, cut) => {
      const e = L + 2 * h;
      return M.levelSet(q => L - d(q[0], q[1], q[2]), { min: [bb.min[0] - e, bb.min[1] - e, g.oz], max: [bb.max[0] + e, bb.max[1] + e, top + e] }, Math.max(h, 0.8) * k).trimByPlane([0, 0, 1], cut).simplify(0.02);
    };
    inner = level(t, 1, -LIP - 1.5); progress('Außenwand berechnen'); outer = level(t + w, 1, -LIP - 1); const wide = level(t + w + fw, 1.8, -LIP - 1);
    z0 = -LIP; z1 = top + t + w; fillZ = top + t;
    padShape = inner.slice(-LIP + 0.5);
    const far = Math.hypot(nx, ny) * h;
    for (const p of planes) {
      flanges.push(slab(p, -far, far, z0 - 2, z1 + fw + 5, ft).intersect(wide));
      const { bolt, pin } = rows(0, Math.max(12, top * 0.8));
      const put = (z, kind) => { for (const s of [1, -1]) for (let r = far / 2; r > 0; r -= 0.25) { const q = at(p, s * r, z); if (d(q[0], q[1], z) <= t + w + fw / 2) { spots.push({ p, s, u: s * r, z, kind }); break; } } };
      bolt.forEach(z => put(z, 'bolt')); pin.forEach(z => put(z, 'pin'));
    }
  } else {
    progress('Umriss berechnen');
    const direct = S.mode === 'direct', o2 = outlineOf(W, model, S, bb, direct ? S.gap : t);
    let in2 = o2, out2 = direct ? o2 : o2.offset(w, 'Round', 2, 64);
    if (direct) {
      z0 = S.pour === 'bottom' ? 0 : -S.gap; z1 = top + S.gap;
      outer = out2.extrude(z1 - z0).translate([0, 0, z0]); inner = model;
    } else {
      const K = { off: null, grip: [0.2, 30], balance: [0.35, 22], save: [0.5, 15] }[S.channels];
      if (K) {
        const loop = o2.toPolygons().sort((a, b) => area(b) - area(a))[0], ribs = [], dep = K[0] * t, r = dep * 1.2;
        let len = 0; for (let i = 0; i < loop.length; i++) { const b = loop[(i + 1) % loop.length]; len += Math.hypot(b[0] - loop[i][0], b[1] - loop[i][1]); }
        const n = Math.max(3, Math.round(len / Math.max(K[1], 2.4 * r))), step = len / n; let next = step / 2, run = 0;
        for (let i = 0; i < loop.length; i++) {
          const a = loop[i], b = loop[(i + 1) % loop.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue;
          while (next <= run + L) {
            const k = (next - run) / L, nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L, q = [a[0] + (b[0] - a[0]) * k + nx * (r - dep), a[1] + (b[1] - a[1]) * k + ny * (r - dep)];
            if (planes.every(p => Math.abs(q[0] * p.n[0] + q[1] * p.n[1] - p.c) > r + 2)) ribs.push(CS.circle(r, 40).translate(q));
            next += step;
          }
          run += L;
        }
        if (ribs.length) in2 = o2.subtract(CS.union(ribs));
      }
      z0 = -LIP; fillZ = top + t; z1 = fillZ + RIM;
      outer = out2.extrude(z1 - z0).translate([0, 0, z0]);
      inner = in2.extrude(z1 - z0 + 2).translate([0, 0, z0 - 1]);
      padShape = in2;
      cuts.push(in2.offset(0.5, 'Round', 2, 32).extrude(0.6).translate([0, 0, fillZ - 0.3]));   // Füllstandsrille
    }
    for (const p of planes) {
      const b = out2.rotate(-p.angle).intersect(CS.square([1e4, 0.2], true).translate([0, p.c])).bounds();
      if (!(b.max[0] > b.min[0])) { warn.push('Eine Trennebene liegt außerhalb der Form und hat keine Wirkung.'); continue; }
      const a0 = b.min[0], a1 = b.max[0];
      flanges.push(slab(p, a0 - fw, a1 + fw, z0, z1, ft));
      const { bolt, pin } = rows(z0, z1);
      for (const [s, u] of [[1, a1 + fw / 2], [-1, a0 - fw / 2]]) { bolt.forEach(z => spots.push({ p, s, u, z, kind: 'bolt' })); pin.forEach(z => spots.push({ p, s, u, z, kind: 'pin' })); }
    }
  }

  // Einguss und Entlüftung
  if (S.mode === 'shell' || (S.mode === 'direct' && S.pour === 'top')) {
    progress('Einguss setzen');
    g = g || grid(3);
    const pk = peaks(g, null, 12, 6), P = pk[0], r = S.funnel / 2, shell = S.mode === 'shell';
    if (P) {
      const under = shell ? P.z + t - 2 : P.z - 1.5, roof = shell ? P.z + t + w : z1, R = r * 2, hh = Math.max(12, R);
      const neck = shell ? r : Math.min(r, 6);
      adds.push(M.cylinder(3 + hh, neck + 2, R + 2, 64).translate([P.x, P.y, roof - 3]));
      cuts.push(M.cylinder(roof - under + 0.02, neck, neck, 64).translate([P.x, P.y, under]), M.cylinder(hh + 0.02, neck, R, 64).translate([P.x, P.y, roof]));
      if (S.vents) for (const q of pk.slice(1)) if (Math.hypot(q.x - P.x, q.y - P.y) > R + 5) cuts.push(M.cylinder(400, 1, 1, 16).translate([q.x, q.y, shell ? q.z + t - 3 : q.z - 1]));
    }
  }

  progress('Teile verschrauben');
  if (S.clamp === 'screw') for (const s of spots) if (s.kind === 'bolt') cuts.push(across(s.p, at(s.p, s.u, s.z), S.screw / 2, ft + 3));
  let body = M.union([outer, ...flanges, ...adds]);
  // Flansch-Platten reichen durch die Mitte: Innenraum immer zuletzt abziehen
  body = body.subtract(M.union([inner, ...cuts]));
  if (S.mode === 'shell') body = body.trimByPlane([0, 0, 1], -LIP);   // ein sauberer Schnitt statt vieler deckungsgleicher Flächen
  if (S.mode === 'direct') { // nur Hohlraum innerhalb der Form
    if (body.isEmpty()) throw new Error('Die Form ist leer. Bitte Abstand vergrößern.');
  }

  progress('Teilen');
  let pieces = [{ m: body, s: [] }];
  for (const p of planes) pieces = pieces.flatMap(q => { const [a, b] = q.m.splitByPlane([p.n[0], p.n[1], 0], p.c); return [{ m: a, s: [...q.s, 1] }, { m: b, s: [...q.s, -1] }]; }).filter(q => q.m.volume() > 1);
  const pins = spots.filter(s => s.kind === 'pin');
  for (const q of pieces) {
    const add = [], sub = [];
    for (const s of pins) {
      const i = planes.indexOf(s.p), c = at(s.p, s.u, s.z);
      if (planes.some((o, k) => k !== i && (c[0] * o.n[0] + c[1] * o.n[1] - o.c) * q.s[k] <= 0)) continue;
      // Zapfen sitzt auf der +Seite und ragt in die −Seite
      const tip = (r, L) => M.cylinder(L + 1, r, r - 0.4, 32).rotate([90, 0, s.p.angle]).translate([c[0] + s.p.n[0], c[1] + s.p.n[1], c[2]]);
      if (q.s[i] > 0) add.push(tip(PIN_R, PIN_L)); else sub.push(tip(PIN_R + S.tol, PIN_L + 0.4));
    }
    if (add.length) q.m = M.union([q.m, ...add]);
    if (sub.length) q.m = q.m.subtract(M.union(sub));
    const bits = q.m.decompose(); if (bits.length > 1) q.m = M.compose(bits.filter(b => b.volume() < 0 || b.volume() > 20));   // Krümel weg, Hohlräume (negativ) bleiben
  }

  const parts = [], push = (id, name, kind, m, dir = [0, 0, 0], count = 1) => {
    if (m.isEmpty()) return;
    const me = m.getMesh(), b = m.boundingBox();
    parts.push({ id, name, kind, dir, count, volume: m.volume(), size: [0, 1, 2].map(i => b.max[i] - b.min[i]), pos: me.vertProperties, np: me.numProp, tri: me.triVerts });
  };
  pieces.forEach((q, i) => {
    let d = [0, 0]; planes.forEach((p, k) => { d[0] += p.n[0] * q.s[k]; d[1] += p.n[1] * q.s[k]; }); const l = Math.hypot(...d) || 1;
    push('wand-' + (i + 1), (S.mode === 'direct' ? 'Formhälfte ' : S.mode === 'shell' ? 'Schale ' : 'Wand ') + (i + 1), 'wall', q.m, [d[0] / l, d[1] / l, 0]);
  });
  if (S.mode === 'direct' && planes.length !== 1) parts.forEach((p, i) => { p.name = 'Formteil ' + (i + 1); });

  let siliconeVol = 0;
  if (S.mode !== 'direct') {
    progress('Grundplatte bauen');
    const foot = S.mode === 'shell' ? body.slice(-LIP + 0.5) : body.slice(1), plate = CS.ofPolygons(foot.toPolygons().filter(p => area(p) > 0)).offset(3, 'Round', 2, 48);
    let base = plate.extrude(S.base).translate([0, 0, -LIP - S.base]).add(padShape.offset(-S.tol, 'Round', 2, 48).extrude(LIP + 0.5).translate([0, 0, -LIP - 0.5]));
    if (S.fused) base = base.add(model.trimByPlane([0, 0, 1], 0).translate([0, 0, -0.01]));
    push('grundplatte', S.fused ? 'Grundplatte mit Modell' : 'Grundplatte', 'base', base, [0, 0, -1]);
    silicone = inner.trimByPlane([0, 0, 1], 0).trimByPlane([0, 0, -1], -fillZ).subtract(model);
    siliconeVol = silicone.volume();
    push('silikon', 'Silikonform', 'silicone', silicone);
  }
  let clamps = 0;
  if (S.clamp === 'clip' && S.mode !== 'shell') {
    const list = spots.filter(s => s.kind === 'bolt'); clamps = list.length;
    const H = 14, th = 3, gi = ft + S.tol / 2, L = fw - 1;
    const clip = CS.ofPolygons([[[0, -gi - th], [L + th, -gi - th], [L + th, gi + th], [0, gi + th], [0, gi], [L, gi], [L, -gi], [0, -gi]]]).extrude(H, 0, 0, [1, 1], true);
    if (clamps) {
      push('klammer', 'Klammer', 'clamp', clip.translate([0, 0, H / 2]), [0, 0, 0], clamps);
      const all = M.compose(list.map(s => { const c = at(s.p, s.u - s.s * (fw / 2 - 1), s.z); return clip.rotate([0, 0, s.p.angle + (s.s < 0 ? 180 : 0)]).translate(c); }));
      push('klammern-ansicht', 'Klammern', 'clampview', all);
    }
  }
  push('modell', 'Modell', 'model', model);
  let uc = null;
  if (S.mode === 'direct' && planes.length === 1) { uc = undercut(voxelize(pos, bb, 2, 60), S.planes[0].angle, S.planes[0].offset); }
  if (S.mode === 'direct' && !planes.length) warn.push('Ohne Trennebene lässt sich das Gussteil nur entnehmen, wenn das Modell nach oben schmaler wird.');
  if (S.mode === 'box' && !planes.length) warn.push('Ohne Trennebene ist die Wand ein geschlossener Ring. Das Silikon muss nach oben herausgedrückt werden.');
  return { parts, warn, repaired, stats: { silicone: siliconeVol, cast: model.volume(), screws: S.clamp === 'screw' ? spots.filter(s => s.kind === 'bolt').length : 0, clamps, undercut: uc, fill: fillZ, height: top } };
}

/* ---------- Beispielmodell: kleiner Kauz ---------- */
export async function sampleOwl() {
  const W = await freshWasm(), { Manifold: M } = W; W.setCircularSegments(64);
  const e = (r, s, p, rot = [0, 0, 0]) => M.sphere(r).scale(s).rotate(rot).translate(p);
  const ear = x => M.cylinder(13, 6.5, 1.2, 48).rotate([0, x * 20, 0]).translate([x * 12, 0, 57]);
  const disc = x => M.cylinder(4, 9, 7.6, 64).rotate([90, 0, 0]).translate([x * 8.2, -15.2, 48]);
  const eye = x => e(4.6, [1, 0.6, 1], [x * 8, -19, 48]);
  const wing = x => e(17, [0.42, 0.85, 1.25], [x * 20.5, 2, 25], [0, x * -8, 0]);
  const foot = x => M.union([-4, 0, 4].map(k => e(3.4, [0.8, 1.5, 0.9], [x * 8 + k, -13.5, 2])));
  let o = M.union([e(22, [1, 0.92, 1.25], [0, 0, 24]), e(20, [1.06, 0.92, 0.88], [0, 0, 47]), ear(1), ear(-1), disc(1), disc(-1), eye(1), eye(-1), wing(1), wing(-1), foot(1), foot(-1),
    M.cylinder(8, 3.2, 0.6, 32).rotate([115, 0, 0]).translate([0, -16.5, 44])]);
  for (let r = 0; r < 4; r++) for (let k = -2; k <= 2; k++) {
    if (r % 2 && k === 2) continue;
    const x = (k + (r % 2 ? 0.5 : 0)) * 6, z = 32 - r * 6, q = 1 - (x / 22) ** 2 - ((z - 24) / 27.5) ** 2;
    if (q > 0 && Math.abs(x) < 13) o = o.add(e(3.1, [1, 0.45, 1.15], [x, -20.24 * Math.sqrt(q), z]));
  }
  o = o.trimByPlane([0, 0, 1], 0);
  const m = o.getMesh(), p = new Float32Array(m.triVerts.length * 3);
  for (let i = 0; i < m.triVerts.length; i++) for (let k = 0; k < 3; k++) p[3 * i + k] = m.vertProperties[m.triVerts[i] * m.numProp + k];
  return p;
}
