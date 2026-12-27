// Instanced low-poly forest near the camera. One draw per LOD; each instance is a 112 m tile of 256 trees placed on the same hash as the painted canopy.
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { HEIGHT_GLSL, SIZE } from './terrain_bake.js';
import { TREE_GLSL } from './terrain_detail.js';
import { COVER_GLSL, LIT_GLSL } from './terrain_shade.js';
export const TREE_TILE = 112, TREE_R = 2300;
const LODS = [{ rings: 9, segs: 9, max: 330 }, { rings: 5, segs: 6, max: 800 }, { rings: 2, segs: 4, max: 1e9 }];

function tileGeo(rings, segs) {
  const pos = [], ix = []; // position = (ring 0..1, angle index, tree index); apex ring has one vertex
  for (let t = 0; t < 256; t++) { const b = pos.length / 3; for (let r = 0; r < rings - 1; r++) for (let s = 0; s < segs; s++) pos.push(r / (rings - 1), (s + (r & 1) * .5) / segs, t); pos.push(1, 0, t);
    for (let r = 0; r < rings - 1; r++) for (let s = 0; s < segs; s++) { const a = b + r * segs + s, c = b + r * segs + (s + 1) % segs; if (r === rings - 2) ix.push(a, b + (rings - 1) * segs, c); else ix.push(a, a + segs, c, c, a + segs, c + segs); } }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); return g;
}

export function createTrees(ctx, u, tiles, n) { // tiles: Uint8Array n*n of max forest density, tileH: Float32Array centre heights (attached as tiles.h)
  const MAX = 2000, meshes = [];
  const vs = 'precision highp float;precision highp sampler2D;precision highp sampler2DArray;\n' + COMMON + HEIGHT_GLSL + TREE_GLSL + COVER_GLSL + `
  in vec2 aT;uniform vec3 uCamPos;uniform sampler2D uTL,uTTown;uniform vec4 uTTownR;uniform sampler2DArray uTM,uTD;uniform float uTreeR,uTime;out vec3 vR;out vec3 vN;out vec4 vC;out vec4 vL;
  void main(){float id=position.z;vec2 cell=aT*16.+vec2(mod(id,16.),floor(id/16.));vec4 r=treeRnd(cell);vec2 p=treePos(cell,r);vec2 uv=p/TSIZE+.5;
    vec4 m0=textureLod(uTM,vec3(uv,0.),0.),m1=textureLod(uTM,vec3(uv,1.),0.),nA=textureLod(uTD,vec3(p/7300.,0.),1.),nB=textureLod(uTD,vec3(p/610.+.37,0.),1.);
    float cov=forestCover(m0.g,nB)*smoothstep(7.,13.,(1.-m1.g)*64.);float b0=1.;vec2 tu=(p-uTTownR.xy)/uTTownR.z;if(max(abs(tu.x-.5),abs(tu.y-.5))<.495){vec4 tm=textureLod(uTTown,tu,2.);cov*=1.-smoothstep(.0,.2,tm.r+tm.b);b0=.65;}float d=distance(p,uCamPos.xz),keep=step(r.x*.75+.12,cov)*step(d,uTreeR*(.72+.26*r.y));
    vL=vec4(textureLod(uTL,uv,0.).rg,m0.b,0.);
    if(keep<.5){gl_Position=vec4(2.,2.,2.,1.);vR=vec3(0);vN=vec3(0,1,0);vC=vec4(0);return;}
    float h=hBS(p,0.);if(h<3.)keep=0.;float b=step(.5,birchMix(nA,nB,h)),edge=1.-smoothstep(.35,.95,cov);
    float H=mix(mix(10.,20.,r.z),mix(7.,12.,r.z),b)*(1.-.25*edge)*keep*b0,W=mix(mix(2.5,3.9,r.z),mix(3.3,5.1,r.z),b)*(1.+.18*edge*b),k=position.x,a=(position.y+r.w)*6.2831853;
    float zig=${'${ZIG}'};
    float rad=mix((1.-k*.97)*zig,sqrt(max(0.,1.-pow(k*1.55-.5,2.)))*(k>.99?0.:1.)*(.9+.2*fract(r.x*7.+position.y*5.)),b)*W*(1.+.16*sin(a*3.+r.y*9.))*mix(1.,.72+.56*fract(sin(dot(vec3(floor(position.x*20.),floor(position.y*37.),id),vec3(12.99,78.23,37.7)))*4375.5),b*.9+.25*(1.-b));
    float y=mix(k*H-.3+(1.-k)*1.2,H*(.16+.84*k+.07*sin(a*2.+r.x*20.)*(1.-k)),b);
    vec3 o=vec3(cos(a)*rad,y,sin(a)*rad);float sw=sin(uTime*1.7+p.x*.07+p.y*.05)*.012*y*k;o.xz+=sw;
    vec3 rel=vec3(p.x-uCamPos.x,h-uCamPos.y,p.y-uCamPos.z)+o;vR=rel;vN=normalize(vec3(cos(a),mix(.55,(k-.35)*1.6,b),sin(a)));if(k>.99)vN=vec3(0,1,0);
    vec3 cc=mix(mix(vec3(.0115,.0185,.0088),vec3(.027,.038,.0165),r.w),mix(vec3(.031,.047,.017),vec3(.050,.066,.025),r.w),b)*(.72+.525*nA.b+.5*(nB.a-.35))*(.78+.44*r.y)*mix(vec3(1.),vec3(1.16,1.02,.8),r.x*b);
    vC=vec4(cc,k);vL.w=b;gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(rel,1.);}`;
  const fs = PRECISION + `precision highp sampler2DArray;in vec3 vR;in vec3 vN;in vec4 vC;in vec4 vL;uniform vec3 uCamPos;uniform sampler2DArray uTD;uniform float uTDbg;` + OUT + COMMON + ATMO_GLSL + LIT_GLSL + `
  void main(){vec3 wp=vR+uCamPos;float dist=length(vR);vec3 V=-vR/dist;vec3 n=normalize(vN);
#ifdef NEAR
    {vec3 gn=normalize(cross(dFdx(vR),dFdy(vR)));float nv=abs(dot(gn,V)),br=texture(uTD,vec3(vN.xz*.31+vec2(vC.a*.9,vC.a*2.3)+vC.rg*31.,1.)).b;float fade=1.-smoothstep(FA,FB,dist);if(nv<(.18+.75*(br-.25))*fade)discard;}
#endif
vec4 t=texture(uTD,vec3(vec2(atan(n.x,n.z)*.55+wp.x*.05,wp.y*.31+wp.z*.05),2.));vec4 t2=texture(uTD,vec3(wp.xz*.11+wp.y*.13,2.));
    n=normalize(n+vec3(t.x-.5,(t2.y-.5)*1.3,t.y-.5)*mix(.9,1.5,vL.w));float k=vC.a,ao=mix(.28,1.,smoothstep(0.,.75,k));
    float tex=(.5+.9*t.a*t2.a+.4*t2.b)*mix(1.,smoothstep(-.1,.5,t2.b*.6+t.b*.4),.7*vL.w);vec3 a=vC.rgb*tex*1.5*mix(.7,1.25,k);
    vec3 key=atmoKeyLight(wp)/PI*cloudShadow(wp)*vL.r;float back=pow(max(dot(-V,uKeyDir),0.),4.);
    vec3 c=lit(a,n,mix(.45,1.,k),ao*vL.b,key)+a*key*(.12+.55*vL.w*back)*k;
    float day=1.-uNight,h=.5-.0001*wp.y+day*(.045*vL.g*(.4+max(dot(n,uKeyDir),0.))-.02*(1.-k))+uNight*(-.012+.02*(1.-k)-.02*n.y)+(tex-.9)*.02;
    if(uTDbg>.5){c=irView(heatApply(h,vR));if(uTDbg>1.5)c=lit(a,n,mix(.45,1.,k),ao*vL.b,key);oColor=vec4(c,1.);}else oColor=vec4(atmoApply(c,wp),1.);
    oData=vec4(heatApply(h,vR),dist*.001,0.,1.);}`;
  const zig = ['(k<.02?.8:mod(floor(k*8.+.5),2.)<.5?.80:1.22)', '(k<.02?.9:mod(floor(k*3.+.5),2.)<.5?.85:1.15)', '1.'];
  LODS.forEach((L, i) => {
    const g = tileGeo(L.rings, L.segs), arr = new Float32Array(MAX * 2), at = new THREE.InstancedBufferAttribute(arr, 2).setUsage(THREE.DynamicDrawUsage); g.setAttribute('aT', at); g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: u, defines: i > 1 ? {} : { NEAR: 1, FA: ['330.', '450.'][i], FB: ['450.', '800.'][i] }, vertexShader: vs.replace('${ZIG}', zig[i]), fragmentShader: fs, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 2; ctx.worldScene.add(mesh); meshes.push({ g, arr, at, max: L.max, n: 0, mesh });
  });
  const T = TREE_TILE, off = Math.round(SIZE / 2 / T);
  return { count: 0,
    update(cx, cy, cz, pl, scale) {
      const R = TREE_R * scale; u.uTreeR.value = R; for (const m of meshes) m.n = 0;
      const i0 = Math.floor((cx - R) / T), i1 = Math.floor((cx + R) / T), j0 = Math.floor((cz - R) / T), j1 = Math.floor((cz + R) / T);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const a = i + off, b = j + off; if (a < 0 || b < 0 || a >= n || b >= n || tiles[b * n + a] < 70) continue;
        const h = tiles.h[b * n + a], x = (i + .5) * T - cx, z = (j + .5) * T - cz, y = h - cy, d2 = x * x + z * z, d = Math.sqrt(d2 + y * y); if (d2 > (R + 60) * (R + 60) || d > R * 1.5) continue;
        let vis = true; for (let p = 0; p < 24 && vis; p += 4) if (pl[p] * x + pl[p + 1] * y + pl[p + 2] * z + pl[p + 3] < -120) vis = false; if (!vis) continue;
        const m = d < meshes[0].max * scale ? meshes[0] : d < meshes[1].max * scale ? meshes[1] : meshes[2]; if (m.n < MAX) { m.arr[m.n * 2] = i; m.arr[m.n * 2 + 1] = j; m.n++; }
      }
      this.count = 0; for (const m of meshes) { m.g.instanceCount = m.n; m.mesh.visible = m.n > 0; this.count += m.n; if (m.n) { m.at.clearUpdateRanges(); m.at.addUpdateRange(0, m.n * 2); m.at.needsUpdate = true; } }
    } };
}
