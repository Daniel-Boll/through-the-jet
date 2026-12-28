// Chase camera for Run jet-racing mode (owner: WP6).
// Follows feel.md section 3, scaled to the real F-35 (L = 15.7 m, B = 10.7 m, CG = (0, -0.95, 5.87)):
//   - 50/50 look halfway between leading aim point and velocity vector
//   - World-up-locked camera with sinusoidal bank tilt (~19 deg * sin(bank), tau = 0.17 s, never inverts)
//   - Longitudinal accel/brake distance spring (~1.10 L cruise, ~1.22 L accel, ~0.72 L brake, ~0.45 s settle)
//   - Spring-arm corridor/ground collision pull-in with ~0.45 s smooth recovery
//   - Smooth 6-8 Hz high-speed / G / scrape buffet (respects settings.motion & prefers-reduced-motion)
//   - 1-frame instant hard-cut look-behind, portrait-phone framing, zero per-frame allocations
// createCamera(ctx, course, collider) -> { info: { dist, fov, shake }, update(dt), snap(), enter(), head(dt), frame(yaw) }
import * as THREE from 'three';
import { CG } from '../sim/flight.js';

const { clamp, smoothstep, lerp } = THREE.MathUtils;
const D = Math.PI / 180;
const L_JET = 15.7;               // F-35 length (m)
const UP = new THREE.Vector3(0, 1, 0);

// Camera geometry constants (scaled by L_JET = 15.7 m, tuned on the real F-35 for 45-58% square width)
const DIST_CRUISE = 0.94 * L_JET; // 14.76 m behind CG -> F-35 wingspan ~50-53% of square frame width
const DIST_MIN = 0.68 * L_JET;    // 10.68 m behind CG under heavy brake (~4.2 m aft of nozzle)
const DIST_MAX = 1.06 * L_JET;    // 16.64 m behind CG under hard acceleration (~46-48% width)
const HEIGHT_RATIO = 0.275;       // ~4.1 m above CG at cruise (dorsal wing view), scales cleanly on brake
const LOOK_DOWN_RAD = 4.5 * D;    // keeps vanishing point at y ~ 45%, CG at y ~ 62%, bottom wing clear of frame edge
const MAX_CAM_ROLL = 19.0 * D;    // world-up bank tilt peak at knife-edge, 0 deg when inverted
const ROLL_W = 10;                // rad/s critically damped horizon tilt: no jerk when the wings snap over
const TAU_LOOK_H = 0.09;         // s horizontal 50/50 look-ahead follow
const TAU_LOOK_V = 0.13;          // s vertical pitch lag (drops jet lower in dives for sightlines)
const TAU_COLL_REC = 0.15;        // s collision recovery (~0.45 s to 95%)
const DIST_OMEGA = 4.4;           // rad/s critically-damped distance spring (~0.45 s settle)

export function createCamera(ctx, course, collider) {
  const ac = ctx.ac;
  const head = ctx.head;
  const set = ctx.settings;
  const rm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const motion = () => (rm?.matches ? 0 : clamp(set.motion ?? 1, 0, 2));

  const info = { dist: DIST_CRUISE, fov: 73, shake: 0 };

  // Preallocated scratch vectors/matrices/quaternions (zero per-frame allocations)
  const anchor = new THREE.Vector3();
  const velDir = new THREE.Vector3(0, 0, -1);
  const aimDir = new THREE.Vector3(0, 0, -1);
  const wantLook = new THREE.Vector3(0, 0, -1);
  const lookDir = new THREE.Vector3(0, 0, -1);
  const jetRight = new THREE.Vector3(1, 0, 0);
  const camPos = new THREE.Vector3();
  const desPos = new THREE.Vector3();
  const probePos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const baseRight = new THREE.Vector3();
  const baseUp = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const crashAnchor = new THREE.Vector3();
  const crashPos = new THREE.Vector3();
  const tmp1 = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const qCam = new THREE.Quaternion();
  const qOrbit = new THREE.Quaternion();
  const eul = new THREE.Euler(0, 0, 0, 'YXZ');

  const track = collider.track(); track.open = true; // it follows the jet over the edge of the course
  const out = collider.result();

  let cold = true;
  let clock = 0;
  let distX = DIST_CRUISE, distV = 0;
  let camRoll = 0, camRollV = 0, calm = 1;
  let collFrac = 1;
  let fov = 73;
  let lookPitchS = 0;
  let wasLookBack = false;
  let crashT = -1;
  let frameX = 0;

  function readFlightVectors() {
    const fl = ctx.sys?.flight?.state;
    if (fl && fl.velDir && fl.velDir.lengthSq() > 0.5) {
      velDir.copy(fl.velDir).normalize();
    } else if (ac.vel.lengthSq() > 1) {
      velDir.copy(ac.vel).normalize();
    } else {
      velDir.set(0, 0, -1).applyQuaternion(ac.quat).normalize();
    }

    if (fl && fl.aimDir && fl.aimDir.lengthSq() > 0.5) {
      aimDir.copy(fl.aimDir).normalize();
    } else {
      aimDir.copy(velDir);
    }
    return fl;
  }

  function stepSpring(x, v, target, omega, dt) {
    // Critically damped analytical spring
    const e = Math.exp(-omega * dt);
    const d = x - target;
    const q = (v + omega * d) * dt;
    distX = target + (d + q) * e;
    distV = (v - omega * q) * e;
  }

  function portraitMetrics() {
    const c = ctx.worldCamera;
    const aspect = c && c.aspect > 0 ? c.aspect : 16 / 9;
    if (aspect >= 1) return { aspect, fovAdd: 0, distMul: 1 };
    // On portrait phones (e.g., 390x844, aspect ~ 0.46), widen vFOV and pull back gently so wings stay inside frame
    const narrow = clamp((1 - aspect) / 0.55, 0, 1);
    return { aspect, fovAdd: 18 * narrow, distMul: 1 + 0.36 * narrow };
  }

  function resolveArm(origin, targetPos, dt, instant) {
    let minFrac = 1.0;
    const samples = 4;
    for (let i = 1; i <= samples; i++) {
      const f = i / samples;
      probePos.lerpVectors(origin, targetPos, f);
      track.moved = false;
      collider.query(track, probePos, out);
      if (out.hit || out.up < 2.0) {
        const margin = out.hit ? out.depth + 1.6 : (2.0 - out.up) + 0.4;
        const armLen = Math.max(1, origin.distanceTo(targetPos));
        const safe = clamp(f - margin / armLen, 0.38, 1.0);
        if (safe < minFrac) minFrac = safe;
      }
    }

    if (instant || minFrac < collFrac) {
      collFrac = minFrac;
    } else {
      collFrac += (minFrac - collFrac) * (1 - Math.exp(-dt / TAU_COLL_REC));
    }

    camPos.lerpVectors(origin, targetPos, collFrac);

    // Final hard containment pass so camera never clips outside tunnel/canyon/ground
    track.moved = false;
    collider.query(track, camPos, out);
    if (out.hit) {
      camPos.addScaledVector(out.normal, out.depth + 1.15);
    } else if (out.up < 1.8) {
      camPos.y += 1.8 - out.up;
    }
  }

  function updateCrash(dt) {
    const c = ctx.worldCamera;
    if (crashT < 0) {
      crashT = 0;
      crashAnchor.copy(anchor);
      crashPos.copy(c.position);
      if (crashPos.distanceToSquared(crashAnchor) < 9 || crashPos.distanceToSquared(crashAnchor) > 10000) {
        crashPos.copy(crashAnchor).addScaledVector(velDir, -24).addScaledVector(UP, 6);
      }
    }
    crashT += dt;
    // Gently pull back and slightly up while watching the explosion burst
    tmp1.copy(crashPos).sub(crashAnchor);
    if (tmp1.lengthSq() < 1) tmp1.copy(velDir).negate();
    tmp1.normalize();
    crashPos.addScaledVector(tmp1, 14 * dt);
    crashPos.y += 3.5 * dt;

    track.moved = false;
    collider.query(track, crashPos, out);
    if (out.hit) crashPos.addScaledVector(out.normal, out.depth + 1.2);
    else if (out.up < 2.2) crashPos.y += 2.2 - out.up;

    c.position.copy(crashPos);
    m4.lookAt(crashPos, crashAnchor, UP);
    c.quaternion.setFromRotationMatrix(m4);
    info.dist = crashPos.distanceTo(crashAnchor);
    info.shake = 0;
    ctx.chaseFov = info.fov = fov;
  }

  function update(dt) {
    const c = ctx.worldCamera;
    if (!c) return;
    const stepDt = dt > 0 ? Math.min(dt, 0.1) : 0;
    if (!ctx.paused) clock += stepDt;

    const fl = readFlightVectors();
    anchor.copy(CG).applyQuaternion(ac.quat).add(ac.pos);
    if (fl?.swing) anchor.addScaledVector(fl.swing, -0.85); // a barrel roll goes round the line, the camera stays on it

    if (ac.crashed) {
      updateCrash(stepDt);
      return;
    }
    if (crashT >= 0) {
      crashT = -1;
      cold = true;
    }

    const mv = motion();
    const pm = portraitMetrics();
    const lookBack = !!(fl?.lookBack || ctx.input?.raw?.lookBack);
    const speed = ac.tas > 1 ? ac.tas : ac.vel.length();
    const braking = fl ? fl.braking : clamp(ac.brake || 0, 0, 1);
    const longAccel = fl ? fl.accel : (ac.gx || 0) * 9.80665;
    const turnRate = fl ? fl.turnRate : ac.omega.length();
    const scraping = !!(fl?.scraping);

    // 1. Look into the turn: between the velocity vector and the aim target, nearer the aim
    wantLook.copy(velDir).multiplyScalar(0.36).addScaledVector(aimDir, 0.64);
    if (wantLook.lengthSq() < 1e-6) wantLook.copy(velDir);
    wantLook.normalize();

    const wantPitch = Math.asin(clamp(wantLook.y, -0.98, 0.98));

    if (cold) {
      lookDir.copy(wantLook);
      lookPitchS = wantPitch;
      track.i = -1;
      track.moved = false;
      collFrac = 1;
    } else if (stepDt > 0) {
      // Smooth horizontal follow crisply; lag pitch slightly so dives drop jet lower for clear forward vision
      const kh = 1 - Math.exp(-stepDt / TAU_LOOK_H);
      const kv = 1 - Math.exp(-stepDt / TAU_LOOK_V);
      lookDir.lerp(wantLook, kh).normalize();
      lookPitchS += (wantPitch - lookPitchS) * kv;
      const hLen = Math.hypot(lookDir.x, lookDir.z);
      if (hLen > 1e-4) {
        const cp = Math.cos(lookPitchS);
        lookDir.set((lookDir.x / hLen) * cp, Math.sin(lookPitchS), (lookDir.z / hLen) * cp).normalize();
      }
    }

    // 2. Longitudinal distance spring (accel pulls jet away, brake & turns pull camera closer)
    const turnFrac = clamp(turnRate / (36 * D), 0, 1);
    const dynScale = mv > 0 ? clamp(mv, 0, 1.3) : 0;
    const dAccel = clamp(longAccel / 35, -1.5, 1.0) * 0.11 * L_JET;
    const dBrake = -0.20 * L_JET * braking;
    const dTurn = -0.07 * L_JET * turnFrac;
    const rawTargetDist = clamp(DIST_CRUISE + dynScale * (dAccel + dBrake + dTurn), DIST_MIN, DIST_MAX);
    const targetDist = rawTargetDist * pm.distMul;

    if (cold) {
      distX = targetDist;
      distV = 0;
    } else if (stepDt > 0) {
      stepSpring(distX, distV, targetDist, DIST_OMEGA, stepDt);
    }

    // 3. FOV: 71..75 deg vFOV (+ portrait adaptation), slight brake compression
    const speedFrac = smoothstep(speed, 340, 620);
    const targetFov = 71.0 + 4.0 * speedFrac - 1.5 * braking * clamp(mv, 0, 1) + pm.fovAdd;
    if (cold) {
      fov = targetFov;
    } else if (stepDt > 0) {
      fov += (targetFov - fov) * (1 - Math.exp(-stepDt * 4.5));
    }

    // 4. World-up-locked bank tilt: targetCamRoll = -MAX_CAM_ROLL * dot(jetRight, UP), tau = 0.17 s
    jetRight.set(1, 0, 0).applyQuaternion(ac.quat);
    const rollAmt = MAX_CAM_ROLL * clamp(mv, 0, 1.4);
    if (stepDt > 0) calm += ((fl?.rolling ? 0.3 : 1) - calm) * (1 - Math.exp(-stepDt / 0.12)); // the horizon hardly rocks during a barrel roll
    const targetCamRoll = -rollAmt * calm * jetRight.dot(UP);
    if (cold) {
      camRoll = targetCamRoll; camRollV = 0; calm = 1;
    } else if (stepDt > 0) {
      const e = Math.exp(-ROLL_W * stepDt), d = camRoll - targetCamRoll, q = (camRollV + ROLL_W * d) * stepDt;
      camRollV = (camRollV - ROLL_W * q) * e; camRoll = targetCamRoll + (d + q) * e;
    }

    // 5. Instant 1-frame Look-Behind cut
    if (lookBack) {
      const backDist = 1.08 * L_JET * pm.distMul;
      const backUp = 0.25 * L_JET;
      desPos.copy(anchor).addScaledVector(velDir, backDist).addScaledVector(UP, backUp);
      resolveArm(anchor, desPos, stepDt, true);

      lookTarget.copy(anchor).addScaledVector(velDir, -8);
      m4.lookAt(camPos, lookTarget, UP);
      c.position.copy(camPos);
      c.quaternion.setFromRotationMatrix(m4);
      ctx.chaseFov = info.fov = fov;
      info.dist = camPos.distanceTo(anchor);
      info.shake = 0;
      wasLookBack = true;
      cold = false;
      return;
    }

    const backJustReleased = wasLookBack;
    wasLookBack = false;

    // 6. Position camera behind anchor along -lookDir + elevated along world UP, with optional look orbit
    const orbitYaw = (head?.yaw || 0) + frameX;
    const orbitPitch = head?.pitch || 0;
    const hasOrbit = Math.abs(orbitYaw) > 1e-4 || Math.abs(orbitPitch) > 1e-4;

    camFwd.copy(lookDir);
    if (hasOrbit) {
      qOrbit.setFromEuler(eul.set(orbitPitch, orbitYaw, 0));
      camFwd.applyQuaternion(qOrbit).normalize();
    }

    const hCam = distX * HEIGHT_RATIO;
    desPos.copy(anchor).addScaledVector(camFwd, -distX).addScaledVector(UP, hCam);

    // Resolve corridor & ground collision (instant on cold start or look-back return, smooth recovery otherwise)
    resolveArm(anchor, desPos, stepDt, cold || backJustReleased);

    // 7. Build camera orientation: look slightly downward (-2.6 deg) from camFwd so FPM sits at y ~ 47%, jet at y ~ 62%
    baseRight.crossVectors(camFwd, UP);
    if (baseRight.lengthSq() < 1e-6) baseRight.set(1, 0, 0);
    baseRight.normalize();
    baseUp.crossVectors(baseRight, camFwd).normalize();

    // Tilt forward axis slightly down by LOOK_DOWN_RAD (when not orbiting)
    const tiltDown = hasOrbit ? 0 : LOOK_DOWN_RAD;
    tmp1.copy(camFwd).multiplyScalar(Math.cos(tiltDown)).addScaledVector(baseUp, -Math.sin(tiltDown)).normalize();

    // Recompute basis after pitch tilt and apply world-up sinusoidal bank roll
    baseRight.crossVectors(tmp1, UP);
    if (baseRight.lengthSq() < 1e-6) baseRight.set(1, 0, 0);
    baseRight.normalize();
    baseUp.crossVectors(baseRight, tmp1).normalize();

    const cr = Math.cos(camRoll), sr = Math.sin(camRoll);
    camUp.copy(baseUp).multiplyScalar(cr).addScaledVector(baseRight, sr).normalize();
    camRight.crossVectors(tmp1, camUp).normalize();
    camUp.crossVectors(camRight, tmp1).normalize();

    // 8. Smooth 6-8 Hz supersonic / G / scrape buffet (zero HUD shake, respects reduced motion)
    const hiSpeed = smoothstep(speed, 440, 620);
    const gShake = 0.08 * turnFrac + 0.14 * braking;
    const scrapeShake = scraping ? 0.42 : 0;
    const shakeDeg = mv * (0.03 + 0.14 * hiSpeed + gShake + scrapeShake);
    info.shake = shakeDeg;

    if (shakeDeg > 1e-4) {
      const t6 = clock * 6.6 * Math.PI * 2;
      const t8 = clock * 7.9 * Math.PI * 2;
      const sx = (Math.sin(t6) * 0.6 + Math.sin(t8 + 1.3) * 0.4) * shakeDeg * D;
      const sy = (Math.cos(t6 * 1.07 + 0.7) * 0.6 + Math.sin(t8 * 0.94 + 2.4) * 0.4) * shakeDeg * D * 0.75;
      tmp1.addScaledVector(camRight, sx).addScaledVector(camUp, sy).normalize();
      camRight.crossVectors(tmp1, camUp).normalize();
      camUp.crossVectors(camRight, tmp1).normalize();
    }

    tmp2.copy(tmp1).negate();
    m4.makeBasis(camRight, camUp, tmp2);
    qCam.setFromRotationMatrix(m4);

    c.position.copy(camPos);
    c.quaternion.copy(qCam);
    ctx.chaseFov = info.fov = fov;
    info.dist = camPos.distanceTo(anchor);
    cold = false;
  }

  return {
    info,
    update,
    snap() { cold = true; crashT = -1; wasLookBack = false; },
    enter() { cold = true; crashT = -1; wasLookBack = false; },
    head() {},
    frame(yaw = 0) { frameX = yaw || 0; },
  };
}
