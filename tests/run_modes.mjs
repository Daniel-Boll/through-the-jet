// node tests/run_modes.mjs      (from any copy of this folder below the project root; about a minute; takes the shot.mjs GPU lock)
// Enters Run and leaves it five times in the real build and checks that the fjord game is exactly what it was:
// pixels against a build of the baseline src (default: <project>/src, or BASE=<dir holding src/>), game state, storage, listeners, GPU objects.
// Also drives Run with keyboard, mouse, gamepad and touch, flies one full lap with the test pilot and checks the result.
import { execFileSync } from 'child_process'; import fs from 'fs'; import path from 'path'; import zlib from 'zlib';

const root = path.resolve(import.meta.dirname, '..');
let project = root; while (!fs.existsSync(project + '/tools/shot.mjs')) { const up = path.dirname(project); if (up === project) throw new Error('tools/shot.mjs not found above ' + root); project = up; }
// Both sides are temporary builds with a seeded Math.random and a counting performance.now, so that particles, phases and
// time-sliced bakes repeat exactly; window.__seed(n) restarts the sequence before every compared frame.
const SEED = `<script>(()=>{let s=1,n=0;window.__seed=v=>{s=v};Math.random=()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};performance.now=()=>n+=.05})()</script>`;
function build(name, src) {
  const dir = root + '/' + name; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); fs.cpSync(src, dir + '/src', { recursive: true });
  execFileSync(process.execPath, [project + '/tools/build.mjs', '--root', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
  const file = dir + '/dist/index.html', html = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, html.replace('<body>', () => '<body>' + SEED)); return dir;
}

// ---------------------------------------------------------------- runs inside the page
async function page(sim, ctx, run) {
  const out = { shots: {}, checks: [] }, check = (name, ok, got) => out.checks.push({ name, ok: !!ok, got });
  window.__seed(2); const canvas = ctx.renderer.domElement, step = (n, freeze) => sim.step(n, 1 / 60, freeze);
  // a fjord frame that depends on nothing but the fjord's own state
  const shoot = tag => {
    for (const view of ['chase', 'cockpit']) {
      const pose = { view, pos: [3200, 900, 6200], hdg: 35, pitch: 2, roll: 8, speed: 240, head: [0, 0], fov: 70, hmd: { das: 'auto', on: true, field: 'visor', polarity: 'white', nightCam: false, reveal: 0 } };
      // the atmosphere rebuilds its environment maps at most every .25 s: wait it out, so that both builds rebuild at the same frames
      step(24, true); sim.set({ ...pose, tod: 13 }); step(24, true);
      window.__seed(7); ctx.time = 500; ctx.frame = 5000; sim.set({ ...pose, tod: 17.6 }); ctx.emit('viewcut'); step(40, true);
      out.shots[tag + '-' + view] = canvas.toDataURL('image/png');
    }
  };
  const list = ctx.modes?.list, get = ctx.modes?.get, plain = tag => { if (list) { ctx.modes.list = () => []; ctx.modes.get = () => undefined; } shoot(tag); if (list) { ctx.modes.list = list; ctx.modes.get = get; } }; // Home without its Run button, as in the baseline
  plain('before');
  // the fjord runs 2 frames after each of the 5 exits below; the baseline runs the same 10 so that drifting clouds line up
  if (!run) { step(10, true); plain('after'); return out; }
  const device0 = ctx.input.device;

  const ids = new Map(), id = o => { if (!ids.has(o)) ids.set(o, ids.size); return ids.get(o); };
  const json = v => JSON.stringify(v, (k, x) => x && x.isObject3D ? id(x) : x);
  const snapshot = () => ({
    children: json(ctx.worldScene.children.map(id)), cockpitChildren: ctx.cockpitScene.children.length,
    sys: json(Object.keys(ctx.sys).map(k => [k, id(ctx.sys[k])])), actions: json(Object.keys(ctx.actions).map(k => [k, id(ctx.actions[k])])),
    q: json([ctx.quality, ctx.q]), env: json(ctx.env), camera: json([ctx.worldCamera.near, ctx.worldCamera.far, ctx.worldCamera.fov, ctx.worldCamera.aspect]),
    view: ctx.view, game: json(ctx.game), ac: json(ctx.ac), head: json(ctx.head),
    hmd: json([ctx.hmd.field, ctx.hmd.reveal, ctx.hmd.designated, ctx.hmd.warnings]), tracks: json([ctx.tracks.length, ctx.waypoints.length, ctx.wpIndex]), weapons: json(ctx.weapons),
    input: json([ctx.input.ab, ctx.input.brake, ctx.input.bot, ctx.input.mouseFly]), ctx: json([ctx.chaseFov, ctx.paused, ctx.fade, id(ctx.ownWorld), ctx.expo ?? null]),
    cloudShadow: json([ctx.U.uCloudShadowTex && id(ctx.U.uCloudShadowTex.value), ctx.U.uCloudShadowTop?.value]),
    settings: json(ctx.settings), storage: json(Object.keys(localStorage).filter(k => k !== 'through-the-jet.run' && k !== 'jet.run.view').sort().map(k => [k, localStorage.getItem(k)])),
    testHook: !!sim.run,
  });
  const listeners = { n: 0 }, add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (...a) { listeners.n++; return add.apply(this, a); };
  EventTarget.prototype.removeEventListener = function (...a) { listeners.n--; return remove.apply(this, a); };
  const subscriptions = () => Object.values(ctx._h).reduce((n, l) => n + l.length, 0);
  const gpu = () => ({ geometries: ctx.renderer.info.memory.geometries, textures: ctx.renderer.info.memory.textures, programs: ctx.renderer.info.programs.length });
  const before = snapshot();

  // leaving while it is still loading must do nothing
  const early = ctx.actions.start('run'); const loading = ctx.game.loading && { ...ctx.game.loading }; ctx.modes.exit(); await early;
  check('cancel during load', loading && ctx.modes.current === null && !sim.run && ctx.game.loading === null, loading);

  const events = { crash: 0, finish: 0, split: 0 }; for (const k in events) ctx.on('run:' + k, () => events[k]++);
  const key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
  const fresh = () => { sim.run.place({ s: 600, speed: 450, up: 60 }); step(3); return sim.run.state(); };
  const turn = (a, b) => ((b - a + 540) % 360) - 180;

  // heading change over n frames with no input: the course itself turns, so steering is measured against this
  const drift = n => { const a = fresh(); step(n); return turn(a.heading, sim.run.state().heading); };
  function controls() {
    const d40 = drift(40), d30 = drift(30), d50 = drift(50);
    let a = fresh(), b;
    key('keydown', 'KeyD'); step(40); b = sim.run.state(); key('keyup', 'KeyD'); check('keys: D turns right', turn(a.heading, b.heading) - d40 > 8, turn(a.heading, b.heading) - d40);
    a = fresh(); key('keydown', 'KeyS'); step(40); b = sim.run.state(); key('keyup', 'KeyS'); check('keys: S climbs', b.up > a.up + 5, b.up - a.up);
    a = fresh(); key('keydown', 'ShiftLeft'); step(60); b = sim.run.state(); key('keyup', 'ShiftLeft'); check('keys: hold Shift brakes', b.boost < .05 && b.speed < a.speed - 30, [b.boost, b.speed]);
    a = fresh(); key('keydown', 'KeyZ'); step(60); b = sim.run.state(); key('keyup', 'KeyZ'); check('keys: hold Z brakes', b.speed < a.speed - 30, b.speed);
    step(20); // hands off the jet flies straight on, so look before it meets the mountain
    check('keys: release restores full thrust', sim.run.state().boost > .95 && sim.run.state().speed > b.speed + 5, [sim.run.state().boost, b.speed, sim.run.state().speed]);

    // the mouse steers under pointer lock (a drag only looks around), so fake the lock the browser would give on a click
    const lock = on => { if (on) Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas }); else delete document.pointerLockElement; document.dispatchEvent(new Event('pointerlockchange')); };
    a = fresh(); lock(true); for (let i = 0; i < 30; i++) { window.dispatchEvent(new MouseEvent('mousemove', { movementX: 12, movementY: 0, bubbles: true })); step(1); }
    b = sim.run.state(); check('mouse steers under pointer lock, settings untouched', turn(a.heading, b.heading) - d30 > 4 && ctx.settings.mouseMode !== 'fly', [turn(a.heading, b.heading) - d30, ctx.settings.mouseMode]);
    lock(false); check('losing the pointer lock pauses', ctx.game.state === 'paused', ctx.game.state); ctx.actions.pause(false);
    step(60);

    const device = ctx.input.device, pads = navigator.getGamepads, buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), pad = { connected: true, axes: [0, 0, 0, 0], buttons };
    navigator.getGamepads = () => [pad]; window.dispatchEvent(new Event('gamepadconnected')); step(70);
    a = fresh(); pad.axes[0] = -1; buttons[7] = { pressed: true, value: 1 }; step(50); b = sim.run.state();
    check('gamepad: stick left turns, full thrust', turn(a.heading, b.heading) - d50 < -8 && b.boost > .9, [turn(a.heading, b.heading) - d50, b.boost]);
    pad.axes[0] = 0; buttons[7] = { pressed: false, value: 0 }; buttons[6] = { pressed: true, value: 1 }; a = fresh(); step(60); check('gamepad: left trigger brakes', sim.run.state().speed < a.speed - 30, sim.run.state().speed);
    buttons[6] = { pressed: false, value: 0 }; step(2); navigator.getGamepads = pads;

    const touch = ctx.input.touch; a = fresh(); ctx.input.device = 'touch'; ctx.input.touch = { stickX: 1, stickY: 0, throttle: 1 }; step(50); b = sim.run.state();
    check('touch: stick and lever top', turn(a.heading, b.heading) - d50 > 8 && b.boost > .9, [turn(a.heading, b.heading) - d50, b.boost]);
    a = fresh(); ctx.input.device = 'touch'; ctx.input.touch = { stickX: 0, stickY: 0, throttle: 0 }; step(60); check('touch: lever bottom brakes', sim.run.state().speed < a.speed - 30, sim.run.state().speed);
    ctx.input.touch = touch; ctx.input.device = device;

    fresh(); key('keydown', 'Escape'); key('keyup', 'Escape'); const t = sim.run.state().time; step(30); const held = sim.run.state();
    ctx.actions.pause(false); step(10); check('pause freezes the clock, resume runs it', held.state === 'paused' && held.time === t && sim.run.state().state === 'playing', [held.state, held.time, t]);
    ctx.actions.restart(); step(1); check('restart puts the jet before the line with the clock at 0', sim.run.state().time === 0 && ctx.sys.flight.state.s > sim.run.course.length - 1400, [sim.run.state().time, ctx.sys.flight.state.s]);
    ctx.actions.fire(); step(2); check('fjord actions are off in Run', ctx.view === 'chase' && !ctx.tracks.length, ctx.view); ctx.actions.toggleView(); step(2); check('Run: into the cockpit', ctx.view === 'cockpit', ctx.view); ctx.actions.toggleView(); step(2); check('Run: back outside', ctx.view === 'chase', ctx.view);
  }

  function lap() {
    ctx.actions.restart(); sim.run.race.start({ laps: 1 }); sim.run.follow(true); events.crash = events.finish = events.split = 0; let frames = 0;
    while (ctx.game.state === 'playing' && frames < 6000) { step(30); frames += 30; }
    sim.run.follow(false); const r = ctx.game.result;
    out.lap = { time: r?.time, crashes: events.crash, splits: events.split, rows: r?.rows };
    check('a full lap finishes with a result', ctx.game.state === 'complete' && events.finish === 1 && r?.success && r.time > 30 && r.rows.length > 2 && events.split === sim.run.course.gates.length - 1, out.lap);
    const stored = JSON.parse(localStorage.getItem('through-the-jet.run'));
    ctx.actions.restart(); step(2); check('restart from the result screen', ctx.game.state === 'playing' && ctx.game.result === null && sim.run.state().time === 0, ctx.game.state);
    check('best time stored and listed', stored?.time === r?.time && ctx.modes.list().find(m => m.id === 'run')?.best === r?.time, stored?.time);
  }

  let mem1, subs1, net1;
  for (let trip = 1; trip <= 5; trip++) {
    await ctx.actions.start('run'); step(20);
    if (trip === 1) { check('in Run', ctx.modes.current === 'run' && ctx.game.mode === 'run' && ctx.game.state === 'playing' && ctx.view === 'chase' && !!sim.run && ctx.q.msaa <= 2, [ctx.game.mode, ctx.game.state, ctx.q.msaa]); controls(); lap(); }
    else { key('keydown', 'KeyD'); step(20); key('keyup', 'KeyD'); }
    ctx.modes.exit(); step(2, true); (out.mem ||= []).push(gpu().textures);
    if (trip === 1) { mem1 = gpu(); subs1 = subscriptions(); net1 = listeners.n; }
  }
  const after = snapshot(), mem5 = gpu();
  // clocks and frame-dependent fields are not state a mode could leak
  for (const k in before) if (!['ac', 'game'].includes(k)) check('restored: ' + k, before[k] === after[k], before[k] === after[k] ? undefined : [before[k].slice?.(0, 300), after[k].slice?.(0, 300)]);
  for (const k of ['ac', 'game']) check('restored: ' + k, before[k] === after[k], before[k] === after[k] ? undefined : [before[k], after[k]]);
  check('GPU objects do not grow (trip 2 to 5, one texture is made once)', mem1.geometries === mem5.geometries && mem1.programs === mem5.programs && out.mem.at(-1) === out.mem[1], [mem1, mem5, out.mem]);
  check('event subscriptions do not grow', subscriptions() === subs1, [subs1, subscriptions()]);
  check('DOM listeners do not grow', listeners.n === net1 && net1 === 0, [net1, listeners.n]);
  ctx.input.device = device0;
  plain('after');

  // the other ways out
  await ctx.actions.start('run'); ctx.actions.menu(); check('actions.menu leaves the mode', ctx.modes.current === null && ctx.game.state === 'menu' && !sim.run, ctx.game.state);
  await ctx.actions.start('run'); ctx.actions.start('free'); step(5); check('start("free") leaves the mode', ctx.modes.current === null && ctx.game.mode === 'free' && ctx.game.state === 'playing', [ctx.game.mode, ctx.game.state]);
  return out;
}

// ---------------------------------------------------------------- driver
const shots = root + '/shots'; fs.mkdirSync(shots, { recursive: true });
function shoot(dir, run, extra = []) {
  const args = [project + '/tools/shot.mjs', '--root', dir, '--nobuild', '--out', shots + '/modes-last.png', '--w', '960', '--h', '540', '--frames', '1', '--eval', `return await (${page})(sim, ctx, ${run});`, ...extra];
  let text; try { text = execFileSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1 << 28 }); } catch (e) { console.log(String(e.stdout).slice(0, 4000)); throw new Error('capture failed for ' + dir); }
  const line = text.split('\n').find(l => l.startsWith('eval: ')); if (!line) { console.log(text.slice(0, 4000)); throw new Error('no result from ' + dir); }
  return { ...JSON.parse(line.slice(6)), noise: text.split('\n').filter(l => /^\[(warning|error|pageerror)\]/.test(l)) };
}

// SELF=1: the baseline against itself, to tell a real difference from an unsteady capture
const base = build('.base', path.resolve(process.env.BASE || project, 'src')), own = build('.mine', root + '/src');
// 8-bit non-interlaced PNG (what canvas.toDataURL writes) -> raw bytes
function decode(png) {
  let i = 8, w, h, bpp; const idat = [];
  while (i < png.length) { const n = png.readUInt32BE(i), t = png.toString('ascii', i + 4, i + 8), d = png.subarray(i + 8, i + 8 + n); if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = d[9] === 6 ? 4 : 3; } if (t === 'IDAT') idat.push(d); i += 12 + n; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), st = w * bpp, px = Buffer.alloc(st * h);
  for (let y = 0; y < h; y++) for (let f = raw[y * (st + 1)], x = 0; x < st; x++) {
    const a = x >= bpp ? px[y * st + x - bpp] : 0, b = y ? px[(y - 1) * st + x] : 0, c = y && x >= bpp ? px[(y - 1) * st + x - bpp] : 0, q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
    px[y * st + x] = raw[y * (st + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
  }
  return { w, h, bpp, px };
}
function compare(a, b) {
  const A = decode(a), B = decode(b); let n = 0, max = 0;
  for (let p = 0; p < A.w * A.h; p++) { let m = 0; for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(A.px[p * A.bpp + k] - B.px[p * B.bpp + k])); if (m) { n++; max = Math.max(max, m); } }
  return { n, max };
}

const ref = shoot(base, false), mine = process.env.SELF ? { checks: [], ...shoot(base, false) } : shoot(own, true);
let failed = 0;
const report = (name, ok, got) => { if (!ok) failed++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || got === undefined ? '' : '  ' + JSON.stringify(got))); };
for (const tag of ['before-chase', 'before-cockpit', 'after-chase', 'after-cockpit']) {
  const [a, b] = [ref, mine].map(r => Buffer.from(r.shots[tag].split(',')[1], 'base64')), d = compare(a, b);
  // a handful of pixels off by one level is GPU rounding: the baseline against itself shows it too
  const same = d.max <= 1 && d.n <= 16;
  if (!same) { fs.writeFileSync(`${shots}/diff-${tag}-base.png`, a); fs.writeFileSync(`${shots}/diff-${tag}-mine.png`, b); }
  report(`fjord ${tag} vs baseline build: ${d.n} pixels differ` + (d.n ? `, by at most ${d.max}/255` : '') + (same ? '' : ` (see shots/diff-${tag}-*.png)`), same);
}
for (const c of mine.checks) report(c.name, c.ok, c.got);
report('no console warnings or errors', !mine.noise.length && !ref.noise.length, [...mine.noise, ...ref.noise].slice(0, 8));
console.log('lap', JSON.stringify(mine.lap));
for (const d of [base, own]) fs.rmSync(d, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0);
