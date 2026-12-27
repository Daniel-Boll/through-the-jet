// Speed and contact effects for the Run (owner: WP5).
// createFx(ctx, jets) -> { group, update(dt), burst(pos), reset() }; jets: [{ pos, quat }], player first (ctx.ac), then rivals.list entries.
// Everything is one preallocated batch of camera-facing quads (one draw, premultiplied blending, nothing allocated per frame):
//   exhaust trail and nozzle glow, wingtip lines, passing snow and speed streaks, snow blown up in low flight, scrape sparks, crash burst.
import * as THREE from 'three';
import { PRECISION, OUT, COMMON } from '../core/glsl.js';
import { ATMO_GLSL } from '../world/atmosphere.js';
import { NOZZLE, RELIGHT, BRAKING, fastness } from './jets.js';

const MAXQ = 3072, STRIDE = 14, NP = 1100, NH = 64, TIP = [5.3, -1.0, 8.25];
const RIBBON = 0, LINE = 1, PUFF = 2, GLOW = 3, DISC = 4, SPARK = 5, FLAME = 6;
const P_SNOW = 1, P_SPARK = 2, P_FIRE = 3, P_FLASH = 4, P_SMOKE = 5;

const VERT = `in vec2 aUv;in vec4 aCol;in vec4 aP;in float aCov;uniform float uTime;
${ATMO_GLSL}
out vec2 vUv;out vec4 vCol;out vec4 vP;out float vCov;out vec3 vRel;out float vY;
void main(){ vec3 wp=(modelMatrix*vec4(position,1.)).xyz; vec3 c=aCol.rgb;
  if(aP.x>1.5&&aP.x<2.5) c*=atmoKeyLight(wp)*.235+atmoAmbient(vec3(0.,1.,0.))*.95; // snow: lit like the ground it came from
  vCol=vec4(atmoApply(c,wp),aCol.a); vUv=aUv; vP=aP; vCov=aCov; vRel=wp-cameraPosition; vY=wp.y;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

const FRAG = `in vec2 vUv;in vec4 vCol;in vec4 vP;in float vCov;in vec3 vRel;in float vY;uniform float uTime;
${COMMON}
void main(){ int k=int(vP.x+.5); float a=vCol.a, seed=vP.y; vec3 c=vCol.rgb;
  if(k==${RIBBON}){ float u=abs(vUv.x), t=vUv.y;
    float n=vnoise(vec2(vUv.x*2.2+seed, t*13.-uTime*31.)), n2=vnoise(vec2(vUv.x*5.+seed*3., t*34.-uTime*55.));
    a*=exp(-u*u*3.4)*(1.-smoothstep(.75,1.,u))*mix(1.,.45+.75*n+.35*n2,smoothstep(0.,.35,t));
    c+=vec3(2.6,1.2,.35)*exp(-u*u*18.)*pow(1.-clamp(t*7.,0.,1.),2.); }
  else if(k==${LINE}){ a*=1.-smoothstep(.35,1.,abs(vUv.x)); }
  else if(k==${PUFF}){ float s=sin(seed*6.3),co=cos(seed*6.3); vec2 p=mat2(co,s,-s,co)*vUv; float r=length(vUv);
    float n=fbm(p*2.3+seed*17.,3); a*=smoothstep(1.,.2,r+(.5-n)*1.1); c*=.86+.3*n+.12*vUv.y; a*=smoothstep(vP.w-.4,vP.w+1.6,vY); }
  else if(k==${GLOW}){ float r2=dot(vUv,vUv); a*=exp(-r2*4.5)*(1.-smoothstep(.7,1.,r2)); }
  else if(k==${DISC}){ float r=length(vUv), an=atan(vUv.y,vUv.x); float fl=.85+.15*vnoise(vec2(an*5.+seed, uTime*27.));
    float core=exp(-pow(r*2.4,4.)), ring=exp(-pow((r-.52*fl)*8.,2.)), halo=exp(-r*r*5.)*(1.-smoothstep(.8,1.,r));
    c=c*(core*.95+halo*.18)+vCol.rgb*vec3(.9,.36,.1)*ring*.9;
    float shape=clamp(core+ring*.7,0.,1.); oColor=vec4(c*a,clamp(shape*a*vCov,0.,1.)); oData=vec4(vP.z*oColor.a,length(vRel)*.001*oColor.a,0.,oColor.a); return; }
  else if(k==${FLAME}){ float r=length(vUv); float n=fbm(vUv*2.6+seed*23.+vec2(0.,-uTime*3.),4);
    a*=smoothstep(1.,.35,r+(.55-n)*1.5); c*=.35+1.5*smoothstep(.35,.75,n)*(1.-r*.6); }
  else { float u=abs(vUv.x); a*=(1.-smoothstep(.3,1.,u))*smoothstep(1.,.2,vUv.y); }
  if(a<=.002) discard;
  float cov=clamp(a*vCov,0.,1.); oColor=vec4(c*a,cov); oData=vec4(vP.z*cov,length(vRel)*.001*cov,0.,cov); }`;

export function createFx(ctx, jets) {
  const data = new Float32Array(MAXQ * 4 * STRIDE), ib = new THREE.InterleavedBuffer(data, STRIDE); ib.setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0)); geo.setAttribute('aUv', new THREE.InterleavedBufferAttribute(ib, 2, 3));
  geo.setAttribute('aCol', new THREE.InterleavedBufferAttribute(ib, 4, 5)); geo.setAttribute('aP', new THREE.InterleavedBufferAttribute(ib, 4, 9));
  geo.setAttribute('aCov', new THREE.InterleavedBufferAttribute(ib, 1, 13));
  const index = new Uint16Array(MAXQ * 6); for (let q = 0; q < MAXQ; q++) index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 2, q * 4 + 1, q * 4 + 3], q * 6);
  geo.setIndex(new THREE.BufferAttribute(index, 1)); geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({ name: 'runfx', glslVersion: THREE.GLSL3, uniforms: ctx.U, vertexShader: VERT, fragmentShader: PRECISION + OUT + FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 2001; mesh.matrixAutoUpdate = true;
  const group = new THREE.Group(); group.name = 'runfx'; group.add(mesh);

  // ---------------------------------------------------------------- batch writer (positions relative to the camera)
  let nq = 0; const range = { start: 0, count: 0 }, C = new THREE.Vector3(), F = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3();
  let pix = .001; // world size of one pixel at 1 m
  function vert(i, x, y, z, u, v, r, g, b, a, kind, seed, heat, gy, cov) {
    const o = i * STRIDE; data[o] = x - C.x; data[o + 1] = y - C.y; data[o + 2] = z - C.z; data[o + 3] = u; data[o + 4] = v; data[o + 5] = r; data[o + 6] = g; data[o + 7] = b; data[o + 8] = a;
    data[o + 9] = kind; data[o + 10] = seed; data[o + 11] = heat; data[o + 12] = gy; data[o + 13] = cov;
  }
  // camera-facing square of half-size s
  function sprite(x, y, z, s, r, g, b, a, kind, seed, heat, gy, cov) {
    if (nq >= MAXQ || a <= 0) return; const v = nq++ * 4;
    for (let k = 0; k < 4; k++) { const u = k & 1 ? 1 : -1, w = k & 2 ? 1 : -1; vert(v + k, x + (R.x * u + U.x * w) * s, y + (R.y * u + U.y * w) * s, z + (R.z * u + U.z * w) * s, u, w, r, g, b, a, kind, seed, heat, gy, cov); }
  }
  // strip: points SP, half widths SW, colours SC (rgba), along-coordinate SV
  const SP = new Float64Array(3 * (NH + 4)), SW = new Float32Array(NH + 4), SC = new Float32Array(4 * (NH + 4)), SV = new Float32Array(NH + 4), SS = new Float32Array(6 * (NH + 4));
  function strip(n, kind, seed, heat, cov) {
    if (n < 2) return;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3, p = i * 3;
      const dx = SP[b] - SP[a], dy = SP[b + 1] - SP[a + 1], dz = SP[b + 2] - SP[a + 2], vx = C.x - SP[p], vy = C.y - SP[p + 1], vz = C.z - SP[p + 2];
      let sx = dy * vz - dz * vy, sy = dz * vx - dx * vz, sz = dx * vy - dy * vx; const l = Math.hypot(sx, sy, sz) || 1, dist = Math.hypot(vx, vy, vz);
      let w = SW[i], fade = 1;
      if (kind === LINE) { const min = dist * pix * 1.3, max = dist * pix * 2.6; if (w < min) { fade = Math.sqrt(w / min); w = min; } else if (w > max) w = max; } // a few pixels wide at any range
      SC[i * 4 + 3] *= fade; sx *= w / l; sy *= w / l; sz *= w / l;
      const q = i * 6; SS[q] = SP[p] - sx; SS[q + 1] = SP[p + 1] - sy; SS[q + 2] = SP[p + 2] - sz; SS[q + 3] = SP[p] + sx; SS[q + 4] = SP[p + 1] + sy; SS[q + 5] = SP[p + 2] + sz;
    }
    for (let i = 0; i < n - 1 && nq < MAXQ; i++) {
      if (SC[i * 4 + 3] <= .001 && SC[i * 4 + 7] <= .001) continue;
      const v = nq++ * 4;
      for (let k = 0; k < 4; k++) {
        const j = i + (k >> 1), side = k & 1, q = j * 6 + side * 3, c = j * 4;
        vert(v + k, SS[q], SS[q + 1], SS[q + 2], side ? 1 : -1, SV[j], SC[c], SC[c + 1], SC[c + 2], SC[c + 3], kind, seed, heat, 0, cov);
      }
    }
  }
  function point(i, x, y, z, w, v, r, g, b, a) { SP[i * 3] = x; SP[i * 3 + 1] = y; SP[i * 3 + 2] = z; SW[i] = w; SV[i] = v; SC[i * 4] = r; SC[i * 4 + 1] = g; SC[i * 4 + 2] = b; SC[i * 4 + 3] = a; }
  // short straight streak from head to tail
  function streak(x, y, z, tx, ty, tz, w, r, g, b, a, kind, seed, heat, cov) {
    point(0, x, y, z, w, 0, r, g, b, a); point(1, (x + tx) / 2, (y + ty) / 2, (z + tz) / 2, w, .5, r, g, b, a * .7); point(2, tx, ty, tz, w * .6, 1, r, g, b, 0); strip(3, kind, seed, heat, cov);
  }

  // ---------------------------------------------------------------- per-jet history
  const tracks = jets.map((j, i) => ({ H: new Float64Array(NH * 10), head: 0, count: 0, last: new THREE.Vector3(), lit: 1, power: .9, len: 30, tip: 0, spray: 0, seed: i * 7.31, vel: new THREE.Vector3() }));
  const V = new THREE.Vector3(), W = new THREE.Vector3(), Q = new THREE.Quaternion(), BK = new THREE.Vector3();
  let time = 0;
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const ground = (x, z) => { const t = ctx.sys.terrain; return t && t.heightAt ? t.heightAt(x, z) : -1e9; };
  const body = (j, x, y, z, out) => out.set(x, y, z).applyQuaternion(j.quat).add(j.pos);

  function record(j, t, dt) {
    const speed = j.vel ? j.vel.length() : t.last.distanceTo(j.pos) / dt;
    if (t.count && t.last.distanceTo(j.pos) > Math.max(70, speed * dt * 3)) t.count = 0; // teleport
    t.last.copy(j.pos); if (j.vel) t.vel.copy(j.vel);
    // no boost: the flame is out while BRAKE is held, otherwise lit; speed makes it longer and brighter
    const braking = (j.brake || 0) > BRAKING, v = t.vel.length(), fast = fastness(v);
    t.lit = Math.max(0, Math.min(1, t.lit + (braking ? -dt : dt) / RELIGHT));
    t.power = j.throttle === 0 ? 0 : t.lit * (.82 + .18 * fast); t.len += (24 + 12 * fast - t.len) * Math.min(1, dt * 4);
    const turn = j === ctx.ac ? Math.max(Math.abs(ctx.ac.stick?.x || 0), Math.abs(ctx.ac.stick?.y || 0) * .8) : (j.turn || 0);
    const want = Math.max(smooth(.45, .85, turn), .45 * smooth(550, 630, v)); t.tip += (want - t.tip) * Math.min(1, dt * (want > t.tip ? 9 : 4)); // hard turns, and fainter near top speed
    t.head = (t.head + 1) % NH; t.count = Math.min(NH, t.count + 1);
    const o = t.head * 10, H = t.H;
    body(j, NOZZLE.x, NOZZLE.y, NOZZLE.z + .35, V); H[o] = V.x; H[o + 1] = V.y; H[o + 2] = V.z;
    body(j, -TIP[0], TIP[1], TIP[2], V); H[o + 3] = V.x; H[o + 4] = V.y; H[o + 5] = V.z;
    body(j, TIP[0], TIP[1], TIP[2], V); H[o + 6] = V.x; H[o + 7] = V.y; H[o + 8] = V.z;
    H[o + 9] = t.tip;
  }

  function drawJet(j, t, i) {
    if (!t.count) return;
    const H = t.H, own = i === 0, o0 = t.head * 10, dist = Math.hypot(H[o0] - C.x, H[o0 + 1] - C.y, H[o0 + 2] - C.z);
    if (dist > 2500) return;
    const p = t.power, flick = .92 + .08 * Math.sin(time * 61 + t.seed) * Math.sin(time * 37 + t.seed * 2);
    BK.set(0, 0, 1).applyQuaternion(j.quat);
    if (p > .02) {
      // --- exhaust trail: resample the flown path behind the nozzle
      const L = (own ? t.len : t.len * .65) * Math.max(.05, t.lit), N = own ? 18 : 9, step = L / (N - 1), strength = Math.min(1, p * 1.4) * flick * (own ? 1 : .6); // rivals: shorter and fainter, the player's own carries the speed
      let h = t.head, used = 1, x = H[o0], y = H[o0 + 1], z = H[o0 + 2], acc = 0, k = 0, dx = BK.x, dy = BK.y, dz = BK.z;
      while (k < N) {
        const want = k * step; let nx = x, ny = y, nz = z, seg = 0;
        while (used < t.count) { const g = ((h + NH - 1) % NH) * 10; nx = H[g]; ny = H[g + 1]; nz = H[g + 2]; seg = Math.hypot(nx - x, ny - y, nz - z); if (acc + seg >= want && seg > .01) break; acc += seg; x = nx; y = ny; z = nz; h = (h + NH - 1) % NH; used++; seg = 0; }
        let px, py, pz;
        if (seg > 0) { const f = (want - acc) / seg; px = x + (nx - x) * f; py = y + (ny - y) * f; pz = z + (nz - z) * f; }
        else { const f = want - acc; px = x + dx * f; py = y + dy * f; pz = z + dz * f; }
        const u = k / (N - 1), cd = Math.hypot(px - C.x, py - C.y, pz - C.z), near = smooth(2, 9, cd);
        const hot = Math.max(0, 1 - u * 6), mid = Math.max(0, 1 - u * 1.25);
        const r = .42 + mid * .38 + hot * 1.5, g = .11 + mid * mid * .13 + hot * .75, b = .045 + mid * mid * .03 + hot * .28; // peach-orange, white at the root
        const al = strength * near * (u < .15 ? .9 : .9 * Math.pow(1 - (u - .15) / .85, 1.35));
        point(k, px, py, pz, (.55 + .38 * Math.sin(Math.min(1, u * 3) * 1.57) * (1 - .65 * u)) * (.7 + .45 * p), u, r, g, b, al);
        k++;
      }
      strip(N, RIBBON, t.seed, 2.2, .97);
      // --- nozzle: white-hot disc and ring, then a soft orange bloom (kept at least a few pixels wide so far jets still show it)
      const nx = H[o0] + BK.x * .55, ny = H[o0 + 1] + BK.y * .55, nz = H[o0 + 2] + BK.z * .55;
      const behind = (C.x - nx) * BK.x + (C.y - ny) * BK.y + (C.z - nz) * BK.z > 0 ? 1 : .35;
      const min = dist * pix * 3.5, close = own ? 1 : smooth(8, 30, dist);
      sprite(nx, ny, nz, Math.max(.72 * (.75 + .35 * p), min), 4.2 * p, 2.1 * p, .65 * p, behind * flick * close * t.lit, DISC, t.seed, 3, 0, .7);
      sprite(nx + BK.x * .8, ny + BK.y * .8, nz + BK.z * .8, Math.max(1.1 + .8 * p, min * 2.4), 1.3, .24, .02, .24 * p * behind * flick * close, GLOW, t.seed, .8, 0, .25);
    }
    // --- wingtip lines
    for (let s = 0; s < 2; s++) {
      const off = 3 + s * 3; let h = t.head, n = 0, acc = 0, lx = H[o0 + off], ly = H[o0 + off + 1], lz = H[o0 + off + 2], any = 0;
      const L = own ? 55 : 30; // short, thin and gone with distance: long bright ones from eight jets read as wires
      for (let k = 0; k < t.count && n < NH && acc < L; k++) {
        const g = h * 10, x = H[g + off], y = H[g + off + 1], z = H[g + off + 2]; acc += Math.hypot(x - lx, y - ly, z - lz); lx = x; ly = y; lz = z;
        const u = Math.min(1, acc / L), str = H[g + 9], cd = Math.hypot(x - C.x, y - C.y, z - C.z);
        const al = str * (1 - u) * smooth(0, .02, u + .012) * smooth(1.5, 5, cd) * (1 - smooth(30, 220, cd)) * (own ? .6 : .35); any += al;
        point(n++, x, y, z, .022 + u * .03, u, 2.2, 2.4, 2.8, al);
        h = (h + NH - 1) % NH;
      }
      if (any > .02) strip(n, LINE, t.seed, .4, 1);
    }
  }

  // ---------------------------------------------------------------- particles
  const PP = new Float32Array(NP * 3), PV = new Float32Array(NP * 3), PA = new Float32Array(NP), PL = new Float32Array(NP), PS0 = new Float32Array(NP), PS1 = new Float32Array(NP), PG = new Float32Array(NP), PT = new Uint8Array(NP), PSD = new Float32Array(NP), PO = new Float32Array(NP);
  let pn = 0, rs = 1;
  const rnd = () => (rs = (rs * 16807) % 2147483647) / 2147483647, rnd2 = () => rnd() * 2 - 1;
  function spawn(type, x, y, z, vx, vy, vz, life, s0, s1, gy, opacity) {
    const i = pn = (pn + 1) % NP; PT[i] = type; PP[i * 3] = x; PP[i * 3 + 1] = y; PP[i * 3 + 2] = z; PV[i * 3] = vx; PV[i * 3 + 1] = vy; PV[i * 3 + 2] = vz;
    PA[i] = 0; PL[i] = life; PS0[i] = s0; PS1[i] = s1; PG[i] = gy; PO[i] = opacity; PSD[i] = rnd();
  }
  function stepParticles(dt) {
    for (let i = 0; i < NP; i++) {
      const t = PT[i]; if (!t) continue;
      if ((PA[i] += dt) >= PL[i]) { PT[i] = 0; continue; }
      const drag = Math.exp(-dt * (t === P_SPARK ? 1.2 : t === P_SNOW ? 1.6 : t === P_SMOKE ? 2.2 : 3)), q = i * 3;
      PV[q] *= drag; PV[q + 1] = PV[q + 1] * drag - (t === P_SPARK ? 40 : t === P_SNOW ? 7 : -6) * dt; PV[q + 2] *= drag;
      PP[q] += PV[q] * dt; PP[q + 1] += PV[q + 1] * dt; PP[q + 2] += PV[q + 2] * dt;
      if (t === P_SPARK && PP[q + 1] < PG[i]) { PP[q + 1] = PG[i]; PV[q + 1] = Math.abs(PV[q + 1]) * .4; }
    }
  }
  function drawParticles() {
    // two passes: snow and smoke first, fire and sparks over them
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < NP; i++) {
      const t = PT[i]; if (!t || (t === P_SNOW || t === P_SMOKE ? 0 : 1) !== pass) continue;
      const q = i * 3, x = PP[q], y = PP[q + 1], z = PP[q + 2], u = PA[i] / PL[i], size = PS0[i] + (PS1[i] - PS0[i]) * Math.sqrt(u);
      const cd = Math.hypot(x - C.x, y - C.y, z - C.z); if (cd > 3000) continue;
      if (t === P_SNOW) sprite(x, y, z, size, .9, .92, .95, PO[i] * (1 - u) * smooth(0, .12, u + .04) * smooth(size * .6, size * 2.5 + 3, cd), PUFF, PSD[i], .35, PG[i], 1);
      else if (t === P_SPARK) streak(x, y, z, x - PV[q] * .0022 - rnd2() * .05, y - PV[q + 1] * .011, z - PV[q + 2] * .0022, Math.max(.045, cd * pix), 16, 7.5 - u * 5, 1.6 - u * 1.4, 1 - u, SPARK, PSD[i], 3, 0);
      else if (t === P_FIRE) sprite(x, y, z, size, 4.2 - u * 3.5, 1.05 - u * .98, .1 - u * .095, PO[i] * (1 - u * u) * smooth(2, 12, cd), FLAME, PSD[i], 2.5, 0, .95);
      else if (t === P_SMOKE) sprite(x, y, z, size, .05, .046, .045, PO[i] * (1 - u) * smooth(0, .25, u) * smooth(size, size * 3, cd), FLAME, PSD[i], .7, 0, 1);
      else sprite(x, y, z, size, 14, 9, 4.5, (1 - u) * (1 - u), GLOW, 0, 3, 0, 0);
    }
  }

  // ---------------------------------------------------------------- passing snow and speed streaks (fixed in the world, the camera flies through them)
  const NS = 150, SX = new Float32Array(NS * 3), SL = new Uint8Array(NS), camPrev = new THREE.Vector3(), camVel = new THREE.Vector3(), CV = new THREE.Vector3();
  let camHas = false, covered = false;
  function seedStreak(i, ahead) {
    // placed in a ring round the line of flight so the middle of the view stays clear
    const d = ahead ? 30 + rnd() * 130 : rnd() * 160, ang = rnd() * 6.2832, rad = 5 + Math.pow(rnd(), .8) * 34, s = camVel.length() || 1;
    const fx = camVel.x / s, fy = camVel.y / s, fz = camVel.z / s;
    SX[i * 3] = C.x + fx * d + R.x * Math.cos(ang) * rad + U.x * Math.sin(ang) * rad * .7;
    SX[i * 3 + 1] = C.y + fy * d + R.y * Math.cos(ang) * rad + U.y * Math.sin(ang) * rad * .7;
    SX[i * 3 + 2] = C.z + fz * d + R.z * Math.cos(ang) * rad + U.z * Math.sin(ang) * rad * .7;
    SL[i] = 1;
  }
  const STREAKS = 1;                                  // the reference has none (its speed is motion blur): a faint trace only, 0 = off
  function drawStreaks() {
    const speed = camVel.length(), k = STREAKS * smooth(330, 600, speed); if (k <= 0) return;
    const fast = fastness(speed);
    const ix = camVel.x / speed, iy = camVel.y / speed, iz = camVel.z / speed;
    for (let i = 0; i < NS; i++) {
      let dx = SX[i * 3] - C.x, dy = SX[i * 3 + 1] - C.y, dz = SX[i * 3 + 2] - C.z, along = dx * ix + dy * iy + dz * iz;
      if (!SL[i] || along < -6 || along > 200 || dx * dx + dy * dy + dz * dz > 40000) { seedStreak(i, SL[i] === 1); dx = SX[i * 3] - C.x; dy = SX[i * 3 + 1] - C.y; dz = SX[i * 3 + 2] - C.z; along = dx * ix + dy * iy + dz * iz; }
      const cd = Math.hypot(dx, dy, dz), x = SX[i * 3], y = SX[i * 3 + 1], z = SX[i * 3 + 2], flake = i % 5 > 1;
      if (flake && covered) continue;
      // view-space angle from the line of sight: nothing in the middle of the frame
      const off = 1 - (dx * F.x + dy * F.y + dz * F.z) / cd, edge = smooth(.015, .09, off);
      const fade = k * edge * smooth(4, 12, cd) * (1 - smooth(70, 150, cd));
      if (fade <= .01) continue;
      if (flake) { const len = .0045 + .002 * fast; streak(x, y, z, x + camVel.x * len, y + camVel.y * len, z + camVel.z * len, Math.max(.03, cd * pix * .8), 1.25, 1.3, 1.4, .45 * fade, LINE, i, .35, .9); }
      else { const len = .012 + .012 * fast; streak(x, y, z, x + camVel.x * len, y + camVel.y * len, z + camVel.z * len, Math.max(.018, cd * pix * .7), 1.4, 1.5, 1.7, (.03 + .13 * fast * fast) * fade, LINE, i, .4, .7); }
    }
  }

  // ---------------------------------------------------------------- emitters
  function lowSpray(j, t, dt, i) {
    const near = i === 0 || Math.hypot(j.pos.x - C.x, j.pos.z - C.z) < 700; if (!near || j.throttle === 0) return;
    body(j, 0, -.9, 7, V); const g = ground(V.x, V.z), h = V.y - g;
    if (i === 0) covered = g > j.pos.y + 2;
    if (h > 17 || h < -3) return;
    const k = 1 - smooth(3, 17, h), speed = t.vel.length(); t.spray += dt * (26 + 80 * k) * smooth(80, 250, speed) * (i === 0 ? 1 : .5);
    for (; t.spray >= 1; t.spray -= 1) {
      const side = rnd() < .5 ? -1 : 1, lx = side * (1.2 + rnd() * 4.5);
      body(j, lx, -1, 9 + rnd() * 9, W); const gy = ground(W.x, W.z); if (gy > j.pos.y + 2) continue;
      BK.set(side, 0, 0).applyQuaternion(j.quat);
      const out = 6 + rnd() * 16;
      spawn(P_SNOW, W.x, gy + .3 + rnd() * .5, W.z, t.vel.x * .82 + BK.x * out, 2 + rnd() * 7 * k, t.vel.z * .82 + BK.z * out, .35 + rnd() * .5, .6 + rnd() * .8, 2 + rnd() * 3 * k + 1, gy, .16 + .36 * k);
    }
  }
  let sparkAcc = 0;
  function scrape(j, t, dt) {
    sparkAcc += dt * 260;
    body(j, 0, -1.9, 6, V); const g = ground(V.x, V.z);
    let x = V.x, y = V.y, z = V.z, floorY = -1e9;
    if (V.y - g < 3.5) { y = g + .15; floorY = g; }
    else {
      body(j, -TIP[0], TIP[1], TIP[2], V); body(j, TIP[0], TIP[1], TIP[2], W);
      const gl = ground(V.x, V.z), gr = ground(W.x, W.z), left = Math.abs(gl - gr) > .5 ? gl > gr : (ctx.ac.stick?.x || 0) < 0;
      const p = left ? V : W; x = p.x; y = p.y; z = p.z;
    }
    const v = t.vel;
    for (let n = 0; sparkAcc >= 1; sparkAcc -= 1, n++) {
      spawn(P_SPARK, x + rnd2() * .5, y + rnd2() * .2, z + rnd2() * .5, v.x * .93 + rnd2() * 22, v.y * .93 + 3 + rnd() * 20, v.z * .93 + rnd2() * 22, .18 + rnd() * .3, 0, 0, floorY, 1);
      if (n % 4 === 0) spawn(P_SNOW, x + rnd2(), y + rnd() * .3, z + rnd2(), v.x * .88 + rnd2() * 12, 1 + rnd() * 4, v.z * .88 + rnd2() * 12, .2 + rnd() * .3, .25, .8 + rnd() * 1.5, floorY, .3);
    }
  }
  const lastBurst = new THREE.Vector3(); let lastAt = -9;
  function burst(pos) {
    if (time - lastAt < .6 && lastBurst.distanceTo(pos) < 60) return;
    lastAt = time; lastBurst.copy(pos);
    const g = Math.min(ground(pos.x, pos.z), pos.y), v = tracks[0].vel, vx = v.x * .1, vy = v.y * .05, vz = v.z * .1;
    spawn(P_FLASH, pos.x, pos.y + 1, pos.z, vx, 0, vz, .14, 3, 11, g, 1);
    for (let i = 0; i < 46; i++) { const s = 8 + rnd() * 40; spawn(P_FIRE, pos.x + rnd2() * 2, pos.y + rnd2(), pos.z + rnd2() * 2, vx + rnd2() * s, vy + rnd() * s * .6, vz + rnd2() * s, .4 + rnd() * .8, 2 + rnd() * 1.5, 5 + rnd() * 5, g, .95); }
    for (let i = 0; i < 26; i++) { const s = 6 + rnd() * 22; spawn(P_SMOKE, pos.x + rnd2() * 2, pos.y + rnd2(), pos.z + rnd2() * 2, vx + rnd2() * s, vy + 3 + rnd() * s, vz + rnd2() * s, 1 + rnd() * 1.2, 2, 6 + rnd() * 5, g, .75); }
    for (let i = 0; i < 70; i++) { const s = 8 + rnd() * 55; spawn(P_SNOW, pos.x + rnd2() * 3, pos.y + rnd2() * 2, pos.z + rnd2() * 3, vx + rnd2() * s, vy + rnd() * s * .7, vz + rnd2() * s, .8 + rnd() * 1.2, 1 + rnd() * 1.5, 4 + rnd() * 6, g, .6); }
    for (let i = 0; i < 170; i++) { const s = 20 + rnd() * 90; spawn(P_SPARK, pos.x, pos.y, pos.z, vx + rnd2() * s, vy + rnd() * s, vz + rnd2() * s, .35 + rnd() * .9, 0, 0, g, 1); }
  }
  function reset() { for (const t of tracks) { t.count = 0; t.tip = 0; t.spray = 0; t.len = 30; t.power = .9; t.lit = 1; } PT.fill(0); SL.fill(0); camHas = false; covered = false; rs = 1; time = 0; lastAt = -9; sparkAcc = 0; geo.setDrawRange(0, 0); pn = 0; }
  ctx.on?.('run:crash', e => e?.pos && burst(e.pos));

  function update(dt) {
    if (!(dt > 0)) return;
    time += dt;
    const cam = ctx.worldCamera; cam.updateMatrixWorld();
    C.setFromMatrixPosition(cam.matrixWorld); R.setFromMatrixColumn(cam.matrixWorld, 0); U.setFromMatrixColumn(cam.matrixWorld, 1); F.setFromMatrixColumn(cam.matrixWorld, 2).negate();
    pix = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, ctx.renderer.domElement.height);
    mesh.position.copy(C);
    if (camHas && camPrev.distanceTo(C) < 90) { CV.copy(C).sub(camPrev).divideScalar(dt); camVel.lerp(CV, Math.min(1, dt * 14)); }
    else { camVel.copy(ctx.ac.vel || V.set(0, 0, -450)); SL.fill(0); }
    camPrev.copy(C); camHas = true;

    for (let i = 0; i < jets.length; i++) { const j = jets[i], t = tracks[i]; record(j, t, dt); if (!j.vel && t.count > 1) { const a = t.head * 10, b = ((t.head + NH - 1) % NH) * 10; t.vel.set((t.H[a] - t.H[b]) / dt, (t.H[a + 1] - t.H[b + 1]) / dt, (t.H[a + 2] - t.H[b + 2]) / dt); } lowSpray(j, t, dt, i); }
    if ((ctx.ac.buffet || 0) > .55 && !ctx.ac.crashed) scrape(ctx.ac, tracks[0], dt); else sparkAcc = 0;
    stepParticles(dt);

    nq = 0;
    drawStreaks();
    for (let i = jets.length - 1; i >= 0; i--) drawJet(jets[i], tracks[i], i);
    drawParticles();
    geo.setDrawRange(0, nq * 6);
    range.count = nq * 4 * STRIDE; ib.updateRanges.length = 0; if (nq) { ib.updateRanges.push(range); ib.needsUpdate = true; }
  }
  return { group, update, burst, reset, get quads() { return nq; } };
}
