// The inspector's quick settings for a selected door, window or opening (#49): common types with
// their sizes, width, height and sill presets, and "centre on wall". Each is one command batch
// (opening.set / opening.move): one undo step, refused with the command's message.
import type { EditCommand } from './commands.ts';
import { applyCommands } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { wallLine } from './edits.ts';
import { t } from './i18n.ts';
import { lookupStyle, resolveInlineStyle, resolveStyles } from '../geom/opening-styles.ts';

type Kind = 'window' | 'door' | 'open';
export interface OpeningTypePreset { label: string; kind: Kind; width: number; sill?: number; head?: number; double?: true }

export const TYPE_PRESETS: readonly OpeningTypePreset[] = [
  { label: t('Door'), kind: 'door', width: 0.9, head: 2.1 },
  { label: t('Wide door'), kind: 'door', width: 1.0, head: 2.1 },
  { label: t('Double door'), kind: 'door', width: 1.6, head: 2.1, double: true },
  { label: t('Window'), kind: 'window', width: 1.2, sill: 0.9, head: 2.1 },
  { label: t('Small window'), kind: 'window', width: 0.6, sill: 1.5, head: 2.1 },
  { label: t('French window'), kind: 'window', width: 1.4, sill: 0.1, head: 2.1 },
  { label: t('Opening'), kind: 'open', width: 1.0, head: 2.1 },
];
export const WIDTHS = [0.6, 0.8, 0.9, 1.0, 1.2, 1.6, 2.4];
export const DOOR_HEIGHTS = [2.0, 2.1, 2.3];
export const WINDOW_HEIGHTS = [0.6, 1.0, 1.2, 1.5, 2.0];
export const SILLS = [0.1, 0.3, 0.6, 0.9, 1.2, 1.5];

export interface OpeningNow { kind: Kind; width: number; sill: number; head: number; offset: number; wallLength: number;
  /** the style as the file has it, and what kind of door it makes: one leaf, two, or another (it slides, a garage door) */
  style?: unknown; leaves?: 'one' | 'two' | 'other' }

export type Preset =
  | { type: OpeningTypePreset } | { width: number } | { height: number } | { sill: number } | { centre: true };

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The commands for a preset on opening `ref` as it is now (`now`, with the floor's defaults filled in). */
export function presetCommands(ref: string, now: OpeningNow, p: Preset): EditCommand[] {
  if ('centre' in p) return [{ op: 'opening.move', opening: ref, centre: r3(now.wallLength / 2) }];
  if ('type' in p) {
    const t = p.type;
    const cmd: EditCommand = { op: 'opening.set', opening: ref, kind: t.kind, width: t.width };
    if (t.kind === 'window') { cmd.sill = t.sill ?? 0.9; cmd.head = t.head ?? 2.1; }
    else { cmd.sill = null; cmd.head = t.head ?? null; }
    // a double door has two leaves, like the one leaf it had; the other door types take one of them away (#357)
    const own = now.style && typeof now.style === 'object' ? now.style as Record<string, unknown> : null;
    if (t.double && now.leaves !== 'two') {
      cmd.style = now.leaves !== 'one' || !now.style ? 'double' : own ? { ...own, leaves: 2 } : { like: now.style, leaves: 2 };
    } else if (t.kind === 'door' && !t.double && now.leaves === 'two') {
      const { leaves, ...rest } = own ?? {};
      cmd.style = leaves !== 2 ? null : Object.keys(rest).length === 1 && rest.like ? rest.like : rest;
    }
    // a door's style is no window's: another kind starts plain
    if (t.kind !== now.kind && now.style && cmd.style === undefined) cmd.style = null;
    return [cmd];
  }
  if ('width' in p) return [{ op: 'opening.set', opening: ref, width: p.width }];
  if ('height' in p) return [{ op: 'opening.set', opening: ref, head: r3((now.kind === 'window' ? now.sill : 0) + p.height) }];
  return [{ op: 'opening.set', opening: ref, sill: p.sill, head: Math.max(now.head, r3(p.sill + 0.3)) }];
}

function leavesOf(ed: Editor, style: unknown): OpeningNow['leaves'] {
  if (style === undefined || style === null) return 'one';
  const own = resolveStyles((ed.raw as any)?.opening_styles).styles;
  const st = typeof style === 'string' ? lookupStyle(style, own) : resolveInlineStyle(style, 'style', own).style;
  if (st?.kind !== 'door') return 'other';
  return st.leaves === 2 && !st.slide ? 'two' : st.slide || st.overhead ? 'other' : 'one';
}

/** The opening's kind, width, sill, head and offset with the defaults it falls back on. */
export function openingNow(ed: Editor, s: Selection): OpeningNow | null {
  const o: any = ed.doc?.get(s.path);
  if (!o || !s.wall) return null;
  const fi = ed.floorOfSrc(s.wall);
  const f = ed.house?.floors[fi];
  const defs = ed.house?.defaults;
  const kind = (o.type ?? 'window') as Kind;
  const line = wallLine(ed.doc!.get(ed.doc!.pathOf(s.wall)));
  const wallLength = line ? Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]) : 0;
  return {
    kind,
    width: +(o.width ?? (kind === 'door' ? defs?.door_width ?? 0.9 : kind === 'open' ? 1.0 : defs?.window_width ?? 1.2)),
    sill: kind === 'window' ? +(o.sill ?? f?.sill ?? 0.9) : 0,
    head: +(o.head ?? (kind === 'door' ? f?.door_height ?? 2.1 : f?.head ?? 2.1)),
    offset: +(o.offset ?? 0),
    wallLength, style: o.style, leaves: kind === 'door' ? leavesOf(ed, o.style) : undefined,
  };
}

function el(tag: string, cls = '', text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** The inspector section of quick settings for a selected opening. */
export function openingPresets(ed: Editor, s: Selection): HTMLElement {
  const sec = el('div', 'sec op-presets');
  const now = openingNow(ed, s);
  if (!now || s.kind !== 'opening' || !s.wall || s.index === undefined) return sec;
  const ref = `${s.wall}.openings[${s.index}]`;
  const apply = (p: Preset) => {
    const wall = s.wall!, j = s.index!;
    if (ed.edit((d) => { applyCommands(d, presetCommands(ref, now, p)); })) ed.select(ed.openingSel(wall, j));
  };
  const row = (label: string, chips: [string, Preset, boolean][]) => {
    const r = el('div', 'f');
    r.append(el('span', '', label));
    const vals = el('div', 'vals seg presets');
    vals.style.flexWrap = 'wrap';
    for (const [text, p, on] of chips) {
      const b = el('button', on ? 'on' : '', text) as HTMLButtonElement;
      b.type = 'button';
      b.dataset.preset = text;
      b.onclick = () => apply(p);
      vals.append(b);
    }
    r.append(vals);
    return r;
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
  const m = (v: number) => (Math.round(v * 100) / 100).toString();
  sec.append(el('h4', '', t('Quick settings')));
  sec.append(row(t('Type'), TYPE_PRESETS.map((t) => [t.label, { type: t }, t.kind === now.kind && near(t.width, now.width)
    && (t.kind !== 'door' || (now.leaves === 'two') === !!t.double)
    && (t.kind !== 'window' || (near(t.sill ?? 0.9, now.sill) && near(t.head ?? 2.1, now.head)))] as [string, Preset, boolean])));
  sec.append(row(t('Width'), WIDTHS.map((w) => [m(w), { width: w }, near(w, now.width)] as [string, Preset, boolean])));
  const height = now.head - now.sill;
  sec.append(row(t('Height'), (now.kind === 'window' ? WINDOW_HEIGHTS : DOOR_HEIGHTS).map((v) => [m(v), { height: v }, near(v, height)] as [string, Preset, boolean])));
  if (now.kind === 'window') sec.append(row(t('Sill'), SILLS.map((v) => [m(v), { sill: v }, near(v, now.sill)] as [string, Preset, boolean])));
  const centred = near(now.offset + now.width / 2, now.wallLength / 2);
  const c = el('button', 'centre-on-wall', centred ? t('Centred on the wall') : t('Centre on wall')) as HTMLButtonElement;
  c.type = 'button';
  c.disabled = centred;
  c.onclick = () => apply({ centre: true });
  const r = el('div', 'f');
  r.append(el('span', '', t('Position')), c);
  sec.append(r);
  return sec;
}
