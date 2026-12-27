// Cockpit modelling kit: accumulates bevelled hard-surface, swept, lathed, lofted and implicit geometry into one merged buffer per draw call.
// Vertex layout: position, normal, uv (detail tiles), aC = sqrt(linear albedo) + AO, aM = roughness, metalness, detail layer (/32, +16 = triplanar), edge wear; skinned builders add skinIndex/skinWeight.
import * as THREE from 'three';
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const LAYER = { paint: 0, cloth: 1, hood: 2, web: 3, grip: 4, leather: 5, folds: 6, metal: 7 };
const TILE = [.3, .062, .16, .048, .06, .08, .5, .15];
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
// surface preset: colour, roughness, metalness, detail layer, options {wear, tri}
export const M = (hex, r, m = 0, l = 0, o = {}) => ({ c: lin(hex), r, m, l, wear: o.wear ?? (l === 0 ? 1 : 0), tri: !!o.tri, s: 1 / (o.tile || TILE[l]) });
const _v = V(), _n = V(), _a = V(), _b = V(), _c = V(), _nm = new THREE.Matrix3(), _e = new THREE.Euler();

export class Builder {
  constructor(skinned = false) { this.p = []; this.n = []; this.t = []; this.c = []; this.m = []; this.i = []; this.sk = skinned ? [] : null; this.w = skinned ? [] : null; this.X = new THREE.Matrix4(); this.st = []; this.mat = M(0x808080, .7); this.bone = 0; this.skin = null; this.ao = 1; this._nm(); }
  _nm() { _nm.getNormalMatrix(this.X); this.N = _nm.clone(); const e = this.X.elements; this.k = Math.hypot(e[0], e[1], e[2]); }
  // run fn inside a local frame: at([x,y,z],[rx,ry,rz] rad (YXZ),fn, scale)
  at(pos, rot, fn, scale) { this.st.push(this.X.clone()); const m = new THREE.Matrix4(); if (rot?.isMatrix4) m.copy(rot); else m.makeRotationFromEuler(_e.set(...(rot || [0, 0, 0]), 'YXZ')); m.setPosition(pos.x ?? pos[0], pos.y ?? pos[1], pos.z ?? pos[2]); if (scale) m.scale(typeof scale === 'number' ? V(scale, scale, scale) : V(...scale)); this.X.multiply(m); this._nm(); fn(this); this.X = this.st.pop(); this._nm(); return this; }
  use(mat) { this.mat = mat; return this; }
  tick(n) { const L = this.cnt ||= {}; L[n] = (this.i.length - (this.last || 0)) / 3 | 0; this.last = this.i.length; }
  vert(x, y, z, nx, ny, nz, u, v, ao = 1, wear = 0, tint = 1) {
    const M = this.mat; _v.set(x, y, z).applyMatrix4(this.X); _n.set(nx, ny, nz).applyMatrix3(this.N).normalize();
    const k = this.p.length / 3; this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z); if (M.tri) this.t.push(M.s, 0); else this.t.push(u * M.s * this.k, v * M.s * this.k);
    const t = typeof tint === 'number' ? null : tint, q = t ? 1 : tint, C = t || M.c; this.c.push(Math.sqrt(C[0] * q), Math.sqrt(C[1] * q), Math.sqrt(C[2] * q), ao * this.ao); this.m.push(M.r, M.m, (M.l + (M.tri ? 16 : 0)) / 32, wear * M.wear);
    if (this.sk) { if (this.skin) { const s = this.skin(_v); this.sk.push(s[0], s[1], 0, 0); this.w.push(1 - s[2], s[2], 0, 0); } else { this.sk.push(this.bone, 0, 0, 0); this.w.push(1, 0, 0, 0); } }
    return k;
  }
  tri(a, b, c) { // orient by the authored vertex normals so winding can never disagree with shading
    const p = this.p, n = this.n, A = a * 3, B = b * 3, C = c * 3, x1 = p[B] - p[A], y1 = p[B + 1] - p[A + 1], z1 = p[B + 2] - p[A + 2], x2 = p[C] - p[A], y2 = p[C + 1] - p[A + 1], z2 = p[C + 2] - p[A + 2], nx = y1 * z2 - z1 * y2, ny = z1 * x2 - x1 * z2, nz = x1 * y2 - y1 * x2;
    if (nx * nx + ny * ny + nz * nz < 1e-22) return; nx * (n[A] + n[B] + n[C]) + ny * (n[A + 1] + n[B + 1] + n[C + 1]) + nz * (n[A + 2] + n[B + 2] + n[C + 2]) < 0 ? this.i.push(a, c, b) : this.i.push(a, b, c); }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  // rounded box centred at origin. skip: string of faces to omit, e.g. '-y'
  rbox(w, h, d, r = .002, o = {}) {
    const H = [w / 2, h / 2, d / 2], rr = Math.min(r, H[0] * .98, H[1] * .98, H[2] * .98), s = o.seg ?? 2, off = s >= 2 ? [0, .586, 1] : [0, 1], skip = o.skip || '';
    for (let ax = 0; ax < 3; ax++) for (const sg of [1, -1]) {
      if (skip.includes((sg > 0 ? '+' : '-') + 'xyz'[ax])) continue;
      const u = (ax + 1) % 3, v = (ax + 2) % 3, L = a => { const A = []; for (const k of off) A.push([-H[a] + rr * k, 1 - k]); for (let k = off.length - 1; k >= 0; k--) A.push([H[a] - rr * off[k], 1 - off[k]]); return A; }, U = L(u), W = L(v), base = this.p.length / 3, P = [0, 0, 0], Q = [0, 0, 0];
      for (const [pv, wv] of W) for (const [pu, wu] of U) { P[ax] = H[ax] * sg; P[u] = pu; P[v] = pv; for (let k = 0; k < 3; k++) Q[k] = clamp(P[k], -(H[k] - rr), H[k] - rr); _a.set(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]).normalize();
        let X = Q[0] + _a.x * rr, Y = Q[1] + _a.y * rr, Z = Q[2] + _a.z * rr; if (o.taper) { const t = Y / h + .5; X *= lerp(1, o.taper[0], t); Z *= lerp(1, o.taper[1], t); } if (o.warp) { _b.set(X, Y, Z); o.warp(_b); X = _b.x; Y = _b.y; Z = _b.z; }
        this.vert(X, Y, Z, _a.x, _a.y, _a.z, pu, pv, o.aoY ? lerp(o.aoY, 1, clamp((Y + H[1]) / (o.aoH || h))) : 1, Math.max(wu, wv) > .9 ? 1 : 0); }
      const n = U.length; for (let j = 0; j < W.length - 1; j++) for (let i = 0; i < n - 1; i++) { const a = base + j * n + i, b = a + 1, c = b + n, e = a + n; sg > 0 ? this.quad(a, b, c, e) : this.quad(a, e, c, b); }
    } return this;
  }
  // generic surface: f(u,v,o) fills o.x,o.y,o.z (+ optional o.ao,o.wear,o.tint,o.u,o.v). u,v in 0..1. normals from the grid
  grid(nu, nv, f, o = {}) {
    const W = nu + 1, G = [], O = { x: 0, y: 0, z: 0 }; let ul = 0, vl = 0;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { O.ao = 1; O.wear = 0; O.tint = 1; O.u = undefined; f(i / nu, j / nv, O); G.push([O.x, O.y, O.z, O.ao, O.wear, O.tint, O.u, O.v]); }
    const at = (i, j) => G[j * W + i], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); const mj = nv >> 1; const cu = [0]; for (let i = 1; i <= nu; i++) cu[i] = ul += D(at(i, mj), at(i - 1, mj)); const cv = [0], mi = nu >> 2; for (let j = 1; j <= nv; j++) cv[j] = vl += D(at(mi, j), at(mi, j - 1));
    const base = this.p.length / 3; let sg = o.flip ? -1 : 1;
    if (o.closeU) { const j = nv >> 1; let x = 0, y = 0, z = 0, q = 0; for (let i = 0; i < nu; i++) { const g = at(i, j); x += g[0] / nu; y += g[1] / nu; z += g[2] / nu; } for (let i = 0; i < nu; i++) { const g = at(i, j), a = at(i + 1, j), c = at(i, j + 1); _a.set(a[0] - g[0], a[1] - g[1], a[2] - g[2]); _b.set(c[0] - g[0], c[1] - g[1], c[2] - g[2]); _c.crossVectors(_a, _b); q += _c.x * (g[0] - x) + _c.y * (g[1] - y) + _c.z * (g[2] - z); } sg = q < 0 ? -1 : 1; if (o.flip === 'in') sg = -sg; }
    else if (o.face) { const i = nu >> 1, j = nv >> 1, g = at(i, j), a = at(i + 1, j), c = at(i, j + 1); _a.set(a[0] - g[0], a[1] - g[1], a[2] - g[2]); _b.set(c[0] - g[0], c[1] - g[1], c[2] - g[2]); _c.crossVectors(_a, _b); sg = _c.x * (o.face[0] - g[0]) + _c.y * (o.face[1] - g[1]) + _c.z * (o.face[2] - g[2]) < 0 ? -1 : 1; }
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const wi = k => o.closeU ? (k + nu) % nu : clamp(k, 0, nu), wj = k => o.closeV ? (k + nv) % nv : clamp(k, 0, nv), a = at(wi(i + 1), j), b = at(wi(i - 1), j), c = at(i, wj(j + 1)), d = at(i, wj(j - 1)), g = at(i, j);
      _a.set(a[0] - b[0], a[1] - b[1], a[2] - b[2]); _b.set(c[0] - d[0], c[1] - d[1], c[2] - d[2]); _c.crossVectors(_a, _b); if (_c.lengthSq() < 1e-16) { const jj = j < nv / 2 ? j + 1 : j - 1; const a2 = at(wi(i + 1), jj), b2 = at(wi(i - 1), jj); _a.set(a2[0] - b2[0], a2[1] - b2[1], a2[2] - b2[2]); _c.crossVectors(_a, _b); } _c.normalize().multiplyScalar(sg);
      this.vert(g[0], g[1], g[2], _c.x, _c.y, _c.z, g[6] ?? cu[i], g[6] === undefined ? cv[j] : g[7], g[3], g[4], g[5]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * W + i, b = a + 1, c = b + W, d = a + W; o.flip ? this.quad(a, d, c, b) : this.quad(a, b, c, d); }
    return this;
  }
  // sweep a 2D profile (from roundPoly/circle: [{x,y,nx,ny,w}]) along path. frames from `up` (vector or fn(i)->vector). profile x = side, y = up
  sweep(prof, path, o = {}) {
    const n = path.length, m = prof.length, base = this.p.length / 3, T = V(), U = V(), S = V(), cl = o.closed; let s = 0; const per = [0]; for (let k = 1; k < m; k++) per[k] = per[k - 1] + Math.hypot(prof[k].x - prof[k - 1].x, prof[k].y - prof[k - 1].y); const prev = V();
    for (let i = 0; i < n; i++) {
      const a = path[cl ? (i + 1) % (n - 1) : Math.min(n - 1, i + 1)], b = path[cl ? (i - 1 + n - 1) % (n - 1) : Math.max(0, i - 1)]; T.subVectors(a, b).normalize();
      if (o.up) { U.copy(typeof o.up === 'function' ? o.up(i, n) : o.up); U.addScaledVector(T, -U.dot(T)).normalize(); } else { if (!i) { U.set(0, 1, 0); if (Math.abs(T.y) > .9) U.set(0, 0, 1); } else U.copy(prev); U.addScaledVector(T, -U.dot(T)).normalize(); prev.copy(U); }
      S.crossVectors(T, U); if (i) s += path[i].distanceTo(path[i - 1]); const t = i / (n - 1), k = o.scale ? o.scale(t) : 1, ao = o.aoFn ? o.aoFn(t) : 1, tn = o.tintFn ? o.tintFn(t, s) : 1;
      for (let j = 0; j < m; j++) { const q = prof[j], x = q.x * k, y = q.y * k; this.vert(path[i].x + S.x * x + U.x * y, path[i].y + S.y * x + U.y * y, path[i].z + S.z * x + U.z * y, S.x * q.nx + U.x * q.ny, S.y * q.nx + U.y * q.ny, S.z * q.nx + U.z * q.ny, per[j], s, ao, q.w || 0, tn); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) { const a = base + i * m + j, b = a + 1, c = b + m, d = a + m; if (Math.abs(prof[j].x - prof[j + 1].x) + Math.abs(prof[j].y - prof[j + 1].y) < 1e-9) continue; this.quad(a, b, c, d); }
    if (o.caps) for (const e of [0, 1]) { const i = e ? n - 1 : 0, a = path[e ? n - 1 : 1], b = path[e ? n - 2 : 0]; T.subVectors(a, b).normalize().multiplyScalar(e ? 1 : -1); const q = path[i], c = this.vert(q.x, q.y, q.z, T.x, T.y, T.z, 0, 0), R = []; for (let j = 0; j < m; j++) { const k = (base + i * m + j) * 3; _v.set(this.p[k], this.p[k + 1], this.p[k + 2]).applyMatrix4(_im.copy(this.X).invert()); R.push(this.vert(_v.x, _v.y, _v.z, T.x, T.y, T.z, prof[j].x, prof[j].y)); } for (let j = 0; j < m - 1; j++) e ? this.tri(c, R[j], R[j + 1]) : this.tri(c, R[j + 1], R[j]); }
    return this;
  }
  tube(path, r, seg = 10, o = {}) { return this.sweep(circle(r, seg), path, o); }
  // lathe around +z. pts [[r,z],...] from bottom outwards; corners rounded by b. o.flute(angle)->radius multiplier
  lathe(pts, seg = 24, b = .001, o = {}) {
    let mr = 0; for (const p of pts) mr = Math.max(mr, p[0]); mr *= this.k; seg = Math.min(seg, mr < .0022 ? 6 : mr < .0046 ? 9 : mr < .0075 ? 12 : mr < .016 ? 24 : 99);
    const P = roundPoly(pts.map(p => ({ x: p[0], y: p[1] })), b, false, o.arc ?? 1), m = P.length, base = this.p.length / 3;
    for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); let l = 0; for (let j = 0; j < m; j++) { const q = P[j]; if (j) l += Math.hypot(q.x - P[j - 1].x, q.y - P[j - 1].y); const f = o.flute ? o.flute(a, q.y) : 1; this.vert(q.x * c * f, q.x * s * f, q.y, q.nx * c, q.nx * s, q.ny, a * (o.rad || .01), l, o.ao0 ? lerp(o.ao0, 1, clamp((q.y - pts[0][1]) / (o.aoH || .008))) : 1, q.w); } }
    for (let i = 0; i < seg; i++) for (let j = 0; j < m - 1; j++) { const a = base + i * m + j, c = a + m; this.quad(a, c, c + 1, a + 1); }
    return this;
  }
  // extrude closed outline (CCW, [[x,y]]) from z=0 to z=d with a rounded front edge b. holes: list of outlines (CW)
  extrude(out, d, b = .0015, o = {}) {
    const rings = [out, ...(o.holes || [])], caps = [];
    for (const R0 of rings) {
      const n = R0.length, nr = []; for (let i = 0; i < n; i++) { const a = R0[(i + n - 1) % n], c = R0[i], e = R0[(i + 1) % n]; let x1 = c[1] - a[1], y1 = a[0] - c[0], x2 = e[1] - c[1], y2 = c[0] - e[0]; const l1 = Math.hypot(x1, y1) || 1, l2 = Math.hypot(x2, y2) || 1; x1 /= l1; y1 /= l1; x2 /= l2; y2 /= l2; const mx = x1 + x2, my = y1 + y2, dd = 1 + x1 * x2 + y1 * y2; nr.push({ m: [mx / dd, my / dd], a: [x1, y1], b: [x2, y2], sharp: x1 * x2 + y1 * y2 < .8 }); }
      const prof = [[0, 0, 0, 0], [0, d - b, 0, 0], [b * .293, d - b * .293, .7071, 1], [b, d, 1, 0]], L = []; let l = 0; const cap = [];
      for (let i = 0; i <= n; i++) { const k = i % n, q = nr[k]; if (i) l += Math.hypot(R0[k][0] - R0[i - 1][0], R0[k][1] - R0[i - 1][1]); for (const s of q.sharp ? [q.a, q.b] : [[(q.a[0] + q.b[0]) / 2, (q.a[1] + q.b[1]) / 2]]) L.push([k, s, l]); if (i < n) cap.push([R0[k][0] - q.m[0] * b, R0[k][1] - q.m[1] * b]); }
      const base = this.p.length / 3; for (const [k, s, l2] of L) for (const [ins, z, up, w] of prof) { const h = Math.sqrt(1 - up * up); this.vert(R0[k][0] - nr[k].m[0] * ins, R0[k][1] - nr[k].m[1] * ins, z, s[0] * h, s[1] * h, up, l2, z, z === 0 ? (o.ao0 ?? .5) : 1, w); }
      for (let i = 0; i < L.length - 1; i++) { if (L[i][0] === L[i + 1][0]) continue; for (let j = 0; j < 3; j++) { const a = base + i * 4 + j; this.quad(a, a + 4, a + 5, a + 1); } } caps.push(cap);
    }
    if (o.cap !== false) { const A = caps[0].map(p => new THREE.Vector2(...p)), H = caps.slice(1).map(c => c.map(p => new THREE.Vector2(...p))), F = THREE.ShapeUtils.triangulateShape(A, H), base = this.p.length / 3, all = [A, ...H].flat(); for (const p of all) this.vert(p.x, p.y, d, 0, 0, 1, p.x, p.y); for (const f of F) this.tri(base + f[0], base + f[1], base + f[2]); }
    return this;
  }
  // implicit surface via surface nets. sdf(x,y,z)->distance; col(x,y,z,n)->{ao,tint} optional
  sdf(fn, mn, mx, h, col) {
    const nx = Math.ceil((mx[0] - mn[0]) / h) + 1, ny = Math.ceil((mx[1] - mn[1]) / h) + 1, nz = Math.ceil((mx[2] - mn[2]) / h) + 1, D = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), I = (i, j, k) => (k * ny + j) * nx + i;
    // coarse skip: evaluate every 4th sample first, refine only near the surface
    for (let k = 0; k < nz; k += 4) for (let j = 0; j < ny; j += 4) for (let i = 0; i < nx; i += 4) { const d = fn(mn[0] + (i + 1.5) * h, mn[1] + (j + 1.5) * h, mn[2] + (k + 1.5) * h), near = Math.abs(d) < h * 5.2; for (let c = k; c < Math.min(nz, k + 4); c++) for (let b = j; b < Math.min(ny, j + 4); b++) for (let a = i; a < Math.min(nx, i + 4); a++) D[I(a, b, c)] = near ? fn(mn[0] + a * h, mn[1] + b * h, mn[2] + c * h) : d; }
    const e = h * .7, G = (x, y, z) => _c.set(fn(x + e, y, z) - fn(x - e, y, z), fn(x, y + e, z) - fn(x, y - e, z), fn(x, y, z + e) - fn(x, y, z - e)).normalize();
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      let mask = 0; const d = []; for (let q = 0; q < 8; q++) { const v = D[I(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))]; d[q] = v; if (v < 0) mask |= 1 << q; } if (mask === 0 || mask === 255) continue;
      let x = 0, y = 0, z = 0, c = 0; for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) { const b = a | bit; if (b === a || (d[a] < 0) === (d[b] < 0)) continue; const t = d[a] / (d[a] - d[b]); x += (a & 1) + (bit === 1 ? t : 0); y += (a >> 1 & 1) + (bit === 2 ? t : 0); z += (a >> 2) + (bit === 4 ? t : 0); c++; }
      x = mn[0] + (i + x / c) * h; y = mn[1] + (j + y / c) * h; z = mn[2] + (k + z / c) * h; const n = G(x, y, z), nx_ = n.x, ny_ = n.y, nz_ = n.z, q = col ? col(x, y, z, n) : null; id[I(i, j, k)] = this.vert(x, y, z, nx_, ny_, nz_, x, z, q?.ao ?? 1, 0, q?.tint ?? 1);
    }
    const E = (a, b, c, d, f) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; f ? this.quad(a, b, c, d) : this.quad(a, d, c, b); };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const s = D[I(i, j, k)] < 0;
      if (s !== D[I(i + 1, j, k)] < 0) E(id[I(i, j - 1, k - 1)], id[I(i, j, k - 1)], id[I(i, j, k)], id[I(i, j - 1, k)], s); if (s !== D[I(i, j + 1, k)] < 0) E(id[I(i - 1, j, k - 1)], id[I(i - 1, j, k)], id[I(i, j, k)], id[I(i, j, k - 1)], s); if (s !== D[I(i, j, k + 1)] < 0) E(id[I(i - 1, j - 1, k)], id[I(i, j - 1, k)], id[I(i, j, k)], id[I(i - 1, j, k)], s); }
    return this;
  }
  get tris() { return this.i.length / 3; }
  build() {
    const g = new THREE.BufferGeometry(), nv = this.p.length / 3, u8 = a => { const r = new Uint8Array(a.length); for (let i = 0; i < r.length; i++) r[i] = clamp(a[i]) * 255 + .5; return r; };
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); const n = new Int16Array(nv * 4); for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) n[i * 4 + k] = this.n[i * 3 + k] * 32767; g.setAttribute('normal', new THREE.BufferAttribute(n, 4, true)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('aC', new THREE.BufferAttribute(u8(this.c), 4, true)); g.setAttribute('aM', new THREE.BufferAttribute(u8(this.m), 4, true));
    if (this.sk) { g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(this.sk), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(u8(this.w), 4, true)); }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.i), 1)); return g;
  }
}
const _im = new THREE.Matrix4();
export function circle(r, seg, sx = 1, sy = 1) { const P = []; for (let i = 0; i <= seg; i++) { const a = -i / seg * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), l = Math.hypot(c * sy, s * sx); P.push({ x: c * r * sx, y: s * r * sy, nx: c * sy / l, ny: s * sx / l, w: 0 }); } return P; }
// round polyline corners; returns points with analytic normals (right-hand side of travel direction is outside)
export function roundPoly(pts, r, closed, arc = 1) {
  const n = pts.length, R = [], N = (a, b) => { const x = b.y - a.y, y = a.x - b.x, l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  const push = (x, y, m, w) => R.push({ x, y, nx: m[0], ny: m[1], w });
  for (let i = 0; i < n; i++) {
    const p = pts[i]; if (!closed && (i === 0 || i === n - 1)) { push(p.x, p.y, i ? N(pts[n - 2], p) : N(p, pts[1]), 0); continue; }
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], n1 = N(a, p), n2 = N(p, b), l1 = Math.hypot(a.x - p.x, a.y - p.y), l2 = Math.hypot(b.x - p.x, b.y - p.y), q = Math.min(p.r ?? r, l1 * .49, l2 * .49), s = [p.x + (a.x - p.x) / l1 * q, p.y + (a.y - p.y) / l1 * q], e = [p.x + (b.x - p.x) / l2 * q, p.y + (b.y - p.y) / l2 * q];
    push(s[0], s[1], n1, 0); for (let k = 1; k <= arc; k++) { const t = k / (arc + 1), x = lerp(lerp(s[0], p.x, t), lerp(p.x, e[0], t), t), y = lerp(lerp(s[1], p.y, t), lerp(p.y, e[1], t), t), mx = lerp(n1[0], n2[0], t), my = lerp(n1[1], n2[1], t), l = Math.hypot(mx, my) || 1; push(x, y, [mx / l, my / l], 1); } push(e[0], e[1], n2, 0);
  }
  if (closed) R.push({ ...R[0] }); return R;
}
// rounded rectangle profile for sweeps, w along side, h along up (clockwise so normals face out)
export const rectProf = (w, h, r = .002, arc = 1) => roundPoly([{ x: -w / 2, y: -h / 2 }, { x: -w / 2, y: h / 2 }, { x: w / 2, y: h / 2 }, { x: w / 2, y: -h / 2 }].reverse(), r, true, arc);
export function curve(pts, n = 32, closed = false) { const c = new THREE.CatmullRomCurve3(pts.map(p => p.isVector3 ? p : V(...p)), closed, 'centripetal'); return c.getSpacedPoints(n); }
export const mirror = pts => pts.map(p => [-p[0], p[1], p[2]]);
export const rrect = (w, h, r, seg = 3) => { const P = []; for (const [cx, cy, a0] of [[w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 1], [-w / 2 + r, -h / 2 + r, 2], [w / 2 - r, -h / 2 + r, 3]]) for (let k = 0; k <= seg; k++) { const a = (a0 + k / seg) * Math.PI / 2; P.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return P; };
// deterministic rng + value noise for modelling
export function rng(s) { return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const H3 = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ h >>> 13, 1103515245); return ((h ^ h >>> 16) >>> 0) / 4294967295; };
export function noise(x, y, z) { const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j), w = s(z - k); return lerp(lerp(lerp(H3(i, j, k), H3(i + 1, j, k), u), lerp(H3(i, j + 1, k), H3(i + 1, j + 1, k), u), v), lerp(lerp(H3(i, j, k + 1), H3(i + 1, j, k + 1), u), lerp(H3(i, j + 1, k + 1), H3(i + 1, j + 1, k + 1), u), v), w) * 2 - 1; }
