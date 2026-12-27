// STUB. Owner: sim. Contract: create(ctx)->{update(dt), snap()}. Dynamic chase camera for view==='chase'. Writes ctx.worldCamera.position/quaternion and ctx.chaseFov.
//  snap() jumps the springs to their targets (view switch, respawn, test pose). head.yaw/head.pitch orbit around the jet (0,0 = behind). Must run after flight.update.
import * as THREE from 'three';
export function create(ctx) {
  const e = new THREE.Euler(0, 0, 0, 'YXZ'), v = new THREE.Vector3(), q = new THREE.Quaternion();
  return { snap() {}, update() { const { ac, head, worldCamera: c } = ctx; q.setFromEuler(e.set(head.pitch + ac.pitch * .7, head.yaw - ac.heading, 0)); c.quaternion.copy(q); c.position.copy(v.set(0, 1.5, 18).applyQuaternion(q)).add(ac.pos).add(v.set(0, -1, 4).applyQuaternion(ac.quat)); ctx.chaseFov = 62; } };
}
