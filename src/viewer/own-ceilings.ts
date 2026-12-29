// The rooms' ceilings with a material of their own (#892), on foot: at the height of the plain white ceiling core.ts
// hangs, and with its daylight. Facing down they get none from the sky; the glow is in their own colour and pattern.
import * as THREE from 'three';

/** Every finished ceiling in the model: its node and the floor it is on. */
export interface OwnCeiling { node: THREE.Object3D; floor: string }
type Lit = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

/** Find them; they cast no shadow, as the plain one does not (the light under them would be the roof's shade). */
export function ownCeilings(floors: Record<string, { node: THREE.Object3D }>): OwnCeiling[] {
  const out: OwnCeiling[] = [];
  for (const [floor, f] of Object.entries(floors)) f.node.traverse((node) => {
    if (!node.userData.finish || node.userData.role !== 'ceiling') return;
    node.traverse((m) => { if ((m as THREE.Mesh).isMesh) m.castShadow = false; });
    out.push({ node, floor });
  });
  return out;
}

/** Hang a floor's flat ones 1 cm under its plain ceiling at height `y`: clear of it, and nothing shows between. */
export function hangCeilings(list: readonly OwnCeiling[], floor: string, y: number): void {
  for (const c of list) if (c.floor === floor && !c.node.userData.upper) c.node.position.y += y - 0.01 - new THREE.Box3().setFromObject(c.node).max.y;
}

/** Daylight off the floor, `glow` as the plain ceiling has it, times the ceiling's own colour and pattern. */
export function lightCeilings(list: readonly OwnCeiling[], glow: number): void {
  for (const c of list) c.node.traverse((o) => {
    const m = (o as THREE.Mesh).material as Lit | undefined;
    if (!m || Array.isArray(m) || !m.emissive) return;
    m.emissive.copy(m.color);
    if (m.emissiveMap !== m.map) { m.emissiveMap = m.map; m.needsUpdate = true; }
    m.emissiveIntensity = glow;
  });
}
