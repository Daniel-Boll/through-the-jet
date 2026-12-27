// Structured participating media for the visible world. The pass deliberately
// avoids a uniform aerial-fog term because atmosphere.js already owns that job.
// It contributes sparse sun shafts, shadowed air, and a short fjord mist slab.
import * as THREE from 'three';
import { fsMaterial, makeRT, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
import { ATMO_GLSL } from '../world/atmosphere.js';

const OUT = 'layout(location=0) out vec4 o;';
const TERRAIN_SIZE = 96000.;
const TRACE_STEPS = 8;
const MIST_STEPS = 6;

const TRACE = OUT + `
uniform sampler2D tDepth,tCloud,uTH;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos,uJetPos;
uniform float uFrame,uMotion,uTime,uMaxT,uAfterburner;
` + COMMON + ATMO_GLSL + `
float groundHeight(vec2 xz){
  if(max(abs(xz.x),abs(xz.y))>47500.) return -200.;
  return textureLod(uTH,xz/${TERRAIN_SIZE.toFixed(1)}+.5,5.).r;
}
float ridgeHit(vec3 p,float d){
  vec3 q=p+uKeyDir*d;
  float h=groundHeight(q.xz), line=p.y+uKeyDir.y*d;
  return smoothstep(line-45.,line+120.,h);
}
float terrainVisibility(vec3 p){
  // Growing tests reach the ten-kilometre shadow lengths produced by a 3--8 degree sun.
  if(uKeyDir.y<.018) return .58;
  float b=0.;
  b=max(b,ridgeHit(p,400.));
  b=max(b,ridgeHit(p,1200.));
  b=max(b,ridgeHit(p,3000.));
  b=max(b,ridgeHit(p,6500.));
  b=max(b,ridgeHit(p,11000.));
  return 1.-b;
}
float patchMask(vec2 xz){
  vec2 q=xz*.00023+uTime*vec2(.0009,-.00065);
  float n=.62*vnoise(q)+.38*vnoise(q*2.35+vec2(9.7,3.2));
  return smoothstep(.49,.72,n);
}
float shaftDensity(vec3 p,float sunLow){
  // A sparse, mean-subtracted structure term keeps clear-air luminance unchanged.
  float pmask=max(patchMask(p.xz)-.54,0.)*2.5;
  return pmask*exp(-max(p.y,0.)/5200.)*(.35+.65*sunLow);
}
float mistDensity(vec3 p){
  float gh=groundHeight(p.xz), floor=max(gh,0.), above=max(p.y-floor,0.);
  float low=smoothstep(2600.,300.,floor);
  float water=smoothstep(18.,-35.,gh);
  float top=exp(-above/170.); // visible soft top rather than a 3 km veil
  float pmask=mix(.25,1.10,patchMask(p.xz));
  return top*(.72*low+.96*water)*pmask;
}
float jetShadow(vec3 p){
  float r=length(p-uJetPos);
  return smoothstep(42.,7.,r)*smoothstep(180.,20.,r);
}
float phaseKey(float c){
  const float g=.62;
  float den=1.+g*g-2.*g*c;
  float hg=(1.-g*g)/(4.*PI*pow(max(den,1e-3),1.5));
  return clamp(.10+.90*hg/.858,0.,1.);
}
void main(){
  vec4 dep=textureLod(tDepth,vUv,0.);
  float sceneT=dep.g*1000.;
  vec4 q=uInvViewProj*vec4(vUv*2.-1.,1.,1.);
  vec3 d=normalize(q.xyz/q.w);
  float maxT=min(max(sceneT,3.5),uMaxT);
  if(sceneT<.003||maxT<=3.6){o=vec4(0.,0.,0.,1.);return;}
  float ign=h12(gl_FragCoord.xy*1.37+vec2(17.3,41.1))-.5;
  float jitter=ign*clamp(uMotion/5.,0.,1.);
  float sunLow=1.-smoothstep(.16,.58,max(uSunDir.y,0.));
  float night=uNight;
  float gain=mix(.52,2.05,sunLow)*mix(1.,.72,night);
  vec3 key=uKeyColor*gain;
  float ph=phaseKey(dot(d,uKeyDir));
  float tr=1.; vec3 L=vec3(0.);

  // Long, exponentially distributed shaft march. It has no uniform extinction.
  float ds=(maxT-3.5)/float(${TRACE_STEPS});
  for(int i=0;i<${TRACE_STEPS};i++){
    float f=(float(i)+.5+jitter*.32)/float(${TRACE_STEPS});
    float t=3.5+pow(f,1.28)*(maxT-3.5);
    vec3 p=uCamPos+d*t;
    float rho=shaftDensity(p,sunLow);
    float vis=clamp(cloudShadow(p)*terrainVisibility(p)-jetShadow(p)*.18,0.,1.);
    float shadowExt=rho*(1.-vis)*(2.4e-5+7.0e-5*sunLow)*ds;
    float source=rho*vis*(4.e-6+1.2e-5*sunLow)*ds;
    L+=tr*key*(.06+.28*ph)*max(vis-.58,0.)*source;
    tr*=exp(-shadowExt);
  }

  // Analytic intersection with the 15..850 m mist layer, followed by a short
  // separate march. This resolves a thin valley cap even when the shaft march spans 30 km.
  if(abs(d.y)>.012){
    float ta=(15.-uCamPos.y)/d.y, tb=(850.-uCamPos.y)/d.y;
    float enter=max(3.5,min(ta,tb)), exit=min(maxT,max(ta,tb));
    if(exit>enter+.5){
      float md=(exit-enter)/float(${MIST_STEPS});
      for(int i=0;i<${MIST_STEPS};i++){
        float f=pow((float(i)+.5)/float(${MIST_STEPS}),1.55);
        vec3 p=uCamPos+d*(enter+f*(exit-enter));
        float rho=mistDensity(p);
        float vis=cloudShadow(p);
        if((i&1)==0) vis*=terrainVisibility(p);
        vis=clamp(vis-jetShadow(p)*.18,0.,1.);
        float ext=rho*(1.-vis)*(4.0e-5+8.0e-5*sunLow)*md;
        float source=rho*vis*(1.2e-5+3.e-5*sunLow)*md;
        L+=tr*key*(.08+.32*ph)*max(vis-.50,0.)*source;
        tr*=exp(-ext);
      }
    }
  }
  // DAS/IR uses a separate chain in post.js and never samples this texture. Cloud color is premultiplied and composited once in litWorld. No cloud-alpha
  // multiplication occurs here, so air in front of a cloud remains eligible to glow.
  o=vec4(L,tr);
}`;

const RESOLVE = OUT + `
uniform sampler2D tCurrent,tHistory,tDepth;
uniform mat4 uInvViewProj,uPrevViewProj;
uniform vec3 uCamPos,uPrevCamPos;
uniform vec2 uLow;
uniform float uReset,uMotion,uMaxT;
void main(){
  vec4 cur=textureLod(tCurrent,vUv,0.), dep=textureLod(tDepth,vUv,0.);
  vec4 q=uInvViewProj*vec4(vUv*2.-1.,1.,1.);
  vec3 d=normalize(q.xyz/q.w);
  float z=min(max(dep.g*1000.,3.5),uMaxT);
  vec3 world=uCamPos+d*z;
  vec4 prev=uPrevViewProj*vec4(world-uPrevCamPos,1.);
  vec2 pu=prev.xy/max(prev.w,1e-5)*.5+.5;
  bool valid=uReset<.5&&prev.w>0.&&all(greaterThan(pu,vec2(.002)))&&all(lessThan(pu,vec2(.998)));
  vec4 hist=valid?textureLod(tHistory,pu,0.):cur;
  float k=valid?mix(.88,.32,clamp(uMotion/110.,0.,1.)):0.;
  vec3 lo=cur.rgb-vec3(.028+.07*uMotion/110.);
  vec3 hi=cur.rgb+vec3(.028+.07*uMotion/110.);
  hist.rgb=clamp(hist.rgb,lo,hi);
  o=vec4(mix(cur.rgb,hist.rgb,k),mix(cur.a,hist.a,k));
}`;

export function create(ctx,S){
  const R=ctx.renderer,U=ctx.U;
  const black=new THREE.DataTexture(new Uint8Array([0,0,0,0]),1,1); black.needsUpdate=true;
  const N=v=>({value:v});
  const low=N(new THREE.Vector2()),motion=N(0),reset=N(1),frame=N(0),maxT=N(30000),jet=N(new THREE.Vector3());
  const uTrace={...U,tDepth:N(black),tCloud:N(black),uTH:U.uTH,uLow:low,uMotion:motion,uReset:reset,uFrame:frame,uMaxT:maxT,uJetPos:jet,uTime:U.uTime,uAfterburner:N(0)};
  const uResolve={...U,tCurrent:N(black),tHistory:N(black),tDepth:N(black),uLow:low,uReset:reset,uMotion:motion,uMaxT:maxT};
  const mTrace=fsMaterial(TRACE,uTrace),mResolve=fsMaterial(RESOLVE,uResolve);
  let trace=null,hist=[null,null],hi=0,W=2,H=2,texture=null,lastQuality='';
  const dCam=new THREE.Vector3(); let clear=true;
  function resize(w,h){
    W=w; H=h; trace?.dispose(); hist[0]?.dispose(); hist[1]?.dispose();
    const scale=ctx.quality==='low'?.22:ctx.quality==='medium'?.27:ctx.quality==='ultra'?.36:.30;
    const lw=Math.max(2,Math.ceil(w*scale)),lh=Math.max(2,Math.ceil(h*scale));
    trace=makeRT(lw,lh); hist=[makeRT(lw,lh),makeRT(lw,lh)]; hi=0; low.value.set(lw,lh);
    texture=hist[0].texture; uResolve.tHistory.value=texture; clear=true; lastQuality=ctx.quality;
  }
  function render({world,clouds}){
    if(!trace||!world?.textures?.[1]) return;
    if(lastQuality!==ctx.quality) resize(W,H);
    uTrace.tDepth.value=uResolve.tDepth.value=world.textures[1];
    uTrace.tCloud.value=clouds?.color||black;
    uTrace.uFrame.value=ctx.frame%1024;
    dCam.copy(U.uCamPos.value).sub(U.uPrevCamPos.value);
    const move=Math.min(240,dCam.length()+ctx.ac.omega.length()*1200+ctx.head.vel.length()*120);
    motion.value=move; uTrace.uMotion.value=move; jet.value.copy(ctx.ac.pos);
    uTrace.uAfterburner.value=ctx.ac.afterburner||0;
    if(move>120) clear=true; reset.value=clear?1:0;
    runPass(R,mTrace,trace);
    const next=hist[hi^1]; uResolve.tCurrent.value=trace.texture; uResolve.tHistory.value=hist[hi].texture;
    runPass(R,mResolve,next); hi^=1; texture=hist[hi].texture; clear=false;
  }
  ctx.on('viewcut',()=>{clear=true;});
  return {get texture(){return texture;},render,resize};
}
