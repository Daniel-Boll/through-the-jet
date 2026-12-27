// Trackside alpine props (owner: WP4): snow poles, roads leading to/from tunnel (or landmark roads),
// avalanche fences, cable-car line (grounded summit station, lattice pylons, catenary cables, moving cabins),
// alpine chalets, and optional course landmark structures (viaduct, radome, rail portal).
// Budget-disciplined (5 draws, < 48k tris), adaptive to any course/heights and honors course.landmarks when present.
// createProps(ctx, course, heights) -> { group, obstacles, update(dt) }
import * as THREE from 'three';
import { worldMat } from '../../core/materials.js';
import { COMMON, OUT, PRECISION } from '../../core/glsl.js';
import { ATMO_GLSL } from '../../world/atmosphere.js';
import { mergeGeos } from './tunnel.js';

function h1(x) { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

function coloredGeo(geo, r, g, b) {
  const g2 = geo.index ? geo.toNonIndexed() : geo.clone();
  g2.deleteAttribute('uv');
  const n = g2.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b; }
  g2.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g2;
}

// 1) Compact crisp snow pole (36 tris per pole)
function buildSnowPoleGeo() {
  const parts = [];
  parts.push(coloredGeo(new THREE.BoxGeometry(0.34, 7.6, 0.34).translate(0, 2.0, 0), 0.09, 0.10, 0.12));
  parts.push(coloredGeo(new THREE.BoxGeometry(0.36, 1.4, 0.36).translate(0, 6.5, 0), 0.90, 0.92, 0.94));
  parts.push(coloredGeo(new THREE.BoxGeometry(0.42, 2.2, 0.42).translate(0, 8.3, 0), 1.10, 0.34, 0.04));
  return mergeGeos(parts);
}

// 2) Crisp avalanche fence unit (120 tris per unit)
function buildAvalancheFenceGeo() {
  const parts = [];
  const W = 14.0;
  for (let i = 0; i < 3; i++) {
    const x = -W * 0.42 + i * (W * 0.42);
    parts.push(coloredGeo(new THREE.BoxGeometry(0.34, 7.6, 0.34).rotateX(-0.14).translate(x, 0.8, 0), 0.15, 0.17, 0.19));
    parts.push(coloredGeo(new THREE.BoxGeometry(0.24, 5.2, 0.24).rotateX(0.58).translate(x, 1.5, -1.65), 0.13, 0.14, 0.16));
  }
  for (let r = 0; r < 4; r++) {
    const y = 1.25 + r * 0.92;
    const shade = r % 2 === 0 ? 0.25 : 0.19;
    parts.push(coloredGeo(new THREE.BoxGeometry(W, 0.44, 0.22).rotateX(-0.14).translate(0, y, -r * 0.13 + 0.18), shade * 1.05, shade * 0.98, shade * 0.92));
  }
  parts.push(coloredGeo(new THREE.BoxGeometry(W * 0.94, 2.1, 1.7).rotateX(0.28).translate(0, 0.65, -0.85), 0.82, 0.85, 0.89));
  return mergeGeos(parts);
}

// 3) Mountain highway / tunnel approach road shader + geometry
function makeApproachRoadMat(ctx) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    uniforms: { ...ctx.U },
    vertexShader: `
      in vec4 aMeta; // x=s (m), y=uCross (0..1), z=endFade (0..1), w=zone (0=snowbank,1=guardrail,2=asphalt)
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
      void main() {
        float s = vMeta.x;
        float u = vMeta.y;
        float fade = vMeta.z;
        float zone = vMeta.w;
        float edgeFade = smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.92, u);
        float alpha = fade * edgeFade;
        if (alpha < 0.01) discard;

        vec3 N = normalize(gl_FrontFacing ? vN : -vN);
        vec3 V = normalize(uCamPos - vW);
        vec3 key = atmoKeyLight(vW) / PI;
        vec3 amb = atmoAmbient(N);
        float ndl = max(dot(N, uKeyDir), 0.0);

        vec3 col;
        float heat = 0.44;
        if (zone > 1.5) {
          float ru = clamp((u - 0.16) / 0.68, 0.0, 1.0);
          float grain = fbm(vec2(s * 0.75, ru * 24.0), 2);
          float wear = exp(-pow((abs(ru - 0.5) - 0.22) * 8.5, 2.0));
          vec3 alb = vec3(0.052, 0.056, 0.064) * (0.86 + 0.30 * grain);
          alb = mix(alb, vec3(0.084, 0.088, 0.098), wear * 0.35);
          float edgeDust = smoothstep(0.36, 0.50, abs(ru - 0.5)) * smoothstep(0.35, 0.72, vnoise(vec2(s * 0.08, ru * 6.0)));
          alb = mix(alb, vec3(0.78, 0.82, 0.87), edgeDust * 0.55);

          float fwU = max(fwidth(ru), 0.002);
          float edgeLine = (1.0 - smoothstep(0.009, 0.016 + fwU, abs(ru - 0.060))) +
                           (1.0 - smoothstep(0.009, 0.016 + fwU, abs(ru - 0.940)));
          float dash = step(0.42, fract(s / 15.0));
          float centerLine = (1.0 - smoothstep(0.008, 0.014 + fwU, abs(ru - 0.5))) * dash;
          alb = mix(alb, vec3(0.86, 0.87, 0.89), clamp(edgeLine + centerLine, 0.0, 1.0) * 0.92);

          vec3 H = normalize(V + uKeyDir);
          float spec = pow(max(dot(N, H), 0.0), 22.0) * 0.16 * ndl;
          col = alb * (key * ndl + amb * 0.95) + key * spec;
          heat = 0.48;
        } else if (zone > 0.5) {
          vec3 alb = vec3(0.46, 0.48, 0.51);
          float refl = step(0.88, fract(s / 18.0));
          alb = mix(alb, vec3(1.1, 0.42, 0.06), refl * 0.65);
          col = alb * (key * ndl + amb * 0.95);
          heat = 0.45;
        } else {
          float sn = vnoise(vW.xz * 0.08);
          vec3 alb = vec3(0.84, 0.86, 0.90) * (0.95 + 0.07 * sn);
          col = alb * (key * ndl + amb * 0.98);
          heat = 0.35;
        }

        vec3 outC = atmoApply(col, vW);
        oColor = vec4(outC * alpha, alpha);
        oData = vec4(heatApply(heat, vW - uCamPos) * alpha, length(vW - uCamPos) * 0.001 * alpha, 0.0, alpha);
      }
    `,
  });
}

function buildApproachRoads(course, heights) {
  const geos = [];
  const f = course.frame(), v = new THREE.Vector3();
  const COUNT = 10;

  function addSampledRoad(samples, halfW, fadeStart, fadeEnd, lockPortalEnd) {
    if (samples.length < 2) return;
    const P = [], M = [], I = [];
    const total = samples.length - 1;
    let sAcc = 0;
    for (let j = 0; j <= total; j++) {
      const [s, latCenter] = samples[j];
      if (j > 0) sAcc += Math.abs(course.delta(samples[j - 1][0], s));
      course.at(s, f);
      const wRoad = Math.min(13.0, Math.max(7.0, halfW));
      const fade = (fadeStart ? Math.min(1, j / 5) : 1) * (fadeEnd ? Math.min(1, (total - j) / 5) : 1);
      const lockPortal = lockPortalEnd === 1 ? Math.min(1, Math.max(0, (j - (total - 6)) / 6))
        : (lockPortalEnd === -1 ? Math.min(1, Math.max(0, (6 - j) / 6)) : 0);

      const pts = [
        [-(wRoad + 8.5), -0.35, 0.0,  0.0],
        [-(wRoad + 2.6),  0.95, 0.10, 0.0],
        [-(wRoad + 0.7),  0.95, 0.14, 1.0],
        [-(wRoad + 0.2),  0.12, 0.16, 1.0],
        [-wRoad,          0.10, 0.16, 2.0],
        [wRoad,           0.10, 0.84, 2.0],
        [wRoad + 0.2,     0.12, 0.84, 1.0],
        [wRoad + 0.7,     0.95, 0.86, 1.0],
        [wRoad + 2.6,     0.95, 0.90, 0.0],
        [wRoad + 8.5,    -0.35, 1.0,  0.0],
      ];

      for (let i = 0; i < COUNT; i++) {
        const [offL, offY, uCross, zone] = pts[i];
        const lat = latCenter + offL;
        const wx = f.pos.x + f.right.x * lat;
        const wz = f.pos.z + f.right.z * lat;
        const gh = heights ? heights.heightAt(wx, wz) : f.floor;
        const baseY = gh * (1 - lockPortal) + f.floor * lockPortal;
        v.set(wx, baseY + offY, wz);
        P.push(v.x, v.y, v.z);
        M.push(sAcc, uCross, fade, zone);
      }
    }
    for (let j = 0; j < total; j++) {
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
    geos.push(g);
  }

  // Honor landmark roads when provided by the designed course!
  const roadLms = Array.isArray(course.landmarks) ? course.landmarks.filter(l => l.type === 'road' && Array.isArray(l.path) && l.path.length >= 2) : [];
  if (roadLms.length) {
    for (const lm of roadLms) {
      const pts = [];
      for (let k = 0; k < lm.path.length - 1; k++) {
        const [s0, l0] = lm.path[k], [s1, l1] = lm.path[k + 1];
        const ds = Math.abs(s1 - s0);
        const steps = Math.max(1, Math.ceil(ds / 18));
        for (let i = 0; i < steps; i++) {
          const t = i / steps;
          pts.push([s0 + (s1 - s0) * t, l0 + (l1 - l0) * t]);
        }
      }
      pts.push(lm.path[lm.path.length - 1]);
      // Check if road terminates at a tunnel portal (lock flush!)
      const lastS = pts[pts.length - 1][0];
      const hitsPortal = course.segments.some(seg => seg.kind === 4 && Math.abs(course.delta(lastS, seg.s0)) < 20);
      addSampledRoad(pts, (lm.size?.[0] || 18) * 0.55, true, !hitsPortal, hitsPortal ? 1 : 0);
    }
  } else {
    // Fallback automatic tunnel approach & exit roads for any procedural course without road landmarks
    for (const seg of course.segments) {
      if (seg.kind !== 4) continue;
      let appLen = 740;
      for (const o of course.segments) {
        if (o === seg || o.kind < 2) continue;
        const gap = course.wrap(seg.s0 - o.s1);
        if (gap < appLen) appLen = Math.max(60, gap - 35);
      }
      const appPts = [];
      for (let s = seg.s0 - appLen; s < seg.s0 + 4; s += 16) appPts.push([s, 0]);
      appPts.push([seg.s0 + 4, 0]);
      addSampledRoad(appPts, 11.2, true, false, 1);

      let exLen = 240, drift = 0;
      for (const o of course.segments) {
        if (o === seg || o.kind < 2) continue;
        const gap = course.wrap(o.s0 - seg.s1);
        if (gap < exLen) { exLen = Math.max(40, gap - 25); if (o.kind === 2) drift = 36; }
      }
      if (exLen >= 45) {
        const exPts = [];
        for (let s = seg.s1 - 4; s < seg.s1 + exLen; s += 16) {
          const t = (s - (seg.s1 - 4)) / (exLen + 4);
          exPts.push([s, drift * t * t]);
        }
        exPts.push([seg.s1 + exLen, drift]);
        addSampledRoad(exPts, 11.2, false, true, -1);
      }
    }
  }

  return geos.length ? mergeGeos(geos) : null;
}

// 4) Architectural alpine structures: lattice pylons, grounded summit station/observatory, chalets, viaduct, radome, rail portal
function buildLatticePylon(basePos, towerH, dirRight, dirFwd) {
  const parts = [];
  const basis = new THREE.Matrix4().makeBasis(dirRight, new THREE.Vector3(0, 1, 0), dirFwd);
  const place = (geo, r, g, b) => {
    geo.applyMatrix4(basis);
    geo.translate(basePos.x, basePos.y, basePos.z);
    parts.push(coloredGeo(geo, r, g, b));
  };
  place(new THREE.BoxGeometry(7.2, 24.0, 7.2).translate(0, -10.2, 0), 0.42, 0.44, 0.46);
  const legW0 = 2.8, legW1 = 1.0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p0 = new THREE.Vector3(sx * legW0, 1.0, sz * legW0);
      const p1 = new THREE.Vector3(sx * legW1, towerH, sz * legW1);
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const diff = p1.clone().sub(p0);
      const leg = new THREE.BoxGeometry(0.48, diff.length(), 0.48);
      leg.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize()));
      leg.translate(mid.x, mid.y, mid.z);
      place(leg, 0.16, 0.18, 0.21);
    }
  }
  const bays = Math.max(4, Math.min(12, Math.round(towerH / 10)));
  for (let b = 0; b < bays; b++) {
    const t0 = b / bays, t1 = (b + 1) / bays;
    const y0 = 1.5 + t0 * (towerH - 2.0), y1 = 1.5 + t1 * (towerH - 2.0);
    const w0 = legW0 + (legW1 - legW0) * t0;
    const isTop = b >= bays - 2;
    const rc = isTop ? (b % 2 === 0 ? 0.78 : 0.88) : 0.20;
    const gc = isTop ? (b % 2 === 0 ? 0.12 : 0.90) : 0.22;
    const bc = isTop ? (b % 2 === 0 ? 0.08 : 0.92) : 0.25;
    place(new THREE.BoxGeometry(w0 * 2.05, 0.36, w0 * 2.05).translate(0, y0, 0), rc, gc, bc);
    const diagLen = Math.hypot(w0 * 1.8, y1 - y0), ang = Math.atan2(w0 * 1.8, y1 - y0);
    place(new THREE.BoxGeometry(0.24, diagLen, 0.24).rotateZ(ang).translate(0, (y0 + y1) * 0.5, w0 * 0.9), rc, gc, bc);
    place(new THREE.BoxGeometry(0.24, diagLen, 0.24).rotateZ(-ang).translate(0, (y0 + y1) * 0.5, -w0 * 0.9), rc, gc, bc);
  }
  place(new THREE.BoxGeometry(13.4, 1.4, 1.6).translate(0, towerH, 0), 0.22, 0.24, 0.28);
  for (const sx of [-1, 1]) place(new THREE.BoxGeometry(1.1, 1.2, 4.8).translate(sx * 5.6, towerH + 0.6, 0), 0.78, 0.14, 0.08);
  return parts;
}

// Panoramic alpine summit station / observatory (circular glazed deck + timber/concrete hall + deep mountain plinth)
function buildMountainStation(basePos, dirRight, dirFwd, scale = 1.0) {
  const parts = [];
  const basis = new THREE.Matrix4().makeBasis(dirRight, new THREE.Vector3(0, 1, 0), dirFwd).scale(new THREE.Vector3(scale, scale, scale));
  const place = (geo, r, g, b) => {
    geo.applyMatrix4(basis);
    geo.translate(basePos.x, basePos.y, basePos.z);
    parts.push(coloredGeo(geo, r, g, b));
  };
  // Heavy concrete mountain plinth extending deep into peak/pinnacle
  place(new THREE.BoxGeometry(24, 28, 28).translate(0, -12, 0), 0.44, 0.46, 0.49);
  place(new THREE.BoxGeometry(26, 2.4, 30).translate(0, 2.2, 0), 0.62, 0.64, 0.67);
  // Cable terminal hall & bullwheel portal
  place(new THREE.BoxGeometry(18, 9.5, 22).translate(0, 8.0, 2.0), 0.22, 0.18, 0.15);
  place(new THREE.BoxGeometry(14.8, 1.5, 8.5).translate(0, 11.4, 14.0), 0.18, 0.20, 0.23);
  // Iconic circular panoramic alpine summit observatory saucer perched above!
  place(new THREE.CylinderGeometry(7.2, 8.5, 7.5, 12).translate(0, 14.5, -2.0), 0.56, 0.58, 0.61);
  place(new THREE.CylinderGeometry(14.5, 13.5, 3.4, 14).translate(0, 19.6, -2.0), 0.10, 0.16, 0.22); // dark panoramic glass
  place(new THREE.CylinderGeometry(14.7, 14.7, 1.3, 14).translate(0, 19.6, -2.0), 1.45, 0.92, 0.30); // warm amber lit ring
  place(new THREE.CylinderGeometry(15.6, 15.6, 1.4, 14).translate(0, 17.4, -2.0), 0.72, 0.74, 0.77); // lower saucer lip
  place(new THREE.CylinderGeometry(11.0, 15.8, 2.8, 14).translate(0, 22.5, -2.0), 0.85, 0.87, 0.91); // snow-covered dome roof
  place(new THREE.BoxGeometry(0.6, 9.0, 0.6).translate(0, 28.0, -2.0), 0.82, 0.14, 0.08); // summit mast
  return parts;
}

function buildAlpineChalet(basePos, yaw, sx, sy, sz) {
  const parts = [];
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const m = new THREE.Matrix4().compose(basePos, q, new THREE.Vector3(sx, sy, sz));
  const place = (geo, r, g, b) => {
    geo.applyMatrix4(m);
    parts.push(coloredGeo(geo, r, g, b));
  };
  place(new THREE.BoxGeometry(1.05, 1.0, 1.05).translate(0, -0.35, 0), 0.30, 0.31, 0.33);
  place(new THREE.BoxGeometry(0.95, 0.65, 0.95).translate(0, 0.42, 0), 0.22, 0.15, 0.10);
  place(new THREE.BoxGeometry(0.97, 0.22, 0.65).translate(0, 0.45, 0), 1.35, 0.82, 0.24);
  place(new THREE.BoxGeometry(0.55, 0.22, 0.97).translate(0, 0.45, 0), 1.35, 0.82, 0.24);
  for (const s of [-1, 1]) {
    place(new THREE.BoxGeometry(0.72, 0.12, 1.12).rotateZ(-s * 0.44).translate(s * 0.29, 0.88, 0), 0.85, 0.87, 0.91);
  }
  return parts;
}

function buildViaduct(basePos, heading, size, archCount = 9) {
  const parts = [];
  const [len, h, w] = size;
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading);
  const m = new THREE.Matrix4().compose(basePos, q, new THREE.Vector3(1, 1, 1));
  const place = (geo, r, g, b) => { geo.applyMatrix4(m); parts.push(coloredGeo(geo, r, g, b)); };
  // Top deck & parapet + dark rail bed
  place(new THREE.BoxGeometry(len, 5.5, w).translate(0, h - 2.75, 0), 0.56, 0.57, 0.59);
  place(new THREE.BoxGeometry(len, 1.2, w * 0.55).translate(0, h + 0.5, 0), 0.12, 0.13, 0.14);
  // Piers & spandrel arches
  const span = len / archCount;
  for (let i = 0; i <= archCount; i++) {
    const x = -len * 0.5 + i * span;
    place(new THREE.BoxGeometry(6.5, h + 18, w * 0.92).translate(x, (h - 18) * 0.5, 0), 0.48, 0.49, 0.51);
  }
  return parts;
}

function buildRadome(basePos, size) {
  const parts = [];
  const [w, h] = size;
  const place = (geo, r, g, b) => { geo.translate(basePos.x, basePos.y, basePos.z); parts.push(coloredGeo(geo, r, g, b)); };
  place(new THREE.CylinderGeometry(w * 0.34, w * 0.46, h * 0.85, 10).translate(0, h * 0.32, 0), 0.72, 0.74, 0.77);
  place(new THREE.SphereGeometry(w * 0.42, 10, 8).translate(0, h * 0.82, 0), 0.86, 0.88, 0.91);
  return parts;
}

function buildRailPortal(basePos, heading, size) {
  const parts = [];
  const [w, h, d] = size;
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading);
  const m = new THREE.Matrix4().compose(basePos, q, new THREE.Vector3(1, 1, 1));
  const place = (geo, r, g, b) => { geo.applyMatrix4(m); parts.push(coloredGeo(geo, r, g, b)); };
  place(new THREE.BoxGeometry(w, h, d).translate(0, h * 0.5 - 2, 0), 0.52, 0.54, 0.56);
  place(new THREE.BoxGeometry(w * 0.52, h * 0.66, d + 0.6).translate(0, h * 0.34, 0), 0.04, 0.045, 0.05);
  return parts;
}

function buildCableTube(points, radius) {
  const segs = points.length - 1, RING = 4;
  const P = [], I = [];
  const dir = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), tmp = new THREE.Vector3(), refUp = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= segs; i++) {
    const p = points[i];
    if (i < segs) dir.subVectors(points[i + 1], p).normalize(); else dir.subVectors(p, points[i - 1]).normalize();
    side.crossVectors(dir, refUp).normalize();
    up.crossVectors(side, dir).normalize();
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2;
      tmp.copy(p).addScaledVector(side, Math.cos(a) * radius).addScaledVector(up, Math.sin(a) * radius);
      P.push(tmp.x, tmp.y, tmp.z);
    }
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < RING; k++) {
    const kn = (k + 1) % RING, a = i * RING + k, b = i * RING + kn, c = (i + 1) * RING + k, d = (i + 1) * RING + kn;
    I.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return coloredGeo(g, 0.08, 0.09, 0.11);
}

function buildGondolaGeo() {
  const parts = [];
  parts.push(coloredGeo(new THREE.BoxGeometry(0.6, 0.6, 2.2), 0.14, 0.15, 0.17));
  parts.push(coloredGeo(new THREE.BoxGeometry(0.32, 4.4, 0.36).translate(0, -2.2, 0), 0.18, 0.20, 0.22));
  parts.push(coloredGeo(new THREE.BoxGeometry(3.2, 1.8, 4.4).translate(0, -6.2, 0), 0.82, 0.11, 0.08));
  parts.push(coloredGeo(new THREE.BoxGeometry(3.15, 1.5, 4.35).translate(0, -4.65, 0), 0.10, 0.16, 0.24));
  parts.push(coloredGeo(new THREE.BoxGeometry(3.35, 0.45, 4.55).translate(0, -3.72, 0), 0.88, 0.90, 0.93));
  return mergeGeos(parts);
}

export function createProps(ctx, course, heights) {
  const group = new THREE.Group();
  const f = course.frame();
  const mat4 = new THREE.Matrix4(), pos = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0), nrm = new THREE.Vector3();
  const lms = Array.isArray(course.landmarks) ? course.landmarks : [];

  // ---- 1) SNOW POLES along open, forest, and lake edges (1 InstancedMesh draw) ----
  const poleList = [];
  for (let s = 35; s < course.length - 20; s += 84) {
    course.at(s, f);
    if (f.kind >= 3) continue;
    const offset = f.kind === 2 ? f.halfW + 20 : f.halfW + 6.5;
    for (const side of [-1, 1]) {
      const wx = f.pos.x + f.right.x * side * offset;
      const wz = f.pos.z + f.right.z * side * offset;
      const wy = heights ? heights.heightAt(wx, wz) : f.floor;
      poleList.push([wx, wy, wz, s * 0.13 + side]);
    }
  }
  if (poleList.length) {
    const poleMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), { heat: 0.44, key: 'runsnowpole' });
    const poleInst = new THREE.InstancedMesh(buildSnowPoleGeo(), poleMat, poleList.length);
    const tiltQ = new THREE.Quaternion(), eul = new THREE.Euler();
    for (let i = 0; i < poleList.length; i++) {
      const [wx, wy, wz, seed] = poleList[i];
      eul.set((h1(seed * 3.1) - 0.5) * 0.08, h1(seed * 7.7) * Math.PI * 2, (h1(seed * 5.3) - 0.5) * 0.08);
      tiltQ.setFromEuler(eul);
      mat4.compose(pos.set(wx, wy, wz), tiltQ, sc.set(1, 0.85 + h1(seed * 11.1) * 0.35, 1));
      poleInst.setMatrixAt(i, mat4);
    }
    poleInst.instanceMatrix.needsUpdate = true;
    poleInst.frustumCulled = false;
    group.add(poleInst);
  }

  // ---- 2) ROADS (landmark roads or automatic tunnel approach/exit roads, 1 merged draw) ----
  const roadGeo = buildApproachRoads(course, heights);
  if (roadGeo) {
    const roadMesh = new THREE.Mesh(roadGeo, makeApproachRoadMat(ctx));
    roadMesh.frustumCulled = false;
    roadMesh.renderOrder = 11;
    group.add(roadMesh);
  }

  // ---- 3) AVALANCHE FENCES (landmark snowfence rows + flanking open/forest slopes, 1 InstancedMesh draw) ----
  const fenceMats = [];
  const addFence = (wx, wz, fRight, side, scale = 1.22) => {
    const wy = heights ? heights.heightAt(wx, wz) : f.floor;
    if (heights?.normalAt) heights.normalAt(wx, wz, nrm); else nrm.set(0, 1, 0);
    const zDir = new THREE.Vector3().copy(fRight).multiplyScalar(-side);
    const xDir = new THREE.Vector3().crossVectors(up, zDir).normalize();
    const yDir = new THREE.Vector3().copy(up).lerp(nrm, 0.35).normalize();
    zDir.crossVectors(xDir, yDir).normalize();
    const mF = new THREE.Matrix4().makeBasis(xDir, yDir, zDir).scale(new THREE.Vector3(scale, scale, scale));
    mF.setPosition(wx, wy, wz);
    fenceMats.push(mF);
  };

  for (const lm of lms) {
    if (lm.type !== 'snowfence') continue;
    const sA = lm.s0 ?? lm.s, sB = lm.s1 ?? (lm.s + 400);
    const side = (lm.lat ?? 1) >= 0 ? 1 : -1;
    for (let row = 0; row < 2; row++) {
      for (let s = sA; s <= sB; s += 34) {
        course.at(s, f);
        const lat = (lm.lat ?? side * (f.halfW + 30)) + side * row * 24;
        addFence(f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat, f.right, side, 1.32);
      }
    }
  }
  for (const seg of course.segments) {
    if ((seg.kind !== 0 && seg.kind !== 1) || seg.s1 - seg.s0 < 850) continue;
    for (let s = seg.s0 + 380; s < seg.s1 - 300; s += 820) {
      course.at(s, f);
      const side = h1(s * 0.017) > 0.45 ? 1 : -1;
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          course.at(s + (col - 1) * 20 + row * 9, f);
          const lat = side * (f.halfW + 26 + row * 22);
          addFence(f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat, f.right, side, 1.22);
        }
      }
    }
  }
  if (fenceMats.length) {
    const fenceMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.25 }), { heat: 0.42, key: 'runavafence' });
    const fenceInst = new THREE.InstancedMesh(buildAvalancheFenceGeo(), fenceMat, fenceMats.length);
    for (let i = 0; i < fenceMats.length; i++) fenceInst.setMatrixAt(i, fenceMats[i]);
    fenceInst.instanceMatrix.needsUpdate = true;
    fenceInst.frustumCulled = false;
    group.add(fenceInst);
  }

  // ---- 4) CABLE-CAR LINE, SUMMIT STATION, CHALETS & LANDMARK STRUCTURES (1 static draw + 1 moving gondola draw) ----
  const staticParts = [];
  let cableSpan = null;

  const cableLm = lms.find(l => l.type === 'cablecar' && l.pos && l.to);
  const stationLm = lms.find(l => l.type === 'station' && l.pos);

  if (cableLm) {
    // Use the exact designed cablecar anchor from course.landmarks!
    const pStart = cableLm.pos.clone();
    const pEnd = cableLm.to.clone();
    const dirLine = pEnd.clone().sub(pStart).setY(0).normalize();
    const dirSide = new THREE.Vector3().crossVectors(up, dirLine).normalize();
    const nTowers = Math.max(2, cableLm.towers || 3);
    const towerTops = [pStart.clone().add(new THREE.Vector3(0, 14, 0))];

    // Lower anchor pylon at pStart
    const gh0 = heights ? Math.max(pStart.y - 10, heights.heightAt(pStart.x, pStart.z)) : pStart.y;
    staticParts.push(...buildLatticePylon(new THREE.Vector3(pStart.x, Math.min(pStart.y, gh0), pStart.z), Math.max(18, pStart.y + 14 - Math.min(pStart.y, gh0)), dirSide, dirLine));

    for (let k = 1; k <= nTowers; k++) {
      const t = k / (nTowers + 1);
      const pMid = new THREE.Vector3().lerpVectors(pStart, pEnd, t);
      const gh = heights ? heights.heightAt(pMid.x, pMid.z) : pMid.y - 40;
      const topY = Math.max(pMid.y + 16, gh + 36);
      const baseY = Math.min(gh, topY - 24);
      staticParts.push(...buildLatticePylon(new THREE.Vector3(pMid.x, baseY, pMid.z), topY - baseY, dirSide, dirLine));
      towerTops.push(new THREE.Vector3(pMid.x, topY + 0.6, pMid.z));
    }
    towerTops.push(pEnd.clone());

    const spans = [];
    for (let k = 0; k < towerTops.length - 1; k++) {
      const p0 = towerTops[k], p1 = towerTops[k + 1], len = p0.distanceTo(p1);
      const sag = Math.min(22, len * 0.036);
      spans.push({ p0, p1, sag });
      for (const side of [-1, 1]) {
        const pts = [];
        for (let i = 0; i <= 12; i++) {
          const t = i / 12, pt = new THREE.Vector3().lerpVectors(p0, p1, t);
          pt.y -= 4 * t * (1 - t) * sag;
          pt.addScaledVector(dirSide, side * 5.6);
          pts.push(pt);
        }
        staticParts.push(buildCableTube(pts, 0.28));
      }
    }
    cableSpan = { spans, dirSide, dirLine };
  }

  if (stationLm) {
    const wx = stationLm.pos.x, wz = stationLm.pos.z;
    const gh = heights ? heights.heightAt(wx, wz) : stationLm.pos.y;
    const wy = Math.max(stationLm.pos.y, gh);
    const hdg = stationLm.heading || 0;
    const stFwd = new THREE.Vector3(Math.sin(hdg), 0, -Math.cos(hdg)).normalize();
    const stRight = new THREE.Vector3().crossVectors(up, stFwd).normalize();
    const stScale = Math.max(1.0, (stationLm.size?.[0] || 40) / 30.0);
    staticParts.push(...buildMountainStation(new THREE.Vector3(wx, wy, wz), stRight, stFwd, stScale));
    // If terrain height is lower than the pinnacle base (e.g., stub terrain), extend a clean rock-concrete support pier down to ground!
    if (wy - gh > 18) {
      const pierH = (wy - gh) + 14;
      const pier = new THREE.CylinderGeometry(18 * stScale * 0.7, 26 * stScale * 0.8, pierH, 8);
      pier.translate(wx, wy - pierH * 0.5 - 2, wz);
      staticParts.push(coloredGeo(pier, 0.24, 0.24, 0.26));
    }
  } else if (!cableLm) {
    // Fallback automatic cable-car + grounded summit station for any course without landmarks
    let bestSeg = null, bestLen = 0;
    for (const seg of course.segments) {
      if (seg.kind !== 0 && seg.kind !== 1) continue;
      if (seg.s1 - seg.s0 > bestLen) { bestLen = seg.s1 - seg.s0; bestSeg = seg; }
    }
    if (bestSeg && bestLen > 400) {
      course.at((bestSeg.s0 + bestSeg.s1) * 0.5, f);
      const dirLine = new THREE.Vector3().addScaledVector(f.right, 1.0).addScaledVector(f.tan, 0.38).normalize();
      const dirSide = new THREE.Vector3().crossVectors(up, dirLine).normalize();
      const spanHalf = Math.max(320, f.halfW + 205);
      const stationsT = [-1.0, -0.45, 0.45, 1.0];
      const towerTops = [];
      const minClearY = f.floor + 110;

      for (let k = 0; k < stationsT.length; k++) {
        const dist = stationsT[k] * spanHalf;
        const wx = f.pos.x + dirLine.x * dist, wz = f.pos.z + dirLine.z * dist;
        const gh = heights ? heights.heightAt(wx, wz) : f.floor;
        if (k === stationsT.length - 1) {
          const stFwd = dirLine.clone().negate(), stRight = new THREE.Vector3().crossVectors(up, stFwd).normalize();
          staticParts.push(...buildMountainStation(new THREE.Vector3(wx, gh, wz), stRight, stFwd, 1.0));
          towerTops.push(new THREE.Vector3(wx, gh + 11.4, wz));
        } else if (k === 0) {
          const towerH = Math.max(26, Math.min(54, minClearY - gh - 45));
          staticParts.push(...buildLatticePylon(new THREE.Vector3(wx, gh, wz), towerH, dirSide, dirLine));
          towerTops.push(new THREE.Vector3(wx, gh + towerH + 0.6, wz));
        } else {
          const towerH = Math.max(32, Math.max(gh + 42, minClearY) - gh);
          staticParts.push(...buildLatticePylon(new THREE.Vector3(wx, gh, wz), towerH, dirSide, dirLine));
          towerTops.push(new THREE.Vector3(wx, gh + towerH + 0.6, wz));
        }
      }
      const spans = [];
      for (let k = 0; k < towerTops.length - 1; k++) {
        const p0 = towerTops[k], p1 = towerTops[k + 1], len = p0.distanceTo(p1);
        const sag = k === 1 ? Math.min(16, len * 0.040) : Math.min(9, len * 0.028);
        spans.push({ p0, p1, sag });
        for (const side of [-1, 1]) {
          const pts = [];
          for (let i = 0; i <= 12; i++) {
            const t = i / 12, pt = new THREE.Vector3().lerpVectors(p0, p1, t);
            pt.y -= 4 * t * (1 - t) * sag;
            pt.addScaledVector(dirSide, side * 5.6);
            pts.push(pt);
          }
          staticParts.push(buildCableTube(pts, 0.24));
        }
      }
      cableSpan = { spans, dirSide, dirLine };
    }
  }

  // Alpine Chalets: honor landmark chalets (e.g., 18 finish-village chalets), else place 6 along open/forest clearings
  const chaletLms = lms.filter(l => l.type === 'chalet' && l.pos);
  if (chaletLms.length) {
    for (const lm of chaletLms) {
      const wx = lm.pos.x, wz = lm.pos.z;
      const wy = heights ? Math.max(lm.pos.y, heights.heightAt(wx, wz)) : lm.pos.y;
      const [sx, sy, sz] = lm.size || [13, 10, 19];
      staticParts.push(...buildAlpineChalet(new THREE.Vector3(wx, wy, wz), -(lm.heading || 0), sx, sy, sz));
    }
  } else {
    let chaletPlaced = 0;
    for (const seg of course.segments) {
      if ((seg.kind !== 0 && seg.kind !== 1) || chaletPlaced >= 6) continue;
      const mid = (seg.s0 + seg.s1) * 0.5;
      for (let c = 0; c < 2 && chaletPlaced < 6; c++) {
        const s = mid + (c === 0 ? -180 : 210);
        if (s < seg.s0 + 120 || s > seg.s1 - 120) continue;
        course.at(s, f);
        const side = (chaletPlaced % 2 === 0) ? 1 : -1;
        const lat = side * (f.halfW + 68 + h1(chaletPlaced * 7.3) * 42);
        const wx = f.pos.x + f.right.x * lat, wz = f.pos.z + f.right.z * lat;
        const wy = heights ? heights.heightAt(wx, wz) : f.floor;
        const yaw = Math.atan2(f.tan.x, f.tan.z) + (h1(chaletPlaced * 13.1) - 0.5) * 0.7;
        const k = 0.95 + h1(chaletPlaced * 5.7) * 0.35;
        staticParts.push(...buildAlpineChalet(new THREE.Vector3(wx, wy, wz), yaw, 10 * k, 8.5 * k, 13 * k));
        chaletPlaced++;
      }
    }
  }

  // Optional designed landmark architecture (viaduct, radome, rail portal — merged into the SAME single static draw!)
  for (const lm of lms) {
    if (!lm.pos) continue;
    const wy = heights ? Math.max(lm.pos.y, heights.heightAt(lm.pos.x, lm.pos.z)) : lm.pos.y;
    if (lm.type === 'viaduct') staticParts.push(...buildViaduct(new THREE.Vector3(lm.pos.x, wy, lm.pos.z), lm.heading || 0, lm.size || [420, 62, 14], lm.arches || 9));
    else if (lm.type === 'radome') staticParts.push(...buildRadome(new THREE.Vector3(lm.pos.x, wy, lm.pos.z), lm.size || [34, 80, 34]));
    else if (lm.type === 'railportal') staticParts.push(...buildRailPortal(new THREE.Vector3(lm.pos.x, wy, lm.pos.z), lm.heading || 0, lm.size || [24, 16, 12]));
  }

  if (staticParts.length) {
    const structMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.22 }), { heat: 0.48, key: 'runstructs' });
    const structMesh = new THREE.Mesh(mergeGeos(staticParts), structMat);
    structMesh.frustumCulled = false;
    group.add(structMesh);
  }

  // ---- 5) MOVING GONDOLA CABINS (1 InstancedMesh draw, animated in update(dt)) ----
  let gondolaInst = null;
  const GONDOLA_COUNT = 6;
  const _gPos = new THREE.Vector3(), _gQ = new THREE.Quaternion(), _gSway = new THREE.Quaternion();
  const _gBasis = new THREE.Matrix4(), _gSc = new THREE.Vector3(1, 1, 1);
  let gClock = 0;

  if (cableSpan) {
    const gMat = worldMat(ctx, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.28 }), { heat: 0.56, key: 'rungondola' });
    gondolaInst = new THREE.InstancedMesh(buildGondolaGeo(), gMat, GONDOLA_COUNT);
    gondolaInst.frustumCulled = false;
    group.add(gondolaInst);
  }

  function evalCable(u, side, out) {
    const spans = cableSpan.spans, total = spans.length;
    const scaled = Math.max(0, Math.min(total - 1e-4, u * total));
    const idx = Math.floor(scaled), t = scaled - idx, sp = spans[idx];
    out.lerpVectors(sp.p0, sp.p1, t);
    out.y -= 4 * t * (1 - t) * sp.sag;
    out.addScaledVector(cableSpan.dirSide, side * 5.6);
  }

  function updateGondolas(dt) {
    if (!gondolaInst || !cableSpan) return;
    gClock += dt;
    _gBasis.makeBasis(cableSpan.dirSide, up, cableSpan.dirLine);
    _gQ.setFromRotationMatrix(_gBasis);
    for (let i = 0; i < GONDOLA_COUNT; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const baseU = ((i / GONDOLA_COUNT) + gClock * 0.012 * side) % 1;
      const u = baseU < 0 ? baseU + 1 : baseU;
      evalCable(0.06 + u * 0.88, side, _gPos);
      _gSway.setFromAxisAngle(cableSpan.dirLine, Math.sin(gClock * 1.4 + i * 2.3) * 0.055);
      _gSway.multiply(_gQ);
      mat4.compose(_gPos, _gSway, _gSc);
      gondolaInst.setMatrixAt(i, mat4);
    }
    gondolaInst.instanceMatrix.needsUpdate = true;
  }
  updateGondolas(0);

  return { group, obstacles: [], update: updateGondolas };
}
