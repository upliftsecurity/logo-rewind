// Geometry helpers for the defect analysis: outline tracing, straight runs,
// line, circle and quadratic fits.

/** Ordered outer outline of the component containing `start` (Moore neighbour tracing). */
export function traceOutline(mask, w, h, start) {
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
  const sx = start % w, sy = (start - sx) / w;
  const pts = [[sx, sy]];
  let x = sx, y = sy, d = 6; // came from the west: start searching north-west-ish
  for (let guard = 0; guard < 4 * w * h; guard++) {
    let found = false;
    for (let k = 0; k < 8; k++) {
      const nd = (d + 6 + k) % 8;
      const nx = x + dirs[nd][0], ny = y + dirs[nd][1];
      if (at(nx, ny)) { x = nx; y = ny; d = nd; found = true; break; }
    }
    if (!found || (x === sx && y === sy)) break;
    pts.push([x, y]);
  }
  return pts;
}

/** First pixel of the mask in raster order (top-left of the outline). */
export function firstPixel(mask) {
  for (let i = 0; i < mask.length; i++) if (mask[i]) return i;
  return -1;
}

/** Total-least-squares line: { cx, cy, nx, ny } with unit normal (nx, ny). */
export function fitLine(pts) {
  let cx = 0, cy = 0;
  for (const [x, y] of pts) { cx += x; cy += y; }
  cx /= pts.length; cy /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); // direction of the line
  return { cx, cy, dx: Math.cos(th), dy: Math.sin(th), nx: -Math.sin(th), ny: Math.cos(th) };
}

export function lineResiduals(pts, L) {
  return pts.map(([x, y]) => (x - L.cx) * L.nx + (y - L.cy) * L.ny);
}

/** Residuals after fitting a quadratic (bow) along the line: what's left is wobble. */
export function bowAndWobble(pts, L) {
  const t = pts.map(([x, y]) => (x - L.cx) * L.dx + (y - L.cy) * L.dy);
  const r = lineResiduals(pts, L);
  // least squares r ~ a + b t + c t^2
  const n = pts.length;
  const S = new Float64Array(9), B = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    const f = [1, t[i], t[i] * t[i]];
    for (let a = 0; a < 3; a++) { B[a] += f[a] * r[i]; for (let b = 0; b < 3; b++) S[a * 3 + b] += f[a] * f[b]; }
  }
  const c = solve3(S, B);
  const tmin = Math.min(...t), tmax = Math.max(...t);
  const fit = (tt) => c[0] + c[1] * tt + c[2] * tt * tt;
  // Bow: the quadratic's largest departure from the chord between its ends.
  let bow = 0;
  for (let k = 0; k <= 20; k++) {
    const tt = tmin + ((tmax - tmin) * k) / 20;
    const chord = fit(tmin) + ((fit(tmax) - fit(tmin)) * (tt - tmin)) / (tmax - tmin || 1);
    if (Math.abs(fit(tt) - chord) > Math.abs(bow)) bow = fit(tt) - chord;
  }
  const wob = r.map((v, i) => v - fit(t[i]));
  return { bow, wobbleRms: rms(wob), wobbleMax: Math.max(...wob.map(Math.abs)), length: tmax - tmin };
}

function solve3(A, b) {
  const m = [[A[0], A[1], A[2], b[0]], [A[3], A[4], A[5], b[1]], [A[6], A[7], A[8], b[2]]];
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = i + 1; r < 3; r++) { const f = m[r][i] / (m[i][i] || 1e-12); for (let c = i; c < 4; c++) m[r][c] -= f * m[i][c]; }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) { let s = m[i][3]; for (let c = i + 1; c < 3; c++) s -= m[i][c] * x[c]; x[i] = s / (m[i][i] || 1e-12); }
  return x;
}

export function rms(v) {
  return Math.sqrt(v.reduce((s, x) => s + x * x, 0) / (v.length || 1));
}

/**
 * Split a closed outline into maximal straight runs: stretches whose points
 * stay within `tol` px of their best-fit line, at least `minLen` px long,
 * and flatter than a circle of radius `minRadius`. The last test tells a
 * straight edge from a stretch of a large arc, which also stays within `tol`
 * of a line for a while: a run's bow (its fitted curve's largest departure
 * from the chord) must be under length² / (8 × minRadius), the sagitta of
 * that circle over the run's length. 1500 px is arcRuns' largest radius, so
 * nothing counts as both.
 */
export function straightRuns(pts, { tol = 2, minLen = 80, step = 4, minRadius = 1500 } = {}) {
  const n = pts.length;
  const runs = [];
  const fits = (i, j) => {
    const seg = [];
    for (let k = i; k <= j; k++) seg.push(pts[k % n]);
    const L = fitLine(seg);
    return Math.max(...lineResiduals(seg, L).map(Math.abs)) <= tol;
  };
  let i = 0;
  const visited = new Uint8Array(n);
  while (i < n) {
    let j = i + step;
    if (!fits(i, Math.min(j, i + n - 1))) { i += step; continue; }
    while (j + step < i + n && fits(i, j + step)) j += step;
    const seg = [];
    for (let k = i; k <= j; k++) seg.push(pts[k % n]);
    const a = seg[0], b = seg[seg.length - 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= minLen && !visited[i % n] && flatterThan(seg, minRadius)) {
      runs.push({ from: i, to: j, pts: seg });
      for (let k = i; k <= j; k++) visited[k % n] = 1;
    }
    i = j + 1;
  }
  return runs;
}

/** True when a run bows less than a circle of radius `r` would over its length. */
export function flatterThan(pts, r) {
  const { bow, length } = bowAndWobble(pts, fitLine(pts));
  return Math.abs(bow) <= (length * length) / (8 * r);
}

/** Algebraic (Kåsa) circle fit: { cx, cy, r, rms }. */
export function fitCircle(pts) {
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  const n = pts.length;
  for (const [x, y] of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  // Solve [sxx sxy sx; sxy syy sy; sx sy n] [D E F]' = -[sxz syz sz]'
  const A = [sxx, sxy, sx, sxy, syy, sy, sx, sy, n];
  const [D, E, F] = solve3(A, [-sxz, -syz, -sz]);
  const cx = -D / 2, cy = -E / 2, r = Math.sqrt(cx * cx + cy * cy - F);
  const res = pts.map(([x, y]) => Math.hypot(x - cx, y - cy) - r);
  return { cx, cy, r, rms: rms(res), max: Math.max(...res.map(Math.abs)) };
}

/** Axis ratio of a mask's best-fit ellipse (from second moments); 1 for a circle. */
export function axisRatio(mask, w, h) {
  let n = 0, mx = 0, my = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) { n++; mx += i % w; my += Math.floor(i / w); }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) {
    const x = (i % w) - mx, y = Math.floor(i / w) - my;
    sxx += x * x; syy += y * y; sxy += x * y;
  }
  const tr = (sxx + syy) / n, det = (sxx * syy - sxy * sxy) / (n * n);
  const l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det));
  return { ratio: Math.sqrt(l1 / l2), cx: mx, cy: my, area: n };
}

/**
 * Split an outline into maximal circular-arc runs: stretches within `tol` px
 * of their best-fit circle, at least `minLen` points long, with a radius
 * below `maxRadius` (flatter runs count as straight) and turning at least
 * `minSweep` degrees.
 */
export function arcRuns(pts, { tol = 1.5, minLen = 120, maxRadius = 1500, minSweep = 20, step = 6 } = {}) {
  const n = pts.length;
  const seg = (i, j) => { const s = []; for (let k = i; k <= j; k++) s.push(pts[k % n]); return s; };
  const ok = (i, j) => { const c = fitCircle(seg(i, j)); return c.max <= tol && c.r < maxRadius ? c : null; };
  const runs = [];
  let i = 0;
  while (i < n) {
    let j = i + minLen;
    if (j >= i + n || !ok(i, j)) { i += step; continue; }
    while (j + step < i + n && ok(i, j + step)) j += step;
    const s = seg(i, j), c = fitCircle(s);
    const a0 = Math.atan2(s[0][1] - c.cy, s[0][0] - c.cx), a1 = Math.atan2(s[s.length - 1][1] - c.cy, s[s.length - 1][0] - c.cx);
    let sweep = Math.abs(a1 - a0) * 180 / Math.PI;
    if (sweep > 180) sweep = 360 - sweep;
    if (sweep >= minSweep) runs.push({ from: i, to: j, pts: s, circle: c, sweep });
    i = j + 1;
  }
  return runs;
}
