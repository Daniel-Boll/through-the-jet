// Owner: sim. Look-to-lock cueing and stores. create(ctx) -> { update(dt), reset(), fire(), flare(), designate() }. Constructed and updated by director.js.
// Writes ctx.weapons and ctx.hmd.designated, emits 'lock' {id}. Missiles and flares themselves live in effects.js.
import * as THREE from 'three';
const { clamp } = THREE.MathUtils, D = Math.PI / 180;
const CONE = 6.5 * D, CONE_CHASE = 11 * D, KEEP = 88 * D, RMIN = 450, RMAX = 11000, T_LOCK = .85;

export function create(ctx) {
  const w = ctx.weapons, ac = ctx.ac, gaze = new THREE.Vector3(0, 0, -1), nose = new THREE.Vector3(), d = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3();
  let side = 1, missLos = 0, pick = null, switchT = 0, cool = 0, flareCool = 0, reload = 0, flareReload = 0, losTick = 0, losOk = true, losId = null, idle = 0;
  const find = id => { if (id == null) return null; for (let i = 0; i < ctx.tracks.length; i++) if (ctx.tracks[i].id === id) return ctx.tracks[i].alive ? ctx.tracks[i] : null; return null; };
  const shootable = t => t.alive && t.side === 'hostile' && t.kind !== 'missile' && t.kind !== 'launcher' && t.kind !== 'waypoint';
  function clear(t) { // terrain between the jet and the target?
    for (let i = 1; i < 9; i++) { p.lerpVectors(ac.pos, t.pos, i / 9); if ((ctx.sys.terrain?.heightAt(p.x, p.z) ?? 0) > p.y + 5) return false; } return true;
  }
  function best(cone, dir) { // smallest angle to the gaze; the designated track gets a wider catch
    let b = null, ba = cone; for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (!shootable(t)) continue; d.copy(t.pos).sub(dir === gaze && ctx.view === 'chase' ? ctx.worldCamera.position : ac.pos); const r = d.length(); if (r > 40000) continue; const a = Math.acos(clamp(d.dot(dir) / r, -1, 1)) * (t.id === ctx.hmd.designated ? .55 : 1); if (a < ba) { ba = a; b = t; } } return b;
  }
  const api = {
    reset() { w.aim9 = 4; w.flares = 60; w.lock.id = null; w.lock.state = 'none'; w.lock.t = 0; w.inEnvelope = false; ctx.hmd.designated = null; reload = cool = flareCool = idle = 0; },
    update(dt) {
      cool -= dt; flareCool -= dt; nose.set(0, 0, -1).applyQuaternion(ac.quat);
      // gaze: helmet line of sight, or the picture centre outside
      gaze.set(0, 0, -1).applyQuaternion(ctx.worldCamera.quaternion); if (ctx.view === 'chase') { up.set(0, 1, 0).applyQuaternion(ctx.worldCamera.quaternion); gaze.addScaledVector(up, -.03).normalize(); }
      const L = w.lock, cur = find(L.id), out = ctx.view === 'chase', wide = clamp((idle - 1.5) / 4, 0, 1), cand = w.aim9 > 0 ? best((out ? CONE_CHASE : CONE) + wide * (out ? 32 : 9) * D, gaze) : null; // the catch widens while nothing is picked, so a target inside the turn is never out of reach
      idle = L.id === null && !cand ? idle + dt : cand && L.id === null ? idle : L.state === 'lock' ? 0 : idle;
      if (ctx.hmd.designated != null && !find(ctx.hmd.designated)) ctx.hmd.designated = null;
      // seeker head follows the gaze at 120 deg/s, or the target once it has one
      if (cur && L.state !== 'none') d.copy(cur.pos).sub(ac.pos).normalize(); else d.copy(gaze);
      const ang = w.seekerDir.angleTo(d); if (ang > 1e-4) w.seekerDir.lerp(d, Math.min(1, 2.1 * dt / ang * (L.state === 'lock' ? 3 : 1))).normalize();
      if (!cur || !shootable(cur) || w.aim9 <= 0) { L.id = null; L.state = 'none'; L.t = 0; }
      if (L.id === null && cand) { L.id = cand.id; L.state = 'seek'; L.t = 0; }
      const t = find(L.id); w.inEnvelope = false;
      if (t) {
        d.copy(t.pos).sub(ac.pos); const r = d.length(), off = Math.acos(clamp(d.dot(nose) / r, -1, 1)); losTick -= dt; if (losTick <= 0 || losId !== t.id) { losTick = .2; losId = t.id; losOk = clear(t); }
        const can = off < KEEP && r < 16000 && losOk; missLos = can ? 0 : missLos + dt;
        if (L.state === 'seek') { L.t = clamp(L.t + (can && (cand === t || ctx.hmd.designated === t.id) ? dt / T_LOCK : -dt * 1.6), 0, 1); if (L.t >= 1) { L.state = 'lock'; ctx.hmd.designated = t.id; ctx.emit('lock', { id: t.id }); } else if (L.t <= 0 && cand !== t && ctx.hmd.designated !== t.id) { L.id = null; L.state = 'none'; } }
        else { L.t = 1; if (missLos > .6) { L.id = null; L.state = 'none'; L.t = 0; }
          // looking hard at another target hands the seeker over
          if (cand && cand !== t) { if (pick !== cand) { pick = cand; switchT = 0; } switchT += dt; if (switchT > .35) { L.id = cand.id; L.state = 'seek'; L.t = 0; pick = null; } } else pick = null; }
        // kinematic range: longer head-on, shorter in a tail chase
        const closing = -(t.vel ? (t.vel.x - ac.vel.x) * d.x + (t.vel.y - ac.vel.y) * d.y + (t.vel.z - ac.vel.z) * d.z : 0) / r; w.range = r; w.inEnvelope = L.state === 'lock' && r > RMIN && r < clamp(6200 + closing * 9, 3500, RMAX) && off < KEEP;
      } else w.range = 0;
      if (w.aim9 <= 0) { reload += dt; if (reload > 7) { reload = 0; w.aim9 = 4; ctx.emit('rearmed', {}); } } else reload = 0; // never leaves the player without a way on
      if (w.flares < 60) { flareReload += dt; if (flareReload > 4) { flareReload = 0; w.flares = Math.min(60, w.flares + 2); } }
    },
    // returns '' on launch, else why not
    fire() {
      if (cool > 0) return 'wait'; if (w.aim9 <= 0) return 'empty'; if (w.lock.state !== 'lock') return 'nolock'; if (!w.inEnvelope) return w.range < RMIN ? 'close' : 'far';
      cool = .7; w.aim9--; side = -side; ctx.sys.effects.fireAim9x({ pos: p.set(side * 4.3, -1.25, 6.4).applyQuaternion(ac.quat).add(ac.pos), vel: ac.vel, quat: ac.quat, targetId: w.lock.id }); return ''; // outer wing stations, alternating
    },
    flare() { if (flareCool > 0 || w.flares <= 0) return false; flareCool = .28; w.flares = Math.max(0, w.flares - 4); ctx.sys.effects.flares(); return true; },
    designate() { const b = best(25 * D, gaze) || best(180 * D, gaze); if (!b) return null; const h = ctx.hmd; h.designated = h.designated === b.id && w.lock.id !== b.id ? null : b.id; if (h.designated && w.lock.id !== b.id) { w.lock.id = b.id; w.lock.state = 'seek'; w.lock.t = 0; } return b; },
  };
  return api;
}
