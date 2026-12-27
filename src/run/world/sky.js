// Sky, sun, wind-torn cirrus and exposure settings for Run (owner: WP3).
// createSky(ctx) -> { group, update(dt), env: { tod, cloudCover }, exposure: { bias, min, max, blur }, sunDir }
// Aligned to map.md analysis: low alpine winter sun (~16 deg elevation, ~98 deg E/ENE azimuth via atmosphere-model sunDir),
// crisp alpine azure zenith (#5581B6) -> mid (#7096C1) -> cool horizon mist (#85A6CA),
// and sparse wind-torn translucent cirrus streaks (#A5B4CF) over sky pixels (depth == 1.0, renderOrder 1001).
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../../core/fsq.js';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { sunDir as calcSunDir } from '../../world/atmosphere-model.js';

// Low crisp winter sun: tod = 7.86 -> el = 18.6 deg, az = 80 deg ENE (via optional ctx.env.sunAzimuth).
// Casts crisp raking cross-valley shadows while lighting the lake, station climb, and final plateau!
export const RUN_TOD = 7.86;
export const RUN_SUN_AZIMUTH = 80;
export const RUN_CLOUD_COVER = 0.22;

// Seamless periodic 512x512 cirrus noise + wind-torn filament atlas baked ONCE at load (< 1 ms),
// replacing 32 procedural hash octaves per sky pixel with 2 hardware mip-filtered texture lookups!
const CIRRUS_BAKE_FRAG = COMMON + `
layout(location=0) out vec4 o;
float pNoise(vec2 p, vec2 per) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 i0 = mod(i, per), i1 = mod(i + 1.0, per);
  return mix(
    mix(h12(i0), h12(vec2(i1.x, i0.y)), f.x),
    mix(h12(vec2(i0.x, i1.y)), h12(i1), f.x),
    f.y
  );
}
float pFbm(vec2 uv, vec2 basePer, vec2 off) {
  float s = 0.0, a = 0.50;
  vec2 per = basePer;
  for (int i = 0; i < 4; i++) {
    s += a * pNoise(uv * per + off, per);
    per *= 2.0;
    off = off.yx * 1.37 + 3.1;
    a *= 0.50;
  }
  return s;
}
void main() {
  vec2 uv = vUv;
  vec2 w1 = vec2(pFbm(uv, vec2(4.0, 4.0), vec2(1.7, 2.3)) - 0.5, pFbm(uv, vec2(4.0, 4.0), vec2(4.1, 3.8)) - 0.5);
  vec2 q = uv + w1 * 0.20;
  vec2 w2 = vec2(pFbm(q, vec2(8.0, 8.0), vec2(5.2, 1.4)) - 0.5, pFbm(q, vec2(8.0, 8.0), vec2(2.9, 6.1)) - 0.5);

  vec2 u1 = q + w2 * 0.09;
  float veil1 = pFbm(u1, vec2(4.0, 12.0), vec2(2.1, 0.7));
  float fib1  = pFbm(u1 + w2 * 0.14, vec2(8.0, 36.0), vec2(7.3, 1.9));
  float fine1 = pNoise((u1 + w2 * 0.18) * vec2(16.0, 72.0), vec2(16.0, 72.0));
  float wisp1 = smoothstep(0.48, 0.77, veil1) * smoothstep(0.36, 0.75, fib1) * (0.45 + 0.55 * smoothstep(0.28, 0.78, fine1));

  vec2 u2 = q - w2 * 0.10;
  float veil2 = pFbm(u2, vec2(6.0, 16.0), vec2(6.3, 4.2));
  float fib2  = pFbm(u2 + w1 * 0.16, vec2(12.0, 44.0), vec2(1.5, 8.4));
  float wisp2 = smoothstep(0.52, 0.80, veil2) * smoothstep(0.38, 0.76, fib2);

  float openSky = smoothstep(0.32, 0.74, pNoise(uv * 3.0 + vec2(1.1, 2.4), vec2(3.0)));
  o = vec4(wisp1, wisp2, openSky, fine1);
}
`;

const CIRRUS_VERT = PRECISION + COMMON + ATMO_GLSL + `
out vec2 vUv;
out vec3 vCirrusKey;
void main() {
  vUv = position.xy;
  vCirrusKey = atmoKeyLight(vec3(0.0, 6500.0, 0.0));
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const CIRRUS_FRAG = PRECISION + 'in vec2 vUv; in vec3 vCirrusKey;\n' + OUT + COMMON + ATMO_GLSL + `
uniform mat4 uInvViewProj;
uniform float uTime;
uniform vec3 uRunSunDir;
uniform sampler2D uCirrusTex;

void main() {
  vec4 clip = uInvViewProj * vec4(vUv, 1.0, 1.0);
  vec3 d = normalize(clip.xyz / clip.w);

  float el = max(d.y, 0.0);
  float zenith = smoothstep(0.06, 0.52, el);
  float horizon = 1.0 - smoothstep(0.0, 0.26, el);
  vec3 skyCol = atmoSky(d);

  // Project view ray onto curved high-altitude cirrus shell (~10 km over Earth R = 6360 km)
  float cirrus = 0.0;
  float core = 0.0;
  if (d.y > 0.02) {
    float R = 6360.0, H = 10.0;
    float t = -R * d.y + sqrt(R * R * d.y * d.y + 2.0 * R * H + H * H);
    vec2 p = d.xz * min(t, 115.0) * 0.0024 + vec2(uTime * 0.00025, uTime * 0.00010);

    mat2 rot1 = mat2(0.84, 0.54, -0.54, 0.84);
    mat2 rot2 = mat2(0.95, -0.31, 0.31, 0.95);
    vec4 c1 = texture(uCirrusTex, rot1 * p);
    vec4 c2 = texture(uCirrusTex, rot2 * p * 1.28 + vec2(0.37, 0.61));

    float openSky = mix(c1.b, c2.b, 0.45);
    float horFade = smoothstep(0.025, 0.22, d.y) * (1.0 - 0.24 * smoothstep(0.76, 0.98, d.y));
    cirrus = clamp((c1.r * 0.62 + c2.g * 0.38) * openSky * horFade, 0.0, 0.42);
    core = smoothstep(0.14, 0.38, cirrus);
  }

  // Keep the low winter sun disc blazing crisp white (#FDFEFF) and unoccluded
  float sd = dot(d, uRunSunDir);
  cirrus *= 1.0 - smoothstep(0.992, 0.999, sd) * 0.90;

  // Balance low-sun horizon warmth into crisp cold winter alpine azure (#5581B6 zenith -> #85A6CA horizon)
  // while keeping a clean pale solar halo near the sun disc
  float sunNear = pow(max(sd, 0.0), 6.0);
  vec3 winterSky = skyCol * mix(vec3(0.76, 0.94, 1.24), vec3(0.92, 0.98, 1.08), horizon * 0.65 + sunNear * 0.55);

  float fwd = pow(max(sd, 0.0), 5.0) * 0.45 + pow(max(sd, 0.0), 20.0) * 0.55;
  vec3 cCol = (vCirrusKey * vec3(0.92, 0.98, 1.08) * (0.28 + fwd * 0.24) + winterSky * 0.72)
            * mix(vec3(0.95, 1.00, 1.08), vec3(1.06, 1.07, 1.09), core);
  cCol = mix(winterSky * 1.08, cCol, smoothstep(0.03, 0.20, d.y));

  // Apply crisp cold winter sky grade (subtle blend so sun disc at 1000x radiance stays untouched!)
  float skyGrade = (1.0 - cirrus) * (0.22 * zenith + 0.14 * horizon) * (1.0 - smoothstep(0.996, 0.9995, sd));
  float a = clamp(cirrus + skyGrade, 0.0, 0.78);
  if (a < 0.001) discard;
  vec3 outCol = mix(winterSky, cCol, clamp(cirrus / max(a, 1e-4), 0.0, 1.0));

  // Preserve distKm = 1000.0 in oData under premultiplied blending
  float hs = heatSky(d);
  oColor = vec4(outCol * a, a);
  oData = vec4(hs * a, 1000.0 * a, 0.0, a);
}
`;

export function createSky(ctx) {
  const sun = calcSunDir(RUN_TOD, new THREE.Vector3(), RUN_SUN_AZIMUTH).normalize();
  const group = new THREE.Group();
  group.name = 'runSky';

  if (ctx?.U && ctx?.renderer) {
    const rtCirrus = makeRT(512, 512, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
    });
    rtCirrus.texture.wrapS = THREE.RepeatWrapping;
    rtCirrus.texture.wrapT = THREE.RepeatWrapping;
    const mBake = fsMaterial(CIRRUS_BAKE_FRAG, {});
    const prevRT = ctx.renderer.getRenderTarget();
    runPass(ctx.renderer, mBake, rtCirrus);
    ctx.renderer.setRenderTarget(prevRT);
    mBake.dispose();

    const uniforms = {
      ...ctx.U,
      uRunSunDir: { value: sun.clone() },
      uCirrusTex: { value: rtCirrus.texture },
    };
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: CIRRUS_VERT,
      fragmentShader: CIRRUS_FRAG,
      depthTest: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      transparent: true,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1001;
    group.add(mesh);
  }

  return {
    group,
    sunDir: sun,
    update() {},
    env: { tod: RUN_TOD, cloudCover: RUN_CLOUD_COVER, sunAzimuth: RUN_SUN_AZIMUTH },
    // Calibrated for 18.6 deg low winter sun at az 80 deg: flat sunlit snow ~.83-.87 (never clipped flat),
    // shaded snow vivid steel-blue (#313C54-#425778), tunnel exposure locked steady within narrow clamp.
    exposure: { bias: 5.2, min: 2.55, max: 3.12, blur: 0.6 },
  };
}
