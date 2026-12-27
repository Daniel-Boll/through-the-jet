// node tests/run_race.mjs   Race rules and records (owner: WP7). No browser: the jet is flown kinematically along the course.
import * as THREE from 'three';
import { createCourse } from '../src/run/course.js';
import { createRace, PENALTY, COUNT, formatTime } from '../src/run/race.js';
import { createRecords, medalFor, medalTime, MEDALS } from '../src/run/records.js';

let failed = 0, passed = 0;
const check = (name, ok, got) => { if (!ok) failed++; else passed++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got)); };

// ------------------------------------------------------------------ storage
const memory = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), map: m }; };
const useStore = s => Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: typeof s === 'function' ? s : () => s });

// ------------------------------------------------------------------ a second course: tighter turns, 200 m of climb and fall, other order, other gates
function variedCourse() {
  const DS = 4, M = 6000, R = 2100, X = [], Y = [], Z = [], S = [0];
  for (let i = 0; i <= M; i++) {
    const t = i / M * Math.PI * 2, r = R * (1 + .24 * Math.cos(5 * t + .4) + .08 * Math.cos(9 * t));
    X.push(r * Math.sin(t)); Z.push(-r * Math.cos(t)); Y.push(300 + 200 * Math.sin(4 * t));
    if (i) S.push(S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]));
  }
  const length = Math.round(S[M] / DS) * DS, scale = length / S[M];
  const wrap = s => ((s % length) + length) % length, delta = (a, b) => { const d = wrap(b - a); return d > length / 2 ? d - length : d; };
  const frame = () => ({ s: 0, pos: new THREE.Vector3(), tan: new THREE.Vector3(), right: new THREE.Vector3(), halfW: 0, floor: 0, ceil: 0, kind: 0 });
  const at = (s, o) => {
    s = wrap(s); const d = s / scale; let lo = 0, hi = M; while (hi - lo > 1) { const m = lo + hi >> 1; if (S[m] <= d) lo = m; else hi = m; }
    const f = (d - S[lo]) / (S[hi] - S[lo]), mix = A => A[lo] + (A[hi] - A[lo]) * f;
    o.s = s; o.pos.set(mix(X) * scale, mix(Y), mix(Z) * scale); o.tan.set((X[hi] - X[lo]) * scale, Y[hi] - Y[lo], (Z[hi] - Z[lo]) * scale).normalize();
    o.right.set(-o.tan.z, 0, o.tan.x).normalize(); o.floor = o.pos.y; o.halfW = 30; o.ceil = o.floor + 120; o.kind = 0; return o;
  };
  const f = frame(), gates = [0, .07, .16, .31, .38, .52, .66, .71, .83, .9].map((q, i) => { const s = Math.round(q * length / DS) * DS; at(s, f); return { s, lat: i % 3 - 1, y: f.floor + 24 + (i % 2) * 6, halfW: 26 + i % 3 * 4, halfH: 18 }; });
  return { length, DS, gates, at, frame, wrap, delta, segments: [] };
}

// ------------------------------------------------------------------ a race round a course
function rig(course, { field = 0, store = memory(), deaf = false, key } = {}) {
  useStore(store);
  const events = [], on = {}, f = course.frame();
  const ctx = {
    ac: { pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion() }, sys: {}, actions: {}, paused: false,
    game: { mode: 'run', state: 'menu', time: 0, result: null, objective: null },
    on: (n, fn) => (on[n] ||= []).push(fn), emit: (n, d) => { events.push([n, d]); for (const fn of on[n] || []) fn(d); },
  };
  const jet = { s: 0, lat: 0, up: 24, speed: 450 };
  const flight = { state: { s: 0, lat: 0, scraping: false }, reset(s, lat = 0) { jet.s = course.wrap(s); jet.lat = lat; jet.up = 24; put(); } };
  function put() { course.at(jet.s, f); ctx.ac.pos.copy(f.pos).addScaledVector(f.right, jet.lat); ctx.ac.pos.y = f.floor + jet.up; ctx.ac.vel.copy(f.tan).multiplyScalar(jet.speed); flight.state.s = course.wrap(jet.s); flight.state.lat = jet.lat; }
  const rivals = {
    list: Array.from({ length: field }, (_, i) => ({ name: 'R' + i, color: 0xffffff, pos: new THREE.Vector3(), s: 0, speed: 420 + i * 15, finished: false })),
    reset(start = -60) { this.list.forEach((r, i) => { r.s = course.wrap((deaf ? -60 : start) + (i - 3) * 12); }); },
  };
  const records = createRecords(key), race = createRace(ctx, { course, flight, rivals, records });
  // one frame: move the jet ds metres along the course (following each gate's offset unless told otherwise), the rivals at their own speeds
  function frame(dt, { speed = 450, lat, up, hold = false } = {}) {
    jet.speed = speed;
    if (!hold) {
      jet.s += speed * dt;
      // by default steer through the next gate
      const g = course.gates[race.progress.phase === 'count' ? 0 : race.progress.gate];
      jet.lat = lat !== undefined ? (typeof lat === 'function' ? lat(jet) : lat) : g.lat;
      course.at(g.s, f); const gy = g.y - f.floor; jet.up = up !== undefined ? (typeof up === 'function' ? up(jet) : up) : gy;
      put();
    }
    if (ctx.game.state !== 'paused') for (const r of rivals.list) r.s = course.wrap(r.s + r.speed * dt);
    race.update(dt);
  }
  const fly = (dt, o, until = () => ctx.game.state === 'complete', max = 2e5) => { let i = 0; while (!until() && i < max) { frame(dt, o); i++; } return i; };
  const count = n => events.filter(e => e[0] === n).length;
  return { ctx, race, records, rivals, flight, jet, events, count, frame, fly, put, store };
}

const stub = createCourse(1), courses = [['stub course', stub], ['varied course', variedCourse()]];

for (const [name, course] of courses) {
  const L = course.length, n = course.gates.length;
  console.log(`\n-- ${name}: ${L} m, ${n} gates`);

  // gates at any speed, frame rate and angle
  let bad = 0, runs = 0; const errs = [];
  for (const speed of [200, 450, 620, 900]) for (const dt of [1 / 240, 1 / 60, 1 / 20, .1]) {
    const r = rig(course); r.race.start({ laps: 1 }); r.fly(dt, { speed }); runs++;
    const ok = r.ctx.game.state === 'complete' && r.race.progress.missed === 0 && r.count('run:split') === n - 1 && r.count('run:finish') === 1;
    if (!ok) { bad++; errs.push(`${speed} m/s dt ${dt.toFixed(4)}: missed ${r.race.progress.missed}, splits ${r.count('run:split')}`); }
    else if (Math.abs(r.race.progress.time - L / speed) > dt + .05) { bad++; errs.push(`${speed} m/s dt ${dt.toFixed(4)}: time ${r.race.progress.time.toFixed(3)} want ${(L / speed).toFixed(3)}`); }
  }
  check(`${runs} laps at 200..900 m/s, 10..240 Hz: every gate taken, clock right to a frame`, !bad, errs.slice(0, 3).join('; '));

  // oblique: the jet sweeps sideways and up and down across the opening while crossing
  for (const [slope, dt] of [[.7, 1 / 60], [1.7, 1 / 60], [1.7, 1 / 20]]) {
    const r = rig(course); r.race.start({ laps: 1 });
    const through = axis => j => { const g = course.gates[r.race.progress.gate], d = course.delta(g.s, j.s), c = axis === 'lat' ? g.lat : g.y - course.at(g.s, course.frame()).floor; return c + Math.max(-60, Math.min(60, d * slope)) + 8; };
    r.fly(dt, { speed: 620, lat: through('lat'), up: through('up') });
    check(`oblique crossing, ${(Math.atan(slope) * 180 / Math.PI).toFixed(0)} deg off axis, dt ${dt.toFixed(3)}`, r.ctx.game.state === 'complete' && r.race.progress.missed === 0, 'missed ' + r.race.progress.missed);
  }

  // edges and penalties
  const offset = (dLat, dUp) => {
    const r = rig(course); r.race.start({ laps: 1 });
    r.fly(1 / 60, {}, () => r.race.progress.phase === 'race');
    const g = course.gates[1], gy = g.y - course.at(g.s, course.frame()).floor;
    r.fly(1 / 60, { lat: g.lat + dLat(g), up: gy + dUp(g) }, () => r.race.progress.gate !== 1);
    return r;
  };
  check('a wingtip inside the opening counts (4 m past the post)', offset(g => g.halfW + 4, () => 0).race.progress.missed === 0);
  check('outside to the side is a miss', offset(g => g.halfW + 9, () => 0).race.progress.missed === 1);
  check('outside to the other side is a miss', offset(g => -g.halfW - 9, () => 0).race.progress.missed === 1);
  check('over the top is a miss', offset(() => 0, g => g.halfH + 9).race.progress.missed === 1);
  {
    const r = offset(g => g.halfW + 40, () => 0), p = r.race.progress;
    check('a miss adds the penalty, emits run:miss, race goes on', p.penalty === PENALTY && r.count('run:miss') === 1 && r.ctx.game.state === 'playing' && p.gate === 2);
    r.fly(1 / 60);
    check('...and the finish time carries it', Math.abs(p.time - L / 450 - PENALTY) < .1 && r.ctx.game.result.rows.some(x => x[0] === 'Missed gates'), p.time.toFixed(3));
  }
  {
    // flown past far off the course: no plane crossing near the opening at all
    const r = rig(course); r.race.start({ laps: 1 }); r.fly(1 / 60, { lat: 400 });
    check('a whole lap 400 m wide of everything: every gate missed, race still finishes', r.ctx.game.state === 'complete' && r.race.progress.missed >= n - 1, 'missed ' + r.race.progress.missed);
  }

  // respawn: thrown back to the last gate, nothing is counted twice and nothing is skipped
  {
    const r = rig(course); r.race.start({ laps: 1 });
    r.fly(1 / 60, {}, () => r.race.progress.gate === 4);
    r.fly(1 / 60, {}, () => course.delta(course.gates[3].s, r.jet.s) > course.delta(course.gates[3].s, course.gates[4].s) * .8);
    r.ctx.emit('run:crash', {});
    check('crash says so', r.race.progress.message.text === 'CRASHED');
    r.jet.s = course.gates[3].s + 20; r.put();
    r.fly(1 / 60);
    check('respawn: the ghost splits stay at one per gate', r.race.progress.splits.length === n - 1);
    check('respawn: no miss, no double split, time includes the lost ground', r.race.progress.missed === 0 && r.count('run:split') === n - 1 && r.race.progress.time > L / 450 + 1, `${r.race.progress.missed} ${r.count('run:split')}`);
  }

  // laps, splits, best lap, results
  {
    const store = memory(), r = rig(course, { store }); r.race.start({});
    check('default is three laps with a count of three seconds', r.race.progress.laps === 3 && Math.abs(r.race.progress.count - COUNT) < .05);
    check('the run-up starts behind the line', course.delta(r.jet.s, 0) > 500, course.delta(r.jet.s, 0).toFixed(0) + ' m');
    r.fly(1 / 60, {}, () => r.race.progress.phase === 'race');
    check('clock starts at the line', r.race.progress.time < 1 / 30 && Math.abs(course.delta(0, r.jet.s)) < 12, r.race.progress.time.toFixed(4));
    r.fly(1 / 60, { speed: 450 }, () => r.race.progress.lap === 2);
    const lap1 = r.race.progress.lastLap;
    check('lap 1 counted, clock runs on', Math.abs(lap1 - L / 450) < .05 && r.race.progress.time >= lap1 && r.count('run:lap') === 1, formatTime(lap1));
    r.fly(1 / 60, { speed: 500 }, () => r.race.progress.gate === 3);
    const d = r.race.progress.split.delta, expect = course.gates[2].s / 500 - course.gates[2].s / 450;
    check('split against the best lap, negative when faster', d < 0 && Math.abs(d - expect) < .1 && r.race.progress.split.t > 1.9 && r.race.progress.split.t <= 2, d?.toFixed(3) + ' want ' + expect.toFixed(3));
    { const t0 = r.race.progress.time; r.fly(1 / 60, { speed: 200 }, () => r.race.progress.time > t0 + 2.05); check('the split is gone after two seconds', r.race.progress.split.t <= 0); }
    r.fly(1 / 60, { speed: 500 }, () => r.race.progress.lap === 3);
    r.fly(1 / 60, { speed: 430 });
    const g = r.ctx.game, p = r.race.progress;
    check('finishes after three laps', g.state === 'complete' && p.lapTimes.length === 3 && r.count('run:lap') === 3);
    check('result has the menu shape', g.result.success === true && typeof g.result.title === 'string' && g.result.time === p.time && g.result.rows.length > 4 && g.result.rows.every(x => typeof x[0] === 'string' && typeof x[1] === 'string'), JSON.stringify(g.result.rows.slice(0, 3)));
    check('time is the sum of the laps', Math.abs(p.lapTimes.reduce((a, b) => a + b, 0) - p.time) < 1e-6);
    check('best lap is the fast one', Math.abs(r.race.best() - Math.min(...p.lapTimes)) < 1e-9);
    check('best race kept', r.records.bestRace(3) === p.time);
    const again = rig(course, { store });
    check('records survive a reload', again.race.best() === r.race.best() && again.records.bestRace(3) === p.time && again.records.best().splits.length === n - 1);
    r.race.restart();
    check('restart is instant and keeps the settings', g.state === 'playing' && p.time === 0 && p.phase === 'count' && p.lap === 1 && p.laps === 3 && g.result === null && p.splits.length === 0 && p.penalty === 0);
  }

  // time attack
  {
    const r = rig(course, { field: 7 }); r.race.start({ attack: true });
    r.fly(.05, {}, () => r.race.progress.lap === 6);
    check('time attack runs on past any lap count', r.ctx.game.state === 'playing' && r.count('run:lap') === 5 && r.count('run:finish') === 0);
    r.race.restart(); check('restart stays in time attack', r.race.progress.attack === true);
    r.race.start({ attack: false, laps: 1 }); r.fly(.05, {});
    check('and can be left again', r.ctx.game.state === 'complete');
  }

  // places among eight
  for (const deaf of [false, true]) {
    const r = rig(course, { field: 7, deaf }); r.race.start({ laps: 2 }); const p = r.race.progress;
    if (!deaf) check('seven rivals share the run-up', r.rivals.list.every(v => Math.abs(course.delta(r.jet.s, v.s)) < 100));
    else {
      const at = r.jet.s; let held = 0; while (p.phase === 'count' && p.count > .15 && held < 400) { r.frame(1 / 60); held++; }
      check('rivals with a fixed grid: the field is held short of the line for the count', Math.abs(held / 60 - COUNT) < .1 && course.delta(at, r.jet.s) < 1 && r.rivals.list.every(v => Math.abs(course.delta(r.jet.s, v.s)) < 100), (held / 60).toFixed(2) + ' s');
      r.race.restart(); r.ctx.actions.fire(); r.fly(1 / 60, {}, () => p.phase === 'race', 60);
      check('...and the hold can be skipped', p.phase === 'race' && p.time < 1 / 30);
      r.race.restart();
    }
    r.fly(1 / 60, { speed: 465 }, () => p.lap === 2 && p.gate === 3);
    // rivals at 420, 435, 450 are behind 465; 465 is level; 480, 495, 510 ahead
    check('place from distance', p.place >= 4 && p.place <= 5, 'place ' + p.place);
    r.fly(1 / 60, { speed: 465 });
    const res = r.ctx.game.result, row = res.rows.find(x => x[0] === 'Place')[1];
    check('finish place out of eight', /^[45] \/ 8$/.test(row), row);
    const done = () => p.rivalTime.slice(0, 7).filter(t => t >= 0).length, home = done();
    for (let i = 0; i < 60 * 30; i++) r.frame(1 / 60, { hold: true });
    check('rivals race on after the finish', home >= 3 && done() === 7, `${home} then ${done()}`);
    const t = Array.from(p.rivalTime.slice(0, 7));
    check('rival times agree with their speeds', t.every((v, i) => Math.abs(v - 2 * L / (420 + i * 15)) < .6), t.map(v => v.toFixed(1)).join(' '));
  }
  {
    const r = rig(course, { field: 7 }); r.race.start({ laps: 1 }); r.fly(1 / 60, { speed: 610 });
    check('beat them all: first of eight', r.ctx.game.result.rows.find(x => x[0] === 'Place')[1] === '1 / 8' && r.race.progress.place === 1);
    const s = rig(course, { field: 7 }); s.race.start({ laps: 1 }); s.fly(1 / 60, { speed: 320 });
    check('crawl round: eighth of eight', s.ctx.game.result.rows.find(x => x[0] === 'Place')[1] === '8 / 8');
    const z = rig(course, { field: 0 }); z.race.start({ laps: 1 }); z.fly(1 / 60, {});
    check('no rivals: 1 / 1', z.ctx.game.result.rows.find(x => x[0] === 'Place')[1] === '1 / 1');
  }

  // a dead heat goes to the player
  {
    const r = rig(course, { field: 1 }); r.race.start({ laps: 1 }); r.rivals.list[0].speed = 450; r.rivals.list[0].s = r.jet.s; r.race.resync(); r.race.start({ laps: 1 }); r.rivals.list[0].s = r.jet.s;
    r.fly(1 / 60, { speed: 450 });
    check('a tie places the player first or second, never anything else', [1, 2].includes(r.race.progress.place), String(r.race.progress.place));
    // the same lap twice is not a new best
    const before = r.records.best().time; check('an equal time is not a new record', r.records.submit(before, []) === false);
  }

  // countdown, skip, pause
  {
    const r = rig(course, { field: 7 }); r.race.start({});
    for (let i = 0; i < 30; i++) r.frame(1 / 60);
    const before = course.delta(r.jet.s, 0);
    r.ctx.actions.fire();
    const after = course.delta(r.jet.s, 0);
    check('skip (the fire action) jumps to just short of the line', before > 500 && after > 0 && after < 70, `${before.toFixed(0)} -> ${after.toFixed(0)} m`);
    r.ctx.actions.fire(); check('skip twice does nothing more', Math.abs(course.delta(r.jet.s, 0) - after) < 1e-6);
    r.fly(1 / 60, {}, () => r.race.progress.phase === 'race');
    check('after a skip the clock still starts at the line', r.race.progress.time < 1 / 30 && r.race.progress.gate === 1);
    for (let i = 0; i < 60; i++) r.frame(1 / 60);
    const t = r.race.progress.time, s = r.jet.s; r.race.pause(true);
    for (let i = 0; i < 600; i++) r.frame(1 / 60, { hold: true });
    check('pause stops the clock', r.ctx.paused && r.ctx.game.state === 'paused' && r.race.progress.time === t);
    r.race.pause(false); r.frame(1 / 60);
    check('resume carries on', !r.ctx.paused && r.ctx.game.state === 'playing' && Math.abs(r.race.progress.time - t - 1 / 60) < 1e-9 && r.race.progress.missed === 0 && r.jet.s > s);
    const q = rig(course); q.race.start({ countdown: false }); check('countdown can be switched off', course.delta(q.jet.s, 0) < 70);
  }

  // wrong way, off course
  {
    const r = rig(course); r.race.start({ laps: 1 }); r.fly(1 / 60, {}, () => r.race.progress.gate === 2);
    for (let i = 0; i < 60; i++) { r.jet.s -= 450 / 60; r.put(); r.ctx.ac.vel.negate(); r.race.update(1 / 60); }
    check('wrong way', r.race.progress.wrongWay === true && r.race.progress.missed === 0);
    r.fly(1 / 60, {}, () => r.race.progress.gate === 3);
    check('...clears, and going back and forth costs nothing', r.race.progress.wrongWay === false && r.race.progress.missed === 0);
    for (let i = 0; i < 60; i++) r.frame(1 / 60, { lat: 400 });
    check('off course', r.race.progress.offCourse === true);
  }
}

// ------------------------------------------------------------------ records and storage
console.log('\n-- records');
{
  const L = stub.length;
  check('medals: faster is better, none for a slow lap', MEDALS.every(([m, v]) => medalFor(medalTime(v, L, 1), L, 1) === m) && medalFor(L / 300, L, 1) === null);
  check('formatTime', formatTime(61.2345) === '1:01.235' && formatTime(0) === '0:00.000' && formatTime(undefined) === '-:--.---', formatTime(61.2345));
  const blocked = [
    ['access throws', () => { throw new Error('blocked'); }],
    ['every call throws', { getItem() { throw new Error('x'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('x'); } }],
    ['no storage', null],
    ['rubbish', { getItem: () => '{not json', setItem() {}, removeItem() {} }],
    ['wrong types', { getItem: () => '{"time":"fast","splits":7,"races":[1,"a"],"medals":{"lap":"Tin"}}', setItem() {}, removeItem() {} }],
    ['a number', { getItem: () => '7', setItem() {}, removeItem() {} }],
  ];
  for (const [name, s] of blocked) {
    let ok = false, err;
    try {
      const r = rig(stub, { store: s }); r.race.start({ laps: 1 }); r.fly(.05, {});
      ok = r.ctx.game.state === 'complete' && r.records.best()?.time === r.race.progress.time; r.records.clear(); ok &&= r.records.best() === null;
    } catch (e) { err = e.message; }
    check('broken storage: ' + name, ok, err);
  }
  const m = memory(); useStore(m);
  m.setItem('k', JSON.stringify({ time: 40, splits: [3, 6] }));
  const old = createRecords('k'); old.use('a');
  check('an old record without a course is kept', old.best()?.time === 40);
  old.submit(39, [3, 6]);
  const other = createRecords('k'); other.use('b');
  check('another course starts clean', other.best() === null && other.bestRace(1) === null);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
