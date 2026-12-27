// fx_vapour: condensation on the jet (wing upper surface sheets, strake vortices, transonic cone) raymarched in the BODY frame, plus subtle ice/mist streaks.
//  world variant  -> worldScene mesh that follows a jet (chase view, wingman)
//  cockpit variant-> the same volume in cockpitScene, so it is depth tested against the pilot's own wings when looking over the shoulder
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { FX_BLEND } from './fx_core.js';

const VERT = PRECISION + COMMON + ATMO_GLSL + `
uniform vec3 uMin,uMax,uWp;out vec3 vL;flat out vec3 vKey,vAT,vAB,vT,vI;
void main(){vL=mix(uMin,uMax,position+.5);vKey=atmoKeyLight(uWp)*cloudShadow(uWp)/PI;vAT=atmoAmbient(vec3(0,1,0));vAB=atmoAmbient(vec3(0,-1,0));
#ifdef COCKPIT
vT=vec3(1);vI=vec3(0);
#else
vI=atmoApply(vec3(0),uWp);vT=atmoApply(vec3(1),uWp)-vI;
#endif
gl_Position=projectionMatrix*modelViewMatrix*vec4(vL,1.);}`;
const FRAG = PRECISION + OUT + COMMON + `
in vec3 vL;flat in vec3 vKey,vAT,vAB,vT,vI;uniform vec3 uMin,uMax,uEye,uSb,uUb;uniform vec4 uK;uniform float uT;uniform sampler3D uNoise;uniform mat4 modelMatrix;
const float YW=-.72;
float le(float x){return x<2.25?mix(3.3,4.55,sat((x-1.3)/.95)):mix(4.55,6.63,(x-2.25)/3.08);}
float te(float x){return mix(9.06,8.17,(x-1.79)/3.54);}
// uK: x sheet, y strake vortex, z cone, w turbulence phase
float dens(vec3 p,out float core){float ax=abs(p.x),d=0.;core=0.;vec3 q=vec3(p.xy,p.z-uT*58.);float sd=sign(p.x);
  vec2 n=textureLod(uNoise,q*vec3(.19,.24,.07)+sd*.21,0.).rg,m=textureLod(uNoise,q*vec3(.55,.62,.17)-sd*.13,0.).rg;float nn=n.r*.4+n.g*.3+m.g*.3;
  float Y=p.y-YW;
  if(uK.x>.001&&Y>.0&&ax>1.1){float L=le(ax),E=te(ax),c=(p.z-L)/(E-L),span=smoothstep(1.2,1.9,ax)*(1.-smoothstep(4.3,5.45,ax));
    float ht=(.1+.5*pow(sat(c),.8))*(.55+.75*uK.x)*(1.25-.12*ax),lift=.12*max(c-.8,0.);
    float s=smoothstep(.1,.34,c+.22*(nn-.5))*(1.-smoothstep(.72+.25*uK.x,1.15+.55*uK.x,c+.55*(nn-.5)));
    float y=max(Y-lift,0.)/ht;d+=uK.x*span*s*smoothstep(0.,.05,Y)*exp(-y*y*1.4)*sat(nn*2.6-.72+.7*uK.x-.35*y)*3.4;}
  if(uK.y>.001){float t=(p.z-2.2)/8.;if(t>0.){vec2 cc=vec2(mix(1.45,2.35,sat(t)),YW+mix(.42,.95,t)+.06*sin(p.z*1.3-uT*31.));vec2 r=vec2(ax,p.y)-cc;float a=p.z*2.2-uT*40.;float R=.09+.3*t+.05*sin(a+atan(r.y,r.x)*2.);
    float g=exp(-dot(r,r)/(R*R));core=g*uK.y;d+=uK.y*g*smoothstep(0.,.1,t)*(1.-smoothstep(.8,1.2,t+.3*(nn-.5)))*4.2*(.55+.9*nn);}}
  if(uK.z>.001){vec2 r=p.xy-vec2(0,-.8);vec2 cn=textureLod(uNoise,q*vec3(.17,.17,.06),0.).rg;float cv=cn.r*.5+cn.g*.5,rho=length(r),zf=5.1+(rho-1.)*.42+.3*(cn.r-.5),z=p.z-zf;
    float s=smoothstep(0.,.22,z)*exp(-max(z,0.)/(.55+.27*rho))*smoothstep(.7,1.7,rho)*(1.-smoothstep(4.1,5.9,rho+1.8*(cv-.5)));d+=uK.z*s*sat(cv*2.2-.35)*.95;}
  return d;}
void main(){
  vec3 D=normalize(vL-uEye),iv=1./(abs(D)+1e-6)*sign(D+1e-9),a=(uMin-uEye)*iv,b=(uMax-uEye)*iv,lo=min(a,b),hi=max(a,b);float t0=max(max(lo.x,lo.y),max(lo.z,.4)),t1=min(hi.x,min(hi.y,hi.z));
  // analytic occluders: fuselage, wings, fins (no scene depth in this pass)
  vec3 S=vec3(1.45,.93,7.6),o=(uEye-vec3(0,-.95,5.2))/S,dd=D/S;float A=dot(dd,dd),B=dot(o,dd),C=dot(o,o)-1.,q=B*B-A*C;if(q>0.){float t=(-B-sqrt(q))/A;if(t>0.)t1=min(t1,t);}
  float tw=(YW-uEye.y)/D.y;if(tw>0.){vec3 h=uEye+D*tw;float x=abs(h.x);if(x>1.&&x<5.33&&h.z>le(x)&&h.z<te(x)||x>.8&&x<3.42&&h.z>(x<1.6?10.75:mix(9.35,10.38,(x-1.9)/1.52))&&h.z<mix(12.35,11.74,(x-1.01)/2.41))t1=min(t1,tw);}
  for(int i=0;i<2;i++){float s=i==0?1.:-1.;vec3 N=vec3(.941*s,-.337,0.),P=vec3(1.45*s,-.6,8.15);float t=dot(P-uEye,N)/dot(D,N);if(t>0.){vec3 h=uEye+D*t;float v=(h.y+.6)/1.98;if(v>0.&&v<1.&&h.z>mix(8.15,10.18,v)&&h.z<mix(10.55,11.47,v))t1=min(t1,t);}}
  if(t1<=t0)discard;
  const int NS=22;float ds=(t1-t0)/float(NS),j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5,T=1.;vec3 col=vec3(0);float mu=dot(D,uSb),g1=.72,k=1.+g1*g1-2.*g1*mu,ph=mix(.75,(1.-g1*g1)/(k*sqrt(k)),.45);
  vec3 amb=mix(vAB,vAT,.62),kc=vKey*min(ph,3.2);
  for(int i=0;i<NS;i++){vec3 p=uEye+D*(t0+(float(i)+.5+j*.8)*ds);float co,d=dens(p,co);if(d<.002)continue;float c2,l=dens(p+uSb*.4,c2),st=1.-exp(-d*ds);col+=T*st*(kc*(.25+.75*exp(-l*.5))+amb);T*=1.-st;if(T<.03)break;}
  float al=1.-T;if(al<.002)discard;float dist=(t0+t1)*.5;
#ifdef COCKPIT
  oColor=vec4(col,al);oData=vec4(vec2(.5)*al,dist*al,al);
#else
  oColor=vec4(col*vT+vI*al,al);oData=vec4(.47*al,dist*.001*al,0.,al);
#endif
}`;

export function createVapour(ctx, noise, cockpit) {
  const box = new THREE.BoxGeometry(1, 1, 1), U = { ...ctx.U, uNoise: { value: noise }, uMin: { value: new THREE.Vector3(-5.7, -.78, 2) }, uMax: { value: new THREE.Vector3(5.7, 1.1, 12.5) }, uEye: { value: new THREE.Vector3() }, uSb: { value: new THREE.Vector3() }, uUb: { value: new THREE.Vector3() }, uK: { value: new THREE.Vector4() }, uT: { value: 0 }, uWp: { value: new THREE.Vector3() } };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG.replace('uniform mat4 modelMatrix;', ''), uniforms: U, defines: cockpit ? { COCKPIT: 1 } : {}, side: THREE.FrontSide, ...FX_BLEND });
  const mesh = new THREE.Mesh(box, m), qi = new THREE.Quaternion(); mesh.frustumCulled = false; mesh.renderOrder = 2100; mesh.visible = false; (cockpit ? ctx.cockpitScene : ctx.worldScene).add(mesh);
  return { mesh,
    // sheet/vortex/cone 0..1
    update(on, pos, quat, sheet, vortex, cone, t) {
      mesh.visible = on && (sheet > .004 || vortex > .004 || cone > .004); if (!mesh.visible) return;
      U.uK.value.set(sheet, vortex, cone, 0); U.uT.value = t % 512; U.uWp.value.copy(pos); qi.copy(quat).invert(); U.uSb.value.copy(ctx.U.uKeyDir.value).applyQuaternion(qi);
      if (cone > .004) { U.uMin.value.set(-6.4, -7, 2); U.uMax.value.set(6.4, 5.6, 14); } else { U.uMin.value.set(-5.7, -.78, 2); U.uMax.value.set(5.7, 1.1, 12.5); }
      if (cockpit) U.uEye.value.copy(ctx.cockpitCamera.position); else { mesh.position.copy(pos); mesh.quaternion.copy(quat); U.uEye.value.copy(ctx.worldCamera.position).sub(pos).applyQuaternion(qi); }
      const e = U.uEye.value, a = U.uMin.value, b = U.uMax.value, inside = e.x > a.x - 3 && e.x < b.x + 3 && e.y > a.y - 3 && e.y < b.y + 3 && e.z > a.z - 3 && e.z < b.z + 3, sd = inside ? THREE.BackSide : THREE.FrontSide; if (m.side !== sd) m.side = sd;
    } };
}

// world-fixed crystals/droplets wrapped around the camera, stretched by the relative airspeed
export function createStreaks(ctx, N = 260) {
  const B = 84, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const s = new Float32Array(N * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random(); g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = N;
  const U = { ...ctx.U, uO: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3() }, uA: { value: 0 }, uPx: { value: .001 } };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: U, ...FX_BLEND, side: THREE.DoubleSide,
    vertexShader: PRECISION + COMMON + ATMO_GLSL + `in vec4 aS;uniform vec3 uO,uV;uniform float uA,uPx;out vec2 vQ;flat out vec4 vC;void main(){const float B=${B}.;vec3 p=mod(aS.xyz*B-uO,B)-B*.5,A=uV*.014*(.6+.8*aS.w);float d=length(p);vec3 e=p-A*(position.x-.5),V=normalize(e),w=normalize(cross(uV,V)+1e-6);float r=(.006+.014*aS.w*aS.w),px=length(e)*uPx*.75,W=max(r,px);
      float f=uA*smoothstep(B*.5,B*.3,d)*smoothstep(7.,16.,d)*min(r/px,1.);vec3 S=uKeyDir;float mu=dot(V,S),ph=.35+2.6*pow(max(mu,0.),12.);vC=vec4((atmoKeyLight(cameraPosition)/PI*ph+atmoAmbient(vec3(0,1,0)))*f,f);vQ=vec2(position.x,position.y);gl_Position=projectionMatrix*viewMatrix*vec4(e+cameraPosition+w*position.y*W*1.6,1.);}`,
    fragmentShader: PRECISION + OUT + `in vec2 vQ;flat in vec4 vC;void main(){float a=sin(vQ.x*3.14159)*max(1.-vQ.y*vQ.y,0.);oColor=vC*a;oData=vec4(.3,.02,0.,1.)*vC.a*a;}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 2200; mesh.visible = false; ctx.worldScene.add(mesh);
  return { mesh, update(alpha, vel, pix) { mesh.visible = alpha > .01; if (!mesh.visible) return; const c = ctx.worldCamera.position, w = v => ((v % B) + B) % B; U.uO.value.set(w(c.x), w(c.y), w(c.z)); U.uV.value.copy(vel); U.uA.value = alpha; U.uPx.value = pix; } };
}
