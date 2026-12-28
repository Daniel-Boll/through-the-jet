// Owner: sim. Mouse (pointer lock, drag fallback), keyboard, gamepad and touch -> ctx.input, head look, ctx.actions.
// create(ctx) -> { update(dt), look(yaw,pitch,speed), release(), capture(), onView(), recenter(), key(action) }
//  ctx.input: {device:'mouse'|'pad'|'touch', touch, stick:{x,y}, pedals, ab, brake, gearCmd, throttleHeldDown, zoom, floor, locked, bot}
//   touch (written by ui.js) = {stickX,stickY (+ = pull), throttle 0..1 (dragged to the very top = afterburner), lookX right +,lookY up +, -1..1 look rates, brake?, floor?, roll? -1|1}
//   bot = {x,y,yaw,throttle,ab,brake,up?,down?} overrides the player (used by tests)
//   raw = {up,down} 0..1: the throttle controls as they are held right now (Shift / Z or B, triggers, touch slider at its top / bottom, touch.brake); 0 when not playing.
//   mouseFly: set by a game mode to steer with the mouse whatever settings.mouseMode says (the setting itself is not touched).
//  Extra settings read here: settings.mouseMode 'look' | 'fly' (hold right button or Alt to look), settings.invertY (pitch control), settings.invertLook, settings.sensitivity.
import * as THREE from 'three';
const { clamp } = THREE.MathUtils, D = Math.PI / 180;
const YMAX = 160 * D, PMIN = -85 * D, PMAX = 85 * D;

const CONTROLS = [ // [action, label, key codes, pad, touch, views, group]
  ['pitch', 'Nose down / up', ['KeyW', 'KeyS'], 'Left stick', 'Left thumb', 'both', 'Fly'], ['roll', 'Roll left / right', ['KeyA', 'KeyD'], 'Left stick', 'Left thumb', 'both', 'Fly'], ['yaw', 'Rudder', ['KeyQ', 'KeyE'], 'LB / RB', '', 'both', 'Fly'],
  ['throttleUp', 'Throttle up, hold for afterburner', ['ShiftLeft', 'wheel'], 'RT', 'Throttle slider', 'both', 'Fly'], ['throttleDown', 'Throttle down, then airbrake', ['KeyZ', 'wheel'], 'LT', 'Throttle slider', 'both', 'Fly'], ['afterburner', 'Afterburner on / off', ['Tab'], '', 'Throttle to the top', 'both', 'Fly'], ['brake', 'Airbrake (hold)', ['KeyB'], 'LT at idle', '', 'both', 'Fly'],
  ['toggleGear', 'Landing gear', ['KeyG'], '', '', 'both', 'Fly'], ['toggleAutopilot', 'Autopilot', ['KeyK'], '', 'AUTO', 'both', 'Fly'],
  ['look', 'Look around / orbit the jet', ['Mouse'], 'Right stick', 'Right thumb', 'both', 'Look'], ['zoom', 'Zoom (hold)', ['Right mouse'], '', '', 'both', 'Look'], ['floor', 'Look through the floor (hold)', ['KeyL'], 'Left stick click', 'FLOOR', 'cockpit', 'Look'], ['recenter', 'Look ahead', ['KeyX'], 'Right stick click', 'Double tap', 'both', 'Look'], ['toggleView', 'Cockpit / outside', ['KeyC'], 'Y', 'VIEW', 'both', 'Look'],
  ['fire', 'Fire AIM-9X', ['Space', 'Left mouse'], 'A', 'FIRE', 'both', 'Fight'], ['flare', 'Flares', ['KeyF'], 'B', 'FLARE', 'both', 'Fight'], ['designate', 'Lock what you look at', ['KeyT'], 'X', 'LOCK', 'both', 'Fight'], ['callDrones', 'Call target drones', ['Digit1'], '', '', 'both', 'Fight'], ['callThreat', 'Call a missile launch', ['Digit2'], '', '', 'both', 'Fight'],
  ['cycleDas', 'See through the jet: auto / full / off', ['KeyV'], 'D-pad down', 'DAS', 'cockpit', 'Helmet'], ['toggleHmd', 'Helmet display', ['KeyH', 'KeyJ'], 'D-pad up', '', 'both', 'Helmet'], ['togglePolarity', 'White hot / black hot', ['KeyP'], 'D-pad left', '', 'cockpit', 'Helmet'], ['toggleNightCam', 'Night camera', ['KeyN'], 'D-pad right', '', 'cockpit', 'Helmet'], ['toggleField', 'Whole visor / true field of view', ['KeyI'], '', '', 'cockpit', 'Helmet'],
  ['cycleTod', 'Time of day', ['KeyO'], '', '', 'both', 'Game'], ['restart', 'Restart', ['KeyR'], 'Hold Back', '', 'both', 'Game'], ['pause', 'Pause', ['Escape'], 'Start', 'PAUSE', 'both', 'Game'], ['toggleMute', 'Sound on / off', ['KeyM'], '', '', 'both', 'Game'],
];
const NAMES = { ShiftLeft: 'Shift', Space: 'Space', Escape: 'Esc', wheel: 'Wheel' };
const HELD = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'KeyZ', 'KeyB', 'KeyL', 'AltLeft', 'AltRight']);
const PAD = { 0: 'fire', 1: 'flare', 2: 'designate', 3: 'toggleView', 9: 'pause', 11: 'recenter', 12: 'toggleHmd', 13: 'cycleDas', 14: 'togglePolarity', 15: 'toggleNightCam' };

// exact critically damped spring; s = {x, v}
export function spring(s, target, w, dt) { const e = Math.exp(-w * dt), d = s.x - target, t = (s.v + w * d) * dt; s.v = (s.v - w * t) * e; s.x = target + (d + t) * e; return s.x; }

export function create(ctx) {
  const I = Object.assign(ctx.input, { stick: { x: 0, y: 0 }, pedals: 0, ab: 0, brake: 0, gearCmd: 0, throttleHeldDown: false, zoom: 0, floor: false, locked: false, bot: null, raw: { up: 0, down: 0, brake: 0, lookBack: 0 }, mouseFly: false }), head = ctx.head, set = ctx.settings, ac = ctx.ac, act = ctx.actions;
  set.mouseMode ??= 'look'; set.invertLook ??= false;
  const mouseSteers = () => I.mouseFly || set.mouseMode === 'fly';
  const canvas = ctx.renderer.domElement, keys = new Set(), press = new Map();
  for (const [a, , ks] of CONTROLS) for (const k of ks) if (/^(Key|Digit|Space|Escape|Tab)/.test(k) && !HELD.has(k)) press.set(k, a);
  const nice = k => NAMES[k] || k.replace(/^Key|^Digit/, '');
  ctx.controls = CONTROLS.map(([action, label, ks, pad, touch, views, group]) => ({ action, label, keys: ks.map(nice), pad, touch, views, group }));
  try { navigator.keyboard?.getLayoutMap?.().then(m => ctx.controls.forEach((c, i) => { c.keys = CONTROLS[i][2].map(k => m.get(k) && k.startsWith('Key') ? m.get(k).toUpperCase() : nice(k)); })).catch(() => {}); } catch { /* not allowed in this frame */ }

  const playing = () => ctx.game.state === 'playing', flying = () => playing() || ctx.game.state === 'crashed' || ctx.game.state === 'complete';
  const tgt = { yaw: 0, pitch: 0 }, sy = { x: 0, v: 0 }, sp = { x: 0, v: 0 }, script = { on: false, w: 3 };
  let lastY = NaN, lastP = NaN, lookIdle = 9, kx = 0, ky = 0, kr = 0, mx = 0, my = 0, floorT = 0, detent = 0, wheelAb = 0, zoomKey = false, rmb = false, mmb = false, drag = null, wantLock = false, lockOk = !!canvas.requestPointerLock, lockT = -9, tapT = 0, saveY = 0, saveP = 0, escT = -9, touchThr = null, padT = 0, backT = 0;
  const capture = () => { wantLock = true; if (!lockOk || I.device !== 'mouse' || document.pointerLockElement === canvas) return; try { const p = canvas.requestPointerLock(); p?.catch?.(() => {}); } catch { lockOk = false; } };
  const release = () => { wantLock = false; if (document.pointerLockElement === canvas) document.exitPointerLock(); };
  const moveLook = (dx, dy, k) => { script.on = false; lookIdle = 0; const z = k * (set.sensitivity || 1) * clamp((ctx.view === 'chase' ? ctx.chaseFov || 62 : head.fov) / 70, .3, 1.2); tgt.yaw -= dx * z; tgt.pitch -= dy * z * (set.invertLook ? -1 : 1); };
  const mouseMove = (dx, dy, k) => { if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return; if (mouseSteers() && (I.mouseFly || !rmb) && !keys.has('AltLeft') && !keys.has('AltRight') && !drag) { mx = clamp(mx + dx * .0042 * set.sensitivity, -1, 1); my = clamp(my + dy * .0042 * set.sensitivity, -1, 1); } else moveLook(dx, dy, k); };
  const run = (name) => { const f = act[name]; if (f) name === 'pause' ? f(!ctx.paused) : f(); };

  // --- keyboard
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
    const s = ctx.game.state; if (s === 'menu') { if (e.code === 'KeyM' && !e.repeat) run('toggleMute'); return; }
    if (s === 'paused') { if (e.code === 'Escape' && !e.repeat && ctx.time - escT > .3) run('pause'); return; }
    I.device = 'mouse'; const a = press.get(e.code);
    if (HELD.has(e.code)) { keys.add(e.code); if (e.code !== 'ShiftLeft') e.preventDefault(); }
    else if (I.mouseFly && (e.code === 'Space' || e.code === 'KeyX')) keys.add(e.code);
    if (!a) return; e.preventDefault(); if (e.repeat) return;
    if (a === 'afterburner') { if (I.ab > 0) I.ab = 0; else { ac.throttleCmd = 1; I.ab = 1; } } else run(a);
  });
  addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'KeyR' && (ctx.game.state === 'crashed' || ctx.game.state === 'complete')) run('restart'); }); // the result dialogs keep keydown for themselves
  const clear = () => { keys.clear(); drag = null; rmb = mmb = zoomKey = false; mx = my = 0; };
  addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clear(); if (playing()) act.pause?.(true); } });

  // --- mouse
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => {
    if (!flying()) return; I.device = 'mouse'; canvas.focus?.({ preventScroll: true });
    if (e.button === 1 && I.mouseFly) { mmb = true; e.preventDefault(); }
    if (e.button === 2) { rmb = true; if (!mouseSteers()) zoomKey = true; if (!I.locked && !I.mouseFly) drag = { x: e.clientX, y: e.clientY }; }
    if (e.button === 0) { if (I.locked) run('fire'); else { drag = { x: e.clientX, y: e.clientY }; if (playing()) capture(); } }
  });
  addEventListener('mouseup', e => { if (e.button === 1) mmb = false; if (e.button === 2) rmb = zoomKey = false; drag = null; });
  addEventListener('mousemove', e => {
    if (!flying()) return;
    if (I.locked) mouseMove(e.movementX || 0, e.movementY || 0, .0021);
    else if (drag) { mouseMove(e.clientX - drag.x, e.clientY - drag.y, .0042); drag.x = e.clientX; drag.y = e.clientY; }
  });
  canvas.addEventListener('wheel', e => { if (!playing()) return; e.preventDefault(); const s = e.deltaY < 0 ? 1 : -1, n = Math.min(1, Math.abs(e.deltaY) / 100 || .3); if (s > 0) { if (ac.throttleCmd >= 1) { wheelAb += n; if (wheelAb > 1.6) I.ab = 1; } else ac.throttleCmd = Math.min(1, ac.throttleCmd + .06 * n); } else { wheelAb = 0; if (I.ab > 0) I.ab = 0; else ac.throttleCmd = Math.max(0, ac.throttleCmd - .06 * n); } }, { passive: false });
  document.addEventListener('pointerlockchange', () => { const on = document.pointerLockElement === canvas; if (on) { drag = null; lockT = ctx.time; } else if (I.locked && wantLock && playing()) { escT = ctx.time; act.pause?.(true); } I.locked = on; });
  document.addEventListener('pointerlockerror', () => { if (++errs > 2) lockOk = false; }); let errs = 0;
  canvas.addEventListener('touchstart', e => { I.device = 'touch'; const now = performance.now(); if (e.touches.length === 1 && now - tapT < 280 && playing()) act.recenter?.(); tapT = now; }, { passive: true });

  // --- gamepad
  const prevB = new Array(20).fill(false); let padSeen = false, padPoll = 0;
  addEventListener('gamepadconnected', () => { padSeen = true; });
  const dz = (v, d = .13) => { const a = Math.abs(v); return a < d ? 0 : Math.sign(v) * (a - d) / (1 - d); };
  const gp = { x: 0, y: 0, yaw: 0, up: 0, down: 0, lx: 0, ly: 0, floor: false, r3: false };
  function pollPad(dt) {
    gp.x = gp.y = gp.yaw = gp.up = gp.down = gp.lx = gp.ly = 0; gp.floor = gp.r3 = false; padPoll -= dt; if (!padSeen && padPoll > 0) return; padPoll = 1;
    let list; try { list = navigator.getGamepads?.(); } catch { return; } let g = null; if (list) for (let i = 0; i < list.length; i++) if (list[i]?.connected && list[i].axes.length >= 4) { g = list[i]; break; }
    if (!g) return; padSeen = true;
    const b = g.buttons, v = i => b[i]?.value || 0; let busy = false;
    gp.x = dz(g.axes[0]); gp.y = dz(g.axes[1]); gp.lx = dz(g.axes[2]); gp.ly = dz(g.axes[3]); gp.yaw = v(5) - v(4); gp.up = v(7); gp.down = v(6); gp.floor = !!b[10]?.pressed; gp.r3 = !!b[11]?.pressed;
    busy = !!(gp.x || gp.y || gp.lx || gp.ly || gp.up > .1 || gp.down > .1);
    for (let i = 0; i < 16 && i < b.length; i++) { const on = b[i].pressed; if (on && !prevB[i]) { busy = true; const s = ctx.game.state, a = PAD[i]; if (i === 0 && (s === 'crashed' || s === 'complete')) { if (document.activeElement?.tagName !== 'BUTTON') run('restart'); /* else ui.js presses the focused button */ } else if (a && (s === 'playing' || a === 'pause' && s === 'paused')) run(a); } prevB[i] = on; }
    if (b[8]?.pressed && flying()) { backT += dt; if (backT > .6) { backT = -99; run('restart'); } } else backT = 0;
    if (busy) I.device = 'pad';
  }
  const expo = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e), appr = (v, t, r) => v < t ? Math.min(t, v + r) : Math.max(t, v - r);
  // key ramps: a tap is a nudge, a hold reaches full deflection in a third of a second, release snaps back
  const ramp = (v, t, dt) => appr(v, t, (t === 0 ? 9 : v * t < 0 ? 14 : 3) * dt);
  const has = (a, b) => (keys.has(a) || keys.has(b)) ? 1 : 0;

  function controls(dt) {
    pollPad(dt); const on = playing() && !ctx.paused, T = I.touch, B = I.bot, inv = set.invertY ? -1 : 1;
    if (!on) { kx = ky = kr = mx = my = 0; I.stick.x = I.stick.y = I.pedals = 0; I.brake = 0; I.throttleHeldDown = false; I.raw.up = I.raw.down = I.raw.brake = I.raw.lookBack = 0; if (ctx.game.state !== 'menu' && ctx.game.state !== 'playing') I.ab = 0; return; }
    kx = ramp(kx, has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'), dt); ky = ramp(ky, has('KeyS', 'ArrowDown') - has('KeyW', 'ArrowUp'), dt); kr = I.mouseFly ? has('KeyE') - has('KeyQ') : ramp(kr, has('KeyE') - has('KeyQ'), dt);
    let x = expo(kx, 1.5) + expo(gp.x, 1.7), y = expo(ky, 1.35) + expo(gp.y, 1.6), yaw = kr + gp.yaw;
    if (mouseSteers()) { x += expo(mx, 1.3); y += expo(my, 1.3); const k = Math.exp(-dt * (I.mouseFly ? .9 : 2.4)); // Run: the aim point stays out through a long curve
      mx *= k; my *= k; }
    if (T) { x += expo(clamp(T.stickX || 0, -1, 1), 1.6); y += expo(clamp(T.stickY || 0, -1, 1), 1.5); }
    if (T?.roll) { yaw += T.roll; if ((T.rollT = (T.rollT || 0) + dt) > .1) T.roll = T.rollT = 0; } // the ROLL button is a short press of the roll key
    y *= inv;
    // throttle: key and trigger move the lever; it rests at full dry power for a moment, then lights the burner
    let up = has('ShiftLeft', 'ShiftRight') + (gp.up > .08 ? gp.up : 0), dn = has('KeyZ') + (gp.down > .08 ? gp.down : 0);
    if (up > 0 && !dn) { if (ac.throttleCmd < 1) { ac.throttleCmd = Math.min(1, ac.throttleCmd + .75 * up * dt); detent = .22; } else if ((detent -= dt) <= 0 && up > .5) I.ab = 1; } else detent = 0;
    if (dn > 0) { if (I.ab > 0) I.ab = 0; ac.throttleCmd = Math.max(0, ac.throttleCmd - .85 * dn * dt); }
    if (T && I.device === 'touch' && typeof T.throttle === 'number') { const d = Math.abs(T.throttle - ac.throttleCmd) > .005; if (T.throttle !== touchThr) { if (T.throttle > .985) { if (touchThr !== null && d) I.ab = 1; } else if (d) I.ab = 0; } if (d) ac.throttleCmd = clamp(T.throttle, 0, 1); touchThr = T.throttle; }
    I.throttleHeldDown = dn > 0 || ac.throttleCmd < .05; I.brake = has('KeyB') || (dn > .3 && ac.throttleCmd <= .001) || T?.brake ? 1 : 0;
    const lever = T && I.device === 'touch' && typeof T.throttle === 'number' ? T.throttle : .5;
    I.raw.up = Math.min(1, Math.max(up, lever > .985 ? 1 : 0)); I.raw.down = Math.min(1, Math.max(dn, has('KeyB'), T?.brake || lever < .02 ? 1 : 0));
    I.raw.brake = I.mouseFly ? Math.min(1, Math.max(I.raw.down, has('Space', 'ShiftLeft'), has('ShiftRight'), rmb ? 1 : 0)) : I.raw.down;
    I.raw.lookBack = I.mouseFly && (keys.has('KeyX') || mmb || gp.r3) ? 1 : 0;
    if (B) { I.raw.up = B.up ?? B.ab ?? 0; I.raw.down = B.down ?? B.brake ?? 0; I.raw.brake = B.brake ?? B.down ?? 0; I.raw.lookBack = B.lookBack ? 1 : 0; }
    if (B) { x = B.x || 0; y = B.y || 0; yaw = B.yaw || 0; if (B.throttle !== undefined) ac.throttleCmd = B.throttle; if (B.ab !== undefined) I.ab = B.ab; I.brake = B.brake || 0; }
    I.stick.x = clamp(x, -1, 1); I.stick.y = clamp(y, -1, 1); I.pedals = clamp(yaw, -1, 1);
    if (ac.autopilot && Math.abs(x) + Math.abs(y) > .35) act.toggleAutopilot?.(false);
  }

  function lookUpdate(dt) {
    if (head.yaw !== lastY || head.pitch !== lastP) { tgt.yaw = sy.x = head.yaw; tgt.pitch = sp.x = head.pitch; sy.v = sp.v = 0; script.on = false; lookIdle = 0; } // somebody posed the head
    const chase = ctx.view === 'chase', T = I.touch; lookIdle += dt;
    if (flying()) { const lx = gp.lx + (T?.lookX || 0), ly = gp.ly + (-(T?.lookY || 0)); if (lx || ly) moveLook(expo(lx, 1.6) * dt, expo(ly, 1.6) * dt, 2.6); }
    I.floor = playing() && !chase && (keys.has('KeyL') || gp.floor || !!T?.floor);
    floorT = appr(floorT, I.floor ? 1 : 0, dt * (I.floor ? 9 : 2.2)); // slow spring while the head swings down and back
    if (chase) { tgt.pitch = clamp(tgt.pitch, -78 * D, 62 * D); if (tgt.yaw > Math.PI) { tgt.yaw -= 2 * Math.PI; sy.x -= 2 * Math.PI; } else if (tgt.yaw < -Math.PI) { tgt.yaw += 2 * Math.PI; sy.x += 2 * Math.PI; }
      if (playing() && lookIdle > 1.6 && !script.on && !rmb) { const k = Math.exp(-dt * 1.7 * Math.min(1, (lookIdle - 1.6) * 1.5)); tgt.yaw *= k; tgt.pitch *= k; } }
    else { tgt.yaw = clamp(tgt.yaw, -YMAX, YMAX); tgt.pitch = clamp(tgt.pitch, PMIN, PMAX);
      if (I.mouseFly && playing() && lookIdle > 1.2 && !script.on) { const k = Math.exp(-dt * 2.2 * Math.min(1, (lookIdle - 1.2) * 2)); tgt.yaw *= k; tgt.pitch *= k; } } // Run: eyes back on the course
    // helmet inertia: a light critically damped spring; heavier when the game moves the head
    const w = script.on ? script.w : floorT > 0 ? 8 : 30;
    spring(sy, I.floor ? 0 : tgt.yaw, w, dt); spring(sp, I.floor ? -76 * D : tgt.pitch, w, dt);
    if (!chase) { sy.x = clamp(sy.x, -YMAX, YMAX); sp.x = clamp(sp.x, PMIN, PMAX); }
    lastY = head.yaw = sy.x; lastP = head.pitch = sp.x; head.vel.set(sy.v, sp.v);
    I.zoom = appr(I.zoom, zoomKey || I.zoomHeld ? 1 : 0, dt * 5);
  }
  return {
    capture, release, clear,
    update(dt) { controls(dt); lookUpdate(dt); },
    look(yaw, pitch, w = 3) { tgt.yaw = yaw; tgt.pitch = pitch; script.on = true; script.w = w; lookIdle = 0; },
    recenter() { tgt.yaw = tgt.pitch = 0; script.on = true; script.w = 11; lookIdle = 0; },
    // each view keeps its own look direction; outside always starts from behind
    onView(v) { if (v === 'chase') { saveY = tgt.yaw; saveP = tgt.pitch; tgt.yaw = tgt.pitch = 0; } else { tgt.yaw = Math.abs(saveY) < 1.2 ? saveY : 0; tgt.pitch = Math.abs(saveP) < .4 ? saveP : 0; } sy.x = tgt.yaw; sp.x = tgt.pitch; sy.v = sp.v = 0; script.on = false; lastY = head.yaw = sy.x; lastP = head.pitch = sp.x; lookIdle = 0; },
    snap(yaw = 0, pitch = 0) { tgt.yaw = sy.x = yaw; tgt.pitch = sp.x = pitch; sy.v = sp.v = 0; saveY = saveP = 0; lastY = head.yaw = yaw; lastP = head.pitch = pitch; script.on = false; floorT = 0; },
    // what to tell the player to press, for the device in use
    key(action) { const c = ctx.controls.find(c => c.action === action); return !c ? '' : I.device === 'pad' ? c.pad : I.device === 'touch' ? c.touch : c.keys.join(' / '); },
  };
}
