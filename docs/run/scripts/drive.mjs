// More honest players. node drive2.mjs <keys|stick> <sharp|mid|slow> : 3 laps each, different seeds. Counts what happens and where.
import { open } from './lib.mjs'; const { b, p, err } = await open(320, 200, '&q=low'); const [mode, who] = process.argv.slice(2);
const res = await p.evaluate(async ([mode, who]) => {
  const c = window.__ctx, r = window.__sim.run, co = r.course, F = co.frame(), KT = .514444; let ev = [];
  for (const n of ['run:miss', 'run:crash', 'run:off']) c.on(n, e => ev.push([n.slice(4), r.state().s | 0, e?.what||'', e?.into?.toFixed(2)||'', e?.depth?.toFixed(1)||'', r.state().lat|0, r.state().up|0]));
  const held = {}, key = (k, on) => { if (!!held[k] === !!on) return; held[k] = !!on; window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: k, bubbles: true })); }, W = a => Math.atan2(Math.sin(a), Math.cos(a)), C = v => Math.max(-1, Math.min(1, v));
  const P = { sharp: { react: .15, tick: .05, noise: .01, brake: 1.03 }, mid: { react: .22, tick: .08, noise: .03, brake: 1.0 }, slow: { react: .32, tick: .12, noise: .05, brake: .92 } }[who]; let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows = []; for (const sd of [11, 222, 3333]) { ev = []; seed = sd; for (const k in held) key(k, 0); r.follow(false); c.input.bot = null; r.race.start({ laps: 1 }); r.race.skip(); let next = 0, q = [], scr = 0, i = 0, nz = 0; const lat = [];
    for (; i < 60 * 95 && c.game.state === 'playing'; i++) { const t = i / 60, S = r.flight.state, v = Math.max(320, c.ac.tas), pos = c.ac.pos;
      if (t >= next) { next = t + P.tick; nz += (rnd() - .5) * P.noise - nz * .2; const hv = Math.atan2(S.velDir.x, -S.velDir.z), gv = Math.asin(S.velDir.y);
        // where the jet will be when the hand moves, then the turn rate that meets the line about 0.7 s on from there
        const px = pos.x + S.velDir.x * v * P.react, pz = pos.z + S.velDir.z * v * P.react; co.at(S.s + v * (P.react + .7), F); const dx = F.pos.x - px, dz = F.pos.z - pz, e = W(Math.atan2(dx, -dz) - hv) + nz, rate = 2 * e / .7; // rad/s
        const x = C(rate / (46 * Math.PI / 180)), g = Math.atan2(F.floor + 30 - (pos.y + S.velDir.y * v * P.react), Math.hypot(dx, dz)), y = C(g / (38 * Math.PI / 180)); let slow = 1e9; for (let d = 0; d <= 380; d += 40) slow = Math.min(slow, co.samples.speed[((S.s + d) / co.DS | 0) % co.n]);
        q.push([t + P.react, x, y, c.ac.tas > slow * P.brake]); }
      let act = null; while (q.length && q[0][0] <= t) act = q.shift(); if (act) window.__act = act; const a = window.__act || [0, 0, 0, 0];
      if (mode === 'stick') c.input.bot = { x: Math.sign(a[1]) * Math.pow(Math.abs(a[1]), 1), y: a[2], yaw: 0, up: 0, down: a[3] ? 1 : 0 };
      else { const kx = c.input.stick.x, ky = c.input.stick.y; key('KeyD', a[1] > .1 && kx < a[1]); key('KeyA', a[1] < -.1 && kx > a[1]); key('KeyS', a[2] > .06 && ky < a[2]); key('KeyW', a[2] < -.06 && ky > a[2]); key('Space', a[3]); }
      window.__sim.step(1); const s = r.state(); scr += s.scraping ? 1 : 0; lat.push(Math.abs(s.lat)); }
    lat.sort((a, b) => a - b); const n = k => ev.filter(e => e[0] === k).length; rows.push({ time: +r.race.progress.time.toFixed(1), clock: +(i / 60).toFixed(1), st: c.game.state, miss: n('miss'), crash: n('crash'), off: n('off'), scrape_s: +(scr / 60).toFixed(2), lat95: lat[lat.length * .95 | 0] | 0, ev: ev.map(e => e.join('@')).join(' ') }); }
  return rows; }, [mode, who]);
for (const l of res) console.log(mode, who, JSON.stringify(l)); if (err.length) console.log(err); await b.close();
