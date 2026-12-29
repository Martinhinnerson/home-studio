// The "Opens" row of a door's Properties and the advice under it (#778). Choosing a way is the door's style
// (core/door-slide-choice.ts), and a sliding leaf is turned the way it fits in the same undo step. The advice says
// what will happen and offers what puts it right; it never refuses and never changes the door's size.
import { doorAdvice, fittingFlips, OPEN_WAYS, wayOf, wayStyle, type DoorFix, type OpenWay } from '../core/door-slide-choice.ts';
import { lenText } from '../core/display-units.ts';
import { resolveStyles } from '../geom/opening-styles.ts';
import { sideLightShort } from '../core/opening-look.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t } from './i18n.ts';
import { openingFormOf } from './opening-style-picker.ts';
import { openingNow } from './tool-opening-presets.ts';
import { docHouse } from './tool-roof.ts';

type Obj = Record<string, any>;

const WAY_LABEL: Record<OpenWay, string> = {
  hinged: msg('On hinges'),
  sliding: msg('Slides along the wall'),
  pocket: msg('Slides into the wall'),
  bypass: msg('Two leaves sliding'),
  double: msg('Double door'),
  folding: msg('Folds up'),
};

const floorOf = (ed: Editor, s: Selection) => docHouse(ed)?.floors.find((f) => f.id === s.wall!.split('.')[0]);

/** Give a door this style; one that newly slides beside or into the wall is turned the way its leaf fits. A side light
 *  that would leave the door too narrow asks before the opening is made wider, never by itself (#883). */
export function setDoorStyle(ed: Editor, s: Selection, style: unknown, width?: number): void {
  if (s.kind !== 'opening' || !s.wall || s.index === undefined) return;
  const has = openingNow(ed, s)?.width, short = width === undefined && has !== undefined && style ? sideLightShort(style, has, resolveStyles((ed.raw as Obj)?.opening_styles).styles) : null;
  if (short) {
    const m = (x: number) => lenText(x, 2);
    void askConfirm(t('The door gets too narrow'), t('The side light leaves {left} for the door, and it needs {least}. The opening has to be {width} wide.', { left: m(short.left), least: m(short.least), width: m(short.width) }),
      t('Make it {width} wide', { width: m(short.width) })).then((yes) => { if (yes) setDoorStyle(ed, s, style, short.width); });
    return;
  }
  const wall = s.wall, index = s.index, opening = `${wall}.openings[${index}]`;
  const v = (ed.doc?.get(s.path) ?? {}) as Obj;
  const before = openingFormOf(ed.raw, v), after = openingFormOf(ed.raw, { ...v, style });
  const ok = ed.edit((d) => {
    applyCommands(d, [{ op: 'opening.set', opening, ...(width === undefined ? {} : { width }), style } as unknown as EditCommand]);
    if (after === before || (after !== 'sliding' && after !== 'pocket')) return;
    const floor = d.house().floors.find((f) => f.id === wall.split('.')[0]);
    const flip = floor ? fittingFlips(floor, opening, after) : null;
    if (flip?.length) applyCommands(d, [{ op: 'opening.set', opening, flip } as unknown as EditCommand]);
  });
  // the opening stays selected, as the presets keep it (tool-opening-presets.ts)
  if (ok) ed.select(ed.openingSel(wall, index));
}

const styleFor = (ed: Editor, s: Selection, way: OpenWay) =>
  wayStyle((ed.doc?.get(s.path) as Obj | undefined)?.style, way, resolveStyles((ed.raw as Obj)?.opening_styles).styles);

/** "Opens: On hinges · Slides along the wall · ..." for a door. */
export function doorOpensRow(ed: Editor, s: Selection, v: Obj): HTMLElement | null {
  if (s.kind !== 'opening' || v?.type !== 'door' || (v.shape && v.shape !== 'rect')) return null;
  const now = wayOf(openingFormOf(ed.raw, v));
  const group = document.createElement('div');
  group.className = 'vals door-ways';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('Opens|door'));
  for (const way of OPEN_WAYS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t(WAY_LABEL[way]);
    b.dataset.way = way;
    b.setAttribute('aria-pressed', String(way === now));
    b.onclick = () => { if (way !== now) setDoorStyle(ed, s, styleFor(ed, s, way)); };
    group.append(b);
  }
  const row = document.createElement('div');
  row.className = 'f door-opens';
  const label = document.createElement('span');
  label.textContent = t('Opens|door');
  row.append(label, group);
  return row;
}

/** Advice about a selected door with two leaves or one that slides (#357), with buttons that put it right. */
export function doorFormNotes(ed: Editor, s: Selection): HTMLElement | null {
  if (s.kind !== 'opening' || !s.wall || s.index === undefined) return null;
  const opening = `${s.wall}.openings[${s.index}]`;
  const floor = floorOf(ed, s);
  const advice = floor ? doorAdvice(floor, opening) : [];
  if (!advice.length) return null;
  const m = (v: number) => lenText(v, 2);
  const text = (a: (typeof advice)[number]): string => {
    switch (a.code) {
      case 'double-narrow': return t('Each leaf of this double door is very narrow. {need} or wider is usual.', { need: m(a.need) });
      case 'pocket-room': return t('Open, the leaf goes through the wall beside the door: it needs {need} of wall and there is {have}.', { need: m(a.need), have: m(a.have) });
      case 'pocket-opening': return t('Open, the leaf goes into the other opening beside the door: it needs {need} of wall and there is {have}.', { need: m(a.need), have: m(a.have) });
      case 'pocket-curved': return t('A leaf cannot go into a curved wall.');
      case 'slide-room': return t('Open, the leaf passes in front of or through what is beside the door: it needs {need} of wall to park on and there is {have}.', { need: m(a.need), have: m(a.have) });
    }
  };
  const label = (f: DoorFix): string => ('flip' in f ? (f.flip.includes('hinge') ? t('Slide the other way') : t('Run on the other side'))
    : f.way === 'bypass' ? t('Two leaves sliding past each other') : t(WAY_LABEL[f.way]));
  const apply = (f: DoorFix) => {
    if (!('flip' in f)) return setDoorStyle(ed, s, styleFor(ed, s, f.way));
    const wall = s.wall!, index = s.index!;
    if (ed.edit((d) => { applyCommands(d, [{ op: 'opening.set', opening, flip: f.flip } as unknown as EditCommand]); })) ed.select(ed.openingSel(wall, index));
  };
  const box = document.createElement('div');
  box.className = 'door-form-notes';
  for (const a of advice) {
    const p = document.createElement('p');
    p.className = 'door-form-note';
    p.dataset.doorNote = a.code;
    p.textContent = text(a);
    const fixes = document.createElement('div');
    fixes.className = 'door-fixes';
    for (const f of a.fixes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label(f);
      b.dataset.doorFix = 'flip' in f ? 'flip' : f.way;
      b.onclick = () => apply(f);
      fixes.append(b);
    }
    box.append(p, fixes);
  }
  return box;
}
