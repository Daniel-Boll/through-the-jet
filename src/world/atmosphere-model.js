// Owner: atmosphere. CPU side of the sky model (Hillaire 2020 medium): transmittance and multiple-scattering tables, key-light colour by altitude, SH ambient.
// The same tables are uploaded for the GPU passes, so lights, ambient and the visible sky always agree. Lengths in km.
export const RG = 6360, RT = 6460, HR = 8, HM = 1.2, HAZE = 1.35;
export const BR = [5.802e-3, 13.558e-3, 33.1e-3], BMS = 3.996e-3 * HAZE, BME = 4.44e-3 * HAZE, BO = [.65e-3, 1.881e-3, .085e-3], MIE_G = .8;
export const TW = 256, TH = 64, MW = 32, MH = 16, H2 = (RT - RG) * (RT + RG);
const rho2 = h => h * (2 * RG + h);
export const tTop = (h, mu) => { const b = (RG + h) * mu; return -b + Math.sqrt(Math.max(0, b * b + H2 - rho2(h))); };
const tGround = (h, mu) => { const b = (RG + h) * mu, q = b * b - rho2(h); return mu < 0 && q > 0 ? -b - Math.sqrt(q) : -1; };
const clamp = (x, a, b) => x < a ? a : x > b ? b : x, sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

export function buildModel() {
  const trans = new Float32Array(TW * TH * 4), ms = new Float32Array(MW * MH * 4), sH = Math.sqrt(H2);
  for (let y = 0; y < TH; y++) {
    const rho = y / (TH - 1) * sH, h = rho * rho / (Math.sqrt(RG * RG + rho * rho) + RG), dMin = RT - RG - h, dMax = rho + sH;
    for (let x = 0; x < TW; x++) {
      const d = dMin + (dMax - dMin) * x / (TW - 1), mu = d <= 0 ? 1 : clamp((H2 - rho * rho - d * d) / (2 * (RG + h) * d), -1, 1), L = tTop(h, mu), dt = L / 40;
      let oR = 0, oM = 0, oO = 0;
      for (let i = 0; i < 40; i++) {
        const t = (i + .5) * dt, k = rho2(h) + 2 * (RG + h) * mu * t + t * t, a = Math.max(0, k / (Math.sqrt(RG * RG + k) + RG));
        oR += Math.exp(-a / HR); oM += Math.exp(-a / HM); oO += Math.max(0, 1 - Math.abs(a - 25) / 15);
      }
      const p = (y * TW + x) * 4;
      for (let c = 0; c < 3; c++) trans[p + c] = Math.exp(-(oR * BR[c] + oM * BME + oO * BO[c]) * dt);
      trans[p + 3] = 1;
    }
  }
  const bil = (tab, w, h, u, v, out) => {
    const x = clamp(u, 0, 1) * (w - 1), y = clamp(v, 0, 1) * (h - 1), x0 = Math.min(x | 0, w - 2), y0 = Math.min(y | 0, h - 2), fx = x - x0, fy = y - y0, p = (y0 * w + x0) * 4, q = p + w * 4;
    for (let c = 0; c < 3; c++) out[c] = (tab[p + c] * (1 - fx) + tab[p + 4 + c] * fx) * (1 - fy) + (tab[q + c] * (1 - fx) + tab[q + 4 + c] * fx) * fy;
    return out;
  };
  // transmittance from altitude h toward the sun, including the soft shadow of the earth
  function sunT(h, mu, out) {
    const rho = Math.sqrt(Math.max(0, rho2(h))), dMin = RT - RG - h, dMax = rho + sH;
    bil(trans, TW, TH, (tTop(h, mu) - dMin) / (dMax - dMin), rho / sH, out);
    const s = sstep(-.0047, .0047, mu + rho / (RG + h)); out[0] *= s; out[1] *= s; out[2] *= s; return out;
  }
  const tS = [0, 0, 0], tM = [0, 0, 0], T = [0, 0, 0];
  // radiance per unit illuminance along (dy, c = cos angle to sun); iso = isotropic phase without the multiple-scattering table (used to build it)
  function march(h0, dy, c, sy, tMax, N, iso, L, F) {
    const r0 = RG + h0, g2 = MIE_G * MIE_G, pr = iso ? .25 / Math.PI : 3 / (16 * Math.PI) * (1 + c * c), pm = iso ? .25 / Math.PI : (1 - g2) / (4 * Math.PI * Math.pow(Math.max(1e-4, 1 + g2 - 2 * MIE_G * c), 1.5));
    L[0] = L[1] = L[2] = F[0] = F[1] = F[2] = 0; T[0] = T[1] = T[2] = 1; let prev = 0;
    for (let i = 0; i < N; i++) {
      const a = (i + 1) / N, t1 = tMax * a * a, dt = t1 - prev, t = prev + .3 * dt; prev = t1;
      const k = rho2(h0) + 2 * r0 * dy * t + t * t, h = Math.max(0, k / (Math.sqrt(RG * RG + k) + RG)), mus = (r0 * sy + t * c) / (RG + h);
      const dR = Math.exp(-h / HR), dM = Math.exp(-h / HM), dO = Math.max(0, 1 - Math.abs(h - 25) / 15);
      sunT(h, mus, tS); if (!iso) bil(ms, MW, MH, mus * .5 + .5, Math.sqrt(h / 100), tM);
      for (let j = 0; j < 3; j++) {
        const sR = BR[j] * dR, sM = BMS * dM, e = sR + BME * dM + BO[j] * dO, st = Math.exp(-e * dt), w = T[j] * (1 - st) / Math.max(e, 1e-7);
        L[j] += w * (tS[j] * (sR * pr + sM * pm) + (iso ? 0 : tM[j] * (sR + sM))); F[j] += w * (sR + sM); T[j] *= st;
      }
    }
  }
  const L = [0, 0, 0], F = [0, 0, 0], g = [0, 0, 0], ND = 48;
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
    const sy = x / (MW - 1) * 2 - 1, v = y / (MH - 1), h = Math.max(1e-3, v * v * 100), sx = Math.sqrt(Math.max(0, 1 - sy * sy)), A = [0, 0, 0], B = [0, 0, 0];
    for (let i = 0; i < ND; i++) {
      const dy = 1 - (i + .5) * 2 / ND, a = 2.39996323 * i, s = Math.sqrt(1 - dy * dy), c = s * Math.cos(a) * sx + dy * sy, tg = tGround(h, dy);
      march(h, dy, c, sy, tg > 0 ? tg : tTop(h, dy), 16, true, L, F);
      if (tg > 0) { const m = clamp(((RG + h) * sy + tg * c) / RG, -1, 1); sunT(0, m, g); for (let j = 0; j < 3; j++) L[j] += T[j] * g[j] * Math.max(m, 0) * .25 / Math.PI; }
      for (let j = 0; j < 3; j++) { A[j] += L[j] / ND; B[j] += F[j] / ND; }
    }
    const p = (y * MW + x) * 4; for (let j = 0; j < 3; j++) ms[p + j] = A[j] / (1 - B[j]); ms[p + 3] = 1;
  }
  // SH ambient: 9 RGB coefficients already convolved with the cosine lobe and divided by PI, so albedo * sh(n) is outgoing radiance.
  const dirs = []; for (let i = 0; i < 40; i++) { const y = 1 - (i + .5) / 40, a = 2.39996323 * i, s = Math.sqrt(1 - y * y); dirs.push([s * Math.cos(a), y, s * Math.sin(a)]); }
  const Y = new Float32Array(9), basis = (x, y, z) => { Y[0] = .282095; Y[1] = .488603 * y; Y[2] = .488603 * z; Y[3] = .488603 * x; Y[4] = 1.092548 * x * y; Y[5] = 1.092548 * y * z; Y[6] = .315392 * (3 * z * z - 1); Y[7] = 1.092548 * x * z; Y[8] = .546274 * (x * x - y * y); };
  const AL = [1, 2 / 3, 2 / 3, 2 / 3, .25, .25, .25, .25, .25], rad = [0, 0, 0], one = [0, 0, 0], irr = [0, 0, 0];
  // lights: [{dir:Vector3, e:[r,g,b]}], base: constant radiance, ground: albedo rgb, keyE: ground irradiance on a horizontal plane from the key light, sh: Array(9) of Vector3, groundOut: rgb radiance
  function ambient(lights, base, ground, keyE, sh, groundOut) {
    for (let i = 0; i < 9; i++) sh[i].set(0, 0, 0); irr[0] = irr[1] = irr[2] = 0; const dw = 2 * Math.PI / dirs.length;
    for (const d of dirs) {
      rad[0] = base[0]; rad[1] = base[1]; rad[2] = base[2];
      for (const l of lights) { if (l.e[1] <= 0) continue; const c = d[0] * l.dir.x + d[1] * l.dir.y + d[2] * l.dir.z; march(.3, d[1], c, l.dir.y, tTop(.3, d[1]), 14, false, one, F); for (let j = 0; j < 3; j++) rad[j] += one[j] * l.e[j]; }
      basis(d[0], d[1], d[2]); for (let j = 0; j < 3; j++) irr[j] += rad[j] * d[1] * dw;
      for (let i = 0; i < 9; i++) { const w = Y[i] * AL[i] * dw; sh[i].x += rad[0] * w; sh[i].y += rad[1] * w; sh[i].z += rad[2] * w; }
    }
    for (let j = 0; j < 3; j++) groundOut[j] = ground[j] * (irr[j] + keyE[j]) / Math.PI;
    for (const d of dirs) { basis(d[0], -d[1], d[2]); for (let i = 0; i < 9; i++) { const w = Y[i] * AL[i] * dw; sh[i].x += groundOut[0] * w; sh[i].y += groundOut[1] * w; sh[i].z += groundOut[2] * w; } }
  }
  return { trans, ms, sunT, ambient };
}

// Artistic sun and moon paths: sunrise 6:00, sunset 18:00, noon elevation 43 deg due south. Azimuths follow a summer arc (rise NE, set NW) so that
// golden-hour light rakes the north-side mountains and the low sun is near the northbound flight path. dir = toward the body, +X east, -Z north.
const D = Math.PI / 180;
export function sunDir(tod, out, azDeg) {
  const a = (tod - 6) / 24 * 2 * Math.PI, el = Math.asin(Math.sin(a) * Math.sin(43 * D)); let t = tod - 12; if (t > 12) t -= 24; if (t < -12) t += 24;
  const az = (azDeg !== undefined ? azDeg : (180 + t * 19 * (1 - .21 * (t / 12) ** 2))) * D; return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}
export function moonDir(tod, out) {
  let t = tod - 24; if (t < -12) t += 24; const el = (19 - .22 * (t - .5) ** 2) * D, az = (41 + t * 6.5) * D; // up from about 16:00 to 9:00, high enough to light the fjords at midnight
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}
