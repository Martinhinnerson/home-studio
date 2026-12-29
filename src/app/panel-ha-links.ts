// "Links to Home Assistant" in House settings (#289, #868), with one line on the House tab: the house's links that no
// longer match Home Assistant (src/ha/house-links.ts judges them), each with its repair, and one folded line about the
// devices that are not on the plan. Read when either is first shown, and again when the page is looked at after a while.
// Reads only: a repair changes the house file. Absent where the server has no Home Assistant, or none is set up.
import { buildGuide } from '../core/placement-guide.ts';
import { srcOf } from '../core/installs.ts';
import { houseLinks, type HouseLinks, type Known, type LinkRow } from '../ha/house-links.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';
import type { Editor } from './editor.ts';
import { elementName, elements, hooks, placeOf, showOne } from './find-select.ts';
import { haStatus, onHaEntities } from './ha-data.ts';
import { mountHaField } from './ha-picker.ts';
import { fetchFeatures } from './hosted.ts';
import { leaveHouseSettings, openHouseSettings } from './house-settings-ways.ts';
import { lang, t, tn } from './i18n.ts';
import { relink } from './links-logic.ts';
import { h } from './panel.ts';
import { collapsible } from './panel-layout.ts';

const AGAIN_MS = 60_000, RETRY_MS = 15_000, MOST = 12, MOST_DEVICES = 20;

interface Read { house: string; at: number; snapshot: HaSnapshotV1 | null; known: Known; skipped: string[] }
let read: Read | null = null, loading = '', choosing = '', watching = false;
let retry: ReturnType<typeof setTimeout> | undefined;
let offered: Promise<boolean> | null = null;
const houseOf = (ed: Editor) => `${ed.session}:${ed.source?.example ?? ''}`;
const shown = () => document.querySelector<HTMLElement>('.house-links');
const line = () => document.querySelector<HTMLElement>('.house-links-line');

const get = async (path: string): Promise<any> => { try { const r = await fetch(path, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };

async function load(ed: Editor): Promise<void> {
  const house = houseOf(ed);
  if (loading === house) return;
  loading = house;
  offered ??= fetchFeatures().then(async (r) => r.ok && (await r.json()).ha === true).catch(() => false);
  const name = encodeURIComponent(ed.source?.example ?? '');
  let next: Read | null = null;
  if (await offered && (await haStatus())?.configured) {
    const [links, skip] = await Promise.all([get(`api/ha/links?house=${name}`), name ? get(`api/place-guide/state?house=${name}`) : null]);
    next = { house, at: Date.now(), snapshot: links?.snapshot ?? null, known: links?.known ?? {}, skipped: skip?.skipped ?? [] };
  }
  if (loading !== house) return;                       // another house was opened meanwhile
  loading = '';
  if (houseOf(ed) !== house) return;
  read = next ?? { house, at: Date.now(), snapshot: null, known: {}, skipped: [] };
  configured = !!next;
  if (!choosing) redraw(ed);
  clearTimeout(retry);
  if (next && (!next.snapshot || next.snapshot.stale)) retry = setTimeout(() => { if (shown() || line()) void load(ed); }, RETRY_MS);
}
let configured = false;

/** Sent from the line in the House tab when the links have been read again. */
export const LINKS_READ = 'links-read';
/** Draws the section again where it stands, with the keyboard where it was. */
function redraw(ed: Editor): void {
  const told = line();
  if (told) {
    const now = linksLine(ed);
    told.replaceWith(now);
    now.dispatchEvent(new Event(LINKS_READ, { bubbles: true }));
  }
  const old = shown();
  if (!old) return;
  const active = old.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined;
  const next = linksSection(ed);
  old.replaceWith(next);
  if (active) next.querySelector<HTMLElement>(`[data-k="${CSS.escape(active)}"]`)?.focus();
}

function watch(ed: Editor): void {
  if (watching) return;
  watching = true;
  const again = () => { if ((shown() || line()) && document.visibilityState === 'visible' && read && Date.now() - read.at > AGAIN_MS) void load(ed); };
  addEventListener('focus', again);
  document.addEventListener('visibilitychange', again);
  onHaEntities(() => { if (shown() || line()) void load(ed); });       // other settings, or read again by hand
}

const whenText = (iso: string) => new Date(iso).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'medium', timeStyle: 'short' });

/** What is wrong, and how that is known. */
function words(r: LinkRow): [string, string] {
  const e = r.name && r.name !== r.entity ? `${r.name} (${r.entity})` : r.entity;
  switch (r.problem) {
    case 'own': return [t('{entity} is a sensor Home Studio makes itself, so the house is linked to its own output.', { entity: e }), t('The link is kept. Choose a sensor of your own for this, or unlink it.')];
    case 'renamed': return [t('{old} is now called {new} in Home Assistant.', { old: r.entity, new: r.to! }), t('It is the same entity: its lasting id in Home Assistant has not changed.')];
    case 'gone': return [t('{entity} is no longer in Home Assistant.', { entity: e }), r.registered ? t('It has been removed from Home Assistant\'s list of entities, and nothing there has its lasting id.') : t('Home Assistant has been running for hours without it.')];
    case 'off': return [t('{entity} is switched off in Home Assistant.', { entity: e }), t('It is marked as disabled in Home Assistant\'s list of entities.')];
    case 'unavailable': return [t('{entity} has been unavailable for a long time.', { entity: e }), t('Home Assistant has had no contact with it since {when}. Check the device first: the link works again when it is back.', { when: whenText(r.since!) })];
  }
}

function linkRow(ed: Editor, r: LinkRow, now: ReturnType<typeof elements>): HTMLElement {
  const places = r.paths.map((p) => {
    for (let n = p.length; n > 0; n--) { const src = srcOf(ed.raw, p.slice(0, n)), el = now?.els.find((e) => e.src === src); if (el) return el; }
    return undefined;
  });
  const el = places.find((e) => e !== undefined);
  const more = r.paths.length - 1;
  const where = [el && now ? placeOf(ed, now.els, el) : '', more ? tn(more, 'and in {n} more place', 'and in {n} more places') : ''].filter(Boolean).join(' · ');
  const name = el ? elementName(ed, el) : r.name ?? r.entity;
  const [what, how] = words(r);
  const text = [h('span', {}, h('strong', {}, name.charAt(0).toUpperCase() + name.slice(1)), where ? h('small', {}, where) : '', h('span', { class: 'link-what' }, what), h('small', {}, how))];
  const row = h('div', { class: 'link-row', 'data-link': r.entity, 'data-problem': r.problem });
  if (el) {
    const go = h('button', { type: 'button', 'data-k': `go:${r.entity}` }, ...text) as HTMLButtonElement;
    go.onclick = () => { leaveHouseSettings(); showOne(ed, el); };
    row.append(go);
  } else row.append(h('div', { class: 'link-text' }, ...text));

  const act = (label: string, k: string, run: () => void, primary = false) => {
    const b = h('button', { type: 'button', 'data-k': `${k}:${r.entity}`, ...(primary ? { class: 'primary' } : {}) }, label) as HTMLButtonElement;
    b.onclick = run;
    return b;
  };
  const repair = (to: string | null) => {
    choosing = '';
    const fine = !ed.error;
    const ok = ed.edit((d) => {
      relink(d, r.entity, to);
      if (fine) d.house({ dir: '.' });                  // a thing that cannot be without its entity keeps it: the edit is refused
    });
    if (ok) ed.toast(to ? t('Linked to {entity}.', { entity: to }) : t('Unlinked. The thing itself is still in the house.'));
    redraw(ed);
    if (ok) shown()?.querySelector<HTMLElement>('button')?.focus();
  };
  if (choosing === r.entity) {
    const input = h('input', { type: 'text', id: 'link-choose', 'aria-label': t('New entity'), 'data-k': `input:${r.entity}` }) as HTMLInputElement;
    const stop = () => { choosing = ''; redraw(ed); shown()?.querySelector<HTMLElement>(`[data-k="${CSS.escape(`choose:${r.entity}`)}"]`)?.focus(); };
    mountHaField(input, () => ed.raw, r.paths[0]!);
    input.onchange = () => {
      const to = input.value.trim();
      if (!to || !input.checkValidity()) return;
      if (to === r.entity) stop(); else repair(to);
    };
    input.onkeydown = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); stop(); } };
    row.append(h('div', { class: 'link-acts' }, input, act(t('Cancel'), 'cancel', stop)));
    return row;
  }
  row.append(h('div', { class: 'link-acts' },
    r.problem === 'renamed' ? act(t('Link to the new name'), 'rename', () => repair(r.to!), true) : '',
    act(t('Choose another…'), 'choose', () => { choosing = r.entity; redraw(ed); document.getElementById('link-choose')?.focus(); }),
    act(t('Unlink'), 'unlink', () => repair(null))));
  return row;
}

/** Home Assistant's devices that are not on the plan: one folded line. The list with the placing is in the Devices tool. */
function unplaced(ed: Editor, r: Read): HTMLElement | null {
  const waiting = buildGuide(ed.raw, r.snapshot!, { skipped: new Set(r.skipped) }).queue;
  if (!waiting.length) return null;
  const box = collapsible(h('details', { class: 'link-new' }) as HTMLDetailsElement, 'ha-unplaced');
  const place = h('button', { type: 'button', 'data-k': 'place' }, t('Place devices…')) as HTMLButtonElement;
  place.onclick = () => {
    leaveHouseSettings();
    hooks.setTool('devices');
    const open = document.querySelector<HTMLButtonElement>('.place-guide-open');
    if (open?.getAttribute('aria-expanded') === 'false') open.click();
  };
  box.append(h('summary', {}, tn(waiting.length, '{n} device in Home Assistant is not on the plan', '{n} devices in Home Assistant are not on the plan')),
    h('div', { class: 'sub' }, waiting.slice(0, MOST_DEVICES).map((d) => d.name).join(', ') + (waiting.length > MOST_DEVICES ? ' …' : '')), place);
  return box;
}

/** The House tab's one line about them, when some need a look; a hidden mark otherwise. It leads to the section. */
export function linksLine(ed: Editor): HTMLElement {
  watch(ed);
  if (ed.raw && read?.house !== houseOf(ed)) void load(ed);
  else if (read && Date.now() - read.at > AGAIN_MS) void load(ed);
  const n = ed.raw && read?.house === houseOf(ed) && configured ? houseLinks(ed.raw, read.snapshot, read.known, Date.now()).rows.length : 0;
  const el = h('div', { class: 'house-links-line', ...(n ? {} : { hidden: '' }) });
  if (n) {
    const go = h('button', { type: 'button', 'data-act': 'ha-links' }, tn(n, '{n} link to Home Assistant needs a look ›', '{n} links to Home Assistant need a look ›')) as HTMLButtonElement;
    go.onclick = () => openHouseSettings('ha-links');
    el.append(go);
  }
  return el;
}

/** The section, or a hidden mark where it would be: nothing to say, no Home Assistant, or not read yet. */
export function linksSection(ed: Editor): HTMLElement {
  watch(ed);
  const none = () => h('section', { class: 'house-links', 'data-settings': 'ha-links', hidden: '' });
  if (!ed.raw) return none();
  if (read?.house !== houseOf(ed)) { choosing = ''; void load(ed); return none(); }
  if (Date.now() - read.at > AGAIN_MS) void load(ed);
  if (!configured) return none();
  const links: HouseLinks = houseLinks(ed.raw, read.snapshot, read.known, Date.now());
  const n = links.rows.length, title = t('Links to Home Assistant');
  const sec = h('section', { class: 'room-list house-checks house-links', 'aria-label': title, 'data-state': links.state, 'data-settings': 'ha-links', tabindex: '-1' });
  sec.append(h('h4', {}, n ? `${title} · ${n}` : title));
  const say = (text: string) => sec.append(h('div', { class: 'sub' }, text));
  if (links.state === 'offline') {
    if (!links.linked) return none();
    say(t('No contact with Home Assistant right now. The links are left as they are, and checked when it is back.'));
    return sec;
  }
  if (links.state === 'elsewhere') say(t('None of the entities this house links to are in the connected Home Assistant. Is it the right one?'));
  if (links.state === 'partial') say(t('Home Assistant did not give its list of entities, so renamed and removed ones are not found.'));
  if (!links.rows.some((r) => r.entity === choosing)) choosing = '';
  const now = n ? elements(ed) : null;
  for (const r of links.rows.slice(0, MOST)) sec.append(linkRow(ed, r, now));
  if (n > MOST) say(t('and {n} more', { n: n - MOST }));
  const more = links.state === 'checked' ? unplaced(ed, read) : null;
  if (more) sec.append(more);
  return n || more || links.state !== 'checked' ? sec : none();
}
