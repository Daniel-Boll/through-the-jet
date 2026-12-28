// Gates (owner: WP4): original chamfered-hex holographic racing gates carried by 3 hovering twin-duct
// carrier drones (2 flank + 1 crown) with swept-fin carbon/amber ground marker pylons.
// States: 0 = later (calm gold), 1 = next (vivid solar amber-orange, 2 km readable),
//         2 = passed (emerald flash + expanding shockwave ring), 3 = missed (crimson double-flicker -> dim).
// createGates(ctx, course, heights) -> { group, obstacles, update(dt) }
import * as THREE from 'three';
import { worldMat } from '../../core/materials.js';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { mergeGeos } from './tunnel.js';

const MAX_GATES = 32;

function coloredGeo(geo, r, g, b) {
  const g2 = geo.index ? geo.toNonIndexed() : geo.clone();
  g2.deleteAttribute('uv');
  const n = g2.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b; }
  g2.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g2;
}

// Compact, distinctive vertical twin-duct carrier drone (budget-conscious ~290 tris per drone!)
function buildDroneGeo() {
  const parts = [];
  const S = 1.32; // bold, unmistakable silhouette flanking the gate
  // Central carbon-slate aerodynamic pod
  parts.push(coloredGeo(new THREE.BoxGeometry(1.4 * S, 2.6 * S, 2.2 * S), 0.08, 0.09, 0.11));
  parts.push(coloredGeo(new THREE.ConeGeometry(0.85 * S, 1.0 * S, 5).translate(0, 1.8 * S, 0), 0.15, 0.16, 0.19));
  parts.push(coloredGeo(new THREE.ConeGeometry(0.85 * S, 1.0 * S, 5).rotateX(Math.PI).translate(0, -1.8 * S, 0), 0.15, 0.16, 0.19));
  // Upper & lower shrouded coaxial rotor ducts (5x10 torus = crisp & light!)
  for (const dy of [-0.95 * S, 0.95 * S]) {
    const ring = new THREE.TorusGeometry(1.7 * S, 0.25 * S, 5, 10);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, dy, 0);
    parts.push(coloredGeo(ring, 0.11, 0.125, 0.145));
    const disc = new THREE.CylinderGeometry(1.45 * S, 1.45 * S, 0.08 * S, 8).translate(0, dy, 0);
    parts.push(coloredGeo(disc, 0.30, 0.33, 0.38));
    parts.push(coloredGeo(new THREE.BoxGeometry(3.3 * S, 0.22 * S, 0.36 * S).translate(0, dy, 0), 0.16, 0.17, 0.20));
  }
  // Solar-amber status core & holographic projector barrel
  parts.push(coloredGeo(new THREE.BoxGeometry(1.55 * S, 0.62 * S, 2.38 * S), 1.65, 0.62, 0.05));
  parts.push(coloredGeo(new THREE.BoxGeometry(0.95 * S, 0.95 * S, 2.65 * S), 2.1, 0.98, 0.20));
  return mergeGeos(parts);
}

// Original swept-fin carbon & solar-amber ground marker pylon (NOT red T markers!)
function buildPylonGeo() {
  const parts = [];
  parts.push(coloredGeo(new THREE.BoxGeometry(2.8, 6.4, 3.0).translate(0, -2.0, 0), 0.16, 0.17, 0.19));
  parts.push(coloredGeo(new THREE.BoxGeometry(1.2, 15.0, 1.6).translate(0, 7.5, 0), 0.075, 0.082, 0.095));
  const brace = new THREE.BoxGeometry(0.75, 11.5, 0.85);
  brace.rotateZ(-0.34);
  brace.translate(2.2, 5.0, 0);
  parts.push(coloredGeo(brace, 0.11, 0.12, 0.14));
  // Bold angled solar-amber & white racing chevron fins
  for (let k = 0; k < 3; k++) {
    const y = 5.8 + k * 3.0;
    const fin = new THREE.BoxGeometry(2.6 - k * 0.22, 1.65, 0.68);
    fin.rotateZ(0.24);
    fin.translate(0.6, y, 0);
    parts.push(coloredGeo(fin, 1.35, 0.48, 0.04));
    const trim = new THREE.BoxGeometry(2.2 - k * 0.2, 0.48, 0.74);
    trim.rotateZ(0.24);
    trim.translate(0.6, y + 0.95, 0);
    parts.push(coloredGeo(trim, 0.92, 0.93, 0.95));
  }
  parts.push(coloredGeo(new THREE.BoxGeometry(0.48, 13.0, 1.82).translate(-0.5, 8.0, 0), 2.4, 1.02, 0.15));
  parts.push(coloredGeo(new THREE.ConeGeometry(1.1, 2.5, 4).translate(0, 16.0, 0), 1.8, 0.70, 0.06));
  return mergeGeos(parts);
}

function buildGateFramesGeo(course) {
  const geos = [];
  const f = course.frame();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();

  for (let gi = 0; gi < Math.min(course.gates.length, MAX_GATES); gi++) {
    const g = course.gates[gi];
    course.at(g.s, f);
    const padX = g.halfW * 1.48;
    const padY = g.halfH * 1.48;
    const center = new THREE.Vector3().copy(f.pos).addScaledVector(f.right, g.lat).setY(g.y);

    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    const P = [], UV = [], META = [], IND = [0, 1, 2, 1, 3, 2];
    for (const [cx, cy] of corners) {
      p.copy(center).addScaledVector(f.right, cx * padX).addScaledVector(up, cy * padY);
      P.push(p.x, p.y, p.z);
      UV.push(cx * 1.48, cy * 1.48);
      META.push(gi, g.halfW, g.halfH, gi === 0 ? 1.0 : 0.0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(META, 4));
    geo.setIndex(IND);
    geos.push(geo);
  }
  return mergeGeos(geos);
}

function makeGateShaderMat(ctx, uGateState) {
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
    side: THREE.DoubleSide,
    uniforms: {
      ...ctx.U,
      uGateState: { value: uGateState },
    },
    vertexShader: `
      in vec4 aMeta; // x=gateIdx, y=halfW, z=halfH, w=isFinish
      out vec2 vUv;
      out vec3 vW;
      out vec4 vMeta;
      void main() {
        vUv = uv;
        vMeta = aMeta;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vW = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: PRECISION + `
      uniform vec3 uCamPos; uniform float uTime;
      uniform vec4 uGateState[${MAX_GATES}]; // x=state (0=later,1=next,2=passed,3=missed), y=timer(s), z=0, w=0
      in vec2 vUv;
      in vec3 vW;
      in vec4 vMeta;
      ` + OUT + COMMON + ATMO_GLSL + `
      float sdChamferGate(vec2 q, vec2 halfSize, float chamf) {
        vec2 p = abs(q);
        vec2 dBox = p - halfSize;
        float box = length(max(dBox, 0.0)) + min(max(dBox.x, dBox.y), 0.0);
        float bevel = (p.x + p.y - (halfSize.x + halfSize.y - chamf)) * 0.70710678;
        return max(box, bevel);
      }

      void main() {
        int gi = int(clamp(vMeta.x + 0.5, 0.0, ${MAX_GATES - 1}.0));
        vec4 st = uGateState[gi];
        float mode = st.x;      // 0=later, 1=next, 2=passed, 3=missed
        float timer = st.y;
        float isFinish = vMeta.w;

        vec2 hs = vMeta.yz;
        vec2 q = vUv * hs;
        float chamf = min(hs.x, hs.y) * 0.42;

        float sd = sdChamferGate(q, hs, chamf);
        float dist = length(vW - uCamPos);

        // Smoothly dissolve the interior translucent amber field right before the camera passes through (< 42 m)
        // so passing through never washes the screen, while keeping it boldly readable at 500 m/s!
        // measured square to the gate, so the wide field near the corners goes at the same moment as the middle
        vec3 gN = normalize(cross(dFdx(vW), dFdy(vW)));
        float nearPlaneFade = smoothstep(18.0, 95.0, abs(dot(vW - uCamPos, gN)));

        // Distance-adaptive frame thickness & glow so gate stays unmistakable from 2.5 km away!
        float distBoost = clamp(dist / 250.0, 1.0, 6.4);
        float pxM = max(length(fwidth(q)), 0.08);
        float rimW = mix(1.05, 1.60, step(0.5, mode)) * (1.0 + (distBoost - 1.0) * 0.68);

        float frameCore = 1.0 - smoothstep(rimW * 0.42, rimW * 0.72 + pxM * 0.7, abs(sd));
        float frameHalo = exp(-abs(sd) / (rimW * 2.1 + pxM));

        // Original inward side chevrons & center guide ticks
        vec2 aq = abs(q);
        float chevDist = abs((hs.x - aq.x) - abs(q.y) * 0.75 - 2.4);
        float chevMask = step(abs(q.y), hs.y * 0.36) * step(hs.x - 8.2, aq.x) * step(sd, 0.5);
        float sideChevron = (1.0 - smoothstep(0.48, 0.98 + pxM * 0.6, chevDist)) * chevMask;

        float tickX = 1.0 - smoothstep(1.2, 2.2 + pxM * 0.5, abs(q.x));
        float tickY = (1.0 - smoothstep(0.0, 4.4, abs(abs(q.y) - hs.y + 1.8))) * step(sd, 0.5);
        float centerTicks = tickX * tickY;

        float finishCheck = 0.0;
        if (isFinish > 0.5 && sd < 0.2 && q.y > hs.y - 4.8 && abs(q.x) < hs.x - chamf * 0.85) {
          vec2 chk = floor(vec2(q.x / 3.4, (hs.y - q.y) / 2.4));
          finishCheck = mod(chk.x + chk.y, 2.0);
        }

        // Translucent interior amber energy field: clearly readable against white snow & sky, brighter toward the chamfered borders!
        float inside = 1.0 - smoothstep(-0.35, 0.35 + pxM * 0.5, sd);
        float edgeProx = exp(sd * 0.085) * inside; // smooth luminous edge gradient (~12 m inward falloff)
        float tightEdge = exp(sd * 0.24) * inside; // bright inner border band
        float scan = 0.88 + 0.12 * sin(q.y * 1.15 - uTime * 3.0);
        float wavePhase = fract((-sd * 0.075) - uTime * 1.1);
        float waveBand = exp(-pow((wavePhase - 0.5) * 6.5, 2.0)) * inside * smoothstep(0.0, 1.0, edgeProx + 0.25);

        // Dark contrast edge backing so solar amber pops cleanly against dazzling sunlit snow
        float darkRim = (1.0 - smoothstep(rimW * 0.6, rimW * 1.5 + pxM, abs(sd))) * (1.0 - frameCore);

        vec3 colCore, colFill;
        float fillAlpha, glowGain;
        float shockRing = 0.0;

        if (mode > 1.5 && mode < 2.5) {
          // PASSED: crisp saturated emerald-mint burst + fast expanding ring shockwave over 0.65 s
          float t = clamp(timer / 0.65, 0.0, 1.0);
          float flash = (1.0 - t) * (1.0 - t);
          float ringR = t * 20.0;
          shockRing = (1.0 - smoothstep(0.8, 2.8 + pxM, abs(sd - ringR))) * (1.0 - t) * 1.65;
          colCore = mix(vec3(0.12, 1.85, 0.78), vec3(0.24, 3.6, 1.45), flash);
          colFill = vec3(0.08, 1.35, 0.58);
          fillAlpha = mix(0.04, 0.20, flash) * nearPlaneFade;
          glowGain = mix(0.62, 1.75, flash);
        } else if (mode > 2.5) {
          // MISSED: sharp crimson double-flicker over 0.55 s then dims to muted red
          float flick = (timer < 0.55) ? (0.5 + 0.5 * sin(timer * 34.0)) : 0.0;
          colCore = mix(vec3(1.15, 0.12, 0.08), vec3(4.4, 0.20, 0.10), flick);
          colFill = vec3(0.95, 0.10, 0.07);
          fillAlpha = mix(0.03, 0.18, flick) * nearPlaneFade;
          glowGain = mix(0.42, 1.55, flick);
        } else if (mode > 0.5) {
          // NEXT: vivid high-vis Solar Amber frame + unmistakable translucent amber field brighter toward edges!
          float pulse = 0.92 + 0.12 * sin(uTime * 5.2);
          colCore = vec3(4.2, 1.52, 0.08) * pulse;
          colFill = mix(vec3(1.45, 0.58, 0.04), vec3(2.45, 1.02, 0.08), edgeProx) * scan;
          fillAlpha = (0.16 + 0.24 * edgeProx + 0.14 * tightEdge + 0.10 * waveBand) * nearPlaneFade;
          glowGain = 1.18 * (1.0 + 0.48 * smoothstep(280.0, 2200.0, dist));
        } else {
          // LATER: calmer translucent gold-amber field so upcoming gates read cleanly against snow
          colCore = vec3(1.95, 0.72, 0.09);
          colFill = mix(vec3(0.95, 0.38, 0.04), vec3(1.55, 0.64, 0.07), edgeProx);
          fillAlpha = (0.09 + 0.16 * edgeProx + 0.08 * tightEdge) * nearPlaneFade;
          glowGain = 0.72 * (1.0 + 0.38 * smoothstep(420.0, 2400.0, dist));
        }

        if (isFinish > 0.5 && mode < 1.5) {
          colCore = mix(colCore, vec3(3.6, 2.9, 0.85), 0.35);
        }

        float frameMask = clamp(frameCore + sideChevron * 0.95 + centerTicks * 0.85 + shockRing, 0.0, 1.6);
        float haloMask = frameHalo * 0.40 * glowGain;

        float planeA = fillAlpha * inside + finishCheck * 0.45 * inside * nearPlaneFade;
        float darkA = darkRim * 0.48 * (mode > 0.5 && mode < 1.5 ? 1.0 : 0.52);
        float totalA = clamp(max(max(planeA, darkA), clamp(frameMask + haloMask * 0.52, 0.0, 1.0)), 0.0, 1.0);
        if (totalA < 0.004) discard;

        vec3 rgb = vec3(0.03, 0.025, 0.02) * darkA;
        rgb = mix(rgb, colFill, clamp(planeA * 1.4, 0.0, 1.0));
        if (finishCheck > 0.5 && nearPlaneFade > 0.1) rgb = mix(rgb, vec3(2.4, 2.35, 2.1), 0.78);
        rgb += colCore * (frameMask * glowGain + haloMask * 0.52);

        vec3 atm = atmoApply(rgb, vW);
        vec3 outC = mix(atm, rgb, 0.50);

        oColor = vec4(outC * totalA, totalA);
        oData = vec4(heatApply(0.75, vW - uCamPos) * totalA, dist * 0.001 * totalA, 0.0, totalA);
      }
    `,
  });
}

export function createGates(ctx, course, heights) {
  const group = new THREE.Group();
  const obstacles = [];
  const gates = course.gates;
  const count = Math.min(gates.length, MAX_GATES);

  const uGateState = Array.from({ length: MAX_GATES }, (_, i) => new THREE.Vector4(i === 1 ? 1 : 0, 10, 0, 0));
  const stateArr = new Uint8Array(MAX_GATES);
  const timerArr = new Float32Array(MAX_GATES);

  if (count > 0) {
    const frameGeo = buildGateFramesGeo(course);
    const frameMat = makeGateShaderMat(ctx, uGateState);
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.frustumCulled = false;
    frameMesh.renderOrder = 20;
    group.add(frameMesh);
  }

  const droneMeta = [];
  const pylonMats = [];
  const f = course.frame(), up = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);

  for (let gi = 0; gi < count; gi++) {
    const g = gates[gi];
    course.at(g.s, f);
    basis.makeBasis(f.right, up, f.tan);
    q.setFromRotationMatrix(basis);

    // Scale carrier drones & ground pylons proportionally to gate dimensions (handles 68x40 m AND 110x65 m gates!)
    const dScale = Math.max(1.0, Math.min(1.65, g.halfW / 34.0));
    const offsets = [
      [-(g.halfW + 3.8 * dScale), 0, 0],
      [+(g.halfW + 3.8 * dScale), 0, 1],
      [0, g.halfH + 3.8 * dScale, 2],
    ];
    for (let k = 0; k < 3; k++) {
      const [ox, oy, role] = offsets[k];
      const dp = new THREE.Vector3().copy(f.pos).addScaledVector(f.right, g.lat + ox).setY(g.y + oy);
      droneMeta.push({ basePos: dp, quat: q.clone(), scale: dScale, gateIdx: gi, phase: gi * 1.9 + k * 2.1, role });
      obstacles.push({ s: g.s, pos: dp.clone(), radius: 2.2 * dScale });
    }

    // Ground-sited swept-fin marker pylons: honor g.posts when specified (real course), else omit in tunnel/lake
    const wantPosts = g.posts !== undefined ? !!g.posts : (f.kind !== 4 && f.kind !== 2);
    if (wantPosts && f.kind !== 4) {
      const canTight = f.kind === 3 && g.halfW >= f.halfW - 2.5;
      if (!canTight) {
        const maxLat = f.kind === 3 ? Math.max(g.halfW + 1.2, f.halfW - 1.5) : g.halfW + 4.8 * dScale;
        for (const side of [-1, 1]) {
          const lat = g.lat + side * maxLat;
          const wx = f.pos.x + f.right.x * lat;
          const wz = f.pos.z + f.right.z * lat;
          const gh = heights ? heights.heightAt(wx, wz) : f.floor;
          const pH = Math.max(1.0, Math.min(2.4, (g.y - gh) / 22.0));
          pos.set(wx, gh, wz);
          const mP = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(side * Math.min(1.5, dScale), pH, Math.min(1.5, dScale)));
          pylonMats.push(mP);
          for (let y = 2.0; y <= 15.0 * pH; y += 3.5) {
            obstacles.push({ s: g.s, pos: new THREE.Vector3(wx, gh + y, wz), radius: 1.5 * Math.min(1.5, dScale) });
          }
        }
      }
    }
  }

  // Standalone course guide markers at `tpost` landmarks (rendered as our OWN swept-fin carbon/amber pylons, NOT red T-posts!)
  if (Array.isArray(course.landmarks)) {
    for (const lm of course.landmarks) {
      if (lm.type !== 'tpost' || !lm.pos) continue;
      const wx = lm.pos.x, wz = lm.pos.z;
      const wy = heights ? Math.max(lm.pos.y, heights.heightAt(wx, wz)) : lm.pos.y;
      const hScale = Math.max(1.0, (lm.size?.[1] || 30) / 16.0);
      const wScale = Math.max(1.0, (lm.size?.[0] || 10) / 8.0);
      const sideSign = lm.lat < 0 ? -1 : 1;
      const hdg = lm.heading || 0;
      q.setFromAxisAngle(up, -hdg);
      pos.set(wx, wy, wz);
      pylonMats.push(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(sideSign * wScale, hScale, wScale)));
    }
  }

  const droneMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.40, metalness: 0.35 }), { heat: 0.68, key: 'rungatedrone' });
  const droneInst = droneMeta.length ? new THREE.InstancedMesh(buildDroneGeo(), droneMat, droneMeta.length) : null;
  if (droneInst) {
    for (let i = 0; i < droneMeta.length; i++) {
      const dm = droneMeta[i];
      sc.set(dm.scale, dm.scale, dm.scale);
      basis.compose(dm.basePos, dm.quat, sc);
      droneInst.setMatrixAt(i, basis);
    }
    droneInst.instanceMatrix.needsUpdate = true;
    droneInst.frustumCulled = false;
    group.add(droneInst);
  }

  const pylonMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.50, metalness: 0.22 }), { heat: 0.52, key: 'rungatepylon' });
  const pylonInst = pylonMats.length ? new THREE.InstancedMesh(buildPylonGeo(), pylonMat, pylonMats.length) : null;
  if (pylonInst) {
    for (let i = 0; i < pylonMats.length; i++) pylonInst.setMatrixAt(i, pylonMats[i]);
    pylonInst.instanceMatrix.needsUpdate = true;
    pylonInst.frustumCulled = false;
    group.add(pylonInst);
  }

  const sPos = course.samples.pos, sTan = course.samples.tan, nSamples = course.n, DS = course.DS;
  let sampleIdx = -1, prevS = 0, hasPrev = false, nextIdx = count > 1 ? 1 : 0, clock = 0;
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _qTilt = new THREE.Quaternion(), _zAxis = new THREE.Vector3(0, 0, 1);
  const _gFrame = course.frame();

  function syncUniforms() {
    for (let i = 0; i < count; i++) uGateState[i].set(stateArr[i], timerArr[i], 0, 0);
  }

  function resetStates(startNext = count > 1 ? 1 : 0) {
    nextIdx = startNext;
    for (let i = 0; i < count; i++) {
      stateArr[i] = i === nextIdx ? 1 : 0;
      timerArr[i] = 10.0;
    }
    hasPrev = false;
    sampleIdx = -1;
    syncUniforms();
  }
  resetStates(count > 1 ? 1 : 0);

  ctx.on('run:start', () => resetStates(count > 1 ? 1 : 0));

  function findPlayerS(p) {
    const d2 = i => { const a = i * 3, dx = p.x - sPos[a], dz = p.z - sPos[a + 2]; return dx * dx + dz * dz; };
    let i = sampleIdx;
    if (i < 0 || d2(i) > 250000) {
      let best = Infinity;
      for (let j = 0; j < nSamples; j += 16) { const d = d2(j); if (d < best) { best = d; i = j; } }
    }
    let d = d2(i);
    for (;;) { const j = (i + 1) % nSamples, e = d2(j); if (e >= d) break; i = j; d = e; }
    for (;;) { const j = (i + nSamples - 1) % nSamples, e = d2(j); if (e >= d) break; i = j; d = e; }
    sampleIdx = i;
    const a = i * 3, dx = p.x - sPos[a], dz = p.z - sPos[a + 2];
    const along = dx * sTan[a] + dz * sTan[a + 2];
    return course.wrap(i * DS + along);
  }

  function update(dt) {
    if (!count) return;
    clock += dt;

    const acPos = ctx.ac?.pos;
    if (acPos) {
      const s = findPlayerS(acPos);
      if (!hasPrev) {
        prevS = s;
        hasPrev = true;
      } else {
        const step = course.delta(prevS, s);
        if (Math.abs(step) > 350) {
          let bestIdx = 0, bestD = Infinity;
          for (let i = 0; i < count; i++) {
            const dAhead = course.wrap(gates[i].s - s);
            if (dAhead > 8 && dAhead < bestD) { bestD = dAhead; bestIdx = i; }
          }
          nextIdx = bestIdx;
          for (let i = 0; i < count; i++) {
            if (stateArr[i] < 2 || i === nextIdx) {
              stateArr[i] = i === nextIdx ? 1 : 0;
              timerArr[i] = 10.0;
            }
          }
        } else if (step > 0) {
          for (let i = 0; i < count; i++) {
            const g = gates[i];
            const dPrev = course.delta(prevS, g.s);
            const dCurr = course.delta(s, g.s);
            if (dPrev >= 0 && dCurr < 0 && dPrev < 400) {
              course.at(g.s, _gFrame);
              const dx = acPos.x - _gFrame.pos.x, dz = acPos.z - _gFrame.pos.z;
              const lat = dx * _gFrame.right.x + dz * _gFrame.right.z;
              const insideW = Math.abs(lat - g.lat) <= g.halfW * 1.15;
              const insideH = Math.abs(acPos.y - g.y) <= g.halfH * 1.18;
              stateArr[i] = (insideW && insideH) ? 2 : 3;
              timerArr[i] = 0;
              nextIdx = (i + 1) % count;
              stateArr[nextIdx] = 1;
            }
          }
        }
        prevS = s;
      }
    }

    for (let i = 0; i < count; i++) {
      timerArr[i] += dt;
      uGateState[i].set(stateArr[i], timerArr[i], 0, 0);
    }

    if (droneInst && dt > 0) {
      for (let i = 0; i < droneMeta.length; i++) {
        const dm = droneMeta[i];
        const st = stateArr[dm.gateIdx];
        const t = timerArr[dm.gateIdx];
        const passKick = (st === 2 && t < 0.7) ? Math.sin(t / 0.7 * Math.PI) * 2.2 : 0;
        const bobY = Math.sin(clock * 2.4 + dm.phase) * 0.55 + passKick;
        const swayX = Math.cos(clock * 1.7 + dm.phase * 1.3) * 0.25;
        const bank = Math.sin(clock * 1.9 + dm.phase) * 0.07;
        _p.set(dm.basePos.x + swayX, dm.basePos.y + bobY, dm.basePos.z);
        _qTilt.setFromAxisAngle(_zAxis, bank);
        _q.copy(dm.quat).multiply(_qTilt);
        sc.set(dm.scale, dm.scale, dm.scale);
        _m.compose(_p, _q, sc);
        droneInst.setMatrixAt(i, _m);
      }
      droneInst.instanceMatrix.needsUpdate = true;
    }
  }

  return { group, obstacles, update };
}
