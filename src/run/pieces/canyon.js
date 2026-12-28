// Canyon walls, cohesive frosted snow/glacier floor, dominant muted blue-teal broad sloping
// terraced & diagonally fractured glacial ice sheets with real 3D overhangs & strong L/R asymmetry,
// WP3-matched dark alpine rock mainly above, broken overhanging snow/rock rim tucked >30 m under
// WP3 terrain, natural mountain gorge mouth (zero blades/floating sheets), and chunky broken-slab
// ice bridges (owner: WP4).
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

// Broad angular glacial ice architecture:
// 1) Large cleaved diagonal sloping ice sheets (~96 m period, 80% broad planar face + 20% sharp step break)
// 2) Gently-sloping horizontal glacier strata shelves/benches (~28..38 m vertical spacing, 10..16 deg dip along s)
// Gives chiseled, layered, overhanging glacier slabs matching f0204-f0240 — NEVER vertical curtains or small shards!
function glacierSheet(s, yLocal, sideSign, seed) {
  // Primary large diagonal cleavage plane (~28..38 deg slant, broad ~96 m sheets)
  const diagSlope = (sideSign < 0 ? 0.68 : -0.62) + 0.14 * Math.sin(s * 0.0038 + seed);
  const u1 = s + diagSlope * yLocal;
  const phi1 = u1 / 96.0 + 0.24 * Math.sin(u1 / 210.0 + seed * 1.7) + seed * 0.41;
  const id1 = Math.floor(phi1);
  const f1 = phi1 - id1;
  const amp1 = 0.65 + 0.35 * h1(id1 * 7.3 + seed * 3.1);

  let d1;
  if (f1 < 0.80) {
    d1 = (1.0 - f1 / 0.80) * amp1;
  } else {
    d1 = ((f1 - 0.80) / 0.20) * amp1;
  }
  const edge1 = Math.exp(-Math.pow((f1 - 0.79) / 0.075, 2.0)) * amp1;

  // Gently-sloping terraced horizontal glacier strata benches (~30 m vertical period, slight dip along s)
  const dip = (sideSign < 0 ? 0.12 : -0.14) + 0.05 * Math.cos(s * 0.0042 + seed * 2.1);
  const vStr = (yLocal + dip * s) / 31.0 + 0.25 * Math.sin(s * 0.011 + seed * 3.7) + seed * 0.73;
  const sid = Math.floor(vStr);
  const fv = vStr - sid;
  const ampS = 0.45 + 0.55 * h1(sid * 13.1 + seed * 4.7);
  // Broad sloping shelf face (0..0.74) with an overhanging protruding lip around 0.74 and shadowed undercut above
  const dShelf = (fv < 0.74 ? (1.0 - fv / 0.74) : (fv - 0.74) / 0.26) * ampS;
  const edgeS = Math.exp(-Math.pow((fv - 0.73) / 0.095, 2.0)) * ampS;

  return {
    depth: d1 * 0.64 + dShelf * 0.36,
    edge: Math.min(1.25, edge1 * 0.78 + edgeS * 0.62),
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
      in vec4 aMeta;   // x=s (m), y=hNorm (0=floor, ~0.68=ice/rock, 1=rim), z=zone (0=floor,1=ice,2=ledge,3=rock,4=tuck), w=latNorm (-1..1)
      in vec3 aRecess; // x=outward slab recess depth (m), y=protruding cleavage/shelf edge (0..1.25), z=mouthBlend (0=rock/snow mouth, 1=glacier gorge)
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
        float edgeLip = vRecess.y;
        float mouthB = vRecess.z;

        // Match WP3 terrain alpine lighting (neutralised sun + cool glacial-blue sky ambient!)
        vec3 rawKey = atmoKeyLight(vW) / PI;
        vec3 key = rawKey * vec3(0.95, 1.00, 1.08);
        vec3 amb = atmoAmbient(Nsmooth) * vec3(0.70, 0.94, 1.42);

        // Deep glacial gorge AO: rich dark-blue depth down low & inside recessed overhangs, bright upper crests
        float gorgeAO = mix(0.50, 1.04, smoothstep(0.0, 0.95, hN));
        float recessAO = mix(1.0, 0.46, smoothstep(0.8, 10.5, recess));
        float highSun = smoothstep(0.28, 0.92, hN);

        // Sloping layered glacial coordinates (primarily horizontal/gently-sloping + diagonal breaks — ZERO vertical stripes!)
        float sideSign = latN < 0.0 ? -1.0 : 1.0;
        float strataY  = vW.y * 0.042 + sideSign * s * 0.0065;
        float diagU    = s * 0.014 + sideSign * vW.y * 0.018;
        float diagV    = s * 0.008 - sideSign * vW.y * 0.024;
        float macro    = vnoise(vec2(s * 0.0085, strataY * 0.45));
        float sheetN   = vnoise(vec2(diagU * 1.15, strataY * 1.15)) * 0.65 + vnoise(vec2(diagU * 2.3, strataY * 2.3)) * 0.35;

        // Organic sloping transition between dominant lower ice sheets and towering dark alpine rock above
        float zoneWarp = (macro - 0.5) * 0.58 + (sheetN - 0.5) * 0.26;
        float zEff = zone + zoneWarp * smoothstep(0.35, 0.78, zone) * (1.0 - smoothstep(3.15, 3.72, zone));

        float wFloor = 1.0 - smoothstep(0.08, 0.42, zEff);
        float wIce   = smoothstep(0.14, 0.50, zEff) * (1.0 - smoothstep(1.62, 2.22, zEff));
        float wLedge = smoothstep(1.58, 2.00, zEff) * (1.0 - smoothstep(2.18, 2.58, zEff));
        float wRock  = smoothstep(2.06, 2.60, zEff) * (1.0 - smoothstep(3.38, 3.86, zone));
        float wRim   = smoothstep(3.38, 3.86, zone);

        vec3 snowSunAlb = vec3(0.86, 0.89, 0.93) * (0.95 + 0.06 * macro);
        vec3 colSum = vec3(0.0);

        // 1) COHESIVE TACTILE WIND-PACKED SNOW & FROSTED GLACIER FLOOR (matches f0204-f0240!)
        if (wFloor > 0.005) {
          float driftL = vnoise(vec2(s * 0.011, latN * 2.2));
          float driftS = vnoise(vec2(s * 0.036, latN * 5.2 + driftL * 1.2));
          float fineS  = vnoise(vec2(s * 0.085, latN * 12.0 + driftS * 0.9));
          // Delicate thin wind-scoured glacier hairline cracks
          float fCrk = abs(fract(s * 0.015 + latN * 0.68 + (driftL - 0.5) * 0.80) - 0.5);
          float fCrack = (1.0 - smoothstep(0.006, 0.020, fCrk)) * smoothstep(0.42, 0.76, driftS) * 0.42;
          float cove = smoothstep(0.56, 0.98, abs(latN) + (driftL - 0.5) * 0.20);

          // Matte-satin packed snow in cool blue gorge shadow with organic icy wind-scoured patches
          vec3 packSnow = vec3(0.64, 0.73, 0.80) * (0.86 + 0.22 * driftL + 0.12 * (driftS - 0.5) + 0.06 * (fineS - 0.5));
          vec3 windIce  = vec3(0.20, 0.36, 0.44) * (0.86 + 0.24 * driftS);
          vec3 coveIce  = vec3(0.12, 0.26, 0.34) * (0.86 + 0.20 * driftS);

          float iceReveal = smoothstep(0.40, 0.76, driftL * 0.50 + driftS * 0.40 + fineS * 0.10) * 0.56;
          vec3 gorgeFloor = mix(packSnow, windIce, iceReveal);
          gorgeFloor = mix(gorgeFloor, vec3(0.78, 0.87, 0.92), fCrack * 1.15);
          gorgeFloor = mix(gorgeFloor, coveIce, cove * 0.66);
          vec3 floorAlb = mix(snowSunAlb, gorgeFloor, mouthB);

          vec3 nFloor = normalize(Nsmooth + vec3((driftS - 0.5) * 0.22 + (fineS - 0.5) * 0.10, 0.0, (driftL - 0.5) * 0.18));
          float ndlF = max(dot(nFloor, uKeyDir), 0.0);
          float floorSun = mix(1.0, 0.16 + 0.24 * smoothstep(0.22, 0.88, driftL - latN * 0.20), mouthB);
          vec3 floorAmb = amb * mix(vec3(0.98), vec3(0.86, 0.96, 1.00) * mix(0.84, 0.66, cove), mouthB);
          vec3 cFloor = floorAlb * (key * ndlF * floorSun + floorAmb);

          float fresF = pow(1.0 - max(dot(nFloor, V), 0.0), 4.0);
          cFloor += vec3(0.05, 0.14, 0.18) * fresF * 0.16 * iceReveal * mouthB;
          colSum += cFloor * wFloor;
        }

        // 2) DOMINANT MUTED BLUE-TEAL SLOPING TERRACED GLACIAL ICE SHEETS (matches f0204-f0240 — NO electric cobalt!)
        if (wIce > 0.005) {
          // Bold chiseled planar glacier facets (0.64 Nflat on square 8x11 m quads -> broad sloping slabs, ZERO vertical curtains!)
          vec3 Nslab = normalize(mix(Nsmooth, Nflat, 0.64));

          // Layered horizontal/gently-sloping glacial compression strata + crisp diagonal fracture cleavage
          float sBand = vnoise(vec2(s * 0.017, strataY * 2.1));
          float detailB = vnoise(vec2(s * 0.040 + 2.3, strataY * 4.5));
          float strataWave = sin(strataY * 4.4 + sBand * 2.3) * 0.5 + 0.5;
          float shelfLine = 1.0 - smoothstep(0.02, 0.11, abs(fract(strataY * 0.70 + (sBand - 0.5) * 0.22) - 0.5));
          float shelfLip  = 1.0 - smoothstep(0.015, 0.085, abs(fract(strataY * 0.70 + (sBand - 0.5) * 0.22) - 0.42));

          // Crisp diagonal fracture cleavage breaks cutting cleanly across broad sloping ice sheets
          float pDiag = fract(diagU * 0.34 + (sheetN - 0.5) * 0.26);
          float diagCrease = 1.0 - smoothstep(0.012, 0.072, abs(pDiag - 0.50));
          float diagFrost  = 1.0 - smoothstep(0.010, 0.058, abs(pDiag - 0.44));

          // Secondary cross-fracture joints breaking sheets into broad angular glacier blocks
          float pCross = fract(diagV * 0.38 + (macro - 0.5) * 0.28);
          float crossCrk = (1.0 - smoothstep(0.008, 0.048, abs(pCross - 0.50))) * 0.58;

          vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), Nslab) + vec3(1e-4));
          vec3 nIce = normalize(Nslab
            + tang * ((sheetN - 0.5) * 0.40 + (diagFrost - diagCrease) * 0.44)
            + vec3(0.0, (strataWave - 0.5) * 0.38 + (shelfLip - shelfLine) * 0.46 + (detailB - 0.5) * 0.16, 0.0));

          // Authentic MUTED dusty blue-teal glacier palette calibrated directly to video f0204-f0240!
          // (Balanced green-to-blue ratio so shadow walls read glacial blue-teal, NOT electric royal cobalt!)
          vec3 iceAbyss  = vec3(0.022, 0.088, 0.124);
          vec3 iceDeep   = vec3(0.056, 0.175, 0.226);
          vec3 iceBody   = vec3(0.126, 0.292, 0.352);
          vec3 iceLight  = vec3(0.268, 0.462, 0.518);
          vec3 iceFrost  = vec3(0.750, 0.840, 0.885);

          float sheetTone = smoothstep(0.16, 0.84, sBand * 0.45 + strataWave * 0.35 + sheetN * 0.20);
          float recShade = smoothstep(1.2, 10.0, recess);
          vec3 iceAlb = mix(iceDeep, iceBody, mix(0.22, 1.0, sheetTone) * mix(1.0, 0.38, recShade));
          iceAlb = mix(iceAlb, iceLight, smoothstep(0.44, 0.86, strataWave * 0.52 + hN * 0.48) * 0.48 * (1.0 - recShade * 0.55));

          // Deep muted teal-slate crevices inside diagonal cleavage breaks & terraced shelf undercuts
          float darkCrev = clamp(diagCrease * 0.78 + shelfLine * 0.66 + crossCrk * 0.48, 0.0, 1.0);
          iceAlb = mix(iceAlb, iceAbyss, darkCrev * 0.74);

          // Crisp bright frosted ice ridges along protruding slab edges & diagonal breaks
          float frostEdge = clamp(edgeLip * 0.84 + diagFrost * 0.64 + shelfLip * 0.62, 0.0, 1.0);
          iceAlb = mix(iceAlb, iceFrost, frostEdge * 0.56);

          // Snow dusting ONLY on genuine upward-facing broad terraced glacier benches (Nsmooth.y -> ZERO speckle!)
          float benchSnow = smoothstep(0.56, 0.80, Nsmooth.y + (macro - 0.5) * 0.14);
          iceAlb = mix(iceAlb, vec3(0.82, 0.86, 0.91), benchSnow * 0.86);

          // Natural mountain gorge-mouth blend (WP3-matched alpine rock + snow drifts at entrance -> glacier ice inside!)
          vec3 mouthRock = mix(vec3(0.054, 0.056, 0.064), vec3(0.122, 0.118, 0.114), sheetTone);
          float mouthSnow = smoothstep(0.28, 0.62, Nsmooth.y + (macro - 0.5) * 0.24 + (1.0 - smoothstep(0.0, 0.22, mouthB)) * 0.45);
          vec3 mouthAlb = mix(mouthRock, snowSunAlb, mouthSnow);
          iceAlb = mix(mouthAlb, iceAlb, smoothstep(0.08, 0.68, mouthB));

          // High-contrast glacial lighting: blue-teal depth in shadow + bright sunlit facets & edges!
          // (Avoid double-tinting blue: amb already carries WP3's cool sky tint vec3(0.70, 0.94, 1.42)!)
          float ndl = max(dot(nIce, uKeyDir), 0.0);
          float sunAccess = smoothstep(0.08, 0.80, hN) * 0.74 + edgeLip * 0.30;
          float sunHit = clamp(sunAccess * (0.20 + 0.80 * ndl), 0.0, 1.0);
          vec3 ambIce = amb * gorgeAO * recessAO * mix(vec3(0.92, 1.04, 0.96), vec3(0.78, 0.98, 1.02), recShade);
          vec3 iceDiff = iceAlb * (key * ndl * sunHit * 1.24 + ambIce * (1.0 - darkCrev * 0.32));

          // Bright turquoise-frost edge rim & gentle internal translucency on sunlit protruding lips
          vec3 sss = vec3(0.042, 0.168, 0.202) * (0.14 + 0.58 * frostEdge) * sunHit * (1.0 - benchSnow) * smoothstep(0.18, 0.68, mouthB);

          // Crisp sunlit crystalline edge glint + fast analytical grazing sky sheen (no per-pixel atmoSky ray march!)
          float fres = pow(1.0 - max(dot(nIce, V), 0.0), 4.0);
          vec3 Hi = normalize(V + uKeyDir);
          float iceSpec = pow(max(dot(nIce, Hi), 0.0), 26.0) * 0.24 * sunHit * (1.0 - benchSnow);
          vec3 R = reflect(-V, nIce);
          vec3 skyRefl = mix(vec3(0.40, 0.60, 0.82), vec3(0.12, 0.30, 0.64), smoothstep(0.0, 0.65, max(R.y, 0.0)))
                       * fres * 0.08 * gorgeAO * (1.0 - benchSnow * 0.80) * smoothstep(0.25, 0.75, mouthB);

          colSum += (iceDiff + sss + key * iceSpec + skyRefl) * wIce;
        }

        // 3) BROKEN SNOW-FROSTED OVERHANGING LEDGE between dominant blue-teal ice and towering dark alpine rock
        if (wLedge > 0.005) {
          vec3 Nl = normalize(mix(Nsmooth, Nflat, 0.48));
          float ledgeSnow = smoothstep(0.30, 0.66, Nsmooth.y + (macro - 0.5) * 0.22);
          vec3 lAlb = mix(vec3(0.062, 0.072, 0.088), snowSunAlb * 0.94, ledgeSnow);
          float ndlL = max(dot(Nl, uKeyDir), 0.0);
          colSum += lAlb * (key * ndlL * (0.24 + 0.58 * highSun) + amb * gorgeAO * recessAO) * wLedge;
        }

        // 4) UPPER DARK ANGULAR ALPINE ROCK (matches WP3 terrain.js rock & video f0182-f0240 — ZERO speckle!)
        if (wRock > 0.005) {
          vec3 Nrock = normalize(mix(Nsmooth, Nflat, 0.64));
          // Broad low-frequency angular crags & gently-tilted strata matching WP3's mountain cliffs
          float rMacro = vnoise(vec2(s * 0.011, vW.y * 0.014));
          float rRib   = vnoise(vec2(s * 0.024 + vW.y * 0.006, vW.y * 0.010));
          float rStrata = sin(vW.y * 0.095 + sideSign * s * 0.014 + rMacro * 2.8) * 0.5 + 0.5;

          // Exact WP3 grey-brown / cool alpine slate rock palette
          vec3 rDark = vec3(0.046, 0.048, 0.055);
          vec3 rMid  = vec3(0.104, 0.101, 0.100);
          vec3 rLit  = vec3(0.152, 0.143, 0.137);
          vec3 rockAlb = mix(rDark, rMid, smoothstep(0.18, 0.82, rMacro * 0.58 + rRib * 0.42));
          rockAlb = mix(rockAlb, rLit, smoothstep(0.55, 0.88, rStrata) * 0.34);

          // Snow ONLY on genuine broad upward-facing ledges & overhanging cornices (zero black-and-white speckle!)
          float rockSnow = smoothstep(0.50, 0.76, Nsmooth.y + (rMacro - 0.5) * 0.24);
          rockAlb = mix(rockAlb, snowSunAlb * 0.95, rockSnow);

          vec3 tang = normalize(cross(vec3(0.0, 1.0, 0.0), Nrock) + vec3(1e-4));
          vec3 nR = normalize(Nrock + tang * ((rRib - 0.5) * 0.48) + vec3(0.0, (rStrata - 0.5) * 0.22, 0.0));
          float ndlR = max(dot(nR, uKeyDir), 0.0);
          colSum += rockAlb * (key * ndlR * mix(0.24, 0.92, highSun) + amb * gorgeAO * recessAO) * wRock;
        }

        // 5) BROKEN OVERHANGING SNOW/ROCK RIM & OUTER TUCK SKIRT (plunges >30 m under WP3 terrain)
        if (wRim > 0.005) {
          float rimRock = smoothstep(0.56, 0.24, Nsmooth.y + (macro - 0.5) * 0.28);
          vec3 rimAlb = mix(snowSunAlb, vec3(0.088, 0.088, 0.092), rimRock * 0.88);
          colSum += rimAlb * (key * max(dot(Nsmooth, uKeyDir), 0.0) + amb * 0.96) * wRim;
        }

        float wSum = max(wFloor + wIce + wLedge + wRock + wRim, 1e-4);
        vec3 col = colSum / wSum;
        float heat = mix(0.34, 0.46, wRock / wSum);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(heat, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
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
        vec3 key = (atmoKeyLight(vW) / PI) * vec3(0.95, 1.00, 1.08);
        vec3 amb = atmoAmbient(N) * vec3(0.70, 0.94, 1.42);

        float n1 = fbm(vW.xz * 0.055 + vW.y * 0.045, 2);
        float n2 = vnoise(vW.xy * 0.16 + vW.z * 0.14);

        // Muted glacial blue-teal ice harmonized with the canyon walls (matches f0208, f0210, f0234, f0235!)
        vec3 iceDark  = vec3(0.056, 0.165, 0.215);
        vec3 iceMid   = vec3(0.152, 0.322, 0.378);
        vec3 iceEdge  = vec3(0.450, 0.635, 0.695);
        vec3 snowTop  = vec3(0.86, 0.89, 0.93) * (0.94 + 0.08 * n1);

        float underShade = smoothstep(-0.72, 0.46, N.y);
        vec3 iceAlb = mix(iceDark, iceMid, smoothstep(0.18, 0.78, n1 * 0.6 + n2 * 0.4) * (0.42 + 0.58 * underShade));
        iceAlb = mix(iceAlb, iceEdge, smoothstep(0.56, 0.88, n2) * underShade * 0.48);

        float topSnowMask = max(isSnow, smoothstep(0.54, 0.80, Nsmooth.y + (n1 - 0.5) * 0.20) * (1.0 - isIcicle));
        vec3 alb = mix(iceAlb, snowTop, topSnowMask);
        alb = mix(alb, mix(vec3(0.15, 0.31, 0.38), vec3(0.58, 0.74, 0.80), n2), isIcicle * 0.75);

        float ndl = max(dot(N, uKeyDir), 0.0);
        float sunAccess = mix(0.22, 0.92, smoothstep(-0.15, 0.55, N.y));
        float ao = mix(0.62, 1.0, underShade);
        vec3 col = alb * (key * ndl * sunAccess + amb * ao * vec3(0.92, 1.02, 0.96));

        float fres = pow(1.0 - max(dot(N, V), 0.0), 3.6);
        col += vec3(0.036, 0.155, 0.220) * (0.24 * underShade + 0.22 * isIcicle) * (1.0 - topSnowMask);
        vec3 H = normalize(V + uKeyDir);
        col += key * pow(max(dot(N, H), 0.0), 36.0) * 0.24 * sunAccess * (1.0 - topSnowMask);
        col += atmoSky(reflect(-V, N)) * fres * 0.14 * (1.0 - topSnowMask);

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(0.34, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

// Keep a visible ice-wall vertex cleanly IN FRONT OF WP3's steep canyon terrain ramp so white snow terrain
// NEVER pokes through the lower blue-teal ice walls, while strictly staying >= minD outside halfW!
function clearOfTerrain(sampleGround, sideSign, hw, dRaw, y, minD) {
  let d = Math.max(minD, dRaw);
  const g0 = sampleGround(sideSign * (hw + d));
  if (g0 <= y - 1.6) return d;
  let lo = minD, hi = d;
  for (let k = 0; k < 5; k++) {
    const mid = (lo + hi) * 0.5;
    if (sampleGround(sideSign * (hw + mid)) <= y - 1.6) lo = mid;
    else hi = mid;
  }
  return lo;
}

// Build one watertight canyon segment:
// - 9 vertical ice tiers (~10..13 m tall quads at 8 m longitudinal step -> ZERO vertical stripes!)
// - Broad sloping layered glacial ice sheets with diagonal breaks, terraced benches, real overhangs,
//   and strong left-vs-right height & lean asymmetry
// - Natural mountain gorge mouth: every vertex outside seg.s0..seg.s1 is strictly buried >= 8 m UNDER WP3 terrain,
//   and upper mouth shoulders taper back smoothly into WP3's mountain flanks (ZERO blades, ZERO floating white sheets!)
// - Strict collision alignment: 0.000 m inside halfW, flight-zone innermost face within [0.16, 0.36] m outside halfW
// - Broken rock/snow rim meeting WP3 mountains, with outer tuck skirt plunging >32 m UNDER WP3 terrain
function buildCanyonSegment(course, heights, seg) {
  const PAD = 24;
  const s0 = seg.s0 - PAD;
  const s1 = seg.s1 + PAD;
  const step = 8;
  const rows = Math.max(4, Math.ceil((s1 - s0) / step));

  // 18 left + 5 floor + 18 right = 41 columns
  const SIDE_COLS = 18;
  const COUNT = SIDE_COLS * 2 + 5;
  const P = [], M = [], R = [], I = [];
  const f = course.frame(), v = new THREE.Vector3();

  // 9 ice tiers from base up to top of ice wall (~11 m vertical spacing on 105 m ice wall!)
  const TIER_H = [0.07, 0.18, 0.30, 0.42, 0.54, 0.66, 0.77, 0.88, 0.97];
  const N_ICE = TIER_H.length;

  for (let j = 0; j <= rows; j++) {
    const s = Math.min(s1, s0 + j * step);
    course.at(s, f);
    const H = Math.max(60, f.ceil - f.floor);

    // Asymmetric gorge-mouth material & shoulder emergence (staggered ~45 m left vs right -> natural mountain cleft!)
    const mouthL = sm(seg.s0 + 12, seg.s0 + 195, s) * (1 - sm(seg.s1 - 175, seg.s1 - 6, s));
    const mouthR = sm(seg.s0 + 36, seg.s0 + 225, s) * (1 - sm(seg.s1 - 145, seg.s1 + 8, s));
    const inSeg = 0.5 * (mouthL + mouthR);

    // Lower collision wall emerges smoothly at seg.s0..seg.s0+22; upper mountain shoulder tapers organically
    // out of WP3's mountain flanks over ~125 m (eliminating abrupt dark vertical knife-edges at f0172/f0182/s=16050!)
    const emerge = sm(seg.s0 - 6, seg.s0 + 18, s) * (1 - sm(seg.s1 - 18, seg.s1 + 6, s));
    const upperEmergeL = sm(seg.s0 - 4, seg.s0 + 115, s) * (1 - sm(seg.s1 - 115, seg.s1 + 4, s));
    const upperEmergeR = sm(seg.s0 + 18, seg.s0 + 145, s) * (1 - sm(seg.s1 - 95, seg.s1 + 14, s));
    const bury = 1.0 - emerge;
    const hw = f.halfW;
    const sampleGround = lat => (!heights ? f.floor : heights.heightAt(f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat));

    // Strong, unmistakable left-vs-right asymmetry in ice dominance (0.42..0.86, out of phase!)
    const asymWave = Math.sin(s * 0.0046 + 0.5) * 0.64 + Math.cos(s * 0.0096 + 2.1) * 0.36;
    const iceFracL = 0.64 + 0.22 * asymWave + (fbm1(s * 0.0074 + 3.1) - 0.5) * 0.14;
    const iceFracR = 0.64 - 0.22 * asymWave + (fbm1(s * 0.0070 + 17.4) - 0.5) * 0.14;

    // Opposite-phased macro lean left vs right:
    // lean > 0 -> broad outward-sloping terraced glacier wall; lean < 0 -> steeper overhanging shadow wall!
    const leanWave = Math.sin(s * 0.0050 + 1.2);
    const leanL =  leanWave * 0.92 + (n1(s * 0.010 + 2.1) - 0.5) * 0.45;
    const leanR = -leanWave * 0.88 + (n1(s * 0.0095 + 14.8) - 0.5) * 0.45;

    // Broad undulating glacier shelf/overhang step depth (real 3D thickness!)
    const shelfL = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s * 0.0105 + 0.8))) * 7.4;
    const shelfR = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s * 0.0098 + 3.9))) * 7.4;

    const buildSide = (sideSign, iceFracRaw, lean, shelf, mouthSide, upperSide, seed) => {
      const iceFrac = Math.min(0.86, Math.max(0.42, iceFracRaw));
      const targetIceH = H * iceFrac;
      const dRaw = new Array(N_ICE);
      const eLip = new Array(N_ICE);
      const yTier = new Array(N_ICE);

      // Near gorge mouth/exit, upper tiers flare gently back into WP3's sloped mountain wall (zero dark knife-edges!)
      const mouthBack = (1.0 - upperSide) * 26.0;

      for (let t = 0; t < N_ICE; t++) {
        const th = TIER_H[t];
        const yLoc = targetIceH * th;
        const sheet = glacierSheet(s, yLoc, sideSign, seed);

        // Macro lean & real overhang profile:
        let macroD;
        if (lean >= 0) {
          macroD = (0.8 + 16.5 * Math.pow(th, 1.06)) * (0.45 + 0.55 * lean);
        } else {
          const ov = -lean;
          const brow = Math.exp(-Math.pow((th - 0.44) / 0.24, 2.0));
          macroD = (6.2 * (1.0 - brow) + 13.5 * Math.max(0, th - 0.48)) * (0.45 + 0.55 * ov);
        }

        const bench1 = t >= 4 ? shelf * 0.56 : (t === 3 ? shelf * 0.08 : 0.0);
        const bench2 = t >= 7 ? shelf * 0.56 : 0.0;
        const slabD = sheet.depth * (5.6 + 2.6 * th);

        dRaw[t] = macroD + bench1 + bench2 + slabD + mouthBack * Math.pow(th, 1.25);
        eLip[t] = sheet.edge + ((t === 3 || t === 6) ? 0.34 : 0.0) + (t === 3 && lean < -0.15 ? 0.38 : 0.0);
        yTier[t] = f.floor + yLoc;
      }

      // Seat innermost flight-zone tier (tiers 0..4, y = 7..60 m) strictly within [0.16, 0.34] m outside halfW
      let minFlight = dRaw[0];
      for (let t = 1; t <= 4; t++) if (dRaw[t] < minFlight) minFlight = dRaw[t];
      const seatTarget = 0.17 + 0.15 * (0.5 + 0.5 * Math.sin(s * 0.0085 + seed));
      const shift = minFlight - seatTarget;
      for (let t = 0; t < N_ICE; t++) dRaw[t] = Math.max(0.15, dRaw[t] - shift);

      // Keep visible ice cleanly IN FRONT OF WP3's canyon terrain ramp (zero white terrain poking through ice!)
      if (emerge > 0.2) {
        for (let t = 0; t < N_ICE; t++) {
          dRaw[t] = clearOfTerrain(sampleGround, sideSign, hw, dRaw[t], yTier[t], 0.15);
        }
      }

      // Upper dark alpine rock crags rising from top of ice up to WP3's mountain rim (zero free-standing outer cliffs!)
      // Scale crag jitter smoothly by upperSide so rock never z-intersects WP3's snowy slope in jagged slivers at mouth!
      const rockLeanOut = Math.max(0, lean) * 7.5 + mouthBack * 0.72;
      const crag0 = (tri1(s * 0.013 + seed * 1.1) - 0.5) * 6.5 * upperSide;
      const crag1 = (tri1(s * 0.011 + seed * 2.5) - 0.5) * 8.0 * upperSide;
      const rockD0 = Math.max(dRaw[N_ICE - 1] + 2.4, 16.5 + rockLeanOut * 0.35 + crag0 + 4.2 * upperSide * n1(s * 0.012 + seed + 4.2));
      const rockD1 = Math.max(rockD0 + 4.0,        23.0 + rockLeanOut * 0.62 + crag1 + 5.4 * upperSide * n1(s * 0.011 + seed + 9.7));
      const rockD2 = Math.max(rockD1 + 4.4,        29.5 + rockLeanOut * 0.88 + 6.4 * upperSide * n1(s * 0.010 + seed + 16.1));
      const rockD3 = Math.max(rockD2 + 4.5,        36.0 + rockLeanOut + 7.0 * upperSide * n1(s * 0.009 + seed + 22.8));
      const rimLat = sideSign * (hw + rockD3 + 4.5);
      const terrRim = sampleGround(rimLat);

      // Broken rocky/snowy rim lip hugging WP3's mountain height (cleanly buried under snow flank at gorge mouth!)
      const cragWave = (tri1(s * 0.010 + seed * 1.3) - 0.44) * 14.0 + (n1(s * 0.025 + seed * 2.9) - 0.5) * 8.0;
      const rimTarget = Math.min(terrRim + 5.0 * upperSide, Math.max(terrRim - 3.5, terrRim + cragWave * upperSide));
      const rimY = upperSide < 0.999
        ? Math.min(rimTarget, terrRim - 10.0 * bury - 5.5 * (1.0 - upperSide))
        : rimTarget;

      // Ice top sits cleanly below rimY and gently merges into WP3's snow/rock flank right at the gorge mouth!
      const iceTopRaw = Math.min(rimY - 14.0 * emerge, f.floor + targetIceH);
      const gIceTop = sampleGround(sideSign * (hw + dRaw[N_ICE - 1]));
      const iceTopY = upperSide < 0.999
        ? Math.min(iceTopRaw, Math.max(f.floor + 42.0 * emerge, gIceTop - 2.0 * (1.0 - upperSide)) * (1.0 - upperSide) + iceTopRaw * upperSide - 8.0 * bury)
        : iceTopRaw;

      for (let t = 0; t < N_ICE; t++) {
        let yt = f.floor + (iceTopY - f.floor) * TIER_H[t];
        if (bury > 0.001) {
          const gLocal = sampleGround(sideSign * (hw + dRaw[t]));
          yt = Math.min(yt, gLocal - 8.0 * bury);
        } else if (upperSide < 0.45 && t >= 5) {
          // Smoothly blend upper outer mouth tiers flush under WP3's white mountain flank (no dark slivers at s=16050!)
          const gLocal = sampleGround(sideSign * (hw + dRaw[t]));
          const sink = (0.45 - upperSide) * 6.5;
          yt = Math.min(yt, gLocal - sink);
        }
        yTier[t] = yt;
      }

      // Clamp outer rock crag tiers strictly below local WP3 snow slope while emerging -> ZERO jagged rock slivers at s=16050!
      const rockDs = [rockD3, rockD2, rockD1, rockD0];
      const rockFracs = [0.80, 0.56, 0.34, 0.14];
      const rockYs = rockFracs.map((rf, idx) => {
        let ry = iceTopY + (rimY - iceTopY) * rf;
        if (upperSide < 0.999) {
          const gLocal = sampleGround(sideSign * (hw + rockDs[idx]));
          const outerSink = (idx <= 1 ? 5.0 : 2.5) * (1.0 - upperSide);
          const maxMouthY = gLocal - outerSink - 9.0 * bury;
          ry = Math.min(ry, maxMouthY * (1.0 - upperSide) + ry * upperSide);
        }
        return ry;
      });

      const footD = Math.max(0.15, Math.min(dRaw[0] * 0.55, 1.6));
      const floorLift = emerge * 0.32 - bury * 4.5;
      const footFloorY = Math.max(f.floor, sampleGround(sideSign * (hw + footD))) + floorLift;

      // Outer tuck skirt: strictly >32 m UNDER WP3 terrain (zero free-standing outer cliffs, zero sky leaks!)
      const tuckMidLat = sideSign * (hw + rockD3 + 19.0);
      const tuckOutLat = sideSign * (hw + rockD3 + 40.0);
      const tuckMidY = sampleGround(tuckMidLat) - 16.0;
      const tuckOutY = sampleGround(tuckOutLat) - 34.0;

      const ledgeY = bury > 0.001
        ? Math.min(iceTopY + 1.0 * emerge, sampleGround(sideSign * (hw + dRaw[N_ICE - 1] + 1.8)) - 8.5 * bury)
        : iceTopY + 1.0 * emerge;

      const pts = [
        { lat: tuckOutLat, y: tuckOutY, hN: 1.0, zone: 4.0,  latN: sideSign, rec: 12.0, edge: 0.0, mb: mouthSide },
        { lat: tuckMidLat, y: tuckMidY, hN: 1.0, zone: 4.0,  latN: sideSign, rec: 7.0,  edge: 0.0, mb: mouthSide },
        { lat: rimLat,     y: rimY,     hN: 1.0, zone: 3.55, latN: sideSign, rec: 3.2,  edge: 0.25, mb: mouthSide },
        { lat: sideSign * (hw + rockD3), y: rockYs[0], hN: 0.93, zone: 3.10, latN: sideSign, rec: rockD3 * 0.25, edge: 0.14, mb: mouthSide },
        { lat: sideSign * (hw + rockD2), y: rockYs[1], hN: 0.86, zone: 3.00, latN: sideSign, rec: rockD2 * 0.25, edge: 0.12, mb: mouthSide },
        { lat: sideSign * (hw + rockD1), y: rockYs[2], hN: 0.80, zone: 2.88, latN: sideSign, rec: rockD1 * 0.24, edge: 0.12, mb: mouthSide },
        { lat: sideSign * (hw + rockD0), y: rockYs[3], hN: 0.74, zone: 2.62, latN: sideSign, rec: rockD0 * 0.22, edge: 0.16, mb: mouthSide },
        { lat: sideSign * (hw + dRaw[N_ICE - 1] + 1.8), y: ledgeY, hN: iceFrac + 0.02, zone: 2.0, latN: sideSign, rec: dRaw[N_ICE - 1] * 0.60, edge: 0.55, mb: mouthSide },
      ];
      for (let t = N_ICE - 1; t >= 0; t--) {
        pts.push({
          lat: sideSign * (hw + dRaw[t]),
          y: yTier[t],
          hN: iceFrac * TIER_H[t],
          zone: 1.0,
          latN: sideSign,
          rec: dRaw[t],
          edge: eLip[t],
          mb: mouthSide,
        });
      }
      pts.push({
        lat: sideSign * (hw + footD),
        y: bury > 0.001 ? Math.min(footFloorY, sampleGround(sideSign * (hw + footD)) - 4.5 * bury) : footFloorY + 2.4 * emerge,
        hN: 0.03,
        zone: 0.42 * emerge,
        latN: sideSign,
        rec: footD * 0.35,
        edge: 0.10,
        mb: mouthSide,
      });
      return pts;
    };

    const leftPts  = buildSide(-1, iceFracL, leanL, shelfL, mouthL, upperEmergeL, 1.3);
    const rightPts = buildSide( 1, iceFracR, leanR, shelfR, mouthR, upperEmergeR, 6.7);

    // Canyon floor sits +0.32 m above terrain inside gorge and smoothly dips -4.5 m under snow at entry/exit ends
    const floorLift = emerge * 0.32 - bury * 4.5;
    const floorYAt = lat => Math.max(f.floor, sampleGround(lat)) + floorLift;

    const pushPt = (lat, y, hN, zone, latN, rec, edge, mb) => {
      across(f, lat, y, v);
      P.push(v.x, v.y, v.z);
      M.push(s, hN, zone, latN);
      R.push(rec, edge, mb);
    };

    // Left side: outer tuck (0) -> foot cove (17)
    for (let k = 0; k < SIDE_COLS; k++) {
      const q = leftPts[k];
      pushPt(q.lat, q.y, q.hN, q.zone, q.latN, q.rec, q.edge, q.mb);
    }

    // Cohesive frosted glacier floor (center strictly near f.floor, gently banked up at outer edges)
    const floorFracs = [-0.94, -0.52, 0.0, 0.52, 0.94];
    for (let k = 0; k < 5; k++) {
      const fn = floorFracs[k];
      const lat = fn * hw;
      const coveLift = Math.pow(Math.abs(fn), 3.6) * 1.35 * emerge;
      const undul = 0.08 * (n1(s * 0.022 + k * 5.7) - 0.5) * emerge;
      pushPt(lat, floorYAt(lat) + coveLift + undul, 0.0, 0.0, fn, 0.0, 0.0, inSeg);
    }

    // Right side: foot cove (17) -> outer tuck (0)
    for (let k = SIDE_COLS - 1; k >= 0; k--) {
      const q = rightPts[k];
      pushPt(q.lat, q.y, q.hN, q.zone, q.latN, q.rec, q.edge, q.mb);
    }
  }

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < COUNT - 1; i++) {
      // Winding ordered so front faces point INWARD toward the canyon floor & sky (enables FrontSide backface culling!)
      const a = j * COUNT + i, b = a + 1, c = a + COUNT, d = c + 1;
      I.push(a, b, c, b, d, c);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('aMeta', new THREE.Float32BufferAttribute(M, 4));
  g.setAttribute('aRecess', new THREE.Float32BufferAttribute(R, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

// Build a chunky BROKEN ANGULAR GLACIAL ICE SLAB bridge with a thick, uneven pillowy snow crust perched on top,
// joined deeply into both recessed canyon walls (+26 m past halfW), matching the solid collision box!
function buildIceArch(course, arch, seedIdx) {
  const geos = [];
  const f = course.frame();
  course.at(arch.s, f);

  const halfSpan = Math.max(arch.half + 24, f.halfW + 26);
  const archDepth = arch.depth ?? arch.thickness;
  const skew = (seedIdx % 2 === 0 ? 1 : -1) * 0.14;
  const tilt = (seedIdx % 2 === 0 ? 1 : -1) * 4.2;
  const p = new THREE.Vector3();

  // A) Broken blocky angular ice slab body
  const SEGS = 18;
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
    const buttress = Math.pow(Math.max(0, edge - 0.50) / 0.50, 1.65) * 18.0;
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
    const buttress = Math.pow(Math.max(0, edge - 0.50) / 0.50, 1.65) * 18.0;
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
  const iceGeos = [];

  for (const seg of course.segments) {
    if (seg.kind !== 3) continue;
    wallGeos.push(buildCanyonSegment(course, heights, seg));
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
