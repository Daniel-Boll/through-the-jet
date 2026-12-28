// Glue between Run's parts and the ctx.sys slots main.js calls every frame (owner: WP1).
// createSlots(ctx, parts) -> { slots, test }   parts = { course, collider, heights, world, pieces, rivals, fx, flight, camera, race, hud }
// test = window.__sim.run while the mode is active (see RUN.md).

export function createSlots(ctx, { course, collider, heights, world, pieces, rivals, fx, flight, camera, race, hud }) {
  const frame = course.frame(), bot = { x: 0, y: 0, yaw: 0, up: 0, down: 0 }, noop = () => {};
  const audio = ctx.sys.audio, probe = collider.track(), out = collider.result();
  let follow = false;

  // test pilot: aims at a point ahead on the line and brakes for the slowest of the next 450 m
  const { samples, DS, n } = course, slowest = s => { let v = 1e9; for (let d = 0; d <= 450; d += 30) v = Math.min(v, samples.speed[((s + d) / DS | 0) % n]); return v; };
  function steer() {
    const ac = ctx.ac; const S = flight.state.s, W = a => Math.atan2(Math.sin(a), Math.cos(a)), C = v => Math.max(-1, Math.min(1, v));
    course.at(S + 40, frame); const h0 = Math.atan2(frame.tan.x, -frame.tan.z); course.at(S + 160, frame);
    const dx = frame.pos.x - ac.pos.x, dz = frame.pos.z - ac.pos.z; let e = Math.atan2(dx, -dz) - ac.heading; e = W(e);
    course.at(S + 120, frame); const dh = W(Math.atan2(frame.tan.x, -frame.tan.z) - h0);
    // the flight model itself follows the ground and half of each bend; the pilot adds the rest
    bot.x = C(dh / 80 * 450 * .5 / .75 + e - flight.state.lat / 90); bot.y = C(.1 * Math.asin(frame.tan.y) / (Math.PI / 6) + (frame.floor + 30 - frame.tan.y * 120 - ac.pos.y) / 110);
    bot.down = ac.tas > slowest(S) * 1.03 ? 1 : 0; ctx.input.bot = bot;
  }

  // Run is flown from outside or from the cockpit, as the player likes (remembered). Paused and at the finish the player sits in the cockpit either
  // way, in front of the menu on its display, with the course outside. A crash is always seen from outside.
  const KEY = 'jet.run.view', real = { displays: ctx.sys.displays, cockpit: ctx.sys.cockpit, camera: ctx.sys.camera }, atGlass = () => ctx.game.state === 'paused' || ctx.game.state === 'complete';
  let inside = false, back = false; try { inside = localStorage.getItem(KEY) === 'cockpit'; } catch { /* storage blocked */ }
  const flown = () => inside && ctx.game.state === 'playing' && !ctx.ac.crashed;
  const view = () => {
    const want = atGlass() || flown() ? 'cockpit' : 'chase'; if (ctx.view === want) return;
    ctx.view = want; back = false; ctx.sys.input?.snap?.(0, 0);
    if (want === 'cockpit') real.camera.snap(); else { real.camera.frame(0); camera.snap(); }
    ctx.emit('viewcut');
  };
  const setView = v => { if (v !== 'cockpit' && v !== 'chase') return; inside = v === 'cockpit'; try { localStorage.setItem(KEY, v); } catch { /* storage blocked */ } view(); };
  const toggleView = () => { if (ctx.game.state === 'playing') setView(inside ? 'chase' : 'cockpit'); };
  // after the pause the eyes come back up from the display to the course
  const resume = () => { if (inside && ctx.view === 'cockpit') real.camera.leave(0, 0, .7); };
  const fly = dt => {
    flight.update(dt); if (ctx.view !== 'cockpit' || atGlass()) return;
    const want = !!ctx.input.raw?.lookBack; if (want !== back) { back = want; if (want) ctx.sys.input?.look?.(2.6, .04, 14); else ctx.sys.input?.look?.(0, 0, 14); } // over the shoulder
    real.camera.head(dt);
  };
  const over = (base, props) => Object.create(base, Object.fromEntries(Object.entries(props).map(([k, value]) => [k, { value }])));
  const glassOnly = part => over(part, { update(dt) { if (ctx.view === 'cockpit') part.update(dt); } });
  const slots = {
    terrain: { heightAt: heights.heightAt, normalAt: heights.normalAt, groundAt: heights.groundAt, update(dt) { view(); world.update(dt); } },
    flight: { state: flight.state, update: fly, reset: flight.reset },
    camera: Object.defineProperty(over(camera, {
      head(dt) { if (atGlass()) real.camera.head(dt); }, frameRect: (...a) => real.camera.frameRect(...a), glassMatrix: () => real.camera.glassMatrix(), leave: () => 0,
    }), 'atGlass', { get: atGlass }),
    director: { update(dt) { view(); if (follow) steer(); race.update(dt); view(); if (ctx.game.state === 'complete') real.camera.head(dt); } },
    entities: {
      get count() { return rivals.list.length + 1; }, reset() { rivals.reset(); },
      update(dt) { rivals.update(dt); pieces.update(dt); }, // main.js poses the player jet (ctx.ownWorld)
    },
    effects: { update: fx.update, reset: fx.reset, explode: fx.burst, flares: noop },
    clouds: { update: noop, render: noop, color: null },
    displays: glassOnly(real.displays), cockpit: glassOnly(real.cockpit),
    symbology: hud,
    // the fjord sound engine as it is, but Run flies low on purpose: hide the height from the "pull up" warning
    audio: audio && {
      start: () => audio.start(), play: n => audio.play(n), stats: () => audio.stats(), get engine() { return audio.engine; },
      update(dt) { const a = ctx.ac, h = a.altAGL; a.altAGL = 1e4; audio.update(dt); a.altAGL = h; },
    },
  };
  if (!audio) delete slots.audio;

  const test = {
    course, flight, race, collider,
    // jet at distance s (m), lat m right of centre, speed m/s, up m above the floor; the camera jumps with it
    place({ s = 0, lat = 0, speed = 450, up = 30 } = {}) { setView('chase'); ctx.view = 'chase'; ctx.head.yaw = ctx.head.pitch = 0; flight.reset(s, lat, speed, up); race.resync(); camera.snap(); fx.reset(); ctx.emit('viewcut'); },
    follow(on = true) { follow = !!on; if (!follow) ctx.input.bot = null; },
    state() {
      probe.i = -1; probe.moved = false; collider.query(probe, ctx.ac.pos, out);
      return { s: out.s, lat: out.lat, up: out.up, kind: out.kind, hit: out.hit, speed: ctx.ac.tas, heading: ctx.ac.heading * 180 / Math.PI, pitch: ctx.ac.pitch * 180 / Math.PI, boost: flight.state.boost, scraping: flight.state.scraping,
        time: race.progress.time, splits: race.progress.splits.slice(), place: race.progress.place, state: ctx.game.state, mode: ctx.game.mode };
    },
  };
  return { slots, test, view, toggleView, setView, resume };
}
