// Run HUD (owner: WP7): the game's own chase HUD, drawn by its own code (hmd/symbology.js: heading tape, speed block, altitude block,
// flight-path marker), with the race information added in the same hand: the same painter, font, green, strokes, glow and size steps.
// createHud(ctx, race) -> { update(dt), render(target), resize(w, h), layout, safe }
// The race layer is called from inside the symbology's frame, so it is drawn with this frame's camera and in the same draw call. The one
// thing added to the look is a soft dark backing under the strokes (a second draw of the same instances, alpha only): the original key was
// made for sea and sky and does not hold on sunlit snow.
// Drawing coordinates are the original's: target pixels from the screen centre, y up. `layout` is in CSS pixels, y down.
// No objects per frame.
import * as THREE from 'three';
import { create as createSymbology } from '../hmd/symbology.js';
import { KIND } from './course.js';

const { clamp, smoothstep } = THREE.MathUtils;
const ADV = .79, GAP = .21, DOT = .29, SPACE = .51; // advances of vector.js's font, in cap heights
const digitsOf = v => { let n = 1; for (v = Math.floor(v); v >= 10; v /= 10) n++; return n; };
const TAG_NEAR = 1500, TAG_FAR = 1900; // m: rival tags fade out between these

// the backing's fragment shader, for vector.js's painter primitives (segment, arc)
const BACK = `
uniform float uA,uIn,uOut;
in vec2 vP;flat in vec4 vA;flat in vec4 vB;flat in vec4 vC;layout(location=0) out vec4 o;
void main(){
  float k=mod(vB.w,8.),d;
  if(k<.5){float l=vA.x;d=length(vec2(max(max(-vP.x,vP.x-l),0.),vP.y))-vB.x;}
  else{float r=vA.x,a=vA.y;vec2 p=vec2(vP.x,abs(vP.y));d=(atan(p.y,p.x)<=a?abs(length(p)-r):length(p-vA.zw))-vB.x;}
  o=vec4(0.,0.,0.,uA*min(1.,vC.a*1.6)*(1.-smoothstep(uIn,uOut,d)));
}`;

export function createHud(ctx, race) {
  const P = race.progress;
  const box = () => ({ x: 0, y: 0, w: 0, h: 0 });
  const layout = { heading: box(), tape: box(), speed: box(), alt: box(), place: box(), clock: box(), split: box(), gate: box(), jet: box() };

  const safe = { top: 0, right: 0, bottom: 0, left: 0 };
  const probe = typeof document !== 'undefined' ? document.createElement('div') : null;
  if (probe) { probe.setAttribute('aria-hidden', 'true'); probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;left:0;top:0;width:0;height:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)'; document.body.appendChild(probe); }

  // ---------------------------------------------------------------- what the flight HUD is told about the race
  const goal = new THREE.Vector3(), under = race.course.frame();
  const run = {
    tapeTop: 62,
    steer() { const g = race.gate(); return g ? goal.set(g.x, g.y, g.z) : null; }, // the diamond on the heading tape
    path() { const p = ctx.sys.flight?.state?.fpm; return p?.isVector3 ? p : null; },
    // radar height over the snow; in a tunnel the height field is the mountain above, so it is taken over the road
    agl() {
      const s = ctx.sys.flight?.state;
      if (s) { race.course.at(s.s, under); if (under.kind === KIND.tunnel) return Math.max(0, ctx.ac.pos.y - under.floor); }
      return Math.max(0, ctx.ac.altAGL);
    },
    paint,
  };
  const sym = createSymbology(ctx, { run }), V = sym.vec;

  const back = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: V.mat.vertexShader, fragmentShader: BACK,
    uniforms: { uHalf: V.u.uHalf, uOrigin: V.u.uOrigin, uShift: V.u.uShift, uPad: { value: 6 }, uA: { value: .91 }, uIn: { value: 1.4 }, uOut: { value: 5.2 } },
    depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
  const backing = new THREE.Mesh(V.geo, back); backing.frustumCulled = false; backing.matrixAutoUpdate = false; backing.renderOrder = 9; V.scene.add(backing);

  // ---------------------------------------------------------------- layout boxes
  let A = null, portrait = false; // A = the painter's api for the frame being drawn
  const none = r => { r.x = r.y = r.w = r.h = 0; };
  const put = (r, x0, y0, x1, y1) => { r.x = (A.HX + x0) / A.K; r.y = (A.HY - y1) / A.K; r.w = (x1 - x0) / A.K; r.h = (y1 - y0) / A.K; };
  const hits = (r, x0, y0, x1, y1) => r.w > 0 && (A.HX + x1) / A.K > r.x && (A.HX + x0) / A.K < r.x + r.w && (A.HY - y0) / A.K > r.y && (A.HY - y1) / A.K < r.y + r.h;

  // ---------------------------------------------------------------- text helpers, in the current frame's units
  // red for small text: the original's red is too deep to reach 4.5:1 on a bright sky, so the letters take a lighter tint of it
  const redText = a => { A.col(A.HOSTILE, a); V.color(V.r, V.r * .42, V.r * .3, V.a); };
  const timeWidth = (t, size) => (digitsOf(Math.round(t * 1000) / 60000) * ADV + DOT + 2 * ADV + DOT + 3 * ADV - GAP) * size;
  function time(t, x, y, size) { // m:ss.mmm
    const ms = Math.round(Math.max(0, t) * 1000), m = ms / 60000 | 0;
    V.num(m, x, y, size); x += digitsOf(m) * ADV * size; V.text(':', x, y, size); x += DOT * size;
    V.num((ms / 1000 | 0) % 60, x, y, size, 0, 0, 2); x += 2 * ADV * size; V.text('.', x, y, size); x += DOT * size;
    V.num(ms % 1000, x, y, size, 0, 0, 3);
  }
  // signed seconds, three decimals, as V.num writes it
  const deltaWidth = (d, size) => ((digitsOf(Math.abs(d)) + 3) * ADV + DOT - GAP + (Math.round(d * 1000) ? (d < 0 ? .4 : .46) + GAP : 0)) * size;

  // ---------------------------------------------------------------- can the gate be seen? terrain and walls between the eye and it
  const along = race.course.frame(), eye = new THREE.Vector3();
  function blocked(g) {
    const c = race.course, ground = ctx.sys.terrain?.heightAt, s0 = ctx.sys.flight?.state?.s;
    if (s0 === undefined) return false;
    eye.setFromMatrixPosition(ctx.worldCamera.matrixWorld);
    const ahead = c.delta(s0, g.s), dx = g.x - eye.x, dy = g.y - eye.y, dz = g.z - eye.z;
    let tunnel = false;
    // where the sight line crosses the course's cross-sections: inside the bore, between the walls, above the ground?
    for (let a = 30; a < ahead - 20; a += 40) {
      c.at(s0 + a, along);
      const tan = along.tan, den = dx * tan.x + dy * tan.y + dz * tan.z; if (den < 1) continue;
      const t = ((along.pos.x - eye.x) * tan.x + (along.pos.y - eye.y) * tan.y + (along.pos.z - eye.z) * tan.z) / den; if (t <= 0 || t >= 1) continue;
      const x = eye.x + dx * t, y = eye.y + dy * t, z = eye.z + dz * t, lat = (x - along.pos.x) * along.right.x + (z - along.pos.z) * along.right.z;
      if (along.kind === KIND.tunnel) { tunnel = true; if (Math.hypot(lat, y - (along.ceil - along.halfW)) > along.halfW + 1) return true; }
      else if (along.kind === KIND.canyon) { if (Math.abs(lat) > along.halfW + 3 && y < along.ceil) return true; }
      else if (ground && ground(x, z) > y + 3) return true;
    }
    // a bend can carry the line far from the course: plain samples of the height field (not where a tunnel lies under the mountain)
    if (!tunnel && ground) for (let i = 1; i < 16; i++) { const t = i / 16; if (ground(eye.x + dx * t, eye.z + dz * t) > eye.y + dy * t + 3) return true; }
    return false;
  }
  const sight = new Float64Array(2); // 0: how much of the gate symbol is the seen one (1) or the hidden one (0); 1: s to the next test
  let sighted = -1, hidden = false;
  sight[0] = 1;
  function lookForGate(dt) {
    const g = race.gate(); if (!g) return;
    sight[1] -= dt;
    const changed = g.index !== sighted;
    if (changed || sight[1] <= 0) { hidden = blocked(g); sight[1] = .2; sighted = g.index; if (changed) sight[0] = hidden ? 0 : 1; }
    sight[0] += ((hidden ? 0 : 1) - sight[0]) * Math.min(1, dt * 8);
  }

  // ---------------------------------------------------------------- beside the speed block: place, penalty, BRAKE
  function place(u, xi, yc) {
    const field = race.rivals.list.length;
    let y = -64, low = -52;
    V.frame(-xi, yc, u);
    if (!P.attack && field > 0) {
      const n = field + 1, w = (digitsOf(P.place) * ADV + .42 + GAP + digitsOf(n) * ADV - GAP) * 12, x = -14 - w;
      A.col(A.BASE, .62); V.text('POS', -62, y, 9, 0);
      A.col(A.BASE, 1); V.lw = A.lw * 1.15; V.num(P.place, x, y, 12); V.text('/', x + digitsOf(P.place) * ADV * 12, y, 12); V.num(n, -14, y, 12, 1); V.lw = A.lw;
      low = y; y -= 17;
    }
    if (P.penalty > 0) {
      A.col(A.BASE, .62); V.text('PEN', -62, y, 9, 0);
      redText(1); V.text('S', -14, y, 9.5, 1); V.num(P.penalty, -14 - V.width('S', 9.5) - SPACE * 9.5, y, 9.5, 1, 0, 1, true);
      low = y;
    }
    if (low < -52) put(layout.place, -xi - 62 * u, yc + low * u, -xi - 14 * u, yc - 50 * u); else none(layout.place);
    // at the speed bar, where the original writes AB: the throttle is full unless the brake is held
    if (ctx.ac.brake > .3) { A.col(A.CAUTION, 1); if (A.inside) V.text('BRAKE', -62, 34, 9.5, 0); else V.text('BRAKE', 8, 37, 9.5, 0); }
    if (ctx.sys.flight?.state?.scraping) { redText(1); if (A.inside) V.text('SCRAPE', -14, ctx.ac.brake > .3 ? 48 : 34, 9.5, 1); else V.text('SCRAPE', 8, -46, 9.5, 0); }
  }

  // ---------------------------------------------------------------- bottom centre, where 9X and FLR sit: clock and lap, best under them
  function clock(u) {
    const bottom = ctx.input.touch ? safe.bottom + (portrait ? 178 : 34) : 46, y = -A.HY + bottom * A.K;
    V.frame(0, y, u);
    const wt = timeWidth(P.time, 12), label = V.width('LAP', 9) + SPACE * 9;
    const wl = label + (P.attack ? digitsOf(P.lap) * ADV - GAP : digitsOf(P.lap) * ADV + .42 + GAP + digitsOf(P.laps) * ADV - GAP) * 9.5;
    let x = -(wt + 16 + wl) / 2;
    A.col(A.BASE, 1); V.lw = A.lw * 1.15; time(P.time, x, 0, 12); V.lw = A.lw; x += wt + 16;
    A.col(A.BASE, .62); V.text('LAP', x, 0, 9, 0); x += label;
    A.col(A.BASE, 1); V.num(P.lap, x, 0, 9.5);
    if (!P.attack) { x += digitsOf(P.lap) * ADV * 9.5; V.text('/', x, 0, 9.5); V.num(P.laps, x + (.42 + GAP) * 9.5, 0, 9.5); }
    const best = race.best();
    let wide = wt + 16 + wl;
    if (best !== null) {
      const bl = V.width('BEST', 9) + SPACE * 9, w = bl + timeWidth(best, 9.5);
      A.col(A.BASE, .62); V.text('BEST', -w / 2, -18, 9, 0);
      A.col(A.BASE, 1); time(best, -w / 2 + bl, -18, 9.5);
      wide = Math.max(wide, w);
    }
    put(layout.clock, -wide / 2 * u, y + (best === null ? 0 : -18) * u, wide / 2 * u, y + 12 * u);
  }

  // ---------------------------------------------------------------- the split, two seconds, under the heading tape
  function split(u, ty) {
    const sp = P.split; none(layout.split); if (sp.t <= 0) return;
    const a = clamp(sp.t * 4, 0, 1), y = -46, label = sp.lap ? 'LAP' : 'GATE', d = sp.delta;
    const wl = V.width(label, 9) + (sp.lap ? 0 : SPACE * 9 + (digitsOf(sp.gate) * ADV - GAP) * 9.5);
    const showTime = sp.lap || d === null, wt = showTime ? timeWidth(sp.time, 12) : 0, wd = d === null ? 0 : deltaWidth(d, 12);
    const w = wl + 12 + wt + (wt && wd ? 10 : 0) + wd;
    V.frame(0, ty, u);
    let x = -w / 2;
    A.col(A.BASE, .62 * a); V.text(label, x, y, 9, 0);
    if (!sp.lap) { A.col(A.BASE, a); V.num(sp.gate, x + V.width(label, 9) + SPACE * 9, y, 9.5); }
    x += wl + 12;
    V.lw = A.lw * 1.15;
    if (showTime) { A.col(A.BASE, a); time(sp.time, x, y, 12); x += wt + 10; }
    if (d !== null) { if (d <= 0) A.col(A.BASE, a); else redText(a); V.num(d, x, y, 12, 0, 3, 1, true); }
    V.lw = A.lw;
    put(layout.split, -w / 2 * u, ty + (y - 2) * u, w / 2 * u, ty + (y + 14) * u);
  }

  // ---------------------------------------------------------------- aim point: the original's aiming cross (from the helmet), at the flight-path marker's scale
  const nose = new THREE.Vector3(), mark = new Float64Array(3); // x, y, shown
  function aim(u) {
    mark[2] = 0;
    if (P.phase === 'count') return;
    let p = ctx.sys.flight?.state?.aim;
    if (!p?.isVector3) p = nose.set(0, 0, -900).applyQuaternion(ctx.ac.quat).add(ctx.ac.pos);
    if (!A.project(p) || Math.abs(A.x) > A.HX * .9 || Math.abs(A.y) > A.HY * .85) return;
    mark[0] = A.x; mark[1] = A.y; mark[2] = 1;
    V.frame(A.x, A.y, 15 * u); A.col(A.BASE, .85);
    V.line(-.42, 0, -.12, 0); V.line(.42, 0, .12, 0); V.line(0, .42, 0, .12); V.line(0, -.42, 0, -.12);
  }

  // ---------------------------------------------------------------- where the player's jet is on screen: nose, tail, wing tips, fin tips
  const HULL = [0, -.9, -3.35, 0, -.8, 12.35, -5.35, -1, 7.6, 5.35, -1, 7.6, -2.15, 1.4, 10.5, 2.15, 1.4, 10.5], corner = new THREE.Vector3();
  function findJet() {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < HULL.length; i += 3) {
      corner.set(HULL[i], HULL[i + 1], HULL[i + 2]).applyQuaternion(ctx.ac.quat).add(ctx.ac.pos);
      if (!A.project(corner)) continue;
      x0 = Math.min(x0, A.x); x1 = Math.max(x1, A.x); y0 = Math.min(y0, A.y); y1 = Math.max(y1, A.y);
    }
    if (x1 < x0) none(layout.jet); else put(layout.jet, x0, y0, x1, y1);
  }

  // ---------------------------------------------------------------- the next gate: the original's steering diamond with its number and range.
  // Large on screen it speaks for itself (range only, then nothing), behind terrain or a wall it is an arrow, off screen the original's edge arrow.
  const chevron = (y) => { V.line(0, y, -.42, y + .4, A.lw * 1.25); V.line(0, y, .42, y + .4, A.lw * 1.25); };
  const word = () => (P.attack || P.lap < P.laps ? 'LINE' : 'FINISH');
  function gate() {
    none(layout.gate);
    const g = race.gate(); if (!g) return;
    goal.set(g.x, g.y, g.z);
    const d = goal.distanceTo(ctx.ac.pos), U = A.U, front = A.project(goal);
    if (!front || Math.abs(A.x) > A.HX - 1.1 * U || Math.abs(A.y) > A.HY - 1.1 * U) {
      if (P.phase === 'count') return;
      let x = A.cx, y = A.cy; if (!front && Math.abs(x) < Math.abs(y) * .5 + 1) x = x < 0 ? -Math.abs(y) - 1 : Math.abs(y) + 1; // straight behind: send the player round
      let l = Math.hypot(x, y) || 1; x /= l; y /= l;
      // where the original's arrow will sit on this bearing: if that is on the jet, it goes to the side instead
      l = 1 / Math.hypot(x / ((A.HX - 1.1 * U) * .93), y / ((A.HY - 1.1 * U) * .7));
      if (hits(layout.jet, x * l - U, y * l - 2 * U, x * l + U, y * l + U)) { x = x < 0 ? -1 : 1; y = 0; }
      A.edge(x, y, A.GATE, .85, 1, d);
      return;
    }
    const x = A.x, rw = A.F * g.halfW / A.z, rh = A.F * g.halfH / A.z;
    const k = smoothstep(rw, 2.2 * U, 4 * U), seen = P.phase === 'count' ? 1 : sight[0];
    // the data blocks win: a gate in plain sight needs no cue on top of them, a hidden one is shown just above
    let y = A.y; const block = hits(layout.speed, x - 1.3 * U, y - 1.3 * U, x + 1.3 * U, y + 1.3 * U) ? layout.speed : hits(layout.alt, x - 1.3 * U, y - 1.3 * U, x + 1.3 * U, y + 1.3 * U) ? layout.alt : null;
    if (block) { if (seen > .5) return; y = A.HY - block.y * A.K + .3 * U; }
    V.frame(x, y, U);
    const small = (1 - k) * seen, near = k * seen * clamp((A.HY * .28 - rw) / (A.HY * .08), 0, 1);
    if (small > .02 && small >= near) { // symbol
      A.col(A.GATE, .95 * small);
      const h = .5; V.line(-h, 0, 0, h); V.line(0, h, h, 0); V.line(h, 0, 0, -h); V.line(0, -h, -h, 0); V.line(0, -.03, 0, .03, A.lw * 1.6);
      if (g.finish) V.text(word(), 0, .82, .42, .5); else V.num(g.index, 0, .82, .46, .5);
      // the range goes under the diamond; if the jet is there it goes beside it (over it sit the number and the flight-path marker)
      const beside = hits(layout.jet, x - U, y - 1.3 * U, x + U, y - .7 * U);
      if (beside) A.range(.8, -.21, .42, 0, d); else A.range(0, -1.25, .42, .5, d);
      put(layout.gate, x - 1.2 * U, y - (beside ? .5 : 1.25) * U, x + (beside ? 2.2 : 1.2) * U, y + 1.3 * U);
    }
    else if (near > .02) { // large: the range over the gate, nothing round it
      const top = Math.min(rh / U + .45, (A.HY - y) / U - 3);
      A.col(A.GATE, .95 * near); A.range(0, top, .42, .5, d); if (g.finish) V.text(word(), 0, top + .65, .42, .5);
      put(layout.gate, x - 1.2 * U, y + top * U, x + 1.2 * U, y + (top + (g.finish ? 1.1 : .45)) * U);
    }
    if (seen < .98) { // something is in the way: an arrow down onto the place
      A.col(A.GATE, .95 * (1 - seen)); chevron(0); A.range(0, .65, .42, .5, d);
      if (seen < .5) put(layout.gate, x - .9 * U, y, x + .9 * U, y + 1.1 * U);
    }
  }

  // ---------------------------------------------------------------- rivals as the original draws a track: a small box, the name under it,
  // and for the one directly ahead and the one directly behind the gap
  const order = new Int8Array(8), orderD = new Float32Array(8), taken = new Float32Array(32), names = [];
  const nameOf = i => names[i] ?? (names[i] = String(race.rivals.list[i].name ?? '').toUpperCase());
  function tags() {
    const list = race.rivals.list, mine = P.gone; let count = 0, ahead = -1, behind = -1;
    for (let i = 0; i < list.length; i++) {
      const gap = P.rivalGone[i] - mine;
      if (gap >= 0) { if (ahead < 0 || gap < P.rivalGone[ahead] - mine) ahead = i; } else if (behind < 0 || gap > P.rivalGone[behind] - mine) behind = i;
      const d = list[i].pos.distanceTo(ctx.ac.pos); if (d > TAG_FAR) continue;
      let j = count; while (j > 0 && orderD[j - 1] > d) j--;
      if (j >= 7) continue;
      for (let m = Math.min(count, 6); m > j; m--) { order[m] = order[m - 1]; orderD[m] = orderD[m - 1]; }
      order[j] = i; orderD[j] = d; if (count < 7) count++;
    }
    const U = A.U, K = A.K, touch = !!ctx.input.touch; let drawn = 0;
    for (let n = 0; n < count; n++) {
      const i = order[n], d = orderD[n];
      if (!A.project(list[i].pos)) continue;
      const x = A.x, y = A.y, name = nameOf(i), gapped = i === ahead || i === behind, gap = Math.round(P.rivalGone[i] - mine);
      const size = A.F * 15 / Math.max(d, 20) / U, h = Math.max(.36, size * .5 + .15), boxed = h < 1.5; // close up the jet itself is the marker
      const nw = V.width(name, .42), gw = gapped ? (digitsOf(Math.abs(gap)) * ADV - GAP + (gap ? .46 + GAP : 0) + SPACE + .7) * .42 : 0;
      const half = Math.max(boxed ? h : 0, nw / 2, gw / 2) * U, below = boxed ? h + .72 : -(Math.min(size * .25, 1.4) + .6) - (gapped ? .62 : 0);
      const ly = y - below * U, y0 = ly - (gapped ? .62 * U : 0), y1 = boxed ? y + h * U : ly + .42 * U, x0 = x - half, x1 = x + half;
      if (x0 < -A.HX + (safe.left + 6) * K || x1 > A.HX - (safe.right + 6) * K || y1 > A.HY - (run.tapeTop + 16) * K || y0 < -A.HY + 30 * K) continue;
      if (touch && y0 < -A.HY + Math.min(250 * K, A.HY * .84) && (x0 < -A.HX + 200 * K || x1 > A.HX - 170 * K)) continue; // under the thumbs
      if (hits(layout.jet, x0, y0, x1, y1)) continue; // never on the player's jet
      if (hits(layout.speed, x0, y0, x1, y1) || hits(layout.alt, x0, y0, x1, y1) || hits(layout.place, x0, y0, x1, y1) || hits(layout.tape, x0, y0, x1, y1) ||
        hits(layout.split, x0, y0, x1, y1) || hits(layout.gate, x0 - U, y0 - U / 2, x1 + U, y1 + U / 2) || hits(layout.clock, x0, y0, x1, y1)) continue;
      if (mark[2] && x1 > mark[0] - U && x0 < mark[0] + U && y1 > mark[1] - U && y0 < mark[1] + U) continue;
      let busy = false; for (let m = 0; m < drawn * 4; m += 4) if (x1 > taken[m] - .15 * U && x0 < taken[m + 2] + .15 * U && y1 > taken[m + 1] && y0 < taken[m + 3]) { busy = true; break; }
      if (busy) continue;
      taken[drawn * 4] = x0; taken[drawn * 4 + 1] = y0; taken[drawn * 4 + 2] = x1; taken[drawn * 4 + 3] = y1; drawn++;
      const a = clamp((TAG_FAR - d) / (TAG_FAR - TAG_NEAR), 0, 1) * .8;
      A.col(A.BASE, a);
      if (boxed) { V.frame(x, y, U); V.rect(-h, -h, 2 * h, 2 * h); }
      V.frame(x, ly, U); V.text(name, 0, 0, .42, .5);
      if (gapped) { const left = -gw / 2; V.num(gap, left, -.62, .42, 0, 0, 1, true); V.text('M', left + gw - .7 * .42, -.62, .42, 0); }
    }
  }

  // ---------------------------------------------------------------- the count, with the seeker's depleting ring
  function countdown(u) {
    if (P.phase !== 'count' || P.count <= .25 || P.count > 3.05) return;
    const c = Math.ceil(P.count - .02), device = ctx.input.device;
    V.frame(0, A.HY * .4, u);
    A.col(A.BASE, 1); V.lw = A.lw * 1.25; V.num(c, 0, -11, 22, .5); V.lw = A.lw;
    V.arc(0, 0, 24, 90, 90 + 359.9 * clamp(P.count - (c - 1), 0, 1));
    A.col(A.BASE, .62); V.text(device === 'pad' ? 'A TO SKIP' : device === 'touch' || ctx.input.touch ? 'TAP TO SKIP' : 'SPACE TO SKIP', 0, -42, 9, .5);
  }

  // ---------------------------------------------------------------- warnings and calls, where and how the original writes its warnings
  function calls() {
    const m = P.message; let s = null, role = A.BASE, a = 1, size = .8;
    if (P.wrongWay) { s = 'WRONG WAY'; role = A.HOSTILE; if ((ctx.time * 4) % 1 > .6) a = .6; }
    else if (P.offCourse) { s = 'OFF COURSE'; role = A.CAUTION; }
    else if (m.t > 0) { s = m.text; role = m.tone === 'bad' ? A.HOSTILE : m.tone === 'warn' ? A.CAUTION : A.BASE; a = clamp(m.t * 3, 0, 1); size = .66; }
    if (!s) return;
    const W = ctx.cssSize.x, H = ctx.cssSize.y, u = 24 * A.K * clamp(Math.min(W / 900, H / 620), .7, 1.2);
    size = Math.min(size, (2 * A.HX - 32 * A.K) / (V.width(s, 1) * u));
    V.frame(0, A.HY - (run.tapeTop + (H < 520 ? 64 : 76) + (layout.split.w ? 16 : 0)) * A.K, u);
    if (role === A.HOSTILE) redText(a); else A.col(role, a); V.lw = A.lw * 1.25; V.text(s, 0, 0, size, .5); V.lw = A.lw;
  }

  // lap and clock under the height block, in the helmet's rows
  function lapInside(x, y, U) {
    V.frame(x, y, U); A.col(A.BASE, .86); V.text('LAP', -1.22, -3.02, .42, 0);
    if (P.attack) V.num(P.lap, 1.2, -3.02, .46, 1); else { V.num(P.laps, 1.2, -3.02, .46, 1); const w = digitsOf(P.laps) * ADV * .46; V.text('/', 1.2 - w - .16, -3.02, .46, .5); V.num(P.lap, 1.2 - w - .34, -3.02, .46, 1); }
    A.col(A.BASE, 1); time(P.time, -1.22, -3.76, .46); put(layout.clock, x - 1.3 * U, y - 3.9 * U, x + 1.3 * U, y - 2.5 * U);
  }

  // from the cockpit the helmet draws its own speed and height blocks on the jet; the race layer keeps clear of them and puts the place under the speed block
  function paintInside() {
    const u = A.chaseU(), ty = A.HY - run.tapeTop * A.K, U = A.U, on = Number.isFinite(A.blockX);
    none(layout.tape); none(layout.heading); none(layout.speed); none(layout.alt); none(layout.place); none(layout.jet);
    if (on) {
      const w = U / 20.7, x = A.blockX, y = A.blockY; // chase units at the helmet's text size
      put(layout.speed, x - 1.35 * U, y - 3.2 * U, x + 1.35 * U, y + .7 * U); put(layout.alt, -x - 1.35 * U, y - 2.9 * U, -x + 1.35 * U, y + .7 * U);
      place(w, -(x + 38 * w), y - .9 * U); lapInside(-x, y, U);
    } else none(layout.clock);
    split(u, ty); mark[2] = 0; gate(); tags(); countdown(u); calls();
  }

  function paint(api) {
    A = api; if (A.inside) { paintInside(); return; }
    const u = A.chaseU(), xi = A.chaseX(u), yc = A.chaseY(u), ty = A.HY - run.tapeTop * A.K, tw = Math.min(118 * u, A.HX - 18 * A.K);
    // where the flight HUD has just drawn
    put(layout.tape, -tw, ty - 26 * u, tw, ty + 22 * u);
    put(layout.heading, -15 * u, ty - 26 * u, 15 * u, ty - 12 * u);
    put(layout.speed, -xi - 62 * u, yc - 50 * u, -xi + (ctx.ac.brake > .3 || ctx.sys.flight?.state?.scraping ? 48 : 6) * u, yc + 48 * u);
    put(layout.alt, xi - 10 * u, yc - 50 * u, xi + 80 * u, yc + 48 * u);
    place(u, xi, yc); clock(u); split(u, ty);
    findJet(); aim(u); gate(); tags();
    countdown(u); calls();
  }

  return {
    layout, safe,
    resize() {
      if (probe) { const s = getComputedStyle(probe); safe.top = parseFloat(s.paddingTop) || 0; safe.right = parseFloat(s.paddingRight) || 0; safe.bottom = parseFloat(s.paddingBottom) || 0; safe.left = parseFloat(s.paddingLeft) || 0; }
    },
    update(dt) {
      const W = ctx.cssSize.x, H = ctx.cssSize.y, k = ctx.size.y / H;
      portrait = H > W * 1.15;
      // the tape where the original has it, but below the Run, Help and Pause buttons on a narrow upright phone, and below a notch
      run.tapeTop = safe.top + (H < 520 ? 40 : ctx.input.touch && portrait && W < 700 ? 84 : 62);
      back.uniforms.uIn.value = 1.4 * k; back.uniforms.uOut.value = 5.2 * k; back.uniforms.uPad.value = 5.2 * k + 1;
      lookForGate(dt);
      sym.update(dt);
    },
    render(target) { sym.render(target); },
  };
}
