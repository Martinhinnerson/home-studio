// Lamp light stays in its room (#415, #673). The realistic view's lamps cast no shadows, so one near an outer wall
// lit the lawn too, and one outdoors the floors inside. Each of its lights is told the boxes it shines in (its
// room), or the boxes it is kept out of (the inside of its building), and the shaders give no light beyond (the
// idea of viewer/light-chunks.ts, which keeps indoor light off the garden with the house's outline). A light is
// known by its reach: 6.5 m plus 1 mm for each place in the list, so nobody else's lights are touched and the
// code does nothing while the switch is off.
//
// three.js's shader chunks are shared by every renderer on the page, and it reads them when it first compiles a
// program, inside renderer.render. So they are patched only while the editor's own renderer draws (withRoomShaders)
// and put back after: Render mode and the viewer never carry what they don't use.
//
// Fragment uniform vectors added to a lit shader: 16 (turns) + 16 (lights) + 32 (boxes) + 16 (heights) = 80,
// only with point lights. The boxes are shared by the lights, so a room with many lamps takes its place once.

import * as THREE from 'three';
import { MAX_LIGHTS } from './realistic-light.ts';
import type { Bound } from './realistic-rooms.ts';

const REACH = 6.5;
/** The reach that marks the light at place `i`. */
export const reachOf = (i: number): number => REACH + (i + 1) / 1000;
/** Places for boxes, all lights together. */
export const MAX_BOXES = 32;

const to = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(1, 0, 0, 0));
const which = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4());          // first box, boxes, 1 in them / -1 out of them
const boxes = Array.from({ length: MAX_BOXES }, () => new THREE.Vector4());
const heights = Array.from({ length: MAX_BOXES / 2 }, () => new THREE.Vector4());     // two boxes' low and high
export const roomUniforms = { uHouseTo: { value: to }, uHouseLight: { value: which }, uHouseBox: { value: boxes }, uHouseBoxZ: { value: heights } };

/** Bound the lights, by their place in the list; null or none: it shines everywhere. */
export function setBounds(bounds: (Bound | null | undefined)[]): void {
  const placed = new Map<string, number>();
  let used = 0;
  // those kept out first: a house's inside takes more places, and without it a lamp outdoors lights the floors
  const order = bounds.map((_, i) => i).filter((i) => i < MAX_LIGHTS).sort((a, b) => Number(!!bounds[b]?.out) - Number(!!bounds[a]?.out));
  for (const w of which) w.set(0, 0, 0, 0);
  for (const i of order) {
    const b = bounds[i];
    if (!b) continue;
    const key = b.boxes.join(';');
    let first = placed.get(key), count = b.boxes.length;
    if (first === undefined) {
      first = used;
      count = Math.min(count, MAX_BOXES - used);              // full: a room's light goes out rather than lighting the lawn
      b.boxes.slice(0, count).forEach(([x0, y0, x1, y1, low, high], k) => {
        const n = first! + k, z = heights[n >> 1]!;
        boxes[n]!.set(x0, y0, x1, y1);
        if (n & 1) { z.z = low; z.w = high; } else { z.x = low; z.y = high; }
      });
      used += count;
      if (count === b.boxes.length) placed.set(key, first);
    }
    which[i]!.set(first, count, b.out ? -1 : 1, 0);
    to[i]!.set(...b.to);
  }
}

const CALL = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const PARS = `
#if NUM_POINT_LIGHTS > 0
uniform vec4 uHouseTo[ ${MAX_LIGHTS} ];
uniform vec4 uHouseLight[ ${MAX_LIGHTS} ];
uniform vec4 uHouseBox[ ${MAX_BOXES} ];
uniform vec4 uHouseBoxZ[ ${MAX_BOXES / 2} ];
bool houseLampReaches( float reach, vec3 v ) {
	int k = int( floor( ( reach - ${REACH.toFixed(1)} ) * 1000.0 + 0.5 ) ) - 1;
	if ( k < 0 || k >= ${MAX_LIGHTS} ) return true;
	vec4 l = uHouseLight[ k ];
	if ( l.z == 0.0 ) return true;
	vec3 w = transpose( mat3( viewMatrix ) ) * ( v - viewMatrix[ 3 ].xyz );
	vec2 h = vec2( w.x, - w.z );
	vec4 t = uHouseTo[ k ];
	vec2 p = vec2( t.x * h.x - t.y * h.y, t.y * h.x + t.x * h.y ) + t.zw;
	int first = int( l.x + 0.5 ), n = int( l.y + 0.5 );
	for ( int j = 0; j < ${MAX_BOXES}; j ++ ) {
		if ( j >= n ) break;
		int b = first + j;
		vec4 r = uHouseBox[ b ];
		vec2 y = b % 2 == 0 ? uHouseBoxZ[ b / 2 ].xy : uHouseBoxZ[ b / 2 ].zw;
		if ( p.x > r.x && p.y > r.y && p.x < r.z && p.y < r.w && w.y > y.x && w.y < y.y ) return l.z > 0.0;
	}
	return l.z < 0.0;
}
#endif
`;

if (!THREE.ShaderChunk.lights_fragment_begin.includes(CALL)) console.warn('three.js has changed, lamp light is not kept in its room');
// the vectors are shared by every material's copy of these lists, so writing them in place reaches all; a
// program that does not declare them uploads nothing
for (const name of ['standard', 'physical', 'lambert', 'phong', 'toon'] as const) Object.assign(THREE.ShaderLib[name].uniforms, roomUniforms);

/** Run `draw` with the room bounds in three.js's shader chunks, as they are at that moment, and put them back. */
export function withRoomShaders<T>(draw: () => T): T {
  const chunk = THREE.ShaderChunk, begin = chunk.lights_fragment_begin, pars = chunk.lights_pars_begin;
  if (begin.includes('houseLampReaches')) return draw();           // inside another such draw
  // no locals: three.js repeats the loop's body without braces
  chunk.lights_fragment_begin = begin.replace(CALL, `${CALL}
		if ( directLight.visible && ! houseLampReaches( pointLight.distance, geometryPosition ) ) { directLight.color = vec3( 0.0 ); directLight.visible = false; }`);
  if (chunk.lights_fragment_begin !== begin) chunk.lights_pars_begin = pars + PARS;
  try {
    return draw();
  } finally {
    chunk.lights_fragment_begin = begin;
    chunk.lights_pars_begin = pars;
  }
}
