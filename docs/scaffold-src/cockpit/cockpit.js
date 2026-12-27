// STUB. Owner: cockpit. Contract: create(ctx)->{update(dt), group}. Static+animated cockpit in cockpitScene (body frame, eye at origin). Uses displays.js textures.
import * as THREE from 'three';
import { cockpitMat } from '../core/materials.js';
export function create(ctx) {
  const g = new THREE.Group(); ctx.cockpitScene.add(g);
  const m = cockpitMat(ctx, new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: .8, side: THREE.DoubleSide }));
  const box = (w, h, d, x, y, z, rx = 0, mt = m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mt); b.position.set(x, y, z); b.rotation.x = rx; b.castShadow = b.receiveShadow = true; g.add(b); return b; };
  box(.8, .02, .5, 0, -.24, -.85); box(.75, .5, .05, 0, -.5, -.72, -.3); box(.22, .1, 1.2, -.42, -.62, -.1); box(.22, .1, 1.2, .42, -.62, -.1); box(1.2, .05, 2.2, 0, -1.15, -.4); box(.05, .7, 2, -.6, -.75, -.2); box(.05, .7, 2, .6, -.75, -.2);
  const s = cockpitMat(ctx, new THREE.MeshBasicMaterial({ map: ctx.sys.displays?.pcd || null })); const p = new THREE.Mesh(new THREE.PlaneGeometry(.508, .203), s); p.position.set(0, -.36, -.665); p.rotation.x = -.3; g.add(p);
  return { group: g, update() {} };
}
