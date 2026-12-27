// Owner: sim. Dynamic chase camera (view 'chase') and cockpit head dynamics.
// create(ctx) -> { update(dt), snap(), enter(), head(dt), info }
//  update(dt): chase view only, called by main.js after flight.update. Writes ctx.worldCamera.position/quaternion and ctx.chaseFov.
//  head(dt):   called by flight.js at the end of its update. Writes head.off, head.roll, head.fov (cockpit).
//  frame(yaw): constant off-centre framing for the menu.
//  snap():     jump all springs to rest (respawn, test pose). enter(): snap, then ease out from close to the jet (view switch).
//  The camera is built from the jet's own interpolated pose plus smoothed offsets, so it can never jitter against the jet.
import * as THREE from 'three';
import { spring } from './input.js';
import { readDisplayQuad, solveFraming, glassTransform } from '../ui/framing.js';
const { clamp, smoothstep, lerp } = THREE.MathUtils, D = Math.PI / 180, G = 9.80665;
const ANCHOR = new THREE.Vector3(0, -1.05, 5.2), UP = new THREE.Vector3(0, 1, 0);

export function create(ctx) {
  const { ac, head, settings: set } = ctx;
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), F = new THREE.Vector3(), f = new THREE.Vector3(), u = new THREE.Vector3(), r = new THREE.Vector3(), A = new THREE.Vector3(), An = new THREE.Vector3(), anchor = new THREE.Vector3(), pos = new THREE.Vector3(), t = new THREE.Vector3(), t2 = new THREE.Vector3(), lead = new THREE.Vector3(), slide = new THREE.Vector3(), slideV = new THREE.Vector3(), lookIn = new THREE.Vector2(), crashP = new THREE.Vector3(), crashV = new THREE.Vector3();
  const qC = new THREE.Quaternion(), wC = new THREE.Vector3(), qT = new THREE.Quaternion(), dq = new THREE.Quaternion(), qO = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ'), m4 = new THREE.Matrix4();
  const dist = { x: 18, v: 0 }, fov = { x: 62, v: 0 }, sp = { x: 0, v: 0 }, hx = { x: 0, v: 0 }, hy = { x: 0, v: 0 }, hz = { x: 0, v: 0 }, hr = { x: 0, v: 0 }, hf = { x: 70, v: 0 };
  const rm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let clockH = 0, lift = 0, cold = true, headCold = true, crashT = -1, lastFov = NaN, baseFov = null, clock = 0;
  const frameGoal = { yaw: 0, pitch: 0, fov: 70, eye: new THREE.Vector3(), active: false, key: '' };
  let display = null;
  // Looking at the glass (menu, pause, debrief): one eased move from wherever the pilot looked, and one back. It is laid over the flight springs, which keep running underneath.
  const pose = () => ({ yaw: 0, pitch: 0, fov: 70, roll: 0, eye: new THREE.Vector3() }), from = pose(), now = pose(), ptr = { x: 0, y: 0, sx: 0, sy: 0 };
  let glass = false, gt = 0, out = 0, outFor = 1, outYaw = 0, outPitch = 0, looking = false, wroteY = NaN, wroteP = NaN;
  const copyPose = (a, b) => { a.yaw = b.yaw; a.pitch = b.pitch; a.fov = b.fov; a.roll = b.roll; a.eye.copy(b.eye); };
  const ease = k => k * k * k * (k * (k * 6 - 15) + 10);
  if (typeof addEventListener === 'function') addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; ptr.x = clamp(e.clientX / innerWidth * 2 - 1, -1, 1); ptr.y = clamp(e.clientY / innerHeight * 2 - 1, -1, 1); }, { passive: true });
  const atGlass = () => { const s = ctx.game.state; display ||= readDisplayQuad(ctx.cockpitScene); return !!display && (s === 'paused' || s === 'complete' || (s === 'menu' && ctx.game.attract)); };
  // the part of the 2560x1024 display that a menu page uses: all of it, or its first portal on a phone held upright
  const glassRect = () => ctx.cssSize.x < 600 ? { x: 0, y: 128, w: 640, h: 896 } : { x: 0, y: 0, w: 2560, h: 1024 };
  const motion = () => rm?.matches ? 0 : clamp(set.motion ?? 1, 0, 2), info = { dist: 0, fov: 0, shake: 0 }; let frameX = 0;
  const WR = 6.2, WP = 6; // follow stiffness (rad/s): roll, pitch/yaw

  function axes() { X.set(1, 0, 0).applyQuaternion(ac.quat); Y.set(0, 1, 0).applyQuaternion(ac.quat); F.set(0, 0, -1).applyQuaternion(ac.quat); anchor.copy(ANCHOR).applyQuaternion(ac.quat).add(ac.pos); }
  // acceleration of the flight path from the load factors the flight model publishes (no numeric differentiation, so no noise)
  function pathAccel() { A.copy(Y).multiplyScalar(ac.g * G).addScaledVector(F, ac.gx * G); A.y -= G; const along = A.dot(ac.gammaDir); An.copy(A).addScaledVector(ac.gammaDir, -along); return along / G; }
  const hum = (f1, f2, f3, k) => Math.sin(clock * f1 * 6.283 + k) * .5 + Math.sin(clock * f2 * 6.283 + k * 2.3) * .3 + Math.sin(clock * f3 * 6.283 + k * 4.1) * .2;

  function target(leadW) { // desired follow orientation: along the flight path (a third toward the nose), partly rolled with the jet, leading into the turn
    const w = smoothstep(ac.tas, 15, 45); f.copy(F).multiplyScalar(lerp(1, .35, w)).addScaledVector(ac.gammaDir, lerp(0, .65, w)).normalize().add(t.copy(lead).multiplyScalar(leadW)).normalize();
    u.copy(Y).addScaledVector(f, -Y.dot(f)).normalize(); t.copy(UP).addScaledVector(f, -f.y); u.addScaledVector(t, .55); if (u.lengthSq() < 1e-6) u.copy(Y); // world up counts less as the path steepens: loops stay smooth
    r.crossVectors(f, u).normalize(); u.crossVectors(r, f); m4.makeBasis(r, u, t.copy(f).negate()); qT.setFromRotationMatrix(m4);
  }
  const wantDist = (ax) => clamp(16.8 + 4.4 * smoothstep(ac.ias, 100, 330) + 2.6 * ac.afterburner + 3.2 * clamp(ax, -1.2, 1.2) - 2.4 * ac.gear - 1.8 * ac.brake, 12.5, 29);
  const wantFov = (ax) => 57 + 10 * smoothstep(ac.ias, 100, 340) + 5 * ac.afterburner + 3.5 * clamp(ax, -1.2, 1.2) + .35 * clamp(ac.g - 1, 0, 8) - 2 * ac.brake - 2 * ac.gear;

  function crash(dt) {
    const c = ctx.worldCamera;
    if (crashT < 0) { crashT = 0; crashP.copy(ac.pos); pos.copy(c.position); pos.sub(crashP); if (pos.length() > 60 || pos.length() < 3) pos.copy(ac.gammaDir).negate(); pos.normalize(); pos.y = Math.max(pos.y, .22); pos.normalize(); crashV.copy(pos).multiplyScalar(34); pos.multiplyScalar(82).add(crashP); m4.lookAt(pos, t2.copy(crashP).setY(Math.max(crashP.y, 0) + 9), UP); c.quaternion.setFromRotationMatrix(m4); } // cut to a point well clear of the fireball
    crashT += dt; const az = Math.atan2(ac.gammaDir.x, ac.gammaDir.z) + .6 + crashT * .13, R = 125 + crashT * 6; // drift back, up and round
    t.set(crashP.x - Math.sin(az) * R, Math.max(crashP.y, 0) + 34 + crashT * 2.5, crashP.z - Math.cos(az) * R);
    const w = 1.3, e = Math.exp(-w * dt); for (const k of ['x', 'y', 'z']) { const d = pos[k] - t[k], q = (crashV[k] + w * d) * dt; crashV[k] = (crashV[k] - w * q) * e; pos[k] = t[k] + (d + q) * e; }
    pos.y = Math.max(pos.y, ground(pos.x, pos.z) + 5); m4.lookAt(pos, t2.copy(crashP).setY(Math.max(crashP.y, 0) + 9), UP); qT.setFromRotationMatrix(m4);
    c.position.copy(pos); c.quaternion.slerp(qT, 1 - Math.exp(-dt * 4)); ctx.chaseFov = spring(fov, 56, 2, dt);
  }
  const ground = (x, z) => Math.max(0, ctx.sys.terrain?.heightAt(x, z) ?? 0);

  const api = {
    info, frame(yaw, viewport, safe) { if (yaw && typeof yaw === 'object') return api.frameRect(yaw, viewport, safe); frameX = yaw; frameGoal.active = false; }, // turn the outside camera so the jet sits off centre (menu)
    frameRect(rect, viewport, safe = {}) {
      display ||= readDisplayQuad(ctx.cockpitScene);
      const v = viewport || { w: ctx.cssSize.x, h: ctx.cssSize.y }, vw = v.w || v.x || 1, vh = v.h || v.y || 1;
      const key = [rect.x, rect.y, rect.w, rect.h, vw, vh, safe.left || 0, safe.right || 0, safe.top || 0, safe.bottom || 0].join('|');
      if (frameGoal.active && frameGoal.key === key) return { yaw: frameGoal.yaw, pitch: frameGoal.pitch, fov: frameGoal.fov, eye: frameGoal.eye.toArray(), projectedCorners: frameGoal.projectedCorners, box: frameGoal.box, target: frameGoal.target };
      if (!display) throw new Error('PCD display quad not found');
      const solved = solveFraming(display, rect, { w: vw, h: vh }, safe, { eye: [vw < 600 ? clamp((rect.x + rect.w / 2 - 1280) / 2560 * 1.016, -.22, .22) : 0, 0, 0], yaw: 0, pitch: -.4, fov: 46, roll: 0 });
      frameGoal.yaw = solved.yaw; frameGoal.pitch = solved.pitch; frameGoal.fov = solved.fov; frameGoal.eye.fromArray(solved.eye); frameGoal.projectedCorners = solved.projectedCorners; frameGoal.box = solved.box; frameGoal.target = solved.target; frameGoal.key = key; frameGoal.active = true;
      return { yaw: solved.yaw, pitch: solved.pitch, fov: solved.fov, eye: solved.eye.slice(), projectedCorners: solved.projectedCorners, box: solved.box, target: solved.target };
    },
    snap() { cold = true; headCold = true; crashT = -1; },
    // the way back from the glass to a look direction; returns the seconds it takes (0: nothing to do)
    leave(yaw, pitch, seconds) { if (!glass || ctx.view !== 'cockpit' || rm?.matches) { out = 0; return 0; } copyPose(from, now); outYaw = yaw; outPitch = pitch; out = outFor = seconds; looking = false; wroteY = NaN; return seconds; },
    glassMatrix() { return display ? glassTransform(display, ctx.cockpitCamera, ctx.cssSize.x, ctx.cssSize.y) : ''; }, // CSS matrix that lays a 2560x1024 element over the glass
    rejoin() { frameGoal.active = false; headCold = true; lastFov = head.fov; }, // back from a mode with its own camera: the head state was put back from outside
    get atGlass() { return glass || out > 0; },
    enter() { api.snap(); axes(); settle(); if (!rm?.matches) { dist.x *= .66; fov.x += 5; } },
    update(dt) {
      if (ac.crashed) return crash(dt); if (crashT >= 0) { crashT = -1; cold = true; }
      if (!ctx.paused) clock += dt;
      axes(); if (cold) settle();
      const ax = pathAccel(), V = Math.max(ac.tas, 40), an = An.length();
      // sustained turn: cancel the spring's own lag and add a few degrees, so the camera ends up outside the turn looking into it. The filter lets the jet rotate first.
      t.copy(An).multiplyScalar(1 / V * 2 / WP + (an > .01 ? .14 * Math.tanh(an / 55) / an : 0)); if (t.length() > .5) t.setLength(.5); lead.lerp(t, 1 - Math.exp(-dt * 2.4));
      target(1);
      dq.copy(qC).conjugate().multiply(qT); if (dq.w < 0) { dq.x *= -1; dq.y *= -1; dq.z *= -1; dq.w *= -1; }
      const ang = 2 * Math.atan2(Math.hypot(dq.x, dq.y, dq.z), dq.w), k = ang > 1e-5 ? ang / Math.sin(ang / 2) : 2; // rotation vector camera -> target, camera axes
      t.set(axis(-dq.x * k, 'x', WP, dt), axis(-dq.y * k, 'y', WP, dt), axis(-dq.z * k, 'z', WR, dt)); const dl = t.length(); if (dl > 1e-7) qC.multiply(dq.setFromAxisAngle(t.divideScalar(dl), dl)).normalize();
      // the jet slides in frame under acceleration
      t.copy(An).multiplyScalar(-.02); if (t.length() > 2.3) t.setLength(2.3); { const w = 4.5, e = Math.exp(-w * dt); for (let i = 0; i < 3; i++) { const g = t.getComponent(i), d = slide.getComponent(i) - g, q = (slideV.getComponent(i) + w * d) * dt; slideV.setComponent(i, (slideV.getComponent(i) - w * q) * e); slide.setComponent(i, g + (d + q) * e); } }
      spring(dist, wantDist(ax), 2.3, dt); spring(fov, wantFov(ax), 2.7, dt);
      place(dt, false);
    },
    head(dt) { // cockpit: the head has mass, the neck gives a little
      const m = motion(), mv = Math.min(1, m), yaw = head.yaw, pit = head.pitch; if (ctx.view !== 'cockpit' || ac.crashed) { headCold = true; glass = false; out = 0; return; }
      axes(); const ax = pathAccel(), cold = headCold; headCold = false;
      if (head.fov !== lastFov) { if (baseFov === null && Math.abs(head.fov - 70) < 1e-6) baseFov = set.fov || 70; else baseFov = head.fov; } else if (set.fov) baseFov = set.fov;
      const g1 = clamp(ac.g - 1, -3, 8), side = ac.omega.z * .7;
      const sx = mv * clamp(side * .006 - ac.beta * .1, -.025, .025), syy = -mv * .0036 * g1, sz = mv * clamp(ax, -1.5, 1.5) * .016, ro = mv * Math.sin(ac.roll) * 4.2 * D * Math.max(0, Math.cos(yaw)) * Math.cos(pit);
      const zoom = ctx.input.zoom || 0, wantF = lerp(baseFov + mv * (4.5 * (smoothstep(ac.ias, 100, 340) - .45) + 2.2 * ac.afterburner + 1.6 * clamp(ax, -1, 1)), 30, smoothstep(zoom, 0, 1));
      const S = (s, v, w) => { if (cold) { s.x = v; s.v = 0; return v; } return spring(s, v, w, dt); };
      S(hx, sx, 8); S(hy, syy, 9); S(hz, sz, 6); S(hr, ro, 4); S(hf, wantF, zoom > 0 && zoom < 1 ? 14 : 4);
      clockH += ctx.paused ? 0 : dt; const b = m * (ac.buffet + .05 * ac.afterburner), n = (a, c, d, k) => Math.sin(clockH * a * 6.283 + k) * .5 + Math.sin(clockH * c * 6.283 + k * 2.3) * .3 + Math.sin(clockH * d * 6.283 + k * 4.1) * .2;
      // eyes turn about the neck, 8 cm below and 7 cm behind them; past the shoulder the pilot also leans across
      const lean = Math.sign(yaw) * smoothstep(Math.abs(yaw), 75 * D, 150 * D), cp = Math.cos(pit), spn = Math.sin(pit), py = .08 * cp + .07 * spn, pz = .08 * spn - .07 * cp; // rotated (0,.08,-.07)
      head.off.set(hx.x + Math.sin(yaw) * pz - lean * .07 + n(8.7, 12.1, 15.3, 1) * .0022 * b, hy.x + py - .08 + n(9.1, 11.3, 14.9, 2.7) * .003 * b, hz.x + Math.cos(yaw) * pz + .07 - Math.abs(lean) * .05);
      head.roll = hr.x + n(7.9, 10.7, 13.9, 5.1) * .16 * D * b; lastFov = head.fov = hf.x;
      lookAtGlass(dt, cold); lastFov = head.fov;
    },
  };
  function lookAtGlass(dt, cold) {
    const auto = atGlass(), want = auto || (frameGoal.active && ctx.game.state !== 'playing');
    if (want) {
      if (auto) { const s = ctx.cssSize; api.frameRect(glassRect(), { w: s.x, h: s.y }, { top: 12, bottom: 12, left: 12, right: 12 }); }
      if (!glass) { copyPose(from, { yaw: head.yaw, pitch: head.pitch, fov: head.fov, roll: head.roll, eye: head.off }); if (out > 0) copyPose(from, now); gt = cold ? 1 : 0; glass = true; out = 0; }
      gt = rm?.matches ? 1 : Math.min(1, gt + dt / 1.1); const e = ease(gt), k = 1 - Math.exp(-dt * 3), m = motion();
      ptr.sx += (ptr.x * m - ptr.sx) * k; ptr.sy += (ptr.y * m - ptr.sy) * k; // leaning a little with the pointer gives the glass depth
      now.yaw = lerp(from.yaw, frameGoal.yaw, e); now.pitch = lerp(from.pitch, frameGoal.pitch, e); now.fov = lerp(from.fov, frameGoal.fov, e); now.roll = lerp(from.roll, 0, e);
      now.eye.copy(from.eye).lerp(frameGoal.eye, e); now.eye.x += ptr.sx * .006 * e; now.eye.y -= ptr.sy * .004 * e;
      head.yaw = now.yaw; head.pitch = now.pitch; head.fov = now.fov; head.roll = now.roll; head.off.copy(now.eye); return;
    }
    glass = false; if (out <= 0) return;
    // the player's own head movement wins at once; flying the jet only hurries the move along
    if (Math.abs(head.yaw - wroteY) + Math.abs(head.pitch - wroteP) > .0015) looking = true;
    const I = ctx.input, busy = looking || Math.abs(I.stick.x) + Math.abs(I.stick.y) + Math.abs(I.pedals) > .02; out = Math.max(0, out - dt * (busy ? 3 : 1)); const e = ease(1 - out / outFor);
    if (!looking) { now.yaw = lerp(from.yaw, outYaw, e); now.pitch = lerp(from.pitch, outPitch, e); wroteY = head.yaw = now.yaw; wroteP = head.pitch = now.pitch; } else { now.yaw = head.yaw; now.pitch = head.pitch; }
    now.fov = head.fov = lerp(from.fov, head.fov, e); now.roll = head.roll = lerp(from.roll, head.roll, e); now.eye.copy(from.eye).lerp(head.off, e); head.off.copy(now.eye);
  }
  function axis(x, k, w, dt) { const e = Math.exp(-w * dt), q = (wC[k] + w * x) * dt, n = (x + q) * e; wC[k] = (wC[k] - w * q) * e; return n - x; }
  function settle() { cold = false; const ax = pathAccel(); lead.set(0, 0, 0); target(0); qC.copy(qT); wC.set(0, 0, 0); slide.copy(An).multiplyScalar(-.02); if (slide.length() > 2.3) slide.setLength(2.3); slideV.set(0, 0, 0); dist.x = wantDist(ax); dist.v = 0; fov.x = wantFov(ax); fov.v = 0; lookIn.set(0, 0); lift = 0; }
  function place(dt) {
    const c = ctx.worldCamera, m = motion(), yaw = head.yaw, pit = head.pitch, front = Math.max(0, Math.cos(yaw)) * Math.max(0, Math.cos(pit * 1.3)), zoom = smoothstep(ctx.input.zoom || 0, 0, 1);
    // look into the turn: the picture centre moves toward the inside, the jet drifts to the outside
    const an = An.length(), li = an > .01 ? .11 * Math.tanh(an / 45) / an : 0; dq.copy(qC).conjugate(); t.copy(An).applyQuaternion(dq); lookIn.x += (t.x * li - lookIn.x) * (1 - Math.exp(-dt * 2.2)); lookIn.y += (t.y * li - lookIn.y) * (1 - Math.exp(-dt * 2.2));
    qO.copy(qC).multiply(dq.setFromEuler(eul.set(pit, yaw, 0)));
    const d = dist.x, up = d * (.045 + .185 * front); pos.set(0, up, d).applyQuaternion(qO).add(slide).add(anchor);
    // stay clear of ground and water; keep the jet framed while the camera is lifted
    t.copy(pos).lerp(anchor, .45); const need = Math.max(0, ground(pos.x, pos.z) + 5 - pos.y, (ground(t.x, t.z) + 3 - t.y) * 1.8); lift = need > lift ? Math.max(need * .75, lerp(lift, need, 1 - Math.exp(-dt * 14))) : lerp(lift, need, 1 - Math.exp(-dt * 1.8));
    if (lift > .01) { t.copy(anchor).sub(pos).normalize(); pos.y = Math.max(pos.y + lift, ground(pos.x, pos.z) + 3.4); t2.copy(anchor).sub(pos).normalize(); qO.premultiply(dq.setFromUnitVectors(t, t2)); }
    const low = smoothstep(ac.ias, 230, 340) * (1 - smoothstep(ac.altAGL, 60, 500)), sh = m * (.3 * ac.buffet + .05 * ac.afterburner + .07 * low) * (1 - .6 * zoom); info.shake = sh;
    qO.multiply(dq.setFromEuler(eul.set(-5.2 * D * front + lookIn.y * front + hum(7.3, 11.1, 14.7, 1) * sh * D, frameX - lookIn.x * front + hum(6.7, 10.3, 13.1, 3) * sh * D, hum(5.9, 9.1, 12.7, 6) * sh * 1.4 * D)));
    c.quaternion.copy(qO); c.position.copy(pos); ctx.chaseFov = lerp(fov.x, 26, zoom); info.dist = pos.distanceTo(anchor); info.fov = ctx.chaseFov;
  }
  return api;
}
