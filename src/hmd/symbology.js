// Helmet symbology (cockpit view) and the compact flight HUD (chase view).
// Contract: create(ctx)->{update(dt), render(target), resize(w,h)}. Draws into `target` (RGBA16F, cleared to 0 by main):
//   rgb = emissive colour in display-referred units, to be ADDED after exposure/tone mapping. post applies hmd.brightness and its day/night symbology gain.
//   a   = keyline: how much the picture BEHIND the symbols should be darkened (0..1). post: `scene *= 1. - hmd.a;` before adding rgb.
// Layout follows docs/symbology.md. Angles in degrees. "AC" things hang on the aircraft boresight (virtual HUD), "HEAD" things on the line of
// sight, "WORLD" things on real directions. Geometry is rebuilt from the final camera matrices inside render(), so there is no lag to hide.
import * as THREE from 'three';
import { Vec } from './vector.js';

const D = Math.PI / 180, KT = 1.943844, FT = 3.28084, NM = 1852, { clamp, smoothstep } = THREE.MathUtils;
const BASE = 0, HOSTILE = 1, FRIEND = 2, CAUTION = 3, GATE = 4;
const GREEN = [.12, 1, .28], PAL = [[.50, 1, .66], [1, .20, .09], [.30, .85, 1], [1, .62, .10], [.50, 1, .66]]; // helmet is monochrome; chase has meaning colours
const DAYKEY = .82;
const wrap = a => { a = (a + 180) % 360; return a < 0 ? a + 180 : a - 180; };

// `run` is the one switch for the racing mode (src/run/hud.js): the chase HUD as it is, without what has no meaning in a race (weapons,
// threats, ground warnings, targets, waypoint symbols), with the race layer drawn by the same painter on top. Without it nothing changes.
//   run.steer() -> Vector3 | null   what the diamond on the heading tape points at
//   run.path()  -> Vector3 | null   world point of the flight-path marker (default: the velocity direction)
//   run.agl()                       radar height, m
//   run.tapeTop                     CSS px from the top edge to the heading tape (safe areas, buttons)
//   run.paint(api)                  called after the flight HUD
export function create(ctx, { run = null } = {}) {
  const V = new Vec(5000, { hmd: true }), { ac, head, hmd } = ctx;
  // --- per-frame view state
  let F = 1, ppd = 1, S = 1, U = 1, lw = 1.5, K = 1, HX = 1, HY = 1, chase = false, I = 1, key = .3, alpha = 1, real = false, FX = 1, FY = 1;
  let m = null;                       // elements of the matrix whose columns are the camera axes in the source frame
  let cx = 0, cy = 0, cz = 0, sx = 0, sy = 0; // last transformed direction (camera axes) and its screen position
  // --- animated state
  let headSet = 0, hud = 1, lockEase = 0, lastLock = null, tti = 99, gcas = 0, annT = 0, lastDas = '', lastPol = '', lastNv = false, dasA = 0, threatA = 0, chaseA = 0, vdot = 0, lastTas = 0, panel = 0, los = 0, ladderH = 0;
  let steerOk = false, steerNum = 0, steerDist = 0, steerBrg = 0; const steer = new THREE.Vector3();
  let threat = false, thrT = 99, thrFor = 0, launchT = 0, bingo = false; const thrDir = new THREE.Vector3(), tmp = new THREE.Vector3(), gate2 = new THREE.Vector3(); let gate2Ok = false;
  const launch = new THREE.Vector3(), LX = new Float32Array(16), LY = new Float32Array(16), EX = new Float32Array(16), EY = new Float32Array(16); let nLabels = 0, nEdge = 0;
  if (!run) ctx.on('missileLaunch', e => { if (e?.pos) { launch.copy(e.pos); launchT = 30; } });

  // ------------------------------------------------------------ projection
  const xf = (x, y, z) => { cx = x * m[0] + y * m[1] + z * m[2]; cy = x * m[4] + y * m[5] + z * m[6]; cz = -(x * m[8] + y * m[9] + z * m[10]); if (cz > 1e-4) { sx = F * cx / cz; sy = F * cy / cz; } };
  const body = (az, el) => { m = ctx.cockpitCamera.matrixWorld.elements; const c = Math.cos(el * D); xf(c * Math.sin(az * D), Math.sin(el * D), -c * Math.cos(az * D)); };
  const world = (x, y, z) => { m = ctx.worldCamera.matrixWorld.elements; xf(x, y, z); };
  const rel = p => { const c = ctx.worldCamera.position; world(p.x - c.x, p.y - c.y, p.z - c.z); };
  const col = (role, i = 1) => { const c = chase ? PAL[role] : GREEN; i *= I * alpha; V.color(c[0] * i, c[1] * i, c[2] * i, Math.min(1, key * Math.min(1, i / I * 1.4))); };
  // similarity frame that rides on the jet at body direction (az, el): position from the projection, rotation from the projected up vector
  const acFrame = (az, el, unit) => { body(az, el - .5); const x0 = sx, y0 = sy, b = cz; body(az, el + .5); if (b < .05 || cz < .05) return false; const ux = sx - x0, uy = sy - y0, l = Math.hypot(ux, uy) || 1; body(az, el); V.frame(sx, sy, unit, uy / l, -ux / l); return true; };
  const headFrame = (az, el, unit = U) => V.frame(F * Math.tan(az * D), F * Math.tan(el * D), unit);
  let ax_ = 0, ay_ = 0, az_ = 0; const keep = () => { ax_ = cx; ay_ = cy; az_ = cz; };
  // straight line between the kept direction and the current one, clipped at the near plane; screen pixels
  const seg3 = (w, dash = 0) => { let a = ax_, b = ay_, c = az_, d = cx, e = cy, f = cz; const n = .05; if (c < n && f < n) return; if (c < n) { const t = (n - c) / (f - c); a += (d - a) * t; b += (e - b) * t; c = n; } else if (f < n) { const t = (n - f) / (c - f); d += (a - d) * t; e += (b - e) * t; f = n; }
    V.frame(0, 0); V.line(F * a / c, F * b / c, F * d / f, F * e / f, w, dash); };

  // ------------------------------------------------------------ state gathering (update)
  function gather(dt) {
    if (run) { const p = run.steer(); steerOk = !!p; if (p) { steer.copy(p); const x = p.x - ac.pos.x, z = p.z - ac.pos.z; steerDist = Math.hypot(x, z); steerBrg = (Math.atan2(x, -z) / D + 360) % 360; } return; }
    const g = ctx.game.gates; let next = null, after = null; steerOk = gate2Ok = false;
    if (g) for (let i = 0; i < g.length; i++) { const q = g[i]; if (!q.passed && (q.next || !next)) { if (next && !q.next) continue; next = q; steerNum = i + 1; after = g[i + 1] || null; if (q.next) break; } }
    if (next) { steer.copy(next.pos); steerOk = true; if (after && !after.passed) { gate2.copy(after.pos); gate2Ok = true; } }
    else if (ctx.waypoints.length) { const w = ctx.waypoints[Math.min(ctx.wpIndex, ctx.waypoints.length - 1)]; if (w) { steer.copy(w.pos || w); steerNum = ctx.wpIndex + 1; steerOk = true; } }
    if (steerOk) { const x = steer.x - ac.pos.x, z = steer.z - ac.pos.z; steerDist = Math.hypot(x, z); steerBrg = (Math.atan2(x, -z) / D + 360) % 360; }
    // threats: explicit warnings first, else any live hostile missile
    let had = threat, best = 1e9, pull = false, warnT = 99; threat = false;
    for (let i = 0; i < hmd.warnings.length; i++) { const w = hmd.warnings[i]; if (w.type === 'missile') { const t = w.t ?? 9; if (t < best) { best = t; threat = true; thrT = t; if (w.dir) thrDir.copy(w.dir).normalize(); } } else if (w.type === 'pullup' || w.type === 'collision') { pull = true; warnT = Math.min(warnT, w.t ?? 2.5); } }
    let near = 1e9; for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (t.alive && t.kind === 'missile' && t.side === 'hostile') { const d = t.pos.distanceTo(ac.pos); if (d < near) { near = d; thrDir.copy(t.pos).sub(ac.pos).normalize(); if (!threat) thrT = 99; } } }
    if (near < 1e9) { threat = true; if (thrT > 90) thrT = near / Math.max(200, ac.tas + 500); }
    thrFor = threat ? (had ? thrFor + dt : 0) : 0; launchT = Math.max(0, launchT - dt);
    // ground collision prediction along the velocity vector (10 s), refreshed at 12 Hz
    if (ctx.frame % 5 === 0) { tti = 99; const T = ctx.sys.terrain; if (T && ac.gear < .5 && ac.altAGL > 8 && ac.tas > 60) for (let t = .4; t < 10; t += .4) { const y = ac.pos.y + ac.vel.y * t; if (y > 3000) continue; if (Math.max(0, T.heightAt(ac.pos.x + ac.vel.x * t, ac.pos.z + ac.vel.z * t)) + 15 > y) { tti = t; break; } } }
    const T2 = Math.min(tti, warnT); gcas = clamp(gcas + (T2 < 9 ? dt * 6 : -dt * 4), 0, 1); los = T2; bingo = ac.fuelKg < 1300;
    if (pull) gcas = 1;
  }

  // ------------------------------------------------------------ WORLD symbols
  // obstacles for label placement: numeric blocks, other symbols (screen px, axis aligned)
  const OB = new Float32Array(4 * 40); let nOb = 0, place = 0; const ob = (x, y, hx, hy) => { if (nOb < 40) { const i = 4 * nOb++; OB[i] = x; OB[i + 1] = y; OB[i + 2] = hx; OB[i + 3] = hy; } };
  const hits = (x0, x1, y0, y1) => { let n = 0; if (x0 < -FX || x1 > FX || y0 < -FY || y1 > FY) n += 3; for (let i = 0; i < nOb * 4; i += 4) if (x1 > OB[i] - OB[i + 2] && x0 < OB[i] + OB[i + 2] && y1 > OB[i + 1] - OB[i + 3] && y0 < OB[i + 1] + OB[i + 3]) n += i < nBlk * 4 ? 3 : i < nBlk * 4 + 8 ? 2 : 1; return n; }; let nBlk = 0;
  const label = (x, y, h) => { for (let i = 0; i < nLabels; i++) if (Math.abs(LX[i] - x) < 5 * U && Math.abs(LY[i] - y) < h) { y = LY[i] - h; i = -1; if (y < -HY) break; } if (nLabels < 16) { LX[nLabels] = x; LY[nLabels++] = y; } return y; };
  const flash = hz => (ctx.time * hz) % 1 < .6;
  const inField = () => cz > .02 && Math.abs(sx) < FX && Math.abs(sy) < FY;
  function range(x, y, size, align, d) { const nm = d / NM; if (nm < 10) return V.num(nm, x, y, size, align, 1); return V.num(nm, x, y, size, align, 0); }

  function drawTrack(t) {
    const c = ctx.worldCamera.position; tmp.set(0, 0, 0); if (t.kind === 'f35' && t.quat) tmp.set(0, -.3, 3.2).applyQuaternion(t.quat); // body origin is the pilot's eye: box the middle of the jet
    const dx = t.pos.x + tmp.x - c.x, dy = t.pos.y + tmp.y - c.y, dz = t.pos.z + tmp.z - c.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), L = ctx.weapons.lock;
    world(dx, dy, dz); const on = inField(), x = sx, y = sy, des = t.id === hmd.designated || (L.id === t.id && L.state === 'lock'), hostile = t.side === 'hostile', role = hostile ? HOSTILE : t.side === 'friend' ? FRIEND : CAUTION, missile = t.kind === 'missile';
    if (!on) { if (missile ? hostile : des || (hostile && d < 60000)) locator(role, des, missile, d); return; }
    if (missile && !hostile) { col(FRIEND, .8); V.frame(x, y, U); V.circle(0, 0, .28); return; }
    const span = t.kind === 'carrier' ? 330 : missile ? 4 : 15, ang = F * span / Math.max(d, 20) / U, far = d > 40 * NM && !des, near = Math.hypot(x, y) < 6 * ppd * Math.max(1, S * .8), dim = far ? .5 : des ? 1 : near ? .9 : .7;
    V.frame(x, y, U);
    if (missile) { col(HOSTILE, thrFor < 2 && !flash(4) ? .15 : 1.25); const h = Math.max(.8, ang * .5 + .3); V.line(-h, 0, 0, h, lw * 1.3); V.line(0, h, h, 0, lw * 1.3); V.line(h, 0, 0, -h, lw * 1.3); V.line(0, -h, -h, 0, lw * 1.3); V.text('M', 0, -.22, .44, .5); if (thrT < 90) { V.text('TTI', -.72, -h - .72, .42, 0); V.num(Math.max(0, thrT), .78, -h - .72, .42, 1); } return; }
    if (t.kind === 'launcher') { col(role, launchT > 0 ? 1 : .55); V.line(-.6, -.42, .6, -.42); V.line(.6, -.42, 0, .62); V.line(0, .62, -.6, -.42); V.text('GTL', 0, -1.15, .42, .5); return; }
    if (t.kind === 'waypoint') return;
    const h = Math.max(t.side === 'friend' ? .6 : hostile ? .65 : .55, ang * .5 + .2), big = h > 4; col(role, dim);
    if (big) { col(role, dim * .5); const k = h * .82, q = Math.min(1.1, h * .2); corners(k, q); } // very close: get out of the way of the real thing
    else if (t.side === 'friend') V.circle(0, 0, h); else if (hostile) { V.line(-h, 0, 0, h); V.line(0, h, h, 0); V.line(h, 0, 0, -h); V.line(0, -h, -h, 0); } else V.rect(-h, -h, 2 * h, 2 * h);
    if (des) {
      const b = Math.max(1, h + .35); col(role, 1); V.flag = 24; if (d < NM) corners(b, .4 * b); else V.rect(-b, -b, 2 * b, 2 * b); V.flag = 0;
      const rr = L.state === 'lock' && L.id === t.id ? Math.max(b, 2 * Math.max(1, (ang * .5 + .55) / 1.35)) : b, w = 3.1, hh = 2.6, lo = L.state === 'lock' ? 1.5 : .5, hi = lo - .1; let best = 0, bc = 1e9, X = 0, Y = 0;
      for (let i = 0; i < 7; i++) { const q = (place + i) % 7, x0 = q === 0 ? rr + .45 : q === 6 ? -rr - .45 - w : q === 1 || q === 2 ? -b : q === 3 || q === 4 ? b - w : -w / 2, y1 = q === 0 || q === 6 ? hh / 2 : q === 1 || q === 3 || q === 5 ? rr + hi + hh : -rr - lo, c = hits(x + x0 * U, x + (x0 + w) * U, y + (y1 - hh) * U, y + y1 * U); if (c < bc) { bc = c; best = q; X = x0; Y = y1 - .5; if (!c) break; } }
      place = best; const p = .68, bl = V.u.uBlank.value; bl[4].set(x, y, b * U, b * U); bl[5].set(x + (X + w / 2) * U, y + (Y + .5 - hh / 2) * U, (w / 2 + .1) * U, (hh / 2 + .1) * U); ob(bl[5].x, bl[5].y, bl[5].z, bl[5].w);
      if (t.label) V.text(t.label, X, Y, .46, 0); Y -= p; col(role, .92); V.text('RNG', X, Y, .4, 0); range(X + 2.75, Y, .46, 1, d);
      const v = t.vel, vc = -((v.x - ac.vel.x) * dx + (v.y - ac.vel.y) * dy + (v.z - ac.vel.z) * dz) / d * KT; Y -= p; V.text('VC', X, Y, .4, 0); V.num(Math.round(vc / 10) * 10, X + 2.75, Y, .46, 1, 0, 1, true);
      const vl = Math.hypot(v.x, v.y, v.z); if (vl > 20) { Y -= p; const asp = Math.acos(clamp((v.x * dx + v.y * dy + v.z * dz) / (vl * d), -1, 1)) / D, right = v.x * dz - v.z * dx > 0; V.text('ASP', X, Y, .4, 0); V.num(Math.round(asp / 10) * 10, X + 2.28, Y, .46, 1); V.text(asp > 170 ? 'H' : asp < 10 ? 'T' : right ? 'L' : 'R', X + 2.75, Y, .46, 1); }
    } else if (near && !far && t.label && !big) { const ly = label(x, y - (h + .72) * U, 1.35 * U); V.frame(x, ly, U); col(role, dim * .85); V.text(t.label, 0, 0, .42, .5); range(0, -.62, .42, .5, d); }
  }
  const corners = (b, q) => { for (let i = 0; i < 4; i++) { const a = i & 1 ? 1 : -1, c = i & 2 ? 1 : -1; V.line(a * b, c * b, a * (b - q), c * b); V.line(a * b, c * b, a * b, c * (b - q)); } };

  // Off-view cue. Designated/missile: a line from the aiming cross toward it with the angle to go. Others: a quiet chevron near the field edge.
  function locator(role, strong, missile, d) {
    const l = Math.hypot(cx, cy); let ux = 0, uy = 1; if (l > 1e-4) { ux = cx / l; uy = cy / l; } const off = Math.acos(clamp(cz / Math.hypot(cx, cy, cz), -1, 1)) / D;
    if (panel > .5 && !missile) return;
    if ((strong || missile) && !chase) { V.frame(0, 0, U); const len = 1 + 1.6 * off / 180, a = .9, b = a + len; col(role, missile ? (thrFor < 2 && !flash(4) ? .25 : 1.2) : 1); V.line(ux * a, uy * a, ux * b, uy * b, lw * 1.25, missile ? .55 * U : 0);
      const nx = -uy, ny = ux; V.line(ux * b, uy * b, ux * (b - .42) + nx * .24, uy * (b - .42) + ny * .24, lw * 1.25); V.line(ux * b, uy * b, ux * (b - .42) - nx * .24, uy * (b - .42) - ny * .24, lw * 1.25);
      V.num(Math.round(off / 10) * 10, ux * (b + .95), uy * (b + .7) - .24, .48, .5); return; }
    edge(ux, uy, role, strong || missile ? 1 : .6, strong || missile ? 2 : 1, d);
  }
  function edge(ux, uy, role, i, n, d) { const rx = FX * (chase ? .93 : .84), ry = FY * (chase ? .7 : .72), k = 1 / Math.hypot(ux / rx, uy / ry), x = ux * k; let y = uy * k;
    for (let i = 0; i < nBlk * 4; i += 4) if (Math.abs(x - OB[i]) < OB[i + 2] + 1.2 * U && Math.abs(y - OB[i + 1]) < OB[i + 3] + 1.4 * U) y = OB[i + 1] + (y >= OB[i + 1] ? 1 : -1) * (OB[i + 3] + 1.5 * U);
    const up = y >= (nBlk ? OB[1] : 0) ? 1 : -1; for (let i = 0; i < nEdge; i++) if (Math.abs(x - EX[i]) < 2 * U && Math.abs(y - EY[i]) < 2.1 * U) { y = EY[i] + up * 2.2 * U; i = -1; if (Math.abs(y) > FY) break; } if (nEdge < 16) { EX[nEdge] = x; EY[nEdge++] = y; } V.frame(x, y, U, ux, uy); col(role, i); for (let j = 0; j < n; j++) { V.line(-j * .42, 0, -.4 - j * .42, .42, lw * 1.25); V.line(-j * .42, 0, -.4 - j * .42, -.42, lw * 1.25); }
    V.frame(x - ux * .5 * U, y - (uy < -.75 ? -1.1 : 1.1) * U, U); range(0, -.21, .42, .5, d); }

  function drawGates() {
    if (!steerOk || panel > .5) return; rel(steer); const d = steer.distanceTo(ctx.worldCamera.position);
    if (inField()) { const x = sx, y = sy, R = ctx.game.gates.length ? F * (ctx.game.gates[steerNum - 1]?.radius || 0) / Math.max(1, d) : 0; V.frame(x, y, U); const k = smoothstep(R, 2.2 * U, 4 * U);
      if (k < 1) { col(GATE, .95 * (1 - k)); const h = .5; V.line(-h, 0, 0, h); V.line(0, h, h, 0); V.line(h, 0, 0, -h); V.line(0, -h, -h, 0); V.line(0, -.03, 0, .03, lw * 1.6); V.num(steerNum, 0, .82, .46, .5); range(0, -1.25, .42, .5, d); }
      if (k > 0 && d > 60) { col(GATE, .8 * k); V.frame(x, y, 1); const a = R * 1.06, b = a + .7 * U; V.line(a, 0, b, 0); V.line(-a, 0, -b, 0); V.line(0, a, 0, b); V.line(0, -a, 0, -b); }
    } else { const l = Math.hypot(cx, cy) || 1; edge(cx / l, cy / l, GATE, .85, 1, d); }
    if (gate2Ok) { rel(gate2); if (inField()) { V.frame(sx, sy, U); col(GATE, .4); const h = .3; V.line(-h, 0, 0, h); V.line(0, h, h, 0); V.line(h, 0, 0, -h); V.line(0, -h, -h, 0); } }
  }

  function drawSeeker() {
    const w = ctx.weapons, L = w.lock; if (L.state === 'none' || w.aim9 <= 0) return; let t = null; for (let i = 0; i < ctx.tracks.length; i++) if (ctx.tracks[i].id === L.id) t = ctx.tracks[i];
    const s = w.seekerDir; world(s.x, s.y, s.z); let ok = cz > .05, x = sx, y = sy, sz = 1; const e = lockEase * lockEase * (3 - 2 * lockEase);
    if (t && L.state === 'lock') { const dist = t.pos.distanceTo(ctx.worldCamera.position); rel(t.pos); if (cz > .02) { x += (sx - x) * e; y += (sy - y) * e; ok = true; } sz = Math.max(1, (F * 15 / dist / U * .5 + .55) / 1.35); }
    if (!ok) return; const p = 85 * ppd; if (Math.abs(x) > HX * 1.2 || Math.abs(y) > HY * 1.2 || p < 0) return;
    V.frame(x, y, U);
    if (L.state === 'seek') { const r = 1.25; col(BASE, .8); V.circle(0, 0, r, lw, .42 * U); if (L.t > .02) V.arc(0, 0, r, 90 - 360 * Math.min(1, L.t), 90, lw * 1.9); }
    else { const r = (1.95 - .1 * e) * sz; col(HOSTILE, 1); V.flag = 24; V.circle(0, 0, r, lw * 1.35); for (let i = 0; i < 4; i++) { const c = i === 0 ? 1 : i === 2 ? -1 : 0, q = i === 1 ? 1 : i === 3 ? -1 : 0; V.line(c * r, q * r, c * (r - .35), q * (r - .35), lw * 1.35); } V.flag = 0;
      if (w.inEnvelope) { if (flash(3)) { V.lw = lw * 1.35; const lo = hits(x - 1.6 * U, x + 1.6 * U, y - (r + 1.15) * U, y - (r + .2) * U), up = hits(x - 1.6 * U, x + 1.6 * U, y + (r + .3) * U, y + (r + 1.2) * U); V.text('SHOOT', 0, lo && up <= lo ? r + .4 : -r - 1.05, .72, .5); V.lw = lw; } } else { col(BASE, .7); V.text('9X', 0, -r - .85, .46, .5); } }
  }

  function drawLaunchPoint() { if (launchT <= 0) return; rel(launch); if (!inField()) return; V.frame(sx, sy, U); col(HOSTILE, launchT > 5 ? .9 : .4); V.line(-.6, -.42, .6, -.42); V.line(.6, -.42, 0, .62); V.line(0, .62, -.6, -.42); V.text('GTL', 0, -1.15, .42, .5); }

  // FPM at a screen position, upright in frame rotation c,s
  const fpm = (x, y, c, s, u) => { V.frame(x, y, u, c, s); V.circle(0, 0, .3); V.line(.3, 0, .85, 0); V.line(-.3, 0, -.85, 0); V.line(0, .3, 0, .6); };

  // ------------------------------------------------------------ COCKPIT: virtual HUD
  function virtualHud(num) {
    const a = ac, X = 7.6 + (S - 1) * 1.35, hdg = a.heading / D, k = Math.min(1.25, S); let ok;
    // velocity vector, clamped to the vHUD
    const gd = a.gammaDir; world(gd.x, gd.y, gd.z); const M = ctx.cockpitCamera.matrixWorld.elements, bx = cx * M[0] + cy * M[4] - cz * M[8], by = cx * M[1] + cy * M[5] - cz * M[9], bz = cx * M[2] + cy * M[6] - cz * M[10];
    let faz = Math.atan2(bx, -bz) / D, fel = Math.asin(clamp(by, -1, 1)) / D; const cl = Math.abs(faz) > 8 || fel < -14 || fel > 3.4 || a.tas < 30; if (a.tas < 30) faz = fel = 0; faz = clamp(faz, -8, 8); fel = clamp(fel, -14, 3.4);
    if (Math.hypot(gd.x, gd.z) > .03) ladderH = Math.atan2(gd.x, -gd.z);
    // waterline
    if (acFrame(0, 0, ppd * k)) { col(BASE, .95); V.line(-.6, 0, -.3, 0); V.line(-.3, 0, -.15, -.32); V.line(-.15, -.32, 0, 0); V.line(0, 0, .15, -.32); V.line(.15, -.32, .3, 0); V.line(.3, 0, .6, 0); }
    // pitch ladder + horizon, true to the world. Everything flagged here is cut away under the data blocks.
    V.flag = 8; const sh = Math.sin(ladderH), ch = Math.cos(ladderH);
    for (let e = -90; e <= 90; e += 5) {
      const ce = Math.cos(e * D), se = Math.sin(e * D), dx = ce * sh, dy = se, dz = -ce * ch; world(dx, dy, dz); if (cz < .3) continue;
      const X_ = cx * M[0] + cy * M[4] - cz * M[8], Y_ = cx * M[1] + cy * M[5] - cz * M[9], Z_ = cx * M[2] + cy * M[6] - cz * M[10], bel = Math.asin(clamp(Y_, -1, 1)) / D, baz = Math.atan2(X_, -Z_) / D;
      if (e === 0) { if (bel > 6 || bel < -17 || Math.abs(baz) > 14) continue; const t1 = Math.tan(1.05 * D), t2 = Math.tan(10.15 * D); col(BASE, 1); for (let s = -1; s < 2; s += 2) { world(dx + ch * s * t1, 0, dz + sh * s * t1); keep(); world(dx + ch * s * t2, 0, dz + sh * s * t2); seg3(lw * 1.35); } continue; }
      const f = Math.min(clamp(4.6 - bel, 0, 1), clamp(bel + 13.2, 0, 1), clamp(9 - Math.abs(baz), 0, 1)); if (f <= 0) continue; col(BASE, .82 * f);
      if (Math.abs(e) === 90) { V.frame(sx, sy, U); V.circle(0, 0, .5); if (e < 0) { V.line(-.5, 0, .5, 0); V.line(0, -.5, 0, .5); } continue; }
      const t1 = Math.tan(1.05 * D), t2 = Math.tan(2.9 * D), tk = .4 * D * (e > 0 ? -1 : 1), uy = ce, ux = -se * sh, uz = se * ch;
      for (let s = -1; s < 2; s += 2) {
        world(dx + ch * s * t1, dy, dz + sh * s * t1); keep(); const x0 = sx, y0 = sy; world(dx + ch * s * t2, dy, dz + sh * s * t2); const x1 = sx, y1 = sy, len = Math.hypot(x1 - x0, y1 - y0);
        if (e > 0) seg3(lw); else { V.frame(0, 0); for (let i = 0; i < 3; i++) { const p = i * .375, q = p + .25; V.line(x0 + (x1 - x0) * p, y0 + (y1 - y0) * p, x0 + (x1 - x0) * q, y0 + (y1 - y0) * q); } }
        const tt = e > 0 ? t2 : t1; world(dx + ch * s * tt, dy, dz + sh * s * tt); keep(); world(dx + ch * s * tt + ux * tk, dy + uy * tk, dz + sh * s * tt + uz * tk); seg3(lw);
        if (s < 0) { const c = (x0 - x1) / len, n = (y0 - y1) / len, u = ppd * Math.min(1.45, S); V.frame(x1, y1, u, c, n); if (e > 0) V.num(e, .02, -.78, .42, 0); else V.num(e, -.3, -.21, .42, 1); }
      }
    }
    V.flag = 0;
    // flight path marker with energy caret
    if (acFrame(faz, fel, ppd)) { const x = V.ox, y = V.oy, c = V.c, s = V.si; if (!cl || flash(3)) { col(BASE, 1.05); fpm(x, y, c, s, ppd * k); if (cl && a.tas >= 30) { V.line(-.22, -.22, .22, .22); V.line(-.22, .22, .22, -.22); } }
      V.frame(x, y, ppd * k, c, s); const dy = clamp(vdot / 9.81 * 57.3 * .35, -2.5, 2.5); col(BASE, .9); V.line(-1.5, dy + .2, -1.2, dy); V.line(-1.2, dy, -1.5, dy - .2);
      if (gcas > 0) chevrons(x, y, c, s); }
    const save = alpha; alpha *= num; if (alpha > .01) {
      // heading tape 5:1
      if (acFrame(0, 4.5, ppd)) { const z = Math.min(1.5, S), W = 4 * (1 + (z - 1) * .35), per = .2 * (1 + (z - 1) * .35); col(BASE, .85);
        for (let h = Math.ceil((hdg - W / per) / 5) * 5; h * per <= hdg * per + W; h += 5) { const x = (h - hdg) * per, mj = h % 10 === 0, f = clamp((W - Math.abs(x)) * 2, 0, 1); if (f <= 0) continue; col(BASE, .85 * f); V.line(x, 0, x, mj ? .34 * z : .18 * z); if (mj && Math.abs(x) > 1.12 * z) V.num((((h + 720) % 360) / 10) | 0, x, .52 * z, .42 * z, .5, 0, 2); }
        col(BASE, 1); V.line(0, -.1, -.17 * z, -.36 * z); V.line(0, -.1, .17 * z, -.36 * z); if (steerOk) { const x = clamp(wrap(steerBrg - hdg) * per, -W, W); V.line(x, -.08, x, -.5 * z, lw * 1.9); }
        acFrame(0, 4.5, ppd * z); col(BASE, 1); V.rect(-.86, .42, 1.72, .92); V.num(Math.round(hdg) % 360, 0, .6, .56, .5, 0, 3); }
      const u = ppd * S;
      if (acFrame(-X, -4, u)) { col(BASE, 1); V.rect(-1.25, -.56, 2.5, 1.12); V.num(a.ias * KT, 1.02, -.32, .64, 1); let y = -1.42; const p = .72, T = .46, row = (t, v, d) => { V.text(t, -1.22, y, T * .92, 0); V.num(v, 1.2, y, T, 1, d); y -= p; }; col(BASE, .86);
        row('GS', Math.hypot(a.vel.x, a.vel.z) * KT, 0); row('M', a.mach, 2); row('G', a.g, 1); if (!run) row('α', a.aoa / D, 1); }
      if (acFrame(X, -4, u)) { const alt = Math.max(0, Math.round(a.altMSL * FT / 10) * 10); col(BASE, 1); V.rect(-1.25, -.56, 2.5, 1.12); const th = (alt / 1000) | 0; V.num(alt % 1000, 1.05, -.32, .5, 1, 0, th ? 3 : 1); if (th) V.num(th, -.34, -.32, .64, 1); let y = -1.42; col(BASE, .86);
        V.num(Math.abs(Math.round(a.vs * FT * 60 / 50) * 50), 1.2, y, .46, 1); const vy = Math.abs(a.vs) > .5 ? Math.sign(a.vs) : 0; if (vy) V.text(vy > 0 ? '^' : '~', -1.22, y, .46, 0); y -= .72; const agl = run ? run.agl() : a.altAGL; if (agl * FT < 5000) { V.text('R', -1.22, y, .42, 0); V.num(Math.max(0, Math.round(agl * FT / 10) * 10), 1.2, y, .46, 1); } y -= 2.16;
        if (steerOk && !run) { V.text('WP', -1.22, y, .42, 0); V.num(steerNum, 1.2, y, .46, 1); y -= .72; V.num(steerBrg, -1.22, y, .46, 0, 0, 3); range(1.2, y, .46, 1, steerDist); y -= .72; const t = Math.min(5999, steerDist / Math.max(40, a.tas)); V.num((t % 60) | 0, 1.2, y, .46, 1, 0, 2); V.text(':', .42, y, .46, .5); V.num((t / 60) | 0, .3, y, .46, 1, 0, 2); } }
      // stores, under the airspeed column
      if (!run && acFrame(-X, -4, u)) { stores(-1.22, 1.2, -5.02, .72); }
      // bank scale
      if (acFrame(0, -12, ppd * Math.min(1.25, S))) { col(BASE, .8); for (let i = -3; i <= 3; i++) { const b = i * 10 * D, s = Math.sin(b), c = -Math.cos(b), l = i === 0 ? .55 : i % 3 === 0 ? .5 : .28; V.line(4.4 * s, 4.4 * c, (4.4 + l) * s, (4.4 + l) * c); }
        const r = a.roll / D, over = Math.abs(r) > 33; if (!over || flash(3)) { const b = clamp(r, -33, 33) * D, s = Math.sin(b), c = -Math.cos(b), R = 4.3, q = 3.8, px = -c * .26, py = s * .26; col(BASE, 1); V.line(R * s, R * c, q * s + px, q * c + py); V.line(R * s, R * c, q * s - px, q * c - py); V.line(q * s + px, q * c + py, q * s - px, q * c - py); const sl = clamp(a.beta / D * .5, -1.2, 1.2); V.line(q * s + px + sl * -c, (q - .2) * c + py + sl * s, q * s - px + sl * -c, (q - .2) * c - py + sl * s, lw * 1.6); } }
    } alpha = save;
  }
  function stores(x0, x1, y, p) { const w = ctx.weapons; col(BASE, w.aim9 > 0 ? .86 : .45); V.text('9X', x0, y, .42, 0); V.num(w.aim9, x1, y, .46, 1); y -= p; col(BASE, .86); V.text('GUN', x0, y, .42, 0); V.num(w.gun ?? 181, x1, y, .46, 1); y -= p; if (w.flares > 9 || flash(2)) { V.text('FLR', x0, y, .42, 0); V.num(w.flares, x1, y, .46, 1); } }
  function blank() { // rectangles in which the ladder and horizon are suppressed (px, centred), aligned with the jet
    const b = V.u.uBlank.value, X = 7.6 + (S - 1) * 1.35, z = Math.min(1.5, S), u = ppd * S; const set = (i, az, el, ox, oy, hx, hy, s) => { if (acFrame(az, el, s)) b[i].set(V.px(ox, oy), V.py(ox, oy), hx * s, hy * s); else b[i].set(0, 0, -1e4, -1e4); };
    set(0, -X, -4, 0, -2.75, 1.45, 3.45, u); set(1, X, -4, 0, -2.75, 1.45, 3.45, u); set(2, 0, 4.5, 0, .5 * z, 5, 1.15 * z, ppd); set(3, 0, -12, 0, -4.3, 3, .95, ppd * Math.min(1.25, S)); if (acFrame(0, 0, 1)) V.u.uBlankRot.value.set(V.c, V.si); }
  function headBlank() { // same, for the off-boresight set: speed, altitude, stores, steering
    const b = V.u.uBlank.value, w = Math.min(1, (HX / ppd - 1) / 17), xl = F * Math.tan(-10.8 * w * D), xr = F * Math.tan(11.2 * w * D), y0 = F * Math.tan(-3 * D), y1 = F * Math.tan(-9.2 * D), h = 1.35 * U;
    b[0].set(xl, y0 - .4 * U, 1.3 * U, U); b[1].set(xr + .1 * U, y0 - .4 * U, h, U); b[2].set(xl - .25 * U, y1 - .5 * U, h, 1.25 * U); if (steerOk) b[3].set(xr + .1 * U, y1 - .15 * U, h, .9 * U); else b[3].set(0, 0, -1e4, -1e4); V.u.uBlankRot.value.set(1, 0); }
  function chevrons(x, y, c, s) { const sep = .95 + 5.5 * smoothstep(los, 1.6, 8.5), h = 1.3, hot = los < 3.5; if (hot && !flash(4)) return; col(CAUTION, 1.15 * gcas); V.frame(x, y, chase ? U : ppd * Math.min(1.4, S), c, s); const w = lw * 1.7; for (let i = -1; i < 2; i += 2) { V.line(i * sep, 0, i * (sep + .75), h, w); V.line(i * sep, 0, i * (sep + .75), -h, w); } }

  // ------------------------------------------------------------ COCKPIT: off-boresight set
  function offAxis(e) {
    const save = alpha; alpha *= e; const up = ctx.worldCamera.matrixWorld.elements, lx = -up[8], ly = -up[9], lz = -up[10], el = Math.asin(clamp(ly, -1, 1)) / D, hd = Math.hypot(lx, lz) > .02 ? (Math.atan2(lx, -lz) / D + 360) % 360 : ac.heading / D;
    const z = Math.min(1.5, S), per = .2 * (1 + (z - 1) * .35), W = 2.5 * (1 + (z - 1) * .5), wide = Math.min(1, (HX / ppd - 1) / 17);
    headFrame(0, 3.6, ppd); for (let h = Math.ceil((hd - W / per) / 5) * 5; (h - hd) * per <= W; h += 5) { const x = (h - hd) * per, mj = h % 10 === 0, f = clamp((W - Math.abs(x)) * 2, 0, 1); if (f <= 0) continue; col(BASE, .85 * f); V.line(x, 0, x, mj ? .3 * z : .16 * z); if (mj) V.num((((h + 720) % 360) / 10) | 0, x, .48 * z, .45 * z, .5, 0, 2); }
    col(BASE, 1); V.line(0, -.12, -.18 * z, -.4 * z); V.line(0, -.12, .18 * z, -.4 * z); col(BASE, .85); V.num(Math.round(el), 0, 1.35 * z, .45 * z, .5, 0, 1, true);
    headFrame(-10.8 * wide, -3); col(BASE, 1); V.num(ac.ias * KT, .9, -.32, .66, 1); col(BASE, .7); V.text('M', -.9, -1.12, .38, 0); V.num(ac.mach, .9, -1.12, .42, 1, 2);
    headFrame(11.2 * wide, -3); col(BASE, 1); const alt = Math.max(0, Math.round(ac.altMSL * FT / 10) * 10), th = (alt / 1000) | 0; V.num(alt % 1000, 1.2, -.32, .5, 1, 0, th ? 3 : 1); if (th) V.num(th, -.2, -.32, .66, 1); if (ac.altAGL * FT < 5000) { col(BASE, .7); V.text('R', -1, -1.12, .38, 0); V.num(Math.max(0, Math.round(ac.altAGL * FT / 10) * 10), 1.2, -1.12, .42, 1); }
    if (!run) { headFrame(-10.8 * wide, -9.2); stores(-1.4, .9, 0, .7); }
    if (steerOk && !run) { headFrame(11.2 * wide, -9.2); col(BASE, .86); V.text('WP', -1, 0, .42, 0); V.num(steerNum, 1.2, 0, .46, 1); V.num(steerBrg, -1, -.7, .46, 0, 0, 3); range(1.2, -.7, .46, 1, steerDist); }
    // attitude: the real horizon when it is in view, else an orange-peel arc (longer = nose lower)
    const nx = up[1], ny = up[5], nz = up[9], n2 = nx * nx + ny * ny, px = n2 > 1e-6 ? nx * nz / n2 * F : 1e9, py = n2 > 1e-6 ? ny * nz / n2 * F : 1e9;
    if (Math.abs(px) < FX * .92 && Math.abs(py) < FY * .92) { const n = Math.sqrt(n2), tx = ny / n, ty = -nx / n, l = 13 * ppd; col(BASE, .5); V.frame(0, 0); V.u.uBlank.value[7].set(0, (F * Math.tan(3.6 * D)) + .75 * z * ppd, (W + .4) * ppd, 1.3 * z * ppd); V.flag = 8; V.line(px - tx * l, py - ty * l, px + tx * l, py + ty * l, lw, 2 * ppd); V.flag = 0; }
    else { const A = clamp(180 - 2 * ac.pitch / D, 20, 340) / 2, mid = -90 + ac.roll / D; V.frame(0, 0, ppd * z); col(BASE, .6); V.arc(0, 0, 1.8, mid - A, mid + A); const q = mid * D; V.line(1.8 * Math.cos(q), 1.8 * Math.sin(q), 2.1 * Math.cos(q), 2.1 * Math.sin(q)); }
    alpha = save;
  }

  // ------------------------------------------------------------ warnings (both views)
  function warnings(u, y0) {
    const pull = los < 3.5 && gcas > .5; let y = y0; if (!chase && hud > .5 && (real || headSet < .5)) { body(0, 5); if (cz > .1 && Math.abs(sx) < 9 * u && y + .9 * u > sy - u && y - 1.4 * u < sy + 1.3 * u) y = Math.min(sy + 2.6 * u, HY - 1.2 * u); } // never on the heading tape
    if (threat) { const right = thrDir, q = ac.quat; tmp.copy(right).applyQuaternion(qi.copy(q).invert()); const az = Math.atan2(tmp.x, -tmp.z) / D, el = Math.asin(clamp(tmp.y, -1, 1)) / D, clk = Math.round((az + 360) % 360 / 30) % 12 || 12, on = thrFor > 2 || flash(4), turnR = Math.abs(az) > 90 ? az > 0 : az < 0;
      V.frame(0, y, u); V.lw = lw * 1.5; if (on) { col(HOSTILE, 1.2); const s = .8, w = V.width('MISSILE', s), wn = V.width(clk > 9 ? '10' : '0', s), wh = el > 10 ? V.width('HIGH', s) : el < -10 ? V.width('LOW', s) : 0, wo = chase && !wh ? V.width("O'CLOCK", s) : 0, tot = w + .7 + wn + (wh ? .55 + wh : wo ? .4 + wo : 0), x = -tot / 2; V.text('MISSILE', x, 0, s, 0); V.num(clk, x + w + .7, 0, s, 0); if (wo) V.text("O'CLOCK", x + w + .7 + wn + .4, 0, s, 0); if (wh) V.text(el > 10 ? 'HIGH' : 'LOW', x + w + .7 + wn + .55, 0, s, 0); }
      const cue = ac.g < 4 || thrT > 3; if (cue) { col(HOSTILE, 1); const s = turnR ? 1 : -1, wb = V.width('BREAK', .62); V.text('BREAK', 0, -1.15, .62, .5); const ph = (ctx.time * 3) % 3; for (let i = 0; i < 3; i++) { const x = s * (wb / 2 + .55 + i * .5); col(HOSTILE, ((ph | 0) === i) ? 1.2 : .45); V.line(x, -.5, x + s * .32, -.84, lw * 1.5); V.line(x + s * .32, -.84, x, -1.18, lw * 1.5); } }
      V.lw = lw; }
    if (pull) { if (flash(4)) { V.frame(0, 0, u); col(chase ? HOSTILE : BASE, 1.2); V.lw = lw * 1.6; const a = 1.3; V.flag = 8; for (let i = 0; i < 4; i++) { const c = i & 1 ? 1 : -1, q = i & 2 ? 1 : -1, b = q > 0 ? 2.2 : 2.9; V.line(c * a, q * a * .8, c * b, q * b * .8, lw * 1.8); } V.flag = 0; V.u.uBlank.value[6].set(0, -4.7 * u, 3.1 * u, .8 * u); V.text('PULL UP', 0, -5.2, 1.0, .5); V.lw = lw; } }
    else if (!threat && bingo && flash(1)) { V.frame(0, y, u); col(CAUTION, 1); V.text('BINGO', 0, 0, .66, .5); }
  }
  const qi = new THREE.Quaternion();

  function dasNote() {
    const a = Math.max(clamp(annT, 0, 1), dasA * .62 * (1 - panel)); if (a <= .02) return; headFrame(0, -8.6); col(BASE, a); const on = hmd.das !== 'off', s = .46, t = hmd.das === 'full' ? 'DAS FULL' : on ? 'DAS AUTO' : 'DAS OFF', w = V.width(t, s), p = hmd.polarity === 'black' ? 'BHOT' : 'WHOT', wp = on ? V.width(p, s) + .7 : 0, x = -(w + wp) / 2; V.text(t, x, 0, s, 0); if (on) V.text(p, x + w + .7, 0, s, 0); if (hmd.nightCam) V.text('NVC', 0, -.75, s, .5);
  }

  // ------------------------------------------------------------ CHASE HUD
  const chaseU = () => clamp(Math.min(ctx.cssSize.x / 900, ctx.cssSize.y / 620), .74, 1.3) * K, chaseX = u => Math.min(HX - 18 * K - 78 * u, 300 * u, HX * .56), chaseY = u => (ctx.input.device === 'touch' || ctx.cssSize.x < 700 ? 34 : 6) * u;
  function chaseHud() {
    const W = ctx.cssSize.x, H = ctx.cssSize.y, u = chaseU(), m_ = 18 * K, touch = ctx.input.device === 'touch' || W < 700, hdg = ac.heading / D;
    const xi = chaseX(u), yc = chaseY(u), bar = 46;
    // --- left: speed, with a throttle gauge as the spine
    V.frame(-xi, yc, u); col(BASE, 1); V.lw = lw * 1.25; V.num(ac.ias * KT, -14, -11, 22, 1); V.lw = lw; col(BASE, .62); V.text('KT', -14, 21, 8.5, 1); col(BASE, .8); V.text('M', -62, -30, 9, 0); V.num(ac.mach, -14, -30, 9.5, 1, 2); V.text('G', -62, -46, 9, 0); const hiG = ac.g > 7; if (hiG) col(CAUTION, 1); V.num(ac.g, -14, -46, 9.5, 1, 1);
    const mil = bar * 2 * .74, y0 = -bar, th = clamp(ac.throttle, 0, 1), ab = ac.afterburner; col(BASE, .28); V.line(0, y0, 0, y0 + mil); V.line(0, y0 + mil + 6, 0, bar); const f0 = Math.min(1, ab > .02 ? 1 : th); if (f0 > .02) { col(BASE, 1); V.line(0, y0, 0, y0 + mil * f0, lw * 2.4); } if (ab > .02) { col(CAUTION, 1); V.line(0, y0 + mil + 6, 0, y0 + mil + 6 + (bar * 2 - mil - 6) * ab, lw * 2.4); if (!(run && ac.brake > .3)) V.text('AB', 8, bar - 9, 8.5, 0); } // a race writes BRAKE there
    // --- right: altitude, with vertical speed riding on the spine
    V.frame(xi, yc, u); const alt = Math.max(0, Math.round(ac.altMSL * FT / 10) * 10); col(BASE, 1); V.lw = lw * 1.25; V.num(alt, 14, -11, 22, 0); V.lw = lw; col(BASE, .62); V.text('FT', 14, 21, 8.5, 0); col(BASE, .8); const agl = run ? run.agl() : ac.altAGL; const vs = Math.round(ac.vs * FT * 60 / 100) * 100; V.text('VS', 14, -30, 9, 0); V.num(vs, 78, -30, 9.5, 1, 0, 1, true); if (agl * FT < 5000) { V.text('RA', 14, -46, 9, 0); if (agl < 150 && !run) col(CAUTION, 1); V.num(Math.max(0, Math.round(agl * FT / 10) * 10), 78, -46, 9.5, 1); } // a race is flown low on purpose
    col(BASE, .28); V.line(0, -bar, 0, bar); V.line(-3, 0, 3, 0); const vy = clamp(ac.vs / 150, -1, 1) * bar; col(BASE, 1); V.line(0, 0, 0, vy, lw * 2.4); V.line(-3, vy, -9, vy + 4); V.line(-3, vy, -9, vy - 4);
    // --- heading strip
    const hw = Math.min(118, (HX - m_) / u), per = 1.9, ty = HY - (run ? run.tapeTop : H < 520 ? 40 : 62) * K; V.frame(0, ty, u); for (let h = Math.ceil((hdg - hw / per) / 5) * 5; (h - hdg) * per <= hw; h += 5) { const x = (h - hdg) * per, f = Math.pow(1 - Math.abs(x) / hw, .7), n = (h + 720) % 360, mj = n % 15 === 0; col(BASE, .8 * f); V.line(x, 0, x, mj ? 7 : 3.5); if (n % 45 === 0) { col(BASE, f); V.text(CARD[n / 45], x, 12, 10, .5); } else if (n % 15 === 0 && n % 10 === 0) { col(BASE, .6 * f); V.num(n / 10, x, 12.5, 8, .5, 0, 2); } }
    col(BASE, 1); V.line(0, -3, -4, -9); V.line(0, -3, 4, -9); V.lw = lw * 1.15; V.num(Math.round(hdg) % 360, 0, -25, 12, .5, 0, 3); V.lw = lw; if (steerOk) { const x = clamp(wrap(steerBrg - hdg) * per, -hw, hw); col(GATE, 1); V.line(x, -2, x - 3.5, -5.5); V.line(x - 3.5, -5.5, x, -9); V.line(x, -9, x + 3.5, -5.5); V.line(x + 3.5, -5.5, x, -2); }
    // --- stores: missile pips and flares
    if (!ctx.input.touch && !run) { // the touch buttons already carry both counts
    const w = ctx.weapons, sy_ = -HY + (touch ? 150 : 46) * K; V.frame(0, sy_, u); col(BASE, .62); V.text('9X', -58, 0, 9, 1); for (let i = 0; i < 4; i++) { const x = -48 + i * 9; col(BASE, i < w.aim9 ? 1 : .22); V.line(x, 0, x, 9.5, lw * (i < w.aim9 ? 2.6 : 1.2)); } col(BASE, .62); V.text('FLR', 12, 0, 9, 0); if (w.flares < 10) col(CAUTION, 1); else col(BASE, 1); V.num(w.flares, 41, 0, 9.5, 0); }
    // velocity vector
    const g = ac.gammaDir, p = run && run.path(); if (p) rel(p); else world(g.x, g.y, g.z); if (cz > .1 && Math.abs(sx) < HX * .9 && Math.abs(sy) < HY * .85) { const x = sx, y = sy, r = Math.atan2(ctx.worldCamera.matrixWorld.elements[1], ctx.worldCamera.matrixWorld.elements[5]); col(BASE, .85); fpm(x, y, Math.cos(-r), Math.sin(-r) * -1, 15 * u); if (gcas > 0) chevrons(x, y, 1, 0); }
    // threat ring round the jet: plan view, up = where the camera looks
    if (threatA > .01) { const sv = alpha; alpha *= threatA; rel(ac.pos); const x = cz > .1 ? clamp(sx, -HX * .3, HX * .3) : 0, y = cz > .1 ? clamp(sy, -HY * .3, HY * .3) : 0, r = Math.min(132 * u, HX * .62); V.frame(x, y, 1); col(HOSTILE, .32); V.flag = 8; V.circle(0, 0, r); V.flag = 0; const e = ctx.worldCamera.matrixWorld.elements, fx = -e[8], fz = -e[10], a = Math.atan2(thrDir.x * fz * -1 + thrDir.z * fx, thrDir.x * fx + thrDir.z * fz) / D, aa = 90 - a, p = flash(thrT < 3 ? 7 : 4) ? 1.2 : .6; col(HOSTILE, p); V.arc(0, 0, r, aa - 14, aa + 14, lw * 3); V.frame(x, y, u, Math.cos(aa * D), Math.sin(aa * D)); const R = r / u + 8; V.line(R, 6, R + 9, 0, lw * 1.8); V.line(R + 9, 0, R, -6, lw * 1.8); alpha = sv; }
  }
  const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  // what the race layer draws with: this painter, these colours, the original's range, edge arrow and layout
  const api = run && { V, BASE, HOSTILE, CAUTION, GATE, col, range, edge, chaseU, chaseX, chaseY, x: 0, y: 0, z: 0, F: 1, lw: 1.5, K: 1, HX: 1, HY: 1, U: 1,
    // world point -> api.x, api.y (target px from the centre, y up) and api.z (depth, m); false if not in front
    project(p) { rel(p); api.x = sx; api.y = sy; api.z = cz; api.cx = cx; api.cy = cy; return cz > 1; }, cx: 0, cy: 0 };

  // ------------------------------------------------------------ frame
  function build() {
    const cam = chase ? ctx.worldCamera : ctx.cockpitCamera; V.begin(); HX = ctx.size.x / 2; HY = ctx.size.y / 2; F = cam.projectionMatrix.elements[5] * HY; ppd = F * D; K = ctx.size.y / ctx.cssSize.y;
    const n = ctx.U.uNight.value; I = THREE.MathUtils.lerp(.92, .4, n); key = hmd.reveal > .01 && !chase ? THREE.MathUtils.lerp(DAYKEY, .8, hmd.reveal) : chase ? 1 : DAYKEY; alpha = 1; nLabels = nEdge = 0;
    real = !chase && hmd.field === 'real'; V.lw = lw = Math.max(F * .001, 1.5, .92 * K);
    S = clamp(Math.max(10.5, ctx.cssSize.y * .0094) / (.48 * ppd / K), 1, 1.9); U = chase ? 21 * K * clamp(Math.min(ctx.cssSize.x / 900, ctx.cssSize.y / 620), .8, 1.3) : ppd * S;
    FX = real ? F * Math.tan(20 * D) : HX; FY = real ? F * Math.tan(15 * D) : HY; const u = V.u; u.uHalf.value.set(HX, HY); u.uClip.value.set(real ? FX : 1e5, real ? FY : 1e5, real ? 3 * ppd : 1, real ? .7 * ppd : 1); if (real) { FX -= .8 * U; FY -= .8 * U; } else { FX -= 1.1 * U; FY -= 1.1 * U; }
    u.uGlow.value.set(.09, 1.5 + F * .0009);
    // authentic micro-jitter: helmet tracker noise plus buffet, 8-20 Hz, off with motion = 0
    const t = ctx.time * 6.283, j = ppd * ctx.settings.motion * (.005 + .1 * ac.buffet); u.uShift.value.set((Math.sin(t * 9.1) + Math.sin(t * 13.7 + 1.3) * .7 + Math.sin(t * 19.3 + 4.1) * .5) * j * .5, (Math.sin(t * 8.3 + 2.1) + Math.sin(t * 14.9 + .4) * .7 + Math.sin(t * 17.7 + 5.2) * .5) * j * .5);
    if (ctx.game.state === 'crashed' || ac.crashed) return; // no jet, no symbols; ui.js writes what happened
    if (!chase) { body(0, 0); if (cz > .3) blank(); else for (let i = 0; i < 4; i++) V.u.uBlank.value[i].set(0, 0, -1e4, -1e4); }
    nOb = 0; if (chase) { const q = chaseU(), xi = chaseX(q), yc = chaseY(q); ob(-xi - 40 * q, yc, 48 * q, 56 * q); ob(xi + 40 * q, yc, 48 * q, 56 * q); for (let i = 0; i < 2; i++) V.u.uBlank.value[i].set(OB[i * 4], OB[i * 4 + 1], OB[i * 4 + 2], OB[i * 4 + 3]); V.u.uBlankRot.value.set(1, 0); for (let i = 2; i < 4; i++) V.u.uBlank.value[i].set(0, 0, -1e4, -1e4); }
    else { if (!real && headSet > .5) headBlank(); if (headSet > .5 || hud > .5) for (let i = 0; i < 4; i++) { const b = V.u.uBlank.value[i]; if (b.z > 0) ob(b.x, b.y, b.z, b.w); } } nBlk = nOb;
    world(ac.gammaDir.x, ac.gammaDir.y, ac.gammaDir.z); if (cz > .1) ob(sx, sy, 1.1 * U, .9 * U); if (!chase && hud > .5) { body(0, -2.5); if (cz > .1) ob(sx, sy, 2.8 * ppd, 6.5 * ppd); }
    for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (!t.alive || t.id === hmd.designated) continue; rel(t.pos); if (inField()) ob(sx, sy, .8 * U, .8 * U); } if (steerOk) { rel(steer); if (inField()) ob(sx, sy, .9 * U, 1.3 * U); }
    V.u.uBlank.value[4].set(0, 0, -1e4, -1e4); V.u.uBlank.value[5].set(0, 0, -1e4, -1e4); V.u.uBlank.value[6].set(0, 0, -1e4, -1e4); V.u.uBlank.value[7].set(0, 0, -1e4, -1e4);
    if (run && chase) { chaseHud(); api.inside = false; api.F = F; api.lw = lw; api.K = K; api.HX = HX; api.HY = HY; api.U = U; run.paint(api); return; }
    V.flag = 16; if (!run) { drawLaunchPoint(); drawGates(); } for (let i = 0; i < ctx.tracks.length; i++) if (ctx.tracks[i].alive) { V.flag = ctx.tracks[i].id === hmd.designated || ctx.tracks[i].kind === 'missile' ? 0 : 16; drawTrack(ctx.tracks[i]); } V.flag = 0;
    if (!run) drawSeeker();
    if (chase) { chaseHud(); warnings(24 * K * clamp(Math.min(ctx.cssSize.x / 900, ctx.cssSize.y / 620), .7, 1.2), HY - (ctx.cssSize.y < 520 ? 104 : 138) * K); return; }
    if (hud > .01) { alpha = hud; virtualHud(real ? 1 : 1 - headSet); alpha = 1; }
    if (headSet > .01 && panel < .99) offAxis(headSet * (1 - panel));
    // aiming cross
    body(0, 0); const near = smoothstep(cz > 0 ? Math.hypot(sx, sy) : 1e4, 1 * ppd, 2.6 * ppd); if (near > 0) { V.frame(0, 0, ppd * Math.min(1.3, S)); col(BASE, .85 * near * (1 - panel)); V.line(-.3, 0, -.08, 0); V.line(.3, 0, .08, 0); V.line(0, .3, 0, .08); V.line(0, -.3, 0, -.08); }
    if (run) { // the race layer over the helmet's own set; the place and the calls ride under the speed block
      const X = 7.6 + (S - 1) * 1.35, on = hud > .5 && acFrame(-X, -4, U); api.inside = true; api.blockX = on ? V.ox : NaN; api.blockY = on ? V.oy : 0; V.frame(0, 0);
      api.F = F; api.lw = lw; api.K = K; api.HX = HX; api.HY = HY; api.U = U; dasNote(); run.paint(api); return;
    }
    dasNote(); warnings(U, Math.min(HY * .7, F * Math.tan((real ? 9.5 : 10.5) * D)));
  }

  return {
    vec: V,
    update(dt) {
      gather(dt); const L = ctx.weapons.lock, locked = L.state === 'lock'; if (L.id !== lastLock) { lastLock = L.id; lockEase = 0; } lockEase = clamp(lockEase + (locked ? dt / .15 : -dt / .1), 0, 1);
      if (dt > 0 && !ctx.paused) { const a = (ac.tas - lastTas) / dt; lastTas = ac.tas; if (Math.abs(a) < 60) vdot += (a - vdot) * Math.min(1, dt * 3); }
      const c = ctx.cockpitCamera.matrixWorld.elements, off = Math.acos(clamp(c[10], -1, 1)) / D, want = off > 19 ? 1 : off < 15 ? 0 : headSet > .5 ? 1 : 0; headSet = clamp(headSet + (want ? 1 : -1) * dt / .07, 0, 1);
      { const az = -head.yaw / D, el = head.pitch / D, on = Math.abs(az) < 24 && el < -18 && el > -40; panel = clamp(panel + (on ? 1 : -1) * dt / .15, 0, 1); } // inside the cockpit the set blanks so the panel stays readable
      hud = hmd.field === 'real' ? 1 : 1 - smoothstep(off, 32, 40);
      if (hmd.das !== lastDas || hmd.polarity !== lastPol || hmd.nightCam !== lastNv) { if (lastDas) annT = 3; lastDas = hmd.das; lastPol = hmd.polarity; lastNv = hmd.nightCam; } annT = Math.max(0, annT - dt); dasA += ((hmd.reveal > .3 ? 1 : 0) - dasA) * Math.min(1, dt * 6);
      threatA = clamp(threatA + (threat ? 1 : -1) * dt * 5, 0, 1); chase = ctx.view === 'chase';
    },
    render(rt) { chase = ctx.view === 'chase'; build(); V.upload(); const r = ctx.renderer, a = r.autoClear; r.autoClear = false; r.setRenderTarget(rt); r.render(V.scene, V.cam); r.autoClear = a; },
    resize() {},
  };
}
