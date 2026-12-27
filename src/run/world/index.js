// Ground, forest and sky of Run (owner: WP3).
// createRunWorld(ctx, course, heights) -> { group, update(dt), stats, env?, exposure? }
import * as THREE from 'three';
import { createSky } from './sky.js';
import { createTerrain } from './terrain.js';
import { createForest } from './forest.js';

export function createRunWorld(ctx, course, heights) {
  const sky = createSky(ctx);
  const terrain = createTerrain(ctx, course, heights, sky);
  const forest = createForest(ctx, course, heights, terrain, sky);
  const group = new THREE.Group();
  group.name = 'runWorld';
  group.add(terrain.group, forest.group, sky.group);
  return {
    group,
    env: sky.env,
    exposure: sky.exposure,
    stats: { trees: forest.count, boulders: terrain.stats.boulders, get nodes() { return terrain.stats.nodes; } },
    update(dt) {
      terrain.update(dt);
      forest.update(dt);
      sky.update(dt);
    },
  };
}
