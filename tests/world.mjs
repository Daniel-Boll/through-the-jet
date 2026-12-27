// Whole sim without a GPU: real input/flight/camera/director/weapons, fake drones and missiles.
const L = {}; globalThis.fireEvent = (t, e = {}) => (L[t] || []).forEach(f => f({ preventDefault() {}, target: {}, ...e }));
const el = () => ({ addEventListener(t, f) { (L['c:' + t] ||= []).push(f); }, focus() {}, requestPointerLock() { return Promise.resolve(); } });
globalThis.addEventListener = (t, f) => (L[t] ||= []).push(f); globalThis.document = { hidden: false, addEventListener: (t, f) => (L['d:' + t] ||= []).push(f), pointerLockElement: null, exitPointerLock() {} };
export const docEvent = (t, e = {}) => (L['d:' + t] || []).forEach(f => f(e)); export const canvasEvent = (t, e = {}) => (L['c:' + t] || []).forEach(f => f({ preventDefault() {}, ...e }));
const { createCtx } = await import('../src/core/ctx.js'); const THREE = await import('three'); const { stubH } = await import('./mock.mjs');
const M = await Promise.all(['flight', 'input', 'camera', 'director'].map(n => import(`../src/sim/${n}.js`)));
import fs from 'fs'; const LJ = JSON.parse(fs.readFileSync(new URL('./land.json', import.meta.url)));
export const realH = (x, z) => { const u = (x + 24000) / 200, w = (z + 24000) / 200, i = Math.floor(u), j = Math.floor(w); if (i < 0 || j < 0 || i > 239 || j > 239) return z < 14000 ? 900 : -50; const a = u - i, b = w - j, k = j * 241 + i; return (LJ[k] * (1 - a) + LJ[k + 1] * a) * (1 - b) + (LJ[k + 241] * (1 - a) + LJ[k + 242] * a) * b; };
export { THREE, stubH };
export function world(land = realH) {
  const ctx = createCtx({ getContext: () => ({}), domElement: el() }), S = ctx.sys, q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'); S.terrain = { heightAt: land };
  let nid = 0; const v = new THREE.Vector3();
  S.entities = { reset() { ctx.tracks.length = 0; ctx.tracks.push({ id: 'cv', kind: 'carrier', side: 'friend', pos: new THREE.Vector3(9000, 0, 30000), vel: new THREE.Vector3(), quat: new THREE.Quaternion(), alive: true }); },
    spawnDrones(n) { for (let i = 0; i < n; i++) { const h = ctx.ac.heading + (i - n / 2) * .25, x = ctx.ac.pos.x + Math.sin(h) * (5500 + i * 900), z = ctx.ac.pos.z - Math.cos(h) * (5500 + i * 900); ctx.tracks.push({ id: 'd' + nid++, kind: 'drone', side: 'hostile', label: 'DRONE ' + (i + 1), pos: new THREE.Vector3(x, Math.max(1600, land(x, z) + 900), z), vel: new THREE.Vector3(150, 0, 0), h0: h + 1.2 + i, alive: true }); } },
    update(dt) { for (const t of ctx.tracks) if (t.kind === 'drone') { t.h0 += dt * .06; t.vel.set(Math.sin(t.h0) * 150, 0, -Math.cos(t.h0) * 150); t.pos.addScaledVector(t.vel, dt); } } };
  const ms = []; let fl = -9; ctx.noDefeat = false;
  S.effects = { reset() { ms.length = 0; }, explode() {}, flares() { fl = ctx.time; ctx.emit('flare'); }, fireAim9x({ pos, targetId }) { ms.push({ own: true, pos: pos.clone(), id: targetId, t: 0 }); ctx.emit('aim9Fire', {}); },
    launchThreat({ pos }) { const t = { id: 'm' + nid++, kind: 'missile', side: 'hostile', pos: pos.clone(), vel: new THREE.Vector3(0, 300, 0), alive: true }; ctx.tracks.push(t); ms.push({ own: false, tr: t, t: 0 }); ctx.emit('missileLaunch', { id: t.id, pos }); },
    update(dt) { for (let i = ms.length - 1; i >= 0; i--) { const m = ms[i]; m.t += dt; if (m.own) { const t = ctx.tracks.find(q => q.id === m.id); if (!t) { ms.splice(i, 1); continue; } v.copy(t.pos).sub(m.pos); const d = v.length(); m.pos.addScaledVector(v, Math.min(1, 800 * dt / d)); if (d < 20) { t.alive = false; ctx.tracks.splice(ctx.tracks.indexOf(t), 1); ctx.emit('splash', { id: t.id }); ms.splice(i, 1); } } else { const t = m.tr; v.copy(ctx.ac.pos).sub(t.pos); const d = v.length(); t.vel.copy(v).multiplyScalar(700 / d); t.pos.addScaledVector(t.vel, dt); if (!ctx.noDefeat && ctx.time - fl < 1 && d < 3500) { t.alive = false; ctx.tracks.splice(ctx.tracks.indexOf(t), 1); ctx.emit('missileDefeated', { id: t.id }); ms.splice(i, 1); } } } } };
  [S.flight, S.input, S.camera, S.director] = M.map(m => m.create(ctx)); S.entities.reset(); ctx.log = []; let msg = null;
  ctx.tick = (dt = 1 / 60) => { ctx.dt = dt; ctx.time += dt; ctx.frame++; S.input.update(dt); if (!ctx.paused) { S.director.update(dt); S.flight.update(dt); }
    const wc = ctx.worldCamera, h = ctx.head; if (ctx.view === 'chase') S.camera.update(dt); else { wc.quaternion.copy(ctx.ac.quat).multiply(q.setFromEuler(e.set(h.pitch, h.yaw, h.roll))); wc.position.copy(h.off).applyQuaternion(ctx.ac.quat).add(ctx.ac.pos); } if (!ctx.paused) { S.entities.update(dt); S.effects.update(dt); }
    if (ctx.game.message !== msg) { msg = ctx.game.message; if (msg) ctx.log.push(ctx.time.toFixed(1) + ' ' + msg.text); } };
  return ctx;
}
export const wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
// flies with the stick only, as a player would: roll toward the target, pull
export function pilot(ctx, tgt, sp = 270) { const a = ctx.ac, b = ctx.input.bot ||= {}, d = Math.hypot(tgt.x - a.pos.x, tgt.z - a.pos.z), want = Math.atan2(tgt.x - a.pos.x, -(tgt.z - a.pos.z)), hdg = Math.atan2(a.gammaDir.x, -a.gammaDir.z), er = wrap(want - hdg), ph = Math.max(-1.3, Math.min(1.3, er * 6)); b.x = Math.max(-1, Math.min(1, (ph - a.roll) * 1.4)); if (Math.abs(b.x) < .03) b.x = 0; const g = Math.max(-.35, Math.min(.4, Math.atan2(tgt.y - a.pos.y, d))), eg = g - Math.asin(a.gammaDir.y); b.y = Math.max(-.8, Math.min(.8, eg * (eg < 0 ? 4 : 2.2) + Math.min(.5, Math.abs(er) * 1.6) * (Math.abs(a.roll) > .6 && a.roll * er > 0 ? 1 : 0))); if (Math.abs(b.y) < .03) b.y = 0; b.throttle = a.tas < sp ? 1 : .5; b.ab = a.tas < sp - 25 ? 1 : 0; }
