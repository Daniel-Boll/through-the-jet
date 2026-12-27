// STUB. Owner: sim. Contract: create(ctx)->{update(dt), reset(preset)}. Integrates ctx.ac from ctx.input. Must keep every ctx.ac field valid.
import * as THREE from 'three';
export function deriveState(ctx) { // recompute the derived fields from pos/quat/vel
  const a = ctx.ac, f = new THREE.Vector3(0, 0, -1).applyQuaternion(a.quat), r = new THREE.Vector3(1, 0, 0).applyQuaternion(a.quat), u = new THREE.Vector3(0, 1, 0).applyQuaternion(a.quat);
  a.heading = (Math.atan2(f.x, -f.z) + Math.PI * 2) % (Math.PI * 2); a.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)); a.roll = Math.atan2(-r.y, u.y);
  a.tas = a.vel.length(); a.gammaDir.copy(a.vel).normalize(); a.mach = a.tas / (340.3 - .0039 * Math.min(a.pos.y, 11000)); a.ias = a.tas * Math.exp(-a.pos.y / 19000); a.altMSL = a.pos.y; a.vs = a.vel.y;
  a.altAGL = a.pos.y - Math.max(0, ctx.sys.terrain?.heightAt(a.pos.x, a.pos.z) ?? 0);
  a.aoa = Math.atan2(-a.gammaDir.dot(u), a.gammaDir.dot(f)); a.beta = Math.asin(THREE.MathUtils.clamp(a.gammaDir.dot(r), -1, 1));
}
export function create(ctx) { return { reset() {}, update(dt) { ctx.ac.pos.addScaledVector(ctx.ac.vel, dt); deriveState(ctx); } }; }
