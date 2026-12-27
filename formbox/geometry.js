// Formbox – Geometriekern. Läuft im Web Worker und (für Tests) in Node.
// Alle Maße in mm, Z zeigt nach oben, das Modell steht auf z = 0 und ist in XY zentriert.
import Module from './vendor/manifold.js';
import { DEFAULTS } from './settings.js';
import wasm64 from './vendor/manifold-wasm.js';

const LIP = 3;          // so tief greift die Wand über das Podest der Grundplatte
const RIM = 5;          // Rand über dem Füllstand
const rad = a => a * Math.PI / 180;

export { DEFAULTS };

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
function peaks(g, _, sep, max) {   // höchste Stellen: dort sammelt sich Luft
  const { nx, ny, nz, s, h, ox, oy, oz } = g, H = new Float32Array(nx * ny).fill(-1e9), cand = [];
  for (let c = 0; c < nx * ny; c++) for (let z = nz - 1; z >= 0; z--) if (s[z * nx * ny + c]) { H[c] = z; break; }
  const r = Math.max(2, Math.round(sep / 2 / h)), seen = new Uint8Array(nx * ny);
  for (let c0 = 0; c0 < nx * ny; c0++) {   // zusammenhängende Plateaus gleicher Höhe
    if (seen[c0] || H[c0] < 0) continue; const cells = [c0], v = H[c0]; let ok = true; seen[c0] = 1;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k], x = c % nx, y = (c - x) / nx;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Y = y + b, d = Y * nx + X; if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue; if (H[d] > v) ok = false; else if (H[d] === v && !seen[d]) { seen[d] = 1; cells.push(d); } }
    }
    if (!ok) continue;
    const mx = cells.reduce((a, c) => a + c % nx, 0) / cells.length, my = cells.reduce((a, c) => a + Math.floor(c / nx), 0) / cells.length;
    let q = c0, dm = 1e9; for (const c of cells) { const e = (c % nx - mx) ** 2 + (Math.floor(c / nx) - my) ** 2; if (e < dm) { dm = e; q = c; } }
    const x = q % nx, y = Math.floor(q / nx); let top = true;
    for (let b = -r; b <= r && top; b++) for (let a = -r; a <= r; a++) { const X = x + a, Y = y + b; if (X >= 0 && Y >= 0 && X < nx && Y < ny && H[Y * nx + X] > v) { top = false; break; } }
    if (top) cand.push({ x: ox + x * h, y: oy + y * h, z: oz + v * h });
  }
  cand.sort((a, b) => b.z - a.z); const res = [];
  for (const p of cand) if (res.length < max && res.every(o => Math.hypot(o.x - p.x, o.y - p.y) >= sep)) res.push(p);
  return res;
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

/* ---------- Werkzeuge auf dem Voxelgitter ---------- */
const soup = m => {
  const g = m.getMesh(), o = new Float32Array(g.triVerts.length * 3), n = g.numProp;
  for (let i = 0; i < g.triVerts.length; i++) { const t = g.triVerts[i] * n; o[3 * i] = g.vertProperties[t]; o[3 * i + 1] = g.vertProperties[t + 1]; o[3 * i + 2] = g.vertProperties[t + 2]; }
  return o;
};
function signed(g, mask) {   // Abstand zur Oberfläche, innen positiv
  const out = edt(mask, 1, g.nx, g.ny, g.nz, g.h), ins = edt(mask, 0, g.nx, g.ny, g.nz, g.h);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1e4, ins[i]) - Math.min(1e4, out[i]);
  blur(out, g.nx, g.ny, g.nz); return out;
}
function iso(W, g, f, level, coarse = 1) {   // Körper { f > level }
  const d = sampler(g, f), { h } = g;
  return W.Manifold.levelSet(q => d(q[0], q[1], q[2]) - level, { min: [g.ox + h, g.oy + h, g.oz + h], max: [g.ox + (g.nx - 2) * h, g.oy + (g.ny - 2) * h, g.oz + (g.nz - 2) * h] }, Math.max(h, 0.6) * coarse).simplify(0.02);
}
export function cavityOf(g) {   // nach oben offener Hohlraum eines Gefäßes; oberhalb des Randes nach oben verlängert
  const { nx, ny, nz, s } = g, A = nx * ny, cav = new Uint8Array(s.length), st = new Int32Array(A), free = new Uint8Array(A).fill(1);
  let count = 0, topZ = -1;
  for (let z = nz - 1; z >= 0; z--) {
    const o = z * A, seen = new Uint8Array(A); let n = 0;
    const add = c => { if (!seen[c] && !s[o + c]) { seen[c] = 1; st[n++] = c; } };
    for (let x = 0; x < nx; x++) { add(x); add(A - 1 - x); } for (let y = 0; y < ny; y++) { add(y * nx); add(y * nx + nx - 1); }
    while (n) { const c = st[--n], x = c % nx; if (x) add(c - 1); if (x < nx - 1) add(c + 1); if (c >= nx) add(c - nx); if (c < A - nx) add(c + nx); }
    for (let c = 0; c < A; c++) { if (s[o + c]) free[c] = 0; else if (!seen[c] && free[c]) { cav[o + c] = 1; count++; if (topZ < 0) topZ = z; } }
  }
  for (let z = topZ + 1; topZ >= 0 && z < nz; z++) for (let c = 0; c < A; c++) cav[z * A + c] = cav[topZ * A + c];
  return { mask: cav, volume: count * g.h ** 3, rim: g.oz + topZ * g.h };
}
export function pockets(g, room, seed, dir, minVol = 6) {
  // Luftblasen: Stellen im Raum `room`, von denen Luft nicht waagerecht oder in Richtung dir (+1 oben, −1 unten) zur Öffnung `seed` kommt
  const { nx, ny, nz, h, ox, oy, oz } = g, A = nx * ny, E = new Uint8Array(room.length), st = new Int32Array(room.length); let n = 0;
  const from = dir > 0 ? nz - 1 : 0, end = dir > 0 ? -1 : nz;
  for (let z = from; z !== end; z -= dir) {
    const o = z * A, up = o + dir * A;
    const add = i => { if (room[i] && !E[i]) { E[i] = 1; st[n++] = i; } };
    for (let c = 0; c < A; c++) if (seed(c, z) || (z !== from && E[up + c])) add(o + c);
    while (n) { const i = st[--n], c = i - o, x = c % nx; if (x) add(i - 1); if (x < nx - 1) add(i + 1); if (c >= nx) add(i - nx); if (c < A - nx) add(i + nx); }
  }
  const res = [];
  for (let i0 = 0; i0 < room.length; i0++) if (room[i0] && !E[i0]) {
    const cells = []; E[i0] = 1; st[n++] = i0;
    while (n) { const i = st[--n]; cells.push(i); const x = i % nx, y = Math.floor(i / nx) % ny; for (const [ok, k] of [[x, i - 1], [x < nx - 1, i + 1], [y, i - nx], [y < ny - 1, i + nx], [i >= A, i - A], [i < room.length - A, i + A]]) if (ok && room[k] && !E[k]) { E[k] = 1; st[n++] = k; } }
    const vol = cells.length * h ** 3; if (vol < minVol || cells.length < 5) continue;
    let best = -1e9; for (const i of cells) best = Math.max(best, dir * Math.floor(i / A));
    const tip = cells.filter(i => dir * Math.floor(i / A) === best), mx = tip.reduce((a, i) => a + i % nx, 0) / tip.length, my = tip.reduce((a, i) => a + Math.floor(i / nx) % ny, 0) / tip.length;
    let c = tip[0], dm = 1e9; for (const i of tip) { const e = (i % nx - mx) ** 2 + (Math.floor(i / nx) % ny - my) ** 2; if (e < dm) { dm = e; c = i; } }
    res.push({ x: ox + (c % nx) * h, y: oy + (Math.floor(c / nx) % ny) * h, z: oz + dir * best * h, vol, area: tip.length * h * h, i: c });
  }
  return res.sort((a, b) => b.vol - a.vol);
}
function aligned(m, angle, tilt) {   // so drehen, dass die Normale der Trennebene auf +Y zeigt und das Modell auf z = 0 steht
  const q = m.rotate([0, 0, -angle]).rotate([-tilt, 0, 0]), lift = -q.boundingBox().min[2];
  return { m: q.translate([0, 0, lift]), back: x => x.translate([0, 0, -lift]).rotate([tilt, 0, 0]).rotate([0, 0, angle]) };
}
function clearUndercuts(W, model, p, detail) {   // Hinterschnitte zur Trennebene hin auffüllen
  const al = aligned(model, p.angle, p.tilt), pos = soup(al.m), b = bounds(pos), g = voxelize(pos, b, 4, detail), { nx, ny, nz, h, oy, s } = g, F = new Uint8Array(s.length); let n = 0;
  const mid = (p.cc - oy) / h;
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) for (const d of [1, -1]) {
    const at = y => (z * ny + y) * nx + x; let run = 0;
    for (let y = d > 0 ? ny - 1 : 0; d > 0 ? y >= mid : y < mid; y -= d) { const i = at(y); if (s[i]) run = 1; else if (run) { F[i] = 1; n++; } }
  }
  if (n * h ** 3 < 2) return { model, fill: null, volume: 0 };
  // etwas aufdicken, damit die Füllung sicher ins Modell greift
  const fill = al.back(iso(W, g, signed(g, F), -0.7 * h).trimByPlane([0, 0, 1], b.min[2]).trimByPlane([0, 0, -1], -b.max[2]));
  return { model: model.add(fill), fill, volume: n * h ** 3 };
}
export function trace(CS, art, width) {   // Graustufenbild (255 = Motiv) in Konturen umwandeln
  const { w, h, data } = art, v = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : data[y * w + x], next = new Map(), T = 127.5;
  const E = (x, y, e) => (y + 1) * (w + 2) * 2 + (x + 1) * 2 + e, pt = new Map();   // e 0: Kante nach rechts, 1: nach unten
  const edge = (x, y, e) => { const k = E(x, y, e); if (!pt.has(k)) { const a = v(x, y), b = e ? v(x, y + 1) : v(x + 1, y), t = (T - a) / (b - a); pt.set(k, e ? [x, y + t] : [x + t, y]); } return k; };
  const link = (a, b) => { const l = next.get(a); l ? l.push(b) : next.set(a, [b]); };
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const c = (v(x, y) > T ? 8 : 0) | (v(x + 1, y) > T ? 4 : 0) | (v(x + 1, y + 1) > T ? 2 : 0) | (v(x, y + 1) > T ? 1 : 0); if (!c || c === 15) continue;
    const t = () => edge(x, y, 0), b = () => edge(x, y + 1, 0), l = () => edge(x, y, 1), r = () => edge(x + 1, y, 1);
    const S = { 1: [[l, b]], 2: [[b, r]], 3: [[l, r]], 4: [[r, t]], 5: [[l, b], [r, t]], 6: [[b, t]], 7: [[l, t]], 8: [[t, l]], 9: [[t, b]], 10: [[t, l], [b, r]], 11: [[t, r]], 12: [[r, l]], 13: [[r, b]], 14: [[b, l]] }[c];
    for (const [p, q] of S) link(p(), q());
  }
  const polys = [], k = width / w;
  for (const s0 of next.keys()) { while (next.get(s0)?.length) { const p = []; let c = s0; do { p.push([(pt.get(c)[0] - w / 2) * k, (h / 2 - pt.get(c)[1]) * k]); c = next.get(c)?.pop(); } while (c !== undefined && c !== s0); if (p.length > 2) polys.push(p); } }
  return polys.length ? new CS(polys, 'EvenOdd').simplify(0.03) : null;
}

function walk(poly, step = 1) {   // geschlossenes Polygon in gleichmäßige Schritte teilen
  const out = []; let need = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); let k = need; while (k < L) { out.push([a[0] + (b[0] - a[0]) * k / L, a[1] + (b[1] - a[1]) * k / L]); k += step; } need = k - L; }
  return out;
}

/* ---------- Modell vorbereiten ---------- */
function prepare(W, model, S, warn, progress) {
  const { Manifold: M, CrossSection: CS } = W, box = () => { const b = model.boundingBox(); return b; };
  const vox = pad => { const p = soup(model), b = bounds(p); return voxelize(p, b, pad, S.detail); };
  if (S.shrink) model = model.scale(1 / (1 - S.shrink / 100));
  if (S.planter) {
    progress('Pflanzgefäß formen');
    const b = box(), cut = b.max[2] * S.planterCut / 100, g = vox(4), { nx, ny, nz, h, oz } = g, A = nx * ny, zc = Math.min(nz - 1, Math.max(0, Math.round((cut - oz) / h)));
    const f0 = g.s.slice(); for (let z = zc; z < nz; z++) f0.copyWithin(z * A, zc * A, (zc + 1) * A);
    const ins = edt(f0, 0, nx, ny, nz, h), m = new Uint8Array(f0.length);
    for (let z = nz - 1; z >= 0; z--) for (let c = 0; c < A; c++) { const i = z * A + c; m[i] = ins[i] > S.planterWall && oz + z * h > S.planterWall && (z === nz - 1 || m[i + A]) ? 1 : 0; }
    const hole = iso(W, g, signed(g, m), 0);
    if (hole.isEmpty() || hole.trimByPlane([0, 0, -1], -cut).volume() < 50) warn.push('Für einen Pflanzraum ist das Modell bei dieser Höhe und Wandstärke zu schmal.');
    else {
      model = model.trimByPlane([0, 0, -1], -cut).subtract(hole);
      if (S.drain > 0) { const q = hole.boundingBox(), sl = hole.slice(q.min[2] + 1), c = sl.isEmpty() ? null : sl.bounds(); if (c) model = model.subtract(M.cylinder(q.min[2] + 4, S.drain / 2, S.drain / 2, 48).translate([(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, -1])); }
    }
  }
  if (S.hollow) {
    progress('Modell aushöhlen');
    const g = vox(3), core = iso(W, g, signed(g, g.s), S.hollowWall);
    if (core.isEmpty() || core.volume() < 50) warn.push('Das Modell ist zu dünn zum Aushöhlen.');
    else {
      const q = core.boundingBox(), low = q.min[2] + 0.6; let sl = core.slice(low);
      // Öffnung überall innerhalb der Wand halten, auch wenn das Modell nach unten schmaler wird
      for (let k = 0; k <= 4; k++) sl = sl.intersect(model.slice(Math.max(0.05, low * k / 4)).offset(-S.hollowWall * 0.8, 'Round', 2, 32));
      model = model.subtract(core);
      if (sl.isEmpty()) warn.push('Unten ist kein Platz für eine Öffnung, der Hohlraum bleibt geschlossen.');
      else if (S.hollowOpen) model = model.subtract(sl.extrude(q.min[2] + 1.7).translate([0, 0, -1]));
      else { const c = sl.decompose().sort((a, b) => b.area() - a.area())[0].bounds(); model = model.subtract(M.cylinder(q.min[2] + 3, 2, 2, 32).translate([(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, -1])); }
    }
  }
  if (S.plinth) {
    progress('Sockel anfügen');
    const foot = CS.ofPolygons(model.slice(0.3).toPolygons().filter(p => area(p) > 0.5)), H = S.plinthH, n = Math.max(2, Math.ceil(H / 0.4)), lay = [];
    if (foot.isEmpty()) warn.push('Der Sockel braucht eine flache Standfläche.');
    else {
      const sl = Math.tan(rad(90 - S.plinthAngle));   // Neigung der Flanke zur Senkrechten
      for (let i = 0; i < n; i++) { const z = H * i / n, o = Math.max(0.2, S.plinthGrow - z * sl); lay.push(foot.offset(o, 'Round', 2, 48).extrude(H / n + (i < n - 1 ? 0.01 : 0.3)).translate([0, 0, z])); }
      model = model.translate([0, 0, H]).add(M.union(lay));
    }
  }
  if (S.skirt) {   // Masken, Reliefs, offene Rückseiten: alles unter dem Modell bis zur Platte auffüllen
    progress('Nach unten auffüllen');
    const b = box(), g = vox(3), A = g.nx * g.ny, F = new Uint8Array(g.s.length), z0 = Math.ceil((0.01 - g.oz) / g.h); let n = 0;
    for (let c = 0; c < A; c++) { let z = z0; while (z < g.nz && !g.s[z * A + c]) z++; if (z < g.nz) for (let k = 0; k < z; k++) { F[k * A + c] = 1; if (k >= z0) n++; } }
    if (n) model = model.add(iso(W, g, signed(g, F), -0.7 * g.h).trimByPlane([0, 0, 1], 0).trimByPlane([0, 0, -1], -b.max[2]));
  }
  if (S.seal > 0) {   // Spalten unter dem Rand schließen: alles, was knapp über der Platte schwebt, bis unten verlängern
    const lay = []; for (let z = 0.15; z < S.seal; z += 0.35) { const c = model.slice(z); if (!c.isEmpty()) lay.push(c.extrude(z + 0.02)); }
    if (lay.length) model = model.add(M.union(lay)).trimByPlane([0, 0, 1], 0);
  }
  if (S.sprue) {
    const g = vox(3), P = peaks(g, null, 12, 1)[0], r = S.sprueD / 2;
    if (P) model = model.add(M.cylinder(S.sprueH + 2, r, r * 1.5, 48).translate([P.x, P.y, P.z - 2]));
  }
  if (S.nx * S.ny > 1) {
    const b = box(), dx = b.max[0] - b.min[0] + S.pitch, dy = b.max[1] - b.min[1] + S.pitch, l = [];
    for (let i = 0; i < S.nx; i++) for (let j = 0; j < S.ny; j++) l.push(model.translate([(i - (S.nx - 1) / 2) * dx, (j - (S.ny - 1) / 2) * dy, 0]));
    model = M.compose(l);
  }
  return model;
}

/* ---------- Hauptfunktion ---------- */
export async function generate(pos0, settings, progress = () => {}) {
  const S = { ...DEFAULTS, ...settings }, warn = [], W = await freshWasm(), { Manifold: M, CrossSection: CS } = W, mode = S.mode;
  const w = S.wall, fw = S.flange, ft = S.flangeT;
  const vert = mode === 'protect' && S.protectDir === 'v', directLike = mode === 'direct' || mode === 'skin' || vert, poured = ['box', 'tray', 'shell', 'multi'].includes(mode);
  progress('Modell prüfen');
  let model, repaired = false;
  const rebuildMesh = () => { const b = bounds(pos0); return repair(W, voxelize(pos0, b, 3, S.detail, true), b); };
  if (S.safe) { model = rebuildMesh(); repaired = true; }
  else try { model = toManifold(W, pos0); } catch (e) {
    model = rebuildMesh(); repaired = true;
    if (!model.isEmpty()) warn.push('Das Netz war nicht geschlossen und wurde neu aufgebaut. Feine Details können weicher sein; ein höherer Detailgrad hilft.');
  }
  if (model.isEmpty()) throw new Error('Das Modell hat keinen geschlossenen Körper. Bitte im Slicer oder CAD reparieren und neu laden.');
  if (S.simplify > 0) model = model.simplify(S.simplify); else if (model.numTri() > 200000) model = model.simplify(0.03);

  const art = S.art ? trace(CS, S.art, S.textW) : null;
  const dirT = [Math.sin(rad(S.textAngle)), -Math.cos(rad(S.textAngle))];
  const prism = (len = 2000) => art.extrude(len).rotate([90, 0, S.textAngle]).translate([0, 0, S.textZ]);
  const stamp = body => {   // Schrift auf einer Außenfläche: der Körper selbst, um die Tiefe verschoben, begrenzt sie
    const d = S.textDepth;
    return S.textRaised ? body.add(prism().intersect(body.translate([dirT[0] * d, dirT[1] * d, 0]))) : body.subtract(prism().subtract(body.translate([-dirT[0] * d, -dirT[1] * d, 0])));
  };

  if (S.hollow && ['direct', 'slip'].includes(mode)) { S.hollow = false; warn.push('Aushöhlen wirkt bei diesem Verfahren nicht, weil ein loser Kern in der Form entstünde.'); }
  model = prepare(W, model, S, warn, progress);
  if (art && S.textOn === 'model') model = stamp(model);
  if (vert) { S.gap = S.clearance + Math.max(3, w); S.outline = 'close'; S.clear = true; }
  const half = model.boundingBox().max[2] / 2;
  const planes = (mode === 'tray' || mode === 'fixture' || (mode === 'protect' && !vert) ? [] : mode === 'slip' ? (S.planes.length ? S.planes.slice(0, 1) : [{ angle: 0, offset: 0 }]) : S.planes)
    .map(p => {
      // Ebene mit eigenem Koordinatensystem: u waagerecht, v nach oben, n die Normale. Geneigte Ebenen drehen um die Modellmitte.
      const a = rad(p.angle), tilt = directLike ? p.tilt || 0 : 0, k = rad(tilt), u = [Math.cos(a), Math.sin(a), 0], v = [Math.sin(a) * Math.sin(k), -Math.cos(a) * Math.sin(k), Math.cos(k)], n = [-Math.sin(a) * Math.cos(k), Math.cos(a) * Math.cos(k), Math.sin(k)];
      const cc = p.offset + n[2] * half;
      return { u, v, n, c: p.offset, cc, angle: p.angle, tilt, fwd: [...u, 0, ...v, 0, -n[0], -n[1], -n[2], 0, n[0] * cc, n[1] * cc, n[2] * cc, 1], inv: [u[0], v[0], -n[0], 0, u[1], v[1], -n[1], 0, u[2], v[2], -n[2], 0, 0, 0, cc, 1] };
    });
  let clearFill = null;
  if (S.clear && (vert || ['direct', 'slip', 'skin', 'multi'].includes(mode))) {
    if (planes.length === 1) {
      progress('Hinterschnitte entfernen');
      const c = clearUndercuts(W, model, planes[0], S.detail);
      if (mode === 'multi') clearFill = c.fill; else if (vert) clearFill = c.fill && c.model; else if (c.fill) { model = c.model; warn.push(`Hinterschnitte aufgefüllt: ${(c.volume / 1000).toFixed(1).replace('.', ',')} ml. Das Gussteil ist an diesen Stellen etwas voller als das Modell.`); }
    } else warn.push('Hinterschnitte lassen sich nur mit genau einer Trennebene automatisch entfernen.');
  }
  if (model.isEmpty()) throw new Error('Nach den Änderungen bleibt vom Modell nichts übrig. Bitte die Werkzeuge im Reiter Modell prüfen.');
  let pos = soup(model); const bb = bounds(pos), top = bb.max[2]; let castVol = model.volume(), t = S.gap;
  const grid = pad => voxelize(pos, bb, pad, S.detail);

  const at = (p, u, z) => [p.u[0] * u + p.n[0] * p.c, p.u[1] * u + p.n[1] * p.c, z];
  const pt = (p, u, v) => [0, 1, 2].map(i => p.u[i] * u + p.v[i] * v + p.n[i] * p.cc), side = (p, q) => q[0] * p.n[0] + q[1] * p.n[1] + q[2] * p.n[2] - p.cc;
  const parts = [], push = (id, name, kind, m, dir = [0, 0, 0], count = 1) => {
    if (!m || m.isEmpty()) return;
    const me = m.getMesh(), b = m.boundingBox();
    parts.push({ id, name, kind, dir, count, volume: m.volume(), size: [0, 1, 2].map(i => b.max[i] - b.min[i]), pos: me.vertProperties, np: me.numProp, tri: me.triVerts });
  };
  const onto = m => m.add(m.slice(0.02).extrude(0.32).translate([0, 0, -0.3]));   // Modell sicher mit der Platte darunter verschmelzen
  const crumbs = m => { const bits = m.decompose(); return bits.length > 1 ? M.compose(bits.filter(b => b.volume() < -0.01 || b.volume() > 20)) : m; };
  // Silikon kommt nur dorthin, wo es von oben hineinläuft: das Innere hohler Modelle bleibt leer
  const reach = m => { const l = m.decompose(), k = l.filter(b => b.volume() < 0 || b.boundingBox().max[2] > fillZ - 0.1); return k.length && k.length < l.length ? M.compose(k) : m; };
  const round = c => CS.ofPolygons(c.toPolygons().filter(p => area(p) > 0));   // Umriss ohne Löcher
  if (S.roto && !['skin', 'slip', 'fixture', 'protect'].includes(mode)) {   // Rotationsguss: nur die Wandschicht zählt als Material
    const gr = voxelize(pos, bb, 2, Math.max(S.detail, 100)), f = signed(gr, gr.s); let n = 0; for (let i = 0; i < f.length; i++) if (f[i] > S.rotoWall) n++;
    castVol = Math.max(0, castVol - n * gr.h ** 3);
  }
  const finish = stats => ({ parts, warn, repaired, stats: { silicone: 0, cast: castVol, screws: 0, clamps: 0, undercut: null, traps: 0, height: top, ...stats } });
  const keySpots = (g, f, p, r, inside, max = 6) => {   // Passmarken: Punkte auf der Trennebene mit genug Material ringsum
    const d = sampler(g, f), R = Math.hypot(g.nx, g.ny) * g.h / 2, c = [], hi = top + t;
    for (let u = -R; u < R; u += 1.5) for (let z = r + 2; z < hi - r; z += 1.5) {
      const q = at(p, u, z), e = Math.min(-d(q[0], q[1], z), inside(q[0], q[1], z));
      if (e > r + 1 && planes.every(o => o === p || Math.abs(q[0] * o.n[0] + q[1] * o.n[1] - o.c) > r + 2)) c.push({ q, u, z, e });
    }
    c.sort((a, b) => b.e - a.e); const res = [];
    // abwechselnd links und rechts, möglichst weit auseinander
    while (c.length && res.length < max) { let k = 0, best = -1; c.forEach((o, i) => { const m = res.length ? Math.min(...res.map(x => Math.hypot(x.u - o.u, x.z - o.z))) : o.e; if (m > best) { best = m; k = i; } }); if (res.length && best < 4 * r) break; res.push(c[k]); }
    return res;
  };
  const polyDist = cs => { const L = cs.toPolygons(); return (x, y) => { let m = 1e9; for (const p of L) for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const ax = p[j][0], ay = p[j][1], bx = p[i][0] - ax, by = p[i][1] - ay, k = Math.min(1, Math.max(0, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1))); m = Math.min(m, Math.hypot(x - ax - k * bx, y - ay - k * by)); } let ins = false; for (const p of L) for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) ins = !ins; return ins ? m : -m; }; };

  /* ----- Halterung ----- */
  if (mode === 'fixture') {
    progress('Aufnahme formen');
    const g = grid(S.clearance + 3), A = g.nx * g.ny, F = g.s.slice(); for (let i = A; i < F.length; i++) if (F[i - A]) F[i] = 1;   // nach oben frei: Teil lässt sich einsetzen
    const cut = iso(W, g, signed(g, F), -S.clearance), hh = Math.min(S.fixH, top * 0.9), o = outlineOf(W, model, S, bb, t), b = o.bounds();
    let body = o.extrude(hh + S.base).translate([0, 0, -S.base]);
    if (art && S.textOn === 'wall') body = stamp(body);
    if (S.fixHoles) {
      const e = 12, r = CS.square([b.max[0] - b.min[0] + 2 * e - 8, b.max[1] - b.min[1] + 2 * e - 8], true).offset(4, 'Round', 2, 48).translate([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2]);
      const holes = [[b.min[0], b.min[1]], [b.max[0], b.min[1]], [b.min[0], b.max[1]], [b.max[0], b.max[1]]].map(([x, y], i) => M.cylinder(S.base + 2, S.screw / 2, S.screw / 2, 32).translate([x + (i % 2 ? e / 2 : -e / 2), y + (i > 1 ? e / 2 : -e / 2), -S.base - 1]));
      body = body.add(r.extrude(S.base).translate([0, 0, -S.base])).subtract(M.union(holes));
    }
    if (S.fixGrip) body = body.subtract(M.cylinder(b.max[1] - b.min[1] + 80, 9, 9, 48, true).rotate([90, 0, 0]).scale([1, 1, 1]).translate([(b.min[0] + b.max[0]) / 2, 0, hh + 2]));
    body = body.subtract(cut.trimByPlane([0, 0, 1], 0).add(model));
    if (art && S.textOn === 'base') body = body.subtract(art.mirror([1, 0]).extrude(S.textDepth + 1).translate([0, 0, -S.base - 1]));
    push('halterung', 'Halterung', 'wall', body, [0, 0, -1]); push('modell', 'Modell', 'model', model);
    return finish({ cast: 0 });
  }

  /* ----- Schutzbox ----- */
  if (mode === 'protect' && !vert) {
    progress('Schutzbox formen');
    const c = S.clearance, zs = Math.round(top * S.splitZ / 100 * 10) / 10, g = grid(c + 4), A = g.nx * g.ny, nz = g.nz, F = g.s.slice(), k = Math.min(nz - 2, Math.max(1, Math.round((zs - g.oz) / g.h)));
    for (let z = 1; z < k; z++) for (let i = 0; i < A; i++) if (F[(z - 1) * A + i]) F[z * A + i] = 1;
    for (let z = nz - 2; z >= k; z--) for (let i = 0; i < A; i++) if (F[(z + 1) * A + i]) F[z * A + i] = 1;
    const room = iso(W, g, signed(g, F), -c), ww = Math.max(3, w), o = outlineOf(W, model, S, bb, c + ww), lo = -c - ww, hi = top + c + ww;
    let body = o.extrude(hi - lo).translate([0, 0, lo]);
    if (art && S.textOn === 'wall') body = stamp(body);
    if (S.bands) { const b = o.bounds(), dx = (b.max[0] - b.min[0]) / 4, mx = (b.min[0] + b.max[0]) / 2, ring = body.subtract(o.offset(-1.2, 'Round').extrude(hi - lo - 2.4).translate([0, 0, lo + 1.2])); body = body.subtract(M.union([-dx, dx].map(x => M.cube([7, 4000, 4000], true).translate([mx + x, 0, 0]).intersect(ring)))); }
    body = body.subtract(room.add(model));
    const ring = (a, b, h) => o.offset(a, 'Round').subtract(o.offset(b, 'Round')).extrude(h).translate([0, 0, zs - 0.01]);
    let [up, low] = body.splitByPlane([0, 0, 1], zs);
    low = low.add(ring(-ww / 2 - S.tol / 2 - (S.bands ? 0.4 : 0), -ww, 2.5).subtract(room)); up = up.subtract(ring(-ww / 2 + S.tol / 2 - (S.bands ? 0.4 : 0), -ww - 0.5, 2.9));
    if (art && S.textOn === 'base') low = low.subtract(art.mirror([1, 0]).extrude(S.textDepth + 1).translate([0, 0, lo - 1]));
    push('unterteil', 'Unterteil', 'base', crumbs(low), [0, 0, -1]); push('oberteil', 'Oberteil', 'wall', crumbs(up), [0, 0, 1.6]); push('modell', 'Modell', 'model', model);
    return finish({ cast: 0 });
  }

  /* ----- Gipsform für Schlickerguss ----- */
  if (mode === 'slip') {
    progress('Gipsform berechnen');
    const p = planes[0]; let m = model.rotate([0, 0, -p.angle]);
    let q = soup(m), b = bounds(q), g = voxelize(q, b, 4, S.detail); const cv = cavityOf(g);
    if (cv.volume > 200) {   // Gefäße massiv machen: der Hohlraum entsteht beim Schlickerguss von selbst
      m = m.add(iso(W, g, signed(g, cv.mask), -1.2 * g.h).trimByPlane([0, 0, -1], -cv.rim)); q = soup(m); b = bounds(q);
    }
    let mouth = round(m.slice(b.max[2] - 0.4)); if (mouth.area() < 80) { const c = mouth.isEmpty() ? { min: [0, 0], max: [0, 0] } : mouth.bounds(); mouth = CS.circle(S.funnel / 2, 64).translate([(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2]); }
    const n = 8, H = S.spare, lay = []; for (let i = 0; i < n; i++) lay.push(mouth.offset(0.01 + i * H / n * 0.25, 'Round', 2, 48).extrude(H / n + 0.02).translate([0, 0, b.max[2] - 1.5 + (H + 1.5) * i / n]));
    const full = m.add(M.union(lay).add(mouth.extrude(H + 1.4).translate([0, 0, b.max[2] - 1.5]))), z0 = -t, z1 = b.max[2] + H - 0.5;
    if (p.c <= b.min[1] || p.c >= b.max[1]) throw new Error('Die Trennebene liegt außerhalb des Modells. Bitte den Versatz verkleinern.');
    const v0 = b.min[1] - t, v1 = b.max[1] + t;
    // Umriss der Gipsform von vorn: folgt der Silhouette, steht unten flach
    const sil = round(full.rotate([-90, 0, 0]).project()), R = (x0, x1, a, c) => CS.square([x1 - x0, c - a]).translate([x0, a]);
    let o = S.outline === 'rect' ? R(b.min[0] - t, b.max[0] + t, z0, z1) : round(sil.simplify(0.05).offset(t + S.smooth, 'Round', 2, 64)).offset(-S.smooth, 'Round', 2, 64);
    const fb = round(m.slice(0.3)).bounds(); o = o.add(R(fb.min[0] - t * 0.7, fb.max[0] + t * 0.7, z0, 2)).intersect(R(-1e3, 1e3, z0, z1)).simplify(0.03);
    const along = (cs, y0, y1) => cs.extrude(y1 - y0).rotate([90, 0, 0]).translate([0, y1, 0]);
    let foot = null, pl = along(o, v0, v1).subtract(full);
    if (S.slipFoot) {   // dritter Gipsteil: Stopfen unter dem Fuß, formt auch hohle Standringe ab
      const f0 = round(m.slice(0.3)), wide = f0.offset(3, 'Round', 2, 48), n2 = 6, l = [];
      for (let i = 0; i < n2; i++) l.push(wide.offset((n2 - 1 - i) * 0.4, 'Round', 2, 48).extrude(t / n2 + (i < n2 - 1 ? 0.01 : 0)).translate([0, 0, z0 + t * i / n2]));   // unten weiter: rutscht nicht nach innen
      foot = M.union(l).add(f0.offset(-0.4, 'Round').extrude(8.01).translate([0, 0, -0.01])).subtract(full); foot = foot.decompose().sort((x, y) => y.volume() - x.volume())[0]; pl = pl.subtract(foot);
    }
    let [A, B] = pl.splitByPlane([0, 1, 0], p.c);
    // Passmarken entlang der Kontur
    const r = Math.min(5, t / 3), cavity2 = full.rotate([-90, 0, 0]).slice(p.c), blocked = cavity2.offset(r + 2, 'Round').add(foot ? foot.rotate([-90, 0, 0]).slice(p.c).offset(r + 2, 'Round') : CS.square(0.01)), keys = [];
    for (const poly of o.offset(-r - 3, 'Round', 2, 48).toPolygons().filter(q => area(q) > 0)) { const w1 = walk(poly); for (let k = 0, last = -99; k < w1.length; k++) { const c = w1[k]; if (k - last < 28 || c[1] > z1 - r - 2) continue; if (blocked.intersect(CS.circle(0.2, 8).translate(c)).isEmpty() && keys.every(e => Math.hypot(e[0] - c[0], e[1] - c[1]) > 4 * r)) { keys.push(c); last = k; } } }
    if (keys.length < 2) warn.push('Für Passmarken ist wenig Platz. Eine größere Gipsstärke hilft.');
    const dome = e => M.union(keys.map(k => M.sphere(r + e, 48).scale([1, 0.7, 1]).translate([k[0], p.c, k[1]])));
    if (keys.length) { A = A.add(dome(0).trimByPlane([0, -1, 0], -p.c - 0.5)); B = B.subtract(dome(S.tol)); }
    A = crumbs(A); B = crumbs(B); const ob = o.bounds(), W2 = ob.max[0] - ob.min[0] + 2 * w + 15;
    const lay0 = (m, rot) => { const c = m.rotate(rot), k = c.boundingBox(); return c.translate([-(k.min[0] + k.max[0]) / 2, -(k.min[1] + k.max[1]) / 2, -k.min[2]]); };
    const tray = (h, sgn) => {   // Boden an der Trennfläche, Rückseite offen zum Eingießen
      const deep = w + r * 0.7, c = sgn > 0 ? along(o.offset(w, 'Round', 2, 48), p.c - deep, v1) : along(o.offset(w, 'Round', 2, 48), v0, p.c + deep);
      return lay0(crumbs(c.subtract(h.add(along(o, sgn > 0 ? v1 - 0.5 : v0 - 1, sgn > 0 ? v1 + 1 : v0 + 0.5)))), [sgn > 0 ? 90 : -90, 0, 0]);
    };
    let TA = tray(A, 1), TB = tray(B, -1);
    if (art && S.textOn === 'base') TA = TA.subtract(art.mirror([1, 0]).extrude(S.textDepth + 1).translate([0, 0, -1]));
    push('giesskasten-1', 'Gießkasten für Gipshälfte 1', 'wall', TA.translate([-W2 / 2, 0, 0])); push('giesskasten-2', 'Gießkasten für Gipshälfte 2', 'wall', TB.translate([W2 / 2, 0, 0]));
    const dy = z1 - z0 + 30; push('gipshaelfte-1', 'Gipshälfte 1 (zum Abformen in Silikon)', 'frame', lay0(A, [90, 0, 0]).translate([-W2 / 2, dy, 0])); push('gipshaelfte-2', 'Gipshälfte 2 (zum Abformen in Silikon)', 'frame', lay0(B, [-90, 0, 0]).translate([W2 / 2, dy, 0]));
    if (foot) {
      const k = foot.boundingBox(), ring = round(foot.slice(z0 + 0.1)), cup = ring.offset(w, 'Round', 2, 48).extrude(k.max[2] + w - z0).translate([0, 0, z0]).subtract(foot.add(ring.extrude(1).translate([0, 0, z0 - 0.9])));
      push('giesskasten-fuss', 'Gießkasten für den Gipsfuß', 'wall', lay0(crumbs(cup), [180, 0, 0]).translate([W2 * 1.35, 0, 0])); push('gipsfuss', 'Gipsfuß (zum Abformen in Silikon)', 'frame', lay0(foot, [180, 0, 0]).translate([W2 * 1.35, dy, 0]));
    }
    push('modell', 'Modell', 'model', model.translate([0, -(z1 - z0) / 2 - 40 - (bb.max[1] - bb.min[1]) / 2, 0]));
    return finish({ cast: A.volume() + B.volume() + (foot ? foot.volume() : 0), undercut: undercut(voxelize(pos, bb, 2, 60), planes[0].angle, p.c) });
  }

  /* ----- Luftblasen unter dem Modell ----- */
  let g = null, traps = 0, pillars = null;
  if (poured && S.pillars) {
    progress('Luftblasen suchen');
    const gg = grid(5), A = gg.nx * gg.ny, room = new Uint8Array(gg.s.length), kz = Math.ceil((0.01 - gg.oz) / gg.h);
    for (let i = kz * A; i < room.length; i++) room[i] = gg.s[i] ? 0 : 1;
    const l = pockets(gg, room, (c, z) => z === gg.nz - 1, 1).slice(0, 12); traps = l.length;
    if (l.length) {
      pillars = M.union(l.map(q => { let i = q.i; while (i >= kz * A && room[i]) i -= A; const lo = i >= kz * A ? gg.oz + Math.floor(i / A) * gg.h - 1 : 0, r = Math.min(4, Math.max(1.5, Math.sqrt(q.area / Math.PI))); 
        const H = q.z + 2 * gg.h - lo, rod = Math.max(1.5, r * 0.5), head = 2 * gg.h + 1.5;   // schlanker Stab, breiter Kopf mit 45°-Übergang
        if (r - rod < 0.2 || H < head + r) return M.cylinder(H, r, r, 32).translate([q.x, q.y, lo]);
        const c = r - rod; return M.union([M.cylinder(H - head - c + 0.01, rod, rod, 32), M.cylinder(c + 0.01, rod, r, 32).translate([0, 0, H - head - c]), M.cylinder(head, r, r, 32).translate([0, 0, H - head])]).translate([q.x, q.y, lo]); }));
      model = model.add(pillars); pos = soup(model);
      warn.push(`${l.length === 1 ? 'Eine Luftfalle' : l.length + ' Luftfallen'} unter dem Modell gefunden und mit Stützen verschlossen. Die Stützen am Abguss abschneiden.`);
    }
  }

  /* ----- Kern für Gefäße ----- */
  let coreCut = null, core = null;
  const cavity = pad => { const gg = grid(pad), c = cavityOf(gg); if (c.volume < 200) { warn.push('Kein nach oben offener Hohlraum gefunden, deshalb gibt es keinen Kern. Das Gefäß muss mit der Öffnung nach oben stehen.'); return null; } return { gg, c }; };

  let inner, outer, out2 = null, in2 = null, z0, z1, padShape = null, silicone = null, fillZ = 0, plateHint = null;
  const flanges = [], spots = [], cuts = [], adds = [], beads = [], avoid = []; let flangeTop = null;

  if (mode === 'shell') {
    progress('Schale berechnen');
    const open = S.shellTop === 'open', rib = S.shellRibs ? S.ribD : 0;
    g = grid(t + w + rib + (open ? 14 : 3));
    const { nx, ny, nz, h } = g, F = g.s.slice(), A = nx * ny;
    z0 = -LIP; z1 = open ? top + t + 8 : top + t + w; fillZ = open ? top + t + 5 : top + t;
    if (open) for (const q of peaks(g, null, 2 * t + 8, 5)) {   // offene Kamine über den höchsten Stellen: Einguss, Entlüftung und später Standfüße
      const R = Math.max(2, S.funnel / 2 - t); for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (Math.hypot(g.ox + x * h - q.x, g.oy + y * h - q.y) <= Math.max(R, h)) for (let z = Math.round((q.z - g.oz) / h); z < nz; z++) F[z * A + y * nx + x] = 1;
    }
    for (let z = nz - 2; z >= 0; z--) for (let c = 0; c < A; c++) if (F[(z + 1) * A + c]) F[z * A + c] = 1;   // nach unten auffüllen: Schale lässt sich immer abheben
    const f = edt(F, 1, nx, ny, nz, h); blur(f, nx, ny, nz); const d = sampler(g, f);
    const level = (L, cut, hi) => {
      const e = L + 2 * h;
      const b = M.levelSet(q => L - d(q[0], q[1], q[2]), { min: [bb.min[0] - e, bb.min[1] - e, g.oz], max: [bb.max[0] + e, bb.max[1] + e, Math.min(g.oz + (nz - 1) * h, open ? z1 + 4 : top + e)] }, Math.max(h, 0.8)).trimByPlane([0, 0, 1], cut).simplify(0.02);
      return hi === undefined ? b : b.trimByPlane([0, 0, -1], -hi);
    };
    inner = level(t, -LIP - 1.5, open ? z1 + 2 : undefined); progress('Außenwand berechnen'); outer = level(t + w, -LIP - 1, open ? z1 : undefined);
    if (rib) {   // Versteifungsrippen im Silikon: quer zur ersten Trennebene, damit sich die Schalen gerade abziehen lassen
      progress('Rippen berechnen');
      const a = planes.length ? planes[0].angle : 0, far = Math.hypot(nx, ny) * h, k = Math.floor(far / 2 / S.ribGap), slabs = wd => { const l = []; for (let i = -k; i <= k; i++) l.push(M.cube([wd, 2 * far, 2 * far], true).translate([i * S.ribGap, 0, 0]).rotate([0, 0, a])); return M.union(l); };
      outer = outer.add(level(t + rib + w, -LIP - 1, open ? z1 : undefined).intersect(slabs(S.ribW + 2 * w))); inner = inner.add(level(t + rib, -LIP - 1.5, open ? z1 + 2 : undefined).intersect(slabs(S.ribW)));
    }
    padShape = inner.slice(-LIP + 0.5); flangeTop = open ? z1 : top + t + w + fw + 5;
  } else {
    progress('Umriss berechnen');
    const close = directLike && S.outline === 'close', reachOut = mode === 'skin' ? t + S.skin : t, o2 = close ? null : outlineOf(W, model, S, bb, reachOut);
    in2 = o2; out2 = close || directLike ? o2 : o2.offset(w, 'Round', 2, 64);
    if (directLike) {
      const open = !vert && (mode === 'skin' || S.pour === 'bottom');
      z0 = open ? 0 : -t; z1 = top + t + (mode === 'skin' ? S.skin : 0);
      if (close) {   // Außenseite folgt dem Modell; das obere Drittel wird bis zur Standfläche hochgezogen, damit die Form auch umgedreht steht
        const gg = grid(reachOut + 4), { nx, ny, nz, h } = gg, F = gg.s.slice(), A = nx * ny, kz = Math.min(nz - 1, Math.round((top * 0.65 - gg.oz) / h));
        if (!vert) for (let c = 0; c < A; c++) { let k = nz - 1; while (k >= kz && !F[k * A + c]) k--; if (k >= kz) for (let z = k; z < nz; z++) F[z * A + c] = 1; }
        for (let z = nz - 2; z >= 0; z--) for (let c = 0; c < A; c++) if (F[(z + 1) * A + c]) F[z * A + c] = 1;
        outer = iso(W, gg, signed(gg, F), -reachOut).trimByPlane([0, 0, 1], z0).trimByPlane([0, 0, -1], -z1);
      } else outer = out2.extrude(z1 - z0).translate([0, 0, z0]);
      if (vert) { const m2 = clearFill || model, q = soup(m2), gs = voxelize(q, bb, S.clearance + 4, S.detail); inner = iso(W, gs, signed(gs, gs.s), -S.clearance).add(m2); }
      else if (mode === 'skin') { progress('Hautstärke berechnen'); const gs = grid(S.skin + 4); inner = iso(W, gs, signed(gs, gs.s), -S.skin).trimByPlane([0, 0, 1], -1); inner = inner.add(round(inner.slice(0.2)).extrude(1.2).translate([0, 0, -1])); }
      else inner = model;
      if (S.core && mode === 'direct') {
        const k = cavity(t + 6);
        if (k) {
          progress('Kern formen');
          const K = iso(W, k.gg, signed(k.gg, k.c.mask), -1.2 * k.gg.h).trimByPlane([0, 0, -1], -(k.c.rim + 1)), col = round(K.slice(k.c.rim - 0.5)), cap = col.offset(6, 'Round', 2, 48);
          coreCut = K.add(col.offset(S.tol, 'Round', 2, 48).extrude(z1 - k.c.rim + 2).translate([0, 0, k.c.rim - 0.5]));
          core = K.add(col.extrude(z1 - k.c.rim + 0.6).translate([0, 0, k.c.rim - 0.5])).subtract(model).add(cap.extrude(4).translate([0, 0, z1]));
          const bits = core.decompose(); if (bits.length > 1) core = bits.sort((a, b) => b.volume() - a.volume())[0];
          if (S.pour === 'top') warn.push('Mit Kern füllst du besser durch die offene Unterseite, der Trichter würde den Kern durchbohren.');
        }
      }
    } else {
      z0 = -LIP; fillZ = top + t; z1 = fillZ + RIM;
      const K = { off: null, grip: [0.2, 30], balance: [0.35, 22], save: [0.5, 15], custom: [Math.min(0.7, S.ribD / t), S.ribGap, S.ribW / 2] }[S.channels];
      if (K) {
        const loop = o2.toPolygons().sort((a, b) => area(b) - area(a))[0], ribs = [], dep = K[0] * t, r = Math.max(K[2] || dep * 1.2, dep * 0.6), sink = Math.max(-dep * 0.4, r - dep);
        let len = 0; for (let i = 0; i < loop.length; i++) { const b = loop[(i + 1) % loop.length]; len += Math.hypot(b[0] - loop[i][0], b[1] - loop[i][1]); }
        const n = Math.max(3, Math.round(len / Math.max(K[1], 2.4 * r))), step = len / n; let next = step / 2, run = 0;
        for (let i = 0; i < loop.length; i++) {
          const a = loop[i], b = loop[(i + 1) % loop.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!L) continue;
          while (next <= run + L) {
            const k = (next - run) / L, nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L, q = [a[0] + (b[0] - a[0]) * k + nx * sink, a[1] + (b[1] - a[1]) * k + ny * sink];
            if (planes.every(p => Math.abs(q[0] * p.n[0] + q[1] * p.n[1] - p.c) > r + 2)) ribs.push(CS.circle(r, 40).translate(q));
            next += step;
          }
          run += L;
        }
        if (ribs.length) in2 = o2.subtract(CS.union(ribs));
      }
      outer = out2.extrude(z1 - z0).translate([0, 0, z0]);
      inner = in2.extrude(z1 - z0 + 2).translate([0, 0, z0 - 1]);
      if (K && S.ribsH) {   // waagerechte Rippen mit 45°-Flanken, ohne Stützen druckbar
        const dep = Math.min(K[0] * t, 5), n = Math.max(1, Math.floor(fillZ / Math.max(K[1] * 1.3, 2 * dep + 6))), rings = [];
        for (let i = 1; i <= n; i++) for (let k = -dep; k < dep - 0.01; k += 0.5) { const e = dep - Math.abs(k + 0.25); if (e > 0.1) rings.push(o2.offset(0.5, 'Round').subtract(o2.offset(-e, 'Round', 2, 48)).extrude(0.51).translate([0, 0, fillZ * i / (n + 1) + k])); }
        inner = inner.subtract(M.union(rings));
      }
      padShape = in2;
      if (mode !== 'tray') cuts.push(in2.offset(0.5, 'Round', 2, 32).extrude(0.6).translate([0, 0, fillZ - 0.3]));   // Füllstandsrille
      else cuts.push(in2.offset(0.5, 'Round', 2, 32).extrude(0.6).translate([0, 0, fillZ - 0.3]));
      if (S.core && (mode === 'box' || mode === 'multi')) {
        const k = cavity(t + 6);
        if (k) {
          progress('Kern formen');
          core = iso(W, k.gg, signed(k.gg, k.c.mask), t * S.coreGap / 100).trimByPlane([0, 0, -1], -(k.c.rim - 1));
          const col = core.isEmpty() ? null : round(core.slice(k.c.rim - 1.5));
          if (!col || col.isEmpty() || core.volume() < 100) { core = null; warn.push('Der Hohlraum ist zu eng für einen Kern. Silikonstärke im Hohlraum verkleinern.'); }
          else {
            const c = col.bounds(), a = planes.length ? planes[0].angle + 90 : 0, cx = (c.min[0] + c.max[0]) / 2, cy = (c.min[1] + c.max[1]) / 2;
            // Steg liegt oben auf der Wand, zwei Nasen halten ihn innen in Position
            const R = 600, strip = CS.square([R, 16], true).rotate(a).translate([cx, cy]), bar = out2.offset(3, 'Round', 2, 32).intersect(strip), nose = round(o2.offset(-S.tol, 'Round', 2, 32)).subtract(o2.offset(-3, 'Round', 2, 32)).intersect(CS.square([R, 12], true).rotate(a).translate([cx, cy])).intersect(in2.offset(-S.tol, 'Round', 2, 32));
            core = M.union([core, col.extrude(z1 - k.c.rim + 2).translate([0, 0, k.c.rim - 1.5]), bar.extrude(4).translate([0, 0, z1]), nose.extrude(3.01).translate([0, 0, z1 - 3])]);
            const bits = core.decompose(); if (bits.length > 1) core = bits.sort((x, y) => y.volume() - x.volume())[0];
          }
        }
      }
    }
    flangeTop = z1;
  }

  // Einguss und Entlüftung
  const topPour = (mode === 'shell' && S.shellTop === 'funnel') || mode === 'skin' || (mode === 'direct' && S.pour === 'top');
  if (topPour) {
    progress('Einguss setzen');
    g = g || grid(3);
    const pk = peaks(g, null, 12, 6), P = pk[0], r = S.funnel / 2, shell = mode === 'shell';
    if (P) {
      const fx = P.x + S.funnelX, fy = P.y + S.funnelY; let hz = P.z;
      if (S.funnelX || S.funnelY) { const i = Math.round((fy - g.oy) / g.h) * g.nx + Math.round((fx - g.ox) / g.h); hz = -1; for (let z = g.nz - 1; z >= 0; z--) if (g.s[z * g.nx * g.ny + i]) { hz = g.oz + z * g.h; break; } if (hz < 0) { hz = P.z; warn.push('Der Trichter liegt neben dem Modell. Bitte die Verschiebung verkleinern.'); } }
      const ex = mode === 'skin' ? S.skin : 0, under = shell ? hz + t - 2 : hz + ex - 1.5, roof = shell ? P.z + t + w : z1, R = r * 2, hh = Math.max(12, R), neck = shell ? r : Math.min(r, 6);
      adds.push(M.cylinder(3 + hh + (shell ? roof - under - 3 : 0), neck + 2, R + 2, 64).translate([fx, fy, shell ? under : roof - 3]));
      let bore = M.cylinder(roof - under + 0.02, neck, neck, 64).translate([fx, fy, under]); if (mode === 'skin') bore = bore.subtract(model);
      avoid.push([fx, fy, R + 4]);
      cuts.push(bore, M.cylinder(hh + 0.02, neck, R, 64).translate([fx, fy, roof]));
      if (S.vents) {
        const away = q => Math.hypot(q.x - fx, q.y - fy) > R + 4;
        if (shell || mode === 'skin') for (const q of pk) { if (away(q)) cuts.push(M.cylinder(400, 1, 1, 16).translate([q.x, q.y, shell ? q.z + t - 3 : q.z + ex - 0.6])); }
        else {
          const gx = (fx - g.ox) / g.h, gy = (fy - g.oy) / g.h, rr = Math.max(1.5, neck / g.h);
          for (const q of pockets(g, g.s, (c, z) => Math.abs(z - (hz - g.oz) / g.h) < 2 && Math.hypot(c % g.nx - gx, Math.floor(c / g.nx) - gy) <= rr, 1).slice(0, 8)) if (away(q)) { cuts.push(M.cylinder(400, 1, 1, 16).translate([q.x, q.y, q.z - 1])); traps++; }
        }
      }
    }
  } else if (mode === 'direct' && S.vents) {
    g = g || grid(3); const A = g.nx * g.ny, kz = Math.ceil((0.01 - g.oz) / g.h);
    for (const q of pockets(g, g.s, (c, z) => z <= kz, -1).slice(0, 8)) { cuts.push(M.cylinder(q.z + 1.5 + 5, 1, 1, 16).translate([q.x, q.y, -5])); traps++; }
    if (traps) warn.push(`${traps === 1 ? 'Eine Luftfalle' : traps + ' Luftfallen'} gefunden und mit Entlüftungskanälen versehen.`);
  }

  progress('Teile verbinden');
  const bead = S.lock === 'bar', pinR = Math.min(S.lockW / 2, fw / 2 - 1), pinL = Math.min(S.lockD, ft - 0.8), pry = [];
  const zone = M.cube([4e3, 4e3, flangeTop - z0], true).translate([0, 0, (flangeTop + z0) / 2]);
  for (const p of planes) {
    // Schnitt der Außenform mit der Trennebene; Flansch, Schrauben, Zapfen und Leiste folgen dieser Kontur
    const sec = round(outer.transform(p.inv).slice(0));
    if (sec.isEmpty()) { warn.push('Eine Trennebene liegt außerhalb der Form und hat keine Wirkung.'); continue; }
    const put = (cs, half) => cs.extrude(2 * half).translate([0, 0, -half]).transform(p.fwd), flat = (S.clamp === 'none' && S.lock === 'none');
    flanges.push(put(sec.offset(fw, 'Round', 2, 48), ft).intersect(zone));
    const ok = c => { const q = pt(p, c[0], c[1]), e = S.clamp === 'clip' ? 8 : 6, hi = flangeTop === z1 ? z1 - e : 1e9; return q[2] > z0 + e && q[2] < hi && planes.every(o => o === p || Math.abs(side(o, q)) > ft + 5) && avoid.every(a => q[2] < top || Math.hypot(q[0] - a[0], q[1] - a[1]) > a[2] + 3); };
    const line = bead ? Math.max(fw / 2, fw - S.screw / 2 - 2) : fw / 2;
    for (const poly of sec.offset(line, 'Round', 2, 48).toPolygons().filter(q => area(q) > 0)) {
      const w1 = walk(poly), good = w1.map(ok), start = good.findIndex((x, i) => x && !good[(i || good.length) - 1]), runs = [];
      if (start < 0) { if (good[0]) runs.push([w1, true]); }
      else { let r = []; for (let k = 0; k <= w1.length; k++) { const i = (start + k) % w1.length; if (k < w1.length && good[i]) r.push(w1[i]); else if (r.length) { runs.push([r, false]); r = []; } } }
      for (const [r, loop] of runs) {
        const L = r.length, mid = sec.bounds(), cx = (mid.min[0] + mid.max[0]) / 2, add = (k, kind) => { const c = r[Math.min(L - 1, Math.max(0, Math.round(k)))]; spots.push({ p, s: c[0] > cx ? 1 : -1, u: c[0], z: c[1], kind }); }, bolts = [];
        if (S.clamp !== 'none') { const n = loop ? Math.max(3, Math.round(L / S.spacing)) : L < 18 ? 1 : Math.max(2, Math.round(L / S.spacing) + 1); for (let i = 0; i < n; i++) bolts.push(loop ? L * i / n : n === 1 ? L / 2 : (L - 1) * i / (n - 1)); bolts.forEach(k => add(k, 'bolt')); }
        if (S.lock === 'pin') { const free = pinR + S.screw / 2 + 2.5, n = Math.max(1, Math.round(L / S.pinGap)); for (let i = 0; i < n; i++) { const k = L * (i + 0.5) / n; if (bolts.every(b => Math.min(Math.abs(b - k), loop ? L - Math.abs(b - k) : 1e9) > free)) add(k, 'pin'); } }
      }
    }
    if (bead) beads.push({ p, cs: sec.offset(0.6 + S.lockW / 2, 'Round', 2, 48) });
    if (S.pry && !p.tilt && fw >= 8) { const b = sec.bounds(); for (const u of [b.min[0] - fw, b.max[0] + fw]) pry.push(M.cube([7, 5, 1.6], true).translate([u, z0 + 2.5 - 0.01, 0]).transform(p.fwd)); }   // Schlitz zum Aufhebeln
  }
  if (S.clamp === 'screw') for (const s of spots) if (s.kind === 'bolt') cuts.push(M.cylinder(2 * ft + 6, S.screw / 2, S.screw / 2, 32, true).translate([s.u, s.z, 0]).transform(s.p.fwd));
  cuts.push(...pry);
  let body = M.union([outer, ...flanges, ...adds]);
  if (art && S.textOn === 'wall') body = stamp(body);
  if (coreCut) cuts.push(coreCut);
  body = body.subtract(M.union([inner, ...cuts]));
  body = body.trimByPlane([0, 0, 1], z0);   // ein sauberer Schnitt statt vieler deckungsgleicher Flächen
  if (body.isEmpty()) throw new Error('Die Form ist leer. Bitte Abstand vergrößern.');

  progress('Teilen');
  const split = (m, min) => { let l = [{ m, s: [] }]; for (const p of planes) l = l.flatMap(q => { const [a, b] = q.m.splitByPlane(p.n, p.cc); return [{ m: a, s: [...q.s, 1] }, { m: b, s: [...q.s, -1] }]; }); return l.filter(q => q.m.volume() > min); };
  const dirOf = s => { const d = [0, 0, 0]; planes.forEach((p, k) => { for (let i = 0; i < 3; i++) d[i] += p.n[i] * s[k]; }); const l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l * 1.6]; };
  const hits = (q, c, i) => !planes.some((o, k) => k !== i && side(o, c) * q.s[k] <= 0);
  const pieces = split(body, 1);
  for (const q of pieces) {
    const add = [], sub = [];
    for (const s of spots) if (s.kind === 'pin') {
      const i = planes.indexOf(s.p), c = pt(s.p, s.u, s.z); if (!hits(q, c, i)) continue;
      // Zapfen sitzt auf der +Seite und ragt in die −Seite
      const tip = (r, L) => M.cylinder(L + 1, r, Math.max(0.6, r - 0.4), 32).translate([s.u, s.z, -1]).transform(s.p.fwd);
      if (q.s[i] > 0) add.push(tip(pinR, pinL)); else sub.push(tip(pinR + S.tol, pinL + 0.4));
    }
    for (const b of beads) {   // umlaufende Dichtleiste mit schrägen Flanken
      const i = planes.indexOf(b.p), n = 4, lay = (e, D) => { const l = []; for (let k = 0; k < n; k++) { const hw = Math.max(0.4, S.lockW / 2 - k * S.lockW / 4 / n) + e; l.push(b.cs.offset(hw, 'Round', 2, 48).subtract(b.cs.offset(-hw, 'Round', 2, 48)).extrude(D / n + (k ? 0.01 : 0.8)).translate([0, 0, k ? D * k / n - 0.01 : -0.79])); } return M.union(l).transform(b.p.fwd); };
      const keep = M.cube([4e3, 4e3, flangeTop === z1 ? z1 - z0 - 6 : 4e3], true).translate([0, 0, flangeTop === z1 ? (z1 + z0) / 2 : z0 + 3 + 2e3]);
      // nur dort, wo dieses Stück an die Ebene grenzt; Kreuzungen mit anderen Ebenen und dem Trichter bleiben frei
      let area3 = keep; planes.forEach((o, k) => { if (k !== i) area3 = area3.trimByPlane(o.n.map(x => x * q.s[k]), o.cc * q.s[k] + 1.5); });
      for (const a of avoid) area3 = area3.subtract(M.cylinder(400, a[2], a[2], 32).translate([a[0], a[1], top]));
      if (q.s[i] > 0) add.push(lay(0, pinL).intersect(area3)); else sub.push(lay(S.tol, pinL + 0.4).intersect(keep));
    }
    if (add.length) q.m = M.union([q.m, ...add]);
    if (sub.length) q.m = q.m.subtract(M.union(sub));
    const bits = q.m.decompose(), lim = q.m.volume() / 100;   // abgetrennte Späne weglassen
    if (bits.length > 1) q.m = M.compose(bits.filter(b => b.volume() < -0.01 || b.volume() > lim));
  }

  const clampsOut = () => {
    if (S.clamp !== 'clip') return 0;
    if (mode === 'shell' || S.outline === 'close' || planes.some(p => p.tilt)) return 0;   // gebogene Flansche: keine gedruckten Klammern
    const list = spots.filter(s => s.kind === 'bolt'); if (!list.length) return 0;
    const H = 14, th = 3, gi = ft + S.tol / 2, L = fw - 1;
    const clip = CS.ofPolygons([[[0, -gi - th], [L + th, -gi - th], [L + th, gi + th], [0, gi + th], [0, gi], [L, gi], [L, -gi], [0, -gi]]]).extrude(H, 0, 0, [1, 1], true);
    push('klammer', 'Klammer', 'clamp', clip.translate([0, 0, H / 2]), [0, 0, 0], list.length);
    push('klammern-ansicht', 'Klammern', 'clampview', M.compose(list.map(s => clip.rotate([0, 0, s.p.angle + (s.s < 0 ? 180 : 0)]).translate(at(s.p, s.u - s.s * ((bead ? Math.max(fw / 2, fw - S.screw / 2 - 2) : fw / 2) - 1), s.z)))));
    return list.length;
  };
  const screws = S.clamp === 'screw' ? spots.filter(s => s.kind === 'bolt').length : 0;
  const baseText = (m, zb) => art && S.textOn === 'base' ? m.subtract(art.mirror([1, 0]).extrude(Math.min(S.textDepth, S.base - 0.6) + 1).translate([0, 0, zb - 1])) : m;

  /* ----- Wanne: alles in einem Teil ----- */
  if (mode === 'tray') {
    let tray = body.add(out2.extrude(S.base).translate([0, 0, -LIP - S.base])).add(in2.offset(0.5, 'Round').extrude(LIP).translate([0, 0, -LIP]));
    tray = baseText(tray.add(onto(model)), -LIP - S.base);
    silicone = reach(inner.trimByPlane([0, 0, 1], 0).trimByPlane([0, 0, -1], -fillZ).subtract(model));
    push('wanne', 'Wanne mit Modell', 'wall', tray); push('silikon', 'Silikonform', 'silicone', silicone, [0, 0, 1.4]);
    return finish({ silicone: silicone.volume(), traps });
  }

  pieces.forEach((q, i) => push('wand-' + (i + 1), (vert ? 'Schutzhälfte ' : mode === 'direct' ? (planes.length === 1 ? 'Formhälfte ' : 'Formteil ') : mode === 'skin' ? 'Außenform ' : mode === 'shell' ? 'Schale ' : 'Wand ') + (i + 1), 'wall', q.m, dirOf(q.s)));

  if (vert) { push('modell', 'Modell', 'model', model); return finish({ cast: 0, screws, clamps: clampsOut() }); }
  if (mode === 'skin') {
    // Kern mit Platte; ein Rand hält die Außenform mittig, damit die Haut überall gleich dick wird
    const foot = round(body.slice(1)), rim = foot.offset(S.tol + 2.4, 'Round', 2, 48).subtract(foot.offset(S.tol, 'Round', 2, 48));
    let k = foot.offset(S.tol + 2.4, 'Round', 2, 48).extrude(S.base).translate([0, 0, -S.base]).add(rim.extrude(5.01).translate([0, 0, -0.01])).add(onto(model));
    push('kern', 'Kern mit Platte', 'base', baseText(k, -S.base), [0, 0, -1]);
    const haut = inner.trimByPlane([0, 0, 1], 0).subtract(model); push('haut', 'Haut', 'silicone', haut);
    push('modell', 'Modell', 'model', model);
    return finish({ cast: haut.volume(), screws, clamps: clampsOut(), traps });
  }
  if (mode === 'direct') {
    if (core) push('kern', 'Kern', 'core', core, [0, 0, 1.6]);
    push('modell', 'Modell', 'model', model);
    let uc = null; if (planes.length === 1) { const q = soup(aligned(model, planes[0].angle, planes[0].tilt).m); uc = undercut(voxelize(q, bounds(q), 2, 60), 0, planes[0].cc); }
    if (!planes.length) warn.push('Ohne Trennebene lässt sich das Gussteil nur entnehmen, wenn das Modell nach oben schmaler wird.');
    return finish({ screws, clamps: clampsOut(), undercut: uc, traps });
  }

  /* ----- Grundplatte, Silikon, Zubehör ----- */
  progress('Grundplatte bauen');
  const foot = mode === 'shell' ? body.slice(-LIP + 0.5) : S.wings ? body.slice(1) : out2, plate = round(foot).offset(S.wings ? 3 : 1, 'Round', 2, 48);
  let base = plate.extrude(S.base).translate([0, 0, -LIP - S.base]).add(padShape.offset(-S.tol, 'Round', 2, 48).extrude(LIP + 0.5).translate([0, 0, -LIP - 0.5]));
  let master = model;
  if (S.fused) base = base.add(onto(model));
  else if (S.baseKeys) {
    // zwei Stifte an den am weitesten entfernten Stellen der Standfläche
    const r = S.keyD / 2, zone = model.slice(0.2).offset(-r - 1.5, 'Round', 2, 32), pts = zone.isEmpty() ? [] : zone.toPolygons().flat(); let a = pts[0], b = pts[0];
    for (let k = 0; k < 4 && pts.length; k++) { b = pts.reduce((m, p) => Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(m[0] - a[0], m[1] - a[1]) ? p : m, a); [a, b] = [b, a]; }
    const l = !pts.length ? [] : Math.hypot(a[0] - b[0], a[1] - b[1]) > 3 * r ? [a, b] : [a], H = Math.min(5, top * 0.4);
    if (!l.length) warn.push('Die Standfläche ist zu klein für Haltestifte.');
    else { base = base.add(M.union(l.map(p => M.cylinder(H + 1, r, r - 0.3, 32).translate([p[0], p[1], -1])))); master = model.subtract(M.union(l.map(p => M.cylinder(H + 1.4, r + S.tol, r + S.tol - 0.3, 32).translate([p[0], p[1], -1])))); }
  }
  push('grundplatte', S.fused ? 'Grundplatte mit Modell' : 'Grundplatte', 'base', baseText(base, -LIP - S.base), [0, 0, -1]);
  silicone = inner.trimByPlane([0, 0, 1], 0).trimByPlane([0, 0, -1], -fillZ).subtract(core ? model.add(core) : model); silicone = reach(silicone);
  const siliconeVol = silicone.volume(), siliconeParts = [];
  if (core) push('kern', 'Kern mit Steg', 'core', core, [0, 0, 1.6]);

  if (mode === 'multi' && planes.length) {
    progress('Silikonteile bilden');
    const gg = grid(t + 4), f = signed(gg, gg.s), dist = polyDist(in2), r = Math.min(4, Math.max(1.8, t / 3.6)), keys = planes.map(p => keySpots(gg, f, p, r, (x, y, z) => Math.min(dist(x, y), fillZ - z)));
    if (keys.some(k => k.length < 2)) warn.push('Für Passmarken ist wenig Platz. Eine größere Silikonstärke hilft.');
    if (core) for (const l of keys) for (let i = l.length - 1; i >= 0; i--) if (!M.sphere(r + 1, 16).translate(l[i].q).intersect(core).isEmpty()) l.splice(i, 1);
    const sil = split(silicone, 1), shrink = in2.offset(-S.tol, 'Round', 2, 48).extrude(fillZ + 2);
    sil.forEach((q, n) => {
      planes.forEach((p, i) => { for (const k of keys[i]) if (hits(q, k.q, i)) { const s = M.cylinder(r * 0.9 + 0.5, r * 1.2, r * 0.8, 4).rotate([0, 0, 45]).translate([k.u, k.z, -0.5]).transform(p.fwd); q.m = q.s[i] > 0 ? q.m.add(s) : q.m.subtract(s); } });
      q.m = crumbs(q.m); siliconeParts.push(q.m.volume()); push('silikon-' + (n + 1), 'Silikonteil ' + (n + 1), 'silicone', q.m, dirOf(q.s).map(x => x * 0.5));
      if (n) { let h = q.m.intersect(shrink); if (clearFill) h = h.subtract(clearFill); push('platzhalter-' + (n + 1), 'Platzhalter für Silikonteil ' + (n + 1), 'filler', crumbs(h), dirOf(q.s).map(x => x * 0.5)); }
    });
  } else push('silikon', 'Silikonform', 'silicone', silicone);
  if (mode === 'multi' && !planes.length) warn.push('Für eine mehrteilige Silikonform braucht es mindestens eine Trennebene.');

  if (S.frame && mode !== 'shell') {   // wiederverwendbarer Stützkasten: Silikonform kommt umgedreht hinein, Gießöffnung oben
    const b = out2.bounds(), i2 = in2.mirror([0, 1]).offset(S.tol + 0.2, 'Round', 2, 48), o = round(i2).offset(w, 'Round', 2, 48), H = fillZ * 0.85;
    push('stuetzkasten', 'Stützkasten zum Gießen', 'frame', o.extrude(H + S.base).subtract(i2.extrude(H + 1).translate([0, 0, S.base])).translate([b.max[0] - b.min[0] + 2 * fw + 25, 0, -LIP - S.base]));
  }
  const clamps = clampsOut();
  push('modell', 'Modell', 'model', master);
  if (mode === 'box' && !planes.length) warn.push('Ohne Trennebene ist die Wand ein geschlossener Ring. Das Silikon muss nach oben herausgedrückt werden.');
  return finish({ silicone: siliconeVol, siliconeParts, screws, clamps, fill: fillZ, traps });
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
