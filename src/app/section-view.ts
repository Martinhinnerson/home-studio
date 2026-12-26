// The cut drawing of a section line, and one face of a wall seen from the front, over the viewport (#439):
// sectionSvg and elevationSvg of the drafting exports, without their sheet. Not modal: the plan, the panel
// and undo keep working and the drawing is redrawn after each change; Escape closes it. Viewing only.

import type { House } from '../core/spec.ts';
import { elevationSvg, type Face } from '../export/elevation.ts';
import { sectionSvg } from '../export/section.ts';
import type { Editor, Selection } from './editor.ts';
import { frontWalls, type FrontInfo } from './hidden-front.ts';
import { sheetLower } from './phone-sheet.ts';
import { helpOpen } from './shortcuts.ts';
import { anchor, follow } from './selection-set.ts';
import { lang, t } from './i18n.ts';
import { thingNames } from './sheet-names.ts';

interface Drawn {
  title: string;
  svg: string;
  /** The buttons that switch what is seen: label, chosen, and what picking it does. */
  faces?: { face: Face; label: string; on: boolean }[];
  /** The face, for what the walls hold (hidden-front.ts). */
  front?: FrontInfo;
}
/** What the view shows, redrawn from the house as it now is; null: it is gone. */
type Source = (house: House, raw: any) => Drawn | null;

let close: (() => void) | null = null;

function open(ed: Editor, source: Source, pick: (face: Face) => void = () => {}, front = false): void {
  close?.();
  const session = ed.session;
  const el = document.createElement('div');
  el.id = 'section-view';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-labelledby', 'section-view-title');
  const title = document.createElement('h2');
  title.id = 'section-view-title';
  const faces = document.createElement('div');
  faces.className = 'faces';
  faces.setAttribute('role', 'group');
  faces.setAttribute('aria-label', t('Side'));
  const button = (text: string, run: () => void, act: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.dataset.act = act;
    b.onclick = run;
    return b;
  };
  const zoom = button(t('Zoom in'), () => {
    const big = el.classList.toggle('zoomed');
    zoom.textContent = big ? t('Fit') : t('Zoom in');
  }, 'zoom');
  const x = button('×', () => close?.(), 'close');
  x.setAttribute('aria-label', t('Close'));
  const head = document.createElement('div');
  head.className = 'head';
  head.append(title, faces, zoom, x);
  const paper = document.createElement('div');
  paper.className = 'paper';
  const image = document.createElement('img');
  paper.append(image);
  el.append(head, paper);
  ed.vp.el.append(el);
  sheetLower();               // on a phone the raised properties sheet would lie over the drawing
  const walls = front ? frontWalls(ed, el, head, zoom, paper, image) : null;

  const draw = () => {
    if (ed.session !== session || !ed.house) return close?.();
    let d: Drawn | null;
    try {
      d = source(ed.house, ed.raw);
    } catch (e) {
      image.removeAttribute('src');
      image.alt = title.textContent = (e as Error).message;
      return;
    }
    if (!d) return close?.();
    title.textContent = image.alt = d.title;
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(d.svg);
    if (d.front) walls?.update(d.front);
    faces.replaceChildren(...(d.faces ?? []).map((f) => {
      const b = button(f.label, () => { pick(f.face); draw(); (faces.querySelector(`[data-act="${f.face}"]`) as HTMLElement | null)?.focus(); }, f.face);
      b.setAttribute('aria-pressed', String(f.on));
      b.classList.toggle('on', f.on);
      return b;
    }));
  };
  // the house is built again after each edit, undo and redo
  const listener = (what: string) => { if (what === 'model') draw(); };
  const escape = (e: KeyboardEvent) => {
    if (helpOpen() || document.querySelector('dialog[open]')) return;
    // what the walls layer is doing gets its keys first: a draft, a selected run
    if (walls?.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key !== 'Escape') return;
    // a field being typed in elsewhere gets its own Escape first
    if (!el.contains(e.target as Node) && (e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return;
    e.preventDefault();
    e.stopPropagation();
    close?.();
  };
  ed.on(listener);
  document.addEventListener('keydown', escape, true);
  close = () => {
    close = null;
    ed.off(listener);
    document.removeEventListener('keydown', escape, true);
    el.remove();
    walls?.close();
  };
  draw();
}

export function openSectionView(ed: Editor, id: string): void {
  open(ed, (house) => {
    const cut = house.sections?.find((s) => s.id === id);
    if (!cut) return null;
    const d = sectionSvg(house, cut, { bare: true, scale: 100, date: '', ...words });
    return { title: t('Section {name}', { name: cut.name }), svg: d.svg };
  });
}

const words = { language: lang, names: thingNames(lang) };      // read on the screen: the editor's language
const FROM: Record<string, string> = { n: t('From the north'), s: t('From the south'), e: t('From the east'), w: t('From the west') };

export function openFrontView(ed: Editor, selection: Selection): void {
  if (!ed.doc) return;
  const wall: Selection = { ...selection, path: [...selection.path] };
  let held = anchor(ed.doc, wall), face: Face | null = null;
  open(ed, (house, raw) => {
    if (!ed.doc || !follow(ed.doc, wall, held)) return null;
    held = anchor(ed.doc, wall);
    const floor = String(ed.doc.get(['floors', wall.path[1]!, 'id']));
    const outer = !!house.floors.find((f) => f.id === floor)?.walls.find((w) => w.src === wall.src)?.outer;
    const pair: Face[] = outer ? ['inner', 'outer'] : ['left', 'right'];
    if (!face || !pair.includes(face)) face = pair[0]!;
    const draw = (f: Face, scale: 50 | 100) => elevationSvg(house, raw, wall.src!, { face: f, floor, bare: true, scale, date: '', ...words });
    const first = draw(face, 100);
    const d = first.length <= 6 ? draw(face, 50) : first;
    const label = (f: Face) => f === 'inner' ? t('Inside') : f === 'outer' ? t('Outside') : FROM[draw(f, 100).side]!;
    return { title: t('Front view') + ' · ' + label(face), svg: d.svg, faces: pair.map((f) => ({ face: f, label: label(f), on: f === face })),
      front: { drawing: d, wall: wall.src!, floor: house.floors.findIndex((x) => x.id === floor) } };
  }, (f) => { face = f; }, true);
}
