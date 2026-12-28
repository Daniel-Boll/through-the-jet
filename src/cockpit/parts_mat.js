// Cockpit "uber" material: one MeshStandardMaterial patch shared by the merged static mesh, the skinned (moving) mesh, the engraved panels and the display glass.
import * as THREE from 'three';
import { cockpitMat } from '../core/materials.js';
import { ATMO_GLSL } from '../world/atmosphere.js';
import { VOL } from './parts_tex.js';

// Lights that exist only inside the tub: display glow, map/flood lights. P,N in body space. Returns irradiance/PI.
export const TUB_LIGHT = `
uniform vec3 uGlow,uFlood;
vec3 tubLight(vec3 P,vec3 N,float vis){
  vec3 L=vec3(clamp(P.x,-.2,.2),-.295,-.54)-P;float d2=dot(L,L);L*=inversesqrt(d2+1e-5);
  float g=.103*max(dot(N,L)*.85+.15,0.)*max(dot(-L,vec3(0.,.342,.94)),0.)/(3.1416*d2+.103);
  float f=0.;if(uFlood.g>1e-6)for(int s=-1;s<=1;s+=2){vec3 A=vec3(float(s)*.27,-.165,-.555)-P;float a2=dot(A,A);A*=inversesqrt(a2);vec3 ax=normalize(vec3(-float(s)*.25,-.62,.74));f+=max(dot(N,A)*.8+.2,0.)*smoothstep(-.1,.75,dot(-A,ax))/(a2*9.+.5);
   A=vec3(float(s)*.50,-.44,-.12)-P;A.z*=.55;a2=dot(A,A);A*=inversesqrt(a2);f+=.55*max(dot(N,A)*.8+.2,0.)*smoothstep(-.15,.7,dot(-A,vec3(-float(s)*.35,-.94,0.)))/(a2*14.+.35);}
  return uGlow*g*mix(.4,1.,vis)+uFlood*f*mix(.55,1.,vis);}
`;
const VERT_HEAD = `
in vec4 aC;in vec4 aM;out vec4 vC;out vec4 vMt;out vec2 vDU;out vec3 vBP;out vec3 vBN;flat out float vLay;`;
const FRAG_HEAD = `
in vec4 vC;in vec4 vMt;in vec2 vDU;in vec3 vBP;in vec3 vBN;flat in float vLay;
uniform sampler2DArray tDet;uniform highp sampler3D tVis;uniform vec3 uVMin,uVSz;uniform vec4 uGear;uniform vec3 uLegend;
vec3 cGrad;float cFuzz;float cWear;vec4 cVis;
#ifdef PANEL
uniform sampler2D tPA,tPB;in vec2 vPU;
#endif
float csat(float x){return clamp(x,0.,1.);}`;
const MAP = `
{ float lay=floor(vLay*32.+.5);bool tri=lay>15.5;if(tri)lay-=16.;cFuzz=0.;cGrad=vec3(0.);vec3 alb=vC.rgb*vC.rgb;float rr=vMt.x,mt=vMt.y;vec4 dt;vec2 ds;
  if(tri){vec3 w=pow(abs(normalize(vBN)),vec3(5.));w/=w.x+w.y+w.z;w=max(w-.06,0.);w/=w.x+w.y+w.z;vec3 q=vBP*vDU.x,qx=dFdx(q),qy=dFdy(q);vec4 a=vec4(.5),b=a,c=a;if(w.x>0.)a=textureGrad(tDet,vec3(q.zy,lay),qx.zy,qy.zy);if(w.y>0.)b=textureGrad(tDet,vec3(q.xz,lay),qx.xz,qy.xz);if(w.z>0.)c=textureGrad(tDet,vec3(q.xy,lay),qx.xy,qy.xy);dt=a*w.x+b*w.y+c*w.z;
    vec2 A=a.xy*2.-1.,B=b.xy*2.-1.,C=c.xy*2.-1.;cGrad=vec3(0.,A.y,A.x)*w.x+vec3(B.x,0.,B.y)*w.y+vec3(C.xy,0.)*w.z;
    if(lay==1.){vec3 p=vBP*2.6;vec4 a2=texture(tDet,vec3(p.zy,6.)),c2=texture(tDet,vec3(p.xy,6.)),b2=texture(tDet,vec3(p.xz,6.));vec2 A2=a2.xy*2.-1.,B2=b2.xy*2.-1.,C2=c2.xy*2.-1.;cGrad+=(vec3(0.,A2.y,A2.x)*w.x+vec3(B2.x,0.,B2.y)*w.y+vec3(C2.xy,0.)*w.z)*1.;dt.a*=(a2.a*w.x+b2.a*w.y+c2.a*w.z)*2.;}
    cGrad=mat3(viewMatrix)*cGrad;}
  else{dt=texture(tDet,vec3(vDU,lay));ds=dt.xy*2.-1.;if(lay==1.){vec4 f=texture(tDet,vec3(vDU*.15,6.));ds+=(f.xy*2.-1.)*1.;dt.a*=f.a*2.;}
    vec3 p1=dFdx(vViewP),p2=dFdy(vViewP);vec2 d1=dFdx(vDU),d2=dFdy(vDU);vec3 N0=normalize(vNormal),q2=cross(p2,N0),q1=cross(N0,p1),T=q2*d1.x+q1*d2.x,B=q2*d1.y+q1*d2.y;float iv=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20));cGrad=(T*ds.x+B*ds.y)*iv;}
  #ifdef PANEL
    vec4 pa=texture(tPA,vPU),pb=texture(tPB,vPU);alb=pa.rgb*pa.rgb;rr=pb.z;vec2 ps=pb.xy*2.-1.;
    {vec3 p1=dFdx(vViewP),p2=dFdy(vViewP);vec2 d1=dFdx(vPU),d2=dFdy(vPU);vec3 N0=normalize(vNormal),q2=cross(p2,N0),q1=cross(N0,p1),T=q2*d1.x+q1*d2.x,B=q2*d1.y+q1*d2.y;cGrad+=normalize(T+1e-12)*ps.x+normalize(B+1e-12)*ps.y;}
    mt=pb.w;totalEmissiveRadiance+=uLegend*pa.a;
  #endif
  alb*=dt.a*2.;rr+=(dt.b-.5);
vec2 wx=dFdx(vDU),wy=dFdy(vDU);if(vMt.w>.3&&lay==0.){vec4 w1=textureGrad(tDet,vec3(vDU*.43+.37,0.),wx*.43,wy*.43),w2=textureGrad(tDet,vec3(vDU*2.3,2.),wx*2.3,wy*2.3),w3=textureGrad(tDet,vec3(vDU*1.3+.2,7.),wx*1.3,wy*1.3);cWear=smoothstep(.0,.16,vMt.w-1.0+(w1.b-.52)*1.5+(w2.a-.5)*.5)*(.5+.5*w3.a);alb=mix(alb,vec3(.26,.255,.245),cWear*.6);mt=mix(mt,.7,cWear);rr=mix(rr,.45,cWear);}
  if(lay==1.||lay==3.||lay==5.||lay==2.)cFuzz=lay==5.?.35:1.;
  if(vMt.y>.9&&vMt.x>.98){ // gear lever lamp
    totalEmissiveRadiance+=uGear.rgb*alb*uGear.a;mt=0.;rr=.3;}
  diffuseColor.rgb=alb;cRough=clamp(rr,.06,1.);cMetal=mt; }`;
const AO = `
{ vec3 bN=normalize((vec4(normal,0.)*viewMatrix).xyz),gN=normalize((vec4(normalize(vNormal)*faceDirection,0.)*viewMatrix).xyz);
  cVis=texture(tVis,(vObjP+gN*.027-uVMin)/uVSz);vec3 bent=cVis.rgb*2.-1.;float a0=cVis.a,vis=csat(a0+dot(bent,bN)),ao=vC.a;vec3 Rb=reflect(-geometryViewDir,normal);Rb=(vec4(Rb,0.)*viewMatrix).xyz;float vr=csat(a0+dot(bent,Rb)*1.2)*ao;
  vec3 amb=(irradiance+iblIrradiance)*RECIPROCAL_PI;float al=dot(amb,vec3(.3,.55,.15));
  reflectedLight.indirectDiffuse*=vis*ao;reflectedLight.indirectDiffuse+=diffuseColor.rgb*(1.-cMetal)*al*.055*(1.-vis)*ao*vec3(1.05,1.,.93);
  reflectedLight.indirectSpecular*=mix(vr*vr,vr,material.roughness);
  vec3 T=tubLight(vObjP,bN,vis*.5+.5)*ao;reflectedLight.indirectDiffuse+=diffuseColor.rgb*T;reflectedLight.indirectSpecular+=T*(.04+.5*cMetal)*(1.-material.roughness)*.6;
  float rim=pow(1.-csat(dot(normal,geometryViewDir)),3.)*cFuzz;
  reflectedLight.directDiffuse*=1.+rim*1.1;reflectedLight.indirectDiffuse*=1.+rim*1.4; }`;
const SMOOTH_DATA = `{vec3 sn=normalize(vNormal)*(gl_FrontFacing?1.:-1.);oData=vec4((sn.xy*.5+.5)*a,length(vViewP)*a,a);}`;

export function makeUniforms(ctx, tex) {
  return { tDet: { value: tex.detail }, tVis: { value: tex.vis || null }, tPA: { value: null }, tPB: { value: null }, uVMin: { value: VOL.min }, uVSz: { value: VOL.size }, uGear: { value: new THREE.Vector4(1, .05, .02, 0) }, uLegend: { value: new THREE.Color(0, 0, 0) }, uGlow: { value: new THREE.Color() }, uFlood: { value: new THREE.Color() }, uB2W: { value: new THREE.Quaternion() } };
}
export function uber(ctx, U, { panel = false, key = 'u' } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }); if (panel) m.defines = { ...m.defines, PANEL: 1 };
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + VERT_HEAD + (panel ? 'in vec2 aP;out vec2 vPU;' : ''))
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvC=aC;vMt=aM;vDU=uv;vLay=aM.z;vBP=position;vBN=normal;${panel ? 'vPU=aP;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', 'float cRough,cMetal;' + MAP).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=cRough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=cMetal;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+cGrad*faceDirection);').replace('#include <aomap_fragment>', AO);
  };
  return cockpitMat(ctx, m, { key: 'ck-' + key, head: FRAG_HEAD + TUB_LIGHT, uniforms: U, tail: SMOOTH_DATA });
}

// What a ray leaving a piece of cockpit glass sees: helmet, torso, headbox, bow, sills, otherwise open sky. Body space in, radiance out.
export const CABIN = `
#ifndef CSOFT
#define CSOFT 1.
#endif
uniform vec4 uB2W;vec3 b2w(vec3 v){return v+2.*cross(uB2W.xyz,cross(uB2W.xyz,v)+uB2W.w*v);}
float sph(vec3 p,vec3 d,vec3 c,vec3 r,float soft){vec3 o=(p-c)/r,e=d/r;float b=dot(o,e),a=dot(e,e),q=dot(o,o);float m=q-b*b/a;return b<0.?smoothstep(1.+soft*CSOFT,1.-soft*CSOFT,m):0.;}
vec3 cabin(vec3 P,vec3 R){
  vec3 W=b2w(R);vec3 sky=atmoSky(normalize(vec3(W.x,abs(W.y)*.98+.02,W.z)));if(W.y<0.)sky=mix(sky,atmoAmbient(vec3(0.,1.,0.))*.12,smoothstep(0.,-.08,W.y));
  float dk=mix(.02,.012,uNight);vec3 up=atmoAmbient(vec3(0.,1.,0.));
  // sill line: where the ray crosses the canopy surface (treat as |x|=.55 / z limits)
  float tx=(sign(R.x)*.55-P.x)/(abs(R.x)<1e-4?1e-4:R.x),tz=((R.z>0.?1.1:-1.1)-P.z)/(abs(R.z)<1e-4?1e-4:R.z),t=min(max(tx,0.),max(tz,0.));vec3 H=P+R*t;float sill=mix(-.44,-.05,smoothstep(-.4,1.1,H.z));
  float open=smoothstep(sill-.0125*CSOFT,sill+.0125*CSOFT,H.y);vec3 c=mix(up*dk,sky*.86,open);
  c=mix(c,up*.022,sph(P,R,vec3(0.,.02,.42),vec3(.22,.24,.16),.12)*step(0.,R.z));
  float hel=sph(P,R,vec3(0.,.035,.06),vec3(.135,.165,.15),.05);c=mix(c,up*.05*(.5+.9*smoothstep(-.1,.18,(P+R*.55).y)),hel);
  float vz=sph(P,R,vec3(0.,.02,-.03),vec3(.095,.05,.08),.1);c=mix(c,up*.10,vz*.7);
  c=mix(c,up*.045,sph(P,R,vec3(0.,-.42,.06),vec3(.25,.27,.17),.08));return c;}
`;
// Panoramic display + standby glass: emissive picture under coated glass, analytic cabin reflection, grease that lights up in sun and sky.
export function screenMat(ctx, U, tex) {
  const D = ctx.sys.displays, uD = { tPcd: { value: D?.pcd || null }, tSby: { value: D?.standby || null }, tGrease: { value: tex.prints }, uDisp: { value: .7 }, uPcdB: { value: 0 }, uTime: ctx.U.uTime };
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .1, metalness: 0 });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nout vec2 vDU;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDU=uv;');
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `bool sb=vDU.x>1.5;vec2 q=vDU-vec2(sb?2.:0.,0.);vec2 e=min(q,1.-q);vec4 gr=texture(tGrease,sb?q*.21+vec2(.3,.4):q);vec3 pic=(sb?texture(tSby,q).rgb:texture(tPcd,q,uPcdB).rgb);
      float vg=smoothstep(0.,sb?.03:.006,e.x)*smoothstep(0.,sb?.03:.012,e.y);diffuseColor.rgb=vec3(.0035,.004,.0045)+vec3(.036,.037,.036)*gr.r;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(.055+gr.r*.5,.05,.6);').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=0.;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=pic*uDisp*mix(.35,1.,vg)*(1.-gr.r*.25);')
      .replace('#include <aomap_fragment>', `{vec3 bN=normalize((vec4(normal,0.)*viewMatrix).xyz),Vb=(vec4(geometryViewDir,0.)*viewMatrix).xyz,Rb=reflect(-Vb,bN);float nv=clamp(dot(normal,geometryViewDir),0.,1.),F=.017+.983*pow(1.-nv,5.);
        vec3 tint=mix(vec3(.72,.86,1.18),vec3(1.1,.92,1.05),smoothstep(.95,.6,nv));reflectedLight.indirectSpecular=cabin(vObjP,Rb)*F*tint*1.15;reflectedLight.directSpecular*=.55;reflectedLight.indirectDiffuse*=.8;}`);
  };
  const r = cockpitMat(ctx, m, { key: 'ck-scr', head: 'in vec2 vDU;uniform sampler2D tPcd,tSby,tGrease;uniform float uDisp,uPcdB;uniform vec3 uCamPos;uniform float uTime;\n' + ATMO_GLSL + CABIN, uniforms: { ...ctx.U, ...uD, uB2W: U.uB2W }, tail: SMOOTH_DATA });
  r.userData.u = uD; return r;
}
