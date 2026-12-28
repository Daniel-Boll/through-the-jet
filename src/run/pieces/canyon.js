// Canyon walls, wind-drifted frosted snow/glacier floor, stepped broken icy ledges & blocks,
// dark fractured alpine rock upper gorge walls & rugged sloped rims (natural from above & below),
// natural mountain gorge mouth (zero spikes/flat facets/straight floor edge), and deeply anchored ice bridges.
// createCanyon(ctx, course, heights) -> { group, obstacles }
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { across, mergeGeos } from './tunnel.js';

function h1(x) { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function n1(x) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return h1(i) * (1 - u) + h1(i + 1) * u;
}
function fbm1(x) { return n1(x) * 0.56 + n1(x * 2.07 + 7.4) * 0.29 + n1(x * 4.19 + 19.2) * 0.15; }
function tri1(x) { const f = x - Math.floor(x); return f < 0.5 ? f * 2 : (1 - f) * 2; }
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Large-scale broken glacier block plateau field along s for one stratum:
// Returns crisp flat-faced chunky ice blocks (~30..62 m long) with sharp stepped breaks (~6..10 m),
// irregular overhangs/ledges, and per-block vertical step jogs so big blocky shapes survive heavy speed blur!
function brokenIceBlock(s, stepIdx, sideSign, seed) {
  const period = 36.0 + (stepIdx % 3) * 11.0 + (stepIdx % 2) * 6.0 + (sideSign > 0 ? 5.0 : 0.0);
  const phase = seed * 3.17 + stepIdx * 2.71 + (sideSign > 0 ? 7.1 : 1.3);
  const u = (s + sideSign * stepIdx * 17.5) / period + 0.18 * Math.sin(s * 0.0058 + phase) + phase;
  const id = Math.floor(u);
  const f = u - id;

  // Crisp blocky plateau transition between adjacent broken glacier blocks
  const vPrev = h1((id - 1) * 11.3 + stepIdx * 5.7 + seed * 2.9);
  const vCur  = h1(id * 11.3 + stepIdx * 5.7 + seed * 2.9);
  const vNext = h1((id + 1) * 11.3 + stepIdx * 5.7 + seed * 2.9);

  let recess;
  if (f < 0.12) {
    const t = sm(0.0, 0.12, f);
    recess = (vPrev + vCur) * 0.5 * (1 - t) + vCur * t;
  } else if (f > 0.88) {
    const t = sm(0.88, 1.0, f);
    recess = vCur * (1 - t) + (vCur + vNext) * 0.5 * t;
  } else {
    const tilt = (h1(id * 19.7 + stepIdx * 3.1 + seed) - 0.5) * 0.28;
    recess = vCur + (f - 0.5) * tilt;
  }
  recess = Math.max(0.0, Math.min(1.0, recess));

  // Secondary broader buttress swell (~92 m period) so entire gorge walls step in and out organically
  const mu = s / 92.0 + phase * 0.43;
  const macroId = Math.floor(mu);
  const macroF = mu - macroId;
  const mPrev = h1((macroId - 1) * 7.7 + seed * 5.3);
  const mCur  = h1(macroId * 7.7 + seed * 5.3);
  const mNext = h1((macroId + 1) * 7.7 + seed * 5.3);
  let macroB = mCur;
  if (macroF < 0.15) macroB = mPrev * (1 - sm(0, 0.15, macroF)) * 0.5 + mCur * (0.5 + 0.5 * sm(0, 0.15, macroF));
  else if (macroF > 0.85) macroB = mCur * (1 - sm(0.85, 1, macroF) * 0.5) + mNext * sm(0.85, 1, macroF) * 0.5;

  // Per-block vertical step height offset so horizontal ledges fracture jaggedly across vertical joints
  const hJump = (h1(id * 23.1 + stepIdx * 9.3 + seed * 1.7) - 0.5) * 2.0;
  // Crisp vertical joint seam near block boundaries (0..1)
  const joint = 1.0 - sm(0.0, 0.12, Math.min(f, 1.0 - f));

  return {
    depth: recess * 0.72 + macroB * 0.28,
    hJump,
    joint,
    protrude: vCur < 0.42 ? 1.0 : 0.0,
  };
}

function makeCanyonMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec4 aMeta;   // x=s (m), y=hNorm (0=floor..1=ceil), z=zone (1=ice, 2=rockWall, 3=rimSlope, 3.6=tuck), w=latNorm (-1..1)
      in vec3 aRecess; // x=block recess depth (m), y=shelf undercut/joint AO (0..1), z=mouthBlend (0=mouth rock/snow, 1=glacier gorge)
      out vec3 vW;
      out vec3 vN;
      out vec4 vMeta;
      out vec3 vRecess;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vMeta = aMeta;
        vRecess = aRecess;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos; uniform float uTime;
      in vec3 vW;
      in vec3 vN;
      in vec4 vMeta;
      in vec3 vRecess;
      ` + OUT + COMMON + ATMO_GLSL + `
      void main() {
        vec3 Nsmooth = normalize(gl_FrontFacing ? vN : -vN);
        vec3 Nflat = normalize(cross(dFdx(vW), dFdy(vW)));
        if (dot(Nflat, Nsmooth) < 0.0) Nflat = -Nflat;

        vec3 V = normalize(uCamPos - vW);
        float s = vMeta.x;
        float hN = vMeta.y;
        float zone = vMeta.z;
        float latN = vMeta.w;
        float recess = vRecess.x;
        float jointShade = vRecess.y;
        float mouthB = vRecess.z;

        // Match terrain.js alpine lighting & new muted grey-blue shade colour, with dusty glacial slate-blue on ice
        vec3 rawKey = atmoKeyLight(vW) / PI;
        vec3 key = rawKey * vec3(0.95, 1.00, 1.08);
        vec3 ambBase = atmoAmbient(Nsmooth);
        vec3 ambSnow = ambBase * vec3(0.53, 0.52, 0.66);
        vec3 ambRock = ambBase * vec3(0.65, 0.73, 0.95);
        vec3 ambIce  = ambBase * vec3(0.66, 0.78, 0.98);
        vec3 bounceSnow = rawKey * vec3(0.51, 0.51, 0.66) * 0.032;
        vec3 bounceIce  = rawKey * vec3(0.38, 0.50, 0.68) * 0.046;

        // Deeper dramatic gorge shade down low & inside recessed stepped blocks (matches video f0208-f0235!)
        float gorgeAO = mix(0.52, 1.00, smoothstep(0.0, 0.88, hN));
        float recessAO = mix(1.0, 0.48, smoothstep(0.5, 5.5, recess)) * (1.0 - jointShade * 0.30);
        float highSun = smoothstep(0.28, 0.90, hN);

        // Large-scale geological & glacial coordinates (bold 20-70 m forms that survive heavy speed blur!)
        float sideSign = latN < 0.0 ? -1.0 : 1.0;
        float strataY = vW.y * 0.038 + sideSign * s * 0.0042;
        float macro  = vnoise(vec2(s * 0.0085, strataY * 0.50));
        float blockN = vnoise(vec2(s * 0.024 + sideSign * 3.7, strataY * 1.25));
        float medN   = vnoise(vec2(s * 0.056 + vW.y * 0.018, vW.y * 0.058));

        // Organic jagged boundary between dominant glacial ice wall (zone 1) and upper dark alpine rock cliff (zone 2+)
        float zoneWarp = (macro - 0.5) * 0.58 + (blockN - 0.5) * 0.32;
        float zEff = zone + zoneWarp * smoothstep(0.75, 1.25, zone) * (1.0 - smoothstep(2.40, 2.95, zone));

        float wIce  = 1.0 - smoothstep(1.42, 1.84, zEff);
        float wRock = smoothstep(1.42, 1.84, zEff) * (1.0 - smoothstep(2.60, 3.05, zEff));
        float wRim  = smoothstep(2.60, 3.05, zEff);

        vec3 snowAlbBase = vec3(0.84, 0.88, 0.92) * (0.94 + 0.08 * macro);
        vec3 colSum = vec3(0.0);

        // 1) LAYERED STEPPED BROKEN GLACIAL ICE BLOCKS (organic fractured ice, NO brick grid, NO bright veins!)
        if (wIce > 0.005) {
          // Moderate flat-facet weight avoids blocky low-poly triangles while preserving chiseled 3D step silhouettes
          float flatW = mix(0.20, 0.46, smoothstep(0.08, 0.58, mouthB));
          vec3 Nslab = normalize(mix(Nsmooth, Nflat, flatW));

          // Multi-scale dipping glacial compression strata (broad frosted-blue layers alternating with deep glassy bands!)
          float wWarp = (macro - 0.5) * 1.45 + (blockN - 0.5) * 0.55;
          float sDip1 = strataY * 1.95 + wWarp * 0.72;
          float strataBroad = vnoise(vec2(s * 0.014 + wWarp * 0.3, sDip1));
          float strataMed   = vnoise(vec2(s * 0.036 - wWarp * 0.4, strataY * 4.40 - sideSign * s * 0.011 + (blockN - 0.5) * 1.15));
          float strataMix   = smoothstep(0.14, 0.86, strataBroad * 0.58 + strataMed * 0.42);

          // Organic irregular angular ice cleavage planes (steep discontinuous shear fractures -> ZERO brick grid!)
          float qShear1 = s * 0.029 - sideSign * vW.y * 0.0085 + (macro - 0.5) * 1.1;
          float fLine1  = 1.0 - abs(vnoise(vec2(qShear1, vW.y * 0.014 + macro * 0.6)) * 2.0 - 1.0);
          float fMask1  = smoothstep(0.24, 0.72, macro * 0.55 + blockN * 0.45);
          float shearCrk = smoothstep(0.70, 0.96, fLine1) * fMask1 * 0.88;

          // Horizontal chipped ice shelf crevices (discontinuous & warped -> natural broken strata breaks!)
          float hLine = 1.0 - abs(vnoise(vec2(s * 0.018 + wWarp * 0.4, strataY * 2.6 + (medN - 0.5) * 0.4)) * 2.0 - 1.0);
          float hCrk  = smoothstep(0.73, 0.96, hLine) * (0.45 + 0.55 * blockN);

          // Broad angular fractured-slab facet variation (reuses blockN/medN/strataBroad -> fast & sharp!)
          float slabFacet = smoothstep(0.18, 0.82, blockN * 0.54 + strataBroad * 0.24 + medN * 0.22);

          // Crisp chiseled ice normal relief (organic cleaved glacier ice faces, NEVER smooth plastic!)
          vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), Nslab) + vec3(1e-4));
          vec3 nIce = normalize(Nslab
            + tang * ((slabFacet - 0.5) * 0.62 + (medN - 0.5) * 0.36 - shearCrk * 0.46)
            + vec3(0.0, (strataMix - 0.5) * 0.52 - hCrk * 0.44 + (medN - 0.5) * 0.16, 0.0));

          // Calibrated dusty glacial steel-blue / muted teal palette matching video f0208, f0214, f0224, f0235!
          vec3 iceAbyss = vec3(0.028, 0.056, 0.088);
          vec3 iceDeep  = vec3(0.082, 0.148, 0.212);
          vec3 iceBody  = vec3(0.168, 0.278, 0.365);
          vec3 iceLight = vec3(0.315, 0.445, 0.535);
          vec3 iceFrost = vec3(0.665, 0.745, 0.815);

          float blockTone = smoothstep(0.10, 0.90, strataMix * 0.44 + slabFacet * 0.38 + medN * 0.18);
          float recShade = smoothstep(0.6, 5.4, recess);
          vec3 iceAlb = mix(iceDeep, iceBody, mix(0.24, 1.0, blockTone) * mix(1.0, 0.44, recShade));
          // Broad frosty-blue horizontal glacial layers & sunlit fractured faces (NO bright glowing veins!)
          float broadLayer = smoothstep(0.44, 0.84, strataMix * 0.58 + slabFacet * 0.26 + hN * 0.16);
          iceAlb = mix(iceAlb, iceLight, broadLayer * 0.52 * (1.0 - recShade * 0.40));

          // Deep dark slate-navy crevices inside discontinuous shear fractures, broken strata breaks & overhanging undercuts
          float underFace = smoothstep(0.04, -0.32, Nsmooth.y);
          float darkCrev = clamp(hCrk * 0.64 + shearCrk * 0.68 + jointShade * 0.52 + underFace * 0.55, 0.0, 1.0);
          iceAlb = mix(iceAlb, iceAbyss, darkCrev * 0.74);

          // Crisp frosted rime/snow on stepped horizontal ledges (using Nsmooth.y -> ZERO isolated flat white triangles!)
          float upLedge = smoothstep(0.20, 0.60, Nsmooth.y + (strataBroad - 0.5) * 0.22 + (medN - 0.5) * 0.14);
          float benchSnow = smoothstep(0.46, 0.78, Nsmooth.y + (blockN - 0.5) * 0.20) * (1.0 - shearCrk * 0.65);
          iceAlb = mix(iceAlb, iceFrost, upLedge * 0.62);
          iceAlb = mix(iceAlb, snowAlbBase * 0.92, benchSnow * 0.74);

          // Natural mountain gorge-mouth blend (Item 7): rock + snow shoulder smoothly transitioning into glacier ice!
          vec3 mouthRock = mix(vec3(0.088, 0.094, 0.106), vec3(0.168, 0.172, 0.180), blockTone);
          float baseSnowDrift = (1.0 - smoothstep(0.02, 0.20, hN)) * (1.0 - smoothstep(0.0, 0.52, mouthB)) * 0.70;
          float mouthSnow = clamp(smoothstep(0.52, 0.80, Nsmooth.y + (macro - 0.5) * 0.22) * 0.65 + baseSnowDrift, 0.0, 0.90);
          vec3 mouthAlb = mix(mouthRock, snowAlbBase * 0.88, mouthSnow);
          float icePresence = smoothstep(0.02, 0.52, mouthB);
          iceAlb = mix(mouthAlb, iceAlb, icePresence);

          // High-contrast moody glacial canyon lighting: dark shadowed gorge depth + crisp lit fractured facets!
          float ndl = max(dot(nIce, uKeyDir), 0.0);
          float sunAccess = smoothstep(0.14, 0.86, hN) * 0.66 + upLedge * 0.26;
          float sunHit = clamp(sunAccess * (0.18 + 0.82 * ndl), 0.0, 1.0) * mix(0.45, 1.0, icePresence);
          vec3 ambUse = mix(mix(ambRock, ambSnow, mouthSnow), mix(ambIce, ambSnow, benchSnow * 0.58), icePresence);
          vec3 iceBounce = mix(bounceSnow, bounceIce, icePresence * (1.0 - benchSnow * 0.7)) * gorgeAO * (0.60 + 0.40 * (1.0 - recShade));
          vec3 iceDiff = iceAlb * (key * ndl * sunHit * 1.12 + ambUse * gorgeAO * recessAO * (1.0 - darkCrev * 0.24) + iceBounce);

          // Restrained internal glacier translucency + crisp crystalline glint on fractured facets (zero neon veins!)
          vec3 glacierGlow = vec3(0.022, 0.052, 0.080) * (0.28 + 0.72 * broadLayer) * (1.0 - darkCrev * 0.78) * (1.0 - benchSnow) * gorgeAO * icePresence;
          vec3 Hi = normalize(V + uKeyDir);
          float iceSpec = pow(max(dot(nIce, Hi), 0.0), 28.0) * 0.20 * sunHit * (1.0 - benchSnow) * icePresence;
          float fres = pow(1.0 - max(dot(nIce, V), 0.0), 4.0);
          vec3 iceRimGlint = vec3(0.20, 0.30, 0.42) * fres * 0.08 * gorgeAO * (1.0 - benchSnow * 0.85) * icePresence;

          colSum += (iceDiff + glacierGlow + key * iceSpec + iceRimGlint) * wIce;
        }

        // 2) UPPER DARK CRAGGY ALPINE ROCK CLIFF & RIM (matches terrain.js dark fractured slate so above-ceiling seam vanishes!)
        if (wRock + wRim > 0.005) {
          float wAllRock = wRock + wRim;
          float flatR = mix(0.32, 0.72, smoothstep(0.08, 0.55, mouthB));
          vec3 Nrock = normalize(mix(Nsmooth, Nflat, flatR));
          // World-space slanted geological strata & steep vertical fractures matching terrain.js ROCK_BAKE!
          float rStrata1 = vnoise(vec2(s * 0.015, vW.y * 0.028 + sideSign * s * 0.0055));
          float rVert1   = 1.0 - abs(vnoise(vec2(s * 0.042 + vW.y * 0.006, vW.y * 0.016)) * 2.0 - 1.0);
          float rCrk     = smoothstep(0.62, 0.94, rVert1) * 0.88;
          float rFacet   = smoothstep(0.14, 0.86, rStrata1 * 0.54 + blockN * 0.24 + medN * 0.22);

          // Calibrated to terrain.js rockDark/rockMid/rockWarm with rich dark charcoal depth on steep gorge walls!
          vec3 rDark = vec3(0.060, 0.066, 0.078);
          vec3 rMid  = vec3(0.132, 0.130, 0.136);
          vec3 rWarm = vec3(0.192, 0.184, 0.176);
          vec3 rockAlb = mix(rDark, rMid, rFacet);
          rockAlb = mix(rockAlb, rWarm, smoothstep(0.50, 0.86, rFacet) * 0.36);
          rockAlb *= (1.0 - rCrk * 0.46);

          // Predominantly dark craggy alpine rock along the gorge rim with ONLY patchy irregular drifted snow pockets
          // (using world-space macro breakup + Nsmooth.y -> ZERO straight pale snow band along the rim from above!)
          float snowPatchN = vnoise(vec2(vW.x * 0.014 + 2.3, vW.z * 0.014 - 5.1));
          float rockSnowScore = Nsmooth.y * 0.88 + (snowPatchN - 0.5) * 0.74 + (medN - 0.5) * 0.28 - rCrk * 0.42 - 0.18;
          float rockSnow = smoothstep(0.50, 0.58, rockSnowScore);
          vec3 albR = mix(rockAlb, snowAlbBase * 0.94, rockSnow);

          vec3 tangR = normalize(cross(vec3(0.0, 1.0, 0.0), Nrock) + vec3(1e-4));
          vec3 nR = normalize(Nrock
            + tangR * ((rVert1 - 0.5) * 0.52 - rCrk * 0.38 + (medN - 0.5) * 0.24)
            + vec3(0.0, (rStrata1 - 0.5) * 0.48 + (medN - 0.5) * 0.20, 0.0));
          float ndlR = max(dot(nR, uKeyDir), 0.0);
          // Match terrain.js shaded rock + shaded snow lighting so canyon rim merges invisibly into terrain cliffs!
          float aoR = mix(gorgeAO * recessAO, mix(0.76, 0.96, snowPatchN), wRim / wAllRock);
          vec3 ambR = mix(ambRock, ambSnow, rockSnow) * aoR;
          vec3 rockFill = vec3(0.009, 0.013, 0.021) * (1.0 - rockSnow) * aoR;
          float sunR = mix(0.20, 0.74, highSun) * mix(1.0, 0.70, wRim / wAllRock);
          colSum += (albR * (key * ndlR * sunR + ambR + bounceSnow * aoR) + rockFill) * wAllRock;
        }

        float wSum = max(wIce + wRock + wRim, 1e-4);
        vec3 col = colSum / wSum;
        float heat = mix(0.34, 0.48, (wRock + wRim) / wSum);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(heat, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

// Feathered wind-drifted snow & scoured glacier canyon floor ribbon:
// - Broad, soft-edged wind-swept snow drift tongues & darker blue-slate scoured ice troughs (35-100 m scale!)
// - Matches terrain.js new shade colour (~82,102,134 shaded snow on screen) + video f0208-f0235 contrast
// - Blends organically into valley snow over ~76 m at entry & exit (Item 7: zero straight floor edge!)
function makeCanyonFloorMat(ctx) {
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
    side: THREE.FrontSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec4 aMeta; // x=s (m), y=sLocal (m from seg.s0), z=segLen (m), w=latNorm (-1..1)
      out vec3 vW;
      out vec3 vN;
      out vec4 vMeta;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vMeta = aMeta;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos;
      in vec3 vW;
      in vec3 vN;
      in vec4 vMeta;
      ` + OUT + COMMON + ATMO_GLSL + `
      // Fast single-pass wind-swept canyon snow drift field (5 vnoise total, analytical directional slope from coarse taps!)
      void main() {
        float s = vMeta.x;
        float sLocal = vMeta.y;
        float segLen = max(vMeta.z, 1.0);
        float latN = vMeta.w;

        // Organic wind-drift feathering over ~76 m at entry & exit -> ZERO hard straight floor edge!
        float driftL = vnoise(vec2(s * 0.010, latN * 2.1));
        float driftS = vnoise(vec2(s * 0.032, latN * 4.8 + driftL * 1.2));
        float edgeWobble = (driftL - 0.5) * 34.0 + (driftS - 0.5) * 14.0 - (1.0 - latN * latN) * 12.0;
        float entryA = smoothstep(0.0, 1.0, (sLocal - 4.0 + edgeWobble) / 76.0);
        float exitA  = smoothstep(0.0, 1.0, (segLen - sLocal - 4.0 + edgeWobble) / 76.0);
        float alpha = entryA * exitA;
        if (alpha < 0.004) discard;

        vec3 Nsmooth = normalize(vN);
        vec3 V = normalize(uCamPos - vW);
        vec3 rawKey = atmoKeyLight(vW) / PI;
        vec3 key = rawKey * vec3(0.95, 1.00, 1.08);
        // Lead-matched shaded snow ambient (terrain.js: ~82,102,134 shaded snow on screen, NOT neon blue!)
        vec3 ambSnow = atmoAmbient(Nsmooth) * vec3(0.53, 0.54, 0.68);
        vec3 ambIce  = atmoAmbient(Nsmooth) * vec3(0.56, 0.72, 0.92);
        vec3 bounce  = rawKey * vec3(0.51, 0.51, 0.66) * 0.030;

        // Elongated wind-swept diagonal snow drift tongues (~55-120 m along s, ~18-32 m wide) in 3 noise taps!
        float w1 = (driftL - 0.5) * 1.45;
        vec2 pA = vec2(s * 0.0078 + latN * 0.72 + w1 * 0.40, latN * 1.65 - s * 0.0032 + (driftS - 0.5) * 0.28);
        vec2 pB = vec2(s * 0.0165 - latN * 0.55 + (driftS - 0.5) * 0.25, latN * 2.85 + s * 0.0062 + w1 * 0.26);
        float dBig = vnoise(pA);
        float dMed = vnoise(pB);
        float hC = dBig * 0.58 + dMed * 0.30 + driftS * 0.12;
        // Fast single-tap directional slope for windward vs leeward drift shading (saves 10 vnoise calls per pixel!)
        float gS = (dBig - vnoise(pA + vec2(0.06, -0.025))) * 2.1;
        float gL = (dMed - driftL) * 0.85;

        // Asymmetric wind-packed snow drifts piled along wall bases vs darker wind-scoured ice coves
        float wallBankBias = vnoise(vec2(s * 0.0078 + (latN < 0.0 ? 2.1 : 9.4), 1.7));
        float nearWall = smoothstep(0.56, 0.97, abs(latN) + (driftL - 0.5) * 0.26);
        float wallSnowBank = nearWall * smoothstep(0.40, 0.74, wallBankBias);
        float wallIceCove  = nearWall * (1.0 - smoothstep(0.30, 0.62, wallBankBias));

        // Broad soft snow-drift banks (~50% coverage) over darker blue-slate wind-scoured glacier ice troughs!
        float driftMask = clamp(smoothstep(0.35, 0.66, hC) + wallSnowBank * 0.42 - wallIceCove * 0.52, 0.0, 1.0);
        float swellShade = smoothstep(0.28, 0.78, hC);

        // Cool shaded canyon snow drifts (~88-124 on screen) + darker scoured glacier ice channels (~52-80)!
        vec3 driftSnow  = vec3(0.76, 0.81, 0.87) * (0.86 + 0.18 * swellShade + 0.06 * (driftS - 0.5));
        vec3 scouredIce = vec3(0.18, 0.31, 0.42) * (0.84 + 0.24 * driftS);
        vec3 deepTrough = vec3(0.10, 0.20, 0.30);
        vec3 iceBase = mix(deepTrough, scouredIce, smoothstep(0.18, 0.62, hC) * (1.0 - wallIceCove * 0.55));

        float gorgePresence = smoothstep(0.12, 0.82, alpha);
        float effDrift = mix(1.0, driftMask, gorgePresence);
        vec3 floorAlb = mix(iceBase, driftSnow, effDrift);

        // Soft directional slope relief across windward vs leeward drift faces
        vec3 nFloor = normalize(Nsmooth + vec3(gL * 0.28, 0.0, gS * 0.28));
        float ndlF = max(dot(nFloor, uKeyDir), 0.0);
        float driftSun = 0.05 + 0.15 * smoothstep(0.35, 0.84, hC);
        float floorAO = mix(0.90, 0.66, nearWall) * mix(0.80, 1.06, swellShade);
        vec3 ambUse = mix(ambIce, ambSnow, effDrift) * floorAO;
        vec3 col = floorAlb * (key * ndlF * driftSun + ambUse + bounce * floorAO);

        // Restrained icy grazing sheen ONLY on bare wind-scoured glacier ice channels
        float fresF = pow(1.0 - max(dot(nFloor, V), 0.0), 4.0);
        col += vec3(0.05, 0.12, 0.18) * fresF * 0.15 * (1.0 - effDrift) * gorgePresence;

        vec3 outC = atmoApply(col, vW);
        float distKm = length(vW - uCamPos) * 0.001;
        oColor = vec4(outC * alpha, alpha);
        oData = vec4(heatApply(0.34, vW - uCamPos) * alpha, distKm * alpha, 0.0, alpha);
      }
    `,
  });
}

// Chunky broken angular glacier-slab ice bridge with thick pillowy snow crust & deep blue-teal fractured underside
function makeIceBridgeMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec2 aKind; // x: 0=broken ice slab, 1=thick uneven snow cap, 2=fractured icicle; y: undersideAO
      out vec3 vW;
      out vec3 vN;
      out vec2 vKind;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vKind = aKind;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos;
      in vec3 vW;
      in vec3 vN;
      in vec2 vKind;
      ` + OUT + COMMON + ATMO_GLSL + `
      void main() {
        vec3 Nsmooth = normalize(gl_FrontFacing ? vN : -vN);
        vec3 Nflat = normalize(cross(dFdx(vW), dFdy(vW)));
        if (dot(Nflat, Nsmooth) < 0.0) Nflat = -Nflat;
        float isSnow = smoothstep(0.45, 0.85, vKind.x) * (1.0 - smoothstep(1.35, 1.75, vKind.x));
        float isIcicle = smoothstep(1.45, 1.85, vKind.x);
        vec3 N = normalize(mix(Nflat, Nsmooth, isSnow * 0.64 + 0.24));

        vec3 V = normalize(uCamPos - vW);
        vec3 rawKey = atmoKeyLight(vW) / PI;
        vec3 key = rawKey * vec3(0.95, 1.00, 1.08);
        vec3 ambBase = atmoAmbient(N);
        vec3 ambSnow = ambBase * vec3(0.53, 0.54, 0.68);
        vec3 ambIce  = ambBase * vec3(0.66, 0.78, 0.98);

        float n1 = fbm(vW.xz * 0.055 + vW.y * 0.045, 2);
        float n2 = vnoise(vW.xy * 0.16 + vW.z * 0.14);

        vec3 iceDark  = vec3(0.082, 0.148, 0.212);
        vec3 iceMid   = vec3(0.175, 0.295, 0.380);
        vec3 iceEdge  = vec3(0.450, 0.590, 0.675);
        vec3 snowTop  = vec3(0.84, 0.88, 0.92) * (0.94 + 0.08 * n1);

        float underShade = smoothstep(-0.72, 0.46, N.y);
        vec3 iceAlb = mix(iceDark, iceMid, smoothstep(0.18, 0.78, n1 * 0.6 + n2 * 0.4) * (0.42 + 0.58 * underShade));
        iceAlb = mix(iceAlb, iceEdge, smoothstep(0.56, 0.88, n2) * underShade * 0.42);

        float topSnowMask = max(isSnow, smoothstep(0.54, 0.80, Nsmooth.y + (n1 - 0.5) * 0.20) * (1.0 - isIcicle));
        vec3 alb = mix(iceAlb, snowTop, topSnowMask);
        alb = mix(alb, mix(vec3(0.14, 0.28, 0.37), vec3(0.52, 0.68, 0.76), n2), isIcicle * 0.75);

        float ndl = max(dot(N, uKeyDir), 0.0);
        float sunAccess = mix(0.22, 0.88, smoothstep(-0.15, 0.55, N.y));
        float ao = mix(0.62, 1.0, underShade);
        vec3 ambUse = mix(ambIce, ambSnow, topSnowMask) * ao;
        vec3 col = alb * (key * ndl * sunAccess + ambUse + rawKey * vec3(0.51, 0.51, 0.66) * 0.030);

        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.6);
        vec3 H = normalize(V + uKeyDir);
        col += key * pow(max(dot(N, H), 0.0), 32.0) * 0.20 * sunAccess * (1.0 - topSnowMask);
        col += atmoSky(reflect(-V, N)) * fres * 0.10 * (1.0 - topSnowMask);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(0.34, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

// Build one watertight canyon segment (stepped icy blocks + steeply sloped dark craggy rock upper walls + feathered floor):
// - Left and right walls are separate inward-facing FrontSide strips that follow heights.heightAt() at runtime
// - 5 bold stepped glacier strata tiers (10 ice verts) with irregular broken protruding/overhanging icy blocks
// - Steeply sloped fractured dark alpine rock rises from the top of the ice straight into the runtime mountain cliff
//   with a jagged, organically undulating seam height (±28 m along s) -> ZERO straight horizontal rim line from above!
// - Strict collision alignment: 0.000 m inside halfW; primary flight zone tightly seated near halfW;
//   nothing protrudes above ceil outside solid terrain!
function buildCanyonSegment(course, heights, seg) {
  const PAD = 24;
  const s0 = seg.s0 - PAD;
  const s1 = seg.s1 + PAD;
  const segLen = Math.max(1, seg.s1 - seg.s0);
  const step = 7;
  const rows = Math.max(4, Math.ceil((s1 - s0) / step));

  // 5 major irregular stepped ice strata (each has bottom-of-riser + top-of-riser = 10 ice vertices)
  const N_STEPS = 5;
  const N_ICE = N_STEPS * 2;
  const STEP_BOUNDS = [
    [0.02, 0.20],
    [0.24, 0.40],
    [0.44, 0.61],
    [0.65, 0.80],
    [0.84, 0.99],
  ];
  // Wall strip columns per side:
  // tuck2, tuck1, rimJoin, rock3, rock2, rock1, N_ICE (10), foot = 17 cols
  const SIDE_COLS = N_ICE + 7;

  const PL = [], ML = [], RL = [], IL = [];
  const PR = [], MR = [], RR = [], IR = [];
  const f = course.frame(), v = new THREE.Vector3();

  // Reusable 1D terrain cross-section profile (0..126 m outside hw at 3 m spacing)
  const PROF_N = 43;
  const PROF_STEP = 3.0;
  const gProf = new Float32Array(PROF_N);

  for (let j = 0; j <= rows; j++) {
    const s = Math.min(s1, s0 + j * step);
    course.at(s, f);
    const H = Math.max(60, f.ceil - f.floor);
    const hw = f.halfW;
    const sampleGround = lat => (!heights ? f.floor : heights.heightAt(f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat));

    // Asymmetric gorge-mouth emergence & rock-to-ice blend over ~240 m (Item 7: zero spikes or flat mouth slabs!)
    const emergeL = sm(seg.s0 + 20, seg.s0 + 265, s) * (1 - sm(seg.s1 - 210, seg.s1 - 12, s));
    const emergeR = sm(seg.s0 + 48, seg.s0 + 295, s) * (1 - sm(seg.s1 - 190, seg.s1 - 4, s));
    const mouthL  = sm(seg.s0 + 30, seg.s0 + 195, s) * (1 - sm(seg.s1 - 165, seg.s1 - 16, s));
    const mouthR  = sm(seg.s0 + 58, seg.s0 + 225, s) * (1 - sm(seg.s1 - 145, seg.s1 - 6, s));

    // Dominant asymmetric blue-teal glacier ice wall (50%..78% of canyon height, matching f0208-f0235!)
    const asymWave = Math.sin(s * 0.0046 + 0.5) * 0.64 + Math.cos(s * 0.0096 + 2.1) * 0.36;
    const iceFracL = 0.64 + 0.14 * asymWave + (fbm1(s * 0.0074 + 3.1) - 0.5) * 0.14;
    const iceFracR = 0.64 - 0.14 * asymWave + (fbm1(s * 0.0070 + 17.4) - 0.5) * 0.14;

    const buildSide = (sideSign, iceFracRaw, emergeSide, mouthSide, seed) => {
      // Sample runtime 1D terrain wall profile outward from hw
      let maxTerr75 = f.floor;
      for (let k = 0; k < PROF_N; k++) {
        const gh = sampleGround(sideSign * (hw + k * PROF_STEP));
        gProf[k] = gh;
        if (k <= 25 && gh > maxTerr75) maxTerr75 = gh;
      }
      const hasMountain = heights && (maxTerr75 > f.floor + 28.0);
      const gAtD = d => {
        const u = Math.max(0, Math.min(PROF_N - 1.001, d / PROF_STEP));
        const k = u | 0, fr = u - k;
        return gProf[k] + (gProf[k + 1] - gProf[k]) * fr;
      };
      const dTerrAt = y => {
        if (!hasMountain) return 26.0;
        if (gProf[0] >= y) return 0.0;
        for (let k = 1; k < PROF_N; k++) {
          if (gProf[k] >= y) {
            const g0 = gProf[k - 1], g1 = gProf[k];
            const fr = g1 > g0 + 1e-4 ? (y - g0) / (g1 - g0) : 0;
            return (k - 1 + fr) * PROF_STEP;
          }
        }
        return (PROF_N - 1) * PROF_STEP;
      };

      const iceFrac = Math.min(0.78, Math.max(0.50, iceFracRaw));
      const fullIceH = H * iceFrac;
      const mouthRough = 0.84 + 0.30 * fbm1(s * 0.024 + seed * 3.7);
      const heightScale = Math.min(1.0, (0.04 + 0.96 * sm(0.0, 0.95, emergeSide)) * (1.0 + (mouthRough - 1.0) * (1.0 - emergeSide * 0.6)));
      const maxIceY = hasMountain ? Math.max(f.floor + 18.0, Math.min(f.ceil - 22.0, maxTerr75 - 22.0)) : f.floor + fullIceH;
      const iceTopY = Math.min(maxIceY, f.floor + fullIceH * heightScale);

      const dSculpt = new Array(N_ICE);
      const jShade  = new Array(N_ICE);
      const yTier   = new Array(N_ICE);
      const dFinal  = new Array(N_ICE);

      // Broken cantilevered icy blocks & irregular stepped ledges (NOT uniform monotonic stairs!)
      const ledgeWave = 0.5 + 0.5 * Math.sin(s * 0.0068 + seed * 2.1);
      for (let st = 0; st < N_STEPS; st++) {
        const blk = brokenIceBlock(s, st, sideSign, seed);
        const baseStep = st * (0.45 + 0.45 * (st >= 3 ? 1.2 : ledgeWave));
        const dBlock = baseStep + blk.depth * 4.2 - blk.protrude * 1.1;
        const riserTilt = blk.protrude > 0.5 ? -0.50 : 0.32;

        const [thBot, thTop] = STEP_BOUNDS[st];
        const iceSpan = Math.max(12.0, iceTopY - f.floor);
        const yJog = blk.hJump * 4.2 * sm(0.15, 0.75, emergeSide);
        const yBot = f.floor + Math.max(1.5, iceSpan * thBot + (st === 0 ? 0.0 : yJog * 0.85));
        const yTop = f.floor + Math.min(iceSpan, Math.max(yBot - f.floor + 4.5, iceSpan * thTop + yJog));

        const iBot = st * 2;
        const iTop = st * 2 + 1;
        dSculpt[iBot] = dBlock;
        dSculpt[iTop] = dBlock + riserTilt;
        yTier[iBot] = yBot;
        yTier[iTop] = yTop;
        jShade[iBot] = Math.min(1.0, blk.joint * 0.72 + (st > 0 ? 0.60 : 0.15));
        jShade[iTop] = Math.min(1.0, blk.joint * 0.58);
      }

      // Strict collision seating: innermost ice face in primary flight zone (steps 0..2, y ~ 2..75 m) sits at [0.20, 0.42] m
      // outside halfW (0.000 m inside halfW!) and all ice tiers stay within [0.18, 7.6] m of halfW!
      let minFlight = dSculpt[0];
      for (let t = 1; t <= 5; t++) if (dSculpt[t] < minFlight) minFlight = dSculpt[t];
      const seatTarget = 0.20 + 0.18 * (0.5 + 0.5 * Math.sin(s * 0.0085 + seed));
      const shift = minFlight - seatTarget;
      for (let t = 0; t < N_ICE; t++) {
        dSculpt[t] = Math.max(0.18, Math.min(7.6, dSculpt[t] - shift));
      }

      // Two-stage oblique emergence from BEHIND the runtime terrain cliff (preserves Item 7 spotless canyon mouth!)
      for (let t = 0; t < N_ICE; t++) {
        const th = STEP_BOUNDS[t >> 1][t & 1];
        const yt = yTier[t];
        const dt = dTerrAt(yt);
        const dVis = Math.max(0.18, Math.min(dSculpt[t], Math.max(0.18, dt - 1.8)));
        const dBur = Math.min(112.0, Math.max(dSculpt[t] + 6.0, dt + 9.0));
        const tierJag = (n1(t * 2.7 + seed * 1.9) - 0.5) * 0.08 + th * 0.26;
        const emSkin = sm(Math.max(0, tierJag), Math.min(0.68, 0.34 + tierJag), emergeSide);
        const emFull = sm(0.36 + tierJag * 0.45, Math.min(1.0, 0.94 + tierJag * 0.25), emergeSide);
        const dSkin = Math.max(dVis, Math.max(0.18, dt - 1.2 - 1.6 * emSkin));
        const dStage1 = dBur * (1 - emSkin) + dSkin * emSkin;
        const df = dStage1 * (1 - emFull) + dVis * emFull;
        dFinal[t] = Math.max(0.18, df);
        if (emSkin < 0.15) {
          const sinkW = 1.0 - emSkin / 0.15;
          yTier[t] = Math.min(yt, gAtD(dFinal[t]) - 4.0 * sinkW);
        }
      }

      // STEEP DARK FRACTURED ALPINE ROCK SLOPE rising organically into the runtime mountain cliff!
      // Vary joinTargetY broadly & irregularly (±26 m along s) so there is NEVER a straight horizontal seam line from above!
      const topIceY = yTier[N_ICE - 1];
      const topIceD = dFinal[N_ICE - 1];
      const rockBlk = brokenIceBlock(s, 7, sideSign, seed + 4.3);
      const rockEm = sm(0.24, 0.90, emergeSide);

      const seamUndul = (fbm1(s * 0.011 + seed * 4.3) - 0.46) * 42.0 + (n1(s * 0.029 + seed * 8.1) - 0.5) * 18.0;
      const rawJoinY = Math.max(topIceY + 18.0, f.ceil + 4.0 + seamUndul);
      const joinTargetY = hasMountain ? Math.min(maxTerr75 - 4.0, rawJoinY) : Math.min(f.ceil - 2.0, rawJoinY);
      const dtJoin = dTerrAt(joinTargetY);
      const dRimJoin = Math.min(116.0, Math.max(topIceD + 8.0, dtJoin + 2.5));
      // Seam vertex sits strictly BEHIND solid terrain (gAtD(dRimJoin) - 0.8) so zero overhang/floating seam!
      const yRimJoin = hasMountain
        ? Math.min(joinTargetY + 4.0, gAtD(dRimJoin) - 0.8)
        : Math.min(topIceY + 1.0, gAtD(dRimJoin) - (1 - emergeSide) * 5.0);

      // 3 steep jagged rock cliff columns rising continuously from (topIceD, topIceY) into (dRimJoin, yRimJoin):
      // Every column inside d < dtJoin stays strictly <= ceil - 1.0 m (safe when flying over ceiling!) AND
      // matches terrain.js's dark steep craggy rock cliff (NO pale smooth strip, NO flat canal top!)
      const buildRockSlopePt = (uD, uY, cragAmp, emOff, seedOff) => {
        const cragY = (fbm1(s * 0.022 + seed * 3.1 + seedOff) - 0.5) * cragAmp * rockEm;
        const cragD = (rockBlk.depth - 0.5) * 5.2 * rockEm;
        const yRaw = topIceY + (yRimJoin - topIceY) * uY + cragY;
        const dRaw = topIceD + (dRimJoin - topIceD) * uD + cragD;
        // Clamp below ceil - 1.0 m wherever we sit in front of terrain (or strictly below gAtD once inside terrain!)
        const dtCeil = dTerrAt(f.ceil);
        const yMaxAllowed = dRaw < dtCeil - 1.0 ? f.ceil - 1.0 : Math.min(yRimJoin, gAtD(dRaw) - 0.6);
        const yClamped = Math.min(yMaxAllowed, Math.max(topIceY + 1.5, yRaw));
        const dt = dTerrAt(yClamped);
        const dVis = Math.max(topIceD + 0.8, Math.min(dRaw, Math.max(topIceD + 1.0, dt - 0.6)));
        const dBur = Math.min(116.0, Math.max(dVis + 6.0, dt + 8.0));
        const em = sm(emOff, Math.min(1.0, emOff + 0.52), emergeSide);
        const dOut = dBur * (1 - em) + dVis * em;
        const yOut = em < 0.18
          ? Math.min(yClamped, gAtD(dOut) - 4.0 * (1 - em / 0.18))
          : yClamped;
        return { d: dOut, y: yOut };
      };

      const rock1 = buildRockSlopePt(0.22, 0.34, 10.0, 0.22, 1.1);
      const rock2 = buildRockSlopePt(0.50, 0.64, 14.0, 0.28, 4.7);
      const rock3 = buildRockSlopePt(0.78, 0.86, 12.0, 0.34, 8.3);

      // Strictly buried behind terrain cliff (NEVER above gAtD -> zero spikes!)
      const dTuck1 = Math.min(120.0, dRimJoin + 9.0);
      const yTuck1 = Math.min(yRimJoin + 3.0, gAtD(dTuck1) - 6.0);
      const dTuck2 = Math.min(124.0, dTuck1 + 14.0);
      const yTuck2 = Math.min(yTuck1, gAtD(dTuck2) - 16.0);

      // Foot extends safely below floor/ground so wall meets the feathered floor watertight
      const dFoot = dFinal[0];
      const yFoot = Math.min(f.floor, gAtD(dFoot)) - 4.5;

      const pts = [
        { lat: sideSign * (hw + dTuck2),   y: yTuck2,   hN: 1.00, zone: 3.6, latN: sideSign, rec: 4.0, jnt: 0.0, mb: mouthSide },
        { lat: sideSign * (hw + dTuck1),   y: yTuck1,   hN: 0.99, zone: 3.4, latN: sideSign, rec: 3.0, jnt: 0.0, mb: mouthSide },
        { lat: sideSign * (hw + dRimJoin), y: yRimJoin, hN: 0.98, zone: 3.2, latN: sideSign, rec: 1.8, jnt: 0.0, mb: mouthSide },
        { lat: sideSign * (hw + rock3.d),  y: rock3.y,  hN: 0.94, zone: 2.9, latN: sideSign, rec: 2.0, jnt: rockBlk.joint * 0.4, mb: mouthSide },
        { lat: sideSign * (hw + rock2.d),  y: rock2.y,  hN: 0.88, zone: 2.3, latN: sideSign, rec: rockBlk.depth * 3.2, jnt: rockBlk.joint * 0.65, mb: mouthSide },
        { lat: sideSign * (hw + rock1.d),  y: rock1.y,  hN: Math.min(0.84, iceFrac + 0.12), zone: 2.0, latN: sideSign, rec: rockBlk.depth * 3.6, jnt: 0.50, mb: mouthSide },
      ];
      for (let t = N_ICE - 1; t >= 0; t--) {
        const th = STEP_BOUNDS[t >> 1][t & 1];
        pts.push({
          lat: sideSign * (hw + dFinal[t]),
          y: yTier[t],
          hN: iceFrac * th,
          zone: 1.0,
          latN: sideSign,
          rec: Math.max(0, dSculpt[t] - seatTarget) * sm(0.15, 0.75, emergeSide),
          jnt: jShade[t] * sm(0.15, 0.65, emergeSide),
          mb: mouthSide,
        });
      }
      pts.push({
        lat: sideSign * (hw + dFoot),
        y: yFoot,
        hN: 0.0,
        zone: 1.0,
        latN: sideSign,
        rec: 0.6,
        jnt: 0.3,
        mb: mouthSide,
      });
      return pts;
    };

    const leftPts  = buildSide(-1, iceFracL, emergeL, mouthL, 1.3);
    const rightPts = buildSide( 1, iceFracR, emergeR, mouthR, 6.7);

    // Left strip: tuck2 (0) -> foot (SIDE_COLS-1) => FrontSide faces +right (inward!)
    for (let k = 0; k < SIDE_COLS; k++) {
      const q = leftPts[k];
      across(f, q.lat, q.y, v);
      PL.push(v.x, v.y, v.z);
      ML.push(s, q.hN, q.zone, q.latN);
      RL.push(q.rec, q.jnt, q.mb);
    }
    // Right strip: foot (SIDE_COLS-1) -> tuck2 (0) => FrontSide faces -right (inward!)
    for (let k = SIDE_COLS - 1; k >= 0; k--) {
      const q = rightPts[k];
      across(f, q.lat, q.y, v);
      PR.push(v.x, v.y, v.z);
      MR.push(s, q.hN, q.zone, q.latN);
      RR.push(q.rec, q.jnt, q.mb);
    }
  }

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < SIDE_COLS - 1; i++) {
      const a = j * SIDE_COLS + i, b = a + 1, c = a + SIDE_COLS, d = c + 1;
      IL.push(a, b, c, b, d, c);
      IR.push(a, b, c, b, d, c);
    }
  }

  const makeStripGeo = (P, M, R, I) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(M, 4));
    g.setAttribute('aRecess', new THREE.Float32BufferAttribute(R, 3));
    g.setIndex(I);
    g.computeVertexNormals();
    return g;
  };
  const wallGeo = mergeGeos([makeStripGeo(PL, ML, RL, IL), makeStripGeo(PR, MR, RR, IR)]);

  // Separate feathered canyon floor ribbon (follows heights.heightAt() at runtime, blends smoothly over ~76 m!)
  const fS0 = seg.s0 - 12;
  const fS1 = seg.s1 + 12;
  const fStep = 10;
  const fRows = Math.max(4, Math.ceil((fS1 - fS0) / fStep));
  const F_FRACS = [-1.14, -0.92, -0.60, -0.28, 0.0, 0.28, 0.60, 0.92, 1.14];
  const F_COLS = F_FRACS.length;
  const FP = [], FM = [], FI = [];

  for (let j = 0; j <= fRows; j++) {
    const s = Math.min(fS1, fS0 + j * fStep);
    const sLocal = s - seg.s0;
    course.at(s, f);
    const hw = f.halfW;
    const coveAmp = sm(20, 110, sLocal) * (1 - sm(segLen - 110, segLen - 20, sLocal));
    for (let k = 0; k < F_COLS; k++) {
      const fn = F_FRACS[k];
      const lat = fn * hw;
      const wx = f.pos.x + f.right.x * lat;
      const wz = f.pos.z + f.right.z * lat;
      const gh = heights ? heights.heightAt(wx, wz) : f.floor;
      const baseY = Math.abs(fn) <= 1.0 ? Math.max(f.floor, gh) : Math.max(f.floor, Math.min(gh, f.floor + 2.5));
      const coveLift = Math.pow(Math.min(1.0, Math.abs(fn)), 3.6) * 0.55 * coveAmp;
      const driftSwell = 0.22 * n1(s * 0.0078 + fn * 0.72) * coveAmp * (1.0 - Math.min(1.0, Math.abs(fn)) * 0.4);
      v.set(wx, baseY + 0.14 + coveLift + driftSwell, wz);
      FP.push(v.x, v.y, v.z);
      FM.push(s, sLocal, segLen, Math.max(-1, Math.min(1, fn)));
    }
  }
  for (let j = 0; j < fRows; j++) {
    for (let i = 0; i < F_COLS - 1; i++) {
      const a = j * F_COLS + i, b = a + 1, c = a + F_COLS, d = c + 1;
      FI.push(a, b, c, b, d, c);
    }
  }
  const floorGeo = new THREE.BufferGeometry();
  floorGeo.setAttribute('position', new THREE.Float32BufferAttribute(FP, 3));
  floorGeo.setAttribute('aMeta', new THREE.Float32BufferAttribute(FM, 4));
  floorGeo.setIndex(FI);
  floorGeo.computeVertexNormals();

  return { wallGeo, floorGeo };
}

// Build a chunky BROKEN ANGULAR GLACIAL ICE SLAB bridge with a thick, uneven pillowy snow crust perched on top,
// joined deeply into both canyon walls AND terrain cliffs (+44 m past halfW) so ends never float from below or above!
function buildIceArch(course, arch, seedIdx) {
  const geos = [];
  const f = course.frame();
  course.at(arch.s, f);

  const halfSpan = Math.max(arch.half + 36, f.halfW + 44);
  const archDepth = arch.depth ?? arch.thickness;
  const skew = (seedIdx % 2 === 0 ? 1 : -1) * 0.14;
  const tilt = (seedIdx % 2 === 0 ? 1 : -1) * 4.2;
  const p = new THREE.Vector3();

  // A) Broken blocky angular ice slab body
  const SEGS = 20;
  const profAng = [
    [-0.98,  0.46],
    [-1.12, -0.18],
    [-0.82, -0.96],
    [-0.10, -1.06],
    [ 0.64, -0.90],
    [ 1.08, -0.24],
    [ 0.96,  0.48],
    [ 0.05,  0.68],
  ];
  const RING = profAng.length;
  const P = [], K = [], I = [];

  for (let i = 0; i <= SEGS; i++) {
    const u = i / SEGS, xN = u * 2 - 1, lat = xN * halfSpan, edge = Math.abs(xN);
    const archCurve = (1 - edge * edge) * 3.0;
    const buttress = Math.pow(Math.max(0, edge - 0.44) / 0.56, 1.55) * 20.0;
    const blockId = Math.floor(u * 7.0 + seedIdx * 2.3);
    const stepH = (h1(blockId * 7.1 + seedIdx) - 0.5) * 3.8;
    const stepZ = (h1(blockId * 13.7 + seedIdx * 3) - 0.5) * 4.4;
    const cragBot = Math.max(-0.2, (tri1(u * 5.2 + seedIdx * 4.1) - 0.5) * 3.0);

    const yBot = f.floor + arch.bottom + archCurve + xN * tilt - buttress + cragBot;
    const yIceTop = f.floor + arch.bottom + arch.thickness * 0.78 + archCurve * 0.4 + xN * tilt + buttress * 0.35 + stepH;
    const yMid = (yBot + yIceTop) * 0.5;
    const rY = Math.max(3.0, (yIceTop - yBot) * 0.5);
    const rZ = Math.max(3.6, archDepth * 0.48 * (1.0 + buttress * 0.045) + (h1(blockId * 5.3) - 0.5) * 3.4);
    const zCenter = lat * skew + stepZ;

    for (let k = 0; k <= RING; k++) {
      const [pz, py] = profAng[k % RING];
      const jag = 0.82 + 0.36 * h1(i * 19.3 + (k % RING) * 7.1 + seedIdx * 11.7);
      const localY = yMid + py * rY * (py > 0 ? 1.0 : jag);
      const localZ = zCenter + pz * rZ * jag;
      p.copy(f.pos).addScaledVector(f.right, lat).addScaledVector(f.tan, localZ).setY(localY);
      P.push(p.x, p.y, p.z);
      K.push(0.0, py > 0 ? 1.0 : 0.0);
    }
  }
  const stride = RING + 1;
  for (let i = 0; i < SEGS; i++) {
    for (let k = 0; k < RING; k++) {
      const a = i * stride + k, b = a + 1, c = a + stride, d = c + 1;
      I.push(a, b, c, b, d, c);
    }
  }
  const slabGeo = new THREE.BufferGeometry();
  slabGeo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  slabGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(K, 2));
  slabGeo.setIndex(I);
  slabGeo.computeVertexNormals();
  geos.push(slabGeo);

  // B) Thick, uneven snow pillow crust draped across the broken slab
  const SP = [], SK = [], SI = [];
  const snowProf = [
    [-1.16, -0.22],
    [-0.98,  0.52],
    [-0.36,  1.02],
    [ 0.28,  1.10],
    [ 0.90,  0.56],
    [ 1.14, -0.18],
  ];
  const SRING = snowProf.length;
  for (let i = 0; i <= SEGS; i++) {
    const u = i / SEGS, xN = u * 2 - 1, lat = xN * halfSpan, edge = Math.abs(xN);
    const archCurve = (1 - edge * edge) * 3.0;
    const buttress = Math.pow(Math.max(0, edge - 0.44) / 0.56, 1.55) * 20.0;
    const blockId = Math.floor(u * 7.0 + seedIdx * 2.3);
    const stepH = (h1(blockId * 7.1 + seedIdx) - 0.5) * 3.8;
    const stepZ = (h1(blockId * 13.7 + seedIdx * 3) - 0.5) * 4.4;

    const yBase = f.floor + arch.bottom + arch.thickness * 0.66 + archCurve * 0.4 + xN * tilt + buttress * 0.30 + stepH;
    const snowThick = arch.thickness * (0.30 + 0.28 * fbm1(u * 4.6 + seedIdx * 9.1));
    const rZ = Math.max(4.0, archDepth * 0.54 * (1.0 + buttress * 0.04));
    const zCenter = lat * skew + stepZ;

    for (let k = 0; k < SRING; k++) {
      const [pz, py] = snowProf[k];
      const mound = 0.76 + 0.48 * fbm1(u * 6.5 + k * 1.9 + seedIdx * 5.7);
      const localY = yBase + py * snowThick * (py > 0 ? mound : 1.0);
      const localZ = zCenter + pz * rZ * (0.88 + 0.24 * n1(u * 8.0 + k));
      p.copy(f.pos).addScaledVector(f.right, lat).addScaledVector(f.tan, localZ).setY(localY);
      SP.push(p.x, p.y, p.z);
      SK.push(1.0, 1.0);
    }
  }
  for (let i = 0; i < SEGS; i++) {
    for (let k = 0; k < SRING - 1; k++) {
      const a = i * SRING + k, b = a + 1, c = a + SRING, d = c + 1;
      SI.push(a, b, c, b, d, c);
    }
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(SP, 3));
  snowGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(SK, 2));
  snowGeo.setIndex(SI);
  snowGeo.computeVertexNormals();
  geos.push(snowGeo);

  // C) Sparse angular broken ice shards hanging from underside ledges
  const clusterSpots = [-0.78, -0.56, -0.20, 0.36, 0.74];
  for (let ci = 0; ci < clusterSpots.length; ci++) {
    const baseX = clusterSpots[ci];
    const subCount = Math.abs(baseX) > 0.5 ? 3 : 2;
    for (let m = 0; m < subCount; m++) {
      const id = seedIdx * 97 + ci * 13 + m;
      const xN = baseX + (h1(id * 3.1) - 0.5) * 0.10;
      const lat = xN * (f.halfW * 0.94);
      const edge = Math.abs(xN);
      const archCurve = (1 - edge * edge) * 3.0;
      const buttress = Math.pow(Math.max(0, edge - 0.50) / 0.50, 1.65) * 18.0;
      const len = (Math.abs(xN) > 0.55 ? 2.8 : 1.6) + h1(id * 5.9) * (Math.abs(xN) > 0.55 ? 4.4 : 2.2);
      const topY = f.floor + arch.bottom + archCurve + xN * tilt - buttress * 0.72 + 1.4;
      const zOff = lat * skew + (h1(id * 11.7) - 0.5) * archDepth * 0.55;
      const rad = 0.34 + h1(id * 7.3) * 0.56;
      const cone = new THREE.ConeGeometry(rad, len, 4, 1);
      cone.rotateX(Math.PI);
      p.copy(f.pos).addScaledVector(f.right, lat).addScaledVector(f.tan, zOff).setY(topY - len * 0.45);
      cone.translate(p.x, p.y, p.z);
      const nV = cone.attributes.position.count;
      const ka = new Float32Array(nV * 2);
      for (let t = 0; t < nV; t++) { ka[t * 2] = 2.0; ka[t * 2 + 1] = 0.3; }
      cone.setAttribute('aKind', new THREE.BufferAttribute(ka, 2));
      cone.deleteAttribute('uv');
      geos.push(cone);
    }
  }

  return mergeGeos(geos);
}

export function createCanyon(ctx, course, heights) {
  const group = new THREE.Group();
  const wallGeos = [];
  const floorGeos = [];
  const iceGeos = [];

  for (const seg of course.segments) {
    if (seg.kind !== 3) continue;
    const built = buildCanyonSegment(course, heights, seg);
    wallGeos.push(built.wallGeo);
    floorGeos.push(built.floorGeo);
  }

  for (let i = 0; i < course.arches.length; i++) {
    iceGeos.push(buildIceArch(course, course.arches[i], i + 1));
  }

  if (wallGeos.length) {
    const wallMesh = new THREE.Mesh(mergeGeos(wallGeos), makeCanyonMat(ctx));
    wallMesh.frustumCulled = false;
    group.add(wallMesh);
  }
  if (floorGeos.length) {
    const floorMesh = new THREE.Mesh(mergeGeos(floorGeos), makeCanyonFloorMat(ctx));
    floorMesh.frustumCulled = false;
    floorMesh.renderOrder = 10;
    group.add(floorMesh);
  }
  if (iceGeos.length) {
    const iceMesh = new THREE.Mesh(mergeGeos(iceGeos), makeIceBridgeMat(ctx));
    iceMesh.frustumCulled = false;
    group.add(iceMesh);
  }

  return { group, obstacles: [] };
}
