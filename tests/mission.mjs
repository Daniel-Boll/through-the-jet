import { world, pilot, wrap, THREE } from './world.mjs';
const run = (name, opt = {}) => { const c = world(), a = c.ac, g = c.game; c.sys.director.attract(); for (let i = 0; i < 600; i++) c.tick(); c.view = opt.view || 'cockpit'; c.actions.start('mission'); c.actions.setView(opt.view || 'cockpit'); if (opt.noDefeat) c.noDefeat = true; let ph = '', T = 0, nan = false; const phases = [];
  for (; T < 900 && g.state !== 'complete'; T += 1 / 60) { if (g.phase !== ph) { ph = g.phase; phases.push(ph + '@' + g.time.toFixed(0)); }
    if (g.state === 'crashed') { if (Math.random() < .01) c.actions.restart(); } else if (opt.idle) {} else { const nav = c.waypoints[0].pos; let t = nav; pilot(c, t, 280);
      if (opt.bad && Math.floor(T) % 40 < 4) { c.input.bot.y = -1; c.input.bot.x = 1; }
      if (ph === 'drones') { if (c.view === 'cockpit') { const v = nav.clone().sub(a.pos).applyQuaternion(a.quat.clone().conjugate()).normalize(); c.head.yaw = Math.atan2(-v.x, -v.z); c.head.pitch = Math.asin(v.y); } if (c.weapons.inEnvelope && c.frame % 120 === 0) c.actions.fire(); }
      if (ph === 'threat' && c.hmd.warnings.some(w => w.type === 'missile') && c.frame % 40 === 0) c.actions.flare(); if (ph === 'home') { const d = nav.distanceTo(a.pos); if (d < 9000) pilot(c, new THREE.Vector3(nav.x - 250, 160, nav.z), 250); } }
    c.tick(); if (!Number.isFinite(a.pos.x + a.quat.w + c.worldCamera.position.x)) { nan = true; break; } }
  console.log('==', name, JSON.stringify({ state: g.state, phases, simS: Math.round(T), jets: g.jets, nan, result: g.result })); if (opt.log) console.log(c.log.join('\n')); c.actions.restart(); c.tick(); console.log('after restart', g.state, g.phase, g.score, g.jets); };
run('cockpit', { log: 1 }); run('chase', { view: 'chase' }); run('bad pilot', { bad: 1 }); run('never defeats missile', { noDefeat: 1, log: 1 }); run('idle player', { idle: 1, log: 1 });
