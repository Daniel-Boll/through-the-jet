// F-35A hero model, LODs, own-ship 'cockpit' variant and the target drone. Owner: aircraft.
// Contract: buildF35(ctx,{scene:'world'|'cockpit', variant}) -> THREE.Group in BODY frame with the PILOT EYE at origin (+X right, +Y up, -Z forward).
//  group.userData.set({throttle,afterburner,gear,elevatorL,elevatorR,rudder,flap[,lef,brake]}) animates it; call once per frame. Surfaces -1..1 (elevator + = trailing edge down, rudder + = right), gear/afterburner/throttle/flap 0..1.
//  'cockpit' = what the pilot sees of the own jet over the shoulder / below (no canopy, no cockpit interior).
//  livery (optional, Run mode): { uBase, uAcc, uTrim, uInk, uPat, uSdf } uniforms of f35_skin.liveryMat, plus `phase` (strobe offset). That instance gets
//  gloss paint instead of the grey skin, no military markings and no built-in plume (run/jets.js adds its own). Without it nothing changes.
//  buildDrone(ctx) -> Group, nose towards -Z, origin at the centre of gravity; userData.set({throttle}) optional.
import * as THREE from 'three';
import { Geo, buildAirframe, buildCanopy } from './f35_mesh.js';
import { bakeSkin, skinMat, liveryMat, partMat, glassMat, HEAT } from './f35_skin.js';
import { Parts, buildCockpit, buildEOTS, buildNozzle, buildGear, buildLights } from './f35_parts.js';
import { bakeAO } from './f35_ao.js';
import { buildPlume, buildHalos } from './f35_fx.js';
import { buildDecals } from './f35_decals.js';
import { WING, STAB, FIN, wHL, wHT, wMid, fH, finX, lerp, clamp, sstep, EYE_Y, EYE_ST } from './f35_shape.js';
export { buildDrone } from './f35_drone.js';

const body = (st, x, y) => new THREE.Vector3(x, y - EYE_Y, st - EYE_ST);
const mirrorOnly = G => { const m = new Geo(); m.p = G.p.map((v, i) => i % 3 ? v : -v); m.n = G.n.map((v, i) => i % 3 ? v : -v); m.t = G.t; m.h = G.h; m.c = G.c; for (let i = 0; i < G.i.length; i += 3) m.i.push(G.i[i], G.i[i + 2], G.i[i + 1]); return m; };
const hinge = (a, b) => ({ p: a, axis: b.clone().sub(a).normalize() });
const H = { // hinge lines, right side
  lef: hinge(body(wHL(WING.hx0), WING.hx0, wMid(WING.hx0)), body(wHL(WING.hx1), WING.hx1, wMid(WING.hx1))),
  flap: hinge(body(wHT(WING.fx0), WING.fx0, wMid(WING.fx0)), body(wHT(WING.fx1), WING.fx1, wMid(WING.fx1))),
  stab: { p: body(STAB.piv[0], 1.6, STAB.piv[1]), axis: new THREE.Vector3(1, 0, 0) },
  rudder: hinge(body(fH(0), finX(0), FIN.y0), body(fH(1), finX(1), FIN.y1)),
};
const cache = new WeakMap();
function shared(ctx) {
  let s = cache.get(ctx); if (s) return s; s = { geo: {}, mat: {}, tris: 0 };
  s.tex = bakeSkin(ctx); const w = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); w.needsUpdate = true; s.tex.ao = { value: w };
  cache.set(ctx, s); return s;
}
const memo = (o, k, f) => o[k] ||= f();
function moving(sh, key, G) { // right + left geometry around the hinge
  return memo(sh.geo, key, () => { const h = H[key], p = h.p; return [G.build([p.x, p.y, p.z]), mirrorOnly(G).build([-p.x, p.y, p.z])]; });
}
const mats = (ctx, sh, scene) => memo(sh.mat, scene, () => ({ skin: skinMat(ctx, sh.tex, scene), open: skinMat(ctx, sh.tex, scene, true), part: partMat(ctx, scene), glass: glassMat(ctx, scene), eots: glassMat(ctx, scene, { color: 0x24506c, a: .90, key: 'e' }) }));

// rest position of every painted vertex in body coordinates, also for the surfaces that are built around their hinge
function bodyAttribute(o) {
  const g = o.geometry; if (g.attributes.aBody) return;
  const p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { a[i * 3] = p.getX(i) + o.position.x; a[i * 3 + 1] = p.getY(i) + o.position.y; a[i * 3 + 2] = p.getZ(i) + o.position.z; }
  g.setAttribute('aBody', new THREE.BufferAttribute(a, 3));
}

export function buildF35(ctx, { scene = 'world', variant = scene === 'cockpit' ? 'cockpit' : 'full', livery = null } = {}) {
  const root = new THREE.Group(), sh = shared(ctx); let M = mats(ctx, sh, scene);
  if (livery) M = { ...M, skin: liveryMat(ctx, sh.tex, scene, livery), open: liveryMat(ctx, sh.tex, scene, livery, true) };
  const own = variant === 'cockpit', S = [];
  root.name = 'F35-' + variant;
  const mesh = (g, m, par, sh2 = scene === 'world') => { const o = new THREE.Mesh(g, m); o.castShadow = sh2; o.receiveShadow = scene === 'world'; par.add(o); return o; };
  const uL = { value: new THREE.Vector4() }, uN = { uNz: { value: 0 }, uGlow: { value: new THREE.Color() }, uHot: { value: 1 } };
  const lightMat = partMat(ctx, scene, { key: 'light', u: { uI: uL }, v: 'uniform vec4 uI;varying float vI;', vb: 'vI=uI[int(aRM.x+.5)];', f: 'varying float vI;', edit: [['float roughnessFactor=vRM.x;', 'float roughnessFactor=.35;'], ['#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vColor.rgb*vI;']] });

  // ---- hero level
  const hero = new THREE.Group(), k = own ? 'c' : 'h', air = memo(sh.geo, 'air' + k, () => { const a = buildAirframe(own ? .8 : 1, { cockpit: own }); for (const n of ['lef', 'flap', 'stab', 'rudder']) moving(sh, n, a[n]); return a.body.build(); });
  if (!sh.ao) { sh.ao = 1; const off = n => sh.geo[n].map((g, i) => ({ g, p: new THREE.Vector3(i ? -H[n].p.x : H[n].p.x, H[n].p.y, H[n].p.z) })), full = own ? buildAirframe(1).body.build() : air; sh.tex.ao.value = bakeAO(ctx, [{ g: full }, ...['lef', 'flap', 'stab', 'rudder'].flatMap(off)]); if (own) full.dispose(); }
  const skin = mesh(air, M.skin, hero), mv = {};
  for (const n of ['lef', 'flap', 'stab', 'rudder']) mv[n] = sh.geo[n].map((g, i) => { const o = mesh(g, M.skin, hero), p = H[n].p; o.position.set(i ? -p.x : p.x, p.y, p.z); o.userData.axis = H[n].axis.clone(); if (i) { if (n === 'rudder') o.userData.axis.x *= -1; else { o.userData.axis.y *= -1; o.userData.axis.z *= -1; } } return o; });
  const lights = memo(sh.geo, 'lights', () => { const l = buildLights(); return { g: l.geo.build(), spots: l.spots }; }); mesh(lights.g, lightMat, hero, false);
  const dec = memo(sh.geo, 'decal', () => buildDecals(ctx)); { const m = memo(sh.mat, 'dec' + scene, () => dec.material(ctx, scene)), dg = own ? memo(sh.geo, 'decalOwn', () => buildDecals(ctx, true).geo) : dec.geo; const d = mesh(dg, m, hero, false); d.renderOrder = 2; d.visible = !livery; }
  let gear = null, plume = null, noz = null, lod = null;
  if (own) root.add(hero);
  else {
    const can = memo(sh.geo, 'can', () => { const c = buildCanopy(1), e = buildEOTS(1); return { glass: c.glass.build(), frame: c.frame.build(), pit: buildCockpit(1).build(), eg: e.glass.build(), ef: e.frame.build(), noz: buildNozzle(1).build() }; });
    mesh(can.pit, M.part, hero); mesh(can.frame, M.skin, hero); mesh(can.ef, M.part, hero, false); mesh(can.eg, M.eots, hero, false).renderOrder = 3; const gl = mesh(can.glass, M.glass, hero, false); gl.renderOrder = 4; gl.receiveShadow = false;
    const nm = partMat(ctx, scene, { key: 'noz', side: THREE.FrontSide, u: uN, v: 'uniform float uNz;varying float vGl;', vb: '{vec2 c=vec2(0.,-.80);transformed.xy=c+(transformed.xy-c)*(1.+uNz*uv.x);}vGl=uv.y;', f: 'varying float vGl;uniform vec3 uGlow;uniform float uHot;', edit: [['#include <emissivemap_fragment>', 'totalEmissiveRadiance+=uGlow*vGl*vGl;']], heat: 'vHA.x*uHot' });
    noz = mesh(can.noz, nm, hero);
    // gear, built on first use of the shared cache, hidden until extended
    const gg = memo(sh.geo, 'gear', () => { const g = buildGear(), o = {}; for (const n in g) { const p = g[n].pivot, piv = p ? [p.x, p.y, p.z] : null; o[n] = { p, r: g[n].geo.build(piv), l: piv ? mirrorOnly(g[n].geo).build([-p.x, p.y, p.z]) : null }; } return o; });
    gear = new THREE.Group(); hero.add(gear); const put = (n, left) => { const o = mesh(left ? gg[n].l : gg[n].r, M.part, gear), p = gg[n].p; if (p) o.position.set(left ? -p.x : p.x, p.y, p.z); return o; };
    gear.userData = { nose: put('nose'), main: [put('main'), put('main', true)], dn: [put('doorN'), put('doorN', true)], dm: [put('doorM'), put('doorM', true)] }; put('bay'); gear.visible = false;
    // the open-bay skin and gear are compiled at boot through this never-drawn mesh, so lowering the gear does not hitch
    const pre = mesh(memo(sh.geo, 'nil', () => new Parts().box(new THREE.Vector3(), [.01, .01, .01], [0, 0, 0], [0, 0, 0]).build()), M.open, hero, false); pre.visible = false;
    // ---- mid and far levels: rigid
    const low = (q, name) => { const g = new THREE.Group(), G = memo(sh.geo, name, () => { const c = buildCanopy(q), n = buildNozzle(.3); return { air: buildAirframe(q, { solid: true }).body.build(), glass: c.glass.build(), frame: c.frame.build(), noz: n.build(), pit: q > .3 ? buildCockpit(.3).build() : null }; }); mesh(G.air, M.skin, g); mesh(G.frame, M.skin, g); mesh(G.noz, nm, g); if (G.pit && !livery) mesh(G.pit, M.part, g); const gl2 = mesh(G.glass, M.glass, g, false); gl2.renderOrder = 4; mesh(lights.g, lightMat, g, false); if (q > .3 && !livery) { mesh(dec.geo, sh.mat['dec' + scene], g, false).renderOrder = 2; mesh(can.ef, M.part, g, false); mesh(can.eg, M.eots, g, false).renderOrder = 3; } return g; };
    lod = new THREE.LOD(); lod.addLevel(hero, 0); lod.addLevel(low(.42, 'mid'), 85, .06); lod.addLevel(low(.2, 'far'), 450, .06); root.add(lod);
    plume = buildPlume(ctx, scene, { r: .43, len: 8.5, y: -.80, z: 14.0 - EYE_ST }); plume.mesh.visible = !livery; root.add(plume.mesh); root.add(buildHalos(ctx, scene, lights.spots, uL));
  }

  // ---- animation
  const st = { el: 0, er: 0, ru: 0, fl: 0, fr: 0, lf: 0, nz: 0, ab: 0, th: .6, gr: -1 }; let first = true, phase = own ? 0 : livery ? livery.phase || 0 : Math.random();
  const ap = (t, r) => first ? 1 : 1 - Math.exp(-r * Math.max(ctx.dt || 0, 0));
  const spin = (o, a) => o.quaternion.setFromAxisAngle(o.userData.axis, a);
  root.userData.set = o => {
    const el = o.elevatorL || 0, er = o.elevatorR || 0, ab = clamp(o.afterburner || 0, 0, 1), th = o.throttle ?? .6, ge = clamp(o.gear || 0, 0, 1), roll = clamp((el - er) * .8, -1, 1), pull = clamp(-(el + er) * .5, -1, 1), flap = Math.max(o.flap || 0, ge * .55), f = ap(0, 16), s = ap(0, 6);
    st.el += (el - st.el) * f; st.er += (er - st.er) * f; st.ru += ((o.rudder || 0) - st.ru) * f; st.fl += (flap * .42 + roll * .30 + Math.max(0, pull) * .06 - st.fl) * f; st.fr += (flap * .42 - roll * .30 + Math.max(0, pull) * .06 - st.fr) * f; st.lf += ((o.lef ?? clamp(flap * .5 + Math.max(0, pull) * .45, 0, 1)) * .42 - st.lf) * s;
    st.ab += (ab - st.ab) * ap(0, 9); st.th += (th - st.th) * ap(0, 4); st.nz += (Math.max(ab * .30, sstep(.45, .1, th) * .20) - st.nz) * s; first = false;
    spin(mv.stab[0], clamp(st.er, -1.3, 1.3) * .38); spin(mv.stab[1], clamp(st.el, -1.3, 1.3) * .38); spin(mv.rudder[0], st.ru * .40); spin(mv.rudder[1], st.ru * .40);
    spin(mv.flap[0], st.fr); spin(mv.flap[1], st.fl); spin(mv.lef[0], -st.lf); spin(mv.lef[1], -st.lf);
    const n = ctx.U.uNight.value, t = ctx.time + phase, fl = t % 1.1, b = fl < .10 ? Math.sin(fl / .10 * Math.PI) : 0, sf = t % 1.6, sb = sf < .05 || (sf > .14 && sf < .19) ? 1 : 0;
    uL.value.set(lerp(.0, .11, n), lerp(1.1, .9, n), b * lerp(2.6, 1.6, n), sb * lerp(3, 2.2, n));
    if (own) return;
    uN.uNz.value = st.nz; uN.uHot.value = lerp(.55, .85, st.th) + st.ab * .5; const gn = st.ab * lerp(1, .2, n), g0 = st.th * st.th * lerp(.03, .012, ctx.U.uNight.value); uN.uGlow.value.setRGB(g0 + gn * 5.5, g0 * .26 + gn * 2.3, g0 * .05 + gn * .75);
    plume.u.uAB.value = st.ab; plume.u.uGain.value = lerp(1, .13, n); plume.u.uThr.value = st.th; plume.u.uRe.value = .40 * (1 + st.nz) * 1.0;
    if (ge !== st.gr) { st.gr = ge; const on = ge > .004; gear.visible = on; skin.material = on ? M.open : M.skin; if (on) { const D = sstep(0, .35, ge), L = sstep(.22, 1, ge), U = gear.userData; U.nose.rotation.x = (1 - L) * 1.62; for (let i = 0; i < 2; i++) { const s2 = i ? -1 : 1; U.main[i].rotation.set((1 - L) * 1.50, 0, (1 - L) * -.30 * s2); U.dn[i].rotation.z = D * 1.55 * s2; U.dm[i].rotation.z = D * 1.75 * s2; } } }
    if (root === ctx.ownWorld) sunShadow(ctx, root);
  };
  if (livery) root.traverse(o => { if (o.isMesh && (o.material === M.skin || o.material === M.open)) bodyAttribute(o); });
  root.userData.livery = !!livery; root.userData.lod = lod; root.userData.set({ throttle: .6 }); first = true;
  if (scene === 'world') initShadow(ctx);
  return root;
}

// Self-shadowing of the player's jet. Only casters near the frustum are drawn; when the jet is hidden the last map is simply left behind.
function initShadow(ctx) { const L = ctx.worldSun; if (!L || L.userData.f35) return; L.userData.f35 = true; L.castShadow = true; const s = L.shadow, c = s.camera; c.left = c.bottom = -10; c.right = c.top = 10; c.near = 1; c.far = 60; s.mapSize.set(2048, 2048); s.bias = -.0006; s.normalBias = .012; s.radius = 1.6; s.autoUpdate = false; s.needsUpdate = false; }
const sp = new THREE.Vector3();
function sunShadow(ctx, g) {
  const L = ctx.worldSun; if (!L) return; L.shadow.needsUpdate = g.visible; if (!g.visible) return;
  // the racing jet flies a few metres up: reach further down the light so that its shadow lands on the snow
  const far = g.userData.livery ? 220 : 60, c = L.shadow.camera; if (c.far !== far) { c.far = far; c.updateProjectionMatrix(); L.shadow.bias = -.0006 * 59 / (far - 1); }
  sp.set(0, -1, 5).applyQuaternion(g.quaternion).add(g.position); L.position.copy(sp).addScaledVector(ctx.U.uKeyDir.value, 30); L.target.position.copy(sp); L.target.updateMatrixWorld(); L.updateMatrixWorld();
}
void HEAT;
