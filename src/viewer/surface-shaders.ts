// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// What the viewer adds to materials' shaders: snow and frost, leaves, bark, wet paving, the land's far edge, glass and the glow in a window.
import * as THREE from 'three';

// Snow and frost cover, added to a material's shader: patchy (noise over the ground plane,
// coarse patches plus fine grain) and only on surfaces that face up. uCoverAmt 0-1.
// leaf (high quality only): trees, bushes and hedges get clumps of lighter and darker leaves and a ragged
// edge instead of smooth balls; u.season turns the leaves of those that shed them (see _season).
const LEAF_FNS = `uniform vec3 uLeafAutumn;
float lHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lHash(i), lHash(i + vec3(1, 0, 0)), f.x), mix(lHash(i + vec3(0, 1, 0)), lHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(lHash(i + vec3(0, 0, 1)), lHash(i + vec3(1, 0, 1)), f.x), mix(lHash(i + vec3(0, 1, 1)), lHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
export const AUTUMN = [new THREE.Color().setRGB(0.72, 0.42, 0.07), new THREE.Color().setRGB(0.62, 0.22, 0.05)], WINTER = new THREE.Color();

// Bark: furrows up the trunk, or on a birch dark dashes round the white stem
export function patchBark(m, birch) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vBark;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBark = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', LEAF_FNS.replace(/^uniform.*\n/, '') + 'varying vec3 vBark;\nvoid main() {')
      .replace('#include <map_fragment>', birch ? `#include <map_fragment>
float bk = smoothstep(0.66, 0.74, lNoise(vBark * vec3(9.0, 34.0, 9.0))) * smoothstep(0.35, 0.6, lNoise(vBark * vec3(3.0, 5.0, 3.0)));
bk = mix(bk, 0.12, smoothstep(0.5, 1.4, length(fwidth(vBark * 34.0))));     // too small to see from here: its average
diffuseColor.rgb *= mix(1.0, 0.16, bk) * (0.9 + 0.15 * lNoise(vBark * 6.0));` : `#include <map_fragment>
float bk = lNoise(vBark * vec3(38.0, 5.0, 38.0));
bk = mix(bk, 0.5, smoothstep(0.5, 1.4, length(fwidth(vBark * 38.0))));
diffuseColor.rgb *= 0.55 + 0.7 * bk + 0.2 * lNoise(vBark * 4.0);`);
  };
  m.customProgramCacheKey = () => (birch ? 'birch' : 'bark');
  m.needsUpdate = true;
}

// after dark snow on lit surfaces (roofs, the car) gives off a little light of its own, so that it reads
// like the moonlit snow on the unlit night lawn rather than vanishing into a black roof (_paintGround)
export const COVER_GLOW = { value: 0 };
// The garden's lamps on the unlit night lawn (it takes no lights, so that light from indoors can't leak out
// onto it): up to 12 pools of light, position and reach in uYardP, colour times strength in uYardC (_yardGlow)
export const YARD = { uYardN: { value: 0 }, uYardP: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
               uYardC: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) } };

export function patchCover(m, u, leaf) {
  const chained = !!(m.userData.cutPatched || m.userData.farPatched), prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    if (chained) prev.call(m, sh, r);
    sh.uniforms.uCoverAmt = u.amt;
    sh.uniforms.uCoverColor = u.color;
    sh.uniforms.uCoverGrain = u.grain;
    sh.uniforms.uCoverGlow = COVER_GLOW;
    if (u.litter) sh.uniforms.uLitter = u.litter;
    if (u.bare) sh.uniforms.uBare = u.bare;
    if (u.yard) Object.assign(sh.uniforms, YARD);
    if (u.wet) { sh.uniforms.uCoverWet = u.wet; sh.uniforms.uCoverSky = u.sky; sh.uniforms.uCoverRain = u.rain; }
    if (leaf) sh.uniforms.uLeafAutumn = u.season;
    if (leaf && u.sway) {                             // trees and hedges sway with the wind (_weatherFrame)
      sh.uniforms.uSway = u.sway;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'uniform vec4 uSway;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
if (dot(uSway.xy, uSway.xy) > 1e-6) {
  vec3 sP = (modelMatrix * vec4(transformed, 1.0)).xyz;
  float sH = max(0.0, sP.y - uSway.w - 0.3), ph = sP.x * 0.37 + sP.z * 0.53;
  float gust = 0.55 + 0.35 * sin(uSway.z * 1.3 + ph) + 0.15 * sin(uSway.z * 3.1 + ph * 2.3);
  vec3 sD = vec3(uSway.x, 0.0, uSway.y) * 0.0022 * pow(sH, 1.3) * gust;
  sD.y = -0.25 * length(sD.xz) * min(1.0, sH * 0.2);                   // bending tips dip a little
  transformed += inverse(mat3(modelMatrix)) * sD;
}`);
    }
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vCoverPos;\nvarying vec3 vCoverN;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoverPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvCoverN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `varying vec3 vCoverPos;
varying vec3 vCoverN;
uniform float uCoverAmt;
uniform vec3 uCoverColor;
uniform float uCoverGrain;
uniform float uCoverGlow;
${u.litter ? 'uniform vec3 uLitter;' : ''}
${u.bare ? 'uniform vec3 uBare;' : ''}
${u.yard ? 'uniform int uYardN;\nuniform vec4 uYardP[12];\nuniform vec3 uYardC[12];' : ''}
float cCoverM = 0.0;
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), f.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>${u.bare ? `
// a simulated season (#326): deciduous crowns thin out leaf clump by leaf clump as their leaves fall (uBare.z 0-1)
if (uBare.z > 0.001 && fract(sin(dot(floor(vCoverPos * 7.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453) < uBare.z) discard;` : ''}
//LEAF${u.litter ? `
// autumn: fallen leaves lie scattered on the lawn, in drifts, under any snow
if (uLitter.x > 0.01) {
  vec2 lq = vCoverPos.xz;
  float lN = cNoise(lq * 11.0) * 0.65 + cNoise(lq * 1.6) * 0.35;
  float lM = uLitter.x * smoothstep(0.6, 0.66, lN) * smoothstep(0.7, 0.9, vCoverN.y);
  float lH = cHash(floor(lq * 11.0));
  // tinted from the grass's own brightness, so they darken with it (the unlit night lawn is darkened by its colour)
  float lG = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  diffuseColor.rgb = mix(diffuseColor.rgb, lG * 2.4 * mix(vec3(0.62, 0.27, 0.06), vec3(0.78, 0.55, 0.12), lH) * (0.75 + 0.3 * cHash(floor(lq * 23.0))), lM * 0.9);
}` : ''}
if (uCoverAmt > 0.001) {
  vec2 q = vCoverPos.xz;
  float fine = cNoise(q * 23.0);
  float patches = cNoise(q * 0.9) * 0.6 + cNoise(q * 3.1) * 0.4;
  float a = pow(uCoverAmt, 0.6);
  // snow: patches that grow together; frost (uCoverGrain 1): a soft, grainy whitening
  // (the last term closes them up when it is deep: at full depth the lowest tenth of the noise stayed bare,
  // a black and white camouflage on a dark roof)
  float sLo = 1.0 - a * 1.1 - 0.35 * a * a * a * a;
  float snowM = smoothstep(sLo, sLo + 0.3, patches * 0.85 + fine * 0.15) * (0.9 + 0.1 * fine);
  // (frost stays a whitening the grass shows through: at 0.85 it read as a thin snow)
  float frostM = clamp(uCoverAmt * 1.2 * (0.35 + 0.65 * fine) * (0.75 + 0.5 * patches), 0.0, 0.62);
  float m = mix(snowM, frostM, uCoverGrain) * smoothstep(0.3, 0.8, vCoverN.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, uCoverColor, m);
  cCoverM = m;
}${u.yard ? `
vec3 yL = vec3(0.0);
for (int i = 0; i < 12; i++) {
  if (i >= uYardN) break;
  vec3 yv = vCoverPos - uYardP[i].xyz;
  float yd = length(yv * vec3(1.0, 0.5, 1.0)) / uYardP[i].w;      // the height counts half: a lamp up a wall still lights the grass below
  yL += uYardC[i] * (1.0 - smoothstep(0.0, 1.0, yd)) * (1.0 - smoothstep(0.0, 1.0, yd));
}
diffuseColor.rgb *= 1.0 + yL;` : ''}${u.wet ? `
// puddles on wet paving: dark, smooth patches in the hollows that mirror the sky, more at a slant
float cPud = uCoverWet * smoothstep(0.715, 0.74, cNoise(vCoverPos.xz * 1.3) * 0.7 + cNoise(vCoverPos.xz * 4.1) * 0.3) * smoothstep(0.85, 0.97, vCoverN.y);
diffuseColor.rgb *= 1.0 - 0.55 * cPud;
// rain rings: drops land at random spots in the puddles and send out a ring that widens and fades
float cRip = 0.0;
if (uCoverRain.x > 0.01 && cPud > 0.01) {
  vec2 rp = vCoverPos.xz * 2.5;
  for (int i = 0; i < 3; i++) {
    vec2 c = floor(rp), f = fract(rp) - 0.5;
    float h = fract(sin(dot(c + float(i) * 17.0, vec2(12.9898, 78.233))) * 43758.5453);
    float t = fract(uCoverRain.y * (0.8 + 0.4 * h) + h * 9.0);
    float d = length(f - (vec2(fract(h * 7.0), fract(h * 13.0)) - 0.5) * 0.5), w = fwidth(d) + 0.012;
    cRip += (1.0 - smoothstep(0.0, w, abs(d - t * 0.4))) * (1.0 - t) * step(h, 0.35 + 0.6 * uCoverRain.x);
    rp += vec2(0.37, 0.61);
  }
  cRip *= cPud * min(1.0, uCoverRain.x * 2.0);
}` : ''}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uCoverColor * cCoverM * uCoverGlow;');
    if (u.wet) sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uCoverWet;\nuniform vec3 uCoverSky;\nuniform vec2 uCoverRain;\nvoid main() {')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.05, cPud);')
      .replace('#include <opaque_fragment>', `float cF = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(normal))), 3.0);
outgoingLight = mix(outgoingLight, uCoverSky * 0.8, cPud * (0.08 + 0.75 * cF));
outgoingLight = mix(outgoingLight, uCoverSky, min(1.0, cRip) * 0.6);
#include <opaque_fragment>`);
    if (!leaf) return;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', LEAF_FNS + 'void main() {')
      .replace('//LEAF', `// the noise's grid turned off the axes: on a clipped hedge's flat side, lined up, it showed as square pixels
const mat3 lRot = mat3(0.788, -0.317, 0.528, 0.476, 0.858, -0.193, -0.392, 0.404, 0.827);
vec3 lP = lRot * vCoverPos * 13.0, lP2 = lRot * lP * 2.3 + 5.0;
float lFar = smoothstep(0.35, 1.1, length(fwidth(lP))), lFar2 = smoothstep(0.35, 1.1, length(fwidth(lP2)));   // too small to see from here: no glitter
float lFine = mix(lNoise(lP), 0.5, lFar) * 0.7 + mix(lNoise(lP2), 0.5, lFar2) * 0.3, lClump = lNoise(lRot * vCoverPos * 3.7);
// ragged edges, on round shapes only (a clipped hedge's flat side seen at a slant would turn to lace)
float lRim = abs(dot(normalize(vViewPosition), normalize(vNormal)));
if (length(fwidth(vNormal)) > 1e-4 && lRim < 0.5 * (lFine - 0.35) + 0.2 * (lClump - 0.5)) discard;
if (uLeafAutumn.x + uLeafAutumn.y > 0.001) {                           // each tree turns in its own shade
  float lT = lNoise(vec3(vCoverPos.x * 0.3, 3.0, vCoverPos.z * 0.3)), lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.72, 0.42, 0.07), vec3(0.6, 0.16, 0.05), smoothstep(0.25, 0.75, lT + 0.3 * (lClump - 0.5))), uLeafAutumn.x * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.8, 0.5) * lum * 0.8, uLeafAutumn.y * 0.7);
}
diffuseColor.rgb *= 0.62 + 0.5 * lFine + 0.36 * lClump;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec3 lBump = (vec3(lNoise(lP + 7.0), lNoise(lP + 19.0), lNoise(lP + 31.0)) - 0.5) * (1.0 - lFar)
           + (vec3(lNoise(lP2 + 7.0), lNoise(lP2 + 19.0), lNoise(lP2 + 31.0)) - 0.5) * 0.6 * (1.0 - lFar2);
normal = normalize(normal + (viewMatrix * vec4(lBump, 0.0)).xyz * 1.1);`);
  };
  m.customProgramCacheKey = () => (leaf ? 'leaf' : u.wet ? 'puddle' : 'cover') + (u.litter ? 'litter' : '') + (u.bare ? 'bare' : '') + (u.yard ? 'yard' : '') + (chained ? prevKey.call(m) : '');
  m.needsUpdate = true;
}

// The land round the plot melts into the sky: opaque at the plot's edge, gone FAR metres out.
// rect: the plot in three.js x/z [x0, z0, x1, z1]; far, from: gone and still whole so many metres out (#894)
export const FAR = 26;
export function patchFar(m, rect, far = FAR, from = 0) {
  m.transparent = true;
  m.depthWrite = false;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFarRect = { value: rect };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec2 vFarPos;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFarPos = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec2 vFarPos;\nuniform vec4 uFarRect;\nvoid main() {')
      .replace('#include <map_fragment>', `#include <map_fragment>
float farT = clamp((${far.toFixed(1)} - length(max(max(uFarRect.xy - vFarPos, vFarPos - uFarRect.zw), 0.0))) / ${(far - from).toFixed(1)}, 0.0, 1.0);
diffuseColor.a *= farT * farT * (3.0 - 2.0 * farT);`);
  };
  m.customProgramCacheKey = () => `far${far}-${from}`;
  m.userData.farPatched = true;
}

// Glass reflects the sky: a Fresnel term mixes the sky's colour in, more at a slant (where real glass
// is a mirror) and less head-on (where you see through it), and makes the pane more opaque at a slant.
// Without it the pale blue glass at 30 % let the lawn through tinted cyan, and windows read green.
// Chains onto the smart walls' patch (window panes are wall meshes).
// After dark, from outside, a pane glows in the colour of the lamps that are lit behind it (_windowGlow):
// GLOW.n lamps at most, uGlowP: their place in x/y/z and their floor's level, uGlowC: colour times brightness.
// shell: a pane with no room drawn behind it (the floors the outside view shows as shells) glows fully.
export const GLOW = { n: 24, reach: 4.2 };
export const glowUniforms = () => ({ uGlowK: { value: 0 }, uGlowN: { value: 0 },
  uGlowP: { value: Array.from({ length: GLOW.n }, () => new THREE.Vector4()) },
  uGlowC: { value: Array.from({ length: GLOW.n }, () => new THREE.Vector3()) } });
export function addGlow(sh, u, shell) {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vGlowPos;\nvoid main() {')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader
    .replace('void main() {', `varying vec3 vGlowPos;
uniform float uGlowK;
uniform float uGlowN;
uniform vec4 uGlowP[${GLOW.n}];
uniform vec3 uGlowC[${GLOW.n}];
void main() {`)
    .replace('#include <opaque_fragment>', `if (uGlowK > 0.01) {
  vec3 gl = vec3(0.0);
  for (int i = 0; i < ${GLOW.n}; i++) {
    if (float(i) >= uGlowN) break;
    vec4 g = uGlowP[i];
    if (vGlowPos.y < g.w || vGlowPos.y > g.w + 2.6) continue;
    float near = 1.0 - smoothstep(0.4, ${GLOW.reach.toFixed(1)}, distance(vGlowPos, g.xyz));
    gl += uGlowC[i] * near * near;
  }
  float gm = max(gl.r, max(gl.g, gl.b)), gk = uGlowK * (1.0 - exp(-2.5 * gm)) * ${shell ? '0.9' : '0.45'};
  outgoingLight = mix(outgoingLight, gl / max(gm, 0.001) * ${shell ? '0.75' : '0.9'}, gk);
  diffuseColor.a = mix(diffuseColor.a, 1.0, gk * ${shell ? '0.9' : '0.5'});
}
#include <opaque_fragment>`);
}

export function patchGlass(m, sky, glow) {
  const chained = !!m.userData.cutPatched, prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    if (chained) prev.call(m, sh, r);
    sh.uniforms.uGlassSky = sky;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 uGlassSky;\nvoid main() {')
      .replace('#include <opaque_fragment>', `float gF = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(normal))), 2.0);
outgoingLight = mix(outgoingLight, uGlassSky, 0.45 + 0.45 * gF);
diffuseColor.a = mix(diffuseColor.a, 0.92, gF);
#include <opaque_fragment>`);
    addGlow(sh, glow, false);
  };
  m.customProgramCacheKey = () => 'glass' + (chained ? prevKey.call(m) : '');
  m.userData.glassPatched = true;
  m.needsUpdate = true;
}
