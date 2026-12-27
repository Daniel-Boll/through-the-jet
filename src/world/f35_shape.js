// F-35A outer mould line as analytic lofts. Owner: aircraft.
// FS frame: st = metres aft of the nose tip, x = right, y = up from nose tip height. Body frame: (x, y-1.02, st-3.35) = pilot eye at origin.
export const EYE_Y = 1.02, EYE_ST = 3.35;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Monotone cubic (Fritsch-Carlson) through [x, y, x, y, ...]
export function curve(...d) {
  const n = d.length / 2, X = [], Y = [], D = [], M = [];
  for (let i = 0; i < n; i++) { X.push(d[2 * i]); Y.push(d[2 * i + 1]); }
  for (let i = 0; i < n - 1; i++) D.push((Y[i + 1] - Y[i]) / (X[i + 1] - X[i]));
  M[0] = D[0]; M[n - 1] = D[n - 2];
  for (let i = 1; i < n - 1; i++) { if (D[i - 1] * D[i] <= 0) M[i] = 0; else { const h0 = X[i] - X[i - 1], h1 = X[i + 1] - X[i], a = 2 * h1 + h0, b = h1 + 2 * h0; M[i] = (a + b) / (a / D[i - 1] + b / D[i]); } }
  return x => {
    if (x <= X[0]) return Y[0]; if (x >= X[n - 1]) return Y[n - 1];
    let i = 0; while (x > X[i + 1]) i++;
    const h = X[i + 1] - X[i], t = (x - X[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * Y[i] + (t3 - 2 * t2 + t) * h * M[i] + (3 * t2 - 2 * t3) * Y[i + 1] + (t3 - t2) * h * M[i + 1];
  };
}

// ---------------------------------------------------------------- lifting surfaces
export const WING = { xr: 2.25, xt: 5.33, hx0: 2.33, hx1: 5.29, fx0: 1.84, fx1: 4.82, lef: .40 };
export const wLE = x => 7.90 + (x - 2.25) * (9.98 - 7.90) / (5.33 - 2.25);
export const wTE = x => 12.41 + (x - 1.79) * (11.52 - 12.41) / (5.33 - 1.79);
export const wHL = x => wLE(x) + WING.lef;                                   // leading edge flap hinge
export const wHT = x => 11.71 + (x - 1.79) * (10.94 - 11.71) / (4.82 - 1.79); // flaperon hinge
const naca = q => { q = clamp(q, 0, 1); return 5 * (.2969 * Math.sqrt(q) - .126 * q - .3516 * q * q + .2843 * q * q * q - .1015 * q * q * q * q); };
export const wMid = x => .27 + .03 * (x - 1.79) / 3.54;
const wT = x => lerp(.058, .046, clamp((x - 2.25) / 3.08, -.3, 1));
export function wingY(x, st, up) {
  const a = wLE(x), c = wTE(x) - a, q = clamp((st - a) / c, 0, 1), h = naca(q) * wT(x) * c, cam = .010 * c * Math.sin(Math.PI * Math.pow(q, .8)) - .012 * c * Math.pow(1 - q, 6);
  return wMid(x) + cam + (up ? h : -h);
}
// Stabilator planform (right side)
export const STAB = { y: .30, piv: [14.0, .30], xi: .86, xo: 3.42, xb: 1.67 };
export const sLE = x => 12.70 + (x - 1.90) * (13.73 - 12.70) / (3.42 - 1.90);
export const sTE = x => 15.70 + (x - 1.01) * (15.09 - 15.70) / (3.42 - 1.01);
export const boomEnd = x => 14.24 + (x - .85) * (14.05 - 14.24) / (1.60 - .85);
export const stabFront = x => x < STAB.xb ? boomEnd(x) + .035 : Math.max(sLE(x), lerp(13.02, 12.70, (x - STAB.xb) / (1.90 - STAB.xb)));
export function stabY(x, st, up) {
  const a = sLE(Math.max(x, 1.5)), c = sTE(x) - a, q = clamp((st - a) / c, 0, 1);
  const h = naca(q) * .040 * c * lerp(1, .8, (x - 1) / 2.4); return STAB.y + (up ? h : -h);
}
// Fin: span parameter s 0..1 (y .30 -> 2.40 along the canted plane)
export const FIN = { y0: .34, y1: 2.40, slope: .3586 };
export const fLE = s => lerp(11.42, 13.53, s), fTE = s => lerp(13.86, 14.82, s), fH = s => lerp(13.25, 14.27, s);
export const finX = s => 1.42 + (lerp(FIN.y0, FIN.y1, s) - .42) * FIN.slope;
export const finLen = Math.hypot(2.06, 2.06 * FIN.slope);
export function finT(s, st) { const c = fTE(s) - fLE(s); return naca((st - fLE(s)) / c) * lerp(.050, .040, s) * c; }

// ---------------------------------------------------------------- fuselage control curves (per control point: x(st), y(st), st0 = where it starts on the forward/aft joint)
const C = (sx, sy) => ({ x: sx, y: sy });
export const top = curve(0, 0, .12, .063, .25, .125, .5, .235, 1, .395, 1.3, .465, 1.76, .53, 1.92, .66, 2.25, .90, 2.5, 1.07, 2.76, 1.19, 3.05, 1.29, 3.5, 1.35, 3.9, 1.34, 4.3, 1.30, 4.8, 1.25, 5.5, 1.205, 6.25, 1.17, 7, 1.135, 8.25, 1.09, 9, 1.07, 10, 1.03, 11, 1.01, 11.75, .98, 12.5, .95, 13.34, .92);
export const bot = curve(0, 0, .12, -.065, .25, -.13, .5, -.24, 1, -.40, 1.3, -.47, 1.75, -.53, 2.25, -.55, 2.93, -.57, 3.5, -.62, 4, -.64, 4.8, -.655, 5.5, -.70, 6.25, -.80, 7, -.83, 8.25, -.835, 9, -.86, 10, -.875, 10.5, -.95, 11, -1.06, 11.3, -1.03, 11.75, -.90, 12.5, -.70, 13.34, -.48);
const sill = C(curve(1.76, 0, 2.05, .28, 2.45, .49, 2.93, .61, 3.25, .622, 3.55, .612, 4.05, .55, 4.56, .455, 5, .455, 5.5, .47, 7.5, .49, 10, .49, 11.75, .50, 13.34, .495),
  curve(1.76, .53, 2.05, .505, 2.45, .48, 2.93, .48, 3.25, .555, 3.55, .65, 4.05, .80, 4.56, .925, 5, .955, 5.5, .955, 6.25, .935, 7.5, .885, 9, .855, 10, .82, 11, .80, 11.75, .77, 12.5, .74, 13.34, .715));
const glassB = C(curve(1.92, 0, 2.12, .22, 2.45, .43, 2.93, .56, 3.25, .572, 3.55, .56, 4.05, .495, 4.56, .385, 5, .36, 5.5, .35, 7.5, .36, 13.34, .36),
  curve(1.76, .53, 1.92, .66, 2.05, .61, 2.45, .565, 2.93, .575, 3.25, .65, 3.55, .75, 4.05, .885, 4.56, 1.015, 5, 1.055, 5.5, 1.055, 6.25, 1.035, 7.5, .985, 9, .955, 10, .92, 11, .895, 11.75, .865, 12.5, .84, 13.34, .815));
const kSpine = st => sstep(4.35, 5.6, st);
const qa = C(st => { const g = glassB.x(st), H = top(st) - glassB.y(st), s = (sill.x(st) - g) / Math.max(.01, glassB.y(st) - sill.y(st)); return lerp(.95 * g, Math.max(.5 * g, g - s * .42 * H), kSpine(st)); },
  st => { const y = glassB.y(st), H = top(st) - y; return y + lerp(.38, .55, kSpine(st)) * H; });
const qb = C(st => glassB.x(st) * lerp(.42, .50, kSpine(st)), top);
const pc = C(() => 0, top);
export const GLASS = [pc, qb, qa, glassB];
export const glassRows = [1.925, 4.50];
// valley between spine and nacelle; forward of 4.65 it is the convex bulge between canopy sill and chine
const valley = C(curve(0, 0, .25, .125, .5, .235, 1, .395, 1.3, .445, 1.75, .485, 2.05, .525, 2.93, .685, 3.55, .735, 4.25, .775, 4.65, .80, 5, .84, 5.5, .88, 7, .90, 9, .90, 10, .86, 11, .80, 12, .73, 12.6, .70, 13.34, .69),
  curve(0, 0, .25, .125, .5, .235, 1, .395, 1.3, .465, 1.76, .53, 2.05, .49, 2.93, .42, 3.55, .55, 4.25, .68, 4.65, .71, 5, .75, 5.5, .76, 6.25, .73, 7.5, .67, 9, .595, 10, .545, 11, .485, 12, .43, 12.6, .42, 13.34, .42));
export const chine = C(curve(0, 0, .12, .070, .25, .138, .5, .26, 1, .44, 1.3, .50, 1.75, .555, 2.25, .62, 2.93, .70, 3.5, .77, 4, .83, 4.4, .90, 4.74, .99), curve(0, 0, .25, .01, .5, .03, 1, .07, 1.3, .11, 1.75, .15, 2.25, .20, 2.93, .26, 3.5, .31, 4, .35, 4.4, .38, 4.74, .40));
const nac = C(curve(4.74, .99, 4.95, 1.15, 5.3, 1.33, 5.8, 1.42, 6.5, 1.45, 7.5, 1.46, 8.5, 1.45, 9.5, 1.42, 10.5, 1.35, 11.5, 1.25, 12.2, 1.2, 13.34, 1.15),
  curve(4.74, .40, 4.95, .52, 5.3, .595, 5.8, .605, 6.5, .59, 7.5, .56, 8.5, .525, 9.5, .495, 10.5, .465, 11.5, .44, 12.2, .42, 13.34, .42));
const n2x = curve(4.454, 1.243, 4.8, 1.50, 5.3, 1.62, 5.8, 1.65, 6.5, 1.67, 7.09, 1.69, 7.9, 1.84, 8.4, 1.90, 11.3, 1.90, 11.71, 1.62, 12.2, 1.55, 13.34, 1.50),
  n2y = curve(4.454, .268, 4.8, .37, 5.3, .44, 5.8, .465, 6.5, .455, 7.09, .44, 7.9, .435, 8.4, .43, 11.3, .43, 11.71, .42, 12.2, .42, 13.34, .42);
const nac2 = C(n2x, st => { const k = sstep(7.9, 8.7, st) * (1 - sstep(11.0, 11.7, st)); return k > 0 ? lerp(n2y(st), wingY(1.90, st, true), k) : n2y(st); });
const edx = curve(4.22, 1.45, 4.40, 1.545, 4.63, 1.665, 4.75, 1.69, 5.5, 1.72, 6.25, 1.74, 7.05, 1.775), edy = curve(4.22, .16, 4.63, .195, 4.8, .20, 5.5, .18, 6.25, .16, 7.05, .17, 7.5, .215, 7.9, wMid(2.25));
const edgeX = st => st < 7.05 ? edx(st) : st < 7.9 ? lerp(1.775, 2.25, (st - 7.05) / .85) : st < wHT(2.25) ? 2.25 : st < 11.70 ? lerp(2.25, 1.80, (st - wHT(2.25)) / (11.70 - wHT(2.25))) : curveEdge(st);
const curveEdge = curve(11.70, 1.80, 12.4, 1.79, 13.0, 1.69, 13.34, 1.63);
const edgeY = up => st => st < 7.9 ? edy(st) : lerp(wingY(edgeX(st), Math.min(st, 11.9), up), up ? .33 : .27, sstep(11.6, 12.1, st));
const edgeU = C(edgeX, edgeY(true)), edgeL = C(edgeX, edgeY(false));
const podC = C(curve(4.51, 1.31, 5, 1.55, 5.5, 1.62, 6.25, 1.64, 7, 1.66, 7.6, 1.80, 8.2, 2.00, 9, 2.13, 10, 2.14, 10.8, 2.06, 11.4, 1.93, 11.7, 1.76, 12.4, 1.74, 13.34, 1.59), curve(4.51, -.18, 5, -.10, 5.5, -.09, 6.25, -.09, 7, -.07, 7.6, -.03, 8.2, -.04, 9, -.10, 10, -.10, 10.8, -.03, 11.4, .08, 11.7, .13, 12.4, .12, 13.34, .08));
const lowB = C(curve(4.8, 1.17, 5.1, 1.29, 5.5, 1.36, 6.25, 1.42, 7, 1.45, 8.2, 1.50, 9, 1.55, 10, 1.53, 11, 1.32, 11.75, 1.10, 12.5, .86, 13.34, .74), curve(4.8, -.52, 5.5, -.595, 6.25, -.62, 7, -.62, 8.2, -.52, 9, -.46, 10, -.45, 11, -.36, 11.75, -.15, 12.5, .02, 13.34, .06));
const lowC = C(curve(4.8, .63, 5.2, .92, 5.5, 1.02, 6.25, 1.18, 7, 1.22, 8.2, 1.21, 9, 1.20, 10, 1.08, 11, .80, 11.75, .72, 12.5, .70, 13.34, .68), curve(4.8, -.52, 5.2, -.65, 5.5, -.69, 6.25, -.785, 7, -.815, 8.2, -.82, 9, -.845, 10, -.85, 11, -.80, 11.75, -.62, 12.5, -.42, 13.34, -.22));
const lowE = C(curve(4.8, .62, 5.5, .60, 6.25, .75, 7, .80, 9, .75, 10, .52, 11, .26, 11.75, .32, 12.5, .40, 13.34, .38), bot);
const lowD = C(() => 0, bot);

// ---------------------------------------------------------------- lofts: control list + [cut toward previous, cut toward next] per interior corner (1 = whole edge) + start stations
const K = v => () => v;
export const UPPER = { p: [pc, qb, qa, glassB, sill, valley, nac, nac2, edgeU], st0: [4.87, 4.80, 4.66, 4.585, 4.56, 4.65, 4.74, 4.454, 4.22], s0: 4.22, s1: 5.6,
  c: [[K(.5), K(.5)], [K(.5), K(.5)], [K(.4), K(.3)], [K(.3), K(.35)], [curve(4.65, .5, 5.4, .5), K(.5)], [curve(4.74, .06, 5.2, .5), K(.45)], [K(.5), curve(7.0, .30, 8.2, .5)]], na: [4, 4, 2, 2, 5, 5, 4], nf: [1, 1, 1, 1, 2, 2, 2, 2] };
export const LOWER = { p: [edgeL, podC, lowB, lowC, lowE, lowD], st0: [4.22, 4.51, 4.80, 4.80, 4.80, 4.80], s0: 4.22, s1: 5.6,
  c: [[K(.4), K(.35)], [curve(4.8, .04, 5.6, .4), curve(4.8, .04, 5.6, .35)], [curve(4.8, .04, 5.6, .4), K(.4)], [K(.4), curve(4.8, .1, 6, .7)]], na: [5, 5, 4, 4], nf: [2, 3, 2, 1, 2] };
const lowF = C(curve(0, 0, .25, .128, .5, .24, 1, .40, 1.3, .435, 1.75, .455, 2.25, .44, 2.93, .44, 3.5, .49, 4, .55, 4.8, .62), bot);
export const FWD_U = { p: [C(st => st <= 1.76 ? 0 : sill.x(st), st => st <= 1.76 ? top(st) : sill.y(st)), valley, chine], stE: [4.61, 4.70, 4.785], sa: 4.0, se: 4.74, c: [[K(1), curve(2, 1, 4.4, .5)]], na: [9], nf: [1, 1] };
export const FWD_L = { p: [chine, lowF, C(() => 0, bot)], stE: [4.84, 4.84, 4.84], sa: 4.0, se: 4.80, c: [[curve(.8, 1, 1.75, .8, 2.9, .35, 4, .25, 4.8, .05), curve(.8, 1, 2, .9, 2.9, .5, 4, .35, 4.8, .08)]], na: [9], nf: [3, 2] };

// Evaluate a rounded polygon: ctrl = [[st,x,y]...]; returns columns [{st,x,y, tx,ty,ts}]
function evalPoly(ctrl, cuts, L, out) {
  const n = ctrl.length; let k = 0;
  const put = (a, t) => { const o = out[k] || (out[k] = [0, 0, 0, 0, 0, 0]); k++; o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; o[3] = t[0]; o[4] = t[1]; o[5] = t[2]; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  let start = ctrl[0];
  for (let i = 1; i < n; i++) {
    const last = i === n - 1, d = sub(ctrl[i], ctrl[i - 1]), end = last ? ctrl[i] : mix(ctrl[i], ctrl[i - 1], cuts[i - 1][0]), nf = L.nf[i - 1];
    for (let j = 0; j < nf; j++) put(mix(start, end, j / nf), d);
    if (last) { put(end, d); break; }
    const B = mix(ctrl[i], ctrl[i + 1], cuts[i - 1][1]), na = L.na[i - 1], d1 = sub(ctrl[i], end), d2 = sub(B, ctrl[i]);
    const s1 = Math.hypot(...d1) < 1e-6 ? d : d1, s2 = Math.hypot(...d2) < 1e-6 ? sub(ctrl[i + 1], ctrl[i]) : d2;
    for (let j = 0; j < na; j++) { const t = j / na, p = mix(mix(end, ctrl[i], t), mix(ctrl[i], B, t), t); put(p, mix(s1, s2, t)); }
    start = B;
  }
  out.length = k; return out;
}
const EPS = .004;
export function section(L, s, out = []) {
  const ctrl = L.p.map((c, i) => {
    let st = s;
    if (L.st0) { if (s < L.s1) st = L.st0[i] + (L.s1 - L.st0[i]) * (s - L.s0) / (L.s1 - L.s0); }
    else if (s > L.sa) st = L.sa + (L.stE[i] - L.sa) * (s - L.sa) / (L.se - L.sa);
    return [st, c.x(st), c.y(st)];
  });
  return evalPoly(ctrl, L.c.map(c => [c[0](s), c[1](s)]), L, out);
}
// DSI compression bump on the fuselage flank
export function dsi(p) { const a = (p[0] - 4.85) / .95, b = (p[2] + .04) / .50, d = 1 - a * a - b * b; if (d > 0) p[1] += .20 * d * Math.sqrt(d); return p; }
// Surface sample: rows = list of s. cb(row, col, pos[st,x,y], nrm[st,x,y], arc, arcTotal)
export function loft(L, rows, flip, cb, warp) {
  const a = [], b = [], m = []; let nc = 0;
  rows.forEach((s, i) => {
    const e0 = Math.max(L.st0 ? L.s0 : .001, s - EPS), e1 = L.st0 ? s + EPS : Math.min(L.se, s + EPS);
    section(L, e0, a); section(L, e1, b); section(L, s, m); if (warp) { a.forEach(warp); b.forEach(warp); }
    if (warp) { const w = m.map(p => warp(p.slice())); for (let j = 0; j < m.length; j++) { const p = w[Math.max(0, j - 1)], q = w[Math.min(m.length - 1, j + 1)], d = Math.abs(w[j][1] - m[j][1]); if (d > 1e-5) { m[j][3] = q[0] - p[0]; m[j][4] = q[1] - p[1]; m[j][5] = q[2] - p[2]; } m[j][1] = w[j][1]; } }
    nc = m.length; const arc = [0]; for (let j = 1; j < nc; j++) arc[j] = arc[j - 1] + Math.hypot(m[j][1] - m[j - 1][1], m[j][2] - m[j - 1][2]);
    for (let j = 0; j < nc; j++) {
      const p = m[j], us = b[j][0] - a[j][0], ux = b[j][1] - a[j][1], uy = b[j][2] - a[j][2], ts = p[3], tx = p[4], ty = p[5];
      let ns = ux * ty - uy * tx, nx = uy * ts - us * ty, ny = us * tx - ux * ts; const l = (Math.hypot(ns, nx, ny) || 1) * (flip ? -1 : 1);
      cb(i, j, p, [ns / l, nx / l, ny / l], arc[j], arc[nc - 1]);
    }
  });
  return nc;
}
// y of the lower (or upper) hull at (st, x), for doors, decals, bays. Works where the section is single valued in x.
const tmp = [];
export function hullY(up, st, x) {
  const L = st < 4.8 ? (up ? FWD_U : FWD_L) : (up ? UPPER : LOWER), s = section(L, st, tmp); let best = null;
  for (let j = 1; j < s.length; j++) { const a = s[j - 1], b = s[j], lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]); if (x >= lo - 1e-6 && x <= hi + 1e-6) { const t = hi - lo < 1e-6 ? 0 : (x - a[1]) / (b[1] - a[1]), y = lerp(a[2], b[2], t); if (best === null || (up ? y > best : y < best)) best = y; } }
  return best === null ? (up ? .3 : 0) : best;
}
export const FWD_V = 2.6; // the forward flank lives in its own strip of the atlas so the overlapping intake cowl keeps separate texels
// Unrolled lower-hull texture coordinate for a point at height y on the flank (used to place side windows and panels)
export function flank(st, y) {
  const L = st < 4.8 ? FWD_L : LOWER, s = section(L, st, []); let arc = 0, hit = null; const n = s.length;
  for (let j = n - 1; j > 0; j--) { const a = s[j], b = s[j - 1], l = Math.hypot(a[1] - b[1], a[2] - b[2]); if (hit === null && ((a[2] <= y && b[2] >= y))) { const t = (y - a[2]) / Math.max(1e-6, b[2] - a[2]); hit = { arc: arc + l * t, x: lerp(a[1], b[1], t) }; } arc += l; }
  return { v: (hit ? hit.arc : arc) * lowScale(st, arc) + (st < 4.8 ? FWD_V : 0), x: hit ? hit.x : s[0][1] };
}
// unroll normalisation: free where nothing lies outboard, pinned to the true edge where the wing/deck continues
export const lowScale = (st, total) => lerp(1, edgeX(st) / total, sstep(7.2, 7.9, st));
export const upScale = (st, total) => lerp(1, edgeX(st) / total, sstep(7.2, 7.9, st));
export { sill, glassB, edgeX };
// atlas v of the outboard edge (chine, strake, wing joint)
export function edgeV(up, st) { const s = section(up ? UPPER : LOWER, st, []); let a = 0; for (let j = 1; j < s.length; j++) a += Math.hypot(s[j][1] - s[j - 1][1], s[j][2] - s[j - 1][2]); return a * upScale(st, a); }
// point and outward normal of the upper hull at arc distance d from the reference x0 (right side)
export function upperArc(st, x0, d) {
  const s = section(UPPER, st, []); let j = 1; while (j < s.length - 1 && s[j][1] < x0) j++;
  let f = (x0 - s[j - 1][1]) / Math.max(1e-5, s[j][1] - s[j - 1][1]), l = Math.hypot(s[j][1] - s[j - 1][1], s[j][2] - s[j - 1][2]), r = f * l + d;
  while (r > l && j < s.length - 1) { r -= l; j++; l = Math.hypot(s[j][1] - s[j - 1][1], s[j][2] - s[j - 1][2]); }
  while (r < 0 && j > 1) { j--; l = Math.hypot(s[j][1] - s[j - 1][1], s[j][2] - s[j - 1][2]); r += l; }
  const a = s[j - 1], b = s[j], k = l > 1e-6 ? r / l : 0, tx = lerp(a[4], b[4], k), ty = lerp(a[5], b[5], k), n = Math.hypot(tx, ty) || 1;
  return { x: lerp(a[1], b[1], k), y: lerp(a[2], b[2], k), nx: -ty / n, ny: tx / n };
}
