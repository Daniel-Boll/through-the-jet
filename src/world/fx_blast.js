// fx_blast: particle pool (smoke/fire puffs, sparks), explosions, tumbling debris with smoke trails, water columns, dust.
import * as THREE from 'three';
import { worldMat } from '../core/materials.js';

const S = 24; // x y z | vx vy vz | birth life | s0 s1 dens drag | acc r g b | fireI cool type seed | occ ground heat erode
export const TRAIL_DEBRIS = { life: 7, s0: .35, grow: 1.6, tau: 1.6, spread: .35, dens: 1.5, thin: 1.7, r: .2, g: .19, b: .18, erode0: .25, erode1: .85, erodeT: 1.5, heat0: 2.2, heatT: .7, turb: .5, lump: 3 };

export function createBlast(ctx, core, trails, light, MAXP, debrisClass) {
  const Q = new Float32Array(MAXP * S); let np = 0; const rnd = Math.random, H = (x, z) => ctx.sys.terrain?.heightAt(x, z) ?? 0;
  const v = new THREE.Vector3(), sunRel = ctx.U.uKeyDir.value;
  // o: particle slot. Full pool: overwrite a random old slot instead of dropping the new one.
  const slot = () => (np < MAXP ? np++ : (rnd() * MAXP) | 0) * S;
  function puff(x, y, z, vx, vy, vz, life, s0, s1, dens, drag, acc, r, g, b, fireI, cool, occ, ground, heat, erode) {
    const o = slot(); Q[o] = x; Q[o + 1] = y; Q[o + 2] = z; Q[o + 3] = vx; Q[o + 4] = vy; Q[o + 5] = vz; Q[o + 6] = core.time; Q[o + 7] = life; Q[o + 8] = s0; Q[o + 9] = s1; Q[o + 10] = dens; Q[o + 11] = drag; Q[o + 12] = acc; Q[o + 13] = r; Q[o + 14] = g; Q[o + 15] = b;
    Q[o + 16] = fireI; Q[o + 17] = cool; Q[o + 18] = 0; Q[o + 19] = rnd() * 40; Q[o + 20] = occ; Q[o + 21] = ground; Q[o + 22] = heat; Q[o + 23] = erode;
  }
  function spark(x, y, z, vx, vy, vz, life, w, r, g, b, drag, grav = -9.8) { const o = slot(); Q[o] = x; Q[o + 1] = y; Q[o + 2] = z; Q[o + 3] = vx; Q[o + 4] = vy; Q[o + 5] = vz; Q[o + 6] = core.time; Q[o + 7] = life; Q[o + 8] = w; Q[o + 11] = drag; Q[o + 12] = grav; Q[o + 13] = r; Q[o + 14] = g; Q[o + 15] = b; Q[o + 18] = 1; Q[o + 21] = -1e6; }
  // --- debris chunks
  const ND = 44, D = []; const cg = new THREE.BufferGeometry(); { const p = [0, .5, -1, .9, -.1, -.4, -.8, -.25, -.5, .55, .12, .9, -.6, .18, .7, .1, -.3, .1], ix = [0, 2, 1, 0, 1, 3, 0, 3, 4, 0, 4, 2, 5, 1, 2, 5, 3, 1, 5, 4, 3, 5, 2, 4], q = []; for (const i of ix) q.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); cg.setAttribute('position', new THREE.Float32BufferAttribute(q, 3)); cg.computeVertexNormals(); }
  const dm = new THREE.InstancedMesh(cg, worldMat(ctx, new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: .8, metalness: .4, side: THREE.DoubleSide }), { heat: 1.6, key: 'fxdebris' }), ND); dm.frustumCulled = false; dm.count = 0; ctx.worldScene.add(dm);
  for (let i = 0; i < ND; i++) D.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), ax: new THREE.Vector3(), a: 0, w: 0, size: 1, t: 0, life: 1, burn: 0, trail: null });
  const blasts = []; for (let i = 0; i < 8; i++) blasts.push({ on: false, x: 0, y: 0, z: 0, t: 0, R: 1, water: false, vx: 0, vy: 0, vz: 0 });
  const M = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3();
  function debris(x, y, z, vx, vy, vz, size, burn) { const d = D.find(e => !e.on); if (!d) return; d.on = true; d.p.set(x, y, z); d.v.set(vx, vy, vz); d.ax.set(rnd() - .5, rnd() - .5, rnd() - .5).normalize(); d.a = rnd() * 6; d.w = 4 + rnd() * 14; d.size = size; d.t = 0; d.life = 5 + rnd() * 5; d.burn = burn; d.trail = burn > 0 ? trails.alloc(debrisClass, TRAIL_DEBRIS) : null; }

  // R = fireball radius in metres; (vx,vy,vz) = velocity inherited by fire and debris
  function explode(x, y, z, R, vx = 0, vy = 0, vz = 0, nDebris = 10) {
    const g = H(x, z), sea = g <= .5, gy = Math.max(0, g), agl = y - gy, low = agl < R * 1.4, b = blasts.find(e => !e.on) || blasts[0]; b.on = true; b.x = x; b.y = y; b.z = z; b.t = 0; b.R = R; b.vx = vx; b.vy = vy; b.vz = vz;
    const wreckKeep = .22; vx *= wreckKeep; vy *= wreckKeep; vz *= wreckKeep;
    const N = Math.round(20 + Math.min(16, R * .5));
    for (let i = 0; i < N; i++) { // fire that turns into lingering smoke; two lobes give an irregular silhouette
      const u = rnd() * 2 - 1, a = rnd() * 6.283, c = Math.sqrt(1 - u * u); let nx = c * Math.cos(a), ny = u, nz = c * Math.sin(a); if (low && ny < 0) ny *= -.6; const r = Math.cbrt(rnd()) * (i < N * .35 ? .55 : 1), sp = R * (2.2 + 2.6 * rnd()) * r, occ = Math.min(1, Math.max(.3, .68 + .5 * (nx * sunRel.x + ny * sunRel.y + nz * sunRel.z) * r)), hot = i < N * .72, k = .75 + rnd() * .6;
      puff(x + nx * R * .22 * r, Math.max(gy + .3, y + ny * R * .22 * r), z + nz * R * .22 * r, vx + nx * sp, vy + ny * sp + R * .35, vz + nz * sp, hot ? 9 + rnd() * 9 : 14 + rnd() * 12, R * .17 * k, R * (.42 + .3 * rnd()) * k, 14 / R, 2.6, .55 + rnd() * .5, .17, .16, .15, hot ? 12 : 7, hot ? .5 + rnd() * .55 : .28, occ, gy, .62, .55 + rnd() * .3);
    }
    for (let i = 0; i < 46; i++) { const u = rnd() * 2 - 1, a = rnd() * 6.283, c = Math.sqrt(1 - u * u), sp = R * (4 + 13 * rnd() * rnd()), k = 26 + rnd() * 40; spark(x, y, z, vx + c * Math.cos(a) * sp, vy + Math.abs(u) * (low ? sp : u * sp) + R * .4, vz + c * Math.sin(a) * sp, .5 + rnd() * 1.5, .05 + R * .003, k, k * .46, k * .1, 1.1); }
    for (let i = 0; i < nDebris; i++) { const a = rnd() * 6.283, u = rnd() * 1.6 - .5, c = Math.sqrt(Math.max(0, 1 - u * u)), sp = R * (1.6 + 3 * rnd()); debris(x, y, z, vx * 3.4 + c * Math.cos(a) * sp, vy * 3 + u * sp + 6, vz * 3.4 + c * Math.sin(a) * sp, .25 + rnd() * rnd() * 1.1, rnd() < .75 ? 1.4 + rnd() * 2.4 : 0); }
    if (low && sea) splash(x, z, R * .7); else if (low) dust(x, gy, z, R);
  }
  // water column with ring spray
  function splash(x, z, R) { for (let i = 0; i < 10; i++) puff(x + (rnd() - .5) * R * .3, 0, z + (rnd() - .5) * R * .3, (rnd() - .5) * R * .5, R * (1.2 + 2.6 * rnd()), (rnd() - .5) * R * .5, 3.2 + rnd() * 2, R * .13, R * .42, 9 / R, .55, -9.8, .82, .86, .88, 0, 0, 1, 0, .38, .75);
    for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283 + rnd() * .3, sp = R * (1.1 + rnd() * .8); puff(x + Math.cos(a) * R * .3, .5, z + Math.sin(a) * R * .3, Math.cos(a) * sp, R * .5 * rnd() + 2, Math.sin(a) * sp, 2.6 + rnd() * 2, R * .14, R * .4, 4 / R, 1.3, -5, .8, .84, .87, 0, 0, 1, 0, .38, .8); } }
  function dust(x, y, z, R) { for (let i = 0; i < 18; i++) { const a = i / 18 * 6.283 + rnd() * .3, sp = R * (1.6 + rnd() * 1.6); puff(x + Math.cos(a) * R * .3, y + R * .1, z + Math.sin(a) * R * .3, Math.cos(a) * sp, R * .25 * rnd(), Math.sin(a) * sp, 9 + rnd() * 9, R * .2, R * .62, 3.2 / R, 1.9, .25, .42, .36, .28, 0, 0, .9, y, .56, .7); } }

  return {
    puff, spark, explode, splash, dust, debris,
    clear() { np = 0; for (const d of D) d.on = false; for (const b of blasts) b.on = false; dm.count = 0; },
    update(dt) {
      const now = core.time, wx = ctx.env.wind.x, wz = ctx.env.wind.z;
      for (let i = 0; i < np; i++) { let o = i * S; const age = now - Q[o + 6], life = Q[o + 7];
        if (age >= life) { np--; if (i < np) { const e = np * S; for (let k = 0; k < S; k++) Q[o + k] = Q[e + k]; } i--; continue; }
        const dr = Math.exp(-Q[o + 11] * dt), f = age / life;
        if (Q[o + 18] === 0) { // puffs relax to the wind, hot ones rise
          Q[o + 3] = wx + (Q[o + 3] - wx) * dr; Q[o + 4] = Q[o + 4] * dr + Q[o + 12] * dt * (Q[o + 12] > 0 ? 4 * Math.exp(-age * .22) : 1); Q[o + 5] = wz + (Q[o + 5] - wz) * dr; Q[o] += Q[o + 3] * dt; Q[o + 1] += Q[o + 4] * dt; Q[o + 2] += Q[o + 5] * dt;
          const s0 = Q[o + 8], sg = s0 + (Q[o + 9] - s0) * (1 - Math.exp(-age * (Q[o + 11] > 2 ? 1.6 : 1.1))) + age * Q[o + 9] * .035, q = 1 - f, dn = Q[o + 10] * Math.pow(s0 / sg, 1.15) * q * Math.sqrt(q) * Math.min(1, age * 22 + .15), fi = Q[o + 16], T = fi ? Math.exp(-age / Q[o + 17]) : 0, dk = fi ? Math.min(1, age * .16) : 0, c = 1 + dk * 1.1;
          core.puff(Q[o], Q[o + 1], Q[o + 2], sg, dn, Q[o + 13] * c, Q[o + 14] * c, Q[o + 15] * c, T > .03 ? fi : 0, T, Q[o + 22] + (fi ? 1.6 * Math.exp(-age / 2.2) : 0), Q[o + 21], Q[o + 20], Math.min(1, Q[o + 23] + f * .35), Q[o + 19], Q[o + 19] + age * .12);
        } else { Q[o + 3] *= dr; Q[o + 4] = Q[o + 4] * dr + Q[o + 12] * dt; Q[o + 5] *= dr; const x = Q[o], y = Q[o + 1], z = Q[o + 2]; Q[o] += Q[o + 3] * dt; Q[o + 1] += Q[o + 4] * dt; Q[o + 2] += Q[o + 5] * dt; const L = Math.hypot(Q[o + 3], Q[o + 4], Q[o + 5]) || 1, tl = Math.min(.05, age) / 1, e = (1 - f) * (1 - f) * (.75 + .25 * Math.sin(age * 90 + i)), nx = Q[o + 3] / L, ny = Q[o + 4] / L, nz = Q[o + 5] / L;
          core.tube(Q[o] - Q[o + 3] * tl - nx * .1, Q[o + 1] - Q[o + 4] * tl - ny * .1, Q[o + 2] - Q[o + 5] * tl - nz * .1, Q[o + 8] * .4, 0, Q[o], Q[o + 1], Q[o + 2], Q[o + 8], 0, nx, ny, nz, nx, ny, nz, 0, 0, 0, Q[o + 13] * e, Q[o + 14] * e * (1 - f * .5), Q[o + 15] * e * (1 - f), 3, -1e6, 0, 0); }
      }
      for (const b of blasts) if (b.on) { b.t += dt; const t = b.t, R = b.R; if (t > 1.6) { b.on = false; continue; } const x = b.x + b.vx * .2 * t, y = b.y + b.vy * .2 * t + t * R * .3, z = b.z + b.vz * .2 * t, gd = -1e6;
        const fl = Math.exp(-t * 26); if (fl > .01) core.glow(x, y, z, R * 5.5, .16, 260 * fl, 215 * fl, 150 * fl, 4 * Math.sqrt(fl), gd, 1);
        const gl = Math.exp(-t * 3.4) * Math.min(1, t * 30); core.glow(x, y, z, R * 5, .3, 3.2 * gl, 1.25 * gl, .34 * gl, 1.2 * gl, gd, 0);
        const sr = R * .5 + t * 330; if (t < .3) core.shell(x, y, z, sr, .025 + .03 * t, .2 * (1 - t / .3) ** 1.5);
        light(x, y, z, 15 * gl + 300 * fl, 5.2 * gl + 260 * fl, 1.2 * gl + 200 * fl, R * 1.6); }
      const nk = 1 - .94 * ctx.U.uNight.value; let n = 0; for (const d of D) if (d.on) { d.t += dt; const L = d.v.length(); d.v.multiplyScalar(Math.max(0, 1 - (.05 + .0016 * L / Math.max(.3, d.size)) * dt)); d.v.y -= 9.8 * dt; d.p.addScaledVector(d.v, dt); d.a += d.w * dt; const g = H(d.p.x, d.p.z);
        if (d.t > d.life || d.p.y < Math.max(0, g)) { d.on = false; trails.end(d.trail); if (d.p.y < Math.max(0, g) + 1) { if (g <= .5) splash(d.p.x, d.p.z, 3 + d.size * 3); else for (let i = 0; i < 3; i++) puff(d.p.x, g + .4, d.p.z, (rnd() - .5) * 6, 3 + rnd() * 3, (rnd() - .5) * 6, 3 + rnd() * 2, .5, 2.2, .8, 1.6, .2, .4, .35, .28, 0, 0, 1, g, .55, .7); } continue; }
        if (d.burn > 0) { const k = Math.max(0, 1 - d.t / d.burn); if (k > 0) { const f = k * (.7 + .3 * Math.sin(d.t * 47 + d.a)); v.copy(ctx.worldCamera.position).sub(d.p).setLength(1.1 * d.size).add(d.p); core.glow(v.x, v.y, v.z, 1.6 + 2.2 * d.size, .26, 24 * f * nk, 9.5 * f * nk, 2.2 * f * nk, 3 * f, -1e6, .7); trails.emit(d.trail, d.p.x, d.p.y, d.p.z, d.v.x * .15, d.v.y * .15, d.v.z * .15, Math.max(2.5, L * .06), .5 + d.size * .7, k * .8 + .2, 1); } else if (d.trail) { trails.end(d.trail); d.trail = null; } }
        qq.setFromAxisAngle(d.ax, d.a); dm.setMatrixAt(n++, M.compose(d.p, qq, sc.setScalar(d.size * .8))); }
      dm.count = n; dm.visible = n > 0; if (n) dm.instanceMatrix.needsUpdate = true;
    },
    get count() { return np; },
  };
}
