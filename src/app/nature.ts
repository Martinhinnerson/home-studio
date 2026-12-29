// The garden's nature in the editor's 3D view (#745), without the realistic view or Blender: lawns with patches of
// lighter and darker grass instead of one repeated tile; water that is shallow and light by its shore and deep
// further out, with ripples and the sky in it; granite slabs on bare ground by a lake (Swedish skerry rock, grey
// and pink); the land and water carried on past the plot's edge and fading into the sky, so the model is no box;
// and every tree drawn in one go per material (tree-batch.ts).
//
// Shore distance: a small texture over the water and the land round it, each texel the distance (m) to the nearest
// shore (the water's outline, less where it runs along the plot's edge), made once per build. The water shades
// its depth from it and the bare ground its rock.
//
// Everything is in house coordinates (x east, y north, z up); the shaders get them from the world position as
// (x, -z). Materials are the editor's shared ones (MaterialCache), patched once; the uniforms are shared too.

import * as THREE from 'three';
import { WHOLE } from '../viewer/around.ts';
import { LOOK } from './look.ts';

/** How far from the shore bare ground turns to rock (m), and the water reaches its deep colour. */
export const NATURE = { rock: 6.5, deep: 9, fieldMax: 512, apron: { water: 140, ground: 45 } };

/** A number as GLSL wants it (always with a point). */
const gl = (v: number) => v.toFixed(3);

const U = {
  uShore: { value: null as THREE.Texture | null },
  uShoreRect: { value: new THREE.Vector4(0, 0, 1, 1) },       // x0, y0, 1/width, 1/height (house metres)
  uShoreOn: { value: 0 },
  uSkyTop: { value: new THREE.Color(LOOK.sky.top) },
  uSkyLow: { value: new THREE.Color(LOOK.sky.bottom) },
};

const NOISE = `
float natHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float natNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(natHash(i), natHash(i + vec2(1.0, 0.0)), f.x), mix(natHash(i + vec2(0.0, 1.0)), natHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
uniform sampler2D uShore;
uniform vec4 uShoreRect;
uniform float uShoreOn;
// metres to the nearest shore; far (1000) without water or outside the texture
float natShore(vec2 h) {
  vec2 uv = (h - uShoreRect.xy) * uShoreRect.zw;
  if (uShoreOn < 0.5 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1000.0;
  return texture2D(uShore, uv).r * ${gl(NATURE.rock * 4)};
}
varying vec3 vNatW;
`;

type Kind = 'grass' | 'water' | 'rock' | 'leaf';

/** Patch a material for its kind (once; later calls do nothing). Chains onto a patch that is already there. */
export function patchNature(m: THREE.MeshStandardMaterial, kind: Kind): void {
  if (m.userData.nature) return;
  m.userData.nature = kind;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vNatW;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNatW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', NOISE + (kind === 'water' ? 'uniform vec3 uSkyTop;\nuniform vec3 uSkyLow;\n' : '') + 'void main() {\nvec2 natH = vec2(vNatW.x, -vNatW.z);');
    sh.fragmentShader = kind === 'grass' ? grass(sh.fragmentShader) : kind === 'water' ? water(sh.fragmentShader) : kind === 'leaf' ? leaf(sh.fragmentShader) : rock(sh.fragmentShader);
  };
  m.customProgramCacheKey = () => `${prevKey.call(m)}|nature-${kind}`;
  m.needsUpdate = true;
}

// lighter and darker patches a few metres across, and drier yellowish ones, over the drawn grass
const grass = (f: string) => f.replace('#include <map_fragment>', `#include <map_fragment>
{
  float g1 = natNoise(natH * 0.09), g2 = natNoise(natH * 0.33 + 17.0), g3 = natNoise(natH * 1.4 + 5.0);
  float v = g1 * 0.55 + g2 * 0.3 + g3 * 0.15;
  diffuseColor.rgb *= mix(vec3(0.82, 0.88, 0.84), vec3(1.12, 1.1, 1.0), v);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.04, 0.72), smoothstep(0.62, 0.9, natNoise(natH * 0.17 + 41.0)) * 0.55);
}`);

// needles and leaves: lighter and darker clumps over a crown, finer specks close up (their average from afar)
const leaf = (f: string) => f.replace('#include <map_fragment>', `#include <map_fragment>
{
  vec3 w = vNatW;
  float l1 = natNoise(w.xz * 1.9 + vec2(w.y * 1.7, -w.y * 1.3)), l2 = natNoise(w.xz * 6.5 + vec2(w.y * 5.0, w.y * 3.0) + 11.0);
  float far = smoothstep(0.3, 1.2, length(fwidth(w * 6.5)));
  diffuseColor.rgb *= 0.8 + 0.3 * l1 + 0.2 * (mix(l2, 0.5, far) - 0.5);
}`);

// colour by depth (light by the shore, the material's own colour deep), wet rock right at the waterline, ripples in
// the normal, a low roughness for the sun's glitter and the sky mirrored at a slant
const water = (f: string) => f
  .replace('#include <map_fragment>', `#include <map_fragment>
float natD = natShore(natH);
{
  vec3 deep = diffuseColor.rgb * vec3(0.2, 0.34, 0.44);
  vec3 shallow = mix(diffuseColor.rgb, vec3(0.24, 0.3, 0.2), 0.45) * 0.72;
  float t = smoothstep(0.0, ${gl(NATURE.deep)}, natD + (natNoise(natH * 0.25) - 0.5) * 3.0);
  diffuseColor.rgb = mix(shallow, deep, t);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.15, 0.13), (1.0 - smoothstep(0.0, 0.9, natD)) * 0.55);
}`)
  .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = min(roughnessFactor, 0.24);')
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 p = natH, g = vec2(0.0);
  float px = length(fwidth(p));
  // a few wave trains, each faded out where it is smaller than a pixel
  vec3 W[5];
  W[0] = vec3(0.8, 0.6, 2.3); W[1] = vec3(-0.45, 0.89, 1.6); W[2] = vec3(0.97, -0.24, 1.1); W[3] = vec3(-0.7, -0.71, 0.75); W[4] = vec3(0.2, 0.98, 3.1);
  for (int i = 0; i < 5; i++) {
    float k = 6.2832 / W[i].z, a = 0.0045 * W[i].z * (1.0 - smoothstep(0.15, 0.6, px * k / 6.2832 * 4.0));
    float ph = dot(W[i].xy, p) * k + natNoise(p * 0.21 + float(i) * 7.0) * 6.0;
    g += W[i].xy * (a * k * cos(ph));
  }
  float e = 0.35, n0 = natNoise(p * 1.7);
  g += vec2(natNoise(p * 1.7 + vec2(e, 0.0)) - n0, natNoise(p * 1.7 + vec2(0.0, e)) - n0) * 0.05 * (1.0 - smoothstep(0.05, 0.25, px));
  g *= smoothstep(0.0, 1.5, natD);                   // calm right at the shore
  vec3 nh = normalize(vec3(-g.x, -g.y, 1.0));
  vec3 nv = normalize((viewMatrix * vec4(nh.x, nh.z, -nh.y, 0.0)).xyz);
  normal = gl_FrontFacing ? nv : -nv;
}`)
  .replace('#include <opaque_fragment>', `{
  float c = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
  float fr = 0.03 + 0.97 * pow(1.0 - c, 5.0);
  outgoingLight = mix(outgoingLight, mix(uSkyLow, uSkyTop, c * 0.6) * 0.85, fr * 0.65);
}
#include <opaque_fragment>`);

// bare ground near the shore: smooth, rounded granite (whalebacks: a coarse noise as their height, darker in the
// hollows), grey to pink in broad patches, a fine grain, a few long thin cracks, lichen higher up, wet at the water
const rock = (f: string) => f
  .replace('void main() {', `float natRock(vec2 h) { return natNoise(h * 0.16) * 0.65 + natNoise(h * 0.45 + 4.0) * 0.35; }
void main() {`)
  .replace('#include <map_fragment>', `#include <map_fragment>
float natD = natShore(natH), natBand = 0.0;
{
  natBand = 1.0 - smoothstep(${gl(NATURE.rock * 0.45)}, ${gl(NATURE.rock)}, natD + (natNoise(natH * 0.3) - 0.5) * ${gl(NATURE.rock * 0.9)});
  if (natBand > 0.001) {
    float far = smoothstep(0.4, 1.4, length(fwidth(natH * 8.0)));
    float hgt = natRock(natH), s2 = natNoise(natH * 1.9 + 9.0), s3 = mix(natNoise(natH * 8.0 + 3.0), 0.5, far);
    vec3 pink = vec3(0.37, 0.27, 0.245), grey = vec3(0.23, 0.225, 0.22);
    float tone = smoothstep(0.4, 0.85, natNoise(natH * 0.09 + 2.0) * 0.7 + natNoise(natH * 0.35 + 6.0) * 0.3);
    vec3 r = mix(grey, pink, tone) * (0.6 + 0.65 * hgt) * (0.88 + 0.16 * s2) * (0.84 + 0.32 * s3);
    r *= 1.0 - 0.3 * step(0.8, natNoise(natH * 23.0 + 1.0)) * (1.0 - far);     // dark grains of the granite, close up
    vec2 w = natH * 0.21 + vec2(natNoise(natH * 0.5), natNoise(natH * 0.5 + 13.0)) * 1.2;
    float crack = (1.0 - smoothstep(0.0, 0.014, abs(natNoise(w) - 0.5))) * smoothstep(0.5, 0.62, natNoise(natH * 0.07 + 31.0));
    r *= 1.0 - 0.45 * crack * (1.0 - smoothstep(0.02, 0.08, length(fwidth(w))));
    r = mix(r, vec3(0.4, 0.41, 0.3), smoothstep(0.7, 0.85, natNoise(natH * 0.8 + 21.0)) * 0.4 * smoothstep(2.0, 4.0, natD));   // lichen
    r *= mix(0.55, 1.0, smoothstep(0.0, 1.2, natD));   // wet at the waterline
    diffuseColor.rgb = mix(diffuseColor.rgb, r, natBand);
  }
}`)
  .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.3, 0.8, smoothstep(0.0, 1.2, natD)), natBand);')
  .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (natBand > 0.001) {
  float e = 0.3, n0 = natRock(natH);
  vec2 g = vec2(natRock(natH + vec2(e, 0.0)) - n0, natRock(natH + vec2(0.0, e)) - n0) / e * 3.2 * natBand;
  normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, g.y, 0.0)).xyz);
}`);

/** The shore distance field from the water's top triangles (house coordinates, flat array of x, y per point,
 *  3 points a triangle) and the plot (edges along it are no shore). Null without water. */
export function shoreField(tris: number[], plot: [number, number, number, number] | null, maxPx = NATURE.fieldMax):
  { data: Uint8Array<ArrayBuffer>; w: number; h: number; rect: [number, number, number, number] } | null {
  if (tris.length < 6) return null;
  // boundary edges: those of one triangle only
  const key = (x: number, y: number) => `${Math.round(x * 100)},${Math.round(y * 100)}`;
  const edges = new Map<string, [number, number, number, number, number]>();
  for (let i = 0; i + 5 < tris.length; i += 6) {
    for (let k = 0; k < 3; k++) {
      const ax = tris[i + 2 * k], ay = tris[i + 2 * k + 1], bx = tris[i + 2 * ((k + 1) % 3)], by = tris[i + 2 * ((k + 1) % 3) + 1];
      const ka = key(ax, ay), kb = key(bx, by), id = ka < kb ? ka + '|' + kb : kb + '|' + ka;
      const e = edges.get(id);
      if (e) e[4]++; else edges.set(id, [ax, ay, bx, by, 1]);
    }
  }
  const E = 0.3;
  const onPlot = (x: number, y: number, v: number, k: 0 | 1) => (k === 0 ? Math.abs(x - v) < E : Math.abs(y - v) < E);
  const shore: [number, number, number, number][] = [];
  for (const [ax, ay, bx, by, n] of edges.values()) {
    if (n !== 1) continue;
    if (plot && ([[plot[0], 0], [plot[1], 1], [plot[2], 0], [plot[3], 1]] as [number, 0 | 1][]).some(([v, k]) => onPlot(ax, ay, v, k) && onPlot(bx, by, v, k))) continue;
    shore.push([ax, ay, bx, by]);
  }
  if (!shore.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [ax, ay, bx, by] of shore) { x0 = Math.min(x0, ax, bx); y0 = Math.min(y0, ay, by); x1 = Math.max(x1, ax, bx); y1 = Math.max(y1, ay, by); }
  const pad = NATURE.deep + 2;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const cell = Math.max(0.2, Math.max(x1 - x0, y1 - y0) / maxPx);
  const w = Math.ceil((x1 - x0) / cell) + 1, h = Math.ceil((y1 - y0) / cell) + 1;
  // nearest shore point per texel: seeds along the edges, then two sweeps (8SSEDT-like, with the seed's position)
  const sx = new Float32Array(w * h).fill(NaN), sy = new Float32Array(w * h).fill(NaN);
  for (const [ax, ay, bx, by] of shore) {
    const l = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(l / (cell * 0.5)));
    for (let s = 0; s <= n; s++) {
      const x = ax + (bx - ax) * s / n, y = ay + (by - ay) * s / n;
      const i = Math.round((x - x0) / cell), j = Math.round((y - y0) / cell);
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const k = j * w + i, cx = x0 + i * cell, cy = y0 + j * cell;
      if (Number.isNaN(sx[k]) || Math.hypot(x - cx, y - cy) < Math.hypot(sx[k] - cx, sy[k] - cy)) { sx[k] = x; sy[k] = y; }
    }
  }
  const relax = (i: number, j: number, di: number, dj: number) => {
    const a = i + di, b = j + dj;
    if (a < 0 || b < 0 || a >= w || b >= h) return;
    const q = b * w + a;
    if (Number.isNaN(sx[q])) return;
    const k = j * w + i, cx = x0 + i * cell, cy = y0 + j * cell;
    if (Number.isNaN(sx[k]) || Math.hypot(sx[q] - cx, sy[q] - cy) < Math.hypot(sx[k] - cx, sy[k] - cy)) { sx[k] = sx[q]; sy[k] = sy[q]; }
  };
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) { relax(i, j, -1, 0); relax(i, j, 0, -1); relax(i, j, -1, -1); relax(i, j, 1, -1); }
    for (let i = w - 1; i >= 0; i--) relax(i, j, 1, 0);
  }
  for (let j = h - 1; j >= 0; j--) {
    for (let i = w - 1; i >= 0; i--) { relax(i, j, 1, 0); relax(i, j, 0, 1); relax(i, j, 1, 1); relax(i, j, -1, 1); }
    for (let i = 0; i < w; i++) relax(i, j, -1, 0);
  }
  const data = new Uint8Array(w * h), max = NATURE.rock * 4;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i, d = Number.isNaN(sx[k]) ? max : Math.hypot(sx[k] - (x0 + i * cell), sy[k] - (y0 + j * cell));
    data[k] = Math.round(Math.min(1, d / max) * 255);
  }
  return { data, w, h, rect: [x0, y0, x0 + (w - 1) * cell, y0 + (h - 1) * cell] };
}

/** Put a shore field in the shaders' uniforms (null: no water, nothing turns to rock). */
export function useShore(f: ReturnType<typeof shoreField>): void {
  U.uShore.value?.dispose();
  U.uShore.value = null;
  U.uShoreOn.value = 0;
  if (!f) return;
  const t = new THREE.DataTexture(f.data, f.w, f.h, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  U.uShore.value = t;
  // texel centres: the field's first and last texel sit on the rect's edges
  const [x0, y0, x1, y1] = f.rect, cw = (x1 - x0) / (f.w - 1), ch = (y1 - y0) / (f.h - 1);
  U.uShoreRect.value.set(x0 - cw / 2, y0 - ch / 2, 1 / (x1 - x0 + cw), 1 / (y1 - y0 + ch));
  U.uShoreOn.value = 1;
}

/** Fade a material out with the distance (m) from the plot's rectangle `rect` (x0, y0, x1, y1): whole at `from`,
 *  gone at `to`. Chains onto a patch already there. */
function patchFade(m: THREE.Material, rect: THREE.Vector4, from: number, to: number): void {
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.transparent = true;
  m.depthWrite = false;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uFadeRect = { value: rect };
    if (!sh.vertexShader.includes('vNatW;')) sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vNatW;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNatW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `${sh.fragmentShader.includes('varying vec3 vNatW;') ? '' : 'varying vec3 vNatW;\n'}uniform vec4 uFadeRect;\nvoid main() {`)
      .replace('#include <opaque_fragment>', `{
  vec2 fh = vec2(vNatW.x, -vNatW.z);
  float fd = length(max(max(uFadeRect.xy - fh, fh - uFadeRect.zw), 0.0));
  float ft = 1.0 - smoothstep(${from.toFixed(1)}, ${to.toFixed(1)}, fd);
  diffuseColor.a *= ft * ft;
}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `${prevKey.call(m)}|fade${from}-${to}`;
}

const WATER = /(water|vatten|pond|damm|lake|sjö|sea|hav)/i;
const avgCache = new WeakMap<object, THREE.Color>();

/** A material's colour as it looks from afar (its pattern's average times its colour), linear. */
function lookColour(m: THREE.MeshStandardMaterial): THREE.Color {
  const c = m.color.clone(), img = m.map?.image as HTMLCanvasElement | undefined;
  if (!img || typeof document === 'undefined' || !(img as any).getContext) return c;
  let a = avgCache.get(img);
  if (!a) {
    const k = document.createElement('canvas');
    k.width = k.height = 4;
    const g = k.getContext('2d')!;
    g.drawImage(img, 0, 0, 4, 4);
    const d = g.getImageData(0, 0, 4, 4).data;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    a = new THREE.Color().setRGB(r / 16 / 255, gg / 16 / 255, b / 16 / 255, THREE.SRGBColorSpace);
    avgCache.set(img, a);
  }
  return c.multiply(a);
}

interface Surface { tris: number[]; mat: THREE.MeshStandardMaterial }   // x, y, z per point (house)

function materialsOf(o: THREE.Mesh): THREE.Material[] { return Array.isArray(o.material) ? o.material : [o.material]; }

/** Each triangle of `mesh` drawn with `want`, in house coordinates (through `toHouse`), facing up if `up`. */
function trianglesOf(mesh: THREE.Mesh, toHouse: THREE.Matrix4, want: (m: THREE.Material) => boolean, up: boolean): Map<THREE.Material, number[]> {
  const out = new Map<THREE.Material, number[]>();
  const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return out;
  const mats = materialsOf(mesh), groups = mesh.geometry.groups.length ? mesh.geometry.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
  const idx = mesh.geometry.index, v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const g of groups) {
    const m = mats[g.materialIndex ?? 0];
    if (!m || !want(m)) continue;
    const arr = out.get(m) ?? [];
    for (let i = g.start; i + 2 < g.start + g.count; i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(toHouse);
      if (up) {
        e1.subVectors(v[1], v[0]); e2.subVectors(v[2], v[0]);
        const n = e1.cross(e2);
        if (Math.abs(n.z) < 0.9 * n.length()) continue;
      }
      for (const p of v) arr.push(p.x, p.y, p.z);
    }
    if (arr.length) out.set(m, arr);
  }
  return out;
}

function sameNumbers(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** The z of the triangle under (x, y), or null. */
function zIn(tris: number[], x: number, y: number): number | null {
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], bx = tris[i + 3], by = tris[i + 4], cx = tris[i + 6], cy = tris[i + 7];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, l3 = 1 - l1 - l2;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) return l1 * tris[i + 2] + l2 * tris[i + 5] + l3 * tris[i + 8];
  }
  return null;
}

/** The nature of one build: patched materials (kept), the shore field and the apron round the plot. */
export class Nature {
  readonly apron = new THREE.Group();
  private plate: THREE.Object3D | null = null;
  private owned: THREE.Material[] = [];
  private banks = new WeakMap<THREE.Material, THREE.Material>();
  private shoreKey = '';

  constructor(root: THREE.Object3D) {
    this.apron.name = 'Surroundings';
    this.apron.userData.nature = true;
    root.add(this.apron);
  }

  private laid = '';
  /** the upward triangles of a water or lawn mesh, as last walked (by its geometry; `said`: where, as what, drawn with what) */
  private walked = new WeakMap<THREE.BufferGeometry, { said: string; tris: Map<THREE.Material, number[]> }>();
  private shoreOf: { from: number[][]; said: string } | null = null;
  /** what the apron was last asked to be laid from, for another distance (#894) */
  private last: Parameters<Nature['layApron']> | null = null;
  /** metres from the plot's edge the land and the water reach; null: each its own (NATURE.apron) */
  private distance: number | null = null;
  /** what the apron was last made from (its corners and colours): the same again is left standing */
  private apronOf: { w: number[]; g: number[]; col: number[]; water: string; plot: string } | null = null;
  /** counts for checks: aprons laid, and aprons left standing because they would be the same */
  readonly work = { laid: 0, stood: 0 };

  /** After a build: patch what is new, measure the shore, lay the apron. */
  rebuild(model: THREE.Object3D, root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4();
    const water: Surface[] = [], lawn: Surface[] = [];
    let plate: THREE.Mesh | null = null, plateArea = 0;
    const bank = new Set<THREE.Mesh>();
    const box = new THREE.Box3();
    // what the shore and the apron are made from: the water, the lawns and the ground
    const from: { mesh: THREE.Mesh; feature: string | undefined; plot: boolean }[] = [];
    let same = toRoot.elements.join(), rest = '', plotted = false;
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let feature: string | undefined, role: string | undefined;
      for (let p: THREE.Object3D | null = o; p && p !== model; p = p.parent) { feature ??= p.userData.feature; role ??= p.userData.role; }
      for (const m of materialsOf(mesh)) {
        const s = m as THREE.MeshStandardMaterial;
        if (!s.isMeshStandardMaterial) continue;
        if (m.userData.cover === 'grass') patchNature(s, 'grass');
        else if ((feature === 'water' || feature === 'pool') && WATER.test(m.name + ' ' + (m.userData.key ?? ''))) patchNature(s, 'water');
        else if (feature === 'water' && !s.userData.nature) bank.add(mesh);
        else if (role === 'ground' && !s.transparent) patchNature(s, 'rock');
      }
      if (feature === 'water' || feature === 'lawn' || role === 'ground') {
        from.push({ mesh, feature, plot: !!o.userData.plot });
        const said = `|${mesh.geometry.uuid}:${materialsOf(mesh).map((m) => m.uuid).join()}:${mesh.matrixWorld.elements.join()}:${feature}:${JSON.stringify(o.userData.plot ?? 0)}`;
        if (feature === 'water' || feature === 'lawn' || o.userData.plot) same += said;
        else rest += said;
        if (o.userData.plot) plotted = true;
      }
    });
    // the plate is the ground that carries the plot; only without one do the other pieces of ground (the cut earth
    // round a basement, which changes with its walls) have a say in which mesh is the plate
    if (!plotted) same += rest;
    // the same objects in the same places as last time (an edit elsewhere, viewport.patchRoot): all of it stands
    const stands = !bank.size && same === this.laid;
    this.laid = same;
    if (stands) return;
    for (const { mesh, feature, plot: own } of from) {
      M.multiplyMatrices(toRoot, mesh.matrixWorld);
      if (feature === 'water' || feature === 'lawn') {
        // (a mesh that stands as it stood is not walked again: the lake, when a lawn was cut round a deck that moved)
        const said = `${feature}|${M.elements.join()}|${materialsOf(mesh).map((m) => m.uuid).join()}`, had = this.walked.get(mesh.geometry);
        const tris = had?.said === said ? had.tris : trianglesOf(mesh, M, (m) => (feature === 'lawn' ? true : WATER.test(m.name + ' ' + (m.userData.key ?? ''))), true);
        this.walked.set(mesh.geometry, { said, tris });
        for (const [m, t] of tris) (feature === 'water' ? water : lawn).push({ tris: t, mat: m as THREE.MeshStandardMaterial });
      } else {
        box.setFromObject(mesh).applyMatrix4(toRoot);
        const a = (box.max.x - box.min.x) * (box.max.y - box.min.y) + (own ? 1e9 : 0);   // the plate itself first
        if (a > plateArea) { plateArea = a; plate = mesh; }
      }
    }
    // a lake's bank and bed (soil) read as the wet rock of its shore: a copy of their material, patched as rock
    for (const mesh of bank) {
      const own = materialsOf(mesh).map((m) => {
        if (m.userData.nature) return m;
        let c = this.banks.get(m);
        if (!c) { c = (m as THREE.MeshStandardMaterial).clone(); patchNature(c as THREE.MeshStandardMaterial, 'rock'); this.banks.set(m, c); }
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? own : own[0];
    }
    const pl = plate as THREE.Mesh | null;
    let plot: [number, number, number, number] | null = null;
    if (pl) {
      const own = pl.userData.plot as number[] | undefined;      // the plot the ground was built for (site.ts)
      box.setFromObject(pl).applyMatrix4(toRoot);
      plot = Array.isArray(own) && own.length === 4 && own.every(Number.isFinite) ? own as [number, number, number, number] : [box.min.x, box.min.y, box.max.x, box.max.y];
    }
    // the field again only when the water or the plot changed (most edits leave them be); the same water as last
    // time (the very lists) is not added up again
    const flatNow = () => {
      const flat: number[] = [];
      for (const w of water) for (let i = 0; i + 2 < w.tris.length; i += 3) flat.push(w.tris[i], w.tris[i + 1]);
      return flat;
    };
    let flat: number[] | null = null;
    if (!this.shoreOf || this.shoreOf.from.length !== water.length || water.some((w, i) => w.tris !== this.shoreOf!.from[i])) {
      flat = flatNow();
      let sum = 0;
      for (let i = 0; i < flat.length; i++) sum = (sum * 31 + Math.round(flat[i] * 100)) % 2147483647;
      this.shoreOf = { from: water.map((w) => w.tris), said: `${flat.length}|${sum}` };
    }
    const key = `${this.shoreOf.said}|${plot?.join() ?? ''}`;
    if (key !== this.shoreKey) { this.shoreKey = key; useShore(shoreField(flat ?? flatNow(), plot)); }
    this.layApron(pl, plot, water, lawn, toRoot);
  }

  /** How far round the plot the land and the water go on (#894); null: as far as they usually do. */
  setDistance(metres: number | null): void {
    if (metres === this.distance) return;
    this.distance = metres;
    if (this.last) this.layApron(...this.last);
  }

  private clearApron(): void {
    for (const c of [...this.apron.children]) { (c as THREE.Mesh).geometry?.dispose(); this.apron.remove(c); }
    for (const m of this.owned) m.dispose();
    this.owned = [];
  }

  private layApron(plate: THREE.Mesh | null, plot: [number, number, number, number] | null, water: Surface[], lawn: Surface[], toRoot: THREE.Matrix4): void {
    this.last = [plate, plot, water, lawn, toRoot];
    this.plate = plate;
    if (!plate || !plot) { this.clearApron(); this.apronOf = null; return; }
    const [x0, y0, x1, y1] = plot;
    if (x1 - x0 < 1 || y1 - y0 < 1) { this.clearApron(); this.apronOf = null; return; }
    // the plate's top along each side: its highest vertex at each spot of the edge
    const M = new THREE.Matrix4().multiplyMatrices(toRoot, plate.matrixWorld), pos = plate.geometry.getAttribute('position') as THREE.BufferAttribute;
    const sides: Map<number, number>[] = [new Map(), new Map(), new Map(), new Map()];   // s (x0..x1 or y0..y1, cm) -> z; sides S, E, N, W
    const v = new THREE.Vector3(), E = 0.03;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      const put = (k: number, s: number) => { const q = Math.round(s * 100), o = sides[k].get(q); if (o === undefined || v.z > o) sides[k].set(q, v.z); };
      if (Math.abs(v.y - y0) < E) put(0, v.x);
      if (Math.abs(v.x - x1) < E) put(1, v.y);
      if (Math.abs(v.y - y1) < E) put(2, v.x);
      if (Math.abs(v.x - x0) < E) put(3, v.y);
    }
    const lines = sides.map((m) => [...m.entries()].sort((a, b) => a[0] - b[0]).map(([s, z]) => [s / 100, z] as [number, number]));
    const top = box3Top(plate, toRoot);
    const along = (k: number, s: number): number => {
      const l = lines[k];
      if (!l.length) return top;
      if (s <= l[0][0]) return l[0][1];
      for (let i = 1; i < l.length; i++) if (s <= l[i][0]) { const [sa, za] = l[i - 1], [sb, zb] = l[i]; return za + (zb - za) * (s - sa) / (sb - sa || 1); }
      return l[l.length - 1][1];
    };
    // what is at a point of the plot's edge: water (its level), a lawn or the bare ground (their colour and height)
    const plateMat = materialsOf(plate).find((m) => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) as THREE.MeshStandardMaterial | undefined;
    const bare = plateMat ? lookColour(plateMat) : new THREE.Color(0.5, 0.5, 0.45);
    // every point asked about lies 0.15 m inside one of the plot's sides: only the triangles that reach that far out
    // can hold it. The others (most of a lake, every lawn in the middle) are not looked through for each point.
    const R = 0.2;
    const rim = (s: Surface): Surface => {
      const t = s.tris, tris: number[] = [];
      for (let i = 0; i + 8 < t.length; i += 9) {
        const ax = t[i], ay = t[i + 1], bx = t[i + 3], by = t[i + 4], cx = t[i + 6], cy = t[i + 7];
        if (Math.min(ax, bx, cx) <= x0 + R || Math.max(ax, bx, cx) >= x1 - R || Math.min(ay, by, cy) <= y0 + R || Math.max(ay, by, cy) >= y1 - R)
          for (let k = 0; k < 9; k++) tris.push(t[i + k]);
      }
      return { tris, mat: s.mat };
    };
    water = water.map(rim);
    lawn = lawn.map(rim);
    const at = (x: number, y: number) => {
      const ix = THREE.MathUtils.clamp(x, x0 + 0.15, x1 - 0.15), iy = THREE.MathUtils.clamp(y, y0 + 0.15, y1 - 0.15);
      for (const w of water) { const z = zIn(w.tris, ix, iy); if (z !== null) return { water: w, z, colour: null as THREE.Color | null }; }
      const k = Math.abs(y - y0) < 1e-6 ? 0 : Math.abs(x - x1) < 1e-6 ? 1 : Math.abs(y - y1) < 1e-6 ? 2 : 3;
      const z = along(k, k === 0 || k === 2 ? x : y);
      for (const l of lawn) if (zIn(l.tris, ix, iy) !== null) return { water: null, z, colour: lookColour(l.mat) };
      return { water: null, z, colour: bare };
    };
    // the edge in steps of about 2 m, and how far out each ring lies
    const steps = (a: number, b: number) => { const n = Math.max(1, Math.round((b - a) / 2)); return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n); };
    const chosen = this.distance, reach = chosen ?? NATURE.apron.water;
    const RING = [...[0, 1.5, 4, 9, 18, 34, 60, 100, 200, 350, 600].filter((d) => d < reach), reach];
    const xs = [...RING.slice(1).reverse().map((d) => x0 - d), ...steps(x0, x1), ...RING.slice(1).map((d) => x1 + d)];
    const ys = [...RING.slice(1).reverse().map((d) => y0 - d), ...steps(y0, y1), ...RING.slice(1).map((d) => y1 + d)];
    const edge = new Map<string, ReturnType<typeof at>>();
    const onEdge = (x: number, y: number) => {          // (x, y) on the edge (snap() puts it there)
      const k = `${x.toFixed(2)},${y.toFixed(2)}`;
      let r = edge.get(k);
      if (!r) { r = at(x, y); edge.set(k, r); }
      return r;
    };
    const wPos: number[] = [], gPos: number[] = [], gCol: number[] = [];
    // the ground's height and colour at a corner of a ground cell `c`
    const groundAt = (c: ReturnType<typeof at>, x: number, y: number) => {
      const e = onEdge(snap(x, x0, x1), snap(y, y0, y1));
      return { z: (e.water ? c.z : e.z) - 0.01, col: e.colour ?? c.colour! };
    };
    const cells: (ReturnType<typeof at> | null)[][] = ys.map(() => xs.map(() => null));
    let wMat: THREE.MeshStandardMaterial | null = null;
    for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
      if (cx > x0 && cx < x1 && cy > y0 && cy < y1) continue;           // the plot itself
      const c = cells[j][i] = onEdge(snap(cx, x0, x1), snap(cy, y0, y1));
      const quad = [[xs[i], ys[j]], [xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]], [xs[i], ys[j + 1]]];
      if (c.water) {
        wMat ??= c.water.mat;
        for (const q of [0, 1, 2, 0, 2, 3]) wPos.push(quad[q][0], quad[q][1], c.z - 0.005);
      } else {
        for (const q of [0, 1, 2, 0, 2, 3]) {
          const { z, col } = groundAt(c, quad[q][0], quad[q][1]);
          gPos.push(quad[q][0], quad[q][1], z);
          gCol.push(col.r, col.g, col.b);
        }
      }
    }
    // Where the ground out there meets the water, it stands higher: a bank down into the water closes the gap between
    // them, through which the light sky showed as a thin line along the edge (#894).
    for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
      const c = cells[j][i];
      if (!c || c.water) continue;
      const [xa, xb, ya, yb] = [xs[i], xs[i + 1], ys[j], ys[j + 1]];
      // the four sides, each with the water on its right
      for (const [n, ax, ay, bx, by] of [[cells[j][i + 1], xb, ya, xb, yb], [cells[j][i - 1], xa, yb, xa, ya], [cells[j + 1]?.[i], xb, yb, xa, yb], [cells[j - 1]?.[i], xa, ya, xb, ya]] as const) {
        if (!n?.water) continue;
        const a = groundAt(c, ax, ay), b = groundAt(c, bx, by), foot = n.z - 0.02;
        if (Math.max(a.z, b.z) <= foot) continue;
        for (const [x, y, z, col] of [[ax, ay, a.z, a.col], [ax, ay, foot, a.col], [bx, by, foot, b.col], [ax, ay, a.z, a.col], [bx, by, foot, b.col], [bx, by, b.z, b.col]] as const) {
          gPos.push(x, y, z);
          gCol.push(col.r, col.g, col.b);
        }
      }
    }
    // The same corners and colours as the apron that lies there (a lawn in the middle was cut round a deck that
    // moved; the ground was cut where a terrace sank): it stays, with its materials. A new one would be the same
    // numbers, and its new materials would have their shaders compiled again, on every step of a drag.
    const now = { w: wPos, g: gPos, col: gCol, water: wMat ? `${wMat.color.r},${wMat.color.g},${wMat.color.b},${wMat.roughness}` : '', plot: `${plot.join()}|${chosen ?? ''}` };
    const was = this.apronOf;
    this.apronOf = now;
    if (was && was.water === now.water && was.plot === now.plot && sameNumbers(was.w, now.w) && sameNumbers(was.g, now.g) && sameNumbers(was.col, now.col) && (this.apron.children.length > 0 || !(now.w.length + now.g.length))) { this.work.stood++; return; }
    this.work.laid++;
    this.clearApron();
    const rect = new THREE.Vector4(x0, y0, x1, y1);
    const add = (p: number[], mat: THREE.Material, col?: number[]) => {
      if (!p.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
      if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, mat);
      m.raycast = () => {};
      m.receiveShadow = true;
      m.renderOrder = -2;
      this.apron.add(m);
      this.owned.push(mat);
    };
    if (wMat) {
      const m = new THREE.MeshStandardMaterial({ name: 'Surroundings water', color: wMat.color, roughness: wMat.roughness, metalness: 0 });
      patchNature(m, 'water');
      patchFade(m, rect, chosen === null ? 4 : chosen * WHOLE, reach);
      add(wPos, m);
    }
    const g = new THREE.MeshStandardMaterial({ name: 'Surroundings ground', vertexColors: true, roughness: 1, metalness: 0 });
    patchNature(g, 'grass');
    patchFade(g, rect, chosen === null ? 1.5 : chosen * WHOLE, chosen ?? NATURE.apron.ground);
    add(gPos, g, gCol);
  }

  /** Before each frame: the apron shows where the plate does, in 3D only. */
  sync(threeD: boolean): void {
    let on = threeD && !!this.plate;
    for (let o: THREE.Object3D | null = this.plate; on && o; o = o.parent) if (!o.visible) on = false;
    this.apron.visible = on;
  }

  dispose(): void {
    this.clearApron();
    this.apron.removeFromParent();
  }
}

/** A coordinate pulled onto the plot's range when it lies past it (the edge point a cell outside belongs to). */
function snap(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }

function box3Top(o: THREE.Object3D, toRoot: THREE.Matrix4): number {
  return new THREE.Box3().setFromObject(o).applyMatrix4(toRoot).max.z;
}
