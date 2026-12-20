// A reference describes a target in a source snapshot. The caller supplies the
// revision of those exact bytes. Array positions and derived uids can be reused.
import type { HouseDocument, Path } from './document.ts';
import { HouseError, LISTS, uidKey, uids } from './normalize.ts';

export type EditorRef =
  | { kind: 'item'; id: string; revision?: string }
  | { kind: 'room'; floor: string; key: string }
  | { kind: 'wall'; floor: string; index: number; revision: string }
  | { kind: 'opening'; floor: string; wall: number; index: number; revision: string };

export interface EditorTarget { ref: EditorRef; path: Path }

export function editorTargets(doc: Pick<HouseDocument, 'raw'>, revision: string): EditorTarget[] {
  if (!revision) throw new HouseError('missing source revision');
  const raw = doc.raw();
  const ids = uids(raw);
  const out: EditorTarget[] = [];
  function items(owner: any, section: string, list: string, prefix: Path) {
    for (const [i, item] of (owner?.[list] ?? []).entries()) {
      const id = ids.get(uidKey(section, list, i));
      if (!id) throw new HouseError(`missing id for ${section}.${list}[${i}]`);
      const explicit = item.id != null && item.id !== '';
      const ref: EditorRef = explicit ? { kind: 'item', id } : { kind: 'item', id, revision };
      out.push({ ref, path: [...prefix, list, i] });
    }
  }
  for (const [i, f] of (raw.floors ?? []).entries()) {
    const floor = String(f.id);
    const prefix = ['floors', i];
    for (const list of LISTS) items(f, floor, list, prefix);
    for (const [j, room] of (f.rooms ?? []).entries()) {
      out.push({ ref: { kind: 'room', floor, key: String(room.key) }, path: [...prefix, 'rooms', j] });
    }
    for (const [wall, w] of (f.walls ?? []).entries()) {
      const path = [...prefix, 'walls', wall];
      out.push({ ref: { kind: 'wall', floor, index: wall, revision }, path });
      for (const index of (w.openings ?? []).keys()) {
        out.push({ ref: { kind: 'opening', floor, wall, index, revision }, path: [...path, 'openings', index] });
      }
    }
  }
  items(raw.site, 'site', 'outdoor', ['site']);
  return out;
}

export function resolveRef(doc: Pick<HouseDocument, 'raw'>, ref: EditorRef, revision: string): Path {
  if ('revision' in ref && ref.revision !== revision) throw new HouseError('stale reference');
  const matches = editorTargets(doc, revision).filter(({ ref: candidate }) => {
    switch (ref.kind) {
      case 'item': return candidate.kind === 'item' && candidate.id === ref.id;
      case 'room': return candidate.kind === 'room' && candidate.floor === ref.floor && candidate.key === ref.key;
      case 'wall': return candidate.kind === 'wall' && candidate.floor === ref.floor && candidate.index === ref.index;
      case 'opening': return candidate.kind === 'opening' && candidate.floor === ref.floor &&
        candidate.wall === ref.wall && candidate.index === ref.index;
    }
  });
  if (!matches.length) throw new HouseError('missing reference target');
  if (matches.length > 1) throw new HouseError('ambiguous reference target');
  const target = matches[0];
  if ('revision' in target.ref && !('revision' in ref)) throw new HouseError('reference requires a source revision');
  return target.path;
}
