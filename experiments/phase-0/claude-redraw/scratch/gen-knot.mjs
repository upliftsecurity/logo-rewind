// Builds the knot SVG from hand-set geometry for the top-left quadrant,
// mirrored about x = 544.5 and y = 516 (the knot is mirror-symmetric in shape).
//   node scratch/gen-knot.mjs <out.svg>
import fs from 'node:fs';

const W = 1088, H = 1031, MX = 1089, MY = 1032;
const f = (v) => +v.toFixed(1);
const mx = ([x, y]) => [MX - x, y];
const my = ([x, y]) => [x, MY - y];
const mxy = (p) => mx(my(p));
const pt = (p) => `${f(p[0])} ${f(p[1])}`;

// ---- hand-set geometry (image px) ----
const A1 = [33.4, 368.4];   // top-left lobe, left corner
const A2 = [390, 32];       // top-left lobe, top corner
const ARC_R = 388;          // outer arc radius of every lobe
const T0 = [544.5, 166], T2 = [544.5, 297], T3 = [475.4, 231.8];
const L0 = [177, 516], L1 = [244.4, 451.7], L2 = [312.5, 516];
// hole curve of the top-left lobe, from T3 round to L1 (three cubics)
const HOLE = [
  [[427.4, 195.8], [357, 158.6], [297, 158.6]],
  [[231, 158.6], [167, 227], [167, 295]],
  [[167, 348], [220, 412], L1],
];
const T1 = mx(T3), R0 = mx(L0), R1 = mx(L1), R2 = mx(L2);
const L3 = my(L1), B0 = my(T0), B2 = my(T2), B3 = my(T3), B1 = mxy(T3), R3 = mxy(L1);
const STAR_C = [544.5, 516];

const holeD = (map) => HOLE.map((seg) => 'C' + seg.map((p) => pt(map(p))).join(' ')).join(' ');
const id = (p) => p;
function lobe(map, sweep, r = ARC_R, hole = null) {
  // corner on band a end -> arc -> corner on band b end -> crossing cut -> hole -> crossing cut
  const h = hole ? hole.map((seg) => 'C' + seg.map(pt).join(' ')).join(' ') : holeD(map);
  return `M${pt(map(A1))} A${r} ${r} 0 0 ${sweep} ${pt(map(A2))} L${pt(map(T0))} L${pt(map(T3))} ${h} L${pt(map(L0))} Z`;
}
const poly = (...ps) => 'M' + ps.map(pt).join(' L') + ' Z';

// shading ramp across a band end: cut from P to Q, ramp of length len back into the band
function endRamp(gid, P, Q, inside, len, color, stops) {
  const e = [Q[0] - P[0], Q[1] - P[1]], el = Math.hypot(...e);
  let n = [e[1] / el, -e[0] / el];
  const M = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2];
  // n must point out of the band (away from `inside`)
  if ((inside[0] - M[0]) * n[0] + (inside[1] - M[1]) * n[1] > 0) n = [-n[0], -n[1]];
  const s = [M[0] - n[0] * len, M[1] - n[1] * len];
  const u = [e[0] / el, e[1] / el];
  const quad = [
    [P[0] - n[0] * (len + 4) - u[0] * 25, P[1] - n[1] * (len + 4) - u[1] * 25],
    [Q[0] - n[0] * (len + 4) + u[0] * 25, Q[1] - n[1] * (len + 4) + u[1] * 25],
    [Q[0] + n[0] * 4 + u[0] * 25, Q[1] + n[1] * 4 + u[1] * 25],
    [P[0] + n[0] * 4 - u[0] * 25, P[1] + n[1] * 4 - u[1] * 25],
  ];
  const grad = `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${f(s[0])}" y1="${f(s[1])}" x2="${f(M[0])}" y2="${f(M[1])}">` +
    stops.map(([o, a]) => `<stop offset="${o}" stop-color="${color}" stop-opacity="${a}"/>`).join('') + '</linearGradient>';
  return { grad, quad: poly(...quad) };
}

const lin = (gid, a, b, stops) => `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}">` +
  stops.map(([o, c, a2]) => `<stop offset="${o}" stop-color="${c}"${a2 !== undefined ? ` stop-opacity="${a2}"` : ''}/>`).join('') + '</linearGradient>';
const rad = (gid, c, r, stops) => `<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="${f(c[0])}" cy="${f(c[1])}" r="${r}">` +
  stops.map(([o, col]) => `<stop offset="${o}" stop-color="${col}"/>`).join('') + '</radialGradient>';
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

const C = JSON.parse(fs.readFileSync(new URL('./knot-colors.json', import.meta.url)));

const defs = [];
const body = [];
const lobes = [
  { name: 'top-left', map: id, sweep: 1 },
  { name: 'top-right', map: mx, sweep: 0 },
  { name: 'bottom-left', map: my, sweep: 0 },
  { name: 'bottom-right', map: mxy, sweep: 1 },
];
for (const L of lobes) {
  const c = C.lobes[L.name];
  const d = lobe(L.map, L.sweep, c.r, c.hole);
  const gid = `grad-lobe-${L.name}`;
  if (c.radial) defs.push(rad(gid, c.radial.c, c.radial.r, c.stops));
  else defs.push(lin(gid, c.from, c.to, c.stops));
  defs.push(`<clipPath id="clip-lobe-${L.name}"><path id="clip-shape-lobe-${L.name}" d="${d}"/></clipPath>`);
  body.push(`<path id="lobe-${L.name}" fill="url(#${gid})" d="${d}"/>`);
  for (const r of c.ramps || []) {
    // r.end: 'a' = end at the side lobe cut (L0-L1 in TL frame), 'b' = top cut (T0-T3)
    const [P, Q] = r.end === 'a' ? [L.map(L0), L.map(L1)] : [L.map(T0), L.map(T3)];
    const inside = L.map(r.end === 'a' ? [120, 420] : [460, 120]);
    const rg = endRamp(`grad-${r.id}`, P, Q, inside, r.len, r.color, r.stops);
    defs.push(rg.grad);
    body.push(`<path id="${r.id}" clip-path="url(#clip-lobe-${L.name})" fill="url(#grad-${r.id})" d="${rg.quad}"/>`);
  }
}
const bands = {
  'band-top-right': { d: poly(T1, R1, R2, T2), a: mid(T1, T2), b: mid(R1, R2) },
  'band-top-left': { d: poly(T3, T2, L2, L1), a: mid(T3, T2), b: mid(L1, L2) },
  'band-bottom-left': { d: poly(L2, L3, B3, B2), a: mid(L2, L3), b: mid(B3, B2) },
  'band-bottom-right': { d: poly(R2, R3, B1, B2), a: mid(R2, R3), b: mid(B1, B2) },
};
for (const [name, b] of Object.entries(bands)) {
  defs.push(lin(`grad-${name}`, b.a, b.b, C.bands[name]));
  body.push(`<path id="${name}" fill="url(#grad-${name})" d="${b.d}"/>`);
}
const crossings = {
  'crossing-top-left': { d: poly(T0, T2, T3), a: T0, b: T2 },
  'crossing-top-right': { d: poly(T0, T1, T2), a: T0, b: T2 },
  'crossing-bottom-left': { d: poly(B0, B2, B3), a: B3, b: [544.5, 800] },
  'crossing-bottom-right': { d: poly(B0, B1, B2), a: B2, b: B0 },
  'crossing-left': { d: poly(L0, L1, L2, L3), a: L0, b: L2 },
  'crossing-right': { d: poly(R0, R1, R2, R3), a: R2, b: R0 },
};
for (const [name, x] of Object.entries(crossings)) {
  const c = C.crossings[name];
  if (Array.isArray(c)) {
    defs.push(lin(`grad-${name}`, x.a, x.b, c));
    body.push(`<path id="${name}" fill="url(#grad-${name})" d="${x.d}"/>`);
  } else body.push(`<path id="${name}" fill="${c}" d="${x.d}"/>`);
}
// four-point star: cubic sides, each symmetric about its diagonal
{
  const [cx, cy] = STAR_C, [ht, hb, hl, hr] = C.star.tips, [p, q] = C.star.ctrl;
  const s = (x, y) => pt([cx + x, cy + y]);
  const d = `M${s(0, -ht)} C${s(p, -q)} ${s(q, -p)} ${s(hr, 0)} C${s(q, p)} ${s(p, q)} ${s(0, hb)} ` +
    `C${s(-p, q)} ${s(-q, p)} ${s(-hl, 0)} C${s(-q, -p)} ${s(-p, -q)} ${s(0, -ht)} Z`;
  body.push(`<path id="star" fill="${C.star.fill}" d="${d}"/>`);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect id="background" x="0" y="0" width="${W}" height="${H}" fill="#020302"/>
  ${defs.join('\n  ')}
  ${body.join('\n  ')}
</svg>
`;
fs.writeFileSync(process.argv[2], svg);
console.log('wrote', process.argv[2]);
