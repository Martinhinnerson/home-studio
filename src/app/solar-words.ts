// Solar panels in words, for their study and for Live (#962): a group's name, and what shades it.
import type { Shader } from '../core/solar-yield.ts';
import { msg, t } from './i18n.ts';

const SHADERS: Record<Shader, string> = { house: msg('the house'), dormer: msg('a dormer'), chimney: msg('a chimney'), neighbour: msg('a neighbouring house'), tree: msg('a tree'), ground: msg('the ground') };
export const shadersText = (by: readonly Shader[]): string => by.map((k) => t(SHADERS[k])).join(', ');

/** "Roof, S", and which of them where a roof has more than one that way. */
export function groupNames(groups: readonly { id: string; roof: string; facing: string }[]): Map<string, string> {
  const base = groups.map((g) => `${g.roof}, ${t(g.facing)}`);
  return new Map(groups.map((g, i) => [g.id, base.filter((b) => b === base[i]).length > 1 ? `${base[i]} (${base.slice(0, i + 1).filter((b) => b === base[i]).length})` : base[i]!]));
}
