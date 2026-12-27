// Non-skin parts of the F-35A: cockpit, pilot, sensors, nozzle, landing gear, lights. Owner: aircraft.
import * as THREE from 'three';
import { Geo } from './f35_mesh.js';
import * as S from './f35_shape.js';
const { lerp, clamp, sstep, EYE_Y, EYE_ST } = S;
export const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; }; // three converts sRGB hex to linear
const M4 = THREE.Matrix4, V = (x, y, z) => new THREE.Vector3(x, y, z), m4 = new M4(), qt = new THREE.Quaternion(), eu = new THREE.Euler(), n3 = new THREE.Matrix3(), vv = new THREE.Vector3();
const FS = (st, x, y) => V(x, y - EYE_Y, st - EYE_ST);

// Collects three primitives (body frame) with one colour/roughness/metalness each
export class Parts extends Geo {
  add(geo, mat, col, rough = .6, metal = 0, heat = .57, ao = 1, uv = [0, 0]) {
    const g = geo.index ? geo : geo, P = g.attributes.position, N = g.attributes.normal, b = this.count, I = g.index; n3.getNormalMatrix(mat); const f = mat.determinant() < 0;
    for (let i = 0; i < P.count; i++) { vv.fromBufferAttribute(P, i).applyMatrix4(mat); this.p.push(vv.x, vv.y, vv.z); vv.fromBufferAttribute(N, i).applyMatrix3(n3).normalize(); this.n.push(vv.x, vv.y, vv.z); const a = typeof ao === 'function' ? ao(this.p, i) : ao; this.t.push(uv[0], uv[1]); this.h.push(heat, a); this.c.push(col[0], col[1], col[2], rough, metal); }
    const n = I ? I.count : P.count; for (let i = 0; i < n; i += 3) { const a = I ? I.getX(i) : i, c = I ? I.getX(i + 1) : i + 1, d = I ? I.getX(i + 2) : i + 2; f ? this.i.push(b + a, b + d, b + c) : this.i.push(b + a, b + c, b + d); }
    geo.dispose(); return this;
  }
  at(p, r = [0, 0, 0], s = [1, 1, 1]) { return m4.compose(p, qt.setFromEuler(eu.set(r[0], r[1], r[2])), V(...s)); }
  box(p, s, r, ...c) { return this.add(new THREE.BoxGeometry(s[0], s[1], s[2]), this.at(p, r), ...c); }
  ball(p, s, r, d, ...c) { return this.add(new THREE.SphereGeometry(1, d, Math.max(4, Math.round(d * .7))), this.at(p, r, s), ...c); }
  rod(a, b, r0, r1, d, ...c) { const y = V(0, 1, 0), dv = b.clone().sub(a), l = dv.length(); qt.setFromUnitVectors(y, dv.multiplyScalar(1 / l)); return this.add(new THREE.CylinderGeometry(r1, r0, l, d, 1), m4.compose(a.clone().add(b).multiplyScalar(.5), qt, V(1, 1, 1)), ...c); }
  tube(pts, r, seg, d, flat, ...c) { const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, d, false); return this.add(g, new M4(), ...c); }
}
const COL = { black: lin('#141516'), dark: lin('#222427'), fabric: lin('#17181a'), web: lin('#2b2d2f'), sage: lin('#5b6350'), jacket: lin('#454d3a'), glove: lin('#9da19b'), carbon: lin('#33363a'), shell: lin('#54585c'), white: lin('#dfe0dc'), tyre: lin('#1b1b1b'), chrome: lin('#b9bcc0'), tan: lin('#a79f8c'), steel: lin('#6d7074') };

export function buildCockpit(q = 1) {
  const G = new Parts(), D = q > .6 ? 20 : 8, hi = q > .6;
  // tub walls below the frame
  { const b = G.count, rows = 26, prof = [[0, .0], [-.05, -.03], [-.075, -.16], [-.09, -.75]]; for (let i = 0; i <= rows; i++) { const st = lerp(1.95, 4.52, i / rows), gx = S.glassB.x(st), gy = S.glassB.y(st); for (const [dx, dy] of prof) G.v(st, Math.max(0, gx + dx), gy + dy, 0, -1, .5, 0, 0, .54, dy < -.1 ? .3 : .7, COL.dark, .85, 0); } const i0 = G.i.length; G.quads(b, rows + 1, prof.length); const n = G.count - b; void i0; const i1 = i0; const off = G.count; for (let k = b; k < off; k++) { const p = G.p; G.p.push(-p[3 * k], p[3 * k + 1], p[3 * k + 2]); G.n.push(-G.n[3 * k], G.n[3 * k + 1], G.n[3 * k + 2]); G.t.push(0, 0); G.h.push(G.h[2 * k], G.h[2 * k + 1]); for (let j = 0; j < 5; j++) G.c.push(G.c[5 * k + j]); } const e = G.i.length; for (let k = i1; k < e; k += 3) G.i.push(G.i[k] + n, G.i[k + 2] + n, G.i[k + 1] + n); }
  // glareshield: a low hood falling to the windscreen base
  { const b = G.count, nr = 12, nc = 12; for (let i = 0; i <= nr; i++) { const st = lerp(1.98, 2.78, i / nr), w = Math.max(.02, S.glassB.x(st) - .035), y0 = S.glassB.y(st) - .025, h = .12 * sstep(1.98, 2.6, st); for (let j = 0; j <= nc; j++) { const u = lerp(-1, 1, j / nc), c = Math.sqrt(1 - Math.pow(Math.abs(u), 3)); G.v(st, u * w, y0 + h * c, -.25, u * .7, .8, 0, 0, .55, .9, COL.black, .92, 0); } } G.quads(b, nr + 1, nc + 1); }
  G.box(FS(2.80, 0, .60), [.62, .24, .03], [-.28, 0, 0], COL.black, .6); // panel
  G.box(FS(2.822, 0, .605), [.51, .19, .01], [-.28, 0, 0], [.02, .05, .055], .12, 0, .60); // display glass
  G.box(FS(2.62, 0, .755), [.07, .04, .09], [0, 0, 0], COL.black, .5);
  // consoles, floor, rear deck
  for (const s of [-1, 1]) { G.box(FS(3.35, s * .40, .33), [.17, .10, 1.15], [0, 0, 0], COL.dark, .7, 0, .56, .6); if (hi) for (let k = 0; k < 5; k++) G.box(FS(3.0 + k * .19, s * .40, .385), [.13, .012, .14], [0, 0, 0], COL.black, .45, 0, .57, .7); }
  G.box(FS(3.2, 0, -.10), [1.0, .04, 2.0], [0, 0, 0], COL.black, .9, 0, .54, .25);
  G.box(FS(4.22, 0, .80), [.62, .05, .56], [-.22, 0, 0], COL.dark, .8, 0, .55, .7); if (hi) { G.box(FS(4.12, -.18, .87), [.16, .07, .26], [-.2, 0, 0], COL.steel, .55, .3); G.box(FS(4.14, .17, .87), [.20, .06, .20], [-.2, 0, 0], COL.dark, .5, .2); G.rod(FS(3.98, -.28, .87), FS(4.42, -.2, .98), .012, .012, 8, COL.tan, .6); G.rod(FS(3.98, .28, .87), FS(4.42, .2, .98), .012, .012, 8, COL.tan, .6); }
  G.box(FS(4.0, 0, .55), [.9, .62, .04], [0, 0, 0], COL.black, .9, 0, .54, .4);
  // ejection seat
  G.box(FS(3.83, 0, .52), [.44, .78, .12], [.20, 0, 0], COL.fabric, .9, 0, .56, .7); G.box(FS(3.89, 0, 1.03), [.34, .24, .15], [.16, 0, 0], COL.black, .75); G.box(FS(3.80, 0, 1.03), [.25, .19, .06], [.16, 0, 0], COL.fabric, .95); for (const s of [-1, 1]) { G.box(FS(3.86, s * .20, 1.0), [.045, .30, .17], [.16, 0, 0], COL.dark, .5, .3); G.box(FS(3.45, s * .235, .20), [.04, .22, .56], [0, 0, 0], COL.dark, .6, .2, .56, .5); }
  G.box(FS(3.47, 0, .16), [.42, .14, .52], [0, 0, 0], COL.fabric, .95, 0, .57, .5);
  // pilot
  const H = .62; // bare/clothed skin is a little warmer than structure
  { const hx = 3.47, hy = 1.035; G.ball(FS(hx, 0, hy), [.128, .142, .150], [0, 0, 0], D, COL.carbon, .32, .25, .58); G.ball(FS(hx + .015, 0, hy + .012), [.133, .140, .140], [.2, 0, 0], D, COL.shell, .38, .15, .58); // shell
    G.ball(FS(hx - .055, 0, hy - .012), [.116, .080, .112], [.12, 0, 0], D, [.012, .012, .016], .06, .55, .58); // visor
    G.box(FS(hx - .10, 0, hy + .088), [.075, .035, .07], [.45, 0, 0], COL.black, .35, .1); // projector block
    G.ball(FS(hx - .115, 0, hy - .108), [.058, .062, .070], [.4, 0, 0], hi ? 14 : 6, COL.dark, .6, 0, H); // mask
    if (hi) { G.tube([FS(hx - .15, 0, hy - .15), FS(hx - .15, .06, hy - .27), FS(hx - .06, .13, hy - .40), FS(hx + .05, .20, hy - .52)], .021, 20, 10, 0, COL.dark, .7); for (const s of [-1, 1]) G.ball(FS(hx + .02, s * .125, hy - .02), [.022, .052, .048], [0, 0, 0], 10, COL.black, .5); }
    G.rod(FS(3.52, 0, .80), FS(3.49, 0, .95), .070, .065, 12, COL.jacket, .9, 0, H);
    G.ball(FS(3.56, 0, .66), [.205, .235, .135], [.15, 0, 0], D, COL.sage, .92, 0, H); G.ball(FS(3.55, 0, .80), [.165, .060, .115], [.1, 0, 0], D, COL.jacket, .9, 0, H); G.ball(FS(3.53, 0, .42), [.175, .20, .14], [0, 0, 0], D, COL.sage, .92, 0, H, .8);
    for (const s of [-1, 1]) { G.ball(FS(3.56, s * .205, .755), [.080, .075, .080], [0, 0, 0], 12, COL.jacket, .9, 0, H); G.rod(FS(3.56, s * .225, .75), FS(3.40, s * .29, .50), .062, .050, 12, COL.sage, .92, 0, H); G.ball(FS(3.40, s * .29, .50), [.052, .052, .052], [0, 0, 0], 10, COL.sage, .92, 0, H); G.rod(FS(3.40, s * .29, .50), FS(3.10, s * .37, .475), .049, .036, 12, COL.sage, .92, 0, H); G.ball(FS(3.05, s * .375, .48), [.040, .036, .060], [0, 0, 0], 12, COL.glove, .85, 0, H);
      G.rod(FS(3.42, s * .095, .32), FS(2.98, s * .15, .36), .085, .066, 12, COL.sage, .92, 0, H, .7); G.rod(FS(2.98, s * .15, .36), FS(2.62, s * .13, .06), .062, .048, 12, COL.sage, .92, 0, H, .4);
      G.box(FS(3.43, s * .085, .70), [.045, .30, .012], [.12, 0, s * -.12], COL.web, .85); }
    G.box(FS(3.415, 0, .56), [.07, .07, .02], [.1, 0, 0], COL.black, .5, .3); if (hi) for (let k = 0; k < 6; k++) G.box(FS(3.23, 0, .23 + k * .013), [.09, .013, .02], [0, 0, 0], k % 2 ? COL.black : lin('#f2c21a'), .7); }
  G.rod(FS(3.02, .38, .40), FS(3.03, .375, .52), .022, .026, 10, COL.black, .6); G.box(FS(3.03, -.38, .455), [.07, .06, .12], [0, 0, 0], COL.black, .6);
  // canopy bow and detonation cord
  { const L = [[.53, -.44, -.42], [.49, -.30, -.44], [.43, -.15, -.465], [.33, 0, -.49], [.25, .08, -.505], [.14, .14, -.515], [0, .17, -.52]], P = [...L, ...L.slice(0, -1).reverse().map(p => [-p[0], p[1], p[2]])].map(p => V(...p)), cv = new THREE.CatmullRomCurve3(P), n = hi ? 40 : 14, b = G.count, prof = [[-.026, .012], [.026, .012], [.028, -.020], [-.022, -.020]]; for (let i = 0; i <= n; i++) { const p = cv.getPoint(i / n), t = cv.getTangent(i / n), o = V(0, 0, -1).cross(t).normalize(); if (o.dot(V(p.x, p.y + .5, 0)) < 0) o.negate(); prof.forEach(([z, r], k) => { for (const w of [0, 1]) { const nz = [[0, 1], [1, 0], [0, -1], [-1, 0]][w ? k : (k + 3) % 4]; G.v(p.z + z + EYE_ST, p.x + o.x * r, p.y + o.y * r + EYE_Y, nz[0], o.x * nz[1], o.y * nz[1], 0, 0, .56, 1, COL.black, .6, 0); } }); } G.quads(b, n + 1, 8, true);
    if (hi) { const c2 = []; for (let i = 0; i <= 20; i++) { const st = lerp(2.86, 4.02, i / 20); c2.push(FS(st, 0, S.top(st) - .016)); } G.tube(c2, .004, 24, 5, 0, COL.tan, .6); for (const s of [-1, 1]) { const e = []; for (let i = 0; i <= 16; i++) { const st = lerp(2.98, 4.05, i / 16); e.push(FS(st, s * (S.glassB.x(st) - .022), S.glassB.y(st) + .04)); } G.tube(e, .004, 24, 5, 0, COL.tan, .6); } } }
  return G;
}

// EOTS chin fairing: faceted glass in a metal frame. Returns {glass, frame}
export function buildEOTS(q = 1) {
  const g = new Parts(), f = new Parts(), C = lin('#8c8c88'), gl = [.010, .030, .060];
  // points in FS (st, x, y); hull attach line, mid break, keel
  const T = [[1.16, .20, -.40], [1.86, .24, -.50]], Md = [[1.34, .20, -.555], [1.76, .20, -.590]], Kf = [1.40, 0, -.655], Kb = [1.72, 0, -.675], F0 = [1.12, 0, -.44], B0 = [2.02, 0, -.555], hF = [1.16, .20, -.36], hB = [1.93, .21, -.50];
  const face = (P, col, R, mt, geo) => { const a = V(P[1][1] - P[0][1], P[1][2] - P[0][2], P[1][0] - P[0][0]), b = V(P[2][1] - P[0][1], P[2][2] - P[0][2], P[2][0] - P[0][0]), n = a.cross(b).normalize(), c = P.reduce((s, p) => V(s.x + p[1], s.y + p[2], s.z + p[0]), V(0, 0, 0)).multiplyScalar(1 / P.length); if (n.x * c.x + n.y * (c.y + .40) + n.z * (c.z - 1.58) < 0) n.negate(); const i0 = geo.count; for (const p of P) geo.v(p[0], p[1], p[2], n.z, n.x, n.y, 0, 0, .60, 1, col, R, mt); for (let k = 2; k < P.length; k++) geo.tri(i0, i0 + k - 1, i0 + k); };
  const m = p => [p[0], -p[1], p[2]], faces = [[hF, Md[0], Md[1], hB], [Md[0], Kf, Kb, Md[1]], [F0, Kf, Md[0], hF], [B0, hB, Md[1], Kb]];
  for (const P of faces) for (const s of [0, 1]) face(s ? P.map(m) : P, gl, .04, .1, g);
  if (q > .6) { const E = [[hF, Md[0]], [Md[0], Md[1]], [Md[1], hB], [Md[0], Kf], [Md[1], Kb], [Kf, Kb], [F0, Kf], [Kb, B0], [hF, hB]]; for (const [a, b] of E) for (const s of [0, 1]) { const A = s ? m(a) : a, B = s ? m(b) : b; f.rod(FS(...A), FS(...B), .012, .012, 6, C, .42, .55); } }
  void T; return { glass: g, frame: f };
}

const NZ = { y: .22, n: 15 };
export function buildNozzle(q = 1) {
  const G = new Parts(), hi = q > .6, outer = lin('#3b4048'), cer = lin('#8a8478'), burn = lin('#5a4c42');
  // outer petals: uv.x = flex weight, uv.y = glow weight
  const nA = hi ? 6 : 2, nS = hi ? 8 : 2, P = (st, r, a) => [st, Math.cos(a) * r, NZ.y + Math.sin(a) * r];
  const rO = t => lerp(.672, .415, Math.pow(t, 1.12)), rI = t => lerp(.625, .400, Math.pow(t, 1.05));
  for (let k = 0; k < NZ.n; k++) {
    const a0 = (k - .5) / NZ.n * 2 * Math.PI, da = 2 * Math.PI / NZ.n, tone = .85 + .3 * ((k * 7919) % 13) / 13;
    for (const inner of [false, true]) { // each petal: ridged plate with a V tooth
      const b = G.count; for (let i = 0; i <= nS; i++) for (let j = 0; j <= nA; j++) { const u = j / nA, e = Math.abs(2 * u - 1), t = i / nS, L = lerp(.80, .66, e), st = 13.22 + L * t, tt = (st - 13.22) / .80, a = a0 + da * (.5 + (u - .5) * (hi ? .94 : 1)), ridge = inner ? 0 : .020 * (1 - e) * sstep(0, .15, t), r = (inner ? rI(tt) : rO(tt) + ridge) - (e > .99 && !inner ? .012 : 0), c = inner ? cer : outer, w = inner ? 1 : tone * lerp(1, .72, sstep(.55, 1, tt));
        const na = a, sl = inner ? .35 : .36, sg = inner ? -1 : 1, tilt = inner ? 0 : (u - .5) * .55; const cn = [sg * sl, sg * Math.cos(na + tilt), sg * Math.sin(na + tilt)]; const col = inner ? c.map((v, z) => lerp(v, burn[z], .5 * sstep(.5, 1, tt)) * lerp(.55, 1, tt)) : c.map((v, z) => lerp(v, [.10, .075, .055][z], .55 * sstep(.7, 1, tt)) * w); const p = P(st, r, a); G.v(p[0], p[1], p[2], cn[0], cn[1], cn[2], tt, inner ? lerp(.22, .05, tt) : 0, inner ? 1.5 : lerp(.95, 1.25, tt), inner ? .8 : lerp(.45, 1, sstep(0, .25, t)), col, inner ? .75 : .42, inner ? .1 : .75); }
      G.quads(b, nS + 1, nA + 1); }
    if (hi) { const b = G.count; for (let i = 0; i <= 4; i++) for (const e of [-.10, .10]) { const t = i / 4, st = 13.22 + .60 * t, tt = (st - 13.22) / .8, a = a0 + da * e, p = P(st, rO(tt) - .020, a); G.v(p[0], p[1], p[2], .36, Math.cos(a), Math.sin(a), tt, 0, 1.15, .35, [.035, .036, .04], .55, .6); } G.quads(b, 5, 2); }
  }
  // convergent section, liner, flame holder and turbine face
  const lathe = (prof, d, col, R, mt, heat, ao, glow) => { const b = G.count; prof.forEach(([st, r], i) => { const p = prof[Math.max(0, i - 1)], n = prof[Math.min(prof.length - 1, i + 1)], ds = n[0] - p[0], dr = n[1] - p[1]; for (let j = 0; j <= d; j++) { const a = j / d * 2 * Math.PI; { const k = ds < 0 ? -1 : 1; G.v(st, Math.cos(a) * r, NZ.y + Math.sin(a) * r, dr * k, -Math.cos(a) * ds * k, -Math.sin(a) * ds * k, 0, typeof glow === 'function' ? glow(st) : glow, heat, ao(st), col, R, mt); } } }); G.quads(b, prof.length, d + 1); };
  const D = hi ? 45 : 15; lathe([[13.24, .625], [13.10, .56], [12.95, .47], [12.86, .45], [12.7, .47], [12.4, .50], [11.5, .50]], D, cer.map(v => v * .30), .7, .15, 1.7, s => lerp(.25, .75, sstep(12.2, 13.24, s)), s => lerp(1.25, .12, sstep(11.7, 13.0, s)));
  { const c = G.count, fanN = hi ? 36 : 12; G.v(11.55, 0, NZ.y, 1, 0, 0, 0, 2.2, 2.2, .3, [.05, .045, .04], .6, .6); for (let j = 0; j <= fanN * 2; j++) { const a = j / fanN * Math.PI, dk = j % 2 ? .25 : 1; G.v(11.55 - (j % 2) * .04, Math.cos(a) * .5, NZ.y + Math.sin(a) * .5, 1, 0, 0, 0, 1.6 * dk, 2.0, .3 * dk, [.06, .052, .045], .5, .7); } for (let j = 0; j < fanN * 2; j++) G.tri(c, c + 1 + j, c + 2 + j); }
  if (hi) { G.add(new THREE.SphereGeometry(.15, 16, 10), G.at(FS(11.62, 0, NZ.y), [0, 0, 0], [1, 1, 1.9]), [.05, .045, .04], .5, .7, 2, .4, [0, .9]); for (let k = 0; k < 15; k++) { const a = k / 15 * 2 * Math.PI; G.rod(FS(11.85, Math.cos(a) * .13, NZ.y + Math.sin(a) * .13), FS(11.95, Math.cos(a) * .49, NZ.y + Math.sin(a) * .49), .012, .016, 5, [.04, .036, .03], .6, .5, 1.9, .4, [0, 1.2]); } G.add(new THREE.TorusGeometry(.30, .014, 6, 40), G.at(FS(11.92, 0, NZ.y)), [.04, .036, .03], .6, .5, 1.9, .4, [0, 1.3]); }
  return G;
}

// ---------------------------------------------------------------- landing gear. Returns parts with pivots (body frame)
export function buildGear() {
  const W = COL.white, wheel = (G, c, r, w) => { const prof = [[-w / 2, r * .55], [-w / 2, r * .86], [-w * .36, r * .97], [-w * .15, r], [w * .15, r], [w * .36, r * .97], [w / 2, r * .86], [w / 2, r * .55]], P = prof.map(p => new THREE.Vector2(p[1], p[0])); G.add(new THREE.LatheGeometry(P, 32), G.at(c, [0, 0, Math.PI / 2]), COL.tyre, .9, 0, .62); G.add(new THREE.CylinderGeometry(r * .56, r * .56, w * .8, 28), G.at(c, [0, 0, Math.PI / 2]), W.map(v => v * .8), .45, .1, .66); for (const s of [-1, 1]) { G.add(new THREE.CylinderGeometry(r * .16, r * .22, w * .12, 14), G.at(c.clone().add(V(s * w * .43, 0, 0)), [0, 0, s * -Math.PI / 2]), COL.steel, .4, .6, .64); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; G.add(new THREE.CylinderGeometry(r * .07, r * .07, .01, 8), G.at(c.clone().add(V(s * w * .405, Math.cos(a) * r * .38, Math.sin(a) * r * .38)), [0, 0, Math.PI / 2]), COL.black, .7, 0, .6, .4); } } };
  const out = {};
  { const G = new Parts(), p = FS(3.45, 0, -.30), ax = FS(3.55, 0, -1.70); // nose leg
    G.rod(p, FS(3.50, 0, -1.12), .055, .055, 16, W, .4); G.rod(FS(3.50, 0, -1.10), FS(3.545, 0, -1.55), .034, .034, 14, COL.chrome, .15, .9); G.rod(FS(3.545, 0, -1.50), FS(3.545, 0, -1.62), .05, .05, 12, W, .4); for (const s of [-1, 1]) { G.rod(FS(3.545, 0, -1.58), FS(3.55, s * .0, -1.70), .03, .03, 8, W, .4); G.rod(FS(3.40, s * .12, -.35), FS(3.49, s * .04, -.95), .018, .018, 8, W, .4); wheel(G, FS(3.55, s * .115, -1.70), .275, .15); }
    G.rod(FS(3.55, -.06, -1.70), FS(3.55, .06, -1.70), .03, .03, 10, COL.steel, .4, .6); G.rod(FS(4.0, 0, -.42), FS(3.52, 0, -1.02), .026, .026, 10, W, .4); G.rod(FS(3.44, 0, -1.30), FS(3.50, 0, -1.08), .018, .018, 8, W, .4); G.rod(FS(3.44, 0, -1.30), FS(3.53, 0, -1.52), .018, .018, 8, W, .4); G.box(FS(3.40, 0, -.78), [.14, .10, .08], [0, 0, 0], COL.steel, .3, .5); G.rod(FS(3.35, 0, -.78), FS(3.345, 0, -.78), .045, .045, 14, [1.4, 1.35, 1.2], .1, 0, .9); void ax; out.nose = { geo: G, pivot: p }; }
  { const G = new Parts(), p = FS(9.70, 1.72, -.02), a = FS(9.50, 2.17, -1.555);
    G.rod(p, FS(9.62, 1.93, -.80), .085, .078, 18, W, .4); G.rod(FS(9.62, 1.93, -.78), FS(9.55, 2.02, -1.28), .052, .052, 16, COL.chrome, .15, .9); G.rod(FS(9.60, 2.005, -1.18), FS(9.50, 2.05, -1.555), .055, .05, 12, W, .4); G.rod(FS(9.50, 1.98, -1.555), FS(9.50, 2.12, -1.555), .055, .055, 14, COL.steel, .4, .6); wheel(G, a, .425, .27); G.rod(FS(8.95, 1.62, -.12), FS(9.58, 1.90, -.74), .034, .034, 12, W, .4); G.rod(FS(10.1, 1.60, -.10), FS(9.66, 1.88, -.62), .028, .028, 12, W, .4); G.rod(FS(9.80, 1.94, -.86), FS(9.62, 1.97, -.72), .018, .018, 8, W, .4); G.rod(FS(9.80, 1.94, -.86), FS(9.58, 2.0, -1.22), .018, .018, 8, W, .4); G.tube([FS(9.68, 1.80, -.1), FS(9.75, 1.95, -.6), FS(9.70, 2.0, -1.1), FS(9.55, 2.06, -1.5)], .010, 16, 6, 0, COL.black, .6); out.main = { geo: G, pivot: p }; }
  const door = (s0, s1, x0, x1, hx) => { const G = new Parts(), n = 12, m = 5; for (const inn of [0, 1]) { const b = G.count; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const e = i === 0 ? .06 * (j % 2 ? 1 : -1) : i === n ? .06 * (j % 2 ? -1 : 1) : 0, st = lerp(s0, s1, i / n) + e, x = lerp(x0, x1, j / m), y = S.hullY(false, st, x), dy = (S.hullY(false, st, x + .02) - S.hullY(false, st, x - .02)) / .04; G.v(st, x, y + inn * .03, 0, (inn ? -dy : dy), inn ? 1 : -1, 0, 0, .57, inn ? .8 : 1, inn ? W : lin('#62625d'), .5, inn ? 0 : .3); } G.quads(b, n + 1, m + 1); } return { geo: G, pivot: FS((s0 + s1) / 2, hx, S.hullY(false, (s0 + s1) / 2, hx)) }; };
  out.doorN = door(2.30, 3.70, .01, .325, .325); out.doorM = door(8.68, 10.48, 1.26, 1.97, 1.97);
  { const G = new Parts(), bay = (s0, s1, x0, x1, yt) => { const c = W.map(v => v * .75), b = [[s0, s1]]; void b; const wall = (P, n) => { const i = G.count; for (const p of P) G.v(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, .60, p[2] > yt - .01 ? .22 : .55, c, .5, 0); G.tri(i, i + 1, i + 2); G.tri(i, i + 2, i + 3); }, yb = (s, x) => S.hullY(false, clamp(s, .5, 13), Math.abs(x)) + .01; const q = (s, x) => [s, x, yb(s, x)], t = (s, x) => [s, x, yt]; wall([t(s0, x0), t(s1, x0), t(s1, x1), t(s0, x1)], [0, 0, -1]); wall([q(s0, x0), q(s1, x0), t(s1, x0), t(s0, x0)], [0, Math.sign(x1 - x0), 0]); wall([q(s0, x1), q(s1, x1), t(s1, x1), t(s0, x1)], [0, -Math.sign(x1 - x0), 0]); wall([q(s0, x0), q(s0, x1), t(s0, x1), t(s0, x0)], [1, 0, 0]); wall([q(s1, x0), q(s1, x1), t(s1, x1), t(s1, x0)], [-1, 0, 0]); for (let k = 1; k < 7; k++) { const s = lerp(s0, s1, k / 7); G.box(FS(s, (x0 + x1) / 2, yt - .03), [Math.abs(x1 - x0), .05, .02], [0, 0, 0], c, .5, 0, .6, .3); } for (let k = 0; k < 3; k++) { const x = lerp(x0, x1, .2 + .3 * k); G.rod(FS(s0 + .05, x, yt - .07), FS(s1 - .05, x, yt - .07), .015, .015, 7, k % 2 ? COL.black : COL.steel, .5, .3, .62, .4); } }; bay(2.26, 3.74, -.34, .34, -.12); bay(8.62, 10.54, 1.22, 2.0, .16); bay(8.62, 10.54, -1.22, -2.0, .16); out.bay = { geo: G }; }
  return out;
}

// ---------------------------------------------------------------- lights. rough attribute = kind: 0 formation strip, 1 nav, 2 beacon, 3 strobe
export function buildLights() {
  const G = new Parts(), strip = [.22, .27, .14];
  const quad = (P, n, col, kind) => { const i = G.count; for (const p of P) G.v(p[0] + n[0] * .006, p[1] + n[1] * .006, p[2] + n[2] * .006, n[0], n[1], n[2], 0, 0, .60, 1, col, kind, 0); G.tri(i, i + 1, i + 2); G.tri(i, i + 2, i + 3); };
  const spots = [];
  for (const m of [1, -1]) {
    const k = Math.hypot(1, S.FIN.slope), n = [0, m / k, -S.FIN.slope / k], f = (s, st) => { const y = lerp(S.FIN.y0, S.FIN.y1, s), h = S.finT(s, st) + .003; return [st, m * (S.finX(s) + h / k), y - S.FIN.slope / k * h]; };
    const a = s => S.fLE(s) + .30; quad([f(.70, a(.70)), f(.70, a(.70) + .065), f(.86, a(.86) + .065), f(.86, a(.86))], n, strip, 0);
    { const s0 = 4.86, s1 = 5.55, P = (s, y) => { const h = S.flank(Math.max(s, 5.6), y); return [s, m * (h.x + .004 - (5.6 - s) * .035), y]; }; quad([P(s0, .125), P(s1, .125), P(s1, .065), P(s0, .065)], [0, m, -.15], strip, 0); }
    { const w = (x, d) => [S.wLE(x) + .62 + d, m * x, S.wingY(x, S.wLE(x) + .62 + d, true)]; quad([w(4.55, 0), w(4.55, .055), w(5.10, .055), w(5.10, 0)], [0, 0, 1], strip, 0); }
    const c = m > 0 ? [.05, 1, .22] : [1, .04, .02]; const p = FS(10.16, m * 5.325, .30); G.ball(p, [.022, .026, .085], [0, 0, 0], 10, c, 1, 0, .7); spots.push({ p, c, k: 1 });
    const t = FS(14.80, m * 2.158, 2.34); G.ball(t, [.016, .03, .028], [0, 0, 0], 8, [1, .95, .85], 3, 0, .7); spots.push({ p: t, c: [1, .95, .88], k: 3 });
  }
  for (const [st, y] of [[8.42, S.top(8.42) + .008], [7.4, S.bot(7.4) - .008]]) { const p = FS(st, 0, y); G.ball(p, [.035, .022, .055], [0, 0, 0], 12, [.55, .03, .02], 2, 0, .7); spots.push({ p, c: [1, .07, .03], k: 2 }); }
  return { geo: G, spots };
}
