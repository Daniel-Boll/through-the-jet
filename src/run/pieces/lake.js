// Frozen alpine lake (owner: WP4): luminous glacial cerulean-blue clear ice with long,
// sweeping, curved, intersecting & branching white fracture lines of varying width
// (strongly curved domain-warped Voronoi fracture webs + bold sweeping cross-plate pressure
// curves — ZERO scanlines, ZERO rigid straight hexagons, ZERO blobby closed noise-loops!),
// subsurface refracted parallax depth, subtle plate clarity & wind-frosted ice haze,
// crisp sky reflection & sun glint, and clean wind-drifted snow shorelines.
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
      // Fast single-pass 3x3 Voronoi bisector distance (9 taps -> fast, sharp Y/X junctions!).
      // Medium (~0.74 cell) + short (~1/3 cell) smooth domain warp bends every individual edge within < half a cell!
      vec3 curvedVoronoiCrack(vec2 wp, float cellM, vec2 seed, float warpAmp, float jitter) {
        vec2 p = wp / cellM + seed;
        // Wavelengths ~0.74 cell and ~0.34 cell -> natural ice-plate bends with no straight edge > ~half a cell!
        vec2 w1 = vec2(vnoise(p * 1.35 + vec2(4.7, 9.1)), vnoise(p * 1.35 + vec2(15.3, 2.8))) - 0.5;
        vec2 w2 = vec2(vnoise(p * 2.95 + vec2(11.2, 6.4)), vnoise(p * 2.95 + vec2(2.9, 17.6))) - 0.5;
        vec2 pw = p + w1 * (warpAmp * 0.36) + w2 * (warpAmp * 0.17);

        vec2 n = floor(pw);
        vec2 f = fract(pw);

        float md1 = 8.0, md2 = 8.0;
        vec2 mr1 = vec2(0.0), mr2 = vec2(0.0);
        vec2 mg1 = vec2(0.0), mg2 = vec2(0.0);
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = h22(n + g) * jitter + (0.5 - 0.5 * jitter);
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < md1) {
              md2 = md1; mr2 = mr1; mg2 = mg1;
              md1 = d;   mr1 = r;   mg1 = g;
            } else if (d < md2) {
              md2 = d;   mr2 = r;   mg2 = g;
            }
          }
        }

        vec2 diff = mr2 - mr1;
        float len2 = max(dot(diff, diff), 1e-5);
        float edgeD = dot(0.5 * (mr1 + mr2), diff * inversesqrt(len2));

        vec2 cA = n + mg1, cB = n + mg2;
        vec2 cMin = min(cA, cB), cMax = max(cA, cB);
        float edgeHash = h12(cMin * 1.37 + cMax * 2.91 + seed);
        float cellHash = h12(cA * 3.17 + seed);
        return vec3(edgeD * cellM, cellHash, edgeHash);
      }

      // Render one curved fracture web layer with strong organic width variation, frost halo & collapse-free AA
      vec2 crackBand(float dM, float edgeHash, vec2 wp, float pxFoot, float freqMod, float wLo, float wHi, float keepMin) {
        float alongVar  = vnoise(wp * freqMod + vec2(edgeHash * 19.3, edgeHash * 7.1));
        float alongVar2 = vnoise(wp * (freqMod * 2.7) + vec2(edgeHash * 5.7, 13.2));
        float strength = edgeHash * 0.52 + alongVar * 0.34 + alongVar2 * 0.14;
        float alive = smoothstep(keepMin, keepMin + 0.20, strength);
        if (alive < 0.005) return vec2(0.0);

        // Strong width variation: thick powdery-white pressure seams pinching down to crisp fine hairlines
        float swell = smoothstep(0.16, 0.88, alongVar * 0.68 + alongVar2 * 0.32);
        float widthCurve = pow(smoothstep(keepMin, 0.90, strength), 1.45) * (0.24 + 0.76 * swell);
        float wWorld = mix(wLo, wHi, widthCurve);
        // Floor fw with world-space pixel footprint so V-folded dM derivatives never collapse to 0 on horizontal cracks!
        float fw = max(length(vec2(dFdx(dM), dFdy(dM))), pxFoot);

        float drawW = max(wWorld, fw * 1.15);
        float cov = clamp(wWorld / max(fw * 0.85, 1e-4), 0.22, 1.0);
        float core = (1.0 - smoothstep(drawW * 0.16, drawW * 1.10, dM)) * cov * alive;
        float halo = (1.0 - smoothstep(drawW * 0.42, drawW * 3.4 + fw * 1.4, dM)) * cov * alive;
        return vec2(core, halo);
      }

      void main() {
        vec2 wp = vW.xz;
        vec3 rel = uCamPos - vW;
        float dist = length(rel);
        vec3 V = rel / max(dist, 1e-3);
        float uAlong = vMeta.x;
        float latN = vMeta.y;

        // Organic undulating alpine lake shoreline
        float shoreWobble = (fbm(wp * 0.0022 + vec2(3.7, 8.1), 2) - 0.5) * 0.44
                          + (vnoise(wp * 0.009 + vec2(11.2, 2.5)) - 0.5) * 0.14;
        float endDist = min(uAlong, 1.0 - uAlong) * 7.2;
        float endFade = smoothstep(0.0, 1.0, endDist + shoreWobble * 0.65);
        float edgeMetric = abs(latN) + shoreWobble;
        float lakeAlpha = smoothstep(0.95, 0.72, edgeMetric) * endFade;
        if (lakeAlpha < 0.004) discard;

        // Soft wind-drifted snow banks hugging outer shorelines
        float innerIce = smoothstep(0.88, 0.54, edgeMetric) * smoothstep(0.06, 0.48, endDist + shoreWobble * 0.4);
        mat2 windRot = mat2(0.84, -0.54, 0.54, 0.84);
        vec2 sw = windRot * wp;
        float shoreNoise = fbm(vec2(sw.x * 0.004, sw.y * 0.012) + vec2(4.2, 9.7), 2);
        float shoreSnow = smoothstep(0.46, 0.08, innerIce + (shoreNoise - 0.5) * 0.30);

        // Large soft wind-swept snow patches covering roughly a third (~30-38%) of the lake ice across the whole lake!
        vec2 pWarp = vec2(
          vnoise(wp * 0.0062 + vec2(3.1, 7.4)),
          vnoise(wp * 0.0062 + vec2(12.7, 2.9))
        ) - 0.5;
        vec2 sp = sw + pWarp * 54.0;
        float bigPatch = fbm(vec2(sp.x * 0.0056, sp.y * 0.0098) + vec2(7.3, 3.6), 2);
        float medPatch = vnoise(vec2(sp.x * 0.0118, sp.y * 0.0190) + vec2(15.2, 9.8));
        float wispEdge = vnoise(vec2(sp.x * 0.028,  sp.y * 0.048) + bigPatch * 1.8);
        float driftField = bigPatch * 0.62 + medPatch * 0.27 + wispEdge * 0.11;

        // Soft powdery snow blankets (~1/3 coverage) + translucent windswept snow-dust halo around patches
        float snowPatch = smoothstep(0.395, 0.575, driftField);
        float snowDust  = smoothstep(0.30,  0.52,  driftField) * 0.42;
        float totalSnow = clamp(max(shoreSnow, snowPatch), 0.0, 1.0);

        float nX = vnoise(wp * 0.065) - 0.5;
        float nZ = vnoise(wp * 0.065 + 19.3) - 0.5;
        vec3 N = normalize(vec3(nX * mix(0.016, 0.10, totalSnow), 1.0, nZ * mix(0.016, 0.10, totalSnow)));

        // Match WP3 alpine terrain lighting so shoreline & surface snow patches match surrounding valley snow seamlessly
        vec3 key = (atmoKeyLight(vW) / PI) * vec3(0.95, 1.00, 1.08);
        vec3 amb = atmoAmbient(N) * vec3(0.72, 0.95, 1.38);
        float ndl = max(dot(N, uKeyDir), 0.0);
        vec3 H = normalize(V + uKeyDir);
        float ndh = max(dot(N, H), 0.0);

        // Subtle wind-drift shading inside large snow patches so they read soft & sculpted, not flat stickers
        float snowDriftTone = 0.92 + 0.10 * smoothstep(0.42, 0.74, driftField) + 0.04 * (wispEdge - 0.5);
        vec3 snowAlb = vec3(0.84, 0.88, 0.93) * snowDriftTone;
        vec3 snowCol = snowAlb * (key * ndl * 0.92 + amb * 0.98);

        // World-space pixel footprint (computed unconditionally outside branch for valid screen-space derivatives!)
        float pxFoot = max(0.05, max(length(dFdx(wp)), length(dFdy(wp))) * 0.52);

        vec3 col = snowCol;
        // Skip Voronoi crack work completely inside solid snow-patch interiors (faster AND cleaner!)
        if (totalSnow < 0.985) {
          // 1) Primary curved ice-sheet fractures (~134 m plates, bent every ~1/3 cell, dramatic variable width!)
          vec3 v1 = curvedVoronoiCrack(wp, 134.0, vec2(2.1, 7.4), 0.82, 0.92);
          vec2 c1 = crackBand(v1.x, v1.z, wp, pxFoot, 0.015, 0.42, 3.15, 0.10);

          // 2) Cross-cutting curved fracture web rotated 47 deg (~82 m scale, distance-faded to eliminate far aliasing!)
          vec2 c2 = vec2(0.0);
          float v2Cell = 0.5;
          if (dist < 620.0) {
            vec2 wpR1 = mat2(0.68, -0.73, 0.73, 0.68) * wp;
            vec3 v2 = curvedVoronoiCrack(wpR1, 82.0, vec2(14.7, 5.9), 0.78, 0.90);
            v2Cell = v2.y;
            c2 = crackBand(v2.x, v2.z, wpR1, pxFoot, 0.023, 0.36, 1.45, 0.30) * (1.0 - smoothstep(300.0, 620.0, dist));
          }

          // 3) Subsurface refracted parallax echo (~2.2 m clear ice depth, evaluated ONLY right along primary cracks!)
          float crackDeep = 0.0;
          if (dist < 280.0 && v1.x < 8.0 && totalSnow < 0.72) {
            vec2 wpDeep = wp - V.xz / max(abs(V.y), 0.28) * 2.2;
            vec3 vd = curvedVoronoiCrack(wpDeep, 134.0, vec2(2.1, 7.4), 0.82, 0.92);
            vec2 cd = crackBand(vd.x, vd.z, wpDeep, pxFoot, 0.015, 0.52, 3.25, 0.10);
            crackDeep = cd.x * 0.40 * (1.0 - smoothstep(160.0, 280.0, dist));
          }

          // Snow blankets smoothly bury cracks beneath them
          float crackVis = 1.0 - smoothstep(0.15, 0.78, totalSnow);
          float crackCore = clamp(c1.x + c2.x * 0.78, 0.0, 1.0) * crackVis;
          float crackHalo = clamp(c1.y * 0.56 + c2.y * 0.34, 0.0, 1.0) * crackVis;

          // Rich darker alpine slate-cobalt blue ice (calibrated to video f0066/f0073 bare ice ~53..75, 94..120, 135..158!)
          float plateTone = (v1.y - 0.5) * 0.14 + (v2Cell - 0.5) * 0.07;
          vec3 deepBlue = vec3(0.018, 0.056, 0.132) * (1.0 + plateTone);
          vec3 midBlue  = vec3(0.032, 0.095, 0.194) * (1.0 + plateTone);
          vec3 iceBase  = mix(midBlue, deepBlue, innerIce * 0.72);

          // Powdery windswept snow dust halo surrounding the large snow patches
          iceBase = mix(iceBase, vec3(0.32, 0.44, 0.58), snowDust * 0.58);

          // Refracted subsurface crack depth + frosty icy halo along bold pressure cracks + crisp white fractures
          iceBase = mix(iceBase, vec3(0.11, 0.26, 0.44), crackDeep * crackVis);
          iceBase = mix(iceBase, vec3(0.44, 0.62, 0.80), crackHalo * 0.44);
          iceBase = mix(iceBase, vec3(0.92, 0.96, 1.00), crackCore * 0.94);

          // Restrained alpine sky reflection (does NOT wash out dark blue ice at low grazing chase angles!)
          float ndv = max(dot(N, V), 0.0);
          float fres = 0.035 + 0.52 * pow(1.0 - ndv, 4.4);
          vec3 R = reflect(-V, N);
          vec3 skyRefl = mix(vec3(0.22, 0.38, 0.64), vec3(0.06, 0.16, 0.42), smoothstep(0.0, 0.62, max(R.y, 0.0)));

          float iceRough = mix(0.10, 0.34, clamp(crackHalo * 0.55 + snowDust * 0.45, 0.0, 1.0));
          float a2 = iceRough * iceRough;
          float denom = ndh * ndh * (a2 - 1.0) + 1.0;
          float ggx = a2 / (PI * denom * denom + 1e-5);
          vec3 sunGlint = key * ggx * 0.15 * ndl;

          vec3 iceCol = iceBase * (key * ndl * 0.72 + amb * 0.90);
          iceCol = mix(iceCol, skyRefl * 0.84, fres * mix(0.34, 0.05, crackCore));
          iceCol += sunGlint * (1.0 - crackCore * 0.75) * (1.0 - snowDust * 0.8);

          col = mix(iceCol, snowCol, totalSnow);
        }

        vec3 outC = atmoApply(col, vW);
        float heat = mix(0.30, 0.35, totalSnow);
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
      const y = (f.floor + 0.18) * (1 - shoreW) + Math.max(f.floor + 0.18, gh + 0.22) * shoreW;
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
