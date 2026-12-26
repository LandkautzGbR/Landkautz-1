import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { toCreasedNormals } from './vendor/BufferGeometryUtils.js';
import { STLLoader } from './vendor/STLLoader.js';
import { OBJLoader } from './vendor/OBJLoader.js';
import { ThreeMFLoader } from './vendor/3MFLoader.js';
import { zipSync } from './vendor/fflate.module.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const nf = (x, d = 1) => x.toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: 0 });

/* ---------- Einstellungen ---------- */
const BASE = {
  mode: 'box', outline: 'adaptive', gap: 10, smooth: 12, wall: 2.4, detail: 110, planes: [{ angle: 0, offset: 0 }],
  flange: 12, flangeT: 4, tol: 0.2, clamp: 'screw', screw: 4.4, spacing: 40, channels: 'off', base: 3, fused: false,
  funnel: 14, vents: true, pour: 'bottom', bed: 256,
  silDens: 1.1, ratioA: 1, ratioB: 1, waste: 10, silPrice: 25, castDens: 1.1, castPrice: 12,
};
const KEY = 'formbox-1';
let S = structuredClone(BASE);
try { const o = JSON.parse(localStorage.getItem(KEY)); if (o && Array.isArray(o.planes)) for (const k in BASE) if (typeof o[k] === typeof BASE[k]) S[k] = o[k]; } catch {}
const CALC = new Set(['silDens', 'ratioA', 'ratioB', 'waste', 'silPrice', 'castDens', 'castPrice', 'bed']);
const past = [];
let lastKey = '', lastT = 0;
function remember(key) {
  const now = Date.now(); if (key !== lastKey || now - lastT > 900) { past.push(JSON.stringify(S)); if (past.length > 60) past.shift(); }
  lastKey = key; lastT = now; $('undo').disabled = false;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} }
function set(key, val, redraw = false) {
  if (S[key] === val) return;
  remember(key); S[key] = val; save();
  if (redraw) panel(); if (CALC.has(key)) { summary(); calcOut(); } else rebuild();
}

/* ---------- Worker ---------- */
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const jobs = new Map(); let jobId = 0;
worker.onmessage = ({ data }) => { const j = jobs.get(data.id); if (!j) return; if (data.step) return status(data.step + ' …'); jobs.delete(data.id); data.ok ? j.res(data.result) : j.rej(new Error(data.error)); };
worker.onerror = () => { for (const j of jobs.values()) j.rej(new Error('Der Rechenkern konnte nicht starten. Bitte die Seite neu laden.')); jobs.clear(); };
const call = (type, extra = {}) => new Promise((res, rej) => { const id = ++jobId; jobs.set(id, { res, rej }); worker.postMessage({ id, type, ...extra }); });
const status = (t, bad = false) => { $('status').textContent = t; $('status').classList.toggle('bad', bad); };

/* ---------- Modell ---------- */
let source = null, name = 'kauz', turn = new THREE.Matrix4(), scale = 1, placed = null, result = null, fit = true;
function place() {
  if (picking) pick(false);   // Drehung und Maßstab anwenden, zentrieren, auf z = 0 stellen
  const m = turn.clone().scale(new THREE.Vector3(scale, scale, scale)).elements, p = new Float32Array(source.length);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = m[k] * source[i] + m[k + 4] * source[i + 1] + m[k + 8] * source[i + 2]; p[i + k] = v; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const o = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  for (let i = 0; i < p.length; i++) p[i] -= o[i % 3];
  placed = { pos: p, size: [0, 1, 2].map(k => hi[k] - lo[k]), sent: false };
}
function load(pos, title) { source = pos; name = title; turn.identity(); scale = 1; past.length = 0; $('undo').disabled = true; place(); fit = true; panel(); rebuild(0); }
function reshape(refit = true) { place(); fit = refit; panel(); rebuild(0); }
async function openFile(f) {
  if (!f) return;
  status(f.name + ' wird gelesen …');
  try {
    const buf = await f.arrayBuffer(), ext = f.name.split('.').pop().toLowerCase(), out = [];
    const take = g => { if (g.index) g = g.toNonIndexed(); out.push(g.attributes.position.array); };
    const walk = o => { o.updateMatrixWorld(true); o.traverse(c => { if (c.isMesh) take(c.geometry.clone().applyMatrix4(c.matrixWorld)); }); };
    if (ext === 'stl') take(new STLLoader().parse(buf));
    else if (ext === 'obj') walk(new OBJLoader().parse(new TextDecoder().decode(buf)));
    else if (ext === '3mf') walk(new ThreeMFLoader().parse(buf));
    else throw new Error('Formbox liest STL, OBJ und 3MF. Diese Datei hat ein anderes Format.');
    const pos = new Float32Array(out.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of out) { pos.set(a, o); o += a.length; }
    if (pos.length < 36 || !pos.every(Number.isFinite)) throw new Error('In der Datei steckt kein brauchbares 3D-Modell.');
    load(pos, f.name.replace(/\.[^.]+$/, ''));
  } catch (e) { status(e.message || 'Die Datei konnte nicht gelesen werden.', true); }
}

/* ---------- Berechnen ---------- */
let timer, busy = false, dirty = false;
function rebuild(wait = 250) { clearTimeout(timer); timer = setTimeout(run, wait); drawPlanes(); }
async function run() {
  if (!placed) return;
  if (busy) { dirty = true; return; }
  busy = true; dirty = false; $('zip').disabled = true;
  try {
    const cur = placed;
    if (!cur.sent) { await call('model', { positions: cur.pos }); cur.sent = true; }
    const r = await call('generate', { settings: S });
    if (!dirty) { result = r; draw(); status(`${name} · ${placed.size.map(x => nf(x)).join(' × ')} mm`); summary(); panel(); $('zip').disabled = false; }
  } catch (e) { result = null; draw(); summary(); if (!dirty) status(e.message, true); }
  busy = false; if (dirty) run();
}

/* ---------- 3D-Ansicht ---------- */
const canvas = $('view'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 1, 6000), ctl = new OrbitControls(cam, canvas);
cam.up.set(0, 0, 1); cam.position.set(170, -330, 210); ctl.enableDamping = !matchMedia('(prefers-reduced-motion: reduce)').matches;
scene.add(new THREE.HemisphereLight(0xffffff, 0xb98a86, 2.1));
const sun = new THREE.DirectionalLight(0xffffff, 2.3); cam.add(sun); sun.position.set(-1.2, 1.6, 1); scene.add(cam);
const group = new THREE.Group(), guides = new THREE.Group(); scene.add(group, guides);
const LOOK = {
  wall: { color: 0x3558e0 }, base: { color: 0x2341b3 }, clampview: { color: 0xffc23d }, model: { color: 0xfff6ef },
  silicone: { color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 },
};
const SHOW = [['wall', 'Wände'], ['base', 'Platte'], ['silicone', 'Silikon'], ['model', 'Modell'], ['clampview', 'Klammern']], hidden = new Set(['silicone']);
function draw() {
  for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); } group.clear();
  const kinds = new Set();
  for (const p of result ? result.parts : []) {
    if (!LOOK[p.kind]) continue; kinds.add(p.kind);
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(p.pos, p.np), 3, 0)); g.setIndex(new THREE.BufferAttribute(p.tri, 1));
    g = toCreasedNormals(g.toNonIndexed(), 0.6);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ roughness: 0.62, side: THREE.DoubleSide, ...LOOK[p.kind] })); m.userData = p; m.renderOrder = p.kind === 'silicone' ? 1 : 0; group.add(m);
  }
  $('show').replaceChildren(...SHOW.filter(([k]) => kinds.has(k)).map(([k, t]) => {
    const b = el('button', { type: 'button', textContent: t }); b.setAttribute('aria-pressed', !hidden.has(k));
    b.onclick = () => { hidden.has(k) ? hidden.delete(k) : hidden.add(k); b.setAttribute('aria-pressed', !hidden.has(k)); arrange(); }; return b;
  }));
  arrange(); drawPlanes(); if (fit && result) { frame(); fit = false; }
}
function arrange() {
  const e = $('explode').value / 100, d = placed ? Math.max(...placed.size.slice(0, 2)) * 0.9 + 25 : 0;
  for (const m of group.children) {
    const p = m.userData; m.visible = !hidden.has(p.kind) && !(p.kind === 'clampview' && e > 0.02 && !hidden.has('wall'));
    m.position.set(p.dir[0] * d * e, p.dir[1] * d * e, p.dir[2] * d * e * 0.5);
  }
  guides.visible = e < 0.02 || tab === 'Teilung'; paint = true;
}
function frame() {
  group.updateMatrixWorld(true);
  const b = new THREE.Box3(); for (const m of group.children) if (m.visible) b.expandByObject(m); if (b.isEmpty()) return;
  const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  const dir = cam.position.clone().sub(ctl.target).normalize(), half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.min(1, cam.aspect));
  ctl.target.copy(c); cam.position.copy(c).addScaledVector(dir, r / Math.sin(half) * 0.98); cam.far = r * 40; cam.near = r / 50; cam.updateProjectionMatrix(); ctl.update();
}
function drawPlanes() {
  for (const m of guides.children) { m.geometry.dispose(); m.material.dispose(); } guides.clear(); paint = true;
  if (!placed) return; const w = Math.hypot(placed.size[0], placed.size[1]) + 2 * (S.gap + S.flange) + 10, h = placed.size[2] + 30;
  for (const p of S.planes) {
    const g = new THREE.PlaneGeometry(w, h).rotateX(Math.PI / 2).translate(0, p.offset, h / 2 - 8).rotateZ(p.angle * Math.PI / 180);
    guides.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0xffffff })), new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })));
  }
}
let paint = true;
function size() { const { clientWidth: w, clientHeight: h } = $('stage'); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); paint = true; }
const ro = new ResizeObserver(size); ro.observe($('stage'));
ctl.addEventListener('change', () => { paint = true; });
renderer.setAnimationLoop(() => { ctl.update(); if (paint) { paint = false; renderer.render(scene, cam); } });

// Fläche anklicken → sie wird zur Standfläche
let picking = false, down = null;
function pick(on) { picking = on; canvas.style.cursor = on ? 'crosshair' : ''; if (on) { hidden.delete('model'); for (const m of group.children) m.visible = m.userData.kind === 'model'; guides.visible = false; paint = true; status('Klicke auf die Fläche des Modells, die unten liegen soll.'); } }
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!picking || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), cam);
  const hit = ray.intersectObjects(group.children.filter(m => m.userData.kind === 'model'))[0]; if (!hit) return;
  pick(false); turn.premultiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(hit.face.normal.clone().normalize(), new THREE.Vector3(0, 0, -1)))); reshape();
});

/* ---------- Bedienelemente ---------- */
function num(key, label, min, max, step, unit = 'mm', hint = '', get = () => S[key], put = v => set(key, v)) {
  const id = 'f-' + key, n = el('input', { type: 'number', id, min, max, step, value: get() }), r = el('input', { type: 'range', min, max, step, value: get() });
  r.setAttribute('aria-label', label);
  r.oninput = () => { n.value = r.value; put(+r.value); };
  n.onchange = () => { const v = Math.min(max, Math.max(min, parseFloat(n.value.replace(',', '.')) || min)); n.value = r.value = v; put(v); };
  return el('div', { className: 'f' }, el('label', { htmlFor: id, textContent: unit ? `${label} (${unit})` : label }), n, r, ...(hint ? [el('small', { textContent: hint })] : []));
}
function seg(key, label, opts) {
  const box = el('div', { className: 'seg', role: 'group' }); box.setAttribute('aria-label', label);
  for (const [v, t] of opts) { const b = el('button', { type: 'button', textContent: t }); b.setAttribute('aria-pressed', S[key] === v); b.onclick = () => set(key, v, true); box.append(b); }
  return el('div', {}, el('span', { textContent: label }), box);
}
function check(key, label) { const i = el('input', { type: 'checkbox', id: 'f-' + key, checked: S[key] }); i.onchange = () => set(key, i.checked); return el('label', { className: 'check' }, i, label); }
const sec = (title, ...k) => el('section', {}, el('h2', { textContent: title }), ...k.filter(Boolean));
const hint = t => el('p', { className: 'hint', textContent: t });
const btn = (t, fn, cls = '') => { const b = el('button', { type: 'button', textContent: t, className: cls }); b.onclick = fn; return b; };

/* ---------- Reiter ---------- */
const TABS = {
  Form() {
    const box = S.mode === 'box', shell = S.mode === 'shell', direct = S.mode === 'direct';
    return [
      sec('Art der Form', seg('mode', 'Verfahren', [['box', 'Gießkasten'], ['shell', 'Stützschale'], ['direct', 'Direktform']]),
        hint(box ? 'Offener Kasten um das Modell. Silikon einfüllen, aushärten lassen, Wände abnehmen.' : shell ? 'Folgt dem Modell in alle Richtungen und braucht am wenigsten Silikon. Eingefüllt wird durch den Trichter.' : 'Die gedruckten Teile sind selbst die Form, ohne Silikon. Geeignet für Modelle fast ohne Hinterschnitte.')),
      sec('Umriss', !shell && seg('outline', 'Grundriss', [['adaptive', 'Folgt dem Modell'], ['rect', 'Rechteck'], ['round', 'Rund']]),
        num('gap', direct ? 'Wandstärke um das Modell' : 'Silikonstärke', direct ? 3 : 4, 30, 0.5),
        !shell && S.outline === 'adaptive' && num('smooth', 'Einbuchtungen glätten', 0, 60, 1),
        !direct && num('wall', 'Wandstärke', 1.2, 8, 0.2),
        box && seg('channels', 'Rippen in der Wand', [['off', 'Keine'], ['grip', 'Halt'], ['balance', 'Mittel'], ['save', 'Sparen']]),
        box && hint('Rippen halten die Silikonform später im Kasten in Position und sparen Material.')),
      !direct && sec('Grundplatte', num('base', 'Plattenstärke', 1.2, 10, 0.2), check('fused', 'Modell fest mit der Platte drucken')),
      (shell || direct) && sec('Einguss', direct && seg('pour', 'Öffnung', [['bottom', 'Unterseite offen'], ['top', 'Trichter oben']]),
        (shell || S.pour === 'top') && num('funnel', 'Trichter-Durchmesser', 4, 30, 1), (shell || S.pour === 'top') && check('vents', 'Entlüftung an weiteren Hochpunkten')),
      sec('Genauigkeit', num('detail', 'Detailgrad', 60, 180, 10, '', 'Wirkt auf Stützschale und reparierte Modelle. Höher rechnet länger.'), btn('Alles zurücksetzen', () => { remember('reset'); S = structuredClone(BASE); save(); panel(); rebuild(); })),
    ];
  },
  Teilung() {
    const cards = S.planes.map((p, i) => {
      const put = k => v => { remember('plane' + i + k); S.planes = S.planes.map((q, j) => j === i ? { ...q, [k]: v } : q); save(); rebuild(); };
      return el('div', { className: 'plane' }, el('h3', {}, `Ebene ${i + 1}`, btn('Entfernen', () => set('planes', S.planes.filter((_, j) => j !== i), true))),
        num('angle' + i, 'Winkel', 0, 175, 1, '°', '', () => p.angle, put('angle')), num('offset' + i, 'Versatz', -100, 100, 0.5, 'mm', '', () => p.offset, put('offset')));
    });
    const add = btn('Ebene hinzufügen', () => { const a = S.planes.map(p => p.angle); let best = 0, d = -1; for (let x = 0; x < 180; x += 5) { const m = Math.min(...a.map(y => Math.min(Math.abs(x - y), 180 - Math.abs(x - y))), 90); if (m > d) { d = m; best = x; } } set('planes', [...S.planes, { angle: a.length ? best : 0, offset: 0 }], true); });
    add.disabled = S.planes.length >= 6;
    const auto = btn('Günstigste Ebene suchen', async () => { auto.disabled = true; status('Suche die Ebene mit den wenigsten Hinterschnitten …'); try { const b = await call('best'); set('planes', [{ angle: b.angle, offset: b.offset }], true); rebuild(0); } catch (e) { status(e.message, true); } auto.disabled = false; });
    const u = result && result.stats.undercut;
    return [
      sec('Trennebenen', ...cards, el('div', { className: 'row' }, add, S.mode === 'direct' && S.planes.length < 2 ? auto : ''),
        S.mode === 'direct' && u != null && el('p', { className: u > 0.03 ? 'warn' : 'hint', style: 'margin-top:12px', textContent: `Hinterschnitte: ${nf(u * 100)} % des Volumens. ` + (u > 0.03 ? 'Das Gussteil kann klemmen. Andere Ebene wählen, flexibel drucken (TPU) oder mit Silikon arbeiten.' : 'Das Gussteil sollte sich lösen lassen.') })),
      sec('Verschluss', seg('clamp', 'Teile verbinden mit', [['screw', 'Schrauben'], ['clip', 'Klammern'], ['none', 'Nur Zapfen']]),
        S.clamp === 'clip' && S.mode === 'shell' && el('p', { className: 'warn', textContent: 'Die Flansche der Stützschale sind gebogen, gedruckte Klammern passen dort nicht. Nimm Schrauben oder Foldback-Klammern.' }),
        S.clamp === 'screw' && num('screw', 'Schraubenloch', 2.4, 8, 0.1, 'mm', '3,4 passt für M3, 4,4 für M4, 5,5 für M5.'),
        num('spacing', 'Abstand der Schrauben oder Klammern', 20, 100, 5), num('flange', 'Flanschbreite', 8, 25, 1), num('flangeT', 'Flanschstärke je Teil', 4, 8, 0.5), num('tol', 'Spiel für Passungen', 0, 0.6, 0.05)),
    ];
  },
  Modell() {
    if (!placed) return [];
    const rot = (ax, t) => btn(t, () => { turn.premultiply(new THREE.Matrix4()['makeRotation' + ax](Math.PI / 2)); reshape(); });
    const dims = ['Breite', 'Tiefe', 'Höhe'].map((t, k) => { const i = el('input', { type: 'number', id: 'dim' + k, min: 1, max: 1000, step: 0.1, value: +placed.size[k].toFixed(1) }); i.onchange = () => { const v = parseFloat(i.value); if (v > 0) { scale *= v / placed.size[k]; reshape(); } }; return el('div', { className: 'f' }, el('label', { htmlFor: 'dim' + k, textContent: t + ' (mm)' }), i); });
    return [
      sec('Größe', ...dims, hint('Alle drei Maße ändern sich gemeinsam.'), el('div', { className: 'row' }, btn('Zoll → mm', () => { scale *= 25.4; reshape(); }), btn('Original', () => { scale = 1; reshape(); }))),
      sec('Ausrichtung', hint('Die Unterseite steht auf der Platte und wird später die Gießöffnung der Silikonform.'), el('div', { className: 'row' }, btn('Fläche wählen', () => pick(true)), rot('X', 'X 90°'), rot('Y', 'Y 90°'), rot('Z', 'Z 90°'))),
    ];
  },
  Rechner() {
    const casts = [['Gießharz', 1.1], ['Gips, Keramikpulver', 1.8], ['Beton', 2.2], ['Wachs', 0.9], ['Seife', 1.03], ['Schokolade', 1.25]];
    const sel = el('select', { id: 'castSel' }, el('option', { textContent: 'Gießmaterial wählen', value: '' }), ...casts.map(([t, d]) => el('option', { textContent: `${t} (etwa ${nf(d, 2)} g/cm³)`, value: d, selected: d === S.castDens }))); sel.setAttribute('aria-label', 'Gießmaterial');
    sel.onchange = () => { if (sel.value) set('castDens', +sel.value, true); };
    const c = [];
    if (S.mode !== 'direct') c.push(sec('Silikon', el('dl', { className: 'sum', id: 'outSil' }), el('p'), num('ratioA', 'Mischung Teil A', 1, 100, 1, ''), num('ratioB', 'Mischung Teil B', 1, 100, 1, '', 'Nach Gewicht, zum Beispiel 1 : 1 oder 100 : 5.'), num('silDens', 'Dichte', 0.9, 1.6, 0.01, 'g/cm³'), num('silPrice', 'Preis', 0, 80, 0.5, '€/kg')));
    c.push(sec('Guss', el('dl', { className: 'sum', id: 'outCast' }), el('p'), sel, num('castDens', 'Dichte', 0.5, 3, 0.01, 'g/cm³'), num('castPrice', 'Preis', 0, 80, 0.5, '€/kg'), num('waste', 'Reserve', 0, 40, 1, '%')));
    return c;
  },
  Teile() {
    if (!result) return [hint('Noch keine Teile berechnet.')];
    const list = result.parts.filter(p => !['model', 'clampview', 'silicone'].includes(p.kind));
    if (!S.fused || S.mode === 'direct') list.push(result.parts.find(p => p.kind === 'model'));
    const how = { box: ['Teile drucken: Wände aufrecht, Platte flach. 3 Wandlinien machen den Kasten dicht.', 'Modell auf die Platte stellen und unten gegen Auftrieb fixieren. Trennmittel auftragen.', 'Wände auf das Podest setzen und verschließen. Silikon langsam an einer Ecke bis zur Rille einfüllen.', 'Nach dem Aushärten Wände abnehmen, Modell herausziehen, bei Bedarf die Silikonform seitlich einschneiden.'],
      shell: ['Schalen mit der Flanschfläche nach unten oder mit Stützen drucken.', 'Modell auf der Platte fixieren, Trennmittel auftragen, Schale verschrauben.', 'Silikon durch den Trichter füllen, bis es an den Entlüftungen steht. Löcher dann mit Knete schließen.', 'Die Schale beim späteren Gießen als Stütze um die Silikonform setzen.'],
      direct: ['Mit feiner Schicht drucken, die Trennfläche nach oben. TPU löst leichter als PLA.', 'Trennmittel auftragen und Teile verschließen.', S.pour === 'bottom' ? 'Form auf den Kopf stellen und durch die offene Unterseite füllen.' : 'Durch den Trichter füllen, bis Material an den Entlüftungen steht.', 'Heiße Massen nur mit passendem Filament. Für Lebensmittel sind gedruckte Formen nicht geeignet.'] }[S.mode];
    return [
      sec('Druckteile', ...list.map(p => {
        const big = [...p.size].sort((a, b) => b - a)[1] > S.bed || p.size[2] > S.bed;
        return el('div', { className: 'part' }, el('div', {}, el('b', { textContent: p.name + (p.count > 1 ? ` (${p.count}× drucken)` : '') }), el('span', { textContent: `${p.size.map(x => nf(x, 0)).join(' × ')} mm, höchstens ${nf(p.volume * p.count / 1000 * 1.24, 0)} g PLA` + (big ? '. Zu groß für das Druckbett' : '') })), btn('STL', () => give(fname(p) + '.stl', stl(p))));
      })),
      sec('Druckbett', num('bed', 'Kantenlänge', 100, 500, 1)),
      result.stats.screws ? hint(`Dazu ${result.stats.screws} Schrauben mit Muttern, mindestens ${nf(2 * S.flangeT + 4, 0)} mm lang.`) : '',
      sec('So geht es weiter', el('ol', {}, ...how.map(t => el('li', { textContent: t })))),
    ];
  },
};
let tab = 'Form';
$('tabs').replaceChildren(...Object.keys(TABS).map(t => { const b = el('button', { type: 'button', textContent: t, role: 'tab' }); b.onclick = () => { tab = t; panel(true); arrange(); }; return b; }));
function panel(top = false) {
  if (!top && $('panel').contains(document.activeElement) && document.activeElement.matches('input') && tab !== 'Modell') { if (tab !== 'Teilung' || S.mode !== 'direct') return calcOut(); }
  const y = $('panel').scrollTop, id = document.activeElement?.id, same = document.activeElement?.type === 'range' && $('panel').contains(document.activeElement);
  if (!top && same) return calcOut();   // beim Ziehen eines Reglers nicht neu aufbauen
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.textContent === tab);
  $('panel').replaceChildren(...(result ? result.warn : []).map(t => el('p', { className: 'warn', textContent: t })), ...TABS[tab]().filter(Boolean));
  $('panel').scrollTop = top ? 0 : y; if (id && !top) $(id)?.focus({ preventScroll: true }); calcOut();
}

/* ---------- Rechner und Zusammenfassung ---------- */
function mass() {
  if (!result) return null; const f = 1 + S.waste / 100, a = result.stats.silicone / 1000 * f, b = result.stats.cast / 1000 * f;
  return { sil: a, silG: a * S.silDens, cast: b, castG: b * S.castDens };
}
function calcOut() {
  const m = mass(), fill = (id, rows) => $(id)?.replaceChildren(...rows.flatMap(([t, v, big]) => [el('dt', { textContent: t }), el('dd', { textContent: v, className: big ? 'big' : '' })])); if (!m) return;
  const q = m.silG / (S.ratioA + S.ratioB);
  fill('outSil', [['Menge', nf(m.silG, 0) + ' g', 1], ['Volumen', nf(m.sil, 0) + ' ml'], ['Teil A', nf(q * S.ratioA) + ' g'], ['Teil B', nf(q * S.ratioB) + ' g'], ['Kosten', nf(m.silG / 1000 * S.silPrice, 2) + ' €']]);
  fill('outCast', [['Menge je Abguss', nf(m.castG, 0) + ' g', 1], ['Volumen', nf(m.cast, 0) + ' ml'], ['Kosten', nf(m.castG / 1000 * S.castPrice, 2) + ' €']]);
}
function summary() {
  const m = mass(), it = (t, v) => el('div', {}, el('b', { textContent: v }), t);
  $('summary').replaceChildren(...(m ? [...(S.mode === 'direct' ? [] : [it('Silikon', nf(m.silG, 0) + ' g')]), it('Guss', nf(m.castG, 0) + ' g'), it('Druckteile', result.parts.filter(p => ['wall', 'base', 'clamp'].includes(p.kind)).reduce((n, p) => n + p.count, 0))] : [it('Ergebnis', 'Noch keins')]));
}

/* ---------- Export ---------- */
const fname = p => (name + '-' + p.id).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9._-]+/g, '-');
function stl(p) {
  const n = p.tri.length / 3, b = new ArrayBuffer(84 + 50 * n), d = new DataView(b); d.setUint32(80, n, true);
  let low = Infinity; for (let i = 2; i < p.pos.length; i += p.np) if (p.pos[i] < low) low = p.pos[i];
  for (let i = 0; i < n; i++) {
    const v = [0, 1, 2].map(k => { const o = p.tri[3 * i + k] * p.np; return [p.pos[o], p.pos[o + 1], p.pos[o + 2] - low]; });
    const a = v[1].map((x, k) => x - v[0][k]), c = v[2].map((x, k) => x - v[0][k]), nn = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]], l = Math.hypot(...nn) || 1;
    let o = 84 + 50 * i; for (const x of [...nn.map(x => x / l), ...v.flat()]) { d.setFloat32(o, x, true); o += 4; }
  }
  return new Uint8Array(b);
}
// Als Claude-Artefakt gespeichert wird über die Plattform, sonst als normaler Download
const store = window.claude?.use ? window.claude.use('downloads') : null;
async function give(filename, data) {
  try {
    if (window.claude?.use) { const d = await store; if (!d) throw new Error('Speichern ist in dieser Ansicht nicht möglich. Öffne Formbox im Browser auf claude.ai.'); await d.save({ filename, data }); }
    else { const a = el('a', { href: URL.createObjectURL(new Blob([data])), download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
    status(filename + ' gespeichert.');
  } catch (e) { if (e.code !== 'declined') status(e.code ? 'Speichern hat nicht geklappt. Bitte noch einmal versuchen.' : e.message, true); }
}
$('zip').onclick = () => {
  const files = {}; for (const p of result.parts) if (!['clampview', 'silicone'].includes(p.kind) && !(p.kind === 'model' && S.fused && S.mode !== 'direct')) files[fname(p) + (p.count > 1 ? `-${p.count}x` : '') + '.stl'] = stl(p);
  give(fname({ id: 'form' }) + '.zip', zipSync(files, { level: 6 }));
};

/* ---------- Ereignisse ---------- */
$('open').onclick = () => $('file').click();
$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
const sample = async () => { try { status('Beispiel wird geladen …'); load(await call('sample'), 'kauz'); } catch (e) { status(e.message, true); } };
$('sample').onclick = sample;
$('explode').oninput = arrange;
function undo() { const s = past.pop(); if (!s) return; S = JSON.parse(s); lastKey = ''; save(); $('undo').disabled = !past.length; document.activeElement?.blur(); panel(); summary(); rebuild(0); }
$('undo').onclick = undo;
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.target.matches('input')) { e.preventDefault(); undo(); } if (e.key === 'Escape' && picking) { pick(false); arrange(); status(name); } });
let depth = 0;
addEventListener('dragenter', e => { e.preventDefault(); depth++; $('drop').hidden = false; });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); depth = 0; $('drop').hidden = true; openFile(e.dataTransfer.files[0]); });
size(); panel(); summary(); sample();
