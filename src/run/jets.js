// Jets (owner: WP5): the F-35 in racing trim. buildF35 with a livery (gloss paint over the same skin atlas, f35_skin.liveryMat), a hot
// afterburner flame and vapour over the wings.
// makeJet(ctx, livery) -> THREE.Group in BODY frame (+X right, +Y up, -Z forward, origin at the pilot eye; nose z = -3.35, tail z = 12.35,
//   wingtips x = +-5.35). livery = { base: 0xrrggbb, accent: 0xrrggbb, pattern: string, number: int, trim?, ink? }.
//   pattern 'plain' (the placeholder in run/index.js) = the player's scheme, LIVERIES[0].
//   group.userData.set(surf), as buildF35: surf = { throttle, afterburner, gear, elevatorL, elevatorR, rudder, flap, brake?, vapour?, fast? }.
//   There is no boost: the afterburner is lit whenever BRAKE is not held (surf.afterburner is not read) and goes out or relights in 0.12 s.
//   main.js poses the player jet and calls its set() every frame (it is ctx.ownWorld, which also gives it the sun shadow); rivals.js does that for rivals.
import * as THREE from 'three';
import { buildF35 } from '../world/aircraft.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import * as S from '../world/f35_shape.js';

export const PATTERNS = ['comet', 'chevron', 'bolt', 'split', 'tips', 'stripes', 'dazzle', 'checker'];
// Eight schemes, each with its own dominant hue and its own geometry, all saturated or dark so that they stand off snow. [0] is the player's.
export const LIVERIES = [
  { pattern: 'comet', base: 0xa8101c, accent: 0xff7206, trim: 0xfff0d2, ink: 0x16151c, number: 7 },
  { pattern: 'chevron', base: 0x0a3fc0, accent: 0xf2f5fa, trim: 0xf2f5fa, ink: 0x07112e, number: 22 },
  { pattern: 'bolt', base: 0x17191d, accent: 0xaef01a, trim: 0xaef01a, ink: 0x050506, number: 14 },
  { pattern: 'split', base: 0x0e1c48, accent: 0xffbc0a, trim: 0xf7f3e8, ink: 0x0a0c18, number: 36 },
  { pattern: 'tips', base: 0xd80f74, accent: 0x191420, trim: 0xffeef6, ink: 0x191420, number: 47 },
  { pattern: 'stripes', base: 0x07553a, accent: 0xefe2b6, trim: 0xf4b53a, ink: 0x041d13, number: 58 },
  { pattern: 'dazzle', base: 0x00a3b4, accent: 0x0c1f2e, trim: 0xe8fbff, ink: 0x0c1f2e, number: 63 },
  { pattern: 'checker', base: 0x4f1ca8, accent: 0xf0e9d8, trim: 0xffae18, ink: 0x170a34, number: 95 },
];

// ---------------------------------------------------------------- race numbers and team marks as signed distance fields
// strokes on a 4 x 7 grid, leaned over like racing numerals
const DIGIT = [
  [[1, 0, 3, 0, 4, 1, 4, 6, 3, 7, 1, 7, 0, 6, 0, 1, 1, 0]], [[.6, 1.7, 2.6, 0, 2.6, 7]], [[0, 1.2, 1, 0, 3, 0, 4, 1, 4, 2.4, 0, 7, 4, 7]], [[0, 0, 4, 0, 1.7, 2.9, 3, 2.9, 4, 3.9, 4, 6, 3, 7, 1, 7, 0, 6]],
  [[3, 7, 3, 0, 0, 4.9, 4, 4.9]], [[4, 0, 0, 0, 0, 3, 3, 3, 4, 4, 4, 6, 3, 7, 0, 7]], [[3.6, 0, 1.5, 0, 0, 2, 0, 6, 1, 7, 3, 7, 4, 6, 4, 4.2, 3, 3.2, 0, 3.2]], [[0, 0, 4, 0, 1.4, 7]],
  [[1, 0, 3, 0, 4, 1, 4, 2.4, 3, 3.4, 1, 3.4, 0, 2.4, 0, 1, 1, 0], [1, 3.4, 0, 4.4, 0, 6, 1, 7, 3, 7, 4, 6, 4, 4.4, 3, 3.4]], [[.4, 7, 2.5, 7, 4, 5, 4, 1, 3, 0, 1, 0, 0, 1, 0, 2.8, 1, 3.8, 4, 3.8]],
];
const ring = (cx, cy, r, n = 16) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(i / n * Math.PI * 2), cy + r * Math.sin(i / n * Math.PI * 2)]).flat();
const MARK = { // centred on (0, 0), about 7 units tall
  comet: [[1.7, -2.9, 2.4, -.7, 4.4, 0, 2.4, .7, 1.7, 2.9, 1, .7, -.6, 0, 1, -.7, 1.7, -2.9], [1.7, -.3, 1.7, .3], [-4, -1.9, -1.2, -.9], [-4.8, 0, -1.8, 0], [-4, 1.9, -1.2, .9]], chevron: [[-3, -.6, 0, -3, 3, -.6], [-3, 2.4, 0, 0, 3, 2.4]],
  bolt: [[1.4, -3.4, -1.6, .4, .6, .4, -1.4, 3.4]], split: [[0, -3.2, 3.2, 0, 0, 3.2, -3.2, 0, 0, -3.2]], tips: [[0, -3, 3.2, 2.4, -3.2, 2.4, 0, -3], [0, .2, 0, .4]],
  stripes: [ring(0, 0, 3), [-3, 0, 3, 0]], dazzle: [[-2.8, -3, 2.8, -3, -2.8, 3, 2.8, 3, -2.8, -3]], checker: [ring(0, 0, 3), [0, -3, 0, 3], [-3, 0, 3, 0]],
};
const TW = 256, TH = 160, UNIT = TH * .78 / 7, HALF = .62, RANGE = .8;
function segments(lines, map) { const out = []; for (const l of lines) for (let i = 0; i + 3 < l.length; i += 2) out.push(...map(l[i], l[i + 1]), ...map(l[i + 2], l[i + 3])); return out; }
function field(data, channel, segs, half) {
  for (let py = 0; py < TH; py++) for (let px = 0; px < TW; px++) {
    let d = 1e9; for (let k = 0; k < segs.length; k += 4) { const ax = segs[k], ay = segs[k + 1], bx = segs[k + 2] - ax, by = segs[k + 3] - ay, x = px + .5 - ax, y = py + .5 - ay, t = Math.max(0, Math.min(1, (x * bx + y * by) / (bx * bx + by * by || 1))); d = Math.min(d, (x - bx * t) ** 2 + (y - by * t) ** 2); }
    data[(py * TW + px) * 2 + channel] = Math.max(0, Math.min(255, (.5 + (half * UNIT - Math.sqrt(d)) / (2 * RANGE * UNIT)) * 255));
  }
}
function marks(number, pattern) {
  const data = new Uint8Array(TW * TH * 2), text = String(number).slice(0, 2), lean = .17, adv = 5.6, width = text.length * adv - 1.6 + 7 * lean;
  let segs = []; [...text].forEach((ch, i) => segs.push(...segments(DIGIT[+ch], (x, y) => [TW / 2 + (i * adv + x + (7 - y) * lean - width / 2) * UNIT, TH / 2 + (y - 3.5) * UNIT])));
  field(data, 0, segs, HALF);
  field(data, 1, segments(MARK[pattern] || MARK.split, (x, y) => [TW / 2 + x * UNIT, TH / 2 + y * UNIT]), .42);
  const t = new THREE.DataTexture(data, TW, TH, THREE.RGFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- afterburner flame (attached to the jet; the long trail is run/fx.js)
export const NOZZLE = new THREE.Vector3(0, -.80, 10.68);
export const RELIGHT = .12;                        // s from full flame to none, and back
export const BRAKING = .15;                        // BRAKE input above this puts the flame out
export const fastness = v => Math.min(1, Math.max(0, (v - 340) / 260)); // 0..1 over 660..1170 kt: flames longer and brighter
const FLAME_LEN = 13, FLAME_R = 1.0;
let flameGeo = null, vapourGeo = null;
const BLEND = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };
function flame(ctx, seed) {
  if (!flameGeo) { flameGeo = new THREE.CylinderGeometry(FLAME_R, FLAME_R * .62, 1, 14, 1, false).rotateX(Math.PI / 2).translate(0, 0, .5); }
  const u = { uTime: ctx.U.uTime, uP: { value: .55 }, uLen: { value: 8 }, uSeed: { value: seed } };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...BLEND, uniforms: u,
    vertexShader: 'uniform float uLen;out vec3 vP;flat out vec3 vO;void main(){vP=vec3(position.xy,position.z*uLen);vO=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(vP,1.);}',
    fragmentShader: PRECISION + 'in vec3 vP;flat in vec3 vO;uniform float uTime,uP,uLen,uSeed;' + OUT + COMMON + /*glsl*/`
    void main(){
      vec3 d=normalize(vP-vO);float t0=distance(vP,vO),R=${FLAME_R.toFixed(2)};
      float A=dot(d.xy,d.xy),B=dot(vO.xy,d.xy),C=dot(vO.xy,vO.xy)-R*R,D=B*B-A*C;float t1=t0+uLen*1.2;
      if(A>1e-6){if(D<0.)discard;t1=min(t1,(-B+sqrt(D))/A);} if(d.z>1e-5)t1=min(t1,(uLen-vO.z)/d.z);else if(d.z<-1e-5)t1=min(t1,-vO.z/d.z);
      float len=t1-t0;if(len<=0.)discard;const int N=14;float dt=len/float(N),j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      vec3 c=vec3(0.);float T=1.;float time=uTime+uSeed;
      for(int i=0;i<N;i++){vec3 p=vO+d*(t0+(float(i)+j)*dt);float z=max(p.z,0.),r=length(p.xy),q=z/uLen;if(q>1.)continue;
        float n=vnoise(vec2(z*1.7-time*55.,atan(p.y,p.x)*2.2))-.5,n2=vnoise(vec2(z*.7-time*31.,r*5.))-.5;
        float end=smoothstep(1.,.35,q);
        float rc=.25*(1.-.65*smoothstep(0.,.75,q))+.01,core=exp(-r*r/(rc*rc)*1.5)*exp(-q*2.8)*end*(1.+n*.5); // the bright column inside the cone
        float rm=(.34+.20*smoothstep(0.,.18,q))*(1.-.35*smoothstep(.3,1.,q))*(1.+n2*.35),mid=exp(-r*r/(rm*rm)*2.)*exp(-q*2.4)*end*(1.+n*.7);
        float zz=z/.92,neck=fract(zz)-.5,dia=exp(-r*r*55.-neck*neck*22.)*exp(-zz*.55)*step(.35,zz)*smoothstep(.45,.9,uP);
        float halo=exp(-r*r*3.2)*exp(-q*2.6)*end;
        vec3 e=vec3(8.,4.9,2.)*core+vec3(1.,.34,.07)*mid+vec3(4.5,2.8,1.4)*dia+vec3(.3,.045,.006)*halo;
        float sig=(mid*.85+halo*.22+core*1.6);
        c+=T*e*dt*(.45+.75*uP);T*=exp(-sig*dt*.55);}
      // seen along its own axis the whole length piles up in a few pixels: hold it back so it stays orange, not white
      float e2=d.z*d.z;c*=1.-.62*e2*e2*e2;
      float a=(1.-T)*.9;
      oColor=vec4(c,a);oData=vec4(0.);}` });
  const o = new THREE.Mesh(flameGeo, m); o.position.copy(NOZZLE); o.renderOrder = 20; o.frustumCulled = false; o.castShadow = o.receiveShadow = false; o.name = 'flame';
  return { mesh: o, u, set(p, len) { u.uP.value = p; u.uLen.value = Math.min(FLAME_LEN, len); } };
}

// ---------------------------------------------------------------- vapour over the wings in hard turns
function vapourGeometry() {
  const p = [], q = [], ix = [];
  const grid = (nu, nv, f) => { const b = p.length / 3; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const v = f(i / nu, j / nv); p.push(v[0], v[1], v[2]); q.push(i / nu, j / nv, v[3], v[4]); } for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = b + j * (nu + 1) + i, c = a + nu + 1; ix.push(a, a + 1, c + 1, a, c + 1, c); } };
  for (const m of [1, -1]) {
    // sheets just above the wing, two layers, running on behind the trailing edge
    for (const [lift, kind] of [[.06, 0], [.17, 1]]) grid(14, 14, (u, v) => {
      const x = S.lerp(1.75, 5.25, u), le = S.wLE(Math.max(x, 2.25)) - (x < 2.25 ? (2.25 - x) * 1.6 : 0), te = S.wTE(x), st = le + .7 + v * (te - le + 1.0);
      const y = S.wingY(Math.max(x, 1.9), Math.min(st, te), true) + lift + Math.sin(Math.min(1, v * 1.5) * Math.PI) * lift * 1.2;
      return [m * x, y - S.EYE_Y, st - S.EYE_ST, kind, m * x];
    });
    // the pair of vortices off the chine, rising over the back
    grid(1, 24, (u, v) => { const st = 5.2 + v * 8.6, x = 1.15 + v * 1.15, w = .10 + v * .50, y = 1.02 + .55 * v + .1; return [m * (x + (u - .5) * w * 2), y - S.EYE_Y, st - S.EYE_ST, 2, m * x]; });
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('aQ', new THREE.Float32BufferAttribute(q, 4)); g.setIndex(ix); g.computeBoundingSphere();
  return g;
}
function vapour(ctx, seed) {
  vapourGeo ||= vapourGeometry();
  const u = { uTime: ctx.U.uTime, uA: { value: 0 }, uSeed: { value: seed }, uKeyColor: ctx.U.uKeyColor };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...BLEND, side: THREE.DoubleSide, uniforms: u,
    vertexShader: 'in vec4 aQ;out vec4 vQ;out vec3 vB;out float vEdge;void main(){vQ=aQ;vB=position;vec4 mv=modelViewMatrix*vec4(position,1.);vEdge=abs(dot(normalize(mv.xyz),normalize(normalMatrix*vec3(0.,1.,0.))));gl_Position=projectionMatrix*mv;}', // vEdge: a flat sheet fades out as it turns edge-on
    fragmentShader: PRECISION + 'in vec4 vQ;in vec3 vB;in float vEdge;uniform float uTime,uA,uSeed;uniform vec3 uKeyColor;' + OUT + COMMON + /*glsl*/`
    void main(){
      float t=uTime+uSeed,v=vQ.y,u=vQ.x;
      // soft streaks drawn out along the flow: fine across the span, very long along the chord
      float n=fbm(vec2(vQ.w*2.6+vQ.z*7.,(vB.z-t*38.)*.34),3),n2=vnoise(vec2(vQ.w*7.,(vB.z-t*61.)*.5)); // billowy, not stripes
      float a;
      if(vQ.z>1.5){a=exp(-pow((u-.5)*3.6,2.))*smoothstep(0.,.2,v)*smoothstep(1.,.35,v)*(.25+.75*smoothstep(.2,.7,n+(n2-.5)*.3))*.95;}
      else{float span=smoothstep(0.,.45,u)*smoothstep(1.,.55,u),chord=smoothstep(0.,.5,v)*smoothstep(1.,.4,v); // soft on every side: a hard edge reads as a second wing
        a=span*chord*smoothstep(.28,.82,n+(n2-.5)*.45)*(vQ.z<.5?.8:.45);}
      a=sat(a*uA*smoothstep(.01,.18,vEdge));if(a<.003)discard; // the chase camera sees the wings at only ~11 degrees
      vec3 c=uKeyColor*.27+vec3(.16,.22,.34);
      oColor=vec4(c*a,a);oData=vec4(0.);}` });
  const o = new THREE.Mesh(vapourGeo, m); o.renderOrder = 21; o.visible = false; o.name = 'vapour';
  return { mesh: o, set(a) { u.uA.value = a; o.visible = a > .01; } };
}

// ---------------------------------------------------------------- the jet
const color = hex => ({ value: new THREE.Color(hex) });
export function makeJet(ctx, livery) {
  const L = !livery || livery.pattern === 'plain' ? LIVERIES[0] : livery, pat = Math.max(0, PATTERNS.indexOf(L.pattern)), seed = (L.number * .618) % 1 * 7;
  const paint = { uBase: color(L.base), uAcc: color(L.accent), uTrim: color(L.trim ?? 0xf4f2ea), uInk: color(L.ink ?? 0x101116), uPat: { value: pat }, uSdf: { value: marks(L.number, L.pattern) }, phase: (L.number * .137) % 1.6 };
  const jet = buildF35(ctx, { scene: 'world', livery: paint }), animate = jet.userData.set;
  const fire = flame(ctx, seed), mist = vapour(ctx, seed); jet.add(fire.mesh, mist.mesh);
  jet.name = 'RunJet-' + L.pattern;
  const s = { throttle: .7, afterburner: .4, gear: 0, elevatorL: 0, elevatorR: 0, rudder: 0, flap: 0 };
  let lit = 1, wet = 0;
  jet.userData.livery = L; jet.userData.flame = fire.mesh;
  jet.userData.set = o => {
    const own = jet === ctx.ownWorld, brake = o.brake ?? (own ? ctx.ac.brake : 0), dt = Math.max(ctx.dt || 0, 0);
    const braking = brake > BRAKING, fast = o.fast ?? (own ? fastness(ctx.ac.tas ?? ctx.ac.vel?.length() ?? 0) : 0);
    lit = Math.max(0, Math.min(1, lit + (braking ? -dt : dt) / RELIGHT));
    const bank = own ? Math.abs(ctx.ac.stick.x) : 0, turn = o.vapour ?? Math.max(0, Math.min(1, (bank - .55) / .4));
    wet += (turn - wet) * (1 - Math.exp(-5 * dt));
    s.throttle = o.throttle ?? .7; s.gear = o.gear || 0; s.elevatorL = o.elevatorL || 0; s.elevatorR = o.elevatorR || 0;
    // the flaps and toed rudders stand in for an air brake
    s.afterburner = lit * (.86 + .14 * fast); s.flap = Math.max(o.flap || 0, brake * .8); s.rudder = o.rudder || 0;
    animate(s);
    const power = .82 + .18 * fast; fire.set(power, (1.6 + power * power * 9.5) * lit); fire.mesh.visible = lit > .03; mist.set(wet);
  };
  jet.userData.set({ throttle: .7 });
  return jet;
}
