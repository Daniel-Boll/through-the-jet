// Owner: atmosphere. Contract: export ATMO_GLSL (functions below, plus the uniforms it needs, all stored in ctx.U) and create(ctx)->{update(dt)}.
// Method: Hillaire-style scattering. Transmittance + multiple scattering tables come from atmosphere-model.js (CPU, once). Every time the sun or the camera altitude
// moves, two tiny passes refill ONE atlas texture (uAtmoLUT): the sky view (384x92, full azimuth so sun and moon both fit) and the aerial-perspective source function
// (48 azimuth x 32 elevation x 16 distance slices). atmoApply = analytic RGB extinction + 2 atlas fetches (3 near the horizon), and it converges to the exact sky colour on
// the horizon, so far sea and sky meet without a seam. World is flat: the geometric horizon sits at elevation 0 and the true (dipped) horizon of the sphere is mapped onto it.
// Consumers need only `uniforms:{...ctx.U}`. Samplers used: uAtmoLUT, uCloudShadowTex.
// cloudShadow(wp): R = transmittance of the clouds along the key light for a point at SEA LEVEL (y=0) in the XZ rect uCloudShadowRect (minX, minZ, 1/sizeX, 1/sizeZ). Higher points are
// projected along uKeyDir. uCloudShadowTop = (base, top) altitude over which the shadow fades out. All three are created here with a white default; clouds.js overwrites .value.
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../core/fsq.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { BR, BMS, BME, BO, HAZE, MIE_G, TW, TH, MW, MH, buildModel, sunDir, moonDir } from './atmosphere-model.js';

const f = x => { const s = String(+x.toPrecision(8)); return /[.e]/.test(s) ? s : s + '.'; }, v3 = a => `vec3(${a.map(f).join()})`;
const LW = 768, LH = 128, SKW = 384, SKH = 92, APY = 96, AZ = 48, EL = 32, SL = 16, APMAX = 200;
const E0 = [4.05, 3.95, 3.85], MOON_E = .0125, MOON_TINT = [.8, .95, 1.22], WB = [-.2, .03, .3]; // key irradiance above the atmosphere; full moon as a fraction of the sun (compressed, see contract)

export const ATMO_GLSL = `
uniform vec3 uSunDir,uMoonDir,uKeyDir,uKeyColor;uniform float uNight;
uniform sampler2D uAtmoLUT,uCloudShadowTex;uniform vec4 uCloudShadowRect;uniform vec2 uCloudShadowTop;
uniform vec3 uAtmoCam,uAtmoKey[4],uAtmoSH[9];uniform vec2 uAtmoAz,uAtmoHor;
float atmoU(vec3 d){vec2 q=d.xz/max(length(d.xz),1e-5);float c=clamp(dot(q,uAtmoAz),-1.,1.),a=sqrt(acos(c)*.31830989)*.5;return q.x*uAtmoAz.y-q.y*uAtmoAz.x<0.?.5-a:.5+a;}
vec3 atmoLut(float u,float e){return textureLod(uAtmoLUT,vec2(u*${f(SKW - 1)}+.5,sqrt(e*.63661977)*${f(SKH - 1)}+.5)/vec2(${f(LW)},${f(LH)}),0.).rgb;}
// radiance of the clear sky in direction d (unit, world) seen from the camera; excludes sun disc
vec3 atmoSky(vec3 d){return atmoLut(atmoU(d),asin(clamp(d.y,0.,1.)));}
// irradiance of the key light (sun/moon) arriving at world pos, without shadows
vec3 atmoKeyLight(vec3 wp){float h=wp.y*.001;return mix(mix(mix(uAtmoKey[0],uAtmoKey[1],clamp(h,0.,1.)),uAtmoKey[2],clamp(h*.5-.5,0.,1.)),uAtmoKey[3],clamp((h-3.)/9.,0.,1.));}
// diffuse sky irradiance/PI on normal n (multiply by albedo). Lower hemisphere holds light bounced from the ground.
vec3 atmoAmbient(vec3 n){return max(vec3(0.),uAtmoSH[0]*.282095+.488603*(uAtmoSH[1]*n.y+uAtmoSH[2]*n.z+uAtmoSH[3]*n.x)+1.092548*(uAtmoSH[4]*n.x*n.y+uAtmoSH[5]*n.y*n.z+uAtmoSH[7]*n.x*n.z)+uAtmoSH[6]*(.946176*n.z*n.z-.315392)+uAtmoSH[8]*.546274*(n.x*n.x-n.y*n.y));}
// 0..1 cloud shadow at world pos
float cloudShadow(vec3 wp){float k=1.-smoothstep(uCloudShadowTop.x,uCloudShadowTop.y,wp.y);if(k<=0.)return 1.;vec2 p=(wp.xz-uKeyDir.xz/max(uKeyDir.y,.06)*max(wp.y,0.)-uCloudShadowRect.xy)*uCloudShadowRect.zw,b=abs(p-.5);
  return mix(1.,mix(texture(uCloudShadowTex,p).r,textureLod(uCloudShadowTex,vec2(.5),8.).r,smoothstep(.40,.49,max(b.x,b.y))),k);} // beyond the map: regional mean
// optical depth of the straight path between altitudes h0 and h1 (km) over d km. Exponential density, closed form.
vec3 atmoTau(float h0,float h1,float d){vec2 H=vec2(8.,1.2),x=(h1-h0)/H,e=exp(-h0/H);vec2 a=vec2(abs(x.x)<.01?1.-.5*x.x:(1.-exp(-x.x))/x.x,abs(x.y)<.01?1.-.5*x.y:(1.-exp(-x.y))/x.y)*e;return ${v3(BR)}*(a.x*d)+${f(BME)}*(a.y*d);}
// aerial perspective: extinction + in-scatter between the camera and world pos
vec3 atmoApply(vec3 c,vec3 wp){vec3 r=wp-uAtmoCam;float d=max(length(r),.01);r/=d;d*=.001;float u=atmoU(r);
  vec3 T=exp(-atmoTau(max(uAtmoCam.y*.001,0.),max(wp.y*.001,0.),d));
  float w=min(sqrt(d*${f(1 / APMAX)}),1.)*${f(SL - 1)},i=min(floor(w),${f(SL - 2)});vec2 p=vec2(u*${f(AZ - 1)}+.5,(.5+.5*sign(r.y)*sqrt(abs(r.y)))*${f(EL - 1)}+${f(APY + .5)});
  vec3 S=mix(textureLod(uAtmoLUT,vec2(p.x+i*${f(AZ)},p.y)/vec2(${f(LW)},${f(LH)}),0.).rgb,textureLod(uAtmoLUT,vec2(p.x+(i+1.)*${f(AZ)},p.y)/vec2(${f(LW)},${f(LH)}),0.).rgb,w-i);
  if(d>uAtmoHor.x){float k=smoothstep(uAtmoHor.x,uAtmoHor.y,d)*smoothstep(900.,250.,wp.y);S=mix(S,atmoLut(u,0.),k);T*=1.-k;}
  return mix(S,c,T);}
// --- infrared. Air: .43 at sea level, colder with altitude. Water vapour (2.5 km scale height) dominates the path.
float heatHorizon(){return max(.43-.0000175*max(uAtmoCam.y,0.),.2);}
// infrared counterpart: attenuates heat toward the path temperature. rel = camera-relative position
float heatApply(float heat,vec3 rel){float d=length(rel)*.001,h0=max(uAtmoCam.y*.001,0.),h1=max(h0+rel.y*.001,0.),x=(h1-h0)*.4,a=(abs(x)<.01?1.-.5*x:(1.-exp(-x))/x)*exp(-.4*h0);
  float t=exp(-.036*a*d),k=smoothstep(uAtmoHor.x,uAtmoHor.y,d)*smoothstep(.9,.25,h1);return mix(mix(max(.43-.024*mix(h0,h1,.6),.1),heatHorizon(),k),heat,t*(1.-k));}
// infrared sky: air temperature on the horizon, near black overhead; the warm band gets thinner with altitude
float heatSky(vec3 d){float w=exp(-max(uAtmoCam.y,0.)*.0003);return mix(.015+.03*w,heatHorizon(),pow(1.-clamp(d.y,0.,1.),mix(15.,5.5,w)));}
`;

// --- GPU passes that fill the atlas
const MARCH = `
const float RG=6360.,RT=6460.,H2=(RT-RG)*(RT+RG);const vec3 BR=${v3(BR)},BO=${v3(BO)};const float BMS=${f(BMS)},BME=${f(BME)};
uniform sampler2D tTrans,tMS;uniform float uH;uniform vec3 uLd[2],uLe[2],uBase;uniform vec2 uAz;
float rho2(float h){return h*(2.*RG+h);}
float tTop(float h,float mu){float b=(RG+h)*mu;return -b+sqrt(max(0.,b*b+H2-rho2(h)));}
vec2 sub(vec2 uv,vec2 r){return (clamp(uv,0.,1.)*(r-1.)+.5)/r;}
vec3 sunT(float h,float mu){float rho=sqrt(max(0.,rho2(h))),a=RT-RG-h,b=rho+sqrt(H2);return textureLod(tTrans,sub(vec2((tTop(h,mu)-a)/(b-a),rho/sqrt(H2)),vec2(${f(TW)},${f(TH)})),0.).rgb*smoothstep(-.0047,.0047,mu+rho/(RG+h));}
float phR(float c){return 3./(16.*PI)*(1.+c*c);}
float phM(float c){const float g=${f(MIE_G)};return (1.-g*g)/(4.*PI*pow(max(1e-4,1.+g*g-2.*g*c),1.5));}
// sph: spherical earth (sky) or flat layers (aerial perspective, matches the flat world and the analytic extinction in atmoTau)
void march(vec3 d,float tMax,int N,bool sph,out vec3 L,out vec3 T){float r0=RG+uH;vec2 c=vec2(dot(d,uLd[0]),dot(d,uLd[1]));vec3 P0=uLe[0]*phR(c.x),P1=uLe[1]*phR(c.y),M0=uLe[0]*phM(c.x),M1=uLe[1]*phM(c.y);
  L=vec3(0.);T=vec3(1.);float pv=0.;
  for(int i=0;i<N;i++){float a=(float(i)+1.)/float(N),t1=tMax*a*a,dt=t1-pv,t=pv+.3*dt;pv=t1;
    float k=rho2(uH)+2.*r0*d.y*t+t*t,h=sph?max(0.,k/(sqrt(RG*RG+k)+RG)):max(0.,uH+d.y*t);vec2 m=(r0*vec2(uLd[0].y,uLd[1].y)+t*c)/(RG+h);
    vec3 sR=BR*exp(-h/8.);float dM=exp(-h/1.2),sM=BMS*dM;vec3 e=sR+BME*dM+(sph?BO*max(0.,1.-abs(h-25.)/15.):vec3(0.)),st=exp(-e*dt),w=T*(1.-st)/max(e,1e-7);float hv=sqrt(h*.01);
    vec3 s=vec3(0.);
    if(uLe[0].g>0.)s+=sunT(h,m.x)*(sR*P0+sM*M0)+textureLod(tMS,sub(vec2(m.x*.5+.5,hv),vec2(${f(MW)},${f(MH)})),0.).rgb*(sR+sM)*uLe[0];
    if(uLe[1].g>0.)s+=sunT(h,m.y)*(sR*P1+sM*M1)+textureLod(tMS,sub(vec2(m.y*.5+.5,hv),vec2(${f(MW)},${f(MH)})),0.).rgb*(sR+sM)*uLe[1];
    L+=w*s;T*=st;}}
vec3 dirOf(float u,float y){float x=2.*u-1.,a=x*abs(x)*PI,s=sqrt(max(0.,1.-y*y));return vec3(s*(uAz.x*cos(a)+uAz.y*sin(a)),y,s*(uAz.y*cos(a)-uAz.x*sin(a)));}
layout(location=0) out vec4 o;`;
const SKY_FS = COMMON + MARCH + `void main(){vec2 q=(gl_FragCoord.xy-.5)/vec2(${f(SKW - 1)},${f(SKH - 1)});q=clamp(q,0.,1.);float dip=acos(clamp(RG/(RG+uH),0.,1.)),e=q.y*q.y*PI*.5;
  float el=min(e-dip*.998*exp(-e/(dip*.6+1e-4)),PI*.5);vec3 d=dirOf(q.x,sin(el)),L,T;march(d,tTop(uH,d.y),36,true,L,T);
  L+=uBase/max(sin(e),.18);o=vec4(min(L,vec3(6e4)),1.);}`; // uBase: airglow, brighter toward the horizon
const AP_FS = COMMON + MARCH + `void main(){vec2 p=gl_FragCoord.xy-vec2(.5,${f(APY + .5)});float s=floor((p.x+.5)/${f(AZ)});p.x-=s*${f(AZ)};vec2 q=p/vec2(${f(AZ - 1)},${f(EL - 1)});
  float y=2.*q.y-1.;y*=abs(y);float w=max(s,.35)/${f(SL - 1)};vec3 d=dirOf(q.x,y),L,T;march(d,w*w*${f(APMAX)},14,false,L,T);o=vec4(L/max(1.-T,vec3(1e-6)),1.);}`;

const DISC = `
float cr(vec2 p){float r=0.;for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 c=floor(p)+vec2(i,j),h=h22(c+7.);float s=mix(.12,.5,h.x*h.x),q=length(p-c-h)/s;r+=smoothstep(1.25,.95,q)*(smoothstep(.5,1.,q)*1.6-.55)*s;}return r;}
// moon: q = disc coordinates (-1..1). Nearly flat full disc (regolith does not darken at the limb), maria, a few craters, gibbous terminator.
vec3 moonDisc(vec2 q,float r2){float z=sqrt(max(0.,1.-r2));vec3 n=vec3(q,z);vec2 s=q*(1.+.18*r2);float m=smoothstep(.42,.62,fbm(s*1.7+vec2(3.1,8.4),4)+.12*smoothstep(.9,.1,length(s-vec2(-.35,.3)))-.1*smoothstep(-.1,-.9,s.y));
  float a=mix(1.,.5,m)*(.9+.22*fbm(s*7.,3))+cr(s*3.3)*.12+cr(s*8.+3.)*.07;a+=.35*smoothstep(.12,.0,length(s-vec2(.1,-.68)));vec3 l=normalize(vec3(.52,.2,.83));float mu=dot(n,l);
  return vec3(1.,.97,.9)*a*smoothstep(-.02,.1,mu)*(mu/(max(mu,0.)+z+.08))*1.9+vec3(.004,.006,.01);}
`;
const SKY_MAIN = `
uniform mat4 uInvViewProj;uniform float uPix,uStars,uRot;uniform vec3 uSunDisc,uMoonDisc;uniform mat3 uMoonB;
mat3 rotZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
vec3 starLayer(vec3 d,float N,float dens,float mag,float seed){vec3 a=abs(d);float m=max(a.x,max(a.y,a.z));vec2 uv;float fc;
  if(m==a.x){uv=d.yz/d.x;fc=d.x>0.?0.:1.;}else if(m==a.y){uv=d.xz/d.y;fc=d.y>0.?2.:3.;}else{uv=d.xy/d.z;fc=d.z>0.?4.:5.;}
  uv=(uv*.5+.5)*N;vec2 c=floor(uv),h=h22(c+fc*131.7+seed);float r=h12(c*1.31+fc*57.+seed*3.);if(r>dens)return vec3(0.);
  vec2 q=(uv-c-(.22+.56*h))*(2./N)*m*vec2(1.);q/=uPix*.88;float b=h12(c+seed*7.+fc*19.);b=mag*(pow(b,22.)+.06*b*b*b+.012);float t=h12(c+91.+seed);
  return mix(vec3(1.,.78,.58),mix(vec3(1.),vec3(.68,.8,1.),sat(t*2.-1.)),sat(t*2.))*(b*exp(-dot(q,q)*1.1));}
void main(){vec4 p=uInvViewProj*vec4(vUv,1.,1.);vec3 d=normalize(p.xyz/p.w);vec3 c=atmoSky(d);float hs=heatSky(d);
  vec3 ext=exp(-atmoTau(max(uAtmoCam.y*.001,0.),60.,60./max(d.y+.02,.03)));
  if(uStars>0.&&d.y>-.01){vec3 s=rotZ(.9)*vec3(d.x*cos(uRot)-d.z*sin(uRot),d.y,d.x*sin(uRot)+d.z*cos(uRot));
    float b=asin(clamp(dot(s,normalize(vec3(.42,-.35,.84))),-1.,1.)),l=atan(s.y,s.x);vec2 g=vec2(l*3.,b*7.);float n=fbm(g*1.3+4.,5),band=exp(-b*b*(26.-10.*sin(l+1.)))*(.55+.45*sin(l*1.+.6)),rift=smoothstep(.42,.7,fbm(g*vec2(1.1,2.1)+9.,4)+.16*exp(-b*b*160.));
    vec3 mw=mix(vec3(.75,.85,1.1),vec3(1.1,.95,.8),exp(-b*b*70.))*band*(.35+1.3*n*n*2.)*(1.-.78*rift);
    vec3 st=starLayer(s,46.,.30,.36,1.)+starLayer(s,120.,.24+.5*band,.055,5.)+starLayer(s,230.,.12+.8*band*(1.-rift),.015,11.);
    c+=(st+mw*.00125)*ext*uStars*smoothstep(-.01,.05,d.y);}
  // sun: limb darkened, anti-aliased; brightness is far above display white so bloom and glare in post.js take over
  float sa=acos(clamp(dot(d,uSunDir),-1.,1.));const float SR=.0052;if(sa<SR*1.5&&d.y>-.004){float r=sa/SR,l=1.-.62*(1.-sqrt(max(0.,1.-r*r)));float k=smoothstep(SR+uPix*.7,SR-uPix*.7,sa)*smoothstep(-.0012,.0012,d.y);c+=uSunDisc*l*k;hs=mix(hs,3.,k);}
  if(uMoonDisc.g>0.){vec3 m=d*uMoonB;if(m.z>.8&&d.y>-.004)c+=uMoonDisc*(.030*exp(-length(m.xy)*70.)+.007*exp(-length(m.xy)*14.))*vec3(.85,.95,1.1);const float MR=.0078;if(m.z>.99){vec2 q=m.xy/m.z/MR;float r=length(q),k=smoothstep(1.+uPix*.7/MR,1.-uPix*.7/MR,r)*smoothstep(-.0012,.0012,d.y);if(k>0.){c+=uMoonDisc*moonDisc(q,min(r*r,1.))*ext/max(ext.g,.2)*k;hs=mix(hs,.33,k);}}}
  oColor=vec4(min(c,vec3(3e4)),1.);oData=vec4(hs,1000.,0.,1.);}`;

// Equirectangular environment for PMREM: sky plus a hazy ground. uTub darkens the lower half for the cockpit, whose tub blocks most of that light.
const ENV_FS = COMMON + ATMO_GLSL + `layout(location=0) out vec4 o;uniform vec3 uGround;uniform float uTub,uCover;void main(){float a=(vUv.x-.5)*2.*PI,e=(vUv.y-.5)*PI;vec3 d=vec3(cos(e)*cos(a),sin(e),cos(e)*sin(a));
  vec3 s=min(atmoSky(d),vec3(8.)*max(uKeyColor.g,.003)),g=mix(uGround,atmoLut(atmoU(d),0.),exp(min(d.y,0.)*7.));
  // soft cloud masses give reflections something to show; brightness from the key light and sky
  float n=fbm(d.xz/(abs(d.y)+.22)*1.6+3.,4),cl=smoothstep(.62-uCover*.45,.95-uCover*.35,n)*smoothstep(.02,.2,d.y);vec3 cc=(uKeyColor*.2+atmoAmbient(vec3(0.,1.,0.))*.7);s=mix(s,cc,cl*.6);
  vec3 c=mix(g*uTub,s,smoothstep(-.03,.02,d.y));o=vec4(c,1.);}`;

export function create(ctx) {
  const U = ctx.U, R = ctx.renderer, model = buildModel(), hf = THREE.DataUtils.toHalfFloat, V3 = THREE.Vector3;
  const tab = (a, w, h) => { const t = new THREE.DataTexture(Uint16Array.from(a, hf), w, h, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  const tTrans = tab(model.trans, TW, TH), tMS = tab(model.ms, MW, MH), lut = makeRT(LW, LH);
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
  U.uAtmoLUT = { value: lut.texture }; U.uAtmoCam = U.uCamPos; U.uAtmoAz = { value: new THREE.Vector2(1, 0) }; U.uAtmoHor = { value: new THREE.Vector2(50, 190) };
  U.uAtmoKey = { value: [new V3(), new V3(), new V3(), new V3()] }; U.uAtmoSH = { value: Array.from({ length: 9 }, () => new V3()) };
  U.uCloudShadowTex ||= { value: white }; U.uCloudShadowRect ||= { value: new THREE.Vector4(-48000, -48000, 1 / 96000, 1 / 96000) }; U.uCloudShadowTop ||= { value: new THREE.Vector2(1600, 3400) };

  const uM = { tTrans: { value: tTrans }, tMS: { value: tMS }, uH: { value: 1 }, uLd: { value: [U.uSunDir.value, U.uMoonDir.value] }, uLe: { value: [new V3(), new V3()] }, uBase: { value: new V3() }, uAz: U.uAtmoAz };
  const mSky = fsMaterial(SKY_FS, uM), mAP = fsMaterial(AP_FS, uM);
  const uS = { ...U, uPix: { value: .001 }, uStars: { value: 0 }, uRot: { value: 0 }, uSunDisc: { value: new V3() }, uMoonDisc: { value: new V3() }, uMoonB: { value: new THREE.Matrix3() } };
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, uniforms: uS,
    vertexShader: `out vec2 vUv;void main(){vUv=position.xy;gl_Position=vec4(position.xy,1.,1.);}`, fragmentShader: PRECISION + 'in vec2 vUv;' + OUT + COMMON + ATMO_GLSL + DISC + SKY_MAIN });
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const sky = new THREE.Mesh(geo, mat); sky.frustumCulled = false; sky.renderOrder = 1000; ctx.worldScene.add(sky);

  // Lights: the two scenes share the key light. cockpit light direction is set in BODY frame by main.js from uKeyDir. Sky light comes from the environment maps.
  ctx.worldSun = new THREE.DirectionalLight(0xffffff, 1); ctx.worldScene.add(ctx.worldSun, ctx.worldSun.target);
  ctx.cockpitSun = new THREE.DirectionalLight(0xffffff, 1); ctx.cockpitScene.add(ctx.cockpitSun, ctx.cockpitSun.target);
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); ctx.cockpitScene.add(fill); // light bounced around inside the canopy

  const pm = new THREE.PMREMGenerator(R), eqW = makeRT(512, 256), eqC = makeRT(512, 256); for (const e of [eqW, eqC]) { e.texture.mapping = THREE.EquirectangularReflectionMapping; e.texture.wrapS = THREE.RepeatWrapping; }
  const uE = { ...U, uGround: { value: new V3(.05, .06, .05) }, uTub: { value: 1 }, uCover: { value: .4 } }, mEnv = fsMaterial(ENV_FS, uE);
  let pmW = null, pmC = null;
  const envPass = which => {
    uE.uTub.value = which ? .3 : 1; uE.uCover.value = ctx.env.cloudCover; const eq = which ? eqC : eqW; runPass(R, mEnv, eq);
    const rt = R.getRenderTarget(); if (which) { pmC = pm.fromEquirectangular(eq.texture, pmC); ctx.cockpitScene.environment = pmC.texture; } else { pmW = pm.fromEquirectangular(eq.texture, pmW); ctx.worldScene.environment = pmW.texture; } R.setRenderTarget(rt);
  };
  const smooth = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp, D = Math.PI / 180;
  const sE = [0, 0, 0], mE = [0, 0, 0], base = [0, 0, 0], tA = [0, 0, 0], keyH = [0, 0, 0], gOut = [0, 0, 0], ALB = [.075, .085, .08], lights = [{ dir: U.uSunDir.value, e: sE }, { dir: U.uMoonDir.value, e: mE }], KH = [0.001, 1, 3, 12];
  const sunC = new V3(), ax = new V3(), ay = new V3(), up = new V3(0, 1, 0), kc = new V3(), lastSun = new V3(9, 9, 9); let lastH = -1, lastEnvSun = new V3(9, 9, 9), lastEnvH = -1, lastCover = -1, envT = 0, envQ = 0, shade = 1;

  function solar() { // everything that depends on time of day only
    const s = sunDir(ctx.env.tod, U.uSunDir.value, ctx.env.sunAzimuth), m = moonDir(ctx.env.tod, U.uMoonDir.value), el = Math.asin(s.y) / D;
    U.uNight.value = smooth(-s.y, -.02, .18);
    const dusk = 1 + 2.2 * smooth(-el, 1, 6), mk = MOON_E * smooth(-el, 3.8, 9) * smooth(m.y, -.02, .1), on = el > -16 ? 1 : 0, wb = smooth(-el, -7, 1.5); // twilight is lifted a little to sit above the compressed moonlight
    for (let c = 0; c < 3; c++) { sE[c] = E0[c] * (1 + wb * WB[c]) * dusk * on * smooth(el, -16, -12); mE[c] = E0[c] * mk * MOON_TINT[c]; }
    const n = smooth(-el, 5, 13); base[0] = .000075 * n; base[1] = .00011 * n; base[2] = .000125 * n;
    const moonKey = el < -4.1, src = moonKey ? m : s, e = moonKey ? mE : sE; U.uKeyDir.value.copy(src); if (src.y < .012) { U.uKeyDir.value.y = .012; U.uKeyDir.value.normalize(); } // grazing light still needs a usable shadow direction
    for (let i = 0; i < 4; i++) { model.sunT(KH[i], src.y, tA); const kf = moonKey ? 1 : smooth(el, -4.1, -2.5) / dusk; U.uAtmoKey.value[i].set(tA[0] * e[0] * kf, tA[1] * e[1] * kf, tA[2] * e[2] * kf); }
    for (const k of U.uAtmoKey.value) { const l = (k.x * .3 + k.y * .59 + k.z * .11) * .24; k.multiplyScalar(.76); k.x += l; k.y += l; k.z += l; } const k0 = U.uAtmoKey.value[0]; U.uKeyColor.value.setRGB(k0.x, k0.y, k0.z); const mu = Math.max(src.y, 0); keyH[0] = k0.x * mu; keyH[1] = k0.y * mu; keyH[2] = k0.z * mu;
    model.ambient(lights, base, ALB, keyH, U.uAtmoSH.value, gOut); uE.uGround.value.fromArray(gOut);
    const hl = Math.hypot(s.x, s.z) || 1; U.uAtmoAz.value.set(s.x / hl, s.z / hl);
    uM.uLe.value[0].fromArray(sE); uM.uLe.value[1].fromArray(mE); uM.uBase.value.fromArray(base);
    uS.uStars.value = smooth(-el, 5, 12); uS.uRot.value = ctx.env.tod / 24 * Math.PI * 2;
    const mo = .05 * smooth(-el, -4, 9) + .06 * smooth(el, -9, 2) * smooth(-el, -12, 4); uS.uMoonDisc.value.set(mo, mo, mo).multiplyScalar(smooth(m.y, -.02, .01));
    ax.crossVectors(up, m).normalize(); ay.crossVectors(m, ax); uS.uMoonB.value.set(ax.x, ay.x, m.x, ax.y, ay.y, m.y, ax.z, ay.z, m.z);
  }
  const keyAt = (h, out) => { const k = U.uAtmoKey.value; out.lerpVectors(k[0], k[1], Math.min(h, 1)); out.lerp(k[2], Math.min(1, Math.max(0, h * .5 - .5))); return out.lerp(k[3], Math.min(1, Math.max(0, (h - 3) / 9))); };

  function update(dt = 0) {
    const h = Math.max(1, U.uCamPos.value.y) * .001; sunDir(ctx.env.tod, ax, ctx.env.sunAzimuth); const moved = ax.distanceToSquared(lastSun) > 1e-9;
    if (moved) { lastSun.copy(ax); solar(); }
    if (moved || Math.abs(h - lastH) > .002 + lastH * .003) {
      lastH = h; uM.uH.value = h; const hd = Math.min(190, Math.max(14, 112.9 * Math.sqrt(h))); U.uAtmoHor.value.set(hd * .3, hd); model.sunT(h, U.uSunDir.value.y, tA); sunC.set(tA[0] * E0[0], tA[1] * E0[1], tA[2] * E0[2]); uS.uSunDisc.value.set(tA[0], tA[1], tA[2]).multiplyScalar(1100); // sun colour seen from the camera
      lut.viewport.set(0, 0, SKW, SKH); lut.scissor.set(0, 0, SKW, SKH); lut.scissorTest = true; runPass(R, mSky, lut);
      lut.viewport.set(0, APY, LW, EL); lut.scissor.set(0, APY, LW, EL); runPass(R, mAP, lut);
    }
    // environment maps: at most one PMREM per frame and one pair per 0.25 s while scrubbing
    envT += dt; if (!envQ && (pmW === null || (envT > .25 && (lastEnvSun.distanceToSquared(lastSun) > 1e-5 || Math.abs(h - lastEnvH) > .3 + lastEnvH * .15 || Math.abs(ctx.env.cloudCover - lastCover) > .04)))) { envQ = 2; envT = 0; lastEnvSun.copy(lastSun); lastEnvH = h; lastCover = ctx.env.cloudCover; }
    if (envQ === 2) { envPass(1); envQ = 1; if (dt === 0) { envPass(0); envQ = 0; } } else if (envQ === 1) { envPass(0); envQ = 0; }
    uS.uPix.value = 2 * Math.tan(ctx.worldCamera.fov * D * .5) / Math.max(1, ctx.size.y);
    keyAt(h, kc); ctx.worldSun.color.setRGB(kc.x, kc.y, kc.z); ctx.worldSun.intensity = 1;
    const cl = ctx.sys.clouds?.densityAt?.(ctx.ac.pos) || 0; shade += (1 - .85 * Math.min(1, cl * 1.5) - shade) * Math.min(1, dt * 5); // inside cloud the sun becomes a diffuse glow
    ctx.cockpitSun.color.setRGB(kc.x * .9, kc.y * .86, kc.z * .78); ctx.cockpitSun.intensity = shade; // canopy acrylic is slightly gold
    const sh = U.uAtmoSH.value; const bn = .02 * shade; fill.color.setRGB(sh[0].x + kc.x * bn, sh[0].y + kc.y * bn, sh[0].z + kc.z * bn); fill.groundColor.copy(fill.color); fill.intensity = 1.6 + (1 - shade) * .6;
    ctx.worldScene.environmentIntensity = 1; ctx.cockpitScene.environmentIntensity = 1.35 + (1 - shade) * .4;
  }
  return { update, model, lut, sunColor: sunC };
}
