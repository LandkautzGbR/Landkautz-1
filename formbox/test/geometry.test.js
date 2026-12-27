// Prüft jedes erzeugte Teil: geschlossen, druckbar groß, keine Überschneidung zwischen den Teilen.
import { generate, sampleOwl, bestPlane, freshWasm, DEFAULTS } from '../geometry.js';
const W = await freshWasm();
const solid = p => { const v = p.np === 3 ? p.pos : p.pos.filter((_, i) => i % p.np < 3); const m = new W.Mesh({ numProp: 3, vertProperties: v, triVerts: p.tri }); m.merge(); return new W.Manifold(m); };
const soup = m => { const g = m.getMesh(), o = new Float32Array(g.triVerts.length * 3); g.triVerts.forEach((t, i) => { for (let k = 0; k < 3; k++) o[3 * i + k] = g.vertProperties[t * g.numProp + k]; }); return o; };
let bad = 0, nr = 0;
const [part, of] = (process.argv[2] || '1/1').split('/').map(Number);   // Aufteilung auf mehrere Prozesse, z. B. 2/3
async function run(name, pos, s, want = {}) {
  if (process.env.NUR ? !name.includes(process.env.NUR) : nr++ % of !== part - 1) return;
  const t0 = Date.now(); let r;
  try { r = await generate(pos, { ...DEFAULTS, ...s }); } catch (e) { bad++; return console.log('FEHLER', name, e); }
  const ms = Date.now() - t0, err = [], m = {}, walls = r.parts.filter(p => p.kind === 'wall');
  for (const p of r.parts) { m[p.id] = solid(p); if (m[p.id].status() !== 'NoError') err.push(p.id + ' ' + m[p.id].status()); if (p.kind !== 'model' && p.kind !== 'clampview' && m[p.id].decompose().filter(x => x.volume() > 0.5).length > 1 && m[p.id].volume() > 0) err.push(p.id + ' zerfällt in ' + m[p.id].decompose().map(x => x.volume().toFixed(1))); }
  if (r.stats.silicone === 0 && m.modell && !['direct', 'skin', 'slip', 'fixture', 'protect'].includes(s.mode)) err.push('kein Silikon');
  if (process.env.V) for (const p of r.parts) for (const b of m[p.id].decompose()) { const x = b.boundingBox(); console.log(p.id, b.volume().toFixed(1), x.min.map(v => v.toFixed(1)) + '', x.max.map(v => v.toFixed(1)) + ''); }
  const L = r.parts.filter(p => ['wall', 'base', 'silicone', 'model', 'clampview', 'core'].includes(p.kind) && !((s.fused || s.mode === 'skin') && p.kind === 'model'));
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { if (s.fused && [L[i].kind, L[j].kind].includes('base') && [L[i].kind, L[j].kind].includes('silicone')) continue; const v = m[L[i].id].intersect(m[L[j].id]).volume(); if (v > 3) err.push(`${L[i].id} ∩ ${L[j].id} = ${v.toFixed(1)} mm³`); }
  if (want.walls && walls.length !== want.walls) err.push(`${walls.length} Wände statt ${want.walls}`);
  if (want.repaired !== undefined && r.repaired !== want.repaired) err.push('repaired=' + r.repaired);
  if (want.check) { const e = want.check(r); if (e) err.push(e); }
  if (err.length) bad++;
  console.log(err.length ? 'FEHLER' : 'ok    ', name, `${ms} ms, ${r.stats.screws} Schrauben, Silikon ${(r.stats.silicone / 1000).toFixed(1)} ml, Guss ${(r.stats.cast / 1000).toFixed(1)} ml`, r.warn.join(' | '), err.join('; '));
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

/* ---------- weitere Verfahren und Werkzeuge ---------- */
const M = W.Manifold, has = (...ids) => r => { const m = ids.filter(id => !r.parts.some(p => p.id === id)); return m.length && 'fehlt: ' + m; };
const cup = soup(M.cylinder(50, 20, 26, 80).subtract(M.cylinder(50, 16, 22, 80).translate([0, 0, 5])));
const table = soup(M.cube([40, 40, 6], true).translate([0, 0, 33]).add(M.cube([8, 8, 34], true).translate([0, 0, 17])).add(M.cube([40, 4, 10], true).translate([0, 18, 27])).add(M.cube([40, 4, 10], true).translate([0, -18, 27])).add(M.cube([4, 40, 10], true).translate([18, 0, 27])).add(M.cube([4, 40, 10], true).translate([-18, 0, 27])));
const mush = soup(M.cylinder(30, 6, 6, 60).add(M.sphere(16, 60).translate([0, 0, 34])));
const art = { w: 60, h: 20, data: Uint8Array.from({ length: 1200 }, (_, i) => { const x = i % 60, y = Math.floor(i / 60); return x > 3 && x < 56 && y > 3 && y < 16 && !(x > 20 && x < 40 && y > 7 && y < 12) ? 255 : 0; }) };
await run('Wanne', owl, { mode: 'tray', fused: true, outline: 'rect' }, { walls: 1, check: has('wanne', 'silikon') });
await run('Mehrteilig 2', owl, { mode: 'multi', clear: true }, { walls: 2, check: r => has('silikon-1', 'silikon-2', 'platzhalter-2')(r) });
await run('Mehrteilig 4 mit Stützkasten', owl, { mode: 'multi', planes: two, frame: true, gap: 12 }, { walls: 4, check: has('silikon-4', 'platzhalter-4', 'stuetzkasten') });
await run('Becher mit Kern', cup, { core: true }, { walls: 2, check: has('kern') });
await run('Becher ohne Kern braucht mehr', cup, {}, { check: r => r.stats.silicone < 100000 && 'zu wenig' });
await run('Direktform Becher mit Kern', cup, { mode: 'direct', core: true }, { walls: 2, check: has('kern') });
await run('Kein Hohlraum für Kern', owl, { core: true }, { check: r => !r.warn.length && 'keine Warnung' });
await run('Haut', owl, { mode: 'skin' }, { walls: 2, check: r => has('kern', 'haut')(r) || (Math.abs(r.stats.cast / 12000 / 3 - 1) > 0.35 && `Hautvolumen ${r.stats.cast}`) });
await run('Gipsform', owl, { mode: 'slip', gap: 20, clear: true }, { walls: 2, check: has('gipshaelfte-1') });
await run('Gipsform Becher', cup, { mode: 'slip', gap: 20, shrink: 6, planes: [{ angle: 40, offset: 0 }] }, { walls: 2, check: r => { const o = r.parts.find(p => p.id === 'modell').size[2]; return Math.abs(o - 50 / 0.94) > 0.1 && 'Schwindung ' + o; } });
await run('Halterung', owl, { mode: 'fixture', outline: 'rect' }, { walls: 1 });
await run('Schutzbox', owl, { mode: 'protect', clearance: 1.5, wall: 4 }, { walls: 1, check: has('unterteil', 'oberteil') });
await run('Pilz, Hinterschnitt entfernt', mush, { mode: 'direct', clear: true, planes: [{ angle: 0, offset: 0 }] }, { walls: 2, check: r => r.stats.undercut > 0.01 && 'Hinterschnitt ' + r.stats.undercut });
await run('Luftfalle mit Stütze', table, { pillars: true }, { check: r => r.stats.traps !== 1 && 'Fallen: ' + r.stats.traps });
await run('Luftfalle Kauz', owl, { pillars: true });
await run('Direktform Tisch entlüftet', table, { mode: 'direct', pour: 'top' }, { walls: 2 });
await run('Pflanzgefäß', owl, { planter: true, planterCut: 80 }, { check: r => r.stats.cast > 65000 && 'nicht ausgehöhlt ' + r.stats.cast });
await run('Ausgehöhlt', owl, { hollow: true, core: false }, { check: r => (r.stats.cast > 50000 && 'nicht hohl ' + r.stats.cast) || (Math.abs(r.stats.silicone - 225300) > 1500 && 'Silikon im Inneren ' + r.stats.silicone) });
await run('Sockel, Abdichtung, Anguss', owl, { plinth: true, seal: 2, sprue: true }, { check: r => { const h = r.parts.find(p => p.id === 'modell').size[2]; return h < 85 && 'Höhe ' + h; } });
await run('Haltestifte, Leiste, schmale Platte', owl, { baseKeys: true, lock: 'bar', wings: false }, { walls: 2 });
await run('Raster 3×2', soup(M.cylinder(12, 8, 6, 40)), { nx: 3, ny: 2, mode: 'tray', fused: true, gap: 6 }, { walls: 1, check: r => Math.abs(r.stats.cast / 6 - 1850) > 60 && 'Volumen ' + r.stats.cast });
await run('Eigene Rippen, waagerecht', owl, { channels: 'custom', ribsH: true }, { walls: 2 });
for (const textOn of ['wall', 'base', 'model']) for (const textRaised of [true, false]) await run(`Text ${textOn} ${textRaised ? 'erhaben' : 'vertieft'}`, owl, { art, textOn, textRaised, textW: 30 }, { walls: 2 });
await run('Text Schale', owl, { art, mode: 'shell', textW: 30 }, { walls: 2 });
const lie = [{ angle: 0, offset: 0, tilt: 90 }], slope = [{ angle: 30, offset: 2, tilt: 25 }];
for (const lock of ['pin', 'bar']) {
  await run(`Schale offen ${lock}`, owl, { mode: 'shell', lock }, { walls: 2 });
  await run(`Schale mit Trichter ${lock}`, owl, { mode: 'shell', lock, shellTop: 'funnel' }, { walls: 2 });
  await run(`Direktform eng ${lock}`, owl, { mode: 'direct', outline: 'close', lock, gap: 6 }, { walls: 2 });
  await run(`Direktform vierteilig ${lock}`, owl, { mode: 'direct', lock, planes: two }, { walls: 4 });
  await run(`Kasten ${lock} vierteilig`, owl, { lock, planes: two }, { walls: 4 });
}
await run('Schale mit Rippen', owl, { mode: 'shell', gap: 5, shellRibs: true, ribD: 5, ribW: 6 }, { walls: 2 });
await run('Direktform waagerecht geteilt', owl, { mode: 'direct', planes: lie, lock: 'bar' }, { walls: 2 });
await run('Direktform schräg geteilt, eng', owl, { mode: 'direct', planes: slope, outline: 'close', clear: true }, { walls: 2, check: r => r.stats.undercut > 0.01 && 'Hinterschnitt ' + r.stats.undercut });
await run('Direktform Kreuz senkrecht und waagerecht', owl, { mode: 'direct', planes: [...lie, { angle: 0, offset: 0 }] }, { walls: 4 });
await run('Haut eng', owl, { mode: 'skin', outline: 'close' }, { walls: 2 });
await run('Schutzbox senkrecht', owl, { mode: 'protect', protectDir: 'v', clearance: 1.5 }, { walls: 2 });
const bowl = soup(M.cylinder(40, 18, 26, 80).subtract(M.cylinder(4, 13, 11, 80)));
await run('Gipsform dreiteilig mit Fuß', bowl, { mode: 'slip', gap: 20, slipFoot: true }, { walls: 3, check: has('gipsfuss') });
await run('Nach unten auffüllen', mush, { skirt: true }, { check: r => r.stats.cast < 30000 && 'nicht gefüllt ' + r.stats.cast });
const ball = soup(M.sphere(20, 96).translate([0, 0, 20])), full = 4 / 3 * Math.PI * (20 ** 3 - 16 ** 3);
await run('Rotationsguss Kugel, 4 mm Wand', ball, { mode: 'direct', roto: true, rotoWall: 4 }, { walls: 2, check: r => Math.abs(r.stats.cast / full - 1) > 0.05 && `Material ${r.stats.cast} statt ${full}` });
await run('Netz immer neu aufbauen', owl, { safe: true, simplify: 0.05 }, { walls: 2, repaired: true });
const b = bestPlane(owl), slant = bestPlane(soup(W.Manifold.cylinder(30, 10, 10, 60).scale([2, 0.5, 1]).rotate([0, 0, 30])));
console.log('beste Ebene Kauz', b, 'Ellipse', slant);
process.exit(bad ? 1 : 0);
