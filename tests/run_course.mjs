// node tests/run_course.mjs   The course and its collision (owner: WP2). Prints the section tables beside the numbers of analysis/map.md.
import * as THREE from 'three';
import { createCourse, KIND } from '../src/run/course.js';
import { createCollider } from '../src/run/collide.js';

let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got)); };
const t0 = performance.now(), c = createCourse(1), buildMs = performance.now() - t0;
const { pos, tan, halfW, floor, ceil, kind, speed } = c.samples, f = c.frame(), n = c.n, DS = c.DS, L = c.length;
const at = i => ((i % n) + n) % n, P = i => { const a = at(i) * 3; return [pos[a], pos[a + 1], pos[a + 2]]; }, deg = 180 / Math.PI;
const wrapDeg = a => ((a % 360) + 540) % 360 - 180;
const heading = s => { c.at(s, f); return (Math.atan2(f.tan.x, -f.tan.z) * deg + 360) % 360; };
// signed curvature in plan, over +-40 m
const curv = i => { const a = P(i - 10), b = P(i), d = P(i + 10), h1 = Math.atan2(b[0] - a[0], -(b[2] - a[2])), h2 = Math.atan2(d[0] - b[0], -(d[2] - b[2])); return Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)) / ((Math.hypot(b[0] - a[0], b[2] - a[2]) + Math.hypot(d[0] - b[0], d[2] - b[2])) / 2); };
const K = Float64Array.from({ length: n }, (_, i) => curv(i));
const range = (s0, s1) => Array.from({ length: Math.round((s1 - s0) / DS) }, (_, k) => at(Math.round(s0 / DS) + k));
const stat = (s0, s1) => {
  const r = { minR: Infinity, rate: 0, down: 90, up: -90, wmin: Infinity, wmax: 0 };
  for (const i of range(s0, s1)) {
    const k = Math.abs(K[i]), g = Math.asin(tan[i * 3 + 1]) * deg;
    r.minR = Math.min(r.minR, 1 / Math.max(k, 1e-9)); r.rate = Math.max(r.rate, speed[i] * k * deg); r.down = Math.min(r.down, g); r.up = Math.max(r.up, g);
    r.wmin = Math.min(r.wmin, halfW[i] * 2); r.wmax = Math.max(r.wmax, halfW[i] * 2);
  }
  return r;
};
const num = (v, w = 6) => String(Math.round(v)).padStart(w);

// ---------------------------------------------------------------- tables
const sAt = t => { if (t <= 0) return 0; if (t >= 47.862) return L; if (t < c.marks[0].t) return c.marks[0].s * t / c.marks[0].t; let i = 0; while (c.marks[i + 1].t < t) i++; const a = c.marks[i], b = c.marks[i + 1]; return a.s + (b.s - a.s) * (t - a.t) / (b.t - a.t); };
// [name, clock from, to, map.md: length m, turns, height change m, width]
const MAP = [
  ['0 opening (not seen)', 0, 10.031, 4200, '-60', '+450 -96', 'designed'],
  ['1 ridge, valley', 10.031, 15.18, 2521, '+14 -18', '-306', '320>170'],
  ['2 road tunnel', 15.18, 17.45, 1146, '-84', '-40', '55'],
  ['3 frozen lake', 17.45, 21.25, 2050, '+6 -40', '-27', '380-480'],
  ['4 summit climb', 21.25, 25.631, 2300, '-18 +4', '+570', '320>170'],
  ['5 crest, snow bowl', 25.631, 29.623, 1559, '+46 -36', '-215', '170-380'],
  ['6 forest sweeper', 29.623, 34.306, 2119, '-86 +48', '-182', '220>130'],
  ['7 ice canyon', 34.306, 41.2, 3276, '-54 +28 -30', '-85', '80-95'],
  ['8 canyon exit crest', 41.2, 44.2, 1446, '-80', '+130 -13', '120>240'],
  ['9 plateau, village', 44.2, 47.862, 2146, '0', '-197', '300-400'],
];
console.log('\nsection               length/map  turns left(-) right(+)  /map         height /map      min R  turn  slope deg    width /map');
for (const [name, a, b, len, turns, dh, width] of MAP) {
  const s0 = Math.round(sAt(a) / DS) * DS, s1 = Math.round(sAt(b) / DS) * DS, r = stat(s0, s1);
  // turns: heading change summed over runs of one direction, small ones (under 3 degrees) left out
  const runs = []; let sum = 0;
  for (const i of range(s0, s1)) { const d = K[i] * DS * deg; if (sum && Math.sign(d) !== Math.sign(sum)) { if (Math.abs(sum) >= 3) runs.push(sum); sum = 0; } sum += d; }
  if (Math.abs(sum) >= 3) runs.push(sum);
  const h = c.at(s1 - .01, f).floor - c.at(s0, c.frame()).floor;
  console.log(name.padEnd(21), num(s1 - s0, 5), '/', String(len).padEnd(5), runs.map(v => (v > 0 ? '+' : '') + Math.round(v)).join(' ').padEnd(14), '/', turns.padEnd(12), num(h, 5), '/', dh.padEnd(9), num(r.minR), num(r.rate, 5), `${r.down.toFixed(0)}..${r.up.toFixed(0)}`.padStart(8), ` ${Math.round(r.wmin)}-${Math.round(r.wmax)}`.padEnd(10), '/', width);
}
// stated minimum radius of each of the course's own sections, m
const MIN_R = { 'Village Start': 3000, 'Tooth Climb': 1050, 'Needle Ridge': 1300, 'White Saddle': 950, 'Valley Road': 1450, 'Road Tunnel': 720, 'Blue Lake': 1400, 'Station Climb': 1600, 'Summit Crest': 640, 'Snow Bowl': 680, 'Pine Sweeper': 670, 'Ice Canyon': 680, 'Sun Ramp': 800, 'Monolith Plateau': 800, 'Village Run': 8000 };
console.log('\ncourse section      from     to  length  min R  stated  turn deg/s  slope deg   width m');
const short = [];
for (const q of c.sections) {
  const r = stat(q.s0, q.s1), min = MIN_R[q.name];
  if (!(r.minR >= min)) short.push(q.name);
  console.log(q.name.padEnd(17), num(q.s0), num(q.s1), num(q.s1 - q.s0, 7), num(r.minR), num(min, 7), num(r.rate, 8), `${r.down.toFixed(1)}..${r.up.toFixed(1)}`.padStart(13), ` ${Math.round(r.wmin)}-${Math.round(r.wmax)}`);
}
console.log('');

// ---------------------------------------------------------------- shape
check('built in under 0.6 s', buildMs < 600, buildMs.toFixed(0) + ' ms');
check('same course every time', createCourse(5).samples.pos.every((v, i) => v === pos[i]));
check('length 22.8 km within 2 %', Math.abs(L - 22800) < 456, L + ' m');
const gap = Math.hypot(...P(0).map((v, k) => v - P(n - 1)[k]));
check('loop closes (position)', gap < DS * 1.05 && gap > DS * .95, gap.toFixed(3) + ' m between the last and first sample');
let kink = 0, dk = 0, dg = 0;
for (let i = 0; i < n; i++) {
  const a = i * 3, b = at(i + 1) * 3; kink = Math.max(kink, Math.acos(Math.min(1, tan[a] * tan[b] + tan[a + 1] * tan[b + 1] + tan[a + 2] * tan[b + 2])) * deg);
  dk = Math.max(dk, Math.abs(K[at(i + 1)] - K[i])); dg = Math.max(dg, Math.abs(Math.asin(tan[at(i + 2) * 3 + 1]) - 2 * Math.asin(tan[at(i + 1) * 3 + 1]) + Math.asin(tan[a + 1])));
}
check('no kink: direction turns less than 0.5 deg per 4 m (tightest: turn and pitch-over together on the summit)', kink < .5, kink.toFixed(3));
check('curvature continuous (change per 4 m under 5e-5 1/m)', dk < 5e-5, dk.toExponential(2));
check('slope continuous (change of gradient per 4 m steady)', dg < 2e-3, dg.toExponential(2) + ' rad');
check('every section keeps its stated minimum radius', !short.length, short.join(', '));
const tun = c.segments.find(g => g.kind === KIND.tunnel);
let outRate = 0, inRate = 0; for (let i = 0; i < n; i++) { const r = speed[i] * Math.abs(K[i]) * deg; if (i * DS >= tun.s0 - 100 && i * DS < tun.s1) inRate = Math.max(inRate, r); else outRate = Math.max(outRate, r); }
check('turn rate at the video speeds: <= 37.5 deg/s, tunnel <= 41 (video: 28 held, 37-39 peak)', outRate <= 37.5 && inRate <= 41, `${outRate.toFixed(1)} / ${inRate.toFixed(1)}`);
const steep = stat(0, L);
check('slopes within -13..+20 deg', steep.down > -13 && steep.up < 20, `${steep.down.toFixed(1)}..${steep.up.toFixed(1)}`);
check('tunnel turns at least 70 deg left', wrapDeg(heading(tun.s1) - heading(tun.s0)) < -70, `${heading(tun.s0).toFixed(0)} -> ${heading(tun.s1).toFixed(0)}`);
check('lake floor level within 6 m', (() => { const g = c.segments.find(g => g.kind === KIND.lake), v = range(g.s0, g.s1).map(i => floor[i]); return Math.max(...v) - Math.min(...v) < 6; })());
let close = Infinity, closeAt = '';
for (let i = 0; i < n; i += 4) for (let j = i + 300; j < n; j += 4) {
  if (n - (j - i) < 300) continue;
  const d = Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 2] - pos[j * 3 + 2]) - halfW[i] - halfW[j]; if (d < close) { close = d; closeAt = `s ${i * DS} and ${j * DS}`; }
}
check('no crossing, parts stay at least 300 m beyond their widths apart', close > 300, `${close.toFixed(0)} m, ${closeAt}`);
const box = [0, 1, 2].map(k => { let a = Infinity, b = -Infinity; for (let i = 0; i < n; i++) { a = Math.min(a, pos[i * 3 + k]); b = Math.max(b, pos[i * 3 + k]); } return [a, b]; });
const margin = Math.min(6144 + box[0][0], 6144 - box[0][1], 6144 + box[2][0], 6144 - box[2][1]);
check('centred in the 12 288 m square, margin >= 1.5 km', margin >= 1500, margin.toFixed(0) + ' m');
check('everything above y = 100', box[1][0] > 100, `${box[1][0].toFixed(0)}..${box[1][1].toFixed(0)}`);

// ---------------------------------------------------------------- sections, widths, gates, the video
const cover = list => list[0].s0 === 0 && list[list.length - 1].s1 === L && list.every((g, i) => g.s1 > g.s0 && (!i || g.s0 === list[i - 1].s1));
check('segments and sections cover the lap without gaps', cover(c.segments) && cover(c.sections));
check('all section kinds present', Object.values(KIND).every(k => kind.includes(k)));
const widths = k => { let a = Infinity, b = 0; for (let i = 0; i < n; i++) if (kind[i] === k) { a = Math.min(a, halfW[i] * 2); b = Math.max(b, halfW[i] * 2); } return [a, b]; };
const [ta, tb] = widths(KIND.tunnel), [ca, cb] = widths(KIND.canyon), [oa, ob] = widths(KIND.open);
check('tunnel 55 m, canyon 80-95 m, open 170-480 m', ta === 55 && tb === 55 && ca >= 79.9 && cb <= 95.1 && oa >= 95 && ob <= 481, `${ta}-${tb}, ${ca.toFixed(0)}-${cb.toFixed(0)}, ${oa.toFixed(0)}-${ob.toFixed(0)} (under 170 only where it funnels out of the canyon)`);
const gp = c.gates.map(g => { c.at(g.s, f); return new THREE.Vector3().copy(f.pos).addScaledVector(f.right, g.lat).setY(g.y); });
check('9 gates in order, the first on the line', c.gates.length === 9 && c.gates[0].s === 0 && c.gates.every((g, i) => !i || g.s > c.gates[i - 1].s));
check('every gate inside its corridor, above the floor, under the ceiling', c.gates.every(g => { const i = g.s / DS; return g.halfW <= halfW[i] && g.y - g.halfH >= floor[i] && g.y + g.halfH < ceil[i] - 20; }));
const HUD = [[2, 3, 1680], [3, 4, 3700], [4, 5, 1530], [5, 6, 1950], [6, 7, 1650], [7, 8, 2430], [8, 0, 2650], [0, 1, 3000]];
const chords = HUD.map(([a, b, d]) => [`${a}>${b}`, gp[a].distanceTo(gp[b]), d]);
check('straight distance between gates matches the video HUD within 4 %', chords.every(([, v, d]) => Math.abs(v / d - 1) < .04), chords.map(([k, v, d]) => `${k} ${v.toFixed(0)}/${d}`).join(' '));
check('grid: 8 slots behind the line, inside', c.grid.length === 8 && c.grid.every(g => g.s > L - 300 && g.s < L - 30 && Math.abs(g.lat) < halfW[Math.floor(g.s / DS)] - 6) && c.grid.every((g, i) => c.grid.every((h, j) => i === j || g.pos.distanceTo(h.pos) > 25)));

// plan clearance of a world point from the corridor, anywhere on the lap
const clear = (x, z) => { let b = Infinity; for (let i = 0; i < n; i += 2) b = Math.min(b, Math.hypot(pos[i * 3] - x, pos[i * 3 + 2] - z) - halfW[i]); return b; };
const bad = [];
for (const m of c.landmarks) {
  if (['portal', 'canyonmouth', 'icebridge', 'road', 'village'].includes(m.type)) continue;
  if (m.type === 'cliff') { if (!(m.offset > 0)) bad.push('cliff'); continue; }
  if (m.solid) { if (Math.abs(m.lat) - m.size[0] / 2 < 15) bad.push(`${m.type}@${m.s | 0} on the line`); continue; }
  if (m.type === 'cablecar') { for (let t = 0; t <= 1; t += .02) { const p = m.pos.clone().lerp(m.to, t); let i0 = 0, b = Infinity; for (let i = 0; i < n; i += 2) { const d = Math.hypot(pos[i * 3] - p.x, pos[i * 3 + 2] - p.z) - halfW[i]; if (d < b) { b = d; i0 = i; } } if (b < 0 && p.y < ceil[i0]) bad.push('cable in the corridor'); } continue; }
  if (clear(m.pos.x, m.pos.z) < m.size[0] / 2) bad.push(`${m.type}@${m.s | 0}`);
}
check('nothing that is not solid stands in the corridor; solid things leave the line free', !bad.length, bad.join(', '));

// ---------------------------------------------------------------- collision
let gy = 0; // flat ground under each test point, at the course floor there
const ground = { heightAt: () => gy };
const col = createCollider(c, ground), tr = col.track(), out = col.result(), p = new THREE.Vector3(), q = new THREE.Vector3();
let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const world = (s, lat, up, v = p) => { c.at(s, f); v.copy(f.pos).addScaledVector(f.right, lat); v.y = f.floor + up; return v; };
const fresh = () => { tr.i = -1; tr.moved = false; };
const solid = c.landmarks.filter(m => m.solid);
const nearSolid = v => solid.some(m => Math.hypot(v.x - m.pos.x, v.z - m.pos.z) < m.size[0] / 2 + 8 && v.y < m.pos.y + m.size[1] + 6);
let inside = 0, outside = 0, under = 0, over = 0, tried = 0;
while (tried < 100000) {
  const s = rnd() * L;
  if (c.segments.some(g => Math.abs(c.delta(s, g.s0)) < 8) || c.arches.some(a => Math.abs(c.delta(s, a.s)) < 14)) continue;
  c.at(s, f); gy = f.floor; const w = f.halfW, base = f.floor, top = f.ceil, k = f.kind;
  if (k === KIND.tunnel) {
    const axis = top - base - w, r = rnd() * (w - 1.5), a = rnd() * Math.PI * 2, up = Math.max(.5, axis + Math.cos(a) * r);
    world(s, Math.sin(a) * r, up); tried++; fresh(); if (col.query(tr, p, out).hit) inside++;
    const up2 = axis + Math.cos(a) * (w + 2);
    if (up2 > .5) { world(s, Math.sin(a) * (w + 2), up2); fresh(); if (!col.query(tr, p, out).hit) outside++; }
  } else {
    world(s, (rnd() * 2 - 1) * (w - 1.5), 1 + rnd() * (top - base - 3));
    if (nearSolid(p)) continue;
    tried++; fresh(); if (col.query(tr, p, out).hit) inside++;
    world(s, (rnd() < .5 ? -1 : 1) * (w + 2), 10); fresh(); if (!col.query(tr, p, out).hit) outside++;
    world(s, 0, -1); fresh(); if (!col.query(tr, p, out).hit) under++;
    world(s, 0, top - base + 2); fresh(); if (!col.query(tr, p, out).hit) over++;
  }
}
check('100 000 points inside the corridor: no hit', inside === 0, inside);
check('outside the corridor, under the floor, over the ceiling: always a hit', !outside && !under && !over, `${outside} / ${under} / ${over} missed`);

// a straight flight from a to b at 620 m/s in steps of dt; calls back on the first hit
function fly(a, b, dt, floorS) {
  const d = a.distanceTo(b), step = 620 * dt, start = rnd() * step; gy = floorS; fresh();
  for (let x = -1; ; x++) {
    const t = x < 0 ? 0 : Math.min(d, start + x * step);
    q.copy(a).lerp(b, t / d); col.query(tr, q, out, dt);
    if (out.hit) return { what: out.what, depth: out.depth, into: out.into, n: out.normal.clone(), vn: out.vn, p: q.clone() };
    if (t >= d) return null;
  }
}
const floorAt = s => c.at(s, c.frame()).floor;
// straight along the course at s through (lat, up), from 60 m before to 60 m after
const through = (s, lat, up, what, dt = 1 / 60, back = 60, tries = 40) => {
  c.at(s, f); const t = f.tan.clone(), mid = world(s, lat, up, new THREE.Vector3()), a = mid.clone().addScaledVector(t, -back), b = mid.clone().addScaledVector(t, back), fl = floorAt(s) - 8;
  let miss = 0, wrong = 0, worstIn = 1;
  for (let i = 0; i < tries; i++) {
    const h = fly(a, b, dt, fl);
    if (!h) miss++; else if (h.what !== what) wrong++; else worstIn = Math.min(worstIn, h.into);
  }
  return { ok: !miss && !wrong, miss, wrong, worstIn };
};
const report = (name, r, head = 0) => check(name, r.ok && r.worstIn >= head, r.ok ? `into >= ${r.worstIn.toFixed(2)}` : `${r.miss} missed, ${r.wrong} other`);
const posts = c.posts, mouth = posts[posts.length - 1];
report('guide post trunk, 620 m/s', through(mouth.s, mouth.lat, 14, 'post'), .5);
report('guide post trunk at 20 steps a second (31 m each)', through(mouth.s, mouth.lat + 1.9, 14, 'post', 1 / 20));
report('guide post cross bar, at its tip', through(mouth.s, mouth.lat - 5.8, mouth.size[1] - 1.6, 'post'));
const spire = solid.find(m => m.type === 'spire');
report('spire through the middle', through(spire.s, spire.lat, 20, 'spire', 1 / 60, 90), .4);
report('spire just under the tip', through(spire.s, spire.lat, spire.size[1] - 3, 'spire', 1 / 20, 90));
report('spire flank, grazing (2 m in)', through(spire.s, spire.lat + spire.size[0] / 2 * (1 - 25 / spire.size[1]) - 1, 25, 'spire', 1 / 60, 90));
const rock = solid.find(m => m.type === 'boulder');
report('boulder', through(rock.s, rock.lat, 6, 'rock'), .6);
const arch = c.arches[0];
report('ice bridge head-on', through(arch.s, 0, arch.bottom + 11, 'arch', 1 / 60), .9);
report('ice bridge at 31 m steps', through(arch.s, 12, arch.bottom + 4, 'arch', 1 / 20));
{ // up through the slab in one step, and resting against its underside
  const a = world(arch.s - 4, 0, arch.bottom - 6, new THREE.Vector3()), b = world(arch.s + 4, 0, arch.bottom + 30, new THREE.Vector3()), h = fly(a, b, 1 / 12, floorAt(arch.s));
  check('ice bridge from below in one step: pushed back down', h && h.what === 'arch' && h.n.y < -.9, h && `${h.what} depth ${h.depth.toFixed(1)}`);
}
{
  // an obstacle on the start line, so the path runs across the end of the lap
  const at0 = world(0, 20, 10, new THREE.Vector3());
  col.addObstacles([{ s: 0, pos: at0.clone(), radius: 2 }]);
  report('added sphere of 2 m across the lap seam, 31 m steps', through(0, 20, 10, 'obstacle', 1 / 20));
  col.addObstacles([{ s: 1500, pos: world(1500, -30, 0, new THREE.Vector3()), top: world(1500, -30, 40, new THREE.Vector3()), radius: 1 }]);
  report('added capsule (post) of 1 m', through(1500, -30, 25, 'obstacle'));
}
{ // the tunnel: clean all the way through, hard at the wall and at the mouth
  let hits = 0;
  for (const [lat, up] of [[0, 25], [14, 12], [-18, 30], [0, 2], [0, 49], [24, 24]]) {
    fresh();
    for (let s = tun.s0 - 40; s < tun.s1 + 40; s += 620 / 60) { world(s, lat * Math.min(1, 1), up); gy = floorAt(s); if (col.query(tr, p, out).hit) hits++; }
  }
  check('through the tunnel at 620 m/s, six lines: no hit', !hits, hits);
  const a = world(tun.s0 + 300, 0, 25, new THREE.Vector3()), b = world(tun.s0 + 330, 45, 25, new THREE.Vector3()), h = fly(a, b, 1 / 60, floorAt(tun.s0 + 300));
  c.at(tun.s0 + 320, f);
  check('tunnel wall: normal back to the axis', h && h.what === 'tunnel' && h.n.dot(f.right) < -.9, h && `${h.what} depth ${h.depth.toFixed(1)} into ${h.into.toFixed(2)}`);
  for (const [name, s, dir, lat, up] of [['entry, beside the hole', tun.s0, 1, 41, 20], ['entry, over the hole', tun.s0, 1, 31, 51], ['exit, flown backwards', tun.s1, -1, -41, 20]]) {
    const m = world(s, lat, up, new THREE.Vector3()); c.at(s, f); const t = f.tan.clone().multiplyScalar(dir);
    const h = fly(m.clone().addScaledVector(t, -60), m.clone().addScaledVector(t, 60), 1 / 60, floorAt(s) - 8);
    check(`tunnel mouth ${name}: stops at the face`, h && h.what === 'portal' && h.n.dot(t) < -.9 && h.into > .9, h ? `${h.what} depth ${h.depth.toFixed(1)} into ${h.into.toFixed(2)}` : 'no hit');
  }
}
{ // soft edges
  const s = c.sections.find(q => q.name === 'Snow Bowl').s0 + 400; c.at(s, f); const w = f.halfW, H = f.ceil - f.floor; gy = f.floor;
  const soft = (lat, up) => { fresh(); world(s, lat, up); col.query(tr, p, out); return out; };
  const mid = soft(0, 30).soft, edge = soft(w - 8, 30), e = edge.soft, inward = edge.push.dot(f.right), hard = edge.hit;
  const high = soft(0, H - 10), hs = high.soft, down = high.push.y;
  check('soft push before the edge and before the ceiling, none in the middle', mid === 0 && e > .5 && !hard && inward < -.9 && hs > .5 && down < -.9, `edge ${e.toFixed(2)}, ceiling ${hs.toFixed(2)} (from ${(H - 70).toFixed(0)} m, hard at ${H.toFixed(0)} m above the floor)`);
  const can = c.segments.find(g => g.kind === KIND.canyon); c.at(can.s0 + 600, f); gy = f.floor; fresh(); world(can.s0 + 600, f.halfW - 2, 30);
  col.query(tr, p, out); const s1 = out.soft, h1 = out.hit; fresh(); world(can.s0 + 600, f.halfW + 1, 30); col.query(tr, p, out);
  check('canyon walls are hard: no soft band, a hit 1 m in', s1 === 0 && !h1 && out.hit && out.what === 'wall' && out.side === 1, out.what);
}
{ // speed, with a gate's worth of obstacles at every gate and five probes flying the lap
  const extra = []; for (const g of c.gates) for (let k = 0; k < 20; k++) extra.push({ s: g.s, pos: world(g.s, (k % 2 ? 1 : -1) * 60, 2 + k, new THREE.Vector3()).clone(), radius: 2 });
  const col2 = createCollider(c, ground, extra), tracks = Array.from({ length: 5 }, () => col2.track()), N = 400000, pts = [];
  for (let i = 0; i < 4096; i++) pts.push(world(i * L / 4096, Math.sin(i * .05) * 15, 22, new THREE.Vector3()).clone());
  const line = Array.from({ length: Math.ceil(L / 5) }, (_, i) => world(i * 5, 0, 22, new THREE.Vector3()).clone()), heights = line.map((_, i) => floorAt(i * 5));
  const t = performance.now();
  for (let i = 0; i < N; i++) { const k = (i / 5 | 0) % line.length; gy = heights[k]; col2.query(tracks[i % 5], line[k], out, 1 / 120); }
  const us = (performance.now() - t) * 1000 / N;
  check('query under 5 us (180 obstacles added)', us < 5, us.toFixed(2) + ' us');
}
console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0);
