/* Raumwerk – Grundriss-Erkennung aus einem Bild (läuft komplett auf dem Gerät)
 *
 * Ablauf:
 *  1. Graustufen -> dunkle Pixel (globale Otsu-Schwelle + lokale Schwelle, robust bei Fotos)
 *  2. Distanztransformation: Strichstärke je Pixel; daraus Wandstärke schätzen
 *  3. „Öffnen“ mit Radius r: alles Dünne (Text, Maßketten, Möbel, Türbögen, Fensterlinien) fällt weg -> Wandmaske
 *  4. Wände um Türbreite verdicken, Außenbereich fluten -> eingeschlossene Flächen = Räume
 *  5. Raumumriss verfolgen, vereinfachen, rechtwinklig machen, Kanten bis zur Wandmitte schieben
 *  6. Gemeinsame Wände ausrichten (gleiche Koordinaten), Lücken in Wänden -> Türen (innen) / Fenster (außen)
 * Alle Ergebnisse in Pixeln des übergebenen Bildes.
 */
(function (root) {
  'use strict';

  function otsu(g, n) {
    const h = new Float64Array(256);
    for (let i = 0; i < n; i++) h[g[i]]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i];
    let sB = 0, wB = 0, best = 0, t = 128;
    for (let i = 0; i < 256; i++) {
      wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; t = i; }
    }
    return t;
  }

  function boxMean(g, w, h, r) { // Mittelwert in (2r+1)² über Integralbild
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      }
    }
    return out;
  }

  // Abstand jedes 1-Pixels zum nächsten 0-Pixel (Chamfer 1/√2); Bildrand zählt als 0
  function dist(mask, w, h, edgeZero = true) {
    const d = new Float32Array(w * h), INF = 1e9, D = 1.4142, E1 = edgeZero ? 1 : INF, ED = edgeZero ? D : INF;
    for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x; if (!d[k]) continue;
      let v = d[k];
      v = Math.min(v, x > 0 ? d[k - 1] + 1 : E1);
      v = Math.min(v, y > 0 ? d[k - w] + 1 : E1);
      v = Math.min(v, x > 0 && y > 0 ? d[k - w - 1] + D : ED);
      v = Math.min(v, x < w - 1 && y > 0 ? d[k - w + 1] + D : ED);
      d[k] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const k = y * w + x; if (!d[k]) continue;
      let v = d[k];
      v = Math.min(v, x < w - 1 ? d[k + 1] + 1 : E1);
      v = Math.min(v, y < h - 1 ? d[k + w] + 1 : E1);
      v = Math.min(v, x < w - 1 && y < h - 1 ? d[k + w + 1] + D : ED);
      v = Math.min(v, x > 0 && y < h - 1 ? d[k + w - 1] + D : ED);
      d[k] = v;
    }
    return d;
  }
  const not = m => { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = m[i] ? 0 : 1; return o; };
  function dilate(m, w, h, r) { const d = dist(not(m), w, h, false), o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = m[i] || d[i] <= r ? 1 : 0; return o; }
  function erode(m, w, h, r) { const d = dist(m, w, h), o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = d[i] > r ? 1 : 0; return o; }

  function label(m, w, h) { // 4-Nachbarschaft; liefert Labels und Flächen
    const L = new Int32Array(w * h), q = new Int32Array(w * h), areas = [0];
    let id = 0;
    for (let s = 0; s < w * h; s++) {
      if (!m[s] || L[s]) continue;
      id++; let qh = 0, qt = 0, a = 0; q[qt++] = s; L[s] = id;
      while (qh < qt) {
        const k = q[qh++], x = k % w; a++;
        if (x > 0 && m[k - 1] && !L[k - 1]) { L[k - 1] = id; q[qt++] = k - 1; }
        if (x < w - 1 && m[k + 1] && !L[k + 1]) { L[k + 1] = id; q[qt++] = k + 1; }
        if (k >= w && m[k - w] && !L[k - w]) { L[k - w] = id; q[qt++] = k - w; }
        if (k < w * h - w && m[k + w] && !L[k + w]) { L[k + w] = id; q[qt++] = k + w; }
      }
      areas.push(a);
    }
    return {L, areas, n: id};
  }

  // Schiefe Fotos: Winkel, bei dem die dicken Striche die schärfsten Zeilen-/Spaltenprofile ergeben (±8°)
  function skewAngle(gray, w, h) {
    const n = w * h, ot = otsu(gray, n), dark = new Uint8Array(n);
    for (let i = 0; i < n; i++) dark[i] = gray[i] < ot ? 1 : 0;
    const core = erode(dark, w, h, 1.5), xs = [], ys = [];
    for (let i = 0; i < n; i++) if (core[i]) { xs.push(i % w); ys.push((i / w) | 0); }
    if (xs.length < 200) return 0;
    const step = Math.max(1, Math.floor(xs.length / 40000)), D = Math.ceil(Math.hypot(w, h)) + 2;
    const score = deg => {
      const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), hy = new Float32Array(2 * D), hx = new Float32Array(2 * D);
      for (let i = 0; i < xs.length; i += step) { hy[Math.round(-xs[i] * s + ys[i] * c) + D]++; hx[Math.round(xs[i] * c + ys[i] * s) + D]++; }
      let v = 0; for (let i = 0; i < 2 * D; i++) v += hy[i] * hy[i] + hx[i] * hx[i]; return v;
    };
    let best = 0, bv = -1;
    for (let d = -8; d <= 8.001; d += 0.25) { const v = score(d); if (v > bv) { bv = v; best = d; } }
    const c0 = best; for (let d = c0 - 0.25; d <= c0 + 0.25; d += 0.05) { const v = score(d); if (v > bv) { bv = v; best = d; } }
    return Math.abs(best) < 0.15 ? 0 : Math.round(best * 100) / 100;
  }

  // Umriss einer Fläche als Polygon (Pixelkanten verketten, äußere Schleife)
  function outline(L, id, w, h, bb) {
    const edges = new Map(), key = (x, y) => y * (w + 2) + x;
    const add = (x1, y1, x2, y2) => { const k = key(x1, y1); if (!edges.has(k)) edges.set(k, []); edges.get(k).push([x2, y2]); };
    const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && L[y * w + x] === id;
    for (let y = bb[1]; y <= bb[3]; y++) for (let x = bb[0]; x <= bb[2]; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
    let best = null;
    const used = new Set();
    for (const [k0, list] of edges) {
      for (let li = 0; li < list.length; li++) {
        const tag = k0 + ':' + li; if (used.has(tag)) continue;
        const loop = []; let cx = k0 % (w + 2), cy = Math.floor(k0 / (w + 2)), ck = k0, ci = li, guard = 0;
        while (guard++ < 4e6) {
          used.add(ck + ':' + ci); loop.push([cx, cy]);
          const nx = edges.get(ck)[ci]; cx = nx[0]; cy = nx[1]; ck = key(cx, cy);
          if (ck === k0) break;
          const outs = edges.get(ck); if (!outs) break;
          ci = outs.findIndex((_, i) => !used.has(ck + ':' + i)); if (ci < 0) break;
        }
        if (!best || loop.length > best.length) best = loop;
      }
    }
    if (!best) return [];
    const out = []; // gerade Stücke zusammenfassen
    for (let i = 0; i < best.length; i++) {
      const p = best[(i + best.length - 1) % best.length], c = best[i], n = best[(i + 1) % best.length];
      if ((p[0] === c[0] && c[0] === n[0]) || (p[1] === c[1] && c[1] === n[1])) continue;
      out.push(c);
    }
    return out;
  }

  function simplify(pts, eps) { // Douglas-Peucker für geschlossene Polygone
    if (pts.length < 5) return pts;
    const dl = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L; };
    const rec = (arr) => {
      let mi = -1, md = 0; for (let i = 1; i < arr.length - 1; i++) { const d = dl(arr[i], arr[0], arr[arr.length - 1]); if (d > md) { md = d; mi = i; } }
      if (md > eps) { const a = rec(arr.slice(0, mi + 1)), b = rec(arr.slice(mi)); return a.slice(0, -1).concat(b); }
      return [arr[0], arr[arr.length - 1]];
    };
    let far = 0, fd = 0; for (let i = 0; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = rec(pts.slice(0, far + 1)), b = rec(pts.slice(far).concat([pts[0]]));
    return a.slice(0, -1).concat(b.slice(0, -1));
  }

  // Kanten als Geraden: H (y = c), V (x = c) oder D (Punkt + Richtung)
  function toLines(pts, tolDeg) {
    let lines = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], ang = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI) % 180, len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      if (ang < tolDeg || ang > 180 - tolDeg) lines.push({o: 'H', c: (a[1] + b[1]) / 2, len, a, b});
      else if (Math.abs(ang - 90) < tolDeg) lines.push({o: 'V', c: (a[0] + b[0]) / 2, len, a, b});
      else lines.push({o: 'D', p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: [dx / len, dy / len], len, a, b});
    }
    // gleiche Richtung hintereinander zusammenfassen (gewichteter Mittelwert)
    let changed = true;
    while (changed && lines.length > 3) {
      changed = false;
      for (let i = 0; i < lines.length; i++) {
        const A = lines[i], B = lines[(i + 1) % lines.length];
        if (A.o === B.o && A.o !== 'D' && Math.abs(A.c - B.c) < 1e9) {
          if (Math.abs(A.c - B.c) <= Math.max(2, 0.04 * (A.len + B.len))) {
            const c = (A.c * A.len + B.c * B.len) / (A.len + B.len);
            lines[i] = {o: A.o, c, len: A.len + B.len, a: A.a, b: B.b}; lines.splice((i + 1) % lines.length, 1); changed = true; break;
          } else { // Versatz: senkrechte Verbindung einfügen
            const p = A.b, n = {o: A.o === 'H' ? 'V' : 'H', c: A.o === 'H' ? p[0] : p[1], len: Math.abs(A.c - B.c), a: p, b: B.a};
            lines.splice(i + 1, 0, n); changed = true; break;
          }
        }
      }
    }
    return lines;
  }
  function meet(A, B) {
    const pd = L => L.o === 'H' ? [[0, L.c], [1, 0]] : L.o === 'V' ? [[L.c, 0], [0, 1]] : [L.p, L.d];
    if (A.o === 'H' && B.o === 'V') return [B.c, A.c];
    if (A.o === 'V' && B.o === 'H') return [A.c, B.c];
    const [p, d] = pd(A), [q, e] = pd(B), den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-6) return A.b ? [(A.b[0] + B.a[0]) / 2, (A.b[1] + B.a[1]) / 2] : null;
    const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
    return [p[0] + d[0] * t, p[1] + d[1] * t];
  }
  const polyFromLines = lines => lines.map((L, i) => meet(lines[(i + lines.length - 1) % lines.length], L));
  function inPoly(x, y, pts) { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
  function area(pts) { let s = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; }

  /**
   * gray: Uint8Array (0..255), w, h
   * opts: { sens: -1..1 (Schwelle), fine: 0.5..2 (Filter für dünne Linien), gap: 0.5..2 (Türlücken), angle: Grad oder null }
   */
  function analyze(gray0, w, h, opts) {
    opts = Object.assign({sens: 0, fine: 1, gap: 1}, opts || {});
    const n = w * h;
    let gray = gray0;
    if (opts.blur > 0) { // schraffierte oder nur umrandete Wände: Weichzeichnen macht sie zu grauen Flächen, einzelne Linien werden hell
      let b = Float32Array.from(gray0); for (let i = 0; i < 2; i++) b = boxMean(b, w, h, Math.round(opts.blur));
      gray = new Uint8Array(n); for (let i = 0; i < n; i++) gray[i] = b[i];
    }
    // 1. Dunkle Pixel
    const ot = otsu(gray, n), mean = boxMean(gray, w, h, Math.max(15, Math.round(Math.max(w, h) / 12)));
    const dark = new Uint8Array(n), tG = ot + opts.sens * 40;
    for (let i = 0; i < n; i++) dark[i] = gray[i] < tG && (gray[i] < mean[i] - 12 + opts.sens * 25 || gray[i] < tG - 45) ? 1 : 0;
    // 2. Strichstärke
    const dd = dist(dark, w, h), ridge = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const k = y * w + x, v = dd[k]; if (v < 1.5) continue;
      if (v >= dd[k - 1] && v >= dd[k + 1] && v >= dd[k - w] && v >= dd[k + w]) ridge.push(v);
    }
    ridge.sort((a, b) => a - b);
    const pct = q => ridge.length ? ridge[Math.min(ridge.length - 1, Math.floor(q * ridge.length))] : 2;
    const thick = 2 * pct(0.97);
    // dünnste Wand = erster deutlicher Gipfel im Strichstärke-Histogramm oberhalb von Schrift/Linien (halbe Stärke ≥ 2,5 px)
    const bins = new Float64Array(80);
    for (const v of ridge) if (v >= 2.5) bins[Math.min(79, Math.round(v * 2))]++;
    let mx = 0; for (let i = 0; i < 80; i++) mx = Math.max(mx, bins[i]);
    let thinHalf = thick / 2;
    for (let i = 5; i < 80; i++) { const v = bins[i] + 0.5 * ((bins[i - 1] || 0) + (bins[i + 1] || 0)); if (v >= Math.max(12, 0.15 * mx)) { thinHalf = i / 2; break; } }
    const r = Math.max(1.4, Math.min(6, 0.6 * thinHalf)) * opts.fine;
    // 3. Öffnen: dünne Linien entfernen
    let W = dilate(erode(dark, w, h, r), w, h, r + 0.5);
    // kleine Bruchstücke (Text in Fettdruck, Punkte) entfernen
    {
      const lb = label(W, w, h), minA = Math.max(30, thick * thick * 3);
      const bb = Array.from({length: lb.n + 1}, () => [w, h, -1, -1]);
      for (let k = 0; k < n; k++) { const id = lb.L[k]; if (!id) continue; const x = k % w, y = (k / w) | 0, b = bb[id]; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
      for (let k = 0; k < n; k++) { const id = lb.L[k]; if (!id) continue; const b = bb[id]; if (lb.areas[id] < minA || Math.max(b[2] - b[0], b[3] - b[1]) < thick * 3) W[k] = 0; }
    }
    // Wandstärke aus der bereinigten Maske
    const dW = dist(W, w, h), wr = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = y * w + x, v = dW[k]; if (v >= 1 && v >= dW[k - 1] && v >= dW[k + 1] && v >= dW[k - w] && v >= dW[k + w]) wr.push(v); }
    wr.sort((a, b) => a - b);
    const T = Math.max(3, 2 * (wr.length ? wr[Math.floor(wr.length * 0.9)] : thick / 2)); // dicke (Außen-)Wand in px
    const Tin = Math.max(2, 2 * (wr.length ? wr[Math.floor(wr.length * 0.35)] : thinHalf));
    // 4. Tür- und Fensterlücken schließen: Lücke in einer Zeile/Spalte zwischen zwei Wandstücken überbrücken,
    //    wenn mindestens eine Seite ein langes Wandstück in dieser Richtung ist (Flure zwischen zwei Wänden bleiben offen)
    const g = Math.round(T * 1.7 * opts.gap), Lshort = T * 4.6 * opts.gap, Llong = T * 8 * opts.gap, longRun = T * 2;
    const barrier = Uint8Array.from(W);
    // Lauflängen je Pixel waagerecht (hr) und senkrecht (vr)
    const hr = new Uint16Array(n), vr = new Uint16Array(n);
    for (let y = 0; y < h; y++) { let x = 0; while (x < w) { if (!W[y * w + x]) { x++; continue; } let j = x; while (j < w && W[y * w + j]) j++; for (let k = x; k < j; k++) hr[y * w + k] = j - x; x = j; } }
    for (let x = 0; x < w; x++) { let y = 0; while (y < h) { if (!W[y * w + x]) { y++; continue; } let j = y; while (j < h && W[j * w + x]) j++; for (let k = y; k < j; k++) vr[k * w + x] = j - y; y = j; } }
    // Ein Wandstück zählt nur als Tür-/Fensteranschlag, wenn es dort frei endet (keine T-Kreuzung)
    const bridge = (len, get, perp, set) => {
      let prevEnd = -1, prevLen = 0, i = 0;
      while (i < len) {
        if (!get(i)) { i++; continue; }
        let j = i; while (j < len && get(j)) j++;
        const runLen = j - i;
        if (prevEnd >= 0) {
          const gap = i - prevEnd, aFree = perp(prevEnd - 1) < longRun, bFree = perp(i) < longRun;
          const aLong = prevLen >= longRun && aFree, bLong = runLen >= longRun && bFree;
          const okShort = gap <= Lshort && (aLong || bLong), okLong = gap <= Llong && aLong && bLong;
          if (gap > 0 && (okShort || okLong)) for (let k = prevEnd; k < i; k++) set(k);
        }
        prevEnd = j; prevLen = runLen; i = j;
      }
    };
    for (let y = 0; y < h; y++) bridge(w, x => W[y * w + x], x => vr[y * w + x], x => { barrier[y * w + x] = 1; });
    for (let x = 0; x < w; x++) bridge(h, y => W[y * w + x], y => hr[y * w + x], y => { barrier[y * w + x] = 1; });
    const free = not(barrier);
    const lb = label(free, w, h), touches = new Uint8Array(lb.n + 1);
    for (let x = 0; x < w; x++) { touches[lb.L[x]] = 1; touches[lb.L[(h - 1) * w + x]] = 1; }
    for (let y = 0; y < h; y++) { touches[lb.L[y * w]] = 1; touches[lb.L[y * w + w - 1]] = 1; }
    const bb = Array.from({length: lb.n + 1}, () => [w, h, -1, -1]);
    for (let k = 0; k < n; k++) { const id = lb.L[k]; if (!id) continue; const x = k % w, y = (k / w) | 0, b = bb[id]; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
    const minRoom = Math.max(64, (T * 2.5) * (T * 2.5));
    let rooms = [];
    for (let id = 1; id <= lb.n; id++) {
      if (touches[id] || lb.areas[id] < minRoom) continue;
      const b = bb[id]; if (b[2] - b[0] < T * 0.8 || b[3] - b[1] < T * 0.8) continue;
      let pts = outline(lb.L, id, w, h, b);
      if (pts.length < 3) continue;
      pts = simplify(pts, Math.max(1.5, T * 0.45));
      if (pts.length < 3 || Math.abs(area(pts)) < minRoom * 0.5) continue;
      rooms.push({id, pts, areaPx: lb.areas[id]});
    }
    // 5. Kanten bis zur Wandmitte schieben
    const isW = (x, y) => { x = Math.round(x); y = Math.round(y); return x >= 0 && y >= 0 && x < w && y < h && W[y * w + x] === 1; };
    for (const R of rooms) {
      let lines = toLines(R.pts, 14);
      if (lines.length < 3) { R.dead = true; continue; }
      let poly = polyFromLines(lines); if (poly.some(p => !p)) { R.dead = true; continue; }
      const ccw = area(poly) < 0;
      lines.forEach((L, i) => {
        const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
        let nx = dy / len, ny = -dx / len; if (ccw) { nx = -nx; ny = -ny; }
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        if (inPoly(mx + nx * 2, my + ny * 2, poly)) { nx = -nx; ny = -ny; }
        const S = Math.max(6, Math.min(40, Math.round(len / 3))), frac = s => { let c = 0; for (let j = 0; j < S; j++) { const t = 0.12 + 0.76 * (j + .5) / S; if (isW(a[0] + dx * t + nx * s, a[1] + dy * t + ny * s)) c++; } return c / S; };
        let sIn = -1, sOut = -1, max = T * 3;
        for (let s = 0; s <= max; s++) { const f = frac(s); if (sIn < 0 && f >= 0.25) sIn = s; else if (sIn >= 0 && f < 0.25) { sOut = s; break; } }
        let shift = sIn < 0 ? T / 2 : sOut < 0 ? sIn + T / 2 : (sIn + sOut) / 2;
        L.wall = sIn >= 0 && sOut >= 0 ? sOut - sIn : T; L.ext = false;
        if (L.o === 'H') L.c += ny * shift; else if (L.o === 'V') L.c += nx * shift; else L.p = [L.p[0] + nx * shift, L.p[1] + ny * shift];
        L.n = [nx, ny];
      });
      R.lines = lines;
    }
    rooms = rooms.filter(R => !R.dead);
    // 6. Gemeinsame Wände auf dieselbe Koordinate legen
    const tol = Math.max(3, T * 0.7);
    for (const o of ['H', 'V']) {
      const all = []; rooms.forEach(R => R.lines.forEach(L => { if (L.o === o) all.push(L); }));
      all.sort((a, b) => a.c - b.c);
      let grp = [];
      const flush = () => { if (!grp.length) return; const s = grp.reduce((a, L) => a + L.c * L.len, 0) / grp.reduce((a, L) => a + L.len, 0); grp.forEach(L => L.c = s); grp = []; };
      for (const L of all) { if (grp.length && L.c - grp[grp.length - 1].c > tol) flush(); grp.push(L); }
      flush();
    }
    for (const R of rooms) { R.poly = polyFromLines(R.lines); const xs = R.pts.map(p => p[0]), ys = R.pts.map(p => p[1]), m = T * 4; if (R.poly.some(p => !p || p[0] < Math.min(...xs) - m || p[0] > Math.max(...xs) + m || p[1] < Math.min(...ys) - m || p[1] > Math.max(...ys) + m)) R.poly = [null]; }
    rooms = rooms.filter(R => R.poly.every(p => p && isFinite(p[0]) && isFinite(p[1])) && Math.abs(area(R.poly)) > minRoom * 0.5);
    // 7. Öffnungen: Lücken in der Wand entlang jeder Raumkante
    const openings = [];
    for (const R of rooms) {
      const P = R.poly;
      R.lines.forEach((L, i) => {
        const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy); if (len < T * 2) return;
        const ux = dx / len, uy = dy / len, nx = -uy, ny = ux, half = Math.max(1.5, (L.wall || T) / 2 + 1), margin = Math.max(T * 0.6, 3);
        let run = -1;
        const end = s => {
          const gl = s - run; run = -1;
          if (gl < Math.max(T * 1.1, 6) || gl > T * 12) return;
          const mid = s - gl / 2, cx = a[0] + ux * mid, cy = a[1] + uy * mid, probe = (L.wall || T) / 2 + Math.max(4, T * 0.8);
          const o1 = rooms.some(Q => Q !== R && inPoly(cx + L.n[0] * probe, cy + L.n[1] * probe, Q.poly));
          let type = o1 ? 'door' : 'win';
          if (!o1 && gl < T * 5) { // außen: Türbogen (Viertelkreis um ein Lückenende, Radius = Lückenbreite) -> Haustür
            for (const hs of [-1, 1]) {
              const hx = cx + ux * hs * gl / 2, hy = cy + uy * hs * gl / 2; let c = 0;
              for (let k = 0; k < 180; k++) {
                const ang = k / 180 * Math.PI * 2, px = Math.round(hx + Math.cos(ang) * gl), py = Math.round(hy + Math.sin(ang) * gl);
                let hit = false;
                for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) { const qx = px + dx, qy = py + dy; if (qx >= 0 && qy >= 0 && qx < w && qy < h && dark[qy * w + qx] && !W[qy * w + qx]) hit = true; }
                if (hit) c++;
              }
              if (c >= 30) type = 'door'; // ≥ 60° Bogen gefunden
            }
          }
          openings.push({x: cx, y: cy, w: gl, type, horiz: Math.abs(ux) > Math.abs(uy)});
        };
        for (let s = margin; s <= len - margin; s++) {
          let wall = false; for (let t = -half; t <= half && !wall; t += 1) if (isW(a[0] + ux * s + nx * t, a[1] + uy * s + ny * t)) wall = true;
          if (!wall && run < 0) run = s; else if (wall && run >= 0) end(s);
        }
        if (run >= 0) end(len - margin);
      });
    }
    const ops = []; // doppelte (von beiden Räumen gefundene) zusammenfassen
    for (const o of openings) { const q = ops.find(p => Math.hypot(p.x - o.x, p.y - o.y) < T * 2); if (q) { if (o.type === 'door') q.type = 'door'; q.w = Math.max(q.w, o.w); } else ops.push(o); }
    return {rooms: rooms.map(R => ({pts: R.poly, areaPx: Math.abs(area(R.poly))})), openings: ops, wall: W, barrier, T, Tin, r, g};
  }

  function analyzeBest(gray, w, h, opts) {
    const base = Math.max(w, h) / 500; let best = null;
    for (const bl of [0, Math.max(2, base * 1.5), Math.max(3, base * 3)]) {
      const r = analyze(gray, w, h, Object.assign({}, opts, {blur: bl}));
      const score = r.rooms.length * 1000 + r.rooms.reduce((a, q) => a + q.areaPx, 0) / (w * h) * 500;
      if (!best || score > best.score * 1.15) { best = r; best.score = score; best.blur = bl; }
      if (bl === 0 && r.rooms.length >= 3) break; // gefüllte Wände: erster Versuch reicht
    }
    return best;
  }

  root.PlanRecog = {analyze, analyzeBest, skewAngle, inPoly, area};
  if (typeof module !== 'undefined') module.exports = root.PlanRecog;
})(typeof window !== 'undefined' ? window : globalThis);
