// Shared context. One instance, passed to every module's create(ctx) and update(ctx, dt).
import * as THREE from 'three';

export const QUALITY = {
  low:    { scale: 0.6,  msaa: 0, cloudScale: 0.25, cloudSteps: 40, terrainDetail: 0.6, shadow: 1024 },
  medium: { scale: 0.8,  msaa: 0, cloudScale: 0.33, cloudSteps: 56, terrainDetail: 0.8, shadow: 2048 },
  high:   { scale: 1.0,  msaa: 0, cloudScale: 0.5,  cloudSteps: 72, terrainDetail: 1.0, shadow: 2048 },
  ultra:  { scale: 1.25, msaa: 2, cloudScale: 0.5,  cloudSteps: 80, terrainDetail: 1.3, shadow: 4096 },
};

export function createCtx(renderer) {
  const ctx = {
    renderer,
    gl: renderer.getContext(),
    quality: 'high', q: QUALITY.high,
    size: new THREE.Vector2(1, 1),          // internal render size in px (after quality scale)
    cssSize: new THREE.Vector2(1, 1),
    time: 0, dt: 0, frame: 0, paused: false,
    dynScale: 1, dynEnabled: true,

    worldScene: new THREE.Scene(),           // everything outside; world frame (m): +X east, +Y up, -Z north
    cockpitScene: new THREE.Scene(),         // ownship in BODY frame; origin = pilot eye; +X right, +Y up, -Z forward
    worldCamera: new THREE.PerspectiveCamera(70, 1, 3, 250000),
    cockpitCamera: new THREE.PerspectiveCamera(70, 1, 0.03, 80),

    env: { tod: 17.6, cloudCover: 0.45, wind: new THREE.Vector3(8, 0, 3), windowNight: 0 }, // tod = local hour 0..24
    // Shared uniforms, included BY REFERENCE in materials: uniforms:{...ctx.U, mine:{value}}
    U: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },       // world camera position
      uPrevCamPos: { value: new THREE.Vector3() },
      uViewProj: { value: new THREE.Matrix4() },     // camera-relative (rotation only) proj*view
      uPrevViewProj: { value: new THREE.Matrix4() },
      uInvViewProj: { value: new THREE.Matrix4() },  // clip -> camera-relative direction
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },  // toward sun, world
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
      uKeyDir: { value: new THREE.Vector3(0, 1, 0) },  // toward the dominant light (sun by day, moon by night)
      uKeyColor: { value: new THREE.Color(3, 3, 3) },  // irradiance of key light at ground level
      uNight: { value: 0 },                            // 0 day .. 1 full night
      uRes: { value: new THREE.Vector2(1, 1) },
      // atmosphere.js, clouds.js and terrain.js add their own uniforms (LUTs, cloud shadow map, height map) here at create()
    },
    // Ownship state, written by sim/flight.js. SI units, radians.
    ac: {
      pos: new THREE.Vector3(0, 2600, 24000), quat: new THREE.Quaternion(), vel: new THREE.Vector3(0, 0, -240),
      omega: new THREE.Vector3(),            // body rates rad/s (x pitch-up, y yaw-left, z roll-left; right-handed about +X,+Y,+Z)
      heading: 0, pitch: 0, roll: 0,         // heading 0=N, clockwise, 0..2pi; pitch + up; roll + right wing down
      tas: 240, ias: 210, mach: 0.72, g: 1, gx: 0, aoa: 0.05, beta: 0, altMSL: 2600, altAGL: 2600, vs: 0,
      gammaDir: new THREE.Vector3(0, 0, -1), // world unit velocity vector
      throttle: 0.6, throttleCmd: 0.6, afterburner: 0, fuelKg: 6200, gear: 0, brake: 0,
      stick: new THREE.Vector2(),            // x roll right +, y pull +   (-1..1)
      pedals: 0, autopilot: true, crashed: false, buffet: 0,
    },
    head: { yaw: 0, pitch: 0, roll: 0, off: new THREE.Vector3(), fov: 70, vel: new THREE.Vector2() }, // yaw + = left, pitch + = up, relative to body
    hmd: {
      on: true,
      das: 'auto',            // 'off' | 'auto' (jet turns transparent where you look at it) | 'full' (whole sphere in IR)
      reveal: 0,              // 0..1 animated by post/hmd logic: how transparent the jet is
      strength: 1,            // imagery opacity
      field: 'visor',         // 'visor' (whole view) | 'real' (true 40x30 deg display field)
      polarity: 'white',      // 'white' hot | 'black' hot
      brightness: 1, nightCam: false,
      designated: null,       // id of the designated track
      warnings: [],           // [{type:'missile'|'collision'|'pullup', dir:Vector3(world), t, id}]
    },
    view: 'cockpit',          // 'cockpit' | 'chase'
    tracks: [],               // [{id, kind:'f35'|'drone'|'carrier'|'missile'|'launcher'|'waypoint', side:'friend'|'hostile'|'neutral', label, pos:Vector3, vel:Vector3, quat, heat, alive}]
    waypoints: [], wpIndex: 0,
    game: { state: 'menu', mode: 'free', score: 0, time: 0, objective: null, gates: [], message: null, result: null }, // sim/director.js
    weapons: { aim9: 4, flares: 60, lock: { id: null, state: 'none', t: 0 }, seekerDir: new THREE.Vector3(0, 0, -1), inEnvelope: false }, // sim/weapons.js
    actions: {}, controls: [], // see docs/CONTRACT.md
    input: { device: 'mouse', touch: null },   // sim/input.js
    settings: { invertY: false, sensitivity: 1, volume: 0.7, motion: 1, units: 'aviation' },
    sys: {},                  // module instances by name
    on(type, fn) { (this._h[type] ||= []).push(fn); }, emit(type, data) { (this._h[type] || []).forEach(f => f(data)); }, _h: {},
  };
  return ctx;
}
