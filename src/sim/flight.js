// Owner: sim. F-35A flight model: 120 Hz fixed step with interpolation, public-data aero (docs/cockpit-airframe.md C), fly-by-wire on top.
// create(ctx) -> { update(dt), reset(preset), ap, assist }.  Reads ctx.input (stick, pedals, ab, brake, gearCmd), ac.throttleCmd. Writes every ctx.ac field.
//  - ac.pos is the PILOT EYE; the jet rotates about its centre of gravity 5.9 m behind it.
//  - Anything outside may write ac.pos/quat/vel/throttle/afterburner/gear directly (test poses, respawn): the model notices and re-trims.
//  - Emits 'crash' {pos, kind:'sea'|'ground'|'carrier'}, 'gcas' {on}, 'sonic'.
import * as THREE from 'three';
const { clamp, smoothstep, lerp } = THREE.MathUtils;
const D = Math.PI / 180, G = 9.80665, H = 1 / 120, S = 42.7, DRY = 12100;
export const CG = new THREE.Vector3(0, -.95, 5.87); // centre of gravity in body frame

const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
export function deriveState(ctx) { // recompute the derived fields from pos/quat/vel
  const a = ctx.ac, f = _f.set(0, 0, -1).applyQuaternion(a.quat), r = _r.set(1, 0, 0).applyQuaternion(a.quat), u = _u.set(0, 1, 0).applyQuaternion(a.quat);
  a.heading = (Math.atan2(f.x, -f.z) + Math.PI * 2) % (Math.PI * 2); a.pitch = Math.asin(clamp(f.y, -1, 1)); a.roll = Math.atan2(-r.y, u.y);
  a.tas = a.vel.length(); if (a.tas > .5) a.gammaDir.copy(a.vel).divideScalar(a.tas); else a.gammaDir.copy(f);
  const at = atmos(a.pos.y); a.mach = a.tas / at.c; a.ias = a.tas * Math.sqrt(at.rho / 1.225); a.altMSL = a.pos.y; a.vs = a.vel.y;
  a.altAGL = a.pos.y - Math.max(0, ctx.sys.terrain?.heightAt(a.pos.x, a.pos.z) ?? 0);
  a.aoa = Math.atan2(-a.gammaDir.dot(u), a.gammaDir.dot(f)); a.beta = Math.asin(clamp(a.gammaDir.dot(r), -1, 1));
}
// ISA. Returns a shared object.
const _at = { rho: 1.225, c: 340.3, p: 101325, T: 288.15 };
function atmos(h) {
  h = clamp(h, 0, 24000);
  if (h < 11000) { _at.T = 288.15 - .0065 * h; _at.p = 101325 * Math.pow(_at.T / 288.15, 5.2559); } else { _at.T = 216.65; _at.p = 22632 * Math.exp(-(h - 11000) / 6341.6); }
  _at.rho = _at.p / (287.053 * _at.T); _at.c = Math.sqrt(1.4 * 287.053 * _at.T); return _at;
}
// piecewise-linear table
const tab = (xs, ys) => x => { let i = 1; const n = xs.length; if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1]; while (x > xs[i]) i++; return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]); };
const CD0 = tab([0, .8, .9, .95, 1, 1.05, 1.1, 1.2, 1.4, 1.6], [.0165, .0165, .019, .026, .0365, .0445, .048, .049, .0475, .047]);
const KI = tab([0, .8, 1, 1.2, 1.6], [.15, .15, .185, .28, .42]);
const clRaw = d => (d <= 18 ? .063 * d : d <= 40 ? 1.134 + .04 * (d - 18) - .0009 * (d - 18) ** 2 : 1.58 * Math.cos((d - 40) * D) * (1 - .008 * (d - 40))) + .12 * smoothstep(d, 9, 16); // manoeuvre flaps
const CLT = new Float32Array(181); for (let i = 0; i <= 180; i++) CLT[i] = clRaw(i * .5); // 0..90 deg
const CLof = d => { const s = d < 0 ? -1 : 1, x = Math.min(Math.abs(d), 89.9) * 2, i = x | 0; const v = CLT[i] + (CLT[i + 1] - CLT[i]) * (x - i); return s < 0 ? -Math.min(v, .8) : v; };
const IMAX = 80, CLMAX = CLT[IMAX]; // 40 deg
const INV = new Float32Array(201); for (let k = 0, i = 0; k <= 200; k++) { const c = CLMAX * k / 200; while (i < IMAX - 1 && CLT[i + 1] < c) i++; INV[k] = (i + clamp((c - CLT[i]) / (CLT[i + 1] - CLT[i]), 0, 1)) * .5; }
const alphaFor = cl => { const s = cl < 0 ? -1 : 1, x = Math.min(Math.abs(cl) / CLMAX, .9999) * 200, i = x | 0; return s * (INV[i] + (INV[i + 1] - INV[i]) * (x - i)); };
const machCL = M => M < .9 ? 1 / Math.sqrt(1 - .6 * M * M) : M < 1.1 ? 1.395 : 1.2555 / Math.sqrt(M * M - .4); // lift-curve slope vs Mach
const wrap = x => { x = (x + Math.PI) % (2 * Math.PI); return (x < 0 ? x + 2 * Math.PI : x) - Math.PI; };
const appr = (v, t, r) => v < t ? Math.min(t, v + r) : Math.max(t, v - r);

export function create(ctx) {
  const a = ctx.ac, inp = ctx.input;
  const ground = (x, z) => Math.max(0, ctx.sys.terrain?.heightAt(x, z) ?? 0);
  // simulation state (centre of gravity)
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), W = new THREE.Vector3(), P0 = new THREE.Vector3(), Q0 = new THREE.Quaternion(), V0 = new THREE.Vector3(), W0 = new THREE.Vector3();
  const last = { p: new THREE.Vector3(NaN), q: new THREE.Quaternion(), v: new THREE.Vector3(), thr: NaN, ab: NaN, gear: NaN };
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), F = new THREE.Vector3(), vh = new THREE.Vector3(), Lh = new THREE.Vector3(), Sh = new THREE.Vector3(), A = new THREE.Vector3(), Om = new THREE.Vector3(), t1 = new THREE.Vector3(), dq = new THREE.Quaternion(), qi = new THREE.Quaternion();
  let acc = 0, nzc = 1, p = 0, gRef = 0, phiRef = 0, relY = 9, relX = 9, gammaDot = 0, prevGamma = 0, abT = 0, mach0 = .7, time = 0, gS = 1, gxS = 0;
  const gust = { v: 0, l: 0, s: .3 };
  let pAp = 0, brakeS = 0, cloud = 0, mush = false;
  // Autopilot. mode 'hold': keep attitude; 'level': keep heading and height; 'route': fly pts in a loop; 'nav': fly to ctx.waypoints[wpIndex].
  const ap = { mode: 'hold', pts: [], i: 0, speed: 240, clear: 450, bank: 38, hdg: null, alt: null, loop: true };
  const gcas = { on: false, t: 0, warn: false, calm: 0 }, pull = { type: 'pullup', dir: new THREE.Vector3(0, 1, 0), t: 2, id: 'gcas' };

  function sync() { // outside world moved the jet: take over its state and trim it
    Q.copy(a.quat).normalize(); V.copy(a.vel); P.copy(CG).applyQuaternion(Q).add(a.pos);
    X.set(1, 0, 0).applyQuaternion(Q); Y.set(0, 1, 0).applyQuaternion(Q); F.set(0, 0, -1).applyQuaternion(Q);
    const sp = V.length(); if (sp < 1) V.copy(F).multiplyScalar(1); vh.copy(V).normalize();
    if (sp > 60 && vh.dot(F) > .99996) { // velocity straight along the nose: give it the angle of attack that carries the jet, keep the attitude
      const at = atmos(P.y), q = .5 * at.rho * sp * sp, al = alphaFor(clamp(levelNz(Y.y, Math.sqrt(Math.max(0, 1 - F.y * F.y))) * (DRY + a.fuelKg) * G / (q * S * machCL(sp / at.c)), -.6, 1.2)) * D;
      V.copy(F).multiplyScalar(Math.cos(al)).addScaledVector(Y, -Math.sin(al)).multiplyScalar(sp); vh.copy(V).normalize();
    }
    W.set(0, 0, 0); p = 0; frame(); nzc = levelNz(Lh.y, cosG()); gRef = Math.asin(clamp(vh.y, -1, 1)); prevGamma = gRef; gammaDot = 0; phiRef = bank(); relX = relY = 9;
    P0.copy(P); Q0.copy(Q); V0.copy(V); W0.copy(W); acc = 0; gS = nzc; gxS = 0; a.crashed = false; gcas.on = gcas.warn = false; gcas.t = 0; ap.hdg = null; mach0 = V.length() / atmos(P.y).c; brakeS = a.brake; mush = false; abT = 0;
  }
  const cosG = () => Math.sqrt(Math.max(1e-6, 1 - vh.y * vh.y));
  // load factor that keeps the flight path from curving vertically: 1/cos(bank) up to about 76 deg, then plain gravity compensation
  function levelNz(ly, cg) { const cphi = clamp(ly / Math.max(cg, .05), -1, 1), w = smoothstep(cphi, .1, .24); return w > 0 ? lerp(ly, cg / Math.max(cphi, .23), w) : ly; }
  const holdW = () => smoothstep(Lh.y / cosG(), .1, .24) * smoothstep(cosG(), .3, .6);
  const bank = () => Math.atan2(-Sh.y, Lh.y);
  function frame() { // axes: Lh lift direction, Sh side direction, both normal to the velocity
    X.set(1, 0, 0).applyQuaternion(Q); Y.set(0, 1, 0).applyQuaternion(Q); F.set(0, 0, -1).applyQuaternion(Q); vh.copy(V).normalize(); Lh.crossVectors(X, vh).normalize(); Sh.crossVectors(vh, Lh);
  }
  const n1 = (t, k) => Math.sin(t * 1.9 + k) * .4 + Math.sin(t * 4.3 + k * 2.1) * .3 + Math.sin(t * 7.7 + k * 3.7) * .2 + Math.sin(t * 13.1 + k * 5.3) * .1;

  function step(h) {
    time += h; const m = DRY + a.fuelKg, auto = a.autopilot || gcas.on, at = atmos(P.y), sp = Math.max(V.length(), 1), M = sp / at.c, q = .5 * at.rho * sp * sp, ias = sp * Math.sqrt(at.rho / 1.225);
    frame();
    const cg = cosG(), gam = Math.asin(clamp(vh.y, -1, 1)), phi = bank(), vx = vh.dot(X), al = Math.atan2(-vh.dot(Y), vh.dot(F)), ald = al / D, be = Math.asin(clamp(vx, -1, 1));
    gammaDot = lerp(gammaDot, (gam - prevGamma) / h, .1); prevGamma = gam;
    // --- pilot commands
    let sx = auto ? 0 : inp.stick?.x || 0, sy = auto ? 0 : inp.stick?.y || 0; const ped = auto ? 0 : inp.pedals || 0;
    const mcl = machCL(M), nPerCL = q * S * mcl / (m * G);
    // angle-of-attack limiter: 30 deg in normal flight, opening to 50 deg when slow
    const aMax = gcas.on ? 28 : lerp(30, 50, 1 - smoothstep(ias, 95, 140)), nAv = nPerCL * CLof(Math.min(aMax, 40));
    const n0 = levelNz(Lh.y, cg), hw = holdW();
    // --- pitch: stick commands load factor; released, it holds the flight path
    let want;
    if (Math.abs(sy) > .02 && !gcas.on) { relY = 0; if (ias > 125) mush = false; want = sy > 0 ? lerp(n0, 8.9, sy) : lerp(n0, -2.6, -sy); gRef = gam; }
    else {
      relY += h; if (!auto && (relY < .45 || hw < .5)) gRef = gam + gammaDot * .12;
      if (!auto && Math.abs(gRef) < 1.3 * D) gRef = appr(gRef, 0, .6 * D * h);
      if (!auto && ald > 14) { gRef = lerp(gRef, gam, 1 - Math.exp(-h * 1.5)); if (ias < 100) mush = true; } // too slow to hold the path: let it sink instead of stalling
      if (!auto && mush && ias > 118) { gRef = appr(gRef, .02, 14 * D * h); if (gam > -.02) mush = false; } // flying again: ease back to level
      const lim = auto ? 1.6 : 1.1;
      want = n0 + hw * clamp((gRef - gam) * 1.5 * sp / (G * Math.max(.35, Lh.y / cg)), -lim, lim);
      if (gcas.on) want = Math.abs(phi) > 1.2 ? Math.max(1, n0) : Math.min(7, nAv);
      else want = Math.min(want, nPerCL * CLof(16)); // hands-off never goes near the stall
    }
    nzc = appr(nzc, want, (want > nzc ? 11 : 15) * h);
    const cmdN = clamp(nzc, -3, 9), T = thrust(at, M);
    const clq = (cmdN - T * Math.sin(al) / (m * G)) / nPerCL;
    const aCap = sy > .9 ? aMax : Math.min(aMax, 34);
    let ac = clamp(clq > CLMAX * .995 ? aCap : alphaFor(clq), -14, aCap) * D;
    // --- roll: rate command, bank hold when released
    let pw;
    const pMax = 200 * D * clamp(q / 11000, .28, 1) * (1 - .6 * smoothstep(ald, 12, 35)) * (1 - .3 * clamp((nzc - 1) / 8, 0, 1));
    if (gcas.on) pw = clamp(-phi * 3.2, -pMax, pMax);
    else if (Math.abs(sx) > .02) { relX = 0; pw = sx * pMax; phiRef = phi; }
    else {
      relX += h; if (!auto && (Math.abs(p) > .16 && relX < .6 || cg < .35)) phiRef = phi + p * .06;
      if (!auto && Math.abs(phiRef) < 7 * D) phiRef = appr(phiRef, 0, 5 * D * h);
      const lim = auto ? pAp || .6 : .5; pw = cg < .35 ? 0 : clamp(wrap(phiRef - phi) * 2.6, -lim, lim);
    }
    const tr = lerp(.19, .11, clamp(q / 20000, 0, 1)), stop = Math.abs(pw) < Math.abs(p) ? 34 : 15; // roll inertia: first order with an acceleration ceiling, stops harder than it starts
    p += clamp((pw - p) / tr, -stop, stop) * h;
    // --- forces (gust adds to the aerodynamic angles only)
    const ga = ald + gust.v / sp / D, gb = be + gust.l / sp, CL = CLof(clamp(ga, -30, 80)) * mcl, sa = Math.sin(al);
    let CD = CD0(M) + KI(M) * CL * CL + .22 * Math.max(0, Math.abs(CL) - .45) ** 2 + a.gear * .022 + brakeS * .15;
    if (ga > 30) CD = lerp(CD, 2 * Math.sin(ga * D) ** 2, smoothstep(ga, 30, 40));
    CD += Math.max(0, ias - 358) ** 2 * 4e-5 + Math.max(0, M - 1.58) ** 2 * 6; // placard: 700 KCAS, Mach 1.6
    CD += 1.1 * gb * gb;
    const L = q * S * CL, Dr = q * S * CD, Y1 = -q * S * 1.5 * gb;
    A.copy(Lh).multiplyScalar(L / m).addScaledVector(vh, -Dr / m).addScaledVector(Sh, Y1 / m).addScaledVector(F, T / m);
    const nzNow = A.dot(Y) / G, gxNow = A.dot(F) / G; A.y -= G;
    gS += (nzNow - gS) * Math.min(1, h * 25); gxS += (gxNow - gxS) * Math.min(1, h * 12);
    // --- rates: follow the curving path, then correct alpha and sideslip, then roll about the velocity vector (auto-coordinated)
    Om.crossVectors(vh, A).divideScalar(sp); qi.copy(Q).conjugate(); Om.applyQuaternion(qi);
    t1.copy(vh).applyQuaternion(qi);
    const slow = 1 - smoothstep(ias, 90, 170), bc = -ped * lerp(3.2, 9, slow) * D;
    Om.x += clamp(5.2 * (ac - al), -.75, .75); Om.y += clamp(-2.6 * (be - bc), -.5, .5);
    Om.addScaledVector(t1, p + ped * 28 * D * slow * smoothstep(ald, 15, 32));
    const hiq = clamp(q / 9000, .35, 1), k = Math.min(1, h * 15 * hiq); W.x += (Om.x - W.x) * k; W.y += (Om.y - W.y) * k; W.z += (Om.z - W.z) * k;
    // --- integrate
    V.addScaledVector(A, h); P.addScaledVector(V, h);
    const w = W.length(); if (w > 1e-7) { const s = Math.sin(w * h / 2) / w; dq.set(W.x * s, W.y * s, W.z * s, Math.cos(w * h / 2)); Q.multiply(dq).normalize(); }
    // --- engine: spool, afterburner light-off, fuel
    let tc = clamp(a.throttleCmd, 0, 1), abc = tc > .97 ? clamp(inp.ab || 0, 0, 1) : 0; if (gcas.on) tc = Math.max(tc, 1);
    if (speedFloor && !(a.autopilot)) tc = Math.max(tc, .95);
    a.throttle += (tc - a.throttle) * h / (tc > a.throttle ? lerp(1.1, .55, a.throttle) : .6); if (Math.abs(tc - a.throttle) < 1e-4) a.throttle = tc;
    abT = abc > .02 && a.throttle > .9 ? abT + h : 0; const abw = abT > .22 ? abc : 0;
    a.afterburner += (abw - a.afterburner) * h / (abw > a.afterburner ? .32 : .22); if (a.afterburner < .002 && !abw) a.afterburner = 0;
    a.fuelKg = Math.max(300, a.fuelKg - (a.throttle * 2.6 + .25 + a.afterburner * 6.4) * h);
    a.gear = appr(a.gear, inp.gearCmd || 0, h / 3.2); brakeS = appr(brakeS, inp.brake || 0, h * 2.2);
    // stick position shown to everybody else (also moves under autopilot / recovery)
    const vsx = auto ? clamp(pw / pMax, -1, 1) : sx, vsy = auto || relY > 0 ? clamp((ac - al) * 6 + (nzc - n0) / 8, -1, 1) : sy, ks = Math.min(1, h * 14);
    a.stick.x += (vsx - a.stick.x) * ks; a.stick.y += (vsy - a.stick.y) * ks; a.pedals += (clamp(ped - be * 4, -1, 1) - a.pedals) * ks;
  }
  function thrust(at, M) {
    const d0 = at.p / 101325 * Math.pow(1 + .2 * M * M, 3.5), th0 = at.T / 288.15 * (1 + .2 * M * M), e = Math.max(0, (th0 - 1.07) / th0), rm = Math.sqrt(M);
    const mil = .95 * 124600 * d0 * (1 - .22 * rm - 2.2 * e), ab = .95 * 191300 * d0 * (1 - .15 * rm - 1.5 * e);
    return lerp(.05, 1, Math.pow(a.throttle, 2.8)) * mil + a.afterburner * Math.max(0, ab - mil);
  }

  // --- per-frame helpers -------------------------------------------------------------------------------------------------
  let speedFloor = false;
  // Would an upright 5 g pull still clear the ground? Walks the recovery path over the real terrain.
  function recoveryMargin(delay) {
    const sp = Math.max(60, V.length()), at = atmos(P.y), q = .5 * at.rho * sp * sp, nAv = Math.min(5.5, q * S * machCL(sp / at.c) * 1.25 / ((DRY + a.fuelKg) * G)), roll = Math.max(0, Math.abs(bank()) - .4) / 2.4 + .3 + delay;
    let y = P.y, x = P.x, z = P.z, g = Math.asin(clamp(vh.y, -1, 1)), mn = 1e9; const hx = vh.x / cosG(), hz = vh.z / cosG();
    for (let i = 0; i < 26; i++) { const t = i * .4, d = .4; if (t >= roll && g < .7) g += G * (nAv - Math.cos(g)) / sp * d; const c = Math.cos(g) * sp * d; x += hx * c; z += hz * c; y += Math.sin(g) * sp * d; mn = Math.min(mn, y - ground(x, z) - 2); if (g > .65 && y > 2400) break; }
    return mn;
  }
  function straightMargin(T) { let mn = 1e9; const sg = gammaDot; for (let i = 1; i <= 10; i++) { const t = T * i / 10; mn = Math.min(mn, P.y + V.y * t + .5 * clamp(sg, -.1, .3) * V.length() * t * t * .3 - ground(P.x + V.x * t, P.z + V.z * t)); } return mn; }
  function groundAvoid(dt) {
    const on = ctx.settings.autoGcas !== false && !a.crashed, list = ctx.hmd.warnings; frame();
    if (!on) { gcas.on = false; }
    else if (gcas.on) { gcas.t += dt; gcas.calm = straightMargin(5) > 90 && vh.y > .02 ? gcas.calm + dt : 0; if (gcas.calm > .25 && gcas.t > .7) { gcas.on = false; gRef = clamp(Math.asin(vh.y) * .5, .03, .1); phiRef = 0; relY = relX = 9; ctx.emit('gcas', { on: false }); } }
    else if (a.pos.y < 6000 && V.length() > 60 && recoveryMargin(0) < 22) { gcas.on = true; gcas.t = gcas.calm = 0; ctx.emit('gcas', { on: true }); }
    const w = gcas.on || (a.pos.y < 6000 && V.length() > 60 && recoveryMargin(1.1) < 20); // about a second of warning
    if (w !== gcas.warn) { gcas.warn = w; const i = list.indexOf(pull); if (w && i < 0) list.push(pull); else if (!w && i >= 0) list.splice(i, 1); }
  }
  function autopilot(dt) {
    const sp = V.length(); frame(); let tx, tz, ty = ap.alt, sT = ap.speed, bankMax = ap.bank * D;
    if (ap.mode === 'hold') return;
    if (ap.mode === 'nav' && ctx.waypoints.length) { const w = ctx.waypoints[Math.min(ctx.wpIndex, ctx.waypoints.length - 1)]; tx = w.pos.x; tz = w.pos.z; ty = w.pos.y; bankMax = 58 * D; }
    else if (ap.mode === 'route' && ap.pts.length) { let w = ap.pts[ap.i % ap.pts.length]; if (Math.hypot(w.x - P.x, w.z - P.z) < 1500 + sp * 3) { ap.i = (ap.i + 1) % ap.pts.length; w = ap.pts[ap.i]; } tx = w.x; tz = w.z; ty = w.y; }
    const hdg = Math.atan2(vh.x, -vh.z); let want;
    if (tx === undefined) { if (ap.hdg === null) { ap.hdg = hdg; ap.alt = P.y; } want = ap.hdg; ty = ap.alt; } else want = Math.atan2(tx - P.x, -(tz - P.z));
    const err = wrap(want - hdg), pr = clamp(Math.atan(sp * .32 * err / G), -bankMax, bankMax); pAp = ap.mode === 'route' ? .42 : 1.2;
    phiRef = appr(wrap(phiRef), pr, (ap.mode === 'route' ? .3 : 1) * dt);
    // climb angle: to the target height, but never below what the ground ahead needs
    const d = tx === undefined ? sp * 9 : Math.max(sp * 6, Math.min(Math.hypot(tx - P.x, tz - P.z) * .8, sp * 25)); let g = clamp(Math.atan2(ty - P.y, d), -9 * D, 14 * D), clr = ap.mode === 'nav' ? 180 : ap.clear;
    for (let i = 1; i <= 12; i++) { const s = sp * i * 2.2, hx = hdg + clamp(err, -.5, .5) * Math.min(1, i / 6), y = ground(P.x + Math.sin(hx) * s, P.z - Math.cos(hx) * s) + clr; g = Math.max(g, Math.min(.5, Math.atan2(y - P.y, s))); }
    gRef = appr(gRef, g, (ap.mode === 'route' ? 3.2 : 8) * D * dt);
    const e = sT - sp; a.throttleCmd = clamp(a.throttleCmd + (e * .012 - gxS * .25) * dt * 2, .12, 1); inp.ab = 0;
  }
  function hitTest() {
    const gy = ground(P.x, P.z); t1.set(0, -.6, -9.2).applyQuaternion(Q).add(P); // nose
    if (P.y - 1.3 < gy || t1.y < ground(t1.x, t1.z)) return ctx.sys.terrain && ctx.sys.terrain.heightAt(P.x, P.z) > .5 ? 'ground' : 'sea';
    if (P.y < 48) for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (t.kind !== 'carrier' || !t.alive) continue; t1.copy(P).sub(t.pos); if (t.quat) t1.applyQuaternion(qi.copy(t.quat).conjugate()); if (Math.abs(t1.x) < 36 && Math.abs(t1.z) < 166 && P.y < (t1.x > 14 && t1.x < 30 && t1.z > 20 && t1.z < 70 ? 48 : 21)) return 'carrier'; }
    return null;
  }

  return {
    ap, gcas,
    kill() { a.crashed = true; a.afterburner = 0; inp.ab = 0; last.ab = 0; gcas.on = gcas.warn = false; const i = ctx.hmd.warnings.indexOf(pull); if (i >= 0) ctx.hmd.warnings.splice(i, 1); },
    // preset {pos:[x,y,z]|Vector3, hdg (deg), speed, throttle, fuel}. Level, trimmed flight.
    reset(o = {}) {
      const pz = o.pos || [0, 2600, 24000]; Array.isArray(pz) ? a.pos.fromArray(pz) : a.pos.copy(pz); const sp = o.speed || 240, at = atmos(a.pos.y);
      a.fuelKg = o.fuel ?? 6200; const al = alphaFor((DRY + a.fuelKg) * G / (.5 * at.rho * sp * sp * S * machCL(sp / at.c))) * D, h = -(o.hdg || 0) * D;
      a.quat.set(0, Math.sin(h / 2), 0, Math.cos(h / 2)).multiply(dq.set(Math.sin(al / 2), 0, 0, Math.cos(al / 2))); a.vel.set(-Math.sin(h) * sp, 0, -Math.cos(h) * sp);
      a.throttle = a.throttleCmd = last.thr = o.throttle ?? .62; a.afterburner = last.ab = 0; a.gear = last.gear = 0; a.brake = 0; a.stick.set(0, 0); a.pedals = 0; inp.ab = 0; inp.gearCmd = 0; inp.brake = 0; a.crashed = false; a.buffet = 0;
      sync(); last.p.copy(a.pos); last.q.copy(a.quat); last.v.copy(a.vel); deriveState(ctx); a.g = 1; a.gx = 0; a.omega.set(0, 0, 0);
    },
    update(dt) {
      if (!last.p.equals(a.pos) || !last.q.equals(a.quat) || !last.v.equals(a.vel)) sync();
      if (a.throttle !== last.thr) a.throttleCmd = a.throttle; if (a.afterburner !== last.ab) { inp.ab = a.afterburner; if (inp.ab > 0) { a.throttleCmd = a.throttle = 1; abT = 1; } } if (a.gear !== last.gear) inp.gearCmd = a.gear > .5 ? 1 : 0;
      if (a.crashed) return ctx.sys.camera?.head?.(dt);
      cloud += (clamp(ctx.sys.clouds?.densityAt?.(a.pos) || 0, 0, 1) - cloud) * Math.min(1, dt * 4); a.inCloud = cloud;
      groundAvoid(dt); if (a.autopilot && !gcas.on) autopilot(dt);
      // slow and not asked to be: the auto-throttle wakes up (forgiving, off with settings.autoGcas=false or while braking / gear down)
      speedFloor = ctx.settings.autoGcas !== false && !inp.brake && !inp.throttleHeldDown && a.gear < .1 && a.ias < (speedFloor ? 118 : 100);
      const rough = .22 + .75 * (1 - smoothstep(a.altAGL, 150, 1800)) + 3 * cloud; gust.s += (rough - gust.s) * Math.min(1, dt); gust.v = n1(time, 1.3) * gust.s; gust.l = n1(time * .83, 4.1) * gust.s * .7;
      acc += dt; while (acc >= H - 1e-7) { P0.copy(P); Q0.copy(Q); V0.copy(V); W0.copy(W); step(H); acc -= H; } if (acc < 0) acc = 0;
      const k = clamp(acc / H, 0, 1); // render between the last two steps
      a.quat.slerpQuaternions(Q0, Q, k); a.vel.lerpVectors(V0, V, k); a.omega.lerpVectors(W0, W, k); a.pos.lerpVectors(P0, P, k).sub(t1.copy(CG).applyQuaternion(a.quat));
      deriveState(ctx); a.g = gS; a.gx = gxS; a.brake = brakeS;
      const ad = Math.abs(a.aoa) / D, want = Math.min(1, smoothstep(ad, 12, 25) * smoothstep(a.ias, 55, 110) * .75 + smoothstep(a.g, 7, 9.2) * .4 + (a.mach > .93 && a.mach < 1.04 ? .22 * (1 - Math.abs(a.mach - .985) / .055) : 0) + cloud * .3 + smoothstep(a.ias, 335, 375) * .25 + brakeS * .16 * smoothstep(a.ias, 90, 200) + a.gear * .1 * smoothstep(a.ias, 90, 170));
      a.buffet += (want - a.buffet) * Math.min(1, dt * 7);
      if ((mach0 < 1) !== (a.mach < 1)) ctx.emit('sonic', { mach: a.mach, up: a.mach >= 1 }); mach0 = a.mach;
      const hit = hitTest(); if (hit) { a.crashed = true; a.afterburner = 0; inp.ab = 0; const i = ctx.hmd.warnings.indexOf(pull); if (i >= 0) ctx.hmd.warnings.splice(i, 1); gcas.on = gcas.warn = false; }
      last.p.copy(a.pos); last.q.copy(a.quat); last.v.copy(a.vel); last.thr = a.throttle; last.ab = a.afterburner; last.gear = a.gear;
      if (hit) ctx.emit('crash', { pos: a.pos, kind: hit });
      ctx.sys.camera?.head?.(dt);
    },
  };
}
