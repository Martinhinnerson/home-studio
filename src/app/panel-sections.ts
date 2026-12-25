// The inspector's five sections (#216): every kind of selection has the same ones, in the same order and with the
// same names. The panel and the kind's own modules draw their blocks as before; this sorts them. A block or a
// row says where it belongs with `data-group` (a row moves out of the block it was drawn in); a titled block
// that says nothing goes by its title, and all else is Geometry. A section with nothing in it is not shown, and
// each remembers being folded (panel-layout.ts).
import { collapsible } from './panel-layout.ts';
import { t } from './i18n.ts';

export type Group = 'geometry' | 'appearance' | 'relationships' | 'ha' | 'advanced';
export const GROUP_ORDER: readonly Group[] = ['geometry', 'appearance', 'relationships', 'ha', 'advanced'];

export function groupName(g: Group): string {
  return { geometry: t('Geometry'), appearance: t('Appearance'), relationships: t('Relationships'), ha: t('Home Assistant'), advanced: t('Advanced') }[g];
}

/** Where a titled block of fields belongs, by its (translated) title. */
export function groupOfTitle(title: string): Group {
  if (title === t('Home Assistant')) return 'ha';
  if ([t('Finish|surface'), t('Look'), t('Covering'), t('Model'), t('Mix'), t('Type')].includes(title)) return 'appearance';
  if (title.startsWith(t('Doors & windows · '))) return 'relationships';
  return 'geometry';
}

/** Mark a block or a row for a section. */
export function inGroup<T extends Element | null>(el: T, group: Group): T {
  el?.setAttribute('data-group-in', group);
  return el;
}

const groupOf = (el: Element): Group => (el.getAttribute('data-group-in') as Group | null) ?? 'geometry';
const empty = (block: Element): boolean => [...block.children].every((c) => c.tagName === 'H4');

/** Sort the children of `panel` from number `start` on into the sections. `advanced` is its own section. */
export function arrangeSections(panel: HTMLElement, start: number, advanced: HTMLDetailsElement): void {
  const blocks = [...panel.children].slice(start).filter((b) => b !== advanced);
  const into = new Map<Group, Element[]>(), loose = new Map<Group, Element[]>(), first: Element[] = [];
  const push = (map: Map<Group, Element[]>, g: Group, el: Element) => void map.set(g, [...(map.get(g) ?? []), el]);
  for (const block of blocks) {
    block.remove();
    const own = groupOf(block);
    const moved = [...block.querySelectorAll('[data-group-in]')];
    for (const el of moved) {
      el.remove();
      if (el.classList.contains('model-size')) first.push(el);
      else push(el.classList.contains('f') ? loose : into, groupOf(el), el);
    }
    // a block that gave everything away, or a wrapper with nothing of its own, is not shown
    if (moved.length && (empty(block) || [...block.children].every((c) => c.classList.contains('sec') && empty(c)))) continue;
    if (block.childNodes.length) push(into, own, block);
  }
  for (const g of GROUP_ORDER) {
    if (g === 'advanced') { panel.append(advanced); continue; }
    const content = [...(g === 'geometry' ? first.filter((e) => e.textContent) : []), ...(into.get(g) ?? [])];
    const rows = loose.get(g);
    if (rows) {
      const sec = document.createElement('div');
      sec.className = 'sec';
      sec.append(...rows);
      content.push(sec);
    }
    if (!content.length) continue;
    const name = groupName(g);
    for (const block of content) for (const title of block.querySelectorAll(':scope > h4')) if (title.textContent === name) title.remove();
    const details = collapsible(document.createElement('details'), `inspector:${g}`, true);
    details.className = 'insp-group';
    details.dataset.group = g;
    const summary = document.createElement('summary');
    summary.textContent = name;
    details.append(summary, ...content);
    panel.append(details);
  }
}
