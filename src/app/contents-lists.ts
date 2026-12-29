// The lists under the tree in Contents (#868): collections, circuits and the inventory. Each is a fold round the
// section its own file builds; what is folded is not worked out, so a big house opens as fast as before.
import { collectionsOf } from '../core/collections.ts';
import { collectionsSection } from './collection-list.ts';
import { keepFocus, watchFocus } from './controls.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { circuitsSection } from './panel-electrical.ts';
import { collapsible } from './panel-layout.ts';
import { inventoryOverview } from './panel-records.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';

type Slot = 'collections' | 'circuits' | 'inventory';
/** Some sections do not follow the selection. */
const FOLLOWS: Slot[] = ['collections', 'circuits'];

export class ContentsLists {
  readonly el = h('div', { class: 'nav-lists' });
  private slots = { collections: h('div'), circuits: h('div'), inventory: h('div') } satisfies Record<Slot, HTMLElement>;
  private readonly all = () => this.update();
  private readonly some = () => this.draw(FOLLOWS);

  constructor(private ed: Editor) {
    this.el.append(this.slots.collections, this.slots.circuits, this.slots.inventory);
    watchFocus(this.el);
    ed.on((what) => {
      if (!this.el.isConnected || what === 'status' || what === 'model' || (what === 'selection' && ed.settling)) return;
      ed.whenChanged(what === 'selection' ? this.some : this.all);
    });
  }

  update(): void { this.draw(['collections', 'circuits', 'inventory']); }

  private draw(which: Slot[]): void {
    const { ed } = this;
    if (!ed.doc) return this.el.replaceChildren();
    if (!this.slots.collections.isConnected) this.el.append(this.slots.collections, this.slots.circuits, this.slots.inventory);
    const restore = keepFocus(this.el), typed = this.el.querySelector<HTMLInputElement>('#collection-name')?.value;
    for (const id of which) this.slots[id].replaceChildren(...[this[id]()].filter((x): x is HTMLElement => !!x));
    const name = typed ? this.el.querySelector<HTMLInputElement>('#collection-name') : null;
    if (name) name.value = typed!;                  // a name being typed while more is selected
    restore();
  }

  /** Open until it is closed: these were always open where they were before. */
  private fold(id: Slot, title: string, body: () => HTMLElement | null): HTMLElement {
    const d = collapsible(h('details', { class: 'nav-list', 'data-nav-list': id }) as HTMLDetailsElement, `contents:${id}`, true);
    d.append(h('summary', {}, title));
    const fill = () => { if (d.open && d.childElementCount === 1) d.append(body() ?? ''); };
    d.addEventListener('toggle', fill);
    fill();
    return d;
  }

  private collections(): HTMLElement {
    let title = t('Collections');
    try { title = t('Collections · {n}', { n: collectionsOf(this.ed.raw).length }); } catch { /* the section says what is wrong */ }
    return this.fold('collections', title, () => collectionsSection(this.ed));
  }

  private circuits(): HTMLElement | null {
    const house = docHouse(this.ed), n = house?.circuits?.length ?? 0;
    if (!n && !house?.floors.some((f) => f.electrical?.length)) return null;
    return this.fold('circuits', t('Circuits · {n}', { n }), () => circuitsSection(this.ed));
  }

  private inventory(): HTMLElement | null { return inventoryOverview(this.ed, () => { if (this.el.isConnected) this.draw(['inventory']); }); }
}
