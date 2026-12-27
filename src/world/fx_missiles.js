// fx_missiles: AIM-9X and surface-launched missile (models, motor plume, smoke, guidance, fuse, seeker/flare logic) and IR flares.
import * as THREE from 'three';
import { worldMat } from '../core/materials.js';

const G = 9.81, AIM = { life: 40, s0: .32, grow: 1.5, tau: 2.2, spread: .34, dens: 1.15, thin: 1.5, r: .8, g: .81, b: .83, erode0: .34, erode1: .82, erodeT: 3.5, heat0: 2.6, heatT: .55, turb: .55, wind: 1.6, lump: 1.6 };
const SAM = { life: 75, s0: 1.15, grow: 5.2, tau: 3, spread: .75, dens: 1.25, thin: 1.15, r: .84, g: .82, b: .79, erode0: .3, erode1: .82, erodeT: 9, heat0: 3.2, heatT: .9, turb: .6, wind: 1.1, rise: .5, lump: .8 };
const FLR = { head: 5, life: 11, s0: .28, grow: 1.35, tau: 1.6, spread: .32, dens: 1.1, thin: 1.5, r: .86, g: .86, b: .87, erode0: .2, erode1: .85, erodeT: 2.6, heat0: 2.8, heatT: .5, turb: .7, wind: 1.6, lump: 3 };

function missileGeo(len, rad, sam) { // nose at -len/2 (−Z forward), merged lathe + fins
  const pos = [], nor = [], col = [], tri = (a, b, c, k) => { const u = new THREE.Vector3().subVectors(b, a), w = new THREE.Vector3().subVectors(c, a), n = u.cross(w).normalize(); for (const p of [a, b, c]) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(...k); } };
  const prof = sam ? [[0, 0], [.25, .03], [.62, .09], [.9, .16], [1, .24], [1, 1]] : [[0, 0], [.45, .008], [.75, .025], [.95, .05], [1, .09], [1, 1]], N = 14, white = sam ? [.33, .35, .3] : [.5, .51, .52], dark = sam ? [.12, .13, .11] : [.07, .07, .075];
  const at = (i, r, z) => new THREE.Vector3(Math.cos(i / N * 6.2832) * r * rad, Math.sin(i / N * 6.2832) * r * rad, (z - .5) * len);
  for (let j = 0; j < prof.length - 1; j++) for (let i = 0; i < N; i++) { const [r0, z0] = prof[j], [r1, z1] = prof[j + 1], k = j < 2 ? dark : white, s = pos.length; tri(at(i, r0, z0), at(i, r1, z1), at(i + 1, r1, z1), k); if (r0 > 0) tri(at(i, r0, z0), at(i + 1, r1, z1), at(i + 1, r0, z0), k); for (let q = s; q < pos.length; q += 3) { const l = Math.hypot(pos[q], pos[q + 1]); if (l > 1e-5) { const t = Math.atan2(r1 - r0, (z1 - z0) * len / rad), c = Math.cos(t); nor[q] = pos[q] / l * c; nor[q + 1] = pos[q + 1] / l * c; nor[q + 2] = -Math.sin(t); } } }
  for (let i = 0; i < N; i++) tri(at(i, 1, 1), new THREE.Vector3(0, 0, len * .5 - .02), at(i + 1, 1, 1), [.03, .03, .03]);
  const fin = (z0, z1, z2, z3, s, k) => { for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), d = Math.sin(a), P = (r, z) => new THREE.Vector3(c * r, d * r, (z - .5) * len), A = P(rad * .9, z0), B = P(rad + s, z1), C = P(rad + s, z2), E = P(rad * .9, z3); tri(A, B, C, k); tri(A, C, E, k); tri(A, C, B, k); tri(A, E, C, k); } };
  if (sam) { fin(.86, .92, .985, 1, .42, white); fin(.45, .5, .84, .86, .13, dark); } else { fin(.87, .94, .99, .985, .16, white); fin(.24, .275, .3, .3, .1, white); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
}
export const aim9Geometry = () => missileGeo(3.02, .0635, false), samGeometry = () => missileGeo(5.6, .2, true);

export function createMissiles(ctx, core, trails, blast, light, cls) {
  const mat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .15, side: THREE.DoubleSide }), { heat: 'mix(.8,1.7,smoothstep(.6,1.5,vObjP.z))', key: 'fxmsl' });
  const geo = [aim9Geometry(), samGeometry()], list = [], fl = []; let uid = 0, side = 1; const H = (x, z) => ctx.sys.terrain?.heightAt(x, z) ?? 0, rnd = Math.random;
  const mk = sam => { const m = new THREE.Mesh(geo[sam ? 1 : 0], mat); m.visible = false; m.frustumCulled = true; ctx.worldScene.add(m); const pos = new THREE.Vector3(), vel = new THREE.Vector3();
    list.push({ sam, mesh: m, on: false, pos, vel, prev: new THREE.Vector3(), t: 0, target: null, trail: null, conf: 0, decoy: null, lost: false, vmax: 0, burn: 0, launch: new THREE.Vector3(), lastR: 1e9, roll: 0, still: 0, acc: new THREE.Vector3(), aim: new THREE.Vector3(), track: { id: '', kind: 'missile', side: sam ? 'hostile' : 'friend', label: sam ? 'MISSILE' : 'AIM-9X', pos, vel, quat: m.quaternion, heat: 4, alive: false, tti: 0, targetId: null, launchPos: null } }); };
  for (let i = 0; i < 4; i++) mk(false); for (let i = 0; i < 3; i++) mk(true);
  for (let i = 0; i < 24; i++) fl.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), t: 0, life: 4, trail: null, seed: i * 1.7, spit: 0 });
  const q0 = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), los = new THREE.Vector3(), rv = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, -1), own = { id: 'own', pos: ctx.ac.pos, vel: ctx.ac.vel, alive: true };
  let salvo = 0, salvoT = 0;

  function begin(m, pos, vel, dir, target) { m.on = true; m.t = 0; m.conf = 0; m.decoy = null; m.lost = false; m.lastR = 1e9; m.target = target; m.pos.copy(pos); m.prev.copy(pos); m.vel.copy(vel); m.acc.set(0, 0, 0); m.launch.copy(pos); m.mesh.visible = true; m.mesh.quaternion.setFromUnitVectors(Z, dir); m.trail = trails.alloc(m.sam ? cls.sam : cls.aim, m.sam ? SAM : AIM);
    const t = m.track; t.id = (m.sam ? 'sam' : 'aim9-') + ++uid; t.alive = true; t.targetId = target ? target.id : null; t.launchPos = m.launch; t.tti = 99; ctx.tracks.push(t); return t; }
  function finish(m, boom, size) { m.on = false; m.mesh.visible = false; m.track.alive = false; m.track.targetId = null; const i = ctx.tracks.indexOf(m.track); if (i >= 0) ctx.tracks.splice(i, 1); trails.end(m.trail); m.trail = null; if (boom) { blast.explode(m.pos.x, m.pos.y, m.pos.z, size, m.vel.x * .15, m.vel.y * .15, m.vel.z * .15, 5); ctx.emit('explosion', { pos: m.pos.clone(), size }); } }
  const defeated = (m, how) => { if (m.lost) return; m.lost = true; m.still = 0; ctx.emit('missileDefeated', { id: m.track.id, how, pos: m.pos.clone() }); };

  // closest approach of the relative motion inside this step. returns distance, leaves fraction in cpaF
  let cpaF = 0; const cpa = (r0, r1) => { d.subVectors(r1, r0); const l = d.lengthSq(); cpaF = l > 1e-9 ? THREE.MathUtils.clamp(-r0.dot(d) / l, 0, 1) : 0; return d.multiplyScalar(cpaF).add(r0).length(); };

  function step(m, dt) {
    m.t += dt; const t = m.t, tg = m.decoy ? m.decoy.p : m.target?.pos, tv = m.decoy ? m.decoy.v : m.target?.vel, spd = m.vel.length() || 1, dir = a.copy(m.vel).divideScalar(spd), rho = Math.exp(-m.pos.y / 9500); let lim, thrust;
    if (m.sam) { const want = m.vmax * Math.min(1, .05 + (t / 3.6) ** 1.25); m.burnNow = t < m.burn; thrust = m.burnNow ? THREE.MathUtils.clamp((want - spd) * 6, -30, 420) + 2 : -.000045 * spd * spd * rho; lim = (t < 3.4 ? 10 + 24 * THREE.MathUtils.smoothstep(t, .8, 2.4) : 19) * G; }
    else { m.burnNow = t < m.burn; thrust = (m.burnNow ? (t < 2.4 ? 265 : 120) : 0) - .000062 * spd * spd * rho; lim = Math.min(48, 14 + t * 60) * G * Math.min(1, .35 + spd / 700); }
    c.set(0, 0, 0);
    if (tg && !(m.lost && !m.decoy) && (m.sam ? t > .75 : t > .22)) {
      los.subVectors(tg, m.pos); const R = Math.max(1, los.length()); rv.subVectors(tv, m.vel); const Vc = Math.max(50, -los.dot(rv) / R);
      if (m.sam && t < 3.4) { // pitch over toward the predicted intercept
        b.copy(tv).multiplyScalar(R / Math.max(m.vmax, Vc) * .9).add(tg).sub(m.pos); b.y += R * .05; b.normalize(); c.copy(b).addScaledVector(dir, -b.dot(dir)).multiplyScalar(Math.max(spd, 160) * 2.6); }
      else { b.crossVectors(los, rv).divideScalar(R * R); c.crossVectors(b, los.divideScalar(R)).multiplyScalar(4.1 * Vc); // proportional navigation
        const off = Math.acos(THREE.MathUtils.clamp(los.dot(dir), -1, 1)); if (off > .6) { b.copy(los).addScaledVector(dir, -los.dot(dir)).normalize(); c.addScaledVector(b, Math.max(spd, 250) * 2.4 * Math.min(1, off - .4)); } }
      c.addScaledVector(dir, -c.dot(dir)); c.y += G; if (m.sam) { const k = 1 - Math.exp(-dt / .22); m.acc.lerp(c, k); c.copy(m.acc); } const l = c.length(); if (l > lim) c.multiplyScalar(lim / l);
    } else if (m.sam && t <= .75) c.y += G;
    c.y -= G; m.vel.addScaledVector(c, dt).addScaledVector(dir, thrust * dt); m.prev.copy(m.pos); m.pos.addScaledVector(m.vel, dt);
    dir.copy(m.vel).normalize(); q0.setFromUnitVectors(Z, dir); m.mesh.quaternion.slerp(q0, 1 - Math.exp(-dt * 16)); m.mesh.position.copy(m.pos);
    // --- fuse
    const T = m.target; if (T && !m.lost && !m.decoy) {
      los.subVectors(m.pos, T.pos); rv.copy(los).addScaledVector(m.vel, -dt).addScaledVector(T.vel, dt); const R1 = los.length(), dm = cpa(rv, los), rate = (R1 - rv.length()) / dt; m.track.tti = rate < -20 ? R1 / -rate : 99;
      const fuse = m.sam ? 11 : 9; if (dm < fuse && (cpaF < 1 || dm < 3)) { m.pos.copy(T.pos).add(d);
        if (m.sam) { finish(m, true, 11); ctx.emit('playerHit', { id: m.track.id, pos: m.pos.clone(), dist: dm }); }
        else { finish(m, false); T.alive = false; blast.explode(T.pos.x, T.pos.y, T.pos.z, 15, T.vel.x, T.vel.y, T.vel.z, 16); ctx.emit('explosion', { pos: T.pos.clone(), size: 15 }); ctx.emit('splash', { id: T.id }); }
        return false; }
      if (R1 < 900 && rate > 0 && t > 2) { if (m.sam) defeated(m, 'evaded'); else m.lost = true; m.still = 0; }
      if (T !== own && !T.alive) { m.lost = true; m.still = 0; }
    }
    if (m.decoy) { m.track.tti = 99; if (!m.decoy.on || m.pos.distanceTo(m.decoy.p) < 25) { finish(m, true, 8); return false; } }
    if (m.lost) { m.still += dt; if (m.still > 1.6) { finish(m, true, m.sam ? 9 : 5); return false; } }
    const g = Math.max(0, H(m.pos.x, m.pos.z)); if (m.pos.y < g && t > .3) { m.pos.y = g + .5; if (m.sam) defeated(m, 'terrain'); finish(m, true, 9); return false; }
    if (t > (m.sam ? 24 : 20) || (!m.burnNow && spd < 190)) { if (m.sam) defeated(m, 'energy'); finish(m, true, 6); return false; }
    return true;
  }
  function seeker(m, dt) { // flares seduce the seeker; crossing geometry and G make it much easier
    if (!m.sam || m.lost || m.decoy || m.t < 2.2) return; los.subVectors(ctx.ac.pos, m.pos); const R = los.length(); los.divideScalar(R); let w = 0, best = null, bw = 0;
    for (const f of fl) if (f.on && f.t > .1 && f.t < f.life - .4) { b.subVectors(f.p, m.pos); const r = b.length(), ang = Math.acos(THREE.MathUtils.clamp(b.dot(los) / r, -1, 1)); const k = Math.max(0, 1 - ang / .26); if (k > 0) { w += k; if (k >= bw) { bw = k; best = f; } } }
    const beam = 1 - Math.abs(ctx.ac.gammaDir.dot(los)), gl = THREE.MathUtils.clamp((Math.abs(ctx.ac.g) - 2) / 4, 0, 1), near = THREE.MathUtils.clamp(1.5 - R / 7000, .15, 1); m.track.confusion = m.conf = Math.max(0, m.conf + dt * (Math.min(w, 2.6) * near * (.1 + .5 * beam + .38 * gl) - .04));
    if (m.conf >= 1 && best) { defeated(m, 'flare'); m.lost = false; m.decoy = best; m.lost = true; m.still = -4; }
  }
  function draw(m) { // plume and smoke. Called once per frame after stepping.
    const s = m.sam ? 1 : 0, hl = s ? 2.8 : 1.5, dir = a.copy(Z).applyQuaternion(m.mesh.quaternion), x = m.pos.x - dir.x * hl, y = m.pos.y - dir.y * hl, z = m.pos.z - dir.z * hl;
    if (m.burnNow) { const f = .9 + .1 * Math.sin(m.t * 190) + .06 * Math.sin(m.t * 317), L = (s ? 11 : 4.6) * f, r = s ? .36 : .13, I = s ? 70 : 60, bst = s || m.t < 2.4 ? 1 : .6;
      core.tube(x, y, z, r * .75, 0, x - dir.x * L, y - dir.y * L, z - dir.z * L, r * 1.7, 0, -dir.x, -dir.y, -dir.z, -dir.x, -dir.y, -dir.z, 0, 0, 0, I * bst, I * .66 * bst, I * .3 * bst, 4, -1e6, 0, 0, 1);
      core.tube(x, y, z, r * 1.2, 0, x - dir.x * L * 2, y - dir.y * L * 2, z - dir.z * L * 2, r * 3, 0, -dir.x, -dir.y, -dir.z, -dir.x, -dir.y, -dir.z, 0, 0, 0, 9 * bst, 3.6 * bst, .8 * bst, 2.4, -1e6, 0, 0, 1);
      core.glow(x - dir.x * .6, y - dir.y * .6, z - dir.z * .6, s ? 17 : 6.5, .07, 120 * f * bst, 88 * f * bst, 48 * f * bst, 4, Math.max(0, H(x, z)) - 1, 1);
      light(x - dir.x * 2, y - dir.y * 2, z - dir.z * 2, (s ? 16 : 9) * f, (s ? 9 : 5) * f, (s ? 3.4 : 2) * f, s ? 11 : 5); }
    const k = m.burnNow ? 1 : m.sam ? Math.max(0, 1 - (m.t - m.burn) * 2) : Math.max(0, .25 - (m.t - m.burn) * .3); if (k > 0) { const back = s ? 5 : 1.6; trails.emit(m.trail, x - dir.x * back, y - dir.y * back, z - dir.z * back, m.vel.x * .02 - dir.x * 12, m.vel.y * .02 - dir.y * 12, m.vel.z * .02 - dir.z * 12, s ? Math.min(34, 3 + m.t * 7) : 13, s ? 1.25 - .35 * Math.min(1, m.t / 5) : 1, k, 1); } else if (m.trail) { trails.end(m.trail); m.trail = null; }
    if (s && m.t < .9) { const g = Math.max(0, H(m.launch.x, m.launch.z)); for (let i = 0; i < 2; i++) { const an = rnd() * 6.283, sp = 16 + rnd() * 22; blast.puff(m.launch.x, g + 1.4, m.launch.z, Math.cos(an) * sp, 2 + rnd() * 5, Math.sin(an) * sp, 9 + rnd() * 12, 1.3, 5.2 + rnd() * 3, .42, 1.5, .3, .74, .69, .62, 0, 0, .95, g, .9, .6); } }
  }
  function release(sd) { const f = fl.find(e => !e.on) || fl.reduce((p, e) => e.t > p.t ? e : p); if (f.on) trails.end(f.trail); const ac = ctx.ac; f.on = true; f.t = 0; f.life = 3.7 + rnd() * .7; f.p.set(sd * 1.1, -1.7, 8.2).applyQuaternion(ac.quat).add(ac.pos); f.v.set(sd * (17 + rnd() * 9), -19 - rnd() * 8, 6).applyQuaternion(ac.quat).add(ac.vel); f.trail = trails.alloc(cls.flare, FLR); ctx.emit('flare', { pos: f.p.clone() }); }
  const FD = new THREE.Vector3();
  return {
    list, fl, own,
    fireAim9x(o = {}) { let m = null; for (const e of list) if (!e.sam && !e.on) { m = e; break; } if (!m) return null; const ac = ctx.ac, tr = o.targetId != null ? ctx.tracks.find(t => t.id === o.targetId && t.alive) : null, q = o.quat || ac.quat; side = -side;
      const p = o.pos ? b.copy(o.pos) : b.set(side * 4.3, -1.25, 6.4).applyQuaternion(ac.quat).add(ac.pos); FD.copy(Z).applyQuaternion(q); m.burn = 4.8; const vv = c.copy(o.vel || ac.vel).addScaledVector(FD, 14); begin(m, p, vv, FD, tr); m.mesh.quaternion.copy(q); ctx.emit('aim9Fire', { id: m.track.id, targetId: m.track.targetId, pos: m.pos.clone() }); return m.track.id; },
    launchThreat(o = {}) { let m = null; for (const e of list) if (e.sam && !e.on) { m = e; break; } if (!m) return null; const L = ctx.sys.entities?.launchPoint, x = o.pos ? o.pos.x : L ? L.x : -7000, z = o.pos ? o.pos.z : L ? L.z : -3000, g = Math.max(0, H(x, z)), y = o.pos ? Math.max(o.pos.y, g + 3) : L ? L.y : g + 4; b.set(x, y, z);
      const ac = ctx.ac; let Tf = 10, R = 0; for (let i = 0; i < 4; i++) { R = Math.hypot(ac.pos.x + ac.vel.x * Tf - x, ac.pos.y + ac.vel.y * Tf - y, ac.pos.z + ac.vel.z * Tf - z); Tf = THREE.MathUtils.clamp(R / 800, 8.8, 12); } m.vmax = THREE.MathUtils.clamp(R * 1.06 / (Tf - 1.95), 330, 1350); m.burn = Tf * .82;
      FD.set(ac.pos.x - x, 0, ac.pos.z - z).normalize().multiplyScalar(.16); FD.y = 1; FD.normalize(); begin(m, b, c.copy(FD).multiplyScalar(26), FD, own); m.track.targetId = 'own'; blast.dust(x, g, z, 7); ctx.emit('missileLaunch', { id: m.track.id, pos: m.launch.clone(), dir: FD.clone() }); return m.track.id; },
    flares() { salvo += 4; salvoT = 0; },
    clear() { for (const m of list) if (m.on) finish(m, false); for (const f of fl) { f.on = false; f.trail = null; } salvo = 0; },
    update(dt) {
      if (dt > 0) { salvoT -= dt; if (salvo > 0 && salvoT <= 0) { release(-1); release(1); salvo -= 2; salvoT = .16; } }
      for (const f of fl) if (f.on) { f.t += dt; const L = f.v.length(), kd = 1 - Math.exp(-dt * (.35 + .0042 * L)); f.v.x += (ctx.env.wind.x - f.v.x) * kd; f.v.y += -f.v.y * kd - 9.8 * dt; f.v.z += (ctx.env.wind.z - f.v.z) * kd; f.p.addScaledVector(f.v, dt); const g = Math.max(0, H(f.p.x, f.p.z));
        if (f.t > f.life || f.p.y < g) { f.on = false; trails.end(f.trail); f.trail = null; continue; }
        const k = Math.min(1, f.t * 14) * Math.min(1, (f.life - f.t) * 1.6), fk = k * (.82 + .12 * Math.sin(f.t * 71 + f.seed) + .1 * Math.sin(f.t * 133 + f.seed * 3)), { x, y, z } = f.p;
        core.glow(x, y, z, 7.5, .055, 330 * fk, 265 * fk, 190 * fk, 4 * k, g - 2, 1); core.glow(x, y, z, 2.2, .3, 26 * fk, 15 * fk, 6.5 * fk, 3.5 * k, g - 2, .4);
        light(x, y, z, 26 * fk, 21 * fk, 15 * fk, 7); trails.emit(f.trail, x, y, z, f.v.x * .12, f.v.y * .12, f.v.z * .12, Math.max(1.6, L * .035), .8 + .4 * k, k, 1);
        f.spit += dt * 70 * k; while (f.spit > 1) { f.spit--; const s = 9; blast.spark(x, y, z, f.v.x * .75 + (rnd() - .5) * s * 2, f.v.y * .75 + (rnd() - .5) * s * 2, f.v.z * .75 + (rnd() - .5) * s * 2, .25 + rnd() * .55, .025, 90, 62, 30, 1.6); } }
      for (const m of list) if (m.on) { seeker(m, dt); const n = Math.max(1, Math.ceil(dt * 120)); let ok = true; for (let i = 0; i < n && ok; i++) ok = step(m, dt / n); if (ok) draw(m); }
    },
  };
}
