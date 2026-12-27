// ent_misc: target drone (fallback model), launch vehicle site, holographic gate rings.
import * as THREE from 'three';
import { Build, entMat, makeLights, lerp, hex, rng } from './ent_build.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { FX_BLEND } from './fx_core.js';

// high-visibility jet target drone, 7 m long, 4.6 m span; nose toward -Z, origin at the centre of mass
let droneGeo; export function droneFallback(ctx) {
  if (!droneGeo) { const b = new Build(), O = hex('#e2571c'), W = hex('#d9dad6'), K = hex('#202224'), ring = (z, r, y = 0, sq = 1) => [...Array(16)].map((_, i) => { const a = -i / 16 * 6.283; return [Math.cos(a) * r, y + Math.sin(a) * r * sq, z]; });
    const P = [[-3.5, .01], [-3.3, .1], [-2.8, .2], [-2, .28], [-1, .33], [.6, .34], [1.9, .3], [2.9, .22], [3.2, .19]]; for (let i = 0; i < P.length - 1; i++) { b.set(i < 3 ? O : i > 5 ? O : W, i < 1 ? .72 : .63, 0, .4); b.loft([ring(P[i][0], P[i][1]), ring(P[i + 1][0], P[i + 1][1])]); }
    b.set(K, .7, 0, .5).loft([ring(-.6, .06, -.38), ring(-.55, .2, -.42), ring(.8, .24, -.36), ring(2.4, .1, -.2)]); b.set([.01, .01, .01], 1.9, 0, .8).loft([ring(3.2, .19), ring(2.9, .15), ring(2.85, .01)]);
    const wing = (r0, r1, z0, z1, z2, z3, y0, y1, t, c) => { for (const m of [1, -1]) { const A = [m * r0, y0, z0], B = [m * r1, y1, z1], C = [m * r1, y1, z2], D = [m * r0, y0, z3], mid = [m * r0, y0 + t, lerp(z0, z3, .4)], md = [m * r0, y0 - t, lerp(z0, z3, .4)], tp = [m * r1, y1 + t * .4, lerp(z1, z2, .4)], td = [m * r1, y1 - t * .4, lerp(z1, z2, .4)]; b.set(c, .64, 0, .4); b.quad(A, B, tp, mid); b.quad(mid, tp, C, D); b.quad(A, md, td, B); b.quad(md, D, C, td); b.quad(B, td, C, tp); } };
    wing(.3, 1.6, -.5, .55, 1.05, .85, -.05, .0, .06, W); wing(1.6, 2.3, .55, 1.12, 1.45, 1.05, 0, .03, .03, O); wing(.18, 1.05, 2.1, 2.75, 3.15, 3, .05, .45, .03, O); b.set(O, .63, 0, .4); b.quad([.02, .2, 1.8], [.02, 1.05, 2.8], [.02, 1.05, 3.25], [.02, .2, 3]); b.set(K, .6, 0, .5); for (const m of [1, -1]) b.rod([m * 2.32, .03, .7], [m * 2.32, .03, 1.9], .07, 6);
    droneGeo = b.geo(); }
  const g = new THREE.Group(), m = new THREE.Mesh(droneGeo, entMat(ctx, { key: 'drone', side: THREE.DoubleSide, metal: 0 })); g.add(m); return g;
}

// 8x8 erector-launcher with four canisters, radar truck, support vehicle, netting. Origin on the ground, front toward -Z
export function buildLaunchSite(ctx) {
  const g = new THREE.Group(), b = new Build(), R = rng(4), OL = hex('#4b5038'), OD = hex('#33382a'), TN = hex('#6d6a4c'), T = [.012, .012, .012];
  const camo = () => { const q = R(); return q < .45 ? OL : q < .75 ? OD : TN; }, wheels = (n, z0, dz, w, r) => { for (let i = 0; i < n; i++) for (const m of [1, -1]) { b.set(T, .68, 0, .95); b.at(m * w, r, z0 + i * dz, 0, 0, Math.PI / 2); b.cyl(0, -.24, 0, r, r, .48, 14); b.tri([0, -.241, 0], [r, -.241, 0], [-r, -.241, 0]); b.pop(); b.set(OD, .66, 0, .7); b.at(m * (w + .245), r, z0 + i * dz, 0, 0, Math.PI / 2); b.cyl(0, -.02, 0, r * .5, r * .45, .04, 10); b.pop(); } };
  wheels(4, -4.6, 2.75, 1.35, .72); b.set(OD, .64, 0, .8); b.box(0, .85, .2, 1.7, .5, 13); b.set(OL, .66, 0, .6); b.box(0, 1.3, -5.4, 2.9, 1.9, 2.6, .92, .8, 0, .2); b.set([.012, .016, .018], .6, .25, .08); b.box(0, 2.15, -6.5, 2.4, .75, .14, .95, 1, 0, .25); for (const m of [1, -1]) b.box(m * 1.42, 2.15, -5.5, .06, .7, 1.3); b.set(OD, 1.05, 0, .7); b.box(0, 1.3, -3.2, 2.7, 1.5, 1.6); b.cyl(1.2, 2.7, -3, .12, .12, 1.1, 8);
  for (let i = 0; i < 7; i++) { b.set(camo(), .63, 0, .8); b.box((i & 1 ? 1 : -1) * 1.15, 1.3, -1.7 + i * .95, .6, .8, .85); } for (const m of [1, -1]) for (const z of [-2.2, 5.9]) { b.set(OD, .62, 0, .7); b.rod([m * 1, 1, z], [m * 2.3, .2, z], .11, 6); b.box(m * 2.3, 0, z, .8, .14, .8); }
  b.at(0, 1.6, 5.4, 0, -.1); for (const x of [-.68, .68]) for (const z of [-.68, .68]) { const c = camo(); b.set(c, .63, 0, .7); b.cyl(x, -.6, z, .56, .56, 7.4, 14); b.set(OD, .62, 0, .7); for (const y of [.4, 2.4, 4.4, 6.2]) b.cyl(x, y, z, .62, .62, .16, 14); b.set(TN, .6, 0, .6); b.sphere(x, 6.8, z, .55, 12, 0); } b.set(OD, .62, 0, .7); b.box(0, .3, -1.35, 2.2, 5.6, .16); b.pop(); b.rod([.6, 1.4, 1.6], [.6, 5, 4.2], .1, 6); b.rod([-.6, 1.4, 1.6], [-.6, 5, 4.2], .1, 6);
  b.at(26, 0, 11, .7); wheels(3, -2.8, 2.4, 1.25, .62); b.set(OL, .65, 0, .6); b.box(0, .8, 0, 2.6, .5, 8.4); b.box(0, 1.2, -3.2, 2.7, 1.9, 2, .92, .85); b.set(TN, .68, 0, .7); b.box(0, 1.3, 1.2, 2.6, 2.1, 4.6); b.set(OD, .64, 0, .6); b.cyl(0, 3.4, 1.4, .4, .3, 2.4, 10); b.at(0, 5.6, 1.4, .5, -.18); b.box(0, 0, 0, 4.4, 2.6, .3); b.set(TN, .75, 0, .5); b.box(0, .15, -.17, 4.1, 2.3, .04); b.pop(); b.pop();
  b.at(-19, 0, 17, -.4); wheels(3, -2.4, 2.2, 1.2, .58); b.set(OL, .66, 0, .6); b.box(0, .8, 0, 2.5, .45, 7.6); b.box(0, 1.2, -2.8, 2.6, 1.7, 1.8, .92, .85); b.set(camo(), .6, 0, .95); b.box(0, 1.25, 1.1, 2.6, 2.1, 5, .9, 1); b.pop();
  for (const [x, z, h, n] of [[-24, 11, .3, 3], [21, 16, -.5, 4], [-7, 12, .1, 2]]) for (let i = 0; i < n; i++) { const w = .9 + R() * .5, y = i === n - 1 && n > 2 ? .82 : 0, k = y ? .6 : i; b.at(x + Math.cos(h) * k * 1.75, y - .06, z + Math.sin(h) * k * 1.75, h + (R() - .5) * .25); b.set(R() < .5 ? OD : TN, .58, 0, .9); b.box(0, 0, 0, w, .86, 1.5 + R() * .5); b.pop(); } // stacked crates
  const m = new THREE.Mesh(b.geo(), entMat(ctx, { key: 'tel', side: THREE.DoubleSide, metal: 0 })); g.add(m, makeLights(ctx, [[-1.1, 1.5, -6.9, 40, 34, 22, .1, 0, 0, 0], [1.1, 1.5, -6.9, 40, 34, 22, .1, 0, 0, 0], [26, 8.6, 11.8, 50, 4, 2, .12, 2, .4, .3]])); return g;
}

// ground patch under the site: contact shadow, wheel ruts and scraped earth, draped over the height field. Vehicles are given in site coordinates [x, z, yaw, halfWidth, halfLength]
export function drapeSite(ctx, site, H) {
  const N = 44, S = 78, pos = [], uv = [], ix = [], p = new THREE.Vector3(), inv = site.matrixWorld.clone().invert();
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { p.set((i / N - .5) * S, 0, (j / N - .5) * S + 6).applyMatrix4(site.matrixWorld); p.y = H(p.x, p.z) + .07; p.applyMatrix4(inv); pos.push(p.x, p.y, p.z); uv.push(p.x, p.z); if (i < N && j < N) { const a = j * (N + 1) + i; ix.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix);
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...ctx.U }, ...FX_BLEND, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    vertexShader: PRECISION + COMMON + ATMO_GLSL + `out vec2 vU;flat out vec3 vL,vT,vI;out float vF;void main(){vU=uv;vec4 w=modelMatrix*vec4(position,1.);vL=atmoKeyLight(w.xyz)*max(uKeyDir.y,0.)/PI+atmoAmbient(vec3(0,1,0));vI=atmoApply(vec3(0),w.xyz);vT=atmoApply(vec3(1),w.xyz)-vI;vF=smoothstep(2600.,1400.,distance(w.xyz,cameraPosition));gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: PRECISION + OUT + COMMON + `in vec2 vU;flat in vec3 vL,vT,vI;in float vF;
    float h2(vec2 p){return fract(sin(dot(p,vec2(12.99,78.23)))*43758.5);}float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
    float bx(vec2 c,float a,vec2 h,float s){vec2 p=vU-c;float k=cos(a),n=sin(a);p=vec2(p.x*k-p.y*n,p.x*n+p.y*k);vec2 d=abs(p)-h;return 1.-smoothstep(-.25,s,length(max(d,0.))+min(max(d.x,d.y),0.));}
    float rut(vec2 c,float a){vec2 p=vU-c;float k=cos(a),n=sin(a);p=vec2(p.x*k-p.y*n,p.x*n+p.y*k);p.x+=1.2*sin(p.y*.06);return smoothstep(.42,.15,abs(abs(p.x)-1.3))*step(0.,p.y)*smoothstep(30.,6.,p.y);}
    void main(){float n=vn(vU*.35)*.55+vn(vU*1.3)*.3+vn(vU*5.)*.15,sh=max(max(bx(vec2(0,.4),0.,vec2(1.5,6.6),1.6),bx(vec2(26,11),.7,vec2(1.3,4.3),1.5)),max(bx(vec2(-19,17),-.4,vec2(1.25,3.9),1.5),.75*max(bx(vec2(-22.4,11.5),-.3,vec2(2.4,.9),.9),max(bx(vec2(22.8,15.1),.5,vec2(2.8,.9),.9),bx(vec2(-6.2,12.1),0.,vec2(1.8,.9),.9)))));
      float r=length((vU-vec2(1,6))/vec2(33.,24.)),dirt=smoothstep(1.,.45,r+.55*(n-.5))*.62+.0,ru=max(rut(vec2(0,6),0.),max(rut(vec2(26,14),.7),rut(vec2(-19,20),-.4)))*smoothstep(1.15,.8,r);dirt=max(dirt,ru*.7);
      float sc=smoothstep(5.5,.5,length(vU-vec2(0,7.2))+2.*(n-.5));vec3 c=mix(vec3(.17,.13,.09),vec3(.26,.21,.15),n)*(1.-.35*ru);c=mix(c,vec3(.03),sc*.7);float a=max(dirt,sc*.7);float al=(1.-(1.-a)*(1.-.72*sh))*vF;c*=a*(1.-.72*sh)/max(1.-(1.-a)*(1.-.72*sh),1e-3);
      if(al<.003)discard;oColor=vec4((c*vL*vT+vI)*al,al);oData=vec4(.6,0.,0.,1.)*al*.6;}` });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 5; mesh.frustumCulled = false; return mesh;
}

// ---------------------------------------------------------------- gate rings: one instanced draw, HDR hologram that also shows in infrared
export function createGates(ctx, MAX = 24) {
  const N = 128, pos = [], idx = []; for (let s = 0; s < 2; s++) for (let i = 0; i <= N; i++) for (let k = 0; k < 2; k++) pos.push(i / N * Math.PI * 2, k, s); for (let s = 0; s < 2; s++) for (let i = 0; i < N; i++) { const a = s * (N + 1) * 2 + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); const A = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4), Q = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4), S = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); for (const a of [A, Q, S]) a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iA', A); g.setAttribute('iQ', Q); g.setAttribute('iS', S); g.instanceCount = 0;
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...ctx.U }, ...FX_BLEND, side: THREE.DoubleSide,
    vertexShader: PRECISION + COMMON + ATMO_GLSL + `in vec4 iA,iQ,iS;out vec3 vP;flat out vec4 vS;flat out vec3 vT;flat out float vD;vec3 rot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
    void main(){float R=iA.w*(1.+iS.z*.22),d=length(iA.xyz);float r=position.z<.5?mix(.86,1.05,position.y):1.,z=position.z<.5?0.:mix(-.02,.17,position.y);vec3 l=vec3(cos(position.x)*r,sin(position.x)*r,z)*R;vec3 p=iA.xyz+rot(iQ,l);vP=vec3(position.x,position.z<.5?r:position.y,position.z);vS=iS;vD=d/iA.w;vec3 wp=p+cameraPosition;vT=atmoApply(vec3(1),wp)-atmoApply(vec3(0),wp);gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*p,1.);}`,
    fragmentShader: PRECISION + OUT + COMMON + `in vec3 vP;flat in vec4 vS;flat in vec3 vT;flat in float vD;uniform float uTime,uNight;
    float ln(float x,float c,float w){float f=fwidth(x);float W=max(w,f*.75);return smoothstep(W+f,W-f*.2,abs(x-c))*min(1.,w/W+.25);}
    float seg(float a,float n,float duty){float x=abs(fract(a/6.2831853*n)-.5)*2.,f=fwidth(a)/6.2831853*n*2.;return smoothstep(duty+f,duty-f,x);}
    void main(){float a=vP.x,nx=vS.x,o=0.,un=0.;
      if(vP.z<.5){float r=vP.y;o+=ln(r,1.,.0045)*1.15;                                                   // rim
        o+=ln(r,.945,.0028)*seg(a,72.,.62)*.55;                                                          // graduated inner scale
        float br=seg(a+.7853982,4.,.2);o+=br*smoothstep(.972,.978,r)*smoothstep(1.03,1.022,r)*1.25;       // four brackets
        o+=smoothstep(.86,1.,r)*step(r,1.)*.07*(1.+nx);un=.22*smoothstep(.93,.97,r)*smoothstep(1.05,1.01,r);
        float ch=fract(r*7.5-uTime*.55),car=seg(a+.7853982,4.,.055)*step(r,.955);o+=nx*car*smoothstep(.0,.12,ch)*smoothstep(.55,.4,ch)*.8;  // chevrons drift inward on the next gate
      }else{float y=vP.y;o+=(1.-y)*(1.-y)*.2*(.6+.4*seg(a,72.,.5))+ln(y,.55,.012)*seg(a,36.,.3)*.3;}
      float sw=pow(.5+.5*cos(a-uTime*1.5),18.);o*=1.+sw*(.35+1.1*nx);o*=mix(.42,1.,nx)*vS.y;o*=smoothstep(.12,.7,vD);un*=mix(.5,1.,nx)*vS.y;
      vec3 c=mix(vec3(.16,.5,.95),vec3(.16,1.,.66),nx);c=mix(c,vec3(1.),sat(o-.95)*.45);vec3 T=mix(vec3(1),vT,.75);
      float day=mix(1.9,.09,uNight);oColor=vec4(c*o*day*T,sat(un+o*.38));oData=vec4(o*1.15*T.g,0.,0.,sat(un*.5+o*.3));}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 1950; ctx.worldScene.add(mesh);
  const ease = new Float32Array(MAX * 3); let ref = null; const p = new THREE.Vector3();
  return { mesh, update(dt) { const G = ctx.game.gates || []; if (G !== ref) { ref = G; ease.fill(0); } const c = ctx.worldCamera.position; let n = 0;
    for (let i = 0; i < G.length && i < MAX; i++) { const t = G[i], e = i * 3, k = 1 - Math.exp(-dt * 6); if (!t || !t.pos) continue; ease[e] += ((t.next && !t.passed ? 1 : 0) - ease[e]) * k; ease[e + 1] += ((t.passed ? 0 : 1) - ease[e + 1]) * (t.passed ? 1 - Math.exp(-dt * 3.2) : k); ease[e + 2] = t.passed ? Math.min(1, ease[e + 2] + dt * 1.1) : 0; if (t.passed && ease[e + 1] < .01) continue; p.copy(t.pos).sub(c); A.setXYZW(n, p.x, p.y, p.z, t.radius || 90); if (t.quat) Q.setXYZW(n, t.quat.x, t.quat.y, t.quat.z, t.quat.w); else Q.setXYZW(n, 0, 0, 0, 1); S.setXYZW(n, ease[e], ease[e + 1], ease[e + 2], i); n++; }
    g.instanceCount = n; mesh.visible = n > 0; if (n) A.needsUpdate = Q.needsUpdate = S.needsUpdate = true; } };
}
