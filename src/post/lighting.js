// Lighting resolve hooks used by post.js. ao.js and volumetric.js fill the textures; post.js samples ONLY through litWorld()/litCockpit().
import { create as createAO } from './ao.js';
import { create as createVol } from './volumetric.js';
// tAO:  .r = world ambient visibility, .g = world contact/direct visibility, .b = cockpit ambient visibility, .a = cockpit contact visibility (1 = open)
// tVol: rgb = in-scattered light in front of the scene, a = transmittance (1 = clear)
export const LIGHT_GLSL = `
uniform sampler2D tAO,tVol;
vec3 litWorld(vec2 p){vec3 w=textureLod(tW,p,0.).rgb;vec4 s=textureLod(tAO,p,0.);w*=s.r*s.g;if(uCl>.5){vec4 c=textureLod(tCl,p,0.);w=w*(1.-c.a)+c.rgb;}vec4 v=textureLod(tVol,p,0.);return w*v.a+v.rgb;}
vec4 litCockpit(vec2 p){vec4 c=textureLod(tC,p,0.);vec4 s=textureLod(tAO,p,0.);c.rgb*=s.b*s.a;return c;}
`;
export function create(ctx, S) {
  const ao = createAO(ctx, S), vol = createVol(ctx, S);
  return {
    render(a) { ao.render(a); vol.render(a); if (ao.texture) S.tAO.value = ao.texture; if (vol.texture) S.tVol.value = vol.texture; },
    resize(w, h) { ao.resize(w, h); vol.resize(w, h); }, ao, vol,
  };
}
