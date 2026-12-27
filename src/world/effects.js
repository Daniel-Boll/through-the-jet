// effects: missiles, flares, explosions, smoke, vapour, contrails, spray. Everything writes heat. See fx_*.js for the parts.
// create(ctx) -> { update(dt), reset(),
//   fireAim9x({pos,vel,quat,targetId}?) -> id|null   all fields optional (defaults: from the jet's wing stations along its nose)
//   launchThreat({pos}?) -> id|null                  defaults to the launch vehicle; guides on the player, reaches him in about 9-12 s
//   flares()                                         one press = a salvo of 4 (two pairs); weapons.js owns the count
//   explode(pos, size)                               size = fireball radius in metres (default 14) }
// Events: aim9Fire{id,targetId,pos} splash{id} explosion{pos,size} flare{pos} missileLaunch{id,pos,dir} missileDefeated{id,how,pos} playerHit{id,pos,dist}.
// Missile tracks carry .tti (s, 99 = opening), .targetId, .launchPos and (threats) .confusion 0..1.
import * as THREE from 'three';
import { createFxCore, createTrails } from './fx_core.js';
import { createBlast } from './fx_blast.js';
import { createMissiles } from './fx_missiles.js';
import { createVapour, createStreaks } from './fx_vapour.js';

const CLS = { aim: 0, sam: 1, flare: 2, debris: 3, vortex: 4, contrail: 5, spray: 6 };
const SPR = { head: 14, life: 3.4, s0: .5, grow: 2.6, tau: 1.1, spread: .5, dens: .36, thin: 1.25, r: .86, g: .89, b: .91, erode0: .45, erode1: .95, erodeT: 1.2, heat0: .37, heatT: 90, turb: .5, wind: 1.4, lump: 5 };
const TIP = { life: .95, s0: .034, grow: .085, tau: .5, spread: .015, dens: 6.5, thin: 1.3, r: .95, g: .96, b: .98, erode0: 0, erode1: .55, erodeT: .5, heat0: .48, heatT: 9, turb: .35, wind: 3, lump: 5, fadeIn: .015 };
const CON = { life: 80, s0: 1.1, grow: 9, tau: 26, spread: .35, dens: .34, thin: .75, r: .96, g: .97, b: 1, erode0: .1, erode1: .7, erodeT: 22, heat0: .8, heatT: 1.2, turb: .5, wind: 1, lump: .5, fadeIn: .3 };

export function create(ctx) {
  const lowQ = ctx.quality === 'low', core = createFxCore(ctx, lowQ ? 2600 : 5200), trails = createTrails(ctx, core, [[4, 250], [3, 340], [24, 44], [44, 26], [4, 110], [2, 200], [3, 110]]);
  const pl = new THREE.PointLight(0xffffff, 0, 0, 2); ctx.worldScene.add(pl); let plW = 0; const lum = new THREE.Vector3();
  // radiance rgb of a source with the given range: lights nearby smoke, and the strongest one (at the player) lights solid objects through one PointLight
  const light = (x, y, z, r, g, b, range) => { core.light(x, y, z, r, g, b, range); const p = ctx.view === 'chase' ? ctx.ac.pos : ctx.worldCamera.position, w = (r + g + b) * range * range / (range * range * 4 + (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2); if (w > plW) { plW = w; pl.position.set(x, y, z); const k = range * range * 1.1; lum.set(r * k, g * k, b * k); } };
  const blast = createBlast(ctx, core, trails, light, lowQ ? 700 : 1500, CLS.debris), msl = createMissiles(ctx, core, trails, blast, light, CLS);
  const vapOwn = createVapour(ctx, core.noise, false), vapIn = createVapour(ctx, core.noise, true), vapWing = createVapour(ctx, core.noise, false), streaks = createStreaks(ctx, lowQ ? 120 : 280);
  const v = new THREE.Vector3(), w = new THREE.Vector3(), tl = new THREE.Vector3(), tr = new THREE.Vector3(), last = new THREE.Vector3(1e9, 0, 0), SS = THREE.MathUtils.smoothstep, cl = THREE.MathUtils.clamp;
  const jets = [0, 1].map(() => ({ l: null, r: null, c: null, sheet: 0, vort: 0, cone: 0, tip: 0, last: new THREE.Vector3(1e9, 0, 0) })); const mist = [null, null, null]; const mistEnd = () => { for (let i = 0; i < 3; i++) if (mist[i]) { trails.end(mist[i]); mist[i] = null; } }; let sprayAcc = 0, cloud = 0;
  const humidity = y => cl(.35 + .45 * Math.exp(-y / 3200) + .25 * ctx.env.cloudCover * Math.exp(-(((y - 1900) / 1500) ** 2)) + cloud * .5, 0, 1);

  function jetFx(j, pos, quat, vel, g, aoa, mach, tas, dt) {
    if (j.last.distanceToSquared(pos) > 250000) { trails.end(j.l); trails.end(j.r); trails.end(j.c); j.l = j.r = j.c = null; } j.last.copy(pos);
    const hum = humidity(pos.y), thr = 7.2 - 4.2 * hum, ga = Math.abs(g), k = 1 - Math.exp(-dt * 7), dens = Math.exp(-pos.y / 9000), fast = SS(tas, 90, 170);
    const sheet = SS(g + SS(aoa, .22, .5) * 3, thr, thr + 4.2) * fast * dens, vort = SS(g + SS(aoa, .18, .42) * 4, thr - 1.3, thr + 2.2) * fast, tip = SS(ga, thr - 1.8, thr + 2.6) * fast, cone = SS(mach, .935, .975) * (1 - SS(mach, 1.02, 1.09)) * SS(hum, .5, .78);
    j.sheet += (sheet - j.sheet) * k; j.vort += (vort - j.vort) * k; j.tip += (tip - j.tip) * k; j.cone += (cone * (.8 + .2 * Math.sin(core.time * 9.1) * Math.sin(core.time * 5.3)) - j.cone) * k * .8;
    tl.set(-5.31, -.72, 8.1).applyQuaternion(quat).add(pos); tr.set(5.31, -.72, 8.1).applyQuaternion(quat).add(pos);
    if (j.tip > .02) { j.l ||= trails.alloc(CLS.vortex, TIP); j.r ||= trails.alloc(CLS.vortex, TIP); const s = .7 + .8 * j.tip; trails.emit(j.l, tl.x, tl.y, tl.z, 0, -2, 0, 5, s, j.tip, 1); trails.emit(j.r, tr.x, tr.y, tr.z, 0, -2, 0, 5, s, j.tip, 1); } else if (j.l || j.r) { trails.end(j.l); trails.end(j.r); j.l = j.r = null; }
    const cz = SS(pos.y, 7900, 9200) * (1 - SS(pos.y, 14500, 16500)); if (cz > .02 && tas > 100) { j.c ||= trails.alloc(CLS.contrail, CON); v.set(0, -.8, 14).applyQuaternion(quat).add(pos); trails.emit(j.c, v.x, v.y, v.z, vel.x * .02, vel.y * .02 - .6, vel.z * .02, 42, 1, cz, 1); } else if (j.c) { trails.end(j.c); j.c = null; }
  }
  function spray(dt) { // rooster tail and mist torn off the sea under a very low, fast jet
    const a = ctx.ac, h = Math.max(1, a.pos.y), k = a.crashed || h > 42 ? 0 : Math.pow(1 - h / 42, 1.3) * SS(a.tas, 110, 240); if (k < .02 || (ctx.sys.terrain?.heightAt(a.pos.x, a.pos.z) ?? 0) > .5) { sprayAcc = 0; mistEnd(); return; }
    sprayAcc += dt * 120 * k; v.set(a.vel.x, 0, a.vel.z).normalize(); w.set(-v.z, 0, v.x);
    for (let i = 0; i < 3; i++) { mist[i] ||= trails.alloc(CLS.spray, SPR); const s = i - 1, o = s * (2.2 + h * .16), d = 6 + h * .7 + (s ? 0 : 6); trails.emit(mist[i], a.pos.x - v.x * d + w.x * o, .35, a.pos.z - v.z * d + w.z * o, a.vel.x * .12 + w.x * s * 6, s ? 1.6 : 3.4, a.vel.z * .12 + w.z * s * 6, 9, .8 + .5 * k, k * (s ? 1 : .7), 1); }
    while (sprayAcc > 1) { sprayAcc--; const s = Math.random() < .5 ? -1 : 1, d = Math.random() * a.tas * dt + 2 + h * .6, tail = Math.random() < .3, o = s * (tail ? Math.random() * 1.5 : 1.6 + Math.random() * (2.2 + h * .2)), x = a.pos.x - v.x * d + w.x * o, z = a.pos.z - v.z * d + w.z * o, up = (tail ? 7 + 9 * Math.random() : 2 + Math.random() * 6) * (.4 + .6 * k), sp = s * (tail ? 1 : 3 + 7 * Math.random()), fw = .25 + .3 * Math.random();
      blast.puff(x, .2, z, a.vel.x * fw + w.x * sp, up, a.vel.z * fw + w.z * sp, 1 + Math.random() * 1.3, .35, 1.1 + Math.random() * 1.5, .13 * (.35 + .65 * k), 1.9, -5.5, .86, .89, .91, 0, 0, 1, 0, .36, .9); }
  }
  const api = {
    core, trails, blast, msl, jets,
    fireAim9x: o => msl.fireAim9x(o), launchThreat: o => msl.launchThreat(o), flares: () => msl.flares(),
    explode(pos, size = 14) { size = Math.max(2, size); blast.explode(pos.x, pos.y, pos.z, size, 0, 0, 0, Math.round(4 + size * .5)); ctx.emit('explosion', { pos: pos.clone ? pos.clone() : new THREE.Vector3(pos.x, pos.y, pos.z), size }); },
    reset() { mist.fill(null); msl.clear(); blast.clear(); trails.clear(); for (const j of jets) { j.l = j.r = j.c = null; j.sheet = j.vort = j.tip = j.cone = 0; } pl.intensity = 0; },
    update(rdt) {
      const dt = ctx.paused ? 0 : rdt, a = ctx.ac; core.time += dt; core.begin(dt); plW = 0; cloud = ctx.sys.clouds?.densityAt?.(a.pos) || 0;
      if (dt > 0) jetFx(jets[0], a.pos, a.quat, a.vel, a.g, a.aoa, a.mach, a.tas, dt);
      const E = ctx.sys.entities?.wing; if (dt > 0 && E) jetFx(jets[1], E.pos, E.quat, E.vel, E.g, E.aoa, E.mach, E.tas, dt);
      if (dt > 0) spray(dt); msl.update(dt); blast.update(dt); trails.update(dt); core.end();
      const o = jets[0], n = jets[1], ck = ctx.view === 'cockpit', t = core.time; vapOwn.update(!ck, a.pos, a.quat, o.sheet, o.vort, o.cone, t); vapIn.update(ck, a.pos, a.quat, o.sheet, o.vort, o.cone, t); if (E) vapWing.update(true, E.pos, E.quat, n.sheet, n.vort, n.cone, t + 3.7);
      if (plW > 1e-4) { const m = Math.max(lum.x, lum.y, lum.z); pl.color.setRGB(lum.x / m, lum.y / m, lum.z / m); pl.intensity = m; } else pl.intensity = 0;
      streaks.update(cl(.2 * SS(a.pos.y, 6500, 10500) + .3 * cloud + .07 * SS(a.tas, 230, 330), 0, .4) * SS(a.tas, 100, 220), a.vel, core.pix);
    },
  };
  return api;
}
