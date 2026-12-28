// fully hands off from the canyon entrance on, many start offsets: how far do the walls carry the jet?
import { open } from './lib.mjs'; const { b, p, err } = await open(320, 200, '&q=low');
const res = await p.evaluate(() => { const c = window.__ctx, r = window.__sim.run, rows = []; let ev = []; for (const n of ['run:crash', 'run:off']) c.on(n, () => ev.push(n)); r.follow(false); c.input.bot = { x: 0, y: 0, yaw: 0, up: 0, down: 0 };
  for (const s of [16300, 16600, 16900, 17200, 17500, 17800, 18100]) for (const lat of [-20, 0, 20]) { r.race.start({ laps: 1 }); r.race.skip(); r.place({ s, speed: 450, up: 30, lat }); ev = []; let t = 0, hits = 0, was = 0, scr = 0, st = r.state(), last = s, turn = 0, h0 = st.heading;
    const vd = () => { const v = r.flight.state.velDir; return Math.atan2(v.x, -v.z); }; const hd = vd();
    for (; t < 8 && !ev.length && last < 19250; t += 1 / 60) { window.__sim.step(1); st = r.state(); if (!ev.length) { last = st.s; turn = vd() - hd; } if (st.scraping && !was) hits++; was = st.scraping; scr += st.scraping ? 1 / 60 : 0; }
    turn = Math.atan2(Math.sin(turn), Math.cos(turn)) * 180 / Math.PI; rows.push(`s${s} lat${lat} flew ${last - s | 0} m, ${t.toFixed(2)} s, ${ev[0] || 'alive'}, wall touches ${hits}, scraping ${scr.toFixed(2)} s, heading turned by walls ${turn.toFixed(0)} deg, lat ${st.lat | 0}`); }
  return rows; }); console.log(res.join('\n')); if (err.length) console.log(err); await b.close();
