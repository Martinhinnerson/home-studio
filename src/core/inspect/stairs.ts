// Disconnected stairs (H10, #269): a stair's top that meets no floor level (or meets one with no opening over it,
// `well: false`), and a stair that starts above its floor (`z`) with no stair arriving there to carry on from. And wedge
// steps (#875, #876) that are hard to walk on: the depth on the walking line, the narrow end, the free height.
import { lenText, showLength } from '../display-units.ts';
import type { Floor, House } from '../spec.ts';
import { ruleLimit } from '../rules.ts';
import { floorReached } from '../../geom/stairwell.ts';
import { levels, shapeOf } from '../../geom/site-features.ts';
import { HEADROOM, stairChecks, stairLayout, stairProblems } from '../../geom/stair-layout.ts';
import { NARROW_END } from '../../geom/stair-wedges.ts';
import { finding } from './items.ts';
import type { Box3, InspectSeverity } from './types.ts';
import type { Finding } from './types.ts';

/** A top or bottom this close to a level meets it. */
const MEET = 0.03;

const touches = (a: number[], b: number[], g = 0.05) => a[0] <= b[2] + g && b[0] <= a[2] + g && a[1] <= b[3] + g && b[1] <= a[3] + g;

export function stairFindings(house: House): Finding[] {
  const meet = ruleLimit(house, 'stairs');
  const out: Finding[] = [];
  const groups = new Map<string, Floor[]>();
  for (const f of house.floors) { const k = f.building ?? ''; groups.set(k, [...(groups.get(k) ?? []), f]); }
  for (const floors of groups.values()) {
    floors.forEach((f, fi) => {
      const tops = f.stairs.map(st => { const L = stairLayout(st, f.height); return { st, base: L.base, top: L.base + L.rise }; });
      for (const { st, base, top } of tops) {
        const r = st.rect.map(Number);
        const box: Box3 = [r[0], r[1], f.z + base, r[2], r[3], f.z + top];
        const at = { ref: st.src, floor: f.id, ids: [st.src], box, interior: true };
        // top
        const bi = floorReached(floors, fi, st);
        // a deck, terrace or landing standing at the stair's top height is a floor too (#539)
        const platform = bi < 0 && (house.site.features ?? []).some(x => {
          if (x.type !== 'deck' && x.type !== 'terrace') return false;
          if (Math.abs(levels(x, house).top - (f.z + top)) > 0.1) return false;
          const q = shapeOf(x);
          return q.length >= 3 && touches([Math.min(...q.map(a => a[0])), Math.min(...q.map(a => a[1])), Math.max(...q.map(a => a[0])), Math.max(...q.map(a => a[1]))], r, 0.3);
        });
        if (bi < 0 && !platform) {
          const above = floors.filter(x => x.z > f.z).sort((a, b) => a.z - b.z)[0];
          const miss = above ? Math.abs(above.z - (f.z + top)) : top;
          out.push(finding('stairs', 'high', miss, { ...at, what: 'top',
            reason: above ? `stair top at ${lenText((f.z + top), 2)} reaches no floor (${above.id} is at ${lenText(above.z, 2)})` : `stair climbs ${lenText(top, 2)} to no floor (${f.id} is the top floor)` }));
        } else if (bi >= 0) {
          const B = floors[bi], d = f.z + top - B.z;
          if (Math.abs(d) > meet) {
            const severity: InspectSeverity = Math.abs(d) >= 0.1 ? 'high' : 'medium';
            out.push(finding('stairs', severity, Math.abs(d), { ...at, what: 'top',
              reason: `stair top is ${showLength(Math.abs(d), (v) => `${Math.round(v * 100)} cm`)} ${d < 0 ? 'below' : 'above'} floor ${B.id}` }));
          }
          if (st.well === false) out.push(finding('stairs', 'high', Math.min(r[2] - r[0], r[3] - r[1]), { ...at, what: 'well',
            reason: `stair climbs to ${B.id} but leaves no opening in it (well: false)` }));
        }
        if (st.winders || st.shape === 'spiral') {
          const said = stairChecks(st, f.height);
          stairProblems(st, f.height).forEach((p, i) => {
            const [what, off] = p.kind === 'wedge-steep' ? ['turn-depth', 0.22 - p.going] : p.kind === 'wedge-uneven' ? ['turn-uneven', Math.abs(p.going - p.flight)]
              : p.kind === 'narrow' ? ['turn-narrow', NARROW_END - p.width] : p.kind === 'headroom' ? ['turn-headroom', HEADROOM - p.clear] : [];
            if (what) out.push(finding('stairs', what === 'turn-headroom' ? 'high' : 'medium', off!, { ...at, what, reason: said[i]! }));
          });
        }
        // bottom
        if (base > meet) {
          const carried = tops.some(o => o.st !== st && Math.abs(o.top - base) <= MEET && touches(o.st.rect.map(Number), r));
          const onBlock = (f.blocks ?? []).some(k => Math.abs((k.height ?? f.height) - base) <= MEET && touches(k.rect ?? [Math.min(...k.points.map(p => p[0])), Math.min(...k.points.map(p => p[1])), Math.max(...k.points.map(p => p[0])), Math.max(...k.points.map(p => p[1]))], r));
          if (!carried && !onBlock) out.push(finding('stairs', base >= 0.1 ? 'high' : 'medium', base, { ...at, what: 'bottom', box: [r[0], r[1], f.z, r[2], r[3], f.z + top],
            reason: `stair starts ${showLength(base, (v) => `${Math.round(v * 100)} cm`)} above floor ${f.id} with nothing under its first step` }));
        }
      }
    });
  }
  return out;
}
