// Tunnel (owner: WP4): mountain road tunnel with concrete lining, rings/joints, road markings,
// white side & red center ceiling lamps, light pools, watertight portals + mountain seal, daylight exit glow.
// createTunnel(ctx, course, heights) -> { group, obstacles }
// Also exports sweep(course, s0, s1, step, count, point), across(f, l, y, v), and mergeGeos(list).
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';

export function sweep(course, s0, s1, step, count, point) {
  const rows = Math.max(1, Math.ceil((s1 - s0) / step)), f = course.frame(), v = new THREE.Vector3(), P = [], I = [];
  for (let j = 0; j <= rows; j++) {
    course.at(Math.min(s1, s0 + j * step), f);
    for (let i = 0; i < count; i++) { point(f, i, v); P.push(v.x, v.y, v.z); }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < count - 1; i++) {
      const a = j * count + i, b = a + 1, c = a + count, d = c + 1;
      I.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

export const across = (f, l, y, v) => v.copy(f.pos).addScaledVector(f.right, l).setY(y);

export function mergeGeos(list) {
  const valid = list.filter(g => g && g.attributes.position && g.attributes.position.count > 0);
  if (!valid.length) return new THREE.BufferGeometry();
  const names = Object.keys(valid[0].attributes);
  let totalV = 0, totalI = 0;
  for (const g of valid) {
    totalV += g.attributes.position.count;
    totalI += g.index ? g.index.count : g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const first = valid[0].attributes[name];
    const itemSize = first.itemSize;
    const arr = new Float32Array(totalV * itemSize);
    let off = 0;
    for (const g of valid) {
      const a = g.attributes[name];
      if (a) arr.set(a.array, off);
      off += g.attributes.position.count * itemSize;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  const idx = new Uint32Array(totalI);
  let vOff = 0, iOff = 0;
  for (const g of valid) {
    if (g.index) {
      const src = g.index.array;
      for (let k = 0; k < src.length; k++) idx[iOff++] = src[k] + vOff;
    } else {
      const cnt = g.attributes.position.count;
      for (let k = 0; k < cnt; k++) idx[iOff++] = vOff + k;
    }
    vOff += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

const LAMP_STEP = 21.0;
const LAMP_ANGLE = 0.78; // rad (~44.7 deg from crown)

function makeTunnelInteriorMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec4 aMeta; // x=sLocal, y=segLen, z=profileParam, w=radius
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
        float s = vMeta.x;
        float segLen = max(vMeta.y, 1.0);
        float p = vMeta.z; // [0..1] vault (0.5=crown), [2..3] sidewalks, [4..5] road (4.5=center)
        float rad = max(vMeta.w, 8.0);
        vec3 V = normalize(uCamPos - vW);
        vec3 N = normalize(gl_FrontFacing ? vN : -vN);

        // Daylight spill at entry and exit (clean daylight wash near portals without blowing out road lip)
        float dEntry = max(s, 0.0);
        float dExit = max(segLen - s, 0.0);
        float dayEntry = exp(-dEntry / 38.0);
        float dayExit = exp(-dExit / 48.0);
        float daySpill = clamp(dayEntry + dayExit * 1.10, 0.0, 1.35);
        float portalRim = exp(-dEntry / 10.0) + exp(-dExit / 12.0) * 1.05;

        // Periodic ceiling lamp coordinates along s
        float sIn = fract(s / ${LAMP_STEP.toFixed(1)}) * ${LAMP_STEP.toFixed(1)} - ${(LAMP_STEP * 0.5).toFixed(1)};
        float sDistW = max(abs(sIn) - 4.4, 0.0);
        float sDistR = max(abs(sIn) - 3.9, 0.0);

        vec3 col = vec3(0.0);
        float heat = 0.44;
        vec3 skyTint = vec3(0.90, 0.93, 0.97);
        vec3 keyIrr = atmoKeyLight(vW) / PI;
        vec3 ambIrr = atmoAmbient(N);

        if (p < 1.5) {
          // ---- WARM CONCRETE-GREY VAULT LINING (calibrated to video f0045/f0053: ~77,73,70!) ----
          float archAngle = (p - 0.5) * 4.72;
          float arcM = archAngle * rad;

          // Subtle crisp circumferential concrete segment joints every 16 m + fine panel seams
          float ringStep = 16.0;
          float ringId = floor(s / ringStep);
          float ringPos = fract(s / ringStep) * ringStep;
          float ringDist = min(ringPos, ringStep - ringPos);
          float fwS = max(fwidth(s), 0.04);
          float ringJoint = (1.0 - smoothstep(0.025, 0.095 + fwS * 0.36, ringDist)) * 0.11;

          float panelStep = 6.4;
          float panelOff = mod(ringId, 2.0) * (panelStep * 0.5);
          float panelPos = fract((arcM + panelOff) / panelStep) * panelStep;
          float panelDist = min(panelPos, panelStep - panelPos);
          float fwA = max(fwidth(arcM), 0.04);
          float panelJoint = (1.0 - smoothstep(0.020, 0.075 + fwA * 0.30, panelDist)) * 0.045;

          // Subtle concrete tonal mottling & formwork variation
          float ringTone = (h11(ringId * 13.7 + 1.3) - 0.5) * 0.032;
          float nLarge = fbm(vec2(s * 0.026, arcM * 0.055), 2);
          float nStreaks = vnoise(vec2(s * 0.014, arcM * 0.24));
          float ribSubtle = sin(arcM * 0.85) * 0.018;
          float grime = smoothstep(0.14, 0.0, min(p, 1.0 - p)) * 0.10;
          float exhaustBand = exp(-pow(archAngle * 1.4, 2.0)) * 0.06;

          vec3 conc = vec3(0.095, 0.090, 0.085) * (1.0 + ringTone + ribSubtle + (nLarge - 0.5) * 0.14 + (nStreaks - 0.5) * 0.08);
          conc *= (1.0 - grime - exhaustBand);
          conc *= 1.0 - max(ringJoint, panelJoint);

          // Soft, even warm-neutral illumination down the walls (broad pools -> NO harsh dark zebra rings!)
          float dAngleL = abs(archAngle - ${LAMP_ANGLE.toFixed(2)});
          float dAngleR = abs(archAngle + ${LAMP_ANGLE.toFixed(2)});
          float dAngleC = abs(archAngle);

          float wPoolL = exp(-(sDistW * sDistW) * 0.011 - dAngleL * dAngleL * 5.2);
          float wPoolR = exp(-(sDistW * sDistW) * 0.011 - dAngleR * dAngleR * 5.2);
          float wBand  = (exp(-dAngleL * dAngleL * 1.45) + exp(-dAngleR * dAngleR * 1.45)) * 0.25;
          float wSoft  = (exp(-(sDistW * sDistW) * 0.0035 - dAngleL * dAngleL * 0.95) +
                          exp(-(sDistW * sDistW) * 0.0035 - dAngleR * dAngleR * 0.95)) * 0.11;
          float rPoolC = exp(-(sDistR * sDistR) * 0.028 - dAngleC * dAngleC * 12.0);

          float wallBounce = 0.88 + 0.16 * smoothstep(0.0, 0.45, min(p, 1.0 - p));
          vec3 interiorLight = vec3(0.082, 0.079, 0.076) * wallBounce;
          interiorLight += vec3(1.01, 0.98, 0.94) * ((wPoolL + wPoolR) * 0.22 + wBand + wSoft);
          interiorLight += vec3(0.85, 0.05, 0.03) * (rPoolC * 0.06);

          float fres = pow(1.0 - max(dot(N, V), 0.0), 3.4);
          vec3 spec = vec3(0.95, 0.92, 0.88) * ((wPoolL + wPoolR) * 0.03 + wSoft * 0.015) * (0.25 + 0.75 * fres);

          // Daylight wash pouring in from portals
          vec3 dayLight = (ambIrr * 0.58 + keyIrr * 0.26 + skyTint * 0.42) * daySpill * 0.62;
          dayLight += skyTint * portalRim * 0.36;

          col = conc * (interiorLight + dayLight) + spec;
          heat = 0.42 + (wPoolL + wPoolR) * 0.05;
        } else if (p < 3.5) {
          // ---- WARM CONCRETE SIDEWALKS / WALKWAY CURBS (matches f0045/f0053!) ----
          float localU = p - 2.0;
          float jStep = 7.0;
          float jPos = fract(s / jStep) * jStep;
          float jDist = min(jPos, jStep - jPos);
          float joint = (1.0 - smoothstep(0.03, 0.10 + fwidth(s) * 0.42, jDist)) * 0.10;
          float nC = fbm(vec2(s * 0.22, localU * 3.5), 2);

          vec3 curbCol = vec3(0.205, 0.194, 0.184) * (0.94 + 0.12 * nC) * (1.0 - joint);
          curbCol *= mix(0.80, 1.0, smoothstep(0.0, 0.30, localU));

          float wPool = exp(-(sDistW * sDistW) * 0.008) * 0.16 + 0.34;
          vec3 light = vec3(0.135, 0.130, 0.124) + vec3(1.01, 0.98, 0.93) * wPool * 0.32;
          light += (ambIrr * 0.55 + keyIrr * 0.28 + skyTint * 0.22) * daySpill * 0.56;
          col = curbCol * light;
          heat = 0.43;
        } else {
          // ---- DARK ASPHALT ROADWAY + CRISP MARKINGS + SOFT LIGHT POOLS ----
          float u = p - 4.0;
          float grain = fbm(vec2(s * 0.85, u * 26.0), 2);
          float wear = exp(-pow((abs(u - 0.5) - 0.23) * 9.0, 2.0));

          vec3 asphalt = vec3(0.038, 0.037, 0.036) * (0.88 + 0.28 * grain);
          asphalt = mix(asphalt, vec3(0.058, 0.056, 0.055), wear * 0.32);

          float fwU = max(fwidth(u), 0.002);
          float fwS = max(fwidth(s), 0.05);
          float edgeLine = (1.0 - smoothstep(0.008, 0.015 + fwU, abs(u - 0.055))) +
                           (1.0 - smoothstep(0.008, 0.015 + fwU, abs(u - 0.945)));
          float dashPhase = fract(s / 15.0);
          float dashMask = smoothstep(0.0, 0.02 + fwS * 0.06, dashPhase) * (1.0 - smoothstep(0.42, 0.44 + fwS * 0.06, dashPhase));
          float centerLine = (1.0 - smoothstep(0.007, 0.014 + fwU, abs(u - 0.5))) * dashMask;
          float paint = clamp(edgeLine + centerLine, 0.0, 1.0);
          asphalt = mix(asphalt, vec3(0.80, 0.79, 0.77), paint * 0.88);

          float poolS = exp(-(sDistW * sDistW) * 0.009);
          float poolWide = exp(-(sDistW * sDistW) * 0.003);
          float sidePool = exp(-pow((u - 0.22) * 3.4, 2.0)) + exp(-pow((u - 0.78) * 3.4, 2.0));
          float redPool = exp(-(sDistR * sDistR) * 0.014) * exp(-pow((u - 0.5) * 4.2, 2.0));

          vec3 roadLight = vec3(0.13, 0.126, 0.120);
          roadLight += vec3(1.01, 0.98, 0.93) * (poolS * sidePool * 0.34 + poolWide * 0.16);
          roadLight += vec3(0.85, 0.06, 0.04) * redPool * 0.07;
          roadLight += (ambIrr * 0.52 + keyIrr * 0.26 + skyTint * 0.18) * daySpill * 0.48;

          float ndv = max(dot(N, V), 0.0);
          float fres = pow(1.0 - ndv, 3.4);
          vec3 spec = vec3(0.98, 0.95, 0.90) * (poolS * sidePool * 0.18 + poolWide * 0.05) * fres * (1.0 - paint * 0.45);
          spec += vec3(0.85, 0.08, 0.05) * redPool * 0.06 * fres;
          spec += skyTint * daySpill * 0.12 * fres;

          col = asphalt * roadLight + spec;
          heat = 0.46;
        }

        // Damp outdoor blue aerial haze inside the enclosed tunnel so deep interior walls stay warm grey
        vec3 atmoC = atmoApply(col, vW);
        vec3 outC = mix(col, atmoC, clamp(daySpill * 0.45, 0.0, 0.65));
        float distKm = length(vW - uCamPos) * 0.001;
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(heat, vW - uCamPos), distKm, 0.0, 1.0);
      }
    `,
  });
}

// Portal material uses separate 3-channel weights (aZone = vec3(wConcrete, wRed, wRockSnow)) so discrete
// material zones NEVER cross-interpolate through an unrelated color!
function makePortalMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec3 aZone; // x=concrete, y=red safety rim, z=mountain rock+snow shroud
      out vec3 vW;
      out vec3 vN;
      out vec3 vZone;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vZone = aZone;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos;
      in vec3 vW;
      in vec3 vN;
      in vec3 vZone;
      ` + OUT + COMMON + ATMO_GLSL + `
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vN : -vN);
        // Match WP3 alpine terrain lighting (neutralised sun + cool steel-blue sky shade) so portal brow blends seamlessly!
        vec3 key = (atmoKeyLight(vW) / PI) * vec3(0.95, 1.00, 1.08);
        vec3 amb = atmoAmbient(N) * vec3(0.72, 0.95, 1.38);
        float ndl = max(dot(N, uKeyDir), 0.0);

        float n1 = fbm(vW.xz * 0.025 + vW.y * 0.030, 3);
        float n2 = fbm(vW.xy * 0.10 + vW.z * 0.10, 2);
        float strata = sin(vW.y * 0.24 + n1 * 3.6) * 0.5 + 0.5;

        // 1) Crisp bright alpine cast concrete collar (matches map.md #E3E3EC)
        vec3 cConc = vec3(0.72, 0.74, 0.78) * (0.93 + 0.12 * n1 + 0.04 * (n2 - 0.5));
        float concSnow = smoothstep(0.70, 0.90, N.y + (n1 - 0.5) * 0.18);
        cConc = mix(cConc, vec3(0.86, 0.89, 0.93), concSnow * 0.80);

        // 2) Crisp vivid scarlet-red inner safety warning band (matches map.md #E54245)
        vec3 cRed = vec3(0.86, 0.055, 0.050) * (0.94 + 0.10 * n2);

        // 3) WP3-matched cool dark alpine rock brow sealing behind portal (matches shadowed cliff face seamlessly!)
        vec3 Nflat = normalize(cross(dFdx(vW), dFdy(vW)));
        if (dot(Nflat, N) < 0.0) Nflat = -Nflat;
        vec3 Nr = normalize(mix(N, Nflat, 0.65));
        float rib = fbm(vec2(vW.x * 0.035 + vW.z * 0.035, vW.y * 0.014), 2);
        vec3 rock = mix(vec3(0.030, 0.036, 0.048), vec3(0.082, 0.086, 0.096), smoothstep(0.18, 0.82, n1 * 0.55 + rib * 0.45));
        rock *= 0.80 + 0.30 * strata;
        float mSnow = smoothstep(0.68, 0.88, N.y + (n1 - 0.5) * 0.22);
        vec3 cMount = mix(rock, vec3(0.86, 0.89, 0.93), mSnow);

        vec3 w = max(vZone, vec3(0.0));
        w /= max(w.x + w.y + w.z, 1e-4);
        vec3 alb = cConc * w.x + cRed * w.y + cMount * w.z;

        float ndlR = max(dot(Nr, uKeyDir), 0.0);
        // Steep concave portal cliff lies mostly in mountain shade like WP3's surrounding rock wall
        vec3 col = alb * (key * mix(ndl * 0.85, ndlR * 0.20, w.z) + amb * mix(0.95, 0.58, w.z));
        // Subtle crisp red emissive lift so the safety rim pops cleanly at 1.5 km without turning salmon
        col += vec3(0.45, 0.015, 0.012) * w.y;

        float heat = 0.44 * w.x + 0.48 * w.y + mix(0.46, 0.35, mSnow) * w.z;
        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC, 1.0);
        oData = vec4(heatApply(heat, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
      }
    `,
  });
}

function makeExitGlowMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec3 aCenter;
      out vec2 vUv;
      out vec3 vW;
      out vec3 vCenter;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        vCenter = aCenter;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos;
      in vec2 vUv;
      in vec3 vW;
      in vec3 vCenter;
      ` + OUT + ATMO_GLSL + `
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float r = length(q);
        float radial = exp(-r * r * 2.2) * smoothstep(1.0, 0.24, r);
        float d = length(uCamPos - vCenter);
        float distFade = smoothstep(26.0, 140.0, d) * (1.0 - smoothstep(700.0, 1450.0, d));
        vec3 glow = vec3(0.94, 0.96, 1.00) * radial * distFade * 0.38;
        oColor = vec4(glow, 0.0);
        oData = vec4(0.0);
      }
    `,
  });
}

function tunnelMetrics(f) {
  const r = f.halfW + 0.14;
  const axisY = f.ceil - f.halfW;
  const dy = axisY - f.floor;
  const cosMax = Math.max(-0.92, Math.min(0.15, -dy / r));
  const thetaMax = Math.acos(cosMax);
  const wFloor = r * Math.sin(thetaMax);
  return { r, axisY, thetaMax, wFloor };
}

function buildTunnelInterior(course, seg) {
  const N_ARCH = 48; // smooth round circular silhouette at 2560x1440 (no visible polygon facets!)
  const sStart = seg.s0 - 10.5;
  const sEnd = seg.s1 + 10.5;
  const segLen = seg.s1 - seg.s0;
  const f = course.frame(), v = new THREE.Vector3();

  // Sample the constant interior bore width (halfW inside seg, NOT the flared portal mouth!) so road & sidewalks
  // never kink outward 45 deg or form a wide pale lip across the exit snow!
  course.at(seg.s0 + Math.min(16, segLen * 0.25), f);
  const boreW0 = tunnelMetrics(f).wFloor;
  course.at(seg.s1 - Math.min(16, segLen * 0.25), f);
  const boreW1 = tunnelMetrics(f).wFloor;

  // Fine 2 m longitudinal sampling within 22 m of both portals (eliminates chord error & red rim slivers!), 10 m mid-bore
  const vaultS = [];
  const pushRange = (arr, a, b, dt) => {
    for (let s = a; s < b - 1e-4; s += dt) arr.push(s);
  };
  pushRange(vaultS, sStart, Math.min(sEnd, seg.s0 + 16), 2.0);
  pushRange(vaultS, Math.min(sEnd, seg.s0 + 16), Math.max(sStart, seg.s1 - 16), 10.0);
  pushRange(vaultS, Math.max(sStart, seg.s1 - 16), sEnd, 2.0);
  vaultS.push(sEnd);

  // Road & sidewalks terminate cleanly right at the exit (seg.s1) and tuck below snow before the mouth
  const roadS = [];
  const rStart = seg.s0 - 8.0;
  const rEnd = seg.s1;
  pushRange(roadS, rStart, Math.min(rEnd, seg.s0 + 14), 2.0);
  pushRange(roadS, Math.min(rEnd, seg.s0 + 14), Math.max(rStart, seg.s1 - 18), 10.0);
  pushRange(roadS, Math.max(rStart, seg.s1 - 18), rEnd, 2.0);
  roadS.push(rEnd);

  const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;
  const sm = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const roadMetrics = (s, f, m) => {
    const u = clamp01((s - seg.s0) / Math.max(segLen, 1));
    const wMax = boreW0 + (boreW1 - boreW0) * u;
    const wFloor = Math.min(m.wFloor, wMax);
    // Taper exit curbs & road deck smoothly DOWN below snow across the final 16 m (ZERO raised pale exit lip!)
    const exitDrop = sm(seg.s1 - 16.0, seg.s1 - 1.0, s);
    // Gently flush entrance curbs down toward the approach road snowbanks over seg.s0+4..seg.s0-8
    const entryDrop = 1.0 - sm(seg.s0 - 7.0, seg.s0 + 4.0, s);
    const curbH = 0.44 * (1 - exitDrop) * (1 - entryDrop * 0.72) - 0.30 * exitDrop;
    const roadY = f.floor + 0.06 * (1 - exitDrop) - 0.24 * exitDrop;
    return { wFloor, curbH, roadY };
  };

  const strips = [
    { sList: vaultS, count: N_ARCH + 1, evalPt(s, f, m, out, meta) {
      const t = meta[1] / N_ARCH;
      const a = m.thetaMax * (1 - 2 * t);
      const lat = Math.sin(a) * m.r;
      const y = m.axisY + Math.cos(a) * m.r;
      across(f, lat, Math.max(y, f.floor - 0.65), out);
      meta[0] = t;
    } },
    { sList: roadS, count: 3, evalPt(s, f, m, out, meta) {
      const i = meta[1];
      const rm = roadMetrics(s, f, m);
      const curbW = Math.min(2.9, rm.wFloor * 0.20);
      if (i === 0) { across(f, -rm.wFloor - 0.18, f.floor + rm.curbH, out); meta[0] = 2.0; }
      else if (i === 1) { across(f, -(rm.wFloor - curbW), f.floor + rm.curbH, out); meta[0] = 2.88; }
      else { across(f, -(rm.wFloor - curbW - 0.35), rm.roadY - 0.01, out); meta[0] = 3.0; }
    } },
    { sList: roadS, count: 3, evalPt(s, f, m, out, meta) {
      const i = meta[1];
      const rm = roadMetrics(s, f, m);
      const curbW = Math.min(2.9, rm.wFloor * 0.20);
      if (i === 0) { across(f, rm.wFloor - curbW - 0.35, rm.roadY - 0.01, out); meta[0] = 3.0; }
      else if (i === 1) { across(f, rm.wFloor - curbW, f.floor + rm.curbH, out); meta[0] = 2.88; }
      else { across(f, rm.wFloor + 0.18, f.floor + rm.curbH, out); meta[0] = 2.0; }
    } },
    { sList: roadS, count: 5, evalPt(s, f, m, out, meta) {
      const i = meta[1];
      const rm = roadMetrics(s, f, m);
      const curbW = Math.min(2.9, rm.wFloor * 0.20);
      const rw = rm.wFloor - curbW - 0.30;
      const t = i / 4;
      const lat = rw * (1 - 2 * t);
      across(f, lat, rm.roadY, out);
      meta[0] = 4.0 + t;
    } },
  ];

  const geos = [];
  const metaTmp = [0, 0];
  for (const st of strips) {
    const sList = st.sList;
    const rows = sList.length - 1;
    const P = [], M = [], I = [];
    for (let j = 0; j <= rows; j++) {
      const s = sList[j];
      course.at(s, f);
      const m = tunnelMetrics(f);
      for (let i = 0; i < st.count; i++) {
        metaTmp[1] = i;
        st.evalPt(s, f, m, v, metaTmp);
        P.push(v.x, v.y, v.z);
        M.push(s - seg.s0, segLen, metaTmp[0], m.r);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < st.count - 1; i++) {
        const a = j * st.count + i, b = a + 1, c = a + st.count, d = c + 1;
        I.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(M, 4));
    g.setIndex(I);
    g.computeVertexNormals();
    geos.push(g);
  }
  return mergeGeos(geos);
}

// Build crisp architectural portals (concrete collar + thin sharp red inner safety ring + sloped mountain shroud seal)
function buildPortalAndShell(course, heights, seg) {
  const geos = [];
  const f = course.frame(), v = new THREE.Vector3();

  // Separate strip helper with discrete 3-channel zone weights (zc, zr, zm) -> zero bleed between concrete/red/rock!
  function addStrip(sList, count, evalFn) {
    const P = [], Z = [], I = [];
    const zone = [1, 0, 0];
    for (let j = 0; j < sList.length; j++) {
      course.at(sList[j], f);
      const m = tunnelMetrics(f);
      for (let i = 0; i < count; i++) {
        evalFn(f, m, j, i, v, zone);
        P.push(v.x, v.y, v.z);
        Z.push(zone[0], zone[1], zone[2]);
      }
    }
    for (let j = 0; j < sList.length - 1; j++) {
      for (let i = 0; i < count - 1; i++) {
        const a = j * count + i, b = a + 1, c = a + count, d = c + 1;
        I.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aZone', new THREE.Float32BufferAttribute(Z, 3));
    g.setIndex(I);
    g.computeVertexNormals();
    geos.push(g);
  }

  // 1) Outer mountain-shroud barrel strictly inside the constant-radius bore (never pinches across flared portals!)
  const barrelS = [];
  for (let s = seg.s0 + 2; s < seg.s1 - 6; s += 16) barrelS.push(s);
  barrelS.push(seg.s1 - 6);
  const N_B = 18;
  addStrip(barrelS, N_B + 1, (f, m, j, i, out, z) => {
    const t = i / N_B;
    const a = (m.thetaMax + 0.25) * (1 - 2 * t);
    const r = m.r + 3.6;
    across(f, Math.sin(a) * r, Math.max(m.axisY + Math.cos(a) * r, f.floor - 8.0), out);
    z[0] = 0; z[1] = 0; z[2] = 1;
  });

  // 2) Architectural portals at BOTH ends (entry: dir = -1, exit: dir = +1)
  const N_P = 48; // silky round portal collar matching the 48-segment vault!
  for (const end of [0, 1]) {
    const sPortal = end === 0 ? seg.s0 : seg.s1;
    const dir = end === 0 ? -1 : 1;

    // a) Outer smooth architectural concrete ring sleeve (scales cleanly with tunnel radius 20..30 m!)
    const hoodS = [sPortal - dir * 18, sPortal + dir * 2, sPortal + dir * 10.5];
    addStrip(hoodS, N_P + 1, (f, m, j, i, out, z) => {
      const t = i / N_P;
      const a = (m.thetaMax + 0.14) * (1 - 2 * t);
      const rOuter = m.r + Math.max(3.4, m.r * 0.165);
      across(f, Math.sin(a) * rOuter, Math.max(m.axisY + Math.cos(a) * rOuter, f.floor - 4.0), out);
      z[0] = 1; z[1] = 0; z[2] = 0;
    });

    // b) Front concrete annulus (outer concrete collar)
    addStrip([sPortal + dir * 10.5, sPortal + dir * 10.6], N_P + 1, (f, m, j, i, out, z) => {
      const t = i / N_P;
      const a = (m.thetaMax + 0.08) * (1 - 2 * t);
      const ringW = Math.max(3.4, m.r * 0.165);
      const redW = Math.max(1.05, m.r * 0.052);
      const r = m.r + (j === 0 ? ringW : redW);
      across(f, Math.sin(a) * r, Math.max(m.axisY + Math.cos(a) * r, f.floor - 2.0), out);
      z[0] = 1; z[1] = 0; z[2] = 0;
    });

    // c) Crisp thin scarlet-red inner safety warning band (strictly outside inner vault m.r -> ZERO red slivers inside bore!)
    addStrip([sPortal + dir * 10.62, sPortal + dir * 10.58, sPortal + dir * 10.35], N_P + 1, (f, m, j, i, out, z) => {
      const t = i / N_P;
      const a = (m.thetaMax + 0.06) * (1 - 2 * t);
      const redW = Math.max(1.05, m.r * 0.052);
      const r = m.r + (j === 0 ? redW : (j === 1 ? 0.24 : 0.42));
      across(f, Math.sin(a) * r, Math.max(m.axisY + Math.cos(a) * r, f.floor - 2.0), out);
      z[0] = 0; z[1] = 1; z[2] = 0;
    });

    // d) Wide retaining rock headwall & mountain collar behind the portal mouth:
    // Bridges smoothly over WP3's road-graded portal notch (ds=3..20) in dark alpine rock so there is
    // ZERO white V-notch above the arch and ZERO sky/magenta sliver around the holeTexture cutout!
    const apronS = [
      sPortal + dir * 2.0,
      sPortal - dir * 5.0,
      sPortal - dir * 24.0,
      sPortal - dir * 50.0,
    ];
    const apronRx = [3.3, 18.0, 38.0, 62.0];
    const apronRy = [3.3, 24.0, 56.0, 48.0];
    addStrip(apronS, N_P + 1, (f, m, j, i, out, z) => {
      const t = i / N_P;
      const a = (m.thetaMax + 0.14) * (1 - 2 * t);
      const ringW = Math.max(3.4, m.r * 0.165);
      const rx = m.r + (j === 0 ? ringW - 0.1 : apronRx[j]);
      const ry = m.r + (j === 0 ? ringW - 0.1 : apronRy[j]);
      const lat = Math.sin(a) * rx;
      const crag = j > 0 ? Math.sin(a * 5.0 + end * 2.1) * 3.4 + Math.cos(a * 11.0 + j * 1.7) * 1.8 : 0;
      let y = m.axisY + Math.cos(a) * ry + crag * (j === 1 ? 0.55 : 1.0);
      const wx = f.pos.x + f.right.x * lat;
      const wz = f.pos.z + f.right.z * lat;
      const gh = heights ? heights.heightAt(wx, wz) : f.floor;
      // Sample un-notched flank mountain height (~26 m further into mountain) so road grading at ds=3..18
      // never pulls the rock headwall brow down into a white V-wedge!
      const minRoofY = m.axisY + Math.cos(a) * (m.r + 4.2);
      const flankT = Math.max(0, Math.min(1, (Math.abs(a) - 0.95) / 0.55));
      const flankSmooth = flankT * flankT * (3 - 2 * flankT);
      let roofY;
      if (j === 0) {
        roofY = y;
      } else if (j === 1) {
        // Solid steep dark-rock headwall brow directly behind the concrete collar (bridges road-graded notch)
        const flankGh = heights ? Math.max(gh, heights.heightAt(f.pos.x + f.right.x * (lat < 0 ? -m.r - 4 : m.r + 4), f.pos.z + f.right.z * (lat < 0 ? -m.r - 4 : m.r + 4))) : y;
        roofY = Math.max(minRoofY + 4.0, Math.min(flankGh + 1.5, Math.max(y, gh + 1.5)));
      } else if (j === 2) {
        // Past the notch (ds=24 m): meet WP3's mountain surface cleanly without poking above the ridge
        roofY = Math.max(minRoofY + 2.0, Math.min(gh + 1.0, Math.max(y, gh - 1.0)));
      } else {
        // Deep mountain tuck (ds=50 m): safely buried below WP3's slope
        roofY = Math.max(minRoofY, gh - 8.0);
      }
      const sideY = j >= 2 ? Math.min(gh - 8.0, f.floor - 12.0) : Math.max(minRoofY - 12.0, f.floor - 12.0);
      y = roofY * (1 - flankSmooth) + sideY * flankSmooth;
      across(f, lat, y, out);
      z[0] = j === 0 ? 1 : 0; z[1] = 0; z[2] = j === 0 ? 0 : 1;
    });

    // e) Buried threshold foundation slab strictly inside the portal holeTexture zone (never pokes out as a road lip!)
    addStrip([sPortal - dir * 26.0, sPortal - dir * 1.0], 2, (f, m, j, i, out, z) => {
      across(f, (i ? 1 : -1) * (m.wFloor + 10.0), f.floor - 0.85, out);
      z[0] = 1; z[1] = 0; z[2] = 0;
    });
  }

  return mergeGeos(geos);
}

export function createTunnel(ctx, course, heights) {
  const group = new THREE.Group();
  const interiorGeos = [];
  const portalGeos = [];
  const lampList = [];
  const glowGeos = [];

  const f = course.frame(), p = new THREE.Vector3(), up = new THREE.Vector3(), sideV = new THREE.Vector3();
  const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion();
  const whiteCol = new THREE.Color().setRGB(2.4, 2.35, 2.28);
  // Calibrated cleanly under AgX highlight desaturation knee so crown bars stay SOLID deep scarlet red (no white/coral core!)
  const redCol = new THREE.Color().setRGB(0.28, 0.0005, 0.0005);

  for (const seg of course.segments) {
    if (seg.kind !== 4) continue;
    interiorGeos.push(buildTunnelInterior(course, seg));
    portalGeos.push(buildPortalAndShell(course, heights, seg));

    // Ensure terrain holeTexture clears every texel inside the tunnel mouth whose final height
    // (after road grading in heights.js) hangs below the tunnel ceiling — prevents a terrain curtain inside portals!
    const holeTex = heights?.holeTexture;
    const holeArr = holeTex?.image?.data;
    if (holeArr && heights.N && heights.SIZE) {
      const HN = heights.N, HSIZE = heights.SIZE, HHALF = HSIZE * 0.5, HCELL = HSIZE / HN;
      let patched = false;
      for (const end of [0, 1]) {
        const sPortal = end === 0 ? seg.s0 : seg.s1;
        const dirIn = end === 0 ? 1 : -1;
        course.at(sPortal + dirIn * 10, f);
        const cx = f.pos.x, cz = f.pos.z, radScan = f.halfW + 30;
        const i0 = Math.max(0, Math.floor((cx - radScan + HHALF) / HCELL));
        const i1 = Math.min(HN - 1, Math.ceil((cx + radScan + HHALF) / HCELL));
        const j0 = Math.max(0, Math.floor((cz - radScan + HHALF) / HCELL));
        const j1 = Math.min(HN - 1, Math.ceil((cz + radScan + HHALF) / HCELL));
        course.at(sPortal, f);
        const px0 = f.pos.x, pz0 = f.pos.z, tx = f.tan.x, tz = f.tan.z, rx = f.right.x, rz = f.right.z;
        const th = Math.hypot(tx, tz) || 1;
        const ntx = tx / th, ntz = tz / th;
        const hw = f.halfW, clH = f.ceil, flH = f.floor;
        for (let jj = j0; jj <= j1; jj++) {
          const wz = -HHALF + (jj + 0.5) * HCELL;
          for (let ii = i0; ii <= i1; ii++) {
            const wx = -HHALF + (ii + 0.5) * HCELL;
            const dx = wx - px0, dz = wz - pz0;
            const dPortal = (dx * ntx + dz * ntz) * dirIn;
            if (dPortal < 1.0 || dPortal > 24.0) continue;
            const lat = Math.abs(dx * rx + dz * rz);
            if (lat >= hw + 1.4) continue;
            const rOut = hw + 2.0;
            const yTop = (clH - hw) + Math.sqrt(Math.max(0, rOut * rOut - lat * lat));
            const gh = heights.heightAt(wx, wz);
            if (gh > flH + 0.35 && gh < yTop + 4.2) {
              holeArr[jj * HN + ii] = 255;
              patched = true;
            }
          }
        }
      }
      if (patched) holeTex.needsUpdate = true;
    }

    for (let s = seg.s0 + LAMP_STEP * 0.5; s < seg.s1 - LAMP_STEP * 0.35; s += LAMP_STEP) {
      course.at(s, f);
      const m = tunnelMetrics(f);
      const rLamp = m.r - 0.16;
      const wScale = Math.max(1.0, m.r / 20.0);

      // Two rows of crisp bright white side strips (proportional to tunnel diameter!)
      for (const side of [-1, 1]) {
        const a = side * LAMP_ANGLE;
        across(f, Math.sin(a) * rLamp, m.axisY + Math.cos(a) * rLamp, p);
        up.set(-f.right.x * Math.sin(a), -Math.cos(a), -f.right.z * Math.sin(a)).normalize();
        sideV.crossVectors(up, f.tan).normalize();
        up.crossVectors(f.tan, sideV).normalize();
        mat4.makeBasis(sideV, up, f.tan);
        q.setFromRotationMatrix(mat4);
        lampList.push({ pos: p.clone(), quat: q.clone(), scale: new THREE.Vector3(1.15 * wScale, 0.22 * wScale, 8.8), color: whiteCol });
      }

      // Solid scarlet-red center ceiling bar along crown (matching video f0045/f0053 proportions)
      across(f, 0, m.axisY + rLamp, p);
      up.set(0, -1, 0);
      sideV.crossVectors(up, f.tan).normalize();
      up.crossVectors(f.tan, sideV).normalize();
      mat4.makeBasis(sideV, up, f.tan);
      q.setFromRotationMatrix(mat4);
      lampList.push({ pos: p.clone(), quat: q.clone(), scale: new THREE.Vector3(1.95 * wScale, 0.20 * wScale, 7.8), color: redCol });
    }

    // Soft additive daylight exit glow disc placed just inside the exit mouth
    course.at(seg.s1 - 5.0, f);
    const mExit = tunnelMetrics(f);
    const glowCenter = new THREE.Vector3();
    across(f, 0, mExit.axisY + 1.2, glowCenter);
    const gg = new THREE.PlaneGeometry(mExit.r * 2.15, mExit.r * 1.95);
    const basis = new THREE.Matrix4().makeBasis(f.right, new THREE.Vector3(0, 1, 0), f.tan);
    gg.applyMatrix4(basis);
    gg.translate(glowCenter.x, glowCenter.y, glowCenter.z);
    const cnt = gg.attributes.position.count;
    const cArr = new Float32Array(cnt * 3);
    for (let k = 0; k < cnt; k++) { cArr[k * 3] = glowCenter.x; cArr[k * 3 + 1] = glowCenter.y; cArr[k * 3 + 2] = glowCenter.z; }
    gg.setAttribute('aCenter', new THREE.BufferAttribute(cArr, 3));
    glowGeos.push(gg);
  }

  if (interiorGeos.length) {
    const mesh = new THREE.Mesh(mergeGeos(interiorGeos), makeTunnelInteriorMat(ctx));
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  if (portalGeos.length) {
    const mesh = new THREE.Mesh(mergeGeos(portalGeos), makePortalMat(ctx));
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  if (lampList.length) {
    // Dedicated unlit instanced shader without outdoor blue aerial fog so solid red crown bars stay deep red down the whole tube
    const lampMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { ...ctx.U },
      vertexShader: `
        in vec3 aCol;
        out vec3 vCol;
        out vec3 vW;
        void main() {
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vW = wp.xyz;
          vCol = aCol;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: PRECISION + `
        uniform vec3 uCamPos;
        in vec3 vCol;
        in vec3 vW;
        ` + OUT + ATMO_GLSL + `
        void main() {
          oColor = vec4(vCol, 1.0);
          oData = vec4(heatApply(0.92, vW - uCamPos), length(vW - uCamPos) * 0.001, 0.0, 1.0);
        }
      `,
    });
    const lampGeo = new THREE.BoxGeometry(1, 1, 1);
    const colArr = new Float32Array(lampList.length * 3);
    const inst = new THREE.InstancedMesh(lampGeo, lampMat, lampList.length);
    for (let i = 0; i < lampList.length; i++) {
      const L = lampList[i];
      mat4.compose(L.pos, L.quat, L.scale);
      inst.setMatrixAt(i, mat4);
      colArr[i * 3] = L.color.r; colArr[i * 3 + 1] = L.color.g; colArr[i * 3 + 2] = L.color.b;
    }
    lampGeo.setAttribute('aCol', new THREE.InstancedBufferAttribute(colArr, 3));
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
  }
  if (glowGeos.length) {
    const glowMesh = new THREE.Mesh(mergeGeos(glowGeos), makeExitGlowMat(ctx));
    glowMesh.frustumCulled = false;
    glowMesh.renderOrder = 16;
    group.add(glowMesh);
  }

  return { group, obstacles: [] };
}
