// Shared GLSL. Everything is GLSL ES 3.00.
export const PRECISION = `precision highp float;precision highp int;precision highp sampler2D;precision highp sampler3D;`;

// WORLD target layout: loc0 = HDR linear RGB, premultiplied; loc1 = (heat, distKm, mask, a), premultiplied by the same alpha.
//  heat: normalised apparent temperature. 0 = cold clear zenith sky, .35 = cold sea/snow, .5 = ambient ground, .65 = sun-warmed rock,
//        .8 = warm machinery, 1 = hot metal, up to 4 = plume/flare core.
//  distKm: distance from camera in km (sky = 1000).  mask: free (keep 0).
// COCKPIT target layout: loc0 = HDR linear RGB premultiplied; loc1 = (view-space normal.xy*.5+.5, distance m, coverage) premultiplied.
export const OUT = `layout(location=0) out highp vec4 oColor;layout(location=1) out highp vec4 oData;`;

export const COMMON = `
#ifndef PI
#define PI 3.14159265359
#endif
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float h13(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h12(i),h12(i+vec2(1,0)),f.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p,int o){float a=.5,s=0.;for(int i=0;i<o;i++){s+=a*vnoise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
float sat(float x){return clamp(x,0.,1.);} vec3 sat3(vec3 x){return clamp(x,0.,1.);}
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float remap(float v,float a,float b,float c,float d){return c+(v-a)*(d-c)/(b-a);}
`;
export const FSQ_VERT = `out vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`;
