// Owner: clouds. Contract: create(ctx)->{update(dt), render(worldRT), resize(w,h), color, heat, bake():Promise, densityAt(pos)}
//  color: Texture, rgb premultiplied in-scatter (aerial perspective included), a = opacity, full-screen uv, full resolution.
//  heat : Texture, r = premultiplied cloud heat, a = opacity.   densityAt(Vector3 world m) -> 0..1 (CPU, for buffet / whiteout).
//  Pipeline: trace at ctx.q.cloudScale -> temporal resolve -> depth-aware upsample. Shadow map: see clouds-shadow.js.
import * as THREE from 'three';
import { fsMaterial, runPass, makeRT } from '../core/fsq.js';
import { bakeShape, bakeDetail, bakeWeather, bakeCirrus, blueNoise, readbacks, skipJob, SKIP_N, WEATHER_KM } from './clouds-bake.js';
import { TRACE, RESOLVE, UPSAMPLE, SHADOW, SHADOW_BLUR, FIELD_CONST as K, SHAPE_KM, NEAR_KM } from './clouds-glsl.js';
import { ensureCloudShadowUniforms, CLOUD_BASE, CLOUD_TOP } from './clouds-shadow.js';
export { CLOUD_SHADOW_GLSL } from './clouds-shadow.js';

const SHADOW_N = 1024, SHADOW_KM = 72, FIELD_W = .25, MAX_KM = 170;
const sat = x => x < 0 ? 0 : x > 1 ? 1 : x;

export function create(ctx) {
  ensureCloudShadowUniforms(ctx); ctx.on('viewcut', () => { reset = true; });
  const U = ctx.U, r = ctx.renderer, V2 = () => ({ value: new THREE.Vector2() }), V3 = () => ({ value: new THREE.Vector3() }), N = v => ({ value: v });
  const skipData = new Uint8Array(SKIP_N * SKIP_N * 4), skipTex = new THREE.DataTexture(skipData, SKIP_N, SKIP_N); skipTex.wrapS = skipTex.wrapT = THREE.RepeatWrapping; skipTex.minFilter = skipTex.magFilter = THREE.LinearFilter; skipTex.needsUpdate = true;
  const field = { tWeather: N(null), tSkip: N(skipTex), tShape: N(null), tDetail: N(null), uCov: V2(), uEvo: N(0) };
  const low = V2(), near = N(NEAR_KM), delta = V3(), cam = V3();
  const mTrace = fsMaterial(TRACE, { ...U, ...field, tDepth: N(null), tBlue: N(null), tCirrus: N(null), uCam: cam, uLow: low, uFrame: N(0), uMaxT: N(MAX_KM), uCirrus: N(.5), uNear: near, uSteps: N(72) });
  const mRes = fsMaterial(RESOLVE, { tC: N(null), tD: N(null), tHC: N(null), tHD: N(null), uInvViewProj: U.uInvViewProj, uPrevViewProj: U.uPrevViewProj, uCamDelta: delta, uLow: low, uReset: N(1), uMove: N(0), uPre: N(1) });
  const mUp = fsMaterial(UPSAMPLE, { tC: N(null), tD: N(null), tDepth: N(null), tDetail: field.tDetail, uInvViewProj: U.uInvViewProj, uVelDir: V3(), uLow: low, uRes: U.uRes, uNear: near, uProbe: N(0), uTravel: N(0), uWisp: N(0) });
  const mShadow = fsMaterial(SHADOW, { ...field, uKeyDir: U.uKeyDir, uMap: N(new THREE.Vector4()) });
  const rtShadow0 = new THREE.WebGLRenderTarget(SHADOW_N, SHADOW_N, { depthBuffer: false, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), mBlur = fsMaterial(SHADOW_BLUR, { tS: N(rtShadow0.texture) });
  const rtShadow = new THREE.WebGLRenderTarget(SHADOW_N, SHADOW_N, { depthBuffer: false, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true }); rtShadow.texture.anisotropy = 4;
  let rtT, rtH = [null, null], rtOut, hi = 0, reset = true, ready = false, cpu = null, quant = null, cover = -1, thr = 1, skipCover = -1, skipStep = 5, probe = 0, lastView = '';
  const wind = new THREE.Vector3(), sKey = new THREE.Vector3(0, -2, 0), sMap = new THREE.Vector4(1e9, 1e9), v = new THREE.Vector3();
  let sCover = -1;

  // cover (sky fraction) -> threshold on the weather strength, from its measured distribution, so 0.45 really is about 45 %
  function applyCover() {
    const c = sat(ctx.env.cloudCover); if (c === cover || !quant) return; cover = c;
    const q = (1 - c) * 255, i = Math.min(254, q | 0); thr = c < .004 ? 2 : quant[i] + (quant[i + 1] - quant[i]) * (q - i) - Math.max(0, c - .7) * .9; field.uCov.value.set(thr, 1 / FIELD_W);
    mTrace.uniforms.uCirrus.value = .2 + .55 * Math.min(1, c * 1.1);
  }

  const api = {
    color: null, heat: null, shadowMap: rtShadow.texture,
    async bake() {
      const tick = () => new Promise(q => setTimeout(q, 0)), t0 = performance.now();
      const shape = await bakeShape(ctx), detail = await bakeDetail(ctx), weather = bakeWeather(ctx); await tick(); const cir = bakeCirrus(ctx); await tick();
      field.tShape.value = shape.texture; field.tDetail.value = detail.texture; field.tWeather.value = weather.texture; mTrace.uniforms.tCirrus.value = cir.texture;
      mTrace.uniforms.tBlue.value = await blueNoise(); cpu = await readbacks(ctx, weather, shape); await tick();
      const h = new Uint32Array(256), n = cpu.W * cpu.W; for (let i = 0; i < n; i++) h[cpu.w[i * 4]]++;
      quant = new Float32Array(256); let a = 0, b = 0; for (let i = 0; i < 256; i++) { while (b < 255 && a + h[b] < n * i / 255) a += h[b++]; quant[i] = (b + (h[b] ? sat((n * i / 255 - a) / h[b]) : 0)) / 255; }
      applyCover(); for (skipStep = 0; skipStep < 5; skipStep++) skipJob(cpu, skipStep, thr, FIELD_W, K, skipData); skipTex.needsUpdate = true; skipCover = cover; ready = true; api.bakeMs = performance.now() - t0;
    },
    resize(W, H) {
      const w = Math.max(2, Math.ceil(W * ctx.q.cloudScale)), h = Math.max(2, Math.ceil(H * ctx.q.cloudScale)), o = { count: 2 };
      rtT?.dispose(); rtH[0]?.dispose(); rtH[1]?.dispose(); rtOut?.dispose();
      rtT = makeRT(w, h, { ...o, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); rtH[0] = makeRT(w, h, o); rtH[1] = makeRT(w, h, o); rtOut = makeRT(W, H, o);
      low.value.set(w, h); mTrace.uniforms.uSteps.value = ctx.q.cloudSteps; api.color = rtOut.textures[0]; api.heat = rtOut.textures[1]; reset = true;
    },
    update(dt) {
      if (!ready) return;
      wind.addScaledVector(ctx.env.wind, dt); field.uEvo.value = (field.uEvo.value + dt * .0012) % .96;
      applyCover(); if (cover !== skipCover) { skipCover = cover; skipStep = -6; skipData.fill(0); skipTex.needsUpdate = true; } // no skipping until the field for the new cover is ready
      if (skipStep < 5) { if (skipStep >= 0) { skipJob(cpu, skipStep, thr, FIELD_W, K, skipData); if (skipStep === 4) skipTex.needsUpdate = true; } skipStep++; }
      const P = WEATHER_KM * 1000, w = v.copy(U.uCamPos.value).sub(wind); cam.value.set((((w.x % P) + P) % P) / 1000, w.y / 1000, (((w.z % P) + P) % P) / 1000);
      delta.value.copy(U.uCamPos.value).sub(U.uPrevCamPos.value); const mv = delta.value.length(); delta.value.addScaledVector(ctx.env.wind, -dt); // the air mass moves too
      if (mv > 120 || ctx.view !== lastView) reset = true; lastView = ctx.view; mRes.uniforms.uMove.value = mv; const kc = U.uKeyColor.value; mRes.uniforms.uPre.value = 1 / Math.max(.004, (kc.r + kc.g + kc.b) * .11);
      const target = api.densityAt(U.uCamPos.value); probe += (target - probe) * Math.min(1, dt * 9); mUp.uniforms.uProbe.value = probe;
      const u = mUp.uniforms, sp = ctx.ac.vel.length(); u.uVelDir.value.copy(ctx.ac.vel).multiplyScalar(1 / Math.max(sp, 1)); u.uTravel.value = (u.uTravel.value + sp * dt) % 1000; u.uWisp.value = probe * sat(sp / 120) * (ctx.settings.motion > 0 ? 1 : .4);
      mTrace.uniforms.uFrame.value = ctx.frame % 1024;
      renderShadow();
    },
    render(worldRT) {
      if (!ready || !rtT) return;
      const t = mTrace.uniforms, h0 = rtH[hi], h1 = rtH[hi ^= 1]; t.tDepth.value = mUp.uniforms.tDepth.value = worldRT.textures[1];
      runPass(r, mTrace, rtT);
      const q = mRes.uniforms; q.tC.value = rtT.textures[0]; q.tD.value = rtT.textures[1]; q.tHC.value = h0.textures[0]; q.tHD.value = h0.textures[1]; q.uReset.value = reset ? 1 : 0; runPass(r, mRes, h1); reset = false;
      const u = mUp.uniforms; u.tC.value = h1.textures[0]; u.tD.value = h1.textures[1]; runPass(r, mUp, rtOut);
    },
    densityAt(p) {
      if (!cpu || p.y < CLOUD_BASE || p.y > CLOUD_TOP) return 0;
      const { w, W, s, S } = cpu, x = (p.x - wind.x) / 1000, y = p.y / 1000, z = (p.z - wind.z) / 1000;
      const fx = x / WEATHER_KM * W - .5, fz = z / WEATHER_KM * W - .5, ix = Math.floor(fx), iz = Math.floor(fz), ax = fx - ix, az = fz - iz, M = W - 1;
      const a = ((iz & M) * W + (ix & M)) * 4, b = ((iz & M) * W + (ix + 1 & M)) * 4, c = ((iz + 1 & M) * W + (ix & M)) * 4, d = ((iz + 1 & M) * W + (ix + 1 & M)) * 4;
      const k0 = (1 - ax) * (1 - az) / 255, k1 = ax * (1 - az) / 255, k2 = (1 - ax) * az / 255, k3 = ax * az / 255;
      const R = w[a] * k0 + w[b] * k1 + w[c] * k2 + w[d] * k3, G = w[a + 1] * k0 + w[b + 1] * k1 + w[c + 1] * k2 + w[d + 1] * k3, B = w[a + 2] * k0 + w[b + 2] * k1 + w[c + 2] * k2 + w[d + 2] * k3;
      const hn = (y - K.base - (B - .5) * K.baseVar) / (K.h0 + (K.h1 - K.h0) * G); if (hn <= 0) return 0;
      const m = Math.min((R - thr) / FIELD_W, 1.15) - Math.pow(hn, K.pow); if (m < -.3) return 0;
      const gx = x / SHAPE_KM * S - .5, gy = y / SHAPE_KM * S - .5, gz = z / SHAPE_KM * S - .5, jx = Math.floor(gx), jy = Math.floor(gy), jz = Math.floor(gz), q = S - 1; let s0 = 0, s1 = 0;
      for (let i = 0; i < 8; i++) { const ox = i & 1, oy = i >> 1 & 1, oz = i >> 2, wt = (ox ? gx - jx : 1 - gx + jx) * (oy ? gy - jy : 1 - gy + jy) * (oz ? gz - jz : 1 - gz + jz), o = ((jy + oy & q) * S * S + (jz + oz & q) * S + (jx + ox & q)) * 4; s0 += s[o] * wt; s1 += s[o + 1] * wt; }
      const F = m + ((s0 / 255 - K.mean1) * K.amp1 + (s1 / 255 - K.mean2) * K.amp2) * (.35 + .65 * sat(hn * 3)) * THREE.MathUtils.smoothstep(m, -.62, .12) - .16;
      return sat(F * 7) * sat(hn * 11) * (.55 + .45 * sat(hn * 1.6));
    },
  };
  function renderShadow() {
    const k = U.uKeyDir.value, c = cam.value, R = U.uCloudShadowRect.value, m = mShadow.uniforms.uMap.value, sz = SHADOW_KM, tx = sz / SHADOW_N;
    const cx = c.x, cz = c.z, dx = cx - (sMap.x + sz / 2), dz = cz - (sMap.y + sz / 2);
    const move = Math.abs(dx) > 7 || Math.abs(dz) > 7;
    if (move || sCover !== cover || k.distanceToSquared(sKey) > 1e-7) {
      if (move) { sMap.x = Math.round((cx - sz / 2) / tx) * tx; sMap.y = Math.round((cz - sz / 2) / tx) * tx; }
      sKey.copy(k); sCover = cover; m.set(sMap.x, sMap.y, sz, 0); runPass(r, mShadow, rtShadow0); runPass(r, mBlur, rtShadow);
    }
    const P = U.uCamPos.value; R.set(P.x + (sMap.x - c.x) * 1000, P.z + (sMap.y - c.z) * 1000, 1 / (sz * 1000), 1 / (sz * 1000)); U.uCloudShadowTop.value.set(CLOUD_BASE + 250, CLOUD_TOP - 300); U.uCloudShadowTex.value = rtShadow.texture;
  }
  return api;
}
