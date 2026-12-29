// Which design rule (core/rules.ts, #827) a finding of the tour comes under, and what the house's own levels make of it.
import { ownLevel, type RuleId } from '../rules.ts';
import type { House } from '../spec.ts';
import { r3, WEIGHT, type Finding } from './types.ts';

const what = (f: Finding) => f.key.slice(f.detector.length + f.ref.length + 2);

export function ruleOf(f: Finding): RuleId {
  switch (f.detector) {
    case 'doors': return what(f) === 'wall' || what(f).startsWith('swing:') ? 'door-swing' : 'door-blocked';
    case 'walkway': return 'walkway';
    case 'stairs': return what(f).startsWith('turn-') ? 'stair-turn' : 'stairs';
    case 'windows': return 'window-covered';
    case 'floating': return 'floating';
    case 'surfaces': return 'gaps';
    case 'terrain': return 'ground';
    case 'placement': return what(f) === 'outside' || what(f) === 'plot' ? 'outside-rooms' : 'in-wall';
    case 'clipping': {
      const w = what(f);
      if (w === 'building') return 'outside-rooms';
      return w.startsWith('wall:') || f.group?.endsWith('+wall') ? 'in-wall' : 'overlap';
    }
  }
}

/** The findings without those of a rule the house turned off; one it gave a level has that level (error: high, warning: medium). */
export function byRules(house: House, findings: Finding[]): Finding[] {
  if (!house.rules) return findings;
  return findings.flatMap((f) => {
    const level = ownLevel(house, ruleOf(f));
    if (!level) return [f];
    if (level === 'off') return [];
    const severity = level === 'error' ? 'high' as const : 'medium' as const;
    return [{ ...f, severity, score: r3(WEIGHT[severity] * Math.max(f.size, 0.01)) }];
  });
}
