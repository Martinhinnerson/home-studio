// The Colours of what is selected (#999): one row for each part that takes a colour (fronts, handles, fabric, legs, a
// stair's railing ...), from the same list as Paint (core/paint-parts.ts), each with a way back to the original. Every
// change is one `paint` command, one undo step. The command and its list are fetched with the first thing that needs
// them (#paint): until then the block says nothing and `again` draws the panel once more.
import type { Fallback, Summary } from '../core/inherit.ts';
import type { HouseDocument } from '../core/document.ts';
import type { ColourPart } from '../core/ops/paint.ts';
import { loadPaint, paintReady, partsOf } from '#paint';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import type { Refusal } from './controls.ts';
import { refOf } from './selection-set.ts';
import { msg, t } from './i18n.ts';
import { mark, materialName } from './inherited-field.ts';
import { inGroup } from './panel-sections.ts';

export interface ColourUi {
  ed: Editor;
  row(label: string, ...controls: (Node | string)[]): HTMLElement;
  /** a material field: what is set, what it is without that, and what to do with a new one */
  material(value: string, placeholder: string, set: (m: string | null) => Refusal | undefined): HTMLElement[];
  /** why a change was not made, for the field to say */
  refused(ok: boolean): Refusal | undefined;
  /** draw the panel again */
  again(): void;
}

/** What each part is called here. The list's own words are English and have other meanings elsewhere. */
const WORDS: Record<string, string> = {
  'All of it': msg('Material'), 'Main part': msg('Main part|part'), Fronts: msg('Fronts|part'), Body: msg('Body|part'), Worktop: msg('Worktop|part'), Handles: msg('Handles|part'), Legs: msg('Legs|part'),
  Cushions: msg('Cushions|part'), Bedding: msg('Bedding|part'), Blanket: msg('Blanket|part'), Porcelain: msg('Porcelain|part'), Pot: msg('Pot|part'), Soil: msg('Soil|part'), Frame: msg('Frame|part'),
  Fabric: msg('Fabric|part'), 'Light parts': msg('Light parts|part'), Metal: msg('Metal|part'), 'Dark parts': msg('Dark parts|part'), Glass: msg('Glass|part'), Leaves: msg('Leaves|part'),
  'Lamp shade': msg('Lamp shade|part'), Roof: msg('Roof|part'), Door: msg('Door|part'), Stripe: msg('Stripe|part'), Top: msg('Top|part'), Sides: msg('Sides|part'), Cap: msg('Cap|part'), Edge: msg('Edge|part'),
  Plinth: msg('Plinth|part'), Panel: msg('Panel|part'), 'Door leaf': msg('Door leaf|part'), Steps: msg('Steps|part'), Railing: msg('Railing|part'), Underside: msg('Underside|part'),
  Slab: msg('Slab|part'), Chimney: msg('Chimney|part'), Surface: msg('Surface|part'), Walls: msg('Walls|part'), Gables: msg('Gables|part'), 'Wall units': msg('Wall units'), 'Blind or curtain': msg('Blind or curtain|part'), 'Façade': msg('Façade|part'),
};
export const partWord = (label: string): string => (Object.hasOwn(WORDS, label) ? t(WORDS[label]!) : label);

/** The parts all of them have, each with what it is on every one. */
export function sharedParts(lists: ColourPart[][]): ColourPart[][] {
  return (lists[0] ?? []).flatMap((p) => {
    const all = lists.map((l) => l.find((x) => x.part === p.part && x.label === p.label));
    return all.every(Boolean) ? [all as ColourPart[]] : [];
  });
}

/** Each one's parts; none in a house that cannot be read, where the file's own keys under Advanced are all there is. */
function listsOf(doc: HouseDocument, sels: Selection[]): ColourPart[][] {
  try { return partsOf(doc, sels.map((s) => s.path)); } catch { return []; }
}
/** Fetch the list once the house is on the screen, so that the rows are there with the first thing selected. */
export function warmColours(): void { if (!paintReady()) void loadPaint().catch(() => { /* asked for again with a selection */ }); }

let asked = false;
/** The rows; none while the list is on its way. `only`: just these parts. */
export function colourRows(ui: ColourUi, sels: Selection[], only?: string[]): HTMLElement[] {
  const { ed } = ui, doc = ed.doc;
  if (!doc) return [];
  if (!paintReady()) {
    if (!asked) { asked = true; void loadPaint().then(() => ui.again(), () => { asked = false; }); }
    return [];
  }
  return sharedParts(listsOf(doc, sels)).filter(([p]) => !only || only.includes(p!.part)).map((of) => {
    const first = of[0]!, own = of.filter((p) => p.own), same = <T>(f: (p: ColourPart) => T) => of.every((p) => f(p) === f(first));
    const mixed = !same((p) => p.now), label = partWord(first.label), key = first.key.join('.');
    const paint = (list: Selection[], material: string | null) => ui.refused(ed.edit((d) => { applyCommands(d, [{ op: 'paint', target: list.map(refOf), part: first.part, material } as EditCommand]); }));
    const reset = () => paint(sels.filter((_, i) => of[i]!.own), null);
    const els = ui.material(!mixed && own.length ? first.now ?? '' : '', mixed ? '' : first.now ?? '', (m) => (m ? paint(sels, m) : own.length ? reset() : undefined));
    const input = els.map((e) => e.querySelector('input') ?? (e instanceof HTMLInputElement && e.type !== 'color' ? e : null)).find(Boolean)!;
    input.id = `prop-${[...sels[0]!.path, ...first.key].join('-')}`;
    if (mixed) input.placeholder = t('Mixed');
    else if (!own.length) input.placeholder = first.now ? materialName(ed.raw, first.now) : t('its own material');
    input.dataset.copyShown = input.value || input.placeholder;
    const row = ui.row(label, ...els);
    row.dataset.colourPart = first.part;
    const back = (p: ColourPart): Fallback => ({ value: p.back.value, from: p.back.from, ...(p.back.component ? { key: p.back.component } : {}) });
    const alike = same((p) => JSON.stringify(p.back));
    const summary: Summary = { set: own.length === of.length ? 'all' : own.length ? 'some' : 'none', mixed, value: first.now ?? null, from: alike ? back(first) : null, back: alike ? back(first) : null };
    mark({ row, vals: row.querySelector<HTMLElement>('.vals')!, inputs: [input], summary, label, key: 'material', raw: ed.raw, reset: () => { reset(); document.getElementById(input.id)?.focus(); } });
    row.dataset.inherit = key;
    return row;
  });
}

/** Walls together with other things: whether `material` is a colour that shows on every one of them. */
export function shareMaterial(ed: Editor, sels: Selection[]): boolean {
  const rest = sels.filter((s) => s.kind !== 'wall');
  return !!ed.doc && rest.length < sels.length && listsOf(ed.doc, rest).filter((l) => l.some((p) => p.key.join('.') === 'material')).length === rest.length;
}

/** The block, or nothing for what has no colour to change. */
export function colourSection(ui: ColourUi, sels: Selection[], only?: string[]): HTMLElement | null {
  const rows = colourRows(ui, sels, only);
  if (!rows.length) return null;
  const sec = document.createElement('div'), title = document.createElement('h4');
  sec.className = 'sec part-colours';
  title.textContent = t('Colours');
  sec.append(title, ...rows);
  return inGroup(sec, 'appearance');
}
