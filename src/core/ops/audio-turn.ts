// Turning a speaker or a listening position (#325): their direction is `facing`, degrees from east, so a turn has to
// move it too. A listening position has no body, so only its facing turns; a speaker's model turns with `rot` as
// usual, and a facing of its own turns along.
import { floorAudio } from '../audio.ts';
import type { HouseDocument } from '../document.ts';

const turned = (facing: number, deg: number) => Math.round((((facing + deg) % 360) + 360) % 360 * 1000) / 1000;

/** True when the turn is done (a listening position); false leaves the item's `rot` to the caller. */
export function turnSeat(doc: HouseDocument, uid: string, deg: number): boolean {
  const hit = doc.findItem(uid);
  if (!hit) return false;
  const kind = hit.item.kind, facing = typeof hit.item.facing === 'number' ? hit.item.facing as number : null;
  if (kind === 'speaker') { if (facing !== null) doc.set([...hit.path, 'facing'], turned(facing, deg)); return false; }
  if (kind !== 'listening') return false;
  // with none written it faces its speakers (assumed): turn from there
  const assumed = facing ?? floorAudio(doc.house().floors[Number(hit.path[1])]!)
    .listening.find(l => l.id === uid)?.facing ?? 90;
  doc.set([...hit.path, 'facing'], turned(assumed, deg));
  return true;
}
