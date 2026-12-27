// Camera framing helpers.  These functions have no game-state side effects.
// The caller supplies the cockpit display quad, a display-pixel rectangle, and
// the CSS viewport.  Projection uses the same PerspectiveCamera model as main.js.
import * as THREE from 'three';

const D = Math.PI / 180;

function finite(n, fallback = 0) { return Number.isFinite(n) ? n : fallback; }

/** Find the panoramic glass quad and transform its authored vertices by its live matrix. */
export function readDisplayQuad(scene) {
  let found = null;
  scene?.traverse?.(o => {
    if (found || !o.isMesh || !o.geometry) return;
    const p = o.geometry.attributes?.position, uv = o.geometry.attributes?.uv;
    if (!p || !uv || p.count !== 8 || uv.count !== 8) return;
    const local = [];
    for (let i = 0; i < 4; i++) local.push(new THREE.Vector3().fromBufferAttribute(p, i));
    const spanX = Math.abs(local[1].x - local[0].x), spanY = Math.abs(local[3].y - local[0].y);
    if (spanX < .45 || spanX > .6 || spanY < .16 || spanY > .25) return;
    o.updateMatrixWorld(true);
    const matrix = o.matrixWorld.clone();
    const corners = local.map(v => v.clone().applyMatrix4(matrix));
    const checked = local.every((v, i) => corners[i].distanceTo(v.clone().applyMatrix4(matrix)) < 1e-7);
    if (checked) found = { mesh: o, localCorners: local, corners, matrix, pixelWidth: 2560, pixelHeight: 1024 };
  });
  return found;
}

function cameraFor(viewport, state) {
  const c = new THREE.PerspectiveCamera(state.fov, viewport.w / viewport.h, .01, 80);
  c.position.set(state.eye[0], state.eye[1], state.eye[2]);
  c.rotation.set(state.pitch, state.yaw, state.roll || 0, 'YXZ');
  c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  return c;
}

/** Project the four live mesh corners through a candidate cockpit camera. */
export function projectCorners(corners, viewport, state) {
  const c = cameraFor(viewport, state);
  const projected = corners.map(p => {
    const q = p.clone().project(c);
    return [((q.x + 1) * .5) * viewport.w, ((1 - q.y) * .5) * viewport.h];
  });
  const xs = projected.map(p => p[0]), ys = projected.map(p => p[1]);
  return {
    corners: projected,
    box: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) },
  };
}

function targetBox(rect, viewport, safe) {
  const vw = viewport.w, vh = viewport.h, landscape = vw >= 600;
  const sl = finite(safe.left), sr = finite(safe.right), st = finite(safe.top), sb = finite(safe.bottom);
  const aw = Math.max(1, vw - sl - sr), ah = Math.max(1, vh - st - sb);
  if (landscape) {
    // The PCD is 2.5:1.  A 90% width target meets the width requirement and
    // gives 58% height at 16:10 while leaving a clear outside view above it.
    const aspect = rect.w / Math.max(rect.h, 1);
    const w = Math.min(aw * .90, ah * .72 * aspect), h = w / aspect, bottom = vh - sb - ah * .042;
    return { x: sl + (aw - w) * .5, y: bottom - h, w, h };
  }
  // Portrait pages use one 640-unit portal.  Keep it low enough to leave the
  // upper third for the world, while preserving a 92--96% viewport width.
  const w = vw * .94, h = w * rect.h / Math.max(rect.w, 1), bottom = vh - sb - ah * .045;
  return { x: (vw - w) * .5, y: bottom - h, w, h };
}

function rectangleCorners(display, rect) {
  const c = display.corners || display;
  const pw = display.pixelWidth || 2560, ph = display.pixelHeight || 1024;
  const u0 = rect.x / pw, u1 = (rect.x + rect.w) / pw;
  const v0 = 1 - rect.y / ph, v1 = 1 - (rect.y + rect.h) / ph;
  const mix = (u, v) => {
    const bl = c[0].clone().lerp(c[1], u), tl = c[3].clone().lerp(c[2], u);
    return bl.lerp(tl, v);
  };
  return [mix(u0, v0), mix(u1, v0), mix(u1, v1), mix(u0, v1)];
}

function clampState(s, portrait) {
  s.fov = Math.min(110, Math.max(portrait ? 24 : 22, s.fov));
  s.yaw = Math.min(55 * D, Math.max(-55 * D, s.yaw));
  s.pitch = Math.min(65 * D, Math.max(-65 * D, s.pitch));
  s.eye[0] = Math.min(.22, Math.max(-.22, s.eye[0]));
  s.eye[1] = Math.min(.20, Math.max(-.20, s.eye[1]));
  s.eye[2] = Math.min(.08, Math.max(-.20, s.eye[2]));
}

/**
 * Numerically frame the supplied rectangle.  The finite differences use the
 * same projection matrices as the renderer and stop as soon as the box is
 * within a pixel-sized tolerance.  It is deliberately bounded to 18 passes.
 */
export function solveFraming(display, rect, viewport, safe = {}, initial = {}) {
  const vw = Math.max(1, finite(viewport.w, viewport.x)), vh = Math.max(1, finite(viewport.h, viewport.y));
  const v = { w: vw, h: vh }, target = targetBox(rect, v, safe), portrait = vw < 600;
  const frameCorners = rectangleCorners(display, rect);
  const s = {
    eye: [finite(initial.eye?.[0]), finite(initial.eye?.[1]), finite(initial.eye?.[2])],
    yaw: finite(initial.yaw), pitch: finite(initial.pitch), fov: finite(initial.fov, portrait ? 70 : 70), roll: finite(initial.roll),
  };
  const measure = () => projectCorners(frameCorners, v, s);
  const center = b => [b.x + b.w * .5, b.y + b.h * .5];
  for (let i = 0; i < 18; i++) {
    const m = measure(), c = center(m.box), tc = center(target);
    const ex = tc[0] - c[0], ey = tc[1] - c[1];
    if (Math.abs(ex) < 1 && Math.abs(ey) < 1 && Math.abs(m.box.w - target.w) < 2 && Math.abs(m.box.h - target.h) < 2) break;
    const eps = 1e-3;
    const deriv = (key, mutate) => {
      const old = key === 'fov' ? s.fov : key === 'yaw' ? s.yaw : key === 'pitch' ? s.pitch : s.eye[key];
      mutate(old + eps); const q = measure(); mutate(old); return { x: (q.box.x + q.box.w * .5 - c[0]) / eps, y: (q.box.y + q.box.h * .5 - c[1]) / eps, w: (q.box.w - m.box.w) / eps };
    };
    const dyaw = deriv('yaw', n => { s.yaw = n; });
    const dpitch = deriv('pitch', n => { s.pitch = n; });
    const dfov = deriv('fov', n => { s.fov = n; });
    const dx = Math.abs(dyaw.x) > 1 ? ex / dyaw.x : 0, dy = Math.abs(dpitch.y) > 1 ? ey / dpitch.y : 0;
    s.yaw += Math.max(-.10, Math.min(.10, dx)); s.pitch += Math.max(-.10, Math.min(.10, dy));
    if (Math.abs(dfov.w) > 1) s.fov += Math.max(-8, Math.min(8, (target.w - m.box.w) / dfov.w));
    clampState(s, portrait);
  }
  const result = measure();
  return { eye: s.eye.slice(), yaw: s.yaw, pitch: s.pitch, roll: s.roll || 0, fov: s.fov, projectedCorners: result.corners, box: result.box, target };
}

export function metrics(frame, viewport, glareshieldY = null) {
  const b = frame.box, v = viewport;
  return { box: b, widthPct: b.w / v.w, heightPct: b.h / v.h, outsideShare: glareshieldY == null ? null : Math.max(0, glareshieldY - b.y) / v.h };
}

/** CSS matrix3d that maps display pixels (2560 x 1024, origin top left) to where the camera shows them. */
const g4 = new THREE.Matrix4(), ga = new THREE.Vector4();
export function glassTransform(display, camera, w, h) {
  const [bl, , tr, tl] = display.corners; g4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const col = (x, y, z, k) => { ga.set(x, y, z, k).applyMatrix4(g4); return [(ga.x + ga.w) * w / 2, (ga.w - ga.y) * h / 2, 0, ga.w]; };
  const pw = display.pixelWidth, ph = display.pixelHeight, m = [...col((tr.x - tl.x) / pw, (tr.y - tl.y) / pw, (tr.z - tl.z) / pw, 0), ...col((bl.x - tl.x) / ph, (bl.y - tl.y) / ph, (bl.z - tl.z) / ph, 0), 0, 0, 1, 0, ...col(tl.x, tl.y, tl.z, 1)];
  return `matrix3d(${m.map(v => v.toFixed(9)).join(',')})`;
}
