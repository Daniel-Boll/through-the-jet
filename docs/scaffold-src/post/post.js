// STUB. Owner: post. Contract: create(ctx)->{update(dt), render({world, clouds, cockpit, hmd}), resize(w,h)}. Produces the final frame on screen (render target null).
import { fsMaterial, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
export function create(ctx) {
  const u = { ...ctx.U, tW: { value: null }, tWD: { value: null }, tC: { value: null }, tCD: { value: null }, tH: { value: null }, tCl: { value: null }, tClH: { value: null }, uCl: { value: 0 }, uCk: { value: 1 }, uReveal: { value: 0 }, uExp: { value: 1 } };
  const m = fsMaterial(`layout(location=0) out vec4 o;uniform sampler2D tW,tWD,tC,tCD,tH,tCl,tClH;uniform float uCl,uCk,uReveal,uExp;` + COMMON + `
    void main(){vec3 w=texture(tW,vUv).rgb;float heat=texture(tWD,vUv).r;if(uCl>.5){vec4 c=texture(tCl,vUv);w=w*(1.-c.a)+c.rgb;vec4 h=texture(tClH,vUv);heat=heat*(1.-h.a)+h.r;}
    vec4 c=texture(tC,vUv)*uCk;vec3 das=vec3(.35,1.,.45)*pow(sat(heat),2.)*.9;vec3 x=w*(1.-c.a)+c.rgb;vec3 see=mix(w,das,c.a)+c.rgb*.12;x=mix(x,see,uReveal);
    x*=uExp;x=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);o=vec4(pow(sat3(x+texture(tH,vUv).rgb),vec3(1./2.2)),1.);}`, u);
  return { resize() {}, update() { const h = ctx.hmd, want = h.on && h.das !== 'off' && ctx.view === 'cockpit' ? (h.das === 'full' ? 1 : Math.min(1, Math.max(0, (-ctx.head.pitch - .25) / .25))) : 0; h.reveal += (want - h.reveal) * .15; u.uReveal.value = h.reveal; u.uExp.value = 1 + ctx.U.uNight.value * 12; },
    render({ world, clouds, cockpit, hmd }) { u.tW.value = world.textures[0]; u.tWD.value = world.textures[1]; u.tC.value = cockpit.textures[0]; u.tCD.value = cockpit.textures[1]; u.tH.value = hmd.texture; u.uCl.value = clouds.color ? 1 : 0; u.tCl.value = clouds.color; u.tClH.value = clouds.heat; u.uCk.value = ctx.view === 'cockpit' ? 1 : 0; runPass(ctx.renderer, m, null); } };
}
