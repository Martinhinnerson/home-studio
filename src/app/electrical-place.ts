// What the Devices tool places electrical points with (#435): the chosen kind and height, and the wall face they take.
import { fieldUnit } from '../core/display-units.ts';
import { DEFAULT_HEIGHT } from '../core/electrical.ts';
import type { ElectricalType } from '../core/spec.ts';
import { lengthText, numberField } from './controls.ts';
import type { Editor } from './editor.ts';
import { blocked, documentHouse, faceAt, type Face } from './electrical-view.ts';
import type { P } from './snap.ts';
import { t } from './i18n.ts';

export const noWall = () => t('Point at a wall: sockets and switches sit on one.');

export class PointPlacer {
  type: ElectricalType = 'outlet';
  /** The height typed in the option bar; null: the kind's usual one. */
  typed: number | null = null;
  constructor(private ed: Editor) {}

  get height(): number { return this.typed ?? DEFAULT_HEIGHT[this.type]; }

  /** The wall face within `reach` of `p`; `why` says when a point of this height cannot go there. */
  face(p: P, reach: number, free: boolean, height: number): (Face & { why: string }) | null {
    const face = faceAt(this.ed, p, reach, free ? 0 : this.ed.gridStep);
    return face && { ...face, why: blocked(this.ed, face, height) };
  }

  /** The src of the point with this id, after a change. */
  srcOf(id: string): string | undefined {
    return documentHouse(this.ed)?.floors.flatMap((f) => f.electrical ?? []).find((p) => p.id === id)?.src;
  }

  /** "Height above floor" in the option bar. */
  heightField(el: HTMLElement): { sync(shown: boolean, reset?: boolean): void } {
    const label = document.createElement('label');
    const field = numberField({
      id: 'point-new-height', label: t('Height above floor'), unit: 'm', value: this.typed, min: 0, max: 10,
      commit: (v) => { this.typed = v; },
    });
    field.input.size = 5;
    label.append(t('Height above floor') + ' ', field.input, ` ${fieldUnit()}`, field.nodes[field.nodes.length - 1]!);
    el.append(label);
    return {
      sync: (shown, reset) => {
        label.hidden = !shown;
        if (reset) { this.typed = null; field.set(''); }
        field.input.placeholder = String(lengthText(DEFAULT_HEIGHT[this.type].toFixed(2), 'm'));   // in the units shown (#729)
      },
    };
  }
}
