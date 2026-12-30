// Studies: the real Zigbee links (#968), beside their estimate (study-estimates.ts). A map the person saved in
// Zigbee2MQTT or from ZHA is read and drawn between the devices' places; nothing here starts a scan. View only.
import { mapAge, OLD_MAP_DAYS, placeByHand, MeshFileError, type MeshLink, type MeshMap, type MeshQuality, type Unplaced } from '../core/mesh.ts';
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { bringInMesh, meshOf, meshView, onMesh, setMesh, type MeshView } from './mesh-data.ts';
import { boxOf, sheet } from './study-picture.ts';
import { button, el, houseNumber, StudyView, table } from './study-view.ts';

const INK = '#1b4f9c';
/** Width and dashes in metres. A poor link is thin, dashed and red: three signs, so that none has to be the colour. */
const LOOK: Record<MeshQuality, { colour: string; width: number; dash: number[] }> = {
  good: { colour: '#1f8f4a', width: 0.11, dash: [] }, fair: { colour: '#c77700', width: 0.07, dash: [0.5, 0.12] }, poor: { colour: '#d4231c', width: 0.04, dash: [0.16, 0.14] },
};
export const qualityWord = (q: MeshQuality): string => (q === 'good' ? t('good|link') : q === 'fair' ? t('fair|link') : t('weak|link'));

/** "Radio map from 12 days ago" */
export function ageText(map: MeshMap, now = Date.now()): string {
  const { n, unit } = mapAge(map, now);
  return unit === 'day' ? tn(n, 'Radio map from {n} day ago', 'Radio map from {n} days ago') : unit === 'hour' ? tn(n, 'Radio map from {n} hour ago', 'Radio map from {n} hours ago')
    : n ? tn(n, 'Radio map from {n} minute ago', 'Radio map from {n} minutes ago') : t('Radio map from just now');
}
function fileWords(e: unknown): string {
  switch (e instanceof MeshFileError ? e.code : '') {
    case 'size': case 'many': return t('The file is too large to be a radio map.');
    case 'picture': return t('This is a drawing of the map, not its data. Ask Zigbee2MQTT for the type raw.');
    case 'empty': return t('There are no devices in the file.');
    case 'no-links': return t('The file lists devices but no links between them. In ZHA, let it look at the network first.');
    case 'failed': return t('Zigbee2MQTT answered with an error instead of a map. Ask for it again.');
    default: return t('The file is not a radio map. It takes Zigbee2MQTT’s network map of the type raw, or ZHA’s answer to zha/devices, as a .json file.');
  }
}
/** The lines' looks, for a card or a panel. */
export function meshLegend(): HTMLElement {
  const out = el('div', '', 'study-legend mesh-legend');
  for (const q of ['good', 'fair', 'poor'] as const) { const s = el('span'); s.append(el('i', '', q), qualityWord(q)); out.append(s); }
  return out;
}

export class MeshStudy extends StudyView {
  private every = false;
  private problem = '';
  private version = 0;
  constructor(ed: Editor) {
    super(ed, 'mesh', t('Zigbee links, as reported'));
    onMesh(() => { this.version++; this.update(); ed.vp.requestRender(); });
  }
  protected key(house: House): string {
    const { vp } = this.ed;
    if (vp.mode !== 'plan' || vp.site || vp.roof || !house.floors[vp.floor]) return '';
    const { ready, version } = meshOf(this.ed);
    return `${houseNumber(house)}/${vp.floor}/${version}/${this.version}/${ready}`;
  }
  protected override clear(): void { this.ed.overlay.set('mesh', null); this.ed.overlay.clearLabels('mesh:'); }

  protected draw(house: House): void {
    this.clear();
    const { ready, kept } = meshOf(this.ed), view = meshView(this.ed, house), wrong = this.problem ? [el('p', this.problem, 'mesh-problem')] : [];
    wrong[0]?.setAttribute('role', 'alert');
    if (!view) {
      if (!ready) { this.fill([el('p', t('Reading…'), 'muted')], []); return; }
      this.fill([...wrong, el('p', t('Save a map of the network and bring it in here, and the plan shows which router each device talks through and how well.')), this.actions(false),
        el('p', t('Zigbee2MQTT: ask for the network map of the type raw over MQTT (zigbee2mqtt/bridge/request/networkmap) and save the answer as a .json file. The network is slow for a minute or two meanwhile.'), 'muted'),
        el('p', t('ZHA: save Home Assistant’s answer to the websocket command zha/devices.'), 'muted'),
        el('p', t('Home Studio never starts a scan itself.'), 'muted')], []);
      return;
    }
    const { map, report, where } = view, floor = house.floors[this.ed.vp.floor]!, name = new Map(map.nodes.map((n) => [n.ieee, n.name])), { n: age, unit } = mapAge(map, Date.now());
    this.plan(view, floor.id, house);
    const taken = el('p', '', 'mesh-age');
    taken.append(el('strong', ageText(map)), ` · ${map.source === 'zha' ? 'ZHA' : 'Zigbee2MQTT'}`);
    taken.title = new Date(map.taken).toLocaleString();
    const out: Node[] = [...wrong, taken];
    if (unit === 'day' && age > OLD_MAP_DAYS) out.push(el('p', t('It is old: devices may talk through others by now.')));
    if (!kept) out.push(el('p', t('Kept until this page is closed: there is no local server to keep it beside the house.'), 'muted'));
    out.push(meshLegend());
    const all = el('label', '', 'mesh-all'), box = el('input');
    box.type = 'checkbox'; box.checked = this.every;
    box.onchange = () => { this.every = box.checked; this.again(); this.card.querySelector<HTMLInputElement>('.mesh-all input')?.focus(); };
    all.append(box, ` ${t('Show every link that was heard')}`);
    out.push(all);
    if (!report.coordinator) out.push(el('p', t('The map names no coordinator, so no ways can be told.')));

    const ways = report.ways.filter((w) => w.ieee !== report.coordinator), order = (w: typeof ways[number]) => (w.weak === 'own' ? 0 : w.weak ? 1 : w.via ? 2 : 3);
    const weak = ways.filter((w) => w.weak === 'own');
    if (weak.length) out.push(el('p', `⚠ ${t('Only a weak way in: {names}.', { names: weak.map((w) => name.get(w.ieee)).join(', ') })}`, 'mesh-weak'));
    if (report.coordinator) out.push(table([t('Device'), t('Through'), t('Link')], [...ways].sort((a, b) => order(a) - order(b) || (a.link?.lqi ?? 0) - (b.link?.lqi ?? 0)).map((w) => ({
      data: { node: w.ieee, ...(w.weak ? { weak: w.weak } : {}) },
      cells: [name.get(w.ieee)!, w.via ? name.get(w.via)! : t('not in the map'), w.link ? `${w.link.lqi} ${qualityWord(w.link.quality)}${w.weak === 'further' ? ' ⚠' : ''}` : ''],
    }))));
    if (ways.some((w) => w.weak === 'further')) out.push(el('p', t('⚠ beside a link that is not weak: a later link on its way is.'), 'muted'));
    if (report.cuts.length) {
      const about = el('details', '', 'mesh-cuts'), list = el('ul');
      about.append(el('summary', t('If one stops')), list);
      for (const c of report.cuts) {
        const li = el('li');
        li.append(el('strong', name.get(c.ieee)!), ': ', [c.routers.length ? t('{names} cut off', { names: c.routers.map((x) => name.get(x)).join(', ') }) : '', c.devices.length ? t('{names} must find another router', { names: c.devices.map((x) => name.get(x)).join(', ') }) : ''].filter(Boolean).join('; '));
        list.append(li);
      }
      out.push(about);
    }
    if (where.unplaced.length) out.push(this.unplaced(map, where.unplaced));
    const hand = [...where.placed].filter(([, p]) => p.by === 'hand');
    if (hand.length) {
      const about = el('details'), list = el('ul', '', 'mesh-unplaced');
      about.append(el('summary', t('Placed by you')), list);
      for (const [ieee, p] of hand) { const li = el('li', t('{device} is {thing}', { device: name.get(ieee)!, thing: p.name })); li.append(' ', button(t('Take back'), () => void this.keep(placeByHand(map, ieee, null)))); list.append(li); }
      out.push(about);
    }
    out.push(this.actions(true));
    this.fill(out, [
      t('A device is placed where the house has something bound to one of its entities in Home Assistant. A name alone is only offered.'),
      t('Two routers each say how well they hear the other. The weaker of the two is shown.'),
      t('Weak is a link quality of {weak} or less, good is over {good}, of 255. Makers count it differently.', { weak: 40, good: 100 }),
      report.ways.some((w) => w.told) ? t('The ways are the devices’ own, from their route tables, where they are in the map.') : t('Battery devices name their router. The ways between routers are worked out from the links: Zigbee may choose others.'),
      { devices: t('The map’s age is when a device in it was last heard.'), file: t('The map’s age is the date of the file.'), import: t('The map does not say when it was made: its age is from when it was brought in.') }[map.taken_from],
      ...(map.dropped ? [t('Left out: {n} rows that are broken or name a device that is not in the list.', { n: map.dropped.nodes + map.dropped.links })] : []),
      t('It is kept beside the house, not in it, and left out when the house is shared or published: it has the devices’ addresses and names.'),
    ]);
  }

  private unplaced(map: MeshMap, all: Unplaced[]): HTMLElement {
    const about = el('details', '', 'mesh-places'), list = el('ul', '', 'mesh-unplaced');
    about.open = true;
    about.append(el('summary', tn(all.length, '{n} device is not placed', '{n} devices are not placed')), list);
    for (const u of all) {
      const li = el('li'), why = { unknown: t('its entities in Home Assistant are not known'), unbound: t('nothing in the house is bound to it'), room: t('only known to be in {room}', { room: u.room ?? '' }), several: t('bound to things in different places') }[u.why];
      li.dataset.node = u.ieee;
      li.append(el('strong', u.name), el('small', why));
      for (const o of u.offers) li.append(button(t('It is {name}', { name: o.name }), () => void this.keep(placeByHand(map, u.ieee, o.id))));
      list.append(li);
    }
    return about;
  }

  private async keep(map: MeshMap | null): Promise<void> {
    this.problem = '';
    if (!await setMesh(this.ed, map)) this.ed.toast(t('The radio map could not be kept beside the house.'));
    this.card.focus({ preventScroll: true });
  }

  private actions(has: boolean): HTMLElement {
    const out = el('div', '', 'actions'), pick = button(has ? t('Bring in a newer map…') : t('Bring in a radio map…'), () => this.pick());
    pick.dataset.mesh = 'import';
    out.append(pick);
    if (has) { const off = button(t('Remove the map'), () => void this.keep(null)); off.dataset.mesh = 'remove'; out.append(off); }
    return out;
  }
  private pick(): void {
    const input = el('input');
    input.type = 'file'; input.id = 'mesh-file'; input.accept = '.json,application/json'; input.hidden = true;
    input.addEventListener('cancel', () => input.remove());
    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      this.problem = '';
      try { if (!await bringInMesh(this.ed, file)) this.ed.toast(t('The radio map could not be kept beside the house.')); }
      catch (e) { this.problem = fileWords(e); this.version++; this.update(); }
    };
    document.body.append(input);     // in the page, so that a test can give it a file
    input.click();
  }

  /** The links between the devices' places. One end on another floor: the line goes to where that is, and says which. */
  private plan({ map, report, where }: MeshView, floor: string, house: House): void {
    const node = new Map(map.nodes.map((n) => [n.ieee, n])), ways = new Map(report.ways.map((w) => [w.ieee, w])), here = (x: string) => where.placed.get(x)?.floor === floor;
    const used = new Set(report.ways.filter((w) => w.via).map((w) => w.link!));
    const lines = report.links.filter((l) => (this.every || used.has(l)) && where.placed.has(l.a) && where.placed.has(l.b) && (here(l.a) || here(l.b)));
    const shown = new Set([...where.placed.keys()].filter(here));
    for (const l of lines) { shown.add(l.a); shown.add(l.b); }
    if (!shown.size) return;
    const at = (x: string) => where.placed.get(x)!.at, { g, X, Y, ppm, lay } = sheet(boxOf([...shown].map(at), 1));
    const line = (l: MeshLink, colour: string, width: number, dash: number[]) => {
      g.strokeStyle = colour; g.lineWidth = Math.max(1.5, width * ppm); g.setLineDash(dash.map((d) => d * ppm));
      g.beginPath(); g.moveTo(X(at(l.a)[0]), Y(at(l.a)[1])); g.lineTo(X(at(l.b)[0]), Y(at(l.b)[1])); g.stroke();
    };
    // the ways last, over the other links
    for (const l of [...lines].sort((a, b) => Number(used.has(a)) - Number(used.has(b)))) {
      const look = LOOK[l.quality], way = used.has(l);
      g.globalAlpha = way ? 1 : 0.45;
      if (way) line(l, '#fff', look.width + 0.05, []);
      line(l, look.colour, way ? look.width : look.width * 0.6, look.dash);
    }
    g.globalAlpha = 1;
    g.setLineDash([]);
    const z = this.ed.vp.floorZ() + 0.03;
    for (const x of shown) {
      const n = node.get(x)!, [px, py] = at(x), r = (n.role === 'coordinator' ? 0.19 : n.role === 'router' ? 0.15 : 0.1) * ppm, own = here(x), weak = !!ways.get(x)?.weak;
      g.beginPath();
      if (n.role === 'coordinator') g.rect(X(px) - r, Y(py) - r, 2 * r, 2 * r); else g.arc(X(px), Y(py), r, 0, 7);
      const full = own && n.role !== 'end_device' && n.role !== 'unknown', ink = weak ? LOOK.poor.colour : INK;
      g.fillStyle = full ? ink : '#fff'; g.strokeStyle = full ? '#fff' : ink; g.lineWidth = Math.max(1.5, 0.04 * ppm);
      g.fill(); g.stroke();
      if (own && !weak && !full) continue;               // a battery device in order: its own symbol is there already
      const level = own ? '' : `${house.floors.find((f) => f.id === where.placed.get(x)!.floor)?.name ?? t('Outdoors')}: `;
      this.ed.overlay.label(`mesh:${x}`, `${weak && own ? '⚠ ' : ''}${level}${n.name}`, [px, py + 0.4, z], { className: `radio-source${weak && own ? ' mesh-weak' : ''}${own ? '' : ' mesh-elsewhere'}` });
    }
    lay(this.ed, 'mesh', 1);
  }
}
