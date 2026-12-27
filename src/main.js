import * as THREE from 'three';
import { createCtx, QUALITY } from './core/ctx.js';
import { makeRT } from './core/fsq.js';
import * as atmosphere from './world/atmosphere.js'; import * as terrain from './world/terrain.js'; import * as clouds from './world/clouds.js';
import * as entities from './world/entities.js'; import * as effects from './world/effects.js'; import { buildF35 } from './world/aircraft.js';
import * as displays from './cockpit/displays.js'; import * as cockpit from './cockpit/cockpit.js'; import * as symbology from './hmd/symbology.js'; import * as post from './post/post.js';
import * as flight from './sim/flight.js'; import * as input from './sim/input.js'; import * as camera from './sim/camera.js'; import * as director from './sim/director.js'; import * as audio from './sim/audio.js'; import * as ui from './ui/ui.js';

const params = new URLSearchParams(location.search), TEST = params.has('test');
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.info.autoReset = false;
renderer.setClearColor(0, 0);
const ctx = createCtx(renderer), S = ctx.sys; window.__ctx = ctx;
let rtWorld, rtCockpit, rtHmd;
const dyn = { ema: 16.7, over: 0, under: 0, cooldown: 0, lastSample: 0 };
function setQuality(name) { ctx.quality = name; ctx.q = QUALITY[name]; ctx.dynScale = 1; dyn.ema = 16.7; dyn.over = dyn.under = 0; dyn.cooldown = 2.2; resize(); ctx.emit('quality', name); }
ctx.setQuality = setQuality;
function resize() {
  const w = innerWidth, h = innerHeight, pr = Math.min(devicePixelRatio || 1, 2);
  const dynScale = ctx.dynEnabled ? THREE.MathUtils.clamp(ctx.dynScale || 1, .6, 1) : 1;
  const base = Math.min(pr, Math.sqrt(3.7e6 / (w * h))) * ctx.q.scale * dynScale; // ~2560x1440 budget at scale 1
  const W = Math.max(2, Math.round(w * base)), H = Math.max(2, Math.round(h * base));
  ctx.cssSize.set(w, h); renderer.setPixelRatio(1); renderer.setSize(W, H, false); ctx.size.set(W, H); ctx.U.uRes.value.set(W, H);
  rtWorld?.dispose(); rtCockpit?.dispose(); rtHmd?.dispose();
  rtWorld = makeRT(W, H, { count: 2, depthBuffer: true, resolveDepthBuffer: false, samples: ctx.q.msaa }); rtCockpit = makeRT(W, H, { count: 2, depthBuffer: true, resolveDepthBuffer: false, samples: ctx.q.msaa }); rtHmd = makeRT(W, H);
  for (const c of [ctx.worldCamera, ctx.cockpitCamera]) { c.aspect = w / h; c.updateProjectionMatrix(); }
  for (const k in S) S[k].resize?.(W, H);
}
function dynamicResolutionSample(frameMs) {
  if (TEST || !ctx.dynEnabled || ctx.paused || document.hidden) return;
  const sample = THREE.MathUtils.clamp(frameMs, 8, 50);
  dyn.ema += (sample - dyn.ema) * .08;
  dyn.cooldown = Math.max(0, dyn.cooldown - Math.max(ctx.dt, .001));
  if (dyn.cooldown > 0) return;
  if (dyn.ema > 13.4) { dyn.over++; dyn.under = 0; } else if (dyn.ema < 10.7) { dyn.under++; dyn.over = 0; } else { dyn.over = Math.max(0, dyn.over - 1); dyn.under = Math.max(0, dyn.under - 1); }
  let next = ctx.dynScale || 1;
  if (dyn.over >= 18) { next = Math.max(.6, next - .05); dyn.over = 0; }
  else if (dyn.under >= 120) { next = Math.min(1, next + .04); dyn.under = 0; }
  if (Math.abs(next - (ctx.dynScale || 1)) < .001) return;
  ctx.dynScale = next;
  const t0 = performance.now(); resize();
  // Allocation is intentionally rate-limited. Reset the filter after a resize
  // so the allocation hitch cannot trigger an immediate second resize.
  dyn.cooldown = 2.2; dyn.ema = Math.max(12.2, Math.min(15.5, performance.now() - t0 + 12));
}
const qHead = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ'), v = new THREE.Vector3(), qi = new THREE.Quaternion(), m4 = new THREE.Matrix4();
let ownWorld, ownCockpit;
function updateCameras() {
  const { ac, head, worldCamera: wc, cockpitCamera: cc, U } = ctx;
  U.uPrevCamPos.value.copy(U.uCamPos.value); U.uPrevViewProj.value.copy(U.uViewProj.value);
  qHead.setFromEuler(eul.set(head.pitch, head.yaw, head.roll));
  if (ctx.view === 'chase') S.camera.update(ctx.dt);
  else { wc.quaternion.copy(ac.quat).multiply(qHead); wc.position.copy(head.off).applyQuaternion(ac.quat).add(ac.pos); }
  cc.quaternion.copy(qHead); cc.position.copy(head.off);
  for (const c of [wc, cc]) { const f = ctx.view === 'chase' && c === wc ? (ctx.chaseFov || head.fov) : head.fov; if (Math.abs(c.fov - f) > 1e-4) { c.fov = f; c.updateProjectionMatrix(); } c.updateMatrixWorld(true); }
  U.uCamPos.value.copy(wc.position); m4.makeRotationFromQuaternion(qi.copy(wc.quaternion).invert());
  U.uViewProj.value.multiplyMatrices(wc.projectionMatrix, m4); U.uInvViewProj.value.copy(U.uViewProj.value).invert();
}
function updateLights() {
  const k = ctx.U.uKeyDir.value; ctx.worldSun.position.copy(ctx.worldCamera.position).addScaledVector(k, 100); ctx.worldSun.target.position.copy(ctx.worldCamera.position); ctx.worldSun.target.updateMatrixWorld();
  qi.copy(ctx.ac.quat).invert(); ctx.cockpitSun.position.copy(k).applyQuaternion(qi).multiplyScalar(6).add(v.set(0, -.4, -.1)); ctx.cockpitSun.target.position.set(0, -.4, -.1);
  ctx.cockpitScene.environmentRotation.setFromQuaternion(qi);
  if (!ctx.cockpitSun.castShadow) { const L = ctx.cockpitSun; L.castShadow = true; const c = L.shadow.camera; c.left = c.bottom = -1.5; c.right = c.top = 1.5; c.near = .5; c.far = 14; L.shadow.mapSize.set(ctx.q.shadow, ctx.q.shadow); L.shadow.bias = -.00025; L.shadow.normalBias = .012; L.shadow.radius = 2; }
}
// --- GPU timing (only with ?perf)
const tq = params.has('perf') && ctx.gl.getExtension('EXT_disjoint_timer_query_webgl2'), timers = {}, pend = [];
function timed(name, fn) { if (!tq) return fn(); const q = ctx.gl.createQuery(); ctx.gl.beginQuery(tq.TIME_ELAPSED_EXT, q); fn(); ctx.gl.endQuery(tq.TIME_ELAPSED_EXT); pend.push([name, q]); }
function pollTimers() { while (pend.length && ctx.gl.getQueryParameter(pend[0][1], ctx.gl.QUERY_RESULT_AVAILABLE)) { const [n, q] = pend.shift(); (timers[n] ||= []).push(ctx.gl.getQueryParameter(q, ctx.gl.QUERY_RESULT) / 1e6); ctx.gl.deleteQuery(q); } }

function update(dt) {
  ctx.dt = dt; ctx.time += dt; ctx.frame++; ctx.U.uTime.value = ctx.time;
  S.input.update(dt); if (!ctx.paused) { S.director.update(dt); S.flight.update(dt); }
  updateCameras();
  S.atmosphere.update(dt); updateLights();
  const sdt = ctx.paused ? 0 : dt; S.entities.update(sdt); S.effects.update(sdt); S.clouds.update(dt); S.terrain.update(dt);
  const a = ctx.ac, surf = { throttle: a.throttle, afterburner: a.afterburner, gear: a.gear, elevatorL: -a.stick.y + a.stick.x * .5, elevatorR: -a.stick.y - a.stick.x * .5, rudder: a.pedals, flap: 0 };
  ownWorld.visible = ctx.view === 'chase' && !a.crashed; ownWorld.position.copy(a.pos); ownWorld.quaternion.copy(a.quat); ownWorld.userData.set(surf); ownCockpit.userData.set(surf);
  S.displays.update(dt); S.cockpit.update(dt); S.symbology.update(dt); S.post.update(dt); S.audio.update(dt); S.ui.update(dt);
}
function render() {
  renderer.info.reset();
  timed('world', () => { renderer.setRenderTarget(rtWorld); renderer.clear(); renderer.render(ctx.worldScene, ctx.worldCamera); renderer.setRenderTarget(null); });
  timed('clouds', () => S.clouds.render(rtWorld));
  if (ctx.view === 'cockpit') timed('cockpit', () => { renderer.setRenderTarget(rtCockpit); renderer.clear(); renderer.render(ctx.cockpitScene, ctx.cockpitCamera); renderer.setRenderTarget(null); });
  timed('hmd', () => { renderer.setRenderTarget(rtHmd); renderer.clear(); if ((ctx.hmd.on || ctx.view === 'chase') && !ctx.game.attract && !ctx.ac.crashed) S.symbology.render(rtHmd); renderer.setRenderTarget(null); });
  timed('post', () => S.post.render({ world: rtWorld, clouds: S.clouds, cockpit: rtCockpit, hmd: rtHmd }));
  if (tq) pollTimers();
}
let last = 0;
function loop(t) { requestAnimationFrame(loop); const dt = Math.min(.05, (t - last) / 1000 || .016), begin = performance.now(); dynamicResolutionSample(last ? Math.max(dt * 1000, begin - dyn.lastSample) : 16.7); last = t; dyn.lastSample = begin; update(dt); render(); }

async function boot() {
  S.ui = ui.create(ctx); S.ui.progress(.02, 'Starting');
  const tick = () => new Promise(r => setTimeout(r, 0));
  if (params.get('q')) { ctx.quality = params.get('q'); ctx.q = QUALITY[ctx.quality]; }
  S.atmosphere = atmosphere.create(ctx); S.ui.progress(.04, 'Preparing atmosphere'); await tick();
  S.clouds = clouds.create(ctx); S.ui.progress(.07, 'Preparing clouds'); await tick();
  S.terrain = terrain.create(ctx); S.ui.progress(.10, 'Preparing terrain'); await tick();
  S.entities = entities.create(ctx); await tick(); S.effects = effects.create(ctx); await tick();
  S.displays = displays.create(ctx); await tick(); S.cockpit = cockpit.create(ctx); S.ui.progress(.15, 'Building cockpit'); await tick();
  ownWorld = buildF35(ctx, { scene: 'world' }); ownWorld.visible = false; ctx.worldScene.add(ownWorld); ownCockpit = buildF35(ctx, { scene: 'cockpit' }); ctx.cockpitScene.add(ownCockpit); ctx.ownWorld = ownWorld; ctx.ownCockpit = ownCockpit;
  S.symbology = symbology.create(ctx); S.post = post.create(ctx); S.flight = flight.create(ctx); S.input = input.create(ctx); S.camera = camera.create(ctx); S.director = director.create(ctx); S.audio = audio.create(ctx);
  S.ui.progress(.2, 'Shaping terrain'); await tick(); await S.terrain.bake(); await S.displays.bake?.(); S.ui.progress(.6, 'Forming clouds'); await tick(); await S.clouds.bake();
  resize(); addEventListener('resize', resize);
  S.ui.progress(.8, 'Compiling shaders'); await tick(); updateCameras(); S.atmosphere.update(0);
  renderer.setRenderTarget(rtWorld); await renderer.compileAsync(ctx.worldScene, ctx.worldCamera); renderer.setRenderTarget(rtCockpit); await renderer.compileAsync(ctx.cockpitScene, ctx.cockpitCamera); renderer.setRenderTarget(null);
  update(.016); render(); S.ui.progress(1, 'Ready'); S.ui.ready();
  if (TEST) window.__ready = true; else { S.director.attract(); requestAnimationFrame(loop); window.__ready = true; }
}
// --- test API used by tools/shot.mjs (deterministic stepping)
window.__sim = { ctx, THREE,
  // s: {pos:[x,y,z], hdg,pitch,roll (deg), speed, head:[yaw,pitch] deg (yaw + left, pitch + up), tod, view, hmd:{...}, fov, env:{...}, ac:{...}}
  set(s) { const a = ctx.ac, D = Math.PI / 180; if (s.pos) a.pos.fromArray(s.pos);
    if ('hdg' in s || 'pitch' in s || 'roll' in s) { a.quat.setFromEuler(new THREE.Euler((s.pitch || 0) * D, -(s.hdg || 0) * D, -(s.roll || 0) * D, 'YXZ')); a.vel.set(0, 0, -(s.speed || 240)).applyQuaternion(a.quat); }
    if (s.head) { ctx.head.yaw = s.head[0] * D; ctx.head.pitch = s.head[1] * D; } if (s.fov) ctx.head.fov = s.fov; if ('tod' in s) ctx.env.tod = s.tod; if (s.view) ctx.view = s.view;
    Object.assign(ctx.hmd, s.hmd || {}); Object.assign(ctx.env, s.env || {}); Object.assign(a, s.ac || {}); flight.deriveState(ctx); S.camera.snap(); },
  step(n = 1, dt = 1 / 60, freeze = false) { const p = ctx.paused; if (freeze) ctx.paused = true; for (let i = 0; i < n; i++) { update(dt); render(); } ctx.gl.finish(); ctx.paused = p; },
  // true frame time: back-to-back frames closed by a 1px readback; optional per-pass costs by skipping
  gpu(n = 60) { const px = new Uint8Array(4), g = ctx.gl, sync = () => { g.bindFramebuffer(g.FRAMEBUFFER, null); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); renderer.resetState(); }; const r = [], c = []; for (let i = 0; i < 10; i++) { update(1 / 60); render(); } sync();
    for (let i = 0; i < n; i++) { const t = performance.now(); update(1 / 60); render(); c.push(performance.now() - t); sync(); r.push(performance.now() - t); } const q = (a, p) => +a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)].toFixed(2); return { frameMs: q(r, .5), p95: q(r, .95), max: q(r, .999), cpuMs: q(c, .5), size: ctx.size.toArray(), calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; },
  async perf(n = 90) { for (const k in timers) delete timers[k]; const t0 = performance.now(); for (let i = 0; i < n; i++) { update(1 / 60); render(); await new Promise(r => setTimeout(r, 0)); } ctx.gl.finish(); const wall = (performance.now() - t0) / n; await new Promise(r => setTimeout(r, 200)); pollTimers(); const o = { wallMs: +wall.toFixed(2), size: ctx.size.toArray(), calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; for (const k in timers) { const a = timers[k].slice().sort((x, y) => x - y); o[k] = +a[a.length >> 1].toFixed(2); } return o; } };
boot().catch(e => { console.error('BOOT', e.stack || e); window.__error = String(e.stack || e); });
