// Sky, sun, wind-torn cirrus and exposure settings for Run (owner: WP3).
// createSky(ctx) -> { group, update(dt), env: { tod, cloudCover }, exposure: { bias, min, max, blur }, sunDir }
// Aligned to map.md analysis: low alpine winter sun (~16 deg elevation, ~98 deg E/ENE azimuth via atmosphere-model sunDir),
// crisp alpine azure zenith (#5581B6) -> mid (#7096C1) -> cool horizon mist (#85A6CA),
// and sparse wind-torn translucent cirrus streaks (#A5B4CF) over sky pixels (depth == 1.0, before every other transparent object).
// Away from north the sky is a clear deep blue with two thin wisps only (see deepSky).
// useHeights(heights) lets it tell whether the sun is behind a mountain, i.e. whether post.js is adding glare.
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
uniform vec3 uRunSunDir;
uniform float uRunSunVis;
out vec2 vUv;
out vec3 vCirrusKey;
out float vGlare; // 1 while post.js is drawing its glare: the sun is on screen with no terrain in front of it
void main() {
  vUv = position.xy;
  vec4 sc = projectionMatrix * vec4(mat3(viewMatrix) * uRunSunDir, 1.0);
  vGlare = sc.w > 0.0 ? uRunSunVis * (1.0 - smoothstep(0.94, 1.04, max(abs(sc.x), abs(sc.y)) / sc.w)) : 0.0;
  vCirrusKey = atmoKeyLight(vec3(0.0, 6500.0, 0.0));
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const CIRRUS_FRAG = PRECISION + 'in vec2 vUv; in vec3 vCirrusKey; in float vGlare;\n' + OUT + COMMON + ATMO_GLSL + `
uniform mat4 uInvViewProj;
uniform float uTime;
uniform vec3 uRunSunDir;
uniform vec3 uRunSunCol;
uniform sampler2D uCirrusTex;
uniform vec3 uCamPos;

// The sky away from north (lake, station climb, sweeper, sun ramp): clear deep blue with a tight solar halo and two
// thin wind-torn wisps. Linear radiances are the reference video's screen colours taken back through post.js at E 3.12.
vec3 deepSky(float y, vec3 horizonCol, float camY) {
  vec3 c = mix(horizonCol, vec3(0.061, 0.105, 0.235), smoothstep(0.004, 0.065, y));
  c = mix(c, vec3(0.031, 0.058, 0.144), smoothstep(0.045, 0.14, y));
  c = mix(c, vec3(0.022, 0.044, 0.120), smoothstep(0.12, 0.26, y));
  c = mix(c, vec3(0.015, 0.031, 0.096), smoothstep(0.26, 0.75, y));
  // high up (summit crest, snow bowl) the video's sky is pale with haze, paler towards the far ranges
  float haze = smoothstep(540.0, 690.0, camY) * (0.92 - 0.42 * smoothstep(0.08, 0.50, y));
  return mix(c, vec3(0.105, 0.160, 0.310), haze);
}
// One streak along a gently bent line in (azimuth, elevation): soft body, torn lengthwise into filaments, with a fainter second thread
float wisp(vec2 ae, vec2 centre, float slope, float bend, float halfLen, float width, vec2 off) {
  float u = mod(ae.x - centre.x + 3.14159265, 6.2831853) - 3.14159265;
  if (abs(u) > halfLen) return 0.0;
  float v = ae.y - centre.y - u * (slope + u * bend);
  if (abs(v) > width * 9.0) return 0.0;
  vec4 n = textureLod(uCirrusTex, vec2(u * 0.45, v * 0.6) + off, 0.0);
  v += (n.b - 0.5) * width * 2.4;
  float f = textureLod(uCirrusTex, vec2(u * 0.55 - v * 0.8, v * 2.3) + off.yx, 0.0).a; // long fibres
  float w = width * (0.55 + 0.9 * n.b);
  float body = exp(-v * v / (w * w)) + 0.45 * exp(-pow((v - width * 2.6 - u * 0.05) / (w * 0.55), 2.0));
  float ends = 1.0 - smoothstep(0.35, 1.0, abs(u) / halfLen);
  return body * ends * (0.30 + 0.85 * smoothstep(0.28, 0.74, f));
}

void main() {
  vec4 clip = uInvViewProj * vec4(vUv, 1.0, 1.0);
  vec3 d = normalize(clip.xyz / clip.w);

  float el = max(d.y, 0.0);
  float zenith = smoothstep(0.06, 0.52, el);
  float horizon = 1.0 - smoothstep(0.0, 0.26, el);
  vec3 skyCol = atmoSky(d);

  // 1 looking north (the plateau and finish sky, which already matches the video), 0 from east through south to west.
  // The change is spread over 60 degrees of azimuth: any narrower and it shows as an upright seam across the frame.
  float north = 1.0 - smoothstep(0.35, 1.40, acos(clamp((-d.z - 0.09 * d.x) / max(length(d.xz), 1e-4) / 1.004, -1.0, 1.0)));

  // nor towards the sun (the ramp), where that pale look turns into a warm grey
  north *= 1.0 - smoothstep(0.66, 0.86, dot(d, uRunSunDir));

  // Project view ray onto curved high-altitude cirrus shell (~10 km over Earth R = 6360 km)
  float cirrus = 0.0;
  float core = 0.0;
  if (d.y > 0.02 && north > 0.0) {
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

  // No cirrus over the sun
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
  vec4 sky = vec4(mix(winterSky, cCol, clamp(cirrus / max(a, 1e-4), 0.0, 1.0)) * a, a);

  if (north < 1.0) {
    vec3 deep = deepSky(d.y, winterSky, uCamPos.y);
    float sn = max(sd, 0.0);
    // post.js adds a warm veil around a visible sun on top of this, which turns a deep blue under it purple-grey. It is the
    // same sum as there: take it out here, and hand it back as a cool pale glow that only builds up close to the disc
    float an = acos(min(sn, 1.0));
    vec3 veil = uRunSunCol * vGlare * (0.10 * exp(-an * 26.0) + 0.034 * exp(-an * 6.5) + 0.012 * exp(-an * 2.2) * smoothstep(0.2, 0.5, sd));
    deep = max(deep + vec3(0.93, 1.0, 1.08) * veil.r * smoothstep(0.42, 0.06, an) - veil, deep * vec3(0.06, 0.25, 0.60));
    // on the sun's side of the sky the video's blue is brighter and cleaner, more green than the far side
    deep = max(deep + vec3(-0.003, 0.009, 0.009) * exp(-an * an * 1.8), vec3(0.001));
    deep += vec3(0.030, 0.026, 0.020) * pow(sn, 6.0) * (1.0 - vGlare);
    deep += vec3(0.05, 0.06, 0.08) * pow(sn, 200.0) + vec3(0.40, 0.41, 0.43) * pow(sn, 1400.0);
    if (d.y > 0.03) {
      vec2 ae = vec2(atan(d.x, -d.z), asin(min(d.y, 1.0)));
      float drift = uTime * 0.00012;
      float w = wisp(ae, vec2(3.45 + drift, 0.30), 0.30, 0.25, 0.60, 0.015, vec2(0.13, 0.57))   // south-west, over the lake and the climb
              + wisp(ae, vec2(1.72 + drift, 0.34), -0.22, 0.20, 0.52, 0.012, vec2(0.71, 0.29));  // east, over the sweeper and the ramp
      w = clamp(w, 0.0, 1.0) * smoothstep(0.03, 0.09, d.y);
      deep = mix(deep, vec3(0.17, 0.23, 0.38) + vec3(0.18, 0.17, 0.14) * pow(sn, 6.0), w * 0.62);
    }
    // Everything is replaced, so the atmosphere model's wide pale glow does not wash the blue out. That includes its sun disc:
    // at a thousand times the sky's radiance the speed blur drags it into a bar. A soft ball takes its place.
    float ang = length(d - uRunSunDir);
    deep += vec3(3.2, 3.0, 2.7) * exp(-pow(ang / 0.0075, 2.0));
    sky = mix(vec4(deep, 1.0), sky, north);
  }
  a = sky.a;
  if (a < 0.001) discard;

  // Preserve distKm = 1000.0 in oData under premultiplied blending
  float hs = heatSky(d);
  oColor = sky;
  oData = vec4(hs * a, 1000.0 * a, 0.0, a);
}
`;

export function createSky(ctx) {
  const sun = calcSunDir(RUN_TOD, new THREE.Vector3(), RUN_SUN_AZIMUTH).normalize();
  const group = new THREE.Group();
  group.name = 'runSky';
  const sunVis = { value: 1 };
  const sunCol = { value: new THREE.Vector3(2.46, 1.19, 0.39) }; // post.js's glare colour, followed every frame
  let ground = null; // the heightfield, handed over by forest.js (createSky itself gets no heights)

  // How clear of the terrain the line to the sun is, from the camera: march it, take the tightest angular gap
  const sunClear = () => {
    const c = ctx.U.uCamPos.value;
    let gap = 1;
    for (let t = 40; t < 7000; t += 20 + t * 0.06) {
      const g = (c.y + sun.y * t - ground.heightAt(c.x + sun.x * t, c.z + sun.z * t)) / t;
      if (g < gap) gap = g;
    }
    const k = Math.max(0, Math.min(1, (gap + 0.006) / 0.012));
    return k * k * (3 - 2 * k);
  };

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
      uRunSunVis: sunVis,
      uRunSunCol: sunCol,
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
    mesh.renderOrder = -1; // first of the transparent things: it covers the whole sky, so gates, flames and lamps must come after it
    group.add(mesh);
  }

  return {
    group,
    sunDir: sun,
    useHeights(h) { ground = h; },
    // eased at the same rate as post.js eases its own sun visibility
    update(dt) {
      const sc = ctx.sys?.atmosphere?.sunColor; if (sc) sunCol.value.copy(sc);
      if (ground && ctx.U) sunVis.value += (sunClear() - sunVis.value) * (1 - Math.exp(-(dt || 0.016) * 18));
    },
    env: { tod: RUN_TOD, cloudCover: RUN_CLOUD_COVER, sunAzimuth: RUN_SUN_AZIMUTH },
    // Calibrated for 18.6 deg low winter sun at az 80 deg: flat sunlit snow ~.83-.87 (never clipped flat),
    // shaded snow vivid steel-blue (#313C54-#425778), tunnel exposure locked steady within narrow clamp.
    exposure: { bias: 5.2, min: 2.55, max: 3.12, blur: 0.6 },
  };
}
