// F-35A cockpit seen from the pilot's eye. create(ctx)->{update(dt), group}. Body frame, eye at origin (+X right, +Y up, -Z forward).
// Draws: static mesh, engraved panels, skinned moving mesh (controls + pilot limbs), display glass, canopy. All share parts_mat.js lighting.
import * as THREE from 'three';
import { Builder, rng, V } from './parts_geo.js';
import { bakeDetail, bakePrints, bakeScratches, bakeVisibility } from './parts_tex.js';
import { makeUniforms, uber, screenMat } from './parts_mat.js';
import { Panels } from './parts_panels.js';
import { buildTub, PCD_POS, PCD_TILT } from './parts_tub.js';
import { buildPanels, buildControls, BONE, PIVOT } from './parts_controls.js';
import { buildCanopy } from './parts_canopy.js';
import { buildPilot } from './pilot.js';

export function create(ctx) {
  const t0 = performance.now(), log = {}, mark = n => { log[n] = +(performance.now() - t0).toFixed(0); }, rand = rng(35), group = new THREE.Group(); ctx.cockpitScene.add(group);
  const low = ctx.quality === 'low'; const S = new Builder(), K = new Builder(true), P = new Panels(S, rand);
  buildTub(S, P, rand); mark('tub'); buildPanels(S, P); buildControls(S, K, rand); mark('controls'); const pilot = buildPilot(S, K, P, rand); mark('pilot');
  const tex = { detail: bakeDetail(ctx, low ? 512 : 1024), prints: bakePrints(rand), scratch: bakeScratches(rand) }; mark('tex'); const pan = P.bake(ctx, low ? 2048 : 4096, low ? 1024 : 2048); mark('atlas');
  const sg = S.build(), kg = K.build(); mark('merge'); tex.vis = bakeVisibility(ctx, [sg, kg, pan.geo]); mark('visibility');
  const U = makeUniforms(ctx, tex); U.tPA.value = pan.A; U.tPB.value = pan.N;
  const add = (m, cast, order) => { m.frustumCulled = false; m.castShadow = cast; m.receiveShadow = true; m.renderOrder = order; group.add(m); return m; };
  const stat = add(new THREE.Mesh(sg, uber(ctx, U, { key: 'static' })), true, 2); add(new THREE.Mesh(pan.geo, uber(ctx, U, { panel: true, key: 'panel' })), false, 1);
  // moving parts: flat skeleton, every bone lives in body space with its bind pivot
  const bones = [], piv = []; for (const k in BONE) { const b = new THREE.Bone(); b.position.copy(PIVOT[k] || pilot.pivot[k] || V()); bones[BONE[k]] = b; piv[BONE[k]] = b.position.clone(); }
  const sk = add(new THREE.SkinnedMesh(kg, uber(ctx, U, { key: 'skin' })), true, 0); for (const b of bones) sk.add(b); sk.updateMatrixWorld(true); sk.bind(new THREE.Skeleton(bones), sk.matrixWorld);
  // display glass: PCD + standby in one draw
  const scr = new THREE.BufferGeometry(), sp = [], sn = [], su = [], si = [], quad = (pos, tilt, w, h, z, u0) => { const m = new THREE.Matrix4().makeRotationX(-tilt).setPosition(...pos), n = V(0, 0, 1).transformDirection(m), b = sp.length / 3; for (const [a, c] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const v = V((a - .5) * w, (c - .5) * h, z).applyMatrix4(m); sp.push(v.x, v.y, v.z); sn.push(n.x, n.y, n.z); su.push(a + u0, c); } si.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  quad(PCD_POS, PCD_TILT, .508, .2032, .0046, 0); { const m = new THREE.Matrix4().makeRotationX(-.274).setPosition(.0452, -.5125, -.4685), c = V(0, .0085, 0).applyMatrix4(m); quad([c.x, c.y, c.z], .274, .062, .062, .0062, 2); }
  scr.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); scr.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3)); scr.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2)); scr.setIndex(si);
  const smat = screenMat(ctx, U, tex); add(new THREE.Mesh(scr, smat), false, 3); const glass = buildCanopy(ctx, U, tex); group.add(glass);
  // the pilot's own helmet: never drawn (the eye is inside it) but it shades the panel, chest and headbox
  const hm = new THREE.Mesh(new THREE.SphereGeometry(.142, 24, 16), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); hm.position.set(0, .02, .085); hm.scale.set(.92, 1.08, 1.05); hm.castShadow = true; hm.frustumCulled = false; hm.renderOrder = -1; group.add(hm);
  mark('total'); const stats = { ms: log, tris: { static: S.tris, moving: K.tris, panels: P.B.tris, glass: glass.geometry.index.count / 3 }, atlasPxPerMm: +P.scale.toFixed(2), cnt: [S.cnt, K.cnt] };

  const st = { x: 0, y: 0, p: 0, t: ctx.ac.throttle, g: ctx.ac.gear }, q = new THREE.Quaternion(), qi = new THREE.Quaternion(), e = new THREE.Euler(), gv = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.1, .27, 0, 'YXZ')), gi = gv.clone().invert(), ax = V(1, 0, 0), D6 = 6 * Math.PI / 180, B = bones, pose = { stick: B[BONE.stick], throttle: B[BONE.throttle] };
  function update(dt) {
    const a = ctx.ac, k = 1 - Math.exp(-dt * 18), kt = 1 - Math.exp(-dt * 9), n = ctx.U.uNight.value; st.x += (a.stick.x - st.x) * k; st.y += (a.stick.y - st.y) * k; st.p += (a.pedals - st.p) * k; st.t += (a.throttle - st.t) * kt;
    st.g += Math.sign(a.gear - st.g) * Math.min(Math.abs(a.gear - st.g), dt * 3); const moving = a.gear > .01 && a.gear < .99 ? 1 : 0;
    pose.stick.quaternion.setFromEuler(e.set(st.y * D6 * 1.6, 0, -st.x * D6 * 1.6)); pose.throttle.position.z = -.10 - .229 * st.t;
    q.setFromAxisAngle(ax, (st.g - .5) * 1.0); B[BONE.gear].quaternion.copy(gv).multiply(q).multiply(gi);
    const pl = st.p * .2; B[BONE.pedL].quaternion.setFromAxisAngle(ax, -pl); B[BONE.pedR].quaternion.setFromAxisAngle(ax, pl); // right rudder = right foot forward
    pilot.pose(B, st, dt);
    U.uB2W.value.copy(a.quat); qi.copy(a.quat).invert(); glass.userData.u.uKeyB.value.copy(ctx.U.uKeyDir.value).applyQuaternion(qi);
    // displays dim automatically at night; flood and legends come up
    const disp = Math.exp(Math.log(.72) * (1 - n) + Math.log(.034) * n), ev = Math.min(1, n * 1.4); smat.userData.u.uDisp.value = disp; smat.userData.u.uPcdB.value = ctx.sys.camera?.atGlass ? -.9 : 0; /* reading the menu: take the letters from the full-size picture */ glass.userData.u.uDisp.value = ctx.game.state === 'menu' || ctx.game.state === 'paused' ? disp * .035 : disp;
    U.uGlow.value.setRGB(.20, .40, .42).multiplyScalar(disp * .55); U.uFlood.value.setRGB(.52, 1, .66).multiplyScalar(.0052 * ev); U.uLegend.value.setRGB(.50, 1, .60).multiplyScalar(.030 * ev);
    U.uGear.value.w = moving ? 1.1 * (disp + .06) : .0;
  }
  update(1); return { group, update, stats, uniforms: U };
}
