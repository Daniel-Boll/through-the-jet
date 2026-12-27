// Owner: clouds. Shaders. All lengths in km inside the cloud shaders; positions are in "cloud space" = world - wind drift, so the field is static and only its frame moves.
import { COMMON } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { CLOUD_BASE, CLOUD_TOP, SHADOW_MIN_Y } from './clouds-shadow.js';
import { WEATHER_KM, CIRRUS_KM, SKIP_N, SKIP_Y, AMAX } from './clouds-bake.js';
const f = x => x.toFixed(5);
export const SHAPE_KM = 4.8, DETAIL_KM = .96, FINE_KM = .16, SIGMA = 42, NEAR_KM = .4, MID_CIRRUS = 8.8;
export const FIELD_CONST = { amp1: .66, mean1: .50, amp2: .55, mean2: .5, pow: 1.7, h0: .45, h1: 1.75, base: 1.19, baseVar: .09 }; // mirrored in densityAt()
const K = FIELD_CONST;
const FIELD = `
#define SIGMA ${f(SIGMA)}
#define LB ${f(CLOUD_BASE / 1000)}
#define LT ${f(CLOUD_TOP / 1000)}
#define AMAX ${f(AMAX)}
uniform sampler2D tWeather,tSkip;uniform sampler3D tShape,tDetail;uniform vec2 uCov;uniform float uEvo;
// macro shape: x = signed field before 3D noise (>0 inside), y = height in the local column 0..1, z = local strength
vec3 macro(vec3 p,float lod){
  vec4 w=textureLod(tWeather,p.xz*${f(1 / WEATHER_KM)},lod);
  float c=min((w.r-uCov.x)*uCov.y,1.15),hb=${f(K.base)}+(w.b-.5)*${f(K.baseVar)},H=mix(${f(K.h0)},${f(K.h1)},w.g);
  float hn=(p.y-hb)/H;
  return vec3(c-(hn>0.?pow(hn,${f(K.pow)}):-hn*8.),hn,c);
}
float gRough; // slow field: how strongly fine detail bites here
float shapeF(vec3 p,float lod){vec4 s=textureLod(tShape,p*${f(1 / SHAPE_KM)},lod);gRough=.45+.95*s.a;return (s.r-${f(K.mean1)})*${f(K.amp1)}+(s.g-${f(K.mean2)})*${f(K.amp2)};}
// noise amplitude: small at the flat base, and fading outside the macro shape so it cannot spawn confetti
float ampF(vec3 m){return (.35+.65*sat(m.y*3.))*smoothstep(-.62,.12,m.x);}
`;
const LIGHTDENS = `
float densCheap(vec3 p,float lod){
  if(p.y>LT||p.y<LB)return 0.;
  vec3 m=macro(p,lod*.5);if(m.x<-AMAX)return 0.;
  float F=m.x+shapeF(p,lod)*ampF(m)-.12;
  return sat(F*5.)*sat(m.y*12.);
}`;

export const TRACE = `
layout(location=0) out vec4 oC;layout(location=1) out vec4 oD;
uniform vec3 uCamPos;
#define cameraPosition uCamPos
uniform mat4 uInvViewProj;uniform sampler2D tDepth,tBlue,tCirrus;uniform vec3 uCam;uniform vec2 uLow;uniform float uFrame,uMaxT,uCirrus,uNear;uniform int uSteps;
` + COMMON + ATMO_GLSL + FIELD + LIGHTDENS + `
float hg(float c,float g){float g2=g*g;return (1.-g2)/(4.*PI*pow(1.+g2-2.*g*c,1.5));}
float lightTau(vec3 p,vec3 L,float j,float lod,int n){
  float s=0.,t=0.,dt=.05;
  for(int i=0;i<n;i++){vec3 q=p+L*(t+dt*(.25+.6*j));if(q.y>LT)break;
    if(i<2)s+=densCheap(q,lod+float(i)*.6)*dt;else{vec3 m=macro(q,float(i)*.5);s+=sat(m.x*2.2+.12)*sat(m.y*12.)*dt;} // far taps: macro shape only
    t+=dt;dt*=2.4;}
  return s*SIGMA;
}
vec4 cirrus(vec3 d,float maxT,float cs,out float ct){
  float y0=${f(MID_CIRRUS - .15)},y1=${f(MID_CIRRUS + .15)};ct=1e3;
  float iy=1./(abs(d.y)<1e-4?1e-4:d.y),ta=(y0-uCam.y)*iy,tb=(y1-uCam.y)*iy;
  float t0=max(0.,min(ta,tb)),t1=min(max(ta,tb),maxT);if(t1<=t0||t0>260.)return vec4(0);
  float len=min(t1-t0,9.);ct=t0+min(len,.6)*.5;vec2 q=(uCam+d*ct).xz;
  float lod=max(0.,log2(ct*.0014*max(1.,.35*abs(iy))/${f(CIRRUS_KM / 1024)}));
  float wx=textureLod(tWeather,q.yx*${f(1 / WEATHER_KM * .5)}+.31,lod*.5).a;
  vec3 c1=textureLod(tCirrus,q*${f(1 / CIRRUS_KM)},lod).rgb,c2=textureLod(tCirrus,q.yx*${f(3.1 / CIRRUS_KM)}+c1.b*.02,lod+1.6).rgb;
  float am=smoothstep(1.02-uCirrus,1.45-uCirrus,wx+.25*c1.b);
  float dn=am*(c1.r*(.55+.9*c2.r)+.28*c1.g*c2.b*c1.b+.045*c1.b);
  float tau=dn*len*3.2,al=(1.-exp(-tau))*(1.-smoothstep(90.,240.,ct));
  float ph=mix(hg(cs,.72),hg(cs,-.15),.45)*1.5+.10;
  return vec4(vec3(ph),1.)*al;
}
void main(){
  vec2 uv=gl_FragCoord.xy/uLow;vec4 q=uInvViewProj*vec4(uv*2.-1.,1.,1.);vec3 d=normalize(q.xyz/q.w);
  // farthest of the covered full-res texels, ignoring anything nearer than uNear: aircraft must not punch holes in the cloud behind them
  vec2 px=.25/uLow;vec4 z=vec4(textureLod(tDepth,uv+px*vec2(-1,-1),0.).g,textureLod(tDepth,uv+px*vec2(1,-1),0.).g,textureLod(tDepth,uv+px*vec2(-1,1),0.).g,textureLod(tDepth,uv+px*vec2(1,1),0.).g);
  float dep=max(max(z.x,z.y),max(z.z,z.w));if(dep<uNear)dep=1000.;
  float j=fract(texelFetch(tBlue,ivec2(gl_FragCoord.xy)&63,0).r+uFrame*.61803399),j2=fract(j*7.31+uFrame*.7548777);
  float cs=dot(d,uKeyDir);
  float T=1.,Lo=0.,Hi=0.,At=0.,Ab=0.,He=0.,wt=0.,wd=0.,ne=0.;
  float t0=0.,t1=min(uMaxT,dep);
  if(uCam.y<LB){if(d.y<=1e-5)t1=-1.;else{t0=(LB-uCam.y)/d.y;t1=min(t1,(LT-uCam.y)/d.y);}}
  else if(uCam.y>LT){if(d.y>=-1e-5)t1=-1.;else{t0=(LT-uCam.y)/d.y;t1=min(t1,(LB-uCam.y)/d.y);}}
  else t1=min(t1,abs(d.y)<1e-5?uMaxT:((d.y>0.?LT:LB)-uCam.y)/d.y);
  float hor=max(length(d.xz),1e-3);
  float ph1=mix(hg(cs,.78),hg(cs,-.22),.42),ph2=mix(hg(cs,.42),hg(cs,-.12),.5);
  if(t1>t0){
    float t=t0+j*max(.008,t0*.004);int near=0;float last=0.; // near>0: marching finely at a surface
    for(int i=0;i<uSteps;i++){
      if(t>=t1||T<.02)break;
      vec3 p=uCam+d*t;float fine=(.010+.010*sat(t*2.)+max(0.,t-.6)*.0066)*(3.-2.*T);
      float lod=max(.6,log2(t*.0016/${f(SHAPE_KM / 128)}));
      vec3 m=macro(p,max(0.,log2(t*.0016/${f(WEATHER_KM / 2048)})));
      if(m.x<-AMAX){
        // distance to the next column that reaches our height band, limited to where a descending ray leaves that band
        vec4 sd=textureLod(tSkip,p.xz*${f(1 / WEATHER_KM)},0.)*(${f(255 / 4 * WEATHER_KM / SKIP_N)}/hor),dy=p.y-vec4(${SKIP_Y.map(f)});
        sd=min(sd,d.y<0.?dy/-d.y:vec4(1e3))*step(0.,dy);float sk=max(max(sd.x,sd.y),max(sd.z,sd.w));
        last=max(max(fine*2.6,(-m.x-AMAX)*.40+.05),sk);t+=last;near=0;continue;}
      float dl=max(0.,log2(t*.0016/${f(DETAIL_KM / 64)})),df=exp2(-dl*.35),F=m.x+shapeF(p,lod)*ampF(m)-.03-(1.-df)*.17; // .03: least the detail pass will erode
      if(F<0.){if(near>0){near--;t+=fine;}else{last=max(fine*2.6,-F*.66);t+=last;}continue;}
      if(near==0){near=2;if(last>fine){t-=min(last,.12+fine)*(.35+.6*j2);last=0.;continue;}}
      near=2;
      // cauliflower erosion; billows on the crown, torn wisps at the base
      vec3 pd=p;pd.y-=uEvo;
      vec4 dt=textureLod(tDetail,pd*${f(1 / DETAIL_KM)},dl);
      float crown=sat(m.y*5.),er=mix(1.-dt.b*.8,1.-(dt.r*.7+dt.g*.3),crown);
      float G=F+.03-er*mix(.36,.42,crown)*df*gRough;
      if(t<4.5&&G>-.06&&G<.22){float nf=(1.-smoothstep(1.5,4.5,t))*(1.-smoothstep(.12,.22,G));vec4 fn=textureLod(tDetail,pd.zxy*${f(1 / FINE_KM)}+dt.a*.35,max(0.,log2(t*.0016/${f(FINE_KM / 64)})));G-=nf*(.13*(1.-fn.r)+.05*(1.-fn.g)-.06);}
      float dn=sat(G*mix(4.,9.,crown));dn*=sat((m.y+(dt.a-.5)*.10)*9.)*(.5+.5*sat(m.y*1.6));
      if(dn>.002){
        float e=dn*SIGMA,tr=exp(-e*fine),w=T*(1.-tr);
        float tau=lightTau(p,uKeyDir,j2,lod,T>.4?4:3),tm=mix(min(tau,7.),tau,smoothstep(.05,.6,t)); // the glow around the camera inside a cloud: deep multiple scattering our octaves miss
        float inside=sat(G*1.4),hl=sat(m.y/max(pow(max(m.z,.02),${f(1 / K.pow)}),.15));
        float powd=mix(1.,1.-.75*exp(-e*.055),sat(.75-.6*cs));
        float nr=smoothstep(.04,.45,t),crease=mix(1.,1.-er*.55,df*crown*min(gRough,1.)*nr); // no per-step relief right at the camera, it would only be grain
        float S=(ph1*exp(-tau)*2.3+ph2*exp(-tau*.32)*1.8+.0796*1.75/(1.+tm*.17))*powd*crease;
        float und=mix(.42+.75*(gRough-.45)+.40*dt.a,1.,max(crown,1.-nr));S*=und; // relief on the underside
        float hh=sat((p.y-LB)*${f(1000 / (CLOUD_TOP - CLOUD_BASE))});
        Lo+=w*S*(1.-hh);Hi+=w*S*hh;
        At+=w*(.18+.52*hl)*(1.-.45*inside)*crease*und;Ab+=w*und*(1.-.75*hl)*(.42+.40*gRough*(1.-crown*.5)+.35*exp(-max(m.z,0.)*3.));
        He+=w*(mix(.35,.14,hh)+.05*(.5-er)*df+.045*exp(-tau*.5)*(1.-uNight)-.03*inside);
        wd+=w*t;wt+=w;if(t<.12)ne+=e*min(fine,.12-t);T*=tr;
      }
      else t+=max(fine*.5,-G*.2);
      t+=fine;
    }
  }
  float al=1.-T,cd=wt>1e-4?wd/wt:1000.;
  if(T<.02){float k=1./al;Lo*=k;Hi*=k;At*=k;Ab*=k;He*=k;al=1.;T=0.;}
  if(al>0.){float k=1.-smoothstep(uMaxT*.6,uMaxT*.98,cd);Lo*=k;Hi*=k;At*=k;Ab*=k;He*=k;al*=k;T=1.-al;}
  vec4 o=vec4(0);float heat=0.;
  if(al>.0015){
    vec3 wp=uCamPos+d*(cd*1000.);
    vec3 kl=atmoKeyLight(vec3(wp.x,${f(CLOUD_BASE)},wp.z)),kh=atmoKeyLight(vec3(wp.x,${f(CLOUD_TOP)},wp.z));
    vec3 c=(kl*Lo+kh*Hi+atmoAmbient(vec3(0,1,0))*At+atmoAmbient(vec3(0,-1,0))*Ab)/al;
    o=vec4(atmoApply(c,wp)*al,al);heat=heatApply(He/al,d*(cd*1000.))*al;
  }
  float ct;vec4 ci=cirrus(d,dep,cs,ct);
  if(ci.a>.001){
    vec3 wp=uCamPos+d*(ct*1000.);
    vec3 c=atmoApply((atmoKeyLight(vec3(wp.x,8800.,wp.z))*ci.r/ci.a+atmoAmbient(vec3(0,1,0))*.8),wp)*ci.a;float ch=heatApply(.10,d*(ct*1000.))*ci.a*.8;
    if(uCam.y<${f(MID_CIRRUS)}){o+=T*vec4(c,ci.a);heat+=T*ch;if(al<.02)cd=ct;}
    else{o=vec4(c,ci.a)+(1.-ci.a)*o;heat=ch+(1.-ci.a)*heat;if(al<.02)cd=ct;}
  }
  oC=min(o,vec4(60.));oD=vec4(heat,min(cd,1000.),ne/.12,dep);
}`;

// Temporal accumulation at cloud resolution.
export const RESOLVE = `
layout(location=0) out vec4 oC;layout(location=1) out vec4 oD;
uniform sampler2D tC,tD,tHC,tHD;uniform mat4 uInvViewProj,uPrevViewProj;uniform vec3 uCamDelta;uniform vec2 uLow;uniform float uReset,uMove,uPre;
vec3 toY(vec3 c){return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25)));}
vec3 toR(vec3 c){float t=c.x-c.z;return vec3(t+c.y,c.x+c.z,t-c.y);}
// linear on purpose: colour is premultiplied, so a tonemapped average would darken edges relative to their alpha
vec4 enc(vec4 c){return vec4(toY(c.rgb*uPre),c.a);}
vec4 dec(vec4 c){return max(vec4(toR(c.rgb)/uPre,c.a),vec4(0));}
vec4 hist(vec2 uv){ // Catmull-Rom, 5 taps
  vec2 p=uv*uLow,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,o=w2/w;
  vec2 a=(c-1.)/uLow,b=(c+o)/uLow,d=(c+2.)/uLow;
  vec4 s=textureLod(tHC,vec2(b.x,a.y),0.)*(w.x*w0.y)+textureLod(tHC,vec2(a.x,b.y),0.)*(w0.x*w.y)+textureLod(tHC,b,0.)*(w.x*w.y)+textureLod(tHC,vec2(d.x,b.y),0.)*(w3.x*w.y)+textureLod(tHC,vec2(b.x,d.y),0.)*(w.x*w3.y);
  return max(s/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y),vec4(0));}
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy),mx=ivec2(uLow)-1;vec2 uv=gl_FragCoord.xy/uLow;
  vec4 c=texelFetch(tC,px,0),d=texelFetch(tD,px,0),ce=enc(c),m1=ce,m2=ce*ce,sm=c*4.,sd=d*4.;float sw=4.,wn=(c.a+1e-4)/(d.g*d.g),wsum=wn,dn=wn*d.g;
  for(int k=0;k<9;k++){if(k==4)continue;ivec2 o=ivec2(k%3,k/3)-1,q=clamp(px+o,ivec2(0),mx);vec4 a=texelFetch(tC,q,0),e=enc(a);m1+=e;m2+=e*e;
    if(o.x*o.y==0){vec4 b=texelFetch(tD,q,0);float wb=(a.a+1e-4)/(b.g*b.g);dn+=wb*b.g;wsum+=wb;float w=abs(b.a-d.a)<.25*min(b.a,d.a)?2.:0.;sm+=a*w;sd+=b*w;sw+=w;}}
  dn/=wsum; // near-biased mean: a raw minimum would re-inject the march jitter into the reprojection
  m1/=9.;vec4 s=sqrt(max(vec4(0),m2/9.-m1*m1));sm/=sw;sd/=sw;
  vec4 q4=uInvViewProj*vec4(uv*2.-1.,1.,1.);vec3 dir=normalize(q4.xyz/q4.w);
  vec4 q=uPrevViewProj*vec4(dir*(dn*1000.)+uCamDelta,1.);vec2 pu=q.xy/q.w*.5+.5;
  bool ok=uReset<.5&&q.w>0.&&all(greaterThan(pu,vec2(0)))&&all(lessThan(pu,vec2(1)));
  if(!ok){oC=sm;oD=vec4(sd.rgb,d.a);return;}
  vec4 h=enc(hist(pu)),hd=textureLod(tHD,pu,0.);
  float par=sat1(uMove/max(dn*1000.,1.)*18.);                                  // how strongly this pixel's parallax breaks reprojection
  vec4 g=mix(2.,1.35,par)*s+.0015,h2=clamp(h,m1-g,m1+g);
  float cl=length((h-h2)/(g+.01)),a=mix(.05,.15,par);a=mix(a,min(.3,a*2.),sat1(cl*.5-.5));
  bool dis=abs(hd.a-d.a)>.3*min(hd.a,d.a)&&min(hd.a,d.a)<dn;if(dis)a=max(a,.35);
  vec4 cur=mix(mix(ce,enc(sm),mix(.35,.75,par)),m1,par*.7);
  oC=dec(mix(h2,cur,a));oD=vec4(mix(hd.rgb,sd.rgb,max(a,.12)),d.a);
}`.replace('void main', 'float sat1(float x){return clamp(x,0.,1.);}\nvoid main');

// Full-resolution, depth-aware composite source.
export const UPSAMPLE = `
layout(location=0) out vec4 oC;layout(location=1) out vec4 oH;
uniform sampler2D tC,tD,tDepth;uniform sampler3D tDetail;uniform mat4 uInvViewProj;uniform vec3 uVelDir;uniform vec2 uLow,uRes;uniform float uNear,uProbe,uTravel,uWisp;
vec4 C[4],D[4];vec4 W;
void cloudAt(float z,out vec4 c,out float h){
  if(z<uNear){vec4 a=vec4(0);vec2 b=vec2(0);for(int i=0;i<4;i++){a+=C[i]*W[i];b+=D[i].rb*W[i];}
    float k=1.-exp(-b.y*z);k=min(k,a.a);float n=k/max(a.a,1e-3);c=a*n;h=b.x*n;return;}
  c=vec4(0);h=0.;float s=0.;
  for(int i=0;i<4;i++){float r=abs(D[i].a-z)/min(D[i].a,z),w=W[i]*(1e-4+step(r,.22)+.02/(1e-2+r*r));float vis=D[i].a<z*1.3?1.:1.-smoothstep(z*.94,z*1.02,D[i].g);c+=C[i]*(w*vis);h+=D[i].r*w*vis;s+=w;}
  c/=s;h/=s;
}
void main(){
  ivec2 px=ivec2(gl_FragCoord.xy),mx=ivec2(uRes)-1;vec2 uv=gl_FragCoord.xy/uRes;float z=texelFetch(tDepth,px,0).g,h;
  vec4 c=textureLod(tC,uv,0.),dd=textureLod(tD,uv,0.);
  if(abs(dd.a-z)<.05*z&&z>uNear)h=dd.r; // same surface as all four low-res neighbours: plain bilinear
  else{
  vec2 lp=uv*uLow-.5,f=fract(lp);ivec2 b=ivec2(floor(lp)),lm=ivec2(uLow)-1;
  W=vec4((1.-f.x)*(1.-f.y),f.x*(1.-f.y),(1.-f.x)*f.y,f.x*f.y);float any=0.;
  for(int i=0;i<4;i++){ivec2 q=clamp(b+ivec2(i&1,i>>1),ivec2(0),lm);C[i]=texelFetch(tC,q,0);D[i]=texelFetch(tD,q,0);any=max(any,C[i].a);}
  if(any<.0008){oC=vec4(0);oH=vec4(0);return;}
  float a=texelFetch(tDepth,clamp(px+ivec2(1,0),ivec2(0),mx),0).g,e=texelFetch(tDepth,clamp(px-ivec2(1,0),ivec2(0),mx),0).g,g=texelFetch(tDepth,clamp(px+ivec2(0,1),ivec2(0),mx),0).g,k=texelFetch(tDepth,clamp(px-ivec2(0,1),ivec2(0),mx),0).g;
  float zn=min(z,min(min(a,e),min(g,k))),zf=max(z,max(max(a,e),max(g,k)));
  if(zf>zn*1.25){ // silhouette: the MSAA-resolved distance is a coverage-weighted mean, so recover the coverage and composite both surfaces
    float cf=clamp((z-zn)/(zf-zn),0.,1.);vec4 c2;float h2;cloudAt(zf,c,h);cloudAt(zn,c2,h2);c=mix(c2,c,cf);h=mix(h2,h,cf);
  }else cloudAt(z,c,h);
  }
  if(uWisp>.003){ // condensation streaming past: three concentric noise tubes around the flight path
    vec4 q4=uInvViewProj*vec4(gl_FragCoord.xy/uRes*2.-1.,1.,1.);vec3 d=normalize(q4.xyz/q4.w);float ax=dot(d,uVelDir);vec3 r=d-uVelDir*ax;float sn=length(r);r/=max(sn,1e-3);float m=0.,R=5.;
    for(int i=0;i<3;i++){float s=R*ax/max(sn,.02),dist=R/max(sn,.02);vec3 q=r*(R*.034)+uVelDir*((s+uTravel)*.01)+float(i)*.37;
      float n=textureLod(tDetail,q,0.).b*.6+textureLod(tDetail,q*3.,0.).b*.4;m+=smoothstep(.52,.95,n)*smoothstep(.10,.45,sn)*exp(-dist*.016)*step(dist*.001,z);R*=2.1;}
    float k=min(m*uWisp,.6)*smoothstep(.1,.8,c.a);vec3 col=c.rgb/max(c.a,.02);if(c.a>.02){float al=c.a+(1.-c.a)*k*.55;c=vec4(col*al*(1.+(k-.12*uWisp)*.15),al);}
  }
  oC=c;oH=vec4(h,0.,0.,c.a);
}`;

export const SHADOW = `
layout(location=0) out vec4 o;uniform vec3 uKeyDir;uniform vec4 uMap;
` + COMMON + FIELD + LIGHTDENS + `
void main(){
  vec3 L=uKeyDir;L.y=max(L.y,${SHADOW_MIN_Y});vec3 p=vec3(uMap.x+vUv.x*uMap.z,0.,uMap.y+vUv.y*uMap.z)+L*(LB/L.y);
  int n=int(clamp(10./L.y,24.,72.));float s=0.,st=(LT-LB)/L.y/float(n),lod=clamp(log2(st*.35/${f(SHAPE_KM / 128)}),1.,4.);
  ivec2 b=ivec2(gl_FragCoord.xy)&3;float j=(float((b.x*4+b.y*7+((b.x&1)*(b.y&1))*5)&15)+.5)/16.; // 4x4 pattern, removed by the blur pass
  for(int i=0;i<n;i++)s+=densCheap(p+L*(st*(float(i)+j)),lod);
  float tau=s*st*SIGMA;o=vec4(mix(exp(-tau*.45),exp(-tau*.06),.16));
}`;
export const SHADOW_BLUR = `
layout(location=0) out vec4 o;uniform sampler2D tS;
void main(){vec2 e=1./vec2(textureSize(tS,0));float s=0.,w=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){float k=float((2-abs(x))*(2-abs(y)));s+=k*textureLod(tS,vUv+vec2(x,y)*1.5*e,0.).r;w+=k;}o=vec4(s/w);}`;
