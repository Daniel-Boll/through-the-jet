// Owner: audio. Contract: create(ctx)->{update(dt), start() (from a user gesture), play(name)}. All synthesised with WebAudio.
// Buses: cockpit | outside (equal-power crossfade on ctx.view), world (one-shots, muffled inside), headset (tones), ui -> master -> limiter -> soft clip.
// Continuous layers are fixed nodes driven by parameters; only events create nodes, and those are released when they end.
// play(): 'click' 'tick' 'back' 'chime' 'fail'. Also exposed for tests: stats(), offline(opts).
import * as THREE from 'three';
const cl = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, ss = (a, b, x) => { x = cl((x - a) / (b - a)); return x * x * (3 - 2 * x); };

function noiseBuffers(AC) {
  const sr = AC.sampleRate, N = Math.floor(sr * 5), F = Math.floor(sr * .4), mk = (gen, peak) => {
    const b = AC.createBuffer(2, N, sr);
    for (let c = 0; c < 2; c++) {
      const g = gen(), a = new Float32Array(N + F), d = b.getChannelData(c); let e = 0, m = 0; for (let i = 0; i < N + F; i++) m += a[i] = g(); m /= N + F;
      for (let i = 0; i < N; i++) { let x = a[i] - m; if (i < F) { const k = i / F; x = x * Math.sqrt(k) + (a[N + i] - m) * Math.sqrt(1 - k); } d[i] = x; e += x * x; } // crossfaded loop point
      const s = peak / Math.sqrt(e / N); for (let i = 0; i < N; i++) d[i] *= s; // unit is RMS
    } return b;
  }, r = () => Math.random() * 2 - 1;
  const white = mk(() => r, .25), pink = mk(() => { let a = 0, b = 0, c = 0; return () => { const w = r(); a = .99765 * a + w * .099; b = .963 * b + w * .2965; c = .57 * c + w * 1.0527; return a + b + c + w * .1848; }; }, .25);
  const brown = mk(() => { let y = 0; return () => y = y * .99 + r() * .06; }, .25);
  // jet crackle: groups of steep-fronted pressure pulses with a slower decay
  const crack = mk(() => { let y = 0, z = 0, dens = 0; return () => { dens = dens * .9997 + (Math.random() < .0004 ? Math.random() : 0); if (Math.random() < 40 / sr + dens * 260 / sr) y += .4 + Math.pow(Math.random(), 4) * 2.2; y *= .986; z += (y - z) * .35; return z; }; }, .2);
  return { white, pink, brown, crack };
}

function engine(AC, ctx, dest) {
  const buf = noiseBuffers(AC); let made = 0, live = 0;
  const gain = (v, to) => { const n = AC.createGain(); n.gain.value = v; made++; if (to) n.connect(to); return n; };
  const filt = (type, f, q, to) => { const n = AC.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; made++; if (to) n.connect(to); return n; };
  const osc = (type, f, to) => { const n = AC.createOscillator(); n.type = type; n.frequency.value = f; n.connect(to); n.start(); made++; return n; };
  const loop = (b, to, rate = 1) => { const n = AC.createBufferSource(); n.buffer = buf[b]; n.loop = true; n.playbackRate.value = rate; n.connect(to); n.start(0, Math.random() * 4); made++; return n; };
  // smoothed parameter: writes only when it moves
  const P = (param, tc = .05) => { let last = param.value; return v => { if (!(v === v)) return; if (Math.abs(v - last) > Math.max(1e-5, Math.abs(last) * .004)) { last = v; param.setTargetAtTime(v, AC.currentTime, tc); } }; };
  // --- output chain (the 34 Hz high-pass keeps inaudible sub-bass from driving the limiter; Q of low/high-pass is in dB)
  const clip = AC.createWaveShaper(), cv = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); cv[i] = Math.sign(x) * (a < .7 ? a : .7 + .22 * Math.tanh((a - .7) / .22)); } clip.curve = cv; clip.connect(dest);
  const trim = gain(.62, clip), lim = AC.createDynamicsCompressor(), hp2 = filt('highpass', 34, 2.3, lim), hp = filt('highpass', 34, -5.3, hp2); lim.threshold.value = -10; lim.knee.value = 8; lim.ratio.value = 18; lim.attack.value = .003; lim.release.value = .22; lim.connect(trim);
  const master = gain(0, hp), uiB = gain(1, master), sim = gain(0, master), headset = gain(1.7, sim), outside = gain(0, sim), cockpit = gain(1, sim);
  const world = gain(1.9, outside), wIn = filt('lowpass', 480, .5, gain(.6, cockpit)); world.connect(wIn);
  const set = { master: P(master.gain, .04), sim: P(sim.gain, .12), out: P(outside.gain, .09), inn: P(cockpit.gain, .09) };
  // slow wander, shared by several layers so the engine never sounds like a held test tone
  const wob = gain(1), wf = filt('lowpass', 2.2, .5, wob); loop('brown', wf, .5);
  // --- cockpit
  const cRumF = filt('lowpass', 120, .6), cRum = gain(0, cockpit); cRumF.connect(cRum); loop('brown', cRumF);
  const cAbF = filt('bandpass', 72, .7), cAb = gain(0, cockpit), cAbM = gain(1, cAb); cAbF.connect(cAbM); loop('brown', cAbF, .8); wob.connect(gain(2.2, cAbM.gain));
  const cW = gain(0, filt('lowpass', 2100, .5, cockpit)), w1 = osc('sine', 400, gain(.5, cW)), w2 = osc('sine', 803, gain(.24, cW)), w3 = osc('triangle', 1330, gain(.07, cW));
  const ecsF = filt('bandpass', 1050, .45, gain(.034, cockpit)); loop('pink', ecsF); const ecsL = filt('lowpass', 260, .4, gain(.05, cockpit)); loop('pink', ecsL, .9);
  const airH = filt('highpass', 180, .5), airF = filt('lowpass', 900, .3, airH), air = gain(0, cockpit); airH.connect(air); loop('pink', airF);
  const bufF = filt('bandpass', 44, .8), bufM = gain(.55), bufG = gain(0, cockpit); bufF.connect(bufM); bufM.connect(bufG); loop('brown', bufF, 1.1); const bl = filt('lowpass', 9, .7, gain(6, bufM.gain)); loop('brown', bl, 1.3);
  const ratF = filt('bandpass', 1500, 1.4), ratM = gain(0, bufG), rat = gain(.35, ratM); ratF.connect(rat); loop('crack', ratF, 1.2); ratM.gain.value = .5;
  // --- outside
  const oLoF = filt('lowpass', 210, .5), oLo = gain(0, outside); oLoF.connect(oLo); const oN1 = loop('brown', oLoF);
  const oMidF = filt('lowpass', 1100, .3), oMid = gain(0, outside), oMidM = gain(1, oMid); oMidF.connect(oMidM); const oN2 = loop('pink', oMidF); wob.connect(gain(1.4, oMidM.gain));
  const oCrL = filt('lowpass', 2600, .4), oCrH = filt('highpass', 140, .5, oCrL), oCr = gain(0, outside); oCrL.connect(oCr); const oN3 = loop('crack', oCrH);
  const oAbF = filt('lowpass', 95, .8), oAb = gain(0, outside); oAbF.connect(oAb); loop('brown', oAbF, .7);
  const oW = gain(0, filt('lowpass', 4200, .5, outside)), v1 = osc('sine', 700, gain(.4, oW)), v2 = osc('sine', 1405, gain(.22, oW)), v3 = osc('triangle', 2320, gain(.08, oW)), hiss = filt('bandpass', 2400, 1.1, gain(.5, oW)); loop('white', hiss);
  const owF = filt('bandpass', 520, .4), oWind = gain(0, outside); owF.connect(oWind); loop('pink', owF, 1.1);
  for (const o of [w1, w2, w3, v1, v2, v3]) wob.connect(gain(26, o.detune));
  // --- pilot: one noise source shaped by a small breathing state machine
  const brF = filt('bandpass', 1300, .9), brL = filt('lowpass', 2600, .5, brF), br = gain(0, headset); brF.connect(br); loop('pink', brL, 1.2);
  // --- DAS shimmer, seeker growl, gear motor
  const shG = gain(0, headset), sh = [330, 495, 743, 1111].map((f, i) => { const g = gain(.26 / (1 + i * .55), shG), o = osc('sine', f, g); o.detune.value = i * 4 - 6; osc('sine', .7 + i * .43, gain(.09 / (1 + i * .5), g.gain)); return o; }), shNF = filt('bandpass', 1400, 2.2, gain(.5, shG)); loop('white', shNF);
  const humG = gain(0, headset); osc('sine', 118, gain(.5, humG)); osc('sine', 236.7, gain(.2, humG));
  const grG = gain(0, headset), grF = filt('bandpass', 420, 1.3, grG), grM = gain(.6, grF), grO = osc('sawtooth', 210, grM), gr2 = osc('sawtooth', 213, grM), grA = osc('triangle', 24, gain(.4, grM.gain)); loop('pink', gain(.5, grM));
  const geG = gain(0, gain(.6, cockpit)), geF = filt('lowpass', 520, .8, geG), geO = osc('sawtooth', 96, gain(.4, geF)); loop('pink', geF); geG.connect(gain(.12, outside));
  // --- warning voices: fixed oscillators, pulses written as automation
  const warn = (type, lp) => { const pan = AC.createStereoPanner ? AC.createStereoPanner() : gain(1); made++; pan.connect(headset); const g = gain(0, filt('lowpass', lp, .5, pan)), o = osc(type, 800, g); let next = 0; return { pan: pan.pan ? P(pan.pan, .04) : () => {}, tone(t, f0, f1, len, amp) { o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setTargetAtTime(amp, t, .006); g.gain.setTargetAtTime(0, t + len, .014); }, due(now) { if (now < next - .06) return -1; return Math.max(now + .01, next); }, after(t) { next = t; } }; };
  const mw = warn('triangle', 2400), pu = warn('triangle', 1600);

  const p = {
    cRum: P(cRum.gain, .1), cRumF: P(cRumF.frequency, .1), cAb: P(cAb.gain, .12), cW: P(cW.gain, .1), w1: P(w1.frequency, .06), w2: P(w2.frequency, .06), w3: P(w3.frequency, .06), air: P(air.gain, .1), airF: P(airF.frequency, .1), buf: P(bufG.gain, .06),
    oLo: P(oLo.gain, .07), oLoF: P(oLoF.frequency, .07), oMid: P(oMid.gain, .07), oMidF: P(oMidF.frequency, .07), oCr: P(oCr.gain, .07), oAb: P(oAb.gain, .1), oW: P(oW.gain, .07), v1: P(v1.frequency, .05), v2: P(v2.frequency, .05), v3: P(v3.frequency, .05), oWind: P(oWind.gain, .1), r1: P(oN1.playbackRate, .05), r2: P(oN2.playbackRate, .05), r3: P(oN3.playbackRate, .05),
    br: P(br.gain, .09), brF: P(brF.frequency, .08), sh: P(shG.gain, .05), shF: P(shNF.frequency, .05), hum: P(humG.gain, .2), gr: P(grG.gain, .05), grF: P(grF.frequency, .06), grO: P(grO.frequency, .05), gr2: P(gr2.frequency, .05), grA: P(grA.frequency, .05), ge: P(geG.gain, .06), geO: P(geO.frequency, .06), sh0: sh.map(o => P(o.frequency, .08)),
  };
  // --- one-shots
  function shot(len, at, to, pan) { // returns {t, noise(), tone()} helpers and frees everything after len
    if (live > 26) return null; live++; const t = at, out = AC.createStereoPanner && pan ? AC.createStereoPanner() : AC.createGain(); if (out.pan) out.pan.value = cl(pan, -.8, .8); out.connect(to); const own = [out]; let left = 0;
    const end = () => { if (--left) return; live--; for (const n of own) n.disconnect(); };
    const env = (g, a, peak, d) => { g.gain.setValueAtTime(0, t); g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(peak, a + .006); g.gain.setTargetAtTime(0, a + .008, d); };
    return { t,
      noise(b, type, f0, f1, sweep, q, peak, d, off = 0) { const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = buf[b]; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.setValueAtTime(f0, t + off); f.frequency.exponentialRampToValueAtTime(f1, t + off + sweep); env(g, t + off, peak, d); s.connect(f); f.connect(g); g.connect(out); own.push(s, f, g); left++; s.onended = end; s.start(t, Math.random() * 4); s.stop(t + len); return this; },
      tone(type, f0, f1, sweep, peak, d, off = 0) { const o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.setValueAtTime(f0, t + off); o.frequency.exponentialRampToValueAtTime(f1, t + off + sweep); env(g, t + off, peak, d); o.connect(g); g.connect(out); own.push(o, g); left++; o.onended = end; o.start(t); o.stop(t + len); return this; } };
  }
  const now = () => AC.currentTime + .005, v = new THREE.Vector3(), q = new THREE.Quaternion();
  const where = pos => { const c = ctx.worldCamera; v.copy(pos).sub(c.position); const d = v.length(); v.applyQuaternion(q.copy(c.quaternion).invert()); return { d, pan: d > 1 ? v.x / d : 0 }; };
  const ui = { click: () => shot(.12, now(), uiB)?.tone('sine', 1150, 760, .03, .11, .014).noise('white', 'bandpass', 2600, 1800, .03, 1, .09, .008), tick: () => shot(.08, now(), uiB)?.tone('sine', 1500, 1300, .02, .05, .009), back: () => shot(.12, now(), uiB)?.tone('sine', 820, 560, .04, .1, .016),
    chime: () => shot(1, now(), uiB)?.tone('sine', 784, 784, .1, .09, .13).tone('sine', 1175, 1175, .1, .08, .2, .09), fail: () => shot(1, now(), uiB)?.tone('sine', 330, 262, .3, .12, .22) };
  let lastFlare = -1;
  const ev = {
    aim9Fire() { shot(.5, now(), cockpit)?.tone('sine', 120, 44, .1, .5, .05).noise('brown', 'lowpass', 900, 200, .15, .6, .5, .05); shot(3.2, now() + .12, world, .35)?.noise('white', 'bandpass', 2300, 380, 2.2, .7, 1.5, .5).noise('brown', 'lowpass', 1400, 160, 2, .5, 1.6, .55).noise('crack', 'lowpass', 2600, 500, 2, .5, .7, .45); },
    flare() { const t = AC.currentTime; if (t - lastFlare < .07) return; lastFlare = t; shot(1.1, now(), world, Math.random() - .5)?.tone('sine', 170, 62, .08, .32, .04).noise('white', 'bandpass', 3200, 1500, .7, .6, .28, .2, .02); shot(.25, now(), cockpit)?.tone('sine', 105, 50, .07, .22, .035); },
    explosion(e) { const w = e?.pos ? where(e.pos) : { d: 300, pan: 0 }; if (w.d > 14000) return; const size = cl((e?.size || 20) / 20, .4, 2.5), near = 1 / (1 + w.d / 420), a = cl(near * 1.5 * Math.sqrt(size), .03, 1.5), hf = 260 + 5200 * Math.exp(-w.d / 900), at = now() + Math.min(w.d / 340, 9);
      shot(5.5, at, world, w.pan * .7)?.tone('sine', 78, 27, .55, a * .75, .28).noise('brown', 'lowpass', hf, 90, 2.6, .5, a * 2.1, .85).noise('pink', 'lowpass', hf, 180, .9, .5, a * 1.2, .16).noise('crack', 'lowpass', hf * .8, 200, 2.4, .5, a * .7, .7, .12); },
    sonic() { for (const o of [0, .11]) shot(1.4, now() + o, outside)?.tone('sine', 64, 25, .22, .8, .1).noise('brown', 'lowpass', 1500, 70, .5, .5, 1.5, .16); shot(.8, now(), cockpit)?.tone('sine', 40, 26, .3, .28, .14); },
    splash() { const t = now(); shot(.9, t, headset)?.tone('sine', 880, 880, .05, .1, .07).tone('sine', 1318, 1318, .05, .1, .16, .11); },
    lock() { shot(.2, now(), headset)?.tone('sine', 1320, 1320, .05, .07, .03); },
    light() { shot(1.6, now(), cockpit)?.tone('sine', 62, 30, .35, .5, .16).noise('brown', 'lowpass', 320, 80, .8, .6, .7, .25); shot(1.6, now(), outside)?.tone('sine', 74, 32, .3, .5, .16).noise('brown', 'lowpass', 1300, 120, .9, .5, 1.1, .28); },
    clunk() { shot(.4, now(), cockpit)?.tone('sine', 92, 48, .08, .4, .045).noise('pink', 'bandpass', 700, 300, .1, 1, .25, .03); },
  };
  // --- state
  let sp = .6, ab = 0, abOn = false, dist = 20, dop = 1, rev = -1, revRate = 0, gear = -1, gRate = 0, brT = 0, brPh = 0, strain = 0, acc = 0, sayT = 0, said = '', first = true;
  function say(text, every, t) { if (!ctx.settings.voice || typeof speechSynthesis === 'undefined' || (text === said && t - sayT < every)) return; said = text; sayT = t; const u = new SpeechSynthesisUtterance(text); u.rate = 1.15; u.volume = cl(ctx.settings.volume); speechSynthesis.cancel(); speechSynthesis.speak(u); }
  function update(dt) {
    acc += dt; if (acc < 1 / 45 && !first) return; const h = Math.min(acc, .1); acc = 0; const t = AC.currentTime, a = ctx.ac, st = ctx.game.state, S = ctx.settings, chase = ctx.view === 'chase', dead = a.crashed || st === 'crashed';
    const vol = S.muted ? 0 : cl(S.volume); set.master(vol * vol * 1.15); set.sim(ctx.paused || st === 'paused' ? 0 : st === 'menu' ? .4 : st === 'complete' ? .55 : 1); set.inn(chase ? 0 : 1); set.out(chase ? 1 : 0);
    // engine
    const th = dead ? 0 : cl(a.throttle), k = first ? 1 : 1 - Math.exp(-h / (th > sp ? .55 : .4)); sp += (th - sp) * k; const abT = dead ? 0 : cl(a.afterburner); ab += (abT - ab) * (first ? 1 : 1 - Math.exp(-h / .18));
    if (abT > .15 && !abOn) { abOn = true; if (!first && !ctx.paused) ev.light(); } else if (abT < .05) abOn = false;
    const run = dead ? 0 : .25 + .75 * sp, f = 300 + 560 * sp;
    p.cRum(run * (.34 + .34 * sp + .2 * ab)); p.cRumF(150 + 130 * sp + 110 * ab); p.cAb(ab * 1.1); p.cW(run * (.045 + .05 * sp) * (1 - .35 * ab)); p.w1(f); p.w2(f * 2.007); p.w3(f * 3.31);
    // airflow: dynamic pressure, with a fuller band near the speed of sound
    const qn = dead ? 0 : cl(a.ias * a.ias / (300 * 300), 0, 1.8), tr = Math.exp(-Math.pow((a.mach - 1) / .07, 2)), aoa = cl(Math.abs(a.aoa) / .35); p.air(.07 + .46 * qn * (1 + .5 * tr + .6 * aoa)); p.airF(420 + 1500 * cl(qn) + 500 * aoa); p.buf(dead ? 0 : cl(a.buffet + tr * .12 + a.gear * .1 * qn) * 1.5);
    // outside: where the camera sits round the jet decides what is heard
    v.copy(ctx.worldCamera.position).sub(a.pos); const d = Math.max(4, v.length()); v.applyQuaternion(q.copy(a.quat).invert()); const front = -v.z / d, back = cl(-front), rate = first || Math.abs(d - dist) > 30 ? 0 : (d - dist) / h; dist = d; dop += (cl(1 - rate / 340 * 1.6 + front * .035, .9, 1.1) - dop) * .2;
    const near = cl(24 / (d + 4), .1, 1.4), lobe = .45 + .55 * ss(-.25, .75, back) - .12 * ss(.93, 1, back), fr = ss(-.35, .9, front);
    p.oLo(run * (.24 + .56 * sp) * lobe * near); p.oLoF((190 + 230 * sp + 160 * ab) * dop); p.oMid(run * (.16 + .62 * sp + .4 * ab) * lobe * near); p.oMidF((500 + 1200 * sp + 900 * fr) * dop); p.oCr((ab * 1.15 + .18 * ss(.7, 1, sp)) * ss(-.1, .8, back) * near * (dead ? 0 : 1)); p.oAb(ab * .85 * lobe * near);
    const fo = (520 + 760 * sp) * dop; p.oW(run * (.018 + .15 * fr) * near); p.v1(fo); p.v2(fo * 2.007); p.v3(fo * 3.31); p.oWind(dead ? .05 : .04 + .13 * qn); p.r1(dop); p.r2(dop); p.r3(dop);
    // breathing: relaxed in/out; under G the strain: held breath with a quick exchange about every three seconds
    const g = Math.abs(a.g); strain += ((g > 4 ? 1 : 0) - strain) * (1 - Math.exp(-h / .5)); brT -= h; if (brT <= 0) { brPh = (brPh + 1) % 4; const hard = strain > .5, r = .9 + Math.random() * .2; brT = (hard ? [.42, 2.3, .34, .04] : [1.15, .35, 1.35, .9])[brPh] * r; }
    const level = brPh === 0 ? 1 : brPh === 2 ? .62 : strain * .1; p.br(chase || dead || st === 'menu' ? 0 : level * (.17 + .22 * strain + .05 * cl((g - 2) / 2))); p.brF(brPh === 0 ? 1450 + 350 * strain : brPh === 2 ? 640 + 160 * strain : 380);
    // DAS shimmer follows the speed of the reveal
    const r = chase ? 0 : cl(ctx.hmd.reveal); if (rev < 0) rev = r; revRate += (Math.abs(r - rev) / h - revRate) * .3; rev = r; p.sh(cl(revRate / 2.2) * .24); p.shF(700 + 2300 * r); p.hum(r * .02); for (let i = 0; i < 4; i++) p.sh0[i]([330, 495, 743, 1111][i] * (.84 + .16 * r));
    // seeker growl
    const L = ctx.weapons.lock, s = dead ? 'none' : L.state, lt = cl(L.t || 0); if (s === 'lock') { p.gr(.16); p.grF(980); p.grO(490); p.gr2(494); p.grA(42); } else if (s === 'seek') { p.gr(.11 + .05 * lt); p.grF(420 + 260 * lt); p.grO(196 + 90 * lt); p.gr2(199.5 + 90 * lt); p.grA(19 + 9 * lt); } else p.gr(0);
    if (gear < 0) gear = a.gear; gRate += (Math.abs(a.gear - gear) / h - gRate) * .3; if (!first && ((a.gear >= 1 && gear < 1) || (a.gear <= 0 && gear > 0))) ev.clunk(); gear = a.gear; p.ge(cl(gRate * 4) * .16); p.geO(88 + 26 * cl(gRate * 4));
    // warnings
    let mis = null, pull = false; if (st === 'playing' && !dead && !ctx.paused) { for (const w of ctx.hmd.warnings) { if (w.type === 'missile') mis ||= w; else pull = true; } }
    if (mis) { if (mis.dir) { v.copy(mis.dir).applyQuaternion(q.copy(ctx.worldCamera.quaternion).invert()); mw.pan(cl(v.x, -.8, .8)); } const u = mw.due(t); if (u >= 0) { mw.tone(u, 1040, 1040, .06, .15); mw.tone(u + .1, 1390, 1390, .06, .15); mw.after(u + .26); } if (ctx.settings.voice && mis.dir) { v.copy(mis.dir).applyQuaternion(q.copy(a.quat).invert()); const c = (Math.round(Math.atan2(v.x, -v.z) / Math.PI * 6) + 12) % 12 || 12; say(`Launch, ${c} o'clock${v.y < -.17 ? ' low' : v.y > .17 ? ' high' : ''}`, 6, t); } }
    if (pull) { const u = pu.due(t); if (u >= 0) { pu.tone(u, 420, 840, .19, .26); pu.tone(u + .27, 420, 840, .19, .26); pu.after(u + .85); } say('Pull up', 2, t); }
    else if (st === 'playing' && !dead && !ctx.paused && a.gear < .5 && a.altAGL < 110 && a.vs < -8) { const u = pu.due(t); if (u >= 0) { pu.tone(u, 660, 660, .09, .15); pu.tone(u + .16, 520, 520, .14, .15); pu.after(u + 1.4); } say('Altitude', 4, t); }
    first = false;
  }
  return { AC, update, ui, ev, solo() { outside.disconnect(); cockpit.disconnect(); }, stats: () => ({ made, live, state: AC.state, t: AC.currentTime }) };
}

export function create(ctx) {
  let E = null, keep = 0, score = 0, st = '';
  const wanted = () => !document.hidden && !ctx.settings.muted && ctx.settings.volume > 0 && (!(ctx.paused || ctx.game.state === 'paused') || performance.now() < keep);
  function start() {
    if (!E) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; try { const AC = new C({ latencyHint: 'interactive' }); E = engine(AC, ctx, AC.destination); } catch (e) { E = null; return; } keep = performance.now() + 700; }
    if (E.AC.state !== 'running' && E.AC.state !== 'closed' && wanted()) E.AC.resume().catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (!E) return; if (document.hidden) E.AC.suspend(); else if (wanted()) E.AC.resume().catch(() => {}); });
  for (const n of ['aim9Fire', 'flare', 'explosion', 'sonic', 'splash', 'lock']) ctx.on(n, d => { if (E && E.AC.state === 'running' && !ctx.paused) E.ev[n](d); });
  return {
    start,
    play(n) { if (!E || !E.ui[n] || ctx.settings.muted || document.hidden) return; keep = performance.now() + 900; if (E.AC.state === 'running') E.ui[n](); else E.AC.resume().then(() => E.ui[n]()).catch(() => {}); },
    update(dt) {
      if (!E) return; const g = ctx.game;
      if (g.state !== st) { if (g.state === 'crashed' && st === 'playing') E.ev.explosion({ size: 40 }); if (g.state === 'complete') E.ui.chime(); st = g.state; score = g.score; }
      if (g.score > score && g.state === 'playing') E.ui.chime(); score = g.score;
      const w = wanted(); if (!w && E.AC.state === 'running') { keep ||= 0; if (!(ctx.paused || g.state === 'paused') || performance.now() > keep + 300) E.AC.suspend(); } else if (w && E.AC.state === 'suspended') E.AC.resume().catch(() => {});
      E.update(dt);
    },
    stats: () => E ? E.stats() : null, get engine() { return E; },
    // Test only: renders `seconds` of the real graph faster than real time. script(t, ev) sets ctx state every 1/50 s.
    async offline({ seconds = 3, script, solo, rate = 48000 }) {
      const O = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate), e = engine(O, ctx, O.destination), step = 1 / 50; if (solo) e.solo(); // solo: headset bus only
      const tick = t => { script?.(t, e.ev, e.ui); e.update(step); if (t + step < seconds) O.suspend(t + step).then(() => { tick(t + step); O.resume(); }); }; tick(0);
      const b = await O.startRendering(); return { buffer: b, stats: e.stats() };
    },
  };
}
