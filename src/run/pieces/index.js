// Set pieces (owner: WP4). createPieces(ctx, course, heights) -> { group, update(dt), obstacles: [{ s, pos, radius }] }
import * as THREE from 'three';
import { createTunnel } from './tunnel.js';
import { createCanyon } from './canyon.js';
import { createLake } from './lake.js';
import { createGates } from './gates.js';
import { createProps } from './props.js';

export function createPieces(ctx, course, heights) {
  const parts = [createTunnel, createCanyon, createLake, createGates, createProps].map(make => make(ctx, course, heights)), group = new THREE.Group();
  for (const p of parts) group.add(p.group);
  return { group, obstacles: parts.flatMap(p => p.obstacles), update(dt) { for (let i = 0; i < parts.length; i++) parts[i].update?.(dt); } };
}
