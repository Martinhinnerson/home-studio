// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Changes to three.js's own shader chunks, made once as this module loads (import it for that alone, before any
// material is compiled): lamps that are off or out of reach are skipped, and shadows fade at their map's edge.
import * as THREE from 'three';

// Every lamp's light is in every shader, lit or not (changing their number rebuilds the shaders, which
// stutters), and three.js works out the full shading for each of them at every pixel. Skip it where a
// lamp is off or out of reach: the result is the same, and a frame takes a fraction of the time.
(() => {
  const key = 'lights_fragment_begin', call = /^([ \t]*)(RE_Direct\( directLight,.*\);)$/gm;
  const [head, dir] = THREE.ShaderChunk[key].split('#if ( NUM_DIR_LIGHTS > 0 )');
  if (dir === undefined) { console.warn('home-studio-card: three.js has changed, unlit lamps are not skipped'); return; }
  let h = head.replace(call, '$1if ( directLight.visible ) { $2 }');
  // a garden material (HOUSE_N rectangles, tested by HOUSE_IN(w, m)) takes no light from a lamp in the house
  const shut = (v) => `\n\t\t#ifdef HOUSE_N\n\t\tif ( hOutside && directLight.visible && hInHouse( ${v}.position, 0.15 ) ) directLight.visible = false;\n\t\t#endif`;
  const pt = 'getPointLightInfo( pointLight, geometryPosition, directLight );', sp = 'getSpotLightInfo( spotLight, geometryPosition, directLight );';
  if (h.includes(pt) && h.includes(sp) && h.includes('vec3 geometryPosition = - vViewPosition;')) {
    const gp = 'vec3 geometryPosition = - vViewPosition;';
    h = h.replace(pt, pt + shut('pointLight')).replace(sp, sp + shut('spotLight'))
      .replace(gp, gp + '\n#ifdef HOUSE_N\nbool hOutside = ! hInHouse( geometryPosition, 0.0 );\n#endif');
    THREE.ShaderChunk.lights_pars_begin += `
#ifdef HOUSE_N
bool hInHouse( vec3 v, float m ) {
  vec3 w = transpose( mat3( viewMatrix ) ) * ( v - viewMatrix[ 3 ].xyz );
  return HOUSE_IN( w, m );
}
#endif
`;
  } else console.warn('home-studio-card: three.js has changed, indoor light reaches the garden');
  THREE.ShaderChunk[key] = h + '#if ( NUM_DIR_LIGHTS > 0 )' + dir;
})();

// The sun's shadow map covers the plot only: shadows fade out towards its edge instead of ending in a straight line.
(() => {
  const key = 'shadowmap_pars_fragment', from = 'return mix( 1.0, shadow, shadowIntensity );', src = THREE.ShaderChunk[key];
  if (!src.includes(from)) { console.warn('home-studio-card: three.js has changed, shadows end sharply at the edge'); return; }
  THREE.ShaderChunk[key] = src.replace(from, `vec2 shEdge = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
return mix( 1.0, shadow, shadowIntensity * smoothstep( 0.0, 0.08, min( shEdge.x, shEdge.y ) ) );`);
})();
