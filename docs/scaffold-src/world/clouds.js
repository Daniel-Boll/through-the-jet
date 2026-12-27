// STUB. Owner: clouds. Contract: create(ctx)->{update(dt), render(worldRT), color, heat, bake():Promise}
//  render() raymarches against worldRT.textures[1].g (distKm) and leaves:  color = Texture rgb premultiplied in-scatter, a = opacity (full screen uv);
//  heat = Texture r = premultiplied cloud heat, a = opacity. May be null (stub) -> compositor skips clouds.
//  Also owns the cloudShadow(vec3) implementation used by ATMO_GLSL consumers: export CLOUD_SHADOW_GLSL; and densityAt(pos) (CPU approx 0..1, for buffet/whiteout).
export const CLOUD_SHADOW_GLSL = '';
export function create(ctx) { return { update() {}, render() {}, color: null, heat: null, async bake() {}, densityAt: () => 0 }; }
