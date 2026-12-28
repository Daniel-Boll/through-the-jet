// Alpine snow-fir forest (owner: WP3).
// createForest(ctx, course, heights, terrain?, sky?) -> { group, update(dt), count }
// - Tens of thousands of high-contrast snow-laden alpine firs generated on CPU around ANY course
// - Denser in clustered groves on sunlit valley floors, thinning up slopes, NEVER inside the flight corridor
// - 3 true 3D LODs (near tiered star-whorl spruce ~110 tris, mid 3-tier ~24 tris, far crossed spire card 4 tris)
// - Dedicated instanced directional blue shadow pass draped on sunlit snow (preserves MRT oData!)
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { RUN_HEIGHT_GLSL } from './terrain.js';

const TILE = 192; // 192 m spatial cull tiles (64x64 across 12,288 m)
const MAX_L0 = 3200;
const MAX_L1 = 9000;
const MAX_L2 = 20000;
const MAX_SH = 8000;

const D_L0 = 190;
const D_L1 = 720;
const D_L2 = 2600;
const D_SH = 700;

// ---- Procedural Alpine Snow-Spruce Geometry Builders ----
// Encodes crisp snow-on-upper-boughs vs dark charcoal-spruce undersides & inner recesses across EVERY LOD!
function buildSpruceGeo(tiers, points, withUnderside) {
  const pos = [], nrm = [], atr = [], idx = [];
  const pushV = (x, y, z, nx, ny, nz, snow, h, ao) => {
    const l = Math.hypot(nx, ny, nz) || 1;
    pos.push(x, y, z); nrm.push(nx / l, ny / l, nz / l); atr.push(snow, h, ao);
    return (pos.length / 3) - 1;
  };

  // Dark spruce trunk base (visible up close at 15 m!)
  if (withUnderside) {
    const segs = 5, r0 = 0.16, r1 = 0.08, yTop = 0.22;
    const base = pos.length / 3;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      pushV(ca * r0, -0.08, sa * r0, ca, 0.0, sa, 0.0, 0.0, 0.30);
      pushV(ca * r1, yTop, sa * r1, ca, 0.0, sa, 0.0, yTop, 0.28);
    }
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2, b = base + ((i + 1) % segs) * 2;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }

  const ringVerts = points * 2;
  for (let t = 0; t < tiers; t++) {
    const f = t / tiers;
    const yApex = 0.28 + (f + 1 / tiers) * 0.72;
    const yRim = 0.08 + f * 0.76;
    const rOuter = (1.0 - f * 0.85) * (1.0 + 0.08 * Math.sin(t * 2.3));
    const rInner = rOuter * 0.42;
    const twist = t * 0.78;

    // Upper snow-blanketed whorl crown: snow rests on the upper crown & outer upper bough ledges,
    // while outer drooping fringes & inner grooves stay stark dark spruce-green (exact reference pagoda contrast!)
    const apexIdx = pushV(0, yApex, 0, 0, 1, 0, 0.86 + 0.14 * f, yApex, 0.65 + 0.35 * f);
    const ringStart = pos.length / 3;

    for (let i = 0; i < ringVerts; i++) {
      const isTip = (i & 1) === 0;
      const ang = (i / ringVerts) * Math.PI * 2 + twist;
      const r = isTip ? rOuter : rInner;
      const droop = isTip ? -0.052 * (1 - f * 0.5) : 0.015;
      const y = yRim + droop;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      // Lower bough rim tips hang dark green below the snow cap; top tiers hold heavier snow
      const snow = isTip ? (0.28 + 0.34 * f) : (0.04 + 0.10 * f);
      const ao = isTip ? (0.56 + 0.38 * f) : (0.20 + 0.22 * f);
      pushV(ca * r, y, sa * r, ca * 0.72, 0.62, sa * 0.72, snow, y, ao);
    }

    for (let i = 0; i < ringVerts; i++) {
      const a = ringStart + i, b = ringStart + ((i + 1) % ringVerts);
      idx.push(apexIdx, b, a);
    }

    if (withUnderside) {
      const botHub = pushV(0, yRim + 0.02, 0, 0, -1, 0, 0.0, yRim, 0.16);
      const uStart = pos.length / 3;
      for (let i = 0; i < ringVerts; i++) {
        const isTip = (i & 1) === 0;
        const ang = (i / ringVerts) * Math.PI * 2 + twist;
        const r = isTip ? rOuter * 0.96 : rInner * 0.96;
        const droop = isTip ? -0.056 * (1 - f * 0.5) : 0.010;
        const y = yRim + droop;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        pushV(ca * r, y, sa * r, ca * 0.45, -0.85, sa * 0.45, 0.0, y, 0.18 + 0.12 * f);
      }
      for (let i = 0; i < ringVerts; i++) {
        const a = uStart + i, b = uStart + ((i + 1) % ringVerts);
        idx.push(botHub, a, b);
      }
    }
  }

  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aTree', new THREE.Float32BufferAttribute(atr, 3));
  g.setIndex(idx);
  return g;
}

function buildFarCardGeo() {
  const qp = [
    -1, -0.04, 0,   1, -0.04, 0,   1, 1.0, 0,   -1, 1.0, 0,
     0, -0.04, -1,  0, -0.04, 1,   0, 1.0, 1,    0, 1.0, -1,
  ];
  const quv = [
    -1, 0,  1, 0,  1, 1,  -1, 1,
    -1, 0,  1, 0,  1, 1,  -1, 1,
  ];
  const qn = [
    0, 0.35, 1,  0, 0.35, 1,  0, 0.35, 1,  0, 0.35, 1,
    1, 0.35, 0,  1, 0.35, 0,  1, 0.35, 0,  1, 0.35, 0,
  ];
  const qi = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(qp, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(qn, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(quv, 2));
  g.setIndex(qi);
  return g;
}

function buildShadowGeo() {
  // 3 length segments (6 tris) hug undulating snow terrain cleanly at half the vertex cost
  const pos = [], idx = [];
  const SEGS = 3;
  for (let i = 0; i <= SEGS; i++) {
    const v = i / SEGS;
    pos.push(-1, v, 0,  1, v, 0);
  }
  for (let i = 0; i < SEGS; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// ---- Shaders ----
const TREE_3D_VERT = 'precision highp float;precision highp sampler2D;\n' + `
in vec3 aTree; // x=snowWeight, y=heightFrac, z=ao
in vec4 aInst; // x, y, z, H
in vec2 aInst2; // R, seed
uniform vec3 uCamPos;
uniform sampler2D uRunL;
out vec3 vW;
out vec3 vN;
out vec4 vInfo; // x=snowWeight, y=heightFrac, z=ao, w=seed
out vec2 vLight; // x=sunShadow, y=skyAO

void main() {
  float seed = aInst2.y;
  float ang = seed * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  float H = aInst.w, R = aInst2.x;

  vec3 lp = vec3(position.x * R, position.y * H, position.z * R);
  vec3 wp = aInst.xyz + vec3(lp.x * ca - lp.z * sa, lp.y, lp.x * sa + lp.z * ca);

  vN = normalize(vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca));
  vW = wp;
  vInfo = vec4(aTree, seed);

  vec2 uv = clamp((aInst.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vLight = textureLod(uRunL, uv, 0.0).rg;

  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(wp - uCamPos, 1.0);
}
`;

// Near L0 shader (< 190 m): full crisp branch clumping & lighting, no distant haze needed
const TREE_3D_FRAG = PRECISION + 'in vec3 vW; in vec3 vN; in vec4 vInfo; in vec2 vLight;\n' + OUT + COMMON + ATMO_GLSL + `
uniform vec3 uCamPos;
void main() {
  vec3 rel = vW - uCamPos;
  float dist = length(rel);
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;

  float snowW = vInfo.x, hF = vInfo.y, ao = vInfo.z, seed = vInfo.w;

  // Crisp procedural branch clumping + horizontal bough striping (dark evergreen below each snowy shelf!)
  float bNoise = vnoise(vW.xz * 1.35 + vW.y * 1.15 + seed * 17.0);
  float tierStripe = fract(hF * 5.5 + seed * 0.4);
  float tex = 0.72 + 0.50 * bNoise;

  float snowScore = snowW * 0.95 + (n.y - 0.42) * 0.56 + (tierStripe - 0.40) * 0.34 + (bNoise - 0.5) * 0.26;
  float snowAmt = smoothstep(0.44, 0.64, snowScore);
  snowAmt *= 0.48 + 0.62 * fract(seed * 7.13);
  snowAmt = clamp(snowAmt, 0.0, 1.0);

  vec3 needleCol = mix(vec3(0.004, 0.014, 0.024), vec3(0.012, 0.028, 0.032), fract(seed * 13.7)) * tex;
  vec3 snowCol = vec3(0.86, 0.89, 0.93) * (0.94 + 0.08 * bNoise);
  vec3 alb = mix(needleCol, snowCol, snowAmt);

  vec3 rawKey = atmoKeyLight(vW) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(vW);
  float ndl = max(dot(n, uKeyDir), 0.0);
  float wrap = max(0.0, (dot(n, uKeyDir) + 0.22) / 1.22);
  float sh = vLight.x * mix(0.40, 1.0, hF);
  vec3 amb = atmoAmbient(n) * vec3(0.68, 0.94, 1.46) * vLight.y * ao;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * 0.04 * ao;

  vec3 col = alb * (key * (mix(ndl, wrap, 0.30) * sh) + amb + bounce);
  col = atmoApply(col, vW);

  oColor = vec4(min(col, vec3(30.0)), 1.0);
  oData = vec4(heatApply(mix(0.44, 0.34, snowAmt), rel), dist * 0.001, 0.0, 1.0);
}
`;

// Mid L1 3D spruce shader (190..720 m): per-vertex atmosphere & lighting -> ultra-fast fragment pass!
const TREE_MID_VERT = 'precision highp float;precision highp sampler2D;\n' + COMMON + ATMO_GLSL + `
in vec3 aTree; // x=snowWeight, y=heightFrac, z=ao
in vec4 aInst; // x, y, z, H
in vec2 aInst2; // R, seed
uniform vec3 uCamPos;
uniform sampler2D uRunL;
out vec4 vInfo;   // x=snowWeight, y=heightFrac, z=ny, w=seed
out vec3 vLit;
out vec3 vFogMul;
out vec3 vFogAdd;
out vec2 vHeatDist;

void main() {
  float seed = aInst2.y;
  float ang = seed * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  float H = aInst.w, R = aInst2.x;

  vec3 lp = vec3(position.x * R, position.y * H, position.z * R);
  vec3 wp = aInst.xyz + vec3(lp.x * ca - lp.z * sa, lp.y, lp.x * sa + lp.z * ca);
  vec3 n = normalize(vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca));

  vec2 uv = clamp((aInst.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec2 lt = textureLod(uRunL, uv, 0.0).rg;

  vec3 rawKey = atmoKeyLight(wp) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(wp);
  float ndl = max(dot(n, uKeyDir), 0.0);
  float wrap = max(0.0, (dot(n, uKeyDir) + 0.22) / 1.22);
  float sh = lt.x * mix(0.40, 1.0, aTree.y);
  vec3 amb = atmoAmbient(n) * vec3(0.68, 0.94, 1.46) * lt.y * aTree.z;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * 0.04 * aTree.z;
  vLit = key * (mix(ndl, wrap, 0.30) * sh) + amb + bounce;

  vec3 rel = wp - uCamPos;
  float dist = length(rel);
  vec3 at0 = atmoApply(vec3(0.0), wp);
  vec3 atT = atmoApply(vec3(1.0), wp) - at0;
  float midHaze = 0.0;
  vec3 horCol = vec3(0.0);
  if (dist > 700.0) {
    vec3 V = -rel / max(dist, 1e-4);
    midHaze = (1.0 - exp(-(dist - 700.0) * 0.00014)) * 0.48;
    horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
  }
  vFogMul = atT * (1.0 - midHaze);
  vFogAdd = at0 * (1.0 - midHaze) + horCol * midHaze;
  vInfo = vec4(aTree.x, aTree.y, n.y, seed);
  vHeatDist = vec2(heatApply(0.39, rel), dist * 0.001);

  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const TREE_MID_FRAG = PRECISION + 'in vec4 vInfo; in vec3 vLit; in vec3 vFogMul; in vec3 vFogAdd; in vec2 vHeatDist;\n' + OUT + `
void main() {
  float snowW = vInfo.x, hF = vInfo.y, ny = vInfo.z, seed = vInfo.w;
  float tierStripe = fract(hF * 5.5 + seed * 0.4);
  float snowScore = snowW * 0.95 + (ny - 0.42) * 0.56 + (tierStripe - 0.40) * 0.34;
  float snowAmt = clamp(smoothstep(0.44, 0.64, snowScore) * (0.48 + 0.62 * fract(seed * 7.13)), 0.0, 1.0);

  vec3 needleCol = mix(vec3(0.004, 0.014, 0.024), vec3(0.012, 0.028, 0.032), fract(seed * 13.7));
  vec3 alb = mix(needleCol, vec3(0.86, 0.89, 0.93), snowAmt);
  vec3 col = alb * vLit * vFogMul + vFogAdd;

  oColor = vec4(min(col, vec3(30.0)), 1.0);
  oData = vec4(vHeatDist.x, vHeatDist.y, 0.0, 1.0);
}
`;

// Far crossed-card spruce shader (4 tris/tree, per-vertex atmosphere & lighting!)
const TREE_FAR_VERT = 'precision highp float;precision highp sampler2D;\n' + COMMON + ATMO_GLSL + `
in vec4 aInst;  // x, y, z, H
in vec2 aInst2; // R, seed
uniform vec3 uCamPos;
uniform sampler2D uRunL;
out vec2 vUv;
out float vSeed;
out vec3 vLit;
out vec3 vFogMul;
out vec3 vFogAdd;
out vec2 vHeatDist;
void main() {
  float seed = aInst2.y, ang = seed * 6.2831853, ca = cos(ang), sa = sin(ang);
  float H = aInst.w, R = aInst2.x * 1.12;
  vec3 rel0 = aInst.xyz - uCamPos;
  float d = length(rel0);
  float fade = 1.0 - smoothstep(2100.0, 2650.0, d);
  vec3 lp = vec3(position.x * R * fade, position.y * H * fade, position.z * R * fade);
  vec3 wp = aInst.xyz + vec3(lp.x * ca - lp.z * sa, lp.y, lp.x * sa + lp.z * ca);
  vec3 rel = wp - uCamPos;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-4);

  vec3 sideN = normalize(cross(vec3(0.0, 1.0, 0.0), V));
  vec3 n = normalize(sideN * (uv.x * 0.85) + vec3(0.0, 0.52, 0.0) - V * 0.45);

  vec2 tuv = clamp((aInst.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec2 lt = textureLod(uRunL, tuv, 1.0).rg;

  vec3 rawKey = atmoKeyLight(wp) / PI;
  vec3 key = rawKey * vec3(0.95, 1.00, 1.08) * cloudShadow(wp);
  float ndl = max(dot(n, uKeyDir), 0.0) * 0.75 + 0.25 * max(uKeyDir.y, 0.0);
  float sh = lt.x * mix(0.42, 1.0, uv.y);
  vec3 amb = atmoAmbient(n) * vec3(0.68, 0.94, 1.46) * lt.y * mix(0.35, 1.0, uv.y);
  vLit = key * (ndl * sh) + amb + rawKey * vec3(0.60, 0.86, 1.38) * 0.035;

  vec3 at0 = atmoApply(vec3(0.0), wp);
  vec3 atT = atmoApply(vec3(1.0), wp) - at0;
  float midHaze = 0.0;
  vec3 horCol = vec3(0.0);
  if (dist > 700.0) {
    midHaze = (1.0 - exp(-(dist - 700.0) * 0.00014)) * 0.48;
    horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
  }
  vFogMul = atT * (1.0 - midHaze);
  vFogAdd = at0 * (1.0 - midHaze) + horCol * midHaze;
  vUv = uv;
  vSeed = seed;
  vHeatDist = vec2(heatApply(0.39, rel), dist * 0.001);
  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const TREE_FAR_FRAG = PRECISION + 'in vec2 vUv; in float vSeed; in vec3 vLit; in vec3 vFogMul; in vec3 vFogAdd; in vec2 vHeatDist;\n' + OUT + `
void main() {
  float y = vUv.y;
  float x = abs(vUv.x);
  float tier = fract(y * 5.2 + vSeed);
  float width = (1.0 - y * 0.94) * (0.60 + 0.44 * (1.0 - tier));
  if (x > width || y < 0.02 || y > 0.99) discard;

  // Stark dark blue-black spruce silhouette with crisp white snow bands resting on top of bough whorls
  float snowAmt = smoothstep(0.56, 0.78, tier + y * 0.16 - x * 0.24) * (0.45 + 0.60 * fract(vSeed * 7.13));
  vec3 needle = mix(vec3(0.005, 0.015, 0.024), vec3(0.013, 0.028, 0.032), fract(vSeed * 13.7));
  vec3 alb = mix(needle, vec3(0.86, 0.89, 0.93), clamp(snowAmt, 0.0, 1.0));
  vec3 col = alb * vLit * vFogMul + vFogAdd;

  oColor = vec4(min(col, vec3(30.0)), 1.0);
  oData = vec4(vHeatDist.x, vHeatDist.y, 0.0, 1.0);
}
`;

// Crisp directional cool-blue tree shadow draped on sunlit snow along -uKeyDir (all lighting in vertex shader; shaded trees culled in VS!)
const SHADOW_VERT = 'precision highp float;precision highp sampler2D;\n' + COMMON + ATMO_GLSL + RUN_HEIGHT_GLSL + `
in vec4 aInst;  // x, y, z, H
in vec2 aInst2; // R, seed
uniform vec3 uCamPos;
uniform sampler2D uRunL, uRunN;
out vec2 vUv;
out float vLitFade;
out vec3 vShCol;
out vec2 vHeatDist;
void main() {
  vec2 baseUv = clamp((aInst.xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec2 baseLt = textureLod(uRunL, baseUv, 0.0).rg;
  if (baseLt.r < 0.16) {
    vUv = vec2(0.0); vLitFade = 0.0; vShCol = vec3(0.0); vHeatDist = vec2(0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float H = aInst.w, R = aInst2.x;
  vec2 sd = -uKeyDir.xz;
  float sl = length(sd);
  vec2 dir = sl > 1e-4 ? sd / sl : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float len = min(H * 2.15, 36.0);

  float u = position.x; // -1..1 across width
  float v = position.y; // 0..1 along length
  vec2 xz = aInst.xz + dir * (v * len - R * 0.20) + perp * (u * R * 1.02);
  float h = runHeightAt(xz) + 0.42;
  vec3 wp = vec3(xz.x, h, xz.y);
  vec3 rel = wp - uCamPos;
  float dist = length(rel);

  vec2 uv = clamp((xz + 6144.0) / 12288.0, vec2(0.0), vec2(1.0));
  vec2 Lt = textureLod(uRunL, uv, 0.0).rg;
  float lit = smoothstep(0.18, 0.70, Lt.r);
  float fade = 1.0 - smoothstep(500.0, 720.0, dist);
  vLitFade = lit * fade * 0.86;

  vec3 n = normalize(textureLod(uRunN, uv, 0.0).xyz * 2.0 - 1.0);
  vec3 rawKey = atmoKeyLight(wp) / PI;
  vec3 amb = atmoAmbient(n) * vec3(0.68, 0.94, 1.46) * Lt.g;
  vec3 bounce = rawKey * vec3(0.60, 0.86, 1.38) * 0.044;
  vec3 shCol = vec3(0.78, 0.84, 0.92) * (amb * 0.92 + bounce);
  shCol = atmoApply(shCol, wp);
  if (dist > 700.0) {
    vec3 V = -rel / max(dist, 1e-4);
    float midHaze = (1.0 - exp(-(dist - 700.0) * 0.00014)) * 0.48;
    vec3 horCol = atmoSky(normalize(vec3(-V.x, max(-V.y, 0.018), -V.z))) * vec3(0.84, 0.96, 1.15);
    shCol = mix(shCol, horCol, midHaze);
  }
  vShCol = shCol;
  vUv = vec2(u, v);
  vHeatDist = vec2(heatApply(0.32, rel), dist * 0.001);

  gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(rel, 1.0);
}
`;

const SHADOW_FRAG = PRECISION + 'in vec2 vUv; in float vLitFade; in vec3 vShCol; in vec2 vHeatDist;\n' + OUT + `
void main() {
  float x = abs(vUv.x), y = vUv.y;
  float w = (1.0 - y * 0.95) * (0.74 + 0.18 * sin(y * 28.0));
  float mask = smoothstep(w, w - 0.22, x) * smoothstep(0.0, 0.06, y) * smoothstep(1.0, 0.88, y);
  float a = mask * vLitFade;
  if (a < 0.012) discard;

  oColor = vec4(vShCol * a, a);
  oData = vec4(vHeatDist.x * a, vHeatDist.y * a, 0.0, a);
}
`;

export function createForest(ctx, course, heights, terrain) {
  const SIZE = heights.SIZE, HALF = SIZE * 0.5, HN = heights.N, HD = heights.data, S = HN / SIZE;
  const cf = heights.courseField;
  const TILES = Math.round(SIZE / TILE); // 64
  const group = new THREE.Group();
  group.name = 'runForest';

  // Fast inline height + slope check directly on Float32Array (3x faster than calling Vector3 normalAt 1M times!)
  const fastH = (x, z) => {
    let u = (x + HALF) * S - 0.5, v = (z + HALF) * S - 0.5;
    if (u < 0) u = 0; else if (u > HN - 1.001) u = HN - 1.001;
    if (v < 0) v = 0; else if (v > HN - 1.001) v = HN - 1.001;
    const i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * HN + i;
    return (HD[k] * (1 - fx) + HD[k + 1] * fx) * (1 - fz) + (HD[k + HN] * (1 - fx) + HD[k + HN + 1] * fx) * fz;
  };
  const fastSlopeNy = (x, z) => {
    const i = Math.max(1, Math.min(HN - 2, ((x + HALF) * S) | 0));
    const j = Math.max(1, Math.min(HN - 2, ((z + HALF) * S) | 0));
    const k = j * HN + i;
    const dx = HD[k - 1] - HD[k + 1], dz = HD[k - HN] - HD[k + HN];
    return 6.0 / Math.sqrt(dx * dx + dz * dz + 36.0);
  };

  const tiles = [];
  const tmpX = [], tmpY = [], tmpZ = [], tmpH = [], tmpR = [], tmpS = [];
  const ref = { s: 0, lat: 0, absLat: 0, floor: 0, ceil: 0, halfW: 0, kind: 0, i: 0 };
  let totalTrees = 0;

  let seed = 918273;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const groveNoise = (x, z) => {
    const a = Math.sin(x * 0.0085 + Math.cos(z * 0.0073) * 1.4) * Math.cos(z * 0.0091 - Math.sin(x * 0.0061) * 1.2);
    const b = Math.sin(x * 0.023 - z * 0.019 + 2.1) * 0.45;
    return (a + b) * 0.5 + 0.5;
  };

  // Build landmark exclusion circles (chalets, village, roads, spires, boulders, stations, viaducts, portals)
  // so trees NEVER clip through WP4's structures or roads!
  const keepOut = [];
  const fTmp = course.frame();
  for (const g of course.gates || []) {
    course.at(g.s, fTmp);
    keepOut.push([fTmp.pos.x, fTmp.pos.z, 44 * 44]);
  }
  for (const seg of course.segments || []) {
    if (seg.kind !== 4) continue;
    for (const [sp, dir] of [[seg.s0, 1], [seg.s1, -1]]) {
      // Keep trees clear of the flared concrete portal collar & lower blasted rock cheeks (while letting scenic pines frame the snow flanks!)
      course.at(course.wrap(sp - dir * 5), fTmp);
      keepOut.push([fTmp.pos.x, fTmp.pos.z, 58 * 58]);
      course.at(course.wrap(sp + dir * 24), fTmp);
      keepOut.push([fTmp.pos.x, fTmp.pos.z, 82 * 82]);
      course.at(course.wrap(sp + dir * 68), fTmp);
      keepOut.push([fTmp.pos.x, fTmp.pos.z, 72 * 72]);
    }
  }
  for (const lm of course.landmarks || []) {
    if (lm.type === 'cliff' || lm.type === 'cablecar') continue;
    if (lm.type === 'road' && lm.path?.length >= 2) {
      const rw = (lm.size?.[0] || 14) * 0.5 + 10;
      for (let pi = 0; pi < lm.path.length - 1; pi++) {
        const [s0, l0] = lm.path[pi], [s1, l1] = lm.path[pi + 1];
        const segLen = Math.max(1, Math.abs(course.delta(s0, s1)));
        const steps = Math.max(2, Math.ceil(segLen / 18));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          course.at(s0 + course.delta(s0, s1) * t, fTmp);
          const lat = l0 + (l1 - l0) * t;
          keepOut.push([fTmp.pos.x + fTmp.right.x * lat, fTmp.pos.z + fTmp.right.z * lat, rw * rw]);
        }
      }
      continue;
    }
    if (lm.type === 'village') continue; // individual chalets below exclude exact buildings while allowing scenic village pines!
    const rad = Math.max(lm.size?.[0] || 18, lm.size?.[2] || 18) * 0.55 + 10;
    keepOut.push([lm.pos.x, lm.pos.z, rad * rad]);
  }
  const inKeepOut = (x, z) => {
    for (let k = 0; k < keepOut.length; k++) {
      const o = keepOut[k], dx = x - o[0], dz = z - o[1];
      if (dx * dx + dz * dz < o[2]) return true;
    }
    return false;
  };

  // True alpine timberline: on courses with large 500+ m elevation swings (map.md Sec 4.3),
  // keep high alpine summits/ridges treeless above snow line while keeping explicit forest segments lush!
  const elevSpan = Math.max(0, (cf.maxFloor ?? 300) - (cf.minFloor ?? 300));
  const timberline = (cf.minFloor ?? 300) + (elevSpan > 90 ? Math.max(240, elevSpan * 0.58) : 290);

  for (let tj = 0; tj < TILES; tj++) {
    const tz0 = -HALF + tj * TILE;
    for (let ti = 0; ti < TILES; ti++) {
      const tx0 = -HALF + ti * TILE;
      const tcx = tx0 + TILE * 0.5, tcz = tz0 + TILE * 0.5;
      const ciC = Math.max(0, Math.min(cf.N - 1, Math.floor((tcx + HALF) / cf.cell)));
      const cjC = Math.max(0, Math.min(cf.N - 1, Math.floor((tcz + HALF) / cf.cell)));
      const distC = cf.dist[cjC * cf.N + ciC];
      if (distC > 3400) continue;

      tmpX.length = tmpY.length = tmpZ.length = tmpH.length = tmpR.length = tmpS.length = 0;
      let minY = 1e9, maxY = -1e9;

      // 20x20 jittered candidate grid (9.6 m spacing) -> rich organic clustered alpine forest (~40-55k trees in ~150 ms!)
      const SUB = 20, step = TILE / SUB;
      for (let sj = 0; sj < SUB; sj++) {
        for (let si = 0; si < SUB; si++) {
          const x = tx0 + (si + 0.14 + rnd() * 0.72) * step;
          const z = tz0 + (sj + 0.14 + rnd() * 0.72) * step;
          const ci = Math.max(0, Math.min(cf.N - 1, Math.floor((x + HALF) / cf.cell)));
          const cj = Math.max(0, Math.min(cf.N - 1, Math.floor((z + HALF) / cf.cell)));
          const ck = cj * cf.N + ci;
          const coarseClear = cf.clear[ck];
          const nearIdx = cf.idx[ck];
          const nearKind = cf.kind[nearIdx];

          if (nearKind === 2 && coarseClear < 105) continue;
          if (nearKind === 3 && coarseClear < 35) continue;
          if (nearKind === 4 && coarseClear < 45) continue;

          // Cheap slope, valley-elevation & alpine timberline cull BEFORE expensive refineCourse!
          const y = fastH(x, z);
          const elev = y - cf.refFloor[ck];
          const localTimber = nearKind === 1 ? timberline + 95 : timberline + 45;
          if (elev < -12.0 || elev > 290 || y > localTimber) continue;
          const ny = fastSlopeNy(x, z);
          const slope = 1.0 - ny;
          if (slope > 0.145) continue;

          let exactClear = coarseClear;
          let segKind = nearKind;
          let inCorridor = false;
          if (coarseClear < 95 && heights.refineCourse) {
            heights.refineCourse(nearIdx, x, z, ref);
            exactClear = ref.absLat - ref.halfW;
            segKind = ref.kind;
            if (segKind === 2 && exactClear < 102) continue;
            if (segKind === 3 && exactClear < 26) continue;
            if (segKind === 4 && exactClear < 38) continue;
            if (exactClear < 10.5) {
              // Inside open/forest corridor: allow clustered groups of firs (<= 12 m) anywhere with |lat| > 35 m!
              if (segKind > 1 || ref.absLat <= 35.0) continue;
              inCorridor = true;
            }
          } else if (coarseClear < 12) {
            continue;
          }
          if (keepOut.length && inKeepOut(x, z)) continue;

          // Natural organic clustering: dense groves on valley floor, thinning up mountain flanks & toward timberline
          const grove = inCorridor ? groveNoise(x * 1.45, z * 1.45) : groveNoise(x, z);
          if (inCorridor && grove < 0.48) continue; // crisp distinct clusters with open snow between them!
          const tLim = segKind === 1 ? timberline + 95 : timberline;
          const altFade = Math.min(
            Math.max(0, Math.min(1, (275 - elev) / 225)),
            Math.max(inCorridor ? 0.12 : 0.0, Math.min(1, (tLim - y) / 135))
          );
          const slopeFade = Math.max(0, Math.min(1, (0.145 - slope) / 0.095));
          const baseDens = inCorridor
            ? (segKind === 1 ? 0.62 : 0.38)
            : (segKind === 1 ? 0.88
              : segKind === 0 ? 0.42
              : segKind === 2 ? 0.36
              : 0.25);
          const distAtten = distC < 1500 ? 1.0 : Math.max(0.28, 1.0 - (distC - 1500) / 2400);
          const groveW = inCorridor ? Math.min(1.2, (grove - 0.45) * 2.2) : (0.22 + 0.98 * grove);
          const prob = baseDens * groveW * altFade * slopeFade * distAtten;
          if (rnd() > prob) continue;

          const stunt = 0.64 + 0.36 * altFade;
          const H = inCorridor
            ? Math.min(11.8, (6.4 + rnd() * 5.4) * (0.78 + 0.22 * altFade))
            : (11.5 + rnd() * rnd() * 14.5) * stunt;
          const R = H * (0.18 + rnd() * 0.055);
          tmpX.push(x); tmpY.push(y - 0.55); tmpZ.push(z);
          tmpH.push(H); tmpR.push(R); tmpS.push(rnd());
          if (y < minY) minY = y;
          if (y + H > maxY) maxY = y + H;
        }
      }

      const nT = tmpX.length;
      if (nT > 0) {
        const arr = new Float32Array(nT * 6);
        for (let i = 0; i < nT; i++) {
          const o = i * 6;
          arr[o] = tmpX[i]; arr[o + 1] = tmpY[i]; arr[o + 2] = tmpZ[i];
          arr[o + 3] = tmpH[i]; arr[o + 4] = tmpR[i]; arr[o + 5] = tmpS[i];
        }
        tiles.push({
          x0: tx0, z0: tz0, x1: tx0 + TILE, z1: tz0 + TILE,
          y0: minY - 2, y1: maxY + 2,
          cx: tcx, cy: (minY + maxY) * 0.5, cz: tcz,
          count: nT,
          arr,
        });
        totalTrees += nT;
      }
    }
  }

  const dummy1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); dummy1.needsUpdate = true;
  const dummyH = new THREE.DataTexture(new Float32Array([300]), 1, 1, THREE.RedFormat, THREE.FloatType); dummyH.needsUpdate = true;
  const dummyN = new THREE.DataTexture(new Uint8Array([128, 255, 128, 128]), 1, 1); dummyN.needsUpdate = true;

  const uniforms = {
    ...ctx.U,
    uRunH: { value: terrain?.textures?.tH || dummyH },
    uRunN: { value: terrain?.textures?.tN || dummyN },
    uRunL: { value: terrain?.textures?.tL || dummy1 },
    uRunHole: { value: heights.holeTexture },
  };

  const makePool = (geo, mat, maxCount, renderOrder) => {
    const a1 = new Float32Array(maxCount * 4);
    const a2 = new Float32Array(maxCount * 2);
    const b1 = new THREE.InstancedBufferAttribute(a1, 4).setUsage(THREE.DynamicDrawUsage);
    const b2 = new THREE.InstancedBufferAttribute(a2, 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInst', b1);
    geo.setAttribute('aInst2', b2);
    geo.instanceCount = 0;
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = renderOrder;
    group.add(m);
    return { geo, mesh: m, a1, a2, b1, b2, max: maxCount, n: 0 };
  };

  const mat3D = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: TREE_3D_VERT,
    fragmentShader: TREE_3D_FRAG,
    side: THREE.DoubleSide,
  });
  const matMid = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: TREE_MID_VERT,
    fragmentShader: TREE_MID_FRAG,
    side: THREE.DoubleSide,
  });
  const matFar = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: TREE_FAR_VERT,
    fragmentShader: TREE_FAR_FRAG,
    side: THREE.DoubleSide,
  });
  const matShadow = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: SHADOW_VERT,
    fragmentShader: SHADOW_FRAG,
    depthTest: true,
    depthWrite: false,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
  });

  const poolL0 = makePool(buildSpruceGeo(4, 5, true), mat3D, MAX_L0, 9);
  const poolL1 = makePool(buildSpruceGeo(3, 4, false), matMid, MAX_L1, 10);
  const poolL2 = makePool(buildFarCardGeo(), matFar, MAX_L2, 10);
  const poolSh = makePool(buildShadowGeo(), matShadow, MAX_SH, 11);

  const pl = new Float32Array(24);

  const pushInst = (pool, arr, o) => {
    if (pool.n >= pool.max) return;
    const i4 = pool.n * 4, i2 = pool.n * 2;
    pool.a1[i4] = arr[o]; pool.a1[i4 + 1] = arr[o + 1]; pool.a1[i4 + 2] = arr[o + 2]; pool.a1[i4 + 3] = arr[o + 3];
    pool.a2[i2] = arr[o + 4]; pool.a2[i2 + 1] = arr[o + 5];
    pool.n++;
  };

  function update() {
    const c = ctx.U.uCamPos.value;
    const m = ctx.U.uViewProj.value.elements;
    const cx = c.x, cy = c.y, cz = c.z;

    for (let i = 0; i < 3; i++) {
      for (let s = 0; s < 2; s++) {
        const o = (i * 2 + s) * 4, sg = s ? -1 : 1;
        for (let j = 0; j < 4; j++) pl[o + j] = m[3 + j * 4] + sg * m[i + j * 4];
        const inv = 1 / (Math.hypot(pl[o], pl[o + 1], pl[o + 2]) || 1);
        for (let j = 0; j < 4; j++) pl[o + j] *= inv;
      }
    }

    const scale = Math.min(1.15, Math.max(0.75, ctx.q?.terrainDetail ?? 1.0));
    const r0 = D_L0 * scale, r1 = D_L1 * scale, r2 = D_L2 * scale, rSh = D_SH * scale;
    const r0sq = r0 * r0, r1sq = r1 * r1, r2sq = r2 * r2, rShSq = rSh * rSh;

    poolL0.n = poolL1.n = poolL2.n = poolSh.n = 0;

    for (let t = 0; t < tiles.length; t++) {
      const tl = tiles[t];
      const dx = tl.cx - cx, dy = tl.cy - cy, dz = tl.cz - cz;
      const td2 = dx * dx + dz * dz;
      const maxR = r2 + 160;
      if (td2 > maxR * maxR) continue;

      const x0 = tl.x0 - cx, x1 = tl.x1 - cx;
      const y0 = tl.y0 - cy, y1 = tl.y1 - cy;
      const z0 = tl.z0 - cz, z1 = tl.z1 - cz;
      let vis = true;
      for (let p = 0; p < 24; p += 4) {
        const px = pl[p] > 0 ? x1 : x0;
        const py = pl[p + 1] > 0 ? y1 : y0;
        const pz = pl[p + 2] > 0 ? z1 : z0;
        if (pl[p] * px + pl[p + 1] * py + pl[p + 2] * pz + pl[p + 3] < -18) { vis = false; break; }
      }
      if (!vis) continue;

      const arr = tl.arr, nT = tl.count;
      const tileDist = Math.sqrt(td2 + dy * dy);
      if (tileDist > r1 + 150) {
        for (let i = 0; i < nT; i++) {
          const o = i * 6;
          const ex = arr[o] - cx, ez = arr[o + 2] - cz;
          if (ex * ex + ez * ez <= r2sq) pushInst(poolL2, arr, o);
        }
      } else if (tileDist > r0 + 150 && tileDist < r1 - 150) {
        for (let i = 0; i < nT; i++) {
          const o = i * 6;
          pushInst(poolL1, arr, o);
          if (tileDist < rSh - 140) pushInst(poolSh, arr, o);
        }
      } else {
        for (let i = 0; i < nT; i++) {
          const o = i * 6;
          const ex = arr[o] - cx, ey = arr[o + 1] - cy, ez = arr[o + 2] - cz;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 < r0sq) {
            pushInst(poolL0, arr, o);
            pushInst(poolSh, arr, o);
          } else if (d2 < r1sq) {
            pushInst(poolL1, arr, o);
            if (d2 < rShSq) pushInst(poolSh, arr, o);
          } else if (d2 < r2sq) {
            pushInst(poolL2, arr, o);
          }
        }
      }
    }

    for (const pool of [poolL0, poolL1, poolL2, poolSh]) {
      pool.geo.instanceCount = pool.n;
      pool.mesh.visible = pool.n > 0;
      if (pool.n > 0) {
        pool.b1.clearUpdateRanges(); pool.b1.addUpdateRange(0, pool.n * 4); pool.b1.needsUpdate = true;
        pool.b2.clearUpdateRanges(); pool.b2.addUpdateRange(0, pool.n * 2); pool.b2.needsUpdate = true;
      }
    }
  }

  return { group, update, count: totalTrees };
}
