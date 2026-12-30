// What a click with Paint will do, before the click (#1005): an outline round the thing (`ed.hover`, as with Select), a tag
// beside the pointer with its name and the part ("Sofa · Fabric"), or why it cannot be painted, and with Shift "Pick up
// Oak"; and in the panel the colours of the thing's parts. Fetched with the tool. The wall's own outline is the tool's
// (tool-paint.ts). The tag is a page element that follows the pointer, so moving over one thing draws nothing in 3D, and
// what the thing is made of is worked out once for each thing, not for each move.
import { partsOf } from '#paint';
import type { Path } from '../core/document.ts';
import type { Editor, Selection } from './editor.ts';
import { materialName } from './inherited-field.ts';
import { materialEntries, swatchUrl } from './materials-library.ts';
import { swatchColor } from './panel.ts';
import { pieceName } from './paint-shown.ts';
import { kitchenPart, paintTarget, type Hit, type NotPainted, type PaintTarget, type WholeHouse } from './paint-target.ts';
import { partWord } from './panel-colours.ts';
import { refOf } from './selection-set.ts';
import { t } from './i18n.ts';
import { PaintPreview } from './paint-preview.ts';
import type { Clicked, Reach } from './paint-reach.ts';

/** What is under the pointer: a part of a wall, or a thing. */
export type Under =
  | { wall: { room: string | null; /** "this part · 2.45 m" */ part: string; now: string; /** where along the wall it starts: two parts can be as long */ from?: number; /** what a click paints */ clicked?: Clicked } }
  | { sel: Selection; hit: Hit; /** a room's ceiling is painted, not its floor */ ceiling?: boolean };
/** How it is to be painted: the colour ('' is the original), "All like it" when it goes further, picking up instead. */
export interface Way { material: string; far: string; pick: boolean; /** for the colour shown before the click (#1010) */ reach?: Reach }
/** One colour in the panel. */
export interface PartRow { label: string; now?: string; /** a click paints this one */ on?: boolean }
export interface Told { /** no name: `tag` says it all */ name?: string; tag: string; /** nothing to paint */ no?: boolean; rows: PartRow[] }

/** What a thing is called: its own name, else what kind of thing it is. */
export function thingName(ed: Editor, sel: Selection, part?: string): string {
  const raw = ed.doc?.get(sel.path) as any;
  if (part === 'worktop' || part === 'chimney') return t(part === 'worktop' ? 'Worktop|part' : 'Chimney|part');
  if (sel.kind === 'item') return pieceName(raw ?? {});
  if (sel.kind === 'opening') return String(raw?.door?.name || raw?.name || t(raw?.type === 'door' ? 'Door' : 'Window'));
  if (raw?.name && typeof raw.name === 'string') return raw.name;
  return /\.dormers\[\d+\]$/.test(sel.src ?? '') ? t('Dormer') : /\.balconies\[\d+\]$/.test(sel.src ?? '') ? t('Balcony') : sel.label;
}

/** The tag and the panel's rows for what is under the pointer. */
export function tellOf(ed: Editor, under: Under, way: Way, to?: PaintTarget | NotPainted | WholeHouse): Told {
  const raw = ed.raw, called = (m: string | undefined) => (m ? materialName(raw, m) : t('its own material'));
  const say = (name: string, part: string, now: string | undefined, rows: PartRow[]): Told => ({ name, rows,
    tag: way.pick ? now ? t('Pick up {material}', { material: called(now) }) : t('{name}: no colour to pick up', { name })
      : [name, ...(part && part !== name ? [part] : []), ...(way.far ? [way.far] : [])].join(' · ') });
  if ('wall' in under) {
    const { room, part, now } = under.wall, name = room ?? t('Wall|part');
    return say(name, part, now, [{ label: t('This part'), now, on: true }]);
  }
  const { sel } = under;
  if (sel.kind === 'room') {
    const room = ed.doc!.get(sel.path) as any, floor = String(room?.floor ?? 'wood_floor'), above = String(room?.ceiling ?? 'ceiling'), up = !!under.ceiling;
    return say(String(room?.name || room?.key || t('Room')), up ? t('Ceiling|part') : t('Floor|part'), up ? above : floor, [{ label: t('Floor|part'), now: floor, on: !up }, { label: t('Ceiling|part'), now: above, on: up }]);
  }
  if (to && 'house' in to) return say(to.what, t('one colour in the whole house'), to.house, [{ label: to.what, now: to.house, on: true }]);
  if (!to || 'why' in to) return { tag: to?.why ?? '', no: true, rows: [] };
  const first = [to.at.target].flat()[0]!, worktop = to.at.part === 'worktop' && Array.isArray(to.at.target);
  const path: Path = worktop ? ed.doc!.findItem(first)?.path ?? sel.path : sel.path;
  let parts: ReturnType<typeof partsOf>[number] = [];
  try { parts = partsOf(ed.doc!, [path])[0] ?? []; } catch { /* a house that cannot be read: the tag alone */ }
  const main = parts.find((p) => p.part === to.at.part);
  // a .glb of the house's own has parts only its file knows: the one that is painted
  const rows: PartRow[] = main ? parts.map((p) => ({ label: partWord(p.label), now: p.now, on: p === main })) : [{ label: t('Main part|part'), now: to.now, on: true }];
  return say(thingName(ed, sel, to.at.part), main && main.label !== 'All of it' ? partWord(main.label) : '', to.now, rows);
}

export class PaintHover {
  private tag = document.createElement('div');
  private key = '';
  private turn = 0;
  private told: Told | null = null;
  private colour: PaintPreview;
  constructor(private ed: Editor, private panel: () => HTMLElement | null) {
    this.colour = new PaintPreview(ed);
    this.tag.className = 'label paint-tag';
    this.tag.hidden = true;
    ed.vp.el.append(this.tag);
  }

  /** Something is under the pointer. Only a new thing, another way or a changed house is worked out again. */
  show(at: { clientX: number; clientY: number }, under: Under, way: Way): void {
    const { ed } = this;
    const key = JSON.stringify([ed.revision, way, 'wall' in under ? [under.wall.room, under.wall.part, under.wall.now, under.wall.from, under.wall.clicked?.at.target, under.wall.clicked?.at.side]
      : [refOf(under.sel), { ...under.hit, at: under.sel.kind === 'item' ? kitchenPart(ed.doc!.get(under.sel.path), ed.raw, under.hit.at) : undefined }, !!under.ceiling]]);
    if (key !== this.key) {
      this.key = key;
      const turn = ++this.turn, tell = (to?: PaintTarget | NotPainted | WholeHouse) => {
        if (turn !== this.turn) return;                                    // the pointer is somewhere else by now
        const told = this.told = tellOf(ed, under, way, to);
        this.tag.textContent = told.tag;
        this.tag.classList.toggle('no', !!told.no);
        // a skirting is not outlined: the outline would be the whole wall's
        ed.hover('wall' in under || told.no || to && 'house' in to && under.sel.kind !== 'opening' ? null : under.sel);
        this.list(told, way);
        this.show3d(under, way, to);
      };
      if ('wall' in under || under.sel.kind === 'room') tell();
      else {
        const to = paintTarget(ed, under.sel, under.hit);
        if (to instanceof Promise) { this.told = null; void to.then(tell); } else tell(to);
      }
    }
    if (!this.told?.tag) { this.tag.hidden = true; return; }
    this.tag.hidden = false;
    this.place(at);
  }

  /** The colour itself on what a click would paint (#1010). */
  private show3d(under: Under, way: Way, to?: PaintTarget | NotPainted | WholeHouse): void {
    const room = 'sel' in under && under.sel.kind === 'room' && !under.ceiling ? this.ed.doc!.get(under.sel.path) as any : null;
    const clicked: Clicked | null | undefined = 'wall' in under ? under.wall.clicked
      : room?.key ? { at: { target: `${(this.ed.doc!.get((under as { sel: Selection }).sel.path.slice(0, 2)) as any).id}/${room.key}`, part: 'floor' }, noRoom: true }
      : to && 'at' in to ? { at: to.at, noRoom: under.sel.path[0] === 'site' } : null;
    if (clicked && way.reach && !way.pick) this.colour.showPaint({ clicked, material: way.material, reach: way.reach });
    else this.colour.clearPaint();
  }

  /** Beside the pointer, on the side where there is room. */
  private place(at: { clientX: number; clientY: number }): void {
    const r = this.ed.vp.el.getBoundingClientRect(), x = at.clientX - r.left, y = at.clientY - r.top;
    const left = x + 16 + this.tag.offsetWidth > r.width, up = y + 20 + this.tag.offsetHeight > r.height;
    this.tag.style.transform = `translate(${Math.round(left ? Math.max(4, x - 12 - this.tag.offsetWidth) : x + 16)}px, ${Math.round(up ? y - 8 - this.tag.offsetHeight : y + 18)}px)`;
  }

  /** The colours of what is under the pointer, in the panel. They stay when the pointer goes there to look. */
  private list(told: Told, way: Way): void {
    const el = this.panel();
    if (!el || told.no || !told.rows.length) return;
    const known = materialEntries(this.ed.raw?.materials ?? {}), node = (tag: string, text = '', cls = '') => { const n = document.createElement(tag); n.textContent = text; n.className = cls; return n; };
    const square = (m: string) => { const i = node('i'); i.style.backgroundImage = `url(${swatchUrl(known.find((e) => e.id === m) ?? { color: swatchColor(this.ed, m) })})`; return i; };
    const rows = told.rows.map((p) => {
      const li = node('li', '', p.on ? 'on' : ''), now = node('span', '', 'pk-part-now');
      if (p.now) now.append(square(p.now));
      now.append(p.now ? materialName(this.ed.raw, p.now) : t('its own material'));
      li.append(node('span', p.label), now);
      if (p.on && !way.pick) li.append(node('span', `→ ${way.material ? materialName(this.ed.raw, way.material) : t('Original|colour')}`, 'pk-part-to'));
      return li;
    });
    const list = node('ul');
    list.append(...rows);
    el.replaceChildren(node('h4', t('Colours of what is under the pointer')), node('b', told.name), list);
    el.hidden = false;
  }

  /** Nothing is under the pointer, or the view is being moved. */
  clear(): void {
    if (!this.key && this.tag.hidden) return;
    this.key = '';
    this.turn++;
    this.told = null;
    this.tag.hidden = true;
    this.colour.clearPaint();
    this.ed.hover(null);
  }
  close(): void { this.clear(); this.colour.close(); this.tag.remove(); }
}
