// The garden's growing conditions (#1015): the zone, soil and wind of the plot, in House settings ▸ Place on map
// (site.climate), and the soil and moisture of a bed that is not as the rest, in its Properties. Each choice is one command and
// one undo step. The zone is what the owner reads on Riksförbundet Svensk Trädgård's map: it is not worked out from the
// position, and nothing is fetched.
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, textField, type Refusal } from './controls.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import type { SiteUi } from './panel-site.ts';
import { climateProblem, EXPOSURES, MOISTURES, SOILS, ZONE_MAP, ZONE_MAX, ZONE_MIN, type Exposure, type Moisture, type Soil } from '../core/climate.ts';
import { t } from './i18n.ts';

const soilWord = (s: Soil): string => ({ sand: t('Sandy soil'), loam: t('Loam (a mix)'), clay: t('Clay soil'), peat: t('Peat soil'), unknown: t('Not known') })[s];
const exposureWord = (e: Exposure): string => ({ sheltered: t('Sheltered|wind'), normal: t('Normal|wind'), windy: t('Windy') })[e];
const moistureWord = (m: Moisture): string => ({ dry: t('Dry|soil'), normal: t('Normal|soil'), moist: t('Moist|soil'), wet: t('Wet|soil') })[m];

/** A list whose first choice is nothing said; `pick` gets null for it. */
function choice(id: string, label: string, options: [string, string][], now: unknown, none: string, pick: (v: string | null) => void): HTMLSelectElement {
  const s = h('select', { id, 'aria-label': label }, h('option', { value: '' }, none), ...options.map(([v, text]) => h('option', { value: v }, text))) as HTMLSelectElement;
  s.value = now === undefined || now === null ? '' : String(now);
  s.onchange = () => pick(s.value || null);
  return s;
}

export function climateSection(ed: Editor): HTMLElement {
  const site = ed.raw?.site, now: Record<string, unknown> = site?.climate && typeof site.climate === 'object' ? site.climate : {};
  const set = (change: Record<string, unknown>): Refusal | undefined => editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'site.set', climate: change } as EditCommand]); }));
  const row = (label: string, id: string, ...nodes: Node[]) => h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'vals' }, ...nodes));
  const note = (...kids: (string | Node)[]) => h('div', { class: 'place-note' }, ...kids);
  const zones = Array.from({ length: ZONE_MAX - ZONE_MIN + 1 }, (_, i) => String(ZONE_MIN + i)).map((z): [string, string] => [z, t('Zone {n}', { n: z })]);
  const source = textField<string | null>({
    id: 'hs-climate-source', name: 'climate-source', label: t('Where the zone is from'), value: now.zone_source as string | undefined, placeholder: 'zonkartan.se',
    parse: (text) => { const v = text.trim() || null; return v && climateProblem('zone_source', v) ? { ok: false, message: t('A short text, at most 200 characters') } : { ok: true, value: v }; },
    commit: (v) => set({ zone_source: v }),
  });
  return h('div', { class: 'place-climate', 'data-climate': '' }, h('h5', {}, t('Growing conditions')),
    note(t('For what grows in the garden. A bed can have its own soil, in its Properties.')),
    row(t('Growing zone'), 'hs-climate-zone', choice('hs-climate-zone', t('Growing zone'), zones, now.zone, t('Not set|zone'), (v) => { set({ zone: v === null ? null : Number(v) }); })),
    note(t('Sweden\'s zones, 1 the mildest and 8 the harshest. Read yours on the zone map and choose it here:'), ' ', h('a', { href: ZONE_MAP, target: '_blank', rel: 'noopener noreferrer' }, new URL(ZONE_MAP).host)),
    row(t('Where the zone is from'), source.input.id, ...source.nodes),
    row(t('Soil in the garden'), 'hs-climate-soil', choice('hs-climate-soil', t('Soil in the garden'), SOILS.map((s) => [s, soilWord(s)]), now.soil, t('Not set|zone'), (v) => { set({ soil: v }); })),
    row(t('Wind in the garden'), 'hs-climate-exposure', choice('hs-climate-exposure', t('Wind in the garden'), EXPOSURES.map((e) => [e, exposureWord(e)]), now.exposure, t('Not set|zone'), (v) => { set({ exposure: v }); })));
}

/** A bed's own soil and moisture. */
export function bedGroundRows(ui: SiteUi, v: Record<string, unknown>, choose: (key: string, value: unknown) => void): HTMLElement[] {
  const plot = ui.ed.house?.site.climate?.soil;
  return [
    ui.row(t('Soil|garden'), choice('bed-soil', t('Soil|garden'), SOILS.map((s) => [s, soilWord(s)]), v.soil, plot ? t('As the plot: {soil}', { soil: soilWord(plot) }) : t('As the plot'), (x) => choose('soil', x))),
    ui.row(t('Moisture|soil'), choice('bed-moisture', t('Moisture|soil'), MOISTURES.filter((m) => m !== 'normal').map((m) => [m, moistureWord(m)]), v.moisture === 'normal' ? null : v.moisture, moistureWord('normal'), (x) => choose('moisture', x))),
  ];
}
