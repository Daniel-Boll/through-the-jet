// Exhaust plume (ray-marched, shock diamonds, heat channel) and light halos. Owner: aircraft.
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
const add = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor };

// o: {z, y, r (exit radius), len}. Local z runs aft from the nozzle exit.
export function buildPlume(ctx, scene, o) {
  const R = o.r * 2.1, L = o.len, g = new THREE.CylinderGeometry(R, R * .72, L, 20, 1, false); g.rotateX(Math.PI / 2); g.translate(0, 0, L / 2);
  const u = { uTime: ctx.U.uTime, uAB: { value: 0 }, uThr: { value: .6 }, uRe: { value: o.r }, uL: { value: L }, uR: { value: R }, uGain: { value: 1 } };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...add, uniforms: u, vertexShader: `out vec3 vP;flat out vec3 vO;void main(){vP=position;vO=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: PRECISION + `in vec3 vP;flat in vec3 vO;uniform float uTime,uAB,uThr,uRe,uL,uR,uGain;` + OUT + COMMON + /*glsl*/`
    float n3(vec3 p){vec2 a=p.xy+floor(p.z)*vec2(17.3,9.1);float f=fract(p.z);f=f*f*(3.-2.*f);return mix(vnoise(a),vnoise(a+vec2(17.3,9.1)),f);}
    void main(){
      vec3 d=normalize(vP-vO);float A=dot(d.xy,d.xy),B=dot(vO.xy,d.xy),C=dot(vO.xy,vO.xy)-uR*uR,D=B*B-A*C;float t0=max(distance(vP,vO),0.),t1=t0+uL;
      if(A>1e-6){if(D<0.)discard;t1=min(t1,(-B+sqrt(D))/A);} if(d.z>1e-5)t1=min(t1,(uL-vO.z)/d.z);else if(d.z<-1e-5)t1=min(t1,-vO.z/d.z);
      float len=t1-t0;if(len<=0.)discard;const int N=30;float dt=len/float(N),j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      vec3 c=vec3(0.);float h=0.;float ab=uAB,sp=uRe*2.35;
      for(int i=0;i<N;i++){vec3 p=vO+d*(t0+(float(i)+j)*dt);float z=p.z,r=length(p.xy);
        float turb=n3(vec3(p.xy*7./uRe*.45,z*3.2-uTime*34.))-.5,tw=n3(vec3(p.xy*3.5,z*1.1-uTime*19.)+7.)-.5;
        float zz=z/uRe,grow=1.+.045*zz,R=uRe*grow*(1.+.16*tw*sat(zz*.12)),q=r/R+turb*.22*sat(zz*.10);
        float fade=smoothstep(uL,uL*.45,z),env=exp(-zz*.105)*fade;
        // barrel shocks: the jet boundary breathes and bright Mach discs sit at each neck
        float ph=z/sp,cell=fract(ph),nk=ph-floor(ph+.5),neck=.86+.14*abs(sin(PI*ph));
        float core=exp(-pow(q/(.62*neck),2.)*1.7),dia=exp(-pow(r/(uRe*.24),2.)*1.6-pow(nk*sp/(uRe*.42),2.)*1.2),cone=smoothstep(.10,.0,abs(r/uRe-.52*(1.-abs(cell*2.-1.))))*.5*smoothstep(1.,.3,r/uRe);
        float dec=exp(-ph*.36)*fade*smoothstep(.12,.5,ph+.30);float sheath=exp(-pow((q-.88)/.17,2.));
        vec3 e=vec3(1.,.34,.09)*core*env*.80+vec3(1.,.74,.46)*(dia*5.2+cone*.9)*dec+vec3(.42,.30,1.)*sheath*exp(-zz*.42)*.75+vec3(1.,.27,.07)*exp(-q*q*1.1)*env*.17*(1.+turb*1.6);
        c+=e*dt/uRe;h+=(exp(-q*q*1.5)*exp(-zz*.07)*fade*mix(.42*uThr,2.6,ab)+dia*dec*1.6*ab)*dt/uRe;}
      c*=ab*1.25*uGain*(.94+.06*sin(uTime*71.)*sin(uTime*43.));
      oColor=vec4(c,0.);oData=vec4(${scene === 'world' ? 'min(h*.55,3.5)' : '0.'},0.,0.,0.);}` });
  const p = new THREE.Mesh(g, m); p.position.set(0, o.y, o.z); p.renderOrder = 20; return { mesh: p, u };
}

// Camera-facing glows for nav lights and strobes; k indexes uI (strip, nav, beacon, strobe)
export function buildHalos(ctx, scene, spots, uI) {
  const n = spots.length, c = new Float32Array(n * 12), q = new Float32Array(n * 8), col = new Float32Array(n * 16), ix = [];
  spots.forEach((s, i) => { for (let k = 0; k < 4; k++) { c.set([s.p.x, s.p.y, s.p.z], (i * 4 + k) * 3); q.set([k & 1 ? 1 : -1, k & 2 ? 1 : -1], (i * 4 + k) * 2); col.set([...s.c, s.k], (i * 4 + k) * 4); } ix.push(i * 4, i * 4 + 1, i * 4 + 3, i * 4, i * 4 + 3, i * 4 + 2); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(c, 3)); g.setAttribute('aQ', new THREE.BufferAttribute(q, 2)); g.setAttribute('aC', new THREE.BufferAttribute(col, 4)); g.setIndex(ix); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 5), 12);
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...add, uniforms: { uI, uRes: ctx.U.uRes }, vertexShader: `in vec2 aQ;in vec4 aC;uniform vec4 uI;uniform vec2 uRes;out vec2 vQ;out vec3 vC;void main(){vec4 v=modelViewMatrix*vec4(position,1.);float d=-v.z;v.xyz*=1.-.12/max(d,1.);float px=2.*d/(projectionMatrix[1][1]*uRes.y),s=max(.30,px*2.2);v.xy+=aQ*s;float I=uI[int(aC.w+.5)];vC=aC.rgb*I*min(1.,.09/(s*s)*1.+.10);vQ=aQ;gl_Position=I<=.0005?vec4(2.,2.,2.,1.):projectionMatrix*v;}`,
    fragmentShader: PRECISION + 'in vec2 vQ;in vec3 vC;' + OUT + `void main(){float r=length(vQ);float a=exp(-r*r*22.)*1.+pow(max(0.,1.-r),3.)*.12;oColor=vec4(vC*a,0.);oData=vec4(0.);}` });
  const h = new THREE.Mesh(g, m); h.renderOrder = 21; return h;
}
