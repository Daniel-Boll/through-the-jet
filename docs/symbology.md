# HMDS symbology and DAS imagery: implementation brief

Tags on every fact:
- **SOURCED [n]**: stated in public source n (list in section 14).
- **MEASURED [n]**: I measured it on released helmet footage n. Sourced in origin; the degrees are mine (method in 0.2, accuracy about +/-0.3 deg).
- **ESTIMATE**: design choice, inference, or convention from other aircraft. Change freely.

## 0. Conventions

### 0.1 Angles
- `az` + = right, `el` + = up, degrees. Project mapping: `head.yaw = -az`, `head.pitch = el` (yaw + is left).
- `d2r = PI/180`. Body direction of (az, el): `x = cos(el)*sin(az)`, `y = sin(el)`, `z = -cos(el)*cos(az)`.
- Anchor frames:
  - **AC**: fixed to the aircraft boresight (waterline symbol W). Rolls and moves with the jet. This is the virtual HUD (vHUD).
  - **HEAD**: fixed to the helmet line of sight (LOS). Always upright on the visor.
  - **WORLD**: fixed to a real direction or object, projected each frame.
- HEAD (az, el) are offsets in the head camera frame, same formula applied in camera axes.
- 1 deg = 17.45 mrad.

### 0.2 How the footage was measured
- Two clips from a NAVAIR flight test talk, published by TWZ [5]: day tanking (F-35B behind a tanker, 34,000 ft) and night shipboard hover.
- Scale comes from the pitch ladder in the picture, assumed 1:1 with the world. Day clip: 54 px/deg at 1960 px width. Night clip: 49.5 px/deg at 1964 px width.
- Cross-check: the night clip then spans 39.7 deg horizontally, which matches the published 40 deg field. The day clip is cropped (36 deg).
- Both clips give the same HEAD offsets to within about 0.3 deg, and the day vHUD comes out left/right symmetric to 0.01 deg, so the layout below is trustworthy.

## 1. Display hardware

| Item | Value | Tag |
|---|---|---|
| Field of view | 40 H x 30 V deg, 100 % overlap (same image both eyes, so no stereo depth; LM says "bi-ocular", Collins "binocular") | SOURCED [1][2] |
| Resolution | 1280 x 1024, monochromatic | SOURCED [2] |
| Pixel pitch | 40/1280 = 0.031 deg (0.55 mrad, 1.9 arcmin) | derived |
| LOS accuracy | < 2 mrad rms (0.11 deg) | SOURCED [1] |
| Head tracker | hybrid magnetic + inertial + optical, "low-latency symbol positioning" | SOURCED [2] |
| Video sources | either MWIR from DAS or near-IR from the helmet night camera, never described as mixed | SOURCED [2] |
| Forward night view | helmet camera blended with a fixed glareshield camera to remove the canopy bow | SOURCED [2] |
| Image source | Gen III AMLCD with backlight leakage; OLED upgrade fixes the glow | SOURCED [1][3] |
| Colour symbology | not on this helmet; "Color display" is listed as an upcoming feature in the maker's Dec 2020 datasheet | SOURCED [1] |
| Emphasis without colour | flashing, cross-hatching | SOURCED [4] |
| Pilot control | vHUD can be adjusted on a touchscreen page; DAS video can be switched on/off and stabilised at a point | SOURCED [4][6] |

## 2. Look of the symbology

- Colour: monochrome green, symbols **and** video. SOURCED for the hue: LM's own cockpit figure paints both the helmet picture and its symbols green ([2] Fig. 16, an illustration), and Aviation Today 2010 calls the symbology monochrome green (excerpt [29], Gen II era). Exact wavelength not public. Older HUD/HMD CRTs (P43) peak at 543-545 nm (SOURCED [7]). Use linear RGB **(0.12, 1.00, 0.28)** for symbols (ESTIMATE). Never tint per element.
- The released clips look blue or grey, presumably because the recorder stores mono video (ESTIMATE; TWZ [5] does not explain the colour). Do not copy that colour.
- Brightness, from the HUD handbook [8] (SOURCED): 1,000 fL (3,400 cd/m2) used when specifying line width; 1,600 fL (5,440 cd/m2) gives contrast 0.2 on a 34,000 cd/m2 background and is "quite feasible"; 17,000 cd/m2 (contrast 0.5) is the comfort goal.
- In project units (sunlit white = 1.0, about 32,000 cd/m2): 5,440 is 0.17, 17,000 is 0.53. Use **0.45 by day**, additive (ESTIMATE). Night: scale so symbols sit about 6x above the DAS video mean after exposure.
- Line width: 1 mrad max at the 50 % intensity point (SOURCED [9]); 0.5-1.5 mrad is visually acceptable (SOURCED [8]). Use 1.0 mrad (0.057 deg); horizon line 1.5 mrad (ESTIMATE).
- Lines "narrow, sharp-edged, and without halo" (SOURCED [9]). So: crisp core, very light bloom. Bloom radius 3 mrad, 6 % energy (ESTIMATE). Heavy neon glow is wrong.
- Text: 4 x 7 mrad normal, 7 x 12 mrad enhanced (SOURCED [9]). MEASURED [5]: main digits about 0.6 deg (10 mrad) high, small digits and data rows about 0.45-0.5 deg (8 mrad).
- Font: plain single-stroke engineering sans (Leroy or Lincoln-Mitre recommended, SOURCED [9]). Fixed-width digits, all caps, zero without slash (MEASURED [5]).
- Dark keyline: in the clips, symbols over bright video carry a black outline about one stroke wide (MEASURED [5]). It only works over video (the display cannot darken the real world), so: over DAS video multiply the video by `1 - 0.7*dilatedMask`; over the real world, no keyline.

### 2.1 Legibility scaling (important)
At 1440 px height and 70 deg vertical FOV the centre scale is `1440/(2*tan(35 deg))` = 1028 px/rad = **1.03 px per mrad**, or 17.9 px/deg. A true 0.5 deg glyph is 9 px high: too small.
- `pxPerDeg = d2r * H / (2*tan(fov/2))`
- `S = clamp(13 / (0.5*pxPerDeg), 1.0, 1.6)` is about 1.45 at default zoom and falls to 1.0 when zoomed in.
- Apply S to glyphs, boxes and row pitch **about each block's anchor point**. Never scale AC or WORLD positions, ladder spacing or heading tape spacing.
- Stroke: `max(1.0 mrad, 1.5 px)`. Below 1.5 px, keep 1.5 px and scale intensity down instead.

## 3. When each set is drawn

- The vHUD exists only at the aircraft boresight, where a HUD would be. Look away and it stays there; a decluttered set follows the head (SOURCED, forum post citing F-35 pilots [10]).
- MEASURED [5]: both sets are visible at once while the vHUD is still partly inside the 40x30 field. The vHUD is not faded; it just leaves the field.
- MEASURED [5]: off-axis set absent with LOS 13 deg from W, present at 17.5 deg on return, and it appeared between two frames 90 ms apart at 19-20 deg outbound. A separate forum post also puts the vHUD zone at about 20 deg either side (search excerpt only [11]).
- Rule to build:
  - `off = angle(LOS, W)`; show HEAD set when `off > 19`, hide when `off < 15`.
  - Hard switch with a 70 ms fade. The real one "snaps" (SOURCED [5]). No sliding.
  - Only `real` (40x30) matches the actual helmet. `visor` is a product liberty: label it as extended or not to scale in public UI.
  - In project field mode `visor` (whole view), fade the vHUD out from off = 32 to 40 deg, so it does not hang in the periphery. In `real` mode clip everything to 40x30 with a 0.7 deg soft edge.

## 4. Virtual HUD (anchor AC, origin = W)

Positions are block centres. Day clip = up-and-away. Example values are from the clip unless marked.

| Element | az | el | Size (deg) | Format | Example | Tag |
|---|---|---|---|---|---|---|
| Waterline W | 0 | 0 | 1.2 w x 0.35 h | wing-W-wing polyline | | MEASURED [5] |
| Heading box | 0 | +5.3 | 1.5 x 0.9 | `%03d` | `223` | MEASURED |
| Heading tape ticks | 0 | +4.5 | 8 w | majors each 10 deg, minors each 5 | `21 .. 23 24` | MEASURED |
| Track/steer mark under tape | varies | +4.1 | 0.35 tall tick | | | MEASURED (meaning ESTIMATE) |
| Airspeed box | -7.6 | -4.0 | 2.5 x 1.2 | `%3d` right-aligned, KCAS | `298` | MEASURED |
| Altitude box | +7.6 | -4.0 | 2.5 x 1.2 | thousands large, last three small, rounded to 10 ft | `34`+`490` | MEASURED |
| Ground speed row | -7.6 | -6.35 | text 0.48 | `GS %4d` | `GS 519` | MEASURED |
| Mach row | -7.6 | -7.05 | | `M %4.2f` | `M 0.86` | MEASURED |
| G row | -7.6 | -7.7 | | `G %4.1f` | `G 1.0` | MEASURED |
| AoA row | -7.6 | -8.4 | | `α %4.1f` | `α 3.1` | MEASURED |
| Fifth row, no label | -7.5 | -9.15 | | `%4.1f` | `1.9` | MEASURED; peak G is my reading |
| Vertical speed | +7.85 | -6.35 | text 0.48 | `%+d` ft/min, step 10, no plus sign | `-10` | MEASURED; identity from [12] |
| Radar altitude | +6.6 / +8.1 | -7.1 | | `R %5d`; value blank above 5,000 ft (cutoff ESTIMATE) | `R 27` (night clip) | MEASURED |
| TACAN line | +8.2 | -10.0 | text 0.45 | `%s %03d/%5.1f` | `123X 301/ 65.4` | MEASURED |
| Waypoint line | +8.5 | -10.7 | | `%d %03d/%5.1f` (number, bearing, nm) | `0 304/ 65.5` | MEASURED |
| Time to go | +6.9 | -11.4 | | `HH:MM:SS` | `00:07:19` | MEASURED |
| Upper right number | +9.3 | +1.0 | text 0.6 | `%4.1f` | `9.8` | MEASURED; fuel in klb is my guess |
| Bank scale | 0 | -16.4 (pointer) | arc 4.9 w, radius 4.4 | see 4.4 | | MEASURED; **outside the +/-15 deg field when LOS is exactly on W**, so in `real` mode it only appears once the head drops about 2 deg |

Row pitch is 0.70 deg (MEASURED). Labels left-aligned, values right-aligned in a 2.5 deg wide column.

Cross-check: a trade article describes the layout as close to F-16/F-22, speed left, altitude right, ladder between (SOURCED, excerpt [6]). A flight-sim manual lists the same items plus AoA bracket and slip (secondary [12]).

**Mode difference:** in the night hover clip the heading box is at el +3.3, airspeed at az -6.8, altitude at az +8.1, and the boxes are replaced by a ring of dots with a rotating pointer (MEASURED [5]).

### 4.1 Heading tape
- Compressed 5:1: 10 deg of heading occupies 2.0 deg (MEASURED, both clips).
- `xTape = 0.2 * wrap180(h - heading)`; draw for |xTape| <= 4. Labels are two digits (`21` = 210). Hide any label under the box (|xTape| < 0.9).

### 4.2 Flight path marker (FPM) and horizon
- FPM: circle 0.6 deg diameter, wings to 1.7 deg total span, 0.3 deg tail up (MEASURED). Matches the published climb-dive marker: 10 mrad circle, 30 mrad span, optional 5 mrad tail (SOURCED [9]).
- Position: true velocity vector (WORLD direction `ac.gammaDir`), clamped to +/-8 deg az and el -14..+6 from W. Clamped = flash at 3 Hz or draw a cross through it (ESTIMATE).
- Clip value: FPM 2.2 deg below W with α 3.1 shown. The gap means W is not exactly the α reference. Simplest consistent choice: W = body axis, FPM falls at `el = -α` (ESTIMATE).
- Energy cue: small right-pointing caret 1.2 deg left of the FPM (MEASURED). Drive it as `dy = clamp(k * Vdot/g * 57.3, +/-3) deg`, k = 1: above the wing means accelerating (ESTIMATE, HUD convention).
- Horizon line: total length 20.3 deg, centred on the FPM azimuth, solid (MEASURED). A 2 deg centre gap shows in the hover clip and is hidden behind the FPM in the day clip.
- Horizon extras seen in the day clip: a short tick 3.7 deg left and a 0.4 deg circle 2.8 deg right of the FPM (MEASURED, meaning unknown). Use the circle as the waypoint azimuth mark (ESTIMATE).

### 4.3 Pitch ladder (WORLD in pitch and roll, clipped to the vHUD)
- Bars each 5 deg, 1:1 with the world, centred on the FPM azimuth (MEASURED; "drifts with wind" and a caged option SOURCED for the sim only [12]).
- Each side: inner end at 1.0 deg from centre, bar length 1.8 deg, so outer end at 2.8 deg (MEASURED).
- Climb bars: solid, 0.4 deg tick **down at the outer end** (toward the horizon), number just under the left bar near its outer end (MEASURED).
- Dive bars: three dashes, 0.4 deg tick **up at the inner end** (toward the horizon), number with minus sign left of the left bar (MEASURED).
- Range shown: el +7 to -17 from W, faded over the last 1 deg (ESTIMATE). Hide any bar within 1 deg of the heading tape or bank scale.
- Beyond +/-30 deg pitch keep 5 deg steps; add zenith (circle) and nadir (circle with cross) marks (ESTIMATE, 1787-style).

### 4.4 Bank scale
- Arc under the ladder, opening upward, radius 4.4 deg, ticks at 0, +/-10, 20, 30 deg (MEASURED shape; tick values inferred from the 34 deg half-angle).
- Pointer: 0.6 deg triangle on the arc at angle = bank, clamped at +/-33, flashing when clamped. Slip: bar under the triangle, 0.5 deg per degree of beta (slip SOURCED for the sim [12], gain ESTIMATE).

### 4.5 STOVL/landing extras (optional, MEASURED in the night clip)
- Side-view aircraft pictogram at (-8.3, -13.6), 3.3 deg wide, with a number above and two numbers below with down arrows, e.g. `100` / `87 88`. TWZ thinks this relates to lift-fan and nozzle power [13].
- `JPALS` at (-7.6, -11.7). A small circle between two vertical ticks at (0.2, -13.2), 4.5 deg wide.
- `NO RAD` and `TRC` in the same clip are HEAD-anchored (section 5).

## 5. Off-axis set (anchor HEAD, origin = LOS)

| Element | az | el | Size | Format | Example | Tag |
|---|---|---|---|---|---|---|
| LOS cross | 0 | 0 | 0.5 | `+`, 0.12 deg gap optional | | MEASURED [5]; also visible on-axis |
| LOS symbol, night landing | 0 | 0 | 0.9 w x 0.6 h | two horizontal bars `=` | | MEASURED |
| Heading digits | 0 | +3.7 | text 0.45 | tape around **LOS heading** | `23 24 25` | MEASURED |
| Heading ticks | 0 | +3.1 | 5 w | same 5:1 compression | | MEASURED |
| Heading caret | 0 | +2.8 | 0.35 | `^` | | MEASURED |
| Airspeed | -8.8 | -3.0 | text 0.65 | `%d`, **no box** | `300` | MEASURED |
| Altitude | +11.4 | -3.0 | text 0.65/0.48 | as vHUD, **no box** | `34630` | MEASURED |
| Waypoint line | +8.7 | -9.8 | text 0.45 | `%d %03d/%5.1f` | `0 305/ 65.4` | MEASURED |
| Time to go | +6.8 | -10.5 | | `HH:MM:SS` | `00:07:18` | MEASURED |
| Radar status | +1.0 | +9.7 | text 0.45 | text | `NO RAD` | MEASURED |
| Mode text | 0 | -8.4 | text 0.55 | text | `TRC` | MEASURED |

- LOS heading proof: aircraft heading 223, head about 19 deg right, tape reads 241.
- **Not present in the clips off-axis: Mach, G, AoA, vertical speed, any attitude reference.** The sim manual does show α, M, G and LOS elevation off-axis [12].
- Look direction cue: the LOS heading tape is the real one. Add a LOS elevation readout at (0, +4.6), `%+d`, e.g. `-62` (position ESTIMATE; existence SOURCED for the sim only [12]). It matters when looking down through the jet.

### 5.1 Off-axis attitude (ESTIMATE, needed for a flyable sim)
- World horizon: when the real horizon is inside the view, draw a dashed line on it (dash 1.0, gap 1.0 deg, 50 % brightness). A forum post says horizon and track symbols are shown at any head angle (excerpt only [11]).
- When it is not (looking down), draw an "orange peel" arc round the LOS cross. Research favours HUD-style symbology near boresight and orange-peel off boresight (SOURCED [9]).
  - Radius 1.8 deg. A half circle means level flight; more arc = dive, less = climb.
  - Arc angle `A = 180 - 2*pitchDeg`, clamped 20..340.
  - The arc is centred on the ground side: for forward-referenced attitude rotate it by aircraft bank only, not by head angle.
  - 60 % brightness.

## 6. Targets and cueing

Public sources do not show the helmet's target symbols. Known: markers on aircraft to "locate, identify, and track" (SOURCED [4]), an arrow to a target outside the view (SOURCED [4]), and the same symbols as on the cockpit displays repeated on the visor (SOURCED [4]). On the tactical display: **red diamond = foe, green circle = friend, yellow square = suspect** (SOURCED [14]). Reuse the shapes, drop the colours.

| Symbol | Anchor | Size | Drawing | Tag |
|---|---|---|---|---|
| Friend | WORLD, object | 1.2 | circle | shape [14], size ESTIMATE |
| Suspect/unknown | WORLD | 1.1 | square | same |
| Hostile | WORLD | 1.3 | diamond | same |
| Track label | WORLD, under symbol | text 0.45 | `%s` / `%4.1f` nm, e.g. `BANDIT 1` / `12.4` | ESTIMATE |
| Target designator (TD) box | WORLD, designated track | 2.0 square, corners only when range < 1 nm | drawn round the shape, closure below: `%+d` kt | ESTIMATE (F-16/F-18 practice) |
| Waypoint | WORLD, ground point | 1.0 | diamond with centre dot, number above | ESTIMATE |
| Radar/ACM helmet lock circle | HEAD, LOS | 5.0 | dashed circle while searching | helmet-slaved radar mode SOURCED [15], symbol ESTIMATE |

Rules (ESTIMATE):
- Minimum size: symbol = max(spec, object angular size + 0.4 deg).
- Declutter: undesignated tracks beyond 40 nm at 50 % brightness; labels only for the designated track and anything within 6 deg of LOS; push overlapping labels apart along y.
- World symbols show in both on-axis and off-axis states.

### 6.1 Locator line (target outside the view)
Convention from JHMCS: line from the aiming cross toward the target plus a readout (secondary, sim-derived [16]).
```
t = headQuatInv * dirToTarget            // camera axes: x right, y up, z back
offAngle = acos(-t.z)                    // 0..180 deg
u = normalize(t.x, t.y)                  // screen direction; if length < 1e-4 use (0,1)
show when target is outside the field (real: 40x30; visor: |angle| > 25 deg)
line: from 0.8 deg to 0.8 + L deg along u,  L = 1.0 + 2.5*(offAngle/180)
text at end of line + 0.6 deg: offAngle in tens, "%d", e.g. "110"
```
Solid line for the designated target, dashed for a missile threat.

### 6.2 AIM-9X cue
- Seeker acquires at up to 90 deg off boresight (SOURCED [17]). Helmet aiming off-boresight is more accurate than JHMCS and easier to read, per an F-35 pilot (SOURCED [18]).
- Seeker field of view and helmet circle size are not public. Build (ESTIMATE):
  - Uncaged, no lock: solid circle, 2.5 deg diameter, at the LOS, seeker lagging the head by a 120 deg/s rate limit.
  - Locked: circle jumps onto the target with a 0.15 s ease, plus a tone. Then draw it 3.0 deg wide so it clears the TD box.
  - Beyond 90 deg: circle parks at the limit and flashes at 3 Hz.
  - In range: `SHOOT` at (0, -1.6) from the TD box, flashing at 3 Hz. Weapon line at HEAD (0, -7.4): `9X 2`, `%s %d`.

## 7. Missile warning from DAS

- DAS detects launches in all directions, tracks the missile and finds the launch point (SOURCED [2][15]).
- Fusion draws a visor symbol **around the missile and around the launch point**; voice gives direction: "Launch, right 2:00 low" (SOURCED [15]). Symbol shape not public.

Build (ESTIMATE):
- Missile: WORLD, 1.6 deg diamond with an M inside, flashing at 4 Hz for the first 2 s, then steady at 130 % brightness. Range is not measurable by a passive camera, so show time only if the sim knows it: `TTI %2d`.
- Launch point: WORLD ground position, 1.2 deg triangle with `GTL` under it, kept for 30 s, then dimmed to 40 %.
- Locator line dashed from the LOS cross whenever the missile is out of view, always drawn over everything else.
- Text at HEAD (0, +7.0): `MISSILE  2 LOW`, enhanced size (12 mrad), flashing at 4 Hz for 2 s.
- Clock code: `rel = degrees clockwise from the nose; clock = round(rel/30) mod 12, 0 -> 12`. High/low if |el| > 10 deg, otherwise "level".
- Voice: `"Launch, " + (right|left) + " " + clock + " o'clock " + (high|low)`.
- Other warnings (HEAD, same slot, highest priority wins): `PULL UP` with a large X at the LOS, `ALTITUDE`, `BINGO`. Forward threats must also cue a pilot looking aft (SOURCED that this happens [4]).

## 8. DAS sensor geometry

| Item | Value | Tag |
|---|---|---|
| Cameras | 6 identical, each behind its own skin window | SOURCED [2] |
| Band | MWIR | SOURCED [2]; 3-5 um is the usual definition of MWIR, SOURCED [19] |
| Field per camera | 95 x 95 deg, overlapping, full sphere | SOURCED [2] |
| Array size | not public. EOTS on the same jet is 1024 x 1024 MWIR [2] | use 1024 x 1024, ESTIMATE |
| Angular resolution | 95/1024 = 0.093 deg/px (1.6 mrad, 5.6 arcmin), 3x coarser than the display | derived from the ESTIMATE |
| Newer Raytheon DAS (Lot 15 on) | 5x reliability, 2x performance (SOURCED [20]); no pixel count found | |

Positions: SOURCED for the region of the airframe and view direction [21] (forum, quoting Ayton 2012). LM [2] Fig. 4 labels only the two upper apertures. Coordinates are MEASURED off the public-domain F-35A 3-view (belly pair least certain, +/-0.4 m), metres from the pilot eye, body axes (x right, y up, -z forward). **Same values as `cockpit-airframe.md` B8; that table is the master.**

| Camera | Where | Position | View centre (az, el) |
|---|---|---|---|
| UF | top, just ahead of the canopy, 8 cm left of centre | (-0.08, -0.42, -1.77) | 0, +45 |
| UA | top, ahead of the refuelling receptacle | (0, +0.13, +3.01) | 180, +45 |
| L, R | nose sides below the chine | (-/+0.53, -1.15, -1.41) | -90 / +90, 0 |
| LF | belly, forward-looking of the pair | (0, -1.82, +2.65) | 0, -45 |
| LA | belly, aft-looking of the pair | (0, -1.85, +3.35) | 180, -45 |

- The belly pair does not look straight down (SOURCED [21]).
- The six directions form a cube rotated 45 deg about the wing axis, so L and R must be rolled 45 deg ("like a diamond", as a forum user inferred [21]). Checked numerically: with the roll the six 95 deg squares close the sphere; without it about 0.8 % of the sphere is uncovered.
- Where the seams fall (derived, important for the signature shot):
  - **LF/LA seam runs through straight down**, wingtip to wingtip. Looking between your feet puts you on a seam.
  - **UF/LF seam runs along the horizon ahead** (el 0, |az| < 35.3). UA/LA likewise behind.
  - L and R meet the others where `|x| = (|y| + |z|)/sqrt(2)`: crossing the horizon at az +/-35.3 (three cameras meet there) and +/-144.7, and el +/-54.7 abeam. So looking straight down, L and R begin 35.3 deg out to each side.

## 9. DAS imagery

### 9.1 What sources say
- One "seamless picture as I look around the jet" (F-35A pilot, SOURCED [22]). Another source: "seamlessly stitched together" (SOURCED [15]).
- Image quality is modest: one pilot calls see-through general awareness only, prefers banking and his own eyes, and says his squadron uses it mainly at night (SOURCED [23]).
- Imagery follows the head, not the eyes (SOURCED, forum [10]).
- Published Northrop DAS stills of a carrier: greyscale, white-hot, hot catapult tracks blown out, thin dark halos round hot objects, soft fine detail, visible fixed-pattern noise, sea with low-contrast wave texture (observed on [24]).
- **Colour on the visor: green.** LM's cockpit figure shows the helmet picture in green while the infrared pages on the panel display are grey (SOURCED [2] Fig. 16, an illustration). The exact hue is ESTIMATE.

### 9.2 Shader recipe (ESTIMATE)
```
dir   = body-frame view direction (after the lag model in 9.4)
face  = camera with the largest dot(dir, camAxis), using the rolled square field
T     = heat rendered or sampled along dir
T     = quantise to a 1024 grid per camera: blur sigma 0.6 px (0.056 deg), then bilinear
T     = T + 0.35*(T - blur(T, 0.6 deg))           // detector processing: local contrast, dark halos
v     = clamp((T - lo)/(hi - lo))                 // lo/hi = 1 % and 99.5 % of the view, 0.5 s smoothing
v     = pow(v, 0.8)
v     = v + temporal noise 0.012 + fixed-pattern 0.006 (body-fixed, columns)
rgb   = green * v * 0.35 (day) ;  peak video stays below symbol brightness
```
- Polarity: white-hot default, black-hot `v = 1 - v`.
- Per-camera mismatch: gain +/-1.5 %, offset +/-1 %, so a seam is findable but not obvious.
- Blend: feather over the 5 deg overlap. The Northrop patent weights the two nearest cameras by difference in radial distance from each image centre: `W1 = 0.5 + 0.5*dL/eps`, one camera only when `dL > eps` (SOURCED [25]). Use eps = 2.5 deg.

### 9.3 Own aircraft in the picture
- No public source says whether own-ship parts are masked. From geometry (derived):
  - Floor, seat, nose, wings: not in the picture, because every camera sits on the skin looking out. This is why the jet vanishes.
  - Wings lie above the belly cameras' field and below the top cameras' field, so they drop out except for a sliver at el 0.
  - V-tails stand inside the UA field: draw them, dark and soft, at az about +/-163 to 169, from the el 0 seam up to about el +10 (derived from the fin corners in `cockpit-airframe.md` B4 seen from the UA window; tip LE az 163 el +9.5, tip TE az 166 el +8). Best is to render the fin mesh from the UA position. A forum post also expects tail blind strips, while Ayton says no part of the aircraft blanks the view [21].
  - Open gear or weapon doors and external missiles would show in LF/LA.
- Parallax: cameras sit 1.8 to 3.8 m from the eye. Error = `asin(offset_perp/range)`, worst case (3.8 m): 0.2 deg at 1 km, 4.4 deg at 50 m, 22 deg at 10 m. Ignore for terrain; for tankers, wingmen and the deck, render from the true camera position. That doubles objects at seams when close, which is authentic.
- The patent geometry treats all cameras as at one point (SOURCED [25]).

### 9.4 Latency and jitter
- DAS picture latency was 133 ms against a 150 ms limit (SOURCED, DOT&E 2012 result via [26]; this is the **Gen II** helmet). Gen III has faster processing and twice the Gen II update rate, but pilots still "cannot move their heads too rapidly" (SOURCED [30]). No Gen III millisecond figure found, so never quote 133 ms as the current helmet.
- Symbology has far less lag than video. So under fast head motion **video slides against the real world and symbols**, then settles.
- Model: `videoHead = headPose(t - tau)`, slip = `headRate*tau`. Real 133 ms at 60 deg/s gives 8 deg, which would feel broken on a mouse. Use **tau = 35 ms, slip capped at 1.0 deg**, and offer the real value as an option (ESTIMATE).
- Buffet: jitter "still occurs in regimes of high buffet" and can make symbols hard to read (first part SOURCED [30]; second from an Australian submission quoted in [27]). Add 2-axis noise to symbols, band 8-20 Hz, amplitude `0.12 deg * ac.buffet`, zero in smooth flight (ESTIMATE).

### 9.5 Reveal transition (ESTIMATE, product feature)
- The real display adds light on top of a dark cockpit; it does not remove the cockpit. For the reveal, dim the cockpit to 15 % as `ctx.hmd.reveal` goes to 1 and bring the video up.
- In `real` mode clip the reveal to 40x30; the wider radius below is for `visor` mode only.
- Spread from the LOS outward: `r = mix(0, 55 deg, smoothstep(reveal))`, soft edge 6 deg, 0.45 s. Add one 80 ms gain overshoot (+25 %) and settle of the lo/hi range, like a camera switching on.
- Keep a faint airframe edge line (8 %) so the user knows what they are looking through. Symbols never fade during the reveal.

## 10. Night camera
- Near-IR camera in the helmet above the eyes, normally off by day (SOURCED [2][5]). Gen III uses two 1600 x 1200 sensors (SOURCED [30]); one in the helmet and one on the glareshield, both ISIE-11 (SOURCED [2] Fig. 17).
- It does **not** see through the jet: canopy bow, rails and your own cockpit are visible, black and out of focus (MEASURED [5]).
- The glareshield camera picture has a **hard straight vertical edge fixed to the aircraft**; outside it the helmet camera takes over with a visible jump in brightness and position (MEASURED [5]).
- Look: strong grain in dark areas, blown-out lights with 0.5-1 deg halos, motion smear along head movement (MEASURED [5]).
- Recipe (ESTIMATE): visible+NIR luminance, gain up to 400, Poisson-like grain, highlight clip with 0.8 deg bloom, 2-tap temporal smear, vegetation 3x brighter than by eye. Glareshield window: az +/-20, el -14..+16, no feather.

## 11. Known artefacts to offer

| Artefact | Fact | Build value (ESTIMATE) |
|---|---|---|
| Green glow | backlight leakage from the LCD, worst on dark nights; "manageable" on Gen III, fixed by OLED (SOURCED [1][3][27]) | DOT&E describes it "around perimeter of display" [30]: at night add green of 0.3 % of symbol peak across the 40x30 field rising to 0.6 % at its edge, soft edges. Toggle off = OLED |
| Buffet jitter | section 9.4 | on, scaled by buffet |
| Video lag | section 9.4 | on, reduced |
| Narrow field | a pilot would "take a HUD any day" (SOURCED [18]) | `real` field mode |
| Lost symbols if the helmet shifts | exit pupil loss (SOURCED [28]) | under > 7 g dim the outer 5 deg by 40 % |
| Alignment error | < 2 mrad rms (SOURCED [1]) | none; keep symbols exact |

Default for a polished product: buffet jitter and slight video lag on, glow at half strength at night, everything else off.

## 12. Build order and checks
1. Line and glyph renderer with S scaling. Check: digits at least 12 px high at 1440p, no shimmer while panning.
2. AC block. Check: W, FPM and horizon stay glued to the world and jet at 120 deg/s head rate, zero lag.
3. HEAD block with 19/15 deg switching.
4. World symbols and locator lines, tested at 180 deg and straight down.
5. DAS seams: look at el -90 and at the horizon ahead; the seam should be findable only when searched for.
6. Layer order, back to front: video, world symbols, vHUD, off-axis set, warnings.

## 13. Not found or weak
- F-35 target box, seeker circle, missile and launch point symbol shapes. All in sections 6 and 7 are ESTIMATE.
- DAS array size, frame rate, current latency, own-ship masking. Display green wavelength.
- Meaning of `9.8`, the unlabelled `1.9`, `TRC`, and the two horizon marks.
- DOT&E FY2015 is blocked on the official site (403) but was read in full text on a mirror [30]. Items marked "excerpt" were seen only as search excerpts.

## 14. Sources
1. Collins datasheet: https://prd-sc102-cdn.rtx.com/-/media/ca/f/f35/jsf-f35-datasheet.pdf
2. Lockheed Martin, AIAA 2018-3519, public release JSF18-502: https://sustainability.lockheedmartin.com/content/dam/lockheed-martin/eo/documents/webt/F-35_Mission_Systems_Design_Development_and_Verification.pdf
3. Aviation Today 2018 (excerpt): https://www.aviationtoday.com/2018/08/24/f-35-helmet-worlds-advanced-fighter/
4. F-16.net HMD thread p. 11, quoting Aviation Today 2010 and f35netherlands.nl: https://www.f-16.net/forum/viewtopic.php?f=62&start=150&t=16223&uid=42273
5. TWZ 2017, NAVAIR helmet footage: https://www.twz.com/12297/navy-presents-new-f-35-helmet-display-videos-and-flight-test-dangers
6. Aviation Today 2015 (excerpt): https://www.aviationtoday.com/2015/09/04/f-35-gen-iii-helmet-a-generational-leap-in-technology/ ; DAS on/off and stabilise is quoted in [4]
7. P43 wavelength (excerpts): https://doi.org/10.1117/1.OE.56.5.051404 and https://asma.kglmeridian.com/view/journals/amhp/95/10/article-p749.xml
8. MIL-HDBK-87213: https://www.cevians.com/app/uploads/2021/01/MIL-HDBK-87213.pdf
9. HMD symbology report, NASA server: https://ntrs.nasa.gov/api/citations/19980018292/downloads/19980018292.pdf
10. F-16.net, vHUD discussion: https://www.f-16.net/forum/viewtopic.php?f=62&t=27582
11. Secret Projects forum (excerpt, page returned 403): https://www.secretprojects.co.uk/threads/does-f-35-have-automated-gun-aiming-assist-system.27806/
12. IndiaFoxtEcho F-35 manual for MSFS (a simulation, not the jet): https://orbx-user-guides.storage.googleapis.com/indiafoxtecho-f35-msfs-user-guide-ae9bad.pdf
13. TWZ 2019, rolling landing footage: https://www.twz.com/29569/check-out-this-f-35-helmet-display-video-of-a-rolling-landing-on-the-hms-queen-elizabeth
14. Fusion paper, SLDinfo: https://sldinfo.com/wp-content/uploads/2013/10/The-Impact-of-Advanced-Fusion.pdf
15. SLDinfo, F-35 sensor fusion: https://sldinfo.com/whitepapers/the-f-35-and-advanced-sensor-fusion/
16. DCS F/A-18C documentation (sim, excerpt): https://dcs.man-sim.org/en/fa18c/11.a-t-a/
17. Military Aerospace, AIM-9X (excerpt): https://www.militaryaerospace.com/sensors/article/14294838/infrared-guided-missiles-helmet-mounted-displays
18. Hush-Kit pilot interview: https://hushkit.net/2021/01/21/what-is-good-and-bad-about-the-f-35-cockpit-a-panthers-pilots-guide-to-modern-cockpits/
19. Leonardo DRS (excerpt): https://www.leonardodrs.com/what-we-do/our-solutions/advanced-sensing/infrared-sensors/
20. Lockheed Martin 2018 (excerpt): https://news.lockheedmartin.com/2018-06-13-Lockheed-Martin-Selects-Raytheon-to-Deliver-Next-Generation-F-35-Sensor-System
21. F-16.net, DAS positions quoting M. Ayton: https://www.f-16.net/forum/viewtopic.php?f=62&t=52687 ; annotated photo https://i.imgur.com/BLrbyub.jpg
22. BGR, F-35A pilot: https://www.bgr.com/tech/a-close-up-look-at-the-f-35a-the-air-forces-next-gen-jet/
23. The Aviationist: https://theaviationist.com/2015/07/13/f-35-pilot-about-flight-helmet/ and Jalopnik (excerpt): https://www.jalopnik.com/f-35-pilot-seems-unimpressed-with-jets-x-ray-like-visio-1717500325/
24. DAS day/night carrier stills: https://www.f-16.net/forum/download/file.php?id=24094
25. Northrop Grumman stitching patent: https://patents.google.com/patent/US20060066730A1/en
26. FlightGlobal 2013: https://flightglobal.com/pentagon-lowers-f-35-performance-bar/108424.article
27. F-16.net HMD thread p. 44, quoting DOT&E FY2015 and an Australian DoD submission: https://www.f-16.net/forum/viewtopic.php?f=62&t=16223&hilit=tape&start=645
28. Code One 2009: http://www.codeonemagazine.com/article.html?item_id=12
29. Aviation Today 2010, "Such A Capable Helmet" (excerpt only, page now redirects to a 404): https://www.aviationtoday.com/2010/07/01/such-a-capable-helmet/
30. DOT&E FY2015 F-35 chapter (mirror): http://www.info-aviation.com/dae/articles/communiques/F-35_DOTE_2015.pdf
