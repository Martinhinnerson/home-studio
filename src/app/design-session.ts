// Building designs shown in the editor (#688, docs/design/building-designs.md). The session holds two houses: `house`,
// the real one, which is what gets saved, and `doc`, the house with the shown designs on it, which the editor draws and
// edits. A change to `doc` is kept in the design of the building it is in; a change anywhere else is refused. The real
// house is never written here. Pure: no DOM, nothing read or written.
import type { Alternative } from '../core/alternatives.ts';
import { composeDesigns, designOf, designText, outsideShown } from '../core/designs.ts';
import { HouseDocument } from '../core/document.ts';
import { buildingPrint } from './designs-logic.ts';
import type { Change } from './changes.ts';
import type { History } from './history.ts';
import { t } from './i18n.ts';
import { altHouseText } from './renovation-logic.ts';
import { SHOWN_MARK } from './shown-mark.ts';

/** A design and its file: `file` its name without .yaml, `raw` what the file held when last read or written. */
export interface ShownDesign { file: string; raw: string; alt: Alternative }

export const lockedWords = (buildings: string[]): string =>
  t('Only {names} can be changed while a design is shown. Go back to the present to change the rest of the house.', { names: buildings.join(', ') });

/** An edit that no shown design can keep. */
export class DesignLocked extends Error {
  constructor(buildings: string[], readonly outside: string[], words = lockedWords(buildings)) { super(words); }
}

export class DesignSession {
  /** The house with the shown designs on it, marked so that nothing saves it (shown-mark.ts). */
  doc: HouseDocument;
  /** by building */
  readonly shown = new Map<string, ShownDesign>();
  /** designs asked for that cannot be shown on the house as it is */
  readonly left: ShownDesign[] = [];
  /** the house's own undo history, set aside while designs are shown (editor.ts) */
  houseHistory!: History<Change>;

  /** `changed` is told of a design an edit changed; its file is written by the caller. `readOnly`: why the designs
   *  cannot be changed here (nowhere to write them). */
  constructor(readonly house: HouseDocument, designs: ShownDesign[], private readonly changed: (d: ShownDesign) => void, private readonly readOnly = '') {
    const r = this.compose(designs);
    for (const d of designs) {
      const a = r.applied.find((x) => x.name === d.alt.name);
      if (a) this.shown.set(a.building, d); else this.left.push(d);
    }
    this.doc = HouseDocument.parse(SHOWN_MARK + r.text);
  }

  private compose(designs: ShownDesign[]) {
    const inputs: { alt: Alternative; text: string }[] = [], broken: ShownDesign[] = [];
    for (const d of designs) try { inputs.push({ alt: d.alt, text: altHouseText(d.alt) }); } catch { broken.push(d); }
    return { ...composeDesigns(this.house.toString(), inputs), broken };
  }

  get buildings(): string[] { return [...this.shown.keys()]; }

  /** `next` is the shown house after a change to `before`. Returns the shown house to go on with, with the changed
   *  designs updated; throws, changing nothing, when the change cannot be kept. `edit` false: a step of undo or redo,
   *  whose ids were already given. */
  accept(before: string, next: HouseDocument, edit = true): HouseDocument {
    let text = next.toString();
    if (text === before) return next;
    if (this.readOnly) throw new DesignLocked([], [], this.readOnly);
    const buildings = this.buildings;
    if (edit) for (const b of buildings) text = designText(before, text, b);       // what was added gets ids of its own
    const outside = outsideShown(before, text, buildings);
    if (outside.length) throw new DesignLocked(buildings, outside);

    const real = this.house.toString(), updated = new Map<string, ShownDesign>();
    for (const [b, d] of this.shown) {
      if (buildingPrint(before, b) === buildingPrint(text, b)) continue;
      const { design } = designOf(d.alt, real, text, before, { own: altHouseText(d.alt), others: buildings.filter((x) => x !== b) });
      updated.set(b, { ...d, alt: design });
    }
    const r = this.compose(buildings.map((b) => (updated.get(b) ?? this.shown.get(b))!));
    // what is drawn is exactly what the designs hold: else the change is not taken
    if (r.applied.length !== buildings.length || buildings.some((b) => buildingPrint(r.text, b) !== buildingPrint(text, b))) throw new DesignLocked(buildings, []);
    const doc = HouseDocument.parse(SHOWN_MARK + r.text);
    for (const [b, d] of updated) { this.shown.set(b, d); this.changed(d); }
    this.doc = doc;
    return doc;
  }
}

