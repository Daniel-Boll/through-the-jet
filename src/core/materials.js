// Patches three's standard/physical/basic materials so they fill the MRT layout described in glsl.js.
import * as THREE from 'three';
import { ATMO_GLSL } from '../world/atmosphere.js';

function patch(mat, key, head, tail, uniforms) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (s, r) => {
    prev?.call(mat, s, r);
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nout vec3 vRelW;out vec3 vViewP;out vec3 vObjP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vViewP=mvPosition.xyz; vRelW=(vec4(mvPosition.xyz,0.)*viewMatrix).xyz; vObjP=transformed;`);
    s.fragmentShader = 'layout(location=1) out highp vec4 oData;\n' + s.fragmentShader.replace('#include <common>', '#include <common>\nin vec3 vRelW;in vec3 vViewP;in vec3 vObjP;\n' + head)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + tail);
  };
  const pk = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => key + (pk ? pk() : '');
  return mat;
}
// World object material. opts.heat: number, or GLSL expression using vObjP / vRelW (string). Atmosphere is applied automatically.
export function worldMat(ctx, mat, opts = {}) {
  const h = opts.heat ?? 0.6, expr = typeof h === 'number' ? h.toFixed(4) : h;
  return patch(mat, 'W' + expr + (opts.key || ''), 'uniform vec3 uCamPos;uniform float uTime;\n' + ATMO_GLSL + (opts.head || ''), `
    { float dist=length(vRelW); vec3 wp=vRelW+uCamPos;
      float a=gl_FragColor.a; vec3 c=atmoApply(gl_FragColor.rgb, wp);
      float heat=heatApply(${expr}, vRelW);
      ${mat.transparent ? 'gl_FragColor=vec4(c*a,a);' : 'gl_FragColor=vec4(c,1.);a=1.;'}
      oData=vec4(heat*a,dist*.001*a,0.,a); }`, { ...ctx.U, ...(opts.uniforms || {}) });
}
// Ownship/cockpit material (cockpitScene). Transparent mats must be created with premultipliedAlpha:true; output is premultiplied here.
export function cockpitMat(ctx, mat, opts = {}) {
  if (mat.transparent) { mat.premultipliedAlpha = true; mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; mat.blendSrcAlpha = THREE.OneFactor; mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; }
  return patch(mat, 'C' + (opts.key || ''), opts.head || '', `
    { float a=gl_FragColor.a; vec3 n=normalize(cross(dFdx(vViewP),dFdy(vViewP)));
      ${mat.transparent ? (opts.additive ? 'gl_FragColor=vec4(gl_FragColor.rgb,0.);a=0.;' : '') : 'gl_FragColor.a=1.;a=1.;'}
      oData=vec4((n.xy*.5+.5)*a,length(vViewP)*a,a); ${opts.tail || ''} }`, { ...(opts.uniforms || {}) });
}
