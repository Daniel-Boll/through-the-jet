// Arcade jet-racing flight model (owner: WP6).
// 120 Hz fixed step, interpolated render state, zero per-frame allocations.
// Leading aim point with fly-by-wire auto-bank/pull, manual roll override (knife-edge & inverted),
// full thrust by default with airbrake, light ground/edge assist, multi-probe scrape and 1 s crash/respawn.
// createFlight(ctx, course, collider) -> { update(dt), reset(s, lat, speed?, up?), assist, state }
//   state: { s, lat, boost, scraping, side, aim, fpm, aimDir, velDir, accel, braking, lookBack, inverted, bank, turnRate, assist }
import * as THREE from 'three';
import { CG, deriveState } from '../sim/flight.js';

const KT = 0.514444;
export const VMIN = 310;          // m/s (~603 kt, safe non-stall floor; observed min corner speed 659 kt = 339 m/s)
export const VCRUISE = 450;       // m/s (~875 kt, default reset/spawn speed)
export const VMAX = Math.round(1250 * KT); // 643 m/s (1250 kt flat-level equilibrium top speed)

const H = 1 / 120;
const D = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

// Longitudinal constants (feel.md section 7)
const A_THRUST = 34.5;            // m/s^2 (~+67 kt/s flat accel across 800..1125 kt)
const A_BRAKE = 68.4;             // m/s^2 (~-133 kt/s flat brake decel)
const DRAG_EXP = 18;              // sharp soft-cap above ~1125 kt -> equilibrium at VMAX (1250 kt)
const G_EFF = 34.0;               // m/s^2 arcade gravity coupling (+95..100 kt/s steep dives, -166 kt/s climb+brake)
const CLIMB_LAPSE = 72.0;         // m/s^2 steep-climb thrust bleed (-25..-51 kt/s at 25..35 deg climb)
const TURN_DRAG = 17.5;           // m/s^2 (~34 kt/s induced drag at max-G hairpin pull -> +32 kt/s net)
const V_DIVE_CAP = VMAX + 32;     // allow brief dive overspeed before soft-cap drag pulls back to VMAX

// Handling constants (feel.md sections 2 & 7)
const MAX_LEAD_X = 13.5 * D;      // horizontal aim lead ahead of flight path
const MAX_LEAD_Y = 12.0 * D;      // vertical aim lead ahead of flight path
const MAX_PITCH = 38.0 * D;       // >= 30 deg climb/dive authority (38 deg)
const PITCH_LIMIT = 58.0 * D;     // hard pitch clamp so velocity never hits vertical gimbal singularity
const MAX_TURN_RATE = 50.0 * D;   // rad/s turn cap; the brake tightens it further (BRAKE_TURN)
const BRAKE_TURN = 0.25;          // extra turn rate with the brake held
const STEER_GAIN = 5.2;           // 1/s aim lead -> turn rate: the cap is reached near full stick, not halfway
const TAU_TURN = 0.03;            // s the turn builds up and eases out
const BANK_W = 11;                // rad/s critically damped bank spring (~0.4 s to settle)
const BARREL_RATE = 430 * D;      // rad/s peak of a barrel roll (~1.1 s for the whole roll)
const BARREL_R = 4.5;             // m radius of its corkscrew
const HELP_AHEAD = 0.5;           // s ahead that the steering help looks
const HELP_LOW = 18;              // m over the floor it settles at when lower
const HELP_GAIN = 1.0, HELP_X = 0.5, HELP_Y = 0.9; // its strength: half of the bends, nearly all of the ground
const EASE = 0.6, EASE_FROM = 1.1; // how hard the throttle eases off for a bend, and from how much over its pace
const TAP = 0.22;                 // s a shorter press of roll is a barrel roll, a longer one rolls by hand
const MAX_LAT_G = 440.0;          // m/s^2 arcade lateral limit: 42 deg/s left at 600 m/s
const MAX_ROLL_RATE = 340.0 * D;  // rad/s peak roll rate (feel.md: 300..375 deg/s)
const AUTO_BANK_MAX = 78.0 * D;   // instructor auto-bank cap (dorsal silhouette visible in hard turns; manual Q/E goes full 360)
const ROLL_ACC = 5400 * D;         // rad/s2 the roll starts and stops no harder than this
const TAU_ROLL = 0.045;           // s roll-rate servo of the manual roll
const TAU_VEL = 0.10;             // s velocity-to-nose align -> ~3.5 deg peak AoA at 35 deg/s
const NEG_G_RATIO = 0.55;         // negative-G pushover vs positive-G pull (rewards inverted cresting)
const YAW_RATIO = 0.72;           // lateral authority while wings roll into bank
const MAX_AOA = 4.0 * D;
const MIN_AOA = -2.5 * D;
const MAX_BETA = 0.6 * D;         // < 1 deg sideslip

// Body-frame collision probes (origin = pilot eye): nose, tail, wingtips, belly, fin tips
const PROBES = [
  [0, -0.9, -3.35],
  [0, -0.8, 12.35],
  [-5.35, -1.0, 7.6],
  [5.35, -1.0, 7.6],
  [0, -1.9, 5.9],
  [0, 1.15, 11.2],
].map(p => new THREE.Vector3(...p));

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));

export function createFlight(ctx, course, collider) {
  const ac = ctx.ac;
  const state = {
    s: 0,
    lat: 0,
    boost: 1,
    scraping: false,
    side: 0,
    aim: new THREE.Vector3(),
    fpm: new THREE.Vector3(),
    aimDir: new THREE.Vector3(0, 0, -1),
    velDir: new THREE.Vector3(0, 0, -1),
    accel: 0,
    braking: 0,
    lookBack: false,
    inverted: false,
    bank: 0,
    turnRate: 0,
    assist: 0.5,
    rolling: 0,                       // 1 during a barrel roll
    swing: new THREE.Vector3(),       // m, how far its corkscrew has carried the jet: the camera stays on the line
  };

  // Preallocated simulation state (CG position, orientation, unit velocity, unit aim)
  const P = new THREE.Vector3(), P0 = new THREE.Vector3();
  const Q = new THREE.Quaternion(), Q0 = new THREE.Quaternion();
  const Vdir = new THREE.Vector3(0, 0, -1), Vdir0 = new THREE.Vector3(0, 0, -1);
  const V = new THREE.Vector3(), V0 = new THREE.Vector3();
  const aimDir = new THREE.Vector3(0, 0, -1), aimDir0 = new THREE.Vector3(0, 0, -1);

  // Preallocated scratch vectors/matrices (zero per-frame allocations)
  const eyeP = new THREE.Vector3(), cgW = new THREE.Vector3(), probeW = new THREE.Vector3();
  const pathR = new THREE.Vector3(1, 0, 0), pathU = new THREE.Vector3(0, 1, 0);
  const bR = new THREE.Vector3(), bU = new THREE.Vector3();
  const fJet = new THREE.Vector3(), rJet = new THREE.Vector3(), uJet = new THREE.Vector3();
  const errV = new THREE.Vector3(), rotAxis = new THREE.Vector3(), prevVdir = new THREE.Vector3();
  const omegaV = new THREE.Vector3(), hitNorm = new THREE.Vector3(), sumPush = new THREE.Vector3();
  const tmp1 = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const qRot = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  const crashEvt = { pos: new THREE.Vector3() };

  const frame = course.frame();
  const centre = collider.track();
  const tracks = PROBES.map(() => collider.track());
  const out = collider.result();

  let speed = VCRUISE, speed0 = VCRUISE;
  let bank = 0, rollRate = 0, manualHold = 0;
  let aoa = 0, beta = 0;
  let aimLeadX = 0, aimLeadY = 0;
  let brakeS = 0, boostS = 1, longAccel = 0, turnMag = 0;
  let acc = 0, dead = 0, scrapeT = 0, scrapeSide = 0;
  let lastSx = 0, lastSy = 0, lastRollIn = 0;
  let bodyPitchRate = 0, bodyYawRate = 0;
  let pressT = 0, pressDir = 0, rolled = 0, barrelTo = 0, barrelDir = 0, corkX = 0, corkY = 0, corkFrom = 0, ease = 0;
  const omS = new THREE.Vector3(), swing = new THREE.Vector3(), swing0 = new THREE.Vector3();

  function forget() {
    centre.i = -1; centre.moved = false;
    for (let i = 0; i < tracks.length; i++) { tracks[i].i = -1; tracks[i].moved = false; }
  }

  function buildPathBasis(v, outR, outU) {
    outR.crossVectors(v, UP);
    if (outR.lengthSq() < 1e-6) outR.copy(pathR);
    outR.normalize();
    outU.crossVectors(outR, v).normalize();
  }

  function buildAttitude() {
    buildPathBasis(Vdir, pathR, pathU);
    const cb = Math.cos(bank), sb = Math.sin(bank);
    // Right wing down (bank > 0): R_b rotates toward -pathU, U_b rotates toward +pathR
    bR.copy(pathR).multiplyScalar(cb).addScaledVector(pathU, -sb);
    bU.copy(pathU).multiplyScalar(cb).addScaledVector(pathR, sb);
    // Crisp AoA along canopy-up + tiny sideslip along right wing
    const ca = Math.cos(aoa), sa = Math.sin(aoa), sb2 = Math.sin(beta);
    fJet.copy(Vdir).multiplyScalar(ca).addScaledVector(bU, sa).addScaledVector(bR, sb2).normalize();
    rJet.crossVectors(fJet, bU);
    if (rJet.lengthSq() < 1e-6) rJet.copy(bR);
    rJet.normalize();
    uJet.crossVectors(rJet, fJet).normalize();
    // Three.js aircraft body frame: +X right, +Y up, -Z forward
    tmp1.copy(fJet).negate();
    m4.makeBasis(rJet, uJet, tmp1);
    Q.setFromRotationMatrix(m4);
  }

  const frameAt = s => { course.at(s, frame); return frame; };

  function eyeFromCG(cgPos, quat, dst) {
    cgW.copy(CG).applyQuaternion(quat);
    return dst.copy(cgPos).sub(cgW);
  }

  function reset(s = 0, lat = 0, v = VCRUISE, up = 30) {
    course.at(s, frame);
    const maxUp = Math.max(6, frame.ceil - frame.floor - 6);
    const safeUp = clamp(up, 4, maxUp);
    eyeP.copy(frame.pos).addScaledVector(frame.right, lat);
    eyeP.y = frame.floor + safeUp;

    const hdg = Math.atan2(frame.tan.x, -frame.tan.z);
    const gam = clamp(Math.asin(clamp(frame.tan.y, -1, 1)), -28 * D, 28 * D);
    const cg = Math.cos(gam);
    Vdir.set(Math.sin(hdg) * cg, Math.sin(gam), -Math.cos(hdg) * cg).normalize();
    aimDir.copy(Vdir);

    speed = clamp(v, VMIN, V_DIVE_CAP);
    speed0 = speed;
    bank = 0; rollRate = 0; manualHold = 0;
    aoa = 0; beta = 0;
    aimLeadX = 0; aimLeadY = 0;
    brakeS = 0; boostS = 1; longAccel = 0; turnMag = 0;
    acc = 0; dead = 0; scrapeT = 0; scrapeSide = 0;
    lastSx = lastSy = lastRollIn = 0;
    bodyPitchRate = bodyYawRate = 0;
    pressT = pressDir = rolled = barrelTo = barrelDir = corkX = corkY = ease = 0; state.rolling = 0; omS.set(0, 0, 0); swing.set(0, 0, 0); swing0.set(0, 0, 0);

    buildAttitude();
    cgW.copy(CG).applyQuaternion(Q);
    P.copy(eyeP).add(cgW);
    V.copy(Vdir).multiplyScalar(speed);

    P0.copy(P); Q0.copy(Q); V0.copy(V); Vdir0.copy(Vdir); aimDir0.copy(aimDir);
    forget();
    collider.query(centre, eyeP, out);

    state.s = out.s;
    state.lat = out.lat;
    state.boost = 1;
    state.scraping = false;
    state.side = 0;
    state.accel = 0;
    state.braking = 0;
    state.lookBack = false;
    state.inverted = false;
    state.bank = 0;
    state.turnRate = 0;
    write(1);
  }

  function respawn() {
    // Place back on the course line slightly before the crash so race.js distance delta stays valid (< 300 m)
    const backS = state.s > 150 ? state.s - 95 : course.wrap(state.s - 30);
    course.at(backS, frame);
    const clearH = Math.max(12, frame.ceil - frame.floor);
    const safeUp = Math.min(26, clearH * 0.45);
    reset(backS, 0, 400, safeUp);
    ctx.emit('viewcut');
  }

  function step(h) {
    P0.copy(P); Q0.copy(Q); V0.copy(V); Vdir0.copy(Vdir); aimDir0.copy(aimDir); speed0 = speed; swing0.copy(swing);

    if (dead > 0) {
      dead -= h;
      state.boost = 0;
      state.scraping = false;
      state.side = 0;
      state.braking = 0;
      state.accel = 0;
      state.turnRate = 0;
      V.set(0, 0, 0);
      if (dead <= 0) respawn();
      return;
    }

    const I = ctx.input;
    const flying = ctx.game.state === 'playing';
    const sx = flying ? clamp(I.stick?.x || 0, -1, 1) : 0;
    const sy = flying ? clamp(I.stick?.y || 0, -1, 1) : 0;
    const rollIn = flying ? clamp(I.pedals || 0, -1, 1) : 0;
    const brakeCmd = flying ? clamp(Math.max(I.raw?.brake || 0, I.raw?.down || 0, I.brake || 0), 0, 1) : 0;
    state.lookBack = flying && !!(I.raw?.lookBack || I.lookBack);
    lastSx = sx; lastSy = sy; lastRollIn = rollIn;

    // 1. Brake & thrust smoothing (full thrust by default; <50 ms brake response; 0.12 s relight visual)
    brakeS += (brakeCmd - brakeS) * (1 - Math.exp(-h / 0.025));
    const litTarget = brakeCmd > 0.25 ? 0 : 1;
    boostS += (litTarget - boostS) * (1 - Math.exp(-h / 0.045));
    state.boost = boostS;
    state.braking = brakeS;

    // Query course state at current pilot eye for light assist
    eyeFromCG(P, Q, eyeP);
    collider.query(centre, eyeP, out);
    state.s = out.s;
    state.lat = out.lat;

    // 2. Build leading aim direction (aimDir) from stick + light ground/edge assist
    const hdgV = Math.atan2(Vdir.x, -Vdir.z);
    const gamV = Math.asin(clamp(Vdir.y, -1, 1));
    let targetLeadX = sx * MAX_LEAD_X;
    let targetLeadY;

    if (flying) {
      // Help that knows the course: hands off, the jet keeps its height over the ground and takes part of each bend.
      // Steering takes over: the help fades with the stick, and never holds the jet back from where the player points it.
      const help = Math.min(1, 2 * clamp(state.assist, 0, 1)), far = speed * HELP_AHEAD;
      const upNow = clamp(eyeP.y - frameAt(state.s).floor, HELP_LOW, Math.max(HELP_LOW, (frame.ceil - frame.floor) * 0.55));
      course.at(state.s + far, frame);
      const latTo = clamp(state.lat, -0.55 * frame.halfW, 0.55 * frame.halfW), tx = frame.pos.x + frame.right.x * latTo - eyeP.x, tz = frame.pos.z + frame.right.z * latTo - eyeP.z;
      const toX = clamp(wrapA(Math.atan2(tx, -tz) - hdgV) * HELP_GAIN, -MAX_LEAD_X, MAX_LEAD_X);
      targetLeadX += toX * help * HELP_X * (toX * sx < 0 ? 1 - Math.min(1, Math.abs(sx) * 1.5) : 1 - 0.5 * Math.abs(sx));
      const gamTo = clamp(Math.atan2(frame.floor + upNow - eyeP.y, Math.hypot(tx, tz)), -MAX_PITCH, MAX_PITCH);
      const gamTarget = clamp(sy * MAX_PITCH + gamTo * help * HELP_Y * (1 - 0.6 * Math.abs(sy)), -PITCH_LIMIT, PITCH_LIMIT);
      targetLeadY = clamp(gamTarget - gamV, -MAX_LEAD_Y, MAX_LEAD_Y);

      const assist = clamp(state.assist, 0, 1);
      if (assist > 0) {
        const steerMag = Math.min(1, Math.hypot(sx, sy));
        const quiet = 1 - Math.min(1, steerMag * 1.4);

        // Soft ground avoidance (only when descending low and not intentionally diving hard)
        if (out.up < 16 && Vdir.y < -0.02 && sy > -0.3) {
          const gW = assist * smoothstep(16, 4, out.up) * (1 - clamp(-sy / 0.3, 0, 1));
          const needed = Math.max(0, 0.06 - gamV);
          targetLeadY = Math.max(targetLeadY, Math.min(MAX_LEAD_Y, needed * gW + 0.08 * gW));
        }

        // Soft open-edge / ceiling band push (collider.out.soft is 0 inside tunnel & canyon walls)
        if (out.soft > 0.001) {
          buildPathBasis(Vdir, pathR, pathU);
          const pushH = out.push.dot(pathR);
          const pushV = out.push.y;
          const wEdge = assist * out.soft * (0.22 + 0.78 * quiet);
          targetLeadX += pushH * 0.18 * wEdge;
          if (pushV < 0 && sy < 0.3) targetLeadY += pushV * 0.16 * wEdge;
        }
      }
    } else {
      // Non-playing (post-finish / menu attract): fly calmly along centerline
      course.at(state.s + speed * 0.35, frame);
      const lineHdg = Math.atan2(frame.tan.x, -frame.tan.z) - Math.atan(state.lat / 420);
      targetLeadX = clamp(wrapA(lineHdg - hdgV), -MAX_LEAD_X, MAX_LEAD_X);
      const wantGam = clamp(Math.atan2(frame.floor + 28 - eyeP.y, speed * 0.55), -20 * D, 20 * D);
      targetLeadY = clamp(wantGam - gamV, -MAX_LEAD_Y, MAX_LEAD_Y);
    }

    targetLeadX = clamp(targetLeadX, -MAX_LEAD_X, MAX_LEAD_X);
    targetLeadY = clamp(targetLeadY, -MAX_LEAD_Y, MAX_LEAD_Y);

    const kAim = 1 - Math.exp(-h / 0.05);
    aimLeadX += (targetLeadX - aimLeadX) * kAim;
    aimLeadY += (targetLeadY - aimLeadY) * kAim;

    const aimHdg = hdgV + aimLeadX;
    const aimGam = clamp(gamV + aimLeadY, -PITCH_LIMIT, PITCH_LIMIT);
    const cAim = Math.cos(aimGam);
    aimDir.set(Math.sin(aimHdg) * cAim, Math.sin(aimGam), -Math.cos(aimHdg) * cAim).normalize();

    // 3. Steer velocity direction Vdir toward aimDir (zero gravity sag, positive-G vs negative-G asymmetry)
    buildPathBasis(Vdir, pathR, pathU);
    const cb0 = Math.cos(bank), sb0 = Math.sin(bank);
    bR.copy(pathR).multiplyScalar(cb0).addScaledVector(pathU, -sb0);
    bU.copy(pathU).multiplyScalar(cb0).addScaledVector(pathR, sb0);

    prevVdir.copy(Vdir);
    const dotVA = clamp(Vdir.dot(aimDir), -1, 1);
    const errAng = Math.acos(dotVA);

    if (errAng > 1e-6) {
      errV.copy(aimDir).addScaledVector(Vdir, -dotVA).normalize();
      const uComp = errV.dot(bU);
      const rComp = errV.dot(bR);
      const uAuth = uComp >= 0 ? 1.0 : NEG_G_RATIO;
      const gFactor = barrelDir ? 1 : Math.sqrt(uComp * uComp * uAuth * uAuth + rComp * rComp * YAW_RATIO * YAW_RATIO); // steering stays whole through a barrel roll
      const maxOmegaPos = Math.min(MAX_TURN_RATE, MAX_LAT_G / Math.max(speed, 200)) * (1 + BRAKE_TURN * brakeS);
      const omegaCmd = Math.min(maxOmegaPos * gFactor, errAng * STEER_GAIN);
      rotAxis.crossVectors(Vdir, aimDir).normalize().multiplyScalar(omegaCmd);
    } else rotAxis.set(0, 0, 0);
    omS.lerp(rotAxis, 1 - Math.exp(-h / TAU_TURN));
    const omAbs = omS.length();
    if (omAbs > 1e-6) {
      rotAxis.copy(omS).divideScalar(omAbs);
      qRot.setFromAxisAngle(rotAxis, omAbs * h);
      Vdir.applyQuaternion(qRot).normalize();
    }

    // Hard pitch clamp so velocity never goes straight vertical
    if (Math.abs(Vdir.y) > Math.sin(PITCH_LIMIT)) {
      const syLim = Math.sign(Vdir.y) * Math.sin(PITCH_LIMIT);
      const hLen = Math.hypot(Vdir.x, Vdir.z) || 1;
      const hScale = Math.cos(PITCH_LIMIT) / hLen;
      Vdir.set(Vdir.x * hScale, syLim, Vdir.z * hScale).normalize();
    }

    // Actual angular velocity of velocity vector
    omegaV.crossVectors(prevVdir, Vdir).divideScalar(h);
    turnMag = omegaV.length();
    state.turnRate = turnMag;

    // 4. Longitudinal speed physics (feel.md section 1.3 & 7)
    const sinGam = clamp(Vdir.y, -1, 1);
    const vRatio = Math.max(0, speed / VMAX);
    const dragFrac = Math.pow(vRatio, DRAG_EXP);
    const aThrustNet = A_THRUST * (1 - dragFrac) - CLIMB_LAPSE * Math.max(0, sinGam);
    const aBrakeNet = -A_BRAKE - 0.12 * A_THRUST * Math.max(0, dragFrac - 0.5);
    // The throttle eases off by itself ahead of a bend taken much too fast; the brake still slows harder and turns tighter
    let easeTo = 0;
    const pace = course.samples?.speed;
    if (flying && pace) {
      let v = 1e9;
      for (let d = 60; d <= 420; d += 60) v = Math.min(v, pace[((course.wrap(state.s + d) / course.DS) | 0) % course.n]);
      easeTo = EASE * Math.min(1, 2 * clamp(state.assist, 0, 1)) * clamp((speed / v - EASE_FROM) / 0.16, 0, 1);
    }
    ease += (easeTo - ease) * (1 - Math.exp(-h / 0.15));
    const aProp = aThrustNet + (aBrakeNet - aThrustNet) * Math.max(brakeS, ease);
    const aGrav = -G_EFF * sinGam;
    const turnLoad = clamp(turnMag / MAX_TURN_RATE, 0, 1.0);
    const aTurn = -TURN_DRAG * turnLoad * turnLoad;

    longAccel = aProp + aGrav + aTurn;
    speed = clamp(speed + longAccel * h, VMIN, V_DIVE_CAP);
    state.accel = longAccel;

    // 5. Roll: a tap is a whole barrel roll, a hold rolls by hand, otherwise the wings follow the aim point
    const pressing = Math.abs(rollIn) > 0.05;
    if (pressing) {
      if (!pressDir) pressT = 0;
      pressDir = Math.sign(rollIn); pressT += h;
      if (pressT > TAP && barrelDir) { barrelDir = 0; }
    } else if (pressDir) {
      if (pressT <= TAP) { // once round from here, back to where the wings want to be
        manualHold = 0;
        const from = barrelDir === pressDir ? barrelTo : 2 * Math.PI * Math.round(rolled / (2 * Math.PI));
        barrelTo = from + pressDir * 2 * Math.PI;
        if (barrelDir !== pressDir) { corkX = corkY = 0; corkFrom = rolled; }
        barrelDir = pressDir;
      }
      pressDir = 0;
    }
    const wings = clamp(Math.atan(aimLeadX * 9.5) * 1.12, -AUTO_BANK_MAX, AUTO_BANK_MAX);
    if (pressing && !barrelDir) {
      rollRate += (rollIn * MAX_ROLL_RATE - rollRate) * (1 - Math.exp(-h / TAU_ROLL));
      manualHold = pressT > TAP ? 1.8 : 0;
    } else if (manualHold > 0 && !barrelDir) {
      const inverted = Math.abs(bank) > 105 * D;
      if (inverted && sy < -0.2) manualHold = Math.max(manualHold, 0.35); // stays inverted while pulling down over a crest
      else if (!inverted && Math.abs(sx) > 0.55) manualHold = 0; // a strong turn hands back to the auto-bank
      else manualHold = Math.max(0, manualHold - h);
      rollRate += (0 - rollRate) * (1 - Math.exp(-h / TAU_ROLL));
    } else {
      const to = barrelDir ? barrelTo + wings - rolled : wrapA(wings - bank), top = barrelDir ? BARREL_RATE : MAX_ROLL_RATE;
      const kick = clamp(BANK_W * BANK_W * to - 2 * BANK_W * rollRate, -ROLL_ACC, ROLL_ACC);
      rollRate = clamp(rollRate + kick * h, -top, top);
      if (barrelDir && Math.abs(to) < 0.12) barrelDir = 0;
    }
    rolled += rollRate * h;
    bank = wrapA(bank + rollRate * h);
    // the corkscrew: over the top and back onto the line. It starts and ends at rest.
    let cx = 0, cy = 0;
    if (barrelDir) {
      const p = clamp((rolled - corkFrom) / (barrelTo - corkFrom), 0, 1), th = 2 * Math.PI * p * p * (3 - 2 * p);
      cx = Math.sin(th) * BARREL_R * barrelDir; cy = (1 - Math.cos(th)) * BARREL_R;
    }
    const kCork = barrelDir ? 1 : 1 - Math.exp(-h / 0.12), dx = (cx - corkX) * kCork, dy = (cy - corkY) * kCork;
    corkX += dx; corkY += dy;
    P.addScaledVector(pathR, dx).addScaledVector(pathU, dy);
    swing.copy(pathR).multiplyScalar(corkX).addScaledVector(pathU, corkY);
    state.rolling = barrelDir ? 1 : 0;
    state.bank = bank;
    state.inverted = Math.abs(bank) > 90 * D;

    // 6. Crisp AoA (2..4 deg along canopy-up) & near-zero sideslip (< 1 deg)
    buildPathBasis(Vdir, pathR, pathU);
    const cb = Math.cos(bank), sb = Math.sin(bank);
    bR.copy(pathR).multiplyScalar(cb).addScaledVector(pathU, -sb);
    bU.copy(pathU).multiplyScalar(cb).addScaledVector(pathR, sb);

    bodyPitchRate = omegaV.dot(bR);
    bodyYawRate = omegaV.dot(bU);
    const targetAoa = clamp(bodyPitchRate * TAU_VEL, MIN_AOA, MAX_AOA);
    const targetBeta = clamp(-bodyYawRate * 0.014, -MAX_BETA, MAX_BETA);
    const kAero = 1 - Math.exp(-h / 0.045);
    aoa += (targetAoa - aoa) * kAero;
    beta += (targetBeta - beta) * kAero;

    buildAttitude();

    // 7. Integrate CG position and resolve multi-probe collisions
    V.copy(Vdir).multiplyScalar(speed);
    P.addScaledVector(V, h);
    eyeFromCG(P, Q, eyeP);

    let maxDepth = 0, maxInto = 0, hitSide = 0, hitWhat = '';
    let crashHit = false;
    hitNorm.set(0, 1, 0);
    sumPush.set(0, 0, 0);

    for (let k = 0; k < PROBES.length; k++) {
      probeW.copy(PROBES[k]).applyQuaternion(Q).add(eyeP);
      collider.query(tracks[k], probeW, out, h);
      if (!out.hit) continue;

      const vnInto = Math.max(out.into, -Vdir.dot(out.normal));
      // Combine perpendicular pushes (e.g. floor + wall corner) without over-pushing along the same normal
      const along = sumPush.dot(out.normal);
      if (out.depth > along) sumPush.addScaledVector(out.normal, out.depth - along);

      if (out.depth > maxDepth) {
        maxDepth = out.depth;
        hitNorm.copy(out.normal);
        hitSide = out.side;
        hitWhat = out.what;
      }
      if (vnInto > maxInto) maxInto = vnInto;

      const isSolid = out.what === 'portal' || out.what === 'arch' || out.what === 'spire' || out.what === 'rock' || out.what === 'post' || out.what === 'obstacle';
      const isSoftWall = out.what === 'edge' || out.what === 'ceil';
      if (!isSoftWall) {
        if ((isSolid && (vnInto > 0.36 || out.depth > 2.6)) || (!isSolid && vnInto > 0.50)) {
          crashHit = true;
        }
      }
    }

    // Also test CG / pilot-eye centre probe so jet can never slip out between probes
    collider.query(centre, eyeP, out, h);
    if (out.hit) {
      const vnInto = Math.max(out.into, -Vdir.dot(out.normal));
      const along = sumPush.dot(out.normal);
      if (out.depth > along) sumPush.addScaledVector(out.normal, out.depth - along);
      if (out.depth > maxDepth) {
        maxDepth = out.depth;
        hitNorm.copy(out.normal);
        hitSide = out.side;
        hitWhat = out.what;
      }
      if (vnInto > maxInto) maxInto = vnInto;
      const isSolid = out.what === 'portal' || out.what === 'arch' || out.what === 'spire' || out.what === 'rock' || out.what === 'post' || out.what === 'obstacle';
      const isSoftWall = out.what === 'edge' || out.what === 'ceil';
      if (!isSoftWall && ((isSolid && (vnInto > 0.36 || out.depth > 2.6)) || (!isSolid && vnInto > 0.50))) {
        crashHit = true;
      }
    }

    scrapeT = Math.max(0, scrapeT - h);

    if (maxDepth > 0) {
      if (crashHit && flying) {
        // Head-on crash: 1 s burst, hide jet via ac.crashed, respawn on line
        P.add(sumPush);
        eyeFromCG(P, Q, eyeP);
        dead = 1.0;
        speed = 0;
        V.set(0, 0, 0);
        state.boost = 0;
        state.scraping = false;
        state.side = 0;
        crashEvt.pos.copy(eyeP);
        ctx.emit('run:crash', crashEvt);
        return;
      }

      // Scrape / glancing deflection: push cleanly out, bleed speed, deflect tangent, never stick
      P.add(sumPush).addScaledVector(hitNorm, 0.15);
      const vn = Vdir.dot(hitNorm);
      if (vn < 0) {
        Vdir.addScaledVector(hitNorm, -vn + 0.08).normalize();
        // Clamp pitch after deflection
        if (Math.abs(Vdir.y) > Math.sin(PITCH_LIMIT)) {
          const syLim = Math.sign(Vdir.y) * Math.sin(PITCH_LIMIT);
          const hLen = Math.hypot(Vdir.x, Vdir.z) || 1;
          const hScale = Math.cos(PITCH_LIMIT) / hLen;
          Vdir.set(Vdir.x * hScale, syLim, Vdir.z * hScale).normalize();
        }
      }
      // Dampen aim lead pushing into the wall so jet glides smoothly along it
      omS.multiplyScalar(0.65);
      aimLeadX *= 0.65;
      aimLeadY *= 0.65;
      if (hitWhat !== 'edge' && hitWhat !== 'ceil') {
        speed = Math.max(VMIN, speed - (75 + 95 * maxInto) * h);
        scrapeT = 0.20;
        scrapeSide = hitSide;
      }
      V.copy(Vdir).multiplyScalar(speed);
      buildAttitude();
      eyeFromCG(P, Q, eyeP);
    }

    // Final world-containment guard: guarantee pilot eye is strictly inside course bounds and finite
    for (let pass = 0; pass < 2; pass++) {
      collider.query(centre, eyeP, out);
      if (!out.hit) break;
      P.addScaledVector(out.normal, out.depth + 0.25);
      const vn = Vdir.dot(out.normal);
      if (vn < 0) Vdir.addScaledVector(out.normal, -vn + 0.12).normalize();
      V.copy(Vdir).multiplyScalar(speed);
      eyeFromCG(P, Q, eyeP);
    }

    // NaN guard
    if (!Number.isFinite(P.x) || !Number.isFinite(P.y) || !Number.isFinite(P.z) || !Number.isFinite(speed)) {
      respawn();
      return;
    }

    state.s = out.s;
    state.lat = out.lat;
    state.scraping = scrapeT > 0;
    state.side = scrapeT > 0 ? scrapeSide : 0;
  }

  function write(alpha) {
    const a = clamp(alpha, 0, 1);
    tmp1.lerpVectors(P0, P, a);
    ac.quat.slerpQuaternions(Q0, Q, a).normalize();
    eyeFromCG(tmp1, ac.quat, ac.pos);
    ac.vel.lerpVectors(V0, V, a);

    // Publish interpolated aim & FPM world points for HUD and camera (zero allocations)
    state.aimDir.lerpVectors(aimDir0, aimDir, a).normalize();
    state.swing.lerpVectors(swing0, swing, a);
    state.velDir.lerpVectors(Vdir0, Vdir, a).normalize();
    state.aim.copy(tmp1).addScaledVector(state.aimDir, 500);
    state.fpm.copy(tmp1).addScaledVector(state.velDir, 500);

    ac.stick.set(clamp(lastSx + lastRollIn * 0.5, -1, 1), lastSy);
    ac.pedals = lastRollIn;
    ac.throttle = dead > 0 ? 0 : 1 - 0.65 * brakeS;
    ac.afterburner = dead > 0 ? 0 : state.boost;
    ac.brake = brakeS;
    ac.gear = 0;
    ac.crashed = dead > 0;
    ac.autopilot = false;

    const sp = speed0 + (speed - speed0) * a;
    ac.g = dead > 0 ? 1 : clamp(1 + (bodyPitchRate * sp) / 9.80665, -4, 30);
    ac.gx = dead > 0 ? 0 : longAccel / 9.80665;
    const fast = smoothstep(340, 600, sp);
    const turnLoad = clamp(turnMag / MAX_TURN_RATE, 0, 1);
    // fx.js emits scrape sparks when ac.buffet > 0.55; keep clean flight <= 0.45 and scraping >= 0.72
    ac.buffet = dead > 0 ? 0 : (state.scraping ? 0.78 : clamp(0.04 + 0.16 * fast + 0.15 * brakeS + 0.10 * turnLoad, 0, 0.45));
    ac.omega.set(bodyPitchRate, bodyYawRate, -rollRate);

    deriveState(ctx);
  }

  return {
    state,
    reset,
    get assist() { return state.assist; },
    set assist(v) { state.assist = clamp(Number(v) || 0, 0, 1); },
    update(dt) {
      if (!(dt > 0)) return;
      acc = Math.min(0.25, acc + dt);
      while (acc >= H - 1e-9) {
        step(H);
        acc -= H;
        if (acc < 0) acc = 0;
      }
      write(acc / H);
    },
  };
}
