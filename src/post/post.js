// Owner: post. Contract: create(ctx)->{update(dt), render({world, clouds, cockpit, hmd}), resize(w,h)}. Produces the final frame on screen (render target null).
// Frame: [IR chain, only while DAS shows] -> half-res HDR composite -> bloom pyramid -> 4x1 statistics (exposure, IR AGC, sun visibility, night gain) ->
//        full-res composite + AgX + grade (display referred) -> edge cleanup, sharpening, symbology, eye effects, dither -> canvas.
// Also owns ctx.hmd.reveal (0..1) and emits 'dasReveal' {on}. Reads optional ctx.fade (0..1 to black) and ctx.expo = {bias, min, max, blur} (game modes: exposure multiplier and clamps, speed blur scale). ctx.dasVideo = Texture of the live DAS video (g channel) while it runs.
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
import { createIR } from './post-ir.js';
import { create as createLighting, LIGHT_GLSL } from './lighting.js';

const OUTV = 'layout(location=0) out vec4 o;', D = Math.PI / 180, LEVELS = 6;
// The dissolve is a wave that starts on the structure under the line of sight and travels through the real 3D shape of the cockpit (reconstructed from the distance
// buffer), so it bends over surfaces and breaks at depth steps instead of drawing a circle on the screen. Wave coordinate = log2(1 + 1.3 * metres), which lets it
// cross the tub first and run out along the wings last. m = 1: jet is transparent here. e = leading line, tr = glow of structure near the wave.
const FRONT = `
uniform vec3 uOrgOn,uOrgOff;uniform vec4 uFront; // x opening front, y closing front (<0 unused), z softness, w light
void front(vec3 d,vec3 n,float dist,out float m,out float e,out float tr){
  vec3 P=d*min(dist,14.);float b=(1.-n.z)*.05,s=uFront.z,x=uFront.x-log2(1.+1.3*length(P-uOrgOn))-b,y=uFront.y-log2(1.+1.3*length(P-uOrgOff))-b;
  m=smoothstep(0.,s,x)*(1.-smoothstep(-s,0.,y));float q=uFront.y>=0.?y:x;
  float fw=clamp(fwidth(x),.0008,.03)*1.5;e=exp(-q*q/(fw*fw))*uFront.w;tr=(q>0.?exp(-q*4.5):exp(q*14.))*uFront.w;}
`;
// Symbology and video live in the helmet display field.
const FIELD = `uniform vec4 uProj;uniform float uReal;float field(vec2 uv){if(uReal<.5)return 1.;vec2 a=abs(atan((uv*2.-1.)*uProj.xy))*57.29578;vec2 q=a-vec2(20.,15.)+3.;float r=length(max(q,0.))+min(max(q.x,q.y),0.)-3.;return smoothstep(.25,-1.1,r);}`;

export function create(ctx) {
  const R = ctx.renderer, black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); black.needsUpdate = true;
  const T = () => ({ value: black }), F = (x = 0) => ({ value: x }), V = (n, ...a) => ({ value: new THREE['Vector' + n](...a) });
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1), clear = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); white.needsUpdate = clear.needsUpdate = true;
  const S = { tAO: { value: white }, tVol: { value: clear }, black, tW: T(), tWD: T(), tC: T(), tCD: T(), tH: T(), tCl: T(), tClH: T(), tStat: T(), tIR: T(), tBloom: T(), uCl: F(), uCk: F(), uInvCk: { value: new THREE.Matrix4() }, uInvW: { value: new THREE.Matrix4() }, uProj: V(4, 1, 1, 1, 1), uFrame: F(),
    uOrgOn: V(3, 0, 0, -1), uOrgOff: V(3, 0, 0, -1), uFront: V(4), uReal: F(), uFullIR: F(), uReveal: F() };
  const ir = createIR(ctx, S), light = createLighting(ctx, S), U = { ...ctx.U, ...S };

  // --- half-res scene for bloom and metering
  const mHalf = fsMaterial(OUTV + `uniform sampler2D tW,tC,tCD,tCl;uniform float uCl,uCk,uReveal,uFullIR;uniform mat4 uInvCk;` + COMMON + LIGHT_GLSL + FRONT + FIELD + `
    void main(){vec3 w=litWorld(vUv);float mw=luma(w),mt=-1.;
    if(uCk>.5){vec4 c=litCockpit(vUv);float m=0.,e,t;if(uReveal>0.){vec4 q=uInvCk*vec4(vUv*2.-1.,1.,1.);vec4 g=textureLod(tCD,vUv,0.);front(normalize(q.xyz/q.w),vec3(0.,0.,1.),g.w>.05?g.z/g.w:1.2,m,e,t);m*=field(vUv);mt=m*max(c.a,uFullIR);}w=w*(1.-c.a)*(1.-m*uFullIR)+c.rgb*(1.-(.95+.03*uFullIR)*m);}
    w=clamp(w,vec3(0.),vec3(2e4));o=vec4(w,min(mix(luma(w),mw,max(mt,0.)),50.));}`, U); // a = metering luminance: behind a dissolved jet the eye stays adapted to the outside world
  const uB = { tSrc: T(), tAdd: T(), uTexel: V(2), uFirst: F(), uMix: F(.6) };
  const mDown = fsMaterial(OUTV + `uniform sampler2D tSrc;uniform vec2 uTexel;uniform float uFirst;
    float al=0.;vec3 s(float x,float y){vec4 v=textureLod(tSrc,vUv+vec2(x,y)*uTexel,0.);al+=v.a;return v.rgb;}float w(vec3 c){return 1./(1.+uFirst*max(c.r,max(c.g,c.b)));}
    void main(){vec3 a=s(-2.,2.),b=s(0.,2.),c=s(2.,2.),d=s(-2.,0.),e=s(0.,0.),f=s(2.,0.),g=s(-2.,-2.),h=s(0.,-2.),i=s(2.,-2.),j=s(-1.,1.),k=s(1.,1.),l=s(-1.,-1.),m=s(1.,-1.);
    vec3 q0=(j+k+l+m)*.25,q1=(a+b+d+e)*.25,q2=(b+c+e+f)*.25,q3=(d+e+g+h)*.25,q4=(e+f+h+i)*.25;float w0=.5*w(q0),w1=.125*w(q1),w2=.125*w(q2),w3=.125*w(q3),w4=.125*w(q4);
    o=vec4((q0*w0+q1*w1+q2*w2+q3*w3+q4*w4)/(w0+w1+w2+w3+w4),al/13.);}`, uB);
  const mUp = fsMaterial(OUTV + `uniform sampler2D tSrc,tAdd;uniform vec2 uTexel;uniform float uMix;
    void main(){vec2 t=uTexel;vec3 c=textureLod(tSrc,vUv,0.).rgb*4.;c+=2.*(textureLod(tSrc,vUv+vec2(t.x,0.),0.).rgb+textureLod(tSrc,vUv-vec2(t.x,0.),0.).rgb+textureLod(tSrc,vUv+vec2(0.,t.y),0.).rgb+textureLod(tSrc,vUv-vec2(0.,t.y),0.).rgb);
    c+=textureLod(tSrc,vUv+t,0.).rgb+textureLod(tSrc,vUv-t,0.).rgb+textureLod(tSrc,vUv+vec2(t.x,-t.y),0.).rgb+textureLod(tSrc,vUv+vec2(-t.x,t.y),0.).rgb;o=vec4(mix(textureLod(tAdd,vUv,0.).rgb,c/16.,uMix),1.);}`, uB);

  // --- statistics. x=0 exposure (E, avg luminance, avg world luminance), x=1 IR range (lo, hi, median), x=2 sun visibility
  const uSt = { ...U, tLum: T(), tPrev: T(), tHeat: T(), uDt: F(.016), uSnap: F(1), uSnapIR: F(1), uSunUv: V(3), uGrid: V(4), uExpo: V(3, 1, .22, 140) };
  const mStat = fsMaterial(OUTV + `uniform sampler2D tLum,tPrev,tHeat,tWD,tC,tCl;uniform float uDt,uSnap,uSnapIR,uCl,uCk;uniform vec3 uSunUv,uExpo;uniform vec4 uGrid;uniform vec2 uRes;` + COMMON + `
    void main(){int px=int(gl_FragCoord.x);vec4 P=texelFetch(tPrev,ivec2(px,0),0);
    if(px==0){float h[32];for(int i=0;i<32;i++)h[i]=0.;float tot=0.;ivec2 n=ivec2(uGrid.xy);
      for(int y=0;y<n.y;y++)for(int x=0;x<n.x;x++){vec2 p=(vec2(x,y)+.5)/uGrid.xy;float L=texelFetch(tLum,ivec2(x,y),0).a;vec2 q=(p-.5)*vec2(uGrid.x/uGrid.y,1.);float w=.12+exp(-dot(q,q)*5.5);int b=int(clamp((log2(max(L,1e-5))+15.)*1.6,0.,31.));h[b]+=w;tot+=w;}
      // trimmed log mean between the 35 % and 93 % quantiles: dark structure in the corner of the eye and specks of glare do not steer the exposure
      float a=tot*.35,b=tot*.93,c=0.,s=0.,k=0.;for(int i=0;i<32;i++){float t=max(0.,min(c+h[i],b)-max(c,a));s+=t*((float(i)+.5)/1.6-15.);k+=t;c+=h[i];}
      float lg=s/max(k,1e-4),al=exp2(lg);float E=.285/al*pow(min(al,.3)/.3,.29)*uExpo.x;E=clamp(E,uExpo.y,uExpo.z);
      if(uSnap<.5&&P.x>0.){float r=E<P.x?3.6:1.5;E=exp2(mix(log2(P.x),log2(E),1.-exp(-uDt*r)));al=mix(P.y,al,1.-exp(-uDt*2.));}o=vec4(E,al,0.,1.);}
    else if(px==1){float h[64];for(int i=0;i<64;i++)h[i]=0.;float tot=0.,sv=0.;ivec2 n=ivec2(uGrid.zw);
      for(int y=0;y<n.y;y++)for(int x=0;x<n.x;x++){vec4 t=texelFetch(tHeat,ivec2(x,y),0);vec2 q=(vec2(x,y)+.5)/uGrid.zw-.5;float w=(.03+t.a)*(1.-.975*t.b)*(.35+exp(-dot(q,q)*5.))+1e-4;h[int(clamp(t.r*50.,0.,63.))]+=w;tot+=w;sv+=w*sqrt(max(t.g-t.r*t.r,0.));}
      float a=tot*.02,b=tot*.975,c=0.,lo=0.,hi=1.28,md=.5;bool A=false,B=false,M=false;for(int i=0;i<64;i++){float e=c+h[i];if(!A&&e>=a){lo=(float(i)+(a-c)/max(h[i],1e-6))*.02;A=true;}if(!B&&e>=b){hi=(float(i)+(b-c)/max(h[i],1e-6))*.02;B=true;}if(!M&&e>=tot*.5){md=(float(i)+(tot*.5-c)/max(h[i],1e-6))*.02;M=true;}c=e;}
      sv/=tot;lo-=sv*1.1+.012;hi+=sv*1.3+.018;hi=min(hi,1.15);float mid=(lo+hi)*.5,sp=max(hi-lo,.10);lo=mid-sp*.55;hi=mid+sp*.45;
      if(uSnapIR<.5){float k=1.-exp(-uDt*2.6);lo=mix(P.x,lo,k);hi=mix(P.y,hi,k);md=mix(P.z,md,k);}o=vec4(lo,hi,md,1.);}
    else if(px==2){float v=0.;if(uSunUv.z>0.){for(int i=0;i<16;i++){float r=sqrt((float(i)+.5)/16.)*.0052,a=2.39996*float(i);vec2 p=uSunUv.xy+vec2(cos(a)*uRes.y/uRes.x,sin(a))*r*uSunUv.z;if(max(abs(p.x-.5),abs(p.y-.5))>.5)continue;
      float k=step(900.,textureLod(tWD,p,0.).g);if(uCl>.5)k*=1.-textureLod(tCl,p,0.).a;if(uCk>.5)k*=1.-textureLod(tC,p,0.).a;v+=k/16.;}}
      if(uSnap<.5)v=mix(P.x,v,1.-exp(-uDt*18.));o=vec4(v,0.,0.,1.);}
    else o=vec4(0.);}`, uSt);

  // --- full-res composite
  const uM = { ...U, uNv: F(), uVid: F(1), uSeeOut: F(), uG: V(2), uChase: V(4), uOwn: V(4), uSunCol: V(3), uRollA: F(), uDay: F(1), uWarm: F(), uTx: V(2) };
  const mMain = fsMaterial(OUTV + `uniform sampler2D tW,tC,tCD,tCl,tIR,tBloom,tStat;uniform float uCl,uCk,uReveal,uFullIR,uNv,uVid,uNight,uFrame,uRollA,uDay;uniform mat4 uInvCk,uInvW;uniform vec4 uChase;uniform vec4 uOwn;uniform sampler2D tWD;uniform vec3 uSunDir,uSunCol;uniform vec2 uTx,uRes;` + COMMON + `
#include <tonemapping_pars_fragment>
` + LIGHT_GLSL + FRONT + FIELD + `
    float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
    vec3 wld(vec2 p){return litWorld(p);}
    float notOwn(vec2 p){return length((p-uOwn.xy)*vec2(uRes.x/uRes.y,1.))>uOwn.z?1.:step(uOwn.w,textureLod(tWD,p,0.).g);} // 0 on the own jet: near, and inside its circle on the screen
    vec3 nrm(vec4 t){vec2 n=t.xy/max(t.w,.01)*2.-1.;return vec3(n,sqrt(max(0.,1.-dot(n,n))));}
    vec3 phos(float v){v=max(v,0.);return mix(vec3(.055,.80,.20),vec3(.46,1.,.58),sat(v*v*.85))*v;} // monochrome phosphor; the eye desaturates the brightest parts
    void main(){
      vec3 w=wld(vUv);
      if(uChase.z>0.){vec2 r=vUv-uChase.xy;float k=smoothstep(.3,.95,length(r*vec2(uRes.x/uRes.y,1.)))*uChase.z;if(k>.0005){float j=ign(gl_FragCoord.xy+5.588*mod(uFrame,64.))-.5;for(int i=1;i<5;i++)w+=wld(vUv-r*k*(float(i)+j)*.25);w*=.2;}}
      // race: long blur, but the own jet neither smears nor is smeared over
      if(uChase.w>0.&&uCk<.5){vec2 r=vUv-uChase.xy;float k=smoothstep(.12,.6,length(r*vec2(uRes.x/uRes.y,1.)))*uChase.w;if(k>.0008&&min(min(notOwn(vUv+uTx),notOwn(vUv-uTx)),min(notOwn(vUv+vec2(uTx.x,-uTx.y)),notOwn(vUv+vec2(-uTx.x,uTx.y))))>.5){float j=ign(gl_FragCoord.xy+5.588*mod(uFrame,64.)),n=1.;vec2 e=normalize(r*uRes)*uTx*1.6;for(int i=0;i<12;i++){vec2 p=vUv-r*k*(float(i)+j)/12.;float a=notOwn(p)*notOwn(p-e);w+=wld(p)*a;n+=a;}w/=n;}}
      vec4 q=uInvW*vec4(vUv*2.-1.,1.,1.);vec3 dw=normalize(q.xyz/q.w);
      float E=texelFetch(tStat,ivec2(0),0).r,al=texelFetch(tStat,ivec2(0),0).g,vis=texelFetch(tStat,ivec2(2,0),0).r;
      vec3 x=w,disp=vec3(0.);vec4 c=vec4(0.);float gh=0.;
      if(uCk>.5){c=litCockpit(vUv);float m=0.,e=0.,tr=0.,fl=field(vUv);vec4 cd=vec4(0.);
        if(uReveal>0.){q=uInvCk*vec4(vUv*2.-1.,1.,1.);vec3 db=normalize(q.xyz/q.w);cd=textureLod(tCD,vUv,0.);vec3 n=nrm(cd);float dc=cd.z/max(cd.w,.01);front(db,n,cd.w>.05?dc:1.2,m,e,tr);m*=fl;e*=fl;tr*=fl;
          // structure edges from the cockpit normal and distance buffers
          float ed=0.;vec4 k0=textureLod(tCD,vUv+vec2(uTx.x,0.),0.),k1=textureLod(tCD,vUv-vec2(uTx.x,0.),0.),k2=textureLod(tCD,vUv+vec2(0.,uTx.y),0.),k3=textureLod(tCD,vUv-vec2(0.,uTx.y),0.);
          float cov=max(max(k0.w,k1.w),max(k2.w,k3.w));
          if(cov>.05){vec4 z=vec4(k0.z,k1.z,k2.z,k3.z)/max(vec4(k0.w,k1.w,k2.w,k3.w),.01);float lap=(abs(z.x+z.y-2.*dc)+abs(z.z+z.w-2.*dc))/max(dc,.05);
            float dn=length(nrm(k0)-nrm(k1))+length(nrm(k2)-nrm(k3)),da=abs(k0.w-k1.w)+abs(k2.w-k3.w);
            ed=sat(smoothstep(.012,.09,lap)*.8+smoothstep(.22,.9,dn)*.7+smoothstep(.15,.7,da)*.8);}
          float a=smoothstep(.04,.7,c.a),rim=pow(1.-n.z,2.5)*cd.w;
          float vm=m*mix(a,1.,uFullIR);vec4 v=textureLod(tIR,vUv,0.);
          float vid=pow(max(v.g,0.),2.1)*.92+v.b*.5+.004;
          disp+=phos(vid)*vm*uVid;
          gh=m*(ed*.085+rim*.028);disp+=vec3(.16,1.,.36)*gh*uVid;                                  // faint ghost of the structure
          disp+=vec3(.34,1.,.52)*(e*(.42+.6*ed+.35*rim)*max(a,.10*uFullIR)+tr*(ed*.80+rim*.14+.022)*a);     // edge light of the travelling front
          // Keep cockpit remnants monochrome green during the DAS dissolve.
          vec3 ckMono=luma(c.rgb)*vec3(.02,.065,.025);float rem=smoothstep(0.,.015,m);x=w*(1.-c.a)*(1.-m*uFullIR)+mix(c.rgb,ckMono,rem);
        } else x=w*(1.-c.a)+c.rgb;
        if(uNv>0.){ // helmet night camera: visible + near-IR luminance, fixed glareshield camera window with a hard frame, cockpit black and soft
          q=uInvCk*vec4(vUv*2.-1.,1.,1.);vec3 db=normalize(q.xyz/q.w);float az=abs(atan(db.x,-db.z))*57.3,el=asin(db.y)*57.3;float win=step(az,20.)*step(-14.,el)*step(el,16.);
          vec2 p=vUv+(1.-win)*vec2(.0022,-.0030);vec3 s=wld(p)*(1.-c.a);vec3 bl=textureLod(tBloom,p,0.).rgb;float g=.19/max(al,2e-4);
          float L=dot(s,vec3(.62,.62,.2))*g*(win>.5?1.07:.93)+dot(bl,vec3(.5,.5,.2))*g*.10;L=1.35*(1.-exp(-L*.9));
          vec2 pp=floor(gl_FragCoord.xy/1.6)+uFrame*vec2(13.7,9.1);float n=h12(pp)+h12(pp+37.)-1.;L+=n*(.05+.13*sqrt(max(L,0.)))*.75*(1.-.75*c.a);
          float k=uNv*fl*(1.-m*mix(smoothstep(.04,.7,c.a),1.,uFullIR));disp+=phos(max(L,0.)*.62)*k;x*=1.-.92*k*(1.-c.a);}
      }
      vec3 bl=textureLod(tBloom,vUv,0.).rgb;x=mix(x,bl,.045);
      // eye glare around the sun: veil + faint starburst that rolls with the head
      float sd=dot(dw,uSunDir);if(vis>.001&&sd>.2){float an=acos(min(sd,1.));vec3 up=abs(uSunDir.y)>.98?vec3(1.,0.,0.):vec3(0.,1.,0.),sx=normalize(cross(up,uSunDir)),sy=cross(uSunDir,sx);float ph=atan(dot(dw,sy),dot(dw,sx))+uRollA;
        float st=pow(abs(cos(ph*3.+.4)),70.)+.55*pow(abs(cos(ph*4.+1.3)),110.)+.35*pow(abs(cos(ph*7.)),40.);
        x+=uSunCol*vis*(1.-.997*uReveal*uFullIR)*(.10*exp(-an*26.)+.034*exp(-an*6.5)+.012*exp(-an*2.2)*smoothstep(.2,.5,sd)+st*.16*exp(-an*30.));}
      // rod vision: cool and a little desaturated when the eye is dark-adapted
      float rod=smoothstep(9.,55.,E)*.6;float lm=luma(x);x=mix(x,lm*vec3(.80,.96,1.24),rod*smoothstep(.75,.05,lm*E));
      x*=E;
      vec2 v=vUv*2.-1.;float vg=dot(v*vec2(.86,1.),v*vec2(.86,1.));x*=1.-(uCk>.5?.20:.13)*vg*vg*.55;
      x=AgXToneMapping(x);
      // grade: AgX is flat by design; add contrast around mid grey, saturation, and a touch of warm highlight / cool shadow
      x=pow(x,vec3(1.13))*1.09;float l=luma(x);x=mix(vec3(l),x,1.18);x*=mix(vec3(.965,1.,1.045),vec3(1.025,1.,.97),smoothstep(.02,.6,l));x=sat3(x);
      x=x+disp;x=x/(1.+max(max(x.r,max(x.g,x.b))-1.,0.));
      x=mix(12.92*x,1.055*pow(max(x,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,x));
      o=vec4(x+(ign(gl_FragCoord.xy+5.588*mod(uFrame,64.))-.5)/1023.,1.);}`, uM);

  // --- edge cleanup, sharpening, symbology, eye effects
  const uL = { ...U, tL: T(), uTx: V(2), uEye: V(4), uSymK: F(1.4), uKey: F(), uGlow: F(), uCrisp: F() };
  const mLast = fsMaterial(OUTV + `uniform sampler2D tL,tH;uniform vec2 uTx,uRes;uniform vec4 uEye;uniform float uSymK,uKey,uFrame,uGlow,uCrisp;` + COMMON + FIELD + `
    float Y(vec3 c){return dot(c,vec3(.299,.587,.114));}
    void main(){vec2 t=uTx;vec3 c=textureLod(tL,vUv,0.).rgb,n=textureLod(tL,vUv+vec2(0.,t.y),0.).rgb,s=textureLod(tL,vUv-vec2(0.,t.y),0.).rgb,e=textureLod(tL,vUv+vec2(t.x,0.),0.).rgb,w=textureLod(tL,vUv-vec2(t.x,0.),0.).rgb;
      float yc=Y(c),yn=Y(n),ys=Y(s),ye=Y(e),yw=Y(w),hi=max(yc,max(max(yn,ys),max(ye,yw))),lo=min(yc,min(min(yn,ys),min(ye,yw))),ct=hi-lo;
      if(uCrisp<.5&&ct>max(.055,hi*.14)){ // blend along the local edge direction
        vec2 g=vec2(ye-yw,yn-ys);vec2 d=vec2(-g.y,g.x);d/=max(min(abs(d.x),abs(d.y)),.0)+max(abs(d.x),abs(d.y))+1e-4;d*=1.6;
        vec3 a=.5*(textureLod(tL,vUv+d*t*.35,0.).rgb+textureLod(tL,vUv-d*t*.35,0.).rgb),b=.5*a+.25*(textureLod(tL,vUv+d*t,0.).rgb+textureLod(tL,vUv-d*t,0.).rgb);float yb=Y(b);c=yb<lo||yb>hi?a:b;}
      else{vec3 av=(n+s+e+w)*.25;c=clamp(c+(c-av)*.42,min(c,min(min(n,s),min(e,w)))-.012,max(c,max(max(n,s),max(e,w)))+.012);}
      float fl=field(vUv);vec4 h=textureLod(tH,vUv,0.);
      vec3 x=pow(max(c,vec3(0.)),vec3(2.2));
      if(uKey>0.){vec2 k=t*2.2;float m=max(max(textureLod(tH,vUv+k,0.).g,textureLod(tH,vUv-k,0.).g),max(textureLod(tH,vUv+vec2(k.x,-k.y),0.).g,textureLod(tH,vUv+vec2(-k.x,k.y),0.).g));x*=1.-.92*uKey*fl*sat(m*3.);} // dark keyline, only over video
      x*=1.-h.a*fl;x+=h.rgb*uSymK*fl;x+=vec3(.05,.8,.18)*uGlow*fl;
      // G: colour drains first, then the field narrows. uEye: x grey, y tunnel, z fade, w red
      if(uEye.x+uEye.y+uEye.w>.001){float l=luma(x);x=mix(x,vec3(l)*vec3(.95,.98,1.),uEye.x*.9);vec2 v=(vUv-.5)*vec2(uRes.x/uRes.y,1.);float r=length(v)*1.35;x*=mix(1.,smoothstep(mix(1.7,.42,uEye.y),mix(.9,.02,uEye.y),r),smoothstep(0.,.12,uEye.y));x*=1.-.25*uEye.x;x=mix(x,x*vec3(1.1,.35,.3)+vec3(.05,0.,0.),uEye.w);}
      x*=1.-uEye.z;x=pow(sat3(x/(1.+max(max(x.r,max(x.g,x.b))-1.,0.))),vec3(1./2.2));
      vec2 pp=gl_FragCoord.xy+uFrame*vec2(5.3,7.9);float dn=h12(pp)+h12(pp+19.19)-1.;o=vec4(x+dn/255.*(1.-uEye.z),1.);}`, uL);

  let half, down = [], up = [], stat = [null, null], si = 0, ldr, snap = 3, snapIR = 3, W = 2, H = 2, warm = 3;
  // --- reveal state
  const gaze = new THREE.Vector3() , sun = new THREE.Vector3(); let open = false, p = 0, boost = 0, grey = 0, tunnel = 0, red = 0, gLoad = 0, nv = 0, das = 'auto', chk = 0;
  const wave = x => 1.75 * Math.pow(Math.min(x / .7, 1), 1.3) + 3.1 * Math.pow(Math.max(0, x - .7) / .3, 1.6), ease = x => x * x * (3 - 2 * x), sm = THREE.MathUtils.smoothstep;
  // elevation (rad) below which the gaze is "on the jet": glareshield ahead, canopy rail abeam, spine and tails behind
  const sill = az => { const a = Math.abs(az) / D; return (a < 100 ? THREE.MathUtils.lerp(-21, -25, sm(a, 20, 80)) : THREE.MathUtils.lerp(-25, 4, sm(a, 100, 140))) * D; };

  function update(dt) {
    const h = ctx.hmd, a = ctx.ac, ck = ctx.view === 'cockpit', e = ctx.head; S.uFrame.value = ctx.frame % 1024;
    gaze.set(-Math.sin(e.yaw) * Math.cos(e.pitch), Math.sin(e.pitch), -Math.cos(e.yaw) * Math.cos(e.pitch));
    const az = Math.atan2(gaze.x, -gaze.z), line = sill(az), avail = h.on && ck && h.das !== 'off' && !ctx.sys.camera?.atGlass;
    const want = avail && (h.das === 'full' || e.pitch < line + (open ? 4 * D : 0));
    if (want !== open) {
      open = want; if (open) { S.uOrgOn.value.copy(gaze).multiplyScalar(.85); if (h.das === 'full') S.uOrgOn.value.set(0, -.3, -.8); if (p < .02) { snapIR = 2; ir.reset(); } boost = 1; } else S.uOrgOff.value.copy(gaze).multiplyScalar(.85);
      ctx.emit('dasReveal', { on: open });
    }
    if (!ck) { p = 0; open = false; }
    p = open ? Math.min(1, p + dt / .58) : Math.max(0, p - dt / .42); h.reveal = ease(p); boost *= Math.exp(-dt / .11);
    // the closing front runs from the new line of sight, so what the pilot looks at now becomes solid first
    S.uFront.value.set(open ? wave(p) : 99, open ? -1 : wave(1 - p), .17, p > 0 && p < 1 ? sm(p, 0, .08) * (1 - sm(p, .8, 1)) : 0); if (open && p >= 1) S.uFront.value.x = 99;
    S.uReveal.value = p; S.uFullIR.value += ((h.das === 'full' ? 1 : 0) - S.uFullIR.value) * (p < .02 ? 1 : 1 - Math.exp(-dt / .10)); S.uReal.value = h.field === 'real' ? 1 : 0;
    nv += ((h.on && h.nightCam && ck ? 1 : 0) - nv) * (1 - Math.exp(-dt / .09)); uM.uNv.value = nv < .004 ? 0 : nv;
    const n = ctx.U.uNight.value; uM.uVid.value = h.brightness * h.strength * THREE.MathUtils.lerp(.92, .55, n); uL.uSymK.value = THREE.MathUtils.lerp(1.5, .95, n) * h.brightness * (1 + (.55 + .75 * n) * h.reveal); uL.uGlow.value = h.on && ck ? .0011 * n * h.brightness : 0; uL.uKey.value = Math.max(h.reveal, nv);
    // G tolerance: a suited pilot greys out after a couple of seconds above ~7.5 g, red-out below about -2 g
    const g = ck && !ctx.paused && ctx.game.mode !== 'run' ? a.g : 1; /* Run is an arcade race: nobody blacks out */ gLoad += (sm(g, 6.8, 10.6) - gLoad) * (1 - Math.exp(-dt / (g > 6.6 ? 1.6 : .7))); grey += (sm(gLoad, .15, .9) - grey) * (1 - Math.exp(-dt * 4)); tunnel = sm(gLoad, .35, 1) * .8; red += (sm(-g, 1.6, 3.5) * .6 - red) * (1 - Math.exp(-dt * 2));
    uL.uCrisp.value = ck && ctx.sys.camera?.atGlass ? 1 : 0; // reading the display: its letters stay as drawn, the multisampling has the edges of the cockpit
    uL.uEye.value.set(ck ? grey : 0, ck ? tunnel : 0, Math.min(1, ctx.fade || 0), ck ? red : 0);
    // matrices (rotation only)
    const cc = ctx.cockpitCamera, wc = ctx.worldCamera, pm = cc.projectionMatrixInverse.elements; S.uProj.value.set(pm[0], pm[5], 1, 1);
    m1.makeRotationFromQuaternion(cc.quaternion); S.uInvCk.value.multiplyMatrices(m1, cc.projectionMatrixInverse); m1.makeRotationFromQuaternion(wc.quaternion); S.uInvW.value.multiplyMatrices(m1, wc.projectionMatrixInverse);
    if (!ck) { const wp = wc.projectionMatrixInverse.elements; S.uProj.value.set(wp[0], wp[5], 1, 1); }
    sun.copy(ctx.U.uSunDir.value).applyQuaternion(q1.copy(wc.quaternion).invert()); const pr = wc.projectionMatrix.elements;
    if (sun.z < -.05) uSt.uSunUv.value.set(sun.x / -sun.z * pr[0] * .5 + .5, sun.y / -sun.z * pr[5] * .5 + .5, pr[5] * .5); else uSt.uSunUv.value.z = 0;
    const sd = ctx.sys.atmosphere?.sunColor; if (sd) uM.uSunCol.value.copy(sd); else uM.uSunCol.value.set(3, 2.8, 2.4); uM.uRollA.value = e.roll + a.roll * .2 + e.yaw * .3;
    // chase: a little radial blur that grows with speed, centred on the direction of flight
    uM.uChase.value.set(.5, .5, 0, 0); if (!ck) { sun.copy(a.gammaDir).applyQuaternion(q1); if (sun.z < -.2) { uM.uChase.value.x = THREE.MathUtils.clamp(sun.x / -sun.z * pr[0] * .5 + .5, .2, .8); uM.uChase.value.y = THREE.MathUtils.clamp(sun.y / -sun.z * pr[5] * .5 + .5, .2, .8); } uM.uChase.value.z = .017 * sm(a.tas, 170, 450) * (ctx.settings.motion ?? 1) * (sun.z < -.2 ? 1 : 0) * (ctx.expo?.blur ?? 1);
      const race = ctx.expo?.speedBlur; if (race) { uM.uChase.value.w = race * sm(a.tas, 200, 520) * (ctx.settings.motion ?? 1) * (sun.z < -.2 ? 1 : 0); uM.uChase.value.z = 0;
        own.copy(a.pos).sub(ctx.U.uCamPos.value); const d = own.length(); own.applyQuaternion(q1); const k = .5 / Math.max(1, -own.z); uM.uOwn.value.set(own.x * k * pr[0] + .5, own.y * k * pr[5] + .5, 14 * k * pr[5], (d + 9.5) * .001); } } /* Run sets its own, longer blur */
    uSt.uExpo.value.set(ctx.expo?.bias ?? 1, ctx.expo?.min ?? .22, ctx.expo?.max ?? 140);
  }
  const own = new THREE.Vector3(), m1 = new THREE.Matrix4(), q1 = new THREE.Quaternion();

  function resize(w, h) {
    W = w; H = h; [half, ldr, ...down, ...up, ...stat].forEach(t => t?.dispose()); half = makeRT(Math.max(2, w >> 1), Math.max(2, h >> 1)); down = []; up = [];
    for (let i = 1; i <= LEVELS; i++) { const a = Math.max(2, half.width >> i), b = Math.max(2, half.height >> i); down.push(makeRT(a, b)); if (i < LEVELS) up.push(makeRT(a, b)); }
    const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }; stat = [makeRT(4, 1, near), makeRT(4, 1, near)];
    ldr = makeRT(w, h); uM.uTx.value.set(1.2 / w, 1.2 / h); uL.uTx.value.set(1 / w, 1 / h); ir.resize(w, h); light.resize(w, h); snap = snapIR = 3; warm = 3;
  }

  function render({ world, clouds, cockpit, hmd }) {
    const ck = ctx.view === 'cockpit'; S.tW.value = world.textures[0]; S.tWD.value = world.textures[1]; S.tC.value = ck ? cockpit.textures[0] : black; S.tCD.value = ck ? cockpit.textures[1] : black; S.tH.value = hmd.texture;
    const cl = !!clouds.color; S.uCl.value = cl ? 1 : 0; S.tCl.value = cl ? clouds.color : black; S.tClH.value = cl ? clouds.heat || black : black; S.uCk.value = ck ? 1 : 0;
    const dt = Math.max(ctx.dt, 1e-4); S.tStat.value = stat[si].texture;
    light.render({ world, clouds, cockpit });
    if (p > 0 || warm > 0) { ir.render(dt, S.uFullIR.value, boost * h01(p)); S.tIR.value = ir.texture; ctx.dasVideo = ir.texture; }
    runPass(R, mHalf, half); let src = half;
    for (let i = 0; i < LEVELS; i++) { uB.tSrc.value = src.texture; uB.uTexel.value.set(1 / src.width, 1 / src.height); uB.uFirst.value = i ? 0 : 1; runPass(R, mDown, down[i]); src = down[i]; }
    for (let i = LEVELS - 2; i >= 0; i--) { uB.tSrc.value = src.texture; uB.tAdd.value = down[i].texture; uB.uTexel.value.set(1 / src.width, 1 / src.height); uB.uMix.value = .62; runPass(R, mUp, up[i]); src = up[i]; }
    S.tBloom.value = up[0].texture; uB.tSrc.value = uB.tAdd.value = black;
    const lum = down[4], ht = ir.statsRT; uSt.tLum.value = lum.texture; uSt.tHeat.value = ht.texture; uSt.uGrid.value.set(lum.width, lum.height, ht.width, ht.height); uSt.tPrev.value = stat[si].texture; uSt.uDt.value = dt; uSt.uSnap.value = snap > 0 ? 1 : 0; uSt.uSnapIR.value = snapIR > 0 ? 1 : 0;
    if (snap > 0) snap--; if (snapIR > 0) snapIR--; if (warm > 0) warm--; si ^= 1; runPass(R, mStat, stat[si]); S.tStat.value = stat[si].texture;
    runPass(R, mMain, ldr); uL.tL.value = ldr.texture; runPass(R, mLast, null);
  }
  const h01 = x => x > 0 ? 1 : 0;
  ctx.on('viewcut', () => { snap = Math.max(snap, 2); snapIR = Math.max(snapIR, 2); });
  return { update, render, resize, get stat() { return stat[si]; }, snap() { snap = snapIR = 3; } };
}
