// Panoramic cockpit display (2560 x 1024) and standby flight display (512 x 512).
// Contract: create(ctx)->{update(dt), pcd:Texture, standby:Texture, setPage(portal,name), bake()}. Created BEFORE cockpit.
// Everything is drawn on the GPU into persistent sRGB render targets with mipmaps, so there are no canvas uploads. One slot (status strip, one of four portals,
// or the standby display) is redrawn per 60 Hz tick: each refreshes at 10 Hz. Nothing is drawn in chase view. Text and lines: hmd/vector.js.
// Rasters: moving map (height + normals cached once from terrain.heightAt) and a synthetic infrared picture marched through the same height field.
// The textures hold linear emissive colour at constant luminance (white text = 1). The cockpit glass material sets day/night brightness; only the big
// fills (map, IR, sky/ground) are calmed down here at night.
import * as THREE from 'three';
import { COMMON, PRECISION } from '../core/glsl.js';
import { Vec } from '../hmd/vector.js';

const VISOR_HALF = 30; // half height, in degrees, of the helmet picture on the settings page
// The jet from the side: measured fuselage stations in metres, y up. Cameras: station, height, direction (docs/cockpit-airframe.md B2-B8).
const SIDE_TOP = [[0, 0], [.25, .12], [.5, .23], [1, .4], [1.3, .48], [1.75, .62], [2.2, .98], [2.7, 1.34], [3.3, 1.55], [3.9, 1.52], [4.5, 1.36], [5.1, 1.24], [6.25, 1.18], [7.5, 1.12], [9, 1.07], [11, 1.01], [12.5, .95], [13.34, .9], [14.02, .62]];
const SIDE_BOT = [[0, 0], [.25, -.13], [.5, -.23], [1.13, -.44], [1.7, -.61], [2, -.58], [2.6, -.56], [4, -.64], [5.5, -.7], [6.25, -.81], [8.25, -.83], [10, -.86], [11, -1.07], [11.75, -.9], [12.5, -.7], [13.34, -.48], [14.02, -.12]];
const SKIN_CAMERAS = [[1.58, .62, 135], [6.36, 1.17, 45], [6, -.8, 225], [6.7, -.82, 315], [1.94, -.13], [1.94, -.13]];
const W = 2560, H = 1024, TOP = 144, PW = 640, MAIN = 632, SUB = 248, N = 768, SIZE = 96000;
const D = Math.PI / 180, NM = 1852, KT = 1.943844, FT = 3.28084, LB = 2.20462, clamp = THREE.MathUtils.clamp;
const hex = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const BG = hex('#05070a'), PANEL = hex('#0b1016'), RULE = hex('#5d666c'), CYAN = hex('#19e6f0'), WHITE = hex('#f2f5f5'), GREEN = hex('#35f03a'), YEL = hex('#fff02a'), RED = hex('#ff3a20'), MAG = hex('#ff3cf0'), FUEL = hex('#8f5fd0'), GREY = hex('#8c9296'), DIM = hex('#3b444a'), BLACK = [.002, .002, .002], DEEP = hex('#231a33');
// half outline of the jet, metres from the nose, x right / y aft
const JET = [0, 0, .5, 1.1, .92, 2.7, 1.5, 4.2, 1.7, 6.2, 5.35, 10.2, 5.35, 11.25, 1.95, 12.05, 1.85, 12.6, 3.45, 14.1, 3.45, 14.95, 1.5, 15.6, 1.12, 14.7, .72, 15.7, 0, 15.7];

const RASTER_VERT = `uniform vec4 uRect;out vec2 vP;void main(){vec2 q=position.xy;vP=uRect.xy+q*uRect.zw;gl_Position=vec4((vP-vec2(${W / 2}.,${H / 2}.))/vec2(${W / 2}.,${H / 2}.),0.,1.);}`;
const FIELD = `uniform sampler2D tField;uniform vec4 uRect;uniform float uDim;in vec2 vP;layout(location=0) out vec4 o;
vec4 field(vec2 w){vec2 u=w/${SIZE}.+.5;vec4 f=texture(tField,u);vec2 e=abs(u-.5);return mix(f,vec4(-60.,0.,0.,1.),smoothstep(.494,.5,max(e.x,e.y)));}`;
const MAP_FRAG = PRECISION + COMMON + FIELD + `uniform vec2 uC,uOwn,uHd;uniform float uMpp,uAlt;
void main(){vec2 p=(vP-uC)*uMpp,w=uOwn+vec2(uHd.x,uHd.y)*p.x+vec2(uHd.y,-uHd.x)*p.y;vec4 f=field(w);float h=f.x,px=max(fwidth(h),.01);
  vec3 n=normalize(vec3(-f.y,1.,-f.z));float land=smoothstep(-px,px,h-.5);
  float sh=dot(n,normalize(vec3(-.62,.62,-.48)));
  vec3 c=mix(vec3(.014,.034,.018),vec3(.040,.046,.022),smoothstep(60.,650.,h));c=mix(c,vec3(.085,.070,.050),smoothstep(550.,1150.,h));c=mix(c,vec3(.19,.20,.21),smoothstep(1100.,1700.,h));
  c*=.25+1.35*max(sh,0.)*mix(.75,1.,f.w);
  float k=h/150.,fw=fwidth(k),l=(1.-smoothstep(.4,1.3,abs(fract(k-.5)-.5)/max(fw,1e-4)))*smoothstep(.5,.18,fw);c=mix(c,c*1.9+vec3(.006,.008,.005),l*.55);
  vec3 sea=mix(vec3(.0035,.014,.034),vec3(.007,.032,.060),smoothstep(-55.,0.,h));
  c=mix(sea,c,land);c+=vec3(.10,.22,.24)*(1.-smoothstep(.5,1.6,abs(h-.5)/px))*smoothstep(400.,40.,px);
  vec2 g=abs(fract(w/10000.-.5)-.5)*10000./uMpp;c+=vec3(.010,.016,.020)*(1.-smoothstep(.3,1.2,min(g.x,g.y)));
  float over=land*smoothstep(-160.,-140.,h-uAlt),hi=smoothstep(-10.,10.,h-uAlt);c=mix(c,mix(vec3(.30,.17,.01),vec3(.34,.03,.012),hi)*(.55+.6*max(sh,0.)),over*.62);
  o=vec4(c*uDim,1.);}`;
// mode 0: electro-optical turret, perspective. mode 1: DAS, level 360 x 100 deg panorama centred on the nose.
const IR_FRAG = PRECISION + COMMON + FIELD + `uniform vec3 uEye,uR,uU,uF,uSun;uniform float uTan,uNight,uFrame,uPol,uPano;uniform vec4 uBlob[8];
void main(){vec2 q=(vP-uRect.xy)/uRect.zw*2.-1.;vec3 d;if(uPano>.5){float a=q.x*PI,e=(q.y*50.-14.)*PI/180.;d=normalize(uF*cos(a)*cos(e)+uR*sin(a)*cos(e)+vec3(0.,sin(e),0.));}else d=normalize(uF+uTan*(q.x*uRect.z/uRect.w*uR+q.y*uU));
  float t=30.,last=30.,hit=0.;vec3 p=uEye;for(int i=0;i<80;i++){p=uEye+d*t;float h=max(field(p.xz).x,0.),g=p.y-h;if(g<0.){hit=1.;break;}if(t>90000.||(p.y>2600.&&d.y>0.))break;last=t;t+=max(g*mix(.55,1.4,smoothstep(0.,2500.,p.y-2300.)),18.+t*.006);}
  float v;if(hit>.5){float a=last,b=t;for(int i=0;i<7;i++){float m=(a+b)*.5;p=uEye+d*m;if(p.y<max(field(p.xz).x,0.))b=m;else a=m;}t=b;p=uEye+d*t;vec4 f=field(p.xz);vec3 n=normalize(vec3(-f.y,1.,-f.z));float px=t*uTan*2./uRect.w;
    float land=smoothstep(-1.,2.5,f.x),fr=1.-exp(-60./max(px,.01)),tx=(fbm(p.xz*.0045,4)-.45)+(fbm(p.xz*.03,3)-.45)*fr*.8;
    float g=.50+.26*(dot(n,uSun)-.35)*(1.-uNight*.85)+.13*tx-smoothstep(500.,1500.,f.x)*.20-.05*(1.-f.w);
    float s=.255+.10*pow(1.-max(-d.y,0.),6.)+.018*(vnoise(p.xz*vec2(.012,.004))-.5)*fr;v=mix(mix(s,g,land),.345,1.-exp(-t/mix(110000.,52000.,uPano)));}
  else v=mix(.35,.035,pow(clamp(d.y*2.2,0.,1.),.42));
  for(int i=0;i<8;i++){vec4 b=uBlob[i];if(b.w<=0.)continue;vec2 r=(vP-b.xy)/max(b.z,1.);vec2 k=vec2(abs(r.x),r.y);float ed=1.5/max(b.z,1.);float body=smoothstep(ed,-ed,k.x-.115*sqrt(max(1.-k.y*k.y,0.))-.02)*step(abs(k.y),1.);
    float wing=smoothstep(ed,-ed,max(k.x-.72,max(k.y-(.30-k.x*.62),-(k.y-(-.22-k.x*.16)))));float tail=smoothstep(ed,-ed,max(k.x-.34,max(k.y-(-.62-k.x*.5),-(k.y-(-.92-k.x*.1)))));
    bool dot_=b.z<5.||b.w>1.5;body=dot_?exp(-dot(r,r)*1.4):max(body,max(wing,tail)*.72);float hot=dot_?0.:exp(-dot(r-vec2(0.,-.95),r-vec2(0.,-.95))*26.);float core=hot,halo=exp(-dot(r,r)*.55);v=v*(1.-.30*halo*step(3.,b.z));v=mix(v,dot_?b.w:b.w*.82,clamp(body,0.,1.));v+=hot*.55*step(5.,b.z);}
  v=(v-.10)/.60;v+=(h12(vP+fract(uFrame*.137)*917.)-.5)*.045+(h11(floor(vP.x)*.37)-.5)*.012;v=clamp(v,0.,1.);v=mix(v,1.-v,uPol);v=pow(v,1.7)*.46+.004;
  o=vec4(vec3(.94,1.,.97)*v*uDim,1.);}`;

export function create(ctx) {
  const { ac, hmd } = ctx, V = new Vec(3600), r3 = ctx.renderer;
  const mk = (w, h) => { const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false, anisotropy: 8 }); t.scissorTest = true; return t; };
  const pcd = mk(W, H), sby = mk(512, 512);
  // --- terrain cache
  const hs = new Float32Array(N * N), fieldData = new Uint16Array(N * N * 4), half = THREE.DataUtils.toHalfFloat, field = new THREE.DataTexture(fieldData, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  field.minFilter = THREE.LinearMipmapLinearFilter; field.magFilter = THREE.LinearFilter; field.generateMipmaps = true; { const a = half(-60), o = half(1); for (let i = 0; i < N * N; i++) { fieldData[i * 4] = a; fieldData[i * 4 + 3] = o; } field.needsUpdate = true; }
  let row = 0, mapReady = false, bakeMs = 0;
  function bakeSlice(ms) {
    const T = ctx.sys.terrain, t0 = performance.now(), cell = SIZE / N; if (!T) return;
    while (row < 2 * N) {
      if (row < N) { const z = (row + .5) * cell - SIZE / 2; for (let i = 0, k = row * N; i < N; i++, k++) hs[k] = T.heightAt((i + .5) * cell - SIZE / 2, z); }
      else { const j = row - N, a = Math.max(0, j - 1) * N, b = Math.min(N - 1, j + 1) * N, c = j * N; for (let i = 0; i < N; i++) { const l = Math.max(0, i - 1), r = Math.min(N - 1, i + 1), h = hs[c + i], q = (c + i) * 4; const sx = (Math.max(0, hs[c + r]) - Math.max(0, hs[c + l])) / (2 * cell), sz = (Math.max(0, hs[b + i]) - Math.max(0, hs[a + i])) / (2 * cell), curv = (hs[c + r] + hs[c + l] + hs[a + i] + hs[b + i]) * .25 - h; fieldData[q] = half(clamp(h, -400, 9000)); fieldData[q + 1] = half(sx); fieldData[q + 2] = half(sz); fieldData[q + 3] = half(clamp(1 - curv * .02, 0, 1)); } }
      row++; if ((row & 3) === 0 && performance.now() - t0 > ms) break;
    }
    bakeMs += performance.now() - t0; if (row >= 2 * N) { mapReady = true; field.needsUpdate = true; }
  }
  // --- raster quads
  const qg = new THREE.BufferGeometry(); qg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3)); qg.setIndex([0, 1, 2, 2, 1, 3]);
  const v2 = () => ({ value: new THREE.Vector2() }), v3 = () => ({ value: new THREE.Vector3() }), dimU = { value: 1 }, tF = { value: field };
  const raster = (frag, u) => { const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: RASTER_VERT, fragmentShader: frag, uniforms: { tField: tF, uDim: dimU, uRect: { value: new THREE.Vector4() }, ...u }, depthTest: false, depthWrite: false, blending: THREE.NoBlending }), o = new THREE.Mesh(qg, m); o.frustumCulled = false; o.visible = false; V.scene.add(o); return o; };
  const mapU = () => ({ uC: v2(), uOwn: v2(), uHd: v2(), uMpp: { value: 100 }, uAlt: { value: 0 } }), irU = pano => ({ uEye: v3(), uR: v3(), uU: v3(), uF: v3(), uSun: ctx.U.uKeyDir, uTan: { value: .2 }, uNight: ctx.U.uNight, uFrame: { value: 0 }, uPol: { value: 0 }, uPano: { value: pano }, uBlob: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) } });
  const map1 = raster(MAP_FRAG, mapU()), map2 = raster(MAP_FRAG, mapU()), eots = raster(IR_FRAG, irU(0)), das = raster(IR_FRAG, irU(1)), rasters = [map1, map2, eots, das];

  // --- drawing helpers. Layout units: px, y down, origin at the top left of the current region
  let X0 = 0, Y0 = 0; const org = (x, y) => { X0 = x; Y0 = y; V.frame(x, H - y, 1, 1, 0, -1); };
  const ink = (c, a = 1) => V.color(c[0], c[1], c[2], a), pen = s => { V.lw = Math.max(2, s * .125); };
  const T = (s, x, y, size, c, al = 0) => { ink(c); pen(size); return V.text(s, x, y, size, al); }, Q = (v, x, y, size, c, al = 1, dec = 0, min = 1, plus = false) => { ink(c); pen(size); return V.num(v, x, y, size, al, dec, min, plus); };
  const fill = (x, y, w, h, c, r = 0, a = 1, hatch = 0) => { ink(c, a); V.box(x, y, w, h, r, hatch); }, frameBox = (x, y, w, h, c, lw = 2) => { ink(c); V.rect(x, y, w, h, lw); }, ln = (x0, y0, x1, y1, c, lw = 2, dash = 0) => { ink(c); V.line(x0, y0, x1, y1, lw, dash); };
  const place = (mesh, x, y, w, h) => { mesh.visible = true; mesh.material.uniforms.uRect.value.set(X0 + x, H - Y0 - y - h, w, h); };
  const jet = (x, y, s, c, lw) => { ink(c); for (let m = -1; m < 2; m += 2) for (let i = 0; i + 3 < JET.length; i += 2) V.line(x + m * JET[i] * s, y + JET[i + 1] * s, x + m * JET[i + 2] * s, y + JET[i + 3] * s, lw); };
  const dial = (x, y, r, f, c, red = 2) => { ink(DIM); V.arc(x, y, r, -40, 220, 5); if (red < 1) { ink(RED); V.arc(x, y, r, -40, 220 - 260 * red, 5); } f = clamp(f, 0, 1); ink(c); if (f > .01) V.arc(x, y, r, 220 - 260 * f, 220, 8); const a = (220 - 260 * f) * D; ink(WHITE); V.line(x + Math.cos(a) * r * .55, y - Math.sin(a) * r * .55, x + Math.cos(a) * (r + 7), y - Math.sin(a) * (r + 7), 3.5); };
  const key = (s, x, y, on = false, al = .5) => { T(s, x, y, 19, on ? WHITE : CYAN, al); if (on) { const w = V.width(s, 19); frameBox(x - w * al - 8, y - 26, w + 16, 33, WHITE, 2); } };
  const title = (a, b) => { fill(0, 0, V.width(a, 22) + V.width(b, 18) + 62, 42, BLACK, 0, .72); const w = T(a, 16, 31, 22, WHITE); ink(GREY); T(b, 16 + w + 18, 31, 18, GREY); };
  const cell = (x, s) => { ln(x, 14, x, TOP - 14, DIM, 2); T(s, x + 16, 34, 17, CYAN); };

  // --- live quantities the jet does not simulate; plausible functions of throttle, smoothed
  const eng = { thr: 60, n1: 80, n2: 88, egt: 620, ff: 5000, oil: 52, noz: 20 };
  let steerOk = false, steerNum = 0, steerX = 0, steerZ = 0, steerD = 0, steerB = 0, tgt = null, rangeNm = 20, missile = false, pull = false;
  function sample(dt) {
    const th = ac.throttle, ab = ac.afterburner, k = Math.min(1, dt * 2.2); eng.thr += (18 + 82 * th + 50 * ab - eng.thr) * k; eng.n1 += (34 + 64 * th + 2 * ab - eng.n1) * k; eng.n2 += (62 + 36 * th + ab - eng.n2) * k; eng.egt += (410 + 380 * th + 120 * ab - eng.egt) * k * .6; eng.ff += ((900 + 8600 * th * th) * (1 + 3.4 * ab) * LB - eng.ff) * k; eng.noz += (12 + 20 * (1 - th) + 62 * ab - eng.noz) * k; eng.oil += (34 + 26 * th - eng.oil) * k;
    steerOk = false; const g = ctx.game.gates; let n = -1; for (let i = 0; i < g.length; i++) if (!g[i].passed && (n < 0 || g[i].next)) { n = i; if (g[i].next) break; } let p = null; if (n >= 0) { p = g[n].pos; steerNum = n + 1; } else if (ctx.waypoints.length) { const w = ctx.waypoints[Math.min(ctx.wpIndex, ctx.waypoints.length - 1)]; p = w && (w.pos || w); steerNum = ctx.wpIndex + 1; }
    if (p) { steerOk = true; steerX = p.x; steerZ = p.z; const x = p.x - ac.pos.x, z = p.z - ac.pos.z; steerD = Math.hypot(x, z); steerB = (Math.atan2(x, -z) / D + 360) % 360; }
    const id = hmd.designated ?? ctx.weapons.lock.id; tgt = null; for (let i = 0; i < ctx.tracks.length; i++) if (ctx.tracks[i].id === id && ctx.tracks[i].alive) tgt = ctx.tracks[i];
    missile = pull = false; for (let i = 0; i < hmd.warnings.length; i++) { const t = hmd.warnings[i].type; if (t === 'missile') missile = true; else pull = true; } for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (t.alive && t.kind === 'missile' && t.side === 'hostile') missile = true; }
    if (steerOk && steerD > 19 * NM) rangeNm = 40; else if (!steerOk || steerD < 16 * NM) rangeNm = 20;
  }
  const blink = hz => (ctx.time * hz) % 1 < .6, fuelLb = () => ac.fuelKg * LB, gearDots = (x, y, r) => { const c = ac.gear > .98 ? GREEN : ac.gear < .02 ? DIM : YEL; for (let i = 0; i < 3; i++) { const px = x + (i - 1) * r * 3, py = y - (i === 1 ? r * 2.2 : 0); ink(c); if (ac.gear > .02) V.box(px - r, py - r, 2 * r, 2 * r, r); else V.circle(px, py, r, 2.5); } };

  // ------------------------------------------------------------ status strip
  const CAUT = ['MISSILE LAUNCH', 'PULL UP', 'BINGO FUEL', 'AFTERBURNER', 'GEAR DOWN', 'STALL AOA', 'FLARES LOW', 'SRM EXPENDED']; // first two are warnings
  const active = i => i === 0 ? missile : i === 1 ? pull : i === 2 ? ac.fuelKg < 1300 : i === 3 ? ac.afterburner > .3 : i === 4 ? ac.gear > .5 && ac.ias > 154 : i === 5 ? ac.aoa > .42 : i === 6 ? ctx.weapons.flares < 10 : ctx.weapons.aim9 <= 0;
  function strip() {
    org(0, 0); fill(0, 0, W, TOP, BG);
    dial(74, 84, 44, eng.thr / 150, ac.afterburner > .05 ? YEL : GREEN); Q(eng.thr, 74, 94, 24, WHITE, .5); T('ENG', 138, 34, 17, CYAN); T(ac.afterburner > .05 ? 'AB' : 'MIL', 138, 78, 24, ac.afterburner > .05 ? YEL : WHITE); Q(eng.egt, 138, 118, 20, GREY, 0);
    cell(214, 'FUEL'); Q(fuelLb() / 1000, 230, 90, 38, WHITE, 0, 1); T('KLB', 230, 124, 17, GREY); { const f = clamp(ac.fuelKg / 8278, 0, 1); for (let i = 0; i < 6; i++) { const y = 114 - i * 15; fill(352, y, 74, 11, DEEP); const k = clamp(f * 6 - i, 0, 1); if (k > 0) fill(352, y, 74 * k, 11, FUEL); } ln(344, 108, 434, 108, YEL, 2.5); }
    cell(456, 'WPN'); T('SRM', 472, 72, 20, WHITE); Q(ctx.weapons.aim9, 628, 72, 24, GREEN); T('GUN', 472, 101, 20, WHITE); Q(ctx.weapons.gun ?? 181, 628, 101, 24, GREEN); T('FLR', 472, 130, 20, WHITE); Q(ctx.weapons.flares, 628, 130, 24, ctx.weapons.flares < 10 ? YEL : GREEN);
    cell(652, 'GEAR'); jet(724, 40, 5.4, GREY, 2.5); gearDots(724, 98, 7);
    cell(800, 'ICAWS'); { let y = 48, n = 0, more = 0; for (let i = 0; i < CAUT.length; i++) if (active(i)) { if (n < 2) { const w = i < 2; fill(816, y, 300, 38, w ? RED : YEL, 4); T(CAUT[i], 966, y + 30, 22, w && !blink(3) ? WHITE : BLACK, .5); y += 44; } else more++; n++; } if (!n) T('NO CAUTIONS', 816, 88, 24, GREEN); else if (more) { Q(more, 1112, 34, 17, YEL, 1, 0, 1, true); } }
    cell(1140, 'AFCS'); T('AP', 1156, 84, 26, ac.autopilot ? GREEN : DIM); T('AT', 1156, 124, 26, ac.autopilot ? GREEN : DIM); T(ac.autopilot ? 'ALT' : 'MAN', 1216, 84, 22, WHITE); T(ac.autopilot ? 'SPD' : 'MAN', 1216, 124, 22, WHITE);
    cell(1300, 'NAV'); if (steerOk) { T('WP', 1316, 84, 22, WHITE); Q(steerNum, 1392, 84, 28, GREEN, 1); Q(steerB, 1420, 84, 26, WHITE, 0, 0, 3); T('°', 1484, 84, 26, WHITE); Q(steerD / NM, 1392, 124, 24, WHITE, 1, 1); T('NM', 1404, 124, 18, GREY); const t = Math.min(5999, steerD / Math.max(40, ac.tas)); Q((t / 60) | 0, 1486, 124, 22, WHITE, 1, 0, 2); T(':', 1494, 124, 22, WHITE); Q((t % 60) | 0, 1504, 124, 22, WHITE, 0, 0, 2); } else { T('INS GPS', 1316, 84, 24, GREEN); T('NO STEERPOINT', 1316, 124, 18, GREY); }
    cell(1556, 'COMM'); T('A', 1572, 70, 20, CYAN); Q(251, 1602, 70, 22, WHITE, 0); T('.000', 1656, 70, 22, WHITE); T('STRIKE', 1838, 70, 17, GREY, 1); T('B', 1572, 100, 20, CYAN); Q(243, 1602, 100, 22, WHITE, 0); T('.000', 1656, 100, 22, WHITE); T('GUARD', 1838, 100, 17, GREY, 1); T('C', 1572, 130, 20, CYAN); T('MADL', 1602, 130, 22, GREEN); T('4 LINK', 1838, 130, 17, GREY, 1);
    cell(1856, 'IFF'); T('4', 1872, 84, 28, GREEN); T('S', 1908, 84, 28, GREEN); T('EMCON', 1872, 124, 20, WHITE);
    cell(1986, 'ALT'); T('BARO', 2002, 72, 19, GREY); T('29.92', 2198, 72, 22, WHITE, 1); T('RALT', 2002, 101, 19, GREY); if (ac.altAGL * FT < 5000) Q(Math.max(0, Math.round(ac.altAGL * FT / 10) * 10), 2198, 101, 22, WHITE); else T('----', 2198, 101, 22, GREY, 1); T('ALOW', 2002, 130, 19, GREY); Q(500, 2198, 130, 22, WHITE);
    cell(2216, 'ZULU'); { const t = ((ctx.env.tod + 23) % 24) * 3600; Q((t / 3600) | 0, 2284, 88, 32, WHITE, 1, 0, 2); T(':', 2293, 88, 32, WHITE); Q((t / 60 % 60) | 0, 2310, 88, 32, WHITE, 0, 0, 2); T(':', 2370, 88, 32, WHITE); Q((t % 60) | 0, 2387, 88, 32, WHITE, 0, 0, 2); const w = ctx.env.wind; T('WIND', 2232, 126, 18, GREY); const wd = Math.round((Math.atan2(-w.x, w.z) / D + 360) % 360); Q(wd, 2356, 126, 22, WHITE, 1, 0, 3); T('/', 2362, 126, 22, GREY); Q(Math.hypot(w.x, w.z) * KT, 2380, 126, 22, WHITE, 0, 0, 2); T('F-35A', 2544, 34, 17, GREY, 1); }
    ln(0, TOP - 1, W, TOP - 1, RULE, 2);
  }

  // ------------------------------------------------------------ tactical situation display
  const outX = new Float32Array(2); let mx = 0, my = 0, mk_ = 1; const toMap = (x, z) => { const dx = x - ac.pos.x, dz = z - ac.pos.z, s = Math.sin(ac.heading), c = Math.cos(ac.heading); outX[0] = mx + (dx * c + dz * s) / mk_; outX[1] = my - (dx * s - dz * c) / mk_; };
  function setMap(m, x, y, w, h, cx, cy, mpp, mapHeading = ac.heading) { place(m, x, y, w, h); const u = m.material.uniforms; u.uC.value.set(X0 + cx, H - Y0 - cy); u.uOwn.value.set(ac.pos.x, ac.pos.z); u.uHd.value.set(Math.cos(mapHeading), Math.sin(mapHeading)); u.uMpp.value = mpp; u.uAlt.value = ac.pos.y; mx = cx; my = cy; mk_ = mpp; }
  function mapSymbols(w, h, s, labels) {
    const g = ctx.game.gates; let px = 0, py = 0, pv = false; for (let i = 0; i < g.length; i++) { toMap(g[i].pos.x, g[i].pos.z); const x = outX[0], y = outX[1], inn = x > 14 && x < w - 14 && y > 46 && y < h - 14; if (pv && inn) ln(px, py, x, y, g[i].passed ? DIM : WHITE, 2.5); if (inn) { const c = g[i].passed ? GREY : g[i].next ? MAG : WHITE; fill(x - s * .62, y - s * .62, s * 1.24, s * 1.24, BLACK, s * .62); ink(c); V.circle(x, y, s * .62, 2.5); if (labels) Q(i + 1, x, y + s * .28, s * .56, c, .5); } px = x; py = y; pv = inn; }
    for (let i = 0; i < ctx.tracks.length; i++) { const t = ctx.tracks[i]; if (!t.alive || t.kind === 'waypoint') continue; toMap(t.pos.x, t.pos.z); const x = outX[0], y = outX[1]; if (x < 16 || x > w - 16 || y < 48 || y > h - 16) continue; const hs_ = t.side === 'hostile', c = hs_ ? RED : t.side === 'friend' ? GREEN : YEL, q = s * (labels ? .62 : .5);
      const vl = Math.hypot(t.vel.x, t.vel.z), hd = Math.atan2(t.vel.x, -t.vel.z) - ac.heading; if (vl > 15) ln(x, y, x + Math.sin(hd) * s * 1.7, y - Math.cos(hd) * s * 1.7, c, 3);
      if (t.kind === 'missile') { if (blink(4)) { fill(x - 6, y - 6, 12, 12, c, 6); ink(c); V.circle(x, y, 12, 2.5); } } else if (t.kind === 'carrier') { fill(x - q * .4, y - q, q * .8, q * 2, c, q * .35); } else if (t.kind === 'launcher') { ink(c); V.circle(x, y, q * 2.2, 2.5, 10); T('SA', x, y + 8, 17, c, .5); } else if (hs_) { ink(c); V.tri(x, y - q, x + q, y + q * .8, x - q, y + q * .8); } else if (t.side === 'friend') { fill(x - q * .75, y - q * .75, q * 1.5, q * 1.5, c, q * .75); } else fill(x - q * .7, y - q * .7, q * 1.4, q * 1.4, c);
      if (labels && t === tgt) { frameBox(x - q * 1.7, y - q * 1.7, q * 3.4, q * 3.4, WHITE, 2.5); Q(t.pos.y * FT / 1000, x + q * 2.1, y + 8, 18, WHITE, 0); } }
  }
  const CARD = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
  const PAGES = {
    TSD() {
      const cx = 320, cy = 400, R = 268, mpp = rangeNm * NM / R; setMap(map1, 0, 0, PW, MAIN, cx, cy, mpp);
      ink(WHITE, .5); V.circle(cx, cy, R / 2, 2, 9); ink(WHITE, .8); V.circle(cx, cy, R, 2);
      const hd = ac.heading / D; for (let a = 0; a < 360; a += 10) { const t = (a - hd) * D, s = Math.sin(t), c = -Math.cos(t), mj = a % 30 === 0, y1 = cy + (R + 16) * c; ink(WHITE); V.line(cx + R * s, cy + R * c, cx + (R + (mj ? 14 : 7)) * s, cy + (R + (mj ? 14 : 7)) * c, mj ? 3 : 2); if (mj && y1 > 60 && y1 < MAIN - 16) { const x = cx + (R + 32) * s, y = cy + (R + 32) * c + 9; if (y < MAIN - 6 && x > 18 && x < PW - 18 && !(y < 132 && Math.abs(x - cx) < 86) && !(y > 570 && Math.abs(x - cx) > 230)) { if (CARD[a]) T(CARD[a], x, y, 20, WHITE, .5); else Q(a / 10, x, y, 19, WHITE, .5); } } }
      { const y = -ctx.head.yaw, s = R * .92; if (Math.abs(ctx.head.pitch) < 1.1) for (let i = -1; i < 2; i += 2) { const a = y + i * 20 * D; ln(cx + Math.sin(a) * 34, cy - Math.cos(a) * 34, cx + Math.sin(a) * s, cy - Math.cos(a) * s, GREEN, 2.5, 13); } }
      if (steerOk) { const a = (steerB - hd) * D; ink(MAG); const s = Math.sin(a), c = -Math.cos(a), r = R + 2; V.tri(cx + r * s, cy + r * c, cx + (r + 18) * s + 9 * c, cy + (r + 18) * c - 9 * s, cx + (r + 18) * s - 9 * c, cy + (r + 18) * c + 9 * s); }
      mapSymbols(PW, MAIN, 26, true); jet(cx, cy - 16, 2.5, BLACK, 8); jet(cx, cy - 16, 2.5, CYAN, 3);
      title('TSD1', 'NAV'); fill(530, 0, 110, 42, BLACK, 0, .72); Q(rangeNm, 582, 31, 24, WHITE); T('NM', 592, 31, 17, GREY); fill(254, 50, 132, 44, BLACK, 0, .8); frameBox(254, 50, 132, 44, WHITE, 2.5); Q(Math.round(hd) % 360, 320, 85, 28, WHITE, .5, 0, 3);
      key('OVLY', 40, 600); key('CNTR', 600, 600); if (!mapReady) T('MAP LOADING', 320, 330, 24, YEL, .5);
    },
    FUEL() {
      fill(0, 0, PW, MAIN, BG); const f = clamp(ac.fuelKg / 8278, 0, 1), x = 236, y = 66, s = 34, wing = clamp((f - .62) / .38, 0, 1), body = clamp(f / .62, 0, 1);
      const tank = (tx, ty, w, h, k, n) => { fill(tx, ty, w, h, DEEP, 5); if (k > .01) fill(tx, ty + h * (1 - k), w, h * k, FUEL, Math.min(5, h * k * .4)); frameBox(tx, ty, w, h, GREY, 2); T(n, tx + w / 2, ty + h / 2 + 9, 19, WHITE, .5); };
      for (let m = -1; m < 2; m += 2) { const X = a => x + m * a * s, Y = a => y + a * s, p = [1.95, 6.9, 4.75, 9.95, 4.75, 10.75, 1.95, 11.35]; ink(DEEP); V.tri(X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), X(p[0]), Y(p[7]), .5); V.tri(X(p[2]), Y(p[3]), X(p[4]), Y(p[5]), X(p[6]), Y(p[7]), .5); if (wing > .02) { const o = 1.95 + 2.8 * wing, t = 6.9 + (o - 1.95) * 1.089, b = 11.35 - (o - 1.95) * .214; ink(FUEL); V.tri(X(1.95), Y(6.9), X(o), Y(t), X(1.95), Y(11.35), .5); V.tri(X(o), Y(t), X(o), Y(b), X(1.95), Y(11.35), .5); } T(m < 0 ? 'WL' : 'WR', X(2.85), Y(9.75), 19, WHITE, .5); }
      jet(x, y, s, WHITE, 3); tank(x - 34, y + 3.5 * s, 68, 78, clamp(body * 4 - 3, 0, 1), 'F1'); tank(x - 50, y + 6.05 * s, 100, 60, clamp(body * 4 - 2, 0, 1), 'F2'); tank(x - 50, y + 8.05 * s, 100, 60, clamp(body * 4 - 1, 0, 1), 'F3'); tank(x - 50, y + 10.05 * s, 100, 60, clamp(body * 4, 0, 1), 'F4'); ln(x, y + 11.85 * s, x, y + 12.6 * s, FUEL, 5); ink(ac.afterburner > .05 ? YEL : GREEN); V.circle(x, y + 13.35 * s, 24, 4); T('ENG', x, y + 13.35 * s + 7, 15, WHITE, .5);
      title('FUEL', 'NORMAL'); const R = 616; T('TOTAL', 460, 84, 18, CYAN); Q(fuelLb(), R, 135, 31, WHITE); frameBox(446, 94, 182, 52, WHITE, 2.5);
      const rw = (n, v, y, c) => { T(n, 460, y, 18, GREY); Q(v, R, y, 24, c); }; rw('INT', fuelLb(), 192, WHITE); rw('EXT', 0, 228, GREY); rw('FLOW', Math.round(eng.ff / 100) * 100, 264, WHITE); ln(460, 284, R, 284, DIM, 2); rw('JOKER', 4500, 318, CYAN); rw('BINGO', 2866, 354, ac.fuelKg < 1300 ? YEL : CYAN);
      const mn = ac.fuelKg * LB / Math.max(500, eng.ff) * 60; T('ENDUR', 460, 408, 18, GREY); Q((mn / 60) | 0, 556, 408, 24, WHITE, 1); T('+', 562, 408, 22, GREY); Q((mn % 60) | 0, R, 408, 24, WHITE, 1, 0, 2);
      fill(460, 470, 156, 46, YEL, 4, .9, 26); fill(476, 478, 124, 30, BLACK, 3); T('DUMP', 538, 502, 19, YEL, .5); frameBox(460, 536, 156, 46, CYAN, 2); T('XFER AUTO', 538, 566, 17, CYAN, .5);
    },
    TFLIR() {
      const y0 = 0, h = MAIN; place(eots, 0, y0, PW, h); const u = eots.material.uniforms, zoom = aimEots(u); blobs(u, 0, y0, PW, h, false, u.uTan.value); const c = GREEN;
      for (let i = -1; i < 2; i += 2) { ln(320 + i * 26, 316, 320 + i * 120, 316, c, 2.5); ln(320, 316 + i * 26, 320, 316 + i * 90, c, 2.5); for (let j = -1; j < 2; j += 2) { ln(320 + i * 200, 316 + j * 170, 320 + i * 160, 316 + j * 170, c, 3); ln(320 + i * 200, 316 + j * 170, 320 + i * 200, 316 + j * 130, c, 3); } }
      if (eTrack) frameBox(292, 288, 56, 56, WHITE, 3);
      title('TFLIR', eTrack ? 'A-A TRK' : steerOk ? 'STPT' : 'A-S'); fill(456, 0, 184, 42, BLACK, 0, .72); T(zoom < 3 ? 'NAR' : zoom < 12 ? 'MFOV' : 'WFOV', 470, 31, 20, WHITE); T(hmd.polarity === 'black' ? 'BHOT' : 'WHOT', 624, 31, 20, WHITE, 1);
      fill(0, MAIN - 86, PW, 86, BLACK, 0, .62); T('AZ', 20, MAIN - 50, 18, GREY); Q(Math.abs(eAz), 118, MAIN - 50, 22, WHITE); T(eAz < 0 ? 'L' : 'R', 126, MAIN - 50, 22, WHITE); T('EL', 20, MAIN - 16, 18, GREY); Q(eEl, 118, MAIN - 16, 22, WHITE); T('RNG', 230, MAIN - 50, 18, GREY); if (eRng > 0) { Q(eRng / NM, 376, MAIN - 50, 24, WHITE, 1, 1); T('NM', 386, MAIN - 50, 17, GREY); } else T('---', 376, MAIN - 50, 24, GREY, 1); T('LASER', 230, MAIN - 16, 18, GREY); T('SAFE', 376, MAIN - 16, 22, GREEN, 1); T('AGC', 470, MAIN - 50, 18, CYAN); T('AUTO', 620, MAIN - 50, 20, WHITE, 1); T('SRC', 470, MAIN - 16, 18, CYAN); T(eTrack ? 'HMD' : 'NAV', 620, MAIN - 16, 20, WHITE, 1);
    },
    SMS() {
      fill(0, 0, PW, MAIN, BG); const w = ctx.weapons, x = 320, y = 66, s = 30.5, L = w.lock; jet(x, y, s, WHITE, 3); title('SMS', 'A-A');
      for (let m = -1; m < 2; m += 2) { frameBox(x + (m < 0 ? -44 : 10), y + 6.6 * s, 34, 4.2 * s, DIM, 2); T('MT', x + m * 27, y + 8.9 * s, 15, GREY, .5); }
      const ST = [[-4.9, 1], [4.9, 11], [-3.55, 2], [3.55, 10]]; for (let i = 0; i < 4; i++) { const have = 3 - i < w.aim9, sel = have && 4 - w.aim9 === i, sx = x + ST[i][0] * s, sy = y + 8.6 * s, c = sel ? GREEN : have ? WHITE : DIM; ln(sx, sy, sx, sy + 96, c, have ? 7 : 2.5, have ? 0 : 9); if (have) { ink(c); V.tri(sx - 3.5, sy, sx + 3.5, sy, sx, sy - 14); ln(sx - 10, sy + 24, sx + 10, sy + 24, c, 3); ln(sx - 12, sy + 92, sx + 12, sy + 92, c, 4); } if (sel) { frameBox(sx - 22, sy - 26, 44, 134, GREEN, 2.5); } Q(ST[i][1], sx, sy + 142, 19, sel ? GREEN : GREY, .5); }
      ln(x - 20, y + 4.3 * s, x - 20, y + 5.5 * s, GREEN, 5); T('GUN', 34, 92, 18, CYAN); Q(w.gun ?? 181, 34, 128, 30, WHITE, 0); T('FLARE', 34, 180, 18, CYAN); Q(w.flares, 34, 216, 30, w.flares < 10 ? YEL : WHITE, 0);
      T('SRM', 606, 92, 18, CYAN, 1); T('9X', 554, 128, 30, WHITE, 1); Q(w.aim9, 606, 128, 30, w.aim9 ? GREEN : YEL, 1); T('SEEKER', 606, 180, 18, CYAN, 1); T(L.state === 'lock' ? 'LOCK' : L.state === 'seek' ? 'TRACK' : 'CAGED', 606, 214, 24, L.state === 'lock' ? GREEN : L.state === 'seek' ? YEL : GREY, 1);
      frameBox(26, 566, 176, 46, GREEN, 3); T('ARM', 114, 599, 24, GREEN, .5); if (w.inEnvelope && L.state === 'lock') { fill(438, 566, 176, 46, GREEN, 4); T('IN RNG', 526, 599, 24, BLACK, .5); } else { frameBox(438, 566, 176, 46, DIM, 2); T('IN RNG', 526, 599, 22, DIM, .5); }
    },
  };
  // --- turret aiming: designated target, else steerpoint on the ground, else a slow stare ahead and down
  const f3 = new THREE.Vector3(), r3v = new THREE.Vector3(), u3 = new THREE.Vector3(), b3 = new THREE.Vector3(), qi = new THREE.Quaternion(), aim = new THREE.Vector3(0, -.2, -1); let eTrack = false, eAz = 0, eEl = 0, eRng = 0, fov = 20;
  function aimEots(u) {
    eTrack = false; eRng = 0; let want = 16; f3.set(Math.sin(ac.heading), -.20, -Math.cos(ac.heading)); if (tgt) { b3.copy(tgt.pos).sub(ac.pos); const d = b3.length(); b3.divideScalar(d); if (b3.dot(ac.gammaDir) > -.2) { f3.copy(b3); eTrack = true; eRng = d; want = clamp(15 / d / D * 5.5, .3, 14); } } else if (steerOk && steerD < 45000) { const h = Math.max(0, ctx.sys.terrain?.heightAt(steerX, steerZ) ?? 0); b3.set(steerX - ac.pos.x, h - ac.pos.y, steerZ - ac.pos.z); const d = b3.length(); b3.divideScalar(d); if (b3.dot(ac.gammaDir) > .1) { f3.copy(b3); eRng = d; want = 9; } }
    f3.normalize(); const k = eTrack ? .75 : .25; aim.lerp(f3, aim.dot(f3) < .97 ? k : 1).normalize(); fov += (want - fov) * .3; b3.copy(aim).applyQuaternion(qi.copy(ac.quat).invert()); eAz = Math.atan2(b3.x, -b3.z) / D; eEl = Math.asin(clamp(b3.y, -1, 1)) / D;
    r3v.crossVectors(aim, u3.set(0, 1, 0)).normalize(); u3.crossVectors(r3v, aim); u.uEye.value.copy(ac.pos); u.uF.value.copy(aim); u.uR.value.copy(r3v); u.uU.value.copy(u3); u.uTan.value = Math.tan(fov * D / 2); u.uFrame.value = ctx.frame % 997; u.uPol.value = hmd.polarity === 'black' ? 1 : 0; return fov;
  }
  const RT = Math.SQRT1_2, SKIN_DIRS = [[0, RT, -RT], [0, RT, RT], [0, -RT, -RT], [0, -RT, RT], [-1, 0, 0], [1, 0, 0]]; // a cube turned 45 degrees about the wings, as in post-ir.js
  function aimPicture(u, p) {
    if (p.camera == null) return aimEots(u);
    const helmet = p.camera === 'helmet', d = helmet ? [0, -.16, -1] : SKIN_DIRS[p.camera];
    f3.set(d[0], d[1], d[2]).applyQuaternion(ac.quat).normalize(); r3v.set(1, 0, 0).applyQuaternion(ac.quat); if (Math.abs(r3v.dot(f3)) > .5) r3v.crossVectors(f3, u3.set(0, 1, 0).applyQuaternion(ac.quat)); r3v.normalize(); u3.crossVectors(r3v, f3).normalize(); if (p.camera === 1 || p.camera === 3) { r3v.negate(); u3.negate(); }
    u.uEye.value.copy(ac.pos); u.uF.value.copy(f3); u.uR.value.copy(r3v); u.uU.value.copy(u3); u.uTan.value = Math.tan((helmet ? VISOR_HALF : 47.5) * D); u.uFrame.value = ctx.frame % 997; u.uPol.value = hmd.polarity === 'black' ? 1 : 0;
  }
  function blobs(u, x, y, w, h, pano, tan) { // tracks as hot shapes in an IR picture
    const B = u.uBlob.value; let n = 0; const F = u.uF.value, R = u.uR.value, U = u.uU.value; for (let j = 0; j < 2 * ctx.tracks.length && n < 8; j++) { const t = ctx.tracks[j % ctx.tracks.length]; if (!t.alive || t.kind === 'waypoint' || (t.kind === 'missile') !== (j < ctx.tracks.length)) continue; b3.copy(t.pos).sub(ac.pos); const d = b3.length(), size = t.kind === 'carrier' ? 160 : t.kind === 'missile' ? 5 : 6; b3.divideScalar(d); let px, py, pr;
      if (pano) { const a = Math.atan2(b3.dot(R), b3.dot(F)) / Math.PI, e = Math.asin(clamp(b3.y, -1, 1)) / D; if (e > 34 || e < -62) continue; px = (a + 1) / 2 * w; py = ((e + 14) / 50 + 1) / 2 * h; pr = clamp(size / d / D / 100 * h, 2.4, 13); } else { const z = b3.dot(F); if (z < .05) continue; px = w / 2 + b3.dot(R) / z / tan * h / 2; py = h / 2 + b3.dot(U) / z / tan * h / 2; if (px < -60 || px > w + 60 || py < -60 || py > h + 60) continue; pr = Math.max(2.2, size / d / tan * h / 2); }
      B[n++].set(X0 + x + px, H - Y0 - y - h + py, pr, t.kind === 'missile' ? 1.6 : clamp(t.heat ?? .8, .55, 1.4)); } for (; n < 8; n++) B[n].w = 0; }

  // ------------------------------------------------------------ sub-portals (320 x 248)
  const subHead = (s, c = WHITE) => { T(s, 14, 28, 18, c); };
  const SUBS = {
    ENG() { fill(0, 0, 320, SUB, BG); subHead('ENG'); const d = (x, n, f, v, c, red) => { dial(x, 112, 40, f, c, red); Q(v, x, 121, 21, WHITE, .5); T(n, x, 172, 16, CYAN, .5); }; d(58, 'N1', eng.n1 / 105, eng.n1, GREEN, .95); d(160, 'N2', eng.n2 / 105, eng.n2, GREEN, .95); d(262, 'EGT', eng.egt / 1000, eng.egt, eng.egt > 860 ? YEL : GREEN, .93); T('NOZ', 18, 222, 17, GREY); Q(eng.noz, 146, 222, 21, WHITE); T('OIL', 176, 222, 17, GREY); Q(eng.oil, 302, 222, 21, WHITE); },
    FCS() { fill(0, 0, 320, SUB, BG); subHead('FCS'); jet(160, 22, 13, GREY, 2.5); const st = ac.stick, bar = (x, y, v, n, al) => { ln(x, y - 26, x, y + 26, DIM, 3); const p = y - clamp(v, -1, 1) * 24; ln(x - 9, p, x + 9, p, GREEN, 5); T(n, x + (al ? 18 : -18), y + 7, 15, GREY, al ? 0 : 1); }; bar(66, 108, st.x * .6, 'AIL', 0); bar(254, 108, -st.x * .6, 'AIL', 1); bar(66, 196, -st.y + st.x * .5, 'STB', 0); bar(254, 196, -st.y - st.x * .5, 'STB', 1); T(ac.gear > .5 ? 'PA' : 'UA', 306, 28, 18, GREEN, 1); gearDots(160, 134, 7); },
    EFI() { fill(0, 0, 320, SUB, BG); attitude(80, 40, 160, 196, 14, 3.4, 15); T('KT', 10, 62, 15, GREY); Q(ac.ias * KT, 66, 148, 21, WHITE); T('FT', 310, 62, 15, GREY, 1); Q(Math.round(ac.altMSL * FT / 10) * 10, 314, 148, 17.5, WHITE, 1); subHead('EFI'); Q(Math.round(ac.heading / D) % 360, 160, 30, 21, WHITE, .5, 0, 3); T('M', 6, 200, 15, GREY); Q(ac.mach, 68, 226, 18, WHITE, 1, 2); T('G', 312, 200, 15, GREY, 1); Q(ac.g, 312, 226, 17, WHITE, 1, 1); },
    NAV() { fill(0, 0, 320, SUB, BG); subHead('NAV'); const cx = 88, cy = 138, r = 66; ink(GREY); V.circle(cx, cy, r, 2.5); const hd = ac.heading / D; for (let a = 0; a < 360; a += 30) { const t = (a - hd) * D, s = Math.sin(t), c = -Math.cos(t); ln(cx + r * s, cy + r * c, cx + (r - 9) * s, cy + (r - 9) * c, WHITE, 2.5); if (a === 0) T('N', cx + (r + 14) * s, cy + (r + 14) * c + 7, 14, WHITE, .5); } if (steerOk) { const t = (steerB - hd) * D, s = Math.sin(t), c = -Math.cos(t); ln(cx - 46 * s, cy - 46 * c, cx + 40 * s, cy + 40 * c, MAG, 5); ink(MAG); V.tri(cx + 58 * s, cy + 58 * c, cx + 38 * s + 11 * c, cy + 38 * c - 11 * s, cx + 38 * s - 11 * c, cy + 38 * c + 11 * s); }
      jet(cx, cy - 11, 1.5, CYAN, 2.5); const row = (n, y) => T(n, 186, y, 16, GREY); row('WP', 72); row('BRG', 112); row('NM', 152); row('GS', 192); if (steerOk) { Q(steerNum, 304, 72, 23, MAG); Q(steerB, 304, 112, 23, WHITE, 1, 0, 3); Q(steerD / NM, 304, 152, 23, WHITE, 1, 1); } else { T('--', 304, 72, 23, GREY, 1); T('---', 304, 112, 23, GREY, 1); T('--.-', 304, 152, 23, GREY, 1); } Q(Math.hypot(ac.vel.x, ac.vel.z) * KT, 304, 192, 23, WHITE); },
    DAS() { const y = 42, h = 168; fill(0, 0, 320, y, BG); fill(0, y + h, 320, SUB - y - h, BG); place(das, 0, y, 320, h); const u = das.material.uniforms, hd = ac.heading; u.uEye.value.copy(ac.pos); u.uF.value.set(Math.sin(hd), 0, -Math.cos(hd)); u.uR.value.set(Math.cos(hd), 0, Math.sin(hd)); u.uU.value.set(0, 1, 0); u.uTan.value = .3; u.uFrame.value = ctx.frame % 991; u.uPol.value = hmd.polarity === 'black' ? 1 : 0; blobs(u, 1, y, 318, h, true, 1); subHead('DAS'); T(missile ? 'LAUNCH' : 'MWS', 306, 28, 18, missile ? (blink(4) ? RED : DIM) : GREEN, 1);
      for (let i = 0; i < 5; i++) { const x = 1 + i * 79.5; ln(x, y + h, x, y + h + 7, GREY, 2); T(DL[i], clamp(x, 14, 306), 236, 15, GREY, .5); } const B = u.uBlob.value; if (missile) for (let i = 0; i < 8; i++) if (B[i].w > 1.5) { const x = B[i].x - X0, yy = H - Y0 - B[i].y; frameBox(x - 13, yy - 13, 26, 26, RED, 3); }
      const lx = 1 + (((-ctx.head.yaw / Math.PI + 1) / 2) % 1) * 318, ly = y + h / 2 - ((ctx.head.pitch + ac.pitch) / D + 14) / 100 * h; if (ly > y + 14 && ly < y + h - 14 && lx > 22 && lx < 298) { frameBox(lx - 18, ly - 13, 36, 26, CYAN, 2); } },
    TRK() { fill(0, 0, 320, SUB, BG); subHead('TRK'); if (!tgt) { T('NO TGT DESIG', 160, 142, 20, GREY, .5); return; } const c = tgt.side === 'hostile' ? RED : tgt.side === 'friend' ? GREEN : YEL, v = tgt.vel, sp = v.length(); b3.copy(tgt.pos).sub(ac.pos); const d = b3.length(), vc = -(b3.x * (v.x - ac.vel.x) + b3.y * (v.y - ac.vel.y) + b3.z * (v.z - ac.vel.z)) / d * KT; T(tgt.label || 'UNK', 304, 28, 19, c, 1); const row = (n, y) => T(n, 14, y, 16, GREY); row('RNG', 72); row('ALT', 112); row('SPD', 152); row('CLOS', 192); Q(d / NM, 168, 72, 23, WHITE, 1, 1); Q(tgt.pos.y * FT / 1000, 168, 112, 23, WHITE, 1, 1); Q(sp * KT, 168, 152, 23, WHITE); Q(vc, 168, 192, 23, WHITE, 1, 0, 1, true);
      const cx = 244, cy = 128; ink(DIM); V.circle(cx, cy, 54, 2.5); const a = Math.atan2(v.x, -v.z) - Math.atan2(b3.x, -b3.z); V.frame(X0 + cx, H - Y0 - cy, 1, Math.cos(-a), Math.sin(-a), -1); jet(0, -34, 4.4, c, 3); org(X0, Y0); T('ASPECT', cx, 208, 14, GREY, .5); },
    ICAWS() { fill(0, 0, 320, SUB, BG); subHead('ICAWS'); let y = 46, n = 0; for (let i = 0; i < CAUT.length && n < 5; i++) if (active(i)) { const w = i < 2; fill(14, y, 292, 34, w ? RED : YEL, 3); T(CAUT[i], 26, y + 26, 19, BLACK); y += 39; n++; } if (!n) { T('NO CAUTIONS', 160, 118, 20, GREEN, .5); T('ALL SYSTEMS NORM', 160, 152, 16, GREY, .5); } },
    TSD2() { const mpp = 34 * NM / 124; setMap(map2, 0, 0, 320, SUB, 160, 150, mpp); ink(WHITE, .55); V.circle(160, 150, 20 * NM / mpp, 2); mapSymbols(320, SUB, 17, false); jet(160, 141, 1.35, BLACK, 5); jet(160, 141, 1.35, CYAN, 2.5); fill(0, 0, 80, 38, BLACK, 0, .72); subHead('TSD2'); fill(236, 0, 84, 38, BLACK, 0, .72); T('20 NM', 308, 27, 15, GREY, 1); },
  };
  const DL = ['S', 'L', 'NOSE', 'R', 'S'];
  // attitude ball with ladder. ppd = px per degree of pitch
  function attitude(x, y, w, h, rad, ppd, size) {
    const cx = x + w / 2, cy = y + h / 2, p = ac.pitch / D, rr = -ac.roll, n = 1 - .55 * ctx.U.uNight.value, R = Math.min(w, h) / 2 - size; V.color(n, n, n, 1); V.adi(x, y, w, h, rad, rr, -p * ppd);
    const c = Math.cos(rr), s = Math.sin(rr); V.frame(X0 + cx, H - Y0 - cy, 1, c, s, 1); pen(size); const y0 = -p * ppd; if (Math.abs(y0) < h * .45) { ink(WHITE); const l = Math.sqrt(Math.max(0, (w * .5) ** 2 - y0 * y0)) - 3; V.line(-l, y0, l, y0, 3); }
    for (let e = Math.ceil((p - R / ppd) / 10) * 10; (e - p) * ppd < R; e += 10) { if (!e || Math.abs(e) > 90) continue; const q = (e - p) * ppd, l = size * 1.5; ink(WHITE); V.line(-l, q, l, q, 2.5); V.num(Math.abs(e), l + size * .4, q - size * .38, size * .76, 0); } for (let e = Math.ceil((p - R / ppd) / 5) * 5; (e - p) * ppd < R; e += 5) if (e % 10) { const q = (e - p) * ppd; V.line(-size * .7, q, size * .7, q, 2); }
    { ink(WHITE); const r = Math.min(w, h) / 2 - 5; V.tri(0, r, -7, r - 12, 7, r - 12); } V.frame(X0 + cx, H - Y0 - cy, 1, 1, 0, 1); ink(YEL); const a = size * 1.4, b = size * 3; V.line(-b, 0, -a, 0, 5); V.line(a, 0, b, 0, 5); V.line(-a, 0, -a, -8, 5); V.line(a, 0, a, -8, 5); V.box(-3, -3, 6, 6); org(X0, Y0);
  }

  // Flying a race: the map and the cameras know the fjords only, so these pages show the course and the field instead.
  const RACE_MAIN = ['FUEL', 'COURSE', 'RACE', 'SMS'], RACE_SUBS = [['ENG', 'FCS'], ['EFI', 'GATE'], ['LAPS', 'ICAWS'], ['FCS', 'ENG']];
  const clockAt = (t, x, y, size, c) => { const ms = Math.round(Math.max(0, t) * 1000), k = size * .8; Q(ms % 1000, x, y, size, c, 1, 0, 3); T('.', x - 3 * k, y, size, c, 1); Q((ms / 1000 | 0) % 60, x - 3.35 * k, y, size, c, 1, 0, 2); T(':', x - 5.35 * k, y, size, c, 1); Q(ms / 60000 | 0, x - 5.7 * k, y, size, c, 1); };
  let courseMid = null;
  PAGES.COURSE = () => {
    fill(0, 0, PW, MAIN, BG); const line = ctx.game.course || [], R = ctx.game.race; toolkit.coursePicture(line, 10, 46, PW - 20, MAIN - 56, true); layoutBoxes.length = 0; T('COURSE', 18, 32, 22, CYAN);
    if (line.length < 2) return;
    if (courseMid?.line !== line) { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const p of line) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); } courseMid = { line, x: (a + b) / 2, z: (c + d) / 2, k: Math.min((PW - 20) * .82 / (b - a), (MAIN - 56) * .82 / (d - c)) }; }
    for (const r of R.rivals.list) fill(PW / 2 + (r.pos.x - courseMid.x) * courseMid.k - 6, 46 + (MAIN - 56) / 2 + (r.pos.z - courseMid.z) * courseMid.k - 6, 12, 12, YEL, 6);
  };
  const order = [];
  PAGES.RACE = () => {
    fill(0, 0, PW, MAIN, BG); const { progress: P, rivals } = ctx.game.race; T('RACE', 18, 32, 22, CYAN); if (!P.attack) { T('LAP', PW - 120, 32, 20, GREY, 1); Q(P.lap, PW - 62, 32, 24, WHITE); T('/', PW - 50, 32, 24, GREY, .5); Q(P.laps, PW - 18, 32, 24, WHITE); }
    clockAt(P.time, PW / 2 + 150, 108, 46, WHITE); ln(18, 136, PW - 18, 136, RULE, 2);
    if (P.attack) { T('AGAINST THE CLOCK', PW / 2, 200, 24, GREY, .5); return; }
    order.length = 0; order.push(-1); for (let i = 0; i < rivals.list.length; i++) order.push(i); const gone = i => i < 0 ? P.gone : P.rivalGone[i]; order.sort((a, b) => gone(b) - gone(a));
    for (let n = 0; n < order.length && n < 8; n++) { const i = order[n], y = 184 + n * 56, me = i < 0; if (me) fill(12, y - 34, PW - 24, 48, DEEP, 4); Q(n + 1, 60, y, 28, me ? GREEN : GREY); T(me ? 'YOU' : String(rivals.list[i].name || '').toUpperCase(), 92, y, 28, me ? GREEN : WHITE); if (!me) { Q(Math.round(gone(i) - P.gone), PW - 58, y, 26, WHITE, 1, 0, 1, true); T('M', PW - 24, y, 20, GREY, 1); } }
  };
  SUBS.GATE = () => { fill(0, 0, 320, SUB, BG); subHead('GATE'); const g = ctx.game.race.gate(); if (!g) return; const d = Math.hypot(g.x - ac.pos.x, g.z - ac.pos.z); if (g.finish) T('LINE', 160, 108, 40, MAG, .5); else Q(g.index, 160, 112, 54, MAG, .5); T('KM', 24, 180, 17, GREY); Q(d / 1000, 296, 180, 28, WHITE, 1, 1); T('SEC', 24, 222, 17, GREY); Q(d / Math.max(60, ac.tas), 296, 222, 28, WHITE, 1, 1); };
  SUBS.LAPS = () => { fill(0, 0, 320, SUB, BG); subHead('LAPS'); const P = ctx.game.race.progress, b = ctx.game.race.best(); for (let i = 0; i < Math.min(3, P.lapTimes.length); i++) { Q(i + 1, 34, 80 + i * 42, 22, GREY); clockAt(P.lapTimes[i], 300, 80 + i * 42, 26, WHITE); } if (!P.lapTimes.length) T('NONE YET', 160, 110, 20, GREY, .5); T('BEST', 18, 226, 17, GREY); if (b !== null) clockAt(b, 300, 226, 26, GREEN); };

  const main = ['FUEL', 'TSD', 'TFLIR', 'SMS'], subs = [['ENG', 'FCS'], ['EFI', 'NAV'], ['DAS', 'TRK'], ['TSD2', 'ICAWS']];
  function portal(i) {
    const x = i * PW, race = ctx.game.race && ctx.game.state === 'playing', M = race ? RACE_MAIN : main, B = race ? RACE_SUBS : subs; org(x, TOP); PAGES[M[i]](); org(x, TOP + MAIN); SUBS[B[i][0]](); org(x + 320, TOP + MAIN); SUBS[B[i][1]](); org(x, TOP);
    ln(0, MAIN, PW, MAIN, RULE, 2); ln(320, MAIN, 320, MAIN + SUB, RULE, 2); if (i) ln(0, 0, 0, MAIN + SUB, RULE, 2); if (M[i] === 'TSD') frameBox(3, 3, PW - 6, MAIN - 5, GREEN, 3);
  }
  function standby() { // 512 x 512, own target; y-down units
    X0 = 0; Y0 = H - 512; V.frame(0, 512, 1, 1, 0, -1); fill(0, 0, 512, 512, BG); attitude(112, 66, 288, 350, 22, 6.4, 24);
    fill(0, 0, 512, 60, BLACK); T('KT', 20, 44, 22, GREY); T('FT', 492, 44, 22, GREY, 1); Q(Math.round(ac.heading / D) % 360, 256, 48, 34, WHITE, .5, 0, 3); const tape = (x, w, v, st, k, al) => { fill(x, 66, w, 350, PANEL); for (let e = Math.ceil((v - 165 / k) / st) * st; (e - v) * k < 165; e += st) { if (e < 0) continue; const y = 241 - (e - v) * k; if (y < 82 || y > 402) continue; ln(al ? x + w : x, y, al ? x + w - 12 : x + 12, y, WHITE, 3); if (Math.abs(y - 241) > 34) Q(st > 50 ? e / 100 : e, al ? x + w - 18 : x + 18, y + 9, 21, GREY, al); } };
    tape(4, 102, ac.ias * KT, 20, 3, 1); tape(406, 102, ac.altMSL * FT, 200, .3, 0); fill(2, 214, 106, 54, BLACK, 4); frameBox(2, 214, 106, 54, WHITE, 3); Q(ac.ias * KT, 98, 254, 32, WHITE); fill(400, 214, 110, 54, BLACK, 4); frameBox(400, 214, 110, 54, WHITE, 3); Q(Math.round(ac.altMSL * FT / 10) * 10, 504, 252, 25, WHITE);
    fill(0, 420, 512, 92, BLACK); T('M', 20, 478, 24, GREY); Q(ac.mach, 140, 478, 30, WHITE, 1, 2); T('29.92', 256, 478, 30, CYAN, .5); T('IN', 326, 478, 18, GREY); T('G', 396, 478, 24, GREY); Q(ac.g, 494, 478, 30, WHITE, 1, 1);
  }

  // Menu pages are rendered into the same PCD target as the avionics.  The DOM
  // owns input and accessibility, while this layer owns the pixels and focus
  // state.  A page can take the whole display and may leave a live data column
  // visible beside its content.
  const menuRenderers = new Map();
  const menuTargets = [], layoutBoxes = [], menuPictures = [];
  let menuPage = 'home', takeover = false, menuDirty = true, menuFocus = '', menuHover = '', menuDragging = false;
  const textCanvas = document.createElement('canvas'); textCanvas.width = W; textCanvas.height = H; const textCtx = textCanvas.getContext('2d');
  const textTexture = new THREE.CanvasTexture(textCanvas); textTexture.colorSpace = THREE.SRGBColorSpace; textTexture.minFilter = THREE.LinearFilter; textTexture.magFilter = THREE.LinearFilter;
  const textMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { t: { value: textTexture } }, vertexShader: 'out vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position,1.);}', fragmentShader: 'uniform sampler2D t;in vec2 vUv;layout(location=0) out vec4 o;void main(){o=texture(t,vUv);}', transparent: true, depthTest: false, depthWrite: false });
  const textMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), textMat); textMesh.frustumCulled = false; textMesh.renderOrder = 20; textMesh.visible = false; V.scene.add(textMesh);
  const richText = [];
  const cssColor = (c, a = 1) => `rgba(${Math.round(clamp(c[0], 0, 1) * 255)},${Math.round(clamp(c[1], 0, 1) * 255)},${Math.round(clamp(c[2], 0, 1) * 255)},${a})`;
  const FONT = 'B612Embedded, B612, system-ui, sans-serif';
  const textWidth = (s, size, weight = 400) => { textCtx.font = `${weight} ${size}px ${FONT}`; return textCtx.measureText(String(s)).width; }; // the face that is really drawn, not the stroke font
  const rich = (s, x, y, size, c = WHITE, weight = 400, align = 'left') => { const text = String(s), width = textWidth(text, size, weight), tx = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x; richText.push({ s: text, x, y, size, c, weight, align }); layoutBoxes.push({ id: `text:${layoutBoxes.length}:${text.slice(0, 18)}`, x: tx, y: y - size * .94, w: width, h: size * 1.08, kind: 'text', textWidth: width, background: '' }); };
  const menuInk = { active: CYAN, text: WHITE, muted: WHITE, rule: RULE, selected: GREEN, warning: YEL, back: BG };
  const wrap = (s, max, size) => { const out = [], words = String(s ?? '').split(/\s+/); let line = ''; for (const word of words) { const next = line ? line + ' ' + word : word; if (textWidth(next, size) > max && line) { out.push(line); line = word; } else line = next; } if (line) out.push(line); return out; };
  const target = (id, x, y, w, h, label, disabled = false, drawn = false) => { menuTargets.push({ id, x, y, w, h, label, disabled, drawn }); layoutBoxes.push({ id, x, y, w, h, kind: 'target', drawn }); };
  const box = (id, x, y, w, h, kind = 'shape', background = '') => layoutBoxes.push({ id, x, y, w, h, kind, background });
  const clipped = (a, b, x, y, w, h) => {
    let x0 = a[0], y0 = a[1], x1 = b[0], y1 = b[1], t0 = 0, t1 = 1, dx = x1 - x0, dy = y1 - y0;
    const edge = (p, q) => { if (Math.abs(p) < 1e-6) return q >= 0; const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; } return true; };
    if (!edge(-dx, x0 - x) || !edge(dx, x + w - x0) || !edge(-dy, y0 - y) || !edge(dy, y + h - y0) || t0 > t1) return null;
    return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
  };
  const drawMapOverlay = p => {
    const { x, y, w, h, routePixels, pathPixels, planned, ownPixel, routeEnabled } = p;
    const segment = (a, b, c, lw) => { const q = clipped(a, b, x, y, w, h); if (q) ln(q[0], q[1], q[2], q[3], c, lw); };
    if (routeEnabled) {
      for (let i = 1; i < routePixels.length; i++) segment(routePixels[i - 1], routePixels[i], MAG, 4);
      for (let i = 0; i < routePixels.length; i++) {
        const q = routePixels[i], g = planned[i], r = Math.max(7, Math.min(18, (g.radius || 165) / p.mpp));
        if (q[0] < x || q[0] > x + w || q[1] < y || q[1] > y + h) continue;
        const rr = Math.max(2, Math.min(r, q[0] - x, x + w - q[0], q[1] - y, y + h - q[1]));
        const c = g.missed ? RED : g.passed ? GREEN : g.next ? MAG : WHITE; ink(c); V.circle(q[0], q[1], rr, 2.5);
        if (g.passed && !g.missed) fill(q[0] - rr * .32, q[1] - rr * .32, rr * .64, rr * .64, GREEN, rr * .32);
        if (g.missed) { ln(q[0] - rr * .55, q[1] - rr * .55, q[0] + rr * .55, q[1] + rr * .55, RED, 3); ln(q[0] + rr * .55, q[1] - rr * .55, q[0] - rr * .55, q[1] + rr * .55, RED, 3); }
        if (p.w > 700 || i === 0 || i === routePixels.length - 1) Q(i + 1, q[0], q[1] - 17, 24, WHITE, .5);
      }
    }
    for (const [c, lw] of [[BLACK, 9], [GREEN, 4]]) for (let i = 1; i < pathPixels.length; i++) segment(pathPixels[i - 1], pathPixels[i], c, lw); // the whole dark edge first, or each piece hides the one before
    if (ownPixel && ownPixel[0] >= x && ownPixel[0] <= x + w && ownPixel[1] >= y && ownPixel[1] <= y + h) {
      const angle = ac.heading - p.mapHeading; V.frame(X0 + ownPixel[0], H - Y0 - ownPixel[1], 1, Math.cos(angle), Math.sin(angle), -1); jet(0, 0, 1.25, CYAN, 3); org(X0, Y0);
    }
  };
  const drawCameraOverlay = p => {
    const { x, y, w, h } = p, cx = x + w * .5, cy = y + h * .5;
    if (p.camera === 'helmet') { // as post.js mixes it: strength, night level, and the real 40 x 30 degree field
      const level = clamp((hmd.strength ?? 1) * (hmd.brightness ?? 1) * (1 - .4 * ctx.U.uNight.value), 0, 1); if (level < .99) fill(x, y, w, h, BLACK, 0, 1 - level);
      if (hmd.field === 'real') { const k = h * .5 / Math.tan(VISOR_HALF * D), a = Math.tan(20 * D) * k, b = Math.tan(15 * D) * k; fill(x, y, w, h * .5 - b, BLACK, 0, .93); fill(x, cy + b, w, h * .5 - b, BLACK, 0, .93); fill(x, cy - b, w * .5 - a, 2 * b, BLACK, 0, .93); fill(cx + a, cy - b, w * .5 - a, 2 * b, BLACK, 0, .93); frameBox(cx - a, cy - b, 2 * a, 2 * b, GREY, 2); }
    } else if (p.camera == null) {
      const arm = Math.min(w, h) * .12; ln(cx - arm, cy, cx - arm * .35, cy, GREEN, 2.5); ln(cx + arm * .35, cy, cx + arm, cy, GREEN, 2.5); ln(cx, cy - arm, cx, cy - arm * .35, GREEN, 2.5); ln(cx, cy + arm * .35, cx, cy + arm, GREEN, 2.5);
      fill(x, y, w, 42, BLACK, 0, .72); T('TFLIR', x + 16, y + 30, 18, WHITE);
    }
    frameBox(x, y, w, h, RULE, 3);
  };
  const toolkit = {
    W, H, colors: menuInk,
    clear(c = BG) { fill(0, 0, W, H, c); },
    fill(x, y, w, h, c = BG, alpha = 1) { fill(x, y, w, h, c, 0, alpha); box(`fill:${x}:${y}:${w}:${h}`, x, y, w, h, 'background'); },
    frame(x, y, w, h, c = RULE, lw = 2) { frameBox(x, y, w, h, c, lw); box(`frame:${x}:${y}:${w}:${h}`, x, y, w, h, 'shape'); },
    line(x, y, w, c = RULE, lw = 2) { ln(x, y, x + w, y, c, lw); },
    circle(x, y, r, c = CYAN, lw = 2) { ink(c); V.circle(x, y, r, lw); },
    disc(x, y, r, c = CYAN) { fill(x - r, y - r, 2 * r, 2 * r, c, r); box(`disc:${x}:${y}:${r}`, x - r, y - r, 2 * r, 2 * r, 'mark'); },
    cross(x, y, r, c = RED, lw = 3) { ln(x - r, y - r, x + r, y + r, c, lw); ln(x + r, y - r, x - r, y + r, c, lw); },
    pathSample(x, y, c = GREEN) { ln(x, y, x + 28, y, BLACK, 8); ln(x, y, x + 28, y, c, 4); },
    textWidth,
    label(s, x, y, size = 22, c = WHITE, al = 0) { rich(s, x, y, size, c, 400, al ? 'right' : 'left'); return textWidth(s, size); },
    sentence(s, x, y, max = 500, size = 24, c = WHITE, leading = 1.35) { let yy = y; for (const line of wrap(String(s ?? ''), max, size)) { rich(line, x, yy, size, c); yy += size * leading; } return yy; },
    rich,
    box,
    button(id, s, x, y, w, h = 56, state = '', size = 28, center = false) {
      const on = state === 'selected', off = state === 'disabled', lit = !off && (state === 'focus' || state === 'hover' || menuFocus === id || menuHover === id), c = off ? DIM : lit ? WHITE : CYAN;
      if (location.search.includes('test') && textWidth(s, size, 700) > w - (center ? 16 : 34)) console.error('UI text leaves box', id, s, w);
      fill(x, y, w, h, on ? CYAN : BG, 0, .92); frameBox(x, y, w, h, c, lit ? 5 : 2);
      rich(s, center ? x + w / 2 : x + 18, y + h * .5 + size * .36, size, on ? BLACK : c, 700, center ? 'center' : 'left'); target(id, x, y, w, h, s, off, true);
    },
    choice(id, s, x, y, w, selected = false, h = 66, size = 28) { this.button(id, s, x, y, w, h, selected ? 'selected' : '', size, true); },
    // rows of a settings page: 82, 66 and 46 high; the white line under a name marks the focus
    slider(id, s, x, y, w, value = .5, valueText = '', size = 30) {
      const v = clamp(Number(value) || 0, 0, 1), lit = menuFocus === id || menuHover === id, kx = x + 8 + (w - 16) * v;
      rich(s, x, y + 30, size, WHITE, 400); rich(valueText || `${Math.round(v * 100)}%`, x + w, y + 30, size, CYAN, 700, 'right');
      fill(x, y + 56, w, 8, [.10, .15, .17], 4); fill(x, y + 56, Math.max(8, kx - x), 8, CYAN, 4); fill(kx - 9, y + 44, 18, 32, lit ? WHITE : CYAN, 4); if (lit) frameBox(kx - 15, y + 38, 30, 44, WHITE, 3);
      target(id, x, y, w, 82, s, false, true);
    },
    switch(id, s, x, y, w, on = false, size = 30) {
      const lit = menuFocus === id || menuHover === id, sx = x + w - 104;
      rich(s, x, y + 44, size, WHITE, 400); rich(on ? 'On' : 'Off', sx - 20, y + 44, size, on ? CYAN : WHITE, 700, 'right');
      fill(sx, y + 12, 104, 44, on ? CYAN : BG, 22); ink(lit ? WHITE : on ? CYAN : GREY); V.rect(sx, y + 12, 104, 44, lit ? 5 : 2); fill(sx + (on ? 66 : 8), y + 19, 30, 30, on ? BLACK : WHITE, 15);
      target(id, x, y, w, 68, `${s}, ${on ? 'on' : 'off'}`, false, true);
    },
    infoRow(s, x, y, w, values = [], size = 28) {
      const vals = Array.isArray(values) ? values : [values], widths = vals.map(v => Math.max(48, textWidth(v, size - 3, 700) + 24)); let kx = x + w - widths.reduce((a, b) => a + b, 0) - (vals.length - 1) * 8, text = String(s);
      if (textWidth(text, size) > kx - x - 16) text = text.split(/[,:(]/)[0].trim();
      rich(text, x, y + 32, size, WHITE, 400); vals.forEach((v, i) => { frameBox(kx, y + 3, widths[i], 38, GREY, 2); rich(v, kx + widths[i] / 2, y + 31, size - 3, CYAN, 700, 'center'); kx += widths[i] + 8; });
    },
    picture(id, x, y, w, h, caption = 'LIVE') { frameBox(x, y, w, h, RULE, 2); T(caption, x + 14, y + 28, 17, CYAN); box(`picture:${id}`, x, y, w, h, 'background', id); target(id, x, y, w, h, caption, true); },
    polyline(points, c = RULE, lw = 2) { for (let i = 1; i < points.length; i++) ln(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], c, lw); },
    mapPicture(x, y, w, h, caption = '', options = {}) {
      const gates = (ctx.game.gates || []).filter(g => g && g.pos), routeEnabled = options.route !== false;
      const planned = routeEnabled ? (gates.length ? gates : (ctx.sys.director?.course?.() || []).filter(Boolean).map(p => ({ pos: p.pos || p, radius: p.radius || 165 }))) : [];
      const points = planned.map(g => g.pos), first = points[0] || ac.pos, lastPoint = points[points.length - 1] || ac.pos;
      const courseHeading = points.length > 1 ? Math.atan2(lastPoint.z - first.z, lastPoint.x - first.x) : ac.heading, ch = Math.cos(courseHeading), sh = Math.sin(courseHeading);
      let wx = points.length ? points.reduce((s, p) => s + p.x, 0) / points.length : ac.pos.x, wz = points.length ? points.reduce((s, p) => s + p.z, 0) / points.length : ac.pos.z;
      const worldToCourse = (px, pz) => { const dx = px - wx, dz = pz - wz; return [dx * ch + dz * sh, dx * sh - dz * ch]; };
      let minX = 0, maxX = 0, minY = 0, maxY = 0;
      for (const p of points) { const q = worldToCourse(p.x, p.z); minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]); }
      const ownCourse = worldToCourse(ac.pos.x, ac.pos.z), fitOwn = options.fitOwn === true;
      if (fitOwn) { minX = Math.min(minX, ownCourse[0]); maxX = Math.max(maxX, ownCourse[0]); minY = Math.min(minY, ownCourse[1]); maxY = Math.max(maxY, ownCourse[1]); ctx.sys.track?.forEach?.((px, pz) => { const q = worldToCourse(px, pz); minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); minY = Math.min(minY, q[1]); maxY = Math.max(maxY, q[1]); }); }
      const mpp = fitOwn ? Math.max(20, (maxX - minX) / Math.max(100, w * .82), (maxY - minY) / Math.max(100, h * .76)) : Math.max(20, (maxX - minX) / Math.max(100, w * .80));
      const midX = (minX + maxX) * .5, midY = fitOwn ? (minY + maxY) * .5 : 0, cx = x + w * .5, cy = y + h * (fitOwn ? .54 : .52);
      const toPixel = q => [cx + (q[0] - midX) / mpp, cy - (q[1] - midY) / mpp];
      setMap(map1, x, y, w, h, ...toPixel(ownCourse), mpp, courseHeading); map1.material.uniforms.uAlt.value = 1e5; // a picture to read, so no low-altitude warning colours
      const routePixels = points.map(p => toPixel(worldToCourse(p.x, p.z))), ownPixel = toPixel(ownCourse), pathPixels = [];
      ctx.sys.track?.forEach?.((px, pz, i, n) => { const q = toPixel(worldToCourse(px, pz)), l = pathPixels[pathPixels.length - 1]; if (!l || i === n - 1 || Math.abs(q[0] - l[0]) + Math.abs(q[1] - l[1]) > 3) pathPixels.push(q); });
      const picture = { kind: 'map', x, y, w, h, cx, cy, mpp, mapHeading: courseHeading, routePixels, pathPixels, ownPixel, planned, routeEnabled };
      menuPictures.push(picture); drawMapOverlay(picture);
      const ax = x + w - 42, ay = y + h - 56; ink(WHITE); ln(ax, ay + 18, ax, ay - 14, WHITE, 2.5); V.tri(ax, ay - 20, ax - 6, ay - 8, ax + 6, ay - 8); T('N', ax, ay + 36, 16, WHITE, .5);
      frameBox(x, y, w, h, RULE, 3); box(`map:${x}:${y}`, x, y, w, h, 'picture', 'map'); if (caption) T(caption, x + 18, y + 30, 18, CYAN);
    },
    coursePicture(points, x, y, w, h, own = false) {
      const pts = Array.isArray(points) ? points : []; frameBox(x, y, w, h, RULE, 3); box(`course:${x}:${y}`, x, y, w, h, 'picture', 'course'); if (pts.length < 2) return;
      const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]), minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs), sx = w * .82 / Math.max(1, maxX - minX), sz = h * .82 / Math.max(1, maxZ - minZ), scale = Math.min(sx, sz), mx = (minX + maxX) * .5, mz = (minZ + maxZ) * .5, q = pts.map(p => [x + w * .5 + (p[0] - mx) * scale, y + h * .5 + (p[1] - mz) * scale]);
      let last = null; for (const p of q) { if (last) ln(last[0], last[1], p[0], p[1], MAG, 4); last = p; }
      { const a = q[0], b = q[1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l * 14, ny = (a[0] - b[0]) / l * 14; ln(a[0] - nx, a[1] - ny, a[0] + nx, a[1] + ny, WHITE, 5); } // start and finish line
      if (own) { V.frame(X0 + x + w * .5 + (ac.pos.x - mx) * scale, H - Y0 - y - h * .5 - (ac.pos.z - mz) * scale, 1, Math.cos(ac.heading), Math.sin(ac.heading), -1); jet(0, 0, 1.6, CYAN, 3.5); org(X0, Y0); }
    },
    // camera: null = targeting camera, 'helmet' = what the visor shows straight ahead, 0..5 = one of the six cameras in the skin
    cameraPicture(x, y, w, h, caption = '', camera = null) {
      const p = { kind: 'camera', x, y, w, h, camera, caption }, u = eots.material.uniforms; place(eots, x, y, w, h); aimPicture(u, p); blobs(u, x, y, w, h, false, u.uTan.value);
      menuPictures.push(p); drawCameraOverlay(p); box(`camera:${x}:${y}`, x, y, w, h, 'picture', 'camera');
    },
    airframe(x, y, w, h, selected = -1) {
      const k = Math.min(w / 15.7, h / 5.4), ox = x + (w - 15.7 * k) / 2, oy = y + h * .56, P = q => [ox + q[0] * k, oy - q[1] * k];
      const at = (line, s) => { for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i]; if (s <= b[0]) return a[1] + (b[1] - a[1]) * (s - a[0]) / Math.max(1e-6, b[0] - a[0]); } return line[line.length - 1][1]; };
      const tri = (a, b, c) => V.tri(a[0], a[1], b[0], b[1], c[0], c[1]), poly = (pts, c, edge = null) => { const q = pts.map(P); ink(c); for (let i = 2; i < q.length; i++) tri(q[0], q[i - 1], q[i]); if (edge) for (let i = 0; i < q.length; i++) { const n = q[(i + 1) % q.length]; ln(q[i][0], q[i][1], n[0], n[1], edge, 2.5); } };
      const st = [...new Set([...SIDE_TOP, ...SIDE_BOT].map(q => q[0]))].sort((a, b) => a - b), skin = [.045, .06, .068], dark = [.018, .026, .03];
      if (selected >= 0 && selected < 4) { const c = SKIN_CAMERAS[selected], o = P(c), r = h * .42; ink(CYAN, .22); for (let i = 0; i < 12; i++) { const a = (c[2] - 47.5 + i * 95 / 12) * D, b = a + 95 / 12 * D; tri(o, [o[0] + Math.cos(a) * r, o[1] - Math.sin(a) * r], [o[0] + Math.cos(b) * r, o[1] - Math.sin(b) * r]); } }
      poly([[11.75, .9], [13.53, 2.4], [14.82, 2.4], [13.9, .5]], dark, GREY);
      ink(skin); for (let i = 1; i < st.length; i++) { const a = st[i - 1], b = st[i], p = P([a, at(SIDE_TOP, a)]), q = P([b, at(SIDE_TOP, b)]), r = P([b, at(SIDE_BOT, b)]), s = P([a, at(SIDE_BOT, a)]); V.tri(...p, ...q, ...r, .7); V.tri(...p, ...r, ...s, .7); }
      for (const line of [SIDE_TOP, SIDE_BOT]) for (let i = 1; i < line.length; i++) { const a = P(line[i - 1]), b = P(line[i]); ln(a[0], a[1], b[0], b[1], WHITE, 3); }
      { const a = P(SIDE_TOP[SIDE_TOP.length - 1]), b = P(SIDE_BOT[SIDE_BOT.length - 1]); ln(a[0], a[1], b[0], b[1], WHITE, 3); }
      { const c = [[2.25, .6], [2.7, 1.34], [3.3, 1.55], [3.9, 1.52], [4.5, 1.36], [4.9, 1.24], [4.2, .86], [3, .6]]; poly(c, dark, GREY); }
      poly([[4.22, .4], [4.74, .42], [4.8, -.5], [4.5, -.5]], [.02, .03, .03], GREY); poly([[7.1, .3], [12.4, .3], [11.4, .2], [8.2, .2]], dark, GREY); poly([[12.7, .34], [15.7, .3], [14.4, .22], [12.9, .24]], dark, GREY);
      SKIN_CAMERAS.forEach((c, i) => { if (i === 5 && selected !== 5 || i === 4 && selected === 5) return; const o = P(c), on = i === selected, r = on ? 10 : 7; ink(BLACK); V.box(o[0] - r - 4, o[1] - r - 4, 2 * r + 8, 2 * r + 8, r + 4); ink(on ? CYAN : WHITE); if (i === 5) V.circle(o[0], o[1], r, 4); else V.box(o[0] - r, o[1] - r, 2 * r, 2 * r, r); if (on && i > 3) { ink(CYAN); V.circle(o[0], o[1], r + 12, 3); } });
      box(`airframe:${x}:${y}`, x, y, w, h, 'shape');
    },
    pictureButton(id, titleText, description, x, y, w, h, kind, state = '') {
      const small = ctx.cssSize.x < 600, band = small ? 84 : 104, bright = state === 'focus' || state === 'selected', c = state === 'focus' ? WHITE : bright ? CYAN : RULE;
      if (kind === 'map') this.mapPicture(x, y, w, h - band); else if (kind === 'course') this.coursePicture(ctx.modes?.get?.(id)?.outline?.(), x, y, w, h - band); else if (kind === 'camera') this.cameraPicture(x, y, w, h - band); else { fill(x, y, w, h - band, PANEL); frameBox(x + 34, y + 46, w - 68, h - band - 76, DIM, 2); for (let i = 0; i < 5; i++) { const yy = y + 74 + i * 32; ln(x + 48, yy, x + w - 54 - i * 28, yy - 70, i === 2 ? CYAN : DIM, i === 2 ? 3 : 2); } }
      fill(x, y + h - band, w, band, bright ? CYAN : [0.01, .025, .03]);
      const titleSize = small ? 32 : 48, bodySize = small ? 25 : 28, body = String(description);
      rich(titleText, x + 24, y + h - (small ? 48 : 54), titleSize, bright ? BLACK : WHITE, 700);
      rich(body, x + 24, y + h - (small ? 15 : 17), bodySize, bright ? BLACK : WHITE, bright ? 700 : 400);
      frameBox(x, y, w, h, c, state === 'focus' ? 5 : 2); box(`pictureButton:${id}`, x, y, w, h, 'background', id); target(id, x, y, w, h, titleText);
    },
    paging(id, s, x, y, w, page, pages) { T(`${page} / ${pages}`, x, y, 18, GREY); target(id, x, y - 28, w, 42, s); },
    target,
  };
  const menuBackdrop = () => {
    // The menu occupies the first three landscape portals. The fourth portal
    // is rendered by portal(3) below, through the same path as flight.
    const top = ctx.cssSize.x < 600 ? 128 : TOP;
    fill(0, top, ctx.cssSize.x < 600 ? PW : 3 * PW, H - top, BG);
    org(0, 0);
  };
  const layoutCheck = (extra = []) => {
    const errors = [], all = layoutBoxes.concat(extra), hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    const contains = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
    const portrait = ctx.cssSize.x < 600, minY = portrait ? 128 : 0, maxY = H - 20, maxX = portrait ? PW : 3 * PW;
    const enforceArea = menuPage !== 'home';
    for (const b of all) { if (enforceArea && (b.x < 0 || b.y < minY || b.x + b.w > maxX || b.y + b.h > maxY)) errors.push(`outside:${b.id}`); if (b.kind === 'text' && b.textWidth > b.w + .5) errors.push(`text-width:${b.id}`); if (b.kind === 'text' && b.background && !all.some(q => q.id === b.background)) errors.push(`text-background:${b.id}`); if (b.kind === 'target' && !b.disabled && !b.drawn && !all.some(q => q.kind !== 'target' && hit(q, b))) errors.push(`target-undrawn:${b.id}`); }
    const hasContainer = text => all.some(b => (b.kind === 'background' || b.kind === 'shape') && contains(b, text));
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.id === b.id || !hit(a, b)) continue; if (a.kind === 'target' && b.kind === 'target') errors.push(`targets:${a.id}:${b.id}`); if (a.kind === 'text' && b.kind === 'text') errors.push(`texts:${a.id}:${b.id}`); { const t = a.kind === 'text' ? a : b, o = t === a ? b : a; if (t.kind === 'text' && (o.kind === 'mark' || o.kind === 'picture')) errors.push(`text-on-${o.kind}:${t.id}:${o.id}`); if (t.kind === 'text' && menuPage !== 'home' && o.kind === 'target' && !contains(o, t) && !(t.x + t.w * .5 >= o.x && t.x + t.w * .5 <= o.x + o.w && t.y + t.h * .5 >= o.y && t.y + t.h * .5 <= o.y + o.h)) errors.push(`text-target:${t.id}:${o.id}`); } if (a.kind === 'text' && (b.kind === 'background' || b.kind === 'shape') && !contains(b, a) && !hasContainer(a)) errors.push(`text:${a.id}:${b.id}`); if (b.kind === 'text' && (a.kind === 'background' || a.kind === 'shape') && !contains(a, b) && !hasContainer(b)) errors.push(`text:${b.id}:${a.id}`); }
    return errors;
  };
  const tPortalMap = (x, y, w, h) => {
    // Native tactical map renderer, scaled to the portal while retaining its
    // route, range ring, ownship and moving contacts.
    setMap(map1, x, y, w, h, x + w / 2, y + h * .54, 34 * NM / Math.max(100, w * .82));
    mapSymbols(w, h, Math.max(8, w / 31), true); frameBox(x, y, w, h, RULE, 2);
    T('TSD', x + 18, y + 30, 18, CYAN); T('20 NM', x + w - 18, y + 30, 17, GREY, 1);
    const rx = x + w * .5, ry = y + h * .56; ink(WHITE, .55); V.circle(rx, ry, 20 * NM / (34 * NM / Math.max(100, w * .82)), 2); ink(MAG); ln(rx - w * .23, ry + h * .14, rx - w * .04, ry - h * .04, MAG, 4); ln(rx - w * .04, ry - h * .04, rx + w * .17, ry - h * .18, MAG, 4);
  };
  const tPortalCamera = (x, y, w, h) => {
    const u = das.material.uniforms, hd = ac.heading; place(das, x, y, w, h); u.uEye.value.copy(ac.pos); u.uF.value.set(Math.sin(hd), 0, -Math.cos(hd)); u.uR.value.set(Math.cos(hd), 0, Math.sin(hd)); u.uU.value.set(0, 1, 0); u.uTan.value = .3; u.uFrame.value = ctx.frame % 991; u.uPol.value = hmd.polarity === 'black' ? 1 : 0; blobs(u, x, y, w, h, true, 1); frameBox(x, y, w, h, RULE, 2); T('DAS', x + 18, y + 30, 18, CYAN); T(missile ? 'LAUNCH' : 'MWS', x + w - 18, y + 30, 17, missile ? RED : GREEN, 1);
    for (let i = 0; i < 5; i++) { const xx = x + 12 + i * (w - 24) / 4; ln(xx, y + h - 32, xx, y + h - 18, GREY, 2); T(DL[i], xx, y + h - 4, 14, GREY, .5); }
  };
  function renderScene(rt = pcd) { const prev = r3.getRenderTarget(), a = r3.autoClear; r3.autoClear = false; r3.setRenderTarget(rt); r3.render(V.scene, V.cam); r3.setRenderTarget(prev); r3.autoClear = a; }
  function drawMenu() {
    const portrait = ctx.cssSize.x < 600, menuW = portrait ? PW : 3 * PW;
    const frozenTargets = menuDragging ? menuTargets.map(t => ({ ...t })) : null;
    // Clear once, then draw the unchanged strip, the menu scissor, and the
    // live flight portals in separate passes. This keeps menu pixels out of
    // the fourth portal and prevents a live raster from being hidden by a
    // full-display menu fill.
    V.begin(); for (const m of rasters) m.visible = false; textMesh.visible = false; dimU.value = 1 - .5 * ctx.U.uNight.value; u.uHalf.value.set(W / 2, H / 2); u.uOrigin.value.set(W / 2, H / 2); pcd.scissor.set(0, 0, W, H); org(0, 0); fill(0, 0, W, H, BG); V.upload(); renderScene();
    V.begin(); pcd.scissor.set(0, H - TOP, W, TOP); org(0, 0); strip(); V.upload(); renderScene();

    menuTargets.length = 0; layoutBoxes.length = 0; menuPictures.length = 0; richText.length = 0; V.begin(); pcd.scissor.set(0, 0, menuW, H - TOP); org(0, 0); menuBackdrop(); org(0, 0);
    const renderer = menuRenderers.get(menuPage) || menuRenderers.get('home'); if (renderer) renderer(toolkit, { page: menuPage, focus: menuFocus, hover: menuHover, state: ctx.game.state });
    if (frozenTargets) { menuTargets.length = 0; menuTargets.push(...frozenTargets); }
    if (location.search.includes('test')) for (const e of layoutCheck()) console.error(`UI layout ${e}`);
    textCtx.clearRect(0, 0, W, H); textCtx.textBaseline = 'alphabetic'; for (const r of richText) { textCtx.font = `${r.weight} ${r.size}px ${FONT}`; textCtx.fillStyle = cssColor(r.c); textCtx.textAlign = r.align; textCtx.fillText(r.s, r.x, r.y); } textTexture.needsUpdate = true; textMesh.visible = true;
    V.upload(); const rasterOrder = rasters.map(m => m.renderOrder); rasters.forEach(m => { if (m.visible) m.renderOrder = 15; }); renderScene(); rasters.forEach((m, i) => { m.renderOrder = rasterOrder[i]; });

    textMesh.visible = false;
    if (portrait) {
      for (let i = 1; i < 4; i++) { V.begin(); pcd.scissor.set(i * PW, 0, PW, H - TOP); org(0, 0); portal(i); V.upload(); renderScene(); }
    } else {
      const saved = main[3], savedSubs = subs[3]; main[3] = ctx.game.mode === 'run' ? 'FUEL' : 'TSD'; subs[3] = ctx.game.mode === 'run' ? ['ENG', 'FCS'] : ['EFI', 'NAV']; /* the map knows the fjords only */ V.begin(); pcd.scissor.set(3 * PW, 0, PW, H - TOP); portal(3); V.upload(); renderScene(); main[3] = saved; subs[3] = savedSubs;
    }
    // Refresh each picture after the portal pass. The live portal renderer
    // shares map1 and eots with the menu, so a small isolated scissor pass
    // keeps the rasters crisp in their button windows.
    textMesh.visible = false;
    for (const p of menuPictures) {
      V.begin(); for (const m of rasters) m.visible = false; org(0, 0); if (p.kind === 'map') { setMap(map1, p.x, p.y, p.w, p.h, p.ownPixel[0], p.ownPixel[1], p.mpp, p.mapHeading); map1.material.uniforms.uAlt.value = 1e5; map1.visible = true; } else { place(eots, p.x, p.y, p.w, p.h); aimPicture(eots.material.uniforms, p); eots.visible = true; }
      pcd.scissor.set(p.x, H - p.y - p.h, p.w, p.h); V.upload(); renderScene();
      V.begin(); for (const m of rasters) m.visible = false; org(0, 0);
      if (p.kind === 'map') {
        drawMapOverlay(p);
        const ax = p.x + p.w - 42, ay = p.y + p.h - 56; ink(WHITE); ln(ax, ay + 18, ax, ay - 14, WHITE, 2.5); V.tri(ax, ay - 20, ax - 6, ay - 8, ax + 6, ay - 8); T('N', ax, ay + 36, 16, WHITE, .5); frameBox(p.x, p.y, p.w, p.h, RULE, 3);
      } else {
        drawCameraOverlay(p);
      }
      pcd.scissor.set(p.x, H - p.y - p.h, p.w, p.h); V.upload(); renderScene();
    }
    menuDirty = false;
  }

  const u = V.u; function draw(slot) {
    if (takeover && slot === 0) { drawMenu(); return; }
    V.begin(); for (const m of rasters) m.visible = false; textMesh.visible = false; dimU.value = 1 - .5 * ctx.U.uNight.value; let rt = pcd;
    if (slot === 5) { rt = sby; u.uHalf.value.set(256, 256); u.uOrigin.value.set(256, 256); rt.scissor.set(0, 0, 512, 512); standby(); }
    else { u.uHalf.value.set(W / 2, H / 2); u.uOrigin.value.set(W / 2, H / 2); if (slot === 0) { rt.scissor.set(0, H - TOP, W, TOP); strip(); } else { rt.scissor.set((slot - 1) * PW, 0, PW, H - TOP); portal(slot - 1); } }
    V.upload(); const prev = r3.getRenderTarget(), a = r3.autoClear; r3.autoClear = false; r3.setRenderTarget(rt); r3.render(V.scene, V.cam); r3.setRenderTarget(prev); r3.autoClear = a;
  }
  let slot = 0, acc = 0, liveAcc = 0, stale = true, lastState = '';
  return {
    pcd: pcd.texture, pcdTarget: pcd, standby: sby.texture, main, subs,
    pageToolkit: toolkit,
    checkMenuLayout(extra) { return layoutCheck(extra); },
    registerMenuPage(name, render) { if (name && typeof render === 'function') { menuRenderers.set(name, render); menuDirty = true; stale = true; } },
    setMenuPage(name) { if (menuRenderers.has(name) || name === 'home') { menuPage = name; takeover = true; menuDirty = true; stale = true; } },
    releaseMenu() { takeover = false; menuDirty = true; stale = true; },
    menuTargets() { return menuTargets; },
    menuPictures() { return menuPictures; },
    setMenuFocus(id, hover = '') { if (menuFocus !== id || menuHover !== hover) { menuFocus = id; menuHover = hover; menuDirty = true; stale = true; } },
    setMenuDragging(on) { menuDragging = !!on; if (!menuDragging) { menuDirty = true; stale = true; } },
    setPage(i, name) { if (PAGES[name]) { const j = main.indexOf(name); if (j >= 0) main[j] = main[i]; main[i] = name; stale = true; } }, // swaps, so no page is drawn twice
    async bake() { while (!mapReady) { bakeSlice(12); await new Promise(r => setTimeout(r, 0)); } },
    get bakeMs() { return bakeMs; },
    update(dt) {
      if (!mapReady) bakeSlice(stale ? 160 : .7);
      sample(dt);
      const state = ctx.game.state;
      if (state !== lastState) { lastState = state; if (state === 'menu') { menuPage = 'home'; takeover = true; } else if (state === 'paused') { menuPage = 'pause'; takeover = true; } else if (state === 'complete') { menuPage = 'debrief'; takeover = true; } else takeover = false; stale = true; menuDirty = true; }
      if (ctx.view === 'chase') { stale = true; return; }
      if (takeover) { liveAcc += dt; if (stale || menuDirty || liveAcc >= .1) { liveAcc = 0; stale = false; draw(0); } return; }
      if (stale) { stale = false; for (let i = 0; i < 6; i++) draw(i); return; }
      acc += dt; if (acc < 1 / 61) return; acc = Math.min(acc - 1 / 61, 1 / 61); draw(slot); slot = (slot + 1) % 6;
    },
  };
}
