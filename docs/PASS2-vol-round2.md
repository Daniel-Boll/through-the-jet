# Volumetric light and air, round 2 (work order for p_vol)

Round 1 (work/p_vol/src/post/volumetric.js and lighting.js as of 23:52) was reviewed and is NOT accepted. Evidence: `work/rv/shots/cmp.png`: rows chase, forward, low, night; left = game without the pass, right = with round 1. Same ownership and rules as docs/PASS2.md: edit only under work/p_vol, no git changes, capture only with tools/shot.mjs.

## What to change
1. **Bug.** Cloud colour is PREMULTIPLIED (header of src/world/clouds.js). litWorld does `mix(c.rgb, air, 1.-c.a)` = `c.rgb*c.a + air*(1.-c.a)`: alpha applied twice. Thin cirrus nearly disappears (forward, top left) and cloud edges darken. Correct: `air*(1.-c.a) + c.rgb`.
2. **Alpha again.** The trace multiplies L by (1 - cloud alpha) and the composite attenuates by (1 - alpha) once more. Do it once. Air in front of a cloud should still glow: use the cloud distance if the cloud pass offers one, otherwise say why not.
3. **Flat brown veil.** In chase (tod 17.6) the sky turns mauve, the sea brown, contrast drops evenly. Check: density with a 3100 m scale height integrated over up to 30 km, on top of the aerial perspective that atmosphere, terrain and clouds already include: haze is counted twice. Keep the uniform part near zero. The pass must add STRUCTURE, the difference between lit and shadowed air, as a departure from the existing aerial perspective: brighter where the sun gets through, darker where cloud or ridge shadows cross, mean change of a clear view close to nothing.
4. **No shaft, no mist.** `low` at 09:00 is almost identical to the original. Wanted: beams through gaps in the cloud deck, ridge shadows crossing hazy valleys at low sun, and a real mist layer in fjords and over the river in the morning and at dusk, patchy, with a visible top. Ten steps over 30 km cannot resolve a 200 m layer: distribute samples (analytic entry and exit of the height layer, exponential spacing, a separate short march for the mist slab).
5. **Ridge shadows.** Tests at 260, 1100 and 3400 m miss almost every mountain at 3 to 8 degrees of sun elevation, where shadows are about 10 km long. March further with growing steps, or use a baked horizon if terrain_bake.js has one.

## Done means
- Sheets at 1280x720, one per pair (left without, right with, same pose and time), in work/p_vol/shots/r2/: chase, forward, low at tod 7.2, low at tod 9, low at tod 17.6, sea at tod 18.6, night, and one pose of your choice with clear shafts through broken cloud. In at least four a person sees at first glance what was added. None looks flatter, browner or lower in contrast than the original.
- Mean luminance and RMS contrast of the scene area for each pair. Clear-air poses: mean within 5 %, contrast not lower.
- Thin cirrus in forward unchanged: number for the top left sky.
- 12 frames in a roll and 12 in straight flight without crawling, banding or smearing.
- At most 1.3 ms at 2560x1440 against the stub in the same run, repeated, with the spread (other agents share the GPU).
- You opened every image and judged it harshly. Anything impossible within the budget is said plainly, not approximated silently.
