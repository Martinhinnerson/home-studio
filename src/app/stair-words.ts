// A stair's step sizes and warnings in the editor's words: the Stair tool and the Stairs section (#733).
import { displayUnits, showLength } from '../core/display-units.ts';
import type { StairProblem } from '../geom/stair-layout.ts';
import { t } from './i18n.ts';

/** A riser or a tread: centimetres with one decimal in metres, else in the units shown. */
export const stepSize = (m: number): string => (displayUnits() === 'm' ? `${Math.round(m * 1000) / 10} cm` : showLength(m));

/** A warning in the editor's words. */
export function problemText(p: StairProblem): string {
  switch (p.kind) {
    case 'riser-steep': return t('Steep: each step rises {size} (over {limit}). Give it more steps.', { size: stepSize(p.riser), limit: stepSize(0.2) });
    case 'riser-shallow': return t('Shallow: each step rises only {size}. Give it fewer steps.', { size: stepSize(p.riser) });
    case 'no-tread': return p.flight === null ? t('The flight gets no tread. Give the stair more steps or make it longer.')
      : t('Flight {n} gets no tread. Give the stair more steps or make it longer.', { n: p.flight });
    case 'tread-steep': return p.flight === null ? t('Steep: the treads are {size} deep (under {limit}).', { size: stepSize(p.going), limit: stepSize(0.22) })
      : t('Steep: the treads of flight {n} are {size} deep (under {limit}).', { n: p.flight, size: stepSize(p.going), limit: stepSize(0.22) });
    case 'awkward': {
      const v = { n: p.flight ?? 1, size: stepSize(p.sum), low: stepSize(0.57), high: stepSize(0.68) };
      return p.flight === null ? t('Awkward: two risers and a tread make {size} (comfortable is {low} to {high}).', v)
        : t('Awkward: on flight {n} two risers and a tread make {size} (comfortable is {low} to {high}).', v);
    }
    case 'uneven': return t('Uneven: the flights\' treads are {sizes} deep.', { sizes: p.goings.map(stepSize).join(', ') });
    case 'wedge-steep': return t('Steep: the wedge steps are {size} deep on the walking line (under {limit}).', { size: stepSize(p.going), limit: stepSize(0.22) });
    case 'wedge-awkward': return t('Awkward: two risers and a wedge step make {size} on the walking line (comfortable is {low} to {high}).', { size: stepSize(p.sum), low: stepSize(0.57), high: stepSize(0.68) });
    case 'wedge-uneven': {
      const v = { wedge: stepSize(p.going), straight: stepSize(p.flight) };
      return p.going > p.flight ? t('Uneven: the wedge steps are {wedge} deep on the walking line, the straight ones {straight}. Try more wedge steps or a longer stair.', v)
        : t('Uneven: the wedge steps are {wedge} deep on the walking line, the straight ones {straight}. Try fewer wedge steps.', v);
    }
    case 'narrow': return t('Narrow: the wedge steps are {size} at their narrow end (at least {limit}). Make the stair longer or give it fewer wedge steps.', { size: stepSize(p.width), limit: stepSize(0.05) });
    case 'headroom': return t('Low: {size} of free height under the turn above (at least {limit}). Let it turn less.', { size: stepSize(p.clear), limit: showLength(2) });
    case 'top': {
      const v = { size: stepSize(Math.abs(p.off)), floor: p.floor };
      return p.off < 0 ? t('The top is {size} below floor {floor}.', v) : t('The top is {size} above floor {floor}.', v);
    }
  }
}
