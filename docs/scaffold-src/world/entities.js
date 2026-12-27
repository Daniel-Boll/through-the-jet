// STUB. Owner: aircraft. Carrier, wingman, target drones, launch sites; maintains ctx.tracks. Contract: create(ctx)->{update(dt), reset()}
import * as THREE from 'three';
import { buildF35 } from './aircraft.js';
export function create(ctx) {
  const wing = buildF35(ctx, { scene: 'world' }); ctx.worldScene.add(wing);
  const t = { id: 'w2', kind: 'f35', side: 'friend', label: 'VIPER 2', pos: wing.position, vel: new THREE.Vector3(), quat: wing.quaternion, heat: .7, alive: true }; ctx.tracks.push(t);
  const o = new THREE.Vector3();
  return { reset() {}, update() { o.set(28, -4, 22).applyQuaternion(ctx.ac.quat); wing.position.copy(ctx.ac.pos).add(o); wing.quaternion.copy(ctx.ac.quat); t.vel.copy(ctx.ac.vel); } };
}
