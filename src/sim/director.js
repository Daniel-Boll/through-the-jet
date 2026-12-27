// Owner: sim. Game state, mission, free flight, hints, scoring. create(ctx) -> { update(dt), start(mode), attract() }. Installs ctx.actions and constructs weapons.js.
// Emits: 'viewcut' (camera jumped, drop temporal history), 'gate' {i, ok, centre}, 'gameState' {state}. Listens: 'crash', 'splash', 'missileLaunch', 'missileDefeated', 'playerHit' {id}, 'dasReveal', 'sonic', 'gcas', 'rearmed'.
// ctx.game.attract = true while the menu background runs (main.js hides the symbology then).
// ctx.game.result = {success, reason, score, time, kills, gates, grade}. ctx.game.jets = aircraft left in the mission.
import * as THREE from 'three';
import * as weapons from './weapons.js';
const { clamp, lerp } = THREE.MathUtils, D = Math.PI / 180;
export const TODS = [8, 12, 17.4, 18.6, 23];
const PHASES = ['gates', 'drones', 'threat', 'home'], DRONES = 4, JETS = 3, CARRIER = new THREE.Vector3(9000, 0, 30000), SITE = new THREE.Vector3(-7000, 0, -3000);
const ROWS = 10, Z0 = 13000, DZ = 2850, COLS = 39, CX = 500, X0 = -9000, ND = 9, MID = 4; // course search grid: rows north, columns across, sideways steps per row

export function create(ctx) {
  const g = ctx.game, ac = ctx.ac, S = ctx.sys, act = ctx.actions, set = ctx.settings, wp = S.weapons = weapons.create(ctx);
  const ground = (x, z) => Math.max(0, S.terrain?.heightAt(x, z) ?? 0), v = new THREE.Vector3(), n = new THREE.Vector3(), prev = new THREE.Vector3();
  const nav = { id: 'nav', kind: 'waypoint', label: 'CARRIER', pos: new THREE.Vector3() }; ctx.waypoints.push(nav);
  g.jets = JETS; g.phase = '';
  let phase = '', pt = 0, course = null, seen = new Set(), said = {}, queue = [], quiet = 0, looked = false, revealT = 0, drones = [], kills = 0, gatesHit = 0, ringPoints = 0, dronePoints = 0, missilePoints = 0, carrierBonus = 0, lastReason = '', best = 1e9, bestAlt = 0, threatId = null, launched = false, defeated = false, lossId = null, lossD = 1e9, shot = -1, attractOn = false, handoff = 0, look = { yaw: 0, pitch: 0 }, slow = 0, resume = 'playing', resumeView = 'cockpit', buzz = false, spawnT = 0, deadT = 0, safeT = 0;
  const missileWarn = [0, 1, 2].map(() => ({ type: 'missile', dir: new THREE.Vector3(), t: 9, id: null, own: true }));
  const objective = (title, detail, progress = 0, total = 0) => { const o = g.objective; if (o && o.title === title && o.detail === detail && o.progress === progress && o.total === total) return; g.objective = { title, detail, progress, total }; };
  const state = s => { if (g.state === s) return; g.state = s; ctx.emit('gameState', { state: s }); };
  const k = a => S.input.key(a), dev = () => ctx.input.device;

  // --- hints: one at a time, each only once per sortie unless it is an alert
  function say(text) { g.message = { text, t: ctx.time }; quiet = 2.6 + text.length * .045; }
  function hint(id, text, delay = 0) { if (said[id]) return; said[id] = 1; queue.push({ text, at: g.time + delay, id }); }
  function alert(id, text, gap = 12) { if (said[id] && ctx.time - said[id] < gap) return; said[id] = ctx.time || 1e-3; say(text); }

  // --- course: the lowest road through the mountains, found on the real terrain
  function makeCourse() {
    const hm = new Float32Array(ROWS * COLS), wall = new Float32Array(ROWS * COLS), xj = j => X0 + CX * j, zk = r => Z0 - DZ * r;
    for (let r = 0; r < ROWS; r++) for (let j = 0; j < COLS; j++) { const x = xj(j), z = zk(r); let m = 0; for (const [a, b] of [[0, 0], [300, 0], [-300, 0], [0, 350], [0, -350]]) m = Math.max(m, ground(x + a, z + b)); hm[r * COLS + j] = m; wall[r * COLS + j] = Math.min(900, Math.min(Math.max(ground(x + 1500, z), ground(x + 2100, z)), Math.max(ground(x - 1500, z), ground(x - 2100, z)))); }
    const edge = (r, j, j2) => { let m = 0; for (let i = 1; i < 6; i++) { const f = i / 6, x = lerp(xj(j), xj(j2), f), z = zk(r) - DZ * f; m = Math.max(m, ground(x, z), ground(x + 220, z), ground(x - 220, z)); } return m; };
    let cost = new Float32Array(COLS * ND).fill(1e9); const from = [];
    const node = i => hm[i] + Math.max(0, hm[i] - 700) * 3 - Math.max(0, wall[i] - hm[i]) * .55;
    for (let j = 0; j < COLS; j++) if (Math.abs(xj(j)) < 4200) for (let d = 0; d < ND; d++) cost[j * ND + d] = node(j) + Math.abs(xj(j)) * .06 + (d - MID) ** 2 * 12;
    for (let r = 0; r < ROWS - 1; r++) { const nc = new Float32Array(COLS * ND).fill(1e9), fr = new Int16Array(COLS * ND);
      for (let j = 0; j < COLS; j++) for (let d = 0; d < ND; d++) { const j2 = j + d - MID; if (j2 < 0 || j2 >= COLS) continue; const e = edge(r, j, j2) * 1.4 + node((r + 1) * COLS + j2); for (let p = 0; p < ND; p++) { if (Math.abs(p - d) > 2) continue; const c = cost[j * ND + p] + e + (p - d) ** 2 * 26; if (c < nc[j2 * ND + d]) { nc[j2 * ND + d] = c; fr[j2 * ND + d] = j * ND + p; } } }
      cost = nc; from.push(fr); }
    let b = 0; for (let i = 0; i < cost.length; i++) if (cost[i] < cost[b]) b = i; const js = []; for (let r = ROWS - 1; r >= 0; r--) { js[r] = b / ND | 0; if (r) b = from[r - 1][b]; }
    const gx = js.map(xj), y = js.map((j, r) => Math.max(320, hm[r * COLS + j] + 230) + (r % 3 === 1 ? 150 : 0));
    for (let r = 1; r < ROWS - 1; r++) if (Math.abs(js[r + 1] - 2 * js[r] + js[r - 1]) < 2) for (const o of [270, 190]) { const X = gx[r] + (r % 2 ? o : -o); if (Math.max(ground(X, zk(r)), ground(X + 260, zk(r)), ground(X - 260, zk(r))) < y[r] - 220) { gx[r] = X; break; } } // weave where the fjord is wide enough
    for (let it = 0; it < 12; it++) for (let r = 0; r < ROWS - 1; r++) for (let i = 1; i < 8; i++) { const f = i / 8, x = lerp(gx[r], gx[r + 1], f), z = zk(r) - DZ * f, need = Math.max(ground(x, z), ground(x + 200, z), ground(x - 200, z)) + 170 - lerp(y[r], y[r + 1], f); if (need > 0) { y[r] += need * (1 - f) + 5; y[r + 1] += need * f + 5; } }
    for (let r = 0, a = 2000, l = 24000 - Z0; r < ROWS; r++) { y[r] = Math.max(y[r], a - .1 * l); a = y[r]; l = DZ; } for (let r = ROWS - 2; r >= 0; r--) y[r] = Math.max(y[r], y[r + 1] - .11 * DZ); // no slope steeper than 6 degrees
    const pts = gx.map((x, r) => new THREE.Vector3(x, y[r], zk(r)));
    return pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], c = pts[Math.min(ROWS - 1, i + 1)], dir = i ? c.clone().sub(a) : c.clone().sub(p).multiplyScalar(.5).add(p.clone().sub(v.set(0, 2000, 24000)).normalize().multiplyScalar(DZ * .5)); const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), Math.atan2(-dir.x, -dir.z), 0, 'YXZ')); return { pos: p, quat: q, radius: 165 - i * 4 }; });
  }
  const newGates = () => { course ||= makeCourse(); return course.map((c, i) => ({ pos: c.pos, quat: c.quat, radius: c.radius, passed: false, missed: false, next: i === 0 })); };
  const hdgTo = (x, z, tx, tz) => Math.atan2(tx - x, -(tz - z)) / D;
  const carrier = () => { for (const t of ctx.tracks) if (t.kind === 'carrier' && t.alive) return t.pos; return CARRIER; };
  const hostiles = () => { let c = 0; for (const t of ctx.tracks) if (t.kind === 'drone' && t.side === 'hostile' && t.alive) c++; return c; };

  function clean() { ctx.paused = false; S.effects?.reset?.(); S.entities?.reset?.(); wp.reset(); ctx.hmd.warnings.length = 0; queue = []; said = {}; quiet = 0; looked = false; revealT = 0; drones = []; seen.clear(); lossId = null; launched = defeated = false; threatId = null; slow = 0; g.message = null; g.objective = null; g.result = null; g.gates = []; ctx.input.bot = null; S.input.clear(); }
  function place(o) { S.flight.reset(o); ac.autopilot = false; S.input.snap(); S.camera.snap(); if (ctx.view === 'chase') S.camera.enter(); prev.copy(ac.pos); ctx.emit('viewcut'); }
  function go(p) { phase = g.phase = p; pt = 0; }

  function start(mode = g.mode) {
    attractOn = g.attract = false; S.camera.frame(0); clean(); ctx.emit('restart', { mode }); ctx.hmd.das = 'off'; ctx.hmd.reveal = 0; g.mode = mode; g.score = 0; g.time = 0; g.jets = JETS; kills = gatesHit = ringPoints = dronePoints = missilePoints = carrierBonus = 0; buzz = false; best = 1e9;
    if (mode === 'mission') { g.gates = newGates(); const p = g.gates[0].pos; place({ pos: [0, 2000, 24000], hdg: hdgTo(0, 24000, p.x, p.z), speed: 240, throttle: .66 }); go('gates'); }
    else { place({ pos: [0, 2600, 24000], hdg: 0, speed: 240, throttle: .66 }); go('free'); nav.label = 'CARRIER'; objective('', ''); }
    state('playing'); handoff = S.camera.leave(0, 0, 1.8); if (!handoff) ctx.hmd.das = 'auto';
    S.input.capture(); intro();
  }
  function intro() {
    const p = dev(), c = p === 'mouse';
    hint('fly', p === 'pad' ? 'Your jet. Left stick flies, right stick looks around.' : p === 'touch' ? 'Your jet. Left thumb flies, right thumb looks around.' : set.mouseMode === 'fly' ? 'Your jet. The mouse steers. Hold the right button to look around.' : `Your jet. ${set.invertY ? 'W pulls up, S pushes down' : 'S pulls up, W pushes down'}, A and D roll. The mouse looks around.`, 1);
    hint('speed', g.mode === 'mission' ? `Fly through the rings. ${c ? 'Hold Shift' : p === 'pad' ? 'RT' : 'The throttle'} makes you faster.` : `Let go and it flies straight. ${c ? 'Hold Shift' : p === 'pad' ? 'RT' : 'The throttle'} makes you faster.`, 5.5);
    hint('down', '', 10.5); hint('view', '', 24); if (g.mode === 'free') hint('call', c ? 'Press 1 for target drones, 2 for a missile launch.' : '', 32);
  }
  const lines = { // written when shown, so they match the view and the device
    down: () => looked ? '' : ctx.view === 'chase' ? `${dev() === 'mouse' ? 'Press C' : dev() === 'pad' ? 'Press Y' : 'Tap View'} for the cockpit, then look down.` : dev() === 'mouse' ? 'Look down, or hold L. You can see through the jet.' : 'Look down. You can see through the jet.',
    tkey: () => phase === 'drones' && ctx.weapons.lock.state !== 'lock' && hostiles() ? 'T locks the nearest one for you.' : '',
    view: () => ctx.view === 'cockpit' ? `${dev() === 'mouse' ? 'C' : dev() === 'pad' ? 'Y' : 'View'} shows your jet from outside.` : '',
  };

  // --- losing the jet
  function lose(why) {
    if (g.state !== 'playing') return; const p = ac.pos; S.flight.kill(); S.effects?.explode?.(p.clone(), why === 'sea' ? 22 : 30); g.jets--; deadT = 0; lastReason = ''; ctx.input.ab = 0; ctx.hmd.warnings.length = 0;
    if (ctx.view === 'cockpit') { lossId = 'cockpit'; ctx.view = 'chase'; S.input.onView('chase'); S.camera.snap(); ctx.emit('viewcut'); } else lossId = 'chase';
    const what = why === 'sea' ? 'You hit the water.' : why === 'missile' ? 'The missile hit you.' : why === 'carrier' ? 'You hit the carrier.' : 'You hit the ground.';
    if (g.mode === 'mission' && g.jets <= 0) { lastReason = what + ' No jets left.'; g.message = { text: lastReason, t: ctx.time }; state('crashed'); return; } // the results follow once the fireball has been seen
    if (g.mode === 'mission') g.score = Math.max(0, g.score - 300);
    g.message = { text: g.mode === 'mission' ? `${what} You rejoin close by, 300 points down. ${g.jets === 1 ? 'Last jet.' : g.jets + ' jets left.'}` : `${what} You rejoin in the air above.`, t: ctx.time }; state('crashed');
  }
  function respawn() {
    if (lastReason) return deadT > .8 ? finish(false, lastReason) : undefined;
    const x = ac.pos.x, z = ac.pos.z; let o; if (lossId === 'cockpit') { ctx.view = 'cockpit'; S.input.onView('cockpit'); } lossId = null; S.effects?.reset?.(); ctx.hmd.warnings.length = 0; ctx.paused = false;
    const i = g.gates.findIndex(q => q.next);
    if (phase === 'gates' && i >= 0) { // on the line to the next ring
      const p = g.gates[i].pos, a = i ? g.gates[i - 1].pos : v.set(0, 2000, 24000), l = Math.hypot(p.x - a.x, p.z - a.z), f = Math.max(0, 1 - 2300 / l); const X = lerp(a.x, p.x, f), Z = lerp(a.z, p.z, f); o = { pos: [X, Math.max(lerp(a.y, p.y, f), ground(X, Z) + 260), Z], hdg: hdgTo(X, Z, p.x, p.z), speed: 230 };
    } else { let h = 0; for (let a = 0; a < 25; a++) h = Math.max(h, ground(x + Math.sin(a) * a * 180, z + Math.cos(a) * a * 180)); o = { pos: [x, h + 900, z], hdg: phase === 'free' ? ac.heading / D : hdgTo(x, z, nav.pos.x, nav.pos.z), speed: 240 }; }
    place({ ...o, throttle: .7 }); if (phase === 'threat') { launched = false; pt = 0; threatId = null; } state('playing'); S.input.capture(); quiet = 0; safeT = 3;
  }
  function finish(success, reason = '') {
    const par = 400, tb = success ? Math.round(clamp((par * 1.6 - g.time) / (par * .8), 0, 1) * 1500) : 0; g.score = Math.round(g.score + tb);
    const s = g.score, grade = !success ? 'F' : s >= 7800 ? 'S' : s >= 6300 ? 'A' : s >= 4800 ? 'B' : s >= 3000 ? 'C' : 'D';
    const adjustment = s - ringPoints - dronePoints - missilePoints - carrierBonus - tb;
    const scoreRows = [['Rings', `${gatesHit} of ${g.gates.length}`, ringPoints], ['Drones', `${kills} of ${DRONES}`, dronePoints], ['Missile', defeated ? 'Avoided' : launched ? 'Not avoided' : 'Not met', missilePoints], ['Time bonus', '', tb]];
    if (carrierBonus) scoreRows.push(['Carrier', buzz ? 'Low pass' : 'Reached', carrierBonus]);
    if (adjustment) scoreRows.push(['Jets lost', `${JETS - g.jets}`, adjustment]);
    g.result = { success, reason, score: s, time: g.time, kills, gates: gatesHit, timeBonus: tb, grade, scoreRows }; g.objective = null; if (!success) g.message = { text: reason, t: ctx.time };
    if (success) { const c = carrier(); Object.assign(S.flight.ap, { mode: 'route', i: 0, speed: 220, clear: 300, bank: 32, pts: [[4000, -2500], [4500, 3500], [-3500, 4000], [-4500, -3000]].map(([x, z]) => new THREE.Vector3(c.x + x, 620, c.z + z)) }); ac.autopilot = true; }
    else { // the page needs a cockpit to be shown in: a jet in the air above, flying level
      const { x, z } = ac.pos; let h = 0; for (let a = 0; a < 25; a++) h = Math.max(h, ground(x + Math.sin(a) * a * 400, z + Math.cos(a) * a * 400));
      S.effects?.reset?.(); place({ pos: [x, h + 1500, z], hdg: hdgTo(x, z, 0, 24000), speed: 240, throttle: .7 }); Object.assign(S.flight.ap, { mode: 'level', hdg: null, speed: 230 }); ac.autopilot = true; lastReason = '';
    }
    if (ctx.view !== 'cockpit') { ctx.view = 'cockpit'; S.input.onView('cockpit'); S.camera.snap(); ctx.emit('viewcut'); }
    state('complete'); S.input.release(); ctx.hmd.warnings.length = 0;
  }

  // --- per frame ------------------------------------------------------------------------------------------------------------
  function gates() {
    const G = g.gates; let i = 0; while (i < G.length && G[i].passed) i++; if (i >= G.length) return;
    for (let j = i; j < Math.min(G.length, i + 2); j++) { // also accepts the ring after a skipped one
      const q = G[j]; n.set(0, 0, -1).applyQuaternion(q.quat); const s0 = v.copy(prev).sub(q.pos).dot(n), s1 = v.copy(ac.pos).sub(q.pos).dot(n);
      if (s0 < 0 && s1 >= 0) { const f = s0 / (s0 - s1), r = v.lerpVectors(prev, ac.pos, f).distanceTo(q.pos);
        if (r < q.radius * 1.1) { for (let m = i; m < j; m++) { G[m].passed = G[m].missed = true; } q.passed = true; gatesHit++; const c = r < q.radius * .4, points = 250 + (c ? 100 : 0); ringPoints += points; g.score += points; ctx.emit('gate', { i: j, ok: true, centre: c }); break; }
        if (j === i && r < 6000) { q.passed = q.missed = true; ctx.emit('gate', { i: j, ok: false }); hint('miss', 'Missed that ring. Carry on to the next one.'); break; } }
      else if (j === i && s1 > 700) { q.passed = q.missed = true; ctx.emit('gate', { i: j, ok: false }); }
    }
    i = 0; while (i < G.length && G[i].passed) i++; for (let j = 0; j < G.length; j++) G[j].next = j === i;
    if (i < G.length) { nav.pos.copy(G[i].pos); nav.label = 'RING ' + (i + 1); objective('Through the fjord', 'Fly through the rings', i, G.length); }
    else { go('drones'); spawnT = 0; }
  }
  function countKills() { for (const t of drones) if (!seen.has(t.id) && !t.alive) { if (!t._gone) t._gone = ctx.time; if (ctx.time - t._gone > .4 && t.pos.distanceTo(ac.pos) < 25000) { seen.add(t.id); kills++; dronePoints += 500; g.score += 500; } } }
  function nearestDrone() { let b = null, bd = 1e9; for (const t of ctx.tracks) if (t.kind === 'drone' && t.side === 'hostile' && t.alive) { const d = t.pos.distanceToSquared(ac.pos); if (d < bd) { bd = d; b = t; } } return b; }
  function dronePhase() {
    if (!drones.length) { if (pt < .4) return; if (!spawnT) { spawnT = 1; S.entities?.spawnDrones?.(DRONES); say('Drones ahead. Shoot them down.'); } for (const t of ctx.tracks) if (t.kind === 'drone' && t.alive && !drones.includes(t)) drones.push(t); if (!drones.length && pt > 3) go('threat'); return; }
    countKills(); const left = hostiles(), b = nearestDrone(), L = ctx.weapons.lock.state; if (b) { nav.pos.copy(b.pos); nav.label = b.label || 'DRONE'; }
    if (ctx.frame % 6 === 0) objective('Shoot down the drones', L === 'lock' ? ctx.weapons.inEnvelope ? `Locked. Fire with ${k('fire').split(' / ')[0]}` : ctx.weapons.range < 600 ? 'Too close to fire' : 'Locked. Get closer' : ctx.view === 'chase' ? 'Put a drone in the middle of the picture' : 'Look at a drone until it locks', Math.min(drones.length, drones.length - left), drones.length);
    if (dev() === 'mouse') hint('tkey', '', 14);
    if (left === 0 || pt > 170) { if (left > 0) say('The rest got away. Head home.'); go('threat'); }
  }
  function launchSite() { // the known launcher when it is in reach, else a spot on the ground ahead and to one side
    for (const t of ctx.tracks) if (t.kind === 'launcher' && t.alive) { const d = t.pos.distanceTo(ac.pos); if (d > 3500 && d < 13000) return t.pos.clone(); }
    const s = new THREE.Vector3(SITE.x, ground(SITE.x, SITE.z), SITE.z), d = s.distanceTo(ac.pos); if (d > 3500 && d < 13000) return s;
    let b = null, bs = -1e9; for (const a of [-.9, .9, -1.4, 1.4, -.5, .5, -2, 2]) { const h = ac.heading + a, x = ac.pos.x + Math.sin(h) * 6000, z = ac.pos.z - Math.cos(h) * 6000, y = ground(x, z); let los = 0; for (let i = 1; i < 8; i++) if (ground(lerp(x, ac.pos.x, i / 8), lerp(z, ac.pos.z, i / 8)) > lerp(y + 5, ac.pos.y, i / 8)) los -= 1; const sc = los * 3 + (y > 1 ? 1 : 0); if (sc > bs) { bs = sc; b = new THREE.Vector3(x, y + 2, z); } } return b;
  }
  function launch() { launched = true; defeated = false; threatId = null; const p = launchSite(); S.effects?.launchThreat?.({ pos: p }); return p; }
  function clockCode(d) { const h = Math.atan2(d.x, -d.z) - ac.heading, c = ((Math.round(h / (Math.PI / 6)) % 12) + 12) % 12 || 12, e = Math.asin(clamp(d.y, -1, 1)); return `${c} o'clock${e < -.17 ? ' low' : e > .17 ? ' high' : ''}`; }
  function threatPhase() {
    nav.pos.copy(carrier()).setY(260); nav.label = 'CARRIER';
    if (!launched) { objective('Head for the carrier', 'Turn toward the marker'); if (pt > 7 && ac.altAGL > 120) { launch(); pt = 7; } return; }
    if (threatId === null) { if (pt > 11) go('home'); return; }
    if (ctx.frame % 6 === 0) objective('Missile launch', `Flares with ${k('flare')}, then turn hard`); if (defeated || pt > 60) { if (defeated) { missilePoints += 800; g.score += 800; say('It lost you. Good flying.'); } go('home'); }
  }
  function home() {
    const c = carrier(), d = Math.hypot(c.x - ac.pos.x, c.z - ac.pos.z); nav.pos.copy(c).setY(260); nav.label = 'CARRIER';
    if (ctx.frame % 6 === 0) objective('Return to the carrier', d < 7000 ? 'Low pass over the deck for a bonus' : `${(d / 1852).toFixed(d < 18520 ? 1 : 0)} nm to go`);
    if (d < 9000) hint('buzz', 'Pass low beside the carrier for a bonus.');
    if (d < best) { best = d; bestAlt = ac.pos.y; } if (best < 2600 && (d > best + 250 || d < 120)) { if (best < 700 && bestAlt < 260) { buzz = true; carrierBonus += 500; g.score += 500; } carrierBonus += 500; g.score += 500; finish(true); }
  }
  function threats() { // keep one 'missile' warning per incoming missile, whoever launched it; also decides a hit when effects.js only reports the track
    const W = ctx.hmd.warnings; for (const w of missileWarn) w.seen = false;
    for (const t of ctx.tracks) { if (t.kind !== 'missile' || t.side !== 'hostile' || !t.alive) continue; const d = t.pos.distanceTo(ac.pos); let w = null; for (const q of W) if (q.type === 'missile' && q.id === t.id) w = q; if (w && !w.own) continue;
      if (!w) { w = missileWarn.find(q => !W.includes(q)); if (!w) continue; w.id = t.id; W.push(w); }
      const cl = Math.max(80, -(v.copy(t.pos).sub(ac.pos).multiplyScalar(1 / Math.max(d, 1)).dot(n.copy(t.vel || v).sub(ac.vel)))); w.seen = true; w.t = t.tti > 0 && t.tti < 90 ? t.tti : d / cl; w.dir.copy(t.pos).sub(ac.pos).normalize(); if (d < 11 && !defeated && safeT <= 0) { lose('missile'); return; } }
    for (const w of missileWarn) if (!w.seen) { const i = W.indexOf(w); if (i >= 0) W.splice(i, 1); }
  }
  function playing(dt) {
    g.time += dt; pt += dt; safeT -= dt; quiet -= dt; threats(); if (g.state !== 'playing') return;
    if (phase === 'gates') gates(); else if (phase === 'drones') dronePhase(); else if (phase === 'threat') threatPhase(); else if (phase === 'home') home(); else { nav.pos.copy(carrier()).setY(260); if (drones.length) { countKills(); if (!hostiles()) drones = []; } for (const t of ctx.tracks) if (t.kind === 'drone' && t.alive && !drones.includes(t)) drones.push(t); }
    if (g.state !== 'playing') return;
    // the first look down
    if (!looked && ctx.view === 'cockpit' && ctx.hmd.on && ctx.hmd.das !== 'off' && ctx.head.pitch < -38 * D) { revealT += dt; if (revealT > .9) { looked = true; if (!said.saw) { said.saw = 1; if (g.time < 60) say('Six cameras in the skin of the jet. That is the ground below you.'); } } }
    if (ac.ias < 95 && ac.altAGL > 60) { slow += dt; if (slow > 1.2) alert('slow', 'Too slow. Lower the nose and add power.', 25); } else slow = 0;
    if (ac.gear > .3 && ac.ias > 172) { ctx.input.gearCmd = 0; alert('gear', 'Gear up. You are too fast for it.'); }
    const r = Math.hypot(ac.pos.x, ac.pos.z); if (r > 75000) alert('far', 'Open ocean from here. Turn back to the coast.', 60); if (r > 120000 && !ac.autopilot) { nav.pos.copy(carrier()).setY(900); act.toggleAutopilot(true); }
    if (quiet <= 0 && queue.length) { let b = -1; for (let i = 0; i < queue.length; i++) if (queue[i].at <= g.time) { b = i; break; } if (b >= 0) { const q = queue.splice(b, 1)[0], t = q.text || lines[q.id]?.() || ''; if (t && !ctx.hmd.warnings.length) say(t); else if (t) queue.push({ ...q, at: g.time + 4 }); } }
  }

  // --- menu background: autopilot over the coast, seen from the seat
  function attract() {
    clean(); attractOn = g.attract = true; handoff = 0; ctx.hmd.das = 'off'; ctx.hmd.reveal = 0; S.camera.frame(ctx.cssSize.x > 820 ? .3 : 0); g.mode = 'free'; state('menu'); phase = g.phase = ''; course ||= makeCourse(); S.input.release();
    const c = course, up = (x, z, y) => { let h = 0; for (let a = 0; a < 12; a++) h = Math.max(h, ground(x + Math.sin(a * 2.4) * a * 130, z + Math.cos(a * 2.4) * a * 130)); return new THREE.Vector3(x, Math.max(y, h + 420), z); };
    Object.assign(S.flight.ap, { mode: 'route', i: 1, speed: 215, clear: 380, bank: 6, pts: [up(500, 17000, 1100), up(c[1].pos.x, c[1].pos.z, 800), up(c[3].pos.x, c[3].pos.z, 700), up(c[5].pos.x, c[5].pos.z, 800), up(6500, -7500, 1000), up(13500, 2000, 1200), up(10500, 13500, 800)] });
    place({ pos: [0, Math.max(1300, ground(0, 21000) + 600), 21000], hdg: 0, speed: 215, throttle: .55 }); ac.autopilot = true; shot = -1;
  }
  function menu(dt) {
    ctx.hmd.reveal = 0;
    if (shot < 0) { shot = 0; ctx.view = 'cockpit'; S.input.snap(); S.camera.snap(); ctx.emit('viewcut'); } // the page is on the glass, so the pilot stays in the seat; camera.js frames it
  }

  // --- actions: UI buttons and key bindings call these and nothing else
  const flip = (o, key, a, b) => { o[key] = o[key] === a ? b : a; };
  Object.assign(act, {
    start, menu: attract,
    restart() { if (g.state === 'menu') return; if (g.state === 'crashed') return respawn(); start(g.mode); },
    pause(on = true) { if (on && g.state === 'playing') { resumeView = ctx.view; look = handoff > 0 ? { yaw: 0, pitch: 0 } : { yaw: ctx.head.yaw, pitch: ctx.head.pitch }; if (ctx.view === 'chase') { ctx.view = 'cockpit'; S.input.onView?.('cockpit'); } ctx.paused = true; state('paused'); S.input.release(); S.input.clear(); } else if (!on && g.state === 'paused') { ctx.paused = false; state('playing'); if (resumeView === 'chase') { ctx.view = 'chase'; S.input.onView?.('chase'); } else S.camera.leave(look.yaw, look.pitch, .9); S.input.capture(); } },
    setView(vw) { if (vw !== 'cockpit' && vw !== 'chase' || ctx.view === vw || g.state === 'crashed') return; ctx.view = vw; S.input.onView(vw); if (vw === 'chase') S.camera.enter(); else S.camera.snap(); ctx.emit('viewcut'); },
    toggleView() { act.setView(ctx.view === 'chase' ? 'cockpit' : 'chase'); },
    fire() { if (g.state === 'crashed') return deadT > .8 ? respawn() : undefined; if (g.state !== 'playing') return; const r = wp.fire(); if (r === 'nolock') alert('nolock', hostiles() ? ctx.view === 'chase' ? 'No lock. Put the target in the middle of the picture.' : 'No lock. Look at the target until the circle closes.' : 'Nothing to shoot at.', 5); else if (r === 'far') alert('farshot', 'Too far. Get closer.', 5); else if (r === 'close') alert('close', 'Too close for a missile.', 5); else if (r === 'empty') alert('empty', 'No missiles. New ones in a few seconds.', 5); },
    flare() { if (g.state === 'playing') wp.flare(); },
    cycleDas() { const h = ctx.hmd; h.das = h.das === 'auto' ? 'full' : h.das === 'full' ? 'off' : 'auto'; if (!h.on) h.on = true; say(h.das === 'auto' ? 'See-through where you look down' : h.das === 'full' ? 'See-through everywhere' : 'See-through off'); },
    toggleHmd() { ctx.hmd.on = !ctx.hmd.on; }, togglePolarity() { flip(ctx.hmd, 'polarity', 'white', 'black'); }, toggleField() { flip(ctx.hmd, 'field', 'visor', 'real'); }, toggleNightCam() { ctx.hmd.nightCam = !ctx.hmd.nightCam; },
    recenter() { S.input.recenter(); }, setTod(h) { ctx.env.tod = ((+h % 24) + 24) % 24; },
    cycleTod() { let i = 0; TODS.forEach((t, j) => { if (Math.abs(t - ctx.env.tod) < Math.abs(TODS[i] - ctx.env.tod)) i = j; }); act.setTod(TODS[(i + 1) % TODS.length]); say(['Morning', 'Noon', 'Golden hour', 'Dusk', 'Night'][(i + 1) % TODS.length]); },
    designate() { if (g.state === 'playing' && !wp.designate()) alert('notgt', 'No targets in the air.', 5); },
    toggleGear() { const I = ctx.input; if (!I.gearCmd && ac.ias > 154) return alert('gearfast', 'Too fast for the gear. Slow below 300 knots.', 4); I.gearCmd = I.gearCmd ? 0 : 1; },
    toggleAutopilot(on) { if (g.state !== 'playing') return; ac.autopilot = typeof on === 'boolean' ? on : !ac.autopilot; const ap = S.flight.ap; ap.mode = g.mode === 'mission' || on === true ? 'nav' : 'level'; ap.hdg = null; ap.speed = clamp(ac.tas, 200, 290); alert('ap' + ac.autopilot, ac.autopilot ? 'Autopilot on' : 'Autopilot off. You have the jet.', .5); },
    toggleMute() { set.muted = !set.muted; },
    callDrones() { if (g.state !== 'playing' || g.mode !== 'free') return; S.entities?.spawnDrones?.(3); say('Three drones ahead.'); }, callThreat() { if (g.state === 'playing' && g.mode === 'free') launch(); },
  });
  ctx.on('crash', e => lose(e.kind)); ctx.on('playerHit', () => { if (safeT <= 0) lose('missile'); });
  ctx.on('splash', e => { if (!e || seen.has(e.id)) return; const t = drones.find(q => q.id === e.id) || ctx.tracks.find(q => q.id === e.id); if (!t || t.side !== 'hostile' || t.kind === 'missile') return; seen.add(e.id); kills++; dronePoints += 500; g.score += 500; const l = hostiles(); if (g.state === 'playing') say(phase === 'drones' && l > 0 ? `Hit. ${l} left.` : 'Hit.'); });
  ctx.on('missileLaunch', e => { if (g.state !== 'playing') return; const p = e?.pos ? v.copy(e.pos).sub(ac.pos).normalize() : null; const t = ctx.tracks.find(q => q.id === e?.id); if (t && t.side === 'friend') return; threatId = e?.id ?? -1; defeated = false; launched = true; say(`Missile${p ? ', ' + clockCode(p) : ''}. ${k('flare')} for flares, then turn hard.`); });
  ctx.on('missileDefeated', () => { defeated = true; if (g.state === 'playing' && phase !== 'threat') { say('It lost you.'); if (g.mode === 'free') { missilePoints += 800; g.score += 800; } } });
  ctx.on('sonic', e => { if (e.up && g.state === 'playing') hint('mach', 'Mach 1.'); });
  ctx.on('gcas', e => { if (g.state !== 'playing') return; if (e.on) alert('gcas', 'Ground avoidance has the jet.', 8); else alert('gcasoff', 'You have the jet.', 8); });
  ctx.on('rearmed', () => { if (g.state === 'playing') say('Four new missiles.'); });

  return {
    attract, start, course: () => course ||= makeCourse(),
    update(dt) {
      if (g.state === 'menu') { if (attractOn) menu(dt); else wp.update(dt); return; }
      if (g.state === 'playing') {
        if (handoff > 0 && !S.camera.atGlass) { handoff = 0; if (ctx.hmd.das === 'off') ctx.hmd.das = 'auto'; } // the see-through skin wakes once the head is up
        playing(dt);
      } else if (g.state === 'crashed') { deadT += dt; if (lastReason && deadT > 3.5) finish(false, lastReason); }
      if (g.state === 'playing') wp.update(dt); prev.copy(ac.pos);
    },
  };
}
