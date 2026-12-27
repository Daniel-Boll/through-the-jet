// Owner: terrain. Contract: create(ctx)-> {update(dt), heightAt(x,z)->m (<=0 = sea), normalAt(x,z,out), bake():Promise}. Draws land AND ocean (sea level y=0, infinite to horizon).
// Extras: groundAt(x,z) (>=0, water surface included), debug(mode) 0 off, 1 heat, 2 masks, 3 light, 4 land use. ctx.U.uTL/uTH expose the baked sun shadow and height textures.
import * as THREE from 'three';
import { SIZE, createBaker } from './terrain_bake.js';
import { bakeDetail, createWaves } from './terrain_detail.js';
import { TERRAIN_VERT, TERRAIN_FRAG } from './terrain_shade.js';
import { createTrees, TREE_TILE } from './terrain_trees.js';
import { createTown } from './terrain_town.js';
export const WORLD_SIZE = SIZE; // heightfield covers [-48000,48000]^2, sea beyond
const GRID = 32, LEAF = 375, LEVELS = 12, ROOT = LEAF * 2048, MAXN = 900; // ROOT = 768 km

export function create(ctx) {
  const U = ctx.U, baker = createBaker(ctx), detail = { rt: null };
  let hd = null, hn = 0, waves = null, trees = null, town = null;
  // ---- CPU height: same B-spline as the vertex shader
  const HB = 400, HS = 1 / 20;
  const tex = (x, y) => hd[(y < 0 ? 0 : y >= hn ? hn - 1 : y) * hn + (x < 0 ? 0 : x >= hn ? hn - 1 : x)];
  function heightAt(x, z) {
    if (!hd || Math.abs(x) >= SIZE / 2 || Math.abs(z) >= SIZE / 2) return -200;
    const px = (x / SIZE + .5) * hn - .5, pz = (z / SIZE + .5) * hn - .5, ix = Math.floor(px), iz = Math.floor(pz), f = px - ix, g = pz - iz;
    const f2 = f * f, f3 = f2 * f, g2 = g * g, g3 = g2 * g, a0 = 1 - 3 * f + 3 * f2 - f3, a1 = 4 - 6 * f2 + 3 * f3, a2 = 1 + 3 * f + 3 * f2 - 3 * f3, a3 = f3, b0 = 1 - 3 * g + 3 * g2 - g3, b1 = 4 - 6 * g2 + 3 * g3, b2 = 1 + 3 * g + 3 * g2 - 3 * g3, b3 = g3;
    const r0 = a0 * tex(ix - 1, iz - 1) + a1 * tex(ix, iz - 1) + a2 * tex(ix + 1, iz - 1) + a3 * tex(ix + 2, iz - 1), r1 = a0 * tex(ix - 1, iz) + a1 * tex(ix, iz) + a2 * tex(ix + 1, iz) + a3 * tex(ix + 2, iz);
    const r2 = a0 * tex(ix - 1, iz + 1) + a1 * tex(ix, iz + 1) + a2 * tex(ix + 1, iz + 1) + a3 * tex(ix + 2, iz + 1), r3 = a0 * tex(ix - 1, iz + 2) + a1 * tex(ix, iz + 2) + a2 * tex(ix + 1, iz + 2) + a3 * tex(ix + 2, iz + 2);
    return (b0 * r0 + b1 * r1 + b2 * r2 + b3 * r3) / 36 * HS - HB;
  }
  const normalAt = (x, z, out) => { const e = 12; if (heightAt(x, z) <= 0) return out.set(0, 1, 0); return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize(); };
  // ---- shared uniforms
  Object.assign(U, { uTH: { value: null }, uTL: { value: null }, uTN: { value: null }, uTM: { value: null }, uTD: { value: null } });
  const dummy = new THREE.DataTexture(new Uint8Array(4), 1, 1); dummy.needsUpdate = true;
  const u = { ...U, uTTown: { value: dummy }, uTTownR: { value: new THREE.Vector4(1e7, 1e7, 1, 0) }, uW0: { value: null }, uW1: { value: null }, uW2: { value: null }, uShip: { value: new THREE.Vector4() }, uWind: { value: ctx.env.wind }, uMss: { value: .044 }, uTDbg: { value: 0 }, uTreeR: { value: 1 } };
  // ---- CDLOD grid
  const g = new THREE.InstancedBufferGeometry(), v = [], ix = [];
  for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) v.push(i, j, 0);
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) { const a = j * (GRID + 1) + i, b = a + 1, c = a + GRID + 1, d = c + 1; ix.push(a, d, b, a, c, d); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix);
  const nodes = new Float32Array(MAXN * 4), aN = new THREE.InstancedBufferAttribute(nodes, 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aN', aN); g.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: u, vertexShader: 'precision highp float;precision highp sampler2D;\n' + TERRAIN_VERT, fragmentShader: TERRAIN_FRAG });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 10; ctx.worldScene.add(mesh);
  // min/max pyramid for LOD bounds: level 0 = 256^2 leaves
  const mn = [], mx = [];
  function buildBounds() {
    let n = SIZE / LEAF, s = hn / n, a = new Float32Array(n * n), b = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let lo = 65535, hi = 0; for (let y = Math.max(0, j * s - 2); y < Math.min(hn, (j + 1) * s + 2); y++) for (let x = Math.max(0, i * s - 2); x < Math.min(hn, (i + 1) * s + 2); x++) { const h = hd[y * hn + x]; if (h < lo) lo = h; if (h > hi) hi = h; } a[j * n + i] = Math.max(0, lo * HS - HB); b[j * n + i] = Math.max(0, hi * HS - HB) + 1; }
    mn.push(a); mx.push(b);
    while (n > 1) { const m = n >> 1, c = new Float32Array(m * m), d = new Float32Array(m * m); for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const k = 2 * j * n + 2 * i; c[j * m + i] = Math.min(a[k], a[k + 1], a[k + n], a[k + n + 1]); d[j * m + i] = Math.max(b[k], b[k + 1], b[k + n], b[k + n + 1]); } mn.push(c); mx.push(d); a = c; b = d; n = m; }
  }
  const pl = new Float32Array(24), range = new Float32Array(LEVELS); let cx = 0, cy = 0, cz = 0, cnt = 0, lo = 0, hi = 0;
  function bounds(l, x, z, s) { lo = 0; hi = 0; if (x >= SIZE / 2 || z >= SIZE / 2 || x + s <= -SIZE / 2 || z + s <= -SIZE / 2) return; if (s > SIZE || !mx.length) { hi = 2600; return; } const n = (SIZE / s) | 0, i = Math.round((x + SIZE / 2) / s), j = Math.round((z + SIZE / 2) / s); lo = mn[l][j * n + i]; hi = mx[l][j * n + i]; }
  function select(l, x, z, s) {
    if (s > SIZE && x < 0 && z < 0 && x + s > 0 && z + s > 0) { /* root always splits */ } else {
      bounds(l, x, z, s); const x0 = x - cx, z0 = z - cz, y0 = lo - cy, x1 = x0 + s, z1 = z0 + s, y1 = hi - cy;
      const mxd = Math.max(Math.abs(x0), Math.abs(x1)), mzd = Math.max(Math.abs(z0), Math.abs(z1)), far = Math.hypot(mxd, mzd), dr = far > 40000 ? (far - 40000) ** 2 / 12742000 : 0;
      for (let p = 0; p < 24; p += 4) if (pl[p] * (pl[p] > 0 ? x1 : x0) + pl[p + 1] * (pl[p + 1] > 0 ? y1 : y0 - dr) + pl[p + 2] * (pl[p + 2] > 0 ? z1 : z0) + pl[p + 3] < 0) return;
      const dx = Math.max(x0, 0, -x1), dy = Math.max(y0, 0, -y1), dz = Math.max(z0, 0, -z1);
      if (l === 0 || dx * dx + dy * dy + dz * dz > range[l - 1] * range[l - 1]) { if (cnt < MAXN) { const o = cnt++ * 4; nodes[o] = x; nodes[o + 1] = z; nodes[o + 2] = s; nodes[o + 3] = range[l]; } return; }
    }
    const h = s / 2; const nx = cx > x + h, nz = cz > z + h; // near children first for early depth rejection
    const ax = nx ? x + h : x, bx = nx ? x : x + h, az = nz ? z + h : z, bz = nz ? z : z + h; select(l - 1, ax, az, h); select(l - 1, bx, az, h); select(l - 1, ax, bz, h); select(l - 1, bx, bz, h);
  }
  // ---- key light shadow / thermal load, re-baked in stripes when the light moves
  const bk = new THREE.Vector3(), bs = new THREE.Vector3(), axis = new THREE.Vector3(0, Math.sin(66 * Math.PI / 180), -Math.cos(66 * Math.PI / 180)); let front = 0, stripe = -1, stripes = 16, first = true;
  const HRS = [.25, 1.8, 3.8, 7], HW = [.5, .3, .2, .16];
  function light() {
    const lu = baker.lm.uniforms;
    if (stripe < 0) { const a = Math.min(bk.dot(U.uKeyDir.value), bs.dot(U.uSunDir.value)); if (!first && a > .999994) return;
      stripes = a < .9986 ? 8 : 20; bk.copy(U.uKeyDir.value); bs.copy(U.uSunDir.value); lu.uKey.value.copy(bk); for (let i = 0; i < 4; i++) { const d = lu.uHist.value[i].copy(bs).applyAxisAngle(axis, HRS[i] * Math.PI / 12); lu.uHW.value.setComponent(i, d.y > .01 ? HW[i] * Math.min(1, .35 + d.y * 1.6) : 0); } stripe = 0; }
    do { baker.lightStripe(1 - front, stripe, stripes); stripe++; } while (first && stripe < stripes);
    if (stripe >= stripes) { front = 1 - front; U.uTL.value = baker.L[front].texture; stripe = -1; first = false; town.shadows(); }
  }
  const self = {
    heightAt, normalAt, groundAt: (x, z) => Math.max(0, heightAt(x, z)), debug(m) { u.uTDbg.value = m; }, stats: { nodes: 0 }, baker, u,
    async bake() {
      const P = (f, t) => ctx.sys.ui?.progress?.(.2 + .4 * f, t || 'Shaping the terrain'), t0 = performance.now(), T = {}, mark = n => { T[n] = Math.round(performance.now() - t0); };
      detail.rt = bakeDetail(ctx); U.uTD.value = detail.rt.texture; await baker.sync(); mark('detail');
      waves = createWaves(ctx); u.uW0.value = waves.rt.textures[0]; u.uW1.value = waves.rt.textures[1]; u.uW2.value = waves.rt.textures[2]; u.uMss.value = waves.mss;
      await baker.shape(P); mark('shape');
      const h = await baker.readback(); hd = h.data; hn = h.n; mark('readback'); buildBounds(); mark('bounds');
      const w = await baker.wetMap(), wet = (x, z) => { const i = Math.floor((x / SIZE + .5) * w.n), j = Math.floor((z / SIZE + .5) * w.n); return i >= 0 && j >= 0 && i < w.n && j < w.n && w.data[j * w.n + i] > 127; };
      town = createTown(ctx, u, heightAt, wet); self.town = town; Object.assign(self.stats, town.stats); mark('town'); await baker.sync();
      await baker.masks(town.road); mark('masks');
      const ti = await baker.tileInfo(TREE_TILE); ti.data.h = new Float32Array(ti.n * ti.n); for (let j = 0; j < ti.n; j++) for (let i = 0; i < ti.n; i++) { const k = j * ti.n + i; if (ti.data[k] < 70) continue; const x = (i - ti.off + .5) * TREE_TILE, z = (j - ti.off + .5) * TREE_TILE; ti.data.h[k] = tex(Math.floor((x / SIZE + .5) * hn), Math.floor((z / SIZE + .5) * hn)) * HS - HB; }
      trees = createTrees(ctx, u, ti.data, ti.n); mark('trees');
      U.uTH.value = baker.H.texture; U.uTN.value = baker.N.texture; U.uTM.value = baker.M.texture; U.uTL.value = baker.L[0].texture; self.stats.bake = T; P(1);
    },
    update() {
      if (!hd) return;
      light(); waves.update(ctx.time);
      const c = U.uCamPos.value, m = U.uViewProj.value.elements; cx = c.x; cy = c.y; cz = c.z;
      for (let i = 0; i < 3; i++) for (let s = 0; s < 2; s++) { const o = (i * 2 + s) * 4, k = s ? -1 : 1; for (let j = 0; j < 4; j++) pl[o + j] = m[3 + j * 4] + k * m[i + j * 4]; const l = 1 / Math.hypot(pl[o], pl[o + 1], pl[o + 2]); for (let j = 0; j < 4; j++) pl[o + j] *= l; }
      const k = 3.6 * ctx.q.terrainDetail; for (let i = 0; i < LEVELS; i++) range[i] = LEAF * Math.pow(2, i) * Math.max(3.55, k); range[LEVELS - 1] = 1e9;
      cnt = 0; select(LEVELS - 1, -ROOT / 2, -ROOT / 2, ROOT); g.instanceCount = cnt; aN.clearUpdateRanges(); aN.addUpdateRange(0, cnt * 4); aN.needsUpdate = true; self.stats.nodes = cnt;
      trees.update(cx, cy, cz, pl, Math.min(1.15, ctx.q.terrainDetail)); town.update(cx, cy, cz); self.stats.trees = trees.count;
      let sh = null; for (let i = 0; i < ctx.tracks.length; i++) if (ctx.tracks[i].kind === 'carrier') sh = ctx.tracks[i];
      if (sh) u.uShip.value.set(sh.pos.x, sh.pos.z, sh.vel.x, sh.vel.z); else u.uShip.value.set(0, 0, 0, 0);
    },
  };
  return self;
}
