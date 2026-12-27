// STUB. Owner: aircraft. Contract: buildF35(ctx,{scene:'world'|'cockpit', variant}) -> THREE.Group in BODY frame with the PILOT EYE at origin.
//  group.userData.set({throttle,afterburner,gear,elevatorL,elevatorR,rudder,flap}) animates it. 'cockpit' version is what the pilot sees of their own jet over the shoulder / below (skip canopy+cockpit interior).
import * as THREE from 'three';
import { worldMat, cockpitMat } from '../core/materials.js';
export function buildF35(ctx, { scene = 'world' } = {}) {
  const g = new THREE.Group(), wrap = scene === 'world' ? m => worldMat(ctx, m, { heat: .62 }) : m => cockpitMat(ctx, m);
  const m = wrap(new THREE.MeshStandardMaterial({ color: 0x5a6066, roughness: .55, metalness: .2, side: THREE.DoubleSide }));
  const body = new THREE.Mesh(new THREE.BoxGeometry(3, 1.4, 11), m); body.position.set(0, -1.9, 5.5); g.add(body);
  const w = new THREE.BufferGeometry(); w.setAttribute('position', new THREE.Float32BufferAttribute([1.5, -1.5, 2, 5.3, -1.5, 6, 5.3, -1.5, 7.2, 1.5, -1.5, 8, -1.5, -1.5, 2, -5.3, -1.5, 6, -5.3, -1.5, 7.2, -1.5, -1.5, 8], 3)); w.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]); w.computeVertexNormals(); g.add(new THREE.Mesh(w, m));
  g.userData.set = () => {}; return g;
}
