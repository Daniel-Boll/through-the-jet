// Rivals on their own, no browser: node tests/run_rivals.mjs   (from the folder that holds src/)
// Laps finish spread over about 46..56 s, nobody leaves the corridor, same seed gives the same race, they keep apart and overtake,
// reset() restores the grid, and all of it again on a second course with 200 m of climbing, tighter turns and another segment order.
import fs from 'fs';
import * as THREE from 'three';
import { createCourse } from '../src/run/course.js';
import { createRivals } from '../src/run/rivals.js';
const collide = fs.existsSync(new URL('../src/run/collide.js', import.meta.url)) ? (await import('../src/run/collide.js')).createCollider : null;

let failed = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); if (!ok) failed++; };
const make = () => new THREE.Group();

// a second course built to the same contract: hilly, twisty, segments in another order
function variedCourse(R = 2900, hills = 1) {
  const DS = 4, M = 12000, HARM = [[2, .09, 2.2], [4, .085, .7], [7, .026, 4.1]];
  const X = [], Z = [], S = [0];
  for (let i = 0; i <= M; i++) { const t = i / M * Math.PI * 2; let r = 1; for (const [k, a, p] of HARM) r += a * Math.cos(k * t + p); X.push(R * r * Math.sin(t)); Z.push(-R * r * Math.cos(t)); if (i) S.push(S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1])); }
  const n = Math.round(S[M] / DS), length = n * DS, scale = length / S[M];
  const samples = { pos: new Float32Array(n * 3), tan: new Float32Array(n * 3), right: new Float32Array(n * 3), halfW: new Float32Array(n), floor: new Float32Array(n), ceil: new Float32Array(n), kind: new Uint8Array(n) };
  const { pos, tan, right, halfW, floor, ceil, kind } = samples;
  for (let i = 0, j = 0; i < n; i++) { const s = i * DS / scale; while (S[j + 1] < s) j++; const f = (s - S[j]) / (S[j + 1] - S[j]), u = i / n * Math.PI * 2; pos.set([(X[j] + (X[j + 1] - X[j]) * f) * scale, 500 + hills * (130 * Math.sin(u * 2) + 70 * Math.sin(u * 5 + 1)), (Z[j] + (Z[j + 1] - Z[j]) * f) * scale], i * 3); }
  for (let i = 0; i < n; i++) { const a = ((i + n - 1) % n) * 3, b = ((i + 1) % n) * 3, tx = pos[b] - pos[a], ty = pos[b + 1] - pos[a + 1], tz = pos[b + 2] - pos[a + 2], l = Math.hypot(tx, ty, tz), h = Math.hypot(tx, tz); tan.set([tx / l, ty / l, tz / l], i * 3); right.set([-tz / h, 0, tx / h], i * 3); }
  const HALF = [130, 90, 150, 30, 17], CEIL = [380, 260, 380, 75, 30], PLAN = [[0, 0, .07], [3, .07, .2], [0, .2, .3], [4, .3, .39], [2, .39, .5], [1, .5, .68], [3, .68, .8], [1, .8, .9], [0, .9, 1.01]];
  const segments = PLAN.map(([k, a, b]) => ({ kind: k, s0: a * length, s1: Math.min(length, b * length) })), narrow = segments.filter(g => g.kind >= 3), sm = t => t * t * (3 - 2 * t);
  for (let i = 0; i < n; i++) {
    const s = i * DS, k = segments.find(g => s >= g.s0 && s < g.s1).kind; let w = HALF[k], c = CEIL[k];
    if (k < 3) for (const q of narrow) { const d = s < q.s0 ? q.s0 - s : s - q.s1; if (d < 0 || d > 500) continue; const t = sm(d / 500); w = Math.min(w, HALF[q.kind] + (HALF[k] - HALF[q.kind]) * t); c = Math.min(c, CEIL[q.kind] + (CEIL[k] - CEIL[q.kind]) * t); }
    kind[i] = k; halfW[i] = w; floor[i] = pos[i * 3 + 1]; ceil[i] = floor[i] + c;
  }
  const wrap = s => ((s % length) + length) % length, delta = (a, b) => { const d = wrap(b - a); return d > length / 2 ? d - length : d; };
  const frame = () => ({ s: 0, pos: new THREE.Vector3(), tan: new THREE.Vector3(), right: new THREE.Vector3(), halfW: 0, floor: 0, ceil: 0, kind: 0 });
  const at = (s, out) => { s = wrap(s); const u = s / DS, i = Math.floor(u) % n, j = (i + 1) % n, f = u - Math.floor(u), a = i * 3, b = j * 3, L = (q, x, y) => q[x] + (q[y] - q[x]) * f;
    out.s = s; out.pos.set(L(pos, a, b), L(pos, a + 1, b + 1), L(pos, a + 2, b + 2)); out.tan.set(L(tan, a, b), L(tan, a + 1, b + 1), L(tan, a + 2, b + 2)).normalize(); out.right.set(L(right, a, b), 0, L(right, a + 2, b + 2)).normalize();
    out.halfW = L(halfW, i, j); out.floor = L(floor, i, j); out.ceil = L(ceil, i, j); out.kind = kind[i]; return out; };
  const gates = [.01, .12, .25, .34, .45, .6, .74, .93].map(u => { const i = Math.round(u * n) % n; return { s: i * DS, lat: (u * 37 % 2 - 1) * halfW[i] * .3, y: floor[i] + 16, halfW: Math.min(30, halfW[i] - 3), halfH: 14 }; });
  const arches = [.14, .73].map(u => { const i = Math.round(u * n); return { s: i * DS, bottom: 40, thickness: 9, half: halfW[i] + 8 }; });
  return { length, DS, n, samples, segments, gates, arches, at, frame, wrap, delta };
}

// run the field, with or without a player; returns what was seen
function race(course, { seed = 1, seconds = 75, dt = 1 / 60, player = null } = {}) {
  const ctx = { ac: player ? { pos: new THREE.Vector3(), tas: player.speed } : null, sys: {} };
  const rv = createRivals(ctx, course, { seed, make });
  const f = course.frame(), out = { rv, worstOut: 0, where: '', close: 0, samples: 0, minPlayer: 1e9, passes: 0, maxStep: 0, maxTurn: 0, maxBank: 0, braked: 0, wrongFlame: 0, shortPulse: 0, frames: 0, byKind: Array.from({ length: 7 }, () => [0, 1, 2, 3, 4].map(() => ({ n: 0, v: 0, lo: 1e9, hi: 0 }))), gaps: [], near: [] };
  const since = new Array(7).fill(0), was = new Array(7).fill(0);
  // the game's own collider on each jet's centre and wing tips: rocks, posts, spires and ice bridges (no ground: that needs the baked terrain)
  const solid = collide && course.landmarks ? collide(course, { heightAt: () => -1e9 }) : null, tip = new THREE.Vector3(), hitOut = solid?.result();
  const probes = solid ? rv.list.map(() => [0, -5.35, 5.35].map(x => ({ x, state: solid.track() }))) : null; out.hits = [];
  let ps = course.length - 60, rank = null; const prev = rv.list.map(r => r.pos.clone()), up = new THREE.Vector3();
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    if (player) { ps += player.speed * dt; course.at(ps, f); ctx.ac.pos.copy(f.pos).y += 20; }
    rv.update(dt);
    for (let i = 0; i < rv.list.length; i++) {
      const r = rv.list[i]; course.at(r.s, f);
      const dx = r.pos.x - f.pos.x, dz = r.pos.z - f.pos.z, lat = dx * f.right.x + dz * f.right.z, h = r.pos.y - f.floor;
      let over = Math.max(Math.abs(lat) - f.halfW, -h, h - (f.ceil - f.floor));
      if (f.kind === 4) over = Math.max(over, Math.hypot(lat, r.pos.y - (f.ceil - f.halfW)) - f.halfW);
      if (over > out.worstOut) { out.worstOut = over; out.where = `${r.name} at s=${r.s.toFixed(0)}`; }
      if (!Number.isFinite(r.pos.x + r.pos.y + r.pos.z + r.quat.w)) out.worstOut = Infinity;
      if (t > 0) out.maxStep = Math.max(out.maxStep, r.pos.distanceTo(prev[i]) / dt); prev[i].copy(r.pos);
      if (solid) for (const q of probes[i]) {
        solid.query(q.state, tip.set(q.x, 0, 0).applyQuaternion(r.quat).add(r.pos), hitOut);
        if (hitOut.hit && ['rock', 'post', 'spire', 'arch'].includes(hitOut.what)) out.hits.push(`${r.name} ${hitOut.what} at s=${r.s.toFixed(0)} lat ${lat.toFixed(0)}`);
      }
      out.maxBank = Math.max(out.maxBank, Math.acos(Math.max(-1, Math.min(1, up.set(0, 1, 0).applyQuaternion(r.quat).y))));
      out.frames++; if (r.brake) out.braked++; if (r.afterburner !== 1 - r.brake) out.wrongFlame++;
      if (r.brake !== was[i]) { if (t > 1 && t - since[i] < .2) out.shortPulse++; was[i] = r.brake; since[i] = t; }
      if (t > 10 && !r.finished) { const q = out.byKind[i][f.kind]; q.n++; q.v += r.speed; q.lo = Math.min(q.lo, r.speed); q.hi = Math.max(q.hi, r.speed); }
      if (t > 4) for (let j = i + 1; j < rv.list.length; j++) { out.samples++; if (r.pos.distanceTo(rv.list[j].pos) < 9) out.close++; }
      if (player && t > 4) out.minPlayer = Math.min(out.minPlayer, r.pos.distanceTo(ctx.ac.pos));
    }
    const now = rv.list.map((r, i) => [r.gone, i]).sort((a, b) => b[0] - a[0]).map(x => x[1]).join('');
    if (rank !== null && now !== rank) out.passes++; rank = now;
    if (player && Math.abs(t % 8) < dt) { const g = rv.list.map(r => r.gone - (-60 + player.speed * (t + dt))); out.gaps.push(g); out.near.push(g.filter(x => Math.abs(x) < 900).length); }
  }
  return out;
}

const c_hits = course => [5, 11].reduce((n, seed) => { const r = race(course, { seed, seconds: 66 }); if (r.hits.length) console.log('      seed', seed, r.hits.slice(0, 4).join('; ')); return n + r.hits.length; }, 0);
const snapshot = rv => rv.list.map(r => [r.s, r.lat, r.up, r.gone, r.speed, r.finished ? r.time : -1].map(x => x.toFixed(6)).join()).join(';');

const courses = [['the game course', createCourse(1)], ['varied course', variedCourse()], ['reference length, gentle hills', variedCourse(3470, .35)]], shared = new URL('../../shared/course.js', import.meta.url);
if (createCourse(1).landmarks) {} else if (fs.existsSync(shared)) courses.push(['designed course (work/run/shared)', (await import(shared.href)).createCourse(1)]);

for (const [label, course] of courses) {
  console.log(`\n${label}: ${(course.length / 1000).toFixed(2)} km`);
  const a = race(course, { seconds: 66 }), rv = a.rv, times = rv.list.map(r => r.time).sort((x, y) => x - y);
  check(rv.list.length === 7 && new Set(rv.list.map(r => r.name)).size === 7, 'seven rivals with their own call signs');
  check(rv.list.every(r => r.finished), 'all finish');
  check(times[0] > 45 && times[0] < 48 && times[6] > 53.5 && times[6] < 57, 'laps spread over about 46..56 s', rv.list.map(r => `${r.name} ${r.time.toFixed(2)}`).join('  '));
  check(a.worstOut <= .05, 'never outside the corridor', `worst ${a.worstOut.toFixed(2)} m ${a.where}`);
  if (course.landmarks) check(a.hits.length + c_hits(course) === 0, 'clear of the solid rocks, posts and ice bridges (game collider, three seeds)', a.hits.slice(0, 4).join('; '));
  check(a.close / a.samples < .002, 'keep apart from each other', `closer than 9 m in ${(100 * a.close / a.samples).toFixed(3)} % of pair-frames`);
  check(a.passes >= 6, 'they pass each other', `${a.passes} changes of order`);
  check(a.maxStep < 760, 'no jumps', `fastest frame-to-frame ${a.maxStep.toFixed(0)} m/s`);
  check(a.maxBank > 1 && a.braked > 50 && a.braked < a.frames * .35, 'bank into turns and brake for them', `bank ${(a.maxBank * 57.3).toFixed(0)} deg, on the brakes ${(100 * a.braked / a.frames).toFixed(1)} % of the time`);
  check(a.wrongFlame === 0 && a.shortPulse === 0, 'no boost: flame lit except on the brakes, no flicker', `${a.wrongFlame} wrong frames, ${a.shortPulse} brake pulses under 0.2 s`);
  // the table is the pace of the reference lap (22.77 km in 47.86 s): the quickest rival holds it, scaled by this course's length
  const quick = rv.list.reduce((m, r, i) => r.time < rv.list[m].time ? i : m, 0), scale = course.length / 22770, NAMES = ['open', 'forest', 'lake', 'canyon', 'tunnel'];
  const RANGE = [[850, 1250], [850, 1215], [880, 1150], [800, 1000], [850, 1000]], kt = v => v * 1.944 / scale;
  const held = a.byKind[quick].map((q, k) => q.n ? { k, mean: kt(q.v / q.n), lo: q.lo * 1.944, hi: q.hi * 1.944 } : null).filter(Boolean);
  check(held.every(h => h.mean >= RANGE[h.k][0] && h.mean <= RANGE[h.k][1] && h.hi <= 1260), `speeds by kind of place (feel.md), ${rv.list[quick].name}, kt at reference length`, held.map(h => `${NAMES[h.k]} ${h.mean.toFixed(0)} (raw ${h.lo.toFixed(0)}..${h.hi.toFixed(0)})`).join('  '));
  const b = race(course, { seconds: 66 });
  check(snapshot(a.rv) === snapshot(b.rv), 'same seed, same race');
  const c = race(course, { seconds: 66, seed: 5 });
  check(snapshot(a.rv) !== snapshot(c.rv) && c.worstOut <= .05 && c.rv.list.every(r => r.finished), 'another seed, another race, still inside', c.rv.list.map(r => r.time.toFixed(1)).join(' '));
  const d = race(course, { seconds: 20 }), e = race(course, { seconds: 20, dt: 1 / 144 });
  check(d.rv.list.every((r, i) => Math.abs(r.gone - e.rv.list[i].gone) < 15), 'frame rate does not change the race', `worst difference ${Math.max(...d.rv.list.map((r, i) => Math.abs(r.gone - e.rv.list[i].gone))).toFixed(1)} m at 20 s`);
  const before = snapshot(createRivals({ sys: {} }, course, { make })); a.rv.reset();
  check(snapshot(a.rv) === before && a.rv.list.every(r => !r.finished), 'reset() puts them back on the grid', a.rv.list.map(r => (r.gone + 60).toFixed(0)).join(' ') + ' m from the player');
  a.rv.reset(); const near = a.rv.list.map(r => r.gone); a.rv.reset(-400); const moved = a.rv.list.map((r, i) => r.gone - near[i]); a.rv.reset();
  check(moved.every(d => Math.abs(d + 340) < .01), 'reset(start) moves the whole grid back with it', `${Math.min(...moved).toFixed(2)}..${Math.max(...moved).toFixed(2)} m for reset(-400)`);
  if (course.grid) {
    a.rv.reset(); const off = a.rv.list.map(r => Math.min(...course.grid.map(g => { const q = course.at(g.s, course.frame()); return Math.hypot(q.pos.x + q.right.x * g.lat - r.pos.x, q.pos.z + q.right.z * g.lat - r.pos.z); })));
    check(off.every(d => d < 1), "they start on the course's own grid", `worst ${Math.max(...off).toFixed(2)} m from a slot`);
  }
  for (const [who, speed] of [['good player', course.length / 46], ['reference-pace player', course.length / 47.9], ['average player', course.length / 51], ['beginner', course.length / 64]]) {
    const p = race(course, { seconds: course.length / speed, player: { speed } });
    const last = p.gaps[p.gaps.length - 1], aheadN = last.filter(x => x > 0).length;
    const minNear = Math.min(...p.near.slice(1));
    if (course.landmarks) check(p.hits.length === 0, `${who}: nobody is pushed into a rock`, p.hits.slice(0, 4).join('; '));
    check(p.worstOut <= .05 && minNear >= 1 && p.minPlayer > 8, `${who} (${speed.toFixed(0)} m/s) has company`, `rivals within 900 m: ${p.near.join(' ')}; at the end ${aheadN} ahead, ${7 - aheadN} behind (m: ${last.map(x => x.toFixed(0)).join(' ')}); closest to player ${p.minPlayer.toFixed(1)} m`);
  }
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
