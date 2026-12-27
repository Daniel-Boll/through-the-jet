import { world, THREE } from './world.mjs';
const c = world(() => -50), a = c.ac, cam = c.worldCamera, R = 57.29578, V = new THREE.Vector3(), q = new THREE.Quaternion(); c.settings.motion = +(process.argv[2] ?? 0); const f = (x, n = 1) => x.toFixed(n);
const A0 = new THREE.Vector3(0, -1.05, 5.2);
function jet() { V.copy(A0).applyQuaternion(a.quat).add(a.pos).sub(cam.position); const d = V.length(); V.applyQuaternion(q.copy(cam.quaternion).conjugate()); const e = new THREE.Euler().setFromQuaternion(q.multiply(a.quat), 'YXZ'); return { d, x: Math.atan2(V.x, -V.z) * R, y: Math.atan2(V.y, -V.z) * R, ry: e.y * R, rx: e.x * R, rz: -e.z * R }; }
function seq(name, T, fn, o = {}, dts = [1 / 60]) { c.sys.director; c.actions.start('free'); c.view = 'cockpit'; c.actions.setView('chase'); c.sys.flight.reset({ pos: [0, 3000, 0], speed: o.speed || 240, throttle: o.thr ?? .66 }); c.sys.camera.snap(); c.input.bot = {}; let n = 0, prev = null, pp = null, mj = 0, md = 0, mfov = 0, pf = 0, pdf = 0; const rows = [];
  for (let t = 0, i = 0; t < T; i++) { const dt = dts[i % dts.length]; c.head.yaw = c.head.yaw; fn(t, c.input.bot, a); c.tick(dt); const j = jet(); if (prev && pp) { const s = 1 / 60, vx = (j.x - prev.x) / dt, px = (prev.x - pp.x) / pp.dt, vy = (j.y - prev.y) / dt, py = (prev.y - pp.y) / pp.dt; mj = Math.max(mj, Math.abs(vx - px) * s, Math.abs(vy - py) * s); md = Math.max(md, Math.abs((j.d - prev.d) / dt - (prev.d - pp.d) / pp.dt) * s); mfov = Math.max(mfov, Math.abs((c.chaseFov - pf) / dt - pdf) * s); }
    pp = prev && { ...prev, dt: prev.dtn }; pdf = (c.chaseFov - pf) / dt; pf = c.chaseFov; prev = { ...j, dtn: dt }; if (pp) pp.dt = prev.dtn; if (t >= n * .5) { n++; rows.push([f(t), 'd', f(j.d), 'fov', f(c.chaseFov), 'scr', f(j.x) + '/' + f(j.y), 'rel y/p/r', f(j.ry, 0) + '/' + f(j.rx, 0) + '/' + f(j.rz, 0), 'jetroll', f(a.roll * R, 0), 'g', f(a.g), 'v', f(a.tas, 0), 'ab', f(a.afterburner)].join(' ')); } t += dt; }
  console.log('== ' + name + `  max frame jerk: screen ${mj.toFixed(3)} deg, dist ${md.toFixed(3)} m, fov ${mfov.toFixed(3)} deg`); if (!o.q) console.log(rows.join('\n')); }
if (process.argv[3] !== 'q') {
seq('afterburner then brake', 14, (t, b) => { b.throttle = t < 1 ? .66 : t < 7 ? 1 : 0; b.ab = t > 1 && t < 7 ? 1 : 0; b.brake = t > 7 ? 1 : 0; });
seq('roll right 90 and pull 6 g, reverse', 8, (t, b, a) => { b.throttle = 1; b.ab = 1; b.x = t > .5 && a.roll < 1.3 && t < 4 ? 1 : t > 4 && a.roll > -1.3 ? -1 : 0; b.y = t > 1 && t < 6 ? .7 : 0; });
seq('continuous roll', 4, (t, b) => { b.x = t > .5 && t < 3 ? 1 : 0; });
seq('loop', 18, (t, b) => { b.throttle = 1; b.ab = 1; b.y = t > .5 ? .7 : 0; }, { speed: 270 });
}
for (const d of [[1 / 60], [1 / 144], [1 / 30], [.008, .025, .016], [.0167, .0167, .0333]]) seq('jitter test dt ' + d.map(x => (x * 1000).toFixed(0)), 10, (t, b, a) => { b.throttle = 1; b.ab = t > 2 ? 1 : 0; b.x = Math.sin(t * 1.3) * .6; b.y = .3 + .3 * Math.sin(t * .9); }, { q: 1 }, d);
