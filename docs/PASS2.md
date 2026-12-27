# Pass 2: image quality pass on the merged game (read docs/CONTRACT.md first; its working rules still apply)
The game is merged in src/ and runs. User's words: "do a post processing pass to make it even more amazing, more volumetric ambient shadows and all". So: depth, contact, volume, light you can feel. It must still look like a photograph / shipped AAA flight game, never like a filter. Restraint beats strength: no crushed blacks, black halos, milky fog, orange-teal, or heavy vignette.

## Setup
- Your copy: work/<key>/src (already a copy of the merged src/). Edit only there and only the files you own. Need something elsewhere? Smallest change in your copy, and list it (file, exact old -> new, why) in your report. Never edit root src/, other work dirs, docs/, tools/ or tests/. No git, no installs.
- Run from the project root: `node tools/shot.mjs --root work/<key> --out work/<key>/shots/x.png --pose forward,down` (options in its header; poses in tools/poses.json). It builds, takes a GPU lock with two slots and uses real Chrome. Never launch a browser another way. Then OPEN the PNG and judge it; crop with ffmpeg to zoom.
- True frame time: add `--perf --w 2560 --h 1440` (exclusive lock): prints frameMs/p95/cpuMs per pose, noise about +-0.4 ms. For A/B in one run use `--after 'const a=sim.gpu(30).frameMs; ...toggle...; return [a,sim.gpu(30).frameMs]'`.
- Keep every command short (about a minute): few poses per call, `--nobuild` when nothing changed, two independent captures in parallel at most (never two builds of the same root at once). Do not skip checks to save time.
- Pipeline: main.js renders world MRT (loc0 HDR, loc1 heat/distKm) -> clouds.js -> cockpit MRT (loc0 HDR premult, loc1 view normal.xy + distance m, premult) -> symbology -> post.js. NEW hooks: src/post/lighting.js composes AO (ao.js) and volumetrics (volumetric.js) inside litWorld()/litCockpit(). DAS infrared video must stay unaffected by AO and visible-light volumetrics.
- Only core WebGL2 + EXT_color_buffer_float; must also be valid for Safari/Firefox. No per-frame allocation. Handle resize, quality change, 'viewcut' event (camera cut: drop history), chase and cockpit views, reveal, night. Zero console warnings.

## Budget (2560x1440, quality high, M2 Pro)
Measured now: forward 22.4, down 27, downleft 25, chase 17, low 19.5, night 20.6 ms. Target 60 fps: <= 15.5 ms everywhere WITH the new effects. Breakdown for `down`: 4x MSAA 7.6, cockpit 7.4, world 6.7, clouds 2.0. New effects must fit: AO <= 1.3, volumetrics <= 1.3, extra post <= 0.7 ms. Scale down for low/medium.

## Owners
- p_perf: core/*, main.js, tools-free profiling, world/terrain*.js, world/clouds*.js cost
- p_ao: post/ao.js (+post/ao-*.js), the AO part of LIGHT_GLSL
- p_vol: post/volumetric.js (+vol-*.js), the volume part of LIGHT_GLSL, world/atmosphere*.js
- p_grade: post/post.js, post/post-ir.js
- p_surf: cockpit/*.js except displays.js, world/f35_*.js, world/aircraft.js

## Report (final message)
Files changed; shared changes exact; what you captured and saw; frameMs before/after with poses; best before/after PNG paths; honest list of what is unverified or still weak.
