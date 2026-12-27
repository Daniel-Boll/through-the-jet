// STUB. Owner: atmosphere. Contract: export ATMO_GLSL (functions below, plus the uniforms it needs, all stored in ctx.U) and create(ctx)->{update(dt)}.
import * as THREE from 'three';
import { fsMaterial } from '../core/fsq.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
export const ATMO_GLSL = `
uniform vec3 uSunDir,uMoonDir,uKeyDir,uKeyColor;uniform float uNight;
// radiance of the clear sky in direction d (unit, world) seen from the camera; excludes sun disc
vec3 atmoSky(vec3 d){float h=max(d.y,0.);vec3 c=mix(vec3(.55,.65,.75),vec3(.1,.24,.55),pow(h,.45));float s=max(dot(d,uSunDir),0.);c+=vec3(1.,.6,.3)*pow(s,32.)*.4;return c*mix(1.,.01,uNight);}
// irradiance of the key light (sun/moon) arriving at world pos, without shadows
vec3 atmoKeyLight(vec3 wp){return uKeyColor;}
// diffuse sky irradiance/PI on normal n (multiply by albedo)
vec3 atmoAmbient(vec3 n){return mix(vec3(.12,.12,.11),vec3(.3,.42,.6),n.y*.5+.5)*mix(1.,.01,uNight);}
// 0..1 cloud shadow at world pos (clouds.js provides the map; stub = lit)
float cloudShadow(vec3 wp){return 1.;}
// aerial perspective: extinction + in-scatter between the camera and world pos
vec3 atmoApply(vec3 c,vec3 wp){vec3 r=wp-cameraPosition;float d=length(r);float t=exp(-d/45000.);return mix(atmoSky(normalize(vec3(r.x,abs(r.y)*.2+.02*d,r.z)/d)),c,t);}
// infrared counterpart: attenuates heat toward the path temperature. rel = camera-relative position
float heatApply(float heat,vec3 rel){float d=length(rel);return mix(.42,heat,exp(-d/60000.));}
// infrared sky
float heatSky(vec3 d){return mix(.42,.02,pow(clamp(d.y*1.2,0.,1.),.4));}
`;
export function create(ctx) {
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, uniforms: { ...ctx.U },
    vertexShader: `out vec2 vUv;void main(){vUv=position.xy;gl_Position=vec4(position.xy,1.,1.);}`,
    fragmentShader: PRECISION + 'in vec2 vUv;uniform mat4 uInvViewProj;' + OUT + COMMON + ATMO_GLSL + `void main(){vec4 p=uInvViewProj*vec4(vUv,1.,1.);vec3 d=normalize(p.xyz/p.w);
    vec3 c=atmoSky(d);c+=vec3(60.,50.,35.)*smoothstep(.99997,.99999,dot(d,uSunDir));oColor=vec4(c,1.);oData=vec4(heatSky(d),1000.,0.,1.);}` });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(g, mat); sky.frustumCulled = false; sky.renderOrder = 1000; ctx.worldScene.add(sky);
  // Lights: the two scenes share the key light. cockpit light direction is set in BODY frame by main.js from uKeyDir.
  ctx.worldSun = new THREE.DirectionalLight(0xffffff, 3); ctx.worldScene.add(ctx.worldSun, ctx.worldSun.target);
  ctx.cockpitSun = new THREE.DirectionalLight(0xffffff, 3); ctx.cockpitScene.add(ctx.cockpitSun, ctx.cockpitSun.target);
  const hw = new THREE.HemisphereLight(0x88aadd, 0x444433, 1.2), hc = hw.clone(); ctx.worldScene.add(hw); ctx.cockpitScene.add(hc);
  // Real version: also build a PMREM environment map from the sky, set ctx.worldScene.environment & ctx.cockpitScene.environment (main.js sets cockpit environmentRotation).
  return { update() {
    const a = (ctx.env.tod - 6) / 24 * Math.PI * 2, el = Math.sin(a) * 0.75, s = ctx.U.uSunDir.value.set(Math.cos(a), el, 0.45).normalize();
    ctx.U.uMoonDir.value.set(-s.x, Math.abs(s.y) * .8 + .2, -.5).normalize();
    const n = ctx.U.uNight.value = THREE.MathUtils.smoothstep(-s.y, -0.02, 0.18);
    ctx.U.uKeyDir.value.copy(n > .5 ? ctx.U.uMoonDir.value : s);
    const k = ctx.U.uKeyColor.value; if (n > .5) k.setRGB(.02, .025, .035); else k.setRGB(3.2, 2.9, 2.5).multiplyScalar(THREE.MathUtils.smoothstep(s.y, -.03, .15));
    for (const L of [ctx.worldSun, ctx.cockpitSun]) { L.color.copy(k); L.intensity = 1; }
    hw.intensity = hc.intensity = THREE.MathUtils.lerp(1.2, .012, n);
  } };
}
