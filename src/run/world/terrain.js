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
  vec3 n = normalize(n1 * 0.72 + n2 * 0.28);

  float avg1 = (hL1 + hR1 + hD1 + hU1) * 0.25;
  float avg2 = (hL2 + hR2 + hD2 + hU2) * 0.25;
  float hL3 = runHeightAt(xz - vec2(27.0, 0.0)), hR3 = runHeightAt(xz + vec2(27.0, 0.0));
  float hD3 = runHeightAt(xz - vec2(0.0, 27.0)), hU3 = runHeightAt(xz + vec2(0.0, 27.0));
  float avg3 = (hL3 + hR3 + hD3 + hU3) * 0.25;
  float curv = (hC - avg1) * 0.16 + (hC - avg2) * 0.09 + (hC - avg3) * 0.035;
  float cav = clamp(0.5 + curv * 0.35, 0.0, 1.0);
  o = vec4(n * 0.5 + 0.5, cav);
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
  return textureLod(uRunHC, uv, lod).r;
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
    float pen = clamp(1.0 - diff / max(t * 0.026, 2.2), 0.0, 1.0);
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
  float skyAO = clamp(1.0 - occ * 0.125 * 0.88, 0.34, 1.0);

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

// ---- Shared High-Contrast Alpine Snow & Cool Grey-Slate Rock Shading ----
const ALPINE_SHADE_GLSL = `
precision highp sampler2DArray;
uniform sampler2D uRunN, uRunL, uRunHole, uRunCourse;
uniform sampler2DArray uTD;
uniform vec3 uCamPos;
uniform float uHasTD;

vec4 tdSample(float layer, vec2 uv, vec2 dx, vec2 dy) {
  return uHasTD > 0.5 ? textureGrad(uTD, vec3(uv, layer), dx, dy) : vec4(0.5, 0.5, 0.5, 0.5);
}
vec4 tdSimple(float layer, vec2 uv) {
  return uHasTD > 0.5 ? texture(uTD, vec3(uv, layer)) : vec4(0.5, 0.5, 0.5, 0.5);
}

void shadeAlpine(vec3 wp, vec3 n0, float cav, float sunSh, float skyAO, float drift,
                 float dist, vec3 V, vec3 gX, vec3 gY, float px, float isCorridor,
                 out vec3 col, out float heat) {
  vec2 p = wp.xz;
  float steep = 1.0 - clamp(n0.y, 0.0, 1.0); // 0 = flat, 0.13 = 30 deg, 0.23 = 40 deg, 0.36 = 50 deg
  float fpNear = 1.0 - smoothstep(0.6, 5.0, px);
  float fpMid  = 1.0 - smoothstep(3.5, 22.0, px);

  vec4 nA = tdSimple(0.0, p / 4200.0);
  vec4 nB = tdSimple(0.0, p / 460.0 + 0.31);

  // ---- Cool Alpine Slate / Grey-Brown Broad-Faceted Rock (large facets & vertical ribs, zero mid-distance speckle!) ----
  vec3 rockCol = vec3(0.112, 0.108, 0.106);
  vec3 rockDN = vec3(0.0);
  float rockMask = 0.0;
  if ((steep > 0.07 || cav > 0.56) && (isCorridor < 0.92 || steep > 0.14)) {
    float wx = smoothstep(0.30, 0.70, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
    float topW = smoothstep(0.76, 0.90, n0.y);

    // Broad macro rock planes (~340x420 m) + tall vertical buttress ribs (~96x460 m): mip-filtered, crisp & calm at mid distance!
    vec4 rMacro, rRib;
    if (wx < 0.01) {
      rMacro = tdSample(1.0, wp.xy / vec2(340.0, 420.0), gX.xy / vec2(340.0, 420.0), gY.xy / vec2(340.0, 420.0));
      rRib   = tdSample(0.0, wp.xy / vec2(96.0, 460.0) + 0.19, gX.xy / vec2(96.0, 460.0), gY.xy / vec2(96.0, 460.0));
    } else if (wx > 0.99) {
      rMacro = tdSample(1.0, wp.zy / vec2(340.0, 420.0) + 0.43, gX.zy / vec2(340.0, 420.0), gY.zy / vec2(340.0, 420.0));
      rRib   = tdSample(0.0, wp.zy / vec2(96.0, 460.0) + 0.61, gX.zy / vec2(96.0, 460.0), gY.zy / vec2(96.0, 460.0));
    } else {
      rMacro = mix(
        tdSample(1.0, wp.xy / vec2(340.0, 420.0), gX.xy / vec2(340.0, 420.0), gY.xy / vec2(340.0, 420.0)),
        tdSample(1.0, wp.zy / vec2(340.0, 420.0) + 0.43, gX.zy / vec2(340.0, 420.0), gY.zy / vec2(340.0, 420.0)), wx);
      rRib = mix(
        tdSample(0.0, wp.xy / vec2(96.0, 460.0) + 0.19, gX.xy / vec2(96.0, 460.0), gY.xy / vec2(96.0, 460.0)),
        tdSample(0.0, wp.zy / vec2(96.0, 460.0) + 0.61, gX.zy / vec2(96.0, 460.0), gY.zy / vec2(96.0, 460.0)), wx);
    }
    rMacro = mix(rMacro, nB, topW);

    // Broad gently-tilted geological strata & vertical fluted ribs (matches f0020, f0106, f0172, f0182!)
    float sy = dot(wp, vec3(0.12, 1.0, -0.09)) + 55.0 * (nA.r - 0.5) + 18.0 * (nB.r - 0.5);
    float strata = sin(sy * 0.055 + rMacro.a * 2.1) * 0.5 + 0.5;
    float rib = smoothstep(0.18, 0.82, rRib.r * 0.64 + rMacro.b * 0.36);
    float facetTone = smoothstep(0.16, 0.84, rMacro.a * 0.60 + strata * 0.40);

    // Even grey-brown alpine granite/slate (calm albedo, form driven by lighting & broad facets, never salt-and-pepper!)
    vec3 rockDark  = vec3(0.052, 0.053, 0.059);
    vec3 rockMid   = vec3(0.118, 0.113, 0.109);
    vec3 rockWarm  = vec3(0.168, 0.155, 0.145);
    rockCol = mix(rockDark, rockMid, smoothstep(0.15, 0.85, rib * 0.58 + facetTone * 0.42));
    rockCol = mix(rockCol, rockWarm, smoothstep(0.52, 0.86, facetTone) * 0.42);
    rockCol *= mix(0.80, 1.14, smoothstep(0.16, 0.84, rib * 0.55 + rMacro.b * 0.45));

    // Broad chiseled facet & vertical-rib normal perturbation (attenuates cleanly with distance)
    vec2 dRock = (rMacro.xy - 0.5) * 0.92 + (rRib.xy - 0.5) * 0.62 * (0.35 + 0.65 * fpMid);
    rockDN = mix(mix(vec3(dRock.x, dRock.y * 0.55, 0.0), vec3(0.0, dRock.y * 0.55, dRock.x), wx), vec3(dRock.x * 0.5, 0.0, dRock.y * 0.5), topW);

    // Clean snow-on-ledges-and-gullies mask: driven by slope, terrain concavity/gullies & broad strata ledges (NO high-freq speckle!)
    float ledgeSnow = smoothstep(0.58, 0.86, strata + (rMacro.y - 0.5) * 0.32) * (1.0 - topW) * smoothstep(0.42, 0.14, steep);
    float gullySnow = smoothstep(0.50, 0.34, cav) * 0.34;
    float rockScore = steep * 1.54
      + (cav - 0.5) * 0.92
      + (nB.r - 0.5) * 0.18
      - (drift - 0.5) * 0.16
      - ledgeSnow * 0.38
      - gullySnow;
    float corrSuppress = isCorridor * (1.0 - smoothstep(0.14, 0.28, steep)) * 0.92;
    rockMask = smoothstep(0.38, 0.54, rockScore) * (1.0 - corrSuppress);
  }

  // ---- Tactile Wind-Packed Snow Surface (crisp sastrugi ripples & drifts at 10 m altitude!) ----
  vec3 snowN = n0;
  vec3 snowAlb = vec3(0.86, 0.89, 0.93);
  if (rockMask < 0.98) {
    mat2 wRot = mat2(0.84, 0.54, -0.54, 0.84);
    vec2 wpW = wRot * p;

    vec4 sMacro = tdSimple(6.0, wpW / vec2(210.0, 135.0));
    vec4 sMeso  = fpMid > 0.01 ? tdSimple(6.0, wpW / vec2(28.0, 13.0) + 0.23) : vec4(0.5);
    vec4 sFine  = fpNear > 0.01 ? tdSimple(6.0, wpW / vec2(5.2, 2.7) + 0.61) : vec4(0.5);

    vec2 sGrad = (sMacro.xy - 0.5) * 0.62
               + (sMeso.xy  - 0.5) * 1.05 * fpMid
               + (sFine.xy  - 0.5) * 0.95 * fpNear;
    vec2 sGradW = transpose(wRot) * sGrad;
    snowN = normalize(vec3(n0.x + sGradW.x * n0.y, n0.y, n0.z + sGradW.y * n0.y));

    float snowVar = 0.955 + 0.075 * (sMacro.b - 0.5) + 0.068 * (sMeso.b - 0.5) * fpMid + 0.048 * (sFine.b - 0.5) * fpNear;
    snowAlb *= snowVar;
    float edgeDust = smoothstep(0.15, 0.45, rockMask) * (1.0 - rockMask);
    snowAlb = mix(snowAlb, vec3(0.64, 0.67, 0.72), edgeDust * 0.30);
  }
  vec3 rockN = normalize(vec3(n0.x + rockDN.x, max(0.05, n0.y + rockDN.y * 0.65), n0.z + rockDN.z));

  vec3 alb = mix(snowAlb, rockCol, rockMask);
  vec3 N = normalize(mix(snowN, rockN, rockMask));

  // ---- High-Contrast Alpine Lighting for Low 16 deg Winter Sun (map.md palette!) ----
  // Neutralize low-sun yellow Rayleigh shift so sunlit snow reads crisp bright off-white (#C9CED6, .80-.90 luma)
  // while shadows drop sharply into saturated cool steel-blue (#313C54-#425778)!
  vec3 rawKey = atmoKeyLight(wp) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(wp);
  float ndl = max(dot(N, uKeyDir), 0.0);
  // Subtle grazing snow wrap so flat sunlit snow at 16 deg stays bright (~.82-.86) while slopes modulate cleanly up to .91
  float litDiff = mix(ndl, pow(ndl, 0.80) * 1.18, 1.0 - rockMask);
  float microSh = mix(1.0, smoothstep(-0.08, 0.22, dot(n0, uKeyDir)), 0.85);
  float sh = sunSh * microSh;

  // Saturated steel-blue alpine sky ambient in shade (#313C54-#425778)
  vec3 ambSky = atmoAmbient(N) * vec3(0.68, 0.94, 1.46) * skyAO;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * (0.040 + 0.068 * (1.0 - skyAO)) * (1.0 - rockMask * 0.72);

  col = alb * (key * (litDiff * sh) + ambSky + bounce);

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
    col += key * pow(max(dot(N, H), 0.0), 18.0) * 0.04 * sh * rockMask;
  }

  // ---- Layered Alpine Atmospheric Haze (map.md Sec 4.2: sharp <700 m, cool #8DABC9 at 2-4 km, pale mist #C7C7CE past 5 km) ----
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

  vec4 Nt = texture(uRunN, uv);
  vec3 n0 = normalize(Nt.xyz * 2.0 - 1.0);
  vec4 Lt = texture(uRunL, uv);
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
uniform sampler2D uRunL;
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

  // Even grey-brown alpine granite boulders (calm lower-frequency facets, no mid-distance speckle!)
  float wx = smoothstep(0.3, 0.7, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
  vec2 uvFace = mix(vW.xy, vW.zy, wx);
  vec4 rTex = uHasTD > 0.5 ? texture(uTD, vec3(uvFace / vec2(58.0, 78.0), 1.0)) : vec4(0.5);
  float strata = sin(vW.y * 0.24 + rTex.a * 2.2) * 0.5 + 0.5;
  vec3 rockAlb = mix(vec3(0.052, 0.053, 0.059), vec3(0.132, 0.126, 0.121), smoothstep(0.18, 0.82, rTex.a * 0.62 + strata * 0.38));
  rockAlb *= 0.82 + 0.32 * rTex.b;

  // Crisp bright white snow cap resting on top crown & upper shelves
  float snowNoise = (rTex.b - 0.5) * 0.16;
  float snowCap = smoothstep(0.44, 0.64, n0.y + snowNoise + smoothstep(0.32, 0.85, vObj.y) * 0.24);
  vec3 snowAlb = vec3(0.86, 0.89, 0.93);

  float baseAO = mix(0.60, 1.0, smoothstep(-0.35, 0.28, vObj.y));

  vec3 N = normalize(n0 + vec3(rTex.x - 0.5, 0.0, rTex.y - 0.5) * (1.0 - snowCap * 0.75) * 0.50);
  vec3 alb = mix(rockAlb, snowAlb, snowCap);
  vec3 rawKey = atmoKeyLight(vW) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(vW);
  float ndl = max(dot(N, uKeyDir), 0.0);
  float litDiff = mix(ndl, pow(ndl, 0.80) * 1.18, snowCap);
  float sh = Lt.r * smoothstep(-0.05, 0.18, dot(n0, uKeyDir));
  vec3 amb = atmoAmbient(N) * vec3(0.68, 0.94, 1.46) * Lt.g * baseAO;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * 0.048;

  vec3 col = alb * (key * (litDiff * sh) + amb + bounce);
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

// ---- Faceted Alpine Landmark Rock Shader (spires, boulders, needles, pinnacles, cliffs) ----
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
uniform sampler2D uRunL;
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

  // Large-facet vertical-ribbed alpine grey-brown granite/slate (matches ALPINE_SHADE_GLSL, zero mid-distance speckle!)
  float wx = smoothstep(0.28, 0.72, abs(n0.x) / (abs(n0.x) + abs(n0.z) + 1e-4));
  vec2 uvFace = mix(vW.xy, vW.zy, wx);
  vec4 rBlock = uHasTD > 0.5 ? texture(uTD, vec3(uvFace / vec2(155.0, 215.0), 1.0)) : vec4(0.5);
  vec4 rRib   = uHasTD > 0.5 ? texture(uTD, vec3(uvFace / vec2(52.0, 185.0) + 0.31, 0.0)) : vec4(0.5);

  // Broad tilted cleavage strata + tall vertical buttress ribs
  float strata = sin(dot(vW, vec3(0.05, 0.13, -0.04)) + rBlock.a * 2.6) * 0.5 + 0.5;
  float rib = smoothstep(0.18, 0.82, rRib.r * 0.62 + rBlock.b * 0.38);
  float facetTone = smoothstep(0.18, 0.82, rBlock.a * 0.60 + strata * 0.40);

  vec3 rockDark = vec3(0.050, 0.051, 0.057);
  vec3 rockMid  = vec3(0.118, 0.112, 0.108);
  vec3 rockWarm = vec3(0.168, 0.155, 0.145);
  vec3 rockAlb = mix(rockDark, rockMid, smoothstep(0.15, 0.85, rib * 0.58 + facetTone * 0.42));
  rockAlb = mix(rockAlb, rockWarm, smoothstep(0.52, 0.86, facetTone) * 0.40);
  rockAlb *= vRock.z * mix(0.80, 1.12, rib * 0.55 + rBlock.b * 0.45);

  // Broad triplanar facet normal perturbation
  vec2 dR = (rBlock.xy - 0.5) * 0.85 + (rRib.xy - 0.5) * 0.55;
  vec3 dn = mix(vec3(dR.x, dR.y * 0.45, 0.0), vec3(0.0, dR.y * 0.45, dR.x), wx);
  vec3 rockN = normalize(n0 + dn);

  // Clean snow on upward-facing ledges, gullies & actual ground-height contact collar (no noisy speckle!)
  float snowBreak = (rRib.g - 0.5) * 0.24 + (rBlock.a - 0.5) * 0.18;
  float ledgeMask = smoothstep(0.46, 0.62, rockN.y + vRock.y * 0.18 + snowBreak);
  float baseDrift = smoothstep(0.84, 0.56, vRock.w) * smoothstep(-0.35, 0.35, n0.y + 0.35 + snowBreak * 0.40);
  float snowMask = clamp(max(ledgeMask, baseDrift * 0.94), 0.0, 1.0);
  vec3 snowAlb = vec3(0.86, 0.89, 0.93);

  vec3 N = normalize(mix(rockN, n0, snowMask * 0.72));
  vec3 alb = mix(rockAlb, snowAlb, snowMask);
  vec3 rawKey = atmoKeyLight(vW) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(vW);
  float ndl = max(dot(N, uKeyDir), 0.0);
  float litDiff = mix(ndl, pow(ndl, 0.80) * 1.18, snowMask);
  float groundSh = mix(Lt.r, 1.0, smoothstep(0.06, 0.42, vRock.x));
  float sh = groundSh * smoothstep(-0.10, 0.16, dot(n0, uKeyDir));
  vec3 amb = atmoAmbient(N) * vec3(0.68, 0.94, 1.46) * mix(Lt.g, 1.0, vRock.x * 0.35) * vRock.w;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * (0.042 + 0.025 * snowMask);

  vec3 col = alb * (key * (litDiff * sh) + amb + bounce);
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

// ---- Build Seamless Far Ring of Alpine Ranges (6.1 km -> 58 km) ----
function buildFarRing(heights, sunDir) {
  const SEGS = 192, RINGS = 44;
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
    let s = 0, a = 0.55, w = 1.0;
    for (let i = 0; i < 4; i++) {
      let n = 1.0 - Math.abs(vn(x, z) * 2 - 1);
      n = n * n * w;
      w = Math.min(1, Math.max(0.2, n * 1.6));
      s += n * a;
      const nx = x * 1.75 - z * 1.05, nz = x * 1.05 + z * 1.75;
      x = nx + 17.3; z = nz - 11.7; a *= 0.48;
    }
    return s;
  };

  const farH = (x, z, ringT) => {
    const hEdge = heights.heightAt(x, z);
    if (ringT <= 0.001) return hEdge - 1.5;
    const r = Math.hypot(x, z);
    const blend = Math.min(1, ringT * 3.5);
    const smoothB = blend * blend * (3 - 2 * blend);
    const rangeWave = 0.55 + 0.45 * Math.sin(r * 0.00048 + vn(x * 0.00011, z * 0.00011) * 4.2);
    const peaks = ridge(x * 0.00016 + 2.1, z * 0.00016 - 3.7);
    const teeth = ridge(x * 0.00042 - 5.4, z * 0.00042 + 1.9);
    const taper = 1.0 - Math.pow(Math.max(0, (r - 34000) / 24000), 1.6);
    const base = heights.minH;
    const farElev = base + (peaks * 1650 + teeth * 540) * rangeWave * Math.max(0.04, taper);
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
  const base = new THREE.IcosahedronGeometry(1.0, 1);
  const p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Natural weathered alpine granite monolith (broader grounded base, gently fractured dome crown holding snow!)
    const f1 = Math.sin(x * 2.6 + z * 2.1) * Math.cos(y * 2.3 - x * 1.6);
    const f2 = Math.cos(x * 4.8 - z * 3.9 + y * 2.7);
    const s = 0.88 + 0.11 * f1 + 0.05 * f2;
    x *= s * (y < 0 ? 1.26 : 1.0 - y * 0.24);
    z *= s * (y < 0 ? 1.20 : 1.0 - y * 0.20);
    y = y * s * (y > 0 ? 0.86 : 0.72);
    p.setXYZ(i, x, y, z);
  }
  base.computeVertexNormals();
  const inst = new THREE.InstancedBufferGeometry();
  inst.index = base.index;
  inst.attributes.position = base.attributes.position;
  inst.attributes.normal = base.attributes.normal;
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

export function buildLandmarkRocks(course, heights) {
  const landmarks = course.landmarks || [];
  const heightAt = heights?.heightAt || ((x, z) => 0);

  const outPos = [];
  const outNrm = [];
  const outRock = []; // relY, ledgeHint, facetShade, baseAO
  const records = [];

  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  function emitMesh(lm, verts, indices, baseY, topY, ledgeArr) {
    const nv = verts.length / 3;
    const smoothN = new Float32Array(nv * 3);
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

    const triStart = outPos.length / 9;
    const spanY = Math.max(1, topY - baseY);
    let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;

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
        if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
        if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;

        let nx = fnx * 0.16 + smoothN[o] * 0.84;
        let ny = fny * 0.16 + smoothN[o + 1] * 0.84;
        let nz = fnz * 0.16 + smoothN[o + 2] * 0.84;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        const relY = Math.max(0, Math.min(1, (vy - baseY) / spanY));
        const gh = heightAt(vx, vz);
        const ao = 0.56 + 0.44 * sm(-1.0, 9.0, vy - gh);
        const lh = ledgeArr ? ledgeArr[vi] : sm(0.32, 0.72, ny);
        // Smooth world-space geological value modulation (zero low-poly triangle faceting!)
        const facetShade = 0.88 + 0.24 * (0.5 + 0.5 * Math.sin(vx * 0.065 - vz * 0.052 + vy * 0.04));

        outPos.push(vx, vy, vz);
        outNrm.push(nx, ny, nz);
        outRock.push(relY, lh, facetShade, ao);
      }
    }
    const triCount = outPos.length / 9 - triStart;
    records.push({ landmark: lm, triStart, triCount, bounds: { minX, minY, minZ, maxX, maxY, maxZ } });
  }

  // Reusable subdivided icosahedron template for boulders (detail=6 -> 980 tris, smooth sculpted silhouette)
  const ico3 = new THREE.IcosahedronGeometry(1.0, 6);
  const icoPos = ico3.attributes.position;
  const icoIdx = ico3.index ? Array.from(ico3.index.array) : Array.from({ length: icoPos.count }, (_, i) => i);
  const icoVerts = [];
  for (let i = 0; i < icoPos.count; i++) icoVerts.push(icoPos.getX(i), icoPos.getY(i), icoPos.getZ(i));

  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    const type = lm.type;
    if (type !== 'spire' && type !== 'boulder' && type !== 'needle' && type !== 'pinnacle' && type !== 'cliff') continue;

    let seed = ((li + 1) * 2654435761) >>> 0;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

    const p = lm.pos;
    const [w, h, dLen] = lm.size || [40, 60, 40];

    if (type === 'spire') {
      // Solid cone (base radius w/2, height h, +1.5 m sdf margin in collide.js)
      // Must strictly cover the solid cone and stick out by at most 2.0 m!
      const r = w * 0.5;
      const L = Math.hypot(r, h);
      const segU = 32, segV = 18;
      const minM = Math.max(0.42, r * (1 - Math.cos(Math.PI / segU)) + 0.22);
      const maxM = 1.88;
      const ph1 = rnd() * 6.283, ph2 = rnd() * 6.283, ph3 = rnd() * 6.283;
      const ribN1 = 5 + Math.floor(rnd() * 3), ribN2 = 9 + Math.floor(rnd() * 4);

      const verts = [];
      const ledgeArr = [];
      const indices = [];

      // Rings from v = -14 (underground skirt) up to tip shoulder, plus apex vertex
      const vVals = [-14.0];
      for (let j = 0; j <= segV; j++) {
        const t = j / segV;
        vVals.push(t * (h + 1.15));
      }
      const nRings = vVals.length;
      const tipShoulderV = h - 1.5 * r / L;

      for (let j = 0; j < nRings; j++) {
        const v0 = vVals[j];
        const t = Math.max(0, Math.min(1, v0 / h));
        for (let i = 0; i < segU; i++) {
          const th = (i / segU) * Math.PI * 2;
          const ct = Math.cos(th), st = Math.sin(th);

          // Angular vertical cleavage ribs + horizontal strata shelves
          const rib1 = Math.abs(Math.cos(ribN1 * 0.5 * th + ph1 + t * 0.65));
          const rib2 = Math.abs(Math.sin(ribN2 * 0.5 * th + ph2 - t * 1.15));
          const shelf = 0.5 + 0.5 * Math.sin(t * 19.0 + ph3 + rib1 * 1.6);
          const frac = Math.max(0, Math.min(1, rib1 * 0.55 + rib2 * 0.25 + shelf * 0.20));
          const targetOff = minM + frac * (maxM - minM);

          let rSolid;
          if (v0 > tipShoulderV) {
            rSolid = Math.sqrt(Math.max(0.02, 1.5 * 1.5 - (v0 - h) * (v0 - h)));
          } else {
            rSolid = r * (1 - v0 / h) + 1.5 * L / h;
          }
          let vx = p.x + ct * (rSolid + targetOff);
          let vy = p.y + v0;
          let vz = p.z + st * (rSolid + targetOff);

          // Exact cone SDF clamp so every vertex strictly satisfies minM <= sdf <= maxM!
          for (let it = 0; it < 2; it++) {
            const s = lmConeSdf(p.x, p.y, p.z, r, h, vx, vy, vz);
            if (s.d < minM) {
              const push = minM - s.d;
              vx += s.nx * push; vy += s.ny * push; vz += s.nz * push;
            } else if (s.d > maxM) {
              const pull = s.d - maxM;
              vx -= s.nx * pull; vy -= s.ny * pull; vz -= s.nz * pull;
            }
          }
          verts.push(vx, vy, vz);
          ledgeArr.push(shelf * 0.45 + sm(0.75, 1.0, t) * 0.35);
        }
      }
      // Apex vertex right at tip + 1.5 + 1.25 m (exact coneSdf = 1.25 m)
      const apexIdx = nRings * segU;
      verts.push(p.x, p.y + h + 1.5 + 1.25, p.z);
      ledgeArr.push(0.85);

      for (let j = 0; j < nRings - 1; j++) {
        for (let i = 0; i < segU; i++) {
          const iNext = (i + 1) % segU;
          const a = j * segU + i, b = j * segU + iNext;
          const c = (j + 1) * segU + i, d = (j + 1) * segU + iNext;
          indices.push(a, c, b, b, c, d);
        }
      }
      const topRing = (nRings - 1) * segU;
      for (let i = 0; i < segU; i++) {
        indices.push(topRing + i, apexIdx, topRing + ((i + 1) % segU));
      }
      emitMesh(lm, verts, indices, p.y, p.y + h + 2.75, ledgeArr);

    } else if (type === 'boulder') {
      const r = w * 0.5;
      const isSolid = !!lm.solid;
      const gh = heightAt(p.x, p.z);
      const baseY = isSolid ? p.y : Math.max(p.y, gh);
      const cx = p.x, cy = baseY + h - r, cz = p.z;

      // 8 cleavage planes for sharp angular granite blocks/ridges (not a smooth round sphere!)
      const planes = [];
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * 6.283 + (rnd() - 0.5) * 0.55;
        const el = (k < 5 ? (rnd() - 0.4) * 0.75 : 0.55 + rnd() * 0.45);
        planes.push([Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el), rnd() * 6.283]);
      }

      const minM = isSolid ? Math.max(0.32, r * 0.006 + 0.24) : 0.0;
      const maxM = isSolid ? 1.88 : r * 0.28;
      const verts = [];
      const ledgeArr = [];
      const nv = icoVerts.length / 3;

      for (let i = 0; i < nv; i++) {
        const ux = icoVerts[i * 3], uy = icoVerts[i * 3 + 1], uz = icoVerts[i * 3 + 2];
        // Polyhedral cleavage: take max projection onto angled fracture planes -> flat-sided faceted crag!
        let maxPl = 0, ridgeAcc = 0;
        for (let k = 0; k < 8; k++) {
          const pl = planes[k];
          const dp = ux * pl[0] + uy * pl[1] + uz * pl[2];
          if (dp > maxPl) maxPl = dp;
          ridgeAcc += Math.pow(Math.max(0, 1.0 - Math.abs(dp) * 2.2), 1.6) * 0.24;
        }
        // Flat facets sit near minM, angular ridges/corners push cleanly out to maxM
        const facet = Math.max(0, Math.min(1, (1.0 - maxPl) * 2.6));
        const strata = Math.abs(Math.sin(uy * 7.5 + planes[0][3] + ux * 1.4));
        const frac = Math.max(0, Math.min(1, facet * 0.58 + ridgeAcc * 0.27 + strata * 0.15));

        let R = r + minM + frac * (maxM - minM);
        let vx = cx + ux * R;
        let vy = cy + uy * R;
        let vz = cz + uz * R;

        // Non-solid hillside boulders flare down slightly below ground so they never float on slopes
        if (!isSolid && uy < -0.15) {
          const minFoot = Math.min(gh, heightAt(cx + ux * r, cz + uz * r));
          vy = Math.min(vy, minFoot - 6.0);
          vx = cx + ux * R * 1.15;
          vz = cz + uz * R * 1.15;
        }
        verts.push(vx, vy, vz);
        ledgeArr.push(sm(0.38, 0.78, uy) * 0.42 + (1.0 - strata) * 0.18);
      }
      emitMesh(lm, verts, icoIdx, baseY, baseY + h + maxM, ledgeArr);

    } else if (type === 'needle' || type === 'pinnacle') {
      const isPin = type === 'pinnacle';
      const gh = heightAt(p.x, p.z);
      const rBase = w * (isPin ? 0.68 : 0.62);
      const minFoot = Math.min(
        gh,
        heightAt(p.x + rBase, p.z), heightAt(p.x - rBase, p.z),
        heightAt(p.x, p.z + rBase), heightAt(p.x, p.z - rBase)
      );
      const bottomY = Math.min(p.y, minFoot) - (isPin ? 38 : 26);
      // Pinnacle top meets station base (p.y + h) or terrain if higher; needle rises h above max(p.y, gh)
      const topY = isPin ? Math.max(p.y + h, gh) : Math.max(p.y, gh) + h;
      const totalH = Math.max(30, topY - bottomY);

      const segU = 24, segV = 14;
      const ph1 = rnd() * 6.283, ph2 = rnd() * 6.283, ph3 = rnd() * 6.283;
      const tiltX = isPin ? 0 : (rnd() - 0.5) * w * 0.18;
      const tiltZ = isPin ? 0 : (rnd() - 0.5) * w * 0.18;

      const verts = [];
      const ledgeArr = [];
      const indices = [];

      for (let j = 0; j <= segV; j++) {
        const t = j / segV;
        const vy = bottomY + t * totalH;
        // Pinnacle tapers to a rugged summit table (~0.36 * w) to support the Summit Station!
        // Needle tapers to a dramatic jagged alpine tooth!
        const profile = isPin
          ? (1.0 - 0.48 * Math.pow(t, 0.78)) * (1.0 + 0.08 * Math.sin(t * 14.0))
          : Math.pow(1.0 - t * 0.96, 0.85);
        for (let i = 0; i < segU; i++) {
          const th = (i / segU) * Math.PI * 2;
          const rib = 0.82 + 0.24 * Math.abs(Math.cos(th * 3.5 + ph1 + t * 0.8))
            + 0.14 * Math.abs(Math.sin(th * 6.0 + ph2 - t * 1.4));
          const stepLedge = isPin ? (0.94 + 0.08 * Math.sin(t * 22.0 + ph3)) : (0.92 + 0.10 * Math.sin(t * 18.0 + ph3));
          const rad = rBase * profile * rib * stepLedge;
          const vx = p.x + Math.cos(th) * rad + tiltX * t * t;
          const vz = p.z + Math.sin(th) * rad + tiltZ * t * t;
          verts.push(vx, vy, vz);
          ledgeArr.push((isPin && j >= segV - 1) ? 0.95 : sm(0.65, 1.0, Math.sin(t * 20.0 + ph3) * 0.5 + 0.5) * 0.45);
        }
      }
      const capCenterIdx = (segV + 1) * segU;
      verts.push(p.x + tiltX, topY + (isPin ? 0.1 : 3.5), p.z + tiltZ);
      ledgeArr.push(isPin ? 0.95 : 0.75);

      for (let j = 0; j < segV; j++) {
        for (let i = 0; i < segU; i++) {
          const iNext = (i + 1) % segU;
          const a = j * segU + i, b = j * segU + iNext;
          const c = (j + 1) * segU + i, d = (j + 1) * segU + iNext;
          indices.push(a, c, b, b, c, d);
        }
      }
      const topRing = segV * segU;
      for (let i = 0; i < segU; i++) {
        indices.push(topRing + i, capCenterIdx, topRing + ((i + 1) % segU));
      }
      emitMesh(lm, verts, indices, Math.max(p.y, gh), topY, ledgeArr);

    } else if (type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      // Towering sheer vertical faceted rock wall hugging the course along s0..s1 at halfW(s) + offset (f0106!)
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const side = lm.side || 1;
      const off = lm.offset ?? 12;
      const cW = w || 110, cH = h || 300;
      const cols = Math.max(16, Math.ceil(len / 20));
      const rows = 10; // rows 0..rows-2 = vertical cliff face, rows-1..rows = snow-capped top ledge tucking into mountain
      const f = course.frame();

      const verts = [];
      const ledgeArr = [];
      const indices = [];

      for (let rIdx = 0; rIdx <= rows; rIdx++) {
        const vt = rIdx / (rows - 1); // 0..1 along vertical face; rIdx === rows is back ledge
        const isBackCap = rIdx === rows;
        for (let cIdx = 0; cIdx <= cols; cIdx++) {
          const u = cIdx / cols;
          const s = lm.s0 + u * len;
          course.at(s, f);
          const endT = sm(0.0, 0.12, u) * sm(0.0, 0.12, 1.0 - u);

          // Irregular fractured vertical buttresses + stepped strata ledges (matches f0106!)
          const ribA = Math.abs(Math.sin(s * 0.017 + 0.7)) * 0.6 + Math.abs(Math.cos(s * 0.043 - 1.9)) * 0.4;
          const ribB = Math.sin(s * 0.0085 + 2.1) * 0.5 + 0.5;
          const ribC = Math.abs(Math.sin(s * 0.097 + vt * 1.4 - 0.5));
          const strataStep = Math.sin(vt * 11.0 + ribB * 3.2 + ribA * 1.5) * 0.5 + 0.5;
          // Strictly >= off + 1.5 so rock never pokes into the flight corridor!
          const faceLatOff = off + 2.0 + (ribB * 22.0 + ribA * 14.0 + ribC * 5.0) * (1.0 - vt * 0.18) + strataStep * 4.5 + (1.0 - endT) * 38.0;
          const latDist = f.halfW + (isBackCap ? faceLatOff + cW * 1.25 : faceLatOff + vt * 28.0);

          const wx = f.pos.x + f.right.x * side * latDist;
          const wz = f.pos.z + f.right.z * side * latDist;
          const gh = heightAt(wx, wz);

          const crestH = f.floor + cH * endT * (0.78 + 0.24 * ribB + 0.14 * ribA);
          let wy;
          if (rIdx === 0) {
            wy = Math.min(f.floor, gh) - 28.0;
          } else if (isBackCap) {
            wy = Math.max(crestH - 4.0, gh - 14.0);
          } else {
            const baseFace = Math.min(f.floor, gh) - 6.0;
            wy = baseFace + (crestH - baseFace) * vt;
          }
          verts.push(wx, wy, wz);
          ledgeArr.push(isBackCap || rIdx === rows - 1 ? 0.96 : strataStep * 0.30);
        }
      }

      const stride = cols + 1;
      for (let rIdx = 0; rIdx < rows; rIdx++) {
        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const a = rIdx * stride + cIdx;
          const b = a + 1;
          const c = a + stride;
          const d = c + 1;
          // Side +1 (right cliff): face looks toward -right (outward = up x tan = (c-a) x (b-a))
          if (side > 0) indices.push(a, c, b, b, c, d);
          else indices.push(a, b, c, b, d, c);
        }
      }
      emitMesh(lm, verts, indices, p.y, p.y + cH, ledgeArr);
    }
  }

  ico3.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNrm, 3));
  geo.setAttribute('aRock', new THREE.Float32BufferAttribute(outRock, 4));
  return { geo, records };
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
    const kindCode = lm.type === 'pinnacle' ? 2.0 : (lm.type === 'spire' || lm.type === 'needle') ? 1.0 : 0.0;
    lmShPos[lmShCount].set(lm.pos.x, baseY, lm.pos.z, r);
    lmShSize[lmShCount].set(h, kindCode, 0, 0);
    lmShCount++;
  }

  const mHC = fsMaterial(COARSE_H_FRAG, { uRunH: { value: tH } });
  const mN = fsMaterial(NORM_FRAG, { uRunH: { value: tH } });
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
  runPass(R, mL, rtL);
  R.setRenderTarget(prevRT);
  mHC.dispose(); mN.dispose(); mL.dispose();

  const dummyArr = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1); dummyArr.needsUpdate = true;
  const hasTD = !!ctx.U.uTD?.value;
  const uniforms = {
    ...ctx.U,
    uTD: hasTD ? ctx.U.uTD : { value: dummyArr },
    uHasTD: { value: hasTD ? 1 : 0 },
    uRunH: { value: tH },
    uRunN: { value: rtN.texture },
    uRunL: { value: rtL.texture },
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

  // Drawn faceted rock landmarks (spires, boulders, needles, pinnacles, cliffs) in 1 draw call
  const lmBuilt = buildLandmarkRocks(course, heights);
  if (lmBuilt.geo.attributes.position.count > 0) {
    const lmMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      vertexShader: LANDMARK_VERT,
      fragmentShader: LANDMARK_FRAG,
    });
    const lmMesh = new THREE.Mesh(lmBuilt.geo, lmMat);
    lmMesh.name = 'runLandmarks';
    lmMesh.frustumCulled = false;
    lmMesh.matrixAutoUpdate = false;
    lmMesh.renderOrder = 9;
    group.add(lmMesh);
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
