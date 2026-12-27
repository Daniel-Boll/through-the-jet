# Rendering brief: WebGL2 + three.js 0.187, 60 fps at 2560 x 1440 on Apple M2 Pro

Units: km in atmosphere and cloud shaders, metres elsewhere, +Y up, camera-relative positions.

## 0. How to read this

Tags on facts:

- `[S:key]` = SOURCED. URL is in the key table in section 11.
- `[T: file:line]` = SOURCED from the three 0.187.0 npm package (`npm pack three@0.187.0`), paths relative to `src/renderers/` unless noted.
- `[M]` = SOURCED by measurement for this brief: headless Chrome, ANGLE Metal, Apple M2 Pro, three r187. Treat as +/-30 %. Best of 4 runs, content synthetic, and other browser processes were running, so this was not an isolated benchmark. Each figure includes about 0.11 ms of empty-pass overhead.
- `[E]` = ESTIMATE. Tune by eye.

Every GLSL block marked **(compiled)** was compiled through three 0.187 on ANGLE Metal, drawn without GL errors, and timed. That does not mean it is art-finished; known weaknesses are listed beside each block.

Output images inspected: sky-view, erosion, gully filter, ocean, clouds (static camera), IR resolve on a test pattern. **Compiled and timed only, images not inspected:** `aerial()` lookup, sun shadow/AO, CDLOD morph, cloud temporal resolve under motion, bloom, final composite. All code is original wording.

Device caps on the target `[M]`: `MAX_SAMPLES` 4, `MAX_DRAW_BUFFERS` 8, 16 fragment + 16 vertex texture units, max 2D texture 16384, 3D 2048. Present: `EXT_color_buffer_float`, `EXT_float_blend`, `OES_texture_float_linear`, `EXT_clip_control`, `KHR_parallel_shader_compile`, `EXT_disjoint_timer_query_webgl2`, `OES_draw_buffers_indexed`, `EXT_texture_norm16`, `EXT_texture_filter_anisotropic`. Absent: `WEBGL_multisampled_render_to_texture`.

**Benchmark trap `[M]`:** repeated full-screen draws to the same target land in one Metal render pass, and hidden-surface removal discards all but the last. Naive loops under-reported cost by up to 4x here (1280 x 720 clouds: 0.55 ms reported, 1.65 ms real). Bind another target between iterations, or use the timer query.

## 1. Frame architecture and budget

### 1.1 The DAS decision that shapes everything

The heat image must exist where the cockpit hides the world. So:

1. **World pass** draws terrain, sea, sky, other aircraft into `rtWorld` as MRT: `[0]` RGBA16F colour, `[1]` RG16F heat. Never depth-reject against the cockpit while DAS is on.
2. **Cockpit pass** draws the jet into a separate `rtCockpit` (colour + alpha) with its own near/far. Alpha 0 = canopy glass or open air.
3. **IR resolve** turns `heat` + distance into a monochrome sensor image.
4. **Visor composite**: `world * (1 - a) + cockpit * a`, times visor transmittance, **plus** symbology, **plus** DAS video. Display light only adds.

One world camera serves both images, because DAS is reprojected to the pilot's line of sight. Parallax between the real apertures and the eye (metres) is invisible beyond about 1 km `[E]`; simulate it for formation aircraft and the ground during taxi by offsetting the IR lookup direction a little.

When DAS is off, draw the cockpit first into stencil or depth and let it reject world pixels. That recovers 40-60 % of world fill `[E]`. When DAS is on, pay full world fill but only where the DAS mask is non-zero (instrument panel and floor pixels inside the helmet display field of view); use a scissor or stencil of that mask.

### 1.2 Pass list and budget (16.6 ms frame, aim for 11 ms GPU)

| # | Pass | Target | Res | Budget ms | Basis |
|---|---|---|---|---|---|
| 1 | Sky-view LUT | RGBA16F | 192 x 108, 30 steps | 0.15 | `[M]` 0.17 |
| 2 | Aerial-perspective atlas | RGBA16F | 1024 x 32 (= 32^3) | 0.15 | `[M]` 0.135 |
| 3 | Cloud shadow map | R8 | 512^2, 8 taps, refresh 1/4 per frame | 0.1 | `[E]` |
| 4 | World MRT, terrain vertices | RGBA16F + RG16F + D32F | 1440p | 0.8 | `[M]` 0.45-0.77 for 819 k triangles, trivial fragment |
| 5 | World MRT, fragment shading | same | 1440p | 3.0 | `[E]` |
| 6 | MSAA 4x store + resolve overhead | same | 1440p | 1.9 | `[M]` 0.23 at 0x, 1.08 at 2x, 1.94 at 4x |
| 7 | Clouds, 64 steps | 2x RGBA16F | 640 x 360 | 1.1 | `[M]` 0.70-1.10, scattered cover |
| 8 | Cloud resolve + upsample | RGBA16F | 1280 x 720, then 1440p | 0.4 | `[M]` 0.13 for the resolve |
| 9 | Cockpit | RGBA16F + D32F | 1440p | 2.0 | `[E]` |
| 10 | IR resolve | R8 | 1280 x 1024 or 1440p | 0.35 | `[M]` 0.325 at 1440p |
| 11 | Exposure + 6-level bloom | RGBA16F | 720p down | 0.55 | `[M]` 0.525 |
| 12 | Visor composite + tone map | canvas | 1440p | 0.35 | `[M]` 0.325 |
| | **Total** | | | **10.9** | lines 3, 5 and 9 are estimates |

Quality ladder when the timer query reads above 13 ms: MSAA 4 -> 2 (saves 0.9 ms `[M]`), world scale 1.0 -> 0.85, cloud steps 64 -> 40. Heat costs here were measured with an R16F attachment; RG16F will be slightly dearer.

### 1.3 Depth

Use `new WebGLRenderer({ reversedDepthBuffer: true })` with a **float** depth texture. With near 0.1 m and far 300 km, a 4x MSAA target with a resolved `DepthTexture(FloatType)` returned 1.0000, 999.99994, 50000.004 and 200000.016 m for true depths of 1, 1000, 50000 and 200000 m `[M]`. No log depth and no split frusta are needed, and early-Z survives.

- Without a depth texture three allocates `DEPTH_COMPONENT24` `[T: webgl/WebGLTextures.js:279]`, which throws away the reversed-Z gain. Float needs `depthTexture.type = FloatType` `[T: :283]`.
- Reversed projection maps near to 1 and far to 0. Linear view depth: `z = n*f / (d*(f-n) + n)` (from `math/Matrix4.js` `makePerspective`) `[M]`.
- `reversedDepthBuffer` silently falls back, with a console warning, if `EXT_clip_control` is missing `[T: webgl/WebGLCapabilities.js:95-100]`. Read `renderer.capabilities.reversedDepthBuffer` and define the shader variant from it.
- `logarithmicDepthBuffer` is ignored when reversed depth is active `[T: webgl/WebGLCapabilities.js:96]`.

### 1.4 Mapping onto the build contract

`docs/CONTRACT.md` and `src/core/glsl.js` win wherever they differ from this brief. Differences that matter when pasting blocks:

| Topic | This brief | Scaffold | Conversion |
|---|---|---|---|
| Sun | E_sun = 1, LUT output per unit illuminance | sunlit white is about 1.0, key irradiance about PI | multiply sky and `aerial().rgb` by about `PI / T_sun(noon)`, i.e. 3.5; feed clouds `uSunE = PI * k`, k 2.5-4 tuned until sunlit tops read 0.8-0.9 `[E]` |
| Moonlight | 1 / 400 000 of the sun | full-moon night about 0.012 of day | use 0.012, then the phase ratio of section 2.7 |
| Attachment 1 | `.r` = radiance relative to 300 K | `oData = (heat, distKm, mask, a)`, heat on a 0..4 apparent-temperature scale | convert in the IR resolve, below |
| Attachment format | R16F or RG16F | RGBA16F | adds roughly 60-90 MB at 4x and some resolve time `[E]` |
| Depth | reversed-Z, D32F | renderer created without `reversedDepthBuffer` | either adopt 1.3 as a shared change, or keep near at 1 m or more for the world camera |
| Terrain tile | examples use 60 km | 96 x 96 km | 2048^2 gives 47 m cells; keep the gully filter for detail below 100 m |
| Lengths | km in atmosphere and cloud shaders | metres | divide positions by 1000 in JS |
| Extensions | Apple list in section 0 | must survive Safari and Firefox | fall back from R32F linear filtering to manual 4-tap or R16F with height / 4096; from `EXT_clip_control` to 24-bit standard depth |

Heat to kelvin, anchored on the scaffold's comments (`[E]`, sketch, not compiled):

```glsl
float heatToK(float h) {
  if (h < 0.35) return mix(200.0, 283.0, h / 0.35);            // zenith sky .. cold sea
  if (h < 0.50) return mix(283.0, 292.0, (h - 0.35) / 0.15);   // .. ambient ground
  if (h < 0.65) return mix(292.0, 310.0, (h - 0.50) / 0.15);   // .. sun-warmed rock
  if (h < 0.80) return mix(310.0, 340.0, (h - 0.65) / 0.15);   // .. warm machinery
  if (h < 1.00) return mix(340.0, 400.0, (h - 0.80) / 0.20);   // .. hot metal
  return mix(400.0, 900.0, min(1.0, (h - 1.0) / 3.0));         // .. plume core
}
```

Then `s.r = B(heatToK(heat / a))` in `ir_resolve`, un-premultiplying by the stored alpha first. Because the scaffold stores a temperature-like scale, MSAA edges against hot parts average in the wrong space; the error is one pixel wide and acceptable. The power law `B(T)` overshoots above 400 K (it gives 1900 at 600 K, the integral gives 255), so clamp to about 50 for display.

## 2. Atmosphere (Hillaire 2020)

### 2.1 LUT set

Paper's PC numbers `[S:hill]`: transmittance 256 x 64, 40 steps, 0.01 ms; sky-view 200 x 100, 30 steps, 0.05 ms; aerial perspective 32^3, 30 steps, 0.04 ms; multi-scattering 32^2, 20 steps, 0.07 ms. The reference code uses 192 x 108 for sky-view `[S:hillcode]`.

| LUT | Recompute when | Size here | Measured |
|---|---|---|---|
| Transmittance | haze changes | 256 x 64 | below 0.1 ms `[M]` |
| Multi-scattering | haze changes | 32 x 32, 64 directions x 20 steps | 1.25 ms `[M]`; do not run per frame |
| Sky-view | every frame (altitude, sun) | 192 x 108 | 0.17 ms `[M]` |
| Aerial perspective | every frame | 1024 x 32 atlas | 0.135 ms `[M]` |

Medium, per km `[S:hillcode]`: Rayleigh scattering (5.802, 13.558, 33.1)e-3, scale height 8 km. Mie scattering 3.996e-3, **extinction** 4.440e-3, scale height 1.2 km, g 0.8. Ozone absorption (0.650, 1.881, 0.085)e-3, tent centred at 25 km, half-width 15 km. Ground radius 6360 km, top 6460 km.

> Conflict: Table 1 of the paper prints Mie *absorption* as 4.40e-6 /m `[S:hill]`, while the reference code's extinction 4.44e-3 /km implies absorption of 0.444e-6 /m `[S:hillcode]`. Use the code value. The printed one gives sooty haze.

Multi-scattering closure `[S:hill]`: `Psi = L2 / (1 - f_ms)`; it is multiplied by local scattering and sun illuminance, with isotropic phase.

### 2.2 Common code (compiled)

```glsl
precision highp float; precision highp sampler3D;
#define PI 3.14159265359
const float RG = 6360.0, RT = 6460.0;                    // km
const vec3  BR = vec3(5.802, 13.558, 33.100) * 1e-3;     // Rayleigh scattering, 1/km
const float BMS = 3.996e-3, BME = 4.440e-3;              // Mie scattering / extinction, 1/km
const vec3  BO = vec3(0.650, 1.881, 0.085) * 1e-3;       // ozone absorption, 1/km
uniform float uHaze;                                     // 1 = clear, 3..6 = hazy
// h is altitude in km. Work with h, never with r*r - RG*RG: that difference has ~4 km^2 of
// float32 noise. rho2(h) = r^2 - RG^2 is exact enough down to 1 m.
float rho2(float h) { return h * (2.0 * RG + h); }
const float H2 = (RT - RG) * (RT + RG);
void medium(float h, out vec3 sR, out float sM, out vec3 ext) {
  float dR = exp(-h / 8.0), dM = uHaze * exp(-h / 1.2), dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  sR = BR * dR; sM = BMS * dM; ext = sR + BME * dM + BO * dO;
}
float tTop(float h, float mu) { float b = (RG + h) * mu; return -b + sqrt(max(0.0, b * b + H2 - rho2(h))); }
float tGround(float h, float mu) {                       // < 0 : no hit
  float b = (RG + h) * mu, q = b * b - rho2(h);
  return (mu < 0.0 && q > 0.0) ? -b - sqrt(q) : -1.0;
}
vec2 transUV(float h, float mu) {                        // Bruneton distance mapping
  float rho = sqrt(max(0.0, rho2(h))), dMin = RT - RG - h, dMax = rho + sqrt(H2);
  return vec2((tTop(h, mu) - dMin) / (dMax - dMin), rho / sqrt(H2));
}
float phaseR(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
float phaseHG(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1e-4, 1.0 + g2 - 2.0 * g * c), 1.5)); }
```

### 2.3 Transmittance (compiled)

```glsl
uniform vec2 uRes; out vec4 o;                           // 256 x 64, RGBA16F
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / (uRes - 1.0);      // texel centres hit 0 and 1 exactly
  float rho = uv.y * sqrt(H2), h = rho * rho / (sqrt(RG * RG + rho * rho) + RG);
  float dMin = RT - RG - h, dMax = rho + sqrt(H2), d = mix(dMin, dMax, uv.x);
  float mu = d <= 0.0 ? 1.0 : clamp((H2 - rho * rho - d * d) / (2.0 * (RG + h) * d), -1.0, 1.0);
  float L = tTop(h, mu), dt = L / 40.0; vec3 od = vec3(0), sR, e; float sM;
  for (int i = 0; i < 40; i++) {
    float t = (float(i) + 0.5) * dt, k = rho2(h) + 2.0 * (RG + h) * mu * t + t * t;
    medium(max(0.0, k / (sqrt(RG * RG + k) + RG)), sR, sM, e); od += e * dt;
  }
  o = vec4(exp(-od), 1);
}
```

### 2.4 Integrator shared by the other three (compiled)

```glsl
uniform sampler2D tTrans, tMS;
const vec2 TR = vec2(256, 64), MR = vec2(32);
vec2 sub(vec2 uv, vec2 r) { return (clamp(uv, 0.0, 1.0) * (r - 1.0) + 0.5) / r; }
vec3 sunT(float h, float mu) {                           // transmittance to sun incl. soft earth shadow
  float hor = -sqrt(max(0.0, rho2(h))) / (RG + h);       // cos of the geometric horizon
  return texture(tTrans, sub(transUV(h, mu), TR)).rgb * smoothstep(-0.0047, 0.0047, mu - hor);
}
// up = +Y at the camera. L is per unit sun illuminance; fms is the unit-luminance transfer factor.
void march(float h0, vec3 dir, vec3 sun, float tMax, int N, bool iso, out vec3 L, out vec3 T, out vec3 fms) {
  float r0 = RG + h0, c = dot(dir, sun), pr = iso ? 0.25 / PI : phaseR(c), pm = iso ? 0.25 / PI : phaseHG(c, 0.8);
  L = vec3(0); fms = vec3(0); T = vec3(1); float tPrev = 0.0;
  for (int i = 0; i < N; i++) {
    float a = (float(i) + 1.0) / float(N), t1 = tMax * a * a, dt = t1 - tPrev;   // quadratic steps
    float t = tPrev + 0.3 * dt; tPrev = t1;
    float k = rho2(h0) + 2.0 * r0 * dir.y * t + t * t, h = max(0.0, k / (sqrt(RG * RG + k) + RG));
    float mus = (r0 * sun.y + t * c) / (RG + h);
    vec3 sR, e; float sM; medium(h, sR, sM, e);
    vec3 st = exp(-e * dt), w = T * (1.0 - st) / max(e, 1e-7);                  // energy-conserving integral
    vec3 ms = iso ? vec3(0) : texture(tMS, sub(vec2(mus * 0.5 + 0.5, h / 100.0), MR)).rgb;
    L += w * (sunT(h, mus) * (sR * pr + sM * pm) + ms * (sR + sM));
    fms += w * (sR + sM); T *= st;
  }
}
```

### 2.5 Multi-scattering (compiled)

```glsl
out vec4 o;                                              // 32 x 32
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / 31.0;
  float mus = uv.x * 2.0 - 1.0, h = max(1e-3, uv.y * 100.0);
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - mus * mus)), mus, 0), L2 = vec3(0), F = vec3(0);
  for (int i = 0; i < 64; i++) {                         // spherical Fibonacci set
    float y = 1.0 - (float(i) + 0.5) / 32.0, a = 2.39996323 * float(i), s = sqrt(1.0 - y * y);
    vec3 d = vec3(s * cos(a), y, s * sin(a)), L, T, f; float g = tGround(h, y);
    march(h, d, sun, g > 0.0 ? g : tTop(h, y), 20, true, L, T, f);
    if (g > 0.0) { vec3 n = normalize(vec3(0, RG + h, 0) + d * g); float m = dot(n, sun);
                   L += T * sunT(0.0, m) * max(m, 0.0) * 0.3 / PI; }             // ground albedo 0.3
    L2 += L / 64.0; F += f / 64.0;
  }
  o = vec4(L2 / (1.0 - F), 1);
}
```

**Feedback trap, hit while testing `[M]`:** the integrator declares `tMS`. If the MS pass binds its own output there, WebGL raises `INVALID_OPERATION` and drops the draw, even though the branch never samples it. The LUT stays black and only the sky brightness looks a bit low. Bind a 1 x 1 dummy in that pass.

### 2.6 Sky-view and aerial perspective (compiled)

```glsl
uniform float uH; uniform vec3 uSun; out vec4 o;         // 192 x 108, sun-relative azimuth
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / vec2(191, 107);
  float beta = asin(clamp(RG / (RG + uH), 0.0, 1.0)), th = PI - beta;   // zenith angle of the horizon
  float a = uv.y < 0.5 ? th * (1.0 - pow(1.0 - 2.0 * uv.y, 2.0)) : th + beta * pow(2.0 * uv.y - 1.0, 2.0);
  float cz = cos(a), sz = sin(a), ca = 1.0 - 2.0 * uv.x * uv.x;         // cos(relative azimuth)
  vec3 d = vec3(sz * ca, cz, sz * sqrt(max(0.0, 1.0 - ca * ca)));
  vec3 s = vec3(sqrt(max(0.0, 1.0 - uSun.y * uSun.y)), uSun.y, 0), L, T, f;
  float g = tGround(uH, cz);
  march(uH, d, s, g > 0.0 ? g : tTop(uH, cz), 30, false, L, T, f);
  o = vec4(L, dot(T, vec3(1.0 / 3.0)));
}
```

Lookup is the inverse: `v = a < th ? 0.5*(1-sqrt(1-a/th)) : 0.5+0.5*sqrt((a-th)/beta)`, `u = sqrt(0.5-0.5*cosRelAz)`, then the half-texel remap. At 12 km altitude the horizon sits 3.5 deg below level (`acos(RG/(RG+h))`), which this mapping handles.

```glsl
uniform float uH, uApMax; uniform vec3 uSun; uniform mat3 uRay; out vec4 o;  // atlas 1024 x 32: 32 tiles of 32x32
void main() {
  vec2 p = gl_FragCoord.xy; float sl = floor(p.x / 32.0);
  vec2 ndc = ((vec2(mod(p.x, 32.0), p.y) - 0.5) / 31.0) * 2.0 - 1.0;
  vec3 d = normalize(uRay * vec3(ndc, 1)), L, T, f;      // uRay: world rays, columns (right*tanX, up*tanY, fwd)
  float w = (sl + 1.0) / 32.0, t = w * w * uApMax, g = tGround(uH, d.y);
  if (g > 0.0) t = min(t, g);
  march(uH, d, uSun, t, 8 + int(sl) / 2, false, L, T, f);
  o = vec4(L, dot(T, vec3(1.0 / 3.0)));
}
```

```glsl
uniform sampler2D tAP; uniform float uApMax;                         // the 1024 x 32 atlas from the pass above
vec4 aerial(vec2 uv, float distKm) {                                 // rgb in-scatter per unit sun illuminance, a = mean transmittance
  float w = clamp(sqrt(distKm / uApMax) * 32.0 - 1.0, -1.0, 31.0), i = max(0.0, floor(w)), f = w - i;
  vec2 p = clamp(uv, 0.0, 1.0) * 31.0 + 0.5;                         // stays inside the tile, so bilinear never bleeds
  vec4 a = texture(tAP, vec2(i * 32.0 + p.x, p.y) / vec2(1024, 32)), b = texture(tAP, vec2(min(i + 1.0, 31.0) * 32.0 + p.x, p.y) / vec2(1024, 32));
  if (w < 0.0) return mix(vec4(0, 0, 0, 1), a, w + 1.0);
  return mix(a, b, f);
}
```

Notes:

- The paper's default froxel range is 32 km `[S:hill]`. A fighter sees 100-390 km (horizon distance = `3.57*sqrt(h_m)` km). Use 160 km with squared slices, and beyond it blend to the sky-view LUT sampled at the horizon `[E]`.
- One atlas draw replaces 32 framebuffer-layer binds. Manual slice lerp costs one extra fetch.
- The alpha channel holds mean transmittance. For distant snow peaks at sunset use RGB: `T(a->b) = T_lut(a, mu) / T_lut(b, mu')` for upward rays, and swap both directions for downward rays.
- Terrain shadows in haze: multiply the direct term in the AP pass by the baked sun shadow (section 3.5) sampled at the froxel's ground point `[E]`. That gives cheap mountain shafts at low sun.
- At 192 x 108 the sky bands. The composite's dither covers it only if the LUT is RGBA16F and exposure is applied before quantising.

### 2.7 Sun, moon, stars

Work in relative units with sun illuminance E_sun = 1 at top of atmosphere, and let exposure span the range.

| Source | Value | Tag |
|---|---|---|
| Sun angular radius | 0.004675 rad | `[S:hillcode]` |
| Solar illuminance constant | 128 000 lx | `[S:lux]` |
| Full moon at ground | 0.05-0.2 lx typical mid-latitude, 0.32 lx maximum | `[S:kyba]` |
| Sun : full moon | about 400 000 : 1 (128 000 / 0.32) | derived |
| Moon phase magnitude | `V = -12.73 + 0.026*abs(a) + 4e-9*a^4`, a = phase angle in deg | `[S:krisc]` |
| Same as flux ratio | `10^(-0.4*(0.026*abs(a) + 4e-9*a^4))`; 0.09 at quarter moon | derived |
| Moonless sky with airglow | 0.002 lx | `[S:lux]` |
| Moon angular radius | 0.0045 rad | `[E]` |

- **Moonlit atmosphere:** run the sky-view pass a second time with the moon direction and scale by the flux ratio / 400 000. Skip it when the sun is above -4 deg `[E]`.
- **Moon disc:** ray-sphere normal in the disc, Lommel-Seeliger `mu0 / (mu0 + mu)` rather than Lambert, so the full moon has a flat, un-darkened limb. Albedo from 3 octaves of noise plus about 40 hashed craters baked to a 512^2 texture `[E]`. Add earthshine at 1e-4 of the lit side `[E]`.
- **Sun disc:** draw analytically after the sky lookup, times transmittance, with limb darkening `1 - 0.6*(1 - sqrt(1 - r^2))` `[E]`. Clamp to 6e4: half-float maximum is 65504.
- **Stars:** about 4000 `THREE.Points` or a hashed cube-grid shader. Intensity `10^(-0.4*m)`; the count grows about 3x per magnitude `[E]`. Draw each as a fixed 1.5 px Gaussian with energy conserved, and never let one fall below 1 px, or head motion makes it blink. Multiply by transmittance and fade by sky luminance.
- **Milky Way:** a band of 4-octave noise around a tilted great circle, peak about 3x the airglow level `[E]`. Airglow brightens towards the horizon as about `1 / max(cos z, 0.15)` `[E]`.
- **Night adaptation:** blend to a rod response below about 0.01 cd/m^2: desaturate, tint towards (0.6, 0.8, 1.0), lose fine detail `[E]`.

## 3. Mountain terrain

### 3.1 Bake pipeline (at load, about 1 s total)

1. fBm base with domain warp and ridge mask, 256^2, RGBA32F.
2. Pipe-model erosion: 1500 iterations at 256^2, upsample x2 and add small noise, 800 at 512^2, 300 at 1024^2, optionally 150 at 2048^2.
3. Gully filter (3.3) for octaves finer than the simulation grid, baked into a 4096^2 R16F/R32F detail or evaluated per pixel near the camera.
4. Derive normal, slope variance, sun shadow, sky visibility, flow and deposition maps, all with mipmaps.

Coarse-to-fine matters. Running only at 1024^2 for 3000 iterations gave noisy pits and no large valleys `[M]`.

Measured: 0.96 ms per iteration at 1024^2 (3 draws, RGBA32F) `[M]`; whole 256/512/1024 ladder with 1500/700/300 iterations 0.55 s `[M]`. Spread it at 8-16 iterations per rAF behind the loading screen to avoid a GPU watchdog and keep the page responsive.

### 3.2 Pipe model

Method: virtual pipes between 4-neighbours, semi-Lagrangian sediment transport `[S:mei]`. Equations `[S:mei]`: capacity `C = Kc * sin(alpha) * |v|`; dissolve `b -= Ks(C-s)` if C > s, else deposit `b += Kd(s-C)`; clamp alpha to a minimum so flats still erode; stability needs `dt * |v| <= cell`. Thermal slippage and hardness are added as in `[S:jako]`.

**Heights must be in cell units** (height_m / cell_m). A 2500 m range on 60 km / 1024 = 58.6 m cells is about 43 units. Multiply by 2 at each x2 upsample.

| Parameter | Jako default `[S:jako]` | Use this at our scale `[M]` (visual) |
|---|---|---|
| dt | 0.02 | 0.02 |
| Rain Kr | 0.012 | **0.05** |
| Evaporation Ke | 0.015 | **0.10** |
| Pipe area A | 20 | **10** |
| Capacity Kc | 1 | **0.15** |
| Dissolve Ks | 0.5 | **0.8** |
| Deposit Kd | 1 | **0.8** |
| Thermal Kt | 0.15 | **0.6** |
| Talus tangent | 0.8 | **0.6** |
| Minimum tilt | none | **0.01** |

The left column gave blobby pitting everywhere. The right column gave sharp spurs, branching flank valleys and smooth alluvial plains. Pushing rain to 0.1+ with Ks 1.5 for 3000 coarse iterations flattened the range into isolated cones `[M]`.

Flux (compiled):

```glsl
precision highp float; uniform sampler2D tA, tF; uniform float uDt, uG, uPipe; uniform ivec2 uN;
layout(location = 0) out vec4 oF;                        // tA = (ground b, water d, sediment s, hardness); tF = outflow L R T B
float hw(ivec2 p) { vec4 a = texelFetch(tA, clamp(p, ivec2(0), uN - 1), 0); return a.x + a.y; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy); vec4 a = texelFetch(tA, p, 0); float H = a.x + a.y;
  vec4 dh = H - vec4(hw(p - ivec2(1, 0)), hw(p + ivec2(1, 0)), hw(p + ivec2(0, 1)), hw(p - ivec2(0, 1)));
  vec4 f = max(vec4(0), 0.999 * texelFetch(tF, p, 0) + uDt * uPipe * uG * dh);
  oF = f * min(1.0, a.y / max(1e-6, dot(f, vec4(1)) * uDt));   // never drain more than the cell holds
}
```

Water, velocity, erosion in one MRT draw (compiled):

```glsl
precision highp float; uniform sampler2D tA, tF; uniform float uDt, uKc, uKs, uKd, uMinTilt, uRain, uEvap; uniform ivec2 uN;
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oV;
ivec2 cl(ivec2 p) { return clamp(p, ivec2(0), uN - 1); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), X = ivec2(1, 0), Y = ivec2(0, 1);
  vec4 a = texelFetch(tA, p, 0), f = texelFetch(tF, p, 0);
  vec4 fl = texelFetch(tF, cl(p - X), 0), fr = texelFetch(tF, cl(p + X), 0), ft = texelFetch(tF, cl(p + Y), 0), fb = texelFetch(tF, cl(p - Y), 0);
  float d1 = a.y + uRain * uDt, d2 = max(0.0, d1 + uDt * (fl.y + fr.x + ft.w + fb.z - dot(f, vec4(1))));
  vec2 v = 0.5 * vec2(fl.y - f.x + f.y - fr.x, fb.z - f.w + f.z - ft.w) / max(1e-3, 0.5 * (d1 + d2));
  v = clamp(v, -8.0, 8.0);
  vec2 g = 0.5 * vec2(texelFetch(tA, cl(p + X), 0).x - texelFetch(tA, cl(p - X), 0).x, texelFetch(tA, cl(p + Y), 0).x - texelFetch(tA, cl(p - Y), 0).x);
  float tilt = max(uMinTilt, length(g) / sqrt(1.0 + dot(g, g)));
  float C = uKc * tilt * length(v) * smoothstep(0.0, 0.02, d2), e = C - a.z;
  float dq = e > 0.0 ? min(uDt * uKs * a.w * e, 0.05) : max(uDt * uKd * e, -a.z);
  oA = vec4(a.x - dq, max(0.0, d2 * (1.0 - uEvap * uDt)), a.z + dq, a.w); oV = vec4(v, 0, 0);
}
```

Advection and thermal (compiled):

```glsl
precision highp float; uniform sampler2D tA, tV; uniform float uDt, uTalus, uKt; uniform ivec2 uN;
layout(location = 0) out vec4 oA;
void main() {                                            // semi-Lagrangian sediment + thermal slippage
  ivec2 p = ivec2(gl_FragCoord.xy); vec4 a = texelFetch(tA, p, 0); vec2 v = texelFetch(tV, p, 0).xy;
  float s = texture(tA, (gl_FragCoord.xy - v * uDt) / vec2(uN)).z, m = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { if (i == 0 && j == 0) continue;
    float l = length(vec2(i, j)), dh = texelFetch(tA, clamp(p + ivec2(i, j), ivec2(0), uN - 1), 0).x - a.x;
    m += sign(dh) * max(0.0, abs(dh) - uTalus * l) / l; }  // antisymmetric, so mass is conserved
  oA = vec4(a.x + uKt * uDt * m, a.y, s, a.w);
}
```

Use `texelFetch` with clamped indices for the stencil. `texture()` is only for the back-traced sediment. Accumulate `|v|*d` into a spare channel over the last 200 iterations: that is the flow map for rivers, darker wet gullies and tree lines.

### 3.3 Analytic gully filter

Idea `[S:rune]`: add oriented stripe noise whose ridges run down the local slope, each octave steered by the slope accumulated so far, with a mask that fades gullies at peaks, valleys and earlier creases. Use the *sign* of the wave's sine for steering so branches stay straight. No neighbours and no iterations, so it works per pixel. The author's shader is MPL-2.0 `[S:rune]`; this is an independent implementation (compiled):

```glsl
precision highp float;
vec2 h2(ivec2 p) {                                       // PCG-style integer hash; sin() hashes band on large coordinates
  uvec2 v = uvec2(p + 65536) * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u;
  v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; return vec2(v >> 8u) / 16777215.0; }
vec3 vnoise(vec2 p) {                                    // value noise + analytic gradient
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p), u = f*f*f*(f*(f*6.0-15.0)+10.0), du = 30.0*f*f*(f*(f-2.0)+1.0);
  float a = h2(i).x, b = h2(i+ivec2(1,0)).x, c = h2(i+ivec2(0,1)).x, d = h2(i+ivec2(1,1)).x, k = a-b-c+d;
  return vec3(a + (b-a)*u.x + (c-a)*u.y + k*u.x*u.y, du * (vec2(b-a, c-a) + k * u.yx));
}
// Oriented stripes: cos/sin of a wave whose ridges run along dir, phase-blended over jittered cells.
vec2 stripes(vec2 p, vec2 dir) {
  vec2 n = vec2(-dir.y, dir.x), acc = vec2(0); ivec2 c = ivec2(floor(p)); vec2 f = fract(p);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(i, j) + 0.25 + 0.5 * h2(c + ivec2(i, j)) - f; float w = max(0.0, 1.0 - dot(o, o) / 1.9); w *= w * w;
    float ph = dot(o, n) * 6.2831853; acc += w * vec2(cos(ph), sin(ph)); }
  float l = length(acc); return acc / max(l, 1e-4) * min(1.0, 2.0 * l);
}
// h in units of the base feature size; returns height (x), gradient (yz), ridge map (w).
vec4 terrain(vec2 p) {
  float h = 0.0, a = 0.5, r = 0.0; vec2 g = vec2(0), q = p; float fr = 1.0;
  for (int i = 0; i < 4; i++) { vec3 n = vnoise(p * fr + float(i) * 17.3); h += a * n.x; g += a * fr * n.yz; a *= 0.42; fr *= 2.0; }
  float mask = 1.0 - pow(1.0 - min(1.0, length(g) * 0.9), 2.0), amp = 0.030, f = 5.0; vec2 s = g;
  float fade = clamp(h * 2.6 - 1.2, -1.0, 1.0);
  for (int i = 0; i < 5; i++) {
    vec2 dir = s / max(1e-4, length(s)), w = stripes(p * f, dir), n = vec2(-dir.y, dir.x);
    float v = mix(fade, w.x, mask); h += amp * v; g += amp * mask * 6.2831853 * f * w.y * n;   // d/dp of cos(phase), phase falls along +n
    s += amp * 6.2831853 * f * 0.7 * sign(w.y) * n;           // sign(): straight branches, no curling
    fade = v; mask = (1.0 - pow(1.0 - mask, 1.5)) * smoothstep(0.0, 0.7, abs(w.y)); r = v; amp *= 0.5; f *= 2.0; }
  return vec4(h, g, r);
}
uniform vec2 uRes; uniform float uScale; out vec4 o;
void main() { o = terrain(gl_FragCoord.xy / uRes * uScale + 3.7); }
```

- 1024^2 with 5 octaves: about 1.4 ms `[M]`. Bake it; per pixel at 1440p use at most 2 octaves and only within 8 km `[E]`.
- On a raw noise base it looks too uniform and shows the value-noise lattice `[M]`. Apply it on top of the eroded height, scaled by slope, with amplitude x0.3, starting at the simulation's Nyquist wavelength (2 cells).
- The returned gradient ignores the dependence of the stripe direction on position. For shading, take finite differences of the baked height instead.

### 3.4 Geometry: CDLOD from a height texture

CDLOD `[S:cdlod]`: quadtree of identical grid patches, each LOD range twice the previous, morph over the last 15-30 % of each range. Preferred over clipmaps here because frustum culling per node matters when the pilot looks sideways, and one instanced draw covers everything.

- Patch 32 x 32 quads, `InstancedBufferGeometry`, one vec4 per node, about 250-450 nodes, 0.5-0.9 M triangles.
- Leaf node 1 km (cell 31 m), first range 3 km, 7 levels. Selection on CPU, under 0.2 ms `[E]`.
- Keep a min/max height per node from a CPU copy. Read it back once with `readRenderTargetPixelsAsync`: 1024^2 RGBA32F took 20 ms end to end, 0.3 ms on the main thread `[M]`. Reuse the copy for collision and radar altitude.
- Cost: 819 k triangles at 1440p in 0.45-0.77 ms `[M]`.

Vertex shader (compiled):

```glsl
// one 32 x 32 quad patch, instanced; aNode = (world x, world z, node size, lod range), camera-relative output
in vec4 aNode; uniform sampler2D tH; uniform vec2 uSize; uniform vec2 uCamXZ; uniform float uCamY; out vec2 vW; out float vDist;
float Hm(vec2 w, float lod) { return textureLod(tH, w / uSize, lod).r; }
void main() {
  vec2 g = position.xy + 0.5; float cell = aNode.z / 32.0, lod = max(0.0, log2(cell / (uSize.x / float(textureSize(tH, 0).x))));
  vec2 w = aNode.xy + g * aNode.z; float d = distance(vec3(w.x, Hm(w, lod), w.y), vec3(uCamXZ.x, uCamY, uCamXZ.y));
  float k = clamp((d / aNode.w - 0.72) / 0.25, 0.0, 1.0);            // morph over the outer part of the range
  w -= fract(g * 16.0) * 2.0 * cell * k;                             // odd vertices slide onto their even neighbour
  float y = mix(Hm(w, lod), Hm(w, lod + 1.0), k); vec3 r = vec3(w.x - uCamXZ.x, y - uCamY, w.y - uCamXZ.y);
  r.y -= dot(r.xz, r.xz) / (2.0 * 6.36e6);                           // earth curvature
  vW = w; vDist = length(r); gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(r, 1.0);
}
```

- `R32F` needs `OES_texture_float_linear` for linear filtering (present `[M]`). `R16F` in metres steps by 2 m above 2048 m and shows as terracing; store height / 4096 or stay with R32F.
- Send `cameraWorld - tileOrigin` as uniforms computed in JS doubles. Never subtract large float32 world positions in GLSL.
- Outside the 60 km hero tile, mirror-repeat it at x4 scale with a different offset under stronger haze, or fall to sea `[E]`.

### 3.5 Sun shadow and sky visibility from the height field (compiled)

```glsl
precision highp float; uniform sampler2D tH; uniform vec2 uSize; uniform vec3 uSun; in vec2 vUv; out vec4 o; // uSize: tile size in metres, tH.r: metres
float H(vec2 uv) { return textureLod(tH, uv, 0.0).r; }
void main() {
  float h0 = H(vUv) + 1.0, tanE = uSun.y / max(1e-3, length(uSun.xz)), c = 1e3, sky = 0.0;
  vec2 a = normalize(uSun.xz) / uSize; const float LMAX = 24000.0;
  for (int i = 1; i <= 64; i++) { float q = float(i) / 64.0, s = LMAX * q * q;
    c = min(c, (h0 + s * tanE - H(vUv + a * s)) / s); }              // clearance over distance = tangent-space angle
  float sun = smoothstep(-0.00465, 0.00465, c);                      // half width = solar angular radius, so penumbrae widen with distance
  for (int k = 0; k < 12; k++) { float az = (float(k) + 0.5) * 0.5235988, m = 0.0; vec2 d = vec2(cos(az), sin(az)) / uSize;
    for (int i = 1; i <= 8; i++) { float s = 40.0 * exp2(float(i)); m = max(m, (H(vUv + d * s) - h0) / s); }
    sky += 1.0 / (1.0 + m * m) / 12.0; }                             // cos^2(horizon): cosine-weighted visible sky
  o = vec4(sun, sky, 0, 1);
}
```

3.5 ms at 1024^2 for 64 shadow + 96 AO taps `[M]`. Bake AO once. Recompute shadow only when the sun has moved 0.1 deg, or stripe it over 8 frames. Store `RG8` with mips and sample with anisotropy 8. No shadow-map cascades are needed for terrain; reserve one 2048^2 map for the jet and cockpit.

### 3.6 Anti-shimmer rules

1. Shade from **normal and slope-variance mips**, not finite differences of the displayed mesh. Bake `(sx, sy)` and `(sx^2, sy^2, sx*sy)`; variance = `E[s^2] - E[s]^2` (LEAN moments, `[S:lean]`).
2. Feed variance into roughness: `alpha' = sqrt(alpha^2 + 2*sigma^2)`. For diffuse, unresolved slope darkens: `N.L * inversesqrt(1 + sigma2)` `[E]`.
3. Fade each procedural band by footprint: `w = 1 - smoothstep(0.25, 0.5, fwidth(p*freq))`, and add its **mean**, never zero.
4. Threshold biomes on mip-filtered inputs and widen every `smoothstep` by `fwidth`: `smoothstep(t - w, t + w, x)` with `w = max(w0, fwidth(x))`.
5. MSAA fixes silhouettes only. Ridge lines against bright sky also need a tonemapped resolve, because averaging HDR leaves stair-steps. Cheap version: clamp world colour to 8x scene white before the resolve `[E]`.

### 3.7 Biomes (alpine, mid-latitude summer; all `[E]`)

| Layer | Rule | Linear albedo | Roughness |
|---|---|---|---|
| Water and rivers | flow > 0.6, slope < 3 deg | (0.01, 0.02, 0.025) | from section 4 |
| Valley grass, fields | h < 900 m, slope < 12 deg; Voronoi fields 150-400 m, +/-25 % hue | (0.09, 0.12, 0.04) | 0.95 |
| Conifer forest | 300-1900 m, slope < 38 deg, noise edge 60 m | (0.018, 0.032, 0.012) | 1.0 |
| Alpine meadow | 1900-2400 m, slope < 30 deg | (0.10, 0.11, 0.05) | 0.95 |
| Scree | deposition map, slope 28-38 deg | (0.20, 0.18, 0.16) | 0.95 |
| Rock | slope > 38 deg; strata = noise on (h + 0.1*warp) | (0.14, 0.13, 0.12) | 0.85 |
| Snow | h > 2500 m + 300 m * dot(n.xz, sunward), slope < 50 deg | (0.80, 0.84, 0.90) | 0.6 |

Forest albedo looks shockingly dark in isolation. It is correct next to meadows, and dark conifers are what make the scale read.

### 3.8 Forests from altitude `[E]`

- **Beyond 1.5 km:** surface effect only. Jittered crown cells 7 m across; crown height field `h = 18 m * sqrt(1 - r^2)`; perturb the normal, multiply by gap AO `mix(0.35, 1, crown)`. Fade by footprint into mean albedo x 0.7 plus slope variance 0.35. Above 2-3 km altitude only the mean, stand-age noise (200-800 m), clear-cuts, roads and ragged edges remain, and those carry the realism.
- **Self-shadowing at low sun:** darken by `1 - 0.5*(1 - mu_s)*(1 - max(0, dot(V, L)))`. This opposition effect (bright down-sun, dark up-sun) is very visible from a jet.
- **150 m to 1.5 km:** instanced cones, 24 triangles, about 40 k visible, placed on the same hash cells so they sit on their painted crowns. Cross-fade with an alpha-hash over 200 m.
- **Edges:** lift the terrain mesh by 12 m under forest so tree lines have a silhouette and a shadow.

## 4. Ocean, 100 m to 12 km

### 4.1 Slope statistics

Total mean square slope, wind U in m/s near 12.5 m height `[S:cox]`: upwind `0.00316*U`, crosswind `0.003 + 0.00192*U`, total `0.003 + 0.00512*U`. At 8 m/s, rms slope is 0.21 (12 deg). The data stop near 14 m/s `[S:iasi]`.

For a k^-4-type equilibrium range, slope variance is equal per octave (derived: integral of `k^2 * k^-3 dk` is logarithmic). So distribute the total evenly over octaves from the peak wavelength to about 1 cm. Peak wavelength is about `0.88*U^2` m `[E]`, i.e. 56 m at 8 m/s.

**The one rule:** every wave the pixel cannot resolve moves its variance from geometry/normal into the BRDF. Total stays constant, so brightness and glitter width do not change with altitude. This is the seamless-transition idea of `[S:brun]`.

### 4.2 Shading formulas

- Slope of the half vector: `zeta = -H.xz / H.y - slope`. Gaussian `p(zeta)` with anisotropic variance.
- Sun radiance: `L = E_sun * F(V.H) * p / (4 * cos(theta_v) * H.y^4)`, divided by `1 + Lambda(V) + Lambda(L)` for masking near the horizon `[S:brunsh]`.
- Mean Fresnel for the sky: `F = 0.02 + 0.98 * (1-cv)^(5*exp(-2.69*sv)) / (1 + 22.7*sv^1.5)`, with sv the rms slope along the view azimuth `[S:brunsh]`. This stops the far sea turning into a mirror.
- Sky colour: sample the sky-view LUT along `reflect(-V, N)` with elevation raised by about `sv` radians, minimum 2 deg `[E]`.
- Water body: `L_w = E_down/pi * (0.002, 0.012, 0.020)` in deep ocean, x3 and greener near coasts `[E]`.

### 4.3 Reference shader (compiled)

```glsl
precision highp float;
#define PI 3.14159265359
uniform float uWindU, uTime; uniform vec2 uWindDir; uniform vec3 uSun, uSunE; in vec3 vRel; out vec4 o; // vRel: point - camera, metres
float h1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
const int NB = 24;                                       // 24 waves from lambda0 down by 2^-0.5
// Returns resolved slope; adds the variance of everything the pixel cannot resolve to s2 (up-wind, cross-wind).
vec2 waves(vec2 x, mat2 J, out vec2 s2) {
  vec2 mss = vec2(0.00316 * uWindU, 0.003 + 0.00192 * uWindU);  // Cox-Munk up/cross-wind
  float lam = min(200.0, 0.88 * uWindU * uWindU), oct = log2(lam / 0.01); vec2 sl = vec2(0); s2 = mss;
  float perWave = 0.5 / oct;                              // equal slope variance per octave, half an octave per wave
  for (int i = 0; i < NB; i++) {
    float a = (h1(float(i) + 1.0) + h1(float(i) + 51.0) - 1.0) * 1.2, k = 2.0 * PI / lam;
    vec2 d = mat2(uWindDir, -uWindDir.y, uWindDir.x) * vec2(cos(a), sin(a));
    vec2 fp = k * (d * J);                                // phase change across one pixel in x and y
    float keep = exp(-0.5 * dot(fp, fp) * 0.5), v = (mss.x + mss.y) * perWave;
    sl += d * sqrt(2.0 * v) * keep * cos(k * dot(d, x) - sqrt(9.81 * k) * uTime + 6.2831 * h1(float(i) + 9.0));
    s2 -= mss * perWave * keep * keep; lam *= 0.70710678; }
  s2 = max(s2, mss * 0.02); return sl;
}
float meanFresnel(float cv, float sv) { return 0.02 + 0.98 * pow(1.0 - cv, 5.0 * exp(-2.69 * sv)) / (1.0 + 22.7 * pow(sv, 1.5)); }
void main() {
  vec2 x = vRel.xz; mat2 J = mat2(dFdx(x), dFdy(x)); vec2 s2, sl = waves(x, J, s2); vec3 V = normalize(-vRel);
  vec2 up = uWindDir, cr = vec2(-up.y, up.x);
  vec3 N = normalize(vec3(-sl.x, 1, -sl.y)), H = normalize(V + uSun);
  s2 += 1.35e-6;                                          // solar disc as extra normal variance: (0.00465 / 2)^2 / 4
  vec2 z = -H.xz / H.y - sl; vec2 zw = vec2(dot(z, up), dot(z, cr));
  float p = exp(-0.5 * dot(zw * zw, 1.0 / s2)) / (2.0 * PI * sqrt(s2.x * s2.y));
  float cv = max(0.02, dot(N, V)), F = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(V, H)), 5.0);
  vec3 sun = uSunE * F * p / (4.0 * cv * pow(H.y, 4.0));
  vec2 vh = normalize(V.xz + 1e-5); float sv = sqrt(dot(s2, vec2(pow(dot(vh, up), 2.0), pow(dot(vh, cr), 2.0))));
  o = vec4(sun, meanFresnel(cv, sv));
}
```

- The block omits the `1 + Lambda(V) + Lambda(L)` masking divisor. Add it, or glitter near the horizon at low sun is too bright.
- 3.9 ms at 1440p for 24 waves per pixel `[M]`: over budget. **Ship it as a bake:** two tiling 512^2 textures (tile 40 m and 640 m) holding slopes and second moments, regenerated each frame from 32 waves each, with mipmaps, about 0.5 ms total `[E]`. Or keep the analytic form and drop to 10 waves plus one baked detail texture.
- Look check `[M]`: at 100 m altitude resolved crests and glitter; at 1 km fine texture; at 10 km a smooth glitter patch of the same angular width. With only 24 waves and this narrow spread the crests are too parallel; widen to +/-1.2 rad and add a second swell train `[E]`.
- Break tiling by rotating the second tile by 37 deg and modulating wind with 2-10 km noise (U x 0.6 to 1.3). Those dark and bright patches are the main feature of real sea from altitude.
- At 100 m add sparkle: hash cells at 2 px, turn on with probability `p * cell area`, intensity energy-normalised, only where `s2` is mostly unresolved `[E]`.

### 4.4 Foam and wakes

- Whitecap coverage `W = 3.84e-6 * U^3.41`, a fraction, U at 10 m `[S:monahan]`. Gives 1.0 % at 10 m/s. Zero below about 3 m/s.
- Threshold a two-octave noise at its `1 - W` quantile when resolved. When unresolved, blend `albedo = mix(water, 0.5, W)` directly. Foam albedo about 0.5 averaged over patch age `[E]`. Stretch streaks along the wind above 10 m/s.
- Ship wake: Kelvin half-angle 19.47 deg (`asin(1/3)`), transverse wavelength `2*pi*v^2/g` = 68 m at 20 kt (10.3 m/s). Paint as a decal: turbulent centre strip 1-1.5 beam wide, `exp(-x/1.5 km)`, with **reduced** slope variance (x0.4, reads as smooth and bright or dark depending on the sun), plus foam in the first 5 ship lengths `[E]`.
- Low pass by the jet: rotor-wash style ruffling is only visible below about 30 m; raise `s2` in a 40 m strip behind the aircraft `[E]`.

## 5. Volumetric clouds

### 5.1 Budget and data

Precedents: base noise 128^3 RGBA (Perlin-Worley + 3 Worley), detail 32^3, 64-128 potential steps, 6 light samples, 1 of 16 pixels per frame, about 2 ms on console, 20 ms without reprojection `[S:nub15]`. Frostbite at half resolution with 16 samples: 1.6 ms at 1080p `[S:frost]`.

Here: 640 x 360 trace, 2x2 jitter into a 1280 x 720 history, depth-aware upsample to 1440p. Measured trace with 64 steps, 5 light taps `[M]`:

| Camera | 640 x 360 | 1280 x 720 |
|---|---|---|
| Below, looking up at horizon | 0.70 ms (96 steps: 0.85) | 1.58 ms (96: 2.0) |
| Inside the layer | 0.70 ms (0.83) | 1.75 ms (2.2) |
| Above, looking down | 1.10 ms (1.42) | 2.13 ms (3.0) |

Scattered cover only. Dense cover costs more and was not measured.

So 1280 x 720 without 2x2 reconstruction costs about 1 ms more and is affordable on M2 Pro. **Recommendation:** trace 1280 x 720 with plain temporal accumulation when inside or near cloud, where parallax breaks 2x2 reconstruction, and 640 x 360 with reconstruction otherwise. Do not go to 1/16: at 250 m/s near cloud smears.

### 5.2 Noise bake (compiled)

```glsl
precision highp float; precision highp int;
uvec3 pcg3(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 rnd(ivec3 c, int per) { return vec3(pcg3(uvec3(((c % per) + per) % per) + uvec3(per * 131))) / 4294967295.0; }
float worley(vec3 p, int per) {                          // 1 at feature points, tileable
  p *= float(per); ivec3 c = ivec3(floor(p)); vec3 f = fract(p); float m = 1.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 q = ivec3(i, j, k); vec3 d = vec3(q) + rnd(c + q, per) - f; m = min(m, dot(d, d)); }
  return 1.0 - sqrt(m);
}
float gnoise(vec3 p, int per) {
  p *= float(per); ivec3 c = ivec3(floor(p)); vec3 f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
  for (int n = 0; n < 8; n++) { ivec3 q = ivec3(n & 1, (n >> 1) & 1, n >> 2); vec3 fq = vec3(q);
    vec3 w = mix(1.0 - u, u, fq); r += w.x * w.y * w.z * dot(rnd(c + q, per) * 2.0 - 1.0, f - fq); }
  return r;
}
float remap(float x, float a, float b, float c, float d) { return c + (x - a) * (d - c) / (b - a); }
```

```glsl
uniform float uZ, uN; out vec4 o;                        // one z slice per draw, uZ = (slice + .5) / N
void main() {
  vec3 p = vec3(gl_FragCoord.xy / uN, uZ); float pn = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { pn += a * gnoise(p, 4 << i); a *= 0.5; }
  float w0 = worley(p, 4), w1 = worley(p, 8), w2 = worley(p, 16), w3 = worley(p, 32);
  float wf = w0 * 0.625 + w1 * 0.25 + w2 * 0.125;
  float pw = remap(clamp(pn * 1.2 + 0.5, 0.0, 1.0), 0.0, 1.0, wf, 1.0);   // Perlin dilated by Worley
  o = clamp(vec4(pw, w1 * 0.625 + w2 * 0.25 + w3 * 0.125, w2 * 0.75 + w3 * 0.25, w3), 0.0, 1.0);
}
```

128 slices take 29 ms, 84 ms the first time including compile `[M]`. The integer hash is the PCG3D construction `[S:pcg]`. Detail volume: same `worley`, periods 2/4/8, weights 0.625/0.25/0.125, 32^3.

Median of the base red channel is 0.757, with 5-95 % at 0.56-0.87 `[M]`. The weather mix used below has quantiles 0.655 / 0.712 / 0.759 / 0.800 / 0.848 at 5/25/50/75/95 % `[M]`. Set `uCover = (q50, q95)` for scattered, `(q25, q75)` for broken, `(0.4, 0.6)` for overcast. Coverage used as a raw threshold gave a solid deck at "50 %".

### 5.3 March (compiled)

```glsl
precision highp float; precision highp sampler3D;
#define PI 3.14159265359
uniform sampler3D tBase, tDetail; uniform sampler2D tBlue;
uniform vec3 uCam, uSun, uSunE, uAmbTop, uAmbBot, uWind; uniform mat3 uRay; uniform vec2 uRes, uLayer;  // km
uniform vec2 uCover; uniform float uSigma, uFrame, uTMax; uniform int uSteps;
layout(location = 0) out vec4 oL;                        // rgb in-scatter, a transmittance
layout(location = 1) out vec4 oD;                        // transmittance-weighted distance, first hit
const float RG = 6360.0;
float hAt(vec3 p) { vec2 q = p.xz; return p.y + dot(q, q) / (2.0 * RG); }        // altitude on a curved earth
float sat(float x) { return clamp(x, 0.0, 1.0); }
float dens(vec3 p, float lod, bool full) {
  float hn = (hAt(p) - uLayer.x) / (uLayer.y - uLayer.x); if (hn <= 0.0 || hn >= 1.0) return 0.0;
  vec3 q = p + uWind;
  float wx = textureLod(tBase, vec3(q.xz / 61.0, 0.37), 1.0).r * 0.65 + textureLod(tBase, vec3(q.zx / 23.0, 0.81), 1.0).r * 0.35;
  float cov = smoothstep(uCover.x, uCover.y, wx);                                 // weather map thresholds, see text
  float prof = sat(hn / 0.12) * sat((1.0 - hn) / (0.25 + 0.55 * cov));            // flat base, eroding top
  vec4 b = textureLod(tBase, q / 6.3, lod);
  float shape = b.r * 0.72 + b.g * 0.28, d = sat((shape - (1.0 - cov * prof)) / max(cov * prof, 1e-3));
  if (!full || d <= 0.0) return d * cov;
  float er = textureLod(tDetail, q / 0.83, lod).r; er = mix(er, 1.0 - er, sat(hn * 6.0)); // wispy base, billowy top
  return sat((d - er * 0.38) / (1.0 - er * 0.38)) * cov;
}
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }
float od(vec3 p, float j) {                              // optical depth to sun, 5 taps, geometric spacing
  float s = 0.0, t = 0.0, dt = 0.05;
  for (int i = 0; i < 5; i++) { s += dens(p + uSun * (t + dt * j), float(i) * 0.5, i < 2) * dt; t += dt; dt *= 2.0; }
  return s * uSigma;
}
vec2 shell(vec3 o, vec3 d) {                             // interval inside the layer, parabolic earth
  float a = dot(d.xz, d.xz) / (2.0 * RG), b = d.y + dot(o.xz, d.xz) / RG, h = hAt(o);
  vec2 r = vec2(1e9, -1e9); float t0 = 0.0, t1 = uTMax;
  // sample-free solve of a t^2 + b t + h = H for both boundaries
  float dB = b * b - 4.0 * a * (h - uLayer.x), dT = b * b - 4.0 * a * (h - uLayer.y);
  float A = max(a, 1e-9); vec2 B = dB > 0.0 ? (vec2(-b) + vec2(-1, 1) * sqrt(dB)) / (2.0 * A) : vec2(1e9);
  vec2 T = (vec2(-b) + vec2(-1, 1) * sqrt(max(dT, 0.0))) / (2.0 * A);
  if (dT <= 0.0) return vec2(1, 0);
  t0 = max(0.0, T.x); t1 = min(uTMax, T.y);
  if (dB > 0.0) { if (h < uLayer.x) t0 = max(t0, B.y); else if (B.x > 0.0) t1 = min(t1, B.x); else if (B.y > 0.0) t0 = max(t0, B.y); }
  return vec2(t0, t1);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes; vec3 dir = normalize(uRay * vec3(uv * 2.0 - 1.0, 1));
  vec2 I = shell(uCam, dir); vec3 L = vec3(0); float T = 1.0, wd = 0.0, ws = 0.0, first = uTMax;
  if (I.y > I.x) {
    float j = fract(texelFetch(tBlue, ivec2(gl_FragCoord.xy) & 63, 0).r + uFrame * 0.61803399);
    float c = dot(dir, uSun), len = I.y - I.x, fine = clamp(len / float(uSteps), 0.04, 0.6), t = I.x + j * fine; int miss = 4;
    for (int i = 0; i < uSteps; i++) {
      if (t > I.y || T < 0.01) break;
      vec3 p = uCam + dir * t; float lod = clamp(log2(t * 0.02 + 1.0), 0.0, 4.0);
      float st = fine * (1.0 + t * 0.012);
      if (miss >= 4) { if (dens(p, lod + 1.0, false) <= 0.0) { t += st * 2.0; continue; } miss = 0; t = max(I.x, t - st); continue; }
      float d = dens(p, lod, true);
      if (d <= 0.0) { miss++; t += st; continue; }
      miss = 0; first = min(first, t);
      float e = d * uSigma, tau = od(p, j), a = 1.0, b = 1.0, g = 1.0; vec3 S = vec3(0);
      for (int o = 0; o < 3; o++) {                      // Wrenninge octaves, a <= b conserves energy
        S += uSunE * a * exp(-tau * b) * mix(hg(c, 0.8 * g), hg(c, -0.3 * g), 0.35); a *= 0.5; b *= 0.5; g *= 0.5; }
      S *= 1.0 - 0.6 * exp(-e * 0.6) * sat(0.5 - 0.5 * c);                      // powder: only looking down-sun
      float hn = sat((hAt(p) - uLayer.x) / (uLayer.y - uLayer.x));
      S += mix(uAmbBot, uAmbTop, hn) * 0.25 / PI * (0.4 + 0.6 * hn);
      float tr = exp(-e * st); L += T * S * (1.0 - tr); wd += T * t; ws += T; T *= tr; t += st;
    }
  }
  oL = vec4(L, T); oD = vec4(ws > 0.0 ? wd / ws : uTMax, first, 0, 0);
}
```

How it works:

- **Energy-conserving step** `L += T * S * (1 - exp(-sigma*dt))` (S already divided by extinction, albedo 1). Frostbite needed 21 samples with it and 512 without `[S:frost]`.
- **Multi-scatter octaves** `[S:frost]`: scattering x a^n, extinction x b^n, phase eccentricity x c^n, with a <= b. Here a = b = c = 0.5, N = 3.
- **Dual-lobe HG** `mix(HG(0.8), HG(-0.3), 0.35)` `[E]`; the form is `[S:frost]`.
- **Beer-powder** darkens low-density edges and only when the sun is behind the viewer. With three octaves keep it at 0.6 or below or edges go grey `[E]`.
- Coarse steps of 2x until the cheap density is non-zero, then step back and refine; return to coarse after 4 misses. Same scheme as `[S:nub15]`. Step growth matters: `1 + 0.03 t` with 3x coarse steps tore distant clouds into horizontal dashes; `1 + 0.012 t` with 2x removed most of them for about 0.2 ms `[M]`. A few remain within 2 deg of the horizon; hide them with aerial perspective.
- `uSigma` 25 /km is a visual value. Real cumulus is about 50-100 /km `[E]`.
- With `uSunE` matching E_sun, a thick lit cloud should approach albedo 0.7-0.8 of a white card. The three octaves lose energy and the test images read grey. Scaling `uSunE` by 2.5 gave white tops `[M]` (visual); shaded sides and bases stayed too dark, so raise `uAmbTop`/`uAmbBot` by about the same factor `[E]`.
- Replace white noise in `tBlue` with a real blue-noise tile (void-and-cluster at load, 64^2). White noise gave visible grain in single frames; averaging 16 jittered frames removed it `[M]`.

### 5.4 Temporal resolve (compiled)

```glsl
precision highp float;
uniform sampler2D tCur, tCurD, tHist; uniform mat4 uPrevVP; uniform vec3 uCamDelta; uniform mat3 uRay;
uniform vec2 uRes, uLow, uJit; uniform float uReset, uSpeedBlend;   // uJit: this frame's 2x2 cell, in hi-res pixels {0,1}
layout(location = 0) out vec4 o;
void main() {
  vec2 px = gl_FragCoord.xy, uv = px / uRes; ivec2 lo = ivec2(floor(px)) / 2, mx = ivec2(uLow) - 1;
  bool fresh = all(equal(ivec2(floor(px)) - lo * 2, ivec2(uJit)));
  vec4 m1 = vec4(0), m2 = vec4(0), c = texelFetch(tCur, min(lo, mx), 0); float dn = 1e9;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 q = clamp(lo + ivec2(i, j), ivec2(0), mx); vec4 s = texelFetch(tCur, q, 0);
    m1 += s; m2 += s * s; dn = min(dn, texelFetch(tCurD, q, 0).r); }
  m1 /= 9.0; vec4 sd = sqrt(max(vec4(0), m2 / 9.0 - m1 * m1));
  vec3 dir = normalize(uRay * vec3(uv * 2.0 - 1.0, 1));              // camera-relative world position of the cloud
  vec4 q = uPrevVP * vec4(dir * dn + uCamDelta, 1); vec2 pu = q.xy / q.w * 0.5 + 0.5;  // uCamDelta = cam - prevCam
  bool ok = q.w > 0.0 && all(greaterThan(pu, vec2(0))) && all(lessThan(pu, vec2(1))) && uReset < 0.5;
  vec4 smoothCur = texture(tCur, (px - 0.5 - uJit + 0.5 * 2.0) / (2.0 * uLow));
  if (!ok) { o = smoothCur; return; }                                // disocclusion: blurred current, never black
  vec4 h = texture(tHist, pu), e = 1.25 * sd + 0.004; h = clamp(h, m1 - e, m1 + e);
  float w = fresh ? mix(0.35, 0.8, uSpeedBlend) : mix(0.04, 0.25, uSpeedBlend);
  o = mix(h, fresh ? c : smoothCur, w);
}
```

- **The trace must be jittered to match.** `cloud.glsl` shoots through low-res texel centres. For 2x2 cell `uJit` add NDC offset `o = (uJit - 0.5) / uLow` by passing `uRay` with third column `c2 + c0*o.x + c1*o.y`. Cycle `uJit` through (0,0), (1,1), (1,0), (0,1). Not tested under camera motion.
- `uPrevVP` is the previous view-projection **without** camera translation. `uCamDelta` carries the motion as a small JS-double difference.
- Reproject with the transmittance-weighted distance `[S:frost]`, using the 3x3 minimum so near edges win.
- Reject: off-screen, behind camera, teleport (`uReset`). Clip: neighbourhood mean +/- 1.25 sigma. On rejection show the bilinear current frame, never black and never raw noise.
- Raise `uSpeedBlend` with `speed * dt / distance`. Inside cloud set it to 1 and rely on 1280 x 720.
- Upsample to 1440p: 4-tap bilinear weights times `1/(1e-3 + abs(zc - z_i)/z)` against world depth, choosing the nearest-depth texel when all weights are small. Clamp cloud distance to scene depth so ridges cut clouds cleanly.
- Apply aerial perspective once per pixel at the weighted cloud distance `[S:frost]`.

### 5.5 Flying through cloud

- Start at t = 0 when inside and use a 40 m minimum step.
- **Near fog:** average density in a 60 m sphere (4 taps on the CPU copy or a 1 x 1 GPU probe) drives a screen-space veil that also covers nearby wingtips. Real in-cloud visibility is 20-100 m `[E]`.
- **Wisps:** 48 camera-facing noise cards streaming at airspeed within 150 m, opacity from the same probe. They sell speed far better than the volume does `[E]`.
- Airframe buffet, a lightness jump of about +0.7 EV in thin top layers, and droplets streaking on the canopy for 1-2 s after exit `[E]`.
- In IR, cloud closes completely. The DAS picture goes to a flat grey at cloud temperature; do not let it see through.

### 5.6 Cloud shadows

512^2 map over 80 km, projected along the sun, 8 density taps, store `exp(-tau)`. Sample in terrain, ocean and the aerial-perspective march. Baking to a transmittance map and projecting it is the Frostbite approach `[S:frost]`. Without this layer clouds look pasted on.

## 6. Infrared

### 6.1 Radiometry

Public sources agree on six fixed IR cameras of about 95 deg each `[S:das]`; the band is only weakly documented (forum-level) as mid-wave. Pixel count is not publicly confirmed. So: default to MWIR behaviour, keep a LWIR switch, and do not claim either in UI text.

Band radiance, computed from Planck's law (c2 = 14388 um K), relative to 300 K:

| T (K) | 185 | 220 | 250 | 273 | 288 | 300 | 320 | 340 | 400 | 600 | 900 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| MWIR 3.6-4.9 um | 0.0013 | 0.020 | 0.116 | 0.343 | 0.636 | 1 | 1.98 | 3.61 | 15.5 | 255 | 1740 |
| LWIR 8-12 um | 0.051 | 0.173 | 0.378 | 0.617 | 0.815 | 1 | 1.36 | 1.79 | 3.47 | 12.9 | 33.7 |

Shader form: `B(T) = (T/300)^n`, with n = 10.9 (MWIR) or 4.9 (LWIR), the local slopes of those integrals. Valid 250-340 K. For hot parts store radiance directly from the table. Absolute at 300 K: 1.52 (MWIR) and 38.5 (LWIR) W/m^2/sr.

Pixel radiance:

`L = tau * [ eps*B(Ts) + (1-eps)*L_sky(R) + L_solar ] + (1 - tau) * B(T_air_path)`

- `L_solar` matters only in MWIR. In-band sun is about 10 W/m^2 (5778 K blackbody, computed), so a 10 %-reflective sunlit surface gains about 15 % radiance, or +4 K apparent. In LWIR the gain is under 0.1 %. Consequence: MWIR sea shows a hot **glint path** by day; LWIR does not.
- Clouds in MWIR sun: tops add up to about 0.3 to 0.6 relative units and can look white `[E]`.

### 6.2 Surface temperatures

Emissivity 8-14 um `[S:emis]`: water 0.98-0.99, live vegetation 0.96-0.99, wet snow 0.98-0.99, dry snow 0.85-0.90, asphalt 0.96, concrete 0.92-0.97, granite 0.77-0.87, dry soil 0.92-0.94, polished aluminium 0.04-0.06, long-weathered aluminium 0.9, anodised 0.55-0.95.

Anchors: asphalt 59 C and concrete tile 56 C at about 35 C air; leaves -1 to +4 K from air; sunlit grass 0-3 K below air `[S:pave]`; lawn 5-7 K below air by late evening `[S:pave]`. Water keeps a nearly flat 24 h curve and swaps contrast with land around dawn and dusk `[S:unbc]`.

Offsets from local air temperature, K. Day = clear, 14:00. Night = clear, 03:00. All `[E]` shaped by the anchors:

| Surface | Day | Night | Notes |
|---|---|---|---|
| Sea (288 K absolute) | -5 to -8 | +3 to +6 | fixed temperature, not an offset |
| Lake, river | -6 | +5 | brightest natural feature at night |
| Conifer forest | 0 to +2 | 0 to +1 | canopy tracks air |
| Grass, crops | +2 to +6 | -5 | cold at night |
| Bare soil | +15 | -4 | |
| Rock, sun-facing | +18 | +3 | aspect-dependent, slow cooling |
| Rock, shaded | -2 | +1 | |
| Snow | min(0 C, air) | -8 to -12 | looks cold in both |
| Asphalt | +24 | +5 | |
| Concrete runway | +18 | +4 | |
| Building walls, roofs | +12 | +2; windows and vents +6 | |
| Parked vehicle, metal roof | +25 | -6; engine +40 if run | low-emissivity roofs mirror cold sky |
| Ship hull / funnel | +8 / +80 | +4 / +80 | |

Air temperature falls 6.5 K/km to 216.65 K at 11 km (standard atmosphere). Use the local value, so summits go dark.

**Sun history:** drive the day term by `max(0, dot(n, sun 1.5 h ago)) * bakedShadow`. Shadows of clouds and ridges then linger after the shade has moved, which is one of the strongest "this is thermal" cues. Between dawn and dusk crossover blend day and night columns through a point of near-zero land/water contrast.

### 6.3 Sea angular behaviour

Flat-water emissivity from Fresnel, unpolarised (computed; n = 1.33 MWIR / 1.2 LWIR):

| Incidence | 0 | 40 | 60 | 70 | 80 | 85 | 88 deg |
|---|---|---|---|---|---|---|---|
| MWIR | 0.98 | 0.98 | 0.94 | 0.87 | 0.65 | 0.42 | 0.20 |
| LWIR | 0.99 | 0.99 | 0.97 | 0.91 | 0.71 | 0.47 | 0.23 |

Measured rough sea at 55 deg: 0.97 at 9 um, 0.98 at 11 um `[S:seaem]`. Use `eps = 1 - meanFresnel(cv, sv)` from section 4 with the 0.02 base; roughness flattens the grazing drop. The far sea therefore reflects the low sky and darkens slightly before path radiance lifts it to air temperature at the horizon. Waves show at 100 m as 1-3 K streaks `[E]`.

### 6.4 Sky and cloud

- Clear sky is coldest at zenith and approaches surface air temperature at the horizon `[S:ircc]`. Published fit `[S:ircc]`: `T(z) = (T65 - a) * (z/65)^b + a`, z = zenith angle in deg, a = zenith temperature. Coefficients are fitted per scene. Start with a = 235 K, T65 = 252 K, b = 2.5 for a mid-latitude summer sea-level LWIR sky `[E]`, and clamp to air temperature near 90 deg.
- From 10 km looking up: about 185-200 K, effectively black `[E]`. Looking level there: about 220 K.
- **Clouds** radiate near the air temperature at the visible height, emissivity about 1 when tau > 3 `[E]`. Low cloud against sky: bright. The same cloud from above against warm ground: dark. Cirrus: slightly brighter than clear sky.
- A cloud test in ground cameras: thick low cloud reads at least 6.5 K above the clear-sky model `[S:ircc]`.

### 6.5 Aircraft and exhaust

- Skin: recovery temperature `T_r = T_air * (1 + 0.89 * 0.2 * M^2)` (turbulent, r = Pr^(1/3)). Computed at 223 K air: Mach 0.8 gives 248 K, 0.9 gives 255 K, 1.2 gives 280 K, 1.6 gives 324 K. Real skin is a little cooler. Leading edges and nose are hottest.
- Nozzle interior, military power: 700-900 K `[E]`, off the top of the display range; clip and bloom.
- Plume: CO2 emission near 4.3 um dominates the MWIR plume, but air absorbs the band centre, leaving the edges at range `[S:mahu]`. So draw the plume strongly in MWIR within about 5 km, fading to 20 % at 20 km, and at 10-15 % strength in LWIR `[E]`. Dry length about 6-10 nozzle diameters, afterburner 15-25 with shock cells `[E]`.
- Own-ship: exhaust glow at the lower rear edge of the DAS sphere, and warm wing leading edges.
- Fires, flares, missile motors: radiance over 1000x; add blooming and a 3-frame decay.

### 6.6 Path radiance

`tau = exp(-k0 * integral)`, with density scale height 2.5 km (water vapour dominated) `[E]`:

- k0 at sea level per km `[E]`: MWIR 0.12 dry, 0.25 humid; LWIR 0.10 dry, 0.45 humid.
- Published band averages for one modelled condition are far more opaque: 3-5 um tau 0.40 at 1 km and 0.027 at 5 km; 8-14 um tau 0.30 and 0.010 `[S:metu]`. The implied k falls with range (0.92 to 0.68 /km in MWIR), so a single exponential fits poorly. Optional: `tau = exp(-k0 * R^0.85)`.
- Humidity favours MWIR; moderate haze and fog favour LWIR `[S:drdo]` `[S:kth]`.

Visual result: contrast washes to a uniform mid-grey at the horizon, and the **horizon line itself is the brightest band of the sky and the dullest band of the ground**.

### 6.7 MRT heat channel

RG16F attachment 1:

- `.r` = **radiance leaving the surface**, `eps*B(Ts) + (1-eps)*Lsky(R) + solar`, in 300 K-relative units. Not temperature: MSAA resolve and additive blending are linear in radiance.
- `.g` = distance in km, or drop it and use the resolved depth texture. A resolved average of distance is wrong at silhouettes, so prefer depth; then the attachment can be R16F (tested `[M]`).

IR resolve (compiled; samples distance in km):

```glsl
precision highp float;
uniform sampler2D tHeat, tDist, tBlue; uniform vec2 uRes, uGain; uniform float uTair, uHcam, uK0, uFrame; uniform mat3 uRay; out vec4 o;
const float NB = 10.9;                                   // MWIR 3.6-4.9 um; use 4.9 for LWIR 8-12 um
float B(float T) { return pow(max(T, 1.0) / 300.0, NB); }          // relative band radiance
float h11(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float airT(float h) { return max(216.65, uTair - 6.5 * h); }       // h in km
float skyL(float h, float s) {                                     // s = sin(elevation)
  float w = exp(-max(h, 0.0) / 2.5), zen = B(mix(185.0, 250.0, w)), hor = B(airT(h));
  return mix(zen, hor, pow(clamp(1.0 - max(s, 0.0), 0.0, 1.0), mix(14.0, 4.5, w)));
}
void main() {
  vec2 det = floor(gl_FragCoord.xy / uRes * vec2(1280, 1024));     // detector grid of one aperture
  vec2 uv = (det + 0.5) / vec2(1280, 1024); vec4 s = vec4(0); const vec2 O = vec2(0.35);
  for (int k = 0; k < 4; k++) s += 0.25 * texture(tHeat, uv + (vec2(k & 1, k >> 1) - 0.5) * 2.0 * O / vec2(1280, 1024)); // aperture blur
  float d = texture(tDist, uv).r; vec3 dir = normalize(uRay * vec3(uv * 2.0 - 1.0, 1));   // d in km
  float L; if (d > 900.0) L = skyL(uHcam, dir.y);
  else { float dz = dir.y * d, H = 2.5, x = -dz / H, c = abs(x) < 1e-3 ? 1.0 : (exp(x) - 1.0) / x;  // exponential-atmosphere path
         float tau = exp(-uK0 * exp(-uHcam / H) * c * d); L = tau * s.r + (1.0 - tau) * B(airT(uHcam + 0.5 * dz)); }
  float fr = floor(uFrame); L += (h11(det + fr * 1.37) + h11(det + fr * 2.11 + 7.0) - 1.0) * 0.0016
       + (h11(vec2(det.x, 3.0)) - 0.5) * 0.0008 + (h11(det * 1.7 + 11.0) - 0.5) * 0.0008;     // temporal, column, residual fixed pattern
  float g = clamp((L - uGain.x) / (uGain.y - uGain.x), 0.0, 1.0); o = vec4(vec3(g), 1);
}
```

Test pattern check `[M]`, 3 km altitude, k0 0.12: 293/308 K tiles separate clearly near the camera and fade to uniform grey at the horizon, 287 K sea is darker than land, and the sky falls to black about 15-20 deg up. At the horizon line the sky was slightly darker than the ground; blend `skyL` to `B(airT)` of the lowest path over the first 0.5 deg `[E]`.

### 6.8 Sensor and display `[E]` unless tagged

- Cooled detectors reach about 5-20 mK noise-equivalent temperature `[S:netd]`. At 300 K that is 0.02-0.07 % of radiance: invisible after AGC over a wide scene, visible over a uniform sea. Scale noise by `1/(gain span)`, not by a fixed grey amount. The constants in the shader are exaggerated about 3x for readability.
- Order: optics blur (about 0.7 px sigma) -> detector sampling -> fixed pattern and column noise -> temporal noise -> AGC -> sharpening halo -> 8-bit -> display phosphor.
- **AGC:** render L to 64 x 64, take 2 % and 98 % quantiles (async readback, or the mip mean +/- 2.2 sigma on GPU), low-pass over 0.7 s, span at least 6 K equivalent. Horizon in view makes the ground compress: this is right, keep it. Blend 30 % local contrast (subtract a 1/16-res blur) to mimic plateau equalisation.
- Six apertures: cube-like layout with +/-1 % gain offsets and a 1.5 deg feathered seam. A barely visible seam adds credibility; a sharp one looks like a bug.
- Latency: hold the IR camera pose 1-2 frames old while symbology is current, so video swims slightly in fast head motion. Offer an off switch for comfort.
- Polarity: white-hot default. Mapped to monochrome green on the visor.

## 7. Post and visor

### 7.1 Exposure

- 64 x 64 `log2(max(L, 1e-5))` into R16F, centre-weighted Gaussian (sigma 0.35 of height), then mip to 1 x 1. Mask out cockpit with weight 0.3 so looking into the footwell does not blow out the sky completely `[E]`.
- `E = 0.18 / exp2(avg)`, clamped to the scene's EV range. Adapt `E += (E_target - E) * (1 - exp(-dt*k))`, k = 3 /s to bright, 0.8 /s to dark `[E]`. Ping-pong a 1 x 1 target. No CPU readback.
- **Key compensation:** `EV_out = 0.6 * EV_scene` rather than full adaptation, so night stays night `[E]`.

### 7.2 Bloom

Jimenez pyramid, no threshold, blend about 0.04, luma-weighted average on the first downsample only, 3 x 3 tent on the way up `[S:jim]`. 6 levels from 1280 x 720: 0.525 ms `[M]`. Downsample (compiled):

```glsl
precision highp float; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst; in vec2 vUv; out vec4 o;
vec3 s(float x, float y) { return textureLod(tSrc, vUv + vec2(x, y) * uTexel, 0.0).rgb; }
float w(vec3 c) { return 1.0 / (1.0 + uFirst * max(c.r, max(c.g, c.b))); }          // Karis weight on level 0 only
void main() {
  vec3 a=s(-2.,2.),b=s(0.,2.),c=s(2.,2.),d=s(-2.,0.),e=s(0.,0.),f=s(2.,0.),g=s(-2.,-2.),h=s(0.,-2.),i=s(2.,-2.);
  vec3 j=s(-1.,1.),k=s(1.,1.),l=s(-1.,-1.),m=s(1.,-1.);
  vec3 q0=(j+k+l+m)*.25,q1=(a+b+d+e)*.25,q2=(b+c+e+f)*.25,q3=(d+e+g+h)*.25,q4=(e+f+h+i)*.25;
  float w0=.5*w(q0),w1=.125*w(q1),w2=.125*w(q2),w3=.125*w(q3),w4=.125*w(q4);
  o = vec4(min(vec3(6.0e4), (q0*w0+q1*w1+q2*w2+q3*w3+q4*w4)/(w0+w1+w2+w3+w4)), 1);
}
```

Upsample: tent weights 4/2/1 over 16, additive blend into the next finer mip with weight 0.6 `[E]`. Use separate targets per level: with one mipped texture you sample and render the same texture, and three cannot restrict `TEXTURE_BASE_LEVEL` for you.

### 7.3 Tone mapping

Use **AgX** for the outside scene. Bright sun and afterburner go to white without the hue skew of the ACES fit. three's version spans -12.47 to +4.03 log2 units `[T: shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js]`, so linear 16.3 is display white. It is low in contrast; add a small S-curve or `pow(c, 1.1)` before the matrix out `[E]`. three's ACES divides exposure by 0.6 `[T: same file]`, so switching operators changes brightness by 1.67x.

**Do not tone-map symbology with the scene.** Add it after exposure (as below), or a bright sky will shift its green towards white. That is partly realistic: clip the sum, not the hue.

### 7.4 Final composite (compiled)

```glsl
precision highp float;
uniform sampler2D tHdr, tBloom, tExp, tSym, tDas, tDasMask; uniform float uTv, uSymNits, uDasGain, uBloom, uFrame; in vec2 vUv; out vec4 o;
#include <tonemapping_pars_fragment>                                 // declares uniform toneMappingExposure and saturate(); keep exposure at 1
// sRGBTransferOETF already comes from the ShaderMaterial prefix: including colorspace_pars_fragment again is a redefinition error
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 q = vUv * 2.0 - 1.0; float r2 = dot(q, q);
  vec3 c = mix(texture(tHdr, vUv).rgb, texture(tBloom, vUv).rgb, uBloom) * uTv;     // outside world and cockpit through the visor
  float das = texture(tDas, vUv).r * texture(tDasMask, vUv).r, sym = texture(tSym, vUv).r;
  float E = texelFetch(tExp, ivec2(0), 0).r;
  vec3 disp = vec3(0.10, 1.0, 0.16) * (das * uDasGain + sym * uSymNits); // display light ADDS; it can never darken the scene
  c = c * E + disp;                                                  // display brightness is specified after eye adaptation
  c *= 1.0 - 0.18 * r2 * r2;
  c = AgXToneMapping(c); c = sRGBTransferOETF(vec4(c, 1)).rgb;
  o = vec4(c + (ign(gl_FragCoord.xy + 5.588 * mod(uFrame, 64.0)) - 0.5) / 255.0, 1);
}
```

### 7.5 Lens, canopy and visor `[E]`

The viewer is an eye, not a camera. No anamorphic flares, no hexagonal ghosts, no chromatic aberration on the world.

- **Eye glare:** bloom plus a faint 6-8 arm starburst on the sun only, radius 3 deg, slightly rotating with head roll.
- **Canopy:** one faint reflection of the panel (cockpit render flipped, x0.02, blurred), micro-scratches that light up in a circle around the sun (`pow(dot(V, S), 200)` times a radial scratch texture), slight gold tint `T = (0.86, 0.84, 0.78)`.
- **Visor:** transmittance 0.7 clear or 0.15 dark; edge vignette 18 %; when the sun is within 25 deg, veiling glare of 0.5-2 % of E_sun lifts blacks.
- **Display optics:** two projected images. Symbology line core 1.2 px plus a 6 px halo at 6 %; a ghost offset 0.25 deg at 1.5 %; luminance falls 20 % to the edge of the display field; a soft 1.5 deg fade at the border, never a hard rectangle. Green peak near 530 nm: linear sRGB about (0.10, 1.0, 0.16).
- **Black level:** the display cannot draw black. In the dark cockpit a DAS image with raised blacks gives the faint green glow pilots describe; add 0.5 % of peak over the whole display field at night.
- **Binocular cue:** offset the two eye images by 0.1-0.2 px with a 3-frame wobble only if it survives a taste test.

## 8. three.js 0.187 gotchas

### 8.1 MRT

- `new WebGLRenderTarget(w, h, { count: 2, samples: 4, type: HalfFloatType })`. Options apply to **all** textures `[T: ../core/RenderTarget.js _setTextureOptions]`. Change per-attachment format after construction and before first use: `rt.textures[1].format = RedFormat`. RGBA16F + R16F at 4x MSAA with float depth: no GL errors `[M]`.
- **Every material drawn into a 2-attachment target must write both outputs.** Unpatched `MeshStandardMaterial` and a plain `ShaderMaterial` using `gl_FragColor` both raised `INVALID_OPERATION` (0x502) and drew nothing `[M]`. The WebGL 2 spec requires that error when an enabled draw buffer has no matching output `[S:webgl2]`. This includes sprites, points, lines, helpers and post quads.
- **Clears hit both attachments with the same colour.** With `scene.background = 0x336699` the heat channel came back as 0.033, the background's linear red `[M]`. Leave `scene.background` null, clear to 0, and draw the sky as a full-screen triangle that writes heat. Or call `gl.clearBufferfv(gl.COLOR, 1, [...])` right after `renderer.clear()`.
- Blending state is shared by both attachments. Additive plumes add in heat too (wanted). Alpha-blended glass also blends heat, using **output 1's own alpha**, so write `gHeat.a` deliberately. `OES_draw_buffers_indexed` exists here `[M]` but three never uses it.
- `drawBuffers` is set per framebuffer from `textures.length` `[T: webgl/WebGLState.js:513]`. There is no public way to mask one attachment.
- MSAA resolve blits once per attachment, and every blit includes the depth bit when `resolveDepthBuffer` is true `[T: webgl/WebGLTextures.js:2382-2403]`. Set `resolveDepthBuffer: false` where depth is not sampled.
- The resolve runs at the end of **every** `renderer.render()` into that target `[T: WebGLRenderer.js:1811]`. Three `render()` calls into one MSAA target means three resolves. Put the world in one scene and one call.
- Samples are clamped to `MAX_SAMPLES` = 4 `[T: webgl/WebGLTextures.js:2461]` `[M]`.

### 8.2 Patching built-in materials for heat (tested)

Built-ins compile as GLSL 300 es with `layout(location = 0) out highp vec4 pc_fragColor` injected in the prefix, and `gl_FragColor` defined to it `[T: webgl/WebGLProgram.js, GLSL 3.0 conversion block]`. So a second output at location 1 can simply be declared:

```js
export function addHeat(material, heat) {
  const u = material.userData.heat = { value: heat };          // radiance relative to 300 K
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeat = u;
    shader.fragmentShader =
      'layout(location = 1) out highp vec4 gHeat;\nuniform float uHeat;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>',
        '#include <opaque_fragment>\n\tgHeat = vec4(uHeat, 0.0, 0.0, 1.0);');
  };
  material.customProgramCacheKey = () => 'heat-v1';            // bump when the injected text changes
  return material;
}
```

Verified on `MeshPhysicalMaterial` and `MeshStandardMaterial` in one scene: heat 7.5 and 2.25 read back exactly `[M]`.

- Default `customProgramCacheKey()` returns `onBeforeCompile.toString()` `[T: ../materials/Material.js:544]`. Two closures with identical text but different captured strings share one program: the second material silently gets the first one's shader. Set the key explicitly.
- `opaque_fragment` is the right anchor: it assigns `gl_FragColor` from `outgoingLight`. `tonemapping_fragment` and `colorspace_fragment` follow it `[T: shaders/ShaderLib/meshphysical.glsl.js]`, so location 1 is never tone-mapped or encoded. `diffuseColor`, `normal`, `roughnessFactor`, `vViewPosition` are in scope there.
- `clone()` does not carry the patch safely: re-run `addHeat` on clones.
- **The materials patched this way cannot render to a single-attachment target without care:** extra outputs with no buffer are legal, so shadow or thumbnail passes are fine. The reverse (8.1) is not.
- `transmission > 0` triggers an extra full scene render into three's own single-attachment target with `samples = max(4, ...)` `[T: WebGLRenderer.js:2029-2033]`. Use plain alpha blending for canopy glass.

### 8.3 ShaderMaterial and RawShaderMaterial

- `ShaderMaterial` always gets `#version 300 es`. With `glslVersion: GLSL3` three omits its own output, so declare `layout(location=0) out vec4 ...` yourself. Without it, `gl_FragColor` works and location 0 is taken.
- `RawShaderMaterial` gets no prefix except defines; `glslVersion: GLSL3` adds the version line. `#include` chunks still resolve in it.
- `ShaderMaterial`'s prefix already contains `colorspace_pars_fragment`. Including it again is a redefinition error, hit in testing `[M]`. `tonemapping_pars_fragment` is only pre-included when tone mapping is active for that draw; it declares `toneMappingExposure` and `saturate`, so do not declare them yourself.
- The renderer writes its own `toneMappingExposure` to any program that has the uniform `[T: WebGLRenderer.js:2762]`. Keep `renderer.toneMappingExposure = 1`.
- Full-screen passes: `depthTest: false, depthWrite: false, blending: NoBlending`, `frustumCulled = false`, and `renderer.autoClear = false`.

### 8.4 Colour management

- Rendering to any non-XR target uses the **linear working space** and **no tone mapping**; both apply only when the target is null (the canvas) `[T: webgl/WebGLPrograms.js:179-217]`. HDR targets therefore need no special flags.
- In your own final `ShaderMaterial` nothing is applied unless you include the chunks. Encode sRGB exactly once.
- `Color` hex values are converted from sRGB to linear on construction. Pass raw linear albedo with `new Color().setRGB(r, g, b)`.
- `DataTexture` defaults to `NoColorSpace`: right for masks and noise. sRGB-tagged textures must be RGBA8 `[T: webgl/WebGLTextures.js verifyColorSpace]`.
- 0.187 also has a built-in HDR path: `outputBufferType: HalfFloatType` plus `renderer.setEffects([...])` `[T: WebGLRenderer.js:85, 749]`. Its scene target is single-attachment, so it does not fit the DAS design. Leave `outputBufferType` at its default.

### 8.5 3D textures

- `new WebGL3DRenderTarget(w, h, d, opts)`, then per slice `renderer.setRenderTarget(rt, z)`; the second argument is the layer `[T: WebGLRenderer.js:3104-3112]`. Tested `[M]`.
- Passing `wrapR` in options logs `property 'wrapR' does not exist`: the base constructor first applies options to a 2D `Texture` `[M]`. Set `rt.texture.wrapR = RepeatWrapping` afterwards.
- **Mipmaps regenerate after every slice** if `generateMipmaps` is true, because `updateRenderTargetMipmap` runs at the end of each `render()` `[T: WebGLRenderer.js:1815]`. Bake with it false and set it true only for the last slice. Use a mip min filter from the start. Tested: LOD 4 returns filtered values `[M]`.
- 3D targets have exactly one texture. For two volumes in one pass use an atlas.
- Declare `precision highp sampler3D;` in raw shaders.
- `DataTexture` / `Data3DTexture` need `needsUpdate = true` after filling. Both already default to `unpackAlignment = 1` `[T: ../textures/DataTexture.js:81, Data3DTexture.js:106]`.

### 8.6 Readback

- `await renderer.readRenderTargetPixelsAsync(rt, x, y, w, h, buffer, faceIndex, textureIndex)`: pixel-pack buffer plus fence, polled about every 4 ms `[T: WebGLRenderer.js:3245-3340]`. `textureIndex` selects the MRT attachment.
- R32F (`RedFormat`), RG16F, RGBA16F and RGBA32F all read back correctly here `[M]`. three throws if the format is neither RGBA nor the implementation's preferred one `[T: webgl/WebGLCapabilities.js textureFormatReadable]`; RGBA is the portable choice.
- Half-float buffers are `Uint16Array`; decode with `DataUtils.fromHalfFloat`.
- Out-of-bounds rectangles throw. Do not issue a new request while one is pending, or buffers pile up.

### 8.7 Compile hitches

- **Set the render target first.** The program key includes output colour space and tone mapping, both derived from the current target. `compileAsync` with the canvas bound, then rendering to an HDR target, compiled a **second** program on first draw `[M]` (program count 5 -> 6 -> 7).

```js
renderer.setRenderTarget(rtWorld);
await renderer.compileAsync(worldScene, camera);
renderer.setRenderTarget(null);
```

- `compileAsync` uses `traverseVisible` for lights but `traverse` for meshes, so hidden meshes are compiled too `[T: WebGLRenderer.js compile()]`. Light count, shadows, fog and environment change the key: compile with the final light set, and never add or remove lights at runtime. Fade intensity instead.
- Cloud shader: synchronous first `render()` 4.4 ms; `compileAsync` 0.3 ms on the main thread and 12.6 ms wall time, then 0.4 ms `[M]`. Metal still builds the pipeline state at first draw (about 2 ms `[M]`), so after compiling, draw each material once into a 4 x 4 target of the **same formats and sample count** behind the loading screen.
- Shadow depth materials and full-screen quads are not in your scene graph: warm them by hand.
- `renderer.debug.checkShaderErrors = false` in production; it avoids synchronous log queries at first use `[T: webgl/WebGLProgram.js onFirstUse]`.
- Loops with constant bounds compile faster and run faster. Avoid `#pragma unroll_loop` in big shaders.

### 8.8 Packaging

- The npm package ships `build/three.module.js` (659 kB) plus `build/three.core.js` (1475 kB) and **no `.min.js` files** `[M]`. Bundle and minify yourself (esbuild `--bundle --minify --format=iife`), then inline. Escape `</script` in the output.
- Do not import from `three/webgpu` or `three/tsl`; they add megabytes.
- `SunLight` with cascaded shadows is available at `three/addons/lights/SunLight.js`. Not evaluated here; section 3.5 avoids needing it.

## 9. Render targets and memory at 1440p

| Target | Format | MB |
|---|---|---|
| World colour, 4x + resolve | RGBA16F | 118 + 29.5 |
| World heat, 4x + resolve | RG16F | 59 + 14.7 |
| World depth, 4x + resolve | D32F | 59 + 14.7 |
| Cockpit colour + depth, 4x + resolve | RGBA16F + D32F | 177 + 29.5 |
| Clouds: trace x2, history x2 | RGBA16F | 3.7 + 14.7 |
| Bloom chain | RGBA16F | 9.8 |
| Terrain 2048^2 height, normal/variance, light | R32F, RGBA16F, RG8 + mips | 22 + 45 + 11 |
| Noise 128^3 | RGBA8 + mips | 9.6 |
| **Total** | | **about 620** |

Computed from pixel counts (3.69 M pixels). To cut: share one MSAA colour and depth buffer between world and cockpit by rendering, resolving and re-clearing (saves about 177 MB).

## 10. Build order and acceptance checks

1. MRT world target + patched materials + sky quad. Check: `gl.getError()` is 0 after every pass in a debug build.
2. Atmosphere LUTs. Check: noon zenith is blue, sunset is orange at the sun and grey-violet opposite, and at 12 km the horizon is curved and 3.5 deg low.
3. Terrain bake + CDLOD. Check: no cracks in wireframe during morph; no shimmer in a slow 2 deg/s pan.
4. IR resolve with flat test temperatures, then the table. Check: the sea is darker than land at 14:00 and brighter at 03:00; the sky is black overhead and grey at the horizon.
5. Ocean. Check: glitter patch width is constant from 1 to 12 km.
6. Clouds, resolve, then shadows.
7. Visor composite, exposure, AgX, warm-up, quality ladder.

Highest risks: fragment cost of the terrain material (budget line 5 is unmeasured), cockpit overdraw with DAS on, and cloud reprojection near the camera.

## 11. Sources

| Key | URL |
|---|---|
| hill | https://sebh.github.io/publications/egsr2020.pdf |
| hillcode | https://github.com/sebh/UnrealEngineSkyAtmosphere |
| lux | https://en.wikipedia.org/wiki/Lux |
| kyba | https://academic.oup.com/astrogeo/article/58/1/1.31/2938119 |
| krisc | https://iopscience.iop.org/article/10.1086/132921/pdf |
| mei | http://www-evasion.imag.fr/Publications/2007/MDH07/FastErosion_PG07.pdf |
| jako | https://old.cescg.org/CESCG-2011/papers/TUBudapest-Jako-Balazs.pdf |
| rune | https://blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html |
| cdlod | https://aggrobird.com/files/cdlod_latest.pdf |
| lean | https://userpages.cs.umbc.edu/olano/papers/lean/lean.pdf (not opened; formulas from general knowledge) |
| cox | https://os.copernicus.org/articles/6/861/2010/os-6-861-2010.pdf (secondary; original: https://userpages.umbc.edu/~martins/phys650/Cox%20and%20Munk%20Glint%20paper.pdf) |
| iasi | https://arxiv.org/pdf/2204.11591 |
| brun | https://maverick.inria.fr/Publications/2010/BNH10/index.php |
| brunsh | https://github.com/Scrawk/Brunetons-Ocean/blob/master/Assets/BrunetonsOcean/Shaders/Ocean.shader (port of Bruneton's BSD-licensed code) |
| monahan | https://journals.ametsoc.org/view/journals/phoc/10/12/1520-0485_1980_010_2094_opldoo_2_0_co_2.xml |
| nub15 | https://advances.realtimerendering.com/s2015/The%20Real-time%20Volumetric%20Cloudscapes%20of%20Horizon%20-%20Zero%20Dawn%20-%20ARTR.pdf |
| frost | https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/s2016-pbs-frostbite-sky-clouds-new.pdf |
| pcg | https://jcgt.org/published/0009/03/02/ (not opened for this brief) |
| das | https://en.wikipedia.org/wiki/AN/AAQ-37_Distributed_Aperture_System and https://www.f-16.net/forum/viewtopic.php?f=62&t=52687 (95 deg) |
| emis | https://opg.optica.org/ao/abstract.cfm?uri=ao-24-7-1030 and https://karnieli-rsl.com/wp-content/uploads/2022/05/1049364.pdf |
| pave | https://doiserbia.nb.rs/img/doi/0354-9836/2018/0354-98361800122D.pdf and https://www.sciencedirect.com/science/article/abs/pii/S1618866712000611 |
| unbc | https://gis.unbc.ca/wp-content/uploads/2025/09/thermal2025.pdf |
| seaem | https://opg.optica.org/ao/abstract.cfm?uri=ao-44-3-398 |
| ircc | https://amt.copernicus.org/articles/11/5549/2018/amt-11-5549-2018.pdf |
| mahu | https://www.researchgate.net/publication/245439401_Aircraft_Plume_Infrared_Signature_in_Nonafterburning_Mode |
| metu | https://etd.lib.metu.edu.tr/upload/12622544/index.pdf |
| drdo | https://publicationsdrdo.in/index.php/dsj/article/download/12078/6319/40309 |
| kth | https://www.aphys.kth.se/polopoly_fs/1.934189.1600690015!/Thesis_Josefine_Ulrika.pdf |
| netd | https://corvusintell.com/blog/edge-ai/thermal-imagery-edge-classification/ (vendor blog, rule of thumb) |
| jim | https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/ |
| webgl2 | https://registry.khronos.org/webgl/specs/latest/2.0/ |

How far each was checked. Text of the paper or code read in the relevant parts: hill, hillcode, mei, jako, cdlod, frost, nub15, ircc. Page read through a fetch summary: rune, brun, brunsh, jim, webgl2. Not opened: lean, pcg. Everything else rests on search-result excerpts, including all IR band-extinction, emissivity, ground-temperature, moon and DAS entries. Check those before quoting them outside the team.

Not covered by a source, from general knowledge: 13-tap bloom weights, recovery-temperature formula, Kelvin wake angle, standard atmosphere, Lommel-Seeliger moon.
