// The rows of a flat roof's edge in Properties (#881): an overhang past the walls, or a parapet (the walls carried up
// round the roof) and its height. The capping's material is under Look (panel-roof.ts). One command and undo step each.
import { PARAPET } from '../core/normalize.ts';
import type { Roof } from '../core/spec.ts';
import { FLAT } from '../geom/parapet.ts';
import { t } from './i18n.ts';

type Choose = (label: string, values: [string, string][], value: string, onSet: (v: string) => void) => HTMLElement;
type Num = (label: string, value: number | null | undefined, unit: string, onSet: (v: number | null) => void) => HTMLElement;

/** The top of the capping above the floor, for a roof whose eaves are at `eave`. */
export const parapetTop = (roof: Roof, eave: number): number => eave + FLAT + (roof.parapet?.height ?? 0);

export function edgeRows(roof: Roof, choose: Choose, num: Num, set: (f: Record<string, unknown>) => boolean): (HTMLElement | false)[] {
  if (roof.type !== 'flat') return [];
  const edge = choose(t('Edge'), [['overhang', t('overhang')], ['parapet', t('parapet')]], roof.parapet ? 'parapet' : 'overhang',
    (v) => set({ parapet: v === 'parapet' ? { height: PARAPET.height } : null }));
  edge.dataset.roof = 'edge';
  return [edge, !!roof.parapet && num(t('Parapet height'), roof.parapet.height, 'm', (v) => set({ parapet: { height: v } }))];
}
