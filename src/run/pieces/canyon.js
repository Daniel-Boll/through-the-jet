// Canyon walls, snow floor, towering dark alpine rock cliffs, glacial turquoise ice with dramatic fluting,
// organic snow-banked bases, sculpted craggy ice bridges & varied icicle clusters (owner: WP4).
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
function fbm1(x) { return n1(x) * 0.55 + n1(x * 2.13 + 7.4) * 0.28 + n1(x * 4.37 + 19.2) * 0.17; }
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function makeCanyonMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec4 aMeta; // x=s (m), y=hNorm (0=floor, ~0.58=ice/rock, 1+=rock), z=zone (0=floor,1=ice,2=ledge,3=rock,4=rim), w=latNorm (-1..1)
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
      uniform vec3 uCamPos; uniform float uTime;
      in vec3 vW;
      in vec3 vN;
      in vec4 vMeta;
      ` + OUT + COMMON + ATMO_GLSL + `
      void main() {
        vec3 N0 = normalize(gl_FrontFacing ? vN : -vN);
        vec3 V = normalize(uCamPos - vW);
        float s = vMeta.x;
        float hN = vMeta.y;
        float zone = vMeta.z;
        float latN = vMeta.w;

        vec3 key = atmoKeyLight(vW) / PI;
        vec3 amb = atmoAmbient(N0);

        float gorgeAO = mix(0.42, 1.0, smoothstep(0.0, 0.95, hN));
        float ndl0 = max(dot(N0, uKeyDir), 0.0);
        float sunClear = smoothstep(-0.12, 0.45, dot(N0, uKeyDir)) * smoothstep(0.18, 0.85, hN + ndl0 * 0.42);

        // Fast 2-octave macro warp for organic non-linear ice/rock/floor boundaries
        float macro = fbm(vec2(s * 0.025, vW.y * 0.018), 2);
        float flute0 = fbm(vec2(s * 0.15, vW.y * 0.022 + macro * 0.5), 2);
        float zoneWarp = (macro - 0.5) * 0.62 + (flute0 - 0.5) * 0.32;
        float zEff = zone + zoneWarp * smoothstep(0.15, 0.5, zone) * (1.0 - smoothstep(3.2, 3.8, zone));

        float wFloor = 1.0 - smoothstep(0.12, 0.58, zEff);
        float wIce = smoothstep(0.24, 0.68, zEff) * (1.0 - smoothstep(1.65, 2.38, zEff));
        float wLedge = smoothstep(1.55, 2.02, zEff) * (1.0 - smoothstep(2.18, 2.62, zEff));
        float wRock = smoothstep(2.15, 2.75, zEff) * (1.0 - smoothstep(3.35, 3.85, zone));
        float wRim = smoothstep(3.35, 3.85, zone);

        vec3 snowAlb = vec3(0.84, 0.86, 0.90) * (0.93 + 0.11 * macro);
        vec3 colSum = vec3(0.0);

        // 1) CANYON SNOW FLOOR (only computed on floor pixels)
        if (wFloor > 0.005) {
          float drift = fbm(vec2(s * 0.05, latN * 4.5), 2);
          float edgeIce = smoothstep(0.68, 1.0, abs(latN) + (drift - 0.5) * 0.25);
          vec3 floorAlb = mix(snowAlb, vec3(0.32, 0.58, 0.74), edgeIce * 0.52);
          float rX = vnoise(vW.xz * 0.14) - 0.5;
          float rZ = vnoise(vW.xz * 0.14 + 7.1) - 0.5;
          vec3 nFloor = normalize(N0 + vec3(rX * 0.18, 0.0, rZ * 0.18));
          float sunStrip = smoothstep(0.10, 0.80, 0.38 + (drift - 0.5) * 0.35 - latN * 0.45);
          float floorAO = mix(0.54, 0.94, 1.0 - latN * latN * 0.72);
          vec3 cFloor = floorAlb * (key * max(dot(nFloor, uKeyDir), 0.0) * (0.14 + 0.62 * sunStrip) + amb * floorAO * vec3(0.76, 0.92, 1.18));
          vec3 Hf = normalize(V + uKeyDir);
          cFloor += key * pow(max(dot(nFloor, Hf), 0.0), 28.0) * 0.14 * sunStrip;
          colSum += cFloor * wFloor;
        }

        // 2) SCULPTED TURQUOISE & CERULEAN GLACIAL ICE WALLS (fast analytical screen-space facet normals!)
        if (wIce > 0.005) {
          float ridge1 = 1.0 - abs(flute0 * 2.0 - 1.0);
          float ridge2 = 1.0 - abs(fbm(vec2(s * 0.42, vW.y * 0.062), 2) * 2.0 - 1.0);
          float shelfBand = 1.0 - abs(fbm(vec2(s * 0.048, vW.y * 0.165 + ridge1 * 0.85), 2) * 2.0 - 1.0);
          // Single cheap offset sample per axis (4x faster than 4x 3-octave fbm, equally sharp chiseled facets!)
          float dfS = (vnoise(vec2((s + 0.5) * 0.22, vW.y * 0.03)) - vnoise(vec2((s - 0.5) * 0.22, vW.y * 0.03))) * 4.8;
          float dfY = (vnoise(vec2(s * 0.10, (vW.y + 0.5) * 0.15)) - vnoise(vec2(s * 0.10, (vW.y - 0.5) * 0.15))) * 2.8;
          vec3 tangS = normalize(cross(vec3(0.0, 1.0, 0.0), N0) + vec3(1e-4));
          vec3 nIce = normalize(N0 + tangS * dfS + vec3(0.0, dfY, 0.0));

          vec3 iceAbyss = vec3(0.015, 0.10, 0.205);
          vec3 iceDeep  = vec3(0.036, 0.22, 0.39);
          vec3 iceMid   = vec3(0.095, 0.44, 0.58);
          vec3 iceCyan  = vec3(0.24, 0.66, 0.72);
          vec3 iceFrost = vec3(0.80, 0.90, 0.95);

          float colMask = smoothstep(0.26, 0.82, ridge1 * 0.60 + ridge2 * 0.40);
          float crevice = smoothstep(0.18, 0.50, flute0);
          vec3 iceAlb = mix(iceAbyss, iceDeep, crevice);
          iceAlb = mix(iceAlb, iceMid, colMask);
          iceAlb = mix(iceAlb, iceCyan, smoothstep(0.50, 0.88, shelfBand * 0.65 + ridge2 * 0.35) * 0.74);

          float snowVein = smoothstep(0.55, 0.82, shelfBand * 0.65 + macro * 0.35 + max(nIce.y, 0.0) * 0.72);
          iceAlb = mix(iceAlb, iceFrost, snowVein * 0.82);
          float rockRib = smoothstep(0.40, 0.82, hN) * smoothstep(0.48, 0.74, 1.0 - ridge1);
          iceAlb = mix(iceAlb, vec3(0.055, 0.068, 0.088), rockRib * 0.74);

          float ndlIce = max(dot(nIce, uKeyDir), 0.0);
          vec3 iceDiff = iceAlb * (key * ndlIce * (0.14 + 0.86 * sunClear) + amb * mix(0.56, 1.15, gorgeAO) * vec3(0.68, 0.95, 1.20));
          float topGlow = smoothstep(0.0, 0.95, hN + 0.16) * (0.35 + 0.65 * colMask);
          float backLit = pow(clamp(dot(-V, uKeyDir) * 0.5 + 0.5, 0.0, 1.0), 2.4);
          vec3 sss = vec3(0.045, 0.36, 0.54) * (0.28 * topGlow + 0.24 * backLit * gorgeAO) * (1.0 - snowVein * 0.75);
          vec3 Hi = normalize(V + uKeyDir);
          float rough = mix(0.16, 0.78, snowVein);
          float specPow = mix(80.0, 12.0, rough);
          float iceSpec = pow(max(dot(nIce, Hi), 0.0), specPow) * mix(0.64, 0.06, rough) * (0.22 + 0.78 * sunClear);
          float fres = pow(1.0 - max(dot(nIce, V), 0.0), 3.6);
          vec3 skyRefl = atmoSky(reflect(-V, nIce)) * fres * mix(0.38, 0.05, snowVein) * gorgeAO;
          colSum += (iceDiff + sss + key * iceSpec + skyRefl) * wIce;
        }

        // 3) SNOW CORNICE LEDGES
        if (wLedge > 0.005) {
          colSum += snowAlb * (key * ndl0 * (0.28 + 0.72 * sunClear) + amb * mix(0.78, 1.05, gorgeAO)) * wLedge;
        }

        // 4) TOWERING DARK CHARCOAL ALPINE ROCK CLIFFS
        if (wRock > 0.005) {
          float rS = fbm(vec2(s * 0.085, vW.y * 0.025), 2);
          float rVert = fbm(vec2(s * 0.26, vW.y * 0.015), 2);
          float rStrata = sin(vW.y * 0.35 + s * 0.03 + rS * 5.2) * 0.5 + 0.5;
          vec3 rockDark = vec3(0.042, 0.046, 0.055);
          vec3 rockMid  = vec3(0.125, 0.126, 0.130);
          vec3 rockWarm = vec3(0.185, 0.172, 0.158);
          vec3 rockAlb = mix(rockDark, rockMid, smoothstep(0.20, 0.78, rS * 0.55 + rVert * 0.45));
          rockAlb = mix(rockAlb, rockWarm, smoothstep(0.62, 0.92, rStrata) * 0.32);
          rockAlb *= mix(0.62, 1.18, smoothstep(0.28, 0.72, rVert));
          float rockSnow = smoothstep(0.42, 0.74, N0.y + (rS - 0.5) * 0.42);
          rockAlb = mix(rockAlb, snowAlb, rockSnow);
          vec3 tangS = normalize(cross(vec3(0.0, 1.0, 0.0), N0) + vec3(1e-4));
          vec3 nRock = normalize(N0 + tangS * ((rVert - 0.5) * 1.6) + vec3(0.0, (rStrata - 0.5) * 0.45, 0.0));
          float ndlRock = max(dot(nRock, uKeyDir), 0.0);
          colSum += rockAlb * (key * ndlRock * mix(0.45, 1.0, smoothstep(0.5, 1.05, hN)) + amb * mix(0.68, 1.02, gorgeAO)) * wRock;
        }

        // 5) OUTER SNOW-AND-ROCK MOUNTAIN RIM SKIRT
        if (wRim > 0.005) {
          float rimRock = smoothstep(0.54, 0.22, N0.y + (macro - 0.5) * 0.30);
          vec3 rimAlb = mix(snowAlb, vec3(0.125, 0.126, 0.130), rimRock * 0.82);
          colSum += rimAlb * (key * ndl0 + amb * 0.98) * wRim;
        }

        float wSum = max(wFloor + wIce + wLedge + wRock + wRim, 1e-4);
        vec3 col = colSum / wSum;
        float heat = mix(0.35, 0.48, wRock / wSum);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(heat, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

function makeIceBridgeMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in float aKind; // 0=ice bridge body, 1=icicle crystal
      out vec3 vW;
      out vec3 vN;
      out float vKind;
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
      in float vKind;
      ` + OUT + COMMON + ATMO_GLSL + `
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vN : -vN);
        vec3 V = normalize(uCamPos - vW);
        vec3 key = atmoKeyLight(vW) / PI;
        vec3 amb = atmoAmbient(N);

        float n1 = fbm(vW.xz * 0.16 + vW.y * 0.14, 4);
        float n2 = fbm(vW.xy * 0.52 + vW.z * 0.42, 3);
        float facet = 1.0 - abs(n2 * 2.0 - 1.0);
        // Sculpted normal perturbation for craggy faceted glacier bridge blocks
        vec3 Nf = normalize(N + vec3((n1 - 0.5) * 0.45, (facet - 0.5) * 0.35, (n2 - 0.5) * 0.45));

        vec3 iceAbyss = vec3(0.025, 0.16, 0.30);
        vec3 iceDeep  = vec3(0.055, 0.30, 0.48);
        vec3 iceBright = vec3(0.28, 0.70, 0.85);
        vec3 snow = vec3(0.84, 0.86, 0.90);

        // Strong underside shadowing so the ice bridge feels thick, sculptural, and three-dimensional (like f0210 & f0234!)
        float underShade = smoothstep(-0.65, 0.35, Nf.y);
        vec3 alb = mix(iceAbyss, mix(iceDeep, iceBright, smoothstep(0.24, 0.80, n1 * 0.55 + facet * 0.45)), 0.35 + 0.65 * underShade);
        float snowCap = smoothstep(0.30, 0.66, Nf.y + (n1 - 0.5) * 0.26) * (1.0 - vKind);
        alb = mix(alb, snow, snowCap);

        // Icicles: deep glacial blue-cyan core with bright crystalline rim
        alb = mix(alb, mix(vec3(0.14, 0.50, 0.68), vec3(0.76, 0.90, 0.97), facet), vKind * 0.78);

        float ndl = max(dot(Nf, uKeyDir), 0.0);
        float bridgeAO = mix(0.45, 1.05, underShade);
        vec3 col = alb * (key * ndl + amb * bridgeAO * vec3(0.74, 0.94, 1.16));

        // Translucent glacial rim & backlit cyan glow
        float fres = pow(1.0 - max(dot(Nf, V), 0.0), 3.2);
        float back = pow(clamp(dot(-V, uKeyDir) * 0.5 + 0.5, 0.0, 1.0), 2.2);
        col += vec3(0.08, 0.44, 0.64) * (0.18 * underShade + 0.34 * back + 0.22 * vKind) * (1.0 - snowCap * 0.85);

        vec3 H = normalize(V + uKeyDir);
        col += key * pow(max(dot(Nf, H), 0.0), 54.0) * 0.46 * (1.0 - snowCap * 0.85);
        col += atmoSky(reflect(-V, Nf)) * fres * 0.28 * (1.0 - snowCap * 0.85);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(0.34, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

// Build one watertight canyon segment with dramatic towering alpine crags, fluted turquoise walls, snow-banked bases & clean entry/exit
function buildCanyonSegment(course, heights, seg) {
  const ENTRY_FADE = 110; // wide natural mountain-entrance taper so canyon grows organically from surrounding terrain
  const s0 = seg.s0 - ENTRY_FADE;
  const s1 = seg.s1 + ENTRY_FADE;
  const step = 8;
  const rows = Math.max(4, Math.ceil((s1 - s0) / step));

  const COUNT = 31;
  const P = [], M = [], I = [];
  const f = course.frame(), v = new THREE.Vector3();

  for (let j = 0; j <= rows; j++) {
    const s = Math.min(s1, s0 + j * step);
    course.at(s, f);
    const H = Math.max(54, f.ceil - f.floor);

    const inSeg = sm(seg.s0 - ENTRY_FADE, seg.s0 + 18, s) * (1 - sm(seg.s1 - 18, seg.s1 + ENTRY_FADE, s));
    const flare = Math.pow(1 - inSeg, 1.8) * 62.0;
    const heightScale = Math.pow(inSeg, 0.78); // reaches 0 cleanly at entry/exit ends -> NO exposed end slab!
    const floorDrop = (1 - inSeg) * -1.4;

    // Towering dramatic jagged alpine cliff spires (1.6x to 2.5x ceil height, matching f0204 & grid_221_canyon!)
    const leftPeak = 1.65 + 0.72 * fbm1(s * 0.0055 + 1.3) + 0.28 * Math.pow(n1(s * 0.022), 1.6);
    const rightPeak = 1.62 + 0.76 * fbm1(s * 0.0055 + 41.7) + 0.28 * Math.pow(n1(s * 0.022 + 11.2), 1.6);
    // Undulating organic glacial ice shelf line (~48%..68% of ceil)
    const leftIceTop = (0.50 + 0.16 * fbm1(s * 0.009 + 5.1)) * heightScale;
    const rightIceTop = (0.51 + 0.16 * fbm1(s * 0.009 + 29.4)) * heightScale;

    // Columnar wall fluting relief strictly in [0.02, 0.44 m] outside halfW (strictly within 0.5 m collision budget!)
    const fBaseL = 0.04 + 0.36 * fbm1(s * 0.045 + 2.7);
    const fBaseR = 0.04 + 0.36 * fbm1(s * 0.045 + 63.1);
    const fMidL = 0.04 + 0.38 * fbm1(s * 0.065 + 14.1);
    const fMidR = 0.04 + 0.38 * fbm1(s * 0.065 + 81.3);

    const hw = f.halfW + flare;
    const sampleGround = lat => {
      if (!heights) return f.floor;
      return heights.heightAt(f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat);
    };

    // At the very entrance/exit tips (inSeg < 0.35), transition zone from ice -> snowy rock so exterior never looks like a blue wall!
    const iceZone = 1.0 * sm(0.08, 0.45, inSeg) + 3.8 * (1 - sm(0.08, 0.45, inSeg));

    const pushPt = (lat, y, hNorm, zone, latNorm) => {
      across(f, lat, y, v);
      P.push(v.x, v.y, v.z);
      M.push(s, hNorm, zone, latNorm);
    };

    // --- LEFT SIDE (indices 0..13) ---
    const lPeakY = f.floor + H * leftPeak * heightScale;
    const lIceY = f.floor + H * leftIceTop;
    const lRimLat3 = -(hw + 165);
    const lRimLat2 = -(hw + 95);
    const lRimLat1 = -(hw + 42);
    const lRimLat0 = -(hw + 16 + 7 * n1(s * 0.016));

    // Outer snow-rock mountain slope descending cleanly below ANY terrain height field (zero gaps!)
    pushPt(lRimLat3, Math.min(f.floor - 32, sampleGround(lRimLat3) - 18), 1.0, 4.0, -1.0);
    pushPt(lRimLat2, Math.min(f.floor + H * 0.35 * heightScale, sampleGround(lRimLat2) - 5), 1.0, 4.0, -1.0);
    pushPt(lRimLat1, Math.max(sampleGround(lRimLat1) - 1, f.floor + H * (leftPeak * 0.72) * heightScale), 1.1, 4.0, -1.0);
    pushPt(lRimLat0, Math.max(sampleGround(lRimLat0) - 2, lPeakY), leftPeak, 3.6, -1.0);
    // Towering craggy dark alpine rock cliff (4 sculpted stations outside the corridor)
    pushPt(-(hw + 10.5 + 5.5 * n1(s * 0.028 + 1)), f.floor + H * (leftIceTop + (leftPeak * heightScale - leftIceTop) * 0.74), 1.35, 3.0, -1.0);
    pushPt(-(hw + 6.5 + 4.2 * n1(s * 0.036 + 4)), f.floor + H * (leftIceTop + (leftPeak * heightScale - leftIceTop) * 0.42), 0.96, 3.0, -1.0);
    pushPt(-(hw + 4.0 + 2.4 * n1(s * 0.044 + 9)), f.floor + H * (leftIceTop + (leftPeak * heightScale - leftIceTop) * 0.14), 0.70, 2.8, -1.0);
    // Snow cornice ledge sitting atop the glacial ice wall
    pushPt(-(hw + fMidL + 0.6), lIceY + 1.4 * heightScale, leftIceTop + 0.02, inSeg > 0.3 ? 2.0 : 3.8, -1.0);
    // Fluted turquoise glacial ice wall (4 stations strictly within 0.45 m of halfW!)
    pushPt(-(hw + fMidL), f.floor + H * leftIceTop * 0.80, leftIceTop * 0.80, iceZone, -1.0);
    pushPt(-(hw + fBaseL), f.floor + H * leftIceTop * 0.52, leftIceTop * 0.52, iceZone, -1.0);
    pushPt(-(hw + fMidL * 0.75), f.floor + H * leftIceTop * 0.25, leftIceTop * 0.25, iceZone, -1.0);
    // Organic snow-banked foot / talus slope softening the wall-floor transition (strictly within 0.45 m of halfW!)
    pushPt(-(hw + fBaseL * 0.45), f.floor + 2.4 * inSeg + floorDrop, 0.04, inSeg > 0.3 ? 0.82 : 3.8, -1.0);
    pushPt(-(hw - 0.18), f.floor + 0.62 * inSeg + floorDrop, 0.01, 0.28, -0.98);
    pushPt(-(hw - 2.4), f.floor + 0.12 + floorDrop, 0.0, 0.0, -0.92);

    // --- CANYON SNOW FLOOR (indices 14..16) ---
    pushPt(-hw * 0.48, f.floor + 0.09 + 0.16 * (n1(s * 0.038) - 0.5) + floorDrop, 0.0, 0.0, -0.48);
    pushPt(0, f.floor + 0.07 + 0.12 * (n1(s * 0.028 + 7) - 0.5) + floorDrop, 0.0, 0.0, 0.0);
    pushPt(hw * 0.48, f.floor + 0.09 + 0.16 * (n1(s * 0.038 + 13) - 0.5) + floorDrop, 0.0, 0.0, 0.48);

    // --- RIGHT SIDE (indices 17..30) ---
    const rPeakY = f.floor + H * rightPeak * heightScale;
    const rIceY = f.floor + H * rightIceTop;
    const rRimLat0 = hw + 16 + 7 * n1(s * 0.016 + 21);
    const rRimLat1 = hw + 42;
    const rRimLat2 = hw + 95;
    const rRimLat3 = hw + 165;

    pushPt(hw - 2.4, f.floor + 0.12 + floorDrop, 0.0, 0.0, 0.92);
    pushPt(hw - 0.18, f.floor + 0.62 * inSeg + floorDrop, 0.01, 0.28, 0.98);
    pushPt(hw + fBaseR * 0.45, f.floor + 2.4 * inSeg + floorDrop, 0.04, inSeg > 0.3 ? 0.82 : 3.8, 1.0);
    pushPt(hw + fMidR * 0.75, f.floor + H * rightIceTop * 0.25, rightIceTop * 0.25, iceZone, 1.0);
    pushPt(hw + fBaseR, f.floor + H * rightIceTop * 0.52, rightIceTop * 0.52, iceZone, 1.0);
    pushPt(hw + fMidR, f.floor + H * rightIceTop * 0.80, rightIceTop * 0.80, iceZone, 1.0);
    pushPt(hw + fMidR + 0.6, rIceY + 1.4 * heightScale, rightIceTop + 0.02, inSeg > 0.3 ? 2.0 : 3.8, 1.0);
    pushPt(hw + 4.0 + 2.4 * n1(s * 0.044 + 31), f.floor + H * (rightIceTop + (rightPeak * heightScale - rightIceTop) * 0.14), 0.70, 2.8, 1.0);
    pushPt(hw + 6.5 + 4.2 * n1(s * 0.036 + 37), f.floor + H * (rightIceTop + (rightPeak * heightScale - rightIceTop) * 0.42), 0.96, 3.0, 1.0);
    pushPt(hw + 10.5 + 5.5 * n1(s * 0.028 + 43), f.floor + H * (rightIceTop + (rightPeak * heightScale - rightIceTop) * 0.74), 1.35, 3.0, 1.0);
    pushPt(rRimLat0, Math.max(sampleGround(rRimLat0) - 2, rPeakY), rightPeak, 3.6, 1.0);
    pushPt(rRimLat1, Math.max(sampleGround(rRimLat1) - 1, f.floor + H * (rightPeak * 0.72) * heightScale), 1.1, 4.0, 1.0);
    pushPt(rRimLat2, Math.min(f.floor + H * 0.35 * heightScale, sampleGround(rRimLat2) - 5), 1.0, 4.0, 1.0);
    pushPt(rRimLat3, Math.min(f.floor - 32, sampleGround(rRimLat3) - 18), 1.0, 4.0, 1.0);
  }

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < COUNT - 1; i++) {
      const a = j * COUNT + i, b = a + 1, c = a + COUNT, d = c + 1;
      I.push(a, c, b, b, c, d);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('aMeta', new THREE.Float32BufferAttribute(M, 4));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

// Build a natural craggy glacial ice bridge (asymmetrical arched snow-crusted span + organic buttresses + clustered icicles)
function buildIceArch(course, arch, seedIdx) {
  const geos = [];
  const f = course.frame();
  course.at(arch.s, f);

  const halfSpan = Math.max(arch.half + 12, f.halfW + 12);
  const SEGS = 24;
  const RING = 10;
  const P = [], K = [], I = [];
  const p = new THREE.Vector3();

  // Gentle natural diagonal skew across the gorge like f0210 & f0234
  const skew = (seedIdx % 2 === 0 ? 1 : -1) * 0.16;
  const tilt = (seedIdx % 2 === 0 ? 1 : -1) * 2.6;

  const archDepth = arch.depth ?? arch.thickness;
  for (let i = 0; i <= SEGS; i++) {
    const u = i / SEGS;
    const xN = u * 2 - 1; // -1..1
    const lat = xN * halfSpan;
    const edge = Math.abs(xN);

    // Arched underside (fair clearance >= arch.bottom across the center flight window) + massive flared wall buttresses
    const archCurve = (1 - edge * edge) * 5.2;
    const buttress = Math.pow(Math.max(0, edge - 0.52) / 0.48, 1.9) * 18.0;
    const cragTop = (fbm1(u * 4.8 + seedIdx * 11.3) - 0.5) * 4.4;
    const cragBot = (fbm1(u * 6.4 + seedIdx * 17.7) - 0.5) * 2.4;
    const zWave = lat * skew + (fbm1(u * 3.5 + seedIdx * 7.1) - 0.5) * 4.8;

    const yBot = f.floor + arch.bottom + archCurve + xN * tilt - buttress + Math.max(-0.2, cragBot);
    const yTop = f.floor + arch.bottom + arch.thickness + archCurve * 0.55 + xN * tilt + buttress * 0.45 + cragTop;
    const yMid = (yBot + yTop) * 0.5;
    const rY = Math.max(2.6, (yTop - yBot) * 0.5);
    const rZ = Math.max(2.8, (archDepth * 0.48) * (1.0 + buttress * 0.055) + (n1(u * 8.0 + seedIdx * 5) - 0.5) * 2.8);

    for (let k = 0; k <= RING; k++) {
      const ang = (k / RING) * Math.PI * 2;
      const facet = 0.80 + 0.36 * n1(u * 12.0 + k * 2.9 + seedIdx * 19.1);
      const cy = Math.cos(ang);
      const cz = Math.sin(ang);
      const localY = yMid + cy * rY * (cy > 0 ? 0.96 : facet);
      const localZ = zWave + cz * rZ * facet;

      p.copy(f.pos).addScaledVector(f.right, lat).addScaledVector(f.tan, localZ).setY(localY);
      P.push(p.x, p.y, p.z);
      K.push(0.0);
    }
  }

  const stride = RING + 1;
  for (let i = 0; i < SEGS; i++) {
    for (let k = 0; k < RING; k++) {
      const a = i * stride + k, b = a + 1, c = a + stride, d = c + 1;
      I.push(a, b, c, b, d, c);
    }
  }

  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  body.setAttribute('aKind', new THREE.Float32BufferAttribute(K, 1));
  body.setIndex(I);
  body.computeVertexNormals();
  geos.push(body);

  // Natural irregular icicle clusters (NOT a uniform picket fence!) hanging near the bridge haunches & scattered center points
  const clusterSpots = [-0.82, -0.68, -0.42, -0.15, 0.24, 0.56, 0.76];
  for (let ci = 0; ci < clusterSpots.length; ci++) {
    const baseX = clusterSpots[ci];
    const subCount = Math.abs(baseX) > 0.5 ? 4 : 2;
    for (let m = 0; m < subCount; m++) {
      const id = seedIdx * 97 + ci * 13 + m;
      const xN = baseX + (h1(id * 3.1) - 0.5) * 0.11;
      const lat = xN * (f.halfW * 0.96);
      const edge = Math.abs(xN);
      const archCurve = (1 - edge * edge) * 5.2;
      const buttress = Math.pow(Math.max(0, edge - 0.52) / 0.48, 1.9) * 18.0;
      const len = (Math.abs(xN) > 0.55 ? 2.4 : 1.4) + h1(id * 5.9) * (Math.abs(xN) > 0.55 ? 4.2 : 2.0);
      const topY = f.floor + arch.bottom + archCurve + xN * tilt - buttress * 0.75 + 0.9;
      const zOff = lat * skew + (h1(id * 11.7) - 0.5) * arch.thickness * 0.65;
      const rad = 0.24 + h1(id * 7.3) * 0.45;
      const cone = new THREE.ConeGeometry(rad, len, 5, 1);
      cone.rotateX(Math.PI);
      p.copy(f.pos).addScaledVector(f.right, lat).addScaledVector(f.tan, zOff).setY(topY - len * 0.45);
      cone.translate(p.x, p.y, p.z);
      cone.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(cone.attributes.position.count).fill(1.0), 1));
      cone.deleteAttribute('uv');
      geos.push(cone);
    }
  }

  return mergeGeos(geos);
}

function buildCanyonLedgeIcicles(course, seg) {
  const geos = [];
  const f = course.frame(), p = new THREE.Vector3();
  let idx = 0;
  for (let s = seg.s0 + 48; s < seg.s1 - 48; s += 56) {
    course.at(s, f);
    const H = Math.max(54, f.ceil - f.floor);
    for (const side of [-1, 1]) {
      const iceTop = side < 0 ? (0.50 + 0.16 * fbm1(s * 0.009 + 5.1)) : (0.51 + 0.16 * fbm1(s * 0.009 + 29.4));
      const ledgeY = f.floor + H * iceTop;
      const nSub = 2 + (Math.floor(h1(s + side * 7) * 3));
      for (let c = 0; c < nSub; c++) {
        idx++;
        const ds = (c - nSub * 0.5) * 2.4 + (h1(idx * 3.7) - 0.5) * 1.4;
        const len = 2.8 + h1(idx * 9.3) * 5.2;
        const rad = 0.32 + h1(idx * 5.1) * 0.52;
        const cone = new THREE.ConeGeometry(rad, len, 5, 1);
        cone.rotateX(Math.PI);
        p.copy(f.pos).addScaledVector(f.right, side * (f.halfW + 0.05)).addScaledVector(f.tan, ds).setY(ledgeY - len * 0.38 + 0.5);
        cone.translate(p.x, p.y, p.z);
        cone.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(cone.attributes.position.count).fill(1.0), 1));
        cone.deleteAttribute('uv');
        geos.push(cone);
      }
    }
  }
  return geos;
}

export function createCanyon(ctx, course, heights) {
  const group = new THREE.Group();
  const wallGeos = [];
  const iceGeos = [];

  for (const seg of course.segments) {
    if (seg.kind !== 3) continue;
    wallGeos.push(buildCanyonSegment(course, heights, seg));
    iceGeos.push(...buildCanyonLedgeIcicles(course, seg));
  }

  for (let i = 0; i < course.arches.length; i++) {
    iceGeos.push(buildIceArch(course, course.arches[i], i + 1));
  }

  if (wallGeos.length) {
    const wallMesh = new THREE.Mesh(mergeGeos(wallGeos), makeCanyonMat(ctx));
    wallMesh.frustumCulled = false;
    group.add(wallMesh);
  }
  if (iceGeos.length) {
    const iceMesh = new THREE.Mesh(mergeGeos(iceGeos), makeIceBridgeMat(ctx));
    iceMesh.frustumCulled = false;
    group.add(iceMesh);
  }

  return { group, obstacles: [] };
}
