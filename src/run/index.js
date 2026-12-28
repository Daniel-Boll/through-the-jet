// The Run mode (owner: WP1). Builds the parts once, on first entry, and hands them to the mode host (modes/host.js).
import * as THREE from 'three';
import { createCourse } from './course.js';
import { createCollider } from './collide.js';
import { bakeHeights } from './world/heights.js';
import { createRunWorld } from './world/index.js';
import { createPieces } from './pieces/index.js';
import { makeJet } from './jets.js';
import { createRivals } from './rivals.js';
import { createFx } from './fx.js';
import { createFlight } from './flight.js';
import { createCamera } from './camera.js';
import { createRace } from './race.js';
import { createHud } from './hud.js';
import { createRecords } from './records.js';
import { createSlots } from './slots.js';

const PLAYER = { base: 0x6b7078, accent: 0xc4551c, pattern: 'plain', number: 1 };
const EXPOSURE = { bias: 1, min: .22, max: 140, blur: 1 };
const SPEED_BLUR = .075;            // length of the smear at full speed, as a part of the way to the centre of the picture
const records = createRecords();

async function load(ctx, progress) {
  const step = (p, label) => { progress(p, label); return new Promise(r => setTimeout(r, 0)); };
  await step(.05, 'Laying the course');
  const course = createCourse(1);
  await step(.1, 'Shaping the snow');
  const heights = await bakeHeights(course, p => progress(.1 + .4 * p));
  await step(.5, 'Planting');
  const world = createRunWorld(ctx, course, heights);
  await step(.6, 'Building the course');
  const pieces = createPieces(ctx, course, heights), collider = createCollider(course, heights, pieces.obstacles);
  await step(.7, 'Rolling out the jets');
  const player = makeJet(ctx, PLAYER), rivals = createRivals(ctx, course), fx = createFx(ctx, [ctx.ac, ...rivals.list]);
  const flight = createFlight(ctx, course, collider), camera = createCamera(ctx, course, collider);
  const race = createRace(ctx, { course, flight, rivals, records }), hud = createHud(ctx, race);
  const { slots, test, view, toggleView, setView, resume } = createSlots(ctx, { course, collider, heights, world, pieces, rivals, fx, flight, camera, race, hud });
  const group = new THREE.Group(); group.name = 'run'; group.add(world.group, pieces.group, player, rivals.group, fx.group);

  await step(.85, 'Compiling shaders');
  await compile(ctx, group);
  await step(1, 'Ready');

  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
  return {
    slots, objects: [group],
    actions: { restart() { race.restart(); camera.snap(); ctx.emit('viewcut'); }, pause(on) { const was = ctx.game.state; race.pause(on); if (was === 'paused' && ctx.game.state === 'playing') resume(); view(); }, toggleView, setView },
    quality: { msaa: 2 }, env: world.env || { tod: 12, cloudCover: .25 }, camera: { near: 1.5, far: 60000 }, exposure: { ...EXPOSURE, ...world.exposure, speedBlur: SPEED_BLUR },
    start(opts) {
      ctx.ownWorld = player; ctx.U.uCloudShadowTex.value = white; ctx.input.mouseFly = true;
      fx.reset(); test.follow(false); race.start(opts); ctx.game.course = outline(); ctx.game.race = race; camera.snap(); if (window.__sim) window.__sim.run = test;
    },
    stop() { test.follow(false); ctx.input.mouseFly = false; ctx.sys.input?.release?.(); if (window.__sim) delete window.__sim.run; },
  };
}

// Compile against a stand-in with the same lights and environment the mode will render with (one shadowed sun, no other lights).
async function compile(ctx, group) {
  const R = ctx.renderer, scene = new THREE.Scene(), sun = new THREE.DirectionalLight(), rt = new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType });
  sun.castShadow = true; scene.environment = ctx.worldScene.environment; scene.add(sun, group);
  const prev = R.getRenderTarget(); R.setRenderTarget(rt); const done = R.compileAsync(scene, ctx.worldCamera); R.setRenderTarget(prev);
  await done; scene.remove(group); rt.dispose();
}

let line = null; // the course from above, [x, z] every hundred metres or so: for the pictures in the menus
const outline = () => { if (!line) { const { samples, n } = createCourse(1), step = Math.max(1, Math.round(n / 240)); line = []; for (let i = 0; i < n; i += step) line.push([samples.pos[i * 3], samples.pos[i * 3 + 2]]); line.push(line[0].slice()); } return line; };
const controls = [
  ['Steer', ['Mouse', 'A', 'D'], 'Left stick', 'Left thumb'], ['Dive / climb', ['Mouse', 'W', 'S'], 'Left stick', 'Left thumb'], ['Brake (hold)', ['Space', 'Right mouse'], 'LT', 'BRAKE'],
  ['Barrel roll (tap)', ['Q', 'E'], 'LB / RB', 'ROLL'], ['Roll freely (hold)', ['Q', 'E'], 'LB / RB', ''], ['Cockpit / outside', ['C'], 'Y', 'VIEW'], ['Look back (hold)', ['X'], 'Right stick click', ''], ['Skip the run-up', ['Space'], 'A', 'Tap'], ['Restart', ['R'], 'Hold Back', ''], ['Pause', ['Esc'], 'Start', 'PAUSE'],
].map(([label, keys, pad, touch]) => ({ label, keys, pad, touch, group: 'Run' }));

export const runMode = { id: 'run', label: 'Run', blurb: 'Race low over the snow', outline, controls, best: () => records.best()?.time ?? null, load };
