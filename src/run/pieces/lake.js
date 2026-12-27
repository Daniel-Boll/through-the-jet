// Frozen alpine lake (owner: WP4): deep dark-blue clear ice, crisp multi-layer Voronoi white pressure cracks
// with refracted depth parallax, wind-drifted snow patches, sky reflection & sun glint, organic snow-feathered shore.
// createLake(ctx, course, heights) -> { group, obstacles }
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { mergeGeos } from './tunnel.js';

function makeLakeMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec3 aMeta; // x=uAlong (0..1), y=latNorm (-1..1 across ribbon), z=halfWidthM
      out vec3 vW;
      out vec3 vMeta;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vMeta = aMeta;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos;
      in vec3 vW;
      in vec3 vMeta;
      ` + OUT + COMMON + ATMO_GLSL + `
      vec2 voronoiEdge(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float d1 = 8.0, d2 = 8.0;
        vec2 bestG = vec2(0.0);
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = h22(n + g);
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < d1) { d2 = d1; d1 = d; bestG = n + g; }
            else if (d < d2) { d2 = d; }
          }
        }
        return vec2(sqrt(d2) - sqrt(d1), h12(bestG + 13.7));
      }

      void main() {
        vec2 wp = vW.xz;
        vec3 rel = uCamPos - vW;
        float dist = length(rel);
        vec3 V = rel / max(dist, 1e-3);
        float uAlong = vMeta.x;
        float latN = vMeta.y;

        // Organic alpine basin shoreline
        float shoreWobble = (fbm(wp * 0.0022 + vec2(3.7, 8.1), 2) - 0.5) * 0.48
                          + (vnoise(wp * 0.009 + vec2(11.2, 2.5)) - 0.5) * 0.16;
        float endDist = min(uAlong, 1.0 - uAlong) * 7.2;
        float endFade = smoothstep(0.0, 1.0, endDist + shoreWobble * 0.65);
        float edgeMetric = abs(latN) + shoreWobble;
        float lakeAlpha = smoothstep(0.95, 0.70, edgeMetric) * endFade;
        if (lakeAlpha < 0.004) discard;

        float innerIce = smoothstep(0.84, 0.44, edgeMetric) * smoothstep(0.10, 0.68, endDist + shoreWobble * 0.4);

        // Wind-drifted snow patches evaluated FIRST so pure-snow pixels skip expensive Voronoi crack loops!
        mat2 windRot = mat2(0.82, -0.57, 0.57, 0.82);
        vec2 sw = windRot * wp;
        float driftMacro = fbm(vec2(sw.x * 0.0034, sw.y * 0.012) + vec2(4.2, 9.7), 3);
        float driftMid = fbm(vec2(sw.x * 0.013, sw.y * 0.038) + vec2(13.1, 2.8), 2);
        float driftNoise = driftMacro * 0.68 + driftMid * 0.32;
        float snowPatch = smoothstep(0.55, 0.70, driftNoise + (1.0 - innerIce) * 0.46);
        float snowVeil = smoothstep(0.46, 0.63, driftNoise + (1.0 - innerIce) * 0.26) * 0.22;

        float nX = vnoise(wp * 0.085) - 0.5;
        float nZ = vnoise(wp * 0.085 + 19.3) - 0.5;
        float bumpScale = mix(0.038, 0.16, snowPatch);
        vec3 N = normalize(vec3(nX * bumpScale, 1.0, nZ * bumpScale));

        vec3 key = atmoKeyLight(vW) / PI;
        vec3 amb = atmoAmbient(N);
        float ndl = max(dot(N, uKeyDir), 0.0);
        vec3 H = normalize(V + uKeyDir);
        float ndh = max(dot(N, H), 0.0);

        vec3 snowAlb = vec3(0.84, 0.86, 0.90) * (0.94 + 0.09 * driftMid);
        vec3 snowCol = snowAlb * (key * ndl + amb * 0.98) + key * pow(ndh, 24.0) * 0.09;

        vec3 col = snowCol;
        if (snowPatch < 0.99) {
          vec2 warp = vec2(fbm(wp * 0.009 + 1.3, 2), fbm(wp * 0.009 + 17.9, 2)) - 0.5;
          vec2 pMain = wp * 0.019 + warp * 0.82;
          vec2 v1 = voronoiEdge(pMain);
          float fw1 = max(length(fwidth(pMain)), 0.0022);
          float crackCore = 1.0 - smoothstep(0.0035, 0.013 + fw1 * 0.95, v1.x);
          float crackHalo = 1.0 - smoothstep(0.009, 0.052 + fw1 * 1.4, v1.x);

          // Refracted parallax deep-ice crack layer (only within 1.1 km where parallax is visible!)
          float crackDeep = 0.0;
          if (dist < 1100.0) {
            vec2 parOff = -V.xz / max(abs(V.y), 0.24) * 2.6;
            vec2 vDeep = voronoiEdge((wp + parOff) * 0.019 + warp * 0.82);
            crackDeep = (1.0 - smoothstep(0.005, 0.026 + fw1 * 1.1, vDeep.x)) * 0.58 * (1.0 - smoothstep(700.0, 1100.0, dist));
          }

          // Finer secondary fracture web (only within 1.2 km!)
          float crackSub = 0.0;
          if (dist < 1200.0) {
            float subMask = smoothstep(0.32, 0.74, vnoise(wp * 0.0065 + 9.4));
            if (subMask > 0.02) {
              vec2 pSub = wp * 0.062 + warp * 1.35;
              vec2 v2 = voronoiEdge(pSub);
              float fw2 = max(length(fwidth(pSub)), 0.0038);
              crackSub = (1.0 - smoothstep(0.003, 0.015 + fw2 * 0.95, v2.x)) * 0.68 * subMask * (1.0 - smoothstep(800.0, 1200.0, dist));
            }
          }

          float plateVar = (v1.y - 0.5) * 0.16;
          vec3 deepBlue = vec3(0.014, 0.078, 0.175) * (1.0 + plateVar);
          vec3 midBlue  = vec3(0.042, 0.185, 0.315) * (1.0 + plateVar);
          vec3 iceBase = mix(midBlue, deepBlue, innerIce * 0.88);

          iceBase = mix(iceBase, vec3(0.14, 0.42, 0.58), crackDeep * 0.62);
          iceBase = mix(iceBase, vec3(0.42, 0.72, 0.86), crackHalo * 0.36);
          iceBase = mix(iceBase, vec3(0.88, 0.94, 0.99), clamp(crackCore * 0.94 + crackSub * 0.72, 0.0, 1.0));
          iceBase = mix(iceBase, vec3(0.74, 0.82, 0.88), snowVeil * (1.0 - snowPatch));

          float ndv = max(dot(N, V), 0.0);
          float fres = 0.05 + 0.95 * pow(1.0 - ndv, 4.2);
          vec3 skyRefl = atmoSky(reflect(-V, N));

          float iceRough = mix(0.085, 0.35, clamp(crackHalo * 0.5 + snowVeil * 0.7, 0.0, 1.0));
          float a2 = iceRough * iceRough;
          float denom = ndh * ndh * (a2 - 1.0) + 1.0;
          float ggx = a2 / (PI * denom * denom + 1e-5);
          vec3 sunGlint = key * ggx * 0.24 * ndl;

          vec3 iceCol = iceBase * (key * ndl * 0.74 + amb * 0.90);
          iceCol = mix(iceCol, skyRefl * 0.96, fres * mix(0.80, 0.20, clamp(crackCore + snowVeil, 0.0, 1.0)));
          iceCol += sunGlint * (1.0 - crackCore * 0.65);
          col = mix(iceCol, snowCol, snowPatch);
        }

        vec3 outC = atmoApply(col, vW);
        float heat = mix(0.30, 0.35, snowPatch);
        oColor = vec4(outC * lakeAlpha, lakeAlpha);
        oData = vec4(heatApply(heat, vW - uCamPos) * lakeAlpha, dist * 0.001 * lakeAlpha, 0.0, lakeAlpha);
      }
    `,
  });
}

function buildLakeSegment(course, heights, seg) {
  const pad = 70;
  const s0 = seg.s0 - pad;
  const s1 = seg.s1 + pad;
  const step = 18;
  const rows = Math.max(4, Math.ceil((s1 - s0) / step));
  const COLS = 9;
  const P = [], M = [], I = [];
  const f = course.frame(), v = new THREE.Vector3();

  for (let j = 0; j <= rows; j++) {
    const s = Math.min(s1, s0 + j * step);
    const uAlong = j / rows;
    course.at(s, f);
    const halfSpan = f.halfW + 175;
    for (let i = 0; i < COLS; i++) {
      const latN = (i / (COLS - 1)) * 2 - 1;
      const lat = latN * halfSpan;
      const wx = f.pos.x + f.right.x * lat;
      const wz = f.pos.z + f.right.z * lat;
      const gh = heights ? heights.heightAt(wx, wz) : f.floor;
      const shoreW = Math.min(1, Math.max(0, (Math.abs(latN) - 0.55) / 0.45));
      const y = (f.floor + 0.14) * (1 - shoreW) + Math.max(f.floor + 0.14, gh + 0.18) * shoreW;
      v.set(wx, y, wz);
      P.push(v.x, v.y, v.z);
      M.push(uAlong, latN, halfSpan);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < COLS - 1; i++) {
      const a = j * COLS + i, b = a + 1, c = a + COLS, d = c + 1;
      I.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('aMeta', new THREE.Float32BufferAttribute(M, 3));
  g.setIndex(I);
  return g;
}

export function createLake(ctx, course, heights) {
  const group = new THREE.Group();
  const geos = [];
  for (const seg of course.segments) {
    if (seg.kind !== 2) continue;
    geos.push(buildLakeSegment(course, heights, seg));
  }
  if (geos.length) {
    const mesh = new THREE.Mesh(mergeGeos(geos), makeLakeMat(ctx));
    mesh.frustumCulled = false;
    mesh.renderOrder = 12;
    group.add(mesh);
  }
  return { group, obstacles: [] };
}
