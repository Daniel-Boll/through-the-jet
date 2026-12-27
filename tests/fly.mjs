import { mk, run, R } from './mock.mjs';
const f = (x, n = 1) => +x.toFixed(n), out = {}, kt = 1.94384;
const reset = (c, o) => { c.settings.autoGcas = false; c.sys.flight.reset(o); };
let c = mk(), a = c.ac, s = c.input.stick;
// 1 hands-off 60 s
reset(c, { pos: [0, 2600, 24000], speed: 240 }); let mx = [0, 0, 0]; run(c, 60, t => { mx[0] = Math.max(mx[0], Math.abs(a.pos.y - 2600)); mx[1] = Math.max(mx[1], Math.abs(a.roll) * R); mx[2] = Math.max(mx[2], Math.abs(a.g - 1)); });
out.handsOff60s = { altDrift: f(mx[0]), maxRoll: f(mx[1], 2), maxDg: f(mx[2], 2), hdg: f(a.heading * R, 2), tas: f(a.tas) };
// 2 roll rate at 240 / 130 / 320 m/s
for (const sp of [130, 240, 320]) { reset(c, { pos: [0, 2600, 0], speed: sp }); let pk = 0, t60 = 0, prev = 0, acc = 0; run(c, 1.8, t => { s.x = 1; pk = Math.max(pk, -a.omega.z * R); let d = a.roll - prev; if (d < -3) d += 6.2832; acc += d; prev = a.roll; if (!t60 && acc * R > 90) t60 = t; }); s.x = 0; let over = a.roll; run(c, .0); let r0 = a.roll; run(c, 1); out['roll' + sp] = { peakDegS: f(pk), t90: f(t60, 2), degAfterRelease: f((((a.roll - r0) * R + 540) % 360) - 180), beta: f(a.beta * R, 2) }; }
// 3 instantaneous / sustained turn
for (const [sp, alt] of [[190, 100], [240, 2600], [300, 2600], [250, 4572]]) { reset(c, { pos: [0, alt, 0], speed: sp, throttle: 1 }); run(c, 1, () => { c.input.ab = 1; s.x = a.roll * R < 78 ? .8 : 0; }); s.x = 0; let pk = 0, aoa = 0, g = 0, tg = 0, w; run(c, 3, t => { s.y = 1; w = Math.hypot(a.omega.x, a.omega.y) * R; pk = Math.max(pk, w); aoa = Math.max(aoa, a.aoa * R); g = Math.max(g, a.g); if (!tg && a.g > 7) tg = t; }); out['inst' + sp + '@' + alt] = { degS: f(pk), aoa: f(aoa), g: f(g, 2), tTo7g: f(tg, 2), speedAfter3s: f(a.tas) }; s.y = 0; }
// sustained: hold level with bank, find stick that keeps speed
for (const [M, alt] of [[.8, 4572], [.8, 100]]) { const sp = M * (alt > 1000 ? 322 : 340); let lo = 1.5, hi = 9; for (let i = 0; i < 12; i++) { const n = (lo + hi) / 2; reset(c, { pos: [0, alt, 0], speed: sp, throttle: 1 }); const ph = Math.acos(1 / n); let v0 = 0, rate; run(c, 6, t => { c.input.ab = 1; const e = ph - a.roll; s.x = Math.max(-1, Math.min(1, e * 2)); s.y = Math.max(0, Math.min(1, (n + (alt - a.pos.y) * .01 - a.vs * .05 - Math.min(3, 1 / Math.cos(a.roll))) / (8.9 - 3))); if (Math.abs(t - 3) < .01) v0 = a.tas; }); if (a.tas > v0) lo = n; else hi = n; out['sust' + M + '@' + alt] = { g: f(n, 2), gmeas: f(a.g, 2), degS: f(9.81 * Math.sqrt(n * n - 1) / sp * R) }; } s.x = s.y = 0; }
// 4 acceleration
reset(c, { pos: [0, 9144, 0], speed: .8 * 303, throttle: 1 }); let t12 = 0; run(c, 120, t => { c.input.ab = 1; if (!t12 && a.mach > 1.2) t12 = t; }); out.accel30k = { tM08to12: f(t12), after120s: f(a.mach, 2), altDrift: f(a.pos.y - 9144) };
reset(c, { pos: [0, 100, 0], speed: 150, throttle: .3 }); let t300 = 0, tab = 0; run(c, 60, t => { a.throttleCmd = 1; c.input.ab = 1; if (!tab && a.afterburner > .9) tab = t; if (!t300 && a.tas > 300) t300 = t; }); out.accelSL = { spoolToAB: f(tab, 2), t150to300: f(t300), max: f(a.tas), ias_kt: f(a.ias * kt, 0) };
reset(c, { pos: [0, 2600, 0], speed: 260, throttle: 1 }); run(c, 90, () => { a.throttleCmd = 1; }); out.milMax2600 = { tas: f(a.tas), mach: f(a.mach, 2) };
reset(c, { pos: [0, 2600, 0], speed: 280 }); let tb = 0; run(c, 30, t => { a.throttleCmd = 0; c.input.brake = 1; if (!tb && a.tas < 160) tb = t; }); out.brake280to160 = f(tb);
// 5 stall: idle, full aft for 12 s, release
reset(c, { pos: [0, 4000, 0], speed: 160, throttle: .1 }); let ma = 0, mv = 999; run(c, 12, () => { a.throttleCmd = 0; s.y = 1; c.input.throttleHeldDown = true; ma = Math.max(ma, a.aoa * R); mv = Math.min(mv, a.ias); }); const y0 = a.pos.y; s.y = 0; c.input.throttleHeldDown = false; a.throttleCmd = 1; c.settings.autoGcas = true; let rec = 0, my = 1e9; run(c, 25, t => { my = Math.min(my, a.pos.y); if (!rec && a.ias > 105 && a.aoa * R < 14) rec = t; }); out.stall = { maxAoA: f(ma), minIas: f(mv), recoverS: f(rec), altLost: f(y0 - my), endPitch: f(a.pitch * R), endRoll: f(a.roll * R), endIas: f(a.ias) };
// 6 loop with full stick, AB
reset(c, { pos: [0, 1500, 0], speed: 270, throttle: 1 }); let top = 0, tl = 0, inv = false; run(c, 30, t => { c.input.ab = 1; if (tl) { s.y = 0; return; } s.y = .75; top = Math.max(top, a.pos.y); if (a.roll > 2 || a.roll < -2) inv = true; if (inv && Math.abs(a.roll) < .5 && a.pitch > -.03) tl = t; }); out.loop = { s: f(tl), top: f(top - 1500), exitTas: f(a.tas), roll: f(a.roll * R), hdg: f(a.heading * R), pitch: f(a.pitch * R) };
// 7 bank hold hands-off after tap: bank 45 & 60
for (const b of [30, 60]) { reset(c, { pos: [0, 2600, 0], speed: 240, throttle: .8 }); run(c, 3, () => { s.x = a.roll * R < b - 10 ? .5 : 0; }); s.x = 0; const r0 = a.roll * R, h0 = a.pos.y, hd = a.heading; run(c, 15); out['bankHold' + b] = { r0: f(r0), r1: f(a.roll * R), dAlt: f(a.pos.y - h0), g: f(a.g, 2), degS: f((a.heading - hd) * R / 15), beta: f(a.beta * R, 2) }; }
// 8 taps
for (const ms of [80, 200, 400]) { reset(c, { pos: [0, 2600, 0], speed: 240 }); let k = 0; run(c, 2, t => { k = t < ms / 1000 ? Math.min(1, k + 5 / 60) : Math.max(0, k - 8 / 60); s.x = Math.pow(k, 1.4); }); s.x = 0; out['tapRoll' + ms] = f(a.roll * R); reset(c, { pos: [0, 2600, 0], speed: 240 }); k = 0; let g = 0; run(c, 2.5, t => { k = t < ms / 1000 ? Math.min(1, k + 3.5 / 60) : Math.max(0, k - 8 / 60); s.y = Math.pow(k, 1.4); g = Math.max(g, a.g); }); s.y = 0; out['tapPitch' + ms] = [f(Math.asin(a.gammaDir.y) * R), f(g)]; }
// 9 push, rudder
reset(c, { pos: [0, 3000, 0], speed: 240 }); let mg = 9; run(c, 1.5, () => { s.y = -1; mg = Math.min(mg, a.g); }); s.y = 0; out.push = f(mg, 2); reset(c, { pos: [0, 3000, 0], speed: 240 }); run(c, 3, () => { c.input.pedals = 1; }); out.rudder = { beta: f(a.beta * R, 1), dHdg: f(a.heading * R), roll: f(a.roll * R) }; c.input.pedals = 0;
// 10 framerate independence
const e = [30, 60, 144].map(hz => { reset(c, { pos: [0, 2600, 0], speed: 240 }); run(c, 4, t => { s.x = t < 1 ? .5 : 0; s.y = t > 1 && t < 3 ? .6 : 0; }, 1 / hz); return [f(a.pos.x), f(a.pos.y), f(a.pos.z), f(a.heading * R)]; }); out.fps = e;
for (const k in out) console.log(k, JSON.stringify(out[k]));
