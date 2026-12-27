# F-35 cockpit, airframe, flight model, carrier: implementation brief

Status tags:
- **SOURCED [n]** = stated in the cited public source (list at end).
- **MEASURED [n]** = I scaled it off a published drawing/photo in the cited source. Error about +/-0.03 m on fuselage/planform, +/-0.05 m on vertical items, +/-2 m on the ship. Treat as good modelling data, not as a spec.
- **ESTIMATE** = engineering judgement or derived by calculation. No public number found.

Simulator manuals and forum posts are used for layout only and are flagged "sim" / "forum". One leaked FOUO/export-marked test report turned up in search and was deliberately not used.

---

## 0. Coordinate frames (use everywhere)

| Frame | Origin | Axes |
|---|---|---|
| **EYE** (cockpit, camera) | pilot design eye point | +X right, +Y up, -Z forward (three.js native) |
| **FS** (airframe loft) | nose tip | `st` = metres aft of nose tip, `y` = up from nose-tip height, `x` = right |

Both are right-handed: (x, y, st) = (+X right, +Y up, +Z aft), forward is -Z. The ship frame in D is **not** (s points forward): convert with `z = -s`.

```
EYE.x = x
EYE.y = y  - 1.02
EYE.z = st - 3.35          // +Z is aft
```

Eye point = `st 3.35, y +1.02` (**MEASURED [1][2]**, +/-0.06 m: from LM's side view of the canopy with the design-eye crosshair, and the pilot figure in the 3-view). CG = `st 9.22` (30.26 ft, student estimate, SOURCED [3]), so the eye is about 5.9 m ahead of the CG. **Apply that lever arm**: at 15 deg/s pitch rate the eye translates 1.5 m/s relative to the CG.

---

## A. COCKPIT

### A1. What the pilot sees, in order of visual importance
1. **Black canopy bow arch**, an inverted U framing the forward view. The strongest "this is an F-35" cue. MEASURED [1][4].
2. **One wide dark glass display (PCD)**, no HUD, no combiner. SOURCED [4].
3. **Low black glareshield** falling away to the windscreen base. Nothing sits on it except a small camera / boresight reticle unit on the centreline (SOURCED [4] Fig. 17: "Fixed Camera Assembly/BRU"; also [5] sim manual).
4. Own knees in sage green, centre pedestal between them with a small standby display, yellow/black ejection loop at the crotch.
5. Left hand on a fat, low throttle; right hand on a stubby side stick.
6. Thin cord line on the canopy inside surface behind the bow, plus a warm tint.

In LM's own cockpit figure [4] the PCD plane and the bow foot sit at nearly the same depth, and the 3-view [2] agrees (instrument panel lip at `st ~2.84`, bow foot at `st ~2.95`). **The panel is close: about 0.6 m from the eye, not 0.75.**

### A2. Panoramic Cockpit Display (PCD)

| Item | Value | Tag |
|---|---|---|
| Active area | 20 x 8 in = **0.508 x 0.203 m** | SOURCED [4] |
| Resolution | **2560 x 1024** colour AMLCD, touch | SOURCED [4] |
| Redundancy | two independent halves (10 x 8 in, 1280 x 1024 each) | SOURCED [4][6] |
| Tilt | top edge leans away from pilot, 20 deg from vertical | ESTIMATE |
| Bezel | black, 25-30 mm, top corners chamfered about 45 deg x 30 mm, visible fasteners | MEASURED [4][5] |
| Angular size from eye | about +/-22.5 deg wide; 19 to 38 deg below horizon | derived |

**Pixel layout** (canvas 2560 x 1024, origin top-left). Strip about 13-15 % of height, sub-portals about 24 % (MEASURED off screens in [4][5]); exact pixel values are ESTIMATE:

| Region | x | y | w x h |
|---|---|---|---|
| Status strip (FAB bar), full width, always on | 0 | 0 | 2560 x 144 |
| Portal 1..4 | 0 / 640 / 1280 / 1920 | 144 | 640 x 880 |
| Main window in portal | +0 | 144 | 640 x 632 |
| Two sub-portals per portal | +0 / +320 | 776 | 320 x 248 |

- 4 portals with 6 secondary windows, or 3 portals with 4, are the published example arrangements. SOURCED [6]. 4 x 2 = 8 sub-portals is the full grid (ESTIMATE, from the screens in [4][5]). Each portal = main + 2 sub-portals; a portal can go full height (subs collapse to **trapezoid tabs** on the bottom edge), and two portals can merge to a 1280-wide page. SOURCED [5] sim.
- 1 px grey-white rule between portals. Selected portal ("portal of interest") = **green border, 3 px**. SOURCED [5] sim.
- Corner furniture per portal: page name + master mode top-left (`TSD1 / NAV`), cyan soft-key labels along top and both sides, dotted cyan triangles at bottom corners for expand/collapse. MEASURED [5].

**Status strip, left to right** (SOURCED [5] sim): `ENG` round dial (yellow/black hatched box when AB lit) | `FUEL` gross weight + stacked purple bars with bingo/joker ticks | `WPN` counts (MRM/SRM/GUN/BOMB) | `FCS` jet outline with 3 green gear dots | `ICAWS` text + yellow CAUTION block | `AP / AT` | `SWAP` diamond | `COMM` A/B/C freq rows | `RECORD` | `NAV` | `MENU` grid | `IFF` | `BARO/CABIN/GCAS/ALOW` | `ZULU TIME / WIND`.

**There is no separate physical strip above the PCD**: the "strip above" is this software bar. The strip **below** is a physical control panel (A3).

**Colour code** (SOURCED [5] sim for meaning; hex ESTIMATE):

| Meaning | Hex |
|---|---|
| background | `#05070A` |
| soft keys / active | cyan `#19E6F0` |
| on / selected / symbology | white `#F2F5F5` |
| friendly / advisory / route | green `#35F03A` |
| caution / unknown | yellow `#FFF02A` (black text on yellow block until acknowledged, then yellow on black) |
| warning / threat | red `#FF3A20` |
| off-board nav | magenta `#FF3CF0` |
| fuel | light purple `#C78CFF` |
| unavailable | grey `#8C9296` |
| attitude sky / ground | `#2F7FD0` / `#6B4A2E` |

**Page recipes** (suggested default: P1 `TSD1`, P2 `FCS` or `FUEL`, P3 `DAS`, P4 `TFLIR`; close to LM Fig. 16 [4]):
- **TSD (HSD mode)**: ownship cyan at 62 % down; range rings at 10/20/30/40 nm (white 2 px); compass rose on the 20 nm ring with ticks every 10 deg; route as white lines with numbered circles; tracks: hostile red triangle, unknown yellow square, friendly green circle, each with a velocity stick; radar cone dashed green; range arrows up/down top-left. MEASURED [4][5].
- **EFI**: top 60 % attitude ball with heading tape above, airspeed dial left, altitude dial right; bottom 40 % HSI rose.
- **ENG**: 2 rows x 3 dials: THRUST, EGT, NOZZLE / N1, N2, OIL; between them boxed digits FF, HYD1, HYD2; A-ICE soft key. SOURCED [5] sim.
- **FUEL**: plan-form tank blocks filling with purple, boxed TOT/INT/EXT, JOKER/BINGO in cyan, hatched yellow/black DUMP and EMER REFUEL keys.
- **SMS**: jet plan outline, bay doors, store glyphs on stations.
- **DAS**: greyscale IR image, FOV box, cyan bearing/elevation text. **TFLIR (EOTS)**: greyscale IR, green circle + white cross with inner box, range/laser text at bottom.
- **ICAWS**: black text on yellow block list. **COMM**: 3 radio rows, keypad.
- Tactical master modes: NAV, A-A, A-S. SOURCED [5] sim.

Emissive: day 1.0, night 0.08 to 0.15. Glass: roughness 0.12, black under-layer, faint canopy-bow reflection.

### A3. Fixed instruments and panels

Layout from the plan/front diagrams in [5] p34/p39, scaled by PCD = 0.508 m (612 px/m). **MEASURED [5]** for X and sizes; Y/Z ESTIMATE by fitting to A5.

- **Control strip under PCD**: HMD BRT rocker, HMD mode knob (OFF/NIGHT/AUTO/DAY), VIDEO BRT, VIDEO CONT, MFD NIGHT/DAY knob, BRT rocker. White silk-screen legends.
- **Centre pedestal** (0.176 m wide), top row: left = 3 round comm knobs (COM A, COM B, COM C/backup) + **MASTER ARM** toggle; right = **Standby Flight Display**, about 0.075 m square unit with a 0.062 m screen: blue/brown ADI, speed/alt tapes, two keys + baro knob below. Below: blank/stowage panel 0.145 x 0.092 m; then a taper to a round connector; pedal-adjust handle on the left flank.
- **Left auxiliary console, inner panel (landing gear)**, top to bottom: HOOK button (STOVL on B) -> **landing gear lever** -> red guarded EMER GEAR extension -> landing light switch. Handle: 90 mm black lever, wheel/paddle knob 35 mm, translucent red when in transit (glow is ESTIMATE). Travel up/down about 60 deg (ESTIMATE).
- **Left auxiliary, outer panel**: EMER JETT rotary knob on **yellow/black hatched** plate; brake counter; parking brake switch.
- **Right auxiliary, inner panel**: **AUTO RECOVERY** red guarded switch on a **yellow/black hatched** plate. Outer: master zeroize knob.
- **Left console**, front to back: FCS panel (FCS reset, rudder trim), throttle track, defog lever (outboard), canopy switch, engine panel (ENGINE switch, start), then PTMS panel (ICC1/2/3, battery, IPP, cabin pressure) and a storage box.
- **Right console**: side-stick assembly, folding **armrest**, data receptacle, storage. Almost no switches (SOURCED [5] sim). **TRS (canopy cut) handle** on the right wall, seat SAFE/ARM lever at the right of the seat pan.
- **Map lights**: two small swivel lamps at the PCD coaming top corners.
- **Grab handles**: a slim grey vertical handle on each leg of the canopy bow, about 0.16 m long. MEASURED [4].

### A4. Controls

| | Throttle (left) | Side stick (right) |
|---|---|---|
| Travel | **9 in (0.229 m) straight fore-aft, linear not arced** SOURCED [7] | about **+/-6 deg** pitch and roll SOURCED [7] (2008 brief); about 1.5 in at the grip, simulator test, from search excerpt only [8] |
| Shape | wide low wedge ("cow pie"), palm-down, about 0.15 L x 0.14 W x 0.10 H, taller inboard horn with thumb hats, sloping outboard | compact pistol grip, about 0.13 m tall above boot, canted about 10 deg inboard, flared head with 4 hats, **red** pickle button, trigger, paddle switch at base |
| Switches | T1 cage, T2 weapons, T3 cursor slew (big round), T4 speedbrake, T5 chaff/flare, T6 APC, T7 comm, T8 management wheel, T9 speed hold, T10 polarity, T11 ext lights, T12 detent override SOURCED [5] sim | trim, TMS, DMS, CMS, weapon release, trigger, paddle S9 |
| Colour | charcoal `#26282A`, rough 0.7 | same; hats `#3A3C3E`, button `#C8261C` |
| Detents | software-generated AB gate; launch gate on C SOURCED [7] | soft stops, asymmetric roll force SOURCED [7] |

Animation: `stickAngle = 6deg * cmd`; `throttleZ = zIdle - 0.229 * t`; AB gate at `t = 0.77` (ESTIMATE). Rudder pedals +/-0.05 m (ESTIMATE).

### A5. Cockpit coordinate table (EYE frame, metres)

Widths and plan offsets MEASURED [5]; canopy MEASURED [1][2][5]; everything else ESTIMATE.

| Element | X | Y | Z | Size / notes |
|---|---|---|---|---|
| **Eye point** | 0 | 0 | 0 | IPD 0.063; helmet radius 0.15, centred (0, +0.03, +0.08) |
| PCD active, centre | 0 | -0.295 | -0.540 | normal tilted 20 deg up |
| PCD top edge | +/-0.254 | -0.200 | -0.575 | |
| PCD bottom edge | +/-0.254 | -0.390 | -0.505 | |
| PCD bezel outer | +/-0.284 | -0.170 .. -0.420 | -0.586 .. -0.494 | depth 0.02 |
| Glareshield aft lip | +/-0.29 | -0.150 | -0.600 | 14 deg below horizon; radius 12 mm |
| Glareshield forward end | +/-0.16 | -0.42 | -1.38 | meets windscreen base; the glass is only +/-0.18 wide here, so +/-0.25 would poke through it |
| Boresight/camera unit | 0 | -0.145 | -0.66 | 0.05 x 0.03 x 0.06, top stays below 11 deg down |
| Control strip | +/-0.085 | -0.445 | -0.49 | 0.17 x 0.045, clears bezel above and pedestal below |
| Pedestal front face | +/-0.088 | -0.47 .. -0.74 | -0.48 .. -0.40 | leans aft going down |
| Standby display centre | +0.034 | -0.515 | -0.462 | 0.075 square, 5 mm proud of the pedestal face |
| Comm knobs / MASTER ARM panel | -0.044 | -0.52 | -0.462 | 0.072 x 0.095 |
| Left/right aux inner panel | +/-(0.290..0.365) | -0.28 .. -0.60 | -0.55 .. -0.42 | faces aft and slightly inboard (15 deg); starts outboard of the +/-0.284 PCD bezel |
| Left/right aux outer panel | +/-(0.365..0.420) | -0.40 .. -0.58 | -0.50 .. -0.42 | |
| **Gear lever knob** | -0.325 | -0.43 (up) / -0.51 (down) | -0.44 | |
| HOOK button | -0.325 | -0.31 | -0.53 | |
| EMER JETT knob | -0.392 | -0.45 | -0.46 | dia 0.035 |
| AUTO RECOVERY | +0.328 | -0.42 | -0.47 | hatched plate 0.06 x 0.05 |
| Left console top | -0.278 .. -0.525 (aft part to -0.605) | -0.60 | -0.44 .. +0.355 | slopes down 5 deg inboard |
| Right console top | +0.270 .. +0.484 | -0.60 | -0.44 .. +0.355 | |
| **Throttle grip centre** | -0.355 | -0.50 | -0.10 idle -> -0.33 max AB | |
| **Stick pivot / grip top** | +0.322 | -0.60 / -0.44 | -0.23 | |
| Armrest pad | +0.33 | -0.545 | -0.04 | 0.11 x 0.045 x 0.03 |
| Seat reference point | 0 | -0.82 | +0.02 | |
| Seat pan | +/-0.222 | -0.80 aft, -0.74 front | +0.02 .. -0.40 | thigh ramps at front |
| Seat back | +/-0.20 | -0.80 .. -0.10 | +0.05 .. +0.24 | recline 15 deg (what these end points give) |
| Headbox (black, wedge) | +/-0.21 | -0.12 .. +0.22 | +0.24 .. +0.50 | helmet back is at +0.23 |
| Ejection loop | 0 | -0.66 | -0.38 | 0.10 wide x 0.09 high, tube 14 mm |
| Harness QRB | 0 | -0.58 | -0.16 | dia 0.075 disc |
| Pilot thigh axis | +/-0.10 (hip) -> +/-0.17 (knee) | -0.68 -> -0.56 | +0.0 -> -0.42 (knee) | radius 0.085 -> 0.065; knees sit either side of the pedestal as in [4] Fig. 16 |
| Shin / boot | +/-0.17 | -0.56 -> -1.00 | -0.42 -> -0.88 | |
| **Rudder pedals centre** | +/-0.177 | -0.88 | -0.95 | 0.139 W x 0.12 H, 3 vertical slots, bare grey metal |
| Floor | +/-0.27 | -1.10 | -1.05 .. +0.0 | runs under the pedals |
| Side wall / sill inner | +/-0.52 | -0.46 | -0.42 | rises aft, see A6 |

**Sight-line checks** (geometry, derived): over-the-nose about **13 deg** down (nose skin at `st 1.5, y 0.60` is the limiter); over the glass line about 32 deg down toward the bow foot (az 53), about 30 deg down directly abeam the eye. If the glareshield lip appears above 13 deg down, it is wrong.

**DAS see-through mask**: tag everything with `Y < glass line` plus seat, legs, consoles and airframe skins as occluders that the DAS layer replaces. Canopy glass, bow and PCD stay real.

### A6. Canopy

- Single-piece formed, **stretched acrylic**; thick windscreen ahead of the bow, thinner aft; A and C canopies common. SOURCED [1].
- **Forward-hinged** (hinge arms visible at the front of the frame in [1]).
- Flexible linear shaped charge bonded to the inner surface. No canopy jettison; canopy is severed. SOURCED [1][9].
- Sawtooth-free outline: pointed at the front, widest near the bow, clipped-corner point at the back.

Frame outline (FS frame, MEASURED [5]):

| Point | st | half-width | y | EYE z | EYE y |
|---|---|---|---|---|---|
| front tip | 1.76 | 0 | +0.53 | -1.59 | -0.49 |
| front shoulder | 2.05 | 0.30 | +0.51 | -1.30 | -0.51 |
| bow foot (widest) | 2.93 | 0.61 frame / 0.56 glass | +0.48 frame / +0.58 glass | -0.42 | -0.54 / -0.44 |
| widest ends | 3.55 | 0.61 / 0.56 | +0.65 / +0.75 | +0.20 | -0.37 / -0.27 |
| aft corner | 4.52 | 0.46 / 0.40 | +0.92 / +1.00 | +1.17 | -0.10 / -0.02 |
| aft tip | 4.82 | 0 | +1.25 | +1.47 | +0.23 |

Glass crown (centreline outer mould): `st:y` = 1.92:0.66, 2.25:0.90, 2.50:1.07, 2.76:1.19, 3.05:1.29, 3.50:1.35, 3.90:1.34, 4.30:1.30, 4.80:1.25. Windscreen slope about 33-36 deg (from these points).

Glass cross-section at max (half-width at height above glass line, MEASURED [2]): 0:0.56, 0.12:0.55, 0.27:0.50, 0.40:0.45, 0.49:0.38, 0.58:0.32, 0.67:0.23, 0.75:0. Near-parabolic arch, not a semicircle. Scale height linearly to the crown at each station.

**Bow frame** (internal arch, EYE frame): sweep a 55 mm (fore-aft) x 35 mm profile through `(+/-0.53,-0.44,-0.42) (+/-0.49,-0.30,-0.44) (+/-0.43,-0.15,-0.465) (+/-0.33,0.00,-0.49) (+/-0.25,+0.08,-0.505) (+/-0.14,+0.14,-0.515) (0,+0.17,-0.52)`. It leans forward going up. Top of arch is about 18 deg above the horizon. Matte black, `#121314`, roughness 0.75, thin grey-tan sealant line on the aft edge.

**Det cord pattern** (MEASURED [1], confirmed in photo [10]): one closed loop **behind the bow only**: up the aft face of the bow, back along both sills about 30 mm above the frame, and across a rear arch at `st ~4.05` with rounded corners; plus **one line along the crown centreline** from the bow to the rear arch. Not a zig-zag like a Harrier/Hawk. Cord 6 mm wide, light grey-tan `#A79F8C`, roughness 0.6. Small yellow tag on the rear arch, left side. Seen from the eye, the centreline cord passes directly overhead.

**Glass optics** (ESTIMATE, from [1][2][10]): transmission tint multiply `rgb(0.93, 0.87, 0.74)` looking level, stronger at grazing; exterior reflection smoky gold `#B08D57` to violet-brown at grazing. IOR 1.49, roughness 0.02, faint micro-scratches visible only near the sun. The coating composition is unpublished. Keep the inside tint subtle.

### A7. Seat: Martin-Baker US16E
- Zero-zero to 600 KEAS, 50,000 ft; powered seat height stroke 7.4 in (0.188 m); active arm and passive leg restraints. SOURCED [9]. Three-part airbag neck protection; harness is part of the seat. SOURCED [11].
- Appearance (MEASURED from photo [11]): **almost entirely black**: ribbed black fabric cushions, big black wedge headbox with a small red triangle logo, black/charcoal webbing, dark round QRB marked "turn to release", **yellow/black striped loop** at front centre.
- Fabric `#17181A` rough 0.95; webbing `#2B2D2F` rough 0.85; frame `#1D1F20` rough 0.5 metal 0.3; loop stripes `#F2C21A` / `#111`, 12 mm pitch.

### A8. Pilot gear (what is visible looking down)
Survitec ensemble: coverall, skeletal or full-coverage lower G garment, sleeved/sleeveless jacket with built-in life preserver and arm restraints, boots. SOURCED [12]. Colours sampled by eye from [12] and LM Fig. 16 [4]:

| Item | sRGB | Rough | Notes |
|---|---|---|---|
| Coverall / G-suit | `#59614F` (sage) | 0.92 | zips, knee pocket, strap across mid-thigh, hose at left hip |
| Jacket / LPU collar | `#4A5142` | 0.9 | puffy collar |
| Gloves | `#A9ADA8` light grey (LM figure) or sage `#6A7160` | 0.85 | pick one; LM shows light grey |
| Boots | `#1E1D1B` black (LM) or tan-green (Survitec) | 0.6 | |
| Oxygen hose | `#2A2C2B` | 0.7 | corrugated |
| Restraint cords | `#3E4438` | 0.8 | |

### A9. Interior materials

| Surface | sRGB | Rough | Metal |
|---|---|---|---|
| Glareshield | `#0E0F10` | 0.95 | 0 |
| Panel faces | `#1C1E1F` | 0.7 | 0 |
| Cockpit structure, consoles (cool dark grey) | `#4B4F50` | 0.65 | 0 |
| Structure in shadow / tub | `#2A2C2C` | 0.8 | 0 |
| Legends | `#D9DDD8`, NVG-green backlight `#7CFF9A` at night | - | emissive 0.3 |
| Hatch | `#E3B71C` / `#141414`, 45 deg, 10 mm | 0.6 | 0 |
| Emergency red | `#B8231A` | 0.45 | 0 |
| Pedals, bare fittings | `#8A8D8E` | 0.4 | 0.8 |
| Canopy frame inside | `#5A5D5D` | 0.6 | 0 |

LM's figure reads slightly olive, the sim reads neutral grey. Either is defensible.

---

## B. EXTERIOR

### B1. Overall dimensions

| | F-35A | F-35C | Tag |
|---|---|---|---|
| Length | 15.67 m (51.4 ft) | 15.70 m (51.5 ft) | SOURCED [13][40] |
| Span | 10.67 m (35 ft) | 13.11 m (43 ft); folded 9.09-9.11 m | SOURCED [13][14][15] |
| Height | 4.38 m (14.4 ft); drawing in [5] says 14.19 ft | 4.48 m (14.7 ft) | SOURCED [40] |
| Wing area | 42.7 m2 (460 ft2) | 62.1 m2 (668 ft2) | SOURCED [13][14] |
| Tailplane span | 6.86 m (22.5 ft) | 8.02 m (26.3 ft) | SOURCED [40] (an early student source [16] says 28.3 ft: superseded) |
| Wheel track / base | 4.34 m / 6.02 m | not found | SOURCED [3] |

### B2. Fuselage loft stations (F-35A; C fuselage identical for our purposes)

MEASURED from the 3-view [2] (45.4-46.1 px/m) cross-checked with [5]. `w` = max half-width, at height `yw` (chine line). `top`, `bot` = centreline extents. `wb` = half-width of flat bottom (ESTIMATE). Section type below.

| st | w | yw | top | bot | wb | Type | What is here |
|---|---|---|---|---|---|---|---|
| 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | - | tip |
| 0.25 | 0.11 | 0.01 | 0.12 | -0.13 | 0.02 | N | radome |
| 0.50 | 0.26 | 0.03 | 0.23 | -0.23 | 0.04 | N | |
| 1.00 | 0.44 | 0.07 | 0.40 | -0.40 | 0.08 | N | |
| 1.30 | 0.50 | 0.11 | 0.48 | -0.50 | 0.12 | N | radome joint, EOTS starts |
| 1.75 | 0.55 | 0.15 | 0.62 | -0.58 | 0.20 | N | DAS window, canopy tip |
| 2.25 | 0.62 | 0.20 | 0.58* | -0.55 | 0.30 | F | (*sill; canopy above) |
| 2.93 | 0.70 | 0.26 | 0.48* | -0.57 | 0.40 | F | bow foot, nose gear bay |
| 3.50 | 0.77 | 0.31 | 0.64* | -0.62 | 0.48 | F | |
| 4.00 | 0.82 | 0.36 | 0.78* | -0.64 | 0.55 | F | DSI bump starts |
| 4.25 | 0.88 | 0.38 | 1.29 | -0.64 | 0.58 | F | intake lip apex (outboard) |
| 4.75 | 1.68 | 0.22 | 1.26 | -0.66 | 0.75 | I | intake fully merged |
| 5.50 | 1.72 | 0.18 | 1.20 | -0.70 | 1.00 | I | |
| 6.25 | 1.74 | 0.15 | 1.18 | -0.81 | 1.15 | I | dorsal DAS, weapon bay starts |
| 7.00 | 1.79 | 0.18 | 1.12 | -0.83 | 1.20 | I | |
| 7.50 | 1.98 | 0.22 | 1.12 | -0.81 | 1.20 | B | wing root strake begins |
| 8.25 | 1.95 | 0.10 | 1.09 | -0.83 | 1.15 | B | wing joins (body side) |
| 9.00 | 2.10 | 0.02 | 1.07 | -0.86 | 1.10 | B | gear bay bulge under wing |
| 10.00 | 2.30 | 0.02 | 1.03 | -0.86 | 0.95 | B | main gear |
| 11.00 | 1.95 | 0.15 | 1.01 | -1.07 | 0.60 | B | lowest point, engine belly |
| 11.75 | 1.75 | 0.28 | 0.98 | -0.90 | 0.55 | T | fins start |
| 12.50 | 1.80 | 0.38 | 0.95 | -0.70 | 0.50 | T | |
| 13.00 | 1.70 | 0.40 | 0.92 | -0.58 | 0.45 | T | |
| 13.34 | 0.70 nozzle | 0.22 | 0.92 | -0.48 | - | Z | serrated shroud end |
| 14.02 | 0.40 nozzle | 0.24 | 0.64 | -0.12 | - | Z | nozzle exit |
| 13.4-15.0 | tail booms x 0.75..1.45 | 0.30 | 0.42 | 0.05 | - | - | carry tailplane pivots |

Section types (normalise, then resample to 48 points):
- **N**: circle blended to a soft chine: upper = superellipse n = 2.0, lower n = 2.2, tangent break of about 25 deg at `yw`.
- **F**: "diamond": from chine up to the canopy sill almost straight, leaning in about 45 deg; from chine down a flat facet leaning in 25-30 deg to `wb`, then flat bottom.
- **I**: spine crown radius 0.45 m at top; straight shoulder from `(0.50, top-0.18)` to `(1.58, 0.46)`; short vertical cheek to `(w, yw)`; flat lower side leaning **inward** to `(1.35, bot+0.12)`; flat belly. Front silhouette half-widths by y: +0.98:0.45, +0.81:0.69, +0.64:0.99, +0.46:1.58, +0.02:2.3 (gear bulge), -0.24:1.85, -0.33:1.67, -0.50:1.52, -0.76:1.34, -0.85:1.24. MEASURED [2].
- **B**: type I with shoulder flattening into the wing upper surface at `y ~ +0.27`.
- **T**: round engine hump radius 0.75 centred `y 0.22`, blended to flat boom decks at `y 0.42`.

### B3. Wing (planform, FS frame, right side; mirror for left)

| Point | F-35A st, x | F-35C st, x |
|---|---|---|
| strake start | 7.09, 1.78 | (none, LE runs to the body) |
| strake / LE break | 7.90, 2.25 | 6.91, 1.79 (LE meets body) |
| tip LE | 9.98, 5.33 | 10.11, 6.55 |
| tip TE | 11.52, 5.33 | 11.87, 6.55 |
| root TE | 12.41, 1.79 | 12.90, 2.23 |

MEASURED [5] for A (extends to 42.7 m2, matches the published area). C: TE MEASURED [16b] at 6 cm/px; LE moved 0.24 m forward of the measured line so the reference area comes to the published 62.1 m2 (ESTIMATE).
- LE sweep **34.1-34.3 deg**; TE **13-14 deg forward-swept** (SOURCED [3] 34.13 / -13.01; MEASURED 34.3 / 14.0).
- Reference trapezoid to centreline: A: root 6.46 m, tip 1.57 m (SOURCED [3]), MAC 4.51 m. C: root 7.73, tip 1.76 (derived from the table above).
- Section: thin, assume NACA 64A-206-like, 6 % root to 4.5 % tip (assumption used by [3]; real airfoil not public). Wing plane `y +0.27` root to `+0.30` tip, dihedral about 0.
- LE flap: full span outboard of the break, chord 0.40 m. TE flaperon (A): x 1.79 to 4.82, hinge line `(11.71,1.79)-(10.94,4.82)`. C: flaperon to the fold, **separate aileron outboard**; fold line at x = **4.55**.

### B4. Tailplane and fins

| Tailplane | F-35A st, x | F-35C st, x |
|---|---|---|
| LE root | 12.70, 1.90 | 12.97, 2.17 |
| tip LE | 13.73, 3.42 | 14.20, 4.01 |
| tip TE | 15.09, 3.42 | 14.98, 4.01 |
| aft point | 15.70, 1.01 | 15.70, 1.00 |
| inner edge | 14.14, 0.78 | 14.30, 0.82 |

All-moving, plane at `y ~ +0.30`, 4 % thick, pivot about `(14.0, 1.1)`. Edges parallel to the wing edges. C values are an ESTIMATE scaled to the 26.3 ft span; the wing TE to tail LE gap is only about 6 cm at x 2.17, so check for clipping when the surfaces deflect.

| Fin (A and C) | st | x | y |
|---|---|---|---|
| root LE | 11.50 | 1.45 | +0.42 |
| tip LE | 13.53 | 2.16 | +2.40 |
| tip TE | 14.82 | 2.16 | +2.40 |
| root TE | 13.90 | 1.42 | +0.50 |
| rudder hinge | 13.33 -> 14.27 | | +0.52 -> +2.40 |

- Cant **20-22 deg outward** (MEASURED [2][5]; no published figure found). The older 3-view puts the tip at y +2.57; the later line drawing +2.40. Use +2.40.
- LE sweep about 45 deg in side view.

### B5. Intakes (DSI)
- Fixed compression bump + edge-aligned **forward-swept cowl**, no splitter plate, no bleed; feeds a bifurcated serpentine duct. SOURCED [17].
- Lip polygon, right side `(st, x, y)`: outboard apex `(4.22, 1.45, +0.16)`; upper inner `(4.74, 0.99, +0.40)`; lower outer `(4.80, 1.17, -0.52)`; lower inner `(4.80, 0.63, -0.52)`. In front view: a leaning quadrilateral, wider at the top. MEASURED [2][5].
- **Bump**: half-ellipsoid on the fuselage side, centre `(4.75, 0.72, -0.05)`, semi-axes 0.75 (st) x 0.24 (x) x 0.42 (y). Bulges over the inner edge of the opening.
- Lip thickness 15 mm; interior goes to `#0B0B0C` within 0.8 m.

### B6. Nozzle
- Low-observable axisymmetric, common to A and C. SOURCED [17].
- Shroud ends at `st 13.34`, r 0.70, with fine sawtooth. **15 petals** (ESTIMATE), each ending in a V-tooth, to `st 14.02`. Exit radius 0.40 cruise/MIL, 0.52 AB (ESTIMATE). Axis `y +0.22`.
- Petals `#3B4048` blue-grey, rough 0.45, metal 0.7; interior `#6E6A62` ceramic. AB: core `#FFF1D0`, plume `#FFB36B` to violet, 4-6 shock diamonds, length 5-7 m.

### B7. EOTS window
- Chin fairing `st 1.13` to `1.99`, half-width 0.36, y -0.12 down to **-0.61**. MEASURED [5].
- Faceted: **7 panes** by eye: 2 large side panes, 2 lower panes meeting at a keel ridge, front and aft triangles (photo [18]). Metal framing 20 mm `#8C8C88`. Glass deep blue-teal `#1E3A52`, rough 0.05, strong spec, faint red/amber interior.

### B8. DAS apertures (AN/AAQ-37)
Six identical sensors, **95 x 95 deg FOV each**, overlapping to a full sphere. SOURCED [4]. Band **MWIR**, SOURCED [4]. Locations SOURCED [19] (forum, quoting a published article; LM Fig. 4 [4] labels only the two upper ones); coordinates MEASURED (1-4 rechecked on the 3-view [2]), belly pair least certain (+/-0.4 m).

| # | Location | FS (st, x, y) | EYE (x, y, z) | Boresight (EYE unit vector) |
|---|---|---|---|---|
| 1 | nose top, ahead of windscreen, **8 cm left of centre** | 1.58, -0.08, +0.60 | -0.08, -0.42, -1.77 | (0, +0.707, -0.707) |
| 2 | spine, ahead of refuel receptacle | 6.36, 0, +1.15 | 0, +0.13, +3.01 | (0, +0.707, +0.707) |
| 3 | left side of nose, below chine | 1.94, -0.53, -0.13 | -0.53, -1.15, -1.41 | (-1, 0, 0) |
| 4 | right side of nose, below chine | 1.94, +0.53, -0.13 | +0.53, -1.15, -1.41 | (+1, 0, 0) |
| 5 | belly, forward one of the pair | 6.0, 0, -0.80 | 0, -1.82, +2.65 | (0, -0.707, -0.707) |
| 6 | belly, aft one of the pair | 6.7, 0, -0.83 | 0, -1.85, +3.35 | (0, -0.707, +0.707) |

- Pointing: sides look straight left/right, the other four look **diagonally** (up-fwd, up-aft, down-fwd, down-aft). ESTIMATE: inferred from the window positions and the need for six 95 deg cameras to close a full sphere. This set tiles the sphere: 4 cameras at 90 deg steps in the pitch plane + 2 lateral = a cube rotated 45 deg about X, with 2.5 deg spare per camera edge (5 deg overlap). **Roll the square fields of #3 and #4 by 45 deg about their boresight** or gaps open (about 0.8 % of the sphere, checked numerically).
- **Shader selection**: for view direction `d`, use the camera with max `dot(d, boresight)`; blend over about 3-5 deg at seams. **Looking straight down lands exactly on the seam between #5 and #6**, so a subtle seam/gain step under the pilot's feet is physically right.
- **Parallax**: apertures sit 1.8 to 3.8 m from the eye. Negligible beyond 100 m, noticeable on deck and in close formation. Error angle about `offset / range`.
- Windows: small hex/diamond panes 0.12-0.18 m in a sawtooth panel, glass `#2A1E1A` with red-amber glint.

### B9. Exterior materials

| Surface | sRGB (ESTIMATE) | Rough | Metal |
|---|---|---|---|
| Main skin, FS 36170 (number SOURCED [20], modelling sources) | `#62625D` | 0.48 | 0.35 |
| RAM edge / panel-seam strips (lighter, slightly warm) | `#7D7C74` | 0.6 | 0.15 |
| Radome | `#6B6A64` | 0.5 | 0.2 |
| Low-vis markings, FS 36231-ish [20] | `#8B8F90` | 0.6 | 0.1 |
| Canopy frame | same as strips | | |
| Gear, bays, door insides | `#E9EAE6` | 0.4 | 0 |
| Tyres | `#1B1B1B` | 0.9 | 0 |

The skin has metal flake: looks **tan-silver in sun, near-black in shade**. Use anisotropic-free metallic flake noise and moderate roughness, plus sawtooth lighter tape outlines around spine panels, bays, flaps and wing LE. Navigation lights: red left tip, green right tip.

---

## C. FLIGHT MODEL

### C1. Inputs

| | F-35A | F-35C | Tag |
|---|---|---|---|
| Empty | 13,290 kg (29,300 lb) | 15,785 kg (34,800 lb) | SOURCED [14] |
| Internal fuel | 8,278 kg | 8,958 kg | SOURCED [13][14] |
| Max TO | 31,800 kg class | 31,800 kg class | SOURCED [5] sim manual |
| **Sim default mass** (about 50 % fuel, 2-4 AAM) | 18,300 kg | 20,900 kg | ESTIMATE |
| Thrust SLS AB / MIL | 191.3 kN / 124.6 kN (43,000 / 28,000 lbf "class") | same | SOURCED [39] (engine maker). LM's own sheets [13][40] print 40,000 / 25,000 lb (uninstalled), so say "43,000 lb class" in public text |
| g limit | +9.0 / -3 | +7.5 / -3 | + SOURCED [13][40] (F-35B is +7.0); -3 g flown on A [21] forum, C assumed |
| AoA limit | **50 deg**; 110 deg reached in test | same | SOURCED [21][22] |
| Max Mach / placard | **1.6** / 700 KCAS | same | Mach SOURCED [5]; 700 kt SOURCED [5] sim |
| Gear limit | 300 KCAS / M 0.65 | same | SOURCED [5] sim |
| Approach | 155 kt at 40,000 lb | 135 kt at 40,000 lb; 135-140 KCAS at **12.3 deg AoA**; max trap about 46,000 lb | SOURCED [23] forums quoting programme staff |
| Spec sustained g (relaxed, 2012) | 4.6 | 5.0 | SOURCED [24]; condition M 0.8 / 15,000 ft is from memory |
| SFC | 0.886 lb/lbf/h MIL; AB 1.9 (ESTIMATE) | same | SOURCED [5] |
| Ixx, Iyy, Izz (kg m2) | 28e3, 150e3, 172e3 | 42e3, 165e3, 200e3 | ESTIMATE |

### C2. Aerodynamics (all ESTIMATE, tuned to C3)

Lift, alpha in degrees, S = reference area:
```
CLa   = 0.063/deg                       // 3.61/rad, vortex-lattice, SOURCED [3]
CL    = 0.063*a                         a <= 18
CL    = 1.134 + 0.040*(a-18) - 0.0009*(a-18)^2   18 < a <= 40     // peak about 1.58 at 40
CL    = 1.58 * cos(a-40) * (1 - 0.008*(a-40))    a > 40
usable CLmax with manoeuvre flaps = 1.70 (add +0.12 for a > 10, M < 0.9)
gear/flaps down: +0.27                  // gives CL 1.04 at 12.3 deg: matches 46,000 lb C at 140 kt
Mach: CLa * 1/sqrt(1 - 0.6 M^2) for M < 0.9; hold to 1.1; then * 0.9/sqrt(M^2 - 0.4)
```
A forum estimate puts trimmed CLmax near 1.9; the true value is not public.

Drag `CD = CD0(M) + K(M)*CL^2 + 0.22*max(0,|CL|-0.45)^2`; for a > 30 blend to `CD = 2.0*sin^2(a)`.

| M | 0-0.8 | 0.9 | 0.95 | 1.0 | 1.05 | 1.1 | 1.2 | 1.4 | 1.6 |
|---|---|---|---|---|---|---|---|---|---|
| CD0 A | .0165 | .0190 | .0260 | .0365 | .0445 | .0480 | .0490 | .0475 | .0470 |
| CD0 C | .0150 | .0170 | .0225 | .0310 | .0370 | .0395 | .0395 | .0375 | .0365 |

K (M 0.8 / 1.0 / 1.2 / 1.6): A .150 / .185 / .280 / .420; C .140 / .175 / .270 / .410. Increments: gear +0.020, speedbrake (control-surface blend) +0.040, bay doors +0.006, hook +0.003.

Thrust (installed):
```
th = T/288.15;  d0 = (p/101325)*(1+0.2M^2)^3.5;  th0 = th*(1+0.2M^2);  e = max(0,(th0-1.07)/th0)
T_AB  = 0.95*191300*d0*(1 - 0.15*sqrt(M) - 1.5*e)
T_MIL = 0.95*124600*d0*(1 - 0.22*sqrt(M) - 2.2*e)
idle  = 0.05*T_MIL;  spool: 1st-order tau 1.0 s up, 0.7 s down; AB light 0.6 s
```

### C3. What this model produces (computed)

| | F-35A 18.3 t | F-35C 20.9 t |
|---|---|---|
| Sustained g, M 0.8, 15,000 ft | **4.6** | **5.1** |
| Corner speed SL (CLmax 1.7) | **370 KCAS** (9 g, 26 deg/s) | **300 KCAS** (7.5 g, 27 deg/s) |
| Best sustained turn SL | 16 deg/s, 7.9 g, M 0.80 | 17 deg/s, 7.4 g, M 0.70 |
| 1 g stall speed SL | 123 KCAS | 109 KCAS |
| Ps at SL, M 0.85 | 290 m/s | 240 m/s |
| M 0.8 to 1.2 at 30,000 ft, level | 48 s | 66 s |
| Max level M at 36,000 ft, unlimited | 2.2: **clamp to 1.6** | 2.0: clamp to 1.6 |
| Max level M at SL, AB | 1.36 -> clamp at 700 KCAS (M 1.06) | same clamp |
| L/D max | 10.1 | 10.9 |

The real C is slower through the transonic region than this: the 2012 relaxation added 8 s (A) and at least 43 s (C) to the M 0.8-1.2 requirement (SOURCED [24]). Multiply C's CD0 for M 0.95-1.2 by 1.15 if you care.

### C4. Control laws (ESTIMATE; arcade-realistic)
- Pitch: stick commands g (cruise): `nz_cmd = 1 + stick*(nzMax-1)` aft, to -3 forward, with 1 g hold and turn compensation. Below corner speed blend to AoA command, cap 50 deg. Pitch rate cap 40 deg/s, onset 6 g/s, short period 3.5 rad/s, damping 0.8.
- Roll rate max (deg/s): `220 * clamp(qbar/12000,0.25,1) * (1 - 0.65*smoothstep(12,35,alpha)) * (1 - 0.35*(nz-1)/8)`; C x 0.8. tau 0.25 s. No official roll-rate number found; forum claims reach "over 300", unverified.
- Yaw at high AoA: pedal turn up to **28 deg/s** below about 200 KCAS (SOURCED [25], one pilot's remark via forum).
- Auto-throttle and velocity-vector hold on approach (Delta Flight Path): stick commands flight-path change around -3.5 deg.
- Buffet: start 0.02 g at 12 deg AoA, peak 0.12 g at 20-26 deg, 8-14 Hz.

---

## D. AIRCRAFT CARRIER (Nimitz class; Ford deltas in D4)

Ship frame: `s` = metres forward of the stern ramp, `X` = + to starboard of the hull centreline, `Y` = above waterline. (X, Y, s) is left-handed: in three.js use `(x, y, z) = (X, Y, -s)`, otherwise the island and angled deck come out mirrored.

### D1. Key numbers

| Item | Value | Tag |
|---|---|---|
| Length overall / waterline | 332.8 m / 317.0 m | SOURCED [26] |
| Beam deck / waterline | 76.8 m / 40.8 m | SOURCED [26] |
| Draft | 11.3 m | SOURCED [26] |
| Deck height above water | **about 19 m** (63 ft typical load; 60 ft often quoted) | SOURCED, from GlobalSecurity search excerpt [27] |
| Angled deck | **9.05 deg** to port; sources saying 14 deg are outliers | SOURCED, excerpt [27]; 9 deg [26] |
| Wires from ramp | 1: 51.8 m, 2: 64.0, 3: 76.3, 4: 88.8; barricade 83.3. Measured from the ramp **excluding** the round-down: add 3.05 m to get `s` (54.9, 67.1, 79.3, 91.9; barricade 86.3) | SOURCED [28] forum quoting NAEC-MISC-06900 |
| Forward end of angle | 239.6 m | SOURCED [28] |
| Landing strip width | 24.4 m between ladder lines; foul line to foul line 30-36 m | SOURCED [28] forum, imagery |
| Glideslope / hook touchdown | 3.5 deg; 70 m from ramp for the 3 wire; hook-to-ramp 4.3 m | SOURCED [28][29] |
| Catapults | 4; C-13 stroke 94.5 m, track 99 m | SOURCED, wiki excerpt [30] |
| Elevators | 4; 15.8 m deep, 21.3 m inboard edge, 25.9 m outboard edge | SOURCED, book excerpt [31] |
| Trap | stop in about 100 m; from 70 m/s that is about 2.5 g mean | [29] / derived |

### D2. Deck outline (polygon, s, X), MEASURED [32], clockwise from port quarter
Port: `(0,-19) (40,-21.5) (45,-41) (180,-38.6) (197,-42) (226,-42) (252,-20) (332,-13.4)`
Starboard: `(332,+13.6) (254,+18) (231,+35.6) (52,+34) (50,+31) (22,+25) (15,+18) (3,+19)`
Round-down at the stern: drop 1.0 m over the last 3 m. Deck edge: 1.2 m catwalk recess, nets, galleries.

### D3. Deck fittings, MEASURED [32]

| Item | s | X | Notes |
|---|---|---|---|
| Angled-deck centreline | 0 -> 240 | `+4.5 - 0.1593*s` | direction (sin, cos) of -9.05 deg |
| Island | 96 -> 127 | +20 -> +33 | base; roof about 16.5 m above deck, mast top about 39 m [33] |
| Radar/lattice mast behind island | 85 | +29 | 21 m tall [33] |
| Elevator 1 | 177 -> 203 | +19 -> +35 | starboard, forward |
| Elevator 2 | 132 -> 157 | +19 -> +35 | starboard, forward of island |
| Elevator 3 | 53 -> 79 | +18 -> +34 | starboard, aft of island |
| Elevator 4 | 48 -> 75 | -41 -> -24 | port |
| Cat 1 (bow stbd) | 225 -> 324 | +15.5 -> +7.3 | |
| Cat 2 (bow port) | 223 -> 322 | -5.8 -> -7.5 | |
| Cat 3 (waist inner) | 130 -> 229 | -21.5 -> -30 | |
| Cat 4 (waist outer) | 112 -> 211 | -35 -> -33 | |
| Blast deflectors 1-4 | 208, 200, 109, 92 | +17, -5.4, -21.5, -35 | 11 m wide x 4.3 m, raise to 50 deg (ESTIMATE) |
| Lens (IFLOLS) | 149 | -43 | port deck edge; 12 cells |
| LSO platform | 35 | -25 | port |

Markings and colours (ESTIMATE from imagery): deck non-skid `#3A3C3E` rough 0.95, with lighter tyre-scrubbed `#4A4B4B` and dark rubber streaks `#232425` in the landing area; landing-area edges white ladder lines, two parallel 0.3 m lines with 0.9 m rungs about every 22 m; centreline alternating yellow `#E3C21B` and white, 0.9 m wide; foul line red/white dashes; cat tracks steel `#6A6D6E` 0.4 m with steam slot; bow number white, 18 m tall; hull and island haze grey `#8D9599` rough 0.6; boot-topping black. Wires 36 mm cable, held 0.1 m above deck by springs. Steam wisps on Nimitz cats only.

Hull below deck: vertical sides at X +/-20.4 (waterline), sponson flare from Y 8 to Y 17 out to the deck outline; bow rake 12 m; bulbous bow only on CVN-76/77/78.

### D4. Ford class deltas
- Deck 332.8 m, 78 m (256 ft) wide; ship 337 m overall. SOURCED [34].
- Island **140 ft (42.7 m) further aft and 3 ft further outboard**, shorter in length but 20 ft taller. SOURCED [35].
- **3 elevators**: 2 starboard, both ahead of the island, 1 port. 4 EMALS catapults (no steam), 3 wires (AAG). SOURCED [36][37].
- MEASURED [38] from drawing: island `s 62-84, X +20..+36`, mast top 47 m above deck; elevators starboard `s 167-191` and `92-115`; port `s 47-71`.
- **Do not claim F-35C ops from Ford as routine**; use Nimitz class (Vinson, Lincoln, Washington have photographed F-35C use, Commons file titles).

### D5. Motion and launch
- Sea state 3-4 deck: pitch +/-0.7 deg at 11 s, heave +/-1.0 m at 9 s, roll +/-1.5 deg at 17 s. Wind over deck 25 kt. ESTIMATE.
- Cat shot (C, 25 t): 0 to 150 KCAS end speed with 25 kt wind = 64 m/s over 94.5 m: 2.3 s to 3.0 s, mean about 2.2 g. Derived.
- Pattern: 800 ft initial, 600 ft downwind, 3.5 deg glideslope. SOURCED [29] sim guide.

---

## E. Known gaps and conflicts
1. No public source gives eye-to-panel distance, PCD tilt, over-the-nose angle or console heights. A5 is a self-consistent fit, not data.
2. LM's Fig. 16 [4] looks like a composite; its bow appears narrower than the canopy drawing [1] allows. Bow width here follows [1].
3. Fin tip height differs by 0.17 m between two drawings; the side drawing's vertical scale also disagrees with its own height label by 8 %.
4. Resolved by LM Fast Facts [40]: F-35C tail span 26.3 ft, F-35C empty weight 34,800 lb.
5. Belly DAS stations: photo suggests 6.0/6.6, a promotional graphic 6.5/7.4.
6. Real lift, drag, roll rate and installed thrust are not public. Section C is a tuned game model.
7. FS 36170 comes from the modelling community, not an official paint document.
8. Several carrier values rest on forum, wiki or search-excerpt evidence, as marked.

## Sources
1. LM/ASIP 2009 canopy birdstrike briefing, "Approved for Public Release": http://d.zaix.ru/4HbS.pdf (p4-5)
2. F-35A 3-view, public domain: https://commons.wikimedia.org/wiki/File:Lockheed_Martin_F-35A_Lightning_II_3-view_drawing.png
3. Virginia Tech F-35A student analysis 2011: https://archive.aoe.vt.edu/mason/Mason_f/F35ASpr11.pdf
4. LM F-35 Mission Systems paper, "Approved for public release JSF18-502": https://sustainability.lockheedmartin.com/content/dam/lockheed-martin/eo/documents/webt/F-35_Mission_Systems_Design_Development_and_Verification.pdf
5. IndiaFoxtEcho MSFS F-35 manual (simulator): https://orbx-user-guides.storage.googleapis.com/indiafoxtecho-f35-msfs-user-guide-785939.pdf (p34, 38-44, 50-54, 120)
6. SLDinfo cockpit briefing 2012: https://sldinfo.com/2012/04/the-f-35-cockpit-enabling-the-pilot-as-a-tactical-decision-maker/ ; copy https://slideplayer.com/slide/10657249/ ; key.aero https://www.key.aero/article/lakenheaths-first-f-35-squadron (search excerpts)
7. Krumenacker, NAVAIR, active stick and throttle 2008: https://www.slideserve.com/rane/active-stick-throttle-for-f-35-joseph-krumenacker-navair-flight-controls-jsf-vehicle-systems
8. FlightGlobal simulator test (page now 404, excerpt only): https://flightglobal.com/news/articles/flight-test-f-35-simulator-virtual-fighter-215810
9. Martin-Baker US16E data sheet 2026: https://martin-baker.com/wp-content/uploads/2023/06/US16E-2026-Data-Sheet.pdf
10. In-flight photo: https://commons.wikimedia.org/wiki/File:F-35A_flight_(cropped).jpg
11. Ejection Site US16E page and photos: https://ejectionsite.com/mbmkus16e.html
12. Survitec F-35 pilot equipment: https://survitecgroup.com/pdf/displaypdf/survitec-f35-brochure.pdf ; https://survitecgroup.com/pdf/displaypdf/survitec-f35-pilot-ensemble.pdf
13. LM F-35A product card: https://www.f35.com/content/dam/lockheed-martin/aero/f35/documents/F-35A%20Product%20Card.pdf
14. Variant table (secondary, search excerpt): https://strategicinsightsreview.com/lockheed-martin-f-35-joint-strike-fighter/
15. Folded span (search excerpt): https://migflug.com/aircraft/f-35-lightning-ii/
16. Virginia Tech F-35C student analysis: https://archive.aoe.vt.edu/mason/Mason_f/JSFS05.pdf ; **16b** JSF programme slide, public domain: https://commons.wikimedia.org/wiki/File:F-35_A_B_C_Config.png
17. LM propulsion/air vehicle paper: https://sustainability.lockheedmartin.com/content/dam/lockheed-martin/eo/documents/webt/F-35_Air_Vehicle_Technology_Overview.pdf
18. EOTS photo: https://commons.wikimedia.org/wiki/File:F-35_EOTS_12-5054.jpg
19. DAS location thread (forum): https://www.f-16.net/forum/viewtopic.php?f=62&t=52687
20. Paint references: https://www.cybermodeler.com/aircraft/f-35/f-35b_profile01.shtml ; https://www.britmodeller.com/forums/index.php?/topic/235050230-f-35-colour/page/2/ ; https://forum.gmodelart.com/f-35-lightning-ii-camouflage-have-glass/ (search excerpts)
21. AoA / g quotes (forum repost, excerpt): https://www.f-16.net/forum/viewtopic.php?t=27186
22. FlightGlobal kinematics (excerpt): https://www.flightglobal.com/in-focus-lockheed-claims-f-35-kinematics-better-than-or-equal-to-typhoon-or-super-hornet/108711.article
23. Approach data (forums, excerpts): https://www.f-16.net/forum/viewtopic.php?f=60&t=27880 ; https://www.pprune.org/military-aviation/478767-no-cats-flaps-back-f35b-13.html
24. FlightGlobal on DOT&E 2012 (excerpt): https://flightglobal.com/pentagon-lowers-f-35-performance-bar/108424.article
25. Pedal turn (forum, excerpt): https://www.f-16.net/forum/viewtopic.php?f=22&t=52503
26. https://en.wikipedia.org/wiki/Nimitz-class_aircraft_carrier
27. GlobalSecurity CVN-68 (page blocked, excerpts only): https://www.globalsecurity.org/military/systems/ship/cvn-68-design.htm ; https://www.globalsecurity.org/military/systems/ship/cvn-68-structure.htm
28. https://www.airwarriors.com/community/threads/carrier-dimensions.23820/
29. DCS Supercarrier guide (simulator): https://server.3rd-wing.net/public/Bureau_4thMEG/Procedures_communes/DCS%20Supercarrier%20Operations%20Guide%20EN.pdf
30. https://baike.baidu.com/en/item/USS%20Nimitz%20CVN-68/1530820 (excerpt)
31. Elward, Nimitz-Class Aircraft Carriers (excerpt): https://dn720006.ca.archive.org/0/items/nimitz-class-aircraft-carriers./nimitz-class-aircraft-carriers..pdf
32. Deck plan: https://www.navysite.de/cvn/flightdeck.htm (image nicks.gif)
33. Side profile: https://commons.wikimedia.org/wiki/File:Nimitz_Class.png
34. https://en.wikipedia.org/wiki/USS_Gerald_R._Ford ; https://allhands.navy.mil/Features/Ford/ (excerpts)
35. https://sldinfo.com/2015/01/crafting-the-gerald-r-ford-flight-deck-enlarging-the-operational-space/ (excerpt)
36. https://www.twz.com/sea/why-the-ford-class-carriers-island-superstructure-is-located-so-far-back (excerpt)
37. https://www.armyrecognition.com/military-products/navy/aircraft-carriers/gerald-r-ford-class (excerpt)
38. https://commons.wikimedia.org/wiki/File:Ford_class.png ; https://commons.wikimedia.org/wiki/File:World_Navy_Aircraft_carries_in_scale.png
39. Pratt & Whitney F135 CTOL/CV product card: https://app.prattwhitney.com/download/F135-CTOL.pdf
40. LM F-35 Fast Facts, Aug 2020 (all variants): https://www.lockheedmartin.com/content/dam/lockheed-martin/aero/documents/F-35/F35FastFacts8_2020.pdf
