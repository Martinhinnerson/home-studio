// Which surfaces snow, frost, wet and autumn settle on, and how they are painted: shared by the card's renderer
// (core.ts) and the editor's Realistic view (app/realistic-outside.ts, #415). The shader is surface-shaders.ts.

import * as THREE from 'three';
import { AUTUMN, WINTER } from './surface-shaders.ts';

export type CoverKind = 'grass' | 'leaf' | 'roof' | 'paved' | 'car' | 'out';

/** What a material of this name is, for the cover. */
export const COVER_KINDS: Readonly<Record<string, CoverKind>> = {
  'Ground': 'grass', 'Grass': 'grass', 'Leaves': 'leaf', 'Leaves light': 'leaf', 'Hedge': 'leaf', 'Conifer': 'leaf', 'Pine needles': 'leaf', 'Roof tiles': 'roof', 'Roof metal': 'roof',
  'Lawn': 'grass', 'Standing seam': 'roof', 'Slabs': 'paved', 'Stone': 'paved',
  'Decking': 'paved', 'Decking grey': 'paved', 'Gravel': 'paved', 'Pavers': 'paved', 'Pavers herringbone': 'paved', 'Concrete': 'paved', 'Asphalt': 'paved', 'Concrete steps': 'paved', 'Steps': 'paved',
  // older Swedish names
  'Gräs': 'grass', 'Mark': 'grass', 'Löv': 'leaf', 'Löv ljus': 'leaf', 'Häck': 'leaf', 'Takpannor': 'roof', 'Plåt svart': 'roof',
  'Trall': 'paved', 'Trall grå': 'paved', 'Grus': 'paved', 'Marksten': 'paved', 'Marksten fiskben': 'paved', 'Betong': 'paved', 'Asfalt': 'paved', 'Betongtrappa': 'paved', 'Trappsteg': 'paved' };

/** Leaves that fall (hedges and conifers stay). */
export const sheds = (name: string): boolean => /^(Leaves|Löv)/.test(name);

/** Not covered, whatever stands where: glass, water, lamps, and bark (it has a shader of its own). */
const SKIP = /(glass|glas|ruta|water|vatten|lamp|light|glöd|glow|strålk|bulb|trunk|stam|bark)/i;

/** Whether a material of no kind takes snow when what wears it stands outdoors (furniture, a pergola, fence tops). */
export function coversOutdoors(m: THREE.Material, objectName: string): boolean {
  const s = m as THREE.MeshStandardMaterial;
  if (!s.isMeshStandardMaterial || s.transparent || s.userData?.cover || COVER_KINDS[s.name] || SKIP.test(s.name || '') || SKIP.test(objectName || '')) return false;
  return !(s.emissive && s.emissive.r + s.emissive.g + s.emissive.b > 0.05);
}

/** The uniforms surface-shaders.ts patchCover() wants for a material. `season`: autumn, winter and leaves gone;
 *  `sky` (with `rain`): puddles on paving, not on decks and steps. */
export function coverUniforms(m: THREE.Material, kind: CoverKind, o: {
  sky?: { value: THREE.Color } | null; rain: () => { value: THREE.Vector2 }; season: { value: THREE.Vector3 };
  sway?: { value: THREE.Vector4 }; leaves: boolean; detail: boolean;
}) {
  const u: Record<string, any> = { amt: { value: 0 }, color: { value: new THREE.Color(1, 1, 1) }, grain: { value: 0 } };
  if (kind === 'paved' && !/(Deck|Trall|Step|trapp)/i.test(m.name) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial && o.sky)
    Object.assign(u, { wet: { value: 0 }, sky: o.sky, rain: o.rain() });
  const leaf = kind === 'leaf' && o.detail && o.leaves;
  if (leaf) u.season = sheds(m.name) ? o.season : { value: new THREE.Vector3() };
  if (leaf && o.sway) u.sway = o.sway;
  if (kind === 'grass' && o.leaves) u.litter = o.season;          // fallen leaves in autumn
  if (sheds(m.name)) u.bare = o.season;                           // a simulated winter thins them (#326)
  return { u, leaf };
}

/** Snow and rime as they look by this much daylight (0-1): after dark moonlit, not glaring. */
export function coverColours(day: number): { snow: THREE.Color; rime: THREE.Color } {
  const snow = new THREE.Color(0.94, 0.96, 0.98), rime = new THREE.Color(0.86, 0.9, 0.92), dusk = 1 - day;
  for (const c of [snow, rime]) c.multiplyScalar(1 - 0.55 * dusk).lerp(new THREE.Color(0.3, 0.36, 0.5), 0.25 * dusk);
  return { snow, rime };
}

// how much of the snow and of the frost each kind holds
const AMOUNT: Record<CoverKind, readonly [number, number]> = { grass: [1, 0.85], leaf: [0.7, 0.5], roof: [0.95, 0.5], paved: [0.85, 0.55], car: [0.8, 0.7], out: [0.8, 0.55] };

export interface Covered {
  m: any; u: Record<string, any>; kind: CoverKind; base: THREE.Color; rough: number | null;
  /** Plain leaves (low quality), which turn in one shade per material. */
  sheds?: boolean;
}
export interface Cover { snow: number; frost: number; wet: number }

/** Paint one covered material: snow or frost on top, wet paving and roofs darker and shinier. */
export function paintCover(s: Covered, { snow, frost, wet }: Cover, colours: ReturnType<typeof coverColours>, season?: THREE.Vector3): void {
  const [ks, kf] = AMOUNT[s.kind], sn = snow * ks, fr = frost * kf;
  const snowy = sn >= fr * 0.8;
  s.u.amt.value = Math.max(sn, fr);
  s.u.color.value.copy(snowy ? colours.snow : colours.rime);
  s.u.grain.value = snowy ? 0 : 1;
  const wetHere = s.kind === 'paved' || s.kind === 'roof' ? wet * (1 - s.u.amt.value) : 0;
  s.m.color.copy(s.base).multiplyScalar(1 - 0.35 * wetHere);
  if (s.u.wet) s.u.wet.value = wetHere;
  if (s.sheds && season) {
    const { x: autumn, y: winter } = season, b = s.base, lum = 0.3 * b.r + 0.6 * b.g + 0.1 * b.b;
    s.m.color.lerp(/(light|ljus)$/.test(s.m.name) ? AUTUMN[0] : AUTUMN[1], autumn * 0.8).lerp(WINTER.setRGB(lum * 0.8, lum * 0.64, lum * 0.4), winter * 0.7);
  }
  if (s.rough != null && 'roughness' in s.m) s.m.roughness = s.rough + (0.25 - s.rough) * wetHere;
}

export const isWater = (m: { name?: string } | null | undefined): boolean => !!m && /^((pond|damm|pool) )?(water|vatten)$/i.test(m.name || '');
export interface Water { m: any; base: THREE.Color; rough: number | null; metal: number | null }
export const waterOf = (m: any): Water => ({ m, base: m.color.clone(), rough: m.roughness ?? null, metal: m.metalness ?? null });

const step = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Ponds freeze: below freezing, or under snow, the water turns to pale, matt ice, and snow settles on it. */
export function freezeWater(waters: Water[], celsius: number, snow: number, snowColour: THREE.Color, day: number): void {
  const ice = Math.max(step(1.5, -2.5, celsius), Math.min(1, snow * 1.5)), onIce = ice * Math.min(1, snow * 1.2);
  const ICE = new THREE.Color(0.52, 0.64, 0.72).multiplyScalar(1 - 0.5 * (1 - day));
  for (const w of waters) {
    w.m.color.copy(w.base).lerp(ICE, ice * 0.85).lerp(snowColour, onIce * 0.9);
    if (w.rough != null) w.m.roughness = w.rough + (0.3 - w.rough) * ice + 0.55 * onIce;   // ice still shines; snow on it does not
    if (w.metal != null) w.m.metalness = w.metal * (1 - ice);
  }
}
