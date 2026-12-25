// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Small sums the viewer's modules share.
import * as THREE from 'three';

export const b2t = (p) => new THREE.Vector3(p[0], p[2], -p[1]);   // Blender (z up) -> three.js (y up)
export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
