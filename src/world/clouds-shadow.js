// Owner: clouds. Leaf module (imports nothing from atmosphere.js) so ATMO_GLSL can embed it without an import cycle.
//  ctx.U.uCloudShadowTex : R = transmittance of the cloud layer along uKeyDir for a point at SEA LEVEL (y=0), mip-mapped. Anchored to the air mass, so it drifts with the wind without re-rendering.
//  ctx.U.uCloudShadowRect: (minX, minZ, 1/sizeX, 1/sizeZ) in world metres.   ctx.U.uCloudShadowTop: (base, top) altitude in m over which the shadow fades out.
import * as THREE from 'three';
export const CLOUD_BASE = 1150, CLOUD_TOP = 3350; // m, hard bounds of the cumulus layer
export const SHADOW_MIN_Y = 0.06;                 // the light direction is not allowed to get flatter than this for the projection
export const CLOUD_SHADOW_GLSL = `
uniform sampler2D uCloudShadowTex;uniform vec4 uCloudShadowRect;uniform vec2 uCloudShadowTop;
// 0..1 key-light transmittance through the clouds above world position wp (m); fades to the regional mean at the edge of the map
float cloudShadow(vec3 wp){
  vec2 uv=(wp.xz-uKeyDir.xz/max(uKeyDir.y,${SHADOW_MIN_Y})*max(wp.y,0.)-uCloudShadowRect.xy)*uCloudShadowRect.zw,e=abs(uv-.5);
  float s=mix(texture(uCloudShadowTex,uv).r,textureLod(uCloudShadowTex,vec2(.5),8.).r,smoothstep(.40,.49,max(e.x,e.y)));
  return mix(s,1.,smoothstep(uCloudShadowTop.x,uCloudShadowTop.y,wp.y));
}
`;
// Call from atmosphere.create() (it runs before clouds.create and spreads ctx.U into its materials).
export function ensureCloudShadowUniforms(ctx) {
  const U = ctx.U; if (!U.uCloudShadowTex) { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; U.uCloudShadowTex = { value: t }; }
  U.uCloudShadowRect ||= { value: new THREE.Vector4(-48000, -48000, 1 / 96000, 1 / 96000) };
  U.uCloudShadowTop ||= { value: new THREE.Vector2(CLOUD_BASE + 250, CLOUD_TOP - 300) };
}
