// Lighting resolve hooks used by post.js. ao.js and volumetric.js fill the textures; post.js samples ONLY through litWorld()/litCockpit().
import { create as createAO } from './ao.js';
import { create as createVol } from './volumetric.js';
// tAO:  .r = world ambient visibility, .g = world contact/direct visibility, .b = cockpit ambient visibility, .a = cockpit contact visibility (1 = open)
// tVol: rgb = in-scattered light in front of the scene, a = transmittance (1 = clear)
export const LIGHT_GLSL = `
uniform sampler2D tAO,tVol;uniform float uAODebug;
float aoEmission(vec3 c){float l=luma(c),r=max(c.r-max(c.g,c.b),0.),g=max(c.g-max(c.r,c.b),0.),b=max(c.b-max(c.r,c.g),0.);return max(smoothstep(1.15,2.6,l),smoothstep(.16,.44,max(r,max(g,b))));}
vec3 applyAO(vec3 c,float ambient,float contact){
  float e=aoEmission(c),w=(1.-e)*.72;float v=mix(1.,clamp(ambient,.52,1.),w)*mix(1.,clamp(contact,.58,1.),w*.28);
  // A small warm indirect floor keeps occluded cockpit paint and airframe panels readable.
  return c*v+vec3(.018,.012,.007)*luma(c)*(1.-v);
}
vec3 litWorld(vec2 p){vec3 w=textureLod(tW,p,0.).rgb;vec4 s=textureLod(tAO,p,0.);if(uAODebug>0.5)return vec3(uAODebug<1.5?s.r:s.g);w=applyAO(w,s.r,s.g);if(uCl>.5){vec4 c=textureLod(tCl,p,0.);w=w*(1.-c.a)+c.rgb;}vec4 v=textureLod(tVol,p,0.);return w*v.a+v.rgb;}
vec4 litCockpit(vec2 p){vec4 c=textureLod(tC,p,0.);vec4 s=textureLod(tAO,p,0.);if(uAODebug>2.5)return vec4(vec3(uAODebug<3.5?s.b:s.a),c.a);c.rgb=applyAO(c.rgb,s.b,s.a);return c;}
`;
export function create(ctx, S) {
  S.uAODebug = { value: 0 };
  const ao = createAO(ctx, S), vol = createVol(ctx, S);
  ao.debug = 0;
  return {
    render(a) { ao.render(a); vol.render(a); if (ao.texture) S.tAO.value = ao.texture; if (vol.texture) S.tVol.value = vol.texture; },
    resize(w, h) { ao.resize(w, h); vol.resize(w, h); }, ao, vol,
  };
}
