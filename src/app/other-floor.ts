// "Other floors" in the plan's Layers menu (#226): the walls, doors, windows and stairs of the floor above or below,
// drawn faintly over the plan, each with its own strength, and what the drawing tools snap to while it shows. View
// only: it takes no clicks, is in no export and is never written to the house.
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { floorReference, referenceCandidates, WHICH, type FloorReference, type ReferenceSnapOptions, type Which } from './other-floor-logic.ts';
import type { P, SnapCandidate } from './snap.ts';

const SVG = 'http://www.w3.org/2000/svg';
const instances = new WeakMap<Editor, OtherFloors>();
/** The editor's other floors, where the app has made them (main.ts). */
export const otherFloors = (ed: Editor): OtherFloors | undefined => instances.get(ed);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const path = (pts: readonly P[], close = false) => 'M' + pts.map((p) => `${r3(p[0])} ${r3(p[1])}`).join('L') + (close ? 'Z' : '');

interface Row { label: HTMLLabelElement; text: HTMLSpanElement; box: HTMLInputElement; fade: HTMLInputElement; group: SVGGElement }

export class OtherFloors {
  private svg = document.createElementNS(SVG, 'svg');
  private group = document.createElementNS(SVG, 'g');
  private rows = {} as Record<Which, Row>;
  private snapBox = document.createElement('input');
  private snapRow = document.createElement('label');
  private built: { house: unknown; floor: number } = { house: null, floor: -1 };
  private refs: Record<Which, FloorReference | null> = { above: null, below: null };

  constructor(private ed: Editor, private section: HTMLElement) {
    instances.set(ed, this);
    const vp = ed.vp;
    this.svg.id = 'other-floors';
    this.svg.setAttribute('aria-hidden', 'true');
    this.svg.append(this.group);
    vp.renderer.domElement.after(this.svg);
    const again = () => { this.labels(); vp.requestRender(); };
    for (const which of WHICH) {
      const label = document.createElement('label'), text = document.createElement('span'), box = document.createElement('input'), fade = document.createElement('input');
      label.className = 'r other-floor';
      box.type = 'checkbox';
      box.id = `floor-${which}`;
      fade.type = 'range'; fade.min = '0.1'; fade.max = '1'; fade.step = '0.05'; fade.value = '0.6';
      fade.id = `floor-${which}-strength`;
      box.onchange = again;
      fade.oninput = () => vp.requestRender();
      label.append(box, ' ', text);
      const line = document.createElement('div');
      line.className = 'other-floor-row';
      line.append(label, fade);
      section.append(line);
      const group = document.createElementNS(SVG, 'g');
      group.dataset.which = which;
      this.group.append(group);
      this.rows[which] = { label, text, box, fade, group };
    }
    this.snapBox.type = 'checkbox';
    this.snapBox.id = 'floor-snap';
    this.snapBox.checked = true;
    this.snapRow.className = 'r';
    this.snapRow.append(this.snapBox, ' ' + t('Snap to it when drawing'));
    section.append(this.snapRow);
    const before = vp.onRender;
    vp.onRender = () => { before?.(); this.render(); };
    this.labels();
  }

  /** On the drawn plan of a floor. */
  private get drafting(): boolean {
    const { vp, house } = this.ed;
    return vp.drafting && !vp.site && !vp.roof && !vp.filming && !this.ed.alternative && !!house?.floors[vp.floor];
  }

  private on(which: Which): boolean { return this.rows[which].box.checked && !!this.refs[which]; }

  private labels(): void {
    for (const which of WHICH) {
      const { text, box, fade } = this.rows[which], ref = this.refs[which];
      text.textContent = ref ? (which === 'above' ? t('Floor above: {name}', { name: ref.name }) : t('Floor below: {name}', { name: ref.name }))
        : which === 'above' ? t('No floor above') : t('No floor below');
      box.disabled = !ref;
      fade.hidden = !this.on(which);
      fade.setAttribute('aria-label', ref ? t('How strongly {name} shows', { name: ref.name }) : '');
    }
    this.snapRow.hidden = !WHICH.some((w) => this.on(w));
  }

  private render(): void {
    const { vp, house } = this.ed, drafting = this.drafting;
    this.section.hidden = !drafting || (house?.floors.length ?? 0) < 2;
    if (!drafting) { this.svg.style.display = 'none'; this.built.house = null; return; }
    if (this.built.house !== house || this.built.floor !== vp.floor) {
      this.built = { house, floor: vp.floor };
      const id = house!.floors[vp.floor].id;
      for (const which of WHICH) {
        const ref = this.refs[which] = floorReference(house!, id, which), g = this.rows[which].group;
        g.innerHTML = ref ? `<path class="walls" d="${ref.walls.map((w) => path(w, true)).join('')}"/><path class="openings" d="${ref.openings.map((o) => path([o.a, o.b])).join('')}"/>`
          + `<path class="stairs" d="${ref.stairs.map((s) => path([s.a, s.b])).join('')}"/>` : '';
      }
      this.labels();
    }
    const any = WHICH.some((w) => this.on(w));
    this.svg.style.display = any ? '' : 'none';
    if (!any) return;
    for (const which of WHICH) {
      const { group, fade } = this.rows[which];
      group.style.display = this.on(which) ? '' : 'none';
      group.style.opacity = fade.value;
    }
    const k = 1 / vp.metresPerPixel(), [x, y] = vp.toScreen([0, 0, vp.floorZ()]);
    this.group.setAttribute('transform', `translate(${x} ${y}) scale(${k} ${-k})`);
  }

  /** What the shown floors add to a drawing tool's snapping at p. */
  candidates(p: P, o: ReferenceSnapOptions): SnapCandidate[] {
    if (!this.snapBox.checked || !this.drafting) return [];
    const refs = WHICH.flatMap((w) => (this.on(w) ? [this.refs[w]!] : []));
    return refs.length ? referenceCandidates(p, refs, o) : [];
  }

  /** How a snap to another floor reads beside the pointer. */
  name(floor: string): string { return WHICH.map((w) => this.refs[w]).find((r) => r?.floor === floor)?.name ?? floor; }
}
