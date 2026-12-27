// The three studies the command line had first (#732, #756): heat loss per room, Wi-Fi, Zigbee and Thread reach on the
// plan, and cut and fill between two grounds. The sums are study-work.ts's; here is how they are shown. View only.
import { displayUnits, imperial, showLength, volText } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import { perAreaText, tempText, wText, type ElementType, type HeatEstimate } from '../core/heatloss.ts';
import { isSource, type RadioReport, type TechReport } from '../core/radio.ts';
import type { Tech } from '../core/radio-spec.ts';
import type { House, Site } from '../core/spec.ts';
import { signalColour, TECH_NAME } from '../export/radio-plan.ts';
import type { Editor } from './editor.ts';
import { msg, t, tn } from './i18n.ts';
import { inBrackets } from './shortcuts.ts';
import { boxOf, sheet } from './study-picture.ts';
import { runStudy, type StudyRun } from './study-run.ts';
import type { EarthMap, StudyAnswer, StudyAsk } from './study-work.ts';
import { said } from './study-words.ts';
import { el, houseNumber, StudyView, table } from './study-view.ts';
import { versionsFor } from './versions-store.ts';

const pct = (part: number, whole: number) => `${whole ? Math.round((100 * part) / whole) : 0} %`;

/** A study worked out beside the page: says so while it is, and what stopped it if something did. */
abstract class WorkedOut<K extends StudyAsk['kind']> extends StudyView {
  private run: StudyRun<K> | null = null;
  constructor(ed: Editor, id: string, title: string) { super(ed, id, title, 300); }

  protected work(ask: Extract<StudyAsk, { kind: K }>, then: (a: Extract<StudyAnswer, { kind: K }>) => void): void {
    this.run?.cancel();
    const run = this.run = runStudy(ask) as StudyRun<K>;
    this.card.setAttribute('aria-busy', 'true');
    if (this.card.hidden) this.fill([el('p', t('Working it out…'), 'muted')], []);
    run.done.then((a) => { if (this.run === run && this.shown) { this.card.removeAttribute('aria-busy'); then(a); } },
      (e) => { if (this.run === run && this.shown) this.failed(e); });
  }
  protected failed(e: unknown): void {
    this.clear();
    this.card.removeAttribute('aria-busy');
    this.fill([el('p', t('Could not work this out: {error}', { error: e instanceof Error ? e.message : String(e) }))], []);
  }
  protected override clear(): void { this.run?.cancel(); this.run = null; this.card.removeAttribute('aria-busy'); }
}

// --- heat loss --------------------------------------------------------------------------------------------------------

const LOSSES: Record<ElementType | 'ventilation', string> = { wall: msg('Walls'), window: msg('Windows'), door: msg('Doors'), roof: msg('Roof and ceiling'), floor: msg('Floor'), ventilation: msg('Ventilation') };

export class HeatStudy extends WorkedOut<'heat'> {
  constructor(ed: Editor) { super(ed, 'heat', t('Heat loss per room')); }
  protected key(house: House): string { return String(houseNumber(house)); }
  protected draw(house: House): void { this.work({ kind: 'heat', units: displayUnits(), house }, (a) => this.show(house, a.heat)); }

  private show(house: House, e: HeatEstimate): void {
    if (!e.rooms.length) {
      this.fill([el('p', t('No heated rooms yet. Draw the walls and the rooms, and each room gets its heat loss.'))], []);
      return;
    }
    const at = el('p', t('At {out} outdoors and {in} indoors. An estimate, not a design for the heating.', { out: tempText(e.outdoor), in: tempText(e.indoor) }), 'muted');
    const rate = imperial() ? 'W/ft²' : 'W/m²', bare = (w: number) => perAreaText(w).replace(` ${rate}`, ''), rows: Parameters<typeof table>[1] = [];
    const floors = [...new Set(e.rooms.map((r) => r.floor))];
    for (const f of floors) {
      if (floors.length > 1) rows.push({ cells: [house.floors.find((x) => x.id === f)?.name || f, '', ''], data: { floor: f } });
      for (const r of e.rooms) if (r.floor === f) rows.push({ cells: [r.name || r.key, wText(r.watts), bare(r.perArea)], data: { room: r.ref } });
    }
    rows.push({ cells: [t('Whole house'), wText(e.total.watts), bare(e.total.perArea)], total: true, data: { total: '' } });
    const parts = (Object.entries(e.byType) as [ElementType | 'ventilation', number][]).filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);
    const where = el('details', '', 'heat-parts');
    where.append(el('summary', t('Where the heat goes')), table([t('Part'), 'W', '%'], parts.map(([k, w]) => ({ cells: [t(LOSSES[k]), wText(w), pct(w, e.total.watts)], data: { part: k } }))));
    const out: Node[] = [at, table([t('Room'), 'W', rate], rows), where];
    if (e.unheated.length) out.push(el('p', t('Not heated: {names}.', { names: e.unheated.map((u) => u.name).join(', ') }), 'muted'));
    this.fill(out, [
      t('{n} air changes an hour. The ground and unheated rooms take {ground} and {unheated} of the difference in temperature.', { n: e.ach, ground: pct(e.groundFactor, 1), unheated: pct(e.unheatedFactor, 1) }),
      t('Left out: the slab between floors and thermal bridges.'),
      ...(e.unheated.some((u) => u.why === 'assumed from its name') ? [t('That a room is not heated is taken from its name.')] : []),
      ...(e.neighbourCeiling || e.neighbourFloor ? [t('No heat is lost to a heated neighbour above or below.')] : []),
      ...e.assumed.map(said),
      t('Temperatures and U-values of your own go under heat: in the house file.'),
    ]);
  }
}

// --- Wi-Fi, Zigbee and Thread -------------------------------------------------------------------------------------------

const INK = '#1b4f9c', BAD = '#d4231c';

export class RadioStudy extends WorkedOut<'radio'> {
  private tech: Tech | null = null;
  constructor(ed: Editor) { super(ed, 'radio', t('Wi-Fi, Zigbee and Thread reach')); }
  protected key(house: House): string {
    const { vp } = this.ed;
    return vp.mode === 'plan' && !vp.site && !vp.roof && house.floors[vp.floor] ? `${houseNumber(house)}/${vp.floor}` : '';
  }
  protected draw(house: House): void {
    const floor = house.floors[this.ed.vp.floor]!;
    this.work({ kind: 'radio', units: displayUnits(), house, floor: floor.id }, (a) => this.show(floor.id, a.radio));
  }
  protected override clear(): void { super.clear(); this.wipe(); }
  private wipe(): void { this.ed.overlay.set('radio', null); this.ed.overlay.clearLabels('radio:'); }

  private show(floor: string, report: RadioReport): void {
    this.wipe();
    // the technologies something here sends; one that only listens has nothing to draw
    const techs = report.techs.filter((x) => x.sources.length), rep = techs.find((x) => x.tech === this.tech) ?? techs[0];
    if (!rep) {
      this.fill([el('p', t('No radios are placed, so there is nothing to measure from. Place one with the Devices tool{key}: Device, then Access point, Router (Wi-Fi), Coordinator (Zigbee) or Border router (Thread).', { key: inBrackets('tool:devices') }))], []);
      return;
    }
    const label = el('label', t('Signal') + ' ', 'study-field'), pick = el('select');
    for (const x of techs) pick.append(new Option(TECH_NAME[x.tech], x.tech, false, x === rep));
    pick.onchange = () => { this.tech = pick.value as Tech; this.show(floor, report); this.card.querySelector('select')?.focus(); };
    label.append(pick);
    const on = rep.floors.find((f) => f.floor === floor), out: Node[] = [label];
    if (!on?.cellsTotal) out.push(el('p', t('No rooms on this floor to measure in.')));
    else {
      this.plan(floor, rep, report);
      const scale = el('div', '', 'study-scale'), low = rep.weak - 15, high = rep.weak + 30;
      scale.append(el('span', `${low} dBm`), el('i'), el('span', `${high} dBm`));
      (scale.children[1] as HTMLElement).style.background = `linear-gradient(90deg, ${[0, 1, 2, 3, 4, 5, 6].map((i) => signalColour(low + (45 * i) / 6, rep.weak)).join(', ')})`;
      out.push(scale, el('p', t('{pct} of this floor is weak: under {weak} dBm, marked ×.', { pct: pct(on.weakCells, on.cellsTotal), weak: rep.weak })),
        table([t('Room'), t('Average'), t('Lowest'), t('Weak')], on.rooms.map((r) => ({ data: { room: r.room }, cells: [r.name || r.room, r.mean.toFixed(1), r.worst.toFixed(1), `${Math.round(r.weakPct)} %`] }))));
    }
    const lost = (rep.mesh?.nodes ?? []).filter((n) => !n.ok), far = (rep.clients ?? []).filter((c) => !c.ok);
    const names = [...lost, ...far].map((n) => n.name ?? n.id);
    if (rep.mesh && !rep.mesh.root.length) out.push(el('p', rep.tech === 'zigbee' ? t('No Zigbee coordinator is placed, so no device can join.') : t('No Thread border router is placed, so no device can join.')));
    else if (names.length) out.push(el('p', t('Too weak a signal to: {names}.', { names: names.join(', ') })));
    const unplaced = report.skipped.filter((s) => s.includes('cannot place its radio')).length;
    if (unplaced) out.push(el('p', tn(unplaced, '{n} radio without a position is not counted.', '{n} radios without a position are not counted.')));
    out.push(el('p', t('An estimate: measure where it matters.'), 'muted'));
    this.fill(out, report.assumptions.map(said));
  }

  /** The squares by level, × where it is weak, the radios and the mesh's links on this floor: as `coverage --tech … --png` draws them. */
  private plan(floor: string, rep: TechReport, report: RadioReport): void {
    const f = rep.floors.find((x) => x.floor === floor)!, grid = f.grid ?? [], here = report.nodes.filter((n) => n.tech === rep.tech && n.floor === floor);
    if (!grid.length) return;
    const { g, X, Y, ppm, lay } = sheet(boxOf([...grid.map((c) => c.at), ...here.map((n) => n.at)], 1)), s = f.cell * ppm;
    g.globalAlpha = 0.75;
    for (const c of grid) { g.fillStyle = signalColour(c.dbm, rep.weak); g.fillRect(Math.round(X(c.at[0]) - s / 2), Math.round(Y(c.at[1]) - s / 2), Math.ceil(s), Math.ceil(s)); }
    g.globalAlpha = 1;
    g.strokeStyle = '#7a0000';
    g.lineWidth = Math.max(1, s * 0.07);
    g.beginPath();
    for (const c of grid) if (c.dbm < rep.weak) {
      const [x, y, r] = [X(c.at[0]), Y(c.at[1]), s * 0.18];
      g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x - r, y + r); g.lineTo(x + r, y - r);
    }
    g.stroke();
    const at = new Map(here.map((n) => [n.id, n])), bad = new Set((rep.mesh?.nodes ?? []).filter((n) => !n.ok).map((n) => n.id));
    g.strokeStyle = INK;
    g.lineWidth = Math.max(1.5, 0.05 * ppm);
    for (const m of rep.mesh?.nodes ?? []) {
      const a = at.get(m.id), b = m.parent ? at.get(m.parent) : undefined;
      if (!a || !b) continue;
      g.setLineDash(m.role === 'end_device' ? [0.12 * ppm, 0.08 * ppm] : []);
      g.beginPath(); g.moveTo(X(a.at[0]), Y(a.at[1])); g.lineTo(X(b.at[0]), Y(b.at[1])); g.stroke();
    }
    g.setLineDash([]);
    const z = this.ed.vp.floorZ() + 0.03;
    for (const n of here) {
      const col = bad.has(n.id) ? BAD : INK;
      g.beginPath();
      g.arc(X(n.at[0]), Y(n.at[1]), (n.role === 'router' || !isSource(n) ? 0.12 : 0.19) * ppm, 0, 7);
      g.fillStyle = isSource(n) ? col : '#fff'; g.strokeStyle = isSource(n) ? '#fff' : col;
      g.fill(); g.stroke();
      if (isSource(n)) this.ed.overlay.label(`radio:${n.id}`, n.name ?? n.id.split('#')[0]!, [n.at[0], n.at[1] + 0.45, z], { className: 'radio-source' });
    }
    lay(this.ed, 'radio', 0.95);
  }
}

// --- cut and fill -------------------------------------------------------------------------------------------------------

const CUT = '#b4510f', FILL = '#2866a8';
const ZONES: Record<string, string> = { terraces: msg('Terraces'), paving: msg('Paving'), decks: msg('Decks'), 'pools and water': msg('Pools and water'), beds: msg('Flower beds'), paths: msg('Paths and drives'), lawn: msg('Lawn'), rest: msg('The rest of the plot') };
interface Basis { id: string; name: string; site: () => Site | Promise<Site> }

const siteOf = (text: string): Site => HouseDocument.parse(text).house({ dir: '.' }).site;
/** The site without its flat pads: the ground before they were made. Null when it has none. */
export function withoutPads(site: Site): Site | null {
  const lines = site.terrain?.lines ?? [], rest = lines.filter((l) => !(l.flat && l.closed));
  return rest.length < lines.length ? { ...site, terrain: { ...site.terrain!, lines: rest } } : null;
}
const groundOf = (s: Site) => JSON.stringify([s.terrain ?? null, s.plot, s.grade, s.features ?? []]);

/** Thin diagonal lines, so that cut and fill are told apart without their colours. */
function hatch(on: CanvasRenderingContext2D): CanvasPattern {
  const c = document.createElement('canvas'), n = 14;
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#5e2700';
  g.lineWidth = 2;
  for (const o of [-n, 0, n]) { g.beginPath(); g.moveTo(o, n); g.lineTo(o + n, 0); g.stroke(); }
  return on.createPattern(c, 'repeat')!;
}

export class EarthStudy extends WorkedOut<'earth'> {
  private choice = '';
  private saved: { text: string; n: number; site: Site | null } | null = null;
  private versions: { of: unknown; list: Basis[] } = { of: null, list: [] };
  constructor(ed: Editor) { super(ed, 'earth', t('Cut and fill')); }

  /** The house as it was last saved or opened. */
  private base(): NonNullable<EarthStudy['saved']> | null {
    const text = this.ed.baseText;
    if (text === undefined) return null;
    if (this.saved?.text !== text) {
      let site: Site | null = null;
      try { site = siteOf(text); } catch { /* it had a mistake then: nothing to compare with */ }
      this.saved = { text, n: (this.saved?.n ?? 0) + 1, site };
    }
    return this.saved;
  }
  private bases(house: House): Basis[] {
    const { ed } = this, own = ed.house, out: Basis[] = [];
    if (ed.alternative) { if (own) out.push({ id: 'house', name: t('The house itself'), site: () => own.site }); }
    else { const s = this.base()?.site; if (s) out.push({ id: 'saved', name: t('The house as last saved'), site: () => s }); }
    const plain = withoutPads(house.site);
    if (plain) out.push({ id: 'pads', name: t('This ground without its flat areas'), site: () => plain });
    return ed.alternative ? out : [...out, ...this.versions.list];
  }
  protected key(house: House): string {
    const { vp } = this.ed;
    if (vp.mode !== 'plan' || !vp.site) return '';
    return `${houseNumber(house)}/${this.ed.alternative ? `a${this.ed.house ? houseNumber(this.ed.house) : ''}` : this.base()?.n ?? ''}`;
  }

  protected draw(house: House, key: string): void {
    this.earlier();
    const bases = this.bases(house), first = bases[0], pads = bases.find((b) => b.id === 'pads');
    const same = first && first !== pads && groundOf(first.site() as Site) === groundOf(house.site);
    const basis = bases.find((b) => b.id === this.choice) ?? (same && pads ? pads : first);
    if (!basis) { this.none(); return; }
    Promise.resolve().then(basis.site).then((from) => {
      if (this.shown !== key) return;
      if (!from.terrain && !house.site.terrain) { this.none(); return; }
      this.work({ kind: 'earth', units: displayUnits(), from, to: house.site }, (a) => this.show(bases, basis, a));
    }).catch((e) => { if (this.shown === key) this.failed(e); });
  }
  private none(): void {
    this.clear();
    this.fill([el('p', t('The plot has no heights, so there is no earth to move. Give it some with the Terrain tool, or under Slope of the plot in the House tab on the whole plot.'))], []);
  }
  /** The versions kept beside the house, asked for once per opened house. */
  private earlier(): void {
    const { source } = this.ed;
    if (this.versions.of === source) return;
    const mine = this.versions = { of: source, list: [] as Basis[] };
    if (!source) return;
    void (async () => {
      const at = await versionsFor(source);
      if (!('store' in at) || !at.store) return;
      const { store } = at, entries = (await store.list()).slice(0, 20);
      if (this.versions !== mine || !entries.length) return;
      mine.list = entries.map((v) => ({ id: `v:${v.id}`, name: [v.name, new Date(v.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · '),
        site: async () => siteOf((await store.load(v.id, this.ed.doc?.toString() ?? '')).text) }));
      this.again();
    })().catch(() => { /* none to be had: the other grounds stay */ });
  }
  protected override clear(): void { super.clear(); this.wipe(); }
  private wipe(): void { this.ed.overlay.set('earth', null); }

  private show(bases: Basis[], basis: Basis, { earth: r, map }: Extract<StudyAnswer, { kind: 'earth' }>): void {
    const label = el('label', t('Compared with') + ' ', 'study-field wide'), pick = el('select');
    for (const b of bases) pick.append(new Option(b.name, b.id, false, b === basis));
    pick.onchange = () => { this.choice = pick.value; this.again(); };
    label.append(pick);
    const out: Node[] = [label], vol = (v: number) => volText(v, 2);
    if (Math.max(r.cut, r.fill) < 0.005) {
      this.wipe();
      out.push(el('p', t('The two grounds are the same, so no earth is moved. Change the ground, or compare with something else.')));
      this.fill(out, []);
      return;
    }
    this.plan(map);
    const legend = el('div', '', 'study-legend');
    for (const [cls, text] of [['cut', t('Dug away')], ['fill', t('Filled up')]] as const) { const s = el('span'); s.append(el('i', '', cls), text); legend.append(s); }
    out.push(legend, table(['', t('Volume')], [
      { cells: [t('Cut: earth to dig away'), vol(r.cut)], data: { volume: 'cut' } }, { cells: [t('Fill: earth to add'), vol(r.fill)], data: { volume: 'fill' } },
      { cells: [r.haul.direction === 'import' ? t('Missing, to bring in') : t('Left over, to take away'), vol(Math.abs(r.haul.bank))], data: { volume: r.haul.direction }, total: true }]));
    if ((r.zones?.length ?? 0) > 1) {
      const by = el('details', '', 'earth-zones');
      by.append(el('summary', t('By part of the plot')), table(['', t('Cut|earth'), t('Fill|earth')], r.zones!.map((z) => ({ cells: [t(ZONES[z.name] ?? z.name), vol(z.cut), vol(z.fill)], data: { zone: z.name } }))));
      out.push(by);
    }
    out.push(el('p', t('An estimate from the ground as drawn, not a survey.'), 'muted'));
    this.fill(out, [
      t('The whole plot is counted, also under the house. Digging for a cellar or a foundation is not.'),
      t('Earth takes the same room dug up as in the ground. In truth loose earth takes more.'),
      t('Read on {step} squares, finer where the ground steps; the sums are within about {error}.', { step: showLength(r.resolution), error: vol(r.errorEstimate) }),
      ...(basis.id === 'pads' ? [t('Only the flat areas are taken away: retaining walls, paths and shaping by hand are in both grounds.')] : []),
    ]);
  }

  /** Where earth goes away (hatched) and where it comes, darker the more. */
  private plan(m: EarthMap): void {
    const { g, X, Y, ppm, lay } = sheet([m.x0, m.y0, m.x0 + m.nx * m.step, m.y0 + m.ny * m.step]), s = m.step * ppm;
    let most = 0.1;
    for (const v of m.rise) most = Math.max(most, Math.abs(v));
    const lines = hatch(g);
    for (let j = 0; j < m.ny; j++) for (let i = 0; i < m.nx; i++) {
      const v = m.rise[j * m.nx + i]!;
      if (Math.abs(v) < 0.01) continue;                       // under a centimetre: nothing to see
      g.globalAlpha = 0.3 + 0.6 * Math.min(1, Math.abs(v) / most);
      g.fillStyle = v < 0 ? CUT : FILL;
      const x = Math.floor(X(m.x0 + i * m.step)), y = Math.floor(Y(m.y0 + (j + 1) * m.step)), w = Math.ceil(s);
      g.fillRect(x, y, w, w);
      if (v >= 0) continue;
      g.globalAlpha = 0.8;
      g.fillStyle = lines;                                    // runs on from square to square
      g.fillRect(x, y, w, w);
    }
    g.globalAlpha = 1;
    lay(this.ed, 'earth', 0.85);
  }
}
