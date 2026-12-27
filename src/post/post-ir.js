// Owner: post. DAS sensor chain: apparent temperature -> optics blur -> statistics -> AGC + local contrast -> detector artefacts -> display video.
// All at half resolution (0.05-0.1 deg per pixel, the class of a 1024 px / 95 deg aperture). Output texture: r = clean video (history), g = video with noise, b = halo.
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';

// Six apertures: a cube turned 45 deg about the wing axis. Body frame: +X right, +Y up, -Z forward.
export const CAMS = `
const float Q=.70710678;
vec3 camAxis(int i){return i==0?vec3(0.,Q,-Q):i==1?vec3(0.,Q,Q):i==2?vec3(-1.,0.,0.):i==3?vec3(1.,0.,0.):i==4?vec3(0.,-Q,-Q):vec3(0.,-Q,Q);}
// returns best and second camera and the angular-ish distance to the seam between them
void pick(vec3 d,out int a,out int b,out float s){float m=-2.,n=-2.;a=0;b=0;for(int i=0;i<6;i++){float k=dot(d,camAxis(i));if(k>m){n=m;b=a;m=k;a=i;}else if(k>n){n=k;b=i;}}s=(m-n)*Q;}
vec2 camUv(vec3 d,int i){vec3 z=camAxis(i),x=i==2||i==3?vec3(0.,Q,Q):vec3(1.,0.,0.),y=cross(z,x);return vec2(dot(d,x),dot(d,y))/max(dot(d,z),.2);}
`;
const OUTV = 'layout(location=0) out vec4 o;';

export function createIR(ctx, shared) {
  const R = ctx.renderer, dummy = shared.black;
  const u = { ...ctx.U, tWD: shared.tWD, tClH: shared.tClH, tCD: shared.tCD, uCl: shared.uCl, uFullIR: { value: 0 }, uTexel: { value: new THREE.Vector2() }, tSrc: { value: dummy } };
  // r = compressed heat, g = its square (local variance), b = sky fraction, a = metering weight (what the pilot can actually see through the jet)
  const mRaw = fsMaterial(OUTV + `uniform sampler2D tWD,tClH,tCD;uniform float uCl,uFullIR;uniform vec2 uTexel;` + COMMON + `
    void main(){float h=0.,sk=0.,m=0.;for(int i=0;i<4;i++){vec2 p=vUv+(vec2(i&1,i>>1)-.5)*1.5*uTexel;vec4 w=textureLod(tWD,p,0.);float t=w.r,s=step(900.,w.g);if(uCl>.5){vec4 c=textureLod(tClH,p,0.);t=t*(1.-c.a)+c.r;s*=1.-c.a;}h+=t;sk+=s;}
    h=clamp(h*.25,0.,16.);sk*=.25;h=h>1.?1.+.32*log2(h):h;m=max(uFullIR,textureLod(tCD,vUv,0.).a);o=vec4(h,h*h,sk,m);}`, u);
  const mDown = fsMaterial(OUTV + `uniform sampler2D tSrc;uniform vec2 uTexel;void main(){vec2 t=uTexel;o=.25*(textureLod(tSrc,vUv+t*vec2(-1.,-1.),0.)+textureLod(tSrc,vUv+t*vec2(1.,-1.),0.)+textureLod(tSrc,vUv+t*vec2(-1.,1.),0.)+textureLod(tSrc,vUv+t,0.));}`, u);
  const uT = { ...ctx.U, tRaw: { value: dummy }, tHalo: { value: dummy }, tLoc: { value: dummy }, tWide: { value: dummy }, tHist: { value: dummy }, tStat: shared.tStat, uInvCk: shared.uInvCk, uSlip: { value: new THREE.Matrix3() }, uProj: shared.uProj, uPrevRel: { value: new THREE.Matrix4() }, uBlack: { value: 0 }, uHistK: { value: 0 }, uFrame: shared.uFrame, uBoost: { value: 0 }, uTx: { value: new THREE.Vector2() } };
  const mTone = fsMaterial(OUTV + `uniform sampler2D tRaw,tHalo,tLoc,tWide,tHist,tStat;uniform mat4 uInvCk,uPrevRel;uniform mat3 uSlip;uniform vec4 uProj;uniform float uBlack,uHistK,uFrame,uBoost;uniform vec2 uTx;` + COMMON + CAMS + `
    vec4 tent(sampler2D t,vec2 p){vec2 s=1./vec2(textureSize(t,0));return .25*(textureLod(t,p+s*vec2(-.5,-.5),0.)+textureLod(t,p+s*vec2(.5,-.5),0.)+textureLod(t,p+s*vec2(-.5,.5),0.)+textureLod(t,p+s*vec2(.5,.5),0.));}
    void main(){
      vec3 v=vec3((vUv*2.-1.)*uProj.xy,-1.);vec3 vs=uSlip*v;vec2 uv=clamp(vs.xy/-vs.z/uProj.xy*.5+.5,vec2(.001),vec2(.999)); // video shows a slightly older head pose
      vec4 q=uInvCk*vec4(vUv*2.-1.,1.,1.);vec3 d=normalize(q.xyz/q.w);
      vec4 st=texelFetch(tStat,ivec2(1,0),0);float lo=st.r,span=max(st.g-st.r,.02);
      vec4 r=textureLod(tRaw,uv,0.);float T=r.r;
      // detector sharpening on the fine scale
      vec4 f=textureLod(tHalo,uv,0.);T+=.45*clamp(T-f.r,-.12,.12);
      vec4 L=tent(tLoc,uv),W=tent(tWide,uv);float sg=sqrt(max(L.g-L.r*L.r,0.)),sw=sqrt(max(W.g-W.r*W.r,0.));
      float g=(T-lo)/span;                                                             // global AGC
      float l=.5+.46*(T-L.r)/(sg*1.35+span*.075),lw=.5+.48*(T-W.r)/(sw*1.7+span*.12);  // two scales of local contrast (plateau equalisation look)
      float me=clamp((st.b-lo)/span,.12,.88);g=g<1.?pow(max(g,0.),clamp(log(.41)/log(me),.65,2.2)):g; // auto gamma: the median of the scene sits at a fixed grey, whatever the horizon and sky do to the range
      float gc=g<.8?g:.8+.11*log(1.+(g-.8)/.11);                                        // shoulder for hot targets
      float ts=sat(T/max(lo+.35*span,.12));gc=mix(gc,max(gc,.40*ts*ts),r.b); // sky below the ground range keeps a gradient instead of clipping
      float x=mix(gc,l,.30)+(lw-.5)*.30;x=mix(x,gc,smoothstep(1.,2.2,g)*.8);
      x=mix(x,gc*.9,r.b*.65);                                                          // clear sky: no local stretch, keep it calm and dark
      float hot=smoothstep(.74,.96,ts);x=max(x,gc+hot*.035);                            // preserve a crisp hot-target core above the halo
      x=max(x,0.);
      // aperture mosaic, fixed to the airframe
      int a,b;float s;pick(d,a,b,s);float w=.5+.5*sat(s/.045);float ga=h11(float(a)*7.3+1.),gb=h11(float(b)*7.3+1.);float gain=mix(gb,ga,w)-.5;x=x*(1.+gain*.10)+gain*.022;
      x*=1.-.05*exp(-s*s/.00012);
      vec2 cu=camUv(d,a)*470.;float fp=(vnoise(cu*vec2(1.,.02)+float(a)*31.)-.5)*.5+(vnoise(cu*.9+float(a)*17.)-.5)*.6;
      if(uBlack>.5)x=1.02-min(x,1.02);
      x=x*(1.+uBoost*.35)+uBoost*.05;
      float hal=max(max(textureLod(tHalo,uv,0.).r,L.r)-max(1.,lo+span*1.25),0.);if(uBlack>.5){x*=exp(-hal*2.5);hal=0.;} // the halo darkens in black-hot
      // short sensor/display persistence: history is only partly reprojected so fast pans smear a little
      vec4 pc=uPrevRel*vec4(v,0.);vec2 pu=pc.xy/max(pc.w,1e-4)*.5+.5;vec2 hu=mix(vUv,pu,.72);float ok=step(max(abs(hu.x-.5),abs(hu.y-.5)),.5)*step(0.,pc.w);
      vec4 hi=textureLod(tHist,hu,0.);x=mix(x,hi.r,uHistK*ok);
      float na=.013+.0022/span;vec2 pp=gl_FragCoord.xy+vec2(uFrame*37.17,uFrame*17.31);float n=(h12(pp)+h12(pp.yx+71.3)-1.);
      o=vec4(x,max(x+n*na+fp*(.011+.0012/span),0.),hal,1.);}`, uT);

  let raw, lv = [], hist = [null, null], idx = 0, fresh = 4; const qLag = new THREE.Quaternion(), qPrev = new THREE.Quaternion(), qi = new THREE.Quaternion(), m4 = new THREE.Matrix4(), proj = new THREE.Matrix4();
  return {
    get texture() { return hist[idx].texture; }, get statsRT() { return lv[4]; }, get raw() { return raw.texture; },
    resize(W, H) {
      raw?.dispose(); hist.forEach(h => h?.dispose()); lv.forEach(l => l.dispose()); const w = Math.max(2, W >> 1), h = Math.max(2, H >> 1);
      raw = makeRT(w, h); hist = [makeRT(w, h), makeRT(w, h)]; lv = []; for (let i = 1; i <= 5; i++) lv.push(makeRT(Math.max(2, w >> i), Math.max(2, h >> i))); fresh = 4; uT.uTx.value.set(1 / w, 1 / h);
    },
    reset() { fresh = 2; },
    render(dt, full, boost) {
      u.uFullIR.value = full; u.uTexel.value.set(1 / ctx.size.x, 1 / ctx.size.y); runPass(R, mRaw, raw);
      let src = raw; for (const l of lv) { u.tSrc.value = src.texture; u.uTexel.value.set(.5 / src.width, .5 / src.height); runPass(R, mDown, l); src = l; } u.tSrc.value = dummy;
      // head/airframe lag: 35 ms, at most 1 degree of slip
      const c = ctx.worldCamera, cq = c.quaternion; if (fresh > 0) { qLag.copy(cq); qPrev.copy(cq); } qLag.slerp(cq, 1 - Math.exp(-dt / .035)); const ang = 2 * Math.acos(Math.min(1, Math.abs(qLag.dot(cq)))); if (ang > .0175) qLag.slerp(cq, 1 - .0175 / ang);
      m4.makeRotationFromQuaternion(qi.copy(cq).invert().multiply(qLag)); uT.uSlip.value.setFromMatrix4(m4);
      m4.makeRotationFromQuaternion(qi.copy(qPrev).invert().multiply(cq)); uT.uPrevRel.value.multiplyMatrices(proj.copy(c.projectionMatrix), m4); qPrev.copy(cq);
      uT.tRaw.value = raw.texture; uT.tHalo.value = lv[1].texture; uT.tLoc.value = lv[3].texture; uT.tWide.value = lv[4].texture; uT.tHist.value = hist[idx].texture; idx ^= 1;
      uT.uBlack.value = ctx.hmd.polarity === 'black' ? 1 : 0; uT.uBoost.value = boost; uT.uHistK.value = fresh > 0 ? 0 : Math.pow(.42, dt * 60); if (fresh > 0) fresh--;
      runPass(R, mTone, hist[idx]);
    },
  };
}
