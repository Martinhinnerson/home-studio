// Which selections "Replace with…" (#724) works on. Pure: test/replace-logic.test.ts.
import { resolveComponents } from '../core/components.ts';

/** What the pieces at these paths all are (`sofa`, or `box lib:sofa-grey`), or null: not furniture or a garden thing, of
 *  different kinds, or a piece with no single place. */
export function replaceKind(raw: any, paths: readonly (readonly (string | number)[])[]): string | null {
  let kind: string | null = null;
  const defs = resolveComponents(raw?.components).defs as Record<string, { type?: unknown } | undefined>;
  for (const p of paths) {
    const list = p[0] === 'site' ? (p[1] === 'outdoor' && p.length === 3 ? raw?.site?.outdoor : null) : p[0] === 'floors' && p[2] === 'furniture' && p.length === 4 ? raw?.floors?.[p[1]!]?.furniture : null;
    const item = list?.[p[p.length - 1]!];
    if (!item || typeof item !== 'object' || item.type === 'import' || (!Array.isArray(item.at) && !Array.isArray(item.rect))) return null;
    const type = String(item.type ?? defs[item.component]?.type ?? 'box'), k = type === 'box' && item.model ? `box ${item.model}` : type;
    if (kind !== null && kind !== k) return null;
    kind = k;
  }
  return kind;
}
