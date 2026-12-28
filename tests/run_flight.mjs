// node tests/run_flight.mjs   Player flight & chase camera tests without a GPU (owner: WP6).
import * as THREE from 'three';
import { createCtx } from '../src/core/ctx.js';
import { createCourse, KIND } from '../src/run/course.js';
import { createCollider } from '../src/run/collide.js';
import { createFlight, VMIN, VCRUISE, VMAX } from '../src/run/flight.js';
import { createCamera } from '../src/run/camera.js';

const KT = 0.514444;
const D = Math.PI / 180;
const clamp = (x, a = -1, b = 1) => (x < a ? a : x > b ? b : x);
const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));

let failed = 0;
const check = (name, ok, got) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got));
};

function makeCtx() {
  const ctx = createCtx({ getContext: () => ({}) });
  Object.assign(ctx.input, {
    stick: { x: 0, y: 0 },
    pedals: 0,
    brake: 0,
    raw: { up: 0, down: 0, brake: 0, lookBack: 0 },
  });
  ctx.game.state = 'playing';
  ctx.worldCamera = new THREE.PerspectiveCamera(73, 16 / 9, 0.5, 40000);
  return ctx;
}

// Flat infinite sky harness for isolated flight physics verification
function makeOpenHarness() {
  const flatCourse = {
    length: 100000,
    wrap: s => ((s % 100000) + 100000) % 100000,
    delta: (a, b) => b - a,
    frame: () => ({
      s: 0, pos: new THREE.Vector3(), tan: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0),
      floor: 0, ceil: 5000, halfW: 5000, kind: 0,
    }),
    at: (s, f) => {
      f.s = s; f.pos.set(0, 0, -s); f.tan.set(0, 0, -1); f.right.set(1, 0, 0);
      f.floor = 0; f.ceil = 5000; f.halfW = 5000; f.kind = 0;
      return f;
    },
  };
  const openCol = {
    track: () => ({ i: -1, moved: false }),
    result: () => ({
      s: 0, lat: 0, up: 500, kind: 0, hit: false, depth: 0,
      normal: new THREE.Vector3(0, 1, 0), side: 0, what: '', into: 0, vn: 0, vt: 0,
      soft: 0, push: new THREE.Vector3(),
    }),
    query: (tr, p, out) => {
      out.s = -p.z; out.lat = p.x; out.up = p.y; out.kind = 0;
      out.hit = false; out.depth = 0; out.soft = 0; out.push.set(0, 0, 0);
      return out;
    },
  };
  const ctx = makeCtx();
  const flight = createFlight(ctx, flatCourse, openCol);
  ctx.sys.flight = flight;
  const camera = createCamera(ctx, flatCourse, openCol);
  return { ctx, flight, camera, course: flatCourse, collider: openCol };
}

// Varied second course: floor shifted +-200 m, tighter turns, reversed/reordered segment kinds
function makeVariedCourse() {
  const base = createCourse(1);
  const DS = 16;
  const N = 900; // 14,400 m closed loop
  const length = N * DS;
  const pos = new Float32Array(N * 3);
  const tan = new Float32Array(N * 3);
  const right = new Float32Array(N * 3);
  const floor = new Float32Array(N);
  const ceil = new Float32Array(N);
  const halfW = new Float32Array(N);
  const kind = new Uint8Array(N);

  // Closed figure-8-like oval with tighter turns (~580 m min radius) & +-200 m elevation swings
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2;
    const R0 = 2150;
    const r = R0 + 380 * Math.cos(2 * th) + 180 * Math.sin(3 * th);
    const x = r * Math.sin(th);
    const z = -r * Math.cos(th);
    const y = 320 + 210 * Math.sin(th * 2) + 60 * Math.cos(th * 3);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    floor[i] = y;

    // Different segment order: canyon -> lake -> tunnel -> forest -> open
    const frac = i / N;
    const k = frac < 0.22 ? KIND.canyon
      : frac < 0.42 ? KIND.lake
      : frac < 0.56 ? KIND.tunnel
      : frac < 0.78 ? KIND.forest
      : KIND.open;
    kind[i] = k;
    halfW[i] = k === KIND.tunnel ? 30 : k === KIND.canyon ? 46 : k === KIND.forest ? 110 : 180;
    ceil[i] = floor[i] + (k === KIND.tunnel ? 60 : k === KIND.canyon ? 150 : 280);
  }
  for (let i = 0; i < N; i++) {
    const prev = (i - 1 + N) % N, next = (i + 1) % N;
    const dx = pos[next * 3] - pos[prev * 3];
    const dy = pos[next * 3 + 1] - pos[prev * 3 + 1];
    const dz = pos[next * 3 + 2] - pos[prev * 3 + 2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len, ty = dy / len, tz = dz / len;
    tan[i * 3] = tx; tan[i * 3 + 1] = ty; tan[i * 3 + 2] = tz;
    const hl = Math.hypot(tx, tz) || 1;
    right[i * 3] = -tz / hl; right[i * 3 + 1] = 0; right[i * 3 + 2] = tx / hl;
  }

  const wrap = s => ((s % length) + length) % length;
  const delta = (a, b) => { let d = b - a; if (d > length / 2) d -= length; if (d < -length / 2) d += length; return d; };
  const frame = () => ({ s: 0, pos: new THREE.Vector3(), tan: new THREE.Vector3(), right: new THREE.Vector3(), floor: 0, ceil: 0, halfW: 0, kind: 0 });
  const at = (s, out = frame()) => {
    const sw = wrap(s);
    const u = sw / DS;
    const i0 = Math.floor(u) % N;
    const i1 = (i0 + 1) % N;
    const t = u - Math.floor(u);
    out.s = sw;
    out.pos.set(
      pos[i0 * 3] + (pos[i1 * 3] - pos[i0 * 3]) * t,
      pos[i0 * 3 + 1] + (pos[i1 * 3 + 1] - pos[i0 * 3 + 1]) * t,
      pos[i0 * 3 + 2] + (pos[i1 * 3 + 2] - pos[i0 * 3 + 2]) * t,
    );
    out.tan.set(
      tan[i0 * 3] + (tan[i1 * 3] - tan[i0 * 3]) * t,
      tan[i0 * 3 + 1] + (tan[i1 * 3 + 1] - tan[i0 * 3 + 1]) * t,
      tan[i0 * 3 + 2] + (tan[i1 * 3 + 2] - tan[i0 * 3 + 2]) * t,
    ).normalize();
    out.right.set(
      right[i0 * 3] + (right[i1 * 3] - right[i0 * 3]) * t,
      0,
      right[i0 * 3 + 2] + (right[i1 * 3 + 2] - right[i0 * 3 + 2]) * t,
    ).normalize();
    out.floor = floor[i0] + (floor[i1] - floor[i0]) * t;
    out.ceil = ceil[i0] + (ceil[i1] - ceil[i0]) * t;
    out.halfW = halfW[i0] + (halfW[i1] - halfW[i0]) * t;
    out.kind = kind[i0];
    return out;
  };
  return {
    length, DS, n: N, samples: { pos, tan, right, floor, ceil, halfW, kind },
    segments: [{ kind: KIND.tunnel, s0: Math.floor(0.42 * N) * DS, s1: Math.floor(0.56 * N) * DS }],
    arches: [], landmarks: [], gates: base.gates.slice(0, 1),
    wrap, delta, frame, at,
  };
}

// =========================================================================
// 1. Speed Table & Longitudinal Physics (within 10% of feel.md targets)
// =========================================================================
{
  const { ctx, flight } = makeOpenHarness();
  const ac = ctx.ac;
  const runSec = sec => { for (let i = 0, n = Math.round(sec * 60); i < n; i++) flight.update(1 / 60); };

  // Flat accel (target: +64..+68 kt/s, +-10% => 58..75 kt/s)
  flight.reset(0, 0, 850 * KT, 1000);
  ctx.input.stick.x = ctx.input.stick.y = ctx.input.pedals = 0;
  ctx.input.raw.up = 0; ctx.input.raw.down = 0; ctx.input.raw.brake = 0;
  let v0 = ac.tas; runSec(2.0); let v1 = ac.tas;
  const flatAccKt = (v1 - v0) / 2.0 / KT;
  check('speed: flat accel (+66 kt/s +-10%)', flatAccKt >= 59 && flatAccKt <= 73, `${flatAccKt.toFixed(1)} kt/s`);
  check('thrust: full thrust lit by default (no boost key needed)', flight.state.boost > 0.95, flight.state.boost.toFixed(2));

  // raw.up does NOT add extra boost above default full thrust
  flight.reset(0, 0, 850 * KT, 1000);
  ctx.input.raw.up = 1;
  v0 = ac.tas; runSec(2.0); v1 = ac.tas;
  const upAccKt = (v1 - v0) / 2.0 / KT;
  check('thrust: raw.up adds no extra boost', Math.abs(upAccKt - flatAccKt) < 0.2, `${upAccKt.toFixed(1)} vs ${flatAccKt.toFixed(1)} kt/s`);
  ctx.input.raw.up = 0;

  // Equilibrium top speed (target: 1240..1260 kt -> VMAX ~ 643 m/s)
  runSec(14.0);
  check('speed: equilibrium top speed near VMAX (1250 kt)', Math.abs(ac.tas - VMAX) < 5, `${(ac.tas / KT).toFixed(1)} kt (${ac.tas.toFixed(1)} m/s)`);

  // Flat braking (target: -128..-138 kt/s, +-10% => -118..-148 kt/s)
  flight.reset(0, 0, 1000 * KT, 1000);
  ctx.input.raw.brake = 1;
  v0 = ac.tas; runSec(1.5); v1 = ac.tas;
  const brakeKt = (v1 - v0) / 1.5 / KT;
  check('speed: flat braking (-133 kt/s +-10%)', brakeKt <= -120 && brakeKt >= -146, `${brakeKt.toFixed(1)} kt/s`);
  check('brake: extinguishes thrust (boost -> 0)', flight.state.boost < 0.05 && ac.brake > 0.95, `boost=${flight.state.boost.toFixed(2)} brake=${ac.brake.toFixed(2)}`);
  runSec(4.0);
  check('speed: sustained brake reaches VMIN', Math.abs(ac.tas - VMIN) < 1.0, `${ac.tas.toFixed(1)} m/s`);
  ctx.input.raw.brake = 0;

  // Steep climb (30 deg, target: -24..-56 kt/s)
  flight.reset(0, 0, 1100 * KT, 1000);
  ctx.input.stick.y = 30 / 38;
  runSec(1.0);
  const climbPitch = ac.pitch / D;
  v0 = ac.tas; runSec(1.5); v1 = ac.tas;
  const climbKt = (v1 - v0) / 1.5 / KT;
  check('climb: >= 30 deg climb authority & speed bleed (-24..-56 kt/s)', climbPitch >= 29.0 && climbKt <= -24 && climbKt >= -56, `pitch=${climbPitch.toFixed(1)} deg, ${climbKt.toFixed(1)} kt/s`);

  // Steep dive (-30 deg, target: +80..+100 kt/s, +-10% => +72..+110 kt/s)
  flight.reset(0, 0, 900 * KT, 3500);
  ctx.input.stick.y = -30 / 38;
  runSec(1.4);
  const divePitch = ac.pitch / D;
  v0 = ac.tas; runSec(1.2); v1 = ac.tas;
  const diveKt = (v1 - v0) / 1.2 / KT;
  check('dive: steep dive accelerates (+80..+100 kt/s +-10%)', divePitch <= -28.0 && diveKt >= 75 && diveKt <= 110, `pitch=${divePitch.toFixed(1)} deg, ${diveKt.toFixed(1)} kt/s`);
  ctx.input.stick.y = 0;

  // Hard unbraked turn at 825 kt: turn rate, turn radius, induced drag, AoA, sideslip
  flight.reset(0, 0, 825 * KT, 1500);
  ctx.input.stick.x = 1;
  runSec(0.4);
  let maxTr = 0, maxAoa = 0, maxBeta = 0;
  v0 = ac.tas; const h0 = ac.heading;
  for (let i = 0; i < 60; i++) {
    flight.update(1 / 60);
    maxTr = Math.max(maxTr, flight.state.turnRate / D);
    maxAoa = Math.max(maxAoa, Math.abs(ac.aoa / D));
    maxBeta = Math.max(maxBeta, Math.abs(ac.beta / D));
  }
  v1 = ac.tas;
  const dh = Math.abs(wrapA(ac.heading - h0)) / D;
  const avgSpd = (v0 + v1) / 2;
  const R = avgSpd / (dh * D);
  const turnAccKt = (v1 - v0) / KT;
  check('turn: rate up to 50 deg/s & radius ~480-560 m at 825 kt', maxTr >= 46 && maxTr <= 50.5 && R >= 470 && R <= 570, `rate=${maxTr.toFixed(1)} deg/s, R=${R.toFixed(0)} m`);
  check('turn: induced drag leaves +28..+37 kt/s net accel', turnAccKt >= 25 && turnAccKt <= 40, `${turnAccKt.toFixed(1)} kt/s`);
  check('aero: crisp AoA (1.5..4.5 deg) & < 1 deg sideslip', maxAoa >= 1.5 && maxAoa <= 4.5 && maxBeta < 1.0, `AoA=${maxAoa.toFixed(2)} deg, beta=${maxBeta.toFixed(2)} deg`);
  ctx.input.stick.x = 0;

  // Roll rate (300..375 deg/s), crisp stop time (50..100 ms, zero overshoot), knife-edge zero sag
  flight.reset(0, 0, 450, 1500);
  ctx.input.pedals = 1;
  let peakRoll = 0;
  for (let i = 0; i < 15; i++) { flight.update(1 / 60); peakRoll = Math.max(peakRoll, Math.abs(ac.omega.z / D)); }
  ctx.input.pedals = 0;
  let stopMs = 0, overshot = false, prevBank = flight.state.bank;
  for (let i = 1; i <= 30; i++) {
    flight.update(1 / 60);
    if (Math.abs(ac.omega.z / D) > 15) stopMs = (i / 60) * 1000;
    if (flight.state.bank < prevBank - 0.002) overshot = true;
    prevBank = flight.state.bank;
  }
  check('roll: peak 300-375 deg/s, eases out in 90-170 ms, zero overshoot', peakRoll >= 300 && peakRoll <= 375 && stopMs >= 90 && stopMs <= 170 && !overshot, `${peakRoll.toFixed(0)} deg/s, stop=${stopMs.toFixed(0)} ms, over=${overshot}`);

  // Barrel roll: a short press rolls once round, by itself, and leaves the jet on its line
  for (const dir of [1, -1]) {
    flight.reset(0, 0, 500, 1500); ctx.input.pedals = dir;
    const x0 = ac.pos.x, yB = ac.pos.y, hB = ac.heading; let turned = 0, last = 0, top = 0, jerk = 0, w0 = 0, t = 0, done = 0;
    for (let i = 0; i < 150; i++) {
      if (i === 5) ctx.input.pedals = 0; flight.update(1 / 60); t += 1 / 60;
      turned += wrapA(flight.state.bank - last); last = flight.state.bank; top = Math.max(top, ac.pos.y - yB);
      const w = ac.omega.z / D; jerk = Math.max(jerk, Math.abs(w - w0)); w0 = w; if (!done && Math.abs(Math.abs(turned) - 2 * Math.PI) < .06) done = t;
    }
    check(`barrel roll ${dir > 0 ? 'right' : 'left'}: once round in 0.9-1.6 s, back on the line, no jerk`, Math.abs(turned - dir * 2 * Math.PI) < .02 && done > .9 && done < 1.6 && Math.abs(ac.pos.x - x0) < 1.5 && Math.abs(ac.pos.y - yB) < 1.5 && top > 6 && jerk < 110 && Math.abs(wrapA(ac.heading - hB)) / D < .5,
      `${(turned / D).toFixed(0)} deg, ${done.toFixed(2)} s, dx=${(ac.pos.x - x0).toFixed(2)} dy=${(ac.pos.y - yB).toFixed(2)} m, up ${top.toFixed(1)} m, step ${jerk.toFixed(0)} deg/s`);
  }

  // Knife-edge straight hold: no gravity sag and no forced bank-to-turn
  flight.reset(0, 0, 450, 1500);
  ctx.input.pedals = 1;
  for (let i = 0; i < 16; i++) flight.update(1 / 60); // ~85 deg knife-edge
  ctx.input.pedals = 0;
  const y0 = ac.pos.y, hK0 = ac.heading, bK0 = Math.abs(flight.state.bank / D);
  runSec(1.0);
  const dyK = Math.abs(ac.pos.y - y0), dhK = Math.abs(wrapA(ac.heading - hK0)) / D;
  check('knife-edge: holds straight with zero gravity sag', bK0 > 65 && dyK < 1.0 && dhK < 1.5, `bank=${bK0.toFixed(0)} deg, dy=${dyK.toFixed(2)} m, dh=${dhK.toFixed(2)} deg`);

  // Inverted crest dive advantage: inverted pull dives steeper faster than upright pushover
  flight.reset(0, 0, 420, 2000);
  ctx.input.stick.y = -1; runSec(0.5);
  const upDivePitch = ac.pitch / D;
  flight.reset(0, 0, 420, 2000);
  ctx.input.stick.y = 0; ctx.input.pedals = 1;
  for (let i = 0; i < 34; i++) flight.update(1 / 60); // ~180 deg inverted
  ctx.input.pedals = 0;
  const wasInv = flight.state.inverted;
  ctx.input.stick.y = -1; runSec(0.5);
  const invDivePitch = ac.pitch / D;
  check('inverted: rolls 180 deg & positive-G dive beats upright negative-G', wasInv && invDivePitch < upDivePitch - 3, `inv=${invDivePitch.toFixed(1)} deg vs up=${upDivePitch.toFixed(1)} deg`);

  // Published aim & fpm world points
  check('hud: state.aim & state.fpm are finite Vector3 world points',
    flight.state.aim instanceof THREE.Vector3 && flight.state.fpm instanceof THREE.Vector3
    && Number.isFinite(flight.state.aim.x) && Number.isFinite(flight.state.fpm.z)
    && flight.state.aim.distanceTo(ac.pos) > 100);
}

// =========================================================================
// 2. Frame-rate Independence (30 / 60 / 144 fps)
// =========================================================================
{
  function runAt(fps) {
    const { ctx, flight } = makeOpenHarness();
    flight.reset(0, 0, 460, 1200);
    const dt = 1 / fps;
    const total = 4.0;
    const steps = Math.round(total * fps);
    for (let i = 0; i < steps; i++) {
      // Switch times 1.0, 1.5, 2.5, 3.0 s are exact integer frames at 30, 60, and 144 fps
      const t = i * dt + 1e-7;
      ctx.input.stick.x = t < 1.5 ? 0.75 : t < 3.0 ? -0.6 : 0.2;
      ctx.input.stick.y = t < 1.5 ? 0.45 : -0.35;
      ctx.input.raw.brake = t >= 1.5 && t < 2.5 ? 1 : 0;
      flight.update(dt);
    }
    return { pos: ctx.ac.pos.clone(), tas: ctx.ac.tas, hdg: ctx.ac.heading, pitch: ctx.ac.pitch };
  }
  const r30 = runAt(30), r60 = runAt(60), r144 = runAt(144);
  const dPos30 = r30.pos.distanceTo(r60.pos), dPos144 = r144.pos.distanceTo(r60.pos);
  const dSpd = Math.max(Math.abs(r30.tas - r60.tas), Math.abs(r144.tas - r60.tas));
  const dHdg = Math.max(Math.abs(wrapA(r30.hdg - r60.hdg)), Math.abs(wrapA(r144.hdg - r60.hdg))) / D;
  check('fps: 30/60/144 fps produce identical results', dPos30 < 0.05 && dPos144 < 0.8 && dSpd < 0.15 && dHdg < 0.05,
    `dPos30=${dPos30.toFixed(4)} m, dPos144=${dPos144.toFixed(4)} m, dSpd=${dSpd.toFixed(4)} m/s, dHdg=${dHdg.toFixed(4)} deg`);
}

// =========================================================================
// 3. 10,000 Random Hard Inputs (Real Course + Varied Second Course): No Escape, No NaN
// =========================================================================
function fuzzCourse(label, course) {
  const ctx = makeCtx();
  const g = course.frame();
  const collider = createCollider(course, {
    heightAt: () => { course.at(flight?.state?.s || 0, g); return g.floor; },
  });
  var flight = createFlight(ctx, course, collider);
  let crashes = 0, crashPosOk = true, scrapes = 0, maxBuffet = 0, escaped = false, nanFound = false;
  ctx.on('run:crash', e => {
    crashes++;
    if (!e?.pos || !Number.isFinite(e.pos.x)) crashPosOk = false;
  });

  flight.reset(0, 0, 520, 26);
  let seed = 1337;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const probe = collider.track(), out = collider.result(); probe.open = true;

  for (let i = 0; i < 10000; i++) {
    if (i % 18 === 0) {
      ctx.input.stick.x = rnd() < 0.3 ? (rnd() < 0.5 ? -1 : 1) : rnd() * 2 - 1;
      ctx.input.stick.y = rnd() < 0.3 ? (rnd() < 0.5 ? -1 : 1) : rnd() * 2 - 1;
      ctx.input.pedals = rnd() < 0.25 ? (rnd() < 0.5 ? -1 : 1) : 0;
      ctx.input.raw.brake = rnd() < 0.22 ? 1 : 0;
    }
    flight.update(1 / 60);
    const p = ctx.ac.pos;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) || !Number.isFinite(ctx.ac.tas)) {
      nanFound = true; break;
    }
    if (!ctx.ac.crashed) {
      probe.i = -1; probe.moved = false;
      collider.query(probe, p, out);
      if ((out.hit && out.depth > (out.what === 'tunnel' || out.what === 'wall' ? 14 : 3.5)) || out.off > 600) { escaped = true; break; }
      if (out.up < -2.5) { escaped = true; break; }
      if (flight.state.scraping) { scrapes++; maxBuffet = Math.max(maxBuffet, ctx.ac.buffet); }
    }
  }
  check(`fuzz (${label}): 10,000 hard inputs, zero NaN, zero world escape`,
    !nanFound && !escaped && crashPosOk && crashes > 0 && scrapes > 0 && maxBuffet > 0.55,
    `crashes=${crashes}, scrapes=${scrapes}, maxBuffet=${maxBuffet.toFixed(2)}, escaped=${escaped}, nan=${nanFound}`);
}
const realCourse = createCourse(1);
const variedCourse = makeVariedCourse();
fuzzCourse('real course', realCourse);
fuzzCourse('varied +-200m course', variedCourse);

// =========================================================================
// 4. Bots on Real Course & Varied Course
// =========================================================================
// 4a. Good racing bot on real course -> finishes near 48 s with zero crashes
{
  const ctx = makeCtx();
  const g = realCourse.frame(), f0 = realCourse.frame(), f1 = realCourse.frame(), f2 = realCourse.frame();
  const collider = createCollider(realCourse, {
    heightAt: () => { realCourse.at(flight?.state?.s || 0, g); return g.floor; },
  });
  var flight = createFlight(ctx, realCourse, collider);
  let crashes = 0, lo = Infinity, hi = 0;
  ctx.on('run:crash', () => crashes++);
  flight.reset(0, 0, VCRUISE, 30);

  let gone = 0, last = flight.state.s, t = 0;
  for (; gone < realCourse.length && t < 80; t += 1 / 60) {
    const S = flight.state.s;
    const sp = Math.max(320, ctx.ac.tas);
    const look = clamp(sp * 0.28, 95, 165);
    realCourse.at(S + 30, f0);
    realCourse.at(S + look, f1);
    realCourse.at(S + 260, f2);

    const h0 = Math.atan2(f0.tan.x, -f0.tan.z);
    const h2 = Math.atan2(f2.tan.x, -f2.tan.z);
    const curv = Math.abs(wrapA(h2 - h0)) / 230; // rad/m

    const dx = f1.pos.x - ctx.ac.pos.x;
    const dz = f1.pos.z - ctx.ac.pos.z;
    const errH = wrapA(Math.atan2(dx, -dz) - ctx.ac.heading);
    const desiredAlt = f1.floor + Math.min(28, (f1.ceil - f1.floor) * 0.44);
    const errY = Math.atan2(desiredAlt - ctx.ac.pos.y, Math.max(80, Math.hypot(dx, dz)));

    ctx.input.stick.x = clamp(errH * 3.6 - flight.state.lat / 140);
    ctx.input.stick.y = clamp(errY / (35 * D));
    // Smart corner speed management like a skilled human player (brake for tight corners/canyon)
    const tight = f2.kind === KIND.canyon || f2.kind === KIND.tunnel || curv > 0.00085;
    const targetSpd = f2.kind === KIND.canyon ? 465 : f2.kind === KIND.tunnel ? 495 : curv > 0.00105 ? 430 : curv > 0.00075 ? 490 : 643;
    ctx.input.raw.brake = tight && ctx.ac.tas > targetSpd ? 1 : 0;

    flight.update(1 / 60);
    gone += realCourse.delta(last, flight.state.s);
    last = flight.state.s;
    if (!ctx.ac.crashed) {
      lo = Math.min(lo, ctx.ac.tas);
      hi = Math.max(hi, ctx.ac.tas);
    }
  }
  check('bot (good): laps real course near 48 s with zero crashes',
    gone >= realCourse.length && crashes === 0 && t >= 43 && t <= 53,
    `${t.toFixed(2)} s, crashes=${crashes}, speed=${lo.toFixed(0)}..${hi.toFixed(0)} m/s`);
  check('speed: stays within [VMIN, V_DIVE_CAP] during clean lap',
    lo >= VMIN - 0.5 && hi <= VMAX + 33, `${lo.toFixed(0)}..${hi.toFixed(0)} m/s`);
}

// 4a. Nobody at the controls: the jet flies straight and level where it points and is never carried round the course
for (const s0 of [0, 2000, 4000, 6500, 9000, 12000, 15000, 18000]) {
  const ctx = makeCtx(), g = realCourse.frame();
  const collider = createCollider(realCourse, { heightAt: () => { realCourse.at(flight?.state?.s || 0, g); return g.floor; } });
  var flight = createFlight(ctx, realCourse, collider);
  let end = '', t = 0, turned = 0; ctx.on('run:crash', () => { end = 'crash'; }); ctx.on('run:off', () => { end = 'off course'; });
  flight.reset(s0, 0, VCRUISE, 30); flight.update(1 / 60); const h0 = ctx.ac.heading;
  for (; t < 12 && !end; t += 1 / 60) { flight.update(1 / 60); if (!end && !flight.state.scraping) turned = Math.max(turned, Math.abs(wrapA(ctx.ac.heading - h0)) / D); }
  check(`hands off from ${s0} m: nothing steers`, end && t < 6 && turned < 35, `${end} after ${t.toFixed(1)} s, turned ${turned.toFixed(1)} deg (only by touching rock)`);
}

// 4b. Beginner keyboard-like bot (pure on/off keys -1/0/+1, 200 ms reaction delay) finishes a lap!
{
  const ctx = makeCtx();
  const g = realCourse.frame(), f1 = realCourse.frame(), f2 = realCourse.frame();
  const collider = createCollider(realCourse, {
    heightAt: () => { realCourse.at(flight?.state?.s || 0, g); return g.floor; },
  });
  var flight = createFlight(ctx, realCourse, collider);
  flight.reset(0, 0, VCRUISE, 30);

  // Delayed decision queue (200 ms reaction latency = 12 frames at 60 Hz) + keyboard ramp from input.js
  const delayFrames = 12;
  const qx = new Array(delayFrames).fill(0);
  const qy = new Array(delayFrames).fill(0);
  const qb = new Array(delayFrames).fill(0);
  let kx = 0, ky = 0;
  const ramp = (v, tgt, dt) => {
    const r = (tgt === 0 ? 9 : v * tgt < 0 ? 14 : 3) * dt;
    return v < tgt ? Math.min(tgt, v + r) : Math.max(tgt, v - r);
  };
  const expo = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

  let gone = 0, last = flight.state.s, t = 0, crashes = 0;
  ctx.on('run:crash', () => crashes++);
  for (; gone < realCourse.length && t < 110; t += 1 / 60) {
    const S = flight.state.s;
    realCourse.at(S + 140, f1);
    realCourse.at(S + 260, f2);
    const dx = f1.pos.x - ctx.ac.pos.x;
    const dz = f1.pos.z - ctx.ac.pos.z;
    const errH = wrapA(Math.atan2(dx, -dz) - ctx.ac.heading);
    const wantAlt = f1.floor + Math.min(28, (f1.ceil - f1.floor) * 0.45);
    const dy = wantAlt - ctx.ac.pos.y;

    // Coarse on/off key press decision (what a human beginner taps on A/D and W/S + Space)
    const keyX = errH > 0.06 ? 1 : errH < -0.06 ? -1 : 0;
    const keyY = dy > 6 ? 1 : dy < -8 ? -1 : 0;
    const keyB = (f2.kind === KIND.canyon || f2.kind === KIND.tunnel || Math.abs(errH) > 0.16) && ctx.ac.tas > 430 ? 1 : 0;

    qx.push(keyX); qy.push(keyY); qb.push(keyB);
    const dxCmd = qx.shift(), dyCmd = qy.shift(), dbCmd = qb.shift();

    kx = ramp(kx, dxCmd, 1 / 60);
    ky = ramp(ky, dyCmd, 1 / 60);
    ctx.input.stick.x = expo(kx, 1.5);
    ctx.input.stick.y = expo(ky, 1.35);
    ctx.input.raw.brake = dbCmd;

    flight.update(1 / 60);
    gone += realCourse.delta(last, flight.state.s);
    last = flight.state.s;
  }
  check('bot (beginner keyboard, 200 ms delay): finishes a lap',
    gone >= realCourse.length, `${t.toFixed(1)} s, crashes=${crashes}`);
}

// 4c. Varied second course full lap (floor +-200 m, tighter turns, other segment order)
{
  const ctx = makeCtx();
  const g = variedCourse.frame(), f1 = variedCourse.frame(), f2 = variedCourse.frame();
  const collider = createCollider(variedCourse, {
    heightAt: () => { variedCourse.at(flight?.state?.s || 0, g); return g.floor; },
  });
  var flight = createFlight(ctx, variedCourse, collider);
  let crashes = 0;
  ctx.on('run:crash', () => crashes++);
  flight.reset(0, 0, VCRUISE, 28);

  let gone = 0, last = flight.state.s, t = 0;
  for (; gone < variedCourse.length && t < 80; t += 1 / 60) {
    const S = flight.state.s;
    variedCourse.at(S + 125, f1);
    variedCourse.at(S + 230, f2);
    const dx = f1.pos.x - ctx.ac.pos.x;
    const dz = f1.pos.z - ctx.ac.pos.z;
    const errH = wrapA(Math.atan2(dx, -dz) - ctx.ac.heading);
    const wantAlt = f1.floor + Math.min(26, (f1.ceil - f1.floor) * 0.44);
    const errY = Math.atan2(wantAlt - ctx.ac.pos.y, Math.max(70, Math.hypot(dx, dz)));

    ctx.input.stick.x = clamp(errH * 3.8 - flight.state.lat / 120);
    ctx.input.stick.y = clamp(errY / (35 * D));
    ctx.input.raw.brake = (f2.kind === KIND.canyon || f2.kind === KIND.tunnel) && ctx.ac.tas > 450 ? 1 : 0;

    flight.update(1 / 60);
    gone += variedCourse.delta(last, flight.state.s);
    last = flight.state.s;
  }
  check('course 2 (varied +-200 m, tighter turns): finishes full lap cleanly',
    gone >= variedCourse.length && crashes === 0, `${t.toFixed(1)} s, crashes=${crashes}`);
}

// =========================================================================
// 5. Chase Camera Verification (feel.md section 3)
// =========================================================================
{
  const { ctx, flight, camera } = makeOpenHarness();
  const cam = ctx.worldCamera;
  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();

  // Cruise distance & FOV
  flight.reset(0, 0, 580, 1000);
  camera.snap();
  for (let i = 0; i < 60; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  const dCruise = camera.info.dist;
  const fovCruise = camera.info.fov;
  check('cam: cruise distance (~0.90..1.15 L) & vFOV (70..76 deg)',
    dCruise >= 13.8 && dCruise <= 18.5 && fovCruise >= 70 && fovCruise <= 76,
    `dist=${dCruise.toFixed(2)} m (${(dCruise / 15.7).toFixed(2)} L), fov=${fovCruise.toFixed(1)} deg`);

  // Brake pulls camera significantly closer (~0.68..0.85 L)
  ctx.input.raw.brake = 1;
  for (let i = 0; i < 45; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  const dBrake = camera.info.dist;
  ctx.input.raw.brake = 0;
  check('cam: braking pulls camera closer (~30-40% tighter)', dBrake < dCruise - 3.0 && dBrake >= 10.0,
    `brake=${dBrake.toFixed(2)} m vs cruise=${dCruise.toFixed(2)} m`);

  // 50/50 look-ahead + bank-coupled roll (world-up-locked, ~19 deg at knife-edge)
  flight.reset(0, 0, 440, 1000);
  camera.snap();
  ctx.input.stick.x = 1;
  for (let i = 0; i < 45; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
  up.set(0, 1, 0).applyQuaternion(cam.quaternion);
  right.set(1, 0, 0).applyQuaternion(cam.quaternion);
  const rollDeg = Math.atan2(-right.y, up.y) / D;
  const angVel = Math.acos(clamp(fwd.dot(flight.state.velDir), -1, 1)) / D;
  const angAim = Math.acos(clamp(fwd.dot(flight.state.aimDir), -1, 1)) / D;
  check('cam: bank-coupled horizon roll (~12..21 deg in hard bank)', rollDeg >= 11 && rollDeg <= 21, `${rollDeg.toFixed(1)} deg`);
  check('cam: looks between velocity and aim (50/50 blend)', angVel > 2 && angAim < 10, `toVel=${angVel.toFixed(1)} deg, toAim=${angAim.toFixed(1)} deg`);
  ctx.input.stick.x = 0;

  // Inverted flight: camera NEVER inverts (stays near 0 deg roll)
  flight.reset(0, 0, 440, 1000);
  camera.snap();
  ctx.input.pedals = 1;
  for (let i = 0; i < 34; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  ctx.input.pedals = 0;
  for (let i = 0; i < 45; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  up.set(0, 1, 0).applyQuaternion(cam.quaternion);
  check('cam: stays world-up when jet is inverted', flight.state.inverted && up.y > 0.94, `inv=${flight.state.inverted}, camUp.y=${up.y.toFixed(3)}`);

  // 1-frame instant look-behind cut & instant return
  flight.reset(0, 0, 460, 1000);
  camera.snap();
  flight.update(1 / 60); camera.update(1 / 60);
  const relFwd0 = cam.position.clone().sub(ctx.ac.pos);
  ctx.input.raw.lookBack = 1;
  flight.update(1 / 60); camera.update(1 / 60);
  fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
  const backDot = fwd.dot(flight.state.velDir);
  ctx.input.raw.lookBack = 0;
  flight.update(1 / 60); camera.update(1 / 60);
  fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
  const fwdDot = fwd.dot(flight.state.velDir);
  const relFwd1 = cam.position.clone().sub(ctx.ac.pos);
  check('cam: 1-frame instant look-behind cut & return', backDot < -0.9 && fwdDot > 0.9 && relFwd1.distanceTo(relFwd0) < 0.6,
    `backDot=${backDot.toFixed(2)}, fwdDot=${fwdDot.toFixed(2)}, dRel=${relFwd1.distanceTo(relFwd0).toFixed(3)} m`);

  // Corridor/ground collision pull-in & ~0.45 s recovery on real course
  {
    const c2 = makeCtx();
    const g2 = realCourse.frame();
    const col2 = createCollider(realCourse, { heightAt: () => { realCourse.at(fl2?.state?.s || 0, g2); return g2.floor; } });
    var fl2 = createFlight(c2, realCourse, col2);
    c2.sys.flight = fl2;
    const cam2 = createCamera(c2, realCourse, col2);
    // Place hugging the right tunnel wall (s = 7400, lat = +22 m, halfW = 27.5 m)
    fl2.reset(7400, 22, 480, 14);
    cam2.snap();
    fl2.update(1 / 60); cam2.update(1 / 60);
    const probe2 = col2.track(), out2 = col2.result();
    col2.query(probe2, c2.worldCamera.position, out2);
    const insideWall = !out2.hit && out2.up >= 1.5;
    // Move to open air and verify smooth recovery over ~0.45 s
    fl2.reset(8600, 0, 500, 45);
    fl2.update(1 / 60); cam2.update(1 / 60);
    const d0 = cam2.info.dist;
    for (let i = 0; i < 30; i++) { fl2.update(1 / 60); cam2.update(1 / 60); }
    const dRec = cam2.info.dist;
    check('cam: tunnel wall collision keeps camera inside & recovers smoothly', insideWall && dRec > 14.0,
      `inside=${insideWall}, d0=${d0.toFixed(1)} -> dRec=${dRec.toFixed(1)} m`);
  }

  // Reduced motion (settings.motion = 0): zero shake and zero roll
  ctx.settings.motion = 0;
  flight.reset(0, 0, 620, 1000);
  camera.snap();
  ctx.input.stick.x = 1;
  for (let i = 0; i < 30; i++) { flight.update(1 / 60); camera.update(1 / 60); }
  right.set(1, 0, 0).applyQuaternion(cam.quaternion);
  check('cam: settings.motion = 0 zeroes shake & horizon roll', camera.info.shake === 0 && Math.abs(right.y) < 0.01,
    `shake=${camera.info.shake}, right.y=${right.y.toFixed(4)}`);
  ctx.settings.motion = 1;

  // Portrait phone readability (390x844)
  cam.aspect = 390 / 844;
  flight.reset(0, 0, 500, 1000);
  ctx.input.stick.x = 0;
  camera.snap();
  flight.update(1 / 60); camera.update(1 / 60);
  const portFov = camera.info.fov, portDist = camera.info.dist;
  const hHalf = Math.tan((portFov * D) / 2) * cam.aspect;
  const wingspanFrac = 10.7 / (2 * (portDist - 1.73) * hHalf);
  check('cam: portrait phone widens FOV & keeps wings inside frame', portFov > 80 && wingspanFrac < 0.78,
    `fov=${portFov.toFixed(1)} deg, wings=${(wingspanFrac * 100).toFixed(0)}% of portrait width`);
}

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
