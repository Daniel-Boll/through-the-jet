// Seven rivals (owner: WP5).
// createRivals(ctx, course, { seed = 1, make } = {}) -> { group, list, reset(), update(dt) }
//   list: [{ name, color, pos: Vector3, quat: Quaternion, s, finished, ... vel, speed, lat, up, gone, time, afterburner, brake, turn, throttle }],
//   fixed after creation (race.js, fx.js and hud.js keep references). make(livery) -> Object3D replaces the jet builder (Node tests).
// There is no boost: the afterburner is lit except on the brakes. Speeds follow the measured reference per kind of place (feel.md):
// straights to 1250 kt, canyon and tunnel 830..1000, hairpins 800..855, sharp crests 660..740; +65 kt/s on the flat, -133 braking.
// Each flies its own line through the turns, brakes into them and powers out, slips up now and then, goes round or over the jet ahead and
// keeps clear of the player. Everything about the course is read through course.at(), lap pace is a target time so any length works.
// Fixed 120 Hz steps and a seeded generator: the same seed and the same player give the same race.
import * as THREE from 'three';
import { makeJet, LIVERIES, fastness } from './jets.js';

const H = 1 / 120, DS = 8, VLO = 300, VHI = 645, WALL = 6.5;
const CAP = [643, 625, 590, 515, 515];            // m/s by course kind: open, forest, lake, canyon, tunnel
const HAIRPIN = 411, CREST = 345, THRUST = 36, BRAKES = 70, SLOPE = 55, TURN = .68, TURNDRAG = 17; // m/s, m/s, m/s2, m/s2, m/s2 per unit sine of climb, rad/s
const thrust = v => THRUST * clamp((VHI + 4 - v) / 70, 0, 1); // tapers out near top speed
const PILOTS = [ // name, marker colour, cornering skill, straight-line pace, lane habit, line commitment, height habit (m)
  ['KITE', 0x4d8bff, 132, 590, -.45, .85, 30], ['FLINT', 0xaef01a, 118, 615, .35, .55, 16], ['MOTH', 0xffbc0a, 140, 570, .10, 1.0, 44],
  ['TARN', 0xff3f9d, 108, 605, -.15, .70, 22], ['VEX', 0x2fd08a, 126, 580, .55, .75, 36], ['BRIAR', 0x19d3e6, 112, 585, -.60, .60, 12], ['ORCA', 0xa878ff, 122, 600, .20, .90, 26]];
const TIMES = [46.6, 47.9, 49.2, 50.6, 52.1, 53.7, 55.4];       // lap targets, s; dealt out by the seed
const GRID = [[70, -22], [56, 24], [42, -36], [28, 34], [14, -18], [-18, 20], [-36, -30]]; // m ahead of the player, m right of centre
const SLOW = [.04, .08, .13, .18, .23, .29, .35], FAST = [.10, .11, .12, .13, .14, .15, .16]; // rubber band by rank, ahead / behind the player

const clamp = (x, a, b) => x < a ? a : x > b ? b : x, smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const generator = seed => { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

export function createRivals(ctx, course, opts = {}) {
  const seed = opts.seed ?? 1, L = course.length, frame = course.frame(), ahead = course.frame();
  const make = opts.make || (livery => makeJet(ctx, livery));

  // ---------------------------------------------------------------- the course as the pilots read it
  const N = Math.max(16, Math.round(L / DS)), step = L / N;
  const heading = new Float64Array(N), curve = new Float32Array(N), narrow = new Float32Array(N), room = new Float32Array(N), sample = new Float32Array(N * 3);
  const kind = new Uint8Array(N), height = new Float64Array(N), slope = new Float32Array(N), crest = new Float32Array(N);
  for (let i = 0; i < N; i++) { course.at(i * step, frame); heading[i] = Math.atan2(frame.tan.x, -frame.tan.z); sample.set([frame.pos.x, frame.pos.y, frame.pos.z], i * 3); narrow[i] = frame.halfW; kind[i] = frame.kind; height[i] = frame.floor; }
  const turnAt = i => { const d = heading[(i + 1) % N] - heading[i]; return Math.atan2(Math.sin(d), Math.cos(d)) / step; };
  for (let i = 0; i < N; i++) { let c = 0; const w = Math.round(48 / step); for (let k = -w; k <= w; k++) c += turnAt((i + k + N) % N); curve[i] = c / (2 * w + 1); } // + = turning right
  const w64 = Math.max(1, Math.round(64 / step));
  for (let i = 0; i < N; i++) slope[i] = (height[(i + w64) % N] - height[(i - w64 + N) % N]) / (2 * w64 * step);
  for (let i = 0; i < N; i++) crest[i] = -(slope[(i + w64) % N] - slope[(i - w64 + N) % N]) / (2 * w64 * step); // + = the ground falls away
  // half width to plan in: a narrower place ahead closes in gradually (9 m per 100), so even a sudden step in the walls is flown, not hit
  for (let i = 0; i < N; i++) { let m = 1e9; const a = -Math.round(32 / step), b = Math.round(900 / step); for (let k = a; k <= b; k++) m = Math.min(m, narrow[(i + k + N) % N] + Math.max(0, k * step - 150) * .09); room[i] = Math.max(1, m - WALL - 1); }
  const look = (arr, s) => { const u = course.wrap(s) / step, i = Math.floor(u) % N, f = u - Math.floor(u); return arr[i] + (arr[(i + 1) % N] - arr[i]) * f; };
  // solid rocks and posts stand inside the corridor, off the line: how far right and left of it a jet may be, closing in gently
  // ahead of each one. Continuous along the lap, so it can be a hard limit like the walls without anyone jumping.
  const toRight = new Float32Array(N).fill(1e4), toLeft = new Float32Array(N).fill(1e4);
  for (const m of course.landmarks || []) {
    if (!m.solid) continue;
    const half = m.size[0] / 2, r = m.type === 'spire' ? half * (1 - 6 / m.size[1]) + 1.5 : half; // a cone, seen at jet height
    const bound = m.lat >= 0 ? toRight : toLeft, free = Math.abs(m.lat) - r - 7;                  // 7: half a wing span and a bit
    for (let i = 0; i < N; i++) {
      const d = course.delta(i * step, m.s), far = d >= 0 ? (d - r - 25) * .055 : (-d - r - 15) * .2;
      bound[i] = Math.min(bound[i], free + Math.max(0, far));
    }
  }

  // speed along the lap for one pilot: the limit of each place (the course's own reference speed where it has one, else kind, bend
  // and crest), then braking and acceleration passes with the climbs and dives in them; scaled until the lap takes the target time
  const reference = course.samples?.speed;
  function profile(cornering, top, target, phase) {
    const limit = new Float32Array(N), v = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // bends are limited by turn rate, as the reference flies them (about 39 deg/s)
      if (reference) { // the reference pilot, with this one's own taste: quicker or slower through bends, strong and weak stretches
        const s = i * step, bendy = smooth((Math.abs(curve[i]) - .0004) / .0008);
        limit[i] = reference[Math.floor(s / course.DS) % reference.length] * (1 + bendy * (cornering - 124) / 124 * .2 + .025 * Math.sin(s * .0019 + phase));
        continue;
      }
      const bend = Math.max(HAIRPIN, TURN * Math.sqrt(cornering / 124) / Math.max(1e-6, Math.abs(curve[i]))), fall = Math.max(CREST, Math.sqrt(150 / Math.max(1e-6, crest[i])));
      limit[i] = Math.min(CAP[kind[i]] ?? VHI, top + 30, bend, fall);
    }
    let k = 1;
    for (let it = 0; it < 14; it++) {
      // canyon and tunnel are scaled half as hard: their speeds stay near the reference's, the open country makes the difference
      for (let i = 0; i < N; i++) v[i] = clamp(limit[i] * (kind[i] >= 3 ? Math.sqrt(k) : k), VLO, VHI);
      for (let lap = 0; lap < 2; lap++) {
        for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % N] ** 2 + 2 * (BRAKES + SLOPE * Math.max(0, slope[i])) * step));
        for (let i = 0; i < N; i++) { const j = (i + 1) % N, a = thrust(v[i]) * Math.max(1, k) - SLOPE * slope[i]; v[j] = Math.max(VLO, Math.min(v[j], Math.sqrt(Math.max(0, v[i] ** 2 + 2 * a * step)))); }
      }
      let t = 0; for (let i = 0; i < N; i++) t += step / v[i];
      if (it < 13) k = clamp(k * (t / target) ** 1.4, .4, 1.6);
    }
    return { plan: v, k: Math.max(1, k) };
  }

  // ---------------------------------------------------------------- the pilots
  const order = [0, 1, 2, 3, 4, 5, 6], deal = generator(seed * 7919 + 17);
  for (let i = 6; i > 0; i--) { const j = Math.floor(deal() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
  const group = new THREE.Group(); group.name = 'rivals';
  const list = [], jets = [], pilots = [];
  PILOTS.forEach(([name, color, cornering, top, lane, commit, height], i) => {
    const rank = order[i];
    list.push({ name, color, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), s: 0, finished: false, time: 0, speed: 450, lat: 0, up: 20, gone: 0, afterburner: 0, brake: 0, turn: 0, throttle: .8 });
    const jet = make(LIVERIES[1 + i]); jets.push(jet); group.add(jet);
    // seven of them, mostly small on screen: lower detail sooner, and nothing into the player's shadow map
    const lod = jet.userData.lod; if (lod) { lod.levels[1].distance = 40; lod.levels[2].distance = 150; }
    jet.traverse(o => { o.castShadow = false; });
    for (const o of jet.children || []) if (lod && o.isMesh && o !== jet.userData.flame && o.name !== 'vapour') o.layers.set(31); // nav-light halos: seven draws for a few pixels
    const phase = deal() * 6.28;
    pilots.push({ rank, lane, commit, height, ...profile(cornering, top, TIMES[rank] - .35 - rank * .05, phase), phase,
      grid: GRID[6 - rank], // the slower start further up: there is someone to pass, and the quick ones come through
      s: 0, gone: 0, v: 450, lat: 0, up: 20, vlat: 0, vup: 0, bank: 0, roll: 0, clock: 0,
      next: 0, kind: 0, left: 0, amount: 0, braking: false, hold: 0, pass: 0, passFor: 0, prev: new Float64Array(5),
      surf: { throttle: .8, afterburner: 0, gear: 0, elevatorL: 0, elevatorR: 0, rudder: 0, flap: 0, brake: 0, vapour: 0 } });
  });

  // ---------------------------------------------------------------- the player, followed along the course (never pushed)
  const player = { has: false, s: 0, gone: 0, lat: 0, up: 0, v: 0, i: -1 };
  const d2 = (p, i) => (p.x - sample[i * 3]) ** 2 + (p.z - sample[i * 3 + 2]) ** 2;
  function trackPlayer() {
    const ac = ctx.ac; if (!ac?.pos) { player.has = false; return; }
    const p = ac.pos;
    let i = player.i;
    if (i < 0 || d2(p, i) > 160000) { let best = Infinity; for (let j = 0; j < N; j++) { const d = d2(p, j); if (d < best) { best = d; i = j; } } }
    for (let d = d2(p, i); ;) { let j = (i + 1) % N, e = d2(p, j); if (e >= d) { j = (i + N - 1) % N; e = d2(p, j); if (e >= d) break; } i = j; d = e; }
    player.i = i; course.at(i * step, frame);
    const dx = p.x - frame.pos.x, dz = p.z - frame.pos.z, along = dx * frame.tan.x + dz * frame.tan.z, s = course.wrap(i * step + along);
    if (player.has) player.gone += course.delta(player.s, s); else player.gone = course.delta(0, s);
    player.s = s; player.lat = dx * frame.right.x + dz * frame.right.z; player.up = p.y - frame.floor; player.v = ac.tas ?? ac.vel?.length() ?? 450; player.has = true;
  }

  // ---------------------------------------------------------------- one step of one pilot
  let random = generator(seed), time = 0, acc = 0;
  const ground = (x, z) => ctx.sys?.terrain?.heightAt ? ctx.sys.terrain.heightAt(x, z) : -1e9;

  function think(i) {
    const p = pilots[i], r = list[i], s = p.s;
    course.at(s, frame);
    const height = frame.ceil - frame.floor, hw = look(room, s), k = look(curve, s), k2 = look(curve, s + 320);
    // --- mistakes
    if ((p.next -= H) <= 0) { p.next = 5 + random() * 10 + (6 - p.rank) * .6; p.kind = 1 + Math.floor(random() * 3); p.left = .7 + random() * .9; p.amount = random() < .5 ? -1 : 1; }
    if (p.left > 0) p.left -= H; else p.kind = 0;
    // --- where to be: wide on the way in, tight through the bend, a habit of lane, a little wander
    const bend = clamp(k / .0007, -1, 1), next = clamp(k2 / .0007, -1, 1);
    let lat = (p.lane * .42 * (1 - Math.abs(bend) * .6) + p.commit * (bend * .72 - next * .42 * (1 - Math.abs(bend))) + .16 * Math.sin(s * .0041 + p.phase) + .09 * Math.sin(s * .0137 + p.phase * 3)) * hw;
    let up = p.height * (.8 + .35 * Math.sin(s * .0023 + p.phase * 2)) + 4 * Math.sin(s * .011 + p.phase);
    if (height > 120) up = clamp(up, 7, 70); else up = clamp(up / 48, .18, .72) * height;
    let want = look(p.plan, s + p.v * .2);
    if (p.kind === 1) lat -= Math.sign(bend || p.amount) * hw * .55;           // runs wide
    else if (p.kind === 2) { lat += p.amount * Math.min(14, hw * .4) * Math.sin(p.left * 9); up += Math.sin(p.left * 7) * 3; } // wobble
    else if (p.kind === 3) want *= .9;                                           // lifts off

    // --- traffic
    p.passFor -= H;
    let lead = 1e9, push = 0, pushUp = 0, tight = false, chase = 1;
    for (let j = -1; j < pilots.length; j++) {
      if (j === i || (j < 0 && !player.has)) continue;
      const o = j < 0 ? player : pilots[j], gap = course.delta(s, o.s);
      // the player can come through much faster than another rival: start getting out of the way sooner
      const closing = j < 0 ? Math.abs(o.v - p.v) : 0, reach = 30 + closing * 1.8;
      if (gap < -(o.v > p.v ? reach : 30) || gap > 130 + closing * 1.5) continue;
      const dl = p.lat - o.lat, du = p.up - o.up;
      if (gap > 4 && gap < 110 + closing * 1.5 && Math.abs(dl) < 17 && Math.abs(du) < 11 && gap < lead && p.v > o.v - 25) {
        lead = gap;
        if (p.passFor <= 0) { const right = Math.min(hw, look(toRight, s)) - o.lat, left = Math.min(hw, look(toLeft, s)) + o.lat; p.pass = Math.max(right, left) < 19 ? 2 : (dl >= 0 ? (right > 18 ? 1 : -1) : (left > 18 ? -1 : 1)); p.passFor = 1.4; }
        if (p.pass === 2) up = o.up + (o.up + 13 < height - 5 ? 13 : -13); else lat = o.lat + p.pass * 20;
        if (gap < 34 && Math.abs(dl) < 11 && Math.abs(du) < 8) { want = Math.min(want, o.v - 8); tight = true; } // tucked in behind until there is room
      }
      if (gap > -(o.v > p.v ? reach : 30) && gap < (p.v > o.v ? reach : 30)) {
        const d = Math.hypot(dl, du * 1.5);
        const room2 = j < 0 ? 32 : 21;
        if (d < room2) { const f = (1 - d / room2) * (j < 0 ? 380 : 90), ux = d > .1 ? dl / d : (i & 1 ? 1 : -1), uy = d > .1 ? du * 1.5 / d : .3; push += ux * f; pushUp += uy * f * .7; }
      }
    }
    // --- arches (under them) and gates (through them)
    for (let a = 0; a < course.arches.length; a++) { const arch = course.arches[a], d = course.delta(s, arch.s); if (d > -40 && d < 420) up = Math.min(up, arch.bottom - 7); }
    for (let g = 0; g < course.gates.length; g++) {
      const gate = course.gates[g], d = course.delta(s, gate.s); if (d < -20 || d > 380) continue;
      const t = smooth(1 - (d - 90) / 290), w = Math.max(2, gate.halfW - 8), h = Math.max(2, gate.halfH - 6);
      course.at(gate.s, ahead); const gu = gate.y - ahead.floor;
      lat += (clamp(lat, gate.lat - w, gate.lat + w) - lat) * t; up += (clamp(up, gu - h, gu + h) - up) * t;
    }
    // --- keep the plan inside the walls, clear of the rocks, over the ground
    const soon = s + p.v * .6;
    lat = clamp(lat, -Math.min(hw, look(toLeft, s), look(toLeft, soon)), Math.min(hw, look(toRight, s), look(toRight, soon)));
    if (frame.kind !== 4) {
      course.at(s + p.v * .25, ahead);
      const g = ground(ahead.pos.x + ahead.right.x * p.lat, ahead.pos.z + ahead.right.z * p.lat) - ahead.floor;
      if (g > -40 && g < height - 12) up = Math.max(up, g + 7);
    }
    up = clamp(up, 6, Math.max(6, height - 5));

    // --- fly it
    const narrowNow = frame.halfW < 45, w = narrowNow ? 3.1 : 1.9;
    const al = clamp((lat - p.lat) * w * w - p.vlat * 2 * w * .9, -85, 85) + clamp(push, -260, 260), au = clamp((up - p.up) * 6.5 - p.vup * 4.6, -70, 70) + clamp(pushUp, -90, 90);
    p.vlat = clamp(p.vlat + al * H, -75, 75); p.vup = clamp(p.vup + au * H, -45, 45);
    // rubber band: a light hand, firmer only on the tail-enders when the player has fallen a long way back
    if (player.has && time > 4) {
      const gap = p.gone - player.gone;
      const band = gap > 0 ? 1 - SLOW[p.rank] * smooth((gap - 120) / 900) : 1 + FAST[p.rank] * smooth((-gap - 80) / 520);
      want *= band; chase = Math.max(1, band);
    }
    // the start: everyone goes hard off the line for a few seconds, so a player who only cruises is in the pack, not through it
    if (player.has && time < 10) want = Math.max(want, Math.min(Math.max(470, player.v + 30) - p.rank * 7, player.v + 45 - p.rank * 9) * smooth((10 - time) / 4));
    want = clamp(want, VLO - 40, VHI);
    // as the player has it: BRAKE is on or off (full strength), otherwise full thrust, so only gravity and hard turns take speed off
    const sine = frame.tan.y, over = p.v - want;
    p.hold -= H;
    if (!p.braking && p.hold <= 0 && over > (tight ? 5 : 12)) { p.braking = true; p.hold = .25; } else if (p.braking && p.hold <= 0 && over < 1) { p.braking = false; p.hold = .3; }
    const dv = p.braking ? -BRAKES - SLOPE * Math.max(0, sine) : Math.min(thrust(p.v / chase) * p.k + (chase - 1) * 260 + (time < 10 ? 20 : 0) - SLOPE * sine, Math.max((want - p.v) * 2.4, -TURNDRAG));
    p.v = Math.max(VLO - 40, p.v + dv * H);
    p.lat += p.vlat * H; p.up += p.vup * H;
    const d = p.v * H; p.s = course.wrap(s + d); p.gone += d;

    // --- hard limits: nothing leaves the corridor
    course.at(p.s, frame);
    const hh = frame.ceil - frame.floor, edge = Math.max(.5, frame.halfW - WALL);
    if (p.lat > edge) { p.lat = edge; p.vlat = Math.min(0, p.vlat); } else if (p.lat < -edge) { p.lat = -edge; p.vlat = Math.max(0, p.vlat); }
    const lo = Math.min(4, hh / 2), hi = Math.max(lo, hh - 3.5);
    if (p.up < lo) { p.up = lo; p.vup = Math.max(0, p.vup); } else if (p.up > hi) { p.up = hi; p.vup = Math.min(0, p.vup); }
    const rocksR = look(toRight, p.s), rocksL = -look(toLeft, p.s);
    if (p.lat > rocksR) { p.lat = rocksR; p.vlat = Math.min(0, p.vlat); } else if (p.lat < rocksL) { p.lat = rocksL; p.vlat = Math.max(0, p.vlat); }
    if (frame.kind === 4) {
      const axis = hh - frame.halfW, v = p.up - axis, r = Math.hypot(p.lat, v);
      if (r > edge) { const f = edge / r; p.lat *= f; p.up = Math.max(lo, axis + v * f); p.vlat *= .9; p.vup *= .9; }
    }
    // attitude: banked into the turn and into any change of line
    const side = p.v * p.v * look(curve, p.s) + al, bank = clamp(Math.atan(side / 55), -1.38, 1.38);
    const before = p.bank; p.bank += (bank - p.bank) * Math.min(1, H * 5.5); p.roll = (p.bank - before) / H;
    if (!r.finished) { if (p.gone > 0) p.clock += H; if (p.gone >= L) { r.finished = true; r.time = p.clock - (p.gone - L) / p.v; } }
  }

  // ---------------------------------------------------------------- show the state between the last two steps
  const F = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3(), B = new THREE.Vector3(), M = new THREE.Matrix4(), Y = new THREE.Vector3(0, 1, 0);
  function pose(i, a, dt) {
    const p = pilots[i], r = list[i], q = p.prev;
    const s = course.wrap(q[0] + course.delta(q[0], p.s) * a), lat = q[1] + (p.lat - q[1]) * a, up = q[2] + (p.up - q[2]) * a, bank = q[3] + (p.bank - q[3]) * a;
    course.at(s, frame); course.at(s + 6, ahead);
    r.s = s; r.lat = lat; r.up = up; r.gone = q[4] + (p.gone - q[4]) * a; r.speed = p.v;
    r.pos.copy(frame.pos).addScaledVector(frame.right, lat); r.pos.y = frame.floor + up;
    F.copy(frame.tan).multiplyScalar(p.v).addScaledVector(frame.right, p.vlat); F.y += p.vup; r.vel.copy(F); F.normalize();
    R.crossVectors(F, Y).normalize(); U.crossVectors(R, F);
    const c = Math.cos(bank), n = Math.sin(bank);
    B.copy(R).multiplyScalar(c).addScaledVector(U, -n); U.multiplyScalar(c).addScaledVector(R, n);
    M.makeBasis(B, U, F.negate()); r.quat.setFromRotationMatrix(M);

    const k = look(curve, s), load = Math.abs(p.v * p.v * k), hard = clamp((load - 45) / 80 + Math.abs(p.roll) * .12, 0, 1);
    r.turn += (hard - r.turn) * Math.min(1, dt * 6);
    r.brake = p.braking ? 1 : 0; r.afterburner = 1 - r.brake; r.throttle = r.brake ? .7 : 1;
    const jet = jets[i]; jet.position.copy(r.pos); jet.quaternion.copy(r.quat);
    const m = p.surf, pull = clamp(load / 150, 0, .7), roll = clamp(p.roll * .55, -1, 1);
    m.throttle = r.throttle; m.afterburner = r.afterburner; m.brake = r.brake; m.fast = fastness(p.v); m.vapour = clamp((r.turn - .4) / .5, 0, 1);
    m.elevatorL = -pull + roll * .5; m.elevatorR = -pull - roll * .5; m.rudder = clamp(-p.vlat * .012, -.5, .5);
    jet.userData.set?.(m);
    const flame = jet.userData.flame; if (flame && ctx.ac?.pos) flame.visible &&= r.pos.distanceToSquared(ctx.ac.pos) < 450 * 450; // further off fx.js's glow is all that shows
  }
  const keep = p => { const q = p.prev; q[0] = p.s; q[1] = p.lat; q[2] = p.up; q[3] = p.bank; q[4] = p.gone; };

  // the course's own grid if it has one (8 slots, front first: the one nearest the player is theirs), else places round the player
  const spot = course.frame();
  function slots(start) {
    if (!course.grid || course.grid.length < 8) return null;
    let at = ctx.ac?.pos, best = 0, d = Infinity;
    course.at(L + start, spot); // where race.js puts the player
    if (!at || at.distanceTo(spot.pos) > 400) at = spot.pos;
    course.grid.forEach((g, i) => { course.at(g.s + start + 60, ahead); const e = Math.hypot(ahead.pos.x + ahead.right.x * g.lat - at.x, ahead.pos.z + ahead.right.z * g.lat - at.z); if (e < d) { d = e; best = i; } });
    return course.grid.filter((g, i) => i !== best).slice(0, 7);
  }

  function reset(start = -60) { // start: m from the line of the grid's zero (the race's rolling start puts it further back)
    random = generator(seed); time = 0; acc = 0; player.has = false; player.i = -1;
    const grid = slots(start); // race.js puts the player this far before the line
    for (let i = 0; i < pilots.length; i++) {
      const p = pilots[i], r = list[i], g = grid?.[6 - p.rank]; // the slower start further up: there is someone to pass
      p.gone = g ? course.delta(0, g.s) + start + 60 : start + p.grid[0]; p.s = course.wrap(p.gone); course.at(p.s, frame);
      p.lat = g ? g.lat : clamp(p.grid[1], -look(room, p.s), look(room, p.s)); p.up = g ? g.up : clamp(14 + p.height * .5, 6, frame.ceil - frame.floor - 5);
      p.v = 440; p.vlat = p.vup = p.bank = p.roll = 0; p.braking = false; p.hold = 0; p.clock = 0; p.kind = 0; p.left = 0; p.next = 3 + random() * 9; p.pass = 0; p.passFor = 0;
      keep(p); r.finished = false; r.time = 0; r.turn = 0; pose(i, 1, 0);
    }
  }
  reset();

  return {
    group, list, reset,
    update(dt) {
      if (!(dt > 0)) return;
      trackPlayer();
      if (time === 0 && player.has) for (const p of pilots) p.v = clamp(player.v, 440, VHI); // a rolling start, at the player's speed
      acc += Math.min(dt, .25);
      while (acc >= H - 1e-9) {
        for (let i = 0; i < pilots.length; i++) keep(pilots[i]);
        for (let i = 0; i < pilots.length; i++) think(i);
        acc -= H; time += H;
      }
      const a = clamp(acc / H, 0, 1);
      for (let i = 0; i < pilots.length; i++) pose(i, a, dt);
    },
  };
}
