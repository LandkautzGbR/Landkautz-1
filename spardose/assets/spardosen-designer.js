/* Spardosen-Designer – Landkautz
   Namens-Spardose mit Schraubverschluss: Vorschau im Browser, STL-Dateien in der Werkstatt.

   Aufbau (Maße in mm, z = Tiefe, 0 = Rückseite):
   - Korpus: Umriss = Buchstaben (Innenräume und enge Lücken geschlossen), überall gleichmäßig um `border`
     vergrößert, unten auf einer Linie gerade abgeschnitten.
     Innen hohl (Wand `wall`), Rückwand mit Gewindeloch, Münzschlitz oben,
     vorne ein 45°-Dach, damit der Hohlraum ohne Stützen druckbar ist (Rückseite liegt auf dem Druckbett).
   - Buchstaben: sitzen auf der Vorderseite (z = depth … depth + relief), eigene Datei für die zweite Farbe.
   - Deckel: Schraubdeckel mit Rändelkopf, wird von hinten eingeschraubt.
   Die Teile werden aus Schichten (Prismen) zusammengesetzt, die sich berühren bzw. überlappen;
   Slicer (Bambu, Prusa, Orca, Cura) vereinigen sie beim Slicen. */
(function () {
  'use strict';

  /* ---------- Einstellungen ---------- */
  var SIZES = {
    Klein:  { h: 45, depth: 40 },
    Mittel: { h: 60, depth: 46 },
    'Groß': { h: 75, depth: 54 }
  };
  var MAX_W = 240;        /* größte Breite des Korpus (passt auf 256er Druckbetten) */
  var MAX_CHARS = 12;
  var WALL = 2.0, BACK = 2.0, FRONT = 2.0, RELIEF = 2.0;
  var SLOT_W = 3.6, SLOT_L = 30;   /* Münzschlitz: passt für 2 € (25,75 × 2,2 mm) */
  var PITCH = 3, THREAD_H = 1.0, CLEAR = 0.45, TUBE_T = 2.0, TUBE_L = 9, CAP_HEAD = 3, CAP_RIM = 3.5;
  var ROOF_STEP = 0.6;     /* Dach in Stufen von 0,6 mm (45°) */
  var BLUR_MM = 0.6;       /* Glättung der Außenkontur */
  var OVERLAP = 0.03;      /* Schichten überlappen leicht: jede ist eine eigene geschlossene Hülle */

  function borderFor(h) { return Math.max(2.5, Math.min(5, h * 0.065)); }

  /* ---------- 2D-Felder ---------- */
  /* Exakte euklidische Distanztransformation (Felzenszwalb) */
  function edt1d(f, n, d, v, z) {
    var k = 0, q, s;
    v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (q = 1; q < n; q++) {
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
    }
    k = 0;
    for (q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  }
  /* Abstand (in Pixeln) jedes Pixels zum nächsten Pixel mit mask == want */
  function edt(mask, nx, ny, want) {
    var INF = 1e20, n = Math.max(nx, ny);
    var f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    var out = new Float64Array(nx * ny), i, j;
    for (i = 0; i < nx; i++) {
      for (j = 0; j < ny; j++) f[j] = mask[j * nx + i] === want ? 0 : INF;
      edt1d(f, ny, d, v, z);
      for (j = 0; j < ny; j++) out[j * nx + i] = d[j];
    }
    for (j = 0; j < ny; j++) {
      for (i = 0; i < nx; i++) f[i] = out[j * nx + i];
      edt1d(f, nx, d, v, z);
      for (i = 0; i < nx; i++) out[j * nx + i] = Math.sqrt(d[i]);
    }
    return out;
  }
  /* vorzeichenbehaftete Distanz in mm (innen negativ) */
  function sdf(mask, nx, ny, res) {
    var dOut = edt(mask, nx, ny, 1), dIn = edt(mask, nx, ny, 0), s = new Float32Array(nx * ny);
    for (var k = 0; k < s.length; k++) s[k] = (mask[k] ? 0.5 - dIn[k] : dOut[k] - 0.5) * res;
    return s;
  }

  /* Gauß-Weichzeichner (separierbar) für Distanzfelder */
  function blur(f, nx, ny, sigma) {
    if (sigma < 0.5) return f;
    var r = Math.ceil(sigma * 3), w = [], ws = 0, i, j, t;
    for (t = -r; t <= r; t++) { var v = Math.exp(-t * t / (2 * sigma * sigma)); w.push(v); ws += v; }
    for (t = 0; t < w.length; t++) w[t] /= ws;
    var tmp = new Float32Array(nx * ny), out = new Float32Array(nx * ny);
    for (j = 0; j < ny; j++) {
      var row = j * nx;
      for (i = 0; i < nx; i++) {
        var acc = 0;
        for (t = -r; t <= r; t++) { var ii = i + t; ii = ii < 0 ? 0 : ii >= nx ? nx - 1 : ii; acc += w[t + r] * f[row + ii]; }
        tmp[row + i] = acc;
      }
    }
    for (j = 0; j < ny; j++) {
      for (i = 0; i < nx; i++) {
        var acc2 = 0;
        for (t = -r; t <= r; t++) { var jj = j + t; jj = jj < 0 ? 0 : jj >= ny ? ny - 1 : jj; acc2 += w[t + r] * tmp[jj * nx + i]; }
        out[j * nx + i] = acc2;
      }
    }
    return out;
  }

  /* Text rastern: Buchstaben-Feld + Umriss-Feld. Gibt Gitter in mm zurück. */
  function rasterize(p, res) {
    var text = p.text, family = p.family;
    var probe = document.createElement('canvas').getContext('2d');
    var REF = 200;
    probe.font = REF + 'px "' + family + '"';
    var capM = probe.measureText('H');
    var cap = capM.actualBoundingBoxAscent || REF * 0.7;
    var h = p.h, tracking = p.tracking;
    var chars = Array.from(text);
    /* Breite bei Nennhöhe bestimmen, ggf. verkleinern */
    var sk = p.slant ? Math.tan(p.slant * Math.PI / 180) : 0;
    function layout(hh) {
      var px = REF * hh / cap, xs = [], x = 0, maxAsc = 0, maxDesc = 0, minL = 0, maxR = 0;
      probe.font = px + 'px "' + family + '"';
      chars.forEach(function (ch, i) {
        var m = probe.measureText(ch);
        if (ch !== ' ') {
          minL = Math.min(minL, x - m.actualBoundingBoxLeft - sk * m.actualBoundingBoxDescent);
          maxR = Math.max(maxR, x + m.actualBoundingBoxRight + sk * m.actualBoundingBoxAscent);
          maxAsc = Math.max(maxAsc, m.actualBoundingBoxAscent);
          maxDesc = Math.max(maxDesc, m.actualBoundingBoxDescent);
        }
        xs.push(x);
        x += m.width + (i < chars.length - 1 ? tracking * hh : 0);
      });
      return { px: px, xs: xs, left: minL, right: maxR, asc: maxAsc, desc: maxDesc };
    }
    var border = borderFor(h);
    var L = layout(h);
    var scale = 1;
    var wNow = L.right - L.left + 2 * border;
    if (wNow > MAX_W) { scale = (MAX_W - 2 * border) / (L.right - L.left); h = h * scale; border = borderFor(h); L = layout(h); }
    var margin = border + h * 0.22 + 3;
    var desc = Math.min(L.desc, h * 0.25);
    var x0 = L.left - margin, y0 = -desc - margin;       /* mm, y nach oben; Grundlinie bei y = 0 */
    var W = L.right - L.left + 2 * margin, H = L.asc + desc + 2 * margin;
    var nx = Math.ceil(W / res) + 1, ny = Math.ceil(H / res) + 1;
    var cv = document.createElement('canvas');
    cv.width = nx; cv.height = ny;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    var fontPx = L.px / res;
    ctx.font = fontPx + 'px "' + family + '"';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#fff';
    /* Pixel (i, j): x = x0 + i*res, y = y0 + (ny-1-j)*res. Grundlinie y=0 -> j = ny-1 + y0/res */
    var baseJ = (ny - 1) + y0 / res;
    function gx(mm) { return (mm - x0) / res; }
    var skew = p.slant ? Math.tan(p.slant * Math.PI / 180) : 0;
    /* Buchstaben zeichnen */
    chars.forEach(function (ch, i) {
      if (ch === ' ') return;
      ctx.save();
      ctx.setTransform(1, 0, -skew, 1, gx(L.xs[i]), baseJ);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
    var img = ctx.getImageData(0, 0, nx, ny).data;
    var letter = new Float32Array(nx * ny), mask = new Uint8Array(nx * ny);
    /* Felder in Modell-Orientierung speichern: Index (row r = von unten) */
    for (var j = 0; j < ny; j++) {
      var r = ny - 1 - j;
      for (var i = 0; i < nx; i++) {
        var a8 = img[(j * nx + i) * 4 + 3];
        letter[r * nx + i] = 0.5 - a8 / 255;
        mask[r * nx + i] = a8 > 127 ? 1 : 0;
      }
    }
    /* Umriss-Maske: Buchstaben, unten bis zur Grundlinie aufgefüllt (springende Schriften
       stehen so alle auf einer Linie) und im unteren Band lückenlos verbunden. */
    var r0 = Math.round(-y0 / res);                  /* Zeile der Grundlinie */
    var rBand = Math.round((h * 0.35 - y0) / res);   /* Oberkante des Verbindungsbands */
    var ii, rr;
    for (ii = 0; ii < nx; ii++) {
      for (rr = 0; rr <= rBand; rr++) if (mask[rr * nx + ii]) break;
      if (rr <= rBand) for (var r2 = Math.min(rr, r0); r2 <= rr; r2++) mask[r2 * nx + ii] = 1;
    }
    for (rr = r0; rr <= rBand; rr++) {
      var lo = -1, hi = -1;
      for (ii = 0; ii < nx; ii++) if (mask[rr * nx + ii]) { if (lo < 0) lo = ii; hi = ii; }
      for (ii = lo; ii >= 0 && ii <= hi; ii++) mask[rr * nx + ii] = 1;
    }
    /* Umriss = Buchstaben gleichmäßig um `border` vergrößert, dann geschlossen (Radius R):
       füllt Innenräume, enge Lücken und Kerben zwischen den Buchstaben, rundet Innenecken. */
    var R = h * 0.22;
    var sL = sdf(mask, nx, ny, res), dil = new Uint8Array(nx * ny);
    for (var k = 0; k < dil.length; k++) dil[k] = sL[k] < R + border ? 1 : 0;
    /* glattes Feld (Abstand R innerhalb der Dilatation): keine Pixeltreppen an der Außenwand */
    var sD = sdf(dil, nx, ny, res), closed = new Uint8Array(nx * ny);
    for (k = 0; k < closed.length; k++) closed[k] = sD[k] < -R ? 1 : 0;
    /* Löcher (falls größer als R) ebenfalls füllen: alles, was nicht von außen erreichbar ist */
    var seen = new Uint8Array(nx * ny), stack = [];
    for (ii = 0; ii < nx; ii++) { stack.push(ii, (ny - 1) * nx + ii); }
    for (rr = 0; rr < ny; rr++) { stack.push(rr * nx, rr * nx + nx - 1); }
    while (stack.length) {
      var q = stack.pop();
      if (seen[q] || closed[q]) continue;
      seen[q] = 1;
      var qi = q % nx;
      if (qi > 0) stack.push(q - 1);
      if (qi < nx - 1) stack.push(q + 1);
      if (q >= nx) stack.push(q - nx);
      if (q < (ny - 1) * nx) stack.push(q + nx);
    }
    var sH = new Float32Array(nx * ny);
    for (k = 0; k < sH.length; k++) {
      sH[k] = sD[k] + R + border;                      /* design() zieht border wieder ab */
      if (!seen[k]) sH[k] = Math.min(sH[k], border - 1);
    }
    return {
      nx: nx, ny: ny, res: res, x0: x0, y0: y0, h: h, scale: scale, border: border,
      letter: letter, hullSdf: sH, yBottom: -border /* Standfläche */
    };
  }

  /* ---------- Konturen (Marching Squares) ---------- */
  /* Liefert geschlossene Polygone (mm), Material (Feld < 0) links -> Außenkonturen gegen den Uhrzeigersinn */
  function contours(field, g, simplifyTol) {
    var nx = g.nx, ny = g.ny, res = g.res, x0 = g.x0, y0 = g.y0;
    var edges = new Map(), pts = [];
    function key(a, b) { return a < b ? a * 4194304 + b : b * 4194304 + a; }
    /* Kantenpunkt zwischen Gitterpunkten a und b */
    function ep(ia, ja, ib, jb) {
      var a = ja * nx + ia, b = jb * nx + ib, kk = key(a, b), id = edges.get(kk);
      if (id !== undefined) return id;
      var fa = field[a], fb = field[b], t = fa / (fa - fb);
      if (!(t >= 0 && t <= 1)) t = 0.5;
      id = pts.length / 2;
      pts.push(x0 + (ia + (ib - ia) * t) * res, y0 + (ja + (jb - ja) * t) * res);
      edges.set(kk, id);
      return id;
    }
    var next = new Map();
    function seg(a, b) { next.set(a, b); }
    for (var j = 0; j < ny - 1; j++) {
      for (var i = 0; i < nx - 1; i++) {
        var v0 = field[j * nx + i] < 0, v1 = field[j * nx + i + 1] < 0,
            v2 = field[(j + 1) * nx + i + 1] < 0, v3 = field[(j + 1) * nx + i] < 0;
        var c = (v0 ? 1 : 0) | (v1 ? 2 : 0) | (v2 ? 4 : 0) | (v3 ? 8 : 0);
        if (c === 0 || c === 15) continue;
        /* Ecken: 0 = (i,j) unten links, 1 = (i+1,j), 2 = (i+1,j+1), 3 = (i,j+1); y nach oben */
        var eB = function () { return ep(i, j, i + 1, j); };
        var eR = function () { return ep(i + 1, j, i + 1, j + 1); };
        var eT = function () { return ep(i, j + 1, i + 1, j + 1); };
        var eL = function () { return ep(i, j, i, j + 1); };
        switch (c) {
          case 1: seg(eB(), eL()); break;
          case 2: seg(eR(), eB()); break;
          case 3: seg(eR(), eL()); break;
          case 4: seg(eT(), eR()); break;
          case 6: seg(eT(), eB()); break;
          case 7: seg(eT(), eL()); break;
          case 8: seg(eL(), eT()); break;
          case 9: seg(eB(), eT()); break;
          case 11: seg(eR(), eT()); break;
          case 12: seg(eL(), eR()); break;
          case 13: seg(eB(), eR()); break;
          case 14: seg(eL(), eB()); break;
          case 5: case 10:
            var center = (field[j * nx + i] + field[j * nx + i + 1] + field[(j + 1) * nx + i + 1] + field[(j + 1) * nx + i]) < 0;
            if (c === 5) { if (center) { seg(eB(), eR()); seg(eT(), eL()); } else { seg(eB(), eL()); seg(eT(), eR()); } }
            else { if (center) { seg(eR(), eT()); seg(eL(), eB()); } else { seg(eR(), eB()); seg(eL(), eT()); } }
            break;
        }
      }
    }
    var loops = [];
    next.forEach(function (_, start) {
      if (!next.has(start)) return;
      var loop = [], cur = start, guard = 0;
      while (next.has(cur) && guard++ < 1e7) {
        loop.push([pts[cur * 2], pts[cur * 2 + 1]]);
        var n = next.get(cur); next.delete(cur); cur = n;
        if (cur === start) break;
      }
      if (loop.length >= 3) loops.push(simplifyTol ? simplify(smooth(loop, 12), simplifyTol) : loop);
    });
    return group(loops.filter(function (l) { return l.length >= 3 && Math.abs(area(l)) > 0.05; }));
  }
  /* Taubin-Glättung geschlossener Linien: entfernt das Pixelrauschen (sonst feine Rillen in der Wand),
     ohne die Form schrumpfen zu lassen */
  function smooth(l, it) {
    var n = l.length;
    if (n < 8) return l;
    var a = l.map(function (p) { return [p[0], p[1]]; }), b = new Array(n), k, i;
    for (k = 0; k < it * 2; k++) {
      var lam = k % 2 ? -0.53 : 0.5;
      for (i = 0; i < n; i++) {
        var p = a[(i + n - 1) % n], q = a[(i + 1) % n], c = a[i];
        b[i] = [c[0] + lam * ((p[0] + q[0]) / 2 - c[0]), c[1] + lam * ((p[1] + q[1]) / 2 - c[1])];
      }
      var t = a; a = b; b = t;
    }
    return a;
  }
  function area(l) {
    var a = 0;
    for (var i = 0, n = l.length; i < n; i++) { var p = l[i], q = l[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  /* Douglas-Peucker für geschlossene Linien */
  function simplify(loop, tol) {
    var n = loop.length;
    if (n < 8) return loop;
    var far = 0, best = -1;
    for (var i = 1; i < n; i++) { var d = (loop[i][0] - loop[0][0]) ** 2 + (loop[i][1] - loop[0][1]) ** 2; if (d > best) { best = d; far = i; } }
    function rdp(a, b, out) {
      var stack = [[a, b]], keep = new Uint8Array(n + 1);
      keep[a] = keep[b] = 1;
      while (stack.length) {
        var s = stack.pop(), i0 = s[0], i1 = s[1];
        var A = loop[i0 % n], B = loop[i1 % n], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1e-9;
        var md = -1, mi = -1;
        for (var k = i0 + 1; k < i1; k++) {
          var P = loop[k % n], dd = Math.abs((P[0] - A[0]) * dy - (P[1] - A[1]) * dx) / L;
          if (dd > md) { md = dd; mi = k; }
        }
        if (md > tol) { keep[mi] = 1; stack.push([i0, mi], [mi, i1]); }
      }
      for (var k2 = a; k2 < b; k2++) if (keep[k2]) out.push(loop[k2 % n]);
    }
    var out = [];
    rdp(0, far, out); rdp(far, n, out);
    return out;
  }
  function inside(pt, l) {
    var c = false;
    for (var i = 0, j = l.length - 1; i < l.length; j = i++) {
      var a = l[i], b = l[j];
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /* Außenkonturen mit ihren Löchern gruppieren */
  function group(loops) {
    var outers = [], holes = [];
    loops.forEach(function (l) { var a = area(l); (a > 0 ? outers : holes).push({ l: l, a: Math.abs(a), holes: [] }); });
    holes.forEach(function (h) {
      var best = null;
      outers.forEach(function (o) { if (o.a > h.a && inside(h.l[0], o.l) && (!best || o.a < best.a)) best = o; });
      if (best) best.holes.push(h.l);
    });
    return outers.map(function (o) { return { outer: o.l, holes: o.holes }; });
  }

  /* ---------- Dreiecke ---------- */
  function Tris() { this.a = []; }
  Tris.prototype.add = function (p, q, r) { this.a.push(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]); };
  Tris.prototype.count = function () { return this.a.length / 9; };

  /* Prisma aus Polygonen (mit Löchern) zwischen z0 und z1 */
  function prism(shapes, z0, z1, T) {
    var THREE = window.THREE;
    shapes.forEach(function (s) {
      var c = s.outer.map(function (p) { return new THREE.Vector2(p[0], p[1]); });
      var hs = s.holes.map(function (h) { return h.map(function (p) { return new THREE.Vector2(p[0], p[1]); }); });
      var faces = THREE.ShapeUtils.triangulateShape(c, hs);
      var all = s.outer.concat.apply(s.outer, s.holes);
      faces.forEach(function (f) {
        var A = all[f[0]], B = all[f[1]], C = all[f[2]];
        var ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0;
        if (!ccw) { var t = B; B = C; C = t; }
        T.add([A[0], A[1], z1], [B[0], B[1], z1], [C[0], C[1], z1]);
        T.add([A[0], A[1], z0], [C[0], C[1], z0], [B[0], B[1], z0]);
      });
      [s.outer].concat(s.holes).forEach(function (l) {
        for (var i = 0, n = l.length; i < n; i++) {
          var a = l[i], b = l[(i + 1) % n];
          T.add([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1]);
          T.add([a[0], a[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
        }
      });
    });
  }

  /* Drehkörper: profile(theta) liefert geschlossene Schleife [[r, z], …] (gleiche Länge für alle theta) */
  function revolve(cx, cy, nTheta, profile, T) {
    var cols = [], i, k;
    for (i = 0; i < nTheta; i++) {
      var th = i / nTheta * Math.PI * 2, ct = Math.cos(th), st = Math.sin(th);
      cols.push(profile(th).map(function (rz) { return [cx + rz[0] * ct, cy + rz[0] * st, rz[1]]; }));
    }
    var start = T.a.length;
    for (i = 0; i < nTheta; i++) {
      var A = cols[i], B = cols[(i + 1) % nTheta], m = A.length;
      for (k = 0; k < m; k++) {
        var k1 = (k + 1) % m;
        if (A[k][0] !== B[k][0] || A[k][1] !== B[k][1]) T.add(A[k], B[k], B[k1]);
        if (A[k1][0] !== B[k1][0] || A[k1][1] !== B[k1][1]) T.add(A[k], B[k1], A[k1]);
      }
    }
    /* Ausrichtung prüfen (Volumen positiv), sonst umdrehen */
    var a = T.a, vol = 0, j;
    for (j = start; j < a.length; j += 9) {
      vol += a[j] * (a[j + 4] * a[j + 8] - a[j + 5] * a[j + 7]) - a[j + 1] * (a[j + 3] * a[j + 8] - a[j + 5] * a[j + 6]) + a[j + 2] * (a[j + 3] * a[j + 7] - a[j + 4] * a[j + 6]);
    }
    if (vol < 0) for (j = start; j < a.length; j += 9) for (k = 0; k < 3; k++) { var t = a[j + 3 + k]; a[j + 3 + k] = a[j + 6 + k]; a[j + 6 + k] = t; }
  }

  /* Gewindeprofil (Trapez, Flanken ~45°, druckbar ohne Stützen) */
  function threadP(u) {
    u -= Math.floor(u);
    if (u < 0.15) return 0;
    if (u < 0.5) return (u - 0.15) / 0.35;
    if (u < 0.65) return 1;
    return 1 - (u - 0.65) / 0.35;
  }
  function threadZs(len) {
    var zs = [], n = Math.max(2, Math.ceil(len / 0.15));
    for (var i = 0; i <= n; i++) zs.push(len * i / n);
    return zs;
  }

  /* ---------- Modell ---------- */
  function design(p, res) {
    var size = SIZES[p.size] || SIZES.Mittel;
    var g = rasterize({ text: p.text, family: p.family, h: size.h, tracking: p.tracking, slant: p.slant }, res);
    var depth = Math.round(size.depth * Math.max(0.8, g.scale));
    var nx = g.nx, ny = g.ny, N = nx * ny, sH = g.hullSdf, b = g.border, yb = g.yBottom;
    var fB = new Float32Array(N), i, j, k;
    for (j = 0; j < ny; j++) {
      var y = g.y0 + j * res;
      for (i = 0; i < nx; i++) { k = j * nx + i; fB[k] = Math.max(sH[k] - b, yb - y); }
    }
    /* Feld weichzeichnen: glatte Außenwand ohne Pixel-Welligkeit (Rillen) */
    fB = blur(fB, nx, ny, BLUR_MM / res);
    /* Hohlraum: Abstand zum fertigen Außenumriss -> überall gleich starke Wand; e = Wand + Dach-Abtrag */
    var maskB = new Uint8Array(N);
    for (k = 0; k < N; k++) maskB[k] = fB[k] < 0 ? 1 : 0;
    var sB = sdf(maskB, nx, ny, res);
    function cavity(e) {
      var f = new Float32Array(N);
      for (k = 0; k < N; k++) f[k] = sB[k] + e;
      return f;
    }
    var cav0 = cavity(WALL), rMax = 0, best = null, cx0 = g.x0 + nx * res / 2;
    for (k = 0; k < N; k++) {
      var r = -cav0[k];
      if (r <= 0) continue;
      if (r > rMax) rMax = r;
      var x = g.x0 + (k % nx) * res, y2 = g.y0 + ((k / nx) | 0) * res;
      var R0 = Math.min(16, r - CLEAR - 0.6);
      if (R0 < 7) continue;
      /* Deckelkopf darf nicht unter die Standfläche ragen */
      if (y2 - (R0 + CLEAR + CAP_RIM) < yb + 0.4) continue;
      var score = R0 - 0.01 * Math.abs(x - cx0);
      if (!best || score > best.s) best = { s: score, x: x, y: y2, r: r, R: R0 };
    }
    /* Schraubdeckel */
    var capR = best ? best.R : 0;
    /* Münzschlitz: Stelle mit dünner Oberwand nahe der Mitte */
    var slot = null;
    var colTop = function (f, i) { for (var jj = ny - 1; jj >= 0; jj--) if (f[jj * nx + i] < 0) return g.y0 + jj * res; return null; };
    var bestS = null;
    for (i = 0; i < nx; i += 2) {
      var x3 = g.x0 + i * res, half = Math.ceil(SLOT_W / 2 / res) + 1;
      if (i - half < 0 || i + half >= nx) continue;
      var outerMin = 1e9, cavMin = 1e9, cavMax = -1e9, ok = true;
      for (var ii = i - half; ii <= i + half; ii++) {
        var ot = colTop(fB, ii), ct = colTop(cav0, ii);
        if (ot === null || ct === null) { ok = false; break; }
        outerMin = Math.min(outerMin, ot); cavMin = Math.min(cavMin, ct); cavMax = Math.max(cavMax, ct);
      }
      if (!ok) continue;
      var sc = -(outerMin - cavMin) * 3 - 0.02 * Math.abs(x3 - cx0) - (cavMax - cavMin);
      if (!bestS || sc > bestS.s) bestS = { s: sc, x: x3, yCav: cavMin };
    }
    if (bestS) slot = { x: bestS.x, y0: bestS.yCav - 1 };
    /* z-Aufteilung */
    var tubeTop = TUBE_L, roofH = Math.max(0, Math.min(rMax, depth - FRONT - tubeTop - 2));
    var zRoof = depth - FRONT - roofH;
    var slotLen = Math.min(SLOT_L, depth - BACK - FRONT - 4);
    /* Schlitz möglichst weit hinten: dort ist der Hohlraum am höchsten (vorne schließt ihn das Dach) */
    var zs0 = BACK + 2, zs1 = zs0 + slotLen;
    var m = {
      g: g, p: p, depth: depth, fB: fB, cavity: cavity, rMax: rMax, roofH: roofH, zRoof: zRoof,
      cap: best ? { x: best.x, y: best.y, R: capR } : null,
      slot: slot ? { x: slot.x, y0: slot.y0, z0: zs0, z1: zs1, segs: [] } : null,
      width: 0, height: 0
    };
    /* Schlitz Schicht für Schicht bis in den Hohlraum führen: unter dem Dach liegt die
       Hohlraum-Decke tiefer, der Schlitz reicht dort entsprechend weiter hinunter */
    if (m.slot) {
      var lv = zLevels(m), sw = Math.ceil(SLOT_W / 2 / res) + 1, ic = Math.round((slot.x - g.x0) / res);
      for (var s = 0; s < lv.length - 1; s++) {
        var za = lv[s], zb = lv[s + 1];
        if (zb <= zs0 + 1e-6 || za >= zs1 - 1e-6) continue;
        var e = WALL + Math.max(0, zb - zRoof) * 1.0, yTop = 1e9;
        for (var ci = ic - sw; ci <= ic + sw && yTop > -1e8; ci++) {
          var t = -1e9;
          if (ci >= 0 && ci < nx) for (j = ny - 1; j >= 0; j--) if (sB[j * nx + ci] + e < 0) { t = g.y0 + j * res; break; }
          yTop = Math.min(yTop, t);
        }
        if (yTop < -1e8) { m.slot.z1 = za; break; }   /* kein Hohlraum mehr darunter */
        m.slot.segs.push({ z0: Math.max(za, zs0), z1: Math.min(zb, zs1), y0: yTop - 0.8 });
      }
      if (!m.slot.segs.length) m.slot = null;
      else m.slot.y0 = m.slot.segs[0].y0;
    }
    return m;
  }

  function dims(m) {
    var f = m.fB, g = m.g, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (var j = 0; j < g.ny; j++) for (var i = 0; i < g.nx; i++) if (f[j * g.nx + i] < 0) {
      var x = g.x0 + i * g.res, y = g.y0 + j * g.res;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY, w: Math.round(maxX - minX), h: Math.round(maxY - minY), d: Math.round(m.depth + RELIEF) };
  }

  /* z-Ebenen der Schichten (Rückwand, Dach-Stufen, Münzschlitz) */
  function zLevels(m) {
    var zs = [BACK, m.zRoof, m.depth];
    if (m.slot) zs.push(m.slot.z0, m.slot.z1);
    for (var z = m.zRoof + ROOF_STEP; z < m.depth - 1e-6; z += ROOF_STEP) zs.push(z);
    zs = zs.filter(function (z) { return z >= BACK && z <= m.depth; }).sort(function (a, b) { return a - b; });
    var uniq = [];
    zs.forEach(function (z) { if (!uniq.length || z - uniq[uniq.length - 1] > 1e-4) uniq.push(z); });
    return uniq;
  }
  /* Gewinderohr (Innengewinde) */
  function tubeTris(m, T) {
    if (!m.cap) return T;
    var R = m.cap.R, zsT = threadZs(TUBE_L), Ro = R + CLEAR + TUBE_T;
    revolve(m.cap.x, m.cap.y, 120, function (th) {
      var loop = zsT.map(function (z) {
        var r = R - THREAD_H + CLEAR + THREAD_H * threadP(z / PITCH - th / (2 * Math.PI));
        r = Math.max(r, R + CLEAR + 0.4 - z); /* Einführfase */
        return [r, z];
      });
      loop.push([Ro, TUBE_L], [Ro, 0]);
      return loop;
    }, T);
    return T;
  }

  /* Korpus als ein einziger geschlossener Körper: glatte Außenwand ohne Schichtnähte.
     Exakte Boolesche Operationen mit manifold-3d (WASM, wird nur für den STL-Export geladen). */
  var MANIFOLD_URL = 'https://unpkg.com/manifold-3d@3.5.5/manifold.js';
  var manifoldP = null;
  function loadManifold() {
    if (!manifoldP) {
      manifoldP = import(MANIFOLD_URL).then(function (mod) { return mod.default(); }).then(function (w) { w.setup(); return w; });
      manifoldP.catch(function () { manifoldP = null; });
    }
    return manifoldP;
  }
  function polys(shapes) {
    var out = [];
    shapes.forEach(function (s) { out.push(s.outer); s.holes.forEach(function (h) { out.push(h); }); });
    return out;
  }
  function bodySolid(m, W) {
    var CS = W.CrossSection, MF = W.Manifold, trash = [];
    function keep(x) { trash.push(x); return x; }
    try {
      var g = m.g, tol = 0.02, uniq = zLevels(m), cuts = [], k;
      var solid = keep(keep(new CS(polys(contours(m.fB, g, tol)), 'Positive')).extrude(m.depth));
      /* Hohlraum, Stufe für Stufe (überlappend) */
      for (var s = 0; s < uniq.length - 1; s++) {
        var za = uniq[s], zb = uniq[s + 1];
        var e = WALL + Math.max(0, zb - m.zRoof) * 1.0;
        if (e > m.rMax + WALL - 0.05 && zb > m.zRoof) break;
        var sh = contours(m.cavity(e), g, tol);
        if (!sh.length) break;
        cuts.push(keep(keep(new CS(polys(sh), 'Positive')).extrude(zb - za + 0.02).translate([0, 0, za])));
      }
      /* Münzschlitz */
      if (m.slot) {
        var top = g.y0 + g.ny * g.res + 5;
        m.slot.segs.forEach(function (sg) {
          cuts.push(keep(MF.cube([SLOT_W, top - sg.y0, sg.z1 - sg.z0 + 0.02]).translate([m.slot.x - SLOT_W / 2, sg.y0, sg.z0 - 0.01])));
        });
      }
      /* Gewindeloch in der Rückwand */
      if (m.cap) {
        /* etwas größer als das Gewinde: das Rohr füllt den Ring, keine deckungsgleichen Flächen */
        var hr = m.cap.R + CLEAR + 0.8;
        cuts.push(keep(MF.cylinder(BACK + 0.4, hr, hr, 120).translate([m.cap.x, m.cap.y, -0.2])));
      }
      var body = cuts.length ? keep(solid.subtract(keep(MF.union(cuts)))) : solid;
      var extra = null;
      if (m.cap) {
        var Tt = tubeTris(m, new Tris()), nv = Tt.a.length / 3, idx = new Uint32Array(nv);
        for (k = 0; k < nv; k++) idx[k] = k;
        try {
          var mesh = new W.Mesh({ numProp: 3, vertProperties: new Float32Array(Tt.a), triVerts: idx });
          mesh.merge();
          body = keep(MF.union(body, keep(new MF(mesh))));
        } catch (err) { extra = Tt; }
      }
      var out = body.getMesh(), T = new Tris(), vp = out.vertProperties, np = out.numProp, tv = out.triVerts;
      for (k = 0; k < tv.length; k += 3) {
        var a = tv[k] * np, b = tv[k + 1] * np, c = tv[k + 2] * np;
        var ux = vp[b] - vp[a], uy = vp[b + 1] - vp[a + 1], uz = vp[b + 2] - vp[a + 2];
        var wx = vp[c] - vp[a], wy = vp[c + 1] - vp[a + 1], wz = vp[c + 2] - vp[a + 2];
        var cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
        if (cx * cx + cy * cy + cz * cz < 1e-12) continue;   /* entartete Dreiecke weglassen */
        T.a.push(vp[a], vp[a + 1], vp[a + 2], vp[b], vp[b + 1], vp[b + 2], vp[c], vp[c + 1], vp[c + 2]);
      }
      if (extra) T.a = T.a.concat(extra.a);
      return T;
    } finally {
      trash.forEach(function (x) { try { x.delete(); } catch (e2) { /* schon frei */ } });
    }
  }
  /* bevorzugt: ein Körper; ohne WASM (offline): Schichtaufbau */
  function bodyTrisAsync(m) {
    return loadManifold().then(function (W) { return bodySolid(m, W); }, function () { return bodyTris(m); });
  }

  /* Korpus als Dreiecke (Schichtaufbau, Ersatzweg) */
  function bodyTris(m) {
    var g = m.g, N = g.nx * g.ny, res = g.res, T = new Tris(), k, i, j;
    var tolB = 0.04;
    var fB = m.fB;
    var holeR = m.cap ? m.cap.R + CLEAR : 0;
    /* Rückwand mit Loch */
    var f = new Float32Array(N);
    for (j = 0; j < g.ny; j++) for (i = 0; i < g.nx; i++) {
      k = j * g.nx + i;
      var v = fB[k];
      if (m.cap) {
        var dx = g.x0 + i * res - m.cap.x, dy = g.y0 + j * res - m.cap.y;
        v = Math.max(v, holeR - Math.sqrt(dx * dx + dy * dy));
      }
      f[k] = v;
    }
    prism(contours(f, g, tolB), 0, BACK, T);
    var uniq = zLevels(m);
    var lastKey = null, lastStart = null, lastField = null;
    function flush(zEnd) { if (lastField) prism(contours(lastField, g, tolB), lastStart - OVERLAP, zEnd, T); }
    for (var s = 0; s < uniq.length - 1; s++) {
      var za = uniq[s], zb = uniq[s + 1], zm = (za + zb) / 2;
      var e = WALL + Math.max(0, zb - m.zRoof) * 1.0;
      var closed = e > m.rMax + WALL - 0.05 && zb > m.zRoof;
      var inSlot = null;
      if (m.slot) m.slot.segs.forEach(function (sg) { if (zm > sg.z0 && zm < sg.z1) inSlot = sg; });
      var key = (closed ? 'solid' : e.toFixed(3)) + (inSlot ? 's' + inSlot.y0.toFixed(3) : '');
      if (key === lastKey) continue;
      flush(za);
      var fc = closed ? null : m.cavity(e), out = new Float32Array(N);
      for (j = 0; j < g.ny; j++) {
        var y = g.y0 + j * res;
        for (i = 0; i < g.nx; i++) {
          k = j * g.nx + i;
          var v2 = fB[k];
          if (fc) v2 = Math.max(v2, -fc[k]);
          if (inSlot) {
            var x = g.x0 + i * res;
            var dSlot = Math.max(Math.abs(x - m.slot.x) - SLOT_W / 2, inSlot.y0 - y);
            v2 = Math.max(v2, -dSlot);
          }
          out[k] = v2;
        }
      }
      lastKey = key; lastStart = za; lastField = out;
    }
    flush(m.depth);
    tubeTris(m, T);
    return T;
  }

  function letterTris(m) {
    var T = new Tris();
    prism(contours(m.g.letter, m.g, 0.03), m.depth - OVERLAP, m.depth + RELIEF, T);
    return T;
  }

  /* Schraubdeckel: Kopf liegt auf dem Druckbett (z = 0) */
  function capTris(m) {
    var T = new Tris();
    if (!m.cap) return T;
    var R = m.cap.R, Lb = TUBE_L - 0.6, Rh = R + CLEAR + CAP_RIM - 0.7, zsB = threadZs(Lb), H = CAP_HEAD;
    revolve(0, 0, 144, function (th) {
      var knurl = Rh + 0.7 * Math.max(0, Math.cos(th * 30));
      var loop = [[0, 0], [knurl - 0.6, 0], [knurl, 0.6], [knurl, H]];
      zsB.forEach(function (z) {
        var r = R - THREAD_H + THREAD_H * threadP(z / PITCH - th / (2 * Math.PI));
        r = Math.min(r, R - THREAD_H + 0.3 + (Lb - z)); /* Fase an der Spitze */
        loop.push([r, H + z]);
      });
      loop.push([0, H + Lb]);
      return loop;
    }, T);
    return T;
  }

  /* Binäre STL */
  function stl(tris, name) {
    var a = tris.a, n = a.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
    for (var h = 0; h < Math.min(name.length, 79); h++) dv.setUint8(h, name.charCodeAt(h) & 127);
    dv.setUint32(80, n, true);
    var o = 84;
    for (var t = 0; t < n; t++) {
      var j = t * 9;
      var ux = a[j + 3] - a[j], uy = a[j + 4] - a[j + 1], uz = a[j + 5] - a[j + 2];
      var vx = a[j + 6] - a[j], vy = a[j + 7] - a[j + 1], vz = a[j + 8] - a[j + 2];
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
      for (var q = 0; q < 9; q++) dv.setFloat32(o + 12 + q * 4, a[j + q], true);
      dv.setUint16(o + 48, 0, true);
      o += 50;
    }
    return new Blob([buf], { type: 'model/stl' });
  }

  var API = { design: design, bodyTris: bodyTris, bodyTrisAsync: bodyTrisAsync, letterTris: letterTris, capTris: capTris, stl: stl, contours: contours, dims: dims, SIZES: SIZES };
  if (typeof window !== 'undefined') window.LandkautzSpardose = API;
  if (typeof document === 'undefined') return;

  /* ---------- Oberfläche ---------- */
  function init(root) {
    var $ = function (s) { return root.querySelector(s); };
    var $$ = function (s) { return Array.prototype.slice.call(root.querySelectorAll(s)); };
    var config = JSON.parse($('[data-spar-config]').textContent);
    var fonts = config.fonts, colors = config.colors;
    var state = {
      text: '', font: fonts[0] ? fonts[0].id : '', size: 'Mittel', ausf: 'Gedruckt',
      main: colors[0] ? colors[0].name : '', second: colors[1] ? colors[1].name : (colors[0] ? colors[0].name : ''),
      tracking: -0.04
    };
    var THREE = window.THREE, viewer = $('[data-spar-viewer]');
    var renderer, scene, camera, group, needsRender = true, rotX = 0.22, rotY = -0.32, dist = 400, fitted = false, lastFitKey = '';
    var matMain, matSecond, matDark, model = null;

    function fontById(id) { for (var i = 0; i < fonts.length; i++) if (fonts[i].id === id) return fonts[i]; return fonts[0]; }
    function colorByName(n) { for (var i = 0; i < colors.length; i++) if (colors[i].name === n) return colors[i]; return colors[0] || { name: '', hex: '#cccccc' }; }

    /* Schriften laden */
    var fontReady = {};
    function loadFont(f) {
      if (fontReady[f.id]) return fontReady[f.id];
      var face = new FontFace(f.family, 'url(' + f.url + ')');
      fontReady[f.id] = face.load().then(function (ff) { document.fonts.add(ff); return ff; });
      return fontReady[f.id];
    }

    function setupViewer() {
      if (!THREE) throw new Error('no three');
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      viewer.appendChild(renderer.domElement);
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(30, 1, 1, 5000);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 0.7));
      var dl = new THREE.DirectionalLight(0xffffff, 0.6);
      dl.position.set(-150, 220, 300);
      camera.add(dl);
      scene.add(camera);
      group = new THREE.Group();
      scene.add(group);
      matMain = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.55, metalness: 0 });
      matSecond = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
      matDark = new THREE.MeshBasicMaterial({ color: 0x111111 });
      var dragging = false, lx = 0, ly = 0, pinch = 0, cv = renderer.domElement;
      cv.style.touchAction = 'pan-y';
      cv.addEventListener('pointerdown', function (e) { dragging = true; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        rotY += (e.clientX - lx) * 0.01; rotX += (e.clientY - ly) * 0.01;
        rotX = Math.max(-1.3, Math.min(1.3, rotX));
        lx = e.clientX; ly = e.clientY; needsRender = true;
      });
      cv.addEventListener('pointerup', function () { dragging = false; });
      cv.addEventListener('pointercancel', function () { dragging = false; });
      cv.addEventListener('wheel', function (e) { e.preventDefault(); dist *= e.deltaY > 0 ? 1.1 : 0.9; needsRender = true; }, { passive: false });
      cv.addEventListener('touchmove', function (e) {
        if (e.touches.length !== 2) { pinch = 0; return; }
        var d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (pinch) { dist *= pinch / d; needsRender = true; }
        pinch = d;
      }, { passive: true });
      cv.addEventListener('touchend', function () { pinch = 0; });
      new ResizeObserver(function () { needsRender = true; }).observe(viewer);
      (function loop() {
        requestAnimationFrame(loop);
        if (!needsRender) return;
        needsRender = false;
        var w = viewer.clientWidth, h = viewer.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(h, 1);
        camera.updateProjectionMatrix();
        group.rotation.set(rotX, rotY, 0);
        camera.position.set(0, 0, dist);
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
      })();
    }

    function geomFromShapes(shapes, z0, z1) {
      var T = new Tris();
      prism(shapes, z0, z1, T);
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(T.a), 3));
      g.computeVertexNormals();
      return g;
    }

    function updatePreview() {
      var text = state.text.trim();
      root.classList.toggle('spar--has-name', !!text);
      if (!text) { clearGroup(); updateSummary(); return; }
      var f = fontById(state.font);
      loadFont(f).then(function () {
        if (state.text.trim() !== text) return;
        model = design(params(), 0.3);
        var d = dims(model);
        model.dims = d;
        if (!renderer) { updateSummary(); return; }
        clearGroup();
        var body = geomFromShapes(contours(model.fB, model.g, 0.08), 0, model.depth);
        var letters = geomFromShapes(contours(model.g.letter, model.g, 0.05), model.depth - 0.01, model.depth + RELIEF);
        var objs = [new THREE.Mesh(body, matMain), new THREE.Mesh(letters, matSecond)];
        if (model.slot) {
          var sb = new THREE.Mesh(new THREE.BoxGeometry(SLOT_W, 0.6, model.slot.z1 - model.slot.z0), matDark);
          var topY = d.maxY;
          for (var j = model.g.ny - 1; j >= 0; j--) {
            var ii = Math.round((model.slot.x - model.g.x0) / model.g.res);
            if (model.fB[j * model.g.nx + ii] < 0) { topY = model.g.y0 + j * model.g.res; break; }
          }
          sb.position.set(model.slot.x, topY + 0.05, (model.slot.z0 + model.slot.z1) / 2);
          objs.push(sb);
        }
        if (model.cap) {
          var Rh = model.cap.R + CLEAR + CAP_RIM;
          var cg = new THREE.CylinderGeometry(Rh, Rh, CAP_HEAD, 48);
          cg.rotateX(Math.PI / 2);
          var cm = new THREE.Mesh(cg, matMain);
          cm.position.set(model.cap.x, model.cap.y, -CAP_HEAD / 2);
          objs.push(cm);
        }
        var cx = (d.minX + d.maxX) / 2, cy = (d.minY + d.maxY) / 2, cz = model.depth / 2;
        objs.forEach(function (o) { o.position.x -= cx; o.position.y -= cy; o.position.z -= cz; group.add(o); });
        var fitKey = d.w + 'x' + d.h;
        if (!fitted || fitKey !== lastFitKey) {
          var tv = Math.tan(camera.fov * Math.PI / 360), asp = Math.max(0.6, viewer.clientWidth / Math.max(1, viewer.clientHeight));
          dist = Math.max(d.w / (2 * tv * asp), d.h / (2 * tv)) * 1.18 + d.d;
          fitted = true; lastFitKey = fitKey;
        }
        applyColors();
        updateSummary();
        needsRender = true;
      }).catch(function () { showMsg('Die Schrift konnte nicht geladen werden. Bitte Seite neu laden.', true); });
    }
    function clearGroup() {
      if (!group) return;
      while (group.children.length) { var o = group.children.pop(); if (o.geometry) o.geometry.dispose(); }
      needsRender = true;
    }
    function applyColors() {
      if (!matMain) return;
      matMain.color.set(colorByName(state.main).hex);
      matSecond.color.set(colorByName(state.second).hex);
      needsRender = true;
    }
    function params() {
      return { text: state.text.trim().toUpperCase(), family: fontById(state.font).family, size: state.size, tracking: state.tracking, slant: fontById(state.font).slant || 0 };
    }

    var timer = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(updatePreview, 160); }

    /* Eingaben */
    var nameIn = $('[data-spar-name]');
    nameIn.maxLength = MAX_CHARS;
    nameIn.addEventListener('input', function () {
      var clean = nameIn.value.replace(/[^A-Za-zÄÖÜäöüß0-9 \-&!]/g, '');
      if (clean !== nameIn.value) { nameIn.value = clean; showMsg('Erlaubt sind Buchstaben, Zahlen, Leerzeichen, - & !', true); } else showMsg('');
      state.text = clean;
      schedule();
    });
    $$('[data-spar-font]').forEach(function (b) {
      var f = fontById(b.getAttribute('data-spar-font'));
      loadFont(f).then(function () { b.style.fontFamily = '"' + f.family + '"'; });
      b.addEventListener('click', function () {
        state.font = f.id;
        $$('[data-spar-font]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        schedule();
      });
    });
    function bindColors(attr, key) {
      $$('[' + attr + ']').forEach(function (b) {
        b.addEventListener('click', function () {
          state[key] = b.getAttribute(attr);
          $$('[' + attr + ']').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
          var out = $('[data-spar-colorname="' + key + '"]');
          if (out) out.textContent = state[key];
          applyColors();
          updateSummary();
        });
      });
    }
    bindColors('data-spar-main', 'main');
    bindColors('data-spar-second', 'second');
    $$('[data-spar-size]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.size = b.getAttribute('data-spar-size');
        $$('[data-spar-size]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        fitted = false;
        updateSummary();
        schedule();
      });
    });
    $$('[data-spar-ausf]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.ausf = b.getAttribute('data-spar-ausf');
        $$('[data-spar-ausf]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        updateSummary();
      });
    });
    var trackIn = $('[data-spar-tracking]');
    if (trackIn) trackIn.addEventListener('input', function () { state.tracking = parseFloat(trackIn.value); schedule(); });

    /* Preis & Variante */
    function currentVariant() {
      for (var v = 0; v < config.variants.length; v++) {
        var o = config.variants[v].options;
        if (o.indexOf(state.ausf) > -1 && o.indexOf(state.size) > -1) return config.variants[v];
      }
      return null;
    }
    function money(c) { return (c / 100).toLocaleString('de-DE', { style: 'currency', currency: config.currency || 'EUR' }); }
    function sizeText() {
      if (!model || !model.dims) return '';
      return model.dims.w + ' × ' + model.dims.h + ' × ' + model.dims.d + ' mm';
    }
    function updateSummary() {
      var v = currentVariant();
      $('[data-spar-price]').textContent = v ? money(v.price) : '–';
      $('[data-spar-size-out]').textContent = state.text.trim() ? sizeText() : '';
      var fit = $('[data-spar-fit]');
      if (fit) fit.textContent = model && state.text.trim() && model.g.scale < 0.999 ? 'Langer Name – die Schrift wurde auf ' + Math.round(model.g.h) + ' mm Höhe angepasst, damit die Spardose höchstens ' + MAX_W + ' mm breit wird.' : '';
      $$('[data-spar-size-price]').forEach(function (el) {
        var s = el.getAttribute('data-spar-size-price');
        for (var i = 0; i < config.variants.length; i++) {
          var o = config.variants[i].options;
          if (o.indexOf(s) > -1 && o.indexOf(state.ausf) > -1) el.textContent = money(config.variants[i].price);
        }
      });
      $$('[data-spar-ausf-price]').forEach(function (el) {
        var a = el.getAttribute('data-spar-ausf-price');
        for (var i = 0; i < config.variants.length; i++) {
          var o = config.variants[i].options;
          if (o.indexOf(a) > -1 && o.indexOf(state.size) > -1) el.textContent = money(config.variants[i].price);
        }
      });
      $('[data-spar-add]').disabled = !state.text.trim() || !v || !v.available;
    }

    function showMsg(t, err) {
      var el = $('[data-spar-msg]');
      el.textContent = t || '';
      el.classList.toggle('spar__msg--error', !!err);
    }

    /* Design-Code */
    function designCode() {
      return ['name=' + encodeURIComponent(state.text.trim()), 'font=' + state.font, 'size=' + state.size,
        'tracking=' + state.tracking, 'main=' + encodeURIComponent(state.main), 'second=' + encodeURIComponent(state.second)].join(';');
    }
    function readCode(code) {
      code.split(';').forEach(function (part) {
        var i = part.indexOf('=');
        if (i < 0) return;
        var k = part.slice(0, i).trim(), v = decodeURIComponent(part.slice(i + 1).trim());
        if (k === 'name') { state.text = v; nameIn.value = v; }
        else if (k === 'tracking') state.tracking = parseFloat(v) || 0;
        else if (k in state) state[k] = v;
      });
      $$('[data-spar-font]').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-spar-font') === state.font ? 'true' : 'false'); });
      $$('[data-spar-size]').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-spar-size') === state.size ? 'true' : 'false'); });
      $$('[data-spar-main]').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-spar-main') === state.main ? 'true' : 'false'); });
      $$('[data-spar-second]').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-spar-second') === state.second ? 'true' : 'false'); });
      if (trackIn) trackIn.value = state.tracking;
      fitted = false;
      updatePreview();
    }

    function postCart(fd) {
      var rootUrl = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      return fetch(rootUrl + 'cart/add.js', { method: 'POST', body: fd, headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); });
    }
    $('[data-spar-add]').addEventListener('click', function () {
      var v = currentVariant(), btn = this;
      if (!v || !state.text.trim()) return;
      btn.disabled = true; btn.classList.add('loading');
      showMsg('Wird in den Warenkorb gelegt …');
      var fd = new FormData();
      fd.append('id', v.id);
      fd.append('quantity', '1');
      fd.append('properties[Name]', state.text.trim().toUpperCase());
      fd.append('properties[Schrift]', fontById(state.font).label);
      if (state.ausf === 'Gedruckt') {
        fd.append('properties[Hauptfarbe]', state.main);
        fd.append('properties[Buchstabenfarbe]', state.second);
      }
      if (sizeText()) fd.append('properties[Maße]', sizeText());
      fd.append('properties[_Design-Code]', designCode());
      if (state.ausf === 'STL-Datei') fd.append('properties[STL-Dateien]', 'Werden nach der Bestellung per E-Mail gesendet');
      postCart(fd).then(function () {
        showMsg('Im Warenkorb! Du wirst weitergeleitet …');
        var rootUrl = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
        window.location.href = rootUrl + 'cart';
      }).catch(function (err) {
        btn.disabled = false; btn.classList.remove('loading');
        showMsg((err && (err.description || err.message)) || 'Das hat leider nicht geklappt. Bitte versuche es erneut.', true);
      });
    });

    /* Werkstatt */
    var ws = $('[data-spar-werkstatt]');
    if (ws) {
      $('[data-spar-code-load]').addEventListener('click', function () { readCode($('[data-spar-code]').value); });
      $('[data-spar-code-show]').addEventListener('click', function () { $('[data-spar-code]').value = designCode(); });
      $('[data-spar-download]').addEventListener('click', function () {
        if (!state.text.trim()) { showMsg('Bitte zuerst einen Namen eingeben oder einen Code übernehmen.', true); return; }
        showMsg('STL-Dateien werden erstellt …');
        loadFont(fontById(state.font)).then(function () {
          setTimeout(function () {
            var m, base;
            try {
              m = design(params(), 0.12);
              base = 'spardose-' + state.text.trim().toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-');
            } catch (e) { showMsg('Fehler beim Erstellen: ' + e.message, true); return; }
            bodyTrisAsync(m).then(function (bodyT) {
              var files = [
                [base + '-korpus.stl', stl(bodyT, 'Spardose Korpus - Landkautz')],
                [base + '-buchstaben.stl', stl(letterTris(m), 'Spardose Buchstaben - Landkautz')],
                [base + '-deckel.stl', stl(capTris(m), 'Spardose Deckel - Landkautz')]
              ];
              files.forEach(function (f, i) {
                setTimeout(function () {
                  var a = document.createElement('a');
                  a.href = URL.createObjectURL(f[1]); a.download = f[0];
                  document.body.appendChild(a); a.click(); a.remove();
                }, i * 400);
              });
              showMsg('Fertig: Korpus, Buchstaben und Deckel. Farbwechsel ab ' + m.depth.toFixed(1) + ' mm Höhe (Rückseite liegt auf dem Druckbett). Gewindeloch Ø ' + (2 * (m.cap ? m.cap.R : 0)).toFixed(0) + ' mm.');
            }).catch(function (e) {
              showMsg('Fehler beim Erstellen: ' + e.message, true);
            });
          }, 30);
        });
      });
    }

    try { setupViewer(); } catch (e) { renderer = null; viewer.classList.add('spar__viewer--nogl'); }
    applyColors();
    updateSummary();
    if (nameIn.value) { state.text = nameIn.value; schedule(); }
  }

  function boot() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-spar]'), function (el) {
      if (el.dataset.sparReady) return;
      el.dataset.sparReady = '1';
      init(el);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  document.addEventListener('shopify:section:load', boot);
})();
