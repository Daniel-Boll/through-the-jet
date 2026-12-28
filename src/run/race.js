// Race rules (owner: WP7).
// createRace(ctx, { course, flight, rivals, records }) -> { update(dt), start(opts?), restart(), skip(), pause(on), resync(), seek(lap?), rivals, progress }
//   opts { laps = 3, attack = false, countdown = true }: attack = endless laps against your best lap. restart() keeps them.
//   resync(): the jet was teleported (test hook); the jump is not counted as distance.
//   seek(lap): take the jet's present position as the race position in that lap (tests and captures).
// Start: rolling. The jets run up to the line, the count follows the distance left, the clock starts as the line is crossed.
//   skip() (Space, gamepad A, locked click, a tap on the picture) moves the field to just short of the line.
//   This needs rivals.reset(start) to put the field `start` metres from the line. Rivals that ignore it (a fixed grid
//   behind the line) get a held grid instead: the field waits just short of the line for the count.
// Gates: each is a plane across the course; the jet's path between two frames is tested against it, so no speed or frame rate can miss it.
//   Outside the opening, or flown past without crossing: + PENALTY seconds, the race goes on.
// Writes ctx.game (state, time, objective, result), ctx.paused. Events: 'run:start', 'run:split' {i, time, delta} (time = into the lap),
//   'run:lap' {lap, time, delta, best}, 'run:miss' {i}, 'run:finish' {time, best}.
import { medalFor, medalTime, medalRank, MEDALS } from './records.js';

export const formatTime = t => { if (!(t >= 0)) return '-:--.---'; const ms = Math.round(t * 1000); return `${ms / 60000 | 0}:${String((ms / 1000 | 0) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };

export const PENALTY = 3;     // s for a missed gate
const SPLIT = 2; // s a split stays on the HUD
export const COUNT = 3;       // s of run-up before the line at cruise speed
const CRUISE = 450;           // m/s, flight.js VCRUISE
const SHORT = 60;             // m before the line after a skip
const MARGIN = 5;             // m: a wingtip through the opening counts
const MISSED = 90;            // m past a gate with no crossing: flown past
const MISS_TEXT = `GATE MISSED  +${PENALTY} S`;

export function createRace(ctx, { course, flight, rivals, records }) {
  const L = course.length, G = course.gates, n = G.length, frame = course.frame();
  records.use?.(`${Math.round(L)}:${n}`);
  // gate planes: centre, forward and right (horizontal), half sizes
  const planes = G.map((g, i) => {
    course.at(g.s, frame); const h = Math.hypot(frame.tan.x, frame.tan.z) || 1;
    return { x: frame.pos.x + frame.right.x * g.lat, y: g.y, z: frame.pos.z + frame.right.z * g.lat, fx: frame.tan.x / h, fz: frame.tan.z / h, rx: frame.right.x, rz: frame.right.z, halfW: g.halfW, halfH: g.halfH, s: g.s, index: i, finish: i === 0 };
  });

  const progress = {
    time: 0, splits: [], delta: null, place: 1,
    phase: 'count', count: 0, lap: 1, laps: 3, attack: false, lapTime: 0, lastLap: null, lapTimes: [],
    gate: 0, gone: 0, penalty: 0, missed: 0, wrongWay: false, offCourse: false,
    split: { t: 0, delta: null, time: 0, gate: 0, lap: false },
    message: { t: 0, text: '', tone: 'info', id: 0 },
    rivalGone: new Float64Array(32), rivalTime: new Float64Array(32).fill(-1), // metres from the line (all laps); finish time or -1
  };
  const lastRs = new Float64Array(32), speedR = new Float64Array(32);
  const opts = { laps: 3, attack: false, countdown: true };
  let hold = 0, lastS = 0, px = 0, py = 0, pz = 0, moved = false, elapsed = 0, lapStart = 0, k = 1, wrongFor = 0, offFor = 0, counted = 0, teleport = false;

  const say = (text, tone = 'info', t = 1.8) => { const m = progress.message; m.text = text; m.tone = tone; m.t = t; m.id++; };
  const sound = name => ctx.sys.audio?.play?.(name);
  const here = () => { const p = ctx.ac.pos; px = p.x; py = p.y; pz = p.z; moved = true; };
  const resync = () => { lastS = flight.state.s; moved = false; };

  const rivalCount = () => Math.min(rivals.list.length, 32);
  function seedRivals() {
    for (let i = 0; i < rivalCount(); i++) { const r = rivals.list[i]; lastRs[i] = r.s; speedR[i] = CRUISE; progress.rivalGone[i] = course.delta(0, r.s); progress.rivalTime[i] = -1; }
  }
  // the field `back` metres short of the line
  function lineUp(back) {
    flight.reset(course.wrap(L - back), 0); rivals.reset(-back);
    lastS = flight.state.s; progress.gone = -back; here(); seedRivals();
  }
  // rivals that ignore the argument of reset() would be a long way up the road
  function rivalsStayed(back) {
    let sum = 0, m = rivalCount(); for (let i = 0; i < m; i++) sum += course.delta(flight.state.s, rivals.list[i].s);
    return !m || Math.abs(sum / m) < Math.max(200, back * .4);
  }

  function start(o) {
    if (o) { if (o.laps >= 1) opts.laps = Math.round(o.laps); if (o.attack !== undefined) opts.attack = !!o.attack; if (o.countdown !== undefined) opts.countdown = !!o.countdown; }
    let back = opts.countdown ? Math.min(CRUISE * COUNT, L * .2) : SHORT;
    hold = 0; lineUp(back);
    // the run-up lasts COUNT seconds at whatever speed the flight model sets the jet going
    const v = ctx.ac.vel, fast = Math.hypot(v.x, v.y, v.z);
    if (back > SHORT && fast > 150 && Math.abs(fast - CRUISE) > 25) { back = Math.min(fast * COUNT, L * .2); lineUp(back); }
    if (back > SHORT && !rivalsStayed(back)) { back = SHORT; hold = COUNT; lineUp(back); }
    elapsed = lapStart = 0; k = 1; wrongFor = offFor = 0; counted = 0; teleport = false;
    Object.assign(progress, { time: 0, delta: null, place: 1, phase: 'count', count: hold + back / Math.max(150, Math.hypot(ctx.ac.vel.x, ctx.ac.vel.y, ctx.ac.vel.z) || CRUISE), lap: 1, laps: opts.laps, attack: opts.attack, lapTime: 0, lastLap: null, gate: 0, penalty: 0, missed: 0, wrongWay: false, offCourse: false });
    progress.splits.length = 0; progress.lapTimes.length = 0; progress.split.t = 0; progress.message.t = 0;
    place();
    ctx.paused = false; const g = ctx.game; g.state = 'playing'; g.time = 0; g.result = null; g.objective = { title: 'Run', detail: '', progress: 0, total: 0 };
    ctx.actions && (ctx.actions.fire = skip); // Space, gamepad A, click and the fire button: the host puts the old action back on exit
    const canvas = ctx.renderer?.domElement; if (canvas) canvas.onpointerdown = tap; // a property, not a listener: nothing to leak
    ctx.sys.input?.capture?.(); ctx.emit('run:start');
  }
  const tap = e => { if (e.pointerType === 'touch') skip(); };

  function skip() {
    if (progress.phase !== 'count' || ctx.game.state !== 'playing' || ctx.game.mode !== 'run' || (!hold && progress.gone >= -SHORT * 1.5)) return;
    hold = 0; lineUp(SHORT); progress.count = SHORT / CRUISE;
    ctx.sys.camera?.snap?.(); ctx.sys.effects?.reset?.(); ctx.emit('viewcut');
  }

  // ---------------------------------------------------------------- places
  function place() {
    const g = progress.gone; let p = 1;
    for (let i = 0; i < rivalCount(); i++) if (progress.rivalTime[i] >= 0 || progress.rivalGone[i] > g) p++;
    progress.place = p;
  }
  function trackRivals(dt) {
    const target = progress.laps * L;
    for (let i = 0; i < rivalCount(); i++) {
      const r = rivals.list[i], d = course.delta(lastRs[i], r.s); lastRs[i] = r.s; progress.rivalGone[i] += d;
      if (dt > 0) speedR[i] += (Math.max(0, d / dt) - speedR[i]) * Math.min(1, dt * 4);
      // a rival's own `finished` flag means one lap: the race counts its distance itself
      if (!progress.attack && progress.phase !== 'count' && progress.rivalTime[i] < 0 && progress.rivalGone[i] >= target) progress.rivalTime[i] = elapsed - (progress.rivalGone[i] - target) / Math.max(speedR[i], 100);
    }
  }

  // ---------------------------------------------------------------- finish
  function finish(bestLap, wasBest, wasRace) {
    const t = progress.time, laps = progress.laps, g = ctx.game;
    // place: rivals home with a better time, and those still out who will get home under it
    let p = 1; const target = laps * L;
    for (let i = 0; i < rivalCount(); i++) {
      const rt = progress.rivalTime[i] >= 0 ? progress.rivalTime[i] : elapsed + (target - progress.rivalGone[i]) / Math.max(speedR[i], 250);
      if (rt < t) p++;
    }
    progress.place = p; progress.phase = 'done'; progress.message.t = 0;
    const newRace = records.submitRace ? records.submitRace(laps, t) : false;
    const medal = medalFor(t, L, laps); if (medal) records.award?.(laps, medal);
    const next = MEDALS[MEDALS.length - medalRank(medal) - 1]; // the medal above the one earned
    const rows = [['Time', formatTime(t), newRace ? 'good' : undefined], ['Place', `${p} / ${rivals.list.length + 1}`, p === 1 ? 'good' : undefined]];
    if (laps > 1) progress.lapTimes.forEach((s, i) => rows.push([`Lap ${i + 1}`, formatTime(s), s === bestLap && wasBest ? 'good' : undefined]));
    rows.push(['Best lap', formatTime(records.best()?.time ?? bestLap), wasBest ? 'good' : undefined]);
    if (laps > 1) rows.push([`Best ${laps} laps`, formatTime(records.bestRace?.(laps) ?? t), newRace ? 'good' : undefined]);
    else progress.splits.forEach((s, i) => rows.push([`Split ${i + 1}`, formatTime(s)]));
    if (progress.missed) rows.push(['Missed gates', `${progress.missed}  (+${progress.penalty} s)`, 'bad']);
    rows.push(['Medal', medal ?? 'None', medal ? 'good' : undefined]);
    if (next) rows.push([`${next[0]} time`, formatTime(medalTime(next[1], L, laps))]);
    if (wasRace !== null && !newRace) rows.push(['Off your best', `+${(t - wasRace).toFixed(3)}`, 'bad']);
    g.state = 'complete';
    g.result = { success: true, title: laps > 1 ? 'Race complete' : 'Lap complete', grade: medal ?? (newRace ? 'Best' : null), time: t, score: 0, rows, course: g.course };
    ctx.sys.input?.release?.(); ctx.emit('run:finish', { time: t, best: newRace });
  }

  // ---------------------------------------------------------------- gates
  const crossedAt = () => elapsed + progress.penalty;
  let raceBest = false; // some lap of this race took the lap record

  // gate k is resolved: `at` = race time at the crossing (penalties included), `clean` = through the opening
  function resolve(clean, at) {
    const gi = k % n, sp = progress.split;
    if (!clean) { progress.penalty += PENALTY; progress.time += PENALTY; at += PENALTY; progress.missed++; say(MISS_TEXT, 'bad', 2.2); sound('back'); ctx.emit('run:miss', { i: gi }); }
    else sound('tick');
    const t = at - lapStart, best = records.best();
    k++; progress.gate = k % n;
    if (gi !== 0) {
      const b = best?.splits?.[gi - 1]; progress.splits.push(t); progress.delta = b === undefined ? null : t - b;
      sp.t = SPLIT; sp.delta = progress.delta; sp.time = t; sp.gate = gi; sp.lap = false;
      ctx.emit('run:split', { i: gi - 1, time: t, delta: progress.delta });
      return;
    }
    // a lap is done
    const was = best ? best.time : null, isBest = records.submit(t, progress.splits), delta = was === null ? null : t - was;
    if (isBest) raceBest = true;
    const lapMedal = medalFor(t, L, 1); if (lapMedal) records.award?.('lap', lapMedal);
    progress.lapTimes.push(t); progress.lastLap = t; progress.delta = delta; lapStart = at;
    sp.t = SPLIT; sp.delta = delta; sp.time = t; sp.gate = 0; sp.lap = true;
    ctx.emit('run:lap', { lap: progress.lap, time: t, delta, best: isBest });
    if (!progress.attack && progress.lap >= progress.laps) {
      progress.lapTime = t; progress.time = at; ctx.game.time = at;
      finish(Math.min(...progress.lapTimes), raceBest, records.bestRace?.(progress.laps) ?? null);
      return;
    }
    progress.lap++; progress.splits.length = 0;
    if (clean) say(isBest && was !== null ? 'BEST LAP' : !progress.attack && progress.lap === progress.laps ? 'FINAL LAP' : 'NEW LAP', isBest && was !== null ? 'good' : 'info', 1.8);
  }

  // did the path (px,py,pz) -> p cross gate k's plane forwards this frame?
  function gates(dt) {
    const p = ctx.ac.pos;
    while (ctx.game.state === 'playing') {
      const g = planes[k % n], T = Math.floor(k / n) * L + g.s, off = progress.gone - T;
      if (off < -300) return;
      if (moved && off < 300) {
        const d0 = (px - g.x) * g.fx + (pz - g.z) * g.fz, d1 = (p.x - g.x) * g.fx + (p.z - g.z) * g.fz;
        if (d0 < 0 && d1 >= 0) {
          const f = d0 / (d0 - d1), x = px + (p.x - px) * f - g.x, y = py + (p.y - py) * f - g.y, z = pz + (p.z - pz) * f - g.z;
          resolve(Math.abs(x * g.rx + z * g.rz) <= g.halfW + MARGIN && Math.abs(y) <= g.halfH + MARGIN, crossedAt() - dt * (1 - f));
          continue;
        }
      }
      if (off <= MISSED) return;
      resolve(false, crossedAt());
    }
  }

  // ---------------------------------------------------------------- warnings
  function warnings(dt) {
    course.at(flight.state.s, frame);
    const v = ctx.ac.vel, speed = v ? Math.hypot(v.x, v.y, v.z) : 0, along = v && speed > 1 ? (v.x * frame.tan.x + v.z * frame.tan.z) / speed : 1;
    wrongFor = along < -.25 ? wrongFor + dt : 0; progress.wrongWay = wrongFor > .6;
    const lat = flight.state.lat ?? 0, up = ctx.ac.pos.y - frame.floor;
    offFor = Math.abs(lat) > frame.halfW || up > frame.ceil - frame.floor ? offFor + dt : 0; progress.offCourse = offFor > 0; // at once: the jet is put back soon after
  }

  ctx.on('run:crash', () => { if (ctx.game.mode === 'run' && ctx.game.state === 'playing') { say('CRASHED', 'bad', 1.6); sound('back'); } });

  return {
    progress, rivals, skip, resync, course,
    gates: n,
    gate: () => planes[progress.gate % n],
    best: () => records.best()?.time ?? null, // best lap
    start, restart() { start(); },
    seek(lap = 1) {
      resync(); progress.lap = lap; progress.phase = 'race'; progress.count = 0; progress.gone = (lap - 1) * L + flight.state.s;
      k = (lap - 1) * n + 1; while (Math.floor(k / n) * L + planes[k % n].s <= progress.gone) k++; progress.gate = k % n;
      seedRivals(); for (let i = 0; i < rivalCount(); i++) progress.rivalGone[i] = progress.gone + course.delta(flight.state.s, rivals.list[i].s);
      place();
    },
    pause(on = true) {
      const g = ctx.game;
      if (on && g.state === 'playing') { g.objective.title = progress.attack ? `Lap ${progress.lap}` : `Lap ${progress.lap} of ${progress.laps}`; g.objective.detail = progress.attack ? 'Against your best lap.' : `Place ${progress.place} of ${rivals.list.length + 1}`; ctx.paused = true; g.state = 'paused'; ctx.sys.input?.release?.(); ctx.sys.input?.clear?.(); }
      else if (!on && g.state === 'paused') { ctx.paused = false; g.state = 'playing'; ctx.sys.input?.capture?.(); }
    },
    update(dt) {
      const state = ctx.game.state;
      if (state === 'complete' && progress.phase === 'done') { elapsed += dt; trackRivals(dt); return; } // the others are still racing
      if (state !== 'playing') return;
      if (hold > 0) { // the held grid: everyone stays in their slot until the count runs out
        hold = Math.max(0, hold - dt); progress.count = hold + SHORT / CRUISE;
        const c = Math.ceil(hold); if (c !== counted && hold > 0) { counted = c; sound('tick'); }
        flight.reset(course.wrap(L - SHORT), 0); rivals.reset(-SHORT); lastS = flight.state.s; progress.gone = -SHORT; here(); seedRivals(); place(); return;
      }
      const p = ctx.ac.pos, s = flight.state.s, d = course.delta(lastS, s); lastS = s; progress.gone += d;
      // a respawn or any other jump: the straight line between the two positions was never flown
      teleport = moved && Math.hypot(p.x - px, p.z - pz) > 200 + dt * 1000; if (teleport) moved = false;
      if (progress.phase === 'count') {
        const left = -progress.gone;
        if (left > 0) {
          const v = ctx.ac.vel; progress.count = left / Math.max(150, Math.hypot(v.x, v.y, v.z)); const c = Math.ceil(progress.count);
          if (c !== counted && c <= COUNT && progress.count > .25) { counted = c; sound('tick'); }
          trackRivals(dt); place(); here(); return;
        }
        progress.phase = 'race'; progress.count = 0; progress.gate = k % n; say('GO', 'good', 1.1); sound('click'); raceBest = false;
        elapsed = d > 0 ? dt * Math.min(1, progress.gone / d) : 0;
      } else elapsed += dt;
      progress.time = elapsed + progress.penalty; progress.lapTime = progress.time - lapStart; ctx.game.time = progress.time;
      if (progress.split.t > 0) progress.split.t -= dt;
      if (progress.message.t > 0) progress.message.t -= dt;
      trackRivals(dt); gates(dt);
      if (ctx.game.state === 'playing') { place(); warnings(dt); }
      here();
    },
  };
}
