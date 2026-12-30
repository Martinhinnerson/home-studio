// "Check the house" in Studies (#827, #868): the house against its design rules, run when asked and never by an edit, a
// drag or a save. The results stay on their card, by rule, until the next check, with a mark each on the plan; one can be left
// out from now on. The rules are changed in design-rules.ts. The check is core/rule-check.ts.
import { Box3, Group, Vector3 } from 'three';
import { houseIgnore } from '../core/inspect/index.ts';
import type { Finding } from '../core/inspect/types.ts';
import { checkRules, type Violation } from '../core/rule-check.ts';
import type { RuleId } from '../core/rules.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { openDesignRules } from './design-rules.ts';
import type { Editor, Selection } from './editor.ts';
import { floorName, hooks } from './find-select.ts';
import { RULE_NAMES, resultWords } from './house-check-words.ts';
import { t, tn } from './i18n.ts';
import { polyline } from './overlay.ts';
import { StudyView } from './study-view.ts';
import { h } from './panel.ts';
import { doubtHeard, startAlignRobot } from './align-robot-open.ts';
import { byRef } from './selection-actions.ts';
import { bringBack } from './part-states-ui.ts';
import { refOf } from './selection-set.ts';
import { docHouse } from './tool-roof.ts';
import { CHECK_EVENT, refuseBreaks, setRefuseBreaks } from './work-hints.ts';

interface Row { v: Violation; words: string; where: string }
interface Result { session: number; revision: number; rows: Row[]; aside: (Row & { by: string })[]; run: number }
/** What main.ts does for it: show a thing where it is, open a section of the settings. */
export interface CheckDeps { show: (s: Selection) => void; section: (id: string) => void }

const RED = '#c62828', AMBER = '#c77700', MOST = 12;
let result: Result | null = null, busy = false, marks = true, current = '', runs = 0, deps: CheckDeps | null = null;
let more = new Set<string>();
let changed: () => void = () => {};

const now = (ed: Editor): Result | null => (result?.session === ed.session ? result : null);
/** How many things the last check found; null when this house has not been checked. */
export const checkCount = (ed: Editor): number | null => now(ed)?.rows.length ?? null;
/** The house has changed since it was checked. */
export const checkStale = (ed: Editor): boolean => { const r = now(ed); return !!r && r.revision !== ed.revision; };

/** Run the check. False: there is no house to check, or it cannot be read. */
export async function checkHouse(ed: Editor): Promise<boolean> {
  if (busy || !ed.doc) return false;
  busy = true;
  changed();
  await new Promise((r) => setTimeout(r, 30));       // the button says so before the work starts
  try {
    const house = docHouse(ed);
    if (!house) { ed.toast(t('The house cannot be read. Fix or undo the last change first.')); return false; }
    const r = checkRules(house, houseIgnore(ed.raw), ed.doc, (id) => doubtHeard(ed, id)), say = resultWords(ed, house);
    const row = (v: Violation): Row => ({ v, words: say(v), where: floorName(ed, v.floor) });
    result = { session: ed.session, revision: ed.revision, rows: r.list.map(row), aside: r.aside.map((x) => ({ ...row(x.violation), by: x.by })), run: ++runs };
    current = '';
    more = new Set();
    return true;
  } catch (e) { console.warn('the check failed:', e); ed.toast(t('The check could not be finished: {why}', { why: (e as Error).message })); return false; } finally { busy = false; changed(); }
}

/** What a click selects: of what the garden has in the way (of a door, a gate or a path), the thing to move. */
const target = (f: Finding): string => (/:(garden|gate:\d+)$/.test(f.key) ? f.ids[1] ?? f.ref : f.ref);

function showRow(ed: Editor, { v }: Row): void {
  current = v.key;
  const a = v.about;
  if (a.kind === 'limit') return void deps?.section('plot:limits');
  if (a.kind === 'setback') return void deps?.section('plot:line');
  if (v.rule === 'floor-overlap') { hooks.goTo(v.floor); return changed(); }
  if (a.kind === 'within' && a.issue.code === 'out') {
    const [x0, y0, x1, y1] = v.box!;
    hooks.goTo(v.floor);
    ed.vp.frame(new Box3(new Vector3(x0 - 4, y0 - 4, ed.vp.floorZ()), new Vector3(x1 + 4, y1 + 4, ed.vp.floorZ() + 1)));
    return changed();
  }
  const f = a.kind === 'finding' ? a.finding : null;
  const s = byRef(ed, f ? target(f) : v.ref) ?? (f?.uids?.[0] ? ed.selectionFrom({ uid: f.uids[0] }) : null) ?? (v.place ? ed.selectionFrom({ src: v.place }) : null);
  if (!s) return ed.toast(t('That is no longer in the house.'));
  const back = bringBack(ed, refOf(s));      // of today's house, or of the planned one: that one is shown (#935)
  if (back) ed.toast(back);
  deps?.show(s);
  if (v.box) {                 // with what is round it, to see what is in the way
    const [x0, y0, x1, y1] = v.box, z = ed.vp.site ? ed.house?.site.grade ?? 0 : ed.vp.floorZ();
    ed.vp.frame(new Box3(new Vector3(x0 - 1.5, y0 - 1.5, z), new Vector3(x1 + 1.5, y1 + 1.5, z + 1)));
  }
  changed();
}

/** An edit of the ignore list alone does not make the results old: they move between the two lists. */
function leaveOut(ed: Editor, entry: string, on: boolean): void {
  const r = now(ed)!, fresh = r.revision === ed.revision;
  if (!ed.edit((d) => { applyCommands(d, [{ op: 'inspect.ignore', key: entry, on } as EditCommand]); })) return;
  if (on) {
    r.aside.push(...r.rows.filter((x) => x.v.key === entry).map((x) => ({ ...x, by: entry })));
    r.rows = r.rows.filter((x) => x.v.key !== entry);
  } else {
    r.rows.push(...r.aside.filter((x) => x.by === entry).map(({ by: _, ...x }) => x));
    r.aside = r.aside.filter((x) => x.by !== entry);
  }
  if (fresh) r.revision = ed.revision;
  r.run = ++runs;
  changed();
}

const button = (label: string, act: string, run: () => void, cls = ''): HTMLButtonElement => {
  const b = h('button', { type: 'button', 'data-act': act, ...(cls ? { class: cls } : {}) }, label) as HTMLButtonElement;
  b.onclick = run;
  return b;
};

/** What the card shows: the buttons, what was found and what was left out. */
function checkResults(ed: Editor): HTMLElement {
  const sec = h('div', { class: 'room-list house-check' });
  const r = now(ed);
  const go = button(busy ? t('Checking…') : r ? t('Check again') : t('Check the house'), 'check-house', () => void checkHouse(ed), 'primary');
  go.disabled = busy;
  sec.append(h('div', { class: 'actions' }, go, button(t('Design rules…'), 'design-rules', () => openRules(ed))));
  const say = h('p', { class: 'sub', role: 'status' });
  sec.append(say);
  if (!r) { say.textContent = t('Goes through the house by its design rules. It runs only when you ask.'); return sec; }
  const errors = r.rows.filter((x) => x.v.level === 'error').length, warnings = r.rows.length - errors;
  const said = r.rows.length ? [errors ? tn(errors, '{n} error', '{n} errors') : '', warnings ? tn(warnings, '{n} warning', '{n} warnings') : ''].filter(Boolean).join(', ') : t('Nothing found.');
  say.textContent = checkStale(ed) ? `${said} · ${t('The house has changed since.')}` : said;
  if (checkStale(ed)) sec.dataset.stale = '';

  if (r.rows.length) {
    const box = h('input', { type: 'checkbox', name: 'check-marks' }) as HTMLInputElement;
    box.checked = marks;
    box.onchange = () => { marks = box.checked; draw(ed); };
    sec.append(h('label', { class: 'check' }, box, ' ' + t('Mark them on the plan')));
  }
  const rules = new Map<string, Row[]>();
  for (const x of r.rows) rules.set(x.v.rule, [...(rules.get(x.v.rule) ?? []), x]);
  for (const [rule, rows] of rules) {
    const part = h('div', { class: 'check-rule', 'data-rule': rule, 'data-level': rows[0]!.v.level },
      h('h5', {}, h('span', { class: 'check-dot', 'aria-hidden': 'true' }), `${t(RULE_NAMES[rule as RuleId].name)} · ${rows.length}`));
    for (const x of more.has(rule) ? rows : rows.slice(0, MOST)) {
      const b = h('button', { type: 'button', 'data-check': x.v.key, ...(x.v.key === current ? { 'aria-current': 'true' } : {}) }, h('span', {}, x.words, h('small', {}, x.where))) as HTMLButtonElement;
      b.onclick = () => showRow(ed, x);
      const off = h('button', { type: 'button', class: 'check-off', title: t('Leave this out from now on'), 'aria-label': t('Leave this out from now on') }, '×') as HTMLButtonElement;
      off.onclick = () => leaveOut(ed, x.v.key, true);
      part.append(h('div', { class: 'check-row' }, b, off));
      if (x.v.about.kind === 'house' && x.v.about.check.code === 'robot-place' && x.v.about.check.why !== 'geo' && x.v.about.check.doubt !== 'which') part.append(button(t('Line up the robot\'s map…'), 'align-robot', () => startAlignRobot(ed, x.v.ref)));   // #953
    }
    if (rows.length > MOST && !more.has(rule)) part.append(button(t('Show {n} more', { n: rows.length - MOST }), 'check-more', () => { more.add(rule); changed(); }));
    sec.append(part);
  }
  if (r.aside.length) {
    const fold = h('details', { class: 'check-aside' }, h('summary', {}, t('Left out · {n}', { n: r.aside.length })));
    for (const x of r.aside) fold.append(h('div', { class: 'check-row' }, h('span', {}, x.words, h('small', {}, x.where)), button(t('Bring back'), 'check-back', () => leaveOut(ed, x.by, false))));
    sec.append(fold);
  }
  return sec;
}

let study: CheckStudy | null = null;
/** The card (#868): on at every level and in every view, beside whatever is selected. Off: its marks go too. */
export class CheckStudy extends StudyView {
  /** who asked for the check: a command or a link takes the keyboard to the card, a row of the list only when it is nowhere else */
  private for: '' | 'row' | 'command' = '';
  constructor(ed: Editor) { super(ed, 'checks', t('Check the house')); study = this; }
  override set(on: boolean): void { this.for = on ? 'row' : ''; super.set(on); }
  override byCommand(): void { if (this.on) this.for = 'command'; }
  protected key(): string { return this.ed.alternative || !this.ed.doc ? '' : [this.ed.session, busy, checkStale(this.ed), now(this.ed)?.run ?? 0, current, [...more].join()].join('|'); }
  protected override clear(): void { draw(this.ed); }
  protected draw(): void {
    const at = document.activeElement as HTMLElement | null, { act, check } = this.card.contains(at) ? at!.dataset : {} as DOMStringMap;
    const aside = !!this.card.querySelector<HTMLDetailsElement>('.check-aside')?.open;
    this.fill([checkResults(this.ed)], [t('Geometric checks only: not building regulations or structural advice.')]);
    const fold = this.card.querySelector<HTMLDetailsElement>('.check-aside');
    if (fold) fold.open = aside;
    draw(this.ed);
    // the keyboard stays where it was; a check asked for from the list or by a command takes it to the card
    const to = [...this.card.querySelectorAll<HTMLElement>('[data-act], [data-check]')].find((x) => (act && x.dataset.act === act) || (check && x.dataset.check === check));
    if (to) to.focus({ preventScroll: true });
    if (busy || !this.for) return;
    const asked = this.for;
    this.for = '';
    if (asked === 'command' || document.activeElement === document.body) this.card.querySelector<HTMLElement>('[data-act=check-house]')?.focus({ preventScroll: true });
  }
}

/** The dialog with the rules; the house is checked again when they changed and there is a check to renew. */
export function openRules(ed: Editor): void {
  if (!ed.doc || ed.lookOnly()) return;
  openDesignRules(ed, () => { if (now(ed)) void checkHouse(ed); });
}

/** A mark round each result on the level that is shown, in the plan. */
function draw(ed: Editor): void {
  const { vp } = ed, r = now(ed), floor = vp.site ? 'site' : vp.roof ? null : vp.floors[vp.floor]?.id;
  if (!r || !marks || !study?.visible || vp.mode !== 'plan' || floor === null) return ed.overlay.set('house-check', null);
  const group = new Group(), z = (vp.site ? ed.house?.site.grade ?? 0 : vp.floorZ()) + 0.08;
  for (const { v } of [...r.rows].reverse()) {            // the errors last, on top
    if (v.floor !== floor || !v.box) continue;
    const [x0, y0, x1, y1] = v.box, d = 0.05;
    group.add(polyline([[x0 - d, y0 - d, z], [x1 + d, y0 - d, z], [x1 + d, y1 + d, z], [x0 - d, y1 + d, z]], v.level === 'error' ? RED : AMBER, true));
  }
  ed.overlay.set('house-check', group.children.length ? group : null);
}

/** The count on the Studies button, the marks on the plan, and the card drawn again when the check has news. */
export function mountHouseCheck(ed: Editor, tab: HTMLElement, d: CheckDeps): void {
  deps = d;
  const count = h('span', { class: 'check-count', hidden: '' }), label = tab.getAttribute('aria-label') ?? '';
  tab.append(count);
  let drawn = '';
  const marksNow = () => {
    const { vp } = ed, key = [now(ed)?.run ?? 0, vp.mode, vp.site, vp.roof, vp.floor].join('|');
    if (key !== drawn) { drawn = key; draw(ed); }
  };
  const tell = () => {
    const n = checkCount(ed) ?? 0;
    count.hidden = !n;
    count.textContent = String(n);
    if (n) tab.setAttribute('aria-label', `${label} · ${tn(n, '{n} result of the check', '{n} results of the check')}`); else tab.setAttribute('aria-label', label);
  };
  changed = () => {
    tell();
    marksNow();
    study?.update();
  };
  ed.on((what) => { if (what === 'doc') tell(); });
  // an edit that broke a rule says so with this (editor.ts, #914): the check, shown
  window.addEventListener(CHECK_EVENT, () => { if (ed.lookOnly()) return; d.section('check-house'); void checkHouse(ed); });
  // the setting in the editor's settings (the gear): refuse an edit that breaks a rule (#914)
  const refuse = document.getElementById('refuse-breaks') as HTMLInputElement | null;
  if (refuse) {
    refuse.checked = refuseBreaks();
    refuse.onchange = () => { setRefuseBreaks(refuse.checked); if (ed.doc) ed.doc.free = !refuse.checked; /* what a drag tries out goes by it at once */ ed.toast(refuse.checked ? t('Edits that break a rule are refused.') : t('Edits that break a rule are made. Check the house lists what they broke.')); };
  }
  const prev = ed.vp.onRender;
  ed.vp.onRender = () => { prev?.(); marksNow(); };
}
