// Alpine terrain (owner: WP3).
// createTerrain(ctx, course, heights, sky?) -> { group, update(dt), textures, stats }
// - Geomorphed CDLOD quadtree (12,288 m square, 32x32 grid, 96 m leaves = 3 m vertices matching heights.data 1:1)
// - GPU-baked normals/cavity (2048^2) and ray-marched mountain sun-shadow + horizon sky AO (2048^2)
// - Crisp snow-dominant alpine shading: cool dark grey-slate stratified rock breaking through snow on steep crags,
//   wind-packed sastrugi ripples at 10 m height, sparkle, warm lit snow, vivid glacial-blue shade, hole mask
// - Seamless static far mountain ring extending to ~58 km fading in pale icy-blue haze
// - Slope-verified instanced 3D snow-capped granite boulders near the course (never on cliffs, never in corridor)
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../../core/fsq.js';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { sunDir as calcSunDir } from '../../world/atmosphere-model.js';
import { RUN_TOD } from './sky.js';

const GRID = 32;
const LEAF = 96; // 96 / 32 = 3.0 m exact sample spacing
const LEVELS = 8; // 96 * 2^7 = 12288 m
const MAXN = 260;

// Shared GLSL exact bilinear fetch of the 4096^2 R32F height texture (matches CPU heightAt bit-for-bit)
export const RUN_HEIGHT_GLSL = `
uniform sampler2D uRunH;
const float RSIZE = 12288.0;
const float RHALF = 6144.0;
const float RN = 4096.0;
float runHeightAt(vec2 xz) {
  vec2 uv = clamp((xz + RHALF) * (RN / RSIZE) - 0.5, vec2(0.0), vec2(RN - 1.001));
  ivec2 i0 = ivec2(floor(uv));
  vec2 f = uv - vec2(i0);
  ivec2 i1 = min(i0 + 1, ivec2(4095));
  float h00 = texelFetch(uRunH, i0, 0).r;
  float h10 = texelFetch(uRunH, ivec2(i1.x, i0.y), 0).r;
  float h01 = texelFetch(uRunH, ivec2(i0.x, i1.y), 0).r;
  float h11 = texelFetch(uRunH, i1, 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;

// ---- GPU Pre-Bake Shaders ----
const COARSE_H_FRAG = COMMON + RUN_HEIGHT_GLSL + `
layout(location=0) out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 4;
  float hSum = 0.0, hMax = -1e9, hMin = 1e9;
  for (int dy = 0; dy < 4; dy++) {
    for (int dx = 0; dx < 4; dx++) {
      float h = texelFetch(uRunH, clamp(p + ivec2(dx, dy), ivec2(0), ivec2(4095)), 0).r;
      hSum += h;
      hMax = max(hMax, h);
      hMin = min(hMin, h);
    }
  }
  o = vec4(hSum * 0.0625, hMax, hMin, 1.0);
}
`;

const NORM_FRAG = COMMON + RUN_HEIGHT_GLSL + `
layout(location=0) out vec4 o;
void main() {
  vec2 xz = (vUv - 0.5) * RSIZE;
  float hL1 = runHeightAt(xz - vec2(3.0, 0.0)), hR1 = runHeightAt(xz + vec2(3.0, 0.0));
  float hD1 = runHeightAt(xz - vec2(0.0, 3.0)), hU1 = runHeightAt(xz + vec2(0.0, 3.0));
  float hC = runHeightAt(xz);
  vec3 n1 = normalize(vec3(hL1 - hR1, 6.0, hD1 - hU1));

  float hL2 = runHeightAt(xz - vec2(9.0, 0.0)), hR2 = runHeightAt(xz + vec2(9.0, 0.0));
  float hD2 = runHeightAt(xz - vec2(0.0, 9.0)), hU2 = runHeightAt(xz + vec2(0.0, 9.0));
  vec3 n2 = normalize(vec3(hL2 - hR2, 18.0, hD2 - hU2));
  // Crisp 3 m heightfield normal (minimal 9 m blur so steep wall feet stay razor-sharp!)
  vec3 n = normalize(n1 * 0.92 + n2 * 0.08);

  float avg1 = (hL1 + hR1 + hD1 + hU1) * 0.25;
  float avg2 = (hL2 + hR2 + hD2 + hU2) * 0.25;
  float hL3 = runHeightAt(xz - vec2(27.0, 0.0)), hR3 = runHeightAt(xz + vec2(27.0, 0.0));
  float hD3 = runHeightAt(xz - vec2(0.0, 27.0)), hU3 = runHeightAt(xz + vec2(0.0, 27.0));
  float avg3 = (hL3 + hR3 + hD3 + hU3) * 0.25;
  float curv = (hC - avg1) * 0.22 + (hC - avg2) * 0.08 + (hC - avg3) * 0.025;
  float cav = clamp(0.5 + curv * 0.36, 0.0, 1.0);
  o = vec4(n * 0.5 + 0.5, cav);
}
`;

// Dedicated seamless 1024x1024 Slanted-Strata & Vertically-Fractured Alpine Granite/Slate map (baked ONCE at load in ~1 ms!)
// RG = crisp normal (nx, ny), B = stepped ledge/facet height (0..1), A = granite mineral tone + fracture crevices (0..1).
// ZERO closed Voronoi polygon cells (no cracked mud!); built from tilted geological bedding planes & steep tectonic fractures.
const ROCK_BAKE_FRAG = COMMON + `
layout(location=0) out vec4 o;
vec2 pGrad(vec2 i, vec2 per, float sd) {
  i = mod(i, per);
  float a = 6.2831853 * h12(i + sd * 17.31 + 3.7);
  return vec2(cos(a), sin(a));
}
float pNoise(vec2 p, vec2 per, float sd) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(dot(pGrad(i, per, sd), f), dot(pGrad(i + vec2(1.0, 0.0), per, sd), f - vec2(1.0, 0.0)), u.x),
    mix(dot(pGrad(i + vec2(0.0, 1.0), per, sd), f - vec2(0.0, 1.0)), dot(pGrad(i + vec2(1.0, 1.0), per, sd), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float pFbm(vec2 uv, vec2 per, int oc, float sd) {
  float s = 0.0, a = 0.52;
  for (int k = 0; k < 5; k++) {
    if (k >= oc) break;
    s += a * pNoise(uv * per, per, sd + float(k) * 3.1);
    per *= 2.0; a *= 0.50;
  }
  return s;
}
float pRidge(vec2 uv, vec2 per, float sd) {
  return 1.0 - abs(pNoise(uv * per, per, sd));
}
vec2 evalRock(vec2 uv) {
  // Broad organic tectonic warp so strata dip and flex gently across faces (zero straight horizontal bars)
  vec2 warp = vec2(
    pFbm(uv, vec2(2.0, 2.0), 3, 1.0),
    pFbm(uv, vec2(2.0, 2.0), 3, 7.0)
  ) * 0.065;
  vec2 w = uv + warp;

  // 1. Slanted geological strata (integer-sheared periodic coords => 100% seamless tiling at ~18 deg & -14 deg dips!)
  //    qS1.y = w.x + 3*w.y stays constant along direction (3, -1) -> natural dipping strata bands!
  vec2 qS1 = vec2(w.x, w.x + 3.0 * w.y);
  vec2 qS2 = vec2(w.x, -w.x + 4.0 * w.y);
  float s1a = pNoise(qS1 * vec2(2.0, 3.0), vec2(2.0, 3.0), 11.0);
  float s1b = pNoise(qS1 * vec2(4.0, 7.0), vec2(4.0, 7.0), 17.0);
  float s1c = pNoise(qS1 * vec2(8.0, 15.0), vec2(8.0, 15.0), 23.0);
  float strata1 = s1a * 0.52 + s1b * 0.32 + s1c * 0.16;

  float s2a = pNoise(qS2 * vec2(2.0, 3.0), vec2(2.0, 3.0), 29.0);
  float s2b = pNoise(qS2 * vec2(5.0, 8.0), vec2(5.0, 8.0), 35.0);
  float dipMix = smoothstep(-0.25, 0.35, pNoise(uv * vec2(2.0, 2.0), vec2(2.0, 2.0), 41.0));
  float strataRaw = mix(strata1, s2a * 0.60 + s2b * 0.40, dipMix * 0.42);
  // Crisp stepped sedimentary/metamorphic rock shelves (aperiodic thickness -> bold slanted bands, never regular stripes!)
  float bedStep = smoothstep(-0.26, 0.24, strataRaw) * 0.58 + smoothstep(0.04, 0.48, strataRaw) * 0.42;

  // 2. Vertical & steep-angled tectonic fractures (stretched vertically, discontinuous -> crisp chiseled granite joints!)
  vec2 qV1 = vec2(3.0 * w.x - w.y, w.y);   // ~72 deg steep shear joints
  vec2 qV2 = vec2(5.0 * w.x + w.y, w.y);   // ~79 deg near-vertical cleavage
  float vLine1 = pRidge(qV1, vec2(2.0, 3.0), 47.0);
  float vLine2 = pRidge(qV2, vec2(2.0, 4.0), 53.0);
  float vLine3 = pRidge(vec2(w.x + warp.x * 0.5, w.y), vec2(14.0, 5.0), 61.0);
  // Patchy vertical fracture continuity mask so cracks start/stop naturally and NEVER form closed mud cells!
  float vMask1 = smoothstep(-0.18, 0.42, pNoise(qV1 * vec2(1.0, 2.0), vec2(1.0, 2.0), 67.0));
  float vMask2 = smoothstep(-0.12, 0.46, pNoise(qV2 * vec2(1.0, 3.0), vec2(1.0, 3.0), 73.0));
  float crack1 = smoothstep(0.76, 0.96, vLine1) * vMask1;
  float crack2 = smoothstep(0.78, 0.97, vLine2) * vMask2;
  float crack3 = smoothstep(0.80, 0.97, vLine3) * 0.65;
  float vFrac = clamp(crack1 * 0.72 + crack2 * 0.52 + crack3 * 0.36, 0.0, 1.0);

  // 3. Angular vertical-fluted chisel facets + fine crystalline mineral grain
  float flute = pNoise(vec2(w.x, w.y) * vec2(10.0, 3.0), vec2(10.0, 3.0), 79.0);
  float fine = pFbm(uv, vec2(22.0, 22.0), 3, 89.0);

  float h = 0.40 * bedStep
          + 0.22 * (flute * 0.5 + 0.5)
          + 0.20 * (strataRaw * 0.5 + 0.5)
          + 0.14 * (fine * 0.5 + 0.5)
          - 0.28 * vFrac;
  h = clamp(h, 0.0, 1.0);

  // Balanced cool-slate mineral variation + crisp vertical fracture crevices (never near-black mud cracks!)
  float tone = 0.54
             + 0.20 * strataRaw
             + 0.14 * (bedStep - 0.5)
             + 0.10 * flute
             + 0.14 * fine;
  float crevice = 1.0 - vFrac * 0.36;
  tone = clamp(tone * crevice, 0.18, 1.0);
  return vec2(h, tone);
}
void main() {
  float e = 1.0 / 1024.0;
  vec2 c  = evalRock(vUv);
  float hL = evalRock(vUv - vec2(e, 0.0)).x;
  float hR = evalRock(vUv + vec2(e, 0.0)).x;
  float hD = evalRock(vUv - vec2(0.0, e)).x;
  float hU = evalRock(vUv + vec2(0.0, e)).x;
  vec2 d = vec2(hL - hR, hD - hU) * 15.0;
  vec2 n = d / sqrt(1.0 + dot(d, d));
  o = vec4(n * 0.5 + 0.5, c.x, c.y);
}
`;

// Dedicated seamless 512x512 Wind-Carved Snow Sastrugi & Alpine Gully map (baked ONCE at load in <0.5 ms!)
// Broad organic meandering snow drifts, wind-carved ridges & shallow scooped gullies matching video f0258 (zero corduroy lines!)
const SASTRUGI_BAKE_FRAG = COMMON + `
layout(location=0) out vec4 o;
vec2 pGrad(vec2 i, vec2 per, float sd) {
  i = mod(i, per);
  float a = 6.2831853 * h12(i + sd * 19.7 + 2.1);
  return vec2(cos(a), sin(a));
}
float pNoise(vec2 p, vec2 per, float sd) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(dot(pGrad(i, per, sd), f), dot(pGrad(i + vec2(1.0, 0.0), per, sd), f - vec2(1.0, 0.0)), u.x),
    mix(dot(pGrad(i + vec2(0.0, 1.0), per, sd), f - vec2(0.0, 1.0)), dot(pGrad(i + vec2(1.0, 1.0), per, sd), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float evalSnow(vec2 uv) {
  // Strong organic meandering wind-streamline warp so snow drifts & gullies curve and pinch out smoothly (zero parallel corduroy!)
  vec2 w = vec2(
    pNoise(uv * vec2(2.0, 2.0), vec2(2.0, 2.0), 1.0) * 0.18 + pNoise(uv * vec2(4.0, 4.0), vec2(4.0, 4.0), 4.0) * 0.055,
    pNoise(uv * vec2(2.0, 3.0), vec2(2.0, 3.0), 7.0) * 0.16 + pNoise(uv * vec2(4.0, 5.0), vec2(4.0, 5.0), 11.0) * 0.045
  );
  vec2 q = uv + w;

  // 1. Broad rolling snow swells, wind-carved ridges & scooped gullies (large enough to read through speed blur!)
  float sw1 = pNoise(q * vec2(2.0, 3.0), vec2(2.0, 3.0), 41.0);
  float g1  = 1.0 - abs(pNoise(q * vec2(2.0, 3.0), vec2(2.0, 3.0), 15.0));
  float drift1 = smoothstep(0.08, 0.92, g1 * g1);
  // Crisp scooped concave wind hollows / shallow gullies meandering between broad snow swells
  float gul1 = smoothstep(0.24, 0.88, 1.0 - abs(pNoise(q * vec2(2.0, 4.0), vec2(2.0, 4.0), 61.0)));

  // 2. Patchy wind-carved sastrugi ribs & small gullies (modulated by broad envelope so they fade in & out organically!)
  float env = smoothstep(-0.32, 0.44, pNoise(uv * vec2(2.0, 2.0), vec2(2.0, 2.0), 53.0));
  float n2 = pNoise((q + w * 0.5) * vec2(3.0, 5.0), vec2(3.0, 5.0), 23.0);
  float r2 = 1.0 - abs(n2);
  float sastrugi = r2 * r2 * (0.48 + 0.52 * env);

  // 3. Soft subtle wind-scoured snow ripples
  float n3 = pNoise(q * vec2(6.0, 10.0), vec2(6.0, 10.0), 31.0);

  float h = 0.42 * (sw1 * 0.5 + 0.5) + 0.34 * drift1 + 0.22 * sastrugi - 0.14 * gul1 + 0.06 * (n3 * 0.5 + 0.5);
  return clamp(h, 0.0, 1.0);
}
void main() {
  float e = 1.0 / 512.0;
  float hC = evalSnow(vUv);
  float hL = evalSnow(vUv - vec2(e, 0.0));
  float hR = evalSnow(vUv + vec2(e, 0.0));
  float hD = evalSnow(vUv - vec2(0.0, e));
  float hU = evalSnow(vUv + vec2(0.0, e));
  // Bold sculpted snow-drift & wind-ridge normals (clearly visible in shade AND through radial speed blur!)
  vec2 d = vec2((hL - hR) * 16.5, (hD - hU) * 21.0);
  vec2 n = d / sqrt(1.0 + dot(d, d));
  float crest = smoothstep(0.40, 0.80, hC);
  o = vec4(n * 0.5 + 0.5, hC, crest);
}
`;

const LIGHT_FRAG = COMMON + RUN_HEIGHT_GLSL + `
uniform sampler2D uRunHC;
uniform vec3 uBakeSun;
uniform int uLmShCount;
uniform vec4 uLmShPos[32];  // x, baseY, z, r
uniform vec4 uLmShSize[32]; // h, type (0=sphere, 1=cone, 2=pinnacle), 0, 0
layout(location=0) out vec4 o;
float sampleFastH(vec2 xz, float lod) {
  vec2 uv = (xz + RHALF) / RSIZE;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return -1e5;
  vec2 c = textureLod(uRunHC, uv, lod).rg;
  // Blend coarse avg & max so sharp alpine ridge crests retain clean cast shadows at distance
  return mix(c.r, c.g, 0.35);
}
void main() {
  vec2 xz = (vUv - 0.5) * RSIZE;
  float h0 = runHeightAt(xz);

  // 1. Ray-marched mountain sun shadow with smooth alpine penumbra (84 adaptive steps out to 6.5 km; runs once at load!)
  vec2 sd = uBakeSun.xz;
  float sl = length(sd);
  vec2 dir = sl > 1e-4 ? sd / sl : vec2(1.0, 0.0);
  float tanEl = uBakeSun.y / max(sl, 1e-4);
  float sh = 1.0;
  float t = 6.0;
  for (int i = 0; i < 84; i++) {
    vec2 p = xz + dir * t;
    if (abs(p.x) > RHALF || abs(p.y) > RHALF) break;
    // Stay on exact 3 m heightfield out to ~320 m and crisp 12 m bilinear (lod <= 1.2) beyond -> zero blocky grazing shadows!
    float lod = clamp(log2(max(t * 0.0035, 1.0)), 0.0, 1.2);
    float hm = i < 24 ? runHeightAt(p) : sampleFastH(p, lod);
    float rayH = h0 + t * tanEl + 0.45;
    float diff = hm - rayH;
    float pen = clamp(1.0 - diff / max(t * 0.0135, 1.8), 0.0, 1.0);
    sh = min(sh, pen);
    if (sh < 0.004) { sh = 0.0; break; }
    t += max(6.0, t * 0.088);
  }
  // Analytic sun shadow from landmark spires, boulders, needles & pinnacles (zero runtime cost!)
  if (sh > 0.004 && uLmShCount > 0) {
    for (int k = 0; k < 32; k++) {
      if (k >= uLmShCount) break;
      vec4 lp = uLmShPos[k];
      vec2 toC = lp.xz - xz;
      float lt = dot(toC, dir);
      float r = lp.w;
      if (lt <= r * 0.12 || lt > 900.0) continue;
      if (dot(toC, toC) < r * r * 0.78) continue;
      float perp = length(toC - dir * lt);
      if (perp > r * 1.08) continue;
      vec4 ls = uLmShSize[k];
      float rayY = h0 + lt * tanEl + 0.25;
      float topY;
      if (ls.y > 1.5) {
        topY = lp.y + ls.x * clamp(1.0 - max(0.0, perp - r * 0.42) / max(r * 0.66, 1.0), 0.0, 1.0);
      } else if (ls.y > 0.5) {
        topY = lp.y + ls.x * max(0.0, 1.0 - perp / max(r, 1.0));
      } else {
        float cy = lp.y + ls.x - r;
        topY = cy + sqrt(max(0.0, r * r - perp * perp));
      }
      float diff = topY - rayY;
      if (diff > 0.0) {
        float pen = clamp(1.0 - diff / max(lt * 0.024, 2.0), 0.0, 1.0);
        float edge = smoothstep(r * 1.06, r * 0.85, perp);
        sh = min(sh, mix(1.0, pen, edge));
      }
    }
  }
  sh = smoothstep(0.0, 1.0, sh);

  // 2. Horizon-based sky ambient occlusion (8 directions x 5 distances)
  float occ = 0.0;
  for (int a = 0; a < 8; a++) {
    float ang = float(a) * 0.78539816 + 0.39;
    vec2 d = vec2(cos(ang), sin(ang));
    float maxTan = 0.0;
    float r = 24.0;
    for (int k = 0; k < 5; k++) {
      vec2 p = xz + d * r;
      float hm = sampleFastH(p, float(k) * 0.85);
      if (hm > -1e4) maxTan = max(maxTan, (hm - h0) / r);
      r *= 2.45;
    }
    occ += atan(maxTan) * (2.0 / PI);
  }
  float skyAO = clamp(1.0 - occ * 0.125 * 0.78, 0.48, 1.0);

  // 3. Macro leeward snow-drift accumulation
  float lee = sampleFastH(xz - vec2(32.0, -18.0), 1.0) - sampleFastH(xz + vec2(32.0, -18.0), 1.0);
  float drift = clamp(0.5 + lee * 0.012, 0.0, 1.0);

  o = vec4(sh, skyAO, drift, 1.0);
}
`;

// ---- CDLOD Terrain Vertex Shader ----
const TERRAIN_VERT = 'precision highp float;precision highp sampler2D;\n' + RUN_HEIGHT_GLSL + `
in vec4 aN; // (x0, z0, size, morphRange)
uniform vec3 uCamPos;
out vec3 vW;

void main() {
  vec2 g = position.xy; // 0..32
  float cell = aN.z / 32.0;
  vec2 w = aN.xy + g * cell;
  float h0 = runHeightAt(w);

  // Seamless CDLOD geomorph: collapses odd vertices onto even parent vertices before the split boundary
  float d = distance(vec3(w.x, h0, w.y), uCamPos);
  float k = clamp((d / aN.w - 0.66) / 0.30, 0.0, 1.0);
  vec2 wf = w;
  float y = h0;
  if (k > 0.001) {
    vec2 od = g - 2.0 * floor(g * 0.5);
    vec2 wp = w - od * cell;
    wf = mix(w, wp, k);
    y = mix(h0, runHeightAt(wp), k);
  }

  vW = vec3(wf.x, y, wf.y);
  vec3 rel = vW - uCamPos;
  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

// ---- Shared High-Contrast Alpine Snow & Stratified Granite/Slate Rock Shading ----
const ALPINE_SHADE_GLSL = `
precision highp sampler2DArray;
uniform sampler2D uRunN, uRunL, uRunHole, uRunCourse, uRunRock, uRunSnow;
uniform sampler2DArray uTD;
uniform vec3 uCamPos;
uniform float uHasTD;

vec4 tdSimple(float layer, vec2 uv) {
  return uHasTD > 0.5 ? texture(uTD, vec3(uv, layer)) : vec4(0.5, 0.5, 0.5, 0.5);
}

void shadeAlpine(vec3 wp, vec3 n0, float cav, float sunSh, float skyAO, float drift,
                 float dist, vec3 V, vec3 gX, vec3 gY, float px, float isCorridor,
                 out vec3 col, out float heat) {
  vec2 p = wp.xz;
  float steep = 1.0 - clamp(n0.y, 0.0, 1.0); // 0 = flat, 0.13 = 30 deg, 0.23 = 40 deg, 0.36 = 50 deg

  // ---- Crisp Stratified Fractured Alpine Granite/Slate + Sharp Snow-to-Rock Contact (Point 4) ----
  // Uses dedicated 1024^2 anisotropic uRunRock at 3 triplanar scales (macro 145 m, mid 36 m, close 11 m):
  // ZERO stretched vertical streaks, crisp detail at 100 m distance, sharp irregular snowline with drifts & outcrops!
  vec3 rockCol = vec3(0.135, 0.126, 0.118);
  vec3 rockDN = vec3(0.0);
  float rockMask = 0.0;
  if (steep > 0.088 || cav > 0.59) {
    vec4 nA = tdSimple(0.0, p / 3800.0);
    vec4 nB = tdSimple(0.0, p / 420.0 + 0.31);
    float midRockW   = 1.0 - smoothstep(240.0, 680.0, dist);
    float closeRockW = 1.0 - smoothstep(95.0, 220.0, dist);
    vec4 nDrift = closeRockW > 0.01 ? tdSimple(0.0, p / 64.0 + 0.17) : nB;
    float wx = smoothstep(0.32, 0.68, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
    float topW = smoothstep(0.76, 0.90, n0.y);

    // Gently-warped triplanar coordinates with irrational scale ratios (slanted strata + vertical fractures, zero mud cells!)
    vec2 uvXY = wp.xy + vec2((nA.r - 0.5) * 52.0, (nA.g - 0.5) * 24.0);
    vec2 uvZY = wp.zy + vec2((nA.g - 0.5) * 52.0, (nA.r - 0.5) * 24.0);

    vec4 rMacro;
    if (wx < 0.05) rMacro = texture(uRunRock, uvXY / vec2(185.0, 128.0));
    else if (wx > 0.95) rMacro = texture(uRunRock, uvZY / vec2(185.0, 128.0) + 0.37);
    else rMacro = mix(texture(uRunRock, uvXY / vec2(185.0, 128.0)), texture(uRunRock, uvZY / vec2(185.0, 128.0) + 0.37), wx);
    if (topW > 0.14) rMacro = mix(rMacro, texture(uRunRock, p / 138.0 + 0.21), topW);

    // Second finer triplanar scale (~52x36 m fractured slate strata & vertical joints, crisp at 100-600 m!)
    vec4 rMid = vec4(0.5);
    if (midRockW > 0.01) {
      if (wx < 0.35) rMid = texture(uRunRock, wp.xy / vec2(52.0, 36.0) + 0.13);
      else if (wx > 0.65) rMid = texture(uRunRock, wp.zy / vec2(52.0, 36.0) + 0.57);
      else rMid = mix(texture(uRunRock, wp.xy / vec2(52.0, 36.0) + 0.13), texture(uRunRock, wp.zy / vec2(52.0, 36.0) + 0.57), wx);
    }

    // Third close-up fracture & grain scale (~15x10.5 m, crisp rock detail & normal relief at 60-200 m!)
    vec4 rClose = vec4(0.5);
    if (closeRockW > 0.01) {
      vec2 cUv = wx < 0.5 ? wp.xy : wp.zy;
      rClose = texture(uRunRock, cUv / vec2(15.0, 10.5) + 0.31);
    }

    // Aperiodic mineral & bedding variation driven by slanted-strata texture + broad geological noise (ZERO sine stripes!)
    float macroBand = smoothstep(0.14, 0.84, rMacro.b * 0.68 + nB.r * 0.32);
    float facetTone = smoothstep(0.12, 0.86, rMacro.a * 0.66 + macroBand * 0.34);

    // Rich bare grey-brown alpine rock (warm taupe-granite in sun, crisp dark charcoal-slate in shade, NEVER near-black!)
    vec3 rockDark = vec3(0.068, 0.066, 0.072);
    vec3 rockMid  = vec3(0.148, 0.138, 0.132);
    vec3 rockWarm = vec3(0.232, 0.208, 0.184);
    rockCol = mix(rockDark, rockMid, smoothstep(0.12, 0.86, facetTone * 0.56 + rMacro.b * 0.44));
    rockCol = mix(rockCol, rockWarm, smoothstep(0.42, 0.84, facetTone) * 0.52);
    rockCol *= mix(0.74, 1.20, rMacro.a);
    // Crisp slanted strata & vertical fracture detail at near/mid distance
    rockCol *= mix(1.0, 0.68 + 0.60 * smoothstep(0.14, 0.86, rMid.a * 0.64 + rMid.b * 0.36), midRockW);
    rockCol *= mix(1.0, 0.76 + 0.42 * smoothstep(0.16, 0.84, rClose.a * 0.60 + rClose.b * 0.40), closeRockW);

    // Crisp multi-scale triplanar rock normal perturbation (slanted ledges & vertical fractures!)
    vec2 dRock = (rMacro.xy - 0.5) * 1.06
               + (rMid.xy   - 0.5) * 1.48 * midRockW
               + (rClose.xy - 0.5) * 1.12 * closeRockW;
    rockDN = mix(mix(vec3(dRock.x, dRock.y * 0.82, 0.0), vec3(0.0, dRock.y * 0.82, dRock.x), wx), vec3(dRock.x * 0.55, 0.0, dRock.y * 0.55), topW);

    // BOLD BARE ROCK IN STEPPED, SLANTED BANDS (video f0035, f0165, f0185):
    // Gentle slopes (<28 deg, steep < 0.115) stay pure snow; steep slopes break into stepped slanted bare grey-brown rock bands!
    float ledgeSnow = smoothstep(0.46, 0.82, rMacro.b * 0.62 + (rMacro.y - 0.5) * 0.58 + (rMid.y - 0.5) * 0.34 * midRockW + (nB.g - 0.5) * 0.24)
                    * (1.0 - topW) * smoothstep(0.58, 0.11, steep);
    float gullySnow = smoothstep(0.50, 0.30, cav) * 0.40;
    float outcropBreak = (nDrift.r - 0.5) * 0.22
                       + (rMacro.b - 0.5) * 0.28
                       + (rMid.b - 0.5) * 0.22 * midRockW
                       + (rClose.b - 0.5) * 0.14 * closeRockW
                       + (nB.r - 0.5) * 0.14;
    float flatCorrDamp = isCorridor * smoothstep(0.115, 0.042, steep) * smoothstep(0.62, 0.52, cav) * 0.42;
    float slopeRock = smoothstep(0.095, 0.285, steep) * 0.78 + steep * 0.68;
    float rockScore = slopeRock
      + (cav - 0.5) * 0.88
      + outcropBreak
      - (drift - 0.5) * 0.14
      - ledgeSnow * 0.40
      - gullySnow
      - flatCorrDamp;
    // Razor-sharp physical snow-drift contact edge (1-2 m wide near camera, never an out-of-focus grey band!)
    float edgeW = mix(0.011, 0.042, smoothstep(260.0, 1800.0, dist));
    rockMask = smoothstep(0.40 - edgeW, 0.40 + edgeW, rockScore);
  }

  // ---- Sculpted Wind-Carved Snow Drifts, Ridges & Small Gullies Under the Jet (visible IN SHADE & through speed blur!) ----
  vec3 snowN = n0;
  vec3 snowAlb = vec3(0.86, 0.89, 0.93);
  float sBroadW = 1.0 - smoothstep(250.0, 620.0, dist);
  float sMesoW  = 1.0 - smoothstep(145.0, 440.0, dist);
  float sFineW  = 1.0 - smoothstep(35.0, 125.0, dist);
  if (rockMask < 0.98 && sBroadW > 0.005) {
    // Broad 60-125 m & meso 24-46 m meandering snow drifts/gullies large enough to survive radial speed blur cleanly!
    mat2 wRot1 = mat2(0.76, 0.65, -0.65, 0.76);
    mat2 wRot2 = mat2(0.92, 0.39, -0.39, 0.92);
    vec2 wp1 = wRot1 * p;
    vec2 wp2 = wRot2 * p;

    vec4 sBroad = texture(uRunSnow, wp1 / vec2(122.0, 66.0));
    vec4 sMeso  = sMesoW > 0.01 ? texture(uRunSnow, wp2 / vec2(44.0, 24.0) + vec2(0.31, 0.19)) : vec4(0.5);
    vec4 sFine  = sFineW > 0.01 ? texture(uRunSnow, wp1 / vec2(18.0, 10.0) + vec2(0.67, 0.43)) : vec4(0.5);

    vec2 g1 = transpose(wRot1) * ((sBroad.xy - 0.5) * mix(0.42, 1.56, sBroadW) + (sFine.xy - 0.5) * 0.56 * sFineW);
    vec2 g2 = transpose(wRot2) * ((sMeso.xy  - 0.5) * 1.32 * sMesoW);
    vec2 sGradW = g1 + g2;
    snowN = normalize(vec3(n0.x + sGradW.x * n0.y, n0.y, n0.z + sGradW.y * n0.y));

    float snowDriftCrest = sBroad.a * 0.58 * sBroadW + sMeso.a * 0.42 * sMesoW;
    float snowDriftGully = (1.0 - smoothstep(0.16, 0.58, sBroad.b)) * 0.60 * sBroadW
                         + (1.0 - smoothstep(0.18, 0.56, sMeso.b)) * 0.40 * sMesoW;
    // Mean-preserving crest/gully albedo contrast (neutral-cool troughs, bright wind-packed crests; never shifts mean shade bluer!)
    snowAlb *= 0.975 + 0.095 * snowDriftCrest + (sFine.b - 0.5) * 0.036 * sFineW;
    snowAlb = mix(snowAlb, snowAlb * vec3(0.79, 0.82, 0.88), clamp(snowDriftGully * 0.68, 0.0, 0.52));
  }
  vec3 rockN = normalize(vec3(n0.x + rockDN.x, max(0.05, n0.y + rockDN.y * 0.78), n0.z + rockDN.z));

  vec3 alb = mix(snowAlb, rockCol, rockMask);
  vec3 N = normalize(mix(snowN, rockN, rockMask));

  // ---- High-Contrast Alpine Lighting for Low Winter Sun ----
  vec3 rawKey = atmoKeyLight(wp) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(wp);
  float ndl = max(dot(N, uKeyDir), 0.0);
  // Crisp directional relief on near wind-carved snow ridges & gullies while holding bright winter snow (.81-.88)!
  float snowLit = mix(pow(ndl, 0.80) * 1.18, pow(ndl, 0.96) * 1.29, clamp(sBroadW * 0.45 + sMesoW * 0.45, 0.0, 0.85));
  float litDiff = mix(ndl, snowLit, 1.0 - rockMask);
  float microSh = mix(1.0, smoothstep(-0.08, 0.22, dot(n0, uKeyDir)), 0.85);
  float sh = sunSh * microSh;

  // Grey-blue alpine shade, measured in the video (shaded snow about 82,102,134 on screen):
  // - Shaded snow keeps the EXACT calibrated mean hue/luma while directional open-sky slope & macro gully curvature
  //   give bold, unmistakable 3D drift/ridge/gully sculpting EVEN AT sh=0 AND through radial speed blur!
  float aoEff = mix(0.46, 1.0, skyAO);
  vec3 ambBase = atmoAmbient(N) * aoEff;
  float snowShadeSculpt = 1.0;
  if (rockMask < 0.98 && sh < 0.96) {
    vec3 shadeSkyDir = vec3(-uKeyDir.z * 0.59 + uKeyDir.x * 0.29, 0.77, uKeyDir.x * 0.59 + uKeyDir.z * 0.29);
    float snowShadeSlope = dot(snowN, shadeSkyDir) - 0.77;
    snowShadeSculpt = clamp(1.0 + snowShadeSlope * mix(1.18, 0.25, sh), 0.72, 1.32)
                    * clamp(1.0 + (cav - 0.50) * mix(1.22, 0.32, sh), 0.78, 1.26);
  }
  vec3 ambSnow = ambBase * vec3(0.53, 0.52, 0.66) * snowShadeSculpt;
  vec3 ambRock = ambBase * vec3(0.62, 0.69, 0.88);
  vec3 ambSky = mix(ambSnow, ambRock, rockMask);
  // Upward cool sky+snow bounce off the valley floor illuminates shaded steep rock faces cleanly
  float bounceScale = mix(0.022 + 0.036 * (1.0 - skyAO), (0.042 + 0.068 * (1.0 - skyAO)) * (1.0 + 0.45 * (1.0 - sh)), rockMask);
  vec3 bounce = rawKey * vec3(0.51, 0.51, 0.66) * bounceScale * mix(snowShadeSculpt, 1.0, rockMask);
  // Subtle blue skylight fill on steep shaded rock facets so valley walls stay crisp & sculptural (zero black crush)
  vec3 rockShadeFill = vec3(0.011, 0.014, 0.021) * rockMask * (1.0 - sh * 0.80) * aoEff;

  col = alb * (key * (litDiff * sh) + ambSky + bounce) + rockShadeFill;

  // ---- Snow Specular Sheen + Crisp Ice Crystal Sparkle at 10 m ----
  float snowW = 1.0 - rockMask;
  if (snowW > 0.05) {
    vec3 H = normalize(V + uKeyDir);
    float spec = pow(max(dot(N, H), 0.0), 32.0) * 0.14 * sh;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0) * 0.05 * (0.35 + 0.65 * sh);
    col += (key * spec + ambSky * fres) * snowW;

    if (px < 0.95 && sh > 0.25 && ndl > 0.12) {
      vec2 spCell = p * 5.8;
      vec2 h2 = h22(floor(spCell) + floor(V.xz * 26.0));
      float glint = step(0.982, h2.x) * smoothstep(0.42, 0.08, length(fract(spCell) - 0.5));
      col += key * snowW * sh * glint * 3.1 * (1.0 - smoothstep(0.20, 0.95, px));
    }
  }

  if (rockMask > 0.1) {
    vec3 H = normalize(V + uKeyDir);
    col += key * pow(max(dot(N, H), 0.0), 18.0) * 0.045 * sh * rockMask;
  }

  // ---- Layered Alpine Atmospheric Haze (sharp <700 m, cool #8DABC9 at 2-4 km, pale mist past 5 km) ----
  col = atmoApply(col, wp);
  if (dist > 700.0) {
    float hazeD = dist - 700.0;
    float midHaze = (1.0 - exp(-hazeD * 0.00014)) * 0.48;
    float farHaze = smoothstep(3200.0, 14000.0, dist) * 0.34;
    vec3 horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
    vec3 mistCol = mix(horCol, vec3(dot(horCol, vec3(0.3, 0.55, 0.15))) * vec3(0.97, 1.00, 1.06), farHaze);
    col = mix(col, mistCol, clamp(midHaze + farHaze * 0.45, 0.0, 0.82));
  }

  col = min(col, vec3(40.0));
  heat = mix(0.34, 0.52, rockMask) + 0.04 * ndl * sh;
}
`;

const TERRAIN_FRAG = PRECISION + 'in vec3 vW;\n' + OUT + COMMON + ATMO_GLSL + ALPINE_SHADE_GLSL + `
void main() {
  vec2 uv = (vW.xz + 6144.0) / 12288.0;
  if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    if (texture(uRunHole, uv).r > 0.5) discard;
  }
  vec3 rel = vW - uCamPos;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-4);
  vec3 gX = dFdx(vW), gY = dFdy(vW);
  float px = max(length(gX.xz), length(gY.xz));

  // Clamp normal/light mip LOD by distance so oblique steep cliff walls NEVER blur to low-res mips!
  float nLod = clamp(log2(max(dist * 0.0020, 1.0)), 0.0, 3.0);
  vec4 Nt = textureLod(uRunN, uv, nLod);
  vec3 n0 = normalize(Nt.xyz * 2.0 - 1.0);
  vec4 Lt = textureLod(uRunL, uv, clamp(log2(max(dist * 0.0022, 1.0)), 0.0, 3.0));
  float isCorr = textureLod(uRunCourse, uv, 0.0).r;

  vec3 col; float heat;
  shadeAlpine(vW, n0, Nt.a, Lt.r, Lt.g, Lt.b, dist, V, gX, gY, px, isCorr, col, heat);

  oColor = vec4(col, 1.0);
  oData = vec4(heatApply(heat, rel), dist * 0.001, 0.0, 1.0);
}
`;

// ---- Far Mountain Ring Shader (6 km to 58 km) ----
const FAR_VERT = 'precision highp float;\n' + `
in vec3 aCol; // x = cavity, y = sunShadowApprox, z = skyAO
out vec3 vW;
out vec3 vN;
out vec3 vInfo;
uniform vec3 uCamPos;
void main() {
  vW = position;
  vN = normal;
  vInfo = aCol;
  vec3 rel = position - uCamPos;
  float d = max(0.0, length(rel.xz) - 35000.0);
  rel.y -= d * d / 12742000.0;
  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const FAR_FRAG = PRECISION + 'in vec3 vW; in vec3 vN; in vec3 vInfo;\n' + OUT + COMMON + ATMO_GLSL + ALPINE_SHADE_GLSL + `
void main() {
  vec3 rel = vW - uCamPos;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-4);
  vec3 gX = dFdx(vW), gY = dFdy(vW);
  float px = max(length(gX.xz), length(gY.xz));
  vec3 n0 = normalize(vN);

  vec3 col; float heat;
  shadeAlpine(vW, n0, vInfo.x, vInfo.y, vInfo.z, 0.5, dist, V, gX, gY, px, 0.0, col, heat);

  float r = length(vW.xz);
  float horBlend = smoothstep(44000.0, 57500.0, r);
  vec3 sky = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.003), -V.z)));
  col = mix(col, sky, horBlend);

  oColor = vec4(col, 1.0);
  oData = vec4(heatApply(heat, rel), mix(dist * 0.001, 1000.0, horBlend * 0.5), 0.0, 1.0);
}
`;

// ---- 3D Snow-Capped Cool-Granite Boulder Shader ----
const BOULDER_VERT = 'precision highp float;precision highp sampler2D;\n' + `
in vec4 aInst;  // x, y, z, radius
in vec2 aInst2; // heightScale, yaw
uniform vec3 uCamPos;
out vec3 vW;
out vec3 vN;
out vec3 vObj;
void main() {
  float c = cos(aInst2.y), s = sin(aInst2.y);
  vec3 p = vec3(position.x * aInst.w, position.y * aInst2.x, position.z * aInst.w);
  vec3 rw = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  vec3 n = vec3(normal.x / aInst.w, normal.y / aInst2.x, normal.z / aInst.w);
  vN = normalize(vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c));
  vW = aInst.xyz + rw;
  vObj = position;
  vec3 rel = vW - uCamPos;
  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const BOULDER_FRAG = PRECISION + 'precision highp sampler2DArray; in vec3 vW; in vec3 vN; in vec3 vObj;\n' + OUT + COMMON + ATMO_GLSL + `
uniform sampler2D uRunL, uRunRock;
uniform sampler2DArray uTD;
uniform vec3 uCamPos;
uniform float uHasTD;
void main() {
  vec3 rel = vW - uCamPos;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-4);
  vec3 n0 = normalize(vN);
  vec2 uv = clamp((vW.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec4 Lt = textureLod(uRunL, uv, 0.0);

  // Crisp tilted horizontally-layered alpine granite slabs (matches mountain rock, never pitch-black pebbles!)
  float wx = smoothstep(0.3, 0.7, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
  vec2 uvFace = mix(vW.xy, vW.zy, wx);
  vec4 rTex = texture(uRunRock, uvFace / vec2(22.0, 15.0));
  float bedCoord = dot(vObj, vec3(0.34, 1.0, -0.16));
  float strata = sin(bedCoord * 12.0 + rTex.b * 2.2) * 0.5 + 0.5;
  float seam = smoothstep(0.16, 0.03, abs(fract(bedCoord * 2.0) - 0.5));
  vec3 rockAlb = mix(vec3(0.062, 0.064, 0.072), vec3(0.186, 0.174, 0.163), smoothstep(0.14, 0.86, rTex.a * 0.62 + strata * 0.38));
  rockAlb *= (0.80 + 0.34 * rTex.b) * (1.0 - seam * 0.34);

  // Crisp snow draping only the flattest upper boulder tops so single dark rocks stand out boldly on shaded snow!
  float snowNoise = (rTex.b - 0.5) * 0.22 + (rTex.a - 0.5) * 0.14;
  float snowCap = smoothstep(0.80, 0.88, n0.y + snowNoise);
  vec3 snowAlb = vec3(0.86, 0.89, 0.93);

  float baseAO = mix(0.66, 1.0, smoothstep(-0.35, 0.28, vObj.y));

  vec3 N = normalize(n0 + vec3(rTex.x - 0.5, (rTex.y - 0.5) * 0.65, rTex.y - 0.5) * (1.0 - snowCap * 0.85) * 0.72);
  vec3 alb = mix(rockAlb, snowAlb, snowCap);
  vec3 rawKey = atmoKeyLight(vW) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(vW);
  float ndl = max(dot(N, uKeyDir), 0.0);
  float litDiff = mix(ndl, pow(ndl, 0.80) * 1.18, snowCap);
  float sh = Lt.r * smoothstep(-0.06, 0.18, dot(n0, uKeyDir));
  vec3 ambBase = atmoAmbient(N) * Lt.g * baseAO;
  vec3 amb = ambBase * mix(vec3(0.58, 0.65, 0.84), vec3(0.53, 0.52, 0.66), snowCap);
  vec3 bounce = rawKey * vec3(0.51, 0.51, 0.66) * mix(0.046, 0.026, snowCap);
  vec3 shadeFill = vec3(0.008, 0.011, 0.018) * (1.0 - snowCap) * (1.0 - sh * 0.80) * baseAO;

  vec3 col = alb * (key * (litDiff * sh) + amb + bounce) + shadeFill;
  col = atmoApply(col, vW);
  if (dist > 700.0) {
    float midHaze = (1.0 - exp(-(dist - 700.0) * 0.00014)) * 0.48;
    vec3 horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
    col = mix(col, horCol, midHaze);
  }

  oColor = vec4(min(col, vec3(40.0)), 1.0);
  oData = vec4(heatApply(mix(0.50, 0.34, snowCap), rel), dist * 0.001, 0.0, 1.0);
}
`;

// ---- Faceted Alpine Landmark & Tunnel Portal Rock Shader ----
const LANDMARK_VERT = 'precision highp float;\n' + `
in vec4 aRock; // x = relY (0..1), y = ledgeHint (0..1), z = facetShade, w = baseAO
uniform vec3 uCamPos;
out vec3 vW;
out vec3 vN;
out vec4 vRock;
void main() {
  vW = position;
  vN = normal;
  vRock = aRock;
  vec3 rel = position - uCamPos;
  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const LANDMARK_FRAG = PRECISION + 'precision highp sampler2DArray; in vec3 vW; in vec3 vN; in vec4 vRock;\n' + OUT + COMMON + ATMO_GLSL + `
uniform sampler2D uRunL, uRunRock;
uniform sampler2DArray uTD;
uniform vec3 uCamPos;
uniform float uHasTD;
void main() {
  vec3 rel = vW - uCamPos;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-4);
  vec3 n0 = normalize(vN);
  vec2 uv = clamp((vW.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec4 Lt = textureLod(uRunL, uv, 0.0);

  // Crisp multi-scale triplanar stratified alpine granite/slate via dedicated 1024^2 uRunRock (8x aniso!)
  float wx = smoothstep(0.28, 0.72, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
  float topW = smoothstep(0.76, 0.90, n0.y);
  vec2 uvFace = mix(vW.xy, vW.zy, wx);
  vec2 uvTop = vW.xz;

  vec4 rBlock = texture(uRunRock, uvFace / vec2(118.0, 84.0));
  if (topW > 0.12) rBlock = mix(rBlock, texture(uRunRock, uvTop / 86.0 + 0.19), topW);
  float nearW  = 1.0 - smoothstep(220.0, 700.0, dist);
  float microW = 1.0 - smoothstep(85.0, 230.0, dist);
  vec4 rNear  = nearW  > 0.01 ? texture(uRunRock, uvFace / vec2(33.0, 24.0) + 0.27) : vec4(0.5);
  vec4 rMicro = microW > 0.01 ? texture(uRunRock, uvFace / vec2(10.8, 7.9) + 0.61) : vec4(0.5);
  vec4 rDrift = uHasTD > 0.5 ? texture(uTD, vec3(uvTop / 76.0 + 0.14, 0.0)) : vec4(0.5);

  bool isCliff = vRock.w < 0.0;
  float vAO = abs(vRock.w);

  // Aperiodic slanted strata & vertical fractures (ZERO regular horizontal sine stripes on cliffs!)
  float facetTone = smoothstep(0.14, 0.86, rBlock.a * 0.62 + rBlock.b * 0.38);

  vec3 rockDark = isCliff ? vec3(0.046, 0.046, 0.054) : vec3(0.088, 0.092, 0.108);
  vec3 rockMid  = isCliff ? vec3(0.146, 0.138, 0.132) : vec3(0.168, 0.162, 0.162);
  vec3 rockWarm = isCliff ? vec3(0.258, 0.238, 0.214) : vec3(0.240, 0.224, 0.208);
  vec3 rockAlb = mix(rockDark, rockMid, smoothstep(0.14, 0.86, facetTone * 0.60 + rBlock.b * 0.40));
  rockAlb = mix(rockAlb, rockWarm, smoothstep(0.42, 0.84, facetTone) * (isCliff ? 0.56 : 0.44));
  rockAlb *= vRock.z * mix(isCliff ? 0.66 : 0.82, isCliff ? 1.24 : 1.16, rBlock.a);
  rockAlb *= mix(1.0, (isCliff ? 0.56 : 0.74) + (isCliff ? 0.74 : 0.50) * smoothstep(0.14, 0.86, rNear.a * 0.62 + rNear.b * 0.38), nearW);
  rockAlb *= mix(1.0, (isCliff ? 0.66 : 0.80) + (isCliff ? 0.52 : 0.34) * smoothstep(0.16, 0.84, rMicro.a * 0.55 + rMicro.b * 0.45), microW);

  // Crisp multi-scale triplanar rock normals preserving flat geometric facets while adding close fracture relief
  vec2 dR = (rBlock.xy - 0.5) * (isCliff ? 1.28 : 0.85) + (rNear.xy - 0.5) * (isCliff ? 1.85 : 1.38) * nearW + (rMicro.xy - 0.5) * 1.15 * microW;
  vec3 dn = mix(mix(vec3(dR.x, dR.y * 0.78, 0.0), vec3(0.0, dR.y * 0.78, dR.x), wx), vec3(dR.x * 0.45, 0.0, dR.y * 0.45), topW);
  vec3 rockN = normalize(n0 + dn);

  // SHARP irregular snow driven by explicit ledge/snow-drape control (vRock.y in [-1..+1]):
  // vRock.y < 0 suppresses snow (e.g. bare fractured rock crests so boulders & cliffs NEVER get a round snow cap!);
  // vRock.y > 0 traps crisp snow on stepped spire shoulders, tilted bedding shelves & leeward snow-draped flanks!
  float snowBreak = (rDrift.r - 0.5) * 0.28 + (rNear.b - 0.5) * 0.22 * nearW + (rBlock.b - 0.5) * 0.16;
  float edgeW = mix(0.015, 0.046, smoothstep(220.0, 1400.0, dist));
  float allowCap = smoothstep(-0.35, 0.15, vRock.y); // negative vRock.y cleanly strips snow off bare sharp granite crowns!
  float ledgeScore = n0.y * 0.48 * allowCap + rockN.y * 0.12 * allowCap + max(0.0, vRock.y) * 0.72 + snowBreak;
  float ledgeMask = smoothstep(0.64 - edgeW, 0.64 + edgeW, ledgeScore) * smoothstep(-0.08, 0.24, n0.y + max(0.0, vRock.y) * 0.55) * allowCap;
  // Crisp irregular snow apron hugging rock feet where they meet the snow floor (disabled on sheer dark cliff walls)
  float baseDrift = isCliff ? 0.0 : (smoothstep(0.76, 0.56, vAO) * smoothstep(0.22, 0.02, vRock.x) * smoothstep(-0.22, 0.22, n0.y + snowBreak * 0.65));
  float snowMask = clamp(max(ledgeMask, baseDrift * 0.96), 0.0, 1.0);
  vec3 snowAlb = vec3(0.86, 0.89, 0.93) * (0.96 + 0.06 * (rDrift.b - 0.5));

  vec3 N = normalize(mix(rockN, n0, snowMask * 0.78));
  vec3 alb = mix(rockAlb, snowAlb, snowMask);
  vec3 rawKey = atmoKeyLight(vW) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(vW);
  float ndl = max(dot(N, uKeyDir), 0.0);
  float litDiff = mix(ndl, pow(ndl, 0.80) * 1.18, snowMask);
  // Preserve real mountain shadow Lt.r on tall cliffs; upper sun-facing ledges catch weathered alpine sun while lower tiers & undercuts stay dark broken rock in shade!
  float groundSh = isCliff
    ? mix(Lt.r, 1.0, smoothstep(0.50, 0.88, vRock.x))
    : mix(Lt.r, 1.0, smoothstep(0.04, 0.28, vRock.x));
  float wrapK = isCliff ? smoothstep(0.02, 0.34, dot(n0, uKeyDir)) : smoothstep(-0.16, 0.14, dot(n0, uKeyDir));
  float cliffSelfSh = isCliff ? smoothstep(-0.16, 0.24, n0.y + 0.08) * smoothstep(0.32, 0.80, vAO) : 1.0;
  float sh = groundSh * wrapK * cliffSelfSh;
  float cliffSkyGrad = isCliff ? mix(0.62, 1.36, clamp(N.y * 0.55 + 0.48 + dot(N.xz, vec2(0.50, -0.30)) * 0.32, 0.0, 1.0)) : 1.0;
  vec3 ambBase = atmoAmbient(N) * mix(mix(0.48, 1.0, Lt.g), 1.0, vRock.x * (isCliff ? 0.30 : 0.42)) * vAO * cliffSkyGrad;
  vec3 rockAmbTint = isCliff ? vec3(0.60, 0.66, 0.84) : vec3(0.65, 0.73, 0.95);
  vec3 amb = ambBase * mix(rockAmbTint, vec3(0.53, 0.52, 0.66), snowMask);
  vec3 bounce = rawKey * vec3(0.53, 0.54, 0.70) * mix(isCliff ? 0.046 : 0.056, 0.028, snowMask) * (isCliff ? vAO : 1.0);
  vec3 rockShadeFill = (isCliff ? vec3(0.006, 0.009, 0.015) : vec3(0.010, 0.014, 0.023)) * (1.0 - snowMask) * (1.0 - sh * 0.80) * vAO;

  vec3 col = alb * (key * (litDiff * sh) + amb + bounce) + rockShadeFill;
  if (snowMask > 0.08) {
    vec3 H = normalize(V + uKeyDir);
    col += key * pow(max(dot(N, H), 0.0), 28.0) * 0.11 * sh * snowMask;
  }

  col = atmoApply(col, vW);
  if (dist > 700.0) {
    float hazeD = dist - 700.0;
    float midHaze = (1.0 - exp(-hazeD * 0.00014)) * 0.48;
    float farHaze = smoothstep(3200.0, 14000.0, dist) * 0.34;
    vec3 horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
    vec3 mistCol = mix(horCol, vec3(dot(horCol, vec3(0.3, 0.55, 0.15))) * vec3(0.97, 1.00, 1.06), farHaze);
    col = mix(col, mistCol, clamp(midHaze + farHaze * 0.45, 0.0, 0.82));
  }

  oColor = vec4(min(col, vec3(40.0)), 1.0);
  oData = vec4(heatApply(mix(0.52, 0.34, snowMask), rel), dist * 0.001, 0.0, 1.0);
}
`;

// ---- Build Seamless Far Ring of Towering Jagged Alpine Ranges (6.1 km -> 58 km) ----
function buildFarRing(heights, sunDir) {
  const SEGS = 320, RINGS = 60;
  const pos = new Float32Array((RINGS + 1) * (SEGS + 1) * 3);
  const nrm = new Float32Array((RINGS + 1) * (SEGS + 1) * 3);
  const info = new Float32Array((RINGS + 1) * (SEGS + 1) * 3);
  const idx = [];

  const innerHalf = heights.SIZE * 0.5 - 24;
  const outerRad = 58000;

  const hash = (x, z) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const vn = (x, z) => {
    const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
    return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
  };
  const ridge = (x, z) => {
    let s = 0, a = 0.56, w = 1.0;
    for (let i = 0; i < 4; i++) {
      let n = 1.0 - Math.abs(vn(x, z) * 2 - 1);
      n = n * n * w;
      w = Math.min(1, Math.max(0.18, n * 1.65));
      s += n * a;
      const nx = x * 1.75 - z * 1.05, nz = x * 1.05 + z * 1.75;
      x = nx + 17.3; z = nz - 11.7; a *= 0.48;
    }
    return s;
  };

  // Discrete towering pyramidal alpine horn peaks distributed around the 360-deg far horizon (10..26 km),
  // giving several bold, distinct, sharp peaks on every skyline — especially across the northern finish range!
  const farPeaks = [];
  let pSeed = 918273;
  const prnd = () => (pSeed = (pSeed * 16807) % 2147483647) / 2147483647;
  const nHorns = 44;
  for (let i = 0; i < nHorns; i++) {
    const ang = (i / nHorns) * Math.PI * 2 + (prnd() - 0.5) * 0.11;
    // Keep the close eastern sun-disc ray (ang ~ -0.17 rad = ENE) slightly further back so sun stays clear
    const sunDot = Math.cos(ang) * sunDir.x + Math.sin(ang) * sunDir.z;
    const tier = i & 1;
    const distR = tier === 0
      ? (10200 + prnd() * 5200 + (sunDot > 0.7 ? 3200 : 0))
      : (16800 + prnd() * 9500);
    const rad = (tier === 0 ? 2300 : 3400) + prnd() * 1900;
    // Dramatic sharp Alps heights (2100..3600 m) -> subtends 7..11 deg elevation on the finish skyline!
    const hPeak = (tier === 0 ? 1950 : 2550) + prnd() * (tier === 0 ? 950 : 1250);
    const rAng = ang + Math.PI * 0.5 + (prnd() - 0.5) * 0.9;
    farPeaks.push({
      x: Math.cos(ang) * distR,
      z: Math.sin(ang) * distR,
      r: rad,
      h: sunDot > 0.78 ? Math.min(hPeak, 2350) : hPeak,
      ax: Math.cos(rAng), az: Math.sin(rAng),
      stretch: 1.35 + prnd() * 0.85,
      ph: prnd() * 10.0,
    });
  }
  // Ensure 6 distinct sharp signature alpine horns directly across the northern finish horizon (z = -9..-20 km, x = -2.5..+10.5 km)
  const northHorns = [
    { x: -1600, z: -11800, r: 2600, h: 2550, ax: 0.92, az:  0.38, stretch: 1.45, ph: 1.1 },
    { x:  1400, z: -10800, r: 2400, h: 2420, ax: 0.85, az: -0.52, stretch: 1.40, ph: 2.7 },
    { x:  3800, z: -11600, r: 2550, h: 2680, ax: 0.95, az:  0.30, stretch: 1.50, ph: 4.3 },
    { x:  6400, z: -12400, r: 2700, h: 2780, ax: 0.80, az: -0.60, stretch: 1.55, ph: 5.9 },
    { x:  9200, z: -11500, r: 2600, h: 2480, ax: 0.74, az:  0.67, stretch: 1.45, ph: 7.4 },
    { x:  4900, z: -18200, r: 3900, h: 3550, ax: 0.96, az: -0.28, stretch: 1.60, ph: 9.2 },
    { x:   400, z: -17600, r: 3700, h: 3320, ax: 0.88, az:  0.47, stretch: 1.55, ph: 3.5 },
  ];
  for (const nh of northHorns) farPeaks.push(nh);

  const farH = (x, z, ringT) => {
    const hEdge = heights.heightAt(x, z);
    if (ringT <= 0.001) return hEdge - 1.5;
    const r = Math.hypot(x, z);
    const blend = Math.min(1, ringT * 5.2);
    const smoothB = blend * blend * (3 - 2 * blend);
    const rangeWave = 0.52 + 0.48 * Math.sin(r * 0.00052 + vn(x * 0.00012, z * 0.00012) * 4.4);
    const peaks = ridge(x * 0.00018 + 2.1, z * 0.00018 - 3.7);
    const teeth = ridge(x * 0.00052 - 5.4, z * 0.00052 + 1.9);
    const taper = 1.0 - Math.pow(Math.max(0, (r - 34000) / 24000), 1.6);
    const base = heights.minH;
    let farElev = base + (Math.pow(peaks, 1.32) * 2050 + teeth * 760) * rangeWave * Math.max(0.04, taper);

    // Sharp faceted pyramidal horns rising cleanly into distinct serrated peaks with deep V-cols!
    for (let k = 0; k < farPeaks.length; k++) {
      const pk = farPeaks[k];
      const dx = x - pk.x, dz = z - pk.z;
      const maxR = pk.r * pk.stretch;
      if (dx > maxR || dx < -maxR || dz > maxR || dz < -maxR) continue;
      const u = Math.abs(dx * pk.ax + dz * pk.az) / pk.stretch;
      const v = Math.abs(-dx * pk.az + dz * pk.ax);
      const d = (Math.hypot(u, v) * 0.38 + Math.max(u * 0.78 + v * 0.62, v * 1.08 + u * 0.30) * 0.62) / pk.r;
      if (d >= 1.0) continue;
      const t = 1.0 - d;
      const spine = 0.78 + 0.30 * (1.0 - Math.abs(vn(x * 0.00085 + pk.ph, z * 0.00085 - pk.ph) * 2 - 1));
      const hHorn = base + pk.h * t * (0.68 + 0.32 * t) * spine;
      if (hHorn > farElev) farElev = hHorn;
    }

    return hEdge * (1 - smoothB) + farElev * smoothB;
  };

  const ringCoords = (ri, si) => {
    const t = ri / RINGS;
    const a = (si / SEGS) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const m = Math.max(Math.abs(ca), Math.abs(sa));
    const sx = (ca / m) * innerHalf, sz = (sa / m) * innerHalf;
    const rExp = innerHalf + (outerRad - innerHalf) * Math.pow(t, 1.85);
    const cx = ca * rExp, cz = sa * rExp;
    const sqToCirc = Math.min(1, t * 2.8);
    const st = sqToCirc * sqToCirc * (3 - 2 * sqToCirc);
    return [sx * (1 - st) + cx * st, sz * (1 - st) + cz * st, t];
  };

  for (let ri = 0; ri <= RINGS; ri++) {
    for (let si = 0; si <= SEGS; si++) {
      const [x, z, t] = ringCoords(ri, si);
      const y = farH(x, z, t);
      const k = (ri * (SEGS + 1) + si) * 3;
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;

      const eps = 65 + t * 240;
      const hL = farH(x - eps, z, t), hR = farH(x + eps, z, t);
      const hD = farH(x, z - eps, t), hU = farH(x, z + eps, t);
      let nx = hL - hR, ny = 2 * eps, nz = hD - hU;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      nrm[k] = nx; nrm[k + 1] = ny; nrm[k + 2] = nz;

      const avg = (hL + hR + hD + hU) * 0.25;
      const cav = Math.max(0, Math.min(1, 0.5 + (y - avg) / (eps * 0.35)));
      let sh = 1.0;
      const sdLen = Math.hypot(sunDir.x, sunDir.z) || 1;
      const dx = sunDir.x / sdLen, dz = sunDir.z / sdLen, tanE = sunDir.y / sdLen;
      for (let st = 1; st <= 3; st++) {
        const d = st * 650;
        const hs = farH(x + dx * d, z + dz * d, Math.min(1, t + 0.03));
        const diff = hs - (y + d * tanE);
        sh = Math.min(sh, Math.max(0, Math.min(1, 1 - diff / (d * 0.08))));
      }
      const skyAO = Math.max(0.48, Math.min(1.0, 0.58 + (y - heights.minH) / 1800));
      info[k] = cav; info[k + 1] = sh; info[k + 2] = skyAO;
    }
  }

  for (let ri = 0; ri < RINGS; ri++) {
    for (let si = 0; si < SEGS; si++) {
      const a = ri * (SEGS + 1) + si, b = a + 1, c = a + SEGS + 1, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(info, 3));
  g.setIndex(idx);
  return g;
}

function buildBoulderGeo() {
  // Elongated, steeply-tilted, horizontally-layered alpine granite rib outcrop (hard broken edges, ZERO smooth dome!)
  const pos = [];
  const nrm = [];
  const tilt = 0.48; // ~27.5 deg geological dip
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const toTilt = (x, y, z) => [x * ct - y * st, x * st + y * ct, z];

  function pushQuad(a, b, c, d) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); nrm.push(nx, ny, nz); }
  }
  function pushTri(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); nrm.push(nx, ny, nz); }
  }

  // 3 stepped elongated rock rib slabs rising to a sharp asymmetric granite crest ridge
  const slabs = [
    { y0: -0.78, y1: -0.02, sx: 1.05, sz: 1.62, ox: -0.04, oz:  0.04, rot: 0.12, n: 6, rise: 0.24 },
    { y0: -0.08, y1:  0.48, sx: 0.84, sz: 1.34, ox:  0.08, oz: -0.06, rot: 0.34, n: 6, rise: 0.30 },
    { y0:  0.40, y1:  0.86, sx: 0.56, sz: 0.94, ox: -0.06, oz:  0.05, rot: 0.62, n: 5, rise: 0.34 },
  ];
  for (let si = 0; si < slabs.length; si++) {
    const s = slabs[si];
    const bot = [], top = [];
    for (let i = 0; i < s.n; i++) {
      const a = (i / s.n) * Math.PI * 2 + s.rot + ((i & 1) ? 0.16 : -0.11);
      const rVar = 0.84 + 0.30 * (((i * 37 + si * 19) % 11) / 10);
      const xb = s.ox + Math.cos(a) * s.sx * rVar;
      const zb = s.oz + Math.sin(a) * s.sz * rVar;
      const topScale = 0.84 + 0.16 * (((i * 23 + si * 13) % 7) / 6);
      const xt = s.ox + Math.cos(a + 0.04) * s.sx * rVar * topScale;
      const zt = s.oz + Math.sin(a + 0.04) * s.sz * rVar * topScale;
      const yBevel = (Math.cos(a - s.rot) * 0.14) + ((i & 1) ? 0.05 : -0.04);
      bot.push(toTilt(xb, s.y0, zb));
      top.push(toTilt(xt, s.y1 + yBevel, zt));
    }
    const topC = toTilt(s.ox + 0.16 * (si - 1), s.y1 + s.rise, s.oz - 0.10);
    const botC = toTilt(s.ox, s.y0, s.oz);
    for (let i = 0; i < s.n; i++) {
      const ni = (i + 1) % s.n;
      pushQuad(bot[i], top[i], top[ni], bot[ni]);
      pushTri(top[i], topC, top[ni]);
      pushTri(bot[ni], botC, bot[i]);
    }
  }

  const inst = new THREE.InstancedBufferGeometry();
  inst.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  inst.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return inst;
}

// ---- Exact Solid SDFs (matching collide.js) & Landmark Rock Geometry Builder ----
function lmConeSdf(px, py, pz, r, h, x, y, z) {
  const dx = x - px, dz = z - pz, q = Math.hypot(dx, dz), v = y - py, L = Math.hypot(r, h);
  const ux = q > 1e-6 ? dx / q : 1, uz = q > 1e-6 ? dz / q : 0;
  const up = ((q - r) * -r + v * h) / (L * L);
  if (up >= 1) {
    const e = v - h, d = Math.hypot(q, e) || 1e-6;
    return { d: d - 1.5, nx: dx / d, ny: e / d, nz: dz / d };
  }
  return { d: (q * h + v * r - r * h) / L - 1.5, nx: ux * h / L, ny: r / L, nz: uz * h / L };
}

function clampToConeSdf(px, py, pz, r, h, minM, maxM, pt) {
  if (pt[1] < py - 0.5) return pt;
  let vx = pt[0], vy = pt[1], vz = pt[2];
  for (let it = 0; it < 3; it++) {
    const s = lmConeSdf(px, py, pz, r, h, vx, vy, vz);
    if (s.d < minM) {
      const push = minM - s.d;
      vx += s.nx * push; vy += s.ny * push; vz += s.nz * push;
    } else if (s.d > maxM) {
      const pull = s.d - maxM;
      vx -= s.nx * pull; vy -= s.ny * pull; vz -= s.nz * pull;
    } else break;
  }
  pt[0] = vx; pt[1] = vy; pt[2] = vz;
  return pt;
}

function clampToSphereSdf(cx, cy, cz, r, minY, minM, maxM, pt) {
  if (pt[1] < minY - 0.5) return pt;
  const dx = pt[0] - cx, dy = pt[1] - cy, dz = pt[2] - cz;
  const d = Math.hypot(dx, dy, dz) || 1e-6;
  const lo = r + minM, hi = r + maxM;
  if (d < lo) {
    const k = lo / d;
    pt[0] = cx + dx * k; pt[1] = cy + dy * k; pt[2] = cz + dz * k;
  } else if (d > hi) {
    const k = hi / d;
    pt[0] = cx + dx * k; pt[1] = cy + dy * k; pt[2] = cz + dz * k;
  }
  return pt;
}

export function buildLandmarkRocks(course, heights) {
  const landmarks = course.landmarks || [];
  const heightAt = heights?.heightAt || ((x, z) => 0);

  const outPos = [];
  const outNrm = [];
  const outRock = []; // relY, ledgeHint, facetShade, baseAO
  const records = [];

  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // Emit an indexed sub-mesh into outPos/outNrm/outRock WITHOUT closing the landmark record (so multi-slab landmarks share 1 record!)
  function appendMesh(verts, indices, baseY, topY, ledgeArr, opts = {}) {
    const flatW = opts.flatW ?? 0.25;
    const aoMul = opts.aoMul ?? 1.0;
    const shadeMul = opts.shadeMul ?? 1.0;
    const nv = verts.length / 3;
    const smoothN = flatW < 0.99 ? new Float32Array(nv * 3) : null;
    if (smoothN) {
      for (let t = 0; t < indices.length; t += 3) {
        const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
        const e1x = verts[b] - verts[a], e1y = verts[b + 1] - verts[a + 1], e1z = verts[b + 2] - verts[a + 2];
        const e2x = verts[c] - verts[a], e2y = verts[c + 1] - verts[a + 1], e2z = verts[c + 2] - verts[a + 2];
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        smoothN[a] += nx; smoothN[a + 1] += ny; smoothN[a + 2] += nz;
        smoothN[b] += nx; smoothN[b + 1] += ny; smoothN[b + 2] += nz;
        smoothN[c] += nx; smoothN[c + 1] += ny; smoothN[c + 2] += nz;
      }
      for (let i = 0; i < nv; i++) {
        const k = i * 3;
        const l = Math.hypot(smoothN[k], smoothN[k + 1], smoothN[k + 2]) || 1;
        smoothN[k] /= l; smoothN[k + 1] /= l; smoothN[k + 2] /= l;
      }
    }

    const spanY = Math.max(1, topY - baseY);
    for (let t = 0; t < indices.length; t += 3) {
      const i0 = indices[t], i1 = indices[t + 1], i2 = indices[t + 2];
      const a = i0 * 3, b = i1 * 3, c = i2 * 3;
      const e1x = verts[b] - verts[a], e1y = verts[b + 1] - verts[a + 1], e1z = verts[b + 2] - verts[a + 2];
      const e2x = verts[c] - verts[a], e2y = verts[c + 1] - verts[a + 1], e2z = verts[c + 2] - verts[a + 2];
      let fnx = e1y * e2z - e1z * e2y, fny = e1z * e2x - e1x * e2z, fnz = e1x * e2y - e1y * e2x;
      const fl = Math.hypot(fnx, fny, fnz);
      if (fl < 1e-6) continue;
      fnx /= fl; fny /= fl; fnz /= fl;

      const triIdx = [i0, i1, i2];
      for (let k = 0; k < 3; k++) {
        const vi = triIdx[k], o = vi * 3;
        const vx = verts[o], vy = verts[o + 1], vz = verts[o + 2];

        let nx = fnx, ny = fny, nz = fnz;
        if (smoothN) {
          nx = fnx * flatW + smoothN[o] * (1 - flatW);
          ny = fny * flatW + smoothN[o + 1] * (1 - flatW);
          nz = fnz * flatW + smoothN[o + 2] * (1 - flatW);
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
        }

        const relY = Math.max(0, Math.min(1, (vy - baseY) / spanY));
        const gh = heightAt(vx, vz);
        const ao = (0.56 + 0.44 * sm(-1.0, 9.0, vy - gh)) * aoMul;
        const lh = ledgeArr ? ledgeArr[vi] : sm(0.45, 0.80, ny);
        const facetShade = (0.88 + 0.24 * (0.5 + 0.5 * Math.sin(vx * 0.065 - vz * 0.052 + vy * 0.04))) * shadeMul;

        outPos.push(vx, vy, vz);
        outNrm.push(nx, ny, nz);
        outRock.push(relY, lh, facetShade, ao);
      }
    }
  }

  // Emit a single flat-faceted triangle directly (for crisp hard-edged broken granite slabs!)
  function appendFlatTri(a, b, c, baseY, topY, lh, shadeMul = 1.0, aoMul = 1.0) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const fl = Math.hypot(nx, ny, nz);
    if (fl < 1e-6) return;
    nx /= fl; ny /= fl; nz /= fl;
    const spanY = Math.max(1, topY - baseY);
    for (const pt of [a, b, c]) {
      const vx = pt[0], vy = pt[1], vz = pt[2];
      const relY = Math.max(0, Math.min(1, (vy - baseY) / spanY));
      const gh = heightAt(vx, vz);
      const ao = (0.58 + 0.42 * sm(-1.0, 9.0, vy - gh)) * aoMul;
      const facetShade = (0.86 + 0.26 * (0.5 + 0.5 * Math.sin(vx * 0.075 - vz * 0.06 + vy * 0.045))) * shadeMul;
      outPos.push(vx, vy, vz);
      outNrm.push(nx, ny, nz);
      outRock.push(relY, lh, facetShade, ao);
    }
  }
  function appendFlatQuad(a, b, c, d, baseY, topY, lh, shadeMul = 1.0, aoMul = 1.0) {
    appendFlatTri(a, b, c, baseY, topY, lh, shadeMul, aoMul);
    appendFlatTri(a, c, d, baseY, topY, lh, shadeMul, aoMul);
  }

  // Emit a closed, hard-edged polygonal granite prism/slab (rings wind CCW from above: cos(th), sin(th))
  function appendPolygonalPrism(botRing, topRing, baseY, topY, opts = {}) {
    const n = botRing.length;
    const sideShade = opts.sideShade ?? 1.0;
    const topLedge = opts.topLedge ?? 0.94;
    const aoMul = opts.aoMul ?? 1.0;
    const topC = [0, 0, 0], botC = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      topC[0] += topRing[i][0]; topC[1] += topRing[i][1]; topC[2] += topRing[i][2];
      botC[0] += botRing[i][0]; botC[1] += botRing[i][1]; botC[2] += botRing[i][2];
    }
    topC[0] /= n; topC[1] /= n + (opts.capRise ? 0 : 0); topC[2] /= n;
    topC[1] += opts.capRise || 0;
    botC[0] /= n; botC[1] /= n; botC[2] /= n;
    if (opts.clampFn) opts.clampFn(topC);

    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      // Side face: (bot[i], top[i], top[ni], bot[ni]) -> outward normal!
      const faceTint = sideShade * (0.86 + 0.24 * (((i * 7 + 3) % 5) / 4));
      appendFlatQuad(botRing[i], topRing[i], topRing[ni], botRing[ni], baseY, topY, 0.0, faceTint, aoMul);
      // Top cap: (top[i], topC, top[ni]) -> upward normal!
      appendFlatTri(topRing[i], topC, topRing[ni], baseY, topY, topLedge, 1.04, aoMul);
      if (!opts.skipBottom) {
        // Bottom cap: (bot[ni], botC, bot[i]) -> downward normal!
        appendFlatTri(botRing[ni], botC, botRing[i], baseY, topY, 0.0, 0.72, aoMul * 0.75);
      }
    }
  }

  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    const type = lm.type;
    if (type !== 'spire' && type !== 'boulder' && type !== 'needle' && type !== 'pinnacle' && type !== 'cliff') continue;

    let seed = ((li + 1) * 2654435761) >>> 0;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

    const p = lm.pos;
    const [w, h] = lm.size || [40, 60, 40];
    const triStart = outPos.length / 9;

    if (lm.solid && lm.solids && lm.solids.length > 0) {
      // SHARED MULTI-SOLID CHISELED ALPINE FANG MESH (reads the EXACT SAME lm.solids array as collide.js!):
      // Every flat-faced convex block & leaning tapered capsule is drawn as crisp angular fractured granite with
      // bold sloping snow-capped roofs (v_mono.png!), staying strictly within [0.05..1.85 m] of the combined solids!
      const topY = p.y + h + 3.0;
      const hash3 = (x, y, z) => {
        const s = Math.sin(x * 0.173 + y * 0.241 - z * 0.197) * 43758.5453;
        return s - Math.floor(s);
      };
      // Helper: exact SDF of one solid for tight outward relief clamping
      const solidDist = (sl, x, y, z) => {
        if (sl.kind === 'block') {
          const pl = sl.planes; let md = -1e9;
          for (let i = 0; i < pl.length; i += 4) {
            const d = pl[i] * x + pl[i + 1] * y + pl[i + 2] * z - pl[i + 3];
            if (d > md) md = d;
          }
          return md;
        }
        if (sl.kind === 'taper') {
          const bax = sl.bx - sl.ax, bay = sl.by - sl.ay, baz = sl.bz - sl.az;
          const l2 = bax * bax + bay * bay + baz * baz, rr = sl.ra - sl.rb, a2 = Math.max(1e-6, l2 - rr * rr);
          const pax = x - sl.ax, pay = y - sl.ay, paz = z - sl.az;
          const py = pax * bax + pay * bay + paz * baz, pz = py - l2;
          const qx = pax * l2 - bax * py, qy = pay * l2 - bay * py, qz = paz * l2 - baz * py;
          const x2 = qx * qx + qy * qy + qz * qz;
          const kk = (rr < 0 ? -1 : 1) * rr * rr * x2;
          if ((pz < 0 ? -1 : 1) * a2 * pz * pz * l2 > kk) return Math.hypot(x - sl.bx, y - sl.by, z - sl.bz) - sl.rb;
          if ((py < 0 ? -1 : 1) * a2 * py * py * l2 < kk) return Math.hypot(pax, pay, paz) - sl.ra;
          return (Math.sqrt(x2 * a2 / l2) + py * rr) / l2 - sl.ra;
        }
        const ex = sl.bx - sl.ax, ey = sl.by - sl.ay, ez = sl.bz - sl.az, l2 = ex * ex + ey * ey + ez * ez;
        let t = l2 > 0 ? ((x - sl.ax) * ex + (y - sl.ay) * ey + (z - sl.az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        return Math.hypot(x - sl.ax - ex * t, y - sl.ay - ey * t, z - sl.az - ez * t) - sl.r;
      };

      for (let si = 0; si < lm.solids.length; si++) {
        const sl = lm.solids[si];
        const pieceTint = 0.86 + 0.24 * rnd();

        if (sl.kind === 'block') {
          // Draw each flat face of the convex polyhedron with multi-tier chiseled granite facets (0.14..1.45 m outward)
          // so large cliff faces break into rugged fractured alpine rock (zero sterile flat low-poly panels!)
          // while strictly covering every solid face and staying well below <= 1.85 m outside!
          for (let fi = 0; fi < sl.faces.length; fi++) {
            const fc = sl.faces[fi];
            const [fnx, fny, fnz] = fc.n;
            if (fny < -0.92) continue; // skip underground bottom cap
            const pts = fc.pts;
            const nPts = pts.length;
            const pad = 0.26;
            const ePts = [];
            let cx = 0, cy = 0, cz = 0;
            for (let k = 0; k < nPts; k++) {
              const pt = [pts[k][0] + fnx * pad, pts[k][1] + fny * pad, pts[k][2] + fnz * pad];
              ePts.push(pt);
              cx += pt[0]; cy += pt[1]; cz += pt[2];
            }
            cx /= nPts; cy /= nPts; cz /= nPts;

            // Natural alpine snow cap on sloped upper roofs & benches (fny > 0.30); bare dark slate on sheer cliffs!
            const isSnowSlope = fny > 0.30;
            const baseLedge = isSnowSlope ? (0.45 + 0.55 * sm(0.30, 0.62, fny)) : -0.75;
            const faceTint = pieceTint * (0.86 + 0.26 * hash3(cx, cy, cz));

            let maxSpan = 0;
            for (let k = 0; k < nPts; k++) {
              const d = Math.hypot(ePts[k][0] - cx, ePts[k][1] - cy, ePts[k][2] - cz);
              if (d > maxSpan) maxSpan = d;
            }
            if (maxSpan > 4.5) {
              // Build outer subdivided ring (subdividing edges > 9 m with crisp rocky outward ridge offset)
              const outerRing = [];
              for (let k = 0; k < nPts; k++) {
                const a = ePts[k], b = ePts[(k + 1) % nPts];
                outerRing.push(a);
                const elen = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
                const nSub = elen > 20.0 ? 3 : elen > 9.5 ? 2 : 1;
                for (let s = 1; s < nSub; s++) {
                  const t = s / nSub;
                  const mx = a[0] + (b[0] - a[0]) * t;
                  const my = a[1] + (b[1] - a[1]) * t;
                  const mz = a[2] + (b[2] - a[2]) * t;
                  const push = 0.18 + 0.55 * hash3(mx * 0.7, my * 0.7, mz * 0.7);
                  outerRing.push([mx + fnx * push, my + fny * push, mz + fnz * push]);
                }
              }
              // Inner chiseled rock ridge ring + offset center crag apex (breaks large planes into angular facets!)
              const innerRing = [];
              const mLen = outerRing.length;
              const centerPush = Math.min(1.12, 0.28 + maxSpan * 0.040) * (0.55 + 0.45 * hash3(cx + 3.1, cy - 1.7, cz + 2.3));
              const center = [cx + fnx * centerPush, cy + fny * centerPush, cz + fnz * centerPush];
              if (maxSpan > 11.0) {
                for (let k = 0; k < mLen; k++) {
                  const q = outerRing[k];
                  const ix = cx + (q[0] - cx) * 0.52, iy = cy + (q[1] - cy) * 0.52, iz = cz + (q[2] - cz) * 0.52;
                  const ipush = 0.22 + 0.85 * hash3(ix * 0.8 + 1.3, iy * 0.8 - 2.1, iz * 0.8 + 0.7);
                  innerRing.push([ix + fnx * ipush, iy + fny * ipush, iz + fnz * ipush]);
                }
                for (let k = 0; k < mLen; k++) {
                  const nk = (k + 1) % mLen;
                  const subTint = faceTint * (0.88 + 0.22 * ((k * 5 + fi) % 3) / 2);
                  appendFlatQuad(outerRing[k], outerRing[nk], innerRing[nk], innerRing[k], p.y, topY, baseLedge, subTint, 1.0);
                  appendFlatTri(innerRing[k], innerRing[nk], center, p.y, topY, baseLedge, subTint * 1.04, 1.0);
                }
              } else {
                for (let k = 0; k < mLen; k++) {
                  const nk = (k + 1) % mLen;
                  const subTint = faceTint * (0.90 + 0.18 * (k & 1));
                  appendFlatTri(outerRing[k], outerRing[nk], center, p.y, topY, baseLedge, subTint, 1.0);
                }
              }
            } else {
              for (let k = 1; k < nPts - 1; k++) {
                appendFlatTri(ePts[0], ePts[k], ePts[k + 1], p.y, topY, baseLedge, faceTint, 1.0);
              }
            }
          }
        } else {
          // Leaning tapered capsule ('taper') or 'capsule': angular chiseled 9-sided rock column + faceted end caps
          // Strictly covers the solid (>= 0.08 m outside) while staying well under <= 1.65 m outside!
          const isTaper = sl.kind === 'taper';
          const ra = isTaper ? sl.ra : sl.r, rb = isTaper ? sl.rb : sl.r;
          const ax = sl.ax, ay = sl.ay, az = sl.az, bx = sl.bx, by = sl.by, bz = sl.bz;
          const dx = bx - ax, dy = by - ay, dz = bz - az;
          const len = Math.hypot(dx, dy, dz) || 1;
          const ux = dx / len, uy = dy / len, uz = dz / len;
          // Orthonormal basis (vx,vy,vz) and (wx,wy,wz) perpendicular to axis u (with v x w = +u)
          let vx, vy, vz;
          if (Math.abs(uy) < 0.9) { vx = -uz; vy = 0; vz = ux; }
          else { vx = 1; vy = 0; vz = 0; }
          const vl = Math.hypot(vx, vy, vz) || 1; vx /= vl; vy /= vl; vz /= vl;
          const wx = uy * vz - uz * vy, wy = uz * vx - ux * vz, wz = ux * vy - uy * vx;

          const maxR = Math.max(ra, rb);
          const nSeg = maxR > 10 ? 10 : 8;
          // Circumscribed polygon radius ensures EVERY edge midpoint stays strictly outside the circular cross-section!
          const sec = 1 / Math.cos(Math.PI / nSeg);
          const rr = ra - rb;
          const sinA = Math.max(-0.92, Math.min(0.92, rr / len));
          const cosA = Math.sqrt(Math.max(0.05, 1 - sinA * sinA));
          const rot0 = rnd() * 6.283;

          // Build 5 rings from bottom cap through shaft to top cap covering both spheres + tapered mantle tightly!
          const rings = [];
          const ringDefs = [
            { c: [ax, ay, az], rad: ra, latOff: -ra * 0.72, rMul: Math.sqrt(1 - 0.72 * 0.72) },
            { c: [ax, ay, az], rad: ra, latOff: ra * sinA,  rMul: cosA },
            { c: [(ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5], rad: (ra + rb) * 0.5, latOff: ((ra + rb) * 0.5) * sinA, rMul: cosA },
            { c: [bx, by, bz], rad: rb, latOff: rb * sinA,  rMul: cosA },
            { c: [bx, by, bz], rad: rb, latOff: rb * 0.78,  rMul: Math.sqrt(1 - 0.78 * 0.78) },
          ];
          for (let ri = 0; ri < ringDefs.length; ri++) {
            const rd = ringDefs[ri];
            const ring = [];
            for (let i = 0; i < nSeg; i++) {
              const ang = (i / nSeg) * Math.PI * 2 + rot0 + (ri & 1 ? 0.08 : -0.06);
              const ca = Math.cos(ang), sa = Math.sin(ang);
              const extra = 0.14 + Math.min(0.45, rd.rad * 0.04) * (0.4 + 0.6 * ((i * 7 + ri * 3) % 5) / 4);
              const rrRing = rd.rad * rd.rMul * sec + extra;
              const along = rd.latOff + (ri === 4 ? 0.25 : ri === 0 ? -0.25 : 0);
              const pt = [
                rd.c[0] + ux * along + (vx * ca + wx * sa) * rrRing,
                rd.c[1] + uy * along + (vy * ca + wy * sa) * rrRing,
                rd.c[2] + uz * along + (vz * ca + wz * sa) * rrRing,
              ];
              // Clamp tightly to [0.06, 1.75] of this solid's exact SDF
              const dNow = solidDist(sl, pt[0], pt[1], pt[2]);
              if (dNow > 1.72) {
                const pull = (dNow - 1.55) / Math.max(rrRing, 1);
                pt[0] -= (vx * ca + wx * sa) * rrRing * pull;
                pt[1] -= (vy * ca + wy * sa) * rrRing * pull;
                pt[2] -= (vz * ca + wz * sa) * rrRing * pull;
              }
              ring.push(pt);
            }
            rings.push(ring);
          }
          const topApex = [bx + ux * (rb + 0.42), by + uy * (rb + 0.42), bz + uz * (rb + 0.42)];
          const botApex = [ax - ux * (ra + 0.30), ay - uy * (ra + 0.30), az - uz * (ra + 0.30)];

          for (let ri = 0; ri < rings.length - 1; ri++) {
            const r0 = rings[ri], r1 = rings[ri + 1];
            for (let i = 0; i < nSeg; i++) {
              const ni = (i + 1) % nSeg;
              const a = r0[i], b = r0[ni], c = r1[ni], d = r1[i];
              // Outward normal check via cross product
              const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
              const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
              const fnx = e1y * e2z - e1z * e2y, fny = e1z * e2x - e1x * e2z, fnz = e1x * e2y - e1y * e2x;
              const fl = Math.hypot(fnx, fny, fnz) || 1;
              const ny = fny / fl;
              const lh = ny > 0.38 ? (0.45 + 0.55 * sm(0.38, 0.72, ny)) : -0.72;
              const fTint = pieceTint * ((i & 1) ? 1.14 : 0.84);
              // (v x w = +u): ring winds CCW looking from +u, so (a, b, c, d) faces OUTWARD!
              appendFlatQuad(a, b, c, d, p.y, topY, lh, fTint, 1.0);
            }
          }
          const topRing = rings[rings.length - 1], botRing = rings[0];
          for (let i = 0; i < nSeg; i++) {
            const ni = (i + 1) % nSeg;
            appendFlatTri(topRing[i], topRing[ni], topApex, p.y, topY, 0.85, pieceTint * 1.05, 1.0);
            appendFlatTri(botRing[ni], botRing[i], botApex, p.y, topY, -0.8, pieceTint * 0.72, 0.75);
          }
        }
      }

    } else if (type === 'spire') {
      // BROKEN GRANITE TOWER (Point 2): 100% flat-faceted asymmetric leaning granite monolith columns
      // with tight angular chords (max 0.36 rad -> ZERO smooth cone core poking through!), deep shadowed vertical cracks,
      // angled East-Southeast sunlit vs shaded granite facets, crisp stepped snowy shoulders & diagonal snow chutes,
      // and an off-center jagged broken fang crown! Every vertex above p.y - 0.5 strictly satisfies 0.12 <= coneSdf <= 1.94.
      const r = w * 0.5;
      const L = Math.hypot(r, h);
      const segU = 36, segV = 12;
      const coreMinM = Math.max(0.18, r * (1 - Math.cos(Math.PI / segU)) + 0.12);
      const maxM = 1.94;
      const topY = p.y + h + 3.4;
      const tipShoulderV = h - 1.5 * r / L;
      const solidR = v0 => v0 > tipShoulderV
        ? Math.sqrt(Math.max(0.02, 1.5 * 1.5 - (v0 - h) * (v0 - h)))
        : r * (1 - v0 / h) + 1.5 * L / h;
      const clampPt = pt => clampToConeSdf(p.x, p.y, p.z, r, h, 0.12, maxM, pt);
      const hdg = lm.heading ?? 0;

      // 1) Minimal recessed fissure core (stays strictly behind the 10-column granite armor — only glimpsed inside deep cracks!)
      const coreVerts = [], coreLedge = [], coreIdx = [];
      const vVals = [-14.0];
      for (let j = 0; j <= segV; j++) vVals.push((j / segV) * (h + 0.85));
      const nRings = vVals.length;
      for (let j = 0; j < nRings; j++) {
        const v0 = vVals[j];
        const rs = solidR(v0);
        for (let i = 0; i < segU; i++) {
          const th = (i / segU) * Math.PI * 2;
          const pt = clampToConeSdf(p.x, p.y, p.z, r, h, coreMinM, coreMinM + 0.04,
            [p.x + Math.cos(th) * (rs + coreMinM), p.y + v0, p.z + Math.sin(th) * (rs + coreMinM)]);
          coreVerts.push(pt[0], pt[1], pt[2]);
          coreLedge.push(-0.6); // bare dark crack interior (no stray white cap!)
        }
      }
      const apexIdx = nRings * segU;
      coreVerts.push(p.x, p.y + h + 1.5 + 0.20, p.z);
      coreLedge.push(-0.8);
      for (let j = 0; j < nRings - 1; j++) {
        for (let i = 0; i < segU; i++) {
          const iN = (i + 1) % segU;
          const a = j * segU + i, b = j * segU + iN, c = (j + 1) * segU + i, d = (j + 1) * segU + iN;
          coreIdx.push(a, c, b, b, c, d);
        }
      }
      const topR = (nRings - 1) * segU;
      for (let i = 0; i < segU; i++) coreIdx.push(topR + i, apexIdx, topR + ((i + 1) % segU));
      appendMesh(coreVerts, coreIdx, p.y, topY, coreLedge, { flatW: 0.88, aoMul: 0.56, shadeMul: 0.58 });

      // 2) 10 asymmetric leaning angular granite buttress columns (chord <= 0.34 rad -> 100% crisp planar stone faces!)
      //    Wildly varied heights (0.38..0.96 h), deep vertical cracks, diagonal lean, and bold snow-draped stepped shoulders
      //    so the straight cone silhouette breaks into craggy dark granite & sunlit snow shelves (matching video f0281!).
      const nCols = 10;
      const colWeights = [1.22, 0.84, 1.15, 0.78, 1.18, 0.86, 1.08, 0.82, 1.16, 0.91]; // sums to 10.0
      const colHeights = [0.95, 0.46, 0.82, 0.58, 0.92, 0.42, 0.76, 0.52, 0.88, 0.64];
      const colLeans   = [0.16, -0.22, 0.14, 0.24, -0.18, 0.20, -0.15, 0.26, -0.16, 0.18];
      let curTh = hdg + 0.22;
      const arcUnit = (Math.PI * 2) / nCols;

      for (let si = 0; si < nCols; si++) {
        const myArc = arcUnit * colWeights[si];
        const crackGap = 0.065 + (si % 3) * 0.025; // crisp dark vertical fracture cleft
        const span = Math.max(0.32, myArc - crackGap);
        const thA = curTh;
        const thB = curTh + span;
        curTh += myArc;

        const hFrac = colHeights[si];
        const lean = colLeans[si];
        const breaks = hFrac > 0.72
          ? [-0.14, 0.24 + (si % 3) * 0.05, 0.54 + ((si + 1) % 3) * 0.06, hFrac]
          : [-0.14, hFrac * 0.48, hFrac];
        const slabTint = 0.86 + 0.32 * rnd();

        for (let ti = 0; ti < breaks.length - 1; ti++) {
          const isTopTier = ti === breaks.length - 2;
          const t0 = breaks[ti], t1 = breaks[ti + 1];
          const v0 = t0 < 0 ? -12.0 : t0 * h;
          const v1 = Math.min(h - 1.0, t1 * h);
          const inset = ti * 0.028;
          const a0 = thA + inset, a1 = thB - inset;
          if (a1 - a0 < 0.18) continue;
          // Sharp asymmetric vertical granite arête ridge dividing each column into a sunlit facet & a shaded facet!
          const aMid = a0 + (a1 - a0) * (si & 1 ? 0.38 : 0.64);

          const lean0 = lean * Math.max(0, t0);
          const lean1 = lean * t1;
          const shTilt = (si & 1 ? 1 : -1) * (2.4 + (si % 3) * 1.1);

          const mkPt = (vY, ang, off) => {
            const rs = solidR(vY);
            return clampPt([p.x + Math.cos(ang) * (rs + off), p.y + vY, p.z + Math.sin(ang) * (rs + off)]);
          };

          // Chord <= 0.32 rad -> sagitta <= 0.38 m! Alternate bold projecting granite blocks (1.94 m)
          // with deeply recessed vertical fracture edges (0.78..1.25 m) -> crisp broken multi-column granite tower!
          const rRidge = 1.94;
          const rEdge  = (si & 1) ? 0.92 : 1.30;
          const rBack  = 0.14;

          const bL_in = mkPt(v0, a0 + lean0, rBack);
          const bL    = mkPt(v0, a0 + lean0 + 0.015, rEdge);
          const bM    = mkPt(v0, aMid + lean0, rRidge);
          const bR    = mkPt(v0, a1 + lean0 - 0.015, rEdge);
          const bR_in = mkPt(v0, a1 + lean0, rBack);

          // Bold stepped granite shoulder (upward shelf catching snow — NEVER white stripes on vertical front walls!)
          const ledgeRise = Math.min(isTopTier ? 4.2 : 2.5, (h - v1) * 0.42);
          const tL_in = mkPt(v1 + ledgeRise - shTilt * 0.25, a0 + lean1, rBack);
          const tL    = mkPt(v1 - shTilt * 0.35, a0 + lean1 + 0.015, rEdge + 0.10);
          const tM    = mkPt(v1 + shTilt * 0.35, aMid + lean1, rRidge);
          const tR    = mkPt(v1 - shTilt * 0.30, a1 + lean1 - 0.015, rEdge + 0.10);
          const tR_in = mkPt(v1 + ledgeRise - shTilt * 0.20, a1 + lean1, rBack);

          // Deep dark vertical fracture cleft walls
          appendFlatQuad(bL_in, tL_in, tL, bL, p.y, topY, -0.75, slabTint * 0.54, 0.56);
          // Two sharp, wide-angled broken granite front faces meeting at a dramatic vertical arête (high sun/shade contrast!)
          appendFlatQuad(bL, tL, tM, bM, p.y, topY, -0.75, slabTint * 1.28, 1.0);
          appendFlatQuad(bM, tM, tR, bR, p.y, topY, -0.75, slabTint * 0.78, 1.0);
          appendFlatQuad(bR, tR, tR_in, bR_in, p.y, topY, -0.75, slabTint * 0.54, 0.56);

          // Crisp snow ONLY on genuine upward-facing stepped shoulder ledges!
          const shSnow = isTopTier ? 0.98 : ((si + ti) % 2 === 0 ? 0.92 : -0.4);
          appendFlatTri(tL_in, tM, tL, p.y, topY, shSnow, 1.06, 1.0);
          appendFlatTri(tL_in, tR_in, tM, p.y, topY, shSnow, 1.06, 1.0);
          appendFlatTri(tR_in, tR, tM, p.y, topY, shSnow, 1.06, 1.0);
        }
      }

      // 3) Asymmetric broken jagged granite fang crown (3 staggered leaning razor teeth instead of a smooth cone apex!)
      const crownAng = hdg + 1.15;
      const toothSpecs = [
        { ang: crownAng,        offR: 1.84, topH: h + 3.40, baseH: h * 0.78, rad: 4.8 },
        { ang: crownAng + 2.35, offR: 1.90, topH: h + 0.55, baseH: h * 0.70, rad: 6.2 },
        { ang: crownAng + 4.05, offR: 1.82, topH: h - 3.40, baseH: h * 0.62, rad: 7.4 },
      ];
      for (let ti = 0; ti < toothSpecs.length; ti++) {
        const ts = toothSpecs[ti];
        const cx = p.x + Math.cos(ts.ang) * ts.offR;
        const cz = p.z + Math.sin(ts.ang) * ts.offR;
        const tipPt = clampPt([cx, p.y + ts.topH, cz]);
        const ring = [];
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + ts.ang;
          ring.push(clampPt([cx + Math.cos(a) * ts.rad, p.y + ts.baseH + (i & 1 ? 2.8 : -1.8), cz + Math.sin(a) * ts.rad]));
        }
        for (let i = 0; i < 5; i++) {
          const ni = (i + 1) % 5;
          appendFlatTri(ring[i], tipPt, ring[ni], p.y, topY, -0.7, 0.88 + 0.28 * (i & 1), 1.0);
        }
      }

    } else if (type === 'boulder') {
      // TILTED HORIZONTALLY-LAYERED ROCK RIBS / SLABS (Point 3: 100% flat-faceted angular rock slabs,
      // chord <= 0.57 rad so ZERO smooth sphere core pokes through, ZERO round white igloo cap,
      // asymmetric snow draping on outer sloping flank & horizontal bedding ledges, crisp sunlit rock faces!)
      const r = w * 0.5;
      const isSolid = !!lm.solid;
      const gh = heightAt(p.x, p.z);
      const baseY = isSolid ? p.y : Math.max(p.y, gh);
      const cx = p.x, cy = baseY + h - r, cz = p.z;
      const topY = baseY + h + 2.0;

      // Align geological strike along the course heading so tilted rock layers slant dramatically like video f0293!
      const hdg = lm.heading ?? (rnd() * 6.283);
      const sideSign = (lm.lat ?? 1) >= 0 ? 1 : -1;
      const fwdX = Math.sin(hdg), fwdZ = -Math.cos(hdg);
      const rgtX = Math.cos(hdg), rgtZ = Math.sin(hdg);
      const dip = (0.50 + rnd() * 0.12) * sideSign; // ~29..35 deg geological tilt!
      const cd = Math.cos(dip), sd = Math.sin(dip);
      const uZ = [fwdX, 0, fwdZ];
      const uX = [rgtX * cd, sd, rgtZ * cd];
      const uY = [-rgtX * sd, cd, -rgtZ * sd];
      const fromLocal = (lx, ly, lz) => [
        cx + uX[0] * lx + uY[0] * ly + uZ[0] * lz,
        cy + uX[1] * lx + uY[1] * ly + uZ[1] * lz,
        cz + uX[2] * lx + uY[2] * ly + uZ[2] * lz,
      ];

      if (isSolid) {
        const segU = 28, segV = 14;
        const minM = Math.max(0.22, r * (1 - Math.cos(Math.PI / segV)) * 1.25 + 0.12);
        const maxM = 1.94;
        const clampPt = pt => clampToSphereSdf(cx, cy, cz, r, baseY, 0.12, maxM, pt);

        // 1) Minimal recessed dark bedding-seam core (stays BEHIND the 11-sided angular slabs, NEVER pokes out!)
        const cVerts = [], cLedge = [], cIdx = [];
        for (let j = 0; j <= segV; j++) {
          const phi = -Math.PI * 0.5 + (j / segV) * Math.PI;
          const cp = Math.cos(phi), sp = Math.sin(phi);
          for (let i = 0; i < segU; i++) {
            const th = (i / segU) * Math.PI * 2;
            const rad = r + minM;
            const pt = [cx + Math.cos(th) * cp * rad, cy + sp * rad, cz + Math.sin(th) * cp * rad];
            cVerts.push(pt[0], pt[1], pt[2]);
            cLedge.push(-0.85); // bare dark crack interior — NEVER produces a round white snow cap!
          }
        }
        for (let j = 0; j < segV; j++) {
          for (let i = 0; i < segU; i++) {
            const iN = (i + 1) % segU;
            const a = j * segU + i, b = j * segU + iN, c = (j + 1) * segU + i, d = (j + 1) * segU + iN;
            cIdx.push(a, c, b, b, c, d);
          }
        }
        appendMesh(cVerts, cIdx, baseY, topY, cLedge, { flatW: 0.90, aoMul: 0.54, shadeMul: 0.54 });

        // 2) 7 sharply-stepped tilted polygonal rock strata plates (11 angular cliff facets per tier -> sagitta <= 1.2 m < 1.8 m,
        //    alternating bold projecting granite ledges 1.94 m with deep dark 1.75 m horizontal undercuts & crisp tilted snow ribbons!)
        const nLayers = 7;
        const uBot = -0.80, uTop = 0.94;
        const du = (uTop - uBot) / nLayers;
        for (let k = 0; k < nLayers; k++) {
          const y0 = (uBot + k * du + du * 0.22) * r; // bold deeply-recessed horizontal bedding crack between rock strata!
          const y1 = (uBot + (k + 1) * du - du * 0.02) * r;
          const rSlice0 = Math.sqrt(Math.max(3.5, r * r - y0 * y0));
          const rSlice1 = Math.sqrt(Math.max(3.5, r * r - y1 * y1));
          const isTopLayer = k === nLayers - 1;
          const nSides = isTopLayer ? 8 : 11;
          const rotOff = k * 0.41 + (rnd() - 0.5) * 0.20;
          const slabTint = 0.88 + 0.30 * rnd();

          const botRing = [], topRing = [], botIn = [], topIn = [];
          for (let i = 0; i < nSides; i++) {
            const a = (i / nSides) * Math.PI * 2 + rotOff + ((i & 1) ? 0.08 : -0.08);
            const ca = Math.cos(a), sa = Math.sin(a);
            // Alternate bold overhanging granite shelves (1.94 m) and stepped-in strata beds (1.42 m) -> sharp layered stone!
            const layerJut = (k & 1) ? 1.94 : 1.56;
            const cornerJut = (i & 1) ? layerJut : Math.max(1.32, layerJut - 0.34);
            const bPt  = clampPt(fromLocal(ca * (rSlice0 + cornerJut * 0.82), y0, sa * (rSlice0 + cornerJut * 0.82)));
            const tPt  = clampPt(fromLocal(ca * (rSlice1 + cornerJut), y1, sa * (rSlice1 + cornerJut)));
            const biPt = clampPt(fromLocal(ca * (rSlice0 + 0.14), y0, sa * (rSlice0 + 0.14)));
            const tiPt = clampPt(fromLocal(ca * (rSlice1 + 0.16), y1 + 1.25, sa * (rSlice1 + 0.16)));
            botRing.push(bPt);
            topRing.push(tPt);
            botIn.push(biPt);
            topIn.push(tiPt);
          }

          // Jagged sharp granite crest spine along uZ on top layer (bare fractured rock crest, ZERO round white igloo cap!)
          const topC = isTopLayer ? clampPt(fromLocal(-sideSign * r * 0.08, Math.min(r + 1.5, y1 + 2.4), 0)) : null;

          for (let i = 0; i < nSides; i++) {
            const ni = (i + 1) % nSides;
            const faceTint = slabTint * ((i & 1) ? 1.24 : 0.78);
            const mx = (topRing[i][0] + topRing[ni][0]) * 0.5 - cx;
            const mz = (topRing[i][2] + topRing[ni][2]) * 0.5 - cz;
            const outerDot = (mx * rgtX + mz * rgtZ) * sideSign / Math.max(r, 1);
            const isSnowFlank = outerDot > 0.38;

            // Crisp flat broken granite cliff face (ZERO stray snow patch on steep walls!)
            appendFlatQuad(botRing[i], topRing[i], topRing[ni], botRing[ni], baseY, topY, -0.78, faceTint, 1.0);
            // Deep shadowed horizontal bedding undercut
            appendFlatQuad(botIn[i], botRing[i], botRing[ni], botIn[ni], baseY, topY, -0.85, 0.46, 0.50);

            if (isTopLayer) {
              // Bare jagged layered granite top (ZERO white igloo cap!)
              appendFlatTri(topRing[i], topC, topRing[ni], baseY, topY, -0.85, 1.02, 1.0);
            } else {
              // Crisp narrow snow ribbons perched cleanly along tilted horizontal rock bedding shelves!
              const ledgeSnow = (k === 1 || k === 3 || k === 5) ? 0.98 : (isSnowFlank ? 0.92 : -0.60);
              appendFlatQuad(topRing[i], topIn[i], topIn[ni], topRing[ni], baseY, topY, ledgeSnow, 1.06, 1.0);
            }
          }
        }
      } else {
        // Non-solid hillside boulder: TRUE elongated sharp-crested tilted layered rock rib (directly echoing video f0293!)
        const minFoot = Math.min(gh, heightAt(p.x + r, p.z), heightAt(p.x - r, p.z), heightAt(p.x, p.z + r), heightAt(p.x, p.z - r));
        const slabDefs = [
          { y0: -h * 0.55, y1: -h * 0.06, rx: r * 0.92, rz: r * 2.15, ox: -r * 0.05, oz:  r * 0.06, n: 6 },
          { y0: -h * 0.10, y1:  h * 0.28, rx: r * 0.78, rz: r * 1.80, ox:  r * 0.09, oz: -r * 0.10, n: 6 },
          { y0:  h * 0.22, y1:  h * 0.58, rx: r * 0.58, rz: r * 1.38, ox: -r * 0.06, oz:  r * 0.08, n: 5 },
          { y0:  h * 0.52, y1:  h * 0.86, rx: r * 0.34, rz: r * 0.88, ox:  r * 0.05, oz: -r * 0.06, n: 5 },
        ];
        for (let si = 0; si < slabDefs.length; si++) {
          const sd0 = slabDefs[si];
          const rot = (rnd() - 0.5) * 0.32;
          const botRing = [], topRing = [];
          for (let i = 0; i < sd0.n; i++) {
            const a = (i / sd0.n) * Math.PI * 2 + rot + ((i & 1) ? 0.16 : -0.12);
            const rv = 0.84 + 0.30 * rnd();
            const bPt = fromLocal(sd0.ox + Math.cos(a) * sd0.rx * rv, sd0.y0, sd0.oz + Math.sin(a) * sd0.rz * rv);
            if (si === 0) bPt[1] = Math.min(bPt[1], minFoot - 7.0);
            const tScale = 0.84 + 0.16 * rnd();
            const tPt = fromLocal(sd0.ox + Math.cos(a + 0.04) * sd0.rx * rv * tScale, sd0.y1, sd0.oz + Math.sin(a + 0.04) * sd0.rz * rv * tScale);
            botRing.push(bPt);
            topRing.push(tPt);
          }
          appendPolygonalPrism(botRing, topRing, baseY, topY, {
            sideShade: 0.86 + 0.26 * rnd(),
            topLedge: si === slabDefs.length - 1 ? -0.45 : 0.90,
            capRise: si === slabDefs.length - 1 ? h * 0.20 : 0.0,
            aoMul: 1.0,
            skipBottom: si === 0,
          });
        }
      }

    } else if (type === 'needle' || type === 'pinnacle') {
      // BROKEN MULTI-BLOCK GRANITE TOWERS (Point 2): chunky clustered leaning flat-faced prisms & broad stepped buttresses
      // with deep shadowed vertical cracks, stepped snow-holding shoulders & razor-sharp asymmetric tops (ZERO skinny pencils!)
      const isPin = type === 'pinnacle';
      const gh = heightAt(p.x, p.z);
      const rBase = w * (isPin ? 0.68 : 0.64);
      const minFoot = Math.min(
        gh,
        heightAt(p.x + rBase, p.z), heightAt(p.x - rBase, p.z),
        heightAt(p.x, p.z + rBase), heightAt(p.x, p.z - rBase)
      );
      const bottomY = Math.min(p.y, minFoot) - (isPin ? 38 : 26);
      const topY = isPin ? Math.max(p.y + h, gh) : Math.max(p.y, gh) + h;
      const totalH = Math.max(30, topY - bottomY);

      const nCols = isPin ? 9 : 8;
      for (let ci = 0; ci < nCols; ci++) {
        const isMain = ci === 0;
        const isTwin = !isPin && ci === 1;
        const ang = (ci / Math.max(1, nCols - 1)) * Math.PI * 2 + rnd() * 0.45;
        const distR = isMain ? 0 : rBase * (isPin ? (0.42 + rnd() * 0.34) : (isTwin ? 0.28 : (0.34 + rnd() * 0.34)));
        const colHFrac = isMain ? 1.0 : isTwin ? (0.76 + rnd() * 0.14) : (isPin ? (0.40 + rnd() * 0.54) : (0.34 + rnd() * 0.46));
        const colTopY = bottomY + totalH * colHFrac;
        const colBotR = isMain ? rBase * (isPin ? 0.60 : 0.58) : isTwin ? rBase * 0.44 : rBase * (0.32 + rnd() * 0.22);
        const colTopR = isPin
          ? colBotR * (isMain ? 0.64 : (0.42 + rnd() * 0.24))
          : colBotR * (isMain ? 0.22 : (0.18 + rnd() * 0.16));

        const leanX = isPin ? (isMain ? 0 : Math.cos(ang) * -rBase * 0.10) : (rnd() - 0.5) * w * 0.28;
        const leanZ = isPin ? (isMain ? 0 : Math.sin(ang) * -rBase * 0.10) : (rnd() - 0.5) * w * 0.28;
        const cx0 = p.x + Math.cos(ang) * distR;
        const cz0 = p.z + Math.sin(ang) * distR;
        const nSides = 5 + (ci % 2);
        const rot = rnd() * 6.283;
        const colTint = 0.84 + 0.30 * rnd();

        // 2-tier stepped shaft per granite block -> bold stepped snowy shoulders & crisp broken flat walls!
        const midY = bottomY + (colTopY - bottomY) * (0.44 + rnd() * 0.18);
        const tiers = [
          { y0: bottomY, y1: midY, r0: colBotR, r1: colBotR * 0.82, l0: 0, l1: 0.44, isTop: false },
          { y0: midY - 1.5, y1: colTopY, r0: colBotR * 0.68, r1: colTopR, l0: 0.44, l1: 1.0, isTop: true },
        ];
        for (const tr of tiers) {
          const botRing = [], topRing = [];
          const bevelSlope = (isPin && isMain && tr.isTop) ? 0.0 : (rnd() - 0.5) * (isPin ? 7.0 : 14.0);
          for (let i = 0; i < nSides; i++) {
            const a = (i / nSides) * Math.PI * 2 + rot + ((i & 1) ? 0.18 : -0.14);
            const rv = 0.82 + 0.32 * (((i * 29 + ci * 17) % 10) / 9);
            const bPt = [cx0 + leanX * tr.l0 + Math.cos(a) * tr.r0 * rv, tr.y0, cz0 + leanZ * tr.l0 + Math.sin(a) * tr.r0 * rv];
            const tY = tr.y1 + Math.cos(a - rot) * bevelSlope;
            const tPt = [cx0 + leanX * tr.l1 + Math.cos(a + 0.04) * tr.r1 * rv, tY, cz0 + leanZ * tr.l1 + Math.sin(a + 0.04) * tr.r1 * rv];
            botRing.push(bPt);
            topRing.push(tPt);
          }
          appendPolygonalPrism(botRing, topRing, Math.max(p.y, gh), topY, {
            sideShade: colTint,
            topLedge: (isPin && isMain && tr.isTop) ? 0.96 : (tr.isTop && !isPin ? (colHFrac < 0.72 ? 0.88 : 0.30) : 0.92),
            capRise: (tr.isTop && !isPin) ? (colHFrac > 0.72 ? (5.0 + rnd() * 6.0) : (1.5 + rnd() * 2.5)) : 0.0,
            skipBottom: !tr.isTop,
          });
        }
      }

    } else if (type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      // ORGANICALLY FRACTURED, STEPPED, LAYERED DARK GRANITE CLIFF MASSIF (video f0095..f0118):
      // Continuous multi-strata fractured rock face with explicit 3D overhanging strata steps, deep dark
      // horizontal/slanted bedding cracks, diagonal vertical fault fissures, and a razor-hard jagged dark rock
      // skyline edge cutting straight against open blue sky (ZERO smooth rounded slab, ZERO Lego box gaps!).
      // Backed tightly by heights.js 3d-b so off-corridor ground & heightAt agree solidly with zero hollow gap!
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const side = lm.side || 1;
      const off = lm.offset ?? 12;
      const cW = w || 110, cH = h || 300;
      const fA = course.frame();

      // Match heights.js 3d-b profile: low rocky forward prow (f0095) -> massive towering hero cliff massif (f0105..f0118)
      const evalCliffProfile = u => {
        const rampIn = sm(0.0, 0.14, u);
        const rampOut = sm(0.0, 0.03, 1.0 - u);
        const hero = sm(0.20, 0.44, u) * 0.46 + 0.34;
        const prow = 0.08 * Math.sin(u * 15.2 - 0.7) + 0.05 * Math.cos(u * 27.4 + 1.1);
        const hFrac = Math.max(0.28, Math.min(0.88, (hero + prow) * rampIn * rampOut));
        const faceSet = 46 - 26 * sm(0.18, 0.42, u) + 8 * Math.sin(u * 14.0 + 0.8);
        return { h: cH * hFrac, faceSet, endT: rampIn * rampOut };
      };

      const emitCliffQuad = (a, b, c, d, bY, tY, lh, shade, ao) => {
        if (side > 0) appendFlatQuad(a, b, c, d, bY, tY, lh, shade, -ao);
        else appendFlatQuad(a, d, c, b, bY, tY, lh, shade, -ao);
      };
      const emitCliffTri = (a, b, c, bY, tY, lh, shade, ao) => {
        if (side > 0) appendFlatTri(a, b, c, bY, tY, lh, shade, -ao);
        else appendFlatTri(a, c, b, bY, tY, lh, shade, -ao);
      };

      const cols = Math.max(76, Math.round(len / 18)); // ~18 m fractured rock facets along s!
      const nStrata = 5; // 5 bold slanted geological strata bands with explicit 3D overhang steps & dark cracks!
      const hashU = (u, k) => {
        const s = Math.sin(u * 127.1 + k * 311.7) * 43758.5453;
        return s - Math.floor(s);
      };

      // Precompute column frames, jagged sawtooth skyline crests, and organic headland protrusions
      const colData = [];
      for (let ci = 0; ci <= cols; ci++) {
        const u = ci / cols;
        const s = lm.s0 + u * len;
        course.at(course.wrap(s), fA);
        const prof = evalCliffProfile(u);

        // Organic headland prows + sharp jagged angular fault steps along u (NO periodic comb!)
        const prowA = Math.sin(u * 11.4 + 0.6) * 9.5 + Math.cos(u * 23.1 - 1.3) * 5.8;
        const prowB = (1.0 - Math.abs(Math.sin(u * 17.7 + 2.1))) * 9.0;
        const faultStep = (hashU(Math.floor(u * 11.0), 3.0) - 0.5) * 14.0;
        const microJag = (hashU(ci, 1.0) - 0.5) * 6.5;

        // Sharp sawtooth skyline teeth & stepped angular rim notches (matching f0105, f0111, f0118!)
        const blockStepH = (hashU(Math.floor(u * 13.0), 7.0) - 0.45) * 26.0;
        const toothJag = (hashU(ci, 5.0) - 0.5) * 18.0 + Math.sin(u * 41.3 - 0.4) * 9.5;
        const crestH = fA.floor + Math.max(22, prof.h + (blockStepH + toothJag) * prof.endT);

        const baseLat = Math.max(off + 8.0, off + prof.faceSet + prowA * 0.55 - prowB * 0.45 + faultStep * 0.55 + microJag);
        const wx0 = fA.pos.x + fA.right.x * side * (fA.halfW + baseLat);
        const wz0 = fA.pos.z + fA.right.z * side * (fA.halfW + baseLat);
        const gh0 = heightAt(wx0, wz0);
        const baseY = Math.min(fA.floor, gh0) - 24.0;

        colData.push({
          u, s,
          px: fA.pos.x, pz: fA.pos.z,
          rx: fA.right.x * side, rz: fA.right.z * side,
          halfW: fA.halfW, floor: fA.floor,
          baseLat, baseY, crestH,
          endT: prof.endT,
          // Gently slanted geological strata wave dipping organically along the climb (~10-14 deg like f0105/f0111!)
          strataDip: Math.sin(u * 6.2 + 0.9) * 0.08 + Math.cos(u * 13.5 - 0.4) * 0.045,
          colTint: 0.78 + 0.34 * hashU(Math.floor(u * 16.0), 11.0),
        });
      }

      const ptCol = (cd, latOff, wy) => {
        const L = cd.halfW + latOff;
        return [cd.px + cd.rx * L, wy, cd.pz + cd.rz * L];
      };

      // Build each of the 5 slanted strata bands across all columns:
      // Each band has a sheer/overhanging fractured rock riser face + dark recessed horizontal overhang underside
      // + crisp narrow rocky/snow-dusted bench top -> continuous organic layered cliff with zero Lego box seams!
      const bandTopLat = new Float32Array(cols + 1);
      const bandTopY = new Float32Array(cols + 1);
      const bandBotLat = new Float32Array(cols + 1);
      const bandBotY = new Float32Array(cols + 1);
      const prevTopLat = new Float32Array(cols + 1);
      const prevTopY = new Float32Array(cols + 1);

      const bandFracs = [0.0, 0.24, 0.46, 0.67, 0.85, 1.0];
      for (let bi = 0; bi < nStrata; bi++) {
        const isBot = bi === 0;
        const isTop = bi === nStrata - 1;
        const f0 = bandFracs[bi], f1 = bandFracs[bi + 1];

        for (let ci = 0; ci <= cols; ci++) {
          const cd = colData[ci];
          const span = Math.max(24, cd.crestH - cd.baseY);
          const dipShift = isBot ? 0 : cd.strataDip * (1.0 - f0 * 0.45);
          const v0 = isBot ? 0.0 : Math.max(0.08, Math.min(0.92, f0 + dipShift + (hashU(ci, 20 + bi) - 0.5) * 0.035));
          const v1 = isTop ? 1.0 : Math.max(v0 + 0.09, Math.min(0.96, f1 + cd.strataDip * (1.0 - f1 * 0.45) + (hashU(ci, 30 + bi) - 0.5) * 0.035));

          // Dramatic stepped ledges & real rocky overhangs (upper layers jut OUTWARD toward the jet like f0105/f0111!)
          const stepBias = bi === 0 ? 12.0 : bi === 1 ? 5.0 : bi === 2 ? -2.0 : bi === 3 ? -6.5 : -10.5;
          const localB = (hashU(Math.floor(ci / 2), 40 + bi) - 0.5) * 9.0 + (hashU(ci, 50 + bi) - 0.5) * 4.5;
          const overhang = isTop ? (-5.5 - hashU(ci, 61) * 6.0) : ((bi & 1) ? (-4.0 - hashU(ci, 62 + bi) * 4.5) : (1.5 + hashU(ci, 67 + bi) * 3.0));

          const latB = Math.max(off + 5.5, cd.baseLat + stepBias + localB + (1.0 - cd.endT) * 38.0);
          const latT = Math.max(off + 4.0, latB + overhang);

          bandBotLat[ci] = latB;
          bandTopLat[ci] = latT;
          bandBotY[ci] = isBot ? cd.baseY : (cd.baseY + span * v0);
          bandTopY[ci] = isTop ? cd.crestH : (cd.baseY + span * v1);
        }

        for (let ci = 0; ci < cols; ci++) {
          const c0 = colData[ci], c1 = colData[ci + 1];
          const bY = Math.min(c0.baseY, c1.baseY);
          const tY = Math.max(c0.crestH, c1.crestH);

          const pB0 = ptCol(c0, bandBotLat[ci], bandBotY[ci]);
          const pB1 = ptCol(c1, bandBotLat[ci + 1], bandBotY[ci + 1]);
          const pT0 = ptCol(c0, bandTopLat[ci], bandTopY[ci]);
          const pT1 = ptCol(c1, bandTopLat[ci + 1], bandTopY[ci + 1]);

          // Chiseled angular diagonal split per rock quad -> crisp 3D broken rock shards instead of flat planar quads!
          const midLat = (bandBotLat[ci] + bandBotLat[ci + 1] + bandTopLat[ci] + bandTopLat[ci + 1]) * 0.25
                       + (hashU(ci, 70 + bi) - 0.52) * 6.5;
          const midY = (bandBotY[ci] + bandBotY[ci + 1] + bandTopY[ci] + bandTopY[ci + 1]) * 0.25
                     + (hashU(ci, 80 + bi) - 0.5) * 7.0;
          const midS = (c0.s + c1.s) * 0.5;
          course.at(course.wrap(midS), fA);
          const pMid = [
            fA.pos.x + fA.right.x * side * (fA.halfW + Math.max(off + 4.0, midLat)),
            midY,
            fA.pos.z + fA.right.z * side * (fA.halfW + Math.max(off + 4.0, midLat)),
          ];

          const tierShade = (0.76 + 0.34 * ((bi * 3 + ci) % 4) / 3) * (c0.colTint * 0.5 + c1.colTint * 0.5);
          const sA = tierShade * (0.82 + 0.30 * hashU(ci, 91 + bi));
          const sB = tierShade * (0.76 + 0.32 * hashU(ci, 97 + bi));
          const sC = tierShade * (0.84 + 0.28 * hashU(ci, 103 + bi));
          const sD = tierShade * (0.72 + 0.34 * hashU(ci, 109 + bi));

          // 4 chiseled broken granite facets forming this strata block (bare dark broken rock right up to sharp top rim!)
          emitCliffTri(pB0, pT0, pMid, bY, tY, -0.94, sA, 0.94);
          emitCliffTri(pT0, pT1, pMid, bY, tY, -0.94, sB, 0.96);
          emitCliffTri(pT1, pB1, pMid, bY, tY, -0.94, sC, 0.90);
          emitCliffTri(pB1, pB0, pMid, bY, tY, -0.94, sD, 0.86);

          // Deep shadowed strata shelf / overhang crease connecting previous tier top to this tier bottom!
          if (!isBot) {
            const pP0 = ptCol(c0, prevTopLat[ci], prevTopY[ci]);
            const pP1 = ptCol(c1, prevTopLat[ci + 1], prevTopY[ci + 1]);
            const isOverhang = (bandBotLat[ci] + bandBotLat[ci + 1]) < (prevTopLat[ci] + prevTopLat[ci + 1]);
            // Overhanging underside -> deep dark shadow crevice; recessed step-back shelf -> dark rock + sparse snow pocket!
            if (isOverhang) {
              emitCliffQuad(pP0, pB0, pB1, pP1, bY, tY, -0.96, 0.38, 0.34);
            } else {
              const snowPocket = (bi === 1 || bi === 3) && hashU(ci, 121 + bi) > 0.42 ? 0.86 : -0.70;
              emitCliffQuad(pP0, pB0, pB1, pP1, bY, tY, snowPocket, 0.88, 0.74);
            }
          }

          // Top rim back-drop: drops steeply AWAY behind the sharp jagged rock rim into the capped mountain backing
          // so ZERO rounded white snow cap curls over the front skyline edge (pure hard jagged dark rock silhouette!)
          if (isTop) {
            const pBack0 = ptCol(c0, bandTopLat[ci] + cW * 0.95, bandTopY[ci] - 24.0);
            const pBack1 = ptCol(c1, bandTopLat[ci + 1] + cW * 0.95, bandTopY[ci + 1] - 24.0);
            const topBackSnow = hashU(ci, 131) > 0.55 ? 0.72 : -0.82;
            emitCliffQuad(pT0, pBack0, pBack1, pT1, bY, tY, topBackSnow, 0.92, 0.82);
          }
        }

        prevTopLat.set(bandTopLat);
        prevTopY.set(bandTopY);
      }

      // Close both ends (ci=0 and ci=cols) back into the mountain so the cliff has zero open side edges
      for (const endCi of [0, cols]) {
        const cd = colData[endCi];
        const pF0 = ptCol(cd, cd.baseLat, cd.baseY);
        const pF1 = ptCol(cd, bandTopLat[endCi], cd.crestH);
        const pB0 = ptCol(cd, cd.baseLat + cW * 1.1, cd.baseY);
        const pB1 = ptCol(cd, bandTopLat[endCi] + cW * 0.95, cd.crestH - 24.0);
        if (endCi === 0) emitCliffQuad(pB0, pB1, pF1, pF0, cd.baseY, cd.crestH, -0.90, 0.68, 0.70);
        else emitCliffQuad(pF0, pF1, pB1, pB0, cd.baseY, cd.crestH, -0.90, 0.68, 0.70);
      }
    }

    const triCount = outPos.length / 9 - triStart;
    let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
    for (let o = triStart * 9; o < outPos.length; o += 3) {
      const vx = outPos[o], vy = outPos[o + 1], vz = outPos[o + 2];
      if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
      if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
    }
    records.push({ landmark: lm, triStart, triCount, bounds: { minX, minY, minZ, maxX, maxY, maxZ } });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNrm, 3));
  geo.setAttribute('aRock', new THREE.Float32BufferAttribute(outRock, 4));
  return { geo, records };
}

// ---- Point 1: Dedicated Watertight 3D Rugged Alpine Rock-and-Snow Tunnel Entry & Exit Mountain Faces ----
// Exact geometric match to tunnel.js's flared concrete hoodS ([sPortal-dir*18, sPortal+dir*2, sPortal+dir*10.5]):
// Ring 0 embeds 0.65 m inside the 7 m outer concrete collar at sOff = +8.8 (still >5.5 m OUTSIDE the inner bore!).
// Lower flanks stay strictly >= rOuter (never curling inward into the arch!). Zero gaps, zero shards, zero pale shroud!
function buildTunnelPortalRocks(course, heights) {
  const heightAt = heights?.heightAt || ((x, z) => 0);
  const outPos = [];
  const outNrm = [];
  const outRock = [];
  const f = course.frame();
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  function evalTunnelStation(s) {
    course.at(course.wrap(s), f);
    const rIn = f.halfW + 0.14;
    const axisY = f.ceil - f.halfW;
    const ringW = Math.max(3.4, rIn * 0.165);
    const rOut = rIn + ringW;
    return { rIn, rOut, axisY, floor: f.floor };
  }

  for (const seg of (course.segments || [])) {
    if (seg.kind !== 4) continue;
    for (const end of [0, 1]) {
      const sPortal = end === 0 ? seg.s0 : seg.s1;
      const dir = end === 0 ? -1 : 1; // points OUT of tunnel into open valley

      // Exact linear profile of tunnel.js's hoodS ([sPortal - dir*18, sPortal + dir*2, sPortal + dir*10.5])
      const stFront = evalTunnelStation(sPortal + dir * 10.5);
      const stMid   = evalTunnelStation(sPortal + dir * 2.0);
      const stBack  = evalTunnelStation(sPortal - dir * 18.0);
      const hoodClear = sOff => {
        if (sOff >= 2.0) {
          const t = Math.max(0, Math.min(1, (sOff - 2.0) / 8.5));
          return {
            rIn:   stMid.rIn   + (stFront.rIn   - stMid.rIn)   * t,
            rOut:  stMid.rOut  + (stFront.rOut  - stMid.rOut)  * t,
            axisY: stMid.axisY + (stFront.axisY - stMid.axisY) * t,
            floor: stMid.floor + (stFront.floor - stMid.floor) * t,
          };
        } else if (sOff >= -18.0) {
          const t = Math.max(0, Math.min(1, (sOff + 18.0) / 20.0));
          return {
            rIn:   stBack.rIn   + (stMid.rIn   - stBack.rIn)   * t,
            rOut:  stBack.rOut  + (stMid.rOut  - stBack.rOut)  * t,
            axisY: stBack.axisY + (stMid.axisY - stBack.axisY) * t,
            floor: stBack.floor + (stMid.floor - stBack.floor) * t,
          };
        }
        const st = evalTunnelStation(sPortal + dir * sOff);
        return { rIn: st.rIn, rOut: st.rIn + 4.2, axisY: st.axisY, floor: st.floor };
      };

      const baseY = stFront.floor;
      const topY = stFront.floor + 165;

      // 11-ring compact watertight rugged snow-and-rock portal hill:
      // Ring 0 sits 1.7 m behind front red/white rim (sOff = +8.8), embedded 0.65 m into the outer concrete sleeve!
      // Rings 1..7 cover tunnel.js's compact apronS crown headwall cleanly with broken snow-draped alpine crags,
      // while lower cheeks & flanks (|a| > 1.0) tuck naturally into the snowy terrain heightfield `gh` (NO smooth dark side panel!).
      const NU = 64;
      const rings = [
        { sOff:   8.8, dRx: -0.65, dRy: -0.65, crag: 0.0, tuck: 0.0,  browLift:  0.0 },
        { sOff:   7.0, dRx:  2.2,  dRy:  2.4,  crag: 1.5, tuck: 0.0,  browLift:  2.5 },
        { sOff:   2.5, dRx:  8.5,  dRy:  7.2,  crag: 3.8, tuck: 0.0,  browLift:  7.5 },
        { sOff:  -4.5, dRx: 18.0,  dRy: 14.0,  crag: 6.2, tuck: 0.0,  browLift: 15.0 },
        { sOff: -14.0, dRx: 32.0,  dRy: 23.0,  crag: 7.8, tuck: 0.0,  browLift: 24.0 },
        { sOff: -25.0, dRx: 48.0,  dRy: 32.0,  crag: 8.2, tuck: 0.0,  browLift: 34.0 },
        { sOff: -38.0, dRx: 66.0,  dRy: 40.0,  crag: 7.0, tuck: 0.10, browLift: 42.0 },
        { sOff: -54.0, dRx: 86.0,  dRy: 46.0,  crag: 5.0, tuck: 0.35, browLift: 48.0 },
        { sOff: -72.0, dRx:106.0,  dRy: 52.0,  crag: 3.0, tuck: 0.68, browLift: 52.0 },
        { sOff: -92.0, dRx:124.0,  dRy: 56.0,  crag: 1.2, tuck: 0.92, browLift: 54.0 },
        { sOff:-112.0, dRx:138.0,  dRy: 60.0,  crag: 0.0, tuck: 1.0,  browLift: 55.0 },
      ];
      const NV = rings.length;
      const gridPos = new Float32Array(NV * (NU + 1) * 3);
      const gridLedge = new Float32Array(NV * (NU + 1));
      const fRow = course.frame();

      for (let j = 0; j < NV; j++) {
        const rg = rings[j];
        course.at(course.wrap(sPortal + dir * rg.sOff), fRow);
        const hc = hoodClear(rg.sOff);
        const rBase = hc.rOut;
        const aY = hc.axisY;
        const fl = hc.floor;

        const cosFl = Math.max(-0.88, Math.min(0.10, (fl - aY) / Math.max(rBase, 1.0)));
        const thFloor = Math.acos(cosFl);

        for (let i = 0; i <= NU; i++) {
          const u = i / NU;
          const tSigned = 2 * u - 1;
          const signT = tSigned < 0 ? -1 : 1;
          const a = tSigned * (Math.PI * 0.58);
          const absA = Math.abs(a);

          // Rugged multi-frequency alpine crags over the crown (symmetric snow/rock balance, NO one-sided dark wall!)
          const cragRaw = Math.sin(a * 3.7 + j * 0.62 + end * 2.1) * 0.50
            + Math.cos(a * 7.3 - j * 0.48 + end * 1.3) * 0.34
            + Math.sin(a * 13.1 + j * 0.90) * 0.20;
          const browCrag = j >= 2 && j <= 7
            ? (Math.sin(a * 3.1 + end * 1.8) * 9.0 + Math.cos(a * 6.4 - j * 0.45) * 5.5) * sm(1.5, 3.5, j) * sm(1.25, 0.20, absA) * (1.0 - rg.tuck)
            : 0.0;
          const benchIdx = j * 1.05 + Math.sin(a * 2.6 + end * 1.4) * 0.65;
          const benchWave = Math.sin(benchIdx * Math.PI) + 0.30 * Math.sin(benchIdx * Math.PI * 2.0);
          const benchStep = benchWave * 2.8 * sm(1.5, 4.0, j) * (1.0 - rg.tuck);

          const rx = rBase + rg.dRx + rg.crag * cragRaw;
          const ry = rBase + rg.dRy + rg.crag * (cragRaw * 0.85) + benchStep + browCrag;

          // Keep lower cheeks strictly AT OR OUTSIDE rOuter — never curling inward into the bore
          const sinEff = absA <= Math.PI * 0.5 ? Math.sin(absA) : 1.0 + (absA - Math.PI * 0.5) * (j === 0 ? 0.04 : 0.24);
          let lat = signT * sinEff * rx;

          const minLat = rBase + (j === 0 ? -0.65 : 0.65);
          if (absA > Math.PI * 0.48 && Math.abs(lat) < minLat) lat = signT * minLat;

          const wx = fRow.pos.x + fRow.right.x * lat;
          const wz = fRow.pos.z + fRow.right.z * lat;
          const gh = heightAt(wx, wz);

          // Gently sloping asymmetric snow-and-rock portal hill over the arch (breaks circular hood into diagonal mountainside!)
          const crownMask = sm(1.32, 0.15, absA);
          const diagSlope = (end === 0 ? -tSigned : tSigned) * 14.0 * sm(1.5, 4.5, j) * (1.0 - rg.tuck) * sm(1.38, 0.10, absA);
          let wy = aY + Math.cos(Math.min(absA, thFloor)) * ry + rg.browLift * 0.58 * crownMask + diagSlope;

          // Match tunnel.js's ACTUAL clamped apronS headwall (apronS clamps to gh + 1.5 at sOff=-5, gh + 1.0 at sOff=-24,
          // and buries at sOff=-50 -> NEVER inflate a giant 88 m semicircular mushroom dome over a low hillside!)
          if (j >= 1 && j <= 8 && absA < 1.36) {
            const apronCoverW = 1.0 - sm(0.84, 1.32, absA);
            const ghCapExtra = Math.max(8.5, gh - aY - hc.rIn + 4.8);
            const apronMax = rg.sOff > -12.0
              ? (rg.sOff > 0.0 ? 7.5 : Math.min(26.5, Math.max(12.5, ghCapExtra)))
              : (rg.sOff > -36.0 ? Math.min(56.0, Math.max(11.0, ghCapExtra)) : Math.min(46.0, Math.max(7.5, ghCapExtra - 2.0)));
            const safeR = Math.max(hc.rOut + 0.85, hc.rIn + apronMax * apronCoverW + 4.2 * (1.0 - apronCoverW));
            const dx = lat, dy = wy - aY;
            const curR = Math.hypot(dx, dy);
            if (curR < safeR && apronCoverW > 0.02) {
              const sc = safeR / Math.max(curR, 1.0);
              wy = aY + Math.max(dy * sc, Math.cos(absA) * safeR);
            }
          }

          // Smoothly hug & tuck into the real snow terrain `gh` on the outer cheeks (|a| > 0.96) so ZERO giant flat
          // side panel or round hood bulges out beside the tunnel collar!
          if (j >= 2 && absA > 0.92) {
            const cheekT = sm(0.92, 1.42, absA) * sm(1.2, 3.0, j);
            const cheekTarget = Math.min(wy, gh - 2.4 * cheekT);
            wy = wy * (1.0 - cheekT * 0.90) + cheekTarget * (cheekT * 0.90);
          }

          // Plunge bottom skirt cleanly below snow floor (zero gap under cheeks!)
          if (absA > 1.46) {
            const footT = sm(1.46, Math.PI * 0.58, absA);
            const footY = Math.min(fl, gh) - (j === 0 ? 4.5 : 10.5);
            wy = wy * (1.0 - footT) + footY * footT;
          }

          // Ring 0 exact collar contact: hug concrete outer sleeve at sOff = +8.8 cleanly down to floor
          if (j === 0) {
            const cA = Math.min(absA, thFloor);
            lat = signT * Math.sin(cA) * (rBase - 0.65);
            wy = aY + Math.cos(cA) * (rBase - 0.65);
            if (absA > thFloor) {
              const ft = sm(thFloor, Math.PI * 0.58, absA);
              wy = wy * (1.0 - ft) + (fl - 5.0) * ft;
            }
          }

          // Seamlessly blend outer mountain boundary (j = 6..10) below the terrain heightfield `gh`
          if (rg.tuck > 0.0) {
            const tuckTarget = gh - 3.8 * rg.tuck;
            const crownKeep = (j <= 7 && absA < 0.85) ? Math.max(aY + Math.cos(absA) * (hc.rIn + 6.0), tuckTarget) : tuckTarget;
            wy = wy * (1.0 - rg.tuck) + crownKeep * rg.tuck;
          }

          const wxFinal = fRow.pos.x + fRow.right.x * lat;
          const wzFinal = fRow.pos.z + fRow.right.z * lat;
          const idx = j * (NU + 1) + i;
          gridPos[idx * 3]     = wxFinal;
          gridPos[idx * 3 + 1] = wy;
          gridPos[idx * 3 + 2] = wzFinal;

          // Bright snow-draped alpine hill with crisp broken rocky outcrops around the collar (matching video f0035/f0039!)
          const snowVar = Math.sin(a * 4.2 + j * 0.58 + end * 1.7) * 0.30
            + Math.cos(a * 8.4 - j * 0.52) * 0.20;
          const benchSnow = Math.max(0, benchWave) * 0.30 * sm(1.5, 4.0, j);
          const flankSnow = sm(0.82, 1.32, absA) * 0.72 * sm(1.2, 3.0, j);
          gridLedge[idx] = j <= 1 ? -0.45 : Math.max(-0.35, Math.min(0.98, sm(1.4, 4.8, j) * 0.74 + benchSnow + flankSnow + snowVar));
        }
      }

      // Compute normals & emit triangles with verified outward winding (dir < 0 entry, dir > 0 exit)
      const nVerts = NV * (NU + 1);
      const smoothN = new Float32Array(nVerts * 3);
      const tris = [];
      for (let j = 0; j < NV - 1; j++) {
        for (let i = 0; i < NU; i++) {
          const a = j * (NU + 1) + i, b = a + 1, c = a + (NU + 1), d = c + 1;
          if (dir > 0) tris.push(a, c, b, b, c, d);
          else tris.push(a, b, c, b, d, c);
        }
      }
      for (let t = 0; t < tris.length; t += 3) {
        const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
        const e1x = gridPos[b] - gridPos[a], e1y = gridPos[b + 1] - gridPos[a + 1], e1z = gridPos[b + 2] - gridPos[a + 2];
        const e2x = gridPos[c] - gridPos[a], e2y = gridPos[c + 1] - gridPos[a + 1], e2z = gridPos[c + 2] - gridPos[a + 2];
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        smoothN[a] += nx; smoothN[a + 1] += ny; smoothN[a + 2] += nz;
        smoothN[b] += nx; smoothN[b + 1] += ny; smoothN[b + 2] += nz;
        smoothN[c] += nx; smoothN[c + 1] += ny; smoothN[c + 2] += nz;
      }
      for (let k = 0; k < nVerts; k++) {
        const o = k * 3;
        const nl = Math.hypot(smoothN[o], smoothN[o + 1], smoothN[o + 2]) || 1;
        smoothN[o] /= nl; smoothN[o + 1] /= nl; smoothN[o + 2] /= nl;
      }

      const spanY = Math.max(1, topY - baseY);
      for (let t = 0; t < tris.length; t += 3) {
        const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
        const a = i0 * 3, b = i1 * 3, c = i2 * 3;
        const e1x = gridPos[b] - gridPos[a], e1y = gridPos[b + 1] - gridPos[a + 1], e1z = gridPos[b + 2] - gridPos[a + 2];
        const e2x = gridPos[c] - gridPos[a], e2y = gridPos[c + 1] - gridPos[a + 1], e2z = gridPos[c + 2] - gridPos[a + 2];
        let fnx = e1y * e2z - e1z * e2y, fny = e1z * e2x - e1x * e2z, fnz = e1x * e2y - e1y * e2x;
        const fl = Math.hypot(fnx, fny, fnz);
        if (fl < 1e-6) continue;
        fnx /= fl; fny /= fl; fnz /= fl;

        for (const vi of [i0, i1, i2]) {
          const o = vi * 3;
          const vx = gridPos[o], vy = gridPos[o + 1], vz = gridPos[o + 2];
          const ringJ = Math.floor(vi / (NU + 1));
          // Crisp fractured blasted rock around the mouth (j=1..5), smooth alpine mountain slope blending seamlessly back (j=6..12)
          const fw = ringJ <= 5 ? 0.56 : 0.14;
          let nx = fnx * fw + smoothN[o] * (1 - fw);
          let ny = fny * fw + smoothN[o + 1] * (1 - fw);
          let nz = fnz * fw + smoothN[o + 2] * (1 - fw);
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;

          const gh = heightAt(vx, vz);
          // Keep relY tied strictly to height ABOVE terrain heightfield `gh` so the portal mountainside inherits the exact
          // mountain sun-shadow map `Lt.r` of the surrounding valley walls (seamless color/shadow continuity from 400 m -> 20 m!)
          const relY = Math.max(0, Math.min(0.18, (vy - gh) / 95.0));
          const ao = 0.68 + 0.32 * sm(-1.0, 9.0, vy - gh);
          const shade = 0.88 + 0.24 * (0.5 + 0.5 * Math.sin(vx * 0.065 - vz * 0.052 + vy * 0.04));
          outPos.push(vx, vy, vz);
          outNrm.push(nx, ny, nz);
          outRock.push(relY, gridLedge[vi], shade, ao);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNrm, 3));
  geo.setAttribute('aRock', new THREE.Float32BufferAttribute(outRock, 4));
  return geo;
}

export function createTerrain(ctx, course, heights, sky) {
  const R = ctx.renderer;
  const SIZE = heights.SIZE, N = heights.N;
  const sunDir = sky?.sunDir || calcSunDir(RUN_TOD, new THREE.Vector3()).normalize();

  const tH = new THREE.DataTexture(heights.data, N, N, THREE.RedFormat, THREE.FloatType);
  tH.minFilter = THREE.NearestFilter;
  tH.magFilter = THREE.NearestFilter;
  tH.wrapS = THREE.ClampToEdgeWrapping;
  tH.wrapT = THREE.ClampToEdgeWrapping;
  tH.generateMipmaps = false;
  tH.needsUpdate = true;

  const cf = heights.courseField;
  const corrBytes = new Uint8Array(cf.N * cf.N);
  for (let k = 0; k < cf.N * cf.N; k++) {
    const cl = cf.clear[k];
    const knd = cf.kind[cf.idx[k]];
    const c = (knd <= 2) ? Math.max(0, Math.min(1, (26 - cl) / 40)) : 0;
    corrBytes[k] = (c * 255) | 0;
  }
  const tCourse = new THREE.DataTexture(corrBytes, cf.N, cf.N, THREE.RedFormat, THREE.UnsignedByteType);
  tCourse.minFilter = THREE.LinearFilter;
  tCourse.magFilter = THREE.LinearFilter;
  tCourse.wrapS = THREE.ClampToEdgeWrapping;
  tCourse.wrapT = THREE.ClampToEdgeWrapping;
  tCourse.needsUpdate = true;

  const rtHC = makeRT(1024, 1024, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const rtN = makeRT(2048, 2048, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const rtL = makeRT(2048, 2048, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const rtRock = makeRT(1024, 1024, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 4 });
  rtRock.texture.wrapS = rtRock.texture.wrapT = THREE.RepeatWrapping;
  const rtSnow = makeRT(512, 512, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 2 });
  rtSnow.texture.wrapS = rtSnow.texture.wrapT = THREE.RepeatWrapping;

  // Pack spire, boulder, needle & pinnacle landmarks for analytic terrain shadow baking (zero runtime cost!)
  const lmShPos = Array.from({ length: 32 }, () => new THREE.Vector4());
  const lmShSize = Array.from({ length: 32 }, () => new THREE.Vector4());
  let lmShCount = 0;
  for (const lm of (course.landmarks || [])) {
    if (lmShCount >= 32) break;
    if (lm.type !== 'spire' && lm.type !== 'boulder' && lm.type !== 'needle' && lm.type !== 'pinnacle') continue;
    const [w, h] = lm.size || [30, 40];
    const gh = heights.heightAt(lm.pos.x, lm.pos.z);
    const baseY = lm.solid ? lm.pos.y : Math.max(lm.pos.y, gh);
    const r = lm.type === 'pinnacle' ? w * 0.56 : lm.type === 'needle' ? w * 0.52 : w * 0.5;
    const kindCode = lm.type === 'pinnacle' ? 2.0 : (lm.type === 'spire' || lm.type === 'needle' || (lm.type === 'boulder' && r >= 20)) ? 1.0 : 0.0;
    lmShPos[lmShCount].set(lm.pos.x, baseY, lm.pos.z, r);
    lmShSize[lmShCount].set(h, kindCode, 0, 0);
    lmShCount++;
  }

  const mHC = fsMaterial(COARSE_H_FRAG, { uRunH: { value: tH } });
  const mN = fsMaterial(NORM_FRAG, { uRunH: { value: tH } });
  const mRock = fsMaterial(ROCK_BAKE_FRAG, {});
  const mSnow = fsMaterial(SASTRUGI_BAKE_FRAG, {});
  const mL = fsMaterial(LIGHT_FRAG, {
    uRunH: { value: tH },
    uRunHC: { value: rtHC.texture },
    uBakeSun: { value: sunDir.clone() },
    uLmShCount: { value: lmShCount },
    uLmShPos: { value: lmShPos },
    uLmShSize: { value: lmShSize },
  });

  const prevRT = R.getRenderTarget();
  runPass(R, mHC, rtHC);
  runPass(R, mN, rtN);
  runPass(R, mRock, rtRock);
  runPass(R, mSnow, rtSnow);
  runPass(R, mL, rtL);
  R.setRenderTarget(prevRT);
  mHC.dispose(); mN.dispose(); mRock.dispose(); mSnow.dispose(); mL.dispose();

  const dummyArr = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); dummyArr.needsUpdate = true;
  const hasTD = !!ctx.U.uTD?.value;
  const uniforms = {
    ...ctx.U,
    uTD: hasTD ? ctx.U.uTD : { value: dummyArr },
    uHasTD: { value: hasTD ? 1 : 0 },
    uRunH: { value: tH },
    uRunN: { value: rtN.texture },
    uRunL: { value: rtL.texture },
    uRunRock: { value: rtRock.texture },
    uRunSnow: { value: rtSnow.texture },
    uRunHole: { value: heights.holeTexture },
    uRunCourse: { value: tCourse },
  };

  // ---- CDLOD 32x32 Instanced Mesh ----
  const geo = new THREE.InstancedBufferGeometry();
  const verts = [], indices = [];
  for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) verts.push(i, j, 0);
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const a = j * (GRID + 1) + i, b = a + 1, c = a + GRID + 1, d = c + 1;
    indices.push(a, d, b, a, c, d);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  const nodes = new Float32Array(MAXN * 4);
  const aN = new THREE.InstancedBufferAttribute(nodes, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aN', aN);
  geo.instanceCount = 0;

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: TERRAIN_VERT,
    fragmentShader: TERRAIN_FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 8;

  // ---- Min/Max Quadtree Pyramid ----
  const mn = [], mx = [];
  {
    let n = SIZE / LEAF;
    const step = N / n;
    let a = new Float32Array(n * n), b = new Float32Array(n * n);
    const hd = heights.data;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let lo = 1e9, hi = -1e9;
        const y0 = Math.max(0, j * step - 1), y1 = Math.min(N - 1, (j + 1) * step + 1);
        const x0 = Math.max(0, i * step - 1), x1 = Math.min(N - 1, (i + 1) * step + 1);
        for (let y = y0; y <= y1; y += 2) {
          const r = y * N;
          for (let x = x0; x <= x1; x += 2) {
            const h = hd[r + x];
            if (h < lo) lo = h;
            if (h > hi) hi = h;
          }
        }
        a[j * n + i] = lo - 2;
        b[j * n + i] = hi + 2;
      }
    }
    mn.push(a); mx.push(b);
    while (n > 1) {
      const m = n >> 1;
      const c = new Float32Array(m * m), d = new Float32Array(m * m);
      for (let j = 0; j < m; j++) {
        for (let i = 0; i < m; i++) {
          const k = 2 * j * n + 2 * i;
          c[j * m + i] = Math.min(a[k], a[k + 1], a[k + n], a[k + n + 1]);
          d[j * m + i] = Math.max(b[k], b[k + 1], b[k + n], b[k + n + 1]);
        }
      }
      mn.push(c); mx.push(d); a = c; b = d; n = m;
    }
  }

  const farGeo = buildFarRing(heights, sunDir);
  const farMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: FAR_VERT,
    fragmentShader: FAR_FRAG,
  });
  const farMesh = new THREE.Mesh(farGeo, farMat);
  farMesh.frustumCulled = false;
  farMesh.matrixAutoUpdate = false;
  farMesh.renderOrder = 12;

  const group = new THREE.Group();
  group.name = 'runTerrain';
  group.add(mesh, farMesh);

  // Drawn faceted rock landmarks (spires, boulders, needles, pinnacles, cliffs) + dedicated 3D tunnel portal cliffs
  const lmBuilt = buildLandmarkRocks(course, heights);
  const portalGeo = buildTunnelPortalRocks(course, heights);
  if (lmBuilt.geo.attributes.position.count > 0 || portalGeo.attributes.position.count > 0) {
    const lmMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: LANDMARK_VERT,
      fragmentShader: LANDMARK_FRAG,
    });
    if (lmBuilt.geo.attributes.position.count > 0) {
      const lmMesh = new THREE.Mesh(lmBuilt.geo, lmMat);
      lmMesh.name = 'runLandmarks';
      lmMesh.frustumCulled = false;
      lmMesh.matrixAutoUpdate = false;
      lmMesh.renderOrder = 9;
      group.add(lmMesh);
    }
    if (portalGeo.attributes.position.count > 0) {
      const portalMesh = new THREE.Mesh(portalGeo, lmMat);
      portalMesh.name = 'runTunnelPortals';
      portalMesh.frustumCulled = false;
      portalMesh.matrixAutoUpdate = false;
      portalMesh.renderOrder = 9;
      group.add(portalMesh);
    }
  }

  const bList = heights.boulders || [];
  let boulderCount = 0;
  let bGeo = null, bMesh = null, bInst1 = null, bInst2 = null, bA1 = null, bA2 = null, bSrc = null;
  if (bList.length > 0) {
    bGeo = buildBoulderGeo();
    boulderCount = bList.length;
    bSrc = new Float32Array(boulderCount * 7); // x, y, z, r, h, rot, maxD2
    for (let i = 0; i < boulderCount; i++) {
      const b = bList[i], o = i * 7;
      const maxD = Math.min(1850, 620 + b.r * 42);
      bSrc[o] = b.x; bSrc[o + 1] = b.y; bSrc[o + 2] = b.z; bSrc[o + 3] = b.r;
      bSrc[o + 4] = b.h; bSrc[o + 5] = b.rot; bSrc[o + 6] = maxD * maxD;
    }
    bInst1 = new Float32Array(boulderCount * 4);
    bInst2 = new Float32Array(boulderCount * 2);
    bA1 = new THREE.InstancedBufferAttribute(bInst1, 4).setUsage(THREE.DynamicDrawUsage);
    bA2 = new THREE.InstancedBufferAttribute(bInst2, 2).setUsage(THREE.DynamicDrawUsage);
    bGeo.setAttribute('aInst', bA1);
    bGeo.setAttribute('aInst2', bA2);
    bGeo.instanceCount = 0;
    const bMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: BOULDER_VERT,
      fragmentShader: BOULDER_FRAG,
    });
    bMesh = new THREE.Mesh(bGeo, bMat);
    bMesh.frustumCulled = false;
    bMesh.matrixAutoUpdate = false;
    bMesh.renderOrder = 9;
    group.add(bMesh);
  }

  const pl = new Float32Array(24), range = new Float32Array(LEVELS);
  let cx = 0, cy = 0, cz = 0, cnt = 0;
  const stats = { nodes: 0, boulders: boulderCount };

  function select(l, x, z, s) {
    const n = (SIZE / s) | 0;
    const ix = Math.round((x + SIZE * 0.5) / s);
    const iz = Math.round((z + SIZE * 0.5) / s);
    const k = iz * n + ix;
    const lo = mn[l][k], hi = mx[l][k];
    const x0 = x - cx, z0 = z - cz, y0 = lo - cy;
    const x1 = x0 + s, z1 = z0 + s, y1 = hi - cy;

    for (let p = 0; p < 24; p += 4) {
      const px = pl[p] > 0 ? x1 : x0;
      const py = pl[p + 1] > 0 ? y1 : y0;
      const pz = pl[p + 2] > 0 ? z1 : z0;
      if (pl[p] * px + pl[p + 1] * py + pl[p + 2] * pz + pl[p + 3] < 0) return;
    }

    const dx = Math.max(x0, 0, -x1), dy = Math.max(y0, 0, -y1), dz = Math.max(z0, 0, -z1);
    if (l === 0 || dx * dx + dy * dy + dz * dz >= range[l - 1] * range[l - 1]) {
      if (cnt < MAXN) {
        const o = cnt++ * 4;
        nodes[o] = x; nodes[o + 1] = z; nodes[o + 2] = s; nodes[o + 3] = range[l];
      }
      return;
    }

    const h = s * 0.5;
    const nx = cx > x + h, nz = cz > z + h;
    const ax = nx ? x + h : x, bx = nx ? x : x + h;
    const az = nz ? z + h : z, bz = nz ? z : z + h;
    select(l - 1, ax, az, h);
    select(l - 1, bx, az, h);
    select(l - 1, ax, bz, h);
    select(l - 1, bx, bz, h);
  }

  function update() {
    const c = ctx.U.uCamPos.value;
    const m = ctx.U.uViewProj.value.elements;
    cx = c.x; cy = c.y; cz = c.z;
    for (let i = 0; i < 3; i++) {
      for (let s = 0; s < 2; s++) {
        const o = (i * 2 + s) * 4, sg = s ? -1 : 1;
        for (let j = 0; j < 4; j++) pl[o + j] = m[3 + j * 4] + sg * m[i + j * 4];
        const inv = 1 / (Math.hypot(pl[o], pl[o + 1], pl[o + 2]) || 1);
        for (let j = 0; j < 4; j++) pl[o + j] *= inv;
      }
    }
    const detail = Math.max(0.75, ctx.q?.terrainDetail ?? 1.0);
    const baseRange = 295 * detail;
    for (let i = 0; i < LEVELS; i++) range[i] = baseRange * (1 << i);
    range[LEVELS - 1] = 1e9;

    cnt = 0;
    select(LEVELS - 1, -SIZE * 0.5, -SIZE * 0.5, SIZE);
    geo.instanceCount = cnt;
    aN.clearUpdateRanges();
    aN.addUpdateRange(0, cnt * 4);
    aN.needsUpdate = true;
    stats.nodes = cnt;

    if (bSrc) {
      let bn = 0;
      for (let i = 0; i < boulderCount; i++) {
        const o = i * 7;
        const dx = bSrc[o] - cx, dy = bSrc[o + 1] - cy, dz = bSrc[o + 2] - cz;
        if (dx * dx + dy * dy + dz * dz > bSrc[o + 6]) continue;
        const rad = Math.max(bSrc[o + 3], bSrc[o + 4]) * 1.45;
        let vis = true;
        for (let p = 0; p < 24; p += 4) {
          if (pl[p] * dx + pl[p + 1] * dy + pl[p + 2] * dz + pl[p + 3] < -rad) { vis = false; break; }
        }
        if (!vis) continue;
        const i4 = bn * 4, i2 = bn * 2;
        bInst1[i4] = bSrc[o]; bInst1[i4 + 1] = bSrc[o + 1]; bInst1[i4 + 2] = bSrc[o + 2]; bInst1[i4 + 3] = bSrc[o + 3];
        bInst2[i2] = bSrc[o + 4]; bInst2[i2 + 1] = bSrc[o + 5];
        bn++;
      }
      bGeo.instanceCount = bn;
      bMesh.visible = bn > 0;
      if (bn > 0) {
        bA1.clearUpdateRanges(); bA1.addUpdateRange(0, bn * 4); bA1.needsUpdate = true;
        bA2.clearUpdateRanges(); bA2.addUpdateRange(0, bn * 2); bA2.needsUpdate = true;
      }
    }
  }

  return {
    group,
    update,
    stats,
    textures: { tH, tN: rtN.texture, tL: rtL.texture, tHC: rtHC.texture },
  };
}
