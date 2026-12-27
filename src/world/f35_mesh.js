// Mesh builders for the F-35A outer skin. Owner: aircraft. Everything is emitted for the right side and mirrored.
import * as THREE from 'three';
import * as S from './f35_shape.js';
const { lerp, clamp, sstep, EYE_Y, EYE_ST } = S;

// 4096 px atlas, 15.75 m across. Bands (v in px): top skin, bottom/unrolled flank, fin.
export const ATLAS = { size: 4096, s: 4096 / 15.75, top: 8, bot: 1424, fin: 2840, finSt: 11.2, extra: 3440 };
const A = ATLAS, px = 1 / A.size;
export const uvTop = (st, v) => [(st * A.s) * px, (A.top + Math.max(0, v) * A.s) * px];
export const uvBot = (st, v) => [(st * A.s) * px, (A.bot + Math.max(0, v) * A.s) * px];
export const uvFin = (st, s) => [((st - A.finSt) * A.s) * px, (A.fin + s * S.finLen * A.s) * px];

export class Geo {
  constructor() { this.p = []; this.n = []; this.t = []; this.h = []; this.c = []; this.i = []; }
  get count() { return this.p.length / 3; }
  // FS coordinates in, body coordinates stored
  v(st, x, y, ns, nx, ny, u = 0, v = 0, heat = .57, ao = 1, c = null, rough = .5, metal = 0) {
    const l = Math.hypot(ns, nx, ny) || 1; this.p.push(x, y - EYE_Y, st - EYE_ST); this.n.push(nx / l, ny / l, ns / l); this.t.push(u, v); this.h.push(heat, ao);
    if (c) this.c.push(c[0], c[1], c[2], rough, metal); return this.count - 1;
  }
  tri(a, b, c) {
    const P = this.p, N = this.n, ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2], ux = P[3 * b] - ax, uy = P[3 * b + 1] - ay, uz = P[3 * b + 2] - az, vx = P[3 * c] - ax, vy = P[3 * c + 1] - ay, vz = P[3 * c + 2] - az;
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx; if (gx * gx + gy * gy + gz * gz < 1e-13) return;
    const d = gx * (N[3 * a] + N[3 * b] + N[3 * c]) + gy * (N[3 * a + 1] + N[3 * b + 1] + N[3 * c + 1]) + gz * (N[3 * a + 2] + N[3 * b + 2] + N[3 * c + 2]);
    if (d < 0) this.i.push(a, c, b); else this.i.push(a, b, c);
  }
  // connect a row-major block of vertices starting at `base`
  quads(base, nr, nc, closed = false) {
    for (let r = 0; r < nr - 1; r++) for (let c = 0; c < (closed ? nc : nc - 1); c++) { const a = base + r * nc + c, b = base + r * nc + (c + 1) % nc, d = a + nc, e = b + nc;
      // split along the shorter diagonal to keep curvature even
      const P = this.p, q = (i, j) => (P[3 * i] - P[3 * j]) ** 2 + (P[3 * i + 1] - P[3 * j + 1]) ** 2 + (P[3 * i + 2] - P[3 * j + 2]) ** 2;
      if (q(a, e) < q(b, d)) { this.tri(a, b, e); this.tri(a, e, d); } else { this.tri(a, b, d); this.tri(b, e, d); } }
  }
  mirror(i0 = 0, v0 = 0) {
    const n = this.count, off = n - v0, ni = this.i.length;
    for (let k = v0; k < n; k++) { this.p.push(-this.p[3 * k], this.p[3 * k + 1], this.p[3 * k + 2]); this.n.push(-this.n[3 * k], this.n[3 * k + 1], this.n[3 * k + 2]); this.t.push(this.t[2 * k], this.t[2 * k + 1]); this.h.push(this.h[2 * k], this.h[2 * k + 1]); if (this.c.length) for (let j = 0; j < 5; j++) this.c.push(this.c[5 * k + j]); }
    for (let k = i0; k < ni; k += 3) this.i.push(this.i[k] + off, this.i[k + 2] + off, this.i[k + 1] + off);
    return this;
  }
  build(pivot = null) {
    const g = new THREE.BufferGeometry(), p = new Float32Array(this.p); if (pivot) for (let k = 0; k < p.length; k += 3) { p[k] -= pivot[0]; p[k + 1] -= pivot[1]; p[k + 2] -= pivot[2]; }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.t), 2)); g.setAttribute('aHA', new THREE.BufferAttribute(new Float32Array(this.h), 2));
    if (this.c.length) { const n = this.count, c = new Float32Array(n * 3), m = new Float32Array(n * 2); for (let k = 0; k < n; k++) { c[3 * k] = this.c[5 * k]; c[3 * k + 1] = this.c[5 * k + 1]; c[3 * k + 2] = this.c[5 * k + 2]; m[2 * k] = this.c[5 * k + 3]; m[2 * k + 1] = this.c[5 * k + 4]; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aRM', new THREE.BufferAttribute(m, 2)); }
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1)); g.computeBoundingSphere(); return g;
  }
}
export const steps = (from, ...seg) => { const r = [from]; for (const [to, d] of seg) { const a = r[r.length - 1], n = Math.max(1, Math.round((to - a) / d)); for (let k = 1; k <= n; k++) r.push(lerp(a, to, k / n)); } return r; };
export const linspace = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
const thin = (L, q) => q >= 1 ? L : { ...L, na: L.na.map(n => Math.max(1, Math.round(n * q))), nf: L.nf.map(() => 1) };

const skinHeat = (st, y = 0) => .56 + .06 * Math.exp(-st * 1.2) + .20 * sstep(11.2, 13.4, st) * sstep(1.4, .2, Math.abs(y - .22) + .5);

// generic lifting surface patch. f(u, st, side) -> [st, x, y]; le/te(u) chord limits, st from a(u) to b(u)
export function foil(G, us, a, b, le, te, f, side, nr, uv, ref, o = {}) {
  const base = G.count, rows = nr + 1, fromLE = o.le;
  for (let i = 0; i < rows; i++) for (const u of us) {
    const L = le(u), c = te(u) - L, ra = Math.sqrt(Math.max(0, (a(u) - L) / c)), rb = Math.sqrt((b(u) - L) / c), t = i / nr, r = lerp(ra, rb, fromLE ? Math.pow(t, 1.15) : t);
    const at = (uu, rr) => { const l = le(uu), cc = te(uu) - l; return f(uu, l + cc * Math.min(1, Math.max(0, rr) ** 2), side); };
    const e = .004, p = at(u, r), r0 = Math.max(0, r - e), r1 = Math.min(1, r + e), p0 = at(u, r0), p1 = at(u, r1), q0 = at(u - .01, r), q1 = at(u + .01, r);
    const ds = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], du = [q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]];
    let ns = ds[1] * du[2] - ds[2] * du[1], nx = ds[2] * du[0] - ds[0] * du[2], ny = ds[0] * du[1] - ds[1] * du[0];
    if (ns * ref[0] + nx * ref[1] + ny * ref[2] < 0) { ns = -ns; nx = -nx; ny = -ny; }
    const t2 = uv(u, p); G.v(p[0], p[1], p[2], ns, nx, ny, t2[0], t2[1], .555 + .10 * Math.exp(-(p[0] - L) * 9) + (o.heat ? o.heat(p) : 0), o.ao ? o.ao(u, p) : 1);
  }
  G.quads(base, rows, us.length);
}
export const strip = (G, A1, B1, n, uv, ao = 1, heat = .57) => { const b = G.count; for (const P of [A1, B1]) for (const p of P) { const t = uv(p); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], heat, ao); } G.quads(b, 2, A1.length); };

// ---------------------------------------------------------------- wing
const wf = (x, st, up) => [st, x, S.wingY(x, st, up)], tW = (x, p) => uvTop(p[0], x), bW = (x, p) => uvBot(p[0], x);
function wingBlock(G, us, a, b, nr, o) { foil(G, us, a, b, S.wLE, S.wTE, wf, true, nr, tW, [0, 0, 1], o); foil(G, us, a, b, S.wLE, S.wTE, wf, false, nr, bW, [0, 0, -1], o); }
export function endCap(G, f, le, te, a, b, u, nr, nrm, uv, ao = 1) { const U = [], L = []; for (let i = 0; i <= nr; i++) { const l = le(u), c = te(u) - l, ra = Math.sqrt(Math.max(0, (a - l) / c)), rb = Math.sqrt((b - l) / c), r = lerp(ra, rb, i / nr), st = l + c * r * r; U.push(f(u, st, true)); L.push(f(u, st, false)); } strip(G, U, L, nrm, p => uv(u, p), ao); }
function teEdge(G, us, uv = tW) { strip(G, us.map(x => wf(x, S.wTE(x), true)), us.map(x => wf(x, S.wTE(x), false)), [1, 0, 0], p => uv(p[1], p)); }
function cove(G, us, at, dir, f = wf, uv = tW) { const P = us.map(x => { const h = at(x), r = (f(x, h, true)[2] - f(x, h, false)[2]) / 2, s = h + dir * (r + .012); return [f(x, s, true), f(x, s, false)]; }); strip(G, P.map(p => p[0]), P.map(p => p[1]), [-dir, 0, 0], p => uv(p[1], p), .12); }
// closed control surface with a round nose/back about its hinge line
function flapShell(G, us, a, b, hinge, dir, le, te, f, nr, uvU, uvL, refU, o = {}) {
  const refL = refU.map(v => -v);
  foil(G, us, a, b, le, te, f, true, nr, uvU, refU, o); foil(G, us, a, b, le, te, f, false, nr, uvL, refL, o);
  const nb = o.nb || 5, base = G.count, at = dir > 0 ? b : a;
  for (let k = 0; k <= nb; k++) { const th = Math.PI * k / nb; for (const u of us) { const h = at(u), U = f(u, h, true), L = f(u, h, false), m = [(U[0] + L[0]) / 2, (U[1] + L[1]) / 2, (U[2] + L[2]) / 2], d = [(U[0] - L[0]) / 2, (U[1] - L[1]) / 2, (U[2] - L[2]) / 2], r = Math.hypot(...d), c = Math.cos(th), s = Math.sin(th) * dir;
    const n = [d[0] / r * c + s, d[1] / r * c, d[2] / r * c], t = uvU(u, U); G.v(m[0] + n[0] * r, m[1] + n[1] * r, m[2] + n[2] * r, n[0], n[1], n[2], t[0], t[1], .57, .45); } }
  G.quads(base, nb + 1, us.length);
  if (dir < 0) strip(G, us.map(u => f(u, b(u), true)), us.map(u => f(u, b(u), false)), [1, 0, 0], p => uvU(o.uOf ? o.uOf(p) : p[1], p));
}

export function buildAirframe(q = 1, opt = {}) {
  const N = (n, m = 1) => Math.max(m, Math.round(n * q)), G = new Geo(), out = {};
  const UP = thin(S.UPPER, opt.cockpit ? 1 : q), LO = thin(S.LOWER, q), FU = thin(S.FWD_U, q), FL = thin(S.FWD_L, q), d = 1 / q;
  const eU = p => { const t = uvTop(p[0], p[1]); return t; };
  // forward fuselage
  const rU = opt.cockpit ? steps(2.95, [4.0, .09], [4.74, .05]) : steps(.004, [.12, .025 * d], [.6, .05 * d], [1.7, .07 * d], [1.76, .03 * d], [2.1, .035 * d], [4.0, .085 * d], [4.74, .05 * d]);
  let base = G.count, nc = S.loft(FU, rU, false, (i, j, p, n, arc, tot) => { const w = S.chine.x(p[0]), v = lerp(arc, w + .13 - (tot - arc), sstep(.3, 1.2, p[0])), t = uvTop(p[0], v); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], skinHeat(p[0])); }); G.quads(base, rU.length, nc);
  const rL = opt.cockpit ? rU.map(s => s * 4.8 / 4.74) : steps(.004, [.12, .025 * d], [.6, .05 * d], [1.7, .07 * d], [4.0, .09 * d], [4.80, .05 * d]);
  base = G.count; nc = S.loft(FL, rL, false, (i, j, p, n, arc, tot) => { const t = uvBot(p[0], tot - arc + S.FWD_V); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], skinHeat(p[0])); }, S.dsi); G.quads(base, rL.length, nc);
  // flank continues into the duct behind the lip
  { const rows = linspace(4.78, 6.4, N(16, 5)), L = { p: S.FWD_L.p.map(c => ({ x: s => c.x(Math.min(s, 4.8)), y: s => c.y(Math.min(s, 4.8)) })), st0: [0, 0, 0], s0: 0, s1: -1, c: S.FWD_L.c, na: FL.na, nf: FL.nf }; base = G.count;
    nc = S.loft(L, rows, false, (i, j, p, n, arc, tot) => { const t = uvBot(p[0], tot - arc + S.FWD_V); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], .52, Math.max(.02, 1 - sstep(4.7, 5.7, p[0]) * 1.02) * (p[2] < -.5 ? 0.02 : 1)); }, S.dsi); G.quads(base, rows.length, nc); }
  // own-ship view: the eye is inside the hull, so close the pilot's side with a dark inner shell and an aft bulkhead along the joint
  if (opt.cockpit) {
    const dark = (L, rs, ao) => { const b = G.count, m = S.loft(L, rs, true, (i, j, p, n) => { const t = uvTop(p[0], .3); G.v(p[0], p[1] - .004 * Math.sign(p[1]), p[2], n[0], n[1], n[2], t[0], t[1], .56, ao); }); G.quads(b, rs.length, m); };
    dark(FU, rU, .10); dark(FL, rL, .05);
    // keep |x| < .6 free over the cockpit length (the cockpit module fills it)
    for (let k = 0; k < G.p.length; k += 3) { const lim = .605 * (1 - sstep(.92, 1.15, G.p[k + 2])); if (G.p[k + 1] > -1.42 && G.p[k] < lim) { if (G.p[k + 1] > -.75) G.p[k + 1] = Math.min(G.p[k + 1], S.hullY(true, Math.min(G.p[k + 2] + EYE_ST, 4.7), lim) - EYE_Y); G.p[k] = lim; } }
    const ring = [...S.section(UP, 4.22).map(p => p.slice(0, 3)).filter(p => p[0] > 4.5599 && p[2] > .92), ...S.section(FU, 4.74).map(p => p.slice(0, 3)), ...S.section(FL, 4.80).map(p => p.slice(0, 3))], c0 = G.count, t = uvTop(4.7, .3);
    G.v(4.72, 0, .2, -1, 0, 0, t[0], t[1], .56, .10); for (const p of ring) G.v(p[0], p[1], p[2], -1, 0, 0, t[0], t[1], .56, p[2] > .4 ? .34 : .06); for (let j = 1; j < ring.length; j++) G.tri(c0, c0 + j, c0 + j + 1);
  }
  // centre + aft fuselage, blended into the wing root
  const rA = steps(4.22, [5.0, .05 * d], [6.0, .08 * d], [7.05, .12 * d], [7.9, .085 * d], [8.0, .02 * d], [8.3, .05 * d], [10.4, .14 * d], [S.wHT(2.25), .09 * d], [11.70, .035 * d], [13.34, .08 * d]);
  base = G.count; nc = S.loft(UP, rA, false, (i, j, p, n, arc, tot) => { const t = uvTop(p[0], arc * S.upScale(p[0], tot)); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], skinHeat(p[0], p[2])); }); G.quads(base, rA.length, nc);
  base = G.count; nc = S.loft(LO, rA, false, (i, j, p, n, arc, tot) => { const t = uvBot(p[0], (tot - arc) * S.lowScale(p[0], tot)); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], skinHeat(p[0], p[2])); }); G.quads(base, rA.length, nc);
  { const r = rA.filter(s => s > S.wHT(2.25) - .01), e = r.map(s => { const a = S.section(UP, s), b = S.section(LO, s); return [a[a.length - 1].slice(0, 3), b[0].slice(0, 3)]; }); strip(G, e.map(a => a[0]), e.map(a => a[1]), [.2, 1, 0], p => uvTop(p[0], p[1]), .5); }
  // tail booms / deck
  { const X = (a, b) => s => lerp(a, b, sstep(13.34, 14.3, s)), k = v => () => v, stE = x => S.boomEnd(x), P = [[.70, .86, .42, .37], [1.15, 1.15, .42, .385], [1.50, 1.50, .42, .375], [1.63, 1.60, .33, .31], [1.63, 1.60, .27, .28], [1.59, 1.56, .08, .20], [.74, .87, .06, .19], [.70, .86, .10, .22], [.70, .86, .42, .37]];
    const L = { p: P.map(a => ({ x: X(a[0], a[1]), y: X(a[2], a[3]) })), stE: P.map(a => stE(a[1])), sa: 13.34, se: 14.24, c: [[k(.5), k(.5)], [k(.5), k(.5)], [k(.12), k(.3)], [k(.3), k(.12)], [k(.2), k(.06)], [k(.06), k(.3)], [k(.3), k(.05)]].map(a => a), na: q > .6 ? [3, 3, 2, 2, 2, 2, 2] : [1, 1, 1, 1, 1, 1, 1], nf: [1, 1, 1, 1, 1, 1, 1, 1] };
    const rows = linspace(13.34, 14.24, N(8, 2)); base = G.count; let ring = []; nc = S.loft(L, rows, false, (i, j, p, n, arc) => { const t = n[2] >= -.2 ? uvTop(p[0], p[1]) : uvBot(p[0], p[1]); G.v(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], .62, n[1] < -.7 ? .5 : 1); if (i === rows.length - 1) ring.push(p.slice(0, 3)); }); G.quads(base, rows.length, nc);
    const c0 = G.count, m = ring.reduce((a, p) => [a[0] + p[0] / ring.length, a[1] + p[1] / ring.length, a[2] + p[2] / ring.length], [0, 0, 0]), t = uvTop(m[0], m[1]); G.v(...m, 1, 0, 0, ...t, .6, .5); for (const p of ring) G.v(...p, 1, .2, 0, ...uvTop(p[0], p[1]), .6, .5); for (let j = 1; j < ring.length; j++) G.tri(c0, c0 + j, c0 + j + 1); }
  // fin root fairing
  { const rows = linspace(12.0, 14.02, N(14, 4)), n = N(8, 3); base = G.count; for (const s of rows) { const t = (s - 12.0) / 2.02, r = .115 * Math.pow(Math.sin(Math.PI * clamp(Math.pow(t, .62), 0, 1)), .8) + .004, x = 1.42 - .05 * Math.sin(Math.PI * t); for (let j = 0; j <= n; j++) { const a = Math.PI * j / n, c = Math.cos(a), si = Math.sin(a), tt = uvTop(s, x + c * r); G.v(s, x - c * r, .405 + si * r * 1.15, lerp(-.25, .3, t), -c, si + .05, tt[0], tt[1], .6, .55 + .45 * si); } } G.quads(base, rows.length, n + 1); }
  // small wing-root blisters
  for (const [s0, s1, x0, r0] of [[8.95, 10.2, 1.22, .085]]) { const rows = linspace(s0, s1, N(12, 3)), n = N(8, 3); base = G.count; for (const s of rows) { const t = (s - s0) / (s1 - s0), r = r0 * Math.pow(Math.sin(Math.PI * Math.pow(clamp(t, 0, 1), .5)), .9) + .002, y = S.hullY(true, s, x0) - .012; for (let j = 0; j <= n; j++) { const a = Math.PI * j / n, c = Math.cos(a), si = Math.sin(a), tt = uvTop(s, x0 - c * r); G.v(s, x0 - c * r, y + si * r * .9 - c * r * -.3, lerp(-.5, .4, Math.sqrt(t)), -c, si + .2, tt[0], tt[1], .59); } } G.quads(base, rows.length, n + 1); }
  // fixed wing
  const W = S.WING, le = S.wLE, te = S.wTE, HL = S.wHL, HT = S.wHT, tip = [W.hx1, W.xt], nx = N(10, 2), oL = { le: true };
  wingBlock(G, [2.16, 2.25, 2.29, W.hx0], le, HT, N(18, 5), oL);
  const mid = [...linspace(W.hx0, W.fx1, nx)]; wingBlock(G, mid, HL, HT, N(16, 4), {});
  wingBlock(G, linspace(W.fx1, W.hx1, N(3, 1)), HL, te, N(18, 4), {});
  wingBlock(G, tip, le, te, N(22, 6), oL);
  teEdge(G, [W.fx1, W.xt]);
  endCap(G, wf, le, te, le(W.xt), te(W.xt), W.xt, N(18, 4), [0, 1, 0], tW);
  const lx = linspace(W.hx0, W.hx1, nx), fx = [...linspace(W.fx0, 2.25, 2), ...linspace(2.25, W.fx1, nx).slice(1)];
  if (!opt.solid) {
    cove(G, lx, HL, 1); cove(G, mid, HT, -1);
    endCap(G, wf, le, te, le(W.hx0), HL(W.hx0) + .1, W.hx0, 4, [0, 1, 0], tW, .25); endCap(G, wf, le, te, le(W.hx1), HL(W.hx1) + .1, W.hx1, 4, [0, -1, 0], tW, .25); endCap(G, wf, le, te, HT(W.fx1) - .1, te(W.fx1), W.fx1, 4, [0, -1, 0], tW, .25);
  }
  const g = .004, gx = .006, inset = a => { const b = a.slice(); b[0] += gx; b[b.length - 1] -= gx; return b; };
  const mk = () => opt.solid ? G : new Geo();
  const flapEnds = (T, us, a, b, n) => { endCap(T, wf, le, te, a(us[0]), b(us[0]), us[0], n, [0, -1, 0], tW, .5); const l = us[us.length - 1]; endCap(T, wf, le, te, a(l), b(l), l, n, [0, 1, 0], tW, .5); };
  { const T = mk(), us = inset(lx), b = x => HL(x) - g; flapShell(T, us, le, b, b, 1, le, te, wf, N(9, 3), tW, bW, [0, 0, 1], { le: true, nb: N(5, 2) }); flapEnds(T, us, le, b, N(6, 2)); out.lef = T; }
  { const T = mk(), us = inset(fx), a = x => HT(x) + g; flapShell(T, us, a, te, a, -1, le, te, wf, N(5, 2), tW, bW, [0, 0, 1], { nb: N(5, 2) }); flapEnds(T, us, a, te, N(4, 1)); out.flap = T; }
  // stabilator
  { const T = mk(), sf = (x, st, up) => [st, x, S.stabY(x, st, up)], uT = (x, p) => uvTop(p[0], x), uB = (x, p) => uvBot(p[0], x), sle = x => S.sLE(Math.max(x, 1.5)), h = { heat: p => .10 * sstep(1.6, .8, p[1]) * sstep(13.6, 14.6, p[0]) };
    for (const [us, a, n] of [[linspace(S.STAB.xi, S.STAB.xb, N(4, 2)), S.stabFront, N(8, 2)], [linspace(S.STAB.xb, 1.90, N(3, 1)), x => S.stabFront(Math.max(x, S.STAB.xb + 1e-4)), N(14, 4)], [linspace(1.90, S.STAB.xo, N(8, 2)), S.sLE, N(16, 5)]]) for (const up of [true, false]) foil(T, us, a, S.sTE, sle, S.sTE, sf, up, n, up ? uT : uB, [0, 0, up ? 1 : -1], { ...h, le: a === S.sLE });
    const all = linspace(S.STAB.xi, S.STAB.xo, N(12, 3)); strip(T, all.map(x => sf(x, S.sTE(x), true)), all.map(x => sf(x, S.sTE(x), false)), [1, 0, 0], p => uT(p[1], p));
    const cut = linspace(S.STAB.xi, S.STAB.xb, 4), c2 = linspace(S.STAB.xb + 1e-4, 1.90, 4); for (const c of [cut, c2]) strip(T, c.map(x => sf(x, S.stabFront(x), true)), c.map(x => sf(x, S.stabFront(x), false)), [-1, -.3, 0], p => uT(p[1], p), .4);
    endCap(T, sf, sle, S.sTE, S.stabFront(S.STAB.xi), S.sTE(S.STAB.xi), S.STAB.xi, N(6, 2), [0, -1, 0], uT, .8); endCap(T, sf, sle, S.sTE, S.stabFront(S.STAB.xb + 1e-4), S.stabFront(S.STAB.xb), S.STAB.xb, N(6, 2), [0, -1, 0], uT, .5); endCap(T, sf, sle, S.sTE, S.sLE(S.STAB.xo), S.sTE(S.STAB.xo), S.STAB.xo, N(14, 4), [0, 1, 0], uT);
    out.stab = T; }
  // fin + rudder; side true = outboard face
  { const k = Math.hypot(1, S.FIN.slope), nx0 = 1 / k, ny0 = -S.FIN.slope / k, ff = (s, st, o) => { const y = lerp(S.FIN.y0, S.FIN.y1, s), h = S.finT(s, st) * (o ? 1 : -1); return [st, S.finX(s) + nx0 * h, y + ny0 * h]; }, uF = (s, p) => uvFin(p[0], s), ref = [0, 1, 0], refI = [0, -1, 0];
    const r0 = .085, us = linspace(0, 1, N(9, 2)), fl = x => S.fH(x), lo = [0, r0 * .5, r0], ur = linspace(r0 + .004, 1, N(9, 2));
    for (const o of [true, false]) { foil(G, us, S.fLE, fl, S.fLE, S.fTE, ff, o, N(16, 5), uF, o ? ref : refI, { le: true, ao: (s) => .55 + .45 * sstep(.03, .2, s) }); foil(G, lo, fl, S.fTE, S.fLE, S.fTE, ff, o, N(5, 2), uF, o ? ref : refI, { ao: () => .7 }); }
    strip(G, lo.map(s => ff(s, S.fTE(s), true)), lo.map(s => ff(s, S.fTE(s), false)), [1, 0, 0], p => uvFin(p[0], .05));
    const up = [-.35 * nx0 * 0 + S.FIN.slope / k, 1 / k]; endCap(G, ff, S.fLE, S.fTE, S.fLE(1), S.fH(1), 1, N(12, 3), [0, ...up], uF); endCap(G, ff, S.fLE, S.fTE, S.fH(r0), S.fTE(r0), r0, 4, [0, ...up], uF, .5);
    if (!opt.solid) cove(G, linspace(r0, 1, 6), fl, -1, ff, uF);
    const T = mk(), a = s => S.fH(s) + g; flapShell(T, ur, a, S.fTE, a, -1, S.fLE, S.fTE, ff, N(5, 2), uF, uF, ref, { nb: N(5, 2), uOf: p => (p[2] - S.FIN.y0) / (S.FIN.y1 - S.FIN.y0) });
    endCap(T, ff, S.fLE, S.fTE, a(1), S.fTE(1), 1, N(4, 1), [0, ...up], uF); endCap(T, ff, S.fLE, S.fTE, a(ur[0]), S.fTE(ur[0]), ur[0], N(4, 1), [0, -up[0], -up[1]], uF, .5); out.rudder = T; }
  // intake lip (15 mm edge) and serpentine duct
  { const ip = [[4.74, .985, .395], [4.22, 1.45, .16], [4.80, 1.17, -.52], [4.80, opt.cockpit ? .67 : .63, -.52]], n = N(6, 2), pts = []; for (let k = 0; k < 3; k++) for (let j = 0; j < n; j++) pts.push([0, 1, 2].map(c => lerp(ip[k][c], ip[k + 1][c], j / n))); pts.push(ip[3]);
    const c = [4.7, 1.04, -.02], rows = N(12, 4), b = G.count, corner = i => Math.min(2, Math.floor(i / n));
    for (let r = 0; r <= rows; r++) pts.forEach((p, i) => { const t = r / rows, s = Math.pow(t, 1.5), k = r === 0 ? 0 : 1, dx = c[1] - p[1], dy = c[2] - p[2], l = Math.hypot(dx, dy), ang = Math.atan2(p[2] - c[2], p[1] - c[1]), cx = lerp(1.04, .55, sstep(.1, 1, t)), cy = lerp(-.02, .02, t), rr = .47, tx = cx + Math.cos(ang) * rr, ty = cy + Math.sin(ang) * rr, m = sstep(.05, .8, t); const X = lerp(p[1] + dx / l * .016 * k + (cx - 1.04) * m, tx, m), Y = lerp(p[2] + dy / l * .016 * k, ty, m), st = lerp(p[0] - (r === 0 ? 0 : .0) + (r === 1 ? .02 : 0), 7.4, r < 2 ? 0 : s); const sg = corner(i), nn = sg === 0 ? [-.1, -.45, -.89] : sg === 1 ? [-.1, -.92, .38] : [-.1, 0, 1]; const tt = uvBot(st, 4.7 + i * .02); G.v(st, X, Y, r === 0 ? -1 : nn[0], r === 0 ? 0 : nn[1], r === 0 ? 0 : nn[2], tt[0], tt[1], .53, r < 2 ? .8 : .34 * Math.pow(1 - t, 4) + .006); });
    G.quads(b, rows + 1, pts.length);
    const e = G.count; G.v(7.38, .55, .02, -1, 0, 0, 0, 0, .55, .006); const e1 = G.count; for (let j = 0; j <= 12; j++) G.v(7.38, .55 + .5 * Math.cos(j / 6 * Math.PI), .02 + .5 * Math.sin(j / 6 * Math.PI), -1, 0, 0, 0, 0, .55, .006); for (let j = 0; j < 12; j++) G.tri(e, e1 + j, e1 + j + 1); }
  // shroud: ring filler + sawtooth collar over the petals
  { const pr = S.section(UP, 13.34).map(p => p.slice(0, 3)).filter(p => p[1] <= .70 && p[2] >= .415), lo = S.section(LO, 13.34).map(p => p.slice(0, 3)).filter(p => p[1] <= .745), ring = [...pr, ...lo], b = G.count; for (const k of [0, 1]) for (const p of ring) { const a = Math.atan2(p[2] - .22, p[1]), R = .60, q0 = k ? [13.30, Math.cos(a) * R, .22 + Math.sin(a) * R] : p; G.v(...q0, 1, 0, 0, ...uvTop(13.3, .3), .8, k ? .1 : .5); } G.quads(b, 2, ring.length); }
  // gusset between the rounded hull corner and the square root of the tail boom
  { const lo = S.section(LO, 13.34).map(p => p.slice(0, 3)).filter(p => p[1] >= .66 && p[1] <= 1.15 && p[2] < .2), c0 = G.count; G.v(13.345, .735, .085, 1, 0, -.4, ...uvBot(13.3, .8), .6, .6); for (const p of lo) G.v(p[0], p[1], p[2], 1, 0, -.4, ...uvBot(13.3, p[1]), .6, .6); for (let j = 1; j < lo.length; j++) G.tri(c0, c0 + j, c0 + j + 1); }
  if (q > .5) { const teeth = 11, b0 = G.count; for (let k = 0; k < teeth; k++) { const a0 = -Math.PI / 2 + Math.PI * k / teeth, a1 = a0 + Math.PI / teeth, am = (a0 + a1) / 2, r = .705, P = (a, s, rr) => [s, Math.cos(a) * rr, .22 + Math.sin(a) * rr]; const vs = [P(a0, 13.31, r), P(a1, 13.31, r), P(am, 13.50, r - .055)]; const i0 = G.count; for (const p of vs) G.v(...p, .2, p[1], p[2] - .22, ...uvTop(p[0], Math.abs(p[1]) + .02), .82); G.tri(i0, i0 + 1, i0 + 2); } void b0; }
  G.mirror();
  // left-hand gun fairing (F-35A only), not mirrored
  if (!opt.solid || q > .2) { const rows = linspace(4.95, 8.15, N(34, 7)), n = N(14, 6); base = G.count; const at = (s, t) => { const u = (s - 4.95) / 3.2, w = .145 * Math.pow(clamp(Math.min(u / .22, (1 - u) / .30), 0, 1), .75) + .003, h = .085 * sstep(0, .16, u) * sstep(1, .62, u), e = Math.abs(t), prof = 1 - sstep(.55, .97, e), H = S.upperArc(s, lerp(1.50, 1.56, u), w * t), off = h * prof - .035 * (1 - prof) - .004 * (1 - Math.min(1, h * 30)); return [s, H.x + H.nx * off, H.y + H.ny * off]; };
    const sgn = -1; for (const s of rows) for (let k = 0; k <= n; k++) { const t = lerp(-1, 1, k / n), p = at(s, t), a = at(s, Math.max(-1, t - .02)), b = at(s, Math.min(1, t + .02)), e = at(Math.max(4.95, s - .01), t), f = at(Math.min(8.15, s + .01), t), d1 = b.map((v, i) => v - a[i]), d2 = f.map((v, i) => v - e[i]); let ns = d1[1] * d2[2] - d1[2] * d2[1], nX = d1[2] * d2[0] - d1[0] * d2[2], ny = d1[0] * d2[1] - d1[1] * d2[0]; if (sgn < 0) { ns = -ns; nX = -nX; ny = -ny; } const tt = uvTop(p[0], 2.45 + t * .16); G.v(p[0], -p[1], p[2], ns, -nX, ny, tt[0], tt[1], .58); } G.quads(base, rows.length, n + 1); }
  if (opt.solid) { return { body: G }; }
  out.body = G; return out;
}

// Canopy transparency and the painted frame around it
export function buildCanopy(q = 1) {
  const glass = new Geo(), frame = new Geo(), N = (n, m = 1) => Math.max(m, Math.round(n * q)), k = v => () => v;
  // rows run aft; per-control start/end follow the pointed front and the clipped, pointed rear edge
  const c = [[k(.5), k(.5)], [k(.5), k(.5)]], ends = (a, b) => ({ p: S.GLASS, stA: a, stB: b, c, na: [N(9, 2), N(9, 2)], nf: [2, 2, 2] });
  const put = (G, L, ts, warm, uvw) => { const base = G.count; let nc = 0; for (const t of ts) nc = row(G, L, t, warm, uvw); G.quads(base, ts.length, nc); };
  const evalAt = (L, t) => S.section({ p: L.p, st0: L.p.map((_, i) => lerp(L.stA[i], L.stB[i], t)), s0: 0, s1: 1, c: L.c, na: L.na, nf: L.nf }, 0, []);
  function row(G, L, t, warm, uvw) { const e = .003, a = evalAt(L, Math.max(0, t - e)), b = evalAt(L, Math.min(1, t + e)), m = evalAt(L, t); m.forEach((p, j) => { const u = b[j].map((v, i) => v - a[j][i]); let ns = u[1] * p[5] - u[2] * p[4], nx = u[2] * p[3] - u[0] * p[5], ny = u[0] * p[4] - u[1] * p[3]; if (nx * p[1] + ny * (p[2] - .3) < 0) { ns = -ns; nx = -nx; ny = -ny; } const l = Math.hypot(ns, nx, ny); if (l < 1e-9) { ns = -.5; nx = 0; ny = .85; } const t2 = uvw(p); G.v(p[0], p[1], p[2], ns, nx, ny, t2[0], t2[1], warm); }); return m.length; }
  const gA = [1.93, 1.93, 1.93, 1.93], gB = [4.78, 4.70, 4.55, 4.47];
  put(glass, ends(gA, gB), linspace(0, 1, N(44, 10)).map(t => t * t * (1 - .35) + t * .35), .54, p => uvTop(p[0], p[1]));
  glass.mirror();
  // rear frame bow (same surface as the crown) and side/front frame strips
  const band = p => uvTop(p[0], 2.95 + (p[1] % .1) * .3);
  put(frame, ends(gB, [4.875, 4.805, 4.665, 4.59]), linspace(0, 1, N(3, 1)), .57, band);
  { const rows = linspace(0, 1, N(56, 12)), nA = 4, base = frame.count, P = t => { const st = lerp(1.76, 4.585, t), sx = S.sill.x(Math.min(st, 4.56)), sy = S.sill.y(st), g = Math.max(1.93, Math.min(st, 4.475 + (st - 4.4) * .6)), gs = st < 1.93 ? st : st; return [[st, st <= 1.76 ? 0 : sx, sy], [lerp(gs, g, .5), S.glassB.x(gs), S.glassB.y(gs)]]; };
    for (const t of rows) { const [a, b] = P(t), [a0, b0] = P(Math.max(0, t - .002)), [a1, b1] = P(Math.min(1, t + .002)); for (let j = 0; j <= nA; j++) { const f = j / nA, p = a.map((v, i) => lerp(v, b[i], f)), u = a0.map((v, i) => lerp(a1[i] - v, b1[i] - b0[i], f)), w = b.map((v, i) => v - a[i]); let ns = u[1] * w[2] - u[2] * w[1], nx = u[2] * w[0] - u[0] * w[2], ny = u[0] * w[1] - u[1] * w[0]; if (nx * .6 + ny * .8 - ns * .1 < 0) { ns = -ns; nx = -nx; ny = -ny; } if (Math.hypot(ns, nx, ny) < 1e-7) { ns = -.6; ny = .8; nx = 0; } const bulge = .010 * Math.sin(Math.PI * f), l = Math.hypot(ns, nx, ny), t2 = uvTop(p[0], 2.95 + f * .08); frame.v(p[0] + ns / l * bulge, p[1] + nx / l * bulge, p[2] + ny / l * bulge, ns, nx + (f - .5) * -.2 * l, ny, t2[0], t2[1], .57); } } frame.quads(base, rows.length, nA + 1); }
  frame.mirror();
  return { glass, frame };
}
