// Prüft jedes erzeugte Teil: geschlossen, druckbar groß, keine Überschneidung zwischen den Teilen.
import { generate, sampleOwl, bestPlane, freshWasm, DEFAULTS } from '../geometry.js';
const W = await freshWasm();
const solid = p => { const v = p.np === 3 ? p.pos : p.pos.filter((_, i) => i % p.np < 3); const m = new W.Mesh({ numProp: 3, vertProperties: v, triVerts: p.tri }); m.merge(); return new W.Manifold(m); };
const soup = m => { const g = m.getMesh(), o = new Float32Array(g.triVerts.length * 3); g.triVerts.forEach((t, i) => { for (let k = 0; k < 3; k++) o[3 * i + k] = g.vertProperties[t * g.numProp + k]; }); return o; };
let bad = 0, nr = 0;
const [part, of] = (process.argv[2] || '1/1').split('/').map(Number);   // Aufteilung auf mehrere Prozesse, z. B. 2/3
async function run(name, pos, s, want = {}) {
  if (nr++ % of !== part - 1) return;
  const t0 = Date.now(); let r;
  try { r = await generate(pos, { ...DEFAULTS, ...s }); } catch (e) { bad++; return console.log('FEHLER', name, e); }
  const ms = Date.now() - t0, err = [], m = {}, walls = r.parts.filter(p => p.kind === 'wall');
  for (const p of r.parts) { m[p.id] = solid(p); if (m[p.id].status() !== 'NoError') err.push(p.id + ' ' + m[p.id].status()); if (p.kind === 'wall' && m[p.id].decompose().length > 1) err.push(p.id + ' zerfällt in ' + m[p.id].decompose().length); }
  if (r.stats.silicone === 0 && m.modell && s.mode !== 'direct') err.push('kein Silikon');
  const L = r.parts.filter(p => ['wall', 'base', 'silicone', 'model', 'clampview'].includes(p.kind) && !(s.fused && p.kind === 'model'));
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { if (s.fused && [L[i].kind, L[j].kind].includes('base') && [L[i].kind, L[j].kind].includes('silicone')) continue; const v = m[L[i].id].intersect(m[L[j].id]).volume(); if (v > 3) err.push(`${L[i].id} ∩ ${L[j].id} = ${v.toFixed(1)} mm³`); }
  if (want.walls && walls.length !== want.walls) err.push(`${walls.length} Wände statt ${want.walls}`);
  if (want.repaired !== undefined && r.repaired !== want.repaired) err.push('repaired=' + r.repaired);
  if (want.check) { const e = want.check(r); if (e) err.push(e); }
  if (err.length) bad++;
  console.log(err.length ? 'FEHLER' : 'ok    ', name, `${ms} ms, Silikon ${(r.stats.silicone / 1000).toFixed(1)} ml, Guss ${(r.stats.cast / 1000).toFixed(1)} ml`, r.warn.join(' | '), err.join('; '));
  return r;
}
const owl = await sampleOwl();
const cube = soup(W.Manifold.cube([40, 40, 40], true).translate([0, 0, 20]));
await run('Kasten', owl, {}, { walls: 2, repaired: false });
await run('Würfel, Volumen', cube, { outline: 'rect' }, { walls: 2, check: r => { const soll = (60 * 60 - (4 - Math.PI) * 16) * 50 - 64000; return Math.abs(r.stats.silicone - soll) > 60 && `Silikon ${r.stats.silicone} statt ${soll}`; } });
for (const outline of ['adaptive', 'rect', 'round']) for (const channels of ['off', 'grip', 'balance', 'save']) await run(`Kasten ${outline} ${channels}`, owl, { outline, channels, clamp: 'clip' }, { walls: 2 });
const two = [{ angle: 20, offset: 0 }, { angle: 110, offset: 3 }];
await run('Kasten 4-teilig, Modell verbunden', owl, { planes: two, fused: true }, { walls: 4 });
await run('Kasten 6-teilig', owl, { planes: [0, 60, 120].map(angle => ({ angle, offset: 0 })) }, { walls: 6 });
await run('Kasten ohne Trennung', owl, { planes: [] }, { walls: 1 });
await run('Stützschale', owl, { mode: 'shell' }, { walls: 2 });
await run('Stützschale 4-teilig', owl, { mode: 'shell', planes: two, gap: 6 }, { walls: 4 });
await run('Direktform unten offen', owl, { mode: 'direct', gap: 8 }, { walls: 2 });
await run('Direktform Trichter', owl, { mode: 'direct', gap: 8, pour: 'top' }, { walls: 2 });
await run('Löchriges Netz', owl.slice(0, owl.length - 9 * 40), {}, { repaired: true });
const flip = cube.slice(); for (let i = 0; i < flip.length; i += 9) for (let k = 0; k < 3; k++) { const a = flip[i + k]; flip[i + k] = flip[i + 3 + k]; flip[i + 3 + k] = a; }
await run('Umgedrehte Normalen', flip, {}, { repaired: false });
const isle = soup(W.Manifold.compose([W.Manifold.cube([10, 10, 10]).translate([-60, 0, 0]), W.Manifold.cube([10, 10, 30]).translate([50, 0, 0])]));
await run('Zwei Inseln', isle, { gap: 5 }, { walls: 2 });
await run('Winzig', soup(W.Manifold.cylinder(6, 5, 5, 40)), { gap: 4 }, { walls: 2 });
await run('Winzig Schale', soup(W.Manifold.cylinder(6, 5, 5, 40)), { gap: 4, mode: 'shell' }, { walls: 2 });
const b = bestPlane(owl), slant = bestPlane(soup(W.Manifold.cylinder(30, 10, 10, 60).scale([2, 0.5, 1]).rotate([0, 0, 30])));
console.log('beste Ebene Kauz', b, 'Ellipse', slant);
process.exit(bad ? 1 : 0);
