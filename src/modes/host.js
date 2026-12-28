// Mode host (owner: WP1). A mode swaps the entries of ctx.sys that main.js calls every frame, so no `if (mode)` is needed anywhere else.
// createModes(ctx, { keep }) -> modes; stored by main.js as ctx.modes and ctx.sys.modes. `keep` = scene children every mode shares (sky, sun, sun target).
//   modes.register(def)        def = { id, label, blurb, best?() -> value|null, load(ctx, progress(p, label)) -> Promise<Mode> }
//   modes.enter(id, opts)      -> Promise<void>; loads once, caches, saves fjord state, swaps, mode.start(opts)
//   modes.exit()               mode.stop(), restores. No-op (apart from cancelling a pending load) when no mode is active.
//   modes.list()               -> [{ id, label, blurb, best }]     modes.current -> id|null     modes.has(id)
// Mode = { slots: {name: module, ...} (any ctx.sys entry), objects: Object3D[], actions: { restart(), pause(on) }, quality: { msaa }, env: {...},
//          camera: { near, far }, exposure?: { bias, min, max, blur } (see post.js), start(opts), stop() }
// While a mode is active, ctx.game.state stays menu|playing|paused|complete and ctx.game.mode === id. ctx.game.loading = {p, label} while loading, else null.
// Not restored because no mode may write them: ctx.settings, localStorage owned by other modules, ctx.time / dt / frame.

const NOOP = () => {};
// actions of the fjord game that mean nothing inside a mode
const OFF = ['fire', 'flare', 'setView', 'toggleView', 'toggleGear', 'toggleAutopilot', 'cycleDas', 'designate', 'callDrones', 'callThreat', 'setTod', 'cycleTod', 'toggleHmd', 'togglePolarity', 'toggleField', 'toggleNightCam'];

// shallow snapshot of an object's own fields; vectors and quaternions are copied, and copied back into the same instances
function snap(o) { const s = new Map(); for (const k in o) { const v = o[k]; s.set(k, v && typeof v.clone === 'function' ? { c: v.clone() } : { v }); } return s; }
function put(o, s) {
  for (const k in o) if (!s.has(k)) delete o[k];
  for (const [k, e] of s) { if (!('c' in e)) o[k] = e.v; else if (o[k] && typeof o[k].copy === 'function') o[k].copy(e.c); else o[k] = e.c.clone(); }
}
const pick = (o, keys) => keys.map(k => [k, k in o, o[k]]);
const unpick = (o, list) => { for (const [k, had, v] of list) if (had) o[k] = v; else delete o[k]; };

export function createModes(ctx, { keep = [] } = {}) {
  const defs = new Map(), cache = new Map(), loads = new Map(), shared = new Set(keep), loading = { p: 0, label: '' };
  let cur = null, mode = null, saved = null, token = 0, waiting = false;
  ctx.game.loading = null;

  const base = { ...ctx.actions }; // the fjord's actions, installed by director.create before the host
  ctx.actions.start = (id, o) => { if (defs.has(id)) return modes.enter(id, o); modes.exit(); return base.start?.(id); };
  ctx.actions.menu = () => { modes.exit(); base.menu?.(); };

  const resize = () => ctx.resize?.();
  // the mode's quality overrides on top of whatever the player picked
  function applyQuality() { const m = mode.quality; if (m?.msaa !== undefined) ctx.q = { ...ctx.q, msaa: Math.min(ctx.q.msaa, m.msaa) }; resize(); }
  ctx.on('quality', () => { if (!cur) return; saved.q = ctx.q; saved.quality = ctx.quality; applyQuality(); });

  function save() {
    const g = ctx.game, wc = ctx.worldCamera, U = ctx.U, lock = ctx.weapons.lock;
    return {
      sys: { ...ctx.sys }, actions: { ...ctx.actions }, view: ctx.view, env: snap(ctx.env), q: ctx.q, quality: ctx.quality,
      camera: { near: wc.near, far: wc.far, fov: wc.fov, pos: wc.position.clone(), quat: wc.quaternion.clone() },
      ctx: pick(ctx, ['chaseFov', 'paused', 'fade', 'ownWorld', 'expo', 'wpIndex']),
      game: snap(g), ac: snap(ctx.ac), head: snap(ctx.head), input: pick(ctx.input, ['ab', 'brake', 'gearCmd', 'bot', 'mouseFly']),
      hmd: pick(ctx.hmd, ['field', 'reveal', 'designated']), warnings: ctx.hmd.warnings.slice(),
      lock: { ...lock }, envelope: ctx.weapons.inEnvelope, tracks: ctx.tracks.slice(), waypoints: ctx.waypoints.slice(),
      shadowTex: U.uCloudShadowTex?.value, shadowRect: U.uCloudShadowRect?.value.clone(), shadowTop: U.uCloudShadowTop?.value.clone(),
      children: ctx.worldScene.children.slice(),
    };
  }
  const refill = (arr, from) => { arr.length = 0; for (const x of from) arr.push(x); };

  function restore() {
    const s = saved, scene = ctx.worldScene, S = ctx.sys, wc = ctx.worldCamera, U = ctx.U;
    for (const o of mode.objects) scene.remove(o);
    const extra = scene.children.filter(o => !s.children.includes(o));
    for (const o of s.children) if (o.parent !== scene) scene.add(o);
    refill(scene.children, s.children); for (const o of extra) scene.children.push(o); // same order as before
    for (const k in S) if (!(k in s.sys)) delete S[k]; Object.assign(S, s.sys);
    for (const k in ctx.actions) if (!(k in s.actions)) delete ctx.actions[k]; Object.assign(ctx.actions, s.actions);
    ctx.view = s.view; put(ctx.env, s.env); ctx.q = s.q; ctx.quality = s.quality;
    wc.near = s.camera.near; wc.far = s.camera.far; wc.fov = s.camera.fov; wc.position.copy(s.camera.pos); wc.quaternion.copy(s.camera.quat); wc.updateProjectionMatrix();
    unpick(ctx, s.ctx); put(ctx.game, s.game); put(ctx.ac, s.ac); put(ctx.head, s.head); unpick(ctx.input, s.input);
    unpick(ctx.hmd, s.hmd); refill(ctx.hmd.warnings, s.warnings);
    Object.assign(ctx.weapons.lock, s.lock); ctx.weapons.inEnvelope = s.envelope; refill(ctx.tracks, s.tracks); refill(ctx.waypoints, s.waypoints);
    if (U.uCloudShadowTex) U.uCloudShadowTex.value = s.shadowTex; if (s.shadowRect) U.uCloudShadowRect.value.copy(s.shadowRect); if (s.shadowTop) U.uCloudShadowTop.value.copy(s.shadowTop);
  }

  function swap(id, m, opts) {
    saved = save(); cur = id; mode = m;
    const scene = ctx.worldScene, S = ctx.sys, g = ctx.game, wc = ctx.worldCamera;
    for (const o of saved.children) if (!shared.has(o)) scene.remove(o);
    for (const o of m.objects) scene.add(o);
    Object.assign(S, m.slots);
    for (const k of OFF) if (k in ctx.actions) ctx.actions[k] = m.actions[k] || NOOP;
    ctx.actions.restart = () => m.actions.restart(); ctx.actions.pause = (on = true) => m.actions.pause(on);
    ctx.view = 'chase'; Object.assign(ctx.env, m.env || {});
    if (m.camera) { wc.near = m.camera.near; wc.far = m.camera.far; wc.updateProjectionMatrix(); }
    ctx.expo = m.exposure; ctx.paused = false; ctx.fade = 0; ctx.chaseFov = 0;
    Object.assign(g, { state: 'playing', mode: id, attract: false, score: 0, time: 0, objective: null, message: null, result: null, gates: [], loading: null });
    ctx.tracks.length = 0; ctx.waypoints.length = 0; ctx.wpIndex = 0;
    ctx.hmd.warnings.length = 0; ctx.hmd.field = 'visor'; ctx.hmd.reveal = 0; ctx.hmd.designated = null;
    ctx.weapons.lock.id = null; ctx.weapons.lock.state = 'none'; ctx.weapons.lock.t = 0; ctx.weapons.inEnvelope = false;
    ctx.head.yaw = ctx.head.pitch = ctx.head.roll = 0; ctx.input.ab = 0; ctx.input.brake = 0; ctx.input.bot = null;
    applyQuality(); m.start(opts); ctx.emit('viewcut');
  }

  const progress = (p, label) => { loading.p = p; if (label) loading.label = label; if (waiting) ctx.game.loading = loading; };

  const modes = {
    get current() { return cur; },
    has: id => defs.has(id),
    register(def) { defs.set(def.id, def); },
    list: () => [...defs.values()].map(d => ({ id: d.id, label: d.label, blurb: d.blurb, best: d.best?.() ?? null })),
    get: id => defs.get(id),
    async enter(id, opts) {
      const def = defs.get(id); if (!def) throw new Error('unknown mode ' + id);
      if (cur === id) { mode.start(opts); ctx.emit('viewcut'); return; }
      if (cur) modes.exit();
      const my = ++token; let m = cache.get(id);
      if (!m) {
        let p = loads.get(id);
        if (!p) { loading.p = 0; loading.label = def.label; p = def.load(ctx, progress).then(v => { cache.set(id, v); return v; }).finally(() => loads.delete(id)); loads.set(id, p); }
        waiting = true; ctx.game.loading = loading;
        try { m = await p; } catch (e) { waiting = false; ctx.game.loading = null; throw e; }
      }
      if (my !== token) return; // cancelled while loading
      waiting = false; ctx.game.loading = null; swap(id, m, opts);
    },
    exit() {
      token++; waiting = false; ctx.game.loading = null; if (!cur) return;
      mode.stop(); restore(); ctx.sys.camera?.rejoin?.(); cur = null; mode = null; saved = null;
      resize(); ctx.emit('viewcut');
    },
  };
  return modes;
}
