// Half-resolution horizon GTAO for the world and cockpit MRTs.
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';

const OUT = 'layout(location=0) out vec4 o;';

const RAW = OUT + `
uniform sampler2D tWD,tCD;
uniform mat4 uInvW,uInvCk,uViewProj,uCkViewProj;
uniform vec2 uProj,uRes;
uniform vec3 uKeyDir,uKeyBody;
uniform float uFrame,uSlices,uStrength,uNight;
vec3 rayW(vec2 p){vec4 q=uInvW*vec4(p*2.-1.,1.,1.);return normalize(q.xyz/q.w);}
vec3 rayC(vec2 p){vec4 q=uInvCk*vec4(p*2.-1.,1.,1.);return normalize(q.xyz/q.w);}
float wDist(vec4 d){return d.g/max(d.a,.0001)*1000.;}
float cDist(vec4 d){return d.z/max(d.a,.0001);}
bool wOK(vec4 d){return d.a>.12&&wDist(d)<900000.;}
bool cOK(vec4 d){return d.a>.34&&cDist(d)>.028&&cDist(d)<78.;}
vec3 wPos(vec2 uv,vec4 d){return rayW(uv)*wDist(d);}
vec3 cPos(vec2 uv,vec4 d){return rayC(uv)*cDist(d);}
vec3 wNormal(vec2 uv,vec3 p){
  vec2 tx=vec2(1./uRes.x,0.),ty=vec2(0.,1./uRes.y);vec4 ax=textureLod(tWD,uv+tx,0.),ay=textureLod(tWD,uv+ty,0.);
  if(!wOK(ax)||!wOK(ay))return normalize(-p);vec3 n=normalize(cross(wPos(uv+tx,ax)-p,wPos(uv+ty,ay)-p));return dot(n,-p)<0.?-n:n;
}
vec3 cNormal(vec4 d){float a=max(d.a,.0001);vec2 n=d.xy/a*2.-1.;return normalize(vec3(n,sqrt(max(0.,1.-dot(n,n)))));}
float horizonW(vec2 uv,vec3 p,vec3 n,float r){vec4 d=textureLod(tWD,uv,0.);if(!wOK(d))return 0.;vec3 v=wPos(uv,d)-p;float l=length(v);if(l<.001||l>r*2.35)return 0.;float th=1.-smoothstep(r*1.15,r*2.2,abs(wDist(d)-length(p)));return smoothstep(0.,.34,max(dot(n,v/l)-.035,0.))*exp(-l/max(r,.001))*th;}
float horizonC(vec2 uv,vec3 p,vec3 n,float r){vec4 d=textureLod(tCD,uv,0.);if(!cOK(d))return 0.;vec3 v=cPos(uv,d)-p;float l=length(v);if(l<.001||l>r*2.35)return 0.;float th=1.-smoothstep(r*1.15,r*2.2,abs(cDist(d)-length(p)));return smoothstep(0.,.32,max(dot(n,v/l)-.028,0.))*exp(-l/max(r,.001))*th;}
float shadowW(vec2 uv,vec3 p,vec3 n,float r){vec4 c=uViewProj*vec4(p,1.),k=uViewProj*vec4(p+uKeyDir*max(r*2.,.35),1.);vec2 d=(k.xy/max(k.w,.0001)-c.xy/max(c.w,.0001))*.5;float dl=length(d);if(dl<1e-5)return 0.;d/=dl;float s=0.;for(int i=1;i<=3;i++){vec2 q=uv+d*dl*float(i)/3.;vec4 z=textureLod(tWD,q,0.);if(!wOK(z))continue;vec3 v=wPos(q,z)-p;float l=length(v);s+=smoothstep(.01,.28,max(dot(n,v/max(l,.001))-.02,0.))*smoothstep(r*2.4,.1,l)/3.;}return s;}
float shadowC(vec2 uv,vec3 p,vec3 n,float r){vec4 c=uCkViewProj*vec4(p,1.),k=uCkViewProj*vec4(p+uKeyBody*max(r*2.,.045),1.);vec2 d=(k.xy/max(k.w,.0001)-c.xy/max(c.w,.0001))*.5;float dl=length(d);if(dl<1e-5)return 0.;d/=dl;float s=0.;for(int i=1;i<=3;i++){vec2 q=uv+d*dl*float(i)/3.;vec4 z=textureLod(tCD,q,0.);if(!cOK(z))continue;vec3 v=cPos(q,z)-p;float l=length(v);s+=smoothstep(.008,.24,max(dot(n,v/max(l,.001))-.018,0.))*smoothstep(r*2.4,.01,l)/3.;}return s;}
void main(){
  vec2 uv=vUv;vec4 wd=textureLod(tWD,uv,0.),cd=textureLod(tCD,uv,0.);float wa=1.,wc=1.,ca=1.,cc=1.;
  if(wOK(wd)){float d=wDist(wd);vec3 p=wPos(uv,wd),n=wNormal(uv,p);float fine=max(.055,d*.0018),room=min(420.,max(.32,d*.012)),oc=0.,oa=0.;
    for(int i=0;i<4;i++){if(float(i)>=uSlices)continue;float a=1.5707963*float(i)+fract(sin(float(i)*19.17+uFrame*.013))*.20;vec2 e=vec2(cos(a),sin(a));float sf=fine/(max(d,.1)*max(uProj.x,.01))*.5,sr=room/(max(d,.1)*max(uProj.x,.01))*.5;float x=horizonW(uv+e*sf,p,n,fine),y=horizonW(uv+e*sr,p,n,room),xo=horizonW(uv-e*sf,p,n,fine),yo=horizonW(uv-e*sr,p,n,room);oc+=x+xo;oa+=x+xo+y+yo;}
    float fade=1.-smoothstep(1800.,11000.,d),sh=shadowW(uv,p,n,room);wa=1.-clamp((oa*.25+sh*.9)*uStrength*fade,0.,.82)*.72;wc=1.-clamp((oc*.25+sh*.55)*uStrength*fade,0.,.9)*.82;
  }
  if(cOK(cd)){float d=cDist(cd);vec3 p=cPos(uv,cd),n=cNormal(cd);float fine=.03,room=.35,oc=0.,oa=0.;
    for(int i=0;i<4;i++){if(float(i)>=uSlices)continue;float a=1.5707963*float(i)+fract(sin(float(i)*11.73+uFrame*.017))*.18;vec2 e=vec2(cos(a),sin(a));float sf=fine/(max(d,.03)*max(uProj.x,.01))*.5,sr=room/(max(d,.03)*max(uProj.x,.01))*.5;float x=horizonC(uv+e*sf,p,n,fine),y=horizonC(uv+e*sr,p,n,room),xo=horizonC(uv-e*sf,p,n,fine),yo=horizonC(uv-e*sr,p,n,room);oc+=x+xo;oa+=x+xo+y+yo;}
    float edge=smoothstep(.34,.7,cd.a),sh=shadowC(uv,p,n,room);ca=1.-clamp((oa*.25+sh*.95)*uStrength*edge,0.,.88)*.78;cc=1.-clamp((oc*.25+sh*.7)*uStrength*edge,0.,.94)*.87;
  }
  o=vec4(wa,wc,ca,cc);
}`;

const TEMP = OUT + `
uniform sampler2D tRaw,tHist;uniform vec2 uLow;uniform float uHistory,uReset;
void main(){vec2 t=1./uLow;vec4 c=textureLod(tRaw,vUv,0.),h=textureLod(tHist,vUv,0.),s=c*.34;float sw=.34;
  for(int i=0;i<4;i++){vec2 q=vec2(i==0?1.:i==1?-1.:0.,i==2?1.:i==3?-1.:0.)*t;s+=textureLod(tRaw,vUv+q,0.)*.165;sw+=.165;}c=s/sw;
  vec4 lo=c,hi=c;for(int i=0;i<4;i++){vec2 q=vec2(i==0?1.:i==1?-1.:0.,i==2?1.:i==3?-1.:0.)*t;vec4 z=textureLod(tRaw,vUv+q,0.);lo=min(lo,z);hi=max(hi,z);}h=clamp(h,lo-.035,hi+.035);o=mix(c,h,(1.-uReset)*uHistory);
}`;

const UPSAMPLE = OUT + `
uniform sampler2D tAO,tWD,tCD;uniform vec2 uLow;uniform float uDebug;
// The half-resolution texture is already linearly filtered. Use the full-res
// depth derivative as the edge test rather than four extra depth reads per
// pixel. At a silhouette, fade toward open visibility to prevent a halo.
vec4 sampleAO(vec2 uv,bool world){vec4 z=world?textureLod(tWD,uv,0.):textureLod(tCD,uv,0.);float zd=world?z.g/max(z.a,.001):z.z/max(z.a,.001);float edge=smoothstep(.025,.18,fwidth(zd)/max(zd,.05));return mix(textureLod(tAO,uv,0.),vec4(1),edge*.62);}
void main(){vec4 w=sampleAO(vUv,true),c=sampleAO(vUv,false);if(uDebug>.5){float d=uDebug<1.5?w.r:uDebug<2.5?w.g:uDebug<3.5?c.b:c.a;o=vec4(vec3(d),1.);return;}o=vec4(w.r,w.g,c.b,c.a);}`;

export function create(ctx,S){
  const R=ctx.renderer,N=v=>({value:v});
  const u={tWD:N(null),tCD:N(null),tRaw:N(null),tHist:N(null),tAO:N(null),uInvW:S.uInvW,uInvCk:S.uInvCk,uProj:S.uProj,uRes:ctx.U.uRes,uKeyDir:ctx.U.uKeyDir,uKeyBody:N(new THREE.Vector3()),uFrame:N(0),uSlices:N(4),uStrength:N(.95),uNight:ctx.U.uNight,uViewProj:ctx.U.uViewProj,uCkViewProj:N(new THREE.Matrix4()),uLow:N(new THREE.Vector2()),uHistory:N(.78),uReset:N(1),uDebug:S.uAODebug||N(0)};
  const raw=fsMaterial(COMMON+RAW,u),temp=fsMaterial(COMMON+TEMP,u),up=fsMaterial(COMMON+UPSAMPLE,u);
  let rawRT,hist=[null,null],out,hi=0,reset=2,lastView='',lastCk=new THREE.Quaternion(),lastW=new THREE.Quaternion(),first=true;
  const m=new THREE.Matrix4(),qi=new THREE.Quaternion(),keyBody=u.uKeyBody.value;
  const api={texture:null,render,resize,debug:0};
  ctx.on('viewcut',()=>{reset=2;first=true;});
  function resize(w,h){rawRT?.dispose();hist[0]?.dispose();hist[1]?.dispose();out?.dispose();const lw=Math.max(2,w>>1),lh=Math.max(2,h>>1);rawRT=makeRT(lw,lh);hist=[makeRT(lw,lh),makeRT(lw,lh)];out=makeRT(w,h);u.uLow.value.set(lw,lh);reset=2;first=true;api.texture=out.texture;}
  function render({world,cockpit}){if(!rawRT)return;const ck=ctx.view==='cockpit';u.tWD.value=world.textures[1];u.tCD.value=ck?cockpit.textures[1]:S.black;u.uFrame.value=ctx.frame%1024;qi.copy(ctx.ac.quat).invert();keyBody.copy(ctx.U.uKeyDir.value).applyQuaternion(qi);m.makeRotationFromQuaternion(qi.copy(ctx.cockpitCamera.quaternion).invert());u.uCkViewProj.value.multiplyMatrices(ctx.cockpitCamera.projectionMatrix,m);const move=Math.max(ctx.cockpitCamera.quaternion.angleTo(lastCk),ctx.worldCamera.quaternion.angleTo(lastW));if(first||ctx.view!==lastView){reset=2;first=false;}lastView=ctx.view;lastCk.copy(ctx.cockpitCamera.quaternion);lastW.copy(ctx.worldCamera.quaternion);u.uHistory.value=reset?0:THREE.MathUtils.clamp(.80-move*4.5,.12,.80);u.uReset.value=reset?1:0;u.uStrength.value=ctx.quality==='low'?.72:ctx.quality==='medium'?.84:.95;u.uSlices.value=ctx.quality==='low'?3:4;u.tRaw.value=rawRT.texture;runPass(R,raw,rawRT);const old=hist[hi],next=hist[hi^=1];u.tHist.value=old.texture;runPass(R,temp,next);u.tAO.value=next.texture;runPass(R,up,out);if(reset>0)reset--;}
  Object.defineProperties(api,{debug:{get:()=>u.uDebug.value,set:v=>{u.uDebug.value=Number(v)||0;}},rawTexture:{get:()=>rawRT?.texture||null},historyTexture:{get:()=>hist[hi]?.texture||null}});return api;
}
