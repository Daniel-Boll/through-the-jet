// Canopy transparency: one lofted acrylic shell with coating tint, cabin/sky/display reflections and sun-lit micro scratches.
import * as THREE from 'three';
import { OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from '../world/atmosphere.js';
import { CABIN } from './parts_mat.js';
import { sillW, sillY, crownY, canopyHalf } from './parts_tub.js';
import { lerp } from './parts_geo.js';

export function buildCanopy(ctx, U, tex) {
  const nu = 40, nv = 52, P = [], T = [], I = [];
  for (let j = 0; j <= nv; j++) { const z = lerp(-1.615, 1.465, j / nv), w = sillW(z), y0 = sillY(z) + .006, H = crownY(z) - y0; let l = 0, px, py; const row = []; for (let i = 0; i <= nu; i++) { const a = i / nu * Math.PI, h = Math.sin(a), x = -Math.sign(Math.cos(a)) * canopyHalf(h) * w, y = y0 + H * h; if (i) l += Math.hypot(x - px, y - py); px = x; py = y; row.push([x, y, l]); } for (const r of row) { P.push(r[0], r[1], z); T.push(r[2] - l / 2, z * 1.12); } }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1; I.push(a, b, c, b, c + 1, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setIndex(I); g.computeVertexNormals();
  const D = ctx.sys.displays, uM = { tScr: { value: tex.scratch }, tPcd: { value: D?.pcd || null }, uKeyB: { value: new THREE.Vector3(0, 1, 0) }, uDisp: { value: .7 }, uB2W: U.uB2W };
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...ctx.U, ...uM },
    vertexShader: 'out vec3 vP,vN,vV;out vec2 vT;void main(){vP=position;vN=normal;vT=uv;vec4 m=modelViewMatrix*vec4(position,1.);vV=m.xyz;gl_Position=projectionMatrix*m;}',
    fragmentShader: PRECISION + `in vec3 vP,vN,vV;in vec2 vT;uniform vec3 uCamPos,uKeyB;uniform float uTime,uDisp;uniform sampler2D tScr,tPcd;` + OUT + ATMO_GLSL + '\n#define CSOFT 7.\n' + CABIN + `
    void main(){vec3 d=normalize(vP-cameraPosition),n=normalize(vN);if(dot(n,d)>0.)n=-n;float nv=max(-dot(n,d),0.),F=.04+.96*pow(1.-nv,5.);F=2.*F/(1.+F);
      vec3 R=reflect(d,n);vec3 refl=cabin(vP+n*.02,R);
      // the display and its glow, mirrored in the acrylic
      vec3 pn=vec3(0.,.342,.94),pc=vec3(0.,-.295,-.54);float dn=dot(R,pn);if(dn<-.02){float t=dot(pc-vP,pn)/dn;if(t>0.){vec3 h=vP+R*t-pc;vec2 q=vec2(h.x/.508+.5,dot(h,vec3(0.,.94,-.342))/.203+.5);vec2 e=smoothstep(vec2(-.02),vec2(.03),q)*smoothstep(vec2(1.02),vec2(.97),q);if(e.x*e.y>0.)refl=mix(refl,textureLod(tPcd,q,2.5).rgb*uDisp,e.x*e.y);}}
      vec3 coat=mix(vec3(1.,.93,.80),vec3(.98,.80,.92),pow(1.-nv,2.));vec3 c=refl*F*coat*.7;
      // coating absorbs a little blue: grey-gold cast, stronger at grazing angles
      float a=.055+.10*pow(1.-nv,2.);vec3 W=b2w(d);vec3 sk=atmoSky(normalize(vec3(W.x,abs(W.y)+.02,W.z)));c+=sk*vec3(.030,.017,.0)*(.6+1.2*pow(1.-nv,2.));
      // scratches show only where they run across the direction to the sun
      float s=dot(d,uKeyB);vec3 tg=cross(d,uKeyB);vec3 tu=normalize(cross(vec3(0.,0.,1.),n)),tv=cross(n,tu);vec2 t2=vec2(dot(tg,tu),dot(tg,tv));float tl=max(length(t2),1e-4);t2/=tl;vec2 c2=vec2(t2.x*t2.x-t2.y*t2.y,2.*t2.x*t2.y);
      vec4 s1=texture(tScr,vT*3.1),s2=texture(tScr,vT.yx*7.3+.37);vec2 v1=s1.rg*2.-1.0039,v2=(s2.rg*2.-1.0039)*vec2(-1.,1.);float g1=max(dot(v1,c2),0.),g2=max(dot(v2,c2),0.);
      float lobe=pow(max(s,0.),26.)*.10+pow(max(s,0.),180.)*.9+pow(max(s,0.),1400.)*2.;
      float up=smoothstep(-.12,.02,uKeyB.y);float scr=(g1*g1*1.1+g2*g2*.55)*lobe;float dust=(s1.b*.6+s2.b*.35)*(pow(max(s,0.),10.)*.05+.0028+lobe*.35);
      c+=uKeyColor*up*(scr*9.+dust*1.1+pow(max(s,0.),40.)*.006+pow(max(s,0.),500.)*.05)*vec3(1.,.96,.9);
      vec3 sn=normalize((viewMatrix*vec4(n,0.)).xyz);oColor=vec4(c,a);oData=vec4((sn.xy*.5+.5)*a,length(vV)*a,a);}` });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 10; mesh.frustumCulled = false; mesh.userData.u = uM; return mesh;
}
