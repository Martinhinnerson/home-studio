// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Smart walls: the shader that lowers and fades walls, and the same rules in JS.
import * as THREE from 'three';
import { toOwn } from './frames.ts';

// Smart walls, two techniques (as games do it):
// 1. Cutaway, as in The Sims (with full walls): whole wall segments that stand between the camera
//    and what it looks at are lowered to the cut height (1.25 m, where the lower wall has its cap):
//    outer walls whose outside faces the camera, inner walls on the camera's side of the target.
//    The parts above are discarded in the shader (uCutLow boxes, per wall, animated), so the edge is
//    clean and the far walls stay full height, like a dollhouse.
// 2. Near fade: walls within 2.6 m of the camera dither away (ordered dither, no sorting, depth and
//    shadows stay), for a camera low in a room or close to the façade in the outside view.
// Walls that never fade: those the user tapped to keep (pins), and with the camera inside the
// house (uCutIn) the outer walls and the façade, so you don't see out through them.
// The same rules in JS (cutAmount) let taps go through what is gone.
export const CUT = { near: 2.6, ghost: 0.9, outs: 48, pins: 8, low: 64, gone: 16, paint: 24, h: 1.25 };   // paint: wall faces edit mode painted   // gone: walls edit mode moved or removed   // ghost 0.9 = a 10 % trace stays
export function cutUniforms() {
  const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
  return { uCutCam: { value: new THREE.Vector3() }, uCutOn: { value: 0 }, uCutIn: { value: 0 }, uCutFull: { value: 0 },
           uCutOut: { value: v4(CUT.outs) }, uCutOutY: { value: v4(CUT.outs) }, uCutOutN: { value: 0 },
           uCutPin: { value: v4(CUT.pins) }, uCutPinY: { value: v4(CUT.pins) }, uCutPinN: { value: 0 },
           uCutLow: { value: v4(CUT.low) }, uCutLowY: { value: v4(CUT.low) }, uCutLowN: { value: 0 },
           uCutGone: { value: v4(CUT.gone) }, uCutGoneY: { value: v4(CUT.gone) }, uCutGoneN: { value: 0 },
           uPaint: { value: v4(CUT.paint) }, uPaintY: { value: v4(CUT.paint) }, uPaintC: { value: Array.from({ length: CUT.paint }, () => new THREE.Vector3()) }, uPaintN: { value: 0 } };
}
function cutIn(r, y, p) {                              // r: (x0, z0, x1, z1), y: (y0, y1, cos - 1, sin) in three.js
  const x = p.x * (1 + y.z) - p.z * y.w, z = p.x * y.w + p.z * (1 + y.z);
  return x >= r.x && x <= r.z && z >= r.y && z <= r.w && p.y >= y.x && p.y <= y.y;
}
// A wall box of a building with a place of its own (#603): where cutTurn() takes a point, a box given in the
// building's own metres (three.js x/z) lies moved by dx, dz; (c, s) go in the box's y.zw.
export function cutFrame(frame) {
  if (!frame) return { dx: 0, dz: 0, c: 0, s: 0 };
  const a = THREE.MathUtils.degToRad(frame.rot), o = toOwn(frame, [0, 0]);
  return { dx: -o[0], dz: o[1], c: Math.cos(a) - 1, s: Math.sin(a) };
}
function cutPinned(u, p) {
  for (let i = 0; i < u.uCutPinN.value; i++) if (cutIn(u.uCutPin.value[i], u.uCutPinY.value[i], p)) return true;
  return false;
}
function cutLowered(u, p) {
  for (let i = 0; i < u.uCutLowN.value; i++) if (cutIn(u.uCutLow.value[i], u.uCutLowY.value[i], p)) return true;
  return false;
}
function cutKept(u, p, ext) {                          // a wall point that does not fade near the camera
  if (!u.uCutIn.value) return false;
  if (ext) return true;
  for (let i = 0; i < u.uCutOutN.value; i++) if (cutIn(u.uCutOut.value[i], u.uCutOutY.value[i], p)) return true;
  return false;
}
function cutGone(u, p) {                               // a wall edit mode moved or removed (the card's edit mode)
  for (let i = 0; i < u.uCutGoneN.value; i++) if (cutIn(u.uCutGone.value[i], u.uCutGoneY.value[i], p)) return true;
  return false;
}
export function cutAmount(u, p, ext) {                        // 0 = wall shown, 1 = gone (lowered, or faded before the ghost)
  if (cutGone(u, p)) return 1 / CUT.ghost;
  if (!u.uCutOn.value || cutPinned(u, p)) return 0;
  if (cutLowered(u, p)) return 1 / CUT.ghost;
  if (cutKept(u, p, ext)) return 0;
  const dist = p.distanceTo(u.uCutCam.value);
  const t = THREE.MathUtils.clamp((dist - CUT.near * 0.6) / (CUT.near * 0.4), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}

// Under a whole wall the cut face lies inside it, and its edge showed through as a row of dark dots:
// with full walls it is drawn only where the wall above is (being) lowered, or fades near the camera.
const CAP_OPEN = `bool cutCapOpen(vec3 p) {
  if (uCutOn < 0.5 || cutPinned(p + vec3(0., 0.02, 0.))) return false;
  for (int i = 0; i < ${CUT.low}; i++) {
    if (float(i) >= uCutLowN) break;
    vec4 b = uCutLow[i], y = uCutLowY[i];
    vec2 q = cutTurn(y, p);
    if (q.x >= b.x && q.x <= b.z && q.y >= b.y && q.y <= b.w && y.y > p.y && y.x > p.y - 0.1 && y.x < p.y + 2.2) return true;
  }
  return length(p - uCutCam) < ${CUT.near.toFixed(2)};
}`;

// upper: a wall's part above the cut. It is lowered from a little below the cut, so that its bottom edge,
// which reaches into the part below, leaves no dashed line of stray pixels on the cut face.
export const CAP = /^(Wall cut|Vägg ?snitt)$/;     // the walls' dark cut faces
export function patchCutaway(m, u, ext, upper) {
  m.userData.cutPatched = true;
  const own = { uCutExt: { value: ext ? 1 : 0 }, uCutDown: { value: upper ? 0.03 : 0 } };
  const cap = CAP.test(m.name);                       // a shader of its own: the extra test slowed every wall down     // façade and outside windows: outer by definition
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, own);
    sh.vertexShader = sh.vertexShader
      // centroid: with antialiasing a pixel on a wall's edge is otherwise given a position just outside the
      // wall, so outside its box too, and the edges of lowered walls stayed behind as dotted lines in the air
      .replace('void main() {', 'centroid varying vec3 vCutPos;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCutPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `centroid varying vec3 vCutPos;
uniform vec3 uCutCam;
uniform float uCutOn;
uniform float uCutIn;
uniform vec4 uCutLow[${CUT.low}];
uniform vec4 uCutLowY[${CUT.low}];
uniform float uCutLowN;
uniform float uCutDown;
${cap ? 'uniform float uCutFull;' : ''}
uniform float uCutExt;
uniform vec4 uCutOut[${CUT.outs}];
uniform vec4 uCutOutY[${CUT.outs}];
uniform float uCutOutN;
uniform vec4 uCutPin[${CUT.pins}];
uniform vec4 uCutPinY[${CUT.pins}];
uniform float uCutPinN;
uniform vec4 uCutGone[${CUT.gone}];
uniform vec4 uCutGoneY[${CUT.gone}];
uniform float uCutGoneN;
uniform vec4 uPaint[${CUT.paint}];
uniform vec4 uPaintY[${CUT.paint}];
uniform vec3 uPaintC[${CUT.paint}];
uniform float uPaintN;
// y.zw: (cos - 1, sin) of a turned building's walls (#603), whose boxes are given turned back; (0, 0) elsewhere
vec2 cutTurn(vec4 y, vec3 p) {
  return vec2(p.x * (1.0 + y.z) - p.z * y.w, p.x * y.w + p.z * (1.0 + y.z));
}
bool cutInBox(vec4 r, vec4 y, vec3 p) {
  vec2 q = cutTurn(y, p);
  return q.x >= r.x && q.x <= r.z && q.y >= r.y && q.y <= r.w && p.y >= y.x && p.y <= y.y;
}
bool cutGone(vec3 p) {
  for (int i = 0; i < ${CUT.gone}; i++) { if (float(i) >= uCutGoneN) break; if (cutInBox(uCutGone[i], uCutGoneY[i], p)) return true; }
  return false;
}
bool cutPinned(vec3 p) {
  for (int i = 0; i < ${CUT.pins}; i++) { if (float(i) >= uCutPinN) break; if (cutInBox(uCutPin[i], uCutPinY[i], p)) return true; }
  return false;
}
bool cutLowered(vec3 p) {
  for (int i = 0; i < ${CUT.low}; i++) { if (float(i) >= uCutLowN) break; if (cutInBox(uCutLow[i], uCutLowY[i] - vec4(uCutDown, 0., 0., 0.), p)) return true; }
  return false;
}
${cap ? CAP_OPEN : ''}
bool cutKept(vec3 p) {
  if (uCutIn < 0.5) return false;
  if (uCutExt > 0.5) return true;
  for (int i = 0; i < ${CUT.outs}; i++) { if (float(i) >= uCutOutN) break; if (cutInBox(uCutOut[i], uCutOutY[i], p)) return true; }
  return false;
}
float cutBayer(vec2 p) {
  const float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  ivec2 q = ivec2(mod(floor(p), 4.0));
  return (m[q.x + q.y * 4] + 0.5) / 16.0;
}
void main() {
if (uCutGoneN > 0.5 && cutGone(vCutPos)) discard;
${cap ? 'if (uCutFull > 0.5 && !cutCapOpen(vCutPos)) discard;' : ''}
if (uCutOn > 0.5 && !cutPinned(vCutPos)) {
  if (cutLowered(vCutPos)) discard;
  if (!cutKept(vCutPos)) {
    float f = 1.0 - smoothstep(${(CUT.near * 0.6).toFixed(2)}, ${CUT.near.toFixed(2)}, length(vCutPos - uCutCam));
    if (f * ${CUT.ghost.toFixed(2)} > cutBayer(gl_FragCoord.xy)) discard;
  }
}`);
  };
  // a wall face painted in edit mode (the card's edit mode): the faces lying in its plane (a thin slab), facing
  // across it (yUP.zw: the face's direction), take its colour; the wall's object and material stay one
  const ob = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    ob(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
if (uPaintN > 0.5) {
  vec3 pn = normalize(cross(dFdx(vCutPos), dFdy(vCutPos)));
  for (int i = 0; i < ${CUT.paint}; i++) {
    if (float(i) >= uPaintN) break;
    if (cutInBox(uPaint[i], vec4(uPaintY[i].xy, 0.0, 0.0), vCutPos) && abs(dot(pn, vec3(uPaintY[i].z, 0.0, uPaintY[i].w))) > 0.8) diffuseColor.rgb = uPaintC[i];
  }
}`);
  };
  m.customProgramCacheKey = () => (cap ? 'cutcap' : 'cut');
  m.needsUpdate = true;
}
